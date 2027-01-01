import Dexie, { type Table } from 'dexie';
import type {
  ActivityLog,
  ApplicationSettings,
  AppUser,
  Borrowing,
  BorrowingDetail,
  ConflictRecord,
  Costume,
  CostumeReturn,
  DashboardData,
  Maintenance,
  ReturnDetail,
  StockMutation,
  SyncLogEntry,
  SyncQueueItem,
} from '@/types/models';

export interface KeyValueRecord<T = unknown> {
  key: string;
  value: T;
  updated_at: string;
}

/**
 * Per-account isolated IndexedDB database built on Dexie.js.
 * Supports safe versioned schema migrations without dropping sync_queue entries.
 */
export class PenyeDatabase extends Dexie {
  costumes!: Table<Costume, string>;
  stockMutations!: Table<StockMutation, string>;
  borrowings!: Table<Borrowing, string>;
  borrowingDetails!: Table<BorrowingDetail, string>;
  returns!: Table<CostumeReturn, string>;
  returnDetails!: Table<ReturnDetail, string>;
  maintenances!: Table<Maintenance, string>;
  activityLogs!: Table<ActivityLog, string>;
  syncQueue!: Table<SyncQueueItem, string>;
  syncLogs!: Table<SyncLogEntry, string>;
  conflicts!: Table<ConflictRecord, string>;
  users!: Table<AppUser, string>;
  settings!: Table<KeyValueRecord, string>;
  dashboardCache!: Table<KeyValueRecord<DashboardData>, string>;

  constructor(accountKey: string) {
    super(`PenyeDB_${accountKey}`);

    this.version(1).stores({
      costumes: 'kostum_id, kode_kostum, kategori, kondisi, status, lokasi_penyimpanan, updated_at, _sync_state',
      stockMutations: 'mutasi_id, kostum_id, tanggal_mutasi, jenis_mutasi, created_at, _sync_state',
      borrowings: 'peminjaman_id, kode_transaksi, status_peminjaman, tanggal_pinjam, tanggal_rencana_kembali, updated_at, _sync_state',
      borrowingDetails: 'detail_id, peminjaman_id, kostum_id',
      returns: 'pengembalian_id, kode_pengembalian, peminjaman_id, tanggal_pengembalian, created_at, _sync_state',
      returnDetails: 'detail_pengembalian_id, pengembalian_id, detail_peminjaman_id, kostum_id',
      maintenances: 'perawatan_id, kostum_id, status_perawatan, jenis_perawatan, tanggal_perawatan, updated_at, _sync_state',
      activityLogs: 'log_id, waktu_aktivitas, modul, pengguna, mode_operasi',
      syncQueue: 'operation_id, entity_type, entity_id, operation_type, sync_status, created_at',
      syncLogs: 'sync_id, operation_id, entity_type, entity_id, sync_status, server_timestamp',
      conflicts: 'operation_id, entity_type, entity_id, created_at',
      users: 'user_id, email_google, role, status_akses',
      settings: 'key',
      dashboardCache: 'key',
    });

    // Version 2 migration hook preserves syncQueue & all local records cleanly
    this.version(2)
      .stores({
        syncQueue: 'operation_id, entity_type, entity_id, operation_type, sync_status, created_at, retry_count',
      })
      .upgrade(async (tx) => {
        await tx
          .table('syncQueue')
          .toCollection()
          .modify((item: SyncQueueItem) => {
            if (typeof item.retry_count !== 'number') {
              item.retry_count = 0;
            }
          });
      });
  }
}

let activeAccountKey = 'unassigned';
let activeDb: PenyeDatabase | null = null;

export function openAccountDatabase(accountKey: string): PenyeDatabase {
  const safeKey = accountKey.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'unassigned';
  if (activeDb && activeAccountKey === safeKey) {
    return activeDb;
  }
  if (activeDb) {
    activeDb.close();
  }
  activeAccountKey = safeKey;
  activeDb = new PenyeDatabase(safeKey);
  return activeDb;
}

export function getActiveDb(): PenyeDatabase {
  if (!activeDb) {
    activeDb = new PenyeDatabase(activeAccountKey);
  }
  return activeDb;
}

export function getActiveAccountKey(): string {
  return activeAccountKey;
}

export async function closeActiveDatabase(): Promise<void> {
  if (activeDb) {
    activeDb.close();
    activeDb = null;
  }
}

export async function getMetaSetting<T>(key: string, fallback: T): Promise<T> {
  const db = getActiveDb();
  const row = await db.settings.get(key);
  return row ? (row.value as T) : fallback;
}

export async function setMetaSetting<T>(key: string, value: T): Promise<void> {
  const db = getActiveDb();
  try {
    await db.settings.put({
      key,
      value,
      updated_at: new Date().toISOString(),
    });
  } catch (err) {
    if (isQuotaExceededError(err)) {
      throw new Error(
        'Penyimpanan lokal perangkat mencapai batas kuota. Sinkronkan data lalu bersihkan cache log lama di Pengaturan.'
      );
    }
    throw err;
  }
}

export function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: string }).name || '';
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED';
}

export interface StorageQuotaInfo {
  supported: boolean;
  usageBytes: number;
  quotaBytes: number;
  usagePercent: number;
  nearLimit: boolean;
}

export async function getStorageQuotaInfo(): Promise<StorageQuotaInfo> {
  if (typeof navigator === 'undefined' || !navigator.storage || !navigator.storage.estimate) {
    return {
      supported: false,
      usageBytes: 0,
      quotaBytes: 0,
      usagePercent: 0,
      nearLimit: false,
    };
  }
  try {
    const est = await navigator.storage.estimate();
    const usage = est.usage || 0;
    const quota = est.quota || 0;
    const pct = quota > 0 ? Math.round((usage / quota) * 1000) / 10 : 0;
    return {
      supported: true,
      usageBytes: usage,
      quotaBytes: quota,
      usagePercent: pct,
      nearLimit: pct >= 85,
    };
  } catch {
    return {
      supported: false,
      usageBytes: 0,
      quotaBytes: 0,
      usagePercent: 0,
      nearLimit: false,
    };
  }
}

export async function getStoredApplicationSettings(): Promise<ApplicationSettings> {
  return getMetaSetting<ApplicationSettings>('app_settings', {
    nama_aplikasi: 'Penye',
    nama_instansi: 'Unit Pengelola Inventaris Kostum',
    logo_url: '',
    timezone: 'Asia/Jakarta',
    versi_aplikasi: '1.0.0',
    konfigurasi_sinkronisasi: JSON.stringify({
      autoSyncOnOnline: true,
      autoSyncIntervalSeconds: 120,
      probeIntervalSeconds: 45,
    }),
  });
}

export async function hasLocalSyncedData(): Promise<boolean> {
  const initialDone = await getMetaSetting<boolean>('initial_sync_completed', false);
  if (initialDone) return true;
  const db = getActiveDb();
  const count = await db.costumes.count();
  return count > 0;
}

/**
 * Trims old non-critical caches (activityLogs, syncLogs) when local storage is near quota
 * while strictly preserving all pending syncQueue items and inventory data.
 */
export async function pruneNonCriticalCaches(): Promise<{ removedLogs: number; removedSyncLogs: number }> {
  const db = getActiveDb();
  const allActivity = await db.activityLogs.orderBy('waktu_aktivitas').toArray();
  let removedLogs = 0;
  if (allActivity.length > 100) {
    const toDelete = allActivity.slice(0, allActivity.length - 100).map((l) => l.log_id);
    await db.activityLogs.bulkDelete(toDelete);
    removedLogs = toDelete.length;
  }
  const allSyncLogs = await db.syncLogs.orderBy('server_timestamp').toArray();
  let removedSyncLogs = 0;
  if (allSyncLogs.length > 100) {
    const toDelete = allSyncLogs.slice(0, allSyncLogs.length - 100).map((l) => l.sync_id);
    await db.syncLogs.bulkDelete(toDelete);
    removedSyncLogs = toDelete.length;
  }
  return { removedLogs, removedSyncLogs };
}
