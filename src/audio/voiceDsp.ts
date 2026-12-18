import { PropagationRating } from '../radio/physics';
import { RadioMode } from '../types/radio';

export interface RadioVoiceFilterParams {
  highpassHz: number;
  highpassQ: number;
  bandpassCenterHz: number;
  bandpassQ: number;
  lowpassHz: number;
  lowpassQ: number;
  presenceFreqHz: number;
  presenceGainDb: number;
  presenceQ: number;
  voiceSaturationAmount: number;
}

export interface AntennaPropagationRxParams {
  noiseFloorDbm: number;
  antennaNoiseRejectionDb: number;
  antennaBandResonant: boolean;
  swr: number;
  antennaForwardGainDbi: number;
  kIndex: number;
  auroraActive: boolean;
  propagationRating: PropagationRating;
  sporadicE?: boolean;
}

export interface AntennaPropagationRxProfile {
  effectiveNoiseFloorDbm: number;
  rxMismatchAttenuation: number;
  rxSensitivityGain: number;
  qrnNoiseScale: number;
  qrnImpulseScale: number;
}

export interface TxAntennaAudioDriveResult {
  txAudioDrive: number;
  sidetoneGainScale: number;
  propagationEfficiencyPct: number;
}

/**
 * Computes receiver Audio-IN sensitivity and atmospheric QRN noise scaling from
 * the selected antenna's noise rejection, resonance, SWR, forward gain, and live propagation.
 */
export function computeAntennaPropagationRxProfile(
  params: AntennaPropagationRxParams
): AntennaPropagationRxProfile {
  const safeSwr = Number.isFinite(params.swr) ? Math.max(1.0, params.swr) : 1.0;
  const swrLoss = 1 / (1 + Math.max(0, safeSwr - 1.5) * 0.28);
  const resonantScale = params.antennaBandResonant ? 1.0 : 0.42;
  const rxMismatchAttenuation = Number(Math.max(0.22, Math.min(1.0, swrLoss * resonantScale)).toFixed(4));

  const forwardGainBonus = Math.max(-0.12, Math.min(0.32, params.antennaForwardGainDbi * 0.024));
  const rxSensitivityGain = Number(
    Math.max(0.22, Math.min(1.32, rxMismatchAttenuation * (0.9 + forwardGainBonus))).toFixed(4)
  );

  const effectiveNoiseFloorDbm = Number(
    (params.noiseFloorDbm - params.antennaNoiseRejectionDb).toFixed(1)
  );

  const ratingNoiseFactor =
    params.propagationRating === 'Aurora'
      ? 1.32
      : params.propagationRating === 'Poor'
      ? 1.18
      : params.propagationRating === 'Fair'
      ? 1.04
      : params.propagationRating === 'Good'
      ? 0.94
      : 0.88;
  const kScale = 0.88 + Math.max(0, Math.min(9, params.kIndex)) * 0.055;
  const baseBandScale = Math.max(0.55, Math.min(1.75, 1 + (effectiveNoiseFloorDbm + 118) / 26));
  const loopQrnRejection = Math.max(0.45, Math.min(1.25, 1 - params.antennaNoiseRejectionDb * 0.055));

  const qrnNoiseScale = Number(
    Math.max(0.18, Math.min(1.9, baseBandScale * kScale * ratingNoiseFactor * (0.45 + 0.55 * rxMismatchAttenuation))).toFixed(4)
  );

  const stormImpulseBoost =
    (params.auroraActive ? 1.35 : 1.0) *
    (params.sporadicE ? 1.12 : 1.0) *
    (0.85 + Math.max(0, Math.min(9, params.kIndex)) * 0.075);
  const qrnImpulseScale = Number(
    Math.max(0.15, Math.min(2.1, baseBandScale * loopQrnRejection * stormImpulseBoost * (0.4 + 0.6 * rxMismatchAttenuation))).toFixed(4)
  );

  return {
    effectiveNoiseFloorDbm,
    rxMismatchAttenuation,
    rxSensitivityGain,
    qrnNoiseScale,
    qrnImpulseScale,
  };
}

/**
 * Scales incoming CW/RTTY/JTTY/FT8/SSTV audio level according to path SNR,
 * VOACAP reliability, antenna gain, band resonance, and SWR matching.
 */
export function computeRxDigitalAudioGain(params: {
  baseGain: number;
  snrDb: number;
  reliabilityPct?: number;
  propagationOpen?: boolean;
  swr: number;
  isResonant: boolean;
  antennaGainDb?: number;
  isWeakSignalDigital?: boolean;
}): number {
  const safeBase = Math.max(0.05, Math.min(0.45, params.baseGain));
  const safeSwr = Number.isFinite(params.swr) ? Math.max(1.0, params.swr) : 1.0;
  const swrFactor = 1 / (1 + Math.max(0, safeSwr - 1.5) * 0.25);
  const resFactor = params.isResonant ? 1.0 : 0.45;
  const snrNorm = params.isWeakSignalDigital
    ? Math.max(0.32, Math.min(1.25, (params.snrDb + 26) / 28))
    : Math.max(0.24, Math.min(1.3, (params.snrDb + 16) / 30));
  const rel = Math.max(0, Math.min(100, params.reliabilityPct ?? 65)) / 100;
  const propFactor = params.propagationOpen === false ? 0.35 : 0.58 + 0.48 * rel;
  const antGainFactor = 1 + Math.max(-0.28, Math.min(0.32, (params.antennaGainDb ?? 0) * 0.025));
  return Number(
    Math.max(0.03, Math.min(0.48, safeBase * snrNorm * propFactor * swrFactor * resFactor * antGainFactor)).toFixed(4)
  );
}

/**
 * Computes TX Audio-OUT drive and monitor headroom from delivered RF power,
 * SWR foldback, linear PA state, antenna band resonance, and propagation.
 */
export function computeTxAntennaAudioDrive(params: {
  requestedPowerW: number;
  deliveredPowerW: number;
  swr: number;
  paActive: boolean;
  paTripped: boolean;
  isResonant: boolean;
  propagationRating: PropagationRating;
  auroraActive: boolean;
  kIndex: number;
}): TxAntennaAudioDriveResult {
  const req = Math.max(0.1, params.requestedPowerW);
  const deliv = Math.max(0.1, params.deliveredPowerW);
  const foldbackRatio = Math.max(0.35, Math.min(1.0, deliv / req));
  const safeSwr = Number.isFinite(params.swr) ? Math.max(1.0, params.swr) : 1.0;
  const swrDrive = 1 / (1 + Math.max(0, safeSwr - 1.6) * 0.22);
  const resonantFactor = params.isResonant ? 1.0 : 0.65;
  const paBoost = params.paTripped ? 0.72 : params.paActive ? 1.12 : 1.0;
  const propBase =
    params.propagationRating === 'Excellent'
      ? 96
      : params.propagationRating === 'Good'
      ? 80
      : params.propagationRating === 'Fair'
      ? 58
      : params.propagationRating === 'Aurora'
      ? 36
      : 28;
  const kPenalty = Math.max(0, params.kIndex - 2) * 4 + (params.auroraActive ? 10 : 0);
  const propEff = Math.round(
    Math.max(10, Math.min(100, (propBase - kPenalty) * foldbackRatio * (params.isResonant ? 1.0 : 0.6)))
  );

  const txAudioDrive = Number(
    Math.max(0.28, Math.min(1.18, foldbackRatio * swrDrive * resonantFactor * paBoost)).toFixed(4)
  );
  const sidetoneGainScale = Number(
    Math.max(0.38, Math.min(1.12, 0.45 + 0.55 * txAudioDrive)).toFixed(4)
  );

  return {
    txAudioDrive,
    sidetoneGainScale,
    propagationEfficiencyPct: propEff,
  };
}

/**
 * Calibrated AF Gain curve consistent across Windows, macOS, iOS, and Android audio mixers.
 * Guarantees exact silence (0) at 0%, when Audio is Off, or when the radio is powered off.
 */
export function computeCalibratedAfGain(
  afGainPct: number,
  audioEnabled: boolean,
  isPoweredOn: boolean,
  isTransmitting: boolean
): number {
  if (!isPoweredOn || !audioEnabled || isTransmitting) return 0;
  const clamped = Math.max(0, Math.min(100, Number.isFinite(afGainPct) ? afGainPct : 0));
  if (clamped <= 0) return 0;
  return Number((Math.pow(clamped / 100, 1.75) * 0.88).toFixed(5));
}

/**
 * Sidetone / TX monitor gain strictly tracks the operator's AF Gain setting and mute state
 * so turning AF Gain to 0% or Audio Off silences monitor tones as well across all platforms.
 */
export function computeSidetoneGain(
  afGainPct: number,
  audioEnabled: boolean,
  isPoweredOn: boolean
): number {
  if (!isPoweredOn || !audioEnabled) return 0;
  const clamped = Math.max(0, Math.min(100, Number.isFinite(afGainPct) ? afGainPct : 0));
  if (clamped <= 0) return 0;
  return Number((Math.pow(clamped / 100, 1.65) * 0.72).toFixed(5));
}

/**
 * Laptop-friendly AF gain taper for AI operator voices so speech remains loud, warm,
 * and clearly intelligible over HF static at mid/low AF Gain settings while strictly
 * returning 0 when AF Gain is 0%, Audio is Off, Radio is Off, or Transmitting.
 */
export function computeVoiceBulletinAfGain(
  afGainPct: number,
  audioEnabled: boolean,
  isPoweredOn: boolean,
  isTransmitting: boolean
): number {
  if (!isPoweredOn || !audioEnabled || isTransmitting) return 0;
  const clamped = Math.max(0, Math.min(100, Number.isFinite(afGainPct) ? afGainPct : 0));
  if (clamped <= 0) return 0;
  return Number((0.42 + 0.58 * Math.pow(clamped / 100, 0.8)).toFixed(4));
}

export interface RxNoiseAgcDuckParams {
  bestSignalInPassband: boolean;
  bestSignalSnrDb: number;
  isVoiceBulletinPlaying: boolean;
}

export interface RxNoiseAgcDuckResult {
  noiseDuck: number;
  impulseDuck: number;
}

/**
 * Models authentic HF transceiver AGC capture on continuous band white noise and atmospheric QRN.
 * On a real HF radio, strong incoming QSOs gently settle the noise floor by ~2 to 6 dB rather than
 * gating or stopping white noise completely, and never double-duck across overlapping AGC stages.
 */
export function computeRxNoiseAgcDuckFactor(
  params: RxNoiseAgcDuckParams
): RxNoiseAgcDuckResult {
  const effectiveSnrDb = params.bestSignalInPassband
    ? Math.max(0, Number.isFinite(params.bestSignalSnrDb) ? params.bestSignalSnrDb : 0)
    : 0;
  const snrNorm = effectiveSnrDb > 4 ? Math.min(1, (effectiveSnrDb - 4) / 40) : 0;

  // Smooth real-radio AGC noise settling: 1.00 on idle/weak DX down to 0.56 (-5 dB) on booming S9+ signals
  const snrNoiseDuck = 1.0 - snrNorm * 0.44;
  // Active voice QSO engages gentle AGC capture (0.72 on weak QSOs .. 0.52 on strong S9+ QSOs)
  const voiceAgcDuck = params.isVoiceBulletinPlaying
    ? Math.max(0.52, 0.72 - snrNorm * 0.2)
    : 1.0;

  // Apply the single governing AGC level (never multiply both together) with a firm real-radio floor >= 0.50
  const noiseDuck = Number(Math.max(0.5, Math.min(snrNoiseDuck, voiceAgcDuck)).toFixed(4));
  // Atmospheric QRN crackle stays at full 1.0 on idle bands and stays continuously alive underneath QSOs (floor >= 0.45)
  const impulseDuck =
    noiseDuck >= 0.999 ? 1.0 : Number(Math.max(0.45, noiseDuck * 0.92).toFixed(4));

  return { noiseDuck, impulseDuck };
}

/**
 * Computes multi-stage IF crystal filter & communications voice EQ parameters
 * so voice modes (USB/LSB/AM/FM) sound like an HF transceiver rather than wideband VoIP chat.
 */
export function computeRadioVoiceFilterParams(
  mode: RadioMode,
  filterWidthKhz: number
): RadioVoiceFilterParams {
  const bwHz = Math.max(350, Math.min(6000, Number.isFinite(filterWidthKhz) ? filterWidthKhz * 1000 : 2400));

  if (mode === 'CW') {
    const halfBw = Math.max(150, bwHz * 0.5);
    return {
      highpassHz: Math.max(250, 720 - halfBw),
      highpassQ: 1.2,
      bandpassCenterHz: 750,
      bandpassQ: Math.max(1.2, Math.min(6.5, 750 / Math.max(280, bwHz * 0.8))),
      lowpassHz: Math.min(2600, 750 + halfBw),
      lowpassQ: 1.4,
      presenceFreqHz: 750,
      presenceGainDb: 0,
      presenceQ: 1.0,
      voiceSaturationAmount: 0,
    };
  }

  if (mode === 'RTTY') {
    return {
      highpassHz: 700,
      highpassQ: 0.85,
      bandpassCenterHz: 1750,
      bandpassQ: 0.72,
      lowpassHz: Math.min(3400, 2600 + bwHz * 0.4),
      lowpassQ: 1.15,
      presenceFreqHz: 1750,
      presenceGainDb: 0,
      presenceQ: 1.0,
      voiceSaturationAmount: 0,
    };
  }

  if (mode === 'FT8' || mode === 'DIGITAL') {
    return {
      highpassHz: 240,
      highpassQ: 0.8,
      bandpassCenterHz: 1500,
      bandpassQ: 0.65,
      lowpassHz: Math.min(3400, 300 + bwHz),
      lowpassQ: 1.1,
      presenceFreqHz: 1500,
      presenceGainDb: 0,
      presenceQ: 1.0,
      voiceSaturationAmount: 0,
    };
  }

  if (mode === 'SSTV') {
    return {
      highpassHz: 600,
      highpassQ: 0.85,
      bandpassCenterHz: 1800,
      bandpassQ: 0.6,
      lowpassHz: 2700,
      lowpassQ: 1.3,
      presenceFreqHz: 1800,
      presenceGainDb: 0,
      presenceQ: 1.0,
      voiceSaturationAmount: 0,
    };
  }

  if (mode === 'FM') {
    return {
      highpassHz: 320,
      highpassQ: 1.4,
      bandpassCenterHz: 1450,
      bandpassQ: 0.72,
      lowpassHz: Math.min(3150, Math.max(2300, bwHz * 0.55)),
      lowpassQ: 1.6,
      presenceFreqHz: 1550,
      presenceGainDb: 3.2,
      presenceQ: 1.2,
      voiceSaturationAmount: 0.16,
    };
  }

  if (mode === 'AM') {
    return {
      highpassHz: 240,
      highpassQ: 1.2,
      bandpassCenterHz: 1320,
      bandpassQ: 0.78,
      lowpassHz: Math.min(3300, Math.max(1800, 280 + bwHz * 0.75)),
      lowpassQ: 1.45,
      presenceFreqHz: 1420,
      presenceGainDb: 3.6,
      presenceQ: 1.3,
      voiceSaturationAmount: 0.22,
    };
  }

  // USB / LSB crisp HF SSB communications IF passband (300 Hz .. 2.7 kHz roof + 1.4 kHz presence hump)
  const lowCut = mode === 'LSB' ? 320 : 340;
  const highCut = Math.max(1100, Math.min(2850, lowCut + bwHz * 0.92));
  const centerHz = Math.round((lowCut + highCut) * 0.48);
  return {
    highpassHz: lowCut,
    highpassQ: 1.45,
    bandpassCenterHz: centerHz,
    bandpassQ: Math.max(0.75, Math.min(3.4, centerHz / Math.max(380, bwHz * 0.75))),
    lowpassHz: highCut,
    lowpassQ: 1.75,
    presenceFreqHz: Math.min(highCut - 200, 1420),
    presenceGainDb: 4.5,
    presenceQ: 1.45,
    voiceSaturationAmount: 0.28,
  };
}

/**
 * Generates an asymmetric soft-diode product-detector / RF clipper waveshaper curve
 * that imparts subtle transceiver warmth on voice signals without harsh clipping.
 */
export function createDiodeSaturationCurve(amount = 0.28, size = 256): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(new ArrayBuffer(size * 4));
  const k = Math.max(0.05, Math.min(2.5, amount * 4.2));
  const posScale = 1 + amount * 0.18;
  const negScale = 1 - amount * 0.08;
  const maxDenom = Math.tanh(posScale * (1 + k));
  for (let i = 0; i < size; i++) {
    const x = (i / (size - 1)) * 2 - 1;
    // Slight asymmetry mimics real diode balanced modulator / product detector character
    const asym = x >= 0 ? x * posScale : x * negScale;
    const norm = Math.tanh(asym * (1 + k)) / maxDenom;
    curve[i] = Math.max(-1, Math.min(1, norm));
  }
  return curve;
}

/**
 * Processes a raw microphone buffer into an anti-aliased, 300 Hz HPF + speech-compressed 16 kHz
 * transceiver TX baseband PCM16 frame, scaled by antenna/PA drive and uniform across platform mics.
 */
export function processTxMicFrame(
  input: Float32Array,
  inputSampleRate: number,
  compressionPct: number,
  targetRate = 16000,
  txDriveScale = 1.0
): { pcm16: Int16Array; rms: number; db: number; alcPct: number } {
  const safeRate = Math.max(8000, inputSampleRate || 48000);
  const ratio = Math.max(1, safeRate / targetRate);
  const outLen = Math.max(1, Math.floor(input.length / ratio));
  const downsampled = new Float32Array(outLen);

  // Boxcar anti-aliasing average + linear tail for crisp decimation without high-freq foldback
  for (let i = 0; i < outLen; i++) {
    const startF = i * ratio;
    const endF = Math.min(input.length, (i + 1) * ratio);
    const startIdx = Math.floor(startF);
    const endIdx = Math.max(startIdx + 1, Math.ceil(endF));
    let acc = 0;
    let count = 0;
    for (let k = startIdx; k < endIdx && k < input.length; k++) {
      acc += input[k];
      count += 1;
    }
    downsampled[i] = count > 0 ? acc / count : 0;
  }

  // First-order 300 Hz highpass + 2.8 kHz RF TX lowpass + gentle speech processor compression
  const dt = 1 / targetRate;
  const rcHp = 1 / (2 * Math.PI * 300);
  const alphaHp = rcHp / (rcHp + dt);
  const rcLp = 1 / (2 * Math.PI * 2750);
  const alphaLp = dt / (rcLp + dt);

  const filtered = new Float32Array(outLen);
  let hpPrevOut = 0;
  let hpPrevIn = 0;
  let lpPrev = 0;
  let rawSumSq = 0;

  for (let i = 0; i < outLen; i++) {
    const x = downsampled[i];
    const hp = alphaHp * (hpPrevOut + x - hpPrevIn);
    hpPrevOut = hp;
    hpPrevIn = x;

    // Slight upper-mid voice presence boost (differentiator blend)
    const preEmph = hp + 0.22 * (hp - lpPrev);
    const lp = lpPrev + alphaLp * (preEmph - lpPrev);
    lpPrev = lp;
    filtered[i] = lp;
    rawSumSq += lp * lp;
  }

  const rawRms = Math.sqrt(rawSumSq / outLen);
  const compNorm = Math.max(0, Math.min(1, compressionPct / 100));
  const safeTxDrive = Math.max(0.25, Math.min(1.18, Number.isFinite(txDriveScale) ? txDriveScale : 1.0));

  // Cross-platform AGC auto-leveling + RF speech processor drive + antenna/PA headroom scaling
  const autoGain =
    rawRms > 0.0025
      ? Math.max(0.65, Math.min(4.2, (0.14 + compNorm * 0.14) / rawRms))
      : 1.0;
  const drive = autoGain * (1 + compNorm * 1.45) * safeTxDrive;

  const pcm16 = new Int16Array(outLen);
  let outSumSq = 0;

  for (let i = 0; i < outLen; i++) {
    // Soft RF speech compressor curve (smooth limiting, punchy talk power)
    const driven = filtered[i] * drive;
    const processed =
      compNorm > 0.02
        ? Math.tanh(driven * (1 + compNorm * 0.65)) * 0.92
        : Math.max(-0.96, Math.min(0.96, driven));
    const clamped = Math.max(-0.98, Math.min(0.98, processed));
    outSumSq += clamped * clamped;
    pcm16[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
  }

  const outRms = Math.sqrt(outSumSq / outLen);
  const db = outRms > 0.0001 ? Math.max(-55, Math.min(0, 20 * Math.log10(outRms))) : -55;
  const alcPct = Math.min(100, Math.round(outRms * 220 + compNorm * 16 * (outRms > 0.01 ? 1 : 0)));

  return {
    pcm16,
    rms: outRms,
    db: Number(db.toFixed(1)),
    alcPct,
  };
}

/**
 * Levels incoming remote operator VoIP PCM frames across heterogeneous platform mics
 * and applies authentic SSB RF path scaling, antenna sensitivity, and aurora flutter.
 */
export function normalizeIncomingRxVoipFrame(
  int16: Int16Array,
  snrDb: number,
  auroraFlutter: number,
  rxSensitivityGain = 1.0
): Float32Array {
  const len = int16.length;
  const out = new Float32Array(len);
  if (len === 0) return out;

  let sumSq = 0;
  for (let i = 0; i < len; i++) {
    const s = int16[i] / 32768;
    sumSq += s * s;
  }
  const frameRms = Math.sqrt(sumSq / len);

  // Normalize heterogeneous peer mic levels toward consistent 0.19 communications speech RMS
  const levelNormalize =
    frameRms > 0.0025 ? Math.max(0.22, Math.min(8.5, 0.19 / frameRms)) : 1.0;
  const snrGain = Math.max(0.36, Math.min(1.25, (snrDb + 18) / 28));
  const safeRxScale = Math.max(0.2, Math.min(1.35, Number.isFinite(rxSensitivityGain) ? rxSensitivityGain : 1.0));
  const combinedGain = levelNormalize * snrGain * safeRxScale;

  for (let i = 0; i < len; i++) {
    let s = (int16[i] / 32768) * combinedGain;
    if (auroraFlutter > 0.05) {
      const mod = 1 - auroraFlutter * 0.45 * (0.5 + 0.5 * Math.sin(i * 0.065));
      s *= mod;
    }
    // Soft RF detector limiting so loud remote spikes match the operator's AF gain smoothly
    out[i] = Math.tanh(s * 1.15) * 0.92;
  }

  return out;
}

export interface IdleWhiteNoiseInput {
  isPoweredOn: boolean;
  rfGainPct: number;
  noiseReductionPct: number;
  noiseBlankerPct: number;
  filterWidthKhz: number;
  noiseFloorDbm: number;
  mode: RadioMode;
  antennaNoiseRejectionDb?: number;
  kIndex?: number;
  auroraActive?: boolean;
  bestSignalInPassband?: boolean;
  bestSignalSnrDb?: number;
  liveRxDb?: number | null;
  randomSample?: number;
}

/**
 * Computes the receiver's live idle white-noise (QRN/thermal hiss) level in dBFS (-55..0 dB)
 * for the VU bar next to Mic while receiving. Uses real Web Audio RX analyser RMS when active,
 * falling back to a calibrated HF noise-floor envelope responsive to RF Gain, NR, NB, BW, and band.
 */
export function computeIdleWhiteNoiseDb(input: IdleWhiteNoiseInput): number {
  if (!input.isPoweredOn) return -55.0;

  if (
    typeof input.liveRxDb === 'number' &&
    Number.isFinite(input.liveRxDb) &&
    input.liveRxDb > -54.5
  ) {
    // Scale live Web Audio rxAnalyser RMS cleanly into a compact idle white-noise floor (~-49..-36 dB)
    // so idle hiss stays short on the bar while still responding to RF Gain, NR, and strong RX audio
    const scaled = -49.5 + Math.max(0, (input.liveRxDb + 54) * 0.34);
    return Number(Math.max(-52, Math.min(-34, scaled)).toFixed(1));
  }

  const rfPct = Math.max(0, Math.min(100, input.rfGainPct));
  const nrPct = Math.max(0, Math.min(100, input.noiseReductionPct));
  const nbPct = Math.max(0, Math.min(100, input.noiseBlankerPct));
  const rfScale = 0.25 + (rfPct / 100) * 1.1;
  const nrAttenuation = 1 - (nrPct / 100) * 0.72;
  const bwFactor = Math.sqrt(Math.max(0.25, Math.min(6, input.filterWidthKhz)) / 2.4);
  const bandDeltaDb = Math.max(
    -18,
    Math.min(20, input.noiseFloorDbm + 105 - (input.antennaNoiseRejectionDb ?? 0))
  );
  const bandNoiseFactor = Math.pow(10, bandDeltaDb / 28);
  const modeBoost =
    input.mode === 'FM' ? 1.35 : input.mode === 'CW' ? 0.72 : input.mode === 'AM' ? 1.12 : 1.0;
  const kFactor =
    1 + Math.max(0, (input.kIndex ?? 2) - 2) * 0.08 + (input.auroraActive ? 0.18 : 0);
  const agcDuck = input.bestSignalInPassband && (input.bestSignalSnrDb ?? 0) > 10 ? 0.72 : 1.0;

  const baseRms =
    0.0095 * rfScale * nrAttenuation * bwFactor * bandNoiseFactor * modeBoost * kFactor * agcDuck;
  const baseDb = 20 * Math.log10(Math.max(0.0005, baseRms));

  const rand =
    typeof input.randomSample === 'number' && Number.isFinite(input.randomSample)
      ? Math.max(0, Math.min(1, input.randomSample))
      : Math.random();
  const jitterDb = (rand - 0.5) * 3.0;
  const qrnSpikeDb = rand > 0.88 ? (1 - nbPct / 100) * 2.4 : 0;

  return Number(Math.max(-52, Math.min(-34, baseDb + jitterDb + qrnSpikeDb)).toFixed(1));
}

export type ActiveDigitalTxMode = 'CW' | 'RTTY' | 'JTTY' | 'SSTV' | 'FT8' | 'DIGITAL';

export interface TxAudioMeterInput {
  isPoweredOn: boolean;
  isTransmitting: boolean;
  mode: RadioMode;
  activeDigitalTx?: ActiveDigitalTxMode | null;
  micEnabled: boolean;
  liveMicCallbackDb?: number | null;
  liveTxAnalyserDb?: number | null;
  txAudioDrive?: number;
  compressionPct?: number;
  swr?: number;
  txPowerW?: number;
  deliveredPowerW?: number;
  paActive?: boolean;
  isTuningAtu?: boolean;
  toneTelemetry?: {
    mode: 'IDLE' | ActiveDigitalTxMode;
    markActive: boolean;
    freqHz: number;
  };
  nowSec: number;
}

export interface TxAudioMeterOutput {
  db: number;
  alcPct: number;
}

/**
 * Computes live transmit audio meter level (-55..0 dB) and transceiver ALC % whenever PTT is active,
 * ATU is tuning, or any digital mode (CW, RTTY, JTTY, SSTV, FT8, DIGITAL) is transmitting.
 * ALC rests at 0% on receive, pulses cleanly on CW/SSB modulation peaks, scales with TX power and
 * speech processor compression, and increases proportionally under high-SWR (> 1.6:1) PA foldback.
 */
export function computeTxAudioMeterLevel(input: TxAudioMeterInput): TxAudioMeterOutput {
  if (!input.isPoweredOn || !input.isTransmitting) {
    return { db: -55.0, alcPct: 0 };
  }

  const drive = Math.max(0.28, Math.min(1.25, input.txAudioDrive ?? 1.0));
  const driveOffsetDb = 20 * Math.log10(drive);
  const compPct = Math.max(0, Math.min(100, input.compressionPct ?? 5));
  const compBoostDb = compPct * 0.05;
  const safeSwr = typeof input.swr === 'number' && Number.isFinite(input.swr) ? Math.max(1.0, input.swr) : 1.2;
  // Real HF transceiver SWR foldback loop drives ALC up whenever VSWR exceeds 1.6:1
  const swrFoldbackAlc = safeSwr > 1.6 ? Math.min(48, (safeSwr - 1.6) * 14) : 0;
  const reqPowerW =
    typeof input.txPowerW === 'number' && Number.isFinite(input.txPowerW)
      ? Math.max(1, input.txPowerW)
      : 50;
  const powerRatio = Math.max(0, Math.min(1, Math.log10(reqPowerW) / 2)); // 1W->0, 10W->0.5, 100W->1.0
  const powerAlcOffset = (powerRatio - 0.55) * 18 + (input.paActive ? 8 : 0);
  const compAlcOffset = compPct * 0.22;
  const t = input.nowSec;

  if (input.isTuningAtu) {
    const tuneDb = Number((-12.0 + 0.8 * Math.sin(t * 20)).toFixed(1));
    const tuneAlc = Math.max(18, Math.min(96, Math.round(30 + swrFoldbackAlc * 0.85)));
    return { db: tuneDb, alcPct: tuneAlc };
  }

  const callbackDb =
    typeof input.liveMicCallbackDb === 'number' && Number.isFinite(input.liveMicCallbackDb)
      ? input.liveMicCallbackDb
      : null;
  const analyserDb =
    typeof input.liveTxAnalyserDb === 'number' && Number.isFinite(input.liveTxAnalyserDb)
      ? input.liveTxAnalyserDb
      : null;
  const liveMeasuredDb = Math.max(callbackDb ?? -55, analyserDb ?? -55);

  const effectiveDigital: ActiveDigitalTxMode | null =
    input.activeDigitalTx ??
    (input.mode === 'CW' ||
    input.mode === 'RTTY' ||
    input.mode === 'SSTV' ||
    input.mode === 'FT8' ||
    input.mode === 'DIGITAL'
      ? input.mode
      : null);

  if (effectiveDigital) {
    const tel = input.toneTelemetry;
    let digitalDb = -8.0;
    let cwKeyDown = true;
    if (effectiveDigital === 'CW') {
      cwKeyDown = tel && tel.mode === 'CW' ? tel.markActive : Math.sin(t * 9) > -0.2;
      digitalDb = cwKeyDown ? -5.8 + 1.4 * Math.sin(t * 12) : -34.0;
    } else if (effectiveDigital === 'RTTY' || effectiveDigital === 'JTTY') {
      const mark =
        tel && (tel.mode === 'RTTY' || tel.mode === 'JTTY')
          ? tel.markActive
          : Math.sin(t * 18) > 0;
      digitalDb = (mark ? -6.0 : -9.2) + 1.2 * Math.sin(t * 23);
    } else if (effectiveDigital === 'FT8' || effectiveDigital === 'DIGITAL') {
      const ripple = tel?.freqHz ? ((tel.freqHz % 50) / 50) * 2.6 : 0;
      digitalDb = -7.2 + ripple + 1.1 * Math.sin(t * 16);
    } else if (effectiveDigital === 'SSTV') {
      digitalDb = -6.8 + 2.8 * Math.sin(t * 11) + 1.1 * Math.cos(t * 27);
    }

    const combinedDb = Number(
      Math.max(-55, Math.min(-0.5, Math.max(digitalDb + driveOffsetDb, liveMeasuredDb))).toFixed(1)
    );
    if (effectiveDigital === 'CW' && !cwKeyDown) {
      return { db: combinedDb, alcPct: 0 };
    }
    const baseDigitalAlc = 52 + (combinedDb + 10) * 2.1 + powerAlcOffset + swrFoldbackAlc;
    const alcPct = Math.max(20, Math.min(100, Math.round(baseDigitalAlc)));
    return { db: combinedDb, alcPct };
  }

  // Voice PTT modes: USB, LSB, AM, FM
  const isCarrierMode = input.mode === 'AM' || input.mode === 'FM';
  const carrierFloorDb = isCarrierMode
    ? (input.mode === 'FM' ? -10.5 : -13.5) +
      driveOffsetDb +
      1.1 * Math.sin(t * 14) +
      0.6 * Math.cos(t * 29)
    : -55;

  // When live microphone audio is present, apply visual VU headroom boost (+6 dB) so speech swings clearly across the bar
  if (liveMeasuredDb > -48.5) {
    const boostedMicDb = Math.min(-0.5, liveMeasuredDb + 6.0);
    const voiceDb = Number(
      Math.max(-55, Math.min(-0.5, Math.max(boostedMicDb, carrierFloorDb))).toFixed(1)
    );
    // Speech-driven SSB ALC stays low on soft syllables, peaks 35-70% on normal speech, and climbs >75% on overdrive/high SWR
    const speechAlc = Math.max(0, (voiceDb + 34) * 2.15) + compAlcOffset + powerAlcOffset;
    const carrierMinAlc = isCarrierMode ? 32 + powerAlcOffset * 0.6 : 0;
    const alcPct = Math.max(
      0,
      Math.min(100, Math.round(Math.max(speechAlc, carrierMinAlc) + swrFoldbackAlc))
    );
    return { db: voiceDb, alcPct };
  }

  // Live mic active in quiet room or mic unavailable while PTT is held: clearly show active TX audio above idle noise
  const fallbackVoiceFloorDb = input.micEnabled
    ? -26.5 + driveOffsetDb * 0.5 + 2.2 * Math.sin(t * 15) + 1.2 * Math.cos(t * 31)
    : -14.5 + driveOffsetDb + compBoostDb * 0.6 + 3.2 * Math.sin(t * 13) + 1.8 * Math.cos(t * 27);

  const finalDb = Number(
    Math.max(-44, Math.min(-1.5, Math.max(carrierFloorDb, fallbackVoiceFloorDb))).toFixed(1)
  );
  // In a quiet room on SSB with live mic enabled, zero speech produces minimal SSB ALC (unless SWR foldback or carrier mode)
  if (input.micEnabled && !isCarrierMode) {
    const quietSsbAlc = Math.max(0, Math.min(100, Math.round(4 + Math.max(0, (finalDb + 28) * 1.4) + swrFoldbackAlc * 0.25)));
    return { db: finalDb, alcPct: quietSsbAlc };
  }
  const baseVoiceAlc = isCarrierMode
    ? 38 + (finalDb + 18) * 1.5 + powerAlcOffset + swrFoldbackAlc
    : Math.max(0, (finalDb + 32) * 2.25) + compAlcOffset + powerAlcOffset + swrFoldbackAlc;
  const alcPct = Math.max(0, Math.min(100, Math.round(baseVoiceAlc)));
  return { db: finalDb, alcPct };
}



