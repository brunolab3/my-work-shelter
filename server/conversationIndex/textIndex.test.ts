import { describe, expect, it } from 'vitest';
import { mkdtempSync, readdirSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openTextIndex, type TextIndex, type TextRow } from './textIndex.ts';
import { TantivyIndex } from './tantivyIndex.ts';
import { FtsIndex } from './ftsIndex.ts';

const tmp = () => mkdtempSync(path.join(os.tmpdir(), 'textindex-'));
const row = (cid: string, line: number, text: string, role: TextRow['role'] = 'assistant'): TextRow => ({ cid, line, at: 1_700_000_000_000 + line, role, text });
const ROWS = [
  row('c1', 1, 'The app reused database connections that Postgres closed overnight; pool_pre_ping fixes it'),
  row('c1', 2, 'Opened PR #106 with the fix', 'tool'),
  row('c2', 7, 'Renombramos PlanSpot en el núcleo: la compactación de la conversación', 'user'),
  row('c3', 3, 'Nothing related here, only the intercom popups'),
];
const modes = (dir: string): string[] => readdirSync(dir, { recursive: true, withFileTypes: true })
  .map(e => path.join(e.parentPath, e.name)).filter(p => (statSync(p).mode & 0o077) !== 0);

const engines: [string, (dir: string) => TextIndex][] = [
  ['tantivy', dir => new TantivyIndex(path.join(dir, 'tantivy'))],
  ['fts', dir => new FtsIndex(path.join(dir, 'fts.db'))],
];

describe.each(engines)('TextIndex contract: %s', (_name, make) => {
  it('finds rows only after a flush, ranked, with their receipts', () => {
    const ix = make(tmp());
    ix.add(ROWS);
    expect(ix.search({ terms: ['postgres'], limit: 10 })).toEqual([]);
    ix.flush();
    expect(ix.count()).toBe(4);
    const hits = ix.search({ terms: ['postgres', 'overnight', 'intercom'], limit: 10 });
    expect(hits[0]).toMatchObject({ cid: 'c1', line: 1, role: 'assistant', at: 1_700_000_000_001 });
    expect(hits[0].text).toContain('pool_pre_ping');
    expect(hits.map(h => h.cid)).toContain('c3');
    expect(hits[0].score).toBeGreaterThan(hits[hits.length - 1].score);
    ix.close();
  });

  it('folds accents and case, splits identifiers, and treats typed syntax as words', () => {
    const ix = make(tmp());
    ix.add(ROWS); ix.flush();
    expect(ix.search({ terms: ['compactacion'], limit: 5 }).map(h => h.cid)).toEqual(['c2']);
    expect(ix.search({ terms: ['planspot'], limit: 5 }).map(h => h.cid)).toEqual(['c2']);
    expect(ix.search({ terms: ['ping'], limit: 5 }).map(h => h.cid)).toEqual(['c1']);
    expect(ix.search({ terms: ['text:"x" OR -', 'AND'], limit: 5 })).toEqual([]);
    ix.close();
  });

  it('limits to the given conversations', () => {
    const ix = make(tmp());
    ix.add(ROWS); ix.flush();
    expect(ix.search({ terms: ['the'], limit: 10, cids: ['c3'] }).map(h => h.cid)).toEqual(['c3']);
    expect(ix.search({ terms: ['the'], limit: 10, cids: [] })).toEqual([]);
    ix.close();
  });

  it('deletes a conversation, rebuilds from scratch, and keeps what it holds across a reopen', async () => {
    const dir = tmp();
    let ix = make(dir);
    ix.add(ROWS); ix.flush();
    ix.deleteConversation('c1'); ix.flush();
    expect(ix.search({ terms: ['postgres'], limit: 5 })).toEqual([]);
    expect(ix.count()).toBe(2);
    async function* batches() { yield ROWS.slice(0, 2); yield [row('c9', 1, 'a fresh rebuild')]; }
    await ix.rebuild(batches());
    expect(ix.count()).toBe(3);
    expect(ix.search({ terms: ['rebuild'], limit: 5 }).map(h => h.cid)).toEqual(['c9']);
    ix.close();
    ix = make(dir);
    expect(ix.count()).toBe(3);
    expect(ix.search({ terms: ['postgres'], limit: 5 }).map(h => h.cid)).toEqual(['c1']);
    ix.close();
  });

  it('leaves its files to the Overseer only (0600 files, 0700 folders)', () => {
    const dir = tmp();
    const ix = make(dir);
    ix.add(ROWS); ix.flush(); ix.close();
    expect(modes(dir)).toEqual([]);
  });
});

describe('openTextIndex', () => {
  it('opens Tantivy when the add-on loads', async () => {
    const { index, fallback } = await openTextIndex(tmp());
    expect(index.engine).toBe('tantivy');
    expect(fallback).toBeUndefined();
    index.close();
  });

  it('falls back to FTS5, saying why, when the add-on cannot load', async () => {
    const { index, fallback } = await openTextIndex(tmp(), async () => { throw new Error('Cannot find native binding\nstack…'); });
    expect(index.engine).toBe('fts');
    expect(fallback).toBe('Cannot find native binding');
    index.add(ROWS); index.flush();
    expect(index.search({ terms: ['postgres'], limit: 3 })[0].cid).toBe('c1');
    index.close();
  });
});
