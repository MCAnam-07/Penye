import type {
  ConflictRecord,
  ConnectionState,
  DashboardData,
  SyncLogEntry,
  SyncQueueItem,
  SyncStatusSummary,
} from '@/types/models';
import { getOrCreateDeviceId } from '@/utils/formatters';
import { calculateAllStocks, computeEffectiveBorrowingStatus } from '@/utils/stockCalculator';
import {
  getAllQueueItems,
  getPendingQueueItems,
  getQueueCounts,
  removeQueueItem,
} from '@/offline/queueManager';
import { appsScriptApi, AppsScriptApiError, type ChangesPayload } from './appsScriptApi';
import {
  getActiveAccount,
  getPermissionsForRole,
  hasValidCloudToken,
  markAccountInitialSyncCompleted,
} from './googleAuthService';
import {
  getActiveDb,
  getMetaSetting,
  setMetaSetting,
} from './indexedDbService';

export interface SyncRunOutcome {
  success: boolean;
  pushed: number;
  synced: number;
  conflicts: number;
  failed: number;
  pulled: boolean;
  error: string | null;
  serverTimestamp: string | null;
}

type SyncListener = (status: SyncStatusSummary) => void;

class SynchronizationEngine {
  private listeners = new Set<SyncListener>();
  private isSyncing = false;
  private backendReachable = false;
  private lastProbeAt: string | null = null;
  private lastError: string | null = null;
  private autoSyncTimer: ReturnType<typeof setInterval> | null = null;
  private probeTimer: ReturnType<typeof setInterval> | null = null;
  private boundOnlineHandler: (() => void) | null = null;
  private boundOfflineHandler: (() => void) | null = null;

  subscribe(listener: SyncListener): () => void {
    this.listeners.add(listener);
    void this.getStatus()
      .then(listener)
      .catch(() => {
        // Ignore transient DatabaseClosedError during account switching
      });
    return () => {
      this.listeners.delete(listener);
    };
  }

  async emitStatus(): Promise<SyncStatusSummary> {
    const status = await this.getStatus();
    this.listeners.forEach((cb) => {
      try {
        cb(status);
      } catch {
        // Ignore listener error
      }
    });
    return status;
  }

  async getStatus(): Promise<SyncStatusSummary> {
    const browserOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
    const cloudAuthenticated = hasValidCloudToken();
    const db = getActiveDb();
    const [queueCounts, conflictsCount, syncLogs, lastSyncAt, initialSyncCompleted] =
      await Promise.all([
        getQueueCounts(),
        db.conflicts.count(),
        db.syncLogs.toArray(),
        getMetaSetting<string | null>('last_sync_at', null),
        getMetaSetting<boolean>('initial_sync_completed', false),
      ]);

    const succeededLogs = syncLogs.filter((l) => l.sync_status === 'SYNCED' || l.sync_status === 'RESOLVED').length;
    const conflictTotal = Math.max(queueCounts.conflict, conflictsCount);
    const pendingTotal = queueCounts.pending;
    const failedTotal = queueCounts.failed;

    let connectionState: ConnectionState = 'OFFLINE';
    if (this.isSyncing) {
      connectionState = 'SYNCING';
    } else if (!browserOnline || !this.backendReachable) {
      if (conflictTotal > 0) connectionState = 'CONFLICT_DETECTED';
      else if (pendingTotal > 0) connectionState = 'OFFLINE';
      else connectionState = 'OFFLINE';
    } else if (conflictTotal > 0) {
      connectionState = 'CONFLICT_DETECTED';
    } else if (failedTotal > 0) {
      connectionState = 'SYNC_FAILED';
    } else if (pendingTotal > 0) {
      connectionState = 'PENDING_SYNC';
    } else if (initialSyncCompleted && lastSyncAt) {
      connectionState = 'FULLY_SYNCED';
    } else {
      connectionState = 'ONLINE';
    }

    return {
      connectionState,
      backendReachable: browserOnline && this.backendReachable,
      browserOnline,
      cloudAuthenticated,
      isSyncing: this.isSyncing,
      lastSyncAt,
      lastProbeAt: this.lastProbeAt,
      initialSyncCompleted,
      pendingCount: pendingTotal,
      syncedCount: succeededLogs,
      failedCount: failedTotal,
      conflictCount: conflictTotal,
      lastError: this.lastError,
    };
  }

  /**
   * Verifies real backend reachability via Apps Script API ping instead of trusting navigator.onLine alone.
   */
  async checkRealConnection(): Promise<boolean> {
    const browserOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
    this.lastProbeAt = new Date().toISOString();

    if (!browserOnline || !hasValidCloudToken()) {
      this.backendReachable = false;
      await this.emitStatus();
      return false;
    }

    try {
      const res = await appsScriptApi.ping();
      this.backendReachable = Boolean(res && res.ok);
      if (this.backendReachable) {
        this.lastError = null;
      }
    } catch (err) {
      this.backendReachable = false;
      if (err instanceof AppsScriptApiError && err.code === 'TOKEN_EXPIRED') {
        this.lastError = err.message;
      }
    }

    await this.emitStatus();
    return this.backendReachable;
  }

  /**
   * Executes the full 15-step synchronization cycle:
   * 1. Real connection check
   * 2. Auth & role check
   * 3. Dependency-sorted local queue push (if user has write permission)
   * 4. Server validation, idempotency, version check & stock check
   * 5. Queue cleanup ONLY after server confirmation, conflict recording on mismatch/shortage
   * 6. Pull fresh snapshot/changes into IndexedDB without destroying remaining local pending records
   * 7. Refresh local dashboard cache & status
   */
  async syncNow(options?: { forceFullPull?: boolean }): Promise<SyncRunOutcome> {
    if (this.isSyncing) {
      return {
        success: false,
        pushed: 0,
        synced: 0,
        conflicts: 0,
        failed: 0,
        pulled: false,
        error: 'Sinkronisasi sedang berlangsung.',
        serverTimestamp: null,
      };
    }

    const account = getActiveAccount();
    if (!account) {
      return {
        success: false,
        pushed: 0,
        synced: 0,
        conflicts: 0,
        failed: 0,
        pulled: false,
        error: 'Belum ada akun aktif untuk sinkronisasi.',
        serverTimestamp: null,
      };
    }

    if (!hasValidCloudToken()) {
      this.backendReachable = false;
      this.lastError = 'Token Google kedaluwarsa atau belum login online. Login ulang untuk sinkronisasi.';
      await this.emitStatus();
      return {
        success: false,
        pushed: 0,
        synced: 0,
        conflicts: 0,
        failed: 0,
        pulled: false,
        error: this.lastError,
        serverTimestamp: null,
      };
    }

    this.isSyncing = true;
    this.lastError = null;
    await this.emitStatus();

    const db = getActiveDb();
    let pushed = 0;
    let synced = 0;
    let conflicts = 0;
    let failed = 0;
    let pulled = false;
    let serverTimestamp: string | null = null;

    try {
      // Step 1: Real backend probe
      const pingRes = await appsScriptApi.ping();
      if (!pingRes?.ok) {
        throw new AppsScriptApiError('BACKEND_UNREACHABLE', 'Backend Google Apps Script tidak merespons.');
      }
      this.backendReachable = true;
      this.lastProbeAt = new Date().toISOString();

      const perms = getPermissionsForRole(account.role);
      const pendingOps = await getPendingQueueItems();
      const cursor = options?.forceFullPull
        ? null
        : await getMetaSetting<string | null>('sync_cursor', null);

      let latestChanges: ChangesPayload | null = null;

      // Step 3-11: Push local queue batch if user can write & queue is non-empty
      if (pendingOps.length > 0 && perms.canSyncWrite) {
        pushed = pendingOps.length;
        // Mark visually as SYNCING without removing
        await db.syncQueue.bulkPut(
          pendingOps.map((op) => ({ ...op, sync_status: 'SYNCING' as const }))
        );

        const batchRes = await appsScriptApi.syncBatch(pendingOps, {
          device_id: getOrCreateDeviceId(),
          cursor: null, // Pull full consistent state after mutations to guarantee exact stock alignment
        });

        serverTimestamp = batchRes.server_timestamp;
        latestChanges = batchRes.changes;

        const opById = new Map<string, SyncQueueItem>();
        pendingOps.forEach((o) => opById.set(o.operation_id, o));

        for (const res of batchRes.results) {
          const localOp = opById.get(res.operation_id);

          if (res.sync_status === 'SYNCED' || res.sync_status === 'RESOLVED') {
            // NEVER delete before server confirms success -> now confirmed!
            await removeQueueItem(res.operation_id);
            await db.conflicts.delete(res.operation_id);
            synced++;
          } else if (res.sync_status === 'CONFLICT') {
            conflicts++;
            if (localOp) {
              await db.syncQueue.put({
                ...localOp,
                sync_status: 'CONFLICT',
                retry_count: localOp.retry_count + 1,
                error_message: res.error_message || res.conflict_reason || 'Konflik data terdeteksi.',
              });
              const conflictRecord: ConflictRecord = {
                operation_id: localOp.operation_id,
                entity_type: localOp.entity_type,
                entity_id: localOp.entity_id,
                operation_type: localOp.operation_type,
                local_payload: localOp.payload,
                server_snapshot: res.server_snapshot || null,
                base_version: localOp.base_version,
                server_version: Number(res.server_version || 0),
                conflict_reason: res.conflict_reason || res.error_code || 'VERSION_CONFLICT',
                error_message: res.error_message || 'Terjadi konflik data antara perangkat lokal dan server.',
                device_id: localOp.device_id,
                created_at: localOp.created_at,
              };
              await db.conflicts.put(conflictRecord);
            }
          } else {
            failed++;
            if (localOp) {
              await db.syncQueue.put({
                ...localOp,
                sync_status: 'FAILED',
                retry_count: localOp.retry_count + 1,
                error_message: res.error_message || 'Gagal sinkronisasi operasi.',
              });
            }
          }
        }
      } else {
        // Pull fresh state from server
        latestChanges = await appsScriptApi.getChangesSince(cursor);
        serverTimestamp = latestChanges.cursor;
      }

      // Step 13-15: Merge authoritative server changes into IndexedDB without wiping remaining queued items
      if (latestChanges) {
        await this.applyServerChangesToLocalDb(latestChanges);
        pulled = true;
      }

      const syncTime = serverTimestamp || new Date().toISOString();
      await setMetaSetting('last_sync_at', syncTime);
      await setMetaSetting('sync_cursor', latestChanges?.cursor || syncTime);
      await setMetaSetting('initial_sync_completed', true);
      markAccountInitialSyncCompleted(account.accountKey);

      await this.rebuildLocalDashboardCache(conflicts === 0 && failed === 0);

      if (conflicts > 0) {
        this.lastError = `${conflicts} konflik data perlu ditinjau pada halaman Resolusi Konflik.`;
      } else if (failed > 0) {
        this.lastError = `${failed} transaksi gagal disinkronkan. Periksa detail pada halaman Sinkronisasi.`;
      } else {
        this.lastError = null;
      }

      return {
        success: conflicts === 0 && failed === 0,
        pushed,
        synced,
        conflicts,
        failed,
        pulled,
        error: this.lastError,
        serverTimestamp: syncTime,
      };
    } catch (err) {
      // Network failure mid-sync: restore any SYNCING items back to PENDING so queue is NEVER lost!
      const stuck = (await getAllQueueItems()).filter((i) => i.sync_status === 'SYNCING');
      if (stuck.length > 0) {
        await db.syncQueue.bulkPut(
          stuck.map((op) => ({
            ...op,
            sync_status: 'PENDING' as const,
            retry_count: op.retry_count + 1,
            error_message:
              err instanceof Error
                ? `Terputus saat sinkronisasi: ${err.message}`
                : 'Koneksi terputus saat sinkronisasi.',
          }))
        );
      }

      const msg =
        err instanceof Error ? err.message : 'Gagal terhubung ke server Google Apps Script.';
      this.lastError = msg;
      if (
        err instanceof AppsScriptApiError &&
        (err.code === 'NETWORK_UNREACHABLE' ||
          err.code === 'NETWORK_TIMEOUT' ||
          err.code === 'TOKEN_EXPIRED')
      ) {
        this.backendReachable = false;
      }

      return {
        success: false,
        pushed,
        synced,
        conflicts,
        failed: Math.max(failed, stuck.length),
        pulled,
        error: msg,
        serverTimestamp,
      };
    } finally {
      this.isSyncing = false;
      await this.emitStatus();
    }
  }

  /**
   * Applies server snapshot/changes to IndexedDB while preserving local records
   * that still belong to pending or conflicted offline operations.
   */
  private async applyServerChangesToLocalDb(changes: ChangesPayload): Promise<void> {
    const db = getActiveDb();
    const remainingQueue = await db.syncQueue.toArray();

    const protectedCostumeIds = new Set<string>();
    const protectedMutationIds = new Set<string>();
    const protectedBorrowingIds = new Set<string>();
    const protectedReturnIds = new Set<string>();
    const protectedMaintenanceIds = new Set<string>();

    for (const q of remainingQueue) {
      if (q.entity_type === 'KOSTUM') protectedCostumeIds.add(q.entity_id);
      if (q.entity_type === 'MUTASI_STOK') protectedMutationIds.add(q.entity_id);
      if (q.entity_type === 'PEMINJAMAN') protectedBorrowingIds.add(q.entity_id);
      if (q.entity_type === 'PENGEMBALIAN') protectedReturnIds.add(q.entity_id);
      if (q.entity_type === 'PERAWATAN') protectedMaintenanceIds.add(q.entity_id);
    }

    await db.transaction(
      'rw',
      [
        db.costumes,
        db.stockMutations,
        db.borrowings,
        db.borrowingDetails,
        db.returns,
        db.returnDetails,
        db.maintenances,
        db.users,
        db.syncLogs,
        db.activityLogs,
        db.settings,
      ],
      async () => {
        if (changes.full_sync) {
          // Preserve locally created/pending items before replacing synced cache
          const localPendingCostumes = (await db.costumes.toArray()).filter((c) =>
            protectedCostumeIds.has(c.kostum_id)
          );
          const localPendingMutations = (await db.stockMutations.toArray()).filter((m) =>
            protectedMutationIds.has(m.mutasi_id)
          );
          const localPendingBorrowings = (await db.borrowings.toArray()).filter((b) =>
            protectedBorrowingIds.has(b.peminjaman_id)
          );
          const localPendingBorrowDetails = (await db.borrowingDetails.toArray()).filter((d) =>
            protectedBorrowingIds.has(d.peminjaman_id)
          );
          const localPendingReturns = (await db.returns.toArray()).filter((r) =>
            protectedReturnIds.has(r.pengembalian_id)
          );
          const localPendingReturnDetails = (await db.returnDetails.toArray()).filter((rd) =>
            protectedReturnIds.has(rd.pengembalian_id)
          );
          const localPendingMaintenances = (await db.maintenances.toArray()).filter((m) =>
            protectedMaintenanceIds.has(m.perawatan_id)
          );

          await db.costumes.clear();
          await db.costumes.bulkPut(
            changes.costumes.map((c) => ({ ...c, _sync_state: 'SYNCED' as const }))
          );
          if (localPendingCostumes.length > 0) {
            await db.costumes.bulkPut(localPendingCostumes);
          }

          await db.stockMutations.clear();
          await db.stockMutations.bulkPut(
            changes.mutations.map((m) => ({ ...m, _sync_state: 'SYNCED' as const }))
          );
          if (localPendingMutations.length > 0) {
            await db.stockMutations.bulkPut(localPendingMutations);
          }

          await db.borrowings.clear();
          await db.borrowings.bulkPut(
            changes.borrowings.map((b) => ({ ...b, _sync_state: 'SYNCED' as const }))
          );
          if (localPendingBorrowings.length > 0) {
            await db.borrowings.bulkPut(localPendingBorrowings);
          }

          await db.borrowingDetails.clear();
          await db.borrowingDetails.bulkPut(changes.borrowing_details || []);
          if (localPendingBorrowDetails.length > 0) {
            await db.borrowingDetails.bulkPut(localPendingBorrowDetails);
          }

          await db.returns.clear();
          await db.returns.bulkPut(
            changes.returns.map((r) => ({ ...r, _sync_state: 'SYNCED' as const }))
          );
          if (localPendingReturns.length > 0) {
            await db.returns.bulkPut(localPendingReturns);
          }

          await db.returnDetails.clear();
          await db.returnDetails.bulkPut(changes.return_details || []);
          if (localPendingReturnDetails.length > 0) {
            await db.returnDetails.bulkPut(localPendingReturnDetails);
          }

          await db.maintenances.clear();
          await db.maintenances.bulkPut(
            changes.maintenances.map((m) => ({ ...m, _sync_state: 'SYNCED' as const }))
          );
          if (localPendingMaintenances.length > 0) {
            await db.maintenances.bulkPut(localPendingMaintenances);
          }
        } else {
          // Incremental upsert skipping records with active pending/conflicted local edits
          const safeCostumes = changes.costumes
            .filter((c) => !protectedCostumeIds.has(c.kostum_id))
            .map((c) => ({ ...c, _sync_state: 'SYNCED' as const }));
          if (safeCostumes.length > 0) await db.costumes.bulkPut(safeCostumes);

          const safeMutations = changes.mutations
            .filter((m) => !protectedMutationIds.has(m.mutasi_id))
            .map((m) => ({ ...m, _sync_state: 'SYNCED' as const }));
          if (safeMutations.length > 0) await db.stockMutations.bulkPut(safeMutations);

          const safeBorrowings = changes.borrowings
            .filter((b) => !protectedBorrowingIds.has(b.peminjaman_id))
            .map((b) => ({ ...b, _sync_state: 'SYNCED' as const }));
          if (safeBorrowings.length > 0) await db.borrowings.bulkPut(safeBorrowings);

          if (changes.borrowing_details?.length) {
            const safeDetails = changes.borrowing_details.filter(
              (d) => !protectedBorrowingIds.has(d.peminjaman_id)
            );
            if (safeDetails.length > 0) await db.borrowingDetails.bulkPut(safeDetails);
          }

          const safeReturns = changes.returns
            .filter((r) => !protectedReturnIds.has(r.pengembalian_id))
            .map((r) => ({ ...r, _sync_state: 'SYNCED' as const }));
          if (safeReturns.length > 0) await db.returns.bulkPut(safeReturns);

          if (changes.return_details?.length) {
            const safeRDetails = changes.return_details.filter(
              (rd) => !protectedReturnIds.has(rd.pengembalian_id)
            );
            if (safeRDetails.length > 0) await db.returnDetails.bulkPut(safeRDetails);
          }

          const safeMaint = changes.maintenances
            .filter((m) => !protectedMaintenanceIds.has(m.perawatan_id))
            .map((m) => ({ ...m, _sync_state: 'SYNCED' as const }));
          if (safeMaint.length > 0) await db.maintenances.bulkPut(safeMaint);
        }

        if (changes.settings) {
          await db.settings.put({
            key: 'app_settings',
            value: changes.settings,
            updated_at: new Date().toISOString(),
          });
        }

        if (changes.users && changes.users.length > 0) {
          await db.users.clear();
          await db.users.bulkPut(changes.users);
        }

        if (changes.sync_logs && changes.sync_logs.length > 0) {
          await db.syncLogs.bulkPut(changes.sync_logs as SyncLogEntry[]);
        }

        if (changes.activity_logs && changes.activity_logs.length > 0) {
          await db.activityLogs.bulkPut(changes.activity_logs);
        }
      }
    );
  }

  /**
   * Computes and caches up-to-date Dashboard KPIs & all 5 chart series locally in IndexedDB.
   */
  async rebuildLocalDashboardCache(fromSyncedServer = false): Promise<DashboardData> {
    const db = getActiveDb();
    const [
      costumes,
      mutations,
      borrowings,
      borrowingDetails,
      returns,
      returnDetails,
      maintenances,
      activityLogs,
      queueCounts,
    ] = await Promise.all([
      db.costumes.toArray(),
      db.stockMutations.toArray(),
      db.borrowings.toArray(),
      db.borrowingDetails.toArray(),
      db.returns.toArray(),
      db.returnDetails.toArray(),
      db.maintenances.toArray(),
      db.activityLogs.orderBy('waktu_aktivitas').reverse().limit(15).toArray(),
      getQueueCounts(),
    ]);

    const stockMap = calculateAllStocks({
      costumes,
      mutations,
      borrowings,
      borrowingDetails,
      returnDetails,
      maintenances,
    });

    const activeCostumes = costumes.filter((c) => c.status !== 'Diarsipkan');
    let totalUnit = 0;
    let stokTersedia = 0;
    let sedangDipinjam = 0;
    let dalamPerawatan = 0;
    let kostumRusak = 0;

    const categoryMap = new Map<string, number>();
    const conditionMap = new Map<string, number>();

    for (const c of activeCostumes) {
      const st = stockMap[c.kostum_id];
      totalUnit += st.stok_fisik;
      stokTersedia += st.stok_tersedia;
      sedangDipinjam += st.sedang_dipinjam;
      dalamPerawatan += st.dalam_perawatan;
      kostumRusak += st.rusak_tidak_layak;

      const cat = c.kategori || 'Lainnya';
      categoryMap.set(cat, (categoryMap.get(cat) || 0) + st.stok_fisik);
      const cond = c.kondisi || 'Baik';
      conditionMap.set(cond, (conditionMap.get(cond) || 0) + st.stok_fisik);
    }

    let belumKembali = 0;
    let terlambat = 0;
    const monthlyBorrow = new Map<string, number>();
    const monthlyReturn = new Map<string, number>();
    const monthlyMaint = new Map<string, number>();

    for (const b of borrowings) {
      const eff = computeEffectiveBorrowingStatus(b);
      if (eff === 'Dipinjam' || eff === 'Sebagian Dikembalikan' || eff === 'Terlambat') {
        belumKembali++;
      }
      if (eff === 'Terlambat') terlambat++;
      const ym = String(b.tanggal_pinjam || '').slice(0, 7);
      if (ym) monthlyBorrow.set(ym, (monthlyBorrow.get(ym) || 0) + 1);
    }

    for (const r of returns) {
      const ym = String(r.tanggal_pengembalian || '').slice(0, 7);
      if (ym) monthlyReturn.set(ym, (monthlyReturn.get(ym) || 0) + 1);
    }

    for (const m of maintenances) {
      const ym = String(m.tanggal_perawatan || '').slice(0, 7);
      if (ym) monthlyMaint.set(ym, (monthlyMaint.get(ym) || 0) + 1);
    }

    const months = Array.from(
      new Set([...monthlyBorrow.keys(), ...monthlyReturn.keys(), ...monthlyMaint.keys()])
    ).sort();

    const hasUnsynced = queueCounts.total > 0;
    const dashboard: DashboardData = {
      metrics: {
        total_jenis_kostum: activeCostumes.length,
        total_unit_kostum: totalUnit,
        stok_tersedia: stokTersedia,
        sedang_dipinjam: sedangDipinjam,
        dalam_perawatan: dalamPerawatan,
        kostum_rusak: kostumRusak,
        total_transaksi: borrowings.length,
        transaksi_belum_dikembalikan: belumKembali,
        transaksi_terlambat: terlambat,
        pending_sync_count: queueCounts.pending + queueCounts.failed + queueCounts.conflict,
      },
      charts: {
        inventory_by_category: Array.from(categoryMap.entries()).map(([label, value]) => ({
          label,
          value,
        })),
        condition_breakdown: Array.from(conditionMap.entries()).map(([label, value]) => ({
          label,
          value,
        })),
        monthly_borrowing: months.map((month) => ({ month, count: monthlyBorrow.get(month) || 0 })),
        return_trends: months.map((month) => ({ month, count: monthlyReturn.get(month) || 0 })),
        maintenance_activity: months.map((month) => ({
          month,
          count: monthlyMaint.get(month) || 0,
        })),
      },
      recent_activities: activityLogs,
      generated_at: new Date().toISOString(),
      source: fromSyncedServer && !hasUnsynced ? 'SERVER_SYNCED' : 'LOCAL_CACHE',
      has_unsynced_changes: hasUnsynced,
    };

    await db.dashboardCache.put({
      key: 'main_dashboard',
      value: dashboard,
      updated_at: dashboard.generated_at,
    });

    return dashboard;
  }

  /**
   * Resolves a conflict on server and refreshes local state cleanly.
   */
  async resolveConflict(
    operationId: string,
    resolution: 'KEEP_SERVER' | 'APPLY_LOCAL' | 'APPLY_MERGED',
    mergedPayload?: Record<string, unknown>
  ): Promise<void> {
    const db = getActiveDb();
    const conflict = await db.conflicts.get(operationId);
    if (!conflict) {
      throw new Error('Data konflik tidak ditemukan di perangkat.');
    }

    await appsScriptApi.resolveConflict({
      operation_id: conflict.operation_id,
      entity_type: conflict.entity_type,
      entity_id: conflict.entity_id,
      operation_type: conflict.operation_type,
      resolution,
      base_version: conflict.base_version,
      local_payload: conflict.local_payload,
      merged_payload: mergedPayload,
      device_id: getOrCreateDeviceId(),
    });

    await db.conflicts.delete(operationId);
    await removeQueueItem(operationId);
    await this.syncNow({ forceFullPull: true });
  }

  /**
   * Starts automatic online/offline listeners and background sync timers.
   */
  startAutoSync(intervalSeconds = 120, probeSeconds = 45): void {
    this.stopAutoSync();
    if (typeof window === 'undefined') return;

    this.boundOnlineHandler = () => {
      void this.checkRealConnection().then((reachable) => {
        if (reachable) {
          void this.syncNow();
        }
      });
    };

    this.boundOfflineHandler = () => {
      this.backendReachable = false;
      void this.emitStatus();
    };

    window.addEventListener('online', this.boundOnlineHandler);
    window.addEventListener('offline', this.boundOfflineHandler);

    this.probeTimer = setInterval(() => {
      if (!this.isSyncing && hasValidCloudToken()) {
        void this.checkRealConnection();
      }
    }, Math.max(15, probeSeconds) * 1000);

    if (intervalSeconds > 0) {
      this.autoSyncTimer = setInterval(() => {
        if (!this.isSyncing && hasValidCloudToken() && navigator.onLine) {
          void this.syncNow();
        }
      }, Math.max(30, intervalSeconds) * 1000);
    }
  }

  stopAutoSync(): void {
    if (typeof window !== 'undefined') {
      if (this.boundOnlineHandler) {
        window.removeEventListener('online', this.boundOnlineHandler);
        this.boundOnlineHandler = null;
      }
      if (this.boundOfflineHandler) {
        window.removeEventListener('offline', this.boundOfflineHandler);
        this.boundOfflineHandler = null;
      }
    }
    if (this.autoSyncTimer) {
      clearInterval(this.autoSyncTimer);
      this.autoSyncTimer = null;
    }
    if (this.probeTimer) {
      clearInterval(this.probeTimer);
      this.probeTimer = null;
    }
  }

  /**
   * Attempts immediate background sync after a local mutation if currently cloud-authenticated & online.
   */
  async triggerPostMutationSync(): Promise<{ syncedImmediately: boolean; error: string | null }> {
    await this.rebuildLocalDashboardCache(false);
    await this.emitStatus();

    const browserOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
    if (!browserOnline || !hasValidCloudToken()) {
      return { syncedImmediately: false, error: null };
    }

    const outcome = await this.syncNow();
    return {
      syncedImmediately: outcome.success,
      error: outcome.error,
    };
  }
}

export const syncEngine = new SynchronizationEngine();
