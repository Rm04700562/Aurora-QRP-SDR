export interface MinimalSpeechVoice {
  name: string;
  lang: string;
  localService?: boolean;
  default?: boolean;
}

const VERIFIED_MALE_VOICE_PATTERNS: RegExp[] = [
  /\bgoogle uk english male\b/i,
  /\bmicrosoft\s+(ryan|guy|christopher|andrew|brian|eric|steffan|davis|tony|jason|roger|william|luke|liam|connor|david|george|mark|richard|sean|james|thomas|prabhat|mitchell)\b/i,
  /\b(daniel|arthur|oliver|gordon|lee|aaron|alex|fred|reed|eddy|tom|rishi|albert|ralph|evan|nathan|malcolm|jamie|martin)\b/i,
  /\bmale\b/i,
];

const VERIFIED_FEMALE_VOICE_PATTERNS: RegExp[] = [
  /\bgoogle uk english female\b/i,
  /\bgoogle us english\b/i,
  /\bmicrosoft\s+(aria|jenny|ava|emma|sonia|libby|maisie|natasha|clara|michelle|ana|elizabeth|sara|nancy|jane|cora|ashley|amber|monica|zira|hazel|susan|heera|neerja|catherine|linda|leah)\b/i,
  /\b(samantha|karen|serena|martha|moira|tessa|fiona|victoria|allison|ava|shelley|sandy|flo|kathy|kate|stephanie|zoe|nicky|emily|amelia)\b/i,
  /\bfemale\b/i,
];

const ROBOTIC_OR_NOVELTY_VOICE_PATTERN =
  /\b(espeak|zarvox|trinoids|bubbles|boing|bells|cellos|whisper|bad news|good news|hysterical|organ|bahh|deranged|albert|jester|superstar|wobble|pipe organ|junior|ralph|fred)\b/i;

const NEURAL_QUALITY_PATTERN = /\b(natural|online|neural|google|enhanced|premium|siri)\b/i;

const LEGACY_ROBOTIC_DESKTOP_SAPI_PATTERN =
  /\bmicrosoft\s+(david|zira|mark|hazel|george|susan|richard|linda|catherine|heera|ravi|sean)\b/i;

function isLegacyRoboticDesktopVoice(voice: MinimalSpeechVoice): boolean {
  if (NEURAL_QUALITY_PATTERN.test(voice.name)) return false;
  return LEGACY_ROBOTIC_DESKTOP_SAPI_PATTERN.test(voice.name);
}

export function classifyVoiceGender(voiceName: string): 'male' | 'female' | 'unknown' {
  const clean = voiceName.trim();
  if (!clean) return 'unknown';
  if (ROBOTIC_OR_NOVELTY_VOICE_PATTERN.test(clean)) return 'unknown';

  // Explicit gender labels take precedence first (e.g. "Google UK English Male" vs "Female")
  if (/\bfemale\b/i.test(clean)) return 'female';
  if (/\bmale\b/i.test(clean)) return 'male';

  const isMale = VERIFIED_MALE_VOICE_PATTERNS.some((re) => re.test(clean));
  const isFemale = VERIFIED_FEMALE_VOICE_PATTERNS.some((re) => re.test(clean));
  if (isMale && !isFemale) return 'male';
  if (isFemale && !isMale) return 'female';
  return 'unknown';
}

function stableHash(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Picks a verified, natural-sounding human voice matching the exact operator gender and
 * accent/country. Returns null if the browser does not expose a clearly verified voice
 * of the requested gender (so playback falls back safely to server-rendered WAV audio).
 */
export function pickVerifiedNaturalVoice<T extends MinimalSpeechVoice>(
  voices: readonly T[],
  gender: 'male' | 'female',
  accentLang = 'en-US',
  operatorId = ''
): T | null {
  const normalizedAccent = accentLang.toLowerCase();
  const candidates = voices.filter((v) => {
    const lang = (v.lang || '').toLowerCase();
    if (!lang.startsWith('en')) return false;
    if (isLegacyRoboticDesktopVoice(v)) return false;
    return classifyVoiceGender(v.name) === gender;
  });

  if (candidates.length === 0) return null;

  const scored = candidates.map((voice) => {
    const lang = (voice.lang || '').toLowerCase();
    let score = 0;
    if (NEURAL_QUALITY_PATTERN.test(voice.name)) score += 60;
    if (/\b(natural|online|neural)\b/i.test(voice.name)) score += 35;
    if (/\bgoogle\b/i.test(voice.name)) score += 25;
    if (lang === normalizedAccent) score += 30;
    else if (normalizedAccent === 'en-za' && lang === 'en-gb') score += 14;
    else if (lang.startsWith('en-')) score += 5;
    if (voice.localService === false) score += 10; // Online neural voices are highest fidelity
    return { voice, score };
  });

  scored.sort((a, b) => b.score - a.score || a.voice.name.localeCompare(b.voice.name));

  // If multiple top-tier natural voices exist within 15 points, deterministically give
  // different operators distinct voices so Carlos, Oliver, Liam, Kenji, Pieter don't all sound identical
  const topScore = scored[0].score;
  const topTier = scored.filter((item) => item.score >= topScore - 15);
  if (topTier.length > 1 && operatorId) {
    const idx = stableHash(operatorId) % topTier.length;
    return topTier[idx].voice;
  }
  return scored[0].voice;
}

const PORTABLE_SUFFIX_MAP: Record<string, string> = {
  P: 'portable',
  M: 'mobile',
  MM: 'maritime mobile',
  AM: 'aeronautical mobile',
  QRP: 'Q R P',
  A: 'alternative',
  B: 'beacon',
};

const NON_CALLSIGN_TOKENS = new Set(['FT8', 'FT4', 'JT65', 'JT9', 'JS8', 'MP3', 'MP4', 'M100', 'K4D', 'KX2', 'SM7B', 'RE27', 'PR781']);

function formatBrowserSpokenCallsign(callsign: string): string {
  const parts = callsign.toUpperCase().split('/').filter(Boolean);
  const speakPart = (p: string) =>
    p
      .split('')
      .map((ch) => (ch === '0' ? 'zero' : ch))
      .join(' ');
  if (parts.length === 1) return speakPart(parts[0]);
  const last = parts[parts.length - 1];
  const portable = PORTABLE_SUFFIX_MAP[last];
  if (portable && parts.length >= 2) {
    return `${parts.slice(0, -1).map(speakPart).join(' stroke ')}, stroke ${portable}`;
  }
  return parts.map(speakPart).join(' stroke ');
}

/**
 * Formats HF radio text so natural voices pronounce callsigns, grids, signal reports,
 * and ham abbreviations cleanly like a real amateur radio operator.
 */
export function prepareNaturalRadioSpeechText(text: string): string {
  return text
    .replace(/[*_`#]/g, '')
    .replace(/\s*·\s*/g, ', ')
    .replace(/\bLoTW\b/gi, 'Logbook of the World')
    .replace(/\beQSL\b/gi, 'E Q S L')
    .replace(/\bQRZ\b/gi, 'Q R Z')
    .replace(
      /(?<![A-Za-z0-9/])((?:[A-Z0-9]{1,3}\/)?(?:[A-Z]{1,2}|[0-9][A-Z]{1,2})[0-9][A-Z]{1,4}(?:\/[A-Z0-9]{1,4})?)(?![A-Za-z0-9/])/g,
      (m) => (NON_CALLSIGN_TOKENS.has(m.toUpperCase()) ? m : formatBrowserSpokenCallsign(m))
    )
    .replace(/\b([A-R]{2}\d{2})\b/g, (m) =>
      m
        .split('')
        .map((ch) => (ch === '0' ? 'zero' : ch))
        .join(' ')
    )
    .replace(/\bCQ\b/g, 'C Q')
    .replace(/\bDX\b/g, 'D X')
    .replace(/\bQSO\b/g, 'Q S O')
    .replace(/\bQTH\b/g, 'Q T H')
    .replace(/\bQSL\b/g, 'Q S L')
    .replace(/\bQSB\b/g, 'Q S B')
    .replace(/\bQRM\b/g, 'Q R M')
    .replace(/\bQRN\b/g, 'Q R N')
    .replace(/\bQRT\b/g, 'Q R T')
    .replace(/\bQSY\b/g, 'Q S Y')
    .replace(/\bQRP\b/g, 'Q R P')
    .replace(/\bSFI\b/g, 'S F I')
    .replace(/\bSWR\b/g, 'S W R')
    .replace(/\bSSB\b/g, 'S S B')
    .replace(/\bCW\b/g, 'C W')
    .replace(/\bFT8\b/g, 'F T 8')
    .replace(/\bMHz\b/gi, 'megahertz')
    .replace(/\bkHz\b/gi, 'kilohertz')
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

let activeNaturalUtterance: SpeechSynthesisUtterance | null = null;
let activeNaturalGuardTimer: number | null = null;

export function stopNaturalVoiceSpeech(): void {
  if (activeNaturalGuardTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(activeNaturalGuardTimer);
    activeNaturalGuardTimer = null;
  }
  activeNaturalUtterance = null;
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore browser speech cancel errors
    }
  }
}

/**
 * Speaks with a strictly verified natural male or female OS/browser neural voice.
 * Returns true if natural speech started cleanly; returns false if no verified matching
 * voice exists so caller immediately plays the server-rendered WAV audio instead.
 */
export function speakWithVerifiedNaturalVoice(params: {
  text: string;
  gender: 'male' | 'female';
  accentLang?: string;
  operatorId?: string;
  volume?: number;
  onEnded?: () => void;
}): boolean {
  if (
    typeof window === 'undefined' ||
    !('speechSynthesis' in window) ||
    typeof SpeechSynthesisUtterance === 'undefined'
  ) {
    return false;
  }

  const synth = window.speechSynthesis;
  const voices = synth.getVoices();
  if (!voices || voices.length === 0) return false;

  const chosen = pickVerifiedNaturalVoice(
    voices,
    params.gender,
    params.accentLang ?? 'en-US',
    params.operatorId ?? ''
  );
  if (!chosen) return false;

  stopNaturalVoiceSpeech();

  const spoken = prepareNaturalRadioSpeechText(params.text);
  if (!spoken) return false;

  const utterance = new SpeechSynthesisUtterance(spoken);
  utterance.voice = chosen;
  utterance.lang = chosen.lang || params.accentLang || 'en-US';
  // Subtle natural variation around 1.0 — zero artificial pitch distortion
  const hash = stableHash(params.operatorId || chosen.name);
  utterance.pitch = Number((0.97 + (hash % 7) * 0.01).toFixed(2));
  utterance.rate = Number((0.98 + ((hash >> 3) % 6) * 0.01).toFixed(2));
  utterance.volume = Math.max(0.15, Math.min(1, params.volume ?? 0.92));

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    if (activeNaturalGuardTimer !== null) {
      window.clearTimeout(activeNaturalGuardTimer);
      activeNaturalGuardTimer = null;
    }
    if (activeNaturalUtterance === utterance) {
      activeNaturalUtterance = null;
    }
    params.onEnded?.();
  };

  utterance.onend = finish;
  utterance.onerror = finish;
  activeNaturalUtterance = utterance;

  // Safety timeout in case a browser speech engine drops the onend callback
  const estimatedMs = Math.max(4500, Math.min(24_000, spoken.length * 85 + 2500));
  activeNaturalGuardTimer = window.setTimeout(finish, estimatedMs);

  try {
    synth.speak(utterance);
    return true;
  } catch {
    finish();
    return false;
  }
}
