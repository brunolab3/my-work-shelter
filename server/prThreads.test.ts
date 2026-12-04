import { describe, it, expect } from 'vitest';
import { awaitingOf, refreshThreads } from './prThreads.ts';

// a search response with these PRs (id, state, last update)
const search = (...prs: [string, string, string?][]) => ({ data: { prs: { nodes: prs.map(([id, state, updatedAt = '2026-12-01T10:00:00Z']) => ({ id, state, updatedAt, number: 1 })) } } });
// a GitHub answer to the batched read: PR `waiting` has a thread the author has not answered
const answer = (ids: string[], waiting: string[] = []) => ({ data: { nodes: ids.map(id => ({ id, author: { login: 'me' }, reviewThreads: { nodes: [{ isResolved: false, comments: { nodes: [{ author: { login: waiting.includes(id) ? 'rev' : 'me' } }] } }] } })) } });
const fake = (reply: (ids: string[]) => any) => {
  const calls: string[][] = [];
  const run = async (query: string) => { const ids = JSON.parse(/nodes\(ids: (\[.*?\])\)/.exec(query)![1]); calls.push(ids); return reply(ids); };
  return { run, calls };
};

describe('awaitingOf: the threads waiting on the author, read for open PRs', () => {
  it('reads the open PRs once, not the closed or merged ones', async () => {
    const f = fake(ids => answer(ids, ['A1']));
    await refreshThreads(search(['A1', 'OPEN'], ['A2', 'MERGED'], ['A3', 'CLOSED']), f.run);
    expect(f.calls).toEqual([['A1']]);
    expect(awaitingOf('A1')).toBe(1);
    expect(awaitingOf('A2')).toBe(0);
  });

  it('asks again only when the PR was updated, or its read is older than ten minutes', async () => {
    const f = fake(ids => answer(ids));
    const t0 = Date.now();
    await refreshThreads(search(['B1', 'OPEN', '2026-12-01T10:00:00Z']), f.run, t0);
    await refreshThreads(search(['B1', 'OPEN', '2026-12-01T10:00:00Z']), f.run, t0 + 60_000);
    expect(f.calls.length).toBe(1);
    await refreshThreads(search(['B1', 'OPEN', '2026-12-01T10:05:00Z']), f.run, t0 + 120_000);
    expect(f.calls.length).toBe(2);
    await refreshThreads(search(['B1', 'OPEN', '2026-12-01T10:05:00Z']), f.run, t0 + 120_000 + 11 * 60_000);
    expect(f.calls.length).toBe(3);
  });

  it('reads in batches of 50', async () => {
    const f = fake(ids => answer(ids));
    const many = Array.from({ length: 120 }, (_, i) => [`C${i}`, 'OPEN'] as [string, string]);
    await refreshThreads(search(...many), f.run);
    expect(f.calls.map(c => c.length)).toEqual([50, 50, 20]);
  });

  it('a failed read keeps the last one, and is asked again on the next sweep', async () => {
    const ok = fake(ids => answer(ids, ['D1']));
    await refreshThreads(search(['D1', 'OPEN', 'u1']), ok.run, 1_000);
    expect(awaitingOf('D1')).toBe(1);
    const broken = fake(() => { throw new Error('rate limit'); });
    await refreshThreads(search(['D1', 'OPEN', 'u2']), broken.run, 2_000);
    expect(awaitingOf('D1')).toBe(1);
    expect(broken.calls.length).toBe(1);
    await refreshThreads(search(['D1', 'OPEN', 'u2']), ok.run, 3_000);
    expect(ok.calls.length).toBe(2);
  });

  it('a PR never read counts 0', () => {
    expect(awaitingOf('nunca-leido')).toBe(0);
    expect(awaitingOf(undefined)).toBe(0);
  });
});
