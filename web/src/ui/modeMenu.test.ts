import { describe, expect, it } from 'vitest';
import { capRows, capsSummary, confirmsFirst, modeChangeable, modelValue, modeRows } from './modeMenu';
import type { SessionSummary } from '@shared/protocol';

describe('permission mode picker', () => {
  it('lists every mode with the current one marked', () => {
    const rows = modeRows('auto');
    expect(rows.map(r => r.value)).toEqual(['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions']);
    expect(rows.filter(r => r.current).map(r => r.value)).toEqual(['auto']);
  });
  it('switching to plan says it is read-only until a plan is approved', () => {
    expect(modeRows('auto').find(r => r.value === 'plan')?.hint).toBe('windows.mode.planNow');
    expect(modeRows('plan').find(r => r.value === 'plan')?.hint).toBe('windows.permPlanFirstHint');
  });
  it('only switching to bypassPermissions asks first', () => {
    expect(confirmsFirst('bypassPermissions', 'auto')).toBe(true);
    expect(confirmsFirst('bypassPermissions', 'bypassPermissions')).toBe(false);
    for (const m of ['default', 'acceptEdits', 'plan', 'auto']) expect(confirmsFirst(m, 'bypassPermissions')).toBe(false);
  });
  it('a closed conversation only shows its mode', () => {
    expect(modeChangeable({ state: 'closed' })).toBe(false);
    expect(modeChangeable({ state: 'idle' })).toBe(true);
    expect(modeChangeable({ state: 'working' })).toBe(true);
  });
});

describe('capabilities chip and rows', () => {
  const base = { id: 'a', roomId: 'tienda', state: 'idle', pendingCount: 0, helpers: [], tools: 0, turns: 0 } as unknown as SessionSummary;
  it('sums up model, effort, mode and what is on', () => {
    const parts = capsSummary({ ...base, model: 'claude-opus-5-5', effort: 'high', permissionMode: 'auto', chrome: true, phone: true });
    expect(parts.map(p => p.text)).toEqual(['Opus', 'windows.caps.effortShort.high', 'windows.caps.modeShort.auto', 'windows.chrome.name', '📱']);
    expect(capsSummary({ ...base, permissionMode: 'bypassPermissions' })).toEqual([{ text: 'windows.caps.modeShort.bypassPermissions', urgent: true }]);
  });
  it('a model it does not know shows as is; no effort set, none shown', () => {
    expect(capsSummary({ ...base, model: 'claude-mystery-9' }).map(p => p.text)).toEqual(['mystery-9']);
    expect(modelValue('sonnet')).toBe('sonnet'); expect(modelValue('claude-haiku-5-5')).toBe('haiku'); expect(modelValue(undefined)).toBe('');
  });
  it('a Chrome switch waiting for the turn shows pending', () => {
    expect(capsSummary({ ...base, chrome: true, chromeNext: false }).map(p => p.text)).toEqual(['windows.caps.chipChromeNextOff']);
    expect(capRows({ ...base, state: 'working', chromeNext: true }).find(c => c.key === 'chrome')).toEqual({ key: 'chrome', on: false, next: true });
  });
  it('Chrome is not there in the Bridge; Phone waits for the trust question', () => {
    expect(capRows({ ...base, roomId: 'bridge' }).map(c => c.key)).toEqual(['phone']);
    expect(capRows({ ...base, state: 'waiting', pending: { type: 'trust' } as SessionSummary['pending'] }).find(c => c.key === 'phone')?.held).toBe('windows.caps.phoneTrust');
    expect(capRows({ ...base, state: 'closed' })).toEqual([]);
  });
  it('production reads: only with Chrome on, not switching, in a room with production hosts; urgent on the chip', () => {
    expect(capRows({ ...base, chrome: true }).map(c => c.key)).toEqual(['chrome', 'phone']);
    expect(capRows({ ...base, chrome: true }, true).map(c => c.key)).toEqual(['chrome', 'production', 'phone']);
    expect(capRows({ ...base }, true).map(c => c.key)).toEqual(['chrome', 'phone']);
    expect(capRows({ ...base, chrome: true, state: 'working', chromeNext: false }, true).map(c => c.key)).toEqual(['chrome', 'phone']);
    // left on while the room's list was emptied: still shown, to turn it off
    expect(capRows({ ...base, chrome: true, productionReads: true }).find(c => c.key === 'production')).toEqual({ key: 'production', on: true });
    expect(capsSummary({ ...base, chrome: true, productionReads: true }).at(-1)).toEqual({ text: 'windows.caps.chipProduction', urgent: true });
  });
});
