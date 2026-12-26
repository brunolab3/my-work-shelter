// Removing a worktree without ever leaving half a checkout (every path: taskCleanup.ts, worktreeCleanup.ts,
// worktrees.ts' discard, reviewCopy.ts). `git worktree remove` deletes the folder file by file and then its record:
// killed halfway (a timeout on a big monorepo) it leaves a registered worktree with tracked files missing, and a file
// written meanwhile (a dev server, a watcher) fails its last rmdir after the record is gone, leaving the folder unregistered.
// Here, once checked, the folder leaves its place in one rename (into the repo's `.git/shelter-removing`, on the same
// volume), `git worktree prune` drops its record, and the moved folder is deleted in the background with no timeout
// (`rm -rf` in its own process, so a big node_modules never holds Node's threadpool; on Windows, which has no `rm`,
// fs.rm with its own retries for files a closing program still holds; retried; what a restart interrupts goes on the
// repo's next removal). A failure before the record is gone puts
// the folder back: the worktree intact, or nothing. Plan: plans/2026-12-24-worktree-remove-half-deleted.md
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, renameSync, rm } from 'node:fs';
import path from 'node:path';
import type { PRBoard } from '../shared/board.ts';
import { t } from '../shared/language.ts';

type Git = (cwd: string, args: string[]) => Promise<string>;

export class RemoveError extends Error {
  constructor(public code: 'dirty' | 'locked' | 'failed', message: string) { super(message); }
}

const lines = (s: string) => s.split('\n').filter(Boolean);
const deleting = new Map<string, Promise<void>>();

/** Deletes `dir` in the background, with no timeout; a failure (something still writing in it) retries twice */
export function deleteLater(dir: string, tries = 3, wait = 30_000): Promise<void> {
  const running = deleting.get(dir);
  if (running) return running;
  const remove = (then: (err: Error | null) => void) => process.platform === 'win32'
    ? rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }, then)
    : execFile('rm', ['-rf', dir], then);
  const p = new Promise<void>(done => remove(err => {
    deleting.delete(dir);
    if (!err || !existsSync(dir)) return done();
    if (tries > 1) return void setTimeout(() => deleteLater(dir, tries - 1, wait).then(done), wait).unref();
    console.error(`Removing ${dir}:`, String(err.message).split('\n')[0]);
    done();
  }));
  deleting.set(dir, p);
  return p;
}

/** Waits for every background deletion (tests) */
export async function deletions() { while (deleting.size) await Promise.all([...deleting.values()]); }

const held = new Set<string>();                                  // moved, not to be deleted yet (their record still checked)

/** Takes `dir` out of its place in one rename, into `trash` (same volume; a sibling of `dir` if not), and deletes in the
 *  background whatever an earlier one left in `trash`. It is deleted too unless `hold` (then the caller's `deleteLater`).
 *  Returns where it went */
export function moveAway(dir: string, trash: string, hold = false): string {
  const name = `${path.basename(dir)}-${Date.now()}`;
  let to = path.join(trash, name);
  try { mkdirSync(trash, { recursive: true }); renameSync(dir, to); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e;
    to = path.join(path.dirname(dir), `.shelter-removing-${name}`);
    renameSync(dir, to);
  }
  if (hold) held.add(to); else deleteLater(to);
  try { for (const n of readdirSync(trash)) if (!held.has(path.join(trash, n))) deleteLater(path.join(trash, n)); } catch {}
  return to;
}

/** Removes the linked worktree `dir` of the repo whose main copy is `main`: refused if it is locked or has changes or
 *  untracked files (the callers trash those first), unless `force` (then unlocked and nothing checked). Never leaves it
 *  half-deleted: the worktree stays intact or goes whole. Throws RemoveError */
export async function removeWorktree(git: Git, main: string, dir: string, opts: { force?: boolean } = {}) {
  dir = path.resolve(dir);
  const common = (await git(main, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).trim();
  if (!existsSync(dir)) { await git(main, ['worktree', 'prune']).catch(() => ''); return; }
  const admin = (await git(dir, ['rev-parse', '--path-format=absolute', '--git-dir']).catch(() => '')).trim();
  if (path.dirname(admin) !== path.join(common, 'worktrees')) throw new RemoveError('failed', t('server.wtRemove.notWorktree', { path: dir }));
  if (existsSync(path.join(admin, 'locked'))) {
    if (!opts.force) throw new RemoveError('locked', t('server.wtRemove.locked'));
    await git(main, ['worktree', 'unlock', dir]).catch(() => '');
  }
  if (!opts.force && lines(await git(dir, ['status', '--porcelain', '--untracked-files=normal'])).length)
    throw new RemoveError('dirty', t('server.wtRemove.dirty'));
  let moved: string;
  try { moved = moveAway(dir, path.join(common, 'shelter-removing'), true); }
  catch (e) { throw new RemoveError('failed', t('server.wtRemove.moveFailed', { error: String((e as Error).message).split('\n')[0] })); }
  await git(main, ['worktree', 'prune']).catch(() => '');
  if (existsSync(admin)) {
    // its record stayed: back in place, as it was (if even that fails, it stays whole in the trash, held)
    try { renameSync(moved, dir); held.delete(moved); }
    catch (e) { throw new RemoveError('failed', t('server.wtRemove.notBack', { path: moved, error: String((e as Error).message).split('\n')[0] })); }
    throw new RemoveError('failed', t('server.wtRemove.stillRegistered'));
  }
  held.delete(moved);
  deleteLater(moved);
}

/** A checkout left half-deleted by a removal cut short that can go: tracked files missing and nothing else (every change an
 *  unstaged deletion, nothing untracked), and its branch merged (a merged PR of its task, or its head in origin's default
 *  branch) or with no commits of its own. The number of files missing, or 0 */
export async function halfDeleted(git: Git, dir: string, prs: PRBoard[] = []): Promise<number> {
  const status = lines(await git(dir, ['status', '--porcelain', '--untracked-files=normal']));
  if (!status.length || !status.every(l => l.startsWith(' D '))) return 0;
  if (prs.some(p => p.state === 'merged')) return status.length;
  for (const ref of ['refs/remotes/origin/HEAD', 'refs/remotes/origin/main', 'refs/remotes/origin/master'])
    if (await git(dir, ['merge-base', '--is-ancestor', 'HEAD', ref]).then(() => true, () => false)) return status.length;
  return 0;
}
