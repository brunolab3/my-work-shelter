// The intercom's parts as a frame given from outside composes them: the game's floating window (Dialog.tsx) and the
// plain client's room. Each takes its dweller, tab and conversation and reads the shared stores (state.ts): no state of
// its own. The live portrait is the window's alone (Dialog.tsx).
import type { SessionSummary, HistoryElement } from '@shared/protocol';
import type { Flaggable } from '@shared/flagged';
import { t } from '@shared/language';
import type { DwellerSummary } from '../gameState';
import { live, client } from '../../net/client';
import { SFX } from '../../ui-core/audio';
import { copyTask } from '../copies';
import { Usage } from '../usage';
import type { View, TabCom, WindowCom } from '../intercomSync';
import { closingSessions, activate, goView, exit, resumeHere } from './state';
import { WithoutConnection, WithoutClaude, Menu, Card, HistoryView, Visitors, New } from './views';
import { Session } from './Session';
import { WorktreePRs, FlagButton, ReviewPR, ReviewerPage, PreflightButton, PagesMenu, ScheduledMenu, ResumePages, TaskPages } from './actions';

/** An intercom's tab in view, its open conversation and what it shows (a tab whose conversation is gone shows the menu) */
export function tabInView(v: WindowCom, sessions: Record<string, SessionSummary>) {
  const p = v.tabs.find(x => x.id === v.active) ?? v.tabs[0];
  const s = p?.view.type === 'session' ? sessions[p.view.sessionId] : undefined;
  const view: View | undefined = p && (p.view.type === 'session' && !s ? { type: 'menu' } : p.view);
  return { p, s, view };
}

/** The conversation's model and its usage, each hidden without it; `usageOnly` where the status line's chip shows the model */
export function ModelUsage({ s, usageOnly }: { s?: SessionSummary; usageOnly?: boolean }) {
  return <>
    {s?.model && !usageOnly && <div className="console-data">{s.model.replace('claude-', '')}</div>}
    {s && (s.context || s.tokens) ? <div className="console-data"><Usage s={s} length /></div> : null}
  </>;
}

// right under the dweller, by importance: pages to review with the task's PRs right below, the ⚑ pending mark, the pre-flight, then the scheduled
// ones; each hidden with nothing, and the whole section with none (CSS `:has`)
/** openBoard: where the task's PRs board opens instead of the game's panel (the plain client's «PRs» tab) */
export function IntercomActions({ h, s, view, flags, openBoard }: { h: DwellerSummary; s?: SessionSummary; view: View; flags: Set<string>; openBoard?: () => void }) {
  const copy = h.copy;
  // the conversation in view, open or closed: its summary, or the one being resumed
  const conversation: Flaggable | undefined = s ?? (view.type === 'new' && view.resume ? { claudeId: view.resume.claudeId } : undefined);
  const prs = copy ? <WorktreePRs copy={copy} roomId={h.room} hid={h.place} openBoard={openBoard} /> : null;
  const pages = s ? <PagesMenu key={s.id} s={s} prs={prs} /> : view.type === 'new' && view.resume ? <ResumePages key={view.resume.claudeId} roomId={h.room} claudeId={view.resume.claudeId} task={copy ? copyTask(copy) : undefined} prs={prs} />
    : copy && copyTask(copy) && !copy.review ? <TaskPages key={copyTask(copy)} task={copyTask(copy)!} prs={prs} /> : null;
  return (
    <div className="console-actions" role="group" aria-label={t('windows.actions')}>
      <div className="console-actions-title" aria-hidden>{t('windows.actions')}</div>
      {pages ?? prs}
      <FlagButton c={conversation} flags={flags} />
      <ReviewPR roomId={h.room} s={s} copy={copy} />
      {copy?.review?.page ? <ReviewerPage path={copy.review.page} /> : null}
      {copy ? <PreflightButton copy={copy} /> : null}
      {/* with `key`: each conversation with its own list (nothing from the previous tab while its own arrives) */}
      <ScheduledMenu key={'p' + (s?.id ?? (view.type === 'new' ? view.resume?.claudeId : '') ?? '')} h={h} s={s} resume={view.type === 'new' ? view.resume?.claudeId : undefined} />
    </div>
  );
}

/** A conversation of the history in this tab: still open, its own tab (or this one on it); else this tab to resume it */
export function resumeInTab(hid: string, v: WindowCom, pid: string, el: HistoryElement) {
  const already = Object.values(live.get().sessions).find(x => x.claudeId === el.claudeId && x.state !== 'closed');
  if (already) { const t = v.tabs.find(x => x.view.type === 'session' && x.view.sessionId === already.id); if (t) activate(hid, t.id); else goView(hid, pid, { type: 'session', sessionId: already.id }); }
  else if (el.inProgress) SFX.notAllowed();
  else goView(hid, pid, { type: 'new', resume: el });
}

/** What a tab shows: the menu, a new job or one to resume, the archive, the visitors, the profile or the conversation.
 *  A frame given from outside can replace Esc at the top (`onExit`, the window's minimise) and keep keys (Session) */
export function IntercomTab({ h, v, p, s, view, onExit, frameKeys }: { h: DwellerSummary; v: WindowCom; p: TabCom; s?: SessionSummary; view: View; onExit?: () => void; frameKeys?: (e: KeyboardEvent) => boolean }) {
  const connected = live.use(e => e.connected);
  const claudeOk = live.use(e => e.claudeOk);
  const hid = h.place;
  const exitHere = onExit ?? (() => exit(hid));
  const go = (view: View) => goView(hid, p.id, view);
  const onMenu = () => go({ type: 'menu' });
  return !connected ? <WithoutConnection /> : !claudeOk ? <WithoutClaude /> :
    p.sessionWait ? <div className="screen-console phosphor"><p className="voice">{t('windows.startingTheJob')}</p></div> :
    view.type === 'menu' ? <Menu h={h} go={go} exit={exitHere} /> :
    view.type === 'new' ? <New h={h} p={p} resume={view.resume} goBack={onMenu} /> :
    view.type === 'visitors' ? <Visitors h={h} goBack={onMenu} resume={el => resumeHere(h, p.id, el)} /> :
    view.type === 'history' ? <HistoryView h={h} goBack={onMenu} pick={el => resumeInTab(hid, v, p.id, el)} /> :
    view.type === 'card' ? <Card h={h} goBack={onMenu} /> :
    s ? <Session h={h} s={s} p={p} exit={exitHere} frameKeys={frameKeys} onClose={() => { closingSessions.add(s.id); client.send({ t: 'closeSession', sessionId: s.id }); onMenu(); }} /> : null;
}
