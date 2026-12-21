// QA of what is typed in the intercom and of ⌘C, with a real keyboard (Playwright) and a real Claude Code session
// (Haiku, one short job): ⌘C copies the selection in the conversation (pressing ⌘ does not move the focus to the box);
// what is typed in a conversation and in an unsent new job survives a page reload; if the conversation is closed
// without the Overseer closing it, the tab keeps what was typed to resume it; Esc with something typed only clears it
// the second time; closing a tab with something typed asks.
// The session is found by place (its room and `place.kind === 'main'`), never by dweller.
// Usage: node scripts/qa-drafts.mjs [url]   (with a test shelter: SHELTER_DATOS=/tmp/x npm run dev)
// Careful: it starts real Claude Code sessions (they spend your plan): run it against a test shelter (start the game
// with SHELTER_DATOS=/temporary/path), never against yours.
import { chromium } from 'playwright';
import { withToken } from './token.mjs';
const [url0 = 'http://127.0.0.1:5173'] = process.argv.slice(2);
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await b.newContext({ viewport: { width: 1600, height: 1000 }, permissions: ['clipboard-read', 'clipboard-write'] });
const pg = await ctx.newPage();
const errors = [];
pg.on('pageerror', e => errors.push(e.message));
const wait = ms => pg.waitForTimeout(ms);
let failures = 0;
const check = (ok, text) => { console.log((ok ? 'OK   ' : 'FAIL ') + text); if (!ok) failures++; };
const until = async (f, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await wait(300); } return false; };
const load = async () => {
  await pg.goto(withToken(url0), { waitUntil: 'load' });
  await pg.waitForFunction(() => typeof window.__ready === 'function', null, { timeout: 60000 });
  await pg.evaluate(async () => { await window.__ready(); window.__game.set({ panel: null, panelData: null }); });
};
const talk = h => pg.evaluate(h => window.dispatchEvent(new CustomEvent('shelter:go', { detail: { roomId: h.room, place: h.place, talk: true } })), h);
const options = () => pg.evaluate(() => [...document.querySelectorAll('.console .options-console li')].map(l => l.textContent.replace('▶', '').trim()));
const chooseMenu = async text => { const i = (await options()).findIndex(o => o.startsWith(text)); for (let k = 0; k < i; k++) await pg.keyboard.press('ArrowDown'); await pg.keyboard.press('Enter'); await wait(400); };
const field = () => pg.evaluate(() => document.querySelector('.console textarea')?.value ?? null);
const tabs = () => pg.evaluate(() => [...document.querySelectorAll('.console .vt-tab')].map(p => p.textContent.replace('×', '').trim()));
const DRAFT = 'This is a long draft of the conversation', NEW_JOB = 'A new job I have not sent yet';

await load();
// a repo room's dweller
const h = await pg.evaluate(() => { const hs = window.__game.get().dwellers; const repos = window.__shelter.rooms.filter(r => r.type === 'repo' && r.id !== 'bridge').map(r => r.id); return hs.find(h => h.path && repos.includes(h.room) && !h.robot) ?? hs.find(h => h.path && repos.includes(h.room)); });
console.log('Dweller:', h.name, '·', h.nameRoom);
await talk(h);
await pg.waitForSelector('.console .options-console');
await chooseMenu('Start a new job');
await pg.keyboard.type('Reply only with the sentence: the shelter holds.', { delay: 2 });
await pg.keyboard.press('Tab'); await pg.keyboard.press('ArrowLeft');   // Haiku (the last model)
await pg.keyboard.press('Enter');
check(await until(async () => (await pg.$('.console .session')) !== null, 20000), 'the job starts and the conversation shows');
const sessionId = await pg.evaluate(r => Object.values(window.__live.get().sessions).find(s => s.roomId === r && s.place?.kind === 'main' && s.state !== 'closed')?.id, h.room);
check(await until(async () => pg.evaluate(id => ['finished', 'idle'].includes(window.__live.get().sessions[id]?.state), sessionId), 90000), 'the job finishes');
await until(async () => pg.evaluate(() => /holds/i.test(document.querySelector('.console .ent.asistente')?.textContent ?? '')), 10000);

// ---- ⌘C copies the selection in the conversation
await pg.evaluate(() => { const el = document.querySelector('.console .ent.asistente'); (document.activeElement)?.blur?.(); const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
await pg.keyboard.down('Meta'); await wait(80);
const after = await pg.evaluate(() => ({ sel: getSelection().toString(), focus: document.activeElement?.tagName }));
check(/holds/i.test(after.sel) && after.focus !== 'TEXTAREA', `pressing ⌘ does not move the selection to the box (focus: ${after.focus})`);
await pg.evaluate(() => navigator.clipboard.writeText('-'));
await pg.keyboard.press('c'); await pg.keyboard.up('Meta'); await wait(200);
const copied = await pg.evaluate(() => navigator.clipboard.readText());
check(/holds/i.test(copied), `⌘C copies the selected reply («${copied.trim().slice(0, 40)}»)`);
// typing outside the box still goes to it
await pg.keyboard.type(DRAFT, { delay: 2 });
check((await field())?.startsWith('This is a long draft'), 'typing outside the box goes to it');

// ---- Esc with something typed: the first one does not clear it; the second does (and it is typed again)
await pg.focus('.console textarea'); await pg.keyboard.press('Escape'); await wait(150);
check((await field())?.startsWith('This is a long draft') && await pg.isVisible('.console'), 'Esc with something typed does not clear it the first time');
await pg.keyboard.press('Escape'); await wait(150);
check((await field()) === '', 'Esc again, right away, clears it');
await pg.keyboard.type(DRAFT, { delay: 2 });

// ---- another tab with an unsent new job
await pg.keyboard.press('Meta+t'); await wait(500);
await chooseMenu('Start a new job');
await pg.keyboard.type(NEW_JOB, { delay: 2 });
await wait(500);

// ---- reload the page («Apply the game's changes»): everything stays
await load();
await talk(h);
await pg.waitForSelector('.console');
await until(async () => (await tabs()).length === 2, 8000);
check((await tabs()).length === 2, `after the reload, both tabs are still there (${(await tabs()).join(' | ')})`);
check((await field()) === NEW_JOB, 'and the unsent new job keeps what was typed');
check(await pg.evaluate(() => document.querySelectorAll('.console .vt-tab .mark-draft').length === 2), 'both tabs with something typed show ✎');
await pg.keyboard.press('Meta+1'); await wait(400);
check(await pg.$('.console .session') !== null && (await field()) === DRAFT, 'and the conversation keeps its draft');

// ---- the conversation is closed without the Overseer closing it (by itself, on a restart, from outside)
await pg.evaluate(id => window.__client.send({ t: 'closeSession', sessionId: id }), sessionId);
await until(async () => (await pg.$('.console .transcript-preview')) !== null, 8000);
check(await pg.$('.console .transcript-preview') !== null && (await field()) === DRAFT, 'closed by itself, the tab stays to resume it with what was typed');
await load(); await talk(h); await pg.waitForSelector('.console'); await wait(800);
check((await tabs()).length === 2, 'and it is still there after another reload');

// ---- closing a tab with something typed by hand asks
await pg.keyboard.press('Meta+w'); await wait(300);
check(await pg.isVisible('.vt-confirm'), '⌘W with something typed asks before clearing it');
await pg.keyboard.press('Escape'); await wait(300);
check(!(await pg.isVisible('.vt-confirm')) && (await tabs()).length === 2 && !!(await field()), 'Esc cancels and what was typed stays');
// cleanup: cleared on purpose
await pg.keyboard.press('Meta+Shift+w'); await wait(300); await pg.keyboard.press('Enter'); await wait(500);
check(!(await pg.isVisible('.console')), 'closing and clearing it, confirmed, closes');

check(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' · ') : ''));
await b.close();
console.log(failures ? `\n${failures} FAILED` : '\nAll OK');
process.exit(failures ? 1 : 0);
