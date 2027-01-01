/**
 * Penye - Costume Inventory CRUD & Archive Service
 */

function Costume_getAll(options) {
  const includeArchived = options && options.includeArchived === true;
  const ctx = Stock_buildContext();
  const stockMap = Stock_calculateAllMap(ctx);
  const result = [];

  for (let i = 0; i < ctx.costumes.length; i++) {
    const c = ctx.costumes[i];
    if (!includeArchived && c.status === 'Diarsipkan') continue;
    result.push(Object.assign({}, c, { stock: stockMap[String(c.kostum_id)] }));
  }

  result.sort(function (a, b) {
    return String(b.updated_at || b.created_at).localeCompare(String(a.updated_at || a.created_at));
  });
  return result;
}

function Costume_getById(id) {
  const cleanId = Util_sanitizeId(id);
  if (!cleanId) {
    throw Util_createError('VALIDATION_ERROR', 'ID kostum tidak valid.');
  }
  const ctx = Stock_buildContext();
  let costume = null;
  for (let i = 0; i < ctx.costumes.length; i++) {
    if (String(ctx.costumes[i].kostum_id) === cleanId) {
      costume = ctx.costumes[i];
      break;
    }
  }
  if (!costume) {
    throw Util_createError('NOT_FOUND', 'Data kostum tidak ditemukan.');
  }
  const stock = Stock_calculateForCostume(costume, ctx);
  const mutations = ctx.mutations.filter(function (m) {
    return String(m.kostum_id) === cleanId;
  });
  const maintenances = ctx.maintenances.filter(function (m) {
    return String(m.kostum_id) === cleanId;
  });
  return Object.assign({}, costume, {
    stock: stock,
    recent_mutations: mutations.slice(-20).reverse(),
    recent_maintenances: maintenances.slice(-20).reverse(),
  });
}

function Costume_validatePayload(data, isUpdate) {
  if (!data || typeof data !== 'object') {
    throw Util_createError('VALIDATION_ERROR', 'Payload kostum wajib diisi.');
  }
  const nama = Util_sanitizeString(data.nama_kostum, 180);
  if (!nama) {
    throw Util_createError('VALIDATION_ERROR', 'Nama kostum wajib diisi.');
  }
  const kategori = Util_sanitizeString(data.kategori, 100);
  if (!kategori) {
    throw Util_createError('VALIDATION_ERROR', 'Kategori kostum wajib diisi.');
  }
  const ukuran = Util_sanitizeString(data.ukuran, 50);
  if (!ukuran) {
    throw Util_createError('VALIDATION_ERROR', 'Ukuran kostum wajib diisi.');
  }
  const kondisi = String(data.kondisi || 'Baik').trim();
  if (PENYE_CONFIG.COSTUME_CONDITIONS.indexOf(kondisi) === -1) {
    throw Util_createError('VALIDATION_ERROR', 'Kondisi kostum tidak valid: ' + kondisi);
  }
  const lokasi = Util_sanitizeString(data.lokasi_penyimpanan, 150);
  if (!lokasi) {
    throw Util_createError('VALIDATION_ERROR', 'Lokasi penyimpanan wajib diisi.');
  }

  const hargaPerolehan = Util_toNonNegativeNumber(data.harga_perolehan || 0, 'harga_perolehan');
  const tanggalPengadaan = Util_validateDateIso(
    data.tanggal_pengadaan || Util_todayDateString(),
    'tanggal_pengadaan',
    false
  );
  const fotoUrl = Util_validateUrl(data.foto_url || '');

  const cleaned = {
    kode_kostum: Util_sanitizeString(data.kode_kostum || '', 60),
    nama_kostum: nama,
    kategori: kategori,
    tema_karakter: Util_sanitizeString(data.tema_karakter || '', 150),
    ukuran: ukuran,
    warna: Util_sanitizeString(data.warna || '', 80),
    kondisi: kondisi,
    lokasi_penyimpanan: lokasi,
    tanggal_pengadaan: tanggalPengadaan,
    harga_perolehan: hargaPerolehan,
    sumber_pengadaan: Util_sanitizeString(data.sumber_pengadaan || '', 150),
    foto_url: fotoUrl,
    keterangan: Util_sanitizeString(data.keterangan || '', 1000),
  };

  if (!isUpdate) {
    cleaned.stok_awal = Util_toNonNegativeInt(data.stok_awal !== undefined ? data.stok_awal : 0, 'stok_awal');
  }
  return cleaned;
}

function Costume_createInternal(data, actorEmail, deviceId, modeOperasi) {
  const cleaned = Costume_validatePayload(data, false);
  const existingAll = Db_readSheetRecords(PENYE_CONFIG.SHEETS.KOSTUM);

  let kodeKostum = cleaned.kode_kostum;
  if (!kodeKostum) {
    const existingCodes = existingAll.map(function (c) {
      return c.kode_kostum;
    });
    kodeKostum = Util_generateCode('KST', existingCodes);
  } else {
    const duplicate = existingAll.find(function (c) {
      return String(c.kode_kostum).toLowerCase() === kodeKostum.toLowerCase() && c.status !== 'Diarsipkan';
    });
    if (duplicate) {
      throw Util_createError('DUPLICATE_CODE', 'Kode kostum "' + kodeKostum + '" sudah digunakan.');
    }
  }

  const kostumId = Util_sanitizeId(data.kostum_id) || Util_generateUuid();
  const idCollision = existingAll.find(function (c) {
    return String(c.kostum_id) === kostumId;
  });
  if (idCollision) {
    throw Util_createError('DUPLICATE_ID', 'kostum_id "' + kostumId + '" sudah terdaftar.');
  }

  const now = Util_nowIso();
  const record = {
    kostum_id: kostumId,
    kode_kostum: kodeKostum,
    nama_kostum: cleaned.nama_kostum,
    kategori: cleaned.kategori,
    tema_karakter: cleaned.tema_karakter,
    ukuran: cleaned.ukuran,
    warna: cleaned.warna,
    stok_awal: cleaned.stok_awal,
    kondisi: cleaned.kondisi,
    lokasi_penyimpanan: cleaned.lokasi_penyimpanan,
    tanggal_pengadaan: cleaned.tanggal_pengadaan,
    harga_perolehan: cleaned.harga_perolehan,
    sumber_pengadaan: cleaned.sumber_pengadaan,
    foto_url: cleaned.foto_url,
    keterangan: cleaned.keterangan,
    status: 'Aktif',
    version: 1,
    created_at: now,
    updated_at: now,
    updated_by: actorEmail,
    archived_at: '',
  };

  Db_insertRecord(PENYE_CONFIG.SHEETS.KOSTUM, record);

  Util_appendActivityLog({
    pengguna: actorEmail,
    jenis_aktivitas: 'CREATE_COSTUME',
    modul: 'KOSTUM',
    data_id: record.kostum_id,
    device_id: deviceId || 'web',
    mode_operasi: modeOperasi || 'ONLINE',
    deskripsi: 'Menambahkan kostum "' + record.nama_kostum + '" (' + record.kode_kostum + ') stok awal ' + record.stok_awal,
  });

  const stock = Stock_calculateAvailableStock(record.kostum_id);
  return Object.assign({}, record, { stock: stock });
}

function Costume_create(data, actorEmail, deviceId) {
  return Util_withLock(function () {
    return Costume_createInternal(data, actorEmail, deviceId, 'ONLINE');
  });
}

function Costume_updateInternal(id, data, actorEmail, deviceId, modeOperasi) {
  const cleanId = Util_sanitizeId(id);
  if (!cleanId) {
    throw Util_createError('VALIDATION_ERROR', 'ID kostum tidak valid.');
  }

  const existing = Db_findRecordById(PENYE_CONFIG.SHEETS.KOSTUM, 'kostum_id', cleanId);
  if (!existing) {
    throw Util_createError('NOT_FOUND', 'Data kostum tidak ditemukan.');
  }

  // Optimistic Concurrency Control check
  if (data.base_version !== undefined && data.base_version !== null) {
    const baseVer = Number(data.base_version);
    if (baseVer !== Number(existing.version)) {
      throw Util_createError(
        'VERSION_CONFLICT',
        'Konflik versi pada data kostum. Versi lokal (' + baseVer + ') berbeda dengan versi server (' + existing.version + ').',
        {
          base_version: baseVer,
          server_version: Number(existing.version),
          server_snapshot: existing,
        }
      );
    }
  }

  // Prevent silent direct modification of stok_awal (must use MUTASI_STOK)
  if (data.stok_awal !== undefined && Number(data.stok_awal) !== Number(existing.stok_awal)) {
    throw Util_createError(
      'STOCK_DIRECT_EDIT_FORBIDDEN',
      'Perubahan jumlah stok wajib dicatat melalui modul Mutasi Stok, tidak boleh mengubah stok_awal secara langsung.'
    );
  }

  const mergedInput = Object.assign({}, existing, data);
  const cleaned = Costume_validatePayload(mergedInput, true);

  if (cleaned.kode_kostum && cleaned.kode_kostum.toLowerCase() !== String(existing.kode_kostum).toLowerCase()) {
    const all = Db_readSheetRecords(PENYE_CONFIG.SHEETS.KOSTUM);
    const dup = all.find(function (c) {
      return (
        String(c.kostum_id) !== cleanId &&
        String(c.kode_kostum).toLowerCase() === cleaned.kode_kostum.toLowerCase() &&
        c.status !== 'Diarsipkan'
      );
    });
    if (dup) {
      throw Util_createError('DUPLICATE_CODE', 'Kode kostum "' + cleaned.kode_kostum + '" sudah digunakan.');
    }
  }

  const now = Util_nowIso();
  const updated = Object.assign({}, existing, {
    kode_kostum: cleaned.kode_kostum || existing.kode_kostum,
    nama_kostum: cleaned.nama_kostum,
    kategori: cleaned.kategori,
    tema_karakter: cleaned.tema_karakter,
    ukuran: cleaned.ukuran,
    warna: cleaned.warna,
    kondisi: cleaned.kondisi,
    lokasi_penyimpanan: cleaned.lokasi_penyimpanan,
    tanggal_pengadaan: cleaned.tanggal_pengadaan,
    harga_perolehan: cleaned.harga_perolehan,
    sumber_pengadaan: cleaned.sumber_pengadaan,
    foto_url: cleaned.foto_url,
    keterangan: cleaned.keterangan,
    version: Number(existing.version || 1) + 1,
    updated_at: now,
    updated_by: actorEmail,
  });

  Db_updateRecordById(PENYE_CONFIG.SHEETS.KOSTUM, 'kostum_id', cleanId, updated);

  Util_appendActivityLog({
    pengguna: actorEmail,
    jenis_aktivitas: 'UPDATE_COSTUME',
    modul: 'KOSTUM',
    data_id: cleanId,
    device_id: deviceId || 'web',
    mode_operasi: modeOperasi || 'ONLINE',
    deskripsi: 'Memperbarui data kostum "' + updated.nama_kostum + '" ke versi ' + updated.version,
  });

  const stock = Stock_calculateAvailableStock(cleanId);
  return Object.assign({}, updated, { stock: stock });
}

function Costume_update(id, data, actorEmail, deviceId) {
  return Util_withLock(function () {
    return Costume_updateInternal(id, data, actorEmail, deviceId, 'ONLINE');
  });
}

function Costume_archiveInternal(id, baseVersion, actorEmail, deviceId, modeOperasi) {
  const cleanId = Util_sanitizeId(id);
  if (!cleanId) {
    throw Util_createError('VALIDATION_ERROR', 'ID kostum tidak valid.');
  }

  const existing = Db_findRecordById(PENYE_CONFIG.SHEETS.KOSTUM, 'kostum_id', cleanId);
  if (!existing) {
    throw Util_createError('NOT_FOUND', 'Data kostum tidak ditemukan.');
  }

  if (baseVersion !== undefined && baseVersion !== null && Number(baseVersion) !== Number(existing.version)) {
    throw Util_createError(
      'VERSION_CONFLICT',
      'Konflik versi saat mengarsipkan kostum.',
      {
        base_version: Number(baseVersion),
        server_version: Number(existing.version),
        server_snapshot: existing,
      }
    );
  }

  const stock = Stock_calculateAvailableStock(cleanId);
  if (stock.sedang_dipinjam > 0) {
    throw Util_createError(
      'COSTUME_IN_USE',
      'Kostum tidak dapat diarsipkan karena masih ada ' + stock.sedang_dipinjam + ' unit yang sedang dipinjam.'
    );
  }
  if (stock.dalam_perawatan > 0) {
    throw Util_createError(
      'COSTUME_IN_MAINTENANCE',
      'Kostum tidak dapat diarsipkan karena masih ada ' + stock.dalam_perawatan + ' unit dalam perawatan aktif.'
    );
  }

  const now = Util_nowIso();
  const archived = Object.assign({}, existing, {
    status: 'Diarsipkan',
    archived_at: now,
    updated_at: now,
    updated_by: actorEmail,
    version: Number(existing.version || 1) + 1,
  });

  Db_updateRecordById(PENYE_CONFIG.SHEETS.KOSTUM, 'kostum_id', cleanId, archived);

  Util_appendActivityLog({
    pengguna: actorEmail,
    jenis_aktivitas: 'ARCHIVE_COSTUME',
    modul: 'KOSTUM',
    data_id: cleanId,
    device_id: deviceId || 'web',
    mode_operasi: modeOperasi || 'ONLINE',
    deskripsi: 'Mengarsipkan kostum "' + archived.nama_kostum + '" (' + archived.kode_kostum + ')',
  });

  return archived;
}

function Costume_archive(id, baseVersion, actorEmail, deviceId) {
  return Util_withLock(function () {
    return Costume_archiveInternal(id, baseVersion, actorEmail, deviceId, 'ONLINE');
  });
}
