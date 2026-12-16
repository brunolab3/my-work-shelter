// The special rooms' boards in the plain client: the game's own device on a stage (panels.tsx), shown as the first tab
// (the room's name, plain-panel-room) of a room whose type has one. The Git and Review rooms' boards are their Git and
// Review tabs, so they open on those. Left out (game only): Hydroponics, Gallery, Disco, Body Shop and the Bridge's
// generator.
import { useEffect, useState, type ComponentType } from 'react';
import { juego } from '../ui/gameState';
import { RoomPanels } from '../ui/RoomPanels';
import { JiraBoard } from '../ui/Operations';
import { WorkLog } from '../ui/WorkLog';
import type { Panel } from '../ui/gameState';
import type { PanelId } from './slots';
import { Stage } from './panels';

export interface BoardProps { roomId: string }
const noop = () => {};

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

// Planning: the Jira board and its Sync update (the work log)
function Planning() {
  const [log, setLog] = useState(false);
  return <Stage>
    {log ? <WorkLog goBack={() => setLog(false)} onBoard={() => setLog(false)} /> : <JiraBoard goBack={noop} onWorkLog={() => setLog(true)} />}
  </Stage>;
}
// a coordination room: its split of the Jira board
const Coordination = ({ roomId }: BoardProps) => <Stage><JiraBoard key={roomId} coordination={roomId} goBack={noop} /></Stage>;

const BOARDS: Record<string, ComponentType<BoardProps>> = {
  logistics: Planning, coordination: Coordination,
  comms: device('comms'), calendar: device('calendar'), vault: device('vault'), bridge: device('room'), gate: device('gate'),
};
/** The board a room's type has, if any */
export const boardOf = (roomType: string): ComponentType<BoardProps> | undefined => BOARDS[roomType];
/** The tab a room opens on: its board, or the panel that is its board (Git, Review), else the intercom */
export const firstPanel = (roomType: string): PanelId | 'room' => BOARDS[roomType] ? 'room' : roomType === 'git' ? 'git' : roomType === 'review' ? 'review' : 'intercom';
