import React from 'react';
import { Activity, BookMarked, ChevronRight, SlidersHorizontal, Zap } from 'lucide-react';
import { isSwrHigh, MAX_TX_POWER_W, MIN_TX_POWER_W, PaGainDb } from '../radio/physics';
import { RotaryKnob } from './RotaryKnob';

const FILTER_PRESETS = [0.5, 1.0, 2.0, 2.4, 4.0, 6.0];
const POWER_PRESETS_W = [5, 15, 50, 100];

interface DspControlPanelProps {
  filterWidthKhz: number;
  onChangeFilterWidth: (khz: number) => void;
  rfGainPct: number;
  onChangeRfGain: (pct: number) => void;
  afGainPct: number;
  onChangeAfGain: (pct: number) => void;
  noiseReductionPct: number;
  onChangeNoiseReduction: (pct: number) => void;
  notchPct: number;
  onChangeNotch: (pct: number) => void;
  noiseBlankerPct: number;
  onChangeNoiseBlanker: (pct: number) => void;
  txPowerW: number;
  deliveredPowerW: number;
  onChangeTxPower: (watts: number) => void;
  currentSwr: number;
  isTuningAtu: boolean;
  onRunAtuTune: () => void;
  paEnabled: boolean;
  paGainDb: PaGainDb;
  paTripped: boolean;
  paOutputW: number;
  isTransmitting: boolean;
  onTogglePa: () => void;
  onChangePaGain: (gainDb: PaGainDb) => void;
  isPoweredOn: boolean;
  onOpenQsoLog: () => void;
  qsoCount: number;
}

export const DspControlPanel: React.FC<DspControlPanelProps> = ({
  filterWidthKhz,
  onChangeFilterWidth,
  rfGainPct,
  onChangeRfGain,
  afGainPct,
  onChangeAfGain,
  noiseReductionPct,
  onChangeNoiseReduction,
  notchPct,
  onChangeNotch,
  noiseBlankerPct,
  onChangeNoiseBlanker,
  txPowerW,
  deliveredPowerW,
  onChangeTxPower,
  currentSwr,
  isTuningAtu,
  onRunAtuTune,
  paEnabled,
  paGainDb,
  paTripped,
  paOutputW,
  isTransmitting,
  onTogglePa,
  onChangePaGain,
  isPoweredOn,
  onOpenQsoLog,
  qsoCount,
}) => {
  const highSwr = isPoweredOn && isSwrHigh(currentSwr);
  const foldbackActive = isPoweredOn && !paEnabled && deliveredPowerW < txPowerW - 0.2;
  return (
    <div className="flex flex-col gap-1 flex-1">
      {/* FILTER WIDTH SMALL BUTTONS */}
      <section className="sdr-panel rounded-md p-1">
        <div className="flex items-center justify-between mb-0.5">
          <span className="text-[10px] font-display font-semibold tracking-wider uppercase text-slate-200">
            Filter
          </span>
          <span className="font-mono-tabular text-[11px] font-semibold text-sky-400">
            {filterWidthKhz.toFixed(1)} kHz
          </span>
        </div>

        <div className="grid grid-cols-6 gap-1" role="group" aria-label="Filter Width Presets">
          {FILTER_PRESETS.map((preset) => {
            const active = Math.abs(filterWidthKhz - preset) < 0.08;
            return (
              <button
                key={preset}
                type="button"
                onClick={() => onChangeFilterWidth(preset)}
                aria-pressed={active}
                className={`py-0.5 rounded text-[10px] font-mono-tabular border transition-colors cursor-pointer ${
                  active
                    ? 'bg-sky-500 border-sky-400 text-slate-950 font-bold'
                    : 'bg-[#0a1019] border-[#1f3045] text-slate-300 hover:border-sky-400/50 hover:text-white'
                }`}
              >
                {preset}
              </button>
            );
          })}
        </div>
      </section>

      {/* GAIN & DSP ROTARY KNOB BANK (RF, AF, NR, Notch, NB) */}
      <section className="sdr-panel rounded-md px-1 py-1 flex flex-col gap-1" aria-label="Receiver Gain and DSP Knobs">
        <div className="grid grid-cols-3 gap-0.5 items-start">
          <RotaryKnob
            testId="rf-gain-knob"
            label="RF Gain"
            ariaLabel="RF Gain"
            value={rfGainPct}
            min={0}
            max={100}
            step={1}
            defaultValue={75}
            displayValue={`${rfGainPct}%`}
            onChange={onChangeRfGain}
            size="xs"
            showMinMax={false}
            disabled={!isPoweredOn}
          />
          <RotaryKnob
            testId="af-gain-knob"
            label="AF Gain"
            ariaLabel="AF Gain"
            value={afGainPct}
            min={0}
            max={100}
            step={1}
            defaultValue={70}
            displayValue={`${afGainPct}%`}
            onChange={onChangeAfGain}
            size="xs"
            showMinMax={false}
            disabled={!isPoweredOn}
          />
          <RotaryKnob
            testId="noise-reduction-knob"
            label="Noise Red."
            ariaLabel="Noise Reduction"
            value={noiseReductionPct}
            min={0}
            max={100}
            step={1}
            defaultValue={0}
            displayValue={noiseReductionPct === 0 ? 'Off' : `${noiseReductionPct}%`}
            onChange={onChangeNoiseReduction}
            size="xs"
            showMinMax={false}
            disabled={!isPoweredOn}
          />
        </div>

        <div className="grid grid-cols-2 gap-1 pt-0.5 border-t border-[#182536] items-start">
          <RotaryKnob
            testId="notch-knob"
            label="Notch"
            ariaLabel="Notch Filter"
            value={notchPct}
            min={0}
            max={100}
            step={1}
            defaultValue={0}
            displayValue={notchPct === 0 ? 'Off' : `${notchPct}%`}
            onChange={onChangeNotch}
            size="xs"
            showMinMax={false}
            disabled={!isPoweredOn}
          />
          <div data-testid="noise-blanker-control" className="flex justify-center">
            <RotaryKnob
              testId="noise-blanker-knob"
              readoutTestId="noise-blanker-readout"
              label="NB Thresh"
              ariaLabel="Noise Blanker"
              value={noiseBlankerPct}
              min={0}
              max={100}
              step={1}
              defaultValue={0}
              displayValue={noiseBlankerPct === 0 ? 'Off' : `${noiseBlankerPct}%`}
              onChange={onChangeNoiseBlanker}
              size="xs"
              showMinMax={false}
              disabled={!isPoweredOn}
            />
          </div>
        </div>
      </section>

      {/* RF TX POWER SELECTOR KNOB (1W - 100W, 15W Startup Default) */}
      <section className="sdr-panel rounded-md p-1" data-testid="tx-power-panel">
        <div className="flex items-center justify-between mb-0.5">
          <div className="flex items-center gap-1 text-[10px] font-display font-semibold tracking-wider uppercase text-slate-200">
            <Zap className="w-3 h-3 text-sky-400" aria-hidden="true" />
            <span>RF Output</span>
          </div>
          <span
            className={`font-mono-tabular text-[10px] font-semibold ${
              !isPoweredOn ? 'text-slate-500' : foldbackActive ? 'text-amber-300' : 'text-emerald-300'
            }`}
            title={
              foldbackActive
                ? 'SWR foldback is limiting forward RF output power'
                : 'Actual forward RF output into antenna feedline'
            }
          >
            {isPoweredOn
              ? foldbackActive
                ? `Fold ${deliveredPowerW.toFixed(1)}W`
                : `Out ${deliveredPowerW.toFixed(0)}W`
              : '0W'}
          </span>
        </div>

        <div className="flex items-center justify-between gap-2">
          <RotaryKnob
            testId="tx-power-knob"
            label="Power"
            ariaLabel="RF Output Power Selector"
            value={txPowerW}
            min={MIN_TX_POWER_W}
            max={MAX_TX_POWER_W}
            step={1}
            defaultValue={15}
            displayValue={`${Math.round(txPowerW)}W`}
            onChange={onChangeTxPower}
            size="sm"
            disabled={!isPoweredOn}
          />

          <div className="flex-1 grid grid-cols-2 gap-1" role="group" aria-label="RF Power Presets">
            {POWER_PRESETS_W.map((watts) => {
              const active = Math.abs(txPowerW - watts) < 0.5;
              return (
                <button
                  key={watts}
                  type="button"
                  disabled={!isPoweredOn}
                  onClick={() => onChangeTxPower(watts)}
                  aria-pressed={active}
                  className={`py-0.5 rounded text-[10px] font-mono-tabular border transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                    active
                      ? 'bg-sky-500 border-sky-400 text-slate-950 font-bold'
                      : 'bg-[#0a1019] border-[#1f3045] text-slate-300 hover:border-sky-400/50 hover:text-white'
                  }`}
                >
                  {watts}W
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* ANTENNA TUNER + SMALL POWER AMPLIFIER + QSO LOG */}
      <section className="sdr-panel rounded-md p-1 flex-1 flex flex-col justify-between gap-1">
        <div className="flex flex-col gap-0.5" data-testid="atu-panel-above-log">
          <div className="flex items-center justify-between gap-1">
            <div className="flex items-center gap-1 text-[10px] font-display font-semibold tracking-wider uppercase text-slate-200">
              <SlidersHorizontal className="w-3 h-3 text-sky-400" aria-hidden="true" />
              <span>Antenna Tuner</span>
            </div>
            <span
              className={`font-mono-tabular text-[10px] font-semibold ${
                !isPoweredOn ? 'text-slate-500' : highSwr ? 'text-red-400' : 'text-emerald-300'
              }`}
            >
              {isPoweredOn ? `SWR ${currentSwr.toFixed(1)}` : 'STANDBY'}
            </span>
          </div>

          <div className="flex items-center justify-between gap-1">
            <div className="flex-1 min-w-0 px-1.5 py-0.5 rounded border border-[#1c2c40] bg-[#060b12] font-mono-tabular text-[10px] truncate">
              {!isPoweredOn ? (
                <span className="text-slate-500">Power on radio</span>
              ) : isTuningAtu ? (
                <span className="text-amber-300">Matching L/C...</span>
              ) : highSwr ? (
                <span className="text-red-300">High SWR (&gt; 1.6)</span>
              ) : (
                <span className="text-sky-300">ATU Matched</span>
              )}
            </div>

            <button
              type="button"
              onClick={onRunAtuTune}
              disabled={!isPoweredOn || isTuningAtu}
              data-testid="atu-tune-button"
              className={`px-2 py-0.5 rounded border text-[10px] font-display font-bold tracking-wider uppercase cursor-pointer transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed ${
                isTuningAtu
                  ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                  : highSwr
                  ? 'bg-red-500/20 border-red-400 text-red-200 hover:bg-red-500 hover:text-white'
                  : 'bg-[#0e1725] border-[#2b425e] text-slate-200 hover:border-sky-400'
              }`}
              title="Run Automatic Antenna Tuner (ATU) to minimize SWR"
            >
              {isTuningAtu ? 'Tuning...' : 'Tune'}
            </button>
          </div>
        </div>

        {/* SMALL SOLID-STATE LINEAR POWER AMPLIFIER */}
        <div
          className="border-t border-[#182536] pt-1 flex flex-col gap-0.5"
          data-testid="power-amp-panel"
          data-pa-active={isPoweredOn && paEnabled && !paTripped ? 'true' : 'false'}
        >
          <div className="flex items-center justify-between gap-1">
            <div className="flex items-center gap-1 text-[10px] font-display font-semibold tracking-wider uppercase text-slate-200">
              <Activity
                className={`w-3 h-3 ${
                  !isPoweredOn
                    ? 'text-slate-600'
                    : paTripped
                    ? 'text-red-400'
                    : paEnabled && isTransmitting
                    ? 'text-rose-400'
                    : paEnabled
                    ? 'text-emerald-400'
                    : 'text-slate-400'
                }`}
                aria-hidden="true"
              />
              <span>Power Amp</span>
            </div>
            <span
              data-testid="pa-output-readout"
              className={`font-mono-tabular text-[10px] font-semibold whitespace-nowrap ${
                !isPoweredOn
                  ? 'text-slate-500'
                  : paTripped
                  ? 'text-red-400'
                  : paEnabled && isTransmitting
                  ? 'text-rose-300'
                  : paEnabled
                  ? 'text-emerald-300'
                  : 'text-slate-400'
              }`}
              title="Linear PA output status (500W max; trips safely above 2.0 SWR)"
            >
              {!isPoweredOn
                ? 'OFF'
                : paTripped
                ? 'SWR PROT'
                : paEnabled
                ? `${isTransmitting ? 'TX ' : ''}${paOutputW.toFixed(0)}W`
                : 'STBY'}
            </span>
          </div>

          <div className="flex items-center justify-between gap-1">
            <button
              type="button"
              onClick={onTogglePa}
              disabled={!isPoweredOn}
              aria-pressed={paEnabled && isPoweredOn}
              data-testid="pa-toggle-button"
              className={`px-2 py-0.5 rounded border text-[10px] font-display font-bold uppercase tracking-wider cursor-pointer transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed ${
                !isPoweredOn
                  ? 'bg-[#0a1019] border-[#1c2a3c] text-slate-500'
                  : paTripped
                  ? 'bg-red-500/20 border-red-400 text-red-200'
                  : paEnabled
                  ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                  : 'bg-[#0a1019] border-[#25374d] text-slate-300 hover:border-sky-400/60 hover:text-white'
              }`}
              title="Toggle external 500W solid-state linear power amplifier"
            >
              {paEnabled ? 'PA On' : 'PA Off'}
            </button>

            <div className="flex items-center gap-0.5" role="group" aria-label="Power Amplifier Gain Stage">
              <button
                type="button"
                disabled={!isPoweredOn}
                onClick={() => {
                  if (!paEnabled) onTogglePa();
                  onChangePaGain(7);
                }}
                aria-pressed={paGainDb === 7}
                data-testid="pa-gain-5x"
                className={`px-1.5 py-0.5 rounded border text-[10px] font-mono-tabular cursor-pointer transition-colors whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed ${
                  paGainDb === 7
                    ? 'bg-sky-500 border-sky-400 text-slate-950 font-bold'
                    : 'bg-[#0a1019] border-[#1f3045] text-slate-300 hover:border-sky-400/50 hover:text-white'
                }`}
                title="+7 dB gain stage (5x exciter drive)"
              >
                5x
              </button>
              <button
                type="button"
                disabled={!isPoweredOn}
                onClick={() => {
                  if (!paEnabled) onTogglePa();
                  onChangePaGain(10);
                }}
                aria-pressed={paGainDb === 10}
                data-testid="pa-gain-10x"
                className={`px-1.5 py-0.5 rounded border text-[10px] font-mono-tabular cursor-pointer transition-colors whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed ${
                  paGainDb === 10
                    ? 'bg-sky-500 border-sky-400 text-slate-950 font-bold'
                    : 'bg-[#0a1019] border-[#1f3045] text-slate-300 hover:border-sky-400/50 hover:text-white'
                }`}
                title="+10 dB gain stage (10x exciter drive, 500W max)"
              >
                10x
              </button>
            </div>

            <span className="font-mono-tabular text-[10px] text-slate-400 whitespace-nowrap shrink-0">
              +{paGainDb}dB
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenQsoLog}
          className="w-full flex items-center justify-between px-2 py-0.5 rounded border border-[#25374d] bg-[#0b121d] hover:border-sky-400/60 text-[10px] font-display font-semibold tracking-wider uppercase text-slate-200 transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-1.5">
            <BookMarked className="w-3 h-3 text-sky-400" aria-hidden="true" />
            <span>QSO Log ({qsoCount})</span>
          </span>
          <ChevronRight className="w-3 h-3 text-slate-400" />
        </button>
      </section>
    </div>
  );
};
