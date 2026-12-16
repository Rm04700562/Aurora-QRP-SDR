import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_VOICE_BEACONS,
  canHearArrlNewsByPropagation,
  computeArrlNewsRxGain,
  evaluateArrlNewsSignal,
  findTunedHam40mQsoBeacon,
  findTunedVoiceBeacon,
  HAM_QSO_40M_BEACON,
} from '../radio/beacons';
import {
  calculateBearingDeg,
  computeSwr,
  DEFAULT_PROPAGATION,
  getAntennaSpec,
} from '../radio/physics';
import {
  computeHam40mTopicVersion,
  getHam40mQsoMetadata,
  HAM_40M_TOPICS,
  normalizeHam40mTopicIndex,
} from './ham40mQsoService';

test('40m male & female QSO station is configured permanently on 7.185 MHz LSB', () => {
  assert.equal(HAM_QSO_40M_BEACON.band, '40m');
  assert.equal(HAM_QSO_40M_BEACON.frequencyHz, 7_185_000);
  assert.equal(HAM_QSO_40M_BEACON.mode, 'LSB');
  assert.equal(HAM_QSO_40M_BEACON.isTransmitting, true);
  assert.ok(ALL_VOICE_BEACONS.some((b) => b.id === HAM_QSO_40M_BEACON.id));

  assert.equal(findTunedHam40mQsoBeacon('40m', 7_185_000)?.id, HAM_QSO_40M_BEACON.id);
  assert.equal(findTunedHam40mQsoBeacon('40m', 7_185_700)?.id, HAM_QSO_40M_BEACON.id);
  assert.equal(findTunedHam40mQsoBeacon('40m', 7_090_000), null);
  assert.equal(findTunedVoiceBeacon('40m', 7_185_000)?.band, '40m');
});

test('40m QSO topic library has 50 distinct ham radio topics with both male (Mark) and female (Elena) turns', () => {
  assert.ok(HAM_40M_TOPICS.length >= 50, `Expected at least 50 topics, got ${HAM_40M_TOPICS.length}`);
  const ids = new Set(HAM_40M_TOPICS.map((t) => t.id));
  const titles = new Set(HAM_40M_TOPICS.map((t) => t.title));
  assert.equal(ids.size, HAM_40M_TOPICS.length);
  assert.equal(titles.size, HAM_40M_TOPICS.length);

  for (const expectedId of [
    'satellites-iss-amsat',
    'hf-contesting-strategy',
    'homebrewing-kits-vna',
    'stealth-apartment-antennas',
    'grounding-lightning-rfi',
    'vintage-boatanchors-tubes',
    'lowband-80m-160m-dx',
    'sota-summits-trail-ops',
    'maritime-aero-dxpeditions',
    'elmering-licensing-clubs',
    'yagi-optibeam-rotors',
    'wspr-beacons-dx-watch',
    'qsl-cards-lotw-awards',
    'shack-ergonomics-audio-chain',
    'six-meter-magic-es-tropo',
    'band-etiquette-clean-operating',
    'baluns-coax-weatherproofing',
    'winlink-aprs-offgrid-data',
    'eme-moonbounce-meteor-scatter',
    'sdr-panadapters-split-watch',
    'masts-guywires-tower-safety',
    'hamfests-swap-meets-finds',
    'solar-cycle-25-26-outlook',
    'beverage-k9ay-rx-loops',
    'magnetic-loops-vacuum-caps',
    'efhw-49-1-transformers',
    'linear-amplifiers-ldmos-tubes',
    'sdr-direct-sampling-adc',
    'js8call-keyboard-chat',
    'ares-races-skywarn-nets',
    'bota-iota-wwff-awards',
    'lifepo4-solar-field-power',
    'cw-bugs-sideswipers-cooties',
    'skcc-straight-key-night',
    'remote-hf-shack-control',
    'am-plate-modulated-class-e',
    'nvis-regional-ragchews',
    'long-path-skew-path-dx',
    'rf-safety-exposure-checks',
    'transverters-microwave-vhf',
    'fox-hunting-ardf-df',
    'youth-yota-school-stations',
  ]) {
    assert.ok(ids.has(expectedId), `Expected 40m topic ${expectedId}`);
  }

  for (const topic of HAM_40M_TOPICS) {
    const turns = topic.buildTurns(DEFAULT_PROPAGATION);
    assert.ok(turns.length >= 4, `Expected multi-turn dialogue for ${topic.id}`);
    assert.ok(
      turns.some((t) => t.speaker === 'Mark'),
      `Topic ${topic.id} must include male speaker Mark`
    );
    assert.ok(
      turns.some((t) => t.speaker === 'Elena'),
      `Topic ${topic.id} must include female speaker Elena`
    );
  }

  assert.equal(normalizeHam40mTopicIndex(0), 0);
  assert.equal(normalizeHam40mTopicIndex(HAM_40M_TOPICS.length), 0);
  assert.equal(normalizeHam40mTopicIndex(-1), HAM_40M_TOPICS.length - 1);
  assert.equal(normalizeHam40mTopicIndex('invalid'), 0);

  const meta = getHam40mQsoMetadata();
  assert.equal(meta.band, '40m');
  assert.equal(meta.frequencyHz, 7_185_000);
  assert.equal(meta.totalTopics, HAM_40M_TOPICS.length);
  assert.equal(meta.topics.length, HAM_40M_TOPICS.length);
  assert.equal(meta.speakers.length, 2);

  // Propagation topic version reflects live SFI/K-index updates
  const v1 = computeHam40mTopicVersion(1, { ...DEFAULT_PROPAGATION, sfi: 120, kIndex: 2 });
  const v2 = computeHam40mTopicVersion(1, { ...DEFAULT_PROPAGATION, sfi: 195, kIndex: 1 });
  assert.notEqual(v1, v2);
});

test('40m QSO audibility and signal strength scale with live VOACAP propagation and active antenna', () => {
  const london = { lat: 51.5, lon: -0.1, grid: 'IO91' };
  const bearing = calculateBearingDeg(london, HAM_QSO_40M_BEACON.qth);
  const open40 = { ...DEFAULT_PROPAGATION, sfi: 145, kIndex: 1, utcHour: 22 };
  const quietNight40 = {
    ...DEFAULT_PROPAGATION,
    sfi: 82,
    kIndex: 1,
    aIndex: 4,
    auroraActive: false,
    greylineBoost: true,
    utcHour: 2,
  };
  const auroraStorm = {
    ...DEFAULT_PROPAGATION,
    sfi: 135,
    kIndex: 7,
    aIndex: 110,
    auroraActive: true,
    greylineBoost: false,
    utcHour: 1,
  };
  const severeBlackout = {
    ...DEFAULT_PROPAGATION,
    sfi: 70,
    kIndex: 8,
    aIndex: 140,
    auroraActive: true,
    greylineBoost: false,
    utcHour: 13,
  };

  const eval40 = (
    rxAntennaId: Parameters<typeof evaluateArrlNewsSignal>[0]['rxAntennaId'],
    headingDeg = bearing,
    atuMatchFactor = 0,
    conditions = open40,
    rxQth = london
  ) => {
    const swr = computeSwr(rxAntennaId, '40m', atuMatchFactor, HAM_QSO_40M_BEACON.frequencyHz);
    const isResonant = getAntennaSpec(rxAntennaId).resonantBands.includes('40m');
    const ev = evaluateArrlNewsSignal({
      station: HAM_QSO_40M_BEACON,
      rxQth,
      rxBand: '40m',
      rxFrequencyHz: HAM_QSO_40M_BEACON.frequencyHz,
      rxMode: 'LSB',
      rxFilterWidthKhz: 2.4,
      rxAntennaId,
      rxRotorHeadingDeg: headingDeg,
      rxRfGainPct: 50,
      rxSwr: swr,
      atuMatchFactor,
      conditions,
    });
    const gain = computeArrlNewsRxGain({ evalResult: ev, swr, isResonant });
    return { ev, gain, swr };
  };

  // Resonant 40m antennas beat off-band antennas
  const beam40 = eval40('dx40m');
  const quad40 = eval40('quad5');
  const dipole40 = eval40('dipole');
  const offBand10m = eval40('dx10m');
  assert.equal(canHearArrlNewsByPropagation(beam40.ev), true);
  assert.ok(beam40.ev.rxPowerDbm > dipole40.ev.rxPowerDbm + 4);
  assert.ok(quad40.ev.rxPowerDbm > offBand10m.ev.rxPowerDbm + 14);
  assert.ok(beam40.gain > dipole40.gain && dipole40.gain > offBand10m.gain * 3);

  // 40m regional QSO remains open & audible during Quiet Low-Band Night (02:00 UTC)
  const nightOpen = eval40('dipole', bearing, 0, quietNight40, london);
  assert.equal(nightOpen.ev.propagationOpen, true);
  assert.equal(canHearArrlNewsByPropagation(nightOpen.ev), true);
  assert.ok(nightOpen.gain > 0);

  // Rotating 40m directional beam away from IM58 attenuates signal & voice volume
  const aimed40 = eval40('dx40m', bearing);
  const rear40 = eval40('dx40m', (bearing + 180) % 360);
  assert.ok(aimed40.ev.rxPowerDbm > rear40.ev.rxPowerDbm + 14);
  assert.ok(aimed40.gain > rear40.gain * 2.5);

  // ATU matching improves mismatched off-band reception
  const offUntuned = eval40('dx10m', bearing, 0);
  const offTuned = eval40('dx10m', bearing, 1);
  assert.ok(offTuned.ev.rxPowerDbm > offUntuned.ev.rxPowerDbm + 2);
  assert.ok(offTuned.gain > offUntuned.gain * 1.5);

  // Aurora Storm (K=7) & polar blackout close the 40m QSO completely
  const stormLondon = eval40('dipole', bearing, 0, auroraStorm, london);
  assert.equal(stormLondon.ev.propagationOpen, false);
  assert.equal(canHearArrlNewsByPropagation(stormLondon.ev), false);
  assert.equal(stormLondon.gain, 0);

  const polarQth = { lat: 68.5, lon: 18.0, grid: 'JP98' };
  const closed = eval40('dx40m', calculateBearingDeg(polarQth, HAM_QSO_40M_BEACON.qth), 0, severeBlackout, polarQth);
  assert.equal(closed.ev.propagationOpen, false);
  assert.equal(canHearArrlNewsByPropagation(closed.ev), false);
  assert.equal(closed.gain, 0);
});
