import type { QthLocation } from '../types/radio';
import { estimateQthFromTimeZone } from './azimuthalMap';
import { maidenheadFromLatLon } from './physics';

export type GpsLocationSource = 'gps' | 'ip' | 'timezone';

export interface GpsLocateResult {
  ok: boolean;
  qth?: QthLocation;
  source?: GpsLocationSource;
  accuracyMeters?: number | null;
  statusText: string;
  requiresManualReview?: boolean;
}

export interface BrowserGeolocationLike {
  getCurrentPosition: (
    success: (pos: {
      coords: { latitude: number; longitude: number; accuracy?: number | null };
    }) => void,
    error?: (err: { code?: number; message?: string }) => void,
    options?: PositionOptions
  ) => void;
}

export interface LocateOperatorQthDeps {
  geolocation?: BrowserGeolocationLike | null;
  fetchFn?: typeof fetch;
  timeZone?: string;
}

function normalizeLatLonToQth(latRaw: number, lonRaw: number): QthLocation | null {
  if (!Number.isFinite(latRaw) || !Number.isFinite(lonRaw)) return null;
  const lat = Number(Math.max(-89.9, Math.min(89.9, latRaw)).toFixed(4));
  const lon = Number(Math.max(-180, Math.min(180, lonRaw)).toFixed(4));
  return {
    lat,
    lon,
    grid: maidenheadFromLatLon(lat, lon),
  };
}

function getCurrentPositionPromise(
  geo: BrowserGeolocationLike,
  options: PositionOptions
): Promise<{ ok: true; qth: QthLocation; accuracyMeters: number | null } | { ok: false; code: number; message: string }> {
  return new Promise((resolve) => {
    try {
      geo.getCurrentPosition(
        (pos) => {
          const qth = normalizeLatLonToQth(pos.coords.latitude, pos.coords.longitude);
          if (!qth) {
            resolve({ ok: false, code: 2, message: 'GPS returned invalid coordinates.' });
            return;
          }
          const acc =
            typeof pos.coords.accuracy === 'number' && Number.isFinite(pos.coords.accuracy)
              ? Math.round(pos.coords.accuracy)
              : null;
          resolve({ ok: true, qth, accuracyMeters: acc });
        },
        (err) => {
          resolve({
            ok: false,
            code: typeof err?.code === 'number' ? err.code : 2,
            message: (err?.message || '').trim() || 'GPS location unavailable.',
          });
        },
        options
      );
    } catch (err) {
      resolve({
        ok: false,
        code: 2,
        message: err instanceof Error ? err.message : 'Browser geolocation error.',
      });
    }
  });
}

function isPermissionOrPolicyError(code: number, message: string): boolean {
  if (code === 1) return true;
  return /denied|permissions? policy|disabled in this document/i.test(message);
}

/**
 * Resolves the operator's real QTH (lat/lon + Maidenhead grid) using:
 * 1) High-accuracy browser GPS (`enableHighAccuracy: true`)
 * 2) Standard browser Wi-Fi/OS geolocation (`enableHighAccuracy: false`) on timeout/unavailable
 * 3) Server proxy/IP geolocation (`/api/geolocate`) when browser GPS is unavailable or blocked
 * 4) Coarse timezone estimate flagged for optional user confirmation in Settings
 */
export async function locateOperatorQth(deps?: LocateOperatorQthDeps): Promise<GpsLocateResult> {
  const geo =
    deps && 'geolocation' in deps
      ? deps.geolocation
      : typeof navigator !== 'undefined' && navigator.geolocation
      ? navigator.geolocation
      : null;

  const fetchImpl =
    deps?.fetchFn ?? (typeof fetch === 'function' ? fetch.bind(globalThis) : undefined);

  const tz =
    deps?.timeZone ??
    (typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : '');

  let gpsFailureReason = 'Browser GPS unavailable.';

  if (geo) {
    const highAcc = await getCurrentPositionPromise(geo, {
      enableHighAccuracy: true,
      timeout: 4500,
      maximumAge: 30_000,
    });
    if (highAcc.ok) {
      const accSuffix =
        typeof highAcc.accuracyMeters === 'number' && highAcc.accuracyMeters > 0
          ? ` (±${highAcc.accuracyMeters} m)`
          : '';
      return {
        ok: true,
        qth: highAcc.qth,
        source: 'gps',
        accuracyMeters: highAcc.accuracyMeters,
        statusText: `GPS locked: ${highAcc.qth.lat.toFixed(2)}, ${highAcc.qth.lon.toFixed(2)} (${highAcc.qth.grid})${accSuffix}`,
      };
    }

    gpsFailureReason = highAcc.message;

    if (!isPermissionOrPolicyError(highAcc.code, highAcc.message)) {
      const stdAcc = await getCurrentPositionPromise(geo, {
        enableHighAccuracy: false,
        timeout: 5500,
        maximumAge: 300_000,
      });
      if (stdAcc.ok) {
        const accSuffix =
          typeof stdAcc.accuracyMeters === 'number' && stdAcc.accuracyMeters > 0
            ? ` (±${stdAcc.accuracyMeters} m)`
            : '';
        return {
          ok: true,
          qth: stdAcc.qth,
          source: 'gps',
          accuracyMeters: stdAcc.accuracyMeters,
          statusText: `GPS locked: ${stdAcc.qth.lat.toFixed(2)}, ${stdAcc.qth.lon.toFixed(2)} (${stdAcc.qth.grid})${accSuffix}`,
        };
      }
      gpsFailureReason = stdAcc.message || gpsFailureReason;
    }
  }

  // Fallback 1: Server-side header/IP geolocation
  if (fetchImpl) {
    try {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 3500) : null;
      try {
        const qs = tz ? `?tz=${encodeURIComponent(tz)}` : '';
        const resp = await fetchImpl(`/api/geolocate${qs}`, {
          signal: controller?.signal,
        });
        if (resp.ok) {
          const data = (await resp.json().catch(() => null)) as {
            qth?: QthLocation | null;
            source?: string | null;
          } | null;
          const serverQth = data?.qth ? normalizeLatLonToQth(data.qth.lat, data.qth.lon) : null;
          if (serverQth) {
            if (data?.source === 'header' || data?.source === 'ip') {
              return {
                ok: true,
                qth: serverQth,
                source: 'ip',
                accuracyMeters: null,
                statusText: `Network QTH locked: ${serverQth.lat.toFixed(2)}, ${serverQth.lon.toFixed(2)} (${serverQth.grid})`,
              };
            }
            return {
              ok: false,
              qth: serverQth,
              source: 'timezone',
              accuracyMeters: null,
              requiresManualReview: true,
              statusText: `${gpsFailureReason} Estimated ${serverQth.grid} from timezone — confirm or adjust below.`,
            };
          }
        }
      } finally {
        if (timer !== null) clearTimeout(timer);
      }
    } catch {
      // Fall through to local timezone check
    }
  }

  // Fallback 2: Client timezone estimate
  const tzEstimate = tz ? estimateQthFromTimeZone(tz) : null;
  if (tzEstimate) {
    return {
      ok: false,
      qth: tzEstimate,
      source: 'timezone',
      accuracyMeters: null,
      requiresManualReview: true,
      statusText: `${gpsFailureReason} Estimated ${tzEstimate.grid} from timezone — confirm or adjust below.`,
    };
  }

  return {
    ok: false,
    requiresManualReview: true,
    statusText: `${gpsFailureReason} Enter your Grid Square or Lat/Lon manually below.`,
  };
}
