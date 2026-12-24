// A worktree's cleanup without a session (request_worktree_cleanup, roomNotices.ts): the game checks the worktree when
// the tool is called (nothing uncommitted, no stash of its branch, its head on origin, no scheduled message pending for
// it, no merge or rebase halfway); what is left goes back to the caller as the tool's error. Otherwise it waits until
// every conversation in the worktree is idle and read (and, to merge, none busy in the main copy), closes them, checks
// again and then, one cleanup at a time per repo: merges the head into `local` when the repo has one (in the main copy,
// where `local` is checked out; only if it is clean and on `local`), moves untracked files to the Trash, removes the
// worktree (out of place in one step, never half-deleted: worktreeRemove.ts) and `git branch -d`. Never --force, -D,
// checkout, stash or reset, except for a checkout left half-deleted by an earlier removal cut short (`halfDeleted`: tracked
// files missing and nothing else, its branch merged or without commits), which goes with a notice: a failed check, a
// conflict (aborted with `git merge --abort`) or a failed removal falls back to the room's cleanup thread with the reason
// (and to the log). Pending cleanups survive a restart in DATOS/worktree-cleanup.json. Plan: plans/2026-12-04-cleanup-without-session.md
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import path from 'node:path';
import type { SessionSummary } from '../shared/protocol.ts';
import { t } from '../shared/language.ts';
import { leftovers, untracked, quiet, type Leftover } from './taskCleanup.ts';
import { halfDeleted, removeWorktree } from './worktreeRemove.ts';

export interface PendingCleanup { roomId: string; room: string; main: string; path: string; branch: string; head: string; local: boolean; note?: string }
type Git = (cwd: string, args: string[]) => Promise<string>;

export interface CtxWorktreeCleanup {
  git: Git;                                                      // throws if the command fails
  sessions(): SessionSummary[];
  used(): Set<string>;                                           // conversations on screen or with something typed
  close(id: string): Promise<void>;                              // closes it and waits for its process to end
  scheduledIn(roomId: string, worktree: string): number;         // scheduled messages still pending for the worktree
  trash(paths: string[]): Promise<void>;
  /** stops what dwellers left working inside the folder (processReaper.ts), before it goes */
  stopIn?(dir: string): Promise<unknown>;
  notice(text: string, level?: 'info' | 'error'): void;
  /** today's path: the cleanup thread's conversation, told why the game couldn't (`merged`: already merged into local) */
  fallback(p: PendingCleanup, reason: string, merged: boolean): Promise<void>;
  changed(): void;                                               // the rooms' worktrees changed
  gameRoot?: string;                                             // the game's own repo: its notice says restart or apply
}

const inside = (dir: string, p: string) => (path.resolve(p) + path.sep).startsWith(path.resolve(dir) + path.sep);
const dirOf = (s: SessionSummary) => s.worktree ?? s.cwd;
const busy = (s: SessionSummary) => ['starting', 'working', 'waiting'].includes(s.state);
const firstLine = (e: unknown) => String((e as Error).message ?? e).split('\n')[0].slice(0, 200);

/** A merge, rebase, cherry-pick or revert halfway in the checkout at `cwd` */
export async function operationInProgress(git: Git, cwd: string): Promise<boolean> {
  for (const f of ['MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD', 'REVERT_HEAD'])
    if (existsSync(path.resolve(cwd, (await git(cwd, ['rev-parse', '--git-path', f])).trim()))) return true;
  return false;
}

/** What would keep the worktree from going (empty: it can go), in words; `missing`: it was half-deleted and can go */
async function leftIn(git: Git, wt: string, branch: string, scheduled: number): Promise<{ left: string[]; missing: number }> {
  let what: Leftover[] = await leftovers(git, { path: wt, branch, main: false, changes: 0, advanced: 0 }, [], []);
  const missing = what.some(x => x.type === 'changes') ? await halfDeleted(git, wt) : 0;
  if (missing) what = what.filter(x => x.type !== 'changes');
  if (scheduled) what.push({ type: 'scheduled', n: scheduled });
  const out = what.map(x => 'n' in x ? t(x.type === 'changes' ? 'server.cleanupLeftChanges' : x.type === 'stash' ? 'server.cleanupLeftStash' : x.type === 'scheduled' ? 'server.cleanupLeftScheduled' : 'server.cleanupLeftCommits', { n: x.n }) : '').filter(Boolean);
  if (await operationInProgress(git, wt)) out.push(t('server.cleanupLeftOperation'));
  return { left: out, missing };
}

/** What a merge of these files into the game's own repo needs: «Restart the game» (server, electron; shared too, the
 *  server imports it) and «Apply the game's changes» (web, shared) */
export function appliesFrom(files: string[]): { restart: boolean; apply: boolean } {
  return { restart: files.some(f => /^(server|electron|shared)\//.test(f)), apply: files.some(f => /^(web|shared)\//.test(f)) };
}

export class WorktreeCleanup {
  private pending = new Map<string, PendingCleanup>();          // by the worktree's resolved path
  private running = new Set<string>();
  private queues = new Map<string, Promise<void>>();            // one cleanup at a time per main copy
  private file: string;
  constructor(dir: string, private ctx: CtxWorktreeCleanup) {
    this.file = path.join(dir, 'worktree-cleanup.json');
    try {
      if (existsSync(this.file)) for (const p of JSON.parse(readFileSync(this.file, 'utf8')) as PendingCleanup[])
        if (p && typeof p.path === 'string' && typeof p.main === 'string' && existsSync(p.path)) this.pending.set(path.resolve(p.path), p);
    } catch {}
  }
  private save() { const tmp = this.file + '.tmp'; writeFileSync(tmp, JSON.stringify([...this.pending.values()]), { mode: 0o600 }); renameSync(tmp, this.file); }

  has(worktree: string) { return this.pending.has(path.resolve(worktree)); }

  /** The tool's call: the worktree's checks now (what is left goes back to the caller), then pending until its turn ends */
  async request(p: Omit<PendingCleanup, 'head'>): Promise<{ ok: boolean; text: string }> {
    const key = path.resolve(p.path);
    if (this.pending.has(key)) return { ok: true, text: t('tool.cleanup.alreadyPending') };
    const { left } = await leftIn(this.ctx.git, p.path, p.branch, this.ctx.scheduledIn(p.roomId, p.path));
    if (left.length) return { ok: false, text: t('tool.cleanup.left', { what: left.join(', ') }) };
    const head = (await this.ctx.git(p.path, ['rev-parse', 'HEAD'])).trim();
    this.pending.set(key, { ...p, head });
    this.save();
    return { ok: true, text: t(p.local ? 'tool.cleanup.queuedLocal' : 'tool.cleanup.queued') };
  }

  /** On every conversation change and in the minute sweep: those whose conversations are all idle and read go */
  kick() {
    if (!this.pending.size) return;
    const sessions = this.ctx.sessions().filter(s => s.state !== 'closed'), used = this.ctx.used();
    for (const [key, p] of this.pending) {
      if (this.running.has(key)) continue;
      if (!existsSync(p.path)) { this.pending.delete(key); this.save(); continue; }   // removed some other way
      if (sessions.some(s => inside(p.path, dirOf(s)) && !quiet(s, used))) continue;
      // to merge into local, none busy in the main copy (its worktrees aside)
      if (p.local && sessions.some(s => inside(p.main, dirOf(s)) && !inside(path.join(p.main, '.claude', 'worktrees'), dirOf(s)) && busy(s))) continue;
      this.running.add(key);
      const previous = this.queues.get(p.main) ?? Promise.resolve();
      const next = previous.then(() => this.run(p)).catch(e => console.error(`Worktree cleanup of ${p.path}:`, firstLine(e)))
        .finally(() => { this.running.delete(key); if (this.queues.get(p.main) === next) this.queues.delete(p.main); });
      this.queues.set(p.main, next);
    }
  }

  /** Waits for every cleanup started (tests) */
  async idle() { while (this.queues.size) await Promise.all([...this.queues.values()]); }

  private done(p: PendingCleanup) { this.pending.delete(path.resolve(p.path)); this.save(); this.ctx.changed(); }
  private async fallback(p: PendingCleanup, reason: string, merged = false) {
    this.done(p);
    console.error(`Worktree cleanup of ${p.path}:`, reason);
    this.ctx.notice(t('server.wtCleanup.fellBack', { room: p.room, name: path.basename(p.path), reason }));
    await this.ctx.fallback(p, reason, merged);
  }

  private async run(p: PendingCleanup) {
    const { git } = this.ctx;
    if (!existsSync(p.path)) { this.done(p); return; }
    for (const s of this.ctx.sessions()) if (s.state !== 'closed' && inside(p.path, dirOf(s))) await this.ctx.close(s.id);
    // again: some time may have passed since the call
    const { left, missing } = await leftIn(git, p.path, p.branch, this.ctx.scheduledIn(p.roomId, p.path)).catch(e => ({ left: [firstLine(e)], missing: 0 }));
    if (left.length) return this.fallback(p, t('server.wtCleanup.left', { what: left.join(', ') }));
    const head = (await git(p.path, ['rev-parse', 'HEAD'])).trim(), short = head.slice(0, 7);
    let before = '', after = '';
    if (p.local) {
      const branch = (await git(p.main, ['symbolic-ref', '--short', '-q', 'HEAD']).catch(() => '')).trim();
      if (branch !== 'local') return this.fallback(p, t('server.wtCleanup.mainNotLocal', { branch: branch || 'HEAD' }));
      if ((await git(p.main, ['status', '--porcelain', '--untracked-files=no'])).trim() || await operationInProgress(git, p.main))
        return this.fallback(p, t('server.wtCleanup.mainDirty'));
      before = (await git(p.main, ['rev-parse', 'HEAD'])).trim();
      let onMain = false;
      for (const ref of ['refs/remotes/origin/HEAD', 'refs/remotes/origin/main']) onMain ||= await git(p.main, ['merge-base', '--is-ancestor', head, ref]).then(() => true, () => false);
      // the head's sha, not the branch's name: exactly what was checked
      try { await git(p.main, ['merge', '--no-edit', '-m', `Merge ${p.branch} (${short}, ${onMain ? 'pushed to main' : 'on origin'}) into local`, head]); }
      catch (e) {
        const error = firstLine(e);
        const clean = await git(p.main, ['merge', '--abort']).catch(() => '')
          .then(async () => !(await git(p.main, ['status', '--porcelain', '--untracked-files=no'])).trim() && !(await operationInProgress(git, p.main)))
          .catch(() => false);
        if (!clean) this.ctx.notice(t('server.wtCleanup.abortFailed', { path: p.main, error }), 'error');
        return this.fallback(p, t(clean ? 'server.wtCleanup.mergeFailed' : 'server.wtCleanup.abortFailedReason', { error }));
      }
      after = (await git(p.main, ['rev-parse', 'HEAD'])).trim();
    }
    const loose = await untracked(git, p.path);
    try {
      if (loose.length) await this.ctx.trash(loose);
      await this.ctx.stopIn?.(p.path).catch(() => {});
      await removeWorktree(git, p.main, p.path, { force: missing > 0 });
    } catch (e) { return this.fallback(p, t(p.local ? 'server.wtCleanup.removeFailedMerged' : 'server.wtCleanup.removeFailed', { error: firstLine(e) }), p.local); }
    const kept = await git(p.main, ['branch', '-d', p.branch]).then(() => false, () => true);
    const text = [t(p.local ? 'server.wtCleanup.doneLocal' : 'server.wtCleanup.done', { room: p.room, name: path.basename(p.path), branch: p.branch })];
    if (kept) text.push(t('server.wtCleanup.branchKept', { branch: p.branch }));
    if (missing) text.push(t('server.cleanupHalfDeleted', { n: missing }));
    if (loose.length) text.push(t('server.cleanupTrashed', { n: loose.length }));
    if (p.local && this.ctx.gameRoot && path.resolve(p.main) === path.resolve(this.ctx.gameRoot) && before !== after) {
      const a = appliesFrom((await git(p.main, ['diff', '--name-only', before, after]).catch(() => '')).split('\n').filter(Boolean));
      if (a.restart || a.apply) text.push(t(a.restart && a.apply ? 'server.wtCleanup.restartApply' : a.restart ? 'server.wtCleanup.restart' : 'server.wtCleanup.apply'));
    }
    this.done(p);
    this.ctx.notice(text.join(' '));
  }
}
