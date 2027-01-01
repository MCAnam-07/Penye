import React, { useEffect, useState } from 'react';
import {
  ArcElement,
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Filler,
  Legend,
  LinearScale,
  LineElement,
  PointElement,
  Tooltip,
} from 'chart.js';
import { Bar, Doughnut, Line } from 'react-chartjs-2';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Layers,
  PackageCheck,
  RefreshCw,
  Shirt,
  Wrench,
} from 'lucide-react';
import type { DashboardData } from '@/types/models';
import type { UsePenyeAppResult } from '@/hooks/usePenyeApp';
import { formatDateTimeId, formatNumberId } from '@/utils/formatters';
import { getActiveDb } from '@/services/indexedDbService';
import { syncEngine } from '@/services/syncEngine';
import { StatusBadge } from '@/components/StatusBadge';

ChartJS.register(
  CategoryScale,
  LinearScale,
  BarElement,
  LineElement,
  PointElement,
  ArcElement,
  Tooltip,
  Legend,
  Filler
);

const CHART_PALETTE = ['#0f2137', '#0d9488', '#0284c7', '#d97706', '#e11d48', '#64748b'];

export const DashboardPage: React.FC<{ app: UsePenyeAppResult }> = ({ app }) => {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      try {
        const fresh = await syncEngine.rebuildLocalDashboardCache(
          app.syncStatus.connectionState === 'FULLY_SYNCED'
        );
        if (active) setData(fresh);
      } catch {
        const cached = await getActiveDb().dashboardCache.get('main_dashboard');
        if (active && cached) setData(cached.value);
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [app.dataVersion, app.syncStatus.connectionState]);

  if (loading && !data) {
    return (
      <div className="panel">
        <div className="empty-state">
          <RefreshCw size={24} className="spin" />
          <p className="empty-state-title">Memuat ringkasan inventaris kostum...</p>
        </div>
      </div>
    );
  }

  const m = data?.metrics ?? {
    total_jenis_kostum: 0,
    total_unit_kostum: 0,
    stok_tersedia: 0,
    sedang_dipinjam: 0,
    dalam_perawatan: 0,
    kostum_rusak: 0,
    total_transaksi: 0,
    transaksi_belum_dikembalikan: 0,
    transaksi_terlambat: 0,
    pending_sync_count: 0,
  };

  const charts = data?.charts ?? {
    inventory_by_category: [],
    condition_breakdown: [],
    monthly_borrowing: [],
    return_trends: [],
    maintenance_activity: [],
  };

  const commonOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        display: false,
      },
    },
    scales: {
      y: {
        beginAtZero: true,
        ticks: { precision: 0, color: '#64748b' },
        grid: { color: '#f1f5f9' },
      },
      x: {
        ticks: { color: '#475569' },
        grid: { display: false },
      },
    },
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* Freshness & Quick Action Bar */}
      <div className="toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <StatusBadge tone={data?.source === 'SERVER_SYNCED' ? 'success' : 'warning'}>
            {data?.source === 'SERVER_SYNCED' ? (
              <>
                <CheckCircle2 size={12} /> Data Tersinkronisasi Server
              </>
            ) : (
              <>
                <Clock size={12} /> Membaca Cache Lokal Perangkat
              </>
            )}
          </StatusBadge>
          <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }} className="tabular-nums">
            Pembaruan data: {formatDateTimeId(data?.generated_at)}
          </span>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {app.permissions.canWriteInventory && (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => app.setRoute('kostum')}>
              <Shirt size={14} /> Kelola Kostum
            </button>
          )}
          {app.permissions.canManageTransactions && (
            <button type="button" className="btn btn-navy btn-sm" onClick={() => app.setRoute('peminjaman')}>
              <ClipboardCheck size={14} /> Catat Peminjaman
            </button>
          )}
        </div>
      </div>

      {/* Primary Operational KPI Strip (4 core inventory metrics) */}
      <section className="kpi-primary-strip" aria-label="Ringkasan stok utama">
        <div className="kpi-primary-cell">
          <span className="kpi-label">
            <Layers size={14} color="#0f2137" /> Total Unit Kostum
          </span>
          <span className="kpi-value">{formatNumberId(m.total_unit_kostum)}</span>
          <span className="kpi-caption tabular-nums">
            Dari {formatNumberId(m.total_jenis_kostum)} jenis kostum aktif
          </span>
        </div>

        <div className="kpi-primary-cell">
          <span className="kpi-label">
            <PackageCheck size={14} color="#0d9488" /> Stok Tersedia
          </span>
          <span className="kpi-value accent">{formatNumberId(m.stok_tersedia)}</span>
          <span className="kpi-caption">
            {app.cloudAuthenticated ? 'Siap dipinjam' : 'Estimasi lokal (mode offline)'}
          </span>
        </div>

        <div className="kpi-primary-cell">
          <span className="kpi-label">
            <ClipboardCheck size={14} color="#0284c7" /> Sedang Dipinjam
          </span>
          <span className="kpi-value">{formatNumberId(m.sedang_dipinjam)}</span>
          <span className="kpi-caption tabular-nums">
            {formatNumberId(m.transaksi_belum_dikembalikan)} transaksi aktif belum selesai
          </span>
        </div>

        <div className="kpi-primary-cell">
          <span className="kpi-label">
            <AlertTriangle size={14} color={m.transaksi_terlambat > 0 ? '#be123c' : '#64748b'} />{' '}
            Transaksi Terlambat
          </span>
          <span className={`kpi-value ${m.transaksi_terlambat > 0 ? 'danger' : ''}`}>
            {formatNumberId(m.transaksi_terlambat)}
          </span>
          <span className="kpi-caption">Melewati rencana pengembalian</span>
        </div>
      </section>

      {/* Secondary Operational Breakdown (Remaining 6 required KPIs) */}
      <section className="kpi-secondary-row" aria-label="Metrik detail inventaris dan sinkronisasi">
        <div className="kpi-mini-tile">
          <span className="kpi-mini-label">Total Jenis Kostum</span>
          <span className="kpi-mini-value">{formatNumberId(m.total_jenis_kostum)}</span>
        </div>
        <div className="kpi-mini-tile">
          <span className="kpi-mini-label">Dalam Perawatan</span>
          <span className="kpi-mini-value">{formatNumberId(m.dalam_perawatan)}</span>
        </div>
        <div className="kpi-mini-tile">
          <span className="kpi-mini-label">Kostum Rusak</span>
          <span
            className="kpi-mini-value"
            style={{ color: m.kostum_rusak > 0 ? 'var(--status-danger-text)' : undefined }}
          >
            {formatNumberId(m.kostum_rusak)}
          </span>
        </div>
        <div className="kpi-mini-tile">
          <span className="kpi-mini-label">Total Transaksi</span>
          <span className="kpi-mini-value">{formatNumberId(m.total_transaksi)}</span>
        </div>
        <div className="kpi-mini-tile">
          <span className="kpi-mini-label">Belum Dikembalikan</span>
          <span className="kpi-mini-value">{formatNumberId(m.transaksi_belum_dikembalikan)}</span>
        </div>
        <div className="kpi-mini-tile">
          <span className="kpi-mini-label">Menunggu Sinkronisasi</span>
          <span
            className="kpi-mini-value"
            style={{ color: m.pending_sync_count > 0 ? 'var(--status-warning-text)' : undefined }}
          >
            {formatNumberId(m.pending_sync_count)}
          </span>
        </div>
      </section>

      {/* Row 1 Charts: Inventory by Category + Costume Condition */}
      <section className="charts-grid-2">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Inventaris Berdasarkan Kategori</h2>
              <p className="panel-subtitle">Distribusi jumlah unit fisik kostum per kategori</p>
            </div>
          </div>
          <div className="panel-body">
            {charts.inventory_by_category.length === 0 ? (
              <div className="empty-state" style={{ padding: '28px 12px' }}>
                <Shirt size={24} />
                <span>Belum ada data kategori kostum.</span>
              </div>
            ) : (
              <div className="chart-canvas-wrap">
                <Bar
                  data={{
                    labels: charts.inventory_by_category.map((i) => i.label),
                    datasets: [
                      {
                        label: 'Unit Fisik',
                        data: charts.inventory_by_category.map((i) => i.value),
                        backgroundColor: '#0f2137',
                        borderRadius: 5,
                      },
                    ],
                  }}
                  options={commonOptions}
                />
              </div>
            )}
          </div>
        </div>

        <div className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Kondisi Kostum</h2>
              <p className="panel-subtitle">Proporsi kondisi fisik seluruh unit inventaris</p>
            </div>
          </div>
          <div className="panel-body">
            {charts.condition_breakdown.length === 0 ? (
              <div className="empty-state" style={{ padding: '28px 12px' }}>
                <PackageCheck size={24} />
                <span>Belum ada data kondisi kostum.</span>
              </div>
            ) : (
              <div className="chart-canvas-wrap">
                <Doughnut
                  data={{
                    labels: charts.condition_breakdown.map((i) => i.label),
                    datasets: [
                      {
                        data: charts.condition_breakdown.map((i) => i.value),
                        backgroundColor: CHART_PALETTE,
                        borderWidth: 2,
                        borderColor: '#ffffff',
                      },
                    ],
                  }}
                  options={{
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: {
                      legend: { position: 'right' },
                    },
                  }}
                />
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Row 2 Charts: Monthly Borrowing, Return Trends, Maintenance Activity */}
      <section className="charts-grid-3">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Aktivitas Peminjaman Bulanan</h2>
              <p className="panel-subtitle">Jumlah transaksi peminjaman per bulan</p>
            </div>
          </div>
          <div className="panel-body">
            {charts.monthly_borrowing.length === 0 ? (
              <div className="empty-state" style={{ padding: '28px 12px' }}>
                <span>Belum ada transaksi peminjaman.</span>
              </div>
            ) : (
              <div className="chart-canvas-wrap">
                <Bar
                  data={{
                    labels: charts.monthly_borrowing.map((i) => i.month),
                    datasets: [
                      {
                        label: 'Peminjaman',
                        data: charts.monthly_borrowing.map((i) => i.count),
                        backgroundColor: '#0d9488',
                        borderRadius: 4,
                      },
                    ],
                  }}
                  options={commonOptions}
                />
              </div>
            )}
          </div>
        </div>

        <div className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Tren Pengembalian</h2>
              <p className="panel-subtitle">Volume pengembalian tercatat per bulan</p>
            </div>
          </div>
          <div className="panel-body">
            {charts.return_trends.length === 0 ? (
              <div className="empty-state" style={{ padding: '28px 12px' }}>
                <span>Belum ada catatan pengembalian.</span>
              </div>
            ) : (
              <div className="chart-canvas-wrap">
                <Line
                  data={{
                    labels: charts.return_trends.map((i) => i.month),
                    datasets: [
                      {
                        label: 'Pengembalian',
                        data: charts.return_trends.map((i) => i.count),
                        borderColor: '#0284c7',
                        backgroundColor: 'rgba(2, 132, 199, 0.12)',
                        fill: true,
                        tension: 0.3,
                      },
                    ],
                  }}
                  options={commonOptions}
                />
              </div>
            )}
          </div>
        </div>

        <div className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Aktivitas Perawatan</h2>
              <p className="panel-subtitle">Pekerjaan pencucian, perbaikan, dan pemeliharaan</p>
            </div>
          </div>
          <div className="panel-body">
            {charts.maintenance_activity.length === 0 ? (
              <div className="empty-state" style={{ padding: '28px 12px' }}>
                <Wrench size={22} />
                <span>Belum ada aktivitas perawatan.</span>
              </div>
            ) : (
              <div className="chart-canvas-wrap">
                <Bar
                  data={{
                    labels: charts.maintenance_activity.map((i) => i.month),
                    datasets: [
                      {
                        label: 'Perawatan',
                        data: charts.maintenance_activity.map((i) => i.count),
                        backgroundColor: '#d97706',
                        borderRadius: 4,
                      },
                    ],
                  }}
                  options={commonOptions}
                />
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Recent Activity Table */}
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Aktivitas Terbaru</h2>
            <p className="panel-subtitle">Audit trail transaksi lokal dan hasil sinkronisasi</p>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => app.setRoute('pengaturan')}>
            Lihat Semua Log
          </button>
        </div>
        <div className="table-container">
          {!data?.recent_activities?.length ? (
            <div className="empty-state">
              <span>Belum ada log aktivitas tercatat pada perangkat ini.</span>
            </div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Waktu</th>
                  <th>Modul</th>
                  <th>Pengguna</th>
                  <th>Mode</th>
                  <th>Deskripsi</th>
                </tr>
              </thead>
              <tbody>
                {data.recent_activities.map((log) => (
                  <tr key={log.log_id}>
                    <td className="tabular-nums" style={{ whiteSpace: 'nowrap' }}>
                      {formatDateTimeId(log.waktu_aktivitas)}
                    </td>
                    <td>
                      <StatusBadge tone="neutral">{log.modul}</StatusBadge>
                    </td>
                    <td>{log.pengguna}</td>
                    <td>
                      <StatusBadge tone={log.mode_operasi === 'OFFLINE' ? 'warning' : 'info'}>
                        {log.mode_operasi}
                      </StatusBadge>
                    </td>
                    <td>{log.deskripsi}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
};
