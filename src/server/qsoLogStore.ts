import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { BandId, QsoEntry, RadioMode } from '../types/radio';
import { DEFAULT_TX_POWER_W, MAX_PA_POWER_W } from '../radio/physics';

export interface OwnerQsoBucket {
  qsos: QsoEntry[];
  deletedIds: string[];
}

export interface QsoLogStoreSnapshotV2 {
  version: 2;
  owners: Record<string, OwnerQsoBucket>;
}

export interface AddQsoInput {
  id?: string;
  timestampUtc?: string;
  callsign: unknown;
  band?: unknown;
  frequencyHz?: unknown;
  mode?: unknown;
  rstSent?: unknown;
  rstRcvd?: unknown;
  powerW?: unknown;
  grid?: unknown;
  notes?: unknown;
}

const VALID_BANDS = new Set<BandId>([
  '10m',
  '12m',
  '15m',
  '17m',
  '20m',
  '30m',
  '40m',
  '60m',
  '80m',
  '160m',
]);

const VALID_MODES = new Set<RadioMode>([
  'LSB',
  'USB',
  'AM',
  'FM',
  'CW',
  'RTTY',
  'SSTV',
  'FT8',
  'DIGITAL',
]);

const OWNER_SECRET_PATTERN = /^[a-zA-Z0-9_-]{24,128}$/;

/**
 * Validates a private client logbook secret token and converts it into a
 * non-reversible SHA-256 partition key so raw tokens are never stored on disk
 * and logbook entries remain strictly isolated per user.
 */
export function deriveLogbookOwnerKey(rawSecret: unknown): string | null {
  if (typeof rawSecret !== 'string') return null;
  const trimmed = rawSecret.trim();
  if (!OWNER_SECRET_PATTERN.test(trimmed)) return null;
  return crypto.createHash('sha256').update(trimmed).digest('hex');
}

function isValidDerivedOwnerKey(rawKey: string): boolean {
  return /^[a-f0-9]{64}$/i.test(rawKey);
}

function nowUtcLabel(): string {
  return new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

function sanitizeQsoCallsign(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.toUpperCase().replace(/[^A-Z0-9/]/g, '').slice(0, 16);
}

function sanitizeQsoId(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}

export function sanitizeQsoEntryInput(input: AddQsoInput): QsoEntry | null {
  const callsign = sanitizeQsoCallsign(input.callsign);
  if (!callsign) return null;

  const providedId = sanitizeQsoId(input.id);
  const id =
    providedId || `qso-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const timestampUtc =
    typeof input.timestampUtc === 'string' && input.timestampUtc.trim()
      ? input.timestampUtc.trim().slice(0, 32)
      : nowUtcLabel();

  const band: BandId =
    typeof input.band === 'string' && VALID_BANDS.has(input.band as BandId)
      ? (input.band as BandId)
      : '20m';

  const rawFreq = Number(input.frequencyHz);
  const frequencyHz =
    Number.isFinite(rawFreq) && rawFreq >= 100_000 && rawFreq <= 60_000_000
      ? Math.round(rawFreq)
      : 14_250_000;

  const mode: RadioMode =
    typeof input.mode === 'string' && VALID_MODES.has(input.mode as RadioMode)
      ? (input.mode as RadioMode)
      : 'USB';

  const rstSent =
    typeof input.rstSent === 'string' && input.rstSent.trim()
      ? input.rstSent.trim().slice(0, 6)
      : '59';

  const rstRcvd =
    typeof input.rstRcvd === 'string' && input.rstRcvd.trim()
      ? input.rstRcvd.trim().slice(0, 6)
      : '59';

  const rawPower = Number(input.powerW);
  const powerW = Number.isFinite(rawPower)
    ? Math.max(0.1, Math.min(MAX_PA_POWER_W, rawPower))
    : DEFAULT_TX_POWER_W;

  const grid =
    typeof input.grid === 'string'
      ? input.grid.trim().toUpperCase().slice(0, 8)
      : '';

  const notes =
    typeof input.notes === 'string' ? input.notes.trim().slice(0, 240) : '';

  return {
    id,
    timestampUtc,
    callsign,
    band,
    frequencyHz,
    mode,
    rstSent,
    rstRcvd,
    powerW,
    grid,
    notes,
  };
}

interface InternalOwnerState {
  entries: QsoEntry[];
  deletedIds: Set<string>;
}

/**
 * Permanent, uncapped, strictly per-user QSO logbook store backed by atomic JSON disk persistence.
 * Each operator's entries and deletion tombstones live in an isolated owner partition so
 * one user can never read, overwrite, or delete another user's logbook entries.
 */
export class QsoLogStore {
  private readonly filePath: string;
  private readonly owners = new Map<string, InternalOwnerState>();

  constructor(filePath: string) {
    this.filePath = filePath;
    this.loadFromDisk();
  }

  private getOrCreateBucket(ownerKey: string): InternalOwnerState {
    let bucket = this.owners.get(ownerKey);
    if (!bucket) {
      bucket = { entries: [], deletedIds: new Set<string>() };
      this.owners.set(ownerKey, bucket);
    }
    return bucket;
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<QsoLogStoreSnapshotV2>;

      // Legacy v1 snapshots had unscoped global QSOs; never expose shared entries to individual users.
      if (parsed?.version !== 2 || !parsed.owners || typeof parsed.owners !== 'object') {
        return;
      }

      for (const [ownerKey, rawBucket] of Object.entries(parsed.owners)) {
        if (!isValidDerivedOwnerKey(ownerKey) || !rawBucket || typeof rawBucket !== 'object') {
          continue;
        }
        const deletedIds = new Set<string>();
        const rawDeleted = Array.isArray(rawBucket.deletedIds) ? rawBucket.deletedIds : [];
        for (const rawId of rawDeleted) {
          const cleanId = sanitizeQsoId(rawId);
          if (cleanId) deletedIds.add(cleanId);
        }

        const rawQsos = Array.isArray(rawBucket.qsos) ? rawBucket.qsos : [];
        const seen = new Set<string>();
        const entries: QsoEntry[] = [];
        for (const item of rawQsos) {
          const clean = sanitizeQsoEntryInput(item as AddQsoInput);
          if (!clean || seen.has(clean.id) || deletedIds.has(clean.id)) continue;
          seen.add(clean.id);
          entries.push(clean);
        }
        this.owners.set(ownerKey, { entries, deletedIds });
      }
    } catch {
      // Ignore corrupt or missing store file on first boot
    }
  }

  private saveToDisk(): void {
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const ownersRecord: Record<string, OwnerQsoBucket> = {};
      for (const [ownerKey, bucket] of this.owners.entries()) {
        if (bucket.entries.length === 0 && bucket.deletedIds.size === 0) continue;
        ownersRecord[ownerKey] = {
          qsos: bucket.entries,
          deletedIds: Array.from(bucket.deletedIds),
        };
      }
      const snapshot: QsoLogStoreSnapshotV2 = {
        version: 2,
        owners: ownersRecord,
      };
      const tmpPath = `${this.filePath}.tmp-${process.pid}-${Date.now()}`;
      fs.writeFileSync(tmpPath, JSON.stringify(snapshot, null, 2), 'utf8');
      fs.renameSync(tmpPath, this.filePath);
    } catch {
      // Ignore write failures in read-only sandboxes
    }
  }

  public getAll(ownerKey: string): QsoEntry[] {
    if (!isValidDerivedOwnerKey(ownerKey)) return [];
    const bucket = this.owners.get(ownerKey);
    if (!bucket) return [];
    return bucket.entries.map((entry) => ({ ...entry }));
  }

  public getDeletedIds(ownerKey: string): string[] {
    if (!isValidDerivedOwnerKey(ownerKey)) return [];
    const bucket = this.owners.get(ownerKey);
    if (!bucket) return [];
    return Array.from(bucket.deletedIds);
  }

  public add(ownerKey: string, input: AddQsoInput): QsoEntry | null {
    if (!isValidDerivedOwnerKey(ownerKey)) return null;
    const clean = sanitizeQsoEntryInput(input);
    if (!clean) return null;

    const bucket = this.getOrCreateBucket(ownerKey);
    const existing = bucket.entries.find((e) => e.id === clean.id);
    if (existing) {
      return { ...existing };
    }

    bucket.deletedIds.delete(clean.id);
    bucket.entries.unshift(clean);
    this.saveToDisk();
    return { ...clean };
  }

  /**
   * Permanently removes a logbook entry by ID inside the owner's private bucket
   * and records a tombstone scoped solely to that owner.
   */
  public remove(ownerKey: string, rawId: string): boolean {
    if (!isValidDerivedOwnerKey(ownerKey)) return false;
    const id = sanitizeQsoId(rawId);
    if (!id) return false;

    const bucket = this.getOrCreateBucket(ownerKey);
    const idx = bucket.entries.findIndex((e) => e.id === id);
    const existed = idx !== -1;
    if (existed) {
      bucket.entries.splice(idx, 1);
    }
    bucket.deletedIds.add(id);
    this.saveToDisk();
    return existed;
  }

  /**
   * Reconciles client-persisted logbook entries and manual deletions strictly within
   * the authenticated user's private partition.
   */
  public syncBatch(
    ownerKey: string,
    incomingEntries: AddQsoInput[],
    incomingDeletedIds: unknown[] = []
  ): { qsos: QsoEntry[]; deletedIds: string[] } {
    if (!isValidDerivedOwnerKey(ownerKey)) {
      return { qsos: [], deletedIds: [] };
    }

    const bucket = this.getOrCreateBucket(ownerKey);
    let changed = false;

    for (const rawDel of incomingDeletedIds) {
      const id = sanitizeQsoId(rawDel);
      if (!id) continue;
      if (!bucket.deletedIds.has(id)) {
        bucket.deletedIds.add(id);
        changed = true;
      }
      const idx = bucket.entries.findIndex((e) => e.id === id);
      if (idx !== -1) {
        bucket.entries.splice(idx, 1);
        changed = true;
      }
    }

    const existingIds = new Set(bucket.entries.map((e) => e.id));
    for (const rawEntry of incomingEntries) {
      const clean = sanitizeQsoEntryInput(rawEntry);
      if (!clean || existingIds.has(clean.id) || bucket.deletedIds.has(clean.id)) {
        continue;
      }
      existingIds.add(clean.id);
      bucket.entries.push(clean);
      changed = true;
    }

    if (changed) {
      bucket.entries.sort((a, b) => b.timestampUtc.localeCompare(a.timestampUtc));
      this.saveToDisk();
    }

    return {
      qsos: this.getAll(ownerKey),
      deletedIds: this.getDeletedIds(ownerKey),
    };
  }
}
