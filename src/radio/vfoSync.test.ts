import assert from 'node:assert/strict';
import test from 'node:test';
import { getDisplayModeLabel, resolveActiveDigitalModeId } from './modeControls';
import { resolveVfoSwapState, resolveVfoSwitchState, sanitizeStationPowerW } from './vfoSync';

test('resolveVfoSwitchState syncs band, ATU reset, and USB/LSB sideband when switching VFO A <-> VFO B', () => {
  const toVfoB = resolveVfoSwitchState({
    targetVfo: 'B',
    vfoAFreqHz: 14_250_000,
    vfoBFreqHz: 7_090_000,
    activeBand: '20m',
    mode: 'USB',
  });
  assert.equal(toVfoB.activeVfo, 'B');
  assert.equal(toVfoB.targetFreqHz, 7_090_000);
  assert.equal(toVfoB.nextBand, '40m');
  assert.equal(toVfoB.bandChanged, true);
  assert.equal(toVfoB.resetAtu, true);
  assert.equal(toVfoB.nextMode, 'LSB');

  const backToVfoA = resolveVfoSwitchState({
    targetVfo: 'A',
    vfoAFreqHz: 14_250_000,
    vfoBFreqHz: 7_090_000,
    activeBand: '40m',
    mode: 'LSB',
  });
  assert.equal(backToVfoA.nextBand, '20m');
  assert.equal(backToVfoA.resetAtu, true);
  assert.equal(backToVfoA.nextMode, 'USB');

  const sameBand = resolveVfoSwitchState({
    targetVfo: 'B',
    vfoAFreqHz: 14_250_000,
    vfoBFreqHz: 14_074_000,
    activeBand: '20m',
    mode: 'USB',
  });
  assert.equal(sameBand.bandChanged, false);
  assert.equal(sameBand.resetAtu, false);
  assert.equal(sameBand.nextMode, 'USB');

  const cwPreserve = resolveVfoSwitchState({
    targetVfo: 'B',
    vfoAFreqHz: 14_050_000,
    vfoBFreqHz: 7_025_000,
    activeBand: '20m',
    mode: 'CW',
  });
  assert.equal(cwPreserve.nextBand, '40m');
  assert.equal(cwPreserve.nextMode, 'CW');
});

test('resolveVfoSwapState syncs band, ATU reset, and sideband on A<->B swap', () => {
  const swapped = resolveVfoSwapState({
    activeVfo: 'A',
    vfoAFreqHz: 14_250_000,
    vfoBFreqHz: 7_090_000,
    activeBand: '20m',
    mode: 'USB',
  });
  assert.equal(swapped.nextVfoAFreqHz, 7_090_000);
  assert.equal(swapped.nextVfoBFreqHz, 14_250_000);
  assert.equal(swapped.nextBand, '40m');
  assert.equal(swapped.resetAtu, true);
  assert.equal(swapped.nextMode, 'LSB');

  const digitalSwap = resolveVfoSwapState({
    activeVfo: 'B',
    vfoAFreqHz: 28_074_000,
    vfoBFreqHz: 7_074_000,
    activeBand: '40m',
    mode: 'FT8',
  });
  assert.equal(digitalSwap.nextBand, '10m');
  assert.equal(digitalSwap.nextMode, 'FT8');
});

test('sanitizeStationPowerW supports 0W standby and 500W linear PA telemetry', () => {
  assert.equal(sanitizeStationPowerW(0, 15), 0);
  assert.equal(sanitizeStationPowerW(15, 10), 15);
  assert.equal(sanitizeStationPowerW(500, 15), 500);
  assert.equal(sanitizeStationPowerW(950, 15), 500);
  assert.equal(sanitizeStationPowerW(-12, 15), 0);
  assert.equal(sanitizeStationPowerW(Number.NaN, 15), 15);
  assert.equal(sanitizeStationPowerW('500', 15), 15);
});

test('teleprinterVariant preserves JTTY active identity and label across non-teleprinter tabs', () => {
  assert.equal(resolveActiveDigitalModeId('RTTY', 'waterfall', 'JTTY'), 'JTTY');
  assert.equal(getDisplayModeLabel('RTTY', 'waterfall', 'JTTY'), 'JTTY');
  assert.equal(resolveActiveDigitalModeId('RTTY', 'propmap', 'JTTY'), 'JTTY');
  assert.equal(getDisplayModeLabel('RTTY', 'propmap', 'JTTY'), 'JTTY');
  assert.equal(resolveActiveDigitalModeId('RTTY', 'rtty', 'JTTY'), 'RTTY');
  assert.equal(getDisplayModeLabel('RTTY', 'rtty', 'JTTY'), 'RTTY');
  assert.equal(resolveActiveDigitalModeId('RTTY', 'waterfall', 'RTTY'), 'RTTY');
});
