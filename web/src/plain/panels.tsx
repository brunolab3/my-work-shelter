// The game's own panels in the plain client's slots (slots.ts), with no 3D scene. Git, PRs, Review, Files and the work
// log mount the game's component on a stage (`#ui` inside the slot: the game's styles apply and its fixed windows fill
// the slot, not the page) on the room or task in front. The intercom, terminals and pages are floating windows of the
// game's model (windows.tsx mounts them): their slots only list and open them. The world's part (who is in each room,
// who is talked to, «go to») comes from world.ts. What the plain page can't do: the talkers' busts (they are 3D
// renders), so the intercom shows none.
import { useEffect, type ReactNode } from 'react';
import { t } from '@shared/language';
import { live } from '../net/client';
import { juego } from '../ui/gameState';
import { idCopy } from '../ui/copies';
import { claimVisitors } from '../ui/Dialog';
import { GitClient } from '../ui/git/GitClient';
import { openGit, windowGit, closePRs } from '../ui/git/window';
import { PullRequests } from '../ui/git/PullRequests';
import { PanelReview } from '../ui/Review';
import { terminals, openTerminal, openTerminalIn, onFront as terminalFront } from '../ui/Terminals';
import { browsers, openBrowser, onFront as browserFront, pageTitle, SPOTS } from '../ui/Browsers';
import { Explorer } from '../ui/files/Explorer';
import { openFiles, filesWindow } from '../ui/files/window';
import { WorkLog } from '../ui/WorkLog';
import { registerPanel, type PanelProps } from './slots';
import { view, go, showPanel, currentRoom } from './view';
import { hasSidebar } from './model';
import { useTalkersOfRoom } from './world';
import '../ui/styles.css';
import './panels.css';

/** The game's components on their own stage, with an optional bar of plain controls above it */
export function Stage({ bar, children }: { bar?: ReactNode; children: ReactNode }) {
  return <div className="plain-stage-frame">{bar && <div className="plain-stage-bar">{bar}</div>}<div className="plain-stage"><div id="ui">{children}</div></div></div>;
}
const roomFolder = (roomId: string): string | undefined => { const r = live.get().state?.rooms?.find((x: any) => x.id === roomId); return r?.folder ?? r?.path; };
const repoPath = (roomId?: string, task?: PanelProps['task']) => task?.path ?? (roomId && live.get().repos[roomId]?.isGit ? live.get().repos[roomId].path : undefined);

// ---- intercom: the room's talkers (on a task, its holographic copy); opening one opens its intercom, a floating
// window of the game's model (plain-windows mounts it), with the most urgent one (or the task's copy) opened on arrival;
// conversations open outside the game in the room's folders (the world's visitors) are brought back as the visitor does
function Intercom({ roomId, task }: PanelProps) {
  const talkers = useTalkersOfRoom(roomId, task?.path);
  const talking = juego.use(e => e.talkingWith);
  const outside = live.use(e => e.visitors.filter(v => v.roomId === roomId).length);
  const first = task ? idCopy(task.path) : talkers[0]?.id;
  const ready = talkers.some(x => x.id === first);
  useEffect(() => { if (ready && first) juego.set({ talkingWith: first }); }, [roomId, task?.path, ready]);
  return <Launcher>{talkers.length ? talkers.map(x => <button key={x.id} className={'plain-chip' + (x.id === talking ? ' selected' : '')} onClick={() => juego.set({ talkingWith: x.id })}>
    <i className={`plain-light ${x.state}`} />{x.copy ? `◇ ${x.copy.branch}` : x.name}{x.detail && <span className="plain-dim">{x.detail}</span>}</button>)
    : <span className="plain-dim">{t('plain.noTalkers')}</span>}
    {outside > 0 && <button className="plain-chip" data-testid="plain-visitors" title={t('world.visitorOutside')} onClick={() => claimVisitors(roomId)}>↙ {t('plain.visitors', { n: outside })}</button>}</Launcher>;
}
/** A slot whose windows float (intercom, terminals, browsers): only the list that opens them */
const Launcher = ({ children }: { children: ReactNode }) => <div className="plain-launcher">{children}</div>;

// ---- git: the git window on the task's worktree or the room's repo
function Git({ roomId, task }: PanelProps) {
  const open = windowGit.use(e => e.open && !e.minimized);
  const path = repoPath(roomId, task);
  useEffect(() => { openGit({ ...(path ? { path } : {}), view: 'changes' }); }, [path]);
  return <Stage bar={!open && <button className="plain-chip" onClick={() => openGit(path ? { path } : {})}>{t('plain.reopen')}</button>}><GitClient /></Stage>;
}

// ---- pull requests: the git window's «Pull requests» lists, on their own
function Prs() {
  return <Stage><div className="plain-sheet"><PullRequests notify={() => {}} /></div></Stage>;
}

// ---- review: the Review room's board
function Review() { return <Stage><PanelReview /></Stage>; }

/** The terminal of a task (in its worktree) or else of its room, as the game's T */
export const openTerminalOf = (roomId: string, task?: PanelProps['task']) => (task ? openTerminalIn('task:' + task.path, roomId, task.key, task.path) : openTerminal(roomId));

// ---- terminals: the task's or the room's opens on arrival; the list brings any open one forward
function Terms({ roomId, task }: PanelProps) {
  const list = terminals.use(e => e.list);
  const open = () => openTerminalOf(roomId, task);
  useEffect(() => { open(); }, [roomId, task?.path]);
  return <Launcher>{list.map(v => <button key={v.id} className="plain-chip" onClick={() => terminalFront(v.id)}>{v.title}</button>)}
    <button className="plain-chip" onClick={open}>+ {t('plain.newTerminal')}</button></Launcher>;
}

// ---- browsers: the open ones (the list brings one forward) and the shelter's sites to open; outside Electron a site
// opens in a tab of the system's browser, as in the game
const SITES = ['github', 'linear', 'slack', 'outlook', 'discord'];
function Webs() {
  const list = browsers.use(e => e.list);
  return <Launcher>{list.map(v => <button key={v.id} className="plain-chip" onClick={() => browserFront(v.id)}>{pageTitle(v)}</button>)}
    {SITES.filter(id => SPOTS[id] && !list.some(v => v.id === id)).map(id => <button key={id} className="plain-chip" onClick={() => openBrowser(id)}>+ {SPOTS[id].name}</button>)}
    {!list.length && <span className="plain-dim">{t('plain.noBrowsers')}</span>}</Launcher>;
}

// ---- files: the explorer on the task's worktree or the room's folder
function Files({ roomId, task }: PanelProps) {
  const open = filesWindow.use(e => e.isOpen && !e.minimized);
  const root = task?.path ?? roomFolder(roomId);
  useEffect(() => { openFiles(root ? { root } : {}); }, [root]);
  return <Stage bar={!open && <button className="plain-chip" onClick={() => openFiles(root ? { root } : {})}>{t('plain.reopen')}</button>}><Explorer /></Stage>;
}

// ---- work log: Planning's Sync update (without its Jira board view, which is the Planning room's device)
function Log() { return <Stage><WorkLog goBack={() => {}} /></Stage>; }

registerPanel('intercom', Intercom);
registerPanel('git', Git);
registerPanel('prs', Prs);
registerPanel('review', Review);
registerPanel('terminals', Terms);
registerPanel('browsers', Webs);
registerPanel('files', Files);
registerPanel('worklog', Log);

// What opens elsewhere (the git window's Files or «Pull requests», «Review») shows its panel, the Review board in its tab
// instead of over the page; the intercom, terminals and pages are floating windows (plain-windows), so they need no tab.
// With no room in front (Board, Deploy), as the game's G there, they show in the Git room (Work)
const front = (panel: 'git' | 'prs' | 'files') => {
  const v = view.get();
  if (!hasSidebar(v.section) || !currentRoom(v)) go('git', 'work');
  showPanel(panel);
};
// (each open, also of one already open, as G, raises its window's z)
let was = { git: 0, files: 0 };
const follow = () => {
  const g = windowGit.get(), f = filesWindow.get();
  const now = { git: g.open && !g.minimized ? g.z : 0, files: f.isOpen && !f.minimized ? f.z : 0 };
  if (g.prs) { closePRs(); front('prs'); }
  else if (now.git && now.git !== was.git) front('git');
  else if (now.files && now.files !== was.files) front('files');
  else if (juego.get().panel === 'review') { juego.set({ panel: null, panelData: null }); showPanel('review'); }
  was = now;
};
for (const s of [windowGit, filesWindow, juego] as { subscribe: (f: () => void) => unknown }[]) s.subscribe(follow);
