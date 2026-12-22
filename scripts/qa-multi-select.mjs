// QA of AskUserQuestion's multi-select questions and option previews (Pending in web/src/ui/intercom/Session.tsx,
// shared/questions.ts), with its own server in a test shelter, Playwright and a real Claude Code session (Haiku) with the
// dweller of a throwaway repo, asked to call AskUserQuestion with a multi-select question and a single-select one whose
// options have previews. Game intercom: [ ] rows, Space ticks, Enter sends «Search, Dark mode»; the focused option's
// preview shows and follows ↓; Claude repeats the answers it got. Plain client: a click ticks, «Something else…» adds own
// text to the ticked ones. Screenshots of each. Needs the built client (npx vite build).
// Usage: node scripts/qa-multi-select.mjs [screenshots-folder] (SHELTER_PUERTO_QA, 3798). Careful: it starts a real
// Claude Code session (it uses your plan), in a test shelter, never yours.
import { chromium } from 'playwright';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withToken } from './token.mjs';
const ROOT = path.resolve(import.meta.dirname, '..');
const [dir = '_capturas'] = process.argv.slice(2); mkdirSync(dir, { recursive: true });
const PORT = Number(process.env.SHELTER_PUERTO_QA || 3798);
const DATA = mkdtempSync(path.join(os.tmpdir(), 'ws-multi-')); process.env.SHELTER_DATOS = DATA;
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'P', GIT_AUTHOR_EMAIL: 'p@x.example', GIT_COMMITTER_NAME: 'P', GIT_COMMITTER_EMAIL: 'p@x.example' };
const repo = path.join(realpathSync(mkdtempSync(path.join(os.tmpdir(), 'ws-multi-repo-'))), 'tienda'); mkdirSync(repo);
for (const a of [['init', '-q', '-b', 'main'], ['commit', '-q', '--allow-empty', '-m', 'inicio']]) execFileSync('git', ['-C', repo, ...a], { env: ENV });
const server = spawn(process.execPath, ['--import', 'tsx', 'server/main.ts'], { cwd: ROOT, env: { ...process.env, SHELTER_DATOS: DATA, SHELTER_PUERTO: String(PORT), SHELTER_SALIR_SIN_CLIENTES: '1' }, stdio: 'ignore' });
let failures = 0;
const check = (ok, text) => { console.log((ok ? 'OK   ' : 'FAIL ') + text); if (!ok) failures++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ASK = 'Write one short sentence first. Then call the AskUserQuestion tool once with exactly two questions. '
  + 'Question 1: "Which features should the store get?", header "Features", multiSelect true, options with labels "Search", "Export", "Dark mode" (each with a short description). '
  + 'Question 2: "Which product layout?", header "Layout", multiSelect false, options "Grid" with preview "```\\n[ A ][ B ]\\n[ C ][ D ]\\n```" and "List" with preview "```\\n- A\\n- B\\n- C\\n```". '
  + 'After the answers come back, reply with exactly the answers you received, one per line as "question => answer", and nothing else. Use no other tools.';
for (let i = 0; i < 120 && !(await fetch(`http://127.0.0.1:${PORT}/salud`).then(() => true, () => false)); i++) await sleep(250);
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const pg = await b.newPage({ viewport: { width: 1600, height: 1000 } });
  pg.setDefaultTimeout(120000);
  pg.on('pageerror', e => check(false, 'page error: ' + e.message));
  const until = async (f, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await sleep(250); } return false; };
  const shot = async name => pg.screenshot({ timeout: 120000, path: path.join(dir, `multi-${name}.png`), clip: await pg.$eval('.console', el => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }) });
  await pg.goto(withToken(`http://127.0.0.1:${PORT}`), { waitUntil: 'load' });
  await pg.waitForFunction(() => typeof window.__ready === 'function', null, { timeout: 60000 });
  await pg.evaluate(async () => { await window.__ready(); await window.__client.action('save', { patch: { doneWelcome: true } }); window.__game.set({ panel: null, panelData: null }); });
  await pg.evaluate(r => window.__client.action('recruit', { path: r }), repo);
  await pg.waitForFunction(r => { const room = window.__live.get().state?.rooms?.find(x => x.path === r); return room && window.__game.get().dwellers.some(h => h.room === room.id); }, repo, { timeout: 240000 });
  const h = await pg.evaluate(r => { const room = window.__live.get().state.rooms.find(x => x.path === r); return window.__game.get().dwellers.find(h => h.room === room.id); }, repo);
  await pg.evaluate(h => window.dispatchEvent(new CustomEvent('shelter:go', { detail: { roomId: h.room, place: h.place, talk: true } })), h);
  await pg.waitForSelector('.console .options-console', { timeout: 120000 });
  const options = await pg.evaluate(() => [...document.querySelectorAll('.console .options-console li')].map(l => l.textContent.replace('▶', '').trim()));
  const start = options.findIndex(o => /^(Empezar|Start)/.test(o));
  for (let k = 0; k < start; k++) await pg.keyboard.press('ArrowDown');
  await pg.keyboard.press('Enter'); await sleep(400);
  await pg.keyboard.type(ASK, { delay: 0 });
  await pg.keyboard.press('Tab'); await pg.keyboard.press('ArrowLeft');   // Haiku
  await pg.keyboard.press('Enter');
  check(await until(() => pg.evaluate(id => Object.values(window.__live.get().sessions).some(s => s.roomId === id && s.state !== 'closed'), h.room), 20000), 'the conversation starts');
  const sessionId = await pg.evaluate(id => Object.values(window.__live.get().sessions).find(s => s.roomId === id && s.state !== 'closed')?.id, h.room);
  const session = () => pg.evaluate(id => window.__live.get().sessions[id], sessionId);
  const trust = await until(async () => (await session())?.pending?.type === 'trust', 8000) && (await session()).pending;
  if (trust) await pg.evaluate(([sessionId, requestId]) => window.__client.send({ t: 'answer', sessionId, requestId, decision: 'no' }), [sessionId, trust.id]);

  // the game's intercom
  check(await until(async () => (await session())?.pending?.type === 'question', 120000), 'Haiku asks with AskUserQuestion');
  const pet = (await session()).pending;
  check(pet.questions?.[0]?.multiSelect === true, 'the first question is multi-select');
  check(!!pet.questions?.[1]?.options?.[0]?.preview, `the SDK hands over the options' previews: ${JSON.stringify(pet.questions?.[1]?.options?.[0]?.preview)}`);
  await pg.evaluate(h => window.dispatchEvent(new CustomEvent('shelter:go', { detail: { roomId: h.room, place: h.place, talk: true } })), h);
  await pg.waitForSelector('.console .request.question .options-console');
  const rows = () => pg.$$eval('.console .request .options-console li', l => l.map(x => x.querySelector('.txt').textContent));
  check((await rows()).slice(0, 3).every(r => r.startsWith('[ ]')), `checkbox rows: ${(await rows()).join(' | ')}`);
  check((await rows()).some(r => /^(Confirm|Confirmar)$/.test(r)), 'and a Confirm row');
  await sleep(1200);   // the menu only listens after a pause (ARMED_MS)
  await pg.keyboard.press('Space');   // Search
  await pg.keyboard.press('ArrowDown'); await pg.keyboard.press('ArrowDown'); await pg.keyboard.press('Space');   // Dark mode
  await pg.keyboard.press('ArrowUp'); await pg.keyboard.press('Space'); await pg.keyboard.press('Space');   // Export on and off
  check(JSON.stringify((await rows()).slice(0, 3).map(r => r.slice(0, 3))) === '["[x]","[ ]","[x]"]', `Space ticks and unticks: ${(await rows()).slice(0, 3).join(' | ')}`);
  await shot('ticked');
  await pg.keyboard.press('Enter');
  check(await until(async () => /Layout|layout/.test(await pg.$eval('.console .request', el => el.textContent).catch(() => '')), 5000), 'Enter sends and moves on to the next question');
  check(await until(async () => /\[ A \]\[ B \]/.test(await pg.$eval('.console .request-preview', el => el.textContent).catch(() => '')), 3000), "the focused option's preview shows");
  await shot('preview');
  await sleep(1200);
  await pg.keyboard.press('ArrowDown');
  check(await until(async () => /- A/.test(await pg.$eval('.console .request-preview', el => el.textContent).catch(() => '')), 3000), 'and follows the focus');
  await pg.keyboard.press('ArrowUp');
  await pg.keyboard.press('Enter');   // Grid
  check(await until(async () => ['finished', 'idle'].includes((await session())?.state), 120000), 'the answers reach Claude Code and the turn ends');
  const said = (await session())?.lastText ?? '';
  check(/Search, Dark mode/.test(said) && /Grid/.test(said), `Claude got «Search, Dark mode» and «Grid»: ${JSON.stringify(said.trim())}`);
  await shot('answered');

  // the plain client: a click ticks, own text goes with the ticked ones
  const pp = await b.newPage({ viewport: { width: 1400, height: 900 } }); pp.setDefaultTimeout(120000);
  pp.on('pageerror', e => check(false, 'plain page error: ' + e.message));
  await pp.goto(withToken(`http://127.0.0.1:${PORT}/plain.html`), { waitUntil: 'load' });
  await pp.waitForFunction(() => !!window.__live?.get().state, null, { timeout: 30000 });
  await pp.click('[data-testid="plain-tab-rooms"]').catch(() => {});
  await pp.click(`[data-testid="plain-room-${h.room}"]`).catch(() => {});
  await pg.evaluate(([id, text]) => window.__client.send({ t: 'send', sessionId: id, text }), [sessionId, 'Ask the same two questions again with AskUserQuestion, same format, then reply the same way.']);
  check(await until(async () => (await session())?.pending?.type === 'question', 120000), 'it asks again');
  check(await pp.waitForSelector('.request.question .options-console', { timeout: 20000 }).then(() => true, () => false), 'the plain client shows the question');
  await sleep(1200);
  const prow = text => pp.locator('.request .options-console li', { hasText: text }).first();
  await prow('Export').click();
  check(/^\[x\]/.test(await prow('Export').locator('.txt').textContent()), 'a click ticks');
  await prow(/Something else|Otra cosa/).click();
  await pp.keyboard.type('Offline mode');
  check(/Export/.test(await pp.$eval('.request-ticked', el => el.textContent).catch(() => '')), 'the own-text box says which ticked options go with it');
  await pp.screenshot({ path: path.join(dir, 'multi-plain-other.png') });
  await pp.keyboard.press('Enter');
  check(await pp.waitForSelector('.request-preview', { timeout: 10000 }).then(() => true, () => false), 'own text with the ticked one sends it; the preview shows in plain too');
  await pp.screenshot({ path: path.join(dir, 'multi-plain-preview.png') });
  await sleep(1200);
  await prow('List').click();
  check(await until(async () => ['finished', 'idle'].includes((await session())?.state) && !(await session())?.pending, 120000), 'the turn ends');
  const again = (await session())?.lastText ?? '';
  check(/Export, Offline mode/.test(again) && /List/.test(again), `Claude got «Export, Offline mode» and «List»: ${JSON.stringify(again.trim())}`);
  await pp.screenshot({ path: path.join(dir, 'multi-plain-answered.png') });
  await pg.evaluate(id => window.__client.send({ t: 'closeSession', sessionId: id }), sessionId);
} finally {
  await b.close(); server.kill();
}
console.log(failures ? `\n${failures} FAILED` : '\nAll OK');
process.exit(failures ? 1 : 0);
