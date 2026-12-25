// Who the intercom talks to, worked out from the live data alone (no 3D): each dweller with its most urgent
// conversation in its room's main copy, and each worktree (git's, or one a conversation just made) as a holographic copy
// looking like its room's dweller (or, unknown, one of its room's dwellers, always the same). The 3D world (world/shelter.ts publish,
// world/holograms.ts) and the plain client (plain/world.ts) both publish these; the world adds only poses and places.
import type { InfoRepo, InfoWorktree, SessionSummary } from '@shared/protocol';
import { t, tIs } from '@shared/language';
import type { DwellerState, DwellerSummary } from './gameState';
import { worktreePlace, roomPlace, pathWorktree, copyCaption, stateOf } from './copies';
import { insidePath, samePath } from '@shared/paths';

export const MAX_COPIES_BY_ROOM = 30;   // high on purpose: holograms are intangible, if they don't fit they overlap

/** A conversation's urgency for whoever shows it: waiting, failed, unread, working, the rest */
export const sessionUrgency = (s: SessionSummary) => s.state === 'waiting' ? 0 : s.state === 'error' ? 1 : s.state === 'finished' && s.unread ? 2 : s.state === 'working' || s.state === 'starting' ? 3 : 4;

/** The most urgent open conversation (the latest within an urgency) */
export const mostUrgent = (l: SessionSummary[]) => l.filter(s => s.state !== 'closed').sort((a, b) => sessionUrgency(a) - sessionUrgency(b) || b.updated - a.updated)[0];

/** The open conversation a worktree's copy shows: the most urgent working inside it */
export const sessionIn = (path: string, sessions: SessionSummary[]) => mostUrgent(sessions.filter(s => insidePath(s.cwd, path)));

/** Every worktree (not main) with its room: git's, then those a conversation (in a known room) has just made */
export function talkerWorktrees<R extends { id: string }>(rooms: R[], repos: Record<string, InfoRepo>, sessions: SessionSummary[]): { w: InfoWorktree; room: R }[] {
  const out: { w: InfoWorktree; room: R }[] = [];
  for (const r of rooms) for (const w of repos[r.id]?.worktrees ?? []) if (!w.main) out.push({ w, room: r });
  for (const s of sessions) {
    if (s.state === 'closed') continue;
    const path = pathWorktree(s.cwd, out.map(x => x.w)); if (!path || out.some(x => samePath(x.w.path, path))) continue;
    const room = rooms.find(x => x.id === s.roomId); if (!room) continue;
    out.push({ w: { path, branch: path.split('/').pop() ?? '', main: false, changes: 0, advanced: 0, room: s.roomId }, room });
  }
  return out;
}

/** The worktrees shown as copies: up to MAX_COPIES_BY_ROOM per room */
export function shownWorktrees<X extends { room: unknown }>(list: X[]): X[] {
  const by = new Map<unknown, number>();
  return list.filter(x => { const n = by.get(x.room) ?? 0; if (n >= MAX_COPIES_BY_ROOM) return false; by.set(x.room, n + 1); return true; });
}

/** Whom a worktree's hologram looks like: a review's look hint (`w.author`), else the dweller of the room whose task it
 *  is (`w.room`) or, unknown (made outside the shelter), one of its room's (or any) dwellers, always the same for it */
export function authorOf<D>(w: InfoWorktree, all: D[], ofRoom: D[], id: (d: D) => string, room: (d: D) => string): D | undefined {
  const own = (w.author ? all.find(h => id(h) === w.author) : undefined) ?? (w.room ? all.find(h => room(h) === w.room) : undefined);
  if (own) return own;
  const list = ofRoom.length ? ofRoom : all;
  const k = [...w.path].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  return list[k % list.length];
}

type Shown = { state: DwellerState; detail: string; sessionId?: string };

/** A dweller as a talker */
export function dwellerSummary(h: { id: string; name: string; nickname: string; type: string; bio: string; robot: boolean }, room: { id: string; name: string; path: string; folder?: string }, shown: Shown): DwellerSummary {
  return { id: h.id, place: roomPlace(room.id), name: h.name, nickname: h.nickname, type: h.type, bio: h.bio, room: room.id, nameRoom: room.name, path: room.path, folder: room.folder ?? room.path, state: shown.state, detail: shown.detail, sessionId: shown.sessionId, robot: h.robot };
}

/** A worktree's holographic copy as a talker; without its author, a nameless copy */
export function copySummary(w: InfoWorktree, room: { id: string; name: string }, author: { id: string; name: string; nickname: string; type: string; robot?: boolean } | undefined, authorId: string, shown: Shown): DwellerSummary {
  const name = author?.name ?? t('world.copy'), nickname = author?.nickname ?? '';
  return {
    id: worktreePlace(w.path), place: worktreePlace(w.path), name: `${name} ◇ ${copyCaption(w)}`, nickname: t('windows.holographicCopy'), type: author?.type ?? '',
    bio: t('world.holoCopyBio', { name, nickname: tIs(nickname), branch: w.branch || w.path }),
    room: room.id, nameRoom: room.name, path: w.path, folder: w.path, state: shown.state, detail: shown.detail, sessionId: shown.sessionId,
    robot: !!author?.robot,
    copy: { path: w.path, branch: w.branch, authorId, nameAuthor: name, nicknameAuthor: nickname, changes: w.changes, advanced: w.advanced, ...(w.moved ? { moved: w.moved } : {}), ...(w.review ? { review: w.review } : {}) },
  };
}

const shownBy = (s: SessionSummary | undefined): Shown => ({ ...stateOf(s), sessionId: s?.id });

/** Every talker from the server's state, repos and conversations (what the world publishes, without its figures) */
export function talkers(state: any, repos: Record<string, InfoRepo>, sessions: Record<string, SessionSummary>): { dwellers: DwellerSummary[]; copies: DwellerSummary[] } {
  const rooms: any[] = state?.rooms ?? [], cards: any[] = state?.dwellers ?? [];
  const all = Object.values(sessions);
  const worktrees = talkerWorktrees(rooms, repos, all), known = worktrees.map(x => x.w);
  const roomOf = (id: string) => rooms.find(r => r.id === id);
  const dwellers = cards.filter(h => roomOf(h.roomId)).map(h => dwellerSummary(
    { id: h.id, name: h.name, nickname: h.nickname ?? '', type: h.type ?? '', bio: h.bio ?? '', robot: h.look?.especie === 'robot' }, roomOf(h.roomId),
    shownBy(mostUrgent(all.filter(x => x.roomId === h.roomId && !pathWorktree(x.cwd, known))))));
  const copies = shownWorktrees(worktrees).flatMap(({ w, room }) => {
    const a = authorOf(w, dwellers, dwellers.filter(h => h.room === room.id), h => h.id, h => h.room); if (!a) return [];
    return [copySummary(w, room, a, a.id, shownBy(sessionIn(w.path, all)))];
  });
  return { dwellers, copies };
}
