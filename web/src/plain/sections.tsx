// The special rooms' boards as sections of the plain client (plain-shell places them in its tabs): each one the game's
// own device on a stage (panels.tsx). Keyed by section, not by room: the shell decides which tab holds which.
// Left out (game only): Hydroponics, Gallery, Disco, Body Shop and the Bridge's generator.
import { useEffect, useState, type ComponentType } from 'react';
import { live } from '../net/client';
import { juego } from '../ui/gameState';
import { RoomPanels } from '../ui/RoomPanels';
import { JiraBoard } from '../ui/Operations';
import { DeploymentBoard } from '../ui/Deploy';
import { WorkLog } from '../ui/WorkLog';
import { PreflightPopover } from '../ui/Preflight';
import { PanelReview } from '../ui/Review';
import type { Panel } from '../ui/gameState';
import { Stage, Git } from './panels';

const noop = () => {};
/** A room's device as the world opens it (its panel, with the room in panelData) */
function device(panel: Panel, roomId?: string): ComponentType {
  return function Device() {
    useEffect(() => { juego.set({ panelData: { roomId: roomId ?? panel, since: 'plain' } }); }, []);
    return <Stage><RoomPanels panel={panel} /><PreflightPopover /></Stage>;
  };
}

/** The coordination rooms, to pick one (Planning's split and Deploy's plan are each one's) */
const useCoordination = () => live.use(e => ((e.state?.rooms ?? []) as any[]).filter(r => r.type === 'coordination').map(r => ({ id: r.id as string, name: r.name as string })));
function Picker({ rooms, at, pick, first }: { rooms: { id: string; name: string }[]; at?: string; pick: (id?: string) => void; first?: string }) {
  return <>{first && <button className={'plain-chip' + (!at ? ' selected' : '')} onClick={() => pick(undefined)}>{first}</button>}
    {rooms.map(r => <button key={r.id} className={'plain-chip' + (at === r.id ? ' selected' : '')} onClick={() => pick(r.id)}>{r.name}</button>)}</>;
}

// Planning: the Jira board (Planning's, or a coordination room's split) and its Sync update
function Planning() {
  const rooms = useCoordination();
  const [at, setAt] = useState<string>(), [log, setLog] = useState(false);
  const planning = live.use(e => ((e.state?.rooms ?? []) as any[]).find(r => r.id === 'logistics')?.name ?? 'Planning');
  return <Stage bar={rooms.length > 0 && <Picker rooms={rooms} at={at} pick={id => { setAt(id); setLog(false); }} first={planning} />}>
    {log && !at ? <WorkLog goBack={() => setLog(false)} onBoard={() => setLog(false)} /> : <JiraBoard key={at ?? ''} coordination={at} goBack={noop} onWorkLog={at ? undefined : () => setLog(true)} />}
    <PreflightPopover />
  </Stage>;
}

// Deploy: a coordination room's deployment plan
function Deploy() {
  const rooms = useCoordination();
  const [at, setAt] = useState<string>();
  const id = at ?? rooms[0]?.id;
  return <Stage bar={rooms.length > 1 && <Picker rooms={rooms} at={id} pick={setAt} />}>
    {id ? <DeploymentBoard key={id} roomId={id} goBack={noop} /> : <p className="plain-sheet plain-dim">—</p>}
  </Stage>;
}

export const SECTIONS = {
  git: Git as ComponentType,
  review: () => <Stage><PanelReview /><PreflightPopover /></Stage>,
  comms: device('comms'),
  calendar: device('calendar'),
  planning: Planning,
  deploy: Deploy,
  vault: device('vault'),
  bridge: device('room', 'bridge'),
  gate: device('gate'),
} satisfies Record<string, ComponentType>;
export type SectionId = keyof typeof SECTIONS;
