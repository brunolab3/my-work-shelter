// The conversation index's message text: one interface (TextIndex) and two engines behind it. Tantivy (tantivyIndex.ts)
// is the engine; SQLite FTS5 (ftsIndex.ts) the fallback when the native add-on can't load. Callers never see which:
// records (conversations, PRs, files, offsets) live in SQLite apart, and the text index is derived, so it can always be
// thrown away and rebuilt from the transcripts and the archive (plan 2026-12-27-conversation-index.md, Part 0).
import { chmodSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';

export type TextRole = 'user' | 'assistant' | 'tool' | 'result' | 'compact';
/** One message of a transcript: a text block, a tool's input or (capped) result, or a compaction summary */
export interface TextRow { cid: string; line: number; at: number; role: TextRole; text: string }
export interface TextHit extends TextRow { score: number }
export interface TextSearch {
  terms: string[];                       // already normalised (shared/conversationQuery.ts): any of them matches, BM25 ranks
  limit: number;
  cids?: string[];                       // only these conversations (a room, a key, a date range resolved on the records)
}

export interface TextIndex {
  readonly engine: 'tantivy' | 'fts';
  /** Queued: searchable after the next flush() (the indexer batches them: every few seconds or turns) */
  add(rows: TextRow[]): void;
  /** Queued like add(): a conversation's rows go before it is read again from 0 (truncated or rewritten) */
  deleteConversation(cid: string): void;
  flush(): void;
  search(q: TextSearch): TextHit[];
  /** Empties the index and fills it from `batches`, flushing as it goes */
  rebuild(batches: AsyncIterable<TextRow[]>): Promise<void>;
  count(): number;
  close(): void;
}

export interface OpenedTextIndex { index: TextIndex; fallback?: string }   // fallback: why Tantivy couldn't be used

/** Tantivy in `dir/tantivy`; if the add-on can't load or open it, FTS5 in `dir/fts.db`, with the reason (the caller logs
 * it once and Esc › Conversations shows it). A corrupt Tantivy folder is thrown away and made again before giving up */
export async function openTextIndex(dir: string, load: () => Promise<typeof import('./tantivyIndex.ts')> = () => import('./tantivyIndex.ts')): Promise<OpenedTextIndex> {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  let why: string;
  try {
    const { TantivyIndex } = await load();
    const folder = path.join(dir, 'tantivy');
    try { return { index: new TantivyIndex(folder) }; }
    catch { rmSync(folder, { recursive: true, force: true }); return { index: new TantivyIndex(folder) }; }
  } catch (e) { why = (e as Error).message?.split('\n')[0] || String(e); }
  const { FtsIndex } = await import('./ftsIndex.ts');
  return { index: new FtsIndex(path.join(dir, 'fts.db')), fallback: why };
}

/** 0700 folders and 0600 files below `dir`: neither engine lets us pick the mode its files are made with */
export function tightenModes(dir: string): void {
  try {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      const want = e.isDirectory() ? 0o700 : 0o600;
      if ((statSync(p).mode & 0o777) !== want) chmodSync(p, want);
      if (e.isDirectory()) tightenModes(p);
    }
  } catch {}
}
