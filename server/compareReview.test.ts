// The compare pages' reviewers (compareReview.ts), with a real repo: one per repo room, one review at a time, its own
// copy at the page's head, findings into the sidecar and following the code, only the new commits the next time
import { describe, expect, it } from 'vitest';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildCompare, readSidecar } from './compare.ts';
import { CompareReviewer, type CtxCompareReview } from './compareReview.ts';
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

function setup(rooms = ['r1']) {
  const data = mkdtempSync(path.join(os.tmpdir(), 'revisor-datos-'));
  const pages = path.join(data, 'compares'), root = path.join(data, 'review');
  const started: { file: string; prompt: string; previous?: string; folder: string }[] = [], done: number[] = [];
  const hooks: { closing?: (previous: string) => Promise<void> } = {};   // the previous conversation's close, while the next starts
  const ctx: CtxCompareReview = {
    root: () => root, git, roomOf: () => ({ id: 'r1', author: 'h1' }), rooms: () => rooms, jira: async () => ({ title: 'Do the thing', description: 'desc' }),
    start: async (r, file, prompt, previous) => { if (previous) await hooks.closing?.(previous); started.push({ file, prompt, previous, folder: r.folder }); return 's' + started.length; },
    changed: () => {}, done: (_f, _b, n) => { done.push(n); },
  };
  return { reviewer: new CompareReviewer(data, ctx, pages), pages, root, started, done, hooks };
}

describe('compare reviewers', { timeout: 90_000 }, () => {
  it('reviews a page in its room reviewer copy, saves the findings, and only the new commits the next time', async () => {
    const { d, g } = repo();
    const { reviewer, pages, root, started, done } = setup();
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

    // a new commit above the finding: the page made again moves it down, and the next review is only the new commit
    writeFileSync(path.join(d, 'a.ts'), '// top\nconst a = 1;\nconst b = 3;\nconst c = 4;\n'); g('commit', '-qam', 'more');
    await buildCompare(d, { base: 'main' }, pages);
    r = (await readSidecar(page))!.review!;
    expect(r.findings[0].line).toBe(4);
    await reviewer.start(page);
    await until(async () => (await readSidecar(page))?.review?.sessionId === 's2');
    expect(started[1].previous).toBe('s1');   // a new conversation, the previous one closed
    expect(started[1].folder).toBe(folder);   // the same copy
    expect((await readSidecar(page))!.review!).toMatchObject({ state: 'reviewing', from: head, findings: [{ line: 4 }] });
    // its turn ends without a report: failed
    await reviewer.ended('s2');
    expect((await readSidecar(page))!.review!.state).toBe('failed');
  });

  it("a reviewer from before (a worktree of the room) is made again as a copy; a gone room's leaves the room's .git untouched", async () => {
    const { d, g } = repo();
    const rooms = ['r1'];
    const { reviewer, pages, root, started } = setup(rooms);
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
    await again.ended('s1');
    const refs = g('for-each-ref'), list = g('worktree', 'list', '--porcelain');
    rooms.length = 0;
    await again.prune();
    expect(existsSync(folder)).toBe(false);
    expect([g('for-each-ref'), g('worktree', 'list', '--porcelain'), g('status', '--porcelain')]).toEqual([refs, list, '']);
  });

  it("a reviewer whose page's worktree is gone (its task finished) leaves with its copy; one with a live task stays", async () => {
    const a = repo(), other = a.d + '-PROJ-2';
    a.g('worktree', 'add', '-q', '-b', 'PROJ-2-other', other);
    const { reviewer, pages, started } = setup();
    const page = (await buildCompare(other, { base: 'main' }, pages)).file;
    await reviewer.start(page);
    await until(async () => (await readSidecar(page))?.review?.sessionId === 's1');
    const folder = started[0].folder;
    expect(await reviewer.stale()).toEqual([]);   // reviewing now
    await reviewer.ended('s1');
    await reviewer.prune();
    expect(existsSync(folder)).toBe(true);        // its task's worktree is still there
    a.g('worktree', 'remove', '--force', other);
    expect((await reviewer.stale()).map(r => r.folder)).toEqual([folder]);
    await reviewer.prune();
    expect([existsSync(folder), reviewer.list()]).toEqual([false, []]);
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
  });

  it("doesn't free the room when the previous conversation closes while the next review starts", async () => {
    const a = repo(), other = a.d + '-PROJ-2';
    a.g('worktree', 'add', '-q', '-b', 'PROJ-2-other', other);
    const { reviewer, pages, started, hooks } = setup();
    const p1 = (await buildCompare(a.d, { base: 'main' }, pages)).file;
    const p2 = (await buildCompare(other, { base: 'main' }, pages)).file;
    await reviewer.start(p1);
    await until(async () => (await readSidecar(p1))?.review?.sessionId === 's1');
    await reviewer.report(p1, 's1', []);
    await reviewer.ended('s1');
    // reviewing p1 again closes s1, whose end arrives while s2 starts, with p2 queued: p2 waits for s2
    hooks.closing = async previous => { hooks.closing = undefined; expect((await reviewer.start(p2)).state).toBe('queued'); await reviewer.ended(previous); };
    await reviewer.start(p1);
    await until(async () => (await readSidecar(p1))?.review?.sessionId === 's2');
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
