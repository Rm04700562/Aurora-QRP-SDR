import {
  findBandForFrequency,
  getBandSpec,
  MAX_PA_POWER_W,
} from './physics';
import { BandId, RadioMode } from '../types/radio';

export interface VfoSwitchResolution {
  activeVfo: 'A' | 'B';
  targetFreqHz: number;
  nextBand: BandId;
  bandChanged: boolean;
  resetAtu: boolean;
  nextMode: RadioMode;
}

export interface VfoSwapResolution {
  nextVfoAFreqHz: number;
  nextVfoBFreqHz: number;
  nextBand: BandId;
  bandChanged: boolean;
  resetAtu: boolean;
  nextMode: RadioMode;
}

function resolveSidebandForBand(currentMode: RadioMode, nextBand: BandId, bandChanged: boolean): RadioMode {
  if (!bandChanged) return currentMode;
  if (currentMode !== 'USB' && currentMode !== 'LSB') return currentMode;
  return getBandSpec(nextBand).centerMhz < 10 ? 'LSB' : 'USB';
}

export function resolveVfoSwitchState(params: {
  targetVfo: 'A' | 'B';
  vfoAFreqHz: number;
  vfoBFreqHz: number;
  activeBand: BandId;
  mode: RadioMode;
}): VfoSwitchResolution {
  const { targetVfo, vfoAFreqHz, vfoBFreqHz, activeBand, mode } = params;
  const targetFreqHz = targetVfo === 'A' ? vfoAFreqHz : vfoBFreqHz;
  const nextBand = findBandForFrequency(targetFreqHz).id;
  const bandChanged = nextBand !== activeBand;
  return {
    activeVfo: targetVfo,
    targetFreqHz,
    nextBand,
    bandChanged,
    resetAtu: bandChanged,
    nextMode: resolveSidebandForBand(mode, nextBand, bandChanged),
  };
}

export function resolveVfoSwapState(params: {
  activeVfo: 'A' | 'B';
  vfoAFreqHz: number;
  vfoBFreqHz: number;
  activeBand: BandId;
  mode: RadioMode;
}): VfoSwapResolution {
  const { activeVfo, vfoAFreqHz, vfoBFreqHz, activeBand, mode } = params;
  const nextVfoAFreqHz = vfoBFreqHz;
  const nextVfoBFreqHz = vfoAFreqHz;
  const nextActiveFreqHz = activeVfo === 'A' ? nextVfoAFreqHz : nextVfoBFreqHz;
  const nextBand = findBandForFrequency(nextActiveFreqHz).id;
  const bandChanged = nextBand !== activeBand;
  return {
    nextVfoAFreqHz,
    nextVfoBFreqHz,
    nextBand,
    bandChanged,
    resetAtu: bandChanged,
    nextMode: resolveSidebandForBand(mode, nextBand, bandChanged),
  };
}

export function sanitizeStationPowerW(rawPowerW: unknown, fallbackPowerW: number): number {
  if (typeof rawPowerW !== 'number' || !Number.isFinite(rawPowerW)) {
    return fallbackPowerW;
  }
  return Math.max(0, Math.min(MAX_PA_POWER_W, rawPowerW));
}
