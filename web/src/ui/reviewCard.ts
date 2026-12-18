// What a PR card's «Review» button on the Review board does (web/src/ui/Review.tsx), and «💬 open conversation»
import type { Review, ReviewPRCard, ReviewConversation } from '@shared/reviews';
import type { HistoryElement } from '@shared/protocol';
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
 *  `holder` (its copy's hologram, else the Review room's dweller); false when it has none */
export function openReviewConversationWith(c: ReviewConversation | undefined, go: { open(sessionId: string): void; resume(hid: string, el: HistoryElement): void },
  holder: (folder: string) => string | undefined): boolean {
  if (!c) return false;
  if ('sessionId' in c) { go.open(c.sessionId); return true; }
  if (!('resume' in c)) return false;
  const hid = holder(c.folder);
  if (!hid) return false;
  go.resume(hid, c.resume);
  return true;
}
