import { describe, it, expect } from 'vitest';
import { GitHubSnapshot, CYCLE, searchView, reviewRoomView, SNAPSHOT_SEARCH, heavyQuery, pagesQuery } from './githubSnapshot.ts';
import { awaitingOf } from './prThreads.ts';

type PR = { id: string; list: 'open' | 'recent' | 'requested' | 'reviewed'; updatedAt?: string; state?: string; checks?: string };
// a fake GitHub: the cheap search answers from `prs`, the batched read answers each id asked
function github(prs: PR[]) {
  const calls: { kind: 'search' | 'heavy'; ids?: string[] }[] = [];
  let fail: 'search' | 'heavy' | undefined;
  const run = async (query: string) => {
    if (query.includes('nodes(ids:')) {
      const ids: string[] = JSON.parse(/nodes\(ids: (\[.*?\])\)/.exec(query)![1]);
      calls.push({ kind: 'heavy', ids });
      if (fail === 'heavy') throw new Error('secondary rate limit');
      return { data: { nodes: ids.map(id => ({ id, number: Number(id.replace(/\D/g, '')) || 1, title: 'PR ' + id, url: 'https://github.com/o/r/pull/' + id, state: 'OPEN', updatedAt: '2026-12-01T10:00:00Z',
        author: { login: id.startsWith('X') ? 'other' : 'me' }, repository: { nameWithOwner: 'o/r' }, headRefName: 'ABC-1', commits: { nodes: [] },
        reviewThreads: { nodes: id === 'W1' ? [{ isResolved: false, comments: { nodes: [{ author: { login: 'rev' } }] } }] : [] } })) } };
    }
    calls.push({ kind: 'search' });
    if (fail === 'search') throw new Error('API rate limit already exceeded');
    const list = (k: PR['list']) => ({ nodes: prs.filter(p => p.list === k).map(p => ({ id: p.id, updatedAt: p.updatedAt ?? 'u1', state: p.state ?? 'OPEN', commits: { nodes: [{ commit: { statusCheckRollup: { state: p.checks ?? 'SUCCESS' } } }] } })) });
    return { data: { viewer: { login: 'me' }, open: list('open'), recent: list('recent'), requested: list('requested'), reviewed: list('reviewed') } };
  };
  return { run, calls, prs, failing: (f?: 'search' | 'heavy') => { fail = f; } };
}
const clock = () => { const c = { t: 1_000_000, now: () => c.t }; return c; };

describe('GitHubSnapshot: one shared read of GitHub', () => {
  it('one round per cycle, however many consumers ask', async () => {
    const g = github([{ id: 'A1', list: 'open' }]), c = clock();
    const s = new GitHubSnapshot(g.run, c.now);
    await Promise.all([s.get({}), s.get({}), s.get({})]);
    c.t += 30_000; await s.get({});
    expect(g.calls.filter(x => x.kind === 'search').length).toBe(1);
    c.t += CYCLE; await s.get({});
    expect(g.calls.filter(x => x.kind === 'search').length).toBe(2);
  });

  it('reads the heavy part only for the PRs that changed, finished their checks or are older than ten minutes', async () => {
    const g = github([{ id: 'B1', list: 'open' }, { id: 'B2', list: 'open', checks: 'PENDING' }, { id: 'B3', list: 'recent', state: 'MERGED' }]), c = clock();
    const s = new GitHubSnapshot(g.run, c.now);
    await s.get({});
    expect(g.calls[1].ids).toEqual(['B1', 'B2', 'B3']);
    g.calls.length = 0; c.t += CYCLE; await s.get({});
    expect(g.calls.map(x => x.kind)).toEqual(['search']);
    g.prs[0].updatedAt = 'u2'; g.prs[1].checks = 'FAILURE';
    g.calls.length = 0; c.t += CYCLE; await s.get({});
    expect(g.calls[1].ids).toEqual(['B1', 'B2']);
    g.calls.length = 0; c.t += 11 * 60_000; await s.get({});
    expect(g.calls[1].ids).toEqual(['B1', 'B2']);   // the merged one is not read again by age
  });

  it('a failed round keeps the last snapshot, and does not ask again before the next cycle', async () => {
    const g = github([{ id: 'C1', list: 'open' }]), c = clock();
    const s = new GitHubSnapshot(g.run, c.now);
    const first = await s.get({});
    g.failing('search'); c.t += CYCLE;
    expect(await s.get({})).toBe(first);
    const calls = g.calls.length;
    c.t += 10_000; await s.get({});
    expect(g.calls.length).toBe(calls);
  });

  it('with no snapshot yet, a failed round throws; a PR never read fails the round instead of looking gone', async () => {
    const g = github([{ id: 'D1', list: 'open' }]), c = clock();
    const s = new GitHubSnapshot(g.run, c.now);
    g.failing('heavy');
    await expect(s.get({})).rejects.toThrow('secondary rate limit');
    g.failing(); c.t += CYCLE;
    expect((await s.get({})).open).toEqual(['D1']);
    g.prs.push({ id: 'D2', list: 'open' }); g.failing('heavy'); c.t += CYCLE;
    expect((await s.get({})).open).toEqual(['D1']);   // the last snapshot, without D2
  });

  it('reads in batches of 20 and records the threads waiting on the author', async () => {
    const g = github([...Array.from({ length: 45 }, (_, i) => ({ id: `E${i}`, list: 'open' as const })), { id: 'W1', list: 'open' }]);
    await new GitHubSnapshot(g.run).get({});
    expect(g.calls.filter(x => x.kind === 'heavy').map(x => x.ids!.length)).toEqual([20, 20, 6]);
    expect(awaitingOf('W1')).toBe(1);
  });

  it('serves each consumer its old shape: a search under `prs`, and the Review room\'s two lists', async () => {
    const g = github([{ id: 'F1', list: 'open' }, { id: 'X2', list: 'requested' }, { id: 'X3', list: 'reviewed' }]);
    const s = await new GitHubSnapshot(g.run).get({});
    expect(searchView(s, s.open).data.prs.nodes.map((n: any) => n.id)).toEqual(['F1']);
    const r = reviewRoomView(s);
    expect([r.data.viewer.login, r.data.requested.nodes.map((n: any) => n.id), r.data.reviewed.nodes.map((n: any) => n.id)]).toEqual(['me', ['X2'], ['X3']]);
  });

  it('pages every search past its first page, the pending ones in one query; a failed page keeps that search\'s last list', async () => {
    // reviewed has two pages, requested one: page 2 is asked with `after:` and only for reviewed
    const node = (id: string) => ({ id, updatedAt: 'u1', state: 'OPEN', commits: { nodes: [] } });
    const empty = { pageInfo: { hasNextPage: false }, nodes: [] };
    let reviewed = [['R1', 'R2'], ['R3']], failPage = false;
    const searches: string[] = [];
    const run = async (query: string) => {
      if (query.includes('nodes(ids:')) return { data: { nodes: JSON.parse(/nodes\(ids: (\[.*?\])\)/.exec(query)![1]).map((id: string) => ({ id })) } };
      searches.push(query);
      if (!query.includes('after:')) return { data: { viewer: { login: 'me' }, open: empty, recent: empty, requested: { pageInfo: { hasNextPage: false }, nodes: [node('Q1')] },
        reviewed: { pageInfo: { hasNextPage: true, endCursor: 'c1' }, nodes: reviewed[0].map(node) } } };
      if (failPage) throw new Error('secondary rate limit');
      return { data: { reviewed: { pageInfo: { hasNextPage: false }, nodes: reviewed[1].map(node) } } };
    };
    const c = clock(), s = new GitHubSnapshot(run, c.now);
    const first = await s.get({});
    expect([first.reviewed, first.requested, searches.length]).toEqual([['R1', 'R2', 'R3'], ['Q1'], 2]);
    expect(searches[1]).toContain('reviewed: search(');
    expect(searches[1]).toContain('after: "c1"');
    expect(searches[1]).not.toContain('requested:');
    reviewed = [['R4', 'R1'], []]; failPage = true; c.t += CYCLE;
    const second = await s.get({});
    expect(second.reviewed).toEqual(['R4', 'R1', 'R2', 'R3']);   // the fresh first page, then the last list's rest
    expect([...second.nodes.keys()]).toEqual(expect.arrayContaining(['R2', 'R3', 'R4']));
  });

  it('its queries close every brace they open (GitHub rejects them otherwise)', () => {
    for (const q of [SNAPSHOT_SEARCH('2026-11-20'), pagesQuery('2026-11-20', { reviewed: 'c1', open: 'c2' }), heavyQuery(['X'])]) {
      let depth = 0;
      for (const ch of q) { depth += ch === '{' ? 1 : ch === '}' ? -1 : 0; expect(depth).toBeGreaterThanOrEqual(0); }
      expect(depth).toBe(0);
    }
  });
});
