// A PR's review page (server/prAiReview.ts writes it each time its draft changes; the «Página» window reloads it): the
// GitHub review its AI review drafted, as it would be posted. The summary and verdict, the reviewer's questions for the
// Overseer (answered here, sent to the reviewer with one button) and its notes for them (never posted), each inline comment with the code it points at and
// whether it «will post» or is «kept here» (switched here), the exact list that gets posted, and the PR's series when
// it is stacked («💬 open conversation» is the page window's, Browsers.tsx). Its buttons talk to the game by postMessage
// (`shelter: 'reviewPage'`, web/src/ui/Browsers.tsx, action `reviews.page.act`); everything the reviewer wrote is escaped text, so nothing in it can script the page.
import { t } from '../shared/language.ts';
import { commentPlace, postingLines, cannotPost, toPost, type ReviewDraft, type ReviewPR } from '../shared/reviews.ts';
import type { CompareReview, PRRef } from '../shared/compareReview.ts';

export interface ReviewPageInput {
  pr: PRRef; branch: string; base: string; state: CompareReview['state']; draft: ReviewDraft;
  series: { waitsFor: ReviewPR[]; blocks: ReviewPR[] };
}

const EVENT_KEYS = { COMMENT: 'reviews.page.eventComment', APPROVE: 'reviews.page.eventApprove', REQUEST_CHANGES: 'reviews.page.eventRequestChanges' } as const;
/** A verdict as the Overseer reads it */
export const eventText = (e: ReviewDraft['event']) => t(EVENT_KEYS[e]);
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const STYLE = `body{background:#0d1117;color:#e6edf3;font:14px/1.5 -apple-system,sans-serif;margin:0 auto;max-width:1000px;padding:20px 32px 60px}
a{color:#58a6ff}h1{font-size:20px;margin:0 0 4px}h2{font-size:16px;border-bottom:1px solid #30363d;padding-bottom:4px;margin-top:28px}
.dim{color:#8b949e}.text{white-space:pre-wrap;word-wrap:break-word}.box{background:#161b22;border:1px solid #30363d;border-radius:6px;padding:10px 14px;margin:10px 0}
.badge{display:inline-block;border-radius:10px;padding:0 8px;font-size:12px;font-weight:600;margin-left:6px}
.out{background:#9e6a0333;color:#d29922;border:1px solid #9e6a03}.post{background:#1f6feb33;color:#58a6ff;border:1px solid #1f6feb}.kept{background:#30363d;color:#8b949e;border:1px solid #484f58}
.APPROVE{background:#23863633;color:#3fb950;border:1px solid #238636}.REQUEST_CHANGES{background:#da363333;color:#f85149;border:1px solid #da3633}.COMMENT{background:#30363d;color:#e6edf3;border:1px solid #484f58}
.card{border:1px solid #30363d;border-radius:6px;margin:14px 0;overflow:hidden}.card.is-kept{opacity:.6}
.card-head{display:flex;gap:8px;align-items:center;background:#161b22;padding:6px 12px;border-bottom:1px solid #30363d;font:12.5px ui-monospace,Menlo,monospace}
.card-head .grow{flex:1}.card-body{padding:10px 12px}
pre.code{margin:0;background:#0d1117;font:12.5px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;overflow:auto;border-bottom:1px solid #30363d}
pre.code span{display:block;padding:0 12px}pre.code span.hit{background:#bb800926}pre.code i{display:inline-block;width:3.5em;color:#6e7681;font-style:normal;user-select:none}
.warn{color:#d29922}button{background:#21262d;color:#e6edf3;border:1px solid #484f58;border-radius:6px;padding:3px 10px;cursor:pointer;font:inherit;font-size:13px}
button:hover{border-color:#8b949e}button:disabled{opacity:.45;cursor:default}button.primary{background:#238636;border-color:#2ea043}textarea{width:100%;min-height:54px;box-sizing:border-box;background:#0d1117;color:#e6edf3;border:1px solid #30363d;border-radius:6px;padding:6px;font:inherit}
ol.list{margin:6px 0;padding-left:22px;font:12.5px/1.6 ui-monospace,Menlo,monospace}.q{margin:12px 0}.row{display:flex;gap:8px;align-items:center;margin-top:6px}`;

// the page's buttons: each says what it wants by postMessage; the game answers by rewriting the page
const SCRIPT = `(() => {
  const post = m => parent.postMessage(Object.assign({ shelter: 'reviewPage' }, m), '*');
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('button[data-act]'); if (!b) return;
    const act = b.dataset.act, id = b.dataset.id;
    if (act === 'answer') { const a = document.querySelector('textarea[data-q="' + id + '"]'); post({ type: 'answer', id, value: a ? a.value : '' }); }
    else post({ type: act, id, value: b.dataset.value === 'true' });
    b.disabled = true;   // they rewrite the page
  });
})();`;

function excerpt(c: ReviewDraft['comments'][number]) {
  if (!c.excerpt) return '';
  const first = c.start ?? c.line;
  const rows = c.excerpt.lines.map((l, i) => { const n = c.excerpt!.from + i; return `<span${n >= first && n <= c.line ? ' class="hit"' : ''}><i>${n}</i>${esc(l)}</span>`; });
  return `<pre class="code">${rows.join('')}</pre>`;
}
const outsideBadge = (c: ReviewDraft['comments'][number]) => c.outside ? `<span class="badge out">⚠ ${esc(t('reviews.page.outsideShort'))}</span>` : '';
const prLink = (p: Pick<ReviewPR, 'repo' | 'number' | 'url' | 'title'>) => `<a href="${esc(p.url)}">${esc(p.repo)}#${p.number}</a> ${esc(p.title)}`;

/** The page's HTML (the notes layer is added when it is served, server/localPages.ts) */
export function reviewPageHtml(o: ReviewPageInput): string {
  const { pr, draft: d } = o;
  const posting = toPost(d), why = cannotPost(d);
  const title = t('reviews.page.title', { pr: `${pr.repo}#${pr.number}` });
  const series = o.series.waitsFor.length || o.series.blocks.length ? `<h2>${esc(t('reviews.page.series'))}</h2><div class="box">
    ${o.series.waitsFor.length ? `<div>${esc(t('reviews.page.waitsFor'))}</div><ol class="list">${o.series.waitsFor.map(p => `<li>${prLink(p)} <span class="dim">(${esc(p.branch)})</span></li>`).join('')}</ol>` : ''}
    ${o.series.blocks.length ? `<div>${esc(t('reviews.page.blocks'))}</div><ol class="list">${o.series.blocks.map(p => `<li>${prLink(p)} <span class="dim">(${esc(p.branch)})</span></li>`).join('')}</ol>` : ''}
    <div class="dim">${esc(t('reviews.page.seriesHint'))}</div></div>` : '';
  const unsent = d.questions.filter(q => q.answer && !q.sent).length;
  const questions = `<h2>${esc(t('reviews.page.questions', { n: d.questions.length }))}</h2>` + (d.questions.length ? d.questions.map(q => `<div class="q">
    <div class="text">❓ ${esc(q.text)}</div>
    <textarea data-q="${esc(q.id)}" placeholder="${esc(t('reviews.page.answerPlaceholder'))}">${esc(q.answer ?? '')}</textarea>
    <div class="row"><button data-act="answer" data-id="${esc(q.id)}">${esc(t('reviews.page.saveAnswer'))}</button>${q.answer ? `<span class="dim">${esc(t(q.sent ? 'reviews.page.answerSent' : 'reviews.page.answerSaved'))}</span>` : ''}</div></div>`).join('')
    + `<div class="row"><button class="primary" data-act="send" ${unsent ? '' : 'disabled'}>${esc(t('reviews.page.sendAnswers', { n: unsent }))}</button></div>`
    : `<p class="dim">${esc(t('reviews.page.noQuestions'))}</p>`);
  const list = d.posted
    ? `<p>✓ ${esc(t('reviews.page.posted', { n: d.posted.count, when: new Date(d.posted.at).toLocaleString() }))}${d.posted.url ? ` · <a href="${esc(d.posted.url)}">${esc(t('reviews.page.onGitHub'))}</a>` : ''}</p>`
    : `<p>${esc(t('reviews.page.willPostN', { n: posting.length, of: d.comments.length, event: eventText(d.event) }))}</p>
      ${posting.length ? `<ol class="list">${postingLines(d).map((l, i) => `<li>${esc(l)} ${outsideBadge(posting[i])}</li>`).join('')}</ol>` : ''}
      ${why ? `<p class="warn">${esc(t(`reviews.page.cannot.${why}`))}</p>` : ''}
      <p class="dim">${esc(t('reviews.page.okNamesList'))}</p>
      <div class="row"><button class="primary" data-act="ask" ${why ? 'disabled' : ''}>${esc(t('reviews.page.askToPost'))}</button></div>`;
  const comments = d.comments.map(c => `<div class="card${c.post ? '' : ' is-kept'}" id="c-${esc(c.id)}">
    <div class="card-head"><span class="grow">${esc(commentPlace(c))}</span>${outsideBadge(c)}
      <span class="badge ${c.post ? 'post' : 'kept'}">${esc(t(c.post ? 'reviews.page.willPost' : 'reviews.page.keptHere'))}</span>
      ${d.posted ? '' : `<button data-act="toggle" data-id="${esc(c.id)}" data-value="${!c.post}">${esc(t(c.post ? 'reviews.page.keep' : 'reviews.page.post'))}</button>`}</div>
    ${excerpt(c)}
    <div class="card-body"><div class="text">${esc(c.body)}</div>${c.outside ? `<p class="warn">${esc(t('reviews.page.outside'))}</p>` : ''}${c.excerpt ? '' : `<p class="warn">${esc(t(`reviews.page.unread.${c.unread ?? 'file'}`))}</p>`}</div></div>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${STYLE}</style></head><body>
<h1>${esc(title)} <span class="badge ${d.event}">${esc(eventText(d.event))}</span></h1>
<div class="dim">${prLink(pr)} · ${esc(t('reviews.byAuthor', { author: pr.author }))} · ${esc(o.base)} ← ${esc(o.branch)} · ${esc(t('reviews.page.at', { head: d.head.slice(0, 12) }))} · ${esc(t('reviews.page.updated', { when: new Date(d.updated).toLocaleString() }))}</div>
${series}
${questions}
${d.notes?.length ? `<h2>${esc(t('reviews.page.notes', { n: d.notes.length }))}</h2><div class="box"><p class="dim">${esc(t('reviews.page.notesHint'))}</p>${d.notes.map(n => `<div class="q text">📌 ${esc(n)}</div>`).join('')}</div>` : ''}
<h2>${esc(t('reviews.page.summary'))}</h2><div class="box text">${d.body ? esc(d.body) : `<span class="dim">${esc(t('reviews.page.noSummary'))}</span>`}</div>
<h2>${esc(t('reviews.page.whatPosts'))}</h2><div class="box">${list}</div>
<h2>${esc(t('reviews.page.comments', { n: d.comments.length }))}</h2>${comments || `<p class="dim">${esc(t('reviews.page.noComments'))}</p>`}
<script>${SCRIPT}</script></body></html>`;
}
