# Panduan Deployment & Konfigurasi Penye

Panduan lengkap untuk men-deploy backend **Google Apps Script (API Executable)**, mengonfigurasi **Google Cloud OAuth 2.0**, menyiapkan **Google Spreadsheet**, dan men-deploy **Frontend PWA** pada hosting statis HTTPS independen.

---

## Bagian A: Menyiapkan Google Spreadsheet Pusat

1. Buka [Google Sheets](https://sheets.google.com) dan buat **satu** Spreadsheet baru, misalnya bernama `Penye - Database Kostum`.
2. Catat **Spreadsheet ID** dari URL browser:
   `https://docs.google.com/spreadsheets/d/<SPREADSHEET_ID>/edit`
3. Berikan izin akses **Editor** kepada akun-akun Google yang akan terdaftar sebagai `Administrator` dan `Petugas` (serta minimal **Viewer** untuk pengguna `Viewer`, atau **Editor** jika mereka menjalankan Apps Script sebagai user).

---

## Bagian B: Menyiapkan Google Cloud Project Standar

Google Apps Script dan OAuth 2.0 Client **wajib** menggunakan Google Cloud Project yang sama.

1. Buka [Google Cloud Console](https://console.cloud.google.com) dan buat (atau pilih) Google Cloud Project standar.
2. Catat **Project Number** dari halaman Dashboard proyek.
3. Aktifkan API berikut di **APIs & Services > Library**:
   - **Apps Script API** (wajib untuk mekanisme `scripts.run`)
   - **Google Sheets API** (opsional/direkomendasikan)
4. Atur **OAuth Consent Screen** (**APIs & Services > OAuth consent screen**):
   - Pilih tipe *Internal* (untuk Google Workspace) atau *External*.
   - Tambahkan scope minimal:
     - `https://www.googleapis.com/auth/spreadsheets`
     - `https://www.googleapis.com/auth/userinfo.email`
     - `https://www.googleapis.com/auth/userinfo.profile`
   - Jika masih berstatus *Testing*, tambahkan seluruh email pengguna pada daftar **Test users**.
5. Buat **OAuth 2.0 Client ID** (**APIs & Services > Credentials > Create Credentials > OAuth client ID**):
   - Application type: **Web application**
   - Authorized JavaScript origins:
     - Domain hosting HTTPS PWA Anda (misal `https://penye.instansi.id` atau URL Cloudflare Pages / Netlify / Vercel / GitHub Pages)
     - Untuk pengembangan lokal: `http://localhost:5173` dan `http://localhost:4173`
   - Salin **Client ID** (`xxxx.apps.googleusercontent.com`). **Jangan pernah menyalin atau menaruh Client Secret di frontend.**

---

## Bagian C: Deploy Backend Google Apps Script (API Executable)

1. Buka [script.google.com](https://script.google.com) dan buat project Apps Script baru (atau gunakan `clasp`).
2. Unggah/salin seluruh file dari folder [`backend/`](../backend) ke project Apps Script:
   - `appsscript.json` (aktifkan *Show "appsscript.json" manifest file in editor* di Project Settings)
   - `Config.gs`
   - `Utility.gs`
   - `Database.gs`
   - `AuthService.gs`
   - `StockService.gs`
   - `CostumeService.gs`
   - `BorrowingService.gs`
   - `ReturnService.gs`
   - `MaintenanceService.gs`
   - `SyncService.gs`
   - `ReportService.gs`
   - `Code.gs`
3. Hubungkan project Apps Script ke Google Cloud Project standar:
   - Buka **Project Settings > Google Cloud Platform (GCP) Project > Change project**.
   - Masukkan **Project Number** dari Bagian B.
4. Konfigurasikan `SPREADSHEET_ID` dan Administrator awal (jalankan **sekali saja** dari editor Apps Script):
   - Tambahkan sementara fungsi pemanggil sekali pakai di editor atau jalankan dari console Apps Script:
     ```javascript
     function jalankanSetupAwal() {
       return setupPenyeDatabaseAndAdmin(
         'TEMPEL_SPREADSHEET_ID_ANDA_DI_SINI',
         'admin@instansi.com',
         'Administrator Utama'
       );
     }
     ```
   - Jalankan `jalankanSetupAwal()`, setujui izin OAuth, pastikan 11 sheet otomatis terbentuk di Google Spreadsheet, lalu hapus fungsi sementara `jalankanSetupAwal()` agar ID tidak tertinggal di kode sumber (nilai sudah tersimpan aman di **Script Properties > `SPREADSHEET_ID`**).
5. Deploy sebagai **API Executable**:
   - Klik **Deploy > New deployment**.
   - Pilih tipe **API Executable**.
   - Atur **Who has access**: pilih *Anyone* (atau *Only myself* / *Anyone within organization*). Kontrol akses tetap dijaga ketat oleh `AuthService.gs` melalui sheet `PENGGUNA`.
   - Klik **Deploy** dan catat **Deployment ID** (atau **Script ID** dari Project Settings jika menjalankan dalam `devMode`).

---

## Bagian D: Build & Deploy Frontend PWA (Static HTTPS Hosting)

Frontend PWA **wajib** di-host di layanan static hosting HTTPS terpisah dari Google Apps Script HTML Service (misal Cloudflare Pages, Netlify, Vercel, Nginx HTTPS, atau GitHub Pages) agar Service Worker dapat berjalan penuh saat offline.

1. Siapkan environment variables pada layanan hosting (atau file `frontend/.env` saat build):
   ```bash
   VITE_GOOGLE_CLIENT_ID=<OAUTH_CLIENT_ID_ANDA>
   VITE_APPS_SCRIPT_ID=<DEPLOYMENT_ID_ATAU_SCRIPT_ID_ANDA>
   VITE_APPS_SCRIPT_DEV_MODE=false
   VITE_APP_VERSION=1.0.0
   ```
   *(Catatan: Anda juga dapat membiarkan `.env` kosong lalu mengisikan Client ID & Script ID langsung dari halaman **Konfigurasi Google** di dalam aplikasi.)*
2. Build aplikasi:
   ```bash
   cd frontend
   npm ci
   npm run build
   ```
3. Hasil build di `frontend/dist/` sudah mencakup:
   - `index.html`, bundle JS/CSS/font lokal
   - `manifest.webmanifest`
   - `service-worker.js` dengan daftar precache otomatis seluruh aset build
   - `offline.html` dan seluruh ikon PWA di `icons/`
4. Deploy direktori `frontend/dist/` ke static hosting HTTPS dengan fallback SPA (`/* -> /index.html`, kecuali aset statis dan `/service-worker.js`).
5. Pastikan header respons untuk `/service-worker.js` menggunakan `Cache-Control: no-cache` agar pembaruan versi PWA langsung terdeteksi browser.

---

## Bagian E: Checklist Verifikasi Pasca-Deployment

1. Buka URL HTTPS aplikasi di desktop & Android Chrome.
2. Pastikan indikator instalasi PWA muncul (**Pasang Aplikasi PWA** / *Add to Home Screen*).
3. Login menggunakan akun Google yang terdaftar pada sheet `PENGGUNA`.
4. Periksa **Pengaturan > Koneksi Google & Database > Periksa Kesehatan DB** -> pastikan status `HEALTHY` (11 sheet valid).
5. Putus koneksi internet (Airplane Mode), tutup tab, lalu buka kembali PWA -> pastikan aplikasi terbuka dari cache Service Worker dan data kostum terbaca dari IndexedDB.
6. Catat satu perubahan offline -> pastikan status berubah menjadi `PENDING_SYNC`.
7. Aktifkan kembali internet -> klik **Sinkronkan Sekarang** (atau tunggu auto-sync) -> pastikan data masuk ke Google Spreadsheet dan status kembali `FULLY SYNCED`.
