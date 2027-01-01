/**
 * Penye - Server-Side Authentication & Role-Based Authorization
 * NEVER trusts email/role fields sent from frontend payload.
 * Resolves caller identity strictly via Google OAuth Session.getActiveUser().getEmail().
 */

function Auth_getVerifiedEmail() {
  let email = '';
  try {
    const activeUser = Session.getActiveUser();
    if (activeUser) {
      email = String(activeUser.getEmail() || '').trim().toLowerCase();
    }
  } catch (e) {
    email = '';
  }

  if (!email || email.indexOf('@') === -1) {
    throw Util_createError(
      'UNAUTHENTICATED',
      'Identitas pengguna Google tidak dapat diverifikasi secara aman oleh backend. Pastikan login OAuth 2.0 valid dan Apps Script dijalankan dengan izin pengguna.'
    );
  }
  return email;
}

function Auth_findUserByEmail(email) {
  const normalized = String(email || '').trim().toLowerCase();
  const users = Db_readSheetRecords(PENYE_CONFIG.SHEETS.PENGGUNA);
  for (let i = 0; i < users.length; i++) {
    if (String(users[i].email_google || '').trim().toLowerCase() === normalized) {
      return users[i];
    }
  }
  return null;
}

/**
 * Verifies Google identity and checks allowlist & role in PENGGUNA sheet.
 *
 * @param {string[]=} allowedRoles Optional array of allowed roles. Omit to allow any active user.
 * @returns {Object} Verified user record from PENGGUNA sheet.
 */
function Auth_requireAccess(allowedRoles) {
  const email = Auth_getVerifiedEmail();
  const users = Db_readSheetRecords(PENYE_CONFIG.SHEETS.PENGGUNA);

  let user = null;
  for (let i = 0; i < users.length; i++) {
    if (String(users[i].email_google || '').trim().toLowerCase() === email) {
      user = users[i];
      break;
    }
  }

  // Optional one-time bootstrap ONLY when PENGGUNA is completely empty and enabled in Script Properties
  if (!user && users.length === 0) {
    const allowBootstrap =
      PropertiesService.getScriptProperties().getProperty(PENYE_CONFIG.PROP_ALLOW_FIRST_ADMIN) === 'true';
    if (allowBootstrap) {
      const now = Util_nowIso();
      user = {
        user_id: Util_generateUuid(),
        email_google: email,
        nama_pengguna: email.split('@')[0],
        role: PENYE_CONFIG.ROLES.ADMINISTRATOR,
        status_akses: 'Aktif',
        created_at: now,
        updated_at: now,
      };
      Db_insertRecord(PENYE_CONFIG.SHEETS.PENGGUNA, user);
      PropertiesService.getScriptProperties().setProperty(PENYE_CONFIG.PROP_ALLOW_FIRST_ADMIN, 'false');
    }
  }

  if (!user) {
    throw Util_createError(
      'FORBIDDEN_USER_NOT_REGISTERED',
      'Akun Google "' + email + '" belum terdaftar pada daftar pengguna Penye. Hubungi Administrator.'
    );
  }

  if (String(user.status_akses || '').toLowerCase() !== 'aktif') {
    throw Util_createError(
      'FORBIDDEN_USER_INACTIVE',
      'Akses akun "' + email + '" sedang dinonaktifkan.'
    );
  }

  if (allowedRoles && allowedRoles.length > 0 && allowedRoles.indexOf(user.role) === -1) {
    throw Util_createError(
      'FORBIDDEN_INSUFFICIENT_ROLE',
      'Peran "' + user.role + '" tidak memiliki izin untuk menjalankan operasi ini.'
    );
  }

  return user;
}

function Auth_validateUserAccess() {
  const user = Auth_requireAccess();
  return {
    authorized: true,
    user: {
      user_id: user.user_id,
      email_google: user.email_google,
      nama_pengguna: user.nama_pengguna,
      role: user.role,
      status_akses: user.status_akses,
      created_at: user.created_at,
      updated_at: user.updated_at,
    },
    permissions: Auth_getRolePermissions(user.role),
    verified_at: Util_nowIso(),
  };
}

function Auth_getRolePermissions(role) {
  if (role === PENYE_CONFIG.ROLES.ADMINISTRATOR) {
    return {
      canRead: true,
      canWriteInventory: true,
      canManageTransactions: true,
      canSyncWrite: true,
      canManageUsers: true,
      canManageSettings: true,
      canExportReports: true,
    };
  }
  if (role === PENYE_CONFIG.ROLES.PETUGAS) {
    return {
      canRead: true,
      canWriteInventory: true,
      canManageTransactions: true,
      canSyncWrite: true,
      canManageUsers: false,
      canManageSettings: false,
      canExportReports: true,
    };
  }
  return {
    canRead: true,
    canWriteInventory: false,
    canManageTransactions: false,
    canSyncWrite: false,
    canManageUsers: false,
    canManageSettings: false,
    canExportReports: true,
  };
}

function Auth_listUsers() {
  Auth_requireAccess([PENYE_CONFIG.ROLES.ADMINISTRATOR]);
  return Db_readSheetRecords(PENYE_CONFIG.SHEETS.PENGGUNA);
}

function Auth_saveUser(data, deviceId) {
  const actor = Auth_requireAccess([PENYE_CONFIG.ROLES.ADMINISTRATOR]);
  if (!data || typeof data !== 'object') {
    throw Util_createError('VALIDATION_ERROR', 'Data pengguna wajib diisi.');
  }

  const email = String(data.email_google || '').trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw Util_createError('VALIDATION_ERROR', 'Alamat email Google tidak valid.');
  }

  const nama = Util_sanitizeString(data.nama_pengguna, 120);
  if (!nama) {
    throw Util_createError('VALIDATION_ERROR', 'Nama pengguna wajib diisi.');
  }

  const role = String(data.role || '').trim();
  const validRoles = [
    PENYE_CONFIG.ROLES.ADMINISTRATOR,
    PENYE_CONFIG.ROLES.PETUGAS,
    PENYE_CONFIG.ROLES.VIEWER,
  ];
  if (validRoles.indexOf(role) === -1) {
    throw Util_createError('VALIDATION_ERROR', 'Role tidak valid. Pilih Administrator, Petugas, atau Viewer.');
  }

  const statusAkses = String(data.status_akses || 'Aktif').trim();
  if (statusAkses !== 'Aktif' && statusAkses !== 'Nonaktif') {
    throw Util_createError('VALIDATION_ERROR', 'Status akses harus Aktif atau Nonaktif.');
  }

  return Util_withLock(function () {
    const existing = Auth_findUserByEmail(email);
    const now = Util_nowIso();

    // Prevent disabling or demoting the last active Administrator
    if (existing && existing.role === PENYE_CONFIG.ROLES.ADMINISTRATOR &&
      (role !== PENYE_CONFIG.ROLES.ADMINISTRATOR || statusAkses !== 'Aktif')) {
      const allUsers = Db_readSheetRecords(PENYE_CONFIG.SHEETS.PENGGUNA);
      const activeAdmins = allUsers.filter(function (u) {
        return u.role === PENYE_CONFIG.ROLES.ADMINISTRATOR &&
          String(u.status_akses).toLowerCase() === 'aktif' &&
          u.user_id !== existing.user_id;
      });
      if (activeAdmins.length === 0) {
        throw Util_createError('VALIDATION_ERROR', 'Minimal harus ada satu Administrator aktif dalam sistem.');
      }
    }

    if (existing) {
      const updated = Object.assign({}, existing, {
        nama_pengguna: nama,
        role: role,
        status_akses: statusAkses,
        updated_at: now,
      });
      Db_updateRecordById(PENYE_CONFIG.SHEETS.PENGGUNA, 'user_id', existing.user_id, updated);
      Util_appendActivityLog({
        pengguna: actor.email_google,
        jenis_aktivitas: 'UPDATE_USER',
        modul: 'PENGGUNA',
        data_id: updated.user_id,
        device_id: deviceId || 'web',
        mode_operasi: 'ONLINE',
        deskripsi: 'Memperbarui akses pengguna ' + email + ' menjadi ' + role + ' (' + statusAkses + ')',
      });
      return updated;
    }

    const created = {
      user_id: Util_generateUuid(),
      email_google: email,
      nama_pengguna: nama,
      role: role,
      status_akses: statusAkses,
      created_at: now,
      updated_at: now,
    };
    Db_insertRecord(PENYE_CONFIG.SHEETS.PENGGUNA, created);
    Util_appendActivityLog({
      pengguna: actor.email_google,
      jenis_aktivitas: 'CREATE_USER',
      modul: 'PENGGUNA',
      data_id: created.user_id,
      device_id: deviceId || 'web',
      mode_operasi: 'ONLINE',
      deskripsi: 'Menambahkan pengguna baru ' + email + ' dengan peran ' + role,
    });
    return created;
  });
}

/**
 * Helper runnable directly from Apps Script Editor to bootstrap Spreadsheet + initial Admin.
 */
function setupPenyeDatabaseAndAdmin(spreadsheetId, adminEmail, adminName) {
  configureSpreadsheetId(spreadsheetId);
  const cleanEmail = String(adminEmail || '').trim().toLowerCase();
  if (!cleanEmail || cleanEmail.indexOf('@') === -1) {
    throw new Error('adminEmail harus berupa alamat email Google yang valid.');
  }
  const initResult = Db_initializeDatabase(cleanEmail);
  const existing = Auth_findUserByEmail(cleanEmail);
  if (!existing) {
    const now = Util_nowIso();
    Db_insertRecord(PENYE_CONFIG.SHEETS.PENGGUNA, {
      user_id: Util_generateUuid(),
      email_google: cleanEmail,
      nama_pengguna: Util_sanitizeString(adminName || cleanEmail.split('@')[0], 120),
      role: PENYE_CONFIG.ROLES.ADMINISTRATOR,
      status_akses: 'Aktif',
      created_at: now,
      updated_at: now,
    });
  }
  return initResult;
}
