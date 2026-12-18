import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SdrAudioEngine } from './audio/sdrAudioEngine';
import {
  speakWithVerifiedNaturalVoice,
  stopNaturalVoiceSpeech,
} from './audio/naturalVoiceSpeech';
import {
  ActiveDigitalTxMode,
  computeAntennaPropagationRxProfile,
  computeIdleWhiteNoiseDb,
  computeRxDigitalAudioGain,
  computeTxAntennaAudioDrive,
  computeTxAudioMeterLevel,
} from './audio/voiceDsp';
import { AdminPanelModal } from './components/AdminPanelModal';
import { AnalogMeter } from './components/AnalogMeter';
import { BeginnerGuideModal } from './components/BeginnerGuideModal';
import { CallsignRegistryModal } from './components/CallsignRegistryModal';
import { CenterModeSwitcher } from './components/CenterModeSwitcher';
import { DspControlPanel } from './components/DspControlPanel';
import { HeaderBar } from './components/HeaderBar';
import { LeftControlColumn } from './components/LeftControlColumn';
import { PropagationModal } from './components/PropagationModal';
import { PttMicPanel } from './components/PttMicPanel';
import { OfflineIndicator } from './components/PWAInstallButton';
import { QsoLogModal } from './components/QsoLogModal';
import { SpeakerGrille } from './components/SpeakerGrille';
import { StationSettingsModal } from './components/StationSettingsModal';
import { VfoDeck } from './components/VfoDeck';
import { WorldMapPanel } from './components/WorldMapPanel';
import {
  computeInstalledLandscapeLayout,
  isInstalledStandaloneDisplay,
  lockInstalledLandscapeOrientation,
} from './utils/pwaInstall';
import { estimateQthFromTimeZone } from './radio/azimuthalMap';
import {
  ALL_VOICE_BEACONS,
  ARRL_NEWS_BEACON,
  ARRL_NEWS_BEACON_80M,
  ArrlNewsBand,
  canHearArrlNewsByPropagation,
  computeArrlNewsRxGain,
  evaluateArrlNewsSignal,
  findTunedVoiceBeacon,
  HAM_QSO_40M_BEACON,
  VoiceBroadcastBand,
} from './radio/beacons';
import {
  computeRoamingVoiceOutputGain,
  evaluateRoamingAiLink,
  type ClientPropagationOverride,
  type RoamingAiLinkEvaluation,
} from './radio/roamingAiLink';
import { locateOperatorQth } from './radio/gpsLocator';
import {
  buildActiveWaterfallStations,
  getDefaultSpanKhzForBandAndMode,
  isRoamingAiStationId,
  ROAMING_AI_STATION_ID,
  WaterfallSignalBurst,
} from './radio/waterfall';
import {
  decodeBase64ToRgb,
  DEFAULT_JTTY_CONFIG,
  DEFAULT_RTTY_CONFIG,
  detectCountryFromTimeZone,
  encodeFt8Tones,
  formatHrCallsign,
  FT8_TX_DURATION_MS,
  getHrCountrySpec,
  jttyDurationMs,
  parseFt8Message,
  pruneExpiredClusterSpots,
  resolveGridForCallsign,
  rttyDurationMs,
  sanitizeFt8Message,
  sanitizeJttyText,
  sanitizeRttyText,
  SSTV_HEIGHT,
  SSTV_MODE_SPECS,
  SSTV_WIDTH,
} from './radio/digitalModes';
import {
  DigitalModeSwitchId,
  getDigitalModeSwitchSpec,
  resolveDigitalSwitchForTab,
  TeleprinterVariant,
} from './radio/modeControls';
import { resolveVfoSwapState, resolveVfoSwitchState } from './radio/vfoSync';
import {
  getLogbookOwnerScopeSuffix,
  getOrCreateLogbookOwnerSecret,
  loadLocalDeletedQsoIds,
  loadLocalQsoLog,
  mergeQsoLogbooks,
  persistAddedLocalQso,
  persistRemovedLocalQso,
  saveLocalDeletedQsoIds,
  saveLocalQsoLog,
  setCustomLogbookOwnerSecret,
} from './radio/qsoLogPersistence';
import {
  BANDS,
  calculateBearingDeg,
  clampFrequencyToBand,
  clampSMeterDbPerStep,
  computeHourlyPropagationSnapshot,
  computePowerAmpOutput,
  computeRxSMeterReading,
  computeSwr,
  computeTxSMeterReading,
  dbmToNormalizedMeter,
  dbmToSMeterText,
  DEFAULT_TX_POWER_W,
  evaluateBandCondition,
  evaluateRemoteSignal,
  findBandForFrequency,
  getAntennaSpec,
  getBandSpec,
  getEffectiveAntennaBandPerformance,
  hasSendableMorse,
  isLiveDr2wActive,
  isSameFrequencyAndPropagationOpen,
  isSwrHigh,
  maidenheadFromLatLon,
  MAX_PA_POWER_W,
  MAX_TX_POWER_W,
  MIN_TX_POWER_W,
  morseDurationMs,
  PaGainDb,
  resolveNearestDr2wArea,
  sanitizeCwText,
  ssnFromSfi,
  stepMeterNeedleNormalized,
  stepRotorToward,
  syncLivePropagationClock,
} from './radio/physics';
import {
  beginAutomatedTx,
  beginPttHold,
  canCaptureAudio,
  completeSingleFrameDigitalTx,
  createStartupPttMicState,
  endAutomatedTx,
  endPttHold,
  PttMicState,
  PttStopReason,
  resolveAudioToggleAction,
  resolvePttMicStart,
  setPowerState,
  shouldAutoStopModeAfterSingleTx,
  STARTUP_TRANSCEIVER_STATE,
  togglePttLatch,
} from './radio/pttController';
import {
  AdminNotice,
  AntennaId,
  BandId,
  CallsignRecord,
  DigitalFeedLine,
  DxClusterSpot,
  Ft8DecodedLine,
  JttyConfig,
  PropagationConditions,
  QsoEntry,
  QthLocation,
  RadioMode,
  RemoteStation,
  RoamingAiQsoMessage,
  RoamingAiQsoTurnResponse,
  RoamingAiState,
  RttyConfig,
  SstvFramePayload,
  SstvModeId,
  StepSizeHz,
  TuneSpeed,
  WorkspaceModuleTab,
} from './types/radio';
import { buildWebSocketUrl, generateFallbackClientId } from './utils/browserCompat';

const STATION_STORAGE_KEY = 'aurora_qrp_station_v1';
const RADIO_ID_STORAGE_KEY = 'aurora_radio_id_v1';
const DEFAULT_QTH: QthLocation = { lat: -33.9249, lon: 18.4241, grid: 'JF96' };

interface SavedStationProfile {
  callsign?: string;
  callsignPermanent?: boolean;
  qth?: QthLocation;
  qthExplicit?: boolean;
  txPowerW?: number;
  powerVersion?: number;
  compressionPct?: number;
  sMeterDbPerStep?: number;
}

function getOrCreateRadioId(): string {
  if (typeof window === 'undefined') return 'radio-ssr';
  try {
    const existing = window.localStorage.getItem(RADIO_ID_STORAGE_KEY);
    if (existing && existing.length >= 6) return existing;
    const created = generateFallbackClientId();
    window.localStorage.setItem(RADIO_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return generateFallbackClientId();
  }
}

function loadSavedStationProfile(): SavedStationProfile | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STATION_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as SavedStationProfile;
  } catch {
    return null;
  }
}

function saveStationProfile(profile: SavedStationProfile): void {
  if (typeof window === 'undefined') return;
  try {
    const prev = loadSavedStationProfile() ?? {};
    window.localStorage.setItem(STATION_STORAGE_KEY, JSON.stringify({ ...prev, ...profile }));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function nowUtcTimeShort(): string {
  const d = new Date();
  return `${String(d.getUTCHours()).padStart(2, '0')}${String(d.getUTCMinutes()).padStart(2, '0')}${String(
    d.getUTCSeconds()
  ).padStart(2, '0')}`;
}

function nowUtcStamp(): string {
  return new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

function decodeBase64ToArrayBufferGlobal(base64: string): ArrayBuffer {
  const clean = (base64.includes(',') ? base64.split(',')[1] : base64).replace(/\s+/g, '');
  const binary = window.atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function encodePcm16ChunksToWavBase64(chunks: Uint8Array[], sampleRate = 16000): string {
  let totalBytes = 0;
  for (const c of chunks) totalBytes += c.length;
  const wav = new Uint8Array(44 + totalBytes);
  const view = new DataView(wav.buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) wav[offset + i] = s.charCodeAt(i);
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + totalBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, totalBytes, true);

  let offset = 44;
  for (const c of chunks) {
    wav.set(c, offset);
    offset += c.length;
  }

  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < wav.length; i += step) {
    binary += String.fromCharCode(...wav.subarray(i, Math.min(wav.length, i + step)));
  }
  return window.btoa(binary);
}

export default function App() {
  const radioId = useMemo(() => getOrCreateRadioId(), []);
  const initialSaved = useMemo(() => loadSavedStationProfile(), []);
  const initialIdentity = useMemo(() => {
    if (initialSaved?.callsign) {
      let savedQth = initialSaved.qth ?? DEFAULT_QTH;
      if (initialSaved.callsign.toUpperCase() === 'ZS1ROM' && savedQth.grid === 'KG43') {
        savedQth = DEFAULT_QTH;
        saveStationProfile({ ...initialSaved, qth: DEFAULT_QTH, qthExplicit: true });
      }
      return {
        callsign: initialSaved.callsign,
        callsignPermanent: Boolean(initialSaved.callsignPermanent),
        qth: savedQth,
      };
    }
    const tz = typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : '';
    const countryCode = detectCountryFromTimeZone(tz || '');
    const spec = getHrCountrySpec(countryCode);
    const num = 100 + Math.floor(Math.random() * 899);
    const provisionalCall = `${spec.division}SWL${num}`;
    const nextQth = initialSaved?.qth ?? spec.defaultQth;
    saveStationProfile({ callsign: provisionalCall, callsignPermanent: false });
    return { callsign: provisionalCall, callsignPermanent: false, qth: nextQth };
  }, [initialSaved]);

  // Station identity & network
  const [callsign, setCallsign] = useState(initialIdentity.callsign);
  const [callsignPermanent, setCallsignPermanent] = useState(initialIdentity.callsignPermanent);
  const [logbookSecretVersion, setLogbookSecretVersion] = useState<number>(0);
  const logbookOwnerSecret = useMemo(
    () => getOrCreateLogbookOwnerSecret(callsign),
    [callsign, logbookSecretVersion]
  );
  const logbookOwnerScope = useMemo(
    () => getLogbookOwnerScopeSuffix(logbookOwnerSecret),
    [logbookOwnerSecret]
  );
  const [qth, setQth] = useState<QthLocation>(initialIdentity.qth);
  const [serverId, setServerId] = useState('global');
  const [groupId, setGroupId] = useState('open-hf');
  const [wsStatus, setWsStatus] = useState<'connected' | 'connecting' | 'disconnected'>('connecting');
  const [clientId, setClientId] = useState<string>('');
  const clientIdRef = useRef<string>('');
  clientIdRef.current = clientId;
  const hasOperatorPropEditRef = useRef<boolean>(false);
  const localPropSeqRef = useRef<number>(0);
  const [remotePeers, setRemotePeers] = useState<RemoteStation[]>([]);
  const remotePeersRef = useRef<RemoteStation[]>([]);
  remotePeersRef.current = remotePeers;
  const [allGlobalStations, setAllGlobalStations] = useState<RemoteStation[]>([]);
  const [callsignDirectory, setCallsignDirectory] = useState<CallsignRecord[]>([]);

  // Live Roaming AI HF Operator & Interactive QSO state
  const [roamingAi, setRoamingAi] = useState<RoamingAiState | null>(null);
  const roamingAiRef = useRef<RoamingAiState | null>(null);
  roamingAiRef.current = roamingAi;
  const [roamingAiRoster, setRoamingAiRoster] = useState<RoamingAiState[]>([]);
  const roamingAiRosterRef = useRef<RoamingAiState[]>([]);
  roamingAiRosterRef.current = roamingAiRoster;
  const [roamingAiHistory, setRoamingAiHistory] = useState<RoamingAiQsoMessage[]>([]);
  const roamingAiHistoryRef = useRef<RoamingAiQsoMessage[]>([]);
  roamingAiHistoryRef.current = roamingAiHistory;
  const [roamingAiBusy, setRoamingAiBusy] = useState(false);
  const roamingAiBusyRef = useRef(false);
  roamingAiBusyRef.current = roamingAiBusy;
  const [roamingAiSpeaking, setRoamingAiSpeaking] = useState(false);
  const roamingAiSpeakingRef = useRef(false);
  roamingAiSpeakingRef.current = roamingAiSpeaking;
  const [roamingAiReadyToLog, setRoamingAiReadyToLog] = useState(false);
  const [roamingAiLastRst, setRoamingAiLastRst] = useState('');
  const [roamingAiLastNotes, setRoamingAiLastNotes] = useState('');
  const [roamingAiError, setRoamingAiError] = useState<string | null>(null);
  const voiceBulletinOwnerRef = useRef<'arrl' | 'roaming-ai' | null>(null);
  const speakingRoamingKeyRef = useRef<string | null>(null);
  const roamingAudioGraceUntilMsRef = useRef<number>(0);
  const roamingAiCqInFlightRef = useRef<boolean>(false);
  const lastRoamingAutoCqRef = useRef<{ key: string; atMs: number }>({ key: '', atMs: 0 });
  const pendingArrlReplayRef = useRef<boolean>(false);
  const pendingRoamingAudioRef = useRef<{
    audioBase64: string;
    cwReplyText?: string;
    meta?: {
      qsoStage?: RoamingAiState['qsoStage'];
      state?: RoamingAiState;
      replyText?: string;
      modeOverride?: RadioMode;
      audioSource?: 'neural' | 'gemini' | 'backup' | 'fallback';
    };
  } | null>(null);
  const playRoamingAiAudioOverAirRef = useRef<
    ((
      audioBase64: string,
      cwReplyText?: string,
      meta?: {
        qsoStage?: RoamingAiState['qsoStage'];
        state?: RoamingAiState;
        replyText?: string;
        modeOverride?: RadioMode;
        audioSource?: 'neural' | 'gemini' | 'backup' | 'fallback';
      }
    ) => Promise<void>) | null
  >(null);
  const pttVoiceBufferRef = useRef<{ chunks: Uint8Array[]; totalBytes: number; sampleRate: number }>({
    chunks: [],
    totalBytes: 0,
    sampleRate: 16000,
  });
  const pttStartedAtMsRef = useRef<number>(0);
  const pttSpeechTranscriptRef = useRef<string>('');
  const pttSpeechRecRef = useRef<{ stop?: () => void; abort?: () => void } | null>(null);
  const submitRoamingAiTurnRef = useRef<
    ((params: {
      userMessage?: string;
      userAudioBase64?: string;
      userAudioMimeType?: string;
      resetSession?: boolean;
      autoSummonToFreq?: boolean;
    }) => Promise<void>) | null
  >(null);

  // VFO & Radio State
  const [activeVfo, setActiveVfo] = useState<'A' | 'B'>('A');
  const activeVfoRef = useRef(activeVfo);
  activeVfoRef.current = activeVfo;
  const [vfoAFreqHz, setVfoAFreqHz] = useState(14_250_000);
  const [vfoBFreqHz, setVfoBFreqHz] = useState(7_090_000);
  const [activeBand, setActiveBand] = useState<BandId>('20m');
  const [mode, setMode] = useState<RadioMode>('USB');
  const [teleprinterVariant, setTeleprinterVariant] = useState<TeleprinterVariant>('RTTY');
  const teleprinterVariantRef = useRef<TeleprinterVariant>(teleprinterVariant);
  teleprinterVariantRef.current = teleprinterVariant;
  const [activeModuleTab, setActiveModuleTab] = useState<WorkspaceModuleTab>('waterfall');
  const activeModuleTabRef = useRef(activeModuleTab);
  activeModuleTabRef.current = activeModuleTab;
  const [ritHz, setRitHz] = useState(0);
  const [xitHz, setXitHz] = useState(0);
  const [clarifierHz, setClarifierHz] = useState(0);
  const [stepHz, setStepHz] = useState<StepSizeHz>(10);
  const [tuneSpeed, setTuneSpeed] = useState<TuneSpeed>('Fine');

  // Antenna, Rotor & ATU
  const [antennaId, setAntennaId] = useState<AntennaId>('yagi5');
  const [rotorHeadingDeg, setRotorHeadingDeg] = useState(142);
  const [rotorTargetDeg, setRotorTargetDeg] = useState(142);
  const [atuMatchFactor, setAtuMatchFactor] = useState(0);
  const [isTuningAtu, setIsTuningAtu] = useState(false);

  // DSP & Audio
  const [filterWidthKhz, setFilterWidthKhz] = useState(2.4);
  const [rfGainPct, setRfGainPct] = useState(52);
  const [afGainPct, setAfGainPct] = useState(68);
  const afGainPctRef = useRef(afGainPct);
  afGainPctRef.current = afGainPct;
  // Persistent pre-unlocked HTMLAudioElement so fallback playback succeeds even seconds after await fetch()
  const sharedVoiceHtmlAudioRef = useRef<HTMLAudioElement | null>(null);
  const sharedVoiceHtmlAudioPrimedRef = useRef<boolean>(false);
  const ensureSharedVoiceHtmlAudio = useCallback((): HTMLAudioElement | null => {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
    if (!sharedVoiceHtmlAudioRef.current) {
      const el = new Audio();
      el.preload = 'auto';
      sharedVoiceHtmlAudioRef.current = el;
    }
    return sharedVoiceHtmlAudioRef.current;
  }, []);
  const sharedVoicePrimeTokenRef = useRef<number>(0);
  const roamingHtmlAudioRef = useRef<{ audio: HTMLAudioElement; url: string } | null>(null);
  const stopRoamingHtmlAudio = useCallback(() => {
    const active = roamingHtmlAudioRef.current;
    if (!active) return;
    roamingHtmlAudioRef.current = null;
    try {
      active.audio.onended = null;
      active.audio.onerror = null;
      active.audio.pause();
    } catch {
      // Ignore HTML audio cleanup errors
    }
    try {
      URL.revokeObjectURL(active.url);
    } catch {
      // Ignore object URL revoke errors
    }
  }, []);
  const arrlHtmlAudioRef = useRef<{ audio: HTMLAudioElement; url: string } | null>(null);
  const stopArrlHtmlAudio = useCallback(() => {
    const active = arrlHtmlAudioRef.current;
    if (!active) return;
    arrlHtmlAudioRef.current = null;
    try {
      active.audio.onended = null;
      active.audio.onerror = null;
      active.audio.pause();
    } catch {
      // Ignore HTML audio cleanup errors
    }
    try {
      URL.revokeObjectURL(active.url);
    } catch {
      // Ignore object URL revoke errors
    }
  }, []);
  const primeSharedVoiceHtmlAudioFromGesture = useCallback(() => {
    if (sharedVoiceHtmlAudioPrimedRef.current) return;
    if (roamingHtmlAudioRef.current || arrlHtmlAudioRef.current) return;
    const el = ensureSharedVoiceHtmlAudio();
    if (!el) return;
    const token = ++sharedVoicePrimeTokenRef.current;
    try {
      // Valid 10ms 8kHz mono PCM16 RIFF/WAVE silent buffer (spec-compliant 16-byte fmt chunk)
      const silentBytes = new Uint8Array(44 + 160);
      const dv = new DataView(silentBytes.buffer);
      silentBytes.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
      dv.setUint32(4, 36 + 160, true);
      silentBytes.set([0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74, 0x20], 8); // WAVEfmt 
      dv.setUint32(16, 16, true); // PCM fmt chunk size
      dv.setUint16(20, 1, true); // PCM
      dv.setUint16(22, 1, true); // Mono
      dv.setUint32(24, 8000, true); // Sample rate
      dv.setUint32(28, 16000, true); // Byte rate
      dv.setUint16(32, 2, true); // Block align
      dv.setUint16(34, 16, true); // Bits per sample
      silentBytes.set([0x64, 0x61, 0x74, 0x61], 36); // data
      dv.setUint32(40, 160, true);
      let bin = '';
      for (let i = 0; i < silentBytes.length; i += 1) {
        bin += String.fromCharCode(silentBytes[i]);
      }
      el.muted = true;
      el.src = `data:audio/wav;base64,${btoa(bin)}`;
      const p = el.play();
      if (p && typeof p.then === 'function') {
        void p
          .then(() => {
            if (
              sharedVoicePrimeTokenRef.current === token &&
              !roamingHtmlAudioRef.current &&
              !arrlHtmlAudioRef.current
            ) {
              el.pause();
              el.currentTime = 0;
              el.muted = false;
            }
            sharedVoiceHtmlAudioPrimedRef.current = true;
          })
          .catch(() => {
            if (sharedVoicePrimeTokenRef.current === token) {
              el.muted = false;
            }
          });
      } else {
        el.muted = false;
        sharedVoiceHtmlAudioPrimedRef.current = true;
      }
    } catch {
      el.muted = false;
    }
  }, [ensureSharedVoiceHtmlAudio]);
  const playArrlHtmlAudioFallback = useCallback(
    async (wavBuffer: ArrayBuffer, gain: number, onEnded: () => void): Promise<boolean> => {
      stopRoamingHtmlAudio();
      stopArrlHtmlAudio();
      sharedVoicePrimeTokenRef.current += 1;
      const tryPlayElement = async (htmlAudio: HTMLAudioElement): Promise<boolean> => {
        const blob = new Blob([wavBuffer.slice(0)], { type: 'audio/wav' });
        const url = URL.createObjectURL(blob);
        htmlAudio.muted = false;
        htmlAudio.src = url;
        htmlAudio.volume = Math.max(
          0.7,
          Math.min(1, (Math.max(40, afGainPctRef.current) / 100) * Math.min(1, gain * 0.92))
        );
        arrlHtmlAudioRef.current = { audio: htmlAudio, url };
        htmlAudio.onended = () => {
          stopArrlHtmlAudio();
          onEnded();
        };
        htmlAudio.onerror = () => {
          stopArrlHtmlAudio();
          onEnded();
        };
        htmlAudio.load();
        await htmlAudio.play();
        sharedVoiceHtmlAudioPrimedRef.current = true;
        return true;
      };
      const shared = ensureSharedVoiceHtmlAudio();
      if (shared) {
        try {
          return await tryPlayElement(shared);
        } catch {
          stopArrlHtmlAudio();
        }
      }
      try {
        return await tryPlayElement(new Audio());
      } catch {
        stopArrlHtmlAudio();
        return false;
      }
    },
    [ensureSharedVoiceHtmlAudio, stopArrlHtmlAudio, stopRoamingHtmlAudio]
  );
  const [noiseReductionPct, setNoiseReductionPct] = useState(48);
  const [notchPct, setNotchPct] = useState(20);
  const [noiseBlankerPct, setNoiseBlankerPct] = useState(0);
  const [audioEnabled, setAudioEnabled] = useState<boolean>(STARTUP_TRANSCEIVER_STATE.audioEnabled);
  const audioEnabledRef = useRef(audioEnabled);
  audioEnabledRef.current = audioEnabled;
  const [audioRunning, setAudioRunning] = useState<boolean>(false);
  const [audioGestureUnlocked, setAudioGestureUnlocked] = useState<boolean>(false);
  const audioUnlockedAtRef = useRef<number>(0);
  const prevAudioRunningRef = useRef<boolean>(false);
  const [isPoweredOn, setIsPoweredOn] = useState<boolean>(STARTUP_TRANSCEIVER_STATE.isPoweredOn);
  const isPoweredOnRef = useRef(isPoweredOn);
  isPoweredOnRef.current = isPoweredOn;

  // Scope Controls
  const [spanKhz, setSpanKhz] = useState(() => getDefaultSpanKhzForBandAndMode('20m', 'USB'));
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    setSpanKhz(getDefaultSpanKhzForBandAndMode(activeBand, mode));
  }, [activeBand, mode]);

  // TX / PTT / Mic / Keyer (up to 100W RF, 15W startup default; mic strictly inactive in RX)
  const pttMicRef = useRef<PttMicState>(createStartupPttMicState());
  const [isTransmitting, setIsTransmitting] = useState(false);
  const isTransmittingRef = useRef(isTransmitting);
  isTransmittingRef.current = isTransmitting;
  const [pttHeld, setPttHeld] = useState(false);
  const [pttLatched, setPttLatched] = useState(false);
  const [micEnabled, setMicEnabled] = useState(false);
  const [micLevelDb, setMicLevelDb] = useState(-55.0);
  const [rxNoiseLevelDb, setRxNoiseLevelDb] = useState(-39.0);
  const lastMicCallbackRef = useRef<{ db: number; atMs: number }>({ db: -55, atMs: 0 });
  const [micRms, setMicRms] = useState(0);
  const micRmsRef = useRef(micRms);
  micRmsRef.current = micRms;
  const [alcPct, setAlcPct] = useState(0);
  const [alcNormalized, setAlcNormalized] = useState(0);
  const [compressionPct, setCompressionPct] = useState(initialSaved?.compressionPct ?? 5);
  const [sMeterDbPerStep, setSMeterDbPerStep] = useState<number>(() =>
    clampSMeterDbPerStep(initialSaved?.sMeterDbPerStep)
  );
  const [txPowerW, setTxPowerW] = useState(DEFAULT_TX_POWER_W);
  const [paEnabled, setPaEnabled] = useState(false);
  const [paGainDb, setPaGainDb] = useState<PaGainDb>(10);
  const [txSMeterState, setTxSMeterState] = useState<{ text: string; normalized: number } | null>(null);
  const [rxSMeterState, setRxSMeterState] = useState<{ text: string; normalized: number } | null>(null);

  // CW State
  const [cwWpm, setCwWpm] = useState(15);
  const [cwDecodeEnabled, setCwDecodeEnabled] = useState(true);
  const [cwDecodedText, setCwDecodedText] = useState('READY FOR LIVE CW RX / TX');
  const [cwTextInput, setCwTextInput] = useState('');
  const [isSendingCw, setIsSendingCw] = useState(false);
  const isSendingCwRef = useRef(isSendingCw);
  isSendingCwRef.current = isSendingCw;
  const [cwTxProgress, setCwTxProgress] = useState(0);
  const [cwFeed, setCwFeed] = useState<DigitalFeedLine[]>([]);
  const cwEndTimerRef = useRef<number | null>(null);
  const cwProgressTimerRef = useRef<number | null>(null);

  // RTTY / JTTY / SSTV / FT8 State
  const [rttyConfig, setRttyConfig] = useState<RttyConfig>(DEFAULT_RTTY_CONFIG);
  const rttyConfigRef = useRef(rttyConfig);
  rttyConfigRef.current = rttyConfig;
  const [rttyFeed, setRttyFeed] = useState<DigitalFeedLine[]>([]);
  const [isSendingRtty, setIsSendingRtty] = useState(false);
  const [jttyConfig, setJttyConfig] = useState<JttyConfig>(DEFAULT_JTTY_CONFIG);
  const jttyConfigRef = useRef(jttyConfig);
  jttyConfigRef.current = jttyConfig;
  const ft8AudioFreqRef = useRef<number>(1250);
  const sstvModeRef = useRef<SstvModeId>('Robot 36');
  const [jttyFeed, setJttyFeed] = useState<DigitalFeedLine[]>([]);
  const [isSendingJtty, setIsSendingJtty] = useState(false);
  const [sstvRxFrame, setSstvRxFrame] = useState<SstvFramePayload | null>(null);
  const [sstvRxProgress, setSstvRxProgress] = useState(0);
  const [sstvRxStats, setSstvRxStats] = useState<{
    visDetected: boolean;
    syncLocks: number;
    sourceLabel: string;
  } | null>(null);
  const [sstvGallery, setSstvGallery] = useState<SstvFramePayload[]>([]);
  const [isSendingSstv, setIsSendingSstv] = useState(false);
  const [sstvTxProgress, setSstvTxProgress] = useState(0);
  const [ft8Log, setFt8Log] = useState<Ft8DecodedLine[]>([]);
  const [isSendingFt8, setIsSendingFt8] = useState(false);
  const digitalTimerRef = useRef<number | null>(null);
  const digitalProgressRef = useRef<number | null>(null);
  const sstvRxSweepRef = useRef<number | null>(null);
  const atuTimerRef = useRef<number | null>(null);
  const mainConsoleRef = useRef<HTMLElement | null>(null);

  // Live DX Cluster & Admin State
  const [clusterSpots, setClusterSpots] = useState<DxClusterSpot[]>([]);
  const [adminToken, setAdminToken] = useState<string | null>(null); // In-memory only
  const [adminNotice, setAdminNotice] = useState<AdminNotice | null>(null);
  const [removedBanner, setRemovedBanner] = useState<string | null>(null);

  // Propagation & Logbook & Modals
  const [propagation, setPropagation] = useState<PropagationConditions>(() =>
    computeHourlyPropagationSnapshot(Date.now())
  );
  const [isRefreshingHourlyProp, setIsRefreshingHourlyProp] = useState(false);
  const [qsos, setQsos] = useState<QsoEntry[]>(() => loadLocalQsoLog(logbookOwnerScope));
  const [showPropModal, setShowPropModal] = useState(false);
  const [showQsoModal, setShowQsoModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showLearnModal, setShowLearnModal] = useState(false);
  const [showCallsignModal, setShowCallsignModal] = useState(false);
  const [showAdminModal, setShowAdminModal] = useState(false);
  const [isLocatingGps, setIsLocatingGps] = useState(false);
  const locatingGpsRef = useRef(false);
  const [gpsStatusMessage, setGpsStatusMessage] = useState<string | null>(null);
  const [settingsGpsHint, setSettingsGpsHint] = useState<string | null>(null);
  const [settingsSuggestedQth, setSettingsSuggestedQth] = useState<QthLocation | null>(null);

  // Beginner Learning Progress
  const [checklist, setChecklist] = useState({
    tunedBand: false,
    rotatedAntenna: false,
    checkedPropagation: false,
    transmittedOrCw: false,
    loggedQso: false,
  });

  const wsRef = useRef<WebSocket | null>(null);
  const audioEngineRef = useRef<SdrAudioEngine | null>(null);
  if (!audioEngineRef.current && typeof window !== 'undefined') {
    audioEngineRef.current = new SdrAudioEngine();
  }

  const signalBurstsRef = useRef<WaterfallSignalBurst[]>([]);
  const recordSignalBurst = useCallback((burst: Omit<WaterfallSignalBurst, 'startedAtMs' | 'expiresAtMs'> & { durationMs: number }) => {
    const now = Date.now();
    const active = signalBurstsRef.current.filter((b) => b.expiresAtMs > now && b.id !== burst.id);
    active.push({
      ...burst,
      startedAtMs: now,
      expiresAtMs: now + Math.max(200, burst.durationMs),
    });
    signalBurstsRef.current = active.slice(-48);
  }, []);

  const currentFreqHz = activeVfo === 'A' ? vfoAFreqHz : vfoBFreqHz;
  const isJttyTeleprinter =
    activeModuleTab === 'jtty' ||
    (activeModuleTab !== 'rtty' && mode === 'RTTY' && teleprinterVariant === 'JTTY');
  const rttyFineRxOffsetHz = isJttyTeleprinter
    ? jttyConfig.fineOffsetHz
    : mode === 'RTTY' || activeModuleTab === 'rtty'
    ? rttyConfig.fineOffsetHz
    : 0;
  const effectiveRxFreqHz = currentFreqHz + ritHz + clarifierHz + rttyFineRxOffsetHz;
  const activeBandRef = useRef(activeBand);
  activeBandRef.current = activeBand;
  const effectiveRxFreqRef = useRef(effectiveRxFreqHz);
  effectiveRxFreqRef.current = effectiveRxFreqHz;
  const qthRef = useRef(qth);
  qthRef.current = qth;
  const propagationRef = useRef(propagation);
  propagationRef.current = propagation;
  const filterWidthKhzRef = useRef(filterWidthKhz);
  filterWidthKhzRef.current = filterWidthKhz;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const antennaIdRef = useRef(antennaId);
  antennaIdRef.current = antennaId;
  const rotorHeadingDegRef = useRef(rotorHeadingDeg);
  rotorHeadingDegRef.current = rotorHeadingDeg;
  const txPowerWRef = useRef(txPowerW);
  txPowerWRef.current = txPowerW;
  const rfGainPctRef = useRef(rfGainPct);
  rfGainPctRef.current = rfGainPct;

  const currentSwr = useMemo(
    () => computeSwr(antennaId, activeBand, atuMatchFactor, currentFreqHz),
    [antennaId, activeBand, atuMatchFactor, currentFreqHz]
  );
  const currentSwrRef = useRef(currentSwr);
  currentSwrRef.current = currentSwr;
  const currentSwrBandRef = useRef<BandId>(activeBand);
  currentSwrBandRef.current = activeBand;

  // Evaluate connected users + all live simultaneous Roaming AI HF operators through real DR2W/VOACAP propagation & user antenna aim
  const evaluatedStations = useMemo(() => {
    const realStations: RemoteStation[] = remotePeers.filter((p) => p.id !== clientId && !p.isBeacon);
    const roamingStationsList: RemoteStation[] = [];
    const seenOpIds = new Set<string>();
    if (roamingAi) {
      seenOpIds.add(roamingAi.operatorId);
      roamingStationsList.push({
        ...roamingAi.station,
        isTransmitting: roamingAi.station.isTransmitting || roamingAiSpeaking,
      });
    }
    for (const entry of roamingAiRoster) {
      if (seenOpIds.has(entry.operatorId)) continue;
      seenOpIds.add(entry.operatorId);
      roamingStationsList.push({
        ...entry.station,
        isTransmitting: false,
      });
    }
    const combinedStations: RemoteStation[] = [...realStations, ...roamingStationsList];
    return combinedStations.map((station) => ({
      station,
      evalResult: isRoamingAiStationId(station.id)
        ? evaluateRoamingAiLink({
            station,
            userQth: qth,
            rxBand: activeBand,
            rxFrequencyHz: effectiveRxFreqHz,
            rxMode: mode,
            rxFilterWidthKhz: filterWidthKhz,
            userAntennaId: antennaId,
            userRotorHeadingDeg: rotorHeadingDeg,
            userRfGainPct: rfGainPct,
            userPowerW: txPowerW,
            userSwr: station.band === activeBand ? currentSwr : undefined,
            atuMatchFactor: station.band === activeBand ? atuMatchFactor : 0,
            conditions: propagation,
            sMeterDbPerStep,
          }).rxEval
        : evaluateRemoteSignal({
            station,
            rxQth: qth,
            rxBand: activeBand,
            rxFrequencyHz: effectiveRxFreqHz,
            rxMode: mode,
            rxFilterWidthKhz: filterWidthKhz,
            rxAntennaId: antennaId,
            rxRotorHeadingDeg: rotorHeadingDeg,
            rxRfGainPct: rfGainPct,
            rxSwr: station.band === activeBand ? currentSwr : undefined,
            conditions: propagation,
            sMeterDbPerStep,
          }),
    }));
  }, [
    remotePeers,
    roamingAi,
    roamingAiRoster,
    roamingAiSpeaking,
    clientId,
    qth,
    activeBand,
    effectiveRxFreqHz,
    mode,
    filterWidthKhz,
    antennaId,
    rotorHeadingDeg,
    rfGainPct,
    txPowerW,
    currentSwr,
    atuMatchFactor,
    propagation,
    sMeterDbPerStep,
  ]);

  const roamingAiEvalEntry = useMemo(
    () => (roamingAi ? evaluatedStations.find((s) => s.station.id === roamingAi.station.id) ?? null : null),
    [evaluatedStations, roamingAi]
  );

  const allGlobalStationsWithRoaming = useMemo(() => {
    const roamingEntries: RemoteStation[] = [];
    const seenOpIds = new Set<string>();
    const seenStationIds = new Set<string>();
    if (roamingAi) {
      seenOpIds.add(roamingAi.operatorId);
      seenStationIds.add(roamingAi.station.id);
      roamingEntries.push({
        ...roamingAi.station,
        isTransmitting: roamingAi.station.isTransmitting || roamingAiSpeaking,
      });
    }
    for (const entry of roamingAiRoster) {
      if (seenOpIds.has(entry.operatorId)) continue;
      seenOpIds.add(entry.operatorId);
      seenStationIds.add(entry.station.id);
      roamingEntries.push({
        ...entry.station,
        isTransmitting: false,
      });
    }
    if (roamingEntries.length === 0) return allGlobalStations;
    const filtered = allGlobalStations.filter((st) => !seenStationIds.has(st.id) && !isRoamingAiStationId(st.id));
    return [...roamingEntries, ...filtered];
  }, [allGlobalStations, roamingAi, roamingAiRoster, roamingAiSpeaking]);

  const evaluatedStationsRef = useRef(evaluatedStations);
  evaluatedStationsRef.current = evaluatedStations;

  // Evaluate 20m ARRL NEWS (14.290 USB), 40m Male/Female Ham QSO (7.185 LSB), and 80m ARRL NEWS (3.990 LSB)
  // according to BOTH live VOACAP propagation and the active antenna (gain, aim, resonance, SWR/ATU)
  const arrlNewsBeaconEvals = useMemo(
    () =>
      ALL_VOICE_BEACONS.map((beacon) => ({
        station: beacon,
        evalResult: evaluateArrlNewsSignal({
          station: beacon,
          rxQth: qth,
          rxBand: activeBand,
          rxFrequencyHz: effectiveRxFreqHz,
          rxMode: mode,
          rxFilterWidthKhz: filterWidthKhz,
          rxAntennaId: antennaId,
          rxRotorHeadingDeg: rotorHeadingDeg,
          rxRfGainPct: rfGainPct,
          rxSwr: beacon.band === activeBand ? currentSwr : undefined,
          atuMatchFactor: beacon.band === activeBand ? atuMatchFactor : 0,
          conditions: propagation,
          sMeterDbPerStep,
        }),
      })),
    [
      qth,
      activeBand,
      effectiveRxFreqHz,
      mode,
      filterWidthKhz,
      antennaId,
      rotorHeadingDeg,
      rfGainPct,
      currentSwr,
      atuMatchFactor,
      propagation,
      sMeterDbPerStep,
    ]
  );

  // Tuned voice beacon (20m ARRL, 40m Ham QSO, or 80m ARRL) by frequency (even if propagation is closed, for tooltip feedback)
  const tunedFrequencyArrlEval = useMemo(() => {
    const matchedBeacon = findTunedVoiceBeacon(activeBand, effectiveRxFreqHz, filterWidthKhz);
    if (!matchedBeacon) return null;
    return arrlNewsBeaconEvals.find((item) => item.station.id === matchedBeacon.id) ?? null;
  }, [arrlNewsBeaconEvals, activeBand, effectiveRxFreqHz, filterWidthKhz]);

  // Audible voice beacon strictly gated by real VOACAP propagation & readable SNR
  const activeArrlNewsEval = useMemo(() => {
    if (!tunedFrequencyArrlEval) return null;
    return canHearArrlNewsByPropagation(tunedFrequencyArrlEval.evalResult)
      ? tunedFrequencyArrlEval
      : null;
  }, [tunedFrequencyArrlEval]);

  const mapAndBeaconStations = useMemo(
    () => [...evaluatedStations, ...arrlNewsBeaconEvals],
    [evaluatedStations, arrlNewsBeaconEvals]
  );

  const paResult = useMemo(
    () =>
      computePowerAmpOutput({
        exciterPowerW: txPowerW,
        swr: currentSwr,
        paEnabled: paEnabled && isPoweredOn,
        gainDb: paGainDb,
      }),
    [txPowerW, currentSwr, paEnabled, paGainDb, isPoweredOn]
  );

  const deliveredPowerW = paResult.outputPowerW;
  const effectivePropPowerW = deliveredPowerW;
  const deliveredPowerWRef = useRef(deliveredPowerW);
  deliveredPowerWRef.current = deliveredPowerW;

  const roamingAiLink: RoamingAiLinkEvaluation | null = useMemo(() => {
    if (!roamingAi) return null;
    return evaluateRoamingAiLink({
      station: {
        ...roamingAi.station,
        isTransmitting: roamingAi.station.isTransmitting || roamingAiSpeaking,
      },
      userQth: qth,
      rxBand: activeBand,
      rxFrequencyHz: effectiveRxFreqHz,
      rxMode: mode,
      rxFilterWidthKhz: filterWidthKhz,
      userAntennaId: antennaId,
      userRotorHeadingDeg: rotorHeadingDeg,
      userRfGainPct: rfGainPct,
      userPowerW: deliveredPowerW,
      userSwr: roamingAi.station.band === activeBand ? currentSwr : undefined,
      atuMatchFactor: roamingAi.station.band === activeBand ? atuMatchFactor : 0,
      conditions: propagation,
      sMeterDbPerStep,
    });
  }, [
    roamingAi,
    roamingAiSpeaking,
    qth,
    activeBand,
    effectiveRxFreqHz,
    mode,
    filterWidthKhz,
    antennaId,
    rotorHeadingDeg,
    rfGainPct,
    deliveredPowerW,
    currentSwr,
    atuMatchFactor,
    propagation,
    sMeterDbPerStep,
  ]);
  const roamingAiLinkRef = useRef<RoamingAiLinkEvaluation | null>(null);
  roamingAiLinkRef.current = roamingAiLink;

  const bandDeliveredPowerByBand = useMemo(() => {
    const map = {} as Record<BandId, number>;
    for (const b of BANDS) {
      const bandSwr =
        b.id === activeBand ? currentSwr : computeSwr(antennaId, b.id, 0, b.defaultHz);
      map[b.id] = computePowerAmpOutput({
        exciterPowerW: txPowerW,
        swr: bandSwr,
        paEnabled: paEnabled && isPoweredOn,
        gainDb: paGainDb,
      }).outputPowerW;
    }
    return map;
  }, [activeBand, currentSwr, antennaId, txPowerW, paEnabled, isPoweredOn, paGainDb]);

  const bandConditionsByBand = useMemo(() => {
    const map = {} as Record<BandId, ReturnType<typeof evaluateBandCondition>>;
    for (const b of BANDS) {
      const bandSwr =
        b.id === activeBand ? currentSwr : computeSwr(antennaId, b.id, 0, b.defaultHz);
      map[b.id] = evaluateBandCondition(b.id, propagation, qth, {
        powerW: bandDeliveredPowerByBand[b.id],
        antennaId,
        rotorHeadingDeg,
        swr: bandSwr,
      });
    }
    return map;
  }, [activeBand, currentSwr, antennaId, bandDeliveredPowerByBand, propagation, qth, rotorHeadingDeg]);

  const bandCondition = bandConditionsByBand[activeBand];
  const bandConditionRef = useRef(bandCondition);
  bandConditionRef.current = bandCondition;

  // Strongest live incoming station in passband for S-Meter (includes AI voice channels 14.290 / 7.185 / 3.990 MHz)
  const bestInPassband = useMemo(() => {
    const candidates = evaluatedStations.filter(
      (s) => s.station.isTransmitting && s.evalResult.inPassband
    );
    if (activeArrlNewsEval) {
      candidates.push(activeArrlNewsEval);
    }
    if (candidates.length > 0) {
      return candidates.reduce((best, cur) =>
        cur.evalResult.rxPowerDbm > best.evalResult.rxPowerDbm ? cur : best
      );
    }
    return null;
  }, [evaluatedStations, activeArrlNewsEval]);

  const localNoiseFloorDbm = bandCondition.noiseDbm + (rfGainPct - 50) * 0.15;
  const sMeterDbm = bestInPassband
    ? Math.max(bestInPassband.evalResult.noiseFloorDbm, bestInPassband.evalResult.rxPowerDbm)
    : localNoiseFloorDbm;
  const sMeterText = dbmToSMeterText(sMeterDbm, sMeterDbPerStep);
  const sMeterNormalized = dbmToNormalizedMeter(sMeterDbm, sMeterDbPerStep);

  const rxBandPerf = useMemo(
    () => getEffectiveAntennaBandPerformance(antennaId, activeBand),
    [antennaId, activeBand]
  );
  const isAntennaResonant = useMemo(
    () => getAntennaSpec(antennaId).resonantBands.includes(activeBand),
    [antennaId, activeBand]
  );
  const isAntennaResonantRef = useRef(isAntennaResonant);
  isAntennaResonantRef.current = isAntennaResonant;

  const rxAudioProfile = useMemo(
    () =>
      computeAntennaPropagationRxProfile({
        noiseFloorDbm: bandCondition.noiseDbm,
        antennaNoiseRejectionDb: rxBandPerf.noiseRejectionDb,
        antennaBandResonant: isAntennaResonant,
        swr: currentSwr,
        antennaForwardGainDbi: rxBandPerf.forwardGainDbi,
        kIndex: propagation.kIndex,
        auroraActive: propagation.auroraActive,
        propagationRating: bandCondition.rating,
        sporadicE: propagation.sporadicE,
      }),
    [
      bandCondition.noiseDbm,
      bandCondition.rating,
      rxBandPerf.noiseRejectionDb,
      rxBandPerf.forwardGainDbi,
      isAntennaResonant,
      currentSwr,
      propagation.kIndex,
      propagation.auroraActive,
      propagation.sporadicE,
    ]
  );
  const rxAudioProfileRef = useRef(rxAudioProfile);
  rxAudioProfileRef.current = rxAudioProfile;

  const txAntennaAudio = useMemo(
    () =>
      computeTxAntennaAudioDrive({
        requestedPowerW: paResult.paActive ? paResult.outputPowerW : txPowerW,
        deliveredPowerW,
        swr: currentSwr,
        paActive: paResult.paActive,
        paTripped: paResult.paTripped,
        isResonant: isAntennaResonant,
        propagationRating: bandCondition.rating,
        auroraActive: propagation.auroraActive,
        kIndex: propagation.kIndex,
      }),
    [
      paResult.paActive,
      paResult.outputPowerW,
      paResult.paTripped,
      txPowerW,
      deliveredPowerW,
      currentSwr,
      isAntennaResonant,
      bandCondition.rating,
      propagation.auroraActive,
      propagation.kIndex,
    ]
  );
  const txAntennaAudioRef = useRef(txAntennaAudio);
  txAntennaAudioRef.current = txAntennaAudio;

  // Refs for smooth 30Hz TX S-Meter ballistics without resetting timers on prop ticks
  const txMeterParamsRef = useRef({
    mode,
    deliveredPowerW,
    paActive: paResult.paActive,
    micEnabled,
    compressionPct,
    isTuningAtu,
    rxNorm: sMeterNormalized,
  });
  txMeterParamsRef.current = {
    mode,
    deliveredPowerW,
    paActive: paResult.paActive,
    micEnabled,
    compressionPct,
    isTuningAtu,
    rxNorm: sMeterNormalized,
  };

  useEffect(() => {
    if (!isPoweredOn || !isTransmitting) {
      setTxSMeterState(null);
      return;
    }

    let currentNorm = txMeterParamsRef.current.rxNorm;
    let lastTickMs = performance.now();

    const sampleMeter = () => {
      const nowMs = performance.now();
      const dtSec = Math.max(0.01, (nowMs - lastTickMs) / 1000);
      lastTickMs = nowMs;

      const p = txMeterParamsRef.current;
      const toneTel = audioEngineRef.current?.getToneTelemetry();
      const hasTone = toneTel && toneTel.mode !== 'IDLE';
      const target = computeTxSMeterReading({
        mode: p.mode,
        deliveredPowerW: p.deliveredPowerW,
        maxPowerW: p.paActive ? MAX_PA_POWER_W : MAX_TX_POWER_W,
        micRms: micRmsRef.current,
        micEnabled: p.micEnabled,
        compressionPct: p.compressionPct,
        keyDown: hasTone ? toneTel.markActive : undefined,
        toneFreqHz: hasTone ? toneTel.freqHz : undefined,
        isTuningAtu: p.isTuningAtu,
        timeSec: nowMs / 1000,
      });

      currentNorm = stepMeterNeedleNormalized(currentNorm, target.normalized, dtSec);
      setTxSMeterState({
        text: target.text,
        normalized: currentNorm,
      });
    };

    sampleMeter();
    const timer = window.setInterval(sampleMeter, 34);
    return () => window.clearInterval(timer);
  }, [isPoweredOn, isTransmitting]);

  // Live 30Hz RX RF/S-Meter needle ballistics so AI voice frequencies (20m/40m/80m) & incoming stations
  // visibly swing with speech modulation, ionospheric QSB/aurora flutter, and passband tuning skirt
  const rxSMeterParamsRef = useRef({
    noiseFloorDbm: bestInPassband ? bestInPassband.evalResult.noiseFloorDbm : localNoiseFloorDbm,
    signalDbm: bestInPassband ? bestInPassband.evalResult.rxPowerDbm : null,
    hasSignal: Boolean(bestInPassband),
    isVoiceSignal: Boolean(
      bestInPassband &&
        (bestInPassband.station.mode === 'USB' ||
          bestInPassband.station.mode === 'LSB' ||
          bestInPassband.station.mode === 'AM')
    ),
    isAiVoiceActive: Boolean(
      bestInPassband &&
        ((activeArrlNewsEval && bestInPassband.station.id === activeArrlNewsEval.station.id) ||
          (roamingAiSpeaking && roamingAi && bestInPassband.station.id === roamingAi.station.id))
    ),
    freqOffsetHz: bestInPassband?.evalResult.freqOffsetHz ?? 0,
    filterWidthKhz,
    reliabilityPct: bestInPassband?.evalResult.reliabilityPct,
    auroraFlutter: bestInPassband?.evalResult.auroraFlutter ?? (propagation.auroraActive ? 0.5 : 0),
    rfGainPct,
    sMeterDbPerStep,
  });
  rxSMeterParamsRef.current = {
    noiseFloorDbm: bestInPassband ? bestInPassband.evalResult.noiseFloorDbm : localNoiseFloorDbm,
    signalDbm: bestInPassband ? bestInPassband.evalResult.rxPowerDbm : null,
    hasSignal: Boolean(bestInPassband),
    isVoiceSignal: Boolean(
      bestInPassband &&
        (bestInPassband.station.mode === 'USB' ||
          bestInPassband.station.mode === 'LSB' ||
          bestInPassband.station.mode === 'AM')
    ),
    isAiVoiceActive: Boolean(
      bestInPassband &&
        ((activeArrlNewsEval && bestInPassband.station.id === activeArrlNewsEval.station.id) ||
          (roamingAiSpeaking && roamingAi && bestInPassband.station.id === roamingAi.station.id))
    ),
    freqOffsetHz: bestInPassband?.evalResult.freqOffsetHz ?? 0,
    filterWidthKhz,
    reliabilityPct: bestInPassband?.evalResult.reliabilityPct,
    auroraFlutter: bestInPassband?.evalResult.auroraFlutter ?? (propagation.auroraActive ? 0.5 : 0),
    rfGainPct,
    sMeterDbPerStep,
  };

  useEffect(() => {
    if (!isPoweredOn || isTransmitting) {
      setRxSMeterState(null);
      return;
    }

    let currentNorm = dbmToNormalizedMeter(
      rxSMeterParamsRef.current.hasSignal && rxSMeterParamsRef.current.signalDbm !== null
        ? Math.max(rxSMeterParamsRef.current.noiseFloorDbm, rxSMeterParamsRef.current.signalDbm)
        : rxSMeterParamsRef.current.noiseFloorDbm,
      rxSMeterParamsRef.current.sMeterDbPerStep
    );
    let currentDbm =
      rxSMeterParamsRef.current.hasSignal && rxSMeterParamsRef.current.signalDbm !== null
        ? Math.max(rxSMeterParamsRef.current.noiseFloorDbm, rxSMeterParamsRef.current.signalDbm)
        : rxSMeterParamsRef.current.noiseFloorDbm;
    let lastTickMs = performance.now();

    const sampleRxMeter = () => {
      const nowMs = performance.now();
      const dtSec = Math.max(0.01, (nowMs - lastTickMs) / 1000);
      lastTickMs = nowMs;

      const p = rxSMeterParamsRef.current;
      const liveVoiceEnv = p.isAiVoiceActive
        ? audioEngineRef.current?.getVoiceBulletinEnvelope() ?? null
        : null;

      const target = computeRxSMeterReading({
        noiseFloorDbm: p.noiseFloorDbm,
        signalDbm: p.signalDbm,
        hasSignal: p.hasSignal,
        isVoiceSignal: p.isVoiceSignal,
        voiceEnvelope: liveVoiceEnv,
        freqOffsetHz: p.freqOffsetHz,
        filterWidthKhz: p.filterWidthKhz,
        reliabilityPct: p.reliabilityPct,
        auroraFlutter: p.auroraFlutter,
        rfGainPct: p.rfGainPct,
        timeSec: nowMs / 1000,
        sMeterDbPerStep: p.sMeterDbPerStep,
      });

      currentNorm = stepMeterNeedleNormalized(currentNorm, target.normalized, dtSec);
      const tau = target.dbm >= currentDbm ? 0.045 : 0.16;
      const alpha = 1 - Math.exp(-Math.min(0.25, dtSec) / tau);
      currentDbm = currentDbm + (target.dbm - currentDbm) * alpha;

      setRxSMeterState({
        text: dbmToSMeterText(currentDbm, p.sMeterDbPerStep),
        normalized: currentNorm,
      });
    };

    sampleRxMeter();
    const timer = window.setInterval(sampleRxMeter, 34);
    return () => window.clearInterval(timer);
  }, [isPoweredOn, isTransmitting]);

  const displayedSMeterText =
    isPoweredOn && isTransmitting && txSMeterState
      ? txSMeterState.text
      : isPoweredOn && !isTransmitting && rxSMeterState
      ? rxSMeterState.text
      : sMeterText;
  const displayedSMeterNormalized =
    isPoweredOn && isTransmitting && txSMeterState
      ? txSMeterState.normalized
      : isPoweredOn && !isTransmitting && rxSMeterState
      ? rxSMeterState.normalized
      : sMeterNormalized;

  // Sync Web Audio DSP parameters (including antenna capabilities & live propagation)
  useEffect(() => {
    audioEngineRef.current?.updateParams({
      afGainPct,
      rfGainPct,
      noiseReductionPct,
      notchPct,
      noiseBlankerPct,
      filterWidthKhz,
      mode,
      isTransmitting: isTransmitting && isPoweredOn,
      audioEnabled: audioEnabled && isPoweredOn,
      noiseFloorDbm: bandCondition.noiseDbm,
      bestSignalSnrDb: bestInPassband?.evalResult.snrDb ?? 0,
      bestSignalInPassband: Boolean(bestInPassband),
      auroraFlutter: bestInPassband?.evalResult.auroraFlutter ?? (propagation.auroraActive ? 0.5 : 0),
      compressionPct,
      isPoweredOn,
      antennaNoiseRejectionDb: rxBandPerf.noiseRejectionDb,
      antennaBandResonant: isAntennaResonant,
      antennaSwr: currentSwr,
      antennaForwardGainDbi: rxBandPerf.forwardGainDbi,
      txAudioDrive: txAntennaAudio.txAudioDrive,
      sidetoneGainScale: txAntennaAudio.sidetoneGainScale,
      propagationRating: bandCondition.rating,
      kIndex: propagation.kIndex,
      auroraActive: propagation.auroraActive,
      sporadicE: propagation.sporadicE,
    });
  }, [
    afGainPct,
    rfGainPct,
    noiseReductionPct,
    notchPct,
    noiseBlankerPct,
    filterWidthKhz,
    mode,
    isTransmitting,
    audioEnabled,
    isPoweredOn,
    bandCondition.noiseDbm,
    bandCondition.rating,
    bestInPassband,
    propagation.auroraActive,
    propagation.kIndex,
    propagation.sporadicE,
    compressionPct,
    rxBandPerf.noiseRejectionDb,
    rxBandPerf.forwardGainDbi,
    isAntennaResonant,
    currentSwr,
    txAntennaAudio.txAudioDrive,
    txAntennaAudio.sidetoneGainScale,
  ]);

  // Keep PTT section LED VU bar & ALC responsive during Voice PTT AND all Digital TX modes (CW, RTTY, JTTY, SSTV, FT8, DIGITAL)
  const activeDigitalTxMode: ActiveDigitalTxMode | null = isSendingCw
    ? 'CW'
    : isSendingJtty
    ? 'JTTY'
    : isSendingRtty
    ? 'RTTY'
    : isSendingSstv
    ? 'SSTV'
    : isSendingFt8
    ? 'FT8'
    : null;

  const txAudioMeterParamsRef = useRef({
    mode,
    activeDigitalTxMode,
    micEnabled,
    compressionPct,
    swr: currentSwr,
    txPowerW,
    deliveredPowerW,
    paActive: paResult.paActive,
    isTuningAtu,
  });
  txAudioMeterParamsRef.current = {
    mode,
    activeDigitalTxMode,
    micEnabled,
    compressionPct,
    swr: currentSwr,
    txPowerW,
    deliveredPowerW,
    paActive: paResult.paActive,
    isTuningAtu,
  };

  useEffect(() => {
    if (!isPoweredOn || !isTransmitting) {
      lastMicCallbackRef.current = { db: -55, atMs: 0 };
      setAlcPct(0);
      setAlcNormalized(0);
      return;
    }

    let currentAlcNorm = 0;
    let lastTickMs = performance.now();

    const sampleTxLevel = () => {
      const p = txAudioMeterParamsRef.current;
      const nowPerfMs = performance.now();
      const dtSec = Math.max(0.01, (nowPerfMs - lastTickMs) / 1000);
      lastTickMs = nowPerfMs;

      const nowMs = Date.now();
      const tel = audioEngineRef.current?.getToneTelemetry();
      const liveTxAnalyserDb = audioEngineRef.current?.getTxAudioLevelDb() ?? null;
      const freshCallbackDb =
        nowMs - lastMicCallbackRef.current.atMs <= 300 ? lastMicCallbackRef.current.db : null;
      const rmsFallbackDb =
        p.micEnabled && micRmsRef.current > 0.002
          ? Math.max(-55, Math.min(-0.5, 20 * Math.log10(micRmsRef.current)))
          : null;
      const liveMicCallbackDb =
        freshCallbackDb !== null || rmsFallbackDb !== null
          ? Math.max(freshCallbackDb ?? -55, rmsFallbackDb ?? -55)
          : null;

      const reading = computeTxAudioMeterLevel({
        isPoweredOn: true,
        isTransmitting: true,
        mode: p.mode,
        activeDigitalTx: p.activeDigitalTxMode,
        micEnabled: p.micEnabled,
        liveMicCallbackDb,
        liveTxAnalyserDb,
        txAudioDrive: txAntennaAudioRef.current.txAudioDrive,
        compressionPct: p.compressionPct,
        swr: p.swr,
        txPowerW: p.txPowerW,
        deliveredPowerW: p.deliveredPowerW,
        paActive: p.paActive,
        isTuningAtu: p.isTuningAtu,
        toneTelemetry: tel,
        nowSec: nowPerfMs / 1000,
      });

      currentAlcNorm = stepMeterNeedleNormalized(currentAlcNorm, reading.alcPct / 100, dtSec);
      setMicLevelDb(reading.db);
      setAlcPct(Math.round(currentAlcNorm * 100));
      setAlcNormalized(currentAlcNorm);
    };

    sampleTxLevel();
    const timer = window.setInterval(sampleTxLevel, 34);
    return () => window.clearInterval(timer);
  }, [isPoweredOn, isTransmitting]);

  // Sample live idle receiver white noise (QRN / thermal hiss) for the VU display bar next to Mic
  const rxIdleNoiseParamsRef = useRef({
    rfGainPct,
    noiseReductionPct,
    noiseBlankerPct,
    filterWidthKhz,
    noiseFloorDbm: bandCondition.noiseDbm,
    mode,
    antennaNoiseRejectionDb: rxBandPerf.noiseRejectionDb,
    kIndex: propagation.kIndex,
    auroraActive: propagation.auroraActive,
    bestSignalInPassband: Boolean(bestInPassband),
    bestSignalSnrDb: bestInPassband?.evalResult.snrDb ?? -10,
  });
  rxIdleNoiseParamsRef.current = {
    rfGainPct,
    noiseReductionPct,
    noiseBlankerPct,
    filterWidthKhz,
    noiseFloorDbm: bandCondition.noiseDbm,
    mode,
    antennaNoiseRejectionDb: rxBandPerf.noiseRejectionDb,
    kIndex: propagation.kIndex,
    auroraActive: propagation.auroraActive,
    bestSignalInPassband: Boolean(bestInPassband),
    bestSignalSnrDb: bestInPassband?.evalResult.snrDb ?? -10,
  };

  useEffect(() => {
    if (!isPoweredOn) {
      setRxNoiseLevelDb(-55.0);
      return;
    }
    if (isTransmitting) return;

    const sampleIdleNoise = () => {
      const p = rxIdleNoiseParamsRef.current;
      const liveRxDb = audioEngineRef.current?.getRxAudioLevelDb() ?? null;
      const nextDb = computeIdleWhiteNoiseDb({
        isPoweredOn: true,
        rfGainPct: p.rfGainPct,
        noiseReductionPct: p.noiseReductionPct,
        noiseBlankerPct: p.noiseBlankerPct,
        filterWidthKhz: p.filterWidthKhz,
        noiseFloorDbm: p.noiseFloorDbm,
        mode: p.mode,
        antennaNoiseRejectionDb: p.antennaNoiseRejectionDb,
        kIndex: p.kIndex,
        auroraActive: p.auroraActive,
        bestSignalInPassband: p.bestSignalInPassband,
        bestSignalSnrDb: p.bestSignalSnrDb,
        liveRxDb,
      });
      setRxNoiseLevelDb(nextDb);
    };

    sampleIdleNoise();
    const timer = window.setInterval(sampleIdleNoise, 70);
    return () => window.clearInterval(timer);
  }, [isPoweredOn, isTransmitting]);

  // Smooth Rotor Slewing (only for rotatable antennas)
  const rotorNeedsSlew = getAntennaSpec(antennaId).isRotatable && rotorHeadingDeg !== rotorTargetDeg;
  useEffect(() => {
    if (!rotorNeedsSlew) return;
    const timer = window.setInterval(() => {
      setRotorHeadingDeg((cur) => stepRotorToward(cur, rotorTargetDeg, 3));
    }, 45);
    return () => window.clearInterval(timer);
  }, [rotorNeedsSlew, rotorTargetDeg]);

  // AI Voice Broadcast Receiver:
  // - 20m (14.290 MHz USB) & 80m (3.990 MHz LSB): W1AW ARRL News Bulletins
  // - 40m (7.185 MHz LSB): Male (Mark K2MRK) & Female (Elena G4ELN) Continuous Ham Radio QSO
  const arrlNewsAudioCacheRef = useRef<
    Partial<
      Record<
        ArrlNewsBand,
        {
          wavBuffer: ArrayBuffer;
          headlines: string[];
          updatedUtc: string;
          nextUpdateUtc: string;
          expiresAtMs: number;
          version: string;
        }
      >
    >
  >({});
  const ham40mAudioCacheRef = useRef<
    Record<
      number,
      {
        wavBuffer: ArrayBuffer;
        topicTitle: string;
        nextTopicIndex: number;
        version: string;
      }
    >
  >({});
  const ham40mTopicIndexRef = useRef<number>(0);
  const ham40mTotalTopicsRef = useRef<number>(30);
  const latestArrlNewsVersionRef = useRef<string>('');
  const [arrlReplayTick, setArrlReplayTick] = useState(0);
  const [arrlNewsStatus, setArrlNewsStatus] = useState<{
    state: 'idle' | 'loading' | 'playing' | 'error';
    band: VoiceBroadcastBand | null;
    message?: string;
  }>({ state: 'idle', band: null });

  // Combined station list for Spectrum Scope & Waterfall: only renders human peers or AI stations
  // that are actively transmitting / playing audio so quiet bands show pure noise floor.
  const waterfallStations = useMemo(
    () =>
      buildActiveWaterfallStations({
        evaluatedStations,
        roamingAiStationId: roamingAi?.station.id ?? null,
        roamingAiSpeaking,
        roamingAiLinkEval: roamingAiLink?.rxEval ?? null,
        voiceBeacons: arrlNewsBeaconEvals,
        isPoweredOn,
        isTransmitting,
        audioEnabled,
        playingVoiceBeaconBand: arrlNewsStatus.state === 'playing' ? arrlNewsStatus.band : null,
      }),
    [
      evaluatedStations,
      roamingAi,
      roamingAiSpeaking,
      roamingAiLink,
      arrlNewsBeaconEvals,
      isPoweredOn,
      isTransmitting,
      audioEnabled,
      arrlNewsStatus.state,
      arrlNewsStatus.band,
    ]
  );

  const activeArrlNewsEvalRef = useRef(activeArrlNewsEval);
  activeArrlNewsEvalRef.current = activeArrlNewsEval;
  const effectiveRxFreqHzRef = useRef(effectiveRxFreqHz);
  effectiveRxFreqHzRef.current = effectiveRxFreqHz;

  const isVoiceModeForArrl = mode === 'USB' || mode === 'LSB' || mode === 'AM';
  const tunedArrlBand: VoiceBroadcastBand | null =
    isPoweredOn &&
    !isTransmitting &&
    audioEnabled &&
    isVoiceModeForArrl &&
    activeArrlNewsEval &&
    (activeArrlNewsEval.station.band === '20m' ||
      activeArrlNewsEval.station.band === '40m' ||
      activeArrlNewsEval.station.band === '80m')
      ? activeArrlNewsEval.station.band
      : null;

  const tunedArrlBandRef = useRef<VoiceBroadcastBand | null>(null);
  tunedArrlBandRef.current = tunedArrlBand;

  const computeArrlVoiceGain = useCallback((evalItem: typeof activeArrlNewsEval): number => {
    if (!evalItem) return 0;
    const rawGain = computeArrlNewsRxGain({
      evalResult: evalItem.evalResult,
      swr: currentSwrRef.current,
      isResonant: isAntennaResonantRef.current,
    });
    if (rawGain <= 0) return 0;
    // Receiver AGC leveling: any copyable AI voice broadcast is clearly audible above ducked band static
    return Number(Math.max(0.95, Math.min(2.0, 0.85 + rawGain * 1.05)).toFixed(4));
  }, []);

  // Dynamically update AI voice strength & SSB detune as propagation, antenna, rotor aim, ATU/SWR, AF Gain, or VFO changes
  useEffect(() => {
    if (!tunedArrlBand || !activeArrlNewsEval) return;
    if (voiceBulletinOwnerRef.current !== 'arrl') return;
    const gain = computeArrlVoiceGain(activeArrlNewsEval);
    if (gain <= 0) {
      stopArrlHtmlAudio();
      audioEngineRef.current?.stopRxVoiceBulletin();
      voiceBulletinOwnerRef.current = null;
      return;
    }
    const freqOffsetHz = effectiveRxFreqHz - activeArrlNewsEval.station.frequencyHz;
    audioEngineRef.current?.setRxVoiceBulletinParams(gain, freqOffsetHz);
    if (arrlHtmlAudioRef.current) {
      arrlHtmlAudioRef.current.audio.volume = Math.max(
        0.6,
        Math.min(1, (Math.max(35, afGainPct) / 100) * Math.min(1, gain * 0.9))
      );
    }
  }, [
    tunedArrlBand,
    activeArrlNewsEval,
    effectiveRxFreqHz,
    currentSwr,
    isAntennaResonant,
    afGainPct,
    computeArrlVoiceGain,
    stopArrlHtmlAudio,
  ]);

  // Stop ARRL/40m HTML5 fallback audio if rig powers off, transmits, or mutes, and clean up on unmount
  useEffect(() => {
    if (isTransmitting || !isPoweredOn || !audioEnabled) {
      stopArrlHtmlAudio();
    }
  }, [isTransmitting, isPoweredOn, audioEnabled, stopArrlHtmlAudio]);

  useEffect(() => () => stopArrlHtmlAudio(), [stopArrlHtmlAudio]);

  // Show propagation no-copy reason in tooltip when tuned onto 14.290 / 7.185 / 3.990 MHz while path is closed
  useEffect(() => {
    if (tunedArrlBand) return;
    if (
      isPoweredOn &&
      !isTransmitting &&
      isVoiceModeForArrl &&
      tunedFrequencyArrlEval &&
      (tunedFrequencyArrlEval.station.band === '20m' ||
        tunedFrequencyArrlEval.station.band === '40m' ||
        tunedFrequencyArrlEval.station.band === '80m')
    ) {
      const b = tunedFrequencyArrlEval.station.band;
      const ev = tunedFrequencyArrlEval.evalResult;
      const dr2wTag =
        ev.propagationRating === 'Aurora'
          ? 'DR2W AUR'
          : typeof ev.dr2wSnrDb === 'number'
          ? `DR2W +${ev.dr2wSnrDb}dB`
          : '';
      const reason =
        ev.propagationOpen && ev.propagationRating !== 'Aurora'
          ? `Signal below SSB voice floor (SNR ${ev.snrDb.toFixed(0)} dB${dr2wTag ? ` · ${dr2wTag}` : ''})`
          : `${ev.propagationReason || 'Band propagation closed'}${dr2wTag ? ` (${dr2wTag})` : ''}`;
      const channelLabel =
        b === '40m'
          ? '40m QSO 7.185 LSB (Mark & Elena)'
          : `W1AW ${b === '20m' ? '14.290 USB' : '3.990 LSB'}`;
      setArrlNewsStatus({
        state: 'idle',
        band: b,
        message: `No copy on ${channelLabel} — ${reason}`,
      });
    } else {
      setArrlNewsStatus({ state: 'idle', band: null });
    }
  }, [tunedArrlBand, tunedFrequencyArrlEval, isPoweredOn, isTransmitting, isVoiceModeForArrl]);

  // Fetch & play Gemini AI voice broadcasts (20m/80m ARRL News & 40m Male+Female Ham QSO)
  // ONLY when live VOACAP propagation is open & SNR is readable with the active antenna
  useEffect(() => {
    if (!tunedArrlBand) {
      if (voiceBulletinOwnerRef.current === 'arrl') {
        stopArrlHtmlAudio();
        audioEngineRef.current?.stopRxVoiceBulletin();
        voiceBulletinOwnerRef.current = null;
      }
      return;
    }

    if (!audioRunning && !audioGestureUnlocked) {
      if (voiceBulletinOwnerRef.current === 'arrl') {
        stopArrlHtmlAudio();
        audioEngineRef.current?.stopRxVoiceBulletin();
        voiceBulletinOwnerRef.current = null;
      }
      setArrlNewsStatus({
        state: 'idle',
        band: tunedArrlBand,
        message:
          tunedArrlBand === '40m'
            ? 'Click Start Audio or 40m 7.185 button to unlock browser audio.'
            : `Click Start Audio or ${tunedArrlBand === '20m' ? 'ARRL 14.290' : '80m 3.990'} button to unlock browser audio.`,
      });
      return;
    }

    let cancelled = false;
    let replayTimer: number | null = null;
    let retryTimer: number | null = null;
    const controller = new AbortController();

    const decodeBase64ToArrayBuffer = (base64: string): ArrayBuffer => {
      const binary = window.atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return bytes.buffer;
    };

    const fetchHam40mTopic = async (topicIdx: number, signal?: AbortSignal) => {
      const resp = await fetch(`/api/ham40m-qso/audio?topic=${topicIdx}`, { signal });
      const data = (await resp.json().catch(() => ({}))) as {
        audioBase64?: string;
        topicIndex?: number;
        nextTopicIndex?: number;
        totalTopics?: number;
        topicTitle?: string;
        version?: string;
        error?: string;
      };
      if (!resp.ok || !data.audioBase64) {
        throw new Error(data.error || `40m Ham QSO voice stream failed (${resp.status}).`);
      }
      if (typeof data.totalTopics === 'number' && data.totalTopics > 0) {
        ham40mTotalTopicsRef.current = data.totalTopics;
      }
      const total = Math.max(1, ham40mTotalTopicsRef.current);
      const entry = {
        wavBuffer: decodeBase64ToArrayBuffer(data.audioBase64),
        topicTitle: data.topicTitle ?? 'Ham Radio Ragchew',
        nextTopicIndex:
          typeof data.nextTopicIndex === 'number' ? data.nextTopicIndex : (topicIdx + 1) % total,
        version: data.version ?? '',
      };
      ham40mAudioCacheRef.current[topicIdx] = entry;
      return entry;
    };

    const startHam40mQso = async () => {
      const topicIdx = ham40mTopicIndexRef.current;
      let entry = ham40mAudioCacheRef.current[topicIdx];

      if (!entry) {
        setArrlNewsStatus({
          state: 'loading',
          band: '40m',
          message: 'Tuning 40m QSO (7.185 LSB · Mark K2MRK & Elena G4ELN)...',
        });
        try {
          entry = await fetchHam40mTopic(topicIdx, controller.signal);
        } catch (err) {
          if (cancelled || controller.signal.aborted) return;
          // Fall back to any cached 40m topic so 7.185 MHz keeps talking continuously
          const cachedKeys = Object.keys(ham40mAudioCacheRef.current);
          if (cachedKeys.length > 0) {
            entry = ham40mAudioCacheRef.current[Number(cachedKeys[0])];
          } else {
            const message =
              err instanceof Error ? err.message : 'Unable to load 40m Ham QSO conversation.';
            setArrlNewsStatus({ state: 'error', band: '40m', message });
            retryTimer = window.setTimeout(() => {
              if (!cancelled) {
                setArrlReplayTick((t) => t + 1);
              }
            }, 5_000);
            return;
          }
        }
      }

      if (cancelled || !entry) return;

      // Pre-fetch the next ham radio topic in the background so Mark & Elena transition seamlessly
      const nextIdx = entry.nextTopicIndex;
      if (!ham40mAudioCacheRef.current[nextIdx]) {
        void fetchHam40mTopic(nextIdx, controller.signal).catch(() => {});
      }

      const evalSnapshot = activeArrlNewsEvalRef.current;
      const gain = computeArrlVoiceGain(evalSnapshot);
      const freqOffsetHz = evalSnapshot
        ? effectiveRxFreqHzRef.current - evalSnapshot.station.frequencyHz
        : 0;

      if (!isTransmittingRef.current) {
        audioEngineRef.current?.setAfGainPct(Math.max(35, afGainPctRef.current));
        audioEngineRef.current?.setAudioEnabled(true);
        audioEngineRef.current?.setTransmitting(false);
      }
      audioEngineRef.current?.stopMorseSequence();
      stopNaturalVoiceSpeech();
      stopRoamingHtmlAudio();
      stopArrlHtmlAudio();
      speakingRoamingKeyRef.current = null;
      setRoamingAiSpeaking(false);
      voiceBulletinOwnerRef.current = 'arrl';
      const on40mEnded = () => {
        if (voiceBulletinOwnerRef.current === 'arrl') {
          voiceBulletinOwnerRef.current = null;
        }
        if (cancelled) return;
        ham40mTopicIndexRef.current = nextIdx;
        replayTimer = window.setTimeout(() => {
          if (!cancelled) {
            setArrlReplayTick((t) => t + 1);
          }
        }, 1200);
      };
      let started = await audioEngineRef.current?.playRxVoiceBulletin(
        entry.wavBuffer,
        gain,
        freqOffsetHz,
        on40mEnded
      );
      if (!started && !cancelled) {
        await audioEngineRef.current?.unlockFromUserGesture();
        if (!isTransmittingRef.current) {
          audioEngineRef.current?.setAfGainPct(Math.max(35, afGainPctRef.current));
          audioEngineRef.current?.setAudioEnabled(true);
          audioEngineRef.current?.setTransmitting(false);
        }
        voiceBulletinOwnerRef.current = 'arrl';
        started = await audioEngineRef.current?.playRxVoiceBulletin(
          entry.wavBuffer,
          gain,
          freqOffsetHz,
          on40mEnded
        );
      }
      if (!started && !cancelled) {
        voiceBulletinOwnerRef.current = 'arrl';
        started = await playArrlHtmlAudioFallback(entry.wavBuffer, gain, on40mEnded);
      }

      if (cancelled) return;
      if (started) {
        pendingArrlReplayRef.current = false;
        setArrlNewsStatus({
          state: 'playing',
          band: '40m',
          message: `On Air: 40m QSO 7.185 LSB (Mark K2MRK & Elena G4ELN) · ${entry.topicTitle}`,
        });
      } else {
        pendingArrlReplayRef.current = true;
        setArrlNewsStatus({
          state: 'idle',
          band: '40m',
          message: 'Click audio or 40m 7.185 button to unlock browser audio.',
        });
      }
    };

    const startArrlNewsBroadcast = async (newsBand: ArrlNewsBand) => {
      const nowMs = Date.now();
      const cached = arrlNewsAudioCacheRef.current[newsBand];
      const latestVer = latestArrlNewsVersionRef.current;
      const cacheFresh =
        Boolean(cached) &&
        nowMs < cached!.expiresAtMs &&
        (!latestVer || cached!.version === latestVer);

      let wavBuffer = cacheFresh ? cached!.wavBuffer : undefined;
      let headlines = cacheFresh ? cached!.headlines : [];
      let updatedUtc = cacheFresh ? cached!.updatedUtc : '';

      if (!wavBuffer) {
        setArrlNewsStatus({
          state: 'loading',
          band: newsBand,
          message: `Updating W1AW ARRL News AI voice on ${newsBand}...`,
        });
        try {
          const resp = await fetch(`/api/arrl-news/audio?band=${newsBand}`, {
            signal: controller.signal,
          });
          const data = (await resp.json().catch(() => ({}))) as {
            audioBase64?: string;
            headlines?: string[];
            updatedUtc?: string;
            nextUpdateUtc?: string;
            expiresAtMs?: number;
            version?: string;
            error?: string;
          };
          if (!resp.ok || !data.audioBase64) {
            throw new Error(data.error || `ARRL News voice broadcast failed (${resp.status}).`);
          }
          wavBuffer = decodeBase64ToArrayBuffer(data.audioBase64);
          headlines = Array.isArray(data.headlines) ? data.headlines : [];
          updatedUtc = data.updatedUtc ?? '';
          const version = data.version ?? '';
          if (version) {
            latestArrlNewsVersionRef.current = version;
          }
          const expiresAtMs =
            typeof data.expiresAtMs === 'number' && data.expiresAtMs > Date.now()
              ? data.expiresAtMs
              : Date.now() + 30 * 60 * 1000;
          arrlNewsAudioCacheRef.current[newsBand] = {
            wavBuffer,
            headlines,
            updatedUtc,
            nextUpdateUtc: data.nextUpdateUtc ?? '',
            expiresAtMs,
            version,
          };
        } catch (err) {
          if (cancelled || controller.signal.aborted) return;
          // Fall back to last cached client audio if a refresh transiently fails
          if (cached?.wavBuffer) {
            wavBuffer = cached.wavBuffer;
            headlines = cached.headlines;
            updatedUtc = cached.updatedUtc;
          } else {
            const message =
              err instanceof Error ? err.message : 'Unable to load ARRL News AI voice broadcast.';
            setArrlNewsStatus({ state: 'error', band: newsBand, message });
            // Automatically retry after 12 seconds so transient blips self-heal
            retryTimer = window.setTimeout(() => {
              if (!cancelled) {
                setArrlReplayTick((t) => t + 1);
              }
            }, 12_000);
            return;
          }
        }
      }

      if (cancelled || !wavBuffer) return;

      const evalSnapshot = activeArrlNewsEvalRef.current;
      const gain = computeArrlVoiceGain(evalSnapshot);
      const freqOffsetHz = evalSnapshot
        ? effectiveRxFreqHzRef.current - evalSnapshot.station.frequencyHz
        : 0;

      if (!isTransmittingRef.current) {
        audioEngineRef.current?.setAfGainPct(Math.max(35, afGainPctRef.current));
        audioEngineRef.current?.setAudioEnabled(true);
        audioEngineRef.current?.setTransmitting(false);
      }
      audioEngineRef.current?.stopMorseSequence();
      stopNaturalVoiceSpeech();
      stopRoamingHtmlAudio();
      stopArrlHtmlAudio();
      speakingRoamingKeyRef.current = null;
      setRoamingAiSpeaking(false);
      voiceBulletinOwnerRef.current = 'arrl';
      const onArrlEnded = () => {
        if (voiceBulletinOwnerRef.current === 'arrl') {
          voiceBulletinOwnerRef.current = null;
        }
        if (cancelled) return;
        replayTimer = window.setTimeout(() => {
          if (!cancelled) {
            setArrlReplayTick((t) => t + 1);
          }
        }, 4500);
      };
      let started = await audioEngineRef.current?.playRxVoiceBulletin(
        wavBuffer,
        gain,
        freqOffsetHz,
        onArrlEnded
      );
      if (!started && !cancelled) {
        await audioEngineRef.current?.unlockFromUserGesture();
        if (!isTransmittingRef.current) {
          audioEngineRef.current?.setAfGainPct(Math.max(35, afGainPctRef.current));
          audioEngineRef.current?.setAudioEnabled(true);
          audioEngineRef.current?.setTransmitting(false);
        }
        voiceBulletinOwnerRef.current = 'arrl';
        started = await audioEngineRef.current?.playRxVoiceBulletin(
          wavBuffer,
          gain,
          freqOffsetHz,
          onArrlEnded
        );
      }
      if (!started && !cancelled) {
        voiceBulletinOwnerRef.current = 'arrl';
        started = await playArrlHtmlAudioFallback(wavBuffer, gain, onArrlEnded);
      }

      if (cancelled) return;
      if (started) {
        pendingArrlReplayRef.current = false;
        const headlinePreview = headlines[0] ? ` · ${headlines[0]}` : '';
        const updatedSuffix = updatedUtc ? ` (${updatedUtc})` : '';
        setArrlNewsStatus({
          state: 'playing',
          band: newsBand,
          message: `On Air: W1AW ARRL News ${newsBand === '20m' ? '14.290 USB' : '3.990 LSB'}${updatedSuffix}${headlinePreview}`,
        });
      } else {
        pendingArrlReplayRef.current = true;
        setArrlNewsStatus({
          state: 'idle',
          band: newsBand,
          message: 'Click audio or ARRL button to unlock browser audio.',
        });
      }
    };

    if (tunedArrlBand === '40m') {
      void startHam40mQso();
    } else {
      void startArrlNewsBroadcast(tunedArrlBand);
    }

    // Periodic 5-minute freshness check ensures ARRL updates are picked up even if WebSocket reconnects
    const metaPollTimer =
      tunedArrlBand === '40m'
        ? null
        : window.setInterval(() => {
            if (cancelled) return;
            fetch('/api/arrl-news/meta')
              .then((r) => (r.ok ? r.json() : null))
              .then((meta: { version?: string } | null) => {
                if (!meta?.version || cancelled) return;
                if (meta.version !== latestArrlNewsVersionRef.current) {
                  latestArrlNewsVersionRef.current = meta.version;
                  for (const b of ['20m', '80m'] as ArrlNewsBand[]) {
                    const entry = arrlNewsAudioCacheRef.current[b];
                    if (entry && entry.version !== meta.version) {
                      delete arrlNewsAudioCacheRef.current[b];
                    }
                  }
                }
              })
              .catch(() => {});
          }, 5 * 60 * 1000);

    return () => {
      cancelled = true;
      controller.abort();
      if (metaPollTimer !== null) {
        window.clearInterval(metaPollTimer);
      }
      if (replayTimer !== null) {
        window.clearTimeout(replayTimer);
      }
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
      }
      if (voiceBulletinOwnerRef.current === 'arrl') {
        stopArrlHtmlAudio();
        audioEngineRef.current?.stopRxVoiceBulletin();
        voiceBulletinOwnerRef.current = null;
      }
    };
  }, [
    tunedArrlBand,
    audioRunning,
    audioGestureUnlocked,
    arrlReplayTick,
    computeArrlVoiceGain,
    stopRoamingHtmlAudio,
    stopArrlHtmlAudio,
    playArrlHtmlAudioFallback,
  ]);

  // Update CW Decoder when tuned onto a live CW station
  useEffect(() => {
    if (!cwDecodeEnabled || isSendingCwRef.current || !bestInPassband?.station.cwText) return;
    setCwDecodedText(bestInPassband.station.cwText);
  }, [bestInPassband, cwDecodeEnabled]);

  // Load and reconcile private per-user QSO logbook whenever station callsign or owner key updates
  useEffect(() => {
    fetch('/api/qsos', {
      headers: { 'X-Logbook-Owner': logbookOwnerSecret },
      cache: 'no-store',
    })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('Failed to load QSOs'))))
      .then((data: { qsos?: QsoEntry[]; deletedIds?: string[] }) => {
        const localQsos = loadLocalQsoLog(logbookOwnerScope);
        const localDeletedIds = loadLocalDeletedQsoIds(logbookOwnerScope);
        const serverQsos = Array.isArray(data.qsos) ? data.qsos : [];
        const serverDeletedIds = Array.isArray(data.deletedIds) ? data.deletedIds : [];
        const {
          mergedQsos,
          mergedDeletedIds,
          missingOnServer,
          deletedMissingOnServer,
        } = mergeQsoLogbooks({
          localQsos,
          serverQsos,
          localDeletedIds,
          serverDeletedIds,
        });

        saveLocalQsoLog(mergedQsos, logbookOwnerScope);
        saveLocalDeletedQsoIds(mergedDeletedIds, logbookOwnerScope);
        setQsos(mergedQsos);

        if (missingOnServer.length > 0 || deletedMissingOnServer.length > 0) {
          fetch('/api/qsos/sync', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Logbook-Owner': logbookOwnerSecret,
            },
            body: JSON.stringify({
              qsos: missingOnServer,
              deletedIds: deletedMissingOnServer,
            }),
          }).catch(() => {});
        }
      })
      .catch(() => {
        setQsos(loadLocalQsoLog(logbookOwnerScope));
      });
  }, [logbookOwnerSecret, logbookOwnerScope]);

  // Initial DX Cluster and callsign directory load on mount
  useEffect(() => {
    fetch('/api/cluster')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { spots?: DxClusterSpot[] } | null) => {
        if (data?.spots && Array.isArray(data.spots)) {
          setClusterSpots(pruneExpiredClusterSpots(data.spots));
        }
      })
      .catch(() => {});

    fetch('/api/callsigns')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { records?: CallsignRecord[] } | null) => {
        if (data?.records && Array.isArray(data.records)) setCallsignDirectory(data.records);
      })
      .catch(() => {});

    let lastSyncedUtcHourBucket = Math.floor(Date.now() / 3_600_000);

    const syncHourlyPropagation = () => {
      lastSyncedUtcHourBucket = Math.floor(Date.now() / 3_600_000);
      const curQth = qthRef.current;
      fetch(`/api/propagation?lat=${encodeURIComponent(curQth.lat)}&lon=${encodeURIComponent(curQth.lon)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { conditions?: PropagationConditions } | null) => {
          if (hasOperatorPropEditRef.current) return;
          if (data?.conditions) setPropagation(data.conditions);
          else setPropagation(computeHourlyPropagationSnapshot(Date.now()));
        })
        .catch(() => {
          if (hasOperatorPropEditRef.current) return;
          setPropagation(computeHourlyPropagationSnapshot(Date.now()));
        });
    };

    syncHourlyPropagation();

    // Check every 20s and on tab wake so both :00Z hourly refreshes and minute-level live UTC greyline stay synced
    const checkHourlyRollover = () => {
      const nowMs = Date.now();
      const currentBucket = Math.floor(nowMs / 3_600_000);
      if (currentBucket !== lastSyncedUtcHourBucket) {
        syncHourlyPropagation();
      } else {
        setPropagation((prev) => syncLivePropagationClock(prev, nowMs));
      }
    };
    const rolloverTimer = window.setInterval(checkHourlyRollover, 20_000);
    const onVisibilityWake = () => {
      if (document.visibilityState === 'visible') {
        checkHourlyRollover();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityWake);

    // Restore permanently assigned callsign bound to this radioId if registered on server
    fetch(`/api/callsigns/assigned?radioId=${encodeURIComponent(radioId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: {
        assigned?: boolean | { callsign?: string; grid?: string };
        record?: { callsign?: string; grid?: string };
        defaultQth?: QthLocation;
      } | null) => {
        const assignedCall =
          data?.record?.callsign ??
          (typeof data?.assigned === 'object' && data.assigned ? data.assigned.callsign : undefined);
        if (data?.assigned && assignedCall) {
          setCallsign(assignedCall);
          setCallsignPermanent(true);
          if (data.defaultQth) {
            setQth(data.defaultQth);
          }
          saveStationProfile({
            callsign: assignedCall,
            callsignPermanent: true,
            qth: data.defaultQth,
            qthExplicit: Boolean(data.defaultQth),
          });
        }
      })
      .catch(() => {});

    const clusterPruneTimer = window.setInterval(() => {
      setClusterSpots((prev) => {
        const pruned = pruneExpiredClusterSpots(prev);
        return pruned.length === prev.length ? prev : pruned;
      });
    }, 15_000);

    return () => {
      window.clearInterval(rolloverTimer);
      window.clearInterval(clusterPruneTimer);
      document.removeEventListener('visibilitychange', onVisibilityWake);
    };
  }, [radioId]);

  // Auto-center maps & rotor on user's QTH
  useEffect(() => {
    if (initialSaved?.qthExplicit && initialSaved?.qth) return;
    let cancelled = false;

    const tz = typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : '';
    const tzEstimate = tz ? estimateQthFromTimeZone(tz) : null;
    if (tzEstimate) setQth(tzEstimate);

    const qs = tz ? `?tz=${encodeURIComponent(tz)}` : '';
    fetch(`/api/geolocate${qs}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { qth?: QthLocation | null } | null) => {
        if (!cancelled && data?.qth) setQth(data.qth);
      })
      .catch(() => {});

    if (typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (cancelled) return;
          if (!Number.isFinite(pos.coords.latitude) || !Number.isFinite(pos.coords.longitude)) return;
          const lat = Number(Math.max(-89.9, Math.min(89.9, pos.coords.latitude)).toFixed(4));
          const lon = Number(Math.max(-180, Math.min(180, pos.coords.longitude)).toFixed(4));
          setQth({ lat, lon, grid: maidenheadFromLatLon(lat, lon) });
        },
        () => {},
        { enableHighAccuracy: false, timeout: 6000, maximumAge: 120000 }
      );
    }

    return () => {
      cancelled = true;
    };
  }, [initialSaved]);

  // Keep live DR2W area dataset matched to the operator's active QTH region
  const nearestDr2wArea = resolveNearestDr2wArea(qth);
  useEffect(() => {
    if (hasOperatorPropEditRef.current) return;
    if (propagationRef.current.dr2wDataset?.area === nearestDr2wArea) return;
    let cancelled = false;
    const curQth = qthRef.current;
    fetch(`/api/propagation?lat=${encodeURIComponent(curQth.lat)}&lon=${encodeURIComponent(curQth.lon)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { conditions?: PropagationConditions } | null) => {
        if (!cancelled && !hasOperatorPropEditRef.current && data?.conditions) {
          setPropagation(data.conditions);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [nearestDr2wArea]);

  const animateRxSstvSweep = useCallback(
    (
      frame: SstvFramePayload,
      stats?: { visDetected: boolean; syncLocks: number; sourceLabel: string } | null
    ) => {
      if (sstvRxSweepRef.current !== null) {
        window.clearInterval(sstvRxSweepRef.current);
        sstvRxSweepRef.current = null;
      }
      setSstvRxFrame(frame);
      setSstvRxStats(stats ?? null);
      setSstvGallery((prev) => [frame, ...prev.filter((f) => f.id !== frame.id)].slice(0, 12));
      setSstvRxProgress(0.06);
      const start = Date.now();
      const modeSpec = SSTV_MODE_SPECS[frame.sstvMode] ?? SSTV_MODE_SPECS['Robot 36'];
      const totalMs = modeSpec.txSweepMs;
      sstvRxSweepRef.current = window.setInterval(() => {
        const pct = Math.min(1, (Date.now() - start) / totalMs);
        setSstvRxProgress(pct);
        if (pct >= 1 && sstvRxSweepRef.current !== null) {
          window.clearInterval(sstvRxSweepRef.current);
          sstvRxSweepRef.current = null;
        }
      }, 65);
    },
    []
  );

  // WebSocket VOIP, Digital Modes, Cluster & Admin Sync
  useEffect(() => {
    let closedByUnmount = false;
    let reconnectTimer: number | null = null;
    let removedByAdmin = false;

    const connect = () => {
      if (removedByAdmin) return;
      setWsStatus('connecting');
      const ws = new WebSocket(buildWebSocketUrl(window.location, '/ws'));
      wsRef.current = ws;

      ws.onopen = () => {
        setWsStatus('connected');
      };

      ws.onmessage = (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(event.data as string) as Record<string, unknown>;
        } catch {
          return;
        }

        if (msg.type === 'welcome') {
          if (typeof msg.clientId === 'string') {
            clientIdRef.current = msg.clientId;
            setClientId(msg.clientId);
          }
          if (msg.propagation && !hasOperatorPropEditRef.current) {
            const incoming = msg.propagation as PropagationConditions;
            const targetArea = resolveNearestDr2wArea(qthRef.current);
            if (incoming.dr2wDataset && incoming.dr2wDataset.area !== targetArea) {
              const curQth = qthRef.current;
              fetch(`/api/propagation?lat=${encodeURIComponent(curQth.lat)}&lon=${encodeURIComponent(curQth.lon)}`)
                .then((r) => (r.ok ? r.json() : null))
                .then((data: { conditions?: PropagationConditions } | null) => {
                  if (!hasOperatorPropEditRef.current && data?.conditions) {
                    setPropagation(data.conditions);
                  }
                })
                .catch(() => {});
            } else {
              setPropagation(incoming);
            }
          }
          if (Array.isArray(msg.clusterSpots)) {
            setClusterSpots(pruneExpiredClusterSpots(msg.clusterSpots as DxClusterSpot[]));
          }
          if (!roamingAiRef.current && msg.roamingAi && typeof msg.roamingAi === 'object') {
            roamingAiRef.current = msg.roamingAi as RoamingAiState;
            setRoamingAi(msg.roamingAi as RoamingAiState);
          }
          if (Array.isArray(msg.roamingStations)) {
            const nextRoster = msg.roamingStations as RoamingAiState[];
            roamingAiRosterRef.current = nextRoster;
            setRoamingAiRoster(nextRoster);
          }
        } else if (msg.type === 'roaming-ai:state' && msg.state && typeof msg.state === 'object') {
          roamingAiRef.current = msg.state as RoamingAiState;
          setRoamingAi(msg.state as RoamingAiState);
          if (Array.isArray(msg.roamingStations)) {
            const nextRoster = msg.roamingStations as RoamingAiState[];
            roamingAiRosterRef.current = nextRoster;
            setRoamingAiRoster(nextRoster);
          }
        } else if (msg.type === 'station:list' && Array.isArray(msg.stations)) {
          const nextStations = msg.stations as RemoteStation[];
          setRemotePeers(nextStations);
          const activeStationIds = new Set(nextStations.map((st) => st.id));
          const stoppedStationIds = new Set(
            nextStations.filter((st) => !st.isTransmitting).map((st) => st.id)
          );
          if (signalBurstsRef.current.length > 0) {
            signalBurstsRef.current = signalBurstsRef.current.filter((b) => {
              if (b.id.startsWith('voip-')) {
                const peerId = b.id.slice(5);
                return activeStationIds.has(peerId) && !stoppedStationIds.has(peerId);
              }
              if (b.id.startsWith('rf-')) {
                const peerId = b.id.slice(3);
                return activeStationIds.has(peerId) && !stoppedStationIds.has(peerId);
              }
              return true;
            });
          }
          if (Array.isArray(msg.globalStations)) {
            setAllGlobalStations(msg.globalStations as RemoteStation[]);
          }
        } else if (msg.type === 'propagation:state' && msg.conditions) {
          const isStaleSelfEcho =
            typeof msg.originClientId === 'string' &&
            msg.originClientId === clientIdRef.current &&
            typeof msg.clientSeq === 'number' &&
            msg.clientSeq < localPropSeqRef.current;
          if (!isStaleSelfEcho) {
            const incoming = msg.conditions as PropagationConditions;
            if (incoming.sourceLabel !== 'Operator Override') {
              hasOperatorPropEditRef.current = false;
            }
            const targetArea = resolveNearestDr2wArea(qthRef.current);
            if (incoming.dr2wDataset && incoming.dr2wDataset.area !== targetArea) {
              const curQth = qthRef.current;
              fetch(`/api/propagation?lat=${encodeURIComponent(curQth.lat)}&lon=${encodeURIComponent(curQth.lon)}`)
                .then((r) => (r.ok ? r.json() : null))
                .then((data: { conditions?: PropagationConditions } | null) => {
                  if (!hasOperatorPropEditRef.current && data?.conditions) {
                    setPropagation(data.conditions);
                  }
                })
                .catch(() => {});
            } else {
              setPropagation(incoming);
            }
          }
        } else if (msg.type === 'arrl-news:updated' && typeof msg.version === 'string') {
          latestArrlNewsVersionRef.current = msg.version;
          for (const b of ['20m', '80m'] as ArrlNewsBand[]) {
            const entry = arrlNewsAudioCacheRef.current[b];
            if (entry && entry.version !== msg.version) {
              delete arrlNewsAudioCacheRef.current[b];
            }
          }
        } else if (msg.type === 'cluster:spot' && msg.spot) {
          const spot = msg.spot as DxClusterSpot;
          setClusterSpots((prev) =>
            pruneExpiredClusterSpots([spot, ...prev.filter((s) => s.id !== spot.id)]).slice(0, 100)
          );
        } else if (msg.type === 'cluster:sync' && Array.isArray(msg.spots)) {
          setClusterSpots(pruneExpiredClusterSpots(msg.spots as DxClusterSpot[]));
        } else if (msg.type === 'admin:assist') {
          if (typeof msg.newCallsign === 'string' && msg.newCallsign) {
            setCallsign(msg.newCallsign);
            saveStationProfile({ callsign: msg.newCallsign });
          }
          if (typeof msg.newGroupId === 'string' && msg.newGroupId) {
            setGroupId(msg.newGroupId);
          }
          const hasBand = typeof msg.newBand === 'string' && msg.newBand.length > 0;
          const hasFreq = typeof msg.newFrequencyHz === 'number' && Number.isFinite(msg.newFrequencyHz);
          if (hasBand || hasFreq) {
            const targetBand: BandId = hasBand
              ? (msg.newBand as BandId)
              : findBandForFrequency(msg.newFrequencyHz as number).id;
            setActiveBand(targetBand);
            const targetHz = hasFreq
              ? clampFrequencyToBand(msg.newFrequencyHz as number, targetBand)
              : getBandSpec(targetBand).defaultHz;
            if (activeVfoRef.current === 'A') setVfoAFreqHz(targetHz);
            else setVfoBFreqHz(targetHz);
          }
          setAdminNotice({
            id: `adm-${Date.now()}`,
            fromAdmin: String(msg.fromAdmin ?? 'ZS1AR'),
            message: String(msg.message ?? 'Net Control ZS1AR updated your station.'),
            timestampUtc: String(msg.timestampUtc ?? nowUtcStamp()),
          });
        } else if (msg.type === 'admin:removed') {
          removedByAdmin = true;
          setRemovedBanner(String(msg.reason ?? 'Disconnected from program by ZS1AR Net Control.'));
        } else if (msg.type === 'rf:activity') {
          if (!isPoweredOnRef.current || msg.band !== activeBandRef.current) return;
          const fromId = String(msg.fromId ?? 'peer');
          const match = evaluatedStationsRef.current.find((s) => s.station.id === fromId);
          const activityMode = (msg.mode as RadioMode) ?? 'USB';
          const activityFreqHz = Number(msg.frequencyHz ?? effectiveRxFreqRef.current);
          let rxDbm = match?.evalResult.rxPowerDbm;
          if (rxDbm === undefined && msg.qth && typeof msg.qth === 'object') {
            const transientStation: RemoteStation = {
              id: fromId,
              callsign: 'RX',
              serverId: 'global',
              groupId: 'open-hf',
              band: activeBandRef.current,
              frequencyHz: activityFreqHz,
              mode: activityMode,
              powerW: typeof msg.powerW === 'number' ? msg.powerW : 25,
              antennaId: 'dipole',
              rotorHeadingDeg: 0,
              qth: msg.qth as QthLocation,
              isTransmitting: true,
              lastActiveAt: Date.now(),
            };
            rxDbm = evaluateRemoteSignal({
              station: transientStation,
              rxQth: qthRef.current,
              rxBand: activeBandRef.current,
              rxFrequencyHz: effectiveRxFreqRef.current,
              rxMode: modeRef.current,
              rxFilterWidthKhz: filterWidthKhzRef.current,
              rxAntennaId: antennaIdRef.current,
              rxRotorHeadingDeg: rotorHeadingDegRef.current,
              rxRfGainPct: rfGainPctRef.current,
              conditions: propagationRef.current,
            }).rxPowerDbm;
          }
          const isVoiceMode =
            activityMode === 'USB' ||
            activityMode === 'LSB' ||
            activityMode === 'AM' ||
            activityMode === 'FM';
          recordSignalBurst({
            id: `rf-${fromId}`,
            band: activeBandRef.current,
            frequencyHz: activityFreqHz,
            audioOffsetHz: typeof msg.audioOffsetHz === 'number' ? msg.audioOffsetHz : undefined,
            rttyShiftHz: typeof msg.rttyShiftHz === 'number' ? msg.rttyShiftHz : undefined,
            mode: activityMode,
            powerDbm: Math.max(-108, rxDbm ?? -82),
            durationMs:
              typeof msg.durationMs === 'number'
                ? Math.min(8000, Math.max(300, msg.durationMs))
                : 900,
            isVoice: isVoiceMode,
          });
        } else if (msg.type === 'voip:audio') {
          if (!isPoweredOnRef.current || typeof msg.pcm16 !== 'string') return;
          const fromId = msg.fromId as string;
          const match = evaluatedStationsRef.current.find((s) => s.station.id === fromId);
          if (match) {
            if (match.station.band === activeBandRef.current) {
              recordSignalBurst({
                id: `voip-${fromId}`,
                band: match.station.band,
                frequencyHz: match.station.frequencyHz,
                mode: match.station.mode,
                powerDbm: Math.max(-108, match.evalResult.rxPowerDbm),
                durationMs: 420,
                isVoice: true,
              });
            }
            if (match.evalResult.inPassband && match.evalResult.propagationOpen) {
              audioEngineRef.current?.playIncomingVoipPcm({
                pcm16Base64: msg.pcm16,
                sampleRate: typeof msg.sampleRate === 'number' ? msg.sampleRate : 16000,
                snrDb: match.evalResult.snrDb,
                auroraFlutter: match.evalResult.auroraFlutter,
                freqOffsetHz: match.evalResult.freqOffsetHz,
                inPassband: true,
                rxSensitivityGain: rxAudioProfileRef.current.rxSensitivityGain,
              });
            }
          } else if (msg.qth && typeof msg.qth === 'object') {
            const transientStation: RemoteStation = {
              id: fromId,
              callsign: typeof msg.callsign === 'string' ? msg.callsign : 'RX',
              serverId: 'global',
              groupId: 'open-hf',
              band: (msg.band as BandId) ?? activeBandRef.current,
              frequencyHz: Number(msg.frequencyHz ?? effectiveRxFreqRef.current),
              mode: (msg.mode as RadioMode) ?? 'USB',
              powerW: typeof msg.powerW === 'number' ? msg.powerW : 25,
              antennaId: typeof msg.antennaId === 'string' ? (msg.antennaId as AntennaId) : 'dipole',
              rotorHeadingDeg: typeof msg.rotorHeadingDeg === 'number' ? msg.rotorHeadingDeg : 0,
              qth: msg.qth as QthLocation,
              isTransmitting: true,
              lastActiveAt: Date.now(),
            };
            const transientEval = evaluateRemoteSignal({
              station: transientStation,
              rxQth: qthRef.current,
              rxBand: activeBandRef.current,
              rxFrequencyHz: effectiveRxFreqRef.current,
              rxMode: modeRef.current,
              rxFilterWidthKhz: filterWidthKhzRef.current,
              rxAntennaId: antennaIdRef.current,
              rxRotorHeadingDeg: rotorHeadingDegRef.current,
              rxRfGainPct: rfGainPctRef.current,
              conditions: propagationRef.current,
            });
            if (msg.band === activeBandRef.current) {
              recordSignalBurst({
                id: `voip-${fromId}`,
                band: msg.band as BandId,
                frequencyHz: transientStation.frequencyHz,
                mode: transientStation.mode,
                powerDbm: Math.max(-108, transientEval.rxPowerDbm),
                durationMs: 420,
                isVoice: true,
              });
            }
            if (transientEval.inPassband && transientEval.propagationOpen) {
              audioEngineRef.current?.playIncomingVoipPcm({
                pcm16Base64: msg.pcm16,
                sampleRate: typeof msg.sampleRate === 'number' ? msg.sampleRate : 16000,
                snrDb: transientEval.snrDb,
                auroraFlutter: transientEval.auroraFlutter,
                freqOffsetHz: transientEval.freqOffsetHz,
                inPassband: true,
                rxSensitivityGain: rxAudioProfileRef.current.rxSensitivityGain,
              });
            }
          }
        } else if (msg.type === 'cw:tx' && typeof msg.text === 'string') {
          if (!isPoweredOnRef.current) return;
          const fromId = msg.fromId as string;
          const match = evaluatedStationsRef.current.find((s) => s.station.id === fromId);
          const canDecode = match
            ? match.evalResult.inPassband && match.evalResult.propagationOpen
            : Boolean(
                msg.qth &&
                  isSameFrequencyAndPropagationOpen({
                    rxQth: qthRef.current,
                    txQth: msg.qth as QthLocation,
                    rxBand: activeBandRef.current,
                    txBand: msg.band as BandId,
                    rxFrequencyHz: effectiveRxFreqRef.current,
                    txFrequencyHz: Number(msg.frequencyHz ?? 0),
                    rxFilterWidthKhz: filterWidthKhzRef.current,
                    conditions: propagationRef.current,
                  }).allowed
              );
          if ((match?.station.band ?? msg.band) === activeBandRef.current) {
            recordSignalBurst({
              id: `cw-${fromId}`,
              band: (match?.station.band ?? msg.band ?? activeBandRef.current) as BandId,
              frequencyHz: Number(msg.frequencyHz ?? match?.station.frequencyHz ?? effectiveRxFreqRef.current),
              mode: 'CW',
              powerDbm: Math.max(-108, match ? match.evalResult.rxPowerDbm : -74),
              durationMs: Math.max(900, morseDurationMs(msg.text, typeof msg.wpm === 'number' ? msg.wpm : 15)),
            });
          }
          if (canDecode) {
            const sender = String(msg.callsign ?? 'RX');
            setCwDecodedText(`${sender}: ${msg.text}`);
            setCwFeed((prev) => [
              {
                id: `cw-${Date.now()}-${Math.random()}`,
                timestampUtc: nowUtcStamp(),
                direction: 'RX',
                mode: 'CW',
                callsign: sender,
                frequencyHz: Number(msg.frequencyHz ?? effectiveRxFreqRef.current),
                snrDb: match ? Math.round(match.evalResult.snrDb) : undefined,
                text: msg.text as string,
              },
              ...prev.slice(0, 49),
            ]);
            if (audioEnabledRef.current) {
              const rxCwGain = computeRxDigitalAudioGain({
                baseGain: 0.24,
                snrDb: match?.evalResult.snrDb ?? 6,
                reliabilityPct: match?.evalResult.reliabilityPct,
                propagationOpen: match
                  ? match.evalResult.propagationOpen
                  : bandConditionRef.current.rating !== 'Poor',
                swr: currentSwrRef.current,
                isResonant: isAntennaResonantRef.current,
                antennaGainDb: match?.evalResult.rxAntennaGainDb,
              });
              audioEngineRef.current?.playMorseSequence(
                msg.text,
                typeof msg.wpm === 'number' ? msg.wpm : 15,
                720,
                rxCwGain,
                false
              );
            }
          }
        } else if (msg.type === 'rtty:tx' && typeof msg.text === 'string') {
          if (!isPoweredOnRef.current) return;
          const fromId = msg.fromId as string;
          const match = evaluatedStationsRef.current.find((s) => s.station.id === fromId);
          const peerCfg =
            msg.rttyConfig && typeof msg.rttyConfig === 'object'
              ? (msg.rttyConfig as Partial<RttyConfig>)
              : rttyConfigRef.current;
          if ((match?.station.band ?? msg.band) === activeBandRef.current) {
            recordSignalBurst({
              id: `rtty-${fromId}`,
              band: (match?.station.band ?? msg.band ?? activeBandRef.current) as BandId,
              frequencyHz: Number(msg.frequencyHz ?? match?.station.frequencyHz ?? effectiveRxFreqRef.current),
              mode: 'RTTY',
              powerDbm: Math.max(-108, match ? match.evalResult.rxPowerDbm : -72),
              rttyShiftHz: peerCfg.shiftHz ?? 170,
              durationMs: Math.max(1000, Math.min(7000, rttyDurationMs(msg.text, peerCfg))),
            });
          }
          const canDecode = match
            ? match.evalResult.inPassband && match.evalResult.propagationOpen
            : Boolean(
                msg.qth &&
                  isSameFrequencyAndPropagationOpen({
                    rxQth: qthRef.current,
                    txQth: msg.qth as QthLocation,
                    rxBand: activeBandRef.current,
                    txBand: msg.band as BandId,
                    rxFrequencyHz: effectiveRxFreqRef.current,
                    txFrequencyHz: Number(msg.frequencyHz ?? 0),
                    rxFilterWidthKhz: filterWidthKhzRef.current,
                    conditions: propagationRef.current,
                  }).allowed
              );
          if (canDecode) {
            const sender = String(msg.callsign ?? 'RX');
            const rxRfDeltaHz = Math.max(
              -450,
              Math.min(450, Number(msg.frequencyHz ?? effectiveRxFreqRef.current) - effectiveRxFreqRef.current)
            );
            const rxAlignedCfg: Partial<RttyConfig> = {
              ...peerCfg,
              fineOffsetHz: (peerCfg.fineOffsetHz ?? 0) + rxRfDeltaHz,
            };
            setRttyFeed((prev) => [
              {
                id: `rtty-${Date.now()}-${Math.random()}`,
                timestampUtc: String(msg.timestampUtc ?? nowUtcStamp()),
                direction: 'RX',
                mode: 'RTTY',
                callsign: sender,
                frequencyHz: Number(msg.frequencyHz ?? effectiveRxFreqRef.current),
                snrDb: match ? Math.round(match.evalResult.snrDb) : undefined,
                text: msg.text as string,
              },
              ...prev.slice(0, 49),
            ]);
            if (audioEnabledRef.current) {
              const rxRttyGain = computeRxDigitalAudioGain({
                baseGain: 0.16,
                snrDb: match?.evalResult.snrDb ?? 6,
                reliabilityPct: match?.evalResult.reliabilityPct,
                propagationOpen: match
                  ? match.evalResult.propagationOpen
                  : bandConditionRef.current.rating !== 'Poor',
                swr: currentSwrRef.current,
                isResonant: isAntennaResonantRef.current,
                antennaGainDb: match?.evalResult.rxAntennaGainDb,
              });
              audioEngineRef.current?.playRttySequence(msg.text, rxRttyGain, false, rxAlignedCfg);
            }
          }
        } else if (msg.type === 'jtty:tx' && typeof msg.text === 'string') {
          if (!isPoweredOnRef.current) return;
          const fromId = msg.fromId as string;
          const match = evaluatedStationsRef.current.find((s) => s.station.id === fromId);
          const peerCfg =
            msg.jttyConfig && typeof msg.jttyConfig === 'object'
              ? (msg.jttyConfig as Partial<JttyConfig>)
              : jttyConfigRef.current;
          if ((match?.station.band ?? msg.band) === activeBandRef.current) {
            recordSignalBurst({
              id: `jtty-${fromId}`,
              band: (match?.station.band ?? msg.band ?? activeBandRef.current) as BandId,
              frequencyHz: Number(msg.frequencyHz ?? match?.station.frequencyHz ?? effectiveRxFreqRef.current),
              mode: 'RTTY',
              powerDbm: Math.max(-108, match ? match.evalResult.rxPowerDbm : -72),
              rttyShiftHz: peerCfg.shiftHz ?? 170,
              durationMs: Math.max(1000, Math.min(7000, jttyDurationMs(msg.text, peerCfg))),
            });
          }
          const canDecode = match
            ? match.evalResult.inPassband && match.evalResult.propagationOpen
            : Boolean(
                msg.qth &&
                  isSameFrequencyAndPropagationOpen({
                    rxQth: qthRef.current,
                    txQth: msg.qth as QthLocation,
                    rxBand: activeBandRef.current,
                    txBand: msg.band as BandId,
                    rxFrequencyHz: effectiveRxFreqRef.current,
                    txFrequencyHz: Number(msg.frequencyHz ?? 0),
                    rxFilterWidthKhz: filterWidthKhzRef.current,
                    conditions: propagationRef.current,
                  }).allowed
              );
          if (canDecode) {
            const sender = String(msg.callsign ?? 'RX');
            setJttyFeed((prev) => [
              {
                id: `jtty-${Date.now()}-${Math.random()}`,
                timestampUtc: String(msg.timestampUtc ?? nowUtcStamp()),
                direction: 'RX',
                mode: 'JTTY',
                callsign: sender,
                frequencyHz: Number(msg.frequencyHz ?? effectiveRxFreqRef.current),
                snrDb: match ? Math.round(match.evalResult.snrDb) : undefined,
                text: msg.text as string,
              },
              ...prev.slice(0, 49),
            ]);
            if (audioEnabledRef.current) {
              const rxJttyGain = computeRxDigitalAudioGain({
                baseGain: 0.16,
                snrDb: match?.evalResult.snrDb ?? 6,
                reliabilityPct: match?.evalResult.reliabilityPct,
                propagationOpen: match
                  ? match.evalResult.propagationOpen
                  : bandConditionRef.current.rating !== 'Poor',
                swr: currentSwrRef.current,
                isResonant: isAntennaResonantRef.current,
                antennaGainDb: match?.evalResult.rxAntennaGainDb,
              });
              audioEngineRef.current?.playJttySequence(msg.text, rxJttyGain, false, peerCfg);
            }
          }
        } else if (msg.type === 'ft8:tx' && typeof msg.message === 'string') {
          if (!isPoweredOnRef.current) return;
          const fromId = msg.fromId as string;
          const match = evaluatedStationsRef.current.find((s) => s.station.id === fromId);
          if ((match?.station.band ?? msg.band) === activeBandRef.current) {
            recordSignalBurst({
              id: `ft8-${fromId}-${Number(msg.audioFreqHz ?? 1250)}`,
              band: (match?.station.band ?? msg.band ?? activeBandRef.current) as BandId,
              frequencyHz: Number(msg.frequencyHz ?? match?.station.frequencyHz ?? effectiveRxFreqRef.current),
              audioOffsetHz: Number(msg.audioFreqHz ?? 1250),
              mode: 'FT8',
              powerDbm: Math.max(-108, match ? match.evalResult.rxPowerDbm : -76),
              durationMs: FT8_TX_DURATION_MS,
            });
          }
          const canDecode = match
            ? match.station.band === activeBandRef.current &&
              Math.abs(match.evalResult.freqOffsetHz) <= 3000 &&
              (match.evalResult.propagationOpen || match.evalResult.snrDb + 18 >= -24)
            : Boolean(
                msg.qth &&
                  isSameFrequencyAndPropagationOpen({
                    rxQth: qthRef.current,
                    txQth: msg.qth as QthLocation,
                    rxBand: activeBandRef.current,
                    txBand: msg.band as BandId,
                    rxFrequencyHz: effectiveRxFreqRef.current,
                    txFrequencyHz: Number(msg.frequencyHz ?? 0),
                    maxFreqDeltaHz: 3000,
                    weakSignalDigital: true,
                    conditions: propagationRef.current,
                  }).allowed
              );
          if (!canDecode) return;

          const parsed = parseFt8Message(msg.message);
          const line: Ft8DecodedLine = {
            id: `ft8-${Date.now()}-${Math.random()}`,
            utcTime: nowUtcTimeShort(),
            snrDb: match ? Math.round(match.evalResult.snrDb) : -4,
            dtSec: 0.1,
            audioFreqHz: Number(msg.audioFreqHz ?? 1250),
            rfFreqHz: Number(msg.frequencyHz ?? effectiveRxFreqRef.current),
            band: msg.band as BandId,
            callsign: parsed.fromCall || String(msg.callsign ?? ''),
            message: msg.message,
            isCq: parsed.isCq,
            direction: 'RX',
          };
          setFt8Log((prev) => [line, ...prev.slice(0, 59)]);
          if (audioEnabledRef.current && !isTransmittingRef.current) {
            const tones = encodeFt8Tones(msg.message);
            const rxFt8Gain = computeRxDigitalAudioGain({
              baseGain: 0.16,
              snrDb: match?.evalResult.snrDb ?? -4,
              reliabilityPct: match?.evalResult.reliabilityPct,
              propagationOpen: match
                ? match.evalResult.propagationOpen
                : bandConditionRef.current.rating !== 'Poor',
              swr: currentSwrRef.current,
              isResonant: isAntennaResonantRef.current,
              antennaGainDb: match?.evalResult.rxAntennaGainDb,
              isWeakSignalDigital: true,
            });
            audioEngineRef.current?.playFt8Sequence(tones, line.audioFreqHz, rxFt8Gain, false);
          }
        } else if (msg.type === 'sstv:tx' && typeof msg.pixelsBase64 === 'string') {
          if (!isPoweredOnRef.current) return;
          const fromId = msg.fromId as string;
          const match = evaluatedStationsRef.current.find((s) => s.station.id === fromId);
          const sstvMode = (msg.sstvMode as SstvModeId) || 'Robot 36';
          if ((match?.station.band ?? msg.band) === activeBandRef.current) {
            recordSignalBurst({
              id: `sstv-${fromId}`,
              band: (match?.station.band ?? msg.band ?? activeBandRef.current) as BandId,
              frequencyHz: Number(msg.frequencyHz ?? match?.station.frequencyHz ?? effectiveRxFreqRef.current),
              mode: 'SSTV',
              powerDbm: Math.max(-108, match ? match.evalResult.rxPowerDbm : -72),
              durationMs: (SSTV_MODE_SPECS[sstvMode] ?? SSTV_MODE_SPECS['Robot 36']).txSweepMs,
            });
          }
          const canDecode = match
            ? match.evalResult.inPassband && match.evalResult.propagationOpen
            : Boolean(
                msg.qth &&
                  isSameFrequencyAndPropagationOpen({
                    rxQth: qthRef.current,
                    txQth: msg.qth as QthLocation,
                    rxBand: activeBandRef.current,
                    txBand: msg.band as BandId,
                    rxFrequencyHz: effectiveRxFreqRef.current,
                    txFrequencyHz: Number(msg.frequencyHz ?? 0),
                    maxFreqDeltaHz: 2200,
                    conditions: propagationRef.current,
                  }).allowed
              );
          if (!canDecode) return;

          const width = Number(msg.width ?? SSTV_WIDTH);
          const height = Number(msg.height ?? SSTV_HEIGHT);
          const frame: SstvFramePayload = {
            id: `sstv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            callsign: String(msg.callsign ?? 'RX'),
            sstvMode,
            width,
            height,
            pixelsBase64: msg.pixelsBase64,
            caption: String(msg.caption ?? ''),
            timestampUtc: String(msg.timestampUtc ?? nowUtcStamp()),
          };
          animateRxSstvSweep(frame, {
            visDetected: true,
            syncLocks: height,
            sourceLabel: `On-Air ${frame.callsign}`,
          });
          if (audioEnabledRef.current) {
            const rgb = decodeBase64ToRgb(msg.pixelsBase64, width * height * 3);
            const durMs = (SSTV_MODE_SPECS[sstvMode] ?? SSTV_MODE_SPECS['Robot 36']).txSweepMs;
            const rxSstvGain = computeRxDigitalAudioGain({
              baseGain: 0.16,
              snrDb: match?.evalResult.snrDb ?? 6,
              reliabilityPct: match?.evalResult.reliabilityPct,
              propagationOpen: match
                ? match.evalResult.propagationOpen
                : bandConditionRef.current.rating !== 'Poor',
              swr: currentSwrRef.current,
              isResonant: isAntennaResonantRef.current,
              antennaGainDb: match?.evalResult.rxAntennaGainDb,
            });
            audioEngineRef.current?.playSstvSequenceFromRgb(
              rgb,
              width,
              height,
              sstvMode,
              durMs,
              rxSstvGain,
              false
            );
          }
        }
      };

      ws.onclose = () => {
        setWsStatus('disconnected');
        if (!closedByUnmount && !removedByAdmin) {
          reconnectTimer = window.setTimeout(connect, 2000);
        }
      };
    };

    connect();

    return () => {
      closedByUnmount = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [animateRxSstvSweep]);

  // Push local station telemetry over WebSocket whenever it updates
  useEffect(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(
      JSON.stringify({
        type: 'station:update',
        callsign,
        serverId,
        groupId,
        band: activeBand,
        frequencyHz: currentFreqHz + xitHz,
        mode,
        powerW: isPoweredOn ? deliveredPowerW : 0,
        antennaId,
        rotorHeadingDeg,
        qth,
        isTransmitting: isTransmitting && isPoweredOn,
      })
    );
  }, [
    wsStatus,
    callsign,
    serverId,
    groupId,
    activeBand,
    currentFreqHz,
    xitHz,
    mode,
    deliveredPowerW,
    antennaId,
    rotorHeadingDeg,
    qth,
    isTransmitting,
    isPoweredOn,
  ]);

  // Ensure the transceiver turns ON on startup and initialize/unlock Web Audio immediately (Windows/Mac/iOS/Android)
  useEffect(() => {
    setIsPoweredOn(STARTUP_TRANSCEIVER_STATE.isPoweredOn);
    setAudioEnabled(STARTUP_TRANSCEIVER_STATE.audioEnabled);
    pttMicRef.current = setPowerState(pttMicRef.current, STARTUP_TRANSCEIVER_STATE.isPoweredOn);
  }, []);

  useEffect(() => {
    if (mainConsoleRef.current && 'inert' in mainConsoleRef.current) {
      mainConsoleRef.current.inert = !isPoweredOn;
    }
  }, [isPoweredOn]);

  useEffect(() => {
    const engine = audioEngineRef.current;
    if (!engine) return;
    return engine.subscribeRunningState((running) => {
      if (running && !prevAudioRunningRef.current) {
        audioUnlockedAtRef.current = performance.now();
      }
      prevAudioRunningRef.current = running;
      setAudioRunning(running);
    });
  }, []);

  useEffect(() => {
    if (!isPoweredOn || !audioEnabled) return;
    const engine = audioEngineRef.current;
    if (!engine) return;

    // Attempt immediate startup audio only when running as an installed PWA or after prior user activation
    const hasUserActivation =
      typeof navigator !== 'undefined' &&
      Boolean((navigator as { userActivation?: { hasBeenActive?: boolean } }).userActivation?.hasBeenActive);
    if (isInstalledStandaloneDisplay() || hasUserActivation) {
      void engine.resumeIfNeeded();
    }

    // For browsers that pause Web Audio until the first user gesture, unlock synchronously on any interaction
    const unlock = (event: Event) => {
      if (!isPoweredOnRef.current || !audioEnabledRef.current) return;
      setAudioGestureUnlocked(true);
      primeSharedVoiceHtmlAudioFromGesture();
      const target = event.target as HTMLElement | null;
      // Power and Audio buttons perform their own synchronous unlock inside onClick without racing capture listeners
      if (target?.closest?.('[data-testid="audio-toggle-button"], [data-testid="power-button"]')) {
        return;
      }
      void engine.unlockFromUserGesture();
      if (pendingArrlReplayRef.current) {
        pendingArrlReplayRef.current = false;
        setArrlReplayTick((t) => t + 1);
      }
      const pending = pendingRoamingAudioRef.current;
      if (pending) {
        pendingRoamingAudioRef.current = null;
        void playRoamingAiAudioOverAirRef.current?.(pending.audioBase64, pending.cwReplyText, pending.meta);
      }
    };
    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible' && isPoweredOnRef.current && audioEnabledRef.current) {
        void engine.resumeIfNeeded();
      }
    };
    const opts: AddEventListenerOptions = { passive: true, capture: true };
    window.addEventListener('pointerdown', unlock, opts);
    window.addEventListener('mousedown', unlock, opts);
    window.addEventListener('click', unlock, opts);
    window.addEventListener('touchstart', unlock, opts);
    window.addEventListener('touchend', unlock, opts);
    window.addEventListener('keydown', unlock, opts);
    window.addEventListener('wheel', unlock, opts);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);
    return () => {
      window.removeEventListener('pointerdown', unlock, opts);
      window.removeEventListener('mousedown', unlock, opts);
      window.removeEventListener('click', unlock, opts);
      window.removeEventListener('touchstart', unlock, opts);
      window.removeEventListener('touchend', unlock, opts);
      window.removeEventListener('keydown', unlock, opts);
      window.removeEventListener('wheel', unlock, opts);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
    };
  }, [isPoweredOn, audioEnabled]);

  const clearCwTimers = useCallback(() => {
    if (cwEndTimerRef.current !== null) {
      window.clearTimeout(cwEndTimerRef.current);
      cwEndTimerRef.current = null;
    }
    if (cwProgressTimerRef.current !== null) {
      window.clearInterval(cwProgressTimerRef.current);
      cwProgressTimerRef.current = null;
    }
  }, []);

  const clearDigitalTimers = useCallback(() => {
    if (digitalTimerRef.current !== null) {
      window.clearTimeout(digitalTimerRef.current);
      digitalTimerRef.current = null;
    }
    if (digitalProgressRef.current !== null) {
      window.clearInterval(digitalProgressRef.current);
      digitalProgressRef.current = null;
    }
  }, []);

  const unlockRadioSpeakerFromGesture = useCallback(() => {
    setAudioGestureUnlocked(true);
    primeSharedVoiceHtmlAudioFromGesture();
    if (!audioEnabledRef.current) {
      audioEnabledRef.current = true;
      setAudioEnabled(true);
    }
    if (afGainPctRef.current < 35) {
      afGainPctRef.current = 68;
      setAfGainPct(68);
      audioEngineRef.current?.setAfGainPct(68);
    }
    audioEngineRef.current?.setAudioEnabled(true);
    audioEngineRef.current?.setTransmitting(false);
    void audioEngineRef.current?.unlockFromUserGesture();
  }, [primeSharedVoiceHtmlAudioFromGesture]);

  const startPttSpeechRecognition = useCallback(() => {
    pttSpeechTranscriptRef.current = '';
    if (typeof window === 'undefined') return;
    const SpeechRecCtor =
      (window as unknown as { SpeechRecognition?: new () => Record<string, unknown>; webkitSpeechRecognition?: new () => Record<string, unknown> })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => Record<string, unknown> })
        .webkitSpeechRecognition;
    if (!SpeechRecCtor) return;
    try {
      const rec = new SpeechRecCtor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = 'en-US';
      rec.onresult = (ev: { results?: ArrayLike<{ 0?: { transcript?: string } }> }) => {
        if (!ev?.results) return;
        const parts: string[] = [];
        for (let i = 0; i < ev.results.length; i += 1) {
          const phrase = ev.results[i]?.[0]?.transcript?.trim();
          if (phrase) parts.push(phrase);
        }
        if (parts.length > 0) {
          pttSpeechTranscriptRef.current = parts.join(' ').trim().slice(0, 420);
        }
      };
      rec.onerror = () => {
        // Silently ignore unsupported/denied speech recognition; PCM & fallback still work
      };
      (rec as { start?: () => void }).start?.();
      pttSpeechRecRef.current = rec as { stop?: () => void; abort?: () => void };
    } catch {
      pttSpeechRecRef.current = null;
    }
  }, []);

  const stopPttSpeechRecognition = useCallback(async (): Promise<string> => {
    const rec = pttSpeechRecRef.current as
      | ({ stop?: () => void; abort?: () => void; onend?: (() => void) | null } | null);
    pttSpeechRecRef.current = null;
    if (rec) {
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve();
        };
        const timer = window.setTimeout(finish, 160);
        try {
          rec.onend = () => {
            window.clearTimeout(timer);
            finish();
          };
          rec.stop?.();
        } catch {
          window.clearTimeout(timer);
          finish();
        }
      });
    }
    const capturedText = pttSpeechTranscriptRef.current.trim();
    pttSpeechTranscriptRef.current = '';
    return capturedText;
  }, []);

  const dispatchRoamingAiAfterPttRelease = useCallback(() => {
    const captured = pttVoiceBufferRef.current;
    pttVoiceBufferRef.current = { chunks: [], totalBytes: 0, sampleRate: captured.sampleRate || 16000 };
    const startedAt = pttStartedAtMsRef.current;
    pttStartedAtMsRef.current = 0;
    const pttHoldSec = startedAt > 0 ? (Date.now() - startedAt) / 1000 : 0;
    const durationSec = captured.totalBytes / Math.max(1, (captured.sampleRate || 16000) * 2);

    const activeMode = modeRef.current;
    const isVoiceMode =
      activeMode === 'USB' || activeMode === 'LSB' || activeMode === 'AM' || activeMode === 'FM';
    if (!isVoiceMode) {
      void stopPttSpeechRecognition();
      return;
    }

    const currentRoaming = roamingAiRef.current;
    const tunedNearRoaming =
      Boolean(currentRoaming) &&
      currentRoaming!.station.band === activeBandRef.current &&
      Math.abs(currentRoaming!.station.frequencyHz - effectiveRxFreqHzRef.current) <= 5000;
    const hasHumanPeerOnFreq = remotePeersRef.current.some(
      (peer) =>
        peer.id !== clientIdRef.current &&
        peer.id !== currentRoaming?.station.id &&
        peer.band === activeBandRef.current &&
        Math.abs(peer.frequencyHz - effectiveRxFreqHzRef.current) <= 3500
    );

    const hasCapturedPcm = captured.chunks.length > 0 && durationSec >= 0.15;
    const hasValidKeyUp = pttHoldSec >= 0.18;
    const onOpenChannel = !hasHumanPeerOnFreq && !tunedArrlBandRef.current;

    // Immediately unlock and unmute speaker right inside the synchronous PTT release user gesture
    unlockRadioSpeakerFromGesture();

    void stopPttSpeechRecognition().then((spokenText) => {
      const hasSpokenText = spokenText.length > 0;
      const shouldReplyToRoamingAi =
        (hasCapturedPcm || hasSpokenText || hasValidKeyUp) &&
        (tunedNearRoaming || activeModuleTabRef.current === 'aiqso' || onOpenChannel);

      if (!shouldReplyToRoamingAi) return;

      const wavBase64 = hasCapturedPcm
        ? encodePcm16ChunksToWavBase64(captured.chunks, captured.sampleRate || 16000)
        : undefined;

      void submitRoamingAiTurnRef.current?.({
        userMessage: spokenText || undefined,
        userAudioBase64: wavBase64,
        userAudioMimeType: wavBase64 ? 'audio/wav' : undefined,
        autoSummonToFreq: !tunedNearRoaming,
      });
    });
  }, [stopPttSpeechRecognition, unlockRadioSpeakerFromGesture]);

  const handleStopPtt = useCallback(
    (reason: PttStopReason = 'pointerup') => {
      const next = endPttHold(pttMicRef.current, reason);
      pttMicRef.current = next;
      setPttHeld(next.pttHeld);
      setPttLatched(next.pttLatched);
      if (next.isTransmitting) {
        return;
      }
      clearCwTimers();
      clearDigitalTimers();
      audioEngineRef.current?.stopMorseSequence();
      audioEngineRef.current?.stopMicrophone();
      audioEngineRef.current?.setTransmitting(false);
      isSendingCwRef.current = false;
      isTransmittingRef.current = false;
      setMicEnabled(false);
      setIsSendingCw(false);
      setCwTxProgress(0);
      setIsSendingRtty(false);
      setIsSendingJtty(false);
      setIsSendingSstv(false);
      setIsSendingFt8(false);
      setSstvTxProgress(0);
      setIsTransmitting(false);
      setMicRms(0);
      setMicLevelDb(-55.0);
      setAlcPct(0);

      dispatchRoamingAiAfterPttRelease();
    },
    [clearCwTimers, clearDigitalTimers, dispatchRoamingAiAfterPttRelease]
  );

  const handleStopCwTx = useCallback(() => {
    clearCwTimers();
    audioEngineRef.current?.stopMorseSequence();
    audioEngineRef.current?.stopMicrophone();
    audioEngineRef.current?.setTransmitting(false);
    pttMicRef.current = endAutomatedTx(pttMicRef.current);
    isSendingCwRef.current = false;
    isTransmittingRef.current = pttMicRef.current.isTransmitting;
    setIsSendingCw(false);
    setCwTxProgress(0);
    if (!pttMicRef.current.isTransmitting) {
      setIsTransmitting(false);
      setMicEnabled(false);
      setMicRms(0);
      setMicLevelDb(-55.0);
      setAlcPct(0);
    }
  }, [clearCwTimers]);

  const finishFt8Transmission = useCallback(() => {
    clearDigitalTimers();
    audioEngineRef.current?.stopMorseSequence();
    audioEngineRef.current?.stopMicrophone();
    audioEngineRef.current?.setTransmitting(false);
    pttMicRef.current = completeSingleFrameDigitalTx(pttMicRef.current);
    isTransmittingRef.current = false;
    setIsSendingFt8(false);
    setPttHeld(false);
    setPttLatched(false);
    setIsTransmitting(false);
    setMicEnabled(false);
    setMicRms(0);
    setMicLevelDb(-55.0);
    setAlcPct(0);
  }, [clearDigitalTimers]);

  const handleStopDigitalTx = useCallback(() => {
    clearDigitalTimers();
    audioEngineRef.current?.stopMorseSequence();
    audioEngineRef.current?.stopMicrophone();
    audioEngineRef.current?.setTransmitting(false);
    pttMicRef.current = shouldAutoStopModeAfterSingleTx(mode)
      ? completeSingleFrameDigitalTx(pttMicRef.current)
      : endAutomatedTx(pttMicRef.current);
    isTransmittingRef.current = pttMicRef.current.isTransmitting;
    setPttHeld(pttMicRef.current.pttHeld);
    setPttLatched(pttMicRef.current.pttLatched);
    setIsSendingRtty(false);
    setIsSendingJtty(false);
    setIsSendingSstv(false);
    setIsSendingFt8(false);
    setSstvTxProgress(0);
    if (!pttMicRef.current.isTransmitting) {
      setIsTransmitting(false);
      setMicEnabled(false);
      setMicRms(0);
      setMicLevelDb(-55.0);
      setAlcPct(0);
    }
  }, [clearDigitalTimers, mode]);

  useEffect(() => {
    return () => {
      clearCwTimers();
      clearDigitalTimers();
      if (atuTimerRef.current !== null) {
        window.clearTimeout(atuTimerRef.current);
        atuTimerRef.current = null;
      }
      if (sstvRxSweepRef.current !== null) {
        window.clearInterval(sstvRxSweepRef.current);
        sstvRxSweepRef.current = null;
      }
      audioEngineRef.current?.dispose();
    };
  }, [clearCwTimers, clearDigitalTimers]);

  const handleTogglePower = useCallback(() => {
    const next = !isPoweredOnRef.current;
    isPoweredOnRef.current = next;
    pttMicRef.current = setPowerState(pttMicRef.current, next);
    if (!next) {
      clearCwTimers();
      clearDigitalTimers();
      if (atuTimerRef.current !== null) {
        window.clearTimeout(atuTimerRef.current);
        atuTimerRef.current = null;
      }
      if (sstvRxSweepRef.current !== null) {
        window.clearInterval(sstvRxSweepRef.current);
        sstvRxSweepRef.current = null;
      }
      audioEngineRef.current?.stopMorseSequence();
      audioEngineRef.current?.stopMicrophone();
      audioEngineRef.current?.setTransmitting(false);
      stopNaturalVoiceSpeech();
      isSendingCwRef.current = false;
      isTransmittingRef.current = false;
      setIsTuningAtu(false);
      setPttHeld(false);
      setPttLatched(false);
      setIsSendingCw(false);
      setIsSendingRtty(false);
      setIsSendingJtty(false);
      setIsSendingSstv(false);
      setIsSendingFt8(false);
      setCwTxProgress(0);
      setSstvTxProgress(0);
      setIsTransmitting(false);
      setMicEnabled(false);
      setMicRms(0);
      setMicLevelDb(-55.0);
      setAlcPct(0);
    } else {
      // Unlock Web Audio synchronously inside the direct Power button click event stack
      void audioEngineRef.current?.unlockFromUserGesture();
    }
    setIsPoweredOn(next);
  }, [clearCwTimers, clearDigitalTimers]);

  const handleEnableAudio = useCallback(() => {
    const runningNow = audioEngineRef.current?.isRunning() ?? false;
    const justUnlocked = runningNow && performance.now() - audioUnlockedAtRef.current < 400;
    const action = resolveAudioToggleAction(
      isPoweredOnRef.current,
      audioEnabledRef.current,
      runningNow && !justUnlocked
    );
    if (action.shouldUnlock) {
      primeSharedVoiceHtmlAudioFromGesture();
      void audioEngineRef.current?.unlockFromUserGesture();
    }
    setAudioEnabled(action.nextAudioEnabled);
  }, [primeSharedVoiceHtmlAudioFromGesture]);

  // Hard invariant: never allow microphone capture while in RX or powered off
  useEffect(() => {
    if (!isPoweredOn || !isTransmitting) {
      audioEngineRef.current?.stopMicrophone();
      setMicEnabled(false);
      setMicRms(0);
      if (!isTransmitting) {
        setMicLevelDb(-55.0);
        setAlcPct(0);
      }
    }
  }, [isPoweredOn, isTransmitting]);

  const startMicCaptureForPtt = useCallback(
    async (requestSessionId: number): Promise<boolean> => {
      const canProceed = () => {
        const cur = pttMicRef.current;
        return (
          cur.isPoweredOn &&
          cur.isTransmitting &&
          (cur.pttHeld || cur.pttLatched) &&
          cur.sessionId === requestSessionId
        );
      };

      if (!canProceed()) {
        audioEngineRef.current?.stopMicrophone();
        return false;
      }

      const engine = audioEngineRef.current;
      if (!engine) return false;

      const res = await engine.startMicrophone(
        (db, _alc) => {
          if (!canCaptureAudio(pttMicRef.current)) return;
          lastMicCallbackRef.current = { db, atMs: Date.now() };
          setMicLevelDb(db);
        },
        (pcm16, sampleRate, rms) => {
          if (!canCaptureAudio(pttMicRef.current)) {
            setMicRms(0);
            return;
          }
          setMicRms(rms);
          // Buffer PCM16 frames locally (up to ~24s) so PTT voice can talk directly to the Roaming AI operator
          if (pttVoiceBufferRef.current.totalBytes < 800_000) {
            try {
              const rawBytes = new Uint8Array(decodeBase64ToArrayBufferGlobal(pcm16));
              pttVoiceBufferRef.current.chunks.push(rawBytes);
              pttVoiceBufferRef.current.totalBytes += rawBytes.length;
              pttVoiceBufferRef.current.sampleRate = sampleRate || 16000;
            } catch {
              // Ignore malformed PCM chunk
            }
          }
          if (wsRef.current?.readyState === WebSocket.OPEN) {
            wsRef.current.send(
              JSON.stringify({
                type: 'voip:audio',
                pcm16,
                sampleRate,
                rms,
              })
            );
          }
        },
        {
          shouldContinue: canProceed,
          onInterrupted: () => {
            handleStopPtt('mic_ended');
          },
        }
      );

      const resolution = resolvePttMicStart(pttMicRef.current, requestSessionId, res.ok);
      pttMicRef.current = resolution.nextState;

      if (resolution.shouldStopStreamImmediately || !resolution.nextState.micCapturing) {
        engine.stopMicrophone();
        setMicEnabled(false);
        setMicRms(0);
        return false;
      }

      setMicEnabled(true);
      return true;
    },
    [handleStopPtt]
  );

  const handleStartPtt = useCallback(() => {
    if (!isPoweredOnRef.current) return;
    if ((pttMicRef.current.pttHeld || pttMicRef.current.pttLatched) && pttMicRef.current.isTransmitting) return;

    const nextState = beginPttHold({
      ...pttMicRef.current,
      isPoweredOn: isPoweredOnRef.current,
    });
    pttMicRef.current = nextState;
    pttVoiceBufferRef.current = { chunks: [], totalBytes: 0, sampleRate: 16000 };
    pttStartedAtMsRef.current = Date.now();

    if (!audioEnabledRef.current) {
      setAudioEnabled(true);
    }
    primeSharedVoiceHtmlAudioFromGesture();
    stopNaturalVoiceSpeech();
    stopArrlHtmlAudio();
    stopRoamingHtmlAudio();
    audioEngineRef.current?.stopRxVoiceBulletin();
    if (voiceBulletinOwnerRef.current === 'roaming-ai' || voiceBulletinOwnerRef.current === 'arrl') {
      voiceBulletinOwnerRef.current = null;
      speakingRoamingKeyRef.current = null;
      setRoamingAiSpeaking(false);
    }
    audioEngineRef.current?.ensureContext();
    void audioEngineRef.current?.unlockFromUserGesture();
    audioEngineRef.current?.setAudioEnabled(true);
    audioEngineRef.current?.setTransmitting(true);
    isTransmittingRef.current = true;
    setPttHeld(true);
    setPttLatched(nextState.pttLatched);
    setIsTransmitting(true);
    setChecklist((c) => ({ ...c, transmittedOrCw: true }));

    if (mode === 'CW' || mode === 'RTTY' || mode === 'SSTV' || mode === 'FT8' || mode === 'DIGITAL') {
      const isSingleShotFt8 = shouldAutoStopModeAfterSingleTx(mode);
      let completed = false;
      const onFt8Complete = () => {
        if (completed) return;
        completed = true;
        finishFt8Transmission();
      };
      if (isSingleShotFt8) {
        clearDigitalTimers();
        setIsSendingFt8(true);
        digitalTimerRef.current = window.setTimeout(onFt8Complete, FT8_TX_DURATION_MS + 150);
      }
      audioEngineRef.current?.startContinuousModeTxTone(mode, rttyConfigRef.current, callsign, {
        jttyConfig: jttyConfigRef.current,
        activeModuleTab: activeModuleTabRef.current,
        teleprinterVariant: teleprinterVariantRef.current,
        ft8AudioFreqHz: ft8AudioFreqRef.current,
        sstvMode: sstvModeRef.current,
        qthGrid: qthRef.current.grid,
        onSingleTxEnded: isSingleShotFt8 ? onFt8Complete : undefined,
      });
      setMicLevelDb(-9.5);
      setAlcPct(62);
    } else {
      startPttSpeechRecognition();
    }

    if (!shouldAutoStopModeAfterSingleTx(mode)) {
      void startMicCaptureForPtt(nextState.sessionId);
    }
  }, [
    mode,
    callsign,
    startMicCaptureForPtt,
    startPttSpeechRecognition,
    clearDigitalTimers,
    finishFt8Transmission,
    primeSharedVoiceHtmlAudioFromGesture,
  ]);

  const handleTogglePttLatch = useCallback(() => {
    if (!isPoweredOnRef.current) return;
    const nextState = togglePttLatch({
      ...pttMicRef.current,
      isPoweredOn: isPoweredOnRef.current,
    });
    pttMicRef.current = nextState;
    setPttHeld(nextState.pttHeld);
    setPttLatched(nextState.pttLatched);

    if (nextState.pttLatched && nextState.isTransmitting) {
      pttVoiceBufferRef.current = { chunks: [], totalBytes: 0, sampleRate: 16000 };
      pttStartedAtMsRef.current = Date.now();
      if (!audioEnabledRef.current) {
        setAudioEnabled(true);
      }
      primeSharedVoiceHtmlAudioFromGesture();
      stopNaturalVoiceSpeech();
      stopArrlHtmlAudio();
      stopRoamingHtmlAudio();
      audioEngineRef.current?.stopRxVoiceBulletin();
      if (voiceBulletinOwnerRef.current === 'roaming-ai' || voiceBulletinOwnerRef.current === 'arrl') {
        voiceBulletinOwnerRef.current = null;
        speakingRoamingKeyRef.current = null;
        setRoamingAiSpeaking(false);
      }
      audioEngineRef.current?.ensureContext();
      void audioEngineRef.current?.unlockFromUserGesture();
      audioEngineRef.current?.setAudioEnabled(true);
      audioEngineRef.current?.setTransmitting(true);
      isTransmittingRef.current = true;
      setIsTransmitting(true);
      setChecklist((c) => ({ ...c, transmittedOrCw: true }));

      if (mode === 'CW' || mode === 'RTTY' || mode === 'SSTV' || mode === 'FT8' || mode === 'DIGITAL') {
        const isSingleShotFt8 = shouldAutoStopModeAfterSingleTx(mode);
        let completed = false;
        const onFt8Complete = () => {
          if (completed) return;
          completed = true;
          finishFt8Transmission();
        };
        if (isSingleShotFt8) {
          clearDigitalTimers();
          setIsSendingFt8(true);
          digitalTimerRef.current = window.setTimeout(onFt8Complete, FT8_TX_DURATION_MS + 150);
        }
        audioEngineRef.current?.startContinuousModeTxTone(mode, rttyConfigRef.current, callsign, {
          jttyConfig: jttyConfigRef.current,
          activeModuleTab: activeModuleTabRef.current,
          teleprinterVariant: teleprinterVariantRef.current,
          ft8AudioFreqHz: ft8AudioFreqRef.current,
          sstvMode: sstvModeRef.current,
          qthGrid: qthRef.current.grid,
          onSingleTxEnded: isSingleShotFt8 ? onFt8Complete : undefined,
        });
        setMicLevelDb(-9.5);
        setAlcPct(62);
      } else {
        startPttSpeechRecognition();
      }

      if (!shouldAutoStopModeAfterSingleTx(mode)) {
        void startMicCaptureForPtt(nextState.sessionId);
      }
    } else {
      clearCwTimers();
      clearDigitalTimers();
      audioEngineRef.current?.stopMorseSequence();
      audioEngineRef.current?.stopMicrophone();
      audioEngineRef.current?.setTransmitting(false);
      isSendingCwRef.current = false;
      isTransmittingRef.current = false;
      setMicEnabled(false);
      setIsSendingCw(false);
      setCwTxProgress(0);
      setIsSendingRtty(false);
      setIsSendingJtty(false);
      setIsSendingSstv(false);
      setIsSendingFt8(false);
      setSstvTxProgress(0);
      setIsTransmitting(false);
      setMicRms(0);
      setMicLevelDb(-55.0);
      setAlcPct(0);

      dispatchRoamingAiAfterPttRelease();
    }
  }, [
    mode,
    callsign,
    startMicCaptureForPtt,
    startPttSpeechRecognition,
    clearCwTimers,
    clearDigitalTimers,
    finishFt8Transmission,
    dispatchRoamingAiAfterPttRelease,
    primeSharedVoiceHtmlAudioFromGesture,
  ]);

  // Global keyboard Hold-to-Talk + safety release on window pointerup/cancel/blur/visibilitychange/pagehide
  useEffect(() => {
    const shouldReleaseHold = () => pttMicRef.current.pttHeld && !pttMicRef.current.pttLatched;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!isPoweredOnRef.current || e.code !== 'Space') return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return;
      e.preventDefault();
      if (!e.repeat) {
        if (pttMicRef.current.pttLatched) handleTogglePttLatch();
        else handleStartPtt();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      if (shouldReleaseHold()) {
        e.preventDefault();
        handleStopPtt('keyup');
      }
    };
    const onWindowPointerUp = () => {
      if (shouldReleaseHold()) {
        handleStopPtt('pointerup');
      }
    };
    const onWindowPointerCancel = () => {
      if (shouldReleaseHold()) {
        handleStopPtt('pointercancel');
      }
    };
    const onWindowBlur = () => {
      if (shouldReleaseHold()) {
        handleStopPtt('window_blur');
      }
    };
    const onVisibilityChange = () => {
      if (document.hidden && shouldReleaseHold()) {
        handleStopPtt('visibility_hidden');
      }
    };
    const onPageHide = () => {
      if (shouldReleaseHold()) {
        handleStopPtt('pagehide');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerCancel);
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowPointerCancel);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [handleStartPtt, handleStopPtt, handleTogglePttLatch]);

  const setActiveFrequency = useCallback(
    (nextHz: number, targetBand?: BandId) => {
      const bandToUse = targetBand ?? activeBand;
      const clamped = clampFrequencyToBand(nextHz, bandToUse);
      if (activeVfo === 'A') setVfoAFreqHz(clamped);
      else setVfoBFreqHz(clamped);
    },
    [activeBand, activeVfo]
  );

  const handleChangeAntenna = useCallback((nextId: AntennaId) => {
    setAntennaId(nextId);
    setAtuMatchFactor(0);
  }, []);

  const handleSelectBand = useCallback(
    (bandId: BandId) => {
      const spec = getBandSpec(bandId);
      setActiveBand(bandId);
      setActiveFrequency(spec.defaultHz, bandId);
      setAtuMatchFactor(0);
      if (mode === 'USB' || mode === 'LSB') {
        setMode(spec.centerMhz < 10 ? 'LSB' : 'USB');
      }
      setChecklist((c) => ({ ...c, tunedBand: true }));

      // If operator is idle (not in an active two-way QSO), ensure roaming AI is QRV on this band if propagation permits
      const cur = roamingAiRef.current;
      const inActiveQso =
        cur?.status === 'in_qso' ||
        (roamingAiHistoryRef.current.some((m) => m.role === 'user') &&
          cur?.qsoStage !== 'sign_off' &&
          cur?.qsoStage !== 'complete');
      if (!inActiveQso && cur?.station.band !== bandId) {
        const existingOnBand = roamingAiRosterRef.current.find((st) => st.station.band === bandId);
        if (existingOnBand) {
          fetch('/api/roaming-ai/focus', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              operatorId: existingOnBand.operatorId,
              userQth: qthRef.current,
              userAntennaId: antennaIdRef.current,
              userPowerW: deliveredPowerWRef.current,
            }),
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((data: { state?: RoamingAiState; roamingStations?: RoamingAiState[] } | null) => {
              if (data?.roamingStations) {
                roamingAiRosterRef.current = data.roamingStations;
                setRoamingAiRoster(data.roamingStations);
              }
              if (data?.state && !roamingAiBusyRef.current) {
                roamingAiRef.current = data.state;
                setRoamingAi(data.state);
                setRoamingAiHistory([]);
                setRoamingAiReadyToLog(false);
                setRoamingAiLastRst('');
              }
            })
            .catch(() => {});
        } else {
          fetch('/api/roaming-ai/roam', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              band: bandId,
              userQth: qthRef.current,
              userAntennaId: antennaIdRef.current,
              userRotorHeadingDeg: rotorHeadingDegRef.current,
              userPowerW: deliveredPowerWRef.current,
            }),
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((data: { state?: RoamingAiState; roamingStations?: RoamingAiState[] } | null) => {
              if (data?.roamingStations) {
                roamingAiRosterRef.current = data.roamingStations;
                setRoamingAiRoster(data.roamingStations);
              }
              if (data?.state && !roamingAiBusyRef.current) {
                roamingAiRef.current = data.state;
                setRoamingAi(data.state);
                setRoamingAiHistory([]);
                setRoamingAiReadyToLog(false);
                setRoamingAiLastRst('');
              }
            })
            .catch(() => {});
        }
      }
    },
    [mode, setActiveFrequency]
  );

  const handleTuneDelta = useCallback(
    (deltaHz: number) => {
      setActiveFrequency(currentFreqHz + deltaHz);
    },
    [currentFreqHz, setActiveFrequency]
  );

  const syncLiveTxToneForMode = useCallback(
    (nextMode: RadioMode, nextTab: WorkspaceModuleTab) => {
      if (!isTransmittingRef.current || !isPoweredOnRef.current) return;
      if (
        nextMode === 'CW' ||
        nextMode === 'RTTY' ||
        nextMode === 'SSTV' ||
        nextMode === 'FT8' ||
        nextMode === 'DIGITAL'
      ) {
        const isSingleShotFt8 = shouldAutoStopModeAfterSingleTx(nextMode);
        let completed = false;
        const onFt8Complete = () => {
          if (completed) return;
          completed = true;
          finishFt8Transmission();
        };
        if (isSingleShotFt8) {
          clearDigitalTimers();
          setIsSendingFt8(true);
          digitalTimerRef.current = window.setTimeout(onFt8Complete, FT8_TX_DURATION_MS + 150);
        } else {
          setIsSendingFt8(false);
        }
        audioEngineRef.current?.startContinuousModeTxTone(nextMode, rttyConfigRef.current, callsign, {
          jttyConfig: jttyConfigRef.current,
          activeModuleTab: nextTab,
          teleprinterVariant: teleprinterVariantRef.current,
          ft8AudioFreqHz: ft8AudioFreqRef.current,
          sstvMode: sstvModeRef.current,
          qthGrid: qthRef.current.grid,
          onSingleTxEnded: isSingleShotFt8 ? onFt8Complete : undefined,
        });
      } else {
        setIsSendingFt8(false);
        audioEngineRef.current?.stopMorseSequence();
      }
    },
    [callsign, clearDigitalTimers, finishFt8Transmission]
  );

  const handleSelectDigitalMode = useCallback(
    (digitalId: DigitalModeSwitchId) => {
      const spec = getDigitalModeSwitchSpec(digitalId);
      if (digitalId === 'JTTY' || digitalId === 'RTTY') {
        teleprinterVariantRef.current = digitalId;
        setTeleprinterVariant(digitalId);
      }
      setMode(spec.radioMode);
      setFilterWidthKhz(spec.defaultFilterKhz);
      activeModuleTabRef.current = spec.targetTab;
      setActiveModuleTab(spec.targetTab);
      syncLiveTxToneForMode(spec.radioMode, spec.targetTab);
    },
    [syncLiveTxToneForMode]
  );

  const handleSelectMode = useCallback(
    (nextMode: RadioMode) => {
      let nextTab = activeModuleTabRef.current;
      setMode(nextMode);
      if (nextMode === 'CW') {
        setFilterWidthKhz(0.5);
        nextTab = 'cw';
        activeModuleTabRef.current = nextTab;
        setActiveModuleTab(nextTab);
      } else if (nextMode === 'RTTY') {
        setFilterWidthKhz(1.0);
        const preferredTab = teleprinterVariantRef.current === 'JTTY' ? 'jtty' : 'rtty';
        if (activeModuleTabRef.current !== 'jtty' && activeModuleTabRef.current !== 'rtty') {
          nextTab = preferredTab;
          activeModuleTabRef.current = nextTab;
          setActiveModuleTab(nextTab);
        }
      } else if (nextMode === 'SSTV') {
        setFilterWidthKhz(2.4);
        nextTab = 'sstv';
        activeModuleTabRef.current = nextTab;
        setActiveModuleTab(nextTab);
      } else if (nextMode === 'FT8') {
        setFilterWidthKhz(2.4);
        nextTab = 'ft8';
        activeModuleTabRef.current = nextTab;
        setActiveModuleTab(nextTab);
      } else if (nextMode === 'DIGITAL') {
        setFilterWidthKhz(2.4);
        nextTab = 'waterfall';
        activeModuleTabRef.current = nextTab;
        setActiveModuleTab(nextTab);
      } else if (nextMode === 'FM') {
        setFilterWidthKhz(6.0);
      } else if (nextMode === 'AM') {
        setFilterWidthKhz(4.0);
      } else {
        setFilterWidthKhz(2.4);
      }

      syncLiveTxToneForMode(nextMode, nextTab);
    },
    [syncLiveTxToneForMode]
  );

  const handleChangeModuleTab = useCallback(
    (tab: WorkspaceModuleTab) => {
      activeModuleTabRef.current = tab;
      setActiveModuleTab(tab);
      const matchedDigital = resolveDigitalSwitchForTab(tab);
      if (matchedDigital) {
        if (matchedDigital === 'JTTY' || matchedDigital === 'RTTY') {
          teleprinterVariantRef.current = matchedDigital;
          setTeleprinterVariant(matchedDigital);
        }
        const spec = getDigitalModeSwitchSpec(matchedDigital);
        setMode(spec.radioMode);
        setFilterWidthKhz(spec.defaultFilterKhz);
        syncLiveTxToneForMode(spec.radioMode, tab);
      }
    },
    [syncLiveTxToneForMode]
  );

  const handleTuneToFrequency = useCallback(
    (hz: number, nextMode?: RadioMode) => {
      const matchedBand = findBandForFrequency(hz);
      const clampedHz = clampFrequencyToBand(hz, matchedBand.id);
      if (matchedBand.id !== activeBandRef.current) {
        setAtuMatchFactor(0);
      }
      activeBandRef.current = matchedBand.id;
      effectiveRxFreqHzRef.current = clampedHz + ritHz + clarifierHz + rttyFineRxOffsetHz;
      setActiveBand(matchedBand.id);
      setActiveFrequency(clampedHz, matchedBand.id);
      if (nextMode) {
        modeRef.current = nextMode;
        handleSelectMode(nextMode);
      }
      setChecklist((c) => ({ ...c, tunedBand: true }));
    },
    [setActiveFrequency, handleSelectMode, ritHz, clarifierHz, rttyFineRxOffsetHz]
  );

  const handleSelectVfo = useCallback(
    (targetVfo: 'A' | 'B') => {
      const res = resolveVfoSwitchState({
        targetVfo,
        vfoAFreqHz,
        vfoBFreqHz,
        activeBand,
        mode,
      });
      setActiveVfo(res.activeVfo);
      if (res.resetAtu) {
        setAtuMatchFactor(0);
      }
      setActiveBand(res.nextBand);
      if (res.nextMode !== mode) {
        setMode(res.nextMode);
      }
    },
    [vfoAFreqHz, vfoBFreqHz, activeBand, mode]
  );

  const handleSwapVfo = useCallback(() => {
    const res = resolveVfoSwapState({
      activeVfo,
      vfoAFreqHz,
      vfoBFreqHz,
      activeBand,
      mode,
    });
    setVfoAFreqHz(res.nextVfoAFreqHz);
    setVfoBFreqHz(res.nextVfoBFreqHz);
    if (res.resetAtu) {
      setAtuMatchFactor(0);
    }
    setActiveBand(res.nextBand);
    if (res.nextMode !== mode) {
      setMode(res.nextMode);
    }
  }, [vfoAFreqHz, vfoBFreqHz, activeVfo, activeBand, mode]);

  const handleSetRotorTarget = useCallback(
    (deg: number, immediate = false) => {
      if (!getAntennaSpec(antennaIdRef.current).isRotatable) return;
      const wrapped = ((Math.round(deg) % 360) + 360) % 360;
      setRotorTargetDeg(wrapped);
      if (immediate) {
        rotorHeadingDegRef.current = wrapped;
        setRotorHeadingDeg(wrapped);
      }
      setChecklist((c) => ({ ...c, rotatedAntenna: true }));
    },
    []
  );

  const handleTuneArrlBeacon = useCallback(
    (targetBand: VoiceBroadcastBand = '20m') => {
      const targetBeacon =
        targetBand === '80m'
          ? ARRL_NEWS_BEACON_80M
          : targetBand === '40m'
          ? HAM_QSO_40M_BEACON
          : ARRL_NEWS_BEACON;
      const evalEntry =
        arrlNewsBeaconEvals.find((item) => item.station.id === targetBeacon.id) ??
        arrlNewsBeaconEvals[0];

      const alreadyOnChannel =
        activeBand === targetBeacon.band &&
        Math.abs(effectiveRxFreqHz - targetBeacon.frequencyHz) <= 1500 &&
        mode === targetBeacon.mode;

      handleTuneToFrequency(targetBeacon.frequencyHz, targetBeacon.mode);
      if (evalEntry) {
        handleSetRotorTarget(evalEntry.evalResult.bearingToTxDeg, true);
      }
      stopRoamingHtmlAudio();
      if (afGainPctRef.current < 35) {
        afGainPctRef.current = 68;
        setAfGainPct(68);
        audioEngineRef.current?.setAfGainPct(68);
      }
      if (isPoweredOn) {
        unlockRadioSpeakerFromGesture();
      } else if (!audioEnabledRef.current) {
        audioEnabledRef.current = true;
        setAudioEnabled(true);
      }
      if (alreadyOnChannel) {
        if (targetBand === '40m') {
          const total = Math.max(1, ham40mTotalTopicsRef.current);
          ham40mTopicIndexRef.current = (ham40mTopicIndexRef.current + 1) % total;
        }
        setArrlReplayTick((t) => t + 1);
      }
    },
    [
      arrlNewsBeaconEvals,
      activeBand,
      effectiveRxFreqHz,
      mode,
      handleTuneToFrequency,
      handleSetRotorTarget,
      isPoweredOn,
      stopRoamingHtmlAudio,
      unlockRadioSpeakerFromGesture,
    ]
  );

  // Fetch initial Roaming AI state on mount (scoped to user's QTH & antenna for live DR2W band selection)
  // and pre-warm browser natural speech voices
  useEffect(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.getVoices();
      } catch {
        // Non-fatal
      }
    }
    const initQth = qthRef.current;
    const params = new URLSearchParams({
      lat: String(initQth.lat),
      lon: String(initQth.lon),
      grid: initQth.grid,
      antennaId: antennaIdRef.current,
      powerW: String(Math.round(deliveredPowerWRef.current)),
      band: activeBandRef.current,
    });
    fetch(`/api/roaming-ai/state?${params.toString()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { state?: RoamingAiState; roamingStations?: RoamingAiState[] } | null) => {
        if (data?.state) {
          roamingAiRef.current = data.state;
          setRoamingAi(data.state);
        }
        if (Array.isArray(data?.roamingStations)) {
          roamingAiRosterRef.current = data.roamingStations;
          setRoamingAiRoster(data.roamingStations);
        }
      })
      .catch(() => {});
    return () => {
      stopNaturalVoiceSpeech();
    };
  }, []);

  const clearLocalRoamingAiTx = useCallback(() => {
    setRoamingAi((prev) =>
      prev && prev.station.isTransmitting
        ? { ...prev, station: { ...prev.station, isTransmitting: false } }
        : prev
    );
  }, []);

  const playRoamingAiAudioOverAir = useCallback(
    async (
      audioBase64: string,
      cwReplyText?: string,
      meta?: {
        qsoStage?: RoamingAiState['qsoStage'];
        state?: RoamingAiState;
        replyText?: string;
        modeOverride?: RadioMode;
        audioSource?: 'neural' | 'gemini' | 'backup' | 'fallback';
        audioMimeType?: string;
      }
    ) => {
      if (!isPoweredOnRef.current) return;
      if (!audioEnabledRef.current) {
        audioEnabledRef.current = true;
        setAudioEnabled(true);
      }
      if (afGainPctRef.current < 35) {
        afGainPctRef.current = 68;
        setAfGainPct(68);
        audioEngineRef.current?.setAfGainPct(68);
      }
      if (!isTransmittingRef.current) {
        audioEngineRef.current?.setAudioEnabled(true);
        audioEngineRef.current?.setTransmitting(false);
      }
      await audioEngineRef.current?.unlockFromUserGesture();

      const currentRoaming = meta?.state ?? roamingAiRef.current;
      const activeMode = meta?.modeOverride ?? modeRef.current;
      const link = currentRoaming
        ? evaluateRoamingAiLink({
            station: currentRoaming.station,
            userQth: qth,
            rxBand: currentRoaming.station.band,
            rxFrequencyHz: currentRoaming.station.frequencyHz,
            rxMode: activeMode,
            rxFilterWidthKhz: filterWidthKhz,
            userAntennaId: antennaIdRef.current,
            userRotorHeadingDeg: rotorHeadingDegRef.current,
            userRfGainPct: rfGainPctRef.current,
            userPowerW: deliveredPowerWRef.current,
            userSwr:
              currentRoaming.station.band === currentSwrBandRef.current ? currentSwrRef.current : undefined,
            atuMatchFactor: currentRoaming.station.band === currentSwrBandRef.current ? atuMatchFactor : 0,
            conditions: propagationRef.current,
            sMeterDbPerStep,
          })
        : null;

      // Strictly bind Roaming AI RX audibility to user's antenna heading & live propagation
      const initialVoiceGain = computeRoamingVoiceOutputGain(link, true);
      if (!link || !link.canUserHearAi || initialVoiceGain <= 0) {
        stopNaturalVoiceSpeech();
        stopRoamingHtmlAudio();
        if (voiceBulletinOwnerRef.current === 'roaming-ai') {
          audioEngineRef.current?.stopRxVoiceBulletin();
          voiceBulletinOwnerRef.current = null;
        }
        speakingRoamingKeyRef.current = null;
        setRoamingAiSpeaking(false);
        clearLocalRoamingAiTx();
        if (link?.noCopyReason) {
          setRoamingAiError(link.noCopyReason);
        }
        return;
      }

      const evalEntry = { evalResult: link.rxEval };
      const rxAudioGain = link.rxAudioGain;
      const snrFactor = Math.max(0.08, Math.min(1.0, rxAudioGain));
      const roamingStationKey = currentRoaming
        ? `${currentRoaming.station.callsign}:${currentRoaming.station.band}:${currentRoaming.station.frequencyHz}`
        : null;

      if (activeMode === 'CW' && cwReplyText) {
        speakingRoamingKeyRef.current = roamingStationKey;
        setRoamingAiSpeaking(true);
        audioEngineRef.current?.playMorseSequence(cwReplyText, cwWpm, 720, 0.28 * snrFactor, false);
        setCwFeed((prev) => [
          {
            id: `cw-ai-${Date.now()}`,
            timestampUtc: nowUtcStamp(),
            direction: 'RX',
            mode: 'CW',
            callsign: currentRoaming?.station.callsign ?? 'DX-AI',
            frequencyHz: currentRoaming?.station.frequencyHz ?? effectiveRxFreqHzRef.current,
            snrDb: evalEntry ? Math.round(evalEntry.evalResult.snrDb) : 14,
            text: cwReplyText,
          },
          ...prev.slice(0, 49),
        ]);
        const cwDur = Math.max(900, Math.min(12_000, morseDurationMs(cwReplyText, cwWpm)));
        window.setTimeout(() => {
          speakingRoamingKeyRef.current = null;
          setRoamingAiSpeaking(false);
          clearLocalRoamingAiTx();
        }, cwDur);
        return;
      }

      if (activeMode === 'RTTY') {
        const isJtty = teleprinterVariantRef.current === 'JTTY';
        const teleText = (cwReplyText || meta?.replyText || 'RYRY DE DX-AI K')
          .toUpperCase()
          .replace(/[^A-Z0-9 /?.-]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 88);
        speakingRoamingKeyRef.current = roamingStationKey;
        setRoamingAiSpeaking(true);
        if (isJtty) {
          const cfg = jttyConfigRef.current;
          audioEngineRef.current?.playJttySequence(teleText, 0.24 * snrFactor, false, cfg);
          setJttyFeed((prev) => [
            {
              id: `jtty-ai-${Date.now()}`,
              timestampUtc: nowUtcStamp(),
              direction: 'RX',
              mode: 'JTTY',
              callsign: currentRoaming?.station.callsign ?? 'DX-AI',
              frequencyHz: currentRoaming?.station.frequencyHz ?? effectiveRxFreqHzRef.current,
              snrDb: evalEntry ? Math.round(evalEntry.evalResult.snrDb) : 12,
              text: teleText,
            },
            ...prev.slice(0, 49),
          ]);
          const dur = Math.max(900, Math.min(8000, jttyDurationMs(teleText, cfg)));
          window.setTimeout(() => {
            speakingRoamingKeyRef.current = null;
            setRoamingAiSpeaking(false);
            clearLocalRoamingAiTx();
          }, dur);
        } else {
          const cfg = rttyConfigRef.current;
          audioEngineRef.current?.playRttySequence(teleText, 0.24 * snrFactor, false, cfg);
          setRttyFeed((prev) => [
            {
              id: `rtty-ai-${Date.now()}`,
              timestampUtc: nowUtcStamp(),
              direction: 'RX',
              mode: 'RTTY',
              callsign: currentRoaming?.station.callsign ?? 'DX-AI',
              frequencyHz: currentRoaming?.station.frequencyHz ?? effectiveRxFreqHzRef.current,
              snrDb: evalEntry ? Math.round(evalEntry.evalResult.snrDb) : 12,
              text: teleText,
            },
            ...prev.slice(0, 49),
          ]);
          const dur = Math.max(900, Math.min(8000, rttyDurationMs(teleText, cfg)));
          window.setTimeout(() => {
            speakingRoamingKeyRef.current = null;
            setRoamingAiSpeaking(false);
            clearLocalRoamingAiTx();
          }, dur);
        }
        return;
      }

      if (activeMode === 'FT8') {
        const aiCall = currentRoaming?.station.callsign ?? 'EA5MCR';
        const aiGrid = (currentRoaming?.station.qth.grid ?? 'JN58').slice(0, 4).toUpperCase();
        const snrInt = evalEntry ? Math.max(-22, Math.min(18, Math.round(evalEntry.evalResult.snrDb - 14))) : -4;
        const snrTag = `${snrInt >= 0 ? '+' : '-'}${String(Math.abs(snrInt)).padStart(2, '0')}`;
        const stage = meta?.qsoStage ?? currentRoaming?.qsoStage ?? 'signal_report';
        const ft8Msg =
          stage === 'complete' || stage === 'sign_off'
            ? `${callsign} ${aiCall} RR73`
            : stage === 'ragchew'
            ? `${callsign} ${aiCall} R${snrTag}`
            : `${callsign} ${aiCall} ${aiGrid}`;
        const audioFreqHz = Math.max(600, Math.min(2400, (ft8AudioFreqRef.current || 1500) + 120));
        const rxLine: Ft8DecodedLine = {
          id: `ft8-ai-${Date.now()}`,
          utcTime: nowUtcTimeShort(),
          snrDb: snrInt,
          dtSec: 0.1,
          audioFreqHz,
          rfFreqHz: currentRoaming?.station.frequencyHz ?? effectiveRxFreqHzRef.current,
          band: activeBandRef.current,
          callsign: aiCall,
          message: ft8Msg,
          isCq: false,
          direction: 'RX',
        };
        setFt8Log((prev) => [rxLine, ...prev.slice(0, 59)]);
        speakingRoamingKeyRef.current = roamingStationKey;
        setRoamingAiSpeaking(true);
        const tones = encodeFt8Tones(ft8Msg);
        audioEngineRef.current?.playFt8Sequence(tones, audioFreqHz, 0.22 * snrFactor, false, false, () => {
          speakingRoamingKeyRef.current = null;
          setRoamingAiSpeaking(false);
          clearLocalRoamingAiTx();
        });
        window.setTimeout(() => {
          speakingRoamingKeyRef.current = null;
          setRoamingAiSpeaking(false);
          clearLocalRoamingAiTx();
        }, FT8_TX_DURATION_MS + 300);
        return;
      }

      const onDone = () => {
        roamingAudioGraceUntilMsRef.current = 0;
        if (voiceBulletinOwnerRef.current === 'roaming-ai') {
          voiceBulletinOwnerRef.current = null;
        }
        speakingRoamingKeyRef.current = null;
        setRoamingAiSpeaking(false);
        clearLocalRoamingAiTx();
      };

      // Always silence any active CW/RTTY/FT8/SSTV oscillator tones before playing roaming AI speech
      audioEngineRef.current?.stopMorseSequence();

      // Always play server-rendered WAV voices (neural, gemini, or backup) directly through
      // the transceiver RX Web Audio / HTML5 fallback chain. Only fall back to browser speechSynthesis
      // when NO server audio buffer exists so iframe SpeechSynthesis never mutes audible server WAVs.
      const hasServerAudio = Boolean(audioBase64) && meta?.audioSource !== 'fallback';
      if (!hasServerAudio) {
        if (meta?.replyText && currentRoaming && !isTransmittingRef.current) {
          audioEngineRef.current?.stopRxVoiceBulletin();
          voiceBulletinOwnerRef.current = 'roaming-ai';
          speakingRoamingKeyRef.current = roamingStationKey;
          setRoamingAiSpeaking(true);
          const spokeNaturally = speakWithVerifiedNaturalVoice({
            text: meta.replyText,
            gender: currentRoaming.operatorGender,
            accentLang: currentRoaming.accentLang,
            operatorId: currentRoaming.operatorId,
            volume: Math.max(0.45, Math.min(1, 0.35 + rxAudioGain * 0.7)),
            onEnded: onDone,
          });
          if (spokeNaturally) {
            return;
          }
          speakingRoamingKeyRef.current = null;
          setRoamingAiSpeaking(false);
          if (voiceBulletinOwnerRef.current === 'roaming-ai') {
            voiceBulletinOwnerRef.current = null;
          }
        }
        setRoamingAiError('Operator voice audio unavailable — check browser audio permissions or press Hear CQ.');
        return;
      }

      if (!isTransmittingRef.current) {
        audioEngineRef.current?.setAfGainPct(Math.max(45, afGainPctRef.current));
        audioEngineRef.current?.setAudioEnabled(true);
        audioEngineRef.current?.setTransmitting(false);
      }
      stopNaturalVoiceSpeech();
      stopArrlHtmlAudio();
      stopRoamingHtmlAudio();
      const buf = decodeBase64ToArrayBufferGlobal(audioBase64);
      speakingRoamingKeyRef.current = roamingStationKey;
      setRoamingAiSpeaking(true);
      voiceBulletinOwnerRef.current = 'roaming-ai';
      // Realistic HF receiver audio scaling driven directly by antenna pattern & live propagation (no 20s lock so live rotor turns respond immediately)
      const targetGain = initialVoiceGain;
      // Zero detune for Roaming AI speech so male & female vocal registers remain 100% authentic
      const targetOffset = 0;
      let started = await audioEngineRef.current?.playRxVoiceBulletin(
        buf,
        targetGain,
        targetOffset,
        onDone
      );
      if (!started) {
        await new Promise((r) => window.setTimeout(r, 80));
        await audioEngineRef.current?.unlockFromUserGesture();
        if (!isTransmittingRef.current) {
          audioEngineRef.current?.setAfGainPct(Math.max(45, afGainPctRef.current));
          audioEngineRef.current?.setAudioEnabled(true);
          audioEngineRef.current?.setTransmitting(false);
        }
        voiceBulletinOwnerRef.current = 'roaming-ai';
        started = await audioEngineRef.current?.playRxVoiceBulletin(
          buf,
          targetGain,
          targetOffset,
          onDone
        );
      }
      // Bulletproof HTML5 Audio fallback (tries primed shared element, then fresh Audio instance)
      if (!started && typeof window !== 'undefined' && typeof Audio !== 'undefined') {
        sharedVoicePrimeTokenRef.current += 1;
        const tryHtmlPlay = async (htmlAudio: HTMLAudioElement): Promise<boolean> => {
          const blob = new Blob([buf.slice(0)], { type: meta?.audioMimeType || 'audio/wav' });
          const url = URL.createObjectURL(blob);
          htmlAudio.muted = false;
          htmlAudio.src = url;
          htmlAudio.volume = Math.max(
            0.8,
            Math.min(1, (Math.max(45, afGainPctRef.current) / 100) * Math.min(1, targetGain * 0.95))
          );
          roamingHtmlAudioRef.current = { audio: htmlAudio, url };
          htmlAudio.onended = () => {
            stopRoamingHtmlAudio();
            onDone();
          };
          htmlAudio.onerror = () => {
            stopRoamingHtmlAudio();
            onDone();
          };
          htmlAudio.load();
          await htmlAudio.play();
          sharedVoiceHtmlAudioPrimedRef.current = true;
          return true;
        };
        const sharedEl = ensureSharedVoiceHtmlAudio();
        if (sharedEl) {
          try {
            started = await tryHtmlPlay(sharedEl);
          } catch {
            stopRoamingHtmlAudio();
          }
        }
        if (!started) {
          try {
            started = await tryHtmlPlay(new Audio());
          } catch {
            stopRoamingHtmlAudio();
          }
        }
      }
      // Final last-resort browser neural voice fallback so laptop speaker still speaks if Web Audio + HTML5 Audio are blocked
      if (!started && meta?.replyText && currentRoaming && !isTransmittingRef.current) {
        const spokeNatural = speakWithVerifiedNaturalVoice({
          text: meta.replyText,
          gender: currentRoaming.operatorGender,
          accentLang: currentRoaming.accentLang,
          operatorId: currentRoaming.operatorId,
          volume: Math.max(0.65, Math.min(1, (Math.max(40, afGainPctRef.current) / 100) * 0.95)),
          onEnded: onDone,
        });
        if (spokeNatural) {
          started = true;
        }
      }
      if (!started) {
        if (voiceBulletinOwnerRef.current === 'roaming-ai') {
          voiceBulletinOwnerRef.current = null;
        }
        speakingRoamingKeyRef.current = null;
        setRoamingAiSpeaking(false);
        clearLocalRoamingAiTx();
        pendingRoamingAudioRef.current = { audioBase64, cwReplyText, meta };
        setRoamingAiError('Browser paused speaker audio — click anywhere or press Hear CQ to hear the operator.');
      } else {
        pendingRoamingAudioRef.current = null;
      }
    },
    [
      cwWpm,
      callsign,
      qth,
      filterWidthKhz,
      atuMatchFactor,
      sMeterDbPerStep,
      ensureSharedVoiceHtmlAudio,
      stopRoamingHtmlAudio,
      stopArrlHtmlAudio,
      clearLocalRoamingAiTx,
    ]
  );
  playRoamingAiAudioOverAirRef.current = playRoamingAiAudioOverAir;

  // Dynamically fade live Roaming AI audio in real time as the user rotates their antenna or propagation changes
  useEffect(() => {
    if (!roamingAiSpeaking || voiceBulletinOwnerRef.current !== 'roaming-ai') return;
    // Ignore transient React commit frames right after programmatic operator tune/summon/roam
    if (Date.now() < roamingAudioGraceUntilMsRef.current) return;
    // Ignore stale pre-update roamingAiLink belonging to a previous operator/band right after summon or roam
    const currentKey = roamingAi
      ? `${roamingAi.station.callsign}:${roamingAi.station.band}:${roamingAi.station.frequencyHz}`
      : null;
    if (speakingRoamingKeyRef.current && currentKey !== speakingRoamingKeyRef.current) {
      return;
    }

    // Determine target gain strictly from live antenna heading, tuned frequency, and propagation conditions:
    // turning the antenna away into a null, closing propagation, or tuning off-frequency fades voice cleanly to 0
    // while keeping HF band white noise alive, and turning back onto the bearing brings the voice right back up.
    const passbandToleranceHz = Math.max(2800, (filterWidthKhz * 1000) / 2 + 800);
    const onRoamingChannel = Boolean(
      roamingAi &&
        roamingAi.station.band === activeBand &&
        Math.abs(roamingAi.station.frequencyHz - effectiveRxFreqHz) <= passbandToleranceHz
    );
    const agcGain = computeRoamingVoiceOutputGain(roamingAiLink, onRoamingChannel);
    const isLinkAudible = agcGain > 0;

    audioEngineRef.current?.setRxVoiceBulletinParams(agcGain, 0);
    if (roamingHtmlAudioRef.current) {
      roamingHtmlAudioRef.current.audio.volume = isLinkAudible
        ? Math.max(0.08, Math.min(1, (Math.max(45, afGainPct) / 100) * Math.min(1, agcGain * 0.95)))
        : 0;
    }

    if (!isLinkAudible && onRoamingChannel && roamingAiLink?.noCopyReason) {
      setRoamingAiError(roamingAiLink.noCopyReason);
    }
  }, [
    roamingAiSpeaking,
    roamingAi,
    roamingAiLink,
    activeBand,
    effectiveRxFreqHz,
    filterWidthKhz,
    afGainPct,
    stopRoamingHtmlAudio,
  ]);

  // Stop fallback HTML5 roaming audio if rig powers off, transmits, or mutes, and clean up on unmount
  useEffect(() => {
    if (isTransmitting || !isPoweredOn || !audioEnabled) {
      stopRoamingHtmlAudio();
      if (voiceBulletinOwnerRef.current === 'roaming-ai') {
        audioEngineRef.current?.stopRxVoiceBulletin();
        voiceBulletinOwnerRef.current = null;
        setRoamingAiSpeaking(false);
      }
    }
  }, [isTransmitting, isPoweredOn, audioEnabled, stopRoamingHtmlAudio]);

  useEffect(() => () => stopRoamingHtmlAudio(), [stopRoamingHtmlAudio]);

  // Clear stale no-copy warning automatically once the user turns their beam onto the station and propagation is open
  useEffect(() => {
    if (roamingAiLink?.twoWayOpen && roamingAiError) {
      setRoamingAiError(null);
    }
  }, [roamingAiLink?.twoWayOpen, roamingAiError]);

  const submitRoamingAiTurn = useCallback(
    async (params: {
      userMessage?: string;
      userAudioBase64?: string;
      userAudioMimeType?: string;
      resetSession?: boolean;
      autoSummonToFreq?: boolean;
      bandOverride?: BandId;
      frequencyHzOverride?: number;
      modeOverride?: RadioMode;
      swrOverride?: number;
    }) => {
      if (!isPoweredOnRef.current) return;
      unlockRadioSpeakerFromGesture();
      roamingAiBusyRef.current = true;
      setRoamingAiBusy(true);
      setRoamingAiError(null);
      try {
        const currentRoaming = roamingAiRef.current;
        const evalEntry = currentRoaming
          ? evaluatedStationsRef.current.find((s) => s.station.id === currentRoaming.station.id) ?? null
          : null;
        const activeAntennaId = antennaIdRef.current;
        const activeAntennaSpec = getAntennaSpec(activeAntennaId);
        const effectiveBand = params.bandOverride ?? activeBandRef.current;
        const effectiveFrequencyHz = params.frequencyHzOverride ?? effectiveRxFreqHzRef.current;
        const effectiveMode = params.modeOverride ?? modeRef.current;
        const effectiveSwr = params.swrOverride ?? currentSwrRef.current;

        const activeProp = propagationRef.current;
        const propPayload: ClientPropagationOverride = {
          sfi: activeProp.sfi,
          ssn: activeProp.ssn,
          kIndex: activeProp.kIndex,
          aIndex: activeProp.aIndex,
          utcHour: activeProp.utcHour,
          auroraActive: activeProp.auroraActive,
          sporadicE: activeProp.sporadicE,
          greylineBoost: activeProp.greylineBoost,
          presetName: activeProp.presetName,
          sourceLabel: activeProp.sourceLabel,
          useLiveDr2w: Boolean(activeProp.dr2wDataset),
        };
        const resp = await fetch('/api/roaming-ai/qso-turn', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userCallsign: callsign,
            userQth: qth,
            userMessage: params.userMessage,
            userAudioBase64: params.userAudioBase64,
            userAudioMimeType: params.userAudioMimeType,
            band: effectiveBand,
            frequencyHz: effectiveFrequencyHz,
            mode: effectiveMode,
            userPowerW: deliveredPowerWRef.current,
            userAntennaId: activeAntennaId,
            userRotorHeadingDeg: rotorHeadingDegRef.current,
            userSwr: effectiveSwr,
            atuMatchFactor: effectiveBand === currentSwrBandRef.current ? atuMatchFactor : 0,
            userAntennaName: activeAntennaSpec.name,
            snrDb: evalEntry?.evalResult.snrDb,
            propagation: propPayload,
            resetSession: params.resetSession,
            autoSummonToFreq: params.autoSummonToFreq,
          }),
        });
        const data = (await resp.json().catch(() => ({}))) as Partial<RoamingAiQsoTurnResponse> & {
          error?: string;
        };
        if (!resp.ok) {
          throw new Error(data.error || `Roaming AI QSO error (${resp.status})`);
        }
        if (data.state) {
          roamingAiRef.current = data.state;
          setRoamingAi(data.state);
        }
        if (Array.isArray(data.history) && data.history.length > 0) {
          setRoamingAiHistory(data.history);
        } else if (params.userMessage) {
          setRoamingAiHistory((prev) => [
            ...prev,
            {
              id: `tx-${Date.now()}`,
              role: 'user',
              callsign,
              text: params.userMessage!,
              stage: 'calling_cq',
              timestampUtc: nowUtcStamp(),
            },
          ]);
        }
        if (data.noCopy) {
          setRoamingAiError(
            data.noCopyReason ||
              'No copy — check your antenna beam heading and live HF propagation on this band.'
          );
          return;
        }
        if (!data.replyText) {
          throw new Error(data.error || 'No reply received from roaming AI operator.');
        }
        if (data.rstGivenToUser) setRoamingAiLastRst(data.rstGivenToUser);
        if (data.operatorNotes) setRoamingAiLastNotes(data.operatorNotes);
        setRoamingAiReadyToLog(Boolean(data.readyToLog));

        if (
          data.audioBase64 ||
          data.replyText ||
          data.cwReplyText ||
          effectiveMode === 'FT8' ||
          effectiveMode === 'RTTY'
        ) {
          void playRoamingAiAudioOverAir(data.audioBase64 ?? '', data.cwReplyText, {
            qsoStage: data.qsoStage,
            state: data.state,
            replyText: data.replyText,
            modeOverride: effectiveMode,
            audioSource: data.audioSource,
            audioMimeType: data.audioMimeType,
          });
        }
      } catch (err) {
        setRoamingAiError(err instanceof Error ? err.message : 'Unable to reach roaming AI operator.');
      } finally {
        roamingAiBusyRef.current = false;
        setRoamingAiBusy(false);
      }
    },
    [callsign, qth, atuMatchFactor, playRoamingAiAudioOverAir, unlockRadioSpeakerFromGesture]
  );
  submitRoamingAiTurnRef.current = submitRoamingAiTurn;

  const handleHearRoamingAiCq = useCallback(
    async (modeOverride?: RadioMode, stateOverride?: RoamingAiState) => {
      if (!isPoweredOnRef.current) return;
      if (roamingAiCqInFlightRef.current) return;
      unlockRadioSpeakerFromGesture();

      // Strictly check current user antenna aim & propagation before playing CQ audio
      const cur = stateOverride ?? roamingAiRef.current;
      if (cur) {
        const wasOffFreq =
          cur.station.band !== activeBandRef.current ||
          Math.abs(cur.station.frequencyHz - effectiveRxFreqHzRef.current) > 3000;
        if (wasOffFreq) {
          roamingAudioGraceUntilMsRef.current = Date.now() + 250;
          handleTuneToFrequency(cur.station.frequencyHz, modeOverride ?? cur.station.mode);
        }
        const preCheck = evaluateRoamingAiLink({
          station: cur.station,
          userQth: qth,
          rxBand: cur.station.band,
          rxFrequencyHz: cur.station.frequencyHz,
          rxMode: modeOverride ?? cur.station.mode,
          rxFilterWidthKhz: filterWidthKhz,
          userAntennaId: antennaIdRef.current,
          userRotorHeadingDeg: rotorHeadingDegRef.current,
          userRfGainPct: rfGainPctRef.current,
          userPowerW: deliveredPowerWRef.current,
          userSwr: cur.station.band === currentSwrBandRef.current ? currentSwrRef.current : undefined,
          atuMatchFactor: cur.station.band === currentSwrBandRef.current ? atuMatchFactor : 0,
          conditions: propagationRef.current,
          sMeterDbPerStep,
        });
        if (!preCheck.canUserHearAi) {
          setRoamingAiError(
            preCheck.noCopyReason ||
              `Cannot hear ${cur.station.callsign} — check your antenna heading (${Math.round(
                preCheck.bearingToAiDeg
              )}°) and band propagation.`
          );
          return;
        }
        // Mark auto-CQ timestamp BEFORE fetch so the auto-CQ effect cannot collide during the network roundtrip
        lastRoamingAutoCqRef.current = {
          key: `${cur.operatorId}:${cur.station.band}:${cur.station.frequencyHz}`,
          atMs: Date.now(),
        };
      }

      roamingAiCqInFlightRef.current = true;
      roamingAiBusyRef.current = true;
      setRoamingAiBusy(true);
      setRoamingAiError(null);
      try {
        const activeProp = propagationRef.current;
        const cqParams = new URLSearchParams({
          lat: String(qth.lat),
          lon: String(qth.lon),
          grid: qth.grid,
          antennaId: antennaIdRef.current,
          headingDeg: String(Math.round(rotorHeadingDegRef.current)),
          powerW: String(Math.round(deliveredPowerWRef.current)),
          swr: String(Number(currentSwrRef.current.toFixed(2))),
          atuMatchFactor: String(Number(atuMatchFactor.toFixed(2))),
          sfi: String(Math.round(activeProp.sfi)),
          kIndex: String(Math.round(activeProp.kIndex)),
          utcHour: String(activeProp.utcHour),
          auroraActive: activeProp.auroraActive ? '1' : '0',
          sporadicE: activeProp.sporadicE ? '1' : '0',
          useLiveDr2w: activeProp.dr2wDataset ? '1' : '0',
        });
        if (cur?.operatorId) {
          cqParams.set('operatorId', cur.operatorId);
        }
        const resp = await fetch(`/api/roaming-ai/cq-audio?${cqParams.toString()}`);
        const data = (await resp.json().catch(() => ({}))) as {
          text?: string;
          cwText?: string;
          audioBase64?: string;
          audioMimeType?: string;
          audioSource?: 'neural' | 'gemini' | 'backup' | 'fallback';
          state?: RoamingAiState;
          noCopy?: boolean;
          noCopyReason?: string;
          error?: string;
        };
        if (!resp.ok) throw new Error(data.error || 'Failed to play CQ call');
        if (data.noCopy) {
          setRoamingAiError(
            data.noCopyReason || 'Cannot copy roaming operator — check antenna heading and band propagation.'
          );
          return;
        }
        if (data.state) {
          roamingAiRef.current = data.state;
          setRoamingAi(data.state);
          lastRoamingAutoCqRef.current = {
            key: `${data.state.operatorId}:${data.state.station.band}:${data.state.station.frequencyHz}`,
            atMs: Date.now(),
          };
        }
        if (data.text && data.state) {
          setRoamingAiHistory((prev) => {
            const last = prev[prev.length - 1];
            if (last && last.role === 'ai' && last.stage === 'calling_cq' && last.text === data.text) {
              return prev;
            }
            return [
              ...prev,
              {
                id: `cq-${Date.now()}`,
                role: 'ai',
                callsign: data.state!.station.callsign,
                text: data.text!,
                cwText: data.cwText,
                stage: 'calling_cq',
                timestampUtc: nowUtcStamp(),
              },
            ];
          });
        }
        await playRoamingAiAudioOverAir(data.audioBase64 ?? '', data.cwText, {
          qsoStage: 'calling_cq',
          state: data.state ?? cur ?? undefined,
          replyText: data.text,
          modeOverride: modeOverride ?? data.state?.station.mode,
          audioSource: data.audioSource,
          audioMimeType: data.audioMimeType,
        });
      } catch (err) {
        setRoamingAiError(err instanceof Error ? err.message : 'Unable to play CQ call.');
      } finally {
        roamingAiCqInFlightRef.current = false;
        roamingAiBusyRef.current = false;
        setRoamingAiBusy(false);
      }
    },
    [
      qth,
      filterWidthKhz,
      atuMatchFactor,
      sMeterDbPerStep,
      handleTuneToFrequency,
      handleSetRotorTarget,
      playRoamingAiAudioOverAir,
      unlockRadioSpeakerFromGesture,
    ]
  );

  // Automatically focus a simultaneous roaming AI operator when the user tunes directly onto their frequency
  useEffect(() => {
    if (!isPoweredOn || isTransmitting || roamingAiBusy || roamingAiSpeaking) return;
    const isUserInActiveQso =
      roamingAi?.status === 'in_qso' ||
      (roamingAiHistory.some((m) => m.role === 'user') &&
        roamingAi?.qsoStage !== 'sign_off' &&
        roamingAi?.qsoStage !== 'complete');
    if (isUserInActiveQso) return;

    const passbandToleranceHz = Math.max(2500, (filterWidthKhz * 1000) / 2 + 800);
    const matchedOther = roamingAiRoster.find(
      (entry) =>
        entry.operatorId !== roamingAi?.operatorId &&
        entry.station.band === activeBand &&
        Math.abs(entry.station.frequencyHz - effectiveRxFreqHz) <= passbandToleranceHz
    );
    if (!matchedOther) return;

    const promoted: RoamingAiState = {
      ...matchedOther,
      station: {
        ...matchedOther.station,
        id: ROAMING_AI_STATION_ID,
      },
    };
    roamingAiRef.current = promoted;
    setRoamingAi(promoted);
    setRoamingAiHistory([]);
    setRoamingAiReadyToLog(false);
    setRoamingAiLastRst('');
    setRoamingAiError(null);
    fetch('/api/roaming-ai/focus', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        operatorId: matchedOther.operatorId,
        userQth: qthRef.current,
        userAntennaId: antennaIdRef.current,
        userPowerW: deliveredPowerWRef.current,
      }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { state?: RoamingAiState; roamingStations?: RoamingAiState[] } | null) => {
        if (Array.isArray(data?.roamingStations)) {
          roamingAiRosterRef.current = data.roamingStations;
          setRoamingAiRoster(data.roamingStations);
        }
        if (data?.state && !roamingAiBusyRef.current) {
          roamingAiRef.current = data.state;
          setRoamingAi(data.state);
        }
      })
      .catch(() => {});
  }, [
    isPoweredOn,
    isTransmitting,
    roamingAi,
    roamingAiRoster,
    roamingAiHistory,
    roamingAiBusy,
    roamingAiSpeaking,
    activeBand,
    effectiveRxFreqHz,
    filterWidthKhz,
  ]);

  // Automatically hear the Roaming AI operator calling CQ when tuned onto their frequency
  // AND live propagation + user's antenna direction actually permit copying them.
  useEffect(() => {
    const isUserInActiveQso =
      roamingAi?.status === 'in_qso' ||
      (roamingAiHistory.some((m) => m.role === 'user') &&
        roamingAi?.qsoStage !== 'sign_off' &&
        roamingAi?.qsoStage !== 'complete');

    if (
      !isPoweredOn ||
      (!audioRunning && !audioGestureUnlocked) ||
      isTransmitting ||
      tunedArrlBand ||
      !roamingAi ||
      !roamingAiLink?.canUserHearAi ||
      roamingAiBusy ||
      roamingAiSpeaking ||
      isUserInActiveQso
    ) {
      return;
    }
    const passbandToleranceHz = Math.max(2500, (filterWidthKhz * 1000) / 2 + 800);
    const onRoamingFreq =
      roamingAi.station.band === activeBand &&
      Math.abs(roamingAi.station.frequencyHz - effectiveRxFreqHz) <= passbandToleranceHz;
    if (!onRoamingFreq) return;

    const cqKey = `${roamingAi.operatorId}:${roamingAi.station.band}:${roamingAi.station.frequencyHz}`;
    const elapsedSinceLast = Date.now() - lastRoamingAutoCqRef.current.atMs;
    const delayMs =
      lastRoamingAutoCqRef.current.key === cqKey && elapsedSinceLast < 26_000
        ? Math.max(1200, 26_000 - elapsedSinceLast)
        : 120;

    const timer = window.setTimeout(() => {
      const inQsoNow =
        roamingAiRef.current?.status === 'in_qso' ||
        (roamingAiHistoryRef.current.some((m) => m.role === 'user') &&
          roamingAiRef.current?.qsoStage !== 'sign_off' &&
          roamingAiRef.current?.qsoStage !== 'complete');

      if (
        !isPoweredOnRef.current ||
        isTransmittingRef.current ||
        tunedArrlBandRef.current ||
        roamingAiBusyRef.current ||
        roamingAiSpeakingRef.current ||
        inQsoNow ||
        !roamingAiLinkRef.current?.canUserHearAi
      ) {
        return;
      }
      const cur = roamingAiRef.current;
      const curToleranceHz = Math.max(2500, (filterWidthKhzRef.current * 1000) / 2 + 800);
      if (
        cur &&
        cur.station.band === activeBandRef.current &&
        Math.abs(cur.station.frequencyHz - effectiveRxFreqHzRef.current) <= curToleranceHz
      ) {
        void handleHearRoamingAiCq(cur.station.mode);
      }
    }, delayMs);

    return () => window.clearTimeout(timer);
  }, [
    isPoweredOn,
    audioRunning,
    audioGestureUnlocked,
    isTransmitting,
    tunedArrlBand,
    roamingAi,
    roamingAiLink?.canUserHearAi,
    activeBand,
    effectiveRxFreqHz,
    filterWidthKhz,
    roamingAiBusy,
    roamingAiSpeaking,
    roamingAiHistory,
    handleHearRoamingAiCq,
  ]);

  const handleStopRoamingAiVoice = useCallback(() => {
    stopNaturalVoiceSpeech();
    stopRoamingHtmlAudio();
    pendingRoamingAudioRef.current = null;
    if (voiceBulletinOwnerRef.current === 'roaming-ai') {
      audioEngineRef.current?.stopRxVoiceBulletin();
      voiceBulletinOwnerRef.current = null;
    }
    speakingRoamingKeyRef.current = null;
    setRoamingAiSpeaking(false);
    clearLocalRoamingAiTx();
  }, [stopRoamingHtmlAudio, clearLocalRoamingAiTx]);

  const handleAimBeamToRoamingAi = useCallback(() => {
    const current = roamingAiRef.current;
    if (!current) return;
    unlockRadioSpeakerFromGesture();
    roamingAudioGraceUntilMsRef.current = Date.now() + 250;
    const bearing = calculateBearingDeg(qth, current.station.qth);
    handleSetRotorTarget(bearing, true);
    setRoamingAiError(null);
    if (isPoweredOnRef.current) {
      if (
        current.station.band !== activeBandRef.current ||
        Math.abs(current.station.frequencyHz - effectiveRxFreqHzRef.current) > 3000
      ) {
        handleTuneToFrequency(current.station.frequencyHz, current.station.mode);
      }
      if (!roamingAiBusyRef.current && !roamingAiSpeakingRef.current && !roamingAiCqInFlightRef.current) {
        void handleHearRoamingAiCq(current.station.mode, current);
      }
    }
  }, [
    qth,
    handleSetRotorTarget,
    handleTuneToFrequency,
    handleHearRoamingAiCq,
    unlockRadioSpeakerFromGesture,
  ]);

  const handleTuneToRoamingAi = useCallback(() => {
    const current = roamingAiRef.current;
    if (!current) return;
    stopArrlHtmlAudio();
    roamingAudioGraceUntilMsRef.current = Date.now() + 250;
    handleTuneToFrequency(current.station.frequencyHz, current.station.mode);
    if (isPoweredOn) {
      unlockRadioSpeakerFromGesture();
      const link = evaluateRoamingAiLink({
        station: current.station,
        userQth: qth,
        rxBand: current.station.band,
        rxFrequencyHz: current.station.frequencyHz,
        rxMode: current.station.mode,
        rxFilterWidthKhz: filterWidthKhz,
        userAntennaId: antennaIdRef.current,
        userRotorHeadingDeg: rotorHeadingDegRef.current,
        userRfGainPct: rfGainPctRef.current,
        userPowerW: deliveredPowerWRef.current,
        conditions: propagationRef.current,
        sMeterDbPerStep,
      });
      if (link.canUserHearAi) {
        setRoamingAiError(null);
        if (!roamingAiBusyRef.current && !roamingAiSpeakingRef.current && !roamingAiCqInFlightRef.current) {
          void handleHearRoamingAiCq(current.station.mode, current);
        }
      } else {
        setRoamingAiError(
          link.noCopyReason ||
            `Tuned to ${current.station.callsign} — rotate your beam toward ${Math.round(
              link.bearingToAiDeg
            )}° or check band propagation.`
        );
      }
    }
  }, [
    handleTuneToFrequency,
    handleSetRotorTarget,
    qth,
    filterWidthKhz,
    sMeterDbPerStep,
    isPoweredOn,
    handleHearRoamingAiCq,
    stopArrlHtmlAudio,
    unlockRadioSpeakerFromGesture,
  ]);

  const handleSummonRoamingAiHere = useCallback(async () => {
    unlockRadioSpeakerFromGesture();
    stopNaturalVoiceSpeech();
    stopArrlHtmlAudio();
    stopRoamingHtmlAudio();
    if (voiceBulletinOwnerRef.current === 'roaming-ai' || voiceBulletinOwnerRef.current === 'arrl') {
      audioEngineRef.current?.stopRxVoiceBulletin();
      voiceBulletinOwnerRef.current = null;
    }
    speakingRoamingKeyRef.current = null;
    setRoamingAiSpeaking(false);
    roamingAiBusyRef.current = true;
    setRoamingAiBusy(true);
    setRoamingAiError(null);
    // Avoid colliding directly on fixed W1AW / 40m QSO broadcast channels when summoning an AI operator
    let summonFreqHz = effectiveRxFreqHzRef.current;
    for (const fixedHz of [
      ARRL_NEWS_BEACON.frequencyHz,
      ARRL_NEWS_BEACON_80M.frequencyHz,
      HAM_QSO_40M_BEACON.frequencyHz,
    ]) {
      if (Math.abs(summonFreqHz - fixedHz) <= 2500) {
        summonFreqHz = fixedHz - 5000;
        break;
      }
    }
    try {
      const requestSummon = async (headingDeg: number) => {
        const activeProp = propagationRef.current;
        const propPayload: ClientPropagationOverride = {
          sfi: activeProp.sfi,
          ssn: activeProp.ssn,
          kIndex: activeProp.kIndex,
          aIndex: activeProp.aIndex,
          utcHour: activeProp.utcHour,
          auroraActive: activeProp.auroraActive,
          sporadicE: activeProp.sporadicE,
          greylineBoost: activeProp.greylineBoost,
          presetName: activeProp.presetName,
          sourceLabel: activeProp.sourceLabel,
          useLiveDr2w: Boolean(activeProp.dr2wDataset),
        };
        const resp = await fetch('/api/roaming-ai/summon', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            band: activeBand,
            frequencyHz: summonFreqHz,
            mode,
            userCallsign: callsign,
            userQth: qth,
            userAntennaId: antennaIdRef.current,
            userRotorHeadingDeg: headingDeg,
            userPowerW: deliveredPowerWRef.current,
            userSwr: currentSwrRef.current,
            atuMatchFactor,
            propagation: propPayload,
          }),
        });
        const json = (await resp.json().catch(() => ({}))) as {
          state?: RoamingAiState;
          roamingStations?: RoamingAiState[];
          reachable?: boolean;
          noCopyReason?: string;
          recommendedBearingDeg?: number;
          error?: string;
        };
        if (!resp.ok || !json.state) {
          throw new Error(json.error || 'Could not call roaming AI here');
        }
        return { ...json, state: json.state };
      };

      const data = await requestSummon(rotorHeadingDegRef.current);
      if (data.reachable === false) {
        setRoamingAiError(
          data.noCopyReason ||
            'No roaming AI operator copied your call at this antenna heading and band propagation.'
        );
        return;
      }
      roamingAiRef.current = data.state;
      setRoamingAi(data.state);
      if (Array.isArray(data.roamingStations)) {
        roamingAiRosterRef.current = data.roamingStations;
        setRoamingAiRoster(data.roamingStations);
      }
      setRoamingAiHistory([]);
      setRoamingAiReadyToLog(false);
      setRoamingAiLastRst('');
      roamingAudioGraceUntilMsRef.current = Date.now() + 250;
      if (Math.abs(data.state.station.frequencyHz - effectiveRxFreqHzRef.current) > 2500) {
        handleTuneToFrequency(data.state.station.frequencyHz, data.state.station.mode);
      }
      roamingAiBusyRef.current = false;
      setRoamingAiBusy(false);
      if (isPoweredOnRef.current) {
        await handleHearRoamingAiCq(data.state.station.mode, data.state);
      }
      return;
    } catch (err) {
      setRoamingAiError(err instanceof Error ? err.message : 'Failed to call roaming AI.');
    } finally {
      roamingAiBusyRef.current = false;
      setRoamingAiBusy(false);
    }
  }, [
    activeBand,
    mode,
    callsign,
    qth,
    atuMatchFactor,
    handleTuneToFrequency,
    handleSetRotorTarget,
    stopArrlHtmlAudio,
    stopRoamingHtmlAudio,
    unlockRadioSpeakerFromGesture,
    handleHearRoamingAiCq,
  ]);

  const handleRoamToOperatorOrNext = useCallback(
    async (operatorId?: string) => {
      unlockRadioSpeakerFromGesture();
      handleStopRoamingAiVoice();
      roamingAiBusyRef.current = true;
      setRoamingAiBusy(true);
      setRoamingAiError(null);
      try {
        const activeProp = propagationRef.current;
        const propPayload: ClientPropagationOverride = {
          sfi: activeProp.sfi,
          ssn: activeProp.ssn,
          kIndex: activeProp.kIndex,
          aIndex: activeProp.aIndex,
          utcHour: activeProp.utcHour,
          auroraActive: activeProp.auroraActive,
          sporadicE: activeProp.sporadicE,
          greylineBoost: activeProp.greylineBoost,
          presetName: activeProp.presetName,
          sourceLabel: activeProp.sourceLabel,
          useLiveDr2w: Boolean(activeProp.dr2wDataset),
        };
        const resp = await fetch('/api/roaming-ai/roam', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...(operatorId ? { operatorId } : {}),
            userQth: qth,
            userAntennaId: antennaIdRef.current,
            userRotorHeadingDeg: rotorHeadingDegRef.current,
            userPowerW: deliveredPowerWRef.current,
            propagation: propPayload,
          }),
        });
        const data = (await resp.json().catch(() => ({}))) as {
          state?: RoamingAiState;
          roamingStations?: RoamingAiState[];
          error?: string;
        };
        if (!resp.ok || !data.state) {
          throw new Error(data.error || 'Failed to roam to AI operator.');
        }
        roamingAiRef.current = data.state;
        setRoamingAi(data.state);
        if (Array.isArray(data.roamingStations)) {
          roamingAiRosterRef.current = data.roamingStations;
          setRoamingAiRoster(data.roamingStations);
        }
        setRoamingAiHistory([]);
        setRoamingAiReadyToLog(false);
        setRoamingAiLastRst('');
        roamingAudioGraceUntilMsRef.current = Date.now() + 250;
        handleTuneToFrequency(data.state.station.frequencyHz, data.state.station.mode);
        roamingAiBusyRef.current = false;
        setRoamingAiBusy(false);
        // Strictly respect the user's current antenna heading & live propagation — never auto-rotate the beam
        if (isPoweredOnRef.current) {
          const roamLink = evaluateRoamingAiLink({
            station: data.state.station,
            userQth: qth,
            rxBand: data.state.station.band,
            rxFrequencyHz: data.state.station.frequencyHz,
            rxMode: data.state.station.mode,
            rxFilterWidthKhz: filterWidthKhz,
            userAntennaId: antennaIdRef.current,
            userRotorHeadingDeg: rotorHeadingDegRef.current,
            userRfGainPct: rfGainPctRef.current,
            userPowerW: deliveredPowerWRef.current,
            conditions: propagationRef.current,
            sMeterDbPerStep,
          });
          if (roamLink.canUserHearAi) {
            await handleHearRoamingAiCq(data.state.station.mode, data.state);
          } else {
            setRoamingAiError(
              roamLink.noCopyReason ||
                `Tuned to ${data.state.station.callsign} — rotate your antenna toward ${Math.round(
                  roamLink.bearingToAiDeg
                )}° or check band propagation.`
            );
          }
        }
      } catch (err) {
        setRoamingAiError(err instanceof Error ? err.message : 'Unable to reach AI operator.');
      } finally {
        roamingAiBusyRef.current = false;
        setRoamingAiBusy(false);
      }
    },
    [
      qth,
      filterWidthKhz,
      sMeterDbPerStep,
      handleStopRoamingAiVoice,
      handleTuneToFrequency,
      handleHearRoamingAiCq,
      unlockRadioSpeakerFromGesture,
    ]
  );

  const handleRoamAiNextBand = useCallback(async () => {
    await handleRoamToOperatorOrNext();
  }, [handleRoamToOperatorOrNext]);

  const handleSelectRoamingOperator = useCallback(
    async (operatorId: string) => {
      await handleRoamToOperatorOrNext(operatorId);
    },
    [handleRoamToOperatorOrNext]
  );

  const handleResetRoamingAiQso = useCallback(async () => {
    handleStopRoamingAiVoice();
    setRoamingAiHistory([]);
    setRoamingAiReadyToLog(false);
    setRoamingAiLastRst('');
    setRoamingAiLastNotes('');
    setRoamingAiError(null);
    try {
      const resp = await fetch('/api/roaming-ai/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userCallsign: callsign }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        state?: RoamingAiState;
        roamingStations?: RoamingAiState[];
      };
      if (resp.ok && data.state) {
        roamingAiRef.current = data.state;
        setRoamingAi(data.state);
      }
      if (resp.ok && Array.isArray(data.roamingStations)) {
        roamingAiRosterRef.current = data.roamingStations;
        setRoamingAiRoster(data.roamingStations);
      }
    } catch {
      // Non-fatal
    }
  }, [callsign, handleStopRoamingAiVoice]);

  const syncRoamingAiForQth = useCallback((nextQth: QthLocation) => {
    if (roamingAiBusyRef.current || roamingAiHistoryRef.current.length > 0) return;
    const params = new URLSearchParams({
      lat: String(nextQth.lat),
      lon: String(nextQth.lon),
      grid: nextQth.grid,
      antennaId: antennaIdRef.current,
      powerW: String(txPowerWRef.current),
      band: activeBandRef.current,
    });
    fetch(`/api/roaming-ai/state?${params.toString()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { state?: RoamingAiState; roamingStations?: RoamingAiState[] } | null) => {
        if (Array.isArray(data?.roamingStations)) {
          roamingAiRosterRef.current = data.roamingStations;
          setRoamingAiRoster(data.roamingStations);
        }
        if (data?.state && !roamingAiBusyRef.current && roamingAiHistoryRef.current.length === 0) {
          roamingAiRef.current = data.state;
          setRoamingAi(data.state);
        }
      })
      .catch(() => {});
  }, []);

  const handleLocateMe = useCallback(async () => {
    if (locatingGpsRef.current) return;
    locatingGpsRef.current = true;
    setIsLocatingGps(true);
    setGpsStatusMessage('Locating station QTH...');
    try {
      const res = await locateOperatorQth();
      setGpsStatusMessage(res.statusText);
      if (res.ok && res.qth) {
        setQth(res.qth);
        saveStationProfile({
          callsign,
          callsignPermanent,
          qth: res.qth,
          qthExplicit: true,
          txPowerW,
          powerVersion: 2,
          compressionPct,
          sMeterDbPerStep,
        });
        setSettingsGpsHint(null);
        setSettingsSuggestedQth(null);
        syncRoamingAiForQth(res.qth);
        return;
      }
      setSettingsSuggestedQth(res.qth ?? null);
      setSettingsGpsHint(res.statusText);
      setShowSettingsModal(true);
    } finally {
      locatingGpsRef.current = false;
      setIsLocatingGps(false);
    }
  }, [callsign, callsignPermanent, txPowerW, compressionPct, sMeterDbPerStep, syncRoamingAiForQth]);

  const handleRunAtuTune = useCallback(() => {
    if (!isPoweredOnRef.current || isTuningAtu) return;
    if (atuTimerRef.current !== null) {
      window.clearTimeout(atuTimerRef.current);
      atuTimerRef.current = null;
    }
    setIsTuningAtu(true);
    pttMicRef.current = beginAutomatedTx(pttMicRef.current);
    audioEngineRef.current?.setTransmitting(true);
    isTransmittingRef.current = true;
    setIsTransmitting(true);
    audioEngineRef.current?.playTuneTone(850);
    atuTimerRef.current = window.setTimeout(() => {
      atuTimerRef.current = null;
      if (!isPoweredOnRef.current) return;
      setAtuMatchFactor(0.92);
      setIsTuningAtu(false);
      pttMicRef.current = endAutomatedTx(pttMicRef.current);
      if (!pttMicRef.current.isTransmitting) {
        audioEngineRef.current?.setTransmitting(false);
        isTransmittingRef.current = false;
        setIsTransmitting(false);
      }
    }, 850);
  }, [isTuningAtu]);

  const handleSendCwText = useCallback(
    (rawText: string) => {
      if (!isPoweredOnRef.current) return;
      const msg = sanitizeCwText(rawText).trim();
      if (!msg || !hasSendableMorse(msg)) return;

      clearCwTimers();
      clearDigitalTimers();
      setIsSendingRtty(false);
      setIsSendingJtty(false);
      setIsSendingSstv(false);
      setIsSendingFt8(false);
      setSstvTxProgress(0);
      pttMicRef.current = beginAutomatedTx(pttMicRef.current);
      isSendingCwRef.current = true;
      setMode('CW');
      setFilterWidthKhz(0.5);
      setCwDecodedText(`TX: ${msg}`);
      audioEngineRef.current?.ensureContext();
      audioEngineRef.current?.setTransmitting(true);
      isTransmittingRef.current = true;
      setIsTransmitting(true);
      setIsSendingCw(true);
      setCwTxProgress(0.05);
      setChecklist((c) => ({ ...c, transmittedOrCw: true }));

      setCwFeed((prev) => [
        {
          id: `cw-tx-${Date.now()}`,
          timestampUtc: nowUtcStamp(),
          direction: 'TX',
          mode: 'CW',
          callsign,
          frequencyHz: currentFreqHz,
          text: msg,
        },
        ...prev.slice(0, 49),
      ]);

      // Always play audible Morse sidetone on TX scaled by antenna/PA output capability
      const cwSidetoneGain = Number((0.3 * txAntennaAudioRef.current.sidetoneGainScale).toFixed(4));
      audioEngineRef.current?.playMorseSequence(msg, cwWpm, 720, cwSidetoneGain, true);

      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: 'cw:tx',
            wpm: cwWpm,
            text: msg,
          })
        );
      }

      const durationMs = Math.max(450, morseDurationMs(msg, cwWpm));
      const startedAt = Date.now();
      cwProgressTimerRef.current = window.setInterval(() => {
        const pct = Math.min(1, (Date.now() - startedAt) / durationMs);
        setCwTxProgress(pct);
      }, 60);

      cwEndTimerRef.current = window.setTimeout(() => {
        clearCwTimers();
        audioEngineRef.current?.stopMorseSequence();
        pttMicRef.current = endAutomatedTx(pttMicRef.current);
        isSendingCwRef.current = false;
        setIsSendingCw(false);
        setCwTxProgress(0);
        if (!pttMicRef.current.isTransmitting) {
          audioEngineRef.current?.setTransmitting(false);
          isTransmittingRef.current = false;
          setIsTransmitting(false);
        }
        const currentRoaming = roamingAiRef.current;
        const tunedNearRoaming =
          Boolean(currentRoaming) &&
          currentRoaming!.station.band === activeBandRef.current &&
          Math.abs(currentRoaming!.station.frequencyHz - effectiveRxFreqHzRef.current) <= 2000;
        const hasHumanPeerOnCw = remotePeersRef.current.some(
          (peer) =>
            peer.id !== clientIdRef.current &&
            peer.id !== currentRoaming?.station.id &&
            peer.band === activeBandRef.current &&
            Math.abs(peer.frequencyHz - effectiveRxFreqHzRef.current) <= 2000
        );
        if (tunedNearRoaming || activeModuleTabRef.current === 'aiqso' || !hasHumanPeerOnCw) {
          void submitRoamingAiTurnRef.current?.({
            userMessage: msg,
            autoSummonToFreq: !tunedNearRoaming,
          });
        }
      }, durationMs);
    },
    [cwWpm, callsign, currentFreqHz, clearCwTimers, clearDigitalTimers]
  );

  const handleSendCwCq = useCallback(() => {
    const msg = `CQ CQ CQ DE ${callsign} ${callsign} K`;
    setCwTextInput(msg);
    handleSendCwText(msg);
  }, [callsign, handleSendCwText]);

  const handleSendRtty = useCallback(
    (rawText: string) => {
      if (!isPoweredOnRef.current) return;
      const clean = sanitizeRttyText(rawText).trim();
      if (!clean) return;

      clearCwTimers();
      clearDigitalTimers();
      isSendingCwRef.current = false;
      setIsSendingCw(false);
      setCwTxProgress(0);
      setIsSendingJtty(false);
      setIsSendingSstv(false);
      setIsSendingFt8(false);
      setSstvTxProgress(0);
      pttMicRef.current = beginAutomatedTx(pttMicRef.current);
      teleprinterVariantRef.current = 'RTTY';
      setTeleprinterVariant('RTTY');
      setMode('RTTY');
      setFilterWidthKhz(1.0);
      audioEngineRef.current?.ensureContext();
      audioEngineRef.current?.setTransmitting(true);
      isTransmittingRef.current = true;
      setIsTransmitting(true);
      setIsSendingRtty(true);
      setChecklist((c) => ({ ...c, transmittedOrCw: true }));

      setRttyFeed((prev) => [
        {
          id: `rtty-tx-${Date.now()}`,
          timestampUtc: nowUtcStamp(),
          direction: 'TX',
          mode: 'RTTY',
          callsign,
          frequencyHz: currentFreqHz,
          text: clean,
        },
        ...prev.slice(0, 49),
      ]);

      const cfg = rttyConfigRef.current;
      const rttySidetoneGain = Number((0.26 * txAntennaAudioRef.current.sidetoneGainScale).toFixed(4));
      audioEngineRef.current?.playRttySequence(clean, rttySidetoneGain, true, cfg);

      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'rtty:tx', text: clean, rttyConfig: cfg }));
      }

      const dur = Math.max(700, Math.min(8000, rttyDurationMs(clean, cfg)));
      digitalTimerRef.current = window.setTimeout(() => {
        audioEngineRef.current?.stopMorseSequence();
        pttMicRef.current = endAutomatedTx(pttMicRef.current);
        setIsSendingRtty(false);
        if (!pttMicRef.current.isTransmitting) {
          audioEngineRef.current?.setTransmitting(false);
          isTransmittingRef.current = false;
          setIsTransmitting(false);
        }
        const currentRoaming = roamingAiRef.current;
        const tunedNearRoaming =
          Boolean(currentRoaming) &&
          currentRoaming!.station.band === activeBandRef.current &&
          Math.abs(currentRoaming!.station.frequencyHz - effectiveRxFreqHzRef.current) <= 3500;
        const hasHumanPeer = remotePeersRef.current.some(
          (peer) =>
            peer.id !== clientIdRef.current &&
            peer.id !== currentRoaming?.station.id &&
            peer.band === activeBandRef.current &&
            Math.abs(peer.frequencyHz - effectiveRxFreqHzRef.current) <= 3500
        );
        if (tunedNearRoaming || activeModuleTabRef.current === 'aiqso' || !hasHumanPeer) {
          void submitRoamingAiTurnRef.current?.({
            userMessage: clean,
            autoSummonToFreq: !tunedNearRoaming,
          });
        }
      }, dur);
    },
    [callsign, currentFreqHz, clearCwTimers, clearDigitalTimers]
  );

  const handleLoopbackRtty = useCallback(
    (decodedText: string, snrRatio: number) => {
      setRttyFeed((prev) => [
        {
          id: `rtty-loop-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          timestampUtc: nowUtcStamp(),
          direction: 'SYS',
          mode: 'RTTY',
          callsign: 'DSP-LOOP',
          frequencyHz: currentFreqHz,
          text: `${decodedText} [GOERTZEL ${snrRatio}:1]`,
        },
        ...prev.slice(0, 49),
      ]);
    },
    [currentFreqHz]
  );

  const handleSendJtty = useCallback(
    (rawText: string) => {
      if (!isPoweredOnRef.current) return;
      const clean = sanitizeJttyText(rawText).trim();
      if (!clean) return;

      clearCwTimers();
      clearDigitalTimers();
      isSendingCwRef.current = false;
      setIsSendingCw(false);
      setCwTxProgress(0);
      setIsSendingRtty(false);
      setIsSendingSstv(false);
      setIsSendingFt8(false);
      setSstvTxProgress(0);
      pttMicRef.current = beginAutomatedTx(pttMicRef.current);
      teleprinterVariantRef.current = 'JTTY';
      setTeleprinterVariant('JTTY');
      setMode('RTTY');
      setFilterWidthKhz(1.0);
      audioEngineRef.current?.ensureContext();
      audioEngineRef.current?.setTransmitting(true);
      isTransmittingRef.current = true;
      setIsTransmitting(true);
      setIsSendingJtty(true);
      setChecklist((c) => ({ ...c, transmittedOrCw: true }));

      setJttyFeed((prev) => [
        {
          id: `jtty-tx-${Date.now()}`,
          timestampUtc: nowUtcStamp(),
          direction: 'TX',
          mode: 'JTTY',
          callsign,
          frequencyHz: currentFreqHz,
          text: clean,
        },
        ...prev.slice(0, 49),
      ]);

      const cfg = jttyConfigRef.current;
      const jttySidetoneGain = Number((0.26 * txAntennaAudioRef.current.sidetoneGainScale).toFixed(4));
      audioEngineRef.current?.playJttySequence(clean, jttySidetoneGain, true, cfg);

      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'jtty:tx', text: clean, jttyConfig: cfg }));
      }

      const dur = Math.max(700, Math.min(8000, jttyDurationMs(clean, cfg)));
      digitalTimerRef.current = window.setTimeout(() => {
        audioEngineRef.current?.stopMorseSequence();
        pttMicRef.current = endAutomatedTx(pttMicRef.current);
        setIsSendingJtty(false);
        if (!pttMicRef.current.isTransmitting) {
          audioEngineRef.current?.setTransmitting(false);
          isTransmittingRef.current = false;
          setIsTransmitting(false);
        }
        const currentRoaming = roamingAiRef.current;
        const tunedNearRoaming =
          Boolean(currentRoaming) &&
          currentRoaming!.station.band === activeBandRef.current &&
          Math.abs(currentRoaming!.station.frequencyHz - effectiveRxFreqHzRef.current) <= 3500;
        const hasHumanPeer = remotePeersRef.current.some(
          (peer) =>
            peer.id !== clientIdRef.current &&
            peer.id !== currentRoaming?.station.id &&
            peer.band === activeBandRef.current &&
            Math.abs(peer.frequencyHz - effectiveRxFreqHzRef.current) <= 3500
        );
        if (tunedNearRoaming || activeModuleTabRef.current === 'aiqso' || !hasHumanPeer) {
          void submitRoamingAiTurnRef.current?.({
            userMessage: clean,
            autoSummonToFreq: !tunedNearRoaming,
          });
        }
      }, dur);
    },
    [callsign, currentFreqHz, clearCwTimers, clearDigitalTimers]
  );

  const handleLoopbackJtty = useCallback(
    (decodedText: string, snrRatio: number) => {
      setJttyFeed((prev) => [
        {
          id: `jtty-loop-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          timestampUtc: nowUtcStamp(),
          direction: 'SYS',
          mode: 'JTTY',
          callsign: 'DSP-LOOP',
          frequencyHz: currentFreqHz,
          text: `${decodedText} [JIS-6 ${snrRatio}:1]`,
        },
        ...prev.slice(0, 49),
      ]);
    },
    [currentFreqHz]
  );

  const handleSendSstv = useCallback(
    (payload: Omit<SstvFramePayload, 'id' | 'timestampUtc'>) => {
      if (!isPoweredOnRef.current) return;
      clearCwTimers();
      clearDigitalTimers();
      isSendingCwRef.current = false;
      setIsSendingCw(false);
      setCwTxProgress(0);
      setIsSendingRtty(false);
      setIsSendingJtty(false);
      setIsSendingFt8(false);
      pttMicRef.current = beginAutomatedTx(pttMicRef.current);
      setMode('SSTV');
      setFilterWidthKhz(2.4);
      audioEngineRef.current?.ensureContext();
      audioEngineRef.current?.setTransmitting(true);
      isTransmittingRef.current = true;
      setIsTransmitting(true);
      setIsSendingSstv(true);
      setSstvTxProgress(0.05);
      setChecklist((c) => ({ ...c, transmittedOrCw: true }));

      const spec = SSTV_MODE_SPECS[payload.sstvMode] ?? SSTV_MODE_SPECS['Robot 36'];
      const durationMs = spec.txSweepMs;
      const rgb = decodeBase64ToRgb(payload.pixelsBase64, payload.width * payload.height * 3);
      const sstvSidetoneGain = Number((0.24 * txAntennaAudioRef.current.sidetoneGainScale).toFixed(4));
      audioEngineRef.current?.playSstvSequenceFromRgb(
        rgb,
        payload.width,
        payload.height,
        payload.sstvMode,
        durationMs,
        sstvSidetoneGain,
        true
      );

      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: 'sstv:tx',
            sstvMode: payload.sstvMode,
            width: payload.width,
            height: payload.height,
            pixelsBase64: payload.pixelsBase64,
            caption: payload.caption,
          })
        );
      }

      const start = Date.now();
      digitalProgressRef.current = window.setInterval(() => {
        setSstvTxProgress(Math.min(1, (Date.now() - start) / durationMs));
      }, 75);

      digitalTimerRef.current = window.setTimeout(() => {
        clearDigitalTimers();
        audioEngineRef.current?.stopMorseSequence();
        pttMicRef.current = endAutomatedTx(pttMicRef.current);
        setIsSendingSstv(false);
        setSstvTxProgress(0);
        if (!pttMicRef.current.isTransmitting) {
          audioEngineRef.current?.setTransmitting(false);
          isTransmittingRef.current = false;
          setIsTransmitting(false);
        }
      }, durationMs);
    },
    [clearCwTimers, clearDigitalTimers]
  );

  const handleLoopbackSstv = useCallback(
    (
      payload: Omit<SstvFramePayload, 'id' | 'timestampUtc'>,
      stats: { visDetected: boolean; syncLocks: number; sourceLabel: string }
    ) => {
      if (!isPoweredOnRef.current) return;
      const spec = SSTV_MODE_SPECS[payload.sstvMode] ?? SSTV_MODE_SPECS['Robot 36'];
      const frame: SstvFramePayload = {
        id: `sstv-loop-${Date.now()}`,
        timestampUtc: nowUtcStamp(),
        ...payload,
      };
      const rgb = decodeBase64ToRgb(payload.pixelsBase64, payload.width * payload.height * 3);
      audioEngineRef.current?.playSstvSequenceFromRgb(
        rgb,
        payload.width,
        payload.height,
        payload.sstvMode,
        spec.txSweepMs,
        0.16,
        true
      );
      animateRxSstvSweep(frame, stats);
    },
    [animateRxSstvSweep]
  );

  const handleSelectRxGalleryItem = useCallback((frame: SstvFramePayload) => {
    if (sstvRxSweepRef.current !== null) {
      window.clearInterval(sstvRxSweepRef.current);
      sstvRxSweepRef.current = null;
    }
    setSstvRxFrame(frame);
    setSstvRxProgress(1);
    setSstvRxStats({
      visDetected: true,
      syncLocks: frame.height,
      sourceLabel: `Saved · ${frame.callsign}`,
    });
  }, []);

  const handleSendFt8 = useCallback(
    (rawMsg: string, audioFreqHz: number) => {
      if (!isPoweredOnRef.current) return;
      const clean = sanitizeFt8Message(rawMsg);
      if (!clean) return;

      clearCwTimers();
      clearDigitalTimers();
      isSendingCwRef.current = false;
      setIsSendingCw(false);
      setCwTxProgress(0);
      setIsSendingRtty(false);
      setIsSendingJtty(false);
      setIsSendingSstv(false);
      setSstvTxProgress(0);
      pttMicRef.current = beginAutomatedTx(pttMicRef.current);
      setPttHeld(false);
      setPttLatched(false);
      setMode('FT8');
      setFilterWidthKhz(2.4);
      audioEngineRef.current?.ensureContext();
      audioEngineRef.current?.setTransmitting(true);
      isTransmittingRef.current = true;
      setIsTransmitting(true);
      setIsSendingFt8(true);
      setChecklist((c) => ({ ...c, transmittedOrCw: true }));

      const parsed = parseFt8Message(clean);
      const txLine: Ft8DecodedLine = {
        id: `ft8-tx-${Date.now()}`,
        utcTime: nowUtcTimeShort(),
        snrDb: 0,
        dtSec: 0,
        audioFreqHz,
        rfFreqHz: currentFreqHz,
        band: activeBand,
        callsign,
        message: clean,
        isCq: parsed.isCq,
        direction: 'TX',
      };
      setFt8Log((prev) => [txLine, ...prev.slice(0, 59)]);

      const tones = encodeFt8Tones(clean);
      const ft8SidetoneGain = Number((0.26 * txAntennaAudioRef.current.sidetoneGainScale).toFixed(4));
      let completed = false;
      const onFt8Complete = () => {
        if (completed) return;
        completed = true;
        finishFt8Transmission();
        const currentRoaming = roamingAiRef.current;
        const tunedNearRoaming =
          Boolean(currentRoaming) &&
          currentRoaming!.station.band === activeBandRef.current &&
          Math.abs(currentRoaming!.station.frequencyHz - effectiveRxFreqHzRef.current) <= 3500;
        const hasHumanPeer = remotePeersRef.current.some(
          (peer) =>
            peer.id !== clientIdRef.current &&
            peer.id !== currentRoaming?.station.id &&
            peer.band === activeBandRef.current &&
            Math.abs(peer.frequencyHz - effectiveRxFreqHzRef.current) <= 3500
        );
        if (tunedNearRoaming || activeModuleTabRef.current === 'aiqso' || !hasHumanPeer) {
          void submitRoamingAiTurnRef.current?.({
            userMessage: clean,
            autoSummonToFreq: !tunedNearRoaming,
          });
        }
      };
      audioEngineRef.current?.playFt8Sequence(tones, audioFreqHz, ft8SidetoneGain, true, false, onFt8Complete);

      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: 'ft8:tx',
            message: clean,
            audioFreqHz,
            mode: 'FT8',
          })
        );
      }

      ft8AudioFreqRef.current = audioFreqHz;
      digitalTimerRef.current = window.setTimeout(onFt8Complete, FT8_TX_DURATION_MS + 120);
    },
    [activeBand, callsign, currentFreqHz, clearCwTimers, clearDigitalTimers, finishFt8Transmission]
  );

  const handleJoinAndTuneStation = useCallback(
    (station: RemoteStation) => {
      unlockRadioSpeakerFromGesture();
      setServerId(station.serverId);
      setGroupId(station.groupId);
      activeBandRef.current = station.band;
      modeRef.current = station.mode;
      effectiveRxFreqHzRef.current = station.frequencyHz + ritHz + clarifierHz + rttyFineRxOffsetHz;
      setActiveBand(station.band);
      setActiveFrequency(station.frequencyHz, station.band);
      handleSelectMode(station.mode);
      const bearing = calculateBearingDeg(qth, station.qth);
      if (getAntennaSpec(antennaIdRef.current).isRotatable) {
        handleSetRotorTarget(bearing, true);
      }
      if (isRoamingAiStationId(station.id)) {
        roamingAudioGraceUntilMsRef.current = Date.now() + 250;
        setRoamingAiError(null);
        const targetEntry = roamingAiRosterRef.current.find(
          (entry) =>
            entry.station.id === station.id ||
            entry.station.callsign === station.callsign
        );
        if (targetEntry && targetEntry.operatorId !== roamingAiRef.current?.operatorId) {
          const promoted: RoamingAiState = {
            ...targetEntry,
            station: {
              ...targetEntry.station,
              id: ROAMING_AI_STATION_ID,
            },
          };
          roamingAiRef.current = promoted;
          setRoamingAi(promoted);
          setRoamingAiHistory([]);
          setRoamingAiReadyToLog(false);
          setRoamingAiLastRst('');
          fetch('/api/roaming-ai/focus', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              operatorId: targetEntry.operatorId,
              userQth: qthRef.current,
              userAntennaId: antennaIdRef.current,
              userPowerW: deliveredPowerWRef.current,
            }),
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((data: { state?: RoamingAiState; roamingStations?: RoamingAiState[] } | null) => {
              if (Array.isArray(data?.roamingStations)) {
                roamingAiRosterRef.current = data.roamingStations;
                setRoamingAiRoster(data.roamingStations);
              }
              if (data?.state && !roamingAiBusyRef.current) {
                roamingAiRef.current = data.state;
                setRoamingAi(data.state);
              }
            })
            .catch(() => {});
        }
      }
      setActiveModuleTab('waterfall');
      setChecklist((c) => ({ ...c, tunedBand: true, rotatedAntenna: true }));
    },
    [
      qth,
      ritHz,
      clarifierHz,
      rttyFineRxOffsetHz,
      setActiveFrequency,
      handleSelectMode,
      handleSetRotorTarget,
      unlockRadioSpeakerFromGesture,
    ]
  );

  const handlePostClusterSpot = useCallback(
    async (spot: {
      dxCall: string;
      frequencyHz: number;
      band: BandId;
      mode: RadioMode;
      comment: string;
    }) => {
      await fetch('/api/cluster', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          spotter: callsign,
          dxCall: spot.dxCall,
          frequencyHz: spot.frequencyHz,
          band: spot.band,
          mode: spot.mode,
          comment: spot.comment,
          grid: qth.grid,
          serverId,
          groupId,
        }),
      });
    },
    [callsign, qth.grid, serverId, groupId]
  );

  const handleUpdatePropagation = useCallback((next: PropagationConditions) => {
    const seq = ++localPropSeqRef.current;
    const safeTs =
      typeof next.timestampMs === 'number' && Number.isFinite(next.timestampMs)
        ? next.timestampMs
        : Date.now();
    const safeUtcHour = Number.isFinite(next.utcHour)
      ? Number(Math.max(0, Math.min(23.99, next.utcHour)).toFixed(2))
      : new Date(safeTs).getUTCHours();

    if (next.presetName === 'DR2W Live' && isLiveDr2wActive(propagationRef.current)) {
      hasOperatorPropEditRef.current = false;
      setPropagation((prev) => ({
        ...prev,
        utcHour: safeUtcHour,
        timestampMs: safeTs,
      }));
      setChecklist((c) => ({ ...c, checkedPropagation: true }));
      const curQth = qthRef.current;
      const targetHour = Math.floor(safeUtcHour);
      fetch(
        `/api/propagation?lat=${encodeURIComponent(curQth.lat)}&lon=${encodeURIComponent(curQth.lon)}&utcHour=${targetHour}`
      )
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { conditions?: PropagationConditions } | null) => {
          if (data?.conditions && localPropSeqRef.current === seq) {
            setPropagation(data.conditions);
          }
        })
        .catch(() => {});
      return;
    }

    hasOperatorPropEditRef.current = true;
    const isManualPreset =
      next.presetName === 'Custom' ||
      next.presetName === 'Balanced DX' ||
      next.presetName === 'Solar Max Opening' ||
      next.presetName === 'Aurora Storm' ||
      next.presetName === 'Quiet Low-Band Night';
    const normalized: PropagationConditions = {
      ...next,
      ssn:
        typeof next.ssn === 'number' && Number.isFinite(next.ssn)
          ? Math.round(next.ssn)
          : ssnFromSfi(next.sfi),
      utcHour: safeUtcHour,
      timestampMs: safeTs,
      sourceLabel: isManualPreset ? 'Operator Override' : next.sourceLabel,
      dr2wDataset: undefined,
    };
    setPropagation(normalized);
    setChecklist((c) => ({ ...c, checkedPropagation: true }));
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'propagation:update',
          conditions: normalized,
          clientSeq: seq,
        })
      );
    }
  }, []);

  const handleRefreshHourlyPropagation = useCallback(async () => {
    hasOperatorPropEditRef.current = false;
    localPropSeqRef.current += 1;
    setIsRefreshingHourlyProp(true);
    try {
      const curQth = qthRef.current;
      const res = await fetch('/api/propagation/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lat: curQth.lat, lon: curQth.lon }),
      });
      if (res.ok) {
        const data = (await res.json()) as { conditions?: PropagationConditions };
        if (data?.conditions) {
          setPropagation(data.conditions);
          return;
        }
      }
      setPropagation(computeHourlyPropagationSnapshot(Date.now()));
    } catch {
      setPropagation(computeHourlyPropagationSnapshot(Date.now()));
    } finally {
      setIsRefreshingHourlyProp(false);
    }
  }, []);

  const handleAddQso = useCallback(async (entry: Omit<QsoEntry, 'id' | 'timestampUtc'>) => {
    const cleanCallsign = entry.callsign.trim().toUpperCase();
    if (!cleanCallsign) return;

    const localEntry: QsoEntry = {
      id: `qso-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      timestampUtc: new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC',
      ...entry,
      callsign: cleanCallsign,
      grid: (entry.grid || '').trim().toUpperCase(),
      notes: (entry.notes || '').trim(),
    };

    const nextLocal = persistAddedLocalQso(localEntry, logbookOwnerScope);
    setQsos(nextLocal);
    setChecklist((c) => ({ ...c, loggedQso: true }));

    try {
      const res = await fetch('/api/qsos', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Logbook-Owner': logbookOwnerSecret,
        },
        body: JSON.stringify(localEntry),
      });
      if (res.ok) {
        const data = (await res.json()) as { qso?: QsoEntry };
        if (data.qso) {
          const synced = persistAddedLocalQso(data.qso, logbookOwnerScope);
          setQsos(synced);
        }
      }
    } catch {
      // Entry is already saved permanently in localStorage and will sync to server automatically
    }
  }, [logbookOwnerScope, logbookOwnerSecret]);

  const handleLogRoamingAiQso = useCallback(() => {
    const current = roamingAiRef.current;
    if (!current) return;
    const isCw = current.station.mode === 'CW' || mode === 'CW';
    const mySentRst = roamingAiEvalEntry
      ? roamingAiEvalEntry.evalResult.snrDb >= 20
        ? isCw
          ? '599'
          : '59'
        : isCw
        ? '579'
        : '57'
      : isCw
      ? '599'
      : '59';
    void handleAddQso({
      callsign: current.station.callsign,
      band: current.station.band,
      frequencyHz: current.station.frequencyHz,
      mode: mode === 'CW' ? 'CW' : current.station.mode,
      rstSent: mySentRst,
      rstRcvd: roamingAiLastRst || (isCw ? '599' : '59'),
      powerW: deliveredPowerW,
      grid: current.station.qth.grid,
      notes:
        roamingAiLastNotes ||
        `Full QSO with ${current.operatorName} (${current.locationLabel}) · ${current.rig}`,
    });
    setShowQsoModal(true);
  }, [mode, roamingAiEvalEntry, roamingAiLastRst, roamingAiLastNotes, deliveredPowerW, handleAddQso]);

  const handleDeleteQso = useCallback(
    async (id: string) => {
      const { qsos: nextLocal } = persistRemovedLocalQso(id, logbookOwnerScope);
      setQsos(nextLocal);

      try {
        await fetch(`/api/qsos/${encodeURIComponent(id)}`, {
          method: 'DELETE',
          headers: { 'X-Logbook-Owner': logbookOwnerSecret },
        });
      } catch {
        // Manual deletion tombstone is already saved locally and will sync to server automatically
      }
    },
    [logbookOwnerScope, logbookOwnerSecret]
  );

  const handleRestoreLogbookSecret = useCallback(
    (newSecret: string): boolean => {
      const ok = setCustomLogbookOwnerSecret(newSecret, callsign);
      if (ok) {
        setLogbookSecretVersion((v) => v + 1);
      }
      return ok;
    },
    [callsign]
  );

  const chassisRef = useRef<HTMLDivElement | null>(null);
  const [isInstalledStandalone, setIsInstalledStandalone] = useState<boolean>(() =>
    isInstalledStandaloneDisplay()
  );
  const [isTouchViewport, setIsTouchViewport] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return (
      (window.matchMedia?.('(pointer: coarse)').matches ?? false) ||
      (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0 && window.innerWidth <= 1024)
    );
  });
  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>(() => {
    if (typeof window === 'undefined') return { w: 1280, h: 800 };
    return {
      w: window.visualViewport?.width ?? window.innerWidth,
      h: window.visualViewport?.height ?? window.innerHeight,
    };
  });
  const [chassisNatural, setChassisNatural] = useState<{ w: number; h: number }>({ w: 1160, h: 660 });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncViewport = () => {
      const nextW = Math.round(window.visualViewport?.width ?? window.innerWidth);
      const nextH = Math.round(window.visualViewport?.height ?? window.innerHeight);
      setViewportSize({ w: nextW, h: nextH });
      setIsInstalledStandalone(isInstalledStandaloneDisplay());
      setIsTouchViewport(
        (window.matchMedia?.('(pointer: coarse)').matches ?? false) ||
          (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0 && Math.min(nextW, nextH) <= 1024)
      );
    };
    const standaloneMq = window.matchMedia?.('(display-mode: standalone)');
    const fullscreenMq = window.matchMedia?.('(display-mode: fullscreen)');
    syncViewport();
    window.addEventListener('resize', syncViewport);
    window.addEventListener('orientationchange', syncViewport);
    window.visualViewport?.addEventListener('resize', syncViewport);
    standaloneMq?.addEventListener?.('change', syncViewport);
    fullscreenMq?.addEventListener?.('change', syncViewport);
    return () => {
      window.removeEventListener('resize', syncViewport);
      window.removeEventListener('orientationchange', syncViewport);
      window.visualViewport?.removeEventListener('resize', syncViewport);
      standaloneMq?.removeEventListener?.('change', syncViewport);
      fullscreenMq?.removeEventListener?.('change', syncViewport);
    };
  }, []);

  // When running as an installed standalone PWA, lock screen orientation to landscape
  // and gently expand desktop standalone windows if opened narrower than tall.
  useEffect(() => {
    if (typeof window === 'undefined' || !isInstalledStandalone) return;
    let locked = false;
    const tryLock = () => {
      void lockInstalledLandscapeOrientation().then((ok) => {
        if (ok) locked = true;
      });
    };
    tryLock();

    // Desktop standalone window: ensure landscape window proportions on launch if browser permits resizeTo
    if (!isTouchViewport && window.innerWidth < window.innerHeight && typeof window.resizeTo === 'function') {
      try {
        const targetW = Math.min(window.screen?.availWidth ?? 1280, Math.max(1220, window.outerWidth));
        const targetH = Math.min(window.screen?.availHeight ?? 800, Math.max(700, Math.min(window.outerHeight, 780)));
        if (targetW > targetH) {
          window.resizeTo(targetW, targetH);
        }
      } catch {
        // Browsers may disallow programmatic resize; CSS landscape layout fallback handles it.
      }
    }

    const onVisibility = () => {
      if (document.visibilityState === 'visible') tryLock();
    };
    const onFirstGesture = () => {
      if (!locked) tryLock();
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('orientationchange', tryLock);
    window.addEventListener('pointerdown', onFirstGesture, { passive: true });
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('orientationchange', tryLock);
      window.removeEventListener('pointerdown', onFirstGesture);
    };
  }, [isInstalledStandalone, isTouchViewport]);

  useEffect(() => {
    const el = chassisRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      if (w > 0 && h > 0) {
        setChassisNatural((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const landscapeLayout = computeInstalledLandscapeLayout({
    viewportW: viewportSize.w,
    viewportH: viewportSize.h,
    chassisW: chassisNatural.w,
    chassisH: chassisNatural.h,
    isInstalledStandalone,
    isTouchDevice: isTouchViewport,
  });
  const isLandscapeViewport = landscapeLayout.useLandscapeLayout;
  const landscapeScale = landscapeLayout.scale;
  const isRotatedLandscapeStage = landscapeLayout.rotateDeg === 90;

  return (
    <div
      data-testid="radio-viewport-shell"
      data-force-landscape={landscapeLayout.forceLandscapeAttr ? 'true' : undefined}
      data-landscape-rotated={isRotatedLandscapeStage ? 'true' : undefined}
      className={
        isLandscapeViewport
          ? 'h-dvh w-screen overflow-hidden bg-[#04070c] flex items-center justify-center p-1 text-slate-100'
          : 'min-h-dvh bg-[#04070c] flex items-center justify-center p-1 sm:p-1.5 pb-[max(0.25rem,env(safe-area-inset-bottom))] text-slate-100'
      }
    >
      <div
        style={
          isRotatedLandscapeStage
            ? {
                width: landscapeLayout.stageWidth,
                height: landscapeLayout.stageHeight,
                transform: 'rotate(90deg)',
                transformOrigin: 'center center',
                paddingLeft: 'max(4px, env(safe-area-inset-top))',
                paddingRight: 'max(4px, env(safe-area-inset-bottom))',
              }
            : undefined
        }
        className={
          isRotatedLandscapeStage
            ? 'shrink-0 flex items-center justify-center p-1'
            : isLandscapeViewport
              ? 'contents'
              : 'w-full max-w-[1160px]'
        }
      >
        <div
          style={
            isLandscapeViewport
              ? {
                  width: Math.floor(chassisNatural.w * landscapeScale),
                  height: Math.floor(chassisNatural.h * landscapeScale),
                }
              : undefined
          }
          className={isLandscapeViewport ? 'relative shrink-0' : 'w-full max-w-[1160px]'}
        >
          <div
            ref={chassisRef}
            style={
              isLandscapeViewport && landscapeScale < 0.999
                ? {
                    transform: `scale(${landscapeScale})`,
                    transformOrigin: 'top left',
                  }
                : undefined
            }
            className={`${
              isLandscapeViewport ? 'w-[1160px]' : 'w-full max-w-[1160px]'
            } sdr-chassis rounded-xl border border-[#1f3147] shadow-[0_24px_64px_rgba(0,0,0,0.85)] overflow-hidden flex flex-col`}
          >
        <HeaderBar
          wsStatus={wsStatus}
          serverId={serverId}
          groupId={groupId}
          callsign={callsign}
          peerCount={Math.max(1, remotePeers.length)}
          propagation={propagation}
          audioEnabled={audioEnabled}
          audioRunning={audioRunning}
          isPoweredOn={isPoweredOn}
          onTogglePower={handleTogglePower}
          onToggleAudio={handleEnableAudio}
          onChangeServer={setServerId}
          onChangeGroup={setGroupId}
          onOpenSettings={() => setShowSettingsModal(true)}
          onOpenCallsignRegistry={() => setShowCallsignModal(true)}
          onOpenAdmin={() => setShowAdminModal(true)}
          onOpenPropagation={() => {
            setShowPropModal(true);
            setChecklist((c) => ({ ...c, checkedPropagation: true }));
          }}
          onOpenLearn={() => setShowLearnModal(true)}
        />

        {/* Admin Assistance / Removal Notice Banners */}
        {adminNotice && (
          <div className="px-3 py-1 bg-sky-500/15 border-b border-sky-400/50 flex items-center justify-between text-xs text-sky-200 font-mono-tabular">
            <span>
              <strong>Admin ({adminNotice.fromAdmin}):</strong> {adminNotice.message}
            </span>
            <button
              type="button"
              onClick={() => setAdminNotice(null)}
              className="text-sky-300 hover:text-white underline cursor-pointer ml-3"
            >
              Dismiss
            </button>
          </div>
        )}
        {removedBanner && (
          <div className="px-3 py-1.5 bg-rose-600/25 border-b border-rose-400 text-xs text-rose-200 font-mono-tabular">
            {removedBanner}
          </div>
        )}

        {/* Main Console Body */}
        <main
          ref={mainConsoleRef}
          aria-disabled={!isPoweredOn}
          className={`p-1.5 flex flex-col gap-1.5 w-full transition-opacity duration-200 ${
            isPoweredOn ? 'opacity-100' : 'opacity-45 pointer-events-none select-none'
          }`}
        >
          <div className="flex flex-col landscape:flex-row lg:flex-row gap-1.5">
            {/* Left Column: Antenna, Rotor, Band, Propagation Conditions */}
            <LeftControlColumn
              antennaId={antennaId}
              onChangeAntenna={handleChangeAntenna}
              rotorHeadingDeg={rotorHeadingDeg}
              rotorTargetDeg={rotorTargetDeg}
              onSetRotorTarget={handleSetRotorTarget}
              activeBand={activeBand}
              onSelectBand={handleSelectBand}
              propagation={propagation}
              onUpdatePropagation={handleUpdatePropagation}
              onOpenPropagation={() => {
                setShowPropModal(true);
                setChecklist((c) => ({ ...c, checkedPropagation: true }));
              }}
              qth={qth}
              stations={mapAndBeaconStations}
              currentSwr={currentSwr}
              txPowerW={effectivePropPowerW}
              bandConditionsByBand={bandConditionsByBand}
              onLocateMe={handleLocateMe}
              isLocatingGps={isLocatingGps}
              onOpenSettings={() => {
                setSettingsGpsHint(null);
                setSettingsSuggestedQth(null);
                setShowSettingsModal(true);
              }}
            />

            {/* Center Column: 5 Old-School S-Meters, VFO Deck, Group Switcher */}
            <div className="flex-1 flex flex-col gap-1.5 min-w-0">
              {/* 5 Old-School Analog Meters (with small monitor speaker directly under ALC) */}
              <div className="grid grid-cols-2 sm:grid-cols-3 landscape:grid-cols-5 xl:grid-cols-5 gap-1.5 items-start">
                <AnalogMeter
                  testId="s-meter"
                  label="S-Meter"
                  dialLegend="S-UNITS"
                  valueText={isPoweredOn ? displayedSMeterText : '--'}
                  normalized={isPoweredOn ? displayedSMeterNormalized : 0}
                  ticks={['1', '3', '5', '7', '9', '+20', '+60']}
                  accent={isTransmitting ? 'emerald' : 'cyan'}
                  isPoweredOn={isPoweredOn}
                  dangerFrom={0.6}
                  subtitle={
                    isTransmitting
                      ? 'TX RF modulation & keying monitor in S-units'
                      : 'Received signal strength in S-units'
                  }
                />
                <AnalogMeter
                  testId="swr-meter"
                  label="SWR"
                  dialLegend="VSWR"
                  valueText={isPoweredOn ? currentSwr.toFixed(1) : '--'}
                  normalized={isPoweredOn ? Math.min(1, (currentSwr - 1) / 4.5) : 0}
                  ticks={['1', '1.5', '2', '3', '5', '10']}
                  accent={isSwrHigh(currentSwr) ? 'red' : 'cyan'}
                  alertRed={isSwrHigh(currentSwr)}
                  isPoweredOn={isPoweredOn}
                  dangerFrom={0.5}
                  subtitle="Voltage Standing Wave Ratio (turns red above 1.6; click Tune to match antenna)"
                />
                <div className="flex flex-col gap-1">
                  <AnalogMeter
                    testId="alc-meter"
                    label="ALC"
                    dialLegend="ALC %"
                    valueText={isPoweredOn ? `${isTransmitting ? alcPct : 0}%` : '--'}
                    normalized={isPoweredOn ? (isTransmitting ? alcNormalized : 0) : 0}
                    ticks={['0', '25', '50', '75', '100']}
                    accent={
                      isTransmitting
                        ? alcPct >= 85
                          ? 'red'
                          : alcPct > 75
                          ? 'amber'
                          : alcPct >= 20
                          ? 'emerald'
                          : 'cyan'
                        : 'cyan'
                    }
                    alertRed={isTransmitting && alcPct >= 85}
                    isPoweredOn={isPoweredOn}
                    dangerFrom={0.75}
                    subtitle="Automatic Level Control (0% on RX; keep TX modulation within 25-75%; turns red above 85% on overdrive or high-SWR foldback)"
                  />
                  <div className="hidden landscape:block xl:block">
                    <SpeakerGrille />
                  </div>
                </div>
                <AnalogMeter
                  label="Compression"
                  shortLabel="Comp"
                  dialLegend="COMP"
                  valueText={isPoweredOn ? `${compressionPct}%` : '--'}
                  normalized={isPoweredOn ? compressionPct / 100 : 0}
                  ticks={['0', '25', '50', '75', '100']}
                  accent="cyan"
                  isPoweredOn={isPoweredOn}
                  dangerFrom={0.8}
                  subtitle="Speech processor compression level"
                />
                <AnalogMeter
                  testId="rf-power-meter"
                  label={paResult.paActive ? 'RF Power (500W PA)' : 'RF Power (100W)'}
                  shortLabel="RF Pwr"
                  dialLegend={paResult.paActive ? 'WATTS 500W' : 'WATTS 100W'}
                  valueText={
                    isPoweredOn
                      ? `${(isTransmitting ? deliveredPowerW : paResult.paActive ? deliveredPowerW : Math.min(txPowerW, deliveredPowerW)).toFixed(1)}W`
                      : '0.0W'
                  }
                  normalized={
                    isPoweredOn
                      ? (isTransmitting
                          ? deliveredPowerW
                          : paResult.paActive
                          ? deliveredPowerW
                          : Math.min(txPowerW, deliveredPowerW)) /
                        (paResult.paActive ? MAX_PA_POWER_W : MAX_TX_POWER_W)
                      : 0
                  }
                  ticks={paResult.paActive ? ['0', '100', '200', '300', '400', '500'] : ['0', '20', '40', '60', '80', '100']}
                  accent={isTransmitting ? 'emerald' : paResult.paActive ? 'amber' : 'cyan'}
                  isPoweredOn={isPoweredOn}
                  dangerFrom={0.8}
                  subtitle={
                    paResult.paActive
                      ? 'Forward RF output power with Linear PA active (up to 500W)'
                      : 'Forward RF output power up to 100W'
                  }
                />
                <div className="col-span-2 sm:col-span-3 landscape:hidden xl:hidden">
                  <SpeakerGrille />
                </div>
              </div>

              {/* VFO & Mode Deck */}
              <VfoDeck
                activeVfo={activeVfo}
                onSelectVfo={handleSelectVfo}
                onSwapVfo={handleSwapVfo}
                frequencyHz={currentFreqHz}
                onTuneDelta={handleTuneDelta}
                mode={mode}
                activeModuleTab={activeModuleTab}
                teleprinterVariant={teleprinterVariant}
                onSelectMode={handleSelectMode}
                onSelectDigitalMode={handleSelectDigitalMode}
                isTransmitting={isTransmitting}
                ritHz={ritHz}
                xitHz={xitHz}
                clarifierHz={clarifierHz}
                onChangeRit={setRitHz}
                onChangeXit={setXitHz}
                onChangeClarifier={setClarifierHz}
                stepHz={stepHz}
                onChangeStepHz={setStepHz}
                tuneSpeed={tuneSpeed}
                onChangeTuneSpeed={setTuneSpeed}
                isPoweredOn={isPoweredOn}
              />

              {/* PTT & Microphone Section (Positioned on upper-middle control deck) */}
              <PttMicPanel
                mode={mode}
                activeModuleTab={activeModuleTab}
                isPoweredOn={isPoweredOn}
                micEnabled={micEnabled && isTransmitting && isPoweredOn}
                micLevelDb={isPoweredOn ? micLevelDb : -55}
                rxNoiseLevelDb={isPoweredOn ? rxNoiseLevelDb : -55}
                isTransmitting={isTransmitting && isPoweredOn}
                isDigitalTxActive={Boolean(activeDigitalTxMode)}
                pttHeld={pttHeld && isPoweredOn}
                pttLatched={pttLatched && isPoweredOn}
                onStartPtt={handleStartPtt}
                onStopPtt={() => handleStopPtt('pointerup')}
                onTogglePttLatch={handleTogglePttLatch}
              />

              {/* Group Switcher: Waterfall, CW, RTTY, JTTY, SSTV, FT8, Live Cluster, Prop Map */}
              <CenterModeSwitcher
                activeTab={activeModuleTab}
                onChangeTab={handleChangeModuleTab}
                isPoweredOn={isPoweredOn}
                callsign={callsign}
                qth={qth}
                serverId={serverId}
                groupId={groupId}
                band={activeBand}
                onSelectBand={handleSelectBand}
                frequencyHz={effectiveRxFreqHz}
                onTuneToFrequency={handleTuneToFrequency}
                onTuneDelta={handleTuneDelta}
                stepHz={stepHz}
                filterWidthKhz={filterWidthKhz}
                rfGainPct={rfGainPct}
                noiseFloorDbm={bandCondition.noiseDbm}
                rxSignalPeakDbm={bestInPassband ? bestInPassband.evalResult.rxPowerDbm : null}
                noiseReductionPct={noiseReductionPct}
                noiseBlankerPct={noiseBlankerPct}
                notchPct={notchPct}
                ritHz={ritHz}
                isTransmitting={isTransmitting}
                micRms={micRms}
                mode={mode}
                teleprinterVariant={teleprinterVariant}
                stations={evaluatedStations}
                waterfallStations={waterfallStations}
                signalBurstsRef={signalBurstsRef}
                allGlobalStations={allGlobalStationsWithRoaming}
                spanKhz={spanKhz}
                onChangeSpanKhz={setSpanKhz}
                zoom={zoom}
                onChangeZoom={setZoom}
                cwWpm={cwWpm}
                onChangeCwWpm={setCwWpm}
                cwDecodeEnabled={cwDecodeEnabled}
                onToggleCwDecode={() => setCwDecodeEnabled((p) => !p)}
                cwDecodedText={isPoweredOn ? cwDecodedText : 'STANDBY'}
                cwTextInput={cwTextInput}
                onChangeCwTextInput={setCwTextInput}
                onSendCwText={handleSendCwText}
                onSendCwCq={handleSendCwCq}
                onStopCwTx={handleStopCwTx}
                isSendingCw={isSendingCw && isPoweredOn}
                cwTxProgress={cwTxProgress}
                cwFeed={cwFeed}
                rttyFeed={rttyFeed}
                isSendingRtty={isSendingRtty && isPoweredOn}
                rttyConfig={rttyConfig}
                onChangeRttyConfig={setRttyConfig}
                onSendRtty={handleSendRtty}
                onLoopbackDecodeRtty={handleLoopbackRtty}
                onStopDigitalTx={handleStopDigitalTx}
                onLogQso={(dxCall, qsoMode) => {
                  const cleanDxCall = dxCall.trim().toUpperCase();
                  if (cleanDxCall) {
                    const dxGrid =
                      resolveGridForCallsign(cleanDxCall, remotePeers, callsignDirectory) || qth.grid;
                    void handleAddQso({
                      callsign: cleanDxCall,
                      band: activeBand,
                      frequencyHz: currentFreqHz,
                      mode: qsoMode,
                      rstSent: '599',
                      rstRcvd: '599',
                      powerW: deliveredPowerW,
                      grid: dxGrid,
                      notes: `${qsoMode} contact via Aurora 100W SDR`,
                    });
                  }
                  setShowQsoModal(true);
                }}
                audioEngine={audioEngineRef.current}
                jttyFeed={jttyFeed}
                isSendingJtty={isSendingJtty && isPoweredOn}
                jttyConfig={jttyConfig}
                onChangeJttyConfig={setJttyConfig}
                onSendJtty={handleSendJtty}
                onLoopbackDecodeJtty={handleLoopbackJtty}
                sstvRxFrame={sstvRxFrame}
                sstvRxProgress={sstvRxProgress}
                sstvRxStats={sstvRxStats}
                sstvGallery={sstvGallery}
                isSendingSstv={isSendingSstv && isPoweredOn}
                sstvTxProgress={sstvTxProgress}
                onSendSstv={handleSendSstv}
                onLoopbackDecodeSstv={handleLoopbackSstv}
                onSelectRxGalleryItem={handleSelectRxGalleryItem}
                onChangeSstvMode={(nextSstvMode) => {
                  sstvModeRef.current = nextSstvMode;
                }}
                ft8Log={ft8Log}
                isSendingFt8={isSendingFt8 && isPoweredOn}
                onSendFt8={handleSendFt8}
                onChangeFt8AudioFreq={(hz) => {
                  ft8AudioFreqRef.current = hz;
                }}
                clusterSpots={clusterSpots}
                onJoinAndTuneStation={handleJoinAndTuneStation}
                onPostClusterSpot={handlePostClusterSpot}
                propagation={propagation}
                txPowerW={effectivePropPowerW}
                antennaId={antennaId}
                antennaName={getAntennaSpec(antennaId).name}
                rotorHeadingDeg={rotorHeadingDeg}
                currentSwr={currentSwr}
                onOpenPropagation={() => {
                  setShowPropModal(true);
                  setChecklist((c) => ({ ...c, checkedPropagation: true }));
                }}
                onRefreshHourly={() => void handleRefreshHourlyPropagation()}
                isRefreshingHourly={isRefreshingHourlyProp}
                roamingAi={roamingAi}
                roamingAiEval={roamingAiEvalEntry?.evalResult ?? null}
                roamingAiLink={roamingAiLink}
                roamingAiHistory={roamingAiHistory}
                roamingAiBusy={roamingAiBusy}
                roamingAiSpeaking={roamingAiSpeaking}
                roamingAiReadyToLog={roamingAiReadyToLog}
                roamingAiLastRst={roamingAiLastRst}
                roamingAiLastNotes={roamingAiLastNotes}
                roamingAiError={roamingAiError}
                onTuneToRoamingAi={handleTuneToRoamingAi}
                onAimBeamToRoamingAi={handleAimBeamToRoamingAi}
                onSummonRoamingAiHere={() => void handleSummonRoamingAiHere()}
                onRoamAiNextBand={() => void handleRoamAiNextBand()}
                onHearRoamingAiCq={() => void handleHearRoamingAiCq()}
                onStopRoamingAiVoice={handleStopRoamingAiVoice}
                onSelectRoamingOperator={(opId) => void handleSelectRoamingOperator(opId)}
                onResetRoamingAiQso={() => void handleResetRoamingAiQso()}
                onSendRoamingAiMessage={(msg) => {
                  const cur = roamingAiRef.current;
                  if (
                    cur &&
                    (cur.station.band !== activeBandRef.current ||
                      Math.abs(cur.station.frequencyHz - effectiveRxFreqHzRef.current) > 3500)
                  ) {
                    handleTuneToFrequency(cur.station.frequencyHz, cur.station.mode);
                    const bandSwr = computeSwr(
                      antennaIdRef.current,
                      cur.station.band,
                      0,
                      cur.station.frequencyHz
                    );
                    void submitRoamingAiTurn({
                      userMessage: msg,
                      bandOverride: cur.station.band,
                      frequencyHzOverride: cur.station.frequencyHz,
                      modeOverride: cur.station.mode,
                      swrOverride: bandSwr,
                    });
                    return;
                  }
                  void submitRoamingAiTurn({ userMessage: msg });
                }}
                onLogRoamingAiQso={handleLogRoamingAiQso}
              />
            </div>

            {/* Right Column: World Map + DSP Buttons + ATU + QSO Log */}
            <aside className="flex flex-col gap-1 w-full landscape:w-[244px] lg:w-[252px] shrink-0">
              <WorldMapPanel
                qth={qth}
                rotorHeadingDeg={rotorHeadingDeg}
                rotorTargetDeg={rotorTargetDeg}
                band={activeBand}
                antennaId={antennaId}
                currentSwr={currentSwr}
                propagation={propagation}
                txPowerW={effectivePropPowerW}
                bandConditionsByBand={bandConditionsByBand}
                stations={mapAndBeaconStations}
                onSelectBand={handleSelectBand}
                onSetRotorTarget={handleSetRotorTarget}
                onTuneArrlBeacon={handleTuneArrlBeacon}
                roamingAi={roamingAi}
                onTuneRoamingAi={handleTuneToRoamingAi}
                arrlNewsStatus={arrlNewsStatus}
                isRotatable={getAntennaSpec(antennaId).isRotatable}
                onLocateMe={handleLocateMe}
                isLocatingGps={isLocatingGps}
                gpsStatusMessage={gpsStatusMessage}
                onOpenSettings={() => {
                  setSettingsGpsHint(null);
                  setSettingsSuggestedQth(null);
                  setShowSettingsModal(true);
                }}
                onOpenPropagation={() => {
                  setShowPropModal(true);
                  setChecklist((c) => ({ ...c, checkedPropagation: true }));
                }}
              />

              <DspControlPanel
                filterWidthKhz={filterWidthKhz}
                onChangeFilterWidth={setFilterWidthKhz}
                rfGainPct={rfGainPct}
                onChangeRfGain={setRfGainPct}
                afGainPct={afGainPct}
                onChangeAfGain={setAfGainPct}
                noiseReductionPct={noiseReductionPct}
                onChangeNoiseReduction={setNoiseReductionPct}
                notchPct={notchPct}
                onChangeNotch={setNotchPct}
                noiseBlankerPct={noiseBlankerPct}
                onChangeNoiseBlanker={setNoiseBlankerPct}
                txPowerW={txPowerW}
                deliveredPowerW={deliveredPowerW}
                onChangeTxPower={(w) => setTxPowerW(Math.min(MAX_TX_POWER_W, Math.max(MIN_TX_POWER_W, w)))}
                currentSwr={currentSwr}
                isTuningAtu={isTuningAtu}
                onRunAtuTune={handleRunAtuTune}
                paEnabled={paEnabled}
                paGainDb={paGainDb}
                paTripped={paResult.paTripped}
                paOutputW={deliveredPowerW}
                isTransmitting={isTransmitting && isPoweredOn}
                onTogglePa={() => setPaEnabled((prev) => !prev)}
                onChangePaGain={setPaGainDb}
                isPoweredOn={isPoweredOn}
                onOpenQsoLog={() => setShowQsoModal(true)}
                qsoCount={qsos.length}
              />
            </aside>
          </div>
        </main>

        {/* Footer */}
        <footer className="px-3 py-1 border-t border-[#182536] bg-[#070b11] flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400">
          <div className="flex items-center gap-2">
            <span className="font-display font-semibold text-slate-200 tracking-wider">AURORA 100W SDR</span>
            <span className="font-mono-tabular text-slate-500">Live HF Mesh</span>
          </div>

          <div className="hidden sm:block text-slate-400">
            Amateur Radio <span className="mx-1">·</span> HR Club <span className="mx-1">·</span> Exploration
          </div>

          <div className="flex items-center gap-2 font-mono-tabular">
            {isPoweredOn ? (
              <>
                <span className="text-sky-300">
                  DR2W {activeBand}: {bandCondition.rating === 'Aurora' ? 'AUR' : `+${bandCondition.dr2wSnrDb}dB`} ({bandCondition.rating})
                </span>
                <span className="text-slate-600">|</span>
                <span>MUF {bandCondition.mufMhz} MHz</span>
                <span className="text-slate-600">|</span>
                <span className="text-slate-200">{deliveredPowerW.toFixed(1)}W</span>
              </>
            ) : (
              <span className="text-rose-400">POWER OFF · STANDBY</span>
            )}
          </div>
        </footer>
          </div>
        </div>

      {/* Modals */}
      <PropagationModal
        open={showPropModal}
        conditions={propagation}
        qth={qth}
        txPowerW={effectivePropPowerW}
        antennaId={antennaId}
        rotorHeadingDeg={rotorHeadingDeg}
        activeBand={activeBand}
        currentSwr={currentSwr}
        bandConditionsByBand={bandConditionsByBand}
        bandPowerByBand={bandDeliveredPowerByBand}
        onChange={handleUpdatePropagation}
        onRefreshHourly={() => void handleRefreshHourlyPropagation()}
        isRefreshingHourly={isRefreshingHourlyProp}
        onClose={() => setShowPropModal(false)}
      />

      <QsoLogModal
        open={showQsoModal}
        qsos={qsos}
        stationCallsign={callsign}
        logbookOwnerSecret={logbookOwnerSecret}
        onRestoreLogbookSecret={handleRestoreLogbookSecret}
        currentBand={activeBand}
        currentFrequencyHz={currentFreqHz}
        currentMode={mode}
        currentPowerW={deliveredPowerW}
        suggestedCallsign={
          bestInPassband && !bestInPassband.station.isBeacon
            ? bestInPassband.station.callsign.replace('/B', '')
            : ''
        }
        suggestedGrid={
          bestInPassband && !bestInPassband.station.isBeacon
            ? bestInPassband.station.qth.grid ??
              resolveGridForCallsign(
                bestInPassband.station.callsign.replace('/B', ''),
                remotePeers,
                callsignDirectory
              )
            : ''
        }
        knownStations={remotePeers}
        callsignRecords={callsignDirectory}
        onAddQso={handleAddQso}
        onDeleteQso={handleDeleteQso}
        onClose={() => setShowQsoModal(false)}
      />

      <StationSettingsModal
        open={showSettingsModal}
        callsign={callsign}
        isCallsignPermanent={callsignPermanent}
        qth={settingsSuggestedQth ?? qth}
        txPowerW={txPowerW}
        compressionPct={compressionPct}
        sMeterDbPerStep={sMeterDbPerStep}
        currentNoiseFloorDbm={localNoiseFloorDbm}
        activeBand={activeBand}
        initialGpsStatus={settingsGpsHint}
        onSave={(next) => {
          const finalCall = callsignPermanent ? callsign : next.callsign;
          const clampedPower = Math.min(MAX_TX_POWER_W, Math.max(MIN_TX_POWER_W, next.txPowerW));
          const clampedSMeterStep = clampSMeterDbPerStep(next.sMeterDbPerStep);
          setCallsign(finalCall);
          setQth(next.qth);
          setTxPowerW(clampedPower);
          setCompressionPct(next.compressionPct);
          setSMeterDbPerStep(clampedSMeterStep);
          setSettingsGpsHint(null);
          setSettingsSuggestedQth(null);
          saveStationProfile({
            callsign: finalCall,
            callsignPermanent,
            qth: next.qth,
            qthExplicit: true,
            txPowerW: clampedPower,
            powerVersion: 2,
            compressionPct: next.compressionPct,
            sMeterDbPerStep: clampedSMeterStep,
          });
          syncRoamingAiForQth(next.qth);
        }}
        onOpenCallsignRegistry={() => setShowCallsignModal(true)}
        onClose={() => {
          setSettingsGpsHint(null);
          setSettingsSuggestedQth(null);
          setShowSettingsModal(false);
        }}
      />

      <CallsignRegistryModal
        open={showCallsignModal}
        radioId={radioId}
        currentCallsign={callsign}
        currentGrid={qth.grid}
        isCallsignPermanent={callsignPermanent}
        onApplyIdentity={(newCall, newQth, permanent) => {
          setCallsign(newCall);
          const locked = Boolean(permanent);
          setCallsignPermanent(locked);
          const nextQth = newQth ?? qth;
          if (newQth) setQth(newQth);
          saveStationProfile({
            callsign: newCall,
            callsignPermanent: locked,
            qth: nextQth,
            qthExplicit: Boolean(newQth),
            txPowerW,
            powerVersion: 2,
            compressionPct,
          });
          fetch('/api/callsigns')
            .then((r) => (r.ok ? r.json() : null))
            .then((data: { records?: CallsignRecord[] } | null) => {
              if (data?.records && Array.isArray(data.records)) setCallsignDirectory(data.records);
            })
            .catch(() => {});
        }}
        onClose={() => setShowCallsignModal(false)}
      />

      <AdminPanelModal
        open={showAdminModal}
        adminToken={adminToken}
        onSetAdminToken={setAdminToken}
        onClose={() => setShowAdminModal(false)}
      />

      <BeginnerGuideModal
        open={showLearnModal}
        checklist={checklist}
        onClose={() => setShowLearnModal(false)}
      />

      <OfflineIndicator />
      </div>
    </div>
  );
}
