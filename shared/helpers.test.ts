// Where a new conversation goes by default (autoPlace in shared/helpers.ts)
import { describe, expect, it } from 'vitest';
import { autoPlace, type HelperInfo, type HelpersStatus } from './helpers.ts';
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
