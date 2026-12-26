// Split mode and rejoin (plans/2026-12-26-shared-shelter-seats.md, «Severed» and «Rejoin»). Each shelter carries on
// alone while the other is down (closed, restarting, or just unreachable): its own conversations go on, and the other
// one's wait there, shown with their last state. While joined, the master sends its workers a roster of its
// conversations, which a worker keeps on disk (SeatCache) to show and continue while split. «Continue here» is opt-in on
// either side: a new conversation in the same room and task, its files from this computer's task worktree, else the
// task's branch fetched from origin, else a fresh worktree; its context a handover prompt (the title and last words).
// What moved is kept in a ledger and told to the other side on rejoin: the continued one belongs to the seat that ran
// it, the original is closed there unless it also went on after the move (then both stay and the Overseer is told).
import path from 'node:path';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { DownReason, ElsewhereSession, WorkerStatus } from '../shared/helpers.ts';
import type { SessionSummary, WorkOptions } from '../shared/protocol.ts';
import { taskKey, worktreeTask } from '../shared/tasks.ts';
import { slashPath } from '../shared/paths.ts';
import { t } from '../shared/language.ts';

// the roster stays well inside a frame: the newest first, the oldest dropped past it
const ROSTER_MAX = 100, ROSTER_BYTES = 40_000;
// a conversation «went on» after the move if it changed later than this past what the mover saw
const SAME_MS = 2000;

/** One conversation continued in another shelter: `seen` is its `updated` when it was moved; its repo and task, for
 *  when the original is gone on the other side (that shelter closed and didn't keep it) */
export interface Moved { from: string; to: string; at: number; seen: number; repo?: string; key?: string }

const cut = (s: string | undefined, n: number) => (s && s.length > n ? s.slice(0, n) + '…' : s || undefined);

/** The master's live conversations of its own (not its workers'), as a worker shows them while split */
export function rosterOf(list: SessionSummary[], roomOf: (roomId: string) => { repo?: string; room?: string }): ElsewhereSession[] {
  const out = list.filter(s => !s.machine && s.state !== 'closed').sort((a, b) => b.updated - a.updated).slice(0, ROSTER_MAX).map((s): ElsewhereSession => {
    const r = roomOf(s.roomId), worktree = s.worktree ? path.basename(s.worktree) : undefined;
    return { id: s.id, title: cut(s.title, 200), state: s.state, updated: s.updated, repo: r.repo, room: cut(r.room, 80), worktree, key: worktree ? taskKey(worktreeTask({ path: worktree })) : undefined, last: cut(s.lastText, 600) };
  });
  while (out.length > 1 && Buffer.byteLength(JSON.stringify(out)) > ROSTER_BYTES) out.pop();
  return out;
}

const sessionList = (v: unknown): ElsewhereSession[] => (Array.isArray(v) ? v : []).flatMap((s: any) => (s && typeof s.id === 'string' && typeof s.state === 'string' && Number.isFinite(s.updated) ? [{
  id: s.id, title: str(s.title, 200), state: s.state, updated: s.updated, repo: typeof s.repo === 'string' && /^[\w.-]+\/[\w.-]+$/.test(s.repo) ? s.repo : undefined,
  room: str(s.room, 80), worktree: typeof s.worktree === 'string' && /^[\w.-]{1,80}$/.test(s.worktree) ? s.worktree : undefined, key: str(s.key, 80), last: str(s.last, 600),
}] : [])).slice(0, ROSTER_MAX);
const str = (v: unknown, n: number) => (typeof v === 'string' ? cut(v, n) : undefined);
export const movedList = (v: unknown): Moved[] => (Array.isArray(v) ? v : []).flatMap((m: any) => (m && typeof m.from === 'string' && typeof m.to === 'string' && m.from.length <= 64 && m.to.length <= 64 ? [{ from: m.from, to: m.to, at: Number(m.at) || 0, seen: Number(m.seen) || 0, ...typeof m.repo === 'string' && /^[\w.-]+\/[\w.-]+$/.test(m.repo) ? { repo: m.repo } : {}, ...typeof m.key === 'string' && m.key.length <= 80 ? { key: m.key } : {} }] : [])).slice(0, 200);

/** Did the original go on after it was moved (both ran): then it is not closed, and the Overseer is told */
export const wentOn = (updated: number, seen: number) => updated > seen + SAME_MS;

/** A worker's memory of its master (DATOS/seat-cache.json): its conversations as last seen, when and why it split, and
 *  what was continued here meanwhile (told to the master on rejoin) */
export class SeatCache {
  private c: { master?: string; roster: ElsewhereSession[]; since?: number; reason?: DownReason; moved: Moved[]; owned: string[] } = { roster: [], moved: [], owned: [] };
  constructor(private file: string) {
    try {
      const j = JSON.parse(readFileSync(file, 'utf8'));
      this.c = { master: typeof j.master === 'string' ? j.master : undefined, roster: sessionList(j.roster), since: Number(j.since) || undefined, reason: reasonOf(j.reason), moved: movedList(j.moved), owned: (Array.isArray(j.owned) ? j.owned : []).filter((x: unknown): x is string => typeof x === 'string' && x.length <= 64).slice(-2000) };
    } catch { /* none yet */ }
  }
  private save() {
    mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    writeFileSync(this.file + '.tmp', JSON.stringify(this.c), { mode: 0o600 });
    renameSync(this.file + '.tmp', this.file);
  }
  joined(master: string) { this.c.master = master; this.c.since = undefined; this.c.reason = undefined; this.save(); }
  roster(list: unknown) { this.c.roster = sessionList(list); this.save(); }
  split(reason: DownReason) { this.c.since ??= Date.now(); this.c.reason = reason; this.save(); }
  waiting(id: string) { return this.c.roster.find(s => s.id === id); }
  /** One of the master's continued here: it leaves the waiting list, and the master hears it on rejoin */
  moved(m: Moved) { this.c.roster = this.c.roster.filter(s => s.id !== m.from); this.c.moved.push(m); this.save(); }
  get pending() { return this.c.moved; }
  /** The master's conversations on this worker (HelperLink's owned set), across restarts */
  get owned() { return this.c.owned; }
  setOwned(ids: string[]) { this.c.owned = ids.slice(-2000); this.save(); }
  /** The master took them (its welcome) */
  told() { if (!this.c.moved.length) return; this.c.moved = []; this.save(); }
  status(connected: boolean, master?: string): WorkerStatus {
    const base = { master: master ?? this.c.master ?? '?', connected };
    return connected ? { ...base, waiting: [] } : { ...base, since: this.c.since, reason: this.c.reason ?? 'unreachable', waiting: this.c.roster };
  }
}
export const reasonOf = (v: unknown): DownReason | undefined => (v === 'closed' || v === 'restarting' || v === 'unreachable' ? v : undefined);

/** A task's worktree in a clone (.claude/worktrees/<name> carrying its key), if any */
export function taskWorktreeHere(clone: string, key: string): string | undefined {
  const dir = path.join(clone, '.claude', 'worktrees');
  let names: string[] = [];
  try { names = readdirSync(dir); } catch { return undefined; }
  const n = names.find(x => worktreeTask({ path: x }) === key);
  return n ? slashPath(path.join(dir, n)) : undefined;
}

type Git = (cwd: string, args: string[]) => Promise<string>;
const gitIn: Git = (cwd, args) => new Promise((ok, ko) => execFile('git', args, { cwd, timeout: 30_000, windowsHide: true }, (e, out, err) => (e ? ko(new Error(String(err || e.message).trim())) : ok(String(out)))));

/** Where a continued conversation's files come from: this computer's task worktree, else its branch fetched from origin
 *  into one, else a fresh worktree of the same name ('main': it worked in the main copy) */
export type FilesFrom = 'local' | 'fetched' | 'kept' | 'fresh' | 'main';
export async function filesFor(clone: string, s: { worktree?: string; key?: string }, git: Git = gitIn): Promise<{ options: WorkOptions; from: FilesFrom; branch?: string }> {
  if (!s.worktree) return { options: {}, from: 'main' };
  const dir = path.join(clone, '.claude', 'worktrees', s.worktree);
  const here = (s.key ? taskWorktreeHere(clone, s.key) : undefined) ?? (existsSync(dir) ? slashPath(dir) : undefined);
  if (here) return { options: { cwd: here }, from: 'local' };
  const heads = (await git(clone, ['ls-remote', '--heads', 'origin']).catch(() => '')).split('\n').map(l => l.split('\t')[1]?.replace(/^refs\/heads\//, '')).filter((h): h is string => !!h);
  // its own branch name, else one with the task's key as a whole word (ABC-7 is not ABC-70, «seats» not «seatsy»)
  const word = s.key ? new RegExp(`(^|[^a-z0-9])${s.key.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`) : undefined;
  const branch = heads.find(h => h === `worktree-${s.worktree}`) ?? (word ? heads.find(h => word.test(h.toLowerCase())) : undefined);
  if (branch) {
    try {
      await git(clone, ['fetch', 'origin', branch]);
      const mine = await git(clone, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).then(() => true, () => false);
      // a local branch of that name behind origin is brought up to it; one with commits of its own is kept as it is
      let from: FilesFrom = 'fetched';
      if (mine) {
        const behind = await git(clone, ['merge-base', '--is-ancestor', `refs/heads/${branch}`, `origin/${branch}`]).then(() => true, () => false);
        if (behind) await git(clone, ['branch', '-f', branch, `origin/${branch}`]); else from = 'kept';
      }
      await git(clone, mine ? ['worktree', 'add', dir, branch] : ['worktree', 'add', '--track', '-b', branch, dir, `origin/${branch}`]);
      return { options: { cwd: slashPath(dir) }, from, branch };
    } catch { /* a fresh one below */ }
  }
  return { options: { worktree: s.worktree }, from: 'fresh' };
}

/** The first message of a conversation continued here: what it was, where it ran, what came with it and what didn't */
export function handover(s: { title?: string; last?: string }, o: { from: string; why: DownReason; files: FilesFrom; branch?: string }): string {
  const files = t(`seats.files.${o.files}`, { from: o.from, branch: o.branch ?? '' });
  return t('seats.handover', { from: o.from, why: t(`seats.why.${o.why}`), title: s.title || '—', files, last: s.last || '—' });
}
