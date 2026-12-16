import { describe, expect, it } from 'vitest';
import { cardReview, aiReviewAction } from './reviewCard';

describe('cardReview', () => {
  it('opens the conversation of a review under way, also of a repo without a room', () => {
    expect(cardReview({ started: true }, { repo: 'o/a' })).toBe('conversation');
    expect(cardReview({ started: true, missing: ['o/a'] }, { repo: 'o/a' })).toBe('conversation');
  });
  it('starts the AI review of a PR not reviewed yet', () => {
    expect(cardReview({ started: false }, { repo: 'o/a' })).toBe('start');
    expect(cardReview({ started: false, missing: ['o/b'] }, { repo: 'o/a' })).toBe('start');
  });
  it('starts the plain review when its repo has no room (no AI review there)', () => {
    expect(cardReview({ started: false, missing: ['o/a'] }, { repo: 'o/a' })).toBe('open');
  });
});

describe('aiReviewAction', () => {
  it('opens the page of a finished or waiting AI review instead of starting another', () => {
    for (const state of ['done', 'waiting', 'reviewing', 'queued', 'drafting', 'sent'] as const)
      expect(aiReviewAction({ state, page: '/p/pr-o-a-1.html' })).toBe('open');
  });
  it('starts one only when there is none, it failed or it has no page yet', () => {
    expect(aiReviewAction(undefined)).toBe('start');
    expect(aiReviewAction({ state: 'failed', page: '/p/pr-o-a-1.html' })).toBe('start');
    expect(aiReviewAction({ state: 'done', page: '' })).toBe('start');
  });
});
