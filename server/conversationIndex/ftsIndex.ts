// The fallback text index: SQLite FTS5 (built into Node), used when Tantivy's add-on can't load. Same interface and
// the same contract tests (textIndex.test.ts). Writes are queued and applied in one transaction by flush(), like
// Tantivy's commits.
import { openDatabase, type Database } from './sqlite.ts';
import { tightenModes, type TextHit, type TextIndex, type TextRole, type TextRow, type TextSearch } from './textIndex.ts';
import path from 'node:path';

type Op = { add: TextRow[] } | { del: string } | { clear: true };

export class FtsIndex implements TextIndex {
  readonly engine = 'fts' as const;
  private db: Database;
  private ops: Op[] = [];
  constructor(private file: string) {
    this.db = openDatabase(file);
    this.db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS msgs USING fts5(cid UNINDEXED, line UNINDEXED, at UNINDEXED, role UNINDEXED, text, tokenize='unicode61 remove_diacritics 2')`);
  }
  add(rows: TextRow[]): void { this.ops.push({ add: rows }); }
  deleteConversation(cid: string): void { this.ops.push({ del: cid }); }
  flush(): void {
    if (!this.ops.length) return;
    const ins = this.db.prepare('INSERT INTO msgs (cid, line, at, role, text) VALUES (?, ?, ?, ?, ?)');
    const del = this.db.prepare('DELETE FROM msgs WHERE cid = ?');
    this.db.exec('BEGIN');
    try {
      for (const op of this.ops) {
        if ('add' in op) for (const r of op.add) ins.run(r.cid, r.line, r.at, r.role, r.text);
        else if ('del' in op) del.run(op.del);
        else this.db.exec('DELETE FROM msgs');
      }
      this.db.exec('COMMIT');
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
    this.ops = [];
    tightenModes(path.dirname(this.file));
  }

  search(q: TextSearch): TextHit[] {
    if (!q.terms.length || q.cids?.length === 0) return [];
    const match = q.terms.map(t => `"${t.replace(/"/g, '')}"`).join(' OR ');
    const among = q.cids ? ` AND cid IN (${q.cids.map(() => '?').join(',')})` : '';
    const rows = this.db.prepare(`SELECT cid, line, at, role, text, -rank AS score FROM msgs WHERE msgs MATCH ?${among} ORDER BY rank LIMIT ?`)
      .all(match, ...(q.cids ?? []), q.limit) as { cid: string; line: number; at: number; role: TextRole; text: string; score: number }[];
    return rows.map(r => ({ ...r, line: Number(r.line), at: Number(r.at) }));
  }

  async rebuild(batches: AsyncIterable<TextRow[]>): Promise<void> {
    this.ops = [{ clear: true }];
    let n = 0;
    for await (const rows of batches) { this.add(rows); if ((n += rows.length) >= 50_000) { this.flush(); n = 0; } }
    this.flush();
    this.db.exec(`INSERT INTO msgs(msgs) VALUES('optimize')`);
  }
  count(): number { return Number((this.db.prepare('SELECT count(*) AS n FROM msgs').get() as { n: number }).n); }
  close(): void { this.flush(); this.db.close(); }
}
