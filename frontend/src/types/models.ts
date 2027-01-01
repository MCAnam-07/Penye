export type UserRole = 'Administrator' | 'Petugas' | 'Viewer';

export type SyncState = 'SYNCED' | 'PENDING_SYNC' | 'CONFLICT' | 'FAILED';

export type ConnectionState =
  | 'ONLINE'
  | 'OFFLINE'
  | 'SYNCING'
  | 'PENDING_SYNC'
  | 'SYNC_FAILED'
  | 'CONFLICT_DETECTED'
  | 'FULLY_SYNCED';

export type OperationType =
  | 'CREATE'
  | 'UPDATE'
  | 'ARCHIVE'
  | 'BORROW'
  | 'RETURN'
  | 'MAINTENANCE'
  | 'STOCK_ADJUSTMENT';

export type EntityType =
  | 'KOSTUM'
  | 'MUTASI_STOK'
  | 'PEMINJAMAN'
  | 'PENGEMBALIAN'
  | 'PERAWATAN';

export type CostumeCondition =
  | 'Baik'
  | 'Cukup Baik'
  | 'Perlu Perawatan'
  | 'Rusak Ringan'
  | 'Rusak Berat'
  | 'Tidak Layak Pakai';

export type MutationType =
  | 'Pengadaan'
  | 'Penyesuaian stok'
  | 'Penambahan'
  | 'Pengurangan'
  | 'Kehilangan'
  | 'Penghapusan inventaris';

export type MaintenanceType =
  | 'Pencucian'
  | 'Penjahitan'
  | 'Perbaikan'
  | 'Penggantian Aksesori'
  | 'Pemeliharaan';

export type MaintenanceStatus =
  | 'Dijadwalkan'
  | 'Dalam Proses'
  | 'Selesai'
  | 'Dibatalkan';

export type BorrowingStatus =
  | 'Dipinjam'
  | 'Sebagian Dikembalikan'
  | 'Dikembalikan'
  | 'Terlambat'
  | 'Dibatalkan';

export interface StockSummary {
  kostum_id: string;
  stok_awal: number;
  mutasi_masuk: number;
  mutasi_keluar: number;
  stok_fisik: number;
  sedang_dipinjam: number;
  dalam_perawatan: number;
  rusak_tidak_layak: number;
  total_hilang: number;
  stok_tersedia: number;
}

export interface Costume {
  kostum_id: string;
  kode_kostum: string;
  nama_kostum: string;
  kategori: string;
  tema_karakter: string;
  ukuran: string;
  warna: string;
  stok_awal: number;
  kondisi: CostumeCondition;
  lokasi_penyimpanan: string;
  tanggal_pengadaan: string;
  harga_perolehan: number;
  sumber_pengadaan: string;
  foto_url: string;
  keterangan: string;
  status: 'Aktif' | 'Diarsipkan';
  version: number;
  created_at: string;
  updated_at: string;
  updated_by: string;
  archived_at: string;
  stock?: StockSummary;
  _sync_state?: SyncState;
}

export interface StockMutation {
  mutasi_id: string;
  kostum_id: string;
  tanggal_mutasi: string;
  jenis_mutasi: MutationType;
  jumlah_masuk: number;
  jumlah_keluar: number;
  alasan: string;
  referensi_transaksi: string;
  petugas: string;
  version: number;
  created_at: string;
  _sync_state?: SyncState;
}

export interface BorrowingDetail {
  detail_id: string;
  peminjaman_id: string;
  kostum_id: string;
  nama_kostum: string;
  jumlah_dipinjam: number;
  jumlah_dikembalikan: number;
  kondisi_saat_keluar: string;
  status_pengembalian: 'Dipinjam' | 'Sebagian' | 'Dikembalikan';
  catatan: string;
}

export interface Borrowing {
  peminjaman_id: string;
  kode_transaksi: string;
  tanggal_pinjam: string;
  nama_peminjam: string;
  unit_atau_organisasi: string;
  kontak_peminjam: string;
  nama_kegiatan: string;
  tanggal_rencana_kembali: string;
  status_peminjaman: BorrowingStatus;
  keterangan: string;
  version: number;
  created_at: string;
  updated_at: string;
  updated_by: string;
  effective_status?: BorrowingStatus;
  is_overdue?: boolean;
  total_dipinjam?: number;
  total_dikembalikan?: number;
  items?: BorrowingDetail[];
  _sync_state?: SyncState;
}

export interface ReturnDetail {
  detail_pengembalian_id: string;
  pengembalian_id: string;
  detail_peminjaman_id: string;
  kostum_id: string;
  jumlah_dikembalikan: number;
  kondisi_barang: string;
  jumlah_rusak: number;
  jumlah_hilang: number;
  catatan: string;
}

export interface CostumeReturn {
  pengembalian_id: string;
  kode_pengembalian: string;
  peminjaman_id: string;
  tanggal_pengembalian: string;
  petugas: string;
  keterangan: string;
  version: number;
  created_at: string;
  items?: ReturnDetail[];
  _sync_state?: SyncState;
}

export interface Maintenance {
  perawatan_id: string;
  kostum_id: string;
  tanggal_perawatan: string;
  jenis_perawatan: MaintenanceType;
  jumlah_barang: number;
  biaya_perawatan: number;
  petugas: string;
  hasil_perawatan: string;
  status_perawatan: MaintenanceStatus;
  keterangan: string;
  version: number;
  created_at: string;
  updated_at: string;
  kode_kostum?: string;
  nama_kostum?: string;
  kategori?: string;
  _sync_state?: SyncState;
}

export interface ActivityLog {
  log_id: string;
  waktu_aktivitas: string;
  pengguna: string;
  jenis_aktivitas: string;
  modul: string;
  data_id: string;
  device_id: string;
  mode_operasi: string;
  deskripsi: string;
}

export interface SyncQueueItem {
  operation_id: string;
  entity_type: EntityType;
  entity_id: string;
  operation_type: OperationType;
  payload: Record<string, unknown>;
  base_version: number;
  created_at: string;
  device_id: string;
  sync_status: 'PENDING' | 'SYNCING' | 'FAILED' | 'CONFLICT';
  retry_count: number;
  error_message: string;
}

export interface SyncLogEntry {
  sync_id: string;
  operation_id: string;
  entity_type: string;
  entity_id: string;
  operation_type: string;
  device_id: string;
  pengguna: string;
  base_version: number;
  server_version: number;
  sync_status: string;
  conflict_reason: string;
  server_timestamp: string;
}

export interface ConflictRecord {
  operation_id: string;
  entity_type: EntityType;
  entity_id: string;
  operation_type: OperationType;
  local_payload: Record<string, unknown>;
  server_snapshot: Record<string, unknown> | null;
  base_version: number;
  server_version: number;
  conflict_reason: string;
  error_message: string;
  device_id: string;
  created_at: string;
}

export interface AppUser {
  user_id: string;
  email_google: string;
  nama_pengguna: string;
  role: UserRole;
  status_akses: 'Aktif' | 'Nonaktif';
  created_at: string;
  updated_at: string;
}

export interface UserPermissions {
  canRead: boolean;
  canWriteInventory: boolean;
  canManageTransactions: boolean;
  canSyncWrite: boolean;
  canManageUsers: boolean;
  canManageSettings: boolean;
  canExportReports: boolean;
}

export interface ApplicationSettings {
  nama_aplikasi: string;
  nama_instansi: string;
  logo_url: string;
  timezone: string;
  versi_aplikasi: string;
  konfigurasi_sinkronisasi: string;
  spreadsheet_configured?: boolean;
}

export interface SyncConfigPreferences {
  autoSyncOnOnline: boolean;
  autoSyncIntervalSeconds: number;
  probeIntervalSeconds: number;
}

export interface GoogleConnectionConfig {
  clientId: string;
  scriptId: string;
  devMode: boolean;
}

export interface DeviceAccountRecord {
  accountKey: string;
  email: string;
  name: string;
  role: UserRole;
  userId: string;
  lastOnlineAuthAt: string;
  initialSyncCompleted: boolean;
  pinHash: string;
  isLocked: boolean;
}

export interface DashboardData {
  metrics: {
    total_jenis_kostum: number;
    total_unit_kostum: number;
    stok_tersedia: number;
    sedang_dipinjam: number;
    dalam_perawatan: number;
    kostum_rusak: number;
    total_transaksi: number;
    transaksi_belum_dikembalikan: number;
    transaksi_terlambat: number;
    pending_sync_count: number;
  };
  charts: {
    inventory_by_category: Array<{ label: string; value: number }>;
    condition_breakdown: Array<{ label: string; value: number }>;
    monthly_borrowing: Array<{ month: string; count: number }>;
    return_trends: Array<{ month: string; count: number }>;
    maintenance_activity: Array<{ month: string; count: number }>;
  };
  recent_activities: ActivityLog[];
  generated_at: string;
  source: 'LOCAL_CACHE' | 'SERVER_SYNCED';
  has_unsynced_changes: boolean;
}

export type ReportType =
  | 'INVENTARIS_LENGKAP'
  | 'STOK_TERSEDIA'
  | 'STOK_DIPINJAM'
  | 'PENGADAAN'
  | 'MUTASI_STOK'
  | 'PEMINJAMAN'
  | 'PENGEMBALIAN'
  | 'KETERLAMBATAN'
  | 'KONDISI_KOSTUM'
  | 'KERUSAKAN_KEHILANGAN'
  | 'PERAWATAN'
  | 'BIAYA_PERAWATAN';

export interface ReportFilter {
  reportType: ReportType;
  startDate?: string;
  endDate?: string;
  kategori?: string;
  kostumId?: string;
  status?: string;
  peminjam?: string;
}

export interface ReportColumn {
  key: string;
  label: string;
  format?: 'currency' | 'date' | 'number' | 'text';
}

export interface ReportResult {
  report_type: ReportType;
  title: string;
  institution_name: string;
  app_name: string;
  generated_at: string;
  source_mode: 'SERVER_SYNCED' | 'LOCAL_OFFLINE_UNSYNCED';
  pending_sync_count: number;
  filters: ReportFilter;
  columns: ReportColumn[];
  rows: Array<Record<string, string | number>>;
  summary: Record<string, number | string>;
}

export interface SyncStatusSummary {
  connectionState: ConnectionState;
  backendReachable: boolean;
  browserOnline: boolean;
  cloudAuthenticated: boolean;
  isSyncing: boolean;
  lastSyncAt: string | null;
  lastProbeAt: string | null;
  initialSyncCompleted: boolean;
  pendingCount: number;
  syncedCount: number;
  failedCount: number;
  conflictCount: number;
  lastError: string | null;
}

export interface ApiResponse<T> {
  success: boolean;
  data: T | null;
  meta: {
    server_timestamp: string;
    version: string;
  };
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown> | null;
  } | null;
}
