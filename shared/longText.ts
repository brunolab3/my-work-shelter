// A log entry's text is never sent or drawn whole past a cap (an 18 MB pasted log broke an intercom): the server keeps
// its head and tail with a marker and saves the full text to a file (server/longText.ts); the client folds any text
// still over the cap the same way and never parses it as markdown (Session.tsx)
export const MAX_TEXT_CHARS = 20_000, MAX_TEXT_LINES = 400;

/** Whether a text goes past the cap, counting lines only up to the cap (cheap on huge texts) */
export function overCap(text: string): boolean {
  if (text.length > MAX_TEXT_CHARS) return true;
  for (let i = -1, n = 0; (i = text.indexOf('\n', i + 1)) >= 0;) if (++n >= MAX_TEXT_LINES) return true;
  return false;
}

export const sizeLabel = (n: number) => n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
const lineCount = (s: string) => { let n = 1; for (let i = -1; (i = s.indexOf('\n', i + 1)) >= 0;) n++; return n; };

/** A text over the cap as its head (half the cap) and tail (a quarter), and how many lines and characters were left
 *  out between them; under the cap, the text as it is */
export function cutText(text: string): { head: string; tail: string; lines: number; chars: number } | null {
  if (!overCap(text)) return null;
  const headLines = MAX_TEXT_LINES / 2, tailLines = MAX_TEXT_LINES / 4;
  let head = text.slice(0, MAX_TEXT_CHARS / 2);
  for (let i = -1, n = 0; (i = head.indexOf('\n', i + 1)) >= 0;) if (++n >= headLines) { head = head.slice(0, i); break; }
  let tail = text.slice(Math.max(head.length, text.length - MAX_TEXT_CHARS / 4));
  for (let i = tail.length, n = 0; (i = tail.lastIndexOf('\n', i - 1)) >= 0 && i > 0;) if (++n >= tailLines) { tail = tail.slice(i + 1); break; }
  return { head, tail, lines: Math.max(0, lineCount(text) - lineCount(head) - lineCount(tail)), chars: text.length - head.length - tail.length };
}

/** The cut text joined around a marker line; a code fence left open by the head is closed before it and reopened after */
export function joinCut(c: { head: string; tail: string }, marker: string): string {
  const open = (c.head.match(/^\s*```/gm)?.length ?? 0) % 2 === 1;
  return open ? `${c.head}\n\`\`\`\n\n${marker}\n\n\`\`\`\n${c.tail}` : `${c.head}\n\n${marker}\n\n${c.tail}`;
}
