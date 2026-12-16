// The plain client's sidebar (no 3D): the rooms in the Overseer's order and, under each, its tasks (the worktrees that
// aren't its main copy) with how many conversations each has open and the most urgent one's state. Pure, for tests.
import type { InfoRepo, SessionSummary } from '@shared/protocol';
import { byRoomOrder, roomOrderOf } from '@shared/roomOrder';
import { pRTask, taskColor, worktreeTask } from '@shared/tasks';

/** The plain client's top tabs. Board and Deploy are pages; the rest list their rooms in the sidebar. The game-only
 *  rooms (hydroponics, gallery, disco, bodyshop) have none */
export const SECTIONS = ['board', 'rooms', 'planning', 'deploy', 'review', 'work', 'vault', 'settings'] as const;
export type Section = typeof SECTIONS[number];
const SECTION_OF: Record<string, Section> = { repo: 'rooms', logistics: 'planning', coordination: 'planning', review: 'review', git: 'work', comms: 'work', calendar: 'work', vault: 'vault', bridge: 'settings', gate: 'settings' };
export const sectionOf = (roomType: string): Section | undefined => SECTION_OF[roomType];
export const hasSidebar = (s: Section) => s !== 'board' && s !== 'deploy';

export type Urgency = 'waiting' | 'error' | 'unread' | 'working' | 'idle';
// hologram: a dweller works in its worktree (an open conversation there), shown in the task's color
export interface PlainTask { id: string; key: string; branch: string; path: string; changes: number; conversations: number; urgency: Urgency; hologram: boolean; color: string }
export interface PlainRoom { id: string; name: string; type: string; section: Section; conversations: number; urgency: Urgency; tasks: PlainTask[] }

const RANK: Record<Urgency, number> = { waiting: 0, error: 1, unread: 2, working: 3, idle: 4 };
const urgencyOf = (s: SessionSummary): Urgency =>
  s.state === 'waiting' || s.pendingCount > 0 ? 'waiting' : s.state === 'error' ? 'error' : s.unread ? 'unread'
    : s.state === 'working' || s.state === 'starting' || (s.background ?? 0) > 0 ? 'working' : 'idle';
const mostUrgent = (l: SessionSummary[]): Urgency => l.map(urgencyOf).reduce<Urgency>((a, b) => (RANK[b] < RANK[a] ? b : a), 'idle');
const trim = (p: string) => p.replace(/\/+$/, '');
/** A task's id: its room and its worktree's folder */
export const taskId = (roomId: string, path: string) => `${roomId}:${trim(path)}`;
const inFolder = (s: SessionSummary, path: string) => { const p = trim(path), w = trim(s.worktree ?? s.cwd); return w === p || w.startsWith(p + '/'); };

/** Every room the plain client shows, by section and then in the saved order (`comRoomOrder`), each one's tasks by key */
export function sidebar(state: any, repos: Record<string, InfoRepo>, sessions: Record<string, SessionSummary>): PlainRoom[] {
  const open = Object.values(sessions).filter(s => s.state !== 'closed');
  const rooms: PlainRoom[] = ((state?.rooms ?? []) as any[]).filter(r => sectionOf(r.type)).map(r => {
    const mine = open.filter(s => s.roomId === r.id);
    const tasks = (repos[r.id]?.worktrees ?? []).filter(w => !w.main).map(w => {
      const its = mine.filter(s => inFolder(s, w.path));
      const key = worktreeTask(w) ?? w.branch ?? trim(w.path).split('/').pop()!;
      return { id: taskId(r.id, w.path), key, branch: w.branch, path: w.path, changes: w.changes, conversations: its.length, urgency: mostUrgent(its), hologram: its.length > 0, color: taskColor(key) };
    }).sort((a, b) => a.key.localeCompare(b.key));
    return { id: r.id, name: r.name, type: r.type, section: sectionOf(r.type)!, conversations: mine.length, urgency: mostUrgent(mine), tasks };
  });
  return SECTIONS.flatMap(x => byRoomOrder(rooms.filter(r => r.section === x), r => r.id, roomOrderOf(state?.settings)));
}

/** Every place one key jumps to, in sidebar order: each room's main copy (task undefined), then its tasks */
export interface Place { roomId: string; section: Section; task?: string }
export const places = (rooms: PlainRoom[]): Place[] => rooms.flatMap(r => [{ roomId: r.id, section: r.section }, ...r.tasks.map(t => ({ roomId: r.id, section: r.section, task: t.id }))]);
/** Only the tasks (the numbers 1–9 and j/k) */
export const taskPlaces = (rooms: PlainRoom[]): Place[] => places(rooms).filter(p => p.task);

/** The task `step` places away from `at` (wrapping); from nowhere, the first (or last, going back) */
export function stepTask(rooms: PlainRoom[], at: { task?: string } | undefined, step: 1 | -1): Place | undefined {
  const l = taskPlaces(rooms);
  if (!l.length) return undefined;
  const i = at?.task ? l.findIndex(p => p.task === at.task) : -1;
  return i < 0 ? l[step > 0 ? 0 : l.length - 1] : l[(i + step + l.length) % l.length];
}

/** The switcher's matches (⌘K): rooms and tasks whose name, key or branch hold every word typed */
export interface Match extends Place { label: string; detail: string }
export function matches(rooms: PlainRoom[], query: string): Match[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const all: Match[] = rooms.flatMap(r => [{ roomId: r.id, section: r.section, label: r.name, detail: '' },
    ...r.tasks.map(t => ({ roomId: r.id, section: r.section, task: t.id, label: t.key, detail: `${r.name} · ${t.branch}` }))]);
  return all.filter(m => words.every(w => `${m.label} ${m.detail}`.toLowerCase().includes(w)));
}

/** Finished tasks: a task worktree still in a room whose PRs (by task key, in that room's repo or any) are all merged
 *  or closed, at least one of them; what server/taskCleanup.ts removes once nothing is left in it */
export function finishedTasks<P extends { state: string; branch: string; title: string; number: number }>(rooms: PlainRoom[], prs: P[]) {
  return rooms.flatMap(r => r.tasks.map(task => ({ room: r.name, task, prs: prs.filter(p => pRTask(p) === task.key) })))
    .filter(x => x.prs.length > 0 && x.prs.every(p => p.state === 'merged' || p.state === 'closed'));
}
