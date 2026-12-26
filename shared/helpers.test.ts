// Where a new conversation goes by default (autoPlace in shared/helpers.ts)
import { describe, expect, it } from 'vitest';
import { autoPick, autoPlace, windowsUse, type HelperInfo, type HelpersStatus } from './helpers.ts';
import type { PlanLimits } from './planLimits.ts';

const used = (n: number): PlanLimits => ({ five_hour: { status: 'allowed', utilization: n, resetsAt: null, updated: 1 } });
const helper = (id: string, o: Partial<HelperInfo> = {}): HelperInfo => ({ id, name: id, added: 1, connected: true, repos: ['acme/app'], reserve: 20, conversations: 0, ...o });
const status = (helpers: HelperInfo[], masterReserve = 20): HelpersStatus => ({ listening: true, port: 3780, master: 'Mac', masterReserve, helpers });

describe('autoPlace', () => {
  it('the machine with the most plan left after its reserve; the master wins a tie', () => {
    expect(autoPlace(status([helper('a', { usage: used(30) })]), 'acme/app', used(70))).toBe('a');
    expect(autoPlace(status([helper('a', { usage: used(70) })]), 'acme/app', used(30))).toBe('');
    expect(autoPlace(status([helper('a', { usage: used(40) })]), 'acme/app', used(40))).toBe('');
    // a bigger reserve leaves less room
    expect(autoPlace(status([helper('a', { usage: used(30), reserve: 60 })]), 'acme/app', used(50))).toBe('');
  });
  it('only connected helpers with a clone; unknown usage counts as half; then memory, then fewer conversations', () => {
    expect(autoPlace(status([helper('a', { usage: used(0), connected: false }), helper('b', { usage: used(0), repos: ['acme/other'] })]), 'acme/app', used(90))).toBe('');
    expect(autoPlace(status([helper('a')]), 'acme/app', used(60))).toBe('a');
    expect(autoPlace(status([helper('a')]), 'acme/app', used(40))).toBe('');
    const tie = [helper('a', { usage: used(10), memory: { free: 2, total: 8 } }), helper('b', { usage: used(10), memory: { free: 6, total: 8 } })];
    expect(autoPlace(status(tie), 'acme/app', used(90))).toBe('b');
    const tie2 = [helper('a', { usage: used(10), conversations: 3 }), helper('b', { usage: used(10), conversations: 1 })];
    expect(autoPlace(status(tie2), 'acme/app', used(90))).toBe('b');
  });
});

describe('autoPick: both plan windows', () => {
  const both = (five: number, week: number, o: { weekReset?: number } = {}): PlanLimits => ({
    five_hour: { status: 'allowed', utilization: five, resetsAt: null, updated: 1 },
    seven_day: { status: 'allowed', utilization: week, resetsAt: o.weekReset ?? null, updated: 1 },
  });
  it('the stricter window decides: low 5-hour use with a near-full week loses', () => {
    const p = autoPick(status([helper('a', { usage: both(5, 85) })]), 'acme/app', both(40, 30));
    expect(p).toMatchObject({ id: '', window: 'five_hour', left: 40, by: 'usage' });
    expect(autoPick(status([helper('a', { usage: both(20, 10) })]), 'acme/app', both(10, 70))).toMatchObject({ id: 'a', window: 'five_hour', left: 60 });
  });
  it('a window past its reset counts as empty', () => {
    expect(autoPlace(status([helper('a', { usage: both(10, 95, { weekReset: 1000 }) })]), 'acme/app', both(30, 30), 2000)).toBe('a');
  });
  it('a missing weekly window counts as half, so it cannot win on it; the two together break a tie', () => {
    expect(autoPlace(status([helper('a', { usage: used(5) })]), 'acme/app', both(10, 40))).toBe('');
    expect(autoPick(status([helper('a', { usage: both(30, 40) }), helper('b', { usage: both(10, 40) })]), 'acme/app', both(90, 90))).toMatchObject({ id: 'b', by: 'usage' });
  });
  it('says why: memory, fewer conversations, a tie kept on the master', () => {
    const m = { usage: both(10, 10) };
    expect(autoPick(status([helper('a', { ...m, memory: { free: 2, total: 8 } }), helper('b', { ...m, memory: { free: 6, total: 8 } })]), 'acme/app', both(90, 90)).by).toBe('memory');
    expect(autoPick(status([helper('a', { ...m, conversations: 3 }), helper('b', { ...m, conversations: 1 })]), 'acme/app', both(90, 90)).by).toBe('conversations');
    expect(autoPick(status([helper('a', m)]), 'acme/app', both(10, 10))).toMatchObject({ id: '', by: 'tie' });
  });
  it('windowsUse: the 5-hour and weekly use as the connect screen shows them', () => {
    expect(windowsUse(both(12, 34))).toEqual({ fiveHour: 12, week: 34 });
    expect(windowsUse(undefined)).toEqual({ fiveHour: undefined, week: undefined });
  });
});
