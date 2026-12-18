import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAntennaPropagationRxProfile,
  computeCalibratedAfGain,
  computeIdleWhiteNoiseDb,
  computeRadioVoiceFilterParams,
  computeRxDigitalAudioGain,
  computeRxNoiseAgcDuckFactor,
  computeSidetoneGain,
  computeTxAntennaAudioDrive,
  computeTxAudioMeterLevel,
  computeVoiceBulletinAfGain,
  createDiodeSaturationCurve,
  normalizeIncomingRxVoipFrame,
  processTxMicFrame,
} from './voiceDsp';
import { SdrAudioEngine } from './sdrAudioEngine';

test('AF gain and sidetone strictly mute at 0%, Audio Off, and Power Off', () => {
  assert.equal(computeCalibratedAfGain(0, true, true, false), 0);
  assert.equal(computeCalibratedAfGain(68, false, true, false), 0);
  assert.equal(computeCalibratedAfGain(68, true, false, false), 0);
  assert.equal(computeCalibratedAfGain(68, true, true, true), 0);

  assert.equal(computeSidetoneGain(0, true, true), 0);
  assert.equal(computeSidetoneGain(68, false, true), 0);
  assert.equal(computeSidetoneGain(68, true, false), 0);

  const low = computeCalibratedAfGain(25, true, true, false);
  const mid = computeCalibratedAfGain(68, true, true, false);
  const high = computeCalibratedAfGain(100, true, true, false);
  assert.ok(low > 0 && low < mid && mid < high && high <= 0.9);

  const sideLow = computeSidetoneGain(25, true, true);
  const sideHigh = computeSidetoneGain(90, true, true);
  assert.ok(sideLow > 0 && sideLow < sideHigh && sideHigh <= 0.75);

  // Laptop voice bulletin gain strictly mutes on 0%/off/TX and keeps mid/low AF clearly audible
  assert.equal(computeVoiceBulletinAfGain(0, true, true, false), 0);
  assert.equal(computeVoiceBulletinAfGain(68, false, true, false), 0);
  assert.equal(computeVoiceBulletinAfGain(68, true, false, false), 0);
  assert.equal(computeVoiceBulletinAfGain(68, true, true, true), 0);
  const vLow = computeVoiceBulletinAfGain(25, true, true, false);
  const vMid = computeVoiceBulletinAfGain(68, true, true, false);
  const vHigh = computeVoiceBulletinAfGain(100, true, true, false);
  assert.ok(vLow > low && vMid > mid && vMid >= 0.75 && vHigh <= 1.0);
});

test('SSB communications IF filter restricts voice to 300-2850 Hz radio passband with presence boost', () => {
  const usb = computeRadioVoiceFilterParams('USB', 2.4);
  assert.ok(usb.highpassHz >= 320 && usb.highpassHz <= 360);
  assert.ok(usb.lowpassHz <= 2850 && usb.lowpassHz >= 2400);
  assert.ok(usb.presenceGainDb >= 4.0);
  assert.ok(usb.voiceSaturationAmount > 0.2);

  const cw = computeRadioVoiceFilterParams('CW', 0.5);
  assert.equal(cw.bandpassCenterHz, 750);
  assert.equal(cw.voiceSaturationAmount, 0);

  const ft8 = computeRadioVoiceFilterParams('FT8', 2.4);
  assert.equal(ft8.voiceSaturationAmount, 0);
});

test('createDiodeSaturationCurve produces bounded nonlinear transfer curve', () => {
  const curve = createDiodeSaturationCurve(0.28, 128);
  assert.equal(curve.length, 128);
  assert.ok(curve[0] < -0.7 && curve[0] >= -1.0);
  assert.ok(curve[127] > 0.7 && curve[127] <= 1.0);
});

test('processTxMicFrame removes 80Hz studio rumble, preserves 1kHz speech, and responds to compression', () => {
  const sampleRate = 48000;
  const len = 2048;

  const rumble = new Float32Array(len);
  const speech = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    rumble[i] = Math.sin(2 * Math.PI * 80 * t) * 0.25;
    speech[i] = Math.sin(2 * Math.PI * 1100 * t) * 0.06;
  }

  const rumbleOut = processTxMicFrame(rumble, sampleRate, 5);
  const speechLowComp = processTxMicFrame(speech, sampleRate, 5);
  const speechHighComp = processTxMicFrame(speech, sampleRate, 80);

  assert.equal(rumbleOut.pcm16.length, Math.floor(len / (sampleRate / 16000)));
  assert.ok(
    speechLowComp.rms > rumbleOut.rms,
    `Expected 1.1kHz speech (${speechLowComp.rms}) to exceed attenuated 80Hz rumble (${rumbleOut.rms})`
  );
  assert.ok(
    speechHighComp.rms > speechLowComp.rms,
    `Expected high compression (${speechHighComp.rms}) to raise speech talk power above low comp (${speechLowComp.rms})`
  );
});

test('normalizeIncomingRxVoipFrame levels quiet and hot remote mics smoothly within bounds', () => {
  const len = 512;
  const quiet = new Int16Array(len);
  const loud = new Int16Array(len);
  for (let i = 0; i < len; i++) {
    const tone = Math.sin(i * 0.25);
    quiet[i] = Math.round(tone * 1200);
    loud[i] = Math.round(tone * 28000);
  }

  const normQuiet = normalizeIncomingRxVoipFrame(quiet, 10, 0);
  const normLoud = normalizeIncomingRxVoipFrame(loud, 10, 0);

  const rms = (arr: Float32Array) => {
    let s = 0;
    for (let i = 0; i < arr.length; i++) s += arr[i] * arr[i];
    return Math.sqrt(s / arr.length);
  };

  const rQ = rms(normQuiet);
  const rL = rms(normLoud);
  assert.ok(rQ > 0.08 && rQ < 0.45);
  assert.ok(rL > 0.08 && rL < 0.45);
  assert.ok(Math.abs(rQ - rL) < 0.12, `Expected cross-platform normalized levels within 0.12, got ${rQ} vs ${rL}`);
});

test('Audio IN and OUT scale accurately with antenna capabilities, SWR mismatch, PA state, and propagation', () => {
  // RX profile: quiet MagLoop rejects QRN impulses far more than Vertical; high-SWR off-band attenuates RX sensitivity
  const magloopRx = computeAntennaPropagationRxProfile({
    noiseFloorDbm: -116,
    antennaNoiseRejectionDb: 6.8,
    antennaBandResonant: true,
    swr: 1.15,
    antennaForwardGainDbi: 0.5,
    kIndex: 2,
    auroraActive: false,
    propagationRating: 'Good',
  });
  const verticalRx = computeAntennaPropagationRxProfile({
    noiseFloorDbm: -116,
    antennaNoiseRejectionDb: -2.2,
    antennaBandResonant: true,
    swr: 1.4,
    antennaForwardGainDbi: 2.1,
    kIndex: 2,
    auroraActive: false,
    propagationRating: 'Good',
  });
  const offBandYagiStorm = computeAntennaPropagationRxProfile({
    noiseFloorDbm: -110,
    antennaNoiseRejectionDb: 1.5,
    antennaBandResonant: false,
    swr: 6.2,
    antennaForwardGainDbi: -1.5,
    kIndex: 7,
    auroraActive: true,
    propagationRating: 'Aurora',
  });

  assert.ok(magloopRx.effectiveNoiseFloorDbm < verticalRx.effectiveNoiseFloorDbm);
  assert.ok(magloopRx.qrnImpulseScale < verticalRx.qrnImpulseScale);
  assert.ok(magloopRx.rxSensitivityGain > offBandYagiStorm.rxSensitivityGain * 2);

  // Digital RX gain rises with open propagation + resonant directional gain vs off-band closed path
  const openYagiDigital = computeRxDigitalAudioGain({
    baseGain: 0.24,
    snrDb: 16,
    reliabilityPct: 88,
    propagationOpen: true,
    swr: 1.2,
    isResonant: true,
    antennaGainDb: 11,
  });
  const mismatchPoorDigital = computeRxDigitalAudioGain({
    baseGain: 0.24,
    snrDb: -8,
    reliabilityPct: 18,
    propagationOpen: false,
    swr: 5.5,
    isResonant: false,
    antennaGainDb: -6,
  });
  assert.ok(openYagiDigital > mismatchPoorDigital * 2);

  // TX drive scales cleanly with SWR foldback, PA boost, and resonant vs off-band capability
  const txResonantPa = computeTxAntennaAudioDrive({
    requestedPowerW: 150,
    deliveredPowerW: 150,
    swr: 1.2,
    paActive: true,
    paTripped: false,
    isResonant: true,
    propagationRating: 'Excellent',
    auroraActive: false,
    kIndex: 1,
  });
  const txFoldbackMismatch = computeTxAntennaAudioDrive({
    requestedPowerW: 100,
    deliveredPowerW: 36,
    swr: 5.8,
    paActive: false,
    paTripped: true,
    isResonant: false,
    propagationRating: 'Aurora',
    auroraActive: true,
    kIndex: 7,
  });
  assert.ok(txResonantPa.txAudioDrive > txFoldbackMismatch.txAudioDrive * 2);
  assert.ok(txResonantPa.sidetoneGainScale > txFoldbackMismatch.sidetoneGainScale);
  assert.ok(txResonantPa.propagationEfficiencyPct > txFoldbackMismatch.propagationEfficiencyPct + 40);
});

test('computeIdleWhiteNoiseDb produces live idle RX noise level responsive to RF gain, NR, band noise, and live Web Audio RMS', () => {
  assert.equal(
    computeIdleWhiteNoiseDb({
      isPoweredOn: false,
      rfGainPct: 80,
      noiseReductionPct: 0,
      noiseBlankerPct: 0,
      filterWidthKhz: 2.4,
      noiseFloorDbm: -102,
      mode: 'USB',
    }),
    -55
  );

  // Scales live Web Audio rxAnalyser dBFS into a compact idle white-noise floor
  const scaledLive = computeIdleWhiteNoiseDb({
    isPoweredOn: true,
    rfGainPct: 65,
    noiseReductionPct: 48,
    noiseBlankerPct: 0,
    filterWidthKhz: 2.4,
    noiseFloorDbm: -108,
    mode: 'USB',
    liveRxDb: -24.0,
  });
  assert.ok(scaledLive >= -48 && scaledLive <= -36, `Expected compact idle white noise, got ${scaledLive}`);

  const quietRx = computeIdleWhiteNoiseDb({
    isPoweredOn: true,
    rfGainPct: 30,
    noiseReductionPct: 90,
    noiseBlankerPct: 50,
    filterWidthKhz: 0.5,
    noiseFloorDbm: -112,
    mode: 'CW',
    randomSample: 0.5,
  });
  const noisyRx = computeIdleWhiteNoiseDb({
    isPoweredOn: true,
    rfGainPct: 95,
    noiseReductionPct: 0,
    noiseBlankerPct: 0,
    filterWidthKhz: 3.0,
    noiseFloorDbm: -92,
    mode: 'USB',
    randomSample: 0.5,
  });
  assert.ok(quietRx > -55 && quietRx < noisyRx - 8, `Expected quiet ${quietRx} < noisy ${noisyRx}`);
  assert.ok(noisyRx <= -34);
});

test('computeTxAudioMeterLevel displays live audio during Voice PTT (USB/AM/FM) and all digital modes (CW/RTTY/JTTY/SSTV/FT8)', () => {
  // Off / RX returns idle floor
  assert.equal(
    computeTxAudioMeterLevel({
      isPoweredOn: true,
      isTransmitting: false,
      mode: 'USB',
      micEnabled: false,
      nowSec: 1.0,
    }).db,
    -55
  );

  // Voice PTT with live mic audio reflects real level with visual VU headroom boost
  const usbLive = computeTxAudioMeterLevel({
    isPoweredOn: true,
    isTransmitting: true,
    mode: 'USB',
    micEnabled: true,
    liveMicCallbackDb: -11.4,
    liveTxAnalyserDb: -14.0,
    txAudioDrive: 1.0,
    nowSec: 1.2,
  });
  assert.equal(usbLive.db, -5.4);
  assert.ok(usbLive.alcPct > 40);

  // Voice PTT still displays clear active audio even if mic permission is pending/unavailable
  const usbNoMic = computeTxAudioMeterLevel({
    isPoweredOn: true,
    isTransmitting: true,
    mode: 'USB',
    micEnabled: false,
    liveMicCallbackDb: null,
    liveTxAnalyserDb: null,
    txAudioDrive: 1.0,
    nowSec: 1.2,
  });
  assert.ok(usbNoMic.db > -25 && usbNoMic.db < -5, `Expected strong USB PTT meter, got ${usbNoMic.db}`);

  // FM/AM PTT displays carrier presence even without loud speech
  const fmPtt = computeTxAudioMeterLevel({
    isPoweredOn: true,
    isTransmitting: true,
    mode: 'FM',
    micEnabled: true,
    liveMicCallbackDb: -52,
    liveTxAnalyserDb: null,
    txAudioDrive: 1.0,
    nowSec: 1.5,
  });
  assert.ok(fmPtt.db > -16, `Expected FM carrier presence on PTT meter, got ${fmPtt.db}`);

  // Digital modes (CW key-down vs key-up, RTTY, JTTY, SSTV, FT8) all display active audio
  const cwDown = computeTxAudioMeterLevel({
    isPoweredOn: true,
    isTransmitting: true,
    mode: 'CW',
    activeDigitalTx: 'CW',
    micEnabled: false,
    toneTelemetry: { mode: 'CW', markActive: true, freqHz: 720 },
    nowSec: 2.0,
  });
  const cwUp = computeTxAudioMeterLevel({
    isPoweredOn: true,
    isTransmitting: true,
    mode: 'CW',
    activeDigitalTx: 'CW',
    micEnabled: false,
    toneTelemetry: { mode: 'CW', markActive: false, freqHz: 720 },
    nowSec: 2.0,
  });
  assert.ok(cwDown.db > cwUp.db + 15, `Expected CW key-down ${cwDown.db} > key-up ${cwUp.db}`);

  for (const dig of ['RTTY', 'JTTY', 'SSTV', 'FT8', 'DIGITAL'] as const) {
    const res = computeTxAudioMeterLevel({
      isPoweredOn: true,
      isTransmitting: true,
      mode: dig === 'JTTY' ? 'RTTY' : dig,
      activeDigitalTx: dig,
      micEnabled: false,
      toneTelemetry: { mode: dig, markActive: true, freqHz: 1500 },
      nowSec: 2.5,
    });
    assert.ok(res.db > -15 && res.db <= -0.5, `Expected strong ${dig} TX meter, got ${res.db}`);
    assert.ok(res.alcPct >= 40, `Expected active ${dig} ALC, got ${res.alcPct}`);
  }
});

test('ALC meter rests at 0% on RX/CW key-up and responds accurately to speech, compression, power/PA, ATU tune, and SWR foldback', () => {
  // RX and power-off must always read 0% ALC
  assert.equal(
    computeTxAudioMeterLevel({
      isPoweredOn: false,
      isTransmitting: true,
      mode: 'USB',
      micEnabled: true,
      liveMicCallbackDb: -6,
      nowSec: 1.0,
    }).alcPct,
    0
  );
  assert.equal(
    computeTxAudioMeterLevel({
      isPoweredOn: true,
      isTransmitting: false,
      mode: 'USB',
      micEnabled: true,
      liveMicCallbackDb: -6,
      nowSec: 1.0,
    }).alcPct,
    0
  );

  // CW key-up rests at 0% ALC while key-down engages ALC
  const cwKeyUp = computeTxAudioMeterLevel({
    isPoweredOn: true,
    isTransmitting: true,
    mode: 'CW',
    activeDigitalTx: 'CW',
    micEnabled: false,
    toneTelemetry: { mode: 'CW', markActive: false, freqHz: 700 },
    swr: 1.2,
    txPowerW: 50,
    nowSec: 1.5,
  });
  const cwKeyDown = computeTxAudioMeterLevel({
    isPoweredOn: true,
    isTransmitting: true,
    mode: 'CW',
    activeDigitalTx: 'CW',
    micEnabled: false,
    toneTelemetry: { mode: 'CW', markActive: true, freqHz: 700 },
    swr: 1.2,
    txPowerW: 50,
    nowSec: 1.5,
  });
  assert.equal(cwKeyUp.alcPct, 0);
  assert.ok(cwKeyDown.alcPct >= 45 && cwKeyDown.alcPct <= 85, `Expected normal CW key-down ALC, got ${cwKeyDown.alcPct}`);

  // SSB quiet room stays near zero ALC, normal speech peaks cleanly, higher compression raises ALC
  const ssbQuiet = computeTxAudioMeterLevel({
    isPoweredOn: true,
    isTransmitting: true,
    mode: 'USB',
    micEnabled: true,
    liveMicCallbackDb: -52,
    liveTxAnalyserDb: -54,
    compressionPct: 5,
    swr: 1.15,
    txPowerW: 50,
    nowSec: 2.0,
  });
  const ssbSoft = computeTxAudioMeterLevel({
    isPoweredOn: true,
    isTransmitting: true,
    mode: 'USB',
    micEnabled: true,
    liveMicCallbackDb: -26,
    compressionPct: 5,
    swr: 1.15,
    txPowerW: 50,
    nowSec: 2.0,
  });
  const ssbNormal = computeTxAudioMeterLevel({
    isPoweredOn: true,
    isTransmitting: true,
    mode: 'USB',
    micEnabled: true,
    liveMicCallbackDb: -15,
    compressionPct: 10,
    swr: 1.15,
    txPowerW: 50,
    nowSec: 2.0,
  });
  const ssbHighComp = computeTxAudioMeterLevel({
    isPoweredOn: true,
    isTransmitting: true,
    mode: 'USB',
    micEnabled: true,
    liveMicCallbackDb: -15,
    compressionPct: 85,
    swr: 1.15,
    txPowerW: 50,
    nowSec: 2.0,
  });
  assert.ok(ssbQuiet.alcPct <= 12, `Expected quiet SSB ALC <= 12%, got ${ssbQuiet.alcPct}`);
  assert.ok(ssbSoft.alcPct > ssbQuiet.alcPct && ssbNormal.alcPct > ssbSoft.alcPct);
  assert.ok(ssbNormal.alcPct >= 45 && ssbNormal.alcPct <= 75, `Expected nominal SSB ALC, got ${ssbNormal.alcPct}`);
  assert.ok(ssbHighComp.alcPct > ssbNormal.alcPct + 10, `Expected high compression ALC ${ssbHighComp.alcPct} > ${ssbNormal.alcPct}`);

  // High SWR foldback pushes ALC into red zone (>80%)
  const matchedSwr = computeTxAudioMeterLevel({
    isPoweredOn: true,
    isTransmitting: true,
    mode: 'FT8',
    activeDigitalTx: 'FT8',
    micEnabled: false,
    toneTelemetry: { mode: 'FT8', markActive: true, freqHz: 1500 },
    swr: 1.15,
    txPowerW: 50,
    nowSec: 3.0,
  });
  const highSwr = computeTxAudioMeterLevel({
    isPoweredOn: true,
    isTransmitting: true,
    mode: 'FT8',
    activeDigitalTx: 'FT8',
    micEnabled: false,
    toneTelemetry: { mode: 'FT8', markActive: true, freqHz: 1500 },
    swr: 4.5,
    txPowerW: 50,
    nowSec: 3.0,
  });
  assert.ok(highSwr.alcPct >= 85 && highSwr.alcPct > matchedSwr.alcPct + 20, `Expected SWR foldback ALC ${highSwr.alcPct} >> ${matchedSwr.alcPct}`);

  // TX power and PA boost scale ALC smoothly
  const qrp = computeTxAudioMeterLevel({
    isPoweredOn: true,
    isTransmitting: true,
    mode: 'FM',
    micEnabled: true,
    liveMicCallbackDb: -52,
    swr: 1.2,
    txPowerW: 5,
    paActive: false,
    nowSec: 4.0,
  });
  const highPowerPa = computeTxAudioMeterLevel({
    isPoweredOn: true,
    isTransmitting: true,
    mode: 'FM',
    micEnabled: true,
    liveMicCallbackDb: -52,
    swr: 1.2,
    txPowerW: 100,
    paActive: true,
    nowSec: 4.0,
  });
  assert.ok(highPowerPa.alcPct > qrp.alcPct + 10, `Expected high power + PA ALC ${highPowerPa.alcPct} > QRP ${qrp.alcPct}`);

  // ATU tuning engages ALC and rises under mismatch
  const atuMatched = computeTxAudioMeterLevel({
    isPoweredOn: true,
    isTransmitting: true,
    mode: 'USB',
    micEnabled: false,
    isTuningAtu: true,
    swr: 1.2,
    nowSec: 5.0,
  });
  const atuMismatch = computeTxAudioMeterLevel({
    isPoweredOn: true,
    isTransmitting: true,
    mode: 'USB',
    micEnabled: false,
    isTuningAtu: true,
    swr: 4.2,
    nowSec: 5.0,
  });
  assert.ok(atuMatched.alcPct >= 20 && atuMatched.alcPct <= 40);
  assert.ok(atuMismatch.alcPct > atuMatched.alcPct + 20);
});

test('SdrAudioEngine.playRxVoiceBulletin returns false promptly when muted or when AudioContext.resume stalls', async () => {
  const engine = new SdrAudioEngine();
  const dummyWav = new ArrayBuffer(64);

  // 1) Muted / 0 AF gain must return false immediately (never report started=true into a silent gain node)
  engine.setAudioEnabled(false);
  assert.equal(await engine.playRxVoiceBulletin(dummyWav, 1.0, 0), false);
  engine.setAudioEnabled(true);
  engine.setAfGainPct(0);
  assert.equal(await engine.playRxVoiceBulletin(dummyWav, 1.0, 0), false);

  // 2) Suspended AudioContext whose resume() never resolves must time out quickly (<1s) instead of hanging forever
  engine.setAfGainPct(68);
  const hangingCtx = {
    state: 'suspended',
    sampleRate: 48000,
    currentTime: 0,
    resume: () => new Promise<void>(() => {}),
    createBuffer: () => ({}),
    createBufferSource: () => ({ connect() {}, start() {} }),
    destination: {},
  };
  (engine as unknown as { ctx: unknown }).ctx = hangingCtx;
  const t0 = Date.now();
  const started = await engine.playRxVoiceBulletin(dummyWav, 1.0, 0);
  const elapsedMs = Date.now() - t0;
  assert.equal(started, false, 'Stalled AudioContext must return false so HTML5 fallback activates');
  assert.ok(elapsedMs < 1000, `Expected timeout <1000ms, got ${elapsedMs}ms`);
});

test('computeRxNoiseAgcDuckFactor keeps realistic HF white noise audible during weak and strong QSOs', () => {
  // Idle band: full normal HF band static
  const idle = computeRxNoiseAgcDuckFactor({
    bestSignalInPassband: false,
    bestSignalSnrDb: 0,
    isVoiceBulletinPlaying: false,
  });
  assert.equal(idle.noiseDuck, 1.0);
  assert.equal(idle.impulseDuck, 1.0);

  // Weak DX QSO in passband: gentle AGC settling, static remains strong so DX rides in band noise
  const weakQso = computeRxNoiseAgcDuckFactor({
    bestSignalInPassband: true,
    bestSignalSnrDb: 8,
    isVoiceBulletinPlaying: true,
  });
  assert.ok(
    weakQso.noiseDuck >= 0.65 && weakQso.noiseDuck < 1.0,
    `Expected weak QSO noiseDuck in [0.65, 1.0), got ${weakQso.noiseDuck}`
  );
  assert.ok(weakQso.impulseDuck >= 0.55);

  // Strong S9+25 QSO with active voice playback: AGC gently quiets hiss (~5-6 dB), never mutes or double-ducks
  const strongQso = computeRxNoiseAgcDuckFactor({
    bestSignalInPassband: true,
    bestSignalSnrDb: 40,
    isVoiceBulletinPlaying: true,
  });
  assert.ok(
    strongQso.noiseDuck >= 0.5 && strongQso.noiseDuck < weakQso.noiseDuck,
    `Expected strong QSO noiseDuck >= 0.50 and < weak QSO (${weakQso.noiseDuck}), got ${strongQso.noiseDuck}`
  );
  assert.ok(strongQso.impulseDuck >= 0.45);

  // Strong VoIP / CW / FT8 passband signal without voice bulletin also retains continuous noise floor
  const strongPassbandOnly = computeRxNoiseAgcDuckFactor({
    bestSignalInPassband: true,
    bestSignalSnrDb: 36,
    isVoiceBulletinPlaying: false,
  });
  assert.ok(
    strongPassbandOnly.noiseDuck >= 0.55 && strongPassbandOnly.noiseDuck < 0.85,
    `Expected strong passband noiseDuck in [0.55, 0.85), got ${strongPassbandOnly.noiseDuck}`
  );
});

test('SdrAudioEngine preserves continuous white noise gain during active AI voice QSOs and mutes on power off', () => {
  const makeParam = () => {
    const param = {
      value: 0,
      lastTarget: 0,
      cancelScheduledValues() {},
      setTargetAtTime(val: number) {
        param.value = val;
        param.lastTarget = val;
      },
      setValueAtTime(val: number) {
        param.value = val;
        param.lastTarget = val;
      },
    };
    return param;
  };

  const engine = new SdrAudioEngine();
  const noiseGain = { gain: makeParam() };
  const impulseGain = { gain: makeParam() };
  const masterGain = { gain: makeParam() };
  const voiceMasterGain = { gain: makeParam() };
  const voiceBulletinGain = { gain: makeParam() };
  const bandpassFilter = { frequency: makeParam(), Q: makeParam() };
  const notchFilter = { frequency: makeParam(), Q: makeParam() };

  const internal = engine as unknown as Record<string, unknown>;
  internal.ctx = { state: 'running', currentTime: 1.0 };
  internal.noiseGain = noiseGain;
  internal.impulseGain = impulseGain;
  internal.masterGain = masterGain;
  internal.voiceMasterGain = voiceMasterGain;
  internal.bandpassFilter = bandpassFilter;
  internal.notchFilter = notchFilter;

  const baseParams = {
    afGainPct: 68,
    rfGainPct: 75,
    noiseReductionPct: 48,
    notchPct: 0,
    noiseBlankerPct: 20,
    filterWidthKhz: 2.4,
    mode: 'USB' as const,
    isTransmitting: false,
    audioEnabled: true,
    noiseFloorDbm: -108,
    bestSignalSnrDb: 0,
    bestSignalInPassband: false,
    auroraFlutter: 0,
    isPoweredOn: true,
  };

  // 1) Idle band baseline
  engine.updateParams(baseParams);
  const idleNoise = noiseGain.gain.lastTarget;
  const idleImpulse = impulseGain.gain.lastTarget;
  assert.ok(idleNoise > 0.05, `Expected audible idle white noise gain, got ${idleNoise}`);
  assert.ok(idleImpulse > 0.05, `Expected audible idle QRN impulse gain, got ${idleImpulse}`);

  // 2) Active strong S9+20 Roaming AI voice QSO playing simultaneously
  internal.voiceBulletinSrc = { stop() {}, disconnect() {}, detune: makeParam() };
  internal.voiceBulletinGain = voiceBulletinGain;
  internal.voiceBulletinAudible = true;
  engine.updateParams({
    ...baseParams,
    bestSignalInPassband: true,
    bestSignalSnrDb: 34,
  });
  const qsoNoise = noiseGain.gain.lastTarget;
  const qsoImpulse = impulseGain.gain.lastTarget;
  assert.ok(
    qsoNoise >= idleNoise * 0.5 && qsoNoise < idleNoise,
    `Expected QSO white noise (${qsoNoise}) to stay >= 50% of idle (${idleNoise}) while gently settling`
  );
  assert.ok(
    qsoImpulse >= idleImpulse * 0.45,
    `Expected QSO QRN impulse (${qsoImpulse}) to remain alive (>= 45% of idle ${idleImpulse})`
  );

  // 3) Turning antenna beam into a null fades voice gain cleanly to 0 and releases AGC back toward idle static
  engine.updateParams({
    ...baseParams,
    bestSignalInPassband: false,
    bestSignalSnrDb: 0,
  });
  engine.setRxVoiceBulletinParams(0, 0);
  assert.equal(voiceBulletinGain.gain.lastTarget, 0, 'Off-beam null must fade voice gain cleanly to 0');
  assert.equal(noiseGain.gain.lastTarget, idleNoise, 'Off-beam null must release AGC back to full idle band static');

  // 4) Power off must still silence white noise & QRN completely
  engine.updateParams({ ...baseParams, isPoweredOn: false });
  assert.equal(noiseGain.gain.lastTarget, 0);
  assert.equal(impulseGain.gain.lastTarget, 0);
});




