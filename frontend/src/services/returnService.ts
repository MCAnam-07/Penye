import type { CostumeReturn, ReturnDetail, StockMutation } from '@/types/models';
import {
  generateLocalCode,
  generateUuid,
  getOrCreateDeviceId,
  todayYmd,
} from '@/utils/formatters';
import { enqueueSyncOperation } from '@/offline/queueManager';
import { getActiveAccount, hasValidCloudToken } from './googleAuthService';
import { getActiveDb } from './indexedDbService';
import { syncEngine } from './syncEngine';

export interface ReturnItemInput {
  detail_peminjaman_id: string;
  kostum_id: string;
  jumlah_dikembalikan: number;
  kondisi_barang: string;
  jumlah_rusak: number;
  jumlah_hilang: number;
  catatan: string;
}

export interface ProcessReturnInput {
  peminjaman_id: string;
  tanggal_pengembalian: string;
  keterangan: string;
  items: ReturnItemInput[];
}

export async function getReturnHistoryLocal(peminjamanId?: string): Promise<CostumeReturn[]> {
  const db = getActiveDb();
  const [returns, details] = await Promise.all([
    peminjamanId
      ? db.returns.where('peminjaman_id').equals(peminjamanId).toArray()
      : db.returns.toArray(),
    db.returnDetails.toArray(),
  ]);

  const byReturn = new Map<string, ReturnDetail[]>();
  for (const det of details) {
    const arr = byReturn.get(det.pengembalian_id) || [];
    arr.push(det);
    byReturn.set(det.pengembalian_id, arr);
  }

  return returns
    .map((r) => ({ ...r, items: byReturn.get(r.pengembalian_id) || [] }))
    .sort((a, b) =>
      (b.created_at || b.tanggal_pengembalian).localeCompare(a.created_at || a.tanggal_pengembalian)
    );
}

export async function processReturnLocalFirst(input: ProcessReturnInput): Promise<{
  costumeReturn: CostumeReturn;
  syncedImmediately: boolean;
  syncError: string | null;
}> {
  const db = getActiveDb();
  const borrowing = await db.borrowings.get(input.peminjaman_id);
  if (!borrowing) throw new Error('Transaksi peminjaman tidak ditemukan.');
  if (borrowing.status_peminjaman === 'Dikembalikan') {
    throw new Error('Transaksi peminjaman ini sudah selesai dikembalikan.');
  }

  const borrowDetails = await db.borrowingDetails
    .where('peminjaman_id')
    .equals(input.peminjaman_id)
    .toArray();
  const detailMap = new Map(borrowDetails.map((d) => [d.detail_id, { ...d }]));

  const pengembalianId = generateUuid();
  const existingReturns = await db.returns.toArray();
  const kodePengembalian = generateLocalCode(
    'KMB',
    existingReturns.map((r) => r.kode_pengembalian)
  );
  const account = getActiveAccount();
  const now = new Date().toISOString();
  const tanggalKembali = input.tanggal_pengembalian || todayYmd();

  const returnDetails: ReturnDetail[] = [];
  const lossMutations: StockMutation[] = [];
  let totalResolved = 0;

  for (const it of input.items) {
    const bd = detailMap.get(it.detail_peminjaman_id);
    if (!bd) throw new Error('Detail item peminjaman tidak valid.');

    const qtyReturn = Number(it.jumlah_dikembalikan) || 0;
    const qtyDamaged = Number(it.jumlah_rusak) || 0;
    const qtyLost = Number(it.jumlah_hilang) || 0;
    if (qtyReturn === 0 && qtyLost === 0) continue;

    if (qtyReturn < 0 || qtyDamaged < 0 || qtyLost < 0) {
      throw new Error('Jumlah pengembalian, rusak, dan hilang tidak boleh negatif.');
    }
    if (qtyDamaged > qtyReturn) {
      throw new Error(`Jumlah rusak (${qtyDamaged}) melebihi barang kembali fisik (${qtyReturn}).`);
    }

    const remaining = bd.jumlah_dipinjam - bd.jumlah_dikembalikan;
    const resolved = qtyReturn + qtyLost;
    if (resolved > remaining) {
      throw new Error(
        `Total kembali + hilang (${resolved}) untuk "${bd.nama_kostum}" melebihi sisa dipinjam (${remaining}).`
      );
    }

    totalResolved += resolved;
    bd.jumlah_dikembalikan += resolved;
    bd.status_pengembalian = bd.jumlah_dikembalikan >= bd.jumlah_dipinjam ? 'Dikembalikan' : 'Sebagian';
    detailMap.set(bd.detail_id, bd);

    returnDetails.push({
      detail_pengembalian_id: generateUuid(),
      pengembalian_id: pengembalianId,
      detail_peminjaman_id: bd.detail_id,
      kostum_id: bd.kostum_id,
      jumlah_dikembalikan: qtyReturn,
      kondisi_barang: it.kondisi_barang || (qtyDamaged > 0 ? 'Rusak Ringan' : 'Baik'),
      jumlah_rusak: qtyDamaged,
      jumlah_hilang: qtyLost,
      catatan: (it.catatan || '').trim(),
    });

    if (qtyLost > 0) {
      lossMutations.push({
        mutasi_id: generateUuid(),
        kostum_id: bd.kostum_id,
        tanggal_mutasi: tanggalKembali,
        jenis_mutasi: 'Kehilangan',
        jumlah_masuk: 0,
        jumlah_keluar: qtyLost,
        alasan: `Kehilangan pada pengembalian ${kodePengembalian} (${borrowing.kode_transaksi})`,
        referensi_transaksi: pengembalianId,
        petugas: account?.email || 'offline-user',
        version: 1,
        created_at: now,
        _sync_state: 'PENDING_SYNC',
      });
    }
  }

  if (totalResolved === 0) {
    throw new Error('Masukkan minimal 1 unit barang dikembalikan atau hilang.');
  }

  const allCompleted = Array.from(detailMap.values()).every(
    (d) => d.jumlah_dikembalikan >= d.jumlah_dipinjam
  );
  const baseVersion = borrowing.version;

  const returnRecord: CostumeReturn = {
    pengembalian_id: pengembalianId,
    kode_pengembalian: kodePengembalian,
    peminjaman_id: input.peminjaman_id,
    tanggal_pengembalian: tanggalKembali,
    petugas: account?.email || 'offline-user',
    keterangan: input.keterangan.trim(),
    version: 1,
    created_at: now,
    _sync_state: 'PENDING_SYNC',
  };

  await db.transaction(
    'rw',
    [db.returns, db.returnDetails, db.borrowings, db.borrowingDetails, db.stockMutations, db.activityLogs],
    async () => {
      await db.returns.put(returnRecord);
      await db.returnDetails.bulkPut(returnDetails);
      await db.borrowingDetails.bulkPut(Array.from(detailMap.values()));
      await db.borrowings.put({
        ...borrowing,
        status_peminjaman: allCompleted ? 'Dikembalikan' : 'Sebagian Dikembalikan',
        updated_at: now,
        updated_by: account?.email || borrowing.updated_by,
        _sync_state: 'PENDING_SYNC',
      });
      if (lossMutations.length > 0) {
        await db.stockMutations.bulkPut(lossMutations);
      }
      const isOnline = typeof navigator !== 'undefined' && navigator.onLine && hasValidCloudToken();
      await db.activityLogs.put({
        log_id: generateUuid(),
        waktu_aktivitas: now,
        pengguna: account?.email || 'offline-user',
        jenis_aktivitas: 'PROCESS_RETURN',
        modul: 'PENGEMBALIAN',
        data_id: pengembalianId,
        device_id: getOrCreateDeviceId(),
        mode_operasi: isOnline ? 'ONLINE' : 'OFFLINE',
        deskripsi: `Pengembalian ${kodePengembalian} untuk ${borrowing.kode_transaksi} (${allCompleted ? 'Penuh' : 'Sebagian'})`,
      });
    }
  );

  await enqueueSyncOperation({
    entity_type: 'PENGEMBALIAN',
    entity_id: pengembalianId,
    operation_type: 'RETURN',
    base_version: baseVersion,
    payload: {
      pengembalian_id: pengembalianId,
      kode_pengembalian: kodePengembalian,
      peminjaman_id: input.peminjaman_id,
      tanggal_pengembalian: tanggalKembali,
      petugas: returnRecord.petugas,
      keterangan: returnRecord.keterangan,
      items: returnDetails,
    },
  });

  const syncRes = await syncEngine.triggerPostMutationSync();
  return {
    costumeReturn: { ...returnRecord, items: returnDetails },
    syncedImmediately: syncRes.syncedImmediately,
    syncError: syncRes.error,
  };
}
