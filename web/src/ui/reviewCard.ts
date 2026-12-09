// What a PR card's «Review» button on the Review board does (web/src/ui/Review.tsx)
import type { Review, ReviewPRCard } from '@shared/reviews';

/** `conversation`: the review is under way (its copy and conversation exist, also under an AI review), so it opens
 *  that conversation; `start`: it starts the PR's AI review (review.aiReview); `open`: a repo without a room, which only
 *  has the plain review (review.open, from the diff) */
export function cardReview(r: Pick<Review, 'started' | 'missing'>, p: Pick<ReviewPRCard, 'repo'>): 'conversation' | 'start' | 'open' {
  if (r.started) return 'conversation';
  return r.missing?.includes(p.repo) ? 'open' : 'start';
}
