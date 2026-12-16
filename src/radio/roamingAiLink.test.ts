import test from 'node:test';
import assert from 'node:assert/strict';
import type { PropagationConditions, RemoteStation } from '../types/radio';
import { calculateBearingDeg, DEFAULT_PROPAGATION } from './physics';
import { evaluateRoamingAiLink } from './roamingAiLink';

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
