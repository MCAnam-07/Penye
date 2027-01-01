/**
 * Penye - Dashboard Analytics, Settings, Activity Logs & 12-Report Engine
 */

function Settings_getApplicationSettings() {
  const rows = Db_readSheetRecords(PENYE_CONFIG.SHEETS.PENGATURAN);
  const map = {};
  rows.forEach(function (r) {
    map[String(r.parameter)] = {
      parameter: String(r.parameter),
      nilai: String(r.nilai || ''),
      deskripsi: String(r.deskripsi || ''),
    };
  });
  return {
    nama_aplikasi: (map.nama_aplikasi && map.nama_aplikasi.nilai) || PENYE_CONFIG.APP_NAME,
    nama_instansi: (map.nama_instansi && map.nama_instansi.nilai) || 'Unit Pengelola Inventaris Kostum',
    logo_url: (map.logo_url && map.logo_url.nilai) || '',
    timezone: (map.timezone && map.timezone.nilai) || PENYE_CONFIG.DEFAULT_TIMEZONE,
    versi_aplikasi: (map.versi_aplikasi && map.versi_aplikasi.nilai) || PENYE_CONFIG.APP_VERSION,
    konfigurasi_sinkronisasi: (map.konfigurasi_sinkronisasi && map.konfigurasi_sinkronisasi.nilai) || '{}',
    spreadsheet_configured: Boolean(
      PropertiesService.getScriptProperties().getProperty(PENYE_CONFIG.PROP_SPREADSHEET_ID)
    ),
  };
}

function Settings_saveApplicationSettings(data, actorEmail, deviceId) {
  if (!data || typeof data !== 'object') {
    throw Util_createError('VALIDATION_ERROR', 'Data pengaturan wajib diisi.');
  }

  const allowedParams = {
    nama_aplikasi: true,
    nama_instansi: true,
    logo_url: true,
    timezone: true,
    konfigurasi_sinkronisasi: true,
  };

  return Util_withLock(function () {
    const existingRows = Db_readSheetRecords(PENYE_CONFIG.SHEETS.PENGATURAN);
    const existingMap = {};
    existingRows.forEach(function (r) {
      existingMap[String(r.parameter)] = r;
    });

    const keys = Object.keys(data);
    for (let i = 0; i < keys.length; i++) {
      const param = keys[i];
      if (!allowedParams[param]) continue;
      let val = data[param];
      if (param === 'logo_url') {
        val = Util_validateUrl(val);
      } else if (param === 'konfigurasi_sinkronisasi' && typeof val === 'object') {
        val = JSON.stringify(val);
      } else {
        val = Util_sanitizeString(val, 500);
      }

      if (existingMap[param]) {
        const updated = Object.assign({}, existingMap[param], { nilai: val });
        Db_updateRecordById(PENYE_CONFIG.SHEETS.PENGATURAN, 'parameter', param, updated);
      } else {
        Db_insertRecord(PENYE_CONFIG.SHEETS.PENGATURAN, {
          parameter: param,
          nilai: val,
          deskripsi: 'Konfigurasi aplikasi ' + param,
        });
      }
    }

    Util_appendActivityLog({
      pengguna: actorEmail,
      jenis_aktivitas: 'UPDATE_SETTINGS',
      modul: 'PENGATURAN',
      data_id: 'PENGATURAN',
      device_id: deviceId || 'web',
      mode_operasi: 'ONLINE',
      deskripsi: 'Memperbarui konfigurasi aplikasi dan instansi.',
    });

    return Settings_getApplicationSettings();
  });
}

function Report_getActivityLogs(filters) {
  const f = filters || {};
  let logs = Db_readSheetRecords(PENYE_CONFIG.SHEETS.LOG_AKTIVITAS);
  if (f.modul) {
    logs = logs.filter(function (l) {
      return String(l.modul).toUpperCase() === String(f.modul).toUpperCase();
    });
  }
  if (f.pengguna) {
    const q = String(f.pengguna).toLowerCase();
    logs = logs.filter(function (l) {
      return String(l.pengguna).toLowerCase().indexOf(q) !== -1;
    });
  }
  if (f.mode_operasi) {
    logs = logs.filter(function (l) {
      return String(l.mode_operasi) === String(f.mode_operasi);
    });
  }
  logs.sort(function (a, b) {
    return String(b.waktu_aktivitas).localeCompare(String(a.waktu_aktivitas));
  });
  const limit = Number(f.limit) || 200;
  return logs.slice(0, limit);
}

function Report_getDashboardData(filters) {
  const ctx = Stock_buildContext();
  const stockMap = Stock_calculateAllMap(ctx);
  const today = Util_todayDateString();

  const activeCostumes = ctx.costumes.filter(function (c) {
    return c.status !== 'Diarsipkan';
  });

  let totalUnit = 0;
  let stokTersedia = 0;
  let sedangDipinjam = 0;
  let dalamPerawatan = 0;
  let kostumRusak = 0;

  const categoryCounts = {};
  const conditionCounts = {};

  activeCostumes.forEach(function (c) {
    const st = stockMap[String(c.kostum_id)];
    totalUnit += st.stok_fisik;
    stokTersedia += st.stok_tersedia;
    sedangDipinjam += st.sedang_dipinjam;
    dalamPerawatan += st.dalam_perawatan;
    kostumRusak += st.rusak_tidak_layak;

    const cat = c.kategori || 'Lainnya';
    categoryCounts[cat] = (categoryCounts[cat] || 0) + st.stok_fisik;

    const cond = c.kondisi || 'Baik';
    conditionCounts[cond] = (conditionCounts[cond] || 0) + st.stok_fisik;
  });

  let transaksiBelumKembali = 0;
  let transaksiTerlambat = 0;
  const monthlyBorrowings = {};
  const monthlyReturns = {};
  const monthlyMaintenances = {};

  ctx.borrowings.forEach(function (b) {
    const eff = Borrowing_computeEffectiveStatus(b, today);
    if (eff === 'Dipinjam' || eff === 'Sebagian Dikembalikan' || eff === 'Terlambat') {
      transaksiBelumKembali++;
    }
    if (eff === 'Terlambat') {
      transaksiTerlambat++;
    }
    const ym = String(b.tanggal_pinjam || '').slice(0, 7);
    if (ym) {
      monthlyBorrowings[ym] = (monthlyBorrowings[ym] || 0) + 1;
    }
  });

  ctx.returns.forEach(function (r) {
    const ym = String(r.tanggal_pengembalian || '').slice(0, 7);
    if (ym) {
      monthlyReturns[ym] = (monthlyReturns[ym] || 0) + 1;
    }
  });

  ctx.maintenances.forEach(function (m) {
    const ym = String(m.tanggal_perawatan || '').slice(0, 7);
    if (ym) {
      monthlyMaintenances[ym] = (monthlyMaintenances[ym] || 0) + 1;
    }
  });

  const allMonths = Array.from(
    new Set(
      Object.keys(monthlyBorrowings)
        .concat(Object.keys(monthlyReturns))
        .concat(Object.keys(monthlyMaintenances))
    )
  ).sort();

  const recentLogs = Report_getActivityLogs({ limit: 15 });

  return {
    metrics: {
      total_jenis_kostum: activeCostumes.length,
      total_unit_kostum: totalUnit,
      stok_tersedia: stokTersedia,
      sedang_dipinjam: sedangDipinjam,
      dalam_perawatan: dalamPerawatan,
      kostum_rusak: kostumRusak,
      total_transaksi: ctx.borrowings.length,
      transaksi_belum_dikembalikan: transaksiBelumKembali,
      transaksi_terlambat: transaksiTerlambat,
    },
    charts: {
      inventory_by_category: Object.keys(categoryCounts).map(function (k) {
        return { label: k, value: categoryCounts[k] };
      }),
      condition_breakdown: Object.keys(conditionCounts).map(function (k) {
        return { label: k, value: conditionCounts[k] };
      }),
      monthly_borrowing: allMonths.map(function (m) {
        return { month: m, count: monthlyBorrowings[m] || 0 };
      }),
      return_trends: allMonths.map(function (m) {
        return { month: m, count: monthlyReturns[m] || 0 };
      }),
      maintenance_activity: allMonths.map(function (m) {
        return { month: m, count: monthlyMaintenances[m] || 0 };
      }),
    },
    recent_activities: recentLogs,
    generated_at: Util_nowIso(),
  };
}

/**
 * Generates any of the 12 standardized Penye reports with full filtering.
 */
function Report_generate(filters) {
  const f = filters || {};
  const reportType = String(f.reportType || 'INVENTARIS_LENGKAP').toUpperCase();
  const ctx = Stock_buildContext();
  const stockMap = Stock_calculateAllMap(ctx);
  const settings = Settings_getApplicationSettings();
  const today = Util_todayDateString();

  const costumeMap = {};
  ctx.costumes.forEach(function (c) {
    costumeMap[String(c.kostum_id)] = c;
  });

  const inPeriod = function (dateStr) {
    const d = String(dateStr || '').slice(0, 10);
    if (f.startDate && d < String(f.startDate).slice(0, 10)) return false;
    if (f.endDate && d > String(f.endDate).slice(0, 10)) return false;
    return true;
  };

  const matchCostumeFilters = function (c) {
    if (!c) return false;
    if (f.kategori && String(c.kategori) !== String(f.kategori)) return false;
    if (f.kostumId && String(c.kostum_id) !== String(f.kostumId)) return false;
    if (f.status && String(c.status) !== String(f.status) && String(c.kondisi) !== String(f.status)) return false;
    return true;
  };

  let title = 'Laporan Inventaris Kostum';
  let columns = [];
  let rows = [];
  let summary = {};

  if (reportType === 'INVENTARIS_LENGKAP' || reportType === 'STOK_TERSEDIA' || reportType === 'KONDISI_KOSTUM') {
    const list = ctx.costumes.filter(function (c) {
      if (c.status === 'Diarsipkan' && f.status !== 'Diarsipkan') return false;
      if (!matchCostumeFilters(c)) return false;
      if (reportType === 'STOK_TERSEDIA') {
        return stockMap[String(c.kostum_id)].stok_tersedia > 0;
      }
      return true;
    });

    title =
      reportType === 'STOK_TERSEDIA'
        ? 'Laporan Stok Kostum Tersedia'
        : reportType === 'KONDISI_KOSTUM'
        ? 'Laporan Kondisi Kostum'
        : 'Laporan Seluruh Inventaris Kostum';

    columns = [
      { key: 'kode_kostum', label: 'Kode' },
      { key: 'nama_kostum', label: 'Nama Kostum' },
      { key: 'kategori', label: 'Kategori' },
      { key: 'ukuran', label: 'Ukuran' },
      { key: 'kondisi', label: 'Kondisi' },
      { key: 'lokasi_penyimpanan', label: 'Lokasi' },
      { key: 'stok_fisik', label: 'Stok Fisik' },
      { key: 'sedang_dipinjam', label: 'Dipinjam' },
      { key: 'dalam_perawatan', label: 'Perawatan' },
      { key: 'rusak_tidak_layak', label: 'Rusak' },
      { key: 'stok_tersedia', label: 'Tersedia' },
      { key: 'nilai_aset', label: 'Nilai Aset (Rp)' },
    ];

    let totalUnits = 0;
    let totalAvail = 0;
    let totalAssetValue = 0;

    rows = list.map(function (c) {
      const st = stockMap[String(c.kostum_id)];
      const assetVal = st.stok_fisik * (Number(c.harga_perolehan) || 0);
      totalUnits += st.stok_fisik;
      totalAvail += st.stok_tersedia;
      totalAssetValue += assetVal;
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
        nilai_aset: assetVal,
      };
    });

    summary = {
      total_jenis: rows.length,
      total_unit_fisik: totalUnits,
      total_tersedia: totalAvail,
      total_nilai_aset: totalAssetValue,
    };
  } else if (reportType === 'PENGADAAN') {
    title = 'Laporan Pengadaan Kostum';
    columns = [
      { key: 'tanggal_pengadaan', label: 'Tanggal Pengadaan' },
      { key: 'kode_kostum', label: 'Kode' },
      { key: 'nama_kostum', label: 'Nama Kostum' },
      { key: 'kategori', label: 'Kategori' },
      { key: 'sumber_pengadaan', label: 'Sumber Pengadaan' },
      { key: 'stok_awal', label: 'Jumlah Awal' },
      { key: 'harga_perolehan', label: 'Harga Satuan (Rp)' },
      { key: 'total_biaya', label: 'Total Pengadaan (Rp)' },
    ];

    let totalCost = 0;
    let totalQty = 0;
    rows = ctx.costumes
      .filter(function (c) {
        return matchCostumeFilters(c) && inPeriod(c.tanggal_pengadaan);
      })
      .map(function (c) {
        const qty = Number(c.stok_awal) || 0;
        const unit = Number(c.harga_perolehan) || 0;
        const total = qty * unit;
        totalCost += total;
        totalQty += qty;
        return {
          tanggal_pengadaan: c.tanggal_pengadaan,
          kode_kostum: c.kode_kostum,
          nama_kostum: c.nama_kostum,
          kategori: c.kategori,
          sumber_pengadaan: c.sumber_pengadaan || '-',
          stok_awal: qty,
          harga_perolehan: unit,
          total_biaya: total,
        };
      });
    summary = { total_item: rows.length, total_unit: totalQty, total_nilai_pengadaan: totalCost };
  } else if (reportType === 'MUTASI_STOK') {
    title = 'Laporan Mutasi Stok';
    columns = [
      { key: 'tanggal_mutasi', label: 'Tanggal' },
      { key: 'kode_kostum', label: 'Kode Kostum' },
      { key: 'nama_kostum', label: 'Nama Kostum' },
      { key: 'jenis_mutasi', label: 'Jenis Mutasi' },
      { key: 'jumlah_masuk', label: 'Masuk' },
      { key: 'jumlah_keluar', label: 'Keluar' },
      { key: 'alasan', label: 'Alasan' },
      { key: 'petugas', label: 'Petugas' },
    ];

    let totalIn = 0;
    let totalOut = 0;
    rows = ctx.mutations
      .filter(function (m) {
        const c = costumeMap[String(m.kostum_id)];
        if (f.kategori && (!c || c.kategori !== f.kategori)) return false;
        if (f.kostumId && String(m.kostum_id) !== String(f.kostumId)) return false;
        if (f.status && String(m.jenis_mutasi) !== String(f.status)) return false;
        return inPeriod(m.tanggal_mutasi);
      })
      .map(function (m) {
        const c = costumeMap[String(m.kostum_id)];
        totalIn += Number(m.jumlah_masuk) || 0;
        totalOut += Number(m.jumlah_keluar) || 0;
        return {
          tanggal_mutasi: m.tanggal_mutasi,
          kode_kostum: c ? c.kode_kostum : '-',
          nama_kostum: c ? c.nama_kostum : m.kostum_id,
          jenis_mutasi: m.jenis_mutasi,
          jumlah_masuk: Number(m.jumlah_masuk) || 0,
          jumlah_keluar: Number(m.jumlah_keluar) || 0,
          alasan: m.alasan,
          petugas: m.petugas,
        };
      });
    summary = { total_mutasi: rows.length, total_masuk: totalIn, total_keluar: totalOut };
  } else if (
    reportType === 'STOK_DIPINJAM' ||
    reportType === 'PEMINJAMAN' ||
    reportType === 'KETERLAMBATAN'
  ) {
    const borrowings = Borrowing_getList({
      startDate: f.startDate,
      endDate: f.endDate,
      peminjam: f.peminjam,
    });

    title =
      reportType === 'STOK_DIPINJAM'
        ? 'Laporan Stok Sedang Dipinjam'
        : reportType === 'KETERLAMBATAN'
        ? 'Laporan Keterlambatan Pengembalian'
        : 'Laporan Transaksi Peminjaman';

    columns = [
      { key: 'kode_transaksi', label: 'Kode Transaksi' },
      { key: 'tanggal_pinjam', label: 'Tanggal Pinjam' },
      { key: 'tanggal_rencana_kembali', label: 'Rencana Kembali' },
      { key: 'nama_peminjam', label: 'Peminjam' },
      { key: 'unit_atau_organisasi', label: 'Organisasi/Unit' },
      { key: 'nama_kegiatan', label: 'Kegiatan' },
      { key: 'total_dipinjam', label: 'Dipinjam' },
      { key: 'total_dikembalikan', label: 'Dikembalikan' },
      { key: 'sisa_dipinjam', label: 'Sisa' },
      { key: 'effective_status', label: 'Status' },
    ];

    let totalOut = 0;
    let totalRemaining = 0;

    rows = borrowings
      .filter(function (b) {
        if (reportType === 'STOK_DIPINJAM') {
          return b.total_dipinjam > b.total_dikembalikan && b.status_peminjaman !== 'Dibatalkan';
        }
        if (reportType === 'KETERLAMBATAN') {
          return b.effective_status === 'Terlambat';
        }
        if (f.status && b.effective_status !== f.status && b.status_peminjaman !== f.status) {
          return false;
        }
        return true;
      })
      .map(function (b) {
        const sisa = Math.max(0, b.total_dipinjam - b.total_dikembalikan);
        totalOut += b.total_dipinjam;
        totalRemaining += sisa;
        return {
          kode_transaksi: b.kode_transaksi,
          tanggal_pinjam: b.tanggal_pinjam,
          tanggal_rencana_kembali: b.tanggal_rencana_kembali,
          nama_peminjam: b.nama_peminjam,
          unit_atau_organisasi: b.unit_atau_organisasi || '-',
          nama_kegiatan: b.nama_kegiatan,
          total_dipinjam: b.total_dipinjam,
          total_dikembalikan: b.total_dikembalikan,
          sisa_dipinjam: sisa,
          effective_status: b.effective_status,
        };
      });

    summary = {
      total_transaksi: rows.length,
      total_unit_dipinjam: totalOut,
      total_unit_belum_kembali: totalRemaining,
    };
  } else if (reportType === 'PENGEMBALIAN' || reportType === 'KERUSAKAN_KEHILANGAN') {
    const borrowingMap = {};
    ctx.borrowings.forEach(function (b) {
      borrowingMap[String(b.peminjaman_id)] = b;
    });
    const returnMap = {};
    ctx.returns.forEach(function (r) {
      returnMap[String(r.pengembalian_id)] = r;
    });

    title =
      reportType === 'KERUSAKAN_KEHILANGAN'
        ? 'Laporan Kerusakan dan Kehilangan Kostum'
        : 'Laporan Pengembalian Kostum';

    columns = [
      { key: 'tanggal_pengembalian', label: 'Tanggal Kembali' },
      { key: 'kode_pengembalian', label: 'Kode Kembali' },
      { key: 'kode_transaksi', label: 'Kode Pinjam' },
      { key: 'nama_peminjam', label: 'Peminjam' },
      { key: 'nama_kostum', label: 'Kostum' },
      { key: 'jumlah_dikembalikan', label: 'Kembali Fisik' },
      { key: 'jumlah_rusak', label: 'Rusak' },
      { key: 'jumlah_hilang', label: 'Hilang' },
      { key: 'kondisi_barang', label: 'Kondisi' },
      { key: 'catatan', label: 'Catatan' },
    ];

    let totalReturned = 0;
    let totalDamaged = 0;
    let totalLost = 0;

    rows = ctx.returnDetails
      .filter(function (rd) {
        const ret = returnMap[String(rd.pengembalian_id)];
        if (!ret || !inPeriod(ret.tanggal_pengembalian)) return false;
        const br = borrowingMap[String(ret.peminjaman_id)];
        const c = costumeMap[String(rd.kostum_id)];
        if (f.kategori && (!c || c.kategori !== f.kategori)) return false;
        if (f.kostumId && String(rd.kostum_id) !== String(f.kostumId)) return false;
        if (f.peminjam && (!br || String(br.nama_peminjam).toLowerCase().indexOf(String(f.peminjam).toLowerCase()) === -1)) {
          return false;
        }
        if (reportType === 'KERUSAKAN_KEHILANGAN') {
          return (Number(rd.jumlah_rusak) || 0) > 0 || (Number(rd.jumlah_hilang) || 0) > 0;
        }
        return true;
      })
      .map(function (rd) {
        const ret = returnMap[String(rd.pengembalian_id)];
        const br = borrowingMap[String(ret.peminjaman_id)];
        const c = costumeMap[String(rd.kostum_id)];
        totalReturned += Number(rd.jumlah_dikembalikan) || 0;
        totalDamaged += Number(rd.jumlah_rusak) || 0;
        totalLost += Number(rd.jumlah_hilang) || 0;
        return {
          tanggal_pengembalian: ret.tanggal_pengembalian,
          kode_pengembalian: ret.kode_pengembalian,
          kode_transaksi: br ? br.kode_transaksi : '-',
          nama_peminjam: br ? br.nama_peminjam : '-',
          nama_kostum: c ? c.nama_kostum : rd.kostum_id,
          jumlah_dikembalikan: Number(rd.jumlah_dikembalikan) || 0,
          jumlah_rusak: Number(rd.jumlah_rusak) || 0,
          jumlah_hilang: Number(rd.jumlah_hilang) || 0,
          kondisi_barang: rd.kondisi_barang,
          catatan: rd.catatan || '-',
        };
      });

    summary = {
      total_catatan: rows.length,
      total_kembali_fisik: totalReturned,
      total_rusak: totalDamaged,
      total_hilang: totalLost,
    };
  } else if (reportType === 'PERAWATAN' || reportType === 'BIAYA_PERAWATAN') {
    title =
      reportType === 'BIAYA_PERAWATAN'
        ? 'Laporan Biaya Perawatan Kostum'
        : 'Laporan Perawatan dan Perbaikan Kostum';

    columns = [
      { key: 'tanggal_perawatan', label: 'Tanggal' },
      { key: 'kode_kostum', label: 'Kode Kostum' },
      { key: 'nama_kostum', label: 'Nama Kostum' },
      { key: 'jenis_perawatan', label: 'Jenis Perawatan' },
      { key: 'jumlah_barang', label: 'Jumlah' },
      { key: 'biaya_perawatan', label: 'Biaya (Rp)' },
      { key: 'status_perawatan', label: 'Status' },
      { key: 'hasil_perawatan', label: 'Hasil' },
      { key: 'petugas', label: 'Petugas' },
    ];

    let totalUnits = 0;
    let totalCost = 0;
    const list = Maintenance_getList({
      startDate: f.startDate,
      endDate: f.endDate,
      kostum_id: f.kostumId,
      status: f.status,
    }).filter(function (m) {
      if (f.kategori && m.kategori !== f.kategori) return false;
      return true;
    });

    rows = list.map(function (m) {
      totalUnits += Number(m.jumlah_barang) || 0;
      totalCost += Number(m.biaya_perawatan) || 0;
      return {
        tanggal_perawatan: m.tanggal_perawatan,
        kode_kostum: m.kode_kostum || '-',
        nama_kostum: m.nama_kostum || m.kostum_id,
        jenis_perawatan: m.jenis_perawatan,
        jumlah_barang: Number(m.jumlah_barang) || 0,
        biaya_perawatan: Number(m.biaya_perawatan) || 0,
        status_perawatan: m.status_perawatan,
        hasil_perawatan: m.hasil_perawatan || '-',
        petugas: m.petugas,
      };
    });

    summary = {
      total_pekerjaan: rows.length,
      total_unit_dirawat: totalUnits,
      total_biaya_perawatan: totalCost,
    };
  }

  return {
    report_type: reportType,
    title: title,
    institution_name: settings.nama_instansi,
    app_name: settings.nama_aplikasi,
    generated_at: Util_nowIso(),
    generated_date: today,
    source_mode: 'SERVER_SPREADSHEET',
    filters: f,
    columns: columns,
    rows: rows,
    summary: summary,
  };
}
