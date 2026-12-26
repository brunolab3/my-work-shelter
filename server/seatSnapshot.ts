// A conversation's work, copied with it (plans/2026-12-27-seats-copies-and-rooms.md, Part 1): its branch's commits
// that aren't on origin and its uncommitted changes, as one git bundle the other seats keep beside its transcript
// (server/seatCopies.ts, file `b`). The uncommitted changes become a snapshot commit made with a throwaway index (the
// worktree's own index, stash and branches are never touched; a transient ref names it for the bundle and is deleted
// at once); untracked files follow the repo's ignores and any over 10 MB is left out and listed. On another seat,
// «Continue here» verifies the bundle against its clone, fetches it under refs/shelter-copies/<session>/ only, makes the
// task's worktree at the copied head (beside an existing one, never over it) and puts the uncommitted changes back as
// uncommitted.
import path from 'node:path';
import os from 'node:os';
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { slashPath } from '../shared/paths.ts';

/** What a copy says of its worktree */
export interface Work {
  head: string;
  branch?: string;
  // the snapshot commit (head plus the uncommitted changes), if there were any
  snap?: string;
  // a bundle was made (commits not on origin, or a snapshot); else everything is on origin at `head`
  bundled: boolean;
  at: number;
  // untracked files left out (too big)
  skipped?: string[];
}

export const BUNDLE_MAX = 100 * 1024 * 1024;
const FILE_MAX = 10 * 1024 * 1024;
const ID = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
// the snapshot commit's author: not the user's (it is never pushed, and the user may have no git identity here)
const SNAP_ENV = { GIT_AUTHOR_NAME: 'work-shelter', GIT_AUTHOR_EMAIL: 'snapshot@work-shelter.invalid', GIT_COMMITTER_NAME: 'work-shelter', GIT_COMMITTER_EMAIL: 'snapshot@work-shelter.invalid' };

type Git = (cwd: string, args: string[], env?: Record<string, string>) => Promise<string>;
const gitIn: Git = (cwd, args, env) => new Promise((ok, ko) => execFile('git', args, { cwd, timeout: 120_000, maxBuffer: 64 * 1024 * 1024, windowsHide: true, env: { ...process.env, ...env } }, (e, out, err) => (e ? ko(new Error(String(err || e.message).trim())) : ok(String(out)))));

/** The worktree's work now, bundled into `out` when anything of it isn't on origin; undefined if it isn't a git worktree */
export async function takeSnapshot(worktree: string, out: string, sid: string, git: Git = gitIn, now = Date.now()): Promise<Work | undefined> {
  const head = (await git(worktree, ['rev-parse', 'HEAD']).catch(() => '')).trim();
  if (!ID.test(head)) return undefined;
  const branch = (await git(worktree, ['symbolic-ref', '--short', '-q', 'HEAD']).catch(() => '')).trim() || undefined;
  // the uncommitted changes, through an index of its own
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'ws-snap-'));
  // (no hooks for these: nothing is committed to a branch, and the user's index hooks would run on every turn)
  const env = { GIT_INDEX_FILE: path.join(tmp, 'index'), GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: path.join(tmp, 'no-hooks'), ...SNAP_ENV };
  let snap: string | undefined;
  const skipped: string[] = [];
  try {
    await git(worktree, ['read-tree', 'HEAD'], env);
    const untracked = (await git(worktree, ['ls-files', '--others', '--exclude-standard', '-z'])).split('\0').filter(Boolean);
    for (const f of untracked) { try { if (statSync(path.join(worktree, f)).size > FILE_MAX) skipped.push(f); } catch { /* gone meanwhile */ } }
    await git(worktree, ['add', '-A', '--', '.', ...skipped.map(f => `:(exclude,literal)${f}`)], env);
    const tree = (await git(worktree, ['write-tree'], env)).trim();
    const base = (await git(worktree, ['rev-parse', 'HEAD^{tree}'])).trim();
    if (tree !== base) snap = (await git(worktree, ['commit-tree', tree, '-p', head, '-m', `work-shelter snapshot of ${sid}`], env)).trim();
  } finally { rmSync(tmp, { recursive: true, force: true }); }
  // what isn't on origin: the bundle (none if it would be empty)
  const tip = snap ?? head;
  const count = Number((await git(worktree, ['rev-list', '--count', tip, '--not', '--remotes=origin']).catch(() => '1')).trim()) || 0;
  rmSync(out, { force: true });
  let bundled = false;
  if (count > 0) {
    const ref = `refs/shelter-copies/out/${sid}`;
    try {
      await git(worktree, ['update-ref', ref, tip]);
      mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 });
      await git(worktree, ['bundle', 'create', '--quiet', out, ref, '--not', '--remotes=origin']);
      bundled = existsSync(out) && statSync(out).size <= BUNDLE_MAX;
      if (!bundled) rmSync(out, { force: true });
    } finally { await git(worktree, ['update-ref', '-d', ref]).catch(() => {}); }
  }
  return { head, branch, snap, bundled, at: now, ...skipped.length ? { skipped: skipped.slice(0, 50) } : {} };
}

/** A copy's Work, as received: checked field by field */
export function workOf(v: any): Work | undefined {
  if (!v || typeof v !== 'object' || typeof v.head !== 'string' || !ID.test(v.head)) return undefined;
  return {
    head: v.head, branch: typeof v.branch === 'string' && /^[\w./-]{1,200}$/.test(v.branch) && !v.branch.includes('..') ? v.branch : undefined,
    snap: typeof v.snap === 'string' && ID.test(v.snap) ? v.snap : undefined, bundled: v.bundled === true, at: Number(v.at) || 0,
    skipped: Array.isArray(v.skipped) ? v.skipped.filter((x: unknown): x is string => typeof x === 'string').slice(0, 50) : undefined,
  };
}

/** Where a continued conversation's files come from, when its copy brought its work */
export type RestoredFrom = 'copy' | 'copy-beside';

/** The copied work as a worktree of this seat's clone: `.claude/worktrees/<name>` at the copied head with the uncommitted
 *  changes back as uncommitted, or `<name>-from-<seat>` beside a worktree the task already has here */
export async function restoreWork(clone: string, o: { sid: string; name: string; seat: string; work: Work; bundle?: string }, git: Git = gitIn): Promise<{ cwd: string; from: RestoredFrom; branch: string }> {
  const ns = `refs/shelter-copies/${o.sid}`;
  try {
    if (o.work.bundled) {
      if (!o.bundle || !existsSync(o.bundle)) throw new Error('the bundle is missing');
      // its prerequisites are origin's: fetched first if this clone is behind
      if (!(await git(clone, ['bundle', 'verify', '--quiet', o.bundle]).then(() => true, () => false))) {
        await git(clone, ['fetch', '--quiet', 'origin']).catch(() => {});
        await git(clone, ['bundle', 'verify', '--quiet', o.bundle]);
      }
      await git(clone, ['fetch', '--quiet', '--no-tags', o.bundle, `refs/shelter-copies/out/*:${ns}/*`]);
    } else if (!(await git(clone, ['cat-file', '-e', `${o.work.head}^{commit}`]).then(() => true, () => false))) {
      await git(clone, ['fetch', '--quiet', 'origin']);
    }
    const root = path.join(clone, '.claude', 'worktrees');
    const safe = (s: string) => s.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'seat';
    const taken = (n: string) => existsSync(path.join(root, n));
    const beside = taken(o.name);
    let name = beside ? `${o.name}-from-${safe(o.seat)}` : o.name;
    for (let i = 2; taken(name); i++) name = `${o.name}-from-${safe(o.seat)}-${i}`;
    let branch = `worktree-${name}`;
    for (let i = 2; await git(clone, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).then(() => true, () => false); i++) branch = `worktree-${name}-${i}`;
    const dir = path.join(root, name);
    await git(clone, ['worktree', 'add', '--quiet', '-b', branch, dir, o.work.head]);
    if (o.work.snap) await applyBetween(dir, o.work.head, o.work.snap);
    return { cwd: slashPath(dir), from: beside ? 'copy-beside' : 'copy', branch };
  } finally {
    // nothing of the copy stays among the clone's refs
    const refs = (await git(clone, ['for-each-ref', '--format=%(refname)', ns]).catch(() => '')).split('\n').filter(Boolean);
    for (const r of refs) await git(clone, ['update-ref', '-d', r]).catch(() => {});
  }
}

// the snapshot's changes as uncommitted ones: its diff against the head, applied in the new worktree
function applyBetween(dir: string, head: string, snap: string): Promise<void> {
  return new Promise((ok, ko) => {
    const diff = spawn('git', ['diff', '--binary', head, snap], { cwd: dir, windowsHide: true });
    const apply = spawn('git', ['apply', '--whitespace=nowarn'], { cwd: dir, windowsHide: true });
    let err = '';
    diff.stdout.pipe(apply.stdin);
    apply.stderr.on('data', d => { err += d; });
    diff.on('error', ko); apply.on('error', ko);
    apply.on('close', code => (code === 0 ? ok() : ko(new Error(err.trim() || `git apply ${code}`))));
  });
}
