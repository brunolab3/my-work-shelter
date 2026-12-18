// What a PR card's «Review» button on the Review board does (web/src/ui/Review.tsx), and «💬 open conversation»
import type { Review, ReviewPRCard, ReviewConversation } from '@shared/reviews';
import type { HistoryElement, SessionSummary } from '@shared/protocol';
import type { PRAiReview } from '@shared/compareReview';

/** `conversation`: the review is under way (its copy and conversation exist, also under an AI review), so it opens
 *  that conversation; `start`: it starts the PR's AI review (review.aiReview); `open`: a repo without a room, which only
 *  has the plain review (review.open, from the diff) */
export function cardReview(r: Pick<Review, 'started' | 'missing'>, p: Pick<ReviewPRCard, 'repo'>): 'conversation' | 'start' | 'open' {
  if (r.started) return 'conversation';
  return r.missing?.includes(p.repo) ? 'open' : 'start';
}

/** A PR's «Review» (board row, its compare page): `open` its AI review's page when one is waiting or done, `start` one
 *  only when there is none or it failed (an explicit «retry» or «New review» re-reviews without asking this) */
export function aiReviewAction(ai?: Pick<PRAiReview, 'state' | 'page'>): 'open' | 'start' {
  return ai && ai.state !== 'failed' && ai.page ? 'open' : 'start';
}

/** The review pages there are (AI or plain reviews, once drafted), for ⌘K (Search.tsx): one per PR, as `repo#n` */
export function reviewPages(reviews: Pick<Review, 'prs'>[]): { url: string; pr: string; title: string; page: string }[] {
  return reviews.flatMap(r => r.prs).flatMap(p => p.page ? [{ url: p.url, pr: `${p.repo}#${p.number}`, title: p.title, page: p.page }] : []);
}

/** «💬 open conversation» (reviewConversation.ts): its open conversation, or the one to resume in the intercom of
 *  `holder` (its copy's hologram, else the dweller the server named, else the Review room's); false when it has none */
export function openReviewConversationWith(c: ReviewConversation | undefined, go: { open(sessionId: string): void; resume(hid: string, el: HistoryElement): void },
  holder: (folder: string, dwellerId?: string) => string | undefined): boolean {
  if (!c) return false;
  if ('sessionId' in c) { go.open(c.sessionId); return true; }
  if (!('resume' in c)) return false;
  const hid = holder(c.folder, c.dwellerId);
  if (!hid) return false;
  go.resume(hid, c.resume);
  return true;
}

/** A page window's «💬 open conversation» (Browsers.tsx): the conversation that linked it while it is open, else the
 *  one the server finds by its file (page.conversation), else the linking one, closed, to resume; none: undefined */
export function pageConversationOf(linked: Pick<SessionSummary, 'id' | 'state' | 'claudeId' | 'cwd' | 'worktree' | 'title' | 'dwellerId'> | undefined,
  found: ReviewConversation | undefined): ReviewConversation | undefined {
  if (linked && linked.state !== 'closed') return { folder: linked.worktree ?? linked.cwd, sessionId: linked.id };
  if (found && 'folder' in found) return found;
  if (linked?.claudeId) return { folder: linked.worktree ?? linked.cwd, resume: { claudeId: linked.claudeId, title: linked.title, modified: 0, cwd: linked.cwd }, dwellerId: linked.dwellerId };
  return undefined;
}
