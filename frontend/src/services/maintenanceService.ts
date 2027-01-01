import type { Maintenance, MaintenanceStatus, MaintenanceType } from '@/types/models';
import { generateUuid, getOrCreateDeviceId, todayYmd } from '@/utils/formatters';
import { enqueueSyncOperation } from '@/offline/queueManager';
import { getCostumeStock } from './costumeService';
import { getActiveAccount, hasValidCloudToken } from './googleAuthService';
import { getActiveDb } from './indexedDbService';
import { syncEngine } from './syncEngine';

export interface MaintenanceInput {
  kostum_id: string;
  tanggal_perawatan: string;
  jenis_perawatan: MaintenanceType;
  jumlah_barang: number;
  biaya_perawatan: number;
  petugas?: string;
  hasil_perawatan: string;
  status_perawatan: MaintenanceStatus;
  keterangan: string;
}

export async function getMaintenancesList(): Promise<Maintenance[]> {
  const db = getActiveDb();
  const [maintenances, costumes] = await Promise.all([
    db.maintenances.toArray(),
    db.costumes.toArray(),
  ]);
  const cMap = new Map(costumes.map((c) => [c.kostum_id, c]));

  return maintenances
    .map((m) => {
      const c = cMap.get(m.kostum_id);
      return {
        ...m,
        kode_kostum: c?.kode_kostum || m.kode_kostum || '-',
        nama_kostum: c?.nama_kostum || m.nama_kostum || m.kostum_id,
        kategori: c?.kategori || m.kategori || '-',
      };
    })
    .sort((a, b) =>
      (b.created_at || b.tanggal_perawatan).localeCompare(a.created_at || a.tanggal_perawatan)
    );
}

export async function createMaintenanceLocalFirst(input: MaintenanceInput): Promise<{
  maintenance: Maintenance;
  syncedImmediately: boolean;
  syncError: string | null;
}> {
  const db = getActiveDb();
  const costume = await db.costumes.get(input.kostum_id);
  if (!costume) throw new Error('Kostum tidak ditemukan.');
  if (input.jumlah_barang < 1 || !Number.isInteger(input.jumlah_barang)) {
    throw new Error('Jumlah barang perawatan minimal 1 unit.');
  }
  if (input.biaya_perawatan < 0) {
    throw new Error('Biaya perawatan tidak boleh negatif.');
  }

  if (input.status_perawatan === 'Dijadwalkan' || input.status_perawatan === 'Dalam Proses') {
    const stock = await getCostumeStock(input.kostum_id);
    if (stock) {
      const isRepair = ['Perbaikan', 'Penjahitan', 'Penggantian Aksesori'].includes(
        input.jenis_perawatan
      );
      const maxUnits = isRepair ? stock.stok_tersedia + stock.rusak_tidak_layak : stock.stok_tersedia;
      if (input.jumlah_barang > maxUnits) {
        throw new Error(
          `Jumlah unit perawatan (${input.jumlah_barang}) melebihi unit yang dapat dirawat (${maxUnits}).`
        );
      }
    }
  }

  const account = getActiveAccount();
  const perawatanId = generateUuid();
  const now = new Date().toISOString();

  const record: Maintenance = {
    perawatan_id: perawatanId,
    kostum_id: input.kostum_id,
    tanggal_perawatan: input.tanggal_perawatan || todayYmd(),
    jenis_perawatan: input.jenis_perawatan,
    jumlah_barang: input.jumlah_barang,
    biaya_perawatan: Number(input.biaya_perawatan) || 0,
    petugas: (input.petugas || account?.email || 'offline-user').trim(),
    hasil_perawatan: input.hasil_perawatan.trim(),
    status_perawatan: input.status_perawatan,
    keterangan: input.keterangan.trim(),
    version: 1,
    created_at: now,
    updated_at: now,
    kode_kostum: costume.kode_kostum,
    nama_kostum: costume.nama_kostum,
    kategori: costume.kategori,
    _sync_state: 'PENDING_SYNC',
  };

  await db.maintenances.put(record);
  await db.activityLogs.put({
    log_id: generateUuid(),
    waktu_aktivitas: now,
    pengguna: account?.email || 'offline-user',
    jenis_aktivitas: 'CREATE_MAINTENANCE',
    modul: 'PERAWATAN',
    data_id: perawatanId,
    device_id: getOrCreateDeviceId(),
    mode_operasi: typeof navigator !== 'undefined' && navigator.onLine && hasValidCloudToken() ? 'ONLINE' : 'OFFLINE',
    deskripsi: `${record.jenis_perawatan} ${record.jumlah_barang} unit "${costume.nama_kostum}" (${record.status_perawatan})`,
  });

  await enqueueSyncOperation({
    entity_type: 'PERAWATAN',
    entity_id: perawatanId,
    operation_type: 'MAINTENANCE',
    base_version: 0,
    payload: { ...record },
  });

  const syncRes = await syncEngine.triggerPostMutationSync();
  return {
    maintenance: record,
    syncedImmediately: syncRes.syncedImmediately,
    syncError: syncRes.error,
  };
}

export async function updateMaintenanceLocalFirst(
  perawatanId: string,
  updates: Partial<MaintenanceInput>
): Promise<{ maintenance: Maintenance; syncedImmediately: boolean; syncError: string | null }> {
  const db = getActiveDb();
  const existing = await db.maintenances.get(perawatanId);
  if (!existing) throw new Error('Catatan perawatan tidak ditemukan.');

  const baseVersion = existing.version;
  const now = new Date().toISOString();
  const account = getActiveAccount();

  const updated: Maintenance = {
    ...existing,
    jenis_perawatan: updates.jenis_perawatan || existing.jenis_perawatan,
    jumlah_barang:
      updates.jumlah_barang !== undefined ? updates.jumlah_barang : existing.jumlah_barang,
    biaya_perawatan:
      updates.biaya_perawatan !== undefined ? updates.biaya_perawatan : existing.biaya_perawatan,
    petugas: updates.petugas !== undefined ? updates.petugas.trim() : existing.petugas,
    hasil_perawatan:
      updates.hasil_perawatan !== undefined
        ? updates.hasil_perawatan.trim()
        : existing.hasil_perawatan,
    status_perawatan: updates.status_perawatan || existing.status_perawatan,
    keterangan: updates.keterangan !== undefined ? updates.keterangan.trim() : existing.keterangan,
    updated_at: now,
    _sync_state: 'PENDING_SYNC',
  };

  await db.maintenances.put(updated);
  await db.activityLogs.put({
    log_id: generateUuid(),
    waktu_aktivitas: now,
    pengguna: account?.email || 'offline-user',
    jenis_aktivitas: 'UPDATE_MAINTENANCE',
    modul: 'PERAWATAN',
    data_id: perawatanId,
    device_id: getOrCreateDeviceId(),
    mode_operasi: typeof navigator !== 'undefined' && navigator.onLine && hasValidCloudToken() ? 'ONLINE' : 'OFFLINE',
    deskripsi: `Memperbarui perawatan "${existing.nama_kostum || existing.kostum_id}" -> ${updated.status_perawatan}`,
  });

  await enqueueSyncOperation({
    entity_type: 'PERAWATAN',
    entity_id: perawatanId,
    operation_type: 'MAINTENANCE',
    base_version: baseVersion,
    payload: {
      _action: 'UPDATE',
      jenis_perawatan: updated.jenis_perawatan,
      jumlah_barang: updated.jumlah_barang,
      biaya_perawatan: updated.biaya_perawatan,
      petugas: updated.petugas,
      hasil_perawatan: updated.hasil_perawatan,
      status_perawatan: updated.status_perawatan,
      keterangan: updated.keterangan,
    },
  });

  const syncRes = await syncEngine.triggerPostMutationSync();
  return {
    maintenance: updated,
    syncedImmediately: syncRes.syncedImmediately,
    syncError: syncRes.error,
  };
}
