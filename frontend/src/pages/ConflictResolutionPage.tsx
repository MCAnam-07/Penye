import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  GitCompareArrows,
  Server,
  Smartphone,
} from 'lucide-react';
import type { ConflictRecord } from '@/types/models';
import type { UsePenyeAppResult } from '@/hooks/usePenyeApp';
import { formatDateTimeId } from '@/utils/formatters';
import { getActiveDb } from '@/services/indexedDbService';
import { syncEngine } from '@/services/syncEngine';
import { Modal } from '@/components/Modal';
import { StatusBadge } from '@/components/StatusBadge';

export const ConflictResolutionPage: React.FC<{ app: UsePenyeAppResult }> = ({ app }) => {
  const [conflicts, setConflicts] = useState<ConflictRecord[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [mergeTarget, setMergeTarget] = useState<ConflictRecord | null>(null);
  const [mergeJson, setMergeJson] = useState('');

  const loadConflicts = async () => {
    const list = await getActiveDb().conflicts.toArray();
    setConflicts(list.sort((a, b) => b.created_at.localeCompare(a.created_at)));
  };

  useEffect(() => {
    void loadConflicts();
  }, [app.dataVersion, app.syncStatus.conflictCount]);

  const handleResolve = async (
    conflict: ConflictRecord,
    resolution: 'KEEP_SERVER' | 'APPLY_LOCAL' | 'APPLY_MERGED',
    mergedPayload?: Record<string, unknown>
  ) => {
    if (!app.cloudAuthenticated) {
      app.pushToast(
        'warning',
        'Login Google diperlukan',
        'Resolusi konflik memerlukan koneksi online ke Google Apps Script agar tervalidasi server.'
      );
      return;
    }

    setBusyId(conflict.operation_id);
    try {
      await syncEngine.resolveConflict(conflict.operation_id, resolution, mergedPayload);
      app.pushToast(
        'success',
        'Konflik berhasil diselesaikan',
        resolution === 'KEEP_SERVER'
          ? 'Data resmi dari Google Spreadsheet dipertahankan.'
          : 'Perubahan tervalidasi telah diterapkan ke Google Spreadsheet.'
      );
      setMergeTarget(null);
      app.notifyDataChanged();
      await loadConflicts();
    } catch (err) {
      app.pushToast(
        'danger',
        'Resolusi konflik ditolak server',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setBusyId(null);
    }
  };

  const openMergeModal = (conflict: ConflictRecord) => {
    setMergeTarget(conflict);
    setMergeJson(JSON.stringify(conflict.local_payload, null, 2));
  };

  const submitMerged = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mergeTarget) return;
    try {
      const parsed = JSON.parse(mergeJson) as Record<string, unknown>;
      await handleResolve(mergeTarget, 'APPLY_MERGED', parsed);
    } catch (err) {
      app.pushToast(
        'danger',
        'Format JSON gabungan tidak valid',
        err instanceof Error ? err.message : 'Periksa sintaks JSON sebelum mengirim.'
      );
    }
  };

  const renderFieldDiff = (conflict: ConflictRecord) => {
    const localObj = conflict.local_payload || {};
    const serverObj = conflict.server_snapshot || {};
    const allKeys = Array.from(
      new Set([...Object.keys(localObj), ...Object.keys(serverObj)])
    ).filter(
      (k) => !['stock', 'created_at', '_sync_state', 'kostum_id', 'peminjaman_id'].includes(k)
    );

    return (
      <div className="diff-grid">
        <div className="diff-box">
          <div className="diff-box-header">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Smartphone size={14} /> Data Lokal (Perangkat Ini)
            </span>
            <span className="mono">base_version: v{conflict.base_version}</span>
          </div>
          <div>
            {allKeys.map((key) => {
              const lVal = localObj[key];
              const sVal = serverObj[key];
              const changed = JSON.stringify(lVal) !== JSON.stringify(sVal);
              return (
                <div key={key} className={`diff-row ${changed ? 'changed' : ''}`}>
                  <span style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>{key}</span>
                  <span className="mono" style={{ textAlign: 'right', wordBreak: 'break-word' }}>
                    {typeof lVal === 'object' ? JSON.stringify(lVal) : String(lVal ?? '-')}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="diff-box">
          <div className="diff-box-header">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Server size={14} /> Data Server (Google Spreadsheet)
            </span>
            <span className="mono">server_version: v{conflict.server_version}</span>
          </div>
          <div>
            {allKeys.map((key) => {
              const lVal = localObj[key];
              const sVal = serverObj[key];
              const changed = JSON.stringify(lVal) !== JSON.stringify(sVal);
              return (
                <div key={key} className={`diff-row ${changed ? 'changed' : ''}`}>
                  <span style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>{key}</span>
                  <span className="mono" style={{ textAlign: 'right', wordBreak: 'break-word' }}>
                    {typeof sVal === 'object' ? JSON.stringify(sVal) : String(sVal ?? '-')}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Conflict Resolution (Optimistic Concurrency Control)</h2>
            <p className="panel-subtitle">
              Perubahan terbaru di Google Spreadsheet tidak pernah ditimpa secara otomatis. Tinjau
              perbandingan data lokal dan server untuk menentukan tindakan resmi.
            </p>
          </div>
          <StatusBadge tone={conflicts.length > 0 ? 'danger' : 'success'}>
            {conflicts.length} Konflik Aktif
          </StatusBadge>
        </div>

        <div className="panel-body">
          {conflicts.length === 0 ? (
            <div className="empty-state">
              <CheckCircle2 size={30} color="#059669" />
              <p className="empty-state-title">Tidak ada konflik data</p>
              <span>Seluruh perubahan perangkat selaras dengan versi terbaru di Google Spreadsheet.</span>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
              {conflicts.map((conflict) => {
                const isBusy = busyId === conflict.operation_id;
                return (
                  <div
                    key={conflict.operation_id}
                    style={{
                      border: '1px solid var(--status-danger-border)',
                      borderRadius: 'var(--radius-md)',
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      style={{
                        background: 'var(--status-danger-bg)',
                        padding: '12px 16px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 12,
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <AlertTriangle size={17} color="#9f1239" />
                        <div>
                          <strong style={{ color: '#9f1239' }}>
                            {conflict.operation_type} · {conflict.entity_type} ({conflict.conflict_reason})
                          </strong>
                          <div style={{ fontSize: 12, color: '#9f1239' }}>
                            {conflict.error_message}
                          </div>
                        </div>
                      </div>
                      <div className="mono" style={{ fontSize: 11.5, color: '#9f1239' }}>
                        Op: {conflict.operation_id.slice(0, 10)} · {formatDateTimeId(conflict.created_at)}
                      </div>
                    </div>

                    <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
                      {renderFieldDiff(conflict)}

                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'flex-end',
                          gap: 8,
                          flexWrap: 'wrap',
                          paddingTop: 4,
                        }}
                      >
                        <button
                          type="button"
                          className="btn btn-secondary"
                          disabled={isBusy}
                          onClick={() => void handleResolve(conflict, 'KEEP_SERVER')}
                        >
                          Pertahankan Data Server
                        </button>
                        <button
                          type="button"
                          className="btn btn-navy"
                          disabled={isBusy}
                          onClick={() => openMergeModal(conflict)}
                        >
                          <GitCompareArrows size={14} /> Gabungkan / Ubah Payload
                        </button>
                        <button
                          type="button"
                          className="btn btn-primary"
                          disabled={isBusy}
                          onClick={() => void handleResolve(conflict, 'APPLY_LOCAL')}
                        >
                          {isBusy ? 'Memvalidasi...' : 'Terapkan Perubahan Lokal (Validasi Ulang)'}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <Modal
        open={Boolean(mergeTarget)}
        title="Gabungkan / Sesuaikan Payload Konflik"
        onClose={() => setMergeTarget(null)}
        size="wide"
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setMergeTarget(null)}>
              Batal
            </button>
            <button
              type="submit"
              form="merge-form"
              className="btn btn-primary"
              disabled={Boolean(busyId)}
            >
              Validasi & Terapkan ke Server
            </button>
          </>
        }
      >
        <form id="merge-form" onSubmit={submitMerged} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
            Sesuaikan field (misalnya menurunkan jumlah peminjaman agar sesuai stok server terbaru
            atau menggabungkan deskripsi kostum), lalu kirim ulang terhadap versi terbaru server.
          </p>
          <textarea
            className="textarea mono"
            style={{ minHeight: 240, fontSize: 12.5 }}
            value={mergeJson}
            onChange={(e) => setMergeJson(e.target.value)}
          />
        </form>
      </Modal>
    </div>
  );
};
