import { describe, it, expect } from 'vitest';
import { groupReviews, reviewColumn, reviewKey, reviewTask, reviewFolderName, reviewPRFolder, reviewPRsOfGitHub, reviewPostOf, reviewOfSession, reviewOfIntercom, type ReviewPR,
  cleanDraft, setCommentPost, answerQuestion, unsentAnswers, toPost, postingLines, reviewPayload, cannotPost, excerptOf, inDiff, repoPath, reviewSeries, firstWords } from './reviews';

const pr = (o: Partial<ReviewPR> = {}): ReviewPR => ({
  repo: 'acme/web', number: 1, url: `https://github.com/${o.repo ?? 'acme/web'}/pull/${o.number ?? 1}`, title: 'Something', author: 'ana', draft: false,
  branch: 'feature/ABC-1-thing', head: 'a'.repeat(40), base: 'main', updated: 1, requested: true, reviewed: false, ...o,
});

describe('Review room', () => {
  it('a PR is to review while requested (also again after a verdict) or reviewed only with comments; otherwise its verdict', () => {
    expect(reviewColumn({ requested: true })).toBe('review');
    expect(reviewColumn({ requested: true, verdict: 'APPROVED' })).toBe('review');
    expect(reviewColumn({ requested: false })).toBe('review');
    expect(reviewColumn({ requested: false, verdict: 'CHANGES_REQUESTED' })).toBe('changes');
    expect(reviewColumn({ requested: false, verdict: 'APPROVED' })).toBe('approved');
  });

  it('one review per PR, by repo and number, with its task when it has one', () => {
    expect(reviewKey(pr({ repo: 'Acme/Api', number: 12 }))).toBe('acme/api#12');
    expect(reviewTask(pr())).toBe('ABC-1');
    expect(reviewTask(pr({ branch: 'fix-things', title: 'ABC-7 Fix things' }))).toBe('ABC-7');
    expect(reviewTask(pr({ branch: 'fix-things', title: 'Fix things' }))).toBeUndefined();
    const g = groupReviews([
      pr({ number: 1, requested: false, verdict: 'APPROVED', updated: 5 }),
      pr({ repo: 'acme/api', number: 3, updated: 9 }),
      pr({ branch: 'chore', title: 'Chore', number: 2, requested: false, verdict: 'CHANGES_REQUESTED', updated: 1 }),
    ], { 'acme/web#1': '/r/web-1' }, ['acme/web']);
    expect(g.map(r => [r.key, r.task, r.column, r.prs.length, r.started])).toEqual([
      ['acme/api#3', 'ABC-1', 'review', 1, false], ['acme/web#1', 'ABC-1', 'approved', 1, true], ['acme/web#2', undefined, 'changes', 1, false]]);
    expect(g[0].missing).toEqual(['acme/api']);
    expect(g[1].missing).toBeUndefined();
    expect(g[1].folder).toBe('/r/web-1');
  });

  it('reviews go by repo and then number, whatever was updated last', () => {
    const order = (u: number[]) => groupReviews([
      pr({ repo: 'acme/web', number: 12, updated: u[0] }), pr({ repo: 'acme/api', number: 30, updated: u[1] }),
      pr({ repo: 'acme/web', number: 3, updated: u[2] }), pr({ repo: 'Acme/Api', number: 4, updated: u[3] }),
    ]).map(r => r.key);
    expect(order([1, 2, 3, 4])).toEqual(['acme/api#4', 'acme/api#30', 'acme/web#3', 'acme/web#12']);
    expect(order([9, 1, 7, 0])).toEqual(order([1, 2, 3, 4]));
  });

  it('folder names are safe, and two PRs of a repo get one folder each', () => {
    expect(reviewFolderName('acme/web#12')).toBe('acme-web-12');
    expect(reviewFolderName('ABC-1')).toBe('ABC-1');
    expect(reviewPRFolder('acme/web', 12)).toBe('web-12');
    expect(reviewPRFolder('acme/web', 13)).not.toBe(reviewPRFolder('acme/web', 12));
  });

  it('reads GitHub: requested by name, the latest verdict, without repeats or the Overseer\'s own', () => {
    const node = (n: number, o: any = {}) => ({ number: n, url: `u${n}`, title: `T${n}`, isDraft: false, updatedAt: '2026-11-20T10:00:00Z', headRefName: `ABC-${n}`, headRefOid: 'h' + n, baseRefName: 'main', author: { login: 'ana' }, repository: { nameWithOwner: 'acme/web' }, reviewRequests: { nodes: [] }, latestOpinionatedReviews: { nodes: [] }, latestReviews: { nodes: [] }, ...o });
    const j = { data: { viewer: { login: 'me' },
      requested: { nodes: [node(1)] },
      reviewed: { nodes: [node(1), node(2, { latestOpinionatedReviews: { nodes: [{ state: 'CHANGES_REQUESTED', author: { login: 'me' } }] } }),
        node(3, { reviewRequests: { nodes: [{ requestedReviewer: { login: 'me' } }] }, latestOpinionatedReviews: { nodes: [{ state: 'APPROVED', author: { login: 'me' } }] } }),
        node(4, { author: { login: 'me' } }),
        node(5, { latestOpinionatedReviews: { nodes: [{ state: 'APPROVED', author: { login: 'bob' } }] }, latestReviews: { nodes: [{ state: 'COMMENTED', author: { login: 'me' } }] } })] } } };
    const { me, prs } = reviewPRsOfGitHub(j);
    expect(me).toBe('me');
    expect(prs.map(p => [p.number, reviewColumn(p), p.reviewed])).toEqual([[1, 'review', false], [2, 'changes', true], [3, 'review', true], [5, 'review', true]]);
    expect(prs[0]).toMatchObject({ repo: 'acme/web', head: 'h1', branch: 'ABC-1', requested: true });
  });

  it('posting on a PR is told apart from reading it', () => {
    for (const c of ['gh pr review 12 --approve', 'cd x && gh pr review --request-changes -b "no"', 'gh pr comment 3 -b hi',
      'gh api repos/a/b/pulls/12/reviews -f event=COMMENT', 'gh api -X POST repos/a/b/pulls/12/comments --input c.json',
      'gh api repos/a/b/issues/12/comments -f body=x', 'gh api --method PATCH repos/a/b/pulls/comments/99 -f body=y',
      'gh api graphql -f query=\'mutation { addPullRequestReview(input: {}) { clientMutationId } }\''])
      expect(reviewPostOf(c), c).not.toBeNull();
    for (const c of ['gh pr view 12 --comments', 'gh pr diff 12', 'gh api repos/a/b/pulls/12/reviews', 'gh api repos/a/b/pulls/12/comments --paginate',
      'gh api graphql -f query=\'query { viewer { login } }\'', 'gh pr checks 12', 'git commit -m "gh pr review"'])
      expect(reviewPostOf(c), c).toBeNull();
  });

  it('a Review room conversation shows the PR of the started review whose folder holds it; no other room\'s', () => {
    const g = groupReviews([pr({ number: 1 }), pr({ number: 2 })], { 'acme/web#1': '/r/web-1', 'acme/web#2': '/r/web-2' }, ['acme/web']);
    expect(reviewOfSession(g, { roomId: 'review', cwd: '/r/web-2' })?.pr.number).toBe(2);
    expect(reviewOfSession(g, { roomId: 'review', cwd: '/r', worktree: '/r/web-1/sub' })?.pr.number).toBe(1);
    expect(reviewOfSession(g, { roomId: 'review', cwd: '/r/web-10' })).toBeUndefined();
    expect(reviewOfSession(g, { roomId: 'web', cwd: '/r/web-1' })).toBeUndefined();
    const w = groupReviews([pr({ number: 1 })], { 'acme/web#1': 'C:/r/web-1' }, ['acme/web']);
    expect(reviewOfSession(w, { roomId: 'review', cwd: 'c:\\r\\web-1\\src' })?.pr.number).toBe(1);
  });

  it("with no conversation open, the Review room's intercom shows its copy's review and its draft; nothing without a review", () => {
    const g = groupReviews([pr({ number: 1 }), pr({ number: 2 })], { 'acme/web#1': '/r/web-1', 'acme/web#2': '/r/web-2' }, ['acme/web']);
    g[1].prs[0].page = '/pages/review-web-2.html';
    expect(reviewOfIntercom(g, 'review', undefined, { path: '/r/web-2' })?.pr.page).toBe('/pages/review-web-2.html');
    expect(reviewOfIntercom(g, 'review', { roomId: 'review', cwd: '/r/web-1' }, { path: '/r/web-2' })?.pr.number).toBe(1);
    expect(reviewOfIntercom(g, 'review', undefined, { path: '/r/web-9' })).toBeUndefined();
    expect(reviewOfIntercom(g, 'review')).toBeUndefined();
    expect(reviewOfIntercom(g, 'web', undefined, { path: '/r/web-2' })).toBeUndefined();
  });
});

describe('the review page: what gets posted', () => {
  const input = { event: 'REQUEST_CHANGES', body: ' Needs a fix. ', questions: ['Is the retry wanted?', ''], comments: [
    { file: 'b/src/a.ts', line: 12, start_line: 10, body: 'This drops the error when the call fails and the user never sees it' },
    { file: 'src/b.ts', line: 3, body: 'Typo' },
    { file: 'src/c.ts', line: 0, body: 'no line' }, { file: '', line: 4, body: 'no file' }, { file: 'src/d.ts', line: 5, body: '  ' }] };
  const ids = (p: string) => (i: number) => `${p}${i}`;

  it('cleans the reviewer\'s draft: comments with a file, a line and a text, every new one will post', () => {
    const d = cleanDraft(input, 'h1', undefined, ids('a'), 7);
    expect(d).toMatchObject({ head: 'h1', event: 'REQUEST_CHANGES', body: 'Needs a fix.', updated: 7 });
    expect(d.comments.map(c => [c.id, c.file, c.start, c.line, c.post])).toEqual([['a0', 'src/a.ts', 10, 12, true], ['a1', 'src/b.ts', undefined, 3, true]]);
    expect(d.questions.map(q => q.text)).toEqual(['Is the retry wanted?']);
    expect(cleanDraft({ event: 'MERGE' }, 'h', undefined, ids('x')).event).toBe('COMMENT');
  });

  it('a comment the reviewer keeps as it was keeps the Overseer\'s switch; a question asked again keeps its answer', () => {
    let d = cleanDraft(input, 'h1', undefined, ids('a'));
    d = answerQuestion(setCommentPost(d, 'a1', false), d.questions[0].id, ' Yes, once ');
    const again = cleanDraft({ ...input, comments: [...input.comments.slice(0, 2), { file: 'src/e.ts', line: 1, body: 'New one' }] }, 'h2', d, ids('b'));
    expect(again.comments.map(c => [c.id, c.post])).toEqual([['a0', true], ['a1', false], ['b2', true]]);
    expect(again.questions[0]).toMatchObject({ answer: 'Yes, once', sent: false });
    const edited = cleanDraft({ ...input, comments: [{ file: 'src/b.ts', line: 3, body: 'Typo: recieve' }] }, 'h2', d, ids('c'));
    expect(edited.comments.map(c => [c.id, c.post])).toEqual([['c0', true]]);
  });

  it('only the comments that will post are listed, named by place and first words, and posted', () => {
    const d = setCommentPost(cleanDraft(input, 'h1', undefined, ids('a')), 'a1', false);
    expect(toPost(d).map(c => c.id)).toEqual(['a0']);
    expect(postingLines(d)).toEqual(['src/a.ts:10-12 — This drops the error when the call fails and the…']);
    expect(reviewPayload(d)).toEqual({ commit_id: 'h1', body: 'Needs a fix.', event: 'REQUEST_CHANGES',
      comments: [{ path: 'src/a.ts', line: 12, side: 'RIGHT', start_line: 10, start_side: 'RIGHT', body: input.comments[0].body }] });
    expect(firstWords('one  two\nthree', 2)).toBe('one two…');
  });

  it('nothing to post, or changes asked without a summary, can\'t be posted; an approval alone can', () => {
    const none = cleanDraft({ comments: [{ file: 'a', line: 1, body: 'x' }] }, 'h', undefined, ids('a'));
    expect(cannotPost(undefined)).toBe('none');
    expect(cannotPost(setCommentPost(none, 'a0', false))).toBe('empty');
    expect(cannotPost(none)).toBeUndefined();
    expect(cannotPost({ ...none, event: 'REQUEST_CHANGES' })).toBe('bodyNeeded');
    expect(cannotPost({ ...none, comments: [], event: 'APPROVE' })).toBeUndefined();
  });

  it('answers go to the reviewer once each', () => {
    let d = cleanDraft(input, 'h', undefined, ids('a'));
    d = answerQuestion(d, d.questions[0].id, 'Yes');
    const first = unsentAnswers(d);
    expect(first.questions.map(q => q.answer)).toEqual(['Yes']);
    expect(unsentAnswers(first.after).questions).toEqual([]);
    expect(unsentAnswers(answerQuestion(first.after, d.questions[0].id, 'No')).questions.map(q => q.answer)).toEqual(['No']);
  });

  it('a comment\'s excerpt: its lines with a few around, and whether GitHub takes it inline', () => {
    const text = Array.from({ length: 20 }, (_, i) => `l${i + 1}`).join('\n') + '\n';
    expect(excerptOf(text, 12, 10)).toEqual({ from: 7, lines: ['l7', 'l8', 'l9', 'l10', 'l11', 'l12', 'l13', 'l14', 'l15'] });
    expect(excerptOf(text, 1, 1, 2)).toEqual({ from: 1, lines: ['l1', 'l2', 'l3'] });
    expect(excerptOf(text, 21)).toBeUndefined();
    expect(inDiff([{ newStart: 8, newCount: 7 }], 14)).toBe(true);
    expect(inDiff([{ newStart: 8, newCount: 7 }], 15)).toBe(false);
    expect(inDiff(undefined, 1)).toBe(false);
  });

  it('a comment\'s file made repo-relative, and the reviewer\'s notes kept apart from what gets posted', () => {
    expect(repoPath('/private/var/r/web-1/src/a.ts', '/var/r/web-1')).toBe('src/a.ts');
    expect(repoPath('./src/a.ts', '/var/r/web-1')).toBe('src/a.ts');
    expect(repoPath('src/a.ts', '/var/r/web-1/')).toBe('src/a.ts');
    expect(repoPath('/elsewhere/a.ts', '/var/r/web-1')).toBe('/elsewhere/a.ts');
    expect(repoPath('C:\\r\\web-1\\src\\a.ts', 'C:/r/web-1')).toBe('src/a.ts');
    expect(repoPath('.\\src\\a.ts', 'C:/r/web-1')).toBe('src/a.ts');
    const d = cleanDraft({ event: 'COMMENT', body: 'x', notes: [' risky migration ', '', 3], comments: [] }, 'h', undefined, i => String(i));
    expect(d.notes).toEqual(['risky migration']);
    expect(JSON.stringify(reviewPayload(d))).not.toContain('risky');
    expect(cleanDraft({ event: 'COMMENT', body: 'x' }, 'h', undefined, i => String(i))).not.toHaveProperty('notes');
  });

  it('a stacked PR\'s series: the PRs it waits for (its base is their branch) and those that wait for it, nearest first', () => {
    const a = pr({ number: 1, branch: 'a', base: 'main' }), b = pr({ number: 2, branch: 'b', base: 'a' }), c = pr({ number: 3, branch: 'c', base: 'b' });
    const other = pr({ repo: 'acme/api', number: 9, branch: 'x', base: 'b' });
    expect(reviewSeries(c, [a, b, c, other])).toEqual({ waitsFor: [b, a], blocks: [] });
    expect(reviewSeries(a, [a, b, c, other])).toEqual({ waitsFor: [], blocks: [b, c] });
    expect(reviewSeries(other, [a, b, c, other])).toEqual({ waitsFor: [], blocks: [] });
  });
});
