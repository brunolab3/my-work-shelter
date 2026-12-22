// QA of a conversation's capabilities menu (CapsPicker in web/src/ui/intercom/composer.tsx), with its own server in a test
// shelter, Playwright and a real Claude Code session (Haiku, short replies) with the dweller of a throwaway repo: the chip
// at the right of the status line sums up model · mode; a click opens the menu upwards (model, effort, five modes, Chrome
// and Phone); picking «Plan first» changes the session's mode; ⇧Tab in the composer opens it on the Model row, → changes
// the model live (the next turn answers with it), ↓ → the effort; «No limits» asks first (Esc goes back) and then either
// changes or, refused by Claude Code, leaves the chip and shows a notice; the same chip and menu in the plain client.
// Screenshots of each. Needs the built client (npx vite build). Usage: node scripts/qa-caps-menu.mjs [screenshots-folder]
// (SHELTER_PUERTO_QA, 3798). Careful: it starts a real Claude Code session (it uses your plan), in a test shelter, never yours.
import { chromium } from 'playwright';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withToken } from './token.mjs';
const ROOT = path.resolve(import.meta.dirname, '..');
const [dir = '_capturas'] = process.argv.slice(2); mkdirSync(dir, { recursive: true });
const PORT = Number(process.env.SHELTER_PUERTO_QA || 3798);
const DATA = mkdtempSync(path.join(os.tmpdir(), 'ws-modo-')); process.env.SHELTER_DATOS = DATA;
// a throwaway repo of its own: the Bridge's folder is the game's, a worktree's hologram when run from one
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'P', GIT_AUTHOR_EMAIL: 'p@x.example', GIT_COMMITTER_NAME: 'P', GIT_COMMITTER_EMAIL: 'p@x.example' };
const repo = path.join(realpathSync(mkdtempSync(path.join(os.tmpdir(), 'ws-modo-repo-'))), 'tienda'); mkdirSync(repo);
for (const a of [['init', '-q', '-b', 'main'], ['commit', '-q', '--allow-empty', '-m', 'inicio']]) execFileSync('git', ['-C', repo, ...a], { env: ENV });
const server = spawn(process.execPath, ['--import', 'tsx', 'server/main.ts'], { cwd: ROOT, env: { ...process.env, SHELTER_DATOS: DATA, SHELTER_PUERTO: String(PORT), SHELTER_SALIR_SIN_CLIENTES: '1' }, stdio: 'ignore' });
let failures = 0;
const check = (ok, text) => { console.log((ok ? 'OK   ' : 'FAIL ') + text); if (!ok) failures++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
for (let i = 0; i < 120 && !(await fetch(`http://127.0.0.1:${PORT}/salud`).then(() => true, () => false)); i++) await sleep(250);
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const pg = await b.newPage({ viewport: { width: 1600, height: 1000 } });
  pg.setDefaultTimeout(120000);
  pg.on('pageerror', e => check(false, 'page error: ' + e.message));
  const until = async (f, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await sleep(250); } return false; };
  const shot = async name => pg.screenshot({ timeout: 120000, path: path.join(dir, `caps-${name}.png`), clip: await pg.$eval('.console', el => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }) });
  await pg.goto(withToken(`http://127.0.0.1:${PORT}`), { waitUntil: 'load' });
  await pg.waitForFunction(() => typeof window.__ready === 'function', null, { timeout: 60000 });
  await pg.evaluate(async () => { await window.__ready(); await window.__client.action('save', { patch: { doneWelcome: true } }); window.__game.set({ panel: null, panelData: null }); });
  await pg.evaluate(r => window.__client.action('recruit', { path: r }), repo);
  await pg.waitForFunction(r => { const room = window.__live.get().state?.rooms?.find(x => x.path === r); return room && window.__game.get().dwellers.some(h => h.room === room.id); }, repo, { timeout: 240000 });
  const h = await pg.evaluate(r => { const room = window.__live.get().state.rooms.find(x => x.path === r); return window.__game.get().dwellers.find(h => h.room === room.id); }, repo);
  await pg.evaluate(h => window.dispatchEvent(new CustomEvent('shelter:go', { detail: { roomId: h.room, place: h.place, talk: true } })), h);
  await pg.waitForSelector('.console .options-console', { timeout: 120000 }).catch(async e => { await pg.screenshot({ path: path.join(dir, 'caps-debug.png') }); throw e; });
  const options = await pg.evaluate(() => [...document.querySelectorAll('.console .options-console li')].map(l => l.textContent.replace('▶', '').trim()));
  const i = options.findIndex(o => /^(Empezar|Start)/.test(o));
  for (let k = 0; k < i; k++) await pg.keyboard.press('ArrowDown');
  await pg.keyboard.press('Enter'); await sleep(400);
  await pg.keyboard.type('Reply with the single word OK. Use no tools.', { delay: 1 });
  await pg.keyboard.press('Tab'); await pg.keyboard.press('ArrowLeft');   // Haiku
  await pg.keyboard.press('Enter');
  check(await until(() => pg.evaluate(id => Object.values(window.__live.get().sessions).some(s => s.roomId === id && s.state !== 'closed'), h.room), 20000), 'the conversation starts');
  const sessionId = await pg.evaluate(id => Object.values(window.__live.get().sessions).find(s => s.roomId === id && s.state !== 'closed')?.id, h.room);
  const session = () => pg.evaluate(id => window.__live.get().sessions[id], sessionId);
  const trust = await until(async () => (await session())?.pending?.type === 'trust', 8000) && (await session()).pending;
  if (trust) await pg.evaluate(([sessionId, requestId]) => window.__client.send({ t: 'answer', sessionId, requestId, decision: 'no' }), [sessionId, trust.id]);
  check(await until(async () => ['finished', 'idle'].includes((await session())?.state), 90000), 'it replies and goes idle');
  await pg.evaluate(h => window.dispatchEvent(new CustomEvent('shelter:go', { detail: { roomId: h.room, place: h.place, talk: true } })), h);
  check(await until(async () => (await pg.$('.console .session')) !== null, 10000), 'the intercom shows the conversation');
  const label = () => pg.$eval('.console .line-state [data-testid="caps-chip"]', el => el.textContent).catch(() => '');
  check(/Haiku/.test(await label()) && /auto/.test(await label()), `the status line's chip sums it up: ${await label()}`);
  check(!(await pg.$('.console .line-state .chrome-switch, .console .line-state .phone-switch')), 'no separate switches on the status line');

  await pg.click('.console .line-state [data-testid="caps-chip"]');
  const modes = () => pg.$$eval('.console .caps-list li.caps-mode', l => l.map(x => ({ on: x.classList.contains('on'), text: x.textContent })));
  check((await modes()).length === 5, 'a click opens the menu with the five modes');
  check(!!(await pg.$('.console [data-testid="caps-model"]')) && !!(await pg.$('.console [data-testid="caps-effort"]')), 'and the model and effort rows');
  check(!!(await pg.$('.console [data-testid="chrome-switch"]')) && !!(await pg.$('.console [data-testid="phone-switch"]')), 'and the Chrome and Phone switches');
  check((await modes()).filter(r => r.on).length === 1 && /Auto|Automático/.test((await modes()).find(r => r.on).text), 'the current mode is marked');
  check(await pg.$eval('.console .caps-list', el => { const l = el.getBoundingClientRect(), c = el.closest('.console').getBoundingClientRect(); return l.top >= c.top && l.bottom <= c.bottom && l.right <= c.right + 1; }), 'the menu opens inside the intercom');
  await shot('open');
  await pg.evaluate(() => [...document.querySelectorAll('.console .caps-list li.caps-mode button')][2]?.click());
  check(await until(async () => (await session())?.permissionMode === 'plan', 5000), 'picking «Plan first» changes the session to plan');
  check(await until(async () => /plan/.test(await label()), 3000), 'and the chip follows');
  check(await pg.evaluate(() => document.activeElement?.tagName === 'TEXTAREA'), 'focus goes back to the composer');

  await pg.focus('.console .session textarea'); await pg.keyboard.press('Shift+Tab');
  check(await until(async () => (await modes()).length === 5, 2000), '⇧Tab in the composer opens it');
  check(await pg.evaluate(() => !!document.activeElement?.closest('[data-testid="caps-model"]') && document.activeElement.classList.contains('on')), 'with the current model focused');
  await pg.keyboard.press('ArrowLeft');   // Haiku → Sonnet
  check(await until(async () => /sonnet/i.test((await session())?.model ?? ''), 5000), `← changes the model live: ${(await session())?.model}`);
  await pg.keyboard.press('ArrowDown'); await pg.keyboard.press('ArrowRight');
  const effort = await until(async () => !!(await session())?.effort, 5000);
  check(effort, `↓ → sets the effort: ${(await session())?.effort}`);
  await shot('keyboard');
  await pg.keyboard.press('Escape');
  check(await pg.evaluate(() => document.activeElement?.tagName === 'TEXTAREA'), 'Esc closes it back to the composer');
  await pg.keyboard.type('Reply only with the name of the model you are (for example Haiku, Sonnet or Opus). Use no tools.', { delay: 1 });
  await pg.keyboard.press('Enter');
  check(await until(async () => (await session())?.state === 'working', 20000) && await until(async () => ['finished', 'idle'].includes((await session())?.state), 120000), 'the next turn ends');
  check(/sonnet/i.test((await session())?.lastText ?? '') || /sonnet/i.test((await session())?.model ?? ''), `and runs on the new model: «${((await session())?.lastText ?? '').trim().slice(0, 60)}» · ${(await session())?.model}`);
  await pg.evaluate(id => window.__client.send({ t: 'model', sessionId: id, value: 'haiku' }), sessionId);

  await pg.click('.console .line-state [data-testid="caps-chip"]');
  await pg.evaluate(() => [...document.querySelectorAll('.console .caps-list li.caps-mode button')][4]?.click());
  check(await until(async () => (await pg.$('.console .mode-confirm')) !== null, 2000), '«No limits» asks first');
  await shot('confirm');
  await pg.keyboard.press('Escape');
  check(await until(async () => (await modes()).length === 5, 2000) && (await session()).permissionMode === 'plan', 'Esc goes back to the menu without changing it');
  await pg.evaluate(() => [...document.querySelectorAll('.console .caps-list li.caps-mode button')][4]?.click());
  await pg.click('.console .mode-confirm button');
  const took = await until(async () => (await session())?.permissionMode === 'bypassPermissions', 3000);
  if (took) check(/no limits|sin límites/.test(await label()), 'Claude Code took bypassPermissions and the chip follows');
  else {
    check(/plan/.test(await label()), 'Claude Code refused bypassPermissions: the chip stays');
    check(await until(() => pg.evaluate(() => /did not take|no aceptó/.test(document.body.textContent)), 6000), 'and a notice says so');
  }
  await shot('after-bypass');

  // the plain client: the same chip on the conversation's status line, none of the old switches in the rail
  const pp = await b.newPage({ viewport: { width: 1400, height: 900 } }); pp.setDefaultTimeout(120000);
  await pp.goto(withToken(`http://127.0.0.1:${PORT}/plain.html`), { waitUntil: 'load' });
  await pp.waitForFunction(() => !!window.__live?.get().state, null, { timeout: 30000 });
  await pp.click('[data-testid="plain-tab-rooms"]').catch(() => {});
  await pp.click(`[data-testid="plain-room-${h.room}"]`).catch(() => {});
  check(await pp.waitForSelector('[data-testid="caps-chip"]', { timeout: 15000 }).then(() => true, () => false), 'the plain client shows the chip');
  check(!(await pp.$('.plain-rail-body .chrome-switch, .plain-rail-body .phone-switch')), 'and its rail has no switches of its own');
  await pp.screenshot({ path: path.join(dir, 'caps-plain.png') });
  await pp.click('[data-testid="caps-chip"]');
  await sleep(300);
  await pp.screenshot({ path: path.join(dir, 'caps-plain-open.png') });
  await pg.evaluate(id => window.__client.send({ t: 'closeSession', sessionId: id }), sessionId);
} finally {
  await b.close(); server.kill();
}
console.log(failures ? `\n${failures} FAILED` : '\nAll OK');
process.exit(failures ? 1 : 0);
