// «💬 open conversation» in a page window's bar (web/src/ui/Browsers.tsx): the conversation that made a local page, by
// its file. A review's page or compare page: its review's (prAiReview.ts); a compare page: the conversation that made
// it (compare history), else, for a PR's, its review's (sidecar). Open: its session; closed: the one to resume
import path from 'node:path';
import type { HistoryElement, SessionSummary } from '@shared/protocol';
import type { ReviewConversation } from '@shared/reviews';
import { readHistory, readSidecar, COMPARE_HISTORY } from './compare.ts';

export interface CtxPageConversation {
  /** a review's page or AI review compare page → its review's conversation (`{}` if not one) */
  review(o: { file?: string; url?: string }): Promise<ReviewConversation>;
  sessions(): SessionSummary[];
  /** the conversations of a folder, to resume one with its title */
  history(folder: string): Promise<HistoryElement[]>;
  /** the dweller of the room a folder belongs to: whose intercom resumes it */
  dwellerOf(folder: string): string | undefined;
  compares?: string;   // the compare history (tests)
}

export async function pageConversation(file: string, ctx: CtxPageConversation): Promise<ReviewConversation> {
  if (!file) return {};
  const f = path.resolve(file);
  const review = await ctx.review({ file: f });
  if ('folder' in review) return review;
  const made = (await readHistory(ctx.compares ?? COMPARE_HISTORY)).filter(r => path.resolve(r.file) === f).sort((a, b) => b.ts - a.ts)[0];
  if (made) {
    const folder = made.worktree;
    const open = ctx.sessions().find(s => s.claudeId === made.claudeId && s.state !== 'closed');
    if (open) return { folder: open.worktree ?? open.cwd, sessionId: open.id };
    const el = (await ctx.history(folder).catch(() => [])).find(x => x.claudeId === made.claudeId);
    const dwellerId = ctx.dwellerOf(folder);
    return { folder, resume: el ? { ...el, cwd: el.cwd ?? folder } : { claudeId: made.claudeId, title: made.branch, modified: made.ts, cwd: folder }, ...dwellerId ? { dwellerId } : {} };
  }
  const pr = (await readSidecar(f))?.pr;
  return pr ? ctx.review({ url: pr.url }) : {};
}
