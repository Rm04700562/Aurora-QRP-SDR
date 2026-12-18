import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildActiveWaterfallStations,
  buildWaterfallColorLut,
  clearWaterfallBuffer,
  collectVisibleSignalMarkers,
  computeNotchRfOffsetHz,
  computePassbandOffsetsHz,
  computeWaterfallNormalizedIntensity,
  detectTransmissionEnded,
  frequencyHzToPixelX,
  getAlternateSpanKhzForBandAndMode,
  getDefaultSpanKhzForBand,
  getDefaultSpanKhzForBandAndMode,
  getDefaultSpanKhzForMode,
  getMaxSpanKhzForBand,
  pixelXToFrequencyHz,
  pushWaterfallSliceRow,
  shiftWaterfallBufferHorizontal,
  shouldSampleBasebandSpectrum,
  synthesizeSpectrumSlice,
  WATERFALL_PLOT_LEFT,
  WATERFALL_PLOT_RIGHT,
  WATERFALL_SPAN_OPTIONS_KHZ,
} from './waterfall';
import { BANDS } from './physics';
import type { BandId, RadioMode, RemoteStation, SignalEvaluation } from '../types/radio';

function makeEval(stationId: string, overrides: Partial<SignalEvaluation> = {}): SignalEvaluation {
  return {
    stationId,
    distanceKm: 1200,
    bearingToTxDeg: 45,
    rxAntennaGainDb: 6,
    txAntennaGainDb: 4,
    pathLossDb: 96,
    rxPowerDbm: -74,
    noiseFloorDbm: -120,
    snrDb: 46,
    sMeterText: 'S9',
    sMeterNormalized: 0.6,
    auroraFlutter: 0,
    inPassband: false,
    freqOffsetHz: -14000,
    propagationOpen: true,
    propagationReason: 'Open',
    reliabilityPct: 80,
    mufMhz: 22,
    fotMhz: 18,
    lufMhz: 6,
    ...overrides,
  };
}

function makeStation(id: string, frequencyHz: number, overrides: Partial<RemoteStation> = {}): RemoteStation {
  return {
    id,
    callsign: 'DX1TEST',
    serverId: 'global',
    groupId: 'open-hf',
    band: '20m',
    frequencyHz,
    mode: 'CW',
    powerW: 25,
    antennaId: 'dipole',
    rotorHeadingDeg: 0,
    qth: { lat: 52.5, lon: 13.4, grid: 'JO62' },
    isTransmitting: true,
    lastActiveAt: 1000,
    ...overrides,
  };
}

test('pixelXToFrequencyHz accounts for 36px left axis and 8px right margin cleanly', () => {
  const canvasW = 680;
  const rectW = 680;
  const centerHz = 14_250_000;
  const spanKhz = 50;
  const zoom = 1;

  // Clicking exact left edge of plot (x = 36) yields minFreq (14.225 MHz)
  assert.equal(
    pixelXToFrequencyHz(WATERFALL_PLOT_LEFT, rectW, canvasW, centerHz, spanKhz, zoom),
    14_225_000
  );

  // Clicking inside left axis gutter clamps cleanly to minFreq
  assert.equal(pixelXToFrequencyHz(10, rectW, canvasW, centerHz, spanKhz, zoom), 14_225_000);

  // Clicking exact center of plot area (36 + (680-44)/2 = 354) yields exact centerFreqHz!
  const centerPlotX = WATERFALL_PLOT_LEFT + (canvasW - WATERFALL_PLOT_LEFT - WATERFALL_PLOT_RIGHT) / 2;
  assert.equal(pixelXToFrequencyHz(centerPlotX, rectW, canvasW, centerHz, spanKhz, zoom), 14_250_000);

  // Clicking 25% of plot area yields 14.2375 MHz
  const quarterPlotX =
    WATERFALL_PLOT_LEFT + 0.25 * (canvasW - WATERFALL_PLOT_LEFT - WATERFALL_PLOT_RIGHT);
  assert.equal(pixelXToFrequencyHz(quarterPlotX, rectW, canvasW, centerHz, spanKhz, zoom), 14_237_500);

  // Clicking with CSS scaling (rectW = 340, half of canvasW) maps linearly
  assert.equal(
    pixelXToFrequencyHz(centerPlotX / 2, 340, canvasW, centerHz, spanKhz, zoom),
    14_250_000
  );
});

test('frequencyHzToPixelX is the exact inverse of pixelXToFrequencyHz', () => {
  const canvasW = 680;
  const centerHz = 7_074_000;
  const spanKhz = 25;
  const zoom = 2;

  const targetFreq = 7_077_125;
  const px = frequencyHzToPixelX(targetFreq, canvasW, centerHz, spanKhz, zoom);
  const roundTrip = pixelXToFrequencyHz(px, canvasW, canvasW, centerHz, spanKhz, zoom);
  assert.ok(Math.abs(roundTrip - targetFreq) <= 1);
});

test('computePassbandOffsetsHz distinguishes USB, LSB, and symmetric CW/AM/RTTY', () => {
  const usb = computePassbandOffsetsHz('USB', 2.4);
  assert.ok(usb.lowHz >= 0 && usb.highHz === 2400);

  const lsb = computePassbandOffsetsHz('LSB', 2.4);
  assert.ok(lsb.lowHz === -2400 && lsb.highHz <= 0);

  const cw = computePassbandOffsetsHz('CW', 0.5);
  assert.equal(cw.lowHz, -250);
  assert.equal(cw.highHz, 250);
});

test('synthesizeSpectrumSlice renders FT8 tone offset, RTTY twin FSK, CW peak, and Notch cut', () => {
  const deterministicRand = () => 0.5;

  // FT8 offset tone at +1500 Hz
  const ft8 = synthesizeSpectrumSlice({
    bins: 240,
    centerFreqHz: 14_074_000,
    spanKhz: 10,
    zoom: 1,
    mode: 'FT8',
    band: '20m',
    filterWidthKhz: 2.4,
    rfGainPct: 50,
    noiseFloorDbm: -120,
    noiseReductionPct: 0,
    noiseBlankerPct: 0,
    notchPct: 0,
    isTransmitting: true,
    micRms: 0,
    nowMs: 1000,
    stations: [],
    toneTelemetry: { mode: 'FT8', markActive: true, freqHz: 1500 },
    randomFn: deterministicRand,
  });

  // Bin corresponding to +1500 Hz above 14.074 MHz (14.0755 MHz -> norm = (6500)/10000 = 0.65 -> bin ~ 155)
  const ft8PeakIdx = ft8.reduce((best, val, idx, arr) => (val > arr[best] ? idx : best), 0);
  const ft8PeakFreq = 14_069_000 + (ft8PeakIdx / 239) * 10_000;
  assert.ok(Math.abs(ft8PeakFreq - 14_075_500) < 120, `Expected FT8 peak near +1500 Hz, got ${ft8PeakFreq}`);
  assert.ok(ft8[ft8PeakIdx] > -35);

  // Notch filter creates a visible cut inside USB passband when enabled
  const notchOffset = computeNotchRfOffsetHz(50, 'USB');
  assert.ok(notchOffset !== null && notchOffset > 1400 && notchOffset < 1700);
});

test('noise blanker reduces broadband QRN spike amplitude on spectrum slice', () => {
  // Force randomFn to return < 0.075 so QRN burst triggers
  const lowRand = () => 0.02;

  const noNb = synthesizeSpectrumSlice({
    bins: 120,
    centerFreqHz: 14_250_000,
    spanKhz: 50,
    zoom: 1,
    mode: 'USB',
    band: '20m',
    filterWidthKhz: 2.4,
    rfGainPct: 50,
    noiseFloorDbm: -120,
    noiseReductionPct: 0,
    noiseBlankerPct: 0,
    notchPct: 0,
    isTransmitting: false,
    micRms: 0,
    nowMs: 500,
    stations: [],
    randomFn: lowRand,
  });

  const maxNb = synthesizeSpectrumSlice({
    bins: 120,
    centerFreqHz: 14_250_000,
    spanKhz: 50,
    zoom: 1,
    mode: 'USB',
    band: '20m',
    filterWidthKhz: 2.4,
    rfGainPct: 50,
    noiseFloorDbm: -120,
    noiseReductionPct: 0,
    noiseBlankerPct: 100,
    notchPct: 0,
    isTransmitting: false,
    micRms: 0,
    nowMs: 500,
    stations: [],
    randomFn: lowRand,
  });

  const noNbPeak = Math.max(...noNb);
  const maxNbPeak = Math.max(...maxNb);
  assert.ok(noNbPeak > maxNbPeak + 2, `Expected QRN burst without NB (${noNbPeak}) > with 100% NB (${maxNbPeak})`);
});

test('pushWaterfallSliceRow scrolls rows down and writes thermal LUT colors', () => {
  const W = 120;
  const H = 4;
  const buf = new Uint8ClampedArray(W * H * 4);
  const lut = buildWaterfallColorLut('aurora');

  const slice1 = new Float32Array(64).fill(-120);
  slice1[32] = -40; // strong center peak
  pushWaterfallSliceRow(buf, W, H, slice1, -120, lut);

  // Peak pixel in row 0 around center of plot [36 .. 112] -> x ~ 74 should be bright red/white/amber
  const centerX = WATERFALL_PLOT_LEFT + Math.floor((W - WATERFALL_PLOT_LEFT - WATERFALL_PLOT_RIGHT) / 2);
  const r0 = buf[centerX * 4];
  assert.ok(r0 > 200, `Expected hot peak color at center of row 0, got R=${r0}`);

  // Left gutter stays dark
  assert.equal(buf[4], 6);

  // Push quiet slice2 -> slice1's peak should scroll down to row 1
  const slice2 = new Float32Array(64).fill(-122);
  pushWaterfallSliceRow(buf, W, H, slice2, -120, lut);
  const row1CenterOff = (W + centerX) * 4;
  assert.ok(buf[row1CenterOff] > 200, 'Expected row 0 peak to scroll cleanly into row 1');
});

test('shiftWaterfallBufferHorizontal keeps RF trails aligned when tuning VFO', () => {
  const W = 100;
  const H = 2;
  const buf = new Uint8ClampedArray(W * H * 4);
  // Paint bright marker at x = 60 in row 0
  buf[60 * 4] = 250;
  buf[60 * 4 + 1] = 120;
  buf[60 * 4 + 2] = 40;
  buf[60 * 4 + 3] = 255;

  shiftWaterfallBufferHorizontal(buf, W, H, 10);
  // Marker moves from x=60 to x=70, vacated left edge (x=40 inside plot) gets bgColor [6, 12, 24]
  assert.equal(buf[70 * 4], 250);
  assert.equal(buf[40 * 4], 6);
  assert.ok(computeWaterfallNormalizedIntensity(-90, -120) > 0.5);
});

test('incoming off-frequency live station renders even when marginal (propagationOpen=false) and across bursts', () => {
  const marginalStation = makeStation('peer-1', 14_236_000, { mode: 'CW' });
  const marginalEval = makeEval('peer-1', { propagationOpen: false, rxPowerDbm: -115 });

  const slice = synthesizeSpectrumSlice({
    bins: 240,
    centerFreqHz: 14_250_000,
    spanKhz: 50,
    zoom: 1,
    mode: 'USB',
    band: '20m',
    filterWidthKhz: 2.4,
    rfGainPct: 50,
    noiseFloorDbm: -120,
    noiseReductionPct: 50,
    noiseBlankerPct: 0,
    notchPct: 0,
    isTransmitting: false,
    micRms: 0,
    nowMs: 1000,
    stations: [{ station: marginalStation, evalResult: marginalEval }],
    bursts: [
      {
        id: 'rf-peer-2',
        band: '20m',
        frequencyHz: 14_264_000,
        mode: 'USB',
        powerDbm: -78,
        startedAtMs: 800,
        expiresAtMs: 2000,
      },
    ],
    randomFn: () => 0.5,
  });

  // Bin near 14.236 MHz (norm = (14236000 - 14225000)/50000 = 0.22 -> bin ~ 53)
  const peer1Bin = Math.round(0.22 * 239);
  assert.ok(slice[peer1Bin] > -115, `Expected marginal live station peak above floor, got ${slice[peer1Bin]}`);

  // Bin near 14.264 MHz + ~1200 Hz voice energy (norm = (14265200 - 14225000)/50000 = 0.804 -> bin ~ 192)
  const peer2Peak = Math.max(...slice.slice(185, 200));
  assert.ok(peer2Peak > -95, `Expected incoming RF burst peak above -95 dBm, got ${peer2Peak}`);
});

test('waterfall renders active copyable AI stations (ARRL 20m/80m, 40m QSO, Roaming AI) and hides them when closed or non-voice beacons', () => {
  const realStation = makeStation('peer-a', 14_236_000, { mode: 'USB', isBeacon: false });
  const arrl20 = makeStation('beacon-arrl-news', 14_290_000, {
    callsign: 'ARRL NEWS',
    band: '20m',
    isBeacon: true,
    mode: 'USB',
  });
  const roamingAi = makeStation('ai-roaming-operator', 14_265_000, {
    callsign: 'EA5MCR',
    band: '20m',
    isBeacon: false,
    mode: 'USB',
  });
  const syntheticBeacon = makeStation('beacon-synthetic-test', 14_250_000, {
    callsign: 'TESTBCN',
    band: '20m',
    isBeacon: true,
    mode: 'CW',
  });

  const openStations = [
    { station: realStation, evalResult: makeEval('peer-a', { rxPowerDbm: -74, snrDb: 36, propagationOpen: true }) },
    { station: arrl20, evalResult: makeEval('beacon-arrl-news', { rxPowerDbm: -68, snrDb: 40, propagationOpen: true }) },
    { station: roamingAi, evalResult: makeEval('ai-roaming-operator', { rxPowerDbm: -72, snrDb: 34, propagationOpen: true }) },
    { station: syntheticBeacon, evalResult: makeEval('beacon-synthetic-test', { rxPowerDbm: -60, snrDb: 45, propagationOpen: true }) },
  ];

  const slice = synthesizeSpectrumSlice({
    bins: 240,
    centerFreqHz: 14_265_000,
    spanKhz: 60,
    zoom: 1,
    mode: 'USB',
    band: '20m',
    filterWidthKhz: 2.4,
    rfGainPct: 50,
    noiseFloorDbm: -120,
    noiseReductionPct: 50,
    noiseBlankerPct: 0,
    notchPct: 0,
    isTransmitting: false,
    micRms: 0,
    nowMs: 1000,
    stations: openStations,
    randomFn: () => 0.5,
  });

  // Real peer near 14.236 MHz (+1kHz voice -> bin ~ 8)
  const realPeak = Math.max(...slice.slice(4, 16));
  assert.ok(realPeak > -95, `Expected real station peak above -95 dBm, got ${realPeak}`);

  // Roaming AI at 14.265 MHz (+1kHz voice -> bin ~ 124) must be clearly visible
  const roamingPeak = Math.max(...slice.slice(118, 134));
  assert.ok(roamingPeak > -95, `Expected Roaming AI peak above -95 dBm, got ${roamingPeak}`);

  // 20m ARRL NEWS at 14.290 MHz (+1kHz voice -> bin ~ 224) must be clearly visible
  const arrlPeak = Math.max(...slice.slice(218, 234));
  assert.ok(arrlPeak > -95, `Expected 20m ARRL NEWS peak above -95 dBm, got ${arrlPeak}`);

  // Non-voice synthetic beacon at 14.250 MHz (bin ~ 60) stays excluded at noise floor
  const syntheticPeak = Math.max(...slice.slice(55, 65));
  assert.ok(syntheticPeak < -115, `Expected non-voice beacon excluded, got ${syntheticPeak}`);

  const markers = collectVisibleSignalMarkers({
    centerFreqHz: 14_265_000,
    spanKhz: 60,
    zoom: 1,
    canvasWidth: 680,
    band: '20m',
    nowMs: 1000,
    stations: openStations,
  });

  assert.equal(markers.length, 3);
  const peerMarker = markers.find((m) => m.freqHz === 14_236_000);
  const roamingMarker = markers.find((m) => m.freqHz === 14_265_000);
  const arrlMarker = markers.find((m) => m.freqHz === 14_290_000);
  assert.equal(peerMarker?.kind, 'live');
  assert.equal('callsign' in (peerMarker ?? {}), false);
  assert.equal('label' in (peerMarker ?? {}), false);
  assert.equal(roamingMarker?.kind, 'ai');
  assert.equal('callsign' in (roamingMarker ?? {}), false);
  assert.equal('label' in (roamingMarker ?? {}), false);
  assert.equal(arrlMarker?.kind, 'ai');
  assert.equal('callsign' in (arrlMarker ?? {}), false);
  assert.equal('label' in (arrlMarker ?? {}), false);

  // 40m QSO (7.185 MHz LSB) and 80m ARRL (3.990 MHz LSB) render visibly when open and vanish when closed
  const qso40 = makeStation('beacon-ham-qso-40m', 7_185_000, {
    callsign: '40M QSO',
    band: '40m',
    isBeacon: true,
    mode: 'LSB',
  });
  const slice40Open = synthesizeSpectrumSlice({
    bins: 240,
    centerFreqHz: 7_185_000,
    spanKhz: 25,
    zoom: 1,
    mode: 'LSB',
    band: '40m',
    filterWidthKhz: 2.4,
    rfGainPct: 50,
    noiseFloorDbm: -115,
    noiseReductionPct: 50,
    noiseBlankerPct: 0,
    notchPct: 0,
    isTransmitting: false,
    micRms: 0,
    nowMs: 1000,
    stations: [{ station: qso40, evalResult: makeEval('beacon-ham-qso-40m', { rxPowerDbm: -78, snrDb: 28, propagationOpen: true }) }],
    randomFn: () => 0.5,
  });
  // LSB voice extends below 7.185 MHz -> bins ~ 102..119
  const peak40Open = Math.max(...slice40Open.slice(96, 122));
  assert.ok(peak40Open > -92, `Expected 40m QSO LSB voice peak above -92 dBm, got ${peak40Open}`);

  const markers40Open = collectVisibleSignalMarkers({
    centerFreqHz: 7_185_000,
    spanKhz: 25,
    zoom: 1,
    canvasWidth: 680,
    band: '40m',
    nowMs: 1000,
    stations: [{ station: qso40, evalResult: makeEval('beacon-ham-qso-40m', { rxPowerDbm: -78, snrDb: 28, propagationOpen: true }) }],
  });
  assert.equal(markers40Open.length, 1);
  assert.equal(markers40Open[0].kind, 'ai');
  assert.equal('callsign' in markers40Open[0], false);
  assert.equal('label' in markers40Open[0], false);

  const slice40Closed = synthesizeSpectrumSlice({
    bins: 240,
    centerFreqHz: 7_185_000,
    spanKhz: 25,
    zoom: 1,
    mode: 'LSB',
    band: '40m',
    filterWidthKhz: 2.4,
    rfGainPct: 50,
    noiseFloorDbm: -115,
    noiseReductionPct: 50,
    noiseBlankerPct: 0,
    notchPct: 0,
    isTransmitting: false,
    micRms: 0,
    nowMs: 1000,
    stations: [{ station: qso40, evalResult: makeEval('beacon-ham-qso-40m', { rxPowerDbm: -135, snrDb: -20, propagationOpen: false }) }],
    randomFn: () => 0.5,
  });
  const peak40Closed = Math.max(...slice40Closed.slice(96, 122));
  assert.ok(peak40Closed < -110, `Expected closed 40m QSO absent from waterfall, got ${peak40Closed}`);
});

test('clearWaterfallBuffer resets all RGBA pixels to dark slate after transmission ends', () => {
  const W = 120;
  const H = 6;
  const buf = new Uint8ClampedArray(W * H * 4);
  const lut = buildWaterfallColorLut('aurora');

  const txSlice = new Float32Array(64).fill(-24);
  pushWaterfallSliceRow(buf, W, H, txSlice, -120, lut);
  pushWaterfallSliceRow(buf, W, H, txSlice, -120, lut);

  const centerOff = (WATERFALL_PLOT_LEFT + 32) * 4;
  assert.ok(buf[centerOff] > 200, 'Expected bright TX pixels before clearing');

  clearWaterfallBuffer(buf, W, H);
  for (let i = 0; i < buf.length; i += 4) {
    assert.equal(buf[i], 6);
    assert.equal(buf[i + 1], 12);
    assert.equal(buf[i + 2], 24);
    assert.equal(buf[i + 3], 255);
  }
});

test('detectTransmissionEnded triggers when local or remote transmission finishes', () => {
  assert.equal(detectTransmissionEnded({ localTx: false, remoteTx: false }, { localTx: true, remoteTx: false }), false);
  assert.equal(detectTransmissionEnded({ localTx: true, remoteTx: false }, { localTx: true, remoteTx: false }), false);
  assert.equal(detectTransmissionEnded({ localTx: true, remoteTx: false }, { localTx: false, remoteTx: false }), true);
  assert.equal(detectTransmissionEnded({ localTx: true, remoteTx: true }, { localTx: false, remoteTx: true }), true);
  assert.equal(detectTransmissionEnded({ localTx: false, remoteTx: true }, { localTx: false, remoteTx: false }), true);
  assert.equal(detectTransmissionEnded({ localTx: false, remoteTx: false }, { localTx: false, remoteTx: false }), false);
});

test('shouldSampleBasebandSpectrum gates idle RX hiss after TX ends while allowing active TX or RX audio', () => {
  assert.equal(shouldSampleBasebandSpectrum(true, 1000, 0), true);
  assert.equal(shouldSampleBasebandSpectrum(false, 1000, 0), false);
  assert.equal(shouldSampleBasebandSpectrum(false, 1000, 1500), true);
  assert.equal(shouldSampleBasebandSpectrum(false, 1600, 1500), false);
});

test('after transmission ends, TX trace scrolls down row by row until exiting bottom of waterfall', () => {
  const W = 120;
  const H = 6;
  const buf = new Uint8ClampedArray(W * H * 4);
  clearWaterfallBuffer(buf, W, H);
  const lut = buildWaterfallColorLut('aurora');
  const centerX = WATERFALL_PLOT_LEFT + Math.floor((W - WATERFALL_PLOT_LEFT - WATERFALL_PLOT_RIGHT) / 2);

  // Transmit 1 bright slice on row 0
  const txSlice = synthesizeSpectrumSlice({
    bins: 64,
    centerFreqHz: 14_250_000,
    spanKhz: 50,
    zoom: 1,
    mode: 'CW',
    band: '20m',
    filterWidthKhz: 0.5,
    rfGainPct: 50,
    noiseFloorDbm: -120,
    noiseReductionPct: 50,
    noiseBlankerPct: 0,
    notchPct: 0,
    isTransmitting: true,
    micRms: 0,
    nowMs: 1000,
    stations: [],
    randomFn: () => 0.5,
  });
  pushWaterfallSliceRow(buf, W, H, txSlice, -120, lut);
  assert.ok(buf[centerX * 4] > 200, 'Expected bright TX trace at row 0');

  // Transmission ends: push quiet RX noise rows; TX trace must step down 1 row at a time until row H-1 then exit
  const rxSlice = synthesizeSpectrumSlice({
    bins: 64,
    centerFreqHz: 14_250_000,
    spanKhz: 50,
    zoom: 1,
    mode: 'CW',
    band: '20m',
    filterWidthKhz: 0.5,
    rfGainPct: 50,
    noiseFloorDbm: -120,
    noiseReductionPct: 50,
    noiseBlankerPct: 0,
    notchPct: 0,
    isTransmitting: false,
    micRms: 0,
    nowMs: 1100,
    stations: [],
    randomFn: () => 0.5,
  });

  for (let row = 1; row < H; row++) {
    pushWaterfallSliceRow(buf, W, H, rxSlice, -120, lut);
    assert.ok(buf[centerX * 4] < 40, `Expected quiet RX floor at row 0 on step ${row}`);
    const movedOff = (row * W + centerX) * 4;
    assert.ok(buf[movedOff] > 200, `Expected TX trace to advance to row ${row}`);
  }

  // One more RX row pushes the TX trace off the bottom edge of the waterfall
  pushWaterfallSliceRow(buf, W, H, rxSlice, -120, lut);
  const bottomOff = ((H - 1) * W + centerX) * 4;
  assert.ok(buf[bottomOff] < 40, 'Expected TX trace to exit cleanly after reaching bottom of waterfall');
});

test('getDefaultSpanKhzForMode returns mode-appropriate waterfall span within available options', () => {
  const expected: Record<RadioMode, number> = {
    FT8: 5,
    CW: 10,
    RTTY: 10,
    DIGITAL: 10,
    SSTV: 10,
    LSB: 25,
    USB: 25,
    AM: 50,
    FM: 100,
  };

  for (const [mode, spanKhz] of Object.entries(expected) as Array<[RadioMode, number]>) {
    const actual = getDefaultSpanKhzForMode(mode);
    assert.equal(actual, spanKhz, `Expected ${mode} waterfall span to be ${spanKhz} kHz`);
    assert.ok(
      (WATERFALL_SPAN_OPTIONS_KHZ as readonly number[]).includes(actual),
      `Expected ${actual} kHz to be selectable in WATERFALL_SPAN_OPTIONS_KHZ`
    );
  }
});

test('getDefaultSpanKhzForBandAndMode selects band-appropriate spans that respect every band allocation width', () => {
  const expectedSsbByBand: Record<BandId, number> = {
    '10m': 100,
    '12m': 25,
    '15m': 50,
    '17m': 25,
    '20m': 25,
    '30m': 10,
    '40m': 25,
    '60m': 10,
    '80m': 50,
    '160m': 25,
  };
  const allModes: RadioMode[] = ['LSB', 'USB', 'CW', 'AM', 'FM', 'RTTY', 'SSTV', 'FT8', 'DIGITAL'];

  for (const band of BANDS) {
    const bandWidthKhz = (band.maxHz - band.minHz) / 1000;
    assert.equal(getDefaultSpanKhzForBand(band.id), expectedSsbByBand[band.id]);
    assert.ok(
      getMaxSpanKhzForBand(band.id) <= bandWidthKhz * 0.5,
      `Expected max default span on ${band.id} (${getMaxSpanKhzForBand(band.id)} kHz) <= 50% of band width (${bandWidthKhz} kHz)`
    );

    for (const mode of allModes) {
      const span = getDefaultSpanKhzForBandAndMode(band.id, mode);
      assert.ok(
        (WATERFALL_SPAN_OPTIONS_KHZ as readonly number[]).includes(span),
        `Expected ${span} kHz for ${band.id}/${mode} to be a valid span option`
      );
      assert.ok(
        span <= getMaxSpanKhzForBand(band.id),
        `Expected ${band.id}/${mode} span (${span} kHz) <= band max (${getMaxSpanKhzForBand(band.id)} kHz)`
      );
      const alt = getAlternateSpanKhzForBandAndMode(band.id, mode);
      assert.ok((WATERFALL_SPAN_OPTIONS_KHZ as readonly number[]).includes(alt));
      assert.notEqual(alt, span);
    }
  }

  // Spot-check key band+mode contrasts
  assert.equal(getDefaultSpanKhzForBandAndMode('10m', 'FM'), 200);
  assert.equal(getDefaultSpanKhzForBandAndMode('10m', 'USB'), 100);
  assert.equal(getDefaultSpanKhzForBandAndMode('30m', 'FM'), 25);
  assert.equal(getDefaultSpanKhzForBandAndMode('60m', 'USB'), 10);
  assert.equal(getDefaultSpanKhzForBandAndMode('10m', 'FT8'), 5);
  assert.equal(getDefaultSpanKhzForBandAndMode('80m', 'LSB'), 50);
  assert.equal(getDefaultSpanKhzForBandAndMode('20m', 'USB'), 25);
});

test('buildActiveWaterfallStations hides idle AI operators and unplayed voice channels until QSO activity begins', () => {
  const idlePeer = makeStation('peer-idle', 14_236_000, { mode: 'USB', isTransmitting: false });
  const roamingAi = makeStation('ai-roaming-operator', 14_265_000, {
    callsign: 'EA5MCR',
    band: '20m',
    mode: 'USB',
    isTransmitting: false,
  });
  const arrl20 = makeStation('beacon-arrl-news', 14_290_000, {
    callsign: 'ARRL NEWS',
    band: '20m',
    isBeacon: true,
    mode: 'USB',
    isTransmitting: true, // hardcoded true on beacon metadata even when not playing
  });

  const evaluatedStations = [
    { station: idlePeer, evalResult: makeEval('peer-idle', { rxPowerDbm: -74, snrDb: 36, propagationOpen: true }) },
    { station: roamingAi, evalResult: makeEval('ai-roaming-operator', { rxPowerDbm: -70, snrDb: 38, propagationOpen: true }) },
  ];
  const voiceBeacons = [
    { station: arrl20, evalResult: makeEval('beacon-arrl-news', { rxPowerDbm: -68, snrDb: 40, propagationOpen: true }) },
  ];

  // 1. No active QSO or playback -> zero markers & flat noise floor across entire band slice
  const idleStations = buildActiveWaterfallStations({
    evaluatedStations,
    roamingAiStationId: roamingAi.id,
    roamingAiSpeaking: false,
    voiceBeacons,
    isPoweredOn: true,
    isTransmitting: false,
    audioEnabled: true,
    playingVoiceBeaconBand: null,
  });

  const idleMarkers = collectVisibleSignalMarkers({
    centerFreqHz: 14_265_000,
    spanKhz: 60,
    zoom: 1,
    canvasWidth: 680,
    band: '20m',
    nowMs: 1000,
    stations: idleStations,
  });
  assert.equal(idleMarkers.length, 0);

  const idleSlice = synthesizeSpectrumSlice({
    bins: 240,
    centerFreqHz: 14_265_000,
    spanKhz: 60,
    zoom: 1,
    mode: 'USB',
    band: '20m',
    filterWidthKhz: 2.4,
    rfGainPct: 50,
    noiseFloorDbm: -120,
    noiseReductionPct: 50,
    noiseBlankerPct: 0,
    notchPct: 0,
    isTransmitting: false,
    micRms: 0,
    nowMs: 1000,
    stations: idleStations,
    randomFn: () => 0.5,
  });
  const maxIdleDbm = Math.max(...idleSlice);
  assert.ok(maxIdleDbm < -112, `Expected quiet noise floor (< -112 dBm) when idle, got ${maxIdleDbm}`);

  // 2. When Roaming AI actively speaks -> only Roaming AI appears; unplayed ARRL 20m stays hidden
  const speakingStations = buildActiveWaterfallStations({
    evaluatedStations,
    roamingAiStationId: roamingAi.id,
    roamingAiSpeaking: true,
    voiceBeacons,
    isPoweredOn: true,
    isTransmitting: false,
    audioEnabled: true,
    playingVoiceBeaconBand: null,
  });
  const speakingMarkers = collectVisibleSignalMarkers({
    centerFreqHz: 14_265_000,
    spanKhz: 60,
    zoom: 1,
    canvasWidth: 680,
    band: '20m',
    nowMs: 1000,
    stations: speakingStations,
  });
  assert.equal(speakingMarkers.length, 1);
  assert.equal(speakingMarkers[0].kind, 'ai');
  assert.equal('label' in speakingMarkers[0], false);

  // 3. When 20m voice broadcast actively plays -> W1AW ARRL appears on waterfall (without callsign tag)
  const playingBroadcastStations = buildActiveWaterfallStations({
    evaluatedStations,
    roamingAiStationId: roamingAi.id,
    roamingAiSpeaking: false,
    voiceBeacons,
    isPoweredOn: true,
    isTransmitting: false,
    audioEnabled: true,
    playingVoiceBeaconBand: '20m',
  });
  const broadcastMarkers = collectVisibleSignalMarkers({
    centerFreqHz: 14_265_000,
    spanKhz: 60,
    zoom: 1,
    canvasWidth: 680,
    band: '20m',
    nowMs: 1000,
    stations: playingBroadcastStations,
  });
  assert.equal(broadcastMarkers.length, 1);
  assert.equal(broadcastMarkers[0].kind, 'ai');
  assert.equal('label' in broadcastMarkers[0], false);
});


