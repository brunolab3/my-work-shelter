import { describe, it, expect } from 'vitest';
import { plainTalkers } from './talkers';
import { stateOf } from '../ui/copies';

const state = { rooms: [{ id: 'r1', name: 'Repo', path: '/r1' }, { id: 'r2', name: 'Other', path: '/r2' }], dwellers: [{ id: 'a', name: 'Ann', roomId: 'r1' }, { id: 'b', name: 'Bo', roomId: 'r2' }] };
const wt = (path: string, author?: string) => ({ path, branch: 'feat', main: false, changes: 2, advanced: 0, ...(author ? { author } : {}) });
const s = (id: string, dwellerId: string, cwd: string, state: string, extra: any = {}) => ({ id, dwellerId, roomId: 'r1', cwd, state, updated: 1, created: 1, ...extra });

describe('plain client talkers (the world without 3D)', () => {
  it('a dweller shows its most urgent conversation outside worktrees; the worktree is its copy, with its own', () => {
    const repos: any = { r1: { worktrees: [{ path: '/r1', main: true }, wt('/r1/.claude/worktrees/x', 'a')] } };
    const sessions: any = { s1: s('s1', 'a', '/r1', 'idle'), s2: s('s2', 'a', '/r1', 'waiting', { pending: { title: 'OK?' } }), s3: s('s3', 'a', '/r1/.claude/worktrees/x', 'error', { error: 'boom' }) };
    const { dwellers, copies } = plainTalkers(state, repos, sessions);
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
    const { copies } = plainTalkers(state, {}, sessions);
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatchObject({ id: 'holo:/r1/.claude/worktrees/new', state: 'working', detail: 'editing', copy: { authorId: 'a' } });
  });
});
