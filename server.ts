import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import type {
  AntennaId,
  BandId,
  CallsignRecord,
  Dr2wAreaId,
  DxClusterSpot,
  PropagationConditions,
  QsoEntry,
  RadioMode,
  RemoteStation,
} from './src/types/radio';
import {
  buildConditionsFromDr2wDataset,
  calculateBearingDeg,
  computeHourlyPropagationSnapshot,
  DEFAULT_TX_POWER_W,
  evaluateVoacapPath,
  getMsUntilNextUtcHour,
  getNextTopOfHourUtcLabel,
  isLiveDr2wActive,
  isPropagationSnapshotStale,
  maidenheadFromLatLon,
  MAX_TX_POWER_W,
  resolveNearestDr2wArea,
  ssnFromSfi,
  syncLivePropagationClock,
} from './src/radio/physics';
import {
  evaluateRoamingAiLink,
  resolveEffectivePropagation,
  type ClientPropagationOverride,
} from './src/radio/roamingAiLink';
import { estimateQthFromTimeZone } from './src/radio/azimuthalMap';
import { fetchDr2wDataset } from './src/radio/dr2wServer';
import {
  formatHrCallsign,
  getHrCountrySpec,
  isValidHamCallsign,
  pruneExpiredClusterSpots,
  resolveGridForCallsign,
  resolvePrefixCountryInfo,
  sanitizeFt8Message,
  sanitizeJttyText,
  sanitizeRttyText,
} from './src/radio/digitalModes';
import { sanitizeStationPowerW } from './src/radio/vfoSync';

import {
  ADMIN_OPERATOR_CALLSIGN,
  AdminAuthManager,
  SaltedPasscodeHash,
} from './src/server/adminAuth';
import {
  BlockedCallsignEntry,
  normalizeTargetCallsign,
  validateModerationRequest,
} from './src/server/adminModeration';
import {
  getArrlNewsStatusMetadata,
  getArrlNewsVoiceBulletin,
  getMsUntilNextArrlNewsUpdate,
  pollAndRefreshArrlNews,
  resolveArrlNewsBand,
  shouldPollArrlNews,
} from './src/server/arrlNewsService';
import {
  getHam40mQsoAudio,
  getHam40mQsoMetadata,
  normalizeHam40mTopicIndex,
  prewarmHam40mQso,
} from './src/server/ham40mQsoService';
import {
  buildRoamingAiRosterClusterSpots,
  focusRoamingAiOperator,
  generateRoamingAiCqAudio,
  generateRoamingAiQsoReply,
  getActiveRoamingAiRoster,
  getCurrentRoamingAiState,
  prewarmRoamingAiCqAudio,
  resetRoamingAiSession,
  roamToNextBand,
  rotateBackgroundRoamingRoster,
  setRoamingAiTransmitting,
  summonRoamingAiToFrequency,
} from './src/server/roamingAiQsoService';
import { deriveLogbookOwnerKey, QsoLogStore } from './src/server/qsoLogStore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const ADMIN_SESSION_SECRET = process.env.ADMIN_SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const CALLSIGN_STORE_PATH = path.resolve(__dirname, '.aurora-callsigns.json');
const QSO_LOG_STORE_PATH = path.resolve(__dirname, '.aurora-qso-logbook.json');

interface ClientConnection {
  ws: WebSocket;
  station: RemoteStation;
  lastRfActivityAt?: number;
}

interface AssignedRadioIdentity {
  radioId: string;
  callsign: string;
  type: 'HR' | 'HAM';
  countryCode: string;
  countryName: string;
  grid: string;
  assignedAt: string;
}

const clients = new Map<string, ClientConnection>();
const bannedCallsigns = new Set<string>();
const blockedMeta = new Map<string, BlockedCallsignEntry>();
const adminAuth = new AdminAuthManager({
  sessionSecret: ADMIN_SESSION_SECRET,
  getEnvPasscode: () => process.env.ADMIN_PASSCODE ?? '',
  onClaimedCredChange: () => {
    saveCallsignStore();
  },
});

let sharedPropagation: PropagationConditions = computeHourlyPropagationSnapshot(Date.now());

const divisionCounters = new Map<string, number>();
const assignedRadios = new Map<string, AssignedRadioIdentity>();

const callsignRegistry: CallsignRecord[] = [
  {
    id: 'reg-zs1ar',
    callsign: ADMIN_OPERATOR_CALLSIGN,
    type: 'HAM',
    countryCode: 'ZA',
    countryName: 'South Africa',
    divisionPrefix: '44',
    cqZone: 38,
    ituZone: 57,
    operatorName: `${ADMIN_OPERATOR_CALLSIGN} Net Control (Cape Town)`,
    grid: 'JF96',
    createdAt: '2026-11-24 08:00 UTC',
  },
];

function loadCallsignStore() {
  try {
    if (!fs.existsSync(CALLSIGN_STORE_PATH)) return;
    const raw = fs.readFileSync(CALLSIGN_STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as {
      divisionCounters?: Record<string, number>;
      registry?: CallsignRecord[];
      assignedRadios?: Record<string, AssignedRadioIdentity>;
      bannedCallsigns?: string[];
      blockedMeta?: Record<string, BlockedCallsignEntry>;
      claimedAdminCred?: SaltedPasscodeHash | null;
    };
    if (parsed.divisionCounters) {
      for (const [div, count] of Object.entries(parsed.divisionCounters)) {
        if (typeof count === 'number' && Number.isFinite(count) && count >= 1) {
          divisionCounters.set(div, count);
        }
      }
    }
    if (Array.isArray(parsed.registry) && parsed.registry.length > 0) {
      callsignRegistry.splice(
        0,
        callsignRegistry.length,
        ...parsed.registry.map((rec) => {
          const geo = resolvePrefixCountryInfo(rec.callsign);
          const countrySpec = getHrCountrySpec(rec.countryCode || geo?.countryCode || 'GB');
          return {
            ...rec,
            divisionPrefix: rec.divisionPrefix ?? geo?.divisionPrefix ?? countrySpec.division,
            cqZone: rec.cqZone ?? geo?.cqZone ?? countrySpec.cqZone,
            ituZone: rec.ituZone ?? geo?.ituZone ?? countrySpec.ituZone,
            grid: rec.callsign === ADMIN_OPERATOR_CALLSIGN ? 'JF96' : rec.grid,
          };
        })
      );
      if (!callsignRegistry.some((rec) => rec.callsign === ADMIN_OPERATOR_CALLSIGN)) {
        callsignRegistry.unshift({
          id: 'reg-zs1ar',
          callsign: ADMIN_OPERATOR_CALLSIGN,
          type: 'HAM',
          countryCode: 'ZA',
          countryName: 'South Africa',
          divisionPrefix: '44',
          cqZone: 38,
          ituZone: 57,
          operatorName: `${ADMIN_OPERATOR_CALLSIGN} Net Control (Cape Town)`,
          grid: 'JF96',
          createdAt: '2026-11-24 08:00 UTC',
        });
      }
    }
    if (parsed.assignedRadios) {
      for (const [rid, ident] of Object.entries(parsed.assignedRadios)) {
        if (ident && typeof ident.callsign === 'string') {
          assignedRadios.set(
            rid,
            ident.callsign === ADMIN_OPERATOR_CALLSIGN ? { ...ident, grid: 'JF96' } : ident
          );
        }
      }
    }
    if (Array.isArray(parsed.bannedCallsigns)) {
      for (const call of parsed.bannedCallsigns) {
        const clean = normalizeTargetCallsign(call);
        if (clean && clean !== ADMIN_OPERATOR_CALLSIGN) {
          bannedCallsigns.add(clean);
        }
      }
    }
    if (parsed.blockedMeta && typeof parsed.blockedMeta === 'object') {
      for (const [call, entry] of Object.entries(parsed.blockedMeta)) {
        const clean = normalizeTargetCallsign(call);
        if (clean && clean !== ADMIN_OPERATOR_CALLSIGN && entry && typeof entry.reason === 'string') {
          bannedCallsigns.add(clean);
          blockedMeta.set(clean, {
            callsign: clean,
            reason: entry.reason.slice(0, 120),
            blockedAt: typeof entry.blockedAt === 'string' ? entry.blockedAt : nowUtcLabel(),
            blockedBy: typeof entry.blockedBy === 'string' ? entry.blockedBy : ADMIN_OPERATOR_CALLSIGN,
          });
        }
      }
    }
    if (parsed.claimedAdminCred) {
      adminAuth.loadClaimedCred(parsed.claimedAdminCred);
    }
  } catch {
    // Ignore malformed store file on boot
  }
}

function getBlockedEntries(): BlockedCallsignEntry[] {
  return Array.from(bannedCallsigns)
    .sort()
    .map((callsign) => {
      const meta = blockedMeta.get(callsign);
      return (
        meta ?? {
          callsign,
          reason: `Blocked by ${ADMIN_OPERATOR_CALLSIGN} Net Control`,
          blockedAt: '',
          blockedBy: ADMIN_OPERATOR_CALLSIGN,
        }
      );
    });
}

function saveCallsignStore() {
  try {
    const payload = {
      divisionCounters: Object.fromEntries(divisionCounters.entries()),
      registry: callsignRegistry.slice(0, 300),
      assignedRadios: Object.fromEntries(assignedRadios.entries()),
      bannedCallsigns: Array.from(bannedCallsigns),
      blockedMeta: Object.fromEntries(blockedMeta.entries()),
      claimedAdminCred: adminAuth.getClaimedCred(),
    };
    fs.writeFileSync(CALLSIGN_STORE_PATH, JSON.stringify(payload, null, 2), 'utf8');
  } catch {
    // Ignore write failure in read-only sandboxes
  }
}

loadCallsignStore();

const dxClusterSpots: DxClusterSpot[] = [];

function pruneServerClusterSpots(nowMs = Date.now()): boolean {
  const valid = pruneExpiredClusterSpots(dxClusterSpots, nowMs);
  if (valid.length === dxClusterSpots.length) return false;
  dxClusterSpots.splice(0, dxClusterSpots.length, ...valid);
  broadcastToAll({ type: 'cluster:sync', spots: dxClusterSpots });
  return true;
}

function upsertRoamingAiClusterSpots(spots: DxClusterSpot[]) {
  for (let i = dxClusterSpots.length - 1; i >= 0; i -= 1) {
    if (dxClusterSpots[i].id.startsWith('spot-roaming-ai-')) {
      dxClusterSpots.splice(i, 1);
    }
  }
  for (let i = spots.length - 1; i >= 0; i -= 1) {
    dxClusterSpots.unshift(spots[i]);
  }
  while (dxClusterSpots.length > 100) dxClusterSpots.pop();
  broadcastToAll({ type: 'cluster:sync', spots: dxClusterSpots });
}

function broadcastRoamingAiState(conditions: PropagationConditions = sharedPropagation) {
  const state = getCurrentRoamingAiState(conditions);
  const roamingStations = getActiveRoamingAiRoster(conditions);
  broadcastToAll({ type: 'roaming-ai:state', state, roamingStations });
}

// Permanent, uncapped disk-backed store for real user-logged QSOs (only removed manually)
const qsoLogStore = new QsoLogStore(QSO_LOG_STORE_PATH);

function nowUtcLabel(): string {
  return new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

function sanitizeCallsign(raw: unknown): string {
  if (typeof raw !== 'string') return 'OPERATOR';
  const cleaned = raw.toUpperCase().replace(/[^A-Z0-9/]/g, '').slice(0, 12);
  return cleaned || 'OPERATOR';
}

function isSameRoom(a: RemoteStation, b: RemoteStation): boolean {
  if (a.groupId === 'open-hf' && b.groupId === 'open-hf') {
    return true;
  }
  if (a.serverId === 'global' && b.serverId === 'global') {
    // On Global QRP Mesh, 'open-hf' hears everyone on Global or same group
    if (a.groupId === 'open-hf' || b.groupId === 'open-hf') return true;
    return a.groupId === b.groupId;
  }
  return a.serverId === b.serverId && a.groupId === b.groupId;
}

function broadcastAllStations() {
  const allStations = Array.from(clients.values()).map((c) => c.station);
  for (const conn of clients.values()) {
    if (conn.ws.readyState !== WebSocket.OPEN) continue;
    const roomStations = allStations.filter((s) => isSameRoom(conn.station, s));
    conn.ws.send(
      JSON.stringify({
        type: 'station:list',
        stations: roomStations,
        globalStations: allStations,
      })
    );
  }
}

function broadcastToAll(payloadObj: Record<string, unknown>) {
  const payload = JSON.stringify(payloadObj);
  for (const conn of clients.values()) {
    if (conn.ws.readyState === WebSocket.OPEN) {
      conn.ws.send(payload);
    }
  }
}

function relayToRoomPeers(
  senderId: string,
  senderStation: RemoteStation,
  payloadObj: Record<string, unknown>,
  options: { requireFreqAndProp?: boolean; maxFreqDeltaHz?: number; weakSignalDigital?: boolean } | boolean = true
) {
  const opts =
    typeof options === 'boolean'
      ? { requireFreqAndProp: options, maxFreqDeltaHz: 2200, weakSignalDigital: false }
      : {
          requireFreqAndProp: options.requireFreqAndProp ?? true,
          maxFreqDeltaHz: options.maxFreqDeltaHz ?? 2200,
          weakSignalDigital: options.weakSignalDigital ?? false,
        };
  const payload = JSON.stringify(payloadObj);
  for (const [peerId, peer] of clients.entries()) {
    if (
      peerId === senderId ||
      !isSameRoom(senderStation, peer.station) ||
      peer.ws.readyState !== WebSocket.OPEN
    ) {
      continue;
    }
    if (opts.requireFreqAndProp) {
      if (senderStation.band !== peer.station.band) continue;
      if (Math.abs(senderStation.frequencyHz - peer.station.frequencyHz) > opts.maxFreqDeltaHz) continue;
      const voacap = evaluateVoacapPath({
        bandId: senderStation.band,
        txQth: senderStation.qth,
        rxQth: peer.station.qth,
        powerW: senderStation.powerW,
        conditions: sharedPropagation,
      });
      const weakDigitalOpen = opts.weakSignalDigital && voacap.reliabilityPct >= 4;
      if (!voacap.circuitOpen && !weakDigitalOpen) continue;
    }
    peer.ws.send(payload);
  }
}

function relayBandRfActivity(
  senderId: string,
  senderStation: RemoteStation,
  activity: {
    mode: RadioMode;
    audioOffsetHz?: number;
    rttyShiftHz?: number;
    durationMs: number;
    rms?: number;
  }
) {
  const payload = JSON.stringify({
    type: 'rf:activity',
    fromId: senderId,
    band: senderStation.band,
    frequencyHz: senderStation.frequencyHz,
    mode: activity.mode,
    powerW: senderStation.powerW,
    qth: senderStation.qth,
    audioOffsetHz: activity.audioOffsetHz,
    rttyShiftHz: activity.rttyShiftHz,
    durationMs: activity.durationMs,
    rms: activity.rms,
  });
  for (const [peerId, peer] of clients.entries()) {
    if (
      peerId === senderId ||
      !isSameRoom(senderStation, peer.station) ||
      peer.station.band !== senderStation.band ||
      peer.ws.readyState !== WebSocket.OPEN
    ) {
      continue;
    }
    peer.ws.send(payload);
  }
}

function broadcastPropagation(meta?: { originClientId?: string; clientSeq?: number }) {
  broadcastToAll({
    type: 'propagation:state',
    conditions: sharedPropagation,
    ...(meta?.originClientId ? { originClientId: meta.originClientId } : {}),
    ...(typeof meta?.clientSeq === 'number' ? { clientSeq: meta.clientSeq } : {}),
  });
}

let pendingArrlNewsSync: Promise<void> | null = null;
async function syncArrlNewsBulletin(prewarmAllBands = true): Promise<void> {
  if (pendingArrlNewsSync) return pendingArrlNewsSync;
  pendingArrlNewsSync = pollAndRefreshArrlNews(sharedPropagation, { prewarmAllBands })
    .then((result) => {
      if (result.changed) {
        broadcastToAll({
          type: 'arrl-news:updated',
          version: result.version,
          headlinesFingerprint: result.headlinesFingerprint,
          updatedUtc: result.updatedUtc,
          nextUpdateUtc: result.nextUpdateUtc,
          headlines: result.headlines,
          source: result.source,
        });
      }
    })
    .catch(() => {
      // Non-fatal; next scheduled check or client request retries cleanly
    })
    .finally(() => {
      pendingArrlNewsSync = null;
    });
  return pendingArrlNewsSync;
}

const PROPAGATION_REFRESH_MS = 3_600_000;
let pendingPropagationRefresh: Promise<PropagationConditions> | null = null;
let lastPropagationSyncedBucket = -1;

async function fetchLiveDr2wConditions(params?: {
  area?: Dr2wAreaId;
  utcHour?: number;
  forceRefresh?: boolean;
}): Promise<PropagationConditions> {
  const nowMs = Date.now();
  const currentUtcHour = new Date(nowMs).getUTCHours();
  const area = params?.area ?? 'europe';
  const targetUtcHour =
    typeof params?.utcHour === 'number' && Number.isFinite(params.utcHour)
      ? ((Math.floor(params.utcHour) % 24) + 24) % 24
      : currentUtcHour;

  const dataset = await fetchDr2wDataset(area, targetUtcHour, Boolean(params?.forceRefresh));
  const built = buildConditionsFromDr2wDataset(dataset, nowMs);
  if (targetUtcHour === currentUtcHour) {
    const d = new Date(nowMs);
    return {
      ...built,
      utcHour: Number((d.getUTCHours() + d.getUTCMinutes() / 60).toFixed(2)),
    };
  }
  return built;
}

async function refreshHourlyPropagation(forceRefresh = false): Promise<PropagationConditions> {
  if (pendingPropagationRefresh && !forceRefresh) {
    return pendingPropagationRefresh;
  }

  pendingPropagationRefresh = (async () => {
    const nowMs = Date.now();
    try {
      sharedPropagation = await fetchLiveDr2wConditions({
        area: 'europe',
        forceRefresh: true,
      });
    } catch {
      sharedPropagation = computeHourlyPropagationSnapshot(nowMs);
    }

    lastPropagationSyncedBucket = Math.floor(nowMs / 3_600_000);
    broadcastPropagation();
    void syncArrlNewsBulletin(true);
    return sharedPropagation;
  })().finally(() => {
    pendingPropagationRefresh = null;
  });

  return pendingPropagationRefresh;
}

async function ensureFreshHourlyPropagation(): Promise<PropagationConditions> {
  const nowMs = Date.now();
  const currentBucket = Math.floor(nowMs / 3_600_000);
  if (
    pendingPropagationRefresh ||
    lastPropagationSyncedBucket !== currentBucket ||
    isPropagationSnapshotStale(sharedPropagation, nowMs)
  ) {
    return refreshHourlyPropagation();
  }
  sharedPropagation = syncLivePropagationClock(sharedPropagation, nowMs);
  return sharedPropagation;
}

const VALID_DR2W_AREAS: ReadonlySet<Dr2wAreaId> = new Set<Dr2wAreaId>([
  'europe',
  'africa',
  'n-america',
  's-america',
  'asia',
  'australia',
]);

function parsePropagationQueryParams(source: Record<string, unknown>): {
  area: Dr2wAreaId;
  utcHour?: number;
} {
  const lat = Number(source.lat);
  const lon = Number(source.lon);
  const rawHour = Number(source.utcHour);
  const rawArea = typeof source.area === 'string' ? source.area.trim().toLowerCase() : '';
  const requestedArea =
    rawArea === 'north_america' ? 'n-america' : rawArea === 'south_america' ? 's-america' : rawArea;
  const area: Dr2wAreaId =
    Number.isFinite(lat) && Number.isFinite(lon) && source.lat !== undefined && source.lon !== undefined
      ? resolveNearestDr2wArea({ lat, lon })
      : VALID_DR2W_AREAS.has(requestedArea as Dr2wAreaId)
      ? (requestedArea as Dr2wAreaId)
      : 'europe';
  const utcHour =
    Number.isFinite(rawHour) && rawHour >= 0 && rawHour < 24 && source.utcHour !== undefined
      ? Math.floor(rawHour)
      : undefined;
  return { area, utcHour };
}

function verifyAdminBearer(authHeader: string | undefined): boolean {
  return adminAuth.verifyBearer(authHeader);
}

function requireLogbookOwnerKey(req: express.Request, res: express.Response): string | null {
  const ownerKey = deriveLogbookOwnerKey(req.header('x-logbook-owner'));
  if (!ownerKey) {
    res.status(401).json({ error: 'Private logbook owner key required.' });
    return null;
  }
  return ownerKey;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      connectedStations: clients.size,
      maxPowerW: MAX_TX_POWER_W,
      propagation: sharedPropagation,
    });
  });

  app.get('/api/propagation', async (req, res) => {
    const { area, utcHour } = parsePropagationQueryParams(req.query as Record<string, unknown>);
    const nowMs = Date.now();
    const currentUtcHour = new Date(nowMs).getUTCHours();

    let conditions: PropagationConditions;
    if (area === 'europe' && (utcHour === undefined || utcHour === currentUtcHour)) {
      conditions = await ensureFreshHourlyPropagation();
    } else {
      try {
        conditions = await fetchLiveDr2wConditions({ area, utcHour, forceRefresh: false });
        if (utcHour === undefined || utcHour === currentUtcHour) {
          areaPropCache.set(area, { conditions, fetchedAtMs: nowMs });
        }
      } catch {
        conditions = await ensureFreshHourlyPropagation();
      }
    }

    res.json({
      conditions: {
        ...conditions,
        nextUpdateUtc: conditions.nextUpdateUtc ?? getNextTopOfHourUtcLabel(nowMs),
      },
      voacapEngine: 'DR2W DX Propagation (VOACAPL / dr2w.de)',
      refreshIntervalMs: PROPAGATION_REFRESH_MS,
      nextUpdateInMs: getMsUntilNextUtcHour(nowMs),
    });
  });

  app.post('/api/propagation/refresh', async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const { area, utcHour } = parsePropagationQueryParams(body);
    const nowMs = Date.now();
    const currentUtcHour = new Date(nowMs).getUTCHours();

    let conditions: PropagationConditions;
    if (area === 'europe' && (utcHour === undefined || utcHour === currentUtcHour)) {
      conditions = await refreshHourlyPropagation(true);
    } else {
      try {
        conditions = await fetchLiveDr2wConditions({ area, utcHour, forceRefresh: true });
        if (utcHour === undefined || utcHour === currentUtcHour) {
          areaPropCache.set(area, { conditions, fetchedAtMs: nowMs });
        }
      } catch {
        conditions = await refreshHourlyPropagation(true);
      }
    }

    res.json({
      conditions,
      voacapEngine: 'DR2W DX Propagation (VOACAPL / dr2w.de)',
      refreshIntervalMs: PROPAGATION_REFRESH_MS,
      nextUpdateInMs: getMsUntilNextUtcHour(nowMs),
    });
  });

  app.get('/api/arrl-news/meta', async (_req, res) => {
    const conditions = await ensureFreshHourlyPropagation();
    res.json(getArrlNewsStatusMetadata(conditions, Date.now()));
  });

  app.get('/api/arrl-news/audio', async (req, res) => {
    const band = resolveArrlNewsBand(req.query.band ?? '20m');
    if (!band) {
      res.status(400).json({ error: 'Unsupported ARRL News band. Use band=20m or band=80m.' });
      return;
    }
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    try {
      const conditions = await ensureFreshHourlyPropagation();
      const payload = await getArrlNewsVoiceBulletin(band, conditions, forceRefresh);
      res.json(payload);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to generate ARRL News AI voice broadcast.';
      const status = message.includes('GEMINI_API_KEY') ? 503 : 502;
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/ham40m-qso/meta', (_req, res) => {
    res.json(getHam40mQsoMetadata());
  });

  app.get('/api/ham40m-qso/audio', async (req, res) => {
    const topicIndex = normalizeHam40mTopicIndex(req.query.topic ?? 0);
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    try {
      const conditions = await ensureFreshHourlyPropagation();
      const payload = await getHam40mQsoAudio(topicIndex, conditions, forceRefresh);
      res.json(payload);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to generate 40m ham radio AI conversation.';
      const status = message.includes('GEMINI_API_KEY') ? 503 : 502;
      res.status(status).json({ error: message });
    }
  });

  // -------------------------------------------------------------------------
  // Roaming AI HF Operator & Full Interactive QSO API
  // -------------------------------------------------------------------------
  const getNonBlockingPropagationSnapshot = (): PropagationConditions => {
    const nowMs = Date.now();
    const currentBucket = Math.floor(nowMs / 3_600_000);
    if (
      !pendingPropagationRefresh &&
      (lastPropagationSyncedBucket !== currentBucket ||
        isPropagationSnapshotStale(sharedPropagation, nowMs))
    ) {
      void refreshHourlyPropagation();
    }
    return syncLivePropagationClock(sharedPropagation, nowMs);
  };

  const areaPropCache = new Map<Dr2wAreaId, { conditions: PropagationConditions; fetchedAtMs: number }>();
  const AREA_PROP_CACHE_TTL_MS = 30 * 60_000;

  const getPropagationForUserQth = async (userQth?: {
    lat: number;
    lon: number;
    grid: string;
  }): Promise<PropagationConditions> => {
    const base = getNonBlockingPropagationSnapshot();
    if (!userQth || base.sourceLabel === 'Operator Override') {
      return base;
    }
    const targetArea = resolveNearestDr2wArea(userQth);
    if (base.dr2wDataset?.area === targetArea || targetArea === 'europe') {
      return base;
    }
    const nowMs = Date.now();
    const cached = areaPropCache.get(targetArea);
    if (cached && nowMs - cached.fetchedAtMs < AREA_PROP_CACHE_TTL_MS) {
      return syncLivePropagationClock(cached.conditions, nowMs);
    }
    const liveFetch = fetchLiveDr2wConditions({ area: targetArea, forceRefresh: false })
      .then((cond) => {
        areaPropCache.set(targetArea, { conditions: cond, fetchedAtMs: Date.now() });
        return cond;
      })
      .catch(() => base);

    return await Promise.race([
      liveFetch,
      new Promise<PropagationConditions>((resolve) => {
        setTimeout(() => resolve(cached ? syncLivePropagationClock(cached.conditions, Date.now()) : base), 350);
      }),
    ]);
  };

  let roamingAiTxTimer: ReturnType<typeof setTimeout> | null = null;
  const clearRoamingAiTxTimer = () => {
    if (roamingAiTxTimer) {
      clearTimeout(roamingAiTxTimer);
      roamingAiTxTimer = null;
    }
  };
  const scheduleRoamingAiTxRelease = (holdMs: number) => {
    clearRoamingAiTxTimer();
    roamingAiTxTimer = setTimeout(() => {
      roamingAiTxTimer = null;
      setRoamingAiTransmitting(false);
      broadcastRoamingAiState();
    }, holdMs);
  };

  app.get('/api/roaming-ai/state', async (req, res) => {
    const rawLat = Number(req.query.lat);
    const rawLon = Number(req.query.lon);
    const userQth =
      Number.isFinite(rawLat) && Number.isFinite(rawLon) && req.query.lat !== undefined && req.query.lon !== undefined
        ? {
            lat: rawLat,
            lon: rawLon,
            grid:
              typeof req.query.grid === 'string' && req.query.grid.trim()
                ? req.query.grid.trim().slice(0, 8)
                : maidenheadFromLatLon(rawLat, rawLon),
          }
        : undefined;
    const userAntennaId =
      typeof req.query.antennaId === 'string' && req.query.antennaId.trim()
        ? (req.query.antennaId.trim() as AntennaId)
        : 'yagi5';
    const rawPowerW = Number(req.query.powerW);
    const userPowerW =
      Number.isFinite(rawPowerW) && rawPowerW > 0 ? Math.max(5, Math.min(1500, rawPowerW)) : 15;
    const allowedBands: BandId[] = ['10m', '12m', '15m', '17m', '20m', '30m', '40m', '60m', '80m', '160m'];
    const rawBand = typeof req.query.band === 'string' ? req.query.band : '';
    const preferredBand = allowedBands.includes(rawBand as BandId) ? (rawBand as BandId) : undefined;

    const conditions = await getPropagationForUserQth(userQth);
    let state = getCurrentRoamingAiState(conditions);

    // If user QTH is supplied and no QSO is in progress, ensure the roaming operator is on a genuinely open band for them
    if (userQth && state.status !== 'in_qso' && !state.activePartnerCallsign) {
      const isDifferentBand = Boolean(preferredBand && state.station.band !== preferredBand);
      const link = !isDifferentBand
        ? evaluateRoamingAiLink({
            station: state.station,
            userQth,
            rxBand: state.station.band,
            rxFrequencyHz: state.station.frequencyHz,
            rxMode: state.station.mode,
            userAntennaId,
            userRotorHeadingDeg: calculateBearingDeg(userQth, state.station.qth),
            userPowerW,
            conditions,
          })
        : null;

      if (isDifferentBand || !link?.twoWayOpen) {
        const roamed = roamToNextBand(conditions, {
          force: true,
          preferredBand,
          userQth,
          userAntennaId,
          userPowerW,
        });
        state = roamed.state;
        const roster = getActiveRoamingAiRoster(conditions, { userQth, userAntennaId, userPowerW });
        upsertRoamingAiClusterSpots(buildRoamingAiRosterClusterSpots(roster));
        broadcastRoamingAiState(conditions);
        void prewarmRoamingAiCqAudio(conditions);
      }
    }

    const roamingStations = getActiveRoamingAiRoster(conditions, { userQth, userAntennaId, userPowerW });
    res.json({ state, roamingStations });
  });

  app.post('/api/roaming-ai/focus', async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const operatorIdOrCallsign =
      typeof body.operatorId === 'string' && body.operatorId.trim()
        ? body.operatorId.trim()
        : typeof body.callsign === 'string' && body.callsign.trim()
        ? body.callsign.trim()
        : '';
    if (!operatorIdOrCallsign) {
      res.status(400).json({ error: 'operatorId or callsign is required.' });
      return;
    }
    const rawQth = body.userQth as { lat?: number; lon?: number; grid?: string } | undefined;
    const userQth =
      rawQth && Number.isFinite(Number(rawQth.lat)) && Number.isFinite(Number(rawQth.lon))
        ? {
            lat: Number(rawQth.lat),
            lon: Number(rawQth.lon),
            grid: typeof rawQth.grid === 'string' ? rawQth.grid.slice(0, 8) : 'IO91',
          }
        : undefined;
    const userAntennaId = typeof body.userAntennaId === 'string' ? (body.userAntennaId as AntennaId) : undefined;
    const userPowerW =
      typeof body.userPowerW === 'number' && Number.isFinite(body.userPowerW)
        ? Math.max(5, Math.min(1500, body.userPowerW))
        : 15;
    const conditions = await getPropagationForUserQth(userQth);
    const focused = focusRoamingAiOperator(operatorIdOrCallsign, conditions, {
      userQth,
      userAntennaId,
      userPowerW,
    });
    if (!focused) {
      res.status(404).json({ error: 'Roaming operator not found.' });
      return;
    }
    const roamingStations = getActiveRoamingAiRoster(conditions, { userQth, userAntennaId, userPowerW });
    upsertRoamingAiClusterSpots(buildRoamingAiRosterClusterSpots(roamingStations));
    broadcastRoamingAiState(conditions);
    void prewarmRoamingAiCqAudio(conditions);
    res.json({ state: focused, roamingStations });
  });

  app.post('/api/roaming-ai/roam', async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const allowedBands: BandId[] = ['10m', '12m', '15m', '17m', '20m', '30m', '40m', '80m'];
    const rawBand = typeof body.band === 'string' ? body.band : '';
    const preferredBand = allowedBands.includes(rawBand as BandId) ? (rawBand as BandId) : undefined;
    const preferredOperatorId =
      typeof body.operatorId === 'string' && body.operatorId.trim()
        ? body.operatorId.trim()
        : typeof body.callsign === 'string' && body.callsign.trim()
        ? body.callsign.trim()
        : undefined;
    const rawQth = body.userQth as { lat?: number; lon?: number; grid?: string } | undefined;
    const userQth =
      rawQth && Number.isFinite(Number(rawQth.lat)) && Number.isFinite(Number(rawQth.lon))
        ? {
            lat: Number(rawQth.lat),
            lon: Number(rawQth.lon),
            grid: typeof rawQth.grid === 'string' ? rawQth.grid.slice(0, 8) : 'IO91',
          }
        : undefined;
    const userAntennaId = typeof body.userAntennaId === 'string' ? (body.userAntennaId as AntennaId) : undefined;
    const userRotorHeadingDeg =
      typeof body.userRotorHeadingDeg === 'number' && Number.isFinite(body.userRotorHeadingDeg)
        ? body.userRotorHeadingDeg
        : undefined;
    const userPowerW =
      typeof body.userPowerW === 'number' && Number.isFinite(body.userPowerW)
        ? Math.max(5, Math.min(1500, body.userPowerW))
        : 15;

    const serverConditions = await getPropagationForUserQth(userQth);
    const conditions = resolveEffectivePropagation(
      serverConditions,
      body.propagation as ClientPropagationOverride | undefined
    );
    clearRoamingAiTxTimer();
    setRoamingAiTransmitting(false);
    const result = roamToNextBand(conditions, {
      force: true,
      preferredBand,
      preferredOperatorId,
      userQth,
      userAntennaId,
      userRotorHeadingDeg,
      userPowerW,
    });
    const roamingStations = getActiveRoamingAiRoster(conditions, { userQth, userAntennaId, userPowerW });
    upsertRoamingAiClusterSpots(buildRoamingAiRosterClusterSpots(roamingStations));
    broadcastRoamingAiState(conditions);
    void prewarmRoamingAiCqAudio(conditions);
    res.json({ state: result.state, roamed: result.roamed, roamingStations });
  });

  app.post('/api/roaming-ai/summon', async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const allowedBands: BandId[] = ['10m', '12m', '15m', '17m', '20m', '30m', '40m', '60m', '80m', '160m'];
    const band: BandId =
      typeof body.band === 'string' && allowedBands.includes(body.band as BandId)
        ? (body.band as BandId)
        : '20m';
    const frequencyHz =
      typeof body.frequencyHz === 'number' && Number.isFinite(body.frequencyHz)
        ? body.frequencyHz
        : 14_235_000;
    const mode = typeof body.mode === 'string' ? (body.mode as RadioMode) : undefined;
    const preferredOperatorId =
      typeof body.operatorId === 'string' && body.operatorId.trim()
        ? body.operatorId.trim()
        : typeof body.callsign === 'string' && body.callsign.trim()
        ? body.callsign.trim()
        : undefined;
    const userCallsign = typeof body.userCallsign === 'string' ? sanitizeCallsign(body.userCallsign) : undefined;
    const rawQth = body.userQth as { lat?: number; lon?: number; grid?: string } | undefined;
    const userQth =
      rawQth && Number.isFinite(Number(rawQth.lat)) && Number.isFinite(Number(rawQth.lon))
        ? {
            lat: Number(rawQth.lat),
            lon: Number(rawQth.lon),
            grid: typeof rawQth.grid === 'string' ? rawQth.grid.slice(0, 8) : 'IO91',
          }
        : undefined;
    const userAntennaId = typeof body.userAntennaId === 'string' ? (body.userAntennaId as AntennaId) : undefined;
    const userRotorHeadingDeg =
      typeof body.userRotorHeadingDeg === 'number' && Number.isFinite(body.userRotorHeadingDeg)
        ? body.userRotorHeadingDeg
        : undefined;
    const userPowerW =
      typeof body.userPowerW === 'number' && Number.isFinite(body.userPowerW) ? body.userPowerW : undefined;
    const userSwr =
      typeof body.userSwr === 'number' && Number.isFinite(body.userSwr) ? body.userSwr : undefined;
    const atuMatchFactor =
      typeof body.atuMatchFactor === 'number' && Number.isFinite(body.atuMatchFactor)
        ? Math.max(0, Math.min(1, body.atuMatchFactor))
        : 0;

    const serverConditions = await getPropagationForUserQth(userQth);
    const conditions = resolveEffectivePropagation(
      serverConditions,
      body.propagation as ClientPropagationOverride | undefined
    );
    const result = summonRoamingAiToFrequency({
      band,
      frequencyHz,
      mode,
      preferredOperatorId,
      userCallsign,
      userQth,
      userAntennaId,
      userRotorHeadingDeg,
      userPowerW,
      userSwr,
      atuMatchFactor,
      propagation: conditions,
    });
    if (result.reachable) {
      clearRoamingAiTxTimer();
      setRoamingAiTransmitting(false);
      const roster = getActiveRoamingAiRoster(conditions, { userQth, userAntennaId, userPowerW });
      upsertRoamingAiClusterSpots(buildRoamingAiRosterClusterSpots(roster));
      broadcastRoamingAiState(conditions);
      void prewarmRoamingAiCqAudio(conditions);
    }
    res.json({
      state: result.state,
      roamingStations: getActiveRoamingAiRoster(conditions, { userQth, userAntennaId, userPowerW }),
      reachable: result.reachable,
      noCopyReason: result.noCopyReason,
      recommendedBearingDeg: result.recommendedBearingDeg,
      openBandsHint: result.openBandsHint,
    });
  });

  app.get('/api/roaming-ai/cq-audio', async (req, res) => {
    try {
      const rawLat = Number(req.query.lat);
      const rawLon = Number(req.query.lon);
      const preferredOperatorId =
        typeof req.query.operatorId === 'string' && req.query.operatorId.trim()
          ? req.query.operatorId.trim()
          : typeof req.query.callsign === 'string' && req.query.callsign.trim()
          ? req.query.callsign.trim()
          : undefined;
      const userQth =
        Number.isFinite(rawLat) && Number.isFinite(rawLon) && req.query.lat !== undefined && req.query.lon !== undefined
          ? {
              lat: rawLat,
              lon: rawLon,
              grid:
                typeof req.query.grid === 'string' && req.query.grid.trim()
                  ? req.query.grid.trim().slice(0, 8)
                  : maidenheadFromLatLon(rawLat, rawLon),
            }
          : undefined;
      const serverConditions = await getPropagationForUserQth(userQth);
      const hasPropOverride =
        req.query.sfi !== undefined ||
        req.query.kIndex !== undefined ||
        req.query.utcHour !== undefined ||
        req.query.auroraActive !== undefined ||
        req.query.useLiveDr2w !== undefined;
      const conditions = hasPropOverride
        ? resolveEffectivePropagation(serverConditions, {
            sfi: req.query.sfi !== undefined ? Number(req.query.sfi) : undefined,
            ssn: req.query.ssn !== undefined ? Number(req.query.ssn) : undefined,
            kIndex: req.query.kIndex !== undefined ? Number(req.query.kIndex) : undefined,
            aIndex: req.query.aIndex !== undefined ? Number(req.query.aIndex) : undefined,
            utcHour: req.query.utcHour !== undefined ? Number(req.query.utcHour) : undefined,
            auroraActive:
              req.query.auroraActive !== undefined ? req.query.auroraActive === '1' || req.query.auroraActive === 'true' : undefined,
            sporadicE:
              req.query.sporadicE !== undefined ? req.query.sporadicE === '1' || req.query.sporadicE === 'true' : undefined,
            useLiveDr2w:
              req.query.useLiveDr2w !== undefined ? req.query.useLiveDr2w === '1' || req.query.useLiveDr2w === 'true' : undefined,
          })
        : serverConditions;

      const userAntennaId =
        typeof req.query.antennaId === 'string' && req.query.antennaId.trim()
          ? (req.query.antennaId.trim() as AntennaId)
          : undefined;
      const rawHeading = Number(req.query.headingDeg);
      const userRotorHeadingDeg =
        req.query.headingDeg !== undefined && Number.isFinite(rawHeading) ? rawHeading : undefined;
      const rawPower = Number(req.query.powerW);
      const userPowerW = req.query.powerW !== undefined && Number.isFinite(rawPower) ? rawPower : 100;
      const rawSwr = Number(req.query.swr);
      const userSwr = req.query.swr !== undefined && Number.isFinite(rawSwr) ? rawSwr : undefined;
      const rawAtu = Number(req.query.atuMatchFactor);
      const atuMatchFactor =
        req.query.atuMatchFactor !== undefined && Number.isFinite(rawAtu)
          ? Math.max(0, Math.min(1, rawAtu))
          : 0;

      if (userQth && userAntennaId) {
        const targetState = preferredOperatorId
          ? focusRoamingAiOperator(preferredOperatorId, conditions, { userQth, userAntennaId, userPowerW }) ??
            getCurrentRoamingAiState(conditions)
          : getCurrentRoamingAiState(conditions);
        const link = evaluateRoamingAiLink({
          station: targetState.station,
          userQth,
          rxBand: targetState.station.band,
          rxFrequencyHz: targetState.station.frequencyHz,
          rxMode: targetState.station.mode,
          userAntennaId,
          userRotorHeadingDeg: userRotorHeadingDeg ?? 0,
          userPowerW,
          userSwr,
          atuMatchFactor,
          conditions,
        });
        if (!link.canUserHearAi) {
          res.json({
            noCopy: true,
            noCopyReason:
              link.noCopyReason ||
              `Cannot copy ${targetState.station.callsign} — check antenna heading (${Math.round(
                link.bearingToAiDeg
              )}°) and band propagation.`,
            state: targetState,
            audioBase64: '',
            text: '',
          });
          return;
        }
      }

      const payload = await generateRoamingAiCqAudio(conditions, preferredOperatorId);
      setRoamingAiTransmitting(true);
      broadcastRoamingAiState();
      const holdMs = Math.min(18_000, Math.max(8_000, (payload.text?.length ?? 110) * 65));
      scheduleRoamingAiTxRelease(holdMs);
      res.json(payload);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to generate roaming AI CQ audio.';
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/roaming-ai/qso-turn', async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const userCallsign = sanitizeCallsign(body.userCallsign);
      const rawQth = body.userQth as { lat?: number; lon?: number; grid?: string } | undefined;
      const userQth =
        rawQth && Number.isFinite(Number(rawQth.lat)) && Number.isFinite(Number(rawQth.lon))
          ? {
              lat: Number(rawQth.lat),
              lon: Number(rawQth.lon),
              grid: typeof rawQth.grid === 'string' ? rawQth.grid.slice(0, 8) : 'IO91',
            }
          : { lat: 51.5, lon: -0.1, grid: 'IO91' };

      const serverConditions = await getPropagationForUserQth(userQth);
      const conditions = resolveEffectivePropagation(
        serverConditions,
        body.propagation as ClientPropagationOverride | undefined
      );
      const currentState = getCurrentRoamingAiState(conditions);
      const allowedBands: BandId[] = ['10m', '12m', '15m', '17m', '20m', '30m', '40m', '60m', '80m', '160m'];
      const band: BandId =
        typeof body.band === 'string' && allowedBands.includes(body.band as BandId)
          ? (body.band as BandId)
          : currentState.station.band;
      const frequencyHz =
        typeof body.frequencyHz === 'number' && Number.isFinite(body.frequencyHz)
          ? body.frequencyHz
          : currentState.station.frequencyHz;
      const mode: RadioMode =
        typeof body.mode === 'string' ? (body.mode as RadioMode) : currentState.station.mode;
      const userAntennaId = typeof body.userAntennaId === 'string' ? (body.userAntennaId as AntennaId) : undefined;
      const userRotorHeadingDeg =
        typeof body.userRotorHeadingDeg === 'number' && Number.isFinite(body.userRotorHeadingDeg)
          ? body.userRotorHeadingDeg
          : undefined;
      const userSwr =
        typeof body.userSwr === 'number' && Number.isFinite(body.userSwr) ? body.userSwr : undefined;
      const atuMatchFactor =
        typeof body.atuMatchFactor === 'number' && Number.isFinite(body.atuMatchFactor)
          ? Math.max(0, Math.min(1, body.atuMatchFactor))
          : 0;

      const response = await generateRoamingAiQsoReply({
        userCallsign,
        userQth,
        userMessage: typeof body.userMessage === 'string' ? body.userMessage.slice(0, 500) : undefined,
        userAudioBase64: typeof body.userAudioBase64 === 'string' ? body.userAudioBase64 : undefined,
        userAudioMimeType: typeof body.userAudioMimeType === 'string' ? body.userAudioMimeType : undefined,
        band,
        frequencyHz,
        mode,
        userPowerW: typeof body.userPowerW === 'number' ? body.userPowerW : 100,
        userAntennaId,
        userRotorHeadingDeg,
        userSwr,
        atuMatchFactor,
        userAntennaName: typeof body.userAntennaName === 'string' ? body.userAntennaName : undefined,
        snrDb: typeof body.snrDb === 'number' ? body.snrDb : undefined,
        propagation: conditions,
        resetSession: Boolean(body.resetSession),
        autoSummonToFreq: Boolean(body.autoSummonToFreq),
      });

      if (!response.noCopy) {
        if (
          response.state.operatorId !== currentState.operatorId ||
          response.state.station.band !== currentState.station.band ||
          response.state.station.frequencyHz !== currentState.station.frequencyHz
        ) {
          const roster = getActiveRoamingAiRoster(conditions, { userQth, userAntennaId });
          upsertRoamingAiClusterSpots(buildRoamingAiRosterClusterSpots(roster));
        }

        setRoamingAiTransmitting(true);
        broadcastRoamingAiState(conditions);
        const txHoldMs = Math.min(34_000, Math.max(4_000, response.replyText.length * 55));
        scheduleRoamingAiTxRelease(txHoldMs);
      }

      res.json(response);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to generate roaming AI QSO reply.';
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/roaming-ai/reset', (req, res) => {
    clearRoamingAiTxTimer();
    setRoamingAiTransmitting(false);
    const conditions = getNonBlockingPropagationSnapshot();
    const userCallsign = sanitizeCallsign(req.body?.userCallsign);
    const state = resetRoamingAiSession(userCallsign, conditions);
    const roamingStations = getActiveRoamingAiRoster(conditions);
    broadcastRoamingAiState(conditions);
    res.json({ state, roamingStations });
  });

  app.get('/api/stations', (req, res) => {
    const serverId = typeof req.query.serverId === 'string' ? req.query.serverId : undefined;
    const groupId = typeof req.query.groupId === 'string' ? req.query.groupId : undefined;
    const list = Array.from(clients.values())
      .map((c) => c.station)
      .filter((s) => (!serverId || s.serverId === serverId) && (!groupId || s.groupId === groupId));
    res.json({ stations: list });
  });

  const ipGeoCache = new Map<
    string,
    { qth: { lat: number; lon: number; grid: string } | null; expiresAtMs: number }
  >();

  const extractPublicClientIp = (req: express.Request): string | null => {
    const candidates: string[] = [];
    const xff = req.header('x-forwarded-for');
    if (xff) {
      candidates.push(...xff.split(',').map((s) => s.trim()));
    }
    const cfIp = req.header('cf-connecting-ip');
    if (cfIp) candidates.push(cfIp.trim());
    const xReal = req.header('x-real-ip');
    if (xReal) candidates.push(xReal.trim());
    if (req.socket?.remoteAddress) candidates.push(req.socket.remoteAddress.trim());

    for (const raw of candidates) {
      if (!raw) continue;
      const ip = raw.startsWith('::ffff:') ? raw.slice(7) : raw;
      if (
        ip === '127.0.0.1' ||
        ip === '::1' ||
        ip === 'localhost' ||
        ip.startsWith('10.') ||
        ip.startsWith('192.168.') ||
        /^172\.(1[6-9]|2[0-9]|3[01])\./.test(ip) ||
        /^f[cd][0-9a-f:]+$/i.test(ip) ||
        ip.startsWith('fe80:')
      ) {
        continue;
      }
      return ip;
    }
    return null;
  };

  app.get('/api/geolocate', async (req, res) => {
    let lat: number | null = null;
    let lon: number | null = null;

    const coordHeader =
      req.header('x-appengine-citylatlong') ?? req.header('x-client-geo-location') ?? '';
    if (coordHeader && coordHeader.includes(',')) {
      const [rawLat, rawLon] = coordHeader.split(',').map(Number);
      if (
        Number.isFinite(rawLat) &&
        Number.isFinite(rawLon) &&
        Math.abs(rawLat) <= 90 &&
        Math.abs(rawLon) <= 180 &&
        (rawLat !== 0 || rawLon !== 0)
      ) {
        lat = rawLat;
        lon = rawLon;
      }
    }

    if (lat === null || lon === null) {
      const hdrLat = Number(
        req.header('cf-iplatitude') ??
          req.header('x-geo-latitude') ??
          req.header('x-vercel-ip-latitude')
      );
      const hdrLon = Number(
        req.header('cf-iplongitude') ??
          req.header('x-geo-longitude') ??
          req.header('x-vercel-ip-longitude')
      );
      if (
        Number.isFinite(hdrLat) &&
        Number.isFinite(hdrLon) &&
        Math.abs(hdrLat) <= 90 &&
        Math.abs(hdrLon) <= 180 &&
        (hdrLat !== 0 || hdrLon !== 0)
      ) {
        lat = hdrLat;
        lon = hdrLon;
      }
    }

    if (lat !== null && lon !== null) {
      res.json({
        source: 'header',
        qth: {
          lat: Number(lat.toFixed(4)),
          lon: Number(lon.toFixed(4)),
          grid: maidenheadFromLatLon(lat, lon),
        },
      });
      return;
    }

    // Attempt cached public IP geolocation when proxy geo headers are absent
    const clientIp = extractPublicClientIp(req);
    if (clientIp) {
      const nowMs = Date.now();
      const cached = ipGeoCache.get(clientIp);
      if (cached && nowMs < cached.expiresAtMs) {
        if (cached.qth) {
          res.json({ source: 'ip', qth: cached.qth });
          return;
        }
      } else {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 2200);
        try {
          const resp = await fetch(`https://ipwho.is/${encodeURIComponent(clientIp)}`, {
            signal: controller.signal,
            headers: { Accept: 'application/json' },
          });
          if (resp.ok) {
            const payload = (await resp.json().catch(() => null)) as {
              success?: boolean;
              latitude?: number;
              longitude?: number;
            } | null;
            if (
              payload?.success &&
              typeof payload.latitude === 'number' &&
              typeof payload.longitude === 'number' &&
              Number.isFinite(payload.latitude) &&
              Number.isFinite(payload.longitude)
            ) {
              const qth = {
                lat: Number(payload.latitude.toFixed(4)),
                lon: Number(payload.longitude.toFixed(4)),
                grid: maidenheadFromLatLon(payload.latitude, payload.longitude),
              };
              if (ipGeoCache.size > 500) ipGeoCache.clear();
              ipGeoCache.set(clientIp, { qth, expiresAtMs: nowMs + 3_600_000 });
              res.json({ source: 'ip', qth });
              return;
            }
          }
          ipGeoCache.set(clientIp, { qth: null, expiresAtMs: nowMs + 300_000 });
        } catch {
          ipGeoCache.set(clientIp, { qth: null, expiresAtMs: nowMs + 120_000 });
        } finally {
          clearTimeout(timer);
        }
      }
    }

    // Fallback to client timezone or proxy country header if available
    const tzParam = typeof req.query.tz === 'string' ? req.query.tz.trim() : '';
    const tzQth = tzParam ? estimateQthFromTimeZone(tzParam) : null;
    if (tzQth) {
      res.json({ source: 'timezone', qth: tzQth });
      return;
    }

    const countryHdr = (
      req.header('x-appengine-country') ??
      req.header('cf-ipcountry') ??
      req.header('x-country-code') ??
      ''
    )
      .trim()
      .toUpperCase();
    if (/^[A-Z]{2}$/.test(countryHdr) && countryHdr !== 'XX' && countryHdr !== 'T1') {
      const countrySpec = getHrCountrySpec(countryHdr);
      res.json({ source: 'timezone', qth: countrySpec.defaultQth });
      return;
    }

    res.json({ source: null, qth: null });
  });

  // -------------------------------------------------------------------------
  // Call Sign & HR Registry API (Permanent Radio Assignment, 001+ per Country)
  // -------------------------------------------------------------------------
  app.get('/api/callsigns', (_req, res) => {
    res.json({ records: callsignRegistry });
  });

  app.get('/api/callsigns/assigned', (req, res) => {
    const radioId = typeof req.query.radioId === 'string' ? req.query.radioId.trim().slice(0, 64) : '';
    if (!radioId) {
      res.json({ assigned: false, record: null });
      return;
    }
    const assigned = assignedRadios.get(radioId);
    if (!assigned || bannedCallsigns.has(assigned.callsign)) {
      res.json({ assigned: false, blocked: Boolean(assigned && bannedCallsigns.has(assigned.callsign)), record: null });
      return;
    }
    const countrySpec = getHrCountrySpec(assigned.countryCode);
    res.json({
      assigned: true,
      record: assigned,
      defaultQth: countrySpec.defaultQth,
    });
  });

  app.post('/api/callsigns/hr', (req, res) => {
    const body = req.body ?? {};
    const radioId = typeof body.radioId === 'string' ? body.radioId.trim().slice(0, 64) : '';
    if (radioId && assignedRadios.has(radioId)) {
      const existing = assignedRadios.get(radioId)!;
      const existingRecord = callsignRegistry.find((r) => r.callsign === existing.callsign) ?? {
        id: `assigned-${existing.callsign.toLowerCase()}`,
        callsign: existing.callsign,
        type: existing.type,
        countryCode: existing.countryCode,
        countryName: existing.countryName,
        operatorName: existing.callsign,
        grid: existing.grid,
        createdAt: existing.assignedAt,
      };
      const existingCountry = getHrCountrySpec(existing.countryCode);
      res.status(200).json({
        record: existingRecord,
        defaultQth: existingCountry.defaultQth,
        permanentlyAssigned: true,
        alreadyAssigned: true,
      });
      return;
    }

    const countryCode = typeof body.countryCode === 'string' ? body.countryCode.trim().toUpperCase() : 'GB';
    const countrySpec = getHrCountrySpec(countryCode);
    const operatorName =
      typeof body.operatorName === 'string' && body.operatorName.trim()
        ? body.operatorName.trim().slice(0, 40)
        : `${countrySpec.name} Operator`;
    const grid =
      typeof body.grid === 'string' && body.grid.trim()
        ? body.grid.trim().toUpperCase().slice(0, 8)
        : countrySpec.defaultQth.grid;

    const currentCounter = divisionCounters.get(countrySpec.division) ?? 1;
    let candidate = formatHrCallsign(countrySpec.code, currentCounter);
    let nextNum = currentCounter;
    while (
      (callsignRegistry.some((r) => r.callsign === candidate) || bannedCallsigns.has(candidate)) &&
      nextNum < 9999
    ) {
      nextNum += 1;
      candidate = formatHrCallsign(countrySpec.code, nextNum);
    }
    divisionCounters.set(countrySpec.division, nextNum + 1);

    const createdAt = nowUtcLabel();
    const record: CallsignRecord = {
      id: `hr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      callsign: candidate,
      type: 'HR',
      countryCode: countrySpec.code,
      countryName: countrySpec.name,
      divisionPrefix: countrySpec.division,
      cqZone: countrySpec.cqZone,
      ituZone: countrySpec.ituZone,
      operatorName,
      grid,
      createdAt,
    };
    callsignRegistry.unshift(record);
    if (callsignRegistry.length > 300) callsignRegistry.pop();

    if (radioId) {
      assignedRadios.set(radioId, {
        radioId,
        callsign: record.callsign,
        type: 'HR',
        countryCode: countrySpec.code,
        countryName: countrySpec.name,
        grid,
        assignedAt: createdAt,
      });
    }
    saveCallsignStore();

    res.status(201).json({
      record,
      defaultQth: countrySpec.defaultQth,
      permanentlyAssigned: true,
      alreadyAssigned: false,
    });
  });

  app.post('/api/callsigns/register', (req, res) => {
    const body = req.body ?? {};
    const radioId = typeof body.radioId === 'string' ? body.radioId.trim().slice(0, 64) : '';
    if (radioId && assignedRadios.has(radioId)) {
      const existing = assignedRadios.get(radioId)!;
      const existingRecord = callsignRegistry.find((r) => r.callsign === existing.callsign) ?? {
        id: `assigned-${existing.callsign.toLowerCase()}`,
        callsign: existing.callsign,
        type: existing.type,
        countryCode: existing.countryCode,
        countryName: existing.countryName,
        operatorName: existing.callsign,
        grid: existing.grid,
        createdAt: existing.assignedAt,
      };
      res.status(200).json({
        record: existingRecord,
        permanentlyAssigned: true,
        alreadyAssigned: true,
      });
      return;
    }

    const callsign = sanitizeCallsign(body.callsign);
    if (!isValidHamCallsign(callsign)) {
      res.status(400).json({
        error: 'Enter a valid licensed amateur callsign (e.g. ZS1ROM, M0ABC, K2XYZ). Non-hams can generate an HR callsign.',
      });
      return;
    }
    if (bannedCallsigns.has(callsign)) {
      res.status(403).json({ error: 'This callsign has been removed by net administration.' });
      return;
    }
    const prefixInfo = resolvePrefixCountryInfo(callsign);
    const countryCode =
      typeof body.countryCode === 'string' && body.countryCode.trim()
        ? body.countryCode.trim().toUpperCase()
        : prefixInfo?.countryCode ?? 'ZA';
    const countrySpec = getHrCountrySpec(countryCode);
    const resolvedCountryName =
      prefixInfo && prefixInfo.countryCode === countryCode ? prefixInfo.countryName : countrySpec.name;
    const operatorName =
      typeof body.operatorName === 'string' && body.operatorName.trim()
        ? body.operatorName.trim().slice(0, 40)
        : callsign;
    const fallbackGrid = resolveGridForCallsign(callsign, [], callsignRegistry) || countrySpec.defaultQth.grid;
    const grid =
      typeof body.grid === 'string' && body.grid.trim()
        ? body.grid.trim().toUpperCase().slice(0, 8)
        : fallbackGrid;

    const existingIdx = callsignRegistry.findIndex((r) => r.callsign === callsign);
    const createdAt = nowUtcLabel();
    const record: CallsignRecord = {
      id: existingIdx >= 0 ? callsignRegistry[existingIdx].id : `ham-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      callsign,
      type: 'HAM',
      countryCode,
      countryName: resolvedCountryName,
      divisionPrefix: prefixInfo?.divisionPrefix ?? countrySpec.division,
      cqZone: prefixInfo?.cqZone ?? countrySpec.cqZone,
      ituZone: prefixInfo?.ituZone ?? countrySpec.ituZone,
      operatorName,
      grid,
      createdAt,
    };
    if (existingIdx >= 0) callsignRegistry.splice(existingIdx, 1);
    callsignRegistry.unshift(record);

    if (radioId) {
      assignedRadios.set(radioId, {
        radioId,
        callsign: record.callsign,
        type: 'HAM',
        countryCode,
        countryName: resolvedCountryName,
        grid,
        assignedAt: createdAt,
      });
    }
    saveCallsignStore();

    res.status(201).json({
      record,
      defaultQth: prefixInfo?.qth ?? countrySpec.defaultQth,
      permanentlyAssigned: true,
      alreadyAssigned: false,
    });
  });

  // -------------------------------------------------------------------------
  // Live DX Cluster API
  // -------------------------------------------------------------------------
  app.get('/api/cluster', (_req, res) => {
    pruneServerClusterSpots();
    res.json({ spots: dxClusterSpots });
  });

  app.post('/api/cluster', (req, res) => {
    pruneServerClusterSpots();
    const body = req.body ?? {};
    const spotter = sanitizeCallsign(body.spotter);
    const dxCall = sanitizeCallsign(body.dxCall);
    if (bannedCallsigns.has(spotter)) {
      res.status(403).json({ error: `This callsign is blocked by ${ADMIN_OPERATOR_CALLSIGN} Net Control.` });
      return;
    }
    const band = (body.band as BandId) || '20m';
    const frequencyHz = Number(body.frequencyHz) || 14_250_000;
    const mode = (body.mode as RadioMode) || 'USB';
    if (!dxCall) {
      res.status(400).json({ error: 'DX Callsign is required' });
      return;
    }
    const spot: DxClusterSpot = {
      id: `spot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      spotter,
      dxCall,
      band,
      frequencyHz,
      mode,
      comment: typeof body.comment === 'string' ? body.comment.trim().slice(0, 64) : 'Live QRV',
      grid: typeof body.grid === 'string' ? body.grid.trim().toUpperCase().slice(0, 8) : '',
      serverId: typeof body.serverId === 'string' ? body.serverId : 'global',
      groupId: typeof body.groupId === 'string' ? body.groupId : 'open-hf',
      timestampUtc: nowUtcLabel(),
      createdAt: Date.now(),
    };
    dxClusterSpots.unshift(spot);
    if (dxClusterSpots.length > 100) dxClusterSpots.pop();
    broadcastToAll({ type: 'cluster:spot', spot });
    res.status(201).json({ spot });
  });

  // -------------------------------------------------------------------------
  // Private Per-User QSO Logbook API (Permanent, uncapped, strictly partitioned)
  // -------------------------------------------------------------------------
  app.get('/api/qsos', (req, res) => {
    const ownerKey = requireLogbookOwnerKey(req, res);
    if (!ownerKey) return;
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      qsos: qsoLogStore.getAll(ownerKey),
      deletedIds: qsoLogStore.getDeletedIds(ownerKey),
    });
  });

  app.post('/api/qsos', (req, res) => {
    const ownerKey = requireLogbookOwnerKey(req, res);
    if (!ownerKey) return;
    const body = req.body ?? {};
    const entry = qsoLogStore.add(ownerKey, body);
    if (!entry) {
      res.status(400).json({ error: 'Callsign is required' });
      return;
    }
    res.status(201).json({ qso: entry });
  });

  app.post('/api/qsos/sync', (req, res) => {
    const ownerKey = requireLogbookOwnerKey(req, res);
    if (!ownerKey) return;
    const body = req.body ?? {};
    const incomingQsos = Array.isArray(body.qsos) ? body.qsos : [];
    const incomingDeletedIds = Array.isArray(body.deletedIds) ? body.deletedIds : [];
    const result = qsoLogStore.syncBatch(ownerKey, incomingQsos, incomingDeletedIds);
    res.json(result);
  });

  app.delete('/api/qsos/:id', (req, res) => {
    const ownerKey = requireLogbookOwnerKey(req, res);
    if (!ownerKey) return;
    const id = req.params.id;
    qsoLogStore.remove(ownerKey, id);
    res.json({ ok: true, id });
  });

  // -------------------------------------------------------------------------
  // ZS1AR Admin Panel API (Strict Operator + Server-Side Passcode Security)
  // -------------------------------------------------------------------------
  app.get('/api/admin/status', (_req, res) => {
    res.json(adminAuth.getStatus());
  });

  app.post('/api/admin/setup', (req, res) => {
    const body = req.body ?? {};
    const result = adminAuth.setup(body.operatorCallsign, body.passcode);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  const handleAdminUnlockRequest = (req: express.Request, res: express.Response) => {
    const body = req.body ?? {};
    const clientKey = req.ip || 'default';
    const result = adminAuth.login(body.operatorCallsign, body.passcode, clientKey);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  };

  app.post('/api/admin/login', handleAdminUnlockRequest);
  app.post('/api/admin/unlock', handleAdminUnlockRequest);

  app.post('/api/admin/logout', (req, res) => {
    adminAuth.revokeBearer(req.header('authorization'));
    res.json({ ok: true });
  });

  app.post('/api/admin/change-password', (req, res) => {
    const body = req.body ?? {};
    const result = adminAuth.changePassword(
      req.header('authorization'),
      body.currentPasscode,
      body.newPasscode
    );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ ok: true });
  });

  app.get('/api/admin/members', (req, res) => {
    if (!verifyAdminBearer(req.header('authorization'))) {
      res.status(401).json({ error: `${ADMIN_OPERATOR_CALLSIGN} admin authentication required.` });
      return;
    }
    const activeStations = Array.from(clients.values()).map((c) => c.station);
    res.json({
      activeStations,
      registry: callsignRegistry,
      bannedCallsigns: Array.from(bannedCallsigns),
      blockedEntries: getBlockedEntries(),
    });
  });

  app.post('/api/admin/assist', (req, res) => {
    if (!verifyAdminBearer(req.header('authorization'))) {
      res.status(401).json({ error: `${ADMIN_OPERATOR_CALLSIGN} admin authentication required.` });
      return;
    }
    const body = req.body ?? {};
    const targetId = typeof body.stationId === 'string' ? body.stationId : '';
    const fallbackCall =
      typeof body.currentCallsign === 'string' && body.currentCallsign.trim()
        ? sanitizeCallsign(body.currentCallsign)
        : '';

    let conn = targetId ? clients.get(targetId) : undefined;
    if (!conn && fallbackCall) {
      for (const candidate of clients.values()) {
        if (candidate.station.callsign === fallbackCall) {
          conn = candidate;
          break;
        }
      }
    }
    if (!conn) {
      res.status(404).json({ error: 'Connected station is no longer online. Refreshing station list.' });
      return;
    }

    const previousCallsign = conn.station.callsign;
    const nextCallsign =
      typeof body.newCallsign === 'string' && body.newCallsign.trim()
        ? sanitizeCallsign(body.newCallsign)
        : undefined;
    const nextGroupId =
      typeof body.newGroupId === 'string' && body.newGroupId.trim()
        ? body.newGroupId.trim().slice(0, 32)
        : undefined;
    const allowedBands: BandId[] = ['10m', '12m', '15m', '17m', '20m', '30m', '40m', '60m', '80m', '160m'];
    const nextBand =
      typeof body.newBand === 'string' && allowedBands.includes(body.newBand as BandId)
        ? (body.newBand as BandId)
        : undefined;
    const nextFreqHz =
      typeof body.newFrequencyHz === 'number' && Number.isFinite(body.newFrequencyHz) && body.newFrequencyHz >= 1_800_000 && body.newFrequencyHz <= 30_000_000
        ? Math.round(body.newFrequencyHz)
        : undefined;
    const message =
      typeof body.message === 'string' && body.message.trim()
        ? body.message.trim().slice(0, 180)
        : undefined;

    if (nextCallsign && nextCallsign !== previousCallsign) {
      conn.station.callsign = nextCallsign;
      const regEntry = callsignRegistry.find((r) => r.callsign === previousCallsign);
      if (regEntry && previousCallsign !== ADMIN_OPERATOR_CALLSIGN) {
        regEntry.callsign = nextCallsign;
      }
      for (const [rid, ident] of assignedRadios.entries()) {
        if (ident.callsign === previousCallsign && previousCallsign !== ADMIN_OPERATOR_CALLSIGN) {
          assignedRadios.set(rid, { ...ident, callsign: nextCallsign });
        }
      }
      saveCallsignStore();
    }
    if (nextGroupId) conn.station.groupId = nextGroupId;
    if (nextBand) conn.station.band = nextBand;
    if (nextFreqHz) conn.station.frequencyHz = nextFreqHz;

    if (conn.ws.readyState === WebSocket.OPEN) {
      conn.ws.send(
        JSON.stringify({
          type: 'admin:assist',
          fromAdmin: ADMIN_OPERATOR_CALLSIGN,
          newCallsign: nextCallsign,
          newGroupId: nextGroupId,
          newBand: nextBand,
          newFrequencyHz: nextFreqHz,
          message: message ?? `Net Control ${ADMIN_OPERATOR_CALLSIGN} updated your station configuration to assist you.`,
          timestampUtc: nowUtcLabel(),
        })
      );
    }

    broadcastAllStations();
    res.json({ ok: true, station: conn.station });
  });

  app.post('/api/admin/announce', (req, res) => {
    if (!verifyAdminBearer(req.header('authorization'))) {
      res.status(401).json({ error: `${ADMIN_OPERATOR_CALLSIGN} admin authentication required.` });
      return;
    }
    const body = req.body ?? {};
    const message = typeof body.message === 'string' ? body.message.trim().slice(0, 180) : '';
    const targetGroupId =
      typeof body.groupId === 'string' && body.groupId.trim() && body.groupId !== 'all'
        ? body.groupId.trim()
        : null;
    if (!message) {
      res.status(400).json({ error: 'Bulletin message is required.' });
      return;
    }

    let deliveredCount = 0;
    const payload = JSON.stringify({
      type: 'admin:assist',
      fromAdmin: ADMIN_OPERATOR_CALLSIGN,
      message,
      timestampUtc: nowUtcLabel(),
    });
    for (const conn of clients.values()) {
      if (conn.ws.readyState !== WebSocket.OPEN) continue;
      if (targetGroupId && conn.station.groupId !== targetGroupId) continue;
      conn.ws.send(payload);
      deliveredCount += 1;
    }

    res.json({ ok: true, deliveredCount });
  });

  const handleAdminRemoveOrBlock = (
    req: express.Request,
    res: express.Response,
    forcedMode?: 'block'
  ) => {
    if (!verifyAdminBearer(req.header('authorization'))) {
      res.status(401).json({ error: `${ADMIN_OPERATOR_CALLSIGN} admin authentication required.` });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawStationId = typeof body.stationId === 'string' ? body.stationId.trim() : '';
    const connectedById = rawStationId ? clients.get(rawStationId) : undefined;
    const validated = validateModerationRequest(
      forcedMode ? { ...body, mode: forcedMode, banCallsign: true } : body,
      connectedById?.station.callsign
    );
    if (!validated.ok) {
      res.status(validated.status).json({ error: validated.error });
      return;
    }

    const { mode, stationId: targetId, callsign: targetCall, reason } = validated;
    const shouldDeleteRegistry = mode === 'remove' || mode === 'block';
    const shouldBlock = mode === 'block';

    let removedCount = 0;
    let registryRemoved = false;
    let storeDirty = false;

    const disconnectClient = (id: string, conn: ClientConnection) => {
      if (conn.station.callsign === ADMIN_OPERATOR_CALLSIGN) return;
      if (conn.ws.readyState === WebSocket.OPEN) {
        conn.ws.send(JSON.stringify({ type: 'admin:removed', reason, blocked: shouldBlock }));
        conn.ws.close(4003, reason);
      }
      clients.delete(id);
      removedCount += 1;
    };

    if (targetId && clients.has(targetId)) {
      const conn = clients.get(targetId)!;
      disconnectClient(targetId, conn);
    }

    if (targetCall) {
      for (const [id, conn] of clients.entries()) {
        if (conn.station.callsign === targetCall) {
          disconnectClient(id, conn);
        }
      }

      if (shouldBlock) {
        bannedCallsigns.add(targetCall);
        blockedMeta.set(targetCall, {
          callsign: targetCall,
          reason,
          blockedAt: nowUtcLabel(),
          blockedBy: ADMIN_OPERATOR_CALLSIGN,
        });
        storeDirty = true;
      }

      if (shouldDeleteRegistry) {
        for (let i = callsignRegistry.length - 1; i >= 0; i -= 1) {
          if (callsignRegistry[i].callsign === targetCall) {
            callsignRegistry.splice(i, 1);
            registryRemoved = true;
            storeDirty = true;
          }
        }
        for (const [rid, ident] of assignedRadios.entries()) {
          if (ident.callsign === targetCall) {
            assignedRadios.delete(rid);
            registryRemoved = true;
            storeDirty = true;
          }
        }
      }
    }

    if (storeDirty) {
      saveCallsignStore();
    }
    broadcastAllStations();
    res.json({
      ok: true,
      mode,
      callsign: targetCall,
      removedCount,
      registryRemoved,
      blocked: shouldBlock,
      bannedCallsigns: Array.from(bannedCallsigns),
      blockedEntries: getBlockedEntries(),
    });
  };

  app.post('/api/admin/remove', (req, res) => handleAdminRemoveOrBlock(req, res));
  app.post('/api/admin/block', (req, res) => handleAdminRemoveOrBlock(req, res, 'block'));

  app.post('/api/admin/unban', (req, res) => {
    if (!verifyAdminBearer(req.header('authorization'))) {
      res.status(401).json({ error: `${ADMIN_OPERATOR_CALLSIGN} admin authentication required.` });
      return;
    }
    const call = normalizeTargetCallsign(req.body?.callsign);
    if (!call) {
      res.status(400).json({ error: 'Callsign is required to restore.' });
      return;
    }
    const removedBan = bannedCallsigns.delete(call);
    const removedMeta = blockedMeta.delete(call);
    if (removedBan || removedMeta) {
      saveCallsignStore();
    }
    res.json({
      ok: true,
      callsign: call,
      bannedCallsigns: Array.from(bannedCallsigns),
      blockedEntries: getBlockedEntries(),
    });
  });

  const httpServer = http.createServer(app);

  if (!IS_PROD) {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: { server: httpServer },
        hmr: hmrDisabled ? false : true,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distDir, {
        setHeaders(res, filePath) {
          if (filePath.endsWith('.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache, must-revalidate');
          } else if (
            filePath.endsWith(`${path.sep}sw.js`) ||
            filePath.endsWith(`${path.sep}registerSW.js`)
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const wss = new WebSocketServer({ noServer: true });
  httpServer.on('upgrade', (req, socket, head) => {
    const pathname = (req.url ?? '').split('?')[0];
    if (pathname === '/ws') {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    }
  });

  wss.on('connection', (ws) => {
    const clientId = `op-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const initialStation: RemoteStation = {
      id: clientId,
      callsign: 'NEW-OP',
      serverId: 'global',
      groupId: 'open-hf',
      band: '20m',
      frequencyHz: 14_250_000,
      mode: 'USB',
      powerW: DEFAULT_TX_POWER_W,
      antennaId: 'yagi5',
      rotorHeadingDeg: 142,
      qth: { lat: -33.9249, lon: 18.4241, grid: 'JF96' },
      isTransmitting: false,
      lastActiveAt: Date.now(),
    };

    clients.set(clientId, { ws, station: initialStation });

    pruneServerClusterSpots();
    ws.send(
      JSON.stringify({
        type: 'welcome',
        clientId,
        propagation: sharedPropagation,
        clusterSpots: dxClusterSpots,
        roamingAi: getCurrentRoamingAiState(sharedPropagation),
        roamingStations: getActiveRoamingAiRoster(sharedPropagation),
      })
    );
    broadcastAllStations();

    ws.on('message', (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString()) as Record<string, unknown>;
      } catch {
        return;
      }

      const conn = clients.get(clientId);
      if (!conn) return;

      const msgType = msg.type;

      if (msgType === 'station:update') {
        const nextCall =
          msg.callsign !== undefined ? sanitizeCallsign(msg.callsign) : conn.station.callsign;
        if (bannedCallsigns.has(nextCall)) {
          ws.send(JSON.stringify({ type: 'admin:removed', reason: `Callsign removed by ${ADMIN_OPERATOR_CALLSIGN} Admin.` }));
          ws.close(4003, 'Callsign banned');
          clients.delete(clientId);
          broadcastAllStations();
          return;
        }

        const next: RemoteStation = {
          ...conn.station,
          callsign: nextCall,
          serverId: typeof msg.serverId === 'string' ? msg.serverId : conn.station.serverId,
          groupId: typeof msg.groupId === 'string' ? msg.groupId : conn.station.groupId,
          band: (msg.band as BandId) ?? conn.station.band,
          frequencyHz:
            typeof msg.frequencyHz === 'number' && Number.isFinite(msg.frequencyHz) && msg.frequencyHz > 0
              ? msg.frequencyHz
              : conn.station.frequencyHz,
          mode: (msg.mode as RadioMode) ?? conn.station.mode,
          powerW: sanitizeStationPowerW(msg.powerW, conn.station.powerW),
          antennaId: (msg.antennaId as AntennaId) ?? conn.station.antennaId,
          rotorHeadingDeg:
            typeof msg.rotorHeadingDeg === 'number' && Number.isFinite(msg.rotorHeadingDeg)
              ? ((msg.rotorHeadingDeg % 360) + 360) % 360
              : conn.station.rotorHeadingDeg,
          qth: (() => {
            const rawQth =
              msg.qth && typeof msg.qth === 'object'
                ? {
                    lat: Number.isFinite(Number((msg.qth as { lat?: number }).lat))
                      ? Number((msg.qth as { lat?: number }).lat)
                      : conn.station.qth.lat,
                    lon: Number.isFinite(Number((msg.qth as { lon?: number }).lon))
                      ? Number((msg.qth as { lon?: number }).lon)
                      : conn.station.qth.lon,
                    grid: String((msg.qth as { grid?: string }).grid ?? conn.station.qth.grid).slice(0, 8),
                  }
                : conn.station.qth;
            if (nextCall === 'ZS1ROM' && rawQth.grid.toUpperCase() === 'KG43') {
              return { lat: -33.9249, lon: 18.4241, grid: 'JF96' };
            }
            return rawQth;
          })(),
          isTransmitting:
            typeof msg.isTransmitting === 'boolean' ? msg.isTransmitting : conn.station.isTransmitting,
          cwText: typeof msg.cwText === 'string' ? msg.cwText.slice(0, 80) : conn.station.cwText,
          operatorType: /^\d+(?:HR|SWL)\d+$/.test(nextCall) ? 'HR' : 'HAM',
          lastActiveAt: Date.now(),
        };
        conn.station = next;
        broadcastAllStations();
      } else if (msgType === 'voip:audio') {
        if (bannedCallsigns.has(conn.station.callsign)) return;
        if (typeof msg.pcm16 !== 'string' || msg.pcm16.length > 32_768) return;
        const nowMs = Date.now();
        if (!conn.lastRfActivityAt || nowMs - conn.lastRfActivityAt >= 220) {
          conn.lastRfActivityAt = nowMs;
          relayBandRfActivity(clientId, conn.station, {
            mode: conn.station.mode,
            durationMs: 420,
            rms: typeof msg.rms === 'number' ? msg.rms : 0.15,
          });
        }
        relayToRoomPeers(clientId, conn.station, {
          type: 'voip:audio',
          fromId: clientId,
          callsign: conn.station.callsign,
          band: conn.station.band,
          frequencyHz: conn.station.frequencyHz,
          qth: conn.station.qth,
          mode: conn.station.mode,
          sampleRate: typeof msg.sampleRate === 'number' ? msg.sampleRate : 16000,
          pcm16: msg.pcm16,
          rms: typeof msg.rms === 'number' ? msg.rms : 0.15,
        });
      } else if (msgType === 'cw:tx') {
        if (bannedCallsigns.has(conn.station.callsign)) return;
        if (typeof msg.text !== 'string') return;
        relayBandRfActivity(clientId, conn.station, {
          mode: 'CW',
          durationMs: 2200,
        });
        relayToRoomPeers(clientId, conn.station, {
          type: 'cw:tx',
          fromId: clientId,
          callsign: conn.station.callsign,
          band: conn.station.band,
          frequencyHz: conn.station.frequencyHz,
          qth: conn.station.qth,
          wpm: typeof msg.wpm === 'number' ? msg.wpm : 15,
          text: msg.text.slice(0, 80),
        });
      } else if (msgType === 'rtty:tx') {
        if (bannedCallsigns.has(conn.station.callsign)) return;
        if (typeof msg.text !== 'string') return;
        const clean = sanitizeRttyText(msg.text);
        if (!clean) return;
        const shiftHz =
          msg.rttyConfig && typeof (msg.rttyConfig as { shiftHz?: unknown }).shiftHz === 'number'
            ? Number((msg.rttyConfig as { shiftHz: number }).shiftHz)
            : 170;
        relayBandRfActivity(clientId, conn.station, {
          mode: 'RTTY',
          rttyShiftHz: shiftHz,
          durationMs: 2400,
        });
        relayToRoomPeers(clientId, conn.station, {
          type: 'rtty:tx',
          fromId: clientId,
          callsign: conn.station.callsign,
          band: conn.station.band,
          frequencyHz: conn.station.frequencyHz,
          qth: conn.station.qth,
          text: clean,
          rttyConfig: msg.rttyConfig && typeof msg.rttyConfig === 'object' ? msg.rttyConfig : undefined,
          timestampUtc: nowUtcLabel(),
        });
      } else if (msgType === 'jtty:tx') {
        if (bannedCallsigns.has(conn.station.callsign)) return;
        if (typeof msg.text !== 'string') return;
        const clean = sanitizeJttyText(msg.text);
        if (!clean) return;
        const shiftHz =
          msg.jttyConfig && typeof (msg.jttyConfig as { shiftHz?: unknown }).shiftHz === 'number'
            ? Number((msg.jttyConfig as { shiftHz: number }).shiftHz)
            : 170;
        relayBandRfActivity(clientId, conn.station, {
          mode: 'RTTY',
          rttyShiftHz: shiftHz,
          durationMs: 2400,
        });
        relayToRoomPeers(clientId, conn.station, {
          type: 'jtty:tx',
          fromId: clientId,
          callsign: conn.station.callsign,
          band: conn.station.band,
          frequencyHz: conn.station.frequencyHz,
          qth: conn.station.qth,
          text: clean,
          jttyConfig: msg.jttyConfig && typeof msg.jttyConfig === 'object' ? msg.jttyConfig : undefined,
          timestampUtc: nowUtcLabel(),
        });
      } else if (msgType === 'ft8:tx') {
        if (bannedCallsigns.has(conn.station.callsign)) return;
        if (typeof msg.message !== 'string') return;
        const clean = sanitizeFt8Message(msg.message);
        if (!clean) return;
        const audioFreqHz =
          typeof msg.audioFreqHz === 'number' ? Math.max(200, Math.min(3000, msg.audioFreqHz)) : 1250;
        relayBandRfActivity(clientId, conn.station, {
          mode: 'FT8',
          audioOffsetHz: audioFreqHz,
          durationMs: 12640,
        });
        relayToRoomPeers(
          clientId,
          conn.station,
          {
            type: 'ft8:tx',
            fromId: clientId,
            callsign: conn.station.callsign,
            band: conn.station.band,
            frequencyHz: conn.station.frequencyHz,
            qth: conn.station.qth,
            audioFreqHz,
            message: clean,
            mode: typeof msg.mode === 'string' ? msg.mode : 'FT8',
            timestampUtc: nowUtcLabel(),
          },
          { requireFreqAndProp: true, maxFreqDeltaHz: 3000, weakSignalDigital: true }
        );
      } else if (msgType === 'sstv:tx') {
        if (bannedCallsigns.has(conn.station.callsign)) return;
        if (typeof msg.pixelsBase64 !== 'string' || msg.pixelsBase64.length > 65_536) return;
        const width = typeof msg.width === 'number' ? Math.min(160, Math.max(16, msg.width)) : 128;
        const height = typeof msg.height === 'number' ? Math.min(120, Math.max(16, msg.height)) : 96;
        relayBandRfActivity(clientId, conn.station, {
          mode: 'SSTV',
          durationMs: 3600,
        });
        relayToRoomPeers(clientId, conn.station, {
          type: 'sstv:tx',
          fromId: clientId,
          callsign: conn.station.callsign,
          band: conn.station.band,
          frequencyHz: conn.station.frequencyHz,
          qth: conn.station.qth,
          sstvMode: typeof msg.sstvMode === 'string' ? msg.sstvMode : 'Robot 36',
          width,
          height,
          pixelsBase64: msg.pixelsBase64,
          caption: typeof msg.caption === 'string' ? msg.caption.slice(0, 48) : '',
          timestampUtc: nowUtcLabel(),
        });
      } else if (msgType === 'propagation:update') {
        if (msg.conditions && typeof msg.conditions === 'object') {
          const c = msg.conditions as Partial<PropagationConditions>;
          const nowMs = Date.now();
          const nextSfi =
            typeof c.sfi === 'number' && Number.isFinite(c.sfi)
              ? Math.max(65, Math.min(250, c.sfi))
              : sharedPropagation.sfi;
          sharedPropagation = {
            sfi: nextSfi,
            ssn:
              typeof c.ssn === 'number' && Number.isFinite(c.ssn)
                ? Math.round(Math.max(0, Math.min(260, c.ssn)))
                : ssnFromSfi(nextSfi),
            kIndex:
              typeof c.kIndex === 'number' && Number.isFinite(c.kIndex)
                ? Math.max(0, Math.min(9, c.kIndex))
                : sharedPropagation.kIndex,
            aIndex:
              typeof c.aIndex === 'number' && Number.isFinite(c.aIndex)
                ? Math.max(0, Math.min(400, c.aIndex))
                : sharedPropagation.aIndex,
            auroraActive: typeof c.auroraActive === 'boolean' ? c.auroraActive : sharedPropagation.auroraActive,
            sporadicE: typeof c.sporadicE === 'boolean' ? c.sporadicE : sharedPropagation.sporadicE,
            greylineBoost: typeof c.greylineBoost === 'boolean' ? c.greylineBoost : sharedPropagation.greylineBoost,
            utcHour:
              typeof c.utcHour === 'number' && Number.isFinite(c.utcHour)
                ? Number(Math.max(0, Math.min(23.99, c.utcHour)).toFixed(2))
                : sharedPropagation.utcHour,
            presetName: typeof c.presetName === 'string' ? c.presetName.slice(0, 32) : 'Custom',
            lastUpdatedUtc: `${new Date(nowMs).toISOString().slice(0, 16).replace('T', ' ')} UTC`,
            nextUpdateUtc: getNextTopOfHourUtcLabel(nowMs),
            sourceLabel: 'Operator Override',
            timestampMs:
              typeof c.timestampMs === 'number' && Number.isFinite(c.timestampMs)
                ? c.timestampMs
                : nowMs,
            dr2wDataset: undefined,
          };
          broadcastPropagation({
            originClientId: clientId,
            clientSeq: typeof msg.clientSeq === 'number' ? msg.clientSeq : undefined,
          });
        }
      }
    });

    ws.on('close', () => {
      clients.delete(clientId);
      broadcastAllStations();
    });
  });

  // Initial live DR2W (dr2w.de) propagation sync + UTC top-of-hour global auto-update scheduler
  void refreshHourlyPropagation();
  const scheduleNextHourlyPropagation = () => {
    const delayMs = getMsUntilNextUtcHour(Date.now()) + 1000;
    const timer = setTimeout(() => {
      void refreshHourlyPropagation().finally(() => {
        scheduleNextHourlyPropagation();
      });
    }, delayMs);
    timer.unref?.();
  };
  scheduleNextHourlyPropagation();

  // Drift/sleep-proof 60s watchdog ensures hourly propagation & regular ARRL News bulletins never miss a cycle
  const hourlyWatchdog = setInterval(() => {
    const nowMs = Date.now();
    const currentBucket = Math.floor(nowMs / 3_600_000);
    if (lastPropagationSyncedBucket !== currentBucket || isPropagationSnapshotStale(sharedPropagation, nowMs)) {
      void refreshHourlyPropagation();
    } else {
      const syncedClock = syncLivePropagationClock(sharedPropagation, nowMs);
      if (syncedClock !== sharedPropagation) {
        sharedPropagation = syncedClock;
        broadcastPropagation();
      }
      if (shouldPollArrlNews(sharedPropagation, nowMs)) {
        void syncArrlNewsBulletin(true);
      }
    }
  }, 60_000);
  hourlyWatchdog.unref?.();

  // Regular ARRL News RSS (5-minute poll) + 30-minute UTC edition auto-update scheduler & boot pre-warm
  void syncArrlNewsBulletin(true);
  // Pre-warm 40m dual-voice (male & female) ham radio QSO topics so 7.185 MHz LSB is always ready on air
  void prewarmHam40mQso(sharedPropagation);
  const scheduleNextArrlNewsUpdate = () => {
    const delayMs = getMsUntilNextArrlNewsUpdate(Date.now()) + 1500;
    const timer = setTimeout(() => {
      void syncArrlNewsBulletin(true).finally(() => {
        scheduleNextArrlNewsUpdate();
      });
    }, delayMs);
    timer.unref?.();
  };
  scheduleNextArrlNewsUpdate();

  const clusterPruneTimer = setInterval(() => {
    pruneServerClusterSpots();
  }, 15_000);
  clusterPruneTimer.unref?.();

  // Initialize simultaneous Roaming AI HF Operators across open DR2W bands and roam automatically when idle
  const initialRoster = getActiveRoamingAiRoster(sharedPropagation);
  upsertRoamingAiClusterSpots(buildRoamingAiRosterClusterSpots(initialRoster));
  void prewarmRoamingAiCqAudio(sharedPropagation);
  const roamingAiTimer = setInterval(() => {
    const nowMs = Date.now();
    const current = getCurrentRoamingAiState(sharedPropagation);
    let rosterChanged = false;
    if (nowMs >= current.nextRoamAtMs) {
      const next = roamToNextBand(sharedPropagation, { force: false });
      if (next.roamed) {
        rosterChanged = true;
        void prewarmRoamingAiCqAudio(sharedPropagation);
      }
    }
    const bg = rotateBackgroundRoamingRoster(sharedPropagation, nowMs);
    if (bg.changed) {
      rosterChanged = true;
    }
    if (rosterChanged) {
      upsertRoamingAiClusterSpots(buildRoamingAiRosterClusterSpots(bg.roster));
      broadcastRoamingAiState(sharedPropagation);
    }
  }, 30_000);
  roamingAiTimer.unref?.();

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Aurora 100W SDR server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Aurora QRP SDR server:', err);
  process.exit(1);
});
