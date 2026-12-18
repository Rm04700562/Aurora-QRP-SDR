import type { QsoEntry } from '../types/radio';

export const LOGBOOK_OWNER_SECRET_STORAGE_KEY = 'aurora_logbook_owner_secret_v1';
export const QSO_LOGBOOK_STORAGE_PREFIX = 'aurora_qso_logbook_v2_';
export const QSO_DELETED_IDS_STORAGE_PREFIX = 'aurora_qso_deleted_ids_v2_';

const OWNER_SECRET_PATTERN = /^[a-zA-Z0-9_-]{24,128}$/;

function generateSecureLogbookSecret(): string {
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    const bytes = new Uint8Array(32);
    window.crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.randomUUID) {
    return `${globalThis.crypto.randomUUID().replace(/-/g, '')}${globalThis.crypto
      .randomUUID()
      .replace(/-/g, '')}`;
  }
  return `lgbk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}_${Math.random()
    .toString(36)
    .slice(2)}`.padEnd(32, '0');
}

function sanitizeCallsignStorageKey(callsign?: string): string {
  if (!callsign || typeof callsign !== 'string') return '';
  return callsign.toUpperCase().replace(/[^A-Z0-9/]/g, '').replace(/\//g, '_').slice(0, 16);
}

export function getOrCreateLogbookOwnerSecret(callsign?: string): string {
  if (typeof window === 'undefined') return 'ssr-logbook-owner-secret-0000';
  const cleanCall = sanitizeCallsignStorageKey(callsign);
  const storageKey = cleanCall
    ? `${LOGBOOK_OWNER_SECRET_STORAGE_KEY}_${cleanCall}`
    : LOGBOOK_OWNER_SECRET_STORAGE_KEY;
  try {
    const existing = window.localStorage.getItem(storageKey);
    if (existing && OWNER_SECRET_PATTERN.test(existing.trim())) {
      return existing.trim();
    }
    // If no callsign-specific key exists yet, check legacy unscoped key and migrate it
    const legacy = window.localStorage.getItem(LOGBOOK_OWNER_SECRET_STORAGE_KEY);
    if (legacy && OWNER_SECRET_PATTERN.test(legacy.trim())) {
      window.localStorage.setItem(storageKey, legacy.trim());
      return legacy.trim();
    }
    const prefix = cleanCall ? `${cleanCall.toLowerCase()}_` : 'lgbk_';
    const randomPart = generateSecureLogbookSecret();
    const created = `${prefix}${randomPart}`.slice(0, 64);
    window.localStorage.setItem(storageKey, created);
    return created;
  } catch {
    return generateSecureLogbookSecret();
  }
}

export function setCustomLogbookOwnerSecret(secret: string, callsign?: string): boolean {
  if (typeof window === 'undefined') return false;
  const trimmed = (secret || '').trim();
  if (!OWNER_SECRET_PATTERN.test(trimmed)) return false;
  const cleanCall = sanitizeCallsignStorageKey(callsign);
  const storageKey = cleanCall
    ? `${LOGBOOK_OWNER_SECRET_STORAGE_KEY}_${cleanCall}`
    : LOGBOOK_OWNER_SECRET_STORAGE_KEY;
  try {
    window.localStorage.setItem(storageKey, trimmed);
    return true;
  } catch {
    return false;
  }
}

/**
 * Derives a short non-reversible storage suffix so browser localStorage logbook keys
 * are scoped per private owner without exposing the owner secret in key names.
 */
export function getLogbookOwnerScopeSuffix(ownerSecret?: string): string {
  const secret = (ownerSecret || 'default').trim();
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < secret.length; i += 1) {
    const code = secret.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0)
    .toString(16)
    .padStart(8, '0')}`;
}

function getLogbookStorageKey(ownerScope = 'default'): string {
  return `${QSO_LOGBOOK_STORAGE_PREFIX}${ownerScope}`;
}

function getDeletedIdsStorageKey(ownerScope = 'default'): string {
  return `${QSO_DELETED_IDS_STORAGE_PREFIX}${ownerScope}`;
}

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

export function loadLocalQsoLog(ownerScope = 'default'): QsoEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(getLogbookStorageKey(ownerScope));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const deleted = new Set(loadLocalDeletedQsoIds(ownerScope));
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

export function saveLocalQsoLog(qsos: QsoEntry[], ownerScope = 'default'): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getLogbookStorageKey(ownerScope), JSON.stringify(qsos));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadLocalDeletedQsoIds(ownerScope = 'default'): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(getDeletedIdsStorageKey(ownerScope));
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

export function saveLocalDeletedQsoIds(ids: string[], ownerScope = 'default'): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      getDeletedIdsStorageKey(ownerScope),
      JSON.stringify(Array.from(new Set(ids)))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function persistAddedLocalQso(entry: QsoEntry, ownerScope = 'default'): QsoEntry[] {
  const existing = loadLocalQsoLog(ownerScope).filter((q) => q.id !== entry.id);
  const next = [entry, ...existing];
  saveLocalQsoLog(next, ownerScope);

  const deleted = loadLocalDeletedQsoIds(ownerScope).filter((id) => id !== entry.id);
  saveLocalDeletedQsoIds(deleted, ownerScope);
  return next;
}

export function persistRemovedLocalQso(
  id: string,
  ownerScope = 'default'
): { qsos: QsoEntry[]; deletedIds: string[] } {
  const nextQsos = loadLocalQsoLog(ownerScope).filter((q) => q.id !== id);
  saveLocalQsoLog(nextQsos, ownerScope);

  const nextDeleted = Array.from(new Set([...loadLocalDeletedQsoIds(ownerScope), id]));
  saveLocalDeletedQsoIds(nextDeleted, ownerScope);
  return { qsos: nextQsos, deletedIds: nextDeleted };
}
