// The 3D world's part in the plain client: it publishes the talkers (talkers.ts) and the room in front into the game's
// state, as world/shelter.ts does, and «go to» a room or a talker (`shelter:go`) shows that room and, to talk, its
// intercom.
import { useMemo } from 'react';
import { live } from '../net/client';
import { juego, type DwellerSummary } from '../ui/gameState';
import { plainTalkers } from './talkers';
import { view, go, showPanel, currentRoom } from './view';
import { sectionOf, taskId } from './model';

let signature = '';
const publish = () => {
  const { state, repos, sessions } = live.get();
  const { dwellers, copies } = plainTalkers(state, repos, sessions);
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
  if (h && talk) { showPanel('intercom'); juego.set({ talkingWith: h.id }); }
});

const URGENCY: Record<string, number> = { waiting: 0, error: 1, finished: 2, working: 3, thinking: 3 };
/** The room's talkers, most urgent first: on a task, only its copy; otherwise its dwellers, then its copies */
export function useTalkersOfRoom(roomId: string, taskPath?: string): DwellerSummary[] {
  const dwellers = juego.use(e => e.dwellers), copies = juego.use(e => e.copies);
  return useMemo(() => {
    if (taskPath) return copies.filter(c => c.copy?.path === taskPath);
    const rank = (x: DwellerSummary) => URGENCY[x.state] ?? 4;
    return [...dwellers.filter(h => h.room === roomId).sort((a, b) => rank(a) - rank(b)), ...copies.filter(c => c.room === roomId).sort((a, b) => rank(a) - rank(b))];
  }, [dwellers, copies, roomId, taskPath]);
}
