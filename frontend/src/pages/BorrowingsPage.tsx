import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ClipboardCheck,
  Eye,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import type { Borrowing, Costume } from '@/types/models';
import type { UsePenyeAppResult } from '@/hooks/usePenyeApp';
import { formatDateId, todayYmd } from '@/utils/formatters';
import {
  createBorrowingLocalFirst,
  getBorrowingsList,
  type BorrowingItemInput,
} from '@/services/borrowingService';
import { getAllCostumesWithStock } from '@/services/costumeService';
import { Modal } from '@/components/Modal';
import {
  getBorrowingStatusTone,
  StatusBadge,
  SyncRecordBadge,
} from '@/components/StatusBadge';

export const BorrowingsPage: React.FC<{ app: UsePenyeAppResult }> = ({ app }) => {
  const [borrowings, setBorrowings] = useState<Borrowing[]>([]);
  const [costumes, setCostumes] = useState<Costume[]>([]);
  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [detailBorrowing, setDetailBorrowing] = useState<Borrowing | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [namaPeminjam, setNamaPeminjam] = useState('');
  const [unitOrg, setUnitOrg] = useState('');
  const [kontak, setKontak] = useState('');
  const [namaKegiatan, setNamaKegiatan] = useState('');
  const [tanggalPinjam, setTanggalPinjam] = useState(todayYmd());
  const [tanggalRencanaKembali, setTanggalRencanaKembali] = useState(todayYmd());
  const [keterangan, setKeterangan] = useState('');
  const [items, setItems] = useState<BorrowingItemInput[]>([]);

  const loadData = async () => {
    const [bList, cList] = await Promise.all([
      getBorrowingsList(),
      getAllCostumesWithStock(false),
    ]);
    setBorrowings(bList);
    setCostumes(cList);
  };

  useEffect(() => {
    void loadData();
  }, [app.dataVersion]);

  const availableCostumes = useMemo(
    () => costumes.filter((c) => (c.stock?.stok_tersedia ?? 0) > 0),
    [costumes]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return borrowings.filter((b) => {
      const eff = b.effective_status || b.status_peminjaman;
      if (filterStatus && eff !== filterStatus && b.status_peminjaman !== filterStatus) return false;
      if (q) {
        const hay = `${b.kode_transaksi} ${b.nama_peminjam} ${b.unit_atau_organisasi} ${b.nama_kegiatan}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [borrowings, search, filterStatus]);

  const openNewModal = () => {
    const nextWeek = new Date();
    nextWeek.setDate(nextWeek.getDate() + 3);
    const defaultReturn = nextWeek.toISOString().slice(0, 10);

    setNamaPeminjam('');
    setUnitOrg('');
    setKontak('');
    setNamaKegiatan('');
    setTanggalPinjam(todayYmd());
    setTanggalRencanaKembali(defaultReturn);
    setKeterangan('');
    setItems(
      availableCostumes.length > 0
        ? [
            {
              kostum_id: availableCostumes[0].kostum_id,
              jumlah_dipinjam: 1,
              kondisi_saat_keluar: availableCostumes[0].kondisi,
              catatan: '',
            },
          ]
        : []
    );
    setModalOpen(true);
  };

  const addItemRow = () => {
    if (availableCostumes.length === 0) return;
    const firstUnused =
      availableCostumes.find((c) => !items.some((i) => i.kostum_id === c.kostum_id)) ||
      availableCostumes[0];
    setItems((prev) => [
      ...prev,
      {
        kostum_id: firstUnused.kostum_id,
        jumlah_dipinjam: 1,
        kondisi_saat_keluar: firstUnused.kondisi,
        catatan: '',
      },
    ]);
  };

  const updateItemRow = (index: number, patch: Partial<BorrowingItemInput>) => {
    setItems((prev) => prev.map((row, idx) => (idx === index ? { ...row, ...patch } : row)));
  };

  const removeItemRow = (index: number) => {
    setItems((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await createBorrowingLocalFirst({
        tanggal_pinjam: tanggalPinjam,
        nama_peminjam: namaPeminjam,
        unit_atau_organisasi: unitOrg,
        kontak_peminjam: kontak,
        nama_kegiatan: namaKegiatan,
        tanggal_rencana_kembali: tanggalRencanaKembali,
        keterangan,
        items,
      });
      app.pushToast(
        res.syncedImmediately ? 'success' : 'warning',
        res.syncedImmediately
          ? `Peminjaman ${res.borrowing.kode_transaksi} disetujui server`
          : `Pengajuan ${res.borrowing.kode_transaksi} disimpan lokal (PENDING_SYNC)`,
        res.syncedImmediately
          ? 'Stok telah divalidasi dan peminjaman tersimpan resmi di Google Spreadsheet.'
          : res.syncError ||
            'Peminjaman offline berstatus menunggu validasi stok server saat perangkat kembali online.'
      );
      setModalOpen(false);
      app.notifyDataChanged();
      await loadData();
    } catch (err) {
      app.pushToast('danger', 'Peminjaman gagal dicatat', err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Transaksi Peminjaman Kostum</h2>
            <p className="panel-subtitle">
              Kelola peminjaman multi-kostum dengan validasi stok terpusat
            </p>
          </div>
          {app.permissions.canManageTransactions && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={availableCostumes.length === 0}
              onClick={openNewModal}
            >
              <Plus size={15} /> Catat Peminjaman Baru
            </button>
          )}
        </div>

        <div className="panel-body" style={{ borderBottom: '1px solid var(--border-subtle)', paddingBottom: 14 }}>
          <div className="filter-group">
            <div className="search-wrap">
              <Search size={15} />
              <input
                type="search"
                className="input"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari kode transaksi, peminjam, kegiatan..."
              />
            </div>

            <select
              className="select"
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              aria-label="Filter status peminjaman"
            >
              <option value="">Semua Status</option>
              <option value="Dipinjam">Dipinjam</option>
              <option value="Sebagian Dikembalikan">Sebagian Dikembalikan</option>
              <option value="Terlambat">Terlambat</option>
              <option value="Dikembalikan">Dikembalikan</option>
            </select>
          </div>
        </div>

        <div className="table-container">
          {filtered.length === 0 ? (
            <div className="empty-state">
              <ClipboardCheck size={28} />
              <p className="empty-state-title">Belum ada transaksi peminjaman</p>
              <span>Klik "Catat Peminjaman Baru" untuk membuat transaksi peminjaman kostum.</span>
            </div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Kode & Tanggal</th>
                  <th>Peminjam & Organisasi</th>
                  <th>Kegiatan</th>
                  <th>Rencana Kembali</th>
                  <th className="text-right">Unit</th>
                  <th>Status</th>
                  <th>Sinkronisasi</th>
                  <th className="text-right">Detail</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((b) => {
                  const eff = b.effective_status || b.status_peminjaman;
                  return (
                    <tr key={b.peminjaman_id}>
                      <td>
                        <div className="mono" style={{ fontWeight: 700, color: 'var(--navy-900)' }}>
                          {b.kode_transaksi}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                          {formatDateId(b.tanggal_pinjam, true)}
                        </div>
                      </td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{b.nama_peminjam}</div>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                          {b.unit_atau_organisasi || '-'} {b.kontak_peminjam ? `· ${b.kontak_peminjam}` : ''}
                        </div>
                      </td>
                      <td>{b.nama_kegiatan}</td>
                      <td className="tabular-nums" style={{ whiteSpace: 'nowrap' }}>
                        {formatDateId(b.tanggal_rencana_kembali, true)}
                      </td>
                      <td className="text-right tabular-nums">
                        <strong>{b.total_dikembalikan ?? 0}</strong> / {b.total_dipinjam ?? 0}
                      </td>
                      <td>
                        <StatusBadge tone={getBorrowingStatusTone(eff)}>{eff}</StatusBadge>
                      </td>
                      <td>
                        <SyncRecordBadge state={b._sync_state} />
                      </td>
                      <td className="text-right">
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon"
                          title="Lihat detail peminjaman"
                          onClick={() => setDetailBorrowing(b)}
                        >
                          <Eye size={15} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* New Borrowing Modal */}
      <Modal
        open={modalOpen}
        title="Formulir Peminjaman Kostum"
        onClose={() => setModalOpen(false)}
        size="wide"
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>
              Batal
            </button>
            <button
              type="submit"
              form="borrowing-form"
              className="btn btn-primary"
              disabled={submitting || items.length === 0}
            >
              {submitting
                ? 'Memproses...'
                : app.cloudAuthenticated
                ? 'Ajukan & Validasi Server'
                : 'Simpan Pengajuan Lokal (Pending Sync)'}
            </button>
          </>
        }
      >
        {!app.cloudAuthenticated && (
          <div className="alert-banner warning">
            <div className="alert-banner-content">
              <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <strong>Mode Offline:</strong> Peminjaman ini menggunakan estimasi stok lokal dan
                berstatus <code>PENDING_SYNC</code> (menunggu validasi stok resmi dari Google
                Spreadsheet saat online kembali).
              </div>
            </div>
          </div>
        )}

        <form id="borrowing-form" onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="form-grid">
            <div className="form-field">
              <label className="form-label" htmlFor="b-nama">
                Nama Peminjam *
              </label>
              <input
                id="b-nama"
                required
                className="input"
                value={namaPeminjam}
                onChange={(e) => setNamaPeminjam(e.target.value)}
                placeholder="Nama lengkap peminjam"
              />
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="b-org">
                Unit / Organisasi / Sanggar
              </label>
              <input
                id="b-org"
                className="input"
                value={unitOrg}
                onChange={(e) => setUnitOrg(e.target.value)}
                placeholder="Contoh: UKM Tari Nusantara"
              />
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="b-kontak">
                Kontak Peminjam (Telepon / WhatsApp)
              </label>
              <input
                id="b-kontak"
                className="input"
                value={kontak}
                onChange={(e) => setKontak(e.target.value)}
                placeholder="08xx-xxxx-xxxx"
              />
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="b-kegiatan">
                Nama Kegiatan / Acara *
              </label>
              <input
                id="b-kegiatan"
                required
                className="input"
                value={namaKegiatan}
                onChange={(e) => setNamaKegiatan(e.target.value)}
                placeholder="Contoh: Pentas Seni Daerah 2027"
              />
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="b-tgl-pinjam">
                Tanggal Peminjaman *
              </label>
              <input
                id="b-tgl-pinjam"
                type="date"
                required
                className="input"
                value={tanggalPinjam}
                onChange={(e) => setTanggalPinjam(e.target.value)}
              />
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="b-tgl-kembali">
                Tanggal Rencana Pengembalian *
              </label>
              <input
                id="b-tgl-kembali"
                type="date"
                required
                className="input"
                value={tanggalRencanaKembali}
                onChange={(e) => setTanggalRencanaKembali(e.target.value)}
              />
            </div>
          </div>

          <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <span className="form-label">Daftar Kostum yang Dipinjam ({items.length})</span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={addItemRow}>
                <Plus size={14} /> Tambah Baris Kostum
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {items.map((item, idx) => {
                const c = costumes.find((x) => x.kostum_id === item.kostum_id);
                const maxAvail = c?.stock?.stok_tersedia ?? 0;
                return (
                  <div
                    key={idx}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '2fr 90px 1fr 36px',
                      gap: 8,
                      alignItems: 'center',
                      padding: 10,
                      borderRadius: 'var(--radius-sm)',
                      border: '1px solid var(--border-subtle)',
                      background: 'var(--bg-subtle)',
                    }}
                  >
                    <select
                      className="select"
                      value={item.kostum_id}
                      onChange={(e) => {
                        const chosen = costumes.find((x) => x.kostum_id === e.target.value);
                        updateItemRow(idx, {
                          kostum_id: e.target.value,
                          kondisi_saat_keluar: chosen?.kondisi || 'Baik',
                        });
                      }}
                    >
                      {availableCostumes.map((ac) => (
                        <option key={ac.kostum_id} value={ac.kostum_id}>
                          {ac.kode_kostum} — {ac.nama_kostum} (Tersedia: {ac.stock?.stok_tersedia ?? 0})
                        </option>
                      ))}
                    </select>

                    <input
                      type="number"
                      min={1}
                      max={Math.max(1, maxAvail)}
                      className="input tabular-nums"
                      value={item.jumlah_dipinjam}
                      onChange={(e) =>
                        updateItemRow(idx, { jumlah_dipinjam: Math.max(1, Number(e.target.value)) })
                      }
                      aria-label="Jumlah dipinjam"
                    />

                    <input
                      className="input"
                      value={item.catatan || ''}
                      onChange={(e) => updateItemRow(idx, { catatan: e.target.value })}
                      placeholder="Catatan aksesori / kondisi"
                    />

                    <button
                      type="button"
                      className="btn btn-ghost btn-icon"
                      disabled={items.length <= 1}
                      onClick={() => removeItemRow(idx)}
                      aria-label="Hapus item"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="b-ket">
              Keterangan Transaksi
            </label>
            <textarea
              id="b-ket"
              className="textarea"
              value={keterangan}
              onChange={(e) => setKeterangan(e.target.value)}
              placeholder="Catatan jaminan, jadwal pengambilan, atau informasi tambahan..."
            />
          </div>
        </form>
      </Modal>

      {/* Detail Modal */}
      <Modal
        open={Boolean(detailBorrowing)}
        title={detailBorrowing ? `Detail Peminjaman — ${detailBorrowing.kode_transaksi}` : ''}
        onClose={() => setDetailBorrowing(null)}
        size="wide"
      >
        {detailBorrowing && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="form-grid" style={{ fontSize: 13 }}>
              <div>
                <strong>Peminjam:</strong> {detailBorrowing.nama_peminjam}
              </div>
              <div>
                <strong>Organisasi:</strong> {detailBorrowing.unit_atau_organisasi || '-'}
              </div>
              <div>
                <strong>Kontak:</strong> {detailBorrowing.kontak_peminjam || '-'}
              </div>
              <div>
                <strong>Kegiatan:</strong> {detailBorrowing.nama_kegiatan}
              </div>
              <div>
                <strong>Tanggal Pinjam:</strong> {formatDateId(detailBorrowing.tanggal_pinjam)}
              </div>
              <div>
                <strong>Rencana Kembali:</strong>{' '}
                {formatDateId(detailBorrowing.tanggal_rencana_kembali)}
              </div>
              <div>
                <strong>Status:</strong>{' '}
                <StatusBadge
                  tone={getBorrowingStatusTone(
                    detailBorrowing.effective_status || detailBorrowing.status_peminjaman
                  )}
                >
                  {detailBorrowing.effective_status || detailBorrowing.status_peminjaman}
                </StatusBadge>
              </div>
              <div>
                <strong>Sinkronisasi:</strong>{' '}
                <SyncRecordBadge state={detailBorrowing._sync_state} />
              </div>
            </div>

            <table className="data-table">
              <thead>
                <tr>
                  <th>Kostum</th>
                  <th className="text-right">Dipinjam</th>
                  <th className="text-right">Dikembalikan</th>
                  <th>Kondisi Keluar</th>
                  <th>Status Item</th>
                  <th>Catatan</th>
                </tr>
              </thead>
              <tbody>
                {(detailBorrowing.items || []).map((it) => (
                  <tr key={it.detail_id}>
                    <td style={{ fontWeight: 600 }}>{it.nama_kostum}</td>
                    <td className="text-right tabular-nums">{it.jumlah_dipinjam}</td>
                    <td className="text-right tabular-nums">{it.jumlah_dikembalikan}</td>
                    <td>{it.kondisi_saat_keluar}</td>
                    <td>
                      <StatusBadge tone={getBorrowingStatusTone(it.status_pengembalian)}>
                        {it.status_pengembalian}
                      </StatusBadge>
                    </td>
                    <td>{it.catatan || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Modal>
    </div>
  );
};
