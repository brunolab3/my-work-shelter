import { describe, expect, it } from 'vitest';
import { cardReview } from './reviewCard';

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
