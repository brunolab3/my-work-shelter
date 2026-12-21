// The 3D world's part in the plain client: it publishes the talkers (ui/talkers.ts) and the room in front into the game's
// state, as world/shelter.ts does, and «go to» a room or a place (`shelter:go`) shows that room or task and, to talk,
// its conversation (Conversation.tsx): every way the game opens an intercom (COM chips, ⌘K, notices) lands there.
import { live } from '../net/client';
import { juego } from '../ui/gameState';
import { talkers } from '../ui/talkers';
import { interlocutor, isWorktreePlace, placePath, asPlace } from '../ui/copies';
import { view, go, showPanel, currentRoom } from './view';
import { sectionOf, taskId, placeOfView } from './model';

let signature = '';
const publish = () => {
  const { state, repos, sessions } = live.get();
  // plain shows places, never dwellers (asPlace)
  const all = talkers(state, repos, sessions), dwellers = all.dwellers.map(asPlace), copies = all.copies.map(asPlace);
  const next = JSON.stringify([dwellers, copies]);
  if (next !== signature) { signature = next; juego.set({ dwellers, copies }); }
  const room = currentRoom(view.get()) ?? '';
  if (juego.get().currentRoom !== room) juego.set({ currentRoom: room });
};
live.subscribe(publish); view.subscribe(publish); publish();

addEventListener('shelter:go', (ev: Event) => {
  const { roomId, place, talk } = (ev as CustomEvent).detail ?? {};
  const h = interlocutor(place);
  const room = h?.room ?? roomId;
  const type = live.get().state?.rooms?.find((r: any) => r.id === room)?.type;
  // a place is a task (a worktree) or the room's main copy; a room alone keeps its view
  const task = h && isWorktreePlace(place) ? taskId(room, placePath(place)) : h ? null : undefined;
  if (room && (task !== undefined || room !== currentRoom(view.get()))) go(room, sectionOf(type) ?? 'rooms', task);
  if (h && talk) { showPanel('conversation'); juego.set({ talkingWith: place }); }
});

/** The place whose conversation the view shows (model.ts: placeOfView), once it has a talker */
export function usePlaceOf(roomId: string, taskPath?: string): string | undefined {
  const dwellers = juego.use(e => e.dwellers), copies = juego.use(e => e.copies);
  live.use(e => e.state?.rooms);   // a room with no dweller is talked to by its name (interlocutor)
  const place = placeOfView(roomId, taskPath, copies);
  return place && interlocutor(place, { dwellers, copies }) ? place : undefined;
}
