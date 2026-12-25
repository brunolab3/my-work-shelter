import { describe, it, expect } from 'vitest';
import { talkers, authorOf, mostUrgent, shownWorktrees, MAX_COPIES_BY_ROOM } from './talkers';
import { stateOf, copyTask, copyCaption, talkerPlace, asPlace } from './copies';

const state = { rooms: [{ id: 'r1', name: 'Repo', path: '/r1' }, { id: 'r2', name: 'Other', path: '/r2' }], dwellers: [{ id: 'a', name: 'Ann', roomId: 'r1' }, { id: 'b', name: 'Bo', roomId: 'r2' }] };
const wt = (path: string, room?: string) => ({ path, branch: 'feat', main: false, changes: 2, advanced: 0, ...(room ? { room } : {}) });
const s = (id: string, roomId: string, cwd: string, state: string, extra: any = {}) => ({ id, roomId, cwd, state, updated: 1, created: 1, ...extra });

describe('talkers (what the world and the plain client publish)', () => {
  it('a room\'s dweller shows its main copy\'s most urgent conversation; a worktree is its copy, with its own', () => {
    const repos: any = { r1: { worktrees: [{ path: '/r1', main: true }, wt('/r1/.claude/worktrees/x', 'r1')] } };
    const sessions: any = { s1: s('s1', 'r1', '/r1', 'idle'), s2: s('s2', 'r1', '/r1', 'waiting', { pending: { title: 'OK?' } }), s3: s('s3', 'r1', '/r1/.claude/worktrees/x', 'error', { error: 'boom' }), s4: s('s4', 'r2', '/r2', 'waiting') };
    const { dwellers, copies } = talkers(state, repos, sessions);
    expect(dwellers.find(h => h.id === 'a')).toMatchObject({ place: 'room:r1', room: 'r1', state: 'waiting', detail: 'OK?', sessionId: 's2' });
    expect(dwellers.find(h => h.id === 'b')).toMatchObject({ place: 'room:r2', sessionId: 's4' });
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatchObject({ id: 'wt:/r1/.claude/worktrees/x', place: 'wt:/r1/.claude/worktrees/x', room: 'r1', state: 'error', sessionId: 's3', copy: { authorId: 'a', changes: 2 } });
  });

  it('outside the 3D world a talker goes by its place, never its dweller (plain publishes them so)', () => {
    const repos: any = { r1: { worktrees: [{ ...wt('/r1/.claude/worktrees/ABC-12'), branch: 'x' }, wt('/r1/.claude/worktrees/zz', 'r1')] } };
    const { dwellers, copies } = talkers(state, repos, {});
    const ann = dwellers.find(h => h.id === 'a')!, [task, branch] = copies;
    expect([talkerPlace(ann), talkerPlace(task), talkerPlace(branch)]).toEqual(['Repo', 'Repo · ABC-12', 'Repo · feat']);
    expect(asPlace(ann)).toMatchObject({ id: 'a', place: 'room:r1', name: 'Repo', nickname: '' });
    expect(asPlace(task)).toMatchObject({ name: 'Repo · ABC-12', copy: { nameAuthor: 'Repo', nicknameAuthor: '', authorId: 'a' } });
    expect(JSON.stringify([...dwellers, ...copies].map(asPlace).map(h => [h.name, h.copy?.nameAuthor]))).not.toMatch(/Ann|Bo/);
  });

  it('a worktree whose task is another room\'s looks like that room\'s dweller', () => {
    const repos: any = { r1: { worktrees: [wt('/r1/.claude/worktrees/x', 'r2')] } };
    expect(talkers(state, repos, {}).copies[0]).toMatchObject({ room: 'r1', copy: { authorId: 'b' } });
  });

  it('a conversation\'s state and line, as the world\'s figures show it', () => {
    expect(stateOf(undefined)).toEqual({ state: 'idle', detail: '' });
    expect(stateOf(s('x', 'a', '/r1', 'working', { activity: { mode: 'think', text: 'hm' } }) as any)).toEqual({ state: 'thinking', detail: 'hm' });
    expect(stateOf(s('x', 'a', '/r1', 'finished', { unread: false, title: 'T' }) as any)).toEqual({ state: 'idle', detail: 'T' });
    expect(stateOf(s('x', 'a', '/r1', 'finished', { unread: true, title: 'T' }) as any).state).toBe('finished');
  });

  it('a worktree a conversation just made is a copy too, looking like its conversation\'s room\'s dweller', () => {
    const sessions: any = { s1: s('s1', 'r1', '/r1/.claude/worktrees/new/sub', 'working', { activity: { mode: 'write', text: 'editing' } }) };
    const { copies } = talkers(state, {}, sessions);
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatchObject({ id: 'wt:/r1/.claude/worktrees/new', state: 'working', detail: 'editing', copy: { authorId: 'a' } });
  });

  it('the most urgent conversation: waiting, failed, unread, working, the rest; the latest within one; never a closed one', () => {
    const l: any[] = [s('a', 'a', '/r1', 'working', { updated: 5 }), s('b', 'a', '/r1', 'finished', { unread: true }), s('c', 'a', '/r1', 'closed')];
    expect(mostUrgent(l)?.id).toBe('b');
    expect(mostUrgent([...l, s('d', 'a', '/r1', 'error'), s('e', 'a', '/r1', 'waiting')] as any)?.id).toBe('e');
    expect(mostUrgent([s('f', 'a', '/r1', 'idle', { updated: 1 }), s('g', 'a', '/r1', 'idle', { updated: 9 })] as any)?.id).toBe('g');
    expect(mostUrgent([s('c', 'a', '/r1', 'closed')] as any)).toBeUndefined();
  });

  it('a hologram looks like a review\'s look, else its room\'s dweller, else always the same dweller of where it stands (or any)', () => {
    const hs = [{ id: 'a', room: 'r1' }, { id: 'b', room: 'r1' }, { id: 'c', room: 'r2' }];
    const w: any = wt('/r1/.claude/worktrees/y'), id = (h: { id: string }) => h.id, room = (h: { room: string }) => h.room;
    expect(authorOf({ ...w, author: 'c', room: 'r1' }, hs, hs.filter(h => h.room === 'r1'), id, room)?.id).toBe('c');
    expect(authorOf({ ...w, room: 'r2' }, hs, hs.filter(h => h.room === 'r1'), id, room)?.id).toBe('c');
    const picked = authorOf(w, hs, hs.filter(h => h.room === 'r1'), id, room);
    expect(['a', 'b']).toContain(picked?.id);
    expect(authorOf(w, hs, hs.filter(h => h.room === 'r1'), id, room)).toBe(picked);
    expect(authorOf(w, hs, [], id, room)).toBeDefined();
    expect(authorOf(w, [], [], h => h, h => h)).toBeUndefined();
  });

  it(`up to ${MAX_COPIES_BY_ROOM} copies per room`, () => {
    const list = [...Array(MAX_COPIES_BY_ROOM + 2)].map((_, i) => ({ room: 'r1', i })).concat({ room: 'r2', i: 99 });
    expect(shownWorktrees(list).map(x => x.i)).toEqual([...Array(MAX_COPIES_BY_ROOM).keys(), 99]);
  });

  it('reviews of stacked PRs of one task: one hologram each, the task\'s colour, the PR number in the caption', () => {
    const review = (n: number) => ({ path: `/rv/web-${n}`, branch: '', main: false, changes: 0, advanced: 0, author: 'a', review: { key: `acme/web#${n}`, task: 'MUSIC-1053', title: `MUSIC-1053 part ${n}`, repos: ['acme/web'] } });
    const repos: any = { review: { worktrees: [review(93), review(94)] } };
    const { copies } = talkers({ ...state, rooms: [...state.rooms, { id: 'review', name: 'Review', path: '/rv' }] }, repos, {});
    expect(copies.map(c => c.id)).toEqual(['wt:/rv/web-93', 'wt:/rv/web-94']);
    expect([review(93), review(94)].map(copyTask)).toEqual(['MUSIC-1053', 'MUSIC-1053']);
    expect(copyCaption(review(94))).toBe('MUSIC-1053 web#94 · part 94');
    expect(copyCaption({ ...review(94), review: { ...review(94).review, column: 'approved' } })).toMatch(/^MUSIC-1053 web#94 · part 94 · (Approved|Aprobados)$/);
    // a lone PR (no task): the PR itself; a compare reviewer: no task
    expect(copyCaption({ ...review(5), review: { key: 'acme/web#5', title: 'Fix', repos: ['acme/web'] } })).toBe('web#5 · Fix');
    expect(copyTask({ path: '/rv/reviewer-web', review: { key: 'reviewer:web', title: 'Web', repos: ['acme/web'] } })).toBeUndefined();
  });

  it("on Windows a conversation in a worktree is its hologram's, whatever form its cwd comes in (backslashes, a drive letter's case)", () => {
    const win = { ...state, rooms: [{ id: 'r1', name: 'Repo', path: 'C:/work-shelter' }, state.rooms[1]] };
    const repos: any = { r1: { worktrees: [{ path: 'C:/work-shelter', main: true }, wt('C:/work-shelter/.claude/worktrees/shelter-shelter-link--p1ud', 'r1'), wt('C:/work-shelter/.claude/worktrees/shelter-windows-local-links--mrk1', 'r1')] } };
    const sessions: any = {
      main: s('main', 'r1', 'C:\\work-shelter', 'idle'),
      link: s('link', 'r1', 'C:\\work-shelter\\.claude\\worktrees\\shelter-shelter-link--p1ud', 'waiting', { pending: { title: 'OK?' } }),
      local: s('local', 'r1', 'c:\\work-shelter\\.claude\\worktrees\\shelter-windows-local-links--mrk1\\server', 'working'),
      fresh: s('fresh', 'r1', 'C:\\work-shelter\\.claude\\worktrees\\shelter-new--zz00', 'working'),
    };
    const { dwellers, copies } = talkers(win, repos, sessions);
    expect(dwellers.find(h => h.id === 'a')).toMatchObject({ sessionId: 'main' });
    expect(copies.map(c => [c.id, c.sessionId])).toEqual([
      ['wt:C:/work-shelter/.claude/worktrees/shelter-shelter-link--p1ud', 'link'],
      ['wt:C:/work-shelter/.claude/worktrees/shelter-windows-local-links--mrk1', 'local'],
      ['wt:C:/work-shelter/.claude/worktrees/shelter-new--zz00', 'fresh'],
    ]);
  });
});
