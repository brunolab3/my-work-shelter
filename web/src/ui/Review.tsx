// The Review room's board (shared/reviews.ts, server/reviewRoom.ts): others' PRs that ask for the Overseer's review in
// three columns, one card per review (one PR, in its task's colour). Enter opens the review: its copy and its
// conversation, where its hologram stands in the room; C opens the PR's compare page; X retires it (the PR stays on the board).
// Each PR row has a «Review» button: it starts the PR's AI review, or opens the review's conversation once under way;
// once that review drafted its GitHub review, «📝 review page» opens it (server/reviewPage.ts); «💬 open conversation»
// opens its conversation in the intercom (reviewConversation.ts).
import React, { useState } from 'react';
import { live, client } from '../net/client';
import { juego } from './gameState';
import { SFX } from '../ui-core/audio';
import { t } from '@shared/language';
import { Device, Keys, closePanel, useKeys } from './device';
import { REVIEW_COLUMNS, type Review, type ReviewPRCard } from '@shared/reviews';
import type { PRAiReview } from '@shared/compareReview';
import { taskColor } from '@shared/tasks';
import { openLink, openPage } from './Browsers';
import { goA } from './Panels';
import { worktreePlace } from './copies';
import { useColorsTasks } from './tasks';
import { cardReview, aiReviewAction } from './reviewCard';
import { linkMenu } from './linkOptions';
import { openRoom } from './openRoom';
import { openReviewConversation } from './reviewConversation';

export const REVIEW_ROOM = 'review';
const CARD_REVIEW = { conversation: 'reviews.cardConversation', start: 'reviews.cardReview', open: 'reviews.open' } as const;

/** Opens a review (its copy and conversation) and goes to talk to its hologram once it stands in the room */
export async function openReview(key: string): Promise<void> {
  await client.action('review.open', { key });
  closePanel();
  for (let k = 0; k < 60; k++) {
    const folder = live.get().reviews.reviews.find(r => r.key === key)?.folder;
    const copy = folder ? juego.get().copies.find(c => c.id === worktreePlace(folder)) : undefined;   // in its PR's repo room, or here
    if (copy) { goA(copy.room, copy.place, true); return; }
    await new Promise(r => setTimeout(r, 150));
  }
  goA(REVIEW_ROOM);
}

/** A PR's AI review on its card: where it stands; its page opens with a click */
function aiText(a: PRAiReview) {
  if (a.state === 'reviewing' || a.state === 'queued') return t('reviewer.reviewing');
  if (a.state === 'waiting') return t('reviewer.waiting', { n: a.findings });
  if (a.state === 'drafting') return t('reviewer.drafting');
  if (a.state === 'sent') return t('reviewer.sent');
  return t('reviewer.failed', { error: '' });
}
/** A local page of a review (its compare page, its review page), over the shelter: also from ⌘K (Search.tsx) */
export function openReviewPage(path: string) {
  client.action<any>('link.local', { path }).then(r => { if (r?.page) { closePanel(); openPage(r.page.url, r.page.title, undefined, r.page.path, r.page.review); } else SFX.notAllowed(); }).catch(() => SFX.notAllowed());
}

/** `keys` false leaves the keys to what is beside it (the plain client's docked conversation, plain/ReviewPage.tsx) */
export function PanelReview({ keys = true }: { keys?: boolean }) {
  const board = live.use(e => e.reviews);
  useColorsTasks();
  const columns = REVIEW_COLUMNS.map(id => ({ id, list: board.reviews.filter(r => r.column === id) }));
  const [col, setCol] = useState(0); const [i, setI] = useState(0);
  const [notice, setNotice] = useState('');
  const sel: Review | undefined = columns[col]?.list[Math.min(i, (columns[col]?.list.length ?? 1) - 1)];
  const open = (r?: Review) => { if (!r) return; SFX.click(); setNotice(t('reviews.reading')); openReview(r.key).catch(e => { setNotice(e.message); SFX.notAllowed(); }); };
  // «🔍 AI review» of a PR (server/prAiReview.ts); one already waiting or done opens its page instead
  const aiReviewable = (r: Review, p: ReviewPRCard) => !r.missing?.includes(p.repo);
  const aiReview = (p?: ReviewPRCard) => {
    if (!p) return;
    if (aiReviewAction(p.ai) === 'open') { SFX.click(); openReviewPage(p.ai!.page); return; }
    SFX.click(); setNotice(t('reviewer.reviewing'));
    client.action('review.aiReview', { url: p.url }).then(() => setNotice('')).catch(e => { setNotice(e.message); SFX.notAllowed(); });
  };
  // «Compare»: the PR's compare page from its review's copy (server/prAiReview.ts), the AI review's page if it has one
  const compare = (p?: ReviewPRCard) => {
    if (!p) return;
    SFX.click(); setNotice(t('reviews.reading'));
    client.action<{ path: string }>('review.compare', { url: p.url }).then(r => { setNotice(''); openReviewPage(r.path); }).catch(e => { setNotice(e.message); SFX.notAllowed(); });
  };
  // «Review» on a PR row (reviewCard.ts): the review's conversation once under way, else it starts its AI review
  const review = (r: Review, p: ReviewPRCard) => { const a = cardReview(r, p); if (a === 'start') aiReview(p); else open(r); };
  // «Open room» for a PR whose repo has no room (openRoom.ts): cloned and made a room, then its AI review starts
  const roomFor = (p?: ReviewPRCard) => { if (p) openRoom(p.repo, { type: 'aiReview', url: p.url }); };
  const done = (r?: Review) => { if (!r?.started) return; SFX.click(); client.action('review.finish', { key: r.key }).then(() => setNotice('')).catch(e => { setNotice(e.message); SFX.notAllowed(); }); };
  useKeys(e => {
    if (!keys) return false;
    if (e.code === 'Escape') closePanel();
    else if (e.code === 'ArrowRight' || e.code === 'KeyD') { setCol(c => Math.min(columns.length - 1, c + 1)); setI(0); SFX.tick(); }
    else if (e.code === 'ArrowLeft' || e.code === 'KeyA') { setCol(c => Math.max(0, c - 1)); setI(0); SFX.tick(); }
    else if (e.code === 'ArrowDown' || e.code === 'KeyS') { setI(x => Math.min(x + 1, Math.max(0, (columns[col]?.list.length ?? 1) - 1))); SFX.tick(); }
    else if (e.code === 'ArrowUp' || e.code === 'KeyW') { setI(x => Math.max(0, x - 1)); SFX.tick(); }
    else if (e.code === 'Enter' || e.code === 'KeyE') open(sel);
    else if (e.code === 'KeyX') done(sel);
    else if (e.code === 'KeyC' && sel) compare(sel.prs.find(p => aiReviewable(sel, p)));
    else if (e.code === 'KeyI' && sel) aiReview(sel.prs.find(p => aiReviewable(sel, p)));
    else if (e.code === 'KeyO' && sel) roomFor(sel.prs.find(p => !aiReviewable(sel, p)));
    else if (/^Digit[1-9]$/.test(e.code) && sel?.prs[+e.code.slice(5) - 1]) openLink(sel.prs[+e.code.slice(5) - 1].url);
  }, [columns, col, i, sel]);
  return (
    <Device label={t('reviews.title').toUpperCase()} width={96} height onClose={closePanel}>
      {notice && <p className="notice-console">{notice}</p>}
      {board.state === 'off' && <p className="voice">{t('reviews.noGithub')}</p>}
      {board.state === 'reading' && <p className="dim">{t('reviews.reading')}</p>}
      {board.error && <p className="dim">{board.error}</p>}
      <div className="kanban kanban-jira" style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}>
        {columns.map((c, ci) => (
          <div key={c.id} className={'kanban-col' + (ci === col ? ' active' : '')}>
            <h3>{t(`reviews.column.${c.id}`)} <span className="dim">{c.list.length}</span></h3>
            {c.list.map((r, k) => (
              <div key={r.key} className={'card-issue with-task' + (ci === col && k === Math.min(i, c.list.length - 1) ? ' sel' : '')} style={{ '--task': taskColor(r.task) } as React.CSSProperties}
                onMouseEnter={() => { setCol(ci); setI(k); }} onDoubleClick={() => open(r)}>
                <span className="mark-task" />{r.started && <span title={t('reviews.hologram')}>◉ </span>}<span className="ident">{r.task ?? ''}</span> {r.title}
                {r.prs.map(p => (
                  <small key={p.url} className="dim row-pr-review">
                    <a href={p.url} onClick={e => { e.preventDefault(); openLink(p.url); }} onContextMenu={linkMenu(p.url)}>{p.repo}#{p.number}</a> · {t('reviews.byAuthor', { author: p.author })}{p.draft ? ` · ${t('reviews.draft')}` : ''}{p.column !== r.column ? ` · ${t(`reviews.column.${p.column}`)}` : ''}
                    {p.ai && <> · <a href="#" className={p.ai.state === 'waiting' ? 'urgent' : ''} onClick={e => { e.preventDefault(); if (p.ai?.page) openReviewPage(p.ai.page); }}>🔍 {aiText(p.ai)}</a></>}
                    {p.page && <> · <a href="#" title={t('reviews.page.openHint')} onClick={e => { e.preventDefault(); if (p.page) openReviewPage(p.page); }}>{t('reviews.page.open')}</a></>}
                    {(r.started || p.ai?.conversation) && <> · <a href="#" className="review-conversation" title={t('reviews.conversationHint')} onClick={e => { e.preventDefault(); e.stopPropagation(); openReviewConversation(client.action('review.conversation', { url: p.url })); }}>{t('reviews.conversation')}</a></>}
                    <button className="button-workshop" onClick={e => { e.stopPropagation(); review(r, p); }} onDoubleClick={e => e.stopPropagation()}
                      title={t(CARD_REVIEW[cardReview(r, p)] + 'Hint')}>{t(CARD_REVIEW[cardReview(r, p)])}</button>
                    {!aiReviewable(r, p) && <button className="button-workshop" onClick={e => { e.stopPropagation(); roomFor(p); }} onDoubleClick={e => e.stopPropagation()} title={t('reviews.openRoomHint')}>{t('panels.openRoom')}</button>}
                  </small>))}
                {r.missing && <small className="dim">{t('reviews.noRoom')}: {r.missing.join(', ')}</small>}
              </div>))}
            {!c.list.length && <p className="dim">{t('reviews.empty')}</p>}
          </div>
        ))}
      </div>
      {sel && <div className="button-bar">
        <button className="button-workshop" onClick={() => open(sel)} title={t('reviews.openHint')}>{sel.started ? t('reviews.continue') : t('reviews.open')}</button>
        {sel.started && <button className="button-workshop" onClick={() => done(sel)} title={t('reviews.doneHint')}>X · {t('reviews.done')}</button>}
        {sel.prs.slice(0, 9).map((p, k) => <button key={p.url} className="button-workshop" onClick={() => openLink(p.url)} onContextMenu={linkMenu(p.url)} title={p.title}>{k + 1} · {p.repo}#{p.number}</button>)}
        {sel.prs.filter(p => aiReviewable(sel, p)).map(p => <button key={'cmp' + p.url} className="button-workshop" onClick={() => compare(p)} title={t('reviews.compareHint')}>C · {t('reviews.compare')} · {p.repo.split('/').pop()}#{p.number}</button>)}
        {sel.prs.filter(p => !aiReviewable(sel, p)).map(p => <button key={'room' + p.url} className="button-workshop" onClick={() => roomFor(p)} title={t('reviews.openRoomHint')}>O · {t('panels.openRoom')} · {p.repo}</button>)}
        {sel.prs.filter(p => aiReviewable(sel, p)).map(p => <button key={'ai' + p.url} className="button-workshop" onClick={() => aiReview(p)} title={t('reviewer.aiReviewHint')}>🔍 {p.ai ? aiText(p.ai) : t('reviewer.aiReview')} · {p.repo.split('/').pop()}#{p.number}</button>)}
      </div>}
      <Keys><kbd>←→</kbd>{t('panels.column')} <kbd>↑↓</kbd>{t('panels.task')} <kbd>Enter</kbd>{t('reviews.open')} {sel?.started && <><kbd>X</kbd>{t('reviews.done')} </>}{sel && <><kbd>1–{Math.min(9, sel.prs.length)}</kbd>{t('reviews.openPR')} </>}{sel?.prs.some(p => aiReviewable(sel, p)) && <><kbd>C</kbd>{t('reviews.compare')} <kbd>I</kbd>{t('reviewer.aiReview')} </>}{sel?.prs.some(p => !aiReviewable(sel, p)) && <><kbd>O</kbd>{t('panels.openRoom')} </>}<kbd>Esc</kbd>{t('menu.close')}</Keys>
    </Device>
  );
}
