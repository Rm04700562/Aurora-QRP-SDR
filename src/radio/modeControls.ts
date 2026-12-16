import { RadioMode, WorkspaceModuleTab } from '../types/radio';

export type VoiceModeId = 'LSB' | 'USB' | 'AM' | 'FM';
export type DigitalModeSwitchId = 'CW' | 'RTTY' | 'JTTY' | 'SSTV' | 'FT8' | 'DIGITAL';

export interface VoiceModeSwitchSpec {
  id: VoiceModeId;
  label: string;
  defaultFilterKhz: number;
  title: string;
}

export interface DigitalModeSwitchSpec {
  id: DigitalModeSwitchId;
  label: string;
  radioMode: RadioMode;
  targetTab: WorkspaceModuleTab;
  defaultFilterKhz: number;
  title: string;
}

export const VOICE_MODE_BUTTONS: ReadonlyArray<VoiceModeSwitchSpec> = [
  {
    id: 'LSB',
    label: 'LSB',
    defaultFilterKhz: 2.4,
    title: 'LSB — Lower Sideband Voice (2.4 kHz)',
  },
  {
    id: 'USB',
    label: 'USB',
    defaultFilterKhz: 2.4,
    title: 'USB — Upper Sideband Voice (2.4 kHz)',
  },
  {
    id: 'AM',
    label: 'AM',
    defaultFilterKhz: 4.0,
    title: 'AM — Amplitude Modulation Voice (4.0 kHz)',
  },
  {
    id: 'FM',
    label: 'FM',
    defaultFilterKhz: 6.0,
    title: 'FM — Narrowband FM Voice (6.0 kHz)',
  },
];

export const DIGITAL_MODE_BUTTONS: ReadonlyArray<DigitalModeSwitchSpec> = [
  {
    id: 'CW',
    label: 'CW',
    radioMode: 'CW',
    targetTab: 'cw',
    defaultFilterKhz: 0.5,
    title: 'CW — Continuous Wave Morse (700 Hz pitch, 500 Hz filter)',
  },
  {
    id: 'RTTY',
    label: 'RTTY',
    radioMode: 'RTTY',
    targetTab: 'rtty',
    defaultFilterKhz: 1.0,
    title: 'RTTY — 45.45-baud Baudot FSK (170 Hz shift)',
  },
  {
    id: 'JTTY',
    label: 'JTTY',
    radioMode: 'RTTY',
    targetTab: 'jtty',
    defaultFilterKhz: 1.0,
    title: 'JTTY — Japanese / ITA2 Teleprinter FSK',
  },
  {
    id: 'SSTV',
    label: 'SSTV',
    radioMode: 'SSTV',
    targetTab: 'sstv',
    defaultFilterKhz: 2.4,
    title: 'SSTV — Slow-Scan Television (Robot 36 / Martin M1 / Scottie S1 / PD 50)',
  },
  {
    id: 'FT8',
    label: 'FT8',
    radioMode: 'FT8',
    targetTab: 'ft8',
    defaultFilterKhz: 2.4,
    title: 'FT8 — 8-GFSK Weak-Signal Digital (6.25 Hz tone spacing)',
  },
  {
    id: 'DIGITAL',
    label: 'DIGITAL',
    radioMode: 'DIGITAL',
    targetTab: 'waterfall',
    defaultFilterKhz: 2.4,
    title: 'DIGITAL — BPSK31 Varicode (1000 Hz carrier, 31.25 baud)',
  },
];

export function getDigitalModeSwitchSpec(id: DigitalModeSwitchId): DigitalModeSwitchSpec {
  const found = DIGITAL_MODE_BUTTONS.find((item) => item.id === id);
  return found ?? DIGITAL_MODE_BUTTONS[0];
}

export function isDigitalModeSwitchId(value: string): value is DigitalModeSwitchId {
  return DIGITAL_MODE_BUTTONS.some((item) => item.id === value);
}

export type TeleprinterVariant = 'RTTY' | 'JTTY';

export function resolveActiveDigitalModeId(
  mode: RadioMode,
  activeModuleTab?: WorkspaceModuleTab,
  teleprinterVariant?: TeleprinterVariant
): DigitalModeSwitchId | null {
  if (mode === 'RTTY') {
    if (activeModuleTab === 'jtty') return 'JTTY';
    if (activeModuleTab === 'rtty') return 'RTTY';
    return teleprinterVariant === 'JTTY' ? 'JTTY' : 'RTTY';
  }
  if (mode === 'CW' || mode === 'SSTV' || mode === 'FT8' || mode === 'DIGITAL') {
    return mode;
  }
  return null;
}

export function resolveDigitalSwitchForTab(tab: WorkspaceModuleTab): DigitalModeSwitchId | null {
  switch (tab) {
    case 'cw':
      return 'CW';
    case 'rtty':
      return 'RTTY';
    case 'jtty':
      return 'JTTY';
    case 'sstv':
      return 'SSTV';
    case 'ft8':
      return 'FT8';
    default:
      return null;
  }
}

export function getDisplayModeLabel(
  mode: RadioMode,
  activeModuleTab?: WorkspaceModuleTab,
  teleprinterVariant?: TeleprinterVariant
): string {
  if (mode === 'RTTY') {
    if (activeModuleTab === 'jtty') return 'JTTY';
    if (activeModuleTab === 'rtty') return 'RTTY';
    if (teleprinterVariant === 'JTTY') return 'JTTY';
  }
  return mode;
}
