// The Review room: others' PRs that ask for the Overseer's review, in three columns, one review per PR (with its task's
// Jira key when it has one). Pure: used by the client, the server and the tests.
import { branchTask, byPRNumber, textKey } from './tasks.ts';
import type { PRAiReview } from './compareReview.ts';
import { blockersBetween } from './deploy.ts';
import type { HistoryElement } from './protocol.ts';

export type ReviewColumn = 'review' | 'changes' | 'approved';
export const REVIEW_COLUMNS: ReviewColumn[] = ['review', 'changes', 'approved'];

/** One PR the Overseer reviews, as read from GitHub */
export interface ReviewPR {
  repo: string; number: number; url: string; title: string; author: string; draft: boolean;
  branch: string; head: string; base: string; updated: number;
  requested: boolean;                                   // their review is requested by name right now
  verdict?: 'APPROVED' | 'CHANGES_REQUESTED';           // their latest approval or change request
  reviewed: boolean;                                    // they have left a review (any kind)
}
// ai: its AI review, if asked for; page: its review page (save_review_draft, server/prAiReview.ts), once drafted, AI or plain
export interface ReviewPRCard extends ReviewPR { column: ReviewColumn; ai?: PRAiReview; page?: string }
/** A review: one PR (`prs` holds only it), with its task and where its worktree and conversation stand */
export interface Review {
  key: string; task?: string; title: string; column: ReviewColumn; prs: ReviewPRCard[]; updated: number;
  started: boolean;                                     // its worktree and conversation exist (opened by the Overseer)
  folder?: string;                                      // the conversation's folder, once started
  missing?: string[];                                   // its repo, when it has no room in the shelter (no worktree)
}

/** What the Review room shows: GitHub's state (`off` not connected, `reading` before its first answer) and the reviews */
export interface ReviewBoard { state: 'off' | 'reading' | 'ok' | 'error'; reviews: Review[]; error?: string }

/** The column of a PR: a pending request (also one made again after a verdict) or a review with only comments is still
 *  to review; otherwise, their latest verdict */
export function reviewColumn(p: Pick<ReviewPR, 'requested' | 'verdict'>): ReviewColumn {
  if (p.requested || !p.verdict) return 'review';
  return p.verdict === 'CHANGES_REQUESTED' ? 'changes' : 'approved';
}

/** A PR's review: the PR itself (`owner/repo#12`: `PR-12` would mix PRs of different repos) */
export const reviewKey = (p: Pick<ReviewPR, 'repo' | 'number'>) => `${p.repo.toLowerCase()}#${p.number}`;

/** A PR's task, as tasks do (branch, then title): its card's colour and its conversation's Jira context */
export const reviewTask = (p: Pick<ReviewPR, 'branch' | 'title'>) => branchTask(p.branch) ?? textKey(p.title);

/** The folder name of a review's conversation (a key as a safe file name: `owner/repo#12` → `owner-repo-12`) */
export const reviewFolderName = (key: string) => key.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|-+$/g, '') || 'review';

/** A PR's folder: the repo's name and the PR's number (`webclient-1234`) */
export const reviewPRFolder = (repo: string, number: number) => reviewFolderName(`${repo.split('/').pop() ?? repo}-${number}`);

/** The reviews of a set of PRs: one per PR, by repo and number (`byPRNumber`), never moved by updates */
export function groupReviews(prs: ReviewPR[], started: Record<string, string> = {}, rooms: string[] = []): Review[] {
  const by = new Map<string, ReviewPR>();
  for (const p of prs) if (!by.has(reviewKey(p))) by.set(reviewKey(p), p);
  const known = new Set(rooms.map(r => r.toLowerCase()));
  return [...by].map(([key, p]): Review => {
    const task = reviewTask(p);
    return {
      key, ...(task ? { task } : {}), title: p.title, column: reviewColumn(p), prs: [{ ...p, column: reviewColumn(p) }], updated: p.updated,
      started: key in started, ...(started[key] ? { folder: started[key] } : {}), ...(known.has(p.repo.toLowerCase()) ? {} : { missing: [p.repo] }),
    };
  }).sort((a, b) => byPRNumber(a.prs[0], b.prs[0]));
}

/** The PR a Review room conversation reviews: the started review whose folder holds the conversation (its worktree or
 *  its folder); none for other rooms' conversations */
export function reviewOfSession(reviews: Review[], s: { roomId: string; cwd: string; worktree?: string }): { review: Review; pr: ReviewPRCard } | undefined {
  if (s.roomId !== 'review') return undefined;
  const dir = (s.worktree ?? s.cwd).replace(/\/+$/, '');
  const review = reviews.find(r => r.folder && (dir === r.folder.replace(/\/+$/, '') || dir.startsWith(r.folder.replace(/\/+$/, '') + '/')));
  return review?.prs[0] ? { review, pr: review.prs[0] } : undefined;
}

/** The PR an intercom in the Review room shows: its open conversation's, or with none open, its copy's (the review's
 *  folder), so its pages are at hand with no conversation */
export function reviewOfIntercom(reviews: Review[], roomId: string, s?: { roomId: string; cwd: string; worktree?: string }, copy?: { path: string }) {
  return s ? reviewOfSession(reviews, s) : copy ? reviewOfSession(reviews, { roomId, cwd: copy.path }) : undefined;
}

/** A review's conversation, for «💬 open conversation» (server/prAiReview.ts `conversation`): the one open now, or the
 *  last one in its folder to resume with its history; `{}` when it has none */
/** A conversation to open (review.conversation, page.conversation): open, or to resume in `dwellerId`'s intercom (else
 *  its folder's copy, else the Review room's dweller); none: `{}` */
export type ReviewConversation = { folder: string; sessionId: string } | { folder: string; resume: HistoryElement; dwellerId?: string } | Record<string, never>;

/** PRs read from GitHub's GraphQL answer to REVIEW_ROOM_QUERY (server/reviewRoom.ts): requested ones and reviewed ones,
 *  without repeats and without the Overseer's own */
export function reviewPRsOfGitHub(j: any): { me: string; prs: ReviewPR[] } {
  const me = String(j?.data?.viewer?.login ?? '');
  const seen = new Set<string>(), prs: ReviewPR[] = [];
  const asked = (j?.data?.requested?.nodes ?? []).map((n: any) => [n, true] as const);
  for (const [n, fromSearch] of [...asked, ...(j?.data?.reviewed?.nodes ?? []).map((n: any) => [n, false] as const)]) {
    if (!n?.number || !n.url || seen.has(n.url) || n.author?.login === me) continue;
    seen.add(n.url);
    const requested = fromSearch || (n.reviewRequests?.nodes ?? []).some((r: any) => r?.requestedReviewer?.login === me);
    const opinion = (n.latestOpinionatedReviews?.nodes ?? []).find((r: any) => r?.author?.login === me)?.state;
    const reviewed = !!opinion || (n.latestReviews?.nodes ?? []).some((r: any) => r?.author?.login === me);
    const updated = Date.parse(n.updatedAt ?? '');
    prs.push({
      repo: n.repository?.nameWithOwner ?? '', number: n.number, url: n.url, title: n.title ?? '', author: n.author?.login ?? '',
      draft: !!n.isDraft, branch: n.headRefName ?? '', head: n.headRefOid ?? '', base: n.baseRefName ?? '',
      updated: Number.isFinite(updated) ? updated : 0, requested,
      ...(opinion === 'APPROVED' || opinion === 'CHANGES_REQUESTED' ? { verdict: opinion } : {}), reviewed,
    });
  }
  return { me, prs };
}

/** If a Bash command posts on a PR with `gh` (a review, a comment, a reply in a thread; `gh api` writes to its reviews or
 *  comments, or a GraphQL mutation): what it does, for the Overseer's confirmation; otherwise null */
export function reviewPostOf(cmd: string): string | null {
  for (const chunk of String(cmd ?? '').split(/&&|\|\||[;|\n]/)) {
    const w = chunk.trim().match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g)?.map(x => x.replace(/^["']|["']$/g, '')) ?? [];
    let i = 0;
    while (i < w.length && /^[A-Z_][A-Z0-9_]*=/.test(w[i])) i++;
    if (!/(^|\/)gh$/.test(w[i] ?? '')) continue;
    const [a, b] = [w[i + 1], w[i + 2]];
    if (a === 'pr' && (b === 'review' || b === 'comment')) return chunk.trim();
    if (a !== 'api') continue;
    const rest = w.slice(i + 2);
    const method = rest.find((x, k) => rest[k - 1] === '-X' || rest[k - 1] === '--method') ?? rest.find(x => x.startsWith('--method='))?.slice(9) ?? rest.find(x => /^-X[A-Z]+$/.test(x))?.slice(2);
    const fields = rest.some(x => /^(-f|-F|--field|--raw-field|--input)(=|$)/.test(x));
    const writes = method ? !/^GET$/i.test(method) : fields;
    if (rest[0] === 'graphql' ? /\bmutation\b/.test(chunk) : writes && rest.some(x => /(pulls\/\d+\/(reviews|comments)|pulls\/comments\/\d+|issues\/\d+\/comments|issues\/comments\/\d+)/.test(x))) return chunk.trim();
  }
  return null;
}

// ---------------------------------------------------------------- the review page (server/prAiReview.ts, server/reviewPage.ts)
// The GitHub review a PR's AI review drafts (`save_review_draft`): its summary, its verdict, its inline comments with the
// code they point at, its questions for the Overseer and its notes for them (never posted). Each comment either «will post» or is «kept here» (the
// Overseer switches it on the page); `post_review` posts only the ones that will, after the Overseer's OK on that list.

export type ReviewEvent = 'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES';
export const REVIEW_EVENTS: ReviewEvent[] = ['COMMENT', 'APPROVE', 'REQUEST_CHANGES'];
/** The code a comment points at: its lines at the draft's head, from `from` (a few lines around it) */
export interface Excerpt { from: number; lines: string[] }
export interface DraftComment {
  id: string; file: string; line: number; start?: number;   // start: the first line of a range ending at `line`
  body: string; post: boolean;                              // post: «will post» (true) or «kept here»
  excerpt?: Excerpt; outside?: boolean;                     // outside: not in the PR's diff, so GitHub won't take it inline
  unread?: 'file' | 'line';                                 // no excerpt: its file couldn't be read at the head, or has no such line
}
export interface DraftQuestion { id: string; text: string; answer?: string; sent?: boolean }
export interface ReviewDraft {
  head: string; event: ReviewEvent; body: string; comments: DraftComment[]; questions: DraftQuestion[]; updated: number;
  notes?: string[];                                         // the reviewer's remarks for the Overseer alone: shown, never posted
  posted?: { at: number; count: number; url?: string };     // once posted: when, how many comments, the review's link
}
export const MAX_DRAFT_COMMENTS = 30, MAX_QUESTIONS = 10, MAX_NOTES = 10;

const txt = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const sameComment = (a: Pick<DraftComment, 'file' | 'line' | 'body'>, b: Pick<DraftComment, 'file' | 'line' | 'body'>) => a.file === b.file && a.line === b.line && a.body === b.body;
/** What `save_review_draft` sends, cleaned, over the draft before: a comment kept as it was keeps the Overseer's switch
 *  (and its id), a question asked again keeps its answer. New comments will post unless they are outside the diff */
export function cleanDraft(v: any, head: string, before: ReviewDraft | undefined, idOf: (i: number) => string, now = Date.now()): ReviewDraft {
  const event: ReviewEvent = REVIEW_EVENTS.includes(v?.event) ? v.event : 'COMMENT';
  const comments = (Array.isArray(v?.comments) ? v.comments : []).slice(0, MAX_DRAFT_COMMENTS).flatMap((c: any, i: number): DraftComment[] => {
    const file = txt(c?.file, 500).replace(/^(a|b)\//, ''), body = txt(c?.body, 8000), line = Number(c?.line), start = Number(c?.start_line);
    if (!file || !body || !Number.isInteger(line) || line < 1) return [];
    const x: DraftComment = { id: idOf(i), file, line, ...(Number.isInteger(start) && start >= 1 && start < line ? { start } : {}), body, post: true };
    const was = before?.comments.find(b => sameComment(b, x));
    return [was ? { ...x, id: was.id, post: was.post } : x];
  });
  const questions = (Array.isArray(v?.questions) ? v.questions : []).slice(0, MAX_QUESTIONS).flatMap((q: any, i: number): DraftQuestion[] => {
    const text = txt(q, 2000);
    if (!text) return [];
    const was = before?.questions.find(b => b.text === text);
    return [was ?? { id: idOf(i) + 'q', text }];
  });
  const notes = (Array.isArray(v?.notes) ? v.notes : []).slice(0, MAX_NOTES).map((n: unknown) => txt(n, 4000)).filter(Boolean);
  return { head, event, body: txt(v?.body, 20000), comments, questions, ...notes.length ? { notes } : {}, updated: now };
}

/** The Overseer switches a comment between «will post» and «kept here» */
export function setCommentPost(d: ReviewDraft, id: string, post: boolean): ReviewDraft {
  return { ...d, comments: d.comments.map(c => (c.id === id ? { ...c, post } : c)) };
}
/** The Overseer answers one of the reviewer's questions on the page (not sent yet) */
export function answerQuestion(d: ReviewDraft, id: string, answer: string): ReviewDraft {
  return { ...d, questions: d.questions.map(q => (q.id === id ? { ...q, answer: answer.trim().slice(0, 4000) || undefined, sent: false } : q)) };
}
/** Answers not yet sent to the reviewer, and the draft once they are */
export function unsentAnswers(d: ReviewDraft): { questions: DraftQuestion[]; after: ReviewDraft } {
  const questions = d.questions.filter(q => q.answer && !q.sent);
  return { questions, after: { ...d, questions: d.questions.map(q => (questions.includes(q) ? { ...q, sent: true } : q)) } };
}

/** The comments that get posted: those that will, and only them */
export const toPost = (d: ReviewDraft) => d.comments.filter(c => c.post);
/** The first words of a comment, for the list the OK names */
export function firstWords(body: string, n = 10): string {
  const w = body.replace(/\s+/g, ' ').trim().split(' ');
  return w.length > n ? w.slice(0, n).join(' ') + '…' : w.join(' ');
}
/** Where a comment points: `file:12` or `file:10-12` */
export const commentPlace = (c: Pick<DraftComment, 'file' | 'line' | 'start'>) => `${c.file}:${c.start ? `${c.start}-` : ''}${c.line}`;
/** The list the page shows before posting, and the OK names: one line per comment that will post */
export const postingLines = (d: ReviewDraft) => toPost(d).map(c => `${commentPlace(c)} — ${firstWords(c.body)}`);

/** The GitHub review to post (`POST /repos/{repo}/pulls/{n}/reviews`): the summary, the verdict and only the comments
 *  that will post, on the draft's head */
export function reviewPayload(d: ReviewDraft) {
  return {
    commit_id: d.head, body: d.body, event: d.event,
    comments: toPost(d).map(c => ({ path: c.file, line: c.line, side: 'RIGHT', ...(c.start ? { start_line: c.start, start_side: 'RIGHT' } : {}), body: c.body })),
  };
}
/** Why a draft can't be posted: nothing to post, or a request for changes without a summary (GitHub asks for one) */
export function cannotPost(d: ReviewDraft | undefined): 'none' | 'empty' | 'bodyNeeded' | undefined {
  if (!d) return 'none';
  if (!d.body && !toPost(d).length && d.event !== 'APPROVE') return 'empty';
  if (!d.body && d.event === 'REQUEST_CHANGES') return 'bodyNeeded';
  return undefined;
}

/** The lines of a file around `start..line` (`around` lines each side), for a comment's excerpt */
export function excerptOf(text: string, line: number, start = line, around = 3): Excerpt | undefined {
  const all = text.split('\n');
  if (all.length && all[all.length - 1] === '') all.pop();
  if (line < 1 || line > all.length) return undefined;
  const from = Math.max(1, Math.min(start, line) - around), to = Math.min(all.length, line + around);
  return { from, lines: all.slice(from - 1, to).map(l => l.slice(0, 400)) };
}
/** Whether a line is in the PR's diff (the new side of its hunks, with their context): GitHub takes inline comments
 *  only there. `hunks` from `git diff -U3` (hunksByFile in shared/compareReview.ts) */
export const inDiff = (hunks: { newStart: number; newCount: number }[] | undefined, line: number) => !!hunks?.some(h => line >= h.newStart && line < h.newStart + h.newCount);
/** A comment's file as the repo names it: a path in the review's folder (absolute, or `./x`) made relative to it */
export function repoPath(file: string, folder: string): string {
  const real = (p: string) => p.replace(/^\/private(?=\/)/, '');   // macOS: /var and /tmp are /private/…
  const f = real(file.replace(/^\.\//, '')), dir = real(folder.replace(/\/+$/, '')) + '/';
  return f.startsWith(dir) ? f.slice(dir.length) : f;
}

/** The PR's series when it is stacked: the PRs it waits for and those waiting for it, by the pre-flight's blockers
 *  (`blockersBetween` in shared/deploy.ts: a PR whose base is another's branch) among the PRs the Review room knows */
export function reviewSeries(pr: ReviewPR, prs: ReviewPR[]): { waitsFor: ReviewPR[]; blocks: ReviewPR[] } {
  const board = prs.map(p => ({ number: p.number, title: p.title, url: p.url, repo: p.repo, branch: p.branch, base: p.base, state: 'open' as const, updated: p.updated }));
  const blockers = blockersBetween(board, []);
  const byUrl = new Map(prs.map(p => [p.url, p]));
  // the whole chain below and above it, nearest first
  const walk = (start: string, next: (url: string) => string[]) => {
    const out: ReviewPR[] = [], seen = new Set([start]);
    for (let q = next(start); q.length;) {
      const url = q.shift()!;
      if (seen.has(url)) continue;
      seen.add(url); const p = byUrl.get(url); if (p) out.push(p);
      q.push(...next(url));
    }
    return out;
  };
  return {
    waitsFor: walk(pr.url, u => blockers.filter(b => b.from === u).map(b => b.by)),
    blocks: walk(pr.url, u => blockers.filter(b => b.by === u).map(b => b.from)),
  };
}
