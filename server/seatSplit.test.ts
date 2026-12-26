// Split mode's pieces (server/seatSplit.ts): the roster a worker keeps, where a continued conversation's files come
// from (with real git repos and an origin), and its handover prompt. The link's part is in server/helpers.test.ts
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { filesFor, handover, rosterOf, wentOn } from './seatSplit.ts';
import type { SessionSummary } from '../shared/protocol.ts';
import { setLanguage } from '../shared/language.ts';

const summary = (p: Partial<SessionSummary>): SessionSummary => ({ id: 'x', roomId: 'r1', cwd: '/m/app', state: 'idle', unread: false, title: 't', pendingCount: 0, helpers: [], tools: 0, turns: 0, created: 1, updated: 1, ...p });

describe('the roster', () => {
  it('the master\'s own live conversations, newest first, with their room, task and last words; never a helper\'s or a closed one', () => {
    const list = [
      summary({ id: 'old', updated: 1, title: 'Old' }),
      summary({ id: 'new', updated: 9, title: 'New', worktree: '/m/app/.claude/worktrees/ABC-7-fix--a1b2', lastText: 'x'.repeat(5000) }),
      summary({ id: 'closed', updated: 5, state: 'closed' }),
      summary({ id: 'far', updated: 7, machine: { id: 'h1', name: 'Ideapad' } }),
    ];
    const r = rosterOf(list, id => ({ repo: 'acme/app', room: `Room ${id}` }));
    expect(r.map(s => s.id)).toEqual(['new', 'old']);
    expect(r[0]).toMatchObject({ repo: 'acme/app', room: 'Room r1', worktree: 'ABC-7-fix--a1b2', key: 'ABC-7' });
    expect(r[0].last!.length).toBeLessThanOrEqual(601);
  });
  it('stays inside a frame: past it the oldest are dropped', () => {
    const list = Array.from({ length: 300 }, (_, i) => summary({ id: `s${i}`, updated: i, title: 'é'.repeat(200), lastText: '中'.repeat(600) }));
    const r = rosterOf(list, () => ({}));
    expect(Buffer.byteLength(JSON.stringify(r))).toBeLessThan(48_000);
    expect(r[0].id).toBe('s299');
  });
  it('a conversation went on after the move only if it changed past what the mover saw', () => {
    expect(wentOn(1000, 1000)).toBe(false);
    expect(wentOn(2500, 1000)).toBe(false);
    expect(wentOn(9000, 1000)).toBe(true);
  });
});

describe('where a continued conversation\'s files come from', { timeout: 30_000 }, () => {
  let dir: string, origin: string, clone: string;
  // no signing, no hooks: the user's git config must not slow or break the fixture
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
  // one origin for all: main, and the task's branch the other seat pushed
  beforeAll(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'seat-split-'));
    origin = path.join(dir, 'origin.git');
    git(dir, 'init', '-q', '--bare', '-b', 'main', origin);
    const seed = path.join(dir, 'seed');
    git(dir, 'clone', '-q', origin, seed);
    for (const [k, v] of [['user.email', 'a@b.c'], ['user.name', 'A']]) git(seed, 'config', k, v);
    writeFileSync(path.join(seed, 'a.txt'), 'main\n'); git(seed, 'add', '.'); git(seed, 'commit', '-qm', 'main'); git(seed, 'push', '-q', 'origin', 'main');
    git(seed, 'checkout', '-qb', 'worktree-ABC-7-fix--a1b2'); writeFileSync(path.join(seed, 'a.txt'), 'pushed there\n'); git(seed, 'commit', '-qam', 'there'); git(seed, 'push', '-q', 'origin', 'worktree-ABC-7-fix--a1b2');
  }, 30_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  let n = 0;
  beforeEach(() => { clone = path.join(dir, `app${n++}`); git(dir, 'clone', '-q', origin, clone); }, 30_000);

  it('the task\'s worktree on this computer, if it has one', async () => {
    mkdirSync(path.join(clone, '.claude', 'worktrees', 'ABC-7-other--zz99'), { recursive: true });
    const f = await filesFor(clone, { worktree: 'ABC-7-fix--a1b2', key: 'ABC-7' });
    expect(f.from).toBe('local');
    expect(f.options.cwd).toMatch(/ABC-7-other--zz99$/);
  });
  it('else its branch fetched from origin into a worktree of the same name', async () => {
    const f = await filesFor(clone, { worktree: 'ABC-7-fix--a1b2', key: 'ABC-7' });
    expect(f).toMatchObject({ from: 'fetched', branch: 'worktree-ABC-7-fix--a1b2' });
    expect(readFileSync(path.join(f.options.cwd!, 'a.txt'), 'utf8')).toBe('pushed there\n');
    expect(git(f.options.cwd!, 'rev-parse', '--abbrev-ref', '@{u}')).toBe('origin/worktree-ABC-7-fix--a1b2');
  });
  it('a local branch of that name behind origin is brought up to it; one with commits of its own is kept, and said so', async () => {
    const b = 'worktree-ABC-7-fix--a1b2';
    git(clone, 'branch', b, 'origin/main');   // an old local copy of the branch, behind origin
    const f = await filesFor(clone, { worktree: 'ABC-7-fix--a1b2', key: 'ABC-7' });
    expect(f.from).toBe('fetched');
    expect(readFileSync(path.join(f.options.cwd!, 'a.txt'), 'utf8')).toBe('pushed there\n');
    // another clone whose local branch has a commit of its own
    const other = path.join(dir, `app${n++}`); git(dir, 'clone', '-q', origin, other);
    for (const [k, v] of [['user.email', 'a@b.c'], ['user.name', 'A']]) git(other, 'config', k, v);
    git(other, 'checkout', '-qb', b, 'origin/main'); writeFileSync(path.join(other, 'b.txt'), 'mine\n'); git(other, 'add', '.'); git(other, 'commit', '-qm', 'mine'); git(other, 'checkout', '-q', 'main');
    const k = await filesFor(other, { worktree: 'ABC-7-fix--a1b2', key: 'ABC-7' });
    expect(k.from).toBe('kept');
    expect(readFileSync(path.join(k.options.cwd!, 'b.txt'), 'utf8')).toBe('mine\n');
  });
  it('the task\'s key matches a branch only as a whole word', async () => {
    expect((await filesFor(clone, { worktree: 'ABC-70-other--c3d4', key: 'ABC-70' })).from).toBe('fresh');
    expect((await filesFor(clone, { worktree: 'FI-other--c3d4', key: 'fi' })).from).toBe('fresh');
  });
  it('else a fresh worktree of the same name; and the main copy for one that worked there', async () => {
    expect(await filesFor(clone, { worktree: 'XYZ-1-new--b2c3', key: 'XYZ-1' })).toEqual({ options: { worktree: 'XYZ-1-new--b2c3' }, from: 'fresh' });
    expect(await filesFor(clone, {})).toEqual({ options: {}, from: 'main' });
  });
});

describe('the handover', () => {
  it('says where it ran and why it moved, what came with it and what stayed there', () => {
    setLanguage('en');
    const p = handover({ title: 'Fix login', last: 'Tests pass; pushing next.' }, { from: 'MS-01', why: 'closed', files: 'fetched', branch: 'worktree-ABC-7' });
    expect(p).toContain('MS-01');
    expect(p).toContain('was closed');
    expect(p).toContain('Fix login');
    expect(p).toContain('worktree-ABC-7');
    expect(p).toContain('Tests pass; pushing next.');
    expect(p).toContain('full history stays there');
  });
});
