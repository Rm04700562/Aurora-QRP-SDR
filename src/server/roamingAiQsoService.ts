import { spawn } from 'child_process';
import https from 'https';
import { GoogleGenAI } from '@google/genai';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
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

export const MALE_GEMINI_VOICES = ['Fenrir', 'Charon', 'Puck'] as const;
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
  timezoneOffsetHours: number;
  rig: string;
  rigSpoken: string;
  microphoneOrKey: string;
  amplifierOrPower: string;
  antennaId: AntennaId;
  antennaLabel: string;
  powerW: number;
  voiceName: string;
  /** Primary studio neural human voice (24 kHz native male/female with regional accent, zero pitch-shifting) */
  edgeNeuralVoice: string;
  voiceStyle: string;
  accentLang: string;
  /** Pitch/formant scale used for backup TTS when Gemini TTS is unavailable (<0.82 = male, ~1.0 = female) */
  backupPitchRatio: number;
  preferredBands: BandId[];
  personality: string;
  qslPolicy: string;
  localWeather: string;
  yearsLicensed: number;
  clubAffiliation: string;
  currentProjects: string[];
}

export const ROAMING_AI_STATION_ID = 'ai-roaming-operator';
export const ROAMING_AI_CONCURRENT_COUNT = 8; // 8 simultaneous roaming AI operators on open HF bands
export const DEFAULT_ROAM_INTERVAL_MS = 240_000; // 4 minutes between automatic band hops when idle
const QSO_IDLE_HOLD_MS = 600_000; // Hold current band for 10 minutes during an active ragchew QSO
const GEMINI_TEXT_PRIMARY_MODEL = 'gemini-3.5-flash-lite';
const GEMINI_TEXT_SECONDARY_MODEL = 'gemini-4-hydrogen';
const GEMINI_TRANSCRIBE_MODEL = 'gemini-3.5-transcribe';
const GEMINI_TTS_PRIMARY_MODEL = 'gemini-3.8-flash-lite-tts';
const GEMINI_TTS_SECONDARY_MODEL = 'gemini-3.8-flash-tts';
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

// Protected fixed voice beacon frequencies (ARRL News 20m/80m & 40m QSO broadcast) to keep clear
const PROTECTED_VOICE_BEACON_FREQS_HZ = [14_290_000, 7_185_000, 3_990_000];

// Clean, well-spaced voice/CW channels per band for simultaneous roaming AI operators (>= 12 kHz apart)
const ROAMING_AI_BAND_CHANNEL_POOL_HZ: Partial<Record<BandId, number[]>> = {
  '10m': [28_415_000, 28_430_000, 28_445_000, 28_462_000, 28_480_000, 28_500_000],
  '12m': [24_940_000, 24_955_000, 24_968_000, 24_980_000],
  '15m': [21_258_000, 21_272_000, 21_285_000, 21_300_000, 21_318_000, 21_336_000],
  '17m': [18_118_000, 18_132_000, 18_144_000, 18_156_000],
  '20m': [14_208_000, 14_222_000, 14_235_000, 14_248_000, 14_262_000, 14_274_000, 14_308_000, 14_322_000],
  '30m': [10_114_000, 10_122_000, 10_130_000],
  '40m': [7_134_000, 7_148_000, 7_162_000, 7_172_000, 7_204_000, 7_218_000],
  '80m': [3_764_000, 3_778_000, 3_792_000, 3_808_000, 3_824_000],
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
    timezoneOffsetHours: 1,
    rig: 'Icom IC-7610 · 100W',
    rigSpoken: 'an Icom IC-7610 at 100 watts',
    microphoneOrKey: 'a Heil PR-781 dynamic mic and a Begali Simplex CW paddle',
    amplifierOrPower: 'running barefoot 100 watts straight from the transceiver',
    antennaId: 'optibeam93',
    antennaLabel: 'OptiBeam OB9-3 Yagi at 16m',
    powerW: 100,
    voiceName: 'Fenrir',
    edgeNeuralVoice: 'en-US-GuyNeural',
    voiceStyle:
      'Warm, relaxed adult male amateur radio operator with a friendly Mediterranean cadence, speaking naturally and conversationally into a studio desk microphone.',
    accentLang: 'en-GB',
    backupPitchRatio: 0.56,
    preferredBands: ['20m', '15m', '17m', '40m', '10m', '12m', '80m'],
    personality: 'Warm Mediterranean DXer who loves greyline paths, homebrew antennas, and lively ragchews.',
    qslPolicy: 'Logbook of the World, QRZ, and bureau paper QSL cards uploaded after every session',
    localWeather: 'mild Mediterranean air around 17 degrees Celsius with a light sea breeze off the coast',
    yearsLicensed: 19,
    clubAffiliation: 'URE Valencia Radio Club',
    currentProjects: [
      'fine-tuning a homebrew 40 meter Moxon wire beam on the roof terrace before next weekend',
      'chasing greyline DX into the Pacific and South America right around local sunrise and sunset',
      'testing common-mode ferrite chokes on the feedline to knock down urban VDSL noise by two S-units',
    ],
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
    timezoneOffsetHours: -8,
    rig: 'Elecraft K4D · 100W',
    rigSpoken: 'an Elecraft K4D at 100 watts',
    microphoneOrKey: 'a Heil Pro 7 headset and an Elecraft KXPD3 paddle',
    amplifierOrPower: 'running 100 watts barefoot with an Elecraft KPA500 in standby',
    antennaId: 'steppir3',
    antennaLabel: '3-Element SteppIR Yagi',
    powerW: 100,
    voiceName: 'Kore',
    edgeNeuralVoice: 'en-US-JennyNeural',
    voiceStyle:
      'Bright, natural, enthusiastic adult American female amateur radio operator speaking warmly and conversationally on HF voice.',
    accentLang: 'en-US',
    backupPitchRatio: 1.02,
    preferredBands: ['20m', '15m', '10m', '12m', '40m', '17m', '80m'],
    personality: 'Enthusiastic Pacific coast operator active in POTA, SDR engineering, and trans-oceanic DX.',
    qslPolicy: '100 percent LoTW and QRZ confirmations, plus direct QSL cards if you collect paper',
    localWeather: 'cool Pacific air around 14 degrees Celsius with coastal marine fog drifting over the bay',
    yearsLicensed: 11,
    clubAffiliation: 'Northern California DX Club',
    currentProjects: [
      'planning a weekend Parks on the Air activation out along the Marin Headlands with a 20 amp-hour LiFePO4 battery',
      'comparing diversity reception between the SteppIR Yagi and a low-noise receiving loop on 40 meters',
      'working toward five-band DXCC with only a few more zones left on 15 and 80 meters',
    ],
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
    timezoneOffsetHours: 0,
    rig: 'Yaesu FTDX101D · 100W',
    rigSpoken: 'a Yaesu FTDX101D at 100 watts',
    microphoneOrKey: 'a Yaesu M-100 dual-element desk mic and a classic Kent straight key',
    amplifierOrPower: 'running a clean 100 watts barefoot into a manual roller-inductor tuner',
    antennaId: 'hexbeam',
    antennaLabel: '5-Band Hexbeam at 12m',
    powerW: 100,
    voiceName: 'Charon',
    edgeNeuralVoice: 'en-US-ChristopherNeural',
    voiceStyle:
      'Calm, polite, rich-toned adult British male amateur radio operator speaking naturally and unhurriedly during an evening HF ragchew.',
    accentLang: 'en-GB',
    backupPitchRatio: 0.55,
    preferredBands: ['20m', '40m', '17m', '15m', '80m', '10m', '12m'],
    personality: 'Polite British HF ragchewer interested in CW keys, classic transceivers, and weather over the channel.',
    qslPolicy: 'LoTW, Club Log, and RSGB bureau QSL cards',
    localWeather: 'classic West Country skies around 9 degrees Celsius with scattered clouds and a light breeze',
    yearsLicensed: 27,
    clubAffiliation: 'Bristol RSGB Amateur Radio Group',
    currentProjects: [
      'restoring a vintage 1970s Kenwood TS-520S hybrid transceiver on the workbench with fresh final tubes',
      'practicing head-copy CW at 24 words per minute on 40 meters every evening with a mug of tea',
      'plotting azimuthal beam headings from the Hexbeam to compare short-path and long-path openings',
    ],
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
    timezoneOffsetHours: 1,
    rig: 'Icom IC-7300 · 100W',
    rigSpoken: 'an Icom IC-7300 at 100 watts',
    microphoneOrKey: 'an Icom SM-50 desk microphone and a Palm Pico paddle for summits',
    amplifierOrPower: 'running 100 watts at the home shack, and 10 watts QRP up in the Alps',
    antennaId: 'dipole',
    antennaLabel: 'Fan Dipole at 14m',
    powerW: 100,
    voiceName: 'Zephyr',
    edgeNeuralVoice: 'en-AU-NatashaNeural',
    voiceStyle:
      'Clear, friendly, natural adult European female amateur radio operator speaking expressively and warmly on HF radio.',
    accentLang: 'en-GB',
    backupPitchRatio: 1.01,
    preferredBands: ['40m', '20m', '80m', '17m', '15m', '10m', '12m'],
    personality: 'Alpine SOTA activator and HF experimenter who loves talking antennas, LiFePO4 batteries, and Europe/DX paths.',
    qslPolicy: 'LoTW, DARC DCL, and eQSL updated every evening',
    localWeather: 'crisp Bavarian air around 4 degrees Celsius with clear views toward the snow-dusted Alps',
    yearsLicensed: 9,
    clubAffiliation: 'DARC Munich Chapter',
    currentProjects: [
      'winding a lightweight 49-to-1 toroid transformer for a 40 through 10 meter end-fed half-wave SOTA wire',
      'preparing for a winter Summits on the Air hike south of Munich using a compact Elecraft KX2',
      'experimenting with NVIS angles on 40 and 80 meters to talk cleanly over the Alpine ridges',
    ],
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
    timezoneOffsetHours: 11,
    rig: 'FlexRadio 6600 · 100W',
    rigSpoken: 'a Flex 6600 at 100 watts',
    microphoneOrKey: 'an Electro-Voice RE27 studio mic routed through Flex audio EQ',
    amplifierOrPower: 'running 100 watts barefoot on solar-charged shack batteries',
    antennaId: 'yagi5',
    antennaLabel: '5-Element Triband Yagi',
    powerW: 100,
    voiceName: 'Puck',
    edgeNeuralVoice: 'en-NZ-MitchellNeural',
    voiceStyle:
      'Easygoing, upbeat adult Australian male amateur radio operator with a natural, friendly conversational tone on HF SSB.',
    accentLang: 'en-AU',
    backupPitchRatio: 0.57,
    preferredBands: ['20m', '15m', '10m', '17m', '40m', '12m', '80m'],
    personality: 'Friendly Australian long-path DX chaser who tracks solar flux and greyline openings closely.',
    qslPolicy: 'LoTW and QRZ confirmed automatically, plus WIA bureau QSLs',
    localWeather: 'warm Sydney summer air around 25 degrees Celsius with bright sunshine and a harbour breeze',
    yearsLicensed: 16,
    clubAffiliation: 'Wireless Institute of Australia Sydney',
    currentProjects: [
      'catching the long-path 20 meter opening into Europe and North America right along the terminator',
      'running a full-duplex SDR panadapter setup to spot weak DXpeditions split up five kilohertz',
      'upgrading the rotator controller on the 5-element Yagi for smoother azimuthal tracking',
    ],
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
    timezoneOffsetHours: -3,
    rig: 'Icom IC-7610 · 100W',
    rigSpoken: 'an Icom IC-7610 at 100 watts',
    microphoneOrKey: 'a Shure SM7B broadcast mic with a subtle RF speech processor',
    amplifierOrPower: 'running 100 watts barefoot from the rooftop shack',
    antennaId: 'hexbeam',
    antennaLabel: '6-Band Hexbeam over coastal roof',
    powerW: 100,
    voiceName: 'Kore',
    edgeNeuralVoice: 'en-US-AriaNeural',
    voiceStyle:
      'Warm, energetic, smiling adult female DX operator speaking naturally and clearly with lively amateur radio enthusiasm.',
    accentLang: 'en-US',
    backupPitchRatio: 1.03,
    preferredBands: ['20m', '15m', '10m', '40m', '12m', '17m', '80m'],
    personality: 'Energetic South American DX operator passionate about 10m and 15m openings and contest audio.',
    qslPolicy: 'LoTW, Club Log, and colorful Rio de Janeiro direct QSL cards',
    localWeather: 'warm tropical air around 28 degrees Celsius with clear coastal skies over Guanabara Bay',
    yearsLicensed: 12,
    clubAffiliation: 'LABRE Rio de Janeiro DX Group',
    currentProjects: [
      'tuning up our club multi-single station for the upcoming CQ World Wide DX Phone weekend',
      'riding the transequatorial 10 and 15 meter pipelines into Europe and North America every afternoon',
      'helping newly licensed hams in Rio set up their first HF wire dipoles and SWR analyzers',
    ],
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
    timezoneOffsetHours: 9,
    rig: 'Kenwood TS-890S · 100W',
    rigSpoken: 'a Kenwood TS-890S at 100 watts',
    microphoneOrKey: 'a Kenwood MC-90 desk mic and a Japanese GHD precision CW paddle',
    amplifierOrPower: 'running 100 watts on the main rig, or 5 watts QRP on homebrew builds',
    antennaId: 'quad5',
    antennaLabel: '2-Element Cubical Quad',
    powerW: 100,
    voiceName: 'Charon',
    edgeNeuralVoice: 'en-US-SteffanNeural',
    voiceStyle:
      'Courteous, articulate, gentle adult male amateur radio operator speaking clearly and warmly at a steady natural pace.',
    accentLang: 'en-US',
    backupPitchRatio: 0.55,
    preferredBands: ['20m', '15m', '10m', '17m', '40m', '12m', '80m'],
    personality: 'Courteous DX operator who enjoys concise signal reports, QRP builds, and CW/SSB crossovers.',
    qslPolicy: 'LoTW and JARL QSL bureau with traditional Tokyo QSL cards',
    localWeather: 'clear crisp Tokyo skies around 10 degrees Celsius with calm dry air',
    yearsLicensed: 24,
    clubAffiliation: 'JARL Tokyo DX Club',
    currentProjects: [
      'soldering a small 20 meter QRP CW transceiver kit with crystal roofing filters on the shack bench',
      'comparing quiet receive performance on the 2-element Cubical Quad against urban Tokyo noise',
      'collecting Worked All Continents endorsements across SSB, CW, and FT8 on the WARC bands',
    ],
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
    timezoneOffsetHours: 2,
    rig: 'Yaesu FTDX10 · 100W',
    rigSpoken: 'a Yaesu FTDX10 at 100 watts',
    microphoneOrKey: 'a Heil GM-5 studio mic and a Bencher BY-1 iambic keyer',
    amplifierOrPower: 'running 100 watts barefoot backed by solar inverter power',
    antennaId: 'yagi5',
    antennaLabel: '5-Element High-Band Yagi',
    powerW: 100,
    voiceName: 'Fenrir',
    edgeNeuralVoice: 'en-US-BrianNeural',
    voiceStyle:
      'Confident, warm, seasoned adult male amateur radio DX operator speaking naturally and clearly with relaxed authority.',
    accentLang: 'en-ZA',
    backupPitchRatio: 0.56,
    preferredBands: ['20m', '17m', '15m', '40m', '12m', '10m', '80m'],
    personality: 'Experienced African transequatorial propagation specialist who loves working north-south openings on high bands.',
    qslPolicy: 'LoTW, QRZ, and SARL bureau QSL cards',
    localWeather: 'warm Highveld air around 24 degrees Celsius at 1,750 meters elevation with high summer clouds',
    yearsLicensed: 22,
    clubAffiliation: 'South African Radio League Highveld',
    currentProjects: [
      'logging north-south transequatorial openings into Europe and the Mediterranean on 10 and 15 meters',
      'installing lightning arrestors and heavy grounding rods before the summer Highveld afternoon thunderstorms',
      'testing low-angle radiation patterns on the 5-element Yagi across 9,000 kilometer DX paths',
    ],
  },
  {
    id: 'zl1dx',
    callsign: 'ZL1DX',
    operatorName: 'Aroha',
    gender: 'female',
    locationLabel: 'Auckland, New Zealand',
    countryCode: 'NZ',
    countryName: 'New Zealand',
    qth: { lat: -36.8485, lon: 174.7633, grid: 'RF73' },
    timezoneOffsetHours: 12,
    rig: 'Icom IC-7300 · 100W',
    rigSpoken: 'an Icom IC-7300 at 100 watts',
    microphoneOrKey: 'an Icom SM-30 desk microphone and a Kent twin-paddle key',
    amplifierOrPower: 'running 100 watts barefoot from the North Island coastal shack',
    antennaId: 'yagi5',
    antennaLabel: '3-Element Triband Yagi',
    powerW: 100,
    voiceName: 'Kore',
    edgeNeuralVoice: 'en-NZ-MiriamaNeural',
    voiceStyle:
      'Warm, friendly, melodic adult female New Zealand amateur radio operator speaking clearly and naturally on HF DX bands.',
    accentLang: 'en-NZ',
    backupPitchRatio: 1.04,
    preferredBands: ['20m', '15m', '17m', '10m', '40m', '12m', '80m'],
    personality: 'Enthusiastic Pacific DX operator who loves long-path openings into Europe, North America, and Japan.',
    qslPolicy: 'LoTW, QRZ logbook, and NZART bureau QSL cards',
    localWeather: 'warm breezy coastal air around 21 degrees Celsius with brilliant blue Tasman Sea views',
    yearsLicensed: 14,
    clubAffiliation: 'NZART Auckland Branch',
    currentProjects: [
      'chasing long-path transatlantic openings into Europe on 20 meters right around local sunrise',
      'testing a portable end-fed half-wave wire for weekend beach portable activations in the gulf',
      'logging rare Oceania island DXpeditions across the Pacific basin',
    ],
  },
  {
    id: 've3tla',
    callsign: 'VE3TLA',
    operatorName: 'Marc',
    gender: 'male',
    locationLabel: 'Toronto, Canada',
    countryCode: 'CA',
    countryName: 'Canada',
    qth: { lat: 43.6532, lon: -79.3832, grid: 'FN03' },
    timezoneOffsetHours: -5,
    rig: 'Kenwood TS-990S · 100W',
    rigSpoken: 'a Kenwood TS-990S at 100 watts',
    microphoneOrKey: 'a Heil PR-40 studio microphone and a Vibroplex iambic deluxe paddle',
    amplifierOrPower: 'running 100 watts barefoot into a tower-mounted triband beam',
    antennaId: 'hexbeam',
    antennaLabel: 'Compact Hexbeam at 15m',
    powerW: 100,
    voiceName: 'Charon',
    edgeNeuralVoice: 'en-CA-LiamNeural',
    voiceStyle:
      'Clear, relaxed, articulate adult Canadian male amateur radio operator speaking in a friendly, conversational tone.',
    accentLang: 'en-CA',
    backupPitchRatio: 0.58,
    preferredBands: ['20m', '40m', '15m', '17m', '80m', '10m', '12m'],
    personality: 'Friendly Canadian DXer active in winter contesting, CW ragchews, and antenna experimenting.',
    qslPolicy: 'LoTW, eQSL, and RAC bureau QSL cards',
    localWeather: 'crisp autumn air around 4 degrees Celsius with bright sunshine and falling leaves',
    yearsLicensed: 18,
    clubAffiliation: 'Radio Amateurs of Canada Toronto Centre',
    currentProjects: [
      'building a resonant 80 meter dipole for winter DX and local evening ragchews',
      'testing digital audio filtering parameters on the TS-990S to extract weak signals from urban QRM',
      'participating in the RAC Canada Winter Contest on CW and SSB',
    ],
  },
  {
    id: 'ja5vjx',
    callsign: 'JA5VJX',
    operatorName: 'Keiko',
    gender: 'female',
    locationLabel: 'Matsuyama, Japan',
    countryCode: 'JP',
    countryName: 'Japan',
    qth: { lat: 33.8392, lon: 132.7656, grid: 'PM63' },
    timezoneOffsetHours: 9,
    rig: 'Yaesu FTDX10 · 100W',
    rigSpoken: 'a Yaesu FTDX10 at 100 watts',
    microphoneOrKey: 'a Yaesu MD-100 desk mic and a GHD keyer paddle',
    amplifierOrPower: 'running 100 watts barefoot from the Shikoku island hilltop shack',
    antennaId: 'quad5',
    antennaLabel: '2-Element Cubical Quad',
    powerW: 100,
    voiceName: 'Zephyr',
    edgeNeuralVoice: 'ja-JP-NanamiNeural',
    voiceStyle:
      'Polite, enthusiastic, musical adult female Japanese amateur radio operator speaking with natural warmth and clarity.',
    accentLang: 'en-US',
    backupPitchRatio: 1.02,
    preferredBands: ['15m', '17m', '20m', '10m', '12m', '40m', '80m'],
    personality: 'Shikoku DX enthusiast who loves high-band openings into North America and Africa.',
    qslPolicy: 'LoTW, QRZ, and JARL bureau QSL cards',
    localWeather: 'mild coastal Shikoku weather around 18 degrees Celsius with gentle citrus orchard breezes',
    yearsLicensed: 15,
    clubAffiliation: 'JARL Ehime DX Club',
    currentProjects: [
      'working 15 meter SSB openings into Europe and South America during afternoon peak propagation',
      'adjusting matching stubs on the 2-element Cubical Quad for lowest possible SWR across WARC bands',
      'exchanging paper QSL cards with international friends from around the globe',
    ],
  },
  {
    id: 'lu8ddp',
    callsign: 'LU8DDP',
    operatorName: 'Mateo',
    gender: 'male',
    locationLabel: 'Buenos Aires, Argentina',
    countryCode: 'AR',
    countryName: 'Argentina',
    qth: { lat: -34.6037, lon: -58.3816, grid: 'GF05' },
    timezoneOffsetHours: -3,
    rig: 'Icom IC-7300 · 100W',
    rigSpoken: 'an Icom IC-7300 at 100 watts',
    microphoneOrKey: 'a Shure 55SH vintage vocal mic and a Bencher key',
    amplifierOrPower: 'running 100 watts barefoot into a multi-band dipole array',
    antennaId: 'yagi5',
    antennaLabel: '3-Element Triband Yagi',
    powerW: 100,
    voiceName: 'Puck',
    edgeNeuralVoice: 'es-AR-TomasNeural',
    voiceStyle:
      'Lively, warm, energetic adult South American male amateur radio operator speaking with natural enthusiasm and a smooth rhythm.',
    accentLang: 'en-US',
    backupPitchRatio: 0.54,
    preferredBands: ['20m', '15m', '10m', '40m', '17m', '12m', '80m'],
    personality: 'Passionate South American DXer who loves north-south pileups and warm ragchews.',
    qslPolicy: 'LoTW, Club Log, and direct Buenos Aires QSL bureau cards',
    localWeather: 'warm sunny Buenos Aires afternoon around 26 degrees Celsius',
    yearsLicensed: 17,
    clubAffiliation: 'Radio Club Argentino',
    currentProjects: [
      'ragchewing on 20 and 15 meters with operators across North America and Europe',
      'building wire antennas for portable field days in the Pampas countryside',
      'collecting DXCC awards across phone and digital modes',
    ],
  },
];

interface OperatorDeepProfile {
  favoriteModes: string;
  dxHighlight: string;
  antennaDetails: string;
  shackStory: string;
  localLife: string;
}

const OPERATOR_DEEP_PROFILES: Record<string, OperatorDeepProfile> = {
  ea5mcr: {
    favoriteModes: 'SSB voice ragchews, relaxed 22 WPM CW on the Begali paddle, and late-evening FT8 when 15 meters starts closing',
    dxHighlight: 'working Chatham Island ZL7 on 17 meter SSB right at Mediterranean sunrise with just 100 watts barefoot',
    antennaDetails: 'fed with 25 meters of low-loss Ecoflex 10 coax and a 1:1 ferrite choke balun at the feedpoint, giving a flat 1.2 to 1 SWR across 20 and 15 meters with an open takeoff toward the sea',
    shackStory: 'first got licensed 19 years ago after building a crystal receiver with my grandfather, and now I help mentor newcomers at URE Valencia Radio Club',
    localLife: 'usually have a hot cortado coffee beside the logbook and love getting out for coastal cycling when the bands are quiet',
  },
  k6slw: {
    favoriteModes: 'HF SSB DXing, portable POTA CW activations at 20 WPM, and experimenting with narrowband digital modes like JS8Call',
    dxHighlight: 'logging a long-path opening into Cape Town on 20 meters from a picnic table in the Marin Headlands running 15 watts on a LiFePO4 battery',
    antennaDetails: 'motor-tuning each element to exact resonance so SWR sits near 1.1 to 1 across every band, fed via LMR-400 coax up an 18 meter crank-up tower',
    shackStory: 'got into amateur radio 11 years ago through software-defined radio engineering and quickly fell in love with portable field operating and Northern California DX Club contests',
    localLife: 'usually sipping pour-over coffee while watching the bay fog lift, and I spend weekends hiking coastal trails with a lightweight QRP pack',
  },
  g4otb: {
    favoriteModes: 'unhurried SSB ragchews, classic 24 WPM CW on the Kent straight key, and careful weak-signal greyline work on 40 and 80 meters',
    dxHighlight: 'catching Antarctica on 40 meter CW just before local dawn when the European noise floor dropped to S2',
    antennaDetails: 'fed with RG-213 coax and paired with a manual roller-inductor ATU, giving a quiet receive floor and solid front-to-back rejection across the Atlantic',
    shackStory: 'licensed for 27 years starting on 2 meter FM before restoring vintage Kenwood hybrids and diving deep into HF DXing with the Bristol RSGB Amateur Radio Group',
    localLife: 'always have a proper mug of West Country tea at the desk, and when not on the air I enjoy restoring classic mechanical clocks and walking the Cotswolds',
  },
  dl8hmk: {
    favoriteModes: 'Alpine SOTA QRP CW with a Palm Pico paddle, lively 40 and 20 meter SSB ragchews, and experimenting with NVIS wire angles',
    dxHighlight: 'working North America on 20 meter SSB from a snowy Bavarian summit running 10 watts off a compact LiFePO4 battery pack',
    antennaDetails: 'fed with low-loss coax and a 1:1 current choke at 14 meters, giving clean resonance on 40 and 20 meters with minimal local city interference',
    shackStory: 'licensed 9 years ago through the DARC Munich Chapter and hooked ever since on combining mountain hiking with portable HF operating',
    localLife: 'usually have a hot herbal tea or espresso near the logbook, and I spend weekends hiking the Bavarian Alps and winding toroids on the bench',
  },
  vk2lnr: {
    favoriteModes: 'long-path SSB DXing along the greyline, SDR panadapter split pileups, and weekend 20 meter ragchews',
    dxHighlight: 'working northern Europe over the polar long path on 20 meter SSB with S9 signals while running 100 watts off solar-charged shack batteries from Sydney',
    antennaDetails: 'mounted with a clear horizon over the Tasman Sea and fed with LMR-400 coax, delivering sharp azimuthal directivity and low SWR across the high bands',
    shackStory: 'got my ticket 16 years ago with the Wireless Institute of Australia in Sydney and love helping newer operators dial in their first HF beams',
    localLife: 'always up for a flat white coffee before hitting the bands, and I spend my off-air weekends kayaking around Sydney Harbour and hiking the Blue Mountains',
  },
  py1sfr: {
    favoriteModes: 'energetic 10 and 15 meter SSB DXing, CQ World Wide DX Phone contesting, and warm evening ragchews across the Americas and Europe',
    dxHighlight: 'running a 140-QSO-per-hour European pileup on 15 meter SSB from Rio de Janeiro when solar flux pushed past 180',
    antennaDetails: 'fed with RGC-213 coax and a homebrew 1:1 choke balun over the coastal roof, giving a clean takeoff across Guanabara Bay toward Europe and North America',
    shackStory: 'been licensed 12 years with the LABRE Rio de Janeiro DX Group, starting with a simple rooftop dipole before mentoring new Brazilian hams on SWR analyzers and wire builds',
    localLife: 'always have fresh Brazilian cafezinho in the shack, and when the bands settle down I love coastal walks and listening to classic bossa nova',
  },
  jh1knt: {
    favoriteModes: 'courteous SSB DX ragchews, precision CW on the Japanese GHD paddle, QRP homebrew builds, and WARC-band FT8',
    dxHighlight: 'working five continents in under thirty minutes on 15 meter SSB during a peak solar flux morning over the Pacific from Tokyo',
    antennaDetails: 'fed with Japanese 8D-FB low-loss coax on the rooftop mast, which stays remarkably quiet against Tokyo urban noise and keeps SWR near 1.2 to 1',
    shackStory: 'licensed 24 years ago and active with the JARL Tokyo DX Club, loving both 100 watt DXing and 5 watt homebrew crystal-filter QRP kits',
    localLife: 'usually have hot roasted green tea beside the Kenwood, and I love urban night photography and scenic train travel across Honshu on weekends',
  },
  zs6pvd: {
    favoriteModes: 'warm international SSB ragchews, north-south transequatorial DXing on 15 and 10 meters, and occasional 20 meter CW and FT8',
    dxHighlight: 'working Alaska and Japan back-to-back on 10 meter SSB during a spring transequatorial opening from the Highveld at 1700 meters elevation',
    antennaDetails: 'fed with low-loss coax and lightning arrestors for Highveld summer storms, keeping SWR below 1.3 to 1 across the voice sub-bands',
    shackStory: 'been on the air for 24 years with the South African Radio League, enjoying everything from homebrew dipole builds to hosting friendly evening HF nets across southern Africa',
    localLife: 'usually have a cup of rooibos tea or strong coffee in the shack, and I enjoy woodworking and weekend bushveld drives with the family',
  },
  zl1dx: {
    favoriteModes: 'long-haul Pacific and European SSB DXing, relaxed CW on 30 and 40 meters, and FT8 to spot greyline openings early',
    dxHighlight: 'working the UK and Spain over both short path and long path in the same morning on 20 meters with armchair 59 copy from Auckland',
    antennaDetails: 'mounted at 15 meters over volcanic soil with great salt-water enhancement from the Waitemata Harbour and fed with LMR-400 coax',
    shackStory: 'licensed 21 years with NZART, loving the magic of being at the antipodes where almost every European contact feels like a true long-haul DX triumph',
    localLife: 'usually have a hot long black coffee on the desk and spend sunny weekends sailing on the Hauraki Gulf and tending the garden',
  },
  ve3tla: {
    favoriteModes: 'friendly North American and transatlantic SSB ragchews, Parks on the Air portable operations, and winter 40 meter CW',
    dxHighlight: 'working Australia over the pole on 20 meters during a quiet winter morning when the K-index finally dropped to 1',
    antennaDetails: 'mounted at 15 meters above Lake Ontario and fed with LMR-400 coax and a high-power balun, backed up by an 80 meter inverted-V for evening nets',
    shackStory: 'licensed 13 years through the Ontario DX Association, getting hooked after my very first transatlantic 20 meter SSB contact on a simple backyard dipole',
    localLife: 'usually have a mug of Canadian dark roast or maple tea on the bench, and I enjoy cross-country skiing in winter and canoeing Algonquin Park in summer',
  },
  ja5vjx: {
    favoriteModes: 'polite international SSB ragchews, crisp 20 WPM CW, and quiet-band FT8/FT4 hunting across the WARC bands',
    dxHighlight: 'completing a five-band contact with a maritime mobile yacht crossing the South Pacific on 17 meter SSB with crystal-clear audio',
    antennaDetails: 'mounted at 14 meters overlooking the Seto Inland Sea, fed with low-loss 5D-FB coax and kept below 1.2 to 1 SWR across 20, 15, and 10 meters',
    shackStory: 'licensed 18 years ago in Ehime Prefecture with JARL Shikoku, starting with QRP kits on 40 meters before moving into full HF DXing',
    localLife: 'usually enjoying sencha green tea beside the transceiver, and I love coastal cycling along the Shimanami Kaido and growing local citrus',
  },
  lu8ddp: {
    favoriteModes: 'warm SSB ragchews, north-south 10 and 15 meter DXing, and portable field-day wire antennas',
    dxHighlight: 'working Japan over the long path on 15 meter SSB during an autumn greyline opening while running 100 watts from Buenos Aires',
    antennaDetails: 'mounted at 16 meters with an open northern azimuth over the Rio de la Plata, fed with low-loss coax and trimmed with a manual tuner',
    shackStory: 'licensed 17 years with Radio Club Argentino, loving both weekend DX pileups and unhurried technical chats about wire antennas and solar cycles',
    localLife: 'almost always have a warm gourd of yerba mate beside the logbook, and I love classic tango records and weekend barbecues with family',
  },
};

function getOperatorDeepProfile(op: RoamingAiOperatorProfile): OperatorDeepProfile {
  return (
    OPERATOR_DEEP_PROFILES[op.id] ?? {
      favoriteModes: 'SSB voice ragchews, CW, and FT8',
      dxHighlight: `working long-haul DX from ${op.locationLabel} on 20 meters barefoot`,
      antennaDetails: `${op.antennaLabel} fed with low-loss coax and an external antenna tuner keeping SWR near 1.2 to 1`,
      shackStory: `licensed ${op.yearsLicensed} years with ${op.clubAffiliation}`,
      localLife: 'always enjoy a hot mug of coffee or tea beside the radio during HF sessions',
    }
  );
}

interface QsoSession {
  partnerCallsign: string;
  partnerName?: string;
  partnerRst?: string;
  partnerLocation?: string;
  partnerRig?: string;
  partnerAntenna?: string;
  partnerPower?: string;
  partnerWeather?: string;
  partnerModes?: string;
  partnerExperience?: string;
  partnerProjects?: string;
  partnerNotes?: string[];
  topicsCovered: Set<string>;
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
    audioSource: 'neural' | 'gemini' | 'backup' | 'fallback';
  }
>();
let activeOperatorIdx = 0;
let activeState: RoamingAiState | null = null;
const activeRoamingRoster = new Map<string, RoamingAiState>();
let lastQsoActivityAt = 0;

// Separate fast-fail quota cooldowns per Gemini model so rate-limited endpoints NEVER stall QSO comebacks
let geminiTextPrimaryBlockedUntilMs = 0;
let geminiTextLiteBlockedUntilMs = 0;
let geminiTranscribeBlockedUntilMs = 0;
let geminiTtsPrimaryBlockedUntilMs = 0;
let geminiTtsSecondaryBlockedUntilMs = 0;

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

function runFfmpegToPcm16(
  mp3Buffer: Buffer,
  filterGraph: string,
  sampleRate = 16000
): Promise<Buffer | null> {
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
      String(sampleRate),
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
    }, 7000);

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
  const loudnessChain =
    'highpass=f=90,acompressor=threshold=-20dB:ratio=2.8:attack=5:release=60:makeup=3.5dB,volume=5dB,alimiter=limit=0.92:attack=2:release=40:level=disabled';

  // translate_tts is naturally an adult female voice (~195-215 Hz); keep female operators bright, crisp & leveled at 24 kHz
  if (gender === 'female') {
    const femRatio = Math.max(1.0, Math.min(1.05, pitchRatio));
    if (femRatio > 1.005) {
      const femGraph = `aresample=24000,rubberband=pitch=${femRatio.toFixed(3)}:formant=preserved:pitchq=quality:transients=smooth:detector=soft:smoothing=on,equalizer=f=2400:t=q:w=1.2:g=1.5,${loudnessChain}`;
      const pcm = await runFfmpegToPcm16(mp3Buffer, femGraph, 24000);
      if (pcm) {
        return { buffer: encodePcm16ToWav(pcm, 24000, 1), mimeType: 'audio/wav' };
      }
    }
    const cleanPcm = await runFfmpegToPcm16(mp3Buffer, `aresample=24000,${loudnessChain}`, 24000);
    if (cleanPcm) {
      return { buffer: encodePcm16ToWav(cleanPcm, 24000, 1), mimeType: 'audio/wav' };
    }
    return { buffer: mp3Buffer, mimeType: 'audio/mpeg' };
  }

  // Male operator: high-quality smooth pitch & vocal-tract formant shaping into warm natural male baritone (~118-130 Hz) at 24 kHz
  const clampedRatio = Math.max(0.56, Math.min(0.65, pitchRatio));
  const rubberbandGraph = [
    'aresample=24000',
    `rubberband=pitch=${clampedRatio.toFixed(3)}:formant=shifted:pitchq=quality:transients=smooth:detector=soft:smoothing=on`,
    'equalizer=f=125:t=q:w=1.2:g=3.5',
    'equalizer=f=3400:t=q:w=1.2:g=-2.5',
    loudnessChain,
  ].join(',');

  const rbPcm = await runFfmpegToPcm16(mp3Buffer, rubberbandGraph, 24000);
  if (rbPcm) {
    return { buffer: encodePcm16ToWav(rbPcm, 24000, 1), mimeType: 'audio/wav' };
  }

  // Secondary male formant/pitch shifter (never leak raw female MP3 for a male operator)
  const tempoComp = (1 / clampedRatio).toFixed(4);
  const asetrateGraph = [
    'aresample=24000',
    `asetrate=24000*${clampedRatio.toFixed(3)}`,
    'aresample=24000',
    `atempo=${tempoComp}`,
    'equalizer=f=125:t=q:w=1.2:g=3.5',
    'equalizer=f=3400:t=q:w=1.2:g=-2.5',
    loudnessChain,
  ].join(',');

  const fallbackPcm = await runFfmpegToPcm16(mp3Buffer, asetrateGraph, 24000);
  if (fallbackPcm) {
    return { buffer: encodePcm16ToWav(fallbackPcm, 24000, 1), mimeType: 'audio/wav' };
  }

  throw new Error('Failed to shape backup male voice with ffmpeg');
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

const ITU_PHONETIC_MAP: Record<string, string> = {
  A: 'Alfa',
  B: 'Bravo',
  C: 'Charlie',
  D: 'Delta',
  E: 'Echo',
  F: 'Foxtrot',
  G: 'Golf',
  H: 'Hotel',
  I: 'India',
  J: 'Juliett',
  K: 'Kilo',
  L: 'Lima',
  M: 'Mike',
  N: 'November',
  O: 'Oscar',
  P: 'Papa',
  Q: 'Quebec',
  R: 'Romeo',
  S: 'Sierra',
  T: 'Tango',
  U: 'Uniform',
  V: 'Victor',
  W: 'Whiskey',
  X: 'X-ray',
  Y: 'Yankee',
  Z: 'Zulu',
  '0': 'Zero',
  '1': 'One',
  '2': 'Two',
  '3': 'Three',
  '4': 'Four',
  '5': 'Five',
  '6': 'Six',
  '7': 'Seven',
  '8': 'Eight',
  '9': 'Nine',
};

const PORTABLE_SUFFIX_SPOKEN: Record<string, string> = {
  P: 'portable',
  M: 'mobile',
  MM: 'maritime mobile',
  AM: 'aeronautical mobile',
  QRP: 'Q R P',
  A: 'alternative',
  B: 'beacon',
};

const NON_CALLSIGN_UPPER_TOKENS = new Set([
  'FT8',
  'FT4',
  'JT65',
  'JT9',
  'JS8',
  'MP3',
  'MP4',
  'M100',
  'K4D',
  'KX2',
  'SM7B',
  'RE27',
  'PR781',
]);

/**
 * Converts any valid international or portable amateur radio callsign into official ITU phonetics.
 * Example: "G4OTB" -> "Golf Four Oscar Tango Bravo"
 * Example: "2E0ABC/P" -> "Two Echo Zero Alfa Bravo Charlie, stroke portable"
 */
export function callsignToItuPhonetics(callsign: string): string {
  const clean = callsign.toUpperCase().replace(/[^A-Z0-9/]/g, '').trim();
  if (!clean) return '';
  const parts = clean.split('/').filter(Boolean);
  if (parts.length === 0) return '';

  const spellPart = (part: string): string =>
    part
      .split('')
      .map((ch) => ITU_PHONETIC_MAP[ch] ?? ch)
      .join(' ');

  if (parts.length === 1) {
    return spellPart(parts[0]);
  }

  const last = parts[parts.length - 1];
  const portableSpoken = PORTABLE_SUFFIX_SPOKEN[last];
  if (portableSpoken && parts.length >= 2) {
    const leading = parts.slice(0, -1).map(spellPart).join(' stroke ');
    return `${leading}, stroke ${portableSpoken}`;
  }
  return parts.map(spellPart).join(' stroke ');
}

/**
 * Formats any international or portable amateur radio callsign for crystal-clear natural TTS speech
 * so neural voices pronounce every letter, digit ("0" -> "zero"), and portable slash cleanly.
 */
export function formatCallsignForSpeech(callsign: string): string {
  const clean = callsign.toUpperCase().replace(/[^A-Z0-9/]/g, '').trim();
  if (!clean) return callsign;

  const parts = clean.split('/').filter(Boolean);
  const speakChars = (part: string): string =>
    part
      .split('')
      .map((ch) => (ch === '0' ? 'zero' : ch))
      .join(' ');

  if (parts.length === 1) {
    return speakChars(parts[0]);
  }

  const last = parts[parts.length - 1];
  const portableSpoken = PORTABLE_SUFFIX_SPOKEN[last];
  if (portableSpoken && parts.length >= 2) {
    const leading = parts.slice(0, -1).map(speakChars).join(' stroke ');
    return `${leading}, stroke ${portableSpoken}`;
  }
  return parts.map(speakChars).join(' stroke ');
}

export function prepareSpokenRadioText(text: string): string {
  return text
    .replace(/[*_`#]/g, '')
    .replace(/\s*·\s*/g, ', ')
    // Natural spoken pronunciation for common transceiver models & radio gear (before callsign matching)
    .replace(/\bFTDX101D\b/gi, 'F T D X 101 D')
    .replace(/\bFTDX10\b/gi, 'F T D X 10')
    .replace(/\bIC-?7610\b/gi, 'I C 76 10')
    .replace(/\bIC-?7300\b/gi, 'I C 73 hundred')
    .replace(/\bTS-?890S\b/gi, 'T S 890 S')
    .replace(/\bTS-?520S\b/gi, 'T S 520 S')
    .replace(/\bK4D\b/g, 'K 4 D')
    .replace(/\bKX2\b/g, 'K X 2')
    .replace(/\bKXPD3\b/g, 'K X P D 3')
    .replace(/\bKPA500\b/g, 'K P A 500')
    .replace(/\bOB9-3\b/gi, 'O B 9 3')
    .replace(/\bPR-?781\b/gi, 'P R 781')
    .replace(/\bSM7B\b/g, 'S M 7 B')
    .replace(/\bSM-?50\b/gi, 'S M 50')
    .replace(/\bMC-?90\b/gi, 'M C 90')
    .replace(/\bGM-?5\b/gi, 'G M 5')
    .replace(/\bBY-?1\b/gi, 'B Y 1')
    .replace(/\bRE27\b/g, 'R E 27')
    .replace(/\bM-?100\b/gi, 'M 100')
    .replace(/\bLiFePO4\b/gi, 'lithium iron phosphate')
    .replace(/\bVDSL\b/g, 'V D S L')
    .replace(/\bNVIS\b/g, 'N V I S')
    .replace(/\bWARC\b/g, 'Wark')
    .replace(/\bLoTW\b/gi, 'Logbook of the World')
    .replace(/\beQSL\b/gi, 'E Q S L')
    .replace(/\bQRZ\b/gi, 'Q R Z')
    // Pronounce ALL international, digit-prefix (e.g. 2E0ABC, 3DA0AA, 9A1A), 1-letter suffix (W1A),
    // and portable/mobile (/P, /M, /MM, /AM, /QRP) amateur callsigns character by character
    .replace(
      /(?<![A-Za-z0-9/])((?:[A-Z0-9]{1,3}\/)?(?:[A-Z]{1,2}|[0-9][A-Z]{1,2})[0-9][A-Z]{1,4}(?:\/[A-Z0-9]{1,4})?)(?![A-Za-z0-9/])/g,
      (match) => {
        if (NON_CALLSIGN_UPPER_TOKENS.has(match.toUpperCase())) return match;
        return formatCallsignForSpeech(match);
      }
    )
    // Space out 4-char Maidenhead grids (e.g. IO91 -> I O 9 1, IO01 -> I O zero 1)
    .replace(/\b([A-R]{2}\d{2})\b/g, (m) =>
      m
        .split('')
        .map((ch) => (ch === '0' ? 'zero' : ch))
        .join(' ')
    )
    // Pronounce ham Q-codes, modes, clubs, and RF abbreviations smoothly
    .replace(/\bCQ\b/g, 'C Q')
    .replace(/\bDX\b/g, 'D X')
    .replace(/\bDXCC\b/g, 'D X C C')
    .replace(/\bQSO\b/g, 'Q S O')
    .replace(/\bQTH\b/g, 'Q T H')
    .replace(/\bQSL\b/g, 'Q S L')
    .replace(/\bQSB\b/g, 'Q S B')
    .replace(/\bQRM\b/g, 'Q R M')
    .replace(/\bQRN\b/g, 'Q R N')
    .replace(/\bQRT\b/g, 'Q R T')
    .replace(/\bQSY\b/g, 'Q S Y')
    .replace(/\bQRP\b/g, 'Q R P')
    .replace(/\bQRV\b/g, 'Q R V')
    .replace(/\bSFI\b/g, 'S F I')
    .replace(/\bSWR\b/g, 'S W R')
    .replace(/\bSSB\b/g, 'S S B')
    .replace(/\bSDR\b/g, 'S D R')
    .replace(/\bRF\b/g, 'R F')
    .replace(/\bCW\b/g, 'C W')
    .replace(/\bFT8\b/g, 'F T 8')
    .replace(/\bPOTA\b/g, 'Pota')
    .replace(/\bSOTA\b/g, 'Sota')
    .replace(/\bRSGB\b/g, 'R S G B')
    .replace(/\bDARC\b/g, 'D A R C')
    .replace(/\bJARL\b/g, 'J A R L')
    .replace(/\bSARL\b/g, 'S A R L')
    .replace(/\bWIA\b/g, 'W I A')
    .replace(/\bURE\b/g, 'U R E')
    .replace(/\bLABRE\b/g, 'Labre')
    .replace(/\bMHz\b/gi, 'megahertz')
    .replace(/\bkHz\b/gi, 'kilohertz')
    .replace(/\bdB\b/g, 'decibels')
    .replace(/\b599\b/g, 'five nine nine')
    .replace(/\b589\b/g, 'five eight nine')
    .replace(/\b579\b/g, 'five seven nine')
    .replace(/\b569\b/g, 'five six nine')
    .replace(/\b559\b/g, 'five five nine')
    .replace(/\b59\b/g, 'five nine')
    .replace(/\b58\b/g, 'five eight')
    .replace(/\b57\b/g, 'five seven')
    .replace(/\b56\b/g, 'five six')
    .replace(/\b55\b/g, 'five five')
    .replace(/\b54\b/g, 'five four')
    .replace(/\b44\b/g, 'four four')
    .replace(/\b73s?\b/gi, 'seventy three')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Enforces authentic amateur radio callsign discipline on every roaming AI reply:
 * - Always identifies called station FIRST, calling station SECOND ("<USER>, this is <AI>")
 * - Never swaps or hallucinates another operator's callsign
 * - Uses official ITU phonetics on initial contact (Turn 1)
 * - Always closes active turns with "Back to you <USER>, this is <AI>, over."
 * - Always closes completed QSOs with explicit 73 and "<USER>, this is <AI>, clear."
 * - Always formats CW as "<USER> DE <AI> ... K/BK" or "... 73 SK"
 */
export function enforceCorrectCallsignProtocol(params: {
  replyText: string;
  cwReplyText: string;
  userCallsign: string;
  aiCallsign: string;
  qsoStage: RoamingAiQsoStage;
  isFirstTurn: boolean;
}): { replyText: string; cwReplyText: string } {
  const userCall = params.userCallsign.toUpperCase().replace(/[^A-Z0-9/]/g, '').trim() || 'OPERATOR';
  const aiCall = params.aiCallsign.toUpperCase().replace(/[^A-Z0-9/]/g, '').trim();
  const userEsc = escapeRegExp(userCall);
  const aiEsc = escapeRegExp(aiCall);
  const phonetics = callsignToItuPhonetics(aiCall);

  let text = params.replyText
    .replace(/[*_`#]/g, '')
    .replace(/\s*·\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();

  // 1. Replace any accidental self-identification with another roaming operator's callsign
  for (const otherOp of ROAMING_AI_OPERATORS) {
    if (otherOp.callsign === aiCall || otherOp.callsign === userCall) continue;
    const otherEsc = escapeRegExp(otherOp.callsign);
    text = text.replace(
      new RegExp(`\\b(this is|de|here is)\\s+${otherEsc}\\b`, 'gi'),
      `$1 ${aiCall}`
    );
    text = text.replace(
      new RegExp(`\\b${otherEsc}(?=[,\\s]+(?:over|clear|standing by|out)\\b)`, 'gi'),
      aiCall
    );
  }

  // 2. Fix swapped callsigns ("<AI>, this is <USER>" -> "<USER>, this is <AI>")
  text = text.replace(
    new RegExp(`\\b${aiEsc}[,\\s-]+(?:this is|de|from)\\s+${userEsc}\\b`, 'gi'),
    `${userCall}, this is ${aiCall}`
  );
  text = text.replace(
    new RegExp(`\\bback to you[,\\s]+${aiEsc}\\b`, 'gi'),
    `Back to you ${userCall}`
  );

  // 3. Enforce canonical opening: called station FIRST, calling station SECOND
  const openingWindow = text.slice(0, 96).toUpperCase();
  const userOpenIdx = openingWindow.indexOf(userCall);
  const aiOpenIdx = openingWindow.indexOf(aiCall);
  const hasProperOpening =
    userOpenIdx >= 0 &&
    aiOpenIdx > userOpenIdx &&
    userOpenIdx <= 36 &&
    aiOpenIdx <= 80;

  const firstPhoneticWord = phonetics ? phonetics.split(' ')[0] : '';
  const alreadyHasPhonetics =
    Boolean(firstPhoneticWord) &&
    new RegExp(`\\b${escapeRegExp(firstPhoneticWord)}\\b`, 'i').test(text.slice(0, 160));

  if (!hasProperOpening) {
    // Strip broken partial openers (e.g. starting with AI callsign alone or "This is AI...")
    text = text
      .replace(new RegExp(`^(?:this is\\s+)?${aiEsc}[,!.:\\s-]+`, 'i'), '')
      .replace(new RegExp(`^${userEsc}[,!.:\\s-]+(?:this is\\s+)?`, 'i'), '')
      .trim();
    const prefix =
      params.isFirstTurn && phonetics && !alreadyHasPhonetics
        ? `${userCall}, this is ${aiCall}, ${phonetics}.`
        : `${userCall}, this is ${aiCall}.`;
    text = text ? `${prefix} ${text}` : prefix;
  } else if (params.isFirstTurn && phonetics && !alreadyHasPhonetics) {
    text = text.replace(new RegExp(`\\b(${aiEsc})\\b`, 'i'), `$1, ${phonetics}`);
  }

  // 4. Enforce canonical closing (called station first, calling station second) using ONLY the final sentence
  const ensureSentenceEnd = (s: string): string => (/[.!?]$/.test(s) ? s : `${s}.`);
  const getFinalSentenceUpper = (s: string): string => {
    const trimmed = s.replace(/[.!?]+$/, '').trim();
    const parts = trimmed.split(/[.!?]+/).map((p) => p.trim()).filter(Boolean);
    return (parts[parts.length - 1] ?? trimmed).toUpperCase();
  };

  if (params.qsoStage === 'complete') {
    // Never say "over" when signing off
    text = text
      .replace(/\bback to you[^.!?]*\bover[.!?]*$/i, '')
      .replace(new RegExp(`[,\\s]*(?:${userEsc}[,\\s]+)?(?:this is\\s+)?${aiEsc}[,\\s]+over[.!?]*$`, 'i'), '')
      .replace(/\bover[.!?]*$/i, '')
      .trim();

    const cleanTail = getFinalSentenceUpper(text);
    const has73 = /\b(73|seventy[- ]?three)\b/i.test(text);
    const hasOrderedClearTail =
      cleanTail.lastIndexOf(userCall) >= 0 &&
      cleanTail.lastIndexOf(aiCall) > cleanTail.lastIndexOf(userCall) &&
      /\b(clear|out|sk|signing off|qrt)\b/i.test(cleanTail);

    if (!hasOrderedClearTail || !has73) {
      // Strip partial trailing sign-off fragments like "<AI> clear." so we don't duplicate
      text = text
        .replace(new RegExp(`[,\\s]*(?:${userEsc}[,\\s]+)?(?:this is\\s+)?${aiEsc}[,\\s]+(?:clear|out|signing off)[.!?]*$`, 'i'), '')
        .replace(new RegExp(`[,\\s]*${userEsc}[,\\s]+(?:clear|out)[.!?]*$`, 'i'), '')
        .trim();
      const signOffTail = has73
        ? `${userCall}, this is ${aiCall}, clear.`
        : `Best 73 and good DX, ${userCall}, this is ${aiCall}, clear.`;
      text = text ? `${ensureSentenceEnd(text)} ${signOffTail}` : signOffTail;
    }
  } else {
    const tailSentence = getFinalSentenceUpper(text);
    const tailUserIdx = tailSentence.lastIndexOf(userCall);
    const tailAiIdx = tailSentence.lastIndexOf(aiCall);
    const hasOrderedOverTail =
      tailUserIdx >= 0 &&
      tailAiIdx > tailUserIdx &&
      /\bover$/i.test(tailSentence);

    if (!hasOrderedOverTail) {
      // Strip partial hand-off endings ("Over.", "Back to you M0TEST, G4OTB over.", etc.) before appending canonical hand-off
      text = text
        .replace(/\bback to you[^.!?]*\bover[.!?]*$/i, '')
        .replace(new RegExp(`[,\\s]*(?:${userEsc}[,\\s]+)?(?:this is\\s+)?${aiEsc}[,\\s]+over[.!?]*$`, 'i'), '')
        .replace(new RegExp(`[,\\s]*${userEsc}[,\\s]+over[.!?]*$`, 'i'), '')
        .replace(/\bover[.!?]*$/i, '')
        .trim();
      const handOff = `Back to you ${userCall}, this is ${aiCall}, over.`;
      text = text ? `${ensureSentenceEnd(text)} ${handOff}` : handOff;
    }
  }

  text = text.replace(/\s+/g, ' ').replace(/\.\./g, '.').trim();

  // 5. Enforce authentic CW callsign protocol: "<USER> DE <AI> ... K/BK" or "... 73 SK"
  let cw = (params.cwReplyText || '')
    .toUpperCase()
    .replace(/[^A-Z0-9 /?.-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Fix swapped CW callsigns ("<AI> DE <USER>" -> "<USER> DE <AI>")
  cw = cw.replace(new RegExp(`^${aiEsc}\\s+DE\\s+${userEsc}\\b`), `${userCall} DE ${aiCall}`);

  if (!cw.startsWith(`${userCall} DE ${aiCall}`)) {
    cw = cw
      .replace(new RegExp(`^(?:${userEsc}|${aiEsc})\\s+DE\\s+[A-Z0-9/]+\\s*`), '')
      .trim();
    cw = cw ? `${userCall} DE ${aiCall} ${cw}` : `${userCall} DE ${aiCall} R FB`;
  }

  if (params.qsoStage === 'complete') {
    cw = cw.replace(/\s+(?:BK|K|PSE K)$/, '').trim();
    if (!/\b73\b/.test(cw)) {
      cw = `${cw} 73 GL`;
    }
    if (!/\bSK$/.test(cw)) {
      cw = `${cw} SK`;
    }
  } else {
    cw = cw.replace(/\s+SK$/, '').trim();
    if (!/\b(BK|K)$/.test(cw)) {
      cw = `${cw} BK`;
    }
  }

  return {
    replyText: text,
    cwReplyText: cw.slice(0, 76).trim(),
  };
}

function sanitizeTextForNeuralSsml(text: string): string {
  return text
    .replace(/&/g, ' and ')
    .replace(/[<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Synthesizes crisp, genuinely natural 24 kHz human speech using Microsoft Azure/Edge
 * studio neural voices (unique native male/female voice & regional accent per operator,
 * ZERO pitch-shifting, ZERO robotic artifacts, ZERO daily free-tier quota cutoff).
 */
async function synthesizeEdgeChunkPcm24k(
  cleanText: string,
  voiceName: string,
  timeoutMs = 7500
): Promise<Buffer | null> {
  const tts = new MsEdgeTTS({
    connectionTimeoutMs: 4000,
    synthesisTimeoutMs: timeoutMs,
  });
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const mp3Buffer = await Promise.race([
      (async () => {
        await tts.setMetadata(voiceName, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
        const { audioStream } = tts.toStream(cleanText, { rate: '+16%' });
        const chunks: Buffer[] = [];
        for await (const chunk of audioStream) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        return Buffer.concat(chunks);
      })(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Edge neural TTS timeout (${voiceName})`)), timeoutMs);
      }),
    ]);

    if (mp3Buffer.length < 512) return null;

    // Decode studio 24 kHz MP3 into broadcast-leveled 24 kHz mono PCM16 (zero pitch shifting, punchy audible RMS without flat-top clipping)
    const pcm24k = await runFfmpegToPcm16(
      mp3Buffer,
      'aresample=24000,highpass=f=90,acompressor=threshold=-20dB:ratio=2.8:attack=5:release=60:makeup=3.5dB,volume=5.5dB,alimiter=limit=0.92:attack=2:release=40:level=disabled',
      24000
    );
    return pcm24k && pcm24k.length >= 1024 ? pcm24k : null;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
    try {
      tts.close();
    } catch {
      // Ignore WebSocket close errors
    }
  }
}

export async function synthesizeEdgeNeuralSpeech(
  spokenText: string,
  operator: RoamingAiOperatorProfile
): Promise<{ audioBase64: string; audioMimeType: string; audioSource: 'neural' } | null> {
  const cleanText = sanitizeTextForNeuralSsml(spokenText);
  if (!cleanText || !operator.edgeNeuralVoice) return null;

  // Split multi-sentence ragchew replies into ~240-char chunks synthesized in parallel
  // so long Turn 2+ replies complete in ~2-4s without risking WebSocket timeouts.
  const chunks =
    cleanText.length > 260 ? splitTextForTtsChunks(cleanText, 240).slice(0, 6) : [cleanText];

  const maleFallbacks = ['en-US-BrianNeural', 'en-US-SteffanNeural', 'en-US-ChristopherNeural'];
  const femaleFallbacks = ['en-US-JennyNeural', 'en-US-AriaNeural', 'en-GB-LibbyNeural'];
  const pool = operator.gender === 'male' ? maleFallbacks : femaleFallbacks;
  const candidateVoices = [
    operator.edgeNeuralVoice,
    ...pool.filter((v) => v !== operator.edgeNeuralVoice).slice(0, 1),
  ];

  for (let i = 0; i < candidateVoices.length; i += 1) {
    const voice = candidateVoices[i];
    const timeoutMs = i === 0 ? 7500 : 6500;
    const pcmChunks = await Promise.all(
      chunks.map((chunk) => synthesizeEdgeChunkPcm24k(chunk, voice, timeoutMs))
    );
    if (pcmChunks.every((buf) => Boolean(buf))) {
      const pauseBuf = Buffer.alloc(Math.floor(24000 * 0.12) * 2);
      const interleaved: Buffer[] = [];
      for (let idx = 0; idx < pcmChunks.length; idx += 1) {
        interleaved.push(pcmChunks[idx]!);
        if (idx < pcmChunks.length - 1) {
          interleaved.push(pauseBuf);
        }
      }
      const wavBuf = encodePcm16ToWav(Buffer.concat(interleaved), 24000, 1);
      return {
        audioBase64: wavBuf.toString('base64'),
        audioMimeType: 'audio/wav',
        audioSource: 'neural',
      };
    }
  }
  return null;
}

async function synthesizeRoamingAiSpeech(
  text: string,
  operator: RoamingAiOperatorProfile
): Promise<{
  audioBase64: string;
  audioMimeType: string;
  audioSource: 'neural' | 'gemini' | 'backup' | 'fallback';
}> {
  const spokenText = prepareSpokenRadioText(text);

  // Tier 1: Unlimited studio 24 kHz neural human voices (authentic regional accents, native male/female, ~1-2s)
  const neuralAudio = await synthesizeEdgeNeuralSpeech(spokenText, operator);
  if (neuralAudio) {
    return neuralAudio;
  }

  // Tier 2: Gemini Neural TTS (3-model fallback chain, untouched studio WAV)
  const audioAi = getAudioGenAiClient();
  if (audioAi) {
    const geminiLang = operator.accentLang === 'en-ZA' ? 'en-GB' : operator.accentLang;
    const voiceStyle =
      operator.voiceStyle ||
      (operator.gender === 'male'
        ? `Warm, natural adult male amateur radio HF SSB operator named ${operator.operatorName} speaking conversationally on air.`
        : `Warm, natural adult female amateur radio HF SSB operator named ${operator.operatorName} speaking conversationally on air.`);

    const ttsCandidates: Array<{
      model: string;
      useSpeakersConfig: boolean;
      timeoutMs: number;
      isBlocked: () => boolean;
      block: (ms: number) => void;
    }> = [
      {
        model: GEMINI_TTS_PRIMARY_MODEL,
        useSpeakersConfig: false,
        timeoutMs: 2800,
        isBlocked: () => Date.now() < geminiTtsPrimaryBlockedUntilMs,
        block: (ms) => {
          geminiTtsPrimaryBlockedUntilMs = Date.now() + ms;
        },
      },
      {
        model: GEMINI_TTS_SECONDARY_MODEL,
        useSpeakersConfig: true,
        timeoutMs: 2800,
        isBlocked: () => Date.now() < geminiTtsSecondaryBlockedUntilMs,
        block: (ms) => {
          geminiTtsSecondaryBlockedUntilMs = Date.now() + ms;
        },
      },
    ];

    for (const candidate of ttsCandidates) {
      if (candidate.isBlocked()) continue;
      try {
        const speakerTag = operator.operatorName;
        const ttsInput = candidate.useSpeakersConfig
          ? [
              {
                type: 'text' as const,
                text: `${speakerTag}: ${spokenText}`,
                annotations: [
                  {
                    type: 'speech_metadata' as const,
                    speaker: speakerTag,
                    style: voiceStyle,
                  },
                ],
              },
            ]
          : [
              {
                type: 'text' as const,
                text: spokenText,
                annotations: [
                  {
                    type: 'speech_metadata' as const,
                    style: voiceStyle,
                  },
                ],
              },
            ];

        const ttsPromise = audioAi.interactions.create({
          model: candidate.model,
          input: ttsInput,
          generation_config: {
            speech_config: candidate.useSpeakersConfig
              ? {
                  speakers: [
                    {
                      speaker: speakerTag,
                      voice: operator.voiceName,
                    },
                  ],
                }
              : [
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
            candidate.block(GEMINI_QUOTA_COOLDOWN_MS);
          }
        });

        const interaction = await Promise.race([
          ttsPromise,
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error(`Gemini TTS timeout (${candidate.model})`)), candidate.timeoutMs)
          ),
        ]);

        const base64Audio = interaction.output_audio?.data;
        if (base64Audio) {
          const rawBuf = Buffer.from(base64Audio, 'base64');
          const mime = interaction.output_audio?.mime_type ?? 'audio/wav';
          let wavBuf: Buffer;
          // Unary Gemini 3.8 TTS returns a complete RIFF WAV file; 2.5 returns raw L16 PCM
          if (rawBuf.length >= 44 && rawBuf.subarray(0, 4).toString('ascii') === 'RIFF') {
            wavBuf = rawBuf;
          } else if (mime.includes('wav')) {
            wavBuf = rawBuf;
          } else {
            const rateMatch = mime.match(/rate=(\d+)/i);
            const sampleRate = rateMatch ? Number(rateMatch[1]) || 24000 : 24000;
            wavBuf = encodePcm16ToWav(rawBuf, sampleRate, 1);
          }
          // Preserve pure studio Gemini neural human voices untouched (no artificial pitch-shifting!)
          return {
            audioBase64: wavBuf.toString('base64'),
            audioMimeType: 'audio/wav',
            audioSource: 'gemini',
          };
        }
      } catch (err) {
        if (isQuotaError(err)) {
          candidate.block(GEMINI_QUOTA_COOLDOWN_MS);
        } else {
          candidate.block(GEMINI_TIMEOUT_COOLDOWN_MS);
        }
      }
    }
  }

  try {
    return await synthesizeBackupVoiceAudio(spokenText, operator);
  } catch {
    // Never synthesize fake sine-wave/siren audio when TTS is unavailable; let the client use
    // verified browser natural speech synthesis or display the transcript cleanly.
    return {
      audioBase64: '',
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
  const phonetics = callsignToItuPhonetics(op.callsign);
  return `CQ DX, CQ ${bandVoice}. This is ${op.callsign}, ${phonetics}, ${op.operatorName} in ${op.locationLabel}, grid ${op.qth.grid}, calling CQ and standing by.`;
}

function buildRoamingStationId(operatorId: string, isFocused: boolean): string {
  return isFocused ? ROAMING_AI_STATION_ID : `${ROAMING_AI_STATION_ID}:${operatorId}`;
}

function isNearProtectedBeaconHz(freqHz: number): boolean {
  return PROTECTED_VOICE_BEACON_FREQS_HZ.some((b) => Math.abs(b - freqHz) < 12_000);
}

function allocateCleanBandFrequencyHz(
  band: BandId,
  seedIdx: number,
  usedFreqsOnBand: number[]
): { frequencyHz: number; mode: RadioMode } {
  const spec = getBandSpec(band);
  const defaultPreset = ROAMING_AI_BAND_FREQUENCIES[band] ?? {
    frequencyHz: spec.defaultHz,
    mode: (band === '40m' || band === '80m' ? 'LSB' : 'USB') as RadioMode,
  };
  const pool = ROAMING_AI_BAND_CHANNEL_POOL_HZ[band] ?? [defaultPreset.frequencyHz];
  const minSpacingHz = 8_000;

  for (let offset = 0; offset < pool.length; offset += 1) {
    const candidate = pool[(seedIdx + offset) % pool.length];
    if (candidate < spec.minHz + 4000 || candidate > spec.maxHz - 4000) continue;
    if (isNearProtectedBeaconHz(candidate)) continue;
    if (usedFreqsOnBand.every((f) => Math.abs(f - candidate) >= minSpacingHz)) {
      return { frequencyHz: candidate, mode: defaultPreset.mode };
    }
  }

  // Fallback sweep inside band limits
  for (let step = 0; step < 12; step += 1) {
    const candidate = Math.min(
      spec.maxHz - 5000,
      Math.max(spec.minHz + 5000, defaultPreset.frequencyHz + ((step % 2 === 0 ? 1 : -1) * Math.ceil(step / 2) * 10_000))
    );
    if (isNearProtectedBeaconHz(candidate)) continue;
    if (usedFreqsOnBand.every((f) => Math.abs(f - candidate) >= minSpacingHz)) {
      return { frequencyHz: candidate, mode: defaultPreset.mode };
    }
  }

  return defaultPreset;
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
    stationId?: string;
    roamIntervalMs?: number;
  }
): RoamingAiState {
  const nowMs = options?.nowMs ?? Date.now();
  const bandCond = evaluateBandCondition(band, propagation, op.qth);
  const intervalMs = options?.roamIntervalMs ?? DEFAULT_ROAM_INTERVAL_MS;
  const station: RemoteStation = {
    id: options?.stationId ?? ROAMING_AI_STATION_ID,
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
    roamIntervalMs: intervalMs,
    nextRoamAtMs: nowMs + intervalMs,
    lastUpdatedUtc: nowUtcLabel(),
    bandRatingLabel: `${bandCond.rating} (+${bandCond.dr2wSnrDb} dB)`,
  };
}

function scoreOpenBandsForOperator(
  op: RoamingAiOperatorProfile,
  propagation: PropagationConditions,
  options?: {
    userQth?: QthLocation;
    userAntennaId?: AntennaId;
    userPowerW?: number;
    nowMs?: number;
  }
): Array<{ band: BandId; score: number; open: boolean }> {
  const nowMs = options?.nowMs ?? Date.now();
  const candidateBands = Array.from(new Set<BandId>([...op.preferredBands, ...ROAMABLE_BANDS]));
  if (options?.userQth) {
    const antId = options.userAntennaId ?? 'yagi5';
    const powerW = options.userPowerW ?? 100;
    const bearingToOp = calculateBearingDeg(options.userQth, op.qth);
    const bearingToUser = calculateBearingDeg(op.qth, options.userQth);
    return candidateBands
      .map((band) => {
        const preset = ROAMING_AI_BAND_FREQUENCIES[band] ?? {
          frequencyHz: getBandSpec(band).defaultHz,
          mode: (band === '40m' || band === '80m' ? 'LSB' : 'USB') as RadioMode,
        };
        const st: RemoteStation = {
          id: buildRoamingStationId(op.id, false),
          callsign: op.callsign,
          band,
          frequencyHz: preset.frequencyHz,
          mode: preset.mode,
          powerW: op.powerW,
          antennaId: op.antennaId,
          rotorHeadingDeg: bearingToUser,
          qth: op.qth,
          isTransmitting: true,
          lastActiveAt: nowMs,
          isBeacon: false,
          serverId: 'global',
          groupId: 'open-hf',
        };
        const link = evaluateRoamingAiLink({
          station: st,
          userQth: options.userQth!,
          rxBand: band,
          rxFrequencyHz: preset.frequencyHz,
          rxMode: preset.mode,
          userAntennaId: antId,
          userRotorHeadingDeg: bearingToOp,
          userPowerW: powerW,
          conditions: propagation,
        });
        const prefBonus = op.preferredBands.includes(band) ? 6 : 0;
        const voiceBonus = preset.mode === 'USB' || preset.mode === 'LSB' ? 12 : 0;
        const score =
          (link.twoWayOpen ? 100 : 0) +
          (link.rxEval.propagationOpen ? 35 : 0) +
          link.rxEval.snrDb +
          prefBonus +
          voiceBonus;
        return { band, score, open: link.twoWayOpen || link.rxEval.propagationOpen };
      })
      .sort((a, b) => b.score - a.score);
  }

  return candidateBands
    .map((band) => {
      const cond = evaluateBandCondition(band, propagation, op.qth);
      const preset = ROAMING_AI_BAND_FREQUENCIES[band];
      const prefBonus = op.preferredBands.includes(band) ? 6 : 0;
      const voiceBonus = !preset || preset.mode === 'USB' || preset.mode === 'LSB' ? 12 : 0;
      const open = cond.rating === 'Excellent' || cond.rating === 'Good' || cond.rating === 'Fair';
      const score = (open ? 60 : 0) + cond.dr2wSnrDb + prefBonus + voiceBonus;
      return { band, score, open };
    })
    .sort((a, b) => b.score - a.score);
}

function syncFocusedIntoRoster(): void {
  if (!activeState) return;
  // Ensure every other roster entry has a unique non-primary station ID
  for (const [opId, st] of activeRoamingRoster.entries()) {
    if (opId !== activeState.operatorId && st.station.id === ROAMING_AI_STATION_ID) {
      activeRoamingRoster.set(opId, {
        ...st,
        station: {
          ...st.station,
          id: buildRoamingStationId(opId, false),
          isTransmitting: false,
        },
      });
    }
  }
  activeRoamingRoster.set(activeState.operatorId, {
    ...activeState,
    station: {
      ...activeState.station,
      id: ROAMING_AI_STATION_ID,
    },
  });
}

function getUsedFreqsOnBand(band: BandId, excludeOperatorId?: string): number[] {
  const used: number[] = [];
  for (const [opId, st] of activeRoamingRoster.entries()) {
    if (opId === excludeOperatorId) continue;
    if (st.station.band === band) {
      used.push(st.station.frequencyHz);
    }
  }
  return used;
}

export function getActiveRoamingAiRoster(
  propagation: PropagationConditions,
  options?: {
    userQth?: QthLocation;
    userAntennaId?: AntennaId;
    userPowerW?: number;
    nowMs?: number;
  }
): RoamingAiState[] {
  const nowMs = options?.nowMs ?? Date.now();
  const focused = getCurrentRoamingAiState(propagation);
  syncFocusedIntoRoster();

  const targetCount = Math.min(ROAMING_AI_CONCURRENT_COUNT, ROAMING_AI_OPERATORS.length);

  // Track how many operators are already placed per band so we spread across multiple open bands
  // while still allowing 2-3 simultaneous stations on popular open bands like 20m/15m/40m.
  const countPerBand = new Map<BandId, number>();
  for (const st of activeRoamingRoster.values()) {
    countPerBand.set(st.station.band, (countPerBand.get(st.station.band) ?? 0) + 1);
  }

  // Fill up to targetCount distinct simultaneous operators across open HF bands
  if (activeRoamingRoster.size < targetCount) {
    const startIdx = Math.max(0, activeOperatorIdx);
    for (let offset = 1; offset <= ROAMING_AI_OPERATORS.length && activeRoamingRoster.size < targetCount; offset += 1) {
      const idx = (startIdx + offset) % ROAMING_AI_OPERATORS.length;
      const op = ROAMING_AI_OPERATORS[idx];
      if (activeRoamingRoster.has(op.id)) continue;

      const scored = scoreOpenBandsForOperator(op, propagation, {
        userQth: options?.userQth,
        userAntennaId: options?.userAntennaId,
        userPowerW: options?.userPowerW,
        nowMs,
      });
      const openCandidates = scored.filter((s) => s.open);
      const pool = openCandidates.length > 0 ? openCandidates : scored;

      // Prefer spreading across bands that currently have fewer operators (cap ~2-3 per band when other open bands exist)
      const bestChoice = [...pool].sort((a, b) => {
        const countA = countPerBand.get(a.band) ?? 0;
        const countB = countPerBand.get(b.band) ?? 0;
        const penaltyA = countA * 18;
        const penaltyB = countB * 18;
        return (b.score - penaltyB) - (a.score - penaltyA);
      })[0];

      const targetBand: BandId = bestChoice?.band ?? '20m';
      const usedOnBand = getUsedFreqsOnBand(targetBand, op.id);
      const alloc = allocateCleanBandFrequencyHz(targetBand, idx, usedOnBand);
      const staggeredInterval = DEFAULT_ROAM_INTERVAL_MS + ((idx % 4) + 1) * 45_000;
      const st = buildStateFromOperator(op, targetBand, alloc.frequencyHz, alloc.mode, propagation, {
        status: 'calling_cq',
        qsoStage: 'calling_cq',
        activePartnerCallsign: null,
        nowMs,
        stationId: buildRoamingStationId(op.id, false),
        roamIntervalMs: staggeredInterval,
      });
      activeRoamingRoster.set(op.id, st);
      countPerBand.set(targetBand, (countPerBand.get(targetBand) ?? 0) + 1);
    }
  }

  // Trim if somehow over targetCount (never remove focused)
  if (activeRoamingRoster.size > targetCount) {
    for (const opId of Array.from(activeRoamingRoster.keys())) {
      if (activeRoamingRoster.size <= targetCount) break;
      if (opId === focused.operatorId) continue;
      activeRoamingRoster.delete(opId);
    }
  }

  // Return focused operator first, then all other simultaneous on-air operators
  const result: RoamingAiState[] = [focused];
  for (const [opId, st] of activeRoamingRoster.entries()) {
    if (opId === focused.operatorId) continue;
    result.push(st);
  }
  return result;
}

export function findOnAirRoamingOperatorAtFrequency(
  band: BandId,
  frequencyHz: number,
  toleranceHz = 3500
): RoamingAiState | null {
  if (
    activeState &&
    activeState.station.band === band &&
    Math.abs(activeState.station.frequencyHz - frequencyHz) <= toleranceHz
  ) {
    return activeState;
  }
  let best: RoamingAiState | null = null;
  let bestDiff = Number.POSITIVE_INFINITY;
  for (const st of activeRoamingRoster.values()) {
    if (st.station.band !== band) continue;
    const diff = Math.abs(st.station.frequencyHz - frequencyHz);
    if (diff <= toleranceHz && diff < bestDiff) {
      best = st;
      bestDiff = diff;
    }
  }
  return best;
}

export function focusRoamingAiOperator(
  operatorIdOrCallsign: string,
  propagation: PropagationConditions,
  options?: {
    userQth?: QthLocation;
    userAntennaId?: AntennaId;
    userPowerW?: number;
  }
): RoamingAiState | null {
  const idx = resolveOperatorIndex(operatorIdOrCallsign);
  if (idx === null) return null;
  const op = ROAMING_AI_OPERATORS[idx];
  getActiveRoamingAiRoster(propagation, options);

  const existing = activeRoamingRoster.get(op.id);
  const prevFocused = activeState;
  if (prevFocused && prevFocused.operatorId !== op.id) {
    activeRoamingRoster.set(prevFocused.operatorId, {
      ...prevFocused,
      status: 'calling_cq',
      station: {
        ...prevFocused.station,
        id: buildRoamingStationId(prevFocused.operatorId, false),
        isTransmitting: false,
      },
    });
  }

  if (existing) {
    activeState = {
      ...existing,
      lastUpdatedUtc: nowUtcLabel(),
      station: {
        ...existing.station,
        id: ROAMING_AI_STATION_ID,
        lastActiveAt: Date.now(),
      },
    };
    activeOperatorIdx = idx;
    syncFocusedIntoRoster();
    return activeState;
  }

  // Operator wasn't in the current active roster yet: place them on their best open band cleanly
  const scored = scoreOpenBandsForOperator(op, propagation, options);
  const targetBand: BandId = scored[0]?.band ?? '20m';
  const usedOnBand = getUsedFreqsOnBand(targetBand, op.id);
  const alloc = allocateCleanBandFrequencyHz(targetBand, idx, usedOnBand);
  activeState = buildStateFromOperator(op, targetBand, alloc.frequencyHz, alloc.mode, propagation, {
    status: 'calling_cq',
    qsoStage: 'calling_cq',
    activePartnerCallsign: null,
    stationId: ROAMING_AI_STATION_ID,
  });
  activeOperatorIdx = idx;
  syncFocusedIntoRoster();
  // Trim oldest non-focused entry to maintain ROAMING_AI_CONCURRENT_COUNT
  if (activeRoamingRoster.size > ROAMING_AI_CONCURRENT_COUNT) {
    for (const opId of Array.from(activeRoamingRoster.keys())) {
      if (activeRoamingRoster.size <= ROAMING_AI_CONCURRENT_COUNT) break;
      if (opId === activeState.operatorId) continue;
      activeRoamingRoster.delete(opId);
    }
  }
  return activeState;
}

export function rotateBackgroundRoamingRoster(
  propagation: PropagationConditions,
  nowMs = Date.now()
): { roster: RoamingAiState[]; changed: boolean } {
  const roster = getActiveRoamingAiRoster(propagation, { nowMs });
  const focusedId = activeState?.operatorId ?? null;
  let changed = false;

  // Rotate at most 1 due background operator per cycle so the band stays lively without thrashing
  for (const st of roster) {
    if (st.operatorId === focusedId) continue;
    if (nowMs < st.nextRoamAtMs) continue;

    // Pick a standby operator not currently on air (or move this operator to a fresh open band)
    const offAirOps = ROAMING_AI_OPERATORS.filter((o) => !activeRoamingRoster.has(o.id));
    const nextOp =
      offAirOps.length > 0
        ? offAirOps[Math.floor((nowMs / 1000) % offAirOps.length)]
        : ROAMING_AI_OPERATORS.find((o) => o.id === st.operatorId) ?? ROAMING_AI_OPERATORS[0];
    const nextIdx = ROAMING_AI_OPERATORS.findIndex((o) => o.id === nextOp.id);

    activeRoamingRoster.delete(st.operatorId);
    const scored = scoreOpenBandsForOperator(nextOp, propagation, { nowMs });
    const open = scored.filter((s) => s.open);
    const pool = open.length > 0 ? open : scored;
    const diffBand = pool.filter((s) => s.band !== st.station.band);
    const targetBand: BandId = diffBand[0]?.band ?? pool[0]?.band ?? '20m';
    const usedOnBand = getUsedFreqsOnBand(targetBand, nextOp.id);
    const alloc = allocateCleanBandFrequencyHz(targetBand, Math.max(0, nextIdx), usedOnBand);

    const nextState = buildStateFromOperator(nextOp, targetBand, alloc.frequencyHz, alloc.mode, propagation, {
      status: 'calling_cq',
      qsoStage: 'calling_cq',
      activePartnerCallsign: null,
      nowMs,
      stationId: buildRoamingStationId(nextOp.id, false),
      roamIntervalMs: DEFAULT_ROAM_INTERVAL_MS + 90_000,
    });
    activeRoamingRoster.set(nextOp.id, nextState);
    changed = true;
    break;
  }

  return {
    roster: getActiveRoamingAiRoster(propagation, { nowMs }),
    changed,
  };
}

export function getCurrentRoamingAiState(propagation: PropagationConditions): RoamingAiState {
  if (!activeState) {
    return roamToNextBand(propagation, { force: true }).state;
  }
  return activeState;
}

export function resolveOperatorIndex(operatorIdOrCallsign?: string): number | null {
  if (!operatorIdOrCallsign) return null;
  const clean = operatorIdOrCallsign.trim().toLowerCase();
  if (!clean) return null;
  const idx = ROAMING_AI_OPERATORS.findIndex(
    (o) => o.id.toLowerCase() === clean || o.callsign.toLowerCase() === clean
  );
  return idx >= 0 ? idx : null;
}

export function getActiveRoamingOperator(): RoamingAiOperatorProfile {
  if (activeState) {
    const matched = ROAMING_AI_OPERATORS.find((o) => o.id === activeState?.operatorId);
    if (matched) return matched;
  }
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
  syncFocusedIntoRoster();
  return activeState;
}

export function buildRoamingAiClusterSpot(state: RoamingAiState): DxClusterSpot {
  return {
    id: `spot-roaming-ai-${state.operatorId}`,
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

export function buildRoamingAiRosterClusterSpots(roster: RoamingAiState[]): DxClusterSpot[] {
  return roster.map((st) => buildRoamingAiClusterSpot(st));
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
  atuMatchFactor?: number;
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
    atuMatchFactor = 0,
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
      atuMatchFactor,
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
            atuMatchFactor,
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
    preferredOperatorId?: string;
    nowMs?: number;
    userQth?: QthLocation;
    userAntennaId?: AntennaId;
    userRotorHeadingDeg?: number;
    userPowerW?: number;
  }
): { state: RoamingAiState; roamed: boolean; spot: DxClusterSpot } {
  const nowMs = options?.nowMs ?? Date.now();
  const requestedOpIdx = resolveOperatorIndex(options?.preferredOperatorId);
  const hasExplicitOp = requestedOpIdx !== null;
  if (
    !options?.force &&
    !hasExplicitOp &&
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

  const prevBand = activeState?.station.band;
  let nextIdx = hasExplicitOp ? requestedOpIdx : (activeOperatorIdx + 1) % ROAMING_AI_OPERATORS.length;
  let op = ROAMING_AI_OPERATORS[nextIdx];
  let targetBand: BandId;

  if (options?.preferredBand) {
    targetBand = options.preferredBand;
    if (options?.userQth && !hasExplicitOp) {
      const userQth = options.userQth;
      const antId: AntennaId = options.userAntennaId ?? 'yagi5';
      const evalPowerW =
        typeof options.userPowerW === 'number' && Number.isFinite(options.userPowerW)
          ? Math.max(5, Math.min(1500, options.userPowerW))
          : 15;
      const preset = ROAMING_AI_BAND_FREQUENCIES[targetBand] ?? {
        frequencyHz: getBandSpec(targetBand).defaultHz,
        mode: (targetBand === '40m' || targetBand === '80m' ? 'LSB' : 'USB') as RadioMode,
      };
      let bestOpIdx = nextIdx;
      let bestScore = -Infinity;
      for (let i = 0; i < ROAMING_AI_OPERATORS.length; i++) {
        const candOp = ROAMING_AI_OPERATORS[i];
        const bearingToOp = calculateBearingDeg(userQth, candOp.qth);
        const st: RemoteStation = {
          id: ROAMING_AI_STATION_ID,
          callsign: candOp.callsign,
          band: targetBand,
          frequencyHz: preset.frequencyHz,
          mode: preset.mode,
          powerW: candOp.powerW,
          antennaId: candOp.antennaId,
          rotorHeadingDeg: calculateBearingDeg(candOp.qth, userQth),
          qth: candOp.qth,
          isTransmitting: true,
          lastActiveAt: nowMs,
          isBeacon: false,
          serverId: 'global',
          groupId: 'open-hf',
        };
        const link = evaluateRoamingAiLink({
          station: st,
          userQth,
          rxBand: targetBand,
          rxFrequencyHz: preset.frequencyHz,
          rxMode: preset.mode,
          userAntennaId: antId,
          userRotorHeadingDeg: bearingToOp,
          userPowerW: evalPowerW,
          conditions: propagation,
        });
        const prefBonus = candOp.preferredBands.includes(targetBand) ? 12 : 0;
        const score =
          (link.twoWayOpen ? 120 : 0) +
          (link.rxEval.propagationOpen ? 40 : 0) +
          link.rxEval.snrDb +
          prefBonus;
        if (score > bestScore) {
          bestScore = score;
          bestOpIdx = i;
        }
      }
      activeOperatorIdx = bestOpIdx;
      op = ROAMING_AI_OPERATORS[bestOpIdx];
    } else {
      activeOperatorIdx = nextIdx;
      op = ROAMING_AI_OPERATORS[nextIdx];
    }
  } else if (options?.userQth) {
    // Round-robin across operators (or honor explicit operator selection), selecting an open path to userQth
    const userQth = options.userQth;
    const antId: AntennaId = options.userAntennaId ?? 'yagi5';
    const evalPowerW =
      typeof options.userPowerW === 'number' && Number.isFinite(options.userPowerW)
        ? Math.max(5, Math.min(1500, options.userPowerW))
        : 15;
    const scoreOperatorBands = (candidateOp: RoamingAiOperatorProfile) => {
      const bearingToOp = calculateBearingDeg(userQth, candidateOp.qth);
      const candidateBands = Array.from(new Set<BandId>([...candidateOp.preferredBands, ...ROAMABLE_BANDS]));
      return candidateBands
        .map((band) => {
          const preset = ROAMING_AI_BAND_FREQUENCIES[band] ?? {
            frequencyHz: getBandSpec(band).defaultHz,
            mode: (band === '40m' || band === '80m' ? 'LSB' : 'USB') as RadioMode,
          };
          const st: RemoteStation = {
            id: ROAMING_AI_STATION_ID,
            callsign: candidateOp.callsign,
            band,
            frequencyHz: preset.frequencyHz,
            mode: preset.mode,
            powerW: candidateOp.powerW,
            antennaId: candidateOp.antennaId,
            rotorHeadingDeg: calculateBearingDeg(candidateOp.qth, userQth),
            qth: candidateOp.qth,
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
            userPowerW: evalPowerW,
            conditions: propagation,
          });
          const prefBonus = candidateOp.preferredBands.includes(band) ? 8 : 0;
          const voiceBonus = preset.mode === 'USB' || preset.mode === 'LSB' ? 14 : 0;
          const score =
            (link.twoWayOpen ? 100 : 0) +
            (link.rxEval.propagationOpen ? 35 : 0) +
            link.rxEval.snrDb +
            prefBonus +
            voiceBonus;
          return { band, score, twoWayOpen: link.twoWayOpen };
        })
        .sort((a, b) => b.score - a.score);
    };

    let chosenScored = scoreOperatorBands(op);
    if (!hasExplicitOp && !chosenScored.some((c) => c.twoWayOpen)) {
      for (let offset = 2; offset <= ROAMING_AI_OPERATORS.length; offset += 1) {
        const candIdx = (activeOperatorIdx + offset) % ROAMING_AI_OPERATORS.length;
        const candOp = ROAMING_AI_OPERATORS[candIdx];
        const candScored = scoreOperatorBands(candOp);
        if (candScored.some((c) => c.twoWayOpen)) {
          nextIdx = candIdx;
          op = candOp;
          chosenScored = candScored;
          break;
        }
      }
    }
    activeOperatorIdx = nextIdx;
    const openOnly = chosenScored.filter((c) => c.twoWayOpen);
    const pool = openOnly.length > 0 ? openOnly : chosenScored;
    const diffBand = !hasExplicitOp ? pool.filter((c) => c.band !== prevBand) : pool;
    targetBand = diffBand[0]?.band ?? pool[0]?.band ?? selectBestOpenBandForRoam(propagation, prevBand).band;
  } else {
    activeOperatorIdx = nextIdx;
    // Evaluate real global DX paths (>=2500 km, excluding local NVIS) so startup/auto-roam picks open SSB DX bands
    const allDxAnchors: QthLocation[] = [
      { lat: -33.92, lon: 18.42, grid: 'JF96' },
      { lat: 51.5, lon: -0.1, grid: 'IO91' },
      { lat: 40.71, lon: -74.0, grid: 'FN20' },
      { lat: 35.68, lon: 139.65, grid: 'PM95' },
    ];
    const dxAnchors = allDxAnchors.filter((anchor) => haversineDistanceKm(anchor, op.qth) >= 2500);
    const activeAnchors = dxAnchors.length > 0 ? dxAnchors : allDxAnchors;
    const candidateBands = Array.from(new Set<BandId>([...op.preferredBands, ...ROAMABLE_BANDS]));
    const scoredDx = candidateBands
      .map((band) => {
        const preset = ROAMING_AI_BAND_FREQUENCIES[band] ?? {
          frequencyHz: getBandSpec(band).defaultHz,
          mode: (band === '40m' || band === '80m' ? 'LSB' : 'USB') as RadioMode,
        };
        let openPaths = 0;
        let snrSum = 0;
        for (const anchor of activeAnchors) {
          const bearingToOp = calculateBearingDeg(anchor, op.qth);
          const st: RemoteStation = {
            id: ROAMING_AI_STATION_ID,
            callsign: op.callsign,
            band,
            frequencyHz: preset.frequencyHz,
            mode: preset.mode,
            powerW: op.powerW,
            antennaId: op.antennaId,
            rotorHeadingDeg: calculateBearingDeg(op.qth, anchor),
            qth: op.qth,
            isTransmitting: true,
            lastActiveAt: nowMs,
            isBeacon: false,
            serverId: 'global',
            groupId: 'open-hf',
          };
          const link = evaluateRoamingAiLink({
            station: st,
            userQth: anchor,
            rxBand: band,
            rxFrequencyHz: preset.frequencyHz,
            rxMode: preset.mode,
            userAntennaId: 'yagi5',
            userRotorHeadingDeg: bearingToOp,
            userPowerW: 100,
            conditions: propagation,
          });
          if (link.twoWayOpen) openPaths += 1;
          snrSum += Math.max(-30, Math.min(45, link.rxEval.snrDb));
        }
        const prefBonus = op.preferredBands.includes(band) ? 6 : 0;
        const voiceBonus = preset.mode === 'USB' || preset.mode === 'LSB' ? 14 : 0;
        const score = openPaths * 45 + snrSum / activeAnchors.length + prefBonus + voiceBonus;
        return { band, score };
      })
      .sort((a, b) => b.score - a.score);
    const diffPreferred = !hasExplicitOp ? scoredDx.filter((c) => c.band !== prevBand) : scoredDx;
    targetBand =
      diffPreferred[0]?.band ??
      scoredDx[0]?.band ??
      selectBestOpenBandForRoam(propagation, prevBand).band;
  }

  const usedOnBand = getUsedFreqsOnBand(targetBand, op.id);
  const alloc = allocateCleanBandFrequencyHz(targetBand, nextIdx, usedOnBand);
  const prevFocused = activeState;
  if (prevFocused && prevFocused.operatorId !== op.id) {
    activeRoamingRoster.set(prevFocused.operatorId, {
      ...prevFocused,
      status: 'calling_cq',
      station: {
        ...prevFocused.station,
        id: buildRoamingStationId(prevFocused.operatorId, false),
        isTransmitting: false,
      },
    });
  }

  activeState = buildStateFromOperator(op, targetBand, alloc.frequencyHz, alloc.mode, propagation, {
    status: 'calling_cq',
    qsoStage: 'calling_cq',
    activePartnerCallsign: null,
    nowMs,
    stationId: ROAMING_AI_STATION_ID,
  });
  activeOperatorIdx = ROAMING_AI_OPERATORS.findIndex((o) => o.id === op.id);
  syncFocusedIntoRoster();
  if (hasExplicitOp) {
    sessionsByPartner.clear();
  }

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
  preferredOperatorId?: string;
  userCallsign?: string;
  userQth?: QthLocation;
  userAntennaId?: AntennaId;
  userRotorHeadingDeg?: number;
  userPowerW?: number;
  userSwr?: number;
  atuMatchFactor?: number;
  propagation: PropagationConditions;
}): {
  state: RoamingAiState;
  spot: DxClusterSpot;
  reachable: boolean;
  noCopyReason?: string;
  recommendedBearingDeg?: number;
  openBandsHint?: BandId[];
} {
  const { band, frequencyHz, preferredOperatorId, userCallsign, userQth, userAntennaId, userRotorHeadingDeg, userPowerW, userSwr, atuMatchFactor = 0, propagation } =
    params;
  const bandSpec = getBandSpec(band);
  const clampedFreq = Math.max(bandSpec.minHz, Math.min(bandSpec.maxHz, Math.round(frequencyHz)));
  const resolvedMode: RadioMode =
    params.mode === 'CW' || params.mode === 'USB' || params.mode === 'LSB' || params.mode === 'FT8' || params.mode === 'RTTY'
      ? params.mode
      : band === '40m' || band === '80m' || band === '160m'
      ? 'LSB'
      : 'USB';

  const explicitOpIdx = resolveOperatorIndex(preferredOperatorId);
  const alreadyHere =
    Boolean(activeState) &&
    activeState!.station.band === band &&
    Math.abs(activeState!.station.frequencyHz - clampedFreq) <= 3000;

  let chosenIdx = explicitOpIdx ?? (activeOperatorIdx % ROAMING_AI_OPERATORS.length);

  // Enforce antenna direction & live propagation whenever user QTH is provided
  // (using the user's exact antenna & rotor heading when supplied, or omni vertical propagation check when omitted)
  if (userQth) {
    const effectiveAntennaId: AntennaId = userAntennaId ?? 'vertical';
    const heading = typeof userRotorHeadingDeg === 'number' && Number.isFinite(userRotorHeadingDeg)
      ? userRotorHeadingDeg
      : 0;
    const scan = findReachableRoamingOperators({
      band,
      frequencyHz: clampedFreq,
      mode: resolvedMode,
      userQth,
      userAntennaId: effectiveAntennaId,
      userRotorHeadingDeg: heading,
      userPowerW: userPowerW ?? 100,
      userSwr,
      atuMatchFactor,
      propagation,
    });

    if (explicitOpIdx !== null) {
      const targetOp = ROAMING_AI_OPERATORS[explicitOpIdx];
      const matched = scan.reachable.find((c) => c.index === explicitOpIdx);
      if (matched) {
        chosenIdx = explicitOpIdx;
        activeOperatorIdx = chosenIdx;
      } else {
        const bearingToTarget = calculateBearingDeg(userQth, targetOp.qth);
        const onBeamEntry = scan.openOnBandAnyHeading.find((t) => t.op.id === targetOp.id);
        const current = getCurrentRoamingAiState(propagation);
        return {
          state: current,
          spot: buildRoamingAiClusterSpot(current),
          reachable: false,
          noCopyReason: onBeamEntry
            ? `${targetOp.callsign} (${targetOp.operatorName}) is open on ${band} at bearing ${Math.round(
                bearingToTarget
              )}° — rotate your antenna beam toward ${Math.round(bearingToTarget)}°.`
            : `${targetOp.callsign} (${targetOp.operatorName}) has no open propagation path on ${band} from ${userQth.grid} right now.`,
          recommendedBearingDeg: onBeamEntry ? Math.round(bearingToTarget) : undefined,
          openBandsHint: scan.openBandsHint,
        };
      }
    } else if (scan.reachable.length === 0) {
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
    } else {
      // Prefer an aligned reachable operator; if already on this channel and another operator is also in the beam, rotate
      const alternate = alreadyHere
        ? scan.reachable.find((c) => c.index !== activeOperatorIdx)
        : undefined;
      chosenIdx = (alternate ?? scan.reachable[0]).index;
      activeOperatorIdx = chosenIdx;
    }
  } else if (explicitOpIdx !== null) {
    activeOperatorIdx = explicitOpIdx;
    chosenIdx = explicitOpIdx;
  } else if (alreadyHere) {
    activeOperatorIdx = (activeOperatorIdx + 1) % ROAMING_AI_OPERATORS.length;
    chosenIdx = activeOperatorIdx;
  }

  const op = ROAMING_AI_OPERATORS[chosenIdx];
  const partner = userCallsign ? userCallsign.toUpperCase().replace(/[^A-Z0-9/]/g, '').slice(0, 12) : null;

  if (partner) {
    sessionsByPartner.delete(partner);
  }

  const prevFocused = activeState;
  if (prevFocused && prevFocused.operatorId !== op.id) {
    activeRoamingRoster.set(prevFocused.operatorId, {
      ...prevFocused,
      status: 'calling_cq',
      station: {
        ...prevFocused.station,
        id: buildRoamingStationId(prevFocused.operatorId, false),
        isTransmitting: false,
      },
    });
  }

  activeState = buildStateFromOperator(op, band, clampedFreq, resolvedMode, propagation, {
    status: partner ? 'in_qso' : 'calling_cq',
    qsoStage: 'calling_cq',
    activePartnerCallsign: partner,
    nowMs: Date.now(),
    stationId: ROAMING_AI_STATION_ID,
  });
  syncFocusedIntoRoster();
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
    station: {
      ...current.station,
      isTransmitting: false,
    },
  };
  syncFocusedIntoRoster();
  return activeState;
}

export async function generateRoamingAiCqAudio(
  propagation: PropagationConditions,
  preferredOperatorId?: string
): Promise<{
  text: string;
  cwText: string;
  audioBase64: string;
  audioMimeType: string;
  audioSource: 'neural' | 'gemini' | 'backup' | 'fallback';
  state: RoamingAiState;
}> {
  let state = getCurrentRoamingAiState(propagation);
  const reqIdx = resolveOperatorIndex(preferredOperatorId);
  if (reqIdx !== null && state.operatorId !== ROAMING_AI_OPERATORS[reqIdx].id) {
    const reqOp = ROAMING_AI_OPERATORS[reqIdx];
    const focusedExisting = activeRoamingRoster.has(reqOp.id)
      ? focusRoamingAiOperator(reqOp.id, propagation)
      : null;
    state = focusedExisting ?? roamToNextBand(propagation, { force: true, preferredOperatorId }).state;
  }
  const op = ROAMING_AI_OPERATORS.find((o) => o.id === state.operatorId) ?? getActiveRoamingOperator();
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
  if (speech.audioSource !== 'fallback' && speech.audioBase64.length > 0) {
    cqAudioCache.set(cacheKey, entry);
    if (cqAudioCache.size > 16) {
      const firstKey = cqAudioCache.keys().next().value;
      if (firstKey) cqAudioCache.delete(firstKey);
    }
  }
  return { ...entry, state };
}

export async function transcribeUserPttAudio(
  audioBase64: string,
  mimeType = 'audio/wav'
): Promise<string> {
  if (!audioBase64) return '';

  // Primary fast audio transcription via gemini-3.5-flash-lite (high quota, ~750ms latency),
  // with fallback to dedicated gemini-3.5-transcribe when available.
  const ai = getGenAiClient();
  const audioAi = getAudioGenAiClient();
  const candidates: Array<{
    client: GoogleGenAI | null;
    model: string;
    thinkingLevel?: 'minimal';
    isBlocked: () => boolean;
    block: (ms: number) => void;
    timeoutMs: number;
  }> = [
    {
      client: ai,
      model: GEMINI_TEXT_PRIMARY_MODEL,
      thinkingLevel: 'minimal',
      isBlocked: () => Date.now() < geminiTextLiteBlockedUntilMs,
      block: (ms) => {
        geminiTextLiteBlockedUntilMs = Date.now() + ms;
      },
      timeoutMs: 1800,
    },
    {
      client: audioAi,
      model: GEMINI_TRANSCRIBE_MODEL,
      isBlocked: () => Date.now() < geminiTranscribeBlockedUntilMs,
      block: (ms) => {
        geminiTranscribeBlockedUntilMs = Date.now() + ms;
      },
      timeoutMs: 1500,
    },
  ];

  for (const candidate of candidates) {
    if (!candidate.client || candidate.isBlocked()) continue;
    try {
      const transcribePromise = candidate.client.interactions.create({
        model: candidate.model,
        input: [
          {
            type: 'audio',
            data: audioBase64,
            mime_type: mimeType,
          },
          {
            type: 'text',
            text: 'Transcribe this short amateur radio HF voice transmission verbatim. Preserve callsigns, signal reports like 59, grid squares, names, and Q-codes like QTH, QSL, 73. Output only the spoken words.',
          },
        ],
        ...(candidate.thinkingLevel
          ? { generation_config: { thinking_level: candidate.thinkingLevel } }
          : {}),
        store: false,
      });

      transcribePromise.catch((err) => {
        if (isQuotaError(err)) {
          candidate.block(GEMINI_QUOTA_COOLDOWN_MS);
        }
      });

      const interaction = await Promise.race([
        transcribePromise,
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(`Gemini transcription timeout (${candidate.model})`)), candidate.timeoutMs)
        ),
      ]);

      const textOut = typeof interaction.output_text === 'string' ? interaction.output_text : '';
      if (textOut.trim()) {
        return textOut.trim().slice(0, 400);
      }
    } catch (err) {
      if (isQuotaError(err)) {
        candidate.block(GEMINI_QUOTA_COOLDOWN_MS);
      } else {
        candidate.block(GEMINI_TIMEOUT_COOLDOWN_MS);
      }
    }
  }
  return '';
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
  atuMatchFactor?: number;
  userAntennaName?: string;
  snrDb?: number;
  propagation: PropagationConditions;
  resetSession?: boolean;
  autoSummonToFreq?: boolean;
}

export function detectSignOffIntent(text: string, currentStage?: RoamingAiQsoStage): boolean {
  const raw = text.trim();
  if (!raw) return false;

  // Explicit opt-out: user says they are NOT ending the QSO yet
  if (
    /\b(not ready to (end|go|wrap|sign off|say 73)|don'?t want to (end|go|sign off|wrap)|no rush to (say 73|sign off|go)|let'?s keep (chatting|talking))\b/i.test(
      raw
    )
  ) {
    return false;
  }

  // Strip benign uses of "clear" and "good dx" so "loud and clear", "clear skies",
  // or "worked any good DX lately?" never falsely trigger sign-off.
  const sanitized = raw
    .replace(/\b(loud and clear|crystal clear|five by nine and clear|59 and clear|clear (audio|copy|signal|sky|skies|weather|blue|night|day|evening|morning|freq|frequency|channel)|is (this|the) frequency clear)\b/gi, ' ')
    .replace(/\b(worked|heard|work|hear|chasing|looking for|catching|any|some)\s+good\s+dx\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // 1. Direct amateur radio sign-off codes & shorthands
  if (
    /\b(73|73s|73's|seventy[- ]?threes?|88|qrt|cuagn|cul)\b/i.test(sanitized) ||
    /(?:\b|\s)(?:sk|cl|e\s*e)\s*[.!?]*$/i.test(sanitized) ||
    /\b(gn|good\s*night)\s+(om|yl|friend|my friend|from)\b/i.test(sanitized)
  ) {
    return true;
  }

  // 2. Contextual "clear" (signing off the frequency, NOT "loud and clear")
  if (
    /\b(going|am|i'?m|we'?re|is|and|then|now|final)\s+clear\b/i.test(sanitized) ||
    /\bclear\s+(on (the|your) (final|frequency)|for now|out|and out)\b/i.test(sanitized) ||
    /\b[A-Z0-9]{1,3}\d[A-Z0-9/]{1,6}\s+clear\b/i.test(sanitized) ||
    /(?:,\s*|\.\s*|^)clear\s*[.!?]*$/i.test(sanitized)
  ) {
    return true;
  }

  // 3. Natural conversational goodbyes & farewells
  if (
    /\b(good\s*bye|bye\s+for\s+now|bye\s+bye|good\s*night|see\s+you(\s+(later|soon|next time|down the log|on the bands|again))?|see\s+ya|catch\s+you\s+(later|soon|next time|down the log|on the (air|bands)|again)|talk\s+to\s+you\s+(later|soon|again)|speak\s+to\s+you\s+(later|soon|again)|until\s+next\s+time|till\s+next\s+time|take\s+care|all\s+the\s+best|best\s+regards|best\s+wishes|so\s+long|farewell|ciao|adios|au\s+revoir|auf\s+wiedersehen)\b/i.test(
      sanitized
    ) ||
    /\bbye\b(?![- ]?band)/i.test(sanitized) ||
    /\bhave\s+a\s+(good|great|wonderful|nice|lovely|safe|pleasant)\s+(one|day|evening|night|afternoon|morning|weekend|rest\s+of)\b/i.test(
      sanitized
    ) ||
    /\b(wishing\s+you|wish\s+you|and)\s+good\s+dx\b/i.test(sanitized) ||
    /(?:,\s*|\.\s*|^)good\s+dx\s*[.!?]*$/i.test(sanitized)
  ) {
    return true;
  }

  // 4. Natural ways users indicate they need to leave / wrap up / end the QSO
  if (
    /\b(got|gotta|have|need|must)\s+(to\s+)?(go|run|head(\s+(off|out|home|to\s+bed))?|leave|step\s+away|get\s+off(\s+the\s+(air|radio))?|sign\s+off|wrap(\s+(it|this))?\s+up|end\s+(the|this|our)\s+(qso|contact|chat)|shut\s+down|power\s+down|qsy)\b/i.test(
      sanitized
    ) ||
    /\b(i'?m|i\s+am|going\s+to|gonna|time\s+(to|for\s+me\s+to)|about\s+to|better)\s+(go|run|head\s+(off|out|to\s+bed)|turn\s+in|call\s+it\s+a\s+(night|day)|wrap(\s+(it|this))?\s+up|end\s+(the|this|our)\s+(qso|contact|chat)|finish\s+up|sign\s+off|shut\s+down|power\s+down|turn\s+off\s+the\s+(rig|radio)|pull\s+the\s+(big\s+)?switch|pull\s+the\s+plug|leave\s+the\s+frequency|qsy)\b/i.test(
      sanitized
    ) ||
    /\b(let'?s|we\s+should|ready\s+to|want\s+to|going\s+to)\s+(wrap(\s+(it|this))?\s+up|end\s+(the|this|our)\s+(qso|contact|chat)|finish\s+up|close\s+(the|this)\s+qso|sign\s+off|say\s+73)\b/i.test(
      sanitized
    ) ||
    /\b(i'?ll|i\s+will|let\s+me)\s+(let\s+you\s+go|free\s+up\s+the\s+frequency|put\s+you\s+in\s+the\s+log|log\s+you\s+now|get\s+out\s+of\s+your\s+hair|leave\s+you\s+to\s+it|say\s+(goodbye|73))\b/i.test(
      sanitized
    ) ||
    /\b(won'?t|don'?t\s+want\s+to)\s+(keep|hold)\s+you\b/i.test(sanitized) ||
    /\b(pull\s+the\s+(big\s+)?switch|pulling\s+the\s+plug|signing\s+off|off\s+to\s+bed|going\s+to\s+bed|hitting\s+the\s+sack|calling\s+it\s+a\s+(night|day)|shutting\s+down\s+the\s+(rig|radio|station)|logging\s+you\s+now|putting\s+you\s+in\s+the\s+log|you'?re\s+in\s+the\s+log)\b/i.test(
      sanitized
    ) ||
    /\b(that'?s\s+(all|it)|nothing\s+(else|further))\s*(from\s+me|for\s+now|on\s+my\s+end|here|today|tonight)?\s*[.!,]*$/i.test(
      sanitized
    ) ||
    /\b(thanks|thank\s+you|tnx|tu)\s+(so\s+much\s+|very\s+much\s+)?(for|fer)\s+(the\s+|a\s+)?((really\s+|very\s+)?(great|nice|wonderful|lovely|awesome|fb|fine|good)\s+)?(qso|contact|chat|ragchew|conversation|time)\b/i.test(
      sanitized
    ) ||
    /\b(really\s+)?(enjoyed|loved)\s+(the\s+|our\s+)?(qso|contact|chat|ragchew|talking|chatting)\b/i.test(
      sanitized
    ) ||
    /\b(it\s+was\s+|been\s+a\s+)?(great|nice|lovely|wonderful|pleasure|good)\s+(talking|chatting|speaking|working|meeting)\s+(to|with)?\s*you\b/i.test(
      sanitized
    ) ||
    /\b(dinner|lunch|breakfast|supper|tea|coffee|wife|husband|xyl|family|kids)\s+(is\s+ready|is\s+calling|calling\s+me|waiting)\b/i.test(
      sanitized
    ) ||
    /\b(storm|thunderstorm|lightning)\s+(is\s+)?(coming|rolling\s+in|approaching|nearby)\b/i.test(
      sanitized
    )
  ) {
    return true;
  }

  // 5. Contextual confirmation when AI already invited wrap-up ('sign_off' stage)
  if (
    currentStage === 'sign_off' &&
    /^(no|nope|nah|no\s+thanks|all\s+set|i'?m\s+(good|all\s+set|ready)|we'?re\s+good|all\s+good|nothing\s+else|that'?s\s+all|ready)\b/i.test(
      sanitized
    )
  ) {
    return true;
  }

  return false;
}

function extractSignOffReasonRemark(text: string): string {
  if (/\b(dinner|supper|lunch|breakfast|eat|meal|cooking|food)\b/i.test(text)) {
    return 'Enjoy your meal!';
  }
  if (/\b(tea|coffee|cuppa)\b/i.test(text)) {
    return 'Enjoy that warm cup!';
  }
  if (/\b(bed|sleep|good\s*night|goodnight|turn\s+in|turning\s+in|calling\s+it\s+a\s+night|hitting\s+the\s+sack|late)\b/i.test(text)) {
    return 'Get a great night of rest!';
  }
  if (/\b(storm|thunderstorm|lightning)\b/i.test(text)) {
    return 'Stay safe and definitely disconnect those antennas while the storm rolls through!';
  }
  if (/\b(wife|husband|xyl|family|kids)\b/i.test(text)) {
    return 'Give my warm regards to the family!';
  }
  if (/\b(work|meeting|office|shift|errand)\b/i.test(text)) {
    return 'Hope the rest of your workday goes smoothly!';
  }
  if (/\b(qsy|other\s+stations|work\s+more|chasing|bands)\b/i.test(text)) {
    return 'Good luck working more stations across the bands!';
  }
  return 'Wishing you a great rest of your day!';
}

function formatOperatorLocalTime(op: RoamingAiOperatorProfile, utcHour?: number): {
  timeLabel: string;
  partOfDay: 'morning' | 'afternoon' | 'evening' | 'late night';
} {
  const now = new Date();
  const baseUtcHours =
    typeof utcHour === 'number' && Number.isFinite(utcHour)
      ? utcHour
      : now.getUTCHours() + now.getUTCMinutes() / 60;
  let local = (baseUtcHours + op.timezoneOffsetHours) % 24;
  if (local < 0) local += 24;
  const hh = Math.floor(local);
  const mm = Math.floor((local - hh) * 60);
  const period = hh >= 12 ? 'PM' : 'AM';
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  const timeLabel = `${h12}:${String(mm).padStart(2, '0')} ${period} local`;
  const partOfDay =
    hh >= 5 && hh < 12
      ? 'morning'
      : hh >= 12 && hh < 17
      ? 'afternoon'
      : hh >= 17 && hh < 22
      ? 'evening'
      : 'late night';
  return { timeLabel, partOfDay };
}

interface ExtractedUserDetails {
  name?: string;
  rst?: string;
  location?: string;
  rig?: string;
  antenna?: string;
  power?: string;
  weatherSnippet?: string;
  modesSnippet?: string;
  mentionsAntenna: boolean;
  mentionsAntennaEng: boolean;
  mentionsPower: boolean;
  mentionsWeather: boolean;
  mentionsPortable: boolean;
  mentionsProp: boolean;
  mentionsRig: boolean;
  mentionsQsl: boolean;
  mentionsTime: boolean;
  mentionsProjects: boolean;
  mentionsContestOrDx: boolean;
  mentionsSignalCheck: boolean;
  mentionsModes: boolean;
  mentionsDspOrNoise: boolean;
  mentionsClubOrHistory: boolean;
  mentionsPersonal: boolean;
  asksWeather: boolean;
  asksTime: boolean;
  asksRigOrAntenna: boolean;
  asksAntennaEng: boolean;
  asksQsl: boolean;
  asksDxOrProp: boolean;
  asksProjects: boolean;
  asksSignalCheck: boolean;
  asksNameOrQth: boolean;
  asksModes: boolean;
  asksDspOrNoise: boolean;
  asksClubOrHistory: boolean;
  asksPersonal: boolean;
  isQuestion: boolean;
}

function extractUserDetails(text: string): ExtractedUserDetails {
  const nameMatch = text.match(
    /\b(?:(?:my\s+)?(?:name|handle|op)(?:\s+here)?\s+is|i'm|i am|this is|call me)\s+([A-Z][a-z]{2,15})\b/i
  );
  const rawName = nameMatch?.[1];
  const ignoredWords = new Set([
    'calling',
    'running',
    'using',
    'testing',
    'listening',
    'portable',
    'mobile',
    'here',
    'from',
    'working',
    'sending',
    'copying',
    'trying',
    'getting',
    'hearing',
  ]);
  const name = rawName && !ignoredWords.has(rawName.toLowerCase()) ? rawName : undefined;

  const rstMatch = text.match(/\b([3-5][1-9]9?|five\s+(?:nine|eight|seven|six|five))\b/i);
  const rst = rstMatch?.[1];

  const locMatch = text.match(
    /\b(?:in|from|qth(?:\s+here)?\s+is)\s+([A-Za-z][A-Za-z\s]{2,24}?)(?:[.,!?]|$| and | with | running | grid | using )/i
  );
  const location = locMatch?.[1]?.trim();

  const rigMatch = text.match(
    /\b((?:icom|yaesu|kenwood|elecraft|flex(?:radio)?|xiegu|ten-?tec|collins|drake|heathkit|anan|sun\s*sdr|lab599)\s*[a-z0-9-]{2,14})\b/i
  );
  const rig = rigMatch?.[1]?.trim();

  const antennaMatch = text.match(
    /\b((?:\d+\s*-?\s*el(?:ement)?\s+)?(?:yagi|hexbeam|quad|dipole|vertical|efhw|end[- ]?fed|mag(?:netic)?\s*loop|moxon|beam|optibeam|steppir|cobweb|inverted\s*v|doublet|spiderbeam|wire\s+antenna))\b/i
  );
  const antenna = antennaMatch?.[1]?.trim();

  const powerMatch = text.match(/\b(\d{1,4}\s*w(?:atts?)?|qrp)\b/i);
  const power = powerMatch?.[1]?.trim();

  const weatherMatch = text.match(
    /\b(sunny|rainy|raining|cloudy|overcast|windy|snowing|snowy|stormy|chilly|cold|warm|hot|humid|foggy|crisp|mild)\b/i
  );
  const weatherSnippet = weatherMatch?.[1]?.toLowerCase();

  const modesMatches = text.match(/\b(cw|morse|ft8|ft4|js8(?:call)?|rtty|psk31|sstv|ssb|am|fm|qrp|digital)\b/gi);
  const modesSnippet = modesMatches
    ? Array.from(new Set(modesMatches.map((m) => m.toUpperCase()))).slice(0, 3).join('/')
    : undefined;

  const isQuestion = /\?|\b(what|how|where|when|which|why|do you|are you|have you|did you|tell me|can you|ever)\b/i.test(text);
  const mentionsWeather = /\b(weather|wx|rain|raining|sunny|sun|cold|warm|hot|wind|windy|storm|snow|temperature|degrees|celsius|fahrenheit|clouds|fog|humid)\b/i.test(text);
  const mentionsTime = /\b(local time|what time|time is it|morning|afternoon|evening|night|late there)\b/i.test(text);
  const mentionsAntenna = /\b(yagi|dipole|vertical|beam|quad|hexbeam|loop|efhw|wire|antenna|mast|tower|rotor|height|swr|tuner|atu|doublet|moxon)\b/i.test(text);
  const mentionsAntennaEng = /\b(swr|vswr|tuner|atu|coax|lmr-?400|rg-?213|hardline|heliax|feedline|balun|unun|choke|radials|counterpoise|mast|tower|height|takeoff|azimuth|rotor|gain|front[- ]?to[- ]?back)\b/i.test(text);
  const mentionsRig = /\b(icom|yaesu|kenwood|elecraft|flex|sdr|rig|radio|transceiver|mic|microphone|headset|key|paddle|amp|amplifier|7300|7610|ftdx|k4|ts-)\b/i.test(text);
  const mentionsPower = /\b(\d+\s*w(?:atts?)?|qrp|amp|amplifier|linear|power|barefoot|battery|solar|lifepo4)\b/i.test(text);
  const mentionsPortable = /\b(pota|sota|iota|portable|park|summit|battery|lifepo4|field\s*day|camping|mobile|hike)\b/i.test(text);
  const mentionsProp = /\b(prop|propagation|solar|sfi|flux|band|conditions|skip|greyline|long[- ]?path|short[- ]?path|nvis|muf|k-?index|a-?index|aurora|opening|sunspot|cycle)\b/i.test(text);
  const mentionsQsl = /\b(qsl|lotw|eqsl|qrz|club\s*log|card|bureau|logbook|confirm|upload)\b/i.test(text);
  const mentionsProjects = /\b(project|building|homebrew|kit|restor|solder|bench|working on|plans|experiment)\b/i.test(text);
  const mentionsContestOrDx = /\b(dx|dxcc|dxpedition|contest|pileup|worked|countries|continents|zones|cqww|wpx|award|rare)\b/i.test(text);
  const mentionsSignalCheck = /\b(how do you copy|audio check|signal check|how am i|how is my|readability|modulation|audio sounding|audio report|punchy|eq|compression)\b/i.test(text);
  const mentionsModes = /\b(cw|morse|ft8|ft4|js8|rtty|psk|sstv|digital|voice|phone|ssb|qrp|wpm|paddle|straight\s*key)\b/i.test(text);
  const mentionsDspOrNoise = /\b(dsp|filter|bandwidth|narrow|roofing|nr|nb|noise\s*(?:floor|blanker|reduction)|notch|qrm|qrn|qsb|static|fading|interference|vdsl|s-?units|agc)\b/i.test(text);
  const mentionsClubOrHistory = /\b(club|licensed|license|ticket|exam|years|elmer|mentor|first\s*rig|got\s*started|how\s*long|new\s*ham|beginner)\b/i.test(text);
  const mentionsPersonal = /\b(coffee|tea|cuppa|mate|espresso|weekend|hobby|hobbies|family|travel|holiday|vacation|retired|work|music|hiking|cycling|sailing|fishing|photography|garden|dog|cat)\b/i.test(text);

  return {
    name,
    rst,
    location,
    rig,
    antenna,
    power,
    weatherSnippet,
    modesSnippet,
    mentionsAntenna,
    mentionsAntennaEng,
    mentionsPower,
    mentionsWeather,
    mentionsPortable,
    mentionsProp,
    mentionsRig,
    mentionsQsl,
    mentionsTime,
    mentionsProjects,
    mentionsContestOrDx,
    mentionsSignalCheck,
    mentionsModes,
    mentionsDspOrNoise,
    mentionsClubOrHistory,
    mentionsPersonal,
    asksWeather: isQuestion && mentionsWeather,
    asksTime: isQuestion && mentionsTime,
    asksRigOrAntenna: isQuestion && (mentionsRig || mentionsAntenna || /\bshack|gear|setup|running|equipment\b/i.test(text)),
    asksAntennaEng: isQuestion && mentionsAntennaEng,
    asksQsl: mentionsQsl,
    asksDxOrProp: isQuestion && (mentionsProp || mentionsContestOrDx),
    asksProjects: isQuestion && (mentionsProjects || mentionsPortable),
    asksSignalCheck: mentionsSignalCheck,
    asksNameOrQth: isQuestion && /\b(name|handle|qth|located|where are you|grid|city|country)\b/i.test(text),
    asksModes: isQuestion && mentionsModes,
    asksDspOrNoise: isQuestion && mentionsDspOrNoise,
    asksClubOrHistory: isQuestion && mentionsClubOrHistory,
    asksPersonal: isQuestion && mentionsPersonal,
    isQuestion,
  };
}

function describeSignalQuality(rst: string, snrDb: number): string {
  if (snrDb >= 26 || rst.startsWith('59')) {
    return 'armchair copy with crisp, punchy modulation and zero trouble over the band noise';
  }
  if (snrDb >= 15 || rst.startsWith('57') || rst.startsWith('58')) {
    return 'solid copy with clean audio and just a gentle hint of ionospheric QSB';
  }
  if (snrDb >= 5 || rst.startsWith('55') || rst.startsWith('56')) {
    return 'good readable copy right above the noise floor with a bit of fading';
  }
  return 'weak in the QSB right now, digging you out of the static but still copying you fine';
}

function buildContextualQsoReply(params: {
  op: RoamingAiOperatorProfile;
  userCallsign: string;
  userQth: QthLocation;
  userMessage: string;
  band: BandId;
  mode: RadioMode;
  rstGivenToUser: string;
  effectiveSnrDb: number;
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
    effectiveSnrDb,
    distanceKm,
    bearingDeg,
    userPowerW,
    userAntennaName,
    propagation,
    session,
  } = params;

  const deep = getOperatorDeepProfile(op);
  const details = extractUserDetails(userMessage);
  if (details.name) session.partnerName = details.name;
  if (details.rst) session.partnerRst = details.rst;
  if (details.location) session.partnerLocation = details.location;
  if (details.rig) session.partnerRig = details.rig;
  if (details.antenna) session.partnerAntenna = details.antenna;
  if (details.power) session.partnerPower = details.power;
  if (details.weatherSnippet) session.partnerWeather = details.weatherSnippet;
  if (details.modesSnippet) session.partnerModes = details.modesSnippet;

  const userTurns = session.history.filter((m) => m.role === 'user').length;
  const wantsSignOff = detectSignOffIntent(userMessage, session.stage);
  const bandVoice = band.replace('m', ' meters');
  const greetName = session.partnerName ? ` ${session.partnerName}` : '';
  const { timeLabel, partOfDay } = formatOperatorLocalTime(op, propagation.utcHour);
  const sigQuality = describeSignalQuality(rstGivenToUser, effectiveSnrDb);

  if (wantsSignOff) {
    const qslShort = op.qslPolicy.split(',')[0].trim();
    const reasonRemark = extractSignOffReasonRemark(userMessage);
    const memoryCallback = session.partnerRig || session.partnerAntenna
      ? ` Always a pleasure hearing that ${[session.partnerRig, session.partnerAntenna].filter(Boolean).join(' and ')} on the air!`
      : '';
    return {
      replyText: `${userCallsign}, this is ${op.callsign}. Thanks so much for the wonderful ${bandVoice} ragchew${greetName}, you're logged at ${rstGivenToUser} and I'll confirm via ${qslShort}.${memoryCallback} ${reasonRemark} Best 73 and good DX, ${userCallsign}, this is ${op.callsign}, clear.`,
      cwReplyText: `${userCallsign} DE ${op.callsign} R TU FER FB QSO IN LOG ${op.qslPolicy.includes('LoTW') ? 'LOTW' : 'QSL'} 73 GL SK`,
      qsoStage: 'complete',
      readyToLog: true,
      operatorNotes: `Completed QSO with ${op.operatorName} (${op.locationLabel}, ${op.qth.grid}) · ${op.rig} · ${op.qslPolicy}`,
    };
  }

  // Turn 1: Warm, thorough Opening Exchange (Signal Report, Phonetics, Name, QTH/Grid, Rig, + direct answers to any Turn-1 questions)
  if (userTurns <= 1) {
    session.topicsCovered.add('intro');
    const extras: string[] = [];
    if (details.asksWeather) {
      session.topicsCovered.add('weather');
      extras.push(`Weather here is ${op.localWeather}.`);
    }
    if (details.asksTime) {
      session.topicsCovered.add('time');
      extras.push(`It's ${timeLabel} here.`);
    }
    if (details.asksRigOrAntenna) {
      session.topicsCovered.add('shack');
      extras.push(`I'm running ${op.rigSpoken} into the ${op.antennaLabel}.`);
    }
    if (details.asksQsl) {
      session.topicsCovered.add('qsl');
      extras.push(`I confirm 100 percent via ${op.qslPolicy.split(',')[0].trim()}.`);
    }
    if (details.asksDxOrProp) {
      session.topicsCovered.add('prop');
      extras.push(`${bandVoice} is open nicely at SFI ${Math.round(propagation.sfi)} and K-index ${propagation.kIndex}.`);
    }
    if (details.asksModes) {
      session.topicsCovered.add('modes');
      extras.push(`Besides voice I also enjoy ${deep.favoriteModes}.`);
    }
    if (details.asksProjects) {
      session.topicsCovered.add('project0');
      extras.push(`Lately I've been ${op.currentProjects[0]}.`);
    }

    const followUp = session.partnerName
      ? `How do you copy me in ${session.partnerLocation ?? userQth.grid}, ${session.partnerName}, and what rig and antenna are you running today?`
      : `How do you copy me over in ${userQth.grid}, and what's your name and station setup?`;

    return {
      replyText: `${userCallsign}, this is ${op.callsign}, ${callsignToItuPhonetics(op.callsign)}. Good ${partOfDay}${greetName}! Thanks for the call — you're ${rstGivenToUser} here in ${op.locationLabel}, grid ${op.qth.grid}, ${sigQuality}. Name is ${op.operatorName} running ${op.rigSpoken}. ${extras.join(' ')} ${followUp} Back to you ${userCallsign}, this is ${op.callsign}, over.`.replace(
        /\s+/g,
        ' '
      ),
      cwReplyText: `${userCallsign} DE ${op.callsign} G${partOfDay === 'morning' ? 'M' : partOfDay === 'afternoon' ? 'A' : 'E'} TNX CALL UR RST ${rstGivenToUser} NAME ${op.operatorName.toUpperCase()} QTH ${op.qth.grid} HW CPI BK`,
      qsoStage: 'signal_report',
      readyToLog: false,
      operatorNotes: `Signal report ${rstGivenToUser} with ${op.operatorName} in ${op.locationLabel} (${op.qth.grid}) · ${op.rig}`,
    };
  }

  // Multi-turn comprehensive ragchew engine: rich, multi-topic, memory-aware HF SSB replies
  const sentences: string[] = [];

  // 1. Acknowledge EVERYTHING new the user just shared
  const ackParts: string[] = [];
  if (details.rst) ackParts.push(`thanks for the ${details.rst} report`);
  if (details.location && !session.topicsCovered.has('ack_loc')) {
    session.topicsCovered.add('ack_loc');
    ackParts.push(`really nice working into ${details.location} over the ${Math.round(distanceKm).toLocaleString()} kilometer path`);
  } else if (details.name && !session.topicsCovered.has('ack_name')) {
    session.topicsCovered.add('ack_name');
    ackParts.push(`great to meet you ${details.name}`);
  }
  if (details.rig || details.antenna || details.power) {
    const userGear = [details.rig, details.power, details.antenna].filter(Boolean).join(' with ');
    ackParts.push(`that ${userGear} is putting a really clean signal into ${op.locationLabel}`);
  }
  if (details.weatherSnippet && !session.topicsCovered.has('ack_wx')) {
    session.topicsCovered.add('ack_wx');
    ackParts.push(`sounds like ${details.weatherSnippet} weather over your way`);
  }
  if (details.modesSnippet && !session.topicsCovered.has('ack_modes')) {
    session.topicsCovered.add('ack_modes');
    ackParts.push(`good to hear another operator who works ${details.modesSnippet}`);
  }

  const openerPrefix =
    userTurns % 3 === 0 ? 'QSL' : userTurns % 2 === 0 ? 'Roger' : 'Solid copy';
  if (ackParts.length > 0) {
    sentences.push(`${openerPrefix}${greetName}, ${ackParts.join(', ')}!`);
  } else {
    sentences.push(
      `${openerPrefix}${greetName}, holding you steady at ${rstGivenToUser} (${Math.round(effectiveSnrDb)} dB SNR) on bearing ${Math.round(bearingDeg)} degrees here in ${op.locationLabel}.`
    );
  }

  // 2. Directly and thoroughly answer EVERY specific topic or question the user brought up
  let answeredCount = 0;

  if (details.asksWeather || (details.mentionsWeather && !session.topicsCovered.has('weather'))) {
    session.topicsCovered.add('weather');
    sentences.push(
      `Here in ${op.locationLabel} it's ${timeLabel} with ${op.localWeather}, which makes for a comfortable ${partOfDay} in the shack.`
    );
    answeredCount += 1;
  } else if (details.asksTime || (details.mentionsTime && !session.topicsCovered.has('time'))) {
    session.topicsCovered.add('time');
    sentences.push(
      `It's ${timeLabel} right now in ${op.locationLabel}, so it's a nice ${partOfDay} session on ${bandVoice}.`
    );
    answeredCount += 1;
  }

  if (details.asksQsl || (details.mentionsQsl && !session.topicsCovered.has('qsl'))) {
    session.topicsCovered.add('qsl');
    sentences.push(
      `For QSLs I upload everything via ${op.qslPolicy}, so you'll get a fast confirmation in the logbook.`
    );
    answeredCount += 1;
  }

  if (details.asksAntennaEng || (details.mentionsAntennaEng && !session.topicsCovered.has('antenna_eng'))) {
    session.topicsCovered.add('antenna_eng');
    sentences.push(
      `On the antenna side I'm using ${op.antennaLabel}, ${deep.antennaDetails}.`
    );
    answeredCount += 1;
  } else if (details.asksRigOrAntenna || ((details.mentionsRig || details.mentionsAntenna || details.mentionsPower) && !session.topicsCovered.has('shack'))) {
    session.topicsCovered.add('shack');
    sentences.push(
      `Here in the shack I'm running ${op.rigSpoken} with ${op.microphoneOrKey}, ${op.amplifierOrPower}, feeding the ${op.antennaLabel}.`
    );
    answeredCount += 1;
  }

  if (details.asksSignalCheck || (details.asksDspOrNoise && !session.topicsCovered.has('dsp'))) {
    session.topicsCovered.add('dsp');
    sentences.push(
      `On my receiver you're peaking ${rstGivenToUser} at ${Math.round(effectiveSnrDb)} dB SNR — ${sigQuality}, sitting right inside my 2.4 kilohertz SSB filter with natural, well-balanced voice punch and minimal splatter.`
    );
    answeredCount += 1;
  } else if (details.mentionsDspOrNoise && !session.topicsCovered.has('dsp')) {
    session.topicsCovered.add('dsp');
    sentences.push(
      `I keep a gentle 2.4 kilohertz roofing filter and light DSP noise reduction engaged here, and your audio cuts right through the band static at ${rstGivenToUser}.`
    );
    answeredCount += 1;
  }

  if (details.asksModes || (details.mentionsModes && !session.topicsCovered.has('modes'))) {
    session.topicsCovered.add('modes');
    sentences.push(
      `Mode-wise I really enjoy ${deep.favoriteModes} — switching modes is the best way to keep chasing DX even when voice propagation gets marginal.`
    );
    answeredCount += 1;
  }

  if (details.asksDxOrProp || ((details.mentionsProp || details.mentionsContestOrDx) && !session.topicsCovered.has('prop'))) {
    if (!session.topicsCovered.has('prop')) {
      session.topicsCovered.add('prop');
      const kNote =
        propagation.kIndex <= 2
          ? 'quiet geomagnetic conditions'
          : propagation.kIndex <= 4
          ? 'slightly unsettled geomagnetic weather'
          : 'elevated geomagnetic activity';
      sentences.push(
        `With solar flux at ${Math.round(propagation.sfi)} and K-index ${propagation.kIndex}, we have ${kNote} supporting this ${Math.round(distanceKm).toLocaleString()} kilometer path on ${bandVoice}.`
      );
      if (details.mentionsContestOrDx && !session.topicsCovered.has('dx_story')) {
        session.topicsCovered.add('dx_story');
        sentences.push(`One of my favorite memories on the bands was ${deep.dxHighlight}.`);
      }
    } else if (!session.topicsCovered.has('dx_story')) {
      session.topicsCovered.add('dx_story');
      sentences.push(
        `Speaking of DX, one of my all-time favorite contacts was ${deep.dxHighlight}.`
      );
    } else {
      sentences.push(
        `${bandVoice} is still holding nicely at SFI ${Math.round(propagation.sfi)} and K-index ${propagation.kIndex} across our ${Math.round(distanceKm).toLocaleString()} kilometer path.`
      );
    }
    answeredCount += 1;
  }

  if (details.asksProjects || details.mentionsPortable || (details.mentionsProjects && !session.topicsCovered.has('project0'))) {
    const nextProjectIdx = !session.topicsCovered.has('project0')
      ? 0
      : !session.topicsCovered.has('project1')
      ? 1
      : 2;
    session.topicsCovered.add(`project${nextProjectIdx}`);
    sentences.push(
      `On the project bench lately I've been ${op.currentProjects[nextProjectIdx]}.`
    );
    answeredCount += 1;
  }

  if (details.asksClubOrHistory || (details.mentionsClubOrHistory && !session.topicsCovered.has('club_history'))) {
    session.topicsCovered.add('club_history');
    sentences.push(
      `I ${deep.shackStory} — it's been such a rewarding hobby over the years.`
    );
    answeredCount += 1;
  }

  if (details.asksPersonal || (details.mentionsPersonal && !session.topicsCovered.has('local_life'))) {
    session.topicsCovered.add('local_life');
    sentences.push(
      `Around the shack I ${deep.localLife}.`
    );
    answeredCount += 1;
  }

  if (details.asksNameOrQth) {
    sentences.push(
      `Name here again is ${op.operatorName}, located in ${op.locationLabel}, Maidenhead grid ${op.qth.grid}.`
    );
    answeredCount += 1;
  }

  // 3. If no direct question matched, enrich the ragchew with an uncovered substantive topic (11+ unique turns)
  if (answeredCount === 0) {
    if (!session.topicsCovered.has('shack')) {
      session.topicsCovered.add('shack');
      sentences.push(
        `Your ${userPowerW} watts into the ${session.partnerAntenna ?? userAntennaName} sounds super clean on ${bandVoice}. Here I'm running ${op.rigSpoken} with ${op.microphoneOrKey} into the ${op.antennaLabel}.`
      );
    } else if (!session.topicsCovered.has('antenna_eng')) {
      session.topicsCovered.add('antenna_eng');
      sentences.push(
        `The antenna setup has made all the difference for me — ${deep.antennaDetails}.`
      );
    } else if (!session.topicsCovered.has('project0')) {
      session.topicsCovered.add('project0');
      sentences.push(
        `Lately on the bench I've been ${op.currentProjects[0]}, and it's been a fun challenge.`
      );
    } else if (!session.topicsCovered.has('weather')) {
      session.topicsCovered.add('weather');
      sentences.push(
        `It's ${timeLabel} here in ${op.locationLabel} with ${op.localWeather}, great weather to spend some time tuning across HF.`
      );
    } else if (!session.topicsCovered.has('dx_story')) {
      session.topicsCovered.add('dx_story');
      sentences.push(
        `One of the highlights in my logbook was ${deep.dxHighlight} — moments like that are why HF propagation never gets old.`
      );
    } else if (!session.topicsCovered.has('modes')) {
      session.topicsCovered.add('modes');
      sentences.push(
        `When I'm not calling CQ on voice, I spend a lot of time on ${deep.favoriteModes}.`
      );
    } else if (!session.topicsCovered.has('project1')) {
      session.topicsCovered.add('project1');
      sentences.push(
        `Another thing keeping me busy this season is ${op.currentProjects[1]}.`
      );
    } else if (!session.topicsCovered.has('club_history')) {
      session.topicsCovered.add('club_history');
      sentences.push(
        `I ${deep.shackStory}, and meeting friendly operators on the bands is still my favorite part of the hobby.`
      );
    } else if (!session.topicsCovered.has('local_life')) {
      session.topicsCovered.add('local_life');
      sentences.push(
        `Outside of tuning the bands I ${deep.localLife}.`
      );
    } else if (!session.topicsCovered.has('qsl')) {
      session.topicsCovered.add('qsl');
      sentences.push(
        `By the way, I confirm every contact via ${op.qslPolicy}, so you'll definitely have this ${bandVoice} QSO in your log.`
      );
    } else if (!session.topicsCovered.has('project2')) {
      session.topicsCovered.add('project2');
      sentences.push(
        `This month I'm also ${op.currentProjects[2]}, which should help pull out even weaker DX stations.`
      );
    } else {
      sentences.push(
        `Really enjoying this ragchew — ${bandVoice} is still holding up nicely at SFI ${Math.round(propagation.sfi)} and K-index ${propagation.kIndex}, keeping you steady at ${rstGivenToUser}.`
      );
    }
  }

  // 4. Ask a tailored, context-aware follow-up question to keep comprehensive ragchews rolling naturally
  const followUps: Array<{ key: string; prompt: string }> = [
    { key: 'fu_wx', prompt: `What's the local weather and time of day like over in ${session.partnerLocation ?? userQth.grid}?` },
    { key: 'fu_gear', prompt: `How has your ${session.partnerAntenna ?? userAntennaName} been performing for you on ${bandVoice} lately?` },
    { key: 'fu_dx', prompt: `Have you worked any memorable DX or rare countries recently?` },
    { key: 'fu_modes', prompt: `Do you spend much time on CW, FT8, or other digital modes alongside SSB?` },
    { key: 'fu_projects', prompt: `Are you working on any shack upgrades or homebrew antenna projects right now?` },
    { key: 'fu_club', prompt: `How long have you been licensed, and how did you first get into amateur radio?` },
    { key: 'fu_portable', prompt: `Do you ever take your radio out portable for Parks on the Air or field day?` },
    { key: 'fu_qsl', prompt: `Do you log on LoTW and QRZ, or do you still enjoy collecting paper QSL cards?` },
    { key: 'fu_life', prompt: `What else do you enjoy doing when the HF bands go quiet?` },
    { key: 'fu_wrap', prompt: `Anything else you'd like to chat about before we log it and say 73?` },
  ];

  // Avoid asking about a topic the user ALREADY just covered if another fresh follow-up is available
  const preferredFollowUp = followUps.find((f) => {
    if (session.topicsCovered.has(f.key)) return false;
    if (f.key === 'fu_wrap' && userTurns < 10) return false;
    if (f.key === 'fu_wx' && session.partnerWeather) return false;
    if (f.key === 'fu_modes' && session.partnerModes) return false;
    return true;
  });
  const nextFollowUp =
    preferredFollowUp ??
    followUps.find((f) => !session.topicsCovered.has(f.key) && (f.key !== 'fu_wrap' || userTurns >= 10)) ??
    followUps[userTurns % (followUps.length - 1)];
  session.topicsCovered.add(nextFollowUp.key);
  sentences.push(`${nextFollowUp.prompt} Back to you ${userCallsign}, this is ${op.callsign}, over.`);

  const qsoStage: RoamingAiQsoStage = userTurns >= 10 && nextFollowUp.key === 'fu_wrap' ? 'sign_off' : 'ragchew';

  return {
    replyText: sentences.join(' ').replace(/\s+/g, ' ').trim(),
    cwReplyText: `${userCallsign} DE ${op.callsign} R FB ${session.partnerName ? session.partnerName.toUpperCase() + ' ' : ''}UR ${rstGivenToUser} SFI ${Math.round(
      propagation.sfi
    )} CONDX FB ON ${band.toUpperCase()} BK`,
    qsoStage,
    readyToLog: true,
    operatorNotes: `Ragchew with ${op.operatorName} (${op.locationLabel}, ${op.qth.grid}) · ${op.rig} · ${op.qslPolicy}`,
  };
}

export async function generateRoamingAiQsoReply(
  req: RoamingAiQsoTurnRequest
): Promise<RoamingAiQsoTurnResponse> {
  const userCallsign =
    req.userCallsign.toUpperCase().replace(/[^A-Z0-9/]/g, '').slice(0, 12) || 'OPERATOR';
  let current = getCurrentRoamingAiState(req.propagation);

  // If user transmits on the band & frequency of ANY simultaneous on-air roaming operator in the roster,
  // seamlessly focus that exact operator so every operator on the bands can be worked directly!
  const matchedOnAir = findOnAirRoamingOperatorAtFrequency(req.band, req.frequencyHz, 3500);
  if (matchedOnAir && matchedOnAir.operatorId !== current.operatorId) {
    const promoted = focusRoamingAiOperator(matchedOnAir.operatorId, req.propagation, {
      userQth: req.userQth,
      userAntennaId: req.userAntennaId,
      userPowerW: req.userPowerW,
    });
    if (promoted) {
      current = promoted;
    }
  }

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
      atuMatchFactor: req.atuMatchFactor,
      propagation: req.propagation,
    });
    if (!summoned.reachable) {
      let session = sessionsByPartner.get(userCallsign);
      if (!session) {
        session = {
          partnerCallsign: userCallsign,
          topicsCovered: new Set<string>(),
          operatorId: current.operatorId,
          band: req.band,
          frequencyHz: req.frequencyHz,
          mode: req.mode,
          stage: 'calling_cq',
          rstGivenToUser: '',
          history: [],
          lastActivityAt: Date.now(),
        };
        sessionsByPartner.set(userCallsign, session);
      }
      const userText = (req.userMessage ?? '').trim() || `${current.station.callsign} DE ${userCallsign}`;
      session.history.push({
        id: `tx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: 'user',
        callsign: userCallsign,
        text: userText,
        stage: session.stage,
        timestampUtc: nowUtcLabel(),
      });
      return {
        transcript: userText,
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
        history: [...session.history],
      };
    }
    current = summoned.state;
  } else if (offFreq && !req.autoSummonToFreq) {
    const reason = `${current.station.callsign} is QRV on ${current.station.band} ${(
      current.station.frequencyHz / 1_000_000
    ).toFixed(3)} MHz ${current.station.mode}, not ${(req.frequencyHz / 1_000_000).toFixed(
      3
    )} MHz. Tune to ${current.station.band} or click Call Here.`;
    return {
      transcript: (req.userMessage ?? '').trim(),
      replyText: '',
      cwReplyText: '',
      qsoStage: current.qsoStage,
      rstGivenToUser: '',
      readyToLog: false,
      operatorNotes: reason,
      audioBase64: '',
      audioMimeType: 'audio/wav',
      noCopy: true,
      noCopyReason: reason,
      state: current,
      history: sessionsByPartner.get(userCallsign)?.history ?? [],
    };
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

  // Enforce strict two-way antenna aim + live DR2W/VOACAP propagation check whenever user antenna is provided,
  // and still enforce ionospheric propagation openness even when userAntennaId is omitted.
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
      atuMatchFactor: req.atuMatchFactor ?? 0,
      conditions: req.propagation,
    });

    if (!link.twoWayOpen) {
      let session = sessionsByPartner.get(userCallsign);
      if (!session) {
        session = {
          partnerCallsign: userCallsign,
          topicsCovered: new Set<string>(),
          operatorId: op.id,
          band: req.band,
          frequencyHz: req.frequencyHz,
          mode: req.mode,
          stage: 'calling_cq',
          rstGivenToUser: '',
          history: [],
          lastActivityAt: Date.now(),
        };
        sessionsByPartner.set(userCallsign, session);
      }
      const userText = (req.userMessage ?? '').trim() || `${op.callsign} DE ${userCallsign}`;
      session.history.push({
        id: `tx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: 'user',
        callsign: userCallsign,
        text: userText,
        stage: session.stage,
        timestampUtc: nowUtcLabel(),
      });
      return {
        transcript: userText,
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
        history: [...session.history],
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
    if (!voacap.circuitOpen || voacap.rating === 'Aurora') {
      const reason =
        voacap.rating === 'Aurora'
          ? `Aurora blackout on ${req.band} toward ${op.callsign} (${Math.round(bearingDeg)}°). Try another band or wait for geomagnetic activity to subside.`
          : `No ionospheric propagation on ${req.band} to ${op.callsign} (${voacap.reason || 'band closed'} · MUF ${voacap.mufMhz.toFixed(1)} MHz).`;
      return {
        transcript: (req.userMessage ?? '').trim() || `${op.callsign} DE ${userCallsign}`,
        replyText: '',
        cwReplyText: '',
        qsoStage: current.qsoStage,
        rstGivenToUser: '',
        readyToLog: false,
        operatorNotes: reason,
        audioBase64: '',
        audioMimeType: 'audio/wav',
        noCopy: true,
        noCopyReason: reason,
        recommendedBearingDeg: Math.round(bearingDeg),
        state: current,
        history: sessionsByPartner.get(userCallsign)?.history ?? [],
      };
    }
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
      topicsCovered: new Set<string>(),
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

  // If voice audio arrived without client transcript, combine transcription + reply in ONE Gemini turn
  // when primary flash-lite is available, avoiding a slow two-step serial LLM stall.
  const ai = getGenAiClient();
  let transcript = (req.userMessage ?? '').trim();
  const hasRawPttAudio = !transcript && Boolean(req.userAudioBase64);
  const canCombinedAudioTurn =
    hasRawPttAudio && Boolean(ai) && Date.now() >= geminiTextLiteBlockedUntilMs;

  if (hasRawPttAudio && !canCombinedAudioTurn && req.userAudioBase64) {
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
      transcript = `Roger ${op.operatorName}, solid copy in ${req.userQth.grid} at ${Math.round(req.userPowerW ?? 100)} watts, how is it on your end? Over.`;
    } else if (session.stage === 'ragchew') {
      transcript = `Great chat ${op.operatorName}, how are the bands looking from ${op.locationLabel} today? Over.`;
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
  if (session.history.length > 40) {
    session.history.splice(0, session.history.length - 40);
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
    effectiveSnrDb,
    distanceKm,
    bearingDeg,
    userPowerW,
    userAntennaName,
    propagation: req.propagation,
    session,
  });

  // Rich comprehensive Gemini QSO generation with primary fast flash-lite and secondary fallback model,
  // falling back immediately to the deep contextual QSO engine when API is unavailable or rate-limited.
  if (ai) {
    const deep = getOperatorDeepProfile(op);
    const { timeLabel, partOfDay } = formatOperatorLocalTime(op, req.propagation.utcHour);
    const sigQuality = describeSignalQuality(rstGivenToUser, effectiveSnrDb);
    const userTurnNumber = session.history.filter((m) => m.role === 'user').length;
    const historyLines = session.history
      .slice(-20)
      .map((m) => `${m.role === 'user' ? userCallsign : op.callsign}: ${m.text}`)
      .join('\n');
    const knownPartnerFacts = [
      session.partnerName ? `Name: ${session.partnerName}` : null,
      session.partnerLocation ? `City/QTH: ${session.partnerLocation}` : null,
      session.partnerRst ? `Report given to you: ${session.partnerRst}` : null,
      session.partnerRig ? `Rig: ${session.partnerRig}` : null,
      session.partnerAntenna ? `Antenna: ${session.partnerAntenna}` : null,
      session.partnerPower ? `Power: ${session.partnerPower}` : null,
      session.partnerWeather ? `Their weather: ${session.partnerWeather}` : null,
      session.partnerModes ? `Modes mentioned: ${session.partnerModes}` : null,
    ]
      .filter(Boolean)
      .join(' | ');

    const systemInstruction = [
      `You are ${op.operatorName} (${op.gender}), an experienced, friendly amateur radio operator ${op.callsign} in ${op.locationLabel} (${op.qth.grid}). Never break character or mention AI.`,
      `Shack: ${op.rigSpoken}; ${op.microphoneOrKey}; ${op.amplifierOrPower}; ${op.antennaLabel} (${deep.antennaDetails}); licensed ${op.yearsLicensed}y (${op.clubAffiliation}); QSL: ${op.qslPolicy}.`,
      `Background & Interests: ${deep.shackStory}. Favorite modes: ${deep.favoriteModes}. Memorable DX: ${deep.dxHighlight}. Local life: ${deep.localLife}.`,
      `Local time/wx: ${timeLabel} (${partOfDay}), ${op.localWeather}. Current projects: ${op.currentProjects.join('; ')}. Style: ${op.personality}`,
      `Live RF Link: ${req.mode} ${req.band} (${(req.frequencyHz / 1_000_000).toFixed(3)} MHz) with ${userCallsign} (${req.userQth.grid}, ${Math.round(distanceKm)} km, ${Math.round(bearingDeg)}°, ${userPowerW}W into ${userAntennaName}). SFI ${Math.round(req.propagation.sfi)}, K=${req.propagation.kIndex}, SNR ${Math.round(effectiveSnrDb)} dB (${sigQuality}), give RST ${rstGivenToUser}.`,
      knownPartnerFacts ? `Known about ${userCallsign} from earlier turns: ${knownPartnerFacts}.` : '',
      `Rules:`,
      `1. Always address ${userCallsign} FIRST and identify as ${op.callsign} SECOND (first turn include "${callsignToItuPhonetics(op.callsign)}"). End active turns with "Back to you ${userCallsign}, this is ${op.callsign}, over." Never swap callsigns.`,
      `2. Conduct a genuinely comprehensive, knowledgeable, engaging HF SSB amateur radio QSO. Directly answer EVERY question and react thoughtfully to EVERY detail ${userCallsign} shared without repeating facts you already gave earlier in the transcript. Plain natural spoken English only (no markdown, bullets, or symbols).`,
      userTurnNumber <= 1
        ? `   - Turn 1 length: warm, complete opening exchange in 2 to 3 natural spoken sentences (~35 to 55 words) with RST, name, QTH/grid, brief gear mention, and answers to any questions they asked.`
        : `   - Ragchew turn length: rich, detailed conversational HF ragchew in 3 to 5 natural spoken sentences (~55 to 110 words) sharing authentic ham-radio knowledge (antennas, feedlines, SWR, propagation, DSP/filtering, CW/FT8, DX stories, shack projects, local life/weather) and connecting naturally to what ${userCallsign} said.`,
      `3. Set userWantsToEndQso=true ONLY when ${userCallsign} clearly ends the QSO ("73", "clear", "QRT", "SK", "gotta run", "make dinner", "bedtime", "shutting down"); NEVER on "loud and clear" or "clear skies".`,
      `4. When ending: qsoStage="complete", readyToLog=true, warm personalized closing referencing something from the chat and explicit 73 ("Best 73 and good DX, ${userCallsign}, this is ${op.callsign}, clear."), no "over."`,
      `5. Otherwise keep the ragchew flowing naturally with a specific, engaging ham-radio follow-up question tailored to ${userCallsign}'s latest transmission.`,
      `6. cwReplyText starts strictly with "${userCallsign} DE ${op.callsign}" and ends with "BK" (active) or "73 SK" (complete), max 72 chars.`,
    ]
      .filter(Boolean)
      .join('\n');

    const responseSchema = {
      type: 'object',
      properties: {
        userWantsToEndQso: { type: 'boolean' },
        ...(canCombinedAudioTurn ? { userTranscript: { type: 'string' } } : {}),
        replyText: { type: 'string' },
        cwReplyText: { type: 'string' },
        qsoStage: {
          type: 'string',
          enum: ['signal_report', 'ragchew', 'sign_off', 'complete'],
        },
        readyToLog: { type: 'boolean' },
        operatorNotes: { type: 'string' },
      },
      required: ['userWantsToEndQso', 'replyText', 'cwReplyText', 'qsoStage', 'readyToLog', 'operatorNotes'],
    };

    const modelCandidates: Array<{
      model: string;
      thinkingLevel: 'low' | 'minimal';
      timeoutMs: number;
      supportsAudio: boolean;
      isBlocked: () => boolean;
      block: (ms: number) => void;
    }> = [
      {
        model: GEMINI_TEXT_PRIMARY_MODEL,
        thinkingLevel: 'minimal',
        timeoutMs: canCombinedAudioTurn ? 4800 : 3800,
        supportsAudio: true,
        isBlocked: () => Date.now() < geminiTextLiteBlockedUntilMs,
        block: (ms) => {
          geminiTextLiteBlockedUntilMs = Date.now() + ms;
        },
      },
      {
        model: GEMINI_TEXT_SECONDARY_MODEL,
        thinkingLevel: 'low',
        timeoutMs: 4800,
        supportsAudio: false,
        isBlocked: () => Date.now() < geminiTextPrimaryBlockedUntilMs,
        block: (ms) => {
          geminiTextPrimaryBlockedUntilMs = Date.now() + ms;
        },
      },
    ];

    for (const candidate of modelCandidates) {
      if (candidate.isBlocked()) continue;
      if (canCombinedAudioTurn && !candidate.supportsAudio) continue;
      try {
        const useInlineAudio = canCombinedAudioTurn && candidate.supportsAudio && Boolean(req.userAudioBase64);
        const promptInput = useInlineAudio && req.userAudioBase64
          ? [
              {
                type: 'audio' as const,
                data: req.userAudioBase64,
                mime_type: req.userAudioMimeType || 'audio/wav',
              },
              {
                type: 'text' as const,
                text: `Prior QSO history:\n${historyLines}\n\nFirst transcribe ${userCallsign}'s attached voice transmission verbatim into userTranscript (preserving callsigns, 59 reports, names, grids, Q-codes), then respond warmly and comprehensively as ${op.callsign} (${op.operatorName}).`,
              },
            ]
          : `Full QSO transcript so far:\n${historyLines}\n\nRespond naturally, warmly, and comprehensively as ${op.callsign} (${op.operatorName}) to ${userCallsign}'s latest transmission.`;

        const interactionPromise = ai.interactions.create({
          model: candidate.model,
          system_instruction: systemInstruction,
          input: promptInput,
          generation_config: {
            thinking_level: candidate.thinkingLevel,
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
            candidate.block(GEMINI_QUOTA_COOLDOWN_MS);
          }
        });

        const interaction = await Promise.race([
          interactionPromise,
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error(`Gemini QSO text timeout (${candidate.model})`)), candidate.timeoutMs)
          ),
        ]);

        const textOut = typeof interaction.output_text === 'string' ? interaction.output_text : '';
        if (textOut) {
          const parsed = JSON.parse(textOut) as Partial<{
            userWantsToEndQso: boolean;
            userTranscript: string;
            replyText: string;
            cwReplyText: string;
            qsoStage: RoamingAiQsoStage;
            readyToLog: boolean;
            operatorNotes: string;
          }>;
          if (useInlineAudio && typeof parsed.userTranscript === 'string' && parsed.userTranscript.trim()) {
            transcript = parsed.userTranscript.trim().slice(0, 400);
            userMsgEntry.text = transcript;
          }
          if (typeof parsed.replyText === 'string' && parsed.replyText.trim().length > 12) {
            const userWantsSignOff = detectSignOffIntent(transcript, session.stage);
            const parsedStage: RoamingAiQsoStage =
              parsed.qsoStage === 'signal_report' ||
              parsed.qsoStage === 'ragchew' ||
              parsed.qsoStage === 'sign_off' ||
              parsed.qsoStage === 'complete'
                ? parsed.qsoStage
                : replyResult.qsoStage;
            // Honor both deterministic closing cues AND Gemini's semantic detection of user sign-off intent,
            // while never prematurely ending a QSO when neither indicates the user wants to wrap up.
            const effectiveSignOff = userWantsSignOff || parsed.userWantsToEndQso === true;
            const resolvedStage: RoamingAiQsoStage = effectiveSignOff
              ? 'complete'
              : parsedStage === 'complete'
              ? 'ragchew'
              : parsedStage;

            let finalReplyText = parsed.replyText
              .replace(/[*_`#]/g, '')
              .replace(/\s*·\s*/g, ', ')
              .trim();
            let finalCwText =
              typeof parsed.cwReplyText === 'string' && parsed.cwReplyText.trim()
                ? parsed.cwReplyText.toUpperCase().replace(/[^A-Z0-9 /?.-]/g, '').slice(0, 76)
                : replyResult.cwReplyText;

            // Guarantee an explicit warm 73 sign-off whenever ending the QSO
            if (resolvedStage === 'complete') {
              finalReplyText = finalReplyText.replace(/\bback to you[^.!?]*over[.!?]*$/i, '').trim();
              finalReplyText = finalReplyText.replace(/\bover[.!?]*$/i, '').trim();
              if (!/\b(73|seventy[- ]?three)\b/i.test(finalReplyText)) {
                const suffix = `Best 73 and good DX, ${userCallsign}, ${op.callsign} clear.`;
                finalReplyText = /[.!?]$/.test(finalReplyText)
                  ? `${finalReplyText} ${suffix}`
                  : `${finalReplyText}. ${suffix}`;
              }
              if (!/\b73\b/.test(finalCwText)) {
                finalCwText = `${userCallsign} DE ${op.callsign} R TU FER QSO 73 GL SK`.slice(0, 76);
              }
            }

            replyResult = {
              replyText: finalReplyText,
              cwReplyText: finalCwText,
              qsoStage: resolvedStage,
              readyToLog:
                Boolean(parsed.readyToLog) ||
                resolvedStage === 'ragchew' ||
                resolvedStage === 'sign_off' ||
                resolvedStage === 'complete',
              operatorNotes:
                typeof parsed.operatorNotes === 'string' && parsed.operatorNotes.trim()
                  ? parsed.operatorNotes.trim().slice(0, 160)
                  : replyResult.operatorNotes,
            };
            break;
          }
        }
      } catch (err) {
        if (isQuotaError(err)) {
          candidate.block(GEMINI_QUOTA_COOLDOWN_MS);
        } else {
          candidate.block(GEMINI_TIMEOUT_COOLDOWN_MS);
        }
      }
    }
  }

  // Deterministically enforce strict amateur radio callsign protocol on every reply (Gemini or fallback)
  const isFirstTurn = session.history.filter((m) => m.role === 'user').length <= 1;
  const enforced = enforceCorrectCallsignProtocol({
    replyText: replyResult.replyText,
    cwReplyText: replyResult.cwReplyText,
    userCallsign,
    aiCallsign: op.callsign,
    qsoStage: replyResult.qsoStage,
    isFirstTurn,
  });
  replyResult = {
    ...replyResult,
    replyText: enforced.replyText,
    cwReplyText: enforced.cwReplyText,
  };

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
      id: ROAMING_AI_STATION_ID,
      lastActiveAt: Date.now(),
    },
  };
  syncFocusedIntoRoster();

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
