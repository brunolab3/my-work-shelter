// A conversation's work copied with it (server/seatSnapshot.ts), with real git: a bare origin and two clones
import { describe, expect, it } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { restoreWork, takeSnapshot, workOf } from './seatSnapshot.ts';

const ENV = { ...process.env, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: '/dev/null', GIT_AUTHOR_NAME: 'P', GIT_AUTHOR_EMAIL: 'p@x.example', GIT_COMMITTER_NAME: 'P', GIT_COMMITTER_EMAIL: 'p@x.example' };
// (the user's global hooks don't run in the test repos)
const git = (dir: string, ...a: string[]) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-C', dir, ...a], { env: ENV, encoding: 'utf8' }).trim();

function setup() {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'ws-snap-')));
  const bare = path.join(root, 'origin.git');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
  const clone = (n: string) => { const d = path.join(root, n); execFileSync('git', ['clone', '-q', bare, d], { env: ENV }); return d; };
  const a = clone('a');
  writeFileSync(path.join(a, 'app.txt'), 'v1\n'); writeFileSync(path.join(a, '.gitignore'), 'secret.env\n');
  git(a, 'add', '.'); git(a, 'commit', '-qm', 'start'); git(a, 'push', '-q', 'origin', 'HEAD:main');
  const wt = path.join(a, '.claude', 'worktrees', 'ABC-7-thing');
  git(a, 'worktree', 'add', '-q', '-b', 'worktree-ABC-7-thing', wt);
  return { root, a, b: clone('b'), wt };
}

describe('a conversation\'s work, copied with it', { timeout: 60_000 }, () => {
  it('unpushed commits and uncommitted changes come back on the other seat as they were; ignored and huge files stay', async () => {
    const { root, b, wt } = setup();
    writeFileSync(path.join(wt, 'app.txt'), 'v2\n'); git(wt, 'commit', '-qam', 'unpushed');
    writeFileSync(path.join(wt, 'app.txt'), 'v3 uncommitted\n');
    writeFileSync(path.join(wt, 'new.txt'), 'untracked\n');
    writeFileSync(path.join(wt, 'secret.env'), 'TOKEN=1\n');
    writeFileSync(path.join(wt, 'huge.bin'), Buffer.alloc(11 * 1024 * 1024));
    const statusBefore = git(wt, 'status', '--porcelain');
    const bundle = path.join(root, 'copies', 'work.bundle');
    const work = await takeSnapshot(wt, bundle, 's1');
    expect(work).toMatchObject({ branch: 'worktree-ABC-7-thing', bundled: true, skipped: ['huge.bin'] });
    expect(work!.snap).toBeDefined();
    // the worktree itself is untouched: same status, no ref left behind
    expect(git(wt, 'status', '--porcelain')).toBe(statusBefore);
    expect(git(wt, 'for-each-ref', 'refs/shelter-copies')).toBe('');
    const r = await restoreWork(b, { sid: 's1', name: 'ABC-7-thing', seat: 'Mac', work: workOf(JSON.parse(JSON.stringify(work)))!, bundle });
    expect(r.from).toBe('copy');
    expect(readFileSync(path.join(r.cwd, 'app.txt'), 'utf8')).toBe('v3 uncommitted\n');
    expect(readFileSync(path.join(r.cwd, 'new.txt'), 'utf8')).toBe('untracked\n');
    expect(existsSync(path.join(r.cwd, 'secret.env'))).toBe(false);
    expect(existsSync(path.join(r.cwd, 'huge.bin'))).toBe(false);
    expect(git(r.cwd, 'log', '-1', '--format=%s')).toBe('unpushed');
    expect(git(r.cwd, 'status', '--porcelain')).toContain('M app.txt');
    expect(git(b, 'for-each-ref', 'refs/shelter-copies')).toBe('');
    // the task already has its worktree here: the copy goes beside it, never over it
    const again = await restoreWork(b, { sid: 's1', name: 'ABC-7-thing', seat: 'Mac Mini', work: work!, bundle });
    expect(again.from).toBe('copy-beside');
    expect(path.basename(again.cwd)).toBe('ABC-7-thing-from-Mac-Mini');
    expect(again.branch).toBe('worktree-ABC-7-thing-from-Mac-Mini');
  });

  it('everything pushed and clean: no bundle, the head fetched from origin', async () => {
    const { root, b, wt } = setup();
    writeFileSync(path.join(wt, 'app.txt'), 'pushed\n'); git(wt, 'commit', '-qam', 'pushed'); git(wt, 'push', '-q', 'origin', 'HEAD:worktree-ABC-7-thing');
    const bundle = path.join(root, 'work.bundle');
    const work = await takeSnapshot(wt, bundle, 's2');
    expect(work).toMatchObject({ bundled: false });
    expect(work!.snap).toBeUndefined();
    expect(existsSync(bundle)).toBe(false);
    const r = await restoreWork(b, { sid: 's2', name: 'ABC-7-thing', seat: 'Mac', work: work! });
    expect(readFileSync(path.join(r.cwd, 'app.txt'), 'utf8')).toBe('pushed\n');
  });

  it('a received Work is checked field by field', () => {
    expect(workOf({ head: 'nope' })).toBeUndefined();
    expect(workOf({ head: 'a'.repeat(40), branch: '../../x', snap: 'zz', bundled: 'yes' })).toEqual({ head: 'a'.repeat(40), branch: undefined, snap: undefined, bundled: false, at: 0, skipped: undefined });
  });
});
