// QA of the who selector above the portrait (WhoSelector in web/src/ui/Dialog.tsx) in a room whose only talker is its
// own dweller, a robot-looking one: Planning (CM-4, no holograms). The chip shows, names CM-4 and, clicked, opens a list
// with that one row marked as current; Esc closes it. Own server in a test shelter and Playwright; a screenshot of the
// open list. Needs the built client (npx vite build). Usage: node scripts/qa-who-selector.mjs [screenshots-folder]   (SHELTER_PUERTO_QA, 3799)
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withToken } from './token.mjs';
const ROOT = path.resolve(import.meta.dirname, '..');
const [dir = '_capturas'] = process.argv.slice(2); mkdirSync(dir, { recursive: true });
const PORT = Number(process.env.SHELTER_PUERTO_QA || 3799);
const DATA = mkdtempSync(path.join(os.tmpdir(), 'ws-quien-')); process.env.SHELTER_DATOS = DATA;
const server = spawn(process.execPath, ['--import', 'tsx', 'server/main.ts'], { cwd: ROOT, env: { ...process.env, SHELTER_DATOS: DATA, SHELTER_PUERTO: String(PORT), SHELTER_SALIR_SIN_CLIENTES: '1' }, stdio: 'ignore' });
let failures = 0;
const check = (ok, text) => { console.log((ok ? 'OK   ' : 'FALLO ') + text); if (!ok) failures++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
for (let i = 0; i < 120 && !(await fetch(`http://127.0.0.1:${PORT}/salud`).then(() => true, () => false)); i++) await sleep(250);
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const pg = await b.newPage({ viewport: { width: 1600, height: 1000 } });
  pg.on('pageerror', e => check(false, 'page error: ' + e.message));
  await pg.addInitScript(() => localStorage.setItem('shelter.language', 'en'));
  await pg.goto(withToken(`http://127.0.0.1:${PORT}`), { waitUntil: 'load' });
  await pg.waitForFunction(() => typeof window.__ready === 'function', null, { timeout: 60000 });
  await pg.evaluate(async () => { await window.__ready(); await window.__client.action('save', { patch: { doneWelcome: true } }); window.__game.set({ panel: null, panelData: null }); });
  await pg.waitForFunction(() => window.__game.get().dwellers.some(d => d.room === 'logistics'), null, { timeout: 60000 });
  const cm = await pg.evaluate(() => window.__game.get().dwellers.find(d => d.room === 'logistics'));
  check(cm.robot, `Planning's dweller looks like a robot: ${cm.name}`);
  await pg.evaluate(id => window.__game.set({ talkingWith: id }), cm.place);
  const CHIP = '.console .console-who > .chip-terminal', ROWS = '.console .console-who-list .bar-peek-row';
  const shown = await pg.waitForSelector(CHIP, { timeout: 15000 }).then(() => true, () => false);
  check(shown, 'the who chip shows in Planning\'s intercom');
  if (!shown) throw new Error('no who chip: nothing more to check');
  check((await pg.textContent(`${CHIP} .console-who-name`))?.trim() === cm.name, `and names ${cm.name}`);
  await pg.click(CHIP); await sleep(400);
  const rows = await pg.$$eval(ROWS, l => l.map(f => ({ name: f.querySelector('b')?.textContent, current: f.classList.contains('current') })));
  check(rows.length === 1 && rows[0].name === cm.name && rows[0].current, 'clicked, it opens with its one row, the owner, marked as current: ' + JSON.stringify(rows));
  const r = await pg.$eval('.console', e => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; });
  await pg.screenshot({ path: `${dir}/qa-quien-planificacion.png`, clip: r, timeout: 90000 }); console.log('->', `${dir}/qa-quien-planificacion.png`);
  await pg.keyboard.press('Escape'); await sleep(300);
  check(!(await pg.isVisible('.console .console-who-list')) && await pg.isVisible('.console'), 'Esc closes the list and only the list');
  // more talkers than fit (stand-in holograms in a short window): the list ends inside the intercom, scrolls, and the
  // keyboard brings the row it moves to into view
  await pg.setViewportSize({ width: 1600, height: 560 });
  await pg.evaluate(cm => window.__game.set({ copies: Array.from({ length: 24 }, (_, i) => ({ ...cm, id: `qa-copy-${i}`, name: `QA ${i}` })) }), cm);
  await pg.click(CHIP); await sleep(400);
  const box = () => pg.evaluate(() => { const l = document.querySelector('.console .console-who-list'), c = document.querySelector('.console');
    return { n: l.querySelectorAll('.bar-peek-row').length, bottom: l.getBoundingClientRect().bottom, end: Math.min(c.getBoundingClientRect().bottom, innerHeight), scrolls: l.scrollHeight > l.clientHeight };
  });
  const many = await box();
  check(many.n === 25 && many.scrolls && many.bottom <= many.end, 'with 25 talkers the list ends inside the intercom and scrolls: ' + JSON.stringify(many));
  await pg.keyboard.press('ArrowUp'); await sleep(200);
  const last = await pg.evaluate(() => { const l = document.querySelector('.console .console-who-list'), s = l.querySelector('.bar-peek-row.sel'), a = l.getBoundingClientRect(), b = s.getBoundingClientRect();
    return { last: s === l.lastElementChild, inView: b.top >= a.top - 1 && b.bottom <= a.bottom + 1 }; });
  check(last.last && last.inView, 'ArrowUp from the first row wraps to the last and scrolls it into view: ' + JSON.stringify(last));
  const r2 = await pg.$eval('.console', e => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: Math.min(b.height, innerHeight - b.y) }; });
  await pg.screenshot({ path: `${dir}/qa-quien-muchos.png`, clip: r2, timeout: 90000 }); console.log('->', `${dir}/qa-quien-muchos.png`);
} finally { await b.close(); server.kill(); }
process.exit(failures ? 1 : 0);
