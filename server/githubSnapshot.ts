// The one shared read of GitHub: every poller (the PR board and pre-flight, the review sweep, the CI poll, the Review
// room, task cleanup) reads this snapshot instead of asking GitHub on its own. A round is one cheap search (ids, last
// update and a few scalars of your open PRs, your PRs of the last two weeks, and others' PRs that request or have your
// review), one more per further page of the searches that have one, and, in batches, the heavy part (prReviews' PR_FIELDS, the CI's checks, the Review room's fields) only for the
// PRs whose cheap fields changed or whose read is older than TTL. At most one round per cycle, whoever asks; a failed
// round keeps the last snapshot. Each consumer gets its old answer's shape from the views below.
import { PR_FIELDS } from './prReviews.ts';
import { CI_FIELDS } from './ciFailures.ts';
import { REVIEW_ROOM_FIELDS } from './reviewRoom.ts';
import { noteThreads } from './prThreads.ts';

export const CYCLE = 60_000;
const TTL = 10 * 60_000, TTL_PENDING = 2 * 60_000, BATCH = 20;

const CHEAP = `... on PullRequest { id updatedAt state reviewDecision mergeable headRefOid commits(last: 1) { nodes { commit { statusCheckRollup { state } } } } }`;
type Alias = 'open' | 'recent' | 'requested' | 'reviewed';
// each search's query and first page; the next pages (up to CAP PRs, GitHub's own search limit) ask PAGE at a time
const SEARCHES = (since: string): Record<Alias, [string, number]> => ({
  open: ['is:pr is:open author:@me archived:false sort:updated-desc', 100],
  recent: [`is:pr author:@me archived:false updated:>=${since} sort:updated-desc`, 60],
  requested: ['is:pr is:open archived:false -author:@me user-review-requested:@me sort:updated-desc', 50],
  reviewed: ['is:pr is:open archived:false -author:@me reviewed-by:@me sort:updated-desc', 50],
});
const PAGE = 100, CAP = 1000;
const search = (alias: string, q: string, n: number, after?: string) =>
  `${alias}: search(query: "${q}", type: ISSUE, first: ${n}${after ? `, after: ${JSON.stringify(after)}` : ''}) { pageInfo { hasNextPage endCursor } nodes { ${CHEAP} } }`;
export const SNAPSHOT_SEARCH = (since: string) => `query {
  viewer { login }
  ${Object.entries(SEARCHES(since)).map(([a, [q, n]]) => search(a, q, n)).join('\n  ')}
}`;
/** The next page of every search that has one, in one query */
export const pagesQuery = (since: string, after: Partial<Record<Alias, string>>) => `query {
  ${Object.entries(after).map(([a, c]) => search(a, SEARCHES(since)[a as Alias][0], PAGE, c)).join('\n  ')}
}`;
const HEAVY = `id state body mergedAt reviewDecision mergeable additions deletions changedFiles
    ${REVIEW_ROOM_FIELDS}
    ${PR_FIELDS}
    ${CI_FIELDS}`;
export const heavyQuery = (ids: string[]) => `query { nodes(ids: ${JSON.stringify(ids)}) { ... on PullRequest { ${HEAVY} } } }`;

export interface Snapshot { at: number; viewer: string; nodes: Map<string, any>; open: string[]; recent: string[]; requested: string[]; reviewed: string[] }
type Run = (query: string, token?: string) => Promise<any>;

/** What changes a PR's heavy part without always touching its last update (a new head, checks that finish, a merge) */
const signature = (n: any) => JSON.stringify([n.updatedAt, n.state, n.reviewDecision, n.mergeable, n.headRefOid, n.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state]);

export class GitHubSnapshot {
  private snap?: Snapshot;
  private tried = 0;                     // when the last round started: one per cycle, also after a failed one
  private round?: Promise<Snapshot>;
  private from = '';
  private reads = new Map<string, { sig: string; at: number; node: any }>();
  private lastError?: Error;
  constructor(private run: Run, private now = () => Date.now()) {}

  /** The snapshot: the last one if its round started less than a cycle ago, else a new round (shared with whoever asks
   *  meanwhile). A failed round answers with the last snapshot; with none yet, it throws */
  async get(c: { token?: string }): Promise<Snapshot> {
    const from = c.token ? 'token:' + c.token.slice(-6) : 'gh';
    if (from !== this.from) { this.from = from; this.snap = undefined; this.tried = 0; this.reads.clear(); }
    if (this.round) return this.round;
    if (this.snap && this.now() - this.tried < CYCLE) return this.snap;
    if (!this.snap && this.now() - this.tried < CYCLE && this.lastError) throw this.lastError;
    this.tried = this.now();
    this.round = this.read(c.token).then(s => { this.lastError = undefined; return this.snap = s; }, e => {
      this.lastError = e instanceof Error ? e : new Error(String(e));
      if (this.snap) return this.snap;
      throw this.lastError;
    }).finally(() => { this.round = undefined; });
    return this.round;
  }

  private async read(token?: string): Promise<Snapshot> {
    const now = this.now();
    const since = new Date(now - 14 * 86_400_000).toISOString().slice(0, 10);
    const j = await this.run(SNAPSHOT_SEARCH(since), token);
    if (!j?.data || j.errors?.length) throw new Error(String(j?.errors?.[0]?.message ?? 'GitHub'));
    const lists: Record<Alias, string[]> = { open: [], recent: [], requested: [], reviewed: [] };
    const cheap = new Map<string, any>();
    let after: Partial<Record<Alias, string>> = {};
    const take = (data: any, aliases: Alias[]) => {
      for (const k of aliases) {
        for (const n of data[k]?.nodes ?? []) if (n?.id) { lists[k].push(n.id); cheap.set(n.id, n); }
        const p = data[k]?.pageInfo;
        if (p?.hasNextPage && p.endCursor) {
          if (lists[k].length < CAP) after[k] = p.endCursor;
          else console.warn(`[githubSnapshot] the "${k}" search has more than ${CAP} PRs: the rest are left out`);
        }
      }
    };
    take(j.data, Object.keys(lists) as Alias[]);
    // the next pages, every search that has one in the same query; a failed page keeps that search's last list
    const kept = new Set<Alias>();
    while (Object.keys(after).length) {
      const asked = Object.keys(after) as Alias[], q = pagesQuery(since, after);
      after = {};
      try {
        const p = await this.run(q, token);
        if (!p?.data || p.errors?.length) throw new Error(String(p?.errors?.[0]?.message ?? 'GitHub'));
        take(p.data, asked);
      } catch (e) {
        if (!this.snap) throw e;
        for (const k of asked) { kept.add(k); lists[k].push(...this.snap[k].filter(id => !lists[k].includes(id))); }
      }
    }
    const keep = new Set([...kept].flatMap(k => lists[k]).filter(id => !cheap.has(id) && this.reads.has(id)));
    const stale = [...cheap.values()].filter(n => {
      const r = this.reads.get(n.id);
      const ttl = n.state !== 'OPEN' ? Infinity : n.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state === 'PENDING' ? TTL_PENDING : TTL;
      return !r || r.sig !== signature(n) || now - r.at > ttl;
    }).map(n => n.id);
    let failed: unknown;
    for (let i = 0; i < stale.length; i += BATCH) {
      try {
        const r = await this.run(heavyQuery(stale.slice(i, i + BATCH)), token);
        for (const n of r?.data?.nodes ?? []) if (n?.id && cheap.has(n.id)) {
          this.reads.set(n.id, { sig: signature(cheap.get(n.id)), at: now, node: n });
          noteThreads(n, cheap.get(n.id).updatedAt, now);
        }
      } catch (e) { failed = e; }   // these keep their last read, and are asked again next round
    }
    for (const id of [...this.reads.keys()]) if (!cheap.has(id) && !keep.has(id)) this.reads.delete(id);
    // a PR listed but never read would look gone (a task finished, a review retired): the round fails instead
    if ([...cheap.keys()].some(id => !this.reads.has(id))) throw failed ?? new Error('GitHub');
    return { at: now, viewer: String(j.data.viewer?.login ?? ''), nodes: new Map([...this.reads].map(([id, r]) => [id, r.node])), ...lists };
  }
}

const nodesOf = (s: Snapshot, ids: string[]) => ids.map(id => s.nodes.get(id)).filter(Boolean);
/** As a search answer under `prs` (prsOfGitHub, ciOfGitHub) */
export const searchView = (s: Snapshot, ids: string[]) => ({ data: { viewer: { login: s.viewer }, prs: { nodes: nodesOf(s, ids) } } });
/** As the Review room's answer (reviewPRsOfGitHub) */
export const reviewRoomView = (s: Snapshot) => ({ data: { viewer: { login: s.viewer }, requested: { nodes: nodesOf(s, s.requested) }, reviewed: { nodes: nodesOf(s, s.reviewed) } } });
