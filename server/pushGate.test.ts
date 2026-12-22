import { beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { execFile, execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pushGate, type Git } from './pushGate.ts';

// real git: a bare remote with main and develop (its default branch), a clone with main, a feature branch and a task
// worktree; without the Overseer's global configuration
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 't@shelter.example', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 't@shelter.example' };
const sh = (cwd: string, ...a: string[]) => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8', env: ENV }).trim();
const git: Git = (cwd, args) => new Promise((ok, fail) => execFile('git', ['-C', cwd, ...args], { env: ENV }, (err, o, e) => err ? fail(new Error(String(e || err.message))) : ok(String(o).trim())));
const commit = (cwd: string, file: string, text: string) => { writeFileSync(path.join(cwd, file), text); sh(cwd, 'add', '.'); sh(cwd, 'commit', '-q', '-m', text); return sh(cwd, 'rev-parse', 'HEAD'); };

type Out = { hookSpecificOutput?: { permissionDecision: string; permissionDecisionReason: string } };
let clone = '', task = '', game = '';
const gate = (cmd: string, cwd = task) => pushGate(cmd, cwd, { git, free: game }) as Promise<Out>;
const denied = async (cmd: string, cwd?: string) => (await gate(cmd, cwd)).hookSpecificOutput?.permissionDecision === 'deny';

beforeAll(() => {
  const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'push-gate-')));
  const remote = path.join(base, 'r.git'); clone = path.join(base, 'r'); task = path.join(clone, '.claude', 'worktrees', 'task');
  sh(base, 'init', '-q', '--bare', '-b', 'main', remote);
  sh(base, 'clone', '-q', remote, clone);
  sh(clone, 'checkout', '-q', '-b', 'main');
  commit(clone, 'a.txt', 'one');
  sh(clone, 'push', '-q', '-u', 'origin', 'main');
  sh(clone, 'push', '-q', 'origin', 'main:develop');
  sh(clone, 'remote', 'set-head', 'origin', 'develop');
  sh(clone, 'worktree', 'add', '-q', '-b', 'worktree-task', task);
  commit(task, 'b.txt', 'two');
  game = path.join(base, 'game');   // the game's own repo, with a task worktree of its own
  sh(base, 'init', '-q', '-b', 'main', game);
  commit(game, 'a.txt', 'one');
  sh(game, 'worktree', 'add', '-q', '-b', 'worktree-game-task', path.join(game, '.claude', 'worktrees', 'g'));
});

describe('push gate', () => {
  it('a push to a feature branch passes', async () => {
    expect(await gate('git push -u origin worktree-task')).toEqual({});
    expect(await gate('git push origin HEAD')).toEqual({});
    expect(await gate('git push origin HEAD:feature/ABC-1')).toEqual({});
    expect(await gate('git push --dry-run origin HEAD:main')).toEqual({});
  });
  it('a push to main is denied, saying to push the branch and open a PR', async () => {
    const r = await gate('git fetch -q origin && git rebase -q origin/main && git push origin HEAD:main 2>&1 | tail -2');
    expect(r.hookSpecificOutput?.permissionDecision).toBe('deny');
    expect(r.hookSpecificOutput?.permissionDecisionReason).toMatch(/main.*PR/);
  });
  it("the game's own repo isn't gated, from its main copy or a worktree; a push to another repo from there still is", async () => {
    expect(await gate('git push origin HEAD:main', game)).toEqual({});
    expect(await gate('git push', path.join(game, '.claude', 'worktrees', 'g'))).toEqual({});
    expect(await denied(`git -C ${task} push origin HEAD:main`, game)).toBe(true);
  });
  it('every way of naming a protected branch is gated: master, the remote default, bare push on main, -C, sh -c, a second push', async () => {
    expect(await denied('git push origin HEAD:master')).toBe(true);
    expect(await denied('git push origin HEAD:refs/heads/main')).toBe(true);
    expect(await denied('git push origin +HEAD:develop')).toBe(true);   // origin/HEAD → develop
    sh(clone, 'commit', '-q', '--allow-empty', '-m', 'three');
    expect(await denied('git push', clone)).toBe(true);                  // main tracks origin/main
    expect(await denied('git push origin main', clone)).toBe(true);
    expect(await denied('git push -u origin HEAD', clone)).toBe(true);
    expect(await denied(`git -C ${task} push origin HEAD:main`, clone)).toBe(true);
    expect(await denied('cd .claude/worktrees/task && git push origin HEAD:main', clone)).toBe(true);
    expect(await denied('sh -c "git push origin HEAD:main"')).toBe(true);
    expect(await denied('git push origin worktree-task && git push origin HEAD:main')).toBe(true);
    sh(clone, 'reset', '-q', '--hard', 'origin/main');
  });
  it('deleting a protected branch and --all / --mirror are denied', async () => {
    expect(await denied('git push origin --delete main')).toBe(true);
    expect(await denied('git push origin :main')).toBe(true);
    expect(await denied('git push --all origin')).toBe(true);
    expect(await denied('git push --mirror')).toBe(true);
    expect(await gate('git push origin --delete feature/old')).toEqual({});
  });
});
