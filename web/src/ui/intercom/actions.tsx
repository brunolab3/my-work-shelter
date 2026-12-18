// The intercom's actions: the conversation's state, its pages, the ⚑ mark, the PR to review, the task's PRs and
// pre-flight, and the scheduled messages.
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { SessionSummary, LogInput } from '@shared/protocol';
import { flagOf, type Flaggable } from '@shared/flagged';
import { t } from '@shared/language';
import { juego, type DwellerSummary } from '../gameState';
import { live, client, addNotice } from '../../net/client';
import { SFX } from '../../ui-core/audio';
import { FLAG_SHORTCUT } from '../windows';
import { branchCaption, copyCaption, copyTask } from '../copies';
import { linkMenu } from '../linkOptions';
import { openLink, openPage, pageAnswers, pageNotes, validatePage, answerPage, carryPageAnswers, pageViews, viewedAt, pageTask } from '../Browsers';
import { sessionPages, pendingPages, samePage, livePages, questionInput, taskAnswersKey, carryAnswers, type CompareRow } from '@shared/sessionPages';
import { directionMark, scheduledSender } from '../scheduledSender';
import { byPlace, describeWhen, describeWhenShort, localInput, ofConversationView, ofPlace, scheduledDirection, type ScheduledMessage } from '@shared/scheduled';
import type { PRBoard } from '@shared/board';
import { worktreePRs, worktreeTask, pRTask, sessionTask } from '@shared/tasks';
import { openReviewConversation } from '../reviewConversation';
import { reviewOfIntercom, type ReviewConversation } from '@shared/reviews';
import { openPreflight, PRSize } from '../Preflight';
import { outsized } from '@shared/deploy';
import { jiraBoard, myPRs } from '../tasks';
import { toggleFlag, ago, minimizeIntercom } from './state';
import { folderOf } from './Session';

export function StateChip({ s }: { s?: SessionSummary }) {
  const st: Record<string, [string, string]> = { starting: [t('windows.starting'), 'work'], working: [t('windows.working'), 'work'], waiting: [t('windows.waitingForYou'), 'hold'], finished: [t('windows.finished'), 'end'], idle: [t('windows.ready'), 'end'], error: [t('windows.fault'), 'err'], closed: [t('windows.closed'), 'rest'] };
  if (!s) return <span className="chip-state rest">{t('windows.noSession')}</span>;
  const [txt, cls] = st[s.state] ?? [s.state, 'rest'];
  return <span className={'chip-state ' + cls}>{txt}</span>;
}

// Las páginas de la conversación (planes, informes, comparaciones que ha enlazado): cuáles quedan por revisar, abrirlas
// (sus notas vuelven a esta conversación) y validar sin notas las que estén bien (shared/sessionPages.ts)
const PR_STATE: Record<PRBoard['state'], string> = { open: '●', draft: '◌', merged: '✓', closed: '✕' };
const prStateName = (e: PRBoard['state']) => e === 'open' ? t('windows.prState.open') : e === 'draft' ? t('windows.prState.draft') : e === 'merged' ? t('windows.prState.merged') : t('windows.prState.closed');
export function WorktreePRs({ copy, roomId, hid, openBoard }: { copy: { path: string; branch: string }; roomId: string; hid: string; openBoard?: () => void }) {
  const fromBoard = jiraBoard.use(x => x.prs);
  const [read, setRead] = useState<PRBoard[] | null>(null);
  const { path, branch } = copy;
  useEffect(() => { let stillAlive = true; myPRs().then(l => { if (stillAlive) setRead(l); }); return () => { stillAlive = false; }; }, [branch]);
  const folder: string = live.use(e => ((e.state?.rooms ?? []) as any[]).find(x => x.id === roomId)?.path ?? '');
  // los de la tarea del worktree (todas sus ramas) en el repo de esta sala
  const all = useMemo(() => fromBoard.length ? fromBoard : read ?? [], [fromBoard, read]);
  const prs = useMemo(() => branch ? worktreePRs(all, { path, branch }, folder) : [], [all, path, branch, folder]);
  // its board (the deployment board with only this task's PRs, in every repo); Esc there comes back to this intercom
  const task = worktreeTask({ path, branch }) ?? (prs[0] && pRTask(prs[0]));
  // the diff's size judged as on the deploy board: against its task's other PRs in every repo
  const big = useMemo(() => prs.filter(p => outsized(p, all)).length, [prs, all]);
  const [open, setOpen] = useState(false);
  const list = useListAtButton(open);
  if (!prs.length) return null;
  const openCount = prs.filter(p => p.state === 'open' || p.state === 'draft').length;
  // like the pages: a button with the count and, on click, the whole list at the button
  return <span className="pages-session prs-copia">
    <button className="console-x" title={t('windows.taskPRsHint')} onClick={() => { setOpen(x => !x); SFX.click(); }}>
      ⑂ {t('windows.pullRequests')} ({openCount < prs.length ? `${openCount}/${prs.length}` : prs.length}){big ? <span className="pr-size outsized" title={t('windows.taskPRsOutsized', { n: big })}> ⚠</span> : null}
    </button>
    {open && <ul ref={list} className="pages-list">{task && <li className="prs-board">
      <button className="page-name" title={t('windows.taskPRsBoardHint')} onClick={() => { setOpen(false); SFX.click(); if (openBoard) { openBoard(); return; } minimizeIntercom(); juego.set({ panel: 'room', panelData: { roomId, view: 'deployment', task, back: hid } }); }}>▦ {t('windows.taskPRsBoard')}</button>
    </li>}{prs.map(p => <li key={p.url} className={'pr-' + p.state}>
      <span className="pr-brand" title={prStateName(p.state)}>{PR_STATE[p.state]}</span>
      <button className="page-name" title={`${p.repo}#${p.number} · ${p.branch}\n${p.title}`} onClick={() => { openLink(p.url); setOpen(false); }} onContextMenu={linkMenu(p.url)}>#{p.number} {p.title}</button>
      <span className="dim">{prStateName(p.state)}</span>
      <PRSize p={p} prs={all} />
      {p.checks === 'FAILURE' || p.checks === 'ERROR' ? <span className="pr-bad">✕ CI</span> : null}
      {p.review === 'APPROVED' ? <span className="pr-good">✓</span> : p.review === 'CHANGES_REQUESTED' ? <span className="pr-bad">±</span> : null}
    </li>)}</ul>}
  </span>;
}

// the pre-flight of the copy's task: all its parts in every repo (Preflight.tsx), only once the task has a PR (the same
// list `WorktreePRs` reads)
// ⚑ The pending mark of the conversation in view, open or closed (closed ones have no title-bar ⚑ nor tab to mark)
export function FlagButton({ c, flags }: { c?: Flaggable; flags: Set<string> }) {
  const on = flagOf(c, flags);
  if (on === undefined) return null;
  return <span className="pages-session marca-conversacion">
    <button className={'console-x button-mark' + (on ? ' checked' : '')} aria-pressed={on} title={t(on ? 'windows.flag.clear' : 'windows.flag.set', { shortcut: FLAG_SHORTCUT })} onClick={() => toggleFlag(c)}>⚑ {t(on ? 'windows.flag.buttonOn' : 'windows.flag.button')}</button>
  </span>;
}

// a Review room conversation's PR (shared/reviews.ts): its link, «Compare» and, once drafted, «📝 review page», the same
// pages as its card's (Review.tsx); with no conversation open, its copy's, and «💬 open conversation»
export function ReviewPR({ roomId, s, copy }: { roomId: string; s?: SessionSummary; copy?: { path: string } }) {
  const reviews = live.use(e => e.reviews.reviews);
  const of = useMemo(() => reviewOfIntercom(reviews, roomId, s, copy), [reviews, roomId, s?.roomId, s?.cwd, s?.worktree, copy?.path]);
  if (!of) return null;
  const { pr } = of;
  const draft = pr.page;
  const compare = () => { SFX.click(); openLocalPage(client.action<{ path: string }>('review.compare', { url: pr.url }).then(r => r.path)); };
  return <span className="pages-session pr-review">
    <button className="console-x" title={`${t('reviews.intercomPRHint')}\n${pr.title}`} onClick={() => { SFX.click(); openLink(pr.url); }} onContextMenu={linkMenu(pr.url)}>⑂ {pr.repo}#{pr.number} {pr.title.length > 60 ? pr.title.slice(0, 59) + '…' : pr.title}</button>
    <button className="console-x" title={t('reviews.compareHint')} onClick={compare}>{t('reviews.compare')}</button>
    {draft && <button className="console-x review-draft" title={t('reviews.page.openHint')} onClick={() => { SFX.click(); openLocalPage(Promise.resolve(draft)); }}>{t('reviews.page.open')}</button>}
    {!s && (of.review.started || pr.ai?.conversation) && <button className="console-x review-conversation" title={t('reviews.conversationHint')} onClick={() => openReviewConversation(client.action<ReviewConversation>('review.conversation', { url: pr.url }))}>{t('reviews.conversation')}</button>}
  </span>;
}

// a repo room's compare reviewer (server/compareReview.ts): the page it reviews, or reviewed last
export function ReviewerPage({ path }: { path: string }) {
  return <span className="pages-session pr-review">
    <button className="console-x" title={t('reviewer.comparePageHint')} onClick={() => { SFX.click(); openLocalPage(Promise.resolve(path)); }}>🔍 {t('reviewer.comparePage')}</button>
  </span>;
}
export const openLocalPage = (path: Promise<string>) => path
  .then(p => client.action<any>('link.local', { path: p }))
  .then(r => { if (r?.page) openPage(r.page.url, r.page.title, undefined, r.page.path, r.page.review); else SFX.notAllowed(); })
  .catch(e => { addNotice('error', String(e?.message ?? e)); SFX.notAllowed(); });

// the pre-flight of a task's worktree is always at hand, PR or not: its compare is reviewed before the first push too
export function PreflightButton({ copy }: { copy: { path: string; branch: string } }) {
  const task = copyTask(copy);
  if (!task) return null;
  return <span className="pages-session preflight-copia">
    <button className="console-x" title={t('preflight.actionHint')} onClick={e => { SFX.click(); openPreflight(task, e.currentTarget); }}>✈ {t('preflight.action', { key: task })}</button>
  </span>;
}

// the log's entries that can link pages, read from the whole log (the intercom holds only a page of it) and kept only
// while a conversation is in view (none with an empty `key`)
function useLinkEntries(data: { sessionId: string } | { roomId: string; claudeId: string }, key: string) {
  const [l, setL] = useState<LogInput[]>([]);
  useEffect(() => {
    if (!key) { setL([]); return; }
    let stillAlive = true;
    client.action<LogInput[]>('log.links', data).then(x => { if (stillAlive) setL(Array.isArray(x) ? x : []); }).catch(() => {});
    return () => { stillAlive = false; };
  }, [key]);
  return l;
}
export function PagesMenu({ s }: { s: SessionSummary }) {
  const held = live.use(e => e.entries[s.id]);
  const fromLog = useLinkEntries({ sessionId: s.id }, s.id);
  // after a handoff, the old conversation's pages too, from its transcript while it exists, and its answers
  const old = s.handoffClaudeId;
  const fromOld = useLinkEntries({ roomId: s.roomId, claudeId: old ?? '' }, old ? `${s.roomId}\n${old}` : '');
  useEffect(() => { if (old) carryPageAnswers(old, s.id); }, [old, s.id, s.claudeId]);
  const log = useMemo(() => { const ids = new Set((held ?? []).map(e => e.id)); return [...(old ? fromOld : []), ...fromLog.filter(e => !ids.has(e.id)), ...(held ?? [])]; }, [held, fromLog, fromOld, old]);
  // con la pregunta que espera respuesta: lo que enlaza (la comparación que pide aprobar) ya sale
  const questions = s.pending?.type === 'question' ? s.pending.questions : undefined;
  const since = useMemo(() => Date.now(), [s.pending?.id]);
  const entries = useMemo(() => [...(log ?? []), ...(questions?.length ? [questionInput(questions, since)] : [])], [log, questions, since]);
  // in a task worktree, the task's folders too (server/taskPages.ts), read again after each turn
  return <>
    <PagesList sessionId={s.id} claudeId={s.claudeId} entries={entries} base={folderOf(s)} task={sessionTask(s)} turns={s.turns} />
    <CompareList claudeIds={[s.claudeId, old]} sessionId={s.id} refresh={`${s.turns}|${s.pending?.id ?? ''}`} />
  </>;
}

// The compares this conversation made with compare_changes (action `compares.ofConversation`, server/compare.ts), newest
// first, never in 📄: the newest one shows and the rest sit behind «+N», unfolded in place. Each opens in the «Página»
// window, as from a link; the pre-flight and the push gate are their own. Asked when it appears, after each turn and
// with each new question (the compare it asks to approve)
function CompareList({ claudeIds, sessionId, refresh }: { claudeIds: (string | undefined)[]; sessionId?: string; refresh?: string }) {
  const ids = claudeIds.filter((x): x is string => !!x).join('\n');
  const [rows, setRows] = useState<CompareRow[]>([]);
  const [more, setMore] = useState(false);
  useEffect(() => {
    if (!ids) { setRows([]); return; }
    let stillAlive = true;
    client.action<CompareRow[]>('compares.ofConversation', { claudeIds: ids.split('\n') }).then(l => { if (stillAlive) setRows(Array.isArray(l) ? l : []); }).catch(() => {});
    return () => { stillAlive = false; };
  }, [ids, refresh]);
  if (!rows.length) return null;
  const openRow = (r: CompareRow) => client.action('link.local', { path: r.file })
    .then((x: any) => { if (x?.page) openPage(x.page.url, x.page.title, sessionId, x.page.path, x.page.review); else SFX.click(); }).catch(() => SFX.notAllowed());
  const row = (r: CompareRow, first: boolean) => <button key={r.file + r.head + r.ts} className={'console-x compare-row' + (first ? '' : ' dim')} title={t('windows.compareHint', { branch: r.branch, commit: r.head.slice(0, 12), when: new Date(r.ts).toLocaleString() })} onClick={() => openRow(r)}>
    {t('windows.compareRow', { when: ago(r.ts), branch: r.branch, commit: r.head.slice(0, 7) })}
  </button>;
  return (
    <span className="pages-session compares-session">
      <span className="compare-newest">
        {row(rows[0], true)}
        {rows.length > 1 && <button className="console-x compare-more" title={t(more ? 'windows.compareLessHint' : 'windows.compareMoreHint', { n: rows.length - 1 })} onClick={() => { setMore(x => !x); SFX.click(); }}>{more ? '−' : t('windows.compareMore', { n: rows.length - 1 })}</button>}
      </span>
      {more && rows.slice(1).map(r => row(r, false))}
    </span>
  );
}

// the after-turn ones first, then the dated ones, then the background work, pending until the day's final 5-hour window
const tiers = (l: ScheduledMessage[]) => [...l.filter(x => x.afterTurn), ...l.filter(x => !x.nextWindow && !x.afterTurn), ...l.filter(x => x.nextWindow)];

// The scheduled messages (server/scheduled.ts) of what the intercom shows: those the open conversation scheduled and
// those waiting for its turn to end (from anyone: another room, the game, the Overseer's «When it finishes»); with
// none open, those of the conversation being resumed or, from the menu, every one of this room or hologram (ofPlace), so
// they're seen before opening their conversation; the room's dweller's lists the whole room, under a heading per
// hologram (byPlace: the main copy first) once one of its worktrees has some, and one per task whose hologram is still
// to come (a message to the room with a key that has no worktree yet: it moves to that hologram once it appears). When the next one is due and, unfolded,
// each with ✎ (change the time or the text) and ✕ (cancel it)
export function ScheduledMenu({ h, s, resume }: { h: DwellerSummary; s?: SessionSummary; resume?: string }) {
  const all = live.use(e => e.scheduled);
  const worktrees = live.use(e => e.repos[h.room]?.worktrees);
  const rooms: any[] = live.use(e => e.state?.rooms ?? []);
  const conversation = s ?? (resume ? { claudeId: resume } : undefined);
  const groups = useMemo(() => {
    const l: { worktree?: string; task?: string; items: ScheduledMessage[] }[] = conversation ? [{ items: ofConversationView(all, conversation) }]
      : h.copy ? [{ worktree: h.copy.path, items: ofPlace(all, h.room, h.copy.path, worktrees ?? []) }] : byPlace(all, h.room, worktrees ?? []);
    // what arrives here (from others, then its own reminders) before what it sends elsewhere, so they don't interleave
    const rank = { in: 0, self: 1, out: 2 };
    return l.map(g => ({ ...g, items: tiers(g.items).sort((a, b) => rank[scheduledDirection(a, conversation)] - rank[scheduledDirection(b, conversation)]) }));
  }, [all, worktrees, s?.id, s?.claudeId, resume, h.room, h.copy?.path]);
  const mine = useMemo(() => tiers(groups.flatMap(g => g.items).sort((a, b) => a.when - b.when)), [groups]);
  const headed = !conversation && !h.copy && groups.some(g => g.worktree || g.task);
  const groupName = (g: { worktree?: string; task?: string }) => {
    if (g.task) return t('windows.scheduledNewHologram', { key: g.task });
    const w = g.worktree && worktrees?.find(x => x.path === g.worktree);
    return w ? `◇ ${copyCaption(w, copyTask(w) ?? branchCaption(w.branch))}` : t('windows.scheduledMainCopy');
  };
  const [open, setOpen] = useState(false);
  const list = useListAtButton(open);
  const [editing, setEditing] = useState<{ id: string; when: string; message: string; error?: string } | null>(null);
  if (!mine.length) return null;
  const cancel = (x: ScheduledMessage) => { client.action('scheduled.cancel', { id: x.id }).then(() => SFX.click()).catch(() => SFX.notAllowed()); };
  const sendNow = (x: ScheduledMessage) => { client.action('scheduled.now', { id: x.id }).then(() => SFX.click()).catch(() => SFX.notAllowed()); };
  const save = () => {
    if (!editing) return;
    client.action('scheduled.edit', { id: editing.id, when: editing.when || undefined, message: editing.message })
      .then(() => { setEditing(null); SFX.click(); }).catch(e => { setEditing(x => x && { ...x, error: (e as Error).message }); SFX.notAllowed(); });
  };
  const here = (x: ScheduledMessage) => !!conversation && x.target.type === 'conversation' && ((!!s && x.target.sessionId === s.id) || (!!conversation.claudeId && x.target.claudeId === conversation.claudeId));
  const target = (x: ScheduledMessage) => x.target.type === 'room' ? `→ ${x.target.room}${x.target.key ?? x.target.thread ? ' ' + (x.target.key ?? x.target.thread) : ''}`
    : here(x) ? t('windows.scheduledToThis')
    : t('windows.scheduledToConversation', { title: x.target.title || t('windows.conversation') });
  const pack = (x: ScheduledMessage) => x.pr ? t('windows.scheduledPack', { pr: x.pr.label, n: x.pr.parts.length })
    : x.messages && x.messages.parts.length > 1 ? t('windows.scheduledMessages', { n: x.messages.parts.length }) : undefined;
  const whenShort = (x: ScheduledMessage) => x.afterTurn ? pack(x) || t('windows.scheduledAfterTurn') : x.nextWindow ? t('windows.scheduledWindow') : describeWhenShort(x.when);
  return (
    <span className="pages-session scheduled-session">
      <button className="console-x" title={t(conversation ? 'windows.scheduledHint' : 'windows.scheduledHintPlace')} onClick={() => { setOpen(x => !x); setEditing(null); SFX.click(); }}>
        {t(mine.length > 1 ? 'windows.scheduledN' : 'windows.scheduled', { n: mine.length, when: whenShort(mine[0]) })}
      </button>
      {open && <ul ref={list} className="pages-list scheduled-list" onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') { setEditing(null); setOpen(false); } }}>{groups.map(g => <Fragment key={g.worktree ?? (g.task ? 'task:' + g.task : '')}>
        {headed && <li className="scheduled-group" title={g.task ? t('windows.scheduledNewHologramHint') : undefined}><span>{t('windows.scheduledGroup', { name: groupName(g), n: g.items.length })}</span></li>}
        {g.items.map(x => <Fragment key={x.id}>
        {editing?.id === x.id
        ? <li className="scheduled-editing">
            <input type="datetime-local" value={editing.when} onChange={e => setEditing({ ...editing, when: e.target.value, error: undefined })} />
            <textarea rows={4} value={editing.message} onChange={e => setEditing({ ...editing, message: e.target.value, error: undefined })} />
            {editing.error && <span className="pr-bad">{editing.error}</span>}
            <span><button className="console-x" onClick={save}>{t('windows.scheduledSave')}</button> <button className="console-x" onClick={() => setEditing(null)}>✕</button></span>
          </li>
        : <li title={x.message}>
            {(m => <span className={m.className} title={m.hint}>{m.text}</span>)(directionMark(scheduledDirection(x, conversation)))}
            {x.afterTurn ? <span className="dim" title={t(x.pr ? 'windows.scheduledPackHint' : pack(x) ? 'windows.scheduledMessagesHint' : 'windows.scheduleAfterTurnHint')}>{pack(x) || t('windows.scheduledAfterTurn')}</span>
              : x.nextWindow ? <span className="dim" title={t('windows.nextWindowHint') + '\n' + describeWhen(x.when)}>{t('windows.scheduledWindow')}</span>
              : <span className={x.when < Date.now() ? 'urgent' : ''} title={x.when < Date.now() ? t('windows.scheduledLate') : describeWhen(x.when)}>⏰ {describeWhenShort(x.when)}</span>}
            <span className="dim" title={!x.afterTurn && pack(x) ? t('windows.scheduledMessagesHint') : undefined}>{scheduledSender(x, id => rooms.find(r => r.id === id)?.name)} · {target(x)}{!x.afterTurn && pack(x) ? ` ${pack(x)}` : ''}</span>
            <span className="page-name">{x.message.replace(/\s+/g, ' ')}</span>
            <button className="console-x" title={t('windows.scheduledEdit')} onClick={() => setEditing({ id: x.id, when: x.nextWindow || x.afterTurn ? '' : localInput(x.when), message: x.message })}>✎</button>
            {(x.nextWindow || x.overLimit || x.afterTurn) && <button className="console-x" title={t('windows.scheduledSendNow')} onClick={() => sendNow(x)}>▶</button>}
            <button className="console-x" title={t('windows.scheduledCancel')} onClick={() => cancel(x)}>✕</button>
          </li>}</Fragment>)}</Fragment>)}</ul>}
    </span>
  );
}

// Una conversación por retomar (cerrada o perdida en un reinicio): sus páginas salen igual, leídas de su transcripción;
// abrirlas, validarlas o quitarlas no le escribe nada (al retomarla, lo hecho sigue contado)
export function ResumePages({ roomId, claudeId, task }: { roomId: string; claudeId: string; task?: string }) {
  const entries = useLinkEntries({ roomId, claudeId }, `${roomId}\n${claudeId}`);
  return <>
    <PagesList sessionId={claudeId} claudeId={claudeId} entries={entries} task={task} />
    <CompareList claudeIds={[claudeId]} />
  </>;
}
// a task's hologram with no conversation open: its folders' pages, with the answers its conversations share
const noEntries: LogInput[] = [];
export function TaskPages({ task }: { task: string }) {
  return <PagesList sessionId={taskAnswersKey(task)} entries={noEntries} task={task} />;
}

// The action lists (pages, scheduled, PRs) open at their own button: right below it whenever there's room for a few rows
// there (or all of them), otherwise to its right over the conversation, moved up just enough to end inside the intercom;
// never taller nor wider than what's left of it (or of the frame given with [data-intercom-frame]; rows shorten their
// texts, never their buttons), with scroll. Fitted again when the intercom resizes or the rows change
function useListAtButton(open: boolean) {
  const ref = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    const ul = ref.current, anchor = ul?.parentElement, zone = ul?.closest('.console-body, [data-intercom-frame]');
    if (!open || !ul || !anchor || !zone) return;
    const fit = () => {
      const z = zone.getBoundingClientRect(), b = anchor.getBoundingClientRect();
      const k = anchor.offsetWidth ? b.width / anchor.offsetWidth : 1;  // screen px per CSS px (a scaled intercom)
      const margin = 6, height = (z.height - 2 * margin) / k, few = 160;
      const width = (left: number) => ({ maxWidth: `${left}px`, minWidth: `min(26em, ${left}px)` });
      Object.assign(ul.style, { maxHeight: 'none', top: '', left: '' });
      const natural = ul.scrollHeight;
      const below = (z.bottom - b.bottom - margin) / k;
      if (natural <= below || below >= Math.min(few, height / 2)) {
        Object.assign(ul.style, { top: '100%', left: '0', maxHeight: `${Math.max(0, below - 3)}px`, ...width((z.right - b.left - margin) / k) });
        return;
      }
      const h = Math.min(natural, height);
      const top = Math.max((z.top + margin - b.top) / k, Math.min(0, (z.bottom - margin - b.top) / k - h));
      Object.assign(ul.style, { top: `${top}px`, left: `calc(100% + ${margin}px)`, maxHeight: `${height}px`, ...width((z.right - b.right) / k - 2 * margin) });
    };
    fit();
    const rows = new MutationObserver(fit);
    rows.observe(ul, { childList: true, subtree: true, characterData: true });
    addEventListener('resize', fit);
    return () => { rows.disconnect(); removeEventListener('resize', fit); };
  }, [open]);
  return ref;
}

// cuándo se cambió cada página (null: ya no está), compartido por todas las pestañas
const pageTimes = new Map<string, number | null>();
function PagesList({ sessionId, claudeId, entries, base, task, turns }: { sessionId: string; claudeId?: string; entries: LogInput[]; base?: string; task?: string; turns?: number }) {
  // (sin la conversación en marcha, las notas de la página se copian: no hay a quién mandarlas)
  const alive = live.use(e => !!e.sessions[sessionId]);
  const s = { id: sessionId };
  // the conversation's answers and, in a task, those its other conversations gave (the most recent per page)
  const bySession = pageAnswers.use(x => x[sessionId]), byClaude = pageAnswers.use(x => (claudeId ? x[claudeId] : undefined)), byTask = pageAnswers.use(x => (task ? x[taskAnswersKey(task)] : undefined));
  const answers = useMemo(() => carryAnswers(byTask, carryAnswers(byClaude, bySession)), [bySession, byClaude, byTask]);
  const drafts = pageNotes.use(x => x), views = pageViews.use(x => x);
  const [open, setOpen] = useState(false);
  // a task's pages on disk, linked or not: asked when the list appears, when it opens and after each turn
  const [found, setFound] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!task) return;
    let stillAlive = true;
    client.action<Record<string, number>>('pages.ofTask', { key: task }).then(m => { if (stillAlive && m && typeof m === 'object') setFound(m); }).catch(() => {});
    return () => { stillAlive = false; };
  }, [task, turns, open && 'open']);
  const all = useMemo(() => sessionPages(entries, answers, base, found), [entries, answers, base, found]);
  // solo las que siguen en el Mac (se pregunta al servidor cuando cambia la lista o se abre), y cuándo se cambió cada
  // una por última vez (un plan se reescribe sin que cambie el enlace). Lo ya sabido sale al momento, de `pageTimes`
  const paths = all.map(p => p.path).join('\n');
  const known = () => { const l = paths ? paths.split('\n') : []; return l.every(r => pageTimes.has(r)) ? l : null; };
  const [existing, setExist] = useState<Set<string> | null>(() => { const l = known(); return l && new Set(l.filter(r => pageTimes.get(r))); });
  const [updated, setUpdated] = useState<Record<string, number>>(() => Object.fromEntries((known() ?? []).flatMap(r => pageTimes.get(r) ? [[r, pageTimes.get(r)!]] : [])));
  const list = useListAtButton(open);
  useEffect(() => {
    if (!paths) return;
    let stillAlive = true;
    client.action('pages.updated', { paths: paths.split('\n') }).then((l: any) => {
      const m = l && typeof l === 'object' ? l as Record<string, number> : {};
      for (const r of paths.split('\n')) pageTimes.set(r, m[r] ?? null);
      if (stillAlive) { setExist(new Set(Object.keys(m))); setUpdated(m); }
    }).catch(() => {});
    return () => { stillAlive = false; };
  }, [paths, open && 'open']);
  // las más recientes arriba: enlazadas o reescritas (un plan rehecho sube aunque no se vuelva a enlazar)
  const latest = (p: { path: string; ts: number }) => Math.max(p.ts, updated[p.path] ?? 0);
  const pages = livePages(all, existing).sort((a, b) => latest(b) - latest(a) || a.path.localeCompare(b.path));
  if (!pages.length) return null;
  const pending = pendingPages(pages).length;
  // seen: opened since it last changed (lighter than validating; the pending count stays tied to the answers)
  const seen = (p: { path: string; ts: number }) => viewedAt(views, p.path) >= latest(p);
  const unseen = pendingPages(pages).filter(p => !seen(p)).length;
  if (task) for (const p of pages) pageTask.set(p.path, task);
  const openTarget = (path: string) => {
    client.action('link.local', { path }).then((r: any) => { if (r?.page) openPage(r.page.url, r.page.title, alive ? s.id : undefined, r.page.path, r.page.review); else SFX.click(); }).catch(() => SFX.notAllowed());
    setOpen(false);
  };
  const openFolder = (dir: string) => client.action('link.local', { path: dir, outside: true }).then(() => SFX.click()).catch(() => SFX.notAllowed());
  const inDraft = (path: string) => Object.entries(drafts).find(([k]) => samePage(k, path))?.[1].length ?? 0;
  // by folder, the one with the latest page first: one 📁 per folder, not per page
  const groups = new Map<string, typeof pages>();
  for (const p of pages) { const d = p.path.replace(/\/[^/]*$/, ''); groups.set(d, [...(groups.get(d) ?? []), p]); }
  const folderName = (d: string) => base && (d + '/').startsWith(base.replace(/\/?$/, '/')) ? d.slice(base.replace(/\/?$/, '/').length) || '.' : d.replace(/^\/Users\/[^/]+/, '~').split('/').slice(-2).join('/');
  return (
    <span className="pages-session pages-main">
      <button className={'console-x pages-button' + (unseen ? ' urgent' : '')} title={t('windows.pagesHint')} onClick={() => { setOpen(x => !x); SFX.click(); }}>
        📄 {unseen ? <span className="pages-unseen" title={t('windows.pagesUnseen', { n: unseen })}>●{unseen}</span> : null}{t('windows.pages')} · <span title={t('windows.pagesAnswered', { n: pages.length - pending, total: pages.length })}>{pages.length - pending}/{pages.length} ✓</span>
      </button>
      {open && <ul ref={list} className="pages-list">{[...groups].flatMap(([dir, l]) => [
        <li key={'d:' + dir} className="pages-group">
          <button className="page-folder" title={t('windows.openFolderHint', { path: dir })} onClick={() => openFolder(dir)}>📁 {folderName(dir)}</button>
        </li>,
        ...l.map(p => {
          const n = inDraft(p.path), state = p.answer ? 'answered' : seen(p) ? 'seen' : 'new';
          return <li key={p.path} className={'page-' + state}>
            <span className={'page-state' + (state === 'new' ? ' urgent' : '')} title={p.answer ? t(p.answer.state === 'notes' ? 'windows.pageNotesSent' : 'windows.pageValidatedState') : t(state === 'new' ? 'windows.pageNewHint' : 'windows.pageSeenHint')}>
              {state === 'answered' ? '✓' : state === 'new' ? '●' : '○'}
            </span>
            <button className="page-name" title={p.path} onClick={() => openTarget(p.path)}>{p.name}</button>
            {updated[p.path] && <span className="dim" title={new Date(updated[p.path]).toLocaleString()}>{ago(updated[p.path])}</span>}
            {n > 0 && <span className="dim">{t('windows.pageDraftNotes', { n })}</span>}
            {!p.answer && n === 0 && <button className="console-x" title={t('windows.validatePageHint')} onClick={() => { validatePage(s.id, p.path); setOpen(false); }}>✓ {t('windows.validate')}</button>}
            <button className="console-x" title={t('windows.removePageHint')} onClick={() => { answerPage(s.id, p.path, 'quitada'); SFX.click(); }}>✕</button>
          </li>;
        }),
      ])}</ul>}
    </span>
  );
}
