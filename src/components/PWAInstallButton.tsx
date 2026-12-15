import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  MonitorDown,
  Share,
  WifiOff,
  X,
} from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';
import { getInstallButtonLabel, shouldShowInstallControl } from '../utils/pwaInstall';

export const PWAInstallButton: React.FC = () => {
  const { env, isInstalled, isInstallable, readiness, refreshReadiness, install } = usePWAInstall();
  const [showModal, setShowModal] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  useEffect(() => {
    if (!showModal) return;
    void refreshReadiness();
  }, [showModal, refreshReadiness]);

  useEffect(() => {
    if (!showModal) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowModal(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showModal]);

  if (!shouldShowInstallControl(env) || isInstalled) {
    return null;
  }

  const label = getInstallButtonLabel(env, isInstallable);

  const handlePrimaryClick = async () => {
    if (isInstallable) {
      const outcome = await install();
      if (outcome === 'unavailable') {
        setShowModal(true);
      }
      return;
    }
    setShowModal(true);
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      setCopiedUrl(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handlePrimaryClick}
        data-testid="pwa-install-btn"
        className="flex items-center gap-1 px-1.5 py-0.5 rounded border border-cyan-400/45 bg-cyan-500/10 hover:bg-cyan-500/20 text-[10px] font-medium text-cyan-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        title={
          isInstallable
            ? 'Install Aurora 100W SDR as a standalone landscape app'
            : 'Install Aurora 100W SDR in landscape view'
        }
        aria-label="Install Aurora 100W SDR in landscape view"
      >
        <MonitorDown className="w-3 h-3" aria-hidden="true" />
        <span>{label}</span>
      </button>

      {showModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-modal-title"
          data-testid="pwa-install-modal"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowModal(false);
          }}
        >
          <div className="w-full max-w-md rounded-xl border border-[#24374f] bg-[#0b121e] text-slate-100 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-[#1c2c40] bg-[#090e17]">
              <div className="flex items-center gap-2.5">
                <img
                  src="/pwa-192x192.png"
                  alt="Aurora 100W SDR App Icon"
                  className="w-8 h-8 rounded-lg border border-sky-400/30"
                />
                <div>
                  <h2
                    id="pwa-install-modal-title"
                    className="font-display text-sm font-bold tracking-wide uppercase text-slate-100"
                  >
                    Install Aurora 100W SDR
                  </h2>
                  <p className="text-[11px] text-slate-400">
                    {env.platform === 'android'
                      ? 'Standalone Android app — launches in Landscape view'
                      : env.isIos
                        ? 'Home Screen app for iPhone / iPad — Landscape view'
                        : env.platform === 'macos-desktop'
                          ? 'Standalone macOS desktop app — Landscape console'
                          : 'Standalone app — installs in Landscape view'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                aria-label="Close install dialog"
                className="p-1 rounded border border-[#22344a] bg-[#0e1623] text-slate-400 hover:text-white hover:border-sky-400/50 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3.5 text-xs">
              {isInstallable ? (
                <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 p-3 space-y-2.5">
                  <p className="text-emerald-200 leading-relaxed">
                    Your browser is ready to install Aurora 100W SDR as a standalone app configured
                    to open directly in <strong>Landscape view</strong>.
                  </p>
                  <button
                    type="button"
                    onClick={async () => {
                      const outcome = await install();
                      if (outcome === 'accepted') setShowModal(false);
                    }}
                    data-testid="pwa-install-confirm-btn"
                    className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border border-emerald-400/60 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-100 font-semibold transition-colors cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Install App (Landscape)</span>
                  </button>
                </div>
              ) : env.isIos ? (
                <div className="rounded-lg border border-[#22344a] bg-[#0e1726] p-3 space-y-2">
                  <div className="flex items-center gap-1.5 font-semibold text-sky-300">
                    <Share className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Install on iPhone or iPad (Safari)</span>
                  </div>
                  <ol className="list-decimal list-inside space-y-1 text-slate-300 leading-relaxed">
                    <li>Tap the <strong>Share</strong> icon in the Safari toolbar.</li>
                    <li>Scroll down and choose <strong>Add to Home Screen</strong>.</li>
                    <li>Tap <strong>Add</strong> — Aurora SDR opens full-screen in <strong>Landscape view</strong>.</li>
                  </ol>
                </div>
              ) : env.platform === 'android' ? (
                <div className="space-y-3">
                  {env.isInIframe && (
                    <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-2.5 space-y-2">
                      <p className="text-amber-200 leading-relaxed">
                        Open this app directly in a top-level <strong>Chrome</strong> or{' '}
                        <strong>Edge</strong> tab to install (embedded previews block install prompts).
                      </p>
                      <button
                        type="button"
                        onClick={handleCopyUrl}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-amber-400/45 bg-amber-500/15 hover:bg-amber-500/25 text-[11px] font-medium text-amber-100 transition-colors cursor-pointer"
                      >
                        <Copy className="w-3 h-3" aria-hidden="true" />
                        <span>{copiedUrl ? 'App URL Copied' : 'Copy App URL'}</span>
                      </button>
                    </div>
                  )}
                  <div className="rounded-lg border border-[#22344a] bg-[#0e1726] p-3 space-y-2">
                    <div className="font-semibold text-sky-300">
                      Install on Android (Chrome / Edge / Samsung Internet)
                    </div>
                    <ol className="list-decimal list-inside space-y-1 text-slate-300 leading-relaxed">
                      <li>Tap the <strong>⋮ Menu</strong> button in your browser toolbar.</li>
                      <li>Tap <strong>Install app</strong> (or <strong>Add to Home screen</strong>).</li>
                      <li>Confirm <strong>Install</strong> — the radio launches automatically in <strong>Landscape view</strong>.</li>
                    </ol>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  {env.isInIframe && (
                    <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-2.5 space-y-2">
                      <p className="text-amber-200 leading-relaxed">
                        Desktop installation requires opening this app in a top-level{' '}
                        <strong>Microsoft Edge</strong> or <strong>Google Chrome</strong> tab
                        (browsers block install prompts inside embedded previews).
                      </p>
                      <button
                        type="button"
                        onClick={handleCopyUrl}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-amber-400/45 bg-amber-500/15 hover:bg-amber-500/25 text-[11px] font-medium text-amber-100 transition-colors cursor-pointer"
                      >
                        <Copy className="w-3 h-3" aria-hidden="true" />
                        <span>{copiedUrl ? 'App URL Copied' : 'Copy App URL for Chrome / Edge'}</span>
                      </button>
                    </div>
                  )}

                  <div className="rounded-lg border border-[#22344a] bg-[#0e1726] p-3 space-y-2">
                    <div className="font-semibold text-sky-300">
                      Desktop — Microsoft Edge
                    </div>
                    <ol className="list-decimal list-inside space-y-1 text-slate-300 leading-relaxed">
                      <li>
                        Click the <strong>App Available</strong> icon in the right side of the
                        address bar, or open the <strong>⋯ Menu → Apps → Install Aurora 100W SDR</strong>.
                      </li>
                      <li>
                        Click <strong>Install</strong> to open as a standalone landscape desktop app.
                      </li>
                    </ol>
                  </div>

                  <div className="rounded-lg border border-[#22344a] bg-[#0e1726] p-3 space-y-2">
                    <div className="font-semibold text-sky-300">
                      Desktop — Google Chrome
                    </div>
                    <ol className="list-decimal list-inside space-y-1 text-slate-300 leading-relaxed">
                      <li>
                        Click the <strong>Install</strong> monitor icon on the right of the address
                        bar, or open <strong>⋮ Menu → Cast, save, and share → Install page as app…</strong>.
                      </li>
                      <li>
                        Confirm <strong>Install</strong> to create a standalone landscape shortcut.
                      </li>
                    </ol>
                  </div>
                </div>
              )}

              <div
                className="rounded-lg border border-[#1d2e42] bg-[#080f1a] px-3 py-2 flex items-center justify-between text-[11px]"
                data-testid="pwa-readiness-summary"
              >
                <span className="text-slate-400 font-medium">PWA Readiness</span>
                <div className="flex items-center gap-2.5">
                  <span
                    className={`inline-flex items-center gap-1 ${
                      readiness.manifestValid ? 'text-emerald-300' : 'text-slate-400'
                    }`}
                  >
                    <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                    <span>Manifest</span>
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 ${
                      readiness.landscapeManifest ? 'text-emerald-300' : 'text-slate-400'
                    }`}
                  >
                    <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                    <span>Landscape</span>
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 ${
                      readiness.serviceWorkerReady ? 'text-emerald-300' : 'text-slate-400'
                    }`}
                  >
                    <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                    <span>Service Worker</span>
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 px-4 py-2.5 border-t border-[#1c2c40] bg-[#090e17]">
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="px-3 py-1 rounded border border-[#273c56] bg-[#121d2d] hover:border-sky-400/60 text-xs font-medium text-slate-200 transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="pwa-offline-indicator"
      className="fixed bottom-3 right-3 z-50 flex items-center gap-2 rounded-lg border border-amber-500/50 bg-[#121722]/95 px-3 py-1.5 text-xs font-medium text-amber-200 shadow-lg backdrop-blur-sm"
    >
      <WifiOff className="w-3.5 h-3.5 text-amber-400 shrink-0" aria-hidden="true" />
      <span>Offline — Cached SDR UI active (VOIP reconnects when online)</span>
    </div>
  );
};
