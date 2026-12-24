// A room's or task's conversation, the plain client's main area: the intercom of the place in front (a task's
// worktree or the room's main copy; world.ts: usePlaceOf) docked in the page, in plain's own look. On top its
// tabs (the open ones, «+» another), then the tab's body (ui/intercom/parts.tsx: the log, what is queued, a pending
// permission, question or plan inline, the composer) and, on the right, a rail that folds: state, model and usage, and
// the actions (its changes and its terminal, pages, review page and Compare, the task's PRs, pre-flight, ⚑, scheduled);
// ⌘T opens a tab and ⌘W closes the one in front, as the game's window. With no conversation open,
// its start: a new one, the latest to resume (or the whole history) and the visitors. The same stores as the game's
// window (ui/intercom/state.ts), so tabs and drafts are the same in both views; the place is the one talked to
// (`talkingWith`) while it shows. No portrait (the busts are 3D renders) and no window chrome. On a task, its «PRs» tab is
// the deployment board with only that task's PRs (TaskPRs). Docked beside the Review board (ReviewPage.tsx), Esc at the
// top of a tab closes it, and its rail has neither the task's actions nor its PRs (the board retires a review).
import { useEffect, useRef, useState } from 'react';
import type { HistoryElement, SessionSummary } from '@shared/protocol';
import { t } from '@shared/language';
import { worktreeTask } from '@shared/tasks';
import { client, live, loadHistory } from '../net/client';
import { juego, type DwellerSummary } from '../ui/gameState';
import { interlocutor, roomPlace } from '../ui/copies';
import { intercoms, ensureIntercom, activate, newTab, askClose, closeAlready, update, goView, tabItem, useFlags, inRunning, sessionOf, ago, withText, type WindowCom } from '../ui/intercom/state';
import { tabInView, ModelUsage, IntercomActions, IntercomTab, resumeInTab } from '../ui/intercom/parts';
import { StateChip, openLocalPage } from '../ui/intercom/actions';
import { PopupScope } from '../ui/intercom/popups';
import { openGit } from '../ui/git/window';
import { MAC } from '../ui/windows';
import { DeploymentBoard } from '../ui/Deploy';
import { inspectWorktree, mergeAndClean, discardWorktree, type WorktreeInfo } from '../ui/worktreeActions';
import { SFX } from '../ui-core/audio';
import type { View, TabCom } from '../ui/intercomSync';
import { isJumpKey, railActions, roomTabs, sectionOf } from './model';
import { view, go, showPanel, foldRail } from './view';
import { usePlaceOf } from './world';
import { Stage, repoPath, openTerminalOf } from './panels';
import type { PanelProps } from './slots';
import '../ui/styles.css';
import './conversation.css';   // after the game's styles: layout of the docked parts, in the game's look

// Esc at the top of a tab leaves the page as it is (the window's would minimise it): only the composer lets go of the keys
const roomType = (roomId: string): string => live.get().state?.rooms?.find((r: any) => r.id === roomId)?.type ?? '';
const letGo = () => (document.activeElement as HTMLElement | null)?.blur();

export function Conversation({ roomId, task }: PanelProps) {
  const hid = usePlaceOf(roomId, task?.path);
  if (!hid) return <div className="plain-convo-none plain-dim">{task ? t('plain.convo.noCopy') : t('plain.noTalkers')}</div>;
  // keyed: a store's hook keeps its first selector until the store changes (ui/store.ts)
  return <Place key={hid} hid={hid} place={{ roomId, task }} />;
}

function Place({ hid, place }: { hid: string; place: PanelProps }) {
  const h = juego.use(e => interlocutor(hid, e));
  const v = intercoms.use(e => e.list.find(x => x.place === hid));
  const talking = juego.use(e => e.talkingWith);
  // its intercom exists while it shows (closing its last tab makes a fresh one) and is the one talked to
  useEffect(() => {
    if (!v) ensureIntercom(hid);
    if (talking !== hid) juego.set({ talkingWith: hid });
  }, [!!v, talking]);
  useEffect(() => () => { if (juego.get().talkingWith === hid) juego.set({ talkingWith: null }); }, []);
  if (!h || !v) return null;
  return <Docked h={h} v={v} place={place} />;
}

function Docked({ h, v, place }: { h: DwellerSummary; v: WindowCom; place: PanelProps }) {
  const sessions = live.use(e => e.sessions);
  const connected = live.use(e => e.connected && e.claudeOk);
  const flags = useFlags();
  const folded = view.use(x => !!x.railFolded);
  const { p, s, view: shown } = tabInView(v, sessions);
  const hid = h.place;
  // ⌘T and ⌘W, also while writing (before anyone: the floating terminals, git, pages and Files keep theirs), unless a
  // game panel or the switcher is over it
  const active = useRef(v.active); active.current = v.active;
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      const cmd = MAC ? e.metaKey && !e.ctrlKey && !e.shiftKey : e.ctrlKey && e.shiftKey;
      if (!cmd || e.altKey || (e.code !== 'KeyT' && e.code !== 'KeyW') || juego.get().panel || view.get().switcher
        || (e.target as HTMLElement | null)?.closest?.('.window-terminal, .window-git, .window-browser, .ventana-archivos')) return;
      e.preventDefault(); e.stopPropagation();
      if (e.code === 'KeyT') newTab(hid); else askClose(hid, [active.current]);
    };
    addEventListener('keydown', f, true); return () => removeEventListener('keydown', f, true);
  }, [hid]);
  if (!p || !shown) return null;
  return (
    <PopupScope><div className="plain-convo" data-intercom-frame data-testid="plain-convo">
      <div className="plain-convo-main">
        <ConvTabs h={h} v={v} />
        {v.confirm && <Confirm hid={hid} v={v} />}
        <div className="plain-convo-body" key={p.id}>
          {shown.type === 'menu' && !p.sessionWait && connected ? <Start h={h} v={v} p={p} />
            : <IntercomTab h={h} v={v} p={p} s={s} view={shown} onExit={place.docked ?? letGo} frameKeys={isJumpKey} />}
        </div>
      </div>
      <aside className={'plain-rail console-bevel' + (folded ? ' folded' : '')} data-testid="plain-rail">
        <button className="plain-rail-fold" title={t('plain.convo.rail')} aria-expanded={!folded} onClick={() => foldRail(!folded)}>{folded ? '‹' : '›'}</button>
        {!folded && <Rail h={h} s={s} shown={shown} flags={flags} place={place} />}
      </aside>
    </div></PopupScope>
  );
}

// the intercom's tabs as a plain strip: each with its state, ✎ written, ⚑ pending and ×; «+» another (its start)
function ConvTabs({ h, v }: { h: DwellerSummary; v: WindowCom }) {
  const sessions = live.use(e => e.sessions);
  const flags = useFlags();
  const items = v.tabs.map(x => tabItem(x, h, sessions, flags));
  return (
    <div className="plain-convo-tabs" role="tablist">
      {items.map(x => <div key={x.id} role="tab" aria-selected={x.id === v.active} data-testid="plain-convo-tab" className={'plain-convo-tab' + (x.id === v.active ? ' selected' : '')}>
        <button className="plain-convo-tab-name" title={x.title ?? x.name} onClick={() => activate(h.place, x.id)}>
          <i className={`plain-light ${x.state ?? 'idle'}`} />{x.draft && <span className="plain-dim">✎</span>}{x.flagged && <span className="plain-mark flagged">⚑</span>}<span className="plain-convo-tab-text">{x.name}</span>
        </button>
        <button className="plain-convo-tab-x" title={t('plain.convo.closeTab')} aria-label={t('plain.convo.closeTab')} onClick={() => askClose(h.place, [x.id])}>×</button>
      </div>)}
      <button className="plain-convo-plus" data-testid="plain-convo-new" title={t('plain.convo.newTab')} onClick={() => newTab(h.place)}>+</button>
    </div>
  );
}

// closing a tab that works, waits or has something written asks first (askClose leaves `confirm`)
function Confirm({ hid, v }: { hid: string; v: WindowCom }) {
  const tabs = v.tabs.filter(x => v.confirm!.includes(x.id));
  const running = tabs.map(sessionOf).some(inRunning), written = tabs.some(withText);
  return (
    <div className="plain-convo-confirm" role="alertdialog" data-testid="plain-convo-confirm">
      <b>{tabs.length > 1 ? t('windows.closeTheTabs') : running ? t('windows.closeThisConversation') : t('windows.closeThisTab')}</b>
      <span className="plain-dim">{[running && t('plain.convo.closeRunning'), written && t('plain.convo.closeWritten')].filter(Boolean).join(' ')}</span>
      <button className="plain-chip" onClick={() => closeAlready(hid, v.confirm!)}>{t('plain.convo.close')}</button>
      <button className="plain-chip" autoFocus onClick={() => update(hid, { confirm: undefined })}>{t('plain.convo.cancel')}</button>
    </div>
  );
}

// A tab with nothing open yet: a new conversation, the latest of this place to resume (its whole history in the game's
// archive view) and, in a room's main copy, the conversations open outside the shelter
const RECENT = 8;
function Start({ h, v, p }: { h: DwellerSummary; v: WindowCom; p: TabCom }) {
  const go = (to: View) => goView(h.place, p.id, to);
  const visitors = live.use(e => e.visitors.filter(x => x.roomId === h.room).length);
  const flags = useFlags();
  const [list, setList] = useState<HistoryElement[] | null>(null);
  useEffect(() => { let alive = true; loadHistory(h.room, h.copy?.path).then(r => { if (alive) setList(r.list); }); return () => { alive = false; }; }, [h.room, h.copy?.path]);
  const recent = (list ?? []).filter(x => !x.outside).sort((a, b) => b.modified - a.modified).slice(0, RECENT);
  return (
    <div className="plain-start phosphor" data-testid="plain-convo-start">
      <div className="plain-start-actions">
        <button className="plain-button primary" data-testid="plain-convo-newconv" onClick={() => go({ type: 'new' })}>{t('plain.convo.new')}</button>
        <button className="plain-button" onClick={() => go({ type: 'history' })}>{t('plain.convo.history')}</button>
        {visitors > 0 && !h.copy && <button className="plain-button" data-testid="plain-visitors" title={t('world.visitorOutside')} onClick={() => go({ type: 'visitors' })}>↙ {t('plain.visitors', { n: visitors })}</button>}
      </div>
      <h3>{t('plain.convo.recent')}</h3>
      {list === null ? <p className="plain-dim">{t('plain.convo.loading')}</p> : !recent.length ? <p className="plain-dim">{t('plain.convo.noRecent')}</p> :
        <ul className="plain-start-list">{recent.map(el => <li key={el.claudeId}>
          <button data-testid="plain-convo-resume" onClick={() => resumeInTab(h.place, v, p.id, el)}>
            {flags.has(el.claudeId) && <span className="plain-mark flagged">⚑</span>}<span className="plain-start-title">{el.title}</span>
            <span className="plain-dim">{[ago(el.modified), el.branch, el.inProgress && t('plain.convo.inProgress')].filter(Boolean).join(' · ')}</span>
          </button>
        </li>)}</ul>}
    </div>
  );
}

// the right rail: who (a task's branch and changes, or the room's), its changes and terminal, the conversation's state,
// model and usage, and the intercom's actions; the task's PRs list opens its board in the «PRs» tab
function Rail({ h, s, shown, flags, place }: { h: DwellerSummary; s?: SessionSummary; shown: View; flags: Set<string>; place: PanelProps }) {
  const repo = live.use(e => e.repos[h.room]);
  const copy = h.copy;
  return (
    <div className="plain-rail-body">
      <div className="plain-rail-who"><b>{copy ? `◇ ${copy.branch || t('windows.noBranch')}` : t('plain.mainCopy')}</b><span className="plain-dim">{h.nameRoom}</span></div>
      <PlaceActions {...place} />
      <StateChip s={s} />
      {copy ? <div className="console-data">{copy.changes ? t('windows.nChanges', { n: copy.changes }) : t('windows.noChanges')}{copy.advanced ? ` · ${t('windows.nCommitsToMerge', { n: copy.advanced })}` : ''}</div>
        : repo?.branch && <div className="console-data">{t('windows.branch')} <b>{repo.branch}</b>{repo.changes ? ` · ${t('windows.nChanges', { n: repo.changes })}` : ''}</div>}
      <ModelUsage s={s} usageOnly />
      <IntercomActions h={h} s={s} view={shown} flags={flags} openBoard={place.task && !place.docked && roomTabs(roomType(place.roomId), true).includes('taskprs') ? () => showPanel('taskprs') : undefined} />
    </div>
  );
}

// «Changes»: the newest compare page made of this worktree or repo (compare_changes), or else the git client on it
// (Version Control's tab); «Terminal»: its terminal, as t. On a task, its copy's panel's «Merge and clean» and «Discard»
// (ui/worktreeActions.ts): merging starts the merger's conversation in the main copy and goes there; discarding asks inline
// with what would be lost, and once gone the room shows its main copy
function PlaceActions({ roomId, task, docked }: PanelProps) {
  const path = repoPath(roomId, task);
  const changes = () => client.action<{ file: string } | null>('compares.ofWorktree', { path })
    .then(r => { if (r?.file) openLocalPage(Promise.resolve(r.file)); else openGit({ path, view: 'changes' }); }, () => openGit({ path, view: 'changes' }));
  const actions = railActions(!!task, docked ? 'review' : roomType(roomId));
  return (
    <div className="plain-rail-actions">
      {path && <button className="plain-chip" data-testid="plain-rail-changes" title={t('plain.convo.changesHint')} onClick={changes}>{t('plain.convo.changes')}</button>}
      <button className="plain-chip" data-testid="plain-rail-terminal" title={t('plain.convo.terminalHint')} onClick={() => openTerminalOf(roomId, task)}>{t('plain.convo.terminal')}</button>
      {task && actions.includes('merge') && <TaskCleanup roomId={roomId} path={task.path} />}
    </div>
  );
}

function TaskCleanup({ roomId, path }: { roomId: string; path: string }) {
  const roomName: string = live.use(e => e.state?.rooms?.find((r: any) => r.id === roomId)?.name ?? roomId);
  const [asking, setAsking] = useState<WorktreeInfo | null>(null);
  const [notice, setNotice] = useState('');
  const mainCopy = () => go(roomId, sectionOf(roomType(roomId)) ?? 'rooms', null);
  const merge = () => mergeAndClean(roomId, path)
    .then(() => dispatchEvent(new CustomEvent('shelter:go', { detail: { roomId, place: roomPlace(roomId), talk: true } })), e => setNotice((e as Error).message));
  const discard = () => { setNotice(''); inspectWorktree(path).then(info => {
    if (info.busy) { SFX.notAllowed(); setNotice(t('panels.discardNoSomeoneIsWorking')); } else setAsking(info);
  }, e => setNotice((e as Error).message)); };
  const confirm = () => asking && discardWorktree(roomId, asking).then(mainCopy, e => { setAsking(null); setNotice((e as Error).message); });
  return <>
    <button className="plain-chip" data-testid="plain-rail-merge" title={t('plain.convo.mergeHint', { name: roomName })} onClick={merge}>{t('plain.convo.merge')}</button>
    <button className="plain-chip danger" data-testid="plain-rail-discard" title={t('plain.convo.discardHint')} onClick={discard}>{t('plain.convo.discard')}</button>
    {asking && <div className="plain-rail-confirm" role="alertdialog" data-testid="plain-rail-discard-confirm">
      <b>{t('plain.convo.discardAsk')}</b>
      {(asking.state.length > 0 || asking.commits.length > 0 || asking.ignored.length > 0) && <span className="plain-dim">
        {t('panels.youWillLoseChangesUncommitted', { changes: asking.state.length, commits: asking.commits.length, base: asking.base })}{asking.ignored.length ? t('panels.andNIgnoredFilesE', { n: asking.ignored.length, eg: asking.ignored.slice(0, 3).join(', ') }) : ''}.</span>}
      <button className="plain-chip danger" data-testid="plain-rail-discard-yes" onClick={confirm}>{t('plain.convo.discardYes')}</button>
      <button className="plain-chip" autoFocus data-testid="plain-rail-discard-no" onClick={() => setAsking(null)}>{t('plain.convo.cancel')}</button>
    </div>}
    {notice && <p className="plain-rail-notice" role="status">{notice}</p>}
  </>;
}

/** A task's «PRs» tab: the deployment board with only its PRs in every repo; its Esc comes back to the conversation */
export function TaskPRs({ roomId, task }: PanelProps) {
  const key = task && worktreeTask(task);
  if (!key) return <div className="plain-convo-none plain-dim">{t('plain.convo.noTask')}</div>;
  return <Stage><DeploymentBoard roomId={roomId} task={key} goBack={() => showPanel('conversation')} /></Stage>;
}
