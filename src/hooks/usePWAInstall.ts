import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  detectInstallEnvironment,
  InstallEnvironment,
  isInstalledStandaloneDisplay,
  isLandscapeManifestOrientation,
  validatePwaManifest,
} from '../utils/pwaInstall';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt(): Promise<void>;
}

declare global {
  interface Window {
    __AURORA_DEFERRED_INSTALL_PROMPT__?: BeforeInstallPromptEvent | null;
  }
}

export interface PwaReadinessStatus {
  secureContext: boolean;
  manifestValid: boolean;
  landscapeManifest: boolean;
  serviceWorkerReady: boolean;
  checked: boolean;
}

function readIsStandalone(): boolean {
  return isInstalledStandaloneDisplay();
}

function readIsInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function readCachedDeferredPrompt(): BeforeInstallPromptEvent | null {
  if (typeof window === 'undefined') return null;
  return window.__AURORA_DEFERRED_INSTALL_PROMPT__ ?? null;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(() =>
    readCachedDeferredPrompt()
  );
  const [isInstalled, setIsInstalled] = useState<boolean>(() => readIsStandalone());
  const [installOutcome, setInstallOutcome] = useState<'idle' | 'accepted' | 'dismissed'>('idle');
  const [readiness, setReadiness] = useState<PwaReadinessStatus>({
    secureContext: typeof window !== 'undefined' ? window.isSecureContext : false,
    manifestValid: false,
    landscapeManifest: false,
    serviceWorkerReady: false,
    checked: false,
  });

  const env: InstallEnvironment = useMemo(() => {
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    return detectInstallEnvironment(ua, isInstalled, readIsInIframe());
  }, [isInstalled]);

  useEffect(() => {
    // Sync any prompt that fired before React mounted
    const existingPrompt = readCachedDeferredPrompt();
    if (existingPrompt) {
      setDeferredPrompt(existingPrompt);
    }

    const onBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      const promptEvent = event as BeforeInstallPromptEvent;
      window.__AURORA_DEFERRED_INSTALL_PROMPT__ = promptEvent;
      setDeferredPrompt(promptEvent);
    };

    const onEarlyPromptCaptured = () => {
      const cached = readCachedDeferredPrompt();
      if (cached) {
        setDeferredPrompt(cached);
      }
    };

    const onAppInstalled = () => {
      window.__AURORA_DEFERRED_INSTALL_PROMPT__ = null;
      setIsInstalled(true);
      setDeferredPrompt(null);
      setInstallOutcome('accepted');
    };

    const mediaQuery = window.matchMedia?.('(display-mode: standalone)');
    const onDisplayModeChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        setIsInstalled(true);
        setDeferredPrompt(null);
      }
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    window.addEventListener('aurora:beforeinstallprompt', onEarlyPromptCaptured);
    window.addEventListener('appinstalled', onAppInstalled);
    window.addEventListener('aurora:appinstalled', onAppInstalled);
    mediaQuery?.addEventListener?.('change', onDisplayModeChange);

    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
      window.removeEventListener('aurora:beforeinstallprompt', onEarlyPromptCaptured);
      window.removeEventListener('appinstalled', onAppInstalled);
      window.removeEventListener('aurora:appinstalled', onAppInstalled);
      mediaQuery?.removeEventListener?.('change', onDisplayModeChange);
    };
  }, []);

  const refreshReadiness = useCallback(async () => {
    const secureContext = typeof window !== 'undefined' ? window.isSecureContext : false;

    let manifestValid = false;
    let landscapeManifest = false;
    try {
      const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
      const manifestHref = link?.href || '/manifest.webmanifest';
      const res = await fetch(manifestHref, { cache: 'no-cache' });
      if (res.ok) {
        const json = await res.json();
        manifestValid = validatePwaManifest(json).valid;
        landscapeManifest = isLandscapeManifestOrientation(json?.orientation);
      }
    } catch {
      manifestValid = false;
      landscapeManifest = false;
    }

    let serviceWorkerReady = false;
    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        serviceWorkerReady = regs.some(
          (reg) => Boolean(reg.active || reg.installing || reg.waiting)
        );
      }
    } catch {
      serviceWorkerReady = false;
    }

    setReadiness({
      secureContext,
      manifestValid,
      landscapeManifest,
      serviceWorkerReady,
      checked: true,
    });
  }, []);

  const install = useCallback(async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    const activePrompt = deferredPrompt ?? readCachedDeferredPrompt();
    if (!activePrompt) {
      return 'unavailable';
    }
    try {
      await activePrompt.prompt();
      const { outcome } = await activePrompt.userChoice;
      setInstallOutcome(outcome);
      if (outcome === 'accepted') {
        setIsInstalled(true);
      }
      window.__AURORA_DEFERRED_INSTALL_PROMPT__ = null;
      setDeferredPrompt(null);
      return outcome;
    } catch {
      window.__AURORA_DEFERRED_INSTALL_PROMPT__ = null;
      setDeferredPrompt(null);
      return 'unavailable';
    }
  }, [deferredPrompt]);

  return {
    env,
    isInstalled,
    isInstallable: (deferredPrompt !== null || readCachedDeferredPrompt() !== null) && !isInstalled,
    installOutcome,
    readiness,
    refreshReadiness,
    install,
  };
}

export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return isOnline;
}
