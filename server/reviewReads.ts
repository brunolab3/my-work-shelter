// The review sweep (prReviews.ts) reads each open PR of yours with its reviews, threads and comments: heavy per PR, asked
// every minute. Here the sweep asks for the open PRs first (cheap: id and last update), and reads the heavy part in batches
// only for the PRs whose last update changed or whose read is older than TTL. The answer is assembled the way
// REVIEWS_QUERY returns it, so reviewsOfGitHub stays as it is.
import { REVIEWS_SEARCH, PR_FIELDS } from './prReviews.ts';

const TTL = 10 * 60_000, BATCH = 30;
const reads = new Map<string, { updatedAt: string; at: number; node: any }>();

/** The sweep's answer: the viewer and the open PRs as last read (`run` sends one GraphQL query and returns its JSON) */
export async function reviewsRead(run: (query: string) => Promise<any>, now = Date.now()): Promise<any> {
  const search = await run(REVIEWS_SEARCH);
  const open = (search?.data?.prs?.nodes ?? []).filter((n: any) => n?.id && n.number && (n.state ?? 'OPEN') === 'OPEN');
  const updated = new Map<string, string>(open.map((n: any) => [n.id, n.updatedAt]));
  const stale = open.filter((n: any) => { const r = reads.get(n.id); return !r || r.updatedAt !== n.updatedAt || now - r.at > TTL; }).map((n: any) => n.id);
  for (let i = 0; i < stale.length; i += BATCH) {
    const ids = stale.slice(i, i + BATCH);
    try {
      const r = await run(`query { nodes(ids: ${JSON.stringify(ids)}) { ... on PullRequest { id ${PR_FIELDS} } } }`);
      for (const n of r?.data?.nodes ?? []) if (n?.id && updated.has(n.id)) reads.set(n.id, { updatedAt: updated.get(n.id)!, at: now, node: n });
    } catch { /* keeps the last read of these PRs, and they are asked again on the next sweep */ }
  }
  for (const id of [...reads.keys()]) if (!updated.has(id)) reads.delete(id);   // merged or closed: not ours any more
  const nodes = open.map((n: any) => reads.get(n.id)?.node).filter(Boolean);
  return { data: { viewer: search.data.viewer, prs: { nodes } } };
}
