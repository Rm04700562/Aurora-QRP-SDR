import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { DEFAULT_PROPAGATION } from '../radio/physics';
import {
  deriveRstFromSnr,
  ensureWavMatchesOperatorGender,
  FEMALE_GEMINI_VOICES,
  generateRoamingAiQsoReply,
  getCurrentRoamingAiState,
  MALE_GEMINI_VOICES,
  measureWavMedianF0Hz as serverMeasureF0,
  resetRoamingAiSession,
  ROAMING_AI_OPERATORS,
  ROAMING_AI_STATION_ID,
  roamToNextBand,
  selectBestOpenBandForRoam,
  shapeBackupVoiceGenderWithFfmpeg,
  summonRoamingAiToFrequency,
} from './roamingAiQsoService';

test('roaming AI roster enforces strict male-name/male-voice and female-name/female-voice matching', () => {
  const maleNames = new Set(['Carlos', 'Oliver', 'Liam', 'Kenji', 'Pieter']);
  const femaleNames = new Set(['Sarah', 'Hannah', 'Sofia']);

  let maleCount = 0;
  let femaleCount = 0;
  for (const op of ROAMING_AI_OPERATORS) {
    if (op.gender === 'male') {
      maleCount += 1;
      assert.ok(maleNames.has(op.operatorName), `Expected male name for ${op.operatorName}`);
      assert.ok(
        (MALE_GEMINI_VOICES as readonly string[]).includes(op.voiceName),
        `Male operator ${op.operatorName} must use a male Gemini voice (got ${op.voiceName})`
      );
      assert.ok(
        !(FEMALE_GEMINI_VOICES as readonly string[]).includes(op.voiceName),
        `Male operator ${op.operatorName} must never use a female voice (${op.voiceName})`
      );
      assert.ok(
        op.backupPitchRatio <= 0.65,
        `Male operator ${op.operatorName} must pitch-shift backup TTS into adult male register <= 0.65 (got ${op.backupPitchRatio})`
      );
    } else {
      femaleCount += 1;
      assert.ok(femaleNames.has(op.operatorName), `Expected female name for ${op.operatorName}`);
      assert.ok(
        (FEMALE_GEMINI_VOICES as readonly string[]).includes(op.voiceName),
        `Female operator ${op.operatorName} must use a female Gemini voice (got ${op.voiceName})`
      );
      assert.ok(
        !(MALE_GEMINI_VOICES as readonly string[]).includes(op.voiceName),
        `Female operator ${op.operatorName} must never use a male voice (${op.voiceName})`
      );
      assert.ok(
        op.backupPitchRatio >= 1.0,
        `Female operator ${op.operatorName} must keep natural female register >= 1.0 (got ${op.backupPitchRatio})`
      );
    }
  }
  assert.ok(maleCount >= 5);
  assert.ok(femaleCount >= 3);
});

function measureWavMedianF0Hz(wavBuf: Buffer): number {
  const sampleRate = wavBuf.readUInt32LE(24);
  const pcm = wavBuf.subarray(44);
  const numSamples = Math.floor(pcm.length / 2);
  const samples = new Float32Array(numSamples);
  for (let i = 0; i < numSamples; i++) {
    samples[i] = pcm.readInt16LE(i * 2) / 32768;
  }

  const winSize = Math.floor(sampleRate * 0.04); // 40ms window
  const hop = Math.floor(sampleRate * 0.02);
  const minLag = Math.floor(sampleRate / 320); // 320 Hz max
  const maxLag = Math.floor(sampleRate / 70); // 70 Hz min
  const f0s: number[] = [];

  for (let start = 0; start + winSize < numSamples; start += hop) {
    let energy = 0;
    for (let i = 0; i < winSize; i++) {
      const s = samples[start + i];
      energy += s * s;
    }
    if (Math.sqrt(energy / winSize) < 0.02) continue;

    let bestLag = 0;
    let bestCorr = -Infinity;
    for (let lag = minLag; lag <= maxLag; lag++) {
      let corr = 0;
      for (let i = 0; i < winSize - lag; i++) {
        corr += samples[start + i] * samples[start + i + lag];
      }
      if (corr > bestCorr) {
        bestCorr = corr;
        bestLag = lag;
      }
    }
    if (bestLag > 0) {
      f0s.push(sampleRate / bestLag);
    }
  }

  f0s.sort((a, b) => a - b);
  return f0s.length > 0 ? f0s[Math.floor(f0s.length / 2)] : 0;
}

test('roaming AI voice shaping yields valid RIFF WAV headers and distinct male (<135 Hz) vs female (>190 Hz) pitch for every operator', async () => {
  // Synthesize a deterministic 1.2s voiced 205 Hz female-like harmonic speech test MP3
  const sampleRate = 16000;
  const totalSamples = Math.floor(sampleRate * 1.2);
  const rawPcm = Buffer.alloc(totalSamples * 2);
  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const f0 = 205;
    const sig =
      (0.5 * Math.sin(2 * Math.PI * f0 * t) +
        0.3 * Math.sin(2 * Math.PI * f0 * 2 * t) +
        0.15 * Math.sin(2 * Math.PI * f0 * 3 * t) +
        0.05 * Math.sin(2 * Math.PI * f0 * 4 * t)) *
      0.7;
    rawPcm.writeInt16LE(Math.round(sig * 32767), i * 2);
  }
  const encoded = spawnSync(
    'ffmpeg',
    ['-hide_banner', '-loglevel', 'error', '-f', 's16le', '-ar', String(sampleRate), '-ac', '1', '-i', 'pipe:0', '-f', 'mp3', 'pipe:1'],
    { input: rawPcm, maxBuffer: 4 * 1024 * 1024 }
  );
  assert.equal(encoded.status, 0, 'ffmpeg should encode test MP3 cleanly');
  const testMp3 = encoded.stdout;
  assert.ok(testMp3.length > 500);

  for (const op of ROAMING_AI_OPERATORS) {
    const { buffer: wavBuf, mimeType } = await shapeBackupVoiceGenderWithFfmpeg(
      testMp3,
      op.gender,
      op.backupPitchRatio
    );
    assert.equal(mimeType, 'audio/wav', `Expected audio/wav for ${op.operatorName}`);
    assert.ok(wavBuf.length > 1000, `Expected non-empty WAV for ${op.operatorName}`);
    assert.equal(wavBuf.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.equal(wavBuf.subarray(8, 12).toString('ascii'), 'WAVE');
    assert.equal(wavBuf.readUInt32LE(4), wavBuf.length - 8, `Exact RIFF chunk size for ${op.operatorName}`);
    assert.equal(wavBuf.readUInt32LE(40), wavBuf.length - 44, `Exact data chunk size for ${op.operatorName}`);

    const medianF0 = measureWavMedianF0Hz(wavBuf);
    if (op.gender === 'male') {
      assert.ok(
        medianF0 >= 90 && medianF0 <= 135,
        `Male operator ${op.operatorName} must have adult male pitch 90-135 Hz (got ${medianF0.toFixed(1)} Hz)`
      );
    } else {
      assert.ok(
        medianF0 >= 190 && medianF0 <= 240,
        `Female operator ${op.operatorName} must have adult female pitch 190-240 Hz (got ${medianF0.toFixed(1)} Hz)`
      );
    }
  }
});

test('roaming AI roster has diverse international DX operators with individual unique callsigns and selects open DR2W bands', () => {
  assert.ok(ROAMING_AI_OPERATORS.length >= 8);
  const callsigns = new Set(ROAMING_AI_OPERATORS.map((o) => o.callsign));
  assert.equal(callsigns.size, ROAMING_AI_OPERATORS.length);
  const suffixes = new Set(ROAMING_AI_OPERATORS.map((o) => o.callsign.replace(/^[A-Z]{1,2}\d/, '')));
  assert.equal(suffixes.size, ROAMING_AI_OPERATORS.length, 'Every operator must have its own distinct callsign suffix');
  for (const op of ROAMING_AI_OPERATORS) {
    assert.ok(
      /^[A-Z]{1,2}\d[A-Z]{2,3}$/.test(op.callsign),
      `Expected valid amateur callsign format for ${op.operatorName} (got ${op.callsign})`
    );
    assert.ok(
      !op.callsign.endsWith('AIX'),
      `Expected individual personal callsign rather than generic AIX suffix (got ${op.callsign})`
    );
  }

  const highSolarDay = { ...DEFAULT_PROPAGATION, sfi: 185, kIndex: 1, utcHour: 14 };
  const pick1 = selectBestOpenBandForRoam(highSolarDay);
  assert.ok(['10m', '12m', '15m', '17m', '20m', '40m', '80m'].includes(pick1.band));

  const pick2 = selectBestOpenBandForRoam(highSolarDay, pick1.band);
  assert.notEqual(pick2.band, pick1.band);
});

test('roamToNextBand cycles operators and bands and produces a valid station & cluster spot', () => {
  const prop = { ...DEFAULT_PROPAGATION, sfi: 165, kIndex: 1, utcHour: 15 };
  const first = roamToNextBand(prop, { force: true });
  assert.equal(first.roamed, true);
  assert.equal(first.state.station.id, ROAMING_AI_STATION_ID);
  assert.equal(first.state.station.isBeacon, false);
  assert.ok(first.state.operatorGender === 'male' || first.state.operatorGender === 'female');
  assert.equal(first.spot.dxCall, first.state.station.callsign);
  assert.equal(first.spot.band, first.state.station.band);

  const second = roamToNextBand(prop, { force: true });
  assert.equal(second.roamed, true);
  assert.notEqual(second.state.station.band, first.state.station.band);
  assert.notEqual(second.state.operatorId, first.state.operatorId);
  const seenNames = new Set<string>([first.state.operatorName, second.state.operatorName]);
  for (let i = 0; i < ROAMING_AI_OPERATORS.length - 2; i++) {
    const next = roamToNextBand(prop, { force: true });
    assert.equal(next.roamed, true);
    seenNames.add(next.state.operatorName);
  }
  assert.equal(
    seenNames.size,
    ROAMING_AI_OPERATORS.length,
    'Round-robin roaming should visit every single male and female operator without skipping anyone'
  );
});

test('ensureWavMatchesOperatorGender corrects mismatched Gemini TTS pitch into strict male/female register', async () => {
  const makeTestWav = (f0: number): Buffer => {
    const sr = 16000;
    const total = Math.floor(sr * 1.0);
    const buf = Buffer.alloc(44 + total * 2);
    buf.write('RIFF', 0);
    buf.writeUInt32LE(36 + total * 2, 4);
    buf.write('WAVE', 8);
    buf.write('fmt ', 12);
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(sr, 24);
    buf.writeUInt32LE(sr * 2, 28);
    buf.writeUInt16LE(2, 32);
    buf.writeUInt16LE(16, 34);
    buf.write('data', 36);
    buf.writeUInt32LE(total * 2, 40);
    for (let i = 0; i < total; i++) {
      const t = i / sr;
      const sig =
        (0.55 * Math.sin(2 * Math.PI * f0 * t) +
          0.3 * Math.sin(2 * Math.PI * f0 * 2 * t) +
          0.15 * Math.sin(2 * Math.PI * f0 * 3 * t)) *
        0.65;
      buf.writeInt16LE(Math.round(sig * 32767), 44 + i * 2);
    }
    return buf;
  };

  // High-pitched 215 Hz voice given to a male operator -> auto-corrected below 135 Hz
  const fixedMale = await ensureWavMatchesOperatorGender(makeTestWav(215), 'male');
  const maleF0 = serverMeasureF0(fixedMale);
  assert.ok(maleF0 >= 90 && maleF0 <= 135, `Expected auto-corrected male F0 90-135 Hz (got ${maleF0.toFixed(1)} Hz)`);

  // Low-pitched 115 Hz voice given to a female operator -> auto-corrected above 185 Hz
  const fixedFemale = await ensureWavMatchesOperatorGender(makeTestWav(115), 'female');
  const femaleF0 = serverMeasureF0(fixedFemale);
  assert.ok(femaleF0 >= 185 && femaleF0 <= 245, `Expected auto-corrected female F0 185-245 Hz (got ${femaleF0.toFixed(1)} Hz)`);
});

test('summonRoamingAiToFrequency moves the roaming AI onto the user frequency and mode', () => {
  const prop = { ...DEFAULT_PROPAGATION, sfi: 150, kIndex: 2, utcHour: 19 };
  const summoned = summonRoamingAiToFrequency({
    band: '40m',
    frequencyHz: 7_142_000,
    mode: 'LSB',
    userCallsign: 'ZS1ROM',
    userQth: { lat: -33.92, lon: 18.42, grid: 'JF96' },
    propagation: prop,
  });

  assert.equal(summoned.state.station.band, '40m');
  assert.equal(summoned.state.station.frequencyHz, 7_142_000);
  assert.equal(summoned.state.station.mode, 'LSB');
  assert.equal(summoned.state.activePartnerCallsign, 'ZS1ROM');
  assert.equal(getCurrentRoamingAiState(prop).station.frequencyHz, 7_142_000);
});

test('deriveRstFromSnr returns authentic SSB and CW signal reports', () => {
  assert.equal(deriveRstFromSnr(26, 'USB'), '59');
  assert.equal(deriveRstFromSnr(26, 'CW'), '599');
  assert.equal(deriveRstFromSnr(8, 'LSB'), '56');
  assert.equal(deriveRstFromSnr(-1, 'USB'), '44');
});

test('full multi-turn QSO progresses from call-in through ragchew to 73 sign-off with audio and autoSummonToFreq', async () => {
  // Temporarily clear GEMINI_API_KEY so unit test runs fast and deterministically without external API quota use
  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = '';
  try {
    const prop = { ...DEFAULT_PROPAGATION, sfi: 160, kIndex: 1, utcHour: 16 };
    summonRoamingAiToFrequency({
      band: '20m',
      frequencyHz: 14_235_000,
      mode: 'USB',
      userCallsign: 'M0TEST',
      userQth: { lat: 51.5, lon: -0.1, grid: 'IO91' },
      propagation: prop,
    });

    // autoSummonToFreq lets the operator jump onto a caller's new band/frequency in a single fast call
    const turn1 = await generateRoamingAiQsoReply({
      userCallsign: 'M0TEST',
      userQth: { lat: 51.5, lon: -0.1, grid: 'IO91' },
      userMessage: 'CQ CQ calling DX, this is M0TEST, name here is Dave in London, over.',
      band: '15m',
      frequencyHz: 21_285_000,
      mode: 'USB',
      userPowerW: 100,
      userAntennaName: '5-El Yagi',
      snrDb: 25,
      propagation: prop,
      resetSession: true,
      autoSummonToFreq: true,
    });
    assert.equal(turn1.state.station.band, '15m');
    assert.equal(turn1.state.station.frequencyHz, 21_285_000);
    assert.equal(turn1.qsoStage, 'signal_report');
    assert.equal(turn1.rstGivenToUser, '59');
    assert.ok(turn1.replyText.includes('M0TEST'));
    assert.ok(turn1.replyText.includes('Dave'));
    assert.ok(turn1.audioBase64.length > 100);
    assert.equal(turn1.audioMimeType, 'audio/wav');
    const wavBuf = Buffer.from(turn1.audioBase64, 'base64');
    assert.equal(wavBuf.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.equal(wavBuf.readUInt32LE(4), wavBuf.length - 8);
    assert.equal(wavBuf.readUInt32LE(40), wavBuf.length - 44);
    assert.equal(turn1.history.length, 2);

    const turn2 = await generateRoamingAiQsoReply({
      userCallsign: 'M0TEST',
      userQth: { lat: 51.5, lon: -0.1, grid: 'IO91' },
      userMessage: 'You are 59 here in London IO91, running 100 watts into a Yagi.',
      band: '15m',
      frequencyHz: 21_285_000,
      mode: 'USB',
      userPowerW: 100,
      userAntennaName: '5-El Yagi',
      snrDb: 25,
      propagation: prop,
    });
    assert.equal(turn2.qsoStage, 'ragchew');
    assert.equal(turn2.readyToLog, true);
    assert.equal(turn2.history.length, 4);

    const turn3 = await generateRoamingAiQsoReply({
      userCallsign: 'M0TEST',
      userQth: { lat: 51.5, lon: -0.1, grid: 'IO91' },
      userMessage: 'Thanks for the great contact, 73 and good DX, M0TEST clear!',
      band: '15m',
      frequencyHz: 21_285_000,
      mode: 'USB',
      userPowerW: 100,
      userAntennaName: '5-El Yagi',
      snrDb: 25,
      propagation: prop,
    });
    assert.equal(turn3.qsoStage, 'complete');
    assert.equal(turn3.readyToLog, true);
    assert.ok(turn3.replyText.toLowerCase().includes('73'));

    const resetState = resetRoamingAiSession('M0TEST', prop);
    assert.equal(resetState.qsoStage, 'calling_cq');
    assert.equal(resetState.activePartnerCallsign, null);
  } finally {
    if (prevKey !== undefined) {
      process.env.GEMINI_API_KEY = prevKey;
    } else {
      delete process.env.GEMINI_API_KEY;
    }
  }
});

test('roaming AI strictly enforces user antenna heading and live HF propagation on summon and QSO turns', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = '';
  try {
    const londonQth = { lat: 51.5, lon: -0.1, grid: 'IO91' };
    // Daytime 20m: PY1SFR (~219°) and ZS6PVD (~155°) are open from London; North (~030°) has no open 20m operator
    const daytime20m = { ...DEFAULT_PROPAGATION, sfi: 150, kIndex: 2, utcHour: 15 };

    // 1) Summoning on 20m with Yagi pointed at 065° (>= 90° away from all open 20m DX paths: 155°, 219°, 317°) -> unreachable
    const offBeamSummon = summonRoamingAiToFrequency({
      band: '20m',
      frequencyHz: 14_235_000,
      mode: 'USB',
      userCallsign: 'G0BEAM',
      userQth: londonQth,
      userAntennaId: 'yagi5',
      userRotorHeadingDeg: 65,
      userPowerW: 100,
      propagation: daytime20m,
    });
    assert.equal(offBeamSummon.reachable, false, 'Yagi aimed away from all open DX paths must not summon an operator');
    assert.ok(offBeamSummon.noCopyReason?.includes('Rotate your antenna beam'));

    // 2) Rotating Yagi toward 219° (Rio de Janeiro) -> PY1SFR copies and comes on frequency
    const onBeamSummon = summonRoamingAiToFrequency({
      band: '20m',
      frequencyHz: 14_235_000,
      mode: 'USB',
      userCallsign: 'G0BEAM',
      userQth: londonQth,
      userAntennaId: 'yagi5',
      userRotorHeadingDeg: 219,
      userPowerW: 100,
      propagation: daytime20m,
    });
    assert.equal(onBeamSummon.reachable, true, 'Yagi aimed at 219° must reach open PY1SFR path');
    assert.equal(onBeamSummon.state.station.callsign, 'PY1SFR');

    // 3) Calling PY1SFR while turning Yagi 180° away (039°) -> noCopy: true and zero audio
    const offBeamReply = await generateRoamingAiQsoReply({
      userCallsign: 'G0BEAM',
      userQth: londonQth,
      userMessage: 'PY1SFR this is G0BEAM calling',
      band: '20m',
      frequencyHz: 14_235_000,
      mode: 'USB',
      userPowerW: 100,
      userAntennaId: 'yagi5',
      userRotorHeadingDeg: 39,
      propagation: daytime20m,
    });
    assert.equal(offBeamReply.noCopy, true, 'Turning beam 180° away must prevent QSO copy');
    assert.equal(offBeamReply.audioBase64, '');
    assert.equal(offBeamReply.replyText, '');

    // 4) Turning Yagi back onto 219° -> PY1SFR copies cleanly and replies with audio
    const onBeamReply = await generateRoamingAiQsoReply({
      userCallsign: 'G0BEAM',
      userQth: londonQth,
      userMessage: 'PY1SFR this is G0BEAM calling on beam',
      band: '20m',
      frequencyHz: 14_235_000,
      mode: 'USB',
      userPowerW: 100,
      userAntennaId: 'yagi5',
      userRotorHeadingDeg: 219,
      propagation: daytime20m,
    });
    assert.equal(onBeamReply.noCopy, undefined);
    assert.ok(onBeamReply.replyText.includes('PY1SFR'));
    assert.ok(onBeamReply.audioBase64.length > 100);

    // 5) Closed band propagation (10m at midnight UTC, low SFI) -> noCopy even when Yagi aimed straight at bearing
    const closed10m = { ...DEFAULT_PROPAGATION, sfi: 90, kIndex: 3, utcHour: 23 };
    const closedBandReply = await generateRoamingAiQsoReply({
      userCallsign: 'G0BEAM',
      userQth: londonQth,
      userMessage: 'CQ DX 10 meters G0BEAM',
      band: '10m',
      frequencyHz: 28_445_000,
      mode: 'USB',
      userPowerW: 100,
      userAntennaId: 'yagi5',
      userRotorHeadingDeg: 219,
      propagation: closed10m,
      autoSummonToFreq: true,
    });
    assert.equal(closedBandReply.noCopy, true, 'Closed 10m propagation must return noCopy');
    assert.equal(closedBandReply.audioBase64, '');
  } finally {
    if (prevKey !== undefined) {
      process.env.GEMINI_API_KEY = prevKey;
    } else {
      delete process.env.GEMINI_API_KEY;
    }
  }
});

