// Where a new conversation starts (main.ts: startWork): a room and a folder of its own (its working folder or one of its
// worktrees), never a dweller. The dweller drawn for it is only a look for the client (SessionSummary.dwellerId).
import path from 'node:path';
import { t } from '../shared/language.ts';

interface Room { id: string }
interface Dweller { id: string; roomId?: string | null }

export interface StartCtx<R extends Room> {
  rooms: R[];
  dwellers: Dweller[];
  folderOf(room: R): string;
  pathRoom(folder: string): string | undefined;
  worktrees(roomId: string): { path: string; room?: string; author?: string }[];
}

/** The room and folder a start asks for, checked; `dwellerId`: the one asked for if it lives there or in the room the
 *  worktree is for (a hologram of another room's dweller: the Review room's compare reviewers, compareReview.ts; a PR
 *  review's copy by its look, `author`), else the room's, if it has one */
export function startPlace<R extends Room>(ctx: StartCtx<R>, roomId: string, cwdAsked: string | undefined, asked?: string) {
  const room = ctx.rooms.find(s => s.id === roomId);
  if (!room) throw new Error(t('server.thatRoomDoesNotExist'));
  const folder = ctx.folderOf(room);
  const cwd = cwdAsked ? path.resolve(cwdAsked) : folder;
  if (cwd !== folder && ctx.pathRoom(cwd) !== room.id) throw new Error(t('server.thatFolderDoesNotBelong3'));
  const inside = (w: { path: string }) => cwd === w.path || cwd.startsWith(w.path + path.sep);
  const fits = !!asked && ctx.dwellers.some(h => h.id === asked && (h.roomId === room.id || ctx.worktrees(room.id).some(w => inside(w) && ((!!w.room && w.room === h.roomId) || w.author === h.id))));
  return { room, folder, cwd, dwellerId: fits ? asked : ctx.dwellers.find(h => h.roomId === room.id)?.id };
}
