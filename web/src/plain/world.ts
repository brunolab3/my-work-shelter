// The 3D world's part in the plain client: it publishes the talkers (ui/talkers.ts) and the room in front into the game's
// state, as world/shelter.ts does, and «go to» a room or a talker (`shelter:go`) shows that room or task and, to talk,
// its conversation (Conversation.tsx): every way the game opens an intercom (COM chips, ⌘K, notices) lands there.
import { useMemo } from 'react';
import { live } from '../net/client';
import { juego, type DwellerSummary } from '../ui/gameState';
import { talkers } from '../ui/talkers';
import { view, go, showPanel, currentRoom } from './view';
import { sectionOf, taskId, talkerOf } from './model';

let signature = '';
const publish = () => {
  const { state, repos, sessions } = live.get();
  const { dwellers, copies } = talkers(state, repos, sessions);
  const next = JSON.stringify([dwellers, copies]);
  if (next !== signature) { signature = next; juego.set({ dwellers, copies }); }
  const room = currentRoom(view.get()) ?? '';
  if (juego.get().currentRoom !== room) juego.set({ currentRoom: room });
};
live.subscribe(publish); view.subscribe(publish); publish();

addEventListener('shelter:go', (ev: Event) => {
  const { roomId, dwellerId, talk } = (ev as CustomEvent).detail ?? {};
  const h = juego.get().dwellers.find(x => x.id === dwellerId) ?? juego.get().copies.find(x => x.id === dwellerId);
  const room = h?.room ?? roomId;
  const type = live.get().state?.rooms?.find((r: any) => r.id === room)?.type;
  // a talker is in its task (a holographic copy) or the room's main copy (a dweller); a room alone keeps its view
  const task = h?.copy ? taskId(room, h.copy.path) : h ? null : undefined;
  if (room && (task !== undefined || room !== currentRoom(view.get()))) go(room, sectionOf(type) ?? 'rooms', task);
  if (h && talk) { showPanel('conversation'); juego.set({ talkingWith: h.id }); }
});

/** Whom the place's conversation is with (model.ts: talkerOf) and, in a room's main copy, its dwellers to pick another */
export function useTalkerOf(roomId: string, taskPath?: string): { id?: string; dwellers: DwellerSummary[] } {
  const dwellers = juego.use(e => e.dwellers), copies = juego.use(e => e.copies), talking = juego.use(e => e.talkingWith);
  const here = useMemo(() => (taskPath ? [] : dwellers.filter(h => h.room === roomId)), [dwellers, roomId, taskPath]);
  return { id: talkerOf(roomId, taskPath, dwellers, copies, talking), dwellers: here };
}
