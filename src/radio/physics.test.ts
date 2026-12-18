import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ANTENNAS,
  applyPropagationPreset,
  BANDS,
  buildConditionsFromDr2wDataset,
  calculateBearingDeg,
  clampFrequencyToBand,
  clampSMeterDbPerStep,
  computeAntennaGainDb,
  computeAntennaTakeoffBonusDb,
  computeDr2wAreaSnrDb,
  computeGreyLineTerminator,
  computeHourlyPropagationSnapshot,
  computeMufMhz,
  computePowerAmpOutput,
  computePropagationPathLossDb,
  computeRxSMeterReading,
  computeSwr,
  computeTxFoldbackPower,
  computeTxSMeterReading,
  DEFAULT_PROPAGATION,
  DEFAULT_S_METER_DB_PER_STEP,
  DEFAULT_TX_POWER_W,
  deriveDr2w160mGrid,
  deriveDr2w60mGrid,
  DR2W_AURORA_HEX,
  dbmToNormalizedMeter,
  dbmToSMeterText,
  dr2wSnrToHexColor,
  dr2wSnrToModeHint,
  dr2wSnrToSUnit,
  evaluateAllWorldRegions,
  evaluateBandCondition,
  evaluateGlobalPropagationCell,
  evaluateRemoteSignal,
  evaluateVoacap24HourForecast,
  evaluateVoacapCoverageFromQth,
  evaluateVoacapPath,
  formatFrequencyMhz,
  getAntennaSpec,
  getBandPropagationStyle,
  getBandSpec,
  getDr2wBandStyle,
  getEffectiveAntennaBandPerformance,
  getLeftBandButtonClass,
  getMsUntilNextUtcHour,
  getNextTopOfHourUtcLabel,
  getSMeterS1ThresholdDbm,
  getSubsolarPoint,
  hasSendableMorse,
  haversineDistanceKm,
  isLiveDr2wActive,
  isPropagationSnapshotStale,
  isSameFrequencyAndPropagationOpen,
  isSwrHigh,
  latLonFromMaidenhead,
  maidenheadFromLatLon,
  MAX_PA_POWER_W,
  MAX_TX_POWER_W,
  morseDurationMs,
  morseTimeline,
  parseNoaaSwpcFeeds,
  resolveNearestDr2wArea,
  sampleDr2wGridSnrDb,
  sanitizeCwText,
  sfiFromDr2wSsn,
  ssnFromSfi,
  stepMeterNeedleNormalized,
  stepRotorToward,
  syncLivePropagationClock,
  textToMorse,
} from './physics';
import type { BandId, Dr2wLiveDataset } from '../types/radio';
import {
  ALL_VOICE_BEACONS,
  ARRL_NEWS_BEACON,
  ARRL_NEWS_BEACON_80M,
  canHearArrlNewsByPropagation,
  computeArrlNewsRxGain,
  evaluateArrlNewsSignal,
  HAM_QSO_40M_BEACON,
  PROPAGATION_BEACONS,
} from './beacons';
import {
  buildAzimuthalContinentLabels,
  buildAzimuthalContinentPaths,
  buildAzimuthalGraticulePaths,
  buildWorldMapBeamPaths,
  describeBeamTarget,
  estimateQthFromTimeZone,
  projectAzimuthalPoint,
  WORLD_CONTINENT_POLYGONS,
} from './azimuthalMap';

test('formatFrequencyMhz renders dot-grouped precision frequency', () => {
  assert.equal(formatFrequencyMhz(14_250_000), '14.250.000');
  assert.equal(formatFrequencyMhz(7_090_120), '7.090.120');
});

test('clampFrequencyToBand constrains VFO within band edges', () => {
  assert.equal(clampFrequencyToBand(13_900_000, '20m'), 14_000_000);
  assert.equal(clampFrequencyToBand(14_500_000, '20m'), 14_350_000);
  assert.equal(clampFrequencyToBand(14_250_000, '20m'), 14_250_000);
});

test('great-circle distance and bearing match real geography', () => {
  const durban = { lat: -29.8587, lon: 31.0218 };
  const frankfurt = { lat: 50.1109, lon: 8.6821 };
  const dist = haversineDistanceKm(durban, frankfurt);
  assert.ok(dist > 8800 && dist < 9400, `Expected ~9100km, got ${dist}`);
  const bearing = calculateBearingDeg(durban, frankfurt);
  assert.ok(bearing >= 340 || bearing <= 355, `Expected ~346 deg, got ${bearing}`);
  assert.equal(maidenheadFromLatLon(-29.8587, 31.0218), 'KG50');
});

test('latLonFromMaidenhead decodes 4-char/6-char grids and guards invalid/NaN coords', () => {
  const jf96 = latLonFromMaidenhead('jf96');
  assert.ok(jf96);
  assert.equal(jf96.grid, 'JF96');
  assert.ok(Math.abs(jf96.lat - -33.5) < 0.01);
  assert.ok(Math.abs(jf96.lon - 19.0) < 0.01);

  const sub = latLonFromMaidenhead('JO40db');
  assert.ok(sub);
  assert.equal(sub.grid, 'JO40');
  assert.ok(sub.lat > 50 && sub.lat < 51);
  assert.ok(sub.lon > 8 && sub.lon < 9);

  assert.equal(latLonFromMaidenhead(''), null);
  assert.equal(latLonFromMaidenhead('ZZ99'), null);
  assert.equal(latLonFromMaidenhead('JO4'), null);
  assert.equal(maidenheadFromLatLon(Number.NaN, Number.POSITIVE_INFINITY), 'JJ00');
});

test('5-element Yagi exhibits strong forward gain and ~22dB F/B attenuation', () => {
  const forward = computeAntennaGainDb('yagi5', 142, 142, '20m');
  const rear = computeAntennaGainDb('yagi5', 322, 142, '20m');
  assert.ok(forward > 10, `Forward gain should exceed 10 dBi, got ${forward}`);
  assert.ok(forward - rear >= 20, `Front-to-back ratio should be >= 20 dB, got ${forward - rear}`);
});

test('SWR and 100W TX foldback react to antenna resonance, band-edge detune, and ATU tuning', () => {
  assert.equal(DEFAULT_TX_POWER_W, 15.0);
  assert.equal(MAX_TX_POWER_W, 100.0);
  const resonantSwr = computeSwr('yagi5', '20m', 0.8, 14_175_000);
  const magloopEdgeSwr = computeSwr('magloop', '20m', 0, 14_350_000);
  const magloopCenterSwr = computeSwr('magloop', '20m', 0, 14_175_000);
  const mismatchedSwr = computeSwr('yagi5', '80m', 0);
  assert.ok(resonantSwr < 1.5, `Expected low resonant SWR, got ${resonantSwr}`);
  assert.ok(magloopEdgeSwr > magloopCenterSwr + 1.0, 'Magloop SWR should rise sharply off band center');
  assert.ok(mismatchedSwr > 4.0, `Expected high non-resonant SWR, got ${mismatchedSwr}`);
  assert.equal(computeTxFoldbackPower(15.0, 1.3), 15.0);
  assert.equal(computeTxFoldbackPower(100.0, 1.3), 100.0);
  assert.ok(computeTxFoldbackPower(100.0, 5.0) < 55.0);
  assert.equal(isSwrHigh(1.1), false);
  assert.equal(isSwrHigh(1.6), false);
  assert.equal(isSwrHigh(1.61), true);
  assert.equal(isSwrHigh(2.4), true);
  assert.equal(isSwrHigh(Number.NaN), false);
});

test('stepRotorToward takes shortest circular path across 0/360 boundary', () => {
  assert.equal(stepRotorToward(355, 10, 8), 3);
  assert.equal(stepRotorToward(5, 350, 8), 357);
  assert.equal(stepRotorToward(140, 142, 5), 142);
});

test('propagation model drops MUF and increases path loss during geomagnetic storms', () => {
  const quiet = { ...DEFAULT_PROPAGATION, sfi: 180, kIndex: 1, auroraActive: false };
  const storm = { ...DEFAULT_PROPAGATION, sfi: 110, kIndex: 8, auroraActive: true };
  assert.ok(computeMufMhz(quiet, 30) > computeMufMhz(storm, 30));

  const tx = { lat: 60.17, lon: 24.94, grid: 'KP20' };
  const rx = { lat: -29.85, lon: 31.02, grid: 'KG43' };
  const quietLoss = computePropagationPathLossDb('10m', 10000, tx, rx, quiet);
  const stormLoss = computePropagationPathLossDb('10m', 10000, tx, rx, storm);
  assert.ok(stormLoss.pathLossDb > quietLoss.pathLossDb);
  assert.ok(stormLoss.auroraFlutter > 0.5);
});

test('evaluateRemoteSignal detects passband tuning and S-meter formatting', () => {
  assert.equal(dbmToSMeterText(-73), 'S9');
  assert.equal(dbmToSMeterText(-53), 'S9+20');
  assert.equal(PROPAGATION_BEACONS.length, 2);
  assert.equal(PROPAGATION_BEACONS[0].callsign, 'ARRL NEWS');
  assert.equal(PROPAGATION_BEACONS[0].band, '20m');
  assert.equal(PROPAGATION_BEACONS[1].callsign, 'ARRL NEWS');
  assert.equal(PROPAGATION_BEACONS[1].band, '80m');
  const beacon = PROPAGATION_BEACONS[0];
  const tuned = evaluateRemoteSignal({
    station: beacon,
    rxQth: { lat: -29.8587, lon: 31.0218, grid: 'KG43' },
    rxBand: '20m',
    rxFrequencyHz: beacon.frequencyHz,
    rxMode: 'USB',
    rxFilterWidthKhz: 2.4,
    rxAntennaId: 'yagi5',
    rxRotorHeadingDeg: 345,
    rxRfGainPct: 52,
    conditions: { sfi: 150, kIndex: 2, aIndex: 8, auroraActive: false, sporadicE: false, greylineBoost: true, utcHour: 14, presetName: 'Balanced DX' },
  });
  assert.equal(tuned.inPassband, true);
  assert.ok(tuned.snrDb > 0);
});

test('S-meter calibration adjusts sensitivity (dB/step) cleanly around the S9 = -73 dBm reference', () => {
  assert.equal(DEFAULT_S_METER_DB_PER_STEP, 6);
  assert.equal(clampSMeterDbPerStep(undefined), 6);
  assert.equal(clampSMeterDbPerStep(0.5), 2);
  assert.equal(clampSMeterDbPerStep(25), 12);
  assert.equal(clampSMeterDbPerStep(4.5), 4.5);

  // S9 anchor remains -73 dBm across all dB/step settings
  for (const step of [3, 6, 9, 12]) {
    assert.equal(dbmToSMeterText(-73, step), 'S9');
    assert.equal(dbmToSMeterText(-53, step), 'S9+20');
  }

  // At -103 dBm (30 dB below S9):
  // - 6 dB/step (IARU std): 9 - 30/6 = S4
  // - 3 dB/step (tight/high-sensitivity): S1 threshold is -97 dBm, so -103 dBm sits at S1
  // - 10 dB/step (wide range): 9 - 30/10 = S6
  assert.equal(getSMeterS1ThresholdDbm(6), -121);
  assert.equal(getSMeterS1ThresholdDbm(3), -97);
  assert.equal(getSMeterS1ThresholdDbm(10), -153);
  assert.equal(dbmToSMeterText(-103, 6), 'S4');
  assert.equal(dbmToSMeterText(-103, 3), 'S1');
  assert.equal(dbmToSMeterText(-103, 10), 'S6');

  // Normalized meter needle tracks the calibrated step smoothly
  const normAt3 = dbmToNormalizedMeter(-103, 3);
  const normAt6 = dbmToNormalizedMeter(-103, 6);
  const normAt10 = dbmToNormalizedMeter(-103, 10);
  assert.ok(normAt3 < normAt6 && normAt6 < normAt10);
});

test('Morse encoder and timeline produce valid CW elements', () => {
  assert.equal(textToMorse('CQ'), '-.-. --.-');
  assert.equal(textToMorse('BT = AR +'), '-... - / -...- / .- .-. / .-.-.');
  const timeline = morseTimeline('CQ', 20);
  assert.ok(timeline.length > 6);
  assert.equal(timeline[0].on, true);
});

test('CW text helpers sanitize, validate, and compute WPM-scaled durations', () => {
  assert.equal(sanitizeCwText('  cq   dx de zs1rom k '), 'CQ DX DE ZS1ROM K ');
  assert.equal(sanitizeCwText('A'.repeat(100)).length, 80);
  assert.equal(hasSendableMorse('CQ 73'), true);
  assert.equal(hasSendableMorse('   !!!   '), false);
  assert.equal(morseDurationMs('', 15), 0);
  const dur15 = morseDurationMs('CQ DE ZS1ROM', 15);
  const dur30 = morseDurationMs('CQ DE ZS1ROM', 30);
  assert.ok(dur15 > 1000);
  assert.ok(dur30 < dur15 * 0.6);
});

test('azimuthal equidistant projection centers QTH and preserves great-circle bearings', () => {
  const qth = { lat: -29.8587, lon: 31.0218, grid: 'KG43' };
  const centerPt = projectAzimuthalPoint(qth.lon, qth.lat, qth);
  assert.ok(Math.abs(centerPt.x - 50) < 0.01 && Math.abs(centerPt.y - 50) < 0.01);

  const northPt = projectAzimuthalPoint(qth.lon, 20, qth);
  assert.ok(Math.abs(northPt.x - 50) < 0.2 && northPt.y < 45);

  const eastPt = projectAzimuthalPoint(95, qth.lat, qth);
  assert.ok(eastPt.x > 55);

  const paths = buildAzimuthalContinentPaths(qth);
  assert.equal(paths.length, WORLD_CONTINENT_POLYGONS.length);
  for (const d of paths) {
    assert.ok(d.startsWith('M ') && d.endsWith(' Z') && !d.includes('NaN'));
  }

  const grat = buildAzimuthalGraticulePaths(qth);
  assert.ok(grat.length >= 10);
  assert.ok(grat.every((d) => d.startsWith('M ') && !d.includes('NaN')));

  const regionNorth = describeBeamTarget(qth, 355, [], '20m');
  assert.equal(regionNorth, 'Africa');

  // Great-circle World Map beam paths should split across antimeridian and avoid NaN
  const westBeam = buildWorldMapBeamPaths(qth, 270, 140);
  assert.ok(westBeam.length >= 1);
  assert.ok(westBeam.every((d) => d.startsWith('M ') && !d.includes('NaN')));

  // Cross-band live user target detection
  const tokyoPeer = {
    id: 'peer-ja',
    callsign: 'JA1XYZ',
    serverId: 'eu',
    groupId: 'south-africa',
    band: '40m' as const,
    frequencyHz: 7_090_000,
    mode: 'LSB' as const,
    powerW: 5,
    antennaId: 'yagi5' as const,
    rotorHeadingDeg: 240,
    qth: { lat: 35.6762, lon: 139.6503, grid: 'PM95' },
    isTransmitting: false,
    lastActiveAt: Date.now(),
  };
  const bearingToTokyo = calculateBearingDeg(qth, tokyoPeer.qth);
  const evalPeer = evaluateRemoteSignal({
    station: tokyoPeer,
    rxQth: qth,
    rxBand: '20m',
    rxFrequencyHz: 14_250_000,
    rxMode: 'USB',
    rxFilterWidthKhz: 2.4,
    rxAntennaId: 'yagi5',
    rxRotorHeadingDeg: bearingToTokyo,
    rxRfGainPct: 52,
    conditions: DEFAULT_PROPAGATION,
  });
  assert.equal(
    describeBeamTarget(qth, bearingToTokyo, [{ station: tokyoPeer, evalResult: evalPeer }], '20m'),
    'JA1XYZ'
  );

  // Continent labels and antipode-safe projection for northern/eastern QTH locations
  const londonQth = estimateQthFromTimeZone('Europe/London');
  assert.ok(londonQth && londonQth.grid.startsWith('IO'));
  const labelsFromLondon = buildAzimuthalContinentLabels(londonQth);
  assert.equal(labelsFromLondon.length, 6);
  const euFromLondon = labelsFromLondon.find((l) => l.code === 'EU')!;
  const naFromLondon = labelsFromLondon.find((l) => l.code === 'NA')!;
  assert.ok(naFromLondon.x < euFromLondon.x, 'North America should appear West of Europe from London');

  // Antipode check: Beijing (antipode in South America) produces valid SVG paths without NaN
  const beijing = { lat: 39.9, lon: 116.4, grid: 'OM89' };
  const beijingContinents = buildAzimuthalContinentPaths(beijing);
  assert.equal(beijingContinents.length, WORLD_CONTINENT_POLYGONS.length);
  assert.ok(beijingContinents.every((d) => d.startsWith('M ') && d.endsWith(' Z') && !d.includes('NaN')));
});

test('hourly propagation snapshot and global propagation map evaluator reflect time and solar storm state', () => {
  const fixedMs = Date.UTC(2026, 10, 25, 12, 0, 0);
  const liveSnap = computeHourlyPropagationSnapshot(fixedMs, { sfi: 175, kIndex: 2, aIndex: 8 });
  assert.equal(liveSnap.sfi, 175);
  assert.equal(liveSnap.kIndex, 2);
  assert.equal(liveSnap.aIndex, 8);
  assert.equal(liveSnap.utcHour, 12);
  assert.equal(liveSnap.lastUpdatedUtc, '2026-11-25 12:00 UTC');
  assert.equal(liveSnap.nextUpdateUtc, '2026-11-25 13:00 UTC');
  assert.equal(liveSnap.sourceLabel, 'NOAA SWPC Hourly');

  // Top-of-hour scheduler timing
  const midHourMs = Date.UTC(2026, 10, 25, 12, 45, 0);
  assert.equal(getMsUntilNextUtcHour(midHourMs), 15 * 60_000);
  assert.equal(getNextTopOfHourUtcLabel(midHourMs), '2026-11-25 13:00 UTC');

  // Seasonal subsolar latitude: November southern tilt vs June northern tilt
  const novSubsolar = getSubsolarPoint(12, Date.UTC(2026, 10, 25, 12, 0, 0));
  const junSubsolar = getSubsolarPoint(12, Date.UTC(2026, 5, 21, 12, 0, 0));
  assert.ok(novSubsolar.lat < -15 && Math.abs(novSubsolar.lon) < 1);
  assert.ok(junSubsolar.lat > 20 && Math.abs(junSubsolar.lon) < 1);

  const noonEurope = evaluateGlobalPropagationCell(48, 0, '20m', liveSnap);
  assert.equal(noonEurope.isDaylight, true);
  assert.equal(noonEurope.rating, 'Excellent');

  const midnightLowBand = evaluateGlobalPropagationCell(48, 180, '80m', { ...liveSnap, kIndex: 2 });
  assert.equal(midnightLowBand.isDaylight, false);
  assert.ok(midnightLowBand.rating === 'Excellent' || midnightLowBand.rating === 'Good');

  // Whole-world regional matrix rotates daylight and MUF accurately around the Earth by UTC hour
  const asiaNoonMs = Date.UTC(2026, 10, 25, 4, 0, 0);
  const asiaNoonSnap = computeHourlyPropagationSnapshot(asiaNoonMs, { sfi: 170, kIndex: 1, aIndex: 5 });
  const regions04Z = evaluateAllWorldRegions(asiaNoonSnap);
  assert.equal(regions04Z.length, 7);
  const asia04Z = regions04Z.find((r) => r.id === 'as')!;
  const na04Z = regions04Z.find((r) => r.id === 'na')!;
  assert.equal(asia04Z.solarPhase, 'Day');
  assert.equal(na04Z.solarPhase, 'Night');
  assert.ok(asia04Z.localMufMhz > na04Z.localMufMhz + 4);

  // QTH-aware band condition reflects Tokyo daytime vs New York nighttime at 04:00 UTC
  const tokyo10m = evaluateBandCondition('10m', asiaNoonSnap, { lat: 35.7, lon: 139.6 });
  const ny10m = evaluateBandCondition('10m', asiaNoonSnap, { lat: 40.7, lon: -74.0 });
  assert.ok(tokyo10m.mufMhz > ny10m.mufMhz + 4);

  const stormSnap = computeHourlyPropagationSnapshot(fixedMs, { sfi: 130, kIndex: 7, aIndex: 112 });
  const polarCell = evaluateGlobalPropagationCell(66, 15, '20m', stormSnap);
  assert.equal(polarCell.rating, 'Aurora');
  const stormRegions = evaluateAllWorldRegions(stormSnap);
  assert.equal(stormRegions.find((r) => r.id === 'polar')!.bands['20m'], 'Aurora');
});

test('6-Band 5-Element Quad models real-world 6-band resonance, gain, low noise floor, and SWR mismatch', () => {
  const spec = getAntennaSpec('quad5');
  assert.equal(spec.name, '6-Band 5 Element Quad');
  assert.deepEqual(spec.resonantBands, ['10m', '12m', '15m', '17m', '20m', '40m']);

  // Full 5-el performance on 20m-10m (> 5-el Yagi) and 25 dB F/B
  const quadFwd20 = computeAntennaGainDb('quad5', 142, 142, '20m');
  const yagiFwd20 = computeAntennaGainDb('yagi5', 142, 142, '20m');
  const quadRear20 = computeAntennaGainDb('quad5', 322, 142, '20m');
  assert.ok(quadFwd20 > yagiFwd20, `Quad 20m gain (${quadFwd20}) should exceed Yagi (${yagiFwd20})`);
  assert.ok(quadFwd20 - quadRear20 >= 24, `Expected >= 24 dB F/B on 20m, got ${quadFwd20 - quadRear20}`);

  // 40m uses 2-element wire loop on the same boom with wider beamwidth & lower gain
  const perf40 = getEffectiveAntennaBandPerformance('quad5', '40m');
  assert.equal(perf40.forwardGainDbi, 6.8);
  assert.equal(perf40.beamwidthDeg, 68);
  const quadFwd40 = computeAntennaGainDb('quad5', 90, 90, '40m');
  const quadRear40 = computeAntennaGainDb('quad5', 270, 90, '40m');
  assert.ok(quadFwd40 - quadRear40 >= 12 && quadFwd40 - quadRear40 <= 15);

  // Resonant SWR across all 6 bands vs high mismatch on 80m/160m
  for (const band of spec.resonantBands) {
    const swr = computeSwr('quad5', band, 0);
    assert.ok(swr <= 1.3, `Expected resonant SWR <= 1.3 on ${band}, got ${swr}`);
  }
  const swr80Unmatched = computeSwr('quad5', '80m', 0);
  assert.ok(swr80Unmatched > 6.0 && isSwrHigh(swr80Unmatched), `Expected severe mismatch on 80m, got ${swr80Unmatched}`);
  assert.ok(computeSwr('quad5', '40m', 0, 7_300_000) > computeSwr('quad5', '40m', 0, 7_150_000));

  // Closed-loop static rejection & low-angle DX takeoff bonus improve DX SNR vs Yagi
  assert.ok(computeAntennaTakeoffBonusDb('quad5', '20m', 8000) > computeAntennaTakeoffBonusDb('yagi5', '20m', 8000));
  const beacon = PROPAGATION_BEACONS[0];
  const rxQth = { lat: -29.8587, lon: 31.0218, grid: 'KG43' };
  const bearing = calculateBearingDeg(rxQth, beacon.qth);
  const quadEval = evaluateRemoteSignal({
    station: beacon,
    rxQth,
    rxBand: '20m',
    rxFrequencyHz: beacon.frequencyHz,
    rxMode: 'USB',
    rxFilterWidthKhz: 2.4,
    rxAntennaId: 'quad5',
    rxRotorHeadingDeg: bearing,
    rxRfGainPct: 52,
    conditions: DEFAULT_PROPAGATION,
  });
  const yagiEval = evaluateRemoteSignal({
    station: beacon,
    rxQth,
    rxBand: '20m',
    rxFrequencyHz: beacon.frequencyHz,
    rxMode: 'USB',
    rxFilterWidthKhz: 2.4,
    rxAntennaId: 'yagi5',
    rxRotorHeadingDeg: bearing,
    rxRfGainPct: 52,
    conditions: DEFAULT_PROPAGATION,
  });
  assert.ok(quadEval.noiseFloorDbm < yagiEval.noiseFloorDbm, 'Quad closed loop should be quieter than Yagi');
  assert.ok(quadEval.snrDb > yagiEval.snrDb + 2.0, 'Quad DX SNR should beat Yagi on long-haul DX');
});

test('TX S-meter moves realistically by voice level, CW keying, digital carriers, and power foldback', () => {
  // USB voice tracks real microphone RMS dynamically (tested at 100W full output and 15W default)
  const usbQuiet = computeTxSMeterReading({
    mode: 'USB',
    deliveredPowerW: 100,
    micRms: 0.002,
    micEnabled: true,
    compressionPct: 5,
    timeSec: 1.0,
  });
  const usbSpeaking = computeTxSMeterReading({
    mode: 'USB',
    deliveredPowerW: 100,
    micRms: 0.25,
    micEnabled: true,
    compressionPct: 5,
    timeSec: 1.0,
  });
  assert.ok(usbSpeaking.normalized > usbQuiet.normalized + 0.25);
  assert.ok(usbSpeaking.dbm > -65);

  const usb15W = computeTxSMeterReading({
    mode: 'USB',
    deliveredPowerW: 15,
    micRms: 0.25,
    micEnabled: true,
    compressionPct: 5,
    timeSec: 1.0,
  });
  assert.ok(usbSpeaking.normalized > usb15W.normalized + 0.15, '100W TX should deflect S-meter higher than 15W');

  // CW keys crisply between key-down and key-up spaces
  const cwDown = computeTxSMeterReading({
    mode: 'CW',
    deliveredPowerW: 100,
    micRms: 0,
    micEnabled: false,
    compressionPct: 0,
    keyDown: true,
    timeSec: 0.5,
  });
  const cwUp = computeTxSMeterReading({
    mode: 'CW',
    deliveredPowerW: 100,
    micRms: 0,
    micEnabled: false,
    compressionPct: 0,
    keyDown: false,
    timeSec: 0.5,
  });
  assert.ok(cwDown.normalized > 0.7 && cwUp.normalized < 0.25);

  // Reduced delivered power under SWR foldback lowers TX S-meter deflection
  const fmFull = computeTxSMeterReading({
    mode: 'FM',
    deliveredPowerW: 100,
    micRms: 0,
    micEnabled: false,
    compressionPct: 0,
    timeSec: 0.5,
  });
  const fmFoldback = computeTxSMeterReading({
    mode: 'FM',
    deliveredPowerW: 25,
    micRms: 0,
    micEnabled: false,
    compressionPct: 0,
    timeSec: 0.5,
  });
  assert.ok(fmFull.normalized > fmFoldback.normalized + 0.15);

  // RTTY FSK mark/space modulation produces slight carrier ripple
  const rttyMark = computeTxSMeterReading({
    mode: 'RTTY',
    deliveredPowerW: 100,
    micRms: 0,
    micEnabled: false,
    compressionPct: 0,
    keyDown: true,
    timeSec: 0.1,
  });
  const rttySpace = computeTxSMeterReading({
    mode: 'RTTY',
    deliveredPowerW: 100,
    micRms: 0,
    micEnabled: false,
    compressionPct: 0,
    keyDown: false,
    timeSec: 0.1,
  });
  assert.ok(rttyMark.normalized > rttySpace.normalized && rttySpace.normalized > 0.65);

  // Analog needle ballistics: faster attack than decay
  const attackStep = stepMeterNeedleNormalized(0.1, 0.9, 0.04);
  const decayStep = stepMeterNeedleNormalized(0.9, 0.1, 0.04);
  const attackDelta = attackStep - 0.1;
  const decayDelta = 0.9 - decayStep;
  assert.ok(attackDelta > decayDelta * 2, `Expected faster attack (${attackDelta}) than decay (${decayDelta})`);
});

test('computeRxSMeterReading animates live RX RF/S-meter across AI voice speech peaks, pauses, passband skirt, RF gain, and closed propagation', () => {
  // Active AI voice signal: loud speech syllable peaks near calibrated signalDbm while word pauses dip cleanly
  const speechPeak = computeRxSMeterReading({
    noiseFloorDbm: -115,
    signalDbm: -79,
    hasSignal: true,
    isVoiceSignal: true,
    voiceEnvelope: 0.95,
    freqOffsetHz: 0,
    filterWidthKhz: 2.4,
    reliabilityPct: 88,
    auroraFlutter: 0,
    rfGainPct: 55,
    timeSec: 1.0,
  });
  const wordPause = computeRxSMeterReading({
    noiseFloorDbm: -115,
    signalDbm: -79,
    hasSignal: true,
    isVoiceSignal: true,
    voiceEnvelope: 0.0,
    freqOffsetHz: 0,
    filterWidthKhz: 2.4,
    reliabilityPct: 88,
    auroraFlutter: 0,
    rfGainPct: 55,
    timeSec: 1.0,
  });
  assert.ok(speechPeak.dbm > wordPause.dbm + 18, `Expected speech peak ${speechPeak.dbm} >> pause ${wordPause.dbm}`);
  assert.ok(speechPeak.normalized > wordPause.normalized + 0.15);

  // Fallback cadence when audio is muted/buffering still produces dynamic modulation across time
  const fallbackSamples = [0.2, 0.7, 1.3, 2.0, 2.8].map((t) =>
    computeRxSMeterReading({
      noiseFloorDbm: -115,
      signalDbm: -80,
      hasSignal: true,
      isVoiceSignal: true,
      voiceEnvelope: null,
      freqOffsetHz: 0,
      filterWidthKhz: 2.4,
      reliabilityPct: 85,
      rfGainPct: 55,
      timeSec: t,
    }).dbm
  );
  const spreadDb = Math.max(...fallbackSamples) - Math.min(...fallbackSamples);
  assert.ok(spreadDb >= 6, `Expected live fallback voice meter swing >= 6 dB, got ${spreadDb}`);

  // Tuning off-center rolls off smoothly across the IF passband skirt
  const offCenter = computeRxSMeterReading({
    noiseFloorDbm: -115,
    signalDbm: -79,
    hasSignal: true,
    isVoiceSignal: true,
    voiceEnvelope: 0.95,
    freqOffsetHz: 1350,
    filterWidthKhz: 2.4,
    reliabilityPct: 88,
    rfGainPct: 55,
    timeSec: 1.0,
  });
  assert.ok(offCenter.dbm < speechPeak.dbm - 6, `Expected off-center skirt rolloff ${offCenter.dbm} < ${speechPeak.dbm}`);

  // Turning RF Gain to 0% attenuates received RF meter reading clearly
  const rfMuted = computeRxSMeterReading({
    noiseFloorDbm: -115,
    signalDbm: -79,
    hasSignal: true,
    isVoiceSignal: true,
    voiceEnvelope: 0.95,
    freqOffsetHz: 0,
    filterWidthKhz: 2.4,
    reliabilityPct: 88,
    rfGainPct: 0,
    timeSec: 1.0,
  });
  assert.ok(rfMuted.dbm < speechPeak.dbm - 12, `Expected RF Gain 0% attenuation ${rfMuted.dbm} < ${speechPeak.dbm}`);

  // Closed propagation / no signal rests cleanly near the band noise floor
  const closed = computeRxSMeterReading({
    noiseFloorDbm: -118,
    signalDbm: null,
    hasSignal: false,
    rfGainPct: 55,
    timeSec: 1.0,
  });
  assert.ok(Math.abs(closed.dbm - -118) <= 2.0, `Expected closed path near noise floor, got ${closed.dbm}`);
});

test('all bands have long-range DX antennas with realistic resonance, SWR, and rotatable vs fixed flags', () => {
  for (const band of BANDS) {
    const dxId = `dx${band.id}` as const;
    const spec = getAntennaSpec(dxId);
    assert.deepEqual(spec.resonantBands, [band.id]);
    const onBandSwr = computeSwr(dxId, band.id, 0, band.defaultHz);
    assert.ok(onBandSwr <= 1.45, `Expected low on-band SWR for ${dxId}, got ${onBandSwr}`);

    // Severe mismatch when used far off-band
    const offBand = band.id === '10m' ? '160m' : '10m';
    const offBandSwr = computeSwr(dxId, offBand, 0);
    assert.ok(isSwrHigh(offBandSwr), `Expected red high SWR for ${dxId} on ${offBand}, got ${offBandSwr}`);
    assert.ok(
      computeAntennaGainDb(dxId, 90, 90, band.id) > computeAntennaGainDb(dxId, 90, 90, offBand),
      `${dxId} gain should drop sharply on off-band ${offBand}`
    );
  }

  // Rotatable vs fixed antenna properties
  for (const fixedId of ['dipole', 'vertical', 'idcVertical', 'efhw', 'dx60m', 'dx80m', 'dx160m'] as const) {
    assert.equal(getAntennaSpec(fixedId).isRotatable, false, `${fixedId} must be non-rotatable`);
  }
  for (const rotId of ['yagi5', 'quad5', 'hexbeam', 'steppir3', 'magloop', 'dx10m', 'dx15m', 'dx20m', 'dx40m'] as const) {
    assert.equal(getAntennaSpec(rotId).isRotatable, true, `${rotId} must be rotatable`);
  }
});

test('10m-160m IDC Vertical covers all HF bands with realistic omni low-angle DX gain and flat broadband SWR', () => {
  const spec = getAntennaSpec('idcVertical');
  assert.equal(spec.name, '10m-160m IDC Vertical');
  assert.equal(spec.isDirectional, false);
  assert.equal(spec.isRotatable, false);
  assert.equal(spec.beamwidthDeg, 360);
  assert.equal(spec.resonantBands.length, BANDS.length);

  // Omnidirectional across all bearings and resonant with low SWR on every band 10m-160m
  for (const band of BANDS) {
    assert.ok(spec.resonantBands.includes(band.id), `IDC Vertical should be resonant on ${band.id}`);
    const gainN = computeAntennaGainDb('idcVertical', 0, 142, band.id);
    const gainE = computeAntennaGainDb('idcVertical', 90, 142, band.id);
    const gainS = computeAntennaGainDb('idcVertical', 180, 142, band.id);
    assert.equal(gainN, gainE);
    assert.equal(gainE, gainS);

    const swrCenter = computeSwr('idcVertical', band.id, 0, band.defaultHz);
    assert.ok(swrCenter <= 1.6, `Expected flat broadband SWR <= 1.6 on ${band.id}, got ${swrCenter}`);
  }

  // Mid-HF nominal ~3.3 dBi outperforms standard 1/4-wave vertical while 160m tapers slightly near cone cutoff
  const idc20Gain = computeAntennaGainDb('idcVertical', 45, 0, '20m');
  const quarter20Gain = computeAntennaGainDb('vertical', 45, 0, '20m');
  const idc160Gain = computeAntennaGainDb('idcVertical', 45, 0, '160m');
  assert.equal(idc20Gain, 3.3);
  assert.ok(idc20Gain > quarter20Gain + 1.5, 'IDC Vertical should outperform standard 1/4-wave vertical on 20m');
  assert.ok(idc160Gain < idc20Gain && idc160Gain >= 1.5, '160m gain should taper realistically near lower cone cutoff');

  // 160m SWR stays resonant & low compared to standard 1/4-wave vertical off-band mismatch
  assert.ok(computeSwr('idcVertical', '160m', 0, 1_840_000) < computeSwr('vertical', '160m', 0, 1_840_000) - 3.0);

  // Low-angle DX launch bonus on long paths and overhead NVIS null on short 40m/80m hops
  assert.ok(computeAntennaTakeoffBonusDb('idcVertical', '20m', 7000) > computeAntennaTakeoffBonusDb('dipole', '20m', 7000));
  assert.ok(computeAntennaTakeoffBonusDb('idcVertical', '40m', 400) < computeAntennaTakeoffBonusDb('dipole', '40m', 400));
});

test('VOACAP path & coverage models QTH-relative propagation and gates audio/signals strictly by frequency and open path', () => {
  const london = { lat: 51.5072, lon: -0.1276, grid: 'IO91' };
  const tokyo = { lat: 35.6762, lon: 139.6503, grid: 'PM95' };
  const durban = { lat: -29.8587, lon: 31.0218, grid: 'KG43' };

  const noonSnap = computeHourlyPropagationSnapshot(Date.UTC(2026, 10, 25, 12, 0, 0), { sfi: 175, kIndex: 1, aIndex: 5 });
  const stormLowSfi = computeHourlyPropagationSnapshot(Date.UTC(2026, 10, 25, 2, 0, 0), { sfi: 72, kIndex: 7, aIndex: 112 });

  // London <-> Durban on 20m at 12:00 UTC high SFI should be open
  const euAf20 = evaluateVoacapPath({
    bandId: '20m',
    txQth: london,
    rxQth: durban,
    powerW: 15,
    conditions: noonSnap,
  });
  assert.equal(euAf20.circuitOpen, true);
  assert.ok(euAf20.reliabilityPct >= 50);

  // London <-> Tokyo on 10m during low SFI + K=7 geomagnetic storm at night should be closed
  const storm10m = evaluateVoacapPath({
    bandId: '10m',
    txQth: london,
    rxQth: tokyo,
    powerW: 15,
    conditions: stormLowSfi,
  });
  assert.equal(storm10m.circuitOpen, false);

  // Coverage from London differs from coverage from Tokyo at same UTC hour
  const fromLondon = evaluateVoacapCoverageFromQth(london, tokyo.lat, tokyo.lon, '10m', stormLowSfi);
  const localTokyo = evaluateVoacapCoverageFromQth(tokyo, tokyo.lat + 0.5, tokyo.lon + 0.5, '10m', stormLowSfi);
  assert.equal(fromLondon.circuitOpen, false);
  assert.equal(localTokyo.circuitOpen, true);

  // Strict same-frequency + VOACAP gate
  assert.equal(
    isSameFrequencyAndPropagationOpen({
      rxQth: london,
      txQth: durban,
      rxBand: '20m',
      txBand: '20m',
      rxFrequencyHz: 14_250_000,
      txFrequencyHz: 14_250_200,
      conditions: noonSnap,
    }).allowed,
    true
  );
  // Different frequency on same open band must be blocked
  assert.equal(
    isSameFrequencyAndPropagationOpen({
      rxQth: london,
      txQth: durban,
      rxBand: '20m',
      txBand: '20m',
      rxFrequencyHz: 14_250_000,
      txFrequencyHz: 14_265_000,
      conditions: noonSnap,
    }).allowed,
    false
  );
  // Exact same frequency on closed VOACAP circuit must be blocked
  assert.equal(
    isSameFrequencyAndPropagationOpen({
      rxQth: london,
      txQth: tokyo,
      rxBand: '10m',
      txBand: '10m',
      rxFrequencyHz: 28_400_000,
      txFrequencyHz: 28_400_000,
      conditions: stormLowSfi,
    }).allowed,
    false
  );
});

test('small desktop power amplifier boosts exciter output up to 500W and trips safely on high SWR', () => {
  const bypass = computePowerAmpOutput({ exciterPowerW: 15, swr: 1.3, paEnabled: false, gainDb: 10 });
  assert.equal(bypass.paActive, false);
  assert.equal(bypass.paTripped, false);
  assert.equal(bypass.outputPowerW, 15.0);

  const stage5x = computePowerAmpOutput({ exciterPowerW: 15, swr: 1.3, paEnabled: true, gainDb: 7 });
  assert.equal(stage5x.paActive, true);
  assert.equal(stage5x.paTripped, false);
  assert.equal(stage5x.outputPowerW, 75.0);

  const stage10x = computePowerAmpOutput({ exciterPowerW: 15, swr: 1.3, paEnabled: true, gainDb: 10 });
  assert.equal(stage10x.paActive, true);
  assert.equal(stage10x.outputPowerW, 150.0);

  const capped = computePowerAmpOutput({ exciterPowerW: 80, swr: 1.2, paEnabled: true, gainDb: 10 });
  assert.equal(capped.outputPowerW, MAX_PA_POWER_W);

  const tripped = computePowerAmpOutput({ exciterPowerW: 15, swr: 2.5, paEnabled: true, gainDb: 10 });
  assert.equal(tripped.paActive, false);
  assert.equal(tripped.paTripped, true);
  assert.equal(tripped.outputPowerW, tripped.exciterPowerW);
});

test('computeGreyLineTerminator returns valid non-NaN SVG geometry across UTC hours and solstices', () => {
  const juneSolsticeUtc0 = Date.UTC(2026, 5, 21, 0, 0, 0);
  const juneSolsticeUtc12 = Date.UTC(2026, 5, 21, 12, 0, 0);
  const equinoxUtc6 = Date.UTC(2026, 2, 20, 6, 0, 0);

  const g0 = computeGreyLineTerminator(0, juneSolsticeUtc0);
  const g12 = computeGreyLineTerminator(12, juneSolsticeUtc12);
  const gEq = computeGreyLineTerminator(6, equinoxUtc6);

  for (const g of [g0, g12, gEq]) {
    assert.ok(g.terminatorPathD.startsWith('M '), 'terminator path should start with SVG M command');
    assert.ok(g.nightPolygonD.endsWith('Z'), 'night polygon should be closed');
    assert.ok(!g.terminatorPathD.includes('NaN'), 'terminator path must not contain NaN');
    assert.ok(!g.nightPolygonD.includes('NaN'), 'night polygon must not contain NaN');
  }

  // Sun longitude moves ~180 deg between 00:00Z and 12:00Z
  const lonDelta = Math.abs(Math.abs(g0.subsolarLon - g12.subsolarLon) - 180);
  assert.ok(lonDelta < 2, `Expected ~180 deg subsolar shift, got ${lonDelta}`);
  // June solstice has positive northern declination (> 20 deg)
  assert.ok(g0.subsolarLat > 20, `Expected northern summer declination, got ${g0.subsolarLat}`);
});

test('getBandPropagationStyle maps all five propagation ratings to distinct consistent indicator tokens', () => {
  const exc = getBandPropagationStyle('Excellent');
  const good = getBandPropagationStyle('Good');
  const aur = getBandPropagationStyle('Aurora');
  const fair = getBandPropagationStyle('Fair');
  const poor = getBandPropagationStyle('Poor');

  assert.equal(exc.short, 'EXC');
  assert.ok(exc.cell.includes('emerald'));
  assert.equal(good.short, 'GOOD');
  assert.ok(good.cell.includes('sky'));
  assert.equal(aur.short, 'AUR');
  assert.ok(aur.cell.includes('purple'));
  assert.equal(fair.short, 'FAIR');
  assert.ok(fair.cell.includes('amber'));
  assert.equal(poor.short, 'POOR');
  assert.ok(poor.cell.includes('rose'));
});

test('getLeftBandButtonClass keeps left-side band buttons black in both active and inactive states', () => {
  const inactiveClass = getLeftBandButtonClass(false);
  const activeClass = getLeftBandButtonClass(true);
  assert.ok(inactiveClass.split(/\s+/).includes('bg-black'));
  assert.ok(activeClass.split(/\s+/).includes('bg-black'));
  assert.notEqual(activeClass, inactiveClass);
});

test('parseNoaaSwpcFeeds picks newest entries regardless of feed sort order and derives SSN', () => {
  // f107_cm_flux.json is newest-first descending; planetary K-index & solar cycle are oldest-first ascending
  const parsed = parseNoaaSwpcFeeds({
    fluxData: [
      { time_tag: '2026-12-03T20:00:00', flux: 127 },
      { time_tag: '2026-12-02T20:00:00', flux: 118 },
      { time_tag: '2026-10-23T20:00:00', flux: 100 },
    ],
    kpData: [
      { time_tag: '2026-12-03T12:00:00', Kp: 3, a_running: 14 },
      { time_tag: '2026-12-03T18:00:00', Kp: 1, a_running: 4 },
    ],
    solarCycleData: [
      { 'time-tag': '2026-10', ssn: 82, observed_swpc_ssn: 85.4 },
      { 'time-tag': '2026-11', ssn: 67, observed_swpc_ssn: 73.13 },
    ],
  });

  assert.equal(parsed.sfi, 127);
  assert.equal(parsed.kIndex, 1);
  assert.equal(parsed.aIndex, 4);
  assert.equal(parsed.ssn, 73);
  assert.equal(parsed.observedAtUtc, '2026-12-03 20:00 UTC');

  // Falls back to ITU-R P.371 ssnFromSfi when solarCycleData is omitted
  const sfiOnly = parseNoaaSwpcFeeds({
    fluxData: [{ time_tag: '2026-12-03T20:00:00', flux: 150 }],
  });
  assert.equal(sfiOnly.sfi, 150);
  assert.equal(sfiOnly.ssn, ssnFromSfi(150));
  assert.ok(ssnFromSfi(150) > ssnFromSfi(90));
});

test('isPropagationSnapshotStale detects UTC hour rollover and stale timestamps', () => {
  const hour12 = Date.UTC(2026, 11, 3, 12, 5, 0);
  const snap12 = computeHourlyPropagationSnapshot(hour12, { sfi: 127, ssn: 73, kIndex: 1, aIndex: 4 });

  assert.equal(isPropagationSnapshotStale(snap12, Date.UTC(2026, 11, 3, 12, 59, 59)), false);
  assert.equal(isPropagationSnapshotStale(snap12, Date.UTC(2026, 11, 3, 13, 0, 0)), true);
  assert.equal(isPropagationSnapshotStale(null, hour12), true);
  assert.ok(typeof snap12.ssn === 'number' && snap12.ssn > 60 && snap12.ssn < 100);
});

test('VOACAP ITU-R P.533 path model computes SSN, foF2, MUF/FOT/HPF/LUF, TOA, trans-Pacific hops, and 24h forecast', () => {
  const tokyo = { lat: 35.6762, lon: 139.6503, grid: 'PM95' };
  const losAngeles = { lat: 34.0522, lon: -118.2437, grid: 'DM04' };
  const pacDaySnap = computeHourlyPropagationSnapshot(Date.UTC(2026, 11, 3, 22, 0, 0), {
    sfi: 155,
    ssn: 118,
    kIndex: 2,
    aIndex: 7,
  });

  const pac15m = evaluateVoacapPath({
    bandId: '15m',
    txQth: tokyo,
    rxQth: losAngeles,
    powerW: 100,
    conditions: pacDaySnap,
  });

  assert.ok(pac15m.ssn >= 100);
  assert.ok(pac15m.foF2Mhz >= 3 && pac15m.foF2Mhz <= 16);
  assert.ok(pac15m.mufMhz > pac15m.foF2Mhz * 2, 'Oblique M(d)F2 MUF must exceed vertical foF2');
  assert.equal(pac15m.fotMhz, Number((pac15m.mufMhz * 0.85).toFixed(1)));
  assert.equal(pac15m.hpfMhz, Number((pac15m.mufMhz * 1.15).toFixed(1)));
  assert.ok(pac15m.lufMhz >= 1.4 && pac15m.lufMhz < pac15m.mufMhz);
  assert.ok(pac15m.takeoffAngleDeg >= 3 && pac15m.takeoffAngleDeg <= 25);
  assert.ok(Number.isFinite(pac15m.snrDb));

  // Higher TX power improves SNR and lowers effective LUF
  const pac5w = evaluateVoacapPath({
    bandId: '15m',
    txQth: tokyo,
    rxQth: losAngeles,
    powerW: 5,
    conditions: pacDaySnap,
  });
  assert.ok(pac15m.snrDb > pac5w.snrDb + 10);
  assert.ok(pac15m.lufMhz <= pac5w.lufMhz);

  // 24-hour VOACAP forecast produces 24 hourly rows with diurnal variation
  const forecast = evaluateVoacap24HourForecast({
    bandId: '15m',
    txQth: tokyo,
    rxQth: losAngeles,
    powerW: 100,
    conditions: pacDaySnap,
  });
  assert.equal(forecast.length, 24);
  assert.equal(forecast[0].utcHour, 0);
  assert.equal(forecast[23].utcHour, 23);
  const mufs = forecast.map((r) => r.mufMhz);
  assert.ok(Math.max(...mufs) > Math.min(...mufs) + 4, '24h VOACAP MUF should vary across UTC hours');
});

test('10m-40m Broadband Hexbeam models real 7-band rotatable RF performance and connects to virtual VOACAP propagation', () => {
  const spec = getAntennaSpec('hexbeam');
  assert.equal(spec.name, '10m-40m Broadband Hexbeam');
  assert.equal(spec.isDirectional, true);
  assert.equal(spec.isRotatable, true);
  assert.deepEqual(spec.resonantBands, ['10m', '12m', '15m', '17m', '20m', '30m', '40m']);

  // Band-by-band realistic 2-element G3TXQ Hexbeam scaling (10m highest/narrowest -> 40m compact/wider)
  const perf10 = getEffectiveAntennaBandPerformance('hexbeam', '10m');
  const perf20 = getEffectiveAntennaBandPerformance('hexbeam', '20m');
  const perf40 = getEffectiveAntennaBandPerformance('hexbeam', '40m');
  assert.ok(perf10.forwardGainDbi > perf20.forwardGainDbi && perf20.forwardGainDbi > perf40.forwardGainDbi);
  assert.ok(perf10.beamwidthDeg < perf20.beamwidthDeg && perf20.beamwidthDeg < perf40.beamwidthDeg);
  assert.ok(perf10.frontToBackDb >= 19 && perf20.frontToBackDb >= 17 && perf40.frontToBackDb >= 12);

  // Directional cardioid pattern: forward peak, ~3 dB down at half-beamwidth, deep rear F/B null
  const fwd20 = computeAntennaGainDb('hexbeam', 90, 90, '20m');
  const half20 = computeAntennaGainDb('hexbeam', 90 + perf20.beamwidthDeg / 2, 90, '20m');
  const rear20 = computeAntennaGainDb('hexbeam', 270, 90, '20m');
  assert.ok(Math.abs(fwd20 - half20 - 3) < 0.2, `Expected ~3 dB at half-beamwidth, got ${fwd20 - half20}`);
  assert.ok(fwd20 - rear20 >= 17 && fwd20 - rear20 <= 19, `Expected ~18 dB F/B on 20m, got ${fwd20 - rear20}`);

  const fwd40 = computeAntennaGainDb('hexbeam', 180, 180, '40m');
  const rear40 = computeAntennaGainDb('hexbeam', 0, 180, '40m');
  assert.ok(fwd40 - rear40 >= 12 && fwd40 - rear40 <= 14.5, `Expected ~13 dB F/B on 40m, got ${fwd40 - rear40}`);

  // Broadband G3TXQ flat SWR across entire band (minHz..maxHz) on 10m-40m without ATU
  for (const bandId of spec.resonantBands) {
    const b = getBandSpec(bandId);
    const swrCenter = computeSwr('hexbeam', bandId, 0, b.defaultHz);
    const swrLowEdge = computeSwr('hexbeam', bandId, 0, b.minHz);
    const swrHighEdge = computeSwr('hexbeam', bandId, 0, b.maxHz);
    const maxAllowed = bandId === '40m' ? 1.6 : 1.45;
    assert.ok(swrCenter <= 1.3, `Expected center SWR <= 1.3 on ${bandId}, got ${swrCenter}`);
    assert.ok(swrLowEdge <= maxAllowed, `Expected low-edge SWR <= ${maxAllowed} on ${bandId}, got ${swrLowEdge}`);
    assert.ok(swrHighEdge <= maxAllowed, `Expected high-edge SWR <= ${maxAllowed} on ${bandId}, got ${swrHighEdge}`);
  }

  // Severe off-band mismatch on 80m & 160m (non-resonant)
  assert.ok(computeSwr('hexbeam', '80m', 0, 3_750_000) > 6.0 && isSwrHigh(computeSwr('hexbeam', '80m', 0, 3_750_000)));
  assert.ok(computeSwr('hexbeam', '160m', 0, 1_840_000) > 6.0);
  assert.ok(computeAntennaGainDb('hexbeam', 90, 90, '80m') < computeAntennaGainDb('hexbeam', 90, 90, '20m') - 10);

  // Versatile takeoff profile: beats dipole on 20m DX and beats vertical on 40m regional short-hop
  assert.ok(computeAntennaTakeoffBonusDb('hexbeam', '20m', 6500) > computeAntennaTakeoffBonusDb('dipole', '20m', 6500));
  assert.ok(computeAntennaTakeoffBonusDb('hexbeam', '40m', 500) > computeAntennaTakeoffBonusDb('vertical', '40m', 500));

  // Virtual VOACAP propagation map coverage responds directly to rotating the Hexbeam
  const london = { lat: 51.5072, lon: -0.1276, grid: 'IO91' };
  const newYork = { lat: 40.7128, lon: -74.006, grid: 'FN20' };
  const bearingToNy = calculateBearingDeg(london, newYork);
  const reverseBearing = (bearingToNy + 180) % 360;
  const openDayProp = computeHourlyPropagationSnapshot(Date.UTC(2026, 10, 25, 16, 0, 0), {
    sfi: 170,
    kIndex: 1,
    aIndex: 5,
  });

  const aimedCoverage = evaluateVoacapCoverageFromQth(london, newYork.lat, newYork.lon, '20m', openDayProp, 100, {
    antennaId: 'hexbeam',
    rotorHeadingDeg: bearingToNy,
    swr: computeSwr('hexbeam', '20m', 0, 14_250_000),
  });
  const reversedCoverage = evaluateVoacapCoverageFromQth(london, newYork.lat, newYork.lon, '20m', openDayProp, 100, {
    antennaId: 'hexbeam',
    rotorHeadingDeg: reverseBearing,
    swr: computeSwr('hexbeam', '20m', 0, 14_250_000),
  });

  assert.equal(aimedCoverage.circuitOpen, true);
  assert.ok(
    aimedCoverage.snrDb > reversedCoverage.snrDb + 15,
    `Aimed Hexbeam SNR (${aimedCoverage.snrDb}) should beat reversed rear null (${reversedCoverage.snrDb}) by > 15 dB`
  );
  assert.ok(
    aimedCoverage.reliabilityPct > reversedCoverage.reliabilityPct,
    `Aimed Hexbeam VOACAP reliability (${aimedCoverage.reliabilityPct}%) should exceed reversed (${reversedCoverage.reliabilityPct}%)`
  );

  // Live station evaluation scales with both Hexbeam rotation and propagation state
  const beacon = PROPAGATION_BEACONS[0]; // 20m W1AW Newington
  const bearingToW1aw = calculateBearingDeg(london, beacon.qth);
  const evalAimed = evaluateRemoteSignal({
    station: beacon,
    rxQth: london,
    rxBand: '20m',
    rxFrequencyHz: beacon.frequencyHz,
    rxMode: 'USB',
    rxFilterWidthKhz: 2.4,
    rxAntennaId: 'hexbeam',
    rxRotorHeadingDeg: bearingToW1aw,
    rxRfGainPct: 55,
    rxSwr: computeSwr('hexbeam', '20m', 0, beacon.frequencyHz),
    conditions: openDayProp,
  });
  const evalBack = evaluateRemoteSignal({
    station: beacon,
    rxQth: london,
    rxBand: '20m',
    rxFrequencyHz: beacon.frequencyHz,
    rxMode: 'USB',
    rxFilterWidthKhz: 2.4,
    rxAntennaId: 'hexbeam',
    rxRotorHeadingDeg: (bearingToW1aw + 180) % 360,
    rxRfGainPct: 55,
    rxSwr: computeSwr('hexbeam', '20m', 0, beacon.frequencyHz),
    conditions: openDayProp,
  });
  assert.equal(evalAimed.propagationOpen, true);
  assert.ok(evalAimed.snrDb - evalBack.snrDb >= 17, `Expected >= 17 dB F/B on live 20m signal, got ${evalAimed.snrDb - evalBack.snrDb}`);
});

test('evaluateBandCondition (top-right band selectors) matches VOACAP maps across presets, QTHs, and active antenna', () => {
  const london = { lat: 51.5072, lon: -0.1276, grid: 'IO91' };
  const capeTown = { lat: -33.9249, lon: 18.4241, grid: 'JF96' };

  // 1. Quiet Low-Band Night from London (UTC 02:00, SFI 82, K=1):
  //    40m must be open (Excellent/Good), NOT Poor, while 10m must be Poor
  const quietNight = {
    ...computeHourlyPropagationSnapshot(Date.UTC(2026, 10, 25, 2, 0, 0), {
      sfi: 82,
      kIndex: 1,
      aIndex: 4,
    }),
    sporadicE: false,
    auroraActive: false,
    greylineBoost: true,
    presetName: 'Quiet Low-Band Night',
  };
  const night40 = evaluateBandCondition('40m', quietNight, london, { powerW: 100, antennaId: 'dipole' });
  const night10 = evaluateBandCondition('10m', quietNight, london, { powerW: 100, antennaId: 'dipole' });
  assert.ok(
    night40.rating === 'Excellent' || night40.rating === 'Good',
    `Expected 40m open on Quiet Night from London, got ${night40.rating} (${night40.reliabilityPct}%)`
  );
  assert.equal(night10.rating, 'Poor', `Expected 10m Poor on Quiet Night from London, got ${night10.rating}`);

  // 2. Aurora Storm (K=7, auroraActive=true) from London: maps paint Aurora purple -> selector must report Aurora
  const auroraStorm = {
    ...computeHourlyPropagationSnapshot(Date.UTC(2026, 10, 25, 14, 0, 0), {
      sfi: 120,
      kIndex: 7,
      aIndex: 96,
    }),
    sporadicE: false,
    auroraActive: true,
    greylineBoost: false,
    presetName: 'Aurora Storm',
  };
  const storm20 = evaluateBandCondition('20m', auroraStorm, london, { powerW: 100, antennaId: 'dipole' });
  const stormMapCell = evaluateVoacapCoverageFromQth(london, 58, 10, '20m', auroraStorm, 100, {
    antennaId: 'dipole',
    rotorHeadingDeg: 0,
  });
  assert.equal(storm20.rating, 'Aurora', `Expected Aurora on 20m during K=7 storm from London, got ${storm20.rating}`);
  assert.equal(stormMapCell.rating, 'Aurora');

  // 3. Solar Max Daytime from Cape Town (UTC 14:00, SFI 220, K=1):
  //    15m open cleanly while daytime D-layer shuts down 80m & 160m
  const solarMaxDay = {
    ...computeHourlyPropagationSnapshot(Date.UTC(2026, 10, 25, 14, 0, 0), {
      sfi: 220,
      kIndex: 1,
      aIndex: 5,
    }),
    sporadicE: true,
    auroraActive: false,
    greylineBoost: false,
    presetName: 'Solar Max Opening',
  };
  const ct15 = evaluateBandCondition('15m', solarMaxDay, capeTown, { powerW: 100, antennaId: 'hexbeam', rotorHeadingDeg: 0 });
  const ct80 = evaluateBandCondition('80m', solarMaxDay, capeTown, { powerW: 100, antennaId: 'dipole' });
  const ct160 = evaluateBandCondition('160m', solarMaxDay, capeTown, { powerW: 100, antennaId: 'dipole' });
  assert.ok(
    ct15.rating === 'Excellent' || ct15.rating === 'Good',
    `Expected Cape Town 15m open at Solar Max midday, got ${ct15.rating}`
  );
  assert.equal(ct80.rating, 'Poor', `Expected Cape Town 80m D-layer closed at midday, got ${ct80.rating}`);
  assert.equal(ct160.rating, 'Poor', `Expected Cape Town 160m D-layer closed at midday, got ${ct160.rating}`);

  // 4. Antenna resonance & SWR match between evaluateBandCondition and evaluateVoacapCoverageFromQth
  const hex20Open = evaluateBandCondition('20m', solarMaxDay, london, {
    powerW: 100,
    antennaId: 'hexbeam',
    rotorHeadingDeg: 270,
    swr: computeSwr('hexbeam', '20m', 0, 14_250_000),
  });
  const hex80Night = evaluateBandCondition('80m', quietNight, london, {
    powerW: 100,
    antennaId: 'hexbeam',
    rotorHeadingDeg: 90,
    swr: computeSwr('hexbeam', '80m', 0, 3_750_000),
  });
  const dipole80Night = evaluateBandCondition('80m', quietNight, london, {
    powerW: 100,
    antennaId: 'dipole',
    rotorHeadingDeg: 90,
    swr: computeSwr('dipole', '80m', 0, 3_750_000),
  });
  assert.ok(
    hex20Open.rating === 'Excellent' || hex20Open.rating === 'Good',
    `Expected Hexbeam resonant 20m open at Solar Max, got ${hex20Open.rating}`
  );
  assert.ok(
    dipole80Night.reliabilityPct > hex80Night.reliabilityPct,
    `Resonant 80m dipole (${dipole80Night.reliabilityPct}%) must outperform off-band Hexbeam (${hex80Night.reliabilityPct}%) on band selector`
  );
});

test('DR2W DX Propagation model computes 0-55 dB thermal SNR, blue-to-red spectrum colors, and consistent map/selector values', () => {
  // 1. DR2W thermal pseudo-color ramp: 0 dB dark blue -> 26 dB green -> 52 dB dark crimson red, Aurora purple
  assert.equal(dr2wSnrToHexColor(0), '#0b1d6e');
  assert.equal(dr2wSnrToHexColor(26), '#22c55e');
  assert.equal(dr2wSnrToHexColor(52), '#991b1b');
  assert.equal(dr2wSnrToHexColor(45, true), DR2W_AURORA_HEX);

  // Midpoint interpolation returns valid 6-digit hex color distinct from endpoints
  const midHex = dr2wSnrToHexColor(38);
  assert.match(midHex, /^#[0-9a-f]{6}$/);
  assert.notEqual(midHex, '#0b1d6e');
  assert.notEqual(midHex, '#991b1b');

  // 2. DR2W Area SNR scaling: closed < 10 dB, moderate 20-35 dB, strong DX 42-55 dB
  const closedSnr = computeDr2wAreaSnrDb({ snrDb: -25, reliabilityPct: 4, circuitOpen: false, rating: 'Poor' });
  const fairSnr = computeDr2wAreaSnrDb({ snrDb: 38, reliabilityPct: 48, circuitOpen: true, rating: 'Fair' });
  const strongSnr = computeDr2wAreaSnrDb({ snrDb: 70, reliabilityPct: 95, circuitOpen: true, rating: 'Excellent' });
  assert.ok(closedSnr <= 6, `Expected closed DR2W SNR <= 6 dB, got ${closedSnr}`);
  assert.ok(fairSnr >= 20 && fairSnr <= 34, `Expected fair DR2W SNR 20..34 dB, got ${fairSnr}`);
  assert.ok(strongSnr >= 44 && strongSnr <= 55, `Expected strong DX DR2W SNR 44..55 dB, got ${strongSnr}`);

  // 3. S-unit, mode hints, and DR2W band selector styling
  assert.equal(dr2wSnrToSUnit(52), 'S9+20');
  assert.equal(dr2wSnrToSUnit(0), 'S0');
  assert.equal(dr2wSnrToSUnit(25, true), 'AUR');
  assert.equal(dr2wSnrToModeHint(40), 'SSB / CW / FT8');
  assert.equal(dr2wSnrToModeHint(4), 'Closed');

  const hotStyle = getDr2wBandStyle(48, 'Excellent');
  const coldStyle = getDr2wBandStyle(3, 'Poor');
  const aurStyle = getDr2wBandStyle(2, 'Aurora');
  assert.equal(hotStyle.snrLabel, '+48dB');
  assert.ok(hotStyle.cell.includes('red'));
  assert.equal(coldStyle.snrLabel, '+3dB');
  assert.ok(coldStyle.cell.includes('blue'));
  assert.equal(aurStyle.snrLabel, 'AUR');
  assert.ok(aurStyle.cell.includes('purple'));

  // 4. End-to-end DR2W fields on evaluateBandCondition & evaluateVoacapCoverageFromQth
  const london = { lat: 51.5072, lon: -0.1276, grid: 'IO91' };
  const capeTown = { lat: -33.9249, lon: 18.4241, grid: 'JF96' };
  const solarMaxDay = {
    ...computeHourlyPropagationSnapshot(Date.UTC(2026, 10, 25, 14, 0, 0), { sfi: 220, kIndex: 1, aIndex: 5 }),
    sporadicE: true,
    auroraActive: false,
    greylineBoost: false,
    presetName: 'Solar Max Opening',
  };
  const cond20 = evaluateBandCondition('20m', solarMaxDay, london, { powerW: 100, antennaId: 'hexbeam', rotorHeadingDeg: 270 });
  const cond160Midday = evaluateBandCondition('160m', solarMaxDay, capeTown, { powerW: 100, antennaId: 'dipole' });
  assert.ok(cond20.dr2wSnrDb >= 40, `Expected Solar Max 20m DR2W SNR >= 40 dB, got ${cond20.dr2wSnrDb}`);
  assert.ok(cond160Midday.dr2wSnrDb <= 10, `Expected midday 160m DR2W SNR <= 10 dB, got ${cond160Midday.dr2wSnrDb}`);
  assert.match(cond20.dr2wColor, /^#[0-9a-f]{6}$/);

  const cellOpen = evaluateVoacapCoverageFromQth(london, 40.7, -74.0, '20m', solarMaxDay, 100, {
    antennaId: 'hexbeam',
    rotorHeadingDeg: 288,
  });
  assert.ok(cellOpen.dr2wSnrDb >= 40);
  assert.equal(cellOpen.dr2wColor, dr2wSnrToHexColor(cellOpen.dr2wSnrDb, false));
});

test('all 20 antennas are linked cleanly to the DR2W propagation model across maps, band selectors, rotation, resonance, and noise rejection', () => {
  assert.equal(ANTENNAS.length, 20, `Expected all 20 antennas in ANTENNAS catalog, found ${ANTENNAS.length}`);

  const london = { lat: 51.5072, lon: -0.1276, grid: 'IO91' };
  const newYork = { lat: 40.7128, lon: -74.006, grid: 'FN20' };
  const lagos = { lat: 6.5244, lon: 3.3792, grid: 'JJ16' };

  const solarMaxDay = {
    ...computeHourlyPropagationSnapshot(Date.UTC(2026, 10, 25, 14, 0, 0), { sfi: 235, kIndex: 1, aIndex: 5 }),
    sporadicE: true,
    auroraActive: false,
    greylineBoost: false,
    presetName: 'Solar Max Opening',
  };
  const quietNight = {
    ...computeHourlyPropagationSnapshot(Date.UTC(2026, 10, 25, 2, 0, 0), { sfi: 88, kIndex: 1, aIndex: 4 }),
    sporadicE: false,
    auroraActive: false,
    greylineBoost: true,
    presetName: 'Quiet Low-Band Night',
  };

  for (const ant of ANTENNAS) {
    const primaryBand = ant.resonantBands[0];
    const condsForBand =
      primaryBand === '80m' || primaryBand === '160m' || primaryBand === '60m' || primaryBand === '40m'
        ? quietNight
        : solarMaxDay;
    const dxTarget = primaryBand === '10m' || primaryBand === '12m' ? lagos : newYork;
    const bearingToTarget = calculateBearingDeg(london, dxTarget);

    // 1. Every antenna produces valid DR2W map cell & band selector telemetry on its resonant band
    const mapEv = evaluateVoacapCoverageFromQth(london, dxTarget.lat, dxTarget.lon, primaryBand, condsForBand, 100, {
      antennaId: ant.id,
      rotorHeadingDeg: bearingToTarget,
    });
    const selectorEv = evaluateBandCondition(primaryBand, condsForBand, london, {
      powerW: 100,
      antennaId: ant.id,
      rotorHeadingDeg: bearingToTarget,
    });
    assert.ok(Number.isFinite(mapEv.dr2wSnrDb) && mapEv.dr2wSnrDb >= 0 && mapEv.dr2wSnrDb <= 55, `${ant.id} map dr2wSnrDb out of range`);
    assert.ok(Number.isFinite(selectorEv.dr2wSnrDb) && selectorEv.dr2wSnrDb >= 0 && selectorEv.dr2wSnrDb <= 55, `${ant.id} selector dr2wSnrDb out of range`);
    assert.match(mapEv.dr2wColor, /^#[0-9a-f]{6}$/);
    assert.match(selectorEv.dr2wColor, /^#[0-9a-f]{6}$/);
    assert.ok(selectorEv.dr2wSnrDb >= 18, `Expected resonant ${ant.id} on ${primaryBand} to open on DR2W selector, got +${selectorEv.dr2wSnrDb}dB`);

    // 2. Every rotatable directional antenna shifts DR2W SNR & reliability when rotated into its null
    if (ant.isRotatable && ant.isDirectional) {
      const nullHeading = ant.isBidirectional ? (bearingToTarget + 90) % 360 : (bearingToTarget + 180) % 360;
      const nullEv = evaluateVoacapCoverageFromQth(london, dxTarget.lat, dxTarget.lon, primaryBand, condsForBand, 100, {
        antennaId: ant.id,
        rotorHeadingDeg: nullHeading,
      });
      assert.ok(
        mapEv.dr2wSnrDb > nullEv.dr2wSnrDb,
        `Rotating ${ant.id} on ${primaryBand} from aimed (+${mapEv.dr2wSnrDb}dB) to null (+${nullEv.dr2wSnrDb}dB) must drop DR2W SNR`
      );
      assert.ok(
        mapEv.reliabilityPct > nullEv.reliabilityPct,
        `Rotating ${ant.id} on ${primaryBand} must drop DR2W reliability (${mapEv.reliabilityPct}% vs ${nullEv.reliabilityPct}%)`
      );
    }

    // 3. Every antenna with off-band non-resonant bands shows lower DR2W SNR off-band vs resonant comparison on same band
    const nonResonantBands = BANDS.map((b) => b.id).filter((b) => !ant.resonantBands.includes(b));
    if (nonResonantBands.length > 0) {
      const testOffBand = nonResonantBands.includes('20m')
        ? '20m'
        : nonResonantBands.includes('80m')
        ? '80m'
        : nonResonantBands[0];
      const offConds = testOffBand === '80m' || testOffBand === '160m' || testOffBand === '60m' ? quietNight : solarMaxDay;
      const offBandEv = evaluateBandCondition(testOffBand, offConds, london, {
        powerW: 100,
        antennaId: ant.id,
        rotorHeadingDeg: bearingToTarget,
      });
      const resonantRefEv = evaluateBandCondition(testOffBand, offConds, london, {
        powerW: 100,
        antennaId: 'idcVertical',
        rotorHeadingDeg: bearingToTarget,
      });
      assert.ok(
        resonantRefEv.dr2wSnrDb > offBandEv.dr2wSnrDb,
        `Off-band ${ant.id} on ${testOffBand} (+${offBandEv.dr2wSnrDb}dB) must underperform resonant all-band reference (+${resonantRefEv.dr2wSnrDb}dB) on DR2W model`
      );
    }
  }

  // 4. Low-noise RX antennas (Quad / Beverage 160m) beat higher-noise verticals on DR2W SNR
  const bearingToNy = calculateBearingDeg(london, newYork);
  const quad20 = evaluateVoacapCoverageFromQth(london, newYork.lat, newYork.lon, '20m', solarMaxDay, 100, {
    antennaId: 'quad5',
    rotorHeadingDeg: bearingToNy,
  });
  const vert20 = evaluateVoacapCoverageFromQth(london, newYork.lat, newYork.lon, '20m', solarMaxDay, 100, {
    antennaId: 'vertical',
    rotorHeadingDeg: bearingToNy,
  });
  assert.ok(quad20.dr2wSnrDb > vert20.dr2wSnrDb, `Low-noise Quad (+${quad20.dr2wSnrDb}dB) should beat Vertical (+${vert20.dr2wSnrDb}dB) on DR2W`);
});

test('all 3 AI frequencies (20m 14.290, 40m 7.185, 80m 3.990) are linked to the DR2W model and use target-band antenna physics even cross-band', () => {
  assert.equal(ALL_VOICE_BEACONS.length, 3);
  const london = { lat: 51.5072, lon: -0.1276, grid: 'IO91' };
  const bearingW1aw = calculateBearingDeg(london, ARRL_NEWS_BEACON.qth);
  const bearing40m = calculateBearingDeg(london, HAM_QSO_40M_BEACON.qth);

  const solarMaxDay = {
    ...computeHourlyPropagationSnapshot(Date.UTC(2026, 10, 25, 14, 0, 0), { sfi: 220, kIndex: 1, aIndex: 5 }),
    sporadicE: false,
    auroraActive: false,
    greylineBoost: false,
    presetName: 'Solar Max Opening',
  };
  const quietNight = {
    ...computeHourlyPropagationSnapshot(Date.UTC(2026, 10, 25, 2, 0, 0), { sfi: 82, kIndex: 1, aIndex: 4 }),
    sporadicE: false,
    auroraActive: false,
    greylineBoost: true,
    presetName: 'Quiet Low-Band Night',
  };
  const auroraStorm = {
    ...computeHourlyPropagationSnapshot(Date.UTC(2026, 10, 25, 1, 0, 0), { sfi: 130, kIndex: 7, aIndex: 110 }),
    sporadicE: false,
    auroraActive: true,
    greylineBoost: false,
    presetName: 'Aurora Storm',
  };

  // 1. Cross-band antenna evaluation bug fix:
  //    While tuned to 20m with a Hexbeam (resonant on 20m, NON-resonant on 80m), evaluating
  //    the 80m AI frequency must use 80m antenna attenuation & SWR — NOT 20m gain!
  const hex80WhileOn20 = evaluateArrlNewsSignal({
    station: ARRL_NEWS_BEACON_80M,
    rxQth: london,
    rxBand: '20m',
    rxFrequencyHz: 14_290_000,
    rxMode: 'USB',
    rxFilterWidthKhz: 2.4,
    rxAntennaId: 'hexbeam',
    rxRotorHeadingDeg: bearingW1aw,
    rxRfGainPct: 50,
    conditions: quietNight,
  });
  const dipole80WhileOn20 = evaluateArrlNewsSignal({
    station: ARRL_NEWS_BEACON_80M,
    rxQth: london,
    rxBand: '20m',
    rxFrequencyHz: 14_290_000,
    rxMode: 'USB',
    rxFilterWidthKhz: 2.4,
    rxAntennaId: 'dipole',
    rxRotorHeadingDeg: bearingW1aw,
    rxRfGainPct: 50,
    conditions: quietNight,
  });
  assert.ok(
    dipole80WhileOn20.rxAntennaGainDb > hex80WhileOn20.rxAntennaGainDb + 10,
    `Cross-band 80m AI eval must evaluate Hexbeam on 80m (${hex80WhileOn20.rxAntennaGainDb} dBi), far below dipole (${dipole80WhileOn20.rxAntennaGainDb} dBi)`
  );
  assert.ok(
    (dipole80WhileOn20.dr2wSnrDb ?? 0) > (hex80WhileOn20.dr2wSnrDb ?? 0),
    `Dipole DR2W SNR (+${dipole80WhileOn20.dr2wSnrDb}dB) must exceed non-resonant Hexbeam (+${hex80WhileOn20.dr2wSnrDb}dB) on 80m AI channel`
  );

  // 2. All 3 AI frequencies emit calibrated DR2W SNR, color, S-unit, modeHint, and obey day/night/aurora
  const ai20Day = evaluateArrlNewsSignal({
    station: ARRL_NEWS_BEACON,
    rxQth: london,
    rxBand: '20m',
    rxFrequencyHz: ARRL_NEWS_BEACON.frequencyHz,
    rxMode: 'USB',
    rxFilterWidthKhz: 2.4,
    rxAntennaId: 'hexbeam',
    rxRotorHeadingDeg: bearingW1aw,
    rxRfGainPct: 55,
    conditions: solarMaxDay,
  });
  const ai40Night = evaluateArrlNewsSignal({
    station: HAM_QSO_40M_BEACON,
    rxQth: london,
    rxBand: '40m',
    rxFrequencyHz: HAM_QSO_40M_BEACON.frequencyHz,
    rxMode: 'LSB',
    rxFilterWidthKhz: 2.4,
    rxAntennaId: 'hexbeam',
    rxRotorHeadingDeg: bearing40m,
    rxRfGainPct: 55,
    conditions: quietNight,
  });
  const ai80Day = evaluateArrlNewsSignal({
    station: ARRL_NEWS_BEACON_80M,
    rxQth: london,
    rxBand: '80m',
    rxFrequencyHz: ARRL_NEWS_BEACON_80M.frequencyHz,
    rxMode: 'LSB',
    rxFilterWidthKhz: 2.4,
    rxAntennaId: 'dx80m',
    rxRotorHeadingDeg: bearingW1aw,
    rxRfGainPct: 55,
    conditions: solarMaxDay,
  });
  const ai80Night = evaluateArrlNewsSignal({
    station: ARRL_NEWS_BEACON_80M,
    rxQth: london,
    rxBand: '80m',
    rxFrequencyHz: ARRL_NEWS_BEACON_80M.frequencyHz,
    rxMode: 'LSB',
    rxFilterWidthKhz: 2.4,
    rxAntennaId: 'dx80m',
    rxRotorHeadingDeg: bearingW1aw,
    rxRfGainPct: 55,
    conditions: quietNight,
  });

  assert.equal(canHearArrlNewsByPropagation(ai20Day), true);
  assert.ok((ai20Day.dr2wSnrDb ?? 0) >= 38, `Expected Solar Max 20m AI DR2W SNR >= 38 dB, got ${ai20Day.dr2wSnrDb}`);
  assert.equal(canHearArrlNewsByPropagation(ai40Night), true);
  assert.ok((ai40Night.dr2wSnrDb ?? 0) >= 30, `Expected Quiet Night 40m AI DR2W SNR >= 30 dB, got ${ai40Night.dr2wSnrDb}`);
  assert.equal(canHearArrlNewsByPropagation(ai80Day), false);
  assert.ok((ai80Day.dr2wSnrDb ?? 99) <= 8, `Expected midday D-layer closed 80m AI DR2W SNR <= 8 dB, got ${ai80Day.dr2wSnrDb}`);
  assert.equal(canHearArrlNewsByPropagation(ai80Night), true);
  assert.ok((ai80Night.dr2wSnrDb ?? 0) >= 30, `Expected Quiet Night 80m AI DR2W SNR >= 30 dB, got ${ai80Night.dr2wSnrDb}`);

  // 3. Rotating a beam away from the AI transmitter drops DR2W SNR on 20m & 40m AI channels
  const ai40Rear = evaluateArrlNewsSignal({
    station: HAM_QSO_40M_BEACON,
    rxQth: london,
    rxBand: '40m',
    rxFrequencyHz: HAM_QSO_40M_BEACON.frequencyHz,
    rxMode: 'LSB',
    rxFilterWidthKhz: 2.4,
    rxAntennaId: 'hexbeam',
    rxRotorHeadingDeg: (bearing40m + 180) % 360,
    rxRfGainPct: 55,
    conditions: quietNight,
  });
  assert.ok(
    (ai40Night.dr2wSnrDb ?? 0) > (ai40Rear.dr2wSnrDb ?? 0),
    `Aimed 40m Hexbeam DR2W SNR (+${ai40Night.dr2wSnrDb}dB) must exceed rear null (+${ai40Rear.dr2wSnrDb}dB)`
  );

  // 4. Severe Aurora Storm shuts down ALL 3 AI frequencies with DR2W Aurora color & zero audio gain
  for (const beacon of ALL_VOICE_BEACONS) {
    const stormEv = evaluateArrlNewsSignal({
      station: beacon,
      rxQth: london,
      rxBand: beacon.band,
      rxFrequencyHz: beacon.frequencyHz,
      rxMode: beacon.mode,
      rxFilterWidthKhz: 2.4,
      rxAntennaId: 'dipole',
      rxRotorHeadingDeg: calculateBearingDeg(london, beacon.qth),
      rxRfGainPct: 55,
      conditions: auroraStorm,
    });
    assert.equal(stormEv.propagationRating, 'Aurora', `Expected Aurora rating on ${beacon.band} AI channel`);
    assert.equal(stormEv.dr2wColor, DR2W_AURORA_HEX, `Expected Aurora purple DR2W color on ${beacon.band} AI channel`);
    assert.equal(canHearArrlNewsByPropagation(stormEv), false, `Expected ${beacon.band} AI channel blacked out during Aurora`);
    assert.equal(computeArrlNewsRxGain({ evalResult: stormEv, swr: 1.2, isResonant: true }), 0);
  }
});

test('DR2W propagation updates accurately across all 10 HF bands for presets, diurnal shifts, rotor headings, and NaN utcHour safety', () => {
  const london = { lat: 51.5072, lon: -0.1276, grid: 'IO91' };
  const baseCond = computeHourlyPropagationSnapshot(Date.UTC(2026, 5, 15, 13, 0, 0), {
    sfi: 155,
    kIndex: 2,
    aIndex: 9,
  });

  // 1. applyPropagationPreset keeps finite utcHour, calibrated SSN, and timestamp across all 4 presets
  const solarMax = applyPropagationPreset('Solar Max Opening', baseCond);
  const quietNight = applyPropagationPreset('Quiet Low-Band Night', baseCond);
  const auroraStorm = applyPropagationPreset('Aurora Storm', baseCond);
  const balancedDx = applyPropagationPreset('Balanced DX', baseCond);

  assert.equal(solarMax.utcHour, 14);
  assert.equal(solarMax.ssn, ssnFromSfi(solarMax.sfi));
  assert.equal(quietNight.utcHour, 2);
  assert.equal(quietNight.ssn, ssnFromSfi(quietNight.sfi));
  assert.equal(auroraStorm.auroraActive, true);
  assert.equal(auroraStorm.kIndex, 7);
  assert.equal(balancedDx.ssn, ssnFromSfi(balancedDx.sfi));
  assert.equal(solarMax.timestampMs, baseCond.timestampMs);

  // 2. Solar Max Opening (SFI 220, 14Z): high bands 10m-30m open strongly while daytime 80m/160m stay D-layer closed
  for (const bandId of ['10m', '12m', '15m', '17m', '20m', '30m'] as const) {
    const ev = evaluateBandCondition(bandId, solarMax, london, {
      powerW: 100,
      antennaId: 'hexbeam',
      rotorHeadingDeg: 180,
      swr: computeSwr('hexbeam', bandId, 0, getBandSpec(bandId).defaultHz),
    });
    assert.ok(
      ev.rating === 'Excellent' || ev.rating === 'Good',
      `Expected Solar Max ${bandId} to be Excellent/Good, got ${ev.rating} (+${ev.dr2wSnrDb} dB, MUF ${ev.mufMhz})`
    );
    assert.ok(ev.dr2wSnrDb >= 38, `Expected Solar Max ${bandId} DR2W SNR >= 38 dB, got +${ev.dr2wSnrDb} dB`);
  }
  for (const lowBand of ['80m', '160m'] as const) {
    const ev = evaluateBandCondition(lowBand, solarMax, london, {
      powerW: 100,
      antennaId: 'vertical',
      rotorHeadingDeg: 0,
      swr: computeSwr('vertical', lowBand, 0, getBandSpec(lowBand).defaultHz),
    });
    assert.equal(ev.rating, 'Poor', `Expected midday daytime D-layer to close ${lowBand}, got ${ev.rating}`);
    assert.ok(ev.dr2wSnrDb <= 10, `Expected daytime ${lowBand} DR2W SNR <= 10 dB, got +${ev.dr2wSnrDb} dB`);
  }

  // 3. Quiet Low-Band Night (SFI 82, 02Z): high bands 10m-20m close while low bands 40m-160m open cleanly
  for (const highBand of ['10m', '12m', '15m', '17m', '20m'] as const) {
    const ev = evaluateBandCondition(highBand, quietNight, london, {
      powerW: 100,
      antennaId: 'hexbeam',
      rotorHeadingDeg: 180,
      swr: computeSwr('hexbeam', highBand, 0, getBandSpec(highBand).defaultHz),
    });
    assert.equal(ev.rating, 'Poor', `Expected Quiet Night ${highBand} to close, got ${ev.rating}`);
    assert.ok(ev.dr2wSnrDb <= 10, `Expected Quiet Night ${highBand} DR2W SNR <= 10 dB, got +${ev.dr2wSnrDb} dB`);
  }
  for (const lowBand of ['40m', '60m', '80m', '160m'] as const) {
    const ev = evaluateBandCondition(lowBand, quietNight, london, {
      powerW: 100,
      antennaId: 'vertical',
      rotorHeadingDeg: 0,
      swr: computeSwr('vertical', lowBand, 0, getBandSpec(lowBand).defaultHz),
    });
    assert.ok(
      ev.rating === 'Excellent' || ev.rating === 'Good',
      `Expected Quiet Night ${lowBand} to open cleanly, got ${ev.rating} (+${ev.dr2wSnrDb} dB)`
    );
    assert.ok(ev.dr2wSnrDb >= 35, `Expected Quiet Night ${lowBand} DR2W SNR >= 35 dB, got +${ev.dr2wSnrDb} dB`);
  }

  // 4. Aurora Storm (K=7, auroraActive=true): all 10 bands from high-latitude QTH reflect Aurora blackout
  for (const b of BANDS) {
    const ev = evaluateBandCondition(b.id, auroraStorm, london, {
      powerW: 100,
      antennaId: 'vertical',
      rotorHeadingDeg: 0,
      swr: computeSwr('vertical', b.id, 0, b.defaultHz),
    });
    assert.equal(ev.rating, 'Aurora', `Expected Aurora blackout on ${b.id} during Aurora Storm, got ${ev.rating}`);
    assert.equal(ev.dr2wColor, DR2W_AURORA_HEX);
  }

  // 5. NaN / undefined utcHour guard prevents false +55 dB openings across all 10 bands
  const corruptedQuiet = { ...quietNight, utcHour: Number.NaN };
  for (const b of BANDS) {
    const ev = evaluateBandCondition(b.id, corruptedQuiet, london, { powerW: 100 });
    assert.ok(Number.isFinite(ev.dr2wSnrDb), `Expected finite DR2W SNR on ${b.id}`);
    assert.ok(Number.isFinite(ev.mufMhz), `Expected finite MUF on ${b.id}`);
    assert.ok(Number.isFinite(ev.reliabilityPct), `Expected finite reliability on ${b.id}`);
  }
  const subsolar = getSubsolarPoint(Number.NaN, baseCond.timestampMs);
  assert.ok(Number.isFinite(subsolar.lat) && Number.isFinite(subsolar.lon));

  // 6. Rotor-aligned probe azimuths respond when rotating a narrow directional beam across sunlit vs polar paths
  const yagiSouth = evaluateBandCondition('12m', balancedDx, london, {
    powerW: 100,
    antennaId: 'yagi5',
    rotorHeadingDeg: 185,
    swr: computeSwr('yagi5', '12m', 0, getBandSpec('12m').defaultHz),
  });
  const yagiNorth = evaluateBandCondition('12m', balancedDx, london, {
    powerW: 100,
    antennaId: 'yagi5',
    rotorHeadingDeg: 5,
    swr: computeSwr('yagi5', '12m', 0, getBandSpec('12m').defaultHz),
  });
  assert.ok(
    yagiSouth.dr2wSnrDb > yagiNorth.dr2wSnrDb,
    `Expected 12m Yagi aimed south toward sunlit equator (+${yagiSouth.dr2wSnrDb} dB) to beat polar north (+${yagiNorth.dr2wSnrDb} dB)`
  );
});

test('10m band updates accurately across live NOAA, Sporadic-E 1Es skip, SFI/diurnal F2 openings worldwide, and antennas', () => {
  const london = { lat: 51.5072, lon: -0.1276, grid: 'IO91' };
  const tokyo = { lat: 35.6762, lon: 139.6503, grid: 'PM95' };
  const capeTown = { lat: -33.9249, lon: 18.4241, grid: 'JF96' };
  const newYork = { lat: 40.7128, lon: -74.006, grid: 'FN20' };
  const hexSwr10 = computeSwr('hexbeam', '10m', 0, getBandSpec('10m').defaultHz);

  // 1. Live low-SFI / unsettled K=4 NOAA snapshot must NOT randomly enable Sporadic-E, keeping 10m accurately closed
  const liveLowSfi = computeHourlyPropagationSnapshot(Date.UTC(2026, 11, 15, 12, 0, 0), {
    sfi: 97,
    ssn: 73,
    kIndex: 4,
    aIndex: 22,
  });
  assert.equal(liveLowSfi.sporadicE, false);
  const closed10 = evaluateBandCondition('10m', liveLowSfi, london, {
    powerW: 100,
    antennaId: 'hexbeam',
    rotorHeadingDeg: 180,
    swr: hexSwr10,
  });
  assert.equal(closed10.rating, 'Poor');
  assert.ok(closed10.dr2wSnrDb <= 5, `Expected 10m closed at SFI 97 K4, got +${closed10.dr2wSnrDb} dB`);

  // 2. Enabling Sporadic-E opens a realistic 1Es skip ring (450-2600 km) on 10m even when F2 MUF < 28 MHz
  const withEs = { ...liveLowSfi, sporadicE: true };
  const es10 = evaluateBandCondition('10m', withEs, london, {
    powerW: 100,
    antennaId: 'hexbeam',
    rotorHeadingDeg: 180,
    swr: hexSwr10,
  });
  assert.ok(
    es10.rating === 'Good' || es10.rating === 'Excellent' || es10.rating === 'Fair',
    `Expected 10m Sporadic-E opening, got ${es10.rating} (+${es10.dr2wSnrDb} dB)`
  );
  assert.ok(es10.dr2wSnrDb >= 30, `Expected 10m 1Es DR2W SNR >= 30 dB, got +${es10.dr2wSnrDb} dB`);

  const esPath = evaluateVoacapPath({
    bandId: '10m',
    txQth: london,
    rxQth: { lat: 40.4168, lon: -3.7038, grid: 'IN80' }, // Madrid ~1260 km (peak 1Es range)
    powerW: 100,
    conditions: withEs,
  });
  assert.equal(esPath.modeLabel, '1Es');
  assert.equal(esPath.circuitOpen, true);

  // 3. Daytime F2 10m opens cleanly at active solar flux (SFI 165, K=1, Es=false) and roars open on Solar Max worldwide
  const activeSunLondon = { ...liveLowSfi, sfi: 165, ssn: 140, kIndex: 1, aIndex: 5, sporadicE: false, utcHour: 14 };
  const active10 = evaluateBandCondition('10m', activeSunLondon, london, {
    powerW: 100,
    antennaId: 'hexbeam',
    rotorHeadingDeg: 180,
    swr: hexSwr10,
  });
  assert.ok(active10.dr2wSnrDb >= 25, `Expected active-sun 10m F2 opening >= 25 dB, got +${active10.dr2wSnrDb} dB`);

  for (const qth of [london, newYork, capeTown, tokyo]) {
    const solarMaxLocal = applyPropagationPreset('Solar Max Opening', liveLowSfi, qth.lon);
    const quietNightLocal = applyPropagationPreset('Quiet Low-Band Night', liveLowSfi, qth.lon);
    const max10 = evaluateBandCondition('10m', solarMaxLocal, qth, {
      powerW: 100,
      antennaId: 'hexbeam',
      rotorHeadingDeg: 180,
      swr: hexSwr10,
    });
    const night10 = evaluateBandCondition('10m', quietNightLocal, qth, {
      powerW: 100,
      antennaId: 'hexbeam',
      rotorHeadingDeg: 180,
      swr: hexSwr10,
    });
    assert.equal(max10.rating, 'Excellent', `Expected Solar Max 10m Excellent from ${qth.grid}, got ${max10.rating}`);
    assert.ok(max10.dr2wSnrDb >= 48, `Expected Solar Max 10m >= 48 dB from ${qth.grid}, got +${max10.dr2wSnrDb} dB`);
    assert.equal(night10.rating, 'Poor', `Expected Quiet Night 10m Poor from ${qth.grid}, got ${night10.rating}`);
    assert.ok(night10.dr2wSnrDb <= 5, `Expected Quiet Night 10m <= 5 dB from ${qth.grid}, got +${night10.dr2wSnrDb} dB`);
  }

  // 4. 10m resonant directional antenna beats off-band 80m antenna on 10m DR2W propagation
  const dx10 = evaluateBandCondition('10m', activeSunLondon, london, {
    powerW: 100,
    antennaId: 'dx10m',
    rotorHeadingDeg: 180,
    swr: computeSwr('dx10m', '10m', 0, getBandSpec('10m').defaultHz),
  });
  const dx80On10 = evaluateBandCondition('10m', activeSunLondon, london, {
    powerW: 100,
    antennaId: 'dx80m',
    rotorHeadingDeg: 180,
    swr: computeSwr('dx80m', '10m', 0, getBandSpec('10m').defaultHz),
  });
  assert.ok(
    dx10.dr2wSnrDb > dx80On10.dr2wSnrDb + 15,
    `Expected 10m DX beam (+${dx10.dr2wSnrDb} dB) to outperform off-band 80m antenna (+${dx80On10.dr2wSnrDb} dB) on 10m`
  );
});

test('9-3 Optibeam 3-Band Yagi (40-80m) models real 9-element RF specs and syncs with DR2W propagation across maps, selectors, and AI voice channels', () => {
  const spec = getAntennaSpec('optibeam93');
  assert.equal(spec.name, '9-3 Optibeam 3-Band Yagi (40-80m)');
  assert.equal(spec.isDirectional, true);
  assert.equal(spec.isRotatable, true);
  assert.deepEqual(spec.resonantBands, ['40m', '60m', '80m']);

  // Band-by-band 9-element scaling: 4-el 40m (12.5 dBi, 26 dB F/B, 48°) > 3-el 60m > 2-el 80m (9.8 dBi, 17 dB F/B, 64°)
  const perf40 = getEffectiveAntennaBandPerformance('optibeam93', '40m');
  const perf60 = getEffectiveAntennaBandPerformance('optibeam93', '60m');
  const perf80 = getEffectiveAntennaBandPerformance('optibeam93', '80m');
  assert.equal(perf40.forwardGainDbi, 12.5);
  assert.equal(perf40.frontToBackDb, 26);
  assert.equal(perf40.beamwidthDeg, 48);
  assert.ok(perf40.forwardGainDbi > perf60.forwardGainDbi && perf60.forwardGainDbi > perf80.forwardGainDbi);
  assert.ok(perf40.frontToBackDb > perf60.frontToBackDb && perf60.frontToBackDb > perf80.frontToBackDb);
  assert.ok(perf40.beamwidthDeg < perf60.beamwidthDeg && perf60.beamwidthDeg < perf80.beamwidthDeg);

  // Directional radiation pattern: crisp forward peak, ~3 dB at half-beamwidth, deep F/B rear null on all 3 resonant bands
  for (const bandId of ['40m', '60m', '80m'] as const) {
    const perf = getEffectiveAntennaBandPerformance('optibeam93', bandId);
    const fwd = computeAntennaGainDb('optibeam93', 270, 270, bandId);
    const half = computeAntennaGainDb('optibeam93', 270 + perf.beamwidthDeg / 2, 270, bandId);
    const rear = computeAntennaGainDb('optibeam93', 90, 270, bandId);
    assert.ok(Math.abs(fwd - half - 3) < 0.2, `Expected ~3 dB at half-beamwidth on ${bandId}, got ${fwd - half}`);
    assert.ok(
      fwd - rear >= perf.frontToBackDb - 1.5,
      `Expected ~${perf.frontToBackDb} dB F/B on ${bandId}, got ${fwd - rear}`
    );
  }

  // Trap-free direct-coupled SWR: flat across 40m & 60m, realistic 80m edge rise flattened by ATU, high SWR off-band
  assert.ok(computeSwr('optibeam93', '40m', 0, 7_150_000) <= 1.2);
  assert.ok(computeSwr('optibeam93', '40m', 0, 7_000_000) <= 1.45);
  assert.ok(computeSwr('optibeam93', '60m', 0, 5_371_500) <= 1.25);
  const swr80Center = computeSwr('optibeam93', '80m', 0, 3_750_000);
  const swr80EdgeRaw = computeSwr('optibeam93', '80m', 0, 3_500_000);
  const swr80EdgeAtu = computeSwr('optibeam93', '80m', 1, 3_500_000);
  assert.ok(swr80Center <= 1.25 && swr80EdgeRaw > swr80Center + 0.4 && swr80EdgeAtu <= 1.2);
  assert.ok(isSwrHigh(computeSwr('optibeam93', '20m', 0, 14_200_000)));
  assert.ok(isSwrHigh(computeSwr('optibeam93', '10m', 0, 28_400_000)));
  assert.ok(isSwrHigh(computeSwr('optibeam93', '160m', 0, 1_840_000)));

  // 40m AGL low-angle DX takeoff beats horizontal dipole on long-haul 40m & 80m DX
  assert.ok(computeAntennaTakeoffBonusDb('optibeam93', '40m', 5500) > computeAntennaTakeoffBonusDb('dipole', '40m', 5500) + 3);
  assert.ok(computeAntennaTakeoffBonusDb('optibeam93', '80m', 5500) > computeAntennaTakeoffBonusDb('dipole', '80m', 5500) + 3);

  // Synced with DR2W propagation maps & band selectors on 40m & 80m
  const london = { lat: 51.5072, lon: -0.1276, grid: 'IO91' };
  const newYork = { lat: 40.7128, lon: -74.006, grid: 'FN20' };
  const bearingNy = calculateBearingDeg(london, newYork);
  const nightProp = applyPropagationPreset(
    'Quiet Low-Band Night',
    computeHourlyPropagationSnapshot(Date.UTC(2026, 11, 15, 2, 0, 0), { sfi: 85, kIndex: 1, aIndex: 4 }),
    london.lon
  );

  for (const bandId of ['40m', '80m'] as const) {
    const swr = computeSwr('optibeam93', bandId, 0, getBandSpec(bandId).defaultHz);
    const aimed = evaluateVoacapCoverageFromQth(london, newYork.lat, newYork.lon, bandId, nightProp, 100, {
      antennaId: 'optibeam93',
      rotorHeadingDeg: bearingNy,
      swr,
    });
    const rear = evaluateVoacapCoverageFromQth(london, newYork.lat, newYork.lon, bandId, nightProp, 100, {
      antennaId: 'optibeam93',
      rotorHeadingDeg: (bearingNy + 180) % 360,
      swr,
    });
    assert.equal(aimed.circuitOpen, true, `Expected OB9-3 ${bandId} aimed at NY to be open at night`);
    assert.ok(
      aimed.snrDb > rear.snrDb + 15,
      `Expected OB9-3 ${bandId} aimed SNR (${aimed.snrDb}) to beat rear null (${rear.snrDb}) by > 15 dB`
    );
    assert.ok(
      aimed.dr2wSnrDb > rear.dr2wSnrDb,
      `Expected OB9-3 ${bandId} aimed DR2W SNR (+${aimed.dr2wSnrDb} dB) > rear (+${rear.dr2wSnrDb} dB)`
    );
  }

  // Synced with live 40m (7.185 MHz) & 80m (3.990 MHz) AI voice channels + off-band 20m attenuation
  const bearing40 = calculateBearingDeg(london, HAM_QSO_40M_BEACON.qth);
  const ai40Aimed = evaluateArrlNewsSignal({
    station: HAM_QSO_40M_BEACON,
    rxQth: london,
    rxBand: '40m',
    rxFrequencyHz: HAM_QSO_40M_BEACON.frequencyHz,
    rxMode: 'LSB',
    rxFilterWidthKhz: 2.4,
    rxAntennaId: 'optibeam93',
    rxRotorHeadingDeg: bearing40,
    rxRfGainPct: 55,
    conditions: nightProp,
  });
  const ai40Rear = evaluateArrlNewsSignal({
    station: HAM_QSO_40M_BEACON,
    rxQth: london,
    rxBand: '40m',
    rxFrequencyHz: HAM_QSO_40M_BEACON.frequencyHz,
    rxMode: 'LSB',
    rxFilterWidthKhz: 2.4,
    rxAntennaId: 'optibeam93',
    rxRotorHeadingDeg: (bearing40 + 180) % 360,
    rxRfGainPct: 55,
    conditions: nightProp,
  });
  assert.equal(canHearArrlNewsByPropagation(ai40Aimed), true);
  assert.ok(ai40Aimed.snrDb > ai40Rear.snrDb + 20, `Expected OB9-3 40m AI F/B > 20 dB, got ${ai40Aimed.snrDb - ai40Rear.snrDb}`);

  const bearing80 = calculateBearingDeg(london, ARRL_NEWS_BEACON_80M.qth);
  const ai80Aimed = evaluateArrlNewsSignal({
    station: ARRL_NEWS_BEACON_80M,
    rxQth: london,
    rxBand: '80m',
    rxFrequencyHz: ARRL_NEWS_BEACON_80M.frequencyHz,
    rxMode: 'LSB',
    rxFilterWidthKhz: 2.4,
    rxAntennaId: 'optibeam93',
    rxRotorHeadingDeg: bearing80,
    rxRfGainPct: 55,
    conditions: nightProp,
  });
  const ai80Rear = evaluateArrlNewsSignal({
    station: ARRL_NEWS_BEACON_80M,
    rxQth: london,
    rxBand: '80m',
    rxFrequencyHz: ARRL_NEWS_BEACON_80M.frequencyHz,
    rxMode: 'LSB',
    rxFilterWidthKhz: 2.4,
    rxAntennaId: 'optibeam93',
    rxRotorHeadingDeg: (bearing80 + 180) % 360,
    rxRfGainPct: 55,
    conditions: nightProp,
  });
  assert.equal(canHearArrlNewsByPropagation(ai80Aimed), true);
  assert.ok(ai80Aimed.snrDb > ai80Rear.snrDb + 14, `Expected OB9-3 80m AI F/B > 14 dB, got ${ai80Aimed.snrDb - ai80Rear.snrDb}`);

  // Off-band 20m DR2W band selector drops sharply compared to resonant 5-El Yagi
  const dayProp = applyPropagationPreset('Balanced DX', nightProp, london.lon);
  const obOn20 = evaluateBandCondition('20m', { ...dayProp, utcHour: 13 }, london, {
    powerW: 100,
    antennaId: 'optibeam93',
    rotorHeadingDeg: 180,
    swr: computeSwr('optibeam93', '20m', 0, getBandSpec('20m').defaultHz),
  });
  const yagiOn20 = evaluateBandCondition('20m', { ...dayProp, utcHour: 13 }, london, {
    powerW: 100,
    antennaId: 'yagi5',
    rotorHeadingDeg: 180,
    swr: computeSwr('yagi5', '20m', 0, getBandSpec('20m').defaultHz),
  });
  assert.ok(
    yagiOn20.dr2wSnrDb > obOn20.dr2wSnrDb + 12,
    `Expected resonant 20m Yagi (+${yagiOn20.dr2wSnrDb} dB) to outperform off-band OB9-3 (+${obOn20.dr2wSnrDb} dB) on 20m`
  );
});

test('all 10 HF bands, regional VOACAP matrix, and live UTC propagation clock stay strictly synchronized with DR2W propagation', () => {
  const qths = [
    { name: 'CapeTown', lat: -33.9249, lon: 18.4241, grid: 'JF96' },
    { name: 'London', lat: 51.5072, lon: -0.1276, grid: 'IO91' },
    { name: 'NewYork', lat: 40.7128, lon: -74.006, grid: 'FN20' },
    { name: 'Tokyo', lat: 35.6762, lon: 139.6503, grid: 'PM95' },
  ];
  const base = computeHourlyPropagationSnapshot(Date.UTC(2026, 5, 15, 13, 12, 0), {
    sfi: 148,
    ssn: 116,
    kIndex: 2,
    aIndex: 9,
  });

  // 1. Aurora Storm stays Aurora across ALL 10 bands on ALL 4 global QTHs (matching >55% purple Aurora on the 648-cell DR2W map)
  for (const qth of qths) {
    const storm = applyPropagationPreset('Aurora Storm', base, qth.lon);
    for (const b of BANDS) {
      const ev = evaluateBandCondition(b.id, storm, qth, {
        powerW: 100,
        antennaId: 'dipole',
        rotorHeadingDeg: 0,
      });
      assert.equal(ev.rating, 'Aurora', `Expected Aurora on ${b.id} from ${qth.name}, got ${ev.rating}`);
      assert.equal(ev.dr2wColor, DR2W_AURORA_HEX);
    }

    // 2. Solar Max Opening opens 10m-30m worldwide & closes midday 160m across ALL 4 global QTHs
    const solarMax = applyPropagationPreset('Solar Max Opening', base, qth.lon);
    for (const highBand of ['10m', '12m', '15m', '17m', '20m', '30m'] as const) {
      const ev = evaluateBandCondition(highBand, solarMax, qth, {
        powerW: 100,
        antennaId: 'hexbeam',
        rotorHeadingDeg: 180,
        swr: computeSwr('hexbeam', highBand, 0, getBandSpec(highBand).defaultHz),
      });
      assert.ok(
        ev.rating === 'Excellent' || ev.rating === 'Good',
        `Expected ${highBand} open under Solar Max from ${qth.name}, got ${ev.rating} (+${ev.dr2wSnrDb} dB)`
      );
    }
    const max160 = evaluateBandCondition('160m', solarMax, qth, {
      powerW: 100,
      antennaId: 'idcVertical',
      rotorHeadingDeg: 0,
      swr: computeSwr('idcVertical', '160m', 0, getBandSpec('160m').defaultHz),
    });
    assert.equal(max160.rating, 'Poor', `Expected midday 160m D-layer closed from ${qth.name}, got ${max160.rating}`);

    // 3. Quiet Low-Band Night closes 10m-20m & opens 40m-160m across ALL 4 global QTHs
    const quietNight = applyPropagationPreset('Quiet Low-Band Night', base, qth.lon);
    for (const highBand of ['10m', '12m', '15m', '17m', '20m'] as const) {
      const ev = evaluateBandCondition(highBand, quietNight, qth, {
        powerW: 100,
        antennaId: 'dipole',
        rotorHeadingDeg: 0,
      });
      assert.equal(ev.rating, 'Poor', `Expected Quiet Night ${highBand} closed from ${qth.name}, got ${ev.rating}`);
    }
    for (const lowBand of ['40m', '60m', '80m', '160m'] as const) {
      const ev = evaluateBandCondition(lowBand, quietNight, qth, {
        powerW: 100,
        antennaId: 'idcVertical',
        rotorHeadingDeg: 0,
        swr: computeSwr('idcVertical', lowBand, 0, getBandSpec(lowBand).defaultHz),
      });
      assert.ok(
        ev.rating === 'Excellent' || ev.rating === 'Good',
        `Expected Quiet Night ${lowBand} open from ${qth.name}, got ${ev.rating} (+${ev.dr2wSnrDb} dB)`
      );
    }
  }

  // 4. Unified evaluateGlobalPropagationCell & evaluateAllWorldRegions reflect SSN & D-layer physics identically
  const highSfiRegions = evaluateAllWorldRegions({ ...base, sfi: 220, ssn: 215, kIndex: 1, utcHour: 12 });
  const lowSfiRegions = evaluateAllWorldRegions({ ...base, sfi: 75, ssn: 15, kIndex: 1, utcHour: 12 });
  const euHigh10 = highSfiRegions.find((r) => r.id === 'eu')!.bands['10m'];
  const euLow10 = lowSfiRegions.find((r) => r.id === 'eu')!.bands['10m'];
  assert.ok(euHigh10 === 'Excellent' || euHigh10 === 'Good', `Expected Europe 10m open at SFI 220, got ${euHigh10}`);
  assert.equal(euLow10, 'Poor', `Expected Europe 10m closed at SFI 75, got ${euLow10}`);
  const euDay160 = evaluateGlobalPropagationCell(50, 10, '160m', { ...base, sfi: 220, ssn: 215, kIndex: 1, utcHour: 12 });
  assert.equal(euDay160.rating, 'Poor', 'Midday D-layer absorption must close 160m in unified regional model');

  // 5. syncLivePropagationClock advances live UTC feeds smoothly without overwriting presets or overrides
  const t0 = Date.UTC(2026, 11, 15, 13, 5, 0);
  const tLater = Date.UTC(2026, 11, 15, 13, 42, 0);
  const liveSnap = computeHourlyPropagationSnapshot(t0, { sfi: 132, kIndex: 2, aIndex: 8 });
  const synced = syncLivePropagationClock(liveSnap, tLater);
  assert.equal(synced.utcHour, 13.7);
  assert.equal(synced.timestampMs, tLater);
  assert.equal(synced.sfi, liveSnap.sfi);

  const manualPreset = applyPropagationPreset('Solar Max Opening', liveSnap, 0);
  assert.equal(syncLivePropagationClock(manualPreset, tLater), manualPreset);

  const opOverride = { ...liveSnap, sourceLabel: 'Operator Override' };
  assert.equal(syncLivePropagationClock(opOverride, tLater), opOverride);
});

test('10m band updates accurately across Balanced DX recovery from Night, SFI/UTC/K-index progression, ATU/PA scaling, and closed-band MUF', () => {
  const london = { lat: 51.5072, lon: -0.1276, grid: 'IO91' };
  const liveSnap = computeHourlyPropagationSnapshot(Date.UTC(2026, 11, 15, 12, 0, 0), {
    sfi: 97,
    ssn: 73,
    kIndex: 4,
    aIndex: 22,
  });

  // 1. Switching from Quiet Low-Band Night (02:00 local) -> Balanced DX must restore daytime (13:00 local) and reopen sunlit 10m DX
  const nightCond = applyPropagationPreset('Quiet Low-Band Night', liveSnap, london.lon);
  assert.ok(Math.abs(nightCond.utcHour - 2) <= 0.15);
  const night10 = evaluateBandCondition('10m', nightCond, london, {
    powerW: 100,
    antennaId: 'dx10m',
    rotorHeadingDeg: 180,
    swr: computeSwr('dx10m', '10m', 0, 28_500_000),
  });
  assert.equal(night10.rating, 'Poor');
  assert.ok(night10.dr2wSnrDb <= 5, `Expected 10m closed at night, got +${night10.dr2wSnrDb} dB`);
  // Closed-band MUF still reflects horizon F2 MUF rather than short-hop NVIS probe collapse
  assert.ok(night10.mufMhz >= 8.5, `Expected realistic closed-band horizon MUF >= 8.5 MHz, got ${night10.mufMhz} MHz`);

  const restoredBal = applyPropagationPreset('Balanced DX', nightCond, london.lon);
  assert.ok(Math.abs(restoredBal.utcHour - 13) <= 0.15, `Expected Balanced DX to restore daytime ~13Z from London, got ${restoredBal.utcHour}`);
  const balSouth10 = evaluateBandCondition('10m', restoredBal, london, {
    powerW: 100,
    antennaId: 'dx10m',
    rotorHeadingDeg: 180,
    swr: computeSwr('dx10m', '10m', 0, 28_500_000),
  });
  const balNorth10 = evaluateBandCondition('10m', restoredBal, london, {
    powerW: 100,
    antennaId: 'dx10m',
    rotorHeadingDeg: 0,
    swr: computeSwr('dx10m', '10m', 0, 28_500_000),
  });
  assert.ok(
    balSouth10.rating === 'Good' || balSouth10.rating === 'Fair' || balSouth10.rating === 'Excellent',
    `Expected Balanced DX 10m south path open, got ${balSouth10.rating} (+${balSouth10.dr2wSnrDb} dB)`
  );
  assert.ok(balSouth10.dr2wSnrDb >= 25, `Expected Balanced DX 10m south >= 25 dB, got +${balSouth10.dr2wSnrDb} dB`);
  assert.equal(balNorth10.rating, 'Poor', `Expected Balanced DX 10m polar north path closed, got ${balNorth10.rating}`);

  let sunlitOpenCells = 0;
  for (let r = 0; r < 18; r++) {
    for (let c = 0; c < 36; c++) {
      if (
        evaluateVoacapCoverageFromQth(london, 85 - r * 10, -175 + c * 10, '10m', restoredBal, 100, {
          antennaId: 'dipole',
          rotorHeadingDeg: 0,
        }).circuitOpen
      ) {
        sunlitOpenCells++;
      }
    }
  }
  assert.ok(sunlitOpenCells >= 40, `Expected >= 40 sunlit global 10m cells under Balanced DX, got ${sunlitOpenCells}`);

  // 2. Monotonic SFI progression (82 -> 148 -> 220) and K-index storm progression (1 -> 4 -> 7) on 10m
  const lowSun10 = evaluateBandCondition('10m', { ...restoredBal, sfi: 82, ssn: ssnFromSfi(82), kIndex: 1 }, london, {
    powerW: 100,
    antennaId: 'dx10m',
    rotorHeadingDeg: 180,
  });
  const midSun10 = evaluateBandCondition('10m', { ...restoredBal, sfi: 148, ssn: ssnFromSfi(148), kIndex: 1 }, london, {
    powerW: 100,
    antennaId: 'dx10m',
    rotorHeadingDeg: 180,
  });
  const maxSun10 = evaluateBandCondition('10m', { ...restoredBal, sfi: 220, ssn: ssnFromSfi(220), kIndex: 1 }, london, {
    powerW: 100,
    antennaId: 'dx10m',
    rotorHeadingDeg: 180,
  });
  assert.ok(maxSun10.mufMhz > midSun10.mufMhz && midSun10.mufMhz > lowSun10.mufMhz);
  assert.ok(maxSun10.dr2wSnrDb >= midSun10.dr2wSnrDb && midSun10.dr2wSnrDb > lowSun10.dr2wSnrDb);

  const storm10 = evaluateBandCondition(
    '10m',
    { ...restoredBal, kIndex: 7, aIndex: 110, auroraActive: true },
    london,
    { powerW: 100, antennaId: 'dx10m', rotorHeadingDeg: 180 }
  );
  assert.equal(storm10.rating, 'Aurora');
  assert.equal(storm10.dr2wColor, DR2W_AURORA_HEX);

  // 3. Antenna (dx10m vs off-band optibeam93), ATU SWR tuning, and 500W PA all update 10m path evaluation
  const obUntunedSwr = computeSwr('optibeam93', '10m', 0, 28_500_000);
  const obTunedSwr = computeSwr('optibeam93', '10m', 1, 28_500_000);
  assert.ok(obTunedSwr < obUntunedSwr);
  const obRaw = evaluateVoacapCoverageFromQth(london, -22.9, -43.2, '10m', restoredBal, 100, {
    antennaId: 'optibeam93',
    rotorHeadingDeg: 215,
    swr: obUntunedSwr,
  });
  const obTuned = evaluateVoacapCoverageFromQth(london, -22.9, -43.2, '10m', restoredBal, 100, {
    antennaId: 'optibeam93',
    rotorHeadingDeg: 215,
    swr: obTunedSwr,
  });
  assert.ok(obTuned.snrDb > obRaw.snrDb + 2, `Expected ATU match to improve 10m off-band SNR (${obRaw.snrDb} -> ${obTuned.snrDb})`);

  const p100Rio = evaluateVoacapCoverageFromQth(london, -22.9, -43.2, '10m', restoredBal, 100, {
    antennaId: 'dipole',
    rotorHeadingDeg: 0,
  });
  const p500Rio = evaluateVoacapCoverageFromQth(london, -22.9, -43.2, '10m', restoredBal, 500, {
    antennaId: 'dipole',
    rotorHeadingDeg: 0,
  });
  assert.ok(p500Rio.snrDb > p100Rio.snrDb + 6);
  assert.ok(p500Rio.dr2wSnrDb > p100Rio.dr2wSnrDb);
});

test('all 10 HF bands stay strictly synchronized with the DR2W propagation engine and 648-cell map across seasons, QTHs, presets, and antennas', () => {
  const qths = [
    { name: 'London', lat: 51.5072, lon: -0.1276, grid: 'IO91', equatorHeading: 180 },
    { name: 'NewYork', lat: 40.7128, lon: -74.006, grid: 'FN20', equatorHeading: 180 },
    { name: 'Tokyo', lat: 35.6762, lon: 139.6503, grid: 'PM95', equatorHeading: 180 },
    { name: 'CapeTown', lat: -33.9249, lon: 18.4241, grid: 'JF96', equatorHeading: 0 },
  ];
  const seasons = [
    Date.UTC(2026, 11, 15, 13, 0, 0),
    Date.UTC(2026, 5, 15, 13, 0, 0),
  ];

  // 1. All 10 bands stay coherent with the 648-cell DR2W map across Balanced DX, Solar Max, and Quiet Night (no false +45..+55 dB red pills on closed maps)
  for (const seasonMs of seasons) {
    for (const qth of qths) {
      const base = computeHourlyPropagationSnapshot(seasonMs, { sfi: 148, ssn: 116, kIndex: 2, aIndex: 9 });
      const states = [
        { label: 'Balanced DX', cond: applyPropagationPreset('Balanced DX', base, qth.lon) },
        { label: 'Solar Max Opening', cond: applyPropagationPreset('Solar Max Opening', base, qth.lon) },
        { label: 'Quiet Low-Band Night', cond: applyPropagationPreset('Quiet Low-Band Night', base, qth.lon) },
      ];

      for (const { label, cond } of states) {
        for (const b of BANDS) {
          const swr = computeSwr('idcVertical', b.id, 0, b.defaultHz);
          const summary = evaluateBandCondition(b.id, cond, qth, {
            powerW: 100,
            antennaId: 'idcVertical',
            rotorHeadingDeg: qth.equatorHeading,
            swr,
          });
          const style = getDr2wBandStyle(summary.dr2wSnrDb, summary.rating);
          assert.equal(style.hex, summary.dr2wColor, `DR2W style hex must match summary color on ${b.id}`);

          let openCells = 0;
          for (let r = 0; r < 18; r++) {
            for (let c = 0; c < 36; c++) {
              const ev = evaluateVoacapCoverageFromQth(
                qth,
                85 - r * 10,
                -175 + c * 10,
                b.id,
                cond,
                100,
                { antennaId: 'idcVertical', rotorHeadingDeg: qth.equatorHeading, swr }
              );
              if (ev.circuitOpen) openCells++;
            }
          }
          const mapOpenPct = (openCells / 648) * 100;

          if (summary.rating === 'Excellent') {
            assert.ok(
              mapOpenPct >= 10,
              `${qth.name} ${label} ${b.id}: Excellent (+${summary.dr2wSnrDb} dB) must have >= 10% open map cells, got ${mapOpenPct.toFixed(1)}%`
            );
          }
          if (mapOpenPct < 2) {
            assert.ok(
              summary.dr2wSnrDb < 35,
              `${qth.name} ${label} ${b.id}: near-closed map (${mapOpenPct.toFixed(1)}%) must not claim >= +35 dB, got +${summary.dr2wSnrDb} dB`
            );
          }
          if (mapOpenPct >= 45) {
            assert.ok(
              summary.dr2wSnrDb >= 32,
              `${qth.name} ${label} ${b.id}: wide-open map (${mapOpenPct.toFixed(1)}%) must reflect >= +32 dB DR2W SNR, got +${summary.dr2wSnrDb} dB`
            );
          }
        }
      }
    }
  }

  // 2. Monoband DX antenna family (dx10m..dx160m) outperforms off-band antennas on its resonant band across all 10 bands
  const london = qths[0];
  const decNoon = computeHourlyPropagationSnapshot(Date.UTC(2026, 11, 15, 13, 0, 0), { sfi: 210, ssn: 195, kIndex: 1, aIndex: 5 });
  const decNight = applyPropagationPreset('Quiet Low-Band Night', decNoon, london.lon);
  const monobandMap: Array<{ band: (typeof BANDS)[number]['id']; ant: Parameters<typeof computeSwr>[0]; cond: typeof decNoon }> = [
    { band: '10m', ant: 'dx10m', cond: applyPropagationPreset('Solar Max Opening', decNoon, london.lon) },
    { band: '12m', ant: 'dx12m', cond: applyPropagationPreset('Solar Max Opening', decNoon, london.lon) },
    { band: '15m', ant: 'dx15m', cond: applyPropagationPreset('Solar Max Opening', decNoon, london.lon) },
    { band: '17m', ant: 'dx17m', cond: applyPropagationPreset('Solar Max Opening', decNoon, london.lon) },
    { band: '20m', ant: 'dx20m', cond: applyPropagationPreset('Solar Max Opening', decNoon, london.lon) },
    { band: '30m', ant: 'dx30m', cond: decNight },
    { band: '40m', ant: 'dx40m', cond: decNight },
    { band: '60m', ant: 'dx60m', cond: decNight },
    { band: '80m', ant: 'dx80m', cond: decNight },
    { band: '160m', ant: 'dx160m', cond: decNight },
  ];
  for (const { band, ant, cond } of monobandMap) {
    const offAnt = band === '10m' || band === '12m' ? 'dx160m' : 'dx10m';
    const onEv = evaluateBandCondition(band, cond, london, {
      powerW: 100,
      antennaId: ant,
      rotorHeadingDeg: 180,
      swr: computeSwr(ant, band, 0, getBandSpec(band).defaultHz),
    });
    const offEv = evaluateBandCondition(band, cond, london, {
      powerW: 100,
      antennaId: offAnt,
      rotorHeadingDeg: 180,
      swr: computeSwr(offAnt, band, 0, getBandSpec(band).defaultHz),
    });
    assert.ok(
      onEv.dr2wSnrDb >= offEv.dr2wSnrDb + 8,
      `Expected resonant ${ant} (+${onEv.dr2wSnrDb} dB) to beat off-band ${offAnt} (+${offEv.dr2wSnrDb} dB) on ${band}`
    );
  }
});

test('strict live DR2W propagation dataset drives 10m-160m maps, band selectors, regions, presets, and AI/QSO paths directly', () => {
  // 1. QTH nearest DR2W region lookup
  assert.equal(resolveNearestDr2wArea({ lat: 51.5, lon: -0.1 }), 'europe');
  assert.equal(resolveNearestDr2wArea({ lat: -33.9, lon: 18.4 }), 'africa');
  assert.equal(resolveNearestDr2wArea({ lat: 40.7, lon: -74.0 }), 'n-america');
  assert.equal(resolveNearestDr2wArea({ lat: -23.5, lon: -46.6 }), 's-america');
  assert.equal(resolveNearestDr2wArea({ lat: 35.7, lon: 139.7 }), 'asia');
  assert.equal(resolveNearestDr2wArea({ lat: -33.8, lon: 151.2 }), 'australia');

  // 2. Build deterministic 18x36 DR2W grids mirroring Europe 15 UTC SSN=65 (10m skip zone around Europe, +48 dB West Africa / South America)
  const makeGrid = (fillFn: (lat: number, lon: number) => number): number[] => {
    const out = new Array<number>(648);
    for (let r = 0; r < 18; r++) {
      const lat = 85 - r * 10;
      for (let c = 0; c < 36; c++) {
        const lon = -175 + c * 10;
        out[r * 36 + c] = fillFn(lat, lon);
      }
    }
    return out;
  };

  const grid10m = makeGrid((lat, lon) => {
    // Open into West Africa (-15..25N, -20..25E) and South America (-35..15, -75..-35)
    if (lat >= -15 && lat <= 25 && lon >= -20 && lon <= 25) return 48;
    if (lat >= -35 && lat <= 15 && lon >= -75 && lon <= -35) return 46;
    // Closed European skip zone / North Polar
    return 1;
  });
  const grid20m = makeGrid((lat, lon) => {
    if (lat >= 35 && lat <= 55 && lon >= -85 && lon <= 25) return 41; // Transatlantic W1AW open
    if (lat >= 30 && lat <= 60 && lon >= -15 && lon <= 45) return 44;
    return 24;
  });
  const grid40m = makeGrid((lat, lon) => {
    if (lat >= 35 && lat <= 65 && lon >= -15 && lon <= 35) return 38; // EU daytime NVIS/regional QSO open
    return 10;
  });
  const grid80m = makeGrid((lat, lon) => {
    if (lat >= 40 && lat <= 60 && lon >= 0 && lon <= 25) return 22;
    return 4;
  });

  const grid60m = deriveDr2w60mGrid(grid40m, grid80m);
  const grid160m = deriveDr2w160mGrid(grid80m);
  assert.equal(grid60m.length, 648);
  assert.equal(grid160m.length, 648);
  // 160m keeps closed 80m cells (<16 dB) damped <= 2 dB
  assert.ok(sampleDr2wGridSnrDb(grid160m, -25, -55) <= 2);
  // Longitude wrap interpolation test at antimeridian
  assert.equal(sampleDr2wGridSnrDb(grid10m, 5, -175), 1);

  const bands: Record<BandId, number[]> = {
    '10m': grid10m,
    '12m': grid10m,
    '15m': grid20m,
    '17m': grid20m,
    '20m': grid20m,
    '30m': grid20m,
    '40m': grid40m,
    '60m': grid60m,
    '80m': grid80m,
    '160m': grid160m,
  };

  const dataset: Dr2wLiveDataset = {
    area: 'europe',
    areaLabel: 'Europe',
    utcHour: 15,
    ssn: 65,
    sfi: sfiFromDr2wSsn(65),
    fetchedAtUtc: '2026-12-15 15:00 UTC',
    bands,
  };

  const nowMs = Date.UTC(2026, 11, 15, 15, 20, 0);
  const liveCond = buildConditionsFromDr2wDataset(dataset, nowMs);
  assert.equal(isLiveDr2wActive(liveCond), true);
  assert.equal(liveCond.presetName, 'DR2W Live');
  assert.equal(liveCond.ssn, 65);
  assert.equal(liveCond.sfi, sfiFromDr2wSsn(65));

  const euQth = { lat: 50.1, lon: 8.7, grid: 'JO40' };

  // 3. Closed 10m skip-zone cell stays strictly closed even with high-gain Yagi + 100W
  const closedSkip = evaluateVoacapCoverageFromQth(euQth, 55, 15, '10m', liveCond, 100, {
    antennaId: 'yagi5',
    rotorHeadingDeg: 35,
    swr: 1.1,
  });
  assert.equal(closedSkip.circuitOpen, false);
  assert.ok(closedSkip.dr2wSnrDb <= 2);
  assert.equal(closedSkip.rating, 'Poor');
  assert.equal(closedSkip.modeLabel, 'DR2W Closed');

  // 4. Open 10m DR2W cell into West Africa / South America stays strongly open
  const openAfrica = evaluateVoacapCoverageFromQth(euQth, 5, 5, '10m', liveCond, 100, {
    antennaId: 'yagi5',
    rotorHeadingDeg: 185,
    swr: 1.1,
  });
  assert.equal(openAfrica.circuitOpen, true);
  assert.ok(openAfrica.dr2wSnrDb >= 44, `Expected West Africa 10m >= +44 dB, got +${openAfrica.dr2wSnrDb}`);
  assert.equal(openAfrica.rating, 'Excellent');

  // 5. evaluateBandCondition mirrors directional Yagi aim into West Africa vs closed Arctic
  const pillSouth = evaluateBandCondition('10m', liveCond, euQth, {
    powerW: 100,
    antennaId: 'yagi5',
    rotorHeadingDeg: 185,
    swr: 1.1,
  });
  const pillNorth = evaluateBandCondition('10m', liveCond, euQth, {
    powerW: 100,
    antennaId: 'yagi5',
    rotorHeadingDeg: 0,
    swr: 1.1,
  });
  assert.ok(pillSouth.dr2wSnrDb >= 40, `Aimed South 10m pill should be red/open (+${pillSouth.dr2wSnrDb} dB)`);
  assert.ok(pillNorth.dr2wSnrDb <= 8, `Aimed North 10m pill should be closed (+${pillNorth.dr2wSnrDb} dB)`);

  // 6. Regional matrix reflects live DR2W grids directly
  const regions = evaluateAllWorldRegions(liveCond);
  const saReg = regions.find((r) => r.id === 'sa');
  const afReg = regions.find((r) => r.id === 'af');
  const polarReg = regions.find((r) => r.id === 'polar');
  assert.equal(saReg?.bands['10m'], 'Excellent');
  assert.equal(afReg?.bands['10m'], 'Excellent');
  assert.equal(polarReg?.bands['10m'], 'Poor');

  // 7. 20m ARRL News & 40m QSO obey live DR2W data + server RF gating stays aligned
  const arrl20Eval = evaluateArrlNewsSignal({
    station: ARRL_NEWS_BEACON,
    rxQth: euQth,
    rxBand: '20m',
    rxFrequencyHz: ARRL_NEWS_BEACON.frequencyHz,
    rxMode: 'USB',
    rxFilterWidthKhz: 2.4,
    rxAntennaId: 'yagi5',
    rxRotorHeadingDeg: 290,
    rxRfGainPct: 60,
    conditions: liveCond,
  });
  assert.equal(arrl20Eval.propagationOpen, true);
  assert.equal(canHearArrlNewsByPropagation(arrl20Eval), true);

  const ham40Eval = evaluateArrlNewsSignal({
    station: HAM_QSO_40M_BEACON,
    rxQth: euQth,
    rxBand: '40m',
    rxFrequencyHz: HAM_QSO_40M_BEACON.frequencyHz,
    rxMode: 'LSB',
    rxFilterWidthKhz: 2.4,
    rxAntennaId: 'optibeam93',
    rxRotorHeadingDeg: 90,
    rxRfGainPct: 60,
    conditions: liveCond,
  });
  assert.equal(ham40Eval.propagationOpen, true);
  assert.equal(canHearArrlNewsByPropagation(ham40Eval), true);

  const rfGateClosed = isSameFrequencyAndPropagationOpen({
    rxQth: euQth,
    txQth: { lat: 65, lon: 25, grid: 'KP25' },
    rxBand: '10m',
    txBand: '10m',
    rxFrequencyHz: 28_400_000,
    txFrequencyHz: 28_400_000,
    conditions: liveCond,
  });
  assert.equal(rfGateClosed.allowed, false);

  // 8. Clock sync advances live DR2W hour when matching current UTC hour, keeps user-scrubbed hour pinned
  const syncedClock = syncLivePropagationClock(liveCond, Date.UTC(2026, 11, 15, 15, 45, 0));
  assert.equal(syncedClock.utcHour, 15.75);
  const scrubbedClock = syncLivePropagationClock(liveCond, Date.UTC(2026, 11, 15, 3, 15, 0));
  assert.equal(scrubbedClock.utcHour, 15);

  // 9. Switching to a simulation preset exits Live DR2W mode and clears dr2wDataset
  const presetCond = applyPropagationPreset('Aurora Storm', liveCond, euQth.lon);
  assert.equal(isLiveDr2wActive(presetCond), false);
  assert.equal(presetCond.dr2wDataset, undefined);
});

