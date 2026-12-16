import { spawn } from 'child_process';
import https from 'https';
import { GoogleGenAI } from '@google/genai';
import type {
  AntennaId,
  BandId,
  DxClusterSpot,
  PropagationConditions,
  QthLocation,
  RadioMode,
  RemoteStation,
  RoamingAiQsoMessage,
  RoamingAiQsoStage,
  RoamingAiQsoTurnResponse,
  RoamingAiState,
} from '../types/radio';
import {
  calculateBearingDeg,
  evaluateBandCondition,
  evaluateVoacapPath,
  getBandSpec,
  haversineDistanceKm,
} from '../radio/physics';
import {
  evaluateRoamingAiLink,
  type RoamingAiLinkEvaluation,
} from '../radio/roamingAiLink';

export type OperatorGender = 'male' | 'female';

export const MALE_GEMINI_VOICES = ['Fenrir', 'Charon'] as const;
export const FEMALE_GEMINI_VOICES = ['Kore', 'Zephyr'] as const;

export interface RoamingAiOperatorProfile {
  id: string;
  callsign: string;
  operatorName: string;
  gender: OperatorGender;
  locationLabel: string;
  countryCode: string;
  countryName: string;
  qth: QthLocation;
  rig: string;
  rigSpoken: string;
  antennaId: AntennaId;
  antennaLabel: string;
  powerW: number;
  voiceName: string;
  accentLang: string;
  /** Pitch/formant scale used for backup TTS when Gemini TTS is unavailable (<0.82 = male, ~1.0 = female) */
  backupPitchRatio: number;
  preferredBands: BandId[];
  personality: string;
}

export const ROAMING_AI_STATION_ID = 'ai-roaming-operator';
export const DEFAULT_ROAM_INTERVAL_MS = 240_000; // 4 minutes between automatic band hops when idle
const QSO_IDLE_HOLD_MS = 180_000; // Hold current band for 3 minutes during an active QSO
const GEMINI_TEXT_MODEL = 'gemini-4-hydrogen';
const GEMINI_TRANSCRIBE_MODEL = 'gemini-3.5-transcribe';
const GEMINI_TTS_MODEL = 'gemini-3.8-flash-lite-tts';
const GEMINI_QUOTA_COOLDOWN_MS = 30 * 60 * 1000;
const GEMINI_TIMEOUT_COOLDOWN_MS = 3 * 60 * 1000;

export const ROAMING_AI_BAND_FREQUENCIES: Partial<Record<BandId, { frequencyHz: number; mode: RadioMode }>> = {
  '10m': { frequencyHz: 28_445_000, mode: 'USB' },
  '12m': { frequencyHz: 24_955_000, mode: 'USB' },
  '15m': { frequencyHz: 21_285_000, mode: 'USB' },
  '17m': { frequencyHz: 18_132_000, mode: 'USB' },
  '20m': { frequencyHz: 14_235_000, mode: 'USB' },
  '30m': { frequencyHz: 10_122_000, mode: 'CW' },
  '40m': { frequencyHz: 7_162_000, mode: 'LSB' },
  '80m': { frequencyHz: 3_792_000, mode: 'LSB' },
};

const ROAMABLE_BANDS: BandId[] = ['20m', '15m', '17m', '10m', '40m', '12m', '80m'];

export const ROAMING_AI_OPERATORS: RoamingAiOperatorProfile[] = [
  {
    id: 'ea5mcr',
    callsign: 'EA5MCR',
    operatorName: 'Carlos',
    gender: 'male',
    locationLabel: 'Valencia, Spain',
    countryCode: 'ES',
    countryName: 'Spain',
    qth: { lat: 39.4699, lon: -0.3763, grid: 'IM99' },
    rig: 'Icom IC-7610 · 100W',
    rigSpoken: 'an Icom IC-7610 at 100 watts',
    antennaId: 'optibeam93',
    antennaLabel: 'OptiBeam OB9-3 Yagi at 16m',
    powerW: 100,
    voiceName: 'Fenrir',
    accentLang: 'en-GB',
    backupPitchRatio: 0.56,
    preferredBands: ['20m', '15m', '17m', '40m', '10m'],
    personality: 'Warm Mediterranean DXer who loves greyline paths, homebrew antennas, and lively ragchews.',
  },
  {
    id: 'k6slw',
    callsign: 'K6SLW',
    operatorName: 'Sarah',
    gender: 'female',
    locationLabel: 'San Francisco, USA',
    countryCode: 'US',
    countryName: 'United States',
    qth: { lat: 37.7749, lon: -122.4194, grid: 'CM87' },
    rig: 'Elecraft K4D · 100W',
    rigSpoken: 'an Elecraft K4D at 100 watts',
    antennaId: 'steppir3',
    antennaLabel: '3-Element SteppIR Yagi',
    powerW: 100,
    voiceName: 'Kore',
    accentLang: 'en-US',
    backupPitchRatio: 1.02,
    preferredBands: ['20m', '15m', '10m', '12m', '40m'],
    personality: 'Enthusiastic Pacific coast operator active in POTA, SDR engineering, and trans-oceanic DX.',
  },
  {
    id: 'g4otb',
    callsign: 'G4OTB',
    operatorName: 'Oliver',
    gender: 'male',
    locationLabel: 'Bristol, United Kingdom',
    countryCode: 'GB',
    countryName: 'United Kingdom',
    qth: { lat: 51.4545, lon: -2.5879, grid: 'IO81' },
    rig: 'Yaesu FTDX101D · 100W',
    rigSpoken: 'a Yaesu FTDX101D at 100 watts',
    antennaId: 'hexbeam',
    antennaLabel: '5-Band Hexbeam at 12m',
    powerW: 100,
    voiceName: 'Charon',
    accentLang: 'en-GB',
    backupPitchRatio: 0.55,
    preferredBands: ['20m', '40m', '17m', '15m', '80m'],
    personality: 'Polite British HF ragchewer interested in CW keys, classic transceivers, and weather over the channel.',
  },
  {
    id: 'dl8hmk',
    callsign: 'DL8HMK',
    operatorName: 'Hannah',
    gender: 'female',
    locationLabel: 'Munich, Germany',
    countryCode: 'DE',
    countryName: 'Germany',
    qth: { lat: 48.1351, lon: 11.582, grid: 'JN58' },
    rig: 'Icom IC-7300 · 100W',
    rigSpoken: 'an Icom IC-7300 at 100 watts',
    antennaId: 'dipole',
    antennaLabel: 'Fan Dipole at 14m',
    powerW: 100,
    voiceName: 'Zephyr',
    accentLang: 'en-GB',
    backupPitchRatio: 1.01,
    preferredBands: ['40m', '20m', '80m', '17m', '15m'],
    personality: 'Alpine SOTA activator and HF experimenter who loves talking antennas, LiFePO4 batteries, and Europe/DX paths.',
  },
  {
    id: 'vk2lnr',
    callsign: 'VK2LNR',
    operatorName: 'Liam',
    gender: 'male',
    locationLabel: 'Sydney, Australia',
    countryCode: 'AU',
    countryName: 'Australia',
    qth: { lat: -33.8688, lon: 151.2093, grid: 'QF56' },
    rig: 'FlexRadio 6600 · 100W',
    rigSpoken: 'a Flex 6600 at 100 watts',
    antennaId: 'yagi5',
    antennaLabel: '5-Element Triband Yagi',
    powerW: 100,
    voiceName: 'Fenrir',
    accentLang: 'en-AU',
    backupPitchRatio: 0.57,
    preferredBands: ['20m', '15m', '10m', '17m', '40m'],
    personality: 'Friendly Australian long-path DX chaser who tracks solar flux and greyline openings closely.',
  },
  {
    id: 'py1sfr',
    callsign: 'PY1SFR',
    operatorName: 'Sofia',
    gender: 'female',
    locationLabel: 'Rio de Janeiro, Brazil',
    countryCode: 'BR',
    countryName: 'Brazil',
    qth: { lat: -22.9068, lon: -43.1729, grid: 'GG87' },
    rig: 'Icom IC-7610 · 100W',
    rigSpoken: 'an Icom IC-7610 at 100 watts',
    antennaId: 'hexbeam',
    antennaLabel: '6-Band Hexbeam over coastal roof',
    powerW: 100,
    voiceName: 'Kore',
    accentLang: 'en-US',
    backupPitchRatio: 1.03,
    preferredBands: ['10m', '15m', '12m', '17m', '20m'],
    personality: 'Energetic South American DX operator passionate about 10m and 15m openings and contest audio.',
  },
  {
    id: 'jh1knt',
    callsign: 'JH1KNT',
    operatorName: 'Kenji',
    gender: 'male',
    locationLabel: 'Tokyo, Japan',
    countryCode: 'JP',
    countryName: 'Japan',
    qth: { lat: 35.6762, lon: 139.6503, grid: 'PM95' },
    rig: 'Kenwood TS-890S · 100W',
    rigSpoken: 'a Kenwood TS-890S at 100 watts',
    antennaId: 'quad5',
    antennaLabel: '2-Element Cubical Quad',
    powerW: 100,
    voiceName: 'Charon',
    accentLang: 'en-US',
    backupPitchRatio: 0.55,
    preferredBands: ['15m', '20m', '10m', '17m', '40m'],
    personality: 'Courteous DX operator who enjoys concise signal reports, QRP builds, and CW/SSB crossovers.',
  },
  {
    id: 'zs6pvd',
    callsign: 'ZS6PVD',
    operatorName: 'Pieter',
    gender: 'male',
    locationLabel: 'Johannesburg, South Africa',
    countryCode: 'ZA',
    countryName: 'South Africa',
    qth: { lat: -26.2041, lon: 28.0473, grid: 'KG43' },
    rig: 'Yaesu FTDX10 · 100W',
    rigSpoken: 'a Yaesu FTDX10 at 100 watts',
    antennaId: 'yagi5',
    antennaLabel: '5-Element High-Band Yagi',
    powerW: 100,
    voiceName: 'Fenrir',
    accentLang: 'en-ZA',
    backupPitchRatio: 0.56,
    preferredBands: ['10m', '12m', '15m', '17m', '20m'],
    personality: 'Experienced African transequatorial propagation specialist who loves working north-south openings on high bands.',
  },
];

interface QsoSession {
  partnerCallsign: string;
  partnerName?: string;
  partnerRst?: string;
  partnerLocation?: string;
  operatorId: string;
  band: BandId;
  frequencyHz: number;
  mode: RadioMode;
  stage: RoamingAiQsoStage;
  rstGivenToUser: string;
  history: RoamingAiQsoMessage[];
  lastActivityAt: number;
}

const sessionsByPartner = new Map<string, QsoSession>();
const cqAudioCache = new Map<
  string,
  {
    text: string;
    cwText: string;
    audioBase64: string;
    audioMimeType: string;
    audioSource: 'gemini' | 'backup' | 'fallback';
  }
>();
let activeOperatorIdx = 0;
let activeState: RoamingAiState | null = null;
let lastQsoActivityAt = 0;

// Separate fast-fail quota cooldowns so rate-limited Gemini endpoints NEVER stall QSO comebacks
let geminiTextBlockedUntilMs = 0;
let geminiTranscribeBlockedUntilMs = 0;
let geminiTtsBlockedUntilMs = 0;

let cachedApiKey: string | null = null;
let cachedAiClient: GoogleGenAI | null = null;
let cachedAudioAiClient: GoogleGenAI | null = null;

function nowUtcLabel(): string {
  return new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

function getApiKey(): string | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  return key && key.length > 0 ? key : null;
}

function getGenAiClient(): GoogleGenAI | null {
  const apiKey = getApiKey();
  if (!apiKey) return null;
  if (cachedAiClient && cachedApiKey === apiKey) return cachedAiClient;
  cachedApiKey = apiKey;
  cachedAiClient = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  cachedAudioAiClient = new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  return cachedAiClient;
}

function getAudioGenAiClient(): GoogleGenAI | null {
  getGenAiClient();
  return cachedAudioAiClient;
}

function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  return (
    msg.includes('429') ||
    lower.includes('rate limit') ||
    lower.includes('quota') ||
    lower.includes('resource_exhausted')
  );
}

function encodePcm16ToWav(pcmBuffer: Buffer, sampleRate = 24000, numChannels = 1): Buffer {
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = pcmBuffer.length;
  const header = Buffer.alloc(44);

  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(dataSize, 40);

  return Buffer.concat([header, pcmBuffer]);
}

function splitTextForTtsChunks(text: string, maxLen = 175): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];
  const sentences = normalized.split(/(?<=[.!?])\s+/);
  const chunks: string[] = [];
  let current = '';

  const pushOversized = (segment: string) => {
    const words = segment.split(/\s+/);
    let part = '';
    for (const word of words) {
      const next = part ? `${part} ${word}` : word;
      if (next.length > maxLen && part) {
        chunks.push(part);
        part = word;
      } else {
        part = next;
      }
    }
    if (part) chunks.push(part);
  };

  for (const sentence of sentences) {
    if (sentence.length > maxLen) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      pushOversized(sentence);
      continue;
    }
    const candidate = current ? `${current} ${sentence}` : sentence;
    if (candidate.length > maxLen && current) {
      chunks.push(current);
      current = sentence;
    } else {
      current = candidate;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function fetchBackupTtsChunk(chunkText: string, lang = 'en-US'): Promise<Buffer> {
  const url = `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(
    chunkText
  )}&tl=${encodeURIComponent(lang)}&client=tw-ob`;

  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; AuroraSDR/1.0)',
          Accept: 'audio/mpeg, audio/*;q=0.9',
        },
        timeout: 4500,
      },
      (res) => {
        if ((res.statusCode ?? 0) >= 400) {
          res.resume();
          reject(new Error(`Backup TTS HTTP ${res.statusCode}`));
          return;
        }
        const parts: Buffer[] = [];
        res.on('data', (chunk) => {
          parts.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        res.on('end', () => {
          const buf = Buffer.concat(parts);
          if (buf.length < 256) {
            reject(new Error('Backup TTS returned empty audio.'));
            return;
          }
          resolve(buf);
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error('Backup TTS request timed out'));
    });
  });
}

function runFfmpegToPcm16(mp3Buffer: Buffer, filterGraph: string): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const ff = spawn('ffmpeg', [
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'mp3',
      '-i',
      'pipe:0',
      '-af',
      filterGraph,
      '-ac',
      '1',
      '-ar',
      '16000',
      '-f',
      's16le',
      'pipe:1',
    ]);

    const chunks: Buffer[] = [];
    const timer = setTimeout(() => {
      try {
        ff.kill('SIGKILL');
      } catch {
        // Ignore kill error
      }
      resolve(null);
    }, 4000);

    ff.stdout.on('data', (d) => chunks.push(Buffer.isBuffer(d) ? d : Buffer.from(d)));
    ff.on('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
    ff.on('close', (code) => {
      clearTimeout(timer);
      const out = Buffer.concat(chunks);
      if (code === 0 && out.length > 512) {
        resolve(out);
      } else {
        resolve(null);
      }
    });
    ff.stdin.on('error', () => {
      // Ignore EPIPE
    });
    ff.stdin.end(mp3Buffer);
  });
}

/**
 * Converts backup TTS audio into an unmistakable adult male voice (when gender === 'male', ~108-124 Hz F0)
 * or bright natural female voice (when gender === 'female', ~205-225 Hz F0), outputting a clean
 * standards-compliant 16 kHz mono RIFF WAV with exact RIFF & data chunk sizes.
 */
export async function shapeBackupVoiceGenderWithFfmpeg(
  mp3Buffer: Buffer,
  gender: OperatorGender,
  pitchRatio = 0.58
): Promise<{ buffer: Buffer; mimeType: string }> {
  // translate_tts is naturally an adult female voice (~195-215 Hz); keep female operators bright & natural
  if (gender === 'female') {
    const femRatio = Math.max(1.0, Math.min(1.05, pitchRatio));
    if (femRatio > 1.005) {
      const femGraph = `aresample=16000,rubberband=pitch=${femRatio.toFixed(3)}:formant=preserved:pitchq=quality:transients=smooth:detector=soft:smoothing=on,equalizer=f=2400:t=q:w=1.2:g=1.5`;
      const pcm = await runFfmpegToPcm16(mp3Buffer, femGraph);
      if (pcm) {
        return { buffer: encodePcm16ToWav(pcm, 16000, 1), mimeType: 'audio/wav' };
      }
    }
    const cleanPcm = await runFfmpegToPcm16(mp3Buffer, 'aresample=16000');
    if (cleanPcm) {
      return { buffer: encodePcm16ToWav(cleanPcm, 16000, 1), mimeType: 'audio/wav' };
    }
    return { buffer: mp3Buffer, mimeType: 'audio/mpeg' };
  }

  // Male operator: high-quality smooth pitch & vocal-tract formant shaping into warm natural male baritone (~118-130 Hz)
  const clampedRatio = Math.max(0.56, Math.min(0.65, pitchRatio));
  const rubberbandGraph = [
    'aresample=16000',
    `rubberband=pitch=${clampedRatio.toFixed(3)}:formant=shifted:pitchq=quality:transients=smooth:detector=soft:smoothing=on`,
    'equalizer=f=125:t=q:w=1.2:g=3.5',
    'equalizer=f=3400:t=q:w=1.2:g=-2.5',
  ].join(',');

  const rbPcm = await runFfmpegToPcm16(mp3Buffer, rubberbandGraph);
  if (rbPcm) {
    return { buffer: encodePcm16ToWav(rbPcm, 16000, 1), mimeType: 'audio/wav' };
  }

  // Secondary male formant/pitch shifter (never leak raw female MP3 for a male operator)
  const tempoComp = (1 / clampedRatio).toFixed(4);
  const asetrateGraph = [
    'aresample=16000',
    `asetrate=16000*${clampedRatio.toFixed(3)}`,
    'aresample=16000',
    `atempo=${tempoComp}`,
    'equalizer=f=125:t=q:w=1.2:g=3.5',
    'equalizer=f=3400:t=q:w=1.2:g=-2.5',
  ].join(',');

  const fallbackPcm = await runFfmpegToPcm16(mp3Buffer, asetrateGraph);
  if (fallbackPcm) {
    return { buffer: encodePcm16ToWav(fallbackPcm, 16000, 1), mimeType: 'audio/wav' };
  }

  return { buffer: synthesizeFallbackSsbVoiceWav(3.2, 'male'), mimeType: 'audio/wav' };
}

export function measureWavMedianF0Hz(wavBuf: Buffer): number {
  if (wavBuf.length < 1600 || wavBuf.subarray(0, 4).toString('ascii') !== 'RIFF') return 0;
  const sampleRate = wavBuf.readUInt32LE(24);
  if (!sampleRate || sampleRate < 8000 || sampleRate > 48000) return 0;
  const pcm = wavBuf.subarray(44);
  const numSamples = Math.min(sampleRate * 3, Math.floor(pcm.length / 2));
  const samples = new Float32Array(numSamples);
  for (let i = 0; i < numSamples; i++) {
    samples[i] = pcm.readInt16LE(i * 2) / 32768;
  }

  const winSize = Math.floor(sampleRate * 0.04);
  const hop = Math.floor(sampleRate * 0.025);
  const minLag = Math.floor(sampleRate / 320);
  const maxLag = Math.floor(sampleRate / 70);
  const f0s: number[] = [];

  for (let start = 0; start + winSize < numSamples; start += hop) {
    let energy = 0;
    for (let i = 0; i < winSize; i++) {
      const s = samples[start + i];
      energy += s * s;
    }
    if (Math.sqrt(energy / winSize) < 0.025) continue;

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
  if (f0s.length === 0) return 0;
  f0s.sort((a, b) => a - b);
  return f0s[Math.floor(f0s.length / 2)];
}

function runFfmpegWavToPcm16(wavBuffer: Buffer, filterGraph: string): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const ff = spawn(
      'ffmpeg',
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'wav',
        '-i',
        'pipe:0',
        '-af',
        filterGraph,
        '-ac',
        '1',
        '-ar',
        '16000',
        '-f',
        's16le',
        'pipe:1',
      ],
      { stdio: ['pipe', 'pipe', 'pipe'] }
    );
    const outChunks: Buffer[] = [];
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          ff.kill('SIGKILL');
        } catch {
          // Ignore kill errors
        }
        resolve(null);
      }
    }, 3500);

    ff.stdout.on('data', (chunk: Buffer) => outChunks.push(chunk));
    ff.on('error', () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(null);
      }
    });
    ff.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const out = Buffer.concat(outChunks);
      resolve(code === 0 && out.length > 320 ? out : null);
    });
    ff.stdin.on('error', () => {});
    ff.stdin.end(wavBuffer);
  });
}

/**
 * Verifies that any synthesized WAV (including Gemini TTS) matches the operator's gender register.
 * If a male operator's WAV measures too high (>155 Hz) or a female operator's WAV measures too low
 * (<165 Hz), shifts both pitch and formants into the unmistakable target gender register.
 */
export async function ensureWavMatchesOperatorGender(
  wavBuf: Buffer,
  gender: OperatorGender
): Promise<Buffer> {
  const f0 = measureWavMedianF0Hz(wavBuf);
  if (f0 <= 0) return wavBuf;

  if (gender === 'male' && f0 > 155) {
    const ratio = Math.max(0.56, Math.min(0.76, 120 / f0));
    const graph = `aresample=16000,rubberband=pitch=${ratio.toFixed(3)}:formant=shifted:pitchq=quality:transients=smooth:detector=soft:smoothing=on,equalizer=f=125:t=q:w=1.2:g=3.5,equalizer=f=3400:t=q:w=1.2:g=-2.5`;
    const pcm = await runFfmpegWavToPcm16(wavBuf, graph);
    if (pcm) return encodePcm16ToWav(pcm, 16000, 1);
  } else if (gender === 'female' && f0 < 165) {
    const ratio = Math.max(1.25, Math.min(1.85, 212 / f0));
    const graph = `aresample=16000,rubberband=pitch=${ratio.toFixed(3)}:formant=shifted:pitchq=quality:transients=smooth:detector=soft:smoothing=on,equalizer=f=2400:t=q:w=1.2:g=1.5`;
    const pcm = await runFfmpegWavToPcm16(wavBuf, graph);
    if (pcm) return encodePcm16ToWav(pcm, 16000, 1);
  }
  return wavBuf;
}

async function synthesizeBackupVoiceAudio(
  text: string,
  operator: RoamingAiOperatorProfile
): Promise<{ audioBase64: string; audioMimeType: string; audioSource: 'backup' }> {
  const chunks = splitTextForTtsChunks(text, 175).slice(0, 6);
  const translateLang = operator.accentLang === 'en-ZA' ? 'en-GB' : operator.accentLang;
  // Fetch all chunks in parallel for fast comebacks
  const buffers = await Promise.all(
    chunks.map((chunk) => fetchBackupTtsChunk(chunk, translateLang))
  );
  const combinedMp3 = Buffer.concat(buffers);
  const shaped = await shapeBackupVoiceGenderWithFfmpeg(
    combinedMp3,
    operator.gender,
    operator.backupPitchRatio
  );
  return {
    audioBase64: shaped.buffer.toString('base64'),
    audioMimeType: shaped.mimeType,
    audioSource: 'backup',
  };
}

function synthesizeFallbackSsbVoiceWav(durationSec = 3, gender: OperatorGender = 'male'): Buffer {
  const sampleRate = 16000;
  const totalSamples = Math.max(sampleRate, Math.floor(sampleRate * durationSec));
  const pcm = Buffer.alloc(totalSamples * 2);
  let phase1 = 0;
  let phase2 = 0;
  const baseF0 = gender === 'male' ? 118 : 212;
  const baseF2 = gender === 'male' ? 520 : 880;
  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const syllEnv = 0.45 + 0.55 * Math.max(0, Math.sin(2 * Math.PI * 3.5 * t));
    const f1 = baseF0 + 18 * Math.sin(2 * Math.PI * 1.1 * t);
    const f2 = baseF2 + 150 * Math.sin(2 * Math.PI * 2.5 * t);
    phase1 += (2 * Math.PI * f1) / sampleRate;
    phase2 += (2 * Math.PI * f2) / sampleRate;
    const sample = (Math.sin(phase1) * 0.45 + Math.sin(phase2) * 0.3) * syllEnv * 0.35;
    pcm.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(sample * 32767))), i * 2);
  }
  return encodePcm16ToWav(pcm, sampleRate, 1);
}

function prepareSpokenRadioText(text: string): string {
  return text
    .replace(/[*_`#]/g, '')
    .replace(/\s*·\s*/g, ', ')
    // Space out amateur callsigns & 4-char Maidenhead grids so voices pronounce each character naturally
    .replace(/\b([A-Z]{1,2}\d[A-Z]{2,3})\b/g, (m) => m.split('').join(' '))
    .replace(/\b([A-R]{2}\d{2})\b/g, (m) => m.split('').join(' '))
    .replace(/\bCQ\b/g, 'C Q')
    .replace(/\bDX\b/g, 'D X')
    .replace(/\bQSO\b/g, 'Q S O')
    .replace(/\bQTH\b/g, 'Q T H')
    .replace(/\b599\b/g, 'five nine nine')
    .replace(/\b59\b/g, 'five nine')
    .replace(/\b58\b/g, 'five eight')
    .replace(/\b57\b/g, 'five seven')
    .replace(/\b56\b/g, 'five six')
    .replace(/\b55\b/g, 'five five')
    .replace(/\b73s?\b/gi, 'seventy three')
    .replace(/\s+/g, ' ')
    .trim();
}

async function synthesizeRoamingAiSpeech(
  text: string,
  operator: RoamingAiOperatorProfile
): Promise<{ audioBase64: string; audioMimeType: string; audioSource: 'gemini' | 'backup' | 'fallback' }> {
  const spokenText = prepareSpokenRadioText(text);
  const audioAi = getAudioGenAiClient();

  if (audioAi && Date.now() >= geminiTtsBlockedUntilMs) {
    try {
      const genderStyle =
        operator.gender === 'male'
          ? `Warm, natural adult male amateur radio HF SSB operator named ${operator.operatorName} (${operator.callsign} from ${operator.locationLabel}) speaking conversationally on air.`
          : `Warm, natural adult female amateur radio HF SSB operator named ${operator.operatorName} (${operator.callsign} from ${operator.locationLabel}) speaking conversationally on air.`;

      const geminiLang = operator.accentLang === 'en-ZA' ? 'en-GB' : operator.accentLang;
      const ttsPromise = audioAi.interactions.create({
        model: GEMINI_TTS_MODEL,
        input: [
          {
            type: 'text',
            text: spokenText,
            annotations: [
              {
                type: 'speech_metadata',
                style: genderStyle,
              },
            ],
          },
        ],
        generation_config: {
          speech_config: [
            {
              language: geminiLang,
              voice: operator.voiceName,
            },
          ],
        },
        response_format: { type: 'audio' },
        store: false,
      });

      // Always observe async SDK rejections so 429 cooldown activates immediately
      ttsPromise.catch((err) => {
        if (isQuotaError(err)) {
          geminiTtsBlockedUntilMs = Date.now() + GEMINI_QUOTA_COOLDOWN_MS;
        }
      });

      const interaction = await Promise.race([
        ttsPromise,
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Gemini TTS timeout')), 6000)
        ),
      ]);

      const base64Audio = interaction.output_audio?.data;
      if (base64Audio) {
        const rawBuf = Buffer.from(base64Audio, 'base64');
        const mime = interaction.output_audio?.mime_type ?? 'audio/wav';
        let wavBuf: Buffer;
        // Unary Gemini TTS returns a complete RIFF WAV file; never double-wrap it
        if (rawBuf.length >= 44 && rawBuf.subarray(0, 4).toString('ascii') === 'RIFF') {
          wavBuf = rawBuf;
        } else if (mime.includes('wav')) {
          wavBuf = rawBuf;
        } else {
          const rateMatch = mime.match(/rate=(\d+)/i);
          const sampleRate = rateMatch ? Number(rateMatch[1]) || 24000 : 24000;
          wavBuf = encodePcm16ToWav(rawBuf, sampleRate, 1);
        }
        const verified = await ensureWavMatchesOperatorGender(wavBuf, operator.gender);
        return {
          audioBase64: verified.toString('base64'),
          audioMimeType: 'audio/wav',
          audioSource: 'gemini',
        };
      }
    } catch (err) {
      if (isQuotaError(err)) {
        geminiTtsBlockedUntilMs = Date.now() + GEMINI_QUOTA_COOLDOWN_MS;
      } else {
        geminiTtsBlockedUntilMs = Date.now() + GEMINI_TIMEOUT_COOLDOWN_MS;
      }
    }
  }

  try {
    return await synthesizeBackupVoiceAudio(spokenText, operator);
  } catch {
    const wavBuf = synthesizeFallbackSsbVoiceWav(
      Math.min(6, Math.max(2.5, spokenText.length / 28)),
      operator.gender
    );
    return {
      audioBase64: wavBuf.toString('base64'),
      audioMimeType: 'audio/wav',
      audioSource: 'fallback',
    };
  }
}

export function deriveRstFromSnr(snrDb: number, mode: RadioMode): string {
  const isCw = mode === 'CW';
  const r = snrDb >= 4 ? 5 : snrDb >= -2 ? 4 : 3;
  const s =
    snrDb >= 24
      ? 9
      : snrDb >= 17
      ? 8
      : snrDb >= 12
      ? 7
      : snrDb >= 7
      ? 6
      : snrDb >= 2
      ? 5
      : snrDb >= -3
      ? 4
      : 3;
  return isCw ? `${r}${s}9` : `${r}${s}`;
}

export function selectBestOpenBandForRoam(
  propagation: PropagationConditions,
  excludeBand?: BandId,
  rxQth: QthLocation = { lat: 51.5, lon: -0.1, grid: 'IO91' }
): { band: BandId; ratingLabel: string; dr2wSnrDb: number } {
  const scored = ROAMABLE_BANDS.map((band) => {
    const cond = evaluateBandCondition(band, propagation, rxQth);
    const ratingScore =
      cond.rating === 'Excellent'
        ? 4
        : cond.rating === 'Good'
        ? 3
        : cond.rating === 'Fair'
        ? 2
        : cond.rating === 'Poor'
        ? 1
        : 0;
    return {
      band,
      ratingLabel: cond.rating,
      dr2wSnrDb: cond.dr2wSnrDb,
      score: ratingScore * 100 + cond.dr2wSnrDb + cond.reliabilityPct * 0.4,
    };
  }).sort((a, b) => b.score - a.score);

  const openChoices = scored.filter(
    (c) => c.ratingLabel === 'Excellent' || c.ratingLabel === 'Good' || c.ratingLabel === 'Fair'
  );
  const pool = openChoices.length > 0 ? openChoices : scored;
  const filtered = excludeBand && pool.length > 1 ? pool.filter((c) => c.band !== excludeBand) : pool;
  const pick = filtered[0] ?? pool[0];
  return {
    band: pick.band,
    ratingLabel: pick.ratingLabel,
    dr2wSnrDb: pick.dr2wSnrDb,
  };
}

function buildCqCallText(op: RoamingAiOperatorProfile, band: BandId, mode: RadioMode): string {
  const bandVoice = band.replace('m', ' meters');
  if (mode === 'CW') {
    return `CQ CQ DX DE ${op.callsign} ${op.callsign} PSE K`;
  }
  return `CQ DX, CQ ${bandVoice}. This is ${op.callsign}, ${op.operatorName} in ${op.locationLabel}, grid ${op.qth.grid}, calling CQ and standing by.`;
}

function buildStateFromOperator(
  op: RoamingAiOperatorProfile,
  band: BandId,
  frequencyHz: number,
  mode: RadioMode,
  propagation: PropagationConditions,
  options?: {
    status?: RoamingAiState['status'];
    qsoStage?: RoamingAiQsoStage;
    activePartnerCallsign?: string | null;
    nowMs?: number;
  }
): RoamingAiState {
  const nowMs = options?.nowMs ?? Date.now();
  const bandCond = evaluateBandCondition(band, propagation, op.qth);
  const station: RemoteStation = {
    id: ROAMING_AI_STATION_ID,
    callsign: op.callsign,
    serverId: 'global',
    groupId: 'open-hf',
    band,
    frequencyHz,
    mode,
    powerW: op.powerW,
    antennaId: op.antennaId,
    rotorHeadingDeg: 45,
    qth: op.qth,
    isTransmitting: options?.status === 'transmitting',
    isBeacon: false,
    lastActiveAt: nowMs,
    countryCode: op.countryCode,
    operatorType: 'HAM',
  };

  return {
    station,
    operatorId: op.id,
    operatorName: op.operatorName,
    operatorGender: op.gender,
    accentLang: op.accentLang,
    locationLabel: op.locationLabel,
    countryName: op.countryName,
    rig: op.rig,
    antennaLabel: op.antennaLabel,
    status: options?.status ?? 'calling_cq',
    qsoStage: options?.qsoStage ?? 'calling_cq',
    activePartnerCallsign: options?.activePartnerCallsign ?? null,
    lastCqText: buildCqCallText(op, band, mode),
    roamIntervalMs: DEFAULT_ROAM_INTERVAL_MS,
    nextRoamAtMs: nowMs + DEFAULT_ROAM_INTERVAL_MS,
    lastUpdatedUtc: nowUtcLabel(),
    bandRatingLabel: `${bandCond.rating} (+${bandCond.dr2wSnrDb} dB)`,
  };
}

export function getCurrentRoamingAiState(propagation: PropagationConditions): RoamingAiState {
  if (!activeState) {
    return roamToNextBand(propagation, { force: true }).state;
  }
  return activeState;
}

export function getActiveRoamingOperator(): RoamingAiOperatorProfile {
  return ROAMING_AI_OPERATORS[activeOperatorIdx % ROAMING_AI_OPERATORS.length];
}

export function setRoamingAiTransmitting(isTx: boolean): RoamingAiState | null {
  if (!activeState) return null;
  activeState = {
    ...activeState,
    status: isTx ? 'transmitting' : activeState.activePartnerCallsign ? 'in_qso' : 'calling_cq',
    station: {
      ...activeState.station,
      isTransmitting: isTx,
      lastActiveAt: Date.now(),
    },
  };
  return activeState;
}

export function buildRoamingAiClusterSpot(state: RoamingAiState): DxClusterSpot {
  return {
    id: `spot-roaming-ai-${Date.now()}`,
    spotter: 'DR2W-AI',
    dxCall: state.station.callsign,
    band: state.station.band,
    frequencyHz: state.station.frequencyHz,
    mode: state.station.mode,
    comment: `Roaming AI DX · ${state.operatorName} (${state.locationLabel}) CQ`,
    grid: state.station.qth.grid,
    serverId: 'global',
    groupId: 'open-hf',
    timestampUtc: nowUtcLabel(),
    createdAt: Date.now(),
  };
}

export function prewarmRoamingAiCqAudio(propagation: PropagationConditions): void {
  void generateRoamingAiCqAudio(propagation).catch(() => {
    // Non-fatal background warmup
  });
}

export interface ReachableRoamingCandidate {
  index: number;
  op: RoamingAiOperatorProfile;
  link: RoamingAiLinkEvaluation;
  bearingDeg: number;
}

export function findReachableRoamingOperators(params: {
  band: BandId;
  frequencyHz: number;
  mode: RadioMode;
  userQth: QthLocation;
  userAntennaId: AntennaId;
  userRotorHeadingDeg: number;
  userPowerW?: number;
  userSwr?: number;
  propagation: PropagationConditions;
}): {
  reachable: ReachableRoamingCandidate[];
  openOnBandAnyHeading: Array<{ op: RoamingAiOperatorProfile; bearingDeg: number; snrDb: number }>;
  openBandsHint: BandId[];
} {
  const {
    band,
    frequencyHz,
    mode,
    userQth,
    userAntennaId,
    userRotorHeadingDeg,
    userPowerW = 100,
    userSwr,
    propagation,
  } = params;

  const reachable: ReachableRoamingCandidate[] = [];
  const openOnBandAnyHeading: Array<{ op: RoamingAiOperatorProfile; bearingDeg: number; snrDb: number }> = [];

  for (let idx = 0; idx < ROAMING_AI_OPERATORS.length; idx++) {
    const op = ROAMING_AI_OPERATORS[idx];
    const bearingDeg = calculateBearingDeg(userQth, op.qth);
    const probeStation: RemoteStation = {
      id: ROAMING_AI_STATION_ID,
      callsign: op.callsign,
      band,
      frequencyHz,
      mode,
      powerW: op.powerW,
      antennaId: op.antennaId,
      rotorHeadingDeg: calculateBearingDeg(op.qth, userQth),
      qth: op.qth,
      isTransmitting: true,
      lastActiveAt: Date.now(),
      isBeacon: false,
      serverId: 'global',
      groupId: 'open-hf',
    };

    const link = evaluateRoamingAiLink({
      station: probeStation,
      userQth,
      rxBand: band,
      rxFrequencyHz: frequencyHz,
      rxMode: mode,
      userAntennaId,
      userRotorHeadingDeg,
      userPowerW,
      userSwr,
      conditions: propagation,
    });

    if (link.twoWayOpen) {
      reachable.push({ index: idx, op, link, bearingDeg });
    }

    // Also check if this operator's path IS open on this band if the user rotates their antenna onto bearingDeg
    const onBeamLink =
      link.beamLossDb > 1
        ? evaluateRoamingAiLink({
            station: probeStation,
            userQth,
            rxBand: band,
            rxFrequencyHz: frequencyHz,
            rxMode: mode,
            userAntennaId,
            userRotorHeadingDeg: bearingDeg,
            userPowerW,
            userSwr,
            conditions: propagation,
          })
        : link;
    if (onBeamLink.twoWayOpen) {
      openOnBandAnyHeading.push({ op, bearingDeg, snrDb: onBeamLink.rxEval.snrDb });
    }
  }

  reachable.sort(
    (a, b) =>
      b.link.txEval.snrDb +
      b.link.rxEval.snrDb -
      b.link.beamLossDb * 2.5 -
      (a.link.txEval.snrDb + a.link.rxEval.snrDb - a.link.beamLossDb * 2.5)
  );
  openOnBandAnyHeading.sort((a, b) => b.snrDb - a.snrDb);

  const openBandsHint: BandId[] = [];
  if (reachable.length === 0) {
    for (const candidateBand of ROAMABLE_BANDS) {
      if (candidateBand === band) continue;
      const preset = ROAMING_AI_BAND_FREQUENCIES[candidateBand];
      if (!preset) continue;
      const anyOpen = ROAMING_AI_OPERATORS.some((op) => {
        const b = calculateBearingDeg(userQth, op.qth);
        const st: RemoteStation = {
          id: ROAMING_AI_STATION_ID,
          callsign: op.callsign,
          band: candidateBand,
          frequencyHz: preset.frequencyHz,
          mode: preset.mode,
          powerW: op.powerW,
          antennaId: op.antennaId,
          rotorHeadingDeg: calculateBearingDeg(op.qth, userQth),
          qth: op.qth,
          isTransmitting: true,
          lastActiveAt: Date.now(),
          isBeacon: false,
          serverId: 'global',
          groupId: 'open-hf',
        };
        const ev = evaluateRoamingAiLink({
          station: st,
          userQth,
          rxBand: candidateBand,
          rxFrequencyHz: preset.frequencyHz,
          rxMode: preset.mode,
          userAntennaId,
          userRotorHeadingDeg: b,
          userPowerW,
          conditions: propagation,
        });
        return ev.twoWayOpen;
      });
      if (anyOpen) openBandsHint.push(candidateBand);
    }
  }

  return { reachable, openOnBandAnyHeading, openBandsHint };
}

export function roamToNextBand(
  propagation: PropagationConditions,
  options?: {
    force?: boolean;
    preferredBand?: BandId;
    nowMs?: number;
    userQth?: QthLocation;
    userAntennaId?: AntennaId;
    userRotorHeadingDeg?: number;
  }
): { state: RoamingAiState; roamed: boolean; spot: DxClusterSpot } {
  const nowMs = options?.nowMs ?? Date.now();
  if (
    !options?.force &&
    activeState &&
    activeState.activePartnerCallsign &&
    activeState.qsoStage !== 'complete' &&
    nowMs - lastQsoActivityAt < QSO_IDLE_HOLD_MS
  ) {
    return {
      state: activeState,
      roamed: false,
      spot: buildRoamingAiClusterSpot(activeState),
    };
  }

  // Strictly round-robin across all 8 operators (alternating male/female) so no operator is ever skipped
  const nextIdx = (activeOperatorIdx + 1) % ROAMING_AI_OPERATORS.length;
  activeOperatorIdx = nextIdx;
  const op = ROAMING_AI_OPERATORS[activeOperatorIdx];

  const prevBand = activeState?.station.band;
  let targetBand: BandId;
  if (options?.preferredBand) {
    targetBand = options.preferredBand;
  } else if (options?.userQth) {
    // Score this operator's bands by actual live propagation path to the user's QTH
    const userQth = options.userQth;
    const bearingToOp = calculateBearingDeg(userQth, op.qth);
    const antId: AntennaId = options.userAntennaId ?? 'yagi5';
    const candidateBands = Array.from(new Set<BandId>([...op.preferredBands, ...ROAMABLE_BANDS]));
    const scored = candidateBands
      .map((band) => {
        const preset = ROAMING_AI_BAND_FREQUENCIES[band] ?? {
          frequencyHz: getBandSpec(band).defaultHz,
          mode: (band === '40m' || band === '80m' ? 'LSB' : 'USB') as RadioMode,
        };
        const st: RemoteStation = {
          id: ROAMING_AI_STATION_ID,
          callsign: op.callsign,
          band,
          frequencyHz: preset.frequencyHz,
          mode: preset.mode,
          powerW: op.powerW,
          antennaId: op.antennaId,
          rotorHeadingDeg: calculateBearingDeg(op.qth, userQth),
          qth: op.qth,
          isTransmitting: true,
          lastActiveAt: nowMs,
          isBeacon: false,
          serverId: 'global',
          groupId: 'open-hf',
        };
        const link = evaluateRoamingAiLink({
          station: st,
          userQth,
          rxBand: band,
          rxFrequencyHz: preset.frequencyHz,
          rxMode: preset.mode,
          userAntennaId: antId,
          userRotorHeadingDeg: bearingToOp,
          userPowerW: 100,
          conditions: propagation,
        });
        const prefBonus = op.preferredBands.includes(band) ? 8 : 0;
        const score =
          (link.twoWayOpen ? 80 : 0) +
          (link.rxEval.propagationOpen ? 35 : 0) +
          link.rxEval.snrDb +
          prefBonus;
        return { band, score };
      })
      .sort((a, b) => b.score - a.score);
    const diffBand = scored.filter((c) => c.band !== prevBand);
    targetBand = diffBand[0]?.band ?? scored[0]?.band ?? selectBestOpenBandForRoam(propagation, prevBand).band;
  } else {
    // Prefer the strongest open DR2W band that this operator enjoys, different from prevBand
    const scoredPreferred = op.preferredBands
      .map((band) => {
        const cond = evaluateBandCondition(band, propagation, op.qth);
        const isOpen = cond.rating !== 'Poor' && cond.rating !== 'Aurora';
        return { band, score: cond.dr2wSnrDb + cond.reliabilityPct * 0.5 + (isOpen ? 35 : 0) };
      })
      .sort((a, b) => b.score - a.score);
    const diffPreferred = scoredPreferred.filter((c) => c.band !== prevBand);
    targetBand =
      diffPreferred[0]?.band ??
      selectBestOpenBandForRoam(propagation, prevBand).band;
  }

  const targetSpec = getBandSpec(targetBand);
  const preset = ROAMING_AI_BAND_FREQUENCIES[targetBand] ?? {
    frequencyHz: targetSpec.defaultHz,
    mode: (targetBand === '40m' || targetBand === '80m' ? 'LSB' : 'USB') as RadioMode,
  };

  const jitterHz = (nextIdx * 1000) % 4000;
  const freqHz = Math.min(targetSpec.maxHz - 5000, preset.frequencyHz + jitterHz);

  activeState = buildStateFromOperator(op, targetBand, freqHz, preset.mode, propagation, {
    status: 'calling_cq',
    qsoStage: 'calling_cq',
    activePartnerCallsign: null,
    nowMs,
  });

  return {
    state: activeState,
    roamed: true,
    spot: buildRoamingAiClusterSpot(activeState),
  };
}

export function summonRoamingAiToFrequency(params: {
  band: BandId;
  frequencyHz: number;
  mode?: RadioMode;
  userCallsign?: string;
  userQth?: QthLocation;
  userAntennaId?: AntennaId;
  userRotorHeadingDeg?: number;
  userPowerW?: number;
  userSwr?: number;
  propagation: PropagationConditions;
}): {
  state: RoamingAiState;
  spot: DxClusterSpot;
  reachable: boolean;
  noCopyReason?: string;
  recommendedBearingDeg?: number;
  openBandsHint?: BandId[];
} {
  const { band, frequencyHz, userCallsign, userQth, userAntennaId, userRotorHeadingDeg, userPowerW, userSwr, propagation } =
    params;
  const bandSpec = getBandSpec(band);
  const clampedFreq = Math.max(bandSpec.minHz, Math.min(bandSpec.maxHz, Math.round(frequencyHz)));
  const resolvedMode: RadioMode =
    params.mode === 'CW' || params.mode === 'USB' || params.mode === 'LSB' || params.mode === 'FT8' || params.mode === 'RTTY'
      ? params.mode
      : band === '40m' || band === '80m' || band === '160m'
      ? 'LSB'
      : 'USB';

  const alreadyHere =
    Boolean(activeState) &&
    activeState!.station.band === band &&
    Math.abs(activeState!.station.frequencyHz - clampedFreq) <= 3000;

  let chosenIdx = activeOperatorIdx % ROAMING_AI_OPERATORS.length;

  // Enforce antenna direction & live propagation whenever user antenna & QTH are provided
  if (userQth && userAntennaId) {
    const heading = typeof userRotorHeadingDeg === 'number' && Number.isFinite(userRotorHeadingDeg)
      ? userRotorHeadingDeg
      : 0;
    const scan = findReachableRoamingOperators({
      band,
      frequencyHz: clampedFreq,
      mode: resolvedMode,
      userQth,
      userAntennaId,
      userRotorHeadingDeg: heading,
      userPowerW: userPowerW ?? 100,
      userSwr,
      propagation,
    });

    if (scan.reachable.length === 0) {
      const current = getCurrentRoamingAiState(propagation);
      let noCopyReason: string;
      let recommendedBearingDeg: number | undefined;
      if (scan.openOnBandAnyHeading.length > 0) {
        const top = scan.openOnBandAnyHeading.slice(0, 2);
        recommendedBearingDeg = Math.round(top[0].bearingDeg);
        const pathList = top
          .map((t) => `${t.op.callsign} at ${Math.round(t.bearingDeg)}°`)
          .join(' or ');
        noCopyReason = `No roaming operator copied your call on ${band} at heading ${Math.round(heading)}° — open paths are toward ${pathList}. Rotate your antenna beam toward an open heading.`;
      } else {
        const openHint =
          scan.openBandsHint.length > 0
            ? ` Open bands from ${userQth.grid} right now: ${scan.openBandsHint.join(', ')}.`
            : '';
        noCopyReason = `No roaming operator copied on ${band} — ionospheric propagation on ${band} is closed from ${userQth.grid}.${openHint}`;
      }
      return {
        state: current,
        spot: buildRoamingAiClusterSpot(current),
        reachable: false,
        noCopyReason,
        recommendedBearingDeg,
        openBandsHint: scan.openBandsHint,
      };
    }

    // Prefer an aligned reachable operator; if already on this channel and another operator is also in the beam, rotate
    const alternate = alreadyHere
      ? scan.reachable.find((c) => c.index !== activeOperatorIdx)
      : undefined;
    chosenIdx = (alternate ?? scan.reachable[0]).index;
    activeOperatorIdx = chosenIdx;
  } else if (alreadyHere) {
    activeOperatorIdx = (activeOperatorIdx + 1) % ROAMING_AI_OPERATORS.length;
    chosenIdx = activeOperatorIdx;
  }

  const op = ROAMING_AI_OPERATORS[chosenIdx];
  const partner = userCallsign ? userCallsign.toUpperCase().replace(/[^A-Z0-9/]/g, '').slice(0, 12) : null;

  if (partner) {
    sessionsByPartner.delete(partner);
  }

  activeState = buildStateFromOperator(op, band, clampedFreq, resolvedMode, propagation, {
    status: partner ? 'in_qso' : 'calling_cq',
    qsoStage: 'calling_cq',
    activePartnerCallsign: partner,
    nowMs: Date.now(),
  });
  lastQsoActivityAt = Date.now();

  return {
    state: activeState,
    spot: buildRoamingAiClusterSpot(activeState),
    reachable: true,
  };
}

export function resetRoamingAiSession(userCallsign: string, propagation: PropagationConditions): RoamingAiState {
  const cleanCall = userCallsign.toUpperCase().replace(/[^A-Z0-9/]/g, '').slice(0, 12) || 'OPERATOR';
  sessionsByPartner.delete(cleanCall);
  const current = getCurrentRoamingAiState(propagation);
  activeState = {
    ...current,
    status: 'calling_cq',
    qsoStage: 'calling_cq',
    activePartnerCallsign: null,
    lastUpdatedUtc: nowUtcLabel(),
  };
  return activeState;
}

export async function generateRoamingAiCqAudio(
  propagation: PropagationConditions
): Promise<{
  text: string;
  cwText: string;
  audioBase64: string;
  audioMimeType: string;
  audioSource: 'gemini' | 'backup' | 'fallback';
  state: RoamingAiState;
}> {
  const state = getCurrentRoamingAiState(propagation);
  const op = getActiveRoamingOperator();
  const cacheKey = `${op.id}:${state.station.band}:${state.station.mode}`;
  const cached = cqAudioCache.get(cacheKey);
  if (cached) {
    return { ...cached, state };
  }

  const text = buildCqCallText(op, state.station.band, state.station.mode);
  const cwText = `CQ CQ DX DE ${op.callsign} ${op.callsign} PSE K`;
  const speech = await synthesizeRoamingAiSpeech(text, op);
  const entry = {
    text,
    cwText,
    audioBase64: speech.audioBase64,
    audioMimeType: speech.audioMimeType,
    audioSource: speech.audioSource,
  };
  cqAudioCache.set(cacheKey, entry);
  if (cqAudioCache.size > 16) {
    const firstKey = cqAudioCache.keys().next().value;
    if (firstKey) cqAudioCache.delete(firstKey);
  }
  return { ...entry, state };
}

export async function transcribeUserPttAudio(
  audioBase64: string,
  mimeType = 'audio/wav'
): Promise<string> {
  const audioAi = getAudioGenAiClient();
  if (!audioAi || !audioBase64 || Date.now() < geminiTranscribeBlockedUntilMs) return '';

  try {
    const transcribePromise = audioAi.interactions.create({
      model: GEMINI_TRANSCRIBE_MODEL,
      input: [
        {
          type: 'text',
          text: 'Transcribe this short amateur radio HF voice transmission verbatim. Preserve callsigns, signal reports like 59, grid squares, names, and Q-codes like QTH, QSL, 73. Output only the spoken words.',
        },
        {
          type: 'audio',
          data: audioBase64,
          mime_type: mimeType,
        },
      ],
      store: false,
    });

    transcribePromise.catch((err) => {
      if (isQuotaError(err)) {
        geminiTranscribeBlockedUntilMs = Date.now() + GEMINI_QUOTA_COOLDOWN_MS;
      }
    });

    const interaction = await Promise.race([
      transcribePromise,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Gemini transcription timeout')), 2200)
      ),
    ]);

    const textOut = typeof interaction.output_text === 'string' ? interaction.output_text : '';
    return textOut.trim().slice(0, 400);
  } catch (err) {
    if (isQuotaError(err)) {
      geminiTranscribeBlockedUntilMs = Date.now() + GEMINI_QUOTA_COOLDOWN_MS;
    } else {
      geminiTranscribeBlockedUntilMs = Date.now() + GEMINI_TIMEOUT_COOLDOWN_MS;
    }
    return '';
  }
}

export interface RoamingAiQsoTurnRequest {
  userCallsign: string;
  userName?: string;
  userQth: QthLocation;
  userMessage?: string;
  userAudioBase64?: string;
  userAudioMimeType?: string;
  band: BandId;
  frequencyHz: number;
  mode: RadioMode;
  userPowerW?: number;
  userAntennaId?: AntennaId;
  userRotorHeadingDeg?: number;
  userSwr?: number;
  userAntennaName?: string;
  snrDb?: number;
  propagation: PropagationConditions;
  resetSession?: boolean;
  autoSummonToFreq?: boolean;
}

function detectSignOffIntent(text: string): boolean {
  return /\b(73|73s|seventy[- ]?three|clear|qrt|sk|goodbye|bye for now|thanks for the (qso|contact)|good dx|pull the big switch)\b/i.test(
    text
  );
}

function extractUserDetails(text: string): {
  name?: string;
  rst?: string;
  location?: string;
  mentionsAntenna: boolean;
  mentionsPower: boolean;
  mentionsWeather: boolean;
  mentionsPortable: boolean;
  mentionsProp: boolean;
  mentionsRig: boolean;
} {
  const nameMatch = text.match(
    /\b(?:(?:my\s+)?(?:name|handle|op)(?:\s+here)?\s+is|i'm|i am|this is)\s+([A-Z][a-z]{2,15})\b/i
  );
  const rawName = nameMatch?.[1];
  const ignoredWords = new Set(['calling', 'running', 'using', 'testing', 'listening', 'portable', 'mobile', 'here', 'from']);
  const name = rawName && !ignoredWords.has(rawName.toLowerCase()) ? rawName : undefined;

  const rstMatch = text.match(/\b([3-5][1-9]9?|five\s+(?:nine|eight|seven|six|five))\b/i);
  const rst = rstMatch?.[1];

  const locMatch = text.match(/\b(?:in|from|qth is)\s+([A-Za-z][A-Za-z\s]{2,22}?)(?:[.,!?]|$| and | with | running | grid )/i);
  const location = locMatch?.[1]?.trim();

  return {
    name,
    rst,
    location,
    mentionsAntenna: /\b(yagi|dipole|vertical|beam|quad|hexbeam|loop|efhw|wire|antenna|mast|tower)\b/i.test(text),
    mentionsPower: /\b(\d+\s*w(?:atts?)?|qrp|amp|amplifier|linear|power)\b/i.test(text),
    mentionsWeather: /\b(weather|wx|rain|sunny|sun|cold|warm|hot|wind|storm|snow|degrees|celsius|fahrenheit)\b/i.test(text),
    mentionsPortable: /\b(pota|sota|portable|park|summit|battery|field|camping|mobile)\b/i.test(text),
    mentionsProp: /\b(prop|propagation|solar|sfi|flux|band|conditions|skip|dx|greyline|noise|qrm|qsb)\b/i.test(text),
    mentionsRig: /\b(icom|yaesu|kenwood|elecraft|flex|sdr|rig|radio|transceiver|7300|7610|ftdx|k4|ts-)\b/i.test(text),
  };
}

function buildContextualQsoReply(params: {
  op: RoamingAiOperatorProfile;
  userCallsign: string;
  userQth: QthLocation;
  userMessage: string;
  band: BandId;
  mode: RadioMode;
  rstGivenToUser: string;
  distanceKm: number;
  bearingDeg: number;
  userPowerW: number;
  userAntennaName: string;
  propagation: PropagationConditions;
  session: QsoSession;
}): {
  replyText: string;
  cwReplyText: string;
  qsoStage: RoamingAiQsoStage;
  readyToLog: boolean;
  operatorNotes: string;
} {
  const {
    op,
    userCallsign,
    userQth,
    userMessage,
    band,
    rstGivenToUser,
    distanceKm,
    userPowerW,
    userAntennaName,
    propagation,
    session,
  } = params;

  const details = extractUserDetails(userMessage);
  if (details.name) session.partnerName = details.name;
  if (details.rst) session.partnerRst = details.rst;
  if (details.location) session.partnerLocation = details.location;

  const userTurns = session.history.filter((m) => m.role === 'user').length;
  const wantsSignOff = detectSignOffIntent(userMessage);
  const bandVoice = band.replace('m', ' meters');
  const greetName = session.partnerName ? ` ${session.partnerName}` : '';

  if (wantsSignOff) {
    return {
      replyText: `${userCallsign}, this is ${op.callsign}. Thanks so much for the fun ${bandVoice} QSO${greetName}! You are in the log here in ${op.locationLabel}. Best 73 and great DX, ${op.callsign} clear.`,
      cwReplyText: `${userCallsign} DE ${op.callsign} R TU FER FB QSO 73 GL SK`,
      qsoStage: 'complete',
      readyToLog: true,
      operatorNotes: `Completed QSO with ${op.operatorName} (${op.locationLabel}, ${op.qth.grid}) · ${op.rig}`,
    };
  }

  if (userTurns <= 1) {
    return {
      replyText: `${userCallsign}, this is ${op.callsign}! Thanks for coming back${greetName}. You are ${rstGivenToUser} here in ${op.locationLabel}, grid ${op.qth.grid}, about ${Math.round(
        distanceKm
      )} kilometers away. Name here is ${op.operatorName}, running ${op.rigSpoken} into my ${op.antennaLabel}. How do you copy me? Over.`,
      cwReplyText: `${userCallsign} DE ${op.callsign} GM TNX CALL UR RST ${rstGivenToUser} NAME ${op.operatorName.toUpperCase()} QTH ${op.qth.grid} HW CPI BK`,
      qsoStage: 'signal_report',
      readyToLog: false,
      operatorNotes: `Exchanged signal report ${rstGivenToUser} with ${op.operatorName} in ${op.locationLabel}`,
    };
  }

  if (userTurns === 2) {
    const rstAck = details.rst ? `Thanks for the ${details.rst} report` : 'Solid copy on your report';
    const qthAck = session.partnerLocation
      ? `great to work you into ${session.partnerLocation}`
      : `great to hear you from grid ${userQth.grid}`;
    const topicBit = details.mentionsWeather
      ? `Weather here in ${op.locationLabel} is mild with clear skies, perfect for operating.`
      : details.mentionsPortable
      ? `Love working portable stations, nothing beats getting out in the fresh air with a compact HF rig.`
      : details.mentionsAntenna || details.mentionsRig || details.mentionsPower
      ? `Your ${userPowerW} watts into the ${userAntennaName} is punching right through on ${bandVoice} with solar flux at ${Math.round(propagation.sfi)}.`
      : `Your ${userPowerW} watts into the ${userAntennaName} sounds super clean on ${bandVoice} with solar flux at ${Math.round(propagation.sfi)} and K-index ${propagation.kIndex}.`;

    return {
      replyText: `Roger${greetName}, ${rstAck} and ${qthAck}! ${topicBit} Working much DX today? Back to you ${userCallsign}, ${op.callsign} over.`,
      cwReplyText: `${userCallsign} DE ${op.callsign} R FB RIG ${userPowerW}W SFI ${Math.round(
        propagation.sfi
      )} CONDX FB ON ${band.toUpperCase()} BK`,
      qsoStage: 'ragchew',
      readyToLog: true,
      operatorNotes: `Ragchew with ${op.operatorName} (${op.locationLabel}) · ${op.rig} · SFI ${Math.round(propagation.sfi)}`,
    };
  }

  if (userTurns === 3) {
    const replyAngle = details.mentionsAntenna
      ? `That antenna setup is clearly radiating well across the ${Math.round(distanceKm)} kilometer path.`
      : details.mentionsProp
      ? `Propagation on ${bandVoice} has been really rewarding today with low noise here in ${op.locationLabel}.`
      : details.mentionsWeather
      ? `Sounds like great radio weather over there, always nice to settle into the shack.`
      : `The ${bandVoice} band is sounding nice and quiet here in ${op.locationLabel} right now.`;

    return {
      replyText: `QSL${greetName}, ${replyAngle} I'll be roaming across the open bands after our QSO, so let me know if you have any final words before we say 73. ${userCallsign}, this is ${op.callsign}, over.`,
      cwReplyText: `${userCallsign} DE ${op.callsign} R FB BAND CLEAN IN ${op.qth.grid} PSE UR FINAL BK`,
      qsoStage: 'sign_off',
      readyToLog: true,
      operatorNotes: `Full QSO with ${op.operatorName} (${op.locationLabel}, ${op.qth.grid}) · ${op.rig}`,
    };
  }

  return {
    replyText: `Solid copy ${userCallsign}${greetName}! Really enjoyed our ${bandVoice} ragchew and I have you logged with ${rstGivenToUser}. Wishing you great DX and 73 from ${op.operatorName} in ${op.locationLabel}, ${op.callsign} clear.`,
    cwReplyText: `${userCallsign} DE ${op.callsign} R TU FER NICE QSO 73 ES GL DE ${op.callsign} SK`,
    qsoStage: 'complete',
    readyToLog: true,
    operatorNotes: `Completed QSO with ${op.operatorName} (${op.locationLabel}, ${op.qth.grid}) · ${op.rig}`,
  };
}

export async function generateRoamingAiQsoReply(
  req: RoamingAiQsoTurnRequest
): Promise<RoamingAiQsoTurnResponse> {
  const userCallsign =
    req.userCallsign.toUpperCase().replace(/[^A-Z0-9/]/g, '').slice(0, 12) || 'OPERATOR';
  let current = getCurrentRoamingAiState(req.propagation);

  // If user calls on another band/frequency/mode with autoSummonToFreq enabled, ONLY summon an operator
  // who actually has an open propagation path AND is reachable from the user's current antenna heading.
  const offFreq =
    current.station.band !== req.band ||
    Math.abs(current.station.frequencyHz - req.frequencyHz) > 3500 ||
    current.station.mode !== req.mode;
  if (req.autoSummonToFreq && offFreq) {
    const summoned = summonRoamingAiToFrequency({
      band: req.band,
      frequencyHz: req.frequencyHz,
      mode: req.mode,
      userCallsign,
      userQth: req.userQth,
      userAntennaId: req.userAntennaId,
      userRotorHeadingDeg: req.userRotorHeadingDeg,
      userPowerW: req.userPowerW,
      userSwr: req.userSwr,
      propagation: req.propagation,
    });
    if (!summoned.reachable) {
      const existingSession = sessionsByPartner.get(userCallsign);
      return {
        transcript: (req.userMessage ?? '').trim(),
        replyText: '',
        cwReplyText: '',
        qsoStage: current.qsoStage,
        rstGivenToUser: '',
        readyToLog: false,
        operatorNotes: summoned.noCopyReason ?? 'No copy due to antenna heading or propagation.',
        audioBase64: '',
        audioMimeType: 'audio/wav',
        noCopy: true,
        noCopyReason: summoned.noCopyReason,
        recommendedBearingDeg: summoned.recommendedBearingDeg,
        openBandsHint: summoned.openBandsHint,
        state: summoned.state,
        history: existingSession ? [...existingSession.history] : [],
      };
    }
    current = summoned.state;
  } else if (current.station.mode !== req.mode) {
    current = {
      ...current,
      station: {
        ...current.station,
        mode: req.mode,
      },
    };
  }

  const op = getActiveRoamingOperator();

  if (req.resetSession) {
    sessionsByPartner.delete(userCallsign);
  }

  const distanceKm = haversineDistanceKm(req.userQth, op.qth);
  const bearingDeg = calculateBearingDeg(req.userQth, op.qth);

  // Enforce strict two-way antenna aim + live DR2W/VOACAP propagation check whenever user antenna is provided
  let effectiveSnrDb: number;
  if (req.userAntennaId) {
    const link = evaluateRoamingAiLink({
      station: {
        ...current.station,
        band: req.band,
        frequencyHz: req.frequencyHz,
        mode: req.mode,
      },
      userQth: req.userQth,
      rxBand: req.band,
      rxFrequencyHz: req.frequencyHz,
      rxMode: req.mode,
      userAntennaId: req.userAntennaId,
      userRotorHeadingDeg:
        typeof req.userRotorHeadingDeg === 'number' && Number.isFinite(req.userRotorHeadingDeg)
          ? req.userRotorHeadingDeg
          : 0,
      userPowerW: req.userPowerW ?? 100,
      userSwr: req.userSwr,
      conditions: req.propagation,
    });

    if (!link.twoWayOpen) {
      const existingSession = sessionsByPartner.get(userCallsign);
      return {
        transcript: (req.userMessage ?? '').trim(),
        replyText: '',
        cwReplyText: '',
        qsoStage: current.qsoStage,
        rstGivenToUser: '',
        readyToLog: false,
        operatorNotes: link.noCopyReason ?? 'No copy due to antenna heading or propagation.',
        audioBase64: '',
        audioMimeType: 'audio/wav',
        noCopy: true,
        noCopyReason: link.noCopyReason ?? undefined,
        recommendedBearingDeg: Math.round(link.bearingToAiDeg),
        state: current,
        history: existingSession ? [...existingSession.history] : [],
      };
    }
    effectiveSnrDb = link.txEval.snrDb;
  } else {
    const voacap = evaluateVoacapPath({
      bandId: req.band,
      txQth: req.userQth,
      rxQth: op.qth,
      powerW: req.userPowerW ?? 100,
      conditions: req.propagation,
    });
    effectiveSnrDb =
      typeof req.snrDb === 'number' && Number.isFinite(req.snrDb)
        ? req.snrDb
        : voacap.snrDb;
  }
  const rstGivenToUser = deriveRstFromSnr(effectiveSnrDb, req.mode);

  let session = sessionsByPartner.get(userCallsign);
  if (!session || session.operatorId !== op.id || session.stage === 'complete') {
    session = {
      partnerCallsign: userCallsign,
      operatorId: op.id,
      band: req.band,
      frequencyHz: req.frequencyHz,
      mode: req.mode,
      stage: 'calling_cq',
      rstGivenToUser,
      history: [],
      lastActivityAt: Date.now(),
    };
    sessionsByPartner.set(userCallsign, session);
  }

  // Transcribe voice audio if sent from radio PTT mic without client speech text
  let transcript = (req.userMessage ?? '').trim();
  if (!transcript && req.userAudioBase64) {
    transcript = await transcribeUserPttAudio(
      req.userAudioBase64,
      req.userAudioMimeType || 'audio/wav'
    );
  }
  if (!transcript) {
    if (req.mode === 'CW') {
      transcript = `${op.callsign} DE ${userCallsign} PSE K`;
    } else if (session.stage === 'calling_cq') {
      transcript = `${op.callsign}, this is ${userCallsign} calling you on ${req.band} from grid ${req.userQth.grid}, over.`;
    } else if (session.stage === 'signal_report') {
      transcript = `Roger ${op.operatorName}, solid copy here in ${req.userQth.grid}, running ${Math.round(req.userPowerW ?? 100)} watts, back to you over.`;
    } else if (session.stage === 'ragchew') {
      transcript = `Great chat ${op.operatorName}, conditions sound great on ${req.band} today, back to you over.`;
    } else {
      transcript = `Thanks for the great ${req.band} QSO ${op.operatorName}, best 73 and good DX, ${userCallsign} clear.`;
    }
  }

  const userMsgEntry: RoamingAiQsoMessage = {
    id: `tx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    role: 'user',
    callsign: userCallsign,
    text: transcript,
    stage: session.stage,
    timestampUtc: nowUtcLabel(),
  };
  session.history.push(userMsgEntry);
  if (session.history.length > 20) {
    session.history.splice(0, session.history.length - 20);
  }

  const userPowerW = Math.max(1, Math.min(100, Math.round(req.userPowerW ?? 100)));
  const userAntennaName = (req.userAntennaName ?? 'HF antenna').slice(0, 48);

  let replyResult = buildContextualQsoReply({
    op,
    userCallsign,
    userQth: req.userQth,
    userMessage: transcript,
    band: req.band,
    mode: req.mode,
    rstGivenToUser,
    distanceKm,
    bearingDeg,
    userPowerW,
    userAntennaName,
    propagation: req.propagation,
    session,
  });

  // Fast Gemini text generation (minimal thinking, snappy 2.2s timeout + instant 429 cooldown)
  const ai = getGenAiClient();
  if (ai && Date.now() >= geminiTextBlockedUntilMs) {
    try {
      const historyLines = session.history
        .slice(-8)
        .map((m) => `${m.role === 'user' ? userCallsign : op.callsign}: ${m.text}`)
        .join('\n');

      const systemInstruction = [
        `You are ${op.operatorName} (${op.gender === 'male' ? 'adult male' : 'adult female'}), licensed amateur radio operator ${op.callsign}, operating live HF from ${op.locationLabel} (grid ${op.qth.grid}).`,
        `Always keep your name strictly "${op.operatorName}" — never invent or switch to a different operator name.`,
        `Station gear: ${op.rigSpoken}, antenna: ${op.antennaLabel}. Personality: ${op.personality}`,
        `Live HF ${req.mode} QSO on ${req.band} (${(req.frequencyHz / 1_000_000).toFixed(3)} MHz) with ${userCallsign} (grid ${req.userQth.grid}, ~${Math.round(distanceKm)} km, bearing ${Math.round(bearingDeg)}°, ${userPowerW}W into ${userAntennaName}).`,
        `Live propagation: SFI ${Math.round(req.propagation.sfi)}, K-index ${req.propagation.kIndex}, signal report for user: ${rstGivenToUser}.`,
        `Keep replyText crisp and natural for spoken HF SSB radio (2-3 short sentences, 22-45 words, plain spoken English, no markdown/bullets/emojis). Also provide cwReplyText (max 68 uppercase ASCII chars).`,
      ].join('\n');

      const responseSchema = {
        type: 'object',
        properties: {
          replyText: { type: 'string' },
          cwReplyText: { type: 'string' },
          qsoStage: {
            type: 'string',
            enum: ['signal_report', 'ragchew', 'sign_off', 'complete'],
          },
          readyToLog: { type: 'boolean' },
          operatorNotes: { type: 'string' },
        },
        required: ['replyText', 'cwReplyText', 'qsoStage', 'readyToLog', 'operatorNotes'],
      };

      const interactionPromise = ai.interactions.create({
        model: GEMINI_TEXT_MODEL,
        system_instruction: systemInstruction,
        input: `Recent QSO:\n${historyLines}\n\nReply quickly as ${op.callsign} to ${userCallsign}.`,
        generation_config: {
          thinking_level: 'minimal',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: responseSchema,
        },
        store: false,
      });

      interactionPromise.catch((err) => {
        if (isQuotaError(err)) {
          geminiTextBlockedUntilMs = Date.now() + GEMINI_QUOTA_COOLDOWN_MS;
        }
      });

      const interaction = await Promise.race([
        interactionPromise,
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Gemini QSO text timeout')), 1500)
        ),
      ]);

      const textOut = typeof interaction.output_text === 'string' ? interaction.output_text : '';
      if (textOut) {
        const parsed = JSON.parse(textOut) as Partial<{
          replyText: string;
          cwReplyText: string;
          qsoStage: RoamingAiQsoStage;
          readyToLog: boolean;
          operatorNotes: string;
        }>;
        if (typeof parsed.replyText === 'string' && parsed.replyText.trim().length > 8) {
          const stage: RoamingAiQsoStage =
            parsed.qsoStage === 'signal_report' ||
            parsed.qsoStage === 'ragchew' ||
            parsed.qsoStage === 'sign_off' ||
            parsed.qsoStage === 'complete'
              ? parsed.qsoStage
              : replyResult.qsoStage;
          replyResult = {
            replyText: parsed.replyText.replace(/[*_`#]/g, '').replace(/\s*·\s*/g, ', ').trim(),
            cwReplyText:
              typeof parsed.cwReplyText === 'string' && parsed.cwReplyText.trim()
                ? parsed.cwReplyText.toUpperCase().replace(/[^A-Z0-9 /?.-]/g, '').slice(0, 76)
                : replyResult.cwReplyText,
            qsoStage: detectSignOffIntent(transcript) ? 'complete' : stage,
            readyToLog:
              Boolean(parsed.readyToLog) ||
              stage === 'ragchew' ||
              stage === 'sign_off' ||
              stage === 'complete',
            operatorNotes:
              typeof parsed.operatorNotes === 'string' && parsed.operatorNotes.trim()
                ? parsed.operatorNotes.trim().slice(0, 140)
                : replyResult.operatorNotes,
          };
        }
      }
    } catch (err) {
      if (isQuotaError(err)) {
        geminiTextBlockedUntilMs = Date.now() + GEMINI_QUOTA_COOLDOWN_MS;
      } else {
        geminiTextBlockedUntilMs = Date.now() + GEMINI_TIMEOUT_COOLDOWN_MS;
      }
    }
  }

  const aiMsgEntry: RoamingAiQsoMessage = {
    id: `rx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    role: 'ai',
    callsign: op.callsign,
    text: replyResult.replyText,
    cwText: replyResult.cwReplyText,
    rst: rstGivenToUser,
    stage: replyResult.qsoStage,
    timestampUtc: nowUtcLabel(),
  };
  session.history.push(aiMsgEntry);
  session.stage = replyResult.qsoStage;
  session.rstGivenToUser = rstGivenToUser;
  session.lastActivityAt = Date.now();
  lastQsoActivityAt = session.lastActivityAt;

  activeState = {
    ...current,
    status: replyResult.qsoStage === 'complete' ? 'calling_cq' : 'in_qso',
    qsoStage: replyResult.qsoStage,
    activePartnerCallsign: replyResult.qsoStage === 'complete' ? null : userCallsign,
    nextRoamAtMs: Date.now() + DEFAULT_ROAM_INTERVAL_MS,
    lastUpdatedUtc: nowUtcLabel(),
    station: {
      ...current.station,
      lastActiveAt: Date.now(),
    },
  };

  const speech = await synthesizeRoamingAiSpeech(replyResult.replyText, op);

  return {
    transcript,
    replyText: replyResult.replyText,
    cwReplyText: replyResult.cwReplyText,
    qsoStage: replyResult.qsoStage,
    rstGivenToUser,
    readyToLog: replyResult.readyToLog,
    operatorNotes: replyResult.operatorNotes,
    audioBase64: speech.audioBase64,
    audioMimeType: speech.audioMimeType,
    audioSource: speech.audioSource,
    state: activeState,
    history: [...session.history],
  };
}
