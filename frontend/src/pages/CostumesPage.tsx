import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Edit3,
  Eye,
  Plus,
  Search,
  Shirt,
} from 'lucide-react';
import type { Costume, CostumeCondition, StockMutation } from '@/types/models';
import type { UsePenyeAppResult } from '@/hooks/usePenyeApp';
import { formatDateId, formatNumberId, formatRupiah, todayYmd } from '@/utils/formatters';
import {
  archiveCostumeLocalFirst,
  createCostumeLocalFirst,
  getAllCostumesWithStock,
  getStockMutations,
  updateCostumeLocalFirst,
  type CostumeFormInput,
} from '@/services/costumeService';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Modal } from '@/components/Modal';
import { getConditionTone, StatusBadge, SyncRecordBadge } from '@/components/StatusBadge';

const CONDITIONS: CostumeCondition[] = [
  'Baik',
  'Cukup Baik',
  'Perlu Perawatan',
  'Rusak Ringan',
  'Rusak Berat',
  'Tidak Layak Pakai',
];

const EMPTY_FORM: CostumeFormInput = {
  kode_kostum: '',
  nama_kostum: '',
  kategori: '',
  tema_karakter: '',
  ukuran: 'M',
  warna: '',
  stok_awal: 1,
  kondisi: 'Baik',
  lokasi_penyimpanan: '',
  tanggal_pengadaan: todayYmd(),
  harga_perolehan: 0,
  sumber_pengadaan: '',
  foto_url: '',
  keterangan: '',
};

export const CostumesPage: React.FC<{ app: UsePenyeAppResult }> = ({ app }) => {
  const [costumes, setCostumes] = useState<Costume[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filterCategory, setFilterCategory] = useState('');
  const [filterSize, setFilterSize] = useState('');
  const [filterCondition, setFilterCondition] = useState('');
  const [filterLocation, setFilterLocation] = useState('');
  const [showArchived, setShowArchived] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [editingCostume, setEditingCostume] = useState<Costume | null>(null);
  const [form, setForm] = useState<CostumeFormInput>(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);

  const [detailCostume, setDetailCostume] = useState<Costume | null>(null);
  const [detailMutations, setDetailMutations] = useState<StockMutation[]>([]);
  const [archiveTarget, setArchiveTarget] = useState<Costume | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const list = await getAllCostumesWithStock(true);
      setCostumes(list);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [app.dataVersion]);

  const categories = useMemo(
    () => Array.from(new Set(costumes.map((c) => c.kategori).filter(Boolean))).sort(),
    [costumes]
  );
  const sizes = useMemo(
    () => Array.from(new Set(costumes.map((c) => c.ukuran).filter(Boolean))).sort(),
    [costumes]
  );
  const locations = useMemo(
    () => Array.from(new Set(costumes.map((c) => c.lokasi_penyimpanan).filter(Boolean))).sort(),
    [costumes]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return costumes.filter((c) => {
      if (!showArchived && c.status === 'Diarsipkan') return false;
      if (filterCategory && c.kategori !== filterCategory) return false;
      if (filterSize && c.ukuran !== filterSize) return false;
      if (filterCondition && c.kondisi !== filterCondition) return false;
      if (filterLocation && c.lokasi_penyimpanan !== filterLocation) return false;
      if (q) {
        const hay = `${c.kode_kostum} ${c.nama_kostum} ${c.kategori} ${c.tema_karakter} ${c.warna} ${c.lokasi_penyimpanan}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [costumes, search, filterCategory, filterSize, filterCondition, filterLocation, showArchived]);

  const openCreateModal = () => {
    setEditingCostume(null);
    setForm({ ...EMPTY_FORM, tanggal_pengadaan: todayYmd() });
    setFormOpen(true);
  };

  const openEditModal = (c: Costume) => {
    setEditingCostume(c);
    setForm({
      kode_kostum: c.kode_kostum,
      nama_kostum: c.nama_kostum,
      kategori: c.kategori,
      tema_karakter: c.tema_karakter,
      ukuran: c.ukuran,
      warna: c.warna,
      stok_awal: c.stok_awal,
      kondisi: c.kondisi,
      lokasi_penyimpanan: c.lokasi_penyimpanan,
      tanggal_pengadaan: c.tanggal_pengadaan,
      harga_perolehan: c.harga_perolehan,
      sumber_pengadaan: c.sumber_pengadaan,
      foto_url: c.foto_url,
      keterangan: c.keterangan,
    });
    setFormOpen(true);
  };

  const openDetailModal = async (c: Costume) => {
    setDetailCostume(c);
    const muts = await getStockMutations(c.kostum_id);
    setDetailMutations(muts);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (editingCostume) {
        const { stok_awal: _ignored, ...updateData } = form;
        const res = await updateCostumeLocalFirst(editingCostume.kostum_id, updateData);
        app.pushToast(
          res.syncedImmediately ? 'success' : 'warning',
          res.syncedImmediately ? 'Data kostum diperbarui' : 'Disimpan lokal (PENDING_SYNC)',
          res.syncedImmediately
            ? 'Perubahan kostum telah disinkronkan ke Google Spreadsheet.'
            : res.syncError || 'Perubahan masuk antrean sinkronisasi dan akan dikirim saat online.'
        );
      } else {
        const res = await createCostumeLocalFirst(form);
        app.pushToast(
          res.syncedImmediately ? 'success' : 'warning',
          res.syncedImmediately ? 'Kostum baru ditambahkan' : 'Disimpan lokal (PENDING_SYNC)',
          res.syncedImmediately
            ? 'Data kostum telah tersimpan resmi di Google Spreadsheet.'
            : res.syncError || 'Kostum baru tersimpan di IndexedDB dan menunggu sinkronisasi.'
        );
      }
      setFormOpen(false);
      app.notifyDataChanged();
      await loadData();
    } catch (err) {
      app.pushToast('danger', 'Gagal menyimpan kostum', err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleArchiveConfirm = async () => {
    if (!archiveTarget) return;
    setSubmitting(true);
    try {
      const res = await archiveCostumeLocalFirst(archiveTarget.kostum_id);
      app.pushToast(
        res.syncedImmediately ? 'success' : 'warning',
        res.syncedImmediately ? 'Kostum diarsipkan' : 'Arsip tercatat lokal (PENDING_SYNC)',
        res.syncedImmediately
          ? 'Status arsip kostum telah tersimpan ke Google Spreadsheet.'
          : 'Pengarsipan akan dikirim saat perangkat kembali online.'
      );
      setArchiveTarget(null);
      app.notifyDataChanged();
      await loadData();
    } catch (err) {
      app.pushToast('danger', 'Gagal mengarsipkan kostum', err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Daftar Inventaris Kostum</h2>
            <p className="panel-subtitle">
              {filtered.length} kostum ditampilkan ·{' '}
              {app.cloudAuthenticated
                ? 'Stok terhitung terpusat dari data tersinkron'
                : 'Stok ditampilkan sebagai estimasi lokal offline'}
            </p>
          </div>
          {app.permissions.canWriteInventory && (
            <button type="button" className="btn btn-primary" onClick={openCreateModal}>
              <Plus size={15} /> Tambah Kostum
            </button>
          )}
        </div>

        <div className="panel-body" style={{ borderBottom: '1px solid var(--border-subtle)', paddingBottom: 14 }}>
          <div className="toolbar">
            <div className="filter-group">
              <div className="search-wrap">
                <Search size={15} />
                <input
                  type="search"
                  className="input"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari kode, nama, tema, warna..."
                  aria-label="Cari kostum"
                />
              </div>

              <select
                className="select"
                value={filterCategory}
                onChange={(e) => setFilterCategory(e.target.value)}
                aria-label="Filter kategori"
              >
                <option value="">Semua Kategori</option>
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>

              <select
                className="select"
                value={filterSize}
                onChange={(e) => setFilterSize(e.target.value)}
                aria-label="Filter ukuran"
              >
                <option value="">Semua Ukuran</option>
                {sizes.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>

              <select
                className="select"
                value={filterCondition}
                onChange={(e) => setFilterCondition(e.target.value)}
                aria-label="Filter kondisi"
              >
                <option value="">Semua Kondisi</option>
                {CONDITIONS.map((cond) => (
                  <option key={cond} value={cond}>
                    {cond}
                  </option>
                ))}
              </select>

              <select
                className="select"
                value={filterLocation}
                onChange={(e) => setFilterLocation(e.target.value)}
                aria-label="Filter lokasi"
              >
                <option value="">Semua Lokasi</option>
                {locations.map((loc) => (
                  <option key={loc} value={loc}>
                    {loc}
                  </option>
                ))}
              </select>

              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
                <input
                  type="checkbox"
                  checked={showArchived}
                  onChange={(e) => setShowArchived(e.target.checked)}
                />
                <span>Tampilkan arsip</span>
              </label>
            </div>
          </div>
        </div>

        <div className="table-container">
          {loading ? (
            <div className="empty-state">Memuat daftar kostum...</div>
          ) : filtered.length === 0 ? (
            <div className="empty-state">
              <Shirt size={28} />
              <p className="empty-state-title">Belum ada data kostum yang cocok</p>
              <span>Tambahkan data kostum baru atau ubah filter pencarian.</span>
            </div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Kode & Nama Kostum</th>
                  <th>Kategori / Ukuran</th>
                  <th>Lokasi</th>
                  <th>Kondisi</th>
                  <th className="text-right">Fisik</th>
                  <th className="text-right">Dipinjam</th>
                  <th className="text-right">Tersedia</th>
                  <th>Sinkronisasi</th>
                  <th className="text-right">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((c) => (
                  <tr key={c.kostum_id} style={{ opacity: c.status === 'Diarsipkan' ? 0.65 : 1 }}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        {c.foto_url ? (
                          <img
                            src={c.foto_url}
                            alt={c.nama_kostum}
                            style={{
                              width: 38,
                              height: 38,
                              borderRadius: 6,
                              objectFit: 'cover',
                              border: '1px solid var(--border-subtle)',
                              flexShrink: 0,
                            }}
                            onError={(ev) => {
                              (ev.currentTarget as HTMLImageElement).style.display = 'none';
                            }}
                          />
                        ) : (
                          <div
                            style={{
                              width: 38,
                              height: 38,
                              borderRadius: 6,
                              background: 'var(--bg-subtle)',
                              border: '1px solid var(--border-subtle)',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              color: 'var(--text-muted)',
                              flexShrink: 0,
                            }}
                          >
                            <Shirt size={16} />
                          </div>
                        )}
                        <div>
                          <div style={{ fontWeight: 700, color: 'var(--navy-900)' }}>
                            {c.nama_kostum}
                            {c.status === 'Diarsipkan' && (
                              <span className="badge badge-neutral" style={{ marginLeft: 6 }}>
                                Diarsipkan
                              </span>
                            )}
                          </div>
                          <div className="mono" style={{ color: 'var(--text-muted)', fontSize: 11.5 }}>
                            {c.kode_kostum} · v{c.version}
                            {c.tema_karakter ? ` · ${c.tema_karakter}` : ''}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{c.kategori}</div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        Ukuran {c.ukuran} {c.warna ? `· ${c.warna}` : ''}
                      </div>
                    </td>
                    <td>{c.lokasi_penyimpanan}</td>
                    <td>
                      <StatusBadge tone={getConditionTone(c.kondisi)}>{c.kondisi}</StatusBadge>
                    </td>
                    <td className="text-right tabular-nums">{formatNumberId(c.stock?.stok_fisik ?? c.stok_awal)}</td>
                    <td className="text-right tabular-nums">{formatNumberId(c.stock?.sedang_dipinjam ?? 0)}</td>
                    <td className="text-right tabular-nums" style={{ fontWeight: 700, color: 'var(--teal-700)' }}>
                      {formatNumberId(c.stock?.stok_tersedia ?? 0)}
                    </td>
                    <td>
                      <SyncRecordBadge state={c._sync_state} />
                    </td>
                    <td className="text-right" style={{ whiteSpace: 'nowrap' }}>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon"
                        title="Lihat detail kostum"
                        onClick={() => void openDetailModal(c)}
                      >
                        <Eye size={15} />
                      </button>
                      {app.permissions.canWriteInventory && c.status !== 'Diarsipkan' && (
                        <>
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon"
                            title="Edit kostum"
                            onClick={() => openEditModal(c)}
                          >
                            <Edit3 size={15} />
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon"
                            title="Arsipkan kostum"
                            onClick={() => setArchiveTarget(c)}
                          >
                            <Archive size={15} />
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Create / Edit Modal */}
      <Modal
        open={formOpen}
        title={editingCostume ? `Edit Kostum — ${editingCostume.kode_kostum}` : 'Tambah Data Kostum Baru'}
        onClose={() => setFormOpen(false)}
        size="wide"
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setFormOpen(false)}>
              Batal
            </button>
            <button
              type="submit"
              form="costume-form"
              className="btn btn-primary"
              disabled={submitting}
            >
              {submitting ? 'Menyimpan...' : editingCostume ? 'Simpan Perubahan' : 'Simpan Kostum'}
            </button>
          </>
        }
      >
        <form id="costume-form" onSubmit={handleSubmit} className="form-grid">
          <div className="form-field">
            <label className="form-label" htmlFor="c-kode">
              Kode Kostum (opsional, otomatis jika kosong)
            </label>
            <input
              id="c-kode"
              className="input mono"
              value={form.kode_kostum}
              onChange={(e) => setForm({ ...form, kode_kostum: e.target.value })}
              placeholder="Contoh: KST-202701-0001"
            />
          </div>
          <div className="form-field">
            <label className="form-label" htmlFor="c-nama">
              Nama Kostum *
            </label>
            <input
              id="c-nama"
              required
              className="input"
              value={form.nama_kostum}
              onChange={(e) => setForm({ ...form, nama_kostum: e.target.value })}
              placeholder="Contoh: Kostum Tari Saman Aceh"
            />
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="c-kat">
              Kategori *
            </label>
            <input
              id="c-kat"
              required
              className="input"
              value={form.kategori}
              onChange={(e) => setForm({ ...form, kategori: e.target.value })}
              placeholder="Contoh: Tari Tradisional, Teater, Adat"
            />
          </div>
          <div className="form-field">
            <label className="form-label" htmlFor="c-tema">
              Tema / Karakter
            </label>
            <input
              id="c-tema"
              className="input"
              value={form.tema_karakter}
              onChange={(e) => setForm({ ...form, tema_karakter: e.target.value })}
              placeholder="Contoh: Nusantara, Wayang, Modern"
            />
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="c-ukuran">
              Ukuran *
            </label>
            <input
              id="c-ukuran"
              required
              className="input"
              value={form.ukuran}
              onChange={(e) => setForm({ ...form, ukuran: e.target.value })}
              placeholder="S / M / L / XL / All Size"
            />
          </div>
          <div className="form-field">
            <label className="form-label" htmlFor="c-warna">
              Warna
            </label>
            <input
              id="c-warna"
              className="input"
              value={form.warna}
              onChange={(e) => setForm({ ...form, warna: e.target.value })}
              placeholder="Contoh: Merah Emas"
            />
          </div>

          {!editingCostume ? (
            <div className="form-field">
              <label className="form-label" htmlFor="c-stok">
                Stok Awal (Unit) *
              </label>
              <input
                id="c-stok"
                type="number"
                min={0}
                required
                className="input tabular-nums"
                value={form.stok_awal}
                onChange={(e) => setForm({ ...form, stok_awal: Number(e.target.value) })}
              />
            </div>
          ) : (
            <div className="form-field">
              <label className="form-label">Stok Awal (Terkunci)</label>
              <input
                disabled
                className="input tabular-nums"
                value={form.stok_awal}
              />
              <span className="form-hint">
                Gunakan modul Mutasi Stok untuk menambah atau mengurangi stok.
              </span>
            </div>
          )}

          <div className="form-field">
            <label className="form-label" htmlFor="c-kondisi">
              Kondisi *
            </label>
            <select
              id="c-kondisi"
              className="select"
              value={form.kondisi}
              onChange={(e) => setForm({ ...form, kondisi: e.target.value as CostumeCondition })}
            >
              {CONDITIONS.map((cond) => (
                <option key={cond} value={cond}>
                  {cond}
                </option>
              ))}
            </select>
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="c-lokasi">
              Lokasi Penyimpanan *
            </label>
            <input
              id="c-lokasi"
              required
              className="input"
              value={form.lokasi_penyimpanan}
              onChange={(e) => setForm({ ...form, lokasi_penyimpanan: e.target.value })}
              placeholder="Contoh: Rak A-02, Lemari 1"
            />
          </div>
          <div className="form-field">
            <label className="form-label" htmlFor="c-tgl">
              Tanggal Pengadaan
            </label>
            <input
              id="c-tgl"
              type="date"
              className="input"
              value={form.tanggal_pengadaan}
              onChange={(e) => setForm({ ...form, tanggal_pengadaan: e.target.value })}
            />
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="c-harga">
              Harga Perolehan Satuan (Rp)
            </label>
            <input
              id="c-harga"
              type="number"
              min={0}
              className="input tabular-nums"
              value={form.harga_perolehan}
              onChange={(e) => setForm({ ...form, harga_perolehan: Number(e.target.value) })}
            />
          </div>
          <div className="form-field">
            <label className="form-label" htmlFor="c-sumber">
              Sumber Pengadaan
            </label>
            <input
              id="c-sumber"
              className="input"
              value={form.sumber_pengadaan}
              onChange={(e) => setForm({ ...form, sumber_pengadaan: e.target.value })}
              placeholder="Contoh: Dana Operasional / Hibah / Jahit Sendiri"
            />
          </div>

          <div className="form-field full">
            <label className="form-label" htmlFor="c-foto">
              URL Foto Kostum (HTTPS opsional)
            </label>
            <input
              id="c-foto"
              type="url"
              className="input"
              value={form.foto_url}
              onChange={(e) => setForm({ ...form, foto_url: e.target.value })}
              placeholder="https://..."
            />
          </div>

          <div className="form-field full">
            <label className="form-label" htmlFor="c-ket">
              Keterangan Tambahan
            </label>
            <textarea
              id="c-ket"
              className="textarea"
              value={form.keterangan}
              onChange={(e) => setForm({ ...form, keterangan: e.target.value })}
              placeholder="Kelengkapan aksesori, instruksi pencucian, catatan khusus..."
            />
          </div>
        </form>
      </Modal>

      {/* Costume Detail Modal */}
      <Modal
        open={Boolean(detailCostume)}
        title={detailCostume ? `Detail Inventaris — ${detailCostume.nama_kostum}` : ''}
        onClose={() => setDetailCostume(null)}
        size="wide"
      >
        {detailCostume && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div className="kpi-secondary-row" style={{ gridTemplateColumns: 'repeat(5, minmax(0, 1fr))' }}>
              <div className="kpi-mini-tile">
                <span className="kpi-mini-label">Stok Fisik</span>
                <span className="kpi-mini-value">{detailCostume.stock?.stok_fisik ?? detailCostume.stok_awal}</span>
              </div>
              <div className="kpi-mini-tile">
                <span className="kpi-mini-label">Tersedia</span>
                <span className="kpi-mini-value" style={{ color: 'var(--teal-700)' }}>
                  {detailCostume.stock?.stok_tersedia ?? 0}
                </span>
              </div>
              <div className="kpi-mini-tile">
                <span className="kpi-mini-label">Dipinjam</span>
                <span className="kpi-mini-value">{detailCostume.stock?.sedang_dipinjam ?? 0}</span>
              </div>
              <div className="kpi-mini-tile">
                <span className="kpi-mini-label">Perawatan</span>
                <span className="kpi-mini-value">{detailCostume.stock?.dalam_perawatan ?? 0}</span>
              </div>
              <div className="kpi-mini-tile">
                <span className="kpi-mini-label">Rusak</span>
                <span className="kpi-mini-value">{detailCostume.stock?.rusak_tidak_layak ?? 0}</span>
              </div>
            </div>

            <div className="form-grid" style={{ fontSize: 13 }}>
              <div>
                <strong>Kode Kostum:</strong> <span className="mono">{detailCostume.kode_kostum}</span>
              </div>
              <div>
                <strong>Kategori:</strong> {detailCostume.kategori}
              </div>
              <div>
                <strong>Tema/Karakter:</strong> {detailCostume.tema_karakter || '-'}
              </div>
              <div>
                <strong>Ukuran / Warna:</strong> {detailCostume.ukuran} / {detailCostume.warna || '-'}
              </div>
              <div>
                <strong>Lokasi:</strong> {detailCostume.lokasi_penyimpanan}
              </div>
              <div>
                <strong>Tanggal Pengadaan:</strong> {formatDateId(detailCostume.tanggal_pengadaan)}
              </div>
              <div>
                <strong>Harga Perolehan:</strong> {formatRupiah(detailCostume.harga_perolehan)}
              </div>
              <div>
                <strong>Sumber Pengadaan:</strong> {detailCostume.sumber_pengadaan || '-'}
              </div>
              <div>
                <strong>Versi / Diubah Oleh:</strong> v{detailCostume.version} · {detailCostume.updated_by}
              </div>
              <div>
                <strong>Status Sinkronisasi:</strong> <SyncRecordBadge state={detailCostume._sync_state} />
              </div>
            </div>

            {detailCostume.keterangan && (
              <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                <strong>Keterangan:</strong> {detailCostume.keterangan}
              </div>
            )}

            <div>
              <h4 style={{ margin: '0 0 8px', fontSize: 13.5, color: 'var(--navy-900)' }}>
                Riwayat Mutasi Stok ({detailMutations.length})
              </h4>
              {detailMutations.length === 0 ? (
                <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-muted)' }}>
                  Belum ada mutasi stok tercatat untuk kostum ini.
                </p>
              ) : (
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Tanggal</th>
                      <th>Jenis</th>
                      <th className="text-right">Masuk</th>
                      <th className="text-right">Keluar</th>
                      <th>Alasan</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detailMutations.slice(0, 10).map((m) => (
                      <tr key={m.mutasi_id}>
                        <td>{formatDateId(m.tanggal_mutasi, true)}</td>
                        <td>{m.jenis_mutasi}</td>
                        <td className="text-right tabular-nums">{m.jumlah_masuk}</td>
                        <td className="text-right tabular-nums">{m.jumlah_keluar}</td>
                        <td>{m.alasan}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Archive Confirmation */}
      <ConfirmDialog
        open={Boolean(archiveTarget)}
        title="Arsipkan Data Kostum"
        message={`Kostum "${archiveTarget?.nama_kostum}" (${archiveTarget?.kode_kostum}) akan diarsipkan (soft delete) dan tidak dapat dipinjam lagi. Riwayat transaksi tetap dipertahankan.`}
        confirmLabel="Ya, Arsipkan"
        danger
        loading={submitting}
        onConfirm={handleArchiveConfirm}
        onCancel={() => setArchiveTarget(null)}
      />
    </div>
  );
};
