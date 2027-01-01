import type {
  Costume,
  CostumeCondition,
  MutationType,
  StockMutation,
  StockSummary,
} from '@/types/models';
import {
  generateLocalCode,
  generateUuid,
  getOrCreateDeviceId,
  isValidHttpUrl,
  todayYmd,
} from '@/utils/formatters';
import { calculateAllStocks, calculateCostumeStock } from '@/utils/stockCalculator';
import { enqueueSyncOperation } from '@/offline/queueManager';
import { getActiveAccount, hasValidCloudToken } from './googleAuthService';
import { getActiveDb } from './indexedDbService';
import { syncEngine } from './syncEngine';

export interface CostumeFormInput {
  kode_kostum?: string;
  nama_kostum: string;
  kategori: string;
  tema_karakter: string;
  ukuran: string;
  warna: string;
  stok_awal: number;
  kondisi: CostumeCondition;
  lokasi_penyimpanan: string;
  tanggal_pengadaan: string;
  harga_perolehan: number;
  sumber_pengadaan: string;
  foto_url: string;
  keterangan: string;
}

export interface StockMutationInput {
  kostum_id: string;
  tanggal_mutasi: string;
  jenis_mutasi: MutationType;
  jumlah_masuk: number;
  jumlah_keluar: number;
  alasan: string;
  referensi_transaksi?: string;
}

async function appendLocalActivity(
  jenis_aktivitas: string,
  modul: string,
  data_id: string,
  deskripsi: string
): Promise<void> {
  const db = getActiveDb();
  const account = getActiveAccount();
  const isOnline = typeof navigator !== 'undefined' && navigator.onLine && hasValidCloudToken();
  await db.activityLogs.put({
    log_id: generateUuid(),
    waktu_aktivitas: new Date().toISOString(),
    pengguna: account?.email || 'offline-user',
    jenis_aktivitas,
    modul,
    data_id,
    device_id: getOrCreateDeviceId(),
    mode_operasi: isOnline ? 'ONLINE' : 'OFFLINE',
    deskripsi,
  });
}

export async function getAllCostumesWithStock(includeArchived = false): Promise<Costume[]> {
  const db = getActiveDb();
  const [costumes, mutations, borrowings, borrowingDetails, returnDetails, maintenances] =
    await Promise.all([
      db.costumes.toArray(),
      db.stockMutations.toArray(),
      db.borrowings.toArray(),
      db.borrowingDetails.toArray(),
      db.returnDetails.toArray(),
      db.maintenances.toArray(),
    ]);

  const stockMap = calculateAllStocks({
    costumes,
    mutations,
    borrowings,
    borrowingDetails,
    returnDetails,
    maintenances,
  });

  return costumes
    .filter((c) => includeArchived || c.status !== 'Diarsipkan')
    .map((c) => ({
      ...c,
      stock: stockMap[c.kostum_id],
    }))
    .sort((a, b) => (b.updated_at || b.created_at).localeCompare(a.updated_at || a.created_at));
}

export async function getCostumeStock(kostumId: string): Promise<StockSummary | null> {
  const db = getActiveDb();
  const costume = await db.costumes.get(kostumId);
  if (!costume) return null;
  const [mutations, borrowings, borrowingDetails, returnDetails, maintenances] = await Promise.all([
    db.stockMutations.where('kostum_id').equals(kostumId).toArray(),
    db.borrowings.toArray(),
    db.borrowingDetails.where('kostum_id').equals(kostumId).toArray(),
    db.returnDetails.where('kostum_id').equals(kostumId).toArray(),
    db.maintenances.where('kostum_id').equals(kostumId).toArray(),
  ]);
  return calculateCostumeStock(costume, {
    mutations,
    borrowings,
    borrowingDetails,
    returnDetails,
    maintenances,
  });
}

export async function createCostumeLocalFirst(input: CostumeFormInput): Promise<{
  costume: Costume;
  syncedImmediately: boolean;
  syncError: string | null;
}> {
  if (!input.nama_kostum.trim()) throw new Error('Nama kostum wajib diisi.');
  if (!input.kategori.trim()) throw new Error('Kategori wajib diisi.');
  if (!input.ukuran.trim()) throw new Error('Ukuran wajib diisi.');
  if (!input.lokasi_penyimpanan.trim()) throw new Error('Lokasi penyimpanan wajib diisi.');
  if (input.stok_awal < 0 || !Number.isInteger(input.stok_awal)) {
    throw new Error('Stok awal harus bilangan bulat >= 0.');
  }
  if (input.harga_perolehan < 0) throw new Error('Harga perolehan tidak boleh negatif.');
  if (!isValidHttpUrl(input.foto_url)) {
    throw new Error('URL foto harus diawali http:// atau https://.');
  }

  const db = getActiveDb();
  const existing = await db.costumes.toArray();
  const kode =
    input.kode_kostum?.trim() ||
    generateLocalCode(
      'KST',
      existing.map((c) => c.kode_kostum)
    );

  const duplicate = existing.find(
    (c) => c.kode_kostum.toLowerCase() === kode.toLowerCase() && c.status !== 'Diarsipkan'
  );
  if (duplicate) {
    throw new Error(`Kode kostum "${kode}" sudah digunakan.`);
  }

  const account = getActiveAccount();
  const now = new Date().toISOString();
  const kostumId = generateUuid();

  const record: Costume = {
    kostum_id: kostumId,
    kode_kostum: kode,
    nama_kostum: input.nama_kostum.trim(),
    kategori: input.kategori.trim(),
    tema_karakter: input.tema_karakter.trim(),
    ukuran: input.ukuran.trim(),
    warna: input.warna.trim(),
    stok_awal: input.stok_awal,
    kondisi: input.kondisi,
    lokasi_penyimpanan: input.lokasi_penyimpanan.trim(),
    tanggal_pengadaan: input.tanggal_pengadaan || todayYmd(),
    harga_perolehan: Number(input.harga_perolehan) || 0,
    sumber_pengadaan: input.sumber_pengadaan.trim(),
    foto_url: input.foto_url.trim(),
    keterangan: input.keterangan.trim(),
    status: 'Aktif',
    version: 1,
    created_at: now,
    updated_at: now,
    updated_by: account?.email || 'offline-user',
    archived_at: '',
    _sync_state: 'PENDING_SYNC',
  };

  await db.costumes.put(record);
  await enqueueSyncOperation({
    entity_type: 'KOSTUM',
    entity_id: kostumId,
    operation_type: 'CREATE',
    base_version: 0,
    payload: { ...record },
  });
  await appendLocalActivity(
    'CREATE_COSTUME',
    'KOSTUM',
    kostumId,
    `Menambahkan kostum "${record.nama_kostum}" (${record.kode_kostum}) stok awal ${record.stok_awal}`
  );

  const syncRes = await syncEngine.triggerPostMutationSync();
  const refreshed = (await db.costumes.get(kostumId)) || record;
  return {
    costume: refreshed,
    syncedImmediately: syncRes.syncedImmediately,
    syncError: syncRes.error,
  };
}

export async function updateCostumeLocalFirst(
  kostumId: string,
  updates: Omit<CostumeFormInput, 'stok_awal'>
): Promise<{ costume: Costume; syncedImmediately: boolean; syncError: string | null }> {
  const db = getActiveDb();
  const existing = await db.costumes.get(kostumId);
  if (!existing) throw new Error('Data kostum tidak ditemukan.');
  if (!updates.nama_kostum.trim()) throw new Error('Nama kostum wajib diisi.');
  if (!isValidHttpUrl(updates.foto_url)) {
    throw new Error('URL foto harus diawali http:// atau https://.');
  }

  const account = getActiveAccount();
  const baseVersion = existing.version;
  const now = new Date().toISOString();

  const updated: Costume = {
    ...existing,
    kode_kostum: updates.kode_kostum?.trim() || existing.kode_kostum,
    nama_kostum: updates.nama_kostum.trim(),
    kategori: updates.kategori.trim(),
    tema_karakter: updates.tema_karakter.trim(),
    ukuran: updates.ukuran.trim(),
    warna: updates.warna.trim(),
    kondisi: updates.kondisi,
    lokasi_penyimpanan: updates.lokasi_penyimpanan.trim(),
    tanggal_pengadaan: updates.tanggal_pengadaan || existing.tanggal_pengadaan,
    harga_perolehan: Number(updates.harga_perolehan) || 0,
    sumber_pengadaan: updates.sumber_pengadaan.trim(),
    foto_url: updates.foto_url.trim(),
    keterangan: updates.keterangan.trim(),
    updated_at: now,
    updated_by: account?.email || existing.updated_by,
    _sync_state: 'PENDING_SYNC',
  };

  await db.costumes.put(updated);
  await enqueueSyncOperation({
    entity_type: 'KOSTUM',
    entity_id: kostumId,
    operation_type: 'UPDATE',
    base_version: baseVersion,
    payload: {
      kode_kostum: updated.kode_kostum,
      nama_kostum: updated.nama_kostum,
      kategori: updated.kategori,
      tema_karakter: updated.tema_karakter,
      ukuran: updated.ukuran,
      warna: updated.warna,
      kondisi: updated.kondisi,
      lokasi_penyimpanan: updated.lokasi_penyimpanan,
      tanggal_pengadaan: updated.tanggal_pengadaan,
      harga_perolehan: updated.harga_perolehan,
      sumber_pengadaan: updated.sumber_pengadaan,
      foto_url: updated.foto_url,
      keterangan: updated.keterangan,
    },
  });
  await appendLocalActivity(
    'UPDATE_COSTUME',
    'KOSTUM',
    kostumId,
    `Memperbarui informasi kostum "${updated.nama_kostum}"`
  );

  const syncRes = await syncEngine.triggerPostMutationSync();
  const refreshed = (await db.costumes.get(kostumId)) || updated;
  return {
    costume: refreshed,
    syncedImmediately: syncRes.syncedImmediately,
    syncError: syncRes.error,
  };
}

export async function archiveCostumeLocalFirst(kostumId: string): Promise<{
  syncedImmediately: boolean;
  syncError: string | null;
}> {
  const db = getActiveDb();
  const existing = await db.costumes.get(kostumId);
  if (!existing) throw new Error('Data kostum tidak ditemukan.');

  const stock = await getCostumeStock(kostumId);
  if (stock && stock.sedang_dipinjam > 0) {
    throw new Error(
      `Kostum tidak dapat diarsipkan karena ${stock.sedang_dipinjam} unit masih sedang dipinjam.`
    );
  }
  if (stock && stock.dalam_perawatan > 0) {
    throw new Error(
      `Kostum tidak dapat diarsipkan karena ${stock.dalam_perawatan} unit masih dalam perawatan.`
    );
  }

  const account = getActiveAccount();
  const baseVersion = existing.version;
  const now = new Date().toISOString();

  await db.costumes.put({
    ...existing,
    status: 'Diarsipkan',
    archived_at: now,
    updated_at: now,
    updated_by: account?.email || existing.updated_by,
    _sync_state: 'PENDING_SYNC',
  });

  await enqueueSyncOperation({
    entity_type: 'KOSTUM',
    entity_id: kostumId,
    operation_type: 'ARCHIVE',
    base_version: baseVersion,
    payload: { kostum_id: kostumId },
  });

  await appendLocalActivity(
    'ARCHIVE_COSTUME',
    'KOSTUM',
    kostumId,
    `Mengarsipkan kostum "${existing.nama_kostum}" (${existing.kode_kostum})`
  );

  const syncRes = await syncEngine.triggerPostMutationSync();
  return {
    syncedImmediately: syncRes.syncedImmediately,
    syncError: syncRes.error,
  };
}

export async function getStockMutations(kostumId?: string): Promise<StockMutation[]> {
  const db = getActiveDb();
  const list = kostumId
    ? await db.stockMutations.where('kostum_id').equals(kostumId).toArray()
    : await db.stockMutations.toArray();
  return list.sort((a, b) =>
    (b.created_at || b.tanggal_mutasi).localeCompare(a.created_at || a.tanggal_mutasi)
  );
}

export async function createStockMutationLocalFirst(input: StockMutationInput): Promise<{
  mutation: StockMutation;
  syncedImmediately: boolean;
  syncError: string | null;
}> {
  const db = getActiveDb();
  const costume = await db.costumes.get(input.kostum_id);
  if (!costume) throw new Error('Kostum tidak ditemukan.');
  if (costume.status === 'Diarsipkan') {
    throw new Error('Kostum yang diarsipkan tidak dapat dicatat mutasi stoknya.');
  }
  if (!input.alasan.trim()) throw new Error('Alasan mutasi stok wajib diisi.');
  if (input.jumlah_masuk === 0 && input.jumlah_keluar === 0) {
    throw new Error('Jumlah masuk atau keluar harus lebih dari 0.');
  }
  if (input.jumlah_masuk > 0 && input.jumlah_keluar > 0) {
    throw new Error('Isi salah satu saja: jumlah masuk ATAU jumlah keluar.');
  }

  if (input.jumlah_keluar > 0) {
    const stock = await getCostumeStock(input.kostum_id);
    if (stock) {
      const minPhysical = stock.sedang_dipinjam + stock.dalam_perawatan;
      if (stock.stok_fisik - input.jumlah_keluar < minPhysical) {
        throw new Error(
          `Jumlah keluar melebihi batas. Stok fisik ${stock.stok_fisik}, sedang dipinjam ${stock.sedang_dipinjam}, perawatan ${stock.dalam_perawatan}.`
        );
      }
    }
  }

  const account = getActiveAccount();
  const mutasiId = generateUuid();
  const now = new Date().toISOString();

  const mutation: StockMutation = {
    mutasi_id: mutasiId,
    kostum_id: input.kostum_id,
    tanggal_mutasi: input.tanggal_mutasi || todayYmd(),
    jenis_mutasi: input.jenis_mutasi,
    jumlah_masuk: input.jumlah_masuk,
    jumlah_keluar: input.jumlah_keluar,
    alasan: input.alasan.trim(),
    referensi_transaksi: (input.referensi_transaksi || '').trim(),
    petugas: account?.email || 'offline-user',
    version: 1,
    created_at: now,
    _sync_state: 'PENDING_SYNC',
  };

  await db.stockMutations.put(mutation);
  await enqueueSyncOperation({
    entity_type: 'MUTASI_STOK',
    entity_id: mutasiId,
    operation_type: 'STOCK_ADJUSTMENT',
    base_version: 0,
    payload: { ...mutation },
  });

  await appendLocalActivity(
    'STOCK_MUTATION',
    'MUTASI_STOK',
    mutasiId,
    `${mutation.jenis_mutasi} "${costume.nama_kostum}" (+${mutation.jumlah_masuk} / -${mutation.jumlah_keluar})`
  );

  const syncRes = await syncEngine.triggerPostMutationSync();
  const refreshed = (await db.stockMutations.get(mutasiId)) || mutation;
  return {
    mutation: refreshed,
    syncedImmediately: syncRes.syncedImmediately,
    syncError: syncRes.error,
  };
}
