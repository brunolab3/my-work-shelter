import { describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync, existsSync, realpathSync, rmSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { ReviewRoom, reviewLook, startedOf, type CtxReviewRoom } from './reviewRoom.ts';
import { worktreeList } from './repos.ts';
import type { SessionSummary } from '../shared/protocol.ts';

const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 't@shelter.example', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 't@shelter.example' };
const sh = (cwd: string, ...a: string[]) => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8', env: ENV, stdio: 'pipe' }).trim();

/** An "origin" with a PR (refs/pull/12/head, as GitHub keeps it) and the room's clone of it */
function setup() {
  const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'review-room-')));
  const origin = path.join(tmp, 'origin'), clone = path.join(tmp, 'web'), root = path.join(tmp, 'salas', 'review');
  execFileSync('git', ['init', '-q', '-b', 'main', origin], { env: ENV });
  writeFileSync(path.join(origin, 'a.txt'), 'one\n'); sh(origin, 'add', '.'); sh(origin, 'commit', '-qm', 'base');
  sh(origin, 'checkout', '-qb', 'ABC-1-thing');
  writeFileSync(path.join(origin, 'a.txt'), 'two\n'); sh(origin, 'commit', '-qam', 'pr');
  const head = sh(origin, 'rev-parse', 'HEAD');
  sh(origin, 'update-ref', 'refs/pull/12/head', head); sh(origin, 'checkout', '-q', 'main');
  execFileSync('git', ['clone', '-q', origin, clone], { env: ENV });
  return { tmp, origin, clone, root, head };
}
/** A new commit on the PR in the origin: its new head */
let pushes = 0;
function push(origin: string) {
  sh(origin, 'checkout', '-q', 'ABC-1-thing');
  writeFileSync(path.join(origin, 'a.txt'), `push ${++pushes}\n`); sh(origin, 'commit', '-qam', 'more');
  const head = sh(origin, 'rev-parse', 'HEAD');
  sh(origin, 'update-ref', 'refs/pull/12/head', head); sh(origin, 'checkout', '-q', 'main');
  return head;
}
const node = (head: string, o: any = {}) => ({ number: 12, url: 'https://github.com/acme/web/pull/12', title: 'ABC-1 Thing', isDraft: false, updatedAt: '2026-11-20T10:00:00Z',
  headRefName: 'ABC-1-thing', headRefOid: head, baseRefName: 'main', author: { login: 'ana' }, repository: { nameWithOwner: 'acme/web' },
  reviewRequests: { nodes: [] }, latestOpinionatedReviews: { nodes: [] }, latestReviews: { nodes: [] }, ...o });

function room(s: ReturnType<typeof setup>, remote: { repo?: string } = { repo: 'acme/web' }) {
  const told: string[] = [], opened: string[] = [], closed: string[] = [], asked: { text: string; yes: () => Promise<void> }[] = [], notices: string[] = [];
  let answer: any = { data: { viewer: { login: 'me' }, requested: { nodes: [node(s.head)] }, reviewed: { nodes: [] } } };
  let sessions: SessionSummary[] = [], ai = false, state = 'MERGED', unsent = false;
  const read: string[][] = [];
  const ctx: CtxReviewRoom = {
    connection: async () => ({ real: true }),
    query: async () => answer,
    rooms: async () => [{ id: 'web', path: s.clone, repo: remote.repo }],
    root: () => s.root,
    git: async (cwd, args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: ENV, stdio: 'pipe' }),
    sessions: () => sessions,
    open: async (folder, text) => { opened.push(text); return 'sess-1'; },
    tell: async (folder, text) => { told.push(text); return true; },
    close: async id => { closed.push(id); sessions = sessions.map(x => x.id === id ? { ...x, state: 'closed' } : x); },
    jira: async () => ({ title: 'The thing', status: 'In review', description: 'Do the thing' }),
    trash: async paths => { for (const p of paths) rmSync(p, { recursive: true, force: true }); },
    ask: (text, yes) => { asked.push({ text, yes }); },
    notice: text => { notices.push(text); },
    changed: () => {},
    aiFollows: () => ai,
    states: async urls => { read.push(urls); if (state === 'fail') throw new Error('GitHub'); return Object.fromEntries(urls.map(u => [u, state])); },
    unsent: () => unsent,
  };
  const r = new ReviewRoom(s.tmp, ctx);
  return { r, told, opened, closed, asked, notices, set: (a: any) => { answer = a; }, setSessions: (x: SessionSummary[]) => { sessions = x; }, setAi: (x: boolean) => { ai = x; },
    setState: (x: string) => { state = x; }, setUnsent: (x: boolean) => { unsent = x; }, read };
}
const K = 'acme/web#12';
/** What the repo room's .git says: its refs, its worktrees, its last fetch (a copy must change none of it) */
const roomGit = (clone: string) => [sh(clone, 'for-each-ref'), sh(clone, 'worktree', 'list', '--porcelain'),
  existsSync(path.join(clone, '.git', 'worktrees')), existsSync(path.join(clone, '.git', 'FETCH_HEAD'))];
const empty = { data: { viewer: { login: 'me' }, requested: { nodes: [] }, reviewed: { nodes: [] } } };

describe('ReviewRoom', () => {
  it('lists a requested PR without touching anything until the Overseer opens it', async () => {
    const s = setup(), x = room(s);
    await x.r.poll();
    expect(x.r.reviews().map(v => [v.key, v.column, v.started])).toEqual([['acme/web#12', 'review', false]]);
    expect(existsSync(s.root)).toBe(false);
  });

  it('opening it checks out the PR detached at its head as its folder, nothing of it in the repo room, and starts its conversation with the task', async () => {
    const s = setup(), x = room(s), before = roomGit(s.clone);
    await x.r.poll();
    expect(await x.r.open(K)).toBe('sess-1');
    const dir = path.join(s.root, 'web-12');
    expect(sh(dir, 'rev-parse', 'HEAD')).toBe(s.head);
    expect(sh(dir, 'branch', '--show-current')).toBe('');
    expect(x.opened[0]).toContain('acme/web#12');
    expect(x.opened[0]).toContain('Do the thing');
    // what to review and the deliverable: its review page, posting nothing
    expect(x.opened[0]).toContain(s.head.slice(0, 12));
    expect(x.opened[0]).toContain('save_review_draft');
    expect(x.r.reviewOf(path.join(dir, 'src'))).toMatchObject({ folder: dir, pr: { url: 'https://github.com/acme/web/pull/12', head: s.head } });
    expect(x.r.reviewOf(s.root)).toBeUndefined();
    // a repository of its own: not in the room's `git worktree list`, nothing added to the room's .git
    expect(statSync(path.join(dir, '.git')).isDirectory()).toBe(true);
    expect((await worktreeList(s.clone)).map(w => w.path)).toEqual([s.clone]);
    expect(roomGit(s.clone)).toEqual(before);
    expect(x.r.startedReviews()).toEqual([{ key: K, task: 'ABC-1', folder: dir, title: 'ABC-1 Thing', repos: ['acme/web'], number: 12, column: 'review' }]);
  });

  it('follows new commits when nothing was changed in the copy, and says so when something was', async () => {
    const s = setup(), x = room(s), before = roomGit(s.clone);
    await x.r.poll(); await x.r.open(K);
    const dir = path.join(s.root, 'web-12');
    const second = push(s.origin);
    x.set({ data: { viewer: { login: 'me' }, requested: { nodes: [node(second)] }, reviewed: { nodes: [] } } });
    await x.r.poll();
    expect(sh(dir, 'rev-parse', 'HEAD')).toBe(second);
    expect(roomGit(s.clone)).toEqual(before);   // fetched in the copy, not in the room
    expect(x.told.at(-1)).toContain(second.slice(0, 7));
    writeFileSync(path.join(dir, 'a.txt'), 'mine\n');
    const third = push(s.origin);
    x.set({ data: { viewer: { login: 'me' }, requested: { nodes: [node(third)] }, reviewed: { nodes: [] } } });
    await x.r.poll();
    expect(sh(dir, 'rev-parse', 'HEAD')).toBe(second);
    expect(x.told.length).toBe(2);
  });

  it('a review started before its room\'s remote was read gets its copy once the remote is known', async () => {
    const s = setup(), remote: { repo?: string } = {}, x = room(s, remote);
    await x.r.poll();
    await expect(x.r.prepare('https://github.com/acme/web/pull/12')).rejects.toThrow();   // no room yet: no copy
    // its plain review, from the diff: a page of its own all the same
    await x.r.open(K);
    expect(x.opened[0]).toContain('gh pr diff 12 -R acme/web');
    expect(x.opened[0]).toContain('save_review_draft');
    expect(x.r.reviewOf(path.join(s.root, 'web-12'))?.pr.number).toBe(12);
    remote.repo = 'acme/web';
    const dir = path.join(s.root, 'web-12');
    expect(await x.r.prepare('https://github.com/acme/web/pull/12')).toBe(dir);
    expect(sh(dir, 'rev-parse', 'HEAD')).toBe(s.head);
  });

  it('an AI review prepares the copy without a conversation, and tells the new commits itself once the copy moves', async () => {
    const s = setup(), x = room(s);
    await x.r.poll();
    const dir = path.join(s.root, 'web-12');
    expect(await x.r.prepare('https://github.com/acme/web/pull/12')).toBe(dir);
    expect(sh(dir, 'rev-parse', 'HEAD')).toBe(s.head);
    expect(x.opened).toEqual([]);
    expect(x.r.reviews()[0].started).toBe(true);
    expect(await x.r.prepare('https://github.com/acme/web/pull/12')).toBe(dir);   // the same copy again
    await expect(x.r.prepare('https://github.com/acme/web/pull/99')).rejects.toThrow();
    x.setAi(true);
    const second = push(s.origin);
    x.set({ data: { viewer: { login: 'me' }, requested: { nodes: [node(second)] }, reviewed: { nodes: [] } } });
    await x.r.poll();
    expect(sh(dir, 'rev-parse', 'HEAD')).toBe(second);   // moved once, here
    expect(x.told).toEqual([]);
    writeFileSync(path.join(dir, 'a.txt'), 'mine\n');
    const third = push(s.origin);
    x.set({ data: { viewer: { login: 'me' }, requested: { nodes: [node(third)] }, reviewed: { nodes: [] } } });
    await x.r.poll();
    expect(x.told.length).toBe(1);   // not moved: the conversation hears it from the room
  });

  it('a verdict moves the card; a request made again goes back to review and tells the conversation', async () => {
    const s = setup(), x = room(s);
    await x.r.poll(); await x.r.open(K);
    x.set({ data: { viewer: { login: 'me' }, requested: { nodes: [] }, reviewed: { nodes: [node(s.head, { latestOpinionatedReviews: { nodes: [{ state: 'CHANGES_REQUESTED', author: { login: 'me' } }] } })] } } });
    await x.r.poll();
    expect(x.r.reviews()[0].column).toBe('changes');
    x.set({ data: { viewer: { login: 'me' }, requested: { nodes: [node(s.head, { latestOpinionatedReviews: { nodes: [{ state: 'CHANGES_REQUESTED', author: { login: 'me' } }] } })] }, reviewed: { nodes: [] } } });
    await x.r.poll();
    expect(x.r.reviews()[0].column).toBe('review');
    expect(x.told.at(-1)).toContain('ana');
  });

  it('retires when no PR is left: waits for a working conversation, asks once with changes left, closes an idle one and removes everything', async () => {
    const s = setup(), x = room(s), before = roomGit(s.clone);
    await x.r.poll(); await x.r.open(K);
    const folder = path.join(s.root, 'web-12'), dir = folder;
    x.setSessions([{ id: 'sess-1', state: 'working', cwd: folder } as SessionSummary]);
    x.set(empty);
    await x.r.poll();
    expect(existsSync(dir)).toBe(true);
    x.setSessions([{ id: 'sess-1', state: 'idle', cwd: folder, background: 1 } as SessionSummary]);   // a subagent still running
    await x.r.poll();
    expect([existsSync(dir), x.closed]).toEqual([true, []]);
    x.setSessions([{ id: 'sess-1', state: 'idle', cwd: folder } as SessionSummary]);
    writeFileSync(path.join(dir, 'a.txt'), 'mine\n');
    await x.r.poll(); await x.r.poll();
    expect(x.asked.length).toBe(1);
    expect([existsSync(dir), x.closed]).toEqual([true, []]);   // the conversation stays while the Overseer decides
    await x.asked[0].yes();
    expect(x.closed).toEqual(['sess-1']);
    expect(existsSync(folder)).toBe(false);
    expect(roomGit(s.clone)).toEqual(before);   // the room's .git untouched
    expect(sh(s.clone, 'status', '--porcelain')).toBe('');
    expect(x.r.startedReviews()).toEqual([]);
  });

  it('a merged or closed PR with nothing changed retires by itself in one round, closing its idle conversation', async () => {
    const s = setup(), x = room(s);
    await x.r.poll(); await x.r.open(K);
    const folder = path.join(s.root, 'web-12');
    x.setSessions([{ id: 'sess-1', state: 'finished', cwd: folder } as SessionSummary, { id: 'other', state: 'idle', cwd: s.clone } as SessionSummary]);
    x.set(empty);
    await x.r.poll();
    expect([existsSync(folder), x.closed, x.asked.length, x.r.startedReviews()]).toEqual([false, ['sess-1'], 0, []]);
  });

  it('a review with nothing in it (its repo has no room) has no hologram unless it holds an unsent draft, and is never stale while its PR is open', async () => {
    const s = setup(), x = room(s, {});
    await x.r.poll(); await x.r.open(K);
    const folder = path.join(s.root, 'web-12');
    expect([existsSync(folder), existsSync(path.join(folder, '.git'))]).toEqual([true, false]);
    x.setSessions([{ id: 'sess-1', state: 'idle', cwd: folder } as SessionSummary]);
    expect(x.r.startedReviews().map(r => [r.key, r.number, r.column])).toEqual([[K, 12, 'review']]);   // its conversation is open
    x.setSessions([]);
    expect([x.r.startedReviews(), x.r.stale()]).toEqual([[], []]);
    x.setUnsent(true);
    expect(x.r.startedReviews().map(r => r.key)).toEqual([K]);   // its draft is on its review page, not in its folder
    // its PR left the board, still open: it stays, and isn't stale
    x.set(empty); x.setState('OPEN');
    await x.r.poll();
    expect([existsSync(folder), x.r.stale(), x.asked.length]).toEqual([true, [], 0]);
  });

  it('a PR off the board retires only once GitHub says it is merged or closed: still open, not read or a failed read keep it', async () => {
    const s = setup(), x = room(s);
    await x.r.poll(); await x.r.open(K);
    const folder = path.join(s.root, 'web-12');
    x.set(empty); x.setState('fail');
    await x.r.poll();
    x.setState('OPEN');
    await x.r.poll();
    expect([existsSync(folder), x.r.stale(), x.read.length]).toEqual([true, [], 2]);
    await x.r.poll();
    expect(x.read.length).toBe(2);   // an open one is read again after a while, not every round
    await x.r.finish(K);   // «Done with this review» by hand
    expect(existsSync(folder)).toBe(false);
  });

  it('work not sent asks the Overseer before a merged PR\'s review goes: a file left in the copy, files in a folder with no copy, an unsent draft', async () => {
    const s = setup(), x = room(s);
    await x.r.poll(); await x.r.open(K);
    const folder = path.join(s.root, 'web-12');
    writeFileSync(path.join(folder, 'review-draft.md'), 'my draft\n');   // untracked: still work
    x.set(empty);
    await x.r.poll(); await x.r.poll();
    expect([x.asked.length, existsSync(folder)]).toEqual([1, true]);
    expect(x.asked[0].text).toContain('web-12');
    await x.asked[0].yes();
    expect(existsSync(folder)).toBe(false);
    // no room: a draft file in its folder, and a draft on its review page
    const t2 = setup(), y = room(t2, {});
    await y.r.poll(); await y.r.open(K);
    const f2 = path.join(t2.root, 'web-12');
    writeFileSync(path.join(f2, 'review-draft.md'), 'x\n');
    y.setUnsent(true); y.set(empty);
    await y.r.poll();
    expect([y.asked.length, existsSync(f2)]).toEqual([1, true]);
    expect(y.asked[0].text).toMatch(/review-draft|web-12/);
  });

  it('review_start: a PR by its URL, owner/repo#n or folder name opens the board\'s way, and a folder removed by hand is made again', async () => {
    const s = setup(), x = room(s);
    await x.r.poll();
    const folder = path.join(s.root, 'web-12');
    expect(await x.r.openRef('https://github.com/acme/web/pull/12')).toEqual({ key: K, folder, id: 'sess-1' });
    expect(sh(folder, 'rev-parse', 'HEAD')).toBe(s.head);
    rmSync(folder, { recursive: true, force: true });   // as the dweller did by hand
    expect((await x.r.openRef('web-12')).key).toBe(K);
    expect(sh(folder, 'rev-parse', 'HEAD')).toBe(s.head);
    expect(x.r.startedReviews().map(r => r.key)).toEqual([K]);
    expect((await x.r.openRef('Acme/Web#12')).key).toBe(K);
    await expect(x.r.openRef('acme/web#99')).rejects.toThrow();
    expect(x.opened).toHaveLength(3);
  });

  it('the one-time cleanup lists a review whose PR left the board before the round retires it', async () => {
    const s = setup(), x = room(s);
    await x.r.poll(); await x.r.open(K);
    const folder = path.join(s.root, 'web-12');
    x.setSessions([{ id: 'sess-1', state: 'working', cwd: folder } as SessionSummary]);
    x.set(empty);
    await x.r.poll();
    expect(x.r.stale()).toEqual([{ key: K, title: 'ABC-1 Thing', why: 'gone' }]);
    x.setSessions([]);
    await x.r.cleanStale([K]);
    expect([existsSync(folder), x.r.stale()]).toEqual([false, []]);
  });

  it('a failed read never retires anything', async () => {
    const s = setup(), x = room(s);
    await x.r.poll(); await x.r.open(K);
    x.set({ errors: [{ message: 'rate limited' }] });
    await expect(x.r.poll()).rejects.toThrow('rate limited');
    expect(existsSync(path.join(s.root, 'web-12'))).toBe(true);
  });

  it('«Done with this review» removes it now, and the PR stays on the board', async () => {
    const s = setup(), x = room(s);
    await x.r.poll(); await x.r.open(K);
    await x.r.finish(K);
    expect(existsSync(path.join(s.root, 'web-12'))).toBe(false);
    expect(x.r.reviews().map(v => [v.key, v.started])).toEqual([[K, false]]);
  });

  it('a review of a task across repos, as saved before, becomes one per PR keeping its folder and worktree', () => {
    const old = { 'ABC-1': { folder: '/r/ABC-1', prs: {
      'https://github.com/acme/web/pull/12': { dir: '/r/ABC-1/web-12', head: 'h1', column: 'review', number: 12, repo: 'acme/web' },
      'https://github.com/acme/api/pull/3': { head: 'h2', column: 'changes', number: 3, repo: 'Acme/Api' } } } };
    expect(startedOf(old)).toEqual({
      'acme/web#12': { folder: '/r/ABC-1', dir: '/r/ABC-1/web-12', url: 'https://github.com/acme/web/pull/12', head: 'h1', column: 'review', number: 12, repo: 'acme/web', title: '', task: 'ABC-1' },
      'acme/api#3': { folder: '/r/ABC-1', url: 'https://github.com/acme/api/pull/3', head: 'h2', column: 'changes', number: 3, repo: 'Acme/Api', title: '', task: 'ABC-1' },
    });
    const now = startedOf(old);
    expect(startedOf(now)).toEqual(now);
  });

  it('a copy from before, a worktree of the room, is made again as a copy once nothing is open or changed in it', async () => {
    const s = setup();
    const folder = path.join(s.root, 'web-12');
    sh(s.clone, 'fetch', '-q', 'origin', 'pull/12/head'); sh(s.clone, 'worktree', 'add', '-q', '--detach', folder, s.head);
    writeFileSync(path.join(s.tmp, 'reviews.json'), JSON.stringify({ started: { [K]: { folder, dir: folder, url: 'https://github.com/acme/web/pull/12',
      head: s.head, column: 'review', number: 12, repo: 'acme/web', title: 'ABC-1 Thing' } } }));
    const y = room(s);
    // an open conversation, then a loose file: it stays a worktree
    y.setSessions([{ id: 'sess-1', state: 'idle', cwd: folder } as SessionSummary]);
    await y.r.poll();
    expect(statSync(path.join(folder, '.git')).isFile()).toBe(true);
    y.setSessions([]);
    writeFileSync(path.join(folder, 'notes.md'), 'mine\n');
    await y.r.poll();
    expect(statSync(path.join(folder, '.git')).isFile()).toBe(true);
    rmSync(path.join(folder, 'notes.md'));
    await y.r.poll();
    expect(statSync(path.join(folder, '.git')).isDirectory()).toBe(true);
    expect(sh(folder, 'rev-parse', 'HEAD')).toBe(s.head);
    expect((await worktreeList(s.clone)).map(w => w.path)).toEqual([s.clone]);
    expect(sh(s.clone, 'worktree', 'list', '--porcelain')).not.toContain('web-12');
  });

  it('retiring a migrated review leaves the folder it shares with another one', async () => {
    const s = setup();
    const folder = path.join(s.root, 'ABC-1'), dir = path.join(folder, 'web-12');
    sh(s.clone, 'fetch', '-q', 'origin', 'pull/12/head'); sh(s.clone, 'worktree', 'add', '-q', '--detach', dir, s.head);
    writeFileSync(path.join(s.tmp, 'reviews.json'), JSON.stringify({ started: { 'ABC-1': { folder, prs: {
      'https://github.com/acme/web/pull/12': { dir, head: s.head, column: 'review', number: 12, repo: 'acme/web' },
      'https://github.com/acme/api/pull/3': { head: 'h2', column: 'review', number: 3, repo: 'acme/api' } } } } }));
    const y = room(s);
    await y.r.poll();
    expect(existsSync(folder)).toBe(true);   // acme/web#12 is still asked for; acme/api#3 left and retired
    expect(y.r.startedReviews().map(r => r.key)).toEqual([K]);
    await y.r.finish(K);
    expect(existsSync(folder)).toBe(false);
  });
});


describe('reviewLook', () => {
  it("keeps a review's look while its repo room's remote is unread, instead of flipping to the Review room's", () => {
    const remi = { author: 'remi' };
    expect(reviewLook([remi], false, 'lupe')).toBe('remi');
    // the same review before the remote is read (startup, a failed read): its last look, not Lupe's
    expect(reviewLook([undefined], true, 'lupe', 'remi')).toBe('remi');
    expect(reviewLook([remi], true, 'lupe', 'remi')).toBe('remi');
    // never seen yet: Lupe's until it is known
    expect(reviewLook([undefined], true, 'lupe')).toBe('lupe');
    // every remote read and no room: Lupe's for good
    expect(reviewLook([undefined], false, 'lupe', 'remi')).toBe('lupe');
    // PRs of two rooms: Lupe's
    expect(reviewLook([remi, { author: 'lola' }], false, 'lupe', 'remi')).toBe('lupe');
  });
});
