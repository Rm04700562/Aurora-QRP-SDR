import test from 'node:test';
import assert from 'node:assert/strict';
import type { PropagationConditions, QthLocation, RemoteStation } from '../types/radio';
import { calculateBearingDeg, DEFAULT_PROPAGATION } from './physics';
import {
  computeRoamingVoiceOutputGain,
  evaluateRoamingAiLink,
  resolveEffectivePropagation,
} from './roamingAiLink';

const LONDON_QTH = { lat: 51.5, lon: -0.1, grid: 'IO91' };
const RIO_QTH = { lat: -22.9068, lon: -43.1729, grid: 'GG87' };

const DAYTIME_20M_PROP: PropagationConditions = {
  ...DEFAULT_PROPAGATION,
  sfi: 150,
  ssn: 110,
  kIndex: 2,
  aIndex: 8,
  utcHour: 15,
};

const NIGHTTIME_CLOSED_10M_PROP: PropagationConditions = {
  ...DEFAULT_PROPAGATION,
  sfi: 90,
  ssn: 35,
  kIndex: 3,
  aIndex: 14,
  utcHour: 23,
};

const RIO_20M_STATION: RemoteStation = {
  id: 'py1sfr',
  callsign: 'PY1SFR',
  band: '20m',
  frequencyHz: 14_235_000,
  mode: 'USB',
  powerW: 100,
  antennaId: 'hexbeam',
  rotorHeadingDeg: 35,
  qth: RIO_QTH,
  isTransmitting: true,
  lastActiveAt: Date.now(),
  serverId: 'global',
  groupId: 'open-hf',
};

test('rotatable Yagi pointed on-beam copies open DX Roaming AI strongly, while turned 180° away drops into no-copy null', () => {
  const bearing = calculateBearingDeg(LONDON_QTH, RIO_QTH); // ~219 deg

  const onBeam = evaluateRoamingAiLink({
    station: RIO_20M_STATION,
    userQth: LONDON_QTH,
    rxBand: '20m',
    rxFrequencyHz: 14_235_000,
    rxMode: 'USB',
    userAntennaId: 'yagi5',
    userRotorHeadingDeg: bearing,
    userPowerW: 100,
    conditions: DAYTIME_20M_PROP,
  });

  const offBeam = evaluateRoamingAiLink({
    station: RIO_20M_STATION,
    userQth: LONDON_QTH,
    rxBand: '20m',
    rxFrequencyHz: 14_235_000,
    rxMode: 'USB',
    userAntennaId: 'yagi5',
    userRotorHeadingDeg: (bearing + 180) % 360,
    userPowerW: 100,
    conditions: DAYTIME_20M_PROP,
  });

  assert.equal(onBeam.canUserHearAi, true, 'On-beam open DX path must be audible');
  assert.equal(onBeam.canAiHearUser, true, 'On-beam 100W TX must reach Roaming AI');
  assert.equal(onBeam.twoWayOpen, true);
  assert.ok(onBeam.rxAudioGain > 0.35, `Expected strong on-beam audio gain, got ${onBeam.rxAudioGain}`);
  assert.equal(onBeam.noCopyReason, null);

  assert.ok(offBeam.beamLossDb >= 18, `Expected >=18 dB Yagi rear loss, got ${offBeam.beamLossDb}`);
  assert.equal(offBeam.isOffBeamNull, true);
  assert.equal(offBeam.canUserHearAi, false, 'Pointing Yagi 180° away from DX station must drop below copy');
  assert.equal(offBeam.canAiHearUser, false, 'Transmitting off the back of Yagi must not be copied by DX station');
  assert.equal(offBeam.rxAudioGain, 0);
  assert.ok(offBeam.noCopyReason?.includes('Rotate your beam'), `Expected beam rotation hint, got: ${offBeam.noCopyReason}`);
});

test('omnidirectional vertical works regardless of rotor heading when propagation is open', () => {
  const bearing = calculateBearingDeg(LONDON_QTH, RIO_QTH);
  const headingA = evaluateRoamingAiLink({
    station: RIO_20M_STATION,
    userQth: LONDON_QTH,
    rxBand: '20m',
    rxFrequencyHz: 14_235_000,
    rxMode: 'USB',
    userAntennaId: 'vertical',
    userRotorHeadingDeg: bearing,
    userPowerW: 100,
    conditions: DAYTIME_20M_PROP,
  });
  const headingB = evaluateRoamingAiLink({
    station: RIO_20M_STATION,
    userQth: LONDON_QTH,
    rxBand: '20m',
    rxFrequencyHz: 14_235_000,
    rxMode: 'USB',
    userAntennaId: 'vertical',
    userRotorHeadingDeg: (bearing + 180) % 360,
    userPowerW: 100,
    conditions: DAYTIME_20M_PROP,
  });

  assert.equal(headingA.isDirectionalAntenna, false);
  assert.equal(headingA.beamLossDb, 0);
  assert.equal(headingB.beamLossDb, 0);
  assert.equal(headingA.rxEval.snrDb, headingB.rxEval.snrDb);
  assert.equal(headingA.twoWayOpen, true);
  assert.equal(headingB.twoWayOpen, true);
});

test('closed ionospheric propagation blocks Roaming AI even when Yagi is pointed directly at the bearing', () => {
  const bearing = calculateBearingDeg(LONDON_QTH, RIO_QTH);
  const closed10m: RemoteStation = {
    ...RIO_20M_STATION,
    band: '10m',
    frequencyHz: 28_445_000,
  };

  const evalClosed = evaluateRoamingAiLink({
    station: closed10m,
    userQth: LONDON_QTH,
    rxBand: '10m',
    rxFrequencyHz: 28_445_000,
    rxMode: 'USB',
    userAntennaId: 'yagi5',
    userRotorHeadingDeg: bearing,
    userPowerW: 100,
    conditions: NIGHTTIME_CLOSED_10M_PROP,
  });

  assert.equal(evalClosed.rxEval.propagationOpen, false);
  assert.equal(evalClosed.canUserHearAi, false);
  assert.equal(evalClosed.canAiHearUser, false);
  assert.equal(evalClosed.rxAudioGain, 0);
  assert.ok(evalClosed.noCopyReason?.includes('No ionospheric propagation'));
});

test('evaluateRoamingAiLink preserves HF path reciprocity on live Europe-centered DR2W maps for non-European users', () => {
  // Build a live Europe-centered DR2W 20m grid where Europe's local skip zone (row 3: 55N, row 4: 45N, cols 17..19: -5E..15E)
  // is +2 dB (local skip zone) while South Africa (row 12: -35S, col 19: 15E) is +30 dB (wide-open DX).
  const grid20m = new Array<number>(18 * 36).fill(30);
  for (let r = 2; r <= 5; r += 1) {
    for (let c = 16; c <= 20; c += 1) {
      grid20m[r * 36 + c] = 2;
    }
  }
  const emptyGrid = new Array<number>(18 * 36).fill(-20);
  const bands = {
    '160m': emptyGrid,
    '80m': emptyGrid,
    '60m': emptyGrid,
    '40m': emptyGrid,
    '30m': emptyGrid,
    '20m': grid20m,
    '17m': emptyGrid,
    '15m': emptyGrid,
    '12m': emptyGrid,
    '10m': emptyGrid,
  };
  const liveDr2wProp: PropagationConditions = {
    ...DAYTIME_20M_PROP,
    sourceLabel: 'DR2W Live',
    dr2wDataset: {
      area: 'europe',
      areaLabel: 'Europe',
      utcHour: 15,
      ssn: 110,
      sfi: 150,
      fetchedAtUtc: new Date().toISOString(),
      bands,
    },
  };
  const capeTown = { lat: -33.9249, lon: 18.4241, grid: 'JF96' };
  const germanyStation: RemoteStation = {
    ...RIO_20M_STATION,
    id: 'dl8hmk',
    callsign: 'DL8HMK',
    qth: { lat: 48.1351, lon: 11.582, grid: 'JN58' },
  };
  const bearingToGermany = calculateBearingDeg(capeTown, germanyStation.qth);
  const link = evaluateRoamingAiLink({
    station: germanyStation,
    userQth: capeTown,
    rxBand: '20m',
    rxFrequencyHz: 14_235_000,
    rxMode: 'USB',
    userAntennaId: 'yagi5',
    userRotorHeadingDeg: bearingToGermany,
    userPowerW: 100,
    conditions: liveDr2wProp,
  });
  assert.equal(link.rxEval.propagationOpen, true, 'RX path from Germany to Cape Town must be open');
  assert.equal(link.txEval.propagationOpen, true, 'Reciprocal TX path from Cape Town to Germany must also be open');
  assert.equal(link.canUserHearAi, true);
  assert.equal(link.canAiHearUser, true);
  assert.equal(link.twoWayOpen, true);
  assert.ok(link.rxAudioGain > 0.3);
});

test('ZS6PVD South Africa link evaluates strong on-beam and tapers gain off-beam', () => {
  const johannesburg: QthLocation = { lat: -26.2041, lon: 28.0473, grid: 'KG43' };
  const capeTown: QthLocation = { lat: -33.9249, lon: 18.4241, grid: 'JF96' };
  const bearingToJoburg = calculateBearingDeg(capeTown, johannesburg);

  const zs6Station: RemoteStation = {
    id: 'roaming-ai-station',
    callsign: 'ZS6PVD',
    band: '20m',
    frequencyHz: 14_205_000,
    mode: 'USB',
    powerW: 100,
    antennaId: 'yagi5',
    rotorHeadingDeg: 210,
    qth: johannesburg,
    isTransmitting: true,
    lastActiveAt: Date.now(),
    isBeacon: false,
    serverId: 'global',
    groupId: 'open-hf',
  };

  const dayProp: PropagationConditions = {
    ...DEFAULT_PROPAGATION,
    sfi: 145,
    ssn: 110,
    aIndex: 5,
    kIndex: 1,
    utcHour: 12,
  };

  // 1. Direct on-beam: Cape Town pointing Yagi directly at Johannesburg (~046°)
  const onBeam = evaluateRoamingAiLink({
    station: zs6Station,
    userQth: capeTown,
    rxBand: '20m',
    rxFrequencyHz: 14_205_000,
    rxMode: 'USB',
    userAntennaId: 'yagi5',
    userRotorHeadingDeg: bearingToJoburg,
    userPowerW: 100,
    conditions: dayProp,
  });

  assert.equal(onBeam.canUserHearAi, true);
  assert.equal(onBeam.isBeamAligned, true);
  assert.ok(onBeam.rxAudioGain >= 0.5, `Expected strong on-beam gain, got ${onBeam.rxAudioGain}`);

  // 2. Off-beam: Turning beam 180° away into the back null (~226°)
  const offBeam = evaluateRoamingAiLink({
    station: zs6Station,
    userQth: capeTown,
    rxBand: '20m',
    rxFrequencyHz: 14_205_000,
    rxMode: 'USB',
    userAntennaId: 'yagi5',
    userRotorHeadingDeg: (bearingToJoburg + 180) % 360,
    userPowerW: 100,
    conditions: dayProp,
  });

  assert.ok(offBeam.beamLossDb >= 15, `Expected high beam loss in rear null, got ${offBeam.beamLossDb} dB`);
  assert.ok(offBeam.rxAudioGain < onBeam.rxAudioGain, 'Off-beam gain must be lower than on-beam gain');
});

test('computeRoamingVoiceOutputGain scales with beam alignment and drops strictly to 0 off-beam, off-channel, or when propagation closes', () => {
  const bearing = calculateBearingDeg(LONDON_QTH, RIO_QTH);

  const onBeam = evaluateRoamingAiLink({
    station: RIO_20M_STATION,
    userQth: LONDON_QTH,
    rxBand: '20m',
    rxFrequencyHz: 14_235_000,
    rxMode: 'USB',
    userAntennaId: 'hexbeam',
    userRotorHeadingDeg: bearing,
    userPowerW: 100,
    conditions: DAYTIME_20M_PROP,
  });
  const slightOff = evaluateRoamingAiLink({
    station: RIO_20M_STATION,
    userQth: LONDON_QTH,
    rxBand: '20m',
    rxFrequencyHz: 14_235_000,
    rxMode: 'USB',
    userAntennaId: 'hexbeam',
    userRotorHeadingDeg: (bearing + 55) % 360,
    userPowerW: 100,
    conditions: DAYTIME_20M_PROP,
  });
  const sideNull = evaluateRoamingAiLink({
    station: RIO_20M_STATION,
    userQth: LONDON_QTH,
    rxBand: '20m',
    rxFrequencyHz: 14_235_000,
    rxMode: 'USB',
    userAntennaId: 'hexbeam',
    userRotorHeadingDeg: (bearing + 95) % 360,
    userPowerW: 100,
    conditions: DAYTIME_20M_PROP,
  });
  const auroraStorm = evaluateRoamingAiLink({
    station: RIO_20M_STATION,
    userQth: LONDON_QTH,
    rxBand: '20m',
    rxFrequencyHz: 14_235_000,
    rxMode: 'USB',
    userAntennaId: 'hexbeam',
    userRotorHeadingDeg: bearing,
    userPowerW: 100,
    conditions: { ...DAYTIME_20M_PROP, kIndex: 8, aIndex: 140, auroraActive: true },
  });

  const gainOnBeam = computeRoamingVoiceOutputGain(onBeam, true);
  const gainSlightOff = computeRoamingVoiceOutputGain(slightOff, true);
  const gainSideNull = computeRoamingVoiceOutputGain(sideNull, true);
  const gainOffChannel = computeRoamingVoiceOutputGain(onBeam, false);
  const gainAurora = computeRoamingVoiceOutputGain(auroraStorm, true);

  assert.ok(gainOnBeam > 0.8, `Expected strong on-beam output gain, got ${gainOnBeam}`);
  assert.ok(gainSlightOff > 0 && gainSlightOff < gainOnBeam, `Expected partial off-axis taper (${gainSlightOff} < ${gainOnBeam})`);
  assert.equal(sideNull.isOffBeamNull, true, 'Hexbeam turned 95° off DX bearing must enter side null');
  assert.equal(gainSideNull, 0, 'Side-null off-beam audio must drop completely to 0');
  assert.equal(gainOffChannel, 0, 'Tuning off frequency must drop voice audio strictly to 0');
  assert.equal(gainAurora, 0, 'Aurora blackout must drop voice audio strictly to 0');
});

test('resolveEffectivePropagation honors manual solar/storm presets by clearing stale live DR2W grid while keeping live DR2W when unmodified', () => {
  const dummyGrid = new Array<number>(18 * 36).fill(28);
  const serverLive: PropagationConditions = {
    ...DAYTIME_20M_PROP,
    sourceLabel: 'DR2W Live',
    dr2wDataset: {
      area: 'europe',
      areaLabel: 'Europe',
      utcHour: 15,
      ssn: 110,
      sfi: 150,
      fetchedAtUtc: new Date().toISOString(),
      bands: {
        '160m': dummyGrid,
        '80m': dummyGrid,
        '60m': dummyGrid,
        '40m': dummyGrid,
        '30m': dummyGrid,
        '20m': dummyGrid,
        '17m': dummyGrid,
        '15m': dummyGrid,
        '12m': dummyGrid,
        '10m': dummyGrid,
      },
    },
  };

  // Unmodified live DR2W keeps server grid
  const unmodified = resolveEffectivePropagation(serverLive, {
    sfi: 150,
    ssn: 110,
    kIndex: 2,
    aIndex: 8,
    utcHour: 15,
    auroraActive: false,
    useLiveDr2w: true,
  });
  assert.ok(unmodified.dr2wDataset, 'Unmodified live DR2W must retain server DR2W grid');

  // User triggers Aurora storm -> drops live DR2W grid so VOACAP enforces Aurora blackout cleanly
  const storm = resolveEffectivePropagation(serverLive, {
    sfi: 135,
    ssn: 98,
    kIndex: 7,
    aIndex: 112,
    utcHour: 15,
    auroraActive: true,
    useLiveDr2w: false,
  });
  assert.equal(storm.auroraActive, true);
  assert.equal(storm.kIndex, 7);
  assert.equal(storm.dr2wDataset, undefined, 'Aurora/manual override must clear cached live DR2W grid');
});


