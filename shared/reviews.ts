// The Review room: others' PRs that ask for the Overseer's review, in three columns, one review per PR (with its task's
// Jira key when it has one). Pure: used by the client, the server and the tests.
import { branchTask, byPRNumber, textKey } from './tasks.ts';
import type { PRAiReview } from './compareReview.ts';

export type ReviewColumn = 'review' | 'changes' | 'approved';
export const REVIEW_COLUMNS: ReviewColumn[] = ['review', 'changes', 'approved'];

/** One PR the Overseer reviews, as read from GitHub */
export interface ReviewPR {
  repo: string; number: number; url: string; title: string; author: string; draft: boolean;
  branch: string; head: string; base: string; updated: number;
  requested: boolean;                                   // their review is requested by name right now
  verdict?: 'APPROVED' | 'CHANGES_REQUESTED';           // their latest approval or change request
  reviewed: boolean;                                    // they have left a review (any kind)
}
export interface ReviewPRCard extends ReviewPR { column: ReviewColumn; ai?: PRAiReview }   // ai: its AI review, if asked for
/** A review: one PR (`prs` holds only it), with its task and where its worktree and conversation stand */
export interface Review {
  key: string; task?: string; title: string; column: ReviewColumn; prs: ReviewPRCard[]; updated: number;
  started: boolean;                                     // its worktree and conversation exist (opened by the Overseer)
  folder?: string;                                      // the conversation's folder, once started
  missing?: string[];                                   // its repo, when it has no room in the shelter (no worktree)
}

/** What the Review room shows: GitHub's state (`off` not connected, `reading` before its first answer) and the reviews */
export interface ReviewBoard { state: 'off' | 'reading' | 'ok' | 'error'; reviews: Review[]; error?: string }

/** The column of a PR: a pending request (also one made again after a verdict) or a review with only comments is still
 *  to review; otherwise, their latest verdict */
export function reviewColumn(p: Pick<ReviewPR, 'requested' | 'verdict'>): ReviewColumn {
  if (p.requested || !p.verdict) return 'review';
  return p.verdict === 'CHANGES_REQUESTED' ? 'changes' : 'approved';
}

/** A PR's review: the PR itself (`owner/repo#12`: `PR-12` would mix PRs of different repos) */
export const reviewKey = (p: Pick<ReviewPR, 'repo' | 'number'>) => `${p.repo.toLowerCase()}#${p.number}`;

/** A PR's task, as tasks do (branch, then title): its card's colour and its conversation's Jira context */
export const reviewTask = (p: Pick<ReviewPR, 'branch' | 'title'>) => branchTask(p.branch) ?? textKey(p.title);

/** The folder name of a review's conversation (a key as a safe file name: `owner/repo#12` → `owner-repo-12`) */
export const reviewFolderName = (key: string) => key.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|-+$/g, '') || 'review';

/** A PR's folder: the repo's name and the PR's number (`webclient-1234`) */
export const reviewPRFolder = (repo: string, number: number) => reviewFolderName(`${repo.split('/').pop() ?? repo}-${number}`);

/** The reviews of a set of PRs: one per PR, by repo and number (`byPRNumber`), never moved by updates */
export function groupReviews(prs: ReviewPR[], started: Record<string, string> = {}, rooms: string[] = []): Review[] {
  const by = new Map<string, ReviewPR>();
  for (const p of prs) if (!by.has(reviewKey(p))) by.set(reviewKey(p), p);
  const known = new Set(rooms.map(r => r.toLowerCase()));
  return [...by].map(([key, p]): Review => {
    const task = reviewTask(p);
    return {
      key, ...(task ? { task } : {}), title: p.title, column: reviewColumn(p), prs: [{ ...p, column: reviewColumn(p) }], updated: p.updated,
      started: key in started, ...(started[key] ? { folder: started[key] } : {}), ...(known.has(p.repo.toLowerCase()) ? {} : { missing: [p.repo] }),
    };
  }).sort((a, b) => byPRNumber(a.prs[0], b.prs[0]));
}

/** The PR a Review room conversation reviews: the started review whose folder holds the conversation (its worktree or
 *  its folder); none for other rooms' conversations */
export function reviewOfSession(reviews: Review[], s: { roomId: string; cwd: string; worktree?: string }): { review: Review; pr: ReviewPRCard } | undefined {
  if (s.roomId !== 'review') return undefined;
  const dir = (s.worktree ?? s.cwd).replace(/\/+$/, '');
  const review = reviews.find(r => r.folder && (dir === r.folder.replace(/\/+$/, '') || dir.startsWith(r.folder.replace(/\/+$/, '') + '/')));
  return review?.prs[0] ? { review, pr: review.prs[0] } : undefined;
}

/** PRs read from GitHub's GraphQL answer to REVIEW_ROOM_QUERY (server/reviewRoom.ts): requested ones and reviewed ones,
 *  without repeats and without the Overseer's own */
export function reviewPRsOfGitHub(j: any): { me: string; prs: ReviewPR[] } {
  const me = String(j?.data?.viewer?.login ?? '');
  const seen = new Set<string>(), prs: ReviewPR[] = [];
  const asked = (j?.data?.requested?.nodes ?? []).map((n: any) => [n, true] as const);
  for (const [n, fromSearch] of [...asked, ...(j?.data?.reviewed?.nodes ?? []).map((n: any) => [n, false] as const)]) {
    if (!n?.number || !n.url || seen.has(n.url) || n.author?.login === me) continue;
    seen.add(n.url);
    const requested = fromSearch || (n.reviewRequests?.nodes ?? []).some((r: any) => r?.requestedReviewer?.login === me);
    const opinion = (n.latestOpinionatedReviews?.nodes ?? []).find((r: any) => r?.author?.login === me)?.state;
    const reviewed = !!opinion || (n.latestReviews?.nodes ?? []).some((r: any) => r?.author?.login === me);
    const updated = Date.parse(n.updatedAt ?? '');
    prs.push({
      repo: n.repository?.nameWithOwner ?? '', number: n.number, url: n.url, title: n.title ?? '', author: n.author?.login ?? '',
      draft: !!n.isDraft, branch: n.headRefName ?? '', head: n.headRefOid ?? '', base: n.baseRefName ?? '',
      updated: Number.isFinite(updated) ? updated : 0, requested,
      ...(opinion === 'APPROVED' || opinion === 'CHANGES_REQUESTED' ? { verdict: opinion } : {}), reviewed,
    });
  }
  return { me, prs };
}

/** If a Bash command posts on a PR with `gh` (a review, a comment, a reply in a thread; `gh api` writes to its reviews or
 *  comments, or a GraphQL mutation): what it does, for the Overseer's confirmation; otherwise null */
export function reviewPostOf(cmd: string): string | null {
  for (const chunk of String(cmd ?? '').split(/&&|\|\||[;|\n]/)) {
    const w = chunk.trim().match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g)?.map(x => x.replace(/^["']|["']$/g, '')) ?? [];
    let i = 0;
    while (i < w.length && /^[A-Z_][A-Z0-9_]*=/.test(w[i])) i++;
    if (!/(^|\/)gh$/.test(w[i] ?? '')) continue;
    const [a, b] = [w[i + 1], w[i + 2]];
    if (a === 'pr' && (b === 'review' || b === 'comment')) return chunk.trim();
    if (a !== 'api') continue;
    const rest = w.slice(i + 2);
    const method = rest.find((x, k) => rest[k - 1] === '-X' || rest[k - 1] === '--method') ?? rest.find(x => x.startsWith('--method='))?.slice(9) ?? rest.find(x => /^-X[A-Z]+$/.test(x))?.slice(2);
    const fields = rest.some(x => /^(-f|-F|--field|--raw-field|--input)(=|$)/.test(x));
    const writes = method ? !/^GET$/i.test(method) : fields;
    if (rest[0] === 'graphql' ? /\bmutation\b/.test(chunk) : writes && rest.some(x => /(pulls\/\d+\/(reviews|comments)|pulls\/comments\/\d+|issues\/\d+\/comments|issues\/comments\/\d+)/.test(x))) return chunk.trim();
  }
  return null;
}
