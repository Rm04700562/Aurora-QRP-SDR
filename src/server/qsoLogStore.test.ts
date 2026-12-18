import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { getLogbookOwnerScopeSuffix, mergeQsoLogbooks } from '../radio/qsoLogPersistence';
import { deriveLogbookOwnerKey, QsoLogStore } from './qsoLogStore';
import type { QsoEntry } from '../types/radio';

const OWNER_A = deriveLogbookOwnerKey('user-alpha-private-logbook-secret-123456')!;
const OWNER_B = deriveLogbookOwnerKey('user-bravo-private-logbook-secret-654321')!;

function makeTempStorePath(name: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurora-qso-test-'));
  return path.join(dir, `${name}.json`);
}

function makeSampleEntry(overrides: Partial<QsoEntry> = {}): QsoEntry {
  return {
    id: overrides.id ?? 'qso-sample-1',
    timestampUtc: overrides.timestampUtc ?? '2026-12-15 00:10 UTC',
    callsign: overrides.callsign ?? 'ZS1AR',
    band: overrides.band ?? '20m',
    frequencyHz: overrides.frequencyHz ?? 14_250_000,
    mode: overrides.mode ?? 'USB',
    rstSent: overrides.rstSent ?? '59',
    rstRcvd: overrides.rstRcvd ?? '59',
    powerW: overrides.powerW ?? 50,
    grid: overrides.grid ?? 'JF96',
    notes: overrides.notes ?? 'Solid copy via long path',
  };
}

describe('QsoLogStore private per-user permanent disk persistence', () => {
  it('validates owner secrets strictly and hashes them non-reversibly', () => {
    assert.equal(deriveLogbookOwnerKey(null), null);
    assert.equal(deriveLogbookOwnerKey('too-short'), null);
    assert.equal(deriveLogbookOwnerKey('invalid spaces & chars 1234567890'), null);
    assert.ok(OWNER_A && /^[a-f0-9]{64}$/.test(OWNER_A));
    assert.notEqual(OWNER_A, OWNER_B);
    assert.notEqual(
      getLogbookOwnerScopeSuffix('user-alpha-private-logbook-secret-123456'),
      getLogbookOwnerScopeSuffix('user-bravo-private-logbook-secret-654321')
    );
  });

  it('persists logged QSOs privately per user and reloads them identically after a restart', () => {
    const storePath = makeTempStorePath('restart');
    const store1 = new QsoLogStore(storePath);

    const added1 = store1.add(OWNER_A, {
      id: 'qso-perm-1',
      timestampUtc: '2026-12-15 00:01 UTC',
      callsign: 'zs1ar',
      band: '20m',
      frequencyHz: 14_255_000,
      mode: 'USB',
      rstSent: '59',
      rstRcvd: '57',
      powerW: 100,
      grid: 'jf96',
      notes: 'Cape Town net control',
    });
    const added2 = store1.add(OWNER_A, {
      id: 'qso-perm-2',
      timestampUtc: '2026-12-15 00:05 UTC',
      callsign: 'W1AW',
      band: '40m',
      frequencyHz: 7_185_000,
      mode: 'LSB',
      rstSent: '59',
      rstRcvd: '59',
      powerW: 50,
      grid: 'FN31',
      notes: 'Newington bulletin check-in',
    });

    assert.ok(added1);
    assert.ok(added2);
    assert.equal(added1.callsign, 'ZS1AR');
    assert.equal(added1.grid, 'JF96');
    assert.equal(added1.powerW, 100);

    // User B sees nothing in User A's private logbook
    assert.deepEqual(store1.getAll(OWNER_B), []);

    // Simulate a server restart with a brand-new QsoLogStore instance reading the same file
    const store2 = new QsoLogStore(storePath);
    const reloaded = store2.getAll(OWNER_A);
    assert.equal(reloaded.length, 2);
    assert.equal(reloaded[0].id, 'qso-perm-2');
    assert.equal(reloaded[1].id, 'qso-perm-1');
    assert.equal(reloaded[1].notes, 'Cape Town net control');
    assert.deepEqual(store2.getAll(OWNER_B), []);
  });

  it('strictly isolates reads, syncs, and deletions between separate users', () => {
    const storePath = makeTempStorePath('isolation');
    const store = new QsoLogStore(storePath);

    store.add(OWNER_A, makeSampleEntry({ id: 'qso-shared-id-test', callsign: 'JA1XYZ', notes: 'Alpha private QSO' }));
    store.add(OWNER_B, makeSampleEntry({ id: 'qso-bravo-only', callsign: 'DL1ABC', notes: 'Bravo private QSO' }));

    assert.deepEqual(
      store.getAll(OWNER_A).map((q) => q.callsign),
      ['JA1XYZ']
    );
    assert.deepEqual(
      store.getAll(OWNER_B).map((q) => q.callsign),
      ['DL1ABC']
    );

    // User B attempting to delete User A's ID must NOT delete or tombstone User A's entry
    store.remove(OWNER_B, 'qso-shared-id-test');
    assert.deepEqual(
      store.getAll(OWNER_A).map((q) => q.id),
      ['qso-shared-id-test']
    );
    assert.equal(store.getDeletedIds(OWNER_A).includes('qso-shared-id-test'), false);

    // User B syncing returns only User B's partition
    const syncedB = store.syncBatch(OWNER_B, [], []);
    assert.deepEqual(
      syncedB.qsos.map((q) => q.id),
      ['qso-bravo-only']
    );
  });

  it('never leaks legacy unscoped v1 logbook entries to individual users', () => {
    const storePath = makeTempStorePath('legacy-v1');
    fs.writeFileSync(
      storePath,
      JSON.stringify({
        version: 1,
        qsos: [makeSampleEntry({ id: 'qso-legacy-shared', callsign: 'OLDUSER' })],
        deletedIds: [],
      }),
      'utf8'
    );
    const store = new QsoLogStore(storePath);
    assert.deepEqual(store.getAll(OWNER_A), []);
    assert.deepEqual(store.getAll(OWNER_B), []);
  });

  it('stores well over 200 entries with zero automatic cap or eviction across restarts', () => {
    const storePath = makeTempStorePath('uncapped');
    const store1 = new QsoLogStore(storePath);

    const totalEntries = 260;
    for (let i = 1; i <= totalEntries; i++) {
      const padded = String(i).padStart(3, '0');
      store1.add(OWNER_A, {
        id: `qso-bulk-${padded}`,
        timestampUtc: `2026-12-15 00:${String(Math.floor(i / 60)).padStart(2, '0')} UTC`,
        callsign: `K1TEST${i}`,
        band: '20m',
        frequencyHz: 14_200_000 + i * 100,
        mode: 'USB',
        rstSent: '59',
        rstRcvd: '59',
        powerW: 15,
        grid: 'FN31',
        notes: `Contact #${i}`,
      });
    }

    assert.equal(store1.getAll(OWNER_A).length, totalEntries);

    const store2 = new QsoLogStore(storePath);
    const reloaded = store2.getAll(OWNER_A);
    assert.equal(reloaded.length, totalEntries);
    assert.ok(reloaded.some((q) => q.id === 'qso-bulk-001'), 'oldest entry must still remain');
    assert.ok(reloaded.some((q) => q.id === 'qso-bulk-260'), 'newest entry must remain');
  });

  it('only removes entries when manually deleted and prevents stale syncs from resurrecting them', () => {
    const storePath = makeTempStorePath('tombstone');
    const store1 = new QsoLogStore(storePath);

    const entryA = store1.add(OWNER_A, makeSampleEntry({ id: 'qso-keep', callsign: 'VK2ABC' }));
    const entryB = store1.add(OWNER_A, makeSampleEntry({ id: 'qso-remove', callsign: 'JA1XYZ' }));
    assert.ok(entryA && entryB);

    const existed = store1.remove(OWNER_A, 'qso-remove');
    assert.equal(existed, true);
    assert.deepEqual(
      store1.getAll(OWNER_A).map((q) => q.id),
      ['qso-keep']
    );
    assert.ok(store1.getDeletedIds(OWNER_A).includes('qso-remove'));

    // Restart and try syncing a stale client batch containing the deleted entry
    const store2 = new QsoLogStore(storePath);
    const synced = store2.syncBatch(OWNER_A, [
      makeSampleEntry({ id: 'qso-remove', callsign: 'JA1XYZ' }),
      makeSampleEntry({ id: 'qso-offline-new', callsign: 'G4ELN', timestampUtc: '2026-12-15 00:20 UTC' }),
    ]);

    assert.deepEqual(
      synced.qsos.map((q) => q.id),
      ['qso-offline-new', 'qso-keep']
    );
    assert.ok(synced.deletedIds.includes('qso-remove'));
  });

  it('restores client-persisted entries onto a fresh server after an ephemeral cold start', () => {
    const coldStartPath = makeTempStorePath('cold-start');
    const freshServer = new QsoLogStore(coldStartPath);
    assert.equal(freshServer.getAll(OWNER_A).length, 0);

    const clientEntries = [
      makeSampleEntry({ id: 'qso-client-1', callsign: 'ZS1AR', timestampUtc: '2026-12-14 22:00 UTC' }),
      makeSampleEntry({ id: 'qso-client-2', callsign: 'ZL2HAM', timestampUtc: '2026-12-15 00:30 UTC' }),
    ];

    const result = freshServer.syncBatch(OWNER_A, clientEntries, ['qso-already-removed']);
    assert.equal(result.qsos.length, 2);
    assert.equal(result.qsos[0].id, 'qso-client-2');
    assert.equal(result.qsos[1].id, 'qso-client-1');
    assert.ok(result.deletedIds.includes('qso-already-removed'));

    // Verify synced entries were flushed to disk strictly for OWNER_A
    const restarted = new QsoLogStore(coldStartPath);
    assert.equal(restarted.getAll(OWNER_A).length, 2);
    assert.equal(restarted.getAll(OWNER_B).length, 0);
  });
});

describe('mergeQsoLogbooks client/server reconciliation', () => {
  it('preserves all local entries when server restarts empty and flags them for upload', () => {
    const local = [
      makeSampleEntry({ id: 'qso-local-1', callsign: 'ZS1AR', timestampUtc: '2026-12-14 18:00 UTC' }),
      makeSampleEntry({ id: 'qso-local-2', callsign: 'W1AW', timestampUtc: '2026-12-15 01:00 UTC' }),
    ];

    const merged = mergeQsoLogbooks({
      localQsos: local,
      serverQsos: [],
      localDeletedIds: ['qso-manual-del'],
      serverDeletedIds: [],
    });

    assert.equal(merged.mergedQsos.length, 2);
    assert.equal(merged.missingOnServer.length, 2);
    assert.deepEqual(merged.deletedMissingOnServer, ['qso-manual-del']);
  });

  it('honors manual deletions from either local or server without truncating valid entries', () => {
    const local = [
      makeSampleEntry({ id: 'qso-1', callsign: 'ZS1AR', timestampUtc: '2026-12-15 00:01 UTC' }),
      makeSampleEntry({ id: 'qso-deleted-on-server', callsign: 'DL1OLD', timestampUtc: '2026-12-15 00:02 UTC' }),
    ];
    const server = [
      makeSampleEntry({ id: 'qso-1', callsign: 'ZS1AR', timestampUtc: '2026-12-15 00:01 UTC' }),
      makeSampleEntry({ id: 'qso-deleted-locally', callsign: 'F5OLD', timestampUtc: '2026-12-15 00:03 UTC' }),
      makeSampleEntry({ id: 'qso-server-only', callsign: 'JA1NEW', timestampUtc: '2026-12-15 00:04 UTC' }),
    ];

    const merged = mergeQsoLogbooks({
      localQsos: local,
      serverQsos: server,
      localDeletedIds: ['qso-deleted-locally'],
      serverDeletedIds: ['qso-deleted-on-server'],
    });

    assert.deepEqual(
      merged.mergedQsos.map((q) => q.id),
      ['qso-server-only', 'qso-1']
    );
    assert.equal(merged.missingOnServer.length, 0);
    assert.deepEqual(merged.deletedMissingOnServer, ['qso-deleted-locally']);
    assert.ok(merged.mergedDeletedIds.includes('qso-deleted-locally'));
    assert.ok(merged.mergedDeletedIds.includes('qso-deleted-on-server'));
  });
});

describe('Station callsign secret scoping and cross-device restore', () => {
  it('scopes secrets per callsign, migrates legacy unscoped keys, and supports custom key restore', async () => {
    const {
      getOrCreateLogbookOwnerSecret,
      setCustomLogbookOwnerSecret,
      LOGBOOK_OWNER_SECRET_STORAGE_KEY,
    } = await import('../radio/qsoLogPersistence');

    const storage = new Map<string, string>();
    const mockLocalStorage = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, val: string) => storage.set(key, val),
      removeItem: (key: string) => storage.delete(key),
    };

    // Install mock window.localStorage for this test
    const originalWindow = (globalThis as unknown as { window?: unknown }).window;
    (globalThis as unknown as { window: unknown }).window = {
      localStorage: mockLocalStorage,
      crypto: {
        getRandomValues: (buf: Uint8Array) => {
          for (let i = 0; i < buf.length; i++) buf[i] = (i * 7 + 13) % 256;
          return buf;
        },
      },
    };

    try {
      // 1. Initial creation for ZS6PVD
      const secretZs6 = getOrCreateLogbookOwnerSecret('ZS6PVD');
      assert.ok(secretZs6.startsWith('zs6pvd_'));
      assert.equal(getOrCreateLogbookOwnerSecret('ZS6PVD'), secretZs6);

      // 2. Different station callsign W1AW gets a completely different secret
      const secretW1aw = getOrCreateLogbookOwnerSecret('W1AW');
      assert.ok(secretW1aw.startsWith('w1aw_'));
      assert.notEqual(secretZs6, secretW1aw);

      // 3. Server partitions for both callsigns are completely isolated
      const keyZs6 = deriveLogbookOwnerKey(secretZs6)!;
      const keyW1aw = deriveLogbookOwnerKey(secretW1aw)!;
      assert.ok(keyZs6 && keyW1aw);
      assert.notEqual(keyZs6, keyW1aw);

      // 4. Legacy migration: if legacy key existed, it migrates to the station's scoped key
      storage.clear();
      const legacySecret = 'legacy_secret_random_token_1234567890abcdef';
      storage.set(LOGBOOK_OWNER_SECRET_STORAGE_KEY, legacySecret);
      const migratedSecret = getOrCreateLogbookOwnerSecret('ZS1AR');
      assert.equal(migratedSecret, legacySecret);
      assert.equal(
        storage.get(`${LOGBOOK_OWNER_SECRET_STORAGE_KEY}_ZS1AR`),
        legacySecret
      );

      // 5. Restoring a custom key from another laptop/browser
      const customKeyFromOtherDevice = 'remote_backup_station_key_9876543210zyxwvu';
      const success = setCustomLogbookOwnerSecret(customKeyFromOtherDevice, 'ZS6PVD');
      assert.equal(success, true);
      assert.equal(getOrCreateLogbookOwnerSecret('ZS6PVD'), customKeyFromOtherDevice);

      // Reject invalid malformed passkeys
      assert.equal(setCustomLogbookOwnerSecret('too-short', 'ZS6PVD'), false);
      assert.equal(setCustomLogbookOwnerSecret('invalid spaces in key 123456789', 'ZS6PVD'), false);
    } finally {
      if (originalWindow === undefined) {
        delete (globalThis as unknown as { window?: unknown }).window;
      } else {
        (globalThis as unknown as { window: unknown }).window = originalWindow;
      }
    }
  });
});
