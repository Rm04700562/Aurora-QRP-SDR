import fs from 'fs';
import path from 'path';
import type { BandId, QsoEntry, RadioMode } from '../types/radio';
import { DEFAULT_TX_POWER_W, MAX_PA_POWER_W } from '../radio/physics';

export interface QsoLogStoreSnapshot {
  version: 1;
  qsos: QsoEntry[];
  deletedIds: string[];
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

/**
 * Permanent, uncapped QSO logbook store backed by atomic JSON disk persistence.
 * Entries remain in the logbook permanently across restarts and never auto-evict;
 * they are only removed when explicitly deleted by the operator.
 */
export class QsoLogStore {
  private readonly filePath: string;
  private entries: QsoEntry[] = [];
  private deletedIds = new Set<string>();

  constructor(filePath: string) {
    this.filePath = filePath;
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<QsoLogStoreSnapshot> | QsoEntry[];

      const rawDeleted = Array.isArray(parsed)
        ? []
        : Array.isArray(parsed?.deletedIds)
        ? parsed.deletedIds
        : [];
      for (const rawId of rawDeleted) {
        const cleanId = sanitizeQsoId(rawId);
        if (cleanId) this.deletedIds.add(cleanId);
      }

      const rawQsos = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.qsos)
        ? parsed.qsos
        : [];

      const seen = new Set<string>();
      const loaded: QsoEntry[] = [];
      for (const item of rawQsos) {
        const clean = sanitizeQsoEntryInput(item as AddQsoInput);
        if (!clean || seen.has(clean.id) || this.deletedIds.has(clean.id)) continue;
        seen.add(clean.id);
        loaded.push(clean);
      }
      this.entries = loaded;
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
      const snapshot: QsoLogStoreSnapshot = {
        version: 1,
        qsos: this.entries,
        deletedIds: Array.from(this.deletedIds),
      };
      const tmpPath = `${this.filePath}.tmp-${process.pid}-${Date.now()}`;
      fs.writeFileSync(tmpPath, JSON.stringify(snapshot, null, 2), 'utf8');
      fs.renameSync(tmpPath, this.filePath);
    } catch {
      // Ignore write failures in read-only sandboxes
    }
  }

  public getAll(): QsoEntry[] {
    return this.entries.map((entry) => ({ ...entry }));
  }

  public getDeletedIds(): string[] {
    return Array.from(this.deletedIds);
  }

  public add(input: AddQsoInput): QsoEntry | null {
    const clean = sanitizeQsoEntryInput(input);
    if (!clean) return null;

    const existing = this.entries.find((e) => e.id === clean.id);
    if (existing) {
      return { ...existing };
    }

    // Explicitly adding a new QSO ensures it is not blocked by a stale tombstone
    this.deletedIds.delete(clean.id);
    this.entries.unshift(clean);
    this.saveToDisk();
    return { ...clean };
  }

  /**
   * Permanently removes a logbook entry by ID and records a tombstone so stale
   * browser tabs syncing older local caches never resurrect a manually deleted entry.
   */
  public remove(rawId: string): boolean {
    const id = sanitizeQsoId(rawId);
    if (!id) return false;

    const idx = this.entries.findIndex((e) => e.id === id);
    const existed = idx !== -1;
    if (existed) {
      this.entries.splice(idx, 1);
    }
    this.deletedIds.add(id);
    this.saveToDisk();
    return existed;
  }

  /**
   * Reconciles client-persisted logbook entries and manual deletions with the server store.
   * Restores any entries missing on the server (e.g. after a container cold start) while
   * strictly honoring all manual deletions from either client or server.
   */
  public syncBatch(
    incomingEntries: AddQsoInput[],
    incomingDeletedIds: unknown[] = []
  ): { qsos: QsoEntry[]; deletedIds: string[] } {
    let changed = false;

    for (const rawDel of incomingDeletedIds) {
      const id = sanitizeQsoId(rawDel);
      if (!id) continue;
      if (!this.deletedIds.has(id)) {
        this.deletedIds.add(id);
        changed = true;
      }
      const idx = this.entries.findIndex((e) => e.id === id);
      if (idx !== -1) {
        this.entries.splice(idx, 1);
        changed = true;
      }
    }

    const existingIds = new Set(this.entries.map((e) => e.id));
    for (const rawEntry of incomingEntries) {
      const clean = sanitizeQsoEntryInput(rawEntry);
      if (!clean || existingIds.has(clean.id) || this.deletedIds.has(clean.id)) {
        continue;
      }
      existingIds.add(clean.id);
      this.entries.push(clean);
      changed = true;
    }

    if (changed) {
      this.entries.sort((a, b) => b.timestampUtc.localeCompare(a.timestampUtc));
      this.saveToDisk();
    }

    return {
      qsos: this.getAll(),
      deletedIds: this.getDeletedIds(),
    };
  }
}
