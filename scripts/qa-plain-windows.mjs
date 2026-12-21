// QA of the game's Hud and windows in the plain client (web/src/plain/windows.tsx), with Playwright and no Claude
// sessions: the Hud in the top bar (plain-hud) and its compaction, a terminal minimised to the bar, the «Página» window
// minimised and restored from its NAV chip, a stand-in dweller's conversation in its room (no intercom window), its COM
// chip (plain-com-<room>) going back to it, its rail's «Terminal» and ⌘B into the bar; a page window's «💬 open
// conversation» going to the conversation it came from; the windows open below the room's
// panel tabs (the Bridge's: its conversation and room panel, no generic ones), and ⌘K
// opens the plain switcher from inside a terminal and the conversation. Then the app window's ties (Electron's window functions, presence),
// a notice, the pre-flight box, the Esc menu (Game View, no frame-rate option) and a room board's Esc (the Bridge's).
// Usage: node scripts/qa-plain-windows.mjs [url] [screenshots-folder]   (server running; SHELTER_DATOS for the token)
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { withToken } from './token.mjs';
const [url0 = 'http://127.0.0.1:3778', dir = '_capturas'] = process.argv.slice(2);
mkdirSync(dir, { recursive: true });
const b = await chromium.launch();
const pg = await b.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [], presence = [];
pg.on('pageerror', e => errors.push(e.message));
pg.on('websocket', ws => ws.on('framesent', f => { if (String(f.payload).includes('"presence"')) presence.push(f.payload); }));
await pg.addInitScript(() => localStorage.setItem('shelter.language', 'en'));
await pg.goto(withToken(url0 + '/plain.html'), { waitUntil: 'load' });
await pg.waitForFunction(() => window.__live?.get().state, null, { timeout: 30000 });
// a fresh test shelter opens the game's welcome (the plain client mounts the game's panels): past it, as qa-plain.mjs does
await pg.evaluate(async () => { if (!window.__live.get().state.doneWelcome) await window.__client.action('save', { patch: { doneWelcome: true } }); window.__game.set({ panel: null, panelData: null }); });
await pg.waitForTimeout(800);
const wait = ms => pg.waitForTimeout(ms);
const shot = n => pg.screenshot({ path: `${dir}/plain-windows-${n}.png` });
let failures = 0;
const check = (ok, text) => { console.log((ok ? 'OK   ' : 'FAIL ') + text); if (!ok) failures++; };
const compact = () => pg.locator('[data-testid=plain-hud] .power-strip').getAttribute('data-compact');

check(await pg.locator('[data-testid=plain-hud] .power-strip').count() === 1, 'the Hud is in the top bar');
await pg.setViewportSize({ width: 1920, height: 1000 }); await wait(400);
check(await compact() === '0', 'with room, the Hud is not compacted');
await pg.setViewportSize({ width: 1100, height: 800 }); await wait(400);
check(Number(await compact()) > 0, 'narrower, the Hud compacts');
await pg.setViewportSize({ width: 1600, height: 1000 }); await wait(400);
await shot('hud');

// a room with a conversation (a repo room, Logistics or the Bridge: the others show only their board) and a folder
const room = await pg.evaluate(() => { const r = window.__live.get().state.rooms.find(x => (x.folder ?? x.path) && ['repo', 'coordination', 'bridge'].includes(x.type)); return { id: r.id, name: r.name, folder: r.folder ?? r.path }; });
// the Bridge in front, so its panel tabs are on the page: only its conversation and room panel
await pg.click('[data-testid=plain-tab-settings]'); await wait(200);
await pg.click('[data-testid=plain-room-bridge]'); await wait(300);
const tabsBottom = await pg.evaluate(() => document.querySelector('.plain-tabs')?.getBoundingClientRect().bottom ?? 0);
check(tabsBottom > 0, 'a room\'s panel tabs are on the page');
const tabs = await pg.$$eval('.plain-tabs [data-testid^=plain-paneltab-]', xs => xs.map(x => x.dataset.testid.slice('plain-paneltab-'.length)));
check(tabs.join() === 'conversation,room', `the Bridge's tabs are its conversation and room panel, no generic ones: ${tabs.join(', ')}`);
const top = sel => pg.evaluate(sel => document.querySelector(sel)?.getBoundingClientRect().top ?? -1, sel);
const switcherFrom = async (where, focus) => {
  await focus(); await pg.keyboard.press('Meta+k'); await wait(300);
  check(await pg.locator('[data-testid=plain-switcher]').count() === 1, `⌘K from ${where} opens the plain switcher`);
  check(await pg.locator('.search-backdrop').count() === 0, `and not the game's finder`);
  await pg.keyboard.press('Escape'); await wait(200);
};
await pg.evaluate(r => window.__windows.openTerminalIn('sala:' + r.id, r.id, r.name, r.folder), room); await wait(1500);
check(await pg.locator('[data-testid=plain-window-terminals] .window-terminal').count() === 1, 'a terminal window opens');
check(await top('.window-terminal') >= tabsBottom, 'below the panel tabs');
await switcherFrom('a terminal', () => pg.locator('.window-terminal .xterm-helper-textarea').first().focus());
await pg.locator('.window-terminal .xterm-helper-textarea').first().focus(); await pg.keyboard.press('Meta+m'); await wait(400);
check((await pg.evaluate(() => window.__windows.terminals.get().list.map(v => v.minimized))).join() === 'true', '⌘M minimises it to the bar');
check(await pg.locator('[data-testid=plain-bar] .bar-row.term .chip-terminal').count() === 1, 'its TERM chip is on the bar');

await pg.evaluate(() => window.__windows.openPage('about:blank', 'QA page')); await wait(800);
check(await pg.locator('[data-testid=plain-window-pages] .window-browser').count() === 1, 'the «Página» window opens');
check(await top('.window-browser') >= tabsBottom, 'below the panel tabs');
const nav = pg.locator('[data-testid=plain-bar] .bar-row.nav .chip-terminal');
await nav.click(); await wait(300);
check((await pg.evaluate(() => window.__windows.browsers.get().list.map(v => v.minimized))).join() === 'true', 'its NAV chip minimises it');
await nav.click(); await wait(300);
check((await pg.evaluate(() => window.__windows.browsers.get().list.map(v => v.minimized))).join() === 'false', 'and brings it back');

// a stand-in dweller (plain-panels' world.ts publishes the real ones): talking to them opens their room's conversation,
// docked in the page, not a floating intercom
await pg.evaluate(r => { window.__game.set({ dwellers: [{ id: 'qa-dweller', place: 'room:' + r.id, name: 'QA', nickname: 'QA', type: 'qa', bio: '', room: r.id, nameRoom: r.name, path: r.folder, state: 'idle' }] }); window.dispatchEvent(new CustomEvent('shelter:go', { detail: { place: 'room:' + r.id, talk: true } })); }, room); await wait(1000);
const convo = pg.locator('[data-testid=plain-panel-conversation] [data-testid=plain-convo]');
check(await convo.count() === 1 && await pg.locator('.console').count() === 0, 'talking to a dweller shows their room\'s conversation, no intercom window');
await switcherFrom('the conversation', () => convo.locator('button').first().focus());
// its rail's «Terminal» brings the room's terminal (minimised above) back
await convo.locator('[data-testid=plain-rail-terminal]').click(); await wait(800);
check(await pg.evaluate(id => window.__windows.terminals.get().list.some(v => v.id === 'sala:' + id && !v.minimized), room.id), 'the rail\'s «Terminal» opens the room\'s terminal');
await pg.evaluate(() => window.__windows.terminals.set(e => ({ list: e.list.map(v => ({ ...v, minimized: true })) }))); await wait(200);
const com = pg.locator(`[data-testid=plain-com-${room.id}]`);
check(await com.count() === 1, `its COM chip plain-com-${room.id} is on the bar`);
await shot('windows');
// (something written keeps its tab when left, as in the game, and so its chip)
await pg.evaluate(id => window.__intercoms.set(e => ({ list: e.list.map(w => w.place === 'room:' + id ? { ...w, tabs: w.tabs.map(x => ({ ...x, draft: 'QA' })) } : w) })), room.id);
await pg.click('[data-testid=plain-tab-board]'); await wait(300);
await com.click(); await wait(500);
check(await convo.count() === 1 && await pg.locator('.console').count() === 0, 'its COM chip goes back to the room\'s conversation');
await pg.evaluate(() => { window.__intercoms.set({ list: [] }); window.__game.set({ talkingWith: null }); });
// a page opened from a conversation: «💬 open conversation» in its window's bar goes to that conversation, docked in its
// room (the lookup by file, page.conversation, is qa-review-room.mjs's and server/pageConversation.test.ts's)
await pg.click('[data-testid=plain-tab-board]'); await wait(300);
await pg.evaluate(r => { const now = Date.now(); window.__live.set(e => ({ sessions: { ...e.sessions, qa_s: { id: 'qa_s', claudeId: 'qa_sc', dwellerId: 'qa-dweller', roomId: r.id, cwd: r.folder, state: 'idle', activity: null, unread: false, title: 'QA work', pending: 0, helpers: [], tools: 0, turns: 1, created: now, updated: now } } })); window.__windows.browsers.set({ list: [] }); window.__windows.openPage('about:blank', 'QA compare', 'qa_s', r.folder + '/qa-compare.html'); }, room); await wait(800);
const pageConvo = pg.locator('[data-testid=plain-window-pages] .window-browser .page-conversation');
check(await pageConvo.waitFor({ timeout: 5000 }).then(() => true, () => false), 'a page from a conversation has «💬 open conversation» in its window bar');
check(await convo.count() === 0, '(over the board, no conversation in front)');
await pageConvo.click(); await wait(800);
check(await convo.count() === 1 && await pg.locator('.console').count() === 0, 'clicking it shows that conversation docked in its room');
await pg.evaluate(() => { window.__windows.browsers.set({ list: [] }); window.__live.set(e => { const { qa_s, ...rest } = e.sessions; return { sessions: rest }; }); window.__intercoms.set({ list: [] }); window.__game.set({ talkingWith: null }); });
await pg.keyboard.press('Meta+b'); await wait(300);
check(await pg.locator('[data-testid=plain-bar].selecting').count() === 1, '⌘B enters the bar');
await pg.keyboard.press('Escape'); await wait(200);

// the app window's ties (web/src/ui/appWindow.ts), as in the game
check(await pg.evaluate(() => ['__exitShelter', '__surface', '__findShortcut', '__searchShortcut', '__browserShortcut'].every(n => typeof window[n] === 'function')), 'Electron\'s window functions are defined (closing, panic key, ⌘F, ⌘K, browsers)');
check(presence.length > 0, 'the page tells the server its presence');
// notices, the pre-flight box, the Esc menu
await pg.evaluate(() => window.__live.set(e => ({ notices: [...e.notices, { id: Date.now(), level: 'info', text: 'QA notice' }] }))); await wait(300);
check(await pg.locator('.teletypes .teletype', { hasText: 'QA notice' }).count() === 1, 'a notice shows as a teletype');
await pg.evaluate(() => window.__game.set({ talkingWith: null })); await wait(300);
await pg.evaluate(() => window.__windows.openPreflight('QA-1')); await wait(500);
check(await pg.locator('.pf-box').count() === 1 && await pg.locator('.plain-stage .pf-box').count() === 0, 'the pre-flight box opens over the page, outside any panel');
await shot('preflight');
await pg.keyboard.press('Escape'); await wait(300);
check(await pg.locator('.pf-box').count() === 0, 'Esc closes it');
// the windows stay over the panels, as in the game (nextZ starts above .device): the page window goes to the bar first
await pg.evaluate(() => window.__windows.browsers.set(e => ({ list: e.list.map(v => ({ ...v, minimized: true })) })));
await pg.click('[data-testid=plain-tab-board]'); await wait(300);
await pg.keyboard.press('Escape'); await wait(300);
const menu = pg.locator('[data-testid=plain-window-panels] .device');
check(await menu.count() === 1, 'Esc opens the game menu');
const entry = text => menu.locator('li .txt', { hasText: new RegExp(`^${text}$`) });
check(await entry('Game View').count() === 1 && await entry('Plain View').count() === 0, 'its view entry is «Game View»');
check(await menu.locator('li', { hasText: 'Restart the game' }).count() === 1, 'it has «Restart the game»');
await shot('menu');
await menu.locator('li', { hasText: 'Options' }).first().click(); await wait(300);
check(await menu.locator('li', { hasText: 'Messages loaded per conversation' }).count() === 1 && await menu.locator('li', { hasText: 'Master volume' }).count() === 1 && await menu.locator('li', { hasText: 'Frame rate' }).count() === 0, 'Options keeps the sound rows, without the frame rate');
await pg.keyboard.press('Escape'); await wait(200);
check(await entry('Game View').count() === 1, 'Esc goes back to the menu');
await pg.keyboard.press('Escape'); await wait(200);
check(await menu.count() === 0, 'and Esc again closes it');
await pg.locator('[data-testid=plain-hud] .button-door', { hasText: 'Esc' }).click(); await wait(300);
check(await menu.count() === 1, 'the Hud\'s Esc door opens it too');
await pg.keyboard.press('Escape'); await wait(200);
// a room's board: its device's Esc brings it back on its first screen, not an empty tab
await pg.click('[data-testid=plain-tab-settings]'); await wait(300);
if (await pg.locator('[data-testid=plain-room-bridge]').count()) {
  await pg.click('[data-testid=plain-room-bridge]'); await pg.click('[data-testid=plain-paneltab-room]'); await wait(500);
  const board = pg.locator('[data-testid=plain-panel-room] .device');
  check(await board.count() === 1, 'the Bridge opens its room panel');
  await board.click({ position: { x: 20, y: 60 } }).catch(() => {}); await pg.keyboard.press('Escape'); await wait(500);
  check(await board.count() === 1, 'after its Esc the room panel is still there');
  check(await menu.count() === 0, 'and Esc on a board is the board\'s, not the game menu');
}

check(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
await b.close();
console.log(failures ? `${failures} failed` : 'all OK');
process.exit(failures ? 1 : 0);
