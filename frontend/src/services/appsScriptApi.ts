import type {
  ActivityLog,
  ApiResponse,
  ApplicationSettings,
  AppUser,
  Borrowing,
  Costume,
  CostumeReturn,
  DashboardData,
  Maintenance,
  ReportFilter,
  ReportResult,
  StockMutation,
  StockSummary,
  SyncLogEntry,
  SyncQueueItem,
  UserPermissions,
} from '@/types/models';
import {
  clearCloudToken,
  getGoogleConfig,
  getInMemoryAccessToken,
} from './googleAuthService';

export class AppsScriptApiError extends Error {
  code: string;
  httpStatus?: number;
  details?: Record<string, unknown> | null;

  constructor(
    code: string,
    message: string,
    httpStatus?: number,
    details?: Record<string, unknown> | null
  ) {
    super(message);
    this.name = 'AppsScriptApiError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.details = details;
  }
}

export type CustomApiTransport = (
  functionName: string,
  parameters: unknown[],
  accessToken: string | null
) => Promise<ApiResponse<unknown>>;

let testTransportOverride: CustomApiTransport | null = null;

/**
 * Allows automated integration tests to wire the real Apps Script .gs runtime
 * without altering production fetch behavior.
 */
export function setApiTransportForTests(transport: CustomApiTransport | null): void {
  testTransportOverride = transport;
}

interface AppsScriptRunEnvelope {
  done?: boolean;
  response?: {
    '@type'?: string;
    result?: ApiResponse<unknown>;
  };
  error?: {
    code?: number;
    message?: string;
    status?: string;
    details?: Array<{
      errorMessage?: string;
      errorType?: string;
    }>;
  };
}

/**
 * Executes a remote function on the deployed Google Apps Script API Executable
 * using POST https://script.googleapis.com/v1/scripts/{scriptId}:run with Bearer OAuth 2.0 token.
 */
export async function callAppsScript<T>(
  functionName: string,
  parameters: unknown[] = [],
  options?: { timeoutMs?: number }
): Promise<T> {
  const token = getInMemoryAccessToken();

  if (testTransportOverride) {
    if (!token) {
      throw new AppsScriptApiError(
        'TOKEN_EXPIRED',
        'Sesi autentikasi Google belum aktif atau telah kedaluwarsa. Silakan login ulang secara online.',
        401
      );
    }
    const resp = await testTransportOverride(functionName, parameters, token);
    if (!resp.success) {
      const errCode = resp.error?.code || 'SERVER_ERROR';
      if (errCode === 'UNAUTHENTICATED') {
        clearCloudToken();
      }
      throw new AppsScriptApiError(
        errCode,
        resp.error?.message || 'Gagal menjalankan operasi pada backend.',
        errCode === 'UNAUTHENTICATED' ? 401 : 400,
        resp.error?.details
      );
    }
    return resp.data as T;
  }

  const config = getGoogleConfig();
  if (!config.scriptId) {
    throw new AppsScriptApiError(
      'CONFIG_MISSING',
      'Google Apps Script ID belum dikonfigurasi. Lengkapi pengaturan koneksi Google terlebih dahulu.'
    );
  }
  if (!token) {
    throw new AppsScriptApiError(
      'TOKEN_EXPIRED',
      'Access token Google tidak tersedia atau sudah kedaluwarsa. Login ulang untuk terhubung ke Google Spreadsheet.',
      401
    );
  }

  const controller = new AbortController();
  const timeoutMs = options?.timeoutMs ?? 25000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const endpoint = `https://script.googleapis.com/v1/scripts/${encodeURIComponent(config.scriptId)}:run`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      cache: 'no-store',
      body: JSON.stringify({
        function: functionName,
        parameters,
        devMode: config.devMode,
      }),
      signal: controller.signal,
    });

    if (response.status === 401) {
      clearCloudToken();
      throw new AppsScriptApiError(
        'TOKEN_EXPIRED',
        'Access token Google telah kedaluwarsa atau dicabut. Silakan login ulang untuk menyinkronkan data.',
        401
      );
    }

    if (response.status === 403) {
      throw new AppsScriptApiError(
        'FORBIDDEN_API',
        'Akses ditolak oleh Google Apps Script API. Periksa izin deployment API Executable, scope OAuth, dan akun Google Anda.',
        403
      );
    }

    if (response.status === 404) {
      throw new AppsScriptApiError(
        'DEPLOYMENT_NOT_FOUND',
        'Apps Script API Executable tidak ditemukan. Pastikan Script ID dan deployment aktif.',
        404
      );
    }

    const body = (await response.json()) as AppsScriptRunEnvelope;

    if (!response.ok || body.error) {
      const detailMsg = body.error?.details?.[0]?.errorMessage;
      const msg =
        detailMsg ||
        body.error?.message ||
        `Kesalahan Google Apps Script API (HTTP ${response.status}).`;
      if (body.error?.status === 'UNAUTHENTICATED') {
        clearCloudToken();
        throw new AppsScriptApiError('TOKEN_EXPIRED', msg, 401);
      }
      throw new AppsScriptApiError(body.error?.status || 'APPS_SCRIPT_API_ERROR', msg, response.status);
    }

    const payload = body.response?.result;
    if (!payload || typeof payload !== 'object') {
      throw new AppsScriptApiError(
        'INVALID_RESPONSE',
        'Respons dari backend Google Apps Script tidak sesuai format.'
      );
    }

    if (!payload.success) {
      const errCode = payload.error?.code || 'BACKEND_ERROR';
      if (errCode === 'UNAUTHENTICATED') {
        clearCloudToken();
      }
      throw new AppsScriptApiError(
        errCode,
        payload.error?.message || 'Operasi backend gagal.',
        errCode === 'UNAUTHENTICATED' ? 401 : 400,
        payload.error?.details
      );
    }

    return payload.data as T;
  } catch (err) {
    if (err instanceof AppsScriptApiError) {
      throw err;
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new AppsScriptApiError(
        'NETWORK_TIMEOUT',
        'Permintaan ke Google Apps Script melebihi batas waktu. Periksa kualitas koneksi internet.'
      );
    }
    throw new AppsScriptApiError(
      'NETWORK_UNREACHABLE',
      'Tidak dapat menjangkau server Google Apps Script. Aplikasi tetap berjalan dalam mode offline.'
    );
  } finally {
    clearTimeout(timer);
  }
}

export interface SyncBatchResultItem {
  operation_id: string;
  entity_type: string;
  entity_id: string;
  operation_type: string;
  sync_status: 'SYNCED' | 'CONFLICT' | 'FAILED' | 'RESOLVED';
  server_version?: number;
  base_version?: number;
  conflict_reason?: string;
  error_code?: string;
  error_message?: string;
  idempotent?: boolean;
  server_snapshot?: Record<string, unknown> | null;
  record?: Record<string, unknown>;
}

export interface ChangesPayload {
  full_sync: boolean;
  cursor: string;
  costumes: Costume[];
  all_costumes_stock: Record<string, StockSummary>;
  mutations: StockMutation[];
  borrowings: Borrowing[];
  borrowing_details: Array<{
    detail_id: string;
    peminjaman_id: string;
    kostum_id: string;
    nama_kostum: string;
    jumlah_dipinjam: number;
    jumlah_dikembalikan: number;
    kondisi_saat_keluar: string;
    status_pengembalian: 'Dipinjam' | 'Sebagian' | 'Dikembalikan';
    catatan: string;
  }>;
  returns: CostumeReturn[];
  return_details: Array<{
    detail_pengembalian_id: string;
    pengembalian_id: string;
    detail_peminjaman_id: string;
    kostum_id: string;
    jumlah_dikembalikan: number;
    kondisi_barang: string;
    jumlah_rusak: number;
    jumlah_hilang: number;
    catatan: string;
  }>;
  maintenances: Maintenance[];
  settings: ApplicationSettings;
  users: AppUser[];
  sync_logs: SyncLogEntry[];
  activity_logs: ActivityLog[];
}

export interface SyncBatchResponse {
  results: SyncBatchResultItem[];
  summary: {
    total: number;
    synced: number;
    conflicts: number;
    failed: number;
    idempotent_hits: number;
  };
  changes: ChangesPayload;
  server_timestamp: string;
}

export const appsScriptApi = {
  ping: () =>
    callAppsScript<{ ok: boolean; user_email: string; user_role: string; server_timestamp: string }>(
      'ping',
      [],
      { timeoutMs: 8000 }
    ),

  initializeDatabase: () =>
    callAppsScript<{
      spreadsheet_name: string;
      created_sheets: string[];
      verified_sheets: string[];
      bootstrapped_admin: string | null;
      initialized_at: string;
    }>('initializeDatabase'),

  validateDatabase: () =>
    callAppsScript<{
      valid: boolean;
      spreadsheet_name: string;
      missing_sheets: string[];
      column_issues: Array<{ sheet: string; missing_columns: string[] }>;
      sheet_stats: Record<string, { row_count: number; column_count: number }>;
      checked_at: string;
    }>('validateDatabase'),

  getDatabaseHealth: () =>
    callAppsScript<{
      status: string;
      spreadsheet_name: string;
      valid_schema: boolean;
      missing_sheets: string[];
      total_sync_logs: number;
      total_conflicts: number;
      last_sync_timestamp: string | null;
      checked_at: string;
    }>('getDatabaseHealth'),

  validateUserAccess: () =>
    callAppsScript<{
      authorized: boolean;
      user: AppUser;
      permissions: UserPermissions;
      verified_at: string;
    }>('validateUserAccess'),

  getAllCostumes: (includeArchived = true) =>
    callAppsScript<Costume[]>('getAllCostumes', [{ includeArchived }]),

  getCostumeById: (id: string) => callAppsScript<Costume>('getCostumeById', [id]),

  createCostume: (data: Record<string, unknown>) =>
    callAppsScript<Costume>('createCostume', [data]),

  updateCostume: (id: string, data: Record<string, unknown>) =>
    callAppsScript<Costume>('updateCostume', [id, data]),

  archiveCostume: (id: string, baseVersion: number, deviceId: string) =>
    callAppsScript<Costume>('archiveCostume', [id, baseVersion, deviceId]),

  createStockMutation: (data: Record<string, unknown>) =>
    callAppsScript<{ mutasi: StockMutation; stock: StockSummary }>('createStockMutation', [data]),

  getStockHistory: (kostumId?: string) =>
    callAppsScript<StockMutation[]>('getStockHistory', [kostumId || '']),

  calculateAvailableStock: (kostumId: string) =>
    callAppsScript<StockSummary>('calculateAvailableStock', [kostumId]),

  createBorrowing: (data: Record<string, unknown>) =>
    callAppsScript<Borrowing>('createBorrowing', [data]),

  getBorrowingList: (filters?: Record<string, unknown>) =>
    callAppsScript<Borrowing[]>('getBorrowingList', [filters || {}]),

  getBorrowingById: (id: string) => callAppsScript<Borrowing>('getBorrowingById', [id]),

  processReturn: (data: Record<string, unknown>) =>
    callAppsScript<{ pengembalian: CostumeReturn; peminjaman: Borrowing }>('processReturn', [data]),

  getReturnHistory: (peminjamanId?: string) =>
    callAppsScript<CostumeReturn[]>('getReturnHistory', [peminjamanId || '']),

  createMaintenance: (data: Record<string, unknown>) =>
    callAppsScript<Maintenance>('createMaintenance', [data]),

  updateMaintenance: (id: string, data: Record<string, unknown>) =>
    callAppsScript<Maintenance>('updateMaintenance', [id, data]),

  getMaintenanceList: (filters?: Record<string, unknown>) =>
    callAppsScript<Maintenance[]>('getMaintenanceList', [filters || {}]),

  syncBatch: (operations: SyncQueueItem[], metadata: { device_id: string; cursor: string | null }) =>
    callAppsScript<SyncBatchResponse>('syncBatch', [operations, metadata]),

  getChangesSince: (cursor: string | null) =>
    callAppsScript<ChangesPayload>('getChangesSince', [cursor]),

  getSyncStatus: () =>
    callAppsScript<{
      last_sync_timestamp: string | null;
      total_operations: number;
      synced_count: number;
      conflict_count: number;
      resolved_count: number;
      failed_count: number;
      recent_logs: SyncLogEntry[];
    }>('getSyncStatus'),

  validateOperation: (operation: SyncQueueItem) =>
    callAppsScript<{
      valid: boolean;
      status: string;
      conflict_reason: string;
      message: string;
    }>('validateOperation', [operation]),

  resolveConflict: (data: {
    operation_id: string;
    entity_type: string;
    entity_id: string;
    operation_type: string;
    resolution: 'KEEP_SERVER' | 'APPLY_LOCAL' | 'APPLY_MERGED';
    base_version: number;
    local_payload?: Record<string, unknown>;
    merged_payload?: Record<string, unknown>;
    device_id: string;
  }) =>
    callAppsScript<{
      resolved: boolean;
      resolution: string;
      operation_id: string;
      server_version?: number;
      server_record?: Record<string, unknown> | null;
    }>('resolveConflict', [data]),

  getProcessedOperation: (operationId: string) =>
    callAppsScript<SyncLogEntry | null>('getProcessedOperation', [operationId]),

  getDashboardData: (filters?: Record<string, unknown>) =>
    callAppsScript<DashboardData>('getDashboardData', [filters || {}]),

  generateReport: (filters: ReportFilter) =>
    callAppsScript<ReportResult>('generateReport', [filters]),

  exportReportData: (filters: ReportFilter) =>
    callAppsScript<ReportResult>('exportReportData', [filters]),

  getApplicationSettings: () => callAppsScript<ApplicationSettings>('getApplicationSettings'),

  saveApplicationSettings: (data: Partial<ApplicationSettings> & { device_id?: string }) =>
    callAppsScript<ApplicationSettings>('saveApplicationSettings', [data]),

  getUsers: () => callAppsScript<AppUser[]>('getUsers'),

  saveUser: (data: Partial<AppUser> & { device_id?: string }) =>
    callAppsScript<AppUser>('saveUser', [data]),

  getActivityLogs: (filters?: Record<string, unknown>) =>
    callAppsScript<ActivityLog[]>('getActivityLogs', [filters || {}]),
};
