/**
 * Penye - Hybrid Offline-Online Synchronization Engine (Backend)
 * Implements Idempotency (operation_id), Optimistic Concurrency Control (version/base_version),
 * Dependency Ordering, Server-Side Stock Validation, Transactional Rollback, and Conflict Resolution.
 */

function Sync_getProcessedOperation(operationId) {
  const cleanOpId = Util_sanitizeId(operationId);
  if (!cleanOpId) return null;
  const logs = Db_readSheetRecords(PENYE_CONFIG.SHEETS.SYNC_LOG);
  for (let i = logs.length - 1; i >= 0; i--) {
    if (String(logs[i].operation_id) === cleanOpId) {
      return logs[i];
    }
  }
  return null;
}

function Sync_recordSyncLog(entry) {
  const record = {
    sync_id: Util_generateUuid(),
    operation_id: Util_sanitizeString(entry.operation_id || '', 80),
    entity_type: Util_sanitizeString(entry.entity_type || '', 60),
    entity_id: Util_sanitizeString(entry.entity_id || '', 80),
    operation_type: Util_sanitizeString(entry.operation_type || '', 40),
    device_id: Util_sanitizeString(entry.device_id || 'unknown', 100),
    pengguna: Util_sanitizeString(entry.pengguna || '', 150),
    base_version: Number(entry.base_version || 0),
    server_version: Number(entry.server_version || 0),
    sync_status: Util_sanitizeString(entry.sync_status || 'FAILED', 40),
    conflict_reason: Util_sanitizeString(entry.conflict_reason || '', 500),
    server_timestamp: Util_nowIso(),
  };
  Db_insertRecord(PENYE_CONFIG.SHEETS.SYNC_LOG, record);
  return record;
}

function Sync_getDependencyPriority(op) {
  const type = String(op.operation_type || '').toUpperCase();
  const entity = String(op.entity_type || '').toUpperCase();
  if (type === 'CREATE' && entity === 'KOSTUM') return 1;
  if (type === 'STOCK_ADJUSTMENT') return 2;
  if (type === 'UPDATE' && entity === 'KOSTUM') return 3;
  if (type === 'BORROW') return 4;
  if (type === 'RETURN') return 5;
  if (type === 'MAINTENANCE') return 6;
  if (type === 'ARCHIVE') return 7;
  return 10;
}

function Sync_sortOperations(operations) {
  return operations.slice().sort(function (a, b) {
    const pDiff = Sync_getDependencyPriority(a) - Sync_getDependencyPriority(b);
    if (pDiff !== 0) return pDiff;
    return String(a.created_at || '').localeCompare(String(b.created_at || ''));
  });
}

function Sync_fetchServerSnapshot(entityType, entityId) {
  const eType = String(entityType || '').toUpperCase();
  if (eType === 'KOSTUM') {
    const c = Db_findRecordById(PENYE_CONFIG.SHEETS.KOSTUM, 'kostum_id', entityId);
    if (!c) return null;
    return Object.assign({}, c, { stock: Stock_calculateAvailableStock(entityId) });
  }
  if (eType === 'PEMINJAMAN') {
    const b = Db_findRecordById(PENYE_CONFIG.SHEETS.PEMINJAMAN, 'peminjaman_id', entityId);
    if (!b) return null;
    const items = Db_readSheetRecords(PENYE_CONFIG.SHEETS.DETAIL_PEMINJAMAN).filter(function (d) {
      return String(d.peminjaman_id) === String(entityId);
    });
    return Object.assign({}, b, { items: items });
  }
  if (eType === 'PERAWATAN') {
    return Db_findRecordById(PENYE_CONFIG.SHEETS.PERAWATAN, 'perawatan_id', entityId);
  }
  return null;
}

/**
 * Dry-run validator for a single sync operation.
 */
function Sync_validateOperation(operation) {
  if (!operation || typeof operation !== 'object') {
    return {
      valid: false,
      status: 'FAILED',
      conflict_reason: 'INVALID_OPERATION',
      message: 'Objek operasi sinkronisasi tidak valid.',
    };
  }

  const opId = Util_sanitizeId(operation.operation_id);
  if (!opId) {
    return {
      valid: false,
      status: 'FAILED',
      conflict_reason: 'INVALID_OPERATION_ID',
      message: 'operation_id UUID wajib diisi.',
    };
  }

  const previous = Sync_getProcessedOperation(opId);
  if (previous) {
    return {
      valid: true,
      already_processed: true,
      status: previous.sync_status,
      server_version: Number(previous.server_version || 0),
      conflict_reason: previous.conflict_reason || '',
      message: 'Operasi sudah pernah diproses sebelumnya (idempotent).',
    };
  }

  const opType = String(operation.operation_type || '').toUpperCase();
  const entityType = String(operation.entity_type || '').toUpperCase();
  const entityId = String(operation.entity_id || '');
  const payload = operation.payload || {};
  const baseVersion = Number(operation.base_version || 0);

  if (opType === 'UPDATE' || opType === 'ARCHIVE') {
    const snap = Sync_fetchServerSnapshot(entityType, entityId);
    if (!snap) {
      return {
        valid: false,
        status: 'CONFLICT',
        conflict_reason: 'ENTITY_NOT_FOUND',
        server_version: 0,
        server_snapshot: null,
        message: 'Data target tidak ditemukan di database pusat.',
      };
    }
    if (baseVersion > 0 && Number(snap.version) !== baseVersion) {
      return {
        valid: false,
        status: 'CONFLICT',
        conflict_reason: 'VERSION_MISMATCH',
        server_version: Number(snap.version),
        server_snapshot: snap,
        message:
          'Konflik versi: perangkat menggunakan versi ' +
          baseVersion +
          ', sedangkan server berada di versi ' +
          snap.version +
          '.',
      };
    }
  }

  if (opType === 'BORROW') {
    const items = Array.isArray(payload.items) ? payload.items : [];
    const ctx = Stock_buildContext();
    const costumeMap = {};
    ctx.costumes.forEach(function (c) {
      costumeMap[String(c.kostum_id)] = c;
    });
    const aggregated = {};
    for (let i = 0; i < items.length; i++) {
      const cid = String(items[i].kostum_id || '');
      aggregated[cid] = (aggregated[cid] || 0) + (Number(items[i].jumlah_dipinjam) || 0);
    }
    const shortages = [];
    Object.keys(aggregated).forEach(function (cid) {
      const c = costumeMap[cid];
      if (!c) {
        shortages.push({ kostum_id: cid, nama_kostum: cid, requested: aggregated[cid], available: 0 });
        return;
      }
      const stock = Stock_calculateForCostume(c, ctx);
      if (stock.stok_tersedia < aggregated[cid]) {
        shortages.push({
          kostum_id: cid,
          nama_kostum: c.nama_kostum,
          requested: aggregated[cid],
          available: stock.stok_tersedia,
          stock: stock,
        });
      }
    });
    if (shortages.length > 0) {
      return {
        valid: false,
        status: 'CONFLICT',
        conflict_reason: 'INSUFFICIENT_STOCK',
        server_version: 0,
        server_snapshot: { shortages: shortages },
        message:
          'Stok server tidak mencukupi untuk peminjaman offline (' +
          shortages[0].nama_kostum +
          ': diminta ' +
          shortages[0].requested +
          ', tersedia ' +
          shortages[0].available +
          ').',
      };
    }
  }

  if (opType === 'RETURN') {
    const borrowingId = String(payload.peminjaman_id || entityId);
    const snap = Sync_fetchServerSnapshot('PEMINJAMAN', borrowingId);
    if (!snap) {
      return {
        valid: false,
        status: 'CONFLICT',
        conflict_reason: 'ENTITY_NOT_FOUND',
        server_version: 0,
        server_snapshot: null,
        message: 'Transaksi peminjaman tidak ditemukan di server.',
      };
    }
    if (baseVersion > 0 && Number(snap.version) !== baseVersion) {
      return {
        valid: false,
        status: 'CONFLICT',
        conflict_reason: 'VERSION_MISMATCH',
        server_version: Number(snap.version),
        server_snapshot: snap,
        message:
          'Status peminjaman telah berubah di server (versi lokal ' +
          baseVersion +
          ' vs server ' +
          snap.version +
          ').',
      };
    }
  }

  return {
    valid: true,
    status: 'READY',
    conflict_reason: '',
    message: 'Operasi lolos validasi awal.',
  };
}

function Sync_executeOperation(op, actorEmail, deviceId) {
  const opType = String(op.operation_type || '').toUpperCase();
  const entityType = String(op.entity_type || '').toUpperCase();
  const entityId = String(op.entity_id || '');
  const payload = Object.assign({}, op.payload || {});
  const mode = 'OFFLINE_SYNC';

  if (opType === 'CREATE' && entityType === 'KOSTUM') {
    payload.kostum_id = payload.kostum_id || entityId;
    const created = Costume_createInternal(payload, actorEmail, deviceId, mode);
    return { record: created, server_version: Number(created.version || 1) };
  }

  if (opType === 'UPDATE' && entityType === 'KOSTUM') {
    payload.base_version = op.base_version;
    const updated = Costume_updateInternal(entityId, payload, actorEmail, deviceId, mode);
    return { record: updated, server_version: Number(updated.version || 1) };
  }

  if (opType === 'ARCHIVE' && entityType === 'KOSTUM') {
    const archived = Costume_archiveInternal(entityId, op.base_version, actorEmail, deviceId, mode);
    return { record: archived, server_version: Number(archived.version || 1) };
  }

  if (opType === 'STOCK_ADJUSTMENT') {
    payload.mutasi_id = payload.mutasi_id || entityId;
    const res = Stock_createMutationInternal(payload, actorEmail, deviceId, mode);
    return { record: res.mutasi, server_version: Number(res.mutasi.version || 1) };
  }

  if (opType === 'BORROW') {
    payload.peminjaman_id = payload.peminjaman_id || entityId;
    const borrowed = Borrowing_createInternal(payload, actorEmail, deviceId, mode);
    return { record: borrowed, server_version: Number(borrowed.version || 1) };
  }

  if (opType === 'RETURN') {
    payload.pengembalian_id = payload.pengembalian_id || entityId;
    payload.base_version = op.base_version;
    const ret = Return_processInternal(payload, actorEmail, deviceId, mode);
    return { record: ret, server_version: Number(ret.peminjaman.version || 1) };
  }

  if (opType === 'MAINTENANCE') {
    if (entityType === 'PERAWATAN' && payload._action === 'UPDATE') {
      payload.base_version = op.base_version;
      const updatedMt = Maintenance_updateInternal(entityId, payload, actorEmail, deviceId, mode);
      return { record: updatedMt, server_version: Number(updatedMt.version || 1) };
    }
    payload.perawatan_id = payload.perawatan_id || entityId;
    const createdMt = Maintenance_createInternal(payload, actorEmail, deviceId, mode);
    return { record: createdMt, server_version: Number(createdMt.version || 1) };
  }

  if (opType === 'UPDATE' && entityType === 'PERAWATAN') {
    payload.base_version = op.base_version;
    const updatedMt = Maintenance_updateInternal(entityId, payload, actorEmail, deviceId, mode);
    return { record: updatedMt, server_version: Number(updatedMt.version || 1) };
  }

  throw Util_createError('UNSUPPORTED_OPERATION', 'Jenis operasi sinkronisasi tidak dikenali: ' + opType + '/' + entityType);
}

/**
 * Processes a batch of offline queued operations atomically per-operation under ScriptLock.
 */
function Sync_processBatch(operations, metadata, actorEmail) {
  if (!Array.isArray(operations)) {
    throw Util_createError('VALIDATION_ERROR', 'Daftar operasi sinkronisasi harus berupa array.');
  }
  const meta = metadata || {};
  const defaultDeviceId = Util_sanitizeString(meta.device_id || 'unknown-device', 100);

  return Util_withLock(function () {
    const sorted = Sync_sortOperations(operations);
    const results = [];
    let syncedCount = 0;
    let conflictCount = 0;
    let failedCount = 0;
    let idempotentHits = 0;

    for (let i = 0; i < sorted.length; i++) {
      const op = sorted[i];
      const opId = Util_sanitizeId(op.operation_id);
      const deviceId = Util_sanitizeString(op.device_id || defaultDeviceId, 100);

      if (!opId) {
        failedCount++;
        results.push({
          operation_id: String(op.operation_id || ''),
          entity_type: op.entity_type || '',
          entity_id: op.entity_id || '',
          operation_type: op.operation_type || '',
          sync_status: 'FAILED',
          error_code: 'INVALID_OPERATION_ID',
          error_message: 'operation_id UUID tidak valid.',
        });
        continue;
      }

      // 1. Idempotency check
      const existingLog = Sync_getProcessedOperation(opId);
      if (existingLog) {
        idempotentHits++;
        if (existingLog.sync_status === 'SYNCED' || existingLog.sync_status === 'RESOLVED') {
          syncedCount++;
        } else if (existingLog.sync_status === 'CONFLICT') {
          conflictCount++;
        } else {
          failedCount++;
        }
        results.push({
          operation_id: opId,
          entity_type: existingLog.entity_type,
          entity_id: existingLog.entity_id,
          operation_type: existingLog.operation_type,
          sync_status: existingLog.sync_status,
          server_version: Number(existingLog.server_version || 0),
          conflict_reason: existingLog.conflict_reason || '',
          idempotent: true,
          server_snapshot:
            existingLog.sync_status === 'CONFLICT'
              ? Sync_fetchServerSnapshot(existingLog.entity_type, existingLog.entity_id)
              : null,
          message: 'Operasi telah diproses sebelumnya (idempotent).',
        });
        continue;
      }

      // 2. Execute with validation + version check + rollback protection
      try {
        const execResult = Sync_executeOperation(op, actorEmail, deviceId);
        Sync_recordSyncLog({
          operation_id: opId,
          entity_type: op.entity_type,
          entity_id: op.entity_id,
          operation_type: op.operation_type,
          device_id: deviceId,
          pengguna: actorEmail,
          base_version: op.base_version || 0,
          server_version: execResult.server_version,
          sync_status: 'SYNCED',
          conflict_reason: '',
        });
        syncedCount++;
        results.push({
          operation_id: opId,
          entity_type: op.entity_type,
          entity_id: op.entity_id,
          operation_type: op.operation_type,
          sync_status: 'SYNCED',
          server_version: execResult.server_version,
          record: execResult.record,
          idempotent: false,
        });
      } catch (err) {
        const code = err && err.code ? String(err.code) : 'SYNC_ERROR';
        const isConflict =
          code === 'VERSION_CONFLICT' ||
          code === 'INSUFFICIENT_STOCK' ||
          code === 'RETURN_EXCEEDS_BORROWED' ||
          code === 'ALREADY_RETURNED' ||
          code === 'DUPLICATE_CODE';

        const serverSnap =
          (err && err.details && err.details.server_snapshot) ||
          (err && err.details && err.details.shortages
            ? { shortages: err.details.shortages }
            : Sync_fetchServerSnapshot(op.entity_type, op.entity_id));

        const serverVer =
          (err && err.details && err.details.server_version) ||
          (serverSnap && serverSnap.version ? Number(serverSnap.version) : 0);

        const status = isConflict ? 'CONFLICT' : 'FAILED';

        Sync_recordSyncLog({
          operation_id: opId,
          entity_type: op.entity_type,
          entity_id: op.entity_id,
          operation_type: op.operation_type,
          device_id: deviceId,
          pengguna: actorEmail,
          base_version: op.base_version || 0,
          server_version: serverVer,
          sync_status: status,
          conflict_reason: code + ': ' + (err && err.message ? err.message : 'Gagal sinkronisasi'),
        });

        if (isConflict) {
          conflictCount++;
        } else {
          failedCount++;
        }

        results.push({
          operation_id: opId,
          entity_type: op.entity_type,
          entity_id: op.entity_id,
          operation_type: op.operation_type,
          sync_status: status,
          error_code: code,
          error_message: err && err.message ? err.message : 'Gagal memproses operasi.',
          conflict_reason: code,
          base_version: Number(op.base_version || 0),
          server_version: serverVer,
          server_snapshot: serverSnap,
          details: err && err.details ? err.details : null,
        });
      }
    }

    const latestSnapshot = Sync_getChangesSince(meta.cursor || null, actorEmail);

    return {
      results: results,
      summary: {
        total: sorted.length,
        synced: syncedCount,
        conflicts: conflictCount,
        failed: failedCount,
        idempotent_hits: idempotentHits,
      },
      changes: latestSnapshot,
      server_timestamp: Util_nowIso(),
    };
  });
}

function Sync_getChangesSince(cursor, actorEmail) {
  const since = cursor ? String(cursor).trim() : '';
  const isFullSync = !since;

  const ctx = Stock_buildContext();
  const stockMap = Stock_calculateAllMap(ctx);

  const filterSince = function (rows, fieldA, fieldB) {
    if (isFullSync) return rows;
    return rows.filter(function (row) {
      const t = String(row[fieldA] || row[fieldB] || '');
      return t > since;
    });
  };

  const costumes = ctx.costumes.map(function (c) {
    return Object.assign({}, c, { stock: stockMap[String(c.kostum_id)] });
  });

  const borrowings = Borrowing_getList({});
  const returns = Return_getHistory('');
  const maintenances = Maintenance_getList({});
  const settings = Settings_getApplicationSettings();
  const syncLogs = Db_readSheetRecords(PENYE_CONFIG.SHEETS.SYNC_LOG).slice(-200).reverse();
  const activityLogs = Db_readSheetRecords(PENYE_CONFIG.SHEETS.LOG_AKTIVITAS).slice(-200).reverse();

  let users = [];
  const caller = Auth_findUserByEmail(actorEmail);
  if (caller && caller.role === PENYE_CONFIG.ROLES.ADMINISTRATOR) {
    users = Db_readSheetRecords(PENYE_CONFIG.SHEETS.PENGGUNA);
  }

  return {
    full_sync: isFullSync,
    cursor: Util_nowIso(),
    costumes: isFullSync ? costumes : filterSince(costumes, 'updated_at', 'created_at'),
    all_costumes_stock: stockMap,
    mutations: isFullSync ? ctx.mutations : filterSince(ctx.mutations, 'created_at', 'tanggal_mutasi'),
    borrowings: isFullSync ? borrowings : filterSince(borrowings, 'updated_at', 'created_at'),
    borrowing_details: ctx.borrowingDetails,
    returns: isFullSync ? returns : filterSince(returns, 'created_at', 'tanggal_pengembalian'),
    return_details: ctx.returnDetails,
    maintenances: isFullSync ? maintenances : filterSince(maintenances, 'updated_at', 'created_at'),
    settings: settings,
    users: users,
    sync_logs: syncLogs,
    activity_logs: activityLogs,
  };
}

function Sync_getStatus() {
  const logs = Db_readSheetRecords(PENYE_CONFIG.SHEETS.SYNC_LOG);
  let synced = 0;
  let conflicts = 0;
  let failed = 0;
  let resolved = 0;
  let lastSync = null;

  for (let i = 0; i < logs.length; i++) {
    const st = logs[i].sync_status;
    if (st === 'SYNCED') synced++;
    else if (st === 'CONFLICT') conflicts++;
    else if (st === 'RESOLVED') resolved++;
    else failed++;

    if (logs[i].server_timestamp && (!lastSync || logs[i].server_timestamp > lastSync)) {
      lastSync = logs[i].server_timestamp;
    }
  }

  return {
    last_sync_timestamp: lastSync,
    total_operations: logs.length,
    synced_count: synced,
    conflict_count: conflicts,
    resolved_count: resolved,
    failed_count: failed,
    recent_logs: logs.slice(-50).reverse(),
  };
}

/**
 * Resolves a recorded conflict explicitly per user decision:
 *   resolution: 'KEEP_SERVER' | 'APPLY_LOCAL' | 'APPLY_MERGED'
 */
function Sync_resolveConflict(data, actorEmail) {
  if (!data || typeof data !== 'object') {
    throw Util_createError('VALIDATION_ERROR', 'Data resolusi konflik wajib diisi.');
  }

  const operationId = Util_sanitizeId(data.operation_id);
  const resolution = String(data.resolution || '').toUpperCase();
  const deviceId = Util_sanitizeString(data.device_id || 'web', 100);

  if (!operationId) {
    throw Util_createError('VALIDATION_ERROR', 'operation_id konflik tidak valid.');
  }
  if (['KEEP_SERVER', 'APPLY_LOCAL', 'APPLY_MERGED'].indexOf(resolution) === -1) {
    throw Util_createError(
      'VALIDATION_ERROR',
      'Tindakan resolusi harus KEEP_SERVER, APPLY_LOCAL, atau APPLY_MERGED.'
    );
  }

  return Util_withLock(function () {
    const entityType = String(data.entity_type || '').toUpperCase();
    const entityId = String(data.entity_id || '');
    const opType = String(data.operation_type || '').toUpperCase();

    if (resolution === 'KEEP_SERVER') {
      const serverSnap = Sync_fetchServerSnapshot(entityType, entityId);
      Sync_recordSyncLog({
        operation_id: operationId + '_res',
        entity_type: entityType,
        entity_id: entityId,
        operation_type: 'RESOLVE_KEEP_SERVER',
        device_id: deviceId,
        pengguna: actorEmail,
        base_version: Number(data.base_version || 0),
        server_version: serverSnap && serverSnap.version ? Number(serverSnap.version) : 0,
        sync_status: 'RESOLVED',
        conflict_reason: 'Resolved by user: KEEP_SERVER for ' + operationId,
      });

      Util_appendActivityLog({
        pengguna: actorEmail,
        jenis_aktivitas: 'CONFLICT_RESOLVED',
        modul: 'SINKRONISASI',
        data_id: entityId,
        device_id: deviceId,
        mode_operasi: 'ONLINE',
        deskripsi: 'Konflik ' + operationId + ' diselesaikan dengan mempertahankan data server.',
      });

      return {
        resolved: true,
        resolution: 'KEEP_SERVER',
        operation_id: operationId,
        server_record: serverSnap,
      };
    }

    // APPLY_LOCAL or APPLY_MERGED: re-validate against latest server version & stock!
    const latestSnap = Sync_fetchServerSnapshot(entityType, entityId);
    const latestVersion = latestSnap && latestSnap.version ? Number(latestSnap.version) : 0;
    const resolvedPayload = Object.assign({}, data.merged_payload || data.local_payload || {});

    const syntheticOp = {
      operation_id: operationId + '_res',
      entity_type: entityType,
      entity_id: entityId,
      operation_type: opType,
      payload: resolvedPayload,
      base_version: latestVersion,
      device_id: deviceId,
    };

    const execResult = Sync_executeOperation(syntheticOp, actorEmail, deviceId);

    Sync_recordSyncLog({
      operation_id: operationId + '_res',
      entity_type: entityType,
      entity_id: entityId,
      operation_type: 'RESOLVE_' + resolution,
      device_id: deviceId,
      pengguna: actorEmail,
      base_version: latestVersion,
      server_version: execResult.server_version,
      sync_status: 'RESOLVED',
      conflict_reason: 'Resolved by user: ' + resolution + ' for ' + operationId,
    });

    Util_appendActivityLog({
      pengguna: actorEmail,
      jenis_aktivitas: 'CONFLICT_RESOLVED',
      modul: 'SINKRONISASI',
      data_id: entityId,
      device_id: deviceId,
      mode_operasi: 'ONLINE',
      deskripsi: 'Konflik ' + operationId + ' diselesaikan dengan ' + resolution + ' ke versi ' + execResult.server_version,
    });

    return {
      resolved: true,
      resolution: resolution,
      operation_id: operationId,
      server_version: execResult.server_version,
      server_record: execResult.record,
    };
  });
}
