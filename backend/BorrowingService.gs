/**
 * Penye - Borrowing Transaction Service
 * Strictly validates available stock across all line items under LockService
 * before writing PEMINJAMAN + DETAIL_PEMINJAMAN atomically.
 */

function Borrowing_createInternal(data, actorEmail, deviceId, modeOperasi) {
  if (!data || typeof data !== 'object') {
    throw Util_createError('VALIDATION_ERROR', 'Data peminjaman wajib diisi.');
  }

  const namaPeminjam = Util_sanitizeString(data.nama_peminjam, 150);
  if (!namaPeminjam) {
    throw Util_createError('VALIDATION_ERROR', 'Nama peminjam wajib diisi.');
  }
  const unitOrg = Util_sanitizeString(data.unit_atau_organisasi || '', 150);
  const kontak = Util_sanitizeString(data.kontak_peminjam || '', 80);
  const namaKegiatan = Util_sanitizeString(data.nama_kegiatan, 200);
  if (!namaKegiatan) {
    throw Util_createError('VALIDATION_ERROR', 'Nama kegiatan wajib diisi.');
  }

  const tanggalPinjam = Util_validateDateIso(
    data.tanggal_pinjam || Util_todayDateString(),
    'tanggal_pinjam',
    true
  );
  const tanggalRencanaKembali = Util_validateDateIso(
    data.tanggal_rencana_kembali,
    'tanggal_rencana_kembali',
    true
  );

  if (tanggalRencanaKembali < tanggalPinjam) {
    throw Util_createError(
      'VALIDATION_ERROR',
      'Tanggal rencana kembali tidak boleh lebih awal dari tanggal peminjaman.'
    );
  }

  const items = Array.isArray(data.items) ? data.items : [];
  if (items.length === 0) {
    throw Util_createError('VALIDATION_ERROR', 'Minimal satu kostum harus dipilih untuk peminjaman.');
  }

  const ctx = Stock_buildContext();
  const costumeMap = {};
  ctx.costumes.forEach(function (c) {
    costumeMap[String(c.kostum_id)] = c;
  });

  // Aggregate requested quantities per costume to prevent split-line overselling
  const aggregatedQty = {};
  const validatedItems = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const kostumId = Util_sanitizeId(item.kostum_id);
    if (!kostumId) {
      throw Util_createError('VALIDATION_ERROR', 'kostum_id pada item #' + (i + 1) + ' tidak valid.');
    }
    const costume = costumeMap[kostumId];
    if (!costume) {
      throw Util_createError('NOT_FOUND', 'Kostum dengan ID "' + kostumId + '" tidak ditemukan.');
    }
    if (costume.status !== 'Aktif') {
      throw Util_createError(
        'COSTUME_ARCHIVED',
        'Kostum "' + costume.nama_kostum + '" tidak aktif / sudah diarsipkan.'
      );
    }

    const qty = Util_toPositiveInt(item.jumlah_dipinjam, 'jumlah_dipinjam');
    aggregatedQty[kostumId] = (aggregatedQty[kostumId] || 0) + qty;

    validatedItems.push({
      detail_id: Util_sanitizeId(item.detail_id) || Util_generateUuid(),
      kostum_id: kostumId,
      nama_kostum: costume.nama_kostum,
      jumlah_dipinjam: qty,
      kondisi_saat_keluar: Util_sanitizeString(item.kondisi_saat_keluar || costume.kondisi || 'Baik', 80),
      catatan: Util_sanitizeString(item.catatan || '', 500),
    });
  }

  // Validate stock sufficiency across ALL costumes BEFORE writing anything
  const shortages = [];
  const requestedIds = Object.keys(aggregatedQty);
  for (let k = 0; k < requestedIds.length; k++) {
    const cid = requestedIds[k];
    const needed = aggregatedQty[cid];
    const stock = Stock_calculateForCostume(costumeMap[cid], ctx);
    if (stock.stok_tersedia < needed) {
      shortages.push({
        kostum_id: cid,
        nama_kostum: costumeMap[cid].nama_kostum,
        requested: needed,
        available: stock.stok_tersedia,
        stock: stock,
      });
    }
  }

  if (shortages.length > 0) {
    const first = shortages[0];
    throw Util_createError(
      'INSUFFICIENT_STOCK',
      'Stok tersedia untuk "' +
        first.nama_kostum +
        '" tidak mencukupi (diminta ' +
        first.requested +
        ', tersedia ' +
        first.available +
        ').',
      { shortages: shortages }
    );
  }

  const peminjamanId = Util_sanitizeId(data.peminjaman_id) || Util_generateUuid();
  const existingBorrowing = ctx.borrowings.find(function (b) {
    return String(b.peminjaman_id) === peminjamanId;
  });
  if (existingBorrowing) {
    throw Util_createError('DUPLICATE_ID', 'Transaksi peminjaman "' + peminjamanId + '" sudah ada.');
  }

  const existingCodes = ctx.borrowings.map(function (b) {
    return b.kode_transaksi;
  });
  const kodeTransaksi = Util_sanitizeString(data.kode_transaksi || '', 60) || Util_generateCode('PJM', existingCodes);

  const now = Util_nowIso();
  const borrowingRecord = {
    peminjaman_id: peminjamanId,
    kode_transaksi: kodeTransaksi,
    tanggal_pinjam: tanggalPinjam,
    nama_peminjam: namaPeminjam,
    unit_atau_organisasi: unitOrg,
    kontak_peminjam: kontak,
    nama_kegiatan: namaKegiatan,
    tanggal_rencana_kembali: tanggalRencanaKembali,
    status_peminjaman: 'Dipinjam',
    keterangan: Util_sanitizeString(data.keterangan || '', 1000),
    version: 1,
    created_at: now,
    updated_at: now,
    updated_by: actorEmail,
  };

  const detailRecords = validatedItems.map(function (vi) {
    return {
      detail_id: vi.detail_id,
      peminjaman_id: peminjamanId,
      kostum_id: vi.kostum_id,
      nama_kostum: vi.nama_kostum,
      jumlah_dipinjam: vi.jumlah_dipinjam,
      jumlah_dikembalikan: 0,
      kondisi_saat_keluar: vi.kondisi_saat_keluar,
      status_pengembalian: 'Dipinjam',
      catatan: vi.catatan,
    };
  });

  // Snapshot before multi-sheet write for rollback protection
  const snapshot = Db_createSnapshot([
    PENYE_CONFIG.SHEETS.PEMINJAMAN,
    PENYE_CONFIG.SHEETS.DETAIL_PEMINJAMAN,
  ]);
  try {
    Db_insertRecord(PENYE_CONFIG.SHEETS.PEMINJAMAN, borrowingRecord);
    Db_insertRecords(PENYE_CONFIG.SHEETS.DETAIL_PEMINJAMAN, detailRecords);
  } catch (writeErr) {
    Db_restoreSnapshot(snapshot);
    throw writeErr;
  }

  const totalUnits = detailRecords.reduce(function (sum, d) {
    return sum + d.jumlah_dipinjam;
  }, 0);

  Util_appendActivityLog({
    pengguna: actorEmail,
    jenis_aktivitas: 'CREATE_BORROWING',
    modul: 'PEMINJAMAN',
    data_id: peminjamanId,
    device_id: deviceId || 'web',
    mode_operasi: modeOperasi || 'ONLINE',
    deskripsi:
      'Peminjaman ' +
      kodeTransaksi +
      ' oleh ' +
      namaPeminjam +
      ' (' +
      totalUnits +
      ' unit kostum untuk ' +
      namaKegiatan +
      ')',
  });

  return Object.assign({}, borrowingRecord, { items: detailRecords });
}

function Borrowing_create(data, actorEmail, deviceId) {
  return Util_withLock(function () {
    return Borrowing_createInternal(data, actorEmail, deviceId, 'ONLINE');
  });
}

function Borrowing_computeEffectiveStatus(borrowing, todayStr) {
  if (
    borrowing.status_peminjaman === 'Dikembalikan' ||
    borrowing.status_peminjaman === 'Dibatalkan'
  ) {
    return borrowing.status_peminjaman;
  }
  const today = todayStr || Util_todayDateString();
  if (borrowing.tanggal_rencana_kembali && String(borrowing.tanggal_rencana_kembali).slice(0, 10) < today) {
    return 'Terlambat';
  }
  return borrowing.status_peminjaman;
}

function Borrowing_getList(filters) {
  const f = filters || {};
  const borrowings = Db_readSheetRecords(PENYE_CONFIG.SHEETS.PEMINJAMAN);
  const details = Db_readSheetRecords(PENYE_CONFIG.SHEETS.DETAIL_PEMINJAMAN);
  const today = Util_todayDateString();

  const detailsByBorrowing = {};
  for (let d = 0; d < details.length; d++) {
    const pid = String(details[d].peminjaman_id);
    if (!detailsByBorrowing[pid]) detailsByBorrowing[pid] = [];
    detailsByBorrowing[pid].push(details[d]);
  }

  let list = borrowings.map(function (b) {
    const effectiveStatus = Borrowing_computeEffectiveStatus(b, today);
    const items = detailsByBorrowing[String(b.peminjaman_id)] || [];
    const totalPinjam = items.reduce(function (s, it) {
      return s + (Number(it.jumlah_dipinjam) || 0);
    }, 0);
    const totalKembali = items.reduce(function (s, it) {
      return s + (Number(it.jumlah_dikembalikan) || 0);
    }, 0);

    return Object.assign({}, b, {
      effective_status: effectiveStatus,
      is_overdue: effectiveStatus === 'Terlambat',
      total_dipinjam: totalPinjam,
      total_dikembalikan: totalKembali,
      items: items,
    });
  });

  if (f.status) {
    list = list.filter(function (b) {
      return b.effective_status === f.status || b.status_peminjaman === f.status;
    });
  }
  if (f.peminjam) {
    const q = String(f.peminjam).toLowerCase();
    list = list.filter(function (b) {
      return (
        String(b.nama_peminjam).toLowerCase().indexOf(q) !== -1 ||
        String(b.unit_atau_organisasi).toLowerCase().indexOf(q) !== -1
      );
    });
  }
  if (f.startDate) {
    list = list.filter(function (b) {
      return String(b.tanggal_pinjam).slice(0, 10) >= String(f.startDate).slice(0, 10);
    });
  }
  if (f.endDate) {
    list = list.filter(function (b) {
      return String(b.tanggal_pinjam).slice(0, 10) <= String(f.endDate).slice(0, 10);
    });
  }

  list.sort(function (a, b) {
    return String(b.created_at || b.tanggal_pinjam).localeCompare(String(a.created_at || a.tanggal_pinjam));
  });
  return list;
}

function Borrowing_getById(id) {
  const cleanId = Util_sanitizeId(id);
  if (!cleanId) {
    throw Util_createError('VALIDATION_ERROR', 'ID peminjaman tidak valid.');
  }
  const borrowing = Db_findRecordById(PENYE_CONFIG.SHEETS.PEMINJAMAN, 'peminjaman_id', cleanId);
  if (!borrowing) {
    throw Util_createError('NOT_FOUND', 'Data peminjaman tidak ditemukan.');
  }
  const items = Db_readSheetRecords(PENYE_CONFIG.SHEETS.DETAIL_PEMINJAMAN).filter(function (d) {
    return String(d.peminjaman_id) === cleanId;
  });
  const returns = Return_getHistory(cleanId);
  const effectiveStatus = Borrowing_computeEffectiveStatus(borrowing, Util_todayDateString());

  return Object.assign({}, borrowing, {
    effective_status: effectiveStatus,
    is_overdue: effectiveStatus === 'Terlambat',
    items: items,
    returns: returns,
  });
}
