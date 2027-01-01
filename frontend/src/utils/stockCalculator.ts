import type {
  Borrowing,
  BorrowingDetail,
  BorrowingStatus,
  Costume,
  Maintenance,
  ReturnDetail,
  StockMutation,
  StockSummary,
} from '@/types/models';
import { todayYmd } from './formatters';

export interface StockCalculationData {
  costumes: Costume[];
  mutations: StockMutation[];
  borrowings: Borrowing[];
  borrowingDetails: BorrowingDetail[];
  returnDetails: ReturnDetail[];
  maintenances: Maintenance[];
}

const REPAIR_TYPES = new Set(['Perbaikan', 'Penjahitan', 'Penggantian Aksesori']);

/**
 * Mirrors backend StockService.gs formula identically so offline stock estimates
 * match central Google Spreadsheet stock calculations 1-to-1 once synchronized.
 *
 * stok_fisik    = stok_awal + mutasi_masuk - mutasi_keluar
 * stok_tersedia = max(0, stok_fisik - sedang_dipinjam - dalam_perawatan - rusak_tidak_layak)
 */
export function calculateCostumeStock(
  costume: Costume,
  data: Omit<StockCalculationData, 'costumes'>
): StockSummary {
  const kostumId = costume.kostum_id;
  const stokAwal = Number(costume.stok_awal) || 0;

  let mutasiMasuk = 0;
  let mutasiKeluar = 0;
  let penghapusanRusak = 0;

  for (const m of data.mutations) {
    if (m.kostum_id !== kostumId) continue;
    mutasiMasuk += Number(m.jumlah_masuk) || 0;
    mutasiKeluar += Number(m.jumlah_keluar) || 0;
    if (m.jenis_mutasi === 'Penghapusan inventaris') {
      penghapusanRusak += Number(m.jumlah_keluar) || 0;
    }
  }

  const stokFisik = Math.max(0, stokAwal + mutasiMasuk - mutasiKeluar);

  const activeBorrowings = new Set<string>();
  for (const b of data.borrowings) {
    if (b.status_peminjaman !== 'Dikembalikan' && b.status_peminjaman !== 'Dibatalkan') {
      activeBorrowings.add(b.peminjaman_id);
    }
  }

  let sedangDipinjam = 0;
  for (const det of data.borrowingDetails) {
    if (det.kostum_id !== kostumId) continue;
    if (!activeBorrowings.has(det.peminjaman_id)) continue;
    sedangDipinjam += Math.max(
      0,
      (Number(det.jumlah_dipinjam) || 0) - (Number(det.jumlah_dikembalikan) || 0)
    );
  }

  let dalamPerawatan = 0;
  let dalamPerbaikan = 0;
  let selesaiDiperbaiki = 0;

  for (const mt of data.maintenances) {
    if (mt.kostum_id !== kostumId) continue;
    const qty = Number(mt.jumlah_barang) || 0;
    if (mt.status_perawatan === 'Dijadwalkan' || mt.status_perawatan === 'Dalam Proses') {
      dalamPerawatan += qty;
      if (REPAIR_TYPES.has(mt.jenis_perawatan)) {
        dalamPerbaikan += qty;
      }
    } else if (mt.status_perawatan === 'Selesai') {
      const hasil = String(mt.hasil_perawatan || '').toLowerCase();
      if (REPAIR_TYPES.has(mt.jenis_perawatan) && !hasil.includes('tidak dapat')) {
        selesaiDiperbaiki += qty;
      }
    }
  }

  let totalRusakDilaporkan = 0;
  let totalHilangDilaporkan = 0;
  for (const rd of data.returnDetails) {
    if (rd.kostum_id !== kostumId) continue;
    totalRusakDilaporkan += Number(rd.jumlah_rusak) || 0;
    totalHilangDilaporkan += Number(rd.jumlah_hilang) || 0;
  }

  const sisaNonPinjamNonRawat = Math.max(0, stokFisik - sedangDipinjam - dalamPerawatan);
  let rusakTidakLayak = 0;

  if (costume.kondisi === 'Rusak Berat' || costume.kondisi === 'Tidak Layak Pakai') {
    rusakTidakLayak = sisaNonPinjamNonRawat;
  } else {
    const netRusak = Math.max(
      0,
      totalRusakDilaporkan - selesaiDiperbaiki - penghapusanRusak - dalamPerbaikan
    );
    rusakTidakLayak = Math.min(sisaNonPinjamNonRawat, netRusak);
  }

  const stokTersedia = Math.max(0, stokFisik - sedangDipinjam - dalamPerawatan - rusakTidakLayak);

  return {
    kostum_id: kostumId,
    stok_awal: stokAwal,
    mutasi_masuk: mutasiMasuk,
    mutasi_keluar: mutasiKeluar,
    stok_fisik: stokFisik,
    sedang_dipinjam: sedangDipinjam,
    dalam_perawatan: dalamPerawatan,
    rusak_tidak_layak: rusakTidakLayak,
    total_hilang: totalHilangDilaporkan,
    stok_tersedia: costume.status === 'Diarsipkan' ? 0 : stokTersedia,
  };
}

export function calculateAllStocks(data: StockCalculationData): Record<string, StockSummary> {
  const map: Record<string, StockSummary> = {};
  for (const costume of data.costumes) {
    map[costume.kostum_id] = calculateCostumeStock(costume, data);
  }
  return map;
}

export function computeEffectiveBorrowingStatus(
  borrowing: Borrowing,
  today = todayYmd()
): BorrowingStatus {
  if (
    borrowing.status_peminjaman === 'Dikembalikan' ||
    borrowing.status_peminjaman === 'Dibatalkan'
  ) {
    return borrowing.status_peminjaman;
  }
  if (borrowing.tanggal_rencana_kembali && borrowing.tanggal_rencana_kembali.slice(0, 10) < today) {
    return 'Terlambat';
  }
  return borrowing.status_peminjaman;
}
