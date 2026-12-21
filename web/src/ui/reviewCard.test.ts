import { describe, expect, it } from 'vitest';
import { cardReview, aiReviewAction, openReviewConversationWith, pageConversationOf, reviewPages } from './reviewCard';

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

describe('openReviewConversationWith', () => {
  const run = (c: Parameters<typeof openReviewConversationWith>[0], holder: (f: string) => string | undefined = f => 'wt:' + f) => {
    const did: unknown[] = [];
    const ok = openReviewConversationWith(c, { open: id => did.push(['open', id]), resume: (hid, el) => did.push(['resume', hid, el.claudeId]) }, holder);
    return { ok, did };
  };
  it('opens the open conversation', () => {
    expect(run({ folder: '/r/web-1', sessionId: 's1' })).toEqual({ ok: true, did: [['open', 's1']] });
  });
  it('resumes a closed one in the intercom of its copy\'s hologram', () => {
    expect(run({ folder: '/r/web-1', resume: { claudeId: 'c1', title: 'x', modified: 1, cwd: '/r/web-1' } })).toEqual({ ok: true, did: [['resume', 'wt:/r/web-1', 'c1']] });
    expect(run({ folder: '/r/web-1', resume: { claudeId: 'c1', title: 'x', modified: 1 } }, () => undefined)).toEqual({ ok: false, did: [] });
  });
  it('resumes in the main copy of the room the server named when its folder has no hologram', () => {
    const holder = (f: string, r?: string) => r && 'room:' + r;
    expect(run({ folder: '/r/web', resume: { claudeId: 'c1', title: 'x', modified: 1 }, roomId: 'web' }, holder)).toEqual({ ok: true, did: [['resume', 'room:web', 'c1']] });
  });
  it('does nothing when it has none', () => {
    expect(run({})).toEqual({ ok: false, did: [] });
    expect(run(undefined)).toEqual({ ok: false, did: [] });
  });
});

describe('pageConversationOf', () => {
  const linked = { id: 's1', state: 'idle' as const, claudeId: 'c1', cwd: '/r/web/sub', worktree: '/r/web', title: 'T', roomId: 'web' };
  it('the conversation that linked the page while it is open, before the server\'s', () => {
    expect(pageConversationOf(linked, { folder: '/x', sessionId: 's2' })).toEqual({ folder: '/r/web', sessionId: 's1' });
  });
  it('closed: the one the server found by the file, else the linking one to resume', () => {
    const closed = { ...linked, state: 'closed' as const };
    expect(pageConversationOf(closed, { folder: '/x', sessionId: 's2' })).toEqual({ folder: '/x', sessionId: 's2' });
    expect(pageConversationOf(closed, {})).toEqual({ folder: '/r/web', resume: { claudeId: 'c1', title: 'T', modified: 0, cwd: '/r/web/sub' }, roomId: 'web' });
  });
  it('none: hidden', () => {
    expect(pageConversationOf(undefined, {})).toBeUndefined();
    expect(pageConversationOf(undefined, undefined)).toBeUndefined();
  });
});

describe('reviewPages', () => {
  it('lists the review page of every PR that has one, AI or plain, for ⌘K', () => {
    const pr = (n: number, page?: string) => ({ repo: 'o/a', number: n, url: `u${n}`, title: `T${n}`, ...page ? { page } : {} }) as any;
    expect(reviewPages([{ prs: [pr(1, '/p/1.html')] }, { prs: [pr(2)] }, { prs: [pr(3, '/p/3.html')] }]))
      .toEqual([{ url: 'u1', pr: 'o/a#1', title: 'T1', page: '/p/1.html' }, { url: 'u3', pr: 'o/a#3', title: 'T3', page: '/p/3.html' }]);
  });
});
