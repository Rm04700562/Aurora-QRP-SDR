import {
  AntennaId,
  AntennaSpec,
  BandId,
  BandSpec,
  PropagationConditions,
  QthLocation,
  RadioMode,
  RemoteStation,
  SignalEvaluation,
} from '../types/radio';
import {
  buildConditionsFromDr2wDataset,
  deriveDr2w160mGrid,
  deriveDr2w60mGrid,
  getDr2wAreaSpec,
  isLiveDr2wActive,
  resolveNearestDr2wArea,
  sampleDr2wGridSnrDb,
  sfiFromDr2wSsn,
} from './dr2wFeed';

export {
  buildConditionsFromDr2wDataset,
  deriveDr2w160mGrid,
  deriveDr2w60mGrid,
  isLiveDr2wActive,
  resolveNearestDr2wArea,
  sampleDr2wGridSnrDb,
  sfiFromDr2wSsn,
};

export const MIN_TX_POWER_W = 1.0;
export const DEFAULT_TX_POWER_W = 15.0;
export const MAX_TX_POWER_W = 100.0;

export const BANDS: BandSpec[] = [
  { id: '10m', label: '10m', minHz: 28_000_000, maxHz: 29_700_000, defaultHz: 28_400_000, rangeLabel: '28.000 - 29.700', centerMhz: 28.5 },
  { id: '12m', label: '12m', minHz: 24_890_000, maxHz: 24_990_000, defaultHz: 24_940_000, rangeLabel: '24.890 - 24.990', centerMhz: 24.94 },
  { id: '15m', label: '15m', minHz: 21_000_000, maxHz: 21_450_000, defaultHz: 21_250_000, rangeLabel: '21.000 - 21.450', centerMhz: 21.2 },
  { id: '17m', label: '17m', minHz: 18_068_000, maxHz: 18_168_000, defaultHz: 18_130_000, rangeLabel: '18.068 - 18.168', centerMhz: 18.12 },
  { id: '20m', label: '20m', minHz: 14_000_000, maxHz: 14_350_000, defaultHz: 14_250_000, rangeLabel: '14.000 - 14.350', centerMhz: 14.2 },
  { id: '30m', label: '30m', minHz: 10_100_000, maxHz: 10_150_000, defaultHz: 10_125_000, rangeLabel: '10.100 - 10.150', centerMhz: 10.125 },
  { id: '40m', label: '40m', minHz: 7_000_000, maxHz: 7_300_000, defaultHz: 7_090_000, rangeLabel: '7.000 - 7.300', centerMhz: 7.15 },
  { id: '60m', label: '60m', minHz: 5_351_000, maxHz: 5_406_000, defaultHz: 5_371_500, rangeLabel: '5.351 - 5.406', centerMhz: 5.38 },
  { id: '80m', label: '80m', minHz: 3_500_000, maxHz: 4_000_000, defaultHz: 3_650_000, rangeLabel: '3.500 - 4.000', centerMhz: 3.75 },
  { id: '160m', label: '160m', minHz: 1_800_000, maxHz: 2_000_000, defaultHz: 1_840_000, rangeLabel: '1.800 - 2.000', centerMhz: 1.9 },
];

export const ANTENNAS: AntennaSpec[] = [
  {
    id: 'yagi5',
    name: '5 Element Yagi',
    shortName: '5-El Yagi',
    isDirectional: true,
    isRotatable: true,
    forwardGainDbi: 11.2,
    frontToBackDb: 22,
    beamwidthDeg: 52,
    resonantBands: ['10m', '12m', '15m', '17m', '20m'],
    noiseRejectionDb: 2.2,
    bandwidthPct: 0.025,
    takeoffProfile: 'low-angle',
    description: 'High-gain directional monoband/tribander beam with sharp forward lobe, side nulls, and 22 dB F/B rejection.',
  },
  {
    id: 'quad5',
    name: '6-Band 5 Element Quad',
    shortName: '6B 5E Quad',
    isDirectional: true,
    isRotatable: true,
    forwardGainDbi: 12.5,
    frontToBackDb: 25,
    beamwidthDeg: 46,
    resonantBands: ['10m', '12m', '15m', '17m', '20m', '40m'],
    noiseRejectionDb: 3.8,
    bandwidthPct: 0.044,
    takeoffProfile: 'low-angle',
    description: '6-band full-wave cubical quad (40/20/17/15/12/10m): closed DC-grounded loops cut static QRN by 3.8 dB, delivering 12.5 dBi / 25 dB F/B on 20m-10m and 2-el 6.8 dBi beam performance on 40m.',
  },
  {
    id: 'hexbeam',
    name: '10m-40m Broadband Hexbeam',
    shortName: 'Hexbeam',
    isDirectional: true,
    isRotatable: true,
    forwardGainDbi: 6.6,
    frontToBackDb: 18,
    beamwidthDeg: 68,
    resonantBands: ['10m', '12m', '15m', '17m', '20m', '30m', '40m'],
    noiseRejectionDb: 2.1,
    bandwidthPct: 0.055,
    takeoffProfile: 'balanced',
    description: '7-band rotatable G3TXQ broadband Hexbeam (40/30/20/17/15/12/10m): 6-spreader nested W-driven & C-reflector wire beam delivering 5.4-7.4 dBi forward gain, 13-20 dB F/B, clean side suppression, and flat <1.5:1 SWR across 10m-40m.',
  },
  {
    id: 'optibeam93',
    name: '9-3 Optibeam 3-Band Yagi (40-80m)',
    shortName: 'OB9-3 40-80m',
    isDirectional: true,
    isRotatable: true,
    forwardGainDbi: 12.5,
    frontToBackDb: 26,
    beamwidthDeg: 48,
    resonantBands: ['40m', '60m', '80m'],
    noiseRejectionDb: 3.2,
    bandwidthPct: 0.032,
    takeoffProfile: 'low-angle',
    description: '9-element trap-free 3-band low-HF Yagi (40m/60m/80m @ 40m AGL): 4-el 40m (12.5 dBi, 26 dB F/B, 48°), 3-el 60m (11.4 dBi, 24 dB F/B, 54°), and 2-el 80m (9.8 dBi, 17 dB F/B, 64°) with low-angle DX launch and direct-coupled 50Ω coax feed.',
  },
  {
    id: 'steppir3',
    name: '3 Element SteppIR',
    shortName: 'SteppIR 3E',
    isDirectional: true,
    isRotatable: true,
    forwardGainDbi: 8.6,
    frontToBackDb: 18,
    beamwidthDeg: 66,
    resonantBands: ['10m', '12m', '15m', '17m', '20m', '30m', '40m'],
    noiseRejectionDb: 1.6,
    bandwidthPct: 0.06,
    takeoffProfile: 'low-angle',
    description: 'Motor-tuned copper-beryllium elements keep near-1.1 VSWR across 40m-10m with 18 dB F/B ratio.',
  },
  {
    id: 'dx10m',
    name: '10m 6-El Long-Boom DX Yagi',
    shortName: '10m 6E DX',
    isDirectional: true,
    isRotatable: true,
    forwardGainDbi: 13.8,
    frontToBackDb: 26,
    beamwidthDeg: 38,
    resonantBands: ['10m'],
    noiseRejectionDb: 2.8,
    bandwidthPct: 0.022,
    takeoffProfile: 'low-angle',
    description: 'Dedicated 10m long-range DX monoband beam (13.8 dBi, 26 dB F/B, 11° low takeoff) for intercontinental F2 & Es openings.',
  },
  {
    id: 'dx12m',
    name: '12m 5-El Long-Range DX Yagi',
    shortName: '12m 5E DX',
    isDirectional: true,
    isRotatable: true,
    forwardGainDbi: 12.6,
    frontToBackDb: 24,
    beamwidthDeg: 44,
    resonantBands: ['12m'],
    noiseRejectionDb: 2.5,
    bandwidthPct: 0.025,
    takeoffProfile: 'low-angle',
    description: 'Dedicated 12m WARC long-boom DX Yagi (12.6 dBi, 24 dB F/B) tuned for 24.94 MHz long-haul paths.',
  },
  {
    id: 'dx15m',
    name: '15m 5-El Long-Boom DX Yagi',
    shortName: '15m 5E DX',
    isDirectional: true,
    isRotatable: true,
    forwardGainDbi: 12.4,
    frontToBackDb: 24,
    beamwidthDeg: 45,
    resonantBands: ['15m'],
    noiseRejectionDb: 2.4,
    bandwidthPct: 0.025,
    takeoffProfile: 'low-angle',
    description: 'Full-size 15m 5-element DX array on a 42 ft boom for low-angle daylight multi-hop skip.',
  },
  {
    id: 'dx17m',
    name: '17m 4-El Long-Range DX Yagi',
    shortName: '17m 4E DX',
    isDirectional: true,
    isRotatable: true,
    forwardGainDbi: 11.4,
    frontToBackDb: 22,
    beamwidthDeg: 48,
    resonantBands: ['17m'],
    noiseRejectionDb: 2.2,
    bandwidthPct: 0.026,
    takeoffProfile: 'low-angle',
    description: 'Dedicated 17m 4-element WARC DX beam with clean forward punch and deep side rejection.',
  },
  {
    id: 'dx20m',
    name: '20m 5-El Monoband DX Yagi',
    shortName: '20m 5E DX',
    isDirectional: true,
    isRotatable: true,
    forwardGainDbi: 12.8,
    frontToBackDb: 25,
    beamwidthDeg: 44,
    resonantBands: ['20m'],
    noiseRejectionDb: 2.6,
    bandwidthPct: 0.024,
    takeoffProfile: 'low-angle',
    description: 'Contest-grade 20m full-size 5-element monobander for long-path & greyline DX worldwide.',
  },
  {
    id: 'dx30m',
    name: '30m 3-El Full-Size DX Yagi',
    shortName: '30m 3E DX',
    isDirectional: true,
    isRotatable: true,
    forwardGainDbi: 9.8,
    frontToBackDb: 20,
    beamwidthDeg: 56,
    resonantBands: ['30m'],
    noiseRejectionDb: 2.0,
    bandwidthPct: 0.025,
    takeoffProfile: 'low-angle',
    description: 'Heavy-duty 30m 3-element DX Yagi built for 10.1 MHz CW/digital twilight propagation.',
  },
  {
    id: 'dx40m',
    name: '40m 3-El Full-Size DX Yagi',
    shortName: '40m 3E DX',
    isDirectional: true,
    isRotatable: true,
    forwardGainDbi: 9.5,
    frontToBackDb: 20,
    beamwidthDeg: 58,
    resonantBands: ['40m'],
    noiseRejectionDb: 2.0,
    bandwidthPct: 0.022,
    takeoffProfile: 'low-angle',
    description: 'Tower-mounted 40m full-size 3-element DX Yagi for 7 MHz transoceanic openings.',
  },
  {
    id: 'dx60m',
    name: '60m Fixed Long-Path Half-Wave Array',
    shortName: '60m DX Array',
    isDirectional: false,
    isRotatable: false,
    forwardGainDbi: 4.8,
    frontToBackDb: 4,
    beamwidthDeg: 240,
    resonantBands: ['60m'],
    noiseRejectionDb: 1.5,
    bandwidthPct: 0.018,
    takeoffProfile: 'low-angle',
    description: 'Fixed elevated 60m phased half-wave array (non-rotatable) tuned for 5.3 MHz greyline DX.',
  },
  {
    id: 'dx80m',
    name: '80m 4-Square Phased DX Verticals',
    shortName: '80m 4-Square',
    isDirectional: false,
    isRotatable: false,
    forwardGainDbi: 6.4,
    frontToBackDb: 12,
    beamwidthDeg: 360,
    resonantBands: ['80m'],
    noiseRejectionDb: 3.4,
    bandwidthPct: 0.024,
    takeoffProfile: 'low-angle',
    description: 'Fixed 80m 4-square vertical ground-plane array (non-rotatable) delivering low-angle DX gain on 3.5-4.0 MHz.',
  },
  {
    id: 'dx160m',
    name: '160m Top-Loaded DX Vertical & Beverage',
    shortName: '160m DX Vert',
    isDirectional: false,
    isRotatable: false,
    forwardGainDbi: 5.2,
    frontToBackDb: 10,
    beamwidthDeg: 360,
    resonantBands: ['160m'],
    noiseRejectionDb: 5.5,
    bandwidthPct: 0.018,
    takeoffProfile: 'low-angle',
    description: 'Fixed 160m top-loaded TX vertical paired with low-noise Beverage RX wire (non-rotatable) for Top-Band DX.',
  },
  {
    id: 'dipole',
    name: 'Half-Wave Dipole (Fixed Wire)',
    shortName: 'Dipole',
    isDirectional: true,
    isRotatable: false,
    isBidirectional: true,
    forwardGainDbi: 2.15,
    frontToBackDb: 0,
    beamwidthDeg: 95,
    resonantBands: ['20m', '40m', '80m'],
    noiseRejectionDb: 0.5,
    bandwidthPct: 0.032,
    takeoffProfile: 'high-angle',
    description: 'Fixed horizontal wire dipole (non-rotatable) with broadside figure-8 pattern and warm regional NVIS on 40m/80m.',
  },
  {
    id: 'vertical',
    name: '1/4 Wave Vertical (Fixed)',
    shortName: 'Vertical',
    isDirectional: false,
    isRotatable: false,
    forwardGainDbi: 1.4,
    frontToBackDb: 0,
    beamwidthDeg: 360,
    resonantBands: ['10m', '15m', '20m', '30m', '40m'],
    noiseRejectionDb: -2.2,
    bandwidthPct: 0.038,
    takeoffProfile: 'low-angle',
    description: 'Fixed omnidirectional low-takeoff DX antenna (non-rotatable) with radial ground plane.',
  },
  {
    id: 'idcVertical',
    name: '10m-160m IDC Vertical',
    shortName: 'IDC Vert',
    isDirectional: false,
    isRotatable: false,
    forwardGainDbi: 3.3,
    frontToBackDb: 0,
    beamwidthDeg: 360,
    resonantBands: ['10m', '12m', '15m', '17m', '20m', '30m', '40m', '60m', '80m', '160m'],
    noiseRejectionDb: -1.4,
    bandwidthPct: 0.12,
    takeoffProfile: 'low-angle',
    description: 'Full-HF 10m-160m Inverted Discone (IDC) vertical (non-rotatable): broadband ~3.3 dBi omnidirectional low-angle DX radiator over a ground-plane disk with flat multi-octave SWR across 1.8-29.7 MHz.',
  },
  {
    id: 'efhw',
    name: 'End-Fed Half Wave (Fixed Wire)',
    shortName: 'EFHW',
    isDirectional: false,
    isRotatable: false,
    forwardGainDbi: 2.0,
    frontToBackDb: 2,
    beamwidthDeg: 220,
    resonantBands: ['10m', '15m', '20m', '40m', '80m'],
    noiseRejectionDb: 0,
    bandwidthPct: 0.042,
    takeoffProfile: 'balanced',
    description: 'Fixed multi-band 49:1 unun harmonic wire antenna (non-rotatable) resonant on 80/40/20/15/10m.',
  },
  {
    id: 'magloop',
    name: 'QRP Magnetic Loop (Rotatable)',
    shortName: 'MagLoop',
    isDirectional: true,
    isRotatable: true,
    isBidirectional: true,
    forwardGainDbi: -1.5,
    frontToBackDb: 0,
    beamwidthDeg: 78,
    resonantBands: ['10m', '12m', '15m', '17m', '20m', '30m', '40m'],
    noiseRejectionDb: 6.8,
    bandwidthPct: 0.004,
    takeoffProfile: 'balanced',
    description: 'High-Q vacuum-cap loop: razor-sharp 25 kHz tuning bandwidth, 6.8 dB quiet noise floor, and 26 dB broadside null.',
  },
];

export const DEFAULT_PROPAGATION: PropagationConditions = {
  sfi: 148,
  ssn: 116,
  kIndex: 2,
  aIndex: 9,
  auroraActive: false,
  sporadicE: false,
  greylineBoost: true,
  utcHour: Number((new Date().getUTCHours() + new Date().getUTCMinutes() / 60).toFixed(2)),
  presetName: 'Hourly Solar Live',
  lastUpdatedUtc: new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC',
  sourceLabel: 'Hourly Ionospheric Feed',
  timestampMs: Date.now(),
};

export const PROPAGATION_PRESETS: Array<{ name: string; conditions: Omit<PropagationConditions, 'utcHour'> }> = [
  {
    name: 'Balanced DX',
    conditions: { sfi: 148, ssn: 116, kIndex: 2, aIndex: 9, auroraActive: false, sporadicE: false, greylineBoost: true, presetName: 'Balanced DX' },
  },
  {
    name: 'Solar Max Opening',
    conditions: { sfi: 220, ssn: 215, kIndex: 1, aIndex: 5, auroraActive: false, sporadicE: true, greylineBoost: true, presetName: 'Solar Max Opening' },
  },
  {
    name: 'Aurora Storm',
    conditions: { sfi: 135, ssn: 98, kIndex: 7, aIndex: 112, auroraActive: true, sporadicE: false, greylineBoost: false, presetName: 'Aurora Storm' },
  },
  {
    name: 'Quiet Low-Band Night',
    conditions: { sfi: 82, ssn: 25, kIndex: 1, aIndex: 4, auroraActive: false, sporadicE: false, greylineBoost: true, presetName: 'Quiet Low-Band Night' },
  },
];

/**
 * Applies a named DR2W propagation preset cleanly across all 10 HF bands,
 * keeping SSN, simulated UTC hour (QTH-local afternoon for Solar Max, QTH-local night for Low-Band Night),
 * and seasonal timestamp synchronized across every panel and map.
 */
export function applyPropagationPreset(
  presetName: string,
  current: PropagationConditions,
  qthLonDeg = 0
): PropagationConditions {
  const preset = PROPAGATION_PRESETS.find((p) => p.name === presetName);
  if (!preset) return current;
  const safeTs =
    typeof current.timestampMs === 'number' && Number.isFinite(current.timestampMs)
      ? current.timestampMs
      : Date.now();
  const fallbackUtc = new Date(safeTs).getUTCHours() + new Date(safeTs).getUTCMinutes() / 60;
  const baseUtc = Number.isFinite(current.utcHour) ? current.utcHour : fallbackUtc;
  const safeLon = Number.isFinite(qthLonDeg) ? qthLonDeg : 0;
  const localToUtc = (localHour: number) => (((localHour - safeLon / 15) % 24) + 24) % 24;
  const nextUtcHour =
    preset.name === 'Quiet Low-Band Night'
      ? localToUtc(2)
      : preset.name === 'Solar Max Opening'
      ? localToUtc(14)
      : preset.name === 'Balanced DX'
      ? localToUtc(13)
      : baseUtc;
  return {
    ...current,
    ...preset.conditions,
    ssn: preset.conditions.ssn ?? ssnFromSfi(preset.conditions.sfi),
    utcHour: Number(Math.max(0, Math.min(23.9, nextUtcHour)).toFixed(2)),
    timestampMs: safeTs,
    sourceLabel: `Preset: ${preset.name}`,
    dr2wDataset: undefined,
  };
}

export function getBandSpec(bandId: BandId): BandSpec {
  return BANDS.find((b) => b.id === bandId) ?? BANDS[4]; // default 20m
}

export function getAntennaSpec(antennaId: AntennaId): AntennaSpec {
  return ANTENNAS.find((a) => a.id === antennaId) ?? ANTENNAS[0];
}

/**
 * Returns effective band-specific directional parameters.
 * On a real-world 6-band 5-element HF cubical quad, 20m-10m run full 5-element closed loops
 * (12.5 dBi, 25 dB F/B, 46 deg beam), while the 40m wire loop acts as a 2-element directional quad
 * (6.8 dBi, 13 dB F/B, 68 deg beam).
 */
export function getEffectiveAntennaBandPerformance(
  antennaId: AntennaId,
  bandId: BandId
): {
  forwardGainDbi: number;
  frontToBackDb: number;
  beamwidthDeg: number;
  noiseRejectionDb: number;
} {
  const ant = getAntennaSpec(antennaId);
  if (antennaId === 'quad5' && bandId === '40m') {
    return {
      forwardGainDbi: 6.8,
      frontToBackDb: 13,
      beamwidthDeg: 68,
      noiseRejectionDb: 3.1,
    };
  }
  if (antennaId === 'hexbeam') {
    // Real-world 7-band 40m-10m G3TXQ broadband Hexbeam:
    // Full 2-element W-driven + C-reflector wire geometry on 20m-10m (~6.6-7.4 dBi over ground, 18-20 dB F/B,
    // 62°-68° beamwidth), with compact 2-element wire geometry on 30m (5.9 dBi, 15 dB F/B) and 40m (5.4 dBi, 13 dB F/B).
    const hexBandTable: Record<
      BandId,
      { forwardGainDbi: number; frontToBackDb: number; beamwidthDeg: number; noiseRejectionDb: number }
    > = {
      '10m': { forwardGainDbi: 7.4, frontToBackDb: 20, beamwidthDeg: 62, noiseRejectionDb: 2.4 },
      '12m': { forwardGainDbi: 7.2, frontToBackDb: 20, beamwidthDeg: 64, noiseRejectionDb: 2.4 },
      '15m': { forwardGainDbi: 7.0, frontToBackDb: 19, beamwidthDeg: 65, noiseRejectionDb: 2.3 },
      '17m': { forwardGainDbi: 6.8, frontToBackDb: 19, beamwidthDeg: 66, noiseRejectionDb: 2.2 },
      '20m': { forwardGainDbi: 6.6, frontToBackDb: 18, beamwidthDeg: 68, noiseRejectionDb: 2.1 },
      '30m': { forwardGainDbi: 5.9, frontToBackDb: 15, beamwidthDeg: 74, noiseRejectionDb: 1.8 },
      '40m': { forwardGainDbi: 5.4, frontToBackDb: 13, beamwidthDeg: 78, noiseRejectionDb: 1.6 },
      '60m': { forwardGainDbi: 4.0, frontToBackDb: 6, beamwidthDeg: 95, noiseRejectionDb: 0.8 },
      '80m': { forwardGainDbi: 2.5, frontToBackDb: 3, beamwidthDeg: 115, noiseRejectionDb: 0.3 },
      '160m': { forwardGainDbi: 1.2, frontToBackDb: 2, beamwidthDeg: 130, noiseRejectionDb: 0.0 },
    };
    return hexBandTable[bandId];
  }
  if (antennaId === 'optibeam93') {
    // Real-world 9-element trap-free 3-band low-HF OptiBeam Yagi (40m/60m/80m @ ~40m AGL):
    // 4 active elements on 40m (12.5 dBi, 26 dB F/B, 48° BW), 3 active elements on 60m
    // (11.4 dBi, 24 dB F/B, 54° BW), and 2 active elements on 80m (9.8 dBi, 17 dB F/B, 64° BW).
    // Off-band upper HF (10m-30m) and 160m degrade sharply in gain, pattern, and F/B.
    const ob93BandTable: Record<
      BandId,
      { forwardGainDbi: number; frontToBackDb: number; beamwidthDeg: number; noiseRejectionDb: number }
    > = {
      '40m': { forwardGainDbi: 12.5, frontToBackDb: 26, beamwidthDeg: 48, noiseRejectionDb: 3.2 },
      '60m': { forwardGainDbi: 11.4, frontToBackDb: 24, beamwidthDeg: 54, noiseRejectionDb: 2.9 },
      '80m': { forwardGainDbi: 9.8, frontToBackDb: 17, beamwidthDeg: 64, noiseRejectionDb: 2.4 },
      '30m': { forwardGainDbi: 3.8, frontToBackDb: 5, beamwidthDeg: 92, noiseRejectionDb: 0.6 },
      '20m': { forwardGainDbi: 3.2, frontToBackDb: 4, beamwidthDeg: 105, noiseRejectionDb: 0.3 },
      '17m': { forwardGainDbi: 2.8, frontToBackDb: 3, beamwidthDeg: 112, noiseRejectionDb: 0.2 },
      '15m': { forwardGainDbi: 2.4, frontToBackDb: 3, beamwidthDeg: 118, noiseRejectionDb: 0.1 },
      '12m': { forwardGainDbi: 2.0, frontToBackDb: 2, beamwidthDeg: 122, noiseRejectionDb: 0.0 },
      '10m': { forwardGainDbi: 1.8, frontToBackDb: 2, beamwidthDeg: 126, noiseRejectionDb: 0.0 },
      '160m': { forwardGainDbi: 1.6, frontToBackDb: 2, beamwidthDeg: 128, noiseRejectionDb: 0.0 },
    };
    return ob93BandTable[bandId];
  }
  if (antennaId === 'idcVertical') {
    // 165 ft Inverted Discone (IDC) vertical: ~3.3 dBi nominal mid/upper-HF omni gain,
    // slight upper-band horizon sharpening on 15m-10m, and realistic taper near 80m/160m lower cone cutoff.
    const bandGainMap: Record<BandId, number> = {
      '10m': 3.6,
      '12m': 3.5,
      '15m': 3.5,
      '17m': 3.3,
      '20m': 3.3,
      '30m': 3.0,
      '40m': 3.0,
      '60m': 2.4,
      '80m': 2.4,
      '160m': 1.6,
    };
    const lowBandNoisePenalty = bandId === '160m' || bandId === '80m' ? -1.9 : bandId === '60m' || bandId === '40m' ? -1.5 : -1.2;
    return {
      forwardGainDbi: bandGainMap[bandId],
      frontToBackDb: 0,
      beamwidthDeg: 360,
      noiseRejectionDb: lowBandNoisePenalty,
    };
  }
  return {
    forwardGainDbi: ant.forwardGainDbi,
    frontToBackDb: ant.frontToBackDb,
    beamwidthDeg: ant.beamwidthDeg,
    noiseRejectionDb: ant.noiseRejectionDb,
  };
}

export function findBandForFrequency(freqHz: number): BandSpec {
  const exact = BANDS.find((b) => freqHz >= b.minHz && freqHz <= b.maxHz);
  if (exact) return exact;
  let closest = BANDS[4];
  let minDiff = Infinity;
  for (const band of BANDS) {
    const mid = (band.minHz + band.maxHz) / 2;
    const diff = Math.abs(freqHz - mid);
    if (diff < minDiff) {
      minDiff = diff;
      closest = band;
    }
  }
  return closest;
}

export function clampFrequencyToBand(freqHz: number, bandId: BandId): number {
  const band = getBandSpec(bandId);
  return Math.max(band.minHz, Math.min(band.maxHz, Math.round(freqHz)));
}

export function formatFrequencyMhz(freqHz: number): string {
  const mhz = Math.floor(freqHz / 1_000_000);
  const khz = Math.floor((freqHz % 1_000_000) / 1_000);
  const hz = Math.floor(freqHz % 1_000);
  return `${mhz}.${String(khz).padStart(3, '0')}.${String(hz).padStart(3, '0')}`;
}

export function normalizeAzimuth(deg: number): number {
  const wrapped = ((deg % 360) + 360) % 360;
  return Math.round(wrapped);
}

export function angularDiffDeg(a: number, b: number): number {
  const diff = Math.abs(normalizeAzimuth(a) - normalizeAzimuth(b));
  return diff > 180 ? 360 - diff : diff;
}

export function stepRotorToward(currentDeg: number, targetDeg: number, maxStepDeg: number): number {
  const cur = normalizeAzimuth(currentDeg);
  const tgt = normalizeAzimuth(targetDeg);
  let delta = tgt - cur;
  if (delta > 180) delta -= 360;
  if (delta < -180) delta += 360;
  if (Math.abs(delta) <= maxStepDeg) return tgt;
  return normalizeAzimuth(cur + Math.sign(delta) * maxStepDeg);
}

export function maidenheadFromLatLon(lat: number, lon: number): string {
  const safeLat = Number.isFinite(lat) ? lat : 0;
  const safeLon = Number.isFinite(lon) ? lon : 0;
  const adjLon = Math.max(-180, Math.min(179.9999, safeLon)) + 180;
  const adjLat = Math.max(-90, Math.min(89.9999, safeLat)) + 90;
  const fieldLon = String.fromCharCode(65 + Math.floor(adjLon / 20));
  const fieldLat = String.fromCharCode(65 + Math.floor(adjLat / 10));
  const sqLon = Math.floor((adjLon % 20) / 2);
  const sqLat = Math.floor(adjLat % 10);
  return `${fieldLon}${fieldLat}${sqLon}${sqLat}`;
}

/**
 * Decodes a 4-character (e.g. "JF96") or 6-character (e.g. "JF96db") Maidenhead grid locator
 * into the center latitude/longitude of that square/subsquare. Returns null if invalid.
 */
export function latLonFromMaidenhead(
  rawGrid: string
): { lat: number; lon: number; grid: string } | null {
  const clean = rawGrid.trim().toUpperCase();
  if (!/^[A-R]{2}[0-9]{2}([A-X]{2})?$/.test(clean)) {
    return null;
  }
  const fLon = clean.charCodeAt(0) - 65;
  const fLat = clean.charCodeAt(1) - 65;
  const sLon = Number(clean[2]);
  const sLat = Number(clean[3]);

  let lon = fLon * 20 + sLon * 2 - 180;
  let lat = fLat * 10 + sLat * 1 - 90;

  if (clean.length === 6) {
    const subLon = clean.charCodeAt(4) - 65;
    const subLat = clean.charCodeAt(5) - 65;
    lon += subLon * (2 / 24) + 1 / 24;
    lat += subLat * (1 / 24) + 0.5 / 24;
  } else {
    lon += 1.0;
    lat += 0.5;
  }

  return {
    lat: Number(Math.max(-89.9, Math.min(89.9, lat)).toFixed(4)),
    lon: Number(Math.max(-180, Math.min(180, lon)).toFixed(4)),
    grid: clean.slice(0, 4),
  };
}

const EARTH_RADIUS_KM = 6371;

export function haversineDistanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * EARTH_RADIUS_KM * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function calculateBearingDeg(from: { lat: number; lon: number }, to: { lat: number; lon: number }): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const lat1 = toRad(from.lat);
  const lat2 = toRad(to.lat);
  const dLon = toRad(to.lon - from.lon);
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return normalizeAzimuth(toDeg(Math.atan2(y, x)));
}

/**
 * Computes realistic takeoff-angle & band-efficiency modifier in dB for how real HF antennas
 * perform on NVIS short-hop vs long-haul DX paths.
 */
export function computeAntennaTakeoffBonusDb(
  antennaId: AntennaId,
  bandId: BandId,
  distanceKm: number
): number {
  const ant = getAntennaSpec(antennaId);
  const band = getBandSpec(bandId);
  const isShortHop = distanceKm < 900;
  const isLongDx = distanceKm >= 2500;

  if (ant.id === 'magloop') {
    // Small loops lose radiation efficiency sharply below 20m (14 MHz)
    const lowBandEffLoss = band.centerMhz < 10 ? -4.5 : band.centerMhz < 14 ? -2.0 : 0;
    return lowBandEffLoss + (isLongDx ? -0.8 : 0.6);
  }

  if (ant.id === 'quad5') {
    if (bandId === '40m') {
      if (isLongDx) return 1.6;
      if (isShortHop) return -1.0;
      return 0.3;
    }
    // Full-wave closed quad loops launch DX energy at a lower takeoff angle at moderate boom heights
    if (isLongDx) return 2.7;
    if (isShortHop && band.centerMhz <= 10.5) return -2.2;
    return 0.4;
  }

  if (ant.id === 'hexbeam') {
    const isTargetBand = ant.resonantBands.includes(bandId);
    if (!isTargetBand) return -2.5;
    if (bandId === '40m' || bandId === '30m') {
      // At typical 35-45 ft mast height (~0.25-0.35 wavelength on 40m/30m), Hexbeam launches versatile
      // mid-to-low angle skywave: strong regional/medium skip plus directional DX reach.
      if (isLongDx) return 1.4;
      if (isShortHop) return 1.2;
      return 0.9;
    }
    // On 20m-10m (~0.5-1.0 wavelength high), Hexbeam launches crisp low-angle DX energy cleanly.
    if (isLongDx) return 2.0;
    if (isShortHop) return -0.3;
    return 0.7;
  }

  if (ant.id === 'optibeam93') {
    const isTargetBand = ant.resonantBands.includes(bandId);
    if (!isTargetBand) return -3.0;
    // Mounted at ~40m AGL (~1.0λ on 40m, ~0.7λ on 60m, ~0.5λ on 80m):
    // strong low-angle intercontinental DX launch while preserving solid regional/medium-range skip.
    if (isLongDx) {
      return bandId === '40m' ? 2.9 : bandId === '60m' ? 2.6 : 2.4;
    }
    if (isShortHop) {
      return bandId === '80m' ? 0.8 : bandId === '60m' ? 0.4 : -0.4;
    }
    return 1.2;
  }

  if (ant.id.startsWith('dx')) {
    const isTargetBand = ant.resonantBands.includes(bandId);
    if (!isTargetBand) return -3.5;
    if (isLongDx) return 3.1;
    if (isShortHop && band.centerMhz <= 10.5) return -2.0;
    return 0.6;
  }

  if (ant.id === 'idcVertical') {
    // Inverted Discone vertical launches low-angle DX energy across 160m-10m with an overhead NVIS null.
    // On 12m/10m upper minor lobes lift slightly compared to mid-HF sweet spot.
    if (isLongDx) return band.centerMhz >= 24 ? 2.1 : 2.6;
    if (isShortHop && band.centerMhz <= 10.5) return -2.6;
    return 0.3;
  }

  if (ant.takeoffProfile === 'low-angle') {
    if (isLongDx) return 2.2;
    if (isShortHop && band.centerMhz <= 10.5) return -2.5; // Low-angle vertical struggles on NVIS 40/80m
    return 0;
  }

  if (ant.takeoffProfile === 'high-angle') {
    // Horizontal dipole shines at NVIS regional 40/80m contacts
    if (isShortHop && band.centerMhz <= 10.5) return 3.0;
    if (isLongDx) return -1.2;
    return 0.5;
  }

  return 0;
}

/**
 * Directional gain in dBi for an antenna oriented at `rotorHeadingDeg`
 * receiving or transmitting along `signalBearingDeg`.
 */
export function computeAntennaGainDb(
  antennaId: AntennaId,
  signalBearingDeg: number,
  rotorHeadingDeg: number,
  bandId: BandId
): number {
  const ant = getAntennaSpec(antennaId);
  const perf = getEffectiveAntennaBandPerformance(antennaId, bandId);
  const isResonant = ant.resonantBands.includes(bandId);
  const resonantBonus = isResonant
    ? 0
    : ant.id.startsWith('dx')
    ? -13.0
    : antennaId === 'optibeam93'
    ? -10.5
    : (antennaId === 'yagi5' || antennaId === 'quad5' || antennaId === 'hexbeam' || antennaId === 'steppir3') &&
      (bandId === '80m' || bandId === '160m')
    ? -11.5
    : -4.5;

  if (!ant.isDirectional) {
    return perf.forwardGainDbi + resonantBonus;
  }

  // Non-rotatable dipole keeps a fixed E/W broadside orientation unless rotated physically
  const effectiveHeading = ant.isRotatable ? rotorHeadingDeg : 90;
  let offAxis = angularDiffDeg(signalBearingDeg, effectiveHeading);
  if (ant.isBidirectional && offAxis > 90) {
    offAxis = 180 - offAxis;
  }

  const halfBeam = perf.beamwidthDeg / 2;
  if (ant.isBidirectional) {
    // Dipole / Magloop realistic figure-8 cos pattern with deep broadside/end null at 90 deg
    const rad = (offAxis * Math.PI) / 180;
    const minLobe = antennaId === 'magloop' ? 0.048 : 0.075; // ~26 dB null for magloop, ~22.5 dB for dipole
    const lobeFactor = Math.max(minLobe, Math.cos(rad));
    const attenuation = -20 * Math.log10(1 / lobeFactor);
    return perf.forwardGainDbi + attenuation + resonantBonus;
  }

  // Yagi / Quad / Hexbeam / OptiBeam / SteppIR realistic main lobe + side pattern + deep F/B rear rejection
  if (offAxis <= halfBeam) {
    const t = offAxis / halfBeam;
    return perf.forwardGainDbi - 3 * t * t + resonantBonus;
  }
  const backFraction = Math.min(1, (offAxis - halfBeam) / (180 - halfBeam));
  // Broadband G3TXQ Hexbeam and trap-free OptiBeam have clean cardioid/Yagi patterns with low side-lobe ripple
  const sideRippleAmp =
    antennaId === 'hexbeam' ? 0.35 : antennaId === 'optibeam93' ? 0.75 : antennaId === 'quad5' ? 0.9 : 1.4;
  const sideLobeRipple = Math.sin(backFraction * Math.PI * 2) * sideRippleAmp;
  const dropDb = Math.max(3, 3 + (perf.frontToBackDb - 3) * Math.pow(backFraction, 0.85) - sideLobeRipple);
  return perf.forwardGainDbi - dropDb + resonantBonus;
}

/**
 * Computes realistic VSWR from antenna band resonance, frequency detune away from band center,
 * and ATU matching factor (0 = bypassed/untuned, 1 = ATU matched within tuner range).
 */
export function computeSwr(
  antennaId: AntennaId,
  bandId: BandId,
  atuMatchFactor = 0,
  frequencyHz?: number
): number {
  const ant = getAntennaSpec(antennaId);
  const band = getBandSpec(bandId);
  const isResonant = ant.resonantBands.includes(bandId);

  let detunePenalty = 0;
  if (typeof frequencyHz === 'number' && Number.isFinite(frequencyHz)) {
    const centerHz = (band.minHz + band.maxHz) / 2;
    const halfSpan = Math.max(10_000, (band.maxHz - band.minHz) / 2);
    const fracFromCenter = Math.min(1.2, Math.abs(frequencyHz - centerHz) / halfSpan);
    // High-Q antennas (MagLoop) detune rapidly across the band unless capacitor-tuned (ATU)
    let qScale = ant.bandwidthPct <= 0.01 ? 2.4 : ant.bandwidthPct <= 0.03 ? 0.65 : 0.35;
    if (antennaId === 'quad5' && bandId === '40m') {
      // 40m full-wave quad loop spans 300 kHz (~4.2% BW), showing moderate band-edge rise
      qScale = 0.78;
    } else if (antennaId === 'hexbeam' && isResonant) {
      // G3TXQ broadband Hexbeam maintains flat <1.5:1 SWR across 20m-10m & 30m, with gentle rise at 40m edges
      qScale = bandId === '40m' ? 0.34 : 0.22;
    } else if (antennaId === 'optibeam93' && isResonant) {
      // Trap-free direct-coupled OptiBeam stays flat across 40m & 60m, with realistic higher-Q rise at 80m band edges
      qScale = bandId === '80m' ? 0.72 : bandId === '40m' ? 0.28 : 0.18;
    }
    detunePenalty = fracFromCenter * fracFromCenter * qScale;
  }

  // SteppIR motor-tunes physical element length for flat SWR across resonant bands
  if (antennaId === 'steppir3' && isResonant) {
    detunePenalty *= 0.15;
  }

  // Inverted Discone (IDC) geometry maintains flat multi-octave impedance across 160m-10m
  if (antennaId === 'idcVertical' && isResonant) {
    detunePenalty *= 0.22;
  }

  let resonantBase =
    antennaId === 'quad5'
      ? bandId === '40m'
        ? 1.24
        : 1.12
      : antennaId === 'hexbeam'
      ? bandId === '40m'
        ? 1.22
        : bandId === '30m'
        ? 1.18
        : 1.16
      : antennaId === 'optibeam93'
      ? bandId === '80m'
        ? 1.16
        : 1.12
      : ant.id.startsWith('dx')
      ? 1.10
      : 1.18;
  if (antennaId === 'idcVertical') {
    resonantBase =
      bandId === '160m'
        ? 1.48
        : bandId === '80m' || bandId === '60m'
        ? 1.32
        : bandId === '10m'
        ? 1.26
        : 1.19;
  }
  const baseSwr = isResonant ? resonantBase + detunePenalty : 3.9 + detunePenalty * 0.6;

  let mismatchPenalty = 0;
  if (!isResonant) {
    if (ant.id.startsWith('dx')) {
      const targetBand = getBandSpec(ant.resonantBands[0]);
      const ratio = Math.max(targetBand.centerMhz / band.centerMhz, band.centerMhz / targetBand.centerMhz);
      mismatchPenalty = Math.min(5.2, 1.4 + (ratio - 1) * 1.45);
    } else if (antennaId === 'optibeam93') {
      mismatchPenalty = bandId === '160m' ? 3.2 : 2.6;
    } else if (
      (antennaId === 'yagi5' || antennaId === 'quad5' || antennaId === 'hexbeam' || antennaId === 'steppir3') &&
      (bandId === '80m' || bandId === '160m')
    ) {
      mismatchPenalty =
        antennaId === 'quad5' ? 3.4 : antennaId === 'yagi5' ? 3.1 : antennaId === 'hexbeam' ? 3.0 : 2.8;
    } else if (antennaId === 'vertical' && bandId === '160m') {
      mismatchPenalty = 2.2;
    }
  }

  const rawSwr = baseSwr + mismatchPenalty;
  // Real internal ATU matches moderate SWR (up to ~4:1) cleanly, while severe off-band mismatches stay > 1.6
  const maxReduction = rawSwr <= 4.3 ? 0.92 : Math.max(0.55, 0.92 - (rawSwr - 4.3) * 0.085);
  const clampedAtu = Math.max(0, Math.min(maxReduction, atuMatchFactor));
  const matchedSwr = 1.0 + (rawSwr - 1.0) * (1 - clampedAtu);
  return Number(Math.max(1.05, Math.min(9.9, matchedSwr)).toFixed(2));
}

export const SWR_RED_THRESHOLD = 1.6;

/**
 * Computes realistic RF receive attenuation in dB from feedline/antenna impedance mismatch (VSWR),
 * combining return-loss reflection and standing-wave coax attenuation.
 */
export function computeSwrRxLossDb(swr?: number): number {
  if (typeof swr !== 'number' || !Number.isFinite(swr) || swr <= 1.15) {
    return 0;
  }
  const clamped = Math.max(1.0, Math.min(20, swr));
  const gamma = (clamped - 1) / (clamped + 1);
  const reflectionLossDb = -10 * Math.log10(Math.max(0.05, 1 - gamma * gamma));
  const coaxStandingWaveLossDb = Math.max(0, clamped - 1.15) * 0.45;
  return Number(Math.min(14, reflectionLossDb + coaxStandingWaveLossDb).toFixed(2));
}

export function isSwrHigh(swr: number): boolean {
  return Number.isFinite(swr) && swr > SWR_RED_THRESHOLD;
}

export function computeTxFoldbackPower(requestedPowerW: number, swr: number): number {
  const clampedReq = Math.max(0.5, Math.min(MAX_TX_POWER_W, requestedPowerW));
  if (swr <= 1.5) return Number(clampedReq.toFixed(1));
  const foldback = Math.max(0.25, 1 - (swr - 1.5) * 0.16);
  return Number((clampedReq * foldback).toFixed(1));
}

export const MAX_PA_POWER_W = 500.0;
export const PA_SWR_TRIP_THRESHOLD = 2.0;
export type PaGainDb = 7 | 10; // +7 dB (5x) or +10 dB (10x)

export interface PowerAmpResult {
  outputPowerW: number;
  exciterPowerW: number;
  gainMultiplier: number;
  paActive: boolean;
  paTripped: boolean;
}

/**
 * Models a compact desktop solid-state HF linear power amplifier driven by the transceiver exciter.
 * Trips safely into bypass if feedline SWR exceeds 2.0:1, protecting finals until ATU matches the load.
 */
export function computePowerAmpOutput(params: {
  exciterPowerW: number;
  swr: number;
  paEnabled: boolean;
  gainDb: PaGainDb;
}): PowerAmpResult {
  const exciterPowerW = computeTxFoldbackPower(params.exciterPowerW, params.swr);
  const gainMultiplier = params.gainDb === 10 ? 10 : 5;

  if (!params.paEnabled) {
    return {
      outputPowerW: exciterPowerW,
      exciterPowerW,
      gainMultiplier,
      paActive: false,
      paTripped: false,
    };
  }

  if (!Number.isFinite(params.swr) || params.swr > PA_SWR_TRIP_THRESHOLD) {
    return {
      outputPowerW: exciterPowerW,
      exciterPowerW,
      gainMultiplier,
      paActive: false,
      paTripped: true,
    };
  }

  const rawAmplified = Math.min(MAX_PA_POWER_W, Math.max(0.5, params.exciterPowerW) * gainMultiplier);
  const swrFoldback = params.swr <= 1.5 ? 1 : Math.max(0.6, 1 - (params.swr - 1.5) * 0.25);
  return {
    outputPowerW: Number((rawAmplified * swrFoldback).toFixed(1)),
    exciterPowerW,
    gainMultiplier,
    paActive: true,
    paTripped: false,
  };
}

export function getDayOfYearUtc(nowMs = Date.now()): number {
  const d = new Date(nowMs);
  const startOfYear = Date.UTC(d.getUTCFullYear(), 0, 0);
  return Math.max(1, Math.min(366, Math.floor((nowMs - startOfYear) / 86_400_000)));
}

export function getSolarDeclinationDeg(nowMs = Date.now()): number {
  const doy = getDayOfYearUtc(nowMs);
  return Number((-23.44 * Math.cos(((2 * Math.PI) / 365) * (doy + 10))).toFixed(2));
}

export function getSubsolarPoint(utcHour: number, timestampMs = Date.now()): { lat: number; lon: number } {
  const safeTs = Number.isFinite(timestampMs) ? timestampMs : Date.now();
  const safeUtcHour = Number.isFinite(utcHour)
    ? utcHour
    : new Date(safeTs).getUTCHours() + new Date(safeTs).getUTCMinutes() / 60;
  const rawLon = (12 - safeUtcHour) * 15;
  const wrappedLon = ((((rawLon + 180) % 360) + 360) % 360) - 180;
  return {
    lat: getSolarDeclinationDeg(safeTs),
    lon: Number(wrappedLon.toFixed(2)),
  };
}

export interface GreyLineGeometry {
  subsolarLat: number;
  subsolarLon: number;
  points: Array<{ lon: number; lat: number }>;
  terminatorPathD: string;
  nightPolygonD: string;
}

/**
 * Computes the astronomical grey-line solar terminator curve and night-hemisphere polygon
 * in equirectangular 0..360 x 0..180 SVG coordinates for any UTC hour and seasonal date.
 */
export function computeGreyLineTerminator(
  utcHour: number,
  timestampMs = Date.now()
): GreyLineGeometry {
  const subsolar = getSubsolarPoint(utcHour, timestampMs);
  // Avoid tan(0) singularity right on equinoxes while keeping 89.9° vertical precision
  const effDeclDeg = Math.abs(subsolar.lat) < 0.12 ? (subsolar.lat >= 0 ? 0.12 : -0.12) : subsolar.lat;
  const tanDecl = Math.tan((effDeclDeg * Math.PI) / 180);
  const subLonRad = (subsolar.lon * Math.PI) / 180;

  const points: Array<{ lon: number; lat: number }> = [];
  const svgPts: Array<{ x: number; y: number }> = [];

  for (let lon = -180; lon <= 180; lon += 4) {
    const dLonRad = (lon * Math.PI) / 180 - subLonRad;
    const latRad = Math.atan(-Math.cos(dLonRad) / tanDecl);
    const lat = (latRad * 180) / Math.PI;
    points.push({ lon, lat: Number(lat.toFixed(2)) });
    svgPts.push({
      x: ((lon + 180) / 360) * 360,
      y: ((90 - lat) / 180) * 180,
    });
  }

  const terminatorPathD = svgPts
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');

  // Northern summer (decl > 0): South Pole (y=180) is in night; Northern winter (decl < 0): North Pole (y=0) is in night
  const nightEdgeY = effDeclDeg >= 0 ? '180.0' : '0.0';
  const nightPolygonD = `${terminatorPathD} L 360.0 ${nightEdgeY} L 0.0 ${nightEdgeY} Z`;

  return {
    subsolarLat: subsolar.lat,
    subsolarLon: subsolar.lon,
    points,
    terminatorPathD,
    nightPolygonD,
  };
}

export function getMsUntilNextUtcHour(nowMs = Date.now()): number {
  const nextHourMs = (Math.floor(nowMs / 3_600_000) + 1) * 3_600_000;
  return Math.max(1_000, nextHourMs - nowMs);
}

export function getNextTopOfHourUtcLabel(nowMs = Date.now()): string {
  const nextHourMs = (Math.floor(nowMs / 3_600_000) + 1) * 3_600_000;
  const d = new Date(nextHourMs);
  return `${d.toISOString().slice(0, 13)}:00 UTC`.replace('T', ' ');
}

export function computeMufMhz(
  conditions: PropagationConditions,
  midLatAbs: number,
  lonDeg?: number
): number {
  const solarFactor = 9.5 + (conditions.sfi - 65) * 0.13;
  const safeUtcHour = Number.isFinite(conditions.utcHour) ? conditions.utcHour : 12;
  const localSolarHour =
    typeof lonDeg === 'number' && Number.isFinite(lonDeg)
      ? (((safeUtcHour + lonDeg / 15) % 24) + 24) % 24
      : safeUtcHour;
  const daytimeBoost = 1 + 0.32 * Math.cos(((localSolarHour - 13) / 12) * Math.PI);
  const stormDepression = Math.max(0.45, 1 - conditions.kIndex * 0.055);
  const latFactor = Math.max(0.7, 1.1 - midLatAbs * 0.004);
  return Number(Math.max(4.5, solarFactor * daytimeBoost * stormDepression * latFactor).toFixed(1));
}

export function computeBandNoiseDbm(
  bandId: BandId,
  conditions: PropagationConditions
): number {
  const band = getBandSpec(bandId);
  const bandNoiseBase = -124 + Math.max(0, (14 - band.centerMhz) * 1.15);
  const stormNoise = conditions.kIndex * 1.3 + (conditions.auroraActive ? 4 : 0);
  return Number((bandNoiseBase + stormNoise).toFixed(1));
}

function destinationPointFromQth(
  origin: { lat: number; lon: number },
  bearingDeg: number,
  distanceKm: number
): { lat: number; lon: number } {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const angDist = distanceKm / EARTH_RADIUS_KM;
  const brng = toRad(bearingDeg);
  const lat1 = toRad(origin.lat);
  const lon1 = toRad(origin.lon);

  const sinLat2 = Math.sin(lat1) * Math.cos(angDist) + Math.cos(lat1) * Math.sin(angDist) * Math.cos(brng);
  const lat2 = Math.asin(Math.max(-1, Math.min(1, sinLat2)));
  const lon2 =
    lon1 +
    Math.atan2(
      Math.sin(brng) * Math.sin(angDist) * Math.cos(lat1),
      Math.cos(angDist) - Math.sin(lat1) * Math.sin(lat2)
    );
  const wrappedLon = ((((toDeg(lon2) + 180) % 360) + 360) % 360) - 180;
  return {
    lat: Number(Math.max(-85, Math.min(85, toDeg(lat2))).toFixed(2)),
    lon: Number(wrappedLon.toFixed(2)),
  };
}

const BAND_PROBE_AZIMUTHS_DEG = [0, 45, 90, 135, 180, 225, 270, 315] as const;
const BAND_PROBE_RINGS = [
  { distKm: 1450, areaWeight: 1, esWeight: 2 },
  { distKm: 2450, areaWeight: 1, esWeight: 2 },
  { distKm: 4200, areaWeight: 2, esWeight: 2 },
  { distKm: 6800, areaWeight: 3, esWeight: 3 },
  { distKm: 9800, areaWeight: 3, esWeight: 3 },
] as const;

export function evaluateBandCondition(
  bandId: BandId,
  conditions: PropagationConditions,
  qth?: { lat: number; lon: number; grid?: string },
  options?: {
    powerW?: number;
    antennaId?: AntennaId;
    rotorHeadingDeg?: number;
    swr?: number;
  }
): {
  rating: 'Excellent' | 'Good' | 'Fair' | 'Poor' | 'Aurora';
  mufMhz: number;
  noiseDbm: number;
  reliabilityPct: number;
  dr2wSnrDb: number;
  dr2wColor: string;
  dr2wSUnit: string;
  dr2wModeHint: string;
} {
  const lat = qth?.lat ?? 32;
  const lon = qth?.lon ?? 0;
  const originQth: QthLocation = {
    lat,
    lon,
    grid: qth?.grid ?? maidenheadFromLatLon(lat, lon),
  };
  const noiseDbm = computeBandNoiseDbm(bandId, conditions);
  const powerW = options?.powerW ?? 100;
  const antSpec = options?.antennaId ? getAntennaSpec(options.antennaId) : null;
  const rotorHeadingDeg =
    typeof options?.rotorHeadingDeg === 'number' && Number.isFinite(options.rotorHeadingDeg)
      ? ((options.rotorHeadingDeg % 360) + 360) % 360
      : 0;
  const antennaOpts = options?.antennaId
    ? {
        antennaId: options.antennaId,
        rotorHeadingDeg,
        swr: options.swr,
      }
    : undefined;
  const isUnidirectional = Boolean(antSpec?.isDirectional && !antSpec.isBidirectional);
  const baseAzimuth = antSpec?.isRotatable && antSpec.isDirectional ? rotorHeadingDeg : 0;

  const allProbes: Array<{
    reliabilityPct: number;
    mufMhz: number;
    dr2wSnrDb: number;
    isAurora: boolean;
    circuitOpen: boolean;
    azOffset: number;
    distKm: number;
  }> = [];

  const hasEsMode = conditions.sporadicE && getBandSpec(bandId).centerMhz >= 14;

  for (const ring of BAND_PROBE_RINGS) {
    const copies = hasEsMode ? ring.esWeight : ring.areaWeight;
    for (const azOffset of BAND_PROBE_AZIMUTHS_DEG) {
      const az = (baseAzimuth + azOffset) % 360;
      const dest = destinationPointFromQth(originQth, az, ring.distKm);
      const ev = evaluateVoacapCoverageFromQth(
        originQth,
        dest.lat,
        dest.lon,
        bandId,
        conditions,
        powerW,
        antennaOpts
      );
      for (let w = 0; w < copies; w++) {
        allProbes.push({
          reliabilityPct: ev.reliabilityPct,
          mufMhz: ev.mufMhz,
          dr2wSnrDb: ev.dr2wSnrDb,
          isAurora: ev.rating === 'Aurora',
          circuitOpen: ev.circuitOpen,
          azOffset,
          distKm: ring.distKm,
        });
      }
    }
  }

  // Unidirectional antennas (Yagi, Hexbeam, Quad, OptiBeam) focus the operator's band selector
  // onto the aimed forward beam corridor (±45°), while omni/dipole antennas sample all 360° horizons.
  const activePool = isUnidirectional
    ? allProbes.filter((p) => p.azOffset === 0 || p.azOffset === 45 || p.azOffset === 315)
    : allProbes;

  const totalAur = allProbes.filter((p) => p.isAurora).length;
  const poolAur = activePool.filter((p) => p.isAurora).length;
  const poolOpen = activePool.filter((p) => p.circuitOpen).length;
  const aurFrac = totalAur / Math.max(1, allProbes.length);
  const poolAurFrac = poolAur / Math.max(1, activePool.length);
  const openFrac = poolOpen / Math.max(1, activePool.length);

  const isAurora =
    poolAurFrac >= 0.5 ||
    aurFrac >= 0.5 ||
    (conditions.auroraActive && conditions.kIndex >= 6 && aurFrac >= 0.20) ||
    (conditions.kIndex >= 6 && aurFrac >= 0.25 && openFrac < 0.35);

  // Paired sorting keeps reliability, MUF, and DR2W SNR locked to actual open skywave paths (and true horizon MUF when closed)
  const sorted = [...activePool].sort(
    (a, b) =>
      b.reliabilityPct - a.reliabilityPct ||
      b.dr2wSnrDb - a.dr2wSnrDb ||
      b.mufMhz - a.mufMhz
  );
  // If only local/regional paths (<= 2500 km) are open while 95%+ of global DX (>= 4000 km) is closed (midday D-layer),
  // broaden the slice so the band pill mirrors actual global DR2W map coverage rather than over-reporting short-hop NVIS as +50 dB.
  const openLongDxCount = activePool.filter((p) => p.circuitOpen && p.distKm >= 4000).length;
  const localOnlyNvisOpening =
    !hasEsMode && poolOpen > 0 && openFrac <= 0.32 && openLongDxCount <= Math.ceil(activePool.length * 0.04);
  const baseSliceFrac = isUnidirectional ? 0.35 : 0.22;
  const sliceFrac = localOnlyNvisOpening ? (isUnidirectional ? 0.50 : 0.38) : baseSliceFrac;
  const sliceCount = Math.max(4, Math.min(sorted.length, Math.round(sorted.length * sliceFrac)));
  const topSlice = sorted.slice(0, sliceCount);

  const topRel = topSlice.reduce((sum, p) => sum + p.reliabilityPct, 0) / topSlice.length;
  const representativeMuf = topSlice.reduce((sum, p) => sum + p.mufMhz, 0) / topSlice.length;
  const representativeDr2wSnr = topSlice.reduce((sum, p) => sum + p.dr2wSnrDb, 0) / topSlice.length;

  const reliabilityPct = Math.round(topRel);
  const dr2wSnrDb = isAurora ? Math.min(6, Math.round(representativeDr2wSnr)) : Math.round(representativeDr2wSnr);
  const rating: PropagationRating = isAurora
    ? 'Aurora'
    : reliabilityPct >= 80
    ? 'Excellent'
    : reliabilityPct >= 55
    ? 'Good'
    : reliabilityPct >= 25
    ? 'Fair'
    : 'Poor';

  return {
    rating,
    mufMhz: Number(representativeMuf.toFixed(1)),
    noiseDbm,
    reliabilityPct,
    dr2wSnrDb,
    dr2wColor: dr2wSnrToHexColor(dr2wSnrDb, isAurora),
    dr2wSUnit: dr2wSnrToSUnit(dr2wSnrDb, isAurora),
    dr2wModeHint: dr2wSnrToModeHint(dr2wSnrDb, isAurora),
  };
}

export type PropagationRating = 'Excellent' | 'Good' | 'Fair' | 'Poor' | 'Aurora';

export function getBandPropagationStyle(rating: PropagationRating): {
  short: string;
  text: string;
  cell: string;
  activeCell: string;
} {
  switch (rating) {
    case 'Excellent':
      return {
        short: 'EXC',
        text: 'text-emerald-300',
        cell: 'bg-emerald-500/18 border-emerald-400/55 text-emerald-300',
        activeCell: 'bg-emerald-500/35 border-emerald-300 text-white ring-1 ring-white/90 font-bold shadow-[0_0_8px_rgba(16,185,129,0.4)]',
      };
    case 'Good':
      return {
        short: 'GOOD',
        text: 'text-sky-300',
        cell: 'bg-sky-500/18 border-sky-400/55 text-sky-300',
        activeCell: 'bg-sky-500/35 border-sky-300 text-white ring-1 ring-white/90 font-bold shadow-[0_0_8px_rgba(56,189,248,0.4)]',
      };
    case 'Aurora':
      return {
        short: 'AUR',
        text: 'text-purple-300',
        cell: 'bg-purple-500/20 border-purple-400/60 text-purple-300',
        activeCell: 'bg-purple-500/38 border-purple-300 text-white ring-1 ring-white/90 font-bold shadow-[0_0_8px_rgba(192,132,252,0.45)]',
      };
    case 'Fair':
      return {
        short: 'FAIR',
        text: 'text-amber-300',
        cell: 'bg-amber-500/18 border-amber-400/55 text-amber-300',
        activeCell: 'bg-amber-500/35 border-amber-300 text-white ring-1 ring-white/90 font-bold shadow-[0_0_8px_rgba(251,191,36,0.4)]',
      };
    default:
      return {
        short: 'POOR',
        text: 'text-rose-300',
        cell: 'bg-rose-500/14 border-rose-500/45 text-rose-300',
        activeCell: 'bg-rose-500/32 border-rose-300 text-white ring-1 ring-white/90 font-bold shadow-[0_0_8px_rgba(244,63,94,0.4)]',
      };
  }
}

export function getLeftBandButtonClass(active: boolean): string {
  return active
    ? 'bg-black border-sky-400 text-sky-300 font-bold ring-1 ring-sky-400/70 shadow-[0_0_8px_rgba(56,189,248,0.3)]'
    : 'bg-black border-[#1f3045] text-slate-300 hover:border-sky-400/60 hover:text-white';
}

/**
 * DR2W DX Propagation (VOACAPL / ITU-R P.533) pseudo-color thermal SNR scale (0 dB -> 52+ dB).
 * Dark Navy Blue (0 dB closed/noise) -> Blue (10 dB) -> Cyan (18 dB) -> Green (26 dB)
 * -> Yellow (34 dB) -> Orange (41 dB) -> Red (47 dB) -> Dark Crimson Red (52+ dB strong DX).
 */
export const DR2W_SNR_STOPS: ReadonlyArray<{ snrDb: number; rgb: [number, number, number]; hex: string }> = [
  { snrDb: 0, rgb: [11, 29, 110], hex: '#0b1d6e' },
  { snrDb: 10, rgb: [29, 78, 216], hex: '#1d4ed8' },
  { snrDb: 18, rgb: [6, 182, 212], hex: '#06b6d4' },
  { snrDb: 26, rgb: [34, 197, 94], hex: '#22c55e' },
  { snrDb: 34, rgb: [234, 179, 8], hex: '#eab308' },
  { snrDb: 41, rgb: [249, 115, 22], hex: '#f97316' },
  { snrDb: 47, rgb: [239, 68, 68], hex: '#ef4444' },
  { snrDb: 52, rgb: [153, 27, 27], hex: '#991b1b' },
];

export const DR2W_AURORA_HEX = '#9333ea';

export const DR2W_COLORBAR_GRADIENT =
  'linear-gradient(90deg, #0b1d6e 0%, #1d4ed8 19%, #06b6d4 35%, #22c55e 50%, #eab308 65%, #f97316 79%, #ef4444 90%, #991b1b 100%)';

/**
 * Computes the DR2W / VOACAPL Area SNR (0..55 dB scale) from underlying VOACAP circuit
 * reliability, 2.7 kHz link SNR, and active circuit state.
 */
export function computeDr2wAreaSnrDb(params: {
  snrDb: number;
  reliabilityPct: number;
  circuitOpen: boolean;
  rating: PropagationRating;
}): number {
  const { snrDb, reliabilityPct, circuitOpen, rating } = params;
  if (rating === 'Aurora' || !circuitOpen || reliabilityPct < 18) {
    return Math.max(0, Math.min(8, Math.round(reliabilityPct * 0.42)));
  }
  const relBase = 10 + ((Math.min(99, reliabilityPct) - 18) / 81) * 38;
  const linkAdjustment = Math.max(-10, Math.min(12, (snrDb - 42) * 0.22));
  return Math.round(Math.max(0, Math.min(55, relBase + linkAdjustment)));
}

/**
 * Maps a DR2W SNR value (0..55 dB) to a smooth interpolated hex color on the classic
 * DR2W DX Propagation pseudo-color thermal spectrum (Dark Blue -> Cyan -> Green -> Yellow -> Red -> Dark Red).
 */
export function dr2wSnrToHexColor(dr2wSnrDb: number, isAurora = false): string {
  if (isAurora) return DR2W_AURORA_HEX;
  const clamped = Math.max(0, Math.min(52, Number.isFinite(dr2wSnrDb) ? dr2wSnrDb : 0));
  for (let i = 0; i < DR2W_SNR_STOPS.length - 1; i++) {
    const a = DR2W_SNR_STOPS[i];
    const b = DR2W_SNR_STOPS[i + 1];
    if (clamped >= a.snrDb && clamped <= b.snrDb) {
      const t = (clamped - a.snrDb) / Math.max(1, b.snrDb - a.snrDb);
      const r = Math.round(a.rgb[0] + (b.rgb[0] - a.rgb[0]) * t);
      const g = Math.round(a.rgb[1] + (b.rgb[1] - a.rgb[1]) * t);
      const bl = Math.round(a.rgb[2] + (b.rgb[2] - a.rgb[2]) * t);
      return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${bl.toString(16).padStart(2, '0')}`;
    }
  }
  return DR2W_SNR_STOPS[DR2W_SNR_STOPS.length - 1].hex;
}

export function dr2wSnrToSUnit(dr2wSnrDb: number, isAurora = false): string {
  if (isAurora) return 'AUR';
  if (dr2wSnrDb >= 50) return 'S9+20';
  if (dr2wSnrDb >= 44) return 'S9+10';
  if (dr2wSnrDb >= 38) return 'S9';
  if (dr2wSnrDb >= 31) return 'S7';
  if (dr2wSnrDb >= 24) return 'S5';
  if (dr2wSnrDb >= 16) return 'S3';
  if (dr2wSnrDb >= 9) return 'S1';
  return 'S0';
}

export function dr2wSnrToModeHint(dr2wSnrDb: number, isAurora = false): string {
  if (isAurora) return 'Aurora Blackout';
  if (dr2wSnrDb >= 32) return 'SSB / CW / FT8';
  if (dr2wSnrDb >= 20) return 'CW / FT8 / Weak SSB';
  if (dr2wSnrDb >= 10) return 'FT8 / CW Only';
  return 'Closed';
}

/**
 * DR2W-themed UI tokens for top-right band selectors, map badges, and regional cards,
 * strictly aligned with the DR2W 0..50+ dB thermal SNR map palette.
 */
export function getDr2wBandStyle(
  dr2wSnrDb: number,
  rating: PropagationRating
): {
  snrLabel: string;
  short: string;
  hex: string;
  text: string;
  cell: string;
  activeCell: string;
  badge: string;
} {
  const isAurora = rating === 'Aurora';
  const hex = dr2wSnrToHexColor(dr2wSnrDb, isAurora);
  const snrLabel = isAurora ? 'AUR' : `+${Math.max(0, Math.round(dr2wSnrDb))}dB`;

  if (isAurora) {
    return {
      snrLabel,
      short: 'AUR',
      hex,
      text: 'text-purple-300',
      cell: 'bg-purple-600/25 border-purple-400/65 text-purple-200',
      activeCell: 'bg-purple-600/45 border-purple-300 text-white ring-1 ring-white/90 font-bold shadow-[0_0_8px_rgba(147,51,234,0.5)]',
      badge: 'text-purple-200 border-purple-400/55 bg-purple-600/20',
    };
  }
  if (dr2wSnrDb >= 44) {
    return {
      snrLabel,
      short: 'DX++',
      hex,
      text: 'text-red-300',
      cell: 'bg-red-600/30 border-red-400/75 text-red-200',
      activeCell: 'bg-red-600/55 border-red-300 text-white ring-1 ring-white/90 font-bold shadow-[0_0_9px_rgba(239,68,68,0.55)]',
      badge: 'text-red-200 border-red-400/60 bg-red-600/22',
    };
  }
  if (dr2wSnrDb >= 35) {
    return {
      snrLabel,
      short: 'OPEN',
      hex,
      text: 'text-orange-300',
      cell: 'bg-orange-500/24 border-orange-400/65 text-orange-200',
      activeCell: 'bg-orange-500/45 border-orange-300 text-white ring-1 ring-white/90 font-bold shadow-[0_0_8px_rgba(249,115,22,0.5)]',
      badge: 'text-orange-200 border-orange-400/55 bg-orange-500/20',
    };
  }
  if (dr2wSnrDb >= 24) {
    return {
      snrLabel,
      short: 'FAIR',
      hex,
      text: 'text-emerald-300',
      cell: 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200',
      activeCell: 'bg-emerald-500/40 border-emerald-300 text-white ring-1 ring-white/90 font-bold shadow-[0_0_8px_rgba(34,197,94,0.45)]',
      badge: 'text-emerald-200 border-emerald-400/50 bg-emerald-500/18',
    };
  }
  if (dr2wSnrDb >= 12) {
    return {
      snrLabel,
      short: 'WEAK',
      hex,
      text: 'text-cyan-300',
      cell: 'bg-cyan-600/20 border-cyan-400/55 text-cyan-200',
      activeCell: 'bg-cyan-600/42 border-cyan-300 text-white ring-1 ring-white/90 font-bold shadow-[0_0_8px_rgba(6,182,212,0.45)]',
      badge: 'text-cyan-200 border-cyan-400/50 bg-cyan-600/18',
    };
  }
  return {
    snrLabel,
    short: 'CLOS',
    hex,
    text: 'text-blue-300',
    cell: 'bg-blue-900/35 border-blue-500/45 text-blue-300',
    activeCell: 'bg-blue-800/55 border-blue-300 text-white ring-1 ring-white/90 font-bold shadow-[0_0_8px_rgba(29,78,216,0.45)]',
    badge: 'text-blue-300 border-blue-500/45 bg-blue-900/30',
  };
}

/**
 * Official ITU-R P.371 / VOACAP linear approximation converting 10.7 cm Solar Flux (SFI)
 * to effective Smoothed Sunspot Number (SSN / R12).
 */
export function ssnFromSfi(sfi: number): number {
  const clamped = Math.max(63.7, Math.min(300, Number.isFinite(sfi) ? sfi : 120));
  return Math.round(Math.max(0, Math.min(260, (clamped - 63.7) / 0.728)));
}

/**
 * Checks whether a propagation snapshot belongs to a previous UTC hour
 * (or is older than 60 minutes) and must be refreshed.
 */
export function isPropagationSnapshotStale(
  conditions: PropagationConditions | null | undefined,
  nowMs = Date.now()
): boolean {
  if (!conditions || typeof conditions.timestampMs !== 'number' || !Number.isFinite(conditions.timestampMs)) {
    return true;
  }
  const snapHourBucket = Math.floor(conditions.timestampMs / 3_600_000);
  const currentHourBucket = Math.floor(nowMs / 3_600_000);
  return snapHourBucket !== currentHourBucket || nowMs - conditions.timestampMs >= 3_600_000;
}

export interface ParsedNoaaSwpcData {
  sfi?: number;
  ssn?: number;
  kIndex?: number;
  aIndex?: number;
  observedAtUtc?: string;
}

function parseTimestampMs(raw: unknown): number {
  if (typeof raw !== 'string' || !raw.trim()) return -Infinity;
  const trimmed = raw.trim();
  const normalized = /^\d{4}-\d{2}$/.test(trimmed)
    ? `${trimmed}-01T00:00:00Z`
    : trimmed.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(trimmed)
    ? trimmed
    : `${trimmed.replace(' ', 'T')}Z`;
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? parsed : -Infinity;
}

/**
 * Parses NOAA SWPC JSON feeds reliably regardless of sort direction
 * (f107_cm_flux.json is newest-first descending, planetary-k-index.json is oldest-first ascending).
 */
export function parseNoaaSwpcFeeds(feeds: {
  fluxData?: unknown;
  kpData?: unknown;
  solarCycleData?: unknown;
}): ParsedNoaaSwpcData {
  const out: ParsedNoaaSwpcData = {};
  let latestObsMs = -Infinity;

  // 1. 10.7 cm Solar Flux (F10.7 / SFI) — pick highest timestamp entry
  if (Array.isArray(feeds.fluxData) && feeds.fluxData.length > 0) {
    let bestTs = -Infinity;
    let bestFlux: number | undefined;
    for (const row of feeds.fluxData) {
      if (!row || typeof row !== 'object') continue;
      const rec = row as { flux?: number | string; time_tag?: string };
      const parsedFlux = Number(rec.flux);
      if (!Number.isFinite(parsedFlux) || parsedFlux < 60 || parsedFlux > 350) continue;
      const ts = parseTimestampMs(rec.time_tag);
      if (bestFlux === undefined || ts > bestTs) {
        bestTs = ts;
        bestFlux = parsedFlux;
      }
    }
    if (bestFlux !== undefined) {
      out.sfi = Math.round(bestFlux);
      if (bestTs > latestObsMs) latestObsMs = bestTs;
    }
  }

  // 2. Planetary K-index & Running A-index — supports both object rows and legacy array rows
  if (Array.isArray(feeds.kpData) && feeds.kpData.length > 0) {
    let bestTs = -Infinity;
    let bestKp: number | undefined;
    let bestA: number | undefined;
    for (const row of feeds.kpData) {
      if (Array.isArray(row)) {
        const parsedKp = Number(row[1]);
        const parsedA = Number(row[2]);
        if (!Number.isFinite(parsedKp) || parsedKp < 0 || parsedKp > 9) continue;
        const ts = parseTimestampMs(row[0]);
        if (bestKp === undefined || ts >= bestTs) {
          bestTs = ts;
          bestKp = parsedKp;
          if (Number.isFinite(parsedA) && parsedA >= 0) bestA = parsedA;
        }
      } else if (row && typeof row === 'object') {
        const obj = row as {
          time_tag?: string;
          Kp?: number | string;
          kp?: number | string;
          a_running?: number | string;
        };
        const parsedKp = Number(obj.Kp ?? obj.kp);
        const parsedA = Number(obj.a_running);
        if (!Number.isFinite(parsedKp) || parsedKp < 0 || parsedKp > 9) continue;
        const ts = parseTimestampMs(obj.time_tag);
        if (bestKp === undefined || ts >= bestTs) {
          bestTs = ts;
          bestKp = parsedKp;
          if (Number.isFinite(parsedA) && parsedA >= 0) bestA = parsedA;
        }
      }
    }
    if (bestKp !== undefined) {
      out.kIndex = Math.round(bestKp);
      if (bestA !== undefined) out.aIndex = Math.round(bestA);
      if (bestTs > latestObsMs) latestObsMs = bestTs;
    }
  }

  // 3. Observed Solar Cycle Indices (NOAA SSN for VOACAP R12)
  if (Array.isArray(feeds.solarCycleData) && feeds.solarCycleData.length > 0) {
    let bestTs = -Infinity;
    let bestSsn: number | undefined;
    for (const row of feeds.solarCycleData) {
      if (!row || typeof row !== 'object') continue;
      const rec = row as {
        'time-tag'?: string;
        time_tag?: string;
        smoothed_ssn?: number | string;
        observed_swpc_ssn?: number | string;
        ssn?: number | string;
      };
      const candidates = [rec.smoothed_ssn, rec.observed_swpc_ssn, rec.ssn]
        .map((v) => Number(v))
        .filter((v) => Number.isFinite(v) && v >= 0 && v <= 300);
      if (candidates.length === 0) continue;
      const ts = parseTimestampMs(rec['time-tag'] ?? rec.time_tag);
      if (bestSsn === undefined || ts >= bestTs) {
        bestTs = ts;
        bestSsn = candidates[0];
      }
    }
    if (bestSsn !== undefined) {
      out.ssn = Math.round(bestSsn);
    }
  }

  if (out.ssn === undefined && out.sfi !== undefined) {
    out.ssn = ssnFromSfi(out.sfi);
  }

  if (Number.isFinite(latestObsMs) && latestObsMs > 0) {
    out.observedAtUtc = `${new Date(latestObsMs).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  }

  return out;
}

/**
 * Generates an hourly VOACAP propagation snapshot synchronized to the current UTC hour,
 * blending live NOAA SWPC solar flux (F10.7), SSN (R12), & planetary K-index measurements.
 */
export function computeHourlyPropagationSnapshot(
  nowMs = Date.now(),
  liveSwpc?: { sfi?: number; ssn?: number; kIndex?: number; aIndex?: number; observedAtUtc?: string }
): PropagationConditions {
  const d = new Date(nowMs);
  const utcHour = d.getUTCHours() + d.getUTCMinutes() / 60;
  const hourBucket = Math.floor(nowMs / 3_600_000);
  const sfiWave = Math.round(145 + 18 * Math.sin(hourBucket * 0.41) + 9 * Math.cos(hourBucket * 0.17));
  const kWave = Math.max(1, Math.min(5, Math.round(2 + 1.2 * Math.sin(hourBucket * 0.63))));

  const hasLiveSfi = typeof liveSwpc?.sfi === 'number' && Number.isFinite(liveSwpc.sfi);
  const hasLiveK = typeof liveSwpc?.kIndex === 'number' && Number.isFinite(liveSwpc.kIndex);
  const hasLiveSsn = typeof liveSwpc?.ssn === 'number' && Number.isFinite(liveSwpc.ssn);

  const sfi = Math.round(
    Math.max(65, Math.min(250, hasLiveSfi ? (liveSwpc!.sfi as number) : sfiWave))
  );
  // Blend live daily SFI-derived SSN with observed monthly SSN so VOACAP reflects hourly solar activity
  const ssnFromDailySfi = ssnFromSfi(sfi);
  const ssn = hasLiveSsn
    ? Math.round(Math.max(0, Math.min(260, (liveSwpc!.ssn as number) * 0.65 + ssnFromDailySfi * 0.35)))
    : ssnFromDailySfi;
  const kIndex = Math.round(
    Math.max(0, Math.min(9, hasLiveK ? (liveSwpc!.kIndex as number) : kWave))
  );
  const aIndex =
    typeof liveSwpc?.aIndex === 'number' && Number.isFinite(liveSwpc.aIndex)
      ? Math.round(Math.max(0, Math.min(400, liveSwpc.aIndex)))
      : Math.round(Math.pow(2, kIndex * 0.8) * 2.5);

  const stamp = `${d.toISOString().slice(0, 13)}:00 UTC`.replace('T', ' ');
  return {
    sfi,
    ssn,
    kIndex,
    aIndex,
    auroraActive: kIndex >= 5,
    sporadicE: kIndex <= 2 && (sfi >= 175 || (sfi >= 145 && hourBucket % 6 === 0)),
    greylineBoost: true,
    utcHour: Number(utcHour.toFixed(2)),
    presetName: hasLiveSfi || hasLiveK ? 'DR2W NOAA Live' : 'DR2W Hourly Solar',
    lastUpdatedUtc: stamp,
    nextUpdateUtc: getNextTopOfHourUtcLabel(nowMs),
    observedAtUtc: liveSwpc?.observedAtUtc,
    sourceLabel: hasLiveSfi || hasLiveK ? 'NOAA SWPC Hourly' : 'Hourly Solar Model',
    timestampMs: nowMs,
  };
}

/**
 * Advances `utcHour` and `timestampMs` in real time when running on a live hourly/NOAA
 * DR2W propagation feed, while leaving manual presets (`Solar Max Opening`,
 * `Quiet Low-Band Night`, `Aurora Storm`, `Balanced DX`, `Custom`) and Operator Overrides intact.
 */
export function syncLivePropagationClock(
  conditions: PropagationConditions,
  nowMs = Date.now()
): PropagationConditions {
  const isLiveFeed =
    conditions.sourceLabel !== 'Operator Override' &&
    (conditions.presetName === 'DR2W Live' ||
      conditions.presetName === 'DR2W NOAA Live' ||
      conditions.presetName === 'DR2W Hourly Solar' ||
      conditions.presetName === 'Hourly Solar Live');
  if (!isLiveFeed) {
    return conditions;
  }
  const d = new Date(nowMs);
  // If the operator scrubbed UTC hour to inspect another published DR2W hour, keep that hour pinned
  if (
    conditions.dr2wDataset &&
    conditions.dr2wDataset.utcHour !== d.getUTCHours()
  ) {
    return conditions;
  }
  const nextUtcHour = Number((d.getUTCHours() + d.getUTCMinutes() / 60).toFixed(2));
  const sameHour = Number.isFinite(conditions.utcHour) && Math.abs(conditions.utcHour - nextUtcHour) < 0.01;
  const sameTs = typeof conditions.timestampMs === 'number' && Math.abs(nowMs - conditions.timestampMs) < 30_000;
  if (sameHour && sameTs) {
    return conditions;
  }
  return {
    ...conditions,
    utcHour: nextUtcHour,
    timestampMs: nowMs,
  };
}

/**
 * Computes solar illumination cosine at (lat, lon) for a given UTC hour & seasonal date.
 * Positive => daylight, near zero => greyline twilight, negative => night.
 */
export function computeSolarZenithCos(
  latDeg: number,
  lonDeg: number,
  utcHour: number,
  timestampMs = Date.now()
): number {
  const subsolar = getSubsolarPoint(utcHour, timestampMs);
  const toRad = (d: number) => (d * Math.PI) / 180;
  const lat1 = toRad(latDeg);
  const lat2 = toRad(subsolar.lat);
  const dLon = toRad(lonDeg - subsolar.lon);
  return Math.sin(lat1) * Math.sin(lat2) + Math.cos(lat1) * Math.cos(lat2) * Math.cos(dLon);
}

/**
 * Evaluates regional HF propagation quality at a geographic coordinate using the unified
 * DR2W / VOACAP ITU-R P.533 model (foF2, M(2400)F2 MUF/FOT/HPF, Chapman D-layer LUF,
 * Sporadic-E, Greyline ducting, and auroral oval).
 */
export function evaluateGlobalPropagationCell(
  lat: number,
  lon: number,
  bandId: BandId,
  conditions: PropagationConditions
): { rating: PropagationRating; mufMhz: number; isDaylight: boolean; solarZenithCos: number } {
  const band = getBandSpec(bandId);
  const solarZenithCos = computeSolarZenithCos(lat, lon, conditions.utcHour, conditions.timestampMs);
  const isDaylight = solarZenithCos > 0.05;
  const isGreyline = Math.abs(solarZenithCos) <= 0.22;
  const absLat = Math.abs(lat);
  const solarDeclDeg = getSolarDeclinationDeg(conditions.timestampMs);
  const ssn =
    typeof conditions.ssn === 'number' && Number.isFinite(conditions.ssn)
      ? Math.round(conditions.ssn)
      : ssnFromSfi(conditions.sfi);

  // Unified VOACAP F2 MUF for a standard 2400 km regional 1F2 skip
  const mufMhz = Number(
    computeVoacapControlPointMuf(
      absLat,
      solarZenithCos,
      2400,
      conditions.sfi,
      ssn,
      conditions.kIndex,
      lat,
      solarDeclDeg
    ).toFixed(1)
  );
  const fotMhz = mufMhz * 0.85;
  const hpfMhz = mufMhz * 1.15;

  // Polar auroral oval absorption & flutter (aligned identically with evaluateVoacapPath)
  const auroraLatThreshold = conditions.kIndex >= 7 ? 51 : conditions.kIndex >= 6 ? 55 : 58;
  const polarStorm = absLat >= auroraLatThreshold && (conditions.auroraActive || conditions.kIndex >= 6);
  if (polarStorm) {
    return { rating: 'Aurora', mufMhz, isDaylight, solarZenithCos };
  }

  // Chapman D-layer LUF absorption for standard 100W 1-hop regional geometry
  const sunlitFactor = solarZenithCos > 0.04 ? Math.pow(solarZenithCos, 0.58) : 0;
  const lufMhz =
    1.5 +
    sunlitFactor * (4.1 + Math.max(0, conditions.sfi - 70) * 0.018) * 1.18 +
    conditions.kIndex * 0.42 -
    0.8;

  let rel = 88;
  if (band.centerMhz > hpfMhz) {
    if (conditions.sporadicE && absLat <= 62 && band.centerMhz >= 14) {
      rel = Math.max(46, Math.round(78 - conditions.kIndex * 4.5));
    } else {
      const overRatio = (band.centerMhz - mufMhz) / Math.max(2, mufMhz);
      rel = Math.max(2, Math.round(24 - overRatio * 88 - conditions.kIndex * 4));
    }
  } else if (band.centerMhz > fotMhz) {
    const frac = (band.centerMhz - fotMhz) / Math.max(0.5, hpfMhz - fotMhz);
    rel = Math.round(88 - frac * 52 - conditions.kIndex * 4);
  }

  const dLayerBlocked = band.centerMhz < lufMhz;
  if (dLayerBlocked) {
    rel = Math.max(2, Math.round(rel - (lufMhz - band.centerMhz) * 48));
  }

  if (
    conditions.greylineBoost &&
    isGreyline &&
    solarZenithCos < 0.32 &&
    !dLayerBlocked &&
    conditions.kIndex <= 4 &&
    band.centerMhz <= hpfMhz
  ) {
    rel = Math.min(99, rel + 12);
  }

  if (conditions.kIndex >= 5) {
    rel = Math.max(5, rel - (conditions.kIndex - 4) * 14);
  }

  const rating: PropagationRating =
    rel >= 80 ? 'Excellent' : rel >= 55 ? 'Good' : rel >= 25 ? 'Fair' : 'Poor';
  return { rating, mufMhz, isDaylight, solarZenithCos };
}

export interface WorldPropagationRegionSpec {
  id: string;
  name: string;
  shortName: string;
  lat: number;
  lon: number;
}

export const WORLD_PROPAGATION_REGIONS: WorldPropagationRegionSpec[] = [
  { id: 'na', name: 'North America', shortName: 'N. Amer', lat: 40, lon: -100 },
  { id: 'sa', name: 'South America', shortName: 'S. Amer', lat: -15, lon: -60 },
  { id: 'eu', name: 'Europe', shortName: 'Europe', lat: 50, lon: 10 },
  { id: 'af', name: 'Africa', shortName: 'Africa', lat: 5, lon: 20 },
  { id: 'as', name: 'Asia', shortName: 'Asia', lat: 38, lon: 98 },
  { id: 'oc', name: 'Oceania / VK', shortName: 'Oceania', lat: -25, lon: 138 },
  { id: 'polar', name: 'Polar / Arctic', shortName: 'Polar', lat: 68, lon: 15 },
];

export interface WorldRegionPropagationSummary extends WorldPropagationRegionSpec {
  solarPhase: 'Day' | 'Greyline' | 'Night';
  localMufMhz: number;
  bands: Record<BandId, PropagationRating>;
}

/**
 * Evaluates hourly propagation conditions across all major regions of the whole world
 * and every HF amateur band (10m through 160m).
 */
export function evaluateAllWorldRegions(
  conditions: PropagationConditions
): WorldRegionPropagationSummary[] {
  const liveDr2w = isLiveDr2wActive(conditions);
  return WORLD_PROPAGATION_REGIONS.map((region) => {
    const sample20m = evaluateGlobalPropagationCell(region.lat, region.lon, '20m', conditions);
    const solarPhase: 'Day' | 'Greyline' | 'Night' =
      Math.abs(sample20m.solarZenithCos) <= 0.22
        ? 'Greyline'
        : sample20m.solarZenithCos > 0.22
        ? 'Day'
        : 'Night';

    const bands = {} as Record<BandId, PropagationRating>;
    for (const band of BANDS) {
      if (liveDr2w) {
        const snrDb = sampleDr2wGridSnrDb(conditions.dr2wDataset?.bands[band.id], region.lat, region.lon);
        bands[band.id] =
          snrDb >= 40 ? 'Excellent' : snrDb >= 28 ? 'Good' : snrDb >= 14 ? 'Fair' : 'Poor';
      } else {
        bands[band.id] = evaluateGlobalPropagationCell(region.lat, region.lon, band.id, conditions).rating;
      }
    }

    return {
      ...region,
      solarPhase,
      localMufMhz: sample20m.mufMhz,
      bands,
    };
  });
}

export function computePropagationPathLossDb(
  bandId: BandId,
  distanceKm: number,
  txQth: QthLocation,
  rxQth: QthLocation,
  conditions: PropagationConditions
): { pathLossDb: number; auroraFlutter: number } {
  const band = getBandSpec(bandId);
  const safeDist = Math.max(25, distanceKm);
  const hops = Math.max(1, Math.min(5, Math.ceil(safeDist / 3800)));

  // Evaluate along true spherical great-circle control points (fixes antimeridian / trans-Pacific wrap)
  let bottleneckMuf = 99;
  let sumSunlitCos = 0;
  let maxAbsLat = Math.max(Math.abs(txQth.lat), Math.abs(rxQth.lat));
  let crossesTerminator = false;
  const solarDeclDeg = getSolarDeclinationDeg(conditions.timestampMs);

  const ssn = typeof conditions.ssn === 'number' && Number.isFinite(conditions.ssn)
    ? conditions.ssn
    : ssnFromSfi(conditions.sfi);

  for (let h = 0; h < hops; h++) {
    const pt = interpolateGreatCirclePoint(txQth, rxQth, (h + 0.5) / hops);
    const solarCos = computeSolarZenithCos(pt.lat, pt.lon, conditions.utcHour, conditions.timestampMs);
    const absLat = Math.abs(pt.lat);
    maxAbsLat = Math.max(maxAbsLat, absLat);
    if (solarCos > 0) sumSunlitCos += solarCos;
    if (Math.abs(solarCos) <= 0.24) crossesTerminator = true;

    const hopMuf = computeVoacapControlPointMuf(
      absLat,
      solarCos,
      safeDist / hops,
      conditions.sfi,
      ssn,
      conditions.kIndex,
      pt.lat,
      solarDeclDeg
    );
    bottleneckMuf = Math.min(bottleneckMuf, hopMuf);
  }

  const txSolarCos = computeSolarZenithCos(txQth.lat, txQth.lon, conditions.utcHour, conditions.timestampMs);
  const rxSolarCos = computeSolarZenithCos(rxQth.lat, rxQth.lon, conditions.utcHour, conditions.timestampMs);
  if (Math.abs(txSolarCos) <= 0.24 || Math.abs(rxSolarCos) <= 0.24) crossesTerminator = true;

  // ITU-R P.533 / VOACAP basic free-space + multi-hop ground reflection loss
  const fspl = 32.45 + 20 * Math.log10(band.centerMhz) + 20 * Math.log10(safeDist);
  const groundReflectionLossDb = (hops - 1) * 2.1;
  let loss = fspl * 0.72 + groundReflectionLossDb;

  // Above-MUF ionospheric penetration / scatter loss (1Es E-layer reflection bypasses F2 MUF)
  const isSporadicEPath =
    conditions.sporadicE &&
    safeDist >= 450 &&
    safeDist <= 2600 &&
    band.centerMhz >= 14 &&
    maxAbsLat <= 62;
  if (band.centerMhz > bottleneckMuf) {
    if (isSporadicEPath) {
      const distOffPeak = Math.abs(safeDist - 1450) / 1050;
      loss += 4.5 + distOffPeak * 9.0;
    } else {
      const excessMhz = band.centerMhz - bottleneckMuf;
      loss += Math.max(0, excessMhz * 5.8);
    }
  }

  // Non-deviative D-layer absorption proportional to cos(chi)^0.55 / (f + f_H)^2 across sunlit skywave hops
  // (also includes local endpoint sunlit D-layer entry/exit overhead when tx or rx is past greyline daylight)
  const meanSunlit = sumSunlitCos / hops;
  const endpointSunlit = Math.max(0, txSolarCos - 0.06, rxSolarCos - 0.06);
  const pathSunlit = Math.max(meanSunlit, endpointSunlit * 0.45);
  if (pathSunlit > 0.05 && band.centerMhz < 14.5 && safeDist > 220) {
    const gyroMhz = 1.4;
    const dLayerCoeff = (1 + 0.0037 * ssn) * Math.pow(pathSunlit, 0.55) * hops;
    const freqFactor = 1 / Math.pow((band.centerMhz + gyroMhz) / 5.5, 2.0);
    const absorptionDb = Math.min(72, dLayerCoeff * freqFactor * 16.0);
    loss += absorptionDb;
  }

  // Geomagnetic & auroral absorption penalty
  const stormPenalty = conditions.kIndex * (maxAbsLat > 52 ? 3.4 : 1.7);
  loss += stormPenalty;

  // Greyline dawn/dusk ducting relief only when path genuinely crosses twilight (not midday D-layer sun)
  const greylineBonus =
    conditions.greylineBoost && crossesTerminator && meanSunlit < 0.42 && conditions.kIndex <= 4 ? -6.5 : 0;
  loss += greylineBonus;

  const auroraFlutter = conditions.auroraActive
    ? Math.min(1, 0.35 + conditions.kIndex * 0.07 + (maxAbsLat > 50 ? 0.22 : 0))
    : Math.max(0, (conditions.kIndex - 4) * 0.08);

  return {
    pathLossDb: Number(Math.max(48, loss).toFixed(1)),
    auroraFlutter: Number(auroraFlutter.toFixed(2)),
  };
}

export const MIN_S_METER_DB_PER_STEP = 2;
export const DEFAULT_S_METER_DB_PER_STEP = 6;
export const MAX_S_METER_DB_PER_STEP = 12;
export const S_METER_S9_REF_DBM = -73;

export function clampSMeterDbPerStep(dbPerStep?: number): number {
  if (typeof dbPerStep !== 'number' || !Number.isFinite(dbPerStep)) {
    return DEFAULT_S_METER_DB_PER_STEP;
  }
  return Number(Math.max(MIN_S_METER_DB_PER_STEP, Math.min(MAX_S_METER_DB_PER_STEP, dbPerStep)).toFixed(1));
}

export function getSMeterS1ThresholdDbm(dbPerStep = DEFAULT_S_METER_DB_PER_STEP): number {
  const step = clampSMeterDbPerStep(dbPerStep);
  return Number((S_METER_S9_REF_DBM - 8 * step).toFixed(1));
}

export function dbmToSMeterText(dbm: number, dbPerStep = DEFAULT_S_METER_DB_PER_STEP): string {
  const step = clampSMeterDbPerStep(dbPerStep);
  if (dbm >= S_METER_S9_REF_DBM) {
    const over = Math.round(dbm - S_METER_S9_REF_DBM);
    if (over < 5) return 'S9';
    return `S9+${Math.min(60, over)}`;
  }
  const sUnit = Math.max(1, Math.min(9, Math.round(9 - (S_METER_S9_REF_DBM - dbm) / step)));
  return `S${sUnit}`;
}

export function dbmToNormalizedMeter(dbm: number, dbPerStep = DEFAULT_S_METER_DB_PER_STEP): number {
  const step = clampSMeterDbPerStep(dbPerStep);
  const floorDbm = S_METER_S9_REF_DBM - 9 * step;
  if (dbm <= floorDbm) return 0.04;
  if (dbm <= S_METER_S9_REF_DBM) {
    return 0.04 + ((dbm - floorDbm) / (9 * step)) * 0.56;
  }
  return Math.min(1, 0.6 + ((dbm - S_METER_S9_REF_DBM) / 60) * 0.4);
}

/**
 * Models realistic RF/S-meter deflection while transmitting across phone, CW, and digital modes,
 * scaling with delivered TX power (including SWR foldback) and live speech/keying/FSK envelopes.
 */
export function computeTxSMeterReading(params: {
  mode: RadioMode;
  deliveredPowerW: number;
  maxPowerW?: number;
  micRms: number;
  micEnabled: boolean;
  compressionPct: number;
  keyDown?: boolean;
  toneFreqHz?: number;
  isTuningAtu?: boolean;
  timeSec: number;
  sMeterDbPerStep?: number;
}): { dbm: number; text: string; normalized: number } {
  const maxW = Math.max(1, params.maxPowerW ?? MAX_TX_POWER_W);
  const powerRatio = Math.max(0.05, Math.min(1, params.deliveredPowerW / maxW));
  const powerFactor = 0.18 + 0.82 * Math.pow(powerRatio, 0.55);
  const t = params.timeSec;

  let envelope = 0.5;
  if (params.isTuningAtu) {
    // ATU relay & matching impedance sweep produces rhythmic SWR/RF swings
    envelope = 0.55 + 0.22 * Math.sin(t * 14) + 0.09 * Math.cos(t * 23);
  } else if (params.mode === 'CW') {
    envelope = params.keyDown === false ? 0.06 : 0.86 + 0.025 * Math.sin(t * 11);
  } else if (params.mode === 'RTTY') {
    envelope = (params.keyDown === false ? 0.77 : 0.85) + 0.025 * Math.sin(t * 29);
  } else if (params.mode === 'FT8' || params.mode === 'DIGITAL') {
    const toneRipple = params.toneFreqHz ? ((params.toneFreqHz % 50) / 50) * 0.03 : 0;
    envelope = 0.82 + 0.03 * Math.sin(t * 18) + toneRipple;
  } else if (params.mode === 'SSTV') {
    envelope = 0.76 + 0.10 * Math.sin(t * 9.5) + 0.04 * Math.cos(t * 23);
  } else if (params.mode === 'FM') {
    envelope = 0.84 + 0.012 * Math.sin(t * 8);
  } else if (params.mode === 'AM') {
    const compBoost = 1 + (params.compressionPct / 100) * 0.28;
    const modPeak =
      params.micEnabled && params.micRms > 0.012
        ? Math.min(0.42, Math.pow(params.micRms * 2.8, 0.75) * 0.42 * compBoost)
        : !params.micEnabled
        ? 0.22 * Math.abs(Math.sin(t * 5.2)) + 0.08 * Math.sin(t * 13.1)
        : 0.04 * Math.abs(Math.sin(t * 4.5));
    envelope = 0.52 + modPeak;
  } else {
    // USB / LSB single-sideband suppressed carrier: follows live voice RMS + speech compression
    const compBoost = 1 + (params.compressionPct / 100) * 0.35;
    if (params.micEnabled && params.micRms > 0.012) {
      const speech = Math.min(1, Math.pow(params.micRms * 3.6, 0.72) * compBoost);
      envelope = 0.2 + 0.76 * speech;
    } else if (!params.micEnabled) {
      // Natural syllabic SSB TX modulation cadence when keying PTT without an active microphone
      const cadence =
        0.52 +
        0.24 * Math.abs(Math.sin(t * 4.8)) +
        0.12 * Math.sin(t * 11.7) +
        0.06 * Math.cos(t * 19.3);
      envelope = Math.max(0.24, Math.min(0.94, cadence * (0.9 + (compBoost - 1) * 0.25)));
    } else {
      // Active mic at quiet room level: distinct PTT bias kick with light breath/room shimmer
      envelope = 0.32 + 0.06 * Math.abs(Math.sin(t * 4.2)) + 0.03 * Math.sin(t * 11);
    }
  }

  const clampedEnv = Math.max(0, Math.min(1, envelope));
  const dbm = Number((-114 + clampedEnv * powerFactor * 68).toFixed(1));
  return {
    dbm,
    text: dbmToSMeterText(dbm, params.sMeterDbPerStep),
    normalized: dbmToNormalizedMeter(dbm, params.sMeterDbPerStep),
  };
}

/**
 * Models realistic live RX RF/S-meter deflection on receive, including:
 * - Dynamic SSB voice envelope modulation driven by live incoming/AI voice audio RMS
 *   (with natural syllabic cadence fallback while audio is muted or buffering),
 * - Ionospheric QSB fading & aurora flutter scaled by VOACAP path reliability,
 * - Smooth passband IF skirt rolloff when tuning slightly off-center of an active signal,
 * - Front-end RF Gain attenuation and gentle band QRN noise-floor ripple when idle/closed.
 */
export function computeRxSMeterReading(params: {
  noiseFloorDbm: number;
  signalDbm: number | null;
  hasSignal: boolean;
  isVoiceSignal?: boolean;
  voiceEnvelope?: number | null; // 0..1 instantaneous pre-AGC speech level
  freqOffsetHz?: number;
  filterWidthKhz?: number;
  reliabilityPct?: number;
  auroraFlutter?: number;
  rfGainPct?: number;
  timeSec: number;
  sMeterDbPerStep?: number;
}): { dbm: number; text: string; normalized: number } {
  const t = params.timeSec;
  const rfGainPct = Math.max(0, Math.min(100, params.rfGainPct ?? 52));
  const rfMuteAttenDb = rfGainPct < 15 ? ((15 - rfGainPct) / 15) * 20 : 0;
  const baseNoiseDbm = params.noiseFloorDbm - rfMuteAttenDb * 0.5;

  if (!params.hasSignal || params.signalDbm === null || !Number.isFinite(params.signalDbm)) {
    const qrnRipple = 0.85 * Math.sin(t * 3.1) + 0.45 * Math.cos(t * 7.7);
    const dbm = Number((baseNoiseDbm + qrnRipple).toFixed(1));
    return {
      dbm,
      text: dbmToSMeterText(dbm, params.sMeterDbPerStep),
      normalized: dbmToNormalizedMeter(dbm, params.sMeterDbPerStep),
    };
  }

  // Smooth passband IF skirt rolloff when tuning slightly off-center of the signal
  const halfBwHz = Math.max(450, ((params.filterWidthKhz ?? 2.4) * 1000) / 2);
  const absOffHz = Math.abs(params.freqOffsetHz ?? 0);
  const flatTopHz = Math.min(320, halfBwHz * 0.35);
  const skirtSpanHz = Math.max(250, halfBwHz + 400 - flatTopHz);
  const skirtFrac = absOffHz <= flatTopHz ? 0 : Math.min(1, (absOffHz - flatTopHz) / skirtSpanHz);
  const skirtLossDb = skirtFrac * skirtFrac * 16;

  // Ionospheric QSB slow fading & aurora flutter scaled by VOACAP reliability
  const relNorm = Math.max(0, Math.min(1, (params.reliabilityPct ?? 80) / 100));
  const flutter = Math.max(0, Math.min(1, params.auroraFlutter ?? 0));
  const qsbDb =
    ((1 - relNorm) * 4.2 + 1.1) * Math.sin(t * 0.65) +
    flutter * 4.0 * Math.sin(t * 11.4);

  const peakSignalDbm = params.signalDbm - skirtLossDb - rfMuteAttenDb + qsbDb;
  const excessDb = Math.max(0, peakSignalDbm - baseNoiseDbm);

  let modScale = 0.94 + 0.06 * Math.sin(t * 6.3);
  if (params.isVoiceSignal) {
    if (typeof params.voiceEnvelope === 'number' && Number.isFinite(params.voiceEnvelope)) {
      const env = Math.max(0, Math.min(1, params.voiceEnvelope));
      // True SSB suppressed-carrier dynamics: speech peaks reach full calibrated S-unit, pauses dip cleanly
      modScale = 0.2 + 0.8 * Math.pow(env, 0.72);
    } else {
      // Natural syllabic SSB voice & breath-pause cadence when audio is muted or buffering
      const phraseGate = 0.5 + 0.5 * Math.sin(t * 2.1);
      const syllable =
        0.42 +
        0.34 * Math.abs(Math.sin(t * 5.6)) +
        0.16 * Math.sin(t * 12.7) +
        0.08 * Math.cos(t * 19.3);
      modScale = Math.max(0.22, Math.min(1.0, (0.32 + 0.68 * phraseGate) * syllable));
    }
  }

  const qrnMicro = 0.45 * Math.sin(t * 4.3);
  const dbm = Number((baseNoiseDbm + excessDb * modScale + qrnMicro).toFixed(1));
  return {
    dbm,
    text: dbmToSMeterText(dbm, params.sMeterDbPerStep),
    normalized: dbmToNormalizedMeter(dbm, params.sMeterDbPerStep),
  };
}

/**
 * Simulates D'Arsonval analog meter mechanical ballistics:
 * crisp upward attack (~45 ms time constant) and smooth damped decay (~160 ms).
 */
export function stepMeterNeedleNormalized(
  currentNorm: number,
  targetNorm: number,
  dtSec: number
): number {
  const cur = Math.max(0, Math.min(1, currentNorm));
  const tgt = Math.max(0, Math.min(1, targetNorm));
  const safeDt = Math.max(0.001, Math.min(0.25, dtSec));
  const tau = tgt >= cur ? 0.045 : 0.16;
  const alpha = 1 - Math.exp(-safeDt / tau);
  const next = cur + (tgt - cur) * alpha;
  if (Math.abs(tgt - next) < 0.002) return tgt;
  return Number(next.toFixed(4));
}

export interface VoacapPathEvaluation {
  mufMhz: number;
  fotMhz: number;
  hpfMhz: number;
  lufMhz: number;
  foF2Mhz: number;
  ssn: number;
  takeoffAngleDeg: number;
  snrDb: number;
  reliabilityPct: number;
  circuitOpen: boolean;
  rating: PropagationRating;
  auroraFlutter: number;
  pathLossDb: number;
  modeLabel: string;
  reason: string;
}

/**
 * Computes F2 critical frequency (foF2) and distance-adjusted VOACAP MUF (foF2 * M(d)F2)
 * at a spherical great-circle control point.
 */
function computeVoacapControlPointMuf(
  absLatDeg: number,
  solarCos: number,
  hopDistKm: number,
  sfi: number,
  ssn: number,
  kIndex: number,
  latDeg?: number,
  solarDeclDeg?: number
): number {
  const foF2 = computeVoacapFoF2(absLatDeg, solarCos, sfi, ssn, kIndex, latDeg, solarDeclDeg);
  // VOACAP M(d)F2 obliquity factor rises from ~1.05 (overhead NVIS) to ~3.43 at 3000 km and ~3.72 grazing 1F2 hop
  const clampedHop = Math.max(80, Math.min(3900, hopDistKm));
  const obliquity = Math.min(3.72, 1.05 + 2.55 * Math.pow(clampedHop / 3400, 0.55));
  return Math.max(4.2, foF2 * obliquity);
}

function computeVoacapFoF2(
  absLatDeg: number,
  solarCos: number,
  sfi: number,
  ssn: number,
  kIndex: number,
  latDeg?: number,
  solarDeclDeg?: number
): number {
  // Effective solar ionization blends live F10.7 SFI and VOACAP SSN (R12)
  const effectiveSfi = Math.max(65, sfi * 0.65 + (63.7 + ssn * 0.728) * 0.35);
  const baseFoF2 = 3.05 + (effectiveSfi - 65) * 0.046 + Math.max(0, effectiveSfi - 150) * 0.018;
  // Diurnal F2 response: strong sunlit ionization buildup with realistic twilight taper
  const illumFactor =
    solarCos >= 0.25
      ? 0.86 + Math.min(0.5, Math.pow((solarCos - 0.25) / 0.75, 0.78) * 0.5)
      : 0.76 + Math.max(-0.24, (solarCos - 0.2) * 0.35);
  // Appleton equatorial ionization anomaly peaks near +/- 15..25 deg magnetic latitude during sunlit hours
  const sunlitWeight = Math.max(0, Math.min(1, (solarCos - 0.22) / 0.35));
  const latPeak =
    absLatDeg <= 30 ? 1.12 - Math.abs(absLatDeg - 18) * 0.004 : Math.max(0.64, 1.08 - (absLatDeg - 30) * 0.0062);
  const sunlitBoost = absLatDeg <= 42 ? (1 - Math.max(0, absLatDeg - 26) / 18) * 0.14 * sunlitWeight : 0;
  const appletonBonus = latPeak + sunlitBoost;
  // ITU-R P.533 F2 winter anomaly: mid-latitude winter daytime [O]/[N2] ratio boosts sunlit F2 MUF (prime 10m DX season)
  let winterAnomaly = 1;
  if (
    typeof latDeg === 'number' &&
    typeof solarDeclDeg === 'number' &&
    solarCos > 0.18 &&
    latDeg * solarDeclDeg < 0 &&
    absLatDeg >= 20 &&
    absLatDeg <= 62
  ) {
    const seasonDepth = Math.min(1, Math.abs(solarDeclDeg) / 23.44);
    const latBell = Math.max(0, 1 - Math.abs(absLatDeg - 38) / 24);
    const sunlitStrength = Math.min(1, (solarCos - 0.15) / 0.22);
    winterAnomaly = 1 + 0.18 * seasonDepth * latBell * sunlitStrength;
  }
  // Geomagnetic depression: mild at K0-K2, accelerating storm depletion for K >= 3
  const stormDepression =
    kIndex <= 1 ? 0.96 : kIndex === 2 ? 0.9 : Math.max(0.42, 0.9 - (kIndex - 2) * 0.075);
  // Plasmaspheric nighttime flux sustains quiet mid-latitude F2 floor (keeping 40m/80m open at night while 20m closes),
  // but drops sharply during geomagnetic storms (K >= 5)
  const quietNightFloor =
    solarCos < 0
      ? (3.15 - Math.max(0, absLatDeg - 35) * 0.012) * Math.max(0.42, 1 - kIndex * 0.095)
      : 1.8;
  return Math.max(1.8, quietNightFloor, baseFoF2 * illumFactor * appletonBonus * winterAnomaly * stormDepression);
}

function computeVoacapTakeoffAngleDeg(hopDistKm: number, layerHeightKm = 300): number {
  const earthRadiusKm = 6371;
  const halfAngleRad = Math.max(0.005, Math.min(Math.PI / 2, hopDistKm / (2 * earthRadiusKm)));
  const numerator = Math.cos(halfAngleRad) - earthRadiusKm / (earthRadiusKm + layerHeightKm);
  const denom = Math.sin(halfAngleRad);
  const elevDeg = (Math.atan2(numerator, denom) * 180) / Math.PI;
  return Number(Math.max(3, Math.min(82, elevDeg)).toFixed(1));
}

function interpolateGreatCirclePoint(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
  frac: number
): { lat: number; lon: number } {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const lat1 = toRad(a.lat);
  const lon1 = toRad(a.lon);
  const lat2 = toRad(b.lat);
  const lon2 = toRad(b.lon);

  const d =
    2 *
    Math.asin(
      Math.sqrt(
        Math.pow(Math.sin((lat2 - lat1) / 2), 2) +
          Math.cos(lat1) * Math.cos(lat2) * Math.pow(Math.sin((lon2 - lon1) / 2), 2)
      )
    );
  if (d < 1e-4) return { lat: a.lat, lon: a.lon };

  const A = Math.sin((1 - frac) * d) / Math.sin(d);
  const B = Math.sin(frac * d) / Math.sin(d);
  const x = A * Math.cos(lat1) * Math.cos(lon1) + B * Math.cos(lat2) * Math.cos(lon2);
  const y = A * Math.cos(lat1) * Math.sin(lon1) + B * Math.cos(lat2) * Math.sin(lon2);
  const z = A * Math.sin(lat1) + B * Math.sin(lat2);
  return {
    lat: Number(toDeg(Math.atan2(z, Math.sqrt(x * x + y * y))).toFixed(2)),
    lon: Number(toDeg(Math.atan2(y, x)).toFixed(2)),
  };
}

/**
 * VOACAP / ITU-R P.533 HF circuit prediction across spherical great-circle F2 control points.
 * Models SSN (R12), foF2, M(d)F2 obliquity, MUF, FOT (0.85*MUF), HPF (1.15*MUF),
 * LUF (D-layer absorption & ERP), takeoff angle, SNR, Sporadic-E, Greyline ducting,
 * Aurora oval blackout, and hourly UTC variation.
 */
export function evaluateVoacapPath(params: {
  bandId: BandId;
  txQth: QthLocation;
  rxQth: QthLocation;
  powerW?: number;
  txAntennaGainDb?: number;
  rxAntennaGainDb?: number;
  rxAntennaNoiseRejectionDb?: number;
  conditions: PropagationConditions;
}): VoacapPathEvaluation {
  const { bandId, txQth, rxQth, conditions } = params;
  const band = getBandSpec(bandId);
  const distanceKm = haversineDistanceKm(rxQth, txQth);
  const safeDist = Math.max(25, distanceKm);
  const powerW = Math.max(0.5, params.powerW ?? 100);
  const txGainDb = params.txAntennaGainDb ?? 4;
  const rxGainDb = params.rxAntennaGainDb ?? 4;
  const rxNoiseRejDb = params.rxAntennaNoiseRejectionDb ?? 0;
  const ssn =
    typeof conditions.ssn === 'number' && Number.isFinite(conditions.ssn)
      ? Math.round(conditions.ssn)
      : ssnFromSfi(conditions.sfi);

  const hops = Math.max(1, Math.min(5, Math.ceil(safeDist / 3800)));
  const hopDistKm = safeDist / hops;
  let takeoffAngleDeg = distanceKm <= 160 ? 0 : computeVoacapTakeoffAngleDeg(hopDistKm);
  const controlPoints: Array<{ lat: number; lon: number }> = [];
  for (let h = 0; h < hops; h++) {
    controlPoints.push(interpolateGreatCirclePoint(txQth, rxQth, (h + 0.5) / hops));
  }

  let bottleneckMuf = 99;
  let bottleneckFoF2 = 99;
  let maxSolarDayCos = -1;
  let sumSunlitCos = 0;
  let maxAbsLat = Math.max(Math.abs(txQth.lat), Math.abs(rxQth.lat));
  let greylineHits = 0;
  const solarDeclDeg = getSolarDeclinationDeg(conditions.timestampMs);

  for (const pt of controlPoints) {
    const solarCos = computeSolarZenithCos(pt.lat, pt.lon, conditions.utcHour, conditions.timestampMs);
    maxSolarDayCos = Math.max(maxSolarDayCos, solarCos);
    if (solarCos > 0) sumSunlitCos += solarCos;
    const absLat = Math.abs(pt.lat);
    maxAbsLat = Math.max(maxAbsLat, absLat);
    if (Math.abs(solarCos) <= 0.24) greylineHits += 1;

    const hopFoF2 = computeVoacapFoF2(absLat, solarCos, conditions.sfi, ssn, conditions.kIndex, pt.lat, solarDeclDeg);
    const hopMuf = computeVoacapControlPointMuf(
      absLat,
      solarCos,
      hopDistKm,
      conditions.sfi,
      ssn,
      conditions.kIndex,
      pt.lat,
      solarDeclDeg
    );
    bottleneckFoF2 = Math.min(bottleneckFoF2, hopFoF2);
    bottleneckMuf = Math.min(bottleneckMuf, hopMuf);
  }

  const txSolarCos = computeSolarZenithCos(txQth.lat, txQth.lon, conditions.utcHour, conditions.timestampMs);
  const rxSolarCos = computeSolarZenithCos(rxQth.lat, rxQth.lon, conditions.utcHour, conditions.timestampMs);
  if (Math.abs(txSolarCos) <= 0.24 || Math.abs(rxSolarCos) <= 0.24) greylineHits += 1;

  const foF2Mhz = Number(bottleneckFoF2.toFixed(1));
  const mufMhz = Number(bottleneckMuf.toFixed(1));
  const fotMhz = Number((mufMhz * 0.85).toFixed(1));
  const hpfMhz = Number((mufMhz * 1.15).toFixed(1));

  // LUF scales with sunlit Chapman D-layer absorption (cos(chi)^0.55) across skywave hops, endpoint daylight, distance, K-index, and ERP
  const meanSunlit = sumSunlitCos / hops;
  const endpointSunlit = Math.max(0, txSolarCos - 0.06, rxSolarCos - 0.06);
  const rawSunlit = Math.max(meanSunlit * 0.65 + Math.max(0, maxSolarDayCos) * 0.35, endpointSunlit * 0.65);
  const sunlitHopsFactor = rawSunlit > 0.04 ? Math.pow(rawSunlit, 0.58) : 0;
  const erpRelief = Math.max(
    -0.8,
    Math.min(1.5, (10 * Math.log10(powerW / 15) + (txGainDb + rxGainDb - 8) * 0.3) * 0.1)
  );
  const skywaveDistFactor = safeDist <= 300 ? 0.32 : 0.72 + Math.min(1.65, safeDist / 4500);
  const lufBase =
    1.5 +
    sunlitHopsFactor * (4.1 + Math.max(0, conditions.sfi - 70) * 0.018) * skywaveDistFactor +
    conditions.kIndex * 0.42 -
    erpRelief;
  const lufMhz = Number(Math.max(1.4, Math.min(18.0, lufBase)).toFixed(1));

  const { pathLossDb, auroraFlutter } = computePropagationPathLossDb(
    bandId,
    safeDist,
    txQth,
    rxQth,
    conditions
  );

  // Predicted VOACAP 2.7 kHz SSB channel SNR estimate (incorporating antenna RX noise floor rejection)
  const txPowerDbm = 10 * Math.log10(powerW * 1000);
  const bandNoiseDbm =
    -124 +
    Math.max(0, (14 - band.centerMhz) * 1.15) +
    conditions.kIndex * 1.3 +
    (conditions.auroraActive ? 4 : 0) -
    rxNoiseRejDb * 0.5;
  const predictedRxDbm = txPowerDbm + txGainDb + rxGainDb - pathLossDb;
  const snrDb = Number((predictedRxDbm - bandNoiseDbm).toFixed(1));

  // Local groundwave (< 160 km) bypasses skywave skip zone unless extreme high-band blackout
  if (distanceKm <= 160) {
    const stormBlocked = conditions.auroraActive && conditions.kIndex >= 8 && band.centerMhz >= 21;
    return {
      mufMhz,
      fotMhz,
      hpfMhz,
      lufMhz,
      foF2Mhz,
      ssn,
      takeoffAngleDeg: 0,
      snrDb,
      reliabilityPct: stormBlocked ? 10 : 96,
      circuitOpen: !stormBlocked,
      rating: stormBlocked ? 'Aurora' : 'Excellent',
      auroraFlutter,
      pathLossDb,
      modeLabel: 'Groundwave',
      reason: stormBlocked ? 'Severe storm blackout' : 'Local Groundwave Open',
    };
  }

  // Auroral oval expands equatorward during severe geomagnetic storms (G3/G4 K >= 7)
  const auroraLatThreshold = conditions.kIndex >= 7 ? 51 : conditions.kIndex >= 6 ? 55 : 58;
  const polarStorm = maxAbsLat >= auroraLatThreshold && (conditions.auroraActive || conditions.kIndex >= 6);
  const esOpen =
    conditions.sporadicE &&
    distanceKm >= 450 &&
    distanceKm <= 2600 &&
    band.centerMhz >= 14 &&
    maxAbsLat <= 62;

  let rel = 88;
  let modeLabel = `${hops}F2`;
  let reason = `VOACAP ${hops}F2 Open (MUF ${mufMhz} MHz)`;

  if (band.centerMhz > hpfMhz) {
    if (esOpen) {
      const distOffPeak = Math.abs(distanceKm - 1450) / 1050;
      rel = Math.max(46, Math.min(86, Math.round(80 - distOffPeak * 22 - conditions.kIndex * 4.5)));
      takeoffAngleDeg = computeVoacapTakeoffAngleDeg(safeDist, 110);
      modeLabel = '1Es';
      reason = `Sporadic-E Skip (${Math.round(rel)}% REL)`;
    } else {
      const overRatio = (band.centerMhz - mufMhz) / Math.max(2, mufMhz);
      rel = Math.max(2, Math.round(24 - overRatio * 88 - conditions.kIndex * 4));
      modeLabel = 'Above MUF';
      reason = `Closed: ${band.centerMhz} MHz > HPF ${hpfMhz} MHz`;
    }
  } else if (band.centerMhz > fotMhz) {
    // Between FOT (90% decile) and HPF (10% decile) — smooth VOACAP MUF probability curve
    const frac = (band.centerMhz - fotMhz) / Math.max(0.5, hpfMhz - fotMhz);
    rel = Math.round(88 - frac * 52 - conditions.kIndex * 4);
    reason = `VOACAP MUF Transition (${Math.round(rel)}% REL)`;
  }

  const dLayerBlocked = band.centerMhz < lufMhz;
  if (dLayerBlocked) {
    const deficit = lufMhz - band.centerMhz;
    rel = Math.max(2, Math.round(rel - deficit * 48));
    modeLabel = 'D-Layer Abs';
    reason =
      rel < 18
        ? `Closed: D-Layer LUF ${lufMhz} MHz`
        : `D-Layer Atten (${Math.round(rel)}% REL · LUF ${lufMhz} MHz)`;
  }

  // Slight ERP/SNR adjustment so 100W / 500W PA improves marginal paths realistically
  if (!dLayerBlocked && snrDb > 22 && rel >= 25 && rel < 96) {
    rel = Math.min(97, rel + Math.min(6, Math.round((snrDb - 22) * 0.25)));
  } else if (snrDb < -8) {
    rel = Math.max(2, rel - Math.min(18, Math.round((-8 - snrDb) * 0.7)));
  }

  if (
    conditions.greylineBoost &&
    greylineHits > 0 &&
    meanSunlit < 0.32 &&
    !dLayerBlocked &&
    conditions.kIndex <= 4 &&
    band.centerMhz <= hpfMhz
  ) {
    rel = Math.min(99, rel + 12);
    if (rel >= 45) reason = `Greyline Duct (${Math.round(rel)}% REL)`;
  }

  if (polarStorm) {
    rel = Math.min(rel, conditions.kIndex >= 7 ? 12 : 24);
    modeLabel = 'Aurora';
    reason = rel < 18 ? 'Aurora Polar Blackout' : 'Aurora Flutter Path';
  } else if (conditions.kIndex >= 5) {
    rel = Math.max(5, rel - (conditions.kIndex - 4) * 14);
  }

  rel = Math.max(1, Math.min(99, Math.round(rel)));
  const circuitOpen = rel >= 18;
  if (dLayerBlocked && circuitOpen) {
    reason = `D-Layer Atten (${rel}% REL · LUF ${lufMhz} MHz)`;
  } else if (dLayerBlocked && !circuitOpen && !polarStorm) {
    reason = `Closed: D-Layer LUF ${lufMhz} MHz`;
  }

  const rating: PropagationRating =
    polarStorm && rel < 30
      ? 'Aurora'
      : rel >= 80
      ? 'Excellent'
      : rel >= 55
      ? 'Good'
      : rel >= 25
      ? 'Fair'
      : 'Poor';

  return {
    mufMhz,
    fotMhz,
    hpfMhz,
    lufMhz,
    foF2Mhz,
    ssn,
    takeoffAngleDeg,
    snrDb,
    reliabilityPct: rel,
    circuitOpen,
    rating,
    auroraFlutter,
    pathLossDb,
    modeLabel,
    reason,
  };
}

/**
 * Computes a 24-hour UTC VOACAP circuit reliability & MUF table from `txQth` to `rxQth`.
 */
export function evaluateVoacap24HourForecast(params: {
  bandId: BandId;
  txQth: QthLocation;
  rxQth: QthLocation;
  powerW?: number;
  conditions: PropagationConditions;
}): Array<{ utcHour: number; reliabilityPct: number; mufMhz: number; fotMhz: number; lufMhz: number; rating: PropagationRating }> {
  const rows: Array<{
    utcHour: number;
    reliabilityPct: number;
    mufMhz: number;
    fotMhz: number;
    lufMhz: number;
    rating: PropagationRating;
  }> = [];
  for (let h = 0; h < 24; h++) {
    const ev = evaluateVoacapPath({
      bandId: params.bandId,
      txQth: params.txQth,
      rxQth: params.rxQth,
      powerW: params.powerW,
      conditions: { ...params.conditions, utcHour: h },
    });
    rows.push({
      utcHour: h,
      reliabilityPct: ev.reliabilityPct,
      mufMhz: ev.mufMhz,
      fotMhz: ev.fotMhz,
      lufMhz: ev.lufMhz,
      rating: ev.rating,
    });
  }
  return rows;
}

/**
 * Couples an active antenna's effective link performance (directional gain + takeoff bonus -
 * SWR mismatch loss + RX noise floor rejection) directly into VOACAP/DR2W circuit reliability,
 * open state, and rating. Shared identically by both DR2W propagation maps, top-right band
 * selectors, remote station evaluations, and all 3 AI voice frequencies.
 */
export function applyAntennaPropagationCoupling(params: {
  baseReliabilityPct: number;
  baseRating: PropagationRating;
  baseCircuitOpen: boolean;
  antennaGainDb: number;
  noiseRejectionDb?: number;
}): {
  reliabilityPct: number;
  rating: PropagationRating;
  circuitOpen: boolean;
} {
  const { baseReliabilityPct, baseRating, baseCircuitOpen, antennaGainDb, noiseRejectionDb = 0 } = params;
  if (!baseCircuitOpen || baseRating === 'Aurora') {
    return {
      reliabilityPct: baseReliabilityPct,
      rating: baseRating,
      circuitOpen: baseCircuitOpen,
    };
  }
  const effectiveLinkDb = antennaGainDb + noiseRejectionDb * 0.45;
  const deltaGainDb = effectiveLinkDb - 3.0;
  const antennaRelShift =
    deltaGainDb >= 0
      ? Math.min(8, Math.round(deltaGainDb * 0.9))
      : Math.max(-36, Math.round(deltaGainDb * 2.1));
  const reliabilityPct = Math.max(4, Math.min(99, baseReliabilityPct + antennaRelShift));
  const circuitOpen = reliabilityPct >= 18;
  const rating: PropagationRating =
    reliabilityPct >= 80
      ? 'Excellent'
      : reliabilityPct >= 55
      ? 'Good'
      : reliabilityPct >= 25
      ? 'Fair'
      : 'Poor';
  return { reliabilityPct, rating, circuitOpen };
}

function ratingFromDr2wSnrDb(dr2wSnrDb: number): PropagationRating {
  if (dr2wSnrDb >= 40) return 'Excellent';
  if (dr2wSnrDb >= 28) return 'Good';
  if (dr2wSnrDb >= 14) return 'Fair';
  return 'Poor';
}

function evaluateLiveDr2wMetrics(params: {
  bandId: BandId;
  baseDr2wDb: number;
  powerW: number;
  txAntennaGainDb?: number;
  rxAntennaGainDb?: number;
  rxNoiseRejectionDb?: number;
  baseMufMhz: number;
  baseFotMhz: number;
  baseHpfMhz: number;
  baseLufMhz: number;
  distanceKm: number;
  basePathLossDb: number;
  baseSnrDb: number;
}): {
  dr2wSnrDb: number;
  reliabilityPct: number;
  rating: PropagationRating;
  circuitOpen: boolean;
  mufMhz: number;
  fotMhz: number;
  hpfMhz: number;
  lufMhz: number;
  pathLossDb: number;
  snrDb: number;
  modeLabel: string;
  reason: string;
} {
  const {
    bandId,
    baseDr2wDb,
    powerW,
    txAntennaGainDb,
    rxAntennaGainDb,
    rxNoiseRejectionDb = 0,
    baseMufMhz,
    baseFotMhz,
    baseHpfMhz,
    baseLufMhz,
    distanceKm,
    basePathLossDb,
    baseSnrDb,
  } = params;
  const band = getBandSpec(bandId);
  const hops = Math.max(1, Math.min(5, Math.ceil(Math.max(25, distanceKm) / 3800)));

  // Strictly enforce closed cells reported by DR2W (0..2 dB dark blue): do not invent skywave openings
  if (baseDr2wDb <= 2) {
    const clampedClosed = Math.max(0, Math.min(2, Math.round(baseDr2wDb)));
    const reliabilityPct = Math.max(1, Math.min(4, Math.round(clampedClosed * 2)));
    return {
      dr2wSnrDb: clampedClosed,
      reliabilityPct,
      rating: 'Poor',
      circuitOpen: false,
      mufMhz: baseMufMhz,
      fotMhz: baseFotMhz,
      hpfMhz: baseHpfMhz,
      lufMhz: baseLufMhz,
      pathLossDb: Number(Math.max(basePathLossDb, 165).toFixed(1)),
      snrDb: Math.min(baseSnrDb, -18),
      modeLabel: 'DR2W Closed',
      reason: `Closed on DR2W (${band.label} ${clampedClosed} dB)`,
    };
  }

  // Scale gently relative to DR2W reference station (100W into 3*lambda/2 monopole ~ 2.15 dBi)
  const powerDeltaDb = 10 * Math.log10(Math.max(0.5, powerW) / 100);
  const txGainContrib = typeof txAntennaGainDb === 'number' ? (txAntennaGainDb - 2.15) * 0.45 : 0;
  const rxGainContrib = typeof rxAntennaGainDb === 'number' ? (rxAntennaGainDb - 2.15) * 0.45 : 0;
  const antDeltaDb = txGainContrib + rxGainContrib + rxNoiseRejectionDb * 0.25;
  const rawAdjusted = baseDr2wDb + powerDeltaDb * 0.55 + antDeltaDb;
  // Keep sub-threshold weak DR2W paths (<7 dB) capped below opening threshold
  const dr2wSnrDb = Math.round(
    Math.max(0, Math.min(55, baseDr2wDb < 7 ? Math.min(9, rawAdjusted) : rawAdjusted))
  );
  const reliabilityPct = Math.round(Math.max(1, Math.min(99, (dr2wSnrDb / 50) * 100)));
  const rating = ratingFromDr2wSnrDb(dr2wSnrDb);
  const circuitOpen = dr2wSnrDb >= 10;

  // Coherent MUF/LUF display aligned with live DR2W path openness
  const mufMhz = circuitOpen
    ? Number(Math.max(baseMufMhz, band.centerMhz * (dr2wSnrDb >= 35 ? 1.18 : 1.08)).toFixed(1))
    : baseMufMhz;
  const fotMhz = Number((mufMhz * 0.85).toFixed(1));
  const hpfMhz = Number((mufMhz * 1.15).toFixed(1));
  const lufMhz = circuitOpen
    ? Number(Math.min(baseLufMhz, Math.max(1.4, band.centerMhz * 0.82)).toFixed(1))
    : baseLufMhz;

  // Clean FSPL + ground reflection + DR2W link scaling (avoids synthetic MUF/D-layer penalties contradicting DR2W)
  const safeDist = Math.max(25, distanceKm);
  const fspl = 32.45 + 20 * Math.log10(band.centerMhz) + 20 * Math.log10(safeDist);
  const dr2wLinkLoss = fspl * 0.72 + (hops - 1) * 2.1 + (35 - dr2wSnrDb) * 0.45;
  const pathLossDb = Number(Math.max(64, Math.min(185, circuitOpen ? dr2wLinkLoss : Math.max(basePathLossDb, dr2wLinkLoss + 24))).toFixed(1));

  const modeLabel = circuitOpen
    ? distanceKm <= 420 && band.centerMhz <= 10.5
      ? 'DR2W NVIS'
      : `DR2W ${hops}F2`
    : 'DR2W Closed';
  const reason = circuitOpen
    ? `DR2W Live +${dr2wSnrDb} dB (${reliabilityPct}% REL · ${modeLabel})`
    : `Closed on DR2W (${band.label} +${dr2wSnrDb} dB)`;

  return {
    dr2wSnrDb,
    reliabilityPct,
    rating,
    circuitOpen,
    mufMhz,
    fotMhz,
    hpfMhz,
    lufMhz,
    pathLossDb,
    snrDb: baseSnrDb,
    modeLabel,
    reason,
  };
}

/**
 * Evaluates VOACAP area propagation from the operator's own QTH location (`originQth`)
 * to any coordinate `(targetLat, targetLon)` across the world map, updated hourly.
 * Strictly samples live DR2W grids when `conditions.dr2wDataset` is active.
 */
export function evaluateVoacapCoverageFromQth(
  originQth: QthLocation,
  targetLat: number,
  targetLon: number,
  bandId: BandId,
  conditions: PropagationConditions,
  powerW = 100,
  antennaOptions?: {
    antennaId: AntennaId;
    rotorHeadingDeg: number;
    swr?: number;
  }
): {
  rating: PropagationRating;
  reliabilityPct: number;
  mufMhz: number;
  fotMhz: number;
  hpfMhz: number;
  lufMhz: number;
  snrDb: number;
  dr2wSnrDb: number;
  dr2wColor: string;
  dr2wSUnit: string;
  dr2wModeHint: string;
  takeoffAngleDeg: number;
  circuitOpen: boolean;
  modeLabel: string;
  isDaylight: boolean;
  solarZenithCos: number;
  antennaGainDb?: number;
} {
  const targetSolarCos = computeSolarZenithCos(
    targetLat,
    targetLon,
    conditions.utcHour,
    conditions.timestampMs
  );
  const targetQth: QthLocation = {
    lat: targetLat,
    lon: targetLon,
    grid: maidenheadFromLatLon(targetLat, targetLon),
  };

  let txAntennaGainDb: number | undefined;
  let rxAntennaNoiseRejectionDb: number | undefined;
  const distanceKm = haversineDistanceKm(originQth, targetQth);
  if (antennaOptions) {
    const bearingDeg = calculateBearingDeg(originQth, targetQth);
    const effectiveSwr =
      typeof antennaOptions.swr === 'number' && Number.isFinite(antennaOptions.swr)
        ? antennaOptions.swr
        : computeSwr(antennaOptions.antennaId, bandId, 0, getBandSpec(bandId).defaultHz);
    const swrLossDb = computeSwrRxLossDb(effectiveSwr);
    const perf = getEffectiveAntennaBandPerformance(antennaOptions.antennaId, bandId);
    rxAntennaNoiseRejectionDb = perf.noiseRejectionDb;
    txAntennaGainDb =
      computeAntennaGainDb(antennaOptions.antennaId, bearingDeg, antennaOptions.rotorHeadingDeg, bandId) +
      computeAntennaTakeoffBonusDb(antennaOptions.antennaId, bandId, distanceKm) -
      swrLossDb;
  }

  const path = evaluateVoacapPath({
    bandId,
    txQth: originQth,
    rxQth: targetQth,
    powerW,
    txAntennaGainDb,
    rxAntennaNoiseRejectionDb,
    conditions,
  });

  if (isLiveDr2wActive(conditions) && conditions.dr2wDataset) {
    const baseDr2wDb = sampleDr2wGridSnrDb(conditions.dr2wDataset.bands[bandId], targetLat, targetLon);
    const dr2wEval = evaluateLiveDr2wMetrics({
      bandId,
      baseDr2wDb,
      powerW,
      txAntennaGainDb,
      rxNoiseRejectionDb: rxAntennaNoiseRejectionDb,
      baseMufMhz: path.mufMhz,
      baseFotMhz: path.fotMhz,
      baseHpfMhz: path.hpfMhz,
      baseLufMhz: path.lufMhz,
      distanceKm,
      basePathLossDb: path.pathLossDb,
      baseSnrDb: path.snrDb,
    });
    return {
      rating: dr2wEval.rating,
      reliabilityPct: dr2wEval.reliabilityPct,
      mufMhz: dr2wEval.mufMhz,
      fotMhz: dr2wEval.fotMhz,
      hpfMhz: dr2wEval.hpfMhz,
      lufMhz: dr2wEval.lufMhz,
      snrDb: dr2wEval.snrDb,
      dr2wSnrDb: dr2wEval.dr2wSnrDb,
      dr2wColor: dr2wSnrToHexColor(dr2wEval.dr2wSnrDb, false),
      dr2wSUnit: dr2wSnrToSUnit(dr2wEval.dr2wSnrDb, false),
      dr2wModeHint: dr2wSnrToModeHint(dr2wEval.dr2wSnrDb, false),
      takeoffAngleDeg: path.takeoffAngleDeg,
      circuitOpen: dr2wEval.circuitOpen,
      modeLabel: dr2wEval.modeLabel,
      isDaylight: targetSolarCos > 0.05,
      solarZenithCos: targetSolarCos,
      ...(typeof txAntennaGainDb === 'number' ? { antennaGainDb: Number(txAntennaGainDb.toFixed(1)) } : {}),
    };
  }

  const coupled =
    typeof txAntennaGainDb === 'number'
      ? applyAntennaPropagationCoupling({
          baseReliabilityPct: path.reliabilityPct,
          baseRating: path.rating,
          baseCircuitOpen: path.circuitOpen,
          antennaGainDb: txAntennaGainDb,
          noiseRejectionDb: rxAntennaNoiseRejectionDb,
        })
      : {
          reliabilityPct: path.reliabilityPct,
          rating: path.rating,
          circuitOpen: path.circuitOpen,
        };

  const dr2wSnrDb = computeDr2wAreaSnrDb({
    snrDb: path.snrDb,
    reliabilityPct: coupled.reliabilityPct,
    circuitOpen: coupled.circuitOpen,
    rating: coupled.rating,
  });
  const isAurora = coupled.rating === 'Aurora';

  return {
    rating: coupled.rating,
    reliabilityPct: coupled.reliabilityPct,
    mufMhz: path.mufMhz,
    fotMhz: path.fotMhz,
    hpfMhz: path.hpfMhz,
    lufMhz: path.lufMhz,
    snrDb: path.snrDb,
    dr2wSnrDb,
    dr2wColor: dr2wSnrToHexColor(dr2wSnrDb, isAurora),
    dr2wSUnit: dr2wSnrToSUnit(dr2wSnrDb, isAurora),
    dr2wModeHint: dr2wSnrToModeHint(dr2wSnrDb, isAurora),
    takeoffAngleDeg: path.takeoffAngleDeg,
    circuitOpen: coupled.circuitOpen,
    modeLabel: path.modeLabel,
    isDaylight: targetSolarCos > 0.05,
    solarZenithCos: targetSolarCos,
    ...(typeof txAntennaGainDb === 'number' ? { antennaGainDb: Number(txAntennaGainDb.toFixed(1)) } : {}),
  };
}

/**
 * Strict gate: users can only hear and talk to each other when tuned to the same frequency
 * (same band & within passband frequency tolerance) AND when propagation allows the circuit.
 */
export function isSameFrequencyAndPropagationOpen(params: {
  rxQth: QthLocation;
  txQth: QthLocation;
  rxBand: BandId;
  txBand: BandId;
  rxFrequencyHz: number;
  txFrequencyHz: number;
  rxFilterWidthKhz?: number;
  txPowerW?: number;
  conditions: PropagationConditions;
  maxFreqDeltaHz?: number;
  weakSignalDigital?: boolean;
}): { allowed: boolean; freqDiffHz: number; voacap: VoacapPathEvaluation } {
  const freqDiffHz = Math.abs(params.txFrequencyHz - params.rxFrequencyHz);
  const toleranceHz =
    params.maxFreqDeltaHz ??
    Math.min(1800, Math.max(450, ((params.rxFilterWidthKhz ?? 2.4) * 1000) / 2 + 400));
  const sameFreq = params.txBand === params.rxBand && freqDiffHz <= toleranceHz;
  const powerW = params.txPowerW ?? 15;
  let voacap = evaluateVoacapPath({
    bandId: params.txBand,
    txQth: params.txQth,
    rxQth: params.rxQth,
    powerW,
    conditions: params.conditions,
  });

  if (isLiveDr2wActive(params.conditions) && params.conditions.dr2wDataset) {
    const ds = params.conditions.dr2wDataset;
    const distanceKm = haversineDistanceKm(params.rxQth, params.txQth);
    if (distanceKm > 160) {
      const areaSpec = getDr2wAreaSpec(ds.area);
      const originPt = { lat: areaSpec.lat, lon: areaSpec.lon };
      const lookupPt =
        haversineDistanceKm(params.txQth, originPt) >= haversineDistanceKm(params.rxQth, originPt)
          ? params.txQth
          : params.rxQth;
      const baseDr2wDb = sampleDr2wGridSnrDb(ds.bands[params.txBand], lookupPt.lat, lookupPt.lon);
      const dr2wEval = evaluateLiveDr2wMetrics({
        bandId: params.txBand,
        baseDr2wDb,
        powerW,
        baseMufMhz: voacap.mufMhz,
        baseFotMhz: voacap.fotMhz,
        baseHpfMhz: voacap.hpfMhz,
        baseLufMhz: voacap.lufMhz,
        distanceKm,
        basePathLossDb: voacap.pathLossDb,
        baseSnrDb: voacap.snrDb,
      });
      voacap = {
        ...voacap,
        mufMhz: dr2wEval.mufMhz,
        fotMhz: dr2wEval.fotMhz,
        hpfMhz: dr2wEval.hpfMhz,
        lufMhz: dr2wEval.lufMhz,
        reliabilityPct: dr2wEval.reliabilityPct,
        circuitOpen: dr2wEval.circuitOpen,
        rating: dr2wEval.rating,
        pathLossDb: dr2wEval.pathLossDb,
        modeLabel: dr2wEval.modeLabel,
        reason: dr2wEval.reason,
      };
    }
  }

  const circuitOpen = params.weakSignalDigital
    ? voacap.circuitOpen || voacap.reliabilityPct >= 4
    : voacap.circuitOpen;
  return {
    allowed: sameFreq && circuitOpen,
    freqDiffHz,
    voacap,
  };
}

export function evaluateRemoteSignal(params: {
  station: RemoteStation;
  rxQth: QthLocation;
  rxBand: BandId;
  rxFrequencyHz: number;
  rxMode: RadioMode;
  rxFilterWidthKhz: number;
  rxAntennaId: AntennaId;
  rxRotorHeadingDeg: number;
  rxRfGainPct: number;
  rxSwr?: number;
  conditions: PropagationConditions;
  sMeterDbPerStep?: number;
}): SignalEvaluation {
  const {
    station,
    rxQth,
    rxBand,
    rxFrequencyHz,
    rxFilterWidthKhz,
    rxAntennaId,
    rxRotorHeadingDeg,
    rxRfGainPct,
    rxSwr,
    conditions,
    sMeterDbPerStep,
  } = params;

  const distanceKm = haversineDistanceKm(rxQth, station.qth);
  const bearingToTxDeg = calculateBearingDeg(rxQth, station.qth);
  const bearingToRxDeg = calculateBearingDeg(station.qth, rxQth);

  // Always evaluate the operator's RX antenna, SWR, noise floor, and takeoff profile on the
  // target station's operating band (`station.band`) so cross-band map dots and AI frequency
  // buttons (20m/40m/80m) accurately reflect that antenna's real performance on each band.
  const evalBand = station.band;
  const effectiveRxSwr =
    typeof rxSwr === 'number' && Number.isFinite(rxSwr)
      ? rxSwr
      : computeSwr(rxAntennaId, evalBand, 0, station.frequencyHz);
  const swrRxLossDb = computeSwrRxLossDb(effectiveRxSwr);
  const rxPerf = getEffectiveAntennaBandPerformance(rxAntennaId, evalBand);
  const rxAntennaGainDb =
    computeAntennaGainDb(rxAntennaId, bearingToTxDeg, rxRotorHeadingDeg, evalBand) +
    computeAntennaTakeoffBonusDb(rxAntennaId, evalBand, distanceKm) -
    swrRxLossDb;
  const txAntennaGainDb =
    computeAntennaGainDb(station.antennaId, bearingToRxDeg, station.rotorHeadingDeg, evalBand) +
    computeAntennaTakeoffBonusDb(station.antennaId, evalBand, distanceKm);

  const voacap = evaluateVoacapPath({
    bandId: evalBand,
    txQth: station.qth,
    rxQth,
    powerW: station.powerW,
    txAntennaGainDb,
    rxAntennaGainDb,
    rxAntennaNoiseRejectionDb: rxPerf.noiseRejectionDb,
    conditions,
  });

  const txPowerDbm = 10 * Math.log10(Math.max(0.1, station.powerW) * 1000);
  const rfGainOffset = (rxRfGainPct - 50) * 0.25;
  const bandNoiseDbm = computeBandNoiseDbm(evalBand, conditions);
  const noiseFloorDbm = Number((bandNoiseDbm - rxPerf.noiseRejectionDb + rfGainOffset * 0.5).toFixed(1));
  const freqOffsetHz = station.frequencyHz - rxFrequencyHz;
  const passbandToleranceHz = Math.min(1800, Math.max(450, (rxFilterWidthKhz * 1000) / 2 + 400));
  const sameFreq = station.band === rxBand && Math.abs(freqOffsetHz) <= passbandToleranceHz;

  if (isLiveDr2wActive(conditions) && conditions.dr2wDataset && distanceKm > 160) {
    const ds = conditions.dr2wDataset;
    const areaSpec = getDr2wAreaSpec(ds.area);
    const originPt = { lat: areaSpec.lat, lon: areaSpec.lon };
    const lookupPt =
      haversineDistanceKm(station.qth, originPt) >= haversineDistanceKm(rxQth, originPt)
        ? station.qth
        : rxQth;
    const baseDr2wDb = sampleDr2wGridSnrDb(
      ds.bands[evalBand],
      lookupPt.lat,
      lookupPt.lon
    );
    const dr2wEval = evaluateLiveDr2wMetrics({
      bandId: evalBand,
      baseDr2wDb,
      powerW: station.powerW,
      txAntennaGainDb,
      rxAntennaGainDb,
      rxNoiseRejectionDb: rxPerf.noiseRejectionDb,
      baseMufMhz: voacap.mufMhz,
      baseFotMhz: voacap.fotMhz,
      baseHpfMhz: voacap.hpfMhz,
      baseLufMhz: voacap.lufMhz,
      distanceKm,
      basePathLossDb: voacap.pathLossDb,
      baseSnrDb: voacap.snrDb,
    });
    const propPenaltyDb = dr2wEval.circuitOpen ? 0 : 28;
    const rxPowerDbm = Number(
      (txPowerDbm + txAntennaGainDb + rxAntennaGainDb - dr2wEval.pathLossDb - propPenaltyDb + rfGainOffset).toFixed(1)
    );
    const inPassband = sameFreq && dr2wEval.circuitOpen;
    const snrDb = Number((rxPowerDbm - noiseFloorDbm).toFixed(1));
    const effectiveDbm =
      station.band === rxBand && dr2wEval.circuitOpen ? Math.max(noiseFloorDbm, rxPowerDbm) : noiseFloorDbm;

    return {
      stationId: station.id,
      distanceKm: Math.round(distanceKm),
      bearingToTxDeg,
      rxAntennaGainDb: Number(rxAntennaGainDb.toFixed(1)),
      txAntennaGainDb: Number(txAntennaGainDb.toFixed(1)),
      pathLossDb: dr2wEval.pathLossDb,
      rxPowerDbm,
      noiseFloorDbm,
      snrDb,
      sMeterText: dbmToSMeterText(effectiveDbm, sMeterDbPerStep),
      sMeterNormalized: dbmToNormalizedMeter(effectiveDbm, sMeterDbPerStep),
      auroraFlutter: 0,
      inPassband,
      freqOffsetHz,
      propagationOpen: dr2wEval.circuitOpen,
      propagationReason: dr2wEval.reason,
      propagationRating: dr2wEval.rating,
      reliabilityPct: dr2wEval.reliabilityPct,
      mufMhz: dr2wEval.mufMhz,
      fotMhz: dr2wEval.fotMhz,
      lufMhz: dr2wEval.lufMhz,
      dr2wSnrDb: dr2wEval.dr2wSnrDb,
      dr2wColor: dr2wSnrToHexColor(dr2wEval.dr2wSnrDb, false),
      dr2wSUnit: dr2wSnrToSUnit(dr2wEval.dr2wSnrDb, false),
      dr2wModeHint: dr2wSnrToModeHint(dr2wEval.dr2wSnrDb, false),
    };
  }

  const coupled = applyAntennaPropagationCoupling({
    baseReliabilityPct: voacap.reliabilityPct,
    baseRating: voacap.rating,
    baseCircuitOpen: voacap.circuitOpen,
    antennaGainDb: rxAntennaGainDb,
    noiseRejectionDb: rxPerf.noiseRejectionDb,
  });

  const dr2wSnrDb = computeDr2wAreaSnrDb({
    snrDb: voacap.snrDb,
    reliabilityPct: coupled.reliabilityPct,
    circuitOpen: coupled.circuitOpen,
    rating: coupled.rating,
  });
  const isAurora = coupled.rating === 'Aurora';

  const propPenaltyDb = coupled.circuitOpen ? 0 : 28;
  const rxPowerDbm = Number(
    (txPowerDbm + txAntennaGainDb + rxAntennaGainDb - voacap.pathLossDb - propPenaltyDb + rfGainOffset).toFixed(1)
  );

  const inPassband = sameFreq && coupled.circuitOpen;

  const snrDb = Number((rxPowerDbm - noiseFloorDbm).toFixed(1));
  const effectiveDbm = station.band === rxBand && coupled.circuitOpen ? Math.max(noiseFloorDbm, rxPowerDbm) : noiseFloorDbm;

  const propagationReason =
    !coupled.circuitOpen && voacap.circuitOpen
      ? `Closed: Antenna/SWR attenuation (${coupled.reliabilityPct}% REL · ${rxAntennaGainDb.toFixed(1)} dBi)`
      : voacap.reason;

  return {
    stationId: station.id,
    distanceKm: Math.round(distanceKm),
    bearingToTxDeg,
    rxAntennaGainDb: Number(rxAntennaGainDb.toFixed(1)),
    txAntennaGainDb: Number(txAntennaGainDb.toFixed(1)),
    pathLossDb: voacap.pathLossDb,
    rxPowerDbm,
    noiseFloorDbm,
    snrDb,
    sMeterText: dbmToSMeterText(effectiveDbm, sMeterDbPerStep),
    sMeterNormalized: dbmToNormalizedMeter(effectiveDbm, sMeterDbPerStep),
    auroraFlutter: voacap.auroraFlutter,
    inPassband,
    freqOffsetHz,
    propagationOpen: coupled.circuitOpen,
    propagationReason,
    propagationRating: coupled.rating,
    reliabilityPct: coupled.reliabilityPct,
    mufMhz: voacap.mufMhz,
    fotMhz: voacap.fotMhz,
    lufMhz: voacap.lufMhz,
    dr2wSnrDb,
    dr2wColor: dr2wSnrToHexColor(dr2wSnrDb, isAurora),
    dr2wSUnit: dr2wSnrToSUnit(dr2wSnrDb, isAurora),
    dr2wModeHint: dr2wSnrToModeHint(dr2wSnrDb, isAurora),
  };
}

const MORSE_TABLE: Record<string, string> = {
  A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.', H: '....',
  I: '..', J: '.---', K: '-.-', L: '.-..', M: '--', N: '-.', O: '---', P: '.--.',
  Q: '--.-', R: '.-.', S: '...', T: '-', U: '..-', V: '...-', W: '.--', X: '-..-',
  Y: '-.--', Z: '--..', '0': '-----', '1': '.----', '2': '..---', '3': '...--',
  '4': '....-', '5': '.....', '6': '-....', '7': '--...', '8': '---..', '9': '----.',
  '/': '-..-.', '?': '..--..', '.': '.-.-.-', ',': '--..--', '-': '-....-',
  '+': '.-.-.', '=': '-...-', '@': '.--.-.',
};

export function sanitizeCwText(text: string, maxLen = 80): string {
  return text
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trimStart()
    .slice(0, maxLen);
}

export function hasSendableMorse(text: string): boolean {
  const upper = text.toUpperCase();
  for (let i = 0; i < upper.length; i++) {
    if (MORSE_TABLE[upper[i]]) return true;
  }
  return false;
}

export function textToMorse(text: string): string {
  return text
    .toUpperCase()
    .split('')
    .map((ch) => (ch === ' ' ? '/' : MORSE_TABLE[ch] ?? ''))
    .filter(Boolean)
    .join(' ');
}

export function morseTimeline(text: string, wpm = 15): Array<{ on: boolean; durationMs: number }> {
  const dotMs = Math.round(1200 / Math.max(5, Math.min(40, wpm)));
  const events: Array<{ on: boolean; durationMs: number }> = [];
  const upper = text.toUpperCase();

  for (let i = 0; i < upper.length; i++) {
    const ch = upper[i];
    if (ch === ' ') {
      events.push({ on: false, durationMs: dotMs * 4 });
      continue;
    }
    const code = MORSE_TABLE[ch];
    if (!code) continue;
    for (let j = 0; j < code.length; j++) {
      const sym = code[j];
      events.push({ on: true, durationMs: sym === '-' ? dotMs * 3 : dotMs });
      events.push({ on: false, durationMs: dotMs });
    }
    events.push({ on: false, durationMs: dotMs * 2 });
  }
  return events;
}

export function morseDurationMs(text: string, wpm = 15): number {
  const events = morseTimeline(text, wpm);
  let total = 0;
  for (const ev of events) {
    total += ev.durationMs;
  }
  return total;
}
