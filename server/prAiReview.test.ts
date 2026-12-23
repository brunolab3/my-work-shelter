// The AI review of someone else's PR (prAiReview.ts), with a real origin that has `pull/1/head`: in the PR's review
// copy and conversation (resumed read-only), its page, waiting for the Overseer, their notes resuming the same
// conversation to draft, a posted review that sends it, the author's new commits reviewed in that same conversation
// once the Review room moves the copy, the PR leaving, and a copy of its own from before retired
import { describe, expect, it } from 'vitest';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildCompare, readSidecar } from './compare.ts';
import { PRAiReviews, type CtxPRAiReview } from './prAiReview.ts';
import { makeCopy } from './reviewCopy.ts';
import type { HistoryElement, SessionSummary } from '../shared/protocol.ts';
import type { ReviewPR } from '../shared/reviews.ts';
import { t } from '../shared/language.ts';

const env = { ...process.env, GIT_AUTHOR_NAME: 'Ana', GIT_AUTHOR_EMAIL: 'ana@example.com', GIT_COMMITTER_NAME: 'Ana', GIT_COMMITTER_EMAIL: 'ana@example.com' };
const git = (cwd: string, args: string[]) => new Promise<string>((ok, fail) => execFile('git', ['-C', cwd, ...args], { env }, (e, o) => (e ? fail(e) : ok(String(o)))));

/** An origin with main and a PR (`refs/pull/1/head`), and the repo room's main copy cloned from it */
function origin() {
  const o = mkdtempSync(path.join(os.tmpdir(), 'pr-origin-'));
  const g = (...a: string[]) => execFileSync('git', a, { cwd: o, env }).toString().trim();
  g('init', '-q', '-b', 'main');
  writeFileSync(path.join(o, 'a.ts'), 'const a = 1;\nconst b = 2;\n'); g('add', '.'); g('commit', '-qm', 'base');
  g('checkout', '-qb', 'PROJ-7-thing');
  writeFileSync(path.join(o, 'a.ts'), 'const a = 1;\nconst b = 3;\nconst c = 4;\n'); g('commit', '-qam', 'change');
  g('update-ref', 'refs/pull/1/head', 'HEAD');
  const room = mkdtempSync(path.join(os.tmpdir(), 'pr-room-'));
  execFileSync('git', ['clone', '-q', o, room], { env });
  return { o, g, room, head: g('rev-parse', 'HEAD') };
}
const prOf = (head: string): ReviewPR => ({ repo: 'acme/web', number: 1, url: 'https://github.com/acme/web/pull/1', title: 'PROJ-7 the thing', author: 'bea', draft: false,
  branch: 'PROJ-7-thing', head, base: 'main', updated: 0, requested: true, reviewed: false });

const setup = (room: string) => setupIn(mkdtempSync(path.join(os.tmpdir(), 'pr-ai-')), room);
function setupIn(data: string, room: string) {
  const pages = path.join(data, 'compares'), root = path.join(data, 'review');
  const started: Parameters<CtxPRAiReview['start']>[0][] = [], notices: string[] = [], prepared: string[] = [];
  const open: SessionSummary[] = [], closed = new Set<string>();
  const history: { last?: HistoryElement } = { last: { claudeId: 'c-plain', title: 'Plain', modified: 1 } };
  const posts: { repo: string; number: number; payload: any }[] = [], prs: ReviewPR[] = [];
  const plain: { pr: ReviewPR; folder: string }[] = [];   // the Review room's started reviews (reviewOf)
  const ctx: CtxPRAiReview = {
    root: () => root, git,
    // the Review room's start (reviewRoom.ts): `<repo>-<n>`, detached at the PR's head
    prepare: async p => {
      const folder = path.join(root, `web-${p.number}`);
      prepared.push(p.url);
      if (!existsSync(folder)) { await makeCopy(git, room, folder); await git(folder, ['fetch', '-q', 'origin', `pull/${p.number}/head`]); await git(folder, ['checkout', '-q', '--detach', p.head]); }
      return folder;
    },
    last: async () => history.last, room: async repo => (repo === 'acme/web' ? { id: 'web', path: room } : undefined),
    build: async (w, o) => (await buildCompare(w, { ...o, uncommitted: false }, pages)).file,
    jira: async () => ({ title: 'Do the thing', description: 'desc' }),
    start: async o => { started.push(o); return 's' + started.length; },
    session: id => ({ id, roomId: 'review', claudeId: 'c-' + id, cwd: root, state: closed.has(id) ? 'closed' : 'finished', unread: false, title: '' } as SessionSummary),
    sessions: () => open, changed: () => {}, notice: text => { notices.push(text); },
    post: async (repo, number, payload) => { posts.push({ repo, number, payload }); return `https://github.com/${repo}/pull/${number}#pullrequestreview-1`; },
    prs: () => prs,
    review: cwd => plain.find(r => (cwd + path.sep).startsWith(r.folder + path.sep)),
  };
  return { reviews: new PRAiReviews(data, ctx), ctx, started, notices, open, closed, history, root, data, prepared, posts, prs, plain };
}
/** What the Review room does when the author pushes: the copy moves to the PR's new head */
const move = async (room: string, folder: string, head: string) => { await git(folder, ['fetch', '-q', 'origin', 'pull/1/head']); await git(folder, ['checkout', '-q', '--detach', head]); };

describe('AI review of a PR', { timeout: 90_000 }, () => {
  it('«Compare» makes the PR\'s page from its review\'s copy without starting a conversation, the same page its AI review uses', async () => {
    const { room, head } = origin();
    const { reviews, started, root, prepared } = setup(room);
    const pr = prOf(head);
    const page = await reviews.compare(pr);
    expect(prepared).toEqual([pr.url]);
    expect(started).toHaveLength(0);
    expect(await readSidecar(page)).toMatchObject({ pr: { number: 1 }, parts: [{ worktree: realpathSync(path.join(root, 'web-1')), head, base: 'origin/main' }] });
    await reviews.start(pr);
    expect(started[0].file).toBe(page);
  });
  it('reviews read-only in the PR\'s review conversation, waits for the Overseer, drafts with their notes, and reviews new commits there once the copy moves', async () => {
    const { o, g, room, head } = origin();
    const { reviews, started, notices, open, root, prepared } = setup(room);
    const pr = prOf(head);
    await reviews.start(pr);
    const e = started[0];
    // the review's copy and its last conversation, resumed read-only with the full first-pass prompt
    expect(prepared).toEqual([pr.url]);
    expect(e).toMatchObject({ mode: 'review', resume: 'c-plain', close: [], folder: path.join(root, 'web-1') });
    expect(execFileSync('git', ['-C', e.folder, 'rev-parse', 'HEAD']).toString().trim()).toBe(head);
    expect(e.prompt).toContain('acme/web');
    expect(e.prompt).toContain('Do the thing');
    const page = e.file;
    // the start message carries the whole job: the PR, its branches and head, its copy and compare page, what to deliver
    for (const s of ['acme/web#1', 'PROJ-7 the thing', pr.url, 'PROJ-7-thing', 'main', head.slice(0, 12), e.folder, page, 'save_review_draft', 'report_findings']) expect(e.prompt).toContain(s);
    expect((await readSidecar(page))).toMatchObject({ pr: { number: 1, author: 'bea' }, review: { state: 'reviewing', sessionId: 's1' } });
    expect(reviews.waiting(e.folder)).toBe(false);

    // its report: waiting for the Overseer (⏳ on the review's hologram); nobody else can report
    expect(await reviews.report(page, 'other', [])).not.toMatch(/1/);
    await reviews.report(page, 's1', [{ file: 'a.ts', line: 3, severity: 'high', summary: 'c is wrong', scenario: 'x → y' }]);
    expect(reviews.ofPR(pr.url)).toMatchObject({ state: 'waiting', findings: 1, page });
    expect(reviews.waiting(e.folder)).toBe(true);
    expect(notices).toHaveLength(1);

    // the Overseer's notes resume that conversation to draft (not read-only)
    expect(reviews.catches('s1')).toBe(true);
    await reviews.draft('s1', 'my notes');
    expect(started[1]).toMatchObject({ mode: 'draft', resume: 'c-s1', close: ['s1'], folder: e.folder });
    expect(started[1].prompt).toContain('my notes');
    expect(reviews.ofPR(pr.url)?.state).toBe('drafting');
    expect(reviews.waiting(e.folder)).toBe(false);
    expect(reviews.catches('s2')).toBe(false);   // open and drafting: messages go to it as they are
    // a comment doesn't send it; a review does
    await reviews.posted('s2', 'gh pr comment 1 -b hi');
    expect(reviews.ofPR(pr.url)?.state).toBe('drafting');
    await reviews.posted('s2', 'gh pr review 1 --approve');
    expect(reviews.ofPR(pr.url)?.state).toBe('sent');

    // the author pushes: nothing until the Review room moves the copy (it alone moves it)
    g('checkout', '-q', 'PROJ-7-thing');
    writeFileSync(path.join(o, 'a.ts'), '// top\nconst a = 1;\nconst b = 3;\nconst c = 4;\n'); g('commit', '-qam', 'more');
    g('update-ref', 'refs/pull/1/head', 'HEAD');
    const now = g('rev-parse', 'HEAD');
    await reviews.follow([prOf(now)]);
    expect(started).toHaveLength(2);
    await move(room, e.folder, now);
    // its conversation, open there, closes to come back read-only on the new commits only, its findings kept
    open.push({ id: 's2', state: 'idle', cwd: e.folder, claudeId: 'c-s2' } as SessionSummary);
    await reviews.follow([prOf(now)]);
    expect(started[2]).toMatchObject({ mode: 'review', resume: 'c-s2', close: ['s2'], file: page });
    expect(started[2].prompt).toContain('bea');
    expect(started[2].prompt).toContain('save_review_draft');
    expect((await readSidecar(page))!.review).toMatchObject({ state: 'reviewing', from: head, head: now, findings: [{ line: 4 }] });
    open.length = 0;
    // its turn ends without a report: failed
    await reviews.sessionChanged({ id: 's3', state: 'finished', cwd: e.folder } as SessionSummary);
    expect(reviews.ofPR(pr.url)?.state).toBe('failed');

    // the PR leaves the board: with a conversation open it waits, then it goes (its folder is the Review room's)
    open.push({ id: 's3', state: 'idle', cwd: e.folder } as SessionSummary);
    await reviews.follow([]);
    expect(reviews.ofPR(pr.url)).toBeDefined();
    open.length = 0;
    await reviews.follow([]);
    expect(reviews.ofPR(pr.url)).toBeUndefined();
    expect(existsSync(e.folder)).toBe(true);
  });

  it('drafts the GitHub review on its review page: each comment with its code, switched by the Overseer, and posts only the list they OK', async () => {
    const { room, head } = origin();
    const { reviews, started, posts, prs } = setup(room);
    const pr = prOf(head);
    prs.push(pr, { ...prOf(head), number: 2, url: 'https://github.com/acme/web/pull/2', branch: 'next', base: pr.branch, title: 'Next' });
    await reviews.start(pr);
    const e = started[0];
    await reviews.report(e.file, 's1', []);
    await reviews.draft('s1', 'my notes');
    expect(started[1].prompt).toContain('save_review_draft');
    expect(reviews.draftServer('/elsewhere', async () => true)).toBeUndefined();
    expect(reviews.draftServer(e.folder, async () => true)).toBeDefined();
    expect(reviews.pendingDraft(e.folder)).toBe(false);

    const saved = await reviews.saveDraft(e.folder, { event: 'REQUEST_CHANGES', body: 'Two things.', questions: ['Is <b>c</b> meant?'], comments: [
      { file: 'a.ts', line: 3, start_line: 2, body: 'c should be <script>3</script>' }, { file: 'a.ts', line: 1, body: 'Fine' }, { file: 'nope.ts', line: 9, body: 'Ghost' }] });
    const page = reviews.pageOf(pr.url)!;
    expect(saved).toContain(page);
    expect(reviews.pendingDraft(e.folder)).toBe(true);
    const html = readFileSync(page, 'utf8');
    // the code it points at, the reviewer's text escaped, the series, the question
    expect(html).toContain('const c = 4;');
    expect(html).toContain('c should be &lt;script&gt;3&lt;/script&gt;');
    expect(html).not.toContain('<b>c</b>');
    expect(html).toContain('acme/web#2');
    // a line outside the diff starts «kept here»
    const ids = () => (reviews as any).list_[pr.url].draft.comments.map((c: any) => [c.file, c.post, !!c.outside]);
    expect(ids()).toEqual([['a.ts', true, false], ['a.ts', true, false], ['nope.ts', false, true]]);

    // the Overseer keeps one here and answers the question; the answers go to its conversation once
    const draft = (reviews as any).list_[pr.url].draft;
    await reviews.act(page, 'toggle', draft.comments[1].id, false);
    await reviews.act(page, 'answer', draft.questions[0].id, 'Yes');
    const answers = (await reviews.act(page, 'send', undefined, undefined)).send!;
    expect(answers).toMatchObject({ sessionId: 's2', text: `${page}\n\n1. Is <b>c</b> meant?\n→ Yes` });
    expect((await reviews.act(page, 'send', undefined, undefined)).send).toBeUndefined();

    expect((await reviews.act(page, 'ask', undefined, undefined)).send).toEqual({ sessionId: 's2', text: t('reviews.page.postNow') });

    // the OK names the exact list; a no posts nothing, a yes posts only it
    const asked: any[] = [];
    expect(await reviews.postDraft(e.folder, async (title, input) => { asked.push({ title, input }); return false; })).not.toMatch(/github\.com/);
    expect(posts).toHaveLength(0);
    expect(asked[0].input.find((x: any) => x.type === 'code').text).toBe('a.ts:2-3 — c should be <script>3</script>');
    expect(await reviews.postDraft(e.folder, async () => true)).toContain('pullrequestreview-1');
    expect(posts).toEqual([{ repo: 'acme/web', number: 1, payload: { commit_id: head, body: 'Two things.', event: 'REQUEST_CHANGES',
      comments: [{ path: 'a.ts', line: 3, start_line: 2, side: 'RIGHT', start_side: 'RIGHT', body: 'c should be <script>3</script>' }] } }]);
    expect(reviews.ofPR(pr.url)?.state).toBe('sent');
    expect(reviews.pendingDraft(e.folder)).toBe(false);
    expect(await reviews.postDraft(e.folder, async () => true)).not.toContain('pullrequestreview');
    expect(posts).toHaveLength(1);
  });

  it('«💬 open conversation»: the review\'s open conversation, else the last one in its folder to resume, else none', async () => {
    const { room, head } = origin();
    const { reviews, started, open, closed, history } = setup(room);
    const pr = prOf(head);
    expect(await reviews.conversation({ url: pr.url })).toEqual({});
    await reviews.start(pr);
    const e = started[0], folder = e.folder;
    await reviews.report(e.file, 's1', []);
    expect(reviews.ofPR(pr.url)?.conversation).toBe(true);
    // open: its own, by its PR or either of its pages
    expect(await reviews.conversation({ url: pr.url })).toEqual({ folder, sessionId: 's1' });
    expect(await reviews.conversation({ file: e.file })).toEqual({ folder, sessionId: 's1' });
    // closed: the last one in its folder, to resume with its history; another opened there by hand, that one
    closed.add('s1');
    expect(await reviews.conversation({ url: pr.url })).toEqual({ folder, resume: { claudeId: 'c-plain', title: 'Plain', modified: 1, cwd: folder } });
    open.push({ id: 'hand', state: 'finished', cwd: folder } as SessionSummary);
    expect(await reviews.conversation({ url: pr.url })).toEqual({ folder, sessionId: 'hand' });
    open.length = 0;
    // none in its folder's history: its own by its id
    history.last = undefined;
    expect(await reviews.conversation({ url: pr.url })).toMatchObject({ folder, resume: { claudeId: 'c-s1', cwd: folder } });
    // a review without an AI review, by its folder; nothing at all: none
    expect(await reviews.conversation({ url: 'https://github.com/acme/web/pull/9', folder: '/r/web-9' })).toEqual({});
    history.last = { claudeId: 'c-9', title: 'Nine', modified: 2, cwd: '/r/web-9' };
    expect(await reviews.conversation({ url: 'https://github.com/acme/web/pull/9', folder: '/r/web-9' })).toEqual({ folder: '/r/web-9', resume: history.last });
    expect(await reviews.conversation({})).toEqual({});
    // by its review page (the page window's button, server/pageConversation.ts)
    closed.delete('s1');
    await reviews.saveDraft(folder, { event: 'COMMENT', body: 'Ok', comments: [] }, true);
    const page = reviews.pageOf(pr.url)!;
    expect(await reviews.conversation({ file: page })).toEqual({ folder, sessionId: 's1' });
  });

  it('only the first notes carry the drafting brief: after a new pass, the Overseer\'s notes go as they are', async () => {
    const { room, head } = origin();
    const { reviews, started } = setup(room);
    await reviews.start(prOf(head));
    await reviews.report(started[0].file, 's1', []);
    await reviews.draft('s1', 'my notes');
    expect(started[1].prompt).toContain('save_review_draft');
    // back to waiting (a new pass reported), its next notes: nothing but them
    await (reviews as any).setState((reviews as any).list_[prOf(head).url], 'reviewing');
    await reviews.report(started[0].file, 's2', []);
    await reviews.draft('s2', 'more notes');
    expect(started[2].prompt).toBe('more notes');
  });

  it('its read-only pass writes the review page itself (save_review_draft alone, even with no comments) and still reports and waits for the Overseer', async () => {
    const { room, head } = origin();
    const { reviews, started } = setup(room);
    const pr = prOf(head);
    await reviews.start(pr);
    const e = started[0];
    // the read-only pass gets save_review_draft and nothing that posts
    const tools = Object.keys((reviews.draftServer(e.folder) as any).instance._registeredTools);
    expect(tools).toEqual(['save_review_draft']);
    expect(Object.keys((reviews.draftServer(e.folder, async () => true) as any).instance._registeredTools)).toContain('post_review');
    const saved = await reviews.saveDraft(e.folder, { event: 'APPROVE', body: 'Looks good.', comments: [] }, true);
    const file = reviews.pageOf(pr.url)!;
    expect(saved).toContain(file);
    expect(saved).toContain('report_findings');
    expect(readFileSync(file, 'utf8')).toContain('Looks good.');
    expect(reviews.ofPR(pr.url)?.state).toBe('reviewing');
    await reviews.report(e.file, 's1', []);
    expect(reviews.ofPR(pr.url)?.state).toBe('waiting');
    // saved again from that pass after its report: it still waits for the Overseer's notes
    await reviews.saveDraft(e.folder, { event: 'COMMENT', body: 'No comments.', comments: [] }, true);
    expect(reviews.ofPR(pr.url)?.state).toBe('waiting');
    expect(reviews.catches('s1')).toBe(true);
  });

  it('a plain review drafts on its review page with the same tools: the board shows it, it posts only after the OK, and an AI review keeps it', async () => {
    const { room, head } = origin();
    const { reviews, ctx, plain, posts, started } = setup(room);
    const pr = prOf(head);
    const folder = await ctx.prepare(pr);   // the Review room's plain review: its copy, no AI review
    expect(reviews.draftServer(folder, async () => true)).toBeUndefined();
    expect(await reviews.saveDraft(folder, { event: 'COMMENT', body: 'x', comments: [] })).toBe(t('reviews.page.notAReview'));
    plain.push({ pr, folder });
    expect(Object.keys((reviews.draftServer(folder, async () => true) as any).instance._registeredTools)).toEqual(['save_review_draft', 'post_review']);
    expect(reviews.pendingDraft(folder)).toBe(false);
    const saved = await reviews.saveDraft(folder, { event: 'COMMENT', body: 'One thing.', questions: ['Why 3?'], comments: [{ file: 'a.ts', line: 2, body: 'b changed' }] });
    const page = reviews.pageOf(pr.url)!;
    expect(saved).toContain(page);
    expect(reviews.ofPR(pr.url)).toBeUndefined();   // no AI review on its card, only its page
    const html = readFileSync(page, 'utf8');
    expect(html).toContain('const b = 3;');
    expect(html).not.toContain('data-act="open"');   // «💬 open conversation» is the page window's (Browsers.tsx)
    expect(await reviews.conversation({ file: page })).toEqual({ folder, resume: { claudeId: 'c-plain', title: 'Plain', modified: 1, cwd: folder } });
    // nothing posts but its list, after the OK
    expect(reviews.pendingDraft(folder)).toBe(true);
    expect(await reviews.postDraft(folder, async () => false)).toBe(t('server.reviewPostDenied'));
    expect(posts).toHaveLength(0);
    expect(await reviews.postDraft(folder, async () => true)).toContain('pullrequestreview-1');
    expect(posts[0].payload).toMatchObject({ commit_id: head, event: 'COMMENT', comments: [{ path: 'a.ts', line: 2 }] });
    // an AI review asked for later works in the same review and keeps its page
    await reviews.start(pr);
    expect(started[0]).toMatchObject({ mode: 'review', folder });
    expect(reviews.ofPR(pr.url)?.state).toBe('reviewing');
    expect(reviews.pageOf(pr.url)).toBe(page);
  });

  it('an unsent draft stays while its review does: not with its folder removed by hand nor its PR off the board; a new draft after posting is unsent again', async () => {
    const { room, head } = origin();
    const { reviews, ctx, plain, prs } = setup(room);
    const pr = prOf(head);
    const folder = await ctx.prepare(pr);
    plain.push({ pr, folder }); prs.push(pr);
    await reviews.saveDraft(folder, { event: 'COMMENT', body: 'One thing.', comments: [] });
    const page = reviews.pageOf(pr.url)!;
    expect(reviews.unsent(pr.url)).toBe(true);
    rmSync(folder, { recursive: true, force: true });
    await reviews.follow(prs);
    await reviews.follow([]);
    expect([reviews.unsent(pr.url), existsSync(page)]).toEqual([true, true]);
    plain.length = 0;   // its review retired (the Overseer said so): the page goes with it
    await reviews.follow([]);
    expect([reviews.unsent(pr.url), existsSync(page)]).toEqual([false, false]);
    // posted, then drafted again: unsent
    const again = await ctx.prepare(pr);
    plain.push({ pr, folder: again });
    await reviews.saveDraft(again, { event: 'COMMENT', body: 'x', comments: [] });
    await reviews.postDraft(again, async () => true);
    expect(reviews.unsent(pr.url)).toBe(false);
    await reviews.saveDraft(again, { event: 'COMMENT', body: 'y', comments: [] });
    expect(reviews.unsent(pr.url)).toBe(true);
  });

  it('stacked PRs of one task: each page\'s notes go to its own PR\'s review conversation, never the other\'s', async () => {
    const { room, head, g } = origin();
    g('update-ref', 'refs/pull/2/head', head);
    const { reviews, ctx, plain, open } = setup(room);
    const a = prOf(head), b = { ...prOf(head), number: 2, url: 'https://github.com/acme/web/pull/2', title: 'PROJ-7 the thing, 2/2' };
    const folders = [await ctx.prepare(a), await ctx.prepare(b)];
    plain.push({ pr: a, folder: folders[0] }, { pr: b, folder: folders[1] });
    for (const f of folders) await reviews.saveDraft(f, { event: 'COMMENT', body: 'Ok', comments: [] });
    expect(reviews.owner(reviews.pageOf(a.url))).toBeUndefined();   // no conversation open: none, not the other's
    open.push({ id: 'conv-b', state: 'finished', cwd: folders[1] } as SessionSummary, { id: 'conv-a', state: 'finished', cwd: folders[0] } as SessionSummary);
    expect(reviews.owner(reviews.pageOf(a.url))).toBe('conv-a');
    expect(reviews.owner(reviews.pageOf(b.url))).toBe('conv-b');
    expect(reviews.owner('/elsewhere/page.html')).toBeUndefined();
  });

  it('a plain review of a repo with no room (a plain folder, reviewed from the diff): its page at the PR\'s head, each comment\'s lines read from GitHub', async () => {
    const { reviews, ctx, plain, root, posts } = setup(mkdtempSync(path.join(os.tmpdir(), 'no-room-')));
    const head = 'abc123def4567890';
    const pr = { ...prOf(head), repo: 'acme/other', url: 'https://github.com/acme/other/pull/1' };
    const folder = path.join(root, 'other-1');
    mkdirSync(folder, { recursive: true });
    plain.push({ pr, folder });
    const asked: string[] = [];
    ctx.readAt = async (repo, h, file) => { asked.push(`${repo}@${h}:${file}`); if (file !== 'x.ts') throw new Error('404'); return 'one\ntwo\nthree\n'; };
    ctx.diffAt = async (repo, base, h) => `diff --git a/x.ts b/x.ts\n--- a/x.ts\n+++ b/x.ts\n@@ -1,1 +1,2 @@\n one\n+two\n`;
    const saved = await reviews.saveDraft(folder, { event: 'APPROVE', body: 'Fine.', notes: ['I checked the callers.', ' '], comments: [
      { file: path.join(folder, 'x.ts'), line: 2, body: 'nit' }, { file: './x.ts', line: 3, body: 'past the diff' }, { file: 'gone.ts', line: 1, body: 'no file' }] });
    const page = reviews.pageOf(pr.url)!;
    expect(saved).toContain(page);
    // the reviewer is told what to fix: outside the diff, or a file it can't read
    expect(saved).toContain('x.ts:3: ' + t('reviews.page.outsideShort'));
    expect(saved).toContain('gone.ts:1: ' + t('reviews.page.unread.file'));
    expect(asked).toEqual([`acme/other@${head}:x.ts`, `acme/other@${head}:gone.ts`]);
    const d = (reviews as any).list_[pr.url].draft;
    expect(d.comments.map((c: any) => [c.file, c.post, !!c.outside, c.unread])).toEqual([['x.ts', true, false, undefined], ['x.ts', false, true, undefined], ['gone.ts', false, true, 'file']]);
    expect(d.notes).toEqual(['I checked the callers.']);
    const html = readFileSync(page, 'utf8');
    expect(html).toContain('abc123def456');
    expect(html).toContain('<i>2</i>two');
    expect(html).toContain(t('reviews.page.notes', { n: 1 }));
    expect(html).toContain('I checked the callers.');
    // notes are never posted
    expect(await reviews.postDraft(folder, async () => true)).toContain('pullrequestreview-1');
    expect(posts[0].payload.comments).toHaveLength(1);
    expect(JSON.stringify(posts)).not.toContain('callers');
  });

  it('tells its conversation of new commits once per head: not again for the same head, after a restart, a stale entry or a bad read', async () => {
    const { o, g, room, head } = origin();
    const data = mkdtempSync(path.join(os.tmpdir(), 'pr-ai-'));
    const a = setupIn(data, room);
    await a.reviews.start(prOf(head));
    const folder = a.started[0].folder;
    await a.reviews.report(a.started[0].file, 's1', []);
    // the same head, round after round (and two rounds at once): nothing
    await Promise.all([a.reviews.follow([prOf(head)]), a.reviews.follow([prOf(head)])]);
    await a.reviews.follow([prOf(head)]);
    expect(a.started).toHaveLength(1);
    // a new head: told once, however many rounds (two at once included) see it
    g('checkout', '-q', 'PROJ-7-thing');
    writeFileSync(path.join(o, 'b.ts'), 'export const b = 1;\n'); g('add', '.'); g('commit', '-qm', 'more');
    g('update-ref', 'refs/pull/1/head', 'HEAD');
    const now = g('rev-parse', 'HEAD');
    await move(room, folder, now);
    await Promise.all([a.reviews.follow([prOf(now)]), a.reviews.follow([prOf(now)])]);
    await a.reviews.report(a.started[1].file, 's2', []);
    await a.reviews.follow([prOf(now)]);
    expect(a.started).toHaveLength(2);
    expect(a.started[1].prompt).toContain(now.slice(0, 12));
    // a restart with the same head: none
    const b = setupIn(data, room);
    await b.reviews.follow([prOf(now)]);
    expect(b.started).toHaveLength(0);
    // a restart that reads an older head than its page's: the page already has this one, so none either
    const file = path.join(data, 'pr-ai-reviews.json');
    writeFileSync(file, readFileSync(file, 'utf8').replace(now, head));
    const c = setupIn(data, room);
    await c.reviews.follow([prOf(now)]);
    await c.reviews.follow([prOf(now)]);
    expect(c.started).toHaveLength(0);
    // a read of the copy that comes back empty or odd is no new commit
    const d = setupIn(data, room);
    d.ctx.git = async (cwd, args) => (args[0] === 'rev-parse' ? '' : git(cwd, args));
    await d.reviews.follow([prOf(now)]);
    d.ctx.git = async (cwd, args) => (args[0] === 'rev-parse' ? now.slice(0, 12) + '\n' : git(cwd, args));
    await d.reviews.follow([prOf(now)]);
    expect(d.started).toHaveLength(0);
  });
  it('waits while the review conversation works; a repo with no room has no AI review; a restart fails the one running', async () => {
    const { room, head } = origin();
    const { reviews, open, root, started } = setup(room);
    await expect(reviews.start({ ...prOf(head), repo: 'acme/other' })).rejects.toThrow();
    open.push({ id: 'plain', state: 'working', cwd: path.join(root, 'web-1') } as SessionSummary);
    await expect(reviews.start(prOf(head))).rejects.toThrow(/working|trabajando/);
    expect(started).toHaveLength(0);
    open.length = 0;
    await reviews.start(prOf(head));
    await reviews.restarted();
    expect(reviews.ofPR(prOf(head).url)?.state).toBe('failed');
  });

  it('a copy of its own from before (`ai-<repo>-<n>`) is retired, and «AI review» starts over in the review\'s', async () => {
    const { room, head } = origin();
    const data = mkdtempSync(path.join(os.tmpdir(), 'pr-ai-old-'));
    const old = path.join(data, 'review', 'ai-web-1');
    mkdirSync(path.dirname(old), { recursive: true });
    execFileSync('git', ['-C', room, 'fetch', '-q', 'origin', 'pull/1/head']);
    execFileSync('git', ['-C', room, 'worktree', 'add', '-q', '--detach', old, head]);
    const pr = prOf(head);
    writeFileSync(path.join(data, 'pr-ai-reviews.json'), JSON.stringify({ reviews: { [pr.url]: { pr, branch: pr.branch, base: 'main', roomId: 'web', author: 'h1', folder: old, file: '', head, state: 'waiting', findings: 1, sessionId: 'x', claudeId: 'c-old' } } }));
    const { reviews, started } = setupIn(data, room);
    expect(reviews.waiting(old)).toBe(true);
    await reviews.start(pr);
    expect(existsSync(old)).toBe(false);
    expect(started[0]).toMatchObject({ mode: 'review', resume: 'c-plain', folder: path.join(data, 'review', 'web-1') });
    expect(started[0].prompt).toContain('Do the thing');
  });

  it('a copy of its own from before goes on the next round once no conversation is open in it', async () => {
    const { room, head } = origin();
    const data = mkdtempSync(path.join(os.tmpdir(), 'pr-ai-old-'));
    const old = path.join(data, 'review', 'ai-web-1');
    mkdirSync(path.dirname(old), { recursive: true });
    execFileSync('git', ['-C', room, 'fetch', '-q', 'origin', 'pull/1/head']);
    execFileSync('git', ['-C', room, 'worktree', 'add', '-q', '--detach', old, head]);
    const pr = prOf(head);
    writeFileSync(path.join(data, 'pr-ai-reviews.json'), JSON.stringify({ reviews: { [pr.url]: { pr, branch: pr.branch, base: 'main', roomId: 'web', author: 'h1', folder: old, file: '', head, state: 'sent', findings: 0 } } }));
    const { reviews, open } = setupIn(data, room);
    open.push({ id: 'o', state: 'idle', cwd: old } as SessionSummary);
    await reviews.follow([pr]);
    expect(existsSync(old)).toBe(true);
    open.length = 0;
    await reviews.follow([pr]);
    expect(existsSync(old)).toBe(false);
    expect(reviews.ofPR(pr.url)).toBeUndefined();
  });
});
