import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { taskPages, taskFolders, archiveTaskPages, excludeTmp } from './taskPages.ts';
import { taskAnnex } from './annex.ts';

const put = (f: string, text = 'x') => { mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, text); };

describe('a task\'s pages on disk', () => {
  it('its worktrees\' tmp/ plans, reports and loose pages, the repo\'s plans/ naming the key and its folders; never logs, shots, scratch nor compares', async () => {
    const d = mkdtempSync(path.join(os.tmpdir(), 'task-pages-'));
    const a = path.join(d, 'fever2', '.claude', 'worktrees', 'B2BI-1-x'), b = path.join(d, 'web', '.claude', 'worktrees', 'B2BI-1-y'), f = path.join(d, 'plans');
    for (const r of ['tmp/old-plan.md', 'tmp/plans/spec.md', 'tmp/plans/deep/x.html', 'tmp/reports/inv.md', 'tmp/logs/jest.md', 'tmp/shots/a.html', 'tmp/scratch/n.md',
      'tmp/compare-B2BI-1.html', 'tmp/gate.log', 'plans/B2BI-1/spec.md', 'plans/B2BI-1_notes.md', 'plans/B2BI-2_other.md', 'docs/readme.md']) put(path.join(a, r));
    put(path.join(b, 'tmp/reports/web.md'));
    put(path.join(f, 'B2BI-1', 'plan.md')); put(path.join(f, 'archivo', 'B2BI-1', 'old.md')); put(path.join(f, 'B2BI-2', 'no.md'));
    const l = Object.keys(await taskPages('B2BI-1', [a, b], [path.join(f, 'B2BI-1'), path.join(f, 'archivo', 'B2BI-1')])).map(p => path.relative(d, p)).sort();
    expect(l).toEqual([
      'fever2/.claude/worktrees/B2BI-1-x/plans/B2BI-1/spec.md', 'fever2/.claude/worktrees/B2BI-1-x/plans/B2BI-1_notes.md',
      'fever2/.claude/worktrees/B2BI-1-x/tmp/old-plan.md', 'fever2/.claude/worktrees/B2BI-1-x/tmp/plans/deep/x.html',
      'fever2/.claude/worktrees/B2BI-1-x/tmp/plans/spec.md', 'fever2/.claude/worktrees/B2BI-1-x/tmp/reports/inv.md',
      'plans/B2BI-1/plan.md', 'plans/archivo/B2BI-1/old.md',
      'web/.claude/worktrees/B2BI-1-y/tmp/reports/web.md',
    ]);
  });

  it('where the annex sends plans and reports: tmp/, the repo\'s own plans/, or the room\'s plans folder', () => {
    const d = mkdtempSync(path.join(os.tmpdir(), 'task-folders-')), w = path.join(d, 'w');
    mkdirSync(w);
    expect(taskFolders(w, 'ABC-1')).toEqual({ plans: path.join(w, 'tmp/plans'), reports: path.join(w, 'tmp/reports'), tmp: path.join(w, 'tmp') });
    expect(taskFolders(w, 'ABC-1', '/p')).toEqual({ plans: '/p/ABC-1', reports: '/p/ABC-1', tmp: path.join(w, 'tmp') });
    mkdirSync(path.join(w, 'plans'));
    expect(taskFolders(w, 'ABC-1').plans).toBe(path.join(w, 'plans', 'ABC-1'));
    const line = taskAnnex(taskFolders('/Users/someone/Fever/a-long-repo-name/.claude/worktrees/B2BI-16709-multi-day-pass', 'B2BI-16709'));
    expect(line).toBe("Write this task's plans in tmp/plans/ and its reports in tmp/reports/; logs, screenshots and scratch in tmp/logs, tmp/shots and tmp/scratch.");
    expect(taskAnnex(taskFolders('/w', 'K-1', '/Users/someone/.claude/projects/-Users-someone--work-shelter-public/plans'))).toContain('plans in /Users/someone/.claude/projects/-Users-someone--work-shelter-public/plans/K-1/ and');
  });

  it('on removal, plans, reports and loose pages are kept in the archive and the plans folder\'s own moves there; logs are not', async () => {
    const d = mkdtempSync(path.join(os.tmpdir(), 'task-archive-')), w = path.join(d, 'w'), own = path.join(d, 'plans', 'K-1'), arch = path.join(d, 'plans', 'archivo', 'K-1');
    for (const r of ['tmp/a.md', 'tmp/plans/p.md', 'tmp/reports/r.html', 'tmp/logs/l.md', 'tmp/compare-x.html']) put(path.join(w, r));
    put(path.join(own, 'plan.md')); put(path.join(arch, 'p.md'), 'older');
    expect(await archiveTaskPages(w, arch, own)).toBe(4);
    expect(existsSync(path.join(arch, 'a.md')) && existsSync(path.join(arch, 'r.html')) && existsSync(path.join(arch, 'plan.md'))).toBe(true);
    expect(readFileSync(path.join(arch, 'p.md'), 'utf8')).toBe('older');
    expect(existsSync(path.join(arch, 'l.md')) || existsSync(path.join(arch, 'compare-x.html'))).toBe(false);
    expect(existsSync(own)).toBe(false);
  });

  it('tmp/ goes into .git/info/exclude when the repo doesn\'t ignore it', async () => {
    const d = mkdtempSync(path.join(os.tmpdir(), 'task-exclude-'));
    execFileSync('git', ['init', '-q', d]);
    excludeTmp(d);
    for (let i = 0; i < 50 && !readFileSync(path.join(d, '.git/info/exclude'), 'utf8').includes('tmp/\n'); i++) await new Promise(r => setTimeout(r, 20));
    expect(execFileSync('git', ['-C', d, 'check-ignore', 'tmp/x.md']).toString().trim()).toBe('tmp/x.md');
  });
});
