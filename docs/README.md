# Penye — Sistem Pencatatan dan Pelaporan Data Kostum

**Penye** adalah aplikasi web **Hybrid Offline-Online (Local-First PWA)** untuk pengelolaan inventaris kostum, mutasi stok, peminjaman, pengembalian, perawatan, resolusi konflik, dan pelaporan operasional/keuangan dengan **Google Spreadsheet sebagai database utama** dan **IndexedDB (Dexie.js)** sebagai penyimpanan kerja lokal.

## Arsitektur Ringkas

```
PWA Frontend (Vite + TypeScript + React)
        │
        ├── Service Worker (Cache First aset statis + offline.html, tanpa cache token OAuth)
        ├── IndexedDB / Dexie.js (Database per akun, cache dashboard, antrean transaksi)
        └── Synchronization Engine (UUID Idempotency + Optimistic Concurrency Control)
                │
                ▼  HTTPS + Google OAuth 2.0 Bearer Token (in-memory)
    Google Apps Script API (scripts.run — API Executable)
                │
                ▼  LockService + Validasi Server + Rollback Snapshot
        Google Spreadsheet (11 Sheet Database Pusat)
```

## Struktur Repositori

- [`frontend/`](../frontend): Aplikasi PWA Vite + TypeScript + React + Dexie.js + Chart.js + jsPDF + SheetJS.
- [`backend/`](../backend): 12 modul Google Apps Script (`.gs`) + `appsscript.json` untuk API Executable.
- [`docs/`](../docs): Dokumentasi teknis lengkap:
  - [`DATABASE_STRUCTURE.md`](./DATABASE_STRUCTURE.md) — Skema 11 sheet Google Spreadsheet & rumus stok terpusat.
  - [`DEPLOYMENT_GUIDE.md`](./DEPLOYMENT_GUIDE.md) — Langkah deployment Google Apps Script API Executable, OAuth 2.0, dan static HTTPS hosting PWA.
  - [`OFFLINE_SYNC_GUIDE.md`](./OFFLINE_SYNC_GUIDE.md) — Mekanisme kerja offline, sync queue, idempotency, dan conflict resolution.
  - [`USER_GUIDE.md`](./USER_GUIDE.md) — Panduan operasional untuk Administrator, Petugas, dan Viewer.
- [`frontend/tests/`](../frontend/tests): Pengujian otomatis end-to-end mencakup backend `.gs` nyata, mode online, offline, sinkronisasi, konflik multi-perangkat, UI, dan ketahanan sistem.

## Menjalankan Secara Lokal

```bash
# 1. Pasang dependensi frontend
cd frontend
npm install

# 2. Salin template environment (isi Google OAuth Client ID & Apps Script ID Anda)
cp .env.example .env

# 3. Jalankan server pengembangan
npm run dev

# 4. Jalankan seluruh pengujian otomatis
npm test

# 5. Build produksi PWA
npm run build
```

> **Keamanan:** Jangan pernah menyimpan OAuth Client Secret, OAuth Access Token, atau Google Spreadsheet ID sensitif di frontend. Spreadsheet ID hanya disimpan di **Script Properties** Google Apps Script (`SPREADSHEET_ID`).
