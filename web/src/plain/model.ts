// The plain client's sidebar (no 3D): the rooms in the Overseer's order and, under each, its tasks (the worktrees that
// aren't its main copy) with how many conversations each has open and the most urgent one's state, the marks its
// dweller or hologram carries in the shelter (⏰ ✉ ⚑, shared/placeMarks.ts), a room's visitors and a task's row on
// its room's task board (title, PR rollup: shared/roomBoard.ts). Pure, for tests.
import type { InfoRepo, SessionSummary, Visitor } from '@shared/protocol';
import type { PRBoard } from '@shared/board';
import type { Review } from '@shared/reviews';
import type { ScheduledMessage } from '@shared/scheduled';
import { flaggedIds } from '@shared/flagged';
import { copyQueuedMark, flaggedMark, queuedMark, scheduledMarks, placeKey } from '@shared/placeMarks';
import { boardRows, type PRRollup } from '@shared/roomBoard';
import { byRoomOrder, roomOrderOf } from '@shared/roomOrder';
import { AREAS, isArea, sectorOf, type RepoArea } from '@shared/sectors';
import { taskColor, worktreeTask } from '@shared/tasks';
import { t } from '@shared/language';
import type { PanelId } from './slots';

/** The plain client's top tabs. Board, Planning (the Planning room's Jira board), Deploy (the Logistics room's
 *  deployment plan) and Review (the Review board with each review's conversation beside it) are pages; the rest list
 *  their rooms in the sidebar. The Logistics room (coordination) talks in Rooms; Settings has the game's options
 *  (OPTIONS, not a room), the Vault, the Gate and the Bridge. The game-only rooms (hydroponics, gallery, disco,
 *  bodyshop) have none */
export const SECTIONS = ['board', 'rooms', 'planning', 'deploy', 'review', 'work', 'settings'] as const;
export type Section = typeof SECTIONS[number];
const SECTION_OF: Record<string, Section> = { repo: 'rooms', logistics: 'planning', coordination: 'rooms', review: 'review', git: 'work', comms: 'work', calendar: 'work', vault: 'settings', bridge: 'settings', gate: 'settings', options: 'settings' };
/** Settings' first row: the game's options (Esc → Options: language, sound, dictation, memory), a sidebar entry of its
 *  own (no room has this id) */
export const OPTIONS = ':options';
export const sectionOf = (roomType: string): Section | undefined => SECTION_OF[roomType];
export const hasSidebar = (s: Section) => s !== 'board' && s !== 'planning' && s !== 'deploy' && s !== 'review';

/** A room's tabs, by its type, the first one where it opens: where one talks to a dweller (repo rooms, Logistics, the
 *  Bridge) the conversation and the room panel (shown by its ⋯, hasDots, not as a tab), or on a task the conversation
 *  and its PRs; Version Control its Git client; the rest (Comms, Calendar, Vault, Gate) only their board. Planning and
 *  Review are pages */
export function roomTabs(roomType: string, onTask: boolean): (PanelId | 'room')[] {
  if (hasDots(roomType)) return onTask ? ['conversation', 'taskprs'] : ['conversation', 'room'];
  return roomType === 'git' ? ['git'] : ['room'];
}

/** The rooms whose panel opens from their ⋯ (in the header and their sidebar row) rather than a tab of its own */
export const hasDots = (roomType: string) => roomType === 'repo' || roomType === 'coordination' || roomType === 'bridge';

/** The conversation rail's own actions: its changes and terminal and, on a task, merging and cleaning up or discarding
 *  its worktree (the copy's panel's, ui/worktreeActions.ts); not a review's copy, which the Review board retires (X) */
export type RailAction = 'changes' | 'terminal' | 'merge' | 'discard';
export const railActions = (onTask: boolean, roomType = ''): RailAction[] => ['changes', 'terminal', ...(onTask && roomType !== 'review' ? ['merge', 'discard'] as const : [])];

export type Urgency = 'waiting' | 'error' | 'unread' | 'working' | 'idle';
// hologram: a dweller works in its worktree (an open conversation there), shown in the task's color
// marks: ⏰ when, ✉ n, ⚑ (as the shelter's tags), on a task's hologram or a room's dweller (its main copy)
export interface Marks { scheduled?: string; queued?: string; flagged?: string }
// title: its Jira title, once read; pr: one state for its PRs in the room's repo, prs: how many
export interface PlainTask extends Marks { id: string; key: string; branch: string; path: string; changes: number; conversations: number; urgency: Urgency; hologram: boolean; color: string; title?: string; pr?: PRRollup; prs: number }
// visitors: conversations open outside the game in its folders; main: its main copy (its conversations, their state,
// and, for a room with a repo, its branch and changes)
export interface MainCopy { conversations: number; urgency: Urgency; branch?: string; changes?: number }
// group: its repo area (SavedRoom.area, as its sector: shared/sectors.ts), the only tag a room has; 'none' for the rest
export interface PlainRoom extends Marks { id: string; name: string; type: string; section: Section; group: Group; conversations: number; urgency: Urgency; visitors: number; main: MainCopy; tasks: PlainTask[] }
/** What the sidebar's marks come from besides the rooms (all live but the PRs, which are read every two minutes) */
export interface Extras { scheduled?: ScheduledMessage[]; visitors?: Visitor[]; prs?: PRBoard[]; title?: (key: string) => string | undefined; now?: number }

const RANK: Record<Urgency, number> = { waiting: 0, error: 1, unread: 2, working: 3, idle: 4 };
const urgencyOf = (s: SessionSummary): Urgency =>
  s.state === 'waiting' || s.pendingCount > 0 ? 'waiting' : s.state === 'error' ? 'error' : s.unread ? 'unread'
    : s.state === 'working' || s.state === 'starting' || (s.background ?? 0) > 0 ? 'working' : 'idle';
const mostUrgent = (l: SessionSummary[]): Urgency => l.map(urgencyOf).reduce<Urgency>((a, b) => (RANK[b] < RANK[a] ? b : a), 'idle');
const trim = (p: string) => p.replace(/\/+$/, '');
/** A task's id: its room and its worktree's folder */
export const taskId = (roomId: string, path: string) => `${roomId}:${trim(path)}`;
const inFolder = (s: SessionSummary, path: string) => { const p = trim(path), w = trim(s.worktree ?? s.cwd); return w === p || w.startsWith(p + '/'); };

/** The rooms' groups, in their headings' order: the repo areas (frontend, backend, critical) and then the rest */
export type Group = RepoArea | 'none';
export const GROUPS: Group[] = [...AREAS, 'none'];
const groupOf = (r: { type: string; id: string; area?: string }): Group => { const s = sectorOf(r.type, r.id, r.area).id; return isArea(s) ? s : 'none'; };

// what waits for the Overseer (a question, a permission, a plan) rises above the rest, which keep their order
const waitingFirst = <T extends { urgency: Urgency }>(l: T[]) => [...l.filter(x => x.urgency === 'waiting'), ...l.filter(x => x.urgency !== 'waiting')];

/** Every room the plain client shows, by section, then by group and then in the saved order (`comRoomOrder`), a room
 *  waiting for the Overseer first in its group; each one's tasks by key, the waiting ones first */
export function sidebar(state: any, repos: Record<string, InfoRepo>, sessions: Record<string, SessionSummary>, x: Extras = {}): PlainRoom[] {
  const open = Object.values(sessions).filter(s => s.state !== 'closed');
  const flagged = flaggedIds(state?.settings), scheduled = scheduledMarks(x.scheduled ?? [], id => repos[id]?.worktrees ?? [], x.now);
  const marks = (roomId: string, its: SessionSummary[], worktree?: string, queued = queuedMark(its)): Marks => {
    const m = { scheduled: scheduled.get(placeKey(roomId, worktree)), queued, flagged: flaggedMark(its, flagged) };
    return Object.fromEntries(Object.entries(m).filter(([, v]) => v)) as Marks;
  };
  const rooms: PlainRoom[] = ((state?.rooms ?? []) as any[]).filter(r => sectionOf(r.type)).map(r => {
    const mine = open.filter(s => s.roomId === r.id), worktrees = (repos[r.id]?.worktrees ?? []).filter(w => !w.main);
    // the room's task board rows, for each task's PR rollup
    const board = new Map(boardRows(r.id, r.path ?? repos[r.id]?.path ?? '', repos[r.id]?.worktrees ?? [], [], x.prs ?? []).map(b => [trim(b.path), b]));
    const tasks = worktrees.map(w => {
      const its = mine.filter(s => inFolder(s, w.path)), row = board.get(trim(w.path));
      const key = worktreeTask(w) ?? w.branch ?? trim(w.path).split('/').pop()!, title = x.title?.(key);
      return { id: taskId(r.id, w.path), key, branch: w.branch, path: w.path, changes: w.changes, conversations: its.length, urgency: mostUrgent(its), hologram: its.length > 0, color: taskColor(key),
        ...marks(r.id, its, w.path, copyQueuedMark(its, w)), ...(title ? { title } : {}), ...(row?.pr ? { pr: row.pr } : {}), prs: row?.prs ?? 0 };
    }).sort((a, b) => +(b.urgency === 'waiting') - +(a.urgency === 'waiting') || a.key.localeCompare(b.key));
    const onMain = mine.filter(s => !worktrees.some(w => inFolder(s, w.path))), copy = repos[r.id]?.worktrees.find(w => w.main);
    const main: MainCopy = { conversations: onMain.length, urgency: mostUrgent(onMain), ...(copy ? { branch: copy.branch, changes: copy.changes } : {}) };
    return { id: r.id, name: r.name, type: r.type, section: sectionOf(r.type)!, group: groupOf(r), conversations: mine.length, urgency: mostUrgent(mine), ...marks(r.id, onMain),
      visitors: (x.visitors ?? []).filter(v => v.roomId === r.id).length, main, tasks };
  });
  // Settings: the options, then the Vault, then the rest in the saved order (no groups there: no repo rooms)
  const options: PlainRoom = { id: OPTIONS, name: t('plain.options'), type: 'options', section: 'settings', group: 'none', conversations: 0, urgency: 'idle', visitors: 0, main: { conversations: 0, urgency: 'idle' }, tasks: [] };
  const first = (r: PlainRoom) => (r.type === 'vault' ? 0 : 1), saved = roomOrderOf(state?.settings);
  return SECTIONS.flatMap(x => {
    const l = GROUPS.flatMap(g => waitingFirst(byRoomOrder(rooms.filter(r => r.section === x && r.group === g), r => r.id, saved)));
    return x === 'settings' ? [options, ...l.sort((a, b) => first(a) - first(b))] : l;
  });
}

/** A list's rooms under their groups' headings, in GROUPS' order and each group's rooms as they come; `headed` false
 *  when every room is ungrouped (Work, Vault…), which then shows no heading */
export function grouped<T extends { group: Group }>(rooms: T[]): { headed: boolean; groups: { group: Group; rooms: T[] }[] } {
  const groups = GROUPS.map(group => ({ group, rooms: rooms.filter(r => r.group === group) })).filter(g => g.rooms.length);
  return { headed: groups.some(g => g.group !== 'none'), groups };
}
/** The room ⇧↑ / ⇧↓ moves `room` onto: its neighbour `step` away in its own group's list, if any */
export function stepRoom<T extends { id: string; group: Group }>(list: T[], room: string, step: 1 | -1): string | undefined {
  const r = list.find(x => x.id === room); if (!r) return undefined;
  const mine = list.filter(x => x.group === r.group);
  return mine[mine.indexOf(r) + step]?.id;
}
/** A room's initials for the folded sidebar's strip: the first letters of its first two words (Command Bridge → CB,
 *  qa-alpha → QA, Vault → VA) */
export function initials(name: string): string {
  const words = name.split(/[\s\-_./]+/).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? '').slice(0, 2)).toUpperCase();
}

/** What the plain client shows while the live data isn't there, or isn't live: the first state (the server's
 *  welcome) not in yet, connecting or reading; the link down after it, reconnecting (the panels' data is stale); the
 *  server restarting («Restart the game»: the page reloads when it's back). Ready only with a welcome since the last
 *  (re)connection */
export type LoadPhase = 'ready' | 'connecting' | 'reading' | 'reconnecting' | 'restarting';
export const loadPhase = (x: { connected: boolean; restarting: boolean; synced: boolean; loadedOnce: boolean }): LoadPhase =>
  x.restarting ? 'restarting' : x.synced ? 'ready' : x.connected ? 'reading' : x.loadedOnce ? 'reconnecting' : 'connecting';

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

/** The place a view's conversation is in (its main area, Conversation.tsx): on a task, its worktree's (once its
 *  holographic copy is known); otherwise the room's main copy */
export function placeOfView(roomId: string, taskPath: string | undefined, copies: { place: string; room: string; copy?: { path: string } }[]): string | undefined {
  if (taskPath) return copies.find(c => c.room === roomId && trim(c.copy?.path ?? '') === trim(taskPath))?.place;
  return 'room:' + roomId;
}
/** Where «go to» (`shelter:go`, world.ts) takes the view: `talker` is the place's (its room may differ from `roomId`),
 *  `roomType` that room's. A worktree's place is its room's task, a room's its main copy (task null), a room alone keeps
 *  its view (task undefined) and, already in front, doesn't move (`go` false); `talk` shows its conversation tab. Talking
 *  to a review (`review`: the Review room's main copy, a compare reviewer, or a PR's review, whose copy may be in its
 *  repo's room; the board's Enter, «Review», «💬 open conversation») docks it beside the Review board (`dock`) */
export function goTarget(roomId: string | undefined, place: string | undefined, talker: { room: string } | undefined, roomType: string | undefined, current: string | undefined, talk = false, review = false):
  { go: boolean; roomId?: string; section: Section; task?: string | null; panel?: 'conversation'; dock?: string } {
  if (talk && talker && place && (review || roomType === 'review')) return { go: false, section: 'review', dock: place };
  const room = talker?.room ?? roomId;
  const task = talker && place?.startsWith('wt:') ? taskId(room!, place.slice(3)) : talker ? null : undefined;
  const panel = talker && talk ? 'conversation' as const : undefined;
  return { go: !!room && (task !== undefined || room !== current), roomId: room, section: (roomType && sectionOf(roomType)) || 'rooms', task, ...(panel ? { panel } : {}) };
}
/** The Review page's side list: the Review room's main copy and every open review (a PR's copy, started from the board;
 *  compare reviewers retire by themselves and are left out), each with its conversations' most urgent state. `copies`:
 *  the Review room's copies' folders, whose conversations aren't its main copy's */
export interface ReviewRow { place: string; key?: string; label: string; title?: string; conversations: number; urgency: Urgency }
export function reviewRows(reviews: Review[], sessions: Record<string, SessionSummary>, roomName: string, copies: string[] = []): ReviewRow[] {
  const open = Object.values(sessions).filter(s => s.state !== 'closed');
  const onMain = open.filter(s => s.roomId === 'review' && !copies.some(f => inFolder(s, f)) && !reviews.some(r => r.folder && inFolder(s, r.folder)));
  return [{ place: 'room:review', label: roomName, conversations: onMain.length, urgency: mostUrgent(onMain) },
    ...reviews.filter(r => r.started && r.folder).map(r => {
      const its = open.filter(s => inFolder(s, r.folder!));
      return { place: 'wt:' + r.folder, key: r.key, label: r.task ?? r.key, title: r.title, conversations: its.length, urgency: mostUrgent(its) };
    })];
}

/** The shell's own single keys (1–9 a task, j/k the next or previous one, t its terminal, [ pins or folds the sidebar): typing them away from the
 *  composer jumps instead of writing */
export const isJumpKey = (e: { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean }) => !e.metaKey && !e.ctrlKey && !e.altKey && /^[1-9jkt[]$/.test(e.key);

/** The Board's room cards: the rooms in use (a conversation, a worktree, a visitor or a mark), by group, and the rest,
 *  which fold into one «Others» line (the options are no room) */
const inUse = (r: PlainRoom) => r.conversations > 0 || r.tasks.length > 0 || r.visitors > 0 || !!(r.scheduled || r.queued || r.flagged);
export const boardCards = (rooms: PlainRoom[], saved: string[] = []) => {
  // across sections, each group's cards in the saved order (so moving one by hand shows), the waiting ones first
  const cards = GROUPS.flatMap(g => waitingFirst(byRoomOrder(rooms.filter(r => r.group === g && inUse(r)), r => r.id, saved)));
  return { cards, others: rooms.filter(r => !inUse(r) && r.id !== OPTIONS) };
};

/** The Board's running conversations, newest first, each named by its room and task (no dweller names: those are the
 *  game view's) */
export interface Running { id: string; state: string; title: string; roomId: string; room: string; section?: Section; task?: PlainTask }
export function running(rooms: PlainRoom[], sessions: Record<string, SessionSummary>): Running[] {
  return Object.values(sessions).filter(s => s.state !== 'closed').sort((a, b) => b.updated - a.updated).map(s => {
    const r = rooms.find(x => x.id === s.roomId), task = r?.tasks.find(x => inFolder(s, x.path));
    return { id: s.id, state: s.state, title: s.title, roomId: s.roomId, room: r?.name ?? s.roomId, ...(r ? { section: r.section } : {}), ...(task ? { task } : {}) };
  });
}
