// The AI review of someone else's PR (the Review room's board, «🔍 AI review»), in that PR's review (reviewRoom.ts): its
// copy (`<repo>-<n>`, started if it wasn't) and its conversation, so one hologram per PR (⏳ while it waits for the
// Overseer). That conversation, resumed read-only on Opus, makes a first pass (`report_findings` into a compare page of
// the PR, the same cards as compareReview.ts), waits for the Overseer's notes from that page, then is resumed without
// the limits to draft and post the GitHub review (`reviewGate` asks first). The Review room moves the copy when the
// author pushes; the same conversation then reviews only the new commits. They run in parallel, never queued.
// Read-only towards GitHub but for the posts `reviewGate` lets through: `git fetch` with the Overseer's credentials.
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { SessionSummary } from '../shared/protocol.ts';
import { readSidecar, writeSidecar } from './compare.ts';
import { reportServer } from './compareReview.ts';
import { cleanFindings, reviewFrom, MAX_FINDINGS, type CompareReview, type PRAiReview, type PRRef } from '../shared/compareReview.ts';
import { type ReviewPR } from '../shared/reviews.ts';
import { branchTask, textKey } from '../shared/tasks.ts';
import { t } from '../shared/language.ts';

export const PR_REVIEWER_MODEL = 'opus', PR_REVIEWER_EFFORT = 'medium';

/** One PR's AI review, as saved: its review's copy, its page and its conversation. `state` mirrors the page's review */
export interface PRAi {
  pr: PRRef; branch: string; base: string; roomId: string;
  folder: string; file: string; head: string; state: CompareReview['state']; findings: number;
  sessionId?: string; claudeId?: string;
}

export interface CtxPRAiReview {
  root(): string;                                      // the Review room's folder
  /** the PR's review copy (its folder, a worktree at the PR's head), starting its review if it wasn't */
  prepare(p: ReviewPR): Promise<string>;
  /** the Claude Code id of the last conversation in a folder, if any */
  last(folder: string): Promise<string | undefined>;
  git(cwd: string, args: string[]): Promise<string>;   // throws if the command fails
  /** the repo room of a GitHub repo (owner/name) and its main copy */
  room(repo: string): Promise<{ id: string; path: string } | undefined>;
  /** why a GitHub repo has no repo room (a room whose origin is another repo, or unreadable): the notice */
  noRoom?(repo: string): Promise<string>;
  /** the PR's compare page, made from its worktree: its file */
  build(worktree: string, o: { base: string; name: string; title: string; pr: PRRef }): Promise<string>;
  jira(key: string): Promise<{ title?: string; description?: string } | undefined>;
  /** its conversation in `folder`, the Review room dweller's (the hologram keeps the repo room dweller's look): read-only on `file` (`review`) or drafting; resuming `resume` (a Claude Code
   *  conversation id) after closing those in `close`. Returns the game's session id */
  start(o: { folder: string; prompt: string; file: string; mode: 'review' | 'draft'; resume?: string; close: string[] }): Promise<string>;
  session(id: string): SessionSummary | undefined;
  sessions(): SessionSummary[];
  changed(): void;                                     // the Review room's holograms and board
  notice(text: string): void;
}

const inside = (dir: string, p: string) => (path.resolve(p) + path.sep).startsWith(path.resolve(dir) + path.sep);
const busy = (s?: SessionSummary) => !!s && ['starting', 'working', 'waiting'].includes(s.state);
const firstLine = (e: unknown) => String((e as Error)?.message ?? e).split('\n')[0].slice(0, 300);
const label = (pr: PRRef) => `${pr.repo}#${pr.number}`;
const pageNameOf = (pr: PRRef) => `pr-${pr.repo}-${pr.number}`;   // one compare page per PR: its AI review's and «Compare»'s
// before the AI review shared the PR's review, it had a copy of its own (`ai-<repo>-<n>`): retired on the next round
const ownCopy = (e: PRAi) => path.basename(e.folder).startsWith('ai-');

export class PRAiReviews {
  private list_: Record<string, PRAi> = {};   // by PR url
  private shown = '';                          // the holograms last published
  private file: string;
  constructor(dir: string, private ctx: CtxPRAiReview) {
    this.file = path.join(dir, 'pr-ai-reviews.json');
    try { if (existsSync(this.file)) { const j = JSON.parse(readFileSync(this.file, 'utf8')); if (j?.reviews && typeof j.reviews === 'object') this.list_ = j.reviews; } } catch {}
  }
  private save() { const tmp = this.file + '.tmp'; writeFileSync(tmp, JSON.stringify({ reviews: this.list_ }), { mode: 0o600 }); renameSync(tmp, this.file); }
  private of(sessionId: string) { return Object.values(this.list_).find(e => e.sessionId === sessionId); }
  private conversationsIn(e: PRAi) { return this.ctx.sessions().filter(s => s.state !== 'closed' && inside(e.folder, s.worktree ?? s.cwd)); }

  /** The board's view of a PR's AI review */
  ofPR(url: string): PRAiReview | undefined {
    const e = this.list_[url];
    return e && { state: e.state, page: e.file, findings: e.findings };
  }
  /** Whether it reviews the PR's new commits in its review's conversation itself (the Review room then doesn't tell them) */
  follows(url: string) { const e = this.list_[url]; return !!e && !ownCopy(e); }
  /** The page of a PR, for the Review room's own conversation */
  page(url: string): string | undefined { return this.list_[url]?.file || undefined; }

  /** Whether the review in `folder` waits for the Overseer's notes (⏳ on its hologram) */
  waiting(folder: string) { return Object.values(this.list_).some(e => e.state === 'waiting' && path.resolve(e.folder) === path.resolve(folder)); }
  private publish(force = false) {
    const now = JSON.stringify(Object.values(this.list_).map(e => [e.folder, e.state]));
    if (force || now !== this.shown) { this.shown = now; this.ctx.changed(); }
  }

  /** «🔍 AI review» on the board (also «retry»): in the PR's review (started if it wasn't), its page and a read-only
   *  pass of its conversation */
  async start(p: ReviewPR): Promise<PRAiReview> {
    const was = this.list_[p.url];
    if (was && !ownCopy(was) && (was.state === 'reviewing' || busy(was.sessionId ? this.ctx.session(was.sessionId) : undefined))) return this.ofPR(p.url)!;
    const room = await this.roomOf(p.repo);
    const folder = await this.ctx.prepare(p);
    if (!inside(this.ctx.root(), folder)) throw new Error(t('reviewer.prNoRoom', { repo: p.repo }));
    if (this.ctx.sessions().some(s => busy(s) && inside(folder, s.worktree ?? s.cwd))) throw new Error(t('reviewer.prBusy', { pr: label(p) }));
    // one with a copy of its own (before) starts over in the review's: its conversation was in that other folder
    const e: PRAi = was && !ownCopy(was) ? was : {
      pr: { repo: p.repo, number: p.number, url: p.url, title: p.title, author: p.author }, branch: p.branch, base: p.base,
      roomId: room.id, folder, file: was?.file ?? '', head: '', state: 'queued', findings: 0,
    };
    if (was && ownCopy(was)) await this.retireOwnCopy(was);
    Object.assign(e, { pr: { ...e.pr, title: p.title }, branch: p.branch, base: p.base, folder });
    this.list_[p.url] = e;
    await this.review(e).catch(async err => { await this.fail(e, firstLine(err)); throw err; });
    return this.ofPR(p.url)!;
  }

  /** «Compare» on the board: the PR's compare page from its review's copy (started if it wasn't), the same page its AI
   *  review uses (its findings stay). Its file */
  async compare(p: ReviewPR): Promise<string> {
    const room = await this.roomOf(p.repo);
    const folder = await this.ctx.prepare(p);
    await this.ctx.git(room.path, ['fetch', '--no-tags', 'origin', `+refs/heads/${p.base}:refs/remotes/origin/${p.base}`]);
    const pr: PRRef = { repo: p.repo, number: p.number, url: p.url, title: p.title, author: p.author };
    return this.ctx.build(folder, { base: `origin/${p.base}`, name: pageNameOf(pr), title: `${label(pr)} · ${pr.title} (${pr.author})`, pr });
  }

  private async roomOf(repo: string) {
    const room = await this.ctx.room(repo.toLowerCase());
    if (!room) throw new Error(await this.ctx.noRoom?.(repo) ?? t('reviewer.prNoRoom', { repo }));
    return room;
  }

  /** Reviews the copy's head (where the Review room left it) in the PR's review conversation, read-only: the first
   *  time it resumes the review's last conversation (or starts one), then the same one again for new commits */
  private async review(e: PRAi) {
    const room = await this.roomOf(e.pr.repo);
    await this.ctx.git(room.path, ['fetch', '--no-tags', 'origin', `+refs/heads/${e.base}:refs/remotes/origin/${e.base}`]);
    const head = (await this.ctx.git(e.folder, ['rev-parse', 'HEAD'])).trim();
    const base = `origin/${e.base}`;
    e.file = await this.ctx.build(e.folder, { base, name: pageNameOf(e.pr), title: `${label(e.pr)} · ${e.pr.title} (${e.pr.author})`, pr: e.pr });
    const s = await readSidecar(e.file);
    const mergeBase = (await this.ctx.git(e.folder, ['merge-base', base, head]).catch(() => base)).trim() || base;
    const reviewed = s?.review?.reviewed;
    const after = !!reviewed && await this.ctx.git(e.folder, ['merge-base', '--is-ancestor', reviewed, head]).then(() => true, () => false);
    const { from, incremental } = reviewFrom(reviewed, mergeBase, head, after);
    const key = branchTask(e.branch) ?? textKey(e.pr.title);
    const task = key ? await this.ctx.jira(key).catch(() => undefined) : undefined;
    const again = !!e.claudeId;
    const prompt = t(again ? 'reviewer.prAgain' : 'reviewer.promptPR', {
      repo: e.pr.repo, number: e.pr.number, title: e.pr.title, author: e.pr.author, url: e.pr.url, base: e.base,
      from: from.slice(0, 12), head: head.slice(0, 12), max: MAX_FINDINGS,
      scope: t(incremental ? 'reviewer.scopeNew' : 'reviewer.scopeAll'),
      task: task?.title ? t('reviewer.task', { key: key!, title: task.title, description: (task.description ?? '').slice(0, 6000) || '—' }) : '',
    });
    // findings of earlier reviews stay when only the new commits are reviewed (the page already moved them along)
    const review: CompareReview = { state: 'reviewing', head, from, anchor: head, reviewed, startedAt: Date.now(), findings: incremental ? s?.review?.findings ?? [] : [] };
    e.head = head;
    await this.write(e, review);
    this.publish(true);
    // the conversation open there (the review's, whatever its permissions) closes to come back read-only
    const open = this.conversationsIn(e);
    const resume = open.map(s => s.claudeId).find(Boolean) ?? e.claudeId ?? await this.ctx.last(e.folder);
    e.sessionId = undefined;
    const id = await this.ctx.start({ folder: e.folder, prompt, file: e.file, mode: 'review', resume, close: open.map(s => s.id) });
    e.sessionId = id;
    await this.write(e, { ...review, sessionId: id });
  }

  private async write(e: PRAi, review: CompareReview) {
    e.state = review.state; e.findings = review.state === 'reviewing' ? e.findings : review.findings.filter(f => !f.dismissed && !f.outdated).length;
    const s = await readSidecar(e.file);
    if (s) await writeSidecar(e.file, { ...s, review });
    this.save();
  }
  private async fail(e: PRAi, error: string) {
    const s = e.file ? await readSidecar(e.file) : undefined;
    if (s?.review) await this.write(e, { ...s.review, state: 'failed', error, finishedAt: Date.now() });
    else { e.state = 'failed'; this.save(); }
    this.publish(true);
  }

  /** Its report (`report_findings`): only from the conversation reviewing that page now. It then waits for the Overseer */
  async report(file: string, sessionId: string, findings: unknown): Promise<string> {
    const e = this.of(sessionId);
    const s = await readSidecar(file);
    if (!e || e.file !== file || !s?.review || s.review.sessionId !== sessionId || s.review.state !== 'reviewing') return t('reviewer.reportNotExpected');
    const stamp = Date.now().toString(36);
    const found = cleanFindings(findings, i => `${stamp}-${i}`);
    e.claudeId = this.ctx.session(sessionId)?.claudeId ?? e.claudeId;
    await this.write(e, { ...s.review, state: 'waiting', reviewed: s.review.head, finishedAt: Date.now(), findings: [...s.review.findings, ...found] });
    this.ctx.notice(t('reviewer.prDoneNotice', { pr: label(e.pr), n: found.length, link: path.basename(file) }));
    this.publish(true);
    return t('reviewer.prReportSaved', { n: found.length });
  }
  mcp(file: string, sessionId: string) { return reportServer(findings => this.report(file, sessionId, findings)); }
  owns(file: string) { return Object.values(this.list_).some(e => e.file === file); }

  /** A conversation changed: one that ended its review turn without a report failed; the holograms follow */
  async sessionChanged(s: SessionSummary) {
    const e = this.of(s.id);
    if (e) {
      if (s.claudeId) e.claudeId = s.claudeId;
      if (!busy(s) && e.state === 'reviewing') await this.fail(e, s.error?.slice(0, 300) || t('reviewer.endedWithoutReport'));
    }
    if (e || Object.values(this.list_).some(x => inside(x.folder, s.worktree ?? s.cwd))) this.publish();
  }

  /** Whether a message to `sessionId` is the Overseer's answer to a review (its notes): waiting, or its conversation
   *  closed since. Then `draft` takes it instead of the conversation */
  catches(sessionId: string): boolean {
    const e = this.of(sessionId);
    if (!e || !e.claudeId) return false;
    const open = this.ctx.session(sessionId);
    return e.state === 'waiting' || ((e.state === 'drafting' || e.state === 'sent') && (!open || open.state === 'closed'));
  }
  /** The Overseer's notes: the same conversation, resumed to draft (and post, through reviewGate) the GitHub review */
  async draft(sessionId: string, text: string) {
    const e = this.of(sessionId);
    if (!e?.claudeId) return;
    const intro = e.state === 'waiting' ? t('reviewer.prDraft', { repo: e.pr.repo, number: e.pr.number, url: e.pr.url, head: e.head.slice(0, 12), page: e.file }) + '\n\n' : '';
    const s = await readSidecar(e.file);
    e.sessionId = undefined;
    const id = await this.ctx.start({ folder: e.folder, prompt: intro + text, file: e.file, mode: 'draft', resume: this.ctx.session(sessionId)?.claudeId ?? e.claudeId, close: [sessionId] });
    e.sessionId = id;
    if (s?.review) await this.write(e, { ...s.review, state: e.state === 'sent' ? 'sent' : 'drafting', sessionId: id });
    this.publish(true);
  }
  /** Its conversation resumed by hand (from history): it drafts from then on */
  async resumed(claudeId: string, sessionId: string) {
    const e = Object.values(this.list_).find(x => x.claudeId === claudeId && x.sessionId !== sessionId && x.state !== 'reviewing');
    if (!e) return;
    e.sessionId = sessionId;
    const s = await readSidecar(e.file);
    if (s?.review) await this.write(e, { ...s.review, state: e.state === 'waiting' ? 'drafting' : e.state, sessionId });
    this.publish(true);
  }
  /** `reviewGate` let a post through: a review (not a comment or a reply) sends it */
  async posted(sessionId: string, cmd: string) {
    const e = this.of(sessionId);
    if (!e || !/\bpr\s+review\b|pulls\/\d+\/reviews(?!\/\d+\/)/.test(cmd)) return;
    const s = await readSidecar(e.file);
    if (s?.review) await this.write(e, { ...s.review, state: 'sent' }); else { e.state = 'sent'; this.save(); }
    this.publish(true);
  }

  /** After each read of the board (and the Review room's round, which moves the copies): a copy moved to new commits is
   *  reviewed in the same conversation (once it isn't busy); a PR that left the board, or whose review was retired,
   *  leaves once no conversation is open there (its folder is the Review room's) */
  async follow(prs: ReviewPR[]) {
    for (const [url, e] of Object.entries(this.list_)) {
      const p = prs.find(x => x.url === url);
      const conversations = this.conversationsIn(e);
      if (ownCopy(e)) { if (!conversations.length) { await this.retireOwnCopy(e); delete this.list_[url]; this.save(); this.publish(true); } continue; }
      if (!p || !existsSync(e.folder)) {
        if (conversations.length || e.state === 'reviewing') continue;
        delete this.list_[url]; this.save(); this.publish(true);
        continue;
      }
      if (!e.head || e.state === 'reviewing' || conversations.some(busy)) continue;
      const head = (await this.ctx.git(e.folder, ['rev-parse', 'HEAD']).catch(() => e.head)).trim();
      if (head === e.head) continue;
      Object.assign(e, { branch: p.branch, base: p.base, pr: { ...e.pr, title: p.title } });
      await this.review(e).catch(err => this.fail(e, firstLine(err)));
    }
  }

  /** The copy of its own an AI review had before sharing the PR's review: its worktree goes */
  private async retireOwnCopy(e: PRAi) {
    if (!existsSync(e.folder) || !inside(this.ctx.root(), e.folder)) return;
    const room = await this.ctx.room(e.pr.repo.toLowerCase());
    if (room) await this.ctx.git(room.path, ['worktree', 'remove', '--force', e.folder]).catch(() => '');
    if (existsSync(e.folder)) await fs.rm(e.folder, { recursive: true, force: true }).catch(() => {});
  }

  /** After a restart: a review that was running lost its conversation */
  async restarted() {
    for (const e of Object.values(this.list_)) if (e.state === 'reviewing') await this.fail(e, t('reviewer.interrupted'));
  }
}
