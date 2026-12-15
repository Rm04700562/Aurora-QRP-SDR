import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ADMIN_OPERATOR_CALLSIGN,
  ADMIN_SESSION_TTL_MS,
  AdminAuthManager,
  hashPasscode,
  SaltedPasscodeHash,
  verifyPasscodeAgainst,
} from './adminAuth.ts';

test('hashPasscode and verifyPasscodeAgainst verify matching passcodes and reject mismatches', () => {
  const cred = hashPasscode('aurora-net-control-73');
  assert.equal(verifyPasscodeAgainst('aurora-net-control-73', cred), true);
  assert.equal(verifyPasscodeAgainst('wrong-passcode', cred), false);
  assert.equal(verifyPasscodeAgainst('', cred), false);
  assert.equal(verifyPasscodeAgainst('env-secret-99', 'env-secret-99'), true);
  assert.equal(verifyPasscodeAgainst('env-secret-98', 'env-secret-99'), false);
});

test('AdminAuthManager supports first-run ZS1ROM setup, locks setup once claimed, and persists hash', () => {
  let savedCred: SaltedPasscodeHash | null = null;
  const auth = new AdminAuthManager({
    sessionSecret: 'test-session-secret',
    getEnvPasscode: () => '',
    onClaimedCredChange: (cred) => {
      savedCred = cred;
    },
  });

  assert.deepEqual(auth.getStatus(), {
    requiredOperator: ADMIN_OPERATOR_CALLSIGN,
    configured: false,
    requiresSetup: true,
    authSource: 'unconfigured',
  });

  // Non-ZS1ROM callsign is rejected
  const badOp = auth.setup('W1AW', 'validpass123');
  assert.equal(badOp.ok, false);
  assert.equal(badOp.status, 403);

  // Short passcode is rejected
  const shortPass = auth.setup('ZS1ROM', '12345');
  assert.equal(shortPass.ok, false);
  assert.equal(shortPass.status, 400);

  // Valid first-run setup succeeds and issues valid Bearer token
  const setupRes = auth.setup('zs1rom', 'CapeTown73!');
  assert.equal(setupRes.ok, true);
  assert.ok(savedCred !== null);
  assert.equal(auth.verifyBearer(`Bearer ${setupRes.token}`), true);

  // Second setup attempt is locked (409)
  const repeatSetup = auth.setup('ZS1ROM', 'AnotherPass99');
  assert.equal(repeatSetup.ok, false);
  assert.equal(repeatSetup.status, 409);

  // Reloading a new manager instance with the persisted hash allows immediate login
  const restarted = new AdminAuthManager({
    sessionSecret: 'test-session-secret-2',
    getEnvPasscode: () => '',
    initialClaimedCred: savedCred,
  });
  assert.equal(restarted.getStatus().requiresSetup, false);
  assert.equal(restarted.getStatus().authSource, 'claimed');

  const loginRes = restarted.login('ZS1ROM', 'CapeTown73!', 'ip-1');
  assert.equal(loginRes.ok, true);
  assert.equal(restarted.verifyBearer(`Bearer ${loginRes.token}`), true);

  // Revocation locks token immediately
  assert.equal(restarted.revokeBearer(`Bearer ${loginRes.token}`), true);
  assert.equal(restarted.verifyBearer(`Bearer ${loginRes.token}`), false);
});

test('ADMIN_PASSCODE environment secret always overrides any claimed fallback hash', () => {
  const claimed = hashPasscode('OldClaimed73!');
  const auth = new AdminAuthManager({
    sessionSecret: 'test-session-secret',
    getEnvPasscode: () => 'EnvOverridePass73!',
    initialClaimedCred: claimed,
  });

  assert.equal(auth.getStatus().authSource, 'env');
  assert.equal(auth.getStatus().requiresSetup, false);

  const oldFail = auth.login('ZS1ROM', 'OldClaimed73!', 'ip-1');
  assert.equal(oldFail.ok, false);
  assert.equal(oldFail.status, 401);

  const envOk = auth.login('ZS1ROM', 'EnvOverridePass73!', 'ip-1');
  assert.equal(envOk.ok, true);

  // Changing password is blocked when env secret manages auth
  const rotateBlocked = auth.changePassword(`Bearer ${envOk.token}`, 'EnvOverridePass73!', 'NewPass99!');
  assert.equal(rotateBlocked.ok, false);
  assert.equal(rotateBlocked.status, 409);
});

test('AdminAuthManager expires sessions after TTL and rotates claimed passwords securely', () => {
  let nowMs = 1_700_000_000_000;
  const auth = new AdminAuthManager({
    sessionSecret: 'test-session-secret',
    getEnvPasscode: () => '',
    now: () => nowMs,
  });

  const setup = auth.setup('ZS1ROM', 'InitialPass73!');
  assert.equal(setup.ok, true);
  if (!setup.ok) return;

  const rotate = auth.changePassword(`Bearer ${setup.token}`, 'InitialPass73!', 'RotatedPass88!');
  assert.equal(rotate.ok, true);

  assert.equal(auth.login('ZS1ROM', 'InitialPass73!', 'ip-2').ok, false);
  assert.equal(auth.login('ZS1ROM', 'RotatedPass88!', 'ip-2').ok, true);

  // Advance past session TTL
  nowMs += ADMIN_SESSION_TTL_MS + 1000;
  assert.equal(auth.verifyBearer(`Bearer ${setup.token}`), false);
});
