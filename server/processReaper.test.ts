import { describe, expect, it, vi } from 'vitest';
import { biggest, isRunner, reapable, Reaper } from './processReaper.ts';
import type { DwellerProcess, RunningSnapshot } from '../shared/runningThings.ts';

const proc = (pid: number, command: string, mb: number, ageS = 600, extra: Partial<DwellerProcess> = {}): DwellerProcess => ({ pid, ppid: 1, mb, ageS, command, sessionId: 's1', children: [], ...extra });
const snapOf = (p: Partial<RunningSnapshot>): RunningSnapshot => ({ at: 0, game: [], helpers: { count: 0, mb: 0 }, gameMb: 0, dwellers: [], leftovers: [], devServers: [], totalMb: 0, ...p });

describe('the reaper', () => {
  it('tells test runs and builds by their own command', () => {
    for (const c of ['node (vitest 3)', 'node /x/node_modules/vitest/vitest.mjs run', 'ng test fz-original-page-tests', 'node /x/.bin/vite build', '/x/esbuild --service=0.25', 'npm test --maxWorkers=4', 'pnpm run build:prod', 'node /x/jest/bin/jest.js'])
      expect(isRunner(c), c).toBe(true);
    for (const c of ['node /x/vite/bin/vite.js --port 5180', 'ng serve --port 4200', 'node --import tsx server/terminalHost.ts', 'node tsconfig-paths', 'npm run serve'])
      expect(isRunner(c), c).toBe(false);
  });
  it('stops a test run or build a minute after it started, whether or not its conversation lives', () => {
    const snap = snapOf({ dwellers: [proc(600, 'claude', 200)], leftovers: [proc(801, 'node (vitest 2)', 3000, 30), proc(802, 'node (vitest 3)', 3000, 90), proc(803, 'ng test x', 5000, 900, { sessionId: 's2' })] });
    expect(reapable(snap, new Map(), 0).map(l => l.pid)).toEqual([802, 803]);
  });
  it('anything else only once its conversation has had no claude for an hour; resumed, it keeps it', () => {
    const seen = new Map<string, number>();
    const server = proc(821, 'node vite --port 5180', 3000, 600, { sessionId: 's2' });
    const s = (alive: boolean) => snapOf({ dwellers: alive ? [proc(600, 'claude', 200, 60, { sessionId: 's2' })] : [], leftovers: [server] });
    expect(reapable(s(false), seen, 0)).toEqual([]);
    expect(reapable(s(false), seen, 59 * 60_000)).toEqual([]);
    expect(reapable(s(false), seen, 60 * 60_000).map(l => l.pid)).toEqual([821]);
    // resumed: never, and the clock starts again once it closes
    expect(reapable(s(true), seen, 61 * 60_000)).toEqual([]);
    expect(reapable(s(false), seen, 62 * 60_000)).toEqual([]);
  });
  it('the biggest: game, claude, each job with what it started, each leftover; only jobs and leftovers stoppable', () => {
    const snap = snapOf({
      game: [{ pid: 101, ppid: 100, mb: 2800, ageS: 1, command: 'Electron Helper (Renderer)', part: 'renderer' }],
      dwellers: [proc(600, 'claude', 250, 1, { ppid: 500, children: [
        { pid: 700, ppid: 600, mb: 2, ageS: 1, command: 'zsh -c ng serve', depth: 1 },
        { pid: 701, ppid: 700, mb: 8500, ageS: 1, command: 'ng serve', depth: 2 },
        { pid: 702, ppid: 701, mb: 4000, ageS: 1, command: 'esbuild', depth: 3 },
        { pid: 710, ppid: 600, mb: 50, ageS: 1, command: 'npm test', depth: 1 },
      ] })],
      leftovers: [proc(820, 'node (vitest 1)', 3000, 1, { children: [{ pid: 821, ppid: 820, mb: 1000, ageS: 1, command: 'x', depth: 1 }] })],
    });
    expect(biggest(snap, 4).map(b => [b.pid, Math.round(b.mb), b.stoppable])).toEqual([[700, 12502, true], [820, 4000, true], [101, 2800, false], [600, 250, false]]);
  });
  it('a sweep stops the leftovers, tells it, and raises the memory notice once per crossing', async () => {
    let snap = snapOf({ leftovers: [proc(802, 'node (vitest 3)', 3000, 90)], totalMb: 13000 });
    const stop = vi.fn(), stopped = vi.fn(), over = vi.fn();
    const r = new Reaper({ read: async () => snap, threshold: () => 8192, stopped, over }, stop);
    await r.sweep(0);
    expect(stop).toHaveBeenCalledWith([expect.objectContaining({ pid: 802 })]);
    expect(stopped).toHaveBeenCalledTimes(1);
    expect(over).toHaveBeenCalledWith(10000, 8192, []);
    snap = snapOf({ totalMb: 9000 });
    await r.sweep(1);
    expect(over).toHaveBeenCalledTimes(1);
    snap = snapOf({ totalMb: 6000 }); await r.sweep(2);
    snap = snapOf({ totalMb: 9000 }); await r.sweep(3);
    expect(over).toHaveBeenCalledTimes(2);
  });
});
