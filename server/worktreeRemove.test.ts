import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PRBoard } from '../shared/board.ts';
import { deletions, halfDeleted, moveAway, RemoveError, removeWorktree } from './worktreeRemove.ts';

// real git, without the Overseer's global config (its hooks would make every commit slow)
const sh = (cwd: string, ...a: string[]) => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 't@shelter.example', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 't@shelter.example' } });
const git = (cwd: string, args: string[]) => Promise.resolve().then(() => sh(cwd, ...args));

/** A bare origin, its clone and a worktree on its own branch with a commit (pushed to origin's main if `pushed`), plus an
 *  ignored node_modules as a big checkout has */
function repo(pushed = true) {
  const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'wt-remove-')));
  const origin = path.join(base, 'origin.git'), main = path.join(base, 'room'), wt = path.join(main, '.claude', 'worktrees', 'task');
  sh(base, 'init', '-q', '--bare', '-b', 'main', origin);
  sh(base, 'clone', '-q', origin, main);
  writeFileSync(path.join(main, '.gitignore'), 'node_modules/\n.claude/\n');
  writeFileSync(path.join(main, 'a.txt'), 'a\n'); sh(main, 'add', '.'); sh(main, 'commit', '-qm', 'base'); sh(main, 'push', '-q', 'origin', 'HEAD:main');
  sh(main, 'remote', 'set-head', 'origin', 'main');
  sh(main, 'worktree', 'add', '-q', '-b', 'task', wt, 'origin/main');
  mkdirSync(path.join(wt, 'src'));
  for (const f of ['src/b.txt', 'src/c.txt']) writeFileSync(path.join(wt, f), `${f}\n`);
  sh(wt, 'add', '.'); sh(wt, 'commit', '-qm', 'task');
  if (pushed) sh(wt, 'push', '-q', 'origin', 'HEAD:main');
  mkdirSync(path.join(wt, 'node_modules', 'x'), { recursive: true }); writeFileSync(path.join(wt, 'node_modules', 'x', 'i.js'), '1\n');
  return { base, main, wt, trash: path.join(main, '.git', 'shelter-removing') };
}
const registered = (main: string, wt: string) => sh(main, 'worktree', 'list', '--porcelain').split('\n').includes('worktree ' + wt);
const failing = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e as RemoveError; } throw new Error('it did not fail'); };

describe('removeWorktree (real git)', () => {
  it('takes it out whole: folder and record gone at once, deleted in the background, its branch left to the caller', async () => {
    const r = repo();
    await removeWorktree(git, r.main, r.wt);
    expect(existsSync(r.wt)).toBe(false);
    expect(registered(r.main, r.wt)).toBe(false);
    expect(sh(r.main, 'branch', '--list', 'task').trim()).toBe('task');
    await deletions();
    expect(readdirSync(r.trash)).toEqual([]);
  });

  it('refuses changes, untracked files or a lock without force, and leaves it intact; with force it goes', async () => {
    const r = repo();
    writeFileSync(path.join(r.wt, 'src', 'b.txt'), 'changed\n');
    expect((await failing(removeWorktree(git, r.main, r.wt))).code).toBe('dirty');
    sh(r.wt, 'checkout', '-q', 'src/b.txt');
    writeFileSync(path.join(r.wt, 'notes.md'), 'n\n');
    expect((await failing(removeWorktree(git, r.main, r.wt))).code).toBe('dirty');
    rmSync(path.join(r.wt, 'notes.md'));
    sh(r.main, 'worktree', 'lock', r.wt);
    expect((await failing(removeWorktree(git, r.main, r.wt))).code).toBe('locked');
    expect(registered(r.main, r.wt)).toBe(true);
    expect(sh(r.wt, 'status', '--porcelain')).toBe('');
    writeFileSync(path.join(r.wt, 'src', 'b.txt'), 'changed\n');
    await removeWorktree(git, r.main, r.wt, { force: true });
    expect(existsSync(r.wt)).toBe(false);
    expect(registered(r.main, r.wt)).toBe(false);
  });

  it('a record prune would not drop: the folder goes back in place, whole', async () => {
    const r = repo();
    const noPrune = (cwd: string, args: string[]) => args[1] === 'prune' ? Promise.resolve('') : git(cwd, args);
    expect((await failing(removeWorktree(noPrune, r.main, r.wt))).code).toBe('failed');
    expect(registered(r.main, r.wt)).toBe(true);
    expect(sh(r.wt, 'status', '--porcelain')).toBe('');
    expect(existsSync(path.join(r.wt, 'node_modules', 'x', 'i.js'))).toBe(true);
    await deletions();
    expect(existsSync(path.join(r.wt, 'src', 'b.txt'))).toBe(true);
  });

  it('never the main copy; a folder already gone only loses its record', async () => {
    const r = repo();
    expect((await failing(removeWorktree(git, r.main, r.main, { force: true }))).code).toBe('failed');
    expect(existsSync(path.join(r.main, 'a.txt'))).toBe(true);
    rmSync(r.wt, { recursive: true });
    await removeWorktree(git, r.main, r.wt);
    expect(registered(r.main, r.wt)).toBe(false);
  });

  it('what an earlier removal left in the trash (a restart midway) goes with the next one', async () => {
    const r = repo();
    mkdirSync(path.join(r.trash, 'old-1'), { recursive: true }); writeFileSync(path.join(r.trash, 'old-1', 'f'), 'f\n');
    await removeWorktree(git, r.main, r.wt);
    await deletions();
    expect(readdirSync(r.trash)).toEqual([]);
  });
});

describe('moveAway', () => {
  it('frees the path at once, deletes the folder in the background', async () => {
    const base = mkdtempSync(path.join(os.tmpdir(), 'move-away-')), dir = path.join(base, 'copy');
    mkdirSync(path.join(dir, 'deep'), { recursive: true }); writeFileSync(path.join(dir, 'deep', 'f'), 'f\n');
    const to = moveAway(dir, path.join(base, '.trash'));
    expect(existsSync(dir)).toBe(false);
    await deletions();
    expect(existsSync(to)).toBe(false);
  });
});

describe('halfDeleted (real git)', () => {
  const merged = { number: 1, title: '', url: '', repo: 'o/r', branch: 'task', state: 'merged', updated: 0 } as PRBoard;
  it('tracked files missing and nothing else, its head in origin\'s main: the files missing', async () => {
    const r = repo();
    expect(await halfDeleted(git, r.wt)).toBe(0);
    rmSync(path.join(r.wt, 'src'), { recursive: true });
    expect(await halfDeleted(git, r.wt)).toBe(2);
  });
  it('not with a change or an untracked file of its own, nor a staged deletion', async () => {
    const r = repo();
    rmSync(path.join(r.wt, 'src', 'b.txt'));
    writeFileSync(path.join(r.wt, 'a.txt'), 'changed\n');
    expect(await halfDeleted(git, r.wt)).toBe(0);
    sh(r.wt, 'checkout', '-q', 'a.txt'); writeFileSync(path.join(r.wt, 'notes.md'), 'n\n');
    expect(await halfDeleted(git, r.wt)).toBe(0);
    rmSync(path.join(r.wt, 'notes.md')); sh(r.wt, 'rm', '-q', '--cached', 'src/b.txt');
    expect(await halfDeleted(git, r.wt)).toBe(0);
  });
  it('with commits not on origin\'s main: only when a PR of its task is merged', async () => {
    const r = repo(false);
    rmSync(path.join(r.wt, 'src', 'b.txt'));
    expect(await halfDeleted(git, r.wt)).toBe(0);
    expect(await halfDeleted(git, r.wt, [merged])).toBe(1);
  });
});
