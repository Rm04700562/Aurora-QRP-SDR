import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeTargetCallsign,
  resolveModerationMode,
  validateModerationRequest,
} from './adminModeration';

test('normalizeTargetCallsign strips spaces/symbols and rejects empty or single-char inputs', () => {
  assert.equal(normalizeTargetCallsign('  zs6abc  '), 'ZS6ABC');
  assert.equal(normalizeTargetCallsign('26hr004!@#'), '26HR004');
  assert.equal(normalizeTargetCallsign('m0abc/p'), 'M0ABC/P');
  assert.equal(normalizeTargetCallsign(''), '');
  assert.equal(normalizeTargetCallsign('   '), '');
  assert.equal(normalizeTargetCallsign('A'), '');
  assert.equal(normalizeTargetCallsign(null), '');
});

test('resolveModerationMode supports explicit modes and legacy banCallsign boolean', () => {
  assert.equal(resolveModerationMode('disconnect', true), 'disconnect');
  assert.equal(resolveModerationMode('remove', false), 'remove');
  assert.equal(resolveModerationMode('block', false), 'block');
  assert.equal(resolveModerationMode(undefined, true), 'block');
  assert.equal(resolveModerationMode(undefined, false), 'disconnect');
});

test('validateModerationRequest rejects missing targets and protects ZS1ROM', () => {
  const empty = validateModerationRequest({ callsign: '   ', mode: 'block' });
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.equal(empty.status, 400);

  const selfBlock = validateModerationRequest({ callsign: 'zs1rom', mode: 'block' });
  assert.equal(selfBlock.ok, false);
  if (!selfBlock.ok) {
    assert.equal(selfBlock.status, 400);
    assert.match(selfBlock.error, /ZS1ROM/);
  }

  const connectedSelf = validateModerationRequest(
    { stationId: 'op-123', mode: 'remove' },
    'ZS1ROM'
  );
  assert.equal(connectedSelf.ok, false);
});

test('validateModerationRequest returns sanitized callsign, mode, and custom or default reason', () => {
  const blockReq = validateModerationRequest({
    callsign: '  w1bad ',
    mode: 'block',
    reason: 'Off-band interference',
  });
  assert.equal(blockReq.ok, true);
  if (blockReq.ok) {
    assert.equal(blockReq.callsign, 'W1BAD');
    assert.equal(blockReq.mode, 'block');
    assert.equal(blockReq.reason, 'Off-band interference');
  }

  const removeReq = validateModerationRequest({
    callsign: '26HR019',
    mode: 'remove',
  });
  assert.equal(removeReq.ok, true);
  if (removeReq.ok) {
    assert.equal(removeReq.callsign, '26HR019');
    assert.equal(removeReq.mode, 'remove');
    assert.match(removeReq.reason, /Removed from registry/);
  }
});
