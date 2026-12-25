// Copias holográficas (worktrees) como interlocutores propios: cada copia tiene su intercomunicador, independiente
// del de su autor, como un clon. Lo que se trabaja dentro de un worktree es de su copia; lo demás, del habitante.
// Intercoms are keyed by place, never by dweller: a room's main copy (`room:<roomId>`) or a worktree (`wt:<path>`); the
// figure drawn for a place is only its look (the room's dweller, a hologram of it)
import type { InfoWorktree, ReviewCopy, SessionSummary } from '@shared/protocol';
import { live } from '../net/client';
import { t } from '@shared/language';
import { juego, type DwellerState, type DwellerSummary, type StateUI } from './gameState';
import { taskCaption, taskKey, worktreeTask } from '@shared/tasks';
import { taskTitle } from './tasks';
import { insidePath, worktreeRootOf } from '@shared/paths';

const ROOM = 'room:', WORKTREE = 'wt:';
/** A room's main copy as a place */
export const roomPlace = (roomId: string) => ROOM + roomId;
/** A worktree (or a review's folder) as a place: also its holographic copy's id */
export const worktreePlace = (path: string) => WORKTREE + path;
export const isWorktreePlace = (id: string | null | undefined) => !!id?.startsWith(WORKTREE);
export const placePath = (id: string) => id.slice(WORKTREE.length);
/** The room of a main copy's place (undefined for a worktree's) */
export const placeRoom = (id: string | null | undefined) => id?.startsWith(ROOM) ? id.slice(ROOM.length) : undefined;
export const isPlace = (id: unknown): id is string => typeof id === 'string' && (id.startsWith(ROOM) || id.startsWith(WORKTREE));

/** Ruta del worktree que contiene `cwd` (de los conocidos o, recién creado por Claude Code, por la forma de su ruta). */
export function pathWorktree(cwd: string | undefined, known: InfoWorktree[]): string | undefined {
  if (!cwd) return;
  for (const w of known) if (!w.main && insidePath(cwd, w.path)) return w.path;
  return worktreeRootOf(cwd);
}

export const worktreesKnown = (): InfoWorktree[] => Object.values(live.get().repos ?? {}).flatMap(r => r?.worktrees ?? []).filter(w => !w.main);

/** The place whose intercom a conversation in `roomId` and `cwd` belongs to: the worktree it works in, if its hologram
 *  is in the shelter, else its room's main copy */
export function placeOf(roomId: string, cwd: string | undefined, copies = juego.get().copies): string {
  const path = pathWorktree(cwd, worktreesKnown());
  return path && copies.some(c => c.id === worktreePlace(path)) ? worktreePlace(path) : roomPlace(roomId);
}
/** Whose intercom a session is in (placeOf) */
export const sessionPlace = (s: SessionSummary, copies = juego.get().copies) => placeOf(s.roomId, s.cwd, copies);

/** Who is drawn for a place: a worktree's hologram, or the room's dweller (the first one living there); a room with no
 *  dweller gets a nameless talker of its own (roomTalker) */
export function interlocutor(id: string | null | undefined, e: Pick<StateUI, 'dwellers' | 'copies'> = juego.get()): DwellerSummary | undefined {
  if (!id) return;
  if (isWorktreePlace(id)) return e.copies.find(c => c.id === id);
  const room = placeRoom(id); if (!room) return;
  return e.dwellers.find(h => h.room === room) ?? roomTalker(room);
}
// the same object while the room doesn't change: the talker is read inside store selectors
const nameless = new Map<string, DwellerSummary>();
/** A room with no dweller as a talker: the room's name, no figure (its state comes from its conversations' tabs) */
function roomTalker(roomId: string): DwellerSummary | undefined {
  const r = (live.get().state?.rooms as any[] | undefined)?.find(x => x.id === roomId); if (!r) return;
  const k = JSON.stringify([roomId, r.name, r.path, r.folder]);
  let h = nameless.get(k);
  if (!h) nameless.set(k, h = { id: roomPlace(roomId), place: roomPlace(roomId), name: r.name, nickname: '', type: '', bio: '', room: roomId, nameRoom: r.name, path: r.path, folder: r.folder ?? r.path, state: 'idle' });
  return h;
}

/** The name a talker's place goes by outside the 3D world (lists, ⌘K, tooltips, the plain client): its room, or
 *  `Room · KEY` for a worktree (its task, else its branch); never a dweller's (as placeLabel, shared/tasks.ts) */
export const talkerPlace = (h: Pick<DwellerSummary, 'nameRoom' | 'copy'>) =>
  h.copy ? `${h.nameRoom} · ${copyTask(h.copy) ?? branchCaption(h.copy.branch)}` : h.nameRoom;

/** A talker as the plain client publishes it: named by its place, with no nickname (a hologram's author by its room) */
export const asPlace = (h: DwellerSummary): DwellerSummary =>
  ({ ...h, name: talkerPlace(h), nickname: '', ...h.copy ? { copy: { ...h.copy, nameAuthor: h.nameRoom, nicknameAuthor: '' } } : {} });

export function branchCaption(branch: string) { return (branch || t('windows.noBranch')).replace(/^(worktree-)?(shelter|refugio)-/, '').slice(0, 18) || branch; }

/** A copy's task: its worktree's or, for a review's hologram (the Review room), its PR's (a lone PR's has none): its
 *  colour and grouping, never whose it is (stacked PRs share it) */
export const copyTask = (w: { path: string; branch?: string; review?: ReviewCopy }) => w.review ? taskKey(w.review.task) : worktreeTask(w);

/** A copy's caption: its task with the title when known (Jira board), otherwise `otherwise` (the key, or its branch); a
 *  PR review's, its task, PR (`ABC-1 web#12`, or the PR alone), the PR's own title (stacked PRs share the task's) and
 *  its column on the board; a compare reviewer's, its title and repo */
export function copyCaption(w: { path: string; branch: string; review?: ReviewCopy }, otherwise = branchCaption(w.branch)) {
  if (w.review) {
    const k = w.review.key, task = copyTask(w);
    if (!/#\d+$/.test(k)) return `${taskCaption(k.split('/').pop()!, w.review.title)} · ${w.review.repos.map(r => r.split('/').pop()).join(' ')}`;
    const pr = k.split('/').pop()!, title = w.review.title.replace(/^[A-Z][A-Z0-9]+-\d+\s*[-:·]?\s*/, '') || taskTitle(task);
    return taskCaption(task ? `${task} ${pr}` : pr, title) + (w.review.column ? ` · ${t(`reviews.column.${w.review.column}`)}` : '');
  }
  const key = worktreeTask(w), title = taskTitle(key);
  return key && title ? taskCaption(key, title) : otherwise;
}

/** A conversation's state and line as a talker shows it (ui/talkers.ts, world/holograms.ts) */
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
