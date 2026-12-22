// «Open room» (shared/openRoom.ts): a GitHub repo with no room is cloned and made a room with the Main Gate's flow
// (RoomPanels.tsx, OpenRoom: the same clone and recruit sheet as «From GitHub…»), and then what was blocked carries on.
// With a room already, it goes to it.
import { live, client, addNotice } from '../net/client';
import { SFX } from '../ui-core/audio';
import { roomOfGitHub } from '@shared/openRoom';
import { openPanel, goA } from './Panels';

/** What to do once the room exists: go to it (the default) or start the PR's AI review that needed it */
export type AfterRoom = { type: 'aiReview'; url: string };

/** The room holding a GitHub repo, if any */
export function githubRoom(repo: string): { id: string; name: string } | undefined {
  return roomOfGitHub<{ id: string; name: string }>(live.get().state?.rooms ?? [], live.get().repos, repo);
}

/** «Open room» for `repo` (owner/name): to its room when it has one, else the Main Gate's clone and recruit sheet */
export function openRoom(repo: string, then?: AfterRoom) {
  const room = githubRoom(repo);
  if (room) { SFX.click(); afterRoom(room.id, then); return; }
  SFX.click();
  openPanel('gate', { repo, then });
}

/** Once the room is there: what was blocked, or to the room */
export function afterRoom(roomId: string, then?: AfterRoom) {
  if (then?.type === 'aiReview') { client.action('review.aiReview', { url: then.url }).catch(e => { SFX.notAllowed(); addNotice('error', (e as Error).message); }); return; }
  goA(roomId);
}
