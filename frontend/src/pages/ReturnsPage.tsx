import React, { useEffect, useMemo, useState } from 'react';
import { RotateCcw, Search } from 'lucide-react';
import type { Borrowing, CostumeReturn } from '@/types/models';
import type { UsePenyeAppResult } from '@/hooks/usePenyeApp';
import { formatDateId, todayYmd } from '@/utils/formatters';
import { getBorrowingsList } from '@/services/borrowingService';
import {
  getReturnHistoryLocal,
  processReturnLocalFirst,
  type ReturnItemInput,
} from '@/services/returnService';
import { Modal } from '@/components/Modal';
import {
  getBorrowingStatusTone,
  StatusBadge,
  SyncRecordBadge,
} from '@/components/StatusBadge';

export const ReturnsPage: React.FC<{ app: UsePenyeAppResult }> = ({ app }) => {
  const [borrowings, setBorrowings] = useState<Borrowing[]>([]);
  const [returns, setReturns] = useState<CostumeReturn[]>([]);
  const [search, setSearch] = useState('');

  const [selectedBorrowing, setSelectedBorrowing] = useState<Borrowing | null>(null);
  const [tanggalPengembalian, setTanggalPengembalian] = useState(todayYmd());
  const [keterangan, setKeterangan] = useState('');
  const [returnItems, setReturnItems] = useState<ReturnItemInput[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const loadData = async () => {
    const [bList, rList] = await Promise.all([getBorrowingsList(), getReturnHistoryLocal()]);
    setBorrowings(bList);
    setReturns(rList);
  };

  useEffect(() => {
    void loadData();
  }, [app.dataVersion]);

  const activeBorrowings = useMemo(() => {
    const q = search.trim().toLowerCase();
    return borrowings.filter((b) => {
      if (b.status_peminjaman === 'Dikembalikan' || b.status_peminjaman === 'Dibatalkan') {
        return false;
      }
      if (!q) return true;
      return `${b.kode_transaksi} ${b.nama_peminjam} ${b.nama_kegiatan}`
        .toLowerCase()
        .includes(q);
    });
  }, [borrowings, search]);

  const borrowingById = useMemo(
    () => new Map(borrowings.map((b) => [b.peminjaman_id, b])),
    [borrowings]
  );

  const openReturnModal = (b: Borrowing) => {
    setSelectedBorrowing(b);
    setTanggalPengembalian(todayYmd());
    setKeterangan('');
    const mapped: ReturnItemInput[] = (b.items || [])
      .filter((it) => it.jumlah_dipinjam > it.jumlah_dikembalikan)
      .map((it) => {
        const sisa = it.jumlah_dipinjam - it.jumlah_dikembalikan;
        return {
          detail_peminjaman_id: it.detail_id,
          kostum_id: it.kostum_id,
          jumlah_dikembalikan: sisa,
          kondisi_barang: 'Baik',
          jumlah_rusak: 0,
          jumlah_hilang: 0,
          catatan: '',
        };
      });
    setReturnItems(mapped);
  };

  const updateItem = (idx: number, patch: Partial<ReturnItemInput>) => {
    setReturnItems((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  };

  const handleProcessReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBorrowing) return;
    setSubmitting(true);
    try {
      const res = await processReturnLocalFirst({
        peminjaman_id: selectedBorrowing.peminjaman_id,
        tanggal_pengembalian: tanggalPengembalian,
        keterangan,
        items: returnItems,
      });
      app.pushToast(
        res.syncedImmediately ? 'success' : 'warning',
        res.syncedImmediately
          ? `Pengembalian ${res.costumeReturn.kode_pengembalian} berhasil`
          : `Pengembalian ${res.costumeReturn.kode_pengembalian} tersimpan lokal (PENDING_SYNC)`,
        res.syncedImmediately
          ? 'Status peminjaman, stok tersedia, dan catatan kerusakan/kehilangan telah diperbarui di Spreadsheet.'
          : res.syncError || 'Pengembalian menunggu sinkronisasi dan validasi versi server.'
      );
      setSelectedBorrowing(null);
      app.notifyDataChanged();
      await loadData();
    } catch (err) {
      app.pushToast('danger', 'Gagal memproses pengembalian', err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* Active borrowings awaiting return */}
      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Peminjaman Aktif Menunggu Pengembalian</h2>
            <p className="panel-subtitle">
              Pilih transaksi untuk mencatat pengembalian sebagian atau penuh, kerusakan, maupun kehilangan
            </p>
          </div>
          <div className="search-wrap" style={{ maxWidth: 280 }}>
            <Search size={15} />
            <input
              type="search"
              className="input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari kode / peminjam..."
            />
          </div>
        </div>

        <div className="table-container">
          {activeBorrowings.length === 0 ? (
            <div className="empty-state">
              <RotateCcw size={26} />
              <p className="empty-state-title">Tidak ada peminjaman aktif</p>
              <span>Semua transaksi peminjaman sudah selesai dikembalikan.</span>
            </div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Kode Transaksi</th>
                  <th>Peminjam</th>
                  <th>Kegiatan</th>
                  <th>Rencana Kembali</th>
                  <th className="text-right">Kembali / Total</th>
                  <th>Status</th>
                  <th className="text-right">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {activeBorrowings.map((b) => {
                  const eff = b.effective_status || b.status_peminjaman;
                  return (
                    <tr key={b.peminjaman_id}>
                      <td className="mono" style={{ fontWeight: 700 }}>
                        {b.kode_transaksi}
                      </td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{b.nama_peminjam}</div>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                          {b.unit_atau_organisasi || '-'}
                        </div>
                      </td>
                      <td>{b.nama_kegiatan}</td>
                      <td className="tabular-nums">{formatDateId(b.tanggal_rencana_kembali, true)}</td>
                      <td className="text-right tabular-nums">
                        {b.total_dikembalikan ?? 0} / {b.total_dipinjam ?? 0}
                      </td>
                      <td>
                        <StatusBadge tone={getBorrowingStatusTone(eff)}>{eff}</StatusBadge>
                      </td>
                      <td className="text-right">
                        {app.permissions.canManageTransactions && (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => openReturnModal(b)}
                          >
                            <RotateCcw size={13} /> Proses Pengembalian
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Return History */}
      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Riwayat Pengembalian</h2>
            <p className="panel-subtitle">Catatan lengkap pengembalian kostum, barang rusak, dan barang hilang</p>
          </div>
        </div>
        <div className="table-container">
          {returns.length === 0 ? (
            <div className="empty-state">Belum ada riwayat pengembalian tercatat.</div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Kode Kembali</th>
                  <th>Tanggal</th>
                  <th>Transaksi Peminjaman</th>
                  <th className="text-right">Kembali Fisik</th>
                  <th className="text-right">Rusak</th>
                  <th className="text-right">Hilang</th>
                  <th>Petugas</th>
                  <th>Sinkronisasi</th>
                </tr>
              </thead>
              <tbody>
                {returns.map((r) => {
                  const br = borrowingById.get(r.peminjaman_id);
                  const totalKembali = (r.items || []).reduce((s, i) => s + i.jumlah_dikembalikan, 0);
                  const totalRusak = (r.items || []).reduce((s, i) => s + i.jumlah_rusak, 0);
                  const totalHilang = (r.items || []).reduce((s, i) => s + i.jumlah_hilang, 0);
                  return (
                    <tr key={r.pengembalian_id}>
                      <td className="mono" style={{ fontWeight: 700 }}>
                        {r.kode_pengembalian}
                      </td>
                      <td className="tabular-nums">{formatDateId(r.tanggal_pengembalian, true)}</td>
                      <td>
                        <div className="mono" style={{ fontWeight: 600 }}>
                          {br?.kode_transaksi || r.peminjaman_id}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                          {br?.nama_peminjam || '-'}
                        </div>
                      </td>
                      <td className="text-right tabular-nums" style={{ fontWeight: 700 }}>
                        {totalKembali}
                      </td>
                      <td className="text-right tabular-nums" style={{ color: totalRusak > 0 ? 'var(--status-warning-text)' : undefined }}>
                        {totalRusak}
                      </td>
                      <td className="text-right tabular-nums" style={{ color: totalHilang > 0 ? 'var(--status-danger-text)' : undefined }}>
                        {totalHilang}
                      </td>
                      <td>{r.petugas}</td>
                      <td>
                        <SyncRecordBadge state={r._sync_state} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Return Modal */}
      <Modal
        open={Boolean(selectedBorrowing)}
        title={
          selectedBorrowing
            ? `Proses Pengembalian — ${selectedBorrowing.kode_transaksi} (${selectedBorrowing.nama_peminjam})`
            : ''
        }
        onClose={() => setSelectedBorrowing(null)}
        size="wide"
        footer={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setSelectedBorrowing(null)}
            >
              Batal
            </button>
            <button
              type="submit"
              form="return-form"
              className="btn btn-primary"
              disabled={submitting}
            >
              {submitting ? 'Memproses...' : 'Simpan Pengembalian'}
            </button>
          </>
        }
      >
        {selectedBorrowing && (
          <form id="return-form" onSubmit={handleProcessReturn} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="form-grid">
              <div className="form-field">
                <label className="form-label" htmlFor="r-tgl">
                  Tanggal Pengembalian *
                </label>
                <input
                  id="r-tgl"
                  type="date"
                  required
                  className="input"
                  value={tanggalPengembalian}
                  onChange={(e) => setTanggalPengembalian(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label className="form-label" htmlFor="r-ket">
                  Catatan Pemeriksaan Umum
                </label>
                <input
                  id="r-ket"
                  className="input"
                  value={keterangan}
                  onChange={(e) => setKeterangan(e.target.value)}
                  placeholder="Catatan pengembalian..."
                />
              </div>
            </div>

            <div className="alert-banner info" style={{ padding: '10px 14px', fontSize: 12.5 }}>
              <div>
                <strong>Aturan Perhitungan:</strong> <em>Kembali Fisik</em> adalah jumlah unit yang
                kembali secara fisik (termasuk yang rusak). <em>Rusak</em> adalah bagian dari barang
                kembali fisik yang perlu perbaikan. <em>Hilang</em> akan otomatis membuat mutasi
                stok keluar berjenis <strong>Kehilangan</strong>.
              </div>
            </div>

            <div className="table-container">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Kostum & Sisa</th>
                    <th style={{ width: 95 }}>Kembali Fisik</th>
                    <th style={{ width: 85 }}>Rusak</th>
                    <th style={{ width: 85 }}>Hilang</th>
                    <th style={{ width: 150 }}>Kondisi</th>
                    <th>Catatan Item</th>
                  </tr>
                </thead>
                <tbody>
                  {returnItems.map((it, idx) => {
                    const detail = (selectedBorrowing.items || []).find(
                      (d) => d.detail_id === it.detail_peminjaman_id
                    );
                    const sisa = detail ? detail.jumlah_dipinjam - detail.jumlah_dikembalikan : 0;
                    return (
                      <tr key={it.detail_peminjaman_id}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{detail?.nama_kostum || it.kostum_id}</div>
                          <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                            Sisa belum kembali: <strong className="tabular-nums">{sisa}</strong> unit
                          </div>
                        </td>
                        <td>
                          <input
                            type="number"
                            min={0}
                            max={sisa}
                            className="input tabular-nums"
                            style={{ width: '100%' }}
                            value={it.jumlah_dikembalikan}
                            onChange={(e) =>
                              updateItem(idx, { jumlah_dikembalikan: Math.max(0, Number(e.target.value)) })
                            }
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            min={0}
                            max={it.jumlah_dikembalikan}
                            className="input tabular-nums"
                            style={{ width: '100%' }}
                            value={it.jumlah_rusak}
                            onChange={(e) =>
                              updateItem(idx, { jumlah_rusak: Math.max(0, Number(e.target.value)) })
                            }
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            min={0}
                            max={sisa}
                            className="input tabular-nums"
                            style={{ width: '100%' }}
                            value={it.jumlah_hilang}
                            onChange={(e) =>
                              updateItem(idx, { jumlah_hilang: Math.max(0, Number(e.target.value)) })
                            }
                          />
                        </td>
                        <td>
                          <select
                            className="select"
                            style={{ width: '100%' }}
                            value={it.kondisi_barang}
                            onChange={(e) => updateItem(idx, { kondisi_barang: e.target.value })}
                          >
                            <option value="Baik">Baik</option>
                            <option value="Cukup Baik">Cukup Baik</option>
                            <option value="Perlu Perawatan">Perlu Perawatan</option>
                            <option value="Rusak Ringan">Rusak Ringan</option>
                            <option value="Rusak Berat">Rusak Berat</option>
                          </select>
                        </td>
                        <td>
                          <input
                            className="input"
                            style={{ width: '100%' }}
                            value={it.catatan}
                            onChange={(e) => updateItem(idx, { catatan: e.target.value })}
                            placeholder="Detail kerusakan / kehilangan..."
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};
