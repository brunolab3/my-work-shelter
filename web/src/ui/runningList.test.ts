import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatAge, groupKey, groupRows, groupTree, pollWhileOpen, shortCommand } from './runningList';

describe('the running-things popover', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  it('reads the processes only while open: at once, then every few seconds after each answer; nothing once closed', async () => {
    const read = vi.fn(() => Promise.resolve());
    const p = pollWhileOpen(read, 4000);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(read).not.toHaveBeenCalled();
    p.open();
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(8_100);
    expect(read).toHaveBeenCalledTimes(3);
    p.close();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledTimes(3);
  });
  it('an answer arriving after closing and reopening does not start a second loop', async () => {
    let answer!: () => void;
    const read = vi.fn(() => new Promise<void>(ok => { answer = ok; }));
    const p = pollWhileOpen(read, 4000);
    p.open(); const first = answer; p.close(); p.open();
    first(); answer();
    await vi.advanceTimersByTimeAsync(4_100);
    expect(read).toHaveBeenCalledTimes(3);
  });
  it('names processes and their age', () => {
    expect(shortCommand('/A/work-shelter.app/Contents/Frameworks/Electron Helper (Renderer).app/Contents/MacOS/Electron Helper (Renderer) --type=renderer')).toBe('Electron Helper (Renderer)');
    expect(shortCommand('/opt/homebrew/bin/node ng serve --port 4200')).toBe('node ng serve --port 4200');
    expect([formatAge(45), formatAge(720), formatAge(3 * 3600 + 300), formatAge(2 * 86400 + 3 * 3600)]).toEqual(['45 s', '12 min', '3 h 5 min', '2 d 3 h']);
  });
});

describe('grouping the running processes', () => {
  const p = (pid: number, command: string, mb: number, ageS = 60, ppid = 1) => ({ pid, ppid, command, mb, ageS });
  it('the group key drops the instance number', () => {
    expect(groupKey('/opt/homebrew/bin/node (vitest 13)')).toBe('node (vitest)');
    expect(groupKey('node (vitest)')).toBe('node (vitest)');
    expect(groupKey('node ng serve --port 4200')).toBe('node ng serve --port 4200');
  });
  it('groups the vitest workers in one row with their count, summed memory and oldest age, sorted by memory', () => {
    const workers = Array.from({ length: 13 }, (_, i) => p(10 + i, `node (vitest ${i + 1})`, 90, 30 + i));
    const groups = groupRows([p(1, 'node vitest run', 400), ...workers, p(2, 'zsh', 5)]);
    expect(groups.map(g => [g.key, g.count, g.mb])).toEqual([['node (vitest)', 13, 1170], ['node vitest run', 1, 400], ['zsh', 1, 5]]);
    expect(groups[0].ageS).toBe(42);
    expect(groups[0].members).toHaveLength(13);
  });
  it('a single process is not a group', () => {
    expect(groupRows([p(1, 'node ng serve --port 4200', 300)]).map(g => g.count)).toEqual([1]);
  });
  it('a tree groups siblings and keeps what each member started', () => {
    const tree = groupTree([p(2, 'node vitest run', 400, 60, 1), p(3, 'node (vitest 1)', 90, 60, 2), p(4, 'node (vitest 2)', 90, 60, 2), p(5, 'esbuild', 20, 60, 3)]);
    expect(tree).toHaveLength(1);
    const [workers] = tree[0].inside[0];
    expect([workers.group.key, workers.group.count, workers.group.mb]).toEqual(['node (vitest)', 2, 180]);
    expect(workers.inside.map(l => l.map(e => e.group.key))).toEqual([['esbuild'], []]);
  });
});
