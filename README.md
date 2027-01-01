# Penye — Sistem Pencatatan dan Pelaporan Data Kostum

**Hybrid Offline-Online PWA dengan Google Spreadsheet sebagai Database Utama & Google Apps Script API Executable**

[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-0F2137)](./frontend/tsconfig.json)
[![Vite PWA](https://img.shields.io/badge/PWA-Local--First-0D9488)](./frontend/manifest.webmanifest)
[![Google Apps Script](https://img.shields.io/badge/Backend-Apps%20Script%20API-1F3F68)](./backend/appsscript.json)

**Penye** adalah sistem manajemen inventaris kostum yang dapat beroperasi secara **Online** (tersinkronisasi langsung dengan Google Spreadsheet melalui Google Apps Script API `scripts.run`) maupun **Offline** (menggunakan Service Worker PWA + IndexedDB/Dexie.js dengan antrean transaksi lokal, idempotency UUID, dan Optimistic Concurrency Control).

## Fitur Utama

- **Hybrid Offline-Online (Local-First Architecture):** Tetap dapat dibuka dan digunakan tanpa internet setelah sinkronisasi awal; setiap transaksi offline diberi penanda `PENDING_SYNC` dan disinkronkan otomatis saat online kembali.
- **Database Pusat Google Spreadsheet (11 Sheet):** `KOSTUM`, `MUTASI_STOK`, `PEMINJAMAN`, `DETAIL_PEMINJAMAN`, `PENGEMBALIAN`, `DETAIL_PENGEMBALIAN`, `PERAWATAN`, `LOG_AKTIVITAS`, `SYNC_LOG`, `PENGGUNA`, dan `PENGATURAN` dengan inisialisasi otomatis tanpa menghapus data lama.
- **Perhitungan Stok Terpusat & Akurat:** `Stok Fisik = Stok Awal + Mutasi Masuk - Mutasi Keluar` dan `Stok Tersedia = Stok Fisik - Dipinjam - Perawatan - Rusak Tidak Layak`.
- **Synchronization Engine & Conflict Resolution:** Validasi server dengan `LockService`, snapshot rollback atomik, idempotency `operation_id`, deteksi konflik versi (`base_version` vs `server_version`) dan bentrok stok multi-perangkat, serta halaman khusus **Conflict Resolution**.
- **Dashboard & 12 Laporan Ekspor Offline:** 10 metrik operasional, 5 grafik Chart.js (lokal), dan 12 jenis laporan dengan ekspor **PDF**, **CSV**, dan **Excel (XLSX)** berformat Rupiah & tanggal Indonesia lengkap dengan penanda data lokal bila belum tersinkronisasi.
- **Keamanan & Isolasi Akun:** Google OAuth 2.0 (Google Identity Services) dengan access token hanya di memori, verifikasi identitas server via `Session.getActiveUser()`, RBAC (`Administrator`, `Petugas`, `Viewer`), database IndexedDB terpisah per akun, serta kunci sesi lokal ber-PIN SHA-256.

## Struktur Proyek

```text
Penye/
├── frontend/          # Vite + TypeScript + React PWA + Dexie.js + Chart.js + jsPDF + XLSX + Vitest
├── backend/           # Google Apps Script API Executable (12 modul .gs + appsscript.json)
└── docs/              # Dokumentasi arsitektur, skema database, deployment, sinkronisasi & pengguna
```

## Dokumentasi Lengkap

- [Ringkasan Sistem & Panduan Memulai](./docs/README.md)
- [Struktur Database 11 Sheet & Rumus Stok](./docs/DATABASE_STRUCTURE.md)
- [Panduan Deployment Google Apps Script, OAuth 2.0 & PWA](./docs/DEPLOYMENT_GUIDE.md)
- [Arsitektur Offline-First, Sync Engine & Conflict Resolution](./docs/OFFLINE_SYNC_GUIDE.md)
- [Panduan Pengguna Operasional](./docs/USER_GUIDE.md)

## Perintah Pengembangan

```bash
npm --prefix frontend install
npm run dev        # Jalankan server pengembangan Vite
npm run typecheck  # Verifikasi TypeScript strict
npm test           # Jalankan seluruh rangkaian pengujian Vitest
npm run build      # Build produksi PWA ke frontend/dist/
```