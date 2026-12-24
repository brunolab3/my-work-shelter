// The AI review of a compare page, on demand: «🔍 Review» on the page starts a fresh Claude Code conversation (the
// player's own account, like every dweller; Sonnet at medium effort) that sees only the change and its Jira task, never
// the dweller's conversation. Each repo room has one reviewer: a copy of its repo in the Review room's folder
// (reviewCopy.ts: nothing of it in the room's .git), detached at the head under review, shown there as a hologram with
// that room dweller's look while it reviews. It takes one review at a time, the rest wait queued, and every review is a
// new conversation. Read-only: its only way out is `report_findings`, which writes up to MAX_FINDINGS findings into the
// page's sidecar (server/compare.ts; server/page/notes.js draws them on the lines) and hands them to the requester: the
// conversation that made the page (compare history), as a message from the game that waits for its turn or resumes it
// (main.ts: scheduled.hold). A review that fails or ends without a report tells the requester so in one line. Then the
// reviewer retires: its conversation closes and its copy goes, unless the room has another page queued, which reuses
// the copy (a checkout of the new head instead of a new copy and a full checkout). When an earlier review's head is an
// ancestor, only the new commits are reviewed (a merge of the default branch among them: only how it was resolved,
// mergedBase). A turn over REVIEW_TIME_LIMIT fails and is told. Advisory: the push gate never waits for it
// (shared/compareReview.ts).
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { COMPARES_FOLDER, mergedBase, readHistory, type CompareRecord, readSidecar, writeSidecar, sidecarOf } from './compare.ts';
import { MCP } from './mcpServers.ts';
import { cleanFindings, reviewFrom, MAX_FINDINGS, type CompareReview, type Finding, type PRRef } from '../shared/compareReview.ts';
import { worktreeTask } from '../shared/tasks.ts';
import { t } from '../shared/language.ts';
import { legacyCopy, makeCopy, removeCopy } from './reviewCopy.ts';

export const REVIEWER_MODEL = 'sonnet', REVIEWER_EFFORT = 'medium';
/** A reviewer turn takes under a minute (measured Dec 2026): one still going after this fails, so a stuck turn never
 *  holds its room's queue */
export const REVIEW_TIME_LIMIT = 10 * 60_000;
/** What a reviewer conversation may use: reading the copy and git's read commands, the code-review skill (and its
 *  helpers) and its report. Everything else is denied without asking */
export const REVIEWER_TOOLS = ['Read', 'Grep', 'Glob', 'Skill', 'Agent', 'Task', 'TodoWrite',
  'Bash(git diff:*)', 'Bash(git log:*)', 'Bash(git show:*)', 'Bash(git status:*)', 'Bash(git blame:*)', `mcp__${MCP.compareReviewer}__report_findings`];

/** A repo room's reviewer: its copy, who it looks like, and the page it reviews now */
export interface Reviewer { roomId: string; folder: string; author?: string; repo: string; file?: string; sessionId?: string }
/** Who asked for a page's review: the conversation that made the page, by its Claude Code id, and its worktree */
export interface Requester { claudeId: string; worktree: string; branch: string }

export interface CtxCompareReview {
  root(): string;                                      // the Review room's folder
  git(cwd: string, args: string[]): Promise<string>;   // throws if the command fails
  /** the repo room that holds a worktree, and its dweller (whose look the hologram takes) */
  roomOf(worktree: string): { id: string; author?: string } | undefined;
  rooms(): string[];                                   // the repo rooms' ids
  jira(key: string): Promise<{ title?: string; description?: string } | undefined>;
  /** a new reviewer conversation for `file` in the reviewer's folder: its session id */
  start(r: Reviewer, file: string, prompt: string): Promise<string>;
  close(sessionId: string): void;                      // a reviewer conversation that is done
  changed(): void;                                     // the Review room's holograms
  done(file: string, branch: string, findings: number): void;   // a review handed in its findings: told to the Overseer
  /** a message from the game to the requester's conversation: when its turn ends, or resumed if it is closed */
  tell(to: Requester, text: string): void;
}

const inside = (dir: string, p: string) => (path.resolve(p) + path.sep).startsWith(path.resolve(dir) + path.sep);
const reviewerFolder = (root: string, roomId: string) => path.join(root, 'reviewer-' + roomId.replace(/[^\w.-]+/g, '-'));
/** A folder inside a compare reviewer's copy (`reviewer-<room>` in the Review room's folder), even once it has retired:
 *  a conversation there is a reviewer's, also when the Overseer resumes it */
export const inReviewerFolder = (root: string, dir: string) => { const r = path.relative(path.resolve(root), path.resolve(dir)).split(path.sep)[0]; return !!r && r.startsWith('reviewer-') && inside(root, dir); };
const firstLine = (e: unknown) => String((e as Error)?.message ?? e).split('\n')[0].slice(0, 300);

export class CompareReviewer {
  private reviewers: Record<string, Reviewer> = {};   // by repo room
  private queue: Record<string, string[]> = {};       // compare pages waiting, by repo room, in order
  /** rooms whose reviewer is reviewing now, with its conversation ('' while it starts): only that one's end frees it */
  private active = new Map<string, string>();
  private preparing = new Map<string, string>();     // the page whose copy and checkout are being made, by repo room
  private file: string;
  constructor(dir: string, private ctx: CtxCompareReview, private folder = COMPARES_FOLDER, private history = path.join(folder, 'history.jsonl'), private limit = REVIEW_TIME_LIMIT) {
    this.file = path.join(dir, 'compare-reviews.json');
    try {
      if (existsSync(this.file)) {
        const j = JSON.parse(readFileSync(this.file, 'utf8'));
        if (j?.reviewers && typeof j.reviewers === 'object') this.reviewers = j.reviewers;
        if (j?.queue && typeof j.queue === 'object') this.queue = j.queue;
      }
    } catch {}
  }
  private save() { const tmp = this.file + '.tmp'; writeFileSync(tmp, JSON.stringify({ reviewers: this.reviewers, queue: this.queue }), { mode: 0o600 }); renameSync(tmp, this.file); }

  /** The holograms of the Review room: one per repo room with a reviewer copy */
  list(): Reviewer[] { return Object.values(this.reviewers).filter(r => existsSync(r.folder)); }
  /** Only compare pages of the game's folder, with their sidecar */
  private page(p: unknown): string | undefined {
    const f = path.resolve(String(p ?? ''));
    return path.dirname(f) === path.resolve(this.folder) && f.endsWith('.html') && existsSync(sidecarOf(f)) ? f : undefined;
  }

  /** What the page shows: whether it can be reviewed (a worktree of a repo room), its review and its place in the queue */
  async state(p: unknown): Promise<{ reviewable: boolean; review?: CompareReview; ahead?: number; preparing?: boolean; pr?: PRRef; owner?: string } | null> {
    const f = this.page(p); if (!f) return null;
    const s = await readSidecar(f); const part = s?.parts[0];
    const room = part?.head ? this.ctx.roomOf(part.worktree) : undefined;
    const ahead = room ? (this.queue[room.id] ?? []).indexOf(f) : -1;
    // a PR's page (prAiReview.ts): its notes go to the conversation that reviews it
    if (s?.pr) return { reviewable: false, review: s.review, pr: s.pr, owner: s.review?.sessionId };
    return { reviewable: !!room, review: s?.review, ...ahead >= 0 ? { ahead: ahead + (this.active.has(room!.id) ? 1 : 0) } : {},
      ...room && this.preparing.get(room.id) === f ? { preparing: true } : {} };
  }

  /** «🔍 Review»: queued for its room's reviewer, at the page's head */
  async start(p: unknown): Promise<CompareReview> {
    const f = this.page(p); if (!f) throw new Error(t('reviewer.notACompare'));
    const s = await readSidecar(f); const part = s?.parts[0];
    const room = part?.head ? this.ctx.roomOf(part.worktree) : undefined;
    if (!s || !part || !room) throw new Error(t('reviewer.notReviewable'));
    if (s.review?.state === 'reviewing' || s.review?.state === 'queued') return s.review;
    const review: CompareReview = { ...s.review ?? { from: '', anchor: part.head, findings: [] }, state: 'queued', head: part.head, queuedAt: Date.now(), startedAt: Date.now(), error: undefined, finishedAt: undefined, sessionId: undefined };
    await this.write(f, review);
    const q = this.queue[room.id] ??= [];
    if (!q.includes(f)) { q.push(f); this.save(); }
    void this.pump(room.id);
    return review;
  }

  /** The next page of a room's queue, if its reviewer is free */
  async pump(roomId?: string) {
    for (const id of roomId ? [roomId] : Object.keys(this.queue)) {
      const q = this.queue[id];
      if (!q?.length || this.active.has(id)) continue;
      const f = q.shift()!;
      if (!q.length) delete this.queue[id];
      this.active.set(id, ''); this.preparing.set(id, f); this.save();
      const ok = await this.run(id, f).finally(() => this.preparing.delete(id)).catch(async e => {
        const s = await readSidecar(f);
        if (s?.review) { await this.write(f, { ...s.review, state: 'failed', error: firstLine(e), finishedAt: Date.now() }); await this.failed(f, firstLine(e)); }
        return false;
      });
      if (!ok) { this.active.delete(id); await this.retire(id); void this.pump(id); }
    }
  }

  /** Reviews `f` with the room's reviewer: its copy at the page's head and a new conversation. False if it didn't start */
  private async run(roomId: string, f: string): Promise<boolean> {
    const s = await readSidecar(f); const part = s?.parts[0];
    const room = part?.head ? this.ctx.roomOf(part.worktree) : undefined;
    if (!s || !part || room?.id !== roomId || s.review?.state !== 'queued') return false;
    const { worktree, branch, base, head } = part;   // the page's head now: it may have been made again while queued
    const repo = path.basename((await this.ctx.git(worktree, ['rev-parse', '--path-format=absolute', '--git-common-dir']).catch(() => worktree)).trim().replace(/\/\.git$/, ''));
    const folder = this.reviewers[roomId]?.folder ?? reviewerFolder(this.ctx.root(), roomId);
    if (!inside(this.ctx.root(), folder)) throw new Error(t('reviewer.notReviewable'));
    // a reviewer from before (a worktree of the room) is made again as a copy: it only ever holds the head under review
    if (legacyCopy(folder) || (existsSync(folder) && !existsSync(path.join(folder, '.git')))) await removeCopy(this.ctx.git, this.ctx.root(), folder);
    if (!existsSync(folder)) await makeCopy(this.ctx.git, worktree, folder);
    await this.ctx.git(folder, ['checkout', '-q', '--detach', '--force', head]);
    // the base by its commit: the copy has none of the room's branches
    const baseAt = (await this.ctx.git(worktree, ['rev-parse', '--verify', '--quiet', `${base}^{commit}`]).catch(() => '')).trim() || base;
    const mergeBase = part.since || (await this.ctx.git(folder, ['merge-base', baseAt, head]).catch(() => baseAt)).trim() || baseAt;   // since: the page's own start (a merge of the default branch)
    const reviewed = s.review.reviewed;
    const after = !!reviewed && await this.ctx.git(folder, ['merge-base', '--is-ancestor', reviewed, head]).then(() => true, () => false);
    const scope = reviewFrom(reviewed, mergeBase, head, after), { incremental } = scope;
    // new commits that merged the default branch: from the last review's head merged with it, so its changes stay out
    const from = incremental ? (await mergedBase(worktree, reviewed!, head)).since || scope.from : scope.from;
    const key = worktreeTask({ path: worktree, branch });
    const task = key ? await this.ctx.jira(key).catch(() => undefined) : undefined;
    const r: Reviewer = { ...this.reviewers[roomId], roomId, folder, author: room.author, repo, file: f };
    this.reviewers[roomId] = r; this.save(); this.ctx.changed();
    const prompt = t('reviewer.prompt', {
      repo, branch, from: from.slice(0, 12), head: head.slice(0, 12), max: MAX_FINDINGS,
      scope: t(incremental ? 'reviewer.scopeNew' : 'reviewer.scopeAll'),
      uncommitted: part.uncommitted ? t('reviewer.uncommittedLeftOut') : '',
      task: task?.title ? t('reviewer.task', { key: key!, title: task.title, description: (task.description ?? '').slice(0, 6000) || '—' }) : '',
    });
    // findings of earlier reviews stay when only the new commits are reviewed (they already follow the head)
    const review: CompareReview = { state: 'reviewing', head, from, anchor: head, reviewed, queuedAt: s.review.queuedAt, startedAt: Date.now(), findings: incremental ? s.review.findings : [] };
    await this.write(f, review);
    const id = await this.ctx.start(r, f, prompt);
    r.sessionId = id; this.active.set(roomId, id); this.save();
    await this.write(f, { ...review, sessionId: id });
    setTimeout(() => { void this.overdue(id); }, this.limit).unref();
    return true;
  }

  /** A turn still reviewing past the time limit: failed (told to the requester) and closed, and the room goes on */
  private async overdue(sessionId: string) {
    const r = Object.values(this.reviewers).find(x => x.sessionId === sessionId);
    if (!r || this.active.get(r.roomId) !== sessionId) return;
    await this.ended(sessionId, t('reviewer.timedOut', { min: Math.round(this.limit / 60_000) }));
  }

  /** After a restart: a review that was running lost its conversation and failed (told, its reviewer retired); the
   *  queues go on */
  async resume() {
    const cut: string[] = [];
    for (const r of Object.values(this.reviewers)) {
      const s = r.file ? await readSidecar(r.file).catch(() => undefined) : undefined;
      if (r.file && s?.review?.state === 'reviewing') {
        await this.write(r.file, { ...s.review, state: 'failed', error: t('reviewer.interrupted'), finishedAt: Date.now() });
        await this.failed(r.file, t('reviewer.interrupted'));
        cut.push(r.roomId);
      }
    }
    for (const [id, q] of Object.entries(this.queue)) {
      const still = (await Promise.all(q.map(async f => ((await readSidecar(f).catch(() => undefined))?.review?.state === 'queued' ? f : '')))).filter(Boolean);
      if (still.length) this.queue[id] = still; else delete this.queue[id];
    }
    this.save();
    for (const id of cut) await this.retire(id);
    void this.pump();
  }

  /** The reviewer's report (its MCP tool): only from the conversation reviewing that page now */
  async report(f: string, sessionId: string, findings: unknown): Promise<string> {
    const s = await readSidecar(f);
    if (!s?.review || s.review.sessionId !== sessionId || s.review.state !== 'reviewing') return t('reviewer.reportNotExpected');
    const stamp = Date.now().toString(36);
    const found = cleanFindings(findings, i => `${stamp}-${i}`);
    await this.write(f, { ...s.review, state: 'done', reviewed: s.review.head, finishedAt: Date.now(), findings: [...s.review.findings, ...found] });
    this.ctx.done(f, s.parts[0]?.branch ?? '', found.length);
    const to = await this.requester(f);
    if (to) this.ctx.tell(to, findingsText(f, s.parts[0]?.branch ?? to.branch, found));
    // its turn should end with the report: closed in case it goes on (the end retires it)
    setTimeout(() => this.ctx.close(sessionId), 2_000).unref();
    return t('reviewer.reportSaved', { n: found.length });
  }

  /** The conversation that made the page (the newest compare of it): whose review it is */
  async requester(f: string): Promise<Requester | undefined> {
    const made = (await readHistory(this.history)).filter(r => path.resolve(r.file) === path.resolve(f)).reduce<CompareRecord | undefined>((m, r) => (!m || r.ts >= m.ts ? r : m), undefined);
    return made && { claudeId: made.claudeId, worktree: made.worktree, branch: made.branch };
  }
  private async failed(f: string, error: string) {
    const to = await this.requester(f).catch(() => undefined);
    if (to) this.ctx.tell(to, t('reviewer.toRequesterFailed', { error, page: f }));
  }

  /** A room's reviewer once its review is over: its conversation closed and its copy gone, unless a page of the room
   *  waits, which reuses the copy */
  private async retire(roomId: string) {
    const r = this.reviewers[roomId]; if (!r) return;
    if (r.sessionId) this.ctx.close(r.sessionId);
    if (this.queue[roomId]?.length) { r.sessionId = undefined; this.save(); return; }
    await removeCopy(this.ctx.git, this.ctx.root(), r.folder).catch(() => {});
    delete this.reviewers[roomId]; this.save(); this.ctx.changed();
  }

  /** A reviewer conversation finished its turn (or closed): a review still running without a report failed (told to
   *  the requester), the reviewer retires and the room's queue goes on. Only the conversation reviewing now frees the
   *  room */
  async ended(sessionId: string, error?: string) {
    const r = Object.values(this.reviewers).find(x => x.sessionId === sessionId); if (!r) return;
    const s = r.file ? await readSidecar(r.file) : undefined;
    if (r.file && s?.review?.state === 'reviewing' && s.review.sessionId === sessionId) {
      const why = error?.split('\n')[0].slice(0, 300) || t('reviewer.endedWithoutReport');
      await this.write(r.file, { ...s.review, state: 'failed', error: why, finishedAt: Date.now() });
      await this.failed(r.file, why);
    }
    if (this.active.get(r.roomId) !== sessionId) return;
    this.active.delete(r.roomId);
    await this.retire(r.roomId);
    void this.pump(r.roomId);
  }
  isReviewer(sessionId: string) { return Object.values(this.reviewers).some(x => x.sessionId === sessionId); }

  /** The Overseer dismissed a finding (or brought it back), or used it (as a note or sent to the dweller) */
  async mark(p: unknown, id: unknown, how: unknown): Promise<CompareReview | undefined> {
    const f = this.page(p); if (!f || (how !== 'dismissed' && how !== 'used' && how !== 'restored')) return undefined;
    const s = await readSidecar(f); if (!s?.review) return undefined;
    const findings = s.review.findings.map(x => x.id !== id ? x : how === 'restored' ? { ...x, dismissed: undefined } : { ...x, [how]: true });
    return this.write(f, { ...s.review, findings });
  }

  /** The reviewer's tool, for the conversation reviewing `file` */
  mcp(file: string, sessionId: string) { return reportServer(findings => this.report(file, sessionId, findings)); }

  /** Reviewers with nothing left to do: idle, nothing queued, and the worktree of the page they reviewed gone (its task
   *  finished) or their room gone */
  async stale(): Promise<Reviewer[]> {
    const rooms = new Set(this.ctx.rooms()), out: Reviewer[] = [];
    for (const [id, r] of Object.entries(this.reviewers)) {
      if (this.active.has(id) || this.queue[id]?.length) continue;
      const worktree = r.file ? (await readSidecar(r.file).catch(() => undefined))?.parts[0]?.worktree : undefined;
      if (!rooms.has(id) || !worktree || !existsSync(worktree)) out.push(r);
    }
    return out;
  }
  /** Stale reviewers leave with their copy */
  async prune() {
    let changed = false;
    for (const r of await this.stale()) {
      const id = r.roomId;
      if (this.active.has(id) || this.queue[id]?.length) continue;
      await removeCopy(this.ctx.git, this.ctx.root(), r.folder).catch(() => {});
      delete this.reviewers[id]; delete this.queue[id]; changed = true;
    }
    if (changed) { this.save(); this.ctx.changed(); }
  }

  private async write(f: string, review: CompareReview) {
    const s = await readSidecar(f);
    if (s) await writeSidecar(f, { ...s, review });
    return review;
  }
}

/** The findings for the requester: one line each with its severity and place, and the page */
export function findingsText(page: string, branch: string, found: Finding[]): string {
  if (!found.length) return t('reviewer.toRequesterNone', { branch, page });
  const lines = found.map(x => `- [${x.severity}] ${x.file}:${x.line}: ${x.summary}${x.scenario ? ` (${x.scenario})` : ''}`);
  return t('reviewer.toRequester', { branch, page, n: found.length, findings: lines.join('\n') });
}

/** `report_findings`, the only game tool of a reviewer conversation (this one and prAiReview.ts) */
export function reportServer(report: (findings: unknown) => Promise<string>) {
  return createSdkMcpServer({
    name: MCP.compareReviewer, version: '1.0.0',
    tools: [tool('report_findings', t('reviewer.toolDescription', { max: MAX_FINDINGS }), {
      findings: z.array(z.object({
        file: z.string().describe(t('reviewer.paramFile')), line: z.number().int().describe(t('reviewer.paramLine')),
        severity: z.enum(['high', 'medium', 'low']), summary: z.string().describe(t('reviewer.paramSummary')),
        scenario: z.string().describe(t('reviewer.paramScenario')),
      })).max(MAX_FINDINGS),
    }, async ({ findings }) => ({ content: [{ type: 'text' as const, text: await report(findings) }] }))],
  });
}
