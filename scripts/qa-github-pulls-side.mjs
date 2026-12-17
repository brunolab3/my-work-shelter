// QA in the real window (Electron, over CDP): GitHub opened on its pull requests (github.com/pulls, as the git window's
// «Pull requests» opens it) goes on the left beside the intercom like «Página»; the same page in front closes again,
// and so does Esc on its frame; opened on its notifications it stays a centred window.
// Usage: node scripts/qa-github-pulls-side.mjs [cdp-port] [screenshots-folder]
//   (Electron with SHELTER_DEV=1 SHELTER_CDP=<port>, a temporary --user-data-dir and a test shelter: SHELTER_DATOS, SHELTER_PUERTO)
import { chromium } from 'playwright';
const [port = '9333', dir = '_capturas'] = process.argv.slice(2);
const b = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
const pg = b.contexts()[0].pages().find(p => !p.url().startsWith('devtools')) ?? b.contexts()[0].pages()[0];
const errors = [];
pg.on('pageerror', e => errors.push(e.message));
await pg.waitForFunction(() => typeof window.__ready === 'function', null, { timeout: 60000 });
await pg.evaluate(async () => { await window.__ready(); window.__game.set({ panel: null, panelData: null }); window.__browsers.browsers.set({ list: [] }); });
const wait = ms => pg.waitForTimeout(ms);
let failures = 0;
const check = (ok, text) => { console.log((ok ? 'OK   ' : 'FAIL ') + text); if (!ok) failures++; };
const box = sel => pg.evaluate(sel => { const r = document.querySelector(sel)?.getBoundingClientRect(); return r && { x: r.x, y: r.y, w: r.width, h: r.height, vw: innerWidth, vh: innerHeight }; }, sel);
const gh = () => pg.evaluate(() => window.__browsers.browsers.get().list.find(v => v.id === 'github'));
const pulls = () => pg.evaluate(() => window.__browsers.openBrowser('github', 'https://github.com/pulls'));

// a QA window in the background throttles the enter animation (it would stay at opacity 0 in the screenshot)
await pg.addStyleTag({ content: '.window-browser { animation: none !important; }' });
await pulls();
await pg.waitForSelector('.window-browser.beside webview', { state: 'attached', timeout: 15000 }); await wait(2500);
const side = await box('.window-browser.beside');
check((await gh())?.side === true && side.x < side.vw * 0.1 && side.x + side.w < side.vw * 0.75, `github.com/pulls: on the left, beside (${JSON.stringify(side)})`);
await pg.screenshot({ path: `${dir}/qa-github-pulls-beside.png` });
// a test profile isn't signed in (GitHub sends /pulls to /login): as if it were, the window says it is on /pulls
await pg.evaluate(() => window.__browsers.browsers.set(e => ({ list: e.list.map(v => v.id === 'github' ? { ...v, url: 'https://github.com/pulls' } : v) })));
await pulls(); await wait(400);
check(!(await gh()), 'the same pulls page in front: opening it again closes it');
await pulls(); await wait(600);
await pg.focus('.window-browser.beside'); await pg.keyboard.press('Escape'); await wait(400);
check(!(await gh()), 'Esc on its frame closes it');
await pg.evaluate(() => window.__browsers.openBrowser('github')); await wait(800);
check((await gh()) && !(await gh()).side && !(await pg.$('.window-browser.beside')), 'opened on its notifications: a centred window, not beside');
await pulls(); await wait(600);
check((await gh())?.side === true && !!(await pg.$('.window-browser.beside')), 'the notifications window taken to /pulls moves beside');
await pg.evaluate(() => window.__browsers.browsers.set({ list: [] }));

check(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
console.log(failures ? `${failures} failure(s)` : 'all good');
await b.close();
process.exit(failures ? 1 : 0);
