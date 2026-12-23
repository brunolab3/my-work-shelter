// The AI review of someone else's PR (the Review room's board, «🔍 AI review»), in that PR's review (reviewRoom.ts): its
// copy (`<repo>-<n>`, started if it wasn't) and its conversation, so one hologram per PR (⏳ while it waits for the
// Overseer). That conversation, resumed read-only on Opus, makes a first pass: its draft of the GitHub review on its
// review page (`save_review_draft`, the one write it has) and `report_findings` into a compare page of the PR (the same
// cards as compareReview.ts). It waits for the Overseer's notes from those pages, then is resumed without the limits
// to redraft the GitHub review: `save_review_draft` puts it on its review page (server/reviewPage.ts), where
// the Overseer switches each comment between «will post» and «kept here» and answers its questions, and `post_review`
// posts only that list after the Overseer's OK on it (other posts are refused meanwhile, `reviewGate`). The Review room
// moves the copy when the author pushes; the same conversation then reviews only the new commits. They run in parallel,
// never queued. A plain review (one without an AI review) drafts on its review page with the same tools: its entry here
// (`plain`) is made when it first saves it. Read-only towards GitHub but for that OKed review and the posts `reviewGate` lets through: `git fetch`
// with the Overseer's credentials.
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import type { HistoryElement, InputView, SessionSummary } from '../shared/protocol.ts';
import { readSidecar, writeSidecar } from './compare.ts';
import { reportServer } from './compareReview.ts';
import { MCP } from './mcpServers.ts';
import { reviewPageHtml, eventText } from './reviewPage.ts';
import { cleanFindings, reviewFrom, hunksByFile, MAX_FINDINGS, type CompareReview, type PRAiReview, type PRRef } from '../shared/compareReview.ts';
import { cleanDraft, setCommentPost, answerQuestion, unsentAnswers, excerptOf, inDiff, repoPath, commentPlace, cannotPost, postingLines, reviewPayload, reviewSeries, toPost,
  MAX_DRAFT_COMMENTS, MAX_QUESTIONS, MAX_NOTES, type ReviewConversation, type ReviewDraft, type ReviewPR } from '../shared/reviews.ts';
import { branchTask, textKey } from '../shared/tasks.ts';
import { t } from '../shared/language.ts';
import { removeCopy } from './reviewCopy.ts';

export const PR_REVIEWER_MODEL = 'opus', PR_REVIEWER_EFFORT = 'medium';

/** One PR's AI review, as saved: its review's copy, its page and its conversation. `state` mirrors the page's review */
export interface PRAi {
  pr: PRRef; branch: string; base: string; roomId: string;
  folder: string; file: string; head: string; state: CompareReview['state']; findings: number;
  sessionId?: string; claudeId?: string;
  briefed?: boolean;                         // its conversation got the drafting brief (reviewer.prDraft): later notes go as they are
  draft?: ReviewDraft; draftFile?: string;   // the GitHub review it drafts (save_review_draft) and its review page
  plain?: boolean;                           // a plain review's page, no AI review: no compare page (`file` '') nor pass
}

export interface CtxPRAiReview {
  root(): string;                                      // the Review room's folder
  /** the PR's review copy (its folder, a copy at the PR's head), starting its review if it wasn't */
  prepare(p: ReviewPR): Promise<string>;
  /** the last conversation in a folder, if any */
  last(folder: string): Promise<HistoryElement | undefined>;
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
  /** posts a review on a PR (`POST /repos/{repo}/pulls/{n}/reviews` with the Overseer's GitHub): its link */
  post?(repo: string, number: number, payload: ReturnType<typeof reviewPayload>): Promise<string | undefined>;
  prs?(): ReviewPR[];                                  // the Review room's PRs, for a stacked PR's series
  /** the started review whose folder holds `cwd`: its PR and folder (reviewRoom.ts), for a plain review's page */
  review?(cwd: string): { pr: ReviewPR; folder: string } | undefined;
  /** from GitHub, when its folder can't tell (no copy, or one without that commit): a file at a commit, and the diff
   *  `base...head` (`gh api`, read-only) */
  readAt?(repo: string, head: string, file: string): Promise<string>;
  diffAt?(repo: string, base: string, head: string): Promise<string>;
}

const inside = (dir: string, p: string) => (path.resolve(p) + path.sep).startsWith(path.resolve(dir) + path.sep);
const busy = (s?: SessionSummary) => !!s && ['starting', 'working', 'waiting'].includes(s.state);
const FULL_SHA = /^[0-9a-f]{40,64}$/;
const firstLine = (e: unknown) => String((e as Error)?.message ?? e).split('\n')[0].slice(0, 300);
const label = (pr: PRRef) => `${pr.repo}#${pr.number}`;
const pageNameOf = (pr: PRRef) => `pr-${pr.repo}-${pr.number}`;   // one compare page per PR: its AI review's and «Compare»'s
// before the AI review shared the PR's review, it had a copy of its own (`ai-<repo>-<n>`): retired on the next round
const ownCopy = (e: PRAi) => path.basename(e.folder).startsWith('ai-');

export class PRAiReviews {
  private list_: Record<string, PRAi> = {};   // by PR url
  private shown = '';                          // the holograms last published
  private file: string;
  readonly pages: string;                      // the review pages' folder
  constructor(dir: string, private ctx: CtxPRAiReview) {
    this.file = path.join(dir, 'pr-ai-reviews.json');
    this.pages = path.join(dir, 'review-pages');
    try { if (existsSync(this.file)) { const j = JSON.parse(readFileSync(this.file, 'utf8')); if (j?.reviews && typeof j.reviews === 'object') this.list_ = j.reviews; } } catch {}
  }
  private save() { const tmp = this.file + '.tmp'; writeFileSync(tmp, JSON.stringify({ reviews: this.list_ }), { mode: 0o600 }); renameSync(tmp, this.file); }
  private of(sessionId: string) { return Object.values(this.list_).find(e => e.sessionId === sessionId); }
  private conversationsIn(e: PRAi) { return this.ctx.sessions().filter(s => s.state !== 'closed' && inside(e.folder, s.worktree ?? s.cwd)); }

  /** The board's view of a PR's AI review */
  ofPR(url: string): PRAiReview | undefined {
    const e = this.list_[url];
    return e && !e.plain ? { state: e.state, page: e.file, findings: e.findings, ...this.talked(e) ? { conversation: true } : {} } : undefined;
  }
  /** A PR's review page, once drafted (an AI or a plain review's) */
  pageOf(url: string): string | undefined { const e = this.list_[url]; return e?.draft && e.draftFile ? e.draftFile : undefined; }
  /** Whether a PR's review page holds a draft not posted yet (the Review room keeps its review for it) */
  unsent(url: string) { const e = this.list_[url]; return !!e?.draft && e.state !== 'sent'; }
  private talked(e: PRAi) { return !!(e.plain || e.sessionId || e.claudeId); }

  /** «💬 open conversation» (its review page, its compare page, the board's row): by its PR, one of its pages, or a
   *  review's folder (one without an AI review). The conversation open in its folder (its own first), else the last one
   *  there to resume with its history; none: `{}` */
  async conversation(o: { url?: unknown; file?: unknown; folder?: string }): Promise<ReviewConversation> {
    const f = o.file ? path.resolve(String(o.file)) : '';
    const e = (typeof o.url === 'string' ? this.list_[o.url] : undefined)
      ?? (f ? Object.values(this.list_).find(x => [x.draftFile, x.file].some(p => p && path.resolve(p) === f)) : undefined);
    const folder = e && !ownCopy(e) ? e.folder : o.folder;
    if (!folder) return {};
    const own = e?.sessionId ? this.ctx.session(e.sessionId) : undefined;
    const open = own && own.state !== 'closed' ? own : this.ctx.sessions().find(s => s.state !== 'closed' && inside(folder, s.worktree ?? s.cwd));
    if (open) return { folder, sessionId: open.id };
    const last = await this.ctx.last(folder);
    if (last) return { folder, resume: { ...last, cwd: last.cwd ?? folder } };
    return e?.claudeId ? { folder, resume: { claudeId: e.claudeId, title: `${label(e.pr)} · ${e.pr.title}`, modified: 0, cwd: folder } } : {};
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
    Object.assign(e, { pr: { ...e.pr, title: p.title }, branch: p.branch, base: p.base, folder, roomId: room.id });
    delete e.plain;   // a plain review's page becomes its AI review's
    this.list_[p.url] = e;
    await this.review(e).catch(async err => { await this.fail(e, firstLine(err)); throw err; });
    return this.ofPR(p.url)!;
  }

  /** «Compare» on the board: the PR's compare page from its review's copy (started if it wasn't), the same page its AI
   *  review uses (its findings stay). Its file */
  async compare(p: ReviewPR): Promise<string> {
    await this.roomOf(p.repo);
    const folder = await this.ctx.prepare(p);
    await this.ctx.git(folder, ['fetch', '--no-tags', 'origin', `+refs/heads/${p.base}:refs/remotes/origin/${p.base}`]);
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
    await this.roomOf(e.pr.repo);
    await this.ctx.git(e.folder, ['fetch', '--no-tags', 'origin', `+refs/heads/${e.base}:refs/remotes/origin/${e.base}`]);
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
      repo: e.pr.repo, number: e.pr.number, title: e.pr.title, author: e.pr.author, url: e.pr.url, base: e.base, branch: e.branch,
      folder: e.folder, page: e.file, from: from.slice(0, 12), head: head.slice(0, 12), max: MAX_FINDINGS,
      scope: t(incremental ? 'reviewer.scopeNew' : 'reviewer.scopeAll'),
      task: task?.title ? t('reviewer.task', { key: key!, title: task.title, description: (task.description ?? '').slice(0, 6000) || '—' }) : '',
    });
    // findings of earlier reviews stay when only the new commits are reviewed (the page already moved them along)
    const review: CompareReview = { state: 'reviewing', head, from, anchor: head, reviewed, startedAt: Date.now(), findings: incremental ? s?.review?.findings ?? [] : [] };
    e.head = head; this.save();
    await this.write(e, review);
    this.publish(true);
    // the conversation open there (the review's, whatever its permissions) closes to come back read-only
    const open = this.conversationsIn(e);
    const resume = open.map(s => s.claudeId).find(Boolean) ?? e.claudeId ?? (await this.ctx.last(e.folder))?.claudeId;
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
  /** The Overseer's notes: the same conversation, resumed to draft (and post, through reviewGate) the GitHub review.
   *  Only its first notes carry the drafting brief; later ones (after new commits, say) go as the Overseer wrote them */
  async draft(sessionId: string, text: string) {
    const e = this.of(sessionId);
    if (!e?.claudeId) return;
    const intro = e.state === 'waiting' && !e.briefed ? t('reviewer.prDraft', { repo: e.pr.repo, number: e.pr.number, url: e.pr.url, head: e.head.slice(0, 12), page: e.file }) + '\n\n' : '';
    const s = await readSidecar(e.file);
    e.sessionId = undefined;
    if (intro) e.briefed = true;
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

  private following?: Promise<void>;
  /** After each read of the board (and the Review room's round, which moves the copies): a copy moved to new commits is
   *  reviewed in the same conversation (once it isn't busy); a PR that left the board, or whose review was retired,
   *  leaves once no conversation is open there (its folder is the Review room's). One round at a time */
  follow(prs: ReviewPR[]) { return this.following ??= this.followNow(prs).finally(() => { this.following = undefined; }); }
  private async followNow(prs: ReviewPR[]) {
    for (const [url, e] of Object.entries(this.list_)) {
      const p = prs.find(x => x.url === url);
      const conversations = this.conversationsIn(e);
      if (ownCopy(e)) { if (!conversations.length) { await this.retireOwnCopy(e); delete this.list_[url]; this.save(); this.publish(true); } continue; }
      if (!p || !existsSync(e.folder)) {
        if (conversations.length || e.state === 'reviewing') continue;
        // a draft not posted goes only with its review (the Review room asks the Overseer first), not with a folder
        // removed by hand or a PR that left the board
        if (this.unsent(url) && this.ctx.review?.(e.folder)) continue;
        if (e.draftFile) rmSync(e.draftFile, { force: true });
        delete this.list_[url]; this.save(); this.publish(true);
        continue;
      }
      if (!e.head || e.state === 'reviewing' || conversations.some(busy)) continue;
      // told once per head: a full sha its conversation wasn't sent yet, neither here nor on its page (which outlives a
      // stale entry); a failed or odd read is no new commit
      const head = (await this.ctx.git(e.folder, ['rev-parse', 'HEAD']).catch(() => e.head)).trim();
      if (!FULL_SHA.test(head) || head === e.head) continue;
      if ((await readSidecar(e.file).catch(() => undefined))?.review?.head === head) { e.head = head; this.save(); continue; }
      Object.assign(e, { branch: p.branch, base: p.base, pr: { ...e.pr, title: p.title } });
      await this.review(e).catch(err => this.fail(e, firstLine(err)));
    }
  }

  // ---------------------------------------------------------------- its draft and review page (server/reviewPage.ts)
  /** The AI review whose folder holds a conversation (its own, or one opened there by hand), or the plain review's page
   *  there once saved: the one that drafts */
  private ofFolder(cwd: string) { return Object.values(this.list_).find(e => !ownCopy(e) && inside(e.folder, cwd)); }
  /** A plain review's entry, for its first save: the review whose folder holds `cwd` (none: not a review) */
  private plainOf(cwd: string): PRAi | undefined {
    const r = this.ctx.review?.(cwd);
    if (!r || this.list_[r.pr.url]) return undefined;
    const p = r.pr;
    return { pr: { repo: p.repo, number: p.number, url: p.url, title: p.title, author: p.author }, branch: p.branch, base: p.base, roomId: '',
      folder: r.folder, file: '', head: '', state: 'drafting', findings: 0, plain: true };
  }
  /** Whether a conversation's review has a draft not posted yet: then nothing gets posted but its list (`reviewGate`) */
  pendingDraft(cwd: string) { const d = this.ofFolder(cwd)?.draft; return !!d && !d.posted; }
  private ofPage(file: unknown) { const f = path.resolve(String(file ?? '')); return Object.values(this.list_).find(e => e.draftFile && path.resolve(e.draftFile) === f); }
  /** Where a PR's page (its review page or compare page, or its PR `url`) sends the Overseer's notes: its review's
   *  conversation, open, in that PR's folder; never another review's of the same task (stacked PRs) */
  owner(file: unknown, url?: string): string | undefined {
    const f = path.resolve(String(file ?? ''));
    const e = (url ? this.list_[url] : undefined) ?? Object.values(this.list_).find(x => [x.draftFile, x.file].some(p => p && path.resolve(p) === f));
    if (!e || ownCopy(e)) return undefined;
    const own = e.sessionId ? this.ctx.session(e.sessionId) : undefined;
    return own && own.state !== 'closed' ? own.id : this.conversationsIn(e)[0]?.id;
  }

  /** `save_review_draft`: the draft over the one before (the Overseer's switches and answers stay), each comment with
   *  its code at the head and whether it is in the PR's diff (one outside starts «kept here»); then its page. From the
   *  read-only pass (`review`) the review's state stays: its report still follows, or it waits for the Overseer */
  async saveDraft(cwd: string, input: unknown, review = false): Promise<string> {
    const e = this.ofFolder(cwd) ?? this.plainOf(cwd);
    if (!e) return t('reviews.page.notAReview');
    if (e.plain) { this.list_[e.pr.url] = e; this.refresh(e); }
    // a plain review's head: its copy's, or the PR's (a repo with no room: a plain folder, reviewed from the diff)
    const head = (e.head || await this.ctx.git(e.folder, ['rev-parse', 'HEAD']).catch(err => { const h = e.plain && this.ctx.review?.(e.folder)?.pr.head; if (h) return h; throw err; })).trim();
    const before = e.draft?.posted ? undefined : e.draft;
    const stamp = Date.now().toString(36);
    const v = input as any;
    const comments = Array.isArray(v?.comments) ? v.comments.map((c: any) => ({ ...c, file: typeof c?.file === 'string' ? repoPath(c.file, e.folder) : c?.file })) : v?.comments;
    const d = cleanDraft({ ...v, comments }, head, before, i => `${stamp}-${i}`);
    // each comment's lines at the head, and whether GitHub takes it inline: from its folder, else from GitHub
    const gh = <T>(f?: () => Promise<T>) => f ? f().catch(() => undefined) : Promise.resolve(undefined);
    const base = (await this.ctx.git(e.folder, ['merge-base', `origin/${e.base}`, head]).catch(() => '')).trim();
    const diff = (base ? await this.ctx.git(e.folder, ['diff', '-U3', base, head]).catch(() => undefined) : undefined)
      ?? await gh(this.ctx.diffAt && (() => this.ctx.diffAt!(e.pr.repo, e.base, head)));
    const hunks = diff !== undefined ? hunksByFile(diff) : undefined;
    const texts = new Map<string, string | undefined>();
    for (const c of d.comments) {
      if (!texts.has(c.file)) texts.set(c.file, await this.ctx.git(e.folder, ['show', `${head}:${c.file}`]).catch(() => undefined)
        ?? await gh(this.ctx.readAt && (() => this.ctx.readAt!(e.pr.repo, head, c.file))));
      const text = texts.get(c.file);
      if (text !== undefined) c.excerpt = excerptOf(text, c.line, c.start);
      if (!c.excerpt) c.unread = text === undefined ? 'file' : 'line';
      if (hunks && !(inDiff(hunks[c.file], c.line) && inDiff(hunks[c.file], c.start ?? c.line))) { c.outside = true; if (!before?.comments.some(b => b.id === c.id)) c.post = false; }
    }
    e.draft = d;
    await this.renderDraft(e);
    if ((e.state === 'waiting' || e.state === 'sent') && !review) await this.setState(e, 'drafting');   // sent: a new draft, not posted
    this.save(); this.publish(true);
    // what GitHub won't take inline, or the page can't show, goes back to the reviewer to fix
    const off = d.comments.filter(c => c.outside || c.unread).map(c => `- ${commentPlace(c)}: ${[c.unread && t(`reviews.page.unread.${c.unread}`), c.outside && t('reviews.page.outsideShort')].filter(Boolean).join(' · ')}`);
    const fix = off.length ? '\n' + t('reviews.page.savedFix', { list: off.join('\n') }) : '';
    if (review) return t('reviews.page.savedInReview', { link: e.draftFile!, of: d.comments.length, questions: d.questions.length }) + fix;
    return t('reviews.page.saved', { link: e.draftFile!, n: toPost(d).length, of: d.comments.length, questions: d.questions.length }) + fix;
  }
  /** A plain review's PR as the room reads it now (its title, branch and base move) */
  private refresh(e: PRAi) {
    const p = this.ctx.review?.(e.folder)?.pr;
    if (p?.branch) Object.assign(e, { pr: { ...e.pr, title: p.title, author: p.author }, branch: p.branch, base: p.base });
  }
  private async setState(e: PRAi, state: CompareReview['state']) {
    const s = e.file ? await readSidecar(e.file) : undefined;
    if (s?.review) await this.write(e, { ...s.review, state }); else { e.state = state; this.save(); }
  }
  private async renderDraft(e: PRAi) {
    if (!e.draft) return;
    mkdirSync(this.pages, { recursive: true });
    e.draftFile ??= path.join(this.pages, `review-${e.pr.repo.replace(/[^\w.-]+/g, '-')}-${e.pr.number}.html`);
    const p = this.ctx.prs?.().find(x => x.url === e.pr.url);
    const series = p ? reviewSeries(p, this.ctx.prs!()) : { waitsFor: [], blocks: [] };
    const tmp = e.draftFile + '.tmp';
    writeFileSync(tmp, reviewPageHtml({ pr: e.pr, branch: e.branch, base: e.base, state: e.state, draft: e.draft, series }), { mode: 0o600 });
    renameSync(tmp, e.draftFile);
  }

  /** The review page's buttons (web/src/ui/Browsers.tsx): switch a comment, answer a question, send the answers, ask
   *  for the post. What has to reach the reviewer comes back as a message for the client to send to its conversation */
  async act(file: unknown, type: unknown, id: unknown, value: unknown): Promise<{ send?: { sessionId: string; text: string } }> {
    const e = this.ofPage(file);
    if (!e?.draft) throw new Error(t('reviews.page.gone'));
    const to = () => { const id = e.sessionId ?? this.conversationsIn(e).find(s => s.state !== 'closed')?.id; if (!id) throw new Error(t('reviews.page.noConversation')); return id; };
    if (type === 'toggle' && !e.draft.posted) e.draft = setCommentPost(e.draft, String(id), value === true);
    else if (type === 'answer') e.draft = answerQuestion(e.draft, String(id), String(value ?? ''));
    else if (type === 'send') {
      const { questions, after } = unsentAnswers(e.draft);
      if (!questions.length) return {};
      const sessionId = to();
      e.draft = after;
      await this.renderDraft(e); this.save();
      return { send: { sessionId, text: [e.draftFile!, ...questions.map((q, i) => t('reviews.page.answerItem', { n: i + 1, question: q.text, answer: q.answer! }))].join('\n\n') } };
    }
    else if (type === 'ask') return cannotPost(e.draft) || e.draft.posted ? {} : { send: { sessionId: to(), text: t('reviews.page.postNow') } };
    else return {};
    await this.renderDraft(e); this.save(); this.publish(true);
    return {};
  }

  /** `post_review`: the Overseer's OK on exactly the list the page shows (count, file, line, first words), then that
   *  list and nothing else is posted. A list changed while asking is not posted */
  async postDraft(cwd: string, ask: (title: string, input: InputView[]) => Promise<boolean>): Promise<string> {
    const e = this.ofFolder(cwd), d = e?.draft;
    if (!e || !d) return t('reviews.page.cannot.none');
    if (d.posted) return t('reviews.page.alreadyPosted');
    const why = cannotPost(d);
    if (why) return t(`reviews.page.cannot.${why}`);
    if (!this.ctx.post) return t('reviews.page.noGitHub');
    const payload = reviewPayload(d), lines = postingLines(d);
    const ok = await ask(t('reviews.page.okTitle', { pr: label(e.pr), n: lines.length, event: eventText(d.event) }), [
      { type: 'code', text: lines.join('\n') || '—' },
      ...d.body ? [{ type: 'text' as const, text: d.body.slice(0, 3000) }] : [],
    ]);
    if (!ok) return t('server.reviewPostDenied');
    if (JSON.stringify(reviewPayload(e.draft!)) !== JSON.stringify(payload)) return t('reviews.page.changedWhileAsking');
    const url = await this.ctx.post(e.pr.repo, e.pr.number, payload);
    e.draft = { ...e.draft!, posted: { at: Date.now(), count: payload.comments.length, ...url ? { url } : {} } };
    await this.renderDraft(e);
    await this.setState(e, 'sent');
    this.publish(true);
    return t('reviews.page.postedTool', { n: payload.comments.length, url: url ?? e.pr.url });
  }

  /** The drafting tools of a conversation in a review's folder, AI or plain (none elsewhere). Without `ask`, an AI
   *  review's read-only pass: save_review_draft alone (it only writes the review page), no post_review */
  draftServer(cwd: string, ask?: (title: string, input: InputView[]) => Promise<boolean>) {
    if (!this.ofFolder(cwd) && !this.ctx.review?.(cwd)) return undefined;
    return createSdkMcpServer({
      name: MCP.reviewDraft, version: '1.0.0',
      tools: [
        tool('save_review_draft', t('reviews.page.toolSave', { max: MAX_DRAFT_COMMENTS }), {
          event: z.enum(['COMMENT', 'APPROVE', 'REQUEST_CHANGES']).describe(t('reviews.page.paramEvent')),
          body: z.string().describe(t('reviews.page.paramBody')),
          comments: z.array(z.object({
            file: z.string().describe(t('reviewer.paramFile')), line: z.number().int().describe(t('reviews.page.paramLine')),
            start_line: z.number().int().optional().describe(t('reviews.page.paramStart')), body: z.string().describe(t('reviews.page.paramComment')),
          })).max(MAX_DRAFT_COMMENTS),
          questions: z.array(z.string()).max(MAX_QUESTIONS).optional().describe(t('reviews.page.paramQuestions')),
          notes: z.array(z.string()).max(MAX_NOTES).optional().describe(t('reviews.page.paramNotes')),
        }, async a => ({ content: [{ type: 'text' as const, text: await this.saveDraft(cwd, a, !ask) }] })),
        ...ask ? [tool('post_review', t('reviews.page.toolPost'), {}, async () => ({ content: [{ type: 'text' as const, text: await this.postDraft(cwd, ask).catch(err => t('reviews.page.postFailed', { error: firstLine(err) })) }] }))] : [],
      ],
    });
  }

  /** The copy of its own an AI review had before sharing the PR's review (a worktree of its room): it goes */
  private async retireOwnCopy(e: PRAi) {
    await removeCopy(this.ctx.git, this.ctx.root(), e.folder).catch(() => {});
  }

  /** After a restart: a review that was running lost its conversation */
  async restarted() {
    for (const e of Object.values(this.list_)) if (e.state === 'reviewing') await this.fail(e, t('reviewer.interrupted'));
  }
}
