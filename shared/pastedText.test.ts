import { describe, it, expect } from 'vitest';
import { LONG_PASTE, isLongPaste, lineCount, sniffKind, snippetName, firstLine, takeLongPaste, answerWithFiles } from './pastedText';

const lines = (n: number, f = (i: number) => `line ${i}`) => Array.from({ length: n }, (_, i) => f(i)).join('\n');

describe('a long pasted text goes as a snippet', () => {
  it('is long over the characters or the lines', () => {
    expect(isLongPaste('x'.repeat(LONG_PASTE.chars))).toBe(false);
    expect(isLongPaste('x'.repeat(LONG_PASTE.chars + 1))).toBe(true);
    expect(isLongPaste(lines(LONG_PASTE.lines))).toBe(false);
    expect(isLongPaste(lines(LONG_PASTE.lines + 1))).toBe(true);
    expect(isLongPaste(lines(LONG_PASTE.lines) + '\n')).toBe(false);   // a trailing newline isn't a line
    expect(lineCount('')).toBe(0);
  });

  it('sniffs what it clearly is', () => {
    expect(sniffKind(JSON.stringify({ a: [1, 2], b: { c: 'd' } }, null, 2))).toBe('json');
    expect(sniffKind('{ not: json')).toBe('txt');
    expect(sniffKind('diff --git a/x.ts b/x.ts\nindex 1..2\n--- a/x.ts\n+++ b/x.ts\n@@ -1 +1 @@\n-a\n+b')).toBe('diff');
    expect(sniffKind('--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b')).toBe('diff');
    expect(sniffKind(lines(20, i => `2026-12-21 10:00:${String(i).padStart(2, '0')} INFO step ${i}`))).toBe('log');
    expect(sniffKind(lines(20, i => `[12:00:${String(i).padStart(2, '0')}] Building ${i}`))).toBe('log');
    expect(sniffKind('# Title\n\nSome prose.\n\n- a\n- b')).toBe('md');
    expect(sniffKind('text\n```ts\nconst a = 1;\n```\nmore')).toBe('md');
    expect(sniffKind('just some prose, nothing else\nand another line')).toBe('txt');
  });

  it('names it by the time and its kind, and shows its first line', () => {
    expect(snippetName('{"a":1}', new Date(2026, 11, 21, 9, 5))).toBe('pasted-0905.json');
    expect(snippetName('hello', new Date(2026, 11, 21, 14, 30))).toBe('pasted-1430.txt');
    expect(firstLine('\n\n  first one  \nsecond')).toBe('first one');
    expect(firstLine('x'.repeat(100), 10)).toBe('x'.repeat(9) + '…');
  });

  it('attaches a long paste as a text file and leaves a short one alone', async () => {
    const calls: [File[], string][] = [];
    const attach = (f: File[], text: string) => { calls.push([f, text]); };
    expect(takeLongPaste('short', attach)).toBe(false);
    expect(calls).toEqual([]);
    const log = lines(100, i => `2026-12-21T10:00:00 ERROR failure ${i}`);
    expect(takeLongPaste(log, attach, new Date(2026, 11, 21, 10, 7))).toBe(true);
    const [[files, text]] = calls;
    expect(files).toHaveLength(1);
    expect(files[0].name).toBe('pasted-1007.log');
    expect(files[0].type).toBe('text/plain');
    expect(await files[0].text()).toBe(log);
    expect(text).toBe(log);
  });

  it('an answer carries its text and a line per file', () => {
    expect(answerWithFiles('  see this ', ['/d/uploads/x-pasted-1007.log'])).toMatch(/^see this\n.*\/d\/uploads\/x-pasted-1007\.log$/);
    expect(answerWithFiles('', ['/p'])).not.toMatch(/^\n/);
    expect(answerWithFiles('only text', [])).toBe('only text');
  });
});
