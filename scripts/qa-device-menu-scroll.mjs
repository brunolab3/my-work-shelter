// QA of a device's menu that doesn't fit (Options in web/src/ui/device.tsx, .screen-console > .options-console in styles.css):
// a repo room's panel (RoomMenu in web/src/ui/RoomPanels.tsx) in a small window scrolls its list inside the device, not
// the page; ↑↓ keep the selected row in view down to the last one («Remove…»), the mouse wheel scrolls it, and the
// device stays inside the window. In the game and in plain's room tab (plain-panel-room). Own server in a test shelter
// and Playwright; screenshots of both. Needs the built client (npx vite build).
// Usage: node scripts/qa-device-menu-scroll.mjs [screenshots-folder]   (SHELTER_PUERTO_QA, 3798)
import { chromium } from 'playwright';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withToken } from './token.mjs';
const ROOT = path.resolve(import.meta.dirname, '..');
const [dir = '_capturas'] = process.argv.slice(2); mkdirSync(dir, { recursive: true });
const PORT = Number(process.env.SHELTER_PUERTO_QA || 3798);
const DATA = mkdtempSync(path.join(os.tmpdir(), 'ws-menu-scroll-')); process.env.SHELTER_DATOS = DATA;
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'Prueba', GIT_AUTHOR_EMAIL: 'p@refugio.example', GIT_COMMITTER_NAME: 'Prueba', GIT_COMMITTER_EMAIL: 'p@refugio.example' };
const repo = path.join(realpathSync(mkdtempSync(path.join(os.tmpdir(), 'ws-menu-scroll-repos-'))), 'qa-scroll');
mkdirSync(repo); execFileSync('git', ['-C', repo, 'init', '-q', '-b', 'main'], { env: ENV });
writeFileSync(path.join(repo, 'README'), 'x'); execFileSync('git', ['-C', repo, 'add', '.'], { env: ENV }); execFileSync('git', ['-C', repo, 'commit', '-q', '-m', 'inicio'], { env: ENV });
const server = spawn(process.execPath, ['--import', 'tsx', 'server/main.ts'], { cwd: ROOT, env: { ...process.env, SHELTER_DATOS: DATA, SHELTER_PUERTO: String(PORT), SHELTER_SALIR_SIN_CLIENTES: '1' }, stdio: 'ignore' });
let failures = 0;
const check = (ok, text) => { console.log((ok ? 'OK   ' : 'FAIL ') + text); if (!ok) failures++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
for (let i = 0; i < 120 && !(await fetch(`http://127.0.0.1:${PORT}/salud`).then(() => true, () => false)); i++) await sleep(250);

// the list's box, its scroll, the active row's box and the device's, all in the page
const measure = (pg, scope) => pg.$eval(`${scope} .device`, d => {
  const ul = d.querySelector('.screen-console > .options-console'), r = e => { const b = e.getBoundingClientRect(); return { top: b.top, bottom: b.bottom }; };
  const rows = [...ul.children], active = rows.findIndex(x => x.classList.contains('active'));
  return { list: r(ul), device: r(d), scrollTop: ul.scrollTop, overflow: ul.scrollHeight - ul.clientHeight, rows: rows.length, active, row: active >= 0 ? r(rows[active]) : null, text: rows[active]?.textContent ?? '', page: document.scrollingElement.scrollTop, win: innerHeight };
});
const inside = (a, b) => a && a.top >= b.top - 1 && a.bottom <= b.bottom + 1;
const shot = async (pg, scope, n) => { const r = await pg.$eval(`${scope} .device`, e => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; }); await pg.screenshot({ path: `${dir}/${n}.png`, clip: r }); console.log('->', `${dir}/${n}.png`); };
async function walk(pg, scope, where) {
  await pg.waitForSelector(`${scope} .device .options-console li`, { timeout: 15000 }); await sleep(500);
  let m = await measure(pg, scope);
  check(m.overflow > 0, `${where}: the list (${m.rows} rows) doesn't fit and scrolls inside (${m.overflow}px more)`);
  check(m.device.bottom <= m.win + 1, `${where}: the device stays inside the window (${Math.round(m.device.bottom)} ≤ ${m.win})`);
  await shot(pg, scope, `${where}-1-top`);
  for (let k = 0; k < m.rows - 1; k++) { await pg.keyboard.press('ArrowDown'); await sleep(30); }
  await sleep(300); m = await measure(pg, scope);
  check(m.active === m.rows - 1 && inside(m.row, m.list) && m.scrollTop > 0, `${where}: ↓ to the last row keeps it in view: «${m.text.trim().slice(0, 30)}»`);
  check(m.page === 0, `${where}: the page itself doesn't scroll`);
  const staging = await pg.$$eval(`${scope} .device .options-console li`, l => l.findIndex(x => /staging/i.test(x.textContent)));
  check(staging >= 0, `${where}: «Staging hosts» is a row (${staging})`);
  await shot(pg, scope, `${where}-2-bottom`);
  for (let k = 0; k < m.rows - 1; k++) { await pg.keyboard.press('ArrowUp'); await sleep(30); }
  await sleep(300); m = await measure(pg, scope);
  check(m.active === 0 && m.scrollTop === 0, `${where}: ↑ back to the first row scrolls back to the top`);
  const box = await pg.$eval(`${scope} .device .screen-console > .options-console`, e => { const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.top + 10 }; });
  // (the wheel scrolls smoothly, slowly under swiftshader: a few turns until it gets to the end)
  await pg.mouse.move(box.x, box.y);
  for (let k = 0; k < 40 && (m = await measure(pg, scope)).scrollTop < m.overflow - 1; k++) { if (k % 8 === 0) await pg.mouse.wheel(0, 400); await sleep(150); }
  check(m.scrollTop > 0 && Math.abs(m.scrollTop - m.overflow) <= 1, `${where}: the mouse wheel scrolls the list to its end (${m.scrollTop}/${m.overflow})`);
}
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const pg = await b.newPage({ viewport: { width: 1100, height: 620 } });
  pg.on('pageerror', e => check(false, 'page error: ' + e.message));
  await pg.addInitScript(() => localStorage.setItem('shelter.language', 'en'));
  await pg.goto(withToken(`http://127.0.0.1:${PORT}`), { waitUntil: 'load' });
  await pg.waitForFunction(() => typeof window.__ready === 'function', null, { timeout: 60000 });
  await pg.evaluate(async r => { await window.__ready(); await window.__client.action('recruit', { path: r }); await window.__client.action('save', { patch: { doneWelcome: true } }); window.__game.set({ panel: null, panelData: null }); }, repo);
  const roomOf = () => pg.evaluate(r => window.__live.get().state?.rooms?.find(s => s.path === r)?.id, repo);
  for (let i = 0; i < 75 && !(await roomOf()); i++) await sleep(200);
  const id = await roomOf();
  await pg.evaluate(r => window.__game.set({ panel: 'room', panelData: { roomId: r } }), id);
  await walk(pg, '', 'game');
  const pp = await b.newPage({ viewport: { width: 1000, height: 600 } });
  pp.on('pageerror', e => check(false, 'plain page error: ' + e.message));
  await pp.addInitScript(() => localStorage.setItem('shelter.language', 'en'));
  await pp.goto(withToken(`http://127.0.0.1:${PORT}/plain.html`), { waitUntil: 'load' });
  await pp.waitForSelector('[data-testid="plain-tab-rooms"]', { timeout: 30000 });
  await pp.click('[data-testid="plain-tab-rooms"]'); await sleep(300);
  await pp.click(`[data-testid="plain-room-${id}"]`, { timeout: 15000 }); await sleep(300);
  await pp.click('[data-testid="plain-paneltab-room"]');
  await pp.click('[data-testid="plain-panel-room"] .device .console-label').catch(() => {});   // (the stage's keys need its focus off the composer)
  await walk(pp, '[data-testid="plain-panel-room"]', 'plain');
  await pp.screenshot({ path: `${dir}/plain-3-page.png` });
} finally { await b.close(); server.kill(); }
process.exit(failures ? 1 : 0);
