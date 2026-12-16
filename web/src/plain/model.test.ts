import { describe, it, expect } from 'vitest';
import { sidebar, stepTask, taskPlaces, matches, finishedTasks, taskId } from './model';

const wt = (path: string, branch: string, main = false) => ({ path, branch, main, changes: 0, advanced: 0 });
const repo = (worktrees: any[]) => ({ path: '/r', exists: true, isGit: true, changes: 0, type: 'node', worktrees });
const session = (id: string, roomId: string, cwd: string, extra: any = {}) => ({ id, dwellerId: 'd', roomId, cwd, state: 'idle', unread: false, title: '', pendingCount: 0, helpers: [], tools: 0, turns: 0, created: 0, updated: 0, ...extra });

const state = { rooms: [{ id: 'v', name: 'Vault', type: 'vault' }, { id: 'a', name: 'Alpha', type: 'repo' }, { id: 'd', name: 'Disco', type: 'disco' }, { id: 'b', name: 'Beta', type: 'repo' }, { id: 'g', name: 'Git', type: 'git' }], settings: { comRoomOrder: ['b'] } };
const repos: any = {
  a: repo([wt('/a', 'main', true), wt('/a/.claude/worktrees/shelter-zeta--1', 'worktree-shelter-zeta--1'), wt('/a/.claude/worktrees/ABC-12', 'ABC-12-fix')]),
  b: repo([wt('/b', 'main', true)]),
};
const sessions: any = {
  s1: session('s1', 'a', '/a/.claude/worktrees/ABC-12', { state: 'waiting' }),
  s2: session('s2', 'a', '/a', { unread: true }),
  s3: session('s3', 'a', '/a/.claude/worktrees/ABC-12', { state: 'closed' }),
};

describe('plain sidebar', () => {
  const rooms = sidebar(state, repos, sessions), alpha = rooms[1];
  it('groups rooms by section, in the saved order within each, without the game-only rooms', () => {
    expect(rooms.map(r => `${r.section}:${r.id}`)).toEqual(['rooms:b', 'rooms:a', 'work:g', 'vault:v']);
  });
  it('lists each room\'s tasks by key, without the main copy', () => {
    expect(alpha.tasks.map(t => t.key)).toEqual(['ABC-12', 'zeta']);
  });
  it('a task\'s id is its room and folder, with or without a trailing slash', () => {
    expect(alpha.tasks[0].id).toBe(taskId('a', '/a/.claude/worktrees/ABC-12/'));
  });
  it('marks a task worked in by a dweller as a hologram in its task color', () => {
    expect(alpha.tasks.map(t => t.hologram)).toEqual([true, false]);
    expect(alpha.tasks[0].color).toMatch(/^#/);
  });
  it('counts open conversations per task and room, with the most urgent state', () => {
    const abc = alpha.tasks[0];
    expect([abc.conversations, abc.urgency]).toEqual([1, 'waiting']);
    expect([alpha.conversations, alpha.urgency]).toEqual([2, 'waiting']);
    expect(alpha.tasks[1].urgency).toBe('idle');
  });
  it('jumps between tasks, wrapping', () => {
    const l = taskPlaces(rooms);
    expect(stepTask(rooms, undefined, 1)).toEqual(l[0]);
    expect(stepTask(rooms, l[1], 1)).toEqual(l[0]);
    expect(stepTask(rooms, l[0], -1)).toEqual(l[1]);
    expect(stepTask([], undefined, 1)).toBeUndefined();
  });
  it('finds finished tasks: every PR of the task merged or closed, at least one', () => {
    const pr = (n: number, branch: string, state: string) => ({ number: n, branch, title: '', state });
    expect(finishedTasks(rooms, [pr(1, 'ABC-12-fix', 'merged'), pr(2, 'ABC-12-more', 'closed')]).map(x => x.task.key)).toEqual(['ABC-12']);
    expect(finishedTasks(rooms, [pr(1, 'ABC-12-fix', 'merged'), pr(2, 'ABC-12-more', 'open')])).toEqual([]);
  });
  it('matches rooms and tasks by every word typed', () => {
    expect(matches(rooms, 'alpha abc').map(m => m.label)).toEqual(['ABC-12']);
    expect(matches(rooms, 'beta').map(m => m.label)).toEqual(['Beta']);
  });
});
