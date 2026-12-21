// Whom to talk to in a room: its talkers (dwellers and holograms) with their busts, rows and the selector by the tabs.
import { useEffect, useRef, useState } from 'react';
import type { SessionSummary } from '@shared/protocol';
import { flaggedInIntercom } from '@shared/flagged';
import { t } from '@shared/language';
import { juego, type DwellerSummary } from '../gameState';
import { live } from '../../net/client';
import { DraftMark, FlagMark, PILOT, stateLabel, type TabState } from '../windows';
import { branchCaption, copyCaption, copyTask, interlocutor, roomPlace } from '../copies';
import { taskColor } from '@shared/tasks';
import { lookOf, lookSignature } from '@shared/appearance';
import { thumbnail } from '../../ui-core/portraits';
import { talkerFirst, talksIn } from '../tabOrder';
import { REVIEW_ROOM } from '../Review';
import { knowTasks, useColorsTasks } from '../tasks';
import { withText, lastUsed, type WindowCom } from '../intercomSync';
import { intercoms, urgency, tabState, restoreIntercom, useFlags, goTab, ago } from './state';

/** A talker's place among those with something for you: waiting first, then marked as pending, then by urgency */
const reviewRank = (q: Talker) => q.state === 'waiting' ? 0 : q.flagged ? 1 : 2 + (q.first ? urgency(q.first) : 5);
// A small bust of a talker for the who selector: dwellers in their own colors, holograms in their author's tinted with
// their task's color (cyan without one), as their projector shows them. Photos are kept by look, so reopening is instant
const busts = new Map<string, string>();
export function TalkerBust({ x }: { x: DwellerSummary }) {
  useColorsTasks();
  const card = (live.use(e => e.state?.dwellers) as any[] | undefined)?.find(f => f.id === (x.copy?.authorId ?? x.id));
  const look = card && card.type !== 'Octocat' ? lookOf(card) : null;
  const key = look ? lookSignature(look) : '';
  const [url, setUrl] = useState(() => busts.get(key));
  useEffect(() => {
    if (!look) return;
    const already = busts.get(key); setUrl(already); if (already) return;
    let valid = true;
    thumbnail(look, 'torso').then(u => { if (u) busts.set(key, u); if (valid && u) setUrl(u); });
    return () => { valid = false; };
  }, [key]);
  const task = x.copy ? copyTask(x.copy) : undefined;
  useEffect(() => { if (task) knowTasks([task]); }, [task]);
  const tone = x.copy ? taskColor(task) : undefined;
  return <span className={'console-who-photo' + (x.copy ? ' holo' : '')} style={tone ? { '--tone': tone } as React.CSSProperties : undefined} aria-hidden>{url && <img src={url} alt="" draggable={false} />}</span>;
}

// The room's talkers (its main copy, drawn as its dweller, robot-looking ones too, or nameless without one, and its
// worktrees' holographic copies; by state, then last seen first (talkerFirst), those never seen last, the main copy
// before holograms), one per place, each with its intercom panel's open
// conversations and the most urgent one: the selector above the portrait and the bar's hover lists (Bar.tsx) show one row
// each, with its most urgent conversation's state and when it was last seen, and how many of them are marked as pending
// (⚑, flags: shared/flagged.ts); the conversations themselves are the tabs
/** A talker as the lists name them: a dweller by name, a hologram by its task (or branch) and its author */
export const talkerName = (x: DwellerSummary) => x.copy ? `◇ ${copyCaption(x.copy, copyTask(x.copy) ?? branchCaption(x.copy.branch))} · ${x.copy.nameAuthor}` : x.name;
/** `last`: when the talker was last seen: its latest conversation used, open or closed (a closed tab keeps it as its
 *  resume's `modified`), or, a hologram without any, when its worktree's HEAD last moved */
export type Talker = { x: DwellerSummary; sess: SessionSummary[]; first?: SessionSummary; state?: TabState; name: string; draft: boolean; flagged: number; last?: number };
export function roomTalkers(room: string, dwellers: DwellerSummary[], copies: DwellerSummary[], list: WindowCom[], sessions: Record<string, SessionSummary>, flags: Set<string>): Talker[] {
  const main = interlocutor(roomPlace(room), { dwellers, copies });
  return [...main ? [main] : [], ...copies.filter(c => talksIn(c, room, REVIEW_ROOM))].map(x => {
    const tabs = list.find(w => w.place === x.place)?.tabs ?? [];
    const sess = tabs.map(p => p.view.type === 'session' ? sessions[p.view.sessionId] : undefined).filter(Boolean) as SessionSummary[];
    const first = [...sess].sort((a, b) => urgency(a) - urgency(b) || b.updated - a.updated)[0];
    const name = talkerName(x);
    const last = lastUsed(sess, tabs) || x.copy?.moved;
    return { x, sess, first, state: tabState(first), name, draft: tabs.some(withText), flagged: flaggedInIntercom(tabs, sessions, flags), last: last || undefined };
  }).map(q => ({ q, r: { state: q.state, when: q.last ?? 0, name: q.name, id: q.x.place } }))
    .sort((a, b) => talkerFirst(a.r, b.r))
    .map(y => y.q);
}
export function TalkerRow({ q, current, sel, option, onClick, onMouseEnter }: { q: Talker; current: boolean; sel?: boolean; option?: boolean; onClick: () => void; onMouseEnter?: () => void }) {
  // under the name: the most urgent conversation's title, how many more are open and a hologram's uncommitted changes
  // (the title is the one cut short)
  const parts = [q.first && (q.first.title || t('windows.conversation')), q.sess.length > 1 && t('windows.plusNConversations', { n: q.sess.length - 1 }),
    q.x.copy?.changes && t('windows.nChanges', { n: q.x.copy.changes })].filter(Boolean) as string[];
  const detail = parts.join(' · ');
  return (
    <button role={option ? 'option' : undefined} aria-selected={option ? current : undefined} onClick={onClick} onMouseEnter={onMouseEnter} title={detail ? `${q.name}\n${detail}` : q.name}
      className={'bar-peek-row' + (q.x.copy ? ' of-copy' : '') + (current ? ' current' : '') + (sel ? ' sel' : '') + (q.state === 'waiting' ? ' urgent' : q.flagged ? ' pending' : '') + (q.state === 'unread' ? ' unread' : '') + (q.state ? ' e-' + q.state : '')}>
      <span className={'pilot ' + (q.state ? PILOT[q.state] : 'off')} />
      <TalkerBust x={q.x} />
      <span className="peek-bar-body">
        <span className="peek-bar-title">{q.draft && <DraftMark />}<b>{q.name}</b>{q.flagged ? <> <FlagMark on n={q.flagged > 1 ? q.flagged : undefined} /></> : null}</span>
        {detail && <small className="peek-bar-detail">{parts.map((x, i) => <span key={i}>{x}</span>)}</small>}
      </span>
      <span className="peek-bar-state">{q.state ? stateLabel(q.state) : t('windows.noSession')}</span>
      <small className="peek-bar-when">{q.last ? ago(q.last) : ''}</small>
    </button>
  );
}

// Above the portrait, by the tabs: whom else to talk to in the room (its main copy and its worktrees' holographic copies),
// shown even when the room's own dweller is its only talker (Planning, with no holograms), so it always opens on a row.
// Closed, a chip like the bar's, lit by the most urgent conversation of who you talk to; open, one row per talker as the
// bar's hover list (TalkerRow). Picking one brings their intercom to the front on their most urgent conversation; their
// tabs stay in their own strip and in the bar's ⋯ N list (ComTabs)
/** The width the list has from the chip to the intercom's right edge (the intercom, or the frame a plain view gives it with
 *  [data-intercom-frame], clips what goes past it) */
export const room = (el: HTMLElement | null) => el ? (el.closest('.console, [data-intercom-frame]') ?? document.body).getBoundingClientRect().right - el.getBoundingClientRect().left - 12 : 400;
/** And the height from under the chip to the intercom's (or the window's) bottom edge: the rows past it scroll */
export const below = (el: HTMLElement | null) => el ? Math.min(el.closest('.console, [data-intercom-frame]')?.getBoundingClientRect().bottom ?? innerHeight, innerHeight) - el.getBoundingClientRect().bottom - 12 : 300;
export function WhoSelector({ h }: { h: DwellerSummary }) {
  const dwellers = juego.use(e => e.dwellers), copies = juego.use(e => e.copies);
  const list = intercoms.use(e => e.list);
  const sessions = live.use(e => e.sessions);
  const flags = useFlags();
  const [open, setOpen] = useState(false);
  // the row the keyboard or the pointer is on, by talker (the list re-sorts as states change); none: the open one
  const [selId, setSelId] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null), byKey = useRef(false);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    addEventListener('pointerdown', outside, true); return () => removeEventListener('pointerdown', outside, true);
  }, [open]);
  // the row the keyboard moves to stays in view when the list scrolls (not the pointer's: it is already under it)
  useEffect(() => {
    if (open && byKey.current) listRef.current?.querySelector('.bar-peek-row.sel')?.scrollIntoView({ block: 'nearest' });
    byKey.current = false;
  }, [open, selId]);
  const talkers = roomTalkers(h.room, dwellers, copies, list, sessions, flags);
  if (!talkers.length) return null;
  const me = talkers.find(q => q.x.place === h.place) ?? talkers[0];
  const sel = Math.max(0, talkers.findIndex(q => q.x.place === (selId ?? me.x.place)));
  // the others with something for you (waiting, unread, failed or marked as pending), most urgent first, pending after
  // waiting: the chip says so while closed, in the colour of the first
  const toReview = talkers.filter(q => q !== me && (q.state === 'waiting' || q.state === 'unread' || q.state === 'error' || q.flagged))
    .sort((a, b) => reviewRank(a) - reviewRank(b));
  const tone = (q: Talker | undefined) => q?.state === 'waiting' ? ' urgent' : q?.flagged ? ' pending' : '';
  // and, quieter, the others with something typed and not sent
  const drafts = talkers.filter(q => q !== me && q.draft);
  const pick = (q: Talker) => {
    setOpen(false);
    if (q === me) return;
    const pid = q.first && list.find(w => w.place === q.x.place)?.tabs.find(p => p.view.type === 'session' && p.view.sessionId === q.first!.id)?.id;
    if (pid) goTab(pid); else restoreIntercom(q.x.place);
  };
  const openTarget = () => { setSelId(null); setOpen(x => !x); };
  const key = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (!open) return;
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); byKey.current = true; setSelId(talkers[(sel + (e.key === 'ArrowDown' ? 1 : -1) + talkers.length) % talkers.length].x.place); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(talkers[sel]); }
  };
  return (
    <div className="console-who" ref={box} onKeyDown={key}>
      <button className={'chip-terminal front' + (h.copy ? ' of-copy' : '') + (tone(me) === ' urgent' ? tone(me) : tone(toReview[0]) || tone(me))} aria-haspopup="listbox" aria-expanded={open}
        title={[t('windows.talkToSomeoneElse'), toReview.length ? t('windows.othersToReview', { n: toReview.length }) + ': ' + toReview.map(q => q.name).join(', ') : '', drafts.length ? t('windows.othersWithDraft', { n: drafts.length }) + ': ' + drafts.map(q => q.name).join(', ') : ''].filter(Boolean).join('\n')} onClick={openTarget}>
        <span className={'pilot ' + (me.state ? PILOT[me.state] : 'off')} aria-hidden />
        <TalkerBust x={me.x} />
        <span className="console-who-name">{me.name}</span>
        {toReview.length > 0 && <span className={'console-who-notice ' + (toReview[0].state === 'waiting' || !toReview[0].flagged ? 'e-' + toReview[0].state : 'pending')} aria-label={t('windows.othersToReview', { n: toReview.length })}>+{toReview.length}</span>}
        {drafts.length > 0 && <span className="mark-draft" aria-label={t('windows.othersWithDraft', { n: drafts.length })}>✎</span>}
        <span className="type">▾</span>
      </button>
      {/* the list steps aside while a close is being confirmed */}
      {open && !list.some(w => w.confirm) && (
        <div className="peek-bar console-who-list" ref={listRef} role="listbox" aria-label={t('windows.talkToSomeoneElse')}
          style={{ '--gap': `${room(box.current)}px`, maxHeight: below(box.current) } as React.CSSProperties}>
          {talkers.map(q => <TalkerRow key={q.x.place} q={q} current={q === me} sel={talkers[sel] === q} option onClick={() => pick(q)} onMouseEnter={() => setSelId(q.x.place)} />)}
        </div>
      )}
    </div>
  );
}
