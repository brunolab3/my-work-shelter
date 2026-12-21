// QA of a PR's review page (server/reviewPage.ts): comments with their lines, one outside the diff (its warning and
// badge), one whose file couldn't be read, and the reviewer's notes for the Overseer. Renders the page and screenshots it.
// Usage: npx vite-node scripts/qa-review-page.mjs [screenshots-folder]
import { chromium } from 'playwright';
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { reviewPageHtml } from '../server/reviewPage.ts';
import { cleanDraft, excerptOf } from '../shared/reviews.ts';

const dir = process.argv[2] ?? mkdtempSync(path.join(os.tmpdir(), 'qa-review-page-'));
const file = 'src/cart/totals.ts';
const text = ['export function total(items: Item[]) {', '  let sum = 0;', '  for (const i of items) sum += i.price;', '  return sum * 1.21;', '}', '', 'export const TAX = 0.21;', ''].join('\n');
const d = cleanDraft({
  event: 'REQUEST_CHANGES', body: 'The tax is applied twice when TAX is used elsewhere.',
  questions: ['Is the 21% meant for every country?'],
  notes: ['Checked the two callers in checkout/: both pass gross prices.', 'The migration in db/ is untouched; low risk.'],
  comments: [
    { file, line: 4, start_line: 3, body: 'Use `TAX` here instead of the literal 1.21.' },
    { file, line: 7, body: 'Unused export once the line above uses it? Then drop it.' },
    { file: 'src/missing.ts', line: 2, body: 'Same pattern here.' },
  ],
}, 'a'.repeat(40), undefined, i => `c${i}`);
d.comments[0].excerpt = excerptOf(text, 4, 3);
d.comments[1].excerpt = excerptOf(text, 7); d.comments[1].outside = true; d.comments[1].post = false;
d.comments[2].unread = 'file'; d.comments[2].post = false;
const html = reviewPageHtml({ pr: { repo: 'acme/web', number: 12, url: 'https://github.com/acme/web/pull/12', title: 'Cart totals with taxes', author: 'ana' },
  branch: 'QA-7-cart', base: 'main', state: 'drafting', draft: d, series: { waitsFor: [], blocks: [] } });
const page = path.join(dir, 'review-page.html');
writeFileSync(page, html);

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? '✓' : '✗'} ${what}`); if (!ok) failed++; };
check((html.match(/<pre class="code">/g) ?? []).length === 2, 'the two readable comments show their lines');
check(html.includes('class="badge out"'), 'a comment outside the diff has its badge');
check(html.includes('📌'), 'the notes section is there');
check(html.indexOf('📌') < html.indexOf('class="card'), 'the notes sit near the questions, above the comments');
const b = await chromium.launch();
const pg = await b.newPage({ viewport: { width: 1100, height: 1500 } });
await pg.goto('file://' + page);
await pg.screenshot({ path: path.join(dir, 'review-page.png'), fullPage: true });
await b.close();
console.log(path.join(dir, 'review-page.png'));
process.exit(failed ? 1 : 0);
