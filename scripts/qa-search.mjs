// QA of the game menu (Esc) and the finder (⌘K), with a real keyboard (Playwright), no Claude Code sessions:
// - Esc in the shelter opens the game menu (Back, Search, Options, Shortcuts, Restart, Leave); Options, Shortcuts,
//   Restart and Leave go back to the menu with Esc; Esc in the menu goes back to the shelter. O no longer opens anything.
// - The strip no longer has «restart»: it has ⌘K (search) and Esc (menu), both clickable.
// - ⌘K opens the finder from the shelter and from an intercom (while typing); typing filters, Enter runs it (map, go to
//   a room, talk to a dweller); actions show their key; used ones move to «Frequent actions».
// Rows are found by their data-testid (`search-<id>`: `search-map`, `search-dweller:<id>`, `search-room:<id>`), the menu
// and sections by their English text (the default language).
// Usage: node scripts/qa-search.mjs [url] [screenshots-folder]   (SHELTER_DATOS for the token; use a test shelter)
import { chromium } from 'playwright';
import path from 'node:path';
import { mkdirSync } from 'node:fs';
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
await pg.evaluate(() => localStorage.removeItem('shelter.search.uses'));
const wait = ms => pg.waitForTimeout(ms);
let failures = 0;
const check = (ok, text) => { console.log((ok ? 'OK   ' : 'FAIL ') + text); if (!ok) failures++; };
const until = async (f, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await wait(150); } return false; };
const panel = () => pg.evaluate(() => window.__game.get().panel);
const options = () => pg.evaluate(() => [...document.querySelectorAll('.options-console li')].map(l => l.textContent.replace('▶', '').trim()));
const rows = () => pg.evaluate(() => [...document.querySelectorAll('.row-search')].map(f => ({ id: f.dataset.testid?.replace(/^search-/, ''), txt: f.querySelector('.txt')?.textContent, key: f.querySelector('.key')?.textContent ?? '', active: f.classList.contains('active') })));
const sections = () => pg.evaluate(() => [...document.querySelectorAll('.section-search')].map(s => s.textContent));
const open = () => pg.isVisible('.search');
const shot = p => pg.screenshot({ path: path.join(dir, p), timeout: 60000 }).catch(e => console.log('    (no screenshot: ' + e.message.split('\n')[0] + ')'));
const chooseMenu = async text => { const i = (await options()).findIndex(o => o.startsWith(text)); for (let k = 0; k < i; k++) await pg.keyboard.press('ArrowDown'); await pg.keyboard.press('Enter'); await wait(300); };
const pickRow = async id => { const k = (await rows()).findIndex(f => f.id === id); for (let x = 0; x < k; x++) await pg.keyboard.press('ArrowDown'); await pg.keyboard.press('Enter'); };

// ---- strip
check(!(await pg.$('.button-restart')), 'the strip no longer has the restart button');
check((await pg.$$eval('.button-door .key', t => t.map(x => x.textContent))).join(' ') === '⌘K Esc', 'it shows ⌘K (search) and Esc (menu)');

// ---- game menu
await pg.keyboard.press('Escape');
check(await until(async () => (await panel()) === 'menu'), 'Esc in the shelter opens the game menu');
const items = await options();
console.log('   ', items.join(' | '));
check(['Back to the shelter', 'Search', 'Options', 'Keyboard shortcuts', 'Restart the game', 'Leave the shelter'].every(t => items.some(o => o.startsWith(t))), 'with back, search, options, shortcuts, restart and leave');
await shot('game-menu.png');
for (const [name, p] of [['Options', 'options'], ['Keyboard shortcuts', 'help'], ['Restart the game', 'restart'], ['Leave the shelter', 'exit']]) {
  await chooseMenu(name);
  check((await panel()) === p, `«${name}» opens its panel`);
  await pg.keyboard.press('Escape');
  check(await until(async () => (await panel()) === 'menu'), 'and Esc goes back to the menu');
}
await pg.keyboard.press('Escape');
check(await until(async () => (await panel()) === null), 'Esc in the menu goes back to the shelter');
await pg.keyboard.press('KeyO'); await wait(300);
check((await panel()) === null, 'O no longer opens the options');
await pg.click('.button-door:nth-child(2)');
check(await until(async () => (await panel()) === 'menu'), 'the strip\'s «Esc menu» button opens the menu');
await pg.keyboard.press('Escape'); await wait(200);

// ---- finder in the shelter
await pg.keyboard.press('Meta+k');
check(await until(open), '⌘K opens the finder');
const nRec = await pg.evaluate(() => window.__client.action('conversations.recent', { limit: 20 }).then(r => r.length));
check(nRec === 0 || await until(async () => (await sections()).includes('Recent conversations'), 20000), `it brings the recent conversations of every room (${nRec})`);
const f0 = await rows();
check(f0.some(f => f.id === 'map' && f.key === 'M') && f0.some(f => f.id === 'git' && f.key === 'G'), 'actions show their key');
console.log('    sections before typing:', (await sections()).join(' | '));
await shot('finder.png');
await pg.keyboard.type('map');
check((await rows())[0]?.id === 'map', 'typing «map» puts the map first');
await pg.keyboard.press('Enter');
check(await until(async () => (await panel()) === 'map') && !(await open()), 'Enter opens it and closes the finder');
await pg.keyboard.press('Escape'); await wait(300);
await pg.keyboard.press('Meta+k'); await until(open);
check((await sections()).includes('Frequent actions'), 'what was used moves to «Frequent actions»');
check((await rows()).some(f => f.id === 'map') && (await sections()).indexOf('Frequent actions') < (await sections()).indexOf('Actions'), 'and comes before the other actions');
await pg.keyboard.type('plann');
check((await rows()).slice(0, 3).some(f => f.id === 'logistics'), 'it matches partial words («plann» → Planning)');
await pg.keyboard.press('Escape');
check(await until(async () => !(await open())) && (await panel()) === null, 'Esc closes the finder (without opening the menu)');
// go to a room and talk to a dweller
const h = await pg.evaluate(() => window.__game.get().dwellers.find(h => h.room === 'calendar'));
await pg.keyboard.press('Meta+k'); await until(open);
await pg.keyboard.type(h.name.slice(0, 4).toLowerCase());
const fh = await rows();
check(fh.some(f => f.id === 'dweller:' + h.id && f.txt === `Talk to ${h.name}`), `typing brings up dwellers («Talk to ${h.name}»)`);
await pickRow('dweller:' + h.id);
check(await until(() => pg.isVisible('.console'), 30000), 'Enter goes to them and opens their intercom');
// ⌘K while typing in the intercom
await until(() => pg.isVisible('.console .options-console'));
await pg.keyboard.press('Enter'); await wait(400);   // new job: focus in the text box
await pg.keyboard.type('draft');
await pg.keyboard.press('Meta+k');
check(await until(open), '⌘K also from an intercom\'s text box');
await pg.keyboard.press('Escape');
check(await until(async () => !(await open())) && await pg.evaluate(() => document.activeElement?.tagName === 'TEXTAREA' && document.activeElement.value === 'draft'), 'closing it puts the focus back in the box with what was typed');
await pg.keyboard.press('Meta+k'); await until(open);
await pg.keyboard.type('go to command bridge');
check((await rows())[0]?.id === 'room:bridge', '«go to command bridge» puts the room first');
await pg.keyboard.press('Enter');
check(await until(() => pg.evaluate(() => !window.__game.get().talkingWith && window.__game.get().currentRoom === 'bridge'), 30000), '«Go to Command Bridge» lowers the intercom and takes you to the room');

check(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
await b.close();
console.log(failures ? `\n${failures} FAILED` : '\nAll OK');
process.exit(failures ? 1 : 0);
