// The Review room: others' PRs that ask for the Overseer's review (shared/reviews.ts), read every minute with GitHub
// connected (from the shared read, githubSnapshot.ts: those that request their review by name and those they have reviewed).
// Each review (one PR) starts when the Overseer opens it: its copy, detached at its head (fetched from `pull/<n>/head`,
// so forks work too; no local branch, nothing to push), as a folder of its own in the room's folder, and one
// conversation there, which drafts the review on its review page (save_review_draft, prAiReview.ts) and posts nothing
// without the Overseer's yes (post_review, `reviewGate` in sessions.ts). A copy is a repository of its own that borrows the repo room's objects (reviewCopy.ts): nothing of it is
// in the room's .git, so the repos' rooms never see it.
// What changes later goes to that conversation: new commits (the copy follows them if nothing was changed in it), a
// request made again after a verdict. A PR leaves the board when it is merged or closed, or no longer requested and
// never reviewed; its review retires by itself only once GitHub says the PR is merged or closed (an open one stays until
// «Done with this review»): an idle conversation there is closed first, a working one is waited for, and work not sent
// (something changed or left in the copy or its folder, a review draft not posted) asks the Overseer once.
// A review with nothing in it (no copy, an empty folder, no open conversation, no unsent draft: a repo with no room) has
// no hologram. A PR's review is (re)started by the board's «Review» or by the Review room dweller's `review_start`.
// Read-only towards GitHub: `git fetch` with the Overseer's own credentials, as when pulling.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync, rmSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { SessionSummary } from '../shared/protocol.ts';
import { groupReviews, reviewColumn, reviewKey, reviewTask, reviewPRFolder, reviewPRsOfGitHub, type Review, type ReviewColumn, type ReviewPR } from '../shared/reviews.ts';
import { isJiraKey } from '../shared/tasks.ts';
import { t } from '../shared/language.ts';
import { legacyCopy, makeCopy, removeCopy } from './reviewCopy.ts';

export const REVIEW_ROOM = 'review';

// What the room reads of each PR (the shared read, githubSnapshot.ts: `user-review-requested:@me` and `reviewed-by:@me`)
export const REVIEW_ROOM_FIELDS = `number title url isDraft updatedAt headRefName headRefOid baseRefName author { login } repository { nameWithOwner }
    reviewRequests(first: 30) { nodes { requestedReviewer { ... on User { login } } } }
    latestOpinionatedReviews(first: 30) { nodes { state author { login } } }
    latestReviews(first: 30) { nodes { state author { login } } }`;

export interface RepoRoom { id: string; path: string; repo?: string }
export interface TaskContext { title?: string; status?: string; epic?: string; description?: string }
/** A started review, as saved: its conversation's folder, its copy (the folder itself, or a subfolder in those
 *  started when a review was a task across repos), the head it shows and its column */
interface Started { folder: string; dir?: string; url: string; head: string; column: ReviewColumn; number: number; repo: string; title: string; task?: string }

/** A started review's hologram look: the dweller of its PRs' repo room when they are all in one, else `fallback` (the
 *  Review room's). `rooms` are each repo's room (undefined: none found); with some repo room's remote still `unread`,
 *  a repo without a room may just not be found yet, so it keeps its `last` look instead of flipping to `fallback` */
export function reviewLook(rooms: ({ author?: string } | undefined)[], unread: boolean, fallback?: string, last?: string) {
  const authors = [...new Set(rooms.map(r => r?.author))];
  if (authors.length === 1 && authors[0]) return authors[0];
  return (unread && rooms.some(r => !r) ? last : undefined) ?? fallback;
}

/** The saved reviews, with those of a task across repos (`{ folder, prs: { [url]: … } }`, before one review per PR)
 *  as one per PR, each keeping its folder and copy (and so its conversation) */
export function startedOf(saved: Record<string, any>): Record<string, Started> {
  const out: Record<string, Started> = {};
  for (const [key, s] of Object.entries(saved ?? {})) {
    if (typeof s?.folder !== 'string') continue;
    if (!s.prs) { if (typeof s.url === 'string') out[key] = s; continue; }
    for (const [url, p] of Object.entries<any>(s.prs)) {
      if (!p?.repo || !p.number) continue;
      out[reviewKey(p)] = { folder: s.folder, ...(p.dir ? { dir: p.dir } : {}), url, head: p.head ?? '', column: p.column ?? 'review', number: p.number, repo: p.repo,
        title: '', ...(isJiraKey(key) ? { task: key } : {}) };
    }
  }
  return out;
}

export interface CtxReviewRoom {
  connection(): Promise<{ real: boolean; token?: string }>;
  query(token?: string): Promise<any>;
  rooms(): Promise<RepoRoom[]>;                              // the repo rooms with their GitHub repo (owner/name, lowercase)
  root(): string;                                           // the Review room's folder: one folder per review inside
  git(cwd: string, args: string[]): Promise<string>;         // throws if the command fails
  sessions(): SessionSummary[];
  /** the review's conversation, with `text`: the open one in `folder` (returns its id; `text` only if `tell`), the last
   *  one there resumed, or a new one */
  open(folder: string, text: string, tell: boolean): Promise<string | undefined>;
  /** to the review's conversation only if there is one (open, or the last one there resumed): false if none */
  tell(folder: string, text: string): Promise<boolean>;
  close?(id: string): Promise<void>;                         // closes an idle conversation, so its review can retire
  /** the state on GitHub of PRs that left the board (OPEN, MERGED or CLOSED): only a merged or closed one retires */
  states?(urls: string[]): Promise<Record<string, string>>;
  unsent?(url: string): boolean;                             // its review page holds a draft not posted (prAiReview.ts)
  jira(key: string): Promise<TaskContext | undefined>;
  aiPage?(url: string): string | undefined;                 // the compare page of a PR's AI review, if it has one (prAiReview.ts)
  aiFollows?(url: string): boolean;                          // its AI review tells its conversation of new commits itself
  trash(paths: string[]): Promise<void>;
  ask(text: string, yes: () => Promise<void>): void;         // a yes/no notice to the Overseer
  notice(text: string): void;
  changed(reviews: Review[]): void;                         // the board, and the room's holograms (started reviews)
}

/** A conversation in a turn, a question or with something in the background: a review waits for it */
const working = (x: SessionSummary) => ['starting', 'working', 'waiting'].includes(x.state) || !!x.background;
const inside = (dir: string, p: string) => (path.resolve(p) + path.sep).startsWith(path.resolve(dir) + path.sep);

export class ReviewRoom {
  private started: Record<string, Started> = {};
  private asked: string[] = [];
  private approved: string[] = [];          // review keys the Overseer said to retire with work left
  private prs: ReviewPR[] = [];
  private repoRooms: RepoRoom[] = [];
  private read = false;                      // GitHub answered at least once
  private ended = new Set<string>();         // PRs GitHub says are merged or closed
  private stillOpen = new Map<string, number>();   // PRs off the board that were open, and when: read again after a while
  private file: string;
  constructor(dir: string, private ctx: CtxReviewRoom) {
    this.file = path.join(dir, 'reviews.json');
    try {
      if (existsSync(this.file)) {
        const j = JSON.parse(readFileSync(this.file, 'utf8'));
        if (j?.started && typeof j.started === 'object') this.started = startedOf(j.started);
        if (Array.isArray(j?.asked)) this.asked = j.asked.filter((x: unknown) => typeof x === 'string');
        if (Array.isArray(j?.approved)) this.approved = j.approved.filter((x: unknown) => typeof x === 'string');
      }
    } catch {}
  }
  private save() { const tmp = this.file + '.tmp'; writeFileSync(tmp, JSON.stringify({ started: this.started, asked: this.asked.slice(-500), approved: this.approved }), { mode: 0o600 }); renameSync(tmp, this.file); }

  /** The board: every review, with whether it has started */
  reviews(): Review[] {
    const folders = Object.fromEntries(Object.entries(this.started).map(([k, s]) => [k, s.folder]));
    return groupReviews(this.prs, folders, this.repoRooms.map(r => r.repo).filter((r): r is string => !!r));
  }
  /** The started reviews with something in them (their holograms), also before GitHub answers: its copy, something
   *  left in its folder or an open conversation there. Each with its PR's number and column */
  startedReviews(): { key: string; task?: string; folder: string; title: string; repos: string[]; number: number; column: ReviewColumn }[] {
    return Object.entries(this.started).filter(([, s]) => !this.empty(s))
      .map(([key, s]) => ({ key, ...(s.task ? { task: s.task } : {}), folder: s.folder, title: s.title, repos: [s.repo], number: s.number, column: s.column }));
  }
  /** Nothing in a started review: no copy, its folder missing or empty, no open conversation there and no unsent draft */
  private empty(s: Started) {
    return !s.dir && !this.conversationIn(s.folder) && (!existsSync(s.folder) || !readdirSync(s.folder).length) && !this.ctx.unsent?.(s.url);
  }

  /** What is stale now, for the one-time cleanup the Overseer confirms: reviews whose PR is merged or closed (`empty`:
   *  with nothing in them). An open PR's review never is, requested or not */
  stale(): { key: string; title: string; why: 'gone' | 'empty' }[] {
    return Object.entries(this.started).flatMap(([key, s]) =>
      this.ended.has(s.url) && !this.prs.some(x => x.url === s.url) ? [{ key, title: s.title, why: this.empty(s) ? 'empty' as const : 'gone' as const }] : []);
  }
  /** The cleanup the Overseer confirmed: each review retires (asking first if something was changed in its copy) */
  async cleanStale(keys: string[]) {
    for (const key of keys) if (this.started[key]) await this.retire(key, true).catch(e => console.error(`Review ${key}:`, String((e as Error).message).split('\n')[0]));
    this.save();
    this.publish();
  }
  private publish() { this.ctx.changed(this.reviews()); }

  private inProgress?: Promise<void>;
  poll() { return this.inProgress ??= this.round().finally(() => { this.inProgress = undefined; }); }

  private async round() {
    const c = await this.ctx.connection();
    if (!c.real) return;
    const j = await this.ctx.query(c.token);
    if (!j?.data || j.errors?.length) throw new Error(String(j?.errors?.[0]?.message ?? 'GitHub'));   // never retire on a failed read
    this.prs = reviewPRsOfGitHub(j).prs;
    this.repoRooms = await this.ctx.rooms();
    this.read = true;
    await this.readEnded();
    let changed = false;
    for (const key of Object.keys(this.started)) changed = await this.follow(key).catch(e => { console.error(`Review ${key}:`, String((e as Error).message).split('\n')[0]); return false; }) || changed;
    if (changed) this.save();
    this.publish();
  }

  /** Whether GitHub says the started reviews' PRs that left the board are merged or closed (a failed read: still open,
   *  so nothing retires on it; an open one is read again every 10 minutes) */
  private async readEnded() {
    const now = Date.now();
    const urls = [...new Set(Object.values(this.started).map(s => s.url))]
      .filter(u => !this.ended.has(u) && !this.prs.some(x => x.url === u) && !((this.stillOpen.get(u) ?? -Infinity) > now - 10 * 60_000));
    if (!urls.length || !this.ctx.states) return;
    const states = await this.ctx.states(urls).catch(e => { console.error('Review room, PR states:', String((e as Error).message).split('\n')[0]); return {} as Record<string, string>; });
    for (const u of urls) {
      if (states[u] === 'MERGED' || states[u] === 'CLOSED') { this.ended.add(u); this.stillOpen.delete(u); }
      else if (states[u]) this.stillOpen.set(u, now);
    }
  }

  /** Opens a review (the board's «Review», or `review_start`): its copy and its conversation, the copy made again if
   *  its folder went. The conversation's id */
  async open(key: string): Promise<string | undefined> {
    const p = this.prs.find(x => reviewKey(x) === key);
    if (!p && !this.started[key]) throw new Error(t('reviews.notFound', { key: key }));
    const failed = (n: number, repo: string) => (e: unknown) => this.ctx.notice(t('reviews.couldNotCheckOut', { number: n, repo, error: String((e as Error).message).split('\n')[0].slice(0, 160) }));
    if (!this.started[key] && p) {
      await this.start(key, p).catch(failed(p.number, p.repo));
      this.save();
      this.publish();
    } else if (!existsSync(this.started[key].folder) || (!this.started[key].dir && !readdirSync(this.started[key].folder).length)) {
      // its folder went (removed by hand) or never had a copy: made again, at the PR's head
      const s = this.started[key];
      if (s.dir && !existsSync(s.dir)) delete s.dir;
      this.repoRooms = await this.ctx.rooms();
      await this.copy(s, p ?? s).catch(failed(s.number, s.repo)).finally(() => mkdirSync(s.folder, { recursive: true }));
      if (p && s.dir) s.head = p.head;
      this.save();
      this.publish();
    }
    const s = this.started[key];
    const context = s.task && isJiraKey(s.task) ? await this.ctx.jira(s.task).catch(() => undefined) : undefined;
    return this.ctx.open(s.folder, this.prompt(key, context), false);
  }

  /** A PR's review by what a dweller writes (its URL, owner/repo#n, repo#n or its folder's name), opened as the board's
   *  «Review» does: its key and the conversation's id */
  async openRef(ref: string): Promise<{ key: string; folder: string; id?: string }> {
    const r = ref.trim(), url = r.match(/github\.com\/([^/\s]+\/[^/\s]+)\/pull\/(\d+)/i);
    const all = [...this.prs.map(p => ({ key: reviewKey(p), repo: p.repo, number: p.number })), ...Object.entries(this.started).map(([key, s]) => ({ key, repo: s.repo, number: s.number }))];
    const hit = all.find(x => url ? x.key === `${url[1].toLowerCase()}#${url[2]}`
      : [x.key, `${x.repo.split('/').pop()!.toLowerCase()}#${x.number}`, reviewPRFolder(x.repo, x.number).toLowerCase()].includes(r.toLowerCase()));
    if (!hit) throw new Error(t('reviews.notFound', { key: r }));
    const id = await this.open(hit.key);
    return { key: hit.key, folder: this.started[hit.key].folder, id };
  }

  /** The copy of a PR's review, starting the review (without its conversation) if it wasn't: for its AI review
   *  (prAiReview.ts), which runs in that review's conversation */
  async prepare(url: string): Promise<string> {
    const p = this.prs.find(x => x.url === url);
    if (!p) throw new Error(t('reviews.notFound', { key: url }));
    const key = reviewKey(p);
    if (!this.started[key]) { try { await this.start(key, p); } finally { this.save(); this.publish(); } }
    const s = this.started[key];
    // started without a copy (its room's remote wasn't read yet, or the room came later): the rooms again, and its copy
    // if the folder is still empty (nothing of the Overseer's in it)
    if (!s.dir && (!existsSync(s.folder) || !readdirSync(s.folder).length)) {
      this.repoRooms = await this.ctx.rooms();
      try { await this.copy(s, p); } finally { this.save(); this.publish(); }
    }
    if (!s.dir) throw new Error(t('reviewer.prNoRoom', { repo: p.repo }));
    if (s.dir !== s.folder) throw new Error(t('reviewer.prSharedFolder', { pr: key }));
    return s.dir;
  }

  /** A room was just made (an «Open room» clone): its PRs stop being «no room» on the board now, not at the next round */
  async roomsChanged() { this.repoRooms = await this.ctx.rooms(); this.publish(); }

  /** The started review whose folder holds `cwd` (a conversation's): its PR and folder, for its review page
   *  (prAiReview.ts), also before GitHub answers. Not those sharing a folder from when a review was a task */
  reviewOf(cwd: string): { pr: ReviewPR; folder: string } | undefined {
    const s = Object.values(this.started).find(x => inside(x.folder, cwd));
    if (!s || (s.dir && s.dir !== s.folder)) return undefined;
    const pr = this.prs.find(x => x.url === s.url)
      ?? { repo: s.repo, number: s.number, url: s.url, title: s.title, author: '', draft: false, branch: '', head: s.head, base: '', updated: 0, requested: false, reviewed: false };
    return { pr, folder: s.folder };
  }

  /** «Done with this review»: retires its copies and folder now (asking first if something was changed in them) */
  async finish(key: string) {
    if (!this.started[key]) return;
    await this.retire(key, true);
    this.save();
    this.publish();
  }

  private prompt(key: string, task?: TaskContext): string {
    const s = this.started[key];
    const p = this.prs.find(x => x.url === s.url);
    const pr = t('reviews.promptPR', { repo: s.repo, number: s.number, title: p?.title ?? s.title, author: p?.author ?? '—', url: s.url, base: p?.base ?? '—', branch: p?.branch ?? '—',
      head: (p?.head ?? s.head).slice(0, 12) || '—',
      where: !s.dir ? t('reviews.promptNoWorktree', { repo: s.repo, number: s.number }) : s.dir === s.folder ? t('reviews.promptHere') : path.relative(s.folder, s.dir) })
      + (this.ctx.aiPage?.(s.url) ? t('reviews.promptAiPage', { page: this.ctx.aiPage(s.url)! }) : '');
    const jira = task?.title ? t('reviews.promptJira', { key: s.task!, title: task.title, state: task.status ?? '—', epic: task.epic ?? '—', description: (task.description ?? '').slice(0, 6000) || '—' })
      : s.task && isJiraKey(s.task) ? t('reviews.promptJiraRead', { key: s.task }) : t('reviews.promptNoTask');
    return t('reviews.prompt', { key: key, pr, jira, repo: s.repo, number: s.number });
  }

  /** Starts a review: its folder is the PR's copy, fetched from GitHub and detached at its head (a plain folder when
   *  its repo has no room) */
  private async start(key: string, p: ReviewPR) {
    const folder = path.join(this.ctx.root(), reviewPRFolder(p.repo, p.number));
    const task = reviewTask(p);
    const s: Started = { folder, url: p.url, head: p.head, column: reviewColumn(p), number: p.number, repo: p.repo, title: p.title, ...(task ? { task } : {}) };
    this.started[key] = s;
    try { await this.copy(s, p); } finally { mkdirSync(folder, { recursive: true }); }
  }
  /** The PR's copy in a started review's folder, when its repo has a room */
  private async copy(s: Started, p: Pick<ReviewPR, 'repo' | 'number' | 'head'>) {
    const room = this.repoRooms.find(r => r.repo === p.repo.toLowerCase());
    if (!room) return;
    if (!existsSync(path.join(s.folder, '.git'))) {
      try {
        await makeCopy(this.ctx.git, room.path, s.folder);
        await this.ctx.git(s.folder, ['fetch', '--no-tags', 'origin', `pull/${p.number}/head`]);
        await this.ctx.git(s.folder, ['checkout', '-q', '--detach', p.head]);
      } catch (e) { await fs.rm(path.join(s.folder, '.git'), { recursive: true, force: true }); throw e; }
    }
    s.dir = s.folder;
  }

  /** A copy from before (a worktree of its repo room) is made again as a copy of its own, at the same head, once no
   *  conversation is open in it and nothing was changed, committed or left loose in it; otherwise it stays as it is */
  private async migrate(s: Started, p: ReviewPR): Promise<boolean> {
    const dir = s.dir;
    if (!dir || dir !== s.folder || !legacyCopy(dir) || this.conversationIn(dir) || !inside(this.ctx.root(), dir)) return false;
    if (!(await this.clean(dir, s.head).catch(() => false))) return false;
    if ((await this.ctx.git(dir, ['status', '--porcelain', '--untracked-files=normal', '--ignored'])).trim()) return false;
    await removeCopy(this.ctx.git, this.ctx.root(), dir);
    delete s.dir;
    await this.copy(s, { ...p, head: s.head }).finally(() => mkdirSync(s.folder, { recursive: true }));
    return true;
  }

  /** What changed in a started review since the last round, to its copy and its conversation */
  private async follow(key: string): Promise<boolean> {
    const s = this.started[key];
    const p = this.prs.find(x => x.url === s.url);
    // off the board: it retires only once merged or closed; an open PR's review stays (no longer requested, or not
    // read yet) until «Done with this review»
    if (!p) return this.ended.has(s.url) ? this.retire(key, false) : false;
    const news: string[] = [];
    let changed = await this.migrate(s, p).catch(e => { console.error(`Review ${key}:`, String((e as Error).message).split('\n')[0]); return false; });
    const column = reviewColumn(p);
    if (s.head !== p.head) {
      const moved = s.dir ? await this.moveTo(s.dir, s.head, p) : false;
      // a copy moved under an AI review: it reviews the new commits in that same conversation (prAiReview.ts)
      if (!moved || !this.ctx.aiFollows?.(s.url)) news.push(t(moved || !s.dir ? 'reviews.newCommits' : 'reviews.newCommitsNotMoved', { repo: p.repo, number: p.number, before: s.head.slice(0, 7), now: p.head.slice(0, 7) }));
      s.head = p.head; changed = true;
    }
    if (column === 'review' && s.column !== 'review' && p.requested) news.push(t('reviews.requestedAgain', { repo: p.repo, number: p.number, author: p.author }));
    if (s.column !== column) { s.column = column; changed = true; }
    if (s.title !== p.title) { s.title = p.title; changed = true; }
    if (news.length) await this.ctx.tell(s.folder, t('reviews.update', { key: key, changes: news.map(n => `- ${n}`).join('\n') })).catch(() => false);
    return changed;
  }

  /** Moves a copy to the PR's new head if nothing was changed or committed in it */
  private async moveTo(dir: string, head: string, p: ReviewPR): Promise<boolean> {
    if (!(await this.clean(dir, head))) return false;
    await this.ctx.git(dir, ['fetch', '--no-tags', 'origin', `pull/${p.number}/head`]);
    await this.ctx.git(dir, ['checkout', '-q', '--detach', p.head]);
    return true;
  }
  private async clean(dir: string, head: string): Promise<boolean> {
    const status = (await this.ctx.git(dir, ['status', '--porcelain', '--untracked-files=no'])).trim();
    const own = (await this.ctx.git(dir, ['rev-list', '--count', `${head}..HEAD`]).catch(() => '0')).trim();
    return !status && (own === '0' || own === '');
  }

  private conversationsIn(dir: string) {
    return this.ctx.sessions().filter(x => x.state !== 'closed' && inside(dir, x.worktree ?? x.cwd));
  }
  private conversationIn(dir: string) { return this.conversationsIn(dir).length > 0; }
  /** Work not sent in a review, which asks the Overseer before it goes: changes, commits or files left in its copy (or
   *  in its folder, when it has none) and a review draft not posted. Each said for the question */
  private async workLeft(s: Started): Promise<string[]> {
    const left: string[] = [];
    if (s.dir && existsSync(s.dir)) {
      const status = (await this.ctx.git(s.dir, ['status', '--porcelain', '--untracked-files=normal']).catch(() => '')).trim();
      const own = (await this.ctx.git(s.dir, ['rev-list', '--count', `${s.head}..HEAD`]).catch(() => '0')).trim();
      if (status || (own !== '0' && own !== '')) left.push(t('reviews.leftChanges', { where: path.basename(s.dir) }));
    } else if (!s.dir && !this.shared(s) && existsSync(s.folder) && readdirSync(s.folder).length) left.push(t('reviews.leftFiles', { where: path.basename(s.folder) }));
    if (this.ctx.unsent?.(s.url)) left.push(t('reviews.leftDraft'));
    return left;
  }
  private async removeDir(dir: string) {
    if (!existsSync(dir)) return;
    const loose = (await this.ctx.git(dir, ['status', '--porcelain', '-z', '--untracked-files=normal']).catch(() => '')).split('\0')
      .filter(l => l.startsWith('?? ')).map(l => path.join(dir, l.slice(3)));
    if (loose.length) await this.ctx.trash(loose);
    if (inside(this.ctx.root(), dir)) await removeCopy(this.ctx.git, this.ctx.root(), dir);
  }

  /** Its folder is also another review's (from when a review was a task across repos): it stays for that one */
  private shared(s: Started) { return Object.values(this.started).some(x => x !== s && x.folder === s.folder); }

  /** Retires a review: its copy and its folder (what isn't git's goes to the Trash; a folder shared with another
   *  review, from when one was a task, stays for it). With a working conversation there it waits; with work left in
   *  the copy it asks the Overseer once; then an idle conversation there is closed and everything goes */
  private async retire(key: string, byHand: boolean): Promise<boolean> {
    const s = this.started[key];
    const approved = this.approved.includes(key);
    const open = this.conversationsIn(s.folder);
    if (open.some(working) || (open.length && !this.ctx.close)) { if (byHand) this.ctx.notice(t('reviews.closeConversationFirst', { key: key })); return false; }
    const left = approved ? [] : await this.workLeft(s);
    if (left.length) {
      const asked = `${key}|${path.basename(s.dir ?? s.folder)}`;
      if (!byHand && this.asked.includes(asked)) return false;
      this.asked.push(asked);
      this.ctx.ask(t('reviews.workLeft', { key: key, what: left.join('; ') }), async () => {
        if (!this.started[key]) return;
        this.approved.push(key);
        await this.retire(key, true);
        this.save();
        this.publish();
      });
      return true;
    }
    for (const x of open) await this.ctx.close!(x.id);
    if (this.conversationIn(s.folder)) return false;   // one didn't close: next round
    if (s.dir) await this.removeDir(s.dir);
    delete this.started[key];
    if (!this.shared(s)) {
      const loose = existsSync(s.folder) ? readdirSync(s.folder).map(n => path.join(s.folder, n)) : [];
      if (loose.length) await this.ctx.trash(loose);
      rmSync(s.folder, { recursive: true, force: true });
    }
    this.approved = this.approved.filter(k => k !== key);
    this.ctx.notice(t('reviews.retired', { key: key }));
    return true;
  }

  /** Whether GitHub has answered yet (before, the board says it is reading) */
  get ready() { return this.read; }
}
