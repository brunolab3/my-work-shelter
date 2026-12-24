import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SessionSummary } from '../shared/protocol.ts';
import { t } from '../shared/language.ts';
import { WorktreeCleanup, appliesFrom } from './worktreeCleanup.ts';

// real git, without the Overseer's global config (its hooks would make every commit and push slow)
const sh = (cwd: string, ...a: string[]) => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 't@shelter.example', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 't@shelter.example' } });
const git = (cwd: string, args: string[]) => Promise.resolve().then(() => sh(cwd, ...args));
const commit = (dir: string, file: string, text: string, msg: string) => { mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); writeFileSync(path.join(dir, file), text); sh(dir, 'add', '.'); sh(dir, 'commit', '-qm', msg); };

/** A bare origin, its clone as the room's main copy (on `local` = main + a commit of its own, unless `local` is false)
 *  and worktrees made the way the game makes them, each with a commit pushed to origin's main */
function repo(local = true) {
  const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'wt-cleanup-')));
  const origin = path.join(base, 'origin.git'), main = path.join(base, 'game');
  sh(base, 'init', '-q', '--bare', '-b', 'main', origin);
  sh(base, 'clone', '-q', origin, main);
  commit(main, 'a.txt', 'a\n', 'base'); sh(main, 'push', '-q', 'origin', 'HEAD:main');
  sh(main, 'remote', 'set-head', 'origin', 'main');
  if (local) { sh(main, 'checkout', '-qb', 'local'); commit(main, 'remote.txt', 'r\n', 'remote control'); }
  const worktree = (name: string, file = `${name}.txt`, push = true) => {
    const wt = path.join(main, '.claude', 'worktrees', name), branch = `worktree-${name}`;
    sh(main, 'fetch', '-q', 'origin');
    sh(main, 'worktree', 'add', '-q', '--no-track', '-b', branch, wt, 'origin/main');
    commit(wt, file, `${name}\n`, name);
    if (push) sh(wt, 'push', '-q', 'origin', 'HEAD:main');
    return { roomId: 'bridge', room: 'Bridge', main, path: wt, branch, local };
  };
  return { base, main, worktree };
}

function cleanup(dir: string, extra: { gameRoot?: string } = {}) {
  const sessions: SessionSummary[] = [], notices: string[] = [], fallbacks: { reason: string; merged: boolean }[] = [], trashed: string[] = [];
  const c = new WorktreeCleanup(dir, {
    git, sessions: () => sessions, used: () => new Set(),
    close: async id => { const s = sessions.find(x => x.id === id); if (s) s.state = 'closed'; },
    scheduledIn: () => 0,
    trash: async p => { trashed.push(...p); for (const f of p) execFileSync('rm', ['-rf', f]); },
    notice: text => notices.push(text),
    fallback: async (_p, reason, merged) => { fallbacks.push({ reason, merged }); },
    changed: () => {},
    ...extra,
  });
  const session = (id: string, cwd: string, extra: Partial<SessionSummary> = {}) => { const s = { id, cwd, state: 'finished', unread: false, ...extra } as SessionSummary; sessions.push(s); return s; };
  const run = async () => { c.kick(); await c.idle(); };
  return { c, sessions, notices, fallbacks, trashed, session, run };
}
const branches = (main: string) => sh(main, 'branch', '--format=%(refname:short)').split('\n').filter(Boolean);

describe('appliesFrom', () => {
  it('server and electron restart, web applies, shared does both, the rest nothing', () => {
    expect(appliesFrom(['server/x.ts'])).toEqual({ restart: true, apply: false });
    expect(appliesFrom(['electron/main.ts'])).toEqual({ restart: true, apply: false });
    expect(appliesFrom(['web/src/x.tsx'])).toEqual({ restart: false, apply: true });
    expect(appliesFrom(['shared/x.ts'])).toEqual({ restart: true, apply: true });
    expect(appliesFrom(['docs/map.md', 'README.md'])).toEqual({ restart: false, apply: false });
  });
});

describe('WorktreeCleanup (real git)', () => {
  it('waits for its conversation to be idle and read, closes it, merges into local with the message, removes worktree and branch', async () => {
    const r = repo(), p = r.worktree('one'), x = cleanup(r.base);
    const head = sh(p.path, 'rev-parse', 'HEAD').trim();
    const s = x.session('s1', p.path, { state: 'working' });
    expect(await x.c.request(p)).toEqual({ ok: true, text: t('tool.cleanup.queuedLocal') });
    expect((await x.c.request(p)).text).toBe(t('tool.cleanup.alreadyPending'));
    await x.run();
    expect(existsSync(p.path)).toBe(true);
    s.state = 'finished'; s.unread = true;
    await x.run();
    expect(existsSync(p.path)).toBe(true);
    s.unread = false;
    await x.run();
    expect(s.state).toBe('closed');
    expect(existsSync(p.path)).toBe(false);
    expect(branches(r.main)).toEqual(['local', 'main']);
    expect(sh(r.main, 'log', '-1', '--format=%s').trim()).toBe(`Merge worktree-one (${head.slice(0, 7)}, pushed to main) into local`);
    sh(r.main, 'merge-base', '--is-ancestor', head, 'local');
    expect(x.notices).toEqual([t('server.wtCleanup.doneLocal', { room: 'Bridge', name: 'one', branch: 'worktree-one' })]);
    expect(x.fallbacks).toEqual([]);
    expect(x.c.has(p.path)).toBe(false);
  });

  it('without local: no merge, the main copy untouched; git branch -d refusing keeps the branch and says so', async () => {
    const r = repo(false), p = r.worktree('two'), x = cleanup(r.base);
    const before = sh(r.main, 'rev-parse', 'HEAD');
    expect((await x.c.request(p)).ok).toBe(true);
    await x.run();
    expect(existsSync(p.path)).toBe(false);
    expect(sh(r.main, 'rev-parse', 'HEAD')).toBe(before);
    expect(branches(r.main)).toContain('worktree-two');
    expect(x.notices[0]).toContain(t('server.wtCleanup.branchKept', { branch: 'worktree-two' }));
  });

  it('the tool says what is left: uncommitted changes, commits not on origin; nothing is pending', async () => {
    const r = repo(), p = r.worktree('three'), x = cleanup(r.base);
    writeFileSync(path.join(p.path, 'three.txt'), 'changed\n');
    const a = await x.c.request(p);
    expect(a.ok).toBe(false); expect(a.text).toContain(t('server.cleanupLeftChanges', { n: 1 }));
    sh(p.path, 'commit', '-qam', 'not pushed');
    const b = await x.c.request(p);
    expect(b.ok).toBe(false); expect(b.text).toContain(t('server.cleanupLeftCommits', { n: 1 }));
    expect(x.c.has(p.path)).toBe(false);
  });

  it('untracked files go to the Trash first, so the removal needs no force', async () => {
    const r = repo(), p = r.worktree('four'), x = cleanup(r.base);
    writeFileSync(path.join(p.path, 'notes.md'), 'n\n');
    await x.c.request(p); await x.run();
    expect(x.trashed).toEqual([path.join(p.path, 'notes.md')]);
    expect(existsSync(p.path)).toBe(false);
    expect(x.notices[0]).toContain(t('server.cleanupTrashed', { n: 1 }));
  });

  it('half-deleted by a removal cut short, its head on origin\'s main: accepted and removed, with a notice; not with a change of its own', async () => {
    const r = repo(false), p = r.worktree('half'), x = cleanup(r.base);
    rmSync(path.join(p.path, 'half.txt'));
    expect((await x.c.request(p)).ok).toBe(true);
    await x.run();
    expect(existsSync(p.path)).toBe(false);
    expect(sh(r.main, 'worktree', 'list', '--porcelain')).not.toContain(p.path);
    expect(x.notices[0]).toContain(t('server.cleanupHalfDeleted', { n: 1 }));
    const q = r.worktree('changed');
    rmSync(path.join(q.path, 'changed.txt')); writeFileSync(path.join(q.path, 'a.txt'), 'changed\n');
    expect((await x.c.request(q)).ok).toBe(false);
  });

  it('main copy not on local, or dirty: falls back with the reason and touches nothing', async () => {
    const r = repo(), p = r.worktree('five'), x = cleanup(r.base);
    const local = sh(r.main, 'rev-parse', 'local');
    await x.c.request(p);
    sh(r.main, 'checkout', '-q', 'main');
    await x.run();
    expect(x.fallbacks).toEqual([{ reason: t('server.wtCleanup.mainNotLocal', { branch: 'main' }), merged: false }]);
    expect(existsSync(p.path)).toBe(true);
    sh(r.main, 'checkout', '-q', 'local');
    writeFileSync(path.join(r.main, 'a.txt'), 'dirty\n');
    await x.c.request(p); await x.run();
    expect(x.fallbacks[1]).toEqual({ reason: t('server.wtCleanup.mainDirty'), merged: false });
    expect(sh(r.main, 'rev-parse', 'local')).toBe(local);
    expect(existsSync(p.path)).toBe(true);
  });

  it('a conflict is aborted: local as it was, nothing halfway, the worktree stays and the thread is told', async () => {
    const r = repo(), x = cleanup(r.base);
    commit(r.main, 'a.txt', 'local side\n', 'local edit');
    const local = sh(r.main, 'rev-parse', 'local');
    const p = r.worktree('six', 'a.txt');
    await x.c.request(p); await x.run();
    expect(x.fallbacks).toHaveLength(1);
    expect(x.fallbacks[0].reason.startsWith(t('server.wtCleanup.mergeFailed', { error: '' }))).toBe(true);
    expect(sh(r.main, 'rev-parse', 'local')).toBe(local);
    expect(sh(r.main, 'status', '--porcelain', '--untracked-files=no')).toBe('');
    expect(existsSync(path.join(r.main, '.git', 'MERGE_HEAD'))).toBe(false);
    expect(existsSync(p.path)).toBe(true);
  });

  it('waits while a conversation in the main copy is busy; its worktrees\' conversations don\'t count', async () => {
    const r = repo(), p = r.worktree('seven'), x = cleanup(r.base);
    const m = x.session('main', r.main, { state: 'working' });
    x.session('other', path.join(r.main, '.claude', 'worktrees', 'elsewhere'), { state: 'working' });
    await x.c.request(p); await x.run();
    expect(existsSync(p.path)).toBe(true);
    m.state = 'idle';
    await x.run();
    expect(existsSync(p.path)).toBe(false);
  });

  it('two at once in the same repo: one after the other, both merged', async () => {
    const r = repo(), x = cleanup(r.base);
    const a = r.worktree('eight'), b = r.worktree('nine');
    await x.c.request(a); await x.c.request(b); await x.run();
    expect([existsSync(a.path), existsSync(b.path)]).toEqual([false, false]);
    expect(sh(r.main, 'log', '--merges', '--format=%s', 'local').split('\n').filter(Boolean)).toHaveLength(2);
    expect(x.fallbacks).toEqual([]);
  });

  it('the game\'s own repo: the notice says to restart or apply from the files merged', async () => {
    const r = repo(), p = r.worktree('ten', 'server/x.ts'), x = cleanup(r.base, { gameRoot: r.main });
    await x.c.request(p); await x.run();
    expect(x.notices[0]).toContain(t('server.wtCleanup.restart'));
  });

  it('pending ones survive a restart; one removed some other way is forgotten', async () => {
    const r = repo(), a = r.worktree('eleven'), b = r.worktree('twelve'), x = cleanup(r.base);
    x.session('busy', a.path, { state: 'working' }); x.session('busy2', b.path, { state: 'working' });
    await x.c.request(a); await x.c.request(b); await x.run();
    const y = cleanup(r.base);
    expect([y.c.has(a.path), y.c.has(b.path)]).toEqual([true, true]);
    sh(r.main, 'worktree', 'remove', b.path);
    await y.run();
    expect(existsSync(a.path)).toBe(false);
    expect(y.c.has(b.path)).toBe(false);
    expect(y.notices).toHaveLength(1);
  });
});
