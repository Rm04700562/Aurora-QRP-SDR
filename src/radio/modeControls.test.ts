import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BANDS } from './physics';
import {
  DIGITAL_MODE_BUTTONS,
  VOICE_MODE_BUTTONS,
  getDigitalModeSwitchSpec,
  getDisplayModeLabel,
  isDigitalModeSwitchId,
  resolveActiveDigitalModeId,
  resolveDigitalSwitchForTab,
} from './modeControls';

describe('modeControls — separated Band, Voice, and Digital Mode switch banks', () => {
  it('exposes individual switch buttons for all 6 digital modes', () => {
    const ids = DIGITAL_MODE_BUTTONS.map((m) => m.id);
    assert.deepEqual(ids, ['CW', 'RTTY', 'JTTY', 'SSTV', 'FT8', 'DIGITAL']);
  });

  it('keeps Voice modes, Digital modes, and Band selector IDs completely disjoint', () => {
    const bandIds = new Set<string>(BANDS.map((b) => b.id));
    const voiceIds = new Set<string>(VOICE_MODE_BUTTONS.map((v) => v.id));
    const digitalIds = new Set<string>(DIGITAL_MODE_BUTTONS.map((d) => d.id));

    for (const id of digitalIds) {
      assert.equal(bandIds.has(id), false, `Digital mode ${id} must not appear in Band selector`);
      assert.equal(voiceIds.has(id), false, `Digital mode ${id} must not appear in Voice modes`);
    }
    for (const id of voiceIds) {
      assert.equal(bandIds.has(id), false, `Voice mode ${id} must not appear in Band selector`);
    }
  });

  it('resolves active digital switch accurately including RTTY vs JTTY and FT8 vs DIGITAL', () => {
    assert.equal(resolveActiveDigitalModeId('CW', 'cw'), 'CW');
    assert.equal(resolveActiveDigitalModeId('RTTY', 'rtty'), 'RTTY');
    assert.equal(resolveActiveDigitalModeId('RTTY', 'waterfall'), 'RTTY');
    assert.equal(resolveActiveDigitalModeId('RTTY', 'jtty'), 'JTTY');
    assert.equal(resolveActiveDigitalModeId('SSTV', 'sstv'), 'SSTV');
    assert.equal(resolveActiveDigitalModeId('FT8', 'ft8'), 'FT8');
    assert.equal(resolveActiveDigitalModeId('DIGITAL', 'waterfall'), 'DIGITAL');
    assert.equal(resolveActiveDigitalModeId('USB', 'waterfall'), null);
    assert.equal(resolveActiveDigitalModeId('LSB', 'rtty'), null);
  });

  it('maps digital workspace tabs to their digital mode switch without altering mode on non-digital tabs', () => {
    assert.equal(resolveDigitalSwitchForTab('cw'), 'CW');
    assert.equal(resolveDigitalSwitchForTab('rtty'), 'RTTY');
    assert.equal(resolveDigitalSwitchForTab('jtty'), 'JTTY');
    assert.equal(resolveDigitalSwitchForTab('sstv'), 'SSTV');
    assert.equal(resolveDigitalSwitchForTab('ft8'), 'FT8');
    assert.equal(resolveDigitalSwitchForTab('waterfall'), null);
    assert.equal(resolveDigitalSwitchForTab('cluster'), null);
    assert.equal(resolveDigitalSwitchForTab('propmap'), null);
  });

  it('provides accurate spec lookup and display label for JTTY', () => {
    const jtty = getDigitalModeSwitchSpec('JTTY');
    assert.equal(jtty.radioMode, 'RTTY');
    assert.equal(jtty.targetTab, 'jtty');
    assert.equal(isDigitalModeSwitchId('JTTY'), true);
    assert.equal(isDigitalModeSwitchId('USB'), false);
    assert.equal(getDisplayModeLabel('RTTY', 'jtty'), 'JTTY');
    assert.equal(getDisplayModeLabel('RTTY', 'rtty'), 'RTTY');
    assert.equal(getDisplayModeLabel('DIGITAL', 'waterfall'), 'DIGITAL');
  });
});
