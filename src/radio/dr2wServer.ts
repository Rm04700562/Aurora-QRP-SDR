import zlib from 'node:zlib';
import { BandId, Dr2wAreaId, Dr2wLiveDataset } from '../types/radio';
import {
  deriveDr2w60mGrid,
  deriveDr2w160mGrid,
  DR2W_GRID_COLS,
  DR2W_GRID_ROWS,
  DR2W_NATIVE_BANDS,
  getDr2wAreaSpec,
  sfiFromDr2wSsn,
} from './dr2wFeed';

interface DecodedPng {
  width: number;
  height: number;
  bpp: number;
  pixels: Buffer;
}

const DR2W_PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function decodePngBuffer(buf: Buffer): DecodedPng {
  if (buf.length < 24 || !buf.subarray(0, 8).equals(DR2W_PNG_SIG)) {
    throw new Error('Invalid PNG signature');
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 8;
  let colorType = 6;
  const idatChunks: Buffer[] = [];

  while (offset + 12 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const dataEnd = offset + 8 + len;
    if (dataEnd > buf.length) break;
    const data = buf.subarray(offset + 8, dataEnd);
    if (type === 'IHDR' && data.length >= 10) {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + len;
  }

  if (width <= 0 || height <= 0 || bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`Unsupported PNG format (${width}x${height} bpp=${bitDepth} ct=${colorType})`);
  }

  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const pixels = Buffer.alloc(height * stride);

  const paeth = (a: number, b: number, c: number) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };

  for (let y = 0; y < height; y++) {
    const filterType = raw[y * (stride + 1)];
    const rowIn = y * (stride + 1) + 1;
    const rowOut = y * stride;
    for (let x = 0; x < stride; x++) {
      const v = raw[rowIn + x];
      const a = x >= bpp ? pixels[rowOut + x - bpp] : 0;
      const b = y > 0 ? pixels[rowOut - stride + x] : 0;
      const c = y > 0 && x >= bpp ? pixels[rowOut - stride + x - bpp] : 0;
      let out = v;
      if (filterType === 1) out = (v + a) & 255;
      else if (filterType === 2) out = (v + b) & 255;
      else if (filterType === 3) out = (v + ((a + b) >> 1)) & 255;
      else if (filterType === 4) out = (v + paeth(a, b, c)) & 255;
      pixels[rowOut + x] = out;
    }
  }

  return { width, height, bpp, pixels };
}

function getRgb(img: DecodedPng, x: number, y: number): [number, number, number] {
  const cx = Math.max(0, Math.min(img.width - 1, x));
  const cy = Math.max(0, Math.min(img.height - 1, y));
  const i = (cy * img.width + cx) * img.bpp;
  return [img.pixels[i], img.pixels[i + 1], img.pixels[i + 2]];
}

/**
 * Classifies an ink glyph bitmap extracted from DR2W's `[ SSN = XX ]` header string
 * into digit '0'..'9' using connected-hole count and 3x3 zoning features.
 */
function classifyHeaderDigitGlyph(glyph: number[][]): string | null {
  const h = glyph.length;
  const w = glyph[0]?.length ?? 0;
  if (h < 8 || w < 4) return null;

  // Count enclosed background holes (flood-fill from padded border)
  const ph = h + 2;
  const pw = w + 2;
  const vis = Array.from({ length: ph }, () => new Uint8Array(pw));
  const queue: Array<[number, number]> = [[0, 0]];
  vis[0][0] = 1;
  while (queue.length > 0) {
    const [cy, cx] = queue.pop()!;
    for (const [dy, dx] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ]) {
      const ny = cy + dy;
      const nx = cx + dx;
      if (ny < 0 || ny >= ph || nx < 0 || nx >= pw || vis[ny][nx]) continue;
      const isDark = ny >= 1 && ny <= h && nx >= 1 && nx <= w && glyph[ny - 1][nx - 1] === 1;
      if (!isDark) {
        vis[ny][nx] = 1;
        queue.push([ny, nx]);
      }
    }
  }

  let holes = 0;
  let holeCenterY = 0;
  for (let y = 1; y <= h; y++) {
    for (let x = 1; x <= w; x++) {
      if (glyph[y - 1][x - 1] === 0 && !vis[y][x]) {
        holes++;
        let sumY = 0;
        let cnt = 0;
        const hq: Array<[number, number]> = [[y, x]];
        vis[y][x] = 1;
        while (hq.length > 0) {
          const [cy, cx] = hq.pop()!;
          sumY += (cy - 1) / Math.max(1, h - 1);
          cnt++;
          for (const [dy, dx] of [
            [-1, 0],
            [1, 0],
            [0, -1],
            [0, 1],
          ]) {
            const ny = cy + dy;
            const nx = cx + dx;
            if (ny >= 1 && ny <= h && nx >= 1 && nx <= w && glyph[ny - 1][nx - 1] === 0 && !vis[ny][nx]) {
              vis[ny][nx] = 1;
              hq.push([ny, nx]);
            }
          }
        }
        holeCenterY = sumY / Math.max(1, cnt);
      }
    }
  }

  if (holes >= 2) return '8';
  if (holes === 1) {
    if (holeCenterY < 0.42) return '9';
    if (holeCenterY > 0.58) return '6';
    // Distinguish 0 vs 4 by ink density in right-bottom vs center-left
    const midY = Math.floor(h * 0.5);
    const hasBottomRightCurve = glyph[h - 1][w - 1] === 0 && glyph[h - 1][Math.floor(w / 2)] === 1;
    const topLeftInk = glyph[0][0] === 1 || glyph[1][0] === 1;
    if (!topLeftInk && glyph[midY][0] === 1) return '4';
    return hasBottomRightCurve ? '0' : '4';
  }

  // 0 holes: 1, 2, 3, 5, 7 (or rare open-4)
  if (w / h < 0.48) return '1';
  const topRowInk = glyph[0].reduce((a, b) => a + b, 0) / w;
  const botRowInk = glyph[h - 1].reduce((a, b) => a + b, 0) / w;
  if (topRowInk > 0.65 && botRowInk < 0.38) return '7';

  // Distinguish 2, 3, 5 via left-edge vs right-edge ink in upper-mid (y ~ 0.3h) and lower-mid (y ~ 0.72h)
  const uy = Math.floor(h * 0.3);
  const ly = Math.floor(h * 0.72);
  const upLeft = glyph[uy][0] === 1 || glyph[uy][1] === 1;
  const upRight = glyph[uy][w - 1] === 1 || glyph[uy][w - 2] === 1;
  const loLeft = glyph[ly][0] === 1 || glyph[ly][1] === 1;
  const loRight = glyph[ly][w - 1] === 1 || glyph[ly][w - 2] === 1;

  if (upLeft && !upRight && !loLeft && loRight) return '5';
  if (!upLeft && upRight && loLeft && !loRight) return '2';
  if (!upLeft && upRight && !loLeft && loRight) return '3';
  if (botRowInk < 0.38) return '4';
  return '3';
}

export function extractDr2wSsnFromDecodedPng(img: DecodedPng): number | null {
  if (img.width < 920 || img.height < 40) return null;
  const isInk = (x: number, y: number) => {
    const [r, g, b] = getRgb(img, x, y);
    return (r + g + b) / 3 < 150;
  };
  // Scan `[ SSN = XXX ]` header region after `=` (around x=855..908, y=10..24)
  const digits: string[] = [];
  let inGlyph = false;
  let startX = 0;

  for (let x = 855; x <= 908; x++) {
    let colInk = false;
    for (let y = 10; y <= 24; y++) {
      if (isInk(x, y)) {
        colInk = true;
        break;
      }
    }
    if (colInk && !inGlyph) {
      inGlyph = true;
      startX = x;
    } else if (!colInk && inGlyph) {
      inGlyph = false;
      let minY = 24;
      let maxY = 10;
      for (let y = 10; y <= 24; y++) {
        for (let gx = startX; gx < x; gx++) {
          if (isInk(gx, y)) {
            minY = Math.min(minY, y);
            maxY = Math.max(maxY, y);
          }
        }
      }
      const gh = maxY - minY + 1;
      const gw = x - startX;
      // Skip closing `]` bracket (which is taller and at the far right)
      if (gw >= 3 && gh >= 9 && gh <= 15) {
        const glyph: number[][] = [];
        for (let y = minY; y <= maxY; y++) {
          const row: number[] = [];
          for (let gx = startX; gx < x; gx++) {
            row.push(isInk(gx, y) ? 1 : 0);
          }
          glyph.push(row);
        }
        const ch = classifyHeaderDigitGlyph(glyph);
        if (ch) digits.push(ch);
      }
    }
  }

  if (digits.length === 0) return null;
  const parsed = Number(digits.join(''));
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 300 ? parsed : null;
}

/**
 * Decodes a 1091x501 DR2W PNG map into a 648-cell (18x36) array of SNR values (0..50 dB)
 * using the PNG's own colorbar and night-shadow scaling.
 */
export function extractDr2wGridFromPngBuffer(buf: Buffer): { grid: number[]; ssn: number | null } {
  const img = decodePngBuffer(buf);
  const ssn = extractDr2wSsnFromDecodedPng(img);

  // Locate colorbar y bounds at x = 1020 (black borders top & bottom)
  let cbTop = 29;
  let cbBot = 470;
  let foundTop = -1;
  let foundBot = -1;
  for (let y = 20; y < Math.min(img.height, 485); y++) {
    const [r, g, b] = getRgb(img, 1020, y);
    if (r < 12 && g < 12 && b < 12) {
      if (foundTop === -1) foundTop = y;
      foundBot = y;
    }
  }
  if (foundTop > 15 && foundBot > foundTop + 300) {
    cbTop = foundTop + 1;
    cbBot = foundBot - 1;
  }

  const lut: Array<[number, number, number]> = [];
  for (let d = 0; d <= 50; d++) {
    const y = Math.round(cbBot - (d / 50) * (cbBot - cbTop));
    lut.push(getRgb(img, 1020, y));
  }

  const matchPixelDb = (r: number, g: number, b: number): number | null => {
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    if (maxC < 20) return null; // Black gridline or border
    if (maxC - minC < 18) return null; // Grey/white coastline vector

    let bestD = 0;
    let bestDist = Infinity;
    for (let d = 0; d <= 50; d++) {
      const [lr, lg, lb] = lut[d];
      const distDay = (r - lr) ** 2 + (g - lg) ** 2 + (b - lb) ** 2;
      const distNight = (r - lr * 0.495) ** 2 + (g - lg * 0.495) ** 2 + (b - lb * 0.495) ** 2;
      const dist = Math.min(distDay, distNight);
      if (dist < bestDist) {
        bestDist = dist;
        bestD = d;
      }
    }
    return bestDist <= 1800 ? bestD : null;
  };

  const grid = new Array<number>(DR2W_GRID_ROWS * DR2W_GRID_COLS);
  for (let r = 0; r < DR2W_GRID_ROWS; r++) {
    const lat = 85 - r * 10;
    const py = Math.max(33, Math.min(465, Math.round(248.5 - lat * 2.475)));
    for (let c = 0; c < DR2W_GRID_COLS; c++) {
      const lon = -175 + c * 10;
      const px = Math.max(60, Math.min(947, Math.round(58.5 + ((lon + 180) / 360) * 890)));
      const samples: number[] = [];
      for (let dy = -3; dy <= 3; dy += 2) {
        for (let dx = -3; dx <= 3; dx += 2) {
          const [rr, gg, bb] = getRgb(img, Math.max(60, Math.min(947, px + dx)), Math.max(33, Math.min(465, py + dy)));
          const db = matchPixelDb(rr, gg, bb);
          if (db !== null) samples.push(db);
        }
      }
      if (samples.length === 0) {
        grid[r * DR2W_GRID_COLS + c] = 0;
      } else {
        samples.sort((a, b) => a - b);
        grid[r * DR2W_GRID_COLS + c] = samples[Math.floor(samples.length / 2)];
      }
    }
  }

  return { grid, ssn };
}

const datasetCache = new Map<string, { dataset: Dr2wLiveDataset; expiresAt: number }>();
const inFlightFetches = new Map<string, Promise<Dr2wLiveDataset>>();
const CACHE_TTL_MS = 30 * 60 * 1000;

async function fetchBufferWithTimeout(url: string, timeoutMs = 6500): Promise<Buffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return Buffer.from(await res.arrayBuffer());
  } finally {
    clearTimeout(timer);
  }
}

async function fetchDr2wBundleTimestamp(area: Dr2wAreaId, hh: string): Promise<string | undefined> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(
      `https://propagation.dr2w.de/dxprop.php?area=${area}&band=20M&time=${hh}&mode=1`,
      { signal: controller.signal }
    );
    if (!res.ok) return undefined;
    const html = await res.text();
    const match = html.match(/Image bundle generated on:\s*([^<\n]+)/i);
    return match ? match[1].trim() : undefined;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches and decodes all 8 native DR2W propagation maps (`10M..80M`) for the requested
 * area and UTC hour directly from `propagation.dr2w.de` / `img.propagation.dr2w.de`,
 * deriving 60m and 160m strictly from DR2W's decoded 40m & 80m data.
 */
export async function fetchDr2wDataset(
  area: Dr2wAreaId,
  utcHour: number,
  forceRefresh = false
): Promise<Dr2wLiveDataset> {
  const hourInt = ((Math.floor(Number.isFinite(utcHour) ? utcHour : new Date().getUTCHours()) % 24) + 24) % 24;
  const hh = String(hourInt).padStart(2, '0');
  const cacheKey = `${area}:${hh}`;
  const now = Date.now();

  if (!forceRefresh) {
    const cached = datasetCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.dataset;
    }
    const existing = inFlightFetches.get(cacheKey);
    if (existing) return existing;
  }

  const task = (async () => {
    const [bundleGeneratedText, ...bandResults] = await Promise.all([
      fetchDr2wBundleTimestamp(area, hh),
      ...DR2W_NATIVE_BANDS.map(async ({ bandId, dr2wCode }) => {
        const url = `https://img.propagation.dr2w.de/${area}/${dr2wCode}/dr2w_${dr2wCode}_${hh}.png`;
        const buf = await fetchBufferWithTimeout(url);
        const decoded = extractDr2wGridFromPngBuffer(buf);
        return { bandId, decoded };
      }),
    ]);

    const bands = {} as Record<BandId, number[]>;
    let detectedSsn: number | null = null;
    for (const item of bandResults) {
      bands[item.bandId] = item.decoded.grid;
      if (detectedSsn === null && item.decoded.ssn !== null) {
        detectedSsn = item.decoded.ssn;
      }
    }

    bands['60m'] = deriveDr2w60mGrid(bands['40m'], bands['80m']);
    bands['160m'] = deriveDr2w160mGrid(bands['80m']);

    const ssn = detectedSsn ?? 65;
    const sfi = sfiFromDr2wSsn(ssn);
    const areaSpec = getDr2wAreaSpec(area);

    const dataset: Dr2wLiveDataset = {
      area,
      areaLabel: areaSpec.label,
      utcHour: hourInt,
      ssn,
      sfi,
      bundleGeneratedText,
      fetchedAtUtc: `${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`,
      bands,
    };

    datasetCache.set(cacheKey, { dataset, expiresAt: Date.now() + CACHE_TTL_MS });
    if (datasetCache.size > 48) {
      const oldestKey = datasetCache.keys().next().value;
      if (oldestKey) datasetCache.delete(oldestKey);
    }
    return dataset;
  })().finally(() => {
    inFlightFetches.delete(cacheKey);
  });

  inFlightFetches.set(cacheKey, task);
  return task;
}
