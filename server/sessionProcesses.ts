// What a dweller's conversation started (dev servers, watchers, test runs) are descendants of its `claude` process while
// it lives; once it exits they are reparented to PID 1 and can no longer be told apart. So closing a conversation takes
// the snapshot first, while `claude` is still alive, and stops them: SIGTERM, then SIGKILL after 3 s to whatever is still
// the same process (`ng serve` ignores SIGTERM). What already outlived its parent (a test run's workers after its Bash
// call was cut) is found by the mark it still carries in its environment (`orphans`). On Windows the same rows, marks
// and folders come from one snapshot of its own (windowsProcesses.ts), and a stop is immediate (TerminateProcess).
import { execFile } from 'node:child_process';
import path from 'node:path';
import { insidePath } from '../shared/paths.ts';
import { windowsSnapshot, type WindowsSnapshot } from './windowsProcesses.ts';

const WINDOWS = process.platform === 'win32';

// set on each dweller's `claude` process (its env), so the game finds it among its own children
export const CONVERSATION_MARK = 'WORK_SHELTER_CONVERSATION';

export type PsRow = { pid: number; ppid: number; command: string };

/** `ps -axwwo pid=,ppid=,command=` → rows. */
export function parsePs(out: string): PsRow[] {
  const r: PsRow[] = [];
  for (const l of out.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s(.*)$/.exec(l);
    if (m) r.push({ pid: Number(m[1]), ppid: Number(m[2]), command: m[3].trim() });
  }
  return r;
}

/** Every descendant of `root` (not `root` itself), parents before their children; never `own` nor PID 1. */
export function descendants(rows: PsRow[], root: number, own = process.pid): PsRow[] {
  const children = new Map<number, PsRow[]>();
  for (const p of rows) children.set(p.ppid, [...(children.get(p.ppid) ?? []), p]);
  const r: PsRow[] = [], queue = [root], seen = new Set([root]);
  while (queue.length) {
    for (const c of children.get(queue.shift()!) ?? []) if (!seen.has(c.pid) && c.pid !== own && c.pid > 1) { seen.add(c.pid); r.push(c); queue.push(c.pid); }
  }
  return r;
}

/** Of `own`'s direct children, the one whose environment (`ps -E`) carries the conversation's mark. */
export function markedChild(envs: string, sessionId: string): number | undefined {
  for (const [pid, id] of markedChildren(envs)) if (id === sessionId) return pid;
}
/** Every process in a `ps -E` listing that carries a conversation's mark → that conversation's id. */
export function markedChildren(envs: string): Map<number, string> {
  const r = new Map<number, string>(), prefix = `${CONVERSATION_MARK}=`;
  for (const l of envs.split('\n')) {
    const m = /^\s*(\d+)\s(.*)$/.exec(l);
    const mark = m?.[2].split(/\s+/).find(w => w.startsWith(prefix));
    if (mark && !r.has(Number(m![1]))) r.set(Number(m![1]), mark.slice(prefix.length));
  }
  return r;
}

const CLAUDE = /^(\S*\/)?claude(\s|$)/;
// on Windows its .exe (quoted when its path has spaces) or, from npm's install, node running its cli.js
const CLAUDE_WINDOWS = /^(?:"([^"]*[\\/])?claude(\.exe)?"|(\S*[\\/])?claude(\.exe)?)(\s|$)|[\\/]@anthropic-ai[\\/]claude-code[\\/]cli\.js\b/i;
/** Whether a command line is a `claude` process (never stopped as a leftover: its game may only have restarted) */
export const isClaude = (command: string, windows = WINDOWS) => (windows ? CLAUDE_WINDOWS : CLAUDE).test(command);

/** What dwellers started and outlived its parent: reparented to PID 1 and still carrying a conversation's mark in its
 *  environment (`marks`, from `ps -E`), never a `claude` nor the game's own processes (when the game itself runs with a
 *  mark, as a dweller's QA run); each with what it started under it */
export function orphans<T extends PsRow>(rows: T[], marks: Map<number, string>, own = process.pid, ownMark = process.env[CONVERSATION_MARK]): { root: T; sessionId: string; tree: T[] }[] {
  const byPid = new Map(rows.map(p => [p.pid, p]));
  return rows.filter(p => p.ppid === 1 && p.pid !== own && !!marks.get(p.pid) && marks.get(p.pid) !== ownMark && !isClaude(p.command))
    .map(root => ({ root, sessionId: marks.get(root.pid)!, tree: descendants(rows, root.pid, own).map(c => byPid.get(c.pid)!) }));
}

/** The marks of every process reparented to PID 1 (`ps -E` on them only) */
export async function orphanMarks(rows: PsRow[]): Promise<Map<number, string>> {
  const loose = rows.filter(p => p.ppid === 1).map(p => p.pid);
  return loose.length ? markedChildren(await ps(['-wwEo', 'pid=,command=', '-p', loose.join(',')])) : new Map();
}

export const ps = (args: string[]) => new Promise<string>(ok => execFile('ps', args, { maxBuffer: 32 * 1024 * 1024, timeout: 5000 }, (_e, out) => ok(String(out ?? ''))));

/** The processes the conversation's `claude` started (its descendants, if it lives) and those of them that already
 *  outlived their parent (`orphans`), now */
export async function processesOf(sessionId: string, own = process.pid): Promise<PsRow[]> {
  if (WINDOWS) return processesIn(await windowsSnapshot(), sessionId, own);
  const rows = parsePs(await ps(['-axwwo', 'pid=,ppid=,command=']));
  const left = orphans(rows, await orphanMarks(rows), own).filter(o => o.sessionId === sessionId).flatMap(o => [o.root, ...o.tree]);
  const mine = rows.filter(p => p.ppid === own).map(p => p.pid);
  const claude = mine.length ? markedChild(await ps(['-wwEo', 'pid=,command=', '-p', mine.join(',')]), sessionId) : undefined;
  return [...(claude ? descendants(rows, claude, own) : []), ...left];
}

/** processesOf on one snapshot (Windows: the marks of every process at once) */
export function processesIn(snap: Pick<WindowsSnapshot, 'rows' | 'marks'>, sessionId: string, own = process.pid): PsRow[] {
  const left = orphans(snap.rows, snap.marks, own).filter(o => o.sessionId === sessionId).flatMap(o => [o.root, ...o.tree]);
  const claude = snap.rows.find(p => p.ppid === own && snap.marks.get(p.pid) === sessionId)?.pid;
  return [...(claude ? descendants(snap.rows, claude, own) : []), ...left];
}

/** `lsof -a -d cwd -Fn -p …` → pid → its working folder */
export function parseCwds(out: string): Map<number, string> {
  const r = new Map<number, string>();
  let pid = 0;
  for (const l of out.split('\n')) {
    if (l.startsWith('p')) pid = Number(l.slice(1));
    else if (l.startsWith('n') && pid) r.set(pid, l.slice(1));
  }
  return r;
}

/** Of the processes carrying a conversation's mark (`marks`, any parent), those working inside `dir` and what they
 *  started; never a `claude` nor the game */
export function inFolder(rows: PsRow[], marks: Map<number, string>, cwds: Map<number, string>, dir: string, own = process.pid, ownMark = process.env[CONVERSATION_MARK]): PsRow[] {
  const inside = (d: string | undefined) => insidePath(d, dir);
  const picked = new Map<number, PsRow>();
  for (const p of rows) {
    if (p.pid === own || p.pid <= 1 || isClaude(p.command) || !marks.get(p.pid) || marks.get(p.pid) === ownMark || !inside(cwds.get(p.pid))) continue;
    for (const x of [p, ...descendants(rows, p.pid, own)]) picked.set(x.pid, x);
  }
  return [...picked.values()];
}

/** Stops what dwellers left working inside `dir` (a worktree about to be removed): test runs, builds, dev servers */
export async function stopInFolder(dir: string, own = process.pid): Promise<number> {
  if (WINDOWS) { const procs = inFolderWindows(await windowsSnapshot(), path.resolve(dir), own); stopProcesses(procs); return procs.length; }
  const rows = parsePs(await ps(['-axwwo', 'pid=,ppid=,command=']));
  const marks = markedChildren(await ps(['-axwwEo', 'pid=,command=']));
  const pids = [...marks.keys()].filter(p => p !== own);
  if (!pids.length) return 0;
  const cwds = parseCwds(await new Promise<string>(ok => execFile('/usr/sbin/lsof', ['-a', '-d', 'cwd', '-Fn', '-w', '-p', pids.join(',')], { maxBuffer: 8 * 1024 * 1024, timeout: 5000 }, (_e, out) => ok(String(out ?? '')))));
  const procs = inFolder(rows, marks, cwds, path.resolve(dir), own);
  stopProcesses(procs);
  return procs.length;
}

/** inFolder on Windows, where a running program's own file can't be deleted either: also what runs an executable from
 *  inside `dir` (a worktree's node_modules\.bin), as if it worked there */
export function inFolderWindows(snap: Pick<WindowsSnapshot, 'rows' | 'marks' | 'cwds' | 'exes'>, dir: string, own = process.pid): PsRow[] {
  const cwds = new Map(snap.cwds);
  for (const [pid, exe] of snap.exes) if (insidePath(exe, dir)) cwds.set(pid, path.win32.dirname(exe));
  return inFolder(snap.rows.filter(p => !isClaude(p.command, true)), snap.marks, cwds, dir, own);
}

/** SIGTERM to each; after `graceMs`, SIGKILL to those still running the same command (a reused PID is left alone). */
export function stopProcesses(procs: PsRow[], graceMs = 3000) {
  const signal = (pid: number, s: NodeJS.Signals) => { try { process.kill(pid, s); } catch {} };
  procs.forEach(p => signal(p.pid, 'SIGTERM'));
  // on Windows any signal is TerminateProcess: nothing is left to SIGKILL
  if (!procs.length || WINDOWS) return;
  setTimeout(async () => {
    const now = new Map(parsePs(await ps(['-axwwo', 'pid=,ppid=,command='])).map(p => [p.pid, p.command]));
    for (const p of procs) if (now.get(p.pid) === p.command) signal(p.pid, 'SIGKILL');
  }, graceMs).unref();
}
