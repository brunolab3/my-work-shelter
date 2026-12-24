// The compare pages' reviewers (compareReview.ts), with a real repo: one per repo room, one review at a time, its own
// copy at the page's head, findings into the sidecar and to the requester, retiring after each review, only the new
// commits the next time
import { describe, expect, it } from 'vitest';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildCompare, readSidecar, recordCompare } from './compare.ts';
import { CompareReviewer, inReviewerFolder, type CtxCompareReview, type Requester } from './compareReview.ts';
import { reviewerBash } from './sessions.ts';

const env = { ...process.env, GIT_AUTHOR_NAME: 'Ana', GIT_AUTHOR_EMAIL: 'ana@example.com', GIT_COMMITTER_NAME: 'Ana', GIT_COMMITTER_EMAIL: 'ana@example.com' };
function repo() {
  const d = mkdtempSync(path.join(os.tmpdir(), 'revisor-'));
  const g = (...a: string[]) => execFileSync('git', a, { cwd: d, env }).toString();
  g('init', '-q', '-b', 'main');
  writeFileSync(path.join(d, 'a.ts'), 'const a = 1;\nconst b = 2;\n'); g('add', '.'); g('commit', '-qm', 'base');
  g('checkout', '-qb', 'PROJ-1-thing');
  writeFileSync(path.join(d, 'a.ts'), 'const a = 1;\nconst b = 3;\nconst c = 4;\n'); g('add', '.'); g('commit', '-qm', 'change');
  return { d, g };
}
const git = (cwd: string, args: string[]) => new Promise<string>((ok, fail) => execFile('git', ['-C', cwd, ...args], { env }, (e, o) => (e ? fail(e) : ok(String(o)))));
const until = async (f: () => Promise<boolean>) => { for (let i = 0; i < 1000; i++) { if (await f()) return; await new Promise(r => setTimeout(r, 20)); } throw new Error('timeout'); };

function setup(rooms = ['r1'], limit?: number) {
  const data = mkdtempSync(path.join(os.tmpdir(), 'revisor-datos-'));
  const pages = path.join(data, 'compares'), root = path.join(data, 'review');
  const started: { file: string; prompt: string; folder: string }[] = [], done: number[] = [], closed: string[] = [];
  const told: { to: Requester; text: string }[] = [];
  const ctx: CtxCompareReview = {
    root: () => root, git, roomOf: () => ({ id: 'r1', author: 'h1' }), rooms: () => rooms, jira: async () => ({ title: 'Do the thing', description: 'desc' }),
    start: async (r, file, prompt) => { started.push({ file, prompt, folder: r.folder }); return 's' + started.length; },
    close: id => { closed.push(id); }, changed: () => {}, done: (_f, _b, n) => { done.push(n); }, tell: (to, text) => { told.push({ to, text }); },
  };
  // the conversation that made a page, as compare_changes records it
  const made = (file: string, claudeId: string, worktree: string) => recordCompare({ claudeId, ts: Date.now(), file, branch: 'PROJ-1-thing', head: 'x', worktree }, path.join(pages, 'history.jsonl'));
  return { reviewer: new CompareReviewer(data, ctx, pages, path.join(pages, 'history.jsonl'), limit), pages, root, started, done, closed, told, made };
}

describe('a compare reviewer\'s folder', () => {
  it('is its copy in the Review room\'s folder, also inside it or once it is gone; never a PR review\'s copy or another folder', () => {
    expect(inReviewerFolder('/r/review', '/r/review/reviewer-b2b-spots')).toBe(true);
    expect(inReviewerFolder('/r/review', '/r/review/reviewer-b2b-spots/src')).toBe(true);
    expect(inReviewerFolder('/r/review', '/r/review/transactional-api-3825')).toBe(false);
    expect(inReviewerFolder('/r/review', '/r/review')).toBe(false);
    expect(inReviewerFolder('/r/review', '/elsewhere/reviewer-b2b-spots')).toBe(false);
  });
});

describe('compare reviewers', { timeout: 90_000 }, () => {
  it('reviews a page in its room reviewer copy, saves the findings, and only the new commits the next time', async () => {
    const { d, g } = repo();
    const { reviewer, pages, root, started, done, closed } = setup();
    const page = (await buildCompare(d, { base: 'main' }, pages)).file;
    expect((await reviewer.state(page))?.reviewable).toBe(true);
    await reviewer.start(page);
    await until(async () => (await readSidecar(page))?.review?.sessionId === 's1');
    const head = g('rev-parse', 'HEAD').trim();
    const folder = started[0].folder;
    expect(path.dirname(folder)).toBe(root);
    expect(execFileSync('git', ['-C', folder, 'rev-parse', 'HEAD']).toString().trim()).toBe(head);
    // a repository of its own: nothing of it in the room's .git
    expect(g('worktree', 'list', '--porcelain')).not.toContain(folder);
    expect(existsSync(path.join(d, '.git', 'worktrees'))).toBe(false);
    expect(started[0].prompt).toContain('PROJ-1');
    expect(started[0].prompt).toContain('Do the thing');
    // only the conversation reviewing it can report
    expect(await reviewer.report(page, 'other', [])).not.toMatch(/2/);
    await reviewer.report(page, 's1', [{ file: 'a.ts', line: 3, severity: 'high', summary: 'c is wrong', scenario: 'x → y' }]);
    expect(done).toEqual([1]);
    let r = (await readSidecar(page))!.review!;
    expect([r.state, r.reviewed, r.findings.length]).toEqual(['done', head, 1]);
    await reviewer.ended('s1');
    // retired: its conversation closed, its copy and hologram gone
    expect([existsSync(folder), reviewer.list(), closed]).toEqual([false, [], ['s1']]);

    // a new commit above the finding: the page made again moves it down, and the next review is only the new commit
    writeFileSync(path.join(d, 'a.ts'), '// top\nconst a = 1;\nconst b = 3;\nconst c = 4;\n'); g('commit', '-qam', 'more');
    await buildCompare(d, { base: 'main' }, pages);
    r = (await readSidecar(page))!.review!;
    expect(r.findings[0].line).toBe(4);
    await reviewer.start(page);
    await until(async () => (await readSidecar(page))?.review?.sessionId === 's2');
    expect(started[1].folder).toBe(folder);   // a new copy in the same place
    expect((await readSidecar(page))!.review!).toMatchObject({ state: 'reviewing', from: head, findings: [{ line: 4 }] });
    // its turn ends without a report: failed
    await reviewer.ended('s2');
    expect((await readSidecar(page))!.review!.state).toBe('failed');
    expect(existsSync(folder)).toBe(false);
  });

  it("a reviewer from before (a worktree of the room) is made again as a copy, and leaves the room's .git untouched", async () => {
    const { d, g } = repo();
    const { reviewer, pages, root, started } = setup();
    const folder = path.join(root, 'reviewer-r1');
    g('worktree', 'add', '-q', '--detach', folder, 'main');
    writeFileSync(path.join(path.dirname(root), 'compare-reviews.json'), JSON.stringify({ reviewers: { r1: { roomId: 'r1', folder, repo: path.basename(d) } } }));
    const again = new CompareReviewer(path.dirname(root), (reviewer as any).ctx, pages);
    const page = (await buildCompare(d, { base: 'main' }, pages)).file;
    await again.start(page);
    await until(async () => (await readSidecar(page))?.review?.sessionId === 's1');
    expect(started[0].folder).toBe(folder);
    expect(statSync(path.join(folder, '.git')).isDirectory()).toBe(true);
    expect(g('worktree', 'list', '--porcelain')).not.toContain(folder);
    const refs = g('for-each-ref'), list = g('worktree', 'list', '--porcelain');
    await again.ended('s1');
    expect(existsSync(folder)).toBe(false);
    expect([g('for-each-ref'), g('worktree', 'list', '--porcelain'), g('status', '--porcelain')]).toEqual([refs, list, '']);
  });

  it('hands the findings to the conversation that made the page, and says so when there are none', async () => {
    const { d } = repo();
    const { reviewer, pages, told, made } = setup();
    const page = (await buildCompare(d, { base: 'main' }, pages)).file;
    await made(page, 'c-old', d);
    await made(page, 'c-task', d);   // made again later: the newest is the requester
    await reviewer.start(page);
    await until(async () => (await readSidecar(page))?.review?.sessionId === 's1');
    await reviewer.report(page, 's1', [{ file: 'a.ts', line: 3, severity: 'high', summary: 'c is wrong', scenario: 'x → y' }, { file: 'a.ts', line: 2, severity: 'low', summary: 'b', scenario: '' }]);
    expect(told.length).toBe(1);
    expect(told[0].to).toEqual({ claudeId: 'c-task', worktree: d, branch: 'PROJ-1-thing' });
    expect(told[0].text).toContain('- [high] a.ts:3: c is wrong (x → y)');
    expect(told[0].text).toContain('- [low] a.ts:2: b');
    expect(told[0].text).toContain(`(${page})`);
    expect((await readSidecar(page))!.review!.findings.length).toBe(2);   // still on the page
    await reviewer.ended('s1');
    await reviewer.start(page);
    await until(async () => (await readSidecar(page))?.review?.sessionId === 's2');
    await reviewer.report(page, 's2', []);
    expect(told[1].text).toMatch(/found nothing|no encontró nada/);
  });

  it('tells the requester in one line when the review ends without a report or fails to start, and still cleans up', async () => {
    const { d } = repo();
    const { reviewer, pages, root, started, told, made, closed } = setup();
    const page = (await buildCompare(d, { base: 'main' }, pages)).file;
    await made(page, 'c-task', d);
    await reviewer.start(page);
    await until(async () => (await readSidecar(page))?.review?.sessionId === 's1');
    await reviewer.ended('s1', 'API error: overloaded\nmore');
    expect(told.map(x => [x.to.claudeId, x.text.split('\n').length])).toEqual([['c-task', 1]]);
    expect(told[0].text).toContain('API error: overloaded');
    expect([existsSync(started[0].folder), reviewer.list(), closed]).toEqual([false, [], ['s1']]);
    // a copy that can't be made: failed, told, nothing left behind
    (reviewer as any).ctx.git = async (cwd: string, args: string[]) => { if (args[0] === 'init') throw new Error('no copy'); return git(cwd, args); };
    await reviewer.start(page);
    await until(async () => (await readSidecar(page))?.review?.state === 'failed' && told.length === 2);
    expect(told[1].text).toContain('no copy');
    expect(reviewer.list()).toEqual([]);
    // cut by a restart: told and retired at the next start
    (reviewer as any).ctx.git = git;
    await reviewer.start(page);
    await until(async () => (await readSidecar(page))?.review?.sessionId === 's2');
    const again = new CompareReviewer(path.dirname(root), (reviewer as any).ctx, pages);
    await again.resume();
    expect([(await readSidecar(page))!.review!.state, told.length, again.list()]).toEqual(['failed', 3, []]);
    expect(existsSync(started[1].folder)).toBe(false);
  });

  it('takes one review at a time per room: the next waits queued until the first ends', async () => {
    // two tasks of the same repo room: its main copy and a worktree of another branch
    const a = repo(), other = a.d + '-PROJ-2';
    a.g('worktree', 'add', '-q', '-b', 'PROJ-2-other', other);
    const { reviewer, pages, started } = setup();
    const p1 = (await buildCompare(a.d, { base: 'main' }, pages)).file;
    const p2 = (await buildCompare(other, { base: 'main' }, pages)).file;
    expect(p2).not.toBe(p1);
    await reviewer.start(p1);
    await until(async () => started.length === 1);
    expect((await reviewer.start(p2)).state).toBe('queued');
    expect((await reviewer.state(p2))?.ahead).toBe(1);
    await new Promise(r => setTimeout(r, 50));
    expect(started.length).toBe(1);
    await reviewer.ended('s1');
    await until(async () => started.length === 2);
    expect(started[1].file).toBe(p2);
    expect(started[1].folder).toBe(started[0].folder);   // the queued page reuses the copy
  });

  it('a turn past the time limit fails, is told and frees the room; the wait counts from the click and the copy shows as preparing', async () => {
    const a = repo(), other = a.d + '-PROJ-2';
    a.g('worktree', 'add', '-q', '-b', 'PROJ-2-other', other);
    const { reviewer, pages, started, told, closed, made } = setup(['r1'], 400);
    const p1 = (await buildCompare(a.d, { base: 'main' }, pages)).file;
    const p2 = (await buildCompare(other, { base: 'main' }, pages)).file;
    await made(p1, 'c-task', a.d);
    // the checkout waits until let go: meanwhile the page is preparing
    let go!: () => void; const gate = new Promise<void>(r => { go = r; });
    (reviewer as any).ctx.git = async (cwd: string, args: string[]) => { if (args[0] === 'checkout') await gate; return git(cwd, args); };
    const asked = (await reviewer.start(p1)).queuedAt;
    await until(async () => !!(await reviewer.state(p1))?.preparing);
    go();
    await until(async () => (await readSidecar(p1))?.review?.sessionId === 's1');
    expect((await readSidecar(p1))!.review!.queuedAt).toBe(asked);
    expect((await reviewer.state(p1))?.preparing).toBeUndefined();
    await reviewer.start(p2);
    await until(async () => (await readSidecar(p1))?.review?.state === 'failed');
    expect((await readSidecar(p1))!.review!.error).toMatch(/\b0\b/);   // the minutes, rounded
    expect([told.length, closed.includes('s1')]).toEqual([1, true]);
    await until(async () => started.length === 2);
    expect(started[1].file).toBe(p2);
  });

  it('after a merge of main, the next review leaves its changes out', async () => {
    const { d, g } = repo();
    const { reviewer, pages, started } = setup();
    const page = (await buildCompare(d, { base: 'main' }, pages)).file;
    await reviewer.start(page);
    await until(async () => (await readSidecar(page))?.review?.sessionId === 's1');
    await reviewer.report(page, 's1', []);
    await reviewer.ended('s1');
    const reviewed = g('rev-parse', 'HEAD').trim();
    g('checkout', '-q', 'main'); writeFileSync(path.join(d, 'main.ts'), 'export const m = 1;\n'); g('add', '.'); g('commit', '-qm', 'main moves');
    g('checkout', '-q', 'PROJ-1-thing'); g('merge', '-q', '--no-edit', 'main');
    writeFileSync(path.join(d, 'after.ts'), 'export const z = 1;\n'); g('add', '.'); g('commit', '-qm', 'after');
    await buildCompare(d, { base: 'main' }, pages);
    await reviewer.start(page);
    await until(async () => (await readSidecar(page))?.review?.sessionId === 's2');
    const from = (await readSidecar(page))!.review!.from;
    expect(from).not.toBe(reviewed);
    expect(g('diff', '--name-only', from, 'HEAD').trim()).toBe('after.ts');
    expect(started[1].prompt).toContain(from.slice(0, 12));
  });

  it("doesn't free the room when an earlier conversation's end arrives late", async () => {
    const a = repo(), other = a.d + '-PROJ-2';
    a.g('worktree', 'add', '-q', '-b', 'PROJ-2-other', other);
    const { reviewer, pages, started } = setup();
    const p1 = (await buildCompare(a.d, { base: 'main' }, pages)).file;
    const p2 = (await buildCompare(other, { base: 'main' }, pages)).file;
    await reviewer.start(p1);
    await until(async () => (await readSidecar(p1))?.review?.sessionId === 's1');
    await reviewer.report(p1, 's1', []);
    await reviewer.ended('s1');
    await reviewer.start(p1);
    await until(async () => (await readSidecar(p1))?.review?.sessionId === 's2');
    expect((await reviewer.start(p2)).state).toBe('queued');
    await reviewer.ended('s1');   // closed earlier, its end arrives now
    await new Promise(r => setTimeout(r, 2000));   // (long enough for a review to start)
    expect([started.length, (await readSidecar(p2))?.review?.state]).toEqual([2, 'queued']);
    await reviewer.ended('s2');
    await until(async () => started.length === 3);
    expect(started[2].file).toBe(p2);
  });

  it('dismisses, restores and uses findings; leaves pages outside its folder alone', async () => {
    const { d } = repo();
    const { reviewer, pages } = setup();
    const page = (await buildCompare(d, { base: 'main' }, pages)).file;
    await reviewer.start(page);
    await until(async () => !!(await readSidecar(page))?.review?.sessionId);
    await reviewer.report(page, 's1', [{ file: 'a.ts', line: 2, severity: 'low', summary: 'b', scenario: '' }]);
    const id = (await readSidecar(page))!.review!.findings[0].id;
    expect((await reviewer.mark(page, id, 'dismissed'))!.findings[0].dismissed).toBe(true);
    expect((await reviewer.mark(page, id, 'restored'))!.findings[0].dismissed).toBeUndefined();
    expect((await reviewer.mark(page, id, 'used'))!.findings[0].used).toBe(true);
    expect(await reviewer.state('/etc/passwd')).toBeNull();
    await expect(reviewer.start('/tmp/x.html')).rejects.toThrow();
    expect(existsSync(page)).toBe(true);
  });

  it("lets the reviewer run git's read commands only", () => {
    for (const ok of ['git diff abc def', 'git log --oneline a..b', 'git show HEAD:a.ts', 'git -C /x blame a.ts']) expect(reviewerBash(ok)).toEqual({});
    for (const no of ['git push', 'rm -rf .', 'git diff a; rm x', 'git log > f', 'git diff --output=f', 'git checkout main', 'git show $(whoami)'])
      expect(reviewerBash(no)).toHaveProperty('hookSpecificOutput.permissionDecision', 'deny');
  });
});
