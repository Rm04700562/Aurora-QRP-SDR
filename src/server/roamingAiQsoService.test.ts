import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { calculateBearingDeg, computeHourlyPropagationSnapshot, DEFAULT_PROPAGATION } from '../radio/physics';
import { evaluateRoamingAiLink } from '../radio/roamingAiLink';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildRoamingAiRosterClusterSpots,
  callsignToItuPhonetics,
  deriveRstFromSnr,
  detectSignOffIntent,
  enforceCorrectCallsignProtocol,
  ensureWavMatchesOperatorGender,
  FEMALE_GEMINI_VOICES,
  focusRoamingAiOperator,
  formatCallsignForSpeech,
  generateRoamingAiCqAudio,
  generateRoamingAiQsoReply,
  getActiveRoamingAiRoster,
  getCurrentRoamingAiState,
  MALE_GEMINI_VOICES,
  measureWavMedianF0Hz as serverMeasureF0,
  prepareSpokenRadioText,
  resetRoamingAiSession,
  ROAMING_AI_CONCURRENT_COUNT,
  ROAMING_AI_OPERATORS,
  ROAMING_AI_STATION_ID,
  roamToNextBand,
  selectBestOpenBandForRoam,
  shapeBackupVoiceGenderWithFfmpeg,
  summonRoamingAiToFrequency,
} from './roamingAiQsoService';

test('roaming AI roster enforces strict male-name/male-voice and female-name/female-voice matching', () => {
  const maleNames = new Set(['Carlos', 'Oliver', 'Liam', 'Kenji', 'Pieter', 'Marc', 'Mateo']);
  const femaleNames = new Set(['Sarah', 'Hannah', 'Sofia', 'Aroha', 'Keiko']);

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
    assert.ok(
      op.voiceStyle && op.voiceStyle.length >= 25,
      `Operator ${op.operatorName} must define a natural voiceStyle persona`
    );
    assert.ok(
      op.edgeNeuralVoice && op.edgeNeuralVoice.endsWith('Neural'),
      `Operator ${op.operatorName} must define a studio Neural voice (got ${op.edgeNeuralVoice})`
    );
  }
  const uniqueNeuralVoices = new Set(ROAMING_AI_OPERATORS.map((o) => o.edgeNeuralVoice));
  assert.equal(
    uniqueNeuralVoices.size,
    ROAMING_AI_OPERATORS.length,
    'Every roaming AI operator must have its own distinct studio neural voice'
  );
  assert.ok(maleCount >= 5);
  assert.ok(femaleCount >= 3);
});

test('prepareSpokenRadioText renders amateur radio models, Q-codes, and reports cleanly for natural speech', () => {
  const spoken = prepareSpokenRadioText(
    'G4OTB running FTDX101D and IC-7610 on SSB, LoTW QSL confirmed, SFI 165, UR 59 in IO81, 73!'
  );
  assert.ok(spoken.includes('G 4 O T B'));
  assert.ok(spoken.includes('F T D X 101 D'));
  assert.ok(spoken.includes('I C 76 10'));
  assert.ok(spoken.includes('S S B'));
  assert.ok(spoken.includes('Logbook of the World'));
  assert.ok(spoken.includes('Q S L'));
  assert.ok(spoken.includes('S F I'));
  assert.ok(spoken.includes('five nine'));
  assert.ok(spoken.includes('seventy three'));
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
    assert.equal(resetState.station.isTransmitting, false);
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
      preferredOperatorId: 'py1sfr',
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

test('roaming AI conducts comprehensive 6+ turn ragchew QSO answering weather, time, shack, QSL, and projects without premature sign-off', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = '';
  try {
    const londonQth = { lat: 51.5, lon: -0.1, grid: 'IO91' };
    const prop = { ...DEFAULT_PROPAGATION, sfi: 170, kIndex: 1, utcHour: 15 };

    // Aim at 219 deg on 20m from London and look up the summoned operator's profile
    const summoned = summonRoamingAiToFrequency({
      band: '20m',
      frequencyHz: 14_235_000,
      mode: 'USB',
      userCallsign: 'G0CHAT',
      userQth: londonQth,
      userAntennaId: 'yagi5',
      userRotorHeadingDeg: 219,
      userPowerW: 100,
      propagation: prop,
    });
    assert.equal(summoned.reachable, true);
    const opProfile = ROAMING_AI_OPERATORS.find((o) => o.callsign === summoned.state.station.callsign);
    assert.ok(opProfile, 'Summoned operator must exist in ROAMING_AI_OPERATORS');

    const baseOpts = {
      userCallsign: 'G0CHAT',
      userQth: londonQth,
      band: '20m' as const,
      frequencyHz: 14_235_000,
      mode: 'USB' as const,
      userPowerW: 100,
      userAntennaId: 'yagi5' as const,
      userAntennaName: '5-El Yagi',
      userRotorHeadingDeg: 219,
      propagation: prop,
    };

    // Turn 1: Opening call with name & QTH
    const t1 = await generateRoamingAiQsoReply({
      ...baseOpts,
      userMessage: `${opProfile.callsign} this is G0CHAT calling, name here is Martin in London, over.`,
      resetSession: true,
    });
    assert.equal(t1.qsoStage, 'signal_report');
    assert.ok(t1.replyText.includes('Martin'), 'Turn 1 should greet user by name');

    // Turn 2: Ask weather and local time
    const t2 = await generateRoamingAiQsoReply({
      ...baseOpts,
      userMessage: `Thanks ${opProfile.operatorName}, you are 59 here! How is the weather and what is the local time at your QTH?`,
    });
    assert.equal(t2.qsoStage, 'ragchew');
    assert.ok(
      t2.replyText.includes(opProfile.localWeather) || /weather|local time|UTC/i.test(t2.replyText),
      `Turn 2 should answer weather/time: ${t2.replyText}`
    );

    // Turn 3: Ask shack, rig, mic, antenna
    const t3 = await generateRoamingAiQsoReply({
      ...baseOpts,
      userMessage: 'Running an IC-7300 at 100 watts into my 5-el Yagi here. What rig, mic, and antenna are you running?',
    });
    assert.equal(t3.qsoStage, 'ragchew');
    assert.ok(
      t3.replyText.includes(opProfile.rig) || t3.replyText.includes(opProfile.antennaLabel),
      `Turn 3 should describe shack/rig/mic: ${t3.replyText}`
    );

    // Turn 4: Ask QSL / LoTW policy and current projects
    const t4 = await generateRoamingAiQsoReply({
      ...baseOpts,
      userMessage: 'Do you upload to LoTW or QSL bureau, and what ham projects are you working on lately?',
    });
    assert.equal(t4.qsoStage, 'ragchew');
    assert.ok(/LoTW|QSL|eQSL|QRZ/i.test(t4.replyText), `Turn 4 should answer QSL/LoTW: ${t4.replyText}`);

    // Turn 5: Ask propagation & signal quality check — MUST still stay in ragchew (no premature 73 cutoff!)
    const t5 = await generateRoamingAiQsoReply({
      ...baseOpts,
      userMessage: 'How is my audio sounding and how are band propagation conditions looking on 20m?',
    });
    assert.equal(t5.qsoStage, 'ragchew', 'Turn 5 must remain in open-ended ragchew until user says 73');
    assert.ok(/SFI|K-index|propagation|audio|copy|signal/i.test(t5.replyText), `Turn 5 should discuss prop/audio: ${t5.replyText}`);
    assert.equal(t5.history.length, 10, 'Session history should preserve all 10 messages across 5 turns');

    // Ensure turns 2..5 produce distinct non-repeating replies
    const uniqueReplies = new Set([t2.replyText, t3.replyText, t4.replyText, t5.replyText]);
    assert.equal(uniqueReplies.size, 4, 'Multi-turn ragchew must not repeat identical replies');

    // Turn 6: Explicit 73 sign-off transitions to complete
    const t6 = await generateRoamingAiQsoReply({
      ...baseOpts,
      userMessage: `Really enjoyed the chat ${opProfile.operatorName}! Catch you down the log, 73 and good DX, G0CHAT clear.`,
    });
    assert.equal(t6.qsoStage, 'complete');
    assert.equal(t6.readyToLog, true);
    assert.ok(t6.replyText.toLowerCase().includes('73'));
    assert.ok(t6.replyText.includes('Martin'), 'Final 73 should still remember partner name');
  } finally {
    if (prevKey !== undefined) {
      process.env.GEMINI_API_KEY = prevKey;
    } else {
      delete process.env.GEMINI_API_KEY;
    }
  }
});

test('roaming AI accurately understands natural QSO wrap-up cues, ignores false positives, and replies with 73', async () => {
  // Natural everyday & ham sign-off intents -> true
  const shouldEnd = [
    'I have to go make dinner now, my wife is calling me.',
    'Gotta run, off to bed here!',
    "I'll let you go so you can work some other DX stations.",
    'A thunderstorm is rolling in here, shutting down the station.',
    "That's all from me tonight, take care!",
    "Let's wrap up this QSO here.",
    'Great talking to you, catch you next time!',
    'Going QRT now, see you down the log.',
    'TU FER FB QSO CUAGN SK',
    'G0TEST clear.',
  ];
  for (const phrase of shouldEnd) {
    assert.equal(detectSignOffIntent(phrase), true, `Expected sign-off intent for: "${phrase}"`);
  }

  // Contextual confirmation when AI asked to wrap up ('sign_off' stage)
  assert.equal(detectSignOffIntent('No thanks, all set!', 'sign_off'), true);
  assert.equal(detectSignOffIntent('No thanks, all set!', 'ragchew'), false);

  // False-positive protection -> false (must NOT prematurely end the QSO)
  const shouldContinue = [
    'You are coming in loud and clear here in London!',
    'We have clear blue skies and 20 degrees today, how is your weather?',
    'Have you worked any good DX on 20 meters today?',
    'Is this frequency clear to chat for a few minutes?',
    "No rush to say 73 yet, let's keep chatting about your antennas!",
  ];
  for (const phrase of shouldContinue) {
    assert.equal(detectSignOffIntent(phrase), false, `Must NOT falsely detect sign-off for: "${phrase}"`);
  }

  // End-to-end verification: user ends QSO naturally without saying "73" -> AI completes QSO and says 73
  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = '';
  try {
    const londonQth = { lat: 51.5, lon: -0.1, grid: 'IO91' };
    const prop = { ...DEFAULT_PROPAGATION, sfi: 170, kIndex: 1, utcHour: 15 };
    const summoned = summonRoamingAiToFrequency({
      band: '20m',
      frequencyHz: 14_235_000,
      mode: 'USB',
      userCallsign: 'G0WRAP',
      userQth: londonQth,
      userAntennaId: 'yagi5',
      userRotorHeadingDeg: 219,
      userPowerW: 100,
      propagation: prop,
    });
    assert.equal(summoned.reachable, true);

    const baseOpts = {
      userCallsign: 'G0WRAP',
      userQth: londonQth,
      band: '20m' as const,
      frequencyHz: 14_235_000,
      mode: 'USB' as const,
      userPowerW: 100,
      userAntennaId: 'yagi5' as const,
      userAntennaName: '5-El Yagi',
      userRotorHeadingDeg: 219,
      propagation: prop,
    };

    // Turn 1: Opening with "loud and clear" (must NOT end QSO!)
    const t1 = await generateRoamingAiQsoReply({
      ...baseOpts,
      userMessage: 'Hello, this is G0WRAP, name is Sam, you are loud and clear here in London!',
      resetSession: true,
    });
    assert.equal(t1.qsoStage, 'signal_report', '"loud and clear" must never prematurely complete QSO');

    // Turn 2: Natural conversational wrap-up (no explicit "73") -> AI understands, wishes them well, and says 73
    const t2 = await generateRoamingAiQsoReply({
      ...baseOpts,
      userMessage: 'I have to go make dinner now, it was great chatting with you!',
    });
    assert.equal(t2.qsoStage, 'complete', 'Natural dinner farewell must transition QSO to complete');
    assert.equal(t2.readyToLog, true);
    assert.ok(/\b73\b/i.test(t2.replyText), `AI wrap-up must explicitly say 73: ${t2.replyText}`);
    assert.ok(/meal|dinner/i.test(t2.replyText), `AI wrap-up should acknowledge dinner: ${t2.replyText}`);
    assert.ok(/\b73\b/.test(t2.cwReplyText), `CW wrap-up must include 73: ${t2.cwReplyText}`);
  } finally {
    if (prevKey !== undefined) {
      process.env.GEMINI_API_KEY = prevKey;
    } else {
      delete process.env.GEMINI_API_KEY;
    }
  }
});

test('roaming AI formats ITU phonetics and pronounces international, digit-prefix, and portable callsigns cleanly', () => {
  assert.equal(callsignToItuPhonetics('G4OTB'), 'Golf Four Oscar Tango Bravo');
  assert.equal(callsignToItuPhonetics('2E0ABC/P'), 'Two Echo Zero Alfa Bravo Charlie, stroke portable');
  assert.equal(callsignToItuPhonetics('VK2LNR'), 'Victor Kilo Two Lima November Romeo');
  assert.equal(callsignToItuPhonetics('F/G4OTB/M'), 'Foxtrot stroke Golf Four Oscar Tango Bravo, stroke mobile');

  assert.equal(formatCallsignForSpeech('2E0ABC/P'), '2 E zero A B C, stroke portable');
  assert.equal(formatCallsignForSpeech('M0XYZ/MM'), 'M zero X Y Z, stroke maritime mobile');
  assert.equal(formatCallsignForSpeech('W1A'), 'W 1 A');
  assert.equal(formatCallsignForSpeech('3DA0AA'), '3 D A zero A A');

  const spoken = prepareSpokenRadioText(
    '2E0ABC/P, this is G4OTB calling from IO01 on 20 meters with IC-7610 at 100W. Also worked W1A and 9A1A on FT8, 73!'
  );
  assert.ok(spoken.includes('2 E zero A B C, stroke portable'), `Expected 2E0ABC/P spoken cleanly: ${spoken}`);
  assert.ok(spoken.includes('G 4 O T B'), `Expected G4OTB spoken cleanly: ${spoken}`);
  assert.ok(spoken.includes('I O zero 1'), `Expected IO01 grid spoken cleanly: ${spoken}`);
  assert.ok(spoken.includes('W 1 A'), `Expected 1-letter suffix W1A spoken cleanly: ${spoken}`);
  assert.ok(spoken.includes('9 A 1 A'), `Expected digit-prefix 9A1A spoken cleanly: ${spoken}`);
  assert.ok(spoken.includes('I C 76 10'), `Expected IC-7610 preserved: ${spoken}`);
  assert.ok(spoken.includes('F T 8'), `Expected FT8 preserved: ${spoken}`);
  assert.ok(spoken.includes('100W'), `Expected 100W untouched as non-callsign: ${spoken}`);
});

test('enforceCorrectCallsignProtocol fixes swapped, omitted, or hallucinated callsigns on SSB and CW', () => {
  // 1. Fixes swapped callsigns and adds ITU phonetics on Turn 1
  const swapped = enforceCorrectCallsignProtocol({
    replyText: 'G4OTB, this is 2E0TEST. You are 59 in Oxford, how do you copy? Over.',
    cwReplyText: 'G4OTB DE 2E0TEST UR 599 BK',
    userCallsign: '2E0TEST',
    aiCallsign: 'G4OTB',
    qsoStage: 'signal_report',
    isFirstTurn: true,
  });
  assert.ok(
    swapped.replyText.startsWith('2E0TEST, this is G4OTB, Golf Four Oscar Tango Bravo'),
    `Expected Turn 1 to open with called station first + ITU phonetics: ${swapped.replyText}`
  );
  assert.ok(
    swapped.replyText.endsWith('Back to you 2E0TEST, this is G4OTB, over.'),
    `Expected active turn to hand back with called station first: ${swapped.replyText}`
  );
  assert.ok(swapped.cwReplyText.startsWith('2E0TEST DE G4OTB'), `Expected CW order fixed: ${swapped.cwReplyText}`);
  assert.ok(/\b(BK|K)$/.test(swapped.cwReplyText), `Expected CW active ending: ${swapped.cwReplyText}`);

  // 2. Adds missing callsigns and strips hallucinated other operator callsign
  const omitted = enforceCorrectCallsignProtocol({
    replyText: 'Good morning Mark! This is EA5MCR and the weather is sunny today.',
    cwReplyText: 'FB WX SUNNY',
    userCallsign: 'M0MARK/P',
    aiCallsign: 'DL8HMK',
    qsoStage: 'ragchew',
    isFirstTurn: false,
  });
  assert.ok(
    omitted.replyText.startsWith('M0MARK/P, this is DL8HMK.'),
    `Expected omitted opening callsigns prepended: ${omitted.replyText}`
  );
  assert.ok(!omitted.replyText.includes('EA5MCR'), `Must replace hallucinated other operator callsign: ${omitted.replyText}`);
  assert.ok(
    omitted.replyText.endsWith('Back to you M0MARK/P, this is DL8HMK, over.'),
    `Expected canonical over hand-off: ${omitted.replyText}`
  );

  // 3. Sign-off enforces explicit 73, removes "over", and closes with called station first
  const signOff = enforceCorrectCallsignProtocol({
    replyText: 'Thanks for the nice chat, enjoy your dinner! Over.',
    cwReplyText: 'TU FER QSO BK',
    userCallsign: '2E0TEST',
    aiCallsign: 'K6SLW',
    qsoStage: 'complete',
    isFirstTurn: false,
  });
  assert.ok(signOff.replyText.startsWith('2E0TEST, this is K6SLW.'), `Expected opening callsigns on sign-off: ${signOff.replyText}`);
  assert.ok(/\b73\b/.test(signOff.replyText), `Expected explicit 73 on sign-off: ${signOff.replyText}`);
  assert.ok(!/\bover[.!?]*$/i.test(signOff.replyText), `Must not end with "over" on sign-off: ${signOff.replyText}`);
  assert.ok(
    signOff.replyText.endsWith('2E0TEST, this is K6SLW, clear.'),
    `Expected ordered clear sign-off: ${signOff.replyText}`
  );
  assert.ok(signOff.cwReplyText.startsWith('2E0TEST DE K6SLW'), `Expected CW sign-off callsign order: ${signOff.cwReplyText}`);
  assert.ok(/\b73\b/.test(signOff.cwReplyText) && /\bSK$/.test(signOff.cwReplyText), `Expected CW 73 SK: ${signOff.cwReplyText}`);
});

test('roaming AI and 40m AI services contain zero sine-wave oscillator fallbacks and unique neural voices for every operator', () => {
  const roamingSrc = readFileSync(join(process.cwd(), 'src', 'server', 'roamingAiQsoService.ts'), 'utf8');
  assert.equal(
    roamingSrc.includes('synthesizeFallbackSsbVoiceWav'),
    false,
    'Siren oscillator fallback synthesizeFallbackSsbVoiceWav must be completely removed'
  );
  const ham40mSrc = readFileSync(join(process.cwd(), 'src', 'server', 'ham40mQsoService.ts'), 'utf8');
  assert.equal(
    ham40mSrc.includes('generateOffline40mQsoAudio'),
    false,
    'Oscillator fallback generateOffline40mQsoAudio must be completely removed'
  );
  const neuralVoices = ROAMING_AI_OPERATORS.map((o) => o.edgeNeuralVoice);
  assert.equal(
    new Set(neuralVoices).size,
    ROAMING_AI_OPERATORS.length,
    'Every roaming AI operator must have a distinct studio neural voice'
  );
});

test('roamToNextBand selects open SSB DX bands globally and open bands to userQth when provided', () => {
  const daytimeProp = { ...DEFAULT_PROPAGATION, sfi: 155, kIndex: 2, utcHour: 11 };
  const anchors = [
    { lat: -33.92, lon: 18.42, grid: 'JF96' },
    { lat: 51.5, lon: -0.1, grid: 'IO91' },
    { lat: 40.71, lon: -74.0, grid: 'FN20' },
    { lat: 35.68, lon: 139.65, grid: 'PM95' },
  ];
  for (let i = 0; i < 8; i += 1) {
    const res = roamToNextBand(daytimeProp, { force: true });
    const st = res.state.station;
    assert.ok(
      st.mode === 'USB' || st.mode === 'LSB',
      `Expected SSB voice mode on roam ${i}, got ${st.callsign} ${st.band} ${st.mode}`
    );
    const openDxCount = anchors.filter((anchor) => {
      const link = evaluateRoamingAiLink({
        station: st,
        userQth: anchor,
        rxBand: st.band,
        rxFrequencyHz: st.frequencyHz,
        rxMode: st.mode,
        userAntennaId: 'yagi5',
        userRotorHeadingDeg: calculateBearingDeg(anchor, st.qth),
        userPowerW: 100,
        conditions: daytimeProp,
      });
      return link.twoWayOpen;
    }).length;
    assert.ok(
      openDxCount >= 2,
      `Expected ${st.callsign} on ${st.band} to have >=2 open DX paths, got ${openDxCount}`
    );
  }

  // With explicit userQth (Cape Town JF96 at 11 UTC), roamToNextBand must skip any closed operators
  // and always land on a genuinely two-way open operator & SSB band directly to JF96.
  const capeTown = { lat: -33.92, lon: 18.42, grid: 'JF96' };
  const seenOpenOperators = new Set<string>();
  for (let i = 0; i < 6; i += 1) {
    const res = roamToNextBand(daytimeProp, { force: true, userQth: capeTown, userAntennaId: 'yagi5' });
    const st = res.state.station;
    seenOpenOperators.add(res.state.operatorId);
    assert.ok(
      st.mode === 'USB' || st.mode === 'LSB',
      `Expected SSB voice mode on userQth roam ${i}, got ${st.callsign} ${st.band} ${st.mode}`
    );
    const link = evaluateRoamingAiLink({
      station: st,
      userQth: capeTown,
      rxBand: st.band,
      rxFrequencyHz: st.frequencyHz,
      rxMode: st.mode,
      userAntennaId: 'yagi5',
      userRotorHeadingDeg: calculateBearingDeg(capeTown, st.qth),
      userPowerW: 100,
      conditions: daytimeProp,
    });
    assert.equal(
      link.twoWayOpen,
      true,
      `Expected userQth roam ${i} (${st.callsign} on ${st.band}) to be twoWayOpen to JF96, got ${link.noCopyReason}`
    );
  }
  assert.ok(
    seenOpenOperators.size >= 4,
    `Expected userQth roams to cycle across >=4 distinct open operators, got ${seenOpenOperators.size}`
  );
});

test('roaming AI voice replies come back quickly with strong audible WAV RMS loudness', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = '';
  try {
    const londonQth = { lat: 51.5, lon: -0.1, grid: 'IO91' };
    const prop = { ...DEFAULT_PROPAGATION, sfi: 165, kIndex: 1, utcHour: 15 };
    summonRoamingAiToFrequency({
      band: '20m',
      frequencyHz: 14_235_000,
      mode: 'USB',
      userCallsign: 'G0FAST',
      userQth: londonQth,
      userAntennaId: 'yagi5',
      userRotorHeadingDeg: 219,
      userPowerW: 100,
      propagation: prop,
    });

    const t0 = Date.now();
    const res = await generateRoamingAiQsoReply({
      userCallsign: 'G0FAST',
      userQth: londonQth,
      userMessage: 'PY1SFR this is G0FAST, 59 in London, over.',
      band: '20m',
      frequencyHz: 14_235_000,
      mode: 'USB',
      userPowerW: 100,
      userAntennaId: 'yagi5',
      userRotorHeadingDeg: 219,
      propagation: prop,
      resetSession: true,
    });
    const elapsedMs = Date.now() - t0;

    assert.equal(res.noCopy, undefined);
    assert.ok(elapsedMs < 6000, `Expected fast QSO comeback (<6000ms), got ${elapsedMs}ms`);
    assert.ok(res.audioBase64.length > 1000, 'Expected non-empty audible WAV payload');

    const wavBuf = Buffer.from(res.audioBase64, 'base64');
    assert.equal(wavBuf.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.equal(wavBuf.subarray(8, 12).toString('ascii'), 'WAVE');

    const pcm = wavBuf.subarray(44);
    const numSamples = Math.floor(pcm.length / 2);
    let sumSq = 0;
    for (let i = 0; i < numSamples; i += 1) {
      const s = pcm.readInt16LE(i * 2) / 32768;
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, numSamples));
    assert.ok(rms >= 0.08, `Expected punchy audible WAV RMS >= 0.08 (got ${rms.toFixed(4)})`);
  } finally {
    if (prevKey !== undefined) {
      process.env.GEMINI_API_KEY = prevKey;
    } else {
      delete process.env.GEMINI_API_KEY;
    }
  }
});

test('ZS6PVD can be directly targeted, lands on open bands day and night, and produces full unclipped laptop voice audio', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = '';
  try {
    const capeTown = { lat: -33.92, lon: 18.42, grid: 'JF96' };
    const dayProp = { ...DEFAULT_PROPAGATION, sfi: 150, kIndex: 2, utcHour: 14 };
    const nightProp = { ...DEFAULT_PROPAGATION, sfi: 150, kIndex: 2, utcHour: 22 };

    // 1. Direct roam targeting ZS6PVD selects an open band for both day & night
    const dayRoam = roamToNextBand(dayProp, {
      force: true,
      preferredOperatorId: 'ZS6PVD',
      userQth: capeTown,
      userAntennaId: 'yagi5',
      userPowerW: 100,
    });
    assert.equal(dayRoam.state.station.callsign, 'ZS6PVD');
    assert.ok(['20m', '17m', '15m', '12m', '40m'].includes(dayRoam.state.station.band));

    const nightRoam = roamToNextBand(nightProp, {
      force: true,
      preferredOperatorId: 'zs6pvd',
      userQth: capeTown,
      userAntennaId: 'dipole',
      userPowerW: 100,
    });
    assert.equal(nightRoam.state.station.callsign, 'ZS6PVD');
    assert.ok(['40m', '80m'].includes(nightRoam.state.station.band));

    // 2. Direct summon of ZS6PVD on 20m USB while beamed at Johannesburg
    const zs6 = ROAMING_AI_OPERATORS.find((o) => o.callsign === 'ZS6PVD')!;
    const bearingToZs6 = calculateBearingDeg(capeTown, zs6.qth);
    const summoned = summonRoamingAiToFrequency({
      band: '20m',
      frequencyHz: 14_235_000,
      mode: 'USB',
      preferredOperatorId: 'ZS6PVD',
      userCallsign: 'ZS1AR',
      userQth: capeTown,
      userAntennaId: 'yagi5',
      userRotorHeadingDeg: bearingToZs6,
      userPowerW: 100,
      propagation: dayProp,
    });
    assert.equal(summoned.reachable, true);
    assert.equal(summoned.state.station.callsign, 'ZS6PVD');

    // 3. Generate CQ audio and interactive QSO audio for ZS6PVD and inspect WAV integrity, RMS loudness & unclipped peak
    const cq = await generateRoamingAiCqAudio(dayProp, 'zs6pvd');
    assert.equal(cq.state.station.callsign, 'ZS6PVD');
    assert.ok(cq.audioBase64.length > 2000, 'Expected full CQ WAV payload for ZS6PVD');

    const reply = await generateRoamingAiQsoReply({
      userCallsign: 'ZS1AR',
      userQth: capeTown,
      userMessage: 'ZS6PVD this is ZS1AR in Cape Town, 59, over.',
      band: '20m',
      frequencyHz: 14_235_000,
      mode: 'USB',
      userPowerW: 100,
      userAntennaId: 'yagi5',
      userRotorHeadingDeg: bearingToZs6,
      propagation: dayProp,
      resetSession: true,
    });
    assert.equal(reply.noCopy, undefined);
    assert.equal(reply.state.station.callsign, 'ZS6PVD');
    assert.ok(reply.audioBase64.length > 2000, 'Expected full QSO WAV reply for ZS6PVD');

    const wavBuf = Buffer.from(reply.audioBase64, 'base64');
    assert.equal(wavBuf.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.equal(wavBuf.subarray(8, 12).toString('ascii'), 'WAVE');
    const numSamples = Math.floor((wavBuf.length - 44) / 2);
    let sumSq = 0;
    let peak = 0;
    for (let i = 0; i < numSamples; i += 1) {
      const s = wavBuf.readInt16LE(44 + i * 2) / 32768;
      sumSq += s * s;
      if (Math.abs(s) > peak) peak = Math.abs(s);
    }
    const rms = Math.sqrt(sumSq / Math.max(1, numSamples));
    assert.ok(rms >= 0.08, `Expected full audible ZS6PVD RMS >= 0.08 (got ${rms.toFixed(4)})`);
    assert.ok(peak <= 0.985, `Expected clean unclipped peak <= 0.985 (got ${peak.toFixed(4)})`);
  } finally {
    if (prevKey !== undefined) {
      process.env.GEMINI_API_KEY = prevKey;
    } else {
      delete process.env.GEMINI_API_KEY;
    }
  }
});

test('roaming AI stations match open operators when switching bands and produce audible CQ calls', async () => {
  const prop = computeHourlyPropagationSnapshot(Date.parse('2026-12-17T12:00:00Z'));
  const userQth = { lat: 51.5, lon: -0.12, grid: 'IO91' }; // London

  // 1. Switching to 40m matches an operator open on 40m
  const res40m = roamToNextBand(prop, {
    force: true,
    preferredBand: '40m',
    userQth,
    userAntennaId: 'yagi5',
    userPowerW: 100,
  });
  assert.equal(res40m.roamed, true);
  assert.equal(res40m.state.station.band, '40m');
  const bearing40m = calculateBearingDeg(userQth, res40m.state.station.qth);
  const link40m = evaluateRoamingAiLink({
    station: res40m.state.station,
    userQth,
    rxBand: '40m',
    rxFrequencyHz: res40m.state.station.frequencyHz,
    rxMode: res40m.state.station.mode,
    userAntennaId: 'yagi5',
    userRotorHeadingDeg: bearing40m,
    userPowerW: 100,
    conditions: prop,
  });
  assert.equal(link40m.canUserHearAi, true, 'Expected user to be able to hear 40m operator on-beam');

  // 2. Switching to 20m matches an operator open on 20m
  const res20m = roamToNextBand(prop, {
    force: true,
    preferredBand: '20m',
    userQth,
    userAntennaId: 'yagi5',
    userPowerW: 100,
  });
  assert.equal(res20m.roamed, true);
  assert.equal(res20m.state.station.band, '20m');
  const bearing20m = calculateBearingDeg(userQth, res20m.state.station.qth);
  const link20m = evaluateRoamingAiLink({
    station: res20m.state.station,
    userQth,
    rxBand: '20m',
    rxFrequencyHz: res20m.state.station.frequencyHz,
    rxMode: res20m.state.station.mode,
    userAntennaId: 'yagi5',
    userRotorHeadingDeg: bearing20m,
    userPowerW: 100,
    conditions: prop,
  });
  assert.equal(link20m.canUserHearAi, true, 'Expected user to be able to hear 20m operator on-beam');

  // 3. Audio generation for CQ call is loud and valid WAV
  const cq = await generateRoamingAiCqAudio(prop, res20m.state.operatorId);
  assert.ok(cq.audioBase64.length > 1000);
  assert.ok(cq.text.length > 10);
  assert.equal(cq.state.station.callsign, res20m.state.station.callsign);
  const wavBuf = Buffer.from(cq.audioBase64, 'base64');
  assert.equal(wavBuf.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(wavBuf.subarray(8, 12).toString('ascii'), 'WAVE');
});

test('multiple simultaneous roaming AI operators populate open HF bands without frequency overlap and can each be worked directly', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = '';
  try {
    const prop = computeHourlyPropagationSnapshot(Date.parse('2026-12-17T14:00:00Z'));
    const userQth = { lat: 51.5, lon: -0.12, grid: 'IO91' };

    const roster = getActiveRoamingAiRoster(prop, { userQth, userAntennaId: 'yagi5', userPowerW: 100 });
    assert.equal(
      roster.length,
      ROAMING_AI_CONCURRENT_COUNT,
      `Expected ${ROAMING_AI_CONCURRENT_COUNT} simultaneous roaming AI operators on the bands`
    );

    // Every simultaneous operator has a distinct callsign & operatorId
    const callsigns = new Set(roster.map((r) => r.station.callsign));
    assert.equal(callsigns.size, ROAMING_AI_CONCURRENT_COUNT, 'All simultaneous operators must have unique callsigns');

    // Spread across multiple bands simultaneously
    const bandsActive = new Set(roster.map((r) => r.station.band));
    assert.ok(bandsActive.size >= 3, `Expected simultaneous operators across >= 3 HF bands (got ${Array.from(bandsActive).join(', ')})`);

    // Frequencies on the same band must not overlap (>= 8 kHz apart) and must avoid fixed voice beacons
    const beacons = [14_290_000, 7_185_000, 3_990_000];
    for (let i = 0; i < roster.length; i += 1) {
      const a = roster[i].station;
      for (const bHz of beacons) {
        assert.ok(
          Math.abs(a.frequencyHz - bHz) >= 10_000,
          `Operator ${a.callsign} on ${a.frequencyHz} Hz is too close to voice beacon ${bHz} Hz`
        );
      }
      for (let j = i + 1; j < roster.length; j += 1) {
        const b = roster[j].station;
        if (a.band === b.band) {
          assert.ok(
            Math.abs(a.frequencyHz - b.frequencyHz) >= 8_000,
            `Same-band collision between ${a.callsign} (${a.frequencyHz}) and ${b.callsign} (${b.frequencyHz})`
          );
        }
      }
    }

    // DX Cluster spots include every simultaneous operator with unique IDs
    const spots = buildRoamingAiRosterClusterSpots(roster);
    assert.equal(spots.length, ROAMING_AI_CONCURRENT_COUNT);
    assert.equal(new Set(spots.map((s) => s.id)).size, ROAMING_AI_CONCURRENT_COUNT);

    // Focusing a secondary on-air operator preserves their exact band & frequency
    const secondary = roster[2];
    const focused = focusRoamingAiOperator(secondary.operatorId, prop);
    assert.ok(focused);
    assert.equal(focused!.operatorId, secondary.operatorId);
    assert.equal(focused!.station.band, secondary.station.band);
    assert.equal(focused!.station.frequencyHz, secondary.station.frequencyHz);
    assert.equal(focused!.station.id, ROAMING_AI_STATION_ID);

    // Calling directly on ANOTHER simultaneous on-air operator's frequency works THAT exact operator
    const updatedRoster = getActiveRoamingAiRoster(prop, { userQth, userAntennaId: 'yagi5', userPowerW: 100 });
    const anotherOnAir = updatedRoster.find((st) => st.operatorId !== focused!.operatorId)!;
    const reply = await generateRoamingAiQsoReply({
      userCallsign: 'M0TEST',
      userQth,
      userMessage: `${anotherOnAir.station.callsign} this is M0TEST calling you on ${anotherOnAir.station.band}, over.`,
      band: anotherOnAir.station.band,
      frequencyHz: anotherOnAir.station.frequencyHz,
      mode: anotherOnAir.station.mode,
      userPowerW: 100,
      snrDb: 22,
      propagation: prop,
      resetSession: true,
    });
    assert.equal(reply.noCopy, undefined);
    assert.equal(reply.state.operatorId, anotherOnAir.operatorId);
    assert.equal(reply.state.station.callsign, anotherOnAir.station.callsign);
    assert.ok(reply.replyText.includes(anotherOnAir.station.callsign));
  } finally {
    if (prevKey !== undefined) {
      process.env.GEMINI_API_KEY = prevKey;
    } else {
      delete process.env.GEMINI_API_KEY;
    }
  }
});

test('roaming AI conducts deep, comprehensive 8-turn amateur radio ragchew QSO with rich technical answers and memory', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = '';
  try {
    const prop = computeHourlyPropagationSnapshot(Date.parse('2026-12-17T13:00:00Z'));
    const userQth = { lat: 51.5, lon: -0.12, grid: 'IO91' };
    const summoned = summonRoamingAiToFrequency({
      band: '20m',
      frequencyHz: 14_235_000,
      mode: 'USB',
      preferredOperatorId: 'ea5mcr',
      userCallsign: 'G0DEEP',
      propagation: prop,
    });
    assert.equal(summoned.state.station.callsign, 'EA5MCR');

    const turns = [
      'EA5MCR this is G0DEEP, name is Mark in Bristol. How is the weather and what rig are you running? Over.',
      'Roger Carlos, 59 here on my Icom IC-7300 at 100 watts into a 3-element Yagi. Tell me about your antenna feedline, coax, and SWR setup? Over.',
      'Very nice feedline setup! How is my audio and DSP filter width sounding over the noise floor today? Over.',
      'Awesome! Do you also operate CW, FT8, or QRP modes besides SSB voice? Over.',
      'Cool, have you worked any memorable rare DX or contests with this solar flux propagation? Over.',
      'That is a great DX story! How long have you been licensed and how did you get started with your radio club? Over.',
      'Fantastic! What else do you enjoy doing around the shack with a cup of coffee when the bands are quiet, and how do you QSL? Over.',
      'Thanks so much for the fantastic comprehensive ragchew Carlos, you are in the log! Best 73 and good DX, G0DEEP clear.',
    ];

    const replies: string[] = [];
    for (let i = 0; i < turns.length; i += 1) {
      const res = await generateRoamingAiQsoReply({
        userCallsign: 'G0DEEP',
        userQth,
        userMessage: turns[i],
        band: '20m',
        frequencyHz: 14_235_000,
        mode: 'USB',
        userPowerW: 100,
        userAntennaName: '3-element Yagi',
        snrDb: 24,
        propagation: prop,
        resetSession: i === 0,
      });
      assert.equal(res.noCopy, undefined);
      replies.push(res.replyText);

      if (i === 0) {
        assert.equal(res.qsoStage, 'signal_report');
        // Turn 1 answers BOTH weather and rig questions directly
        assert.match(res.replyText, /17 degrees|Mediterranean|sea breeze/i);
        assert.match(res.replyText, /IC-7610|OptiBeam/i);
      } else if (i < turns.length - 1) {
        assert.equal(res.qsoStage, 'ragchew', `Expected turn ${i + 1} to stay in ragchew stage`);
        // Substantive multi-sentence ragchew reply
        assert.ok(res.replyText.split(/\s+/).length >= 35, `Expected rich reply on turn ${i + 1}: "${res.replyText}"`);
      } else {
        assert.equal(res.qsoStage, 'complete');
        assert.equal(res.readyToLog, true);
        assert.match(res.replyText, /\b73\b/);
        // Remembers user's rig/antenna from turn 2 in closing remark!
        assert.match(res.replyText, /IC-7300|Yagi/i);
      }
    }

    // Topic-specific accuracy checks across turns 2..7
    assert.match(replies[1], /Ecoflex|coax|balun|SWR/i, 'Turn 2 should answer antenna/feedline/SWR question');
    assert.match(replies[2], /2\.4|filter|SNR|audio|modulation/i, 'Turn 3 should answer audio/DSP/noise question');
    assert.match(replies[3], /CW|FT8|paddle/i, 'Turn 4 should answer modes question');
    assert.match(replies[4], /ZL7|Chatham|SFI|solar flux/i, 'Turn 5 should answer DX/propagation question');
    assert.match(replies[5], /19 years|URE Valencia|crystal receiver|club/i, 'Turn 6 should answer club/licensing question');
    assert.match(replies[6], /cortado|coffee|cycling|LoTW|Logbook/i, 'Turn 7 should answer personal + QSL questions');

    // All 8 replies are completely unique
    assert.equal(new Set(replies).size, turns.length, 'Every QSO turn must produce a distinct reply');
  } finally {
    if (prevKey !== undefined) {
      process.env.GEMINI_API_KEY = prevKey;
    } else {
      delete process.env.GEMINI_API_KEY;
    }
  }
});

test('mid-QSO antenna rotation into beam null or Aurora blackout immediately blocks copy, and restoring beam & propagation resumes the QSO', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = '';
  try {
    const openProp = { ...DEFAULT_PROPAGATION, sfi: 155, ssn: 115, kIndex: 2, aIndex: 8, utcHour: 15, auroraActive: false };
    const auroraProp = { ...openProp, kIndex: 8, aIndex: 140, auroraActive: true };
    const userQth = { lat: 51.5, lon: -0.1, grid: 'IO91' };

    const summoned = summonRoamingAiToFrequency({
      band: '20m',
      frequencyHz: 14_235_000,
      mode: 'USB',
      preferredOperatorId: 'py1sfr',
      userCallsign: 'G0BEAM',
      userQth,
      userAntennaId: 'yagi5',
      userRotorHeadingDeg: 219,
      userPowerW: 100,
      propagation: openProp,
    });
    assert.equal(summoned.reachable, true);

    // 1. On-beam + open propagation -> full QSO reply
    const turn1 = await generateRoamingAiQsoReply({
      userCallsign: 'G0BEAM',
      userQth,
      userMessage: 'PY1SFR this is G0BEAM calling from London IO91, over.',
      band: '20m',
      frequencyHz: 14_235_000,
      mode: 'USB',
      userPowerW: 100,
      userAntennaId: 'yagi5',
      userRotorHeadingDeg: 219,
      propagation: openProp,
      resetSession: true,
    });
    assert.equal(turn1.noCopy, undefined);
    assert.ok(turn1.replyText.length > 20);

    // 2. User rotates Yagi 180° away (heading 39°) mid-QSO -> NO COPY!
    const turnOffBeam = await generateRoamingAiQsoReply({
      userCallsign: 'G0BEAM',
      userQth,
      userMessage: 'Roger thanks for the report, how do you copy me now? Over.',
      band: '20m',
      frequencyHz: 14_235_000,
      mode: 'USB',
      userPowerW: 100,
      userAntennaId: 'yagi5',
      userRotorHeadingDeg: 39,
      propagation: openProp,
    });
    assert.equal(turnOffBeam.noCopy, true, 'Turning beam 180° away mid-QSO must block reply');
    assert.equal(turnOffBeam.replyText, '');
    assert.ok(turnOffBeam.noCopyReason?.includes('Rotate your beam'));

    // 3. Even with beam pointed back at 219°, an Aurora geomagnetic storm blocks copy!
    const turnAurora = await generateRoamingAiQsoReply({
      userCallsign: 'G0BEAM',
      userQth,
      userMessage: 'Back on beam 219 degrees, can you copy through the storm? Over.',
      band: '20m',
      frequencyHz: 14_235_000,
      mode: 'USB',
      userPowerW: 100,
      userAntennaId: 'yagi5',
      userRotorHeadingDeg: 219,
      propagation: auroraProp,
    });
    assert.equal(turnAurora.noCopy, true, 'Aurora blackout must block roaming AI QSO even on-beam');
    assert.equal(turnAurora.replyText, '');
    assert.ok(turnAurora.noCopyReason?.toLowerCase().includes('aurora'));

    // 4. Even if userAntennaId is omitted, closed/Aurora propagation still blocks QSOs
    const turnAuroraNoAnt = await generateRoamingAiQsoReply({
      userCallsign: 'G0BEAM',
      userQth,
      userMessage: 'Testing propagation gate without antenna ID, over.',
      band: '20m',
      frequencyHz: 14_235_000,
      mode: 'USB',
      userPowerW: 100,
      propagation: auroraProp,
    });
    assert.equal(turnAuroraNoAnt.noCopy, true, 'Aurora blackout must block QSO even without explicit antenna ID');

    // 5. Propagation clears & beam is on heading -> QSO resumes seamlessly!
    const turnResumed = await generateRoamingAiQsoReply({
      userCallsign: 'G0BEAM',
      userQth,
      userMessage: 'Propagation cleared and beam is back on 219 degrees, you are 59 here! Over.',
      band: '20m',
      frequencyHz: 14_235_000,
      mode: 'USB',
      userPowerW: 100,
      userAntennaId: 'yagi5',
      userRotorHeadingDeg: 219,
      propagation: openProp,
    });
    assert.equal(turnResumed.noCopy, undefined, 'Restoring open propagation and on-beam heading must resume QSO');
    assert.ok(turnResumed.replyText.length > 20);
  } finally {
    if (prevKey !== undefined) {
      process.env.GEMINI_API_KEY = prevKey;
    } else {
      delete process.env.GEMINI_API_KEY;
    }
  }
});




