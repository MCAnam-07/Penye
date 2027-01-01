import { describe, expect, it } from 'vitest';
import { createGasRuntime } from './gasHarness';

describe('Penye Google Apps Script Backend (Real .gs Execution)', () => {
  it('initializes all 11 sheets idempotently without losing existing rows', () => {
    const gas = createGasRuntime({ activeUserEmail: 'admin@sanggar.id' });

    const init1 = gas.call<{
      created_sheets: string[];
      verified_sheets: string[];
      bootstrapped_admin: string;
    }>('initializeDatabase');

    expect(init1.success).toBe(true);
    expect(init1.data?.created_sheets).toHaveLength(11);
    expect(init1.data?.bootstrapped_admin).toBe('admin@sanggar.id');

    const validation = gas.call<{ valid: boolean; missing_sheets: string[] }>('validateDatabase');
    expect(validation.success).toBe(true);
    expect(validation.data?.valid).toBe(true);
    expect(validation.data?.missing_sheets).toEqual([]);

    // Insert a costume then re-run initializeDatabase -> MUST NOT delete data
    const created = gas.call<{ kostum_id: string }>('createCostume', {
      nama_kostum: 'Kostum Tari Piring',
      kategori: 'Tari Tradisional',
      ukuran: 'M',
      stok_awal: 5,
      kondisi: 'Baik',
      lokasi_penyimpanan: 'Rak A1',
      harga_perolehan: 350000,
    });
    expect(created.success).toBe(true);

    const init2 = gas.call<{ created_sheets: string[]; verified_sheets: string[] }>('initializeDatabase');
    expect(init2.success).toBe(true);
    expect(init2.data?.created_sheets).toHaveLength(0);
    expect(init2.data?.verified_sheets).toHaveLength(11);

    const list = gas.call<Array<{ kostum_id: string }>>('getAllCostumes');
    expect(list.success).toBe(true);
    expect(list.data).toHaveLength(1);
    expect(list.data?.[0].kostum_id).toBe(created.data?.kostum_id);
  });

  it('enforces OAuth identity via Session.getActiveUser() and RBAC permissions', () => {
    const gas = createGasRuntime({ activeUserEmail: 'admin@sanggar.id' });
    gas.call('initializeDatabase');

    // Add a Viewer user
    const savedViewer = gas.call('saveUser', {
      email_google: 'viewer@sanggar.id',
      nama_pengguna: 'Pengawas Laporan',
      role: 'Viewer',
      status_akses: 'Aktif',
    });
    expect(savedViewer.success).toBe(true);

    // Unauthenticated (empty email) MUST be rejected even if payload spoofs admin email
    gas.setActiveUserEmail('');
    const unauth = gas.call('createCostume', {
      email_google: 'admin@sanggar.id',
      nama_kostum: 'Spoof',
      kategori: 'Tari',
      ukuran: 'L',
      stok_awal: 1,
      lokasi_penyimpanan: 'Rak 1',
    });
    expect(unauth.success).toBe(false);
    expect(unauth.error?.code).toBe('UNAUTHENTICATED');

    // Unregistered user MUST be rejected
    gas.setActiveUserEmail('stranger@external.com');
    const stranger = gas.call('getAllCostumes');
    expect(stranger.success).toBe(false);
    expect(stranger.error?.code).toBe('FORBIDDEN_USER_NOT_REGISTERED');

    // Viewer can read & generate reports, but CANNOT mutate data or push syncBatch
    gas.setActiveUserEmail('viewer@sanggar.id');
    expect(gas.call('getAllCostumes').success).toBe(true);
    expect(gas.call('generateReport', { reportType: 'INVENTARIS_LENGKAP' }).success).toBe(true);

    const viewerWrite = gas.call('createCostume', {
      nama_kostum: 'Unauthorized',
      kategori: 'Tari',
      ukuran: 'M',
      stok_awal: 2,
      lokasi_penyimpanan: 'Rak 1',
    });
    expect(viewerWrite.success).toBe(false);
    expect(viewerWrite.error?.code).toBe('FORBIDDEN_INSUFFICIENT_ROLE');

    const viewerSync = gas.call('syncBatch', [], { device_id: 'dev-1' });
    expect(viewerSync.success).toBe(false);
    expect(viewerSync.error?.code).toBe('FORBIDDEN_INSUFFICIENT_ROLE');
  });

  it('maintains exact centralized stock math across mutations, borrowing, partial/full returns, damage, loss, and repair', () => {
    const gas = createGasRuntime({ activeUserEmail: 'admin@sanggar.id' });
    gas.call('initializeDatabase');

    // 1. Create costume with stok_awal = 10
    const created = gas.call<{ kostum_id: string; version: number; stock: { stok_fisik: number; stok_tersedia: number } }>(
      'createCostume',
      {
        kode_kostum: 'KST-001',
        nama_kostum: 'Kostum Tari Saman',
        kategori: 'Tari',
        ukuran: 'L',
        stok_awal: 10,
        kondisi: 'Baik',
        lokasi_penyimpanan: 'Lemari B2',
        harga_perolehan: 250000,
      }
    );
    expect(created.success).toBe(true);
    const kostumId = created.data!.kostum_id;

    // Direct stok_awal edit MUST be forbidden
    const illegalEdit = gas.call('updateCostume', kostumId, {
      stok_awal: 50,
      base_version: 1,
    });
    expect(illegalEdit.success).toBe(false);
    expect(illegalEdit.error?.code).toBe('STOCK_DIRECT_EDIT_FORBIDDEN');

    // 2. Stock mutation +2 (stok_fisik = 12)
    const mutIn = gas.call<{ stock: { stok_fisik: number; stok_tersedia: number } }>(
      'createStockMutation',
      {
        kostum_id: kostumId,
        jenis_mutasi: 'Penambahan',
        jumlah_masuk: 2,
        jumlah_keluar: 0,
        alasan: 'Pembelian tambahan 2 set',
      }
    );
    expect(mutIn.success).toBe(true);
    expect(mutIn.data?.stock.stok_fisik).toBe(12);
    expect(mutIn.data?.stock.stok_tersedia).toBe(12);

    // 3. Borrow 5 units -> available becomes 7
    const borrow = gas.call<{ peminjaman_id: string; items: Array<{ detail_id: string }> }>(
      'createBorrowing',
      {
        nama_peminjam: 'Budi Santoso',
        unit_atau_organisasi: 'Sanggar Pelita',
        nama_kegiatan: 'Festival Budaya',
        tanggal_pinjam: '2027-01-01',
        tanggal_rencana_kembali: '2027-01-05',
        items: [{ kostum_id: kostumId, jumlah_dipinjam: 5 }],
      }
    );
    expect(borrow.success).toBe(true);
    const peminjamanId = borrow.data!.peminjaman_id;
    const detailId = borrow.data!.items[0].detail_id;

    let st = gas.call<{ stok_fisik: number; sedang_dipinjam: number; stok_tersedia: number }>(
      'calculateAvailableStock',
      kostumId
    ).data!;
    expect(st.stok_fisik).toBe(12);
    expect(st.sedang_dipinjam).toBe(5);
    expect(st.stok_tersedia).toBe(7);

    // Over-borrowing 8 units when only 7 available MUST be rejected
    const overBorrow = gas.call('createBorrowing', {
      nama_peminjam: 'Siti',
      nama_kegiatan: 'Pentas',
      tanggal_pinjam: '2027-01-01',
      tanggal_rencana_kembali: '2027-01-04',
      items: [{ kostum_id: kostumId, jumlah_dipinjam: 8 }],
    });
    expect(overBorrow.success).toBe(false);
    expect(overBorrow.error?.code).toBe('INSUFFICIENT_STOCK');

    // Archiving while borrowed MUST be blocked
    const archBlocked = gas.call('archiveCostume', kostumId, 1, 'dev-1');
    expect(archBlocked.success).toBe(false);
    expect(archBlocked.error?.code).toBe('COSTUME_IN_USE');

    // 4. Partial return: 2 good back -> remaining borrowed = 3, available = 9
    const ret1 = gas.call<{ peminjaman: { status_peminjaman: string; version: number } }>(
      'processReturn',
      {
        peminjaman_id: peminjamanId,
        tanggal_pengembalian: '2027-01-03',
        items: [
          {
            detail_peminjaman_id: detailId,
            jumlah_dikembalikan: 2,
            jumlah_rusak: 0,
            jumlah_hilang: 0,
            kondisi_barang: 'Baik',
          },
        ],
      }
    );
    expect(ret1.success).toBe(true);
    expect(ret1.data?.peminjaman.status_peminjaman).toBe('Sebagian Dikembalikan');

    st = gas.call<typeof st>('calculateAvailableStock', kostumId).data!;
    expect(st.sedang_dipinjam).toBe(3);
    expect(st.stok_tersedia).toBe(9);

    // 5. Final return of remaining 3: 2 physically back (1 good + 1 damaged), 1 lost!
    // Expect: physical drops 12 -> 11, borrowed = 0, damaged = 1, available = 10!
    const ret2 = gas.call<{ peminjaman: { status_peminjaman: string }; loss_mutations: unknown[] }>(
      'processReturn',
      {
        peminjaman_id: peminjamanId,
        tanggal_pengembalian: '2027-01-04',
        items: [
          {
            detail_peminjaman_id: detailId,
            jumlah_dikembalikan: 2,
            jumlah_rusak: 1,
            jumlah_hilang: 1,
            kondisi_barang: 'Rusak Ringan',
            catatan: '1 sobek di lengan, 1 hilang di lokasi',
          },
        ],
      }
    );
    expect(ret2.success).toBe(true);
    expect(ret2.data?.peminjaman.status_peminjaman).toBe('Dikembalikan');
    expect(ret2.data?.loss_mutations).toHaveLength(1);

    const stAfterLoss = gas.call<{
      stok_fisik: number;
      sedang_dipinjam: number;
      dalam_perawatan: number;
      rusak_tidak_layak: number;
      stok_tersedia: number;
    }>('calculateAvailableStock', kostumId).data!;

    expect(stAfterLoss.stok_fisik).toBe(11);
    expect(stAfterLoss.sedang_dipinjam).toBe(0);
    expect(stAfterLoss.rusak_tidak_layak).toBe(1);
    expect(stAfterLoss.stok_tersedia).toBe(10);

    // 6. Send the 1 damaged unit to repair (no double counting!)
    const mt = gas.call<{ perawatan_id: string }>('createMaintenance', {
      kostum_id: kostumId,
      jenis_perawatan: 'Perbaikan',
      jumlah_barang: 1,
      biaya_perawatan: 45000,
      status_perawatan: 'Dalam Proses',
      keterangan: 'Jahit ulang lengan',
    });
    expect(mt.success).toBe(true);

    const stDuringRepair = gas.call<typeof stAfterLoss>('calculateAvailableStock', kostumId).data!;
    expect(stDuringRepair.dalam_perawatan).toBe(1);
    expect(stDuringRepair.rusak_tidak_layak).toBe(0);
    expect(stDuringRepair.stok_tersedia).toBe(10); // Still 10, NOT 9!

    // 7. Complete repair -> restored to available stock (11!)
    const mtDone = gas.call('updateMaintenance', mt.data!.perawatan_id, {
      status_perawatan: 'Selesai',
      hasil_perawatan: 'Baik / Layak Pakai',
      base_version: 1,
    });
    expect(mtDone.success).toBe(true);

    const stAfterRepair = gas.call<typeof stAfterLoss>('calculateAvailableStock', kostumId).data!;
    expect(stAfterRepair.dalam_perawatan).toBe(0);
    expect(stAfterRepair.rusak_tidak_layak).toBe(0);
    expect(stAfterRepair.stok_tersedia).toBe(11);

    // 8. Verify Dashboard and ALL 12 Report Types return valid data
    const dash = gas.call<{ metrics: { total_unit_kostum: number; stok_tersedia: number } }>(
      'getDashboardData'
    );
    expect(dash.success).toBe(true);
    expect(dash.data?.metrics.total_unit_kostum).toBe(11);
    expect(dash.data?.metrics.stok_tersedia).toBe(11);

    const all12 = [
      'INVENTARIS_LENGKAP',
      'STOK_TERSEDIA',
      'STOK_DIPINJAM',
      'PENGADAAN',
      'MUTASI_STOK',
      'PEMINJAMAN',
      'PENGEMBALIAN',
      'KETERLAMBATAN',
      'KONDISI_KOSTUM',
      'KERUSAKAN_KEHILANGAN',
      'PERAWATAN',
      'BIAYA_PERAWATAN',
    ];
    for (const reportType of all12) {
      const r = gas.call<{ report_type: string; columns: unknown[] }>('generateReport', {
        reportType,
      });
      expect(r.success).toBe(true);
      expect(r.data?.report_type).toBe(reportType);
      expect(r.data?.columns.length).toBeGreaterThan(0);
    }
  });
});
