/**
 * Penye - Configuration & Central Spreadsheet Schema Definitions
 * Spreadsheet ID MUST be configured in Apps Script Script Properties under key 'SPREADSHEET_ID'.
 * Never hardcode private credentials or production Spreadsheet IDs in source code.
 */

const PENYE_CONFIG = {
  APP_NAME: 'Penye',
  APP_VERSION: '1.0.0',
  DEFAULT_TIMEZONE: 'Asia/Jakarta',
  LOCK_TIMEOUT_MS: 30000,
  PROP_SPREADSHEET_ID: 'SPREADSHEET_ID',
  PROP_ALLOW_FIRST_ADMIN: 'ALLOW_FIRST_ADMIN_BOOTSTRAP',

  SHEETS: {
    KOSTUM: 'KOSTUM',
    MUTASI_STOK: 'MUTASI_STOK',
    PEMINJAMAN: 'PEMINJAMAN',
    DETAIL_PEMINJAMAN: 'DETAIL_PEMINJAMAN',
    PENGEMBALIAN: 'PENGEMBALIAN',
    DETAIL_PENGEMBALIAN: 'DETAIL_PENGEMBALIAN',
    PERAWATAN: 'PERAWATAN',
    LOG_AKTIVITAS: 'LOG_AKTIVITAS',
    SYNC_LOG: 'SYNC_LOG',
    PENGGUNA: 'PENGGUNA',
    PENGATURAN: 'PENGATURAN',
  },

  ROLES: {
    ADMINISTRATOR: 'Administrator',
    PETUGAS: 'Petugas',
    VIEWER: 'Viewer',
  },

  MUTATION_TYPES: [
    'Pengadaan',
    'Penyesuaian stok',
    'Penambahan',
    'Pengurangan',
    'Kehilangan',
    'Penghapusan inventaris',
  ],

  MAINTENANCE_TYPES: [
    'Pencucian',
    'Penjahitan',
    'Perbaikan',
    'Penggantian Aksesori',
    'Pemeliharaan',
  ],

  MAINTENANCE_STATUSES: [
    'Dijadwalkan',
    'Dalam Proses',
    'Selesai',
    'Dibatalkan',
  ],

  COSTUME_CONDITIONS: [
    'Baik',
    'Cukup Baik',
    'Perlu Perawatan',
    'Rusak Ringan',
    'Rusak Berat',
    'Tidak Layak Pakai',
  ],

  BORROWING_STATUSES: [
    'Dipinjam',
    'Sebagian Dikembalikan',
    'Dikembalikan',
    'Terlambat',
    'Dibatalkan',
  ],

  SCHEMA: {
    KOSTUM: [
      'kostum_id',
      'kode_kostum',
      'nama_kostum',
      'kategori',
      'tema_karakter',
      'ukuran',
      'warna',
      'stok_awal',
      'kondisi',
      'lokasi_penyimpanan',
      'tanggal_pengadaan',
      'harga_perolehan',
      'sumber_pengadaan',
      'foto_url',
      'keterangan',
      'status',
      'version',
      'created_at',
      'updated_at',
      'updated_by',
      'archived_at',
    ],
    MUTASI_STOK: [
      'mutasi_id',
      'kostum_id',
      'tanggal_mutasi',
      'jenis_mutasi',
      'jumlah_masuk',
      'jumlah_keluar',
      'alasan',
      'referensi_transaksi',
      'petugas',
      'version',
      'created_at',
    ],
    PEMINJAMAN: [
      'peminjaman_id',
      'kode_transaksi',
      'tanggal_pinjam',
      'nama_peminjam',
      'unit_atau_organisasi',
      'kontak_peminjam',
      'nama_kegiatan',
      'tanggal_rencana_kembali',
      'status_peminjaman',
      'keterangan',
      'version',
      'created_at',
      'updated_at',
      'updated_by',
    ],
    DETAIL_PEMINJAMAN: [
      'detail_id',
      'peminjaman_id',
      'kostum_id',
      'nama_kostum',
      'jumlah_dipinjam',
      'jumlah_dikembalikan',
      'kondisi_saat_keluar',
      'status_pengembalian',
      'catatan',
    ],
    PENGEMBALIAN: [
      'pengembalian_id',
      'kode_pengembalian',
      'peminjaman_id',
      'tanggal_pengembalian',
      'petugas',
      'keterangan',
      'version',
      'created_at',
    ],
    DETAIL_PENGEMBALIAN: [
      'detail_pengembalian_id',
      'pengembalian_id',
      'detail_peminjaman_id',
      'kostum_id',
      'jumlah_dikembalikan',
      'kondisi_barang',
      'jumlah_rusak',
      'jumlah_hilang',
      'catatan',
    ],
    PERAWATAN: [
      'perawatan_id',
      'kostum_id',
      'tanggal_perawatan',
      'jenis_perawatan',
      'jumlah_barang',
      'biaya_perawatan',
      'petugas',
      'hasil_perawatan',
      'status_perawatan',
      'keterangan',
      'version',
      'created_at',
      'updated_at',
    ],
    LOG_AKTIVITAS: [
      'log_id',
      'waktu_aktivitas',
      'pengguna',
      'jenis_aktivitas',
      'modul',
      'data_id',
      'device_id',
      'mode_operasi',
      'deskripsi',
    ],
    SYNC_LOG: [
      'sync_id',
      'operation_id',
      'entity_type',
      'entity_id',
      'operation_type',
      'device_id',
      'pengguna',
      'base_version',
      'server_version',
      'sync_status',
      'conflict_reason',
      'server_timestamp',
    ],
    PENGGUNA: [
      'user_id',
      'email_google',
      'nama_pengguna',
      'role',
      'status_akses',
      'created_at',
      'updated_at',
    ],
    PENGATURAN: [
      'parameter',
      'nilai',
      'deskripsi',
    ],
  },

  DEFAULT_SETTINGS: [
    {
      parameter: 'nama_aplikasi',
      nilai: 'Penye',
      deskripsi: 'Nama resmi aplikasi pencatatan dan pelaporan data kostum',
    },
    {
      parameter: 'nama_instansi',
      nilai: 'Unit Pengelola Inventaris Kostum',
      deskripsi: 'Nama instansi, sanggar, atau organisasi pemilik inventaris',
    },
    {
      parameter: 'logo_url',
      nilai: '',
      deskripsi: 'URL logo instansi (opsional, harus HTTPS)',
    },
    {
      parameter: 'spreadsheet_id',
      nilai: '',
      deskripsi: 'Referensi ID Google Spreadsheet aktif (dikelola melalui Script Properties)',
    },
    {
      parameter: 'timezone',
      nilai: 'Asia/Jakarta',
      deskripsi: 'Zona waktu standar pelaporan dan pencatatan transaksi',
    },
    {
      parameter: 'versi_aplikasi',
      nilai: '1.0.0',
      deskripsi: 'Versi skema dan backend aplikasi Penye',
    },
    {
      parameter: 'konfigurasi_sinkronisasi',
      nilai: JSON.stringify({
        autoSyncOnOnline: true,
        autoSyncIntervalSeconds: 120,
        maxBatchSize: 50,
        conflictPolicy: 'MANUAL_REVIEW',
      }),
      deskripsi: 'Konfigurasi JSON mekanisme sinkronisasi offline-online',
    },
  ],
};

/**
 * Helper to configure Spreadsheet ID safely from the Apps Script Editor.
 * Run once during initial deployment setup.
 *
 * @param {string} spreadsheetId Google Spreadsheet ID
 */
function configureSpreadsheetId(spreadsheetId) {
  if (!spreadsheetId || typeof spreadsheetId !== 'string' || spreadsheetId.trim().length < 10) {
    throw new Error('Spreadsheet ID tidak valid.');
  }
  const cleanId = spreadsheetId.trim();
  // Verify spreadsheet can be opened before saving
  const ss = SpreadsheetApp.openById(cleanId);
  PropertiesService.getScriptProperties().setProperty(PENYE_CONFIG.PROP_SPREADSHEET_ID, cleanId);
  return {
    success: true,
    spreadsheetName: ss.getName(),
    message: 'SPREADSHEET_ID berhasil disimpan pada Script Properties.',
  };
}
