import React, { useEffect, useId, useRef, useState } from 'react';
import { computeWheelStepDirection } from '../utils/browserCompat';
import {
  clampKnobValue,
  computeKnobDragValue,
  knobValueToAngleDeg,
  normalizeKnobValue,
  snapKnobValue,
  stepKnobByKeyboard,
} from '../utils/rotaryKnob';

export type RotaryKnobAccent = 'sky' | 'amber' | 'emerald';

interface RotaryKnobProps {
  id?: string;
  label: string;
  ariaLabel?: string;
  testId?: string;
  readoutTestId?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultValue?: number;
  displayValue: string;
  onChange: (next: number) => void;
  size?: 'xs' | 'sm' | 'md';
  accent?: RotaryKnobAccent;
  bipolar?: boolean;
  showMinMax?: boolean;
  hideReadout?: boolean;
  disabled?: boolean;
}

const ACCENT_STYLES: Record<
  RotaryKnobAccent,
  { arc: string; pointer: string; text: string; ring: string }
> = {
  sky: {
    arc: '#22b8ff',
    pointer: '#38bdf8',
    text: 'text-sky-400',
    ring: 'focus-visible:ring-sky-400',
  },
  amber: {
    arc: '#f59e0b',
    pointer: '#fbbf24',
    text: 'text-amber-300',
    ring: 'focus-visible:ring-amber-400',
  },
  emerald: {
    arc: '#10b981',
    pointer: '#34d399',
    text: 'text-emerald-300',
    ring: 'focus-visible:ring-emerald-400',
  },
};

const SCALE_TICKS = [-135, -101.25, -67.5, -33.75, 0, 33.75, 67.5, 101.25, 135];

export const RotaryKnob: React.FC<RotaryKnobProps> = ({
  id,
  label,
  ariaLabel,
  testId,
  readoutTestId,
  value,
  min,
  max,
  step = 1,
  defaultValue,
  displayValue,
  onChange,
  size = 'md',
  accent = 'sky',
  bipolar = false,
  showMinMax = true,
  hideReadout = false,
  disabled = false,
}) => {
  const reactId = useId();
  const knobElRef = useRef<HTMLDivElement | null>(null);
  const dragStartRef = useRef<{
    x: number;
    y: number;
    startVal: number;
    rotated90Deg: boolean;
  } | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const clamped = clampKnobValue(value, min, max);
  const norm = normalizeKnobValue(clamped, min, max);
  const angleDeg = knobValueToAngleDeg(clamped, min, max);

  // Keep latest props in a ref for non-passive native wheel listener
  const latestRef = useRef({ clamped, min, max, step, disabled, onChange });
  latestRef.current = { clamped, min, max, step, disabled, onChange };

  useEffect(() => {
    const el = knobElRef.current;
    if (!el) return;
    const onWheelNative = (e: WheelEvent) => {
      const cur = latestRef.current;
      if (cur.disabled) return;
      e.preventDefault();
      const dir = computeWheelStepDirection(e.deltaY, e.deltaMode);
      if (dir === 0) return;
      const delta = dir * cur.step * (e.shiftKey ? 5 : 1);
      cur.onChange(snapKnobValue(cur.clamped + delta, cur.min, cur.max, cur.step));
    };
    el.addEventListener('wheel', onWheelNative, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheelNative);
    };
  }, []);

  const r = size === 'xs' ? 17 : size === 'sm' ? 19.5 : 23.5;
  const cx = 32;
  const cy = 32;

  const polar = (deg: number, radPx: number) => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return { x: cx + radPx * Math.cos(rad), y: cy + radPx * Math.sin(rad) };
  };

  const arcPath = (fromDeg: number, toDeg: number, radPx: number) => {
    const lo = Math.min(fromDeg, toDeg);
    const hi = Math.max(fromDeg, toDeg);
    const start = polar(lo, radPx);
    const end = polar(hi, radPx);
    const large = hi - lo > 180 ? 1 : 0;
    return `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} A ${radPx} ${radPx} 0 ${large} 1 ${end.x.toFixed(1)} ${end.y.toFixed(1)}`;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.preventDefault();
    e.currentTarget.focus();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events without active pointerId
    }
    const rotated90Deg = Boolean(e.currentTarget.closest('[data-landscape-rotated="true"]'));
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      startVal: clamped,
      rotated90Deg,
    };
    setIsDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || !dragStartRef.current) return;
    const next = computeKnobDragValue({
      startX: dragStartRef.current.x,
      startY: dragStartRef.current.y,
      clientX: e.clientX,
      clientY: e.clientY,
      startVal: dragStartRef.current.startVal,
      min,
      max,
      step,
      sensitivityPx: size === 'xs' ? 105 : 125,
      fine: e.shiftKey,
      rotated90Deg: dragStartRef.current.rotated90Deg,
    });
    if (next !== clamped) {
      onChange(next);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    dragStartRef.current = null;
    setIsDragging(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore synthetic events
    }
  };

  const handleDoubleClick = () => {
    if (disabled || defaultValue === undefined) return;
    onChange(snapKnobValue(defaultValue, min, max, step));
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    const next = stepKnobByKeyboard({
      key: e.key,
      shiftKey: e.shiftKey,
      value: clamped,
      min,
      max,
      step,
    });
    if (next !== null) {
      e.preventDefault();
      onChange(next);
    }
  };

  const theme = ACCENT_STYLES[accent];
  const indicatorOuter = polar(angleDeg, r - 3.2);
  const indicatorInner = polar(angleDeg, r - 9.2);
  const effectiveLabel = ariaLabel || label || 'Rotary Control';
  const svgSizeClass =
    size === 'xs' ? 'w-10 h-10' : size === 'sm' ? 'w-12 h-12' : 'w-14 h-14';
  const gradId = `knob-cap-${reactId.replace(/[^a-z0-9]/gi, '')}`;
  const bezelId = `knob-bezel-${reactId.replace(/[^a-z0-9]/gi, '')}`;

  const zeroAngleDeg = bipolar ? knobValueToAngleDeg(0, min, max) : -135;
  const hasActiveArc = !disabled && (bipolar ? Math.abs(angleDeg - zeroAngleDeg) > 1.5 : norm > 0.01);

  return (
    <div className="flex flex-col items-center select-none">
      {label && (
        <span className="text-[9.5px] font-display font-semibold tracking-wider uppercase text-slate-200 leading-none mb-0.5 whitespace-nowrap">
          {label}
        </span>
      )}

      <div
        ref={knobElRef}
        id={id}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        data-testid={testId}
        aria-label={effectiveLabel}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={clamped}
        aria-valuetext={displayValue}
        aria-disabled={disabled}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onLostPointerCapture={handlePointerUp}
        onDoubleClick={handleDoubleClick}
        onKeyDown={handleKeyDown}
        className={`touch-hold-control relative focus:outline-none focus-visible:ring-2 ${theme.ring} rounded-full transition-transform duration-100 ${
          disabled
            ? 'opacity-45 cursor-not-allowed'
            : isDragging
              ? 'cursor-grabbing scale-[1.03]'
              : 'cursor-grab hover:brightness-110'
        }`}
        title={
          disabled
            ? 'Power on radio to adjust'
            : defaultValue !== undefined
              ? 'Drag up/right to turn clockwise, scroll wheel, arrow keys, or double-click to reset'
              : 'Drag up/right to turn clockwise, scroll wheel, or use arrow keys'
        }
      >
        <svg viewBox="0 0 64 64" className={svgSizeClass} aria-hidden="true">
          <defs>
            <radialGradient id={gradId} cx="35%" cy="28%">
              <stop offset="0%" stopColor="#3c4f67" />
              <stop offset="58%" stopColor="#172333" />
              <stop offset="100%" stopColor="#0a1019" />
            </radialGradient>
            <linearGradient id={bezelId} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#465d79" />
              <stop offset="50%" stopColor="#1d2c3f" />
              <stop offset="100%" stopColor="#0d1521" />
            </linearGradient>
          </defs>

          {/* Calibrated radial scale ticks */}
          {SCALE_TICKS.map((tickDeg) => {
            const isCenterTick = bipolar && tickDeg === 0;
            const p1 = polar(tickDeg, r + (isCenterTick ? 6.2 : 6.6));
            const p2 = polar(tickDeg, r + (isCenterTick ? 9.6 : 8.8));
            return (
              <line
                key={tickDeg}
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke={isCenterTick ? '#94a3b8' : '#334861'}
                strokeWidth={isCenterTick ? '1.6' : '1.1'}
                strokeLinecap="round"
              />
            );
          })}

          {/* Track arc */}
          <path
            d={arcPath(-135, 135, r + 4.2)}
            fill="none"
            stroke="#182536"
            strokeWidth="2.8"
            strokeLinecap="round"
          />

          {/* Active illuminated value arc */}
          {hasActiveArc && (
            <path
              d={arcPath(zeroAngleDeg, angleDeg, r + 4.2)}
              fill="none"
              stroke={theme.arc}
              strokeWidth="2.8"
              strokeLinecap="round"
            />
          )}

          {/* Outer knurled metallic rim */}
          <circle
            cx={cx}
            cy={cy}
            r={r + 0.5}
            fill={`url(#${bezelId})`}
            stroke={isDragging && !disabled ? theme.pointer : '#2b3e55'}
            strokeWidth={isDragging && !disabled ? '1.4' : '1'}
          />

          {/* Recessed machined aluminum cap */}
          <circle
            cx={cx}
            cy={cy}
            r={r - 2.2}
            fill={`url(#${gradId})`}
            stroke="#2a3c52"
            strokeWidth="0.9"
          />

          {/* Pointer indicator notch */}
          <line
            x1={indicatorInner.x}
            y1={indicatorInner.y}
            x2={indicatorOuter.x}
            y2={indicatorOuter.y}
            stroke={disabled ? '#64748b' : theme.pointer}
            strokeWidth="2.4"
            strokeLinecap="round"
          />
        </svg>
      </div>

      {!hideReadout && (
        <div className="flex items-center justify-center w-full px-0.5 -mt-0.5 gap-1">
          {showMinMax && size !== 'xs' && (
            <span className="text-[8.5px] font-mono-tabular text-slate-500">{min}</span>
          )}
          <span
            data-testid={readoutTestId}
            className={`text-[10.5px] font-mono-tabular font-semibold leading-none whitespace-nowrap ${
              disabled ? 'text-slate-500' : theme.text
            }`}
          >
            {displayValue}
          </span>
          {showMinMax && size !== 'xs' && (
            <span className="text-[8.5px] font-mono-tabular text-slate-500">{max}</span>
          )}
        </div>
      )}
    </div>
  );
};
