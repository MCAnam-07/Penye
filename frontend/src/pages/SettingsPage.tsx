import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Database,
  HardDrive,
  Lock,
  Plus,
  RefreshCw,
  Shield,
  Users,
} from 'lucide-react';
import type {
  ActivityLog,
  ApplicationSettings,
  AppUser,
  UserRole,
} from '@/types/models';
import type { UsePenyeAppResult } from '@/hooks/usePenyeApp';
import { formatDateTimeId, getOrCreateDeviceId } from '@/utils/formatters';
import { appsScriptApi } from '@/services/appsScriptApi';
import { setLocalSessionPin } from '@/services/googleAuthService';
import {
  getActiveDb,
  getStorageQuotaInfo,
  getStoredApplicationSettings,
  pruneNonCriticalCaches,
  setMetaSetting,
  type StorageQuotaInfo,
} from '@/services/indexedDbService';
import { Modal } from '@/components/Modal';
import { StatusBadge } from '@/components/StatusBadge';

type SettingsTab = 'google' | 'app' | 'users' | 'device' | 'logs';

export const SettingsPage: React.FC<{ app: UsePenyeAppResult }> = ({ app }) => {
  const [tab, setTab] = useState<SettingsTab>('google');

  // Google connection config
  const [clientId, setClientId] = useState(app.googleConfig.clientId);
  const [scriptId, setScriptId] = useState(app.googleConfig.scriptId);
  const [devMode, setDevMode] = useState(app.googleConfig.devMode);
  const [dbHealth, setDbHealth] = useState<{
    status: string;
    spreadsheet_name: string;
    valid_schema: boolean;
    total_sync_logs: number;
    total_conflicts: number;
    checked_at: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  // App info
  const [appSettings, setAppSettings] = useState<ApplicationSettings>({
    nama_aplikasi: 'Penye',
    nama_instansi: 'Unit Pengelola Inventaris Kostum',
    logo_url: '',
    timezone: 'Asia/Jakarta',
    versi_aplikasi: '1.0.0',
    konfigurasi_sinkronisasi: '{}',
  });

  // Users (Admin)
  const [users, setUsers] = useState<AppUser[]>([]);
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [userForm, setUserForm] = useState({
    email_google: '',
    nama_pengguna: '',
    role: 'Petugas' as UserRole,
    status_akses: 'Aktif' as 'Aktif' | 'Nonaktif',
  });

  // Device & Security
  const [quota, setQuota] = useState<StorageQuotaInfo | null>(null);
  const [newPin, setNewPin] = useState('');

  // Logs
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [logModuleFilter, setLogModuleFilter] = useState('');

  useEffect(() => {
    const loadLocal = async () => {
      const db = getActiveDb();
      const [storedSettings, localUsers, localLogs, qInfo] = await Promise.all([
        getStoredApplicationSettings(),
        db.users.toArray(),
        db.activityLogs.orderBy('waktu_aktivitas').reverse().limit(200).toArray(),
        getStorageQuotaInfo(),
      ]);
      setAppSettings(storedSettings);
      setUsers(localUsers);
      setLogs(localLogs);
      setQuota(qInfo);
    };
    void loadLocal();
  }, [app.dataVersion]);

  const handleSaveGoogleCfg = (e: React.FormEvent) => {
    e.preventDefault();
    app.updateGoogleConfig({ clientId, scriptId, devMode });
  };

  const handleCheckHealth = async () => {
    setBusy(true);
    try {
      const health = await appsScriptApi.getDatabaseHealth();
      setDbHealth(health);
      app.pushToast(
        health.valid_schema ? 'success' : 'warning',
        `Status Database: ${health.status}`,
        `Spreadsheet "${health.spreadsheet_name}" berhasil diperiksa.`
      );
    } catch (err) {
      app.pushToast(
        'danger',
        'Gagal memeriksa Google Spreadsheet',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setBusy(false);
    }
  };

  const handleInitDb = async () => {
    setBusy(true);
    try {
      const res = await appsScriptApi.initializeDatabase();
      app.pushToast(
        'success',
        'Inisialisasi database selesai',
        `${res.created_sheets.length} sheet dibuat, ${res.verified_sheets.length} sheet terverifikasi tanpa menghapus data lama.`
      );
      await handleCheckHealth();
    } catch (err) {
      app.pushToast(
        'danger',
        'Gagal menginisialisasi database',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSaveAppSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (app.cloudAuthenticated && app.permissions.canManageSettings) {
        const updated = await appsScriptApi.saveApplicationSettings({
          ...appSettings,
          device_id: getOrCreateDeviceId(),
        });
        await setMetaSetting('app_settings', updated);
        setAppSettings(updated);
        app.pushToast('success', 'Pengaturan instansi tersimpan ke Google Spreadsheet');
      } else {
        await setMetaSetting('app_settings', appSettings);
        app.pushToast(
          'warning',
          'Pengaturan disimpan lokal',
          'Login online sebagai Administrator untuk menyimpannya ke sheet PENGATURAN pusat.'
        );
      }
      app.notifyDataChanged();
    } catch (err) {
      app.pushToast('danger', 'Gagal menyimpan pengaturan', err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!app.cloudAuthenticated) {
      app.pushToast('warning', 'Perlu koneksi online', 'Pengelolaan pengguna membutuhkan koneksi ke server.');
      return;
    }
    setBusy(true);
    try {
      await appsScriptApi.saveUser({
        ...userForm,
        device_id: getOrCreateDeviceId(),
      });
      const latest = await appsScriptApi.getUsers();
      await getActiveDb().users.clear();
      await getActiveDb().users.bulkPut(latest);
      setUsers(latest);
      setUserModalOpen(false);
      app.pushToast('success', 'Akses pengguna berhasil diperbarui');
    } catch (err) {
      app.pushToast('danger', 'Gagal menyimpan pengguna', err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSetPin = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await setLocalSessionPin(newPin);
      setNewPin('');
      app.pushToast('success', 'PIN kunci sesi lokal disimpan', 'Gunakan PIN ini saat membuka sesi yang dikunci.');
    } catch (err) {
      app.pushToast('danger', 'Gagal mengatur PIN', err instanceof Error ? err.message : String(err));
    }
  };

  const handlePruneCaches = async () => {
    const res = await pruneNonCriticalCaches();
    const qInfo = await getStorageQuotaInfo();
    setQuota(qInfo);
    app.pushToast(
      'info',
      'Cache log dibersihkan',
      `${res.removedLogs} log aktivitas lama & ${res.removedSyncLogs} log sinkronisasi dipangkas. Antrean transaksi tetap aman.`
    );
  };

  const filteredLogs = logModuleFilter
    ? logs.filter((l) => l.modul.toUpperCase() === logModuleFilter)
    : logs;

  const formatBytes = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="panel">
        <div className="tab-bar">
          <button
            type="button"
            className={`tab-btn ${tab === 'google' ? 'active' : ''}`}
            onClick={() => setTab('google')}
          >
            Koneksi Google & Database
          </button>
          <button
            type="button"
            className={`tab-btn ${tab === 'app' ? 'active' : ''}`}
            onClick={() => setTab('app')}
          >
            Aplikasi & Tema
          </button>
          <button
            type="button"
            className={`tab-btn ${tab === 'users' ? 'active' : ''}`}
            onClick={() => setTab('users')}
          >
            Pengguna ({users.length})
          </button>
          <button
            type="button"
            className={`tab-btn ${tab === 'device' ? 'active' : ''}`}
            onClick={() => setTab('device')}
          >
            Perangkat & Keamanan Lokal
          </button>
          <button
            type="button"
            className={`tab-btn ${tab === 'logs' ? 'active' : ''}`}
            onClick={() => setTab('logs')}
          >
            Log Aktivitas ({logs.length})
          </button>
        </div>

        <div className="panel-body">
          {tab === 'google' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
              <form onSubmit={handleSaveGoogleCfg} className="form-grid">
                <div className="form-field full">
                  <label className="form-label" htmlFor="set-client">
                    Google OAuth 2.0 Client ID
                  </label>
                  <input
                    id="set-client"
                    className="input mono"
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value)}
                    placeholder="xxxx.apps.googleusercontent.com"
                  />
                </div>
                <div className="form-field full">
                  <label className="form-label" htmlFor="set-script">
                    Google Apps Script ID / API Executable Deployment ID
                  </label>
                  <input
                    id="set-script"
                    className="input mono"
                    value={scriptId}
                    onChange={(e) => setScriptId(e.target.value)}
                    placeholder="Masukkan Script ID dari Apps Script"
                  />
                  <span className="form-hint">
                    Spreadsheet ID disimpan aman di Script Properties Apps Script, bukan di browser.
                  </span>
                </div>
                <div className="form-field full">
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <input
                      type="checkbox"
                      checked={devMode}
                      onChange={(e) => setDevMode(e.target.checked)}
                    />
                    <span>Gunakan devMode Apps Script API</span>
                  </label>
                </div>
                <div className="form-field full" style={{ flexDirection: 'row', gap: 10 }}>
                  <button type="submit" className="btn btn-primary">
                    <CheckCircle2 size={15} /> Simpan Konfigurasi
                  </button>
                </div>
              </form>

              <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 18 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                  <div>
                    <h3 style={{ margin: 0, fontSize: 14.5, color: 'var(--navy-900)' }}>
                      Kesehatan & Inisialisasi Google Spreadsheet
                    </h3>
                    <p style={{ margin: '2px 0 0', fontSize: 12.5, color: 'var(--text-muted)' }}>
                      Verifikasi 11 sheet pusat atau buat sheet/header yang belum ada tanpa menghapus data lama.
                    </p>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={busy || !app.cloudAuthenticated}
                      onClick={() => void handleCheckHealth()}
                    >
                      <Database size={14} /> Periksa Kesehatan DB
                    </button>
                    {app.permissions.canManageSettings && (
                      <button
                        type="button"
                        className="btn btn-navy btn-sm"
                        disabled={busy || !app.cloudAuthenticated}
                        onClick={() => void handleInitDb()}
                      >
                        <RefreshCw size={14} /> Inisialisasi Sheet Otomatis
                      </button>
                    )}
                  </div>
                </div>

                {dbHealth && (
                  <div className="alert-banner success" style={{ marginTop: 14 }}>
                    <div>
                      <strong>{dbHealth.spreadsheet_name}</strong> — Status:{' '}
                      <strong>{dbHealth.status}</strong> · Skema Valid:{' '}
                      {dbHealth.valid_schema ? 'Ya (11 Sheet)' : 'Perlu Inisialisasi'} · Sync Logs:{' '}
                      {dbHealth.total_sync_logs} · Diperiksa: {formatDateTimeId(dbHealth.checked_at)}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'app' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
              <form onSubmit={handleSaveAppSettings} className="form-grid">
                <div className="form-field">
                  <label className="form-label" htmlFor="app-name">
                    Nama Aplikasi
                  </label>
                  <input
                    id="app-name"
                    className="input"
                    value={appSettings.nama_aplikasi}
                    onChange={(e) => setAppSettings({ ...appSettings, nama_aplikasi: e.target.value })}
                  />
                </div>
                <div className="form-field">
                  <label className="form-label" htmlFor="app-inst">
                    Nama Instansi / Sanggar (Tercetak di Laporan)
                  </label>
                  <input
                    id="app-inst"
                    className="input"
                    value={appSettings.nama_instansi}
                    onChange={(e) => setAppSettings({ ...appSettings, nama_instansi: e.target.value })}
                  />
                </div>
                <div className="form-field">
                  <label className="form-label" htmlFor="app-tz">
                    Zona Waktu
                  </label>
                  <select
                    id="app-tz"
                    className="select"
                    value={appSettings.timezone}
                    onChange={(e) => setAppSettings({ ...appSettings, timezone: e.target.value })}
                  >
                    <option value="Asia/Jakarta">Asia/Jakarta (WIB)</option>
                    <option value="Asia/Makassar">Asia/Makassar (WITA)</option>
                    <option value="Asia/Jayapura">Asia/Jayapura (WIT)</option>
                  </select>
                </div>
                <div className="form-field">
                  <label className="form-label" htmlFor="app-logo">
                    URL Logo Instansi (HTTPS opsional)
                  </label>
                  <input
                    id="app-logo"
                    type="url"
                    className="input"
                    value={appSettings.logo_url}
                    onChange={(e) => setAppSettings({ ...appSettings, logo_url: e.target.value })}
                    placeholder="https://..."
                  />
                </div>
                <div className="form-field full" style={{ flexDirection: 'row' }}>
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    Simpan Informasi Aplikasi
                  </button>
                </div>
              </form>

              <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 18 }}>
                <h3 style={{ margin: '0 0 12px', fontSize: 14.5, color: 'var(--navy-900)' }}>
                  Preferensi Antarmuka (Disimpan Lokal)
                </h3>
                <div className="form-grid">
                  <div className="form-field">
                    <label className="form-label" htmlFor="ui-theme">
                      Kontras Tema
                    </label>
                    <select
                      id="ui-theme"
                      className="select"
                      value={app.theme}
                      onChange={(e) => app.setTheme(e.target.value as 'light' | 'high-contrast')}
                    >
                      <option value="light">Standar (Navy & Putih)</option>
                      <option value="high-contrast">Kontras Tinggi</option>
                    </select>
                  </div>
                  <div className="form-field">
                    <label className="form-label" htmlFor="ui-density">
                      Kepadatan Tata Letak
                    </label>
                    <select
                      id="ui-density"
                      className="select"
                      value={app.density}
                      onChange={(e) => app.setDensity(e.target.value as 'comfortable' | 'compact')}
                    >
                      <option value="comfortable">Nyaman</option>
                      <option value="compact">Ringkas</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === 'users' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="toolbar">
                <div>
                  <h3 style={{ margin: 0, fontSize: 14.5, color: 'var(--navy-900)' }}>
                    Daftar Pengguna Terotorisasi (Sheet PENGGUNA)
                  </h3>
                  <p style={{ margin: '2px 0 0', fontSize: 12.5, color: 'var(--text-muted)' }}>
                    Backend hanya mengizinkan akun Google aktif yang terdaftar pada daftar ini.
                  </p>
                </div>
                {app.permissions.canManageUsers && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={!app.cloudAuthenticated}
                    onClick={() => {
                      setUserForm({
                        email_google: '',
                        nama_pengguna: '',
                        role: 'Petugas',
                        status_akses: 'Aktif',
                      });
                      setUserModalOpen(true);
                    }}
                  >
                    <Plus size={14} /> Tambah / Ubah Pengguna
                  </button>
                )}
              </div>

              {users.length === 0 ? (
                <div className="empty-state">
                  <Users size={26} />
                  <span>
                    Daftar pengguna hanya dapat diakses oleh Administrator setelah sinkronisasi online.
                  </span>
                </div>
              ) : (
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Nama</th>
                      <th>Email Google</th>
                      <th>Role</th>
                      <th>Status Akses</th>
                      <th>Diperbarui</th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((u) => (
                      <tr key={u.user_id}>
                        <td style={{ fontWeight: 600 }}>{u.nama_pengguna}</td>
                        <td className="mono">{u.email_google}</td>
                        <td>
                          <StatusBadge tone="info">{u.role}</StatusBadge>
                        </td>
                        <td>
                          <StatusBadge tone={u.status_akses === 'Aktif' ? 'success' : 'danger'}>
                            {u.status_akses}
                          </StatusBadge>
                        </td>
                        <td className="tabular-nums">{formatDateTimeId(u.updated_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {tab === 'device' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
              <div className="form-grid">
                <div className="kpi-mini-tile">
                  <span className="kpi-mini-label">ID Perangkat (Device ID)</span>
                  <span className="mono" style={{ fontWeight: 700, marginTop: 4 }}>
                    {getOrCreateDeviceId()}
                  </span>
                </div>
                <div className="kpi-mini-tile">
                  <span className="kpi-mini-label">Status Service Worker PWA</span>
                  <span style={{ fontWeight: 700, marginTop: 4 }}>
                    {app.pwaState.swRegistered
                      ? 'Aktif (Siap Offline)'
                      : app.pwaState.swError || 'Belum Terdaftar'}
                  </span>
                </div>
                <div className="kpi-mini-tile">
                  <span className="kpi-mini-label">Isolasi Database Akun</span>
                  <span className="mono" style={{ fontWeight: 700, marginTop: 4 }}>
                    PenyeDB_{app.account?.accountKey || 'unassigned'}
                  </span>
                </div>
                <div className="kpi-mini-tile">
                  <span className="kpi-mini-label">Kuota Penyimpanan Lokal</span>
                  <span className="tabular-nums" style={{ fontWeight: 700, marginTop: 4 }}>
                    {quota?.supported
                      ? `${formatBytes(quota.usageBytes)} / ${formatBytes(quota.quotaBytes)} (${quota.usagePercent}%)`
                      : 'Tidak didukung browser'}
                  </span>
                </div>
              </div>

              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => void handlePruneCaches()}>
                  <HardDrive size={14} /> Pangkas Cache Log Lama (Aman untuk Antrean)
                </button>
                <button type="button" className="btn btn-navy btn-sm" onClick={app.lockSession}>
                  <Lock size={14} /> Kunci Sesi Lokal Sekarang
                </button>
              </div>

              <form
                onSubmit={handleSetPin}
                style={{
                  borderTop: '1px solid var(--border-subtle)',
                  paddingTop: 18,
                  maxWidth: 420,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <h3 style={{ margin: 0, fontSize: 14.5, color: 'var(--navy-900)', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Shield size={16} /> Atur PIN Kunci Sesi Lokal
                </h3>
                <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-muted)' }}>
                  Melindungi akses data kostum offline pada perangkat bersama. PIN disimpan dalam
                  bentuk hash SHA-256.
                </p>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    type="password"
                    minLength={4}
                    required
                    className="input"
                    style={{ flex: 1 }}
                    value={newPin}
                    onChange={(e) => setNewPin(e.target.value)}
                    placeholder="Minimal 4 digit/karakter"
                  />
                  <button type="submit" className="btn btn-primary">
                    Simpan PIN
                  </button>
                </div>
              </form>
            </div>
          )}

          {tab === 'logs' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="toolbar">
                <select
                  className="select"
                  value={logModuleFilter}
                  onChange={(e) => setLogModuleFilter(e.target.value)}
                  aria-label="Filter modul log"
                >
                  <option value="">Semua Modul</option>
                  <option value="KOSTUM">KOSTUM</option>
                  <option value="MUTASI_STOK">MUTASI_STOK</option>
                  <option value="PEMINJAMAN">PEMINJAMAN</option>
                  <option value="PENGEMBALIAN">PENGEMBALIAN</option>
                  <option value="PERAWATAN">PERAWATAN</option>
                  <option value="SINKRONISASI">SINKRONISASI</option>
                  <option value="PENGATURAN">PENGATURAN</option>
                </select>
                <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                  Menampilkan {filteredLogs.length} catatan aktivitas
                </span>
              </div>

              <div className="table-container">
                {filteredLogs.length === 0 ? (
                  <div className="empty-state">Belum ada log aktivitas.</div>
                ) : (
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Waktu</th>
                        <th>Modul</th>
                        <th>Aktivitas</th>
                        <th>Pengguna</th>
                        <th>Mode</th>
                        <th>Deskripsi</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredLogs.map((l) => (
                        <tr key={l.log_id}>
                          <td className="tabular-nums" style={{ whiteSpace: 'nowrap' }}>
                            {formatDateTimeId(l.waktu_aktivitas)}
                          </td>
                          <td>
                            <StatusBadge tone="neutral">{l.modul}</StatusBadge>
                          </td>
                          <td className="mono">{l.jenis_aktivitas}</td>
                          <td>{l.pengguna}</td>
                          <td>
                            <StatusBadge tone={l.mode_operasi === 'OFFLINE' ? 'warning' : 'info'}>
                              {l.mode_operasi}
                            </StatusBadge>
                          </td>
                          <td>{l.deskripsi}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Add/Edit User Modal */}
      <Modal
        open={userModalOpen}
        title="Tambah / Perbarui Pengguna Penye"
        onClose={() => setUserModalOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setUserModalOpen(false)}>
              Batal
            </button>
            <button type="submit" form="user-form" className="btn btn-primary" disabled={busy}>
              Simpan Pengguna
            </button>
          </>
        }
      >
        <form id="user-form" onSubmit={handleSaveUser} className="form-grid">
          <div className="form-field full">
            <label className="form-label" htmlFor="u-email">
              Email Akun Google *
            </label>
            <input
              id="u-email"
              type="email"
              required
              className="input"
              value={userForm.email_google}
              onChange={(e) => setUserForm({ ...userForm, email_google: e.target.value })}
              placeholder="petugas@gmail.com"
            />
          </div>
          <div className="form-field full">
            <label className="form-label" htmlFor="u-name">
              Nama Pengguna *
            </label>
            <input
              id="u-name"
              required
              className="input"
              value={userForm.nama_pengguna}
              onChange={(e) => setUserForm({ ...userForm, nama_pengguna: e.target.value })}
            />
          </div>
          <div className="form-field">
            <label className="form-label" htmlFor="u-role">
              Peran (Role)
            </label>
            <select
              id="u-role"
              className="select"
              value={userForm.role}
              onChange={(e) => setUserForm({ ...userForm, role: e.target.value as UserRole })}
            >
              <option value="Administrator">Administrator</option>
              <option value="Petugas">Petugas</option>
              <option value="Viewer">Viewer</option>
            </select>
          </div>
          <div className="form-field">
            <label className="form-label" htmlFor="u-status">
              Status Akses
            </label>
            <select
              id="u-status"
              className="select"
              value={userForm.status_akses}
              onChange={(e) =>
                setUserForm({ ...userForm, status_akses: e.target.value as 'Aktif' | 'Nonaktif' })
              }
            >
              <option value="Aktif">Aktif</option>
              <option value="Nonaktif">Nonaktif</option>
            </select>
          </div>
        </form>
      </Modal>
    </div>
  );
};
