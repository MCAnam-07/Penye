import { useCallback, useEffect, useState } from 'react';
import type {
  DeviceAccountRecord,
  GoogleConnectionConfig,
  SyncStatusSummary,
  UserPermissions,
} from '@/types/models';
import { generateUuid } from '@/utils/formatters';
import { appsScriptApi } from '@/services/appsScriptApi';
import {
  getActiveAccount,
  getDeviceAccounts,
  getGoogleConfig,
  getPermissionsForRole,
  hasValidCloudToken,
  initializePersistedAccountContext,
  lockLocalSession,
  registerAuthorizedAccount,
  requestGoogleAccessToken,
  saveGoogleConfig,
  selectDeviceAccount,
  signOutCurrentAccount,
  subscribeAuthChange,
  unlockLocalSession,
} from '@/services/googleAuthService';
import { syncEngine, type SyncRunOutcome } from '@/services/syncEngine';
import { pwaManager, type PwaState } from '@/pwa/pwaManager';
import type { ToastMessage } from '@/components/ToastContainer';

export type NavRoute =
  | 'dashboard'
  | 'kostum'
  | 'mutasi'
  | 'peminjaman'
  | 'pengembalian'
  | 'perawatan'
  | 'laporan'
  | 'sinkronisasi'
  | 'konflik'
  | 'pengaturan';

const DEFAULT_SYNC_STATUS: SyncStatusSummary = {
  connectionState: 'OFFLINE',
  backendReachable: false,
  browserOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  cloudAuthenticated: false,
  isSyncing: false,
  lastSyncAt: null,
  lastProbeAt: null,
  initialSyncCompleted: false,
  pendingCount: 0,
  syncedCount: 0,
  failedCount: 0,
  conflictCount: 0,
  lastError: null,
};

export interface UsePenyeAppResult {
  route: NavRoute;
  setRoute: (route: NavRoute) => void;
  account: DeviceAccountRecord | null;
  deviceAccounts: DeviceAccountRecord[];
  permissions: UserPermissions;
  cloudAuthenticated: boolean;
  googleConfig: GoogleConnectionConfig;
  syncStatus: SyncStatusSummary;
  pwaState: PwaState;
  toasts: ToastMessage[];
  dataVersion: number;
  authBusy: boolean;
  theme: 'light' | 'high-contrast';
  density: 'comfortable' | 'compact';
  setTheme: (theme: 'light' | 'high-contrast') => void;
  setDensity: (density: 'comfortable' | 'compact') => void;
  pushToast: (tone: ToastMessage['tone'], title: string, description?: string) => void;
  dismissToast: (id: string) => void;
  notifyDataChanged: () => void;
  updateGoogleConfig: (cfg: GoogleConnectionConfig) => void;
  signInWithGoogle: (loginHint?: string) => Promise<void>;
  resumeOfflineAccount: (accountKey: string) => void;
  lockSession: () => void;
  unlockSession: (pin?: string) => Promise<boolean>;
  signOut: () => void;
  triggerManualSync: (forceFullPull?: boolean) => Promise<SyncRunOutcome>;
}

export function usePenyeApp(): UsePenyeAppResult {
  const [route, setRoute] = useState<NavRoute>('dashboard');
  const [account, setAccount] = useState<DeviceAccountRecord | null>(() =>
    initializePersistedAccountContext()
  );
  const [deviceAccounts, setDeviceAccounts] = useState<DeviceAccountRecord[]>(() =>
    getDeviceAccounts()
  );
  const [cloudAuthenticated, setCloudAuthenticated] = useState<boolean>(() => hasValidCloudToken());
  const [googleConfig, setGoogleConfigState] = useState<GoogleConnectionConfig>(() =>
    getGoogleConfig()
  );
  const [syncStatus, setSyncStatus] = useState<SyncStatusSummary>(DEFAULT_SYNC_STATUS);
  const [pwaState, setPwaState] = useState<PwaState>(() => pwaManager.getState());
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [dataVersion, setDataVersion] = useState(0);
  const [authBusy, setAuthBusy] = useState(false);

  const [theme, setThemeState] = useState<'light' | 'high-contrast'>(() => {
    try {
      return localStorage.getItem('penye_ui_theme') === 'high-contrast' ? 'high-contrast' : 'light';
    } catch {
      return 'light';
    }
  });
  const [density, setDensityState] = useState<'comfortable' | 'compact'>(() => {
    try {
      return localStorage.getItem('penye_ui_density') === 'compact' ? 'compact' : 'comfortable';
    } catch {
      return 'comfortable';
    }
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('penye_ui_theme', theme);
    } catch {
      // Ignore storage error
    }
  }, [theme]);

  useEffect(() => {
    document.documentElement.setAttribute('data-density', density);
    try {
      localStorage.setItem('penye_ui_density', density);
    } catch {
      // Ignore storage error
    }
  }, [density]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (tone: ToastMessage['tone'], title: string, description?: string) => {
      const id = generateUuid();
      setToasts((prev) => [...prev.slice(-4), { id, tone, title, description }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 5500);
    },
    []
  );

  const notifyDataChanged = useCallback(() => {
    setDataVersion((v) => v + 1);
    void syncEngine.emitStatus();
  }, []);

  useEffect(() => {
    pwaManager.init();
    const unsubPwa = pwaManager.subscribe(setPwaState);
    const unsubSync = syncEngine.subscribe(setSyncStatus);
    const unsubAuth = subscribeAuthChange(() => {
      setAccount(getActiveAccount());
      setDeviceAccounts(getDeviceAccounts());
      setCloudAuthenticated(hasValidCloudToken());
      setGoogleConfigState(getGoogleConfig());
      void syncEngine.emitStatus().catch(() => {});
    });

    syncEngine.startAutoSync(120, 45);
    void syncEngine.checkRealConnection().catch(() => {});

    return () => {
      unsubPwa();
      unsubSync();
      unsubAuth();
      syncEngine.stopAutoSync();
    };
  }, []);

  const updateGoogleConfig = useCallback(
    (cfg: GoogleConnectionConfig) => {
      const saved = saveGoogleConfig(cfg);
      setGoogleConfigState(saved);
      pushToast('success', 'Konfigurasi Google disimpan', 'Client ID dan Script ID telah diperbarui.');
    },
    [pushToast]
  );

  const triggerManualSync = useCallback(
    async (forceFullPull = false): Promise<SyncRunOutcome> => {
      const outcome = await syncEngine.syncNow({ forceFullPull });
      setDataVersion((v) => v + 1);
      if (outcome.success) {
        pushToast(
          'success',
          'Sinkronisasi berhasil',
          outcome.pushed > 0
            ? `${outcome.synced} perubahan lokal tersimpan ke Google Spreadsheet dan data terbaru telah diperbarui.`
            : 'Data lokal telah diselaraskan dengan Google Spreadsheet.'
        );
      } else if (outcome.conflicts > 0) {
        pushToast(
          'warning',
          `${outcome.conflicts} konflik data terdeteksi`,
          'Buka halaman Resolusi Konflik untuk membandingkan data lokal vs server.'
        );
      } else if (outcome.error) {
        pushToast('danger', 'Sinkronisasi belum berhasil', outcome.error);
      }
      return outcome;
    },
    [pushToast]
  );

  const signInWithGoogle = useCallback(
    async (loginHint?: string) => {
      setAuthBusy(true);
      try {
        await requestGoogleAccessToken({
          prompt: loginHint ? '' : 'select_account',
          loginHint,
        });
        const access = await appsScriptApi.validateUserAccess();
        await registerAuthorizedAccount({
          userId: access.user.user_id,
          email: access.user.email_google,
          name: access.user.nama_pengguna,
          role: access.user.role,
        });
        setAccount(getActiveAccount());
        setDeviceAccounts(getDeviceAccounts());
        setCloudAuthenticated(true);

        const syncResult = await syncEngine.syncNow({ forceFullPull: true });
        setDataVersion((v) => v + 1);

        if (syncResult.success) {
          pushToast(
            'success',
            `Selamat datang, ${access.user.nama_pengguna}`,
            'Autentikasi Google berhasil dan database lokal telah tersinkronisasi.'
          );
        } else if (syncResult.conflicts > 0) {
          pushToast(
            'warning',
            'Login berhasil dengan konflik sinkronisasi',
            `${syncResult.conflicts} konflik menunggu tinjauan di Resolusi Konflik.`
          );
        } else if (syncResult.error) {
          pushToast('warning', 'Login berhasil, sinkronisasi tertunda', syncResult.error);
        }
      } catch (err) {
        pushToast(
          'danger',
          'Gagal masuk dengan Google',
          err instanceof Error ? err.message : 'Periksa konfigurasi OAuth dan akses Spreadsheet.'
        );
        throw err;
      } finally {
        setAuthBusy(false);
      }
    },
    [pushToast]
  );

  const resumeOfflineAccount = useCallback(
    (accountKey: string) => {
      const selected = selectDeviceAccount(accountKey);
      if (selected) {
        setAccount(selected);
        setDataVersion((v) => v + 1);
        void syncEngine.emitStatus();
        pushToast(
          'info',
          'Sesi offline lokal dibuka',
          `Menggunakan cache perangkat untuk ${selected.email}. Login ulang saat online untuk sinkronisasi cloud.`
        );
      }
    },
    [pushToast]
  );

  const lockSession = useCallback(() => {
    lockLocalSession();
    setAccount(getActiveAccount());
    setCloudAuthenticated(false);
    pushToast('info', 'Sesi lokal dikunci', 'Token cloud dibersihkan dan sesi perangkat dikunci.');
  }, [pushToast]);

  const unlockSession = useCallback(
    async (pin?: string): Promise<boolean> => {
      const ok = await unlockLocalSession(pin);
      if (ok) {
        setAccount(getActiveAccount());
        setDataVersion((v) => v + 1);
        void syncEngine.emitStatus();
      }
      return ok;
    },
    []
  );

  const signOut = useCallback(() => {
    signOutCurrentAccount();
    setAccount(null);
    setCloudAuthenticated(false);
    setRoute('dashboard');
    pushToast('info', 'Berhasil keluar', 'Token OAuth memori dibersihkan. Data antrean lokal akun tetap aman terpisah.');
  }, [pushToast]);

  const permissions = getPermissionsForRole(account?.role);

  return {
    route,
    setRoute,
    account,
    deviceAccounts,
    permissions,
    cloudAuthenticated,
    googleConfig,
    syncStatus,
    pwaState,
    toasts,
    dataVersion,
    authBusy,
    theme,
    density,
    setTheme: setThemeState,
    setDensity: setDensityState,
    pushToast,
    dismissToast,
    notifyDataChanged,
    updateGoogleConfig,
    signInWithGoogle,
    resumeOfflineAccount,
    lockSession,
    unlockSession,
    signOut,
    triggerManualSync,
  };
}
