import type { QsoEntry } from '../types/radio';

export const QSO_LOGBOOK_STORAGE_KEY = 'aurora_qso_logbook_v1';
export const QSO_DELETED_IDS_STORAGE_KEY = 'aurora_qso_deleted_ids_v1';

export function normalizeQsoEntry(raw: unknown): QsoEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<QsoEntry>;
  if (typeof obj.id !== 'string' || !obj.id.trim()) return null;
  if (typeof obj.callsign !== 'string' || !obj.callsign.trim()) return null;
  if (typeof obj.timestampUtc !== 'string' || !obj.timestampUtc.trim()) return null;

  return {
    id: obj.id.trim(),
    timestampUtc: obj.timestampUtc.trim(),
    callsign: obj.callsign.trim().toUpperCase(),
    band: obj.band || '20m',
    frequencyHz: Number.isFinite(Number(obj.frequencyHz)) ? Number(obj.frequencyHz) : 14_250_000,
    mode: obj.mode || 'USB',
    rstSent: typeof obj.rstSent === 'string' && obj.rstSent.trim() ? obj.rstSent.trim() : '59',
    rstRcvd: typeof obj.rstRcvd === 'string' && obj.rstRcvd.trim() ? obj.rstRcvd.trim() : '59',
    powerW: Number.isFinite(Number(obj.powerW)) ? Number(obj.powerW) : 15,
    grid: typeof obj.grid === 'string' ? obj.grid.trim().toUpperCase() : '',
    notes: typeof obj.notes === 'string' ? obj.notes.trim() : '',
  };
}

/**
 * Merges local browser logbook entries and server logbook entries without any automatic
 * truncation or expiration. Entries remain permanently unless their ID is recorded as
 * manually removed in either local or server tombstones.
 */
export function mergeQsoLogbooks(params: {
  localQsos: QsoEntry[];
  serverQsos: QsoEntry[];
  localDeletedIds: string[];
  serverDeletedIds?: string[];
}): {
  mergedQsos: QsoEntry[];
  mergedDeletedIds: string[];
  missingOnServer: QsoEntry[];
  deletedMissingOnServer: string[];
} {
  const serverDeletedSet = new Set(
    (params.serverDeletedIds ?? []).filter((id): id is string => typeof id === 'string' && Boolean(id.trim()))
  );
  const deletedSet = new Set<string>(serverDeletedSet);
  for (const id of params.localDeletedIds) {
    if (typeof id === 'string' && id.trim()) {
      deletedSet.add(id.trim());
    }
  }

  const serverIds = new Set<string>();
  const byId = new Map<string, QsoEntry>();

  for (const raw of params.serverQsos) {
    const clean = normalizeQsoEntry(raw);
    if (!clean || deletedSet.has(clean.id)) continue;
    serverIds.add(clean.id);
    if (!byId.has(clean.id)) {
      byId.set(clean.id, clean);
    }
  }

  const missingOnServer: QsoEntry[] = [];
  for (const raw of params.localQsos) {
    const clean = normalizeQsoEntry(raw);
    if (!clean || deletedSet.has(clean.id)) continue;
    if (!byId.has(clean.id)) {
      byId.set(clean.id, clean);
    }
    if (!serverIds.has(clean.id)) {
      missingOnServer.push(clean);
    }
  }

  const deletedMissingOnServer = Array.from(deletedSet).filter((id) => !serverDeletedSet.has(id));
  const mergedQsos = Array.from(byId.values()).sort((a, b) =>
    b.timestampUtc.localeCompare(a.timestampUtc)
  );

  return {
    mergedQsos,
    mergedDeletedIds: Array.from(deletedSet),
    missingOnServer,
    deletedMissingOnServer,
  };
}

export function loadLocalQsoLog(): QsoEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(QSO_LOGBOOK_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const deleted = new Set(loadLocalDeletedQsoIds());
    const seen = new Set<string>();
    const out: QsoEntry[] = [];
    for (const item of parsed) {
      const clean = normalizeQsoEntry(item);
      if (!clean || seen.has(clean.id) || deleted.has(clean.id)) continue;
      seen.add(clean.id);
      out.push(clean);
    }
    return out;
  } catch {
    return [];
  }
}

export function saveLocalQsoLog(qsos: QsoEntry[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(QSO_LOGBOOK_STORAGE_KEY, JSON.stringify(qsos));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadLocalDeletedQsoIds(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(QSO_DELETED_IDS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return Array.from(
      new Set(parsed.filter((id): id is string => typeof id === 'string' && Boolean(id.trim())))
    );
  } catch {
    return [];
  }
}

export function saveLocalDeletedQsoIds(ids: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(QSO_DELETED_IDS_STORAGE_KEY, JSON.stringify(Array.from(new Set(ids))));
  } catch {
    // Ignore storage quota errors
  }
}

export function persistAddedLocalQso(entry: QsoEntry): QsoEntry[] {
  const existing = loadLocalQsoLog().filter((q) => q.id !== entry.id);
  const next = [entry, ...existing];
  saveLocalQsoLog(next);

  const deleted = loadLocalDeletedQsoIds().filter((id) => id !== entry.id);
  saveLocalDeletedQsoIds(deleted);
  return next;
}

export function persistRemovedLocalQso(id: string): { qsos: QsoEntry[]; deletedIds: string[] } {
  const nextQsos = loadLocalQsoLog().filter((q) => q.id !== id);
  saveLocalQsoLog(nextQsos);

  const nextDeleted = Array.from(new Set([...loadLocalDeletedQsoIds(), id]));
  saveLocalDeletedQsoIds(nextDeleted);
  return { qsos: nextQsos, deletedIds: nextDeleted };
}
