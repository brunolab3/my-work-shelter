// The game's own panels in the plain client's slots (slots.ts), with no 3D scene. The conversation is the room's or
// task's intercom docked in the page (Conversation.tsx, with a task's PRs board beside it). Git and Review (the Version
// Control and Review rooms' tabs) mount the game's component on a stage (`#ui` inside the slot: the game's styles apply
// and its fixed windows fill the slot, not the page). Terminals, pages and Files are floating windows of the game's model
// (windows.tsx): the conversation's rail opens a place's terminal and its changes. The world's part (who is in each room,
// who is talked to, «go to») comes from world.ts.
import { useEffect, type ReactNode } from 'react';
import { t } from '@shared/language';
import { live } from '../net/client';
import { juego } from '../ui/gameState';
import { GitClient } from '../ui/git/GitClient';
import { openGit, windowGit } from '../ui/git/window';
import { PanelReview } from '../ui/Review';
import { openTerminal, openTerminalIn } from '../ui/Terminals';
import { registerPanel, type PanelProps } from './slots';
import { view, go, showPanel, currentRoom } from './view';
import { hasSidebar, roomTabs, sectionOf, OPTIONS } from './model';
import { Conversation, TaskPRs } from './Conversation';
import '../ui/styles.css';
import './panels.css';

/** The game's components on their own stage, with an optional bar of plain controls above it */
export function Stage({ bar, children }: { bar?: ReactNode; children: ReactNode }) {
  return <div className="plain-stage-frame">{bar && <div className="plain-stage-bar">{bar}</div>}<div className="plain-stage"><div id="ui">{children}</div></div></div>;
}
const roomOf = (roomId?: string) => (live.get().state?.rooms ?? []).find((x: any) => x.id === roomId);
/** The task's worktree or the room's repo, if it has one */
export const repoPath = (roomId?: string, task?: PanelProps['task']) => task?.path ?? (roomId && live.get().repos[roomId]?.isGit ? live.get().repos[roomId].path : undefined);

// ---- git: the git window on the repo it was opened with (the rail's «Changes», G, a room's menu) or else the room's
function Git({ roomId }: PanelProps) {
  const open = windowGit.use(e => e.open && !e.minimized);
  const path = repoPath(roomId);
  useEffect(() => { if (!windowGit.get().open) openGit({ ...(path ? { path } : {}), view: 'changes' }); }, [path]);
  return <Stage bar={!open && <button className="plain-chip" onClick={() => openGit(path ? { path } : {})}>{t('plain.reopen')}</button>}><GitClient prsSide={false} /></Stage>;
}

// ---- review: the Review room's board
function Review() { return <Stage><PanelReview /></Stage>; }

/** The terminal of a task (in its worktree) or else of its room, as the game's T */
export const openTerminalOf = (roomId: string, task?: PanelProps['task']) => (task ? openTerminalIn('task:' + task.path, roomId, task.key, task.path) : openTerminal(roomId));

registerPanel('conversation', Conversation);
registerPanel('taskprs', TaskPRs);
registerPanel('git', Git);
registerPanel('review', Review);

// What opens elsewhere shows its tab: the git window (G, «Changes», a room's menu) in the room in front if it has a Git
// tab (Review, Version Control) or else in Version Control's, as the game's G; «Review» the Review room's board. The
// «Pull requests» side page and Files are floating windows (plain-windows), so they need no tab; the game's Options (the
// Esc menu's, the Vault's) are Settings' first row
const toRoom = (type: string, panel: 'git' | 'review') => {
  const v = view.get(), here = roomOf(currentRoom(v));
  if (!(hasSidebar(v.section) && here && roomTabs(here.type, false).includes(panel))) {
    const to = (live.get().state?.rooms ?? []).find((x: any) => x.type === type);
    if (!to) return;
    go(to.id, sectionOf(type)!);
  }
  showPanel(panel);
};
// (each open, also of one already open, as G, raises its window's z)
let was = 0;
const follow = () => {
  const g = windowGit.get(), now = g.open && !g.minimized ? g.z : 0;
  if (now && now !== was) toRoom('git', 'git');
  else if (juego.get().panel === 'review') { juego.set({ panel: null, panelData: null }); toRoom('review', 'review'); }
  else if (juego.get().panel === 'options') { juego.set({ panel: null, panelData: null }); go(OPTIONS, 'settings'); }
  was = now;
};
for (const s of [windowGit, juego] as { subscribe: (f: () => void) => unknown }[]) s.subscribe(follow);
