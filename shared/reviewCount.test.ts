import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { reviewLedger, ledgerPending } from './reviewCount';

const fixture = JSON.parse(readFileSync(resolve(__dirname, '../test/fixtures/pr_review_ledger.json'), 'utf8'));
const pr = fixture.data.prs.nodes[0];

describe('cuenta de revisiones de un PR', () => {
  it('cuenta los hilos sin resolver que abrió otro, y cuáles están desfasados', () => {
    // c1 y c2 sin resolver (c2 desfasado); c3 resuelto; c4 lo abrió la autora
    const l = reviewLedger(pr, 'ana-autora');
    expect(l.unresolved).toBe(2);
    expect(l.outdated).toBe(1);
  });

  it('review summaries do not count: only threads', () => {
    // r1, r2, r6 and r7 are review summaries, answered or not: none of them is pending
    expect(reviewLedger(pr, 'ana-autora')).toEqual({ unresolved: 2, outdated: 1 });
    const onlySummaries = { ...pr, reviewThreads: { nodes: [] } };
    expect(ledgerPending(reviewLedger(onlySummaries, 'ana-autora'))).toBe(false);
  });

  it('sin nada pendiente, no hay nada que pintar', () => {
    const clean = { reviewThreads: { nodes: [] }, reviews: { nodes: [] }, comments: { nodes: [] } };
    expect(reviewLedger(clean, 'ana-autora')).toEqual({ unresolved: 0, outdated: 0 });
    expect(ledgerPending(reviewLedger(clean, 'ana-autora'))).toBe(false);
    expect(ledgerPending(reviewLedger(pr, 'ana-autora'))).toBe(true);
  });
});
