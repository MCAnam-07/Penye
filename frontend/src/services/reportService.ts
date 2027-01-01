import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import type {
  ReportColumn,
  ReportFilter,
  ReportResult,
  ReportType,
} from '@/types/models';
import {
  formatDateId,
  formatDateTimeId,
  formatNumberId,
  formatRupiah,
} from '@/utils/formatters';
import { calculateAllStocks, computeEffectiveBorrowingStatus } from '@/utils/stockCalculator';
import { getQueueCounts } from '@/offline/queueManager';
import { getActiveDb, getStoredApplicationSettings } from './indexedDbService';

export const REPORT_CATALOG: Array<{
  type: ReportType;
  label: string;
  group: 'Inventaris' | 'Transaksi' | 'Pemeliharaan';
  description: string;
}> = [
  {
    type: 'INVENTARIS_LENGKAP',
    label: 'Laporan Seluruh Inventaris',
    group: 'Inventaris',
    description: 'Rekap lengkap seluruh kostum aktif, rincian stok, dan valuasi aset.',
  },
  {
    type: 'STOK_TERSEDIA',
    label: 'Laporan Stok Tersedia',
    group: 'Inventaris',
    description: 'Daftar kostum yang siap dipinjam berdasarkan stok tersedia aktual.',
  },
  {
    type: 'STOK_DIPINJAM',
    label: 'Laporan Stok Dipinjam',
    group: 'Transaksi',
    description: 'Daftar transaksi aktif beserta jumlah unit yang masih berada di peminjam.',
  },
  {
    type: 'PENGADAAN',
    label: 'Laporan Pengadaan',
    group: 'Inventaris',
    description: 'Riwayat pengadaan kostum beserta sumber dan total nilai perolehan.',
  },
  {
    type: 'MUTASI_STOK',
    label: 'Laporan Mutasi Stok',
    group: 'Inventaris',
    description: 'Catatan penambahan, pengurangan, kehilangan, dan penyesuaian stok.',
  },
  {
    type: 'PEMINJAMAN',
    label: 'Laporan Peminjaman',
    group: 'Transaksi',
    description: 'Daftar seluruh transaksi peminjaman sesuai periode dan status.',
  },
  {
    type: 'PENGEMBALIAN',
    label: 'Laporan Pengembalian',
    group: 'Transaksi',
    description: 'Riwayat pengembalian kostum sebagian maupun penuh beserta pemeriksaan kondisi.',
  },
  {
    type: 'KETERLAMBATAN',
    label: 'Laporan Keterlambatan',
    group: 'Transaksi',
    description: 'Transaksi peminjaman yang melewati tanggal rencana pengembalian.',
  },
  {
    type: 'KONDISI_KOSTUM',
    label: 'Laporan Kondisi Kostum',
    group: 'Inventaris',
    description: 'Distribusi kondisi fisik kostum di seluruh kategori dan lokasi penyimpanan.',
  },
  {
    type: 'KERUSAKAN_KEHILANGAN',
    label: 'Laporan Kerusakan & Kehilangan',
    group: 'Pemeliharaan',
    description: 'Rincian insiden kostum rusak dan hilang yang tercatat pada pengembalian.',
  },
  {
    type: 'PERAWATAN',
    label: 'Laporan Perawatan',
    group: 'Pemeliharaan',
    description: 'Daftar pencucian, penjahitan, perbaikan, dan pemeliharaan berkala.',
  },
  {
    type: 'BIAYA_PERAWATAN',
    label: 'Laporan Biaya Perawatan',
    group: 'Pemeliharaan',
    description: 'Rekapitulasi keuangan biaya perawatan dan perbaikan kostum per periode.',
  },
];

/**
 * Generates any of the 12 reports completely locally from IndexedDB so reporting works
 * identically online and offline, always stamping whether data contains unsynced local changes.
 */
export async function generateLocalReport(filter: ReportFilter): Promise<ReportResult> {
  const db = getActiveDb();
  const [
    costumes,
    mutations,
    borrowings,
    borrowingDetails,
    returns,
    returnDetails,
    maintenances,
    settings,
    queueCounts,
  ] = await Promise.all([
    db.costumes.toArray(),
    db.stockMutations.toArray(),
    db.borrowings.toArray(),
    db.borrowingDetails.toArray(),
    db.returns.toArray(),
    db.returnDetails.toArray(),
    db.maintenances.toArray(),
    getStoredApplicationSettings(),
    getQueueCounts(),
  ]);

  const stockMap = calculateAllStocks({
    costumes,
    mutations,
    borrowings,
    borrowingDetails,
    returnDetails,
    maintenances,
  });

  const costumeMap = new Map(costumes.map((c) => [c.kostum_id, c]));
  const borrowingMap = new Map(borrowings.map((b) => [b.peminjaman_id, b]));
  const returnMap = new Map(returns.map((r) => [r.pengembalian_id, r]));

  const inPeriod = (dateStr: string | undefined): boolean => {
    const d = String(dateStr || '').slice(0, 10);
    if (filter.startDate && d < filter.startDate.slice(0, 10)) return false;
    if (filter.endDate && d > filter.endDate.slice(0, 10)) return false;
    return true;
  };

  let title = REPORT_CATALOG.find((c) => c.type === filter.reportType)?.label || 'Laporan Penye';
  let columns: ReportColumn[] = [];
  let rows: Array<Record<string, string | number>> = [];
  let summary: Record<string, number | string> = {};

  const type = filter.reportType;

  if (type === 'INVENTARIS_LENGKAP' || type === 'STOK_TERSEDIA' || type === 'KONDISI_KOSTUM') {
    columns = [
      { key: 'kode_kostum', label: 'Kode', format: 'text' },
      { key: 'nama_kostum', label: 'Nama Kostum', format: 'text' },
      { key: 'kategori', label: 'Kategori', format: 'text' },
      { key: 'ukuran', label: 'Ukuran', format: 'text' },
      { key: 'kondisi', label: 'Kondisi', format: 'text' },
      { key: 'lokasi_penyimpanan', label: 'Lokasi', format: 'text' },
      { key: 'stok_fisik', label: 'Fisik', format: 'number' },
      { key: 'sedang_dipinjam', label: 'Dipinjam', format: 'number' },
      { key: 'dalam_perawatan', label: 'Perawatan', format: 'number' },
      { key: 'rusak_tidak_layak', label: 'Rusak', format: 'number' },
      { key: 'stok_tersedia', label: 'Tersedia', format: 'number' },
      { key: 'nilai_aset', label: 'Nilai Aset', format: 'currency' },
    ];

    let totalFisik = 0;
    let totalTersedia = 0;
    let totalNilai = 0;

    rows = costumes
      .filter((c) => {
        if (c.status === 'Diarsipkan' && filter.status !== 'Diarsipkan') return false;
        if (filter.kategori && c.kategori !== filter.kategori) return false;
        if (filter.kostumId && c.kostum_id !== filter.kostumId) return false;
        if (filter.status && c.status !== filter.status && c.kondisi !== filter.status) return false;
        if (type === 'STOK_TERSEDIA' && (stockMap[c.kostum_id]?.stok_tersedia || 0) <= 0) {
          return false;
        }
        return true;
      })
      .map((c) => {
        const st = stockMap[c.kostum_id];
        const nilai = st.stok_fisik * (Number(c.harga_perolehan) || 0);
        totalFisik += st.stok_fisik;
        totalTersedia += st.stok_tersedia;
        totalNilai += nilai;
        return {
          kode_kostum: c.kode_kostum,
          nama_kostum: c.nama_kostum,
          kategori: c.kategori,
          ukuran: c.ukuran,
          kondisi: c.kondisi,
          lokasi_penyimpanan: c.lokasi_penyimpanan,
          stok_fisik: st.stok_fisik,
          sedang_dipinjam: st.sedang_dipinjam,
          dalam_perawatan: st.dalam_perawatan,
          rusak_tidak_layak: st.rusak_tidak_layak,
          stok_tersedia: st.stok_tersedia,
          nilai_aset: nilai,
        };
      });

    summary = {
      'Total Jenis Kostum': rows.length,
      'Total Unit Fisik': totalFisik,
      'Total Stok Tersedia': totalTersedia,
      'Total Nilai Inventaris': formatRupiah(totalNilai),
    };
  } else if (type === 'PENGADAAN') {
    columns = [
      { key: 'tanggal_pengadaan', label: 'Tanggal Pengadaan', format: 'date' },
      { key: 'kode_kostum', label: 'Kode', format: 'text' },
      { key: 'nama_kostum', label: 'Nama Kostum', format: 'text' },
      { key: 'kategori', label: 'Kategori', format: 'text' },
      { key: 'sumber_pengadaan', label: 'Sumber Pengadaan', format: 'text' },
      { key: 'stok_awal', label: 'Jumlah Awal', format: 'number' },
      { key: 'harga_perolehan', label: 'Harga Satuan', format: 'currency' },
      { key: 'total_biaya', label: 'Total Pengadaan', format: 'currency' },
    ];

    let totalUnits = 0;
    let totalCost = 0;

    rows = costumes
      .filter((c) => {
        if (filter.kategori && c.kategori !== filter.kategori) return false;
        if (filter.kostumId && c.kostum_id !== filter.kostumId) return false;
        return inPeriod(c.tanggal_pengadaan);
      })
      .map((c) => {
        const total = c.stok_awal * (Number(c.harga_perolehan) || 0);
        totalUnits += c.stok_awal;
        totalCost += total;
        return {
          tanggal_pengadaan: c.tanggal_pengadaan,
          kode_kostum: c.kode_kostum,
          nama_kostum: c.nama_kostum,
          kategori: c.kategori,
          sumber_pengadaan: c.sumber_pengadaan || '-',
          stok_awal: c.stok_awal,
          harga_perolehan: Number(c.harga_perolehan) || 0,
          total_biaya: total,
        };
      });

    summary = {
      'Total Catatan Pengadaan': rows.length,
      'Total Unit Pengadaan': totalUnits,
      'Total Nilai Pengadaan': formatRupiah(totalCost),
    };
  } else if (type === 'MUTASI_STOK') {
    columns = [
      { key: 'tanggal_mutasi', label: 'Tanggal', format: 'date' },
      { key: 'kode_kostum', label: 'Kode', format: 'text' },
      { key: 'nama_kostum', label: 'Nama Kostum', format: 'text' },
      { key: 'jenis_mutasi', label: 'Jenis Mutasi', format: 'text' },
      { key: 'jumlah_masuk', label: 'Masuk', format: 'number' },
      { key: 'jumlah_keluar', label: 'Keluar', format: 'number' },
      { key: 'alasan', label: 'Alasan', format: 'text' },
      { key: 'petugas', label: 'Petugas', format: 'text' },
    ];

    let totalIn = 0;
    let totalOut = 0;
    rows = mutations
      .filter((m) => {
        const c = costumeMap.get(m.kostum_id);
        if (filter.kategori && c?.kategori !== filter.kategori) return false;
        if (filter.kostumId && m.kostum_id !== filter.kostumId) return false;
        if (filter.status && m.jenis_mutasi !== filter.status) return false;
        return inPeriod(m.tanggal_mutasi);
      })
      .map((m) => {
        const c = costumeMap.get(m.kostum_id);
        totalIn += m.jumlah_masuk;
        totalOut += m.jumlah_keluar;
        return {
          tanggal_mutasi: m.tanggal_mutasi,
          kode_kostum: c?.kode_kostum || '-',
          nama_kostum: c?.nama_kostum || m.kostum_id,
          jenis_mutasi: m.jenis_mutasi,
          jumlah_masuk: m.jumlah_masuk,
          jumlah_keluar: m.jumlah_keluar,
          alasan: m.alasan,
          petugas: m.petugas,
        };
      });

    summary = {
      'Total Transaksi Mutasi': rows.length,
      'Total Stok Masuk': totalIn,
      'Total Stok Keluar': totalOut,
    };
  } else if (type === 'STOK_DIPINJAM' || type === 'PEMINJAMAN' || type === 'KETERLAMBATAN') {
    columns = [
      { key: 'kode_transaksi', label: 'Kode Transaksi', format: 'text' },
      { key: 'tanggal_pinjam', label: 'Tanggal Pinjam', format: 'date' },
      { key: 'tanggal_rencana_kembali', label: 'Rencana Kembali', format: 'date' },
      { key: 'nama_peminjam', label: 'Peminjam', format: 'text' },
      { key: 'unit_atau_organisasi', label: 'Organisasi/Unit', format: 'text' },
      { key: 'nama_kegiatan', label: 'Kegiatan', format: 'text' },
      { key: 'total_dipinjam', label: 'Dipinjam', format: 'number' },
      { key: 'total_dikembalikan', label: 'Dikembalikan', format: 'number' },
      { key: 'sisa_dipinjam', label: 'Sisa', format: 'number' },
      { key: 'effective_status', label: 'Status', format: 'text' },
    ];

    const detailsByBorrow = new Map<string, typeof borrowingDetails>();
    for (const det of borrowingDetails) {
      const arr = detailsByBorrow.get(det.peminjaman_id) || [];
      arr.push(det);
      detailsByBorrow.set(det.peminjaman_id, arr);
    }

    let totalOut = 0;
    let totalRem = 0;

    rows = borrowings
      .filter((b) => {
        if (!inPeriod(b.tanggal_pinjam)) return false;
        if (filter.peminjam) {
          const q = filter.peminjam.toLowerCase();
          if (
            !b.nama_peminjam.toLowerCase().includes(q) &&
            !b.unit_atau_organisasi.toLowerCase().includes(q)
          ) {
            return false;
          }
        }
        const items = detailsByBorrow.get(b.peminjaman_id) || [];
        if (filter.kostumId && !items.some((i) => i.kostum_id === filter.kostumId)) {
          return false;
        }
        if (filter.kategori) {
          const hasCat = items.some((i) => costumeMap.get(i.kostum_id)?.kategori === filter.kategori);
          if (!hasCat) return false;
        }
        const eff = computeEffectiveBorrowingStatus(b);
        if (type === 'KETERLAMBATAN') return eff === 'Terlambat';
        if (type === 'STOK_DIPINJAM') {
          const pinjam = items.reduce((s, i) => s + i.jumlah_dipinjam, 0);
          const kembali = items.reduce((s, i) => s + i.jumlah_dikembalikan, 0);
          return pinjam > kembali && b.status_peminjaman !== 'Dibatalkan';
        }
        if (filter.status && eff !== filter.status && b.status_peminjaman !== filter.status) {
          return false;
        }
        return true;
      })
      .map((b) => {
        const items = detailsByBorrow.get(b.peminjaman_id) || [];
        const pinjam = items.reduce((s, i) => s + i.jumlah_dipinjam, 0);
        const kembali = items.reduce((s, i) => s + i.jumlah_dikembalikan, 0);
        const sisa = Math.max(0, pinjam - kembali);
        totalOut += pinjam;
        totalRem += sisa;
        return {
          kode_transaksi: b.kode_transaksi,
          tanggal_pinjam: b.tanggal_pinjam,
          tanggal_rencana_kembali: b.tanggal_rencana_kembali,
          nama_peminjam: b.nama_peminjam,
          unit_atau_organisasi: b.unit_atau_organisasi || '-',
          nama_kegiatan: b.nama_kegiatan,
          total_dipinjam: pinjam,
          total_dikembalikan: kembali,
          sisa_dipinjam: sisa,
          effective_status: computeEffectiveBorrowingStatus(b),
        };
      });

    summary = {
      'Total Transaksi': rows.length,
      'Total Unit Dipinjam': totalOut,
      'Unit Belum Kembali': totalRem,
    };
  } else if (type === 'PENGEMBALIAN' || type === 'KERUSAKAN_KEHILANGAN') {
    columns = [
      { key: 'tanggal_pengembalian', label: 'Tanggal Kembali', format: 'date' },
      { key: 'kode_pengembalian', label: 'Kode Kembali', format: 'text' },
      { key: 'kode_transaksi', label: 'Kode Pinjam', format: 'text' },
      { key: 'nama_peminjam', label: 'Peminjam', format: 'text' },
      { key: 'nama_kostum', label: 'Kostum', format: 'text' },
      { key: 'jumlah_dikembalikan', label: 'Kembali Fisik', format: 'number' },
      { key: 'jumlah_rusak', label: 'Rusak', format: 'number' },
      { key: 'jumlah_hilang', label: 'Hilang', format: 'number' },
      { key: 'kondisi_barang', label: 'Kondisi', format: 'text' },
      { key: 'catatan', label: 'Catatan', format: 'text' },
    ];

    let totalReturned = 0;
    let totalDamaged = 0;
    let totalLost = 0;

    rows = returnDetails
      .filter((rd) => {
        const ret = returnMap.get(rd.pengembalian_id);
        if (!ret || !inPeriod(ret.tanggal_pengembalian)) return false;
        const br = borrowingMap.get(ret.peminjaman_id);
        const c = costumeMap.get(rd.kostum_id);
        if (filter.kategori && c?.kategori !== filter.kategori) return false;
        if (filter.kostumId && rd.kostum_id !== filter.kostumId) return false;
        if (
          filter.peminjam &&
          (!br || !br.nama_peminjam.toLowerCase().includes(filter.peminjam.toLowerCase()))
        ) {
          return false;
        }
        if (type === 'KERUSAKAN_KEHILANGAN') {
          return rd.jumlah_rusak > 0 || rd.jumlah_hilang > 0;
        }
        return true;
      })
      .map((rd) => {
        const ret = returnMap.get(rd.pengembalian_id)!;
        const br = borrowingMap.get(ret.peminjaman_id);
        const c = costumeMap.get(rd.kostum_id);
        totalReturned += rd.jumlah_dikembalikan;
        totalDamaged += rd.jumlah_rusak;
        totalLost += rd.jumlah_hilang;
        return {
          tanggal_pengembalian: ret.tanggal_pengembalian,
          kode_pengembalian: ret.kode_pengembalian,
          kode_transaksi: br?.kode_transaksi || '-',
          nama_peminjam: br?.nama_peminjam || '-',
          nama_kostum: c?.nama_kostum || rd.kostum_id,
          jumlah_dikembalikan: rd.jumlah_dikembalikan,
          jumlah_rusak: rd.jumlah_rusak,
          jumlah_hilang: rd.jumlah_hilang,
          kondisi_barang: rd.kondisi_barang,
          catatan: rd.catatan || '-',
        };
      });

    summary = {
      'Total Catatan': rows.length,
      'Total Kembali Fisik': totalReturned,
      'Total Rusak': totalDamaged,
      'Total Hilang': totalLost,
    };
  } else if (type === 'PERAWATAN' || type === 'BIAYA_PERAWATAN') {
    columns = [
      { key: 'tanggal_perawatan', label: 'Tanggal', format: 'date' },
      { key: 'kode_kostum', label: 'Kode Kostum', format: 'text' },
      { key: 'nama_kostum', label: 'Nama Kostum', format: 'text' },
      { key: 'jenis_perawatan', label: 'Jenis Perawatan', format: 'text' },
      { key: 'jumlah_barang', label: 'Jumlah', format: 'number' },
      { key: 'biaya_perawatan', label: 'Biaya', format: 'currency' },
      { key: 'status_perawatan', label: 'Status', format: 'text' },
      { key: 'hasil_perawatan', label: 'Hasil', format: 'text' },
      { key: 'petugas', label: 'Petugas', format: 'text' },
    ];

    let totalUnits = 0;
    let totalBiaya = 0;

    rows = maintenances
      .filter((m) => {
        const c = costumeMap.get(m.kostum_id);
        if (filter.kategori && c?.kategori !== filter.kategori) return false;
        if (filter.kostumId && m.kostum_id !== filter.kostumId) return false;
        if (filter.status && m.status_perawatan !== filter.status) return false;
        return inPeriod(m.tanggal_perawatan);
      })
      .map((m) => {
        const c = costumeMap.get(m.kostum_id);
        totalUnits += m.jumlah_barang;
        totalBiaya += m.biaya_perawatan;
        return {
          tanggal_perawatan: m.tanggal_perawatan,
          kode_kostum: c?.kode_kostum || '-',
          nama_kostum: c?.nama_kostum || m.kostum_id,
          jenis_perawatan: m.jenis_perawatan,
          jumlah_barang: m.jumlah_barang,
          biaya_perawatan: m.biaya_perawatan,
          status_perawatan: m.status_perawatan,
          hasil_perawatan: m.hasil_perawatan || '-',
          petugas: m.petugas,
        };
      });

    summary = {
      'Total Pekerjaan': rows.length,
      'Total Unit Dirawat': totalUnits,
      'Total Biaya Perawatan': formatRupiah(totalBiaya),
    };
  }

  const pendingTotal = queueCounts.total;
  const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
  const sourceMode =
    pendingTotal > 0 || isOffline ? 'LOCAL_OFFLINE_UNSYNCED' : 'SERVER_SYNCED';

  return {
    report_type: type,
    title,
    institution_name: settings.nama_instansi || 'Unit Pengelola Inventaris Kostum',
    app_name: settings.nama_aplikasi || 'Penye',
    generated_at: new Date().toISOString(),
    source_mode: sourceMode,
    pending_sync_count: pendingTotal,
    filters: filter,
    columns,
    rows,
    summary,
  };
}

export function formatCellForDisplay(
  value: string | number | undefined,
  format?: ReportColumn['format']
): string {
  if (value === null || value === undefined || value === '') return '-';
  if (format === 'currency') return formatRupiah(value);
  if (format === 'date') return formatDateId(String(value), true);
  if (format === 'number') return formatNumberId(value);
  return String(value);
}

/**
 * Builds CSV content (UTF-8 BOM) cleanly offline with institution header & unsynced data notice.
 */
export function buildCsvReportContent(report: ReportResult): string {
  const escapeCsv = (val: string | number): string => {
    const str = String(val ?? '');
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const lines: string[] = [];
  lines.push(escapeCsv(`${report.app_name} - ${report.title}`));
  lines.push(escapeCsv(`Instansi: ${report.institution_name}`));
  lines.push(escapeCsv(`Waktu Pembuatan: ${formatDateTimeId(report.generated_at)}`));
  if (report.source_mode === 'LOCAL_OFFLINE_UNSYNCED') {
    lines.push(
      escapeCsv(
        `CATATAN: Laporan ini dibuat dari data lokal perangkat (${report.pending_sync_count} perubahan belum tersinkronisasi ke Google Spreadsheet).`
      )
    );
  }
  lines.push('');
  lines.push(report.columns.map((c) => escapeCsv(c.label)).join(','));

  for (const row of report.rows) {
    lines.push(
      report.columns
        .map((c) => escapeCsv(formatCellForDisplay(row[c.key], c.format)))
        .join(',')
    );
  }

  lines.push('');
  lines.push('RINGKASAN');
  for (const [k, v] of Object.entries(report.summary)) {
    lines.push(`${escapeCsv(k)},${escapeCsv(v)}`);
  }

  return '\uFEFF' + lines.join('\r\n');
}

export function exportReportToCsv(report: ReportResult): Blob {
  const csv = buildCsvReportContent(report);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  triggerBrowserDownload(blob, makeReportFilename(report, 'csv'));
  return blob;
}

/**
 * Builds Excel-compatible XLSX workbook completely offline via SheetJS.
 */
export function buildXlsxReportBuffer(report: ReportResult): Uint8Array {
  const wb = XLSX.utils.book_new();
  const sheetRows: Array<Array<string | number>> = [
    [`${report.app_name} — ${report.title}`],
    [`Instansi: ${report.institution_name}`],
    [`Waktu Pembuatan: ${formatDateTimeId(report.generated_at)}`],
  ];

  if (report.source_mode === 'LOCAL_OFFLINE_UNSYNCED') {
    sheetRows.push([
      `PENANDA DATA LOKAL: Laporan menggunakan cache perangkat (${report.pending_sync_count} transaksi menunggu sinkronisasi ke Google Spreadsheet).`,
    ]);
  }

  sheetRows.push([]);
  sheetRows.push(report.columns.map((c) => c.label));

  for (const row of report.rows) {
    sheetRows.push(
      report.columns.map((col) => {
        const raw = row[col.key];
        if (col.format === 'currency' || col.format === 'number') {
          return Number(raw || 0);
        }
        if (col.format === 'date') {
          return formatDateId(String(raw || ''), true);
        }
        return String(raw ?? '-');
      })
    );
  }

  sheetRows.push([]);
  sheetRows.push(['RINGKASAN LAPORAN']);
  for (const [k, v] of Object.entries(report.summary)) {
    sheetRows.push([k, v]);
  }

  const ws = XLSX.utils.aoa_to_sheet(sheetRows);
  XLSX.utils.book_append_sheet(wb, ws, 'Laporan');
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  return new Uint8Array(out);
}

export function exportReportToXlsx(report: ReportResult): Blob {
  const bytes = buildXlsxReportBuffer(report);
  const blob = new Blob([bytes.buffer as ArrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  triggerBrowserDownload(blob, makeReportFilename(report, 'xlsx'));
  return blob;
}

/**
 * Builds styled Indonesian PDF report completely offline via jsPDF + jspdf-autotable.
 */
export function buildPdfReportDoc(report: ReportResult): jsPDF {
  const doc = new jsPDF({
    orientation: report.columns.length > 7 ? 'landscape' : 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  // Navy official header strip
  const pageWidth = doc.internal.pageSize.getWidth();
  doc.setFillColor(15, 33, 55);
  doc.rect(0, 0, pageWidth, 26, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.text(`${report.app_name} — ${report.title}`, 14, 11);
  doc.setFontSize(9.5);
  doc.text(report.institution_name, 14, 17);
  doc.setFontSize(8.5);
  doc.text(`Dibuat pada: ${formatDateTimeId(report.generated_at)}`, 14, 22);

  let startY = 32;

  if (report.source_mode === 'LOCAL_OFFLINE_UNSYNCED') {
    doc.setFillColor(254, 243, 199);
    doc.setDrawColor(217, 119, 6);
    doc.roundedRect(14, startY, pageWidth - 28, 10, 1.5, 1.5, 'FD');
    doc.setTextColor(146, 64, 14);
    doc.setFontSize(8.5);
    doc.text(
      `PERHATIAN: Laporan dibuat dari data lokal perangkat yang belum sepenuhnya tersinkronisasi (${report.pending_sync_count} antrean pending).`,
      17,
      startY + 6.2
    );
    startY += 14;
  }

  // Summary block
  doc.setTextColor(15, 33, 55);
  doc.setFontSize(9);
  const summaryParts = Object.entries(report.summary).map(([k, v]) => `${k}: ${v}`);
  doc.text(summaryParts.join('   |   '), 14, startY);
  startY += 6;

  autoTable(doc, {
    startY,
    head: [report.columns.map((c) => c.label)],
    body: report.rows.map((r) =>
      report.columns.map((c) => formatCellForDisplay(r[c.key], c.format))
    ),
    styles: {
      fontSize: 8,
      cellPadding: 2.2,
      textColor: [30, 41, 59],
    },
    headStyles: {
      fillColor: [15, 33, 55],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    margin: { left: 14, right: 14 },
  });

  return doc;
}

export function exportReportToPdf(report: ReportResult): Blob {
  const doc = buildPdfReportDoc(report);
  const blob = doc.output('blob');
  triggerBrowserDownload(blob, makeReportFilename(report, 'pdf'));
  return blob;
}

function makeReportFilename(report: ReportResult, ext: string): string {
  const slug = report.report_type.toLowerCase();
  const datePart = report.generated_at.slice(0, 10);
  const suffix = report.source_mode === 'LOCAL_OFFLINE_UNSYNCED' ? '_lokal' : '';
  return `penye_${slug}_${datePart}${suffix}.${ext}`;
}

function triggerBrowserDownload(blob: Blob, filename: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
    return;
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
