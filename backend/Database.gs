/**
 * Penye - Google Spreadsheet Database Engine
 * Handles automatic initialization without data loss, schema validation,
 * record CRUD by UUID (never relying on row index as identity), and snapshot rollback.
 */

function Db_getSpreadsheetId() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty(PENYE_CONFIG.PROP_SPREADSHEET_ID);
  if (!id || !id.trim()) {
    throw Util_createError(
      'SPREADSHEET_NOT_CONFIGURED',
      'SPREADSHEET_ID belum dikonfigurasi pada Script Properties Google Apps Script. Jalankan configureSpreadsheetId(id) terlebih dahulu.'
    );
  }
  return id.trim();
}

function Db_getSpreadsheet() {
  const id = Db_getSpreadsheetId();
  try {
    return SpreadsheetApp.openById(id);
  } catch (e) {
    throw Util_createError(
      'SPREADSHEET_UNREACHABLE',
      'Gagal membuka Google Spreadsheet pusat. Pastikan SPREADSHEET_ID benar dan akun memiliki izin akses.',
      { reason: e && e.message ? e.message : String(e) }
    );
  }
}

function Db_getSheet(sheetName) {
  const ss = Db_getSpreadsheet();
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    throw Util_createError(
      'SHEET_NOT_FOUND',
      'Sheet "' + sheetName + '" tidak ditemukan. Jalankan initializeDatabase() terlebih dahulu.'
    );
  }
  return sheet;
}

/**
 * Automatically creates missing sheets and headers without modifying or deleting existing rows.
 */
function Db_initializeDatabase(callerEmail) {
  return Util_withLock(function () {
    const ss = Db_getSpreadsheet();
    const createdSheets = [];
    const verifiedSheets = [];
    const schemaKeys = Object.keys(PENYE_CONFIG.SCHEMA);

    for (let i = 0; i < schemaKeys.length; i++) {
      const sheetName = schemaKeys[i];
      const headers = PENYE_CONFIG.SCHEMA[sheetName];
      let sheet = ss.getSheetByName(sheetName);

      if (!sheet) {
        sheet = ss.insertSheet(sheetName);
        sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
        try {
          sheet.setFrozenRows(1);
          const headerRange = sheet.getRange(1, 1, 1, headers.length);
          headerRange.setFontWeight('bold');
          headerRange.setBackground('#0F2137');
          headerRange.setFontColor('#FFFFFF');
        } catch (styleErr) {
          // Formatting is optional if mock or restricted
        }
        createdSheets.push(sheetName);
      } else {
        const lastRow = sheet.getLastRow();
        if (lastRow === 0) {
          sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
          createdSheets.push(sheetName);
        } else {
          // Ensure any newly introduced columns at the end are appended safely without overwriting data
          const existingLastCol = Math.max(sheet.getLastColumn(), 1);
          const existingHeaders = sheet.getRange(1, 1, 1, existingLastCol).getValues()[0].map(function (h) {
            return String(h || '').trim();
          });
          const missingCols = headers.filter(function (h) {
            return existingHeaders.indexOf(h) === -1;
          });
          if (missingCols.length > 0) {
            const startCol = existingHeaders.length + 1;
            sheet.getRange(1, startCol, 1, missingCols.length).setValues([missingCols]);
          }
          verifiedSheets.push(sheetName);
        }
      }
    }

    // Seed default settings ONLY for missing parameters (never overwrite existing values)
    const existingSettings = Db_readSheetRecords(PENYE_CONFIG.SHEETS.PENGATURAN);
    const existingParams = {};
    existingSettings.forEach(function (row) {
      existingParams[String(row.parameter)] = true;
    });

    const spreadsheetId = Db_getSpreadsheetId();
    for (let j = 0; j < PENYE_CONFIG.DEFAULT_SETTINGS.length; j++) {
      const def = PENYE_CONFIG.DEFAULT_SETTINGS[j];
      if (!existingParams[def.parameter]) {
        Db_insertRecord(PENYE_CONFIG.SHEETS.PENGATURAN, {
          parameter: def.parameter,
          nilai: def.parameter === 'spreadsheet_id' ? spreadsheetId : def.nilai,
          deskripsi: def.deskripsi,
        });
      }
    }

    // If PENGGUNA is empty and callerEmail is known, register caller as initial Administrator
    const existingUsers = Db_readSheetRecords(PENYE_CONFIG.SHEETS.PENGGUNA);
    let bootstrappedAdmin = null;
    if (existingUsers.length === 0 && callerEmail) {
      const now = Util_nowIso();
      bootstrappedAdmin = {
        user_id: Util_generateUuid(),
        email_google: callerEmail.toLowerCase(),
        nama_pengguna: callerEmail.split('@')[0],
        role: PENYE_CONFIG.ROLES.ADMINISTRATOR,
        status_akses: 'Aktif',
        created_at: now,
        updated_at: now,
      };
      Db_insertRecord(PENYE_CONFIG.SHEETS.PENGGUNA, bootstrappedAdmin);
    }

    return {
      spreadsheet_name: ss.getName(),
      created_sheets: createdSheets,
      verified_sheets: verifiedSheets,
      bootstrapped_admin: bootstrappedAdmin ? bootstrappedAdmin.email_google : null,
      initialized_at: Util_nowIso(),
    };
  });
}

function Db_validateDatabase() {
  const ss = Db_getSpreadsheet();
  const schemaKeys = Object.keys(PENYE_CONFIG.SCHEMA);
  const missingSheets = [];
  const columnIssues = [];
  const sheetStats = {};

  for (let i = 0; i < schemaKeys.length; i++) {
    const sheetName = schemaKeys[i];
    const expectedHeaders = PENYE_CONFIG.SCHEMA[sheetName];
    const sheet = ss.getSheetByName(sheetName);

    if (!sheet) {
      missingSheets.push(sheetName);
      continue;
    }

    const lastRow = sheet.getLastRow();
    const lastCol = sheet.getLastColumn();
    sheetStats[sheetName] = {
      row_count: Math.max(0, lastRow - 1),
      column_count: lastCol,
    };

    if (lastRow === 0 || lastCol === 0) {
      columnIssues.push({
        sheet: sheetName,
        missing_columns: expectedHeaders,
      });
      continue;
    }

    const actualHeaders = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) {
      return String(h || '').trim();
    });
    const missingCols = expectedHeaders.filter(function (col) {
      return actualHeaders.indexOf(col) === -1;
    });
    if (missingCols.length > 0) {
      columnIssues.push({
        sheet: sheetName,
        missing_columns: missingCols,
      });
    }
  }

  return {
    valid: missingSheets.length === 0 && columnIssues.length === 0,
    spreadsheet_name: ss.getName(),
    missing_sheets: missingSheets,
    column_issues: columnIssues,
    sheet_stats: sheetStats,
    checked_at: Util_nowIso(),
  };
}

function Db_getDatabaseHealth() {
  const validation = Db_validateDatabase();
  let lastSyncTimestamp = null;
  let totalSyncLogs = 0;
  let totalConflicts = 0;

  if (validation.valid) {
    const syncLogs = Db_readSheetRecords(PENYE_CONFIG.SHEETS.SYNC_LOG);
    totalSyncLogs = syncLogs.length;
    for (let i = 0; i < syncLogs.length; i++) {
      const ts = syncLogs[i].server_timestamp;
      if (ts && (!lastSyncTimestamp || ts > lastSyncTimestamp)) {
        lastSyncTimestamp = ts;
      }
      if (syncLogs[i].sync_status === 'CONFLICT') {
        totalConflicts++;
      }
    }
  }

  return {
    status: validation.valid ? 'HEALTHY' : 'NEEDS_INITIALIZATION',
    spreadsheet_name: validation.spreadsheet_name,
    valid_schema: validation.valid,
    missing_sheets: validation.missing_sheets,
    column_issues: validation.column_issues,
    sheet_stats: validation.sheet_stats,
    total_sync_logs: totalSyncLogs,
    total_conflicts: totalConflicts,
    last_sync_timestamp: lastSyncTimestamp,
    checked_at: Util_nowIso(),
  };
}

/**
 * Reads all rows from a sheet and maps them by header name (immune to column order shifts).
 */
function Db_readSheetRecords(sheetName) {
  const sheet = Db_getSheet(sheetName);
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow <= 1 || lastCol === 0) {
    return [];
  }

  const values = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  const headers = values[0].map(function (h) {
    return String(h || '').trim();
  });
  const records = [];

  for (let r = 1; r < values.length; r++) {
    const row = values[r];
    let hasAnyValue = false;
    const obj = {};
    for (let c = 0; c < headers.length; c++) {
      const key = headers[c];
      if (!key) continue;
      const cell = row[c];
      if (cell !== '' && cell !== null && cell !== undefined) {
        hasAnyValue = true;
      }
      obj[key] = Db_coerceCellValue(key, cell);
    }
    if (hasAnyValue) {
      records.push(obj);
    }
  }

  return records;
}

function Db_coerceCellValue(key, cell) {
  const numericFields = {
    stok_awal: true,
    harga_perolehan: true,
    version: true,
    jumlah_masuk: true,
    jumlah_keluar: true,
    jumlah_dipinjam: true,
    jumlah_dikembalikan: true,
    jumlah_rusak: true,
    jumlah_hilang: true,
    jumlah_barang: true,
    biaya_perawatan: true,
    base_version: true,
    server_version: true,
  };

  if (numericFields[key]) {
    if (cell === '' || cell === null || cell === undefined) return 0;
    const num = Number(cell);
    return Number.isFinite(num) ? num : 0;
  }

  if (cell instanceof Date) {
    // Preserve YYYY-MM-DD for date-only columns
    if (key.indexOf('tanggal_') === 0) {
      return cell.toISOString().slice(0, 10);
    }
    return cell.toISOString();
  }

  return Util_normalizeReadString(cell);
}

function Db_findRecordById(sheetName, idColumn, idValue) {
  const records = Db_readSheetRecords(sheetName);
  const target = String(idValue || '');
  for (let i = 0; i < records.length; i++) {
    if (String(records[i][idColumn] || '') === target) {
      return records[i];
    }
  }
  return null;
}

function Db_insertRecord(sheetName, record) {
  const sheet = Db_getSheet(sheetName);
  const lastCol = Math.max(sheet.getLastColumn(), PENYE_CONFIG.SCHEMA[sheetName].length);
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) {
    return String(h || '').trim();
  });

  const rowValues = headers.map(function (header) {
    const val = record[header];
    if (val === null || val === undefined) return '';
    return val;
  });

  sheet.appendRow(rowValues);
  return record;
}

function Db_insertRecords(sheetName, records) {
  if (!records || records.length === 0) return [];
  const sheet = Db_getSheet(sheetName);
  const lastCol = Math.max(sheet.getLastColumn(), PENYE_CONFIG.SCHEMA[sheetName].length);
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) {
    return String(h || '').trim();
  });

  const rows = records.map(function (record) {
    return headers.map(function (header) {
      const val = record[header];
      return val === null || val === undefined ? '' : val;
    });
  });

  const startRow = sheet.getLastRow() + 1;
  sheet.getRange(startRow, 1, rows.length, headers.length).setValues(rows);
  return records;
}

function Db_updateRecordById(sheetName, idColumn, idValue, updatedRecord) {
  const sheet = Db_getSheet(sheetName);
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow <= 1) {
    throw Util_createError('NOT_FOUND', 'Data tidak ditemukan pada sheet ' + sheetName + '.');
  }

  const values = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  const headers = values[0].map(function (h) {
    return String(h || '').trim();
  });
  const idIndex = headers.indexOf(idColumn);
  if (idIndex === -1) {
    throw Util_createError('SCHEMA_ERROR', 'Kolom ID "' + idColumn + '" tidak ditemukan di ' + sheetName + '.');
  }

  const target = String(idValue);
  let targetRowNumber = -1;
  for (let r = 1; r < values.length; r++) {
    if (String(values[r][idIndex]) === target) {
      targetRowNumber = r + 1; // 1-indexed sheet row
      break;
    }
  }

  if (targetRowNumber === -1) {
    throw Util_createError('NOT_FOUND', 'Record dengan ID "' + target + '" tidak ditemukan di ' + sheetName + '.');
  }

  const nextRow = headers.map(function (header) {
    const val = updatedRecord[header];
    return val === null || val === undefined ? '' : val;
  });

  sheet.getRange(targetRowNumber, 1, 1, headers.length).setValues([nextRow]);
  return updatedRecord;
}

/**
 * Captures raw sheet data snapshot for atomic rollback when a multi-sheet transaction fails.
 */
function Db_createSnapshot(sheetNames) {
  const snapshot = {};
  for (let i = 0; i < sheetNames.length; i++) {
    const name = sheetNames[i];
    const sheet = Db_getSheet(name);
    const lastRow = sheet.getLastRow();
    const lastCol = sheet.getLastColumn();
    snapshot[name] = {
      rows: lastRow,
      cols: lastCol,
      values: lastRow > 0 && lastCol > 0 ? sheet.getRange(1, 1, lastRow, lastCol).getValues() : [],
    };
  }
  return snapshot;
}

function Db_restoreSnapshot(snapshot) {
  const names = Object.keys(snapshot);
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    const state = snapshot[name];
    const sheet = Db_getSheet(name);
    sheet.clearContents();
    if (state.rows > 0 && state.cols > 0) {
      sheet.getRange(1, 1, state.rows, state.cols).setValues(state.values);
    }
  }
}
