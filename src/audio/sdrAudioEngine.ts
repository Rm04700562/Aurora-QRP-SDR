import { morseTimeline, PropagationRating } from '../radio/physics';
import { shouldSampleBasebandSpectrum } from '../radio/waterfall';
import {
  encodeFt8Tones,
  FT8_SYMBOL_MS,
  FT8_TONE_SPACING_HZ,
  generateSstvTestPattern,
  getJttyMarkSpaceFreqs,
  getRttyMarkSpaceFreqs,
  JttyCodecConfig,
  jttyMarkSpaceTimeline,
  PSK31_CARRIER_HZ,
  psk31DurationMs,
  RttyCodecConfig,
  rttyMarkSpaceTimeline,
  SSTV_HEIGHT,
  SSTV_MODE_SPECS,
  SSTV_WIDTH,
  synthesizeFt8AudioPcm,
  synthesizePsk31AudioPcm,
  synthesizeSstvTxAudioPcm,
} from '../radio/digitalModes';
import { RadioMode, SstvModeId, WorkspaceModuleTab } from '../types/radio';
import { isRetryableMicConstraintError, shouldUnlockAudioState } from '../utils/browserCompat';
import {
  applyNoiseBlankerBuffer,
  computeNoiseBlankerParams,
  createNoiseBlankerCurve,
} from './noiseBlanker';
import {
  computeAntennaPropagationRxProfile,
  computeCalibratedAfGain,
  computeRadioVoiceFilterParams,
  computeRxNoiseAgcDuckFactor,
  computeSidetoneGain,
  computeVoiceBulletinAfGain,
  createDiodeSaturationCurve,
  normalizeIncomingRxVoipFrame,
  processTxMicFrame,
} from './voiceDsp';

export interface SdrAudioParams {
  afGainPct: number; // 0..100
  rfGainPct: number; // 0..100
  noiseReductionPct: number; // 0..100
  notchPct: number; // 0 = Off, 1..100 = active notch freq
  noiseBlankerPct: number; // 0 = Off, 1..100 = NB impulse blanking threshold
  filterWidthKhz: number; // 0.5..6.0
  mode: RadioMode;
  isTransmitting: boolean;
  audioEnabled: boolean;
  noiseFloorDbm: number;
  bestSignalSnrDb: number;
  bestSignalInPassband: boolean;
  auroraFlutter: number;
  compressionPct?: number; // 0..100
  isPoweredOn?: boolean;
  antennaNoiseRejectionDb?: number;
  antennaBandResonant?: boolean;
  antennaSwr?: number;
  antennaForwardGainDbi?: number;
  txAudioDrive?: number;
  sidetoneGainScale?: number;
  propagationRating?: PropagationRating;
  kIndex?: number;
  auroraActive?: boolean;
  sporadicE?: boolean;
}

export class SdrAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private voiceMasterGain: GainNode | null = null;
  private voiceBusCompressor: DynamicsCompressorNode | null = null;
  private masterLimiter: DynamicsCompressorNode | null = null;
  private sidetoneGain: GainNode | null = null;
  private rxHighpassFilter: BiquadFilterNode | null = null;
  private bandpassFilter: BiquadFilterNode | null = null;
  private rxLowpassFilter: BiquadFilterNode | null = null;
  private rxPresenceFilter: BiquadFilterNode | null = null;
  private rxVoiceShaper: WaveShaperNode | null = null;
  private rxAgcCompressor: DynamicsCompressorNode | null = null;
  private notchFilter: BiquadFilterNode | null = null;
  private noiseBlankerShaper: WaveShaperNode | null = null;
  private noiseGain: GainNode | null = null;
  private noiseSource: AudioBufferSourceNode | null = null;
  private impulseGain: GainNode | null = null;
  private impulseSource: AudioBufferSourceNode | null = null;
  private rxAnalyser: AnalyserNode | null = null;
  private txAnalyser: AnalyserNode | null = null;
  private micMonitorGain: GainNode | null = null;
  private fftScratch: Float32Array | null = null;
  private timeScratch: Float32Array | null = null;
  private basebandBinsScratch: Float32Array = new Float32Array(96);

  private micStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private micProcessor: ScriptProcessorNode | null = null;
  private micSilentGain: GainNode | null = null;
  private micActive = false;
  private micRequestId = 0;
  private nextPlaybackTime = 0;

  private activeToneOsc: OscillatorNode | null = null;
  private activeToneGain: GainNode | null = null;
  private activeToneBufferSrc: AudioBufferSourceNode | null = null;
  private continuousLoopTimer: number | null = null;
  private toneSequenceEpoch = 0;

  private voiceBulletinSrc: AudioBufferSourceNode | null = null;
  private voiceBulletinGain: GainNode | null = null;
  private voiceBulletinAudible = false;
  private voiceBulletinAnalyser: AnalyserNode | null = null;
  private voiceEnvScratch: Float32Array | null = null;
  private voiceBulletinActiveUntilMs = 0;
  private voiceBulletinEpoch = 0;

  private toneTelemetry: {
    mode: 'IDLE' | 'CW' | 'RTTY' | 'JTTY' | 'SSTV' | 'FT8' | 'DIGITAL';
    markActive: boolean;
    freqHz: number;
    activeUntilMs: number;
  } = {
    mode: 'IDLE',
    markActive: true,
    freqHz: 0,
    activeUntilMs: 0,
  };
  private activeRttyPlayback: {
    mode: 'RTTY' | 'JTTY';
    startMs: number;
    endMs: number;
    segs: Array<{ endOffsetMs: number; freqHz: number; isMark: boolean }>;
  } | null = null;
  private activeCwPlayback: {
    startMs: number;
    endMs: number;
    segs: Array<{ endOffsetMs: number; on: boolean }>;
  } | null = null;
  private activeFt8Playback: {
    startMs: number;
    endMs: number;
    baseFreqHz: number;
    tones: number[];
    symbolMs: number;
  } | null = null;
  private activeSstvPlayback: {
    startMs: number;
    endMs: number;
    loopDurationMs: number;
    loop: boolean;
  } | null = null;
  private rxSignalActiveUntilMs = 0;

  private onMicLevel?: (db: number, alcPct: number) => void;
  private onPcmFrame?: (pcm16Base64: string, sampleRate: number, rms: number) => void;
  private onMicInterrupted?: () => void;
  private currentParams: SdrAudioParams = {
    afGainPct: 68,
    rfGainPct: 52,
    noiseReductionPct: 48,
    notchPct: 20,
    noiseBlankerPct: 0,
    filterWidthKhz: 2.4,
    mode: 'USB',
    isTransmitting: false,
    audioEnabled: true,
    noiseFloorDbm: -120,
    bestSignalSnrDb: 0,
    bestSignalInPassband: false,
    auroraFlutter: 0,
    compressionPct: 5,
    isPoweredOn: true,
  };

  private audioStateListeners = new Set<(running: boolean) => void>();

  private notifyRunningState() {
    const running = this.isRunning();
    for (const listener of this.audioStateListeners) {
      listener(running);
    }
  }

  public isRunning(): boolean {
    return this.ctx?.state === 'running';
  }

  public subscribeRunningState(listener: (running: boolean) => void): () => void {
    this.audioStateListeners.add(listener);
    listener(this.isRunning());
    return () => {
      this.audioStateListeners.delete(listener);
    };
  }

  public ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (this.ctx && this.ctx.state === 'closed') {
      this.ctx = null;
    }
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.ctx.onstatechange = () => {
        if (this.ctx?.state === 'running') {
          this.updateParams(this.currentParams);
        }
        this.notifyRunningState();
      };

      this.noiseBlankerShaper = this.ctx.createWaveShaper();
      this.noiseBlankerShaper.oversample = 'none';
      this.noiseBlankerShaper.curve = null;

      // Multi-stage communications receiver IF filter chain (320-2750 Hz SSB crystal roof + presence)
      this.rxHighpassFilter = this.ctx.createBiquadFilter();
      this.rxHighpassFilter.type = 'highpass';
      this.rxHighpassFilter.frequency.value = 340;
      this.rxHighpassFilter.Q.value = 1.45;

      this.bandpassFilter = this.ctx.createBiquadFilter();
      this.bandpassFilter.type = 'bandpass';
      this.bandpassFilter.frequency.value = 1350;
      this.bandpassFilter.Q.value = 1.1;

      this.rxLowpassFilter = this.ctx.createBiquadFilter();
      this.rxLowpassFilter.type = 'lowpass';
      this.rxLowpassFilter.frequency.value = 2550;
      this.rxLowpassFilter.Q.value = 1.75;

      this.rxPresenceFilter = this.ctx.createBiquadFilter();
      this.rxPresenceFilter.type = 'peaking';
      this.rxPresenceFilter.frequency.value = 1420;
      this.rxPresenceFilter.Q.value = 1.45;
      this.rxPresenceFilter.gain.value = 4.5;

      this.rxVoiceShaper = this.ctx.createWaveShaper();
      this.rxVoiceShaper.oversample = '2x';
      this.rxVoiceShaper.curve = createDiodeSaturationCurve(0.28);

      this.notchFilter = this.ctx.createBiquadFilter();
      this.notchFilter.type = 'notch';
      this.notchFilter.frequency.value = 1000;
      this.notchFilter.Q.value = 12;

      // Communications IF AGC stage normalizes quiet & loud voices across OS platforms before AF Gain
      this.rxAgcCompressor = this.ctx.createDynamicsCompressor();
      this.rxAgcCompressor.threshold.value = -24;
      this.rxAgcCompressor.knee.value = 14;
      this.rxAgcCompressor.ratio.value = 4.5;
      this.rxAgcCompressor.attack.value = 0.006;
      this.rxAgcCompressor.release.value = 0.16;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0;

      // Dedicated AI voice output gain + gentle voice-only peak leveler so speech stays loud and clear
      // without triggering masterLimiter pumping that would suppress the continuous HF band noise floor
      this.voiceMasterGain = this.ctx.createGain();
      this.voiceMasterGain.gain.value = 0;

      this.voiceBusCompressor = this.ctx.createDynamicsCompressor();
      this.voiceBusCompressor.threshold.value = -9;
      this.voiceBusCompressor.knee.value = 10;
      this.voiceBusCompressor.ratio.value = 4.5;
      this.voiceBusCompressor.attack.value = 0.004;
      this.voiceBusCompressor.release.value = 0.14;

      // Brickwall safety output limiter protects mobile/desktop speakers at high AF Gain
      this.masterLimiter = this.ctx.createDynamicsCompressor();
      this.masterLimiter.threshold.value = -2.5;
      this.masterLimiter.knee.value = 3;
      this.masterLimiter.ratio.value = 16;
      this.masterLimiter.attack.value = 0.002;
      this.masterLimiter.release.value = 0.12;

      // TX sidetone monitor bus obeys operator AF Gain & mute state consistently across all platforms
      this.sidetoneGain = this.ctx.createGain();
      this.sidetoneGain.gain.value = 0;

      this.rxAnalyser = this.ctx.createAnalyser();
      this.rxAnalyser.fftSize = 1024;
      this.rxAnalyser.smoothingTimeConstant = 0.62;
      this.rxAnalyser.minDecibels = -115;
      this.rxAnalyser.maxDecibels = -15;

      this.txAnalyser = this.ctx.createAnalyser();
      this.txAnalyser.fftSize = 1024;
      this.txAnalyser.smoothingTimeConstant = 0.55;
      this.txAnalyser.minDecibels = -115;
      this.txAnalyser.maxDecibels = -15;

      this.voiceBulletinAnalyser = this.ctx.createAnalyser();
      this.voiceBulletinAnalyser.fftSize = 512;
      this.voiceBulletinAnalyser.smoothingTimeConstant = 0.45;

      this.fftScratch = new Float32Array(this.rxAnalyser.frequencyBinCount);

      this.sidetoneGain.connect(this.txAnalyser);
      this.sidetoneGain.connect(this.masterLimiter);
      this.voiceMasterGain.connect(this.voiceBusCompressor);
      this.voiceBusCompressor.connect(this.masterLimiter);
      this.masterLimiter.connect(this.ctx.destination);

      const bufferSize = this.ctx.sampleRate * 4;
      const noiseBuffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
      const impulseBuffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      const impulseData = impulseBuffer.getChannelData(0);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let crackleEnv = 0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99765 * b0 + white * 0.099046;
        b1 = 0.96300 * b1 + white * 0.2965164;
        b2 = 0.57000 * b2 + white * 1.0526913;
        const pink = (b0 + b1 + b2 + white * 0.1848) * 0.22;

        const mixed = white * 0.36 + pink * 0.44;
        data[i] = Math.max(-0.95, Math.min(0.95, mixed));

        // Sharp atmospheric QRN / ignition impulse bursts on dedicated bus for NB stage
        if (Math.random() < 0.0007) {
          crackleEnv = 0.55 + Math.random() * 0.45;
        }
        crackleEnv *= 0.92;
        impulseData[i] = crackleEnv > 0.02 ? crackleEnv * (Math.random() * 2 - 1) * 0.88 : 0;
      }

      this.noiseSource = this.ctx.createBufferSource();
      this.noiseSource.buffer = noiseBuffer;
      this.noiseSource.loop = true;

      this.noiseGain = this.ctx.createGain();
      this.noiseGain.gain.value = 0.11;

      this.impulseSource = this.ctx.createBufferSource();
      this.impulseSource.buffer = impulseBuffer;
      this.impulseSource.loop = true;

      this.impulseGain = this.ctx.createGain();
      this.impulseGain.gain.value = 0.14;

      this.noiseSource.connect(this.noiseGain);
      this.noiseGain.connect(this.noiseBlankerShaper);
      this.impulseSource.connect(this.impulseGain);
      this.impulseGain.connect(this.noiseBlankerShaper);
      this.noiseBlankerShaper.connect(this.rxHighpassFilter);
      this.rxHighpassFilter.connect(this.bandpassFilter);
      this.bandpassFilter.connect(this.rxLowpassFilter);
      this.rxLowpassFilter.connect(this.rxPresenceFilter);
      this.rxPresenceFilter.connect(this.rxVoiceShaper);
      this.rxVoiceShaper.connect(this.notchFilter);
      this.notchFilter.connect(this.rxAgcCompressor);
      this.rxAgcCompressor.connect(this.rxAnalyser);
      this.rxAgcCompressor.connect(this.masterGain);
      this.masterGain.connect(this.masterLimiter);

      this.noiseSource.start();
      this.impulseSource.start();
      this.updateParams(this.currentParams);
      this.notifyRunningState();
    }

    if (shouldUnlockAudioState(this.ctx.state)) {
      void this.ctx
        .resume()
        .then(() => {
          this.updateParams(this.currentParams);
          this.notifyRunningState();
        })
        .catch(() => {
          this.notifyRunningState();
        });
    }
    return this.ctx;
  }

  private async resumeContextWithTimeout(ctx: AudioContext, timeoutMs = 550): Promise<boolean> {
    if (ctx.state === 'running') return true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      await Promise.race([
        ctx.resume(),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, timeoutMs);
        }),
      ]);
    } catch {
      return false;
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
    return (ctx.state as string) === 'running';
  }

  public async unlockFromUserGesture(): Promise<boolean> {
    const ctx = this.ensureContext();
    if (!ctx) return false;
    if (ctx.state === 'running') {
      this.updateParams(this.currentParams);
      this.notifyRunningState();
      return true;
    }
    // Prime 1-frame silent buffer synchronously inside user gesture for WebKit/Safari/iOS audio unlock
    try {
      const silent = ctx.createBuffer(1, 1, ctx.sampleRate);
      const src = ctx.createBufferSource();
      src.buffer = silent;
      src.connect(ctx.destination);
      src.start(0);
    } catch {
      // Ignore if context is already starting
    }
    const running = await this.resumeContextWithTimeout(ctx, 550);
    if (running) {
      this.updateParams(this.currentParams);
    }
    this.notifyRunningState();
    return running;
  }

  public async resumeIfNeeded(): Promise<boolean> {
    const ctx = this.ensureContext();
    if (!ctx) return false;
    if (shouldUnlockAudioState(ctx.state)) {
      const running = await this.resumeContextWithTimeout(ctx, 550);
      if (running) {
        this.updateParams(this.currentParams);
      }
      this.notifyRunningState();
      return running;
    }
    this.notifyRunningState();
    return ctx.state === 'running';
  }

  public setTransmitting(tx: boolean) {
    if (tx) {
      this.rxSignalActiveUntilMs = 0;
    } else if (this.micActive || this.micStream) {
      this.stopMicrophone();
    }
    this.updateParams({ ...this.currentParams, isTransmitting: tx });
  }

  public setAudioEnabled(enabled: boolean) {
    this.updateParams({ ...this.currentParams, audioEnabled: enabled });
  }

  public setAfGainPct(afGainPct: number) {
    const clamped = Math.max(0, Math.min(100, afGainPct));
    this.updateParams({ ...this.currentParams, afGainPct: clamped });
  }

  public updateParams(next: SdrAudioParams) {
    if ((!next.isTransmitting || next.isPoweredOn === false) && (this.micActive || this.micStream)) {
      this.stopMicrophone();
    }
    if (next.isPoweredOn === false || !next.audioEnabled) {
      this.rxSignalActiveUntilMs = 0;
    }
    this.currentParams = next;
    if (!this.ctx || !this.masterGain || !this.bandpassFilter || !this.notchFilter || !this.noiseGain) {
      return;
    }

    const now = this.ctx.currentTime;
    const powered = next.isPoweredOn ?? true;
    const af = computeCalibratedAfGain(next.afGainPct, next.audioEnabled, powered, next.isTransmitting);
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setTargetAtTime(af, now, 0.02);

    if (this.voiceMasterGain) {
      const voiceAf = computeVoiceBulletinAfGain(
        next.afGainPct,
        next.audioEnabled,
        powered,
        next.isTransmitting
      );
      this.voiceMasterGain.gain.cancelScheduledValues(now);
      this.voiceMasterGain.gain.setTargetAtTime(voiceAf, now, 0.02);
    }

    if (this.sidetoneGain) {
      const side = computeSidetoneGain(next.afGainPct, next.audioEnabled, powered) * (next.sidetoneGainScale ?? 1.0);
      this.sidetoneGain.gain.setTargetAtTime(side, now, 0.015);
    }

    const voiceParams = computeRadioVoiceFilterParams(next.mode, next.filterWidthKhz);
    if (this.rxHighpassFilter) {
      this.rxHighpassFilter.frequency.setTargetAtTime(voiceParams.highpassHz, now, 0.025);
      this.rxHighpassFilter.Q.setTargetAtTime(voiceParams.highpassQ, now, 0.025);
    }
    this.bandpassFilter.frequency.setTargetAtTime(voiceParams.bandpassCenterHz, now, 0.025);
    this.bandpassFilter.Q.setTargetAtTime(voiceParams.bandpassQ, now, 0.025);
    if (this.rxLowpassFilter) {
      this.rxLowpassFilter.frequency.setTargetAtTime(voiceParams.lowpassHz, now, 0.025);
      this.rxLowpassFilter.Q.setTargetAtTime(voiceParams.lowpassQ, now, 0.025);
    }
    if (this.rxPresenceFilter) {
      this.rxPresenceFilter.frequency.setTargetAtTime(voiceParams.presenceFreqHz, now, 0.025);
      this.rxPresenceFilter.Q.setTargetAtTime(voiceParams.presenceQ, now, 0.025);
      this.rxPresenceFilter.gain.setTargetAtTime(voiceParams.presenceGainDb, now, 0.025);
    }
    if (this.rxVoiceShaper) {
      this.rxVoiceShaper.curve =
        voiceParams.voiceSaturationAmount > 0
          ? createDiodeSaturationCurve(voiceParams.voiceSaturationAmount)
          : null;
    }

    if (next.notchPct <= 0) {
      this.notchFilter.Q.setTargetAtTime(0.001, now, 0.03);
      this.notchFilter.frequency.setTargetAtTime(18000, now, 0.03);
    } else {
      this.notchFilter.Q.setTargetAtTime(14, now, 0.03);
      this.notchFilter.frequency.setTargetAtTime(300 + (next.notchPct / 100) * 2500, now, 0.03);
    }

    const rxProfile = computeAntennaPropagationRxProfile({
      noiseFloorDbm: next.noiseFloorDbm,
      antennaNoiseRejectionDb: next.antennaNoiseRejectionDb ?? 0,
      antennaBandResonant: next.antennaBandResonant ?? true,
      swr: next.antennaSwr ?? 1.2,
      antennaForwardGainDbi: next.antennaForwardGainDbi ?? 2.0,
      kIndex: next.kIndex ?? 2,
      auroraActive: next.auroraActive ?? false,
      propagationRating: next.propagationRating ?? 'Good',
      sporadicE: next.sporadicE ?? false,
    });

    const rfScale = 0.25 + (next.rfGainPct / 100) * 1.1;
    const nrAttenuation = 1 - (next.noiseReductionPct / 100) * 0.8;
    const modeHissBoost = next.mode === 'FM' ? 1.35 : next.mode === 'CW' ? 0.75 : 0.95;
    // Authentic HF receiver AGC noise settling: strong QSOs gently soften the hiss by ~2-6 dB
    // while keeping continuous band white noise and atmospheric QRN alive underneath every QSO
    const { noiseDuck, impulseDuck } = computeRxNoiseAgcDuckFactor({
      bestSignalInPassband: next.bestSignalInPassband,
      bestSignalSnrDb: next.bestSignalSnrDb,
      isVoiceBulletinPlaying: Boolean(this.voiceBulletinSrc && this.voiceBulletinAudible),
    });
    const targetNoise = powered
      ? 0.16 * rfScale * nrAttenuation * rxProfile.qrnNoiseScale * modeHissBoost * noiseDuck
      : 0;
    this.noiseGain.gain.setTargetAtTime(targetNoise, now, 0.05);

    const nbParams = computeNoiseBlankerParams(next.noiseBlankerPct);
    if (this.noiseBlankerShaper) {
      this.noiseBlankerShaper.curve = createNoiseBlankerCurve(nbParams.pct);
    }
    if (this.impulseGain) {
      const targetImpulse = powered
        ? 0.2 * rfScale * rxProfile.qrnImpulseScale * nbParams.impulseAttenuation * impulseDuck
        : 0;
      this.impulseGain.gain.setTargetAtTime(targetImpulse, now, 0.03);
    }
  }

  public getDiagnostics() {
    const nb = computeNoiseBlankerParams(this.currentParams.noiseBlankerPct);
    const voiceParams = computeRadioVoiceFilterParams(
      this.currentParams.mode,
      this.currentParams.filterWidthKhz
    );
    const rxProfile = computeAntennaPropagationRxProfile({
      noiseFloorDbm: this.currentParams.noiseFloorDbm,
      antennaNoiseRejectionDb: this.currentParams.antennaNoiseRejectionDb ?? 0,
      antennaBandResonant: this.currentParams.antennaBandResonant ?? true,
      swr: this.currentParams.antennaSwr ?? 1.2,
      antennaForwardGainDbi: this.currentParams.antennaForwardGainDbi ?? 2.0,
      kIndex: this.currentParams.kIndex ?? 2,
      auroraActive: this.currentParams.auroraActive ?? false,
      propagationRating: this.currentParams.propagationRating ?? 'Good',
      sporadicE: this.currentParams.sporadicE ?? false,
    });
    return {
      hasContext: Boolean(this.ctx),
      contextState: this.ctx?.state ?? 'uninitialized',
      afGainPct: this.currentParams.afGainPct,
      audioEnabled: this.currentParams.audioEnabled,
      masterGain: this.masterGain?.gain.value ?? 0,
      sidetoneGain: this.sidetoneGain?.gain.value ?? 0,
      noiseGain: this.noiseGain?.gain.value ?? 0,
      impulseGain: this.impulseGain?.gain.value ?? 0,
      effectiveNoiseFloorDbm: rxProfile.effectiveNoiseFloorDbm,
      rxSensitivityGain: rxProfile.rxSensitivityGain,
      rxMismatchAttenuation: rxProfile.rxMismatchAttenuation,
      txAudioDrive: this.currentParams.txAudioDrive ?? 1.0,
      sidetoneGainScale: this.currentParams.sidetoneGainScale ?? 1.0,
      antennaSwr: this.currentParams.antennaSwr ?? 1.2,
      antennaBandResonant: this.currentParams.antennaBandResonant ?? true,
      propagationRating: this.currentParams.propagationRating ?? 'Good',
      rxHighpassHz: voiceParams.highpassHz,
      rxLowpassHz: voiceParams.lowpassHz,
      rxPresenceGainDb: voiceParams.presenceGainDb,
      voiceShaperActive: voiceParams.voiceSaturationAmount > 0,
      noiseBlankerPct: nb.pct,
      noiseBlankerActive: nb.active,
      noiseBlankerThreshold: nb.gateThreshold,
    };
  }

  public async startMicrophone(
    onMicLevel: (db: number, alcPct: number) => void,
    onPcmFrame: (pcm16Base64: string, sampleRate: number, rms: number) => void,
    options?: { shouldContinue?: () => boolean; onInterrupted?: () => void }
  ): Promise<{ ok: boolean; error?: string }> {
    this.onMicLevel = onMicLevel;
    this.onPcmFrame = onPcmFrame;
    this.onMicInterrupted = options?.onInterrupted;

    if (!this.currentParams.isTransmitting || (options?.shouldContinue && !options.shouldContinue())) {
      this.stopMicrophone();
      return { ok: false, error: 'Microphone capture blocked while receiving (RX)' };
    }

    if (this.micActive && this.micStream) {
      return { ok: true };
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return { ok: false, error: 'Microphone API unavailable in this browser context' };
    }

    const requestId = ++this.micRequestId;

    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
      } catch (constraintErr) {
        const errName = constraintErr instanceof Error ? constraintErr.name : undefined;
        if (!isRetryableMicConstraintError(errName)) {
          throw constraintErr;
        }
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }

      const stillValid =
        requestId === this.micRequestId &&
        this.currentParams.isTransmitting &&
        (!options?.shouldContinue || options.shouldContinue());

      if (!stillValid) {
        stream.getTracks().forEach((t) => t.stop());
        return { ok: false, error: 'PTT released before microphone stream initialized' };
      }

      const ctx = this.ensureContext();
      if (!ctx) {
        stream.getTracks().forEach((t) => t.stop());
        return { ok: false, error: 'Web Audio unavailable' };
      }
      if (shouldUnlockAudioState(ctx.state)) {
        try {
          await ctx.resume();
        } catch {
          // Proceed; processor will start once user audio context runs
        }
      }

      this.micStream = stream;
      for (const track of stream.getTracks()) {
        track.onended = () => {
          if (this.micStream === stream) {
            this.stopMicrophone();
            this.onMicInterrupted?.();
          }
        };
      }

      this.micSource = ctx.createMediaStreamSource(stream);
      this.micProcessor = ctx.createScriptProcessor(2048, 1, 1);

      const targetRate = 16000;

      this.micProcessor.onaudioprocess = (ev) => {
        if (!this.micActive || !this.currentParams.isTransmitting || this.currentParams.isPoweredOn === false) {
          return;
        }
        const input = ev.inputBuffer.getChannelData(0);
        const processed = processTxMicFrame(
          input,
          ctx.sampleRate,
          this.currentParams.compressionPct ?? 5,
          targetRate,
          this.currentParams.txAudioDrive ?? 1.0
        );
        this.onMicLevel?.(processed.db, processed.alcPct);

        const bytes = new Uint8Array(processed.pcm16.buffer);
        let binary = '';
        for (let i = 0; i < bytes.byteLength; i++) {
          binary += String.fromCharCode(bytes[i]);
        }
        this.onPcmFrame?.(btoa(binary), targetRate, processed.rms);
      };

      const silent = ctx.createGain();
      silent.gain.value = 0;
      this.micSilentGain = silent;
      this.micSource.connect(this.micProcessor);
      if (this.txAnalyser) {
        this.micMonitorGain = ctx.createGain();
        this.micMonitorGain.gain.value = 1.0;
        this.micSource.connect(this.micMonitorGain);
        this.micMonitorGain.connect(this.txAnalyser);
      }
      this.micProcessor.connect(silent);
      silent.connect(ctx.destination);

      this.micActive = true;
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Microphone permission denied',
      };
    }
  }

  public stopMicrophone() {
    this.micRequestId += 1;
    this.micActive = false;
    if (this.micProcessor) {
      this.micProcessor.onaudioprocess = null;
      this.micProcessor.disconnect();
    }
    this.micSource?.disconnect();
    this.micMonitorGain?.disconnect();
    this.micSilentGain?.disconnect();
    this.micStream?.getTracks().forEach((t) => {
      t.onended = null;
      t.stop();
    });
    this.micProcessor = null;
    this.micSource = null;
    this.micMonitorGain = null;
    this.micSilentGain = null;
    this.micStream = null;
  }

  public playIncomingVoipPcm(params: {
    pcm16Base64: string;
    sampleRate: number;
    snrDb: number;
    auroraFlutter: number;
    freqOffsetHz: number;
    inPassband: boolean;
    rxSensitivityGain?: number;
  }) {
    if (
      !this.currentParams.audioEnabled ||
      this.currentParams.isPoweredOn === false ||
      this.currentParams.isTransmitting ||
      !params.inPassband
    ) {
      return;
    }
    const ctx = this.ensureContext();
    if (!ctx || !this.bandpassFilter || ctx.state !== 'running') return;

    const binary = atob(params.pcm16Base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const int16 = new Int16Array(bytes.buffer);
    if (int16.length === 0) return;

    const rxScale =
      params.rxSensitivityGain ??
      computeAntennaPropagationRxProfile({
        noiseFloorDbm: this.currentParams.noiseFloorDbm,
        antennaNoiseRejectionDb: this.currentParams.antennaNoiseRejectionDb ?? 0,
        antennaBandResonant: this.currentParams.antennaBandResonant ?? true,
        swr: this.currentParams.antennaSwr ?? 1.2,
        antennaForwardGainDbi: this.currentParams.antennaForwardGainDbi ?? 2.0,
        kIndex: this.currentParams.kIndex ?? 2,
        auroraActive: this.currentParams.auroraActive ?? false,
        propagationRating: this.currentParams.propagationRating ?? 'Good',
        sporadicE: this.currentParams.sporadicE ?? false,
      }).rxSensitivityGain;

    const float32 = normalizeIncomingRxVoipFrame(int16, params.snrDb, params.auroraFlutter, rxScale);
    const nbResult = applyNoiseBlankerBuffer(float32, this.currentParams.noiseBlankerPct);
    const buffer = ctx.createBuffer(1, nbResult.output.length, params.sampleRate || 16000);
    buffer.getChannelData(0).set(nbResult.output);

    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const detuneCents = Math.max(-600, Math.min(600, params.freqOffsetHz * 0.35));
    src.detune.value = detuneCents;

    src.connect(this.noiseBlankerShaper ?? this.rxHighpassFilter ?? this.bandpassFilter);
    src.onended = () => {
      src.disconnect();
    };

    const now = ctx.currentTime;
    if (this.nextPlaybackTime < now || this.nextPlaybackTime > now + 0.35) {
      this.nextPlaybackTime = now + 0.02;
    }
    src.start(this.nextPlaybackTime);
    this.nextPlaybackTime += buffer.duration;
    this.rxSignalActiveUntilMs = Math.max(
      this.rxSignalActiveUntilMs,
      Date.now() + Math.round(buffer.duration * 1000) + 120
    );
  }

  public getToneTelemetry() {
    const now = Date.now();
    if (this.activeCwPlayback && now <= this.activeCwPlayback.endMs) {
      const elapsed = Math.max(0, now - this.activeCwPlayback.startMs);
      const segs = this.activeCwPlayback.segs;
      let lo = 0;
      let hi = segs.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (segs[mid].endOffsetMs < elapsed) lo = mid + 1;
        else hi = mid;
      }
      const cur = segs[lo] ?? segs[segs.length - 1];
      return {
        mode: 'CW' as const,
        markActive: cur ? cur.on : true,
        freqHz: this.toneTelemetry.freqHz || 720,
      };
    }
    if (this.activeRttyPlayback && now <= this.activeRttyPlayback.endMs) {
      const elapsed = Math.max(0, now - this.activeRttyPlayback.startMs);
      const segs = this.activeRttyPlayback.segs;
      // Binary search current FSK bit segment
      let lo = 0;
      let hi = segs.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (segs[mid].endOffsetMs < elapsed) lo = mid + 1;
        else hi = mid;
      }
      const cur = segs[lo] ?? segs[segs.length - 1];
      return {
        mode: this.activeRttyPlayback.mode,
        markActive: cur ? cur.isMark : true,
        freqHz: cur ? cur.freqHz : 2125,
      };
    }
    if (this.activeFt8Playback && now <= this.activeFt8Playback.endMs) {
      const elapsed = Math.max(0, now - this.activeFt8Playback.startMs);
      const symIdx = Math.min(
        this.activeFt8Playback.tones.length - 1,
        Math.floor(elapsed / Math.max(1, this.activeFt8Playback.symbolMs))
      );
      const toneIdx = this.activeFt8Playback.tones[symIdx] ?? 0;
      return {
        mode: 'FT8' as const,
        markActive: true,
        freqHz: this.activeFt8Playback.baseFreqHz + toneIdx * FT8_TONE_SPACING_HZ,
      };
    }
    if (this.activeSstvPlayback && now <= this.activeSstvPlayback.endMs) {
      const rawElapsed = Math.max(0, now - this.activeSstvPlayback.startMs);
      const elapsed = this.activeSstvPlayback.loop
        ? rawElapsed % Math.max(1000, this.activeSstvPlayback.loopDurationMs)
        : rawElapsed;
      // Exact VIS header timing: 0..300ms 1900Hz, 300..310ms 1200Hz, 310..610ms 1900Hz, 610..910ms VIS bits/sync, >910ms scanlines
      let freqHz = 1900;
      if (elapsed < 300) freqHz = 1900;
      else if (elapsed < 310) freqHz = 1200;
      else if (elapsed < 610) freqHz = 1900;
      else if (elapsed < 640 || (elapsed >= 880 && elapsed < 910)) freqHz = 1200;
      else if (elapsed < 880) freqHz = Math.floor((elapsed - 640) / 30) % 2 === 0 ? 1100 : 1300;
      else freqHz = 1900 + Math.round(320 * Math.sin(elapsed * 0.015));
      return {
        mode: 'SSTV' as const,
        markActive: true,
        freqHz,
      };
    }
    if (now > this.toneTelemetry.activeUntilMs) {
      return { mode: 'IDLE' as const, markActive: true, freqHz: 0 };
    }
    return {
      mode: this.toneTelemetry.mode,
      markActive: this.toneTelemetry.markActive,
      freqHz: this.toneTelemetry.freqHz,
    };
  }

  /**
   * Reads live Web Audio FFT spectrum across 0..maxAudioHz (in dBFS) without allocations.
   */
  public getBasebandSpectrum(targetBins = 96, maxAudioHz = 3600): {
    active: boolean;
    isTx: boolean;
    binsDb: Float32Array;
    maxAudioHz: number;
  } {
    if (this.basebandBinsScratch.length !== targetBins) {
      this.basebandBinsScratch = new Float32Array(targetBins);
    }
    const ctx = this.ctx;
    const isTx = this.currentParams.isTransmitting;
    const analyser = isTx ? this.txAnalyser : this.rxAnalyser;

    if (
      !ctx ||
      ctx.state !== 'running' ||
      !analyser ||
      !this.fftScratch ||
      !shouldSampleBasebandSpectrum(
        isTx,
        Date.now(),
        Math.max(this.rxSignalActiveUntilMs, this.voiceBulletinActiveUntilMs)
      )
    ) {
      this.basebandBinsScratch.fill(-120);
      return { active: false, isTx, binsDb: this.basebandBinsScratch, maxAudioHz };
    }

    if (this.fftScratch.length !== analyser.frequencyBinCount) {
      this.fftScratch = new Float32Array(analyser.frequencyBinCount);
    }
    analyser.getFloatFrequencyData(this.fftScratch as Float32Array<ArrayBuffer>);

    const hzPerBin = ctx.sampleRate / analyser.fftSize;
    for (let i = 0; i < targetBins; i++) {
      const f0 = (i / targetBins) * maxAudioHz;
      const f1 = ((i + 1) / targetBins) * maxAudioHz;
      const k0 = Math.max(1, Math.floor(f0 / hzPerBin));
      const k1 = Math.min(this.fftScratch.length - 1, Math.max(k0, Math.ceil(f1 / hzPerBin)));
      let peakDb = -120;
      for (let k = k0; k <= k1; k++) {
        const val = this.fftScratch[k];
        if (Number.isFinite(val) && val > peakDb) {
          peakDb = val;
        }
      }
      this.basebandBinsScratch[i] = peakDb;
    }

    return {
      active: true,
      isTx,
      binsDb: this.basebandBinsScratch,
      maxAudioHz,
    };
  }

  /**
   * Samples live receiver audio/white-noise RMS level in dBFS (-55..-1 dB) from rxAnalyser.
   * Returns null if Web Audio is not yet running or transceiver is transmitting / powered off.
   */
  public getRxAudioLevelDb(): number | null {
    const ctx = this.ctx;
    const analyser = this.rxAnalyser;
    if (
      !ctx ||
      ctx.state !== 'running' ||
      !analyser ||
      this.currentParams.isTransmitting ||
      !(this.currentParams.isPoweredOn ?? true)
    ) {
      return null;
    }

    const len = analyser.fftSize;
    if (!this.timeScratch || this.timeScratch.length !== len) {
      this.timeScratch = new Float32Array(len);
    }
    analyser.getFloatTimeDomainData(this.timeScratch as Float32Array<ArrayBuffer>);

    let sumSq = 0;
    for (let i = 0; i < len; i++) {
      const s = this.timeScratch[i];
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / len);
    if (!Number.isFinite(rms) || rms <= 0.00005) {
      return null;
    }

    const db = Math.max(-55, Math.min(-1, 20 * Math.log10(rms)));
    return Number(db.toFixed(1));
  }

  /**
   * Samples live transmit audio RMS level in dBFS (-55..-0.5 dB) from txAnalyser
   * (fed directly by both live PTT microphone monitor and digital TX sidetone oscillators).
   */
  public getTxAudioLevelDb(): number | null {
    const ctx = this.ctx;
    const analyser = this.txAnalyser;
    if (
      !ctx ||
      ctx.state !== 'running' ||
      !analyser ||
      !this.currentParams.isTransmitting ||
      !(this.currentParams.isPoweredOn ?? true)
    ) {
      return null;
    }

    const len = analyser.fftSize;
    if (!this.timeScratch || this.timeScratch.length !== len) {
      this.timeScratch = new Float32Array(len);
    }
    analyser.getFloatTimeDomainData(this.timeScratch as Float32Array<ArrayBuffer>);

    let sumSq = 0;
    for (let i = 0; i < len; i++) {
      const s = this.timeScratch[i];
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / len);
    if (!Number.isFinite(rms) || rms <= 0.00015) {
      return null;
    }

    const db = Math.max(-55, Math.min(-0.5, 20 * Math.log10(rms)));
    return Number(db.toFixed(1));
  }

  private clearContinuousLoop() {
    if (this.continuousLoopTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(this.continuousLoopTimer);
      this.continuousLoopTimer = null;
    }
  }

  private stopActiveToneNodes() {
    this.toneSequenceEpoch += 1;
    this.toneTelemetry = { mode: 'IDLE', markActive: true, freqHz: 0, activeUntilMs: 0 };
    this.activeRttyPlayback = null;
    this.activeCwPlayback = null;
    this.activeFt8Playback = null;
    this.activeSstvPlayback = null;
    if (!this.currentParams.isTransmitting) {
      this.rxSignalActiveUntilMs = 0;
    }
    if (this.activeToneGain && this.ctx) {
      try {
        this.activeToneGain.gain.cancelScheduledValues(this.ctx.currentTime);
        this.activeToneGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.004);
      } catch {
        // Ignore already-stopped node errors
      }
    }
    if (this.activeToneOsc) {
      this.activeToneOsc.onended = null;
      try {
        this.activeToneOsc.stop(this.ctx ? this.ctx.currentTime + 0.02 : undefined);
      } catch {
        // Ignore already-stopped oscillator
      }
    }
    if (this.activeToneBufferSrc) {
      this.activeToneBufferSrc.onended = null;
      try {
        this.activeToneBufferSrc.stop(this.ctx ? this.ctx.currentTime + 0.02 : undefined);
      } catch {
        // Ignore already-stopped source
      }
    }
    this.activeToneOsc = null;
    this.activeToneGain = null;
    this.activeToneBufferSrc = null;
  }

  public stopMorseSequence() {
    this.clearContinuousLoop();
    this.stopActiveToneNodes();
  }

  /**
   * Samples instantaneous pre-AGC normalized speech modulation envelope (0..1) of the currently
   * playing AI voice channel (20m ARRL, 40m QSO, 80m ARRL) for live SSB RF/S-meter deflection.
   * Returns null when no voice bulletin is actively playing or Web Audio is not running.
   */
  public getVoiceBulletinEnvelope(): number | null {
    const ctx = this.ctx;
    const analyser = this.voiceBulletinAnalyser;
    if (
      !ctx ||
      ctx.state !== 'running' ||
      !analyser ||
      !this.voiceBulletinSrc ||
      this.currentParams.isTransmitting ||
      !(this.currentParams.isPoweredOn ?? true)
    ) {
      return null;
    }

    const len = analyser.fftSize;
    if (!this.voiceEnvScratch || this.voiceEnvScratch.length !== len) {
      this.voiceEnvScratch = new Float32Array(len);
    }
    analyser.getFloatTimeDomainData(this.voiceEnvScratch as Float32Array<ArrayBuffer>);

    let sumSq = 0;
    for (let i = 0; i < len; i++) {
      const s = this.voiceEnvScratch[i];
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / len);
    if (!Number.isFinite(rms) || rms <= 0.0005) {
      return 0;
    }
    const db = 20 * Math.log10(rms);
    return Math.max(0, Math.min(1, (db + 46) / 34));
  }

  public stopRxVoiceBulletin() {
    this.voiceBulletinEpoch += 1;
    this.voiceBulletinActiveUntilMs = 0;
    if (this.voiceBulletinGain && this.ctx) {
      try {
        this.voiceBulletinGain.gain.cancelScheduledValues(this.ctx.currentTime);
        this.voiceBulletinGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.012);
      } catch {
        // Ignore already-stopped node errors
      }
    }
    if (this.voiceBulletinSrc) {
      this.voiceBulletinSrc.onended = null;
      try {
        this.voiceBulletinSrc.stop(this.ctx ? this.ctx.currentTime + 0.03 : undefined);
      } catch {
        // Ignore already-stopped source errors
      }
      try {
        this.voiceBulletinSrc.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    }
    this.voiceBulletinSrc = null;
    this.voiceBulletinGain = null;
    this.voiceBulletinAudible = false;
    this.updateParams(this.currentParams);
  }

  public setRxVoiceBulletinParams(gainLevel: number, freqOffsetHz = 0) {
    if (!this.ctx) return;
    if (this.voiceBulletinGain) {
      const clamped = Math.max(0, Math.min(2.45, Number.isFinite(gainLevel) ? gainLevel : 0));
      const nowAudible = clamped > 0.01;
      this.voiceBulletinGain.gain.setTargetAtTime(clamped, this.ctx.currentTime, 0.04);
      if (nowAudible !== this.voiceBulletinAudible) {
        this.voiceBulletinAudible = nowAudible;
        this.updateParams(this.currentParams);
      }
    }
    if (this.voiceBulletinSrc) {
      // Keep SSB detune subtle (+/-35 cents) so tuning offsets never shift male voices into female pitch or vice versa
      const detuneCents = Math.max(-35, Math.min(35, freqOffsetHz * 0.02));
      this.voiceBulletinSrc.detune.setTargetAtTime(detuneCents, this.ctx.currentTime, 0.04);
    }
  }

  /**
   * Decodes and plays a WAV AI voice broadcast/QSO through a warm, loud, crystal-clear wide-SSB
   * voice path (95-3800 Hz -> Presence -> Laptop Voice Gain -> Voice Compressor -> Master Limiter)
   * with authentic HF AGC quieting so continuous band static stays audible underneath every QSO.
   */
  public async playRxVoiceBulletin(
    wavArrayBuffer: ArrayBuffer,
    gainLevel = 1.15,
    freqOffsetHz = 0,
    onEnded?: () => void
  ): Promise<boolean> {
    this.stopRxVoiceBulletin();
    const epoch = this.voiceBulletinEpoch;
    if (
      this.currentParams.isPoweredOn === false ||
      !this.currentParams.audioEnabled ||
      this.currentParams.isTransmitting ||
      this.currentParams.afGainPct <= 0
    ) {
      return false;
    }
    const ctx = this.ensureContext();
    if (!ctx) return false;

    if (shouldUnlockAudioState(ctx.state)) {
      const running = await this.resumeContextWithTimeout(ctx, 550);
      this.notifyRunningState();
      if (!running) {
        return false;
      }
    }
    if (epoch !== this.voiceBulletinEpoch || ctx.state !== 'running') {
      return false;
    }

    let decoded: AudioBuffer;
    try {
      decoded = await ctx.decodeAudioData(wavArrayBuffer.slice(0));
    } catch {
      return false;
    }
    if (!Number.isFinite(decoded.duration) || decoded.duration <= 0.05) {
      return false;
    }

    const postDecodeParams = this.currentParams;
    if (
      epoch !== this.voiceBulletinEpoch ||
      postDecodeParams.isPoweredOn === false ||
      !postDecodeParams.audioEnabled ||
      postDecodeParams.isTransmitting ||
      postDecodeParams.afGainPct <= 0
    ) {
      return false;
    }

    const src = ctx.createBufferSource();
    src.buffer = decoded;
    // Clamp detune to +/-35 cents max so male/female vocal register is always preserved faithfully
    src.detune.value = Math.max(-35, Math.min(35, freqOffsetHz * 0.02));

    // Dedicated warm wide-SSB voice filter (95 Hz HPF -> 3800 Hz LPF -> +2.2 dB @ 1850 Hz clarity)
    // preserves full human vocal warmth, breath, and consonant clarity cleanly above band noise.
    const voiceHp = ctx.createBiquadFilter();
    voiceHp.type = 'highpass';
    voiceHp.frequency.value = 95;
    voiceHp.Q.value = 0.65;

    const voiceLp = ctx.createBiquadFilter();
    voiceLp.type = 'lowpass';
    voiceLp.frequency.value = 3800;
    voiceLp.Q.value = 0.65;

    const voicePresence = ctx.createBiquadFilter();
    voicePresence.type = 'peaking';
    voicePresence.frequency.value = 1850;
    voicePresence.Q.value = 0.85;
    voicePresence.gain.value = 2.6;

    const gain = ctx.createGain();
    const clampedGain = Math.max(0.1, Math.min(2.45, gainLevel));
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(clampedGain, now + 0.03);

    // Ensure voiceMasterGain is audibly open right at playback start so first syllables are never muted
    const targetVoiceAf = computeVoiceBulletinAfGain(
      postDecodeParams.afGainPct,
      postDecodeParams.audioEnabled,
      postDecodeParams.isPoweredOn ?? true,
      false
    );
    if (targetVoiceAf <= 0) {
      return false;
    }
    if (this.voiceMasterGain) {
      this.voiceMasterGain.gain.cancelScheduledValues(now);
      this.voiceMasterGain.gain.setValueAtTime(targetVoiceAf, now);
    }

    // Route directly through dedicated voiceMasterGain -> masterLimiter (bypassing steep QRN AF taper & rxAgcCompressor)
    const dest = this.voiceMasterGain ?? this.masterGain ?? ctx.destination;

    src.connect(voiceHp);
    voiceHp.connect(voiceLp);
    voiceLp.connect(voicePresence);
    voicePresence.connect(gain);
    gain.connect(dest);
    if (this.rxAnalyser) {
      gain.connect(this.rxAnalyser);
    }
    if (this.voiceBulletinAnalyser) {
      gain.connect(this.voiceBulletinAnalyser);
    }

    this.voiceBulletinSrc = src;
    this.voiceBulletinGain = gain;
    this.voiceBulletinAudible = clampedGain > 0.01;
    this.voiceBulletinActiveUntilMs = Date.now() + Math.round(decoded.duration * 1000) + 150;
    this.updateParams(this.currentParams);

    src.onended = () => {
      const stillCurrent = this.voiceBulletinSrc === src && epoch === this.voiceBulletinEpoch;
      if (this.voiceBulletinSrc === src) {
        this.voiceBulletinSrc = null;
        this.voiceBulletinGain = null;
        this.voiceBulletinAudible = false;
        this.voiceBulletinActiveUntilMs = 0;
        this.updateParams(this.currentParams);
      }
      try {
        src.disconnect();
        voiceHp.disconnect();
        voiceLp.disconnect();
        voicePresence.disconnect();
        gain.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      if (stillCurrent) {
        onEnded?.();
      }
    };

    src.start(now + 0.02);
    return true;
  }

  private scheduleTimedSequence(
    run: (ctx: AudioContext, dest: AudioNode) => void,
    isSidetone: boolean
  ) {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const epoch = this.toneSequenceEpoch;
    const execute = () => {
      if (epoch !== this.toneSequenceEpoch) return;
      const dest = isSidetone
        ? this.sidetoneGain ?? ctx.destination
        : this.rxHighpassFilter ?? this.bandpassFilter ?? this.masterGain ?? ctx.destination;
      run(ctx, dest);
    };

    if (shouldUnlockAudioState(ctx.state)) {
      void ctx.resume().then(execute).catch(() => {});
    } else {
      execute();
    }
  }

  /**
   * Plays synthesized CW Morse sidetone (on TX) or RX station audio with click-free 5 ms shaped keying.
   */
  public playMorseSequence(
    text: string,
    wpm: number,
    pitchHz = 720,
    gainLevel = 0.28,
    isSidetone = false
  ) {
    const timeline = morseTimeline(text, wpm);
    if (timeline.length === 0) return;

    this.stopMorseSequence();
    this.scheduleTimedSequence((ctx, dest) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = pitchHz;
      g.gain.value = 0;

      osc.connect(g);
      g.connect(dest);

      this.activeToneOsc = osc;
      this.activeToneGain = g;

      let t = ctx.currentTime + 0.02;
      const startT = t;
      let totalMs = 0;
      const indexedSegs: Array<{ endOffsetMs: number; on: boolean }> = [];
      g.gain.setValueAtTime(0, startT);

      for (const ev of timeline) {
        const dur = ev.durationMs / 1000;
        const rampSec = Math.min(0.005, dur * 0.25);
        if (ev.on) {
          g.gain.setValueAtTime(0, t);
          g.gain.linearRampToValueAtTime(gainLevel, t + rampSec);
          g.gain.setValueAtTime(gainLevel, Math.max(t + rampSec, t + dur - rampSec));
          g.gain.linearRampToValueAtTime(0, t + dur);
        } else {
          g.gain.setValueAtTime(0, t);
        }
        t += dur;
        totalMs += ev.durationMs;
        indexedSegs.push({ endOffsetMs: totalMs, on: ev.on });
      }
      g.gain.setValueAtTime(0, t);

      const nowMs = Date.now() + 20;
      this.activeCwPlayback = {
        startMs: nowMs,
        endMs: nowMs + totalMs + 80,
        segs: indexedSegs,
      };
      this.toneTelemetry = {
        mode: 'CW',
        markActive: true,
        freqHz: pitchHz,
        activeUntilMs: nowMs + totalMs + 80,
      };
      if (!isSidetone) {
        this.rxSignalActiveUntilMs = Math.max(this.rxSignalActiveUntilMs, nowMs + totalMs + 80);
      }

      osc.onended = () => {
        if (this.activeToneOsc === osc) {
          this.activeToneOsc = null;
          this.activeToneGain = null;
          this.activeCwPlayback = null;
          this.toneTelemetry = { mode: 'IDLE', markActive: true, freqHz: 0, activeUntilMs: 0 };
        }
        osc.disconnect();
        g.disconnect();
      };
      osc.start(startT);
      osc.stop(t + 0.05);
    }, isSidetone);
  }

  /**
   * Plays authentic configurable FSK RTTY tone stream (start + 5 Baudot bits + 1.5 stop)
   * with smooth phase-continuous ~2.2 ms FSK transitions and shaped attack/release.
   */
  public playRttySequence(
    text: string,
    gainLevel = 0.18,
    isSidetone = false,
    config: Partial<RttyCodecConfig> = {},
    preserveLoop = false
  ) {
    const segs = rttyMarkSpaceTimeline(text, config);
    if (segs.length === 0) return;

    const { markHz } = getRttyMarkSpaceFreqs(config);
    if (preserveLoop) {
      this.stopActiveToneNodes();
    } else {
      this.stopMorseSequence();
    }
    this.scheduleTimedSequence((ctx, dest) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = markHz;
      g.gain.value = 0;
      osc.connect(g);
      g.connect(dest);

      this.activeToneOsc = osc;
      this.activeToneGain = g;

      let t = ctx.currentTime + 0.02;
      const startT = t;
      let totalMs = 0;
      const indexedSegs: Array<{ endOffsetMs: number; freqHz: number; isMark: boolean }> = [];
      g.gain.setValueAtTime(0, startT);
      g.gain.linearRampToValueAtTime(gainLevel, startT + 0.006);

      let prevFreqHz = segs[0]?.freqHz ?? markHz;
      osc.frequency.setValueAtTime(prevFreqHz, startT);

      for (const seg of segs) {
        const durSec = seg.durationMs / 1000;
        if (seg.freqHz !== prevFreqHz) {
          const rampSec = Math.min(0.0022, durSec * 0.18);
          osc.frequency.setValueAtTime(prevFreqHz, t);
          osc.frequency.linearRampToValueAtTime(seg.freqHz, t + rampSec);
          prevFreqHz = seg.freqHz;
        } else {
          osc.frequency.setValueAtTime(seg.freqHz, t);
        }
        totalMs += seg.durationMs;
        indexedSegs.push({ endOffsetMs: totalMs, freqHz: seg.freqHz, isMark: seg.isMark });
        t += durSec;
      }

      const nowMs = Date.now() + 20;
      this.activeRttyPlayback = {
        mode: 'RTTY',
        startMs: nowMs,
        endMs: nowMs + totalMs + 80,
        segs: indexedSegs,
      };
      this.toneTelemetry = {
        mode: 'RTTY',
        markActive: true,
        freqHz: markHz,
        activeUntilMs: nowMs + totalMs + 80,
      };
      if (!isSidetone) {
        this.rxSignalActiveUntilMs = Math.max(this.rxSignalActiveUntilMs, nowMs + totalMs + 80);
      }
      g.gain.setValueAtTime(gainLevel, Math.max(startT + 0.006, t - 0.006));
      g.gain.linearRampToValueAtTime(0, t + 0.004);

      osc.onended = () => {
        if (this.activeToneOsc === osc) {
          this.activeToneOsc = null;
          this.activeToneGain = null;
          this.activeRttyPlayback = null;
          this.toneTelemetry = { mode: 'IDLE', markActive: true, freqHz: 0, activeUntilMs: 0 };
        }
        osc.disconnect();
        g.disconnect();
      };
      osc.start(startT);
      osc.stop(t + 0.05);
    }, isSidetone);
  }

  /**
   * Plays authentic 6-unit JIS/Latin JTTY FSK tone stream (start + 6 data bits + 1.5 stop)
   * with smooth phase-continuous ~2.2 ms FSK transitions.
   */
  public playJttySequence(
    text: string,
    gainLevel = 0.18,
    isSidetone = false,
    config: Partial<JttyCodecConfig> = {},
    preserveLoop = false
  ) {
    const segs = jttyMarkSpaceTimeline(text, config);
    if (segs.length === 0) return;

    const { markHz } = getJttyMarkSpaceFreqs(config);
    if (preserveLoop) {
      this.stopActiveToneNodes();
    } else {
      this.stopMorseSequence();
    }
    this.scheduleTimedSequence((ctx, dest) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = markHz;
      g.gain.value = 0;
      osc.connect(g);
      g.connect(dest);

      this.activeToneOsc = osc;
      this.activeToneGain = g;

      let t = ctx.currentTime + 0.02;
      const startT = t;
      let totalMs = 0;
      const indexedSegs: Array<{ endOffsetMs: number; freqHz: number; isMark: boolean }> = [];
      g.gain.setValueAtTime(0, startT);
      g.gain.linearRampToValueAtTime(gainLevel, startT + 0.006);

      let prevFreqHz = segs[0]?.freqHz ?? markHz;
      osc.frequency.setValueAtTime(prevFreqHz, startT);

      for (const seg of segs) {
        const durSec = seg.durationMs / 1000;
        if (seg.freqHz !== prevFreqHz) {
          const rampSec = Math.min(0.0022, durSec * 0.18);
          osc.frequency.setValueAtTime(prevFreqHz, t);
          osc.frequency.linearRampToValueAtTime(seg.freqHz, t + rampSec);
          prevFreqHz = seg.freqHz;
        } else {
          osc.frequency.setValueAtTime(seg.freqHz, t);
        }
        totalMs += seg.durationMs;
        indexedSegs.push({ endOffsetMs: totalMs, freqHz: seg.freqHz, isMark: seg.isMark });
        t += durSec;
      }

      const nowMs = Date.now() + 20;
      this.activeRttyPlayback = {
        mode: 'JTTY',
        startMs: nowMs,
        endMs: nowMs + totalMs + 80,
        segs: indexedSegs,
      };
      this.toneTelemetry = {
        mode: 'JTTY',
        markActive: true,
        freqHz: markHz,
        activeUntilMs: nowMs + totalMs + 80,
      };
      if (!isSidetone) {
        this.rxSignalActiveUntilMs = Math.max(this.rxSignalActiveUntilMs, nowMs + totalMs + 80);
      }
      g.gain.setValueAtTime(gainLevel, Math.max(startT + 0.006, t - 0.006));
      g.gain.linearRampToValueAtTime(0, t + 0.004);

      osc.onended = () => {
        if (this.activeToneOsc === osc) {
          this.activeToneOsc = null;
          this.activeToneGain = null;
          this.activeRttyPlayback = null;
          this.toneTelemetry = { mode: 'IDLE', markActive: true, freqHz: 0, activeUntilMs: 0 };
        }
        osc.disconnect();
        g.disconnect();
      };
      osc.start(startT);
      osc.stop(t + 0.05);
    }, isSidetone);
  }

  /**
   * Plays authentic WSJT-X 8-GFSK FT8 tone sequence (79 symbols x 160 ms = 12.64 s,
   * 6.25 Hz spacing, BT=2.0 Gaussian pulse shaping) at exact playbackRate = 1.0.
   */
  public playFt8Sequence(
    tones: number[],
    baseFreqHz = 1250,
    gainLevel = 0.24,
    isSidetone = false,
    preserveLoop = false,
    onEnded?: () => void
  ) {
    if (tones.length === 0) return;

    if (preserveLoop) {
      this.stopActiveToneNodes();
    } else {
      this.stopMorseSequence();
    }
    this.scheduleTimedSequence((ctx, dest) => {
      const sampleRate = 24000;
      const pcm = synthesizeFt8AudioPcm(tones, baseFreqHz, sampleRate, FT8_SYMBOL_MS);
      const buffer = ctx.createBuffer(1, pcm.length, sampleRate);
      buffer.getChannelData(0).set(pcm);

      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = false; // Strictly single-shot: FT8 stops after every 12.64 s frame
      src.playbackRate.value = 1.0; // Strictly 1.0 so exact 6.25 Hz spacing & audio offset are preserved

      const g = ctx.createGain();
      const startT = ctx.currentTime + 0.02;
      g.gain.setValueAtTime(gainLevel, startT);

      src.connect(g);
      g.connect(dest);
      this.activeToneBufferSrc = src;
      this.activeToneGain = g;

      const totalMs = tones.length * FT8_SYMBOL_MS;
      const nowMs = Date.now() + 20;
      this.activeFt8Playback = {
        startMs: nowMs,
        endMs: nowMs + totalMs + 80,
        baseFreqHz,
        tones: tones.slice(),
        symbolMs: FT8_SYMBOL_MS,
      };
      this.toneTelemetry = {
        mode: 'FT8',
        markActive: true,
        freqHz: baseFreqHz + (tones[0] ?? 0) * FT8_TONE_SPACING_HZ,
        activeUntilMs: nowMs + totalMs + 80,
      };
      if (!isSidetone) {
        this.rxSignalActiveUntilMs = Math.max(this.rxSignalActiveUntilMs, nowMs + totalMs + 80);
      }

      src.onended = () => {
        const wasActive = this.activeToneBufferSrc === src;
        if (wasActive) {
          this.activeToneBufferSrc = null;
          this.activeToneGain = null;
          this.activeFt8Playback = null;
          this.toneTelemetry = { mode: 'IDLE', markActive: true, freqHz: 0, activeUntilMs: 0 };
        }
        src.disconnect();
        g.disconnect();
        if (wasActive) {
          onEnded?.();
        }
      };
      src.start(startT);
    }, isSidetone);
  }

  /**
   * Plays authentic BPSK31 (31.25 baud Varicode, 1000 Hz carrier, raised-cosine 180° phase reversals)
   * for DIGITAL mode at exact playbackRate = 1.0.
   */
  public playPsk31Sequence(
    text: string,
    carrierHz = PSK31_CARRIER_HZ,
    gainLevel = 0.24,
    isSidetone = false,
    preserveLoop = false
  ) {
    if (preserveLoop) {
      this.stopActiveToneNodes();
    } else {
      this.stopMorseSequence();
    }
    this.scheduleTimedSequence((ctx, dest) => {
      const sampleRate = 24000;
      const pcm = synthesizePsk31AudioPcm(text, carrierHz, sampleRate);
      const buffer = ctx.createBuffer(1, pcm.length, sampleRate);
      buffer.getChannelData(0).set(pcm);

      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = 1.0;

      const g = ctx.createGain();
      const startT = ctx.currentTime + 0.02;
      g.gain.setValueAtTime(gainLevel, startT);

      src.connect(g);
      g.connect(dest);
      this.activeToneBufferSrc = src;
      this.activeToneGain = g;

      const totalMs = Math.round((pcm.length / sampleRate) * 1000);
      const nowMs = Date.now() + 20;
      this.toneTelemetry = {
        mode: 'DIGITAL',
        markActive: true,
        freqHz: carrierHz,
        activeUntilMs: nowMs + totalMs + 80,
      };
      if (!isSidetone) {
        this.rxSignalActiveUntilMs = Math.max(this.rxSignalActiveUntilMs, nowMs + totalMs + 80);
      }

      src.onended = () => {
        if (this.activeToneBufferSrc === src) {
          this.activeToneBufferSrc = null;
          this.activeToneGain = null;
          this.toneTelemetry = { mode: 'IDLE', markActive: true, freqHz: 0, activeUntilMs: 0 };
        }
        src.disconnect();
        g.disconnect();
      };
      src.start(startT);
    }, isSidetone);
  }

  /**
   * Plays authentic image-derived SSTV audio (exact 910 ms 1900/1200/1100/1300 Hz VIS header +
   * mode-specific 1200 Hz sync & 1500..2300 Hz scanlines) strictly at playbackRate = 1.0 (zero pitch shift).
   */
  public playSstvSequenceFromRgb(
    rgb: Uint8Array,
    width: number,
    height: number,
    sstvMode: SstvModeId = 'Robot 36',
    durationMs = 2800,
    gainLevel = 0.2,
    isSidetone = false
  ) {
    this.stopMorseSequence();
    this.scheduleTimedSequence((ctx, dest) => {
      const sampleRate = 24000;
      const pcm = synthesizeSstvTxAudioPcm(rgb, width, height, sstvMode, durationMs, sampleRate);
      const buffer = ctx.createBuffer(1, pcm.length, sampleRate);
      buffer.getChannelData(0).set(pcm);

      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = 1.0; // Strictly 1.0 so VIS/sync/luminance Hz are never pitch-shifted

      const g = ctx.createGain();
      const now = ctx.currentTime + 0.02;
      g.gain.setValueAtTime(gainLevel, now);

      src.connect(g);
      g.connect(dest);
      this.activeToneBufferSrc = src;
      this.activeToneGain = g;

      const actualMs = Math.round((pcm.length / sampleRate) * 1000);
      const nowMs = Date.now() + 20;
      this.activeSstvPlayback = {
        startMs: nowMs,
        endMs: nowMs + actualMs + 80,
        loopDurationMs: actualMs,
        loop: false,
      };
      this.toneTelemetry = {
        mode: 'SSTV',
        markActive: true,
        freqHz: 1900,
        activeUntilMs: nowMs + actualMs + 80,
      };
      if (!isSidetone) {
        this.rxSignalActiveUntilMs = Math.max(this.rxSignalActiveUntilMs, nowMs + actualMs + 80);
      }

      src.onended = () => {
        if (this.activeToneBufferSrc === src) {
          this.activeToneBufferSrc = null;
          this.activeToneGain = null;
          this.activeSstvPlayback = null;
          this.toneTelemetry = { mode: 'IDLE', markActive: true, freqHz: 0, activeUntilMs: 0 };
        }
        src.disconnect();
        g.disconnect();
      };
      src.start(now);
    }, isSidetone);
  }

  /**
   * Plays fallback SSTV calibration + scanline sequence when no pixel array is supplied.
   */
  public playSstvSequence(durationMs = 2600, gainLevel = 0.16, isSidetone = false) {
    const empty = new Uint8Array(64 * 48 * 3);
    for (let i = 0; i < empty.length; i += 3) {
      empty[i] = 40;
      empty[i + 1] = 160;
      empty[i + 2] = 220;
    }
    this.playSstvSequenceFromRgb(empty, 64, 48, 'Robot 36', durationMs, gainLevel, isSidetone);
  }

  public playTuneTone(durationMs = 900) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 780;
    const now = ctx.currentTime;
    g.gain.setValueAtTime(0.001, now);
    g.gain.exponentialRampToValueAtTime(0.14, now + 0.05);
    g.gain.setValueAtTime(0.14, now + durationMs / 1000 - 0.08);
    g.gain.exponentialRampToValueAtTime(0.001, now + durationMs / 1000);
    osc.connect(g);
    g.connect(this.sidetoneGain ?? ctx.destination);
    osc.start(now);
    osc.stop(now + durationMs / 1000 + 0.02);
  }

  /**
   * Plays continuous TX sidetone when PTT/Hold/Spacebar is engaged in CW, RTTY, JTTY, SSTV, FT8, or DIGITAL (BPSK31) mode.
   */
  public startContinuousModeTxTone(
    mode: RadioMode,
    rttyConfig: Partial<RttyCodecConfig> = {},
    callsign = 'DX',
    options?: {
      jttyConfig?: Partial<JttyCodecConfig>;
      activeModuleTab?: WorkspaceModuleTab;
      teleprinterVariant?: 'RTTY' | 'JTTY';
      ft8AudioFreqHz?: number;
      sstvMode?: SstvModeId;
      qthGrid?: string;
      onSingleTxEnded?: () => void;
    }
  ) {
    if (mode !== 'CW' && mode !== 'RTTY' && mode !== 'SSTV' && mode !== 'FT8' && mode !== 'DIGITAL') {
      return;
    }

    this.stopMorseSequence();

    if (mode === 'CW') {
      this.scheduleTimedSequence((ctx, dest) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = 720;
        const now = ctx.currentTime + 0.01;
        g.gain.setValueAtTime(0, now);
        g.gain.linearRampToValueAtTime(0.28, now + 0.005);
        osc.connect(g);
        g.connect(dest);
        this.activeToneOsc = osc;
        this.activeToneGain = g;
        this.toneTelemetry = {
          mode: 'CW',
          markActive: true,
          freqHz: 720,
          activeUntilMs: Date.now() + 3600_000,
        };
        osc.onended = () => {
          osc.disconnect();
          g.disconnect();
        };
        osc.start(now);
      }, true);
      return;
    }

    if (mode === 'RTTY') {
      const isJttyActive =
        options?.activeModuleTab === 'jtty' ||
        (options?.activeModuleTab !== 'rtty' && options?.teleprinterVariant === 'JTTY');
      if (isJttyActive) {
        const jttyCfg = options.jttyConfig ?? {};
        const diddle = `RYRY DE ${callsign} カナ `;
        const segs = jttyMarkSpaceTimeline(diddle, jttyCfg);
        let loopMs = 0;
        for (const s of segs) loopMs += s.durationMs;
        const playBurst = () => {
          this.playJttySequence(diddle, 0.24, true, jttyCfg, true);
        };
        playBurst();
        if (typeof window !== 'undefined' && loopMs > 200) {
          this.continuousLoopTimer = window.setInterval(playBurst, Math.max(400, Math.round(loopMs + 40)));
        }
        return;
      }

      const diddle = `RYRYRY DE ${callsign} `;
      const segs = rttyMarkSpaceTimeline(diddle, rttyConfig);
      let loopMs = 0;
      for (const s of segs) loopMs += s.durationMs;
      const playBurst = () => {
        this.playRttySequence(diddle, 0.24, true, rttyConfig, true);
      };
      // Trigger immediately and loop cleanly while PTT stays held
      playBurst();
      if (typeof window !== 'undefined' && loopMs > 200) {
        this.continuousLoopTimer = window.setInterval(playBurst, Math.max(400, Math.round(loopMs + 40)));
      }
      return;
    }

    if (mode === 'SSTV') {
      const sstvMode = options?.sstvMode ?? 'Robot 36';
      const spec = SSTV_MODE_SPECS[sstvMode] ?? SSTV_MODE_SPECS['Robot 36'];
      this.scheduleTimedSequence((ctx, dest) => {
        const sampleRate = 24000;
        const pattern = generateSstvTestPattern('bars', SSTV_WIDTH, SSTV_HEIGHT);
        const pcm = synthesizeSstvTxAudioPcm(
          pattern,
          SSTV_WIDTH,
          SSTV_HEIGHT,
          sstvMode,
          spec.txSweepMs,
          sampleRate
        );
        const buffer = ctx.createBuffer(1, pcm.length, sampleRate);
        buffer.getChannelData(0).set(pcm);

        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.loop = true;
        src.playbackRate.value = 1.0; // Exact SSTV VIS/sync/video audio Hz with zero pitch shift

        const g = ctx.createGain();
        const now = ctx.currentTime + 0.01;
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(0.22, now + 0.02);

        src.connect(g);
        g.connect(dest);
        this.activeToneBufferSrc = src;
        this.activeToneGain = g;

        const actualMs = Math.round((pcm.length / sampleRate) * 1000);
        const nowMs = Date.now() + 10;
        this.activeSstvPlayback = {
          startMs: nowMs,
          endMs: nowMs + 3600_000,
          loopDurationMs: actualMs,
          loop: true,
        };
        this.toneTelemetry = {
          mode: 'SSTV',
          markActive: true,
          freqHz: 1900,
          activeUntilMs: nowMs + 3600_000,
        };
        src.onended = () => {
          src.disconnect();
          g.disconnect();
        };
        src.start(now);
      }, true);
      return;
    }

    if (mode === 'DIGITAL') {
      const grid = (options?.qthGrid || 'IO91').slice(0, 4).toUpperCase();
      const text = `CQ CQ DE ${callsign} ${grid} PSE K `;
      const loopMs = psk31DurationMs(text);
      const playPskBurst = () => {
        this.playPsk31Sequence(text, PSK31_CARRIER_HZ, 0.24, true, true);
      };
      playPskBurst();
      if (typeof window !== 'undefined' && loopMs > 200) {
        this.continuousLoopTimer = window.setInterval(playPskBurst, Math.max(500, loopMs + 80));
      }
      return;
    }

    // FT8 single-frame 8-GFSK transmission (79 symbols x 160 ms = 12.64 s); stops automatically after each transmission
    const grid = (options?.qthGrid || 'IO91').slice(0, 4).toUpperCase();
    const audioFreqHz = options?.ft8AudioFreqHz ?? 1250;
    const tones = encodeFt8Tones(`CQ ${callsign} ${grid}`);
    this.playFt8Sequence(tones, audioFreqHz, 0.24, true, false, options?.onSingleTxEnded);
  }

  public dispose() {
    this.stopMorseSequence();
    this.stopRxVoiceBulletin();
    this.stopMicrophone();
    this.noiseSource?.stop();
    this.impulseSource?.stop();
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close();
    }
    this.ctx = null;
    this.notifyRunningState();
  }
}
