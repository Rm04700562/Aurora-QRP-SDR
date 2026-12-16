import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ARRL_NEWS_BEACON,
  ARRL_NEWS_BEACON_80M,
  ARRL_NEWS_BEACONS,
  canHearArrlNewsByPropagation,
  computeArrlNewsRxGain,
  evaluateArrlNewsSignal,
  findTunedArrlNewsBeacon,
  getArrlNewsBeaconForBand,
} from '../radio/beacons';
import {
  calculateBearingDeg,
  computeSwr,
  DEFAULT_PROPAGATION,
  getAntennaSpec,
} from '../radio/physics';
import type { SignalEvaluation } from '../types/radio';
import {
  ARRL_HEADLINE_RESYNTH_MIN_INTERVAL_MS,
  ARRL_NEWS_REFRESH_INTERVAL_MS,
  ARRL_TTS_SYNTH_TTL_MS,
  buildArrlNewsScript,
  computeArrlNewsEditionVersion,
  computeHeadlinesFingerprint,
  getArrlNewsChannelSpec,
  getNextArrlNewsUpdateMs,
  generateOfflineW1awAudio,
  getArrlNewsVoiceBulletin,
  isArrlNewsEntryStale,
  parseArrlRssXml,
  resolveArrlNewsBand,
  shouldResynthesizeArrlAudio,
} from './arrlNewsService';

test('ARRL News beacons are configured on both 20m (14.290 USB) and 80m (3.990 LSB)', () => {
  assert.equal(ARRL_NEWS_BEACONS.length, 2);
  assert.equal(ARRL_NEWS_BEACON.band, '20m');
  assert.equal(ARRL_NEWS_BEACON.frequencyHz, 14_290_000);
  assert.equal(ARRL_NEWS_BEACON.mode, 'USB');

  assert.equal(ARRL_NEWS_BEACON_80M.band, '80m');
  assert.equal(ARRL_NEWS_BEACON_80M.frequencyHz, 3_990_000);
  assert.equal(ARRL_NEWS_BEACON_80M.mode, 'LSB');

  assert.equal(getArrlNewsBeaconForBand('20m')?.frequencyHz, 14_290_000);
  assert.equal(getArrlNewsBeaconForBand('80m')?.frequencyHz, 3_990_000);
  assert.equal(getArrlNewsBeaconForBand('40m'), null);
});

test('resolveArrlNewsBand accepts 20m and 80m and rejects unsupported bands', () => {
  assert.equal(resolveArrlNewsBand('20m'), '20m');
  assert.equal(resolveArrlNewsBand('80m'), '80m');
  assert.equal(resolveArrlNewsBand('40m'), null);
  assert.equal(resolveArrlNewsBand('invalid'), null);
});

test('parseArrlRssXml extracts clean titles and summaries from RSS XML', () => {
  const sampleXml = `
    <rss version="2.0"><channel>
      <item>
        <title><![CDATA[ARRL Field Day &amp; Youth Licensing Milestone]]></title>
        <description><![CDATA[<p>Amateur radio clubs across North America logged record operating participation during this year's event. Extra details omitted.</p>]]></description>
      </item>
      <item>
        <title>Solar Cycle 25 Boosts HF Openings</title>
        <description>High solar flux supports strong 20m and 80m propagation.</description>
      </item>
    </channel></rss>
  `;
  const parsed = parseArrlRssXml(sampleXml, 3);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].title, 'ARRL Field Day & Youth Licensing Milestone');
  assert.equal(
    parsed[0].summary,
    "Amateur radio clubs across North America logged record operating participation during this year's event."
  );
  assert.equal(parsed[1].title, 'Solar Cycle 25 Boosts HF Openings');
});

test('buildArrlNewsScript produces band-specific scripts for 20m and 80m', () => {
  const spec20 = getArrlNewsChannelSpec('20m');
  const spec80 = getArrlNewsChannelSpec('80m');
  assert.equal(spec20.frequencyLabel, '14.290 MHz');
  assert.equal(spec80.frequencyLabel, '3.990 MHz');

  const res20 = buildArrlNewsScript(
    '20m',
    [{ title: 'ARRL Releases New Handbook', summary: 'Updated HF antenna chapter included.' }],
    DEFAULT_PROPAGATION,
    Date.UTC(2026, 11, 14, 18, 30)
  );
  assert.equal(res20.source, 'ARRL RSS');
  assert.ok(res20.script.includes('14.290'));
  assert.ok(res20.script.includes('upper sideband'));
  assert.ok(res20.script.includes('ARRL Releases New Handbook'));

  const res80 = buildArrlNewsScript('80m', [], DEFAULT_PROPAGATION, Date.UTC(2026, 11, 14, 18, 30));
  assert.equal(res80.source, 'W1AW Bulletin');
  assert.ok(res80.script.includes('3.990'));
  assert.ok(res80.script.includes('lower sideband'));
});

test('ARRL News edition rollover aligns to 30-minute UTC boundaries and versions change on new headlines or time slots', () => {
  const t1 = Date.UTC(2026, 11, 14, 18, 12, 0);
  const next1 = getNextArrlNewsUpdateMs(t1);
  assert.equal(next1, Date.UTC(2026, 11, 14, 18, 30, 0));

  const t2 = Date.UTC(2026, 11, 14, 18, 30, 0);
  const next2 = getNextArrlNewsUpdateMs(t2);
  assert.equal(next2, Date.UTC(2026, 11, 14, 19, 0, 0));
  assert.equal(next2 - next1, ARRL_NEWS_REFRESH_INTERVAL_MS);

  const headlinesA = [{ title: 'ARRL Story A', summary: 'Summary A.' }];
  const headlinesB = [{ title: 'ARRL Story B', summary: 'Summary B.' }];

  const v1 = computeArrlNewsEditionVersion(headlinesA, DEFAULT_PROPAGATION, t1);
  const v2SameSlotNewHeadline = computeArrlNewsEditionVersion(headlinesB, DEFAULT_PROPAGATION, t1);
  const v3NextSlot = computeArrlNewsEditionVersion(headlinesA, DEFAULT_PROPAGATION, t2);

  assert.notEqual(v1, v2SameSlotNewHeadline);
  assert.notEqual(v1, v3NextSlot);

  assert.equal(isArrlNewsEntryStale({ expiresAtMs: next1, version: v1 }, v1, t1), false);
  assert.equal(isArrlNewsEntryStale({ expiresAtMs: next1, version: v1 }, v2SameSlotNewHeadline, t1), true);
  assert.equal(isArrlNewsEntryStale({ expiresAtMs: next1, version: v1 }, v1, next1), true);
});

test('parseArrlRssXml strips double-escaped HTML tags and detects in-place pubDate updates', () => {
  const realStyleXml = `
    <rss version="2.0"><channel>
      <item>
        <title>FCC Amateur Radio License Processing Delays</title>
        <guid isPermaLink="true">http://www.arrl.org/news/view/fcc-delays</guid>
        <pubDate>Mon, 14 Dec 2026 13:15:00 -0600</pubDate>
        <description>&lt;p&gt;&lt;em&gt;&lt;strong&gt;Updated Monday, December 14, 2026&lt;/strong&gt;&lt;/em&gt;&lt;/p&gt;&lt;p&gt;The FCC resumed accepting application filings through EBF.&lt;/p&gt;</description>
      </item>
    </channel></rss>
  `;
  const parsed = parseArrlRssXml(realStyleXml, 3);
  assert.equal(parsed.length, 1);
  assert.ok(!parsed[0].summary.includes('<p>'), 'Double-escaped HTML tags must be removed');
  assert.ok(!parsed[0].summary.includes('&lt;'), 'HTML entities must be decoded cleanly');
  assert.ok(parsed[0].summary.includes('The FCC resumed accepting application filings'));
  assert.equal(parsed[0].pubDate, 'Mon, 14 Dec 2026 13:15:00 -0600');

  const fp1 = computeHeadlinesFingerprint(parsed);
  const updatedStory = [{ ...parsed[0], pubDate: 'Tue, 15 Dec 2026 09:00:00 -0600' }];
  const fp2 = computeHeadlinesFingerprint(updatedStory);
  assert.notEqual(fp1, fp2, 'In-place pubDate updates must trigger a fresh bulletin fingerprint');
});

test('findTunedArrlNewsBeacon matches 20m and 80m frequencies cleanly', () => {
  assert.equal(findTunedArrlNewsBeacon('20m', 14_290_000)?.band, '20m');
  assert.equal(findTunedArrlNewsBeacon('20m', 14_290_800)?.band, '20m');
  assert.equal(findTunedArrlNewsBeacon('20m', 14_250_000), null);

  assert.equal(findTunedArrlNewsBeacon('80m', 3_990_000)?.band, '80m');
  assert.equal(findTunedArrlNewsBeacon('80m', 3_989_400)?.band, '80m');
  assert.equal(findTunedArrlNewsBeacon('80m', 3_650_000), null);
});

test('ARRL News bulletins can only be heard when VOACAP propagation is open and SNR is readable', () => {
  const baseEval: SignalEvaluation = {
    stationId: ARRL_NEWS_BEACON.id,
    distanceKm: 5500,
    bearingToTxDeg: 288,
    rxAntennaGainDb: 8,
    txAntennaGainDb: 8,
    pathLossDb: 132,
    rxPowerDbm: -88,
    noiseFloorDbm: -110,
    snrDb: 22,
    sMeterText: 'S6',
    sMeterNormalized: 0.45,
    auroraFlutter: 0,
    inPassband: true,
    freqOffsetHz: 0,
    propagationOpen: true,
    propagationReason: 'F2 skywave open',
    reliabilityPct: 88,
    mufMhz: 19.5,
    fotMhz: 16.6,
    lufMhz: 7.2,
  };

  // Closed propagation -> completely inaudible (gain === 0)
  const closedEval: SignalEvaluation = { ...baseEval, propagationOpen: false, inPassband: false };
  assert.equal(canHearArrlNewsByPropagation(closedEval), false);
  assert.equal(computeArrlNewsRxGain({ evalResult: closedEval, swr: 1.2, isResonant: true }), 0);

  // Open circuit but buried below voice floor (SNR -12 dB) -> inaudible
  const buriedEval: SignalEvaluation = { ...baseEval, snrDb: -12, reliabilityPct: 12 };
  assert.equal(canHearArrlNewsByPropagation(buriedEval), false);
  assert.equal(computeArrlNewsRxGain({ evalResult: buriedEval, swr: 1.2, isResonant: true }), 0);

  // Open circuit with marginal vs strong propagation -> audible and scales with propagation strength
  const weakEval: SignalEvaluation = { ...baseEval, snrDb: -3, reliabilityPct: 32 };
  assert.equal(canHearArrlNewsByPropagation(weakEval), true);
  assert.equal(canHearArrlNewsByPropagation(baseEval), true);
  const weakGain = computeArrlNewsRxGain({ evalResult: weakEval, swr: 1.2, isResonant: true });
  const strongGain = computeArrlNewsRxGain({ evalResult: baseEval, swr: 1.2, isResonant: true });
  assert.ok(weakGain > 0 && strongGain > weakGain, `Expected strongGain (${strongGain}) > weakGain (${weakGain}) > 0`);
});

test('ARRL bulletin strength scales with both propagation quality and the active antenna, rotor aim, and ATU match', () => {
  const london = { lat: 51.5, lon: -0.1, grid: 'IO91' };
  const bearing = calculateBearingDeg(london, ARRL_NEWS_BEACON.qth);
  const strongProp20 = { ...DEFAULT_PROPAGATION, sfi: 185, kIndex: 1, utcHour: 16 };
  const moderateProp20 = { ...DEFAULT_PROPAGATION, sfi: 148, kIndex: 2, utcHour: 16 };
  const nightProp80 = { ...DEFAULT_PROPAGATION, sfi: 120, kIndex: 1, utcHour: 3 };

  const eval20 = (
    rxAntennaId: Parameters<typeof evaluateArrlNewsSignal>[0]['rxAntennaId'],
    headingDeg = bearing,
    atuMatchFactor = 0,
    conditions = strongProp20
  ) => {
    const swr = computeSwr(rxAntennaId, '20m', atuMatchFactor, ARRL_NEWS_BEACON.frequencyHz);
    const isResonant = getAntennaSpec(rxAntennaId).resonantBands.includes('20m');
    const ev = evaluateArrlNewsSignal({
      station: ARRL_NEWS_BEACON,
      rxQth: london,
      rxBand: '20m',
      rxFrequencyHz: ARRL_NEWS_BEACON.frequencyHz,
      rxMode: 'USB',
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

  // 1. Active antenna hierarchy on 20m: DX Beam > Dipole > MagLoop > Off-band 80m array
  const beam20 = eval20('dx20m');
  const dipole20 = eval20('dipole');
  const magloop20 = eval20('magloop');
  const wrongBand20 = eval20('dx80m');
  assert.ok(beam20.ev.rxPowerDbm > dipole20.ev.rxPowerDbm + 10);
  assert.ok(dipole20.ev.rxPowerDbm > magloop20.ev.rxPowerDbm);
  assert.ok(magloop20.ev.rxPowerDbm > wrongBand20.ev.rxPowerDbm + 10);
  assert.ok(beam20.gain > dipole20.gain && dipole20.gain > magloop20.gain && magloop20.gain > wrongBand20.gain);

  // 2. Rotor directivity: aimed beam beats 90 deg side and 180 deg rear F/B null
  const yagiAimed = eval20('yagi5', bearing);
  const yagiSide = eval20('yagi5', (bearing + 90) % 360);
  const yagiBack = eval20('yagi5', (bearing + 180) % 360);
  assert.ok(yagiAimed.ev.rxPowerDbm > yagiSide.ev.rxPowerDbm + 8);
  assert.ok(yagiSide.ev.rxPowerDbm > yagiBack.ev.rxPowerDbm + 8);
  assert.ok(yagiAimed.gain > yagiSide.gain && yagiSide.gain > yagiBack.gain);

  // 3. ATU SWR tuning recovers received signal strength and voice gain on mismatched antennas
  const offBandUntuned = eval20('dx10m', bearing, 0);
  const offBandTuned = eval20('dx10m', bearing, 1);
  assert.ok(offBandTuned.swr < offBandUntuned.swr);
  assert.ok(offBandTuned.ev.rxPowerDbm > offBandUntuned.ev.rxPowerDbm + 2);
  assert.ok(offBandTuned.gain > offBandUntuned.gain * 1.8);

  // 4. Stronger propagation produces stronger S-meter & audio than weaker propagation on the same antenna
  const yagiStrongProp = eval20('yagi5', bearing, 0, strongProp20);
  const yagiModerateProp = eval20('yagi5', bearing, 0, moderateProp20);
  assert.ok(yagiStrongProp.ev.rxPowerDbm > yagiModerateProp.ev.rxPowerDbm + 6);
  assert.ok(yagiStrongProp.gain > yagiModerateProp.gain * 1.4);

  // 5. 80m band favors resonant 80m antennas over off-band high-band beams
  const eval80 = (rxAntennaId: Parameters<typeof evaluateArrlNewsSignal>[0]['rxAntennaId']) => {
    const swr = computeSwr(rxAntennaId, '80m', 0, ARRL_NEWS_BEACON_80M.frequencyHz);
    const isResonant = getAntennaSpec(rxAntennaId).resonantBands.includes('80m');
    const ev = evaluateArrlNewsSignal({
      station: ARRL_NEWS_BEACON_80M,
      rxQth: london,
      rxBand: '80m',
      rxFrequencyHz: ARRL_NEWS_BEACON_80M.frequencyHz,
      rxMode: 'LSB',
      rxFilterWidthKhz: 2.4,
      rxAntennaId,
      rxRotorHeadingDeg: bearing,
      rxRfGainPct: 50,
      rxSwr: swr,
      conditions: nightProp80,
    });
    return { ev, gain: computeArrlNewsRxGain({ evalResult: ev, swr, isResonant }) };
  };
  const dx80 = eval80('dx80m');
  const dipole80 = eval80('dipole');
  const yagiOn80 = eval80('yagi5');
  assert.ok(dx80.ev.rxPowerDbm > dipole80.ev.rxPowerDbm + 5);
  assert.ok(dipole80.ev.rxPowerDbm > yagiOn80.ev.rxPowerDbm + 3);
  assert.ok(dx80.gain > dipole80.gain && dipole80.gain > yagiOn80.gain * 4);
});

test('20m and 80m ARRL News AI frequencies obey real HF day/night D-layer, MUF, and Aurora Storm propagation', () => {
  const london = { lat: 51.5, lon: -0.1, grid: 'IO91' };
  const bearing = calculateBearingDeg(london, ARRL_NEWS_BEACON.qth);
  const solarMaxDay = {
    ...DEFAULT_PROPAGATION,
    sfi: 220,
    kIndex: 1,
    aIndex: 4,
    auroraActive: false,
    greylineBoost: true,
    utcHour: 14,
  };
  const quietNight = {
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

  const evalBeacon = (
    station: typeof ARRL_NEWS_BEACON,
    rxAntennaId: Parameters<typeof evaluateArrlNewsSignal>[0]['rxAntennaId'],
    conditions: typeof solarMaxDay
  ) => {
    const swr = computeSwr(rxAntennaId, station.band, 0, station.frequencyHz);
    const isResonant = getAntennaSpec(rxAntennaId).resonantBands.includes(station.band);
    const ev = evaluateArrlNewsSignal({
      station,
      rxQth: london,
      rxBand: station.band,
      rxFrequencyHz: station.frequencyHz,
      rxMode: station.mode,
      rxFilterWidthKhz: 2.4,
      rxAntennaId,
      rxRotorHeadingDeg: bearing,
      rxRfGainPct: 55,
      rxSwr: swr,
      conditions,
    });
    return { ev, gain: computeArrlNewsRxGain({ evalResult: ev, swr, isResonant }) };
  };

  // Midday sunlit trans-Atlantic path: 20m is open & strong, 80m is closed by daytime D-layer absorption
  const day20 = evalBeacon(ARRL_NEWS_BEACON, 'yagi5', solarMaxDay);
  const day80 = evalBeacon(ARRL_NEWS_BEACON_80M, 'dipole', solarMaxDay);
  assert.equal(day20.ev.propagationOpen, true);
  assert.equal(canHearArrlNewsByPropagation(day20.ev), true);
  assert.ok(day20.gain > 0.3);
  assert.equal(day80.ev.propagationOpen, false);
  assert.equal(canHearArrlNewsByPropagation(day80.ev), false);
  assert.equal(day80.gain, 0);

  // Nighttime trans-Atlantic path: 20m closes above nighttime MUF, 80m opens strongly
  const night20 = evalBeacon(ARRL_NEWS_BEACON, 'yagi5', quietNight);
  const night80 = evalBeacon(ARRL_NEWS_BEACON_80M, 'dipole', quietNight);
  assert.equal(night20.ev.propagationOpen, false);
  assert.equal(canHearArrlNewsByPropagation(night20.ev), false);
  assert.equal(night20.gain, 0);
  assert.equal(night80.ev.propagationOpen, true);
  assert.equal(canHearArrlNewsByPropagation(night80.ev), true);
  assert.ok(night80.gain > 0.1);

  // Severe Aurora Storm (K=7): both trans-Atlantic AI news frequencies are blacked out
  const storm20 = evalBeacon(ARRL_NEWS_BEACON, 'yagi5', auroraStorm);
  const storm80 = evalBeacon(ARRL_NEWS_BEACON_80M, 'dipole', auroraStorm);
  assert.equal(storm20.ev.propagationOpen, false);
  assert.equal(storm20.gain, 0);
  assert.equal(storm80.ev.propagationOpen, false);
  assert.equal(storm80.gain, 0);
});

test('parseArrlRssXml deduplicates repeated story titles while preserving distinct news items', () => {
  const xmlWithDup = `
    <rss version="2.0"><channel>
      <item><title>FCC License Delay</title><description>EBF filings update.</description></item>
      <item><title>The ARRL Solar Update</title><description>Latest solar flux index update.</description></item>
      <item><title>The ARRL Solar Update</title><description>Previous week solar flux index update.</description></item>
      <item><title>ARRL Field Day Rules Posted</title><description>Minor category clarification for clubs.</description></item>
    </channel></rss>
  `;
  const parsed = parseArrlRssXml(xmlWithDup, 3);
  assert.deepEqual(
    parsed.map((item) => item.title),
    ['FCC License Delay', 'The ARRL Solar Update', 'ARRL Field Day Rules Posted']
  );
});

test('shouldResynthesizeArrlAudio avoids re-synthesizing unchanged headlines within 6h TTL and refreshes on real news changes', () => {
  const t0 = Date.UTC(2026, 11, 15, 16, 0, 0);
  const cached = { headlinesFingerprint: 'fp-old', synthesizedAtMs: t0 };

  assert.equal(shouldResynthesizeArrlAudio(undefined, 'fp-old', t0), true);
  assert.equal(shouldResynthesizeArrlAudio(cached, 'fp-old', t0 + 45 * 60_000), false);
  assert.equal(
    shouldResynthesizeArrlAudio(cached, 'fp-new', t0 + ARRL_HEADLINE_RESYNTH_MIN_INTERVAL_MS - 1000),
    false
  );
  assert.equal(
    shouldResynthesizeArrlAudio(cached, 'fp-new', t0 + ARRL_HEADLINE_RESYNTH_MIN_INTERVAL_MS + 1000),
    true
  );
  assert.equal(shouldResynthesizeArrlAudio(cached, 'fp-old', t0 + ARRL_TTS_SYNTH_TTL_MS), true);
});

test('generateOfflineW1awAudio produces valid RIFF WAVE audio buffer with Morse QST preamble', () => {
  const script = 'QST QST QST. Calling all radio amateurs. This is W1AW on 20 meters.';
  const res = generateOfflineW1awAudio(script);
  assert.equal(res.mimeType, 'audio/wav');
  assert.ok(typeof res.base64Audio === 'string' && res.base64Audio.length > 1000);

  const raw = Buffer.from(res.base64Audio, 'base64');
  assert.equal(raw.slice(0, 4).toString('ascii'), 'RIFF');
  assert.equal(raw.slice(8, 12).toString('ascii'), 'WAVE');
  assert.equal(raw.slice(12, 16).toString('ascii'), 'fmt ');
});

test('getArrlNewsVoiceBulletin on 20m resolves a complete audio payload without throwing errors', async () => {
  const payload = await getArrlNewsVoiceBulletin('20m', DEFAULT_PROPAGATION);
  assert.equal(payload.band, '20m');
  assert.equal(payload.frequencyHz, 14_290_000);
  assert.equal(payload.mode, 'USB');
  assert.ok(payload.audioBase64.length > 500);
  assert.ok(payload.audioMimeType === 'audio/mpeg' || payload.audioMimeType === 'audio/wav');
  assert.ok(Array.isArray(payload.headlines));
  assert.ok(payload.script.includes('W1AW'));
});



