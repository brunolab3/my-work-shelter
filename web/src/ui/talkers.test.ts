import { describe, it, expect } from 'vitest';
import { talkers, authorOf, mostUrgent, shownWorktrees, MAX_COPIES_BY_ROOM } from './talkers';
import { stateOf, copyTask, copyCaption } from './copies';

const state = { rooms: [{ id: 'r1', name: 'Repo', path: '/r1' }, { id: 'r2', name: 'Other', path: '/r2' }], dwellers: [{ id: 'a', name: 'Ann', roomId: 'r1' }, { id: 'b', name: 'Bo', roomId: 'r2' }] };
const wt = (path: string, author?: string) => ({ path, branch: 'feat', main: false, changes: 2, advanced: 0, ...(author ? { author } : {}) });
const s = (id: string, dwellerId: string, cwd: string, state: string, extra: any = {}) => ({ id, dwellerId, roomId: 'r1', cwd, state, updated: 1, created: 1, ...extra });

describe('talkers (what the world and the plain client publish)', () => {
  it('a dweller shows its most urgent conversation outside worktrees; the worktree is its copy, with its own', () => {
    const repos: any = { r1: { worktrees: [{ path: '/r1', main: true }, wt('/r1/.claude/worktrees/x', 'a')] } };
    const sessions: any = { s1: s('s1', 'a', '/r1', 'idle'), s2: s('s2', 'a', '/r1', 'waiting', { pending: { title: 'OK?' } }), s3: s('s3', 'a', '/r1/.claude/worktrees/x', 'error', { error: 'boom' }) };
    const { dwellers, copies } = talkers(state, repos, sessions);
    expect(dwellers.find(h => h.id === 'a')).toMatchObject({ room: 'r1', state: 'waiting', detail: 'OK?', sessionId: 's2' });
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatchObject({ id: 'holo:/r1/.claude/worktrees/x', room: 'r1', state: 'error', sessionId: 's3', copy: { authorId: 'a', changes: 2 } });
  });

  it('a conversation\'s state and line, as the world\'s figures show it', () => {
    expect(stateOf(undefined)).toEqual({ state: 'idle', detail: '' });
    expect(stateOf(s('x', 'a', '/r1', 'working', { activity: { mode: 'think', text: 'hm' } }) as any)).toEqual({ state: 'thinking', detail: 'hm' });
    expect(stateOf(s('x', 'a', '/r1', 'finished', { unread: false, title: 'T' }) as any)).toEqual({ state: 'idle', detail: 'T' });
    expect(stateOf(s('x', 'a', '/r1', 'finished', { unread: true, title: 'T' }) as any).state).toBe('finished');
  });

  it('a worktree a conversation just made is a copy too; without a known author it goes to one of its room', () => {
    const sessions: any = { s1: s('s1', 'zz', '/r1/.claude/worktrees/new/sub', 'working', { activity: { mode: 'write', text: 'editing' } }) };
    const { copies } = talkers(state, {}, sessions);
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatchObject({ id: 'holo:/r1/.claude/worktrees/new', state: 'working', detail: 'editing', copy: { authorId: 'a' } });
  });

  it('the most urgent conversation: waiting, failed, unread, working, the rest; the latest within one; never a closed one', () => {
    const l: any[] = [s('a', 'a', '/r1', 'working', { updated: 5 }), s('b', 'a', '/r1', 'finished', { unread: true }), s('c', 'a', '/r1', 'closed')];
    expect(mostUrgent(l)?.id).toBe('b');
    expect(mostUrgent([...l, s('d', 'a', '/r1', 'error'), s('e', 'a', '/r1', 'waiting')] as any)?.id).toBe('e');
    expect(mostUrgent([s('f', 'a', '/r1', 'idle', { updated: 1 }), s('g', 'a', '/r1', 'idle', { updated: 9 })] as any)?.id).toBe('g');
    expect(mostUrgent([s('c', 'a', '/r1', 'closed')] as any)).toBeUndefined();
  });

  it('an unknown author is always the same dweller of its room, or of any room when it has none', () => {
    const hs = [{ id: 'a', room: 'r1' }, { id: 'b', room: 'r1' }, { id: 'c', room: 'r2' }];
    const w: any = wt('/r1/.claude/worktrees/y');
    expect(authorOf({ ...w, author: 'c' }, hs, hs.filter(h => h.room === 'r1'), h => h.id)?.id).toBe('c');
    const picked = authorOf(w, hs, hs.filter(h => h.room === 'r1'), h => h.id);
    expect(['a', 'b']).toContain(picked?.id);
    expect(authorOf(w, hs, hs.filter(h => h.room === 'r1'), h => h.id)).toBe(picked);
    expect(authorOf(w, hs, [], h => h.id)).toBeDefined();
    expect(authorOf(w, [], [], h => h)).toBeUndefined();
  });

  it(`up to ${MAX_COPIES_BY_ROOM} copies per room`, () => {
    const list = [...Array(MAX_COPIES_BY_ROOM + 2)].map((_, i) => ({ room: 'r1', i })).concat({ room: 'r2', i: 99 });
    expect(shownWorktrees(list).map(x => x.i)).toEqual([...Array(MAX_COPIES_BY_ROOM).keys(), 99]);
  });

  it('reviews of stacked PRs of one task: one hologram each, the task\'s colour, the PR number in the caption', () => {
    const review = (n: number) => ({ path: `/rv/web-${n}`, branch: '', main: false, changes: 0, advanced: 0, author: 'a', review: { key: `acme/web#${n}`, task: 'MUSIC-1053', title: `MUSIC-1053 part ${n}`, repos: ['acme/web'] } });
    const repos: any = { review: { worktrees: [review(93), review(94)] } };
    const { copies } = talkers({ ...state, rooms: [...state.rooms, { id: 'review', name: 'Review', path: '/rv' }] }, repos, {});
    expect(copies.map(c => c.id)).toEqual(['holo:/rv/web-93', 'holo:/rv/web-94']);
    expect([review(93), review(94)].map(copyTask)).toEqual(['MUSIC-1053', 'MUSIC-1053']);
    expect(copyCaption(review(94))).toBe('MUSIC-1053 #94 · MUSIC-1053 part 94 · web');
    // a lone PR (no task): the PR itself; a compare reviewer: no task
    expect(copyCaption({ ...review(5), review: { key: 'acme/web#5', title: 'Fix', repos: ['acme/web'] } })).toBe('web#5 · Fix · web');
    expect(copyTask({ path: '/rv/reviewer-web', review: { key: 'reviewer:web', title: 'Web', repos: ['acme/web'] } })).toBeUndefined();
  });
});
