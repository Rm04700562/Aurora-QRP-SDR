import React, { useEffect, useState } from 'react';
import { Gauge, LocateFixed, RotateCcw, Settings, X } from 'lucide-react';
import {
  clampSMeterDbPerStep,
  dbmToNormalizedMeter,
  dbmToSMeterText,
  DEFAULT_S_METER_DB_PER_STEP,
  getSMeterS1ThresholdDbm,
  latLonFromMaidenhead,
  maidenheadFromLatLon,
  MAX_S_METER_DB_PER_STEP,
  MIN_S_METER_DB_PER_STEP,
  S_METER_S9_REF_DBM,
} from '../radio/physics';
import { locateOperatorQth } from '../radio/gpsLocator';
import { BandId, QthLocation } from '../types/radio';
import { RotaryKnob } from './RotaryKnob';

const S_METER_CALIBRATION_PRESETS: Array<{ label: string; dbPerStep: number; hint: string }> = [
  { label: '3 dB (Sensitive)', dbPerStep: 3, hint: 'Lively deflection; suppresses low QRN' },
  { label: '6 dB (IARU Std)', dbPerStep: 6, hint: 'Standard IARU Region 1 calibration' },
  { label: '9 dB (Wide)', dbPerStep: 9, hint: 'Broad dynamic range for weak DX' },
];

const QTH_PRESETS: Array<{ label: string; qth: QthLocation }> = [
  { label: 'Cape Town, South Africa (JF96)', qth: { lat: -33.9249, lon: 18.4241, grid: 'JF96' } },
  { label: 'Johannesburg, South Africa (KG43)', qth: { lat: -26.2041, lon: 28.0473, grid: 'KG43' } },
  { label: 'Durban, South Africa (KG50)', qth: { lat: -29.8587, lon: 31.0218, grid: 'KG50' } },
  { label: 'Frankfurt, Germany (JO40)', qth: { lat: 50.1109, lon: 8.6821, grid: 'JO40' } },
  { label: 'New York, USA (FN30)', qth: { lat: 40.7128, lon: -74.006, grid: 'FN30' } },
  { label: 'Tokyo, Japan (PM95)', qth: { lat: 35.6762, lon: 139.6503, grid: 'PM95' } },
  { label: 'Sydney, Australia (QF56)', qth: { lat: -33.8688, lon: 151.2093, grid: 'QF56' } },
];

interface StationSettingsModalProps {
  open: boolean;
  callsign: string;
  isCallsignPermanent?: boolean;
  qth: QthLocation;
  txPowerW: number;
  compressionPct: number;
  sMeterDbPerStep: number;
  currentNoiseFloorDbm: number;
  activeBand: BandId;
  initialGpsStatus?: string | null;
  onSave: (next: {
    callsign: string;
    qth: QthLocation;
    txPowerW: number;
    compressionPct: number;
    sMeterDbPerStep: number;
  }) => void;
  onOpenCallsignRegistry?: () => void;
  onClose: () => void;
}

export const StationSettingsModal: React.FC<StationSettingsModalProps> = ({
  open,
  callsign,
  isCallsignPermanent = false,
  qth,
  txPowerW,
  compressionPct,
  sMeterDbPerStep,
  currentNoiseFloorDbm,
  activeBand,
  initialGpsStatus = null,
  onSave,
  onOpenCallsignRegistry,
  onClose,
}) => {
  const [draftCall, setDraftCall] = useState(callsign);
  const [draftLat, setDraftLat] = useState(String(qth.lat));
  const [draftLon, setDraftLon] = useState(String(qth.lon));
  const [draftGrid, setDraftGrid] = useState(qth.grid);
  const [draftPower, setDraftPower] = useState(txPowerW);
  const [draftComp, setDraftComp] = useState(compressionPct);
  const [draftSMeterDbPerStep, setDraftSMeterDbPerStep] = useState(() =>
    clampSMeterDbPerStep(sMeterDbPerStep)
  );
  const [gpsStatus, setGpsStatus] = useState<string | null>(initialGpsStatus);
  const [locating, setLocating] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDraftCall(callsign);
    setDraftLat(String(qth.lat));
    setDraftLon(String(qth.lon));
    setDraftGrid(qth.grid);
    setDraftPower(txPowerW);
    setDraftComp(compressionPct);
    setDraftSMeterDbPerStep(clampSMeterDbPerStep(sMeterDbPerStep));
    setGpsStatus(initialGpsStatus ?? null);
  }, [open, callsign, qth.lat, qth.lon, qth.grid, txPowerW, compressionPct, sMeterDbPerStep, initialGpsStatus]);

  if (!open) return null;

  const handleUseGps = async () => {
    setLocating(true);
    setGpsStatus('Detecting GPS coordinates...');
    const res = await locateOperatorQth();
    setLocating(false);
    if (res.qth) {
      setDraftLat(String(res.qth.lat));
      setDraftLon(String(res.qth.lon));
      setDraftGrid(res.qth.grid);
    }
    setGpsStatus(res.statusText);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedCall = draftCall.trim().toUpperCase().replace(/[^A-Z0-9/]/g, '').slice(0, 12) || callsign;
    const parsedLat = Number(draftLat);
    const parsedLon = Number(draftLon);
    const safeLat = Number.isFinite(parsedLat) ? parsedLat : qth.lat;
    const safeLon = Number.isFinite(parsedLon) ? parsedLon : qth.lon;
    const lat = Number(Math.max(-89.9, Math.min(89.9, safeLat)).toFixed(4));
    const lon = Number(Math.max(-180, Math.min(180, safeLon)).toFixed(4));
    const trimmedGrid = draftGrid.trim().toUpperCase();
    const grid = /^[A-R]{2}[0-9]{2}/.test(trimmedGrid)
      ? trimmedGrid.slice(0, 4)
      : maidenheadFromLatLon(lat, lon);
    onSave({
      callsign: cleanedCall,
      qth: { lat, lon, grid },
      txPowerW: draftPower,
      compressionPct: draftComp,
      sMeterDbPerStep: clampSMeterDbPerStep(draftSMeterDbPerStep),
    });
    onClose();
  };

  const previewNoiseReading = dbmToSMeterText(currentNoiseFloorDbm, draftSMeterDbPerStep);
  const previewNoiseNorm = dbmToNormalizedMeter(currentNoiseFloorDbm, draftSMeterDbPerStep);
  const previewS1Dbm = getSMeterS1ThresholdDbm(draftSMeterDbPerStep);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
    >
      <form onSubmit={handleSave} className="sdr-panel rounded-lg max-w-lg w-full max-h-[90dvh] overflow-y-auto p-5 flex flex-col gap-4">
        <div className="flex items-center justify-between border-b border-[#1d2c3f] pb-3">
          <div className="flex items-center gap-2">
            <Settings className="w-5 h-5 text-sky-400" aria-hidden="true" />
            <h2 id="settings-modal-title" className="font-display text-lg font-bold text-white">
              Station Identity &amp; Rig Settings
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded border border-[#24364d] text-slate-300 hover:text-white cursor-pointer"
            aria-label="Close Station Settings"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <div className="flex items-center gap-2">
              <label htmlFor="station-callsign-input" className="block text-xs text-slate-300">
                Amateur Radio Callsign (or HR Callsign)
              </label>
              {isCallsignPermanent && (
                <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/45 text-[10px] font-mono-tabular text-emerald-300">
                  Permanently Assigned
                </span>
              )}
            </div>
            {onOpenCallsignRegistry && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenCallsignRegistry();
                }}
                className="text-[11px] text-amber-300 hover:underline cursor-pointer"
              >
                Get HR / Register Call →
              </button>
            )}
          </div>
          <input
            id="station-callsign-input"
            type="text"
            readOnly={isCallsignPermanent}
            value={isCallsignPermanent ? callsign : draftCall}
            onChange={(e) => {
              if (!isCallsignPermanent) setDraftCall(e.target.value);
            }}
            className={`w-full px-3 py-2 rounded border font-mono-tabular text-sm uppercase focus:outline-none ${
              isCallsignPermanent
                ? 'border-emerald-500/45 bg-[#061013] text-emerald-300 cursor-not-allowed'
                : 'border-[#24364d] bg-[#080d14] text-sky-300 focus:border-sky-400'
            }`}
          />
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5 gap-2">
            <span className="text-xs text-slate-300">Quick QTH Location Preset</span>
            <button
              type="button"
              onClick={handleUseGps}
              disabled={locating}
              className="flex items-center gap-1 px-2 py-0.5 rounded border border-sky-400/50 bg-sky-500/15 hover:bg-sky-500/25 text-[11px] font-medium text-sky-300 cursor-pointer disabled:opacity-60"
            >
              <LocateFixed className="w-3 h-3" aria-hidden="true" />
              <span>{locating ? 'Locating...' : 'Use My GPS Location'}</span>
            </button>
          </div>
          {gpsStatus && (
            <p className="text-[11px] text-sky-300 mb-1.5 font-mono-tabular">{gpsStatus}</p>
          )}
          <div className="flex flex-wrap gap-1.5">
            {QTH_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => {
                  setDraftLat(String(p.qth.lat));
                  setDraftLon(String(p.qth.lon));
                  setDraftGrid(p.qth.grid);
                  setGpsStatus(null);
                }}
                className="px-2 py-1 rounded border border-[#23344a] bg-[#0b121c] hover:border-sky-400 text-[11px] text-slate-300 cursor-pointer"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <div>
            <label htmlFor="qth-lat" className="block text-xs text-slate-400 mb-1">
              Latitude
            </label>
            <input
              id="qth-lat"
              type="number"
              step="0.0001"
              value={draftLat}
              onChange={(e) => {
                const raw = e.target.value;
                setDraftLat(raw);
                const nextLat = Number(raw);
                const curLon = Number(draftLon);
                if (raw.trim() !== '' && raw.trim() !== '-' && Number.isFinite(nextLat) && Number.isFinite(curLon)) {
                  setDraftGrid(maidenheadFromLatLon(nextLat, curLon));
                }
              }}
              className="w-full px-2.5 py-1.5 rounded border border-[#24364d] bg-[#080d14] font-mono-tabular text-xs text-white"
            />
          </div>
          <div>
            <label htmlFor="qth-lon" className="block text-xs text-slate-400 mb-1">
              Longitude
            </label>
            <input
              id="qth-lon"
              type="number"
              step="0.0001"
              value={draftLon}
              onChange={(e) => {
                const raw = e.target.value;
                setDraftLon(raw);
                const curLat = Number(draftLat);
                const nextLon = Number(raw);
                if (raw.trim() !== '' && raw.trim() !== '-' && Number.isFinite(curLat) && Number.isFinite(nextLon)) {
                  setDraftGrid(maidenheadFromLatLon(curLat, nextLon));
                }
              }}
              className="w-full px-2.5 py-1.5 rounded border border-[#24364d] bg-[#080d14] font-mono-tabular text-xs text-white"
            />
          </div>
          <div>
            <label htmlFor="qth-grid" className="block text-xs text-slate-400 mb-1">
              Grid Square
            </label>
            <input
              id="qth-grid"
              type="text"
              maxLength={6}
              value={draftGrid}
              onChange={(e) => {
                const val = e.target.value.toUpperCase();
                setDraftGrid(val);
                const decoded = latLonFromMaidenhead(val);
                if (decoded) {
                  setDraftLat(String(decoded.lat));
                  setDraftLon(String(decoded.lon));
                }
              }}
              className="w-full px-2.5 py-1.5 rounded border border-[#24364d] bg-[#080d14] font-mono-tabular text-xs text-sky-300 uppercase"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-md border border-[#1d2c3f] bg-[#070d16] p-2.5 flex items-center justify-between gap-3">
            <div className="flex flex-col gap-0.5 min-w-0">
              <span className="text-xs font-medium text-slate-200">RF TX Power</span>
              <span className="text-[11px] text-slate-400">Exciter drive (1–100 W)</span>
            </div>
            <RotaryKnob
              id="tx-power-slider"
              testId="settings-tx-power-knob"
              label=""
              ariaLabel="RF TX Power (max 100W)"
              min={1}
              max={100}
              step={1}
              defaultValue={15}
              value={draftPower}
              displayValue={`${draftPower.toFixed(1)} W`}
              onChange={(next) => setDraftPower(next)}
              size="sm"
            />
          </div>

          <div className="rounded-md border border-[#1d2c3f] bg-[#070d16] p-2.5 flex items-center justify-between gap-3">
            <div className="flex flex-col gap-0.5 min-w-0">
              <span className="text-xs font-medium text-slate-200">Mic Compression</span>
              <span className="text-[11px] text-slate-400">Speech processor (0–100%)</span>
            </div>
            <RotaryKnob
              id="comp-slider"
              testId="settings-comp-knob"
              label=""
              ariaLabel="Mic Compression"
              min={0}
              max={100}
              step={5}
              defaultValue={35}
              value={draftComp}
              displayValue={`${draftComp}%`}
              onChange={(next) => setDraftComp(next)}
              size="sm"
            />
          </div>
        </div>

        {/* Calibrate S-Meter */}
        <section
          aria-labelledby="smeter-calibration-heading"
          className="rounded-md border border-[#1d2c3f] bg-[#070d16] p-3 flex flex-col gap-2.5"
          data-testid="smeter-calibration-section"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Gauge className="w-4 h-4 text-sky-400" aria-hidden="true" />
              <h3
                id="smeter-calibration-heading"
                className="font-display text-xs font-bold uppercase tracking-wider text-slate-100"
              >
                Calibrate S-Meter
              </h3>
            </div>
            <div className="flex items-center gap-2">
              <span
                className="font-mono-tabular text-xs font-semibold text-sky-400"
                data-testid="smeter-calibration-value"
              >
                {draftSMeterDbPerStep.toFixed(1)} dB / S-unit
              </span>
              <button
                type="button"
                onClick={() => setDraftSMeterDbPerStep(DEFAULT_S_METER_DB_PER_STEP)}
                disabled={draftSMeterDbPerStep === DEFAULT_S_METER_DB_PER_STEP}
                className="flex items-center gap-1 px-1.5 py-0.5 rounded border border-[#24364d] bg-[#0b121c] hover:border-sky-400 text-[10px] text-slate-300 cursor-pointer disabled:opacity-45 disabled:cursor-default"
              >
                <RotateCcw className="w-2.5 h-2.5" aria-hidden="true" />
                <span>Reset</span>
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3">
            <div className="flex flex-col gap-1 min-w-0">
              <span className="text-[11px] font-medium text-slate-300">Sensitivity (dB / step)</span>
              <span className="font-mono-tabular text-[10.5px] text-slate-400">
                S1: {previewS1Dbm.toFixed(0)} dBm · S9: {S_METER_S9_REF_DBM} dBm
              </span>
              <span className="text-[10px] text-slate-500">
                Drag, scroll wheel, or double-click knob to reset to 6.0 dB.
              </span>
            </div>
            <RotaryKnob
              id="smeter-calibration-slider"
              testId="smeter-calibration-knob"
              label=""
              ariaLabel="S-Meter Sensitivity (dB per S-unit)"
              min={MIN_S_METER_DB_PER_STEP}
              max={MAX_S_METER_DB_PER_STEP}
              step={0.5}
              defaultValue={DEFAULT_S_METER_DB_PER_STEP}
              value={draftSMeterDbPerStep}
              displayValue={`${draftSMeterDbPerStep.toFixed(1)} dB`}
              onChange={(next) => setDraftSMeterDbPerStep(clampSMeterDbPerStep(next))}
              size="sm"
            />
          </div>

          <div className="flex flex-wrap gap-1.5" role="group" aria-label="S-Meter Calibration Presets">
            {S_METER_CALIBRATION_PRESETS.map((preset) => {
              const active = Math.abs(draftSMeterDbPerStep - preset.dbPerStep) < 0.05;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => setDraftSMeterDbPerStep(preset.dbPerStep)}
                  aria-pressed={active}
                  className={`px-2 py-1 rounded border text-[11px] font-mono-tabular cursor-pointer transition-colors ${
                    active
                      ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                      : 'border-[#23344a] bg-[#0b121c] hover:border-sky-400 text-slate-300'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <div className="rounded border border-sky-300/35 bg-[#0a1c2e] shadow-[inset_0_0_12px_rgba(125,211,252,0.16)] px-2.5 py-2 flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-[11px] font-mono-tabular">
              <span className="text-sky-100/80">
                {activeBand} Local Noise ({currentNoiseFloorDbm.toFixed(1)} dBm)
              </span>
              <span className="text-sky-200 font-semibold" data-testid="smeter-calibration-preview">
                Reads {previewNoiseReading}
              </span>
            </div>
            <div className="h-2 w-full rounded bg-[#bae6fd]/20 overflow-hidden border border-sky-300/45 shadow-[inset_0_0_6px_rgba(125,211,252,0.28)]">
              <div
                className="h-full bg-gradient-to-r from-sky-300 via-sky-200 to-amber-300 transition-all duration-150"
                style={{ width: `${Math.max(4, Math.min(100, Math.round(previewNoiseNorm * 100)))}%` }}
              />
            </div>
            <div className="flex justify-between text-[9.5px] font-mono-tabular text-slate-500">
              <span>S1</span>
              <span>S5</span>
              <span>S9</span>
              <span>+20</span>
              <span>+60</span>
            </div>
          </div>
        </section>

        <div className="flex justify-end gap-2 pt-2 border-t border-[#1d2c3f]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded border border-[#24364d] text-xs text-slate-300 hover:text-white cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="px-4 py-1.5 rounded bg-sky-500 hover:bg-sky-400 text-slate-950 font-display font-bold text-xs uppercase tracking-wider cursor-pointer"
          >
            Save Station
          </button>
        </div>
      </form>
    </div>
  );
};
