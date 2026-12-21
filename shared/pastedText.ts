import { t } from './language.ts';

// A long pasted text goes as a snippet file instead of filling a text box: the intercom's composer and answer boxes
// (web/src/ui/inputLine.tsx) and the review page's answers (server/attachments.ts, snippetAnswer).

/** Over this many characters or lines, a pasted text is a snippet */
export const LONG_PASTE = { chars: 2000, lines: 40 } as const;

export const lineCount = (s: string) => (s ? s.split('\n').length - (s.endsWith('\n') ? 1 : 0) : 0);
export const isLongPaste = (s: string) => s.length > LONG_PASTE.chars || lineCount(s) > LONG_PASTE.lines;

export type SnippetKind = 'txt' | 'md' | 'json' | 'diff' | 'log';

const LOG_LINE = /^\[?(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}|\d{2}:\d{2}:\d{2}|(INFO|WARN|WARNING|ERROR|DEBUG|TRACE|FATAL)\b)/;

/** What the text clearly is, from a cheap look; txt when in doubt */
export function sniffKind(s: string): SnippetKind {
  const x = s.trim();
  if (/^[[{]/.test(x)) { try { JSON.parse(x); return 'json'; } catch { /* not JSON */ } }
  if (/^diff --git /m.test(x) || (/^--- \S/m.test(x) && /^\+\+\+ \S/m.test(x) && /^@@ /m.test(x))) return 'diff';
  const lines = x.split('\n').filter(l => l.trim());
  if (lines.length >= 3 && lines.filter(l => LOG_LINE.test(l)).length / lines.length >= 0.5) return 'log';
  if (/^#{1,6} \S/m.test(x) || (x.match(/^```/gm)?.length ?? 0) >= 2) return 'md';
  return 'txt';
}

/** pasted-HHMM.<kind>, by the local time */
export const snippetName = (s: string, now = new Date()) =>
  `pasted-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}.${sniffKind(s)}`;

/** The chip's caption: its first non-empty line, cut */
export const firstLine = (s: string, max = 60) => { const l = s.split('\n').find(x => x.trim())?.trim() ?? ''; return l.length > max ? l.slice(0, max - 1) + '…' : l; };

/** A long pasted text goes to `attach` as a snippet file; true when it took it (the paste is then prevented) */
export function takeLongPaste(text: string, attach: (files: File[], text: string) => void, now = new Date()) {
  if (!isLongPaste(text)) return false;
  attach([new File([text], snippetName(text, now), { type: 'text/plain' })], text);
  return true;
}

/** An answer with files (a long paste saved as a snippet): its text, then a line with each file's path */
export const answerWithFiles = (text: string, paths: string[]) =>
  [text.trim(), ...paths.map(path => t('windows.snippetAnswer', { path }))].filter(Boolean).join('\n');
