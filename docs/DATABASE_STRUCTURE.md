# Struktur Database Google Spreadsheet — Penye

Penye menggunakan **satu Google Spreadsheet** sebagai sumber kebenaran pusat (single source of truth). Sistem menyediakan fungsi `initializeDatabase()` di [`backend/Database.gs`](../backend/Database.gs) untuk membuat seluruh 11 sheet beserta header secara otomatis **tanpa pernah menghapus data yang sudah ada**.

Identitas setiap entitas menggunakan **UUID** (bukan nomor baris Spreadsheet) sehingga penghapusan, pengurutan, atau penambahan baris tidak pernah merusak relasi data.

---

## Rumus Perhitungan Stok Terpusat

Diterapkan secara identik di [`backend/StockService.gs`](../backend/StockService.gs) dan [`frontend/src/utils/stockCalculator.ts`](../frontend/src/utils/stockCalculator.ts):

```
Stok Fisik    = Stok Awal + Total Mutasi Masuk - Total Mutasi Keluar

Stok Tersedia = max(0,
                  Stok Fisik
                  - Sedang Dipinjam (transaksi aktif)
                  - Dalam Perawatan (Dijadwalkan / Dalam Proses)
                  - Rusak / Tidak Layak Pakai (yang belum diperbaiki atau dihapuskan)
                )
```

Aturan integritas stok:
1. `stok_awal` pada `KOSTUM` tidak boleh diubah langsung setelah dibuat; semua perubahan stok wajib dicatat di `MUTASI_STOK`.
2. Saat pengembalian mencatat `jumlah_hilang > 0`, sistem otomatis menambahkan baris `MUTASI_STOK` bertipe `Kehilangan` (`jumlah_keluar = jumlah_hilang`) agar stok fisik turun akurat dengan jejak audit lengkap.
3. Unit rusak yang sedang masuk perawatan perbaikan (`Perbaikan`, `Penjahitan`, `Penggantian Aksesori`) tidak dihitung ganda sebagai rusak dan perawatan sekaligus.
4. Ketika perbaikan selesai dengan hasil `Baik / Layak Pakai`, unit kembali otomatis ke `stok_tersedia`.
5. Barang dalam perawatan tidak boleh dipinjam; kostum berstatus `Diarsipkan` memiliki `stok_tersedia = 0`.

---

## Skema 11 Sheet Database Pusat

### 1. `KOSTUM`
| Kolom | Tipe | Keterangan |
|---|---|---|
| `kostum_id` | UUID | Primary key |
| `kode_kostum` | String | Kode unik kostum (contoh `KST-202701-0001`) |
| `nama_kostum` | String | Nama kostum |
| `kategori` | String | Kategori (Tari, Teater, Adat, dll.) |
| `tema_karakter` | String | Tema atau karakter |
| `ukuran` | String | S, M, L, XL, All Size, dll. |
| `warna` | String | Warna dominan |
| `stok_awal` | Integer | Jumlah unit awal saat pendaftaran |
| `kondisi` | Enum | `Baik`, `Cukup Baik`, `Perlu Perawatan`, `Rusak Ringan`, `Rusak Berat`, `Tidak Layak Pakai` |
| `lokasi_penyimpanan` | String | Rak / lemari / gudang |
| `tanggal_pengadaan` | YYYY-MM-DD | Tanggal perolehan |
| `harga_perolehan` | Number | Harga satuan (IDR) |
| `sumber_pengadaan` | String | Sumber dana / vendor |
| `foto_url` | HTTPS URL | Tautan foto kostum (divalidasi http/https) |
| `keterangan` | String | Catatan tambahan |
| `status` | Enum | `Aktif` atau `Diarsipkan` |
| `version` | Integer | Kontrol versi optimistik (OCC), mulai dari `1` |
| `created_at` | ISO-8601 | Waktu pembuatan |
| `updated_at` | ISO-8601 | Waktu pembaruan terakhir |
| `updated_by` | Email | Email Google terverifikasi pengubah terakhir |
| `archived_at` | ISO-8601 | Waktu soft-delete / pengarsipan |

### 2. `MUTASI_STOK`
Kolom: `mutasi_id`, `kostum_id`, `tanggal_mutasi`, `jenis_mutasi`, `jumlah_masuk`, `jumlah_keluar`, `alasan`, `referensi_transaksi`, `petugas`, `version`, `created_at`.

Jenis mutasi yang diizinkan: `Pengadaan`, `Penyesuaian stok`, `Penambahan`, `Pengurangan`, `Kehilangan`, `Penghapusan inventaris`.

### 3. `PEMINJAMAN`
Kolom: `peminjaman_id`, `kode_transaksi`, `tanggal_pinjam`, `nama_peminjam`, `unit_atau_organisasi`, `kontak_peminjam`, `nama_kegiatan`, `tanggal_rencana_kembali`, `status_peminjaman`, `keterangan`, `version`, `created_at`, `updated_at`, `updated_by`.

### 4. `DETAIL_PEMINJAMAN`
Kolom: `detail_id`, `peminjaman_id`, `kostum_id`, `nama_kostum`, `jumlah_dipinjam`, `jumlah_dikembalikan`, `kondisi_saat_keluar`, `status_pengembalian`, `catatan`.

### 5. `PENGEMBALIAN`
Kolom: `pengembalian_id`, `kode_pengembalian`, `peminjaman_id`, `tanggal_pengembalian`, `petugas`, `keterangan`, `version`, `created_at`.

### 6. `DETAIL_PENGEMBALIAN`
Kolom: `detail_pengembalian_id`, `pengembalian_id`, `detail_peminjaman_id`, `kostum_id`, `jumlah_dikembalikan`, `kondisi_barang`, `jumlah_rusak`, `jumlah_hilang`, `catatan`.

### 7. `PERAWATAN`
Kolom: `perawatan_id`, `kostum_id`, `tanggal_perawatan`, `jenis_perawatan`, `jumlah_barang`, `biaya_perawatan`, `petugas`, `hasil_perawatan`, `status_perawatan`, `keterangan`, `version`, `created_at`, `updated_at`.

### 8. `LOG_AKTIVITAS`
Kolom: `log_id`, `waktu_aktivitas`, `pengguna`, `jenis_aktivitas`, `modul`, `data_id`, `device_id`, `mode_operasi`, `deskripsi`.

### 9. `SYNC_LOG`
Kolom: `sync_id`, `operation_id`, `entity_type`, `entity_id`, `operation_type`, `device_id`, `pengguna`, `base_version`, `server_version`, `sync_status`, `conflict_reason`, `server_timestamp`.

### 10. `PENGGUNA`
Kolom: `user_id`, `email_google`, `nama_pengguna`, `role` (`Administrator`, `Petugas`, `Viewer`), `status_akses` (`Aktif`, `Nonaktif`), `created_at`, `updated_at`.

### 11. `PENGATURAN`
Kolom: `parameter`, `nilai`, `deskripsi` (`nama_aplikasi`, `nama_instansi`, `logo_url`, `spreadsheet_id`, `timezone`, `versi_aplikasi`, `konfigurasi_sinkronisasi`).

---

## Penyimpanan Lokal IndexedDB (Dexie.js)

Frontend membuka database lokal terisolasi per akun Google: `PenyeDB_acct_<sha256_email_prefix>`.
Skema versi lokal (Dexie v1 → v2) memastikan migrasi struktur lokal **tidak pernah menghapus antrean transaksi (`syncQueue`)**.
