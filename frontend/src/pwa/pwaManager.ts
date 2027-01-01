export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export interface PwaState {
  swSupported: boolean;
  swRegistered: boolean;
  swUpdateAvailable: boolean;
  swError: string | null;
  canInstall: boolean;
  isStandalone: boolean;
}

type PwaListener = (state: PwaState) => void;

class PwaManager {
  private listeners = new Set<PwaListener>();
  private deferredPrompt: BeforeInstallPromptEvent | null = null;
  private registration: ServiceWorkerRegistration | null = null;
  private state: PwaState = {
    swSupported: typeof navigator !== 'undefined' && 'serviceWorker' in navigator,
    swRegistered: false,
    swUpdateAvailable: false,
    swError: null,
    canInstall: false,
    isStandalone:
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(display-mode: standalone)').matches ||
        Boolean((navigator as unknown as { standalone?: boolean }).standalone)),
  };

  subscribe(listener: PwaListener): () => void {
    this.listeners.add(listener);
    listener({ ...this.state });
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    const snap = { ...this.state };
    this.listeners.forEach((cb) => cb(snap));
  }

  init(): void {
    if (typeof window === 'undefined') return;

    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      this.deferredPrompt = event as BeforeInstallPromptEvent;
      this.state.canInstall = true;
      this.emit();
    });

    window.addEventListener('appinstalled', () => {
      this.deferredPrompt = null;
      this.state.canInstall = false;
      this.state.isStandalone = true;
      this.emit();
    });

    if ('serviceWorker' in navigator) {
      void this.registerServiceWorker();
    }
  }

  async registerServiceWorker(): Promise<void> {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    try {
      const reg = await navigator.serviceWorker.register('/service-worker.js', { scope: '/' });
      this.registration = reg;
      this.state.swRegistered = true;
      this.state.swError = null;

      if (reg.waiting) {
        this.state.swUpdateAvailable = true;
      }

      reg.addEventListener('updatefound', () => {
        const installing = reg.installing;
        if (!installing) return;
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed' && navigator.serviceWorker.controller) {
            this.state.swUpdateAvailable = true;
            this.emit();
          }
        });
      });

      this.emit();
    } catch (err) {
      // Resilience: SW failure MUST NOT break app or clear IndexedDB queue
      this.state.swRegistered = false;
      this.state.swError =
        err instanceof Error
          ? `Service Worker gagal terdaftar: ${err.message}`
          : 'Service Worker gagal terdaftar.';
      this.emit();
    }
  }

  async applyServiceWorkerUpdate(): Promise<void> {
    if (!this.registration?.waiting) return;
    try {
      this.registration.waiting.postMessage({ type: 'SKIP_WAITING' });
      this.state.swUpdateAvailable = false;
      this.emit();
      window.location.reload();
    } catch (err) {
      this.state.swError =
        err instanceof Error
          ? `Gagal memperbarui Service Worker: ${err.message}`
          : 'Gagal memperbarui Service Worker.';
      this.emit();
    }
  }

  async promptInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
    if (!this.deferredPrompt) return 'unavailable';
    await this.deferredPrompt.prompt();
    const choice = await this.deferredPrompt.userChoice;
    this.deferredPrompt = null;
    this.state.canInstall = false;
    this.emit();
    return choice.outcome;
  }

  getState(): PwaState {
    return { ...this.state };
  }
}

export const pwaManager = new PwaManager();
