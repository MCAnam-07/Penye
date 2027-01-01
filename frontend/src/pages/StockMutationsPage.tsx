import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDownCircle, ArrowUpCircle, Plus } from 'lucide-react';
import type { Costume, MutationType, StockMutation } from '@/types/models';
import type { UsePenyeAppResult } from '@/hooks/usePenyeApp';
import { formatDateId, formatNumberId, todayYmd } from '@/utils/formatters';
import {
  createStockMutationLocalFirst,
  getAllCostumesWithStock,
  getStockMutations,
} from '@/services/costumeService';
import { Modal } from '@/components/Modal';
import { StatusBadge, SyncRecordBadge } from '@/components/StatusBadge';

const MUTATION_TYPES: MutationType[] = [
  'Pengadaan',
  'Penambahan',
  'Penyesuaian stok',
  'Pengurangan',
  'Kehilangan',
  'Penghapusan inventaris',
];

const OUTBOUND_TYPES = new Set<MutationType>(['Pengurangan', 'Kehilangan', 'Penghapusan inventaris']);
const INBOUND_TYPES = new Set<MutationType>(['Pengadaan', 'Penambahan']);

export const StockMutationsPage: React.FC<{ app: UsePenyeAppResult }> = ({ app }) => {
  const [costumes, setCostumes] = useState<Costume[]>([]);
  const [mutations, setMutations] = useState<StockMutation[]>([]);
  const [filterCostume, setFilterCostume] = useState('');
  const [filterType, setFilterType] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [kostumId, setKostumId] = useState('');
  const [tanggalMutasi, setTanggalMutasi] = useState(todayYmd());
  const [jenisMutasi, setJenisMutasi] = useState<MutationType>('Penambahan');
  const [direction, setDirection] = useState<'IN' | 'OUT'>('IN');
  const [qty, setQty] = useState(1);
  const [alasan, setAlasan] = useState('');
  const [referensi, setReferensi] = useState('');

  const loadData = async () => {
    const [cList, mList] = await Promise.all([
      getAllCostumesWithStock(false),
      getStockMutations(),
    ]);
    setCostumes(cList);
    setMutations(mList);
    if (!kostumId && cList.length > 0) {
      setKostumId(cList[0].kostum_id);
    }
  };

  useEffect(() => {
    void loadData();
  }, [app.dataVersion]);

  const costumeMap = useMemo(
    () => new Map(costumes.map((c) => [c.kostum_id, c])),
    [costumes]
  );

  const selectedCostume = costumeMap.get(kostumId);

  const handleTypeChange = (nextType: MutationType) => {
    setJenisMutasi(nextType);
    if (OUTBOUND_TYPES.has(nextType)) setDirection('OUT');
    else if (INBOUND_TYPES.has(nextType)) setDirection('IN');
  };

  const filteredMutations = useMemo(
    () =>
      mutations.filter((m) => {
        if (filterCostume && m.kostum_id !== filterCostume) return false;
        if (filterType && m.jenis_mutasi !== filterType) return false;
        return true;
      }),
    [mutations, filterCostume, filterType]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await createStockMutationLocalFirst({
        kostum_id: kostumId,
        tanggal_mutasi: tanggalMutasi,
        jenis_mutasi: jenisMutasi,
        jumlah_masuk: direction === 'IN' ? qty : 0,
        jumlah_keluar: direction === 'OUT' ? qty : 0,
        alasan,
        referensi_transaksi: referensi,
      });
      app.pushToast(
        res.syncedImmediately ? 'success' : 'warning',
        res.syncedImmediately ? 'Mutasi stok tercatat' : 'Mutasi disimpan lokal (PENDING_SYNC)',
        res.syncedImmediately
          ? 'Perubahan stok resmi telah diperbarui pada Google Spreadsheet.'
          : res.syncError || 'Mutasi masuk antrean sinkronisasi untuk validasi server.'
      );
      setModalOpen(false);
      setAlasan('');
      setReferensi('');
      setQty(1);
      app.notifyDataChanged();
      await loadData();
    } catch (err) {
      app.pushToast('danger', 'Mutasi stok ditolak', err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Riwayat Mutasi & Penyesuaian Stok</h2>
            <p className="panel-subtitle">
              Setiap penambahan atau pengurangan unit wajib dicatat melalui transaksi mutasi stok
            </p>
          </div>
          {app.permissions.canWriteInventory && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={costumes.length === 0}
              onClick={() => setModalOpen(true)}
            >
              <Plus size={15} /> Catat Mutasi Stok
            </button>
          )}
        </div>

        <div className="panel-body" style={{ borderBottom: '1px solid var(--border-subtle)', paddingBottom: 14 }}>
          <div className="filter-group">
            <select
              className="select"
              value={filterCostume}
              onChange={(e) => setFilterCostume(e.target.value)}
              aria-label="Filter kostum"
            >
              <option value="">Semua Kostum</option>
              {costumes.map((c) => (
                <option key={c.kostum_id} value={c.kostum_id}>
                  {c.kode_kostum} — {c.nama_kostum}
                </option>
              ))}
            </select>

            <select
              className="select"
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
              aria-label="Filter jenis mutasi"
            >
              <option value="">Semua Jenis Mutasi</option>
              {MUTATION_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="table-container">
          {filteredMutations.length === 0 ? (
            <div className="empty-state">
              <p className="empty-state-title">Belum ada catatan mutasi stok</p>
              <span>Catat pengadaan tambahan, penyesuaian stok, atau pengurangan inventaris di sini.</span>
            </div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Tanggal</th>
                  <th>Kostum</th>
                  <th>Jenis Mutasi</th>
                  <th className="text-right">Masuk</th>
                  <th className="text-right">Keluar</th>
                  <th>Alasan & Referensi</th>
                  <th>Petugas</th>
                  <th>Sinkronisasi</th>
                </tr>
              </thead>
              <tbody>
                {filteredMutations.map((m) => {
                  const c = costumeMap.get(m.kostum_id);
                  return (
                    <tr key={m.mutasi_id}>
                      <td className="tabular-nums" style={{ whiteSpace: 'nowrap' }}>
                        {formatDateId(m.tanggal_mutasi, true)}
                      </td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{c?.nama_kostum || m.kostum_id}</div>
                        <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                          {c?.kode_kostum || '-'}
                        </div>
                      </td>
                      <td>
                        <StatusBadge tone={m.jumlah_masuk > 0 ? 'success' : 'warning'}>
                          {m.jumlah_masuk > 0 ? (
                            <ArrowUpCircle size={12} />
                          ) : (
                            <ArrowDownCircle size={12} />
                          )}
                          {m.jenis_mutasi}
                        </StatusBadge>
                      </td>
                      <td className="text-right tabular-nums" style={{ color: 'var(--status-success-text)', fontWeight: 700 }}>
                        {m.jumlah_masuk > 0 ? `+${formatNumberId(m.jumlah_masuk)}` : '-'}
                      </td>
                      <td className="text-right tabular-nums" style={{ color: 'var(--status-danger-text)', fontWeight: 700 }}>
                        {m.jumlah_keluar > 0 ? `-${formatNumberId(m.jumlah_keluar)}` : '-'}
                      </td>
                      <td>
                        <div>{m.alasan}</div>
                        {m.referensi_transaksi && (
                          <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                            Ref: {m.referensi_transaksi}
                          </div>
                        )}
                      </td>
                      <td>{m.petugas}</td>
                      <td>
                        <SyncRecordBadge state={m._sync_state} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <Modal
        open={modalOpen}
        title="Catat Mutasi Stok Kostum"
        onClose={() => setModalOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>
              Batal
            </button>
            <button type="submit" form="mutation-form" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Memproses...' : 'Simpan Mutasi'}
            </button>
          </>
        }
      >
        <form id="mutation-form" onSubmit={handleSubmit} className="form-grid">
          <div className="form-field full">
            <label className="form-label" htmlFor="m-kostum">
              Pilih Kostum *
            </label>
            <select
              id="m-kostum"
              className="select"
              required
              value={kostumId}
              onChange={(e) => setKostumId(e.target.value)}
            >
              {costumes.map((c) => (
                <option key={c.kostum_id} value={c.kostum_id}>
                  {c.kode_kostum} — {c.nama_kostum} (Fisik: {c.stock?.stok_fisik ?? c.stok_awal},
                  Tersedia: {c.stock?.stok_tersedia ?? 0})
                </option>
              ))}
            </select>
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="m-jenis">
              Jenis Mutasi *
            </label>
            <select
              id="m-jenis"
              className="select"
              value={jenisMutasi}
              onChange={(e) => handleTypeChange(e.target.value as MutationType)}
            >
              {MUTATION_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="m-tgl">
              Tanggal Mutasi *
            </label>
            <input
              id="m-tgl"
              type="date"
              required
              className="input"
              value={tanggalMutasi}
              onChange={(e) => setTanggalMutasi(e.target.value)}
            />
          </div>

          {jenisMutasi === 'Penyesuaian stok' && (
            <div className="form-field">
              <label className="form-label" htmlFor="m-dir">
                Arah Penyesuaian
              </label>
              <select
                id="m-dir"
                className="select"
                value={direction}
                onChange={(e) => setDirection(e.target.value as 'IN' | 'OUT')}
              >
                <option value="IN">Stok Masuk (+)</option>
                <option value="OUT">Stok Keluar (-)</option>
              </select>
            </div>
          )}

          <div className="form-field">
            <label className="form-label" htmlFor="m-qty">
              Jumlah Unit ({direction === 'IN' ? 'Masuk +' : 'Keluar -'}) *
            </label>
            <input
              id="m-qty"
              type="number"
              min={1}
              required
              className="input tabular-nums"
              value={qty}
              onChange={(e) => setQty(Number(e.target.value))}
            />
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="m-ref">
              Referensi Transaksi / Dokumen (opsional)
            </label>
            <input
              id="m-ref"
              className="input"
              value={referensi}
              onChange={(e) => setReferensi(e.target.value)}
              placeholder="No. nota / BA stock opname"
            />
          </div>

          <div className="form-field full">
            <label className="form-label" htmlFor="m-alasan">
              Alasan Mutasi *
            </label>
            <textarea
              id="m-alasan"
              required
              className="textarea"
              value={alasan}
              onChange={(e) => setAlasan(e.target.value)}
              placeholder="Jelaskan alasan penambahan, pengurangan, atau penghapusan stok..."
            />
          </div>

          {selectedCostume && (
            <div className="form-field full">
              <div className="alert-banner info" style={{ padding: '10px 14px' }}>
                <div>
                  <strong>Dampak Estimasi Stok:</strong> Fisik saat ini{' '}
                  <strong className="tabular-nums">{selectedCostume.stock?.stok_fisik ?? 0}</strong>{' '}
                  →{' '}
                  <strong className="tabular-nums">
                    {direction === 'IN'
                      ? (selectedCostume.stock?.stok_fisik ?? 0) + qty
                      : Math.max(0, (selectedCostume.stock?.stok_fisik ?? 0) - qty)}
                  </strong>{' '}
                  unit (Dipinjam: {selectedCostume.stock?.sedang_dipinjam ?? 0}, Perawatan:{' '}
                  {selectedCostume.stock?.dalam_perawatan ?? 0}).
                </div>
              </div>
            </div>
          )}
        </form>
      </Modal>
    </div>
  );
};
