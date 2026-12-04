// The review threads still waiting on each open PR's author (awaitingAuthor in shared/board.ts). The searches don't ask for
// threads: they come here, read in batches, only for the open PRs whose last update changed or whose read is older than
// TTL. A sweep costs about one request per batch, not a heavy query per PR (GitHub's GraphQL limits).
import { awaitingAuthor } from '../shared/board.ts';

const TTL = 10 * 60_000, BATCH = 50;
const reads = new Map<string, { updatedAt: string; at: number; open: number }>();

/** The open threads waiting on the author of a PR, as last read (0 until it is read) */
export const awaitingOf = (id?: string) => (id && reads.get(id)?.open) || 0;

/** Reads the threads of the open PRs in a search response (`run` sends one GraphQL query and returns its JSON). A batch that
 *  fails keeps the last read of its PRs, and is asked again on the next sweep. */
export async function refreshThreads(json: any, run: (query: string) => Promise<any>, now = Date.now()): Promise<void> {
  const seen = new Map<string, string>();
  for (const key of ['prs', 'mine', 'toReview']) for (const n of json?.data?.[key]?.nodes ?? []) {
    if (n?.id && (n.state ?? 'OPEN') === 'OPEN' && typeof n.updatedAt === 'string') seen.set(n.id, n.updatedAt);
  }
  const stale = [...seen].filter(([id, updatedAt]) => { const r = reads.get(id); return !r || r.updatedAt !== updatedAt || now - r.at > TTL; }).map(([id]) => id);
  for (let i = 0; i < stale.length; i += BATCH) {
    const ids = stale.slice(i, i + BATCH);
    const query = `query { nodes(ids: ${JSON.stringify(ids)}) { ... on PullRequest { id author { login } reviewThreads(first: 50) { nodes { isResolved comments(last: 1) { nodes { author { login } } } } } } } }`;
    try {
      const r = await run(query);
      for (const n of r?.data?.nodes ?? []) if (n?.id && seen.has(n.id)) reads.set(n.id, { updatedAt: seen.get(n.id)!, at: now, open: awaitingAuthor(n) });
    } catch { /* keeps the last read */ }
  }
}

/** Records the threads of a PR read elsewhere (the shared read, server/githubSnapshot.ts), so the searches don't read them again */
export function noteThreads(n: any, updatedAt: string, now = Date.now()) {
  if (n?.id) reads.set(n.id, { updatedAt, at: now, open: awaitingAuthor(n) });
}
