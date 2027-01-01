# Panduan Arsitektur Offline-First & Sinkronisasi — Penye

Dokumen ini menjelaskan mekanisme operasional mode offline, antrean transaksi, idempotency, Optimistic Concurrency Control, dan resolusi konflik pada aplikasi **Penye**.

---

## 1. Alur Kerja Online vs Offline

### Akses Pertama Kali (Wajib Online)
Pada penggunaan pertama di perangkat baru:
1. Aplikasi memuat aset dari static hosting HTTPS dan mendaftarkan **Service Worker**.
2. Pengguna login melalui **Google Identity Services (OAuth 2.0)**. Access token hanya disimpan di **memori RAM** (`googleAuthService.ts`), tidak pernah di `localStorage`, `IndexedDB`, atau cache Service Worker.
3. Backend memverifikasi identitas Google asli via `Session.getActiveUser().getEmail()` terhadap sheet `PENGGUNA`.
4. `SynchronizationEngine` menarik snapshot penuh dari Google Spreadsheet ke database **IndexedDB** yang terisolasi khusus untuk akun tersebut (`PenyeDB_acct_<hash>`).

### Mode Offline
Setelah sinkronisasi awal selesai, perangkat dapat terputus dari internet sepenuhnya:
- Aplikasi tetap terbuka dari cache PWA.
- Pengguna dapat membuka kembali sesi perangkat terotorisasi sebelumnya (mendukung kunci PIN lokal SHA-256).
- Pengguna dapat melihat inventaris, menambah/mengedit/mengarsipkan kostum, mencatat mutasi stok, mengajukan peminjaman, memproses pengembalian, mencatat perawatan, dan mengekspor 12 jenis laporan (PDF/CSV/XLSX).
- Setiap data yang dibuat atau diubah saat offline langsung diberi status **`PENDING_SYNC`** dan dimasukkan ke tabel `syncQueue` di IndexedDB dengan UUID `operation_id` dan `base_version`.
- Stok saat offline secara eksplisit ditandai sebagai **estimasi lokal**; peminjaman offline berstatus **menunggu validasi stok server**.

---

## 2. Urutan Proses Sinkronisasi (15 Langkah)

Ketika internet kembali tersedia atau pengguna menekan **Sinkronkan Sekarang**:

1. **Pemeriksaan Koneksi Nyata (`ping`)**: Tidak hanya mengandalkan `navigator.onLine`, tetapi mengirim permintaan `ping()` ke backend Google Apps Script.
2. **Validasi Token & Izin**: Jika token OAuth kedaluwarsa (HTTP 401), token memori dibersihkan dan pengguna diminta login ulang Google tanpa menghapus antrean lokal.
3. **Pembacaan & Pengurutan Antrean**: Mengambil operasi `PENDING` / `FAILED` dari `syncQueue` dan mengurutkannya berdasarkan dependensi (`CREATE KOSTUM` → `STOCK_ADJUSTMENT` → `UPDATE KOSTUM` → `BORROW` → `RETURN` → `MAINTENANCE` → `ARCHIVE`) lalu kronologi `created_at`.
4. **Pengiriman Batch (`syncBatch`)**: Mengirim batch ke backend yang dilindungi `LockService.getScriptLock()`.
5. **Pemeriksaan Idempotency (`operation_id`)**: Backend mengecek sheet `SYNC_LOG`. Jika `operation_id` sudah pernah diproses (misal akibat jaringan putus di tengah pengiriman sebelumnya), backend mengembalikan hasil sebelumnya tanpa menggandakan transaksi.
6. **Validasi Versi (OCC) & Stok Server**:
   - Membandingkan `base_version` operasi dengan `version` terbaru di Spreadsheet.
   - Menghitung stok terbaru di Spreadsheet sebelum menerima peminjaman, mutasi keluar, atau perawatan aktif.
7. **Atomisitas & Rollback**: Sebelum menulis operasi multi-sheet (`PEMINJAMAN` + `DETAIL_PEMINJAMAN`, atau `PENGEMBALIAN` + `DETAIL_PENGEMBALIAN` + `MUTASI_STOK`), backend mengambil snapshot sheet terkait dan mengembalikannya otomatis bila terjadi kegagalan tulis di tengah jalan.
8. **Pembaruan Antrean Lokal**:
   - Operasi `SYNCED` barulah dihapus dari `syncQueue` **setelah** server mengonfirmasi keberhasilan.
   - Operasi `CONFLICT` dipindahkan ke halaman **Conflict Resolution** bersama snapshot server terbaru.
   - Operasi `FAILED` tetap disimpan di `syncQueue` dengan `retry_count` bertambah dan pesan error terperinci.
9. **Pull Perubahan Terbaru**: Frontend menerima snapshot/perubahan terbaru dari server dan memperbarui IndexedDB tanpa menimpa record yang masih memiliki operasi `PENDING`/`CONFLICT`.

---

## 3. Penyelesaian Konflik (Conflict Resolution)

Jika dua perangkat mengubah kostum yang sama secara offline, atau dua perangkat meminjam kostum terakhir secara bersamaan:
- Perangkat pertama yang menyinkronkan diterima oleh server (`version` naik `v1 → v2` atau stok tersedia berkurang).
- Perangkat kedua otomatis ditandai `CONFLICT` (`VERSION_MISMATCH` atau `INSUFFICIENT_STOCK`) — **perubahan terbaru di server tidak pernah ditimpa diam-diam**.
- Pengguna membuka halaman **Resolusi Konflik**, melihat perbandingan berdampingan (**Data Lokal** vs **Data Server** dengan field yang berbeda disorot), lalu memilih:
  1. **Pertahankan Data Server** (`KEEP_SERVER`): membatalkan antrean lokal dan menyelaraskan dengan Spreadsheet resmi.
  2. **Gabungkan / Ubah Payload** (`APPLY_MERGED`): menyesuaikan field (misal menurunkan jumlah peminjaman sesuai sisa stok) lalu memvalidasi ulang di server.
  3. **Terapkan Perubahan Lokal** (`APPLY_LOCAL`): mengirim ulang perubahan lokal terhadap versi server terbaru (tetap melalui validasi stok & aturan bisnis backend).
