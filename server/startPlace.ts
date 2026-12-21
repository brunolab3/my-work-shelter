// Where a new conversation starts (main.ts: startWork): a room and a folder of its own (its working folder or one of its
// worktrees), never a dweller. The client draws its dweller from the room alone.
import path from 'node:path';
import { t } from '../shared/language.ts';

interface Room { id: string }

export interface StartCtx<R extends Room> {
  rooms: R[];
  folderOf(room: R): string;
  pathRoom(folder: string): string | undefined;
}

/** The room and folder a start asks for, checked */
export function startPlace<R extends Room>(ctx: StartCtx<R>, roomId: string, cwdAsked: string | undefined) {
  const room = ctx.rooms.find(s => s.id === roomId);
  if (!room) throw new Error(t('server.thatRoomDoesNotExist'));
  const folder = ctx.folderOf(room);
  const cwd = cwdAsked ? path.resolve(cwdAsked) : folder;
  if (cwd !== folder && ctx.pathRoom(cwd) !== room.id) throw new Error(t('server.thatFolderDoesNotBelong3'));
  return { room, folder, cwd };
}
