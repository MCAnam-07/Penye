import React, { useEffect, useMemo, useState } from 'react';
import { Edit3, Plus, Wrench } from 'lucide-react';
import type {
  Costume,
  Maintenance,
  MaintenanceStatus,
  MaintenanceType,
} from '@/types/models';
import type { UsePenyeAppResult } from '@/hooks/usePenyeApp';
import { formatDateId, formatRupiah, todayYmd } from '@/utils/formatters';
import { getAllCostumesWithStock } from '@/services/costumeService';
import {
  createMaintenanceLocalFirst,
  getMaintenancesList,
  updateMaintenanceLocalFirst,
  type MaintenanceInput,
} from '@/services/maintenanceService';
import { Modal } from '@/components/Modal';
import {
  getMaintenanceStatusTone,
  StatusBadge,
  SyncRecordBadge,
} from '@/components/StatusBadge';

const MAINTENANCE_TYPES: MaintenanceType[] = [
  'Pencucian',
  'Penjahitan',
  'Perbaikan',
  'Penggantian Aksesori',
  'Pemeliharaan',
];

const MAINTENANCE_STATUSES: MaintenanceStatus[] = [
  'Dijadwalkan',
  'Dalam Proses',
  'Selesai',
  'Dibatalkan',
];

export const MaintenancePage: React.FC<{ app: UsePenyeAppResult }> = ({ app }) => {
  const [maintenances, setMaintenances] = useState<Maintenance[]>([]);
  const [costumes, setCostumes] = useState<Costume[]>([]);
  const [filterStatus, setFilterStatus] = useState('');
  const [filterType, setFilterType] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Maintenance | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [form, setForm] = useState<MaintenanceInput>({
    kostum_id: '',
    tanggal_perawatan: todayYmd(),
    jenis_perawatan: 'Pencucian',
    jumlah_barang: 1,
    biaya_perawatan: 0,
    petugas: '',
    hasil_perawatan: '',
    status_perawatan: 'Dalam Proses',
    keterangan: '',
  });

  const loadData = async () => {
    const [mList, cList] = await Promise.all([
      getMaintenancesList(),
      getAllCostumesWithStock(false),
    ]);
    setMaintenances(mList);
    setCostumes(cList);
  };

  useEffect(() => {
    void loadData();
  }, [app.dataVersion]);

  const filtered = useMemo(
    () =>
      maintenances.filter((m) => {
        if (filterStatus && m.status_perawatan !== filterStatus) return false;
        if (filterType && m.jenis_perawatan !== filterType) return false;
        return true;
      }),
    [maintenances, filterStatus, filterType]
  );

  const openCreate = () => {
    setEditing(null);
    setForm({
      kostum_id: costumes[0]?.kostum_id || '',
      tanggal_perawatan: todayYmd(),
      jenis_perawatan: 'Pencucian',
      jumlah_barang: 1,
      biaya_perawatan: 0,
      petugas: app.account?.name || '',
      hasil_perawatan: '',
      status_perawatan: 'Dalam Proses',
      keterangan: '',
    });
    setModalOpen(true);
  };

  const openEdit = (m: Maintenance) => {
    setEditing(m);
    setForm({
      kostum_id: m.kostum_id,
      tanggal_perawatan: m.tanggal_perawatan,
      jenis_perawatan: m.jenis_perawatan,
      jumlah_barang: m.jumlah_barang,
      biaya_perawatan: m.biaya_perawatan,
      petugas: m.petugas,
      hasil_perawatan: m.hasil_perawatan,
      status_perawatan: m.status_perawatan,
      keterangan: m.keterangan,
    });
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (editing) {
        const res = await updateMaintenanceLocalFirst(editing.perawatan_id, form);
        app.pushToast(
          res.syncedImmediately ? 'success' : 'warning',
          res.syncedImmediately ? 'Perawatan diperbarui' : 'Pembaruan disimpan lokal (PENDING_SYNC)',
          res.syncedImmediately
            ? 'Status dan hasil perawatan telah tersimpan di Google Spreadsheet.'
            : res.syncError || 'Perubahan masuk antrean sinkronisasi.'
        );
      } else {
        const res = await createMaintenanceLocalFirst(form);
        app.pushToast(
          res.syncedImmediately ? 'success' : 'warning',
          res.syncedImmediately ? 'Perawatan dicatat' : 'Perawatan disimpan lokal (PENDING_SYNC)',
          res.syncedImmediately
            ? 'Unit kostum yang dirawat otomatis dikecualikan dari stok tersedia.'
            : res.syncError || 'Catatan perawatan menunggu sinkronisasi server.'
        );
      }
      setModalOpen(false);
      app.notifyDataChanged();
      await loadData();
    } catch (err) {
      app.pushToast('danger', 'Gagal menyimpan perawatan', err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const totalCostFiltered = filtered.reduce((s, m) => s + Number(m.biaya_perawatan || 0), 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Perawatan & Perbaikan Kostum</h2>
            <p className="panel-subtitle tabular-nums">
              {filtered.length} catatan perawatan · Total biaya: <strong>{formatRupiah(totalCostFiltered)}</strong>
            </p>
          </div>
          {app.permissions.canManageTransactions && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={costumes.length === 0}
              onClick={openCreate}
            >
              <Plus size={15} /> Catat Perawatan
            </button>
          )}
        </div>

        <div className="panel-body" style={{ borderBottom: '1px solid var(--border-subtle)', paddingBottom: 14 }}>
          <div className="filter-group">
            <select
              className="select"
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
              aria-label="Filter jenis perawatan"
            >
              <option value="">Semua Jenis Perawatan</option>
              {MAINTENANCE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>

            <select
              className="select"
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              aria-label="Filter status perawatan"
            >
              <option value="">Semua Status</option>
              {MAINTENANCE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="table-container">
          {filtered.length === 0 ? (
            <div className="empty-state">
              <Wrench size={26} />
              <p className="empty-state-title">Belum ada catatan perawatan</p>
              <span>Catat pencucian, penjahitan, perbaikan, atau penggantian aksesori di sini.</span>
            </div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Tanggal</th>
                  <th>Kostum</th>
                  <th>Jenis Perawatan</th>
                  <th className="text-right">Unit</th>
                  <th className="text-right">Biaya</th>
                  <th>Status & Hasil</th>
                  <th>Sinkronisasi</th>
                  <th className="text-right">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((m) => (
                  <tr key={m.perawatan_id}>
                    <td className="tabular-nums" style={{ whiteSpace: 'nowrap' }}>
                      {formatDateId(m.tanggal_perawatan, true)}
                    </td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{m.nama_kostum}</div>
                      <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                        {m.kode_kostum} · v{m.version}
                      </div>
                    </td>
                    <td>{m.jenis_perawatan}</td>
                    <td className="text-right tabular-nums">{m.jumlah_barang}</td>
                    <td className="text-right tabular-nums">{formatRupiah(m.biaya_perawatan)}</td>
                    <td>
                      <StatusBadge tone={getMaintenanceStatusTone(m.status_perawatan)}>
                        {m.status_perawatan}
                      </StatusBadge>
                      {m.hasil_perawatan && (
                        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 3 }}>
                          {m.hasil_perawatan}
                        </div>
                      )}
                    </td>
                    <td>
                      <SyncRecordBadge state={m._sync_state} />
                    </td>
                    <td className="text-right">
                      {app.permissions.canManageTransactions && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon"
                          title="Perbarui status perawatan"
                          onClick={() => openEdit(m)}
                        >
                          <Edit3 size={15} />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <Modal
        open={modalOpen}
        title={editing ? 'Perbarui Catatan Perawatan' : 'Catat Perawatan Kostum'}
        onClose={() => setModalOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>
              Batal
            </button>
            <button
              type="submit"
              form="maintenance-form"
              className="btn btn-primary"
              disabled={submitting}
            >
              {submitting ? 'Menyimpan...' : 'Simpan'}
            </button>
          </>
        }
      >
        <form id="maintenance-form" onSubmit={handleSubmit} className="form-grid">
          <div className="form-field full">
            <label className="form-label" htmlFor="mt-kostum">
              Kostum *
            </label>
            <select
              id="mt-kostum"
              className="select"
              disabled={Boolean(editing)}
              value={form.kostum_id}
              onChange={(e) => setForm({ ...form, kostum_id: e.target.value })}
            >
              {costumes.map((c) => (
                <option key={c.kostum_id} value={c.kostum_id}>
                  {c.kode_kostum} — {c.nama_kostum} (Tersedia: {c.stock?.stok_tersedia ?? 0}, Rusak:{' '}
                  {c.stock?.rusak_tidak_layak ?? 0})
                </option>
              ))}
            </select>
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="mt-jenis">
              Jenis Perawatan *
            </label>
            <select
              id="mt-jenis"
              className="select"
              value={form.jenis_perawatan}
              onChange={(e) => setForm({ ...form, jenis_perawatan: e.target.value as MaintenanceType })}
            >
              {MAINTENANCE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="mt-tgl">
              Tanggal Perawatan *
            </label>
            <input
              id="mt-tgl"
              type="date"
              required
              className="input"
              value={form.tanggal_perawatan}
              onChange={(e) => setForm({ ...form, tanggal_perawatan: e.target.value })}
            />
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="mt-qty">
              Jumlah Unit *
            </label>
            <input
              id="mt-qty"
              type="number"
              min={1}
              required
              className="input tabular-nums"
              value={form.jumlah_barang}
              onChange={(e) => setForm({ ...form, jumlah_barang: Math.max(1, Number(e.target.value)) })}
            />
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="mt-biaya">
              Biaya Perawatan (Rp)
            </label>
            <input
              id="mt-biaya"
              type="number"
              min={0}
              className="input tabular-nums"
              value={form.biaya_perawatan}
              onChange={(e) => setForm({ ...form, biaya_perawatan: Math.max(0, Number(e.target.value)) })}
            />
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="mt-status">
              Status Pekerjaan *
            </label>
            <select
              id="mt-status"
              className="select"
              value={form.status_perawatan}
              onChange={(e) =>
                setForm({ ...form, status_perawatan: e.target.value as MaintenanceStatus })
              }
            >
              {MAINTENANCE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="mt-petugas">
              Petugas / Vendor
            </label>
            <input
              id="mt-petugas"
              className="input"
              value={form.petugas || ''}
              onChange={(e) => setForm({ ...form, petugas: e.target.value })}
              placeholder="Nama petugas / penjahit / laundry"
            />
          </div>

          <div className="form-field full">
            <label className="form-label" htmlFor="mt-hasil">
              Hasil Perawatan
            </label>
            <select
              id="mt-hasil"
              className="select"
              value={form.hasil_perawatan}
              onChange={(e) => setForm({ ...form, hasil_perawatan: e.target.value })}
            >
              <option value="">Belum Selesai / Dalam Proses</option>
              <option value="Baik / Layak Pakai">Baik / Layak Pakai</option>
              <option value="Perlu Perbaikan Lanjutan">Perlu Perbaikan Lanjutan</option>
              <option value="Tidak Dapat Diperbaiki">Tidak Dapat Diperbaiki</option>
            </select>
          </div>

          <div className="form-field full">
            <label className="form-label" htmlFor="mt-ket">
              Keterangan
            </label>
            <textarea
              id="mt-ket"
              className="textarea"
              value={form.keterangan}
              onChange={(e) => setForm({ ...form, keterangan: e.target.value })}
              placeholder="Rincian pekerjaan, bahan yang diganti..."
            />
          </div>
        </form>
      </Modal>
    </div>
  );
};
