import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampKnobValue,
  computeKnobDragValue,
  knobValueToAngleDeg,
  normalizeKnobValue,
  snapKnobValue,
  stepKnobByKeyboard,
} from './rotaryKnob';

test('snapKnobValue clamps and snaps integer, bipolar, and fractional steps without drift', () => {
  assert.equal(clampKnobValue(120, 0, 100), 100);
  assert.equal(clampKnobValue(-5, 0, 100), 0);
  assert.equal(clampKnobValue(Number.NaN, 1, 100), 1);

  // Fractional 0.5 dB step (S-Meter calibration)
  assert.equal(snapKnobValue(6.24, 2, 12, 0.5), 6);
  assert.equal(snapKnobValue(6.26, 2, 12, 0.5), 6.5);
  assert.equal(snapKnobValue(12.9, 2, 12, 0.5), 12);

  // Bipolar 10 Hz step (RTTY fine-tune)
  assert.equal(snapKnobValue(-14, -200, 200, 10), -10);
  assert.equal(snapKnobValue(-16, -200, 200, 10), -20);
  assert.equal(snapKnobValue(0.1, -200, 200, 10), 0);
});

test('knobValueToAngleDeg maps min/center/max accurately across -135deg to +135deg sweep', () => {
  assert.equal(normalizeKnobValue(0, 0, 100), 0);
  assert.equal(normalizeKnobValue(50, 0, 100), 0.5);
  assert.equal(normalizeKnobValue(100, 0, 100), 1);

  assert.equal(knobValueToAngleDeg(0, 0, 100), -135);
  assert.equal(knobValueToAngleDeg(50, 0, 100), 0);
  assert.equal(knobValueToAngleDeg(100, 0, 100), 135);

  // Bipolar center zero sits at 12 o'clock (0 deg)
  assert.equal(knobValueToAngleDeg(0, -200, 200), 0);
  assert.equal(knobValueToAngleDeg(-200, -200, 200), -135);
  assert.equal(knobValueToAngleDeg(200, -200, 200), 135);
});

test('computeKnobDragValue supports vertical, horizontal, fine-shift, and 90deg rotated landscape drags', () => {
  // Dragging UP increases value
  const up = computeKnobDragValue({
    startX: 100,
    startY: 200,
    clientX: 100,
    clientY: 140,
    startVal: 50,
    min: 0,
    max: 100,
    step: 1,
    sensitivityPx: 120,
  });
  assert.equal(up, 100);

  // Dragging RIGHT increases value
  const right = computeKnobDragValue({
    startX: 100,
    startY: 200,
    clientX: 160,
    clientY: 200,
    startVal: 50,
    min: 0,
    max: 100,
    step: 1,
    sensitivityPx: 120,
  });
  assert.ok(right > 75 && right <= 90, `Expected clockwise increase on right drag, got ${right}`);

  // Shift-drag provides finer resolution than normal drag
  const coarse = computeKnobDragValue({
    startX: 100,
    startY: 200,
    clientX: 100,
    clientY: 170,
    startVal: 50,
    min: 0,
    max: 100,
    step: 1,
    sensitivityPx: 120,
    fine: false,
  });
  const fine = computeKnobDragValue({
    startX: 100,
    startY: 200,
    clientX: 100,
    clientY: 170,
    startVal: 50,
    min: 0,
    max: 100,
    step: 1,
    sensitivityPx: 120,
    fine: true,
  });
  assert.ok(fine > 50 && fine < coarse);

  // Inside 90deg CW rotated stage, physical +X corresponds to visual UP (increase)
  const rotatedUp = computeKnobDragValue({
    startX: 100,
    startY: 200,
    clientX: 160,
    clientY: 200,
    startVal: 50,
    min: 0,
    max: 100,
    step: 1,
    sensitivityPx: 120,
    rotated90Deg: true,
  });
  assert.equal(rotatedUp, 100);
});

test('stepKnobByKeyboard handles arrows, shift-arrows, page keys, Home, and End', () => {
  assert.equal(stepKnobByKeyboard({ key: 'ArrowUp', value: 50, min: 0, max: 100, step: 1 }), 51);
  assert.equal(stepKnobByKeyboard({ key: 'ArrowRight', shiftKey: true, value: 50, min: 0, max: 100, step: 1 }), 55);
  assert.equal(stepKnobByKeyboard({ key: 'ArrowDown', value: 50, min: 0, max: 100, step: 5 }), 45);
  assert.equal(stepKnobByKeyboard({ key: 'PageUp', value: 50, min: 0, max: 100, step: 1 }), 60);
  assert.equal(stepKnobByKeyboard({ key: 'PageDown', value: 50, min: 0, max: 100, step: 1 }), 40);
  assert.equal(stepKnobByKeyboard({ key: 'Home', value: 50, min: 65, max: 250, step: 1 }), 65);
  assert.equal(stepKnobByKeyboard({ key: 'End', value: 50, min: 65, max: 250, step: 1 }), 250);
  assert.equal(stepKnobByKeyboard({ key: 'Enter', value: 50, min: 0, max: 100, step: 1 }), null);
});
