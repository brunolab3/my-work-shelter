// The message text in Tantivy, through @oxdev03/node-tantivy-binding (pinned; N-API, so Node upgrades don't break it;
// no install script, no network). One writer for the process, committed by flush(): commits cost ~170 ms, so the
// indexer batches them. Text is stored, for the hits' receipts.
import { mkdirSync } from 'node:fs';
import { Document, FilterStatic, Index, Query, SchemaBuilder, TextAnalyzerBuilder, TokenizerStatic, type IndexWriter, type Schema, type Searcher } from '@oxdev03/node-tantivy-binding';
import { tightenModes, type TextHit, type TextIndex, type TextRole, type TextRow, type TextSearch } from './textIndex.ts';

const WRITER_HEAP = 32e6;
const MUST = 0;                        // Occur.Must (a const enum: not importable at runtime)

export class TantivyIndex implements TextIndex {
  readonly engine = 'tantivy' as const;
  private schema: Schema;
  private index: Index;
  private writer?: IndexWriter;
  private searcher: Searcher;
  private pending = 0;
  constructor(private dir: string) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.schema = new SchemaBuilder()
      .addTextField('cid', { stored: true, tokenizerName: 'raw' })
      .addIntegerField('line', { stored: true, indexed: false })
      .addIntegerField('at', { stored: true, indexed: false })
      .addTextField('role', { stored: true, tokenizerName: 'raw' })
      .addTextField('text', { stored: true, tokenizerName: 'folded' })
      .build();
    this.index = new Index(this.schema, dir, true);
    // Lowercase and accents folded: «compactación» and «compactacion» are the same word, in Spanish and English alike
    this.index.registerTokenizer('folded', new TextAnalyzerBuilder(TokenizerStatic.simple()).filter(FilterStatic.removeLong(80)).filter(FilterStatic.lowercase()).filter(FilterStatic.asciiFold()).build());
    this.searcher = this.index.searcher();
    tightenModes(dir);
  }
  private w(): IndexWriter { return this.writer ??= this.index.writer(WRITER_HEAP, 1); }

  add(rows: TextRow[]): void {
    const w = this.w();
    for (const r of rows) {
      const d = new Document();
      d.addText('cid', r.cid); d.addInteger('line', r.line); d.addInteger('at', r.at); d.addText('role', r.role); d.addText('text', r.text);
      w.addDocument(d);
    }
    this.pending += rows.length;
  }
  deleteConversation(cid: string): void { this.w().deleteDocumentsByTerm('cid', cid); this.pending++; }
  flush(): void {
    if (!this.pending || !this.writer) return;
    this.writer.commit();
    this.pending = 0;
    this.index.reload();
    this.searcher = this.index.searcher();
    tightenModes(this.dir);
  }

  search(q: TextSearch): TextHit[] {
    if (!q.terms.length || q.cids?.length === 0) return [];
    // Each term quoted: the query parser's syntax (AND, field:, -) never comes from what was typed
    const [text] = this.index.parseQueryLenient(q.terms.map(t => `"${t.replace(/"/g, '')}"`).join(' '), ['text']);
    const query = q.cids ? Query.booleanQuery([{ occur: MUST, query: text }, { occur: MUST, query: Query.termSetQuery(this.schema, 'cid', q.cids) }]) : text;
    return this.searcher.search(query, q.limit).hits.map(h => {
      const d = this.searcher.doc(h.docAddress);
      return { cid: String(d.getFirst('cid')), line: Number(d.getFirst('line')), at: Number(d.getFirst('at')), role: d.getFirst('role') as TextRole, text: String(d.getFirst('text')), score: h.score ?? 0 };
    });
  }

  async rebuild(batches: AsyncIterable<TextRow[]>): Promise<void> {
    this.w().deleteAllDocuments(); this.pending++;
    let n = 0;
    for await (const rows of batches) { this.add(rows); if ((n += rows.length) >= 50_000) { this.flush(); n = 0; } }
    this.flush();
    this.writer?.garbageCollectFiles();
  }
  count(): number { return this.searcher.numDocs; }
  close(): void {
    this.flush();
    try { this.writer?.waitMergingThreads(); } catch {}
    this.writer = undefined;
  }
}
