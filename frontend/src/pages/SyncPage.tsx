import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  GitCompareArrows,
  Radio,
  RefreshCw,
  RotateCw,
  Trash2,
} from 'lucide-react';
import type { SyncLogEntry, SyncQueueItem } from '@/types/models';
import type { UsePenyeAppResult } from '@/hooks/usePenyeApp';
import { formatDateTimeId } from '@/utils/formatters';
import { getAllQueueItems, removeQueueItem } from '@/offline/queueManager';
import { getActiveDb } from '@/services/indexedDbService';
import { syncEngine } from '@/services/syncEngine';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { getConnectionPillMeta, StatusBadge } from '@/components/StatusBadge';

export const SyncPage: React.FC<{ app: UsePenyeAppResult }> = ({ app }) => {
  const [queue, setQueue] = useState<SyncQueueItem[]>([]);
  const [syncLogs, setSyncLogs] = useState<SyncLogEntry[]>([]);
  const [probing, setProbing] = useState(false);
  const [discardTarget, setDiscardTarget] = useState<SyncQueueItem | null>(null);

  const loadData = async () => {
    const db = getActiveDb();
    const [q, logs] = await Promise.all([
      getAllQueueItems(),
      db.syncLogs.orderBy('server_timestamp').reverse().limit(100).toArray(),
    ]);
    setQueue(q);
    setSyncLogs(logs);
  };

  useEffect(() => {
    void loadData();
  }, [app.dataVersion, app.syncStatus.lastSyncAt, app.syncStatus.pendingCount]);

  const handleProbe = async () => {
    setProbing(true);
    try {
      const ok = await syncEngine.checkRealConnection();
      app.pushToast(
        ok ? 'success' : 'warning',
        ok ? 'Koneksi backend Google Apps Script aktif' : 'Backend tidak dapat dijangkau',
        ok
          ? 'Permintaan ping berhasil diverifikasi oleh Google Apps Script.'
          : 'Pastikan internet aktif dan Anda sudah login dengan token Google yang valid.'
      );
    } finally {
      setProbing(false);
    }
  };

  const handleRetryFailed = async (op: SyncQueueItem) => {
    await getActiveDb().syncQueue.put({
      ...op,
      sync_status: 'PENDING',
      error_message: '',
    });
    await app.triggerManualSync(false);
    await loadData();
  };

  const handleDiscardFailed = async () => {
    if (!discardTarget) return;
    await removeQueueItem(discardTarget.operation_id);
    setDiscardTarget(null);
    app.notifyDataChanged();
    await loadData();
    app.pushToast('info', 'Operasi gagal dihapus dari antrean');
  };

  const pill = getConnectionPillMeta(app.syncStatus.connectionState);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* Telemetry Strip */}
      <section className="kpi-primary-strip">
        <div className="kpi-primary-cell">
          <span className="kpi-label">Status Koneksi & Sinkronisasi</span>
          <div style={{ marginTop: 4 }}>
            <span className={`sync-telemetry-pill ${pill.className}`}>
              {pill.icon} {pill.label}
            </span>
          </div>
          <span className="kpi-caption tabular-nums">
            Sinkron terakhir: {formatDateTimeId(app.syncStatus.lastSyncAt)}
          </span>
        </div>

        <div className="kpi-primary-cell">
          <span className="kpi-label">Menunggu Sinkronisasi</span>
          <span className={`kpi-value ${app.syncStatus.pendingCount > 0 ? 'warning' : ''}`}>
            {app.syncStatus.pendingCount}
          </span>
          <span className="kpi-caption">Antrean lokal di IndexedDB</span>
        </div>

        <div className="kpi-primary-cell">
          <span className="kpi-label">Konflik / Gagal</span>
          <span
            className={`kpi-value ${
              app.syncStatus.conflictCount + app.syncStatus.failedCount > 0 ? 'danger' : ''
            }`}
          >
            {app.syncStatus.conflictCount} / {app.syncStatus.failedCount}
          </span>
          <span className="kpi-caption">Memerlukan tinjauan atau kirim ulang</span>
        </div>

        <div className="kpi-primary-cell">
          <span className="kpi-label">Tercatat Berhasil</span>
          <span className="kpi-value accent">{app.syncStatus.syncedCount}</span>
          <span className="kpi-caption">Dikonfirmasi oleh Google Spreadsheet</span>
        </div>
      </section>

      {/* Action Bar */}
      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Kontrol Synchronization Engine</h2>
            <p className="panel-subtitle">
              Antrean transaksi dikirim berurutan dengan UUID idempotency dan verifikasi versi server
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={probing}
              onClick={handleProbe}
            >
              <Radio size={14} /> {probing ? 'Memeriksa...' : 'Uji Koneksi Server'}
            </button>
            {app.syncStatus.conflictCount > 0 && (
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => app.setRoute('konflik')}
              >
                <GitCompareArrows size={14} /> Buka Resolusi Konflik ({app.syncStatus.conflictCount})
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary"
              disabled={app.syncStatus.isSyncing || !app.cloudAuthenticated}
              onClick={() => void app.triggerManualSync(false).then(loadData)}
            >
              <RefreshCw size={14} className={app.syncStatus.isSyncing ? 'spin' : ''} />
              Sinkronkan Sekarang
            </button>
            <button
              type="button"
              className="btn btn-navy"
              disabled={app.syncStatus.isSyncing || !app.cloudAuthenticated}
              onClick={() => void app.triggerManualSync(true).then(loadData)}
            >
              Tarik Snapshot Penuh
            </button>
          </div>
        </div>

        {app.syncStatus.lastError && (
          <div className="panel-body" style={{ paddingBottom: 0 }}>
            <div className="alert-banner warning">
              <div className="alert-banner-content">
                <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                <span>{app.syncStatus.lastError}</span>
              </div>
            </div>
          </div>
        )}

        {/* Queue Table */}
        <div className="panel-body">
          <h3 style={{ margin: '0 0 10px', fontSize: 14, color: 'var(--navy-900)' }}>
            Antrean Transaksi Lokal ({queue.length})
          </h3>
          {queue.length === 0 ? (
            <div className="empty-state" style={{ padding: '26px 12px' }}>
              <CheckCircle2 size={24} color="#059669" />
              <p className="empty-state-title">Antrean sinkronisasi bersih</p>
              <span>Tidak ada transaksi lokal yang menunggu dikirim ke Google Spreadsheet.</span>
            </div>
          ) : (
            <div className="table-container">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Waktu</th>
                    <th>Operation ID</th>
                    <th>Entitas & Operasi</th>
                    <th>Base Ver</th>
                    <th>Status</th>
                    <th>Percobaan</th>
                    <th>Pesan / Error</th>
                    <th className="text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {queue.map((op) => (
                    <tr key={op.operation_id}>
                      <td className="tabular-nums" style={{ whiteSpace: 'nowrap' }}>
                        {formatDateTimeId(op.created_at)}
                      </td>
                      <td className="mono">{op.operation_id.slice(0, 12)}...</td>
                      <td>
                        <strong>{op.operation_type}</strong>{' '}
                        <span style={{ color: 'var(--text-muted)' }}>· {op.entity_type}</span>
                      </td>
                      <td className="mono">v{op.base_version}</td>
                      <td>
                        <StatusBadge
                          tone={
                            op.sync_status === 'CONFLICT' || op.sync_status === 'FAILED'
                              ? 'danger'
                              : op.sync_status === 'SYNCING'
                              ? 'info'
                              : 'warning'
                          }
                        >
                          {op.sync_status}
                        </StatusBadge>
                      </td>
                      <td className="tabular-nums">{op.retry_count}x</td>
                      <td style={{ maxWidth: 260, fontSize: 12.5, color: 'var(--text-secondary)' }}>
                        {op.error_message || 'Menunggu pengiriman ke backend'}
                      </td>
                      <td className="text-right" style={{ whiteSpace: 'nowrap' }}>
                        {op.sync_status === 'CONFLICT' ? (
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => app.setRoute('konflik')}
                          >
                            Selesaikan
                          </button>
                        ) : op.sync_status === 'FAILED' ? (
                          <div style={{ display: 'inline-flex', gap: 4 }}>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => void handleRetryFailed(op)}
                            >
                              <RotateCw size={12} /> Coba Lagi
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-icon"
                              title="Hapus operasi gagal"
                              onClick={() => setDiscardTarget(op)}
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        ) : (
                          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Tersimpan lokal</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Sync History Log */}
      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Riwayat Sinkronisasi (SYNC_LOG)</h2>
            <p className="panel-subtitle">Catatan idempotency dan hasil pemrosesan dari server</p>
          </div>
        </div>
        <div className="table-container">
          {syncLogs.length === 0 ? (
            <div className="empty-state">Belum ada riwayat sinkronisasi.</div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Waktu Server</th>
                  <th>Operation ID</th>
                  <th>Operasi</th>
                  <th>Versi</th>
                  <th>Status</th>
                  <th>Perangkat / Pengguna</th>
                  <th>Catatan</th>
                </tr>
              </thead>
              <tbody>
                {syncLogs.map((log) => (
                  <tr key={log.sync_id}>
                    <td className="tabular-nums" style={{ whiteSpace: 'nowrap' }}>
                      {formatDateTimeId(log.server_timestamp)}
                    </td>
                    <td className="mono">{String(log.operation_id).slice(0, 12)}...</td>
                    <td>
                      <strong>{log.operation_type}</strong> · {log.entity_type}
                    </td>
                    <td className="mono">
                      v{log.base_version} → v{log.server_version}
                    </td>
                    <td>
                      <StatusBadge
                        tone={
                          log.sync_status === 'SYNCED' || log.sync_status === 'RESOLVED'
                            ? 'success'
                            : log.sync_status === 'CONFLICT'
                            ? 'danger'
                            : 'warning'
                        }
                      >
                        {log.sync_status}
                      </StatusBadge>
                    </td>
                    <td>
                      <div>{log.pengguna}</div>
                      <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        {log.device_id}
                      </div>
                    </td>
                    <td style={{ fontSize: 12.5 }}>{log.conflict_reason || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(discardTarget)}
        title="Hapus Operasi Gagal dari Antrean?"
        message="Operasi yang dihapus tidak akan dikirim lagi ke Google Spreadsheet. Pastikan Anda telah meninjau penyebab kegagalannya terlebih dahulu."
        confirmLabel="Hapus dari Antrean"
        danger
        onConfirm={handleDiscardFailed}
        onCancel={() => setDiscardTarget(null)}
      />
    </div>
  );
};
