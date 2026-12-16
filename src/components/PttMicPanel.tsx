import React, { useEffect, useState } from 'react';
import { Mic, MicOff } from 'lucide-react';
import { getDisplayModeLabel } from '../radio/modeControls';
import { getMicBadgeVisual } from '../radio/pttController';
import { RadioMode, WorkspaceModuleTab } from '../types/radio';
import { shouldReleasePttOnPointerLeave } from '../utils/browserCompat';

interface PttMicPanelProps {
  mode: RadioMode;
  activeModuleTab?: WorkspaceModuleTab;
  isPoweredOn: boolean;
  micEnabled: boolean;
  micLevelDb: number;
  rxNoiseLevelDb?: number;
  isTransmitting: boolean;
  isDigitalTxActive?: boolean;
  pttHeld: boolean;
  pttLatched: boolean;
  onStartPtt: () => void;
  onStopPtt: () => void;
  onTogglePttLatch: () => void;
}

const DIGITAL_TONE_MODES: RadioMode[] = ['CW', 'RTTY', 'SSTV', 'FT8', 'DIGITAL'];
const VU_SEGMENT_COUNT = 16;

export const PttMicPanel: React.FC<PttMicPanelProps> = ({
  mode,
  activeModuleTab,
  isPoweredOn,
  micEnabled,
  micLevelDb,
  rxNoiseLevelDb = -55,
  isTransmitting,
  isDigitalTxActive = false,
  pttHeld,
  pttLatched,
  onStartPtt,
  onStopPtt,
  onTogglePttLatch,
}) => {
  const displayModeLabel = getDisplayModeLabel(mode, activeModuleTab);
  const isShowingIdleNoise = isPoweredOn && !isTransmitting;
  const displayLevelDb = !isPoweredOn ? -55 : isTransmitting ? micLevelDb : rxNoiseLevelDb;
  // Map -55..0 dB to 0..16 segments
  const normLevel = Math.max(0, Math.min(1, (displayLevelDb + 55) / 55));
  const activeSegments = Math.round(normLevel * VU_SEGMENT_COUNT);
  const isDigitalToneMode = isDigitalTxActive || DIGITAL_TONE_MODES.includes(mode);
  const badge = getMicBadgeVisual(isPoweredOn, isTransmitting, micEnabled, mode);

  // Smooth peak-hold segment during TX so voice syllables and CW/FSK bursts stand out clearly
  const [peakSegment, setPeakSegment] = useState(0);
  useEffect(() => {
    if (!isPoweredOn || !isTransmitting) {
      setPeakSegment(0);
      return;
    }
    setPeakSegment((prev) => Math.max(prev, activeSegments));
  }, [isPoweredOn, isTransmitting, activeSegments]);

  useEffect(() => {
    if (!isPoweredOn || !isTransmitting) return;
    const id = window.setInterval(() => {
      setPeakSegment((prev) => (prev > 0 ? prev - 1 : 0));
    }, 220);
    return () => window.clearInterval(id);
  }, [isPoweredOn, isTransmitting]);

  const handlePttPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!isPoweredOn) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    if (pttLatched) {
      onTogglePttLatch();
      return;
    }
    if (e.pointerType !== 'mouse' && typeof e.currentTarget.setPointerCapture === 'function') {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore pointer capture errors on unsupported browsers
      }
    }
    onStartPtt();
  };

  const handlePttRelease = () => {
    if (pttLatched) return;
    if (pttHeld || isTransmitting) {
      onStopPtt();
    }
  };

  const handlePttPointerLeave = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (pttLatched) return;
    const hasCapture =
      typeof e.currentTarget.hasPointerCapture === 'function' &&
      e.currentTarget.hasPointerCapture(e.pointerId);
    if (shouldReleasePttOnPointerLeave(e.pointerType, hasCapture)) {
      handlePttRelease();
    }
  };

  return (
    <section
      data-testid="ptt-section"
      data-tx-state={isTransmitting ? 'TX' : 'RX'}
      data-mic-active={badge.isMicLive ? 'true' : 'false'}
      data-ptt-held={pttHeld ? 'true' : 'false'}
      data-ptt-latched={pttLatched ? 'true' : 'false'}
      className="sdr-panel rounded-md px-2.5 py-1 flex flex-wrap landscape:flex-nowrap sm:flex-nowrap items-center justify-between gap-2"
    >
      {/* Left: Mic status indicator (synchronized strictly with TX/PTT state) */}
      <div className="flex items-center gap-2 shrink-0">
        <div className="flex items-center gap-1 text-[10px] font-display font-semibold tracking-wider uppercase text-slate-200">
          {badge.isMicLive ? (
            <Mic className="w-3.5 h-3.5 text-rose-400 animate-pulse" aria-hidden="true" />
          ) : (
            <MicOff className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
          )}
          <span>{isDigitalToneMode ? `Mic · ${displayModeLabel}` : 'Mic'}</span>
        </div>

        <span
          data-testid="mic-status-badge"
          data-mic-active={badge.isMicLive ? 'true' : 'false'}
          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[10px] font-mono-tabular border whitespace-nowrap shrink-0 ${
            badge.isMicLive
              ? 'bg-rose-500/20 border-rose-400 text-rose-200 shadow-[0_0_10px_rgba(244,63,94,0.3)]'
              : badge.isTx && isDigitalToneMode
              ? 'bg-sky-500/20 border-sky-400 text-sky-200'
              : badge.isTx
              ? 'bg-amber-500/15 border-amber-400/60 text-amber-200'
              : 'bg-[#0b121c] border-[#24364d] text-slate-400'
          }`}
        >
          {badge.isMicLive && (
            <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-pulse shrink-0" aria-hidden="true" />
          )}
          <span>{badge.label}</span>
        </span>
      </div>

      {/* Middle: Compact 16-segment VU Bar (short Idle RX white noise / bold Voice PTT & Digital TX) + dB readout */}
      <div className="flex items-center justify-center gap-2 flex-1 min-w-[140px]">
        <div
          className={`flex items-center gap-[2px] flex-1 max-w-[235px] rounded px-1.5 py-1 border transition-colors ${
            !isPoweredOn
              ? 'bg-[#0b121c] border-[#1f2e42]'
              : isTransmitting
              ? isDigitalToneMode
                ? 'bg-[#bae6fd]/26 border-emerald-300/75 shadow-[inset_0_0_12px_rgba(125,211,252,0.34),0_0_10px_rgba(52,211,153,0.28)]'
                : 'bg-[#bae6fd]/26 border-sky-300/80 shadow-[inset_0_0_12px_rgba(125,211,252,0.38),0_0_10px_rgba(56,189,248,0.28)]'
              : 'bg-[#bae6fd]/20 border-sky-300/50 shadow-[inset_0_0_10px_rgba(125,211,252,0.28),0_0_8px_rgba(56,189,248,0.16)]'
          }`}
          data-testid="mic-vu-bar"
          data-meter-source={
            isShowingIdleNoise ? 'rx-noise' : isDigitalToneMode ? 'tx-digital' : 'tx-mic'
          }
          data-active-segments={activeSegments}
          aria-label={
            isShowingIdleNoise
              ? `Idle white noise ${displayLevelDb.toFixed(1)} dB`
              : isDigitalToneMode
              ? `${displayModeLabel} TX audio ${displayLevelDb.toFixed(1)} dB`
              : `PTT mic audio ${displayLevelDb.toFixed(1)} dB`
          }
        >
          {Array.from({ length: VU_SEGMENT_COUNT }).map((_, idx) => {
            const lit = isPoweredOn && idx < activeSegments;
            const isPeakHold =
              isPoweredOn && isTransmitting && !lit && peakSegment > 0 && idx === peakSegment - 1;

            const colorClass = isPeakHold
              ? idx >= 13
                ? 'bg-rose-400 shadow-[0_0_6px_rgba(251,113,133,0.9)]'
                : idx >= 9
                ? 'bg-amber-300 shadow-[0_0_6px_rgba(252,211,77,0.85)]'
                : 'bg-white shadow-[0_0_6px_rgba(255,255,255,0.85)]'
              : !lit
              ? isPoweredOn
                ? 'bg-[#08192b]/75'
                : 'bg-[#142030]'
              : isShowingIdleNoise
              ? idx >= 10
                ? 'bg-amber-300/90 shadow-[0_0_4px_rgba(252,211,77,0.5)]'
                : 'bg-sky-200/85 shadow-[0_0_4px_rgba(186,230,253,0.65)]'
              : isDigitalToneMode
              ? idx >= 13
                ? 'bg-rose-500 shadow-[0_0_7px_rgba(244,63,94,0.85)]'
                : idx >= 9
                ? 'bg-amber-400 shadow-[0_0_7px_rgba(251,191,36,0.8)]'
                : 'bg-emerald-400 shadow-[0_0_7px_rgba(52,211,153,0.85)]'
              : idx >= 13
              ? 'bg-rose-500 shadow-[0_0_7px_rgba(244,63,94,0.85)]'
              : idx >= 9
              ? 'bg-amber-400 shadow-[0_0_7px_rgba(251,191,36,0.8)]'
              : 'bg-cyan-300 shadow-[0_0_7px_rgba(103,232,249,0.85)]';
            return (
              <span
                key={idx}
                className={`h-2.5 flex-1 rounded-[2px] transition-colors duration-75 ${colorClass}`}
              />
            );
          })}
        </div>
        <span
          data-testid="mic-level-readout"
          className={`text-[10px] font-mono-tabular whitespace-nowrap shrink-0 w-[52px] text-right font-semibold ${
            !isPoweredOn
              ? 'text-slate-500'
              : isTransmitting
              ? isDigitalToneMode
                ? 'text-emerald-300'
                : 'text-amber-300'
              : 'text-sky-200'
          }`}
        >
          {displayLevelDb.toFixed(1)} dB
        </span>
      </div>

      {/* Right: Latch control + PTT button */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          disabled={!isPoweredOn}
          onClick={onTogglePttLatch}
          data-testid="ptt-latch-button"
          aria-pressed={pttLatched}
          className={`px-2 py-0.5 rounded border text-[10px] font-display font-bold uppercase tracking-wider transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
            pttLatched
              ? 'bg-amber-500 border-amber-300 text-slate-950 shadow-[0_0_12px_rgba(245,158,11,0.5)]'
              : 'bg-[#0a1019] border-[#25374d] text-slate-300 hover:border-amber-400/60 hover:text-amber-200'
          }`}
        >
          {pttLatched ? 'Latched' : 'Latch'}
        </button>

        <button
          type="button"
          disabled={!isPoweredOn}
          onPointerDown={handlePttPointerDown}
          onPointerUp={handlePttRelease}
          onPointerLeave={handlePttPointerLeave}
          onPointerCancel={handlePttRelease}
          onLostPointerCapture={handlePttRelease}
          onBlur={handlePttRelease}
          onContextMenu={(e) => {
            e.preventDefault();
            handlePttRelease();
          }}
          onKeyDown={(e) => {
            if (!isPoweredOn) return;
            if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) {
              e.preventDefault();
              if (pttLatched) onTogglePttLatch();
              else onStartPtt();
            }
          }}
          onKeyUp={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              handlePttRelease();
            }
          }}
          data-testid="ptt-button"
          aria-pressed={isTransmitting}
          className={`touch-hold-control inline-flex items-center justify-center px-4 py-1 rounded-md font-display text-xs font-bold tracking-widest uppercase border transition-all select-none shrink-0 whitespace-nowrap ${
            !isPoweredOn
              ? 'bg-[#0b1018] border-[#1b2736] text-slate-600 cursor-not-allowed'
              : isTransmitting
              ? 'bg-rose-600 border-rose-300 text-white shadow-[0_0_20px_rgba(244,63,94,0.65)] scale-[0.98] cursor-pointer'
              : 'bg-[#0e1826] border-sky-400/70 text-sky-300 hover:bg-sky-500/15 hover:text-white shadow-[0_0_12px_rgba(34,184,255,0.2)] cursor-pointer'
          }`}
        >
          {isTransmitting && badge.isMicLive && (
            <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse mr-1.5" aria-hidden="true" />
          )}
          {isTransmitting ? (pttLatched ? 'TX LATCH' : 'TX ON') : 'PTT'}
        </button>
      </div>
    </section>
  );
};

