// The reviewer of a compare page (server/compareReview.ts): a fresh Claude Code conversation the Overseer asks for with
// «🔍 Review» on the page, which sees only the change (and its Jira task) and leaves a few findings on its lines. Saved
// in the page's sidecar (`<page>.json`, server/compare.ts) and drawn by server/page/notes.js. Advisory only: the push
// gate never waits for it; the compare cell of the pre-flight just says how many findings are still unhandled.

export const MAX_FINDINGS = 5;
export type Severity = 'high' | 'medium' | 'low';
export interface Finding {
  id: string; file: string; line: number; severity: Severity; summary: string; scenario: string;
  outdated?: boolean;    // its own line changed in a later commit
  dismissed?: boolean;   // the Overseer dismissed it
  used?: boolean;        // turned into one of the Overseer's notes, or sent to the dweller
}
export interface CompareReview {
  // queued: the Review room takes one review at a time per room. A PR's review (server/prAiReview.ts) never queues and
  // goes on after its report: waiting for the Overseer, drafting the GitHub review, sent once posted
  state: 'queued' | 'reviewing' | 'done' | 'failed' | 'waiting' | 'drafting' | 'sent';
  head: string;          // the commit reviewed (the page's head)
  from: string;          // reviewed from here to `head`: the merge base, or the previous review's head
  anchor: string;        // the commit the findings' lines refer to: moved along when the page is made at a new head
  reviewed?: string;     // the head the last finished review saw: the next one reviews only what came after it
  sessionId?: string; error?: string;
  startedAt: number; finishedAt?: number;   // startedAt: its turn's start (queued: when asked for)
  queuedAt?: number;     // when «🔍 Review» asked for it: the chip counts its wait from here
  findings: Finding[];
}

/** The PR of someone else that a page shows (server/prAiReview.ts) */
export interface PRRef { repo: string; number: number; url: string; title: string; author: string }
/** A PR's AI review, as its card on the Review board shows it */
export interface PRAiReview { state: CompareReview['state']; page: string; findings: number; conversation?: boolean }   // conversation: it has one

/** Still to look at: neither used, dismissed nor outdated */
export const unhandled = (r?: CompareReview) => (r?.findings ?? []).filter(f => !f.used && !f.dismissed && !f.outdated).length;

/** What to review: only what came after the last finished review when its head is an ancestor of the new one (the new
 *  commits), else the whole branch from its merge base (first review, after a rebase, or the same head again) */
export function reviewFrom(reviewed: string | undefined, mergeBase: string, head: string, reviewedIsAncestor: boolean): { from: string; incremental: boolean } {
  if (reviewed && reviewed !== head && reviewedIsAncestor) return { from: reviewed, incremental: true };
  return { from: mergeBase, incremental: false };
}

export interface Hunk { oldStart: number; oldCount: number; newStart: number; newCount: number }
/** The hunks of one file's unified diff (git diff -U0 is enough) */
export function hunksByFile(diff: string): Record<string, Hunk[]> {
  const out: Record<string, Hunk[]> = {};
  let file: string | undefined;
  for (const l of diff.split('\n')) {
    if (l.startsWith('+++ ')) { file = l.slice(4).replace(/^b\//, ''); if (file === '/dev/null') file = undefined; else out[file] ??= []; continue; }
    const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(l);
    if (m && file) out[file].push({ oldStart: +m[1], oldCount: m[2] === undefined ? 1 : +m[2], newStart: +m[3], newCount: m[4] === undefined ? 1 : +m[4] });
  }
  return out;
}
/** Where an old line is after the hunks: moved by what was added or removed above it, or null if it changed itself */
export function remapLine(hunks: Hunk[], line: number): number | null {
  let shift = 0;
  for (const h of hunks) {
    const oldEnd = h.oldCount ? h.oldStart + h.oldCount - 1 : h.oldStart;   // a pure insertion sits after oldStart
    if (h.oldCount && line >= h.oldStart && line <= oldEnd) return null;
    if (h.oldCount ? line > oldEnd : line > h.oldStart) shift += h.newCount - h.oldCount;
  }
  return line + shift;
}
/** The findings carried to a new head: moved through `git diff -U0 old new`, outdated where their line changed */
export function followFindings(findings: Finding[], diff: string): Finding[] {
  const byFile = hunksByFile(diff);
  return findings.map(f => {
    if (f.outdated || !byFile[f.file]) return f;
    const n = remapLine(byFile[f.file], f.line);
    return n === null ? { ...f, outdated: true } : { ...f, line: n };
  });
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
/** What the reviewer reports, cleaned: at most MAX_FINDINGS with a file, a line and a summary */
export function cleanFindings(v: unknown, idOf: (i: number) => string): Finding[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, MAX_FINDINGS).flatMap((x: any, i): Finding[] => {
    const file = str(x?.file, 500).replace(/^(a|b)\//, ''), summary = str(x?.summary, 500), line = Number(x?.line);
    if (!file || !summary || !Number.isInteger(line) || line < 1) return [];
    const severity: Severity = x?.severity === 'high' || x?.severity === 'low' ? x.severity : 'medium';
    return [{ id: idOf(i), file, line, severity, summary, scenario: str(x?.scenario, 2000) }];
  });
}
