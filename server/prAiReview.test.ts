// The AI review of someone else's PR (prAiReview.ts), with a real origin that has `pull/1/head`: its own worktree and
// page, a read-only review that then waits for the Overseer, their notes resuming the same conversation to draft, a
// posted review that sends it, the author's new commits reviewed in that same conversation, and the PR leaving
import { describe, expect, it } from 'vitest';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildCompare, readSidecar } from './compare.ts';
import { PRAiReviews, type CtxPRAiReview } from './prAiReview.ts';
import type { SessionSummary } from '../shared/protocol.ts';
import type { ReviewPR } from '../shared/reviews.ts';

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

function setup(room: string) {
  const data = mkdtempSync(path.join(os.tmpdir(), 'pr-ai-'));
  const pages = path.join(data, 'compares'), root = path.join(data, 'review');
  const started: Parameters<CtxPRAiReview['start']>[0][] = [], notices: string[] = [];
  const open: SessionSummary[] = [];
  const ctx: CtxPRAiReview = {
    root: () => root, git, room: repo => (repo === 'acme/web' ? { id: 'web', path: room, author: 'h1' } : undefined),
    build: async (w, o) => (await buildCompare(w, { ...o, uncommitted: false }, pages)).file,
    jira: async () => ({ title: 'Do the thing', description: 'desc' }),
    start: async o => { started.push(o); return 's' + started.length; },
    session: id => ({ id, dwellerId: 'h1', roomId: 'review', claudeId: 'c-' + id, cwd: root, state: 'finished', unread: false, title: '' } as SessionSummary),
    sessions: () => open, changed: () => {}, notice: text => { notices.push(text); },
  };
  return { reviews: new PRAiReviews(data, ctx), started, notices, open, root };
}

describe('AI review of a PR', { timeout: 90_000 }, () => {
  it('reviews in its own worktree, waits for the Overseer, drafts with their notes, and reviews new commits in the same conversation', async () => {
    const { o, g, room, head } = origin();
    const { reviews, started, notices, open, root } = setup(room);
    const pr = prOf(head);
    await reviews.start(pr);
    const e = started[0];
    expect(e).toMatchObject({ mode: 'review', author: 'h1', resume: undefined });
    expect(path.dirname(e.folder)).toBe(root);
    expect(execFileSync('git', ['-C', e.folder, 'rev-parse', 'HEAD']).toString().trim()).toBe(head);
    expect(e.prompt).toContain('acme/web');
    expect(e.prompt).toContain('Do the thing');
    const page = e.file;
    expect((await readSidecar(page))).toMatchObject({ pr: { number: 1, author: 'bea' }, review: { state: 'reviewing', sessionId: 's1' } });
    expect(reviews.holograms()).toHaveLength(1);

    // its report: waiting for the Overseer, with the hologram marked; nobody else can report
    expect(await reviews.report(page, 'other', [])).not.toMatch(/1/);
    await reviews.report(page, 's1', [{ file: 'a.ts', line: 3, severity: 'high', summary: 'c is wrong', scenario: 'x → y' }]);
    expect(reviews.ofPR(pr.url)).toMatchObject({ state: 'waiting', findings: 1, page });
    expect(reviews.holograms()[0].waiting).toBe(true);
    expect(notices).toHaveLength(1);

    // the Overseer's notes resume that conversation to draft (not read-only)
    expect(reviews.catches('s1')).toBe(true);
    await reviews.draft('s1', 'my notes');
    expect(started[1]).toMatchObject({ mode: 'draft', resume: 'c-s1', close: 's1', folder: e.folder });
    expect(started[1].prompt).toContain('my notes');
    expect(reviews.ofPR(pr.url)?.state).toBe('drafting');
    expect(reviews.catches('s2')).toBe(false);   // open and drafting: messages go to it as they are
    // a comment doesn't send it; a review does
    await reviews.posted('s2', 'gh pr comment 1 -b hi');
    expect(reviews.ofPR(pr.url)?.state).toBe('drafting');
    await reviews.posted('s2', 'gh pr review 1 --approve');
    expect(reviews.ofPR(pr.url)?.state).toBe('sent');
    expect(reviews.holograms()).toHaveLength(0);   // nothing working nor waiting: hidden

    // the author pushes: the same conversation reviews only the new commits, read-only again, its findings kept
    g('checkout', '-q', 'PROJ-7-thing');
    writeFileSync(path.join(o, 'a.ts'), '// top\nconst a = 1;\nconst b = 3;\nconst c = 4;\n'); g('commit', '-qam', 'more');
    g('update-ref', 'refs/pull/1/head', 'HEAD');
    const now = g('rev-parse', 'HEAD');
    await reviews.follow([prOf(now)]);
    expect(started[2]).toMatchObject({ mode: 'review', resume: 'c-s1', close: 's2', file: page });
    expect(started[2].prompt).toContain('bea');
    expect(execFileSync('git', ['-C', e.folder, 'rev-parse', 'HEAD']).toString().trim()).toBe(now);
    expect((await readSidecar(page))!.review).toMatchObject({ state: 'reviewing', from: head, head: now, findings: [{ line: 4 }] });
    // its turn ends without a report: failed
    await reviews.sessionChanged({ id: 's3', state: 'finished', cwd: e.folder } as SessionSummary);
    expect(reviews.ofPR(pr.url)?.state).toBe('failed');

    // the PR leaves the board: with a conversation open it waits, then its worktree goes
    open.push({ id: 's3', state: 'idle', cwd: e.folder } as SessionSummary);
    await reviews.follow([]);
    expect(existsSync(e.folder)).toBe(true);
    open.length = 0;
    await reviews.follow([]);
    expect(existsSync(e.folder)).toBe(false);
    expect(reviews.ofPR(pr.url)).toBeUndefined();
  });

  it('a repo with no room has no AI review; a restart fails the one running', async () => {
    const { room, head } = origin();
    const { reviews } = setup(room);
    await expect(reviews.start({ ...prOf(head), repo: 'acme/other' })).rejects.toThrow();
    await reviews.start(prOf(head));
    await reviews.restarted();
    expect(reviews.ofPR(prOf(head).url)?.state).toBe('failed');
  });
});
