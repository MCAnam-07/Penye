/**
 * Penye - Backend Utilities, Validation, Sanitization & Lock Helpers
 */

function Util_generateUuid() {
  return Utilities.getUuid();
}

function Util_nowIso() {
  return new Date().toISOString();
}

function Util_todayDateString(timezone) {
  const tz = timezone || PENYE_CONFIG.DEFAULT_TIMEZONE;
  try {
    return Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  } catch (e) {
    return new Date().toISOString().slice(0, 10);
  }
}

/**
 * Prevents spreadsheet formula injection (CSV/Excel/Sheets formula payloads)
 * and strips unsafe control characters while preserving normal Indonesian text.
 */
function Util_sanitizeString(value, maxLength) {
  if (value === null || value === undefined) return '';
  let str = String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  const limit = maxLength || 2000;
  if (str.length > limit) {
    str = str.slice(0, limit);
  }
  if (/^[=+\-@\t\r]/.test(str)) {
    str = "'" + str;
  }
  return str;
}

/**
 * Normalizes a string read from spreadsheet (strips single-quote formula neutralization prefix).
 */
function Util_normalizeReadString(value) {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    return value.toISOString();
  }
  const str = String(value);
  if (str.length > 1 && str.charAt(0) === "'" && /^[=+\-@]/.test(str.charAt(1))) {
    return str.slice(1);
  }
  return str;
}

function Util_sanitizeId(value) {
  if (!value || typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!/^[a-zA-Z0-9_-]{6,80}$/.test(trimmed)) {
    return '';
  }
  return trimmed;
}

function Util_validateUrl(url) {
  if (url === null || url === undefined || String(url).trim() === '') return '';
  const trimmed = String(url).trim();
  if (trimmed.length > 2048) {
    throw Util_createError('VALIDATION_ERROR', 'URL terlalu panjang (maksimal 2048 karakter).');
  }
  if (!/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(trimmed)) {
    throw Util_createError('VALIDATION_ERROR', 'URL harus menggunakan protokol http:// atau https:// yang valid.');
  }
  return trimmed;
}

function Util_toNonNegativeInt(value, fieldName) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0 || Math.floor(num) !== num) {
    throw Util_createError('VALIDATION_ERROR', fieldName + ' harus berupa bilangan bulat >= 0.');
  }
  return num;
}

function Util_toPositiveInt(value, fieldName) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 1 || Math.floor(num) !== num) {
    throw Util_createError('VALIDATION_ERROR', fieldName + ' harus berupa bilangan bulat >= 1.');
  }
  return num;
}

function Util_toNonNegativeNumber(value, fieldName) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) {
    throw Util_createError('VALIDATION_ERROR', fieldName + ' harus berupa angka >= 0.');
  }
  return Math.round(num * 100) / 100;
}

function Util_validateDateIso(value, fieldName, required) {
  if (!value || String(value).trim() === '') {
    if (required) {
      throw Util_createError('VALIDATION_ERROR', fieldName + ' wajib diisi.');
    }
    return '';
  }
  const str = String(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}/.test(str)) {
    throw Util_createError('VALIDATION_ERROR', fieldName + ' harus menggunakan format tanggal YYYY-MM-DD.');
  }
  const parsed = new Date(str);
  if (isNaN(parsed.getTime())) {
    throw Util_createError('VALIDATION_ERROR', fieldName + ' bukan tanggal yang valid.');
  }
  return str.slice(0, 10);
}

function Util_createError(code, message, details) {
  const err = new Error(message);
  err.code = code || 'INTERNAL_ERROR';
  err.details = details || null;
  return err;
}

function Util_success(data, meta) {
  return {
    success: true,
    data: data === undefined ? null : data,
    meta: Object.assign(
      {
        server_timestamp: Util_nowIso(),
        version: PENYE_CONFIG.APP_VERSION,
      },
      meta || {}
    ),
    error: null,
  };
}

function Util_failure(err) {
  const code = (err && err.code) ? String(err.code) : 'INTERNAL_ERROR';
  const message = (err && err.message) ? String(err.message) : 'Terjadi kesalahan pada server.';
  const details = (err && err.details) ? err.details : null;
  return {
    success: false,
    data: null,
    meta: {
      server_timestamp: Util_nowIso(),
      version: PENYE_CONFIG.APP_VERSION,
    },
    error: {
      code: code,
      message: message,
      details: details,
    },
  };
}

/**
 * Executes a critical section under ScriptLock to prevent race conditions
 * across concurrent multi-device API calls.
 */
function Util_withLock(fn, timeoutMs) {
  const lock = LockService.getScriptLock();
  const waitMs = timeoutMs || PENYE_CONFIG.LOCK_TIMEOUT_MS;
  const acquired = lock.tryLock(waitMs);
  if (!acquired) {
    throw Util_createError(
      'LOCK_TIMEOUT',
      'Server sedang memproses transaksi lain. Silakan coba beberapa saat lagi.'
    );
  }
  try {
    return fn();
  } finally {
    try {
      lock.releaseLock();
    } catch (e) {
      // Ignore release errors when lock already expired
    }
  }
}

function Util_generateCode(prefix, existingCodes) {
  const now = new Date();
  const ym = now.getFullYear().toString() + String(now.getMonth() + 1).padStart(2, '0');
  const fullPrefix = prefix + '-' + ym + '-';
  let maxSeq = 0;
  for (let i = 0; i < existingCodes.length; i++) {
    const code = String(existingCodes[i] || '');
    if (code.indexOf(fullPrefix) === 0) {
      const seq = parseInt(code.slice(fullPrefix.length), 10);
      if (!isNaN(seq) && seq > maxSeq) {
        maxSeq = seq;
      }
    }
  }
  return fullPrefix + String(maxSeq + 1).padStart(4, '0');
}

function Util_appendActivityLog(params) {
  const record = {
    log_id: Util_generateUuid(),
    waktu_aktivitas: Util_nowIso(),
    pengguna: Util_sanitizeString(params.pengguna || 'system', 150),
    jenis_aktivitas: Util_sanitizeString(params.jenis_aktivitas || 'UNKNOWN', 80),
    modul: Util_sanitizeString(params.modul || 'SYSTEM', 80),
    data_id: Util_sanitizeString(params.data_id || '', 100),
    device_id: Util_sanitizeString(params.device_id || 'server', 100),
    mode_operasi: Util_sanitizeString(params.mode_operasi || 'ONLINE', 40),
    deskripsi: Util_sanitizeString(params.deskripsi || '', 1000),
  };
  Db_insertRecord(PENYE_CONFIG.SHEETS.LOG_AKTIVITAS, record);
  return record;
}

/**
 * Ensures any returned value is strictly JSON-serializable for Apps Script API scripts.run.
 */
function Util_toPlainJson(value) {
  return JSON.parse(JSON.stringify(value));
}
