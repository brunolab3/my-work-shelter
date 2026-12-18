// A holographic copy's (task worktree's) merge and clean and its discard, shared by the copy's panel (RoomPanels.tsx:
// PanelWorktree) and the plain client's conversation rail (plain/Conversation.tsx). The rules are the server's
// (server/worktrees.ts): discarding refuses with someone working inside or a terminal open in it.
import { client, live } from '../net/client';
import { SFX } from '../ui-core/audio';
import type { InfoRepo } from '@shared/protocol';

/** What `worktree.inspect` tells of a copy */
export interface WorktreeInfo { path: string; branch: string; base: string; state: string[]; ignored: string[]; commits: string[]; busy: boolean }

export const inspectWorktree = (path: string) => client.action<WorktreeInfo>('worktree.inspect', { path });

/** Who merges a copy: its author if they are in the room, else whoever is free, else anyone in it */
export function mergerOf<H extends { id: string; state: string }>(dwellers: H[], authorId?: string): H | undefined {
  return dwellers.find(h => h.id === authorId) ?? dwellers.find(h => h.state === 'idle' || h.state === 'sleeping' || h.state === 'finished') ?? dwellers[0];
}

/** Has `dwellerId` merge the copy's branch into its base and clean up, in a new conversation with their permissions */
export async function mergeAndClean(roomId: string, path: string, dwellerId: string) {
  const prompt = await client.action<string>('worktree.integratePrompt', { path });
  client.send({ t: 'start', dwellerId, roomId, prompt, options: {} });
}

/** Removes the copy and its branch (forced when something would be lost: the caller has asked first); throws the
 *  server's reason when it can't */
export async function discardWorktree(roomId: string, info: WorktreeInfo) {
  await client.action('worktree.discard', { path: info.path, force: info.state.length > 0 || info.commits.length > 0 });
  SFX.powerOff();
  // the hologram turns off now, without waiting for the next pass over the repos
  client.action<InfoRepo>('repo', { roomId }).then(r => live.set(e => ({ repos: { ...e.repos, [roomId]: r } }))).catch(() => {});
}
