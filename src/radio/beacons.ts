import {
  AntennaId,
  BandId,
  PropagationConditions,
  QthLocation,
  RadioMode,
  RemoteStation,
  SignalEvaluation,
} from '../types/radio';
import {
  computeSwr,
  dbmToNormalizedMeter,
  dbmToSMeterText,
  dr2wSnrToHexColor,
  dr2wSnrToModeHint,
  dr2wSnrToSUnit,
  evaluateRemoteSignal,
} from './physics';

/**
 * ARRL NEWS voice bulletin reference beacons (W1AW / ARRL HQ, Newington CT, FN31)
 * on 20m (14.290 MHz USB) and 80m (3.990 MHz LSB).
 * Never injected onto the waterfall or into the QSO logbook — the waterfall displays
 * strictly real incoming stations only.
 */
export const ARRL_NEWS_BEACON: RemoteStation = {
  id: 'beacon-arrl-news',
  callsign: 'ARRL NEWS',
  serverId: 'global',
  groupId: 'all',
  band: '20m',
  frequencyHz: 14_290_000,
  mode: 'USB',
  powerW: 100.0,
  antennaId: 'yagi5',
  rotorHeadingDeg: 110,
  qth: { lat: 41.7147, lon: -72.7272, grid: 'FN31' },
  isTransmitting: true,
  cwText: 'QST DE W1AW ARRL NEWS BULLETIN 20M 14.290 MHZ FN31 K',
  isBeacon: true,
  lastActiveAt: 0,
};

export const ARRL_NEWS_BEACON_80M: RemoteStation = {
  id: 'beacon-arrl-news-80m',
  callsign: 'ARRL NEWS',
  serverId: 'global',
  groupId: 'all',
  band: '80m',
  frequencyHz: 3_990_000,
  mode: 'LSB',
  powerW: 100.0,
  antennaId: 'dipole',
  rotorHeadingDeg: 110,
  qth: { lat: 41.7147, lon: -72.7272, grid: 'FN31' },
  isTransmitting: true,
  cwText: 'QST DE W1AW ARRL NEWS BULLETIN 80M 3.990 MHZ FN31 K',
  isBeacon: true,
  lastActiveAt: 0,
};

export const ARRL_NEWS_BEACONS: RemoteStation[] = [ARRL_NEWS_BEACON, ARRL_NEWS_BEACON_80M];

export const PROPAGATION_BEACONS: RemoteStation[] = [ARRL_NEWS_BEACON, ARRL_NEWS_BEACON_80M];

/**
 * 40m Amateur Radio Ragchew QSO (Male K2MRK & Female G4ELN conversing on 7.185 MHz LSB).
 * Permanently active on 7.185 MHz; reception & S-meter strength are strictly governed by
 * live DR2W / VOACAP propagation and the operator's active antenna.
 */
export const HAM_QSO_40M_BEACON: RemoteStation = {
  id: 'beacon-ham-qso-40m',
  callsign: '40M QSO',
  serverId: 'global',
  groupId: 'all',
  band: '40m',
  frequencyHz: 7_185_000,
  mode: 'LSB',
  powerW: 100.0,
  antennaId: 'dipole',
  rotorHeadingDeg: 90,
  qth: { lat: 38.7223, lon: -9.1393, grid: 'IM58' },
  isTransmitting: true,
  cwText: 'CQ 40M QSO K2MRK G4ELN 7.185 MHZ LSB IM58 K',
  isBeacon: true,
  lastActiveAt: 0,
};

export const ALL_VOICE_BEACONS: RemoteStation[] = [
  ARRL_NEWS_BEACON,
  ARRL_NEWS_BEACON_80M,
  HAM_QSO_40M_BEACON,
];

export type ArrlNewsBand = '20m' | '80m';
export type VoiceBroadcastBand = '20m' | '40m' | '80m';

export function getArrlNewsBeaconForBand(band: BandId): RemoteStation | null {
  if (band === '20m') return ARRL_NEWS_BEACON;
  if (band === '80m') return ARRL_NEWS_BEACON_80M;
  return null;
}

export function getVoiceBeaconForBand(band: BandId): RemoteStation | null {
  if (band === '20m') return ARRL_NEWS_BEACON;
  if (band === '40m') return HAM_QSO_40M_BEACON;
  if (band === '80m') return ARRL_NEWS_BEACON_80M;
  return null;
}

export function isArrlNewsBeaconId(id: string): boolean {
  return id === ARRL_NEWS_BEACON.id || id === ARRL_NEWS_BEACON_80M.id;
}

export function isHam40mQsoBeaconId(id: string): boolean {
  return id === HAM_QSO_40M_BEACON.id;
}

export function isVoiceBeaconId(id: string): boolean {
  return isArrlNewsBeaconId(id) || isHam40mQsoBeaconId(id);
}

/**
 * Matches the 20m (14.290 MHz) or 80m (3.990 MHz) ARRL News frequency by tuned passband.
 */
export function findTunedArrlNewsBeacon(
  band: BandId,
  frequencyHz: number,
  filterWidthKhz = 2.4
): RemoteStation | null {
  const toleranceHz = Math.min(1800, Math.max(450, (filterWidthKhz * 1000) / 2 + 400));
  for (const beacon of ARRL_NEWS_BEACONS) {
    if (beacon.band === band && Math.abs(frequencyHz - beacon.frequencyHz) <= toleranceHz) {
      return beacon;
    }
  }
  return null;
}

/**
 * Matches the 40m (7.185 MHz LSB) male/female ham radio conversation frequency by tuned passband.
 */
export function findTunedHam40mQsoBeacon(
  band: BandId,
  frequencyHz: number,
  filterWidthKhz = 2.4
): RemoteStation | null {
  const toleranceHz = Math.min(1800, Math.max(450, (filterWidthKhz * 1000) / 2 + 400));
  if (
    HAM_QSO_40M_BEACON.band === band &&
    Math.abs(frequencyHz - HAM_QSO_40M_BEACON.frequencyHz) <= toleranceHz
  ) {
    return HAM_QSO_40M_BEACON;
  }
  return null;
}

/**
 * Matches any active AI voice channel (20m ARRL, 40m Ham QSO, or 80m ARRL) by tuned passband.
 */
export function findTunedVoiceBeacon(
  band: BandId,
  frequencyHz: number,
  filterWidthKhz = 2.4
): RemoteStation | null {
  const toleranceHz = Math.min(1800, Math.max(450, (filterWidthKhz * 1000) / 2 + 400));
  for (const beacon of ALL_VOICE_BEACONS) {
    if (beacon.band === band && Math.abs(frequencyHz - beacon.frequencyHz) <= toleranceHz) {
      return beacon;
    }
  }
  return null;
}

export const ARRL_VOICE_MIN_SNR_DB = -8;

/**
 * Evaluates live AI voice frequency strength (20m 14.290 MHz ARRL News, 40m 7.185 MHz Ham QSO,
 * and 80m 3.990 MHz ARRL News) according to BOTH the DR2W DX Propagation model (VOACAPL /
 * ITU-R P.533 MUF/LUF/reliability/aurora flutter/skywave path loss) AND the operator's active
 * antenna on that target band (directional beam pattern & rotor aim, band resonance, takeoff
 * profile, RX noise floor rejection, and feedline/ATU VSWR mismatch loss).
 */
export function evaluateArrlNewsSignal(params: {
  station: RemoteStation;
  rxQth: QthLocation;
  rxBand: BandId;
  rxFrequencyHz: number;
  rxMode: RadioMode;
  rxFilterWidthKhz: number;
  rxAntennaId: AntennaId;
  rxRotorHeadingDeg: number;
  rxRfGainPct: number;
  rxSwr?: number;
  atuMatchFactor?: number;
  conditions: PropagationConditions;
  sMeterDbPerStep?: number;
}): SignalEvaluation {
  const effectiveSwr =
    typeof params.rxSwr === 'number' && Number.isFinite(params.rxSwr)
      ? params.rxSwr
      : computeSwr(
          params.rxAntennaId,
          params.station.band,
          params.atuMatchFactor ?? 0,
          params.station.frequencyHz
        );

  const base = evaluateRemoteSignal({
    ...params,
    rxSwr: effectiveSwr,
  });

  // Calibrate multi-hop HF skywave field strength & propagation reliability fading so S-meter
  // readings span S1..S9+20 realistically across antennas, rotor headings, and propagation states.
  const skywaveRamp =
    base.distanceKm <= 160 ? 0 : Math.min(1, (base.distanceKm - 160) / 1400);
  const skywaveCalibrationDb = skywaveRamp * 44;
  const relNorm = Math.max(0, Math.min(1, base.reliabilityPct / 100));
  const reliabilityFadeDb = (1 - relNorm) * 24;
  const auroraFadeDb = base.auroraFlutter * 10;
  const totalPropCalibrationDb = base.propagationOpen
    ? skywaveCalibrationDb + reliabilityFadeDb + auroraFadeDb
    : skywaveCalibrationDb + 24;

  const rxPowerDbm = Number((base.rxPowerDbm - totalPropCalibrationDb).toFixed(1));
  const snrDb = Number((rxPowerDbm - base.noiseFloorDbm).toFixed(1));
  const effectiveDbm =
    params.station.band === params.rxBand && base.propagationOpen
      ? Math.max(base.noiseFloorDbm, rxPowerDbm)
      : base.noiseFloorDbm;

  // Keep DR2W SNR directly aligned with both the antenna-coupled VOACAPL path and voice floor
  const isAurora = base.propagationRating === 'Aurora';
  const baseDr2wSnrDb = base.dr2wSnrDb ?? 0;
  const dr2wSnrDb = isAurora
    ? Math.min(6, baseDr2wSnrDb)
    : !base.propagationOpen
    ? Math.min(8, baseDr2wSnrDb)
    : snrDb < ARRL_VOICE_MIN_SNR_DB
    ? Math.min(9, baseDr2wSnrDb)
    : baseDr2wSnrDb;

  return {
    ...base,
    pathLossDb: Number((base.pathLossDb + totalPropCalibrationDb).toFixed(1)),
    rxPowerDbm,
    snrDb,
    sMeterText: dbmToSMeterText(effectiveDbm, params.sMeterDbPerStep),
    sMeterNormalized: dbmToNormalizedMeter(effectiveDbm, params.sMeterDbPerStep),
    dr2wSnrDb,
    dr2wColor: dr2wSnrToHexColor(dr2wSnrDb, isAurora),
    dr2wSUnit: dr2wSnrToSUnit(dr2wSnrDb, isAurora),
    dr2wModeHint: dr2wSnrToModeHint(dr2wSnrDb, isAurora),
  };
}

/**
 * Determines whether an AI voice channel (20m/80m ARRL News or 40m Ham QSO) can be copied
 * under live DR2W / VOACAP propagation and the active antenna.
 * Requires the receiver to be tuned inside passband, the ionospheric path to be open (non-Aurora),
 * and received SNR to exceed the SSB voice readability floor (-8 dB).
 */
export function canHearArrlNewsByPropagation(evalResult: SignalEvaluation): boolean {
  return (
    evalResult.inPassband &&
    evalResult.propagationOpen &&
    evalResult.propagationRating !== 'Aurora' &&
    evalResult.snrDb >= ARRL_VOICE_MIN_SNR_DB
  );
}

/**
 * Computes propagation- and antenna-scaled SSB voice strength for W1AW ARRL News
 * (returns 0 when propagation is closed or received SNR is below the voice readability floor).
 */
export function computeArrlNewsRxGain(params: {
  evalResult: SignalEvaluation;
  swr: number;
  isResonant: boolean;
}): number {
  const { evalResult, swr, isResonant } = params;
  if (!canHearArrlNewsByPropagation(evalResult)) {
    return 0;
  }

  // Wide dynamic range across S1 (-121 dBm, -8 dB SNR) to S9+25 (-48 dBm, +68 dB SNR)
  const snrNorm = Math.max(0, Math.min(1, (evalResult.snrDb - ARRL_VOICE_MIN_SNR_DB) / 76));
  const sStrengthNorm = Math.max(0, Math.min(1, (evalResult.rxPowerDbm + 121) / 73));
  const strengthCurve = Math.pow(0.55 * snrNorm + 0.45 * sStrengthNorm, 1.45);

  const relNorm = Math.max(0.08, Math.min(1.0, evalResult.reliabilityPct / 100));
  const relFactor = 0.22 + 0.78 * Math.pow(relNorm, 0.9);
  const auroraFactor = Math.max(0.45, 1 - Math.max(0, evalResult.auroraFlutter) * 0.45);

  const safeSwr = Number.isFinite(swr) ? Math.max(1.0, swr) : 1.0;
  const swrFactor = 1 / (1 + Math.max(0, safeSwr - 1.35) * 0.28);
  const resFactor = isResonant ? 1.0 : 0.48;
  // Antenna directional gain, takeoff angle & mismatch directly shape audible strength
  const antGainFactor = Math.max(
    0.28,
    Math.min(1.55, Math.pow(10, evalResult.rxAntennaGainDb / 46))
  );

  const rawGain =
    1.12 *
    (0.035 + 0.965 * strengthCurve) *
    relFactor *
    auroraFactor *
    swrFactor *
    resFactor *
    antGainFactor;
  return Number(Math.max(0.018, Math.min(1.45, rawGain)).toFixed(4));
}

