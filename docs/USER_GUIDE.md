# Panduan Pengguna Aplikasi Penye

Panduan operasional harian untuk mengelola inventaris, transaksi, perawatan, dan pelaporan data kostum menggunakan **Penye**.

---

## Peran Pengguna (Role)

| Peran | Hak Akses |
|---|---|
| **Administrator** | Akses penuh seluruh modul, inisialisasi database Spreadsheet, pengaturan instansi, dan pengelolaan pengguna (`PENGGUNA`). |
| **Petugas** | Mengelola data kostum, mutasi stok, peminjaman, pengembalian, perawatan, sinkronisasi, resolusi konflik, dan seluruh laporan. |
| **Viewer** | Melihat dashboard, daftar inventaris, riwayat transaksi, dan mengekspor 12 jenis laporan (mode baca saja). |

---

## Panduan Cepat Modul Utama

### 1. Login Pertama & Instalasi PWA
1. Buka URL aplikasi Penye saat online.
2. Jika baru pertama kali digunakan, lengkapi **OAuth Client ID** dan **Apps Script ID** di tab **Konfigurasi Google**.
3. Klik **Masuk dengan Google (Online & Sinkronisasi Awal)**.
4. Untuk memasang di Android atau Desktop, klik tombol **Pasang Aplikasi PWA** di bagian bawah sidebar.

### 2. Dashboard
Menampilkan 10 metrik utama (jenis kostum, total unit, stok tersedia, dipinjam, perawatan, rusak, total transaksi, belum dikembalikan, terlambat, antrean pending sync) serta 5 grafik interaktif. Label waktu pembaruan di bagian atas menandakan apakah angka berasal dari data tersinkronisasi server atau cache lokal perangkat.

### 3. Data Kostum
- Klik **Tambah Kostum** untuk mendaftarkan kostum baru beserta kode (otomatis jika dikosongkan), kategori, ukuran, warna, lokasi rak, stok awal, harga perolehan, dan URL foto.
- Gunakan kolom pencarian dan filter (Kategori, Ukuran, Kondisi, Lokasi, serta opsi Tampilkan Arsip).
- Klik ikon mata untuk melihat rincian stok terpusat (`Fisik`, `Tersedia`, `Dipinjam`, `Perawatan`, `Rusak`) dan riwayat mutasi stok kostum tersebut.
- Pengubahan jumlah stok setelah pendaftaran **wajib** dilakukan melalui menu **Mutasi Stok**.

### 4. Mutasi Stok
Catat penambahan (`Pengadaan`, `Penambahan`), pengurangan (`Pengurangan`, `Kehilangan`, `Penghapusan inventaris`), atau `Penyesuaian stok` (masuk/keluar) dengan alasan dan referensi dokumen. Dampak stok ditampilkan sebelum disimpan.

### 5. Peminjaman
- Klik **Catat Peminjaman Baru**, isi data peminjam, organisasi, kegiatan, tanggal pinjam, dan rencana kembali.
- Pilih satu atau beberapa kostum sekaligus. Sistem memblokir jumlah yang melebihi stok tersedia.
- Bila dicatat saat offline, peminjaman berstatus `PENDING_SYNC` dan akan divalidasi ulang terhadap stok resmi Spreadsheet saat online.

### 6. Pengembalian
- Pilih transaksi aktif pada daftar **Peminjaman Aktif Menunggu Pengembalian**, lalu klik **Proses Pengembalian**.
- Mendukung **pengembalian sebagian** maupun **pengembalian penuh**.
- Masukkan **Kembali Fisik** (total barang yang kembali secara fisik termasuk yang rusak), **Rusak** (bagian yang rusak dari barang kembali), dan **Hilang** (otomatis membentuk mutasi stok keluar bertipe `Kehilangan`).

### 7. Perawatan
Catat pekerjaan `Pencucian`, `Penjahitan`, `Perbaikan`, `Penggantian Aksesori`, atau `Pemeliharaan` beserta jumlah unit, biaya (Rp), petugas, status (`Dijadwalkan`, `Dalam Proses`, `Selesai`, `Dibatalkan`), dan hasil. Unit dalam perawatan aktif otomatis dikecualikan dari stok tersedia.

### 8. Laporan & Ekspor (PDF, CSV, XLSX)
Pilih salah satu dari **12 jenis laporan**, terapkan filter (Periode, Kategori, Kostum, Status, Peminjam), lalu klik **Ekspor PDF**, **Ekspor XLSX**, atau **Ekspor CSV**. Seluruh ekspor bekerja **100% offline** dengan format Rupiah dan tanggal Indonesia, serta menyertakan penanda jelas bila menggunakan data lokal yang belum tersinkronisasi.

### 9. Sinkronisasi, Resolusi Konflik & Kunci Sesi Lokal
- Pantau indikator koneksi di header (`FULLY SYNCED`, `ONLINE`, `OFFLINE`, `SYNCING`, `PENDING SYNC`, `SYNC FAILED`, `CONFLICT DETECTED`).
- Klik **Sinkronkan Sekarang** kapan pun online untuk menyinkronkan antrean lokal.
- Bila terjadi konflik antar perangkat, buka **Resolusi Konflik** untuk membandingkan data lokal dan server lalu memilih tindakan.
- Untuk perangkat bersama, atur **PIN Kunci Sesi Lokal** di **Pengaturan > Perangkat & Keamanan Lokal**, lalu klik ikon gembok di sidebar untuk mengunci sesi kapan saja.
