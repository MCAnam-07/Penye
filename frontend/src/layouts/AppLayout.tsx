import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  ClipboardCheck,
  CloudOff,
  Download,
  FileSpreadsheet,
  GitCompareArrows,
  LayoutDashboard,
  Lock,
  LogIn,
  LogOut,
  Menu,
  RefreshCw,
  RotateCcw,
  Settings,
  Shirt,
  Wrench,
  X,
} from 'lucide-react';
import type { NavRoute, UsePenyeAppResult } from '@/hooks/usePenyeApp';
import { formatDateTimeId } from '@/utils/formatters';
import { pwaManager } from '@/pwa/pwaManager';
import { PenyeLogo } from '@/components/PenyeLogo';
import { getConnectionPillMeta } from '@/components/StatusBadge';

interface AppLayoutProps {
  app: UsePenyeAppResult;
  pageTitle: string;
  children: React.ReactNode;
}

interface NavItemDef {
  id: NavRoute;
  label: string;
  icon: React.ReactNode;
  section: 'Operasional' | 'Transaksi' | 'Pelaporan & Sistem';
}

const NAV_ITEMS: NavItemDef[] = [
  { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard size={17} />, section: 'Operasional' },
  { id: 'kostum', label: 'Data Kostum', icon: <Shirt size={17} />, section: 'Operasional' },
  { id: 'mutasi', label: 'Mutasi Stok', icon: <ArrowLeftRight size={17} />, section: 'Operasional' },
  { id: 'peminjaman', label: 'Peminjaman', icon: <ClipboardCheck size={17} />, section: 'Transaksi' },
  { id: 'pengembalian', label: 'Pengembalian', icon: <RotateCcw size={17} />, section: 'Transaksi' },
  { id: 'perawatan', label: 'Perawatan', icon: <Wrench size={17} />, section: 'Transaksi' },
  { id: 'laporan', label: 'Laporan', icon: <FileSpreadsheet size={17} />, section: 'Pelaporan & Sistem' },
  { id: 'sinkronisasi', label: 'Sinkronisasi', icon: <RefreshCw size={17} />, section: 'Pelaporan & Sistem' },
  { id: 'konflik', label: 'Resolusi Konflik', icon: <GitCompareArrows size={17} />, section: 'Pelaporan & Sistem' },
  { id: 'pengaturan', label: 'Pengaturan', icon: <Settings size={17} />, section: 'Pelaporan & Sistem' },
];

export const AppLayout: React.FC<AppLayoutProps> = ({ app, pageTitle, children }) => {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const pill = getConnectionPillMeta(app.syncStatus.connectionState);
  const totalPending = app.syncStatus.pendingCount + app.syncStatus.failedCount;
  const sections: Array<NavItemDef['section']> = ['Operasional', 'Transaksi', 'Pelaporan & Sistem'];

  const handleSelectNav = (id: NavRoute) => {
    app.setRoute(id);
    setDrawerOpen(false);
  };

  return (
    <div className="app-shell">
      <div
        className={`sidebar-backdrop ${drawerOpen ? 'open' : ''}`}
        onClick={() => setDrawerOpen(false)}
      />

      <aside className={`sidebar ${drawerOpen ? 'open' : ''}`} aria-label="Navigasi utama Penye">
        <div className="sidebar-brand">
          <div className="sidebar-brand-group">
            <PenyeLogo size={34} />
            <div>
              <div className="sidebar-brand-title">Penye</div>
              <div className="sidebar-brand-sub">Manajemen Data Kostum</div>
            </div>
          </div>
          <button
            type="button"
            className="mobile-menu-btn"
            style={{ background: 'transparent', borderColor: 'rgba(255,255,255,0.2)', color: '#fff' }}
            onClick={() => setDrawerOpen(false)}
            aria-label="Tutup menu"
          >
            <X size={18} />
          </button>
        </div>

        <nav className="sidebar-nav">
          {sections.map((section) => (
            <React.Fragment key={section}>
              <div className="sidebar-section-label">{section}</div>
              {NAV_ITEMS.filter((item) => item.section === section).map((item) => {
                const isActive = app.route === item.id;
                let badgeCount = 0;
                let badgeClass = 'warn';
                if (item.id === 'sinkronisasi' && totalPending > 0) {
                  badgeCount = totalPending;
                  badgeClass = app.syncStatus.failedCount > 0 ? 'danger' : 'warn';
                }
                if (item.id === 'konflik' && app.syncStatus.conflictCount > 0) {
                  badgeCount = app.syncStatus.conflictCount;
                  badgeClass = 'danger';
                }

                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`nav-item ${isActive ? 'active' : ''}`}
                    onClick={() => handleSelectNav(item.id)}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                    {badgeCount > 0 && (
                      <span className={`nav-item-badge ${badgeClass}`}>{badgeCount}</span>
                    )}
                  </button>
                );
              })}
            </React.Fragment>
          ))}
        </nav>

        <div className="sidebar-footer">
          {app.pwaState.canInstall && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              style={{ width: '100%' }}
              onClick={() => void pwaManager.promptInstall()}
            >
              <Download size={14} /> Pasang Aplikasi PWA
            </button>
          )}

          {app.account && (
            <div className="sidebar-account-card">
              <div className="sidebar-account-name">{app.account.name}</div>
              <div className="sidebar-account-meta">{app.account.email}</div>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginTop: 8,
                  gap: 6,
                }}
              >
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    padding: '2px 7px',
                    borderRadius: 999,
                    background: 'rgba(20, 184, 166, 0.2)',
                    color: '#5eead4',
                  }}
                >
                  {app.account.role}
                </span>
                <div style={{ display: 'flex', gap: 4 }}>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    style={{ color: '#cbd5e1', width: 28, height: 28 }}
                    title="Kunci sesi lokal"
                    aria-label="Kunci sesi lokal"
                    onClick={app.lockSession}
                  >
                    <Lock size={14} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    style={{ color: '#cbd5e1', width: 28, height: 28 }}
                    title="Keluar akun"
                    aria-label="Keluar akun"
                    onClick={app.signOut}
                  >
                    <LogOut size={14} />
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </aside>

      <div className="main-area">
        <header className="top-header">
          <div className="header-left">
            <button
              type="button"
              className="mobile-menu-btn"
              onClick={() => setDrawerOpen(true)}
              aria-label="Buka menu navigasi"
            >
              <Menu size={18} />
            </button>
            <h1 className="header-page-title">{pageTitle}</h1>
          </div>

          <div className="header-right">
            <div className="header-sync-meta tabular-nums">
              <span>Sinkronisasi terakhir: {formatDateTimeId(app.syncStatus.lastSyncAt)}</span>
              <span>
                Antrean: {app.syncStatus.pendingCount} pending
                {app.syncStatus.conflictCount > 0
                  ? ` · ${app.syncStatus.conflictCount} konflik`
                  : ''}
                {app.syncStatus.failedCount > 0 ? ` · ${app.syncStatus.failedCount} gagal` : ''}
              </span>
            </div>

            <button
              type="button"
              className={`sync-telemetry-pill ${pill.className}`}
              onClick={() =>
                app.setRoute(app.syncStatus.conflictCount > 0 ? 'konflik' : 'sinkronisasi')
              }
              title="Lihat detail status koneksi dan antrean sinkronisasi"
            >
              {pill.icon}
              <span>{pill.label}</span>
              {totalPending > 0 && <span className="tabular-nums">({totalPending})</span>}
            </button>

            {app.cloudAuthenticated ? (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={app.syncStatus.isSyncing}
                onClick={() => void app.triggerManualSync(false)}
              >
                <RefreshCw size={14} className={app.syncStatus.isSyncing ? 'spin' : ''} />
                <span>Sinkronkan Sekarang</span>
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-navy btn-sm"
                disabled={app.authBusy}
                onClick={() => void app.signInWithGoogle(app.account?.email)}
              >
                <LogIn size={14} />
                <span>{app.authBusy ? 'Menghubungkan...' : 'Login Google'}</span>
              </button>
            )}
          </div>
        </header>

        <main className="content-body">
          {app.pwaState.swUpdateAvailable && (
            <div className="alert-banner info" role="status">
              <div className="alert-banner-content">
                <Download size={17} />
                <div>
                  <strong>Pembaruan aplikasi Penye tersedia.</strong> Perbarui tanpa menghapus antrean
                  sinkronisasi lokal Anda.
                </div>
              </div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void pwaManager.applyServiceWorkerUpdate()}
              >
                Muat Ulang Versi Baru
              </button>
            </div>
          )}

          {!app.cloudAuthenticated && (
            <div className="alert-banner warning" role="status">
              <div className="alert-banner-content">
                <CloudOff size={17} style={{ flexShrink: 0, marginTop: 2 }} />
                <div>
                  <strong>Mode Sesi Offline Lokal Aktif.</strong>{' '}
                  {app.syncStatus.browserOnline
                    ? 'Token OAuth Google belum aktif atau sudah kedaluwarsa. Perubahan baru disimpan di IndexedDB dengan status PENDING_SYNC dan memerlukan login Google untuk disinkronkan ke Google Spreadsheet.'
                    : 'Perangkat tidak terhubung ke internet. Anda tetap dapat mencatat kostum, peminjaman, pengembalian, perawatan, dan membuat laporan dari data lokal. Stok ditampilkan sebagai estimasi lokal.'}
                </div>
              </div>
              {app.syncStatus.browserOnline && (
                <button
                  type="button"
                  className="btn btn-navy btn-sm"
                  disabled={app.authBusy}
                  onClick={() => void app.signInWithGoogle(app.account?.email)}
                >
                  Login Ulang Google
                </button>
              )}
            </div>
          )}

          {app.syncStatus.conflictCount > 0 && app.route !== 'konflik' && (
            <div className="alert-banner danger" role="alert">
              <div className="alert-banner-content">
                <AlertTriangle size={17} style={{ flexShrink: 0, marginTop: 2 }} />
                <div>
                  <strong>{app.syncStatus.conflictCount} konflik sinkronisasi terdeteksi.</strong> Data
                  server tidak ditimpa otomatis. Tinjau perbandingan data lokal dan server pada
                  halaman Resolusi Konflik.
                </div>
              </div>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={() => app.setRoute('konflik')}
              >
                Tinjau Konflik
              </button>
            </div>
          )}

          {!app.syncStatus.initialSyncCompleted && app.syncStatus.pendingCount === 0 && (
            <div className="alert-banner info" role="status">
              <div className="alert-banner-content">
                <CloudOff size={17} style={{ flexShrink: 0, marginTop: 2 }} />
                <div>
                  <strong>Data lokal belum pernah disinkronkan dari Google Spreadsheet.</strong> Lakukan
                  login Google online pertama kali untuk menarik data resmi dan mengaktifkan cache
                  offline penuh.
                </div>
              </div>
            </div>
          )}

          {children}
        </main>
      </div>
    </div>
  );
};
