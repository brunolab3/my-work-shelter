// QA of pasting a long text in the intercom (shared/pastedText.ts, usePaste in web/src/ui/inputLine.tsx), in a new
// job's form (no Claude Code session is started):
// - a long pasted text becomes a snippet chip (its first line and lines), uploaded, instead of filling the box;
// - «insert as text» takes the chip away and puts the text in the box;
// - a short paste is left to the browser (no chip).
// Usage: node scripts/qa-paste-snippet.mjs [url] [screenshots-folder]   (server running; SHELTER_DATOS for the token;
// better with a test shelter: SHELTER_DATOS=/tmp/x SHELTER_PUERTO=3791 npx tsx server/main.ts)
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { withToken } from './token.mjs';
const [url0 = 'http://127.0.0.1:3778', dir = '_capturas'] = process.argv.slice(2);
mkdirSync(dir, { recursive: true });

const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const pg = await b.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
pg.on('pageerror', e => errors.push(e.message));
await pg.goto(withToken(url0), { waitUntil: 'load' });
await pg.waitForFunction(() => typeof window.__ready === 'function', null, { timeout: 60000 });
await pg.evaluate(async () => { await window.__ready(); window.__game.set({ panel: null, panelData: null }); });
const wait = ms => pg.waitForTimeout(ms);
let failures = 0;
const check = (ok, text) => { console.log((ok ? 'OK   ' : 'FAIL ') + text); if (!ok) failures++; };
const until = async (f, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await wait(250); } return false; };
const options = () => pg.evaluate(() => [...document.querySelectorAll('.console .options-console li')].map(l => l.textContent.replace('▶', '').trim()));
const value = () => pg.$eval('.console textarea', t => t.value);
const chips = () => pg.evaluate(() => [...document.querySelectorAll('.console .attachments-tray:not(.sent) .attachment')].map(a => ({ kind: a.className, name: a.querySelector('.name-attachment')?.textContent, lines: a.querySelector('.lines-attachment')?.textContent, insert: !!a.querySelector('.insert-attachment') })));
const paste = text => pg.evaluate(text => {
  const dt = new DataTransfer(); dt.setData('text/plain', text);
  return document.querySelector('.console textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
}, text);

const h = await pg.evaluate(() => window.__game.get().dwellers.find(h => h.room === 'calendar') ?? window.__game.get().dwellers[0]);
console.log('Dweller:', h.name, '·', h.room);
await pg.evaluate(h => window.dispatchEvent(new CustomEvent('shelter:go', { detail: { roomId: h.room, dwellerId: h.id, talk: true } })), h);
await pg.waitForSelector('.console .options-console');
const i = (await options()).findIndex(o => /^(Empezar|Start)/.test(o));
for (let k = 0; k < i; k++) await pg.keyboard.press('ArrowDown');
await pg.keyboard.press('Enter');
await pg.waitForSelector('.console .formulario textarea');

// short: left to the browser
check(await paste('a short line') === true && (await chips()).length === 0, 'a short paste is not attached');

// long: a chip with its first line and lines
const LOG = Array.from({ length: 120 }, (_, i) => `2026-12-21 10:00:${String(i % 60).padStart(2, '0')} INFO build step ${i}`).join('\n');
await pg.fill('.console textarea', 'Look at this: ');
await pg.$eval('.console textarea', t => t.setSelectionRange(t.value.length, t.value.length));
check(await paste(LOG) === false, 'a long paste is prevented');
check(await until(async () => { const l = await chips(); return l.length === 1 && !l[0].kind.includes('uploading'); }), 'and becomes a chip, uploaded');
const [c] = await chips();
check(c?.name === '2026-12-21 10:00:00 INFO build step 0' && /120/.test(c?.lines ?? '') && c.insert, `the chip shows its first line and lines (${c?.name} · ${c?.lines})`);
check(await value() === 'Look at this: ', 'the box keeps what was typed');
const title = await pg.$eval('.console .attachments-tray .attachment', a => a.title);
check(/^pasted-\d{4}\.log$/.test(title), `named as a log (${title})`);
await pg.screenshot({ path: path.join(dir, 'paste-snippet-chip.png') });

// insert as text
await pg.click('.console .attachments-tray .insert-attachment');
check(await until(async () => (await chips()).length === 0), '«insert as text» takes the chip away');
check(await value() === 'Look at this: ' + LOG, 'and puts the text at the caret');
await pg.screenshot({ path: path.join(dir, 'paste-snippet-inserted.png') });

await pg.fill('.console textarea', '');
await pg.keyboard.press('Escape');
check(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
await b.close();
console.log(failures ? `\n${failures} FAILURES` : '\nAll OK');
process.exit(failures ? 1 : 0);
