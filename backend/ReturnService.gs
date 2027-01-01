/**
 * Penye - Costume Return Processing Service
 * Supports partial & full returns, damage recording, automatic loss stock mutation,
 * optimistic version check on PEMINJAMAN, and atomic rollback.
 */

function Return_processInternal(data, actorEmail, deviceId, modeOperasi) {
  if (!data || typeof data !== 'object') {
    throw Util_createError('VALIDATION_ERROR', 'Data pengembalian wajib diisi.');
  }

  const peminjamanId = Util_sanitizeId(data.peminjaman_id);
  if (!peminjamanId) {
    throw Util_createError('VALIDATION_ERROR', 'peminjaman_id wajib diisi dengan format valid.');
  }

  const borrowing = Db_findRecordById(PENYE_CONFIG.SHEETS.PEMINJAMAN, 'peminjaman_id', peminjamanId);
  if (!borrowing) {
    throw Util_createError('NOT_FOUND', 'Transaksi peminjaman tidak ditemukan.');
  }

  if (borrowing.status_peminjaman === 'Dikembalikan') {
    throw Util_createError('ALREADY_RETURNED', 'Transaksi peminjaman ini sudah dikembalikan sepenuhnya.');
  }
  if (borrowing.status_peminjaman === 'Dibatalkan') {
    throw Util_createError('BORROWING_CANCELLED', 'Transaksi peminjaman yang dibatalkan tidak dapat diproses pengembaliannya.');
  }

  if (data.base_version !== undefined && data.base_version !== null) {
    if (Number(data.base_version) !== Number(borrowing.version)) {
      throw Util_createError(
        'VERSION_CONFLICT',
        'Konflik versi pada transaksi peminjaman saat memproses pengembalian.',
        {
          base_version: Number(data.base_version),
          server_version: Number(borrowing.version),
          server_snapshot: borrowing,
        }
      );
    }
  }

  const tanggalPengembalian = Util_validateDateIso(
    data.tanggal_pengembalian || Util_todayDateString(),
    'tanggal_pengembalian',
    true
  );

  const items = Array.isArray(data.items) ? data.items : [];
  if (items.length === 0) {
    throw Util_createError('VALIDATION_ERROR', 'Minimal satu item kostum harus diisi pada pengembalian.');
  }

  const allBorrowDetails = Db_readSheetRecords(PENYE_CONFIG.SHEETS.DETAIL_PEMINJAMAN).filter(function (d) {
    return String(d.peminjaman_id) === peminjamanId;
  });
  const detailMap = {};
  allBorrowDetails.forEach(function (d) {
    detailMap[String(d.detail_id)] = Object.assign({}, d);
  });

  const pengembalianId = Util_sanitizeId(data.pengembalian_id) || Util_generateUuid();
  const existingReturn = Db_findRecordById(PENYE_CONFIG.SHEETS.PENGEMBALIAN, 'pengembalian_id', pengembalianId);
  if (existingReturn) {
    throw Util_createError('DUPLICATE_ID', 'Transaksi pengembalian "' + pengembalianId + '" sudah diproses.');
  }

  const existingCodes = Db_readSheetRecords(PENYE_CONFIG.SHEETS.PENGEMBALIAN).map(function (r) {
    return r.kode_pengembalian;
  });
  const kodePengembalian =
    Util_sanitizeString(data.kode_pengembalian || '', 60) || Util_generateCode('KMB', existingCodes);

  const returnDetailsToInsert = [];
  const lossMutationsToInsert = [];
  const modifiedDetailIds = {};
  let totalResolvedThisEvent = 0;

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const detailId = Util_sanitizeId(it.detail_peminjaman_id);
    const borrowDetail = detailMap[detailId];
    if (!borrowDetail) {
      throw Util_createError(
        'NOT_FOUND',
        'Detail peminjaman "' + String(it.detail_peminjaman_id || '') + '" tidak ditemukan.'
      );
    }

    const jumlahDikembalikan = Util_toNonNegativeInt(it.jumlah_dikembalikan || 0, 'jumlah_dikembalikan');
    const jumlahRusak = Util_toNonNegativeInt(it.jumlah_rusak || 0, 'jumlah_rusak');
    const jumlahHilang = Util_toNonNegativeInt(it.jumlah_hilang || 0, 'jumlah_hilang');

    if (jumlahDikembalikan === 0 && jumlahHilang === 0) {
      continue;
    }

    if (jumlahRusak > jumlahDikembalikan) {
      throw Util_createError(
        'VALIDATION_ERROR',
        'Jumlah rusak (' + jumlahRusak + ') tidak boleh melebihi jumlah barang yang dikembalikan secara fisik (' + jumlahDikembalikan + ').'
      );
    }

    const remaining = Number(borrowDetail.jumlah_dipinjam) - Number(borrowDetail.jumlah_dikembalikan);
    const resolvedQty = jumlahDikembalikan + jumlahHilang;
    if (resolvedQty > remaining) {
      throw Util_createError(
        'RETURN_EXCEEDS_BORROWED',
        'Total pengembalian + hilang (' +
          resolvedQty +
          ') untuk "' +
          borrowDetail.nama_kostum +
          '" melebihi sisa yang belum dikembalikan (' +
          remaining +
          ').',
        { detail_id: detailId, remaining: remaining, attempted: resolvedQty }
      );
    }

    totalResolvedThisEvent += resolvedQty;

    // Update detail state in memory first
    borrowDetail.jumlah_dikembalikan = Number(borrowDetail.jumlah_dikembalikan) + resolvedQty;
    borrowDetail.status_pengembalian =
      borrowDetail.jumlah_dikembalikan >= Number(borrowDetail.jumlah_dipinjam)
        ? 'Dikembalikan'
        : 'Sebagian';
    modifiedDetailIds[detailId] = borrowDetail;

    const kondisiBarang = Util_sanitizeString(
      it.kondisi_barang || (jumlahRusak > 0 ? 'Rusak Ringan' : 'Baik'),
      80
    );

    returnDetailsToInsert.push({
      detail_pengembalian_id: Util_sanitizeId(it.detail_pengembalian_id) || Util_generateUuid(),
      pengembalian_id: pengembalianId,
      detail_peminjaman_id: detailId,
      kostum_id: borrowDetail.kostum_id,
      jumlah_dikembalikan: jumlahDikembalikan,
      kondisi_barang: kondisiBarang,
      jumlah_rusak: jumlahRusak,
      jumlah_hilang: jumlahHilang,
      catatan: Util_sanitizeString(it.catatan || '', 500),
    });

    if (jumlahHilang > 0) {
      lossMutationsToInsert.push({
        mutasi_id: Util_generateUuid(),
        kostum_id: borrowDetail.kostum_id,
        tanggal_mutasi: tanggalPengembalian,
        jenis_mutasi: 'Kehilangan',
        jumlah_masuk: 0,
        jumlah_keluar: jumlahHilang,
        alasan:
          'Kehilangan pada pengembalian ' +
          kodePengembalian +
          ' (ref peminjaman ' +
          borrowing.kode_transaksi +
          ')' +
          (it.catatan ? ': ' + Util_sanitizeString(it.catatan, 200) : ''),
        referensi_transaksi: pengembalianId,
        petugas: Util_sanitizeString(data.petugas || actorEmail, 150),
        version: 1,
        created_at: Util_nowIso(),
      });
    }
  }

  if (totalResolvedThisEvent === 0 || returnDetailsToInsert.length === 0) {
    throw Util_createError('VALIDATION_ERROR', 'Minimal satu item harus memiliki jumlah kembali atau hilang > 0.');
  }

  // Determine resulting borrowing status across all items
  let allReturned = true;
  for (let d = 0; d < allBorrowDetails.length; d++) {
    const det = detailMap[String(allBorrowDetails[d].detail_id)];
    if (Number(det.jumlah_dikembalikan) < Number(det.jumlah_dipinjam)) {
      allReturned = false;
      break;
    }
  }

  const now = Util_nowIso();
  const returnRecord = {
    pengembalian_id: pengembalianId,
    kode_pengembalian: kodePengembalian,
    peminjaman_id: peminjamanId,
    tanggal_pengembalian: tanggalPengembalian,
    petugas: Util_sanitizeString(data.petugas || actorEmail, 150),
    keterangan: Util_sanitizeString(data.keterangan || '', 1000),
    version: 1,
    created_at: now,
  };

  const updatedBorrowing = Object.assign({}, borrowing, {
    status_peminjaman: allReturned ? 'Dikembalikan' : 'Sebagian Dikembalikan',
    version: Number(borrowing.version || 1) + 1,
    updated_at: now,
    updated_by: actorEmail,
  });

  // Snapshot all affected sheets for atomic rollback on failure
  const snapshot = Db_createSnapshot([
    PENYE_CONFIG.SHEETS.PENGEMBALIAN,
    PENYE_CONFIG.SHEETS.DETAIL_PENGEMBALIAN,
    PENYE_CONFIG.SHEETS.DETAIL_PEMINJAMAN,
    PENYE_CONFIG.SHEETS.PEMINJAMAN,
    PENYE_CONFIG.SHEETS.MUTASI_STOK,
  ]);

  try {
    Db_insertRecord(PENYE_CONFIG.SHEETS.PENGEMBALIAN, returnRecord);
    Db_insertRecords(PENYE_CONFIG.SHEETS.DETAIL_PENGEMBALIAN, returnDetailsToInsert);

    const modKeys = Object.keys(modifiedDetailIds);
    for (let m = 0; m < modKeys.length; m++) {
      Db_updateRecordById(
        PENYE_CONFIG.SHEETS.DETAIL_PEMINJAMAN,
        'detail_id',
        modKeys[m],
        modifiedDetailIds[modKeys[m]]
      );
    }

    Db_updateRecordById(
      PENYE_CONFIG.SHEETS.PEMINJAMAN,
      'peminjaman_id',
      peminjamanId,
      updatedBorrowing
    );

    if (lossMutationsToInsert.length > 0) {
      Db_insertRecords(PENYE_CONFIG.SHEETS.MUTASI_STOK, lossMutationsToInsert);
    }
  } catch (writeErr) {
    Db_restoreSnapshot(snapshot);
    throw writeErr;
  }

  Util_appendActivityLog({
    pengguna: actorEmail,
    jenis_aktivitas: 'PROCESS_RETURN',
    modul: 'PENGEMBALIAN',
    data_id: pengembalianId,
    device_id: deviceId || 'web',
    mode_operasi: modeOperasi || 'ONLINE',
    deskripsi:
      'Pengembalian ' +
      kodePengembalian +
      ' untuk ' +
      borrowing.kode_transaksi +
      ' -> status ' +
      updatedBorrowing.status_peminjaman,
  });

  return {
    pengembalian: Object.assign({}, returnRecord, { items: returnDetailsToInsert }),
    peminjaman: updatedBorrowing,
    loss_mutations: lossMutationsToInsert,
  };
}

function Return_process(data, actorEmail, deviceId) {
  return Util_withLock(function () {
    return Return_processInternal(data, actorEmail, deviceId, 'ONLINE');
  });
}

function Return_getHistory(peminjamanId) {
  const returns = Db_readSheetRecords(PENYE_CONFIG.SHEETS.PENGEMBALIAN);
  const details = Db_readSheetRecords(PENYE_CONFIG.SHEETS.DETAIL_PENGEMBALIAN);

  const detailMap = {};
  for (let i = 0; i < details.length; i++) {
    const rid = String(details[i].pengembalian_id);
    if (!detailMap[rid]) detailMap[rid] = [];
    detailMap[rid].push(details[i]);
  }

  let list = returns.map(function (r) {
    return Object.assign({}, r, {
      items: detailMap[String(r.pengembalian_id)] || [],
    });
  });

  if (peminjamanId && String(peminjamanId).trim() !== '') {
    const cleanId = Util_sanitizeId(peminjamanId);
    if (!cleanId) {
      throw Util_createError('VALIDATION_ERROR', 'peminjaman_id tidak valid.');
    }
    list = list.filter(function (r) {
      return String(r.peminjaman_id) === cleanId;
    });
  }

  list.sort(function (a, b) {
    return String(b.created_at || b.tanggal_pengembalian).localeCompare(
      String(a.created_at || a.tanggal_pengembalian)
    );
  });
  return list;
}
