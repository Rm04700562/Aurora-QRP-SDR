import type {
  AntennaId,
  BandId,
  PropagationConditions,
  QthLocation,
  RadioMode,
  RemoteStation,
  SignalEvaluation,
} from '../types/radio';
import {
  angularDiffDeg,
  calculateBearingDeg,
  computeAntennaGainDb,
  computeSwr,
  computeSwrRxLossDb,
  getAntennaSpec,
  getEffectiveAntennaBandPerformance,
} from './physics';
import { computeArrlNewsRxGain, evaluateArrlNewsSignal } from './beacons';

export interface RoamingAiLinkEvaluation {
  rxEval: SignalEvaluation;
  txEval: SignalEvaluation;
  bearingToAiDeg: number;
  userHeadingDeg: number;
  offAxisDeg: number;
  beamLossDb: number;
  isDirectionalAntenna: boolean;
  isRotatableAntenna: boolean;
  isBeamAligned: boolean;
  isOffBeamNull: boolean;
  canUserHearAi: boolean;
  canAiHearUser: boolean;
  twoWayOpen: boolean;
  rxAudioGain: number;
  minCopySnrDb: number;
  noCopyReason: string | null;
}

export function getRoamingCopyFloorDb(mode: RadioMode): number {
  if (mode === 'FT8') return -16;
  if (mode === 'CW' || mode === 'RTTY') return -10;
  return -6;
}

function normalizeDeg(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  const mod = deg % 360;
  return mod < 0 ? mod + 360 : mod;
}

/**
 * Evaluates the two-way HF link (RX: Roaming AI -> User, TX: User -> Roaming AI)
 * strictly governed by the user's active antenna pattern, current rotor heading,
 * feedline SWR/ATU match, TX power, and live DR2W/VOACAP ionospheric propagation.
 */
export function evaluateRoamingAiLink(params: {
  station: RemoteStation;
  userQth: QthLocation;
  rxBand: BandId;
  rxFrequencyHz: number;
  rxMode: RadioMode;
  rxFilterWidthKhz?: number;
  userAntennaId: AntennaId;
  userRotorHeadingDeg: number;
  userRfGainPct?: number;
  userPowerW?: number;
  userSwr?: number;
  atuMatchFactor?: number;
  conditions: PropagationConditions;
  sMeterDbPerStep?: number;
}): RoamingAiLinkEvaluation {
  const {
    station,
    userQth,
    rxBand,
    rxFrequencyHz,
    rxMode,
    rxFilterWidthKhz = 2.4,
    userAntennaId,
    userRotorHeadingDeg,
    userRfGainPct = 60,
    userPowerW = 100,
    atuMatchFactor = 0,
    conditions,
    sMeterDbPerStep,
  } = params;

  const ant = getAntennaSpec(userAntennaId);
  const perf = getEffectiveAntennaBandPerformance(userAntennaId, station.band);
  const effectiveSwr =
    typeof params.userSwr === 'number' && Number.isFinite(params.userSwr)
      ? Math.max(1.0, params.userSwr)
      : computeSwr(userAntennaId, station.band, atuMatchFactor, station.frequencyHz);
  const isResonant = ant.resonantBands.includes(station.band);

  const bearingToAiDeg = calculateBearingDeg(userQth, station.qth);
  const bearingToUserDeg = calculateBearingDeg(station.qth, userQth);
  const userHeadingDeg = ant.isRotatable ? normalizeDeg(userRotorHeadingDeg) : 90;

  let offAxisDeg = 0;
  let beamLossDb = 0;
  if (ant.isDirectional) {
    const rawOff = angularDiffDeg(bearingToAiDeg, userHeadingDeg);
    offAxisDeg = ant.isBidirectional && rawOff > 90 ? 180 - rawOff : rawOff;
    const peakGainDb = ant.isRotatable
      ? computeAntennaGainDb(userAntennaId, bearingToAiDeg, bearingToAiDeg, station.band)
      : computeAntennaGainDb(userAntennaId, 90, 90, station.band);
    const actualGainDb = computeAntennaGainDb(userAntennaId, bearingToAiDeg, userHeadingDeg, station.band);
    beamLossDb = Math.max(0, Number((peakGainDb - actualGainDb).toFixed(1)));
  }

  // Ensure the AI station points its own directional beam toward the opening / user during evaluation
  const aiStationAimed: RemoteStation = {
    ...station,
    rotorHeadingDeg: bearingToUserDeg,
  };

  // RX path: Roaming AI -> User receiver (calibrated multi-hop skywave + DR2W/VOACAP + user beam aim + SWR)
  const rxEval = evaluateArrlNewsSignal({
    station: aiStationAimed,
    rxQth: userQth,
    rxBand,
    rxFrequencyHz,
    rxMode,
    rxFilterWidthKhz,
    rxAntennaId: userAntennaId,
    rxRotorHeadingDeg: userHeadingDeg,
    rxRfGainPct: userRfGainPct,
    rxSwr: effectiveSwr,
    atuMatchFactor,
    conditions,
    sMeterDbPerStep,
  });

  // TX path: User transmitter -> Roaming AI receiver (user TX power + user beam aim + SWR mismatch loss + skywave)
  const swrTxLossDb = computeSwrRxLossDb(effectiveSwr);
  const effectiveUserPowerW = Math.max(0.5, userPowerW * Math.pow(10, -swrTxLossDb / 10));
  const userTxStation: RemoteStation = {
    id: 'user-tx-probe',
    callsign: 'USER',
    band: station.band,
    frequencyHz: station.frequencyHz,
    mode: rxMode,
    powerW: effectiveUserPowerW,
    antennaId: userAntennaId,
    rotorHeadingDeg: userHeadingDeg,
    qth: userQth,
    isTransmitting: true,
    lastActiveAt: Date.now(),
    serverId: 'global',
    groupId: 'open-hf',
  };

  const txEval = evaluateArrlNewsSignal({
    station: userTxStation,
    rxQth: station.qth,
    rxBand: station.band,
    rxFrequencyHz: station.frequencyHz,
    rxMode,
    rxFilterWidthKhz: 2.4,
    rxAntennaId: station.antennaId,
    rxRotorHeadingDeg: bearingToUserDeg,
    rxRfGainPct: 60,
    rxSwr: 1.15,
    conditions,
  });

  const minCopySnrDb = getRoamingCopyFloorDb(rxMode);
  const isDirectionalAntenna = ant.isDirectional;
  const isRotatableAntenna = ant.isDirectional && ant.isRotatable;
  const isOffBeamNull = isDirectionalAntenna && beamLossDb >= 10;
  const isBeamAligned = !isDirectionalAntenna || (offAxisDeg <= perf.beamwidthDeg * 0.85 && beamLossDb < 10);

  // When a directional beam is turned well off-axis (side/rear null >= 10 dB loss),
  // skywave DX signals (> 250 km) are rejected by the antenna's directional pattern;
  // only ultra-local groundwave (<= 250 km) with strong signal can bleed through the back.
  const isSkywaveDx = rxEval.distanceKm > 250;
  const rxNullRejected = isOffBeamNull && (isSkywaveDx || rxEval.snrDb < minCopySnrDb + 32);
  const txNullRejected = isOffBeamNull && (isSkywaveDx || txEval.snrDb < minCopySnrDb + 32);

  const propOpenRx = rxEval.propagationOpen && rxEval.propagationRating !== 'Aurora';
  const propOpenTx = txEval.propagationOpen && txEval.propagationRating !== 'Aurora';

  const canUserHearAi = propOpenRx && rxEval.snrDb >= minCopySnrDb && !rxNullRejected;
  const canAiHearUser = propOpenRx && propOpenTx && txEval.snrDb >= minCopySnrDb && !txNullRejected;
  const twoWayOpen = canUserHearAi && canAiHearUser;

  let rxAudioGain = 0;
  if (canUserHearAi) {
    // Evaluate raw calibrated gain on the operator's band even if user hasn't clicked exact Hz yet
    const passbandEval: SignalEvaluation = {
      ...rxEval,
      inPassband: true,
    };
    const baseGain = computeArrlNewsRxGain({
      evalResult: passbandEval,
      swr: effectiveSwr,
      isResonant,
    });
    const beamTaper = isDirectionalAntenna
      ? Math.max(0.18, Math.pow(10, -beamLossDb / 22))
      : 1.0;
    rxAudioGain = Number(Math.max(0.06, Math.min(1.15, baseGain * beamTaper)).toFixed(4));
  }

  let noCopyReason: string | null = null;
  if (!twoWayOpen) {
    const bearingRounded = Math.round(bearingToAiDeg);
    const headingRounded = Math.round(userHeadingDeg);
    const offRounded = Math.round(offAxisDeg);

    if (rxEval.propagationRating === 'Aurora' || txEval.propagationRating === 'Aurora') {
      noCopyReason = `Aurora blackout on ${station.band} toward ${station.callsign} (${bearingRounded}°). Try a lower-latitude path or another band.`;
    } else if (isOffBeamNull && (rxNullRejected || txNullRejected || !propOpenRx)) {
      if (isRotatableAntenna) {
        noCopyReason = `Antenna beam aimed at ${headingRounded}° (${offRounded}° off ${station.callsign} at ${bearingRounded}°, -${beamLossDb.toFixed(0)} dB null). Rotate your beam toward ${bearingRounded}°.`;
      } else {
        noCopyReason = `${station.callsign} (${bearingRounded}°) sits in your fixed dipole end-null (-${beamLossDb.toFixed(0)} dB). Switch to a rotatable beam or vertical antenna.`;
      }
    } else if (!propOpenRx || !propOpenTx) {
      const mufBit = Number.isFinite(rxEval.mufMhz) ? ` · MUF ${rxEval.mufMhz.toFixed(1)} MHz` : '';
      noCopyReason = `No ionospheric propagation on ${station.band} to ${station.callsign} (${rxEval.propagationReason || 'band closed'}${mufBit}).`;
    } else if (!canUserHearAi) {
      noCopyReason = `${station.callsign} is below the ${rxMode} copy floor (${rxEval.snrDb.toFixed(0)} dB SNR on ${station.band}). Check antenna resonance, SWR, or aim toward ${bearingRounded}°.`;
    } else {
      noCopyReason = `${station.callsign} could not copy your ${Math.round(userPowerW)}W signal (${txEval.snrDb.toFixed(0)} dB SNR). Aim toward ${bearingRounded}°, tune ATU, or raise TX power.`;
    }
  }

  return {
    rxEval,
    txEval,
    bearingToAiDeg,
    userHeadingDeg,
    offAxisDeg: Number(offAxisDeg.toFixed(1)),
    beamLossDb,
    isDirectionalAntenna,
    isRotatableAntenna,
    isBeamAligned,
    isOffBeamNull,
    canUserHearAi,
    canAiHearUser,
    twoWayOpen,
    rxAudioGain,
    minCopySnrDb,
    noCopyReason,
  };
}
