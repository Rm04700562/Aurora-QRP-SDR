import React, { useMemo } from 'react';
import { Globe2, RefreshCw, Sparkles, SunMedium, X } from 'lucide-react';
import {
  BANDS,
  evaluateAllWorldRegions,
  evaluateBandCondition,
  evaluateVoacapPath,
  maidenheadFromLatLon,
  PROPAGATION_PRESETS,
  PropagationRating,
  ssnFromSfi,
} from '../radio/physics';
import { BandId, PropagationConditions, QthLocation } from '../types/radio';
import { RotaryKnob } from './RotaryKnob';

interface PropagationModalProps {
  open: boolean;
  conditions: PropagationConditions;
  qth?: QthLocation;
  txPowerW?: number;
  onChange: (next: PropagationConditions) => void;
  onRefreshHourly?: () => void;
  isRefreshingHourly?: boolean;
  onClose: () => void;
}

const CELL_STYLES: Record<PropagationRating, { badge: string; short: string }> = {
  Excellent: { badge: 'text-emerald-300 border-emerald-500/40 bg-emerald-500/15', short: 'EXC' },
  Good: { badge: 'text-sky-300 border-sky-500/40 bg-sky-500/15', short: 'GOOD' },
  Fair: { badge: 'text-amber-300 border-amber-500/40 bg-amber-500/15', short: 'FAIR' },
  Poor: { badge: 'text-rose-300 border-rose-500/40 bg-rose-500/15', short: 'POOR' },
  Aurora: { badge: 'text-purple-300 border-purple-500/40 bg-purple-500/15', short: 'AUR' },
};

export const PropagationModal: React.FC<PropagationModalProps> = ({
  open,
  conditions,
  qth,
  txPowerW = 100,
  onChange,
  onRefreshHourly,
  isRefreshingHourly = false,
  onClose,
}) => {
  const effectiveSsn = conditions.ssn ?? ssnFromSfi(conditions.sfi);

  const worldRegions = useMemo(() => {
    if (!open) return [];
    const baseRegions = evaluateAllWorldRegions(conditions);
    return baseRegions.map((reg) => {
      const voacapByBand = {} as Record<
        BandId,
        {
          rating: PropagationRating;
          reliabilityPct: number;
          mufMhz: number;
          fotMhz: number;
          lufMhz: number;
          snrDb: number;
          modeLabel: string;
        }
      >;
      if (qth) {
        const targetQth: QthLocation = {
          lat: reg.lat,
          lon: reg.lon,
          grid: maidenheadFromLatLon(reg.lat, reg.lon),
        };
        for (const b of BANDS) {
          const ev = evaluateVoacapPath({
            bandId: b.id,
            txQth: qth,
            rxQth: targetQth,
            powerW: txPowerW,
            conditions,
          });
          voacapByBand[b.id] = {
            rating: ev.rating,
            reliabilityPct: ev.reliabilityPct,
            mufMhz: ev.mufMhz,
            fotMhz: ev.fotMhz,
            lufMhz: ev.lufMhz,
            snrDb: ev.snrDb,
            modeLabel: ev.modeLabel,
          };
        }
      }
      return {
        ...reg,
        voacapByBand: qth ? voacapByBand : null,
      };
    });
  }, [open, conditions, qth, txPowerW]);

  if (!open) return null;

  const updateField = <K extends keyof PropagationConditions>(key: K, val: PropagationConditions[K]) => {
    onChange({
      ...conditions,
      [key]: val,
      ...(key === 'sfi' ? { ssn: ssnFromSfi(val as number) } : {}),
      presetName: 'Custom',
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="prop-modal-title"
    >
      <div className="sdr-panel rounded-lg max-w-4xl w-full max-h-[92dvh] overflow-y-auto p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3 border-b border-[#1d2c3f] pb-2.5">
          <div className="flex items-center gap-2">
            <SunMedium className="w-5 h-5 text-sky-400 shrink-0" aria-hidden="true" />
            <div>
              <h2 id="prop-modal-title" className="font-display text-lg font-bold text-white">
                VOACAP Global Ionospheric Propagation Studio
              </h2>
              <p className="text-xs text-slate-400">
                VOACAP ITU-R P.533 · SSN {effectiveSsn} · SFI {conditions.sfi} · K{conditions.kIndex} · A{conditions.aIndex} · Auto-updates hourly at :00 UTC ({conditions.sourceLabel ?? 'Hourly Feed'}
                {conditions.lastUpdatedUtc ? ` · Updated ${conditions.lastUpdatedUtc}` : ''}
                {conditions.nextUpdateUtc ? ` · Next ${conditions.nextUpdateUtc}` : ''})
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onRefreshHourly && (
              <button
                type="button"
                onClick={onRefreshHourly}
                disabled={isRefreshingHourly}
                data-testid="modal-refresh-hourly-btn"
                className="flex items-center gap-1.5 px-2.5 py-1 rounded border border-sky-400/50 bg-sky-500/15 hover:bg-sky-500/25 text-xs font-medium text-sky-200 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingHourly ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span>{isRefreshingHourly ? 'Syncing...' : 'Sync Hourly Global'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded border border-[#24364d] text-slate-300 hover:text-white cursor-pointer"
              aria-label="Close Propagation Studio"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Presets */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-400 mr-1">Quick Presets:</span>
          {PROPAGATION_PRESETS.map((preset) => (
            <button
              key={preset.name}
              type="button"
              onClick={() =>
                onChange({
                  ...preset.conditions,
                  utcHour: conditions.utcHour,
                  timestampMs: conditions.timestampMs,
                })
              }
              className={`px-3 py-1.5 rounded text-xs font-medium border cursor-pointer transition-colors ${
                conditions.presetName === preset.name
                  ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                  : 'bg-[#0a1019] border-[#23344a] text-slate-300 hover:border-sky-400/50'
              }`}
            >
              {preset.name}
            </button>
          ))}
        </div>

        {/* Rotary Propagation Controls */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="sdr-bezel rounded-md p-3 flex flex-col justify-between gap-3">
            <div className="grid grid-cols-3 gap-2 items-start">
              <div className="flex flex-col items-center gap-1">
                <RotaryKnob
                  id="sfi-slider"
                  testId="propagation-sfi-knob"
                  label="Solar Flux"
                  ariaLabel="Solar Flux Index (SFI) / VOACAP SSN"
                  min={65}
                  max={250}
                  step={1}
                  defaultValue={150}
                  value={conditions.sfi}
                  displayValue={`SFI ${conditions.sfi}`}
                  onChange={(next) => updateField('sfi', next)}
                  size="md"
                />
                <span className="text-[10px] font-mono-tabular text-slate-400">
                  SSN {effectiveSsn}
                </span>
              </div>

              <div className="flex flex-col items-center gap-1">
                <RotaryKnob
                  id="kindex-slider"
                  testId="propagation-kindex-knob"
                  label="K-Index"
                  ariaLabel="Geomagnetic K-Index"
                  min={0}
                  max={9}
                  step={1}
                  defaultValue={2}
                  value={conditions.kIndex}
                  displayValue={`K${conditions.kIndex}`}
                  accent="amber"
                  onChange={(k) => {
                    onChange({
                      ...conditions,
                      kIndex: k,
                      aIndex: Math.round(Math.pow(2, k * 0.8) * 2),
                      auroraActive: k >= 6 ? true : conditions.auroraActive,
                      presetName: 'Custom',
                    });
                  }}
                  size="md"
                />
                <span className="text-[10px] font-mono-tabular text-amber-300/80">
                  A{conditions.aIndex}
                </span>
              </div>

              <div className="flex flex-col items-center gap-1">
                <RotaryKnob
                  id="utc-slider"
                  testId="propagation-utc-knob"
                  label="UTC Hour"
                  ariaLabel="Simulated UTC Solar Time"
                  min={0}
                  max={23}
                  step={1}
                  defaultValue={12}
                  value={Math.floor(conditions.utcHour)}
                  displayValue={`${String(Math.floor(conditions.utcHour)).padStart(2, '0')}:00Z`}
                  onChange={(next) => updateField('utcHour', next)}
                  size="md"
                />
                <span className="text-[10px] font-mono-tabular text-slate-400">
                  Solar Time
                </span>
              </div>
            </div>

            <div className="border-t border-[#182536] pt-2 text-[11px] text-slate-400 space-y-1">
              <p>
                <strong className="text-slate-300">SFI / SSN:</strong> Higher flux (150+) ionizes the F2 layer and opens 15m–10m DX.
              </p>
              <p>
                <strong className="text-amber-300/90">K-Index:</strong> K0–K2 is quiet for DX; K5+ causes geomagnetic storm absorption.
              </p>
              <p>
                <strong className="text-sky-300/90">UTC Hour:</strong> Rotates the sunlit F2 belt and day/night greyline terminator globally.
              </p>
            </div>
          </div>

          <div className="sdr-bezel rounded-md p-3 flex flex-col justify-between gap-3">
            <div className="flex flex-col gap-2.5">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={conditions.auroraActive}
                  onChange={(e) => updateField('auroraActive', e.target.checked)}
                  className="mt-0.5 accent-purple-400"
                />
                <div>
                  <div className="text-xs font-medium text-slate-100">Aurora Flutter & Scatter</div>
                  <div className="text-[11px] text-slate-400">
                    Adds characteristic auroral rasp/flutter modulation to polar signals and elevates QRN static.
                  </div>
                </div>
              </label>

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={conditions.sporadicE}
                  onChange={(e) => updateField('sporadicE', e.target.checked)}
                  className="mt-0.5 accent-sky-400"
                />
                <div>
                  <div className="text-xs font-medium text-slate-100">Sporadic-E (Es) Cloud Openings</div>
                  <div className="text-[11px] text-slate-400">
                    Enables surprise medium-range skips on 15m, 12m, and 10m even when F2 MUF is low.
                  </div>
                </div>
              </label>

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={conditions.greylineBoost}
                  onChange={(e) => updateField('greylineBoost', e.target.checked)}
                  className="mt-0.5 accent-emerald-400"
                />
                <div>
                  <div className="text-xs font-medium text-slate-100">Greyline Dawn/Dusk Ducting</div>
                  <div className="text-[11px] text-slate-400">
                    Reduces long-path attenuation along the day/night terminator for 100W SDR DX contacts.
                  </div>
                </div>
              </label>
            </div>

            <div className="rounded bg-[#0c1624] border border-[#22354c] p-2.5 text-xs text-slate-300 flex items-start gap-2">
              <Sparkles className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Global hourly updates automatically broadcast across all connected stations and recalculate worldwide path loss and S-meters.
              </span>
            </div>
          </div>
        </div>

        {/* Whole-World Regional VOACAP HF Matrix */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <h3 className="flex items-center gap-1.5 text-xs font-display font-semibold uppercase tracking-wider text-slate-200">
              <Globe2 className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
              <span>
                Worldwide Hourly VOACAP Propagation Matrix {qth ? `(from ${qth.grid} @ ${Math.round(txPowerW)}W)` : ''}
              </span>
            </h3>
            <span className="text-[11px] font-mono-tabular text-slate-400">
              {String(Math.floor(conditions.utcHour)).padStart(2, '0')}:00 UTC · SSN {effectiveSsn}
            </span>
          </div>
          <div className="overflow-x-auto rounded border border-[#1d2c3f] bg-[#070d16]">
            <table className="w-full text-[10.5px] font-mono-tabular border-collapse" data-testid="world-propagation-matrix">
              <thead>
                <tr className="border-b border-[#1d2c3f] text-slate-400 bg-[#0b1320]">
                  <th className="text-left px-2 py-1.5 font-display">Region</th>
                  <th className="text-center px-1.5 py-1.5">Solar</th>
                  <th className="text-center px-1.5 py-1.5">MUF</th>
                  {BANDS.map((b) => (
                    <th key={b.id} className="text-center px-1 py-1.5">
                      {b.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {worldRegions.map((reg) => {
                  const pathMuf = reg.voacapByBand ? reg.voacapByBand['20m'].mufMhz : reg.localMufMhz;
                  return (
                    <tr key={reg.id} className="border-b border-[#142030] last:border-b-0">
                      <td className="px-2 py-1 text-slate-200 font-medium whitespace-nowrap">{reg.name}</td>
                      <td className="px-1.5 py-1 text-center text-slate-300 whitespace-nowrap">
                        {reg.solarPhase}
                      </td>
                      <td className="px-1.5 py-1 text-center text-sky-300 font-semibold whitespace-nowrap">
                        {pathMuf}
                      </td>
                      {BANDS.map((b) => {
                        const circuit = reg.voacapByBand?.[b.id];
                        const rating = circuit ? circuit.rating : reg.bands[b.id];
                        const st = CELL_STYLES[rating];
                        return (
                          <td key={b.id} className="p-0.5 text-center">
                            <span
                              title={
                                circuit
                                  ? `${qth?.grid ?? 'QTH'} → ${reg.name} (${b.label}): VOACAP ${circuit.reliabilityPct}% REL · MUF ${circuit.mufMhz} / FOT ${circuit.fotMhz} / LUF ${circuit.lufMhz} MHz · SNR ${circuit.snrDb} dB · ${circuit.modeLabel}`
                                  : `${reg.name} (${b.label}): ${rating}`
                              }
                              className={`inline-block w-full rounded border px-1 py-0.5 text-[9.5px] font-semibold ${st.badge}`}
                            >
                              {circuit ? `${circuit.reliabilityPct}%` : st.short}
                            </span>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Local QTH Band-by-Band Matrix */}
        <div>
          <h3 className="text-xs font-display font-semibold uppercase tracking-wider text-slate-300 mb-1.5">
            Station QTH HF Band Forecast {qth ? `(${qth.grid})` : ''}
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
            {BANDS.map((b) => {
              const ev = evaluateBandCondition(b.id, conditions, qth);
              const badgeColor = CELL_STYLES[ev.rating].badge;
              return (
                <div key={b.id} className={`rounded border px-2 py-1.5 ${badgeColor}`}>
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span className="font-display">{b.label}</span>
                    <span>{ev.rating}</span>
                  </div>
                  <div className="text-[9.5px] font-mono-tabular opacity-85 mt-0.5 whitespace-nowrap">
                    MUF {ev.mufMhz} · {ev.noiseDbm} dBm
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
