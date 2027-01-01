import type { Borrowing, BorrowingDetail } from '@/types/models';
import {
  generateLocalCode,
  generateUuid,
  getOrCreateDeviceId,
  todayYmd,
} from '@/utils/formatters';
import { computeEffectiveBorrowingStatus } from '@/utils/stockCalculator';
import { enqueueSyncOperation } from '@/offline/queueManager';
import { getCostumeStock } from './costumeService';
import { getActiveAccount, hasValidCloudToken } from './googleAuthService';
import { getActiveDb } from './indexedDbService';
import { syncEngine } from './syncEngine';

export interface BorrowingItemInput {
  kostum_id: string;
  jumlah_dipinjam: number;
  kondisi_saat_keluar?: string;
  catatan?: string;
}

export interface CreateBorrowingInput {
  tanggal_pinjam: string;
  nama_peminjam: string;
  unit_atau_organisasi: string;
  kontak_peminjam: string;
  nama_kegiatan: string;
  tanggal_rencana_kembali: string;
  keterangan: string;
  items: BorrowingItemInput[];
}

export async function getBorrowingsList(): Promise<Borrowing[]> {
  const db = getActiveDb();
  const [borrowings, details] = await Promise.all([
    db.borrowings.toArray(),
    db.borrowingDetails.toArray(),
  ]);

  const byBorrowing = new Map<string, BorrowingDetail[]>();
  for (const det of details) {
    const arr = byBorrowing.get(det.peminjaman_id) || [];
    arr.push(det);
    byBorrowing.set(det.peminjaman_id, arr);
  }

  return borrowings
    .map((b) => {
      const items = byBorrowing.get(b.peminjaman_id) || [];
      const eff = computeEffectiveBorrowingStatus(b);
      const totalDipinjam = items.reduce((s, i) => s + Number(i.jumlah_dipinjam || 0), 0);
      const totalDikembalikan = items.reduce((s, i) => s + Number(i.jumlah_dikembalikan || 0), 0);
      return {
        ...b,
        effective_status: eff,
        is_overdue: eff === 'Terlambat',
        total_dipinjam: totalDipinjam,
        total_dikembalikan: totalDikembalikan,
        items,
      };
    })
    .sort((a, b) => (b.created_at || b.tanggal_pinjam).localeCompare(a.created_at || a.tanggal_pinjam));
}

export async function getBorrowingByIdLocal(peminjamanId: string): Promise<Borrowing | null> {
  const db = getActiveDb();
  const b = await db.borrowings.get(peminjamanId);
  if (!b) return null;
  const items = await db.borrowingDetails.where('peminjaman_id').equals(peminjamanId).toArray();
  const eff = computeEffectiveBorrowingStatus(b);
  return {
    ...b,
    effective_status: eff,
    is_overdue: eff === 'Terlambat',
    total_dipinjam: items.reduce((s, i) => s + i.jumlah_dipinjam, 0),
    total_dikembalikan: items.reduce((s, i) => s + i.jumlah_dikembalikan, 0),
    items,
  };
}

export async function createBorrowingLocalFirst(input: CreateBorrowingInput): Promise<{
  borrowing: Borrowing;
  syncedImmediately: boolean;
  syncError: string | null;
}> {
  if (!input.nama_peminjam.trim()) throw new Error('Nama peminjam wajib diisi.');
  if (!input.nama_kegiatan.trim()) throw new Error('Nama kegiatan wajib diisi.');
  if (!input.tanggal_rencana_kembali) throw new Error('Tanggal rencana kembali wajib diisi.');
  if (input.tanggal_rencana_kembali < (input.tanggal_pinjam || todayYmd())) {
    throw new Error('Tanggal rencana kembali tidak boleh lebih awal dari tanggal pinjam.');
  }
  if (!input.items.length) throw new Error('Pilih minimal satu kostum untuk dipinjam.');

  const db = getActiveDb();

  // Aggregate quantities per costume & validate local estimated available stock
  const agg = new Map<string, number>();
  for (const item of input.items) {
    if (item.jumlah_dipinjam < 1 || !Number.isInteger(item.jumlah_dipinjam)) {
      throw new Error('Jumlah kostum dipinjam minimal 1 unit.');
    }
    agg.set(item.kostum_id, (agg.get(item.kostum_id) || 0) + item.jumlah_dipinjam);
  }

  const detailRecords: BorrowingDetail[] = [];
  const peminjamanId = generateUuid();

  for (const [kostumId, totalQty] of agg.entries()) {
    const costume = await db.costumes.get(kostumId);
    if (!costume) throw new Error('Salah satu kostum yang dipilih tidak ditemukan.');
    if (costume.status !== 'Aktif') {
      throw new Error(`Kostum "${costume.nama_kostum}" sudah diarsipkan dan tidak dapat dipinjam.`);
    }
    const stock = await getCostumeStock(kostumId);
    if (!stock || stock.stok_tersedia < totalQty) {
      throw new Error(
        `Estimasi stok tersedia "${costume.nama_kostum}" tidak mencukupi (diminta ${totalQty}, tersedia ${stock?.stok_tersedia ?? 0}).`
      );
    }
  }

  for (const item of input.items) {
    const costume = await db.costumes.get(item.kostum_id);
    if (!costume) continue;
    detailRecords.push({
      detail_id: generateUuid(),
      peminjaman_id: peminjamanId,
      kostum_id: item.kostum_id,
      nama_kostum: costume.nama_kostum,
      jumlah_dipinjam: item.jumlah_dipinjam,
      jumlah_dikembalikan: 0,
      kondisi_saat_keluar: item.kondisi_saat_keluar || costume.kondisi || 'Baik',
      status_pengembalian: 'Dipinjam',
      catatan: (item.catatan || '').trim(),
    });
  }

  const existingBorrowings = await db.borrowings.toArray();
  const kodeTransaksi = generateLocalCode(
    'PJM',
    existingBorrowings.map((b) => b.kode_transaksi)
  );
  const account = getActiveAccount();
  const now = new Date().toISOString();

  const borrowing: Borrowing = {
    peminjaman_id: peminjamanId,
    kode_transaksi: kodeTransaksi,
    tanggal_pinjam: input.tanggal_pinjam || todayYmd(),
    nama_peminjam: input.nama_peminjam.trim(),
    unit_atau_organisasi: input.unit_atau_organisasi.trim(),
    kontak_peminjam: input.kontak_peminjam.trim(),
    nama_kegiatan: input.nama_kegiatan.trim(),
    tanggal_rencana_kembali: input.tanggal_rencana_kembali,
    status_peminjaman: 'Dipinjam',
    keterangan: input.keterangan.trim(),
    version: 1,
    created_at: now,
    updated_at: now,
    updated_by: account?.email || 'offline-user',
    _sync_state: 'PENDING_SYNC',
  };

  await db.transaction('rw', [db.borrowings, db.borrowingDetails, db.activityLogs], async () => {
    await db.borrowings.put(borrowing);
    await db.borrowingDetails.bulkPut(detailRecords);
    const isOnline = typeof navigator !== 'undefined' && navigator.onLine && hasValidCloudToken();
    await db.activityLogs.put({
      log_id: generateUuid(),
      waktu_aktivitas: now,
      pengguna: account?.email || 'offline-user',
      jenis_aktivitas: 'CREATE_BORROWING',
      modul: 'PEMINJAMAN',
      data_id: peminjamanId,
      device_id: getOrCreateDeviceId(),
      mode_operasi: isOnline ? 'ONLINE' : 'OFFLINE',
      deskripsi: `Peminjaman ${kodeTransaksi} oleh ${borrowing.nama_peminjam} (${detailRecords.reduce((s, d) => s + d.jumlah_dipinjam, 0)} unit)`,
    });
  });

  await enqueueSyncOperation({
    entity_type: 'PEMINJAMAN',
    entity_id: peminjamanId,
    operation_type: 'BORROW',
    base_version: 0,
    payload: {
      ...borrowing,
      items: detailRecords,
    },
  });

  const syncRes = await syncEngine.triggerPostMutationSync();
  const refreshed = (await getBorrowingByIdLocal(peminjamanId)) || {
    ...borrowing,
    items: detailRecords,
  };
  return {
    borrowing: refreshed,
    syncedImmediately: syncRes.syncedImmediately,
    syncError: syncRes.error,
  };
}
