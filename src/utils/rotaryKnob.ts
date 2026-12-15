export function clampKnobValue(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

export function snapKnobValue(raw: number, min: number, max: number, step = 1): number {
  const safeStep = Number.isFinite(step) && step > 0 ? step : 1;
  const clampedRaw = clampKnobValue(raw, min, max);
  const stepsFromMin = Math.round((clampedRaw - min) / safeStep);
  const snapped = min + stepsFromMin * safeStep;
  // Determine decimal precision from step so fractional steps like 0.5 never drift
  const stepText = safeStep.toString();
  const decimals = stepText.includes('.') ? Math.min(6, stepText.split('.')[1].length) : 0;
  return clampKnobValue(Number(snapped.toFixed(decimals)), min, max);
}

export function normalizeKnobValue(value: number, min: number, max: number): number {
  const clamped = clampKnobValue(value, min, max);
  const span = max - min;
  if (!Number.isFinite(span) || span <= 0) return 0;
  return (clamped - min) / span;
}

export function knobValueToAngleDeg(value: number, min: number, max: number): number {
  const norm = normalizeKnobValue(value, min, max);
  return -135 + norm * 270;
}

/**
 * Computes next rotary knob value from pointer movement.
 * Supports natural up/right clockwise and down/left counter-clockwise drag,
 * plus automatic coordinate mapping when rendered inside a 90deg rotated landscape stage.
 */
export function computeKnobDragValue(params: {
  startX: number;
  startY: number;
  clientX: number;
  clientY: number;
  startVal: number;
  min: number;
  max: number;
  step?: number;
  sensitivityPx?: number;
  fine?: boolean;
  rotated90Deg?: boolean;
}): number {
  const {
    startX,
    startY,
    clientX,
    clientY,
    startVal,
    min,
    max,
    step = 1,
    sensitivityPx = 120,
    fine = false,
    rotated90Deg = false,
  } = params;

  const dx = clientX - startX;
  const dy = clientY - startY;

  // In normal orientation: visual up = -dy, visual right = +dx
  // In 90deg CW rotated stage: visual up = +dx, visual right = +dy
  const visualUp = rotated90Deg ? dx : -dy;
  const visualRight = rotated90Deg ? dy : dx;
  const combinedDeltaPx = visualUp + visualRight * 0.65;

  const range = max - min;
  const effectiveSensitivity = fine ? sensitivityPx * 2.5 : sensitivityPx;
  const raw = startVal + (combinedDeltaPx / Math.max(20, effectiveSensitivity)) * range;
  return snapKnobValue(raw, min, max, step);
}

export function stepKnobByKeyboard(params: {
  key: string;
  shiftKey?: boolean;
  value: number;
  min: number;
  max: number;
  step?: number;
}): number | null {
  const { key, shiftKey = false, value, min, max, step = 1 } = params;
  const clamped = clampKnobValue(value, min, max);
  const mult = shiftKey ? 5 : 1;

  if (key === 'ArrowUp' || key === 'ArrowRight') {
    return snapKnobValue(clamped + step * mult, min, max, step);
  }
  if (key === 'ArrowDown' || key === 'ArrowLeft') {
    return snapKnobValue(clamped - step * mult, min, max, step);
  }
  if (key === 'PageUp') {
    return snapKnobValue(clamped + step * 10, min, max, step);
  }
  if (key === 'PageDown') {
    return snapKnobValue(clamped - step * 10, min, max, step);
  }
  if (key === 'Home') {
    return min;
  }
  if (key === 'End') {
    return max;
  }
  return null;
}
