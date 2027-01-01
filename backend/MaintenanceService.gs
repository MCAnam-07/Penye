/**
 * Penye - Costume Maintenance & Repair Service
 */

function Maintenance_createInternal(data, actorEmail, deviceId, modeOperasi) {
  if (!data || typeof data !== 'object') {
    throw Util_createError('VALIDATION_ERROR', 'Data perawatan wajib diisi.');
  }

  const kostumId = Util_sanitizeId(data.kostum_id);
  if (!kostumId) {
    throw Util_createError('VALIDATION_ERROR', 'kostum_id tidak valid.');
  }

  const costume = Db_findRecordById(PENYE_CONFIG.SHEETS.KOSTUM, 'kostum_id', kostumId);
  if (!costume) {
    throw Util_createError('NOT_FOUND', 'Data kostum tidak ditemukan.');
  }
  if (costume.status === 'Diarsipkan') {
    throw Util_createError('VALIDATION_ERROR', 'Kostum yang diarsipkan tidak dapat dibuatkan catatan perawatan.');
  }

  const jenis = String(data.jenis_perawatan || '').trim();
  if (PENYE_CONFIG.MAINTENANCE_TYPES.indexOf(jenis) === -1) {
    throw Util_createError('VALIDATION_ERROR', 'Jenis perawatan tidak valid: ' + jenis);
  }

  const status = String(data.status_perawatan || 'Dalam Proses').trim();
  if (PENYE_CONFIG.MAINTENANCE_STATUSES.indexOf(status) === -1) {
    throw Util_createError('VALIDATION_ERROR', 'Status perawatan tidak valid: ' + status);
  }

  const jumlahBarang = Util_toPositiveInt(data.jumlah_barang, 'jumlah_barang');
  const biaya = Util_toNonNegativeNumber(data.biaya_perawatan || 0, 'biaya_perawatan');
  const tanggal = Util_validateDateIso(
    data.tanggal_perawatan || Util_todayDateString(),
    'tanggal_perawatan',
    true
  );

  // Stock availability check for active maintenance
  if (status === 'Dijadwalkan' || status === 'Dalam Proses') {
    const stock = Stock_calculateAvailableStock(kostumId);
    const repairTypes = ['Perbaikan', 'Penjahitan', 'Penggantian Aksesori'];
    const maxAllowed =
      repairTypes.indexOf(jenis) !== -1
        ? stock.stok_tersedia + stock.rusak_tidak_layak
        : stock.stok_tersedia;

    if (jumlahBarang > maxAllowed) {
      throw Util_createError(
        'INSUFFICIENT_STOCK',
        'Jumlah barang untuk perawatan (' +
          jumlahBarang +
          ') melebihi unit yang dapat dirawat (' +
          maxAllowed +
          ').',
        { stock: stock, requested: jumlahBarang, max_allowed: maxAllowed }
      );
    }
  }

  const perawatanId = Util_sanitizeId(data.perawatan_id) || Util_generateUuid();
  const existing = Db_findRecordById(PENYE_CONFIG.SHEETS.PERAWATAN, 'perawatan_id', perawatanId);
  if (existing) {
    throw Util_createError('DUPLICATE_ID', 'Catatan perawatan "' + perawatanId + '" sudah ada.');
  }

  const now = Util_nowIso();
  const record = {
    perawatan_id: perawatanId,
    kostum_id: kostumId,
    tanggal_perawatan: tanggal,
    jenis_perawatan: jenis,
    jumlah_barang: jumlahBarang,
    biaya_perawatan: biaya,
    petugas: Util_sanitizeString(data.petugas || actorEmail, 150),
    hasil_perawatan: Util_sanitizeString(data.hasil_perawatan || '', 250),
    status_perawatan: status,
    keterangan: Util_sanitizeString(data.keterangan || '', 1000),
    version: 1,
    created_at: now,
    updated_at: now,
  };

  Db_insertRecord(PENYE_CONFIG.SHEETS.PERAWATAN, record);

  Util_appendActivityLog({
    pengguna: actorEmail,
    jenis_aktivitas: 'CREATE_MAINTENANCE',
    modul: 'PERAWATAN',
    data_id: perawatanId,
    device_id: deviceId || 'web',
    mode_operasi: modeOperasi || 'ONLINE',
    deskripsi:
      jenis +
      ' ' +
      jumlahBarang +
      ' unit kostum "' +
      costume.nama_kostum +
      '" (Status: ' +
      status +
      ')',
  });

  return record;
}

function Maintenance_create(data, actorEmail, deviceId) {
  return Util_withLock(function () {
    return Maintenance_createInternal(data, actorEmail, deviceId, 'ONLINE');
  });
}

function Maintenance_updateInternal(id, data, actorEmail, deviceId, modeOperasi) {
  const cleanId = Util_sanitizeId(id);
  if (!cleanId) {
    throw Util_createError('VALIDATION_ERROR', 'ID perawatan tidak valid.');
  }

  const existing = Db_findRecordById(PENYE_CONFIG.SHEETS.PERAWATAN, 'perawatan_id', cleanId);
  if (!existing) {
    throw Util_createError('NOT_FOUND', 'Data perawatan tidak ditemukan.');
  }

  if (data.base_version !== undefined && data.base_version !== null) {
    if (Number(data.base_version) !== Number(existing.version)) {
      throw Util_createError(
        'VERSION_CONFLICT',
        'Konflik versi pada data perawatan.',
        {
          base_version: Number(data.base_version),
          server_version: Number(existing.version),
          server_snapshot: existing,
        }
      );
    }
  }

  const nextStatus = data.status_perawatan !== undefined ? String(data.status_perawatan).trim() : existing.status_perawatan;
  if (PENYE_CONFIG.MAINTENANCE_STATUSES.indexOf(nextStatus) === -1) {
    throw Util_createError('VALIDATION_ERROR', 'Status perawatan tidak valid.');
  }

  const nextJenis = data.jenis_perawatan !== undefined ? String(data.jenis_perawatan).trim() : existing.jenis_perawatan;
  if (PENYE_CONFIG.MAINTENANCE_TYPES.indexOf(nextJenis) === -1) {
    throw Util_createError('VALIDATION_ERROR', 'Jenis perawatan tidak valid.');
  }

  const nextQty =
    data.jumlah_barang !== undefined
      ? Util_toPositiveInt(data.jumlah_barang, 'jumlah_barang')
      : Number(existing.jumlah_barang);
  const nextBiaya =
    data.biaya_perawatan !== undefined
      ? Util_toNonNegativeNumber(data.biaya_perawatan, 'biaya_perawatan')
      : Number(existing.biaya_perawatan);

  const now = Util_nowIso();
  const updated = Object.assign({}, existing, {
    jenis_perawatan: nextJenis,
    jumlah_barang: nextQty,
    biaya_perawatan: nextBiaya,
    petugas: data.petugas !== undefined ? Util_sanitizeString(data.petugas, 150) : existing.petugas,
    hasil_perawatan:
      data.hasil_perawatan !== undefined
        ? Util_sanitizeString(data.hasil_perawatan, 250)
        : existing.hasil_perawatan,
    status_perawatan: nextStatus,
    keterangan:
      data.keterangan !== undefined ? Util_sanitizeString(data.keterangan, 1000) : existing.keterangan,
    version: Number(existing.version || 1) + 1,
    updated_at: now,
  });

  Db_updateRecordById(PENYE_CONFIG.SHEETS.PERAWATAN, 'perawatan_id', cleanId, updated);

  Util_appendActivityLog({
    pengguna: actorEmail,
    jenis_aktivitas: 'UPDATE_MAINTENANCE',
    modul: 'PERAWATAN',
    data_id: cleanId,
    device_id: deviceId || 'web',
    mode_operasi: modeOperasi || 'ONLINE',
    deskripsi:
      'Memperbarui perawatan ' +
      cleanId +
      ' -> status ' +
      updated.status_perawatan +
      (updated.hasil_perawatan ? ' (' + updated.hasil_perawatan + ')' : ''),
  });

  return updated;
}

function Maintenance_update(id, data, actorEmail, deviceId) {
  return Util_withLock(function () {
    return Maintenance_updateInternal(id, data, actorEmail, deviceId, 'ONLINE');
  });
}

function Maintenance_getList(filters) {
  const f = filters || {};
  const list = Db_readSheetRecords(PENYE_CONFIG.SHEETS.PERAWATAN);
  const costumes = Db_readSheetRecords(PENYE_CONFIG.SHEETS.KOSTUM);
  const costumeMap = {};
  costumes.forEach(function (c) {
    costumeMap[String(c.kostum_id)] = c;
  });

  let enriched = list.map(function (m) {
    const c = costumeMap[String(m.kostum_id)];
    return Object.assign({}, m, {
      kode_kostum: c ? c.kode_kostum : '',
      nama_kostum: c ? c.nama_kostum : '',
      kategori: c ? c.kategori : '',
    });
  });

  if (f.status) {
    enriched = enriched.filter(function (m) {
      return m.status_perawatan === f.status;
    });
  }
  if (f.jenis) {
    enriched = enriched.filter(function (m) {
      return m.jenis_perawatan === f.jenis;
    });
  }
  if (f.kostum_id) {
    enriched = enriched.filter(function (m) {
      return String(m.kostum_id) === String(f.kostum_id);
    });
  }
  if (f.startDate) {
    enriched = enriched.filter(function (m) {
      return String(m.tanggal_perawatan).slice(0, 10) >= String(f.startDate).slice(0, 10);
    });
  }
  if (f.endDate) {
    enriched = enriched.filter(function (m) {
      return String(m.tanggal_perawatan).slice(0, 10) <= String(f.endDate).slice(0, 10);
    });
  }

  enriched.sort(function (a, b) {
    return String(b.created_at || b.tanggal_perawatan).localeCompare(
      String(a.created_at || a.tanggal_perawatan)
    );
  });
  return enriched;
}
