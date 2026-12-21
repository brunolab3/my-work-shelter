// The log's cap on a text (shared/longText.ts, server/longText.ts): head and tail around a marker, the full text saved
// once; a live answer and a resumed transcript with an 18 MB pasted log come out capped, fast
import { afterEach, describe, expect, it } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { capText } from './longText.ts';
import { MAX_TEXT_CHARS, MAX_TEXT_LINES, cutText, joinCut, overCap } from '../shared/longText.ts';
import { Sessions } from './sessions.ts';
import { projectFolder } from './repos.ts';

const tmp: string[] = [];
const folder = () => { const d = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'shelter-long-'))); tmp.push(d); return d; };
afterEach(() => { for (const d of tmp.splice(0)) rmSync(d, { recursive: true, force: true }); delete process.env.CLAUDE_CONFIG_DIR; });
const log = (lines: number) => Array.from({ length: lines }, (_, i) => `[2026-12-21T10:14:00] line ${i} of the Jenkins console`).join('\n');
const HUGE = log(400_000);   // ~18 MB

describe('the cap on a text', () => {
  it('leaves a text under the cap as it is', () => {
    expect(overCap('x\n'.repeat(MAX_TEXT_LINES - 1))).toBe(false);
    expect(overCap('x\n'.repeat(MAX_TEXT_LINES))).toBe(true);
    expect(capText('hola')).toEqual({ text: 'hola' });
  });

  it('keeps the head and tail of one past the lines or the characters, with how many lines were left out', () => {
    const c = cutText(log(1000))!;
    expect(c.head.startsWith('[2026-12-21T10:14:00] line 0 ')).toBe(true);
    expect(c.tail.endsWith('line 999 of the Jenkins console')).toBe(true);
    expect(c.head.split('\n').length + c.tail.split('\n').length + c.lines).toBe(1000);
    const one = cutText('x'.repeat(MAX_TEXT_CHARS * 3))!;
    expect([one.head.length + one.tail.length, one.chars]).toEqual([MAX_TEXT_CHARS * 3 / 4, MAX_TEXT_CHARS * 9 / 4]);
  });

  it('closes a code fence the head left open around the marker', () => {
    const joined = joinCut({ head: 'a\n```\ncode', tail: 'more\n```' }, '… cut …');
    expect(joined).toBe('a\n```\ncode\n```\n\n… cut …\n\n```\nmore\n```');
  });

  it('saves the full text once, and the marker stays under the cap', () => {
    const up = folder();
    const a = capText(HUGE, up), b = capText(HUGE, up);
    expect(a.text.length).toBeLessThan(MAX_TEXT_CHARS);
    expect(a.text).toMatch(/… \d+ \S+ \(.+ MB\) .+ …/);
    expect(a.cut!.file).toBe(b.cut!.file);
    expect(readFileSync(a.cut!.file!, 'utf8')).toBe(HUGE);
    expect(readdirSync(path.dirname(a.cut!.file!))).toHaveLength(1);
  });
});

describe('a conversation with an 18 MB pasted log', { timeout: 30_000 }, () => {
  it('a live answer goes into the log capped, with its full text on disk', () => {
    const up = folder();
    const sess = new Sessions({ pathRoom: () => undefined }, { dir: up } as any) as any;
    const r: any = { id: 'w1', roomId: 'room', cwd: '/tmp', state: 'waiting', unread: false, title: 'T', helpers: [], tools: 0, turns: 0 };
    let allowed: any;
    const x = { r, alive: true, pending: [{ pet: { id: 'p1', type: 'question' }, input: { questions: [] }, resolver: (v: any) => { allowed = v; } }], queue: [], entries: [] as any[], helpers: new Map(), background: new Set() };
    sess.s.set('w1', x);
    sess.respond('w1', 'p1', 'si', undefined, { 'Read the console?': HUGE });
    expect(allowed.updatedInput.answers['Read the console?']).toBe(HUGE);   // Claude gets it whole
    const e = x.entries[0];
    expect(e.text.length).toBeLessThan(MAX_TEXT_CHARS);
    expect(readFileSync(e.cut.file, 'utf8')).toContain('line 399999 of the Jenkins console');
  });

  it('a resumed transcript reads it capped, fast', async () => {
    const home = folder(), dir = folder(), id = '11111111-2222-4333-8444-555555555555';
    process.env.CLAUDE_CONFIG_DIR = home;
    mkdirSync(projectFolder(dir), { recursive: true });
    const line = (o: object) => JSON.stringify({ sessionId: id, cwd: dir, timestamp: '2026-12-21T10:14:00.000Z', ...o });
    writeFileSync(path.join(projectFolder(dir), id + '.jsonl'), [
      line({ type: 'user', uuid: 'u1', parentUuid: null, message: { role: 'user', content: HUGE } }),
      line({ type: 'assistant', uuid: 'a1', parentUuid: 'u1', message: { role: 'assistant', content: [{ type: 'text', text: 'Read it.' }] } }),
    ].join('\n') + '\n');
    const sess = new Sessions({ pathRoom: () => undefined }, { dir: folder() } as any);
    const t0 = Date.now();
    const out = await sess.transcript(id, dir);
    expect(Date.now() - t0).toBeLessThan(10_000);
    expect(out.map(e => e.type)).toEqual(['usuario', 'asistente']);
    expect(out[0].text.length).toBeLessThan(MAX_TEXT_CHARS);
    expect(out[0].cut?.file).toBeTruthy();
  });
});
