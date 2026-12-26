// The Windows process snapshot (windowsProcesses.ts) read as macOS rows, with the reaper's and stopInFolder's own
// functions on it; the C# itself runs only on Windows (it compiles with mono's C# 5 compiler, see the commit)
import { describe, expect, it } from 'vitest';
import { parseWindowsSnapshot, type WinProcess } from './windowsProcesses.ts';
import { inFolderWindows, isClaude, orphans, processesIn } from './sessionProcesses.ts';
import { appPid, dwellersOf, groupRunning } from './runningThings.ts';
import { reapable } from './processReaper.ts';

const NOW = 1_800_000_000_000;
const proc = (pid: number, ppid: number, createdAgoS: number, x: Partial<WinProcess> = {}): WinProcess =>
  ({ pid, ppid, created: NOW - createdAgoS * 1000, mb: 10, name: 'node.exe', exe: 'C:\\Program Files\\nodejs\\node.exe', command: `node p${pid}`, cwd: 'C:\\Users\\ana\\', mark: null, ...x });
const CLAUDE = '"C:\\Users\\ana\\.local\\bin\\claude.exe" --output-format stream-json';
const WT = 'C:\\Users\\ana\\repo\\.claude\\worktrees\\x';
const PROCS: WinProcess[] = [
  proc(4, 0, 9999, { name: 'System', exe: null, command: null, cwd: null }),
  proc(1200, 900, 5000, { name: 'explorer.exe', exe: 'C:\\Windows\\explorer.exe', command: 'C:\\Windows\\explorer.exe' }),
  proc(3000, 1200, 4000, { name: 'work-shelter.exe', exe: 'C:\\Program Files\\work-shelter\\work-shelter.exe', command: '"C:\\Program Files\\work-shelter\\work-shelter.exe"' }),
  proc(3100, 3000, 3900, { command: 'node server/main.ts' }),
  // a dweller's claude, its shell and a dev server running from the worktree's node_modules
  proc(3200, 3100, 600, { name: 'claude.exe', command: CLAUDE, mark: 's1', cwd: `${WT}\\` }),
  proc(3300, 3200, 500, { name: 'bash.exe', command: 'bash -c "npm run dev"', mark: 's1', cwd: 'C:\\Users\\ana\\' }),
  proc(3400, 3300, 490, { exe: `${WT}\\node_modules\\@esbuild\\win32-x64\\esbuild.exe`, command: 'esbuild --service', mark: 's1' }),
  // what a closed conversation left: its parent (8000) is gone
  proc(4000, 8000, 300, { command: 'node node_modules/vitest/vitest.mjs run', mark: 's2', cwd: `${WT}\\packages\\a\\` }),
  proc(4100, 4000, 290, { command: 'node (vitest 1)', mark: 's2' }),
  // its parent's PID (1200) now belongs to explorer, which started before it… and a PID reused by a newer process
  proc(4200, 3150, 200, { command: 'ng serve', mark: 's2' }),
  proc(3150, 1200, 10, { command: 'notepad.exe' }),
  // another account's service, listening
  proc(900, 4, 9000, { name: 'svchost.exe', exe: null, command: null, cwd: null }),
];
const JSON_SNAP = JSON.stringify({ procs: PROCS, listen: [[3400, 5173], [3400, 5173], [900, 135], [4200, 4200]] });

describe('the Windows process snapshot', () => {
  const snap = parseWindowsSnapshot(JSON_SNAP, NOW);
  const row = (pid: number) => snap.rows.find(p => p.pid === pid)!;

  it('gives an orphan parent 1, as macOS would: its parent gone, or its PID now a newer process\'s', () => {
    expect(row(4000).ppid).toBe(1);
    expect(row(4200).ppid).toBe(1);
    expect(row(4100).ppid).toBe(4000);
    expect(row(3200).ppid).toBe(3100);
    expect(row(900).ppid).toBe(1);
  });
  it('reads ages, marks, folders without the trailing backslash and the image of what it could not open', () => {
    expect(row(3200).ageS).toBe(600);
    expect(snap.marks.get(3200)).toBe('s1');
    expect(snap.marks.has(3150)).toBe(false);
    expect(snap.cwds.get(3200)).toBe(WT);
    expect(row(900).command).toBe('[svchost.exe]');
    expect(snap.listeners.get(3400)).toEqual([5173]);
  });
  it('finds what a conversation started and what it left behind, with the same functions as on macOS', () => {
    expect(processesIn(snap, 's1', 3100).map(p => p.pid)).toEqual([3300, 3400]);
    expect(processesIn(snap, 's2', 3100).map(p => p.pid)).toEqual([4000, 4100, 4200]);
    expect(orphans(snap.rows, snap.marks, 3100).map(o => o.root.pid)).toEqual([4000, 4200]);
  });
  it('stops in a worktree what works there and what runs an executable from inside it, never claude', () => {
    expect(inFolderWindows(snap, WT, 3100).map(p => p.pid).sort()).toEqual([3400, 4000, 4100]);
    expect(inFolderWindows(snap, WT.toLowerCase(), 3100).map(p => p.pid).sort()).toEqual([3400, 4000, 4100]);
  });
  it('groups the chip: dwellers, leftovers, dev servers but no system listener, and reaps the test run', () => {
    const dwellers = dwellersOf(snap.rows, 3100, snap.marks);
    expect([...dwellers]).toEqual([[3200, 's1']]);
    const orphanMarks = new Map([...snap.marks].filter(([pid]) => row(pid).ppid === 1));
    const g = groupRunning(snap.rows, snap.listeners, { server: 3100, app: appPid(snap.rows, 3100, true, true), dwellers, orphanMarks, windows: true }, NOW);
    expect(g.dwellers.map(d => [d.pid, d.children.map(c => c.pid)])).toEqual([[3200, [3300, 3400]]]);
    expect(g.leftovers.map(l => l.pid).sort()).toEqual([4000, 4200]);
    expect(g.devServers.map(d => d.pid).sort()).toEqual([3400, 4200]);
    expect(g.game.map(p => [p.pid, p.part])).toContainEqual([3000, 'main']);
    expect(reapable(g, new Map(), NOW).map(l => l.pid)).toEqual([4000]);
  });
  it('the app is the topmost ancestor below Windows\' own programs', () => {
    expect(appPid(snap.rows, 3100, true, true)).toBe(3000);
    expect(appPid(snap.rows, 3100, true, false)).toBeUndefined();
  });
});

describe('a claude process on Windows', () => {
  it('by its .exe, quoted or not, or npm\'s cli.js under node', () => {
    expect(isClaude(CLAUDE, true)).toBe(true);
    expect(isClaude('C:\\Users\\ana\\.local\\bin\\claude.exe -p hi', true)).toBe(true);
    expect(isClaude('claude --resume=a', true)).toBe(true);
    expect(isClaude('"C:\\Program Files\\nodejs\\node.exe" C:\\Users\\ana\\AppData\\Roaming\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js -p', true)).toBe(true);
    expect(isClaude('vim C:\\repos\\claude test.txt', true)).toBe(false);
    expect(isClaude('node C:\\repos\\claude\\x.js', true)).toBe(false);
  });
  it('macOS keeps its own rule', () => {
    expect(isClaude('/opt/homebrew/bin/claude --resume=a', false)).toBe(true);
    expect(isClaude('C:\\Users\\ana\\.local\\bin\\claude.exe -p hi', false)).toBe(false);
  });
});
