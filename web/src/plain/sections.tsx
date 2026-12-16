// The special rooms' boards in the plain client: the game's own device on a stage (panels.tsx), shown as the first tab
// (the room's name, plain-panel-room) of a room whose type has one: the room panel of repo and coordination rooms and of
// the Bridge, Planning's console, Comms, Calendar, Vault and Gate. The Git and Review rooms' boards are their Git and
// Review tabs, so they open on those. Left out (game only): Hydroponics, Gallery, Disco, Body Shop and the Bridge's
// generator.
import { useEffect, type ComponentType } from 'react';
import { juego } from '../ui/gameState';
import { RoomPanels } from '../ui/RoomPanels';
import type { Panel } from '../ui/gameState';
import type { PanelId } from './slots';
import { Stage } from './panels';

export interface BoardProps { roomId: string }

/** A room's device as the world opens it (its panel, with the room in panelData); mounted once panelData has this room,
 *  so it doesn't start on the room shown before (the Bridge's room panel kept the Calendar's). Its Esc or ✕ clears
 *  panelData: it comes back on its first screen, once no panel (the Esc menu, a copy's panel) is open over it */
function device(panel: Panel): ComponentType<BoardProps> {
  return function Device({ roomId }) {
    const ready = juego.use(e => e.panelData?.roomId === roomId), free = juego.use(e => !e.panel);
    useEffect(() => { if (!ready && free) juego.set({ panelData: { roomId, since: 'plain' } }); }, [roomId, ready, free]);
    return <Stage>{ready && <RoomPanels panel={panel} />}</Stage>;
  };
}

const ROOM = device('room');
const BOARDS: Record<string, ComponentType<BoardProps>> = {
  repo: ROOM, coordination: ROOM, bridge: ROOM, logistics: device('logistics'),
  comms: device('comms'), calendar: device('calendar'), vault: device('vault'), gate: device('gate'),
};
/** The board a room's type has, if any */
export const boardOf = (roomType: string): ComponentType<BoardProps> | undefined => BOARDS[roomType];
/** The tab a room opens on: its board, or the panel that is its board (Git, Review); a repo room, where one talks to its
 *  dweller and its tasks' copies, on the intercom (its room panel is the first tab) */
export const firstPanel = (roomType: string): PanelId | 'room' => roomType !== 'repo' && BOARDS[roomType] ? 'room' : roomType === 'git' ? 'git' : roomType === 'review' ? 'review' : 'intercom';
