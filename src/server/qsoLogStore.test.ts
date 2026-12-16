import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { mergeQsoLogbooks } from '../radio/qsoLogPersistence';
import { QsoLogStore } from './qsoLogStore';
import type { QsoEntry } from '../types/radio';

function makeTempStorePath(name: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurora-qso-test-'));
  return path.join(dir, `${name}.json`);
}

function makeSampleEntry(overrides: Partial<QsoEntry> = {}): QsoEntry {
  return {
    id: overrides.id ?? 'qso-sample-1',
    timestampUtc: overrides.timestampUtc ?? '2026-12-15 00:10 UTC',
    callsign: overrides.callsign ?? 'ZS1ROM',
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

describe('QsoLogStore permanent disk persistence', () => {
  it('persists logged QSOs to disk and reloads them identically after a restart', () => {
    const storePath = makeTempStorePath('restart');
    const store1 = new QsoLogStore(storePath);

    const added1 = store1.add({
      id: 'qso-perm-1',
      timestampUtc: '2026-12-15 00:01 UTC',
      callsign: 'zs1rom',
      band: '20m',
      frequencyHz: 14_255_000,
      mode: 'USB',
      rstSent: '59',
      rstRcvd: '57',
      powerW: 100,
      grid: 'jf96',
      notes: 'Cape Town net control',
    });
    const added2 = store1.add({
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
    assert.equal(added1.callsign, 'ZS1ROM');
    assert.equal(added1.grid, 'JF96');
    assert.equal(added1.powerW, 100);

    // Simulate a server restart with a brand-new QsoLogStore instance reading the same file
    const store2 = new QsoLogStore(storePath);
    const reloaded = store2.getAll();
    assert.equal(reloaded.length, 2);
    assert.equal(reloaded[0].id, 'qso-perm-2');
    assert.equal(reloaded[1].id, 'qso-perm-1');
    assert.equal(reloaded[1].notes, 'Cape Town net control');
  });

  it('stores well over 200 entries with zero automatic cap or eviction across restarts', () => {
    const storePath = makeTempStorePath('uncapped');
    const store1 = new QsoLogStore(storePath);

    const totalEntries = 260;
    for (let i = 1; i <= totalEntries; i++) {
      const padded = String(i).padStart(3, '0');
      store1.add({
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

    assert.equal(store1.getAll().length, totalEntries);

    const store2 = new QsoLogStore(storePath);
    const reloaded = store2.getAll();
    assert.equal(reloaded.length, totalEntries);
    assert.ok(reloaded.some((q) => q.id === 'qso-bulk-001'), 'oldest entry must still remain');
    assert.ok(reloaded.some((q) => q.id === 'qso-bulk-260'), 'newest entry must remain');
  });

  it('only removes entries when manually deleted and prevents stale syncs from resurrecting them', () => {
    const storePath = makeTempStorePath('tombstone');
    const store1 = new QsoLogStore(storePath);

    const entryA = store1.add(makeSampleEntry({ id: 'qso-keep', callsign: 'VK2ABC' }));
    const entryB = store1.add(makeSampleEntry({ id: 'qso-remove', callsign: 'JA1XYZ' }));
    assert.ok(entryA && entryB);

    const existed = store1.remove('qso-remove');
    assert.equal(existed, true);
    assert.deepEqual(
      store1.getAll().map((q) => q.id),
      ['qso-keep']
    );
    assert.ok(store1.getDeletedIds().includes('qso-remove'));

    // Restart and try syncing a stale client batch containing the deleted entry
    const store2 = new QsoLogStore(storePath);
    const synced = store2.syncBatch([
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
    assert.equal(freshServer.getAll().length, 0);

    const clientEntries = [
      makeSampleEntry({ id: 'qso-client-1', callsign: 'ZS1ROM', timestampUtc: '2026-12-14 22:00 UTC' }),
      makeSampleEntry({ id: 'qso-client-2', callsign: 'ZL2HAM', timestampUtc: '2026-12-15 00:30 UTC' }),
    ];

    const result = freshServer.syncBatch(clientEntries, ['qso-already-removed']);
    assert.equal(result.qsos.length, 2);
    assert.equal(result.qsos[0].id, 'qso-client-2');
    assert.equal(result.qsos[1].id, 'qso-client-1');
    assert.ok(result.deletedIds.includes('qso-already-removed'));

    // Verify synced entries were flushed to disk
    const restarted = new QsoLogStore(coldStartPath);
    assert.equal(restarted.getAll().length, 2);
  });
});

describe('mergeQsoLogbooks client/server reconciliation', () => {
  it('preserves all local entries when server restarts empty and flags them for upload', () => {
    const local = [
      makeSampleEntry({ id: 'qso-local-1', callsign: 'ZS1ROM', timestampUtc: '2026-12-14 18:00 UTC' }),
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
      makeSampleEntry({ id: 'qso-1', callsign: 'ZS1ROM', timestampUtc: '2026-12-15 00:01 UTC' }),
      makeSampleEntry({ id: 'qso-deleted-on-server', callsign: 'DL1OLD', timestampUtc: '2026-12-15 00:02 UTC' }),
    ];
    const server = [
      makeSampleEntry({ id: 'qso-1', callsign: 'ZS1ROM', timestampUtc: '2026-12-15 00:01 UTC' }),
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
