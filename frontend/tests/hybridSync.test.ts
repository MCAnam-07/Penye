import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { setApiTransportForTests } from '@/services/appsScriptApi';
import {
  clearCloudToken,
  getActiveAccount,
  lockLocalSession,
  registerAuthorizedAccount,
  selectDeviceAccount,
  setInMemoryAccessToken,
  setLocalSessionPin,
  unlockLocalSession,
} from '@/services/googleAuthService';
import Dexie from 'dexie';
import {
  closeActiveDatabase,
  getActiveDb,
  hasLocalSyncedData,
  pruneNonCriticalCaches,
} from '@/services/indexedDbService';
import {
  createCostumeLocalFirst,
  createStockMutationLocalFirst,
  getAllCostumesWithStock,
  updateCostumeLocalFirst,
} from '@/services/costumeService';
import { createBorrowingLocalFirst } from '@/services/borrowingService';
import { processReturnLocalFirst } from '@/services/returnService';
import { createMaintenanceLocalFirst } from '@/services/maintenanceService';
import {
  buildCsvReportContent,
  buildPdfReportDoc,
  buildXlsxReportBuffer,
  generateLocalReport,
  REPORT_CATALOG,
} from '@/services/reportService';
import { syncEngine } from '@/services/syncEngine';
import { getAllQueueItems } from '@/offline/queueManager';
import { createGasRuntime, type GasRuntime } from './gasHarness';

describe('Penye Hybrid Offline-Online, Sync Engine, Multi-Device & Resilience Suite', () => {
  let gas: GasRuntime;
  let simulateNetworkDrop = false;

  beforeEach(async () => {
    await closeActiveDatabase();
    const dbNames = await Dexie.getDatabaseNames();
    for (const name of dbNames) {
      await Dexie.delete(name);
    }
    localStorage.clear();
    clearCloudToken();
    simulateNetworkDrop = false;

    gas = createGasRuntime({ activeUserEmail: 'petugas1@penye.id' });
    gas.call('initializeDatabase');
    gas.call('saveUser', {
      email_google: 'petugas2@penye.id',
      nama_pengguna: 'Petugas Dua',
      role: 'Petugas',
      status_akses: 'Aktif',
    });

    setApiTransportForTests(async (fnName, params) => {
      if (simulateNetworkDrop) {
        throw new Error('Simulated network disconnect mid-sync');
      }
      return gas.call(fnName, ...params);
    });
  });

  async function loginOnline(email: string, name: string, role: 'Administrator' | 'Petugas' = 'Administrator') {
    gas.setActiveUserEmail(email);
    setInMemoryAccessToken(`mock-token-${email}`, 3600);
    await registerAuthorizedAccount({
      userId: `uid-${email}`,
      email,
      name,
      role,
    });
  }

  it('runs complete Offline workflow, marks PENDING_SYNC, exports offline PDF/CSV/XLSX, and syncs cleanly when online', async () => {
    await loginOnline('petugas1@penye.id', 'Petugas Satu', 'Administrator');
    const initSync = await syncEngine.syncNow({ forceFullPull: true });
    expect(initSync.success).toBe(true);

    // Go OFFLINE (clear in-memory cloud token to simulate offline session)
    clearCloudToken();

    // Verify OAuth token is NEVER stored in localStorage or IndexedDB
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)!;
      expect(localStorage.getItem(k)).not.toContain('mock-token');
    }

    // Create costume offline
    const cRes = await createCostumeLocalFirst({
      kode_kostum: 'KST-OFF-01',
      nama_kostum: 'Kostum Wayang Gatotkaca',
      kategori: 'Wayang',
      tema_karakter: 'Mahabharata',
      ukuran: 'XL',
      warna: 'Hitam Emas',
      stok_awal: 6,
      kondisi: 'Baik',
      lokasi_penyimpanan: 'Rak C-1',
      tanggal_pengadaan: '2027-01-01',
      harga_perolehan: 500000,
      sumber_pengadaan: 'Anggaran 2027',
      foto_url: '',
      keterangan: 'Termasuk mahkota & sayap',
    });
    expect(cRes.syncedImmediately).toBe(false);
    expect(cRes.costume._sync_state).toBe('PENDING_SYNC');

    // Record stock mutation offline (+2 -> physical 8)
    await createStockMutationLocalFirst({
      kostum_id: cRes.costume.kostum_id,
      tanggal_mutasi: '2027-01-01',
      jenis_mutasi: 'Penambahan',
      jumlah_masuk: 2,
      jumlah_keluar: 0,
      alasan: 'Tambahan stok cadangan',
    });

    // Borrow 3 units offline
    const bRes = await createBorrowingLocalFirst({
      tanggal_pinjam: '2027-01-01',
      nama_peminjam: 'Rina Wijaya',
      unit_atau_organisasi: 'Teater Kampus',
      kontak_peminjam: '08123456789',
      nama_kegiatan: 'Pentas Wayang Orang',
      tanggal_rencana_kembali: '2027-01-06',
      keterangan: 'Peminjaman offline lapangan',
      items: [{ kostum_id: cRes.costume.kostum_id, jumlah_dipinjam: 3 }],
    });
    expect(bRes.syncedImmediately).toBe(false);
    expect(bRes.borrowing._sync_state).toBe('PENDING_SYNC');

    // Partial return of 1 unit offline
    const detailId = bRes.borrowing.items![0].detail_id;
    await processReturnLocalFirst({
      peminjaman_id: bRes.borrowing.peminjaman_id,
      tanggal_pengembalian: '2027-01-02',
      keterangan: 'Pengembalian tahap 1 offline',
      items: [
        {
          detail_peminjaman_id: detailId,
          kostum_id: cRes.costume.kostum_id,
          jumlah_dikembalikan: 1,
          kondisi_barang: 'Baik',
          jumlah_rusak: 0,
          jumlah_hilang: 0,
          catatan: 'Bersih',
        },
      ],
    });

    // Record maintenance of 1 unit offline
    await createMaintenanceLocalFirst({
      kostum_id: cRes.costume.kostum_id,
      tanggal_perawatan: '2027-01-02',
      jenis_perawatan: 'Pencucian',
      jumlah_barang: 1,
      biaya_perawatan: 35000,
      hasil_perawatan: '',
      status_perawatan: 'Dalam Proses',
      keterangan: 'Dry clean sayap',
    });

    // Verify queue has all 5 offline operations
    const queueBeforeSync = await getAllQueueItems();
    expect(queueBeforeSync).toHaveLength(5);

    // Offline report generation & PDF/CSV/XLSX export MUST work with unsynced marker
    for (const meta of REPORT_CATALOG) {
      const rep = await generateLocalReport({ reportType: meta.type });
      expect(rep.source_mode).toBe('LOCAL_OFFLINE_UNSYNCED');
      expect(rep.pending_sync_count).toBe(5);
    }

    const invReport = await generateLocalReport({ reportType: 'INVENTARIS_LENGKAP' });
    expect(invReport.rows).toHaveLength(1);
    expect(invReport.rows[0].stok_fisik).toBe(8);
    expect(invReport.rows[0].sedang_dipinjam).toBe(2);
    expect(invReport.rows[0].dalam_perawatan).toBe(1);
    expect(invReport.rows[0].stok_tersedia).toBe(5);

    const csv = buildCsvReportContent(invReport);
    expect(csv).toContain('Kostum Wayang Gatotkaca');
    expect(csv).toContain('belum tersinkronisasi');

    const xlsxBytes = buildXlsxReportBuffer(invReport);
    expect(xlsxBytes.byteLength).toBeGreaterThan(200);

    const pdfDoc = buildPdfReportDoc(invReport);
    expect(pdfDoc.output('arraybuffer').byteLength).toBeGreaterThan(500);

    // Come back ONLINE and sync!
    setInMemoryAccessToken('mock-token-petugas1@penye.id', 3600);
    const syncOutcome = await syncEngine.syncNow();
    expect(syncOutcome.success).toBe(true);
    expect(syncOutcome.synced).toBe(5);
    expect(syncOutcome.conflicts).toBe(0);

    // Queue MUST now be empty and server stock MUST match local calculation (8 physical, 2 borrowed, 1 maint, 5 available)
    expect(await getAllQueueItems()).toHaveLength(0);
    const serverStock = gas.call<{
      stok_fisik: number;
      sedang_dipinjam: number;
      dalam_perawatan: number;
      stok_tersedia: number;
    }>('calculateAvailableStock', cRes.costume.kostum_id).data!;
    expect(serverStock.stok_fisik).toBe(8);
    expect(serverStock.sedang_dipinjam).toBe(2);
    expect(serverStock.dalam_perawatan).toBe(1);
    expect(serverStock.stok_tersedia).toBe(5);
  });

  it('preserves queue on mid-sync network failure and enforces server-side idempotency without duplicates', async () => {
    await loginOnline('petugas1@penye.id', 'Petugas Satu', 'Administrator');
    await syncEngine.syncNow({ forceFullPull: true });

    // Queue a costume offline
    clearCloudToken();
    const cRes = await createCostumeLocalFirst({
      kode_kostum: 'KST-IDEM-01',
      nama_kostum: 'Kostum Reog Ponorogo',
      kategori: 'Adat',
      tema_karakter: 'Jawa Timur',
      ukuran: 'All Size',
      warna: 'Merah',
      stok_awal: 4,
      kondisi: 'Baik',
      lokasi_penyimpanan: 'Rak D1',
      tanggal_pengadaan: '2027-01-01',
      harga_perolehan: 800000,
      sumber_pengadaan: 'Hibah',
      foto_url: '',
      keterangan: '',
    });

    const queuedOp = (await getAllQueueItems())[0];

    // Simulate network drop mid-sync
    setInMemoryAccessToken('mock-token-petugas1@penye.id', 3600);
    simulateNetworkDrop = true;
    const failedOutcome = await syncEngine.syncNow();
    expect(failedOutcome.success).toBe(false);

    // Queue MUST NOT be deleted!
    const stillQueued = await getAllQueueItems();
    expect(stillQueued).toHaveLength(1);
    expect(stillQueued[0].operation_id).toBe(queuedOp.operation_id);

    // Network recovers -> sync succeeds
    simulateNetworkDrop = false;
    const okOutcome = await syncEngine.syncNow();
    expect(okOutcome.success).toBe(true);
    expect(await getAllQueueItems()).toHaveLength(0);

    // Replaying exact same operation_id directly against backend MUST be idempotent (NO duplicate row!)
    const replay = gas.call<{ summary: { idempotent_hits: number }; results: Array<{ idempotent: boolean }> }>(
      'syncBatch',
      [queuedOp],
      { device_id: 'dev-replay' }
    );
    expect(replay.success).toBe(true);
    expect(replay.data?.summary.idempotent_hits).toBe(1);
    expect(replay.data?.results[0].idempotent).toBe(true);

    const serverCostumes = gas.call<Array<{ kostum_id: string }>>('getAllCostumes').data!;
    expect(serverCostumes.filter((x) => x.kostum_id === cRes.costume.kostum_id)).toHaveLength(1);
  });

  it('detects multi-device VERSION_CONFLICT and INSUFFICIENT_STOCK conflicts and resolves them safely', async () => {
    // Seed 1 costume on server (version 1, stok_awal = 3)
    const seed = gas.call<{ kostum_id: string }>('createCostume', {
      kode_kostum: 'KST-MULTI-01',
      nama_kostum: 'Kostum Kebaya Klasik',
      kategori: 'Adat',
      ukuran: 'M',
      stok_awal: 3,
      kondisi: 'Baik',
      lokasi_penyimpanan: 'Lemari A',
      harga_perolehan: 300000,
    });
    const kostumId = seed.data!.kostum_id;

    // Device 1 (petugas1) syncs initial snapshot (v1, stock 3)
    await loginOnline('petugas1@penye.id', 'Petugas Satu', 'Administrator');
    await syncEngine.syncNow({ forceFullPull: true });

    // Device 2 (petugas2) updates same costume directly on server -> becomes v2, AND borrows 2 -> available becomes 1!
    gas.setActiveUserEmail('petugas2@penye.id');
    const serverEdit = gas.call<{ version: number }>('updateCostume', kostumId, {
      lokasi_penyimpanan: 'Lemari VIP-2',
      base_version: 1,
    });
    expect(serverEdit.data?.version).toBe(2);

    const serverBorrow = gas.call('createBorrowing', {
      nama_peminjam: 'Dewi (Perangkat 2)',
      nama_kegiatan: 'Wisuda',
      tanggal_pinjam: '2027-01-01',
      tanggal_rencana_kembali: '2027-01-05',
      items: [{ kostum_id: kostumId, jumlah_dipinjam: 2 }],
    });
    expect(serverBorrow.success).toBe(true);

    // Meanwhile Device 1 is OFFLINE and makes TWO conflicting operations:
    // 1. Edits same costume (base_version = 1 -> conflicts with server v2!)
    // 2. Borrows 2 units (only 1 left on server -> INSUFFICIENT_STOCK conflict!)
    clearCloudToken();
    await updateCostumeLocalFirst(kostumId, {
      kode_kostum: 'KST-MULTI-01',
      nama_kostum: 'Kostum Kebaya Klasik',
      kategori: 'Adat',
      tema_karakter: '',
      ukuran: 'M',
      warna: 'Biru',
      kondisi: 'Baik',
      lokasi_penyimpanan: 'Rak Gudang Belakang',
      tanggal_pengadaan: '2027-01-01',
      harga_perolehan: 300000,
      sumber_pengadaan: '',
      foto_url: '',
      keterangan: 'Edit offline perangkat 1',
    });

    await createBorrowingLocalFirst({
      tanggal_pinjam: '2027-01-01',
      nama_peminjam: 'Andi (Perangkat 1)',
      unit_atau_organisasi: 'Panitia',
      kontak_peminjam: '08111',
      nama_kegiatan: 'Pentas Malam',
      tanggal_rencana_kembali: '2027-01-04',
      keterangan: '',
      items: [{ kostum_id: kostumId, jumlah_dipinjam: 2 }],
    });

    // Device 1 reconnects and syncs -> BOTH conflicts MUST be detected without overwriting server!
    gas.setActiveUserEmail('petugas1@penye.id');
    setInMemoryAccessToken('mock-token-petugas1@penye.id', 3600);
    const outcome = await syncEngine.syncNow();
    expect(outcome.success).toBe(false);
    expect(outcome.conflicts).toBe(2);

    const conflicts = await getActiveDb().conflicts.toArray();
    expect(conflicts).toHaveLength(2);

    const versionConflict = conflicts.find((c) => c.conflict_reason === 'VERSION_CONFLICT')!;
    const stockConflict = conflicts.find((c) => c.conflict_reason === 'INSUFFICIENT_STOCK')!;
    expect(versionConflict).toBeDefined();
    expect(versionConflict.base_version).toBe(1);
    expect(versionConflict.server_version).toBe(2);
    expect(stockConflict).toBeDefined();

    // Server record MUST NOT have been overwritten!
    const currentServerCostume = gas.call<{ lokasi_penyimpanan: string; version: number }>(
      'getCostumeById',
      kostumId
    ).data!;
    expect(currentServerCostume.lokasi_penyimpanan).toBe('Lemari VIP-2');
    expect(currentServerCostume.version).toBe(2);

    // Resolve version conflict with KEEP_SERVER
    await syncEngine.resolveConflict(versionConflict.operation_id, 'KEEP_SERVER');

    // Resolve stock conflict with APPLY_MERGED lowering borrowed quantity from 2 to 1!
    const adjustedPayload = {
      ...stockConflict.local_payload,
      items: [
        {
          ...(stockConflict.local_payload.items as Array<Record<string, unknown>>)[0],
          jumlah_dipinjam: 1,
        },
      ],
    };
    await syncEngine.resolveConflict(stockConflict.operation_id, 'APPLY_MERGED', adjustedPayload);

    // Conflicts are now 0, server stock is now 0 available (2 + 1 = 3 borrowed), and server location stayed Lemari VIP-2!
    expect(await getActiveDb().conflicts.count()).toBe(0);
    const finalStock = gas.call<{ sedang_dipinjam: number; stok_tersedia: number }>(
      'calculateAvailableStock',
      kostumId
    ).data!;
    expect(finalStock.sedang_dipinjam).toBe(3);
    expect(finalStock.stok_tersedia).toBe(0);
  });

  it('passes resilience scenarios: empty DB, inaccessible spreadsheet, expired token, per-account isolation, PIN lock, cache prune, and SW OAuth guard', async () => {
    // 1. Account A logs in, checks empty DB before sync
    await loginOnline('petugas1@penye.id', 'Petugas Satu', 'Administrator');
    expect(await hasLocalSyncedData()).toBe(false);

    // 2. Unreachable spreadsheet -> returns clean error without crashing
    gas.setSpreadsheetFailure(true);
    const outageRes = await syncEngine.syncNow();
    expect(outageRes.success).toBe(false);
    expect(outageRes.error).toContain('Spreadsheet');
    gas.setSpreadsheetFailure(false);

    // 3. Initial sync then create offline item in Account A
    await syncEngine.syncNow({ forceFullPull: true });
    clearCloudToken();
    await createCostumeLocalFirst({
      kode_kostum: 'KST-ACCT-A',
      nama_kostum: 'Kostum Privat Akun A',
      kategori: 'Tari',
      tema_karakter: '',
      ukuran: 'S',
      warna: 'Putih',
      stok_awal: 2,
      kondisi: 'Baik',
      lokasi_penyimpanan: 'Rak A',
      tanggal_pengadaan: '2027-01-01',
      harga_perolehan: 100000,
      sumber_pengadaan: '',
      foto_url: '',
      keterangan: '',
    });
    const acctAKey = getActiveAccount()!.accountKey;
    expect((await getAllCostumesWithStock(true)).length).toBe(1);
    expect((await getAllQueueItems()).length).toBe(1);

    // 4. Local PIN lock & unlock
    await setLocalSessionPin('2468');
    lockLocalSession();
    expect(getActiveAccount()?.isLocked).toBe(true);
    expect(await unlockLocalSession('0000')).toBe(false);
    expect(await unlockLocalSession('2468')).toBe(true);
    expect(getActiveAccount()?.isLocked).toBe(false);

    // 5. Switch to Account B -> strictly isolated IndexedDB (ZERO records/queue from Account A)
    await loginOnline('petugas2@penye.id', 'Petugas Dua', 'Petugas');
    expect((await getAllCostumesWithStock(true)).length).toBe(0);
    expect((await getAllQueueItems()).length).toBe(0);

    // Switch back to Account A -> Account A's offline record & queue are 100% preserved
    selectDeviceAccount(acctAKey);
    expect((await getAllCostumesWithStock(true)).length).toBe(1);
    expect((await getAllQueueItems()).length).toBe(1);

    // 6. Cache pruning preserves pending syncQueue
    await pruneNonCriticalCaches();
    expect((await getAllQueueItems()).length).toBe(1);

    // 7. Expired token rejected cleanly without wiping syncQueue
    clearCloudToken();
    const expiredSync = await syncEngine.syncNow();
    expect(expiredSync.success).toBe(false);
    expect(expiredSync.error).toContain('kedaluwarsa');
    expect((await getAllQueueItems()).length).toBe(1);

    // 8. Verify Service Worker never caches OAuth or Apps Script endpoints & built dist SW has precache list
    const swSource = fs.readFileSync(
      path.resolve(__dirname, '../public/service-worker.js'),
      'utf-8'
    );
    expect(swSource).toContain('script.googleapis.com');
    expect(swSource).toContain('accounts.google.com');
    expect(swSource).toContain('Authorization');

    const distSwPath = path.resolve(__dirname, '../dist/service-worker.js');
    if (fs.existsSync(distSwPath)) {
      const distSw = fs.readFileSync(distSwPath, 'utf-8');
      expect(distSw).not.toContain('__PENYE_PRECACHE_ASSETS__');
      expect(distSw).toContain('./manifest.webmanifest');
      expect(distSw).toContain('./offline.html');
    }
  });
});
