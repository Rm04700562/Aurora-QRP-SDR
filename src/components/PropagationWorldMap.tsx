import React, { useMemo } from 'react';
import { Globe2, RefreshCw } from 'lucide-react';
import {
  buildWorldMapBeamPaths,
  getWorldMapBeamEndpoint,
  WORLD_CONTINENT_POLYGONS,
} from '../radio/azimuthalMap';
import {
  computeGreyLineTerminator,
  evaluateAllWorldRegions,
  evaluateBandCondition,
  evaluateVoacapCoverageFromQth,
  getAntennaSpec,
  getDr2wBandStyle,
  getSubsolarPoint,
  PropagationRating,
  ssnFromSfi,
} from '../radio/physics';
import { AntennaId, BandId, PropagationConditions, QthLocation } from '../types/radio';

interface PropagationWorldMapProps {
  band: BandId;
  propagation: PropagationConditions;
  qth: QthLocation;
  txPowerW?: number;
  antennaId?: AntennaId;
  rotorHeadingDeg?: number;
  currentSwr?: number;
  variant?: 'compact' | 'expanded';
  onOpenPropagation?: () => void;
  onOpenExpandedMap?: () => void;
  onRefreshHourly?: () => void;
  isRefreshingHourly?: boolean;
}

const LON_COLS = 36; // 10° global DR2W/VOACAPL grid
const LAT_ROWS = 18; // 10° global DR2W/VOACAPL grid

function buildContinentEquirectPaths(): string[] {
  return WORLD_CONTINENT_POLYGONS.map((poly) => {
    return (
      poly
        .map(([lon, lat], idx) => {
          const x = ((lon + 180) / 360) * 360;
          const y = ((90 - lat) / 180) * 180;
          return `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
        })
        .join(' ') + ' Z'
    );
  });
}

const CONTINENT_EQUIRECT_PATHS = buildContinentEquirectPaths();

export const PropagationWorldMap: React.FC<PropagationWorldMapProps> = ({
  band,
  propagation,
  qth,
  txPowerW = 100,
  antennaId,
  rotorHeadingDeg = 0,
  currentSwr,
  variant = 'compact',
  onOpenPropagation,
  onOpenExpandedMap,
  onRefreshHourly,
  isRefreshingHourly = false,
}) => {
  const effectiveSsn = propagation.ssn ?? ssnFromSfi(propagation.sfi);

  const cells = useMemo(() => {
    const cellW = 360 / LON_COLS;
    const cellH = 180 / LAT_ROWS;
    const items: Array<{
      key: string;
      x: number;
      y: number;
      w: number;
      h: number;
      fill: string;
      rating: PropagationRating;
      mufMhz: number;
      fotMhz: number;
      lufMhz: number;
      snrDb: number;
      dr2wSnrDb: number;
      dr2wSUnit: string;
      dr2wModeHint: string;
      takeoffAngleDeg: number;
      reliabilityPct: number;
      modeLabel: string;
    }> = [];

    const antennaOpts = antennaId
      ? { antennaId, rotorHeadingDeg, swr: currentSwr }
      : undefined;

    for (let r = 0; r < LAT_ROWS; r++) {
      const lat = 90 - (r + 0.5) * (180 / LAT_ROWS);
      for (let c = 0; c < LON_COLS; c++) {
        const lon = -180 + (c + 0.5) * (360 / LON_COLS);
        const ev = evaluateVoacapCoverageFromQth(qth, lat, lon, band, propagation, txPowerW, antennaOpts);
        items.push({
          key: `${r}-${c}`,
          x: c * cellW,
          y: r * cellH,
          w: cellW + 0.35,
          h: cellH + 0.35,
          fill: ev.dr2wColor,
          rating: ev.rating,
          mufMhz: ev.mufMhz,
          fotMhz: ev.fotMhz,
          lufMhz: ev.lufMhz,
          snrDb: ev.snrDb,
          dr2wSnrDb: ev.dr2wSnrDb,
          dr2wSUnit: ev.dr2wSUnit,
          dr2wModeHint: ev.dr2wModeHint,
          takeoffAngleDeg: ev.takeoffAngleDeg,
          reliabilityPct: ev.reliabilityPct,
          modeLabel: ev.modeLabel,
        });
      }
    }
    return items;
  }, [band, propagation, qth, txPowerW, antennaId, rotorHeadingDeg, currentSwr]);

  const worldRegions = useMemo(() => {
    if (variant !== 'expanded') return [];
    const antennaOpts = antennaId
      ? { antennaId, rotorHeadingDeg, swr: currentSwr }
      : undefined;
    return evaluateAllWorldRegions(propagation).map((reg) => {
      const ev = evaluateVoacapCoverageFromQth(
        qth,
        reg.lat,
        reg.lon,
        band,
        propagation,
        txPowerW,
        antennaOpts
      );
      return {
        ...reg,
        voacapRating: ev.rating,
        reliabilityPct: ev.reliabilityPct,
        circuitOpen: ev.circuitOpen,
        pathMufMhz: ev.mufMhz,
        pathFotMhz: ev.fotMhz,
        pathLufMhz: ev.lufMhz,
        snrDb: ev.snrDb,
        dr2wSnrDb: ev.dr2wSnrDb,
        dr2wSUnit: ev.dr2wSUnit,
        dr2wModeHint: ev.dr2wModeHint,
        takeoffAngleDeg: ev.takeoffAngleDeg,
        modeLabel: ev.modeLabel,
      };
    });
  }, [variant, propagation, band, qth, txPowerW, antennaId, rotorHeadingDeg, currentSwr]);

  const bandCond = useMemo(
    () =>
      evaluateBandCondition(band, propagation, qth, {
        powerW: txPowerW,
        antennaId,
        rotorHeadingDeg,
        swr: currentSwr,
      }),
    [band, propagation, qth, txPowerW, antennaId, rotorHeadingDeg, currentSwr]
  );
  const bandDr2wStyle = getDr2wBandStyle(bandCond.dr2wSnrDb, bandCond.rating);

  const activeAntenna = antennaId ? getAntennaSpec(antennaId) : null;
  const beamPaths = useMemo(
    () => (activeAntenna?.isRotatable ? buildWorldMapBeamPaths(qth, rotorHeadingDeg, 105) : []),
    [activeAntenna?.isRotatable, qth, rotorHeadingDeg]
  );
  const beamTip = useMemo(
    () => (activeAntenna?.isRotatable ? getWorldMapBeamEndpoint(qth, rotorHeadingDeg, 105) : null),
    [activeAntenna?.isRotatable, qth, rotorHeadingDeg]
  );

  const subsolarPt = useMemo(() => {
    const pt = getSubsolarPoint(propagation.utcHour, propagation.timestampMs);
    return {
      x: ((pt.lon + 180) / 360) * 360,
      y: ((90 - pt.lat) / 180) * 180,
    };
  }, [propagation.utcHour, propagation.timestampMs]);

  const greyLine = useMemo(
    () => computeGreyLineTerminator(propagation.utcHour, propagation.timestampMs),
    [propagation.utcHour, propagation.timestampMs]
  );

  const qthX = ((qth.lon + 180) / 360) * 360;
  const qthY = ((90 - qth.lat) / 180) * 180;
  const updatedTimeShort = propagation.lastUpdatedUtc
    ? propagation.lastUpdatedUtc.slice(11, 16) + 'Z'
    : `${String(Math.floor(propagation.utcHour)).padStart(2, '0')}:00Z`;
  const nextTimeShort = propagation.nextUpdateUtc
    ? propagation.nextUpdateUtc.slice(11, 16) + 'Z'
    : `${String((Math.floor(propagation.utcHour) + 1) % 24).padStart(2, '0')}:00Z`;

  const renderMapSvg = (className: string, fillContainer = false) => {
    const markerRxScale = fillContainer ? 0.56 : 1;
    const strokeEffect = fillContainer ? 'non-scaling-stroke' : undefined;
    return (
    <svg
      viewBox={fillContainer ? '0 10 360 156' : '0 0 360 180'}
      preserveAspectRatio={fillContainer ? 'none' : 'xMidYMid meet'}
      data-testid={fillContainer ? 'propmap-main-svg' : 'propmap-compact-svg'}
      className={className}
      role="img"
      aria-label={`Global hourly HF propagation map for ${band}`}
    >
      <rect x={0} y={0} width={360} height={180} fill="#040912" />
      {/* DR2W DX Propagation (VOACAPL) Thermal SNR Grid (10° global cells) */}
      <g data-testid="propmap-propagation-overlay" data-active-band={band}>
        {cells.map((cell) => (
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

      {/* Subtle Equator & Prime Meridian */}
      <line x1={0} y1={90} x2={360} y2={90} stroke="#ffffff" strokeOpacity={0.14} strokeDasharray="3 3" vectorEffect={strokeEffect} />
      <line x1={180} y1={0} x2={180} y2={180} stroke="#ffffff" strokeOpacity={0.1} strokeDasharray="3 3" vectorEffect={strokeEffect} />

      {/* Continents Overlay */}
      {CONTINENT_EQUIRECT_PATHS.map((d, idx) => (
        <path
          key={idx}
          d={d}
          fill="#0b1524"
          fillOpacity={0.55}
          stroke="#e2e8f0"
          strokeOpacity={0.58}
          strokeWidth={fillContainer ? 1 : 0.85}
          strokeLinejoin="round"
          vectorEffect={strokeEffect}
        />
      ))}

      {/* Grey Line Shaded Night Hemisphere & Solar Terminator */}
      <path
        d={greyLine.nightPolygonD}
        fill="#02060e"
        fillOpacity={0.44}
        pointerEvents="none"
      />
      <path
        d={greyLine.terminatorPathD}
        fill="none"
        stroke="#fbbf24"
        strokeOpacity={0.32}
        strokeWidth={fillContainer ? 3.5 : 3.2}
        strokeLinecap="round"
        vectorEffect={strokeEffect}
        pointerEvents="none"
      />
      <path
        d={greyLine.terminatorPathD}
        data-testid="greyline-terminator-path"
        fill="none"
        stroke="#f59e0b"
        strokeOpacity={0.95}
        strokeWidth={fillContainer ? 1.5 : 1.25}
        strokeLinecap="round"
        vectorEffect={strokeEffect}
        pointerEvents="none"
      />

      {/* Solar Noon Subsolar Point */}
      <ellipse
        cx={subsolarPt.x}
        cy={subsolarPt.y}
        rx={4.5 * markerRxScale}
        ry={4.5}
        fill="#facc15"
        fillOpacity={0.9}
        stroke="#040912"
        strokeWidth={1}
        vectorEffect={strokeEffect}
      />

      {/* Active Great-Circle Beam Heading Path */}
      {beamPaths.length > 0 && beamTip && (
        <g data-testid="propmap-beam-line" pointerEvents="none">
          {beamPaths.map((d, idx) => (
            <React.Fragment key={`propmap-beam-${idx}`}>
              <path
                d={d}
                fill="none"
                stroke="#040912"
                strokeWidth={fillContainer ? 3.6 : 3.2}
                strokeOpacity="0.8"
                strokeLinecap="round"
                vectorEffect={strokeEffect}
              />
              <path
                d={d}
                fill="none"
                stroke="#7dd3fc"
                strokeWidth={fillContainer ? 1.8 : 1.6}
                strokeDasharray="5 3"
                strokeLinecap="round"
                opacity="0.95"
                vectorEffect={strokeEffect}
              />
            </React.Fragment>
          ))}
          <ellipse cx={beamTip.x} cy={beamTip.y} rx={3.6 * markerRxScale} ry={3.6} fill="rgba(125, 211, 252, 0.28)" />
          <ellipse cx={beamTip.x} cy={beamTip.y} rx={2 * markerRxScale} ry={2} fill="#bae6fd" stroke="#040912" strokeWidth={0.8} vectorEffect={strokeEffect} />
        </g>
      )}

      {/* Operator QTH Marker */}
      <ellipse cx={qthX} cy={qthY} rx={6 * markerRxScale} ry={6} fill="rgba(34, 197, 94, 0.28)" pointerEvents="none" />
      <ellipse cx={qthX} cy={qthY} rx={3.5 * markerRxScale} ry={3.5} fill="#22c55e" stroke="#ecfdf5" strokeWidth={1.1} vectorEffect={strokeEffect} pointerEvents="none" />
    </svg>
    );
  };

  if (variant === 'expanded') {
    return (
      <div className="flex flex-col gap-1.5 flex-1 min-h-0" data-testid="module-panel-propmap">
        <div className="flex items-center justify-between gap-2 text-[10px] whitespace-nowrap">
          <div className="flex items-center gap-1.5 min-w-0">
            <Globe2 className="w-3.5 h-3.5 text-sky-400 shrink-0" aria-hidden="true" />
            <span className="font-display font-semibold uppercase tracking-wider text-slate-200 truncate">
              DR2W DX Prop · {band} ({bandDr2wStyle.snrLabel} · {bandCond.rating}) from {qth.grid}
            </span>
            <span className="px-1.5 py-0.5 rounded border border-sky-400/40 bg-sky-500/10 font-mono-tabular text-[9.5px] text-sky-300 shrink-0">
              SFI {propagation.sfi} · SSN {effectiveSsn} · K{propagation.kIndex}
              {activeAntenna ? ` · ${activeAntenna.shortName}${activeAntenna.isRotatable ? ` ${rotorHeadingDeg}°` : ''}` : ''}
            </span>
          </div>

          <div className="flex items-center gap-1.5 font-mono-tabular text-[9.5px] text-slate-400 shrink-0">
            <span>
              {updatedTimeShort} → {nextTimeShort}
            </span>
            {onRefreshHourly && (
              <button
                type="button"
                onClick={onRefreshHourly}
                disabled={isRefreshingHourly}
                data-testid="propmap-refresh-btn"
                className="flex items-center gap-1 px-1.5 py-0.5 rounded border border-[#24364d] bg-[#0a1019] hover:border-sky-400 text-sky-300 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-2.5 h-2.5 ${isRefreshingHourly ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span>Sync</span>
              </button>
            )}
            {onOpenPropagation && (
              <button
                type="button"
                onClick={onOpenPropagation}
                className="px-2 py-0.5 rounded border border-[#24364d] bg-[#0a1019] hover:border-sky-400 text-sky-300 cursor-pointer"
              >
                Tune Solar
              </button>
            )}
          </div>
        </div>

        <div
          data-testid="propmap-canvas-frame"
          className="relative flex-1 min-h-[132px] w-full rounded border border-[#1c2c40] bg-[#040912] overflow-hidden"
        >
          {renderMapSvg('absolute inset-0 w-full h-full block', true)}
        </div>

        {/* Whole-World DR2W DX Circuit Summary Strip from Operator's QTH */}
        <div
          className="grid grid-cols-7 gap-1.5"
          data-testid="world-regions-strip"
          aria-label={`DR2W DX hourly circuit propagation from ${qth.grid} on ${band}`}
        >
          {worldRegions.map((reg) => {
            const rating = reg.voacapRating;
            const style = getDr2wBandStyle(reg.dr2wSnrDb, rating);
            return (
              <div
                key={reg.id}
                data-region-id={reg.id}
                data-dr2w-snr-db={reg.dr2wSnrDb}
                className={`rounded-md border px-1.5 py-1.5 min-h-[52px] flex flex-col items-center justify-center gap-0.5 text-center leading-tight ${style.badge}`}
              >
                <div className="text-[10px] font-display font-semibold text-slate-100 truncate w-full">
                  {reg.shortName}
                </div>
                <div className="text-[10.5px] font-mono-tabular font-bold whitespace-nowrap">
                  {style.snrLabel} {reg.dr2wSUnit !== 'AUR' ? reg.dr2wSUnit : ''}
                </div>
                <div className="text-[8.5px] font-mono-tabular opacity-85 whitespace-nowrap">
                  MUF {reg.pathMufMhz} · {reg.reliabilityPct}%
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[9px] font-mono-tabular">
          <div className="flex flex-wrap items-center gap-2" data-testid="propmap-dr2w-legend">
            <span className="text-slate-300 font-semibold">DR2W SNR:</span>
            <div className="flex items-center gap-1">
              <span className="text-blue-300">0dB</span>
              <span
                className="w-28 h-2 rounded-full border border-white/15 bg-[linear-gradient(90deg,#0b1d6e_0%,#1d4ed8_19%,#06b6d4_35%,#22c55e_50%,#eab308_65%,#f97316_79%,#ef4444_90%,#991b1b_100%)] inline-block"
                aria-hidden="true"
              />
              <span className="text-red-300">50+dB</span>
            </div>
            <span className="flex items-center gap-1 text-purple-300">
              <span className="w-2 h-2 rounded-xs bg-purple-600" aria-hidden="true" />
              <span>Aurora</span>
            </span>
            <span className="flex items-center gap-1 text-amber-300">
              <span className="w-3 h-[2px] bg-amber-400 inline-block rounded-full" aria-hidden="true" />
              <span>Grey Line</span>
            </span>
          </div>
          <span className="text-slate-400">
            DR2W (VOACAPL) QTH {qth.grid} ({qth.lat.toFixed(1)}, {qth.lon.toFixed(1)}) · {propagation.sourceLabel ?? 'Hourly'}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div
      className="md:col-span-7 sdr-panel rounded-md p-1.5 flex items-center justify-between gap-2"
      data-testid="bottom-propagation-map-card"
    >
      <div className="flex flex-col justify-between gap-1 flex-1 min-w-0">
        <div className="flex items-center justify-between gap-1">
          <button
            type="button"
            onClick={onOpenExpandedMap ?? onOpenPropagation}
            className="flex items-center gap-1 text-[10px] font-display font-semibold tracking-wider uppercase text-slate-200 hover:text-sky-300 cursor-pointer truncate"
          >
            <Globe2 className="w-3 h-3 text-sky-400 shrink-0" aria-hidden="true" />
            <span className="truncate">DR2W Prop · {band} {bandDr2wStyle.snrLabel}</span>
          </button>
          <span
            className="font-mono-tabular text-[9.5px] text-sky-300 shrink-0"
          >
            {updatedTimeShort} · 1h DR2W
          </span>
        </div>

        <div className="flex items-center gap-1.5 text-[8.5px] font-mono-tabular text-slate-300">
          <span className="text-blue-300">0dB</span>
          <span
            className="flex-1 h-1.5 rounded-full border border-white/15 bg-[linear-gradient(90deg,#0b1d6e_0%,#1d4ed8_19%,#06b6d4_35%,#22c55e_50%,#eab308_65%,#f97316_79%,#ef4444_90%,#991b1b_100%)]"
            aria-hidden="true"
          />
          <span className="text-red-300">50+dB</span>
        </div>
      </div>

      <button
        type="button"
        onClick={onOpenExpandedMap ?? onOpenPropagation}
        className="shrink-0 rounded border border-[#1d2e43] bg-[#040912] hover:border-sky-400/70 transition-colors cursor-pointer overflow-hidden"
        aria-label="Open expanded DR2W Global Propagation Map"
      >
        {renderMapSvg('w-[122px] h-[61px] block')}
      </button>
    </div>
  );
};
