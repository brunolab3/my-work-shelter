// QA of the intercom as a window, with a real keyboard (Playwright) and real Claude Code sessions (Haiku, two short jobs;
// the first, with «Ask me» permissions, asks to create a file and waits: it is never approved): Esc and ← are «back» in
// the menus; one place runs two jobs at once in two tabs (⌘T); ⌘↓ minimizes to the bar and the bar brings it back as it
// was (what was typed and not sent too); ⌘↑ maximizes; Esc at the top goes back to the shelter without stopping
// anything; ⌘W with a job running asks (Esc cancels, Enter closes); × with nothing running closes without asking.
// Sessions are found by place (their room and `place.kind === 'main'`), never by dweller.
// Usage: node scripts/qa-intercom.mjs [url] [screenshots-folder]   (server running; SHELTER_DATOS for the token)
// Careful: it starts real Claude Code sessions (they spend your plan): run it against a test shelter (start the game
// with SHELTER_DATOS=/temporary/path), never against yours.
import { chromium } from 'playwright';
import { withToken } from './token.mjs';
const [url0 = 'http://127.0.0.1:3778', dir = '_capturas'] = process.argv.slice(2);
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
const tabs = () => pg.evaluate(() => [...document.querySelectorAll('.console .vt-tab')].map(p => p.textContent.replace('×', '').trim()));
const options = () => pg.evaluate(() => [...document.querySelectorAll('.console .options-console li')].map(l => l.textContent.replace('▶', '').trim()));
const until = async (f, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await wait(300); } return false; };
const sessionsOf = roomId => pg.evaluate(r => Object.values(window.__live.get().sessions).filter(s => s.roomId === r && s.place?.kind === 'main' && s.state !== 'closed').map(s => s.state), roomId);
const chooseMenu = async text => { const i = (await options()).findIndex(o => o.startsWith(text)); for (let k = 0; k < i; k++) await pg.keyboard.press('ArrowDown'); await pg.keyboard.press('Enter'); await wait(400); };
// in the new-job form: the chip that is on in a row of chips («Model», «Permissions»)
const chipOn = row => pg.evaluate(r => [...document.querySelectorAll('.console .row-chips')].find(x => x.querySelector('.lbl')?.textContent === r)?.querySelector('.chip.on')?.textContent, row);
// Tab to the chips, ← to Haiku (the last model) and, with `ask`, ↓↓ and ← until the permissions are «Ask me»
const haiku = async ask => {
  await pg.keyboard.press('Tab'); await pg.keyboard.press('ArrowLeft');
  if (!ask) return;
  await pg.keyboard.press('ArrowDown'); await pg.keyboard.press('ArrowDown');
  for (let k = 0; k < 5 && (await chipOn('Permissions')) !== 'Ask me'; k++) await pg.keyboard.press('ArrowLeft');
};

// a repo room's dweller, with no jobs in its main copy
const h = await pg.evaluate(() => { const g = window.__game.get(), vs = Object.values(window.__live.get().sessions); const repos = window.__shelter.rooms.filter(r => r.type === 'repo' && r.id !== 'bridge').map(r => r.id); return g.dwellers.find(h => h.path && repos.includes(h.room) && !h.robot && !vs.some(s => s.roomId === h.room && s.place?.kind === 'main' && s.state !== 'closed')) ?? g.dwellers.find(h => h.path && repos.includes(h.room)); });
console.log('Dweller:', h.name, '·', h.nameRoom);
await pg.evaluate(h => window.dispatchEvent(new CustomEvent('shelter:go', { detail: { roomId: h.room, place: h.place, talk: true } })), h);
await pg.waitForSelector('.console .options-console');
check((await tabs()).length === 1, 'talking opens the intercom with one tab');

// ---- back without going down to «Back»
await chooseMenu('View their profile');
check(await pg.isVisible('.console .card'), 'it opens the profile');
await pg.keyboard.press('Escape'); await wait(300);
check(await pg.isVisible('.console') && (await options())[0]?.startsWith('Start a new job'), 'Esc in the profile goes back to the menu (does not close)');
await chooseMenu('Resume a previous job');
await until(async () => !/Searching|Looking for/.test(await pg.textContent('.console .voice') ?? ''), 8000);
await pg.keyboard.press('ArrowLeft'); await wait(300);
check((await options())[0]?.startsWith('Start a new job'), '← in the archive goes back to the menu');

// ---- first job (asks permission to write: it stays «waiting», running; never approved)
await chooseMenu('Start a new job');
await pg.keyboard.type('Use the Write tool to create the file qa-intercom-delete.txt with the text hello. Do nothing else.', { delay: 2 });
await haiku(true);
check(await chipOn('Model') === 'Haiku' && await chipOn('Permissions') === 'Ask me', 'Haiku with «Ask me» permissions');
await pg.keyboard.press('Enter');
check(await until(async () => (await sessionsOf(h.room)).length === 1, 15000), 'the first job starts');
check(await until(async () => (await pg.$('.console .session')) !== null, 8000), 'and the tab turns into the conversation');
// ---- a second job at once, in another tab
await pg.keyboard.press('Meta+t'); await wait(500);
check((await tabs()).length === 2 && (await options())[0]?.startsWith('Start a new job'), '⌘T opens a tab with the menu');
await chooseMenu('Start a new job');
await pg.keyboard.type('Reply only: hello two.', { delay: 2 });
await haiku(false);
await pg.keyboard.press('Enter');
check(await until(async () => (await sessionsOf(h.room)).length === 2, 15000), 'the same place runs two jobs at once');
check(!(await pg.isVisible('.teletype.error')), 'no error notices');
await until(async () => (await sessionsOf(h.room)).some(e => e === 'waiting'), 40000);
await pg.screenshot({ path: `${dir}/qa-intercom-tabs.png` });
check((await sessionsOf(h.room)).includes('waiting'), 'the first one waits for you (permission) while the other gets on with its own: ' + (await sessionsOf(h.room)).join(', '));

// ---- minimize and come back: as it was, with what was typed
await pg.keyboard.press('Meta+1'); await wait(500);
await pg.click('.console .request .options-console li:last-child').catch(() => {});   // «No, and I'll tell you why…» lets you type
await wait(300);
await pg.keyboard.type('unsent draft', { delay: 2 });
await pg.keyboard.press('Meta+ArrowDown'); await wait(600);
check(!(await pg.isVisible('.console')) && await pg.isVisible('.bar-windows .com .chip-terminal'), '⌘↓ minimizes: back to the shelter, and it stays in the bar');
check(await pg.evaluate(() => window.__game.get().talkingWith === null), 'the shelter has the controls again (you can walk)');
const chip = await pg.textContent('.bar-windows .com .chip-terminal');
check(/waiting/.test(chip) && /\(2\)/.test(chip), 'the bar says how the most urgent one is doing and that there are two jobs: ' + chip.trim());
await pg.click('.bar-windows .com .chip-terminal'); await wait(1500);
check(await pg.isVisible('.console') && (await tabs()).length === 2, 'the bar brings the intercom back, with its two tabs');
const written = await pg.evaluate(() => document.querySelector('.console textarea')?.value ?? '');
check(written === 'unsent draft', 'and with what was typed and not sent');

// ---- maximize and restore
await pg.keyboard.press('Meta+ArrowUp'); await wait(400);
const width = await pg.evaluate(() => document.querySelector('.console')?.getBoundingClientRect().width);
check(await pg.isVisible('.console.maximized') && width > 1400, '⌘↑ maximizes to the whole screen');
await pg.screenshot({ path: `${dir}/qa-intercom-maximized.png` });
await pg.keyboard.press('Meta+ArrowDown'); await wait(400);
check(await pg.isVisible('.console') && !(await pg.isVisible('.console.maximized')), '⌘↓ restores without minimizing');

// ---- closing with something running: it asks
await pg.keyboard.press('Meta+w'); await wait(400);
check(await pg.isVisible('.console .vt-confirm'), '⌘W with a job running asks for confirmation');
await pg.screenshot({ path: `${dir}/qa-intercom-confirm.png` });
await pg.keyboard.press('Escape'); await wait(300);
check(!(await pg.isVisible('.vt-confirm')) && (await tabs()).length === 2 && await pg.isVisible('.console'), 'Esc cancels and closes nothing');
await pg.keyboard.press('Meta+w'); await wait(300); await pg.keyboard.press('Enter');
check(await until(async () => (await sessionsOf(h.room)).length === 1, 8000) && (await tabs()).length === 1, 'Enter closes that conversation and only that one');
// ---- Esc at the top: to the shelter, without stopping anything
await until(async () => (await sessionsOf(h.room))[0] === 'finished' || (await sessionsOf(h.room))[0] === 'idle', 60000);
await pg.evaluate(() => document.querySelector('.console textarea')?.focus());
await pg.keyboard.press('Escape'); await wait(500);
check(!(await pg.isVisible('.console')) && (await sessionsOf(h.room)).length === 1, 'Esc in the conversation goes back to the shelter and the conversation stays open');
await pg.click('.bar-windows .com .chip-terminal'); await wait(1500);
await pg.click('.console .buttons-window button:last-child'); await wait(600);
check(!(await pg.isVisible('.console')) && !(await pg.isVisible('.vt-confirm')) && !(await pg.isVisible('.bar-windows .com .chip-terminal')), '× with nothing running closes without asking and leaves the bar');
check(await until(async () => (await sessionsOf(h.room)).length === 0, 8000), 'and the conversation is closed (in the archive)');
// ---- a special room (Planning) works too: in its own folder, with no worktree option
const lg = await pg.evaluate(() => window.__game.get().dwellers.find(h => h.room === 'logistics'));
if (lg) {
  await pg.evaluate(h => window.dispatchEvent(new CustomEvent('shelter:go', { detail: { roomId: h.room, place: h.place, talk: true } })), lg);
  await pg.waitForSelector('.console .options-console');
  await chooseMenu('Start a new job');
  check(!(await pg.evaluate(() => [...document.querySelectorAll('.console .row-chips .lbl')].some(x => x.textContent === 'Worktree'))), `${lg.name} (Planning): no worktree option`);
  await pg.keyboard.type('Reply only: hello from planning.', { delay: 2 });
  await haiku(false); await pg.keyboard.press('Enter');
  check(await until(async () => (await sessionsOf(lg.room)).length === 1, 15000) && !(await pg.isVisible('.teletype.error')), `${lg.name} starts a job (it used to say «This room has no folder»)`);
  const cwd = await pg.evaluate(r => Object.values(window.__live.get().sessions).find(s => s.roomId === r && s.state !== 'closed')?.cwd, lg.room);
  check(/\/salas\/logistics$/.test(cwd ?? ''), 'in the room\'s own folder: ' + cwd);
  check(await until(async () => ['finished', 'idle'].includes((await sessionsOf(lg.room))[0]), 60000), 'and it finishes');
  await pg.click('.console .buttons-window button:last-child'); await wait(600);
  await until(async () => (await sessionsOf(lg.room)).length === 0, 8000);
}
check(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
await b.close();
console.log(failures ? `\n${failures} FAILED` : '\nAll OK');
process.exit(failures ? 1 : 0);
