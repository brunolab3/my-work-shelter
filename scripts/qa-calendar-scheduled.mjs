// QA of the Calendar's scheduled messages (PanelPlanning in web/src/ui/Operations.tsx): with many scheduled messages and long
// texts the week keeps its place and size, the key line shows «⏰ n» (none when there are none), M or a click opens their
// list in its own view with every row (when, sender → target, message), and Esc goes back to the week. In the game's
// device and in plain's Calendar tab (plain-panel-room). Own server in a test shelter and Playwright; screenshots of both.
// Needs the built client (npx vite build). Usage: node scripts/qa-calendar-scheduled.mjs [screenshots-folder]   (SHELTER_PUERTO_QA, 3797)
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withToken } from './token.mjs';
const ROOT = path.resolve(import.meta.dirname, '..');
const [dir = '_capturas'] = process.argv.slice(2); mkdirSync(dir, { recursive: true });
const PORT = Number(process.env.SHELTER_PUERTO_QA || 3797);
const DATA = mkdtempSync(path.join(os.tmpdir(), 'ws-calendario-')); process.env.SHELTER_DATOS = DATA;
const server = spawn(process.execPath, ['--import', 'tsx', 'server/main.ts'], { cwd: ROOT, env: { ...process.env, SHELTER_DATOS: DATA, SHELTER_PUERTO: String(PORT), SHELTER_SALIR_SIN_CLIENTES: '1' }, stdio: 'ignore' });
let failures = 0;
const check = (ok, text) => { console.log((ok ? 'OK   ' : 'FALLO ') + text); if (!ok) failures++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
for (let i = 0; i < 120 && !(await fetch(`http://127.0.0.1:${PORT}/salud`).then(() => true, () => false)); i++) await sleep(250);
const N = 14;
// events across the week and N scheduled messages, some with long texts
const fill = (pg, n) => pg.evaluate(n => {
  const now = Date.now(), d0 = new Date(); d0.setHours(0, 0, 0, 0);
  const events = Array.from({ length: 12 }, (_, k) => { const s = d0.getTime() + (k % 7) * 86400e3 + (9 + (k % 4) * 2) * 3600e3; return { id: 'e' + k, source: 'google', title: 'Event ' + k + ' with a fairly long title', start: s, end: s + 3600e3 }; });
  const long = 'A long scheduled message that goes on and on, with links /Users/x/plans/a-very-long-plan-name.md and several open items to check tomorrow morning before the stand-up, '.repeat(3);
  const scheduled = Array.from({ length: n }, (_, k) => ({ id: 's' + k, created: now, when: now + (k + 1) * 5 * 3600e3, requested: '', message: k % 2 ? long : 'Short one ' + k, origin: { roomId: 'bridge' }, from: { kind: 'game' }, target: { type: 'room', room: 'bridge', key: 'task-' + k } }));
  window.__live.set(e => ({ ...e, events, scheduled }));
}, n);
// the week's box inside its device (the game's device itself may sit lower once a HUD notice shows)
const weekBox = pg => pg.$eval('.device .week', e => { const b = e.getBoundingClientRect(), d = e.closest('.device').getBoundingClientRect(); return [Math.round(b.x - d.x), Math.round(b.y - d.y), Math.round(b.width), Math.round(b.height), Math.round(d.height)].join(); }).catch(() => '');
const shot = async (pg, n) => { const r = await pg.$eval('.device', e => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; }); await pg.screenshot({ path: `${dir}/${n}.png`, clip: r, timeout: 120000 }); console.log('->', `${dir}/${n}.png`); };
async function walk(pg, where) {
  await fill(pg, 0); await sleep(400);
  const empty = await weekBox(pg);
  check(!(await pg.$('.device .scheduled-count')), `${where}: no ⏰ with no scheduled messages`);
  await fill(pg, N); await sleep(400);
  check(await weekBox(pg) === empty, `${where}: the week doesn't move with ${N} scheduled messages (${empty})`);
  const count = await pg.$eval('.device .scheduled-count', e => e.textContent).catch(() => '');
  check(count.includes('⏰') && count.includes(String(N)), `${where}: the key line shows «⏰ ${N}»: ${count}`);
  await fill(pg, N); await sleep(300); await shot(pg, `${where}-1-semana`);
  await fill(pg, N); await pg.keyboard.press('KeyM'); await sleep(400);
  const rows = await pg.$$eval('.device .scheduled-rows li', l => l.map(x => x.textContent));
  check(rows.length === N && !(await pg.$('.device .week')), `${where}: M opens the list in its own view, ${rows.length} rows`);
  check(rows[1]?.includes('→') && rows[1]?.includes('A long scheduled message'), `${where}: a row has when, sender → target and message: ${rows[1]?.slice(0, 80)}`);
  await shot(pg, `${where}-2-programados`);
  await pg.keyboard.press('Escape'); await sleep(400);
  await fill(pg, N); await sleep(300); const back = await weekBox(pg); check(back === empty, `${where}: Esc goes back to the week, in its place (${back})`);
  await sleep(400); await pg.click('.device .scheduled-count', { timeout: 10000 }).catch(e => console.log(e.message.split('\n')[0])); await sleep(400);
  check(!!(await pg.$('.device .scheduled-rows')), `${where}: a click on ⏰ opens it too`);
  await pg.keyboard.press('Escape'); await sleep(300);
}
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const pg = await b.newPage({ viewport: { width: 1600, height: 1000 } });
  pg.on('pageerror', e => check(false, 'page error: ' + e.message));
  await pg.addInitScript(() => localStorage.setItem('shelter.language', 'en'));
  await pg.goto(withToken(`http://127.0.0.1:${PORT}`), { waitUntil: 'load' });
  await pg.waitForFunction(() => typeof window.__ready === 'function', null, { timeout: 60000 });
  await pg.evaluate(async () => { await window.__ready(); await window.__client.action('save', { patch: { doneWelcome: true } }); window.__game.set({ panel: 'calendar', panelData: null }); });
  await pg.waitForSelector('.device .week', { timeout: 15000 });
  await walk(pg, 'juego');
  const pp = await b.newPage({ viewport: { width: 1400, height: 900 } });
  pp.on('pageerror', e => check(false, 'plain page error: ' + e.message));
  await pp.addInitScript(() => localStorage.setItem('shelter.language', 'en'));
  await pp.goto(withToken(`http://127.0.0.1:${PORT}/plain.html`), { waitUntil: 'load' });
  await pp.waitForSelector('[data-testid="plain-tab-board"]', { timeout: 30000 });
  await pp.click('[data-testid="plain-tab-board"]'); await sleep(200);
  await pp.keyboard.press('c');
  await pp.waitForSelector('[data-testid="plain-panel-room"] .device .week', { timeout: 15000 });
  await walk(pp, 'plain');
  await pp.screenshot({ path: `${dir}/plain-3-pagina.png` });
} finally { await b.close(); server.kill(); }
process.exit(failures ? 1 : 0);
