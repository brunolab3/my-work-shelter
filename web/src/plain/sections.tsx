// The special rooms' boards in the plain client: the game's own device on a stage (panels.tsx), the room's tab (its
// name, plain-panel-room) of a room whose type has one: the room panel of repo and coordination rooms and of the Bridge
// (beside their conversation, in their main copy only, opened by their ⋯), Comms, Calendar, Vault and Gate (their only
// tab; model.ts: roomTabs), and Settings' Options (the game's Esc → Options). The Git and Review rooms' boards are their Git and Review tabs; Planning is a page with only its Jira board
// (Shell.tsx). Left out (game only): Hydroponics, Gallery, Disco, Body Shop and the Bridge's generator.
import { useEffect, type ComponentType } from 'react';
import { juego } from '../ui/gameState';
import { RoomPanels } from '../ui/RoomPanels';
import { GameOptions } from '../ui/Panels';
import type { Panel } from '../ui/gameState';
import type { PanelProps } from './slots';
import { Stage } from './panels';

export type BoardProps = PanelProps;

/** A room's device as the world opens it (its panel, with the room in panelData); mounted once panelData has this room,
 *  so it doesn't start on the room shown before (the Bridge's room panel kept the Calendar's). Its Esc or ✕ clears
 *  panelData: it comes back on its first screen, once no panel (the Esc menu, a copy's panel) is open over it */
function device(panel: Panel): ComponentType<BoardProps> {
  return function Device({ roomId }) {
    // (the store keeps a hook's first selector: compare here)
    const data = juego.use(e => e.panelData), free = juego.use(e => !e.panel);
    const ready = data?.roomId === roomId && !data?.device;
    useEffect(() => { if (!ready && free) juego.set({ panelData: { roomId, since: 'plain' } }); }, [roomId, ready, free]);
    return <Stage>{ready && <RoomPanels panel={panel} />}</Stage>;
  };
}

const ROOM = device('room');
const Options = () => <Stage><GameOptions plain /></Stage>;
const BOARDS: Record<string, ComponentType<BoardProps>> = {
  repo: ROOM, coordination: ROOM, bridge: ROOM, comms: device('comms'), calendar: device('calendar'), vault: device('vault'), gate: device('gate'), options: Options,
};
/** The board a room's type has, if any */
export const boardOf = (roomType: string): ComponentType<BoardProps> | undefined => BOARDS[roomType];
