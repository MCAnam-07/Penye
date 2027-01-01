/**
 * Penye - Google Apps Script API Executable Entrypoints
 * Exposed top-level functions invoked via Google Apps Script API (scripts.run) over OAuth 2.0.
 * All parameters and return values are strictly JSON-safe primitives/arrays/objects.
 */

function Code_handle(fn) {
  try {
    const result = fn();
    return Util_toPlainJson(Util_success(result));
  } catch (err) {
    return Util_toPlainJson(Util_failure(err));
  }
}

/* ==================== HEALTH / CONNECTION PROBE ==================== */

function ping() {
  return Code_handle(function () {
    const user = Auth_requireAccess();
    return {
      ok: true,
      user_email: user.email_google,
      user_role: user.role,
      server_timestamp: Util_nowIso(),
    };
  });
}

/* ==================== DATABASE ==================== */

function initializeDatabase() {
  return Code_handle(function () {
    const email = Auth_getVerifiedEmail();
    // If users already exist, require Administrator role
    const ss = Db_getSpreadsheet();
    const userSheet = ss.getSheetByName(PENYE_CONFIG.SHEETS.PENGGUNA);
    if (userSheet && userSheet.getLastRow() > 1) {
      Auth_requireAccess([PENYE_CONFIG.ROLES.ADMINISTRATOR]);
    }
    return Db_initializeDatabase(email);
  });
}

function validateDatabase() {
  return Code_handle(function () {
    Auth_requireAccess();
    return Db_validateDatabase();
  });
}

function getDatabaseHealth() {
  return Code_handle(function () {
    Auth_requireAccess();
    return Db_getDatabaseHealth();
  });
}

/* ==================== DATA KOSTUM ==================== */

function getAllCostumes(options) {
  return Code_handle(function () {
    Auth_requireAccess();
    return Costume_getAll(options || {});
  });
}

function getCostumeById(id) {
  return Code_handle(function () {
    Auth_requireAccess();
    return Costume_getById(id);
  });
}

function createCostume(data) {
  return Code_handle(function () {
    const user = Auth_requireAccess([PENYE_CONFIG.ROLES.ADMINISTRATOR, PENYE_CONFIG.ROLES.PETUGAS]);
    const deviceId = data && data.device_id ? data.device_id : 'web';
    return Costume_create(data, user.email_google, deviceId);
  });
}

function updateCostume(id, data) {
  return Code_handle(function () {
    const user = Auth_requireAccess([PENYE_CONFIG.ROLES.ADMINISTRATOR, PENYE_CONFIG.ROLES.PETUGAS]);
    const deviceId = data && data.device_id ? data.device_id : 'web';
    return Costume_update(id, data, user.email_google, deviceId);
  });
}

function archiveCostume(id, baseVersion, deviceId) {
  return Code_handle(function () {
    const user = Auth_requireAccess([PENYE_CONFIG.ROLES.ADMINISTRATOR, PENYE_CONFIG.ROLES.PETUGAS]);
    return Costume_archive(id, baseVersion, user.email_google, deviceId || 'web');
  });
}

/* ==================== MUTASI STOK ==================== */

function createStockMutation(data) {
  return Code_handle(function () {
    const user = Auth_requireAccess([PENYE_CONFIG.ROLES.ADMINISTRATOR, PENYE_CONFIG.ROLES.PETUGAS]);
    const deviceId = data && data.device_id ? data.device_id : 'web';
    return Stock_createStockMutation(data, user.email_google, deviceId);
  });
}

function getStockHistory(kostumId) {
  return Code_handle(function () {
    Auth_requireAccess();
    return Stock_getStockHistory(kostumId);
  });
}

function calculateAvailableStock(kostumId) {
  return Code_handle(function () {
    Auth_requireAccess();
    return Stock_calculateAvailableStock(kostumId);
  });
}

/* ==================== PEMINJAMAN ==================== */

function createBorrowing(data) {
  return Code_handle(function () {
    const user = Auth_requireAccess([PENYE_CONFIG.ROLES.ADMINISTRATOR, PENYE_CONFIG.ROLES.PETUGAS]);
    const deviceId = data && data.device_id ? data.device_id : 'web';
    return Borrowing_create(data, user.email_google, deviceId);
  });
}

function getBorrowingList(filters) {
  return Code_handle(function () {
    Auth_requireAccess();
    return Borrowing_getList(filters || {});
  });
}

function getBorrowingById(id) {
  return Code_handle(function () {
    Auth_requireAccess();
    return Borrowing_getById(id);
  });
}

/* ==================== PENGEMBALIAN ==================== */

function processReturn(data) {
  return Code_handle(function () {
    const user = Auth_requireAccess([PENYE_CONFIG.ROLES.ADMINISTRATOR, PENYE_CONFIG.ROLES.PETUGAS]);
    const deviceId = data && data.device_id ? data.device_id : 'web';
    return Return_process(data, user.email_google, deviceId);
  });
}

function getReturnHistory(peminjamanId) {
  return Code_handle(function () {
    Auth_requireAccess();
    return Return_getHistory(peminjamanId);
  });
}

/* ==================== PERAWATAN ==================== */

function createMaintenance(data) {
  return Code_handle(function () {
    const user = Auth_requireAccess([PENYE_CONFIG.ROLES.ADMINISTRATOR, PENYE_CONFIG.ROLES.PETUGAS]);
    const deviceId = data && data.device_id ? data.device_id : 'web';
    return Maintenance_create(data, user.email_google, deviceId);
  });
}

function updateMaintenance(id, data) {
  return Code_handle(function () {
    const user = Auth_requireAccess([PENYE_CONFIG.ROLES.ADMINISTRATOR, PENYE_CONFIG.ROLES.PETUGAS]);
    const deviceId = data && data.device_id ? data.device_id : 'web';
    return Maintenance_update(id, data, user.email_google, deviceId);
  });
}

function getMaintenanceList(filters) {
  return Code_handle(function () {
    Auth_requireAccess();
    return Maintenance_getList(filters || {});
  });
}

/* ==================== SINKRONISASI ==================== */

function syncBatch(operations, metadata) {
  return Code_handle(function () {
    const user = Auth_requireAccess([PENYE_CONFIG.ROLES.ADMINISTRATOR, PENYE_CONFIG.ROLES.PETUGAS]);
    return Sync_processBatch(operations, metadata || {}, user.email_google);
  });
}

function getChangesSince(cursor) {
  return Code_handle(function () {
    const user = Auth_requireAccess();
    return Sync_getChangesSince(cursor || null, user.email_google);
  });
}

function getSyncStatus() {
  return Code_handle(function () {
    Auth_requireAccess();
    return Sync_getStatus();
  });
}

function validateOperation(operation) {
  return Code_handle(function () {
    Auth_requireAccess([PENYE_CONFIG.ROLES.ADMINISTRATOR, PENYE_CONFIG.ROLES.PETUGAS]);
    return Sync_validateOperation(operation);
  });
}

function resolveConflict(data) {
  return Code_handle(function () {
    const user = Auth_requireAccess([PENYE_CONFIG.ROLES.ADMINISTRATOR, PENYE_CONFIG.ROLES.PETUGAS]);
    return Sync_resolveConflict(data, user.email_google);
  });
}

function getProcessedOperation(operationId) {
  return Code_handle(function () {
    Auth_requireAccess();
    return Sync_getProcessedOperation(operationId);
  });
}

/* ==================== DASHBOARD & LAPORAN ==================== */

function getDashboardData(filters) {
  return Code_handle(function () {
    Auth_requireAccess();
    return Report_getDashboardData(filters || {});
  });
}

function generateReport(filters) {
  return Code_handle(function () {
    Auth_requireAccess();
    return Report_generate(filters || {});
  });
}

function exportReportData(filters) {
  return Code_handle(function () {
    Auth_requireAccess();
    return Report_generate(filters || {});
  });
}

/* ==================== PENGGUNA, PENGATURAN & LOG ==================== */

function validateUserAccess() {
  return Code_handle(function () {
    return Auth_validateUserAccess();
  });
}

function getUsers() {
  return Code_handle(function () {
    return Auth_listUsers();
  });
}

function saveUser(data) {
  return Code_handle(function () {
    const deviceId = data && data.device_id ? data.device_id : 'web';
    return Auth_saveUser(data, deviceId);
  });
}

function getApplicationSettings() {
  return Code_handle(function () {
    Auth_requireAccess();
    return Settings_getApplicationSettings();
  });
}

function saveApplicationSettings(data) {
  return Code_handle(function () {
    const user = Auth_requireAccess([PENYE_CONFIG.ROLES.ADMINISTRATOR]);
    const deviceId = data && data.device_id ? data.device_id : 'web';
    return Settings_saveApplicationSettings(data, user.email_google, deviceId);
  });
}

function getActivityLogs(filters) {
  return Code_handle(function () {
    Auth_requireAccess();
    return Report_getActivityLogs(filters || {});
  });
}
