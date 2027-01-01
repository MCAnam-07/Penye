/**
 * Penye - Centralized Stock Calculation & Stock Mutation Service
 *
 * Formula:
 *   stok_fisik    = stok_awal + total_mutasi_masuk - total_mutasi_keluar
 *   stok_tersedia = max(0, stok_fisik - sedang_dipinjam - dalam_perawatan - rusak_tidak_layak)
 */

function Stock_buildContext() {
  return {
    costumes: Db_readSheetRecords(PENYE_CONFIG.SHEETS.KOSTUM),
    mutations: Db_readSheetRecords(PENYE_CONFIG.SHEETS.MUTASI_STOK),
    borrowings: Db_readSheetRecords(PENYE_CONFIG.SHEETS.PEMINJAMAN),
    borrowingDetails: Db_readSheetRecords(PENYE_CONFIG.SHEETS.DETAIL_PEMINJAMAN),
    returns: Db_readSheetRecords(PENYE_CONFIG.SHEETS.PENGEMBALIAN),
    returnDetails: Db_readSheetRecords(PENYE_CONFIG.SHEETS.DETAIL_PENGEMBALIAN),
    maintenances: Db_readSheetRecords(PENYE_CONFIG.SHEETS.PERAWATAN),
  };
}

function Stock_calculateForCostume(costume, ctx) {
  const kostumId = String(costume.kostum_id);
  const stokAwal = Number(costume.stok_awal) || 0;

  let mutasiMasuk = 0;
  let mutasiKeluar = 0;
  let penghapusanRusak = 0;

  for (let i = 0; i < ctx.mutations.length; i++) {
    const m = ctx.mutations[i];
    if (String(m.kostum_id) !== kostumId) continue;
    mutasiMasuk += Number(m.jumlah_masuk) || 0;
    mutasiKeluar += Number(m.jumlah_keluar) || 0;
    if (String(m.jenis_mutasi) === 'Penghapusan inventaris') {
      penghapusanRusak += Number(m.jumlah_keluar) || 0;
    }
  }

  const stokFisik = Math.max(0, stokAwal + mutasiMasuk - mutasiKeluar);

  // Active borrowing lookup map
  const activeBorrowingIds = {};
  for (let b = 0; b < ctx.borrowings.length; b++) {
    const br = ctx.borrowings[b];
    if (br.status_peminjaman !== 'Dikembalikan' && br.status_peminjaman !== 'Dibatalkan') {
      activeBorrowingIds[String(br.peminjaman_id)] = true;
    }
  }

  let sedangDipinjam = 0;
  for (let d = 0; d < ctx.borrowingDetails.length; d++) {
    const det = ctx.borrowingDetails[d];
    if (String(det.kostum_id) !== kostumId) continue;
    if (!activeBorrowingIds[String(det.peminjaman_id)]) continue;
    const outstanding = Math.max(0, (Number(det.jumlah_dipinjam) || 0) - (Number(det.jumlah_dikembalikan) || 0));
    sedangDipinjam += outstanding;
  }

  let dalamPerawatan = 0;
  let dalamPerbaikan = 0;
  let selesaiDiperbaiki = 0;

  const repairTypes = {
    Perbaikan: true,
    Penjahitan: true,
    'Penggantian Aksesori': true,
  };

  for (let p = 0; p < ctx.maintenances.length; p++) {
    const mt = ctx.maintenances[p];
    if (String(mt.kostum_id) !== kostumId) continue;
    const qty = Number(mt.jumlah_barang) || 0;
    if (mt.status_perawatan === 'Dijadwalkan' || mt.status_perawatan === 'Dalam Proses') {
      dalamPerawatan += qty;
      if (repairTypes[mt.jenis_perawatan]) {
        dalamPerbaikan += qty;
      }
    } else if (mt.status_perawatan === 'Selesai') {
      const hasil = String(mt.hasil_perawatan || '').toLowerCase();
      if (repairTypes[mt.jenis_perawatan] && hasil.indexOf('tidak dapat') === -1) {
        selesaiDiperbaiki += qty;
      }
    }
  }

  let totalRusakDilaporkan = 0;
  let totalHilangDilaporkan = 0;
  for (let rd = 0; rd < ctx.returnDetails.length; rd++) {
    const rdet = ctx.returnDetails[rd];
    if (String(rdet.kostum_id) !== kostumId) continue;
    totalRusakDilaporkan += Number(rdet.jumlah_rusak) || 0;
    totalHilangDilaporkan += Number(rdet.jumlah_hilang) || 0;
  }

  const sisaNonPinjamNonRawat = Math.max(0, stokFisik - sedangDipinjam - dalamPerawatan);
  let rusakTidakLayak = 0;

  if (costume.kondisi === 'Rusak Berat' || costume.kondisi === 'Tidak Layak Pakai') {
    rusakTidakLayak = sisaNonPinjamNonRawat;
  } else {
    const netRusak = Math.max(0, totalRusakDilaporkan - selesaiDiperbaiki - penghapusanRusak - dalamPerbaikan);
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

function Stock_calculateAvailableStock(kostumId) {
  const id = Util_sanitizeId(kostumId);
  if (!id) {
    throw Util_createError('VALIDATION_ERROR', 'kostum_id tidak valid.');
  }
  const ctx = Stock_buildContext();
  let costume = null;
  for (let i = 0; i < ctx.costumes.length; i++) {
    if (String(ctx.costumes[i].kostum_id) === id) {
      costume = ctx.costumes[i];
      break;
    }
  }
  if (!costume) {
    throw Util_createError('NOT_FOUND', 'Kostum tidak ditemukan.');
  }
  return Stock_calculateForCostume(costume, ctx);
}

function Stock_calculateAllMap(ctx) {
  const context = ctx || Stock_buildContext();
  const map = {};
  for (let i = 0; i < context.costumes.length; i++) {
    const c = context.costumes[i];
    map[String(c.kostum_id)] = Stock_calculateForCostume(c, context);
  }
  return map;
}

function Stock_createMutationInternal(data, actorEmail, deviceId, modeOperasi) {
  if (!data || typeof data !== 'object') {
    throw Util_createError('VALIDATION_ERROR', 'Data mutasi stok wajib diisi.');
  }

  const kostumId = Util_sanitizeId(data.kostum_id);
  if (!kostumId) {
    throw Util_createError('VALIDATION_ERROR', 'kostum_id wajib diisi dengan format valid.');
  }

  const costume = Db_findRecordById(PENYE_CONFIG.SHEETS.KOSTUM, 'kostum_id', kostumId);
  if (!costume) {
    throw Util_createError('NOT_FOUND', 'Data kostum tidak ditemukan.');
  }
  if (costume.status === 'Diarsipkan') {
    throw Util_createError('VALIDATION_ERROR', 'Tidak dapat mencatat mutasi stok untuk kostum yang telah diarsipkan.');
  }

  const jenisMutasi = String(data.jenis_mutasi || '').trim();
  if (PENYE_CONFIG.MUTATION_TYPES.indexOf(jenisMutasi) === -1) {
    throw Util_createError('VALIDATION_ERROR', 'Jenis mutasi stok tidak valid: ' + jenisMutasi);
  }

  const jumlahMasuk = Util_toNonNegativeInt(data.jumlah_masuk || 0, 'jumlah_masuk');
  const jumlahKeluar = Util_toNonNegativeInt(data.jumlah_keluar || 0, 'jumlah_keluar');

  if (jumlahMasuk === 0 && jumlahKeluar === 0) {
    throw Util_createError('VALIDATION_ERROR', 'Jumlah masuk atau jumlah keluar harus lebih dari 0.');
  }
  if (jumlahMasuk > 0 && jumlahKeluar > 0) {
    throw Util_createError('VALIDATION_ERROR', 'Satu mutasi hanya boleh mengisi jumlah masuk ATAU jumlah keluar.');
  }

  const outboundTypes = ['Pengurangan', 'Kehilangan', 'Penghapusan inventaris'];
  const inboundTypes = ['Pengadaan', 'Penambahan'];
  if (outboundTypes.indexOf(jenisMutasi) !== -1 && jumlahKeluar === 0) {
    throw Util_createError('VALIDATION_ERROR', 'Mutasi "' + jenisMutasi + '" wajib mengisi jumlah_keluar > 0.');
  }
  if (inboundTypes.indexOf(jenisMutasi) !== -1 && jumlahMasuk === 0) {
    throw Util_createError('VALIDATION_ERROR', 'Mutasi "' + jenisMutasi + '" wajib mengisi jumlah_masuk > 0.');
  }

  const tanggalMutasi = Util_validateDateIso(data.tanggal_mutasi || Util_todayDateString(), 'tanggal_mutasi', true);
  const alasan = Util_sanitizeString(data.alasan, 500);
  if (!alasan) {
    throw Util_createError('VALIDATION_ERROR', 'Alasan mutasi stok wajib diisi.');
  }

  // Validate stock floor before allowing outbound mutation
  if (jumlahKeluar > 0) {
    const stock = Stock_calculateAvailableStock(kostumId);
    const minPhysicalNeeded = stock.sedang_dipinjam + stock.dalam_perawatan;
    if (stock.stok_fisik - jumlahKeluar < minPhysicalNeeded) {
      throw Util_createError(
        'INSUFFICIENT_STOCK',
        'Pengurangan stok melebihi batas. Stok fisik saat ini ' +
          stock.stok_fisik +
          ', sedang dipinjam ' +
          stock.sedang_dipinjam +
          ', dalam perawatan ' +
          stock.dalam_perawatan +
          '. Maksimal pengurangan: ' +
          Math.max(0, stock.stok_fisik - minPhysicalNeeded) +
          '.',
        { stock: stock, requested_out: jumlahKeluar }
      );
    }
  }

  const mutasiId = Util_sanitizeId(data.mutasi_id) || Util_generateUuid();
  const existingMutasi = Db_findRecordById(PENYE_CONFIG.SHEETS.MUTASI_STOK, 'mutasi_id', mutasiId);
  if (existingMutasi) {
    return existingMutasi;
  }

  const now = Util_nowIso();
  const record = {
    mutasi_id: mutasiId,
    kostum_id: kostumId,
    tanggal_mutasi: tanggalMutasi,
    jenis_mutasi: jenisMutasi,
    jumlah_masuk: jumlahMasuk,
    jumlah_keluar: jumlahKeluar,
    alasan: alasan,
    referensi_transaksi: Util_sanitizeString(data.referensi_transaksi || '', 120),
    petugas: Util_sanitizeString(data.petugas || actorEmail, 150),
    version: 1,
    created_at: now,
  };

  Db_insertRecord(PENYE_CONFIG.SHEETS.MUTASI_STOK, record);

  Util_appendActivityLog({
    pengguna: actorEmail,
    jenis_aktivitas: 'STOCK_MUTATION',
    modul: 'MUTASI_STOK',
    data_id: record.mutasi_id,
    device_id: deviceId || 'web',
    mode_operasi: modeOperasi || 'ONLINE',
    deskripsi:
      jenisMutasi +
      ' kostum ' +
      costume.nama_kostum +
      ' (+' +
      jumlahMasuk +
      ' / -' +
      jumlahKeluar +
      '): ' +
      alasan,
  });

  const updatedStock = Stock_calculateAvailableStock(kostumId);
  return {
    mutasi: record,
    stock: updatedStock,
  };
}

function Stock_createStockMutation(data, actorEmail, deviceId) {
  return Util_withLock(function () {
    return Stock_createMutationInternal(data, actorEmail, deviceId, 'ONLINE');
  });
}

function Stock_getStockHistory(kostumId) {
  const mutations = Db_readSheetRecords(PENYE_CONFIG.SHEETS.MUTASI_STOK);
  let filtered = mutations;
  if (kostumId && String(kostumId).trim() !== '') {
    const cleanId = Util_sanitizeId(kostumId);
    if (!cleanId) {
      throw Util_createError('VALIDATION_ERROR', 'kostum_id tidak valid.');
    }
    filtered = mutations.filter(function (m) {
      return String(m.kostum_id) === cleanId;
    });
  }
  filtered.sort(function (a, b) {
    return String(b.created_at || b.tanggal_mutasi).localeCompare(String(a.created_at || a.tanggal_mutasi));
  });
  return filtered;
}
