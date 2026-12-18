import React, { useEffect, useRef, useState } from 'react';
import {
  BookPlus,
  Compass,
  Mic,
  Radio,
  RefreshCw,
  RotateCcw,
  Send,
  Square,
  Volume2,
} from 'lucide-react';
import type {
  BandId,
  QthLocation,
  RadioMode,
  RoamingAiQsoMessage,
  RoamingAiQsoStage,
  RoamingAiState,
  SignalEvaluation,
} from '../types/radio';
import type { RoamingAiLinkEvaluation } from '../radio/roamingAiLink';

interface AiQsoModuleProps {
  isPoweredOn: boolean;
  callsign: string;
  qth: QthLocation;
  band: BandId;
  frequencyHz: number;
  mode: RadioMode;
  txPowerW: number;
  antennaName: string;
  roamingAi: RoamingAiState | null;
  roamingEval: SignalEvaluation | null;
  roamingLink?: RoamingAiLinkEvaluation | null;
  history: RoamingAiQsoMessage[];
  isBusy: boolean;
  isAiSpeaking: boolean;
  isPttActive: boolean;
  readyToLog: boolean;
  lastRstGiven: string;
  lastOperatorNotes: string;
  errorMessage: string | null;
  onTuneToAi: () => void;
  onAimBeamToAi?: () => void;
  onSummonAiHere: () => void;
  onRoamNextBand: () => void;
  onHearCq: () => void;
  onStopAiVoice?: () => void;
  onSelectOperator?: (operatorId: string) => void;
  onResetQso: () => void;
  onSendMessage: (message: string) => void;
  onLogAiQso: () => void;
}

const ROAMING_OPERATOR_DIRECTORY: Array<{
  id: string;
  callsign: string;
  name: string;
  country: string;
}> = [
  { id: 'ea5mcr', callsign: 'EA5MCR', name: 'Carlos', country: 'ES' },
  { id: 'k6slw', callsign: 'K6SLW', name: 'Sarah', country: 'US' },
  { id: 'g4otb', callsign: 'G4OTB', name: 'Oliver', country: 'GB' },
  { id: 'dl8hmk', callsign: 'DL8HMK', name: 'Hannah', country: 'DE' },
  { id: 'vk2lnr', callsign: 'VK2LNR', name: 'Liam', country: 'AU' },
  { id: 'py1sfr', callsign: 'PY1SFR', name: 'Sofia', country: 'BR' },
  { id: 'jh1knt', callsign: 'JH1KNT', name: 'Kenji', country: 'JP' },
  { id: 'zs6pvd', callsign: 'ZS6PVD', name: 'Pieter', country: 'ZA' },
  { id: 'zl1dx', callsign: 'ZL1DX', name: 'Aroha', country: 'NZ' },
  { id: 've3tla', callsign: 'VE3TLA', name: 'Marc', country: 'CA' },
  { id: 'ja5vjx', callsign: 'JA5VJX', name: 'Keiko', country: 'JP' },
  { id: 'lu8ddp', callsign: 'LU8DDP', name: 'Mateo', country: 'AR' },
];

const STAGE_LABEL: Record<RoamingAiQsoStage, string> = {
  calling_cq: 'Calling CQ',
  signal_report: 'Signal Report',
  ragchew: 'Ragchew',
  sign_off: 'Wrapping Up',
  complete: '73 Complete',
};

export const AiQsoModule: React.FC<AiQsoModuleProps> = ({
  isPoweredOn,
  callsign,
  qth,
  band,
  frequencyHz,
  mode,
  txPowerW,
  antennaName,
  roamingAi,
  roamingEval,
  roamingLink = null,
  history,
  isBusy,
  isAiSpeaking,
  isPttActive,
  readyToLog,
  lastRstGiven,
  errorMessage,
  onTuneToAi,
  onAimBeamToAi,
  onSummonAiHere,
  onRoamNextBand,
  onHearCq,
  onStopAiVoice,
  onSelectOperator,
  onResetQso,
  onSendMessage,
  onLogAiQso,
}) => {
  const [draft, setDraft] = useState('');
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [history.length]);

  const aiStation = roamingAi?.station ?? null;
  const isTunedToAi =
    Boolean(aiStation) &&
    aiStation!.band === band &&
    Math.abs(aiStation!.frequencyHz - frequencyHz) <= 3000;

  const myRstForAi = roamingEval
    ? roamingEval.snrDb >= 20
      ? mode === 'CW'
        ? '599'
        : '59'
      : roamingEval.snrDb >= 10
      ? mode === 'CW'
        ? '579'
        : '57'
      : mode === 'CW'
      ? '559'
      : '55'
    : mode === 'CW'
    ? '599'
    : '59';

  const quickPhrases = aiStation
    ? [
        {
          id: 'call',
          label: 'Call Station',
          text: `${aiStation.callsign}, ${aiStation.callsign}, this is ${callsign} in grid ${qth.grid}, calling you over.`,
        },
        {
          id: 'rst',
          label: `Send ${myRstForAi} & QTH`,
          text: `Roger ${roamingAi?.operatorName ?? aiStation.callsign}, you are ${myRstForAi} here in grid ${qth.grid}. Great signal on ${aiStation.band}, back to you over.`,
        },
        {
          id: 'rig',
          label: 'Rig & Antenna',
          text: `Running ${Math.round(txPowerW)} watts into my ${antennaName} here. What transceiver, mic, and antenna are you running in your shack? Over.`,
        },
        {
          id: 'wx',
          label: 'WX & Time',
          text: `How is the local weather looking in ${roamingAi?.locationLabel ?? 'your area'}, and what is the local time there right now? Over.`,
        },
        {
          id: 'dx',
          label: 'DX & Prop',
          text: `How are ${aiStation.band} propagation conditions and band openings sounding at your QTH today, and what DX or ham projects are you working on? Over.`,
        },
        {
          id: 'qsl',
          label: 'QSL / LoTW',
          text: `Do you upload to Logbook of the World or send bureau QSL cards, and how does my audio quality sound on your receiver? Over.`,
        },
        {
          id: '73',
          label: '73 & Clear',
          text: `Thanks for the great ${aiStation.band} QSO ${roamingAi?.operatorName ?? aiStation.callsign}! Logging you now, best 73 and good DX, ${callsign} clear.`,
        },
      ]
    : [];

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = draft.trim();
    if (!clean || !isPoweredOn || isBusy) return;
    onSendMessage(clean);
    setDraft('');
  };

  return (
    <div className="flex flex-col gap-1.5 flex-1 min-h-0" data-testid="module-panel-aiqso">
      {/* Top Roaming Operator Telemetry + Actions */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 px-1.5 py-1 rounded border border-[#1c2c40] bg-[#070d16] text-[10px]">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              isAiSpeaking || aiStation?.isTransmitting
                ? 'bg-rose-400 animate-pulse'
                : isTunedToAi
                ? 'bg-emerald-400'
                : 'bg-sky-400'
            }`}
            aria-hidden="true"
          />
          <span
            className="font-mono-tabular font-bold text-amber-300 text-[11px]"
            data-testid="aiqso-callsign"
          >
            {aiStation ? aiStation.callsign : 'ROAMING...'}
          </span>
          {onSelectOperator && (
            <select
              aria-label="Select Roaming AI Operator"
              data-testid="aiqso-operator-select"
              disabled={isBusy}
              value={roamingAi?.operatorId ?? 'zs6pvd'}
              onChange={(e) => onSelectOperator(e.target.value)}
              className="px-1 py-0.5 rounded border border-[#24364d] bg-[#0a1019] hover:border-sky-400 text-[10px] font-mono-tabular text-sky-200 focus:outline-none focus:border-sky-400 cursor-pointer disabled:opacity-40"
            >
              {ROAMING_OPERATOR_DIRECTORY.map((op) => (
                <option key={op.id} value={op.id}>
                  {op.callsign} · {op.name} ({op.country})
                </option>
              ))}
            </select>
          )}
          {roamingAi && (
            <>
              <span className="text-slate-200 truncate" data-testid="aiqso-operator-info">
                {roamingAi.operatorName} ({roamingAi.operatorGender === 'female' ? 'Female voice' : 'Male voice'}) ·{' '}
                {roamingAi.locationLabel} ({aiStation?.qth.grid})
              </span>
              <span
                className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-400/40 font-mono-tabular text-sky-200 shrink-0"
                data-testid="aiqso-freq-badge"
              >
                {aiStation?.band} {((aiStation?.frequencyHz ?? 0) / 1_000_000).toFixed(3)} {aiStation?.mode}
              </span>
              <span
                className={`px-1.5 py-0.5 rounded border font-mono-tabular text-[9.5px] shrink-0 ${
                  roamingAi.qsoStage === 'complete'
                    ? 'bg-emerald-500/20 border-emerald-400/70 text-emerald-200'
                    : roamingAi.qsoStage === 'calling_cq'
                    ? 'bg-slate-800/80 border-slate-600/60 text-slate-300'
                    : 'bg-amber-500/15 border-amber-400/60 text-amber-200'
                }`}
                data-testid="aiqso-stage-badge"
              >
                {STAGE_LABEL[roamingAi.qsoStage]}
              </span>
            </>
          )}
          {roamingLink ? (
            <span
              data-testid="aiqso-link-badge"
              className={`px-1.5 py-0.5 rounded border font-mono-tabular text-[9.5px] shrink-0 ${
                roamingLink.twoWayOpen
                  ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-200'
                  : roamingLink.isOffBeamNull
                  ? 'bg-amber-500/15 border-amber-400/60 text-amber-200'
                  : 'bg-rose-500/15 border-rose-400/60 text-rose-200'
              }`}
            >
              {roamingLink.twoWayOpen
                ? `${roamingLink.rxEval.sMeterText} · ${Math.round(roamingLink.bearingToAiDeg)}°${
                    roamingLink.isRotatableAntenna ? ' ON BEAM' : ''
                  }`
                : roamingLink.isOffBeamNull && roamingLink.isRotatableAntenna
                ? `OFF-BEAM ${Math.round(roamingLink.userHeadingDeg)}° → ${Math.round(
                    roamingLink.bearingToAiDeg
                  )}° (-${roamingLink.beamLossDb.toFixed(0)} dB)`
                : !roamingLink.rxEval.propagationOpen || roamingLink.rxEval.propagationRating === 'Aurora'
                ? `PROP CLOSED · ${Math.round(roamingLink.bearingToAiDeg)}°`
                : `NO COPY (${roamingLink.rxEval.snrDb.toFixed(0)} dB · ${Math.round(
                    roamingLink.bearingToAiDeg
                  )}°)`}
            </span>
          ) : (
            roamingEval && (
              <span className="font-mono-tabular text-slate-400 hidden sm:inline">
                {roamingEval.propagationOpen
                  ? `${roamingEval.sMeterText} · ${Math.round(roamingEval.distanceKm)} km · ${Math.round(
                      roamingEval.bearingToTxDeg
                    )}°`
                  : `Path closed (${Math.round(roamingEval.distanceKm)} km)`}
              </span>
            )
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1 shrink-0">
          <button
            type="button"
            data-testid="aiqso-tune-btn"
            disabled={!isPoweredOn || !aiStation}
            onClick={onTuneToAi}
            className={`flex items-center gap-0.5 px-1.5 py-0.5 rounded border text-[9.5px] font-display font-semibold uppercase cursor-pointer disabled:opacity-40 ${
              isTunedToAi
                ? 'bg-emerald-500/20 border-emerald-400/70 text-emerald-200'
                : 'bg-sky-500/20 border-sky-400/70 hover:bg-sky-500 hover:text-slate-950 text-sky-200'
            }`}
          >
            <Radio className="w-2.5 h-2.5" aria-hidden="true" />
            <span>{isTunedToAi ? 'On Freq' : 'Tune AI'}</span>
          </button>

          {roamingLink?.isRotatableAntenna && !roamingLink.isBeamAligned && onAimBeamToAi && (
            <button
              type="button"
              data-testid="aiqso-aim-btn"
              disabled={!isPoweredOn || !aiStation}
              onClick={onAimBeamToAi}
              className="flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-amber-400/80 bg-amber-500/25 hover:bg-amber-400 hover:text-slate-950 text-amber-100 text-[9.5px] font-display font-semibold uppercase cursor-pointer disabled:opacity-40"
            >
              <Compass className="w-2.5 h-2.5" aria-hidden="true" />
              <span>Aim {Math.round(roamingLink.bearingToAiDeg)}°</span>
            </button>
          )}

          <button
            type="button"
            data-testid="aiqso-summon-btn"
            disabled={!isPoweredOn || isBusy}
            onClick={onSummonAiHere}
            className="flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-amber-400/60 bg-amber-500/15 hover:bg-amber-500/30 text-amber-200 text-[9.5px] font-display font-semibold uppercase cursor-pointer disabled:opacity-40"
          >
            <Compass className="w-2.5 h-2.5" aria-hidden="true" />
            <span>Call Here</span>
          </button>

          <button
            type="button"
            data-testid="aiqso-cq-audio-btn"
            disabled={!isPoweredOn || isBusy || !aiStation}
            onClick={onHearCq}
            className="flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-[#24364d] bg-[#0a1019] hover:border-sky-400 text-sky-300 text-[9.5px] font-display font-semibold uppercase cursor-pointer disabled:opacity-40"
          >
            <Volume2 className="w-2.5 h-2.5" aria-hidden="true" />
            <span>Hear CQ</span>
          </button>

          {isAiSpeaking && onStopAiVoice && (
            <button
              type="button"
              data-testid="aiqso-stop-voice-btn"
              onClick={onStopAiVoice}
              className="flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-rose-400/70 bg-rose-500/20 hover:bg-rose-500 hover:text-slate-950 text-rose-200 text-[9.5px] font-display font-semibold uppercase cursor-pointer"
            >
              <Square className="w-2.5 h-2.5" aria-hidden="true" />
              <span>Stop</span>
            </button>
          )}

          <button
            type="button"
            data-testid="aiqso-roam-btn"
            disabled={isBusy}
            onClick={onRoamNextBand}
            className="flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-[#24364d] bg-[#0a1019] hover:border-sky-400 text-slate-300 text-[9.5px] font-display font-semibold uppercase cursor-pointer disabled:opacity-40"
          >
            <RefreshCw className="w-2.5 h-2.5" aria-hidden="true" />
            <span>Roam</span>
          </button>

          <button
            type="button"
            data-testid="aiqso-reset-btn"
            disabled={isBusy}
            onClick={onResetQso}
            aria-label="Start New AI QSO"
            className="flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-[#24364d] bg-[#0a1019] hover:border-slate-400 text-slate-300 text-[9.5px] cursor-pointer disabled:opacity-40"
          >
            <RotateCcw className="w-2.5 h-2.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            data-testid="aiqso-log-btn"
            disabled={!aiStation || history.length === 0}
            onClick={onLogAiQso}
            className={`flex items-center gap-0.5 px-1.5 py-0.5 rounded border text-[9.5px] font-display font-semibold uppercase cursor-pointer disabled:opacity-40 ${
              readyToLog
                ? 'bg-emerald-500 border-emerald-300 text-slate-950 shadow-[0_0_8px_rgba(16,185,129,0.4)]'
                : 'bg-sky-500/10 border-sky-500/40 hover:bg-sky-500/25 text-sky-200'
            }`}
          >
            <BookPlus className="w-2.5 h-2.5" aria-hidden="true" />
            <span>Log QSO</span>
          </button>
        </div>
      </div>

      {/* Live QSO Exchange Transcript */}
      <div
        ref={scrollRef}
        data-testid="aiqso-transcript"
        className="flex-1 min-h-[88px] max-h-[144px] overflow-y-auto rounded border border-[#1c2c40] bg-[#04090f] p-1.5 font-mono-tabular text-[10.5px] space-y-1.5"
      >
        {history.length === 0 ? (
          <div className="text-slate-400 space-y-1">
            <div>
              {roamingAi
                ? `${roamingAi.station.callsign} (${roamingAi.operatorName}, ${roamingAi.rig} · ${roamingAi.antennaLabel}) is roaming open HF bands — currently QRV on ${roamingAi.station.band} ${(roamingAi.station.frequencyHz / 1_000_000).toFixed(3)} MHz ${roamingAi.station.mode}.`
                : 'Scanning open DR2W bands for roaming AI HF operator...'}
            </div>
            <div className="text-sky-300/90 text-[10px]">
              {roamingLink && !roamingLink.twoWayOpen && roamingLink.noCopyReason
                ? roamingLink.noCopyReason
                : 'Tune to the operator (or click Call Here), align your antenna beam when using a directional antenna, then hold PTT or transmit below for a full over-the-air QSO.'}
            </div>
          </div>
        ) : (
          history.map((msg) => (
            <div
              key={msg.id}
              data-testid={`aiqso-msg-${msg.role}`}
              className="flex items-baseline gap-1.5 leading-snug"
            >
              <span className="text-slate-500 text-[9.5px] shrink-0">
                {msg.timestampUtc.slice(11, 16)}
              </span>
              <span
                className={`text-[9.5px] font-bold shrink-0 ${
                  msg.role === 'user' ? 'text-rose-400' : 'text-emerald-400'
                }`}
              >
                {msg.role === 'user' ? 'TX' : 'RX'}
              </span>
              <span className="text-sky-300 font-semibold shrink-0">{msg.callsign}:</span>
              {msg.rst && (
                <span className="px-1 rounded bg-emerald-500/15 text-emerald-300 text-[9px] shrink-0">
                  RST {msg.rst}
                </span>
              )}
              <span className="text-slate-100 break-words">
                {mode === 'CW' && msg.cwText ? msg.cwText : msg.text}
              </span>
            </div>
          ))
        )}
        {isBusy && (
          <div className="text-amber-300 text-[10px] animate-pulse">
            {aiStation?.callsign ?? 'DX AI'} copying your transmission &amp; coming back...
          </div>
        )}
        {errorMessage && (
          <div
            data-testid="aiqso-error-banner"
            className="px-2 py-1 rounded bg-rose-500/15 border border-rose-400/40 text-rose-200 text-[10px] flex items-center justify-between gap-1.5"
          >
            <span className="leading-tight">{errorMessage}</span>
            {roamingLink?.isRotatableAntenna && !roamingLink.isBeamAligned && onAimBeamToAi && (
              <button
                type="button"
                onClick={onAimBeamToAi}
                className="shrink-0 flex items-center gap-1 px-1.5 py-0.5 rounded border border-amber-400/80 bg-amber-500/25 hover:bg-amber-400 hover:text-slate-950 text-amber-100 text-[9.5px] font-display font-semibold uppercase cursor-pointer"
              >
                <Compass className="w-2.5 h-2.5" aria-hidden="true" />
                <span>Aim {Math.round(roamingLink.bearingToAiDeg)}°</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Quick QSO Macros + Free-form Over-the-Air Compose Bar */}
      <div className="flex flex-wrap items-center gap-1">
        {quickPhrases.map((p) => (
          <button
            key={p.id}
            type="button"
            data-testid={`aiqso-quick-${p.id}`}
            disabled={!isPoweredOn || isBusy}
            onClick={() => onSendMessage(p.text)}
            className="px-1.5 py-0.5 rounded border border-[#24364d] bg-[#0a1019] hover:border-sky-400 text-[9.5px] font-mono-tabular text-sky-200 cursor-pointer disabled:opacity-40 whitespace-nowrap"
          >
            {p.label}
          </button>
        ))}

        <span
          className={`ml-auto flex items-center gap-1 text-[9.5px] font-mono-tabular ${
            isPttActive
              ? 'text-rose-300 animate-pulse'
              : isAiSpeaking
              ? 'text-emerald-300'
              : 'text-slate-400'
          }`}
        >
          <Mic className="w-2.5 h-2.5" aria-hidden="true" />
          <span>
            {isPttActive
              ? 'PTT TX Recording...'
              : isAiSpeaking
              ? `${aiStation?.callsign ?? 'AI'} On Air`
              : lastRstGiven
              ? `Your RST: ${lastRstGiven} · Hold PTT or Type`
              : 'Hold PTT or Type'}
          </span>
        </span>
      </div>

      <form onSubmit={handleSubmit} className="flex items-center gap-1.5">
        <input
          type="text"
          data-testid="aiqso-input"
          disabled={!isPoweredOn || isBusy}
          value={draft}
          onChange={(e) => setDraft(e.target.value.slice(0, 320))}
          placeholder={
            aiStation
              ? `Speak via PTT or transmit to ${aiStation.callsign} (${roamingAi?.operatorName})...`
              : 'Type your transmission...'
          }
          className="flex-1 min-w-[160px] px-2 py-1 rounded border border-[#24364d] bg-[#060b12] font-mono-tabular text-xs text-sky-100 focus:outline-none focus:border-sky-400 disabled:opacity-50"
        />
        <button
          type="submit"
          data-testid="aiqso-send-btn"
          disabled={!isPoweredOn || isBusy || !draft.trim()}
          className="flex items-center gap-1 px-2.5 py-1 rounded bg-sky-500/20 border border-sky-400/70 hover:bg-sky-500 hover:text-slate-950 text-sky-200 font-display font-bold text-[10.5px] uppercase cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-40"
        >
          <Send className="w-3 h-3" aria-hidden="true" />
          <span>Transmit</span>
        </button>
      </form>
    </div>
  );
};
