import { describe, it, expect } from 'vitest';
import { reviewsRead } from './reviewReads.ts';

// the search (cheap) and the batched read (heavy) of a fake GitHub
const github = (prs: [string, string, string?][], opts: { fail?: boolean } = {}) => {
  const reads: string[][] = [];
  const run = async (query: string) => {
    if (query.includes('prs: search')) {
      return { data: { viewer: { login: 'me' }, prs: { nodes: prs.map(([id, state, updatedAt = '2026-12-01T10:00:00Z'], i) => ({ id, state, updatedAt, number: i + 1 })) } } };
    }
    const ids = JSON.parse(/nodes\(ids: (\[.*?\])\)/.exec(query)![1]);
    reads.push(ids);
    if (opts.fail) throw new Error('rate limit');
    return { data: { nodes: ids.map((id: string) => ({ id, number: 1, title: 'PR ' + id, url: 'https://github.com/o/r/pull/' + id, reviews: { nodes: [] }, reviewThreads: { nodes: [] }, comments: { nodes: [] } })) } };
  };
  return { run, reads };
};

describe('reviewsRead: the heavy read only for the open PRs that changed', () => {
  it('answers with the viewer and the open PRs, as REVIEWS_QUERY does, and skips the closed ones', async () => {
    const g = github([['R1', 'OPEN'], ['R2', 'MERGED']]);
    const json = await reviewsRead(g.run, 1_000);
    expect(json.data.viewer.login).toBe('me');
    expect(json.data.prs.nodes.map((n: any) => n.id)).toEqual(['R1']);
    expect(g.reads).toEqual([['R1']]);
  });

  it('reads again only when the PR was updated, or its read is older than ten minutes', async () => {
    const t0 = 1_000;
    const g = github([['S1', 'OPEN', 'u1']]);
    await reviewsRead(g.run, t0);
    await reviewsRead(g.run, t0 + 60_000);
    expect(g.reads.length).toBe(1);
    const h = github([['S1', 'OPEN', 'u2']]);
    await reviewsRead(h.run, t0 + 120_000);
    expect(h.reads.length).toBe(1);
    const k = github([['S1', 'OPEN', 'u2']]);
    await reviewsRead(k.run, t0 + 120_000 + 11 * 60_000);
    expect(k.reads.length).toBe(1);
  });

  it('a failed read leaves that PR out of this answer, and it is asked again on the next sweep', async () => {
    const broken = github([['T1', 'OPEN']], { fail: true });
    expect((await reviewsRead(broken.run, 1_000)).data.prs.nodes).toEqual([]);
    const ok = github([['T1', 'OPEN']]);
    expect((await reviewsRead(ok.run, 2_000)).data.prs.nodes.map((n: any) => n.id)).toEqual(['T1']);
  });

  it('reads in batches of 30', async () => {
    const many = Array.from({ length: 65 }, (_, i) => [`U${i}`, 'OPEN'] as [string, string]);
    const g = github(many);
    await reviewsRead(g.run, 1_000);
    expect(g.reads.map(r => r.length)).toEqual([30, 30, 5]);
  });
});
