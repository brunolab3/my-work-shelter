// The plain client's talkers (no 3D): what the 3D world publishes for the intercom (world/shelter.ts publish and
// world/holograms.ts summaries), worked out from the live data alone. Each dweller in its room with its most urgent
// conversation outside a worktree; each worktree (git's, or one a conversation just made) as a holographic copy of its
// author (or, unknown, one of its room's dwellers, always the same). Pure, for tests.
import type { InfoRepo, InfoWorktree, SessionSummary } from '@shared/protocol';
import { t } from '@shared/language';
import type { DwellerState, DwellerSummary } from '../ui/gameState';
import { idCopy, pathWorktree, copyCaption } from '../ui/copies';

const urgency = (s: SessionSummary) => s.state === 'waiting' ? 0 : s.state === 'error' ? 1 : s.state === 'finished' && s.unread ? 2 : s.state === 'working' || s.state === 'starting' ? 3 : 4;
const mostUrgent = (l: SessionSummary[]) => l.filter(s => s.state !== 'closed').sort((a, b) => urgency(a) - urgency(b) || b.updated - a.updated)[0];

/** A conversation's state and line as the world's figures show it */
export function stateOf(s: SessionSummary | undefined): { state: DwellerState; detail: string } {
  if (!s) return { state: 'idle', detail: '' };
  const m = s.activity?.mode;
  if (s.state === 'starting') return { state: 'thinking', detail: t('windows.gettingReady') };
  if (s.state === 'working') return !m || m === 'think' ? { state: 'thinking', detail: s.activity?.text ?? t('windows.thinking') } : { state: 'working', detail: s.activity?.text ?? '' };
  if (s.state === 'waiting') return { state: 'waiting', detail: s.pending?.title ?? t('windows.waitingForYou') };
  if (s.state === 'finished' && s.unread) return { state: 'finished', detail: t('windows.readyTitle', { title: s.title ?? '' }) };
  if (s.state === 'error') return { state: 'error', detail: s.error ?? t('windows.fault') };
  return { state: 'idle', detail: s.title ?? '' };
}

export function plainTalkers(state: any, repos: Record<string, InfoRepo>, sessions: Record<string, SessionSummary>): { dwellers: DwellerSummary[]; copies: DwellerSummary[] } {
  const rooms: any[] = state?.rooms ?? [], cards: any[] = state?.dwellers ?? [];
  const all = Object.values(sessions);
  // the worktrees, as holograms.ts lists them
  const worktrees: { w: InfoWorktree; roomId: string }[] = [];
  for (const r of rooms) for (const w of repos[r.id]?.worktrees ?? []) if (!w.main) worktrees.push({ w, roomId: r.id });
  for (const s of all) {
    if (s.state === 'closed') continue;
    const known = worktrees.map(x => x.w), path = pathWorktree(s.cwd, known);
    if (!path || worktrees.some(x => x.w.path === path) || !rooms.some(r => r.id === s.roomId)) continue;
    worktrees.push({ w: { path, branch: path.split('/').pop() ?? '', main: false, changes: 0, advanced: 0, author: s.dwellerId }, roomId: s.roomId });
  }
  const inWorktree = (s: SessionSummary) => !!pathWorktree(s.cwd, worktrees.map(x => x.w));
  const roomOf = (id: string) => rooms.find(r => r.id === id);
  const dwellers: DwellerSummary[] = cards.filter(h => roomOf(h.roomId)).map(h => {
    const r = roomOf(h.roomId), s = mostUrgent(all.filter(x => x.dwellerId === h.id && !inWorktree(x)));
    return { id: h.id, name: h.name, nickname: h.nickname ?? '', type: h.type ?? '', bio: h.bio ?? '', room: r.id, nameRoom: r.name, path: r.path, folder: r.folder ?? r.path, ...stateOf(s), sessionId: s?.id, robot: h.look?.especie === 'robot' };
  });
  const authorOf = (w: InfoWorktree, roomId: string) => {
    const own = dwellers.find(h => h.id === w.author);
    if (own) return own;
    const ofRoom = dwellers.filter(h => h.room === roomId), list = ofRoom.length ? ofRoom : dwellers;
    const k = [...w.path].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
    return list[k % list.length];
  };
  const copies: DwellerSummary[] = worktrees.flatMap(({ w, roomId }) => {
    const a = authorOf(w, roomId); if (!a) return [];
    const r = roomOf(roomId), s = mostUrgent(all.filter(x => x.cwd === w.path || x.cwd?.startsWith(w.path + '/')));
    return [{
      id: idCopy(w.path), name: `${a.name} ◇ ${copyCaption(w)}`, nickname: t('windows.holographicCopy'), type: a.type,
      bio: t('world.holoCopyBio', { name: a.name, nickname: a.nickname, branch: w.branch || w.path }),
      room: roomId, nameRoom: r.name, path: w.path, folder: w.path, ...stateOf(s), sessionId: s?.id, robot: a.robot,
      copy: { path: w.path, branch: w.branch, authorId: a.id, nameAuthor: a.name, nicknameAuthor: a.nickname, changes: w.changes, advanced: w.advanced, ...(w.moved ? { moved: w.moved } : {}), ...(w.review ? { review: w.review } : {}) },
    }];
  });
  return { dwellers, copies };
}
