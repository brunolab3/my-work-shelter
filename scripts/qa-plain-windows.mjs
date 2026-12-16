// QA of the game's Hud and windows in the plain client (web/src/plain/windows.tsx), with Playwright and no Claude
// sessions: the Hud in the top bar (plain-hud) and its compaction, a terminal minimised to the bar, the «Página» window
// minimised and restored from its NAV chip, an intercom (a stand-in dweller) maximised and back, its COM chip
// (plain-com-<room>) and ⌘B into the bar.
// Usage: node scripts/qa-plain-windows.mjs [url] [screenshots-folder]   (server running; SHELTER_DATOS for the token)
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { withToken } from './token.mjs';
const [url0 = 'http://127.0.0.1:3778', dir = '_capturas'] = process.argv.slice(2);
mkdirSync(dir, { recursive: true });
const b = await chromium.launch();
const pg = await b.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
pg.on('pageerror', e => errors.push(e.message));
await pg.goto(withToken(url0 + '/plain.html'), { waitUntil: 'load' });
await pg.waitForFunction(() => window.__live?.get().state, null, { timeout: 30000 });
await pg.waitForTimeout(800);
const wait = ms => pg.waitForTimeout(ms);
const shot = n => pg.screenshot({ path: `${dir}/plain-windows-${n}.png` });
let failures = 0;
const check = (ok, text) => { console.log((ok ? 'OK   ' : 'FAIL ') + text); if (!ok) failures++; };
const compact = () => pg.locator('[data-testid=plain-hud] .power-strip').getAttribute('data-compact');

check(await pg.locator('[data-testid=plain-hud] .power-strip').count() === 1, 'the Hud is in the top bar');
check(await compact() === '0', 'with room, the Hud is not compacted');
await pg.setViewportSize({ width: 1100, height: 800 }); await wait(400);
check(Number(await compact()) > 0, 'narrower, the Hud compacts');
await pg.setViewportSize({ width: 1600, height: 1000 }); await wait(400);
await shot('hud');

const room = await pg.evaluate(() => { const r = window.__live.get().state.rooms.find(x => x.folder ?? x.path); return { id: r.id, name: r.name, folder: r.folder ?? r.path }; });
await pg.evaluate(r => window.__windows.openTerminalIn('sala:' + r.id, r.id, r.name, r.folder), room); await wait(1500);
check(await pg.locator('[data-testid=plain-window-terminals] .window-terminal').count() === 1, 'a terminal window opens');
await pg.keyboard.press('Meta+m'); await wait(400);
check((await pg.evaluate(() => window.__windows.terminals.get().list.map(v => v.minimized))).join() === 'true', '⌘M minimises it to the bar');
check(await pg.locator('[data-testid=plain-bar] .bar-row.term .chip-terminal').count() === 1, 'its TERM chip is on the bar');

await pg.evaluate(() => window.__windows.openPage('about:blank', 'QA page')); await wait(800);
check(await pg.locator('[data-testid=plain-window-pages] .window-browser').count() === 1, 'the «Página» window opens');
const nav = pg.locator('[data-testid=plain-bar] .bar-row.nav .chip-terminal');
await nav.click(); await wait(300);
check((await pg.evaluate(() => window.__windows.browsers.get().list.map(v => v.minimized))).join() === 'true', 'its NAV chip minimises it');
await nav.click(); await wait(300);
check((await pg.evaluate(() => window.__windows.browsers.get().list.map(v => v.minimized))).join() === 'false', 'and brings it back');

// a stand-in dweller (plain-panels' world.ts publishes the real ones)
await pg.evaluate(r => { window.__game.set({ dwellers: [{ id: 'qa-dweller', name: 'QA', nickname: 'QA', type: 'qa', bio: '', room: r.id, nameRoom: r.name, path: r.folder, state: 'idle' }] }); window.__game.set({ talkingWith: 'qa-dweller' }); }, room); await wait(1000);
const intercom = pg.locator('[data-testid=plain-window-intercom] .console');
check(await intercom.count() === 1, 'the intercom opens');
check(await pg.locator(`[data-testid=plain-com-${room.id}]`).count() === 1, `its COM chip plain-com-${room.id} is on the bar`);
await shot('windows');
await intercom.locator('button.console-x', { hasText: '▢' }).click(); await wait(300);
check(await pg.locator('.console.maximized').count() === 1, 'the intercom maximises');
await intercom.locator('button.console-x', { hasText: '❐' }).click(); await wait(300);
check(await pg.locator('.console.maximized').count() === 0, 'and restores its size');
await pg.keyboard.press('Meta+b'); await wait(300);
check(await pg.locator('[data-testid=plain-bar].selecting').count() === 1, '⌘B enters the bar');
await pg.keyboard.press('Escape');

check(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
await b.close();
console.log(failures ? `${failures} failed` : 'all OK');
process.exit(failures ? 1 : 0);
