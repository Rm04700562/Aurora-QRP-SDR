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
  DxClusterSpot,
  PropagationConditions,
  QsoEntry,
  RadioMode,
  RemoteStation,
} from './src/types/radio';
import {
  computeHourlyPropagationSnapshot,
  DEFAULT_TX_POWER_W,
  evaluateVoacapPath,
  getMsUntilNextUtcHour,
  getNextTopOfHourUtcLabel,
  isPropagationSnapshotStale,
  maidenheadFromLatLon,
  MAX_TX_POWER_W,
  parseNoaaSwpcFeeds,
  ssnFromSfi,
} from './src/radio/physics';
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

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const ADMIN_SESSION_SECRET = process.env.ADMIN_SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const CALLSIGN_STORE_PATH = path.resolve(__dirname, '.aurora-callsigns.json');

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
    id: 'reg-zs1rom',
    callsign: 'ZS1ROM',
    type: 'HAM',
    countryCode: 'ZA',
    countryName: 'South Africa',
    divisionPrefix: '44',
    cqZone: 38,
    ituZone: 57,
    operatorName: 'ZS1ROM Net Control (Cape Town)',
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
            grid: rec.callsign === 'ZS1ROM' ? 'JF96' : rec.grid,
          };
        })
      );
    }
    if (parsed.assignedRadios) {
      for (const [rid, ident] of Object.entries(parsed.assignedRadios)) {
        if (ident && typeof ident.callsign === 'string') {
          assignedRadios.set(
            rid,
            ident.callsign === 'ZS1ROM' ? { ...ident, grid: 'JF96' } : ident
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

// Strictly real user-logged QSOs only (zero simulated seed entries)
const qsoLog: QsoEntry[] = [];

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

function broadcastPropagation() {
  broadcastToAll({
    type: 'propagation:state',
    conditions: sharedPropagation,
  });
}

const PROPAGATION_REFRESH_MS = 3_600_000;
let pendingPropagationRefresh: Promise<PropagationConditions> | null = null;
let lastPropagationSyncedBucket = -1;

async function fetchJsonWithTimeout(url: string, timeoutMs = 4500): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function refreshHourlyPropagation(): Promise<PropagationConditions> {
  if (pendingPropagationRefresh) {
    return pendingPropagationRefresh;
  }

  pendingPropagationRefresh = (async () => {
    let parsedLive: ReturnType<typeof parseNoaaSwpcFeeds> | undefined;

    try {
      const [fluxData, kpData, solarCycleData] = await Promise.allSettled([
        fetchJsonWithTimeout('https://services.swpc.noaa.gov/json/f107_cm_flux.json'),
        fetchJsonWithTimeout('https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json'),
        fetchJsonWithTimeout('https://services.swpc.noaa.gov/json/solar-cycle/observed-solar-cycle-indices.json'),
      ]);

      parsedLive = parseNoaaSwpcFeeds({
        fluxData: fluxData.status === 'fulfilled' ? fluxData.value : undefined,
        kpData: kpData.status === 'fulfilled' ? kpData.value : undefined,
        solarCycleData: solarCycleData.status === 'fulfilled' ? solarCycleData.value : undefined,
      });
    } catch {
      // Offline/sandboxed environments fall back smoothly to hourly solar model
    }

    const nowMs = Date.now();
    const hasLive =
      parsedLive !== undefined &&
      (parsedLive.sfi !== undefined || parsedLive.kIndex !== undefined || parsedLive.ssn !== undefined);

    sharedPropagation = computeHourlyPropagationSnapshot(nowMs, hasLive ? parsedLive : undefined);
    lastPropagationSyncedBucket = Math.floor(nowMs / 3_600_000);
    broadcastPropagation();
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
  return sharedPropagation;
}

function verifyAdminBearer(authHeader: string | undefined): boolean {
  return adminAuth.verifyBearer(authHeader);
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '512kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      connectedStations: clients.size,
      maxPowerW: MAX_TX_POWER_W,
      propagation: sharedPropagation,
    });
  });

  app.get('/api/propagation', async (_req, res) => {
    const conditions = await ensureFreshHourlyPropagation();
    const nowMs = Date.now();
    res.json({
      conditions: {
        ...conditions,
        nextUpdateUtc: conditions.nextUpdateUtc ?? getNextTopOfHourUtcLabel(nowMs),
      },
      voacapEngine: 'ITU-R P.533 / VOACAP',
      refreshIntervalMs: PROPAGATION_REFRESH_MS,
      nextUpdateInMs: getMsUntilNextUtcHour(nowMs),
    });
  });

  app.post('/api/propagation/refresh', async (_req, res) => {
    const conditions = await refreshHourlyPropagation();
    const nowMs = Date.now();
    res.json({
      conditions,
      voacapEngine: 'ITU-R P.533 / VOACAP',
      refreshIntervalMs: PROPAGATION_REFRESH_MS,
      nextUpdateInMs: getMsUntilNextUtcHour(nowMs),
    });
  });

  app.get('/api/stations', (req, res) => {
    const serverId = typeof req.query.serverId === 'string' ? req.query.serverId : undefined;
    const groupId = typeof req.query.groupId === 'string' ? req.query.groupId : undefined;
    const list = Array.from(clients.values())
      .map((c) => c.station)
      .filter((s) => (!serverId || s.serverId === serverId) && (!groupId || s.groupId === groupId));
    res.json({ stations: list });
  });

  app.get('/api/geolocate', (req, res) => {
    const cityLatLong = req.header('x-appengine-citylatlong');
    let lat: number | null = null;
    let lon: number | null = null;

    if (cityLatLong && cityLatLong.includes(',')) {
      const [rawLat, rawLon] = cityLatLong.split(',').map(Number);
      if (Number.isFinite(rawLat) && Number.isFinite(rawLon)) {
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
      if (Number.isFinite(hdrLat) && Number.isFinite(hdrLon) && (hdrLat !== 0 || hdrLon !== 0)) {
        lat = hdrLat;
        lon = hdrLon;
      }
    }

    if (lat === null || lon === null) {
      res.json({ qth: null });
      return;
    }

    res.json({
      qth: {
        lat: Number(lat.toFixed(4)),
        lon: Number(lon.toFixed(4)),
        grid: maidenheadFromLatLon(lat, lon),
      },
    });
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
        id: `assigned-${radioId}`,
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
        id: `assigned-${radioId}`,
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
      res.status(403).json({ error: 'This callsign is blocked by ZS1ROM Net Control.' });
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
  // QSO Logbook API
  // -------------------------------------------------------------------------
  app.get('/api/qsos', (_req, res) => {
    res.json({ qsos: qsoLog });
  });

  app.post('/api/qsos', (req, res) => {
    const body = req.body ?? {};
    const callsign = sanitizeCallsign(body.callsign);
    if (!callsign) {
      res.status(400).json({ error: 'Callsign is required' });
      return;
    }
    const entry: QsoEntry = {
      id: `qso-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestampUtc:
        typeof body.timestampUtc === 'string' && body.timestampUtc.trim()
          ? body.timestampUtc.trim().slice(0, 32)
          : nowUtcLabel(),
      callsign,
      band: (body.band as BandId) || '20m',
      frequencyHz: Number(body.frequencyHz) || 14_250_000,
      mode: (body.mode as RadioMode) || 'USB',
      rstSent: typeof body.rstSent === 'string' ? body.rstSent.slice(0, 6) : '59',
      rstRcvd: typeof body.rstRcvd === 'string' ? body.rstRcvd.slice(0, 6) : '59',
      powerW: Math.max(0.1, Math.min(MAX_TX_POWER_W, Number(body.powerW) || DEFAULT_TX_POWER_W)),
      grid: typeof body.grid === 'string' ? body.grid.toUpperCase().slice(0, 8) : '',
      notes: typeof body.notes === 'string' ? body.notes.slice(0, 160) : '',
    };
    qsoLog.unshift(entry);
    if (qsoLog.length > 200) qsoLog.pop();
    res.status(201).json({ qso: entry });
  });

  app.delete('/api/qsos/:id', (req, res) => {
    const idx = qsoLog.findIndex((q) => q.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    qsoLog.splice(idx, 1);
    res.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // ZS1ROM Admin Panel API (Strict Operator + Server-Side Passcode Security)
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
      res.status(401).json({ error: 'ZS1ROM admin authentication required.' });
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
      res.status(401).json({ error: 'ZS1ROM admin authentication required.' });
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
          message: message ?? 'Net Control ZS1ROM updated your station configuration to assist you.',
          timestampUtc: nowUtcLabel(),
        })
      );
    }

    broadcastAllStations();
    res.json({ ok: true, station: conn.station });
  });

  app.post('/api/admin/announce', (req, res) => {
    if (!verifyAdminBearer(req.header('authorization'))) {
      res.status(401).json({ error: 'ZS1ROM admin authentication required.' });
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
      res.status(401).json({ error: 'ZS1ROM admin authentication required.' });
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
      res.status(401).json({ error: 'ZS1ROM admin authentication required.' });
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
          ws.send(JSON.stringify({ type: 'admin:removed', reason: 'Callsign removed by ZS1ROM Admin.' }));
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
          frequencyHz: typeof msg.frequencyHz === 'number' ? msg.frequencyHz : conn.station.frequencyHz,
          mode: (msg.mode as RadioMode) ?? conn.station.mode,
          powerW:
            typeof msg.powerW === 'number'
              ? Math.max(0.1, Math.min(MAX_TX_POWER_W, msg.powerW))
              : conn.station.powerW,
          antennaId: (msg.antennaId as AntennaId) ?? conn.station.antennaId,
          rotorHeadingDeg:
            typeof msg.rotorHeadingDeg === 'number'
              ? ((msg.rotorHeadingDeg % 360) + 360) % 360
              : conn.station.rotorHeadingDeg,
          qth: (() => {
            const rawQth =
              msg.qth && typeof msg.qth === 'object'
                ? {
                    lat: Number((msg.qth as { lat?: number }).lat ?? conn.station.qth.lat),
                    lon: Number((msg.qth as { lon?: number }).lon ?? conn.station.qth.lon),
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
            typeof c.sfi === 'number' ? Math.max(65, Math.min(250, c.sfi)) : sharedPropagation.sfi;
          sharedPropagation = {
            sfi: nextSfi,
            ssn:
              typeof c.ssn === 'number' && Number.isFinite(c.ssn)
                ? Math.round(Math.max(0, Math.min(260, c.ssn)))
                : ssnFromSfi(nextSfi),
            kIndex: typeof c.kIndex === 'number' ? Math.max(0, Math.min(9, c.kIndex)) : sharedPropagation.kIndex,
            aIndex: typeof c.aIndex === 'number' ? Math.max(0, Math.min(400, c.aIndex)) : sharedPropagation.aIndex,
            auroraActive: typeof c.auroraActive === 'boolean' ? c.auroraActive : sharedPropagation.auroraActive,
            sporadicE: typeof c.sporadicE === 'boolean' ? c.sporadicE : sharedPropagation.sporadicE,
            greylineBoost: typeof c.greylineBoost === 'boolean' ? c.greylineBoost : sharedPropagation.greylineBoost,
            utcHour: typeof c.utcHour === 'number' ? Math.max(0, Math.min(23.9, c.utcHour)) : sharedPropagation.utcHour,
            presetName: typeof c.presetName === 'string' ? c.presetName.slice(0, 32) : 'Custom',
            lastUpdatedUtc: `${new Date(nowMs).toISOString().slice(0, 16).replace('T', ' ')} UTC`,
            nextUpdateUtc: getNextTopOfHourUtcLabel(nowMs),
            sourceLabel: 'Operator Override',
            timestampMs: nowMs,
          };
          broadcastPropagation();
        }
      }
    });

    ws.on('close', () => {
      clients.delete(clientId);
      broadcastAllStations();
    });
  });

  // Initial NOAA SWPC + VOACAP propagation sync + UTC top-of-hour global auto-update scheduler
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

  // Drift/sleep-proof 60s watchdog ensures hourly propagation never misses a UTC hour boundary
  const hourlyWatchdog = setInterval(() => {
    const nowMs = Date.now();
    const currentBucket = Math.floor(nowMs / 3_600_000);
    if (lastPropagationSyncedBucket !== currentBucket || isPropagationSnapshotStale(sharedPropagation, nowMs)) {
      void refreshHourlyPropagation();
    }
  }, 60_000);
  hourlyWatchdog.unref?.();

  const clusterPruneTimer = setInterval(() => {
    pruneServerClusterSpots();
  }, 15_000);
  clusterPruneTimer.unref?.();

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Aurora 100W SDR server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Aurora QRP SDR server:', err);
  process.exit(1);
});
