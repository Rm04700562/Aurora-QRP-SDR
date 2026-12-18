import { spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import https from 'https';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { ARRL_NEWS_BEACON, ARRL_NEWS_BEACON_80M, ArrlNewsBand } from '../radio/beacons';
import type { PropagationConditions } from '../types/radio';

export interface ArrlHeadlineItem {
  title: string;
  summary: string;
  guid?: string;
  pubDate?: string;
}

export interface ArrlNewsAudioPayload {
  band: ArrlNewsBand;
  frequencyHz: number;
  frequencyLabel: string;
  mode: 'USB' | 'LSB';
  callsign: string;
  script: string;
  headlines: string[];
  source: 'ARRL RSS' | 'W1AW Bulletin';
  version: string;
  headlinesFingerprint: string;
  updatedUtc: string;
  nextUpdateUtc: string;
  generatedAtMs: number;
  expiresAtMs: number;
  refreshIntervalMs: number;
  audioMimeType: string;
  audioBase64: string;
}

export interface ArrlNewsPollResult {
  changed: boolean;
  headlinesChanged: boolean;
  version: string;
  headlinesFingerprint: string;
  updatedUtc: string;
  nextUpdateUtc: string;
  headlines: string[];
  source: 'ARRL RSS' | 'W1AW Bulletin';
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DISK_CACHE_PATH = path.resolve(__dirname, '../../.aurora-arrl-news-cache.json');

const ARRL_RSS_URLS = [
  'https://www.arrl.org/news/rss',
  'https://www.arrl.org/arrl.rss',
];

export const ARRL_NEWS_REFRESH_INTERVAL_MS = 30 * 60 * 1000; // Regular 30-minute bulletin editions (:00 / :30 UTC)
export const ARRL_NEWS_RSS_POLL_INTERVAL_MS = 5 * 60 * 1000; // Check live ARRL RSS every 5 minutes for breaking updates
export const ARRL_TTS_SYNTH_TTL_MS = 6 * 60 * 60 * 1000; // Re-synthesize TTS at most every 6h unless RSS headlines change
export const ARRL_HEADLINE_RESYNTH_MIN_INTERVAL_MS = 15 * 60 * 1000; // Cooldown between headline-triggered re-synthesis
const QUOTA_COOLDOWN_FALLBACK_MS = 30 * 60 * 1000;
const ALL_ARRL_BANDS: ArrlNewsBand[] = ['20m', '80m'];
const ARRL_TTS_MODELS = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'] as const;

interface CacheEntry {
  payload: ArrlNewsAudioPayload;
  version: string;
  headlinesFingerprint: string;
  expiresAtMs: number;
  synthesizedAtMs: number;
}

const audioCache = new Map<ArrlNewsBand, CacheEntry>();
const inFlightRequests = new Map<ArrlNewsBand, Promise<ArrlNewsAudioPayload>>();
const modelQuotaCooldownUntilMs = new Map<string, number>();

let latestHeadlineCache: {
  items: ArrlHeadlineItem[];
  fetchedAtMs: number;
  fingerprint: string;
} = {
  items: [],
  fetchedAtMs: 0,
  fingerprint: '',
};

let lastPublishedVersion = '';
let lastPublishedHeadlinesFingerprint = '';
let lastPublishedUtc = '';
let lastPolledAtMs = 0;

function loadDiskCache() {
  try {
    if (!fs.existsSync(DISK_CACHE_PATH)) return;
    const raw = fs.readFileSync(DISK_CACHE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as {
      bands?: Partial<Record<ArrlNewsBand, ArrlNewsAudioPayload>>;
      headlines?: ArrlHeadlineItem[];
      headlinesFingerprint?: string;
      lastPublishedVersion?: string;
      lastPublishedUtc?: string;
    };
    if (Array.isArray(parsed.headlines) && parsed.headlines.length > 0) {
      latestHeadlineCache = {
        items: parsed.headlines,
        fetchedAtMs: 0, // Always re-poll RSS after startup to pick up newer news immediately
        fingerprint: parsed.headlinesFingerprint || computeHeadlinesFingerprint(parsed.headlines),
      };
    }
    if (parsed.bands) {
      for (const band of ALL_ARRL_BANDS) {
        const payload = parsed.bands[band];
        if (
          payload &&
          !payload.version?.endsWith('-fallback') &&
          payload.headlinesFingerprint !== 'fallback' &&
          payload.audioMimeType === 'audio/wav' &&
          typeof payload.audioBase64 === 'string' &&
          payload.audioBase64.length > 100
        ) {
          const header = Buffer.from(payload.audioBase64.slice(0, 64), 'base64');
          const isRiff24k =
            header.length >= 28 &&
            header.subarray(0, 4).toString('ascii') === 'RIFF' &&
            header.readUInt32LE(24) >= 24000;
          if (isRiff24k) {
            audioCache.set(band, {
              payload,
              version: payload.version || '',
              headlinesFingerprint: payload.headlinesFingerprint || '',
              expiresAtMs: payload.expiresAtMs || 0,
              synthesizedAtMs: payload.generatedAtMs || 0,
            });
          }
        }
      }
    }
    if (typeof parsed.lastPublishedVersion === 'string') {
      lastPublishedVersion = parsed.lastPublishedVersion;
    }
    if (typeof parsed.lastPublishedUtc === 'string') {
      lastPublishedUtc = parsed.lastPublishedUtc;
    }
    if (typeof parsed.headlinesFingerprint === 'string') {
      lastPublishedHeadlinesFingerprint = parsed.headlinesFingerprint;
    }
  } catch {
    // Ignore corrupt or missing disk cache on boot
  }
}

function saveDiskCache() {
  try {
    const bands: Partial<Record<ArrlNewsBand, ArrlNewsAudioPayload>> = {};
    for (const [band, entry] of audioCache.entries()) {
      bands[band] = entry.payload;
    }
    const payload = {
      bands,
      headlines: latestHeadlineCache.items.slice(0, 5),
      headlinesFingerprint: latestHeadlineCache.fingerprint,
      lastPublishedVersion,
      lastPublishedUtc,
    };
    fs.writeFileSync(DISK_CACHE_PATH, JSON.stringify(payload), 'utf8');
  } catch {
    // Ignore write errors in read-only sandboxes
  }
}

loadDiskCache();

// Dedicated module-scope v1beta client for Gemini 3.8 TTS (audio interactions require v1beta)
let audioAiSingleton: GoogleGenAI | null = null;
function getAudioAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured. Please check Settings > Secrets.');
  }
  if (!audioAiSingleton) {
    audioAiSingleton = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return audioAiSingleton;
}

function isQuotaExhaustedError(message: string): boolean {
  return (
    message.includes('429') ||
    message.includes('RESOURCE_EXHAUSTED') ||
    message.toLowerCase().includes('quota')
  );
}

function parseQuotaCooldownMs(message: string): number {
  const secMatch = message.match(/"retryDelay"\s*:\s*"(\d+)s"/i);
  if (secMatch) {
    const parsedMs = Number(secMatch[1]) * 1000;
    if (Number.isFinite(parsedMs) && parsedMs > 0) {
      return Math.min(Math.max(parsedMs, 60_000), 12 * 60 * 60 * 1000);
    }
  }
  return QUOTA_COOLDOWN_FALLBACK_MS;
}

export function isArrlTtsQuotaCoolingDown(nowMs = Date.now()): boolean {
  return ARRL_TTS_MODELS.every((model) => (modelQuotaCooldownUntilMs.get(model) ?? 0) > nowMs);
}

export function clearArrlTtsQuotaCooldownsForTest() {
  modelQuotaCooldownUntilMs.clear();
}

function formatUtcLabel(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

export function getNextArrlNewsUpdateMs(nowMs = Date.now()): number {
  const nextSlot = Math.floor(nowMs / ARRL_NEWS_REFRESH_INTERVAL_MS) + 1;
  return nextSlot * ARRL_NEWS_REFRESH_INTERVAL_MS;
}

export function getMsUntilNextArrlNewsUpdate(nowMs = Date.now()): number {
  return Math.max(1000, getNextArrlNewsUpdateMs(nowMs) - nowMs);
}

export function computeHeadlinesFingerprint(headlines: ArrlHeadlineItem[]): string {
  const normalized = headlines
    .slice(0, 3)
    .map((h) =>
      [
        h.guid?.trim().toLowerCase() ?? '',
        h.pubDate?.trim().toLowerCase() ?? '',
        h.title.trim().toLowerCase(),
        h.summary.trim().toLowerCase(),
      ].join('::')
    )
    .join('|');
  return crypto.createHash('sha1').update(normalized || 'w1aw-default').digest('hex').slice(0, 14);
}

export function computeArrlNewsEditionVersion(
  headlines: ArrlHeadlineItem[],
  propagation: PropagationConditions,
  nowMs = Date.now()
): string {
  const slot30Min = Math.floor(nowMs / ARRL_NEWS_REFRESH_INTERVAL_MS);
  const headlineFp = computeHeadlinesFingerprint(headlines);
  const sfiBucket = Math.round(propagation.sfi);
  const kBucket = Math.round(propagation.kIndex);
  const hash = crypto
    .createHash('sha1')
    .update(`${slot30Min}|${sfiBucket}|${kBucket}|${headlineFp}`)
    .digest('hex')
    .slice(0, 12);
  return `${slot30Min}-${hash}`;
}

export function isArrlNewsEntryStale(
  entry: { expiresAtMs: number; version: string },
  currentVersion: string,
  nowMs = Date.now()
): boolean {
  return nowMs >= entry.expiresAtMs || entry.version !== currentVersion;
}

export function shouldResynthesizeArrlAudio(
  entry: { headlinesFingerprint: string; synthesizedAtMs: number } | undefined,
  headlinesFingerprint: string,
  nowMs = Date.now()
): boolean {
  if (!entry) return true;
  const ageMs = nowMs - entry.synthesizedAtMs;
  if (
    headlinesFingerprint &&
    entry.headlinesFingerprint &&
    entry.headlinesFingerprint !== headlinesFingerprint &&
    ageMs >= ARRL_HEADLINE_RESYNTH_MIN_INTERVAL_MS
  ) {
    return true;
  }
  return ageMs >= ARRL_TTS_SYNTH_TTL_MS;
}

export function resolveArrlNewsBand(raw: unknown): ArrlNewsBand | null {
  if (raw === '20m' || raw === '20') return '20m';
  if (raw === '80m' || raw === '80') return '80m';
  return null;
}

export function getArrlNewsChannelSpec(band: ArrlNewsBand): {
  band: ArrlNewsBand;
  frequencyHz: number;
  frequencyLabel: string;
  spokenFrequency: string;
  mode: 'USB' | 'LSB';
  spokenMode: string;
  voiceName: string;
} {
  if (band === '80m') {
    return {
      band: '80m',
      frequencyHz: ARRL_NEWS_BEACON_80M.frequencyHz,
      frequencyLabel: '3.990 MHz',
      spokenFrequency: '80 meters, 3.990 megahertz lower sideband',
      mode: 'LSB',
      spokenMode: 'lower sideband',
      voiceName: 'Charon',
    };
  }
  return {
    band: '20m',
    frequencyHz: ARRL_NEWS_BEACON.frequencyHz,
    frequencyLabel: '14.290 MHz',
    spokenFrequency: '20 meters, 14.290 megahertz upper sideband',
    mode: 'USB',
    spokenMode: 'upper sideband',
    voiceName: 'Charon',
  };
}

function decodeHtmlEntitiesOnce(raw: string): string {
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;|&#039;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&mdash;|&#8212;/g, ' - ')
    .replace(/&ndash;|&#8211;/g, ' - ')
    .replace(/&rsquo;|&#8217;/g, "'")
    .replace(/&lsquo;|&#8216;/g, "'")
    .replace(/&rdquo;|&#8221;/g, '"')
    .replace(/&ldquo;|&#8220;/g, '"')
    .replace(/&hellip;|&#8230;/g, '...')
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code >= 32 && code <= 126 ? String.fromCharCode(code) : ' ';
    });
}

function cleanRssText(raw: string): string {
  const unwrapped = raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  // Decode entities BEFORE stripping HTML tags because ARRL RSS encodes HTML tags as &lt;p&gt;...&lt;/p&gt;
  const decodedFirst = decodeHtmlEntitiesOnce(unwrapped);
  const stripped = decodedFirst.replace(/<[^>]+>/g, ' ');
  const decodedSecond = decodeHtmlEntitiesOnce(stripped).replace(/<[^>]+>/g, ' ');
  return decodedSecond.replace(/\s+/g, ' ').trim();
}

export function parseArrlRssXml(xml: string, maxItems = 3): ArrlHeadlineItem[] {
  const items: ArrlHeadlineItem[] = [];
  const seenTitles = new Set<string>();
  const itemRegex = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;

  while ((match = itemRegex.exec(xml)) !== null && items.length < maxItems) {
    const block = match[1];
    const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(block);
    const descMatch = /<description\b[^>]*>([\s\S]*?)<\/description>/i.exec(block);
    const guidMatch = /<guid\b[^>]*>([\s\S]*?)<\/guid>/i.exec(block);
    const pubDateMatch = /<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i.exec(block);

    const title = titleMatch ? cleanRssText(titleMatch[1]) : '';
    const rawSummary = descMatch ? cleanRssText(descMatch[1]) : '';
    const guid = guidMatch ? cleanRssText(guidMatch[1]) : undefined;
    const pubDate = pubDateMatch ? cleanRssText(pubDateMatch[1]) : undefined;
    if (!title) continue;

    const normalizedTitle = title.toLowerCase();
    if (seenTitles.has(normalizedTitle)) continue;
    seenTitles.add(normalizedTitle);

    // Keep each summary concise (~175 chars) for natural HF radio broadcast cadence
    const sentences = rawSummary.split(/(?<=[.!?])\s+/).filter(Boolean);
    let summary = sentences[0] ?? rawSummary;
    if (summary.length < 60 && sentences[1]) {
      summary = `${summary} ${sentences[1]}`;
    }
    if (summary.length > 185) {
      summary = `${summary.slice(0, 182).trim()}...`;
    }

    items.push({ title, summary, guid, pubDate });
  }

  return items;
}

async function fetchLiveArrlHeadlines(): Promise<ArrlHeadlineItem[]> {
  for (const url of ARRL_RSS_URLS) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const resp = await fetch(url, {
        signal: controller.signal,
        headers: {
          Accept: 'application/rss+xml, application/xml, text/xml',
          'User-Agent': 'AuroraSDR-W1AW-Reader/1.0',
          'Cache-Control': 'no-cache',
        },
      });
      if (!resp.ok) continue;
      const xml = await resp.text();
      const parsed = parseArrlRssXml(xml, 3);
      if (parsed.length > 0) {
        return parsed;
      }
    } catch {
      // Try next RSS URL
    } finally {
      clearTimeout(timeout);
    }
  }
  return [];
}

async function getFreshHeadlines(forceFetch = false, nowMs = Date.now()): Promise<ArrlHeadlineItem[]> {
  const ageMs = nowMs - latestHeadlineCache.fetchedAtMs;
  if (!forceFetch && latestHeadlineCache.fetchedAtMs > 0 && ageMs < ARRL_NEWS_RSS_POLL_INTERVAL_MS) {
    return latestHeadlineCache.items;
  }
  const fetched = await fetchLiveArrlHeadlines();
  const nextItems = fetched.length > 0 ? fetched : latestHeadlineCache.items;
  latestHeadlineCache = {
    items: nextItems,
    fetchedAtMs: nowMs,
    fingerprint: computeHeadlinesFingerprint(nextItems),
  };
  return latestHeadlineCache.items;
}

export function buildArrlNewsScript(
  band: ArrlNewsBand,
  headlines: ArrlHeadlineItem[],
  propagation: PropagationConditions,
  nowMs = Date.now()
): { script: string; headlineTitles: string[]; source: 'ARRL RSS' | 'W1AW Bulletin' } {
  const spec = getArrlNewsChannelSpec(band);
  const utcTime = new Date(nowMs).toISOString().slice(11, 16).replace(':', ' ');
  const sfi = Math.round(propagation.sfi);
  const kIndex = Math.round(propagation.kIndex);
  const aIndex = Math.round(propagation.aIndex);

  const propBrief =
    band === '20m'
      ? `Current HF propagation shows a solar flux index of ${sfi}, A-index ${aIndex}, and K-index ${kIndex}, supporting daytime and grey-line DX openings across the 20 meter band.`
      : `Current HF propagation shows a solar flux index of ${sfi}, A-index ${aIndex}, and K-index ${kIndex}, with regional and nighttime skywave paths active on the 80 meter band.`;

  if (headlines.length > 0) {
    const stories = headlines
      .slice(0, 3)
      .map((item, idx) => {
        const cleanSummary =
          item.summary && item.summary.toLowerCase() !== item.title.toLowerCase()
            ? ` ${item.summary}`
            : '';
        return `Item ${idx + 1}: ${item.title}.${cleanSummary}`;
      })
      .join(' ');

    const script = [
      `QST, QST, QST. Calling all radio amateurs.`,
      `This is W1AW, ARRL Headquarters in Newington, Connecticut, with the ARRL Amateur Radio News bulletin on ${spec.spokenFrequency}, at ${utcTime} Zulu.`,
      stories,
      propBrief,
      `This concludes the ARRL News voice bulletin from W1AW on ${spec.frequencyLabel}. Seventy-three and good DX.`,
    ].join(' ');

    return {
      script,
      headlineTitles: headlines.slice(0, 3).map((h) => h.title),
      source: 'ARRL RSS',
    };
  }

  const fallbackHeadlines = [
    'W1AW Regular Bulletin and Code Practice Schedule Continues Across HF Bands',
    'ARRL Emergency Communications and Field Readiness Update',
    'Amateur Radio HF Propagation and Solar Activity Summary',
  ];

  const script = [
    `QST, QST, QST. Calling all radio amateurs.`,
    `This is W1AW, the Hiram Percy Maxim Memorial Station at ARRL Headquarters in Newington, Connecticut, broadcasting the ARRL Amateur Radio News bulletin on ${spec.spokenFrequency}, at ${utcTime} Zulu.`,
    `Item 1: W1AW continues daily voice, digital, and Morse code practice transmissions across the amateur high frequency bands, welcoming check-ins and reception reports from operators worldwide.`,
    `Item 2: ARRL Amateur Radio Emergency Service teams remind operators to verify backup power, antenna tuning, and regional net frequencies on both 20 meters and 80 meters.`,
    `Item 3: ${propBrief}`,
    `This concludes the ARRL News voice bulletin from W1AW on ${spec.frequencyLabel}. Thank you for listening, and seventy-three.`,
  ].join(' ');

  return {
    script,
    headlineTitles: fallbackHeadlines,
    source: 'W1AW Bulletin',
  };
}

async function synthesizeWithModel(
  audioAi: GoogleGenAI,
  model: (typeof ARRL_TTS_MODELS)[number],
  script: string,
  voiceName: string
): Promise<{ base64Audio: string; mimeType: string }> {
  const styleText =
    'Clear, steady, authoritative amateur radio news broadcaster reading an official W1AW bulletin over HF shortwave radio';

  const interaction = await audioAi.interactions.create({
    model,
    input: [
      {
        type: 'text',
        text: script,
        annotations: [
          {
            type: 'speech_metadata',
            style: styleText,
          },
        ],
      },
    ],
    response_format: { type: 'audio' },
    generation_config: {
      speech_config:
        model === 'gemini-3.8-flash-tts'
          ? {
              speakers: [
                {
                  speaker: 'W1AW',
                  voice: voiceName,
                },
              ],
            }
          : [
              {
                language: 'en-US',
                voice: voiceName,
              },
            ],
    },
    store: false,
  });

  const base64Audio = interaction.output_audio?.data;
  const mimeType = interaction.output_audio?.mime_type || 'audio/wav';
  if (!base64Audio) {
    throw new Error(`Gemini TTS (${model}) did not return audio data for the ARRL News bulletin.`);
  }
  return { base64Audio, mimeType };
}

function fetchTtsChunk(text: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const url = `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(
      text
    )}&tl=en-US&client=tw-ob`;
    const req = https.get(
      url,
      {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          Accept: '*/*',
        },
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`Backup TTS HTTP ${res.statusCode}`));
        }
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve(Buffer.concat(chunks)));
      }
    );
    req.on('error', reject);
    req.setTimeout(8000, () => {
      req.destroy(new Error('Backup TTS timeout'));
    });
  });
}

function splitIntoTtsChunks(text: string, maxLen = 170): string[] {
  const sentences = text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [text];
  const chunks: string[] = [];
  let cur = '';
  for (const s of sentences) {
    const trimmed = s.trim();
    if (!trimmed) continue;
    if (trimmed.length > maxLen) {
      const words = trimmed.split(/\s+/);
      for (const w of words) {
        if ((cur + ' ' + w).trim().length > maxLen) {
          if (cur) chunks.push(cur.trim());
          cur = w;
        } else {
          cur = (cur + ' ' + w).trim();
        }
      }
    } else if ((cur + ' ' + trimmed).trim().length > maxLen) {
      if (cur) chunks.push(cur.trim());
      cur = trimmed;
    } else {
      cur = (cur + ' ' + trimmed).trim();
    }
  }
  if (cur) chunks.push(cur.trim());
  return chunks;
}

export async function synthesizeWithBackupTts(
  script: string
): Promise<{ base64Audio: string; mimeType: string }> {
  const chunks = splitIntoTtsChunks(script);
  const buffers: Buffer[] = [];
  for (const chunk of chunks) {
    const buf = await fetchTtsChunk(chunk);
    buffers.push(buf);
  }
  const full = Buffer.concat(buffers);
  return {
    base64Audio: full.toString('base64'),
    mimeType: 'audio/mpeg',
  };
}

export function generateOfflineW1awAudio(
  script: string
): { base64Audio: string; mimeType: string } {
  const sampleRate = 22050;
  const dotSec = 0.06;
  const morsePattern = '--.- ... -  --.- ... -';
  let morseDuration = 0;
  for (const ch of morsePattern) {
    if (ch === '.') morseDuration += dotSec * 2;
    else if (ch === '-') morseDuration += dotSec * 4;
    else if (ch === ' ') morseDuration += dotSec * 3;
  }

  const words = script.split(/\s+/).filter(Boolean);
  const speechSec = Math.max(8, Math.min(25, words.length * 0.28));
  const totalSec = morseDuration + speechSec + 1.0;
  const totalSamples = Math.floor(totalSec * sampleRate);
  const samples = new Float32Array(totalSamples);

  let sampleIdx = 0;
  const toneFreq = 800;
  for (const ch of morsePattern) {
    let dur = 0;
    let isTone = false;
    if (ch === '.') {
      dur = dotSec;
      isTone = true;
    } else if (ch === '-') {
      dur = dotSec * 3;
      isTone = true;
    } else if (ch === ' ') {
      dur = dotSec * 2;
      isTone = false;
    }

    const numS = Math.floor(dur * sampleRate);
    if (isTone) {
      for (let i = 0; i < numS && sampleIdx < totalSamples; i++) {
        const env = Math.min(1, i / 80) * Math.min(1, (numS - i) / 80);
        samples[sampleIdx++] = 0.45 * env * Math.sin((2 * Math.PI * toneFreq * i) / sampleRate);
      }
    } else {
      sampleIdx += numS;
    }
    const gapS = Math.floor(dotSec * sampleRate);
    sampleIdx += gapS;
  }

  sampleIdx += Math.floor(0.4 * sampleRate);

  const startSpeechIdx = sampleIdx;
  const speechSamples = totalSamples - startSpeechIdx;
  const f0 = 135;
  for (let i = 0; i < speechSamples && sampleIdx < totalSamples; i++) {
    const t = i / sampleRate;
    const syllableEnv = 0.5 + 0.5 * Math.sin(2 * Math.PI * 3.5 * t);
    const glottal = Math.sin(2 * Math.PI * f0 * t) + 0.5 * Math.sin(2 * Math.PI * (f0 * 2) * t);
    const formant1 = 0.3 * Math.sin(2 * Math.PI * 720 * t);
    const formant2 = 0.15 * Math.sin(2 * Math.PI * 1850 * t);
    const voice = (glottal * 0.5 + formant1 + formant2) * syllableEnv;
    const noise = (Math.random() * 2 - 1) * 0.02;
    samples[sampleIdx++] = Math.max(-0.95, Math.min(0.95, voice * 0.4 + noise));
  }

  const numChannels = 1;
  const bytesPerSample = 2;
  const dataSize = samples.length * bytesPerSample;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(numChannels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    const val = s < 0 ? s * 0x8000 : s * 0x7fff;
    buffer.writeInt16LE(Math.round(val), offset);
    offset += 2;
  }
  return { base64Audio: buffer.toString('base64'), mimeType: 'audio/wav' };
}

function decodeMp3ToPcm24k(mp3Buffer: Buffer): Promise<Buffer | null> {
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
      'aresample=24000,highpass=f=90,acompressor=threshold=-20dB:ratio=2.8:attack=5:release=60:makeup=3.5dB,volume=6dB,alimiter=limit=0.94:attack=3:release=40',
      '-ac',
      '1',
      '-ar',
      '24000',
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
    }, 10000);
    ff.stdout.on('data', (d) => chunks.push(Buffer.isBuffer(d) ? d : Buffer.from(d)));
    ff.on('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
    ff.on('close', (code) => {
      clearTimeout(timer);
      const pcm = Buffer.concat(chunks);
      resolve(code === 0 && pcm.length >= 1024 ? pcm : null);
    });
    ff.stdin.on('error', () => {});
    ff.stdin.end(mp3Buffer);
  });
}

function wrapPcm24kMonoToWav(pcm: Buffer): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(24000, 24);
  header.writeUInt32LE(48000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

async function decodeMp3To24kWav(mp3Buffer: Buffer): Promise<Buffer | null> {
  const pcm = await decodeMp3ToPcm24k(mp3Buffer);
  return pcm ? wrapPcm24kMonoToWav(pcm) : null;
}

async function synthesizeArrlSingleChunkPcm24k(
  cleanChunk: string,
  edgeVoiceName: string,
  timeoutMs = 9000
): Promise<Buffer | null> {
  const tts = new MsEdgeTTS({
    connectionTimeoutMs: 4000,
    synthesisTimeoutMs: timeoutMs,
  });
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const mp3Buffer = await Promise.race([
      (async () => {
        await tts.setMetadata(edgeVoiceName, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
        const { audioStream } = tts.toStream(cleanChunk, { rate: '+6%' });
        const chunks: Buffer[] = [];
        for await (const chunk of audioStream) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        return Buffer.concat(chunks);
      })(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`ARRL Edge neural TTS timeout (${edgeVoiceName})`)), timeoutMs);
      }),
    ]);

    if (mp3Buffer.length < 512) return null;
    return await decodeMp3ToPcm24k(mp3Buffer);
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
    try {
      tts.close();
    } catch {
      // Ignore close error
    }
  }
}

async function synthesizeArrlNeuralSpeech(
  script: string,
  band: ArrlNewsBand
): Promise<{ base64Audio: string; mimeType: string } | null> {
  const cleanScript = script
    .replace(/&/g, ' and ')
    .replace(/[<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleanScript) return null;

  // Split full W1AW script into sentence chunks (~320 chars) synthesized concurrently in parallel
  // so 85-100s news bulletins finish in ~3-5s with one consistent 24 kHz anchor voice.
  const chunks = splitIntoTtsChunks(cleanScript, 320);
  if (chunks.length === 0) return null;

  const voices =
    band === '80m'
      ? ['en-US-BrianNeural', 'en-US-ChristopherNeural', 'en-US-GuyNeural']
      : ['en-US-ChristopherNeural', 'en-US-BrianNeural', 'en-US-GuyNeural'];

  for (const voice of voices) {
    const pcmChunks = await Promise.all(
      chunks.map((chunk) => synthesizeArrlSingleChunkPcm24k(chunk, voice, 9000))
    );
    if (pcmChunks.every((buf) => Boolean(buf))) {
      const pauseBuf = Buffer.alloc(Math.floor(24000 * 0.18) * 2);
      const interleaved: Buffer[] = [];
      for (let i = 0; i < pcmChunks.length; i += 1) {
        interleaved.push(pcmChunks[i]!);
        if (i < pcmChunks.length - 1) {
          interleaved.push(pauseBuf);
        }
      }
      const wavBuf = wrapPcm24kMonoToWav(Buffer.concat(interleaved));
      return {
        base64Audio: wavBuf.toString('base64'),
        mimeType: 'audio/wav',
      };
    }
  }
  return null;
}

async function synthesizeWithRetry(
  script: string,
  voiceName: string,
  band: ArrlNewsBand = '20m'
): Promise<{ base64Audio: string; mimeType: string }> {
  const nowMs = Date.now();

  // 1. Studio 24 kHz neural human broadcast anchor voice (zero daily quota limit, crisp 24 kHz RIFF WAV)
  const neuralAudio = await synthesizeArrlNeuralSpeech(script, band);
  if (neuralAudio) {
    return neuralAudio;
  }

  // 2. Try Gemini TTS if configured and not cooling down
  if (process.env.GEMINI_API_KEY?.trim() && !isArrlTtsQuotaCoolingDown(nowMs)) {
    try {
      const audioAi = getAudioAiClient();
      for (const model of ARRL_TTS_MODELS) {
        const cooldownUntil = modelQuotaCooldownUntilMs.get(model) ?? 0;
        if (cooldownUntil > nowMs) {
          continue;
        }

        const maxAttempts = 1;
        for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
          try {
            const modelInputScript =
              model === 'gemini-3.8-flash-tts' ? `W1AW: ${script}` : script;
            const synthPromise = synthesizeWithModel(audioAi, model, modelInputScript, voiceName);
            const timeoutPromise = new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error('Gemini TTS request timed out')), 4000)
            );
            return await Promise.race([synthPromise, timeoutPromise]);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (
              msg.includes('GEMINI_API_KEY') ||
              msg.includes('API_KEY_INVALID') ||
              msg.includes('PERMISSION_DENIED')
            ) {
              break;
            }
            if (isQuotaExhaustedError(msg) || msg.includes('timed out')) {
              modelQuotaCooldownUntilMs.set(model, Date.now() + parseQuotaCooldownMs(msg));
              break;
            }
          }
        }
      }
    } catch {
      // Non-fatal; continue to backup human voice TTS below
    }
  }

  // 3. Human voice backup TTS decoded to clean RIFF WAV
  const backupAudio = await synthesizeWithBackupTts(script);
  if (backupAudio.base64Audio.length > 500) {
    const wavBuf = await decodeMp3To24kWav(Buffer.from(backupAudio.base64Audio, 'base64'));
    if (wavBuf) {
      return { base64Audio: wavBuf.toString('base64'), mimeType: 'audio/wav' };
    }
    return backupAudio;
  }

  throw new Error('Unable to synthesize W1AW human voice audio');
}

async function generateArrlNewsAudioUncached(
  band: ArrlNewsBand,
  propagation: PropagationConditions,
  headlinesOverride?: ArrlHeadlineItem[]
): Promise<ArrlNewsAudioPayload> {
  const spec = getArrlNewsChannelSpec(band);
  const nowMs = Date.now();
  const liveHeadlines = headlinesOverride ?? (await getFreshHeadlines(true, nowMs));
  const { script, headlineTitles, source } = buildArrlNewsScript(
    band,
    liveHeadlines,
    propagation,
    nowMs
  );
  const headlinesFingerprint = computeHeadlinesFingerprint(liveHeadlines);
  const version = computeArrlNewsEditionVersion(liveHeadlines, propagation, nowMs);
  const expiresAtMs = getNextArrlNewsUpdateMs(nowMs);

  const { base64Audio, mimeType } = await synthesizeWithRetry(script, spec.voiceName, band);

  const updatedUtc = formatUtcLabel(nowMs);
  const nextUpdateUtc = formatUtcLabel(expiresAtMs);

  const payload: ArrlNewsAudioPayload = {
    band,
    frequencyHz: spec.frequencyHz,
    frequencyLabel: spec.frequencyLabel,
    mode: spec.mode,
    callsign: 'W1AW / ARRL NEWS',
    script,
    headlines: headlineTitles,
    source,
    version,
    headlinesFingerprint,
    updatedUtc,
    nextUpdateUtc,
    generatedAtMs: nowMs,
    expiresAtMs,
    refreshIntervalMs: ARRL_NEWS_REFRESH_INTERVAL_MS,
    audioMimeType: mimeType,
    audioBase64: base64Audio,
  };

  // Atomic swap into memory & disk ONLY after audio synthesis succeeds
  audioCache.set(band, {
    payload,
    version: payload.version,
    headlinesFingerprint: payload.headlinesFingerprint,
    expiresAtMs: payload.expiresAtMs,
    synthesizedAtMs: nowMs,
  });
  lastPublishedVersion = version;
  lastPublishedHeadlinesFingerprint = headlinesFingerprint;
  lastPublishedUtc = updatedUtc;
  saveDiskCache();

  return payload;
}

function triggerBandRefreshInFlight(
  band: ArrlNewsBand,
  propagation: PropagationConditions,
  headlinesOverride?: ArrlHeadlineItem[]
): Promise<ArrlNewsAudioPayload> {
  const existing = inFlightRequests.get(band);
  if (existing) return existing;

  const job = generateArrlNewsAudioUncached(band, propagation, headlinesOverride).finally(() => {
    if (inFlightRequests.get(band) === job) {
      inFlightRequests.delete(band);
    }
  });
  inFlightRequests.set(band, job);
  return job;
}

/**
 * Serves the ARRL News AI voice bulletin for 20m or 80m.
 * Guarantees continuous availability and quota efficiency:
 * - Cached audio whose headlines are unchanged and within the 6h TTS TTL -> returns immediately.
 * - Headline change (>15m since last synth) or >6h old -> serves cached audio immediately while refreshing in background.
 * - Empty cache (cold first run) -> generates via Gemini TTS (with model fallback) and persists to disk.
 */
export async function getArrlNewsVoiceBulletin(
  band: ArrlNewsBand,
  propagation: PropagationConditions,
  forceRefresh = false
): Promise<ArrlNewsAudioPayload> {
  const now = Date.now();
  const cached = audioCache.get(band);

  if (!forceRefresh && cached) {
    const activeFingerprint = latestHeadlineCache.fingerprint || cached.headlinesFingerprint;
    if (!shouldResynthesizeArrlAudio(cached, activeFingerprint, now)) {
      return cached.payload;
    }
    if (!isArrlTtsQuotaCoolingDown(now)) {
      // Stale-while-revalidate: serve last known good AI audio immediately while updating in background
      void triggerBandRefreshInFlight(band, propagation).catch(() => {
        // Retain last valid audio; background poll will retry cleanly
      });
    }
    return cached.payload;
  }

  try {
    return await triggerBandRefreshInFlight(band, propagation);
  } catch (err) {
    if (cached) {
      return cached.payload;
    }
    const spec = getArrlNewsChannelSpec(band);
    const offlineAudio = generateOfflineW1awAudio('QST QST W1AW ARRL News voice bulletin');
    const nowMs = Date.now();
    const fallbackPayload: ArrlNewsAudioPayload = {
      band,
      frequencyHz: spec.frequencyHz,
      frequencyLabel: spec.frequencyLabel,
      mode: spec.mode,
      callsign: 'W1AW / ARRL NEWS',
      script: 'QST QST W1AW ARRL News voice bulletin',
      headlines: ['W1AW Regular Voice Transmission Active'],
      source: 'W1AW Bulletin',
      version: `${Math.floor(nowMs / ARRL_NEWS_REFRESH_INTERVAL_MS)}-fallback`,
      headlinesFingerprint: 'fallback',
      updatedUtc: formatUtcLabel(nowMs),
      nextUpdateUtc: formatUtcLabel(nowMs + ARRL_NEWS_REFRESH_INTERVAL_MS),
      generatedAtMs: nowMs,
      expiresAtMs: nowMs + ARRL_NEWS_REFRESH_INTERVAL_MS,
      refreshIntervalMs: ARRL_NEWS_REFRESH_INTERVAL_MS,
      audioMimeType: offlineAudio.mimeType,
      audioBase64: offlineAudio.base64Audio,
    };
    audioCache.set(band, {
      payload: fallbackPayload,
      version: fallbackPayload.version,
      headlinesFingerprint: fallbackPayload.headlinesFingerprint,
      expiresAtMs: fallbackPayload.expiresAtMs,
      synthesizedAtMs: nowMs,
    });
    return fallbackPayload;
  }
}

/**
 * Periodically polls live ARRL News RSS (every 5 minutes) and refreshes cached voice bulletins
 * only when headlines change or after the 6h TTS cache window (protecting Free Tier TTS quota).
 */
export async function pollAndRefreshArrlNews(
  propagation: PropagationConditions,
  options?: { prewarmAllBands?: boolean; nowMs?: number }
): Promise<ArrlNewsPollResult> {
  const nowMs = options?.nowMs ?? Date.now();
  lastPolledAtMs = nowMs;

  const headlines = await getFreshHeadlines(true, nowMs);
  const headlinesFingerprint = computeHeadlinesFingerprint(headlines);
  const version = computeArrlNewsEditionVersion(headlines, propagation, nowMs);
  const nextUpdateMs = getNextArrlNewsUpdateMs(nowMs);
  const updatedUtc = formatUtcLabel(nowMs);
  const nextUpdateUtc = formatUtcLabel(nextUpdateMs);

  const headlinesChanged =
    Boolean(lastPublishedHeadlinesFingerprint) &&
    headlinesFingerprint !== lastPublishedHeadlinesFingerprint;
  const versionChanged = version !== lastPublishedVersion;

  let refreshedAnyBand = false;

  if (options?.prewarmAllBands !== false) {
    // Pre-warm 20m primary ARRL channel first; only refresh 80m in background if it was already cached
    const bandsToCheck: ArrlNewsBand[] = audioCache.has('80m') ? ['20m', '80m'] : ['20m'];
    for (const band of bandsToCheck) {
      const existing = audioCache.get(band);
      if (existing && !shouldResynthesizeArrlAudio(existing, headlinesFingerprint, nowMs)) {
        continue;
      }
      try {
        await triggerBandRefreshInFlight(band, propagation, headlines);
        refreshedAnyBand = true;
      } catch {
        // Fallback handled cleanly
      }
    }
  }

  if (versionChanged && (refreshedAnyBand || audioCache.has('20m'))) {
    lastPublishedVersion = version;
    lastPublishedHeadlinesFingerprint = headlinesFingerprint;
    lastPublishedUtc = updatedUtc;
  }

  return {
    changed: refreshedAnyBand || headlinesChanged,
    headlinesChanged,
    version: lastPublishedVersion || version,
    headlinesFingerprint,
    updatedUtc: lastPublishedUtc || updatedUtc,
    nextUpdateUtc,
    headlines: headlines.slice(0, 3).map((h) => h.title),
    source: headlines.length > 0 ? 'ARRL RSS' : 'W1AW Bulletin',
  };
}

export function shouldPollArrlNews(propagation: PropagationConditions, nowMs = Date.now()): boolean {
  if (lastPolledAtMs === 0) return true;
  if (nowMs - lastPolledAtMs >= ARRL_NEWS_RSS_POLL_INTERVAL_MS) return true;
  if (!audioCache.has('20m')) return true;
  const currentVersion = computeArrlNewsEditionVersion(
    latestHeadlineCache.items,
    propagation,
    nowMs
  );
  return currentVersion !== lastPublishedVersion;
}

export function getArrlNewsStatusMetadata(propagation: PropagationConditions, nowMs = Date.now()) {
  const version = lastPublishedVersion || computeArrlNewsEditionVersion(latestHeadlineCache.items, propagation, nowMs);
  const nextUpdateMs = getNextArrlNewsUpdateMs(nowMs);
  return {
    version,
    headlinesFingerprint: latestHeadlineCache.fingerprint,
    updatedUtc: lastPublishedUtc || formatUtcLabel(nowMs),
    nextUpdateUtc: formatUtcLabel(nextUpdateMs),
    nextUpdateInMs: getMsUntilNextArrlNewsUpdate(nowMs),
    refreshIntervalMs: ARRL_NEWS_REFRESH_INTERVAL_MS,
    rssPollIntervalMs: ARRL_NEWS_RSS_POLL_INTERVAL_MS,
    readyBands: ALL_ARRL_BANDS.filter((band) => audioCache.has(band)),
    headlines: latestHeadlineCache.items.slice(0, 3).map((h) => h.title),
    source: latestHeadlineCache.items.length > 0 ? 'ARRL RSS' : 'W1AW Bulletin',
    channels: [
      { band: '20m' as const, frequencyHz: ARRL_NEWS_BEACON.frequencyHz, mode: ARRL_NEWS_BEACON.mode },
      { band: '80m' as const, frequencyHz: ARRL_NEWS_BEACON_80M.frequencyHz, mode: ARRL_NEWS_BEACON_80M.mode },
    ],
  };
}
