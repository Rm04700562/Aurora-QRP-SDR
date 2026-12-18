import React, { useEffect, useRef, useState } from 'react';
import { BookMarked, Check, Copy, Download, Key, Plus, Shield, ShieldCheck, Trash2, X } from 'lucide-react';
import { resolveGridForCallsign } from '../radio/digitalModes';
import { formatFrequencyMhz } from '../radio/physics';
import { BandId, CallsignRecord, QsoEntry, RadioMode, RemoteStation } from '../types/radio';

interface QsoLogModalProps {
  open: boolean;
  qsos: QsoEntry[];
  stationCallsign?: string;
  logbookOwnerSecret?: string;
  onRestoreLogbookSecret?: (secret: string) => boolean;
  currentBand: BandId;
  currentFrequencyHz: number;
  currentMode: RadioMode;
  currentPowerW: number;
  suggestedCallsign: string;
  suggestedGrid: string;
  knownStations?: RemoteStation[];
  callsignRecords?: CallsignRecord[];
  onAddQso: (entry: Omit<QsoEntry, 'id' | 'timestampUtc'>) => Promise<void>;
  onDeleteQso: (id: string) => Promise<void>;
  onClose: () => void;
}

export const QsoLogModal: React.FC<QsoLogModalProps> = ({
  open,
  qsos,
  stationCallsign,
  logbookOwnerSecret,
  onRestoreLogbookSecret,
  currentBand,
  currentFrequencyHz,
  currentMode,
  currentPowerW,
  suggestedCallsign,
  suggestedGrid,
  knownStations,
  callsignRecords,
  onAddQso,
  onDeleteQso,
  onClose,
}) => {
  const [callsign, setCallsign] = useState(suggestedCallsign || '');
  const [rstSent, setRstSent] = useState(currentMode === 'CW' ? '599' : '59');
  const [rstRcvd, setRstRcvd] = useState(currentMode === 'CW' ? '599' : '59');
  const [grid, setGrid] = useState(suggestedGrid || '');
  const [gridManuallyEdited, setGridManuallyEdited] = useState(false);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [showKeyManager, setShowKeyManager] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);
  const [restoreInput, setRestoreInput] = useState('');
  const [restoreMessage, setRestoreMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (!open) {
      setConfirmDeleteId(null);
      setShowKeyManager(false);
      setRestoreMessage(null);
    }
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!justOpened) return;
    const initCall = suggestedCallsign || '';
    const resolved =
      suggestedGrid ||
      (initCall ? resolveGridForCallsign(initCall, knownStations, callsignRecords) : '');
    setCallsign(initCall);
    setGrid(resolved);
    setGridManuallyEdited(false);
    setRstSent(currentMode === 'CW' || currentMode === 'RTTY' ? '599' : '59');
    setRstRcvd(currentMode === 'CW' || currentMode === 'RTTY' ? '599' : '59');
    setError('');
    setConfirmDeleteId(null);
    setShowKeyManager(false);
    setRestoreMessage(null);
  }, [open, suggestedCallsign, suggestedGrid, currentMode, knownStations, callsignRecords]);

  if (!open) return null;

  const handleCallsignChange = (rawValue: string) => {
    const cleaned = rawValue.toUpperCase().replace(/[^A-Z0-9/]/g, '');
    setCallsign(cleaned);
    if (!gridManuallyEdited || !grid.trim()) {
      const autoGrid = resolveGridForCallsign(cleaned, knownStations, callsignRecords);
      setGrid(autoGrid);
    }
  };

  const handleCopyKey = async () => {
    if (!logbookOwnerSecret) return;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(logbookOwnerSecret);
        setCopiedKey(true);
        setTimeout(() => setCopiedKey(false), 2000);
      }
    } catch {
      // Fallback
    }
  };

  const handleRestoreKey = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = restoreInput.trim();
    if (!clean) {
      setRestoreMessage({ type: 'error', text: 'Enter a valid station passkey.' });
      return;
    }
    if (!onRestoreLogbookSecret) {
      setRestoreMessage({ type: 'error', text: 'Key restoration not supported in this session.' });
      return;
    }
    const ok = onRestoreLogbookSecret(clean);
    if (ok) {
      setRestoreMessage({
        type: 'success',
        text: 'Station passkey updated! Loading contacts from this partition...',
      });
      setRestoreInput('');
      setTimeout(() => setRestoreMessage(null), 4000);
    } else {
      setRestoreMessage({
        type: 'error',
        text: 'Invalid passkey format. Keys must be alphanumeric (24-128 characters).',
      });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = callsign.trim().toUpperCase();
    if (!cleaned) {
      setError('Enter the contacted station callsign (e.g. ZS1AR).');
      return;
    }
    const resolvedGrid =
      grid.trim().toUpperCase() || resolveGridForCallsign(cleaned, knownStations, callsignRecords);
    setError('');
    setSubmitting(true);
    try {
      await onAddQso({
        callsign: cleaned,
        band: currentBand,
        frequencyHz: currentFrequencyHz,
        mode: currentMode,
        rstSent: rstSent.trim() || '59',
        rstRcvd: rstRcvd.trim() || '59',
        powerW: currentPowerW,
        grid: resolvedGrid,
        notes: notes.trim(),
      });
      setCallsign('');
      setGrid('');
      setGridManuallyEdited(false);
      setNotes('');
    } finally {
      setSubmitting(false);
    }
  };

  const handleExportCsv = () => {
    const header = 'UTC,Callsign,Band,FrequencyHz,Mode,RST_Sent,RST_Rcvd,PowerW,Grid,Notes\n';
    const rows = qsos
      .map((q) =>
        [
          q.timestampUtc,
          q.callsign,
          q.band,
          q.frequencyHz,
          q.mode,
          q.rstSent,
          q.rstRcvd,
          q.powerW,
          q.grid,
          `"${(q.notes || '').replace(/"/g, '""')}"`,
        ].join(',')
      )
      .join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const sanitizedCall = (stationCallsign || 'station').toLowerCase().replace(/[^a-z0-9]/g, '_');
    a.download = `aurora-qrp-logbook-${sanitizedCall}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="qso-modal-title"
    >
      <div className="sdr-panel rounded-lg max-w-4xl w-full max-h-[90dvh] overflow-y-auto p-5 flex flex-col gap-4">
        <div className="flex items-center justify-between border-b border-[#1d2c3f] pb-3">
          <div className="flex items-center gap-2">
            <BookMarked className="w-5 h-5 text-sky-400" aria-hidden="true" />
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 id="qso-modal-title" className="font-display text-lg font-bold text-white">
                  Station QSO Logbook
                </h2>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono-tabular bg-emerald-500/10 border border-emerald-500/30 text-emerald-400">
                  <Shield className="w-3 h-3" />
                  Private to {stationCallsign || 'Station'}
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Permanently preserved & private per station · Encrypted atomic partition sync
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowKeyManager((v) => !v)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded border text-xs cursor-pointer transition-colors ${
                showKeyManager
                  ? 'border-sky-400 bg-sky-950/40 text-sky-300'
                  : 'border-[#24364d] bg-[#0a1019] hover:border-slate-400 text-slate-200'
              }`}
              title="View station key or sync across devices"
            >
              <Key className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
              <span>Station Key</span>
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#24364d] bg-[#0a1019] hover:border-sky-400 text-xs text-slate-200 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded border border-[#24364d] text-slate-300 hover:text-white cursor-pointer"
              aria-label="Close QSO Logbook"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Station Passkey & Multi-device Sync Drawer */}
        {showKeyManager && (
          <div className="sdr-bezel rounded-md p-3.5 flex flex-col gap-3 bg-[#070d17] border border-sky-900/50">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <span className="text-xs font-semibold text-slate-200">
                  Station Partition Key & Cross-Device Permanence
                </span>
              </div>
              <span className="text-[11px] text-slate-400 font-mono-tabular">
                Scope: <strong className="text-sky-300">{stationCallsign || 'Default'}</strong>
              </span>
            </div>

            <p className="text-[11px] text-slate-400 leading-relaxed">
              Your contacts are bound to this station key and stored permanently in atomic disk records.
              Log entries never expire and are isolated so other operators cannot view or alter them.
              Use this passkey to sync or access your logbook from another laptop, browser, or device.
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {/* Current Key & Copy */}
              <div className="flex flex-col gap-1.5 p-2.5 rounded bg-[#0b1422] border border-[#1b2b3f]">
                <label className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                  Your Private Station Key
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={logbookOwnerSecret || ''}
                    className="w-full px-2 py-1 rounded bg-[#05080f] border border-[#203248] font-mono text-[11px] text-sky-200 select-all"
                    title="Private station key"
                  />
                  <button
                    type="button"
                    onClick={handleCopyKey}
                    className="flex items-center gap-1 px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
                  >
                    {copiedKey ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Restore / Switch Key */}
              <form
                onSubmit={handleRestoreKey}
                className="flex flex-col gap-1.5 p-2.5 rounded bg-[#0b1422] border border-[#1b2b3f]"
              >
                <label htmlFor="restore-key-input" className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                  Sync From Another Device / Enter Key
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="restore-key-input"
                    type="text"
                    value={restoreInput}
                    onChange={(e) => setRestoreInput(e.target.value)}
                    placeholder="Paste existing station key"
                    className="w-full px-2 py-1 rounded bg-[#05080f] border border-[#203248] font-mono text-[11px] text-white focus:outline-none focus:border-sky-400"
                  />
                  <button
                    type="submit"
                    className="px-2.5 py-1 rounded bg-slate-700 hover:bg-slate-600 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
                  >
                    Switch Key
                  </button>
                </div>
              </form>
            </div>

            {restoreMessage && (
              <div
                className={`text-xs px-2.5 py-1 rounded ${
                  restoreMessage.type === 'success'
                    ? 'bg-emerald-950/60 border border-emerald-500/40 text-emerald-300'
                    : 'bg-rose-950/60 border border-rose-500/40 text-rose-300'
                }`}
              >
                {restoreMessage.text}
              </div>
            )}
          </div>
        )}

        {/* Log Form */}
        <form onSubmit={handleSubmit} className="sdr-bezel rounded-md p-3 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300 font-mono-tabular">
            <span>
              VFO: <strong className="text-sky-400">{formatFrequencyMhz(currentFrequencyHz)} MHz</strong> ·{' '}
              {currentBand} · {currentMode} · {currentPowerW.toFixed(1)}W{' '}
              {currentPowerW <= 5 ? 'QRP' : currentPowerW > 100 ? 'PA' : 'TX'}
            </span>
            {suggestedCallsign && (
              <button
                type="button"
                onClick={() => {
                  setCallsign(suggestedCallsign);
                  setGrid(suggestedGrid || resolveGridForCallsign(suggestedCallsign, knownStations, callsignRecords));
                  setGridManuallyEdited(false);
                }}
                className="text-sky-400 hover:underline cursor-pointer"
              >
                Fill tuned station ({suggestedCallsign})
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
            <div className="col-span-2 sm:col-span-2">
              <label htmlFor="qso-callsign" className="block text-[11px] text-slate-400 mb-1">
                Worked Callsign
              </label>
              <input
                id="qso-callsign"
                data-testid="qso-callsign-input"
                type="text"
                value={callsign}
                onChange={(e) => handleCallsignChange(e.target.value)}
                placeholder="e.g. ZS1AR"
                className="w-full px-2.5 py-1.5 rounded border border-[#24364d] bg-[#080d14] font-mono-tabular text-xs text-white uppercase focus:outline-none focus:border-sky-400"
              />
            </div>

            <div>
              <label htmlFor="qso-rst-sent" className="block text-[11px] text-slate-400 mb-1">
                RST Sent
              </label>
              <input
                id="qso-rst-sent"
                type="text"
                value={rstSent}
                onChange={(e) => setRstSent(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded border border-[#24364d] bg-[#080d14] font-mono-tabular text-xs text-white focus:outline-none focus:border-sky-400"
              />
            </div>

            <div>
              <label htmlFor="qso-rst-rcvd" className="block text-[11px] text-slate-400 mb-1">
                RST Rcvd
              </label>
              <input
                id="qso-rst-rcvd"
                type="text"
                value={rstRcvd}
                onChange={(e) => setRstRcvd(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded border border-[#24364d] bg-[#080d14] font-mono-tabular text-xs text-white focus:outline-none focus:border-sky-400"
              />
            </div>

            <div>
              <label htmlFor="qso-grid" className="block text-[11px] text-slate-400 mb-1">
                Grid Square
              </label>
              <input
                id="qso-grid"
                data-testid="qso-grid-input"
                type="text"
                value={grid}
                onChange={(e) => {
                  const val = e.target.value.toUpperCase();
                  setGrid(val);
                  setGridManuallyEdited(Boolean(val.trim()));
                }}
                placeholder="JF96"
                className="w-full px-2.5 py-1.5 rounded border border-[#24364d] bg-[#080d14] font-mono-tabular text-xs text-white uppercase focus:outline-none focus:border-sky-400"
              />
            </div>

            <div className="flex items-end">
              <button
                type="submit"
                disabled={submitting}
                className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded bg-sky-500 hover:bg-sky-400 text-slate-950 font-display font-bold text-xs uppercase tracking-wider cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Log QSO</span>
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="qso-notes" className="block text-[11px] text-slate-400 mb-1">
              Notes (Antenna, Propagation, Operator Name)
            </label>
            <input
              id="qso-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Strong 5W signal on 5-El Yagi pointed 345°"
              className="w-full px-2.5 py-1.5 rounded border border-[#24364d] bg-[#080d14] text-xs text-white focus:outline-none focus:border-sky-400"
            />
          </div>

          {error && <p className="text-xs text-rose-400">{error}</p>}
        </form>

        {/* Log Table */}
        <div className="overflow-x-auto border border-[#1d2c3f] rounded-md">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-[#0b131f] text-slate-400 uppercase font-display text-[11px]">
              <tr>
                <th className="py-2 px-3">UTC</th>
                <th className="py-2 px-3">Callsign</th>
                <th className="py-2 px-3">Band</th>
                <th className="py-2 px-3">Freq</th>
                <th className="py-2 px-3">Mode</th>
                <th className="py-2 px-3">S / R</th>
                <th className="py-2 px-3">Grid</th>
                <th className="py-2 px-3">Notes</th>
                <th className="py-2 px-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#172536] font-mono-tabular">
              {qsos.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-6 text-center text-slate-400 font-sans">
                    No contacts logged yet. Tune a station or call CQ and log your first QSO above.
                  </td>
                </tr>
              ) : (
                qsos.map((q) => (
                  <tr key={q.id} className="hover:bg-[#0e1726]">
                    <td className="py-2 px-3 text-slate-400 whitespace-nowrap">{q.timestampUtc}</td>
                    <td className="py-2 px-3 font-semibold text-sky-300">{q.callsign}</td>
                    <td className="py-2 px-3 text-slate-200">{q.band}</td>
                    <td className="py-2 px-3 text-slate-200">{formatFrequencyMhz(q.frequencyHz)}</td>
                    <td className="py-2 px-3 text-slate-200">{q.mode}</td>
                    <td className="py-2 px-3 text-emerald-300">
                      {q.rstSent}/{q.rstRcvd}
                    </td>
                    <td className="py-2 px-3 text-slate-300">{q.grid || '—'}</td>
                    <td className="py-2 px-3 text-slate-400 font-sans max-w-[200px] truncate">{q.notes || '—'}</td>
                    <td className="py-2 px-3 text-right whitespace-nowrap">
                      {confirmDeleteId === q.id ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteId(null);
                              void onDeleteQso(q.id);
                            }}
                            className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-sans font-semibold cursor-pointer"
                            aria-label={`Confirm remove QSO with ${q.callsign}`}
                          >
                            Remove
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-0.5 rounded border border-[#24364d] text-slate-300 hover:text-white text-[11px] font-sans cursor-pointer"
                            aria-label={`Cancel remove QSO with ${q.callsign}`}
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(q.id)}
                          className="p-1 text-slate-400 hover:text-rose-400 cursor-pointer"
                          aria-label={`Delete QSO with ${q.callsign}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
