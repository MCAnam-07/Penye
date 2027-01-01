import React from 'react';
import { usePenyeApp, type NavRoute } from '@/hooks/usePenyeApp';
import { AppLayout } from '@/layouts/AppLayout';
import { ToastContainer } from '@/components/ToastContainer';
import { AuthGatePage } from '@/pages/AuthGatePage';
import { DashboardPage } from '@/pages/DashboardPage';
import { CostumesPage } from '@/pages/CostumesPage';
import { StockMutationsPage } from '@/pages/StockMutationsPage';
import { BorrowingsPage } from '@/pages/BorrowingsPage';
import { ReturnsPage } from '@/pages/ReturnsPage';
import { MaintenancePage } from '@/pages/MaintenancePage';
import { ReportsPage } from '@/pages/ReportsPage';
import { SyncPage } from '@/pages/SyncPage';
import { ConflictResolutionPage } from '@/pages/ConflictResolutionPage';
import { SettingsPage } from '@/pages/SettingsPage';

const ROUTE_TITLES: Record<NavRoute, string> = {
  dashboard: 'Dashboard Inventaris Kostum',
  kostum: 'Data Kostum',
  mutasi: 'Mutasi Stok',
  peminjaman: 'Peminjaman Kostum',
  pengembalian: 'Pengembalian Kostum',
  perawatan: 'Perawatan & Perbaikan',
  laporan: 'Laporan & Ekspor Data',
  sinkronisasi: 'Sinkronisasi Hybrid Offline-Online',
  konflik: 'Conflict Resolution',
  pengaturan: 'Pengaturan & Audit Log',
};

export const App: React.FC = () => {
  const app = usePenyeApp();

  const renderPage = () => {
    switch (app.route) {
      case 'dashboard':
        return <DashboardPage app={app} />;
      case 'kostum':
        return <CostumesPage app={app} />;
      case 'mutasi':
        return <StockMutationsPage app={app} />;
      case 'peminjaman':
        return <BorrowingsPage app={app} />;
      case 'pengembalian':
        return <ReturnsPage app={app} />;
      case 'perawatan':
        return <MaintenancePage app={app} />;
      case 'laporan':
        return <ReportsPage app={app} />;
      case 'sinkronisasi':
        return <SyncPage app={app} />;
      case 'konflik':
        return <ConflictResolutionPage app={app} />;
      case 'pengaturan':
        return <SettingsPage app={app} />;
      default:
        return <DashboardPage app={app} />;
    }
  };

  const needsAuthGate = !app.account || app.account.isLocked;

  return (
    <>
      {needsAuthGate ? (
        <AuthGatePage app={app} />
      ) : (
        <AppLayout app={app} pageTitle={ROUTE_TITLES[app.route]}>
          {renderPage()}
        </AppLayout>
      )}
      <ToastContainer toasts={app.toasts} onDismiss={app.dismissToast} />
    </>
  );
};

export default App;
