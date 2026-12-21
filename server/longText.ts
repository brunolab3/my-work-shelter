// A log entry's text past the cap (shared/longText.ts): the log keeps its head and tail around a marker, and the full
// text is saved once, as DATA/uploads/<day>/full-<hash>.txt (cleaned with the attachments after a week), for the
// intercom's «open full text» (the page window, link.local)
import path from 'node:path';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { cutText, joinCut, sizeLabel } from '../shared/longText.ts';
import { t } from '../shared/language.ts';

/** A text under the cap as it is; over it, its head and tail around the marker, with the file of the full text when
 *  `uploads` is given (the same text, the same file: written once a day) */
export function capText(text: string, uploads?: string): { text: string; cut?: { lines: number; file?: string } } {
  const c = cutText(text);
  if (!c) return { text };
  let file: string | undefined;
  if (uploads) {
    const hash = createHash('sha1').update(text).digest('hex').slice(0, 16);
    file = path.join(uploads, new Date().toISOString().slice(0, 10), `full-${hash}.txt`);
    try { if (!existsSync(file)) { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text, { mode: 0o600 }); } } catch { file = undefined; }
  }
  const marker = t('windows.textCut', { lines: c.lines, size: sizeLabel(c.chars) });
  return { text: joinCut(c, marker), cut: { lines: c.lines, ...file ? { file } : {} } };
}
