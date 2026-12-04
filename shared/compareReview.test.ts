// The compare reviewer's model (compareReview.ts): what to review, findings following the code, what the reviewer sends
import { describe, expect, it } from 'vitest';
import { cleanFindings, followFindings, hunksByFile, remapLine, reviewFrom, unhandled, MAX_FINDINGS, type Finding } from './compareReview.ts';

const f = (line: number, x: Partial<Finding> = {}): Finding => ({ id: String(line), file: 'a.ts', line, severity: 'medium', summary: 's', scenario: '', ...x });

describe('compare reviewer', () => {
  it('reviews the whole branch first, then only the new commits; after a rebase, the whole branch again', () => {
    expect(reviewFrom(undefined, 'base', 'h2', false)).toEqual({ from: 'base', incremental: false });
    expect(reviewFrom('h1', 'base', 'h2', true)).toEqual({ from: 'h1', incremental: true });
    expect(reviewFrom('h1', 'base', 'h2', false)).toEqual({ from: 'base', incremental: false });
    expect(reviewFrom('h2', 'base', 'h2', true)).toEqual({ from: 'base', incremental: false });   // the same head again
  });

  it('moves a line through the hunks above it, and gives null for a line that changed itself', () => {
    const h = hunksByFile('+++ b/a.ts\n@@ -2,0 +3,2 @@\n@@ -10,2 +12,1 @@\n')['a.ts'];
    expect(remapLine(h, 1)).toBe(1);
    expect(remapLine(h, 2)).toBe(2);     // the insertion goes after line 2
    expect(remapLine(h, 3)).toBe(5);
    expect(remapLine(h, 10)).toBeNull();
    expect(remapLine(h, 11)).toBeNull();
    expect(remapLine(h, 12)).toBe(13);   // +2 −1
  });

  it('carries findings to a new head: moved, outdated, or untouched in another file', () => {
    const diff = 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1,0 +2 @@\n@@ -5 +6 @@\n';
    const out = followFindings([f(3), f(5), f(7, { file: 'b.ts' })], diff);
    expect(out.map(x => [x.line, !!x.outdated])).toEqual([[4, false], [5, true], [7, false]]);
  });

  it('keeps at most the cap of findings, each with a file, a line and a summary', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ file: 'b/x.ts', line: i + 1, summary: 'bug', severity: 'high' }));
    const r = cleanFindings([{ file: '', line: 1, summary: 'x' }, { file: 'x.ts', line: 0, summary: 'x' }, ...many], i => 'id' + i);
    expect(r.length).toBe(MAX_FINDINGS - 2);
    expect(r[0]).toMatchObject({ file: 'x.ts', line: 1, severity: 'high', id: 'id2' });
    expect(cleanFindings('nope', String)).toEqual([]);
  });

  it('counts as unhandled only what was neither used, dismissed nor outdated', () => {
    expect(unhandled({ state: 'done', head: 'h', from: 'b', anchor: 'h', startedAt: 0, findings: [f(1), f(2, { used: true }), f(3, { dismissed: true }), f(4, { outdated: true })] })).toBe(1);
    expect(unhandled(undefined)).toBe(0);
  });
});
