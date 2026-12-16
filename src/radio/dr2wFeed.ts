import { BandId, Dr2wAreaId, Dr2wLiveDataset, PropagationConditions } from '../types/radio';

export interface Dr2wAreaSpec {
  id: Dr2wAreaId;
  label: string;
  lat: number;
  lon: number;
}

export const DR2W_AREAS: ReadonlyArray<Dr2wAreaSpec> = [
  { id: 'europe', label: 'Europe', lat: 50, lon: 10 },
  { id: 'africa', label: 'Africa', lat: 0, lon: 20 },
  { id: 'n-america', label: 'North America', lat: 40, lon: -100 },
  { id: 's-america', label: 'South America', lat: -15, lon: -60 },
  { id: 'asia', label: 'Asia', lat: 35, lon: 105 },
  { id: 'australia', label: 'Australia', lat: -25, lon: 135 },
];

export const DR2W_NATIVE_BANDS: ReadonlyArray<{ bandId: BandId; dr2wCode: string }> = [
  { bandId: '10m', dr2wCode: '10M' },
  { bandId: '12m', dr2wCode: '12M' },
  { bandId: '15m', dr2wCode: '15M' },
  { bandId: '17m', dr2wCode: '17M' },
  { bandId: '20m', dr2wCode: '20M' },
  { bandId: '30m', dr2wCode: '30M' },
  { bandId: '40m', dr2wCode: '40M' },
  { bandId: '80m', dr2wCode: '80M' },
];

export const DR2W_GRID_ROWS = 18;
export const DR2W_GRID_COLS = 36;
export const DR2W_GRID_LEN = DR2W_GRID_ROWS * DR2W_GRID_COLS;

function haversineRad(lat1Deg: number, lon1Deg: number, lat2Deg: number, lon2Deg: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2Deg - lat1Deg);
  const dLon = toRad(lon2Deg - lon1Deg);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1Deg)) * Math.cos(toRad(lat2Deg)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function getDr2wAreaSpec(areaId: Dr2wAreaId): Dr2wAreaSpec {
  return DR2W_AREAS.find((a) => a.id === areaId) ?? DR2W_AREAS[0];
}

export function resolveNearestDr2wArea(qth?: { lat: number; lon: number }): Dr2wAreaId {
  if (!qth || !Number.isFinite(qth.lat) || !Number.isFinite(qth.lon)) {
    return 'europe';
  }
  let best = DR2W_AREAS[0];
  let bestDist = Infinity;
  for (const area of DR2W_AREAS) {
    const d = haversineRad(qth.lat, qth.lon, area.lat, area.lon);
    if (d < bestDist) {
      bestDist = d;
      best = area;
    }
  }
  return best.id;
}

export function sfiFromDr2wSsn(ssn: number): number {
  const clamped = Math.max(0, Math.min(260, ssn));
  return Math.round(Math.max(65, Math.min(250, 63.7 + 0.728 * clamped + 0.00089 * clamped * clamped)));
}

/**
 * Samples a decoded 18x36 DR2W SNR grid (0..50 dB) at arbitrary (lat, lon) via wrap-aware bilinear interpolation.
 * At exact 10° grid centers (lat = 85 - r*10, lon = -175 + c*10), returns the exact decoded cell value.
 */
export function sampleDr2wGridSnrDb(grid: ReadonlyArray<number> | undefined, lat: number, lon: number): number {
  if (!grid || grid.length !== DR2W_GRID_LEN) return 0;
  const clampedLat = Math.max(-85, Math.min(85, lat));
  const normLon = ((((lon + 180) % 360) + 360) % 360) - 180;

  const rf = (85 - clampedLat) / 10;
  const r0 = Math.max(0, Math.min(DR2W_GRID_ROWS - 1, Math.floor(rf)));
  const r1 = Math.max(0, Math.min(DR2W_GRID_ROWS - 1, Math.ceil(rf)));
  const tr = rf - r0;

  const cf = (normLon + 175) / 10;
  const c0Raw = Math.floor(cf);
  const tc = cf - c0Raw;
  const c0 = ((c0Raw % DR2W_GRID_COLS) + DR2W_GRID_COLS) % DR2W_GRID_COLS;
  const c1 = (c0 + 1) % DR2W_GRID_COLS;

  const v00 = grid[r0 * DR2W_GRID_COLS + c0] ?? 0;
  const v01 = grid[r0 * DR2W_GRID_COLS + c1] ?? 0;
  const v10 = grid[r1 * DR2W_GRID_COLS + c0] ?? 0;
  const v11 = grid[r1 * DR2W_GRID_COLS + c1] ?? 0;

  const top = v00 * (1 - tc) + v01 * tc;
  const bot = v10 * (1 - tc) + v11 * tc;
  return Number((top * (1 - tr) + bot * tr).toFixed(1));
}

/**
 * Derives 60m (5.357 MHz) propagation strictly from DR2W's decoded 40m and 80m grids.
 */
export function deriveDr2w60mGrid(grid40m: ReadonlyArray<number>, grid80m: ReadonlyArray<number>): number[] {
  const out = new Array<number>(DR2W_GRID_LEN);
  for (let i = 0; i < DR2W_GRID_LEN; i++) {
    const g40 = grid40m[i] ?? 0;
    const g80 = grid80m[i] ?? 0;
    const blended = Math.round(g40 * 0.55 + g80 * 0.45);
    out[i] = Math.max(0, Math.min(50, blended));
  }
  return out;
}

/**
 * Derives 160m (1.84 MHz) Top Band propagation strictly from DR2W's decoded 80m grid,
 * modeling 160m MF D-layer daytime absorption when 80m is closed/weak and ~12 dB path scaling at night.
 */
export function deriveDr2w160mGrid(grid80m: ReadonlyArray<number>): number[] {
  const out = new Array<number>(DR2W_GRID_LEN);
  for (let i = 0; i < DR2W_GRID_LEN; i++) {
    const g80 = grid80m[i] ?? 0;
    if (g80 < 16) {
      out[i] = Math.min(2, Math.round(g80 * 0.1));
    } else {
      out[i] = Math.max(0, Math.min(44, Math.round(g80 * 0.72 - 10)));
    }
  }
  return out;
}

/**
 * Returns true when `conditions` carries live DR2W dataset and is NOT overridden by a manual simulation preset.
 */
export function isLiveDr2wActive(conditions: PropagationConditions): boolean {
  if (!conditions.dr2wDataset) return false;
  if (conditions.sourceLabel === 'Operator Override') return false;
  const p = conditions.presetName;
  if (
    p === 'Balanced DX' ||
    p === 'Solar Max Opening' ||
    p === 'Aurora Storm' ||
    p === 'Quiet Low-Band Night' ||
    p === 'Custom'
  ) {
    return false;
  }
  return true;
}

export function buildConditionsFromDr2wDataset(
  dataset: Dr2wLiveDataset,
  nowMs = Date.now()
): PropagationConditions {
  const d = new Date(nowMs);
  const utcHourExact = Number((d.getUTCHours() + d.getUTCMinutes() / 60).toFixed(2));
  const nextHourMs = (Math.floor(nowMs / 3_600_000) + 1) * 3_600_000;
  const nextStamp = `${new Date(nextHourMs).toISOString().slice(0, 13)}:00 UTC`.replace('T', ' ');
  const stamp = `${d.toISOString().slice(0, 13)}:00 UTC`.replace('T', ' ');

  return {
    sfi: dataset.sfi,
    ssn: dataset.ssn,
    kIndex: 1,
    aIndex: 5,
    auroraActive: false,
    sporadicE: false,
    greylineBoost: true,
    utcHour: Number.isFinite(dataset.utcHour) ? dataset.utcHour : utcHourExact,
    presetName: 'DR2W Live',
    lastUpdatedUtc: stamp,
    nextUpdateUtc: nextStamp,
    observedAtUtc: dataset.bundleGeneratedText ?? dataset.fetchedAtUtc,
    sourceLabel: `DR2W Live (${dataset.areaLabel})`,
    timestampMs: nowMs,
    dr2wDataset: dataset,
  };
}
