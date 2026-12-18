import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Globe2, LocateFixed, SlidersHorizontal } from 'lucide-react';
import {
  bearingFromWorldMapSvgPoint,
  buildWorldMapBeamPaths,
  getWorldMapBeamEndpoint,
  WORLD_CONTINENT_POLYGONS,
} from '../radio/azimuthalMap';
import {
  BANDS,
  computeGreyLineTerminator,
  computeSwr,
  dbmToSMeterText,
  evaluateBandCondition,
  evaluateVoacapCoverageFromQth,
  getDr2wBandStyle,
  getSubsolarPoint,
} from '../radio/physics';
import {
  ARRL_NEWS_BEACON,
  ARRL_NEWS_BEACON_80M,
  ARRL_VOICE_MIN_SNR_DB,
  HAM_QSO_40M_BEACON,
} from '../radio/beacons';
import {
  AntennaId,
  BandId,
  PropagationConditions,
  QthLocation,
  RemoteStation,
  RoamingAiState,
  SignalEvaluation,
} from '../types/radio';

interface WorldMapPanelProps {
  qth: QthLocation;
  rotorHeadingDeg: number;
  rotorTargetDeg?: number;
  band: BandId;
  antennaId?: AntennaId;
  currentSwr?: number;
  propagation: PropagationConditions;
  txPowerW?: number;
  bandConditionsByBand?: Record<BandId, ReturnType<typeof evaluateBandCondition>>;
  stations: Array<{ station: RemoteStation; evalResult: SignalEvaluation }>;
  onOpenPropagation: () => void;
  onSelectBand?: (band: BandId) => void;
  onSetRotorTarget?: (deg: number, immediate?: boolean) => void;
  isRotatable?: boolean;
  onLocateMe?: () => void;
  isLocatingGps?: boolean;
  gpsStatusMessage?: string | null;
  onOpenSettings?: () => void;
  onTuneArrlBeacon?: (band: '20m' | '40m' | '80m') => void;
  roamingAi?: RoamingAiState | null;
  onTuneRoamingAi?: () => void;
  arrlNewsStatus?: {
    state: 'idle' | 'loading' | 'playing' | 'error';
    band: '20m' | '40m' | '80m' | null;
    message?: string;
  };
}

const PROP_LON_COLS = 36; // 10° global DR2W/VOACAPL grid
const PROP_LAT_ROWS = 18; // 10° global DR2W/VOACAPL grid

const CONTINENT_PATHS = WORLD_CONTINENT_POLYGONS.map((poly) =>
  poly
    .map(([lon, lat], idx) => {
      const x = ((lon + 180) / 360) * 360;
      const y = ((90 - lat) / 180) * 180;
      return `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ') + ' Z'
);

function projectLonLat(lon: number, lat: number): { x: number; y: number } {
  const x = ((lon + 180) / 360) * 360;
  const y = ((90 - lat) / 180) * 180;
  return { x, y };
}

function resolveWorldMapSvgPoint(
  svg: SVGSVGElement,
  clientX: number,
  clientY: number
): { x: number; y: number } | null {
  const ctm = typeof svg.getScreenCTM === 'function' ? svg.getScreenCTM() : null;
  if (ctm && typeof DOMPoint !== 'undefined') {
    const det = ctm.a * ctm.d - ctm.b * ctm.c;
    if (Math.abs(det) > 1e-6) {
      const pt = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
      return { x: pt.x, y: pt.y };
    }
  }
  const rect = svg.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  const scale = Math.min(rect.width / 360, rect.height / 180);
  const renderedW = 360 * scale;
  const renderedH = 180 * scale;
  const offsetX = rect.left + (rect.width - renderedW) / 2;
  const offsetY = rect.top + (rect.height - renderedH) / 2;
  return {
    x: (clientX - offsetX) / scale,
    y: (clientY - offsetY) / scale,
  };
}

export const WorldMapPanel: React.FC<WorldMapPanelProps> = ({
  qth,
  rotorHeadingDeg,
  rotorTargetDeg,
  band,
  antennaId,
  currentSwr,
  propagation,
  txPowerW = 100,
  bandConditionsByBand: bandConditionsByBandProp,
  stations,
  onOpenPropagation,
  onSelectBand,
  onSetRotorTarget,
  isRotatable = true,
  onLocateMe,
  isLocatingGps = false,
  gpsStatusMessage = null,
  onOpenSettings,
  onTuneArrlBeacon,
  roamingAi,
  onTuneRoamingAi,
  arrlNewsStatus,
}) => {
  const [manualBearingDeg, setManualBearingDeg] = useState<number>(rotorHeadingDeg);
  const [isDragging, setIsDragging] = useState(false);
  const isDraggingRef = useRef(false);
  const lastPointerDownAtRef = useRef(0);

  // Keep fallback bearing synced with rotor heading whenever a rotatable antenna is active
  useEffect(() => {
    if (isRotatable) {
      setManualBearingDeg(rotorHeadingDeg);
    }
  }, [isRotatable, rotorHeadingDeg]);

  const activeHeadingDeg = isRotatable ? rotorHeadingDeg : manualBearingDeg;
  const activeTargetDeg = isRotatable ? (rotorTargetDeg ?? rotorHeadingDeg) : manualBearingDeg;
  const isSlewing = isRotatable && Math.abs(activeTargetDeg - activeHeadingDeg) > 1;

  const qthPt = projectLonLat(qth.lon, qth.lat);
  const beamPaths = buildWorldMapBeamPaths(qth, activeHeadingDeg, 105);
  const targetBeamPaths = isSlewing ? buildWorldMapBeamPaths(qth, activeTargetDeg, 105) : [];
  const beamTip = getWorldMapBeamEndpoint(qth, activeHeadingDeg, 105);

  const bandConditionsByBand = useMemo(() => {
    if (bandConditionsByBandProp) return bandConditionsByBandProp;
    const map = {} as Record<BandId, ReturnType<typeof evaluateBandCondition>>;
    for (const b of BANDS) {
      const bandSwr = antennaId
        ? b.id === band && typeof currentSwr === 'number'
          ? currentSwr
          : computeSwr(antennaId, b.id, 0, b.defaultHz)
        : undefined;
      map[b.id] = evaluateBandCondition(b.id, propagation, qth, {
        powerW: txPowerW,
        antennaId,
        rotorHeadingDeg: activeHeadingDeg,
        swr: bandSwr,
      });
    }
    return map;
  }, [bandConditionsByBandProp, propagation, qth, txPowerW, antennaId, activeHeadingDeg, band, currentSwr]);

  const bandCond = bandConditionsByBand[band];
  const activeBadge = getDr2wBandStyle(bandCond.dr2wSnrDb, bandCond.rating);

  const greyLine = useMemo(
    () => computeGreyLineTerminator(propagation.utcHour, propagation.timestampMs),
    [propagation.utcHour, propagation.timestampMs]
  );

  const subsolarPt = useMemo(() => {
    const pt = getSubsolarPoint(propagation.utcHour, propagation.timestampMs);
    return projectLonLat(pt.lon, pt.lat);
  }, [propagation.utcHour, propagation.timestampMs]);

  const propagationCells = useMemo(() => {
    const cellW = 360 / PROP_LON_COLS;
    const cellH = 180 / PROP_LAT_ROWS;
    const cells: Array<{
      key: string;
      x: number;
      y: number;
      w: number;
      h: number;
      fill: string;
      dr2wSnrDb: number;
    }> = [];

    const antennaOpts = antennaId
      ? { antennaId, rotorHeadingDeg: activeHeadingDeg, swr: currentSwr }
      : undefined;

    for (let r = 0; r < PROP_LAT_ROWS; r++) {
      const lat = 90 - (r + 0.5) * (180 / PROP_LAT_ROWS);
      for (let c = 0; c < PROP_LON_COLS; c++) {
        const lon = -180 + (c + 0.5) * (360 / PROP_LON_COLS);
        const ev = evaluateVoacapCoverageFromQth(qth, lat, lon, band, propagation, txPowerW, antennaOpts);
        cells.push({
          key: `${r}-${c}`,
          x: c * cellW,
          y: r * cellH,
          w: cellW + 0.35,
          h: cellH + 0.35,
          fill: ev.dr2wColor,
          dr2wSnrDb: ev.dr2wSnrDb,
        });
      }
    }
    return cells;
  }, [band, propagation, qth, txPowerW, antennaId, activeHeadingDeg, currentSwr]);

  // Show every connected operator (any band) plus active-band beacons (live users rendered on top)
  const visibleStations = stations
    .filter((s) => !s.station.isBeacon || s.station.band === band)
    .sort((a, b) => Number(!a.station.isBeacon) - Number(!b.station.isBeacon));

  const applyBearing = (deg: number, immediate: boolean) => {
    const wrapped = ((Math.round(deg) % 360) + 360) % 360;
    if (isRotatable && onSetRotorTarget) {
      onSetRotorTarget(wrapped, immediate);
    } else {
      setManualBearingDeg(wrapped);
    }
  };

  const aimAtClientPoint = (svg: SVGSVGElement, clientX: number, clientY: number, immediate: boolean) => {
    const pt = resolveWorldMapSvgPoint(svg, clientX, clientY);
    if (!pt) return;
    const bearing = bearingFromWorldMapSvgPoint(qth, pt.x, pt.y);
    if (bearing === null) return;
    applyBearing(bearing, immediate);
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    lastPointerDownAtRef.current = Date.now();
    isDraggingRef.current = true;
    setIsDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors on synthetic events
    }
    aimAtClientPoint(e.currentTarget, e.clientX, e.clientY, false);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!isDraggingRef.current) return;
    aimAtClientPoint(e.currentTarget, e.clientX, e.clientY, true);
  };

  const endDrag = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    setIsDragging(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore capture release errors
    }
  };

  const handleMapClick = (e: React.MouseEvent<SVGSVGElement>) => {
    // Avoid double-firing immediately after a real pointerDown interaction
    if (Date.now() - lastPointerDownAtRef.current < 350) return;
    aimAtClientPoint(e.currentTarget, e.clientX, e.clientY, false);
  };

  return (
    <section className="sdr-panel rounded-md p-1.5 flex flex-col gap-1">
      <div className="relative rounded overflow-hidden border border-[#1d2e42] bg-[#040912]">
        <svg
          viewBox="0 0 360 180"
          preserveAspectRatio="xMidYMid meet"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onClick={handleMapClick}
          className="w-full h-[92px] sm:h-[104px] landscape:h-[88px] lg:h-[108px] block cursor-crosshair touch-none select-none"
          aria-label={
            isRotatable
              ? `QTH World Map, ${band} VOACAP Propagation, and Beam Heading at ${activeHeadingDeg} degrees. Click or drag anywhere to aim rotator.`
              : `QTH World Map, ${band} VOACAP Propagation, and Bearing Line at ${activeHeadingDeg} degrees. Click or drag anywhere to move bearing line.`
          }
        >
          {/* Full-bounds interactive hit-capture surface so clicks & drags work over every pixel */}
          <rect
            x="0"
            y="0"
            width="360"
            height="180"
            fill="transparent"
            pointerEvents="all"
            data-testid="worldmap-hit-layer"
          />

          {/* Live DR2W DX Propagation (VOACAPL) Thermal SNR Heatmap */}
          <g data-testid="worldmap-propagation-overlay" data-active-band={band} pointerEvents="none">
            {propagationCells.map((cell) => (
              <rect
                key={cell.key}
                x={cell.x}
                y={cell.y}
                width={cell.w}
                height={cell.h}
                fill={cell.fill}
                fillOpacity={0.62}
                data-dr2w-snr-db={cell.dr2wSnrDb}
              />
            ))}
          </g>

          {/* Ocean grid */}
          <line x1="0" y1="90" x2="360" y2="90" stroke="#ffffff" strokeOpacity="0.14" strokeWidth="0.7" strokeDasharray="3 3" pointerEvents="none" />
          <line x1="180" y1="0" x2="180" y2="180" stroke="#ffffff" strokeOpacity="0.1" strokeWidth="0.7" strokeDasharray="3 3" pointerEvents="none" />

          {/* Landmasses */}
          {CONTINENT_PATHS.map((d, idx) => (
            <path
              key={idx}
              d={d}
              fill="#0b1524"
              fillOpacity="0.46"
              stroke="#cbd5e1"
              strokeOpacity="0.58"
              strokeWidth="0.8"
              strokeLinejoin="round"
              pointerEvents="none"
            />
          ))}

          {/* Grey line night hemisphere shadow & twilight solar terminator */}
          <path
            d={greyLine.nightPolygonD}
            fill="rgba(2, 6, 14, 0.42)"
            pointerEvents="none"
          />
          <path
            d={greyLine.terminatorPathD}
            fill="none"
            stroke="#fbbf24"
            strokeOpacity="0.28"
            strokeWidth="3.0"
            strokeLinecap="round"
            pointerEvents="none"
          />
          <path
            d={greyLine.terminatorPathD}
            data-testid="worldmap-greyline-path"
            fill="none"
            stroke="#f59e0b"
            strokeOpacity="0.95"
            strokeWidth="1.25"
            strokeLinecap="round"
            pointerEvents="none"
          />

          {/* Solar Noon Subsolar Point */}
          <circle
            cx={subsolarPt.x}
            cy={subsolarPt.y}
            r="4"
            fill="#facc15"
            fillOpacity="0.9"
            stroke="#040912"
            strokeWidth="0.9"
            pointerEvents="none"
          />

          {/* Target bearing preview line while rotator is slewing */}
          {targetBeamPaths.map((d, idx) => (
            <path
              key={`beam-target-${idx}`}
              d={d}
              fill="none"
              stroke="#fbbf24"
              strokeWidth="1.2"
              strokeDasharray="2 3"
              opacity="0.78"
              pointerEvents="none"
            />
          ))}

          {/* Curved great-circle beam / bearing path from user's QTH */}
          <g data-testid="worldmap-beam-line" pointerEvents="none">
            {beamPaths.map((d, idx) => (
              <React.Fragment key={`beam-${idx}`}>
                <path
                  d={d}
                  fill="none"
                  stroke="#040912"
                  strokeWidth="3.4"
                  strokeOpacity="0.82"
                  strokeLinecap="round"
                />
                <path
                  d={d}
                  fill="none"
                  stroke={isDragging ? '#f0f9ff' : '#7dd3fc'}
                  strokeWidth="1.8"
                  strokeDasharray="5 3"
                  strokeLinecap="round"
                  opacity="0.98"
                />
              </React.Fragment>
            ))}
            <circle
              cx={beamTip.x}
              cy={beamTip.y}
              r={isDragging ? 5 : 4}
              fill="rgba(125, 211, 252, 0.28)"
            />
            <circle
              cx={beamTip.x}
              cy={beamTip.y}
              r="2.2"
              fill={isDragging ? '#ffffff' : '#bae6fd'}
              stroke="#040912"
              strokeWidth="0.9"
            />
          </g>

          {/* Bearing / propagation path lines to stations */}
          {visibleStations.map(({ station, evalResult }) => {
            const pt = projectLonLat(station.qth.lon, station.qth.lat);
            const isPeer = !station.isBeacon;
            const sameBand = station.band === band;
            const pathStroke = !sameBand
              ? 'rgba(251,191,36,0.32)'
              : evalResult.dr2wColor
              ? evalResult.dr2wColor
              : evalResult.auroraFlutter > 0.35
              ? 'rgba(192,132,252,0.55)'
              : evalResult.snrDb >= 15
              ? 'rgba(52,211,153,0.55)'
              : evalResult.snrDb >= 4
              ? 'rgba(56,189,248,0.45)'
              : 'rgba(251,191,36,0.35)';

            return (
              <line
                key={`line-${station.id}`}
                x1={qthPt.x}
                y1={qthPt.y}
                x2={pt.x}
                y2={pt.y}
                stroke={pathStroke}
                strokeOpacity={sameBand ? '0.62' : '0.45'}
                strokeWidth={isPeer ? '1.1' : '0.85'}
                strokeDasharray={!sameBand ? '2 2' : undefined}
                pointerEvents="none"
              />
            );
          })}

          {/* All connected users (any band) + current-band beacons */}
          {visibleStations.map(({ station, evalResult }) => {
            const pt = projectLonLat(station.qth.lon, station.qth.lat);
            const isPeer = !station.isBeacon;
            const sameBand = station.band === band;
            const dotFill = isPeer
              ? sameBand
                ? '#34d399'
                : '#fbbf24'
              : evalResult.dr2wColor ?? '#38bdf8';
            const dr2wTag =
              evalResult.propagationRating === 'Aurora'
                ? 'DR2W AUR'
                : typeof evalResult.dr2wSnrDb === 'number'
                ? `DR2W +${evalResult.dr2wSnrDb}dB`
                : '';

            return (
              <g
                key={station.id}
                onPointerDown={(e) => {
                  e.stopPropagation();
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  applyBearing(evalResult.bearingToTxDeg, false);
                }}
                className="cursor-pointer"
                data-testid={isPeer ? `world-user-dot-${station.callsign}` : 'world-beacon-dot-ARRL-NEWS'}
              >
                <circle cx={pt.x} cy={pt.y} r="7" fill="transparent" />
                {isPeer && (
                  <circle cx={pt.x} cy={pt.y} r="5.5" fill={dotFill} opacity="0.22" pointerEvents="none" />
                )}
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={isPeer ? 3.5 : 2.6}
                  fill={dotFill}
                  stroke={isPeer ? '#ecfdf5' : '#040912'}
                  strokeWidth="0.6"
                />
              </g>
            );
          })}

          {/* Operator QTH green dot */}
          <circle cx={qthPt.x} cy={qthPt.y} r="6" fill="rgba(34, 197, 94, 0.28)" pointerEvents="none" />
          <circle cx={qthPt.x} cy={qthPt.y} r="3.3" fill="#22c55e" stroke="#ecfdf5" strokeWidth="1" pointerEvents="none" />
        </svg>

        <div
          data-testid="worldmap-heading-readout"
          className="absolute top-1 left-1 px-1 py-0.5 rounded bg-[#070c14]/85 border border-[#223449] text-[8.5px] font-mono-tabular text-sky-200 pointer-events-none leading-tight"
        >
          {isRotatable ? 'HDG' : 'BRG'} {activeHeadingDeg}°
        </div>

        <div
          data-testid="worldmap-dr2w-badge"
          className="absolute top-1 right-1 flex items-center gap-1 px-1 py-0.5 rounded bg-[#070c14]/88 border border-[#223449] text-[8.5px] font-mono-tabular pointer-events-none"
        >
          <Globe2 className="w-2.5 h-2.5 text-sky-400" aria-hidden="true" />
          <span className="text-slate-400">DR2W</span>
          <span className={activeBadge.text}>
            {band} {activeBadge.snrLabel}
          </span>
        </div>

        {onTuneArrlBeacon && (
          <div className="absolute bottom-0.5 left-1 flex items-center gap-0.5 leading-tight">
            {(
              [
                {
                  band: '20m' as const,
                  stationId: ARRL_NEWS_BEACON.id,
                  testId: 'arrl-news-beacon-btn',
                  label: 'ARRL 14.290',
                  desc: 'ARRL NEWS AI Voice (20m 14.290 MHz USB · W1AW FN31)',
                },
                {
                  band: '40m' as const,
                  stationId: HAM_QSO_40M_BEACON.id,
                  testId: 'ham-qso-40m-beacon-btn',
                  label: '40m 7.185',
                  desc: '40m Ham Radio QSO (7.185 MHz LSB · Mark K2MRK & Elena G4ELN — Click again for next topic)',
                },
                {
                  band: '80m' as const,
                  stationId: ARRL_NEWS_BEACON_80M.id,
                  testId: 'arrl-news-beacon-80m-btn',
                  label: '80m 3.990',
                  desc: 'ARRL NEWS AI Voice (80m 3.990 MHz LSB · W1AW FN31)',
                },
              ] as const
            ).map((ch) => {
              const evalItem = stations.find((s) => s.station.id === ch.stationId)?.evalResult;
              const propRating = evalItem?.propagationRating ?? (evalItem?.propagationOpen ? 'Good' : 'Poor');
              const isAurora = propRating === 'Aurora';
              const dr2wSnrDb = evalItem?.dr2wSnrDb ?? 0;
              const dr2wStyle = getDr2wBandStyle(dr2wSnrDb, propRating);
              const isPropCopyable = evalItem
                ? evalItem.propagationOpen && !isAurora && evalItem.snrDb >= ARRL_VOICE_MIN_SNR_DB
                : true;
              const isActiveBand = arrlNewsStatus?.band === ch.band;
              const isPlaying = isActiveBand && arrlNewsStatus?.state === 'playing' && isPropCopyable;
              const isLoading = isActiveBand && arrlNewsStatus?.state === 'loading' && isPropCopyable;
              const isError = isActiveBand && arrlNewsStatus?.state === 'error';

              const predictedSUnit = evalItem
                ? dbmToSMeterText(Math.max(evalItem.noiseFloorDbm, evalItem.rxPowerDbm))
                : '';

              const propSummary = evalItem
                ? isPropCopyable
                  ? `DR2W ${dr2wStyle.snrLabel} (${predictedSUnit} · ${evalItem.reliabilityPct}% REL · RX ${evalItem.rxAntennaGainDb >= 0 ? '+' : ''}${evalItem.rxAntennaGainDb} dBi · ${evalItem.propagationReason})`
                  : evalItem.propagationOpen && !isAurora
                  ? `DR2W ${dr2wStyle.snrLabel} · No copy — Below SSB voice floor (SNR ${evalItem.snrDb.toFixed(0)} dB · RX ${evalItem.rxAntennaGainDb >= 0 ? '+' : ''}${evalItem.rxAntennaGainDb} dBi)`
                  : `DR2W ${dr2wStyle.snrLabel} · ${evalItem.propagationReason || 'Propagation closed'}`
                : '';

              const tooltip =
                isActiveBand && arrlNewsStatus?.message
                  ? `${arrlNewsStatus.message}${propSummary ? ` · ${propSummary}` : ''}`
                  : `${ch.desc}${propSummary ? ` · ${propSummary}` : ''}`;

              const dr2wBorderText = isAurora
                ? 'border-purple-400/65 text-purple-200 hover:border-purple-300'
                : dr2wSnrDb >= 44
                ? 'border-red-400/75 text-red-200 hover:border-red-300'
                : dr2wSnrDb >= 35
                ? 'border-orange-400/70 text-orange-200 hover:border-orange-300'
                : dr2wSnrDb >= 24
                ? 'border-emerald-400/65 text-emerald-200 hover:border-emerald-300'
                : dr2wSnrDb >= 12
                ? 'border-cyan-400/60 text-cyan-200 hover:border-cyan-300'
                : 'border-blue-500/50 text-slate-400 hover:border-blue-400 hover:text-blue-200';

              const btnClasses = isPlaying
                ? 'border-emerald-400/90 text-emerald-300'
                : isLoading
                ? 'border-amber-400/85 text-amber-300'
                : isError
                ? 'border-rose-400/80 text-rose-300'
                : !isPropCopyable
                ? isAurora
                  ? 'border-purple-500/60 text-purple-300 hover:border-purple-400'
                  : 'border-blue-500/45 text-slate-400 hover:border-blue-400/80 hover:text-blue-200'
                : dr2wBorderText;

              const dotClasses = isPlaying
                ? 'bg-emerald-400 animate-pulse'
                : isLoading
                ? 'bg-amber-400 animate-pulse'
                : isError
                ? 'bg-rose-500/90'
                : isAurora
                ? 'bg-purple-400'
                : !isPropCopyable
                ? 'bg-blue-700'
                : dr2wSnrDb >= 44
                ? 'bg-red-500'
                : dr2wSnrDb >= 35
                ? 'bg-orange-400'
                : dr2wSnrDb >= 24
                ? 'bg-emerald-400'
                : 'bg-cyan-400';

              return (
                <button
                  key={ch.band}
                  type="button"
                  data-testid={ch.testId}
                  data-prop-open={isPropCopyable ? 'true' : 'false'}
                  data-prop-rating={propRating}
                  data-dr2w-snr-db={dr2wSnrDb}
                  data-arrl-status={isPlaying ? 'playing' : isLoading ? 'loading' : isError ? 'error' : 'idle'}
                  onClick={(e) => {
                    e.stopPropagation();
                    onTuneArrlBeacon(ch.band);
                  }}
                  className={`flex items-center gap-0.5 px-1 py-0 rounded bg-[#070c14]/92 border text-[7.5px] font-mono-tabular cursor-pointer transition-none ${btnClasses}`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClasses}`} aria-hidden="true" />
                  <span>
                    {ch.label}
                    {isLoading ? ' …' : ''}
                  </span>
                  {evalItem && (
                    <span className={`text-[7px] font-semibold ${dr2wStyle.text}`}>
                      {isAurora ? 'AUR' : `+${dr2wSnrDb}`}
                    </span>
                  )}
                </button>
              );
            })}
            {roamingAi && onTuneRoamingAi && (
              <button
                type="button"
                data-testid="roaming-ai-map-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  onTuneRoamingAi();
                }}
                aria-label={`Tune to Roaming AI ${roamingAi.station.callsign} on ${roamingAi.station.band}`}
                className={`flex items-center gap-0.5 px-1 py-0 rounded bg-[#070c14]/92 border text-[7.5px] font-mono-tabular cursor-pointer transition-none ${
                  roamingAi.station.isTransmitting
                    ? 'border-rose-400/90 text-rose-200'
                    : roamingAi.status === 'in_qso'
                    ? 'border-emerald-400/85 text-emerald-200'
                    : 'border-amber-400/75 text-amber-200 hover:border-amber-300'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    roamingAi.station.isTransmitting
                      ? 'bg-rose-400 animate-pulse'
                      : roamingAi.status === 'in_qso'
                      ? 'bg-emerald-400'
                      : 'bg-amber-400'
                  }`}
                  aria-hidden="true"
                />
                <span>
                  AI {roamingAi.station.band}
                </span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Compact DR2W SNR Thermal Scale Legend (0 dB Dark Blue -> 50+ dB Dark Red) */}
      <div
        data-testid="worldmap-dr2w-scale"
        className="flex items-center gap-1 px-0.5 text-[7.5px] font-mono-tabular text-slate-400 leading-none"
      >
        <span className="text-slate-300 font-semibold shrink-0">DR2W</span>
        <span className="text-blue-300 shrink-0">0dB</span>
        <span
          className="flex-1 h-1.5 rounded-full border border-white/15 bg-[linear-gradient(90deg,#0b1d6e_0%,#1d4ed8_19%,#06b6d4_35%,#22c55e_50%,#eab308_65%,#f97316_79%,#ef4444_90%,#991b1b_100%)]"
          aria-hidden="true"
        />
        <span className="text-red-300 shrink-0">50+</span>
      </div>

      {/* Per-Band DR2W Propagation Selector Strip */}
      <div
        className="grid grid-cols-5 gap-0.5"
        role="group"
        aria-label="DR2W Band Propagation Conditions"
        data-testid="top-right-band-strip"
      >
        {BANDS.map((b) => {
          const cond = bandConditionsByBand[b.id];
          const style = getDr2wBandStyle(cond.dr2wSnrDb, cond.rating);
          const isCurrent = b.id === band;
          return (
            <button
              key={b.id}
              type="button"
              onClick={() => onSelectBand?.(b.id)}
              data-band-id={b.id}
              data-prop-rating={cond.rating}
              data-dr2w-snr-db={cond.dr2wSnrDb}
              data-dr2w-color={cond.dr2wColor}
              data-rel-pct={cond.reliabilityPct}
              aria-pressed={isCurrent}
              aria-label={`DR2W ${b.label} ${style.snrLabel} ${cond.rating} ${cond.reliabilityPct}%`}
              className={`px-0.5 py-0.5 rounded border text-center leading-none transition-none cursor-pointer flex flex-col items-center gap-0.5 ${
                isCurrent ? style.activeCell : `${style.cell} opacity-90 hover:opacity-100`
              }`}
            >
              <span className="text-[8.5px] font-mono-tabular text-slate-100">{b.label}</span>
              <span className="text-[7px] font-mono-tabular tracking-tight">{style.snrLabel}</span>
            </button>
          );
        })}
      </div>

      {/* Lat / Lon / Grid + GPS Locate */}
      <div className="flex items-center justify-between gap-1 text-[9px] font-mono-tabular text-slate-300 px-0.5 whitespace-nowrap">
        <span>Lat: {qth.lat.toFixed(1)}</span>
        <span>Lon: {qth.lon.toFixed(1)}</span>
        <button
          type="button"
          onClick={onOpenSettings}
          className="text-sky-300 hover:text-white cursor-pointer"
        >
          {qth.grid}
        </button>
        {onLocateMe && (
          <button
            type="button"
            onClick={onLocateMe}
            disabled={isLocatingGps}
            title={gpsStatusMessage || 'Use GPS or network QTH location'}
            className="flex items-center gap-0.5 px-1 rounded border border-[#213349] bg-[#0a111c] hover:border-sky-400 text-[8.5px] text-sky-300 cursor-pointer disabled:opacity-60"
            aria-label="Use GPS Location"
          >
            <LocateFixed className={`w-2.5 h-2.5 ${isLocatingGps ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{isLocatingGps ? '...' : 'GPS'}</span>
          </button>
        )}
      </div>

      {/* Propagation Strip */}
      <button
        type="button"
        onClick={onOpenPropagation}
        className="w-full flex items-center justify-between gap-1.5 px-1.5 py-0.5 rounded border border-[#213349] bg-[#0a111c] hover:border-sky-400/60 text-[10px] transition-colors cursor-pointer whitespace-nowrap"
      >
        <span className="flex items-center gap-1 text-slate-300 shrink-0">
          <SlidersHorizontal className="w-2.5 h-2.5 text-sky-400" aria-hidden="true" />
          <span>Prop</span>
        </span>
        <span className="font-mono-tabular text-sky-300 truncate">
          MUF {bandCond.mufMhz} · {propagation.auroraActive ? 'Aurora' : propagation.presetName}
        </span>
      </button>
    </section>
  );
};
