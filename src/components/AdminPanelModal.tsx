import React, { useCallback, useEffect, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Megaphone,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Unlock,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { BandId, CallsignRecord, RemoteStation } from '../types/radio';
import { GROUP_OPTIONS } from './HeaderBar';

interface AdminPanelModalProps {
  open: boolean;
  adminToken: string | null;
  onSetAdminToken: (token: string | null) => void;
  onClose: () => void;
}

interface BlockedEntry {
  callsign: string;
  reason: string;
  blockedAt: string;
  blockedBy: string;
}

type ModerationMode = 'disconnect' | 'remove' | 'block';

const BAND_CHOICES: BandId[] = ['10m', '12m', '15m', '17m', '20m', '30m', '40m', '60m', '80m', '160m'];

const SUPPORTS_CSS_TEXT_SECURITY =
  typeof CSS !== 'undefined' &&
  typeof CSS.supports === 'function' &&
  CSS.supports('-webkit-text-security', 'disc');

export const AdminPanelModal: React.FC<AdminPanelModalProps> = ({
  open,
  adminToken,
  onSetAdminToken,
  onClose,
}) => {
  const [requiredOperator, setRequiredOperator] = useState('ZS1AR');
  const [operatorInput, setOperatorInput] = useState('ZS1AR');
  const [passwordInput, setPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [statusLoaded, setStatusLoaded] = useState(false);
  const [requiresSetup, setRequiresSetup] = useState(false);
  const [authSource, setAuthSource] = useState<'env' | 'claimed' | 'unconfigured'>('unconfigured');
  const [authError, setAuthError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const [activeStations, setActiveStations] = useState<RemoteStation[]>([]);
  const [registry, setRegistry] = useState<CallsignRecord[]>([]);
  const [bannedCallsigns, setBannedCallsigns] = useState<string[]>([]);
  const [blockedEntries, setBlockedEntries] = useState<BlockedEntry[]>([]);
  const [assistDrafts, setAssistDrafts] = useState<
    Record<string, { callsign: string; groupId: string; band: BandId; message: string }>
  >({});
  const [bulletinText, setBulletinText] = useState('');
  const [bulletinGroup, setBulletinGroup] = useState<string>('all');
  const [moderationCallsign, setModerationCallsign] = useState('');
  const [moderationReason, setModerationReason] = useState('');
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [showChangePassword, setShowChangePassword] = useState(false);
  const [currentPassInput, setCurrentPassInput] = useState('');
  const [newPassInput, setNewPassInput] = useState('');

  const fetchStatusAndMembers = useCallback(
    async (tokenToUse: string | null, silent = false) => {
      if (!silent) setRefreshing(true);
      try {
        const statusRes = await fetch('/api/admin/status', { cache: 'no-store' });
        if (statusRes.ok) {
          const s = (await statusRes.json()) as {
            requiredOperator?: string;
            requiresSetup?: boolean;
            authSource?: 'env' | 'claimed' | 'unconfigured';
          };
          if (s.requiredOperator) {
            setRequiredOperator(s.requiredOperator);
            setOperatorInput((prev) => (prev === 'ZS1AR' || !prev ? s.requiredOperator! : prev));
          }
          setRequiresSetup(Boolean(s.requiresSetup));
          if (s.authSource) setAuthSource(s.authSource);
          setStatusLoaded(true);
        }

        if (tokenToUse) {
          const memRes = await fetch('/api/admin/members', {
            headers: { Authorization: `Bearer ${tokenToUse}` },
            cache: 'no-store',
          });
          if (memRes.status === 401) {
            onSetAdminToken(null);
            setAuthError(`Admin session expired. Please sign in as ${requiredOperator} again.`);
            return;
          }
          if (memRes.ok) {
            const data = (await memRes.json()) as {
              activeStations?: RemoteStation[];
              registry?: CallsignRecord[];
              bannedCallsigns?: string[];
              blockedEntries?: BlockedEntry[];
            };
            const list = data.activeStations ?? [];
            const bannedList = data.bannedCallsigns ?? [];
            setActiveStations(list);
            setRegistry(data.registry ?? []);
            setBannedCallsigns(bannedList);
            setBlockedEntries(
              data.blockedEntries ??
                bannedList.map((call) => ({
                  callsign: call,
                  reason: `Blocked by ${requiredOperator} Net Control`,
                  blockedAt: '',
                  blockedBy: requiredOperator,
                }))
            );
            setAssistDrafts((prev) => {
              const next: Record<
                string,
                { callsign: string; groupId: string; band: BandId; message: string }
              > = {};
              for (const st of list) {
                next[st.id] = prev[st.id] ?? {
                  callsign: st.callsign,
                  groupId: st.groupId,
                  band: st.band,
                  message: '',
                };
              }
              return next;
            });
          } else {
            const errBody = (await memRes.json().catch(() => ({}))) as { error?: string };
            setActionError(errBody.error || 'Failed to load connected members.');
          }
        }
      } catch {
        if (!silent) {
          setActionError('Unable to reach Net Control server.');
        }
      } finally {
        if (!silent) setRefreshing(false);
      }
    },
    [onSetAdminToken, requiredOperator]
  );

  useEffect(() => {
    if (!open) return;
    setAuthError(null);
    setActionError(null);
    void fetchStatusAndMembers(adminToken, false);
  }, [open, adminToken, fetchStatusAndMembers]);

  // Keep member list fresh while unlocked
  useEffect(() => {
    if (!open || !adminToken) return;
    const timer = window.setInterval(() => {
      void fetchStatusAndMembers(adminToken, true);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [open, adminToken, fetchStatusAndMembers]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleAuthSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (loading || !passwordInput) return;
    setAuthError(null);
    setActionMsg(null);
    setActionError(null);
    setLoading(true);
    try {
      // Ensure we always submit against the server's current setup vs unlock state
      let isSetupMode = requiresSetup;
      if (!statusLoaded) {
        const stRes = await fetch('/api/admin/status', { cache: 'no-store' });
        if (stRes.ok) {
          const s = (await stRes.json()) as {
            requiresSetup?: boolean;
            authSource?: 'env' | 'claimed' | 'unconfigured';
          };
          isSetupMode = Boolean(s.requiresSetup);
          setRequiresSetup(isSetupMode);
          if (s.authSource) setAuthSource(s.authSource);
          setStatusLoaded(true);
        }
      }

      const endpoint = isSetupMode ? '/api/admin/setup' : '/api/admin/unlock';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operatorCallsign: operatorInput.trim().toUpperCase(),
          passcode: passwordInput,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { token?: string; error?: string };
      if (!res.ok || !data.token) {
        if (res.status === 409) {
          setRequiresSetup(false);
        } else if (res.status === 412) {
          setRequiresSetup(true);
        }
        setAuthError(data.error || 'Authentication failed.');
        return;
      }
      setPasswordInput('');
      setRequiresSetup(false);
      setActionMsg(`${requiredOperator} Net Control Console unlocked.`);
      onSetAdminToken(data.token);
    } catch {
      setAuthError('Unable to reach server.');
    } finally {
      setLoading(false);
    }
  };

  const handleLockConsole = async () => {
    const token = adminToken;
    onSetAdminToken(null);
    setActionMsg(null);
    setActionError(null);
    setShowChangePassword(false);
    if (token) {
      try {
        await fetch('/api/admin/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        // Best-effort revocation
      }
    }
  };

  const handleAssistMember = async (station: RemoteStation) => {
    if (!adminToken) return;
    const draft = assistDrafts[station.id] ?? {
      callsign: station.callsign,
      groupId: station.groupId,
      band: station.band,
      message: '',
    };
    setActionMsg(null);
    setActionError(null);
    try {
      const res = await fetch('/api/admin/assist', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          stationId: station.id,
          currentCallsign: station.callsign,
          newCallsign: draft.callsign,
          newGroupId: draft.groupId,
          newBand: draft.band !== station.band ? draft.band : undefined,
          message:
            draft.message.trim() ||
            `${requiredOperator} updated your station (${draft.callsign}) to assist you.`,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.status === 401) {
        onSetAdminToken(null);
        setAuthError('Admin session expired. Please sign in again.');
        return;
      }
      if (!res.ok) {
        setActionError(data.error || 'Unable to assist station.');
        void fetchStatusAndMembers(adminToken, true);
        return;
      }
      setAssistDrafts((prev) => ({
        ...prev,
        [station.id]: { ...draft, message: '' },
      }));
      setActionMsg(`Assisted station ${draft.callsign}.`);
      void fetchStatusAndMembers(adminToken, true);
    } catch {
      setActionError('Network error while assisting station.');
    }
  };

  const handleSendBulletin = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!adminToken || !bulletinText.trim()) return;
    setActionMsg(null);
    setActionError(null);
    try {
      const res = await fetch('/api/admin/announce', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          message: bulletinText.trim(),
          groupId: bulletinGroup,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        deliveredCount?: number;
        error?: string;
      };
      if (res.status === 401) {
        onSetAdminToken(null);
        setAuthError('Admin session expired. Please sign in again.');
        return;
      }
      if (!res.ok) {
        setActionError(data.error || 'Failed to send Net Control bulletin.');
        return;
      }
      setBulletinText('');
      setActionMsg(
        `Net Control bulletin delivered to ${data.deliveredCount ?? 0} connected station(s).`
      );
    } catch {
      setActionError('Network error while broadcasting bulletin.');
    }
  };

  const handleModerateMember = async (
    target: { id?: string; callsign: string },
    mode: ModerationMode,
    customReason?: string
  ) => {
    if (!adminToken) return;
    const cleanedCallsign = target.callsign
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9/]/g, '')
      .slice(0, 12);
    if (!cleanedCallsign && !target.id) {
      setActionError('Enter a callsign to remove or block.');
      return;
    }
    setActionMsg(null);
    setActionError(null);
    const defaultReason =
      mode === 'block'
        ? `Blocked from program by ${requiredOperator} Net Control`
        : mode === 'remove'
        ? `Removed from program by ${requiredOperator} Net Control`
        : `Disconnected by ${requiredOperator} Net Control`;
    try {
      const res = await fetch('/api/admin/remove', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          stationId: target.id ?? '',
          callsign: cleanedCallsign,
          mode,
          banCallsign: mode === 'block',
          reason: customReason?.trim() || defaultReason,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        callsign?: string;
        bannedCallsigns?: string[];
        blockedEntries?: BlockedEntry[];
      };
      if (res.status === 401) {
        onSetAdminToken(null);
        setAuthError('Admin session expired. Please sign in again.');
        return;
      }
      if (!res.ok) {
        setActionError(data.error || `Failed to ${mode} ${cleanedCallsign || 'station'}.`);
        return;
      }
      const displayCall = data.callsign || cleanedCallsign;
      if (data.bannedCallsigns) setBannedCallsigns(data.bannedCallsigns);
      if (data.blockedEntries) setBlockedEntries(data.blockedEntries);
      if (mode === 'block') {
        setActionMsg(`Removed and blocked ${displayCall} from the program.`);
      } else if (mode === 'remove') {
        setActionMsg(`Removed ${displayCall} from active stations and registry.`);
      } else {
        setActionMsg(`Disconnected ${displayCall}.`);
      }
      void fetchStatusAndMembers(adminToken, true);
    } catch {
      setActionError('Network error while moderating station.');
    }
  };

  const handleManualModeration = async (mode: 'remove' | 'block') => {
    const cleaned = moderationCallsign
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9/]/g, '')
      .slice(0, 12);
    if (cleaned.length < 2) {
      setActionError('Enter a valid callsign (at least 2 characters) to remove or block.');
      return;
    }
    const reason = moderationReason.trim();
    await handleModerateMember({ callsign: cleaned }, mode, reason || undefined);
    setModerationCallsign('');
    setModerationReason('');
  };

  const handleUnban = async (callsign: string) => {
    if (!adminToken) return;
    setActionMsg(null);
    setActionError(null);
    try {
      const res = await fetch('/api/admin/unban', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ callsign }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        bannedCallsigns?: string[];
        blockedEntries?: BlockedEntry[];
      };
      if (res.status === 401) {
        onSetAdminToken(null);
        setAuthError('Admin session expired. Please sign in again.');
        return;
      }
      if (!res.ok) {
        setActionError(data.error || `Failed to restore ${callsign}.`);
        return;
      }
      if (data.bannedCallsigns) setBannedCallsigns(data.bannedCallsigns);
      if (data.blockedEntries) setBlockedEntries(data.blockedEntries);
      setActionMsg(`Unblocked and restored callsign ${callsign}.`);
      void fetchStatusAndMembers(adminToken, true);
    } catch {
      setActionError('Network error while restoring callsign.');
    }
  };

  const handleChangePassword = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!adminToken || !currentPassInput || newPassInput.trim().length < 6) return;
    setActionMsg(null);
    setActionError(null);
    try {
      const res = await fetch('/api/admin/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          currentPasscode: currentPassInput,
          newPasscode: newPassInput,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.status === 401 && data.error?.includes('authentication')) {
        onSetAdminToken(null);
        setAuthError('Admin session expired. Please sign in again.');
        return;
      }
      if (!res.ok) {
        setActionError(data.error || 'Failed to update admin password.');
        return;
      }
      setCurrentPassInput('');
      setNewPassInput('');
      setShowChangePassword(false);
      setActionMsg(`${requiredOperator} admin password updated and saved.`);
    } catch {
      setActionError('Network error while updating password.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-modal-title"
      data-testid="admin-panel-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sdr-panel rounded-lg max-w-3xl w-full max-h-[90dvh] overflow-y-auto p-5 flex flex-col gap-4">
        <div className="flex items-center justify-between border-b border-[#1d2c3f] pb-3 gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldCheck className="w-5 h-5 text-rose-400 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 id="admin-modal-title" className="font-display text-lg font-bold text-white">
                  {requiredOperator} Net Control Admin Console
                </h2>
                {adminToken && (
                  <span
                    data-testid="admin-unlocked-badge"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-emerald-400/50 bg-emerald-500/15 text-[10.5px] font-mono-tabular font-semibold text-emerald-300"
                  >
                    <Unlock className="w-3 h-3" aria-hidden="true" />
                    <span>Unlocked</span>
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400">
                Restricted strictly to operator <span className="font-mono-tabular text-rose-300">{requiredOperator}</span> to assist, announce, or moderate members.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {adminToken && (
              <button
                type="button"
                onClick={() => void handleLockConsole()}
                data-testid="admin-lock-btn"
                className="px-2.5 py-1 rounded border border-[#24364d] text-xs text-slate-300 hover:text-white hover:border-rose-400/60 cursor-pointer"
              >
                Lock Console
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded border border-[#24364d] text-slate-300 hover:text-white cursor-pointer"
              aria-label="Close Admin Panel"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {!adminToken ? (
          <div
            role="group"
            aria-label={`Unlock ${requiredOperator} Console`}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !loading && passwordInput) {
                e.preventDefault();
                void handleAuthSubmit();
              }
            }}
            className="sdr-bezel rounded-md p-4 flex flex-col gap-3 max-w-md mx-auto w-full"
          >
            <div className="flex items-center gap-2 text-xs font-display font-semibold uppercase tracking-wider text-rose-300">
              <Lock className="w-4 h-4" aria-hidden="true" />
              <span>
                {!statusLoaded
                  ? 'Checking Admin Console Status...'
                  : requiresSetup
                  ? `Initialize ${requiredOperator} Access Key`
                  : `Unlock ${requiredOperator} Console`}
              </span>
            </div>

            {statusLoaded && requiresSetup && (
              <p className="text-[11px] text-amber-200 leading-relaxed">
                First-time setup: choose a server-side access key (6–64 characters) for{' '}
                <strong>{requiredOperator}</strong>, or configure <code>ADMIN_PASSCODE</code> in Secrets.
              </p>
            )}

            {statusLoaded && !requiresSetup && (
              <p className="text-[11px] text-slate-400 leading-relaxed">
                {authSource === 'env'
                  ? `Enter the ADMIN_PASSCODE configured in Secrets for ${requiredOperator}.`
                  : `Enter your claimed ${requiredOperator} Net Control access key.`}
              </p>
            )}

            {authError && (
              <div
                data-testid="admin-auth-error"
                className="px-3 py-2 rounded border border-rose-400/60 bg-rose-500/15 text-xs text-rose-200"
              >
                {authError}
              </div>
            )}

            <div>
              <label htmlFor="admin-callsign-field" className="block text-xs text-slate-300 mb-1">
                Authorized Operator Callsign
              </label>
              <input
                id="admin-callsign-field"
                data-testid="admin-operator-input"
                type="text"
                name="admin-operator-callsign"
                value={operatorInput}
                onChange={(e) => setOperatorInput(e.target.value.toUpperCase())}
                autoComplete="off"
                aria-autocomplete="none"
                spellCheck={false}
                data-lpignore="true"
                data-1p-ignore="true"
                data-bwignore="true"
                data-form-type="other"
                className="w-full px-3 py-1.5 rounded border border-[#24364d] bg-[#080d14] font-mono-tabular text-sm text-sky-300 uppercase"
              />
            </div>

            <div>
              <label htmlFor="admin-access-key" className="block text-xs text-slate-300 mb-1">
                {requiredOperator} Access Key
              </label>
              <div className="relative">
                <input
                  id="admin-access-key"
                  data-testid="admin-password-input"
                  type={SUPPORTS_CSS_TEXT_SECURITY ? 'text' : showPassword ? 'text' : 'password'}
                  name="admin-console-key"
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder={
                    requiresSetup
                      ? `Choose ${requiredOperator} access key (min 6 chars)`
                      : `Enter ${requiredOperator} access key`
                  }
                  autoComplete="off"
                  aria-autocomplete="none"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  data-lpignore="true"
                  data-1p-ignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  className={`w-full px-3 py-1.5 pr-9 rounded border border-[#24364d] bg-[#080d14] font-mono-tabular text-sm text-white ${
                    SUPPORTS_CSS_TEXT_SECURITY && !showPassword ? 'masked-secret-input' : ''
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide access key' : 'Show access key'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleAuthSubmit()}
              disabled={loading || !passwordInput}
              data-testid="admin-login-submit"
              className="py-2 rounded bg-rose-600 hover:bg-rose-500 text-white font-display font-bold text-xs uppercase tracking-wider cursor-pointer disabled:opacity-50"
            >
              {loading
                ? 'Verifying...'
                : requiresSetup
                ? 'Claim & Unlock Admin'
                : 'Unlock Admin Console'}
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-4" data-testid="admin-unlocked-content">
            {actionMsg && (
              <div
                data-testid="admin-action-msg"
                className="flex items-center gap-2 px-3 py-1.5 rounded border border-emerald-400/50 bg-emerald-500/15 text-xs font-mono-tabular text-emerald-200"
              >
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{actionMsg}</span>
              </div>
            )}

            {actionError && (
              <div
                data-testid="admin-action-error"
                className="px-3 py-1.5 rounded border border-rose-400/60 bg-rose-500/15 text-xs text-rose-200"
              >
                {actionError}
              </div>
            )}

            {/* Net Control Bulletin Broadcast */}
            <div
              role="group"
              aria-label="Net Control Bulletin Broadcast"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && bulletinText.trim()) {
                  e.preventDefault();
                  void handleSendBulletin();
                }
              }}
              className="sdr-bezel rounded-md p-2.5 border border-[#1f3147] flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
            >
              <div className="flex items-center gap-1.5 text-[11px] font-display font-semibold uppercase tracking-wider text-sky-300 shrink-0">
                <Megaphone className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Net Bulletin</span>
              </div>
              <select
                value={bulletinGroup}
                onChange={(e) => setBulletinGroup(e.target.value)}
                aria-label="Bulletin Target Group"
                className="px-2 py-1 rounded border border-[#24364d] bg-[#060b12] text-[11px] text-slate-200 shrink-0"
              >
                <option value="all">All Rooms</option>
                {GROUP_OPTIONS.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.label}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={bulletinText}
                onChange={(e) => setBulletinText(e.target.value)}
                data-testid="admin-bulletin-input"
                placeholder="Broadcast live Net Control notice to connected stations..."
                maxLength={180}
                className="flex-1 px-2.5 py-1 rounded border border-[#24364d] bg-[#060b12] text-xs text-slate-100"
              />
              <button
                type="button"
                onClick={() => void handleSendBulletin()}
                disabled={!bulletinText.trim()}
                data-testid="admin-bulletin-send"
                className="px-3 py-1 rounded border border-sky-400/60 bg-sky-500/20 hover:bg-sky-500 hover:text-slate-950 text-[11px] font-display font-bold uppercase text-sky-200 cursor-pointer disabled:opacity-40 shrink-0"
              >
                Send
              </button>
            </div>

            {/* Direct Remove / Block Operator Control */}
            <div
              role="group"
              aria-label="Remove or Block Operator Callsign"
              data-testid="admin-remove-block-bar"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && moderationCallsign.trim().length >= 2) {
                  e.preventDefault();
                  void handleManualModeration('block');
                }
              }}
              className="sdr-bezel rounded-md p-2.5 border border-rose-500/35 flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
            >
              <div className="flex items-center gap-1.5 text-[11px] font-display font-semibold uppercase tracking-wider text-rose-300 shrink-0">
                <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Remove / Block</span>
              </div>
              <input
                type="text"
                value={moderationCallsign}
                onChange={(e) => setModerationCallsign(e.target.value.toUpperCase())}
                data-testid="admin-block-callsign-input"
                placeholder="Callsign (e.g. 26HR005)"
                maxLength={12}
                autoComplete="off"
                spellCheck={false}
                className="sm:w-36 px-2.5 py-1 rounded border border-[#24364d] bg-[#060b12] font-mono-tabular text-xs text-white uppercase"
              />
              <input
                type="text"
                value={moderationReason}
                onChange={(e) => setModerationReason(e.target.value)}
                data-testid="admin-block-reason-input"
                placeholder="Reason (optional)..."
                maxLength={120}
                autoComplete="off"
                className="flex-1 px-2.5 py-1 rounded border border-[#24364d] bg-[#060b12] text-xs text-slate-100"
              />
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleManualModeration('remove')}
                  disabled={moderationCallsign.trim().length < 2}
                  data-testid="admin-manual-remove-btn"
                  className="flex items-center justify-center gap-1 px-2.5 py-1 rounded border border-amber-400/60 bg-amber-500/15 hover:bg-amber-500/35 text-[11px] font-display font-bold uppercase text-amber-200 cursor-pointer disabled:opacity-40"
                >
                  <Trash2 className="w-3 h-3" aria-hidden="true" />
                  <span>Remove</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleManualModeration('block')}
                  disabled={moderationCallsign.trim().length < 2}
                  data-testid="admin-manual-block-btn"
                  className="flex items-center justify-center gap-1 px-2.5 py-1 rounded border border-rose-400/70 bg-rose-500/25 hover:bg-rose-600 text-[11px] font-display font-bold uppercase text-rose-100 hover:text-white cursor-pointer disabled:opacity-40"
                >
                  <Ban className="w-3 h-3" aria-hidden="true" />
                  <span>Block</span>
                </button>
              </div>
            </div>

            {/* Connected Members Management */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-display font-semibold uppercase tracking-wider text-sky-300 flex items-center gap-1.5">
                  <Users className="w-4 h-4" aria-hidden="true" />
                  Connected Members ({activeStations.length})
                </span>
                <div className="flex items-center gap-2">
                  {authSource === 'claimed' && (
                    <button
                      type="button"
                      onClick={() => setShowChangePassword((prev) => !prev)}
                      className="flex items-center gap-1 px-2 py-0.5 rounded border border-[#24364d] text-[11px] text-slate-300 hover:text-white cursor-pointer"
                    >
                      <KeyRound className="w-3 h-3" aria-hidden="true" />
                      <span>Access Key</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void fetchStatusAndMembers(adminToken, false)}
                    className="flex items-center gap-1 px-2 py-0.5 rounded border border-[#24364d] text-[11px] text-slate-300 hover:text-white cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
                    <span>Refresh</span>
                  </button>
                </div>
              </div>

              {showChangePassword && authSource === 'claimed' && (
                <div
                  role="group"
                  aria-label={`Update ${requiredOperator} Access Key`}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && currentPassInput && newPassInput.trim().length >= 6) {
                      e.preventDefault();
                      void handleChangePassword();
                    }
                  }}
                  className="sdr-bezel rounded-md p-2.5 border border-amber-400/35 grid grid-cols-1 sm:grid-cols-3 gap-2 items-center"
                >
                  <input
                    type={SUPPORTS_CSS_TEXT_SECURITY ? 'text' : 'password'}
                    name="admin-current-key"
                    value={currentPassInput}
                    onChange={(e) => setCurrentPassInput(e.target.value)}
                    placeholder="Current access key"
                    autoComplete="off"
                    aria-autocomplete="none"
                    spellCheck={false}
                    data-lpignore="true"
                    data-1p-ignore="true"
                    data-bwignore="true"
                    data-form-type="other"
                    className={`px-2 py-1 rounded border border-[#24364d] bg-[#060b12] text-xs text-white ${
                      SUPPORTS_CSS_TEXT_SECURITY ? 'masked-secret-input' : ''
                    }`}
                  />
                  <input
                    type={SUPPORTS_CSS_TEXT_SECURITY ? 'text' : 'password'}
                    name="admin-next-key"
                    value={newPassInput}
                    onChange={(e) => setNewPassInput(e.target.value)}
                    placeholder="New access key (min 6 chars)"
                    autoComplete="off"
                    aria-autocomplete="none"
                    spellCheck={false}
                    data-lpignore="true"
                    data-1p-ignore="true"
                    data-bwignore="true"
                    data-form-type="other"
                    className={`px-2 py-1 rounded border border-[#24364d] bg-[#060b12] text-xs text-white ${
                      SUPPORTS_CSS_TEXT_SECURITY ? 'masked-secret-input' : ''
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => void handleChangePassword()}
                    disabled={!currentPassInput || newPassInput.trim().length < 6}
                    className="px-2.5 py-1 rounded border border-amber-400/60 bg-amber-500/20 hover:bg-amber-500/35 text-xs font-display font-bold uppercase text-amber-200 cursor-pointer disabled:opacity-40"
                  >
                    Update Key
                  </button>
                </div>
              )}

              <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                {activeStations.length === 0 ? (
                  <div className="sdr-bezel rounded-md p-3 text-xs text-slate-400 text-center">
                    No active stations connected right now.
                  </div>
                ) : (
                  activeStations.map((st) => {
                    const draft = assistDrafts[st.id] ?? {
                      callsign: st.callsign,
                      groupId: st.groupId,
                      band: st.band,
                      message: '',
                    };
                    const isSelfAdmin = st.callsign === requiredOperator;
                    return (
                      <div
                        key={st.id}
                        className="sdr-bezel rounded-md p-2.5 flex flex-col gap-2 border border-[#1f3147]"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono-tabular">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-sky-300">{st.callsign}</span>
                            <span className="text-slate-400">
                              {st.band} {(st.frequencyHz / 1_000_000).toFixed(3)} {st.mode} · {st.qth.grid}
                            </span>
                          </div>
                          {!isSelfAdmin && (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  void handleModerateMember({ id: st.id, callsign: st.callsign }, 'disconnect')
                                }
                                className="px-2 py-0.5 rounded border border-slate-500/60 bg-slate-700/30 hover:bg-slate-600/50 text-[10.5px] text-slate-200 cursor-pointer"
                              >
                                Disconnect
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void handleModerateMember({ id: st.id, callsign: st.callsign }, 'remove')
                                }
                                className="flex items-center gap-1 px-2 py-0.5 rounded border border-amber-400/60 bg-amber-500/15 hover:bg-amber-500/30 text-[10.5px] text-amber-200 cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" aria-hidden="true" />
                                <span>Remove</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void handleModerateMember({ id: st.id, callsign: st.callsign }, 'block')
                                }
                                className="flex items-center gap-1 px-2 py-0.5 rounded border border-rose-400/70 bg-rose-500/25 hover:bg-rose-600 text-[10.5px] text-rose-100 hover:text-white cursor-pointer"
                              >
                                <Ban className="w-3 h-3" aria-hidden="true" />
                                <span>Block</span>
                              </button>
                            </div>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-5 gap-1.5 items-center">
                          <input
                            type="text"
                            value={draft.callsign}
                            onChange={(e) =>
                              setAssistDrafts((p) => ({
                                ...p,
                                [st.id]: { ...draft, callsign: e.target.value.toUpperCase() },
                              }))
                            }
                            aria-label={`Assign callsign for ${st.callsign}`}
                            className="px-2 py-1 rounded border border-[#24364d] bg-[#060b12] font-mono-tabular text-[11px] text-white uppercase"
                          />
                          <select
                            value={draft.groupId}
                            onChange={(e) =>
                              setAssistDrafts((p) => ({
                                ...p,
                                [st.id]: { ...draft, groupId: e.target.value },
                              }))
                            }
                            aria-label={`Move group for ${st.callsign}`}
                            className="px-2 py-1 rounded border border-[#24364d] bg-[#060b12] text-[11px] text-slate-200"
                          >
                            {GROUP_OPTIONS.map((g) => (
                              <option key={g.id} value={g.id}>
                                {g.label}
                              </option>
                            ))}
                          </select>
                          <select
                            value={draft.band}
                            onChange={(e) =>
                              setAssistDrafts((p) => ({
                                ...p,
                                [st.id]: { ...draft, band: e.target.value as BandId },
                              }))
                            }
                            aria-label={`Tune band for ${st.callsign}`}
                            className="px-2 py-1 rounded border border-[#24364d] bg-[#060b12] font-mono-tabular text-[11px] text-slate-200"
                          >
                            {BAND_CHOICES.map((b) => (
                              <option key={b} value={b}>
                                {b}
                              </option>
                            ))}
                          </select>
                          <input
                            type="text"
                            value={draft.message}
                            onChange={(e) =>
                              setAssistDrafts((p) => ({
                                ...p,
                                [st.id]: { ...draft, message: e.target.value },
                              }))
                            }
                            placeholder="Assist message..."
                            className="px-2 py-1 rounded border border-[#24364d] bg-[#060b12] text-[11px] text-slate-200"
                          />
                          <button
                            type="button"
                            onClick={() => void handleAssistMember(st)}
                            className="flex items-center justify-center gap-1 px-2 py-1 rounded border border-emerald-400/60 bg-emerald-500/20 hover:bg-emerald-500 hover:text-slate-950 text-[11px] font-display font-bold uppercase text-emerald-200 cursor-pointer"
                          >
                            <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Assist</span>
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Registered Members + Removed/Banned List */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="sdr-bezel rounded-md p-2.5 flex flex-col gap-1.5">
                <span className="font-display font-semibold uppercase tracking-wider text-slate-300">
                  Registered Call Signs ({registry.length})
                </span>
                <div className="max-h-28 overflow-y-auto space-y-1 font-mono-tabular text-[11px]">
                  {registry.map((r) => (
                    <div key={r.id} className="flex items-center justify-between gap-2">
                      <span className="text-sky-300 truncate">
                        {r.callsign} ({r.type})
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-slate-400">{r.countryName}</span>
                        {r.callsign !== requiredOperator && (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                void handleModerateMember({ callsign: r.callsign }, 'remove')
                              }
                              className="text-amber-300 hover:text-amber-200 hover:underline cursor-pointer"
                            >
                              Remove
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void handleModerateMember({ callsign: r.callsign }, 'block')
                              }
                              className="text-rose-300 hover:text-rose-200 hover:underline cursor-pointer"
                            >
                              Block
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="sdr-bezel rounded-md p-2.5 flex flex-col gap-1.5">
                <span className="font-display font-semibold uppercase tracking-wider text-rose-300">
                  Blocked Call Signs ({blockedEntries.length || bannedCallsigns.length})
                </span>
                <div
                  data-testid="admin-blocked-list"
                  className="max-h-28 overflow-y-auto space-y-1.5 font-mono-tabular text-[11px]"
                >
                  {blockedEntries.length === 0 ? (
                    <span className="text-slate-500">None</span>
                  ) : (
                    blockedEntries.map((entry) => (
                      <div key={entry.callsign} className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-rose-300 font-semibold">{entry.callsign}</div>
                          {entry.reason && (
                            <div className="text-[10px] text-slate-400 truncate">
                              {entry.reason}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          data-testid={`admin-unblock-${entry.callsign}`}
                          onClick={() => void handleUnban(entry.callsign)}
                          className="text-sky-300 hover:text-sky-200 hover:underline cursor-pointer shrink-0"
                        >
                          Unblock
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
