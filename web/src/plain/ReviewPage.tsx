// The plain client's Review page (its Review tab): the Review room's board (the game's PanelReview, its columns) and, on
// the left, the open reviews (model.ts: reviewRows; the Review room's main copy and each PR's copy, compare reviewers
// left out). A click or Enter on one docks its conversation beside the board (view.review; Conversation.tsx with
// `docked`), as do the board's own ways into a review (Enter, «Review», «💬 open conversation»: `shelter:go`, world.ts);
// Esc at its top, or its ×, leaves the board alone. While one is docked the keys are the conversation's and the board
// takes the mouse. Git (the Review room's tab before) is the list's «Git»: the git window, in Version Control's tab
// (panels.tsx), as G.
import { useEffect, useMemo, useRef, type KeyboardEvent as ReactKey } from 'react';
import { t } from '@shared/language';
import { live } from '../net/client';
import { juego } from '../ui/gameState';
import { interlocutor } from '../ui/copies';
import { PanelReview, REVIEW_ROOM } from '../ui/Review';
import { openGit } from '../ui/git/window';
import { keyboard } from '../ui-core/keyboard';
import { reviewRows, type ReviewRow } from './model';
import { view, dockReview } from './view';
import { Light } from './rows';
import { Stage } from './panels';
import { Conversation } from './Conversation';

export function ReviewPage() {
  const reviews = live.use(e => e.reviews.reviews), sessions = live.use(e => e.sessions);
  const name: string = live.use(e => e.state?.rooms?.find((r: any) => r.id === REVIEW_ROOM)?.name ?? REVIEW_ROOM);
  const docked = view.use(v => v.review);
  const copies = juego.use(e => e.copies);
  const rows = useMemo(() => reviewRows(reviews, sessions, name, copies.filter(c => c.room === REVIEW_ROOM && c.copy).map(c => c.copy!.path)), [reviews, sessions, name, copies]);
  return (
    <div className="plain-review" data-testid="plain-review">
      <ReviewList rows={rows} docked={docked} />
      <div className="plain-panel plain-review-board" data-testid="plain-review-board"><Stage><PanelReview keys={!docked} /></Stage></div>
      {docked && <Dock key={docked} place={docked} rows={rows} />}
    </div>
  );
}

// ↑↓ between the rows, Enter (or a click) docks one; the board's keys don't see them (stopPropagation: keyboard.ts
// listens on the window)
function ReviewList({ rows, docked }: { rows: ReviewRow[]; docked?: string }) {
  const list = useRef<HTMLElement>(null);
  const onKey = (e: ReactKey, place: string) => {
    const buttons = [...list.current?.querySelectorAll<HTMLButtonElement>('[data-testid="plain-review-row"]') ?? []], i = buttons.indexOf(e.currentTarget as HTMLButtonElement);
    if (e.key === 'Enter' || e.key === ' ') dockReview(place);
    else if (e.key === 'ArrowDown') buttons[Math.min(buttons.length - 1, i + 1)]?.focus();
    else if (e.key === 'ArrowUp') buttons[Math.max(0, i - 1)]?.focus();
    else return;
    e.preventDefault(); e.stopPropagation();
  };
  return (
    <nav ref={list} className="plain-sidebar plain-review-list" data-testid="plain-review-list" title={t('plain.review.listHint')}>
      <h3 className="plain-review-head">{t('plain.review.list')}</h3>
      {rows.map((r, i) => (
        <button key={r.place} data-testid="plain-review-row" data-place={r.place} className={(i ? 'plain-task' : 'plain-room') + (docked === r.place ? ' selected' : '')}
          onClick={() => dockReview(r.place)} onKeyDown={e => onKey(e, r.place)} title={[r.key, r.title].filter(Boolean).join(' · ')}>
          <Light urgency={r.urgency} />
          <span className={i ? 'plain-key' : 'plain-name'}>{r.label}</span>
          {r.title && <span className="plain-dim plain-title">{r.title}</span>}
          {r.conversations > 0 && <span className="plain-dim plain-count" title={t('plain.conversations', { n: r.conversations })}>{r.conversations}</span>}
        </button>
      ))}
      {rows.length < 2 && <p className="plain-dim plain-pad">{t('plain.review.none')}</p>}
      <div className="plain-pad"><button className="plain-chip" data-testid="plain-review-git" title={t('plain.review.gitHint')} onClick={() => openGit({})}>{t('plain.review.git')}</button></div>
    </nav>
  );
}

// Esc with nothing above it taking it (the conversation's start, a finished tab) leaves the board alone; mounted before the
// conversation, so its own Esc (the composer's, a pending question's) goes first
function EscBack() {
  useEffect(() => keyboard.listen(e => { if (e.code !== 'Escape') return false; dockReview(undefined); return true; }), []);
  return null;
}

// a review's conversation beside the board: the Review room's main copy, or its copy's worktree (in the Review room or
// in its PR's repo room) once its hologram stands
function Dock({ place, rows }: { place: string; rows: ReviewRow[] }) {
  const h = juego.use(e => interlocutor(place, e));
  const row = rows.find(r => r.place === place), close = () => dockReview(undefined);
  const task = h?.copy && { key: row?.label ?? h.copy.branch, branch: h.copy.branch, path: h.copy.path };
  return (
    <section className="plain-review-dock" data-testid="plain-review-dock">
      <header className="plain-header">
        <b>{row?.label ?? h?.nameRoom ?? ''}</b>
        <span className="plain-dim plain-title">{row?.title ?? ''}</span>
        <button className="plain-chip" data-testid="plain-review-close" title={t('plain.review.close')} aria-label={t('plain.review.close')} onClick={close}>×</button>
      </header>
      <EscBack />
      {h ? <Conversation roomId={h.room} task={task || undefined} docked={close} /> : <div className="plain-convo-none plain-dim">{t('plain.convo.noCopy')}</div>}
    </section>
  );
}
