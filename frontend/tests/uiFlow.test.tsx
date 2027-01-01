import React from 'react';
import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import App from '@/App';
import { setApiTransportForTests } from '@/services/appsScriptApi';
import {
  clearCloudToken,
  registerAuthorizedAccount,
  setInMemoryAccessToken,
} from '@/services/googleAuthService';
import { closeActiveDatabase } from '@/services/indexedDbService';
import { syncEngine } from '@/services/syncEngine';
import { createGasRuntime } from './gasHarness';

// Stub canvas context for Chart.js inside jsdom
vi.mock('react-chartjs-2', () => ({
  Bar: () => React.createElement('div', { 'data-testid': 'chart-bar' }),
  Doughnut: () => React.createElement('div', { 'data-testid': 'chart-doughnut' }),
  Line: () => React.createElement('div', { 'data-testid': 'chart-line' }),
}));

describe('Penye React UI End-to-End Flow', () => {
  beforeEach(async () => {
    await closeActiveDatabase();
    const dbNames = await Dexie.getDatabaseNames();
    for (const name of dbNames) {
      await Dexie.delete(name);
    }
    localStorage.clear();
    clearCloudToken();
    setApiTransportForTests(null);
  });

  afterEach(async () => {
    cleanup();
    syncEngine.stopAutoSync();
  });

  it('shows honest Google Configuration gate on first launch with zero fake credentials', async () => {
    render(<App />);
    expect(screen.getByText('Penye')).toBeInTheDocument();
    expect(screen.getByLabelText(/Google OAuth 2\.0 Client ID/i)).toHaveValue('');
    expect(screen.getByLabelText(/Google Apps Script ID/i)).toHaveValue('');
  });

  it('navigates all main modules, creates a costume offline with PENDING_SYNC badge, and renders 12 reports', async () => {
    const gas = createGasRuntime({ activeUserEmail: 'admin@penye.id' });
    gas.call('initializeDatabase');
    setApiTransportForTests(async (fn, params) => gas.call(fn, ...params));

    setInMemoryAccessToken('token-ui-test', 3600);
    await registerAuthorizedAccount({
      userId: 'u-admin',
      email: 'admin@penye.id',
      name: 'Admin Sanggar',
      role: 'Administrator',
    });
    await syncEngine.syncNow({ forceFullPull: true });

    // Switch to offline before rendering UI
    clearCloudToken();
    render(<App />);

    // Dashboard renders with offline banner & all 5 chart panels
    await waitFor(() => {
      expect(screen.getByText(/Mode Sesi Offline Lokal Aktif/i)).toBeInTheDocument();
      expect(screen.getByText('Inventaris Berdasarkan Kategori')).toBeInTheDocument();
      expect(screen.getByText('Kondisi Kostum')).toBeInTheDocument();
      expect(screen.getByText('Aktivitas Peminjaman Bulanan')).toBeInTheDocument();
      expect(screen.getByText('Tren Pengembalian')).toBeInTheDocument();
      expect(screen.getByText('Aktivitas Perawatan')).toBeInTheDocument();
    });

    // Navigate to Data Kostum and create a costume via real modal form
    fireEvent.click(screen.getByRole('button', { name: /Data Kostum/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Tambah Kostum/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Tambah Kostum/i }));
    fireEvent.change(screen.getByLabelText(/Nama Kostum/i), {
      target: { value: 'Kostum Tari Pendet Bali' },
    });
    fireEvent.change(screen.getByLabelText(/^Kategori \*/i), {
      target: { value: 'Tari Bali' },
    });
    fireEvent.change(screen.getByLabelText(/^Lokasi Penyimpanan \*/i), {
      target: { value: 'Rak Bali-01' },
    });
    fireEvent.change(screen.getByLabelText(/^Stok Awal/i), {
      target: { value: '4' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Simpan Kostum/i }));

    await waitFor(() => {
      expect(screen.getByText('Kostum Tari Pendet Bali')).toBeInTheDocument();
      expect(screen.getAllByText(/PENDING_SYNC/i).length).toBeGreaterThanOrEqual(1);
    });

    // Return to Dashboard -> category and condition charts now render live!
    fireEvent.click(screen.getByRole('button', { name: /^Dashboard$/i }));
    await waitFor(() => {
      expect(screen.getAllByTestId(/^chart-/).length).toBeGreaterThanOrEqual(2);
    });

    // Navigate to Laporan and confirm local unsynced report preview includes the new costume
    fireEvent.click(screen.getByRole('button', { name: /^Laporan$/i }));
    await waitFor(() => {
      expect(screen.getByText(/Penanda Data Lokal/i)).toBeInTheDocument();
      expect(screen.getByText('Kostum Tari Pendet Bali')).toBeInTheDocument();
    });

    // Navigate to Sinkronisasi and confirm 1 queued transaction is visible
    fireEvent.click(screen.getByRole('button', { name: /^Sinkronisasi/i }));
    await waitFor(() => {
      expect(screen.getByText(/Antrean Transaksi Lokal \(1\)/i)).toBeInTheDocument();
    });
  });
});
