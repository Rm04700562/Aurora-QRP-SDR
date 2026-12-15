import { ADMIN_OPERATOR_CALLSIGN } from './adminAuth';

export type AdminModerationMode = 'disconnect' | 'remove' | 'block';

export interface BlockedCallsignEntry {
  callsign: string;
  reason: string;
  blockedAt: string;
  blockedBy: string;
}

export interface NormalizedModerationRequest {
  ok: true;
  mode: AdminModerationMode;
  stationId: string;
  callsign: string;
  reason: string;
}

export interface InvalidModerationRequest {
  ok: false;
  status: number;
  error: string;
}

/**
 * Clean a user-supplied callsign without falling back to a placeholder string.
 * Returns empty string if input has fewer than 2 valid callsign characters.
 */
export function normalizeTargetCallsign(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9/]/g, '')
    .slice(0, 12);
  return cleaned.length >= 2 ? cleaned : '';
}

export function resolveModerationMode(
  rawMode: unknown,
  banCallsign: unknown
): AdminModerationMode {
  if (rawMode === 'disconnect' || rawMode === 'remove' || rawMode === 'block') {
    return rawMode;
  }
  return Boolean(banCallsign) ? 'block' : 'disconnect';
}

export function validateModerationRequest(
  body: Record<string, unknown> | null | undefined,
  connectedStationCallsign?: string
): NormalizedModerationRequest | InvalidModerationRequest {
  const payload = body ?? {};
  const stationId =
    typeof payload.stationId === 'string' ? payload.stationId.trim().slice(0, 80) : '';
  const explicitCallsign = normalizeTargetCallsign(payload.callsign);
  const resolvedCallsign = explicitCallsign || normalizeTargetCallsign(connectedStationCallsign);
  const mode = resolveModerationMode(payload.mode, payload.banCallsign);

  if (!stationId && !resolvedCallsign) {
    return {
      ok: false,
      status: 400,
      error: 'Enter a valid callsign or select a connected station.',
    };
  }

  if (resolvedCallsign === ADMIN_OPERATOR_CALLSIGN) {
    return {
      ok: false,
      status: 400,
      error: `Cannot remove or block Net Control operator ${ADMIN_OPERATOR_CALLSIGN}.`,
    };
  }

  const defaultReason =
    mode === 'block'
      ? `Blocked from program by ${ADMIN_OPERATOR_CALLSIGN} Net Control`
      : mode === 'remove'
      ? `Removed from registry by ${ADMIN_OPERATOR_CALLSIGN} Net Control`
      : `Disconnected by ${ADMIN_OPERATOR_CALLSIGN} Net Control`;

  const reason =
    typeof payload.reason === 'string' && payload.reason.trim()
      ? payload.reason.trim().slice(0, 120)
      : defaultReason;

  return {
    ok: true,
    mode,
    stationId,
    callsign: resolvedCallsign,
    reason,
  };
}
