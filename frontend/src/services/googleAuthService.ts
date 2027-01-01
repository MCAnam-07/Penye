import type {
  DeviceAccountRecord,
  GoogleConnectionConfig,
  UserPermissions,
  UserRole,
} from '@/types/models';
import { sha256Hex } from '@/utils/formatters';
import { openAccountDatabase } from './indexedDbService';

/**
 * SECURITY INVARIANT:
 * OAuth 2.0 access token is held STRICTLY in module memory.
 * It is NEVER persisted to localStorage, sessionStorage, IndexedDB, or Service Worker cache.
 */
let inMemoryAccessToken: string | null = null;
let inMemoryTokenExpiresAt = 0;

const CONFIG_KEY = 'penye_google_config';
const ACCOUNTS_KEY = 'penye_authorized_accounts';
const ACTIVE_ACCOUNT_KEY = 'penye_active_account_key';

export const REQUIRED_OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
].join(' ');

interface GoogleTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GoogleAccountsOAuth2 {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    hint?: string;
    prompt?: string;
    callback: (response: GoogleTokenResponse) => void;
    error_callback?: (err: { type?: string; message?: string }) => void;
  }) => {
    requestAccessToken: (overrideConfig?: { prompt?: string; hint?: string }) => void;
  };
  revoke: (token: string, done?: () => void) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: GoogleAccountsOAuth2;
      };
    };
  }
}

type AuthListener = () => void;
const listeners = new Set<AuthListener>();

function emitAuthChange(): void {
  listeners.forEach((cb) => {
    try {
      cb();
    } catch {
      // Ignore subscriber errors
    }
  });
}

export function subscribeAuthChange(listener: AuthListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getGoogleConfig(): GoogleConnectionConfig {
  const envClientId = String(import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim();
  const envScriptId = String(import.meta.env.VITE_APPS_SCRIPT_ID || '').trim();
  const envDevMode = String(import.meta.env.VITE_APPS_SCRIPT_DEV_MODE || 'false') === 'true';

  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<GoogleConnectionConfig>;
      return {
        clientId: String(parsed.clientId ?? envClientId).trim(),
        scriptId: String(parsed.scriptId ?? envScriptId).trim(),
        devMode: typeof parsed.devMode === 'boolean' ? parsed.devMode : envDevMode,
      };
    }
  } catch {
    // Fallback to env vars
  }

  return {
    clientId: envClientId,
    scriptId: envScriptId,
    devMode: envDevMode,
  };
}

export function saveGoogleConfig(config: GoogleConnectionConfig): GoogleConnectionConfig {
  const cleaned: GoogleConnectionConfig = {
    clientId: config.clientId.trim(),
    scriptId: config.scriptId.trim(),
    devMode: Boolean(config.devMode),
  };
  // Never store client secrets, access tokens, or Spreadsheet IDs in frontend storage
  localStorage.setItem(CONFIG_KEY, JSON.stringify(cleaned));
  emitAuthChange();
  return cleaned;
}

export function isGoogleConfigReady(): boolean {
  const cfg = getGoogleConfig();
  return Boolean(cfg.clientId && cfg.scriptId);
}

export function setInMemoryAccessToken(token: string | null, expiresInSeconds = 3500): void {
  if (!token) {
    inMemoryAccessToken = null;
    inMemoryTokenExpiresAt = 0;
  } else {
    inMemoryAccessToken = token;
    inMemoryTokenExpiresAt = Date.now() + Math.max(60, expiresInSeconds - 60) * 1000;
  }
  emitAuthChange();
}

export function getInMemoryAccessToken(): string | null {
  if (!inMemoryAccessToken) return null;
  if (Date.now() >= inMemoryTokenExpiresAt) {
    inMemoryAccessToken = null;
    inMemoryTokenExpiresAt = 0;
    emitAuthChange();
    return null;
  }
  return inMemoryAccessToken;
}

export function hasValidCloudToken(): boolean {
  return getInMemoryAccessToken() !== null;
}

export function clearCloudToken(): void {
  const token = inMemoryAccessToken;
  inMemoryAccessToken = null;
  inMemoryTokenExpiresAt = 0;
  if (token && typeof window !== 'undefined' && window.google?.accounts?.oauth2?.revoke) {
    try {
      window.google.accounts.oauth2.revoke(token);
    } catch {
      // Ignore revoke error if offline
    }
  }
  emitAuthChange();
}

export function getDeviceAccounts(): DeviceAccountRecord[] {
  try {
    const raw = localStorage.getItem(ACCOUNTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DeviceAccountRecord[]) : [];
  } catch {
    return [];
  }
}

function saveDeviceAccounts(accounts: DeviceAccountRecord[]): void {
  localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(accounts));
  emitAuthChange();
}

export function getActiveAccount(): DeviceAccountRecord | null {
  try {
    const activeKey = localStorage.getItem(ACTIVE_ACCOUNT_KEY);
    if (!activeKey) return null;
    const accounts = getDeviceAccounts();
    return accounts.find((a) => a.accountKey === activeKey) || null;
  } catch {
    return null;
  }
}

export function getPermissionsForRole(role: UserRole | null | undefined): UserPermissions {
  if (role === 'Administrator') {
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
  if (role === 'Petugas') {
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

/**
 * Registers or updates a previously cloud-verified account on this device and opens its
 * strictly isolated IndexedDB database.
 */
export async function registerAuthorizedAccount(params: {
  userId: string;
  email: string;
  name: string;
  role: UserRole;
  initialSyncCompleted?: boolean;
}): Promise<DeviceAccountRecord> {
  const emailNormalized = params.email.trim().toLowerCase();
  const hash = (await sha256Hex(emailNormalized)).slice(0, 20);
  const accountKey = `acct_${hash}`;

  const accounts = getDeviceAccounts();
  const existingIdx = accounts.findIndex((a) => a.accountKey === accountKey);
  const existing = existingIdx >= 0 ? accounts[existingIdx] : null;

  const record: DeviceAccountRecord = {
    accountKey,
    email: emailNormalized,
    name: params.name.trim() || emailNormalized.split('@')[0],
    role: params.role,
    userId: params.userId,
    lastOnlineAuthAt: new Date().toISOString(),
    initialSyncCompleted:
      params.initialSyncCompleted !== undefined
        ? params.initialSyncCompleted
        : existing?.initialSyncCompleted || false,
    pinHash: existing?.pinHash || '',
    isLocked: false,
  };

  if (existingIdx >= 0) {
    accounts[existingIdx] = record;
  } else {
    accounts.push(record);
  }

  localStorage.setItem(ACTIVE_ACCOUNT_KEY, accountKey);
  openAccountDatabase(accountKey);
  saveDeviceAccounts(accounts);
  return record;
}

export function markAccountInitialSyncCompleted(accountKey: string): void {
  const accounts = getDeviceAccounts();
  const idx = accounts.findIndex((a) => a.accountKey === accountKey);
  if (idx >= 0) {
    accounts[idx] = { ...accounts[idx], initialSyncCompleted: true };
    saveDeviceAccounts(accounts);
  }
}

/**
 * Switches the active offline/device account cleanly: clears any in-memory cloud token
 * and opens the selected account's separate IndexedDB database.
 */
export function selectDeviceAccount(accountKey: string): DeviceAccountRecord | null {
  const accounts = getDeviceAccounts();
  const found = accounts.find((a) => a.accountKey === accountKey) || null;
  if (!found) return null;
  clearCloudToken();
  localStorage.setItem(ACTIVE_ACCOUNT_KEY, found.accountKey);
  openAccountDatabase(found.accountKey);
  emitAuthChange();
  return found;
}

export function signOutCurrentAccount(): void {
  clearCloudToken();
  localStorage.removeItem(ACTIVE_ACCOUNT_KEY);
  emitAuthChange();
}

export async function setLocalSessionPin(pin: string): Promise<void> {
  const account = getActiveAccount();
  if (!account) throw new Error('Tidak ada sesi akun aktif.');
  if (pin.length < 4) throw new Error('PIN kunci lokal minimal 4 digit/karakter.');
  const pinHash = await sha256Hex(`${account.accountKey}:${pin}`);
  const accounts = getDeviceAccounts();
  const idx = accounts.findIndex((a) => a.accountKey === account.accountKey);
  if (idx >= 0) {
    accounts[idx] = { ...accounts[idx], pinHash };
    saveDeviceAccounts(accounts);
  }
}

export function lockLocalSession(): void {
  const account = getActiveAccount();
  if (!account) return;
  clearCloudToken();
  const accounts = getDeviceAccounts();
  const idx = accounts.findIndex((a) => a.accountKey === account.accountKey);
  if (idx >= 0) {
    accounts[idx] = { ...accounts[idx], isLocked: true };
    saveDeviceAccounts(accounts);
  }
}

export async function unlockLocalSession(pin?: string): Promise<boolean> {
  const account = getActiveAccount();
  if (!account) return false;
  if (account.pinHash) {
    if (!pin) return false;
    const candidate = await sha256Hex(`${account.accountKey}:${pin}`);
    if (candidate !== account.pinHash) return false;
  }
  const accounts = getDeviceAccounts();
  const idx = accounts.findIndex((a) => a.accountKey === account.accountKey);
  if (idx >= 0) {
    accounts[idx] = { ...accounts[idx], isLocked: false };
    saveDeviceAccounts(accounts);
  }
  openAccountDatabase(account.accountKey);
  return true;
}

let gisScriptPromise: Promise<void> | null = null;

export function loadGoogleIdentityScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Google Identity Services hanya tersedia di browser.'));
  }
  if (window.google?.accounts?.oauth2) {
    return Promise.resolve();
  }
  if (gisScriptPromise) return gisScriptPromise;

  gisScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]'
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => {
        gisScriptPromise = null;
        reject(new Error('Gagal memuat Google Identity Services (periksa koneksi internet).'));
      }, { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisScriptPromise = null;
      reject(new Error('Gagal memuat Google Identity Services. Pastikan perangkat terhubung ke internet.'));
    };
    document.head.appendChild(script);
  });

  return gisScriptPromise;
}

/**
 * Prompts Google OAuth 2.0 consent/sign-in via Google Identity Services
 * and stores the resulting access token strictly in memory.
 */
export async function requestGoogleAccessToken(options?: {
  prompt?: '' | 'consent' | 'select_account';
  loginHint?: string;
}): Promise<{ accessToken: string; expiresIn: number }> {
  const cfg = getGoogleConfig();
  if (!cfg.clientId) {
    throw new Error(
      'Google OAuth Client ID belum dikonfigurasi. Buka menu Pengaturan > Konfigurasi Koneksi Google.'
    );
  }
  if (!cfg.scriptId) {
    throw new Error(
      'Google Apps Script ID belum dikonfigurasi. Buka menu Pengaturan > Konfigurasi Koneksi Google.'
    );
  }

  await loadGoogleIdentityScript();
  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) {
    throw new Error('Modul Google OAuth 2.0 tidak tersedia.');
  }

  return new Promise((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: cfg.clientId,
      scope: REQUIRED_OAUTH_SCOPES,
      hint: options?.loginHint,
      prompt: options?.prompt ?? 'select_account',
      callback: (resp: GoogleTokenResponse) => {
        if (resp.error || !resp.access_token) {
          reject(
            new Error(
              resp.error_description ||
                resp.error ||
                'Autentikasi Google dibatalkan atau gagal memperoleh access token.'
            )
          );
          return;
        }
        const expiresIn = Number(resp.expires_in || 3500);
        setInMemoryAccessToken(resp.access_token, expiresIn);
        resolve({ accessToken: resp.access_token, expiresIn });
      },
      error_callback: (err) => {
        reject(
          new Error(
            err?.message ||
              (err?.type === 'popup_closed'
                ? 'Jendela login Google ditutup sebelum selesai.'
                : 'Gagal membuka jendela login Google OAuth 2.0.')
          )
        );
      },
    });

    client.requestAccessToken({
      prompt: options?.prompt ?? 'select_account',
      hint: options?.loginHint,
    });
  });
}

export function initializePersistedAccountContext(): DeviceAccountRecord | null {
  const account = getActiveAccount();
  if (account) {
    openAccountDatabase(account.accountKey);
  }
  return account;
}
