// QA of Remote Control in place (sessions.phone in server/sessions.ts), with its own server in a test shelter, over the
// WebSocket, and a real Claude Code session (Haiku, short replies) in a throwaway repo: «to the phone» turns Remote
// Control on in the live query and a claude.ai/code session_url comes back while the conversation stays in the game; the
// plain client's capabilities chip shows 📱 and its menu the ◉ Phone switch and link; a relaunch (the Chrome switch) turns it on again in the new
// process; the second turn still runs in the game; off with false; «Everything to your phone» (surface.phone) turns it
// on for every open one. Phone turns and phone approvals were checked by hand in the spike (rc-wait).
// Needs the built client (npx vite build). Usage: node scripts/qa-phone-in-place.mjs   (SHELTER_PUERTO_QA, 3798)
// Careful: it starts a real Claude Code session (it uses your plan) and registers it in claude.ai/code while on, in a
// test shelter, never yours.
import WebSocket from 'ws';
import { chromium } from 'playwright';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = Number(process.env.SHELTER_PUERTO_QA || 3798);
const DATA = mkdtempSync(path.join(os.tmpdir(), 'ws-phone-'));
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'P', GIT_AUTHOR_EMAIL: 'p@x.example', GIT_COMMITTER_NAME: 'P', GIT_COMMITTER_EMAIL: 'p@x.example' };
const repo = path.join(realpathSync(mkdtempSync(path.join(os.tmpdir(), 'ws-phone-repo-'))), 'shop'); mkdirSync(repo);
for (const a of [['init', '-q', '-b', 'main'], ['commit', '-q', '--allow-empty', '-m', 'start']]) execFileSync('git', ['-C', repo, ...a], { env: ENV });
const server = spawn(process.execPath, ['--import', 'tsx', 'server/main.ts'], { cwd: ROOT, env: { ...process.env, SHELTER_DATOS: DATA, SHELTER_PUERTO: String(PORT), SHELTER_SALIR_SIN_CLIENTES: '1' }, stdio: 'ignore' });
let failures = 0;
const check = (ok, text) => { console.log((ok ? 'OK   ' : 'FAIL ') + text); if (!ok) failures++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await sleep(250); } return false; };
for (let i = 0; i < 120 && !(await fetch(`http://127.0.0.1:${PORT}/salud`).then(() => true, () => false)); i++) await sleep(250);

const token = readFileSync(path.join(DATA, 'token'), 'utf8').trim();
const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?t=${token}`, { headers: { Origin: `http://127.0.0.1:${PORT}` } });
const sessions = {}; let welcome = null, state = null; const answers = new Map(); let n = 0;
ws.on('message', raw => {
  const m = JSON.parse(String(raw));
  if (m.t === 'welcome') { welcome = m; state = m.state; }
  else if (m.t === 'state') state = m.state;
  else if (m.t === 'session') sessions[m.session.id] = m.session;
  else if (m.t === 'response') answers.get(m.request)?.(m);
});
await new Promise(ok => ws.on('open', ok));
ws.send(JSON.stringify({ t: 'hello', version: 'qa' }));
await until(() => welcome);
const ask = msg => new Promise(ok => { const request = 'qa' + n++; answers.set(request, ok); ws.send(JSON.stringify({ ...msg, request })); });
const argsOf = id => { try { return execFileSync('ps', ['-axwwEo', 'pid=,command='], { encoding: 'utf8' }).split('\n').find(l => l.includes(`WORK_SHELTER_CONVERSATION=${id}`)) ?? ''; } catch { return ''; } };
const pidOf = id => argsOf(id).trim().split(/\s+/)[0];
const idle = id => ['finished', 'idle'].includes(sessions[id]?.state);
const CODE = /^https:\/\/claude\.ai\/code\/session_/;
const b = await chromium.launch();

try {
  const r = await ask({ t: 'action', name: 'recruit', data: { path: repo } });
  check(!r.error, 'the throwaway repo becomes a room' + (r.error ? ': ' + r.error : ''));
  let room = null;
  await until(() => (room = state?.rooms?.find(x => x.path === repo)?.id ?? null), 20000);

  const started = await ask({ t: 'start', roomId: room, prompt: 'Remember the word OTTER. Reply only with OK. Use no tools.', options: { model: 'haiku' } });
  const id = started.data;
  check(!!id && !started.error, 'a conversation starts' + (started.error ? ': ' + started.error : ''));
  if (await until(() => sessions[id]?.pending?.type === 'trust', 5000)) ws.send(JSON.stringify({ t: 'answer', sessionId: id, requestId: sessions[id].pending.id, decision: 'no' }));
  check(await until(() => idle(id), 120000), 'it replies and goes idle');
  const pid = pidOf(id);

  const on = await ask({ t: 'phone', sessionId: id, on: true });
  check(!on.error, 'to the phone' + (on.error ? ': ' + on.error : ''));
  check(await until(() => sessions[id]?.phone === true, 20000), 'its summary says it is on the phone');
  check(CODE.test(sessions[id]?.phoneUrl ?? ''), `a session_url comes back: ${sessions[id]?.phoneUrl}`);
  check(sessions[id]?.state !== 'closed' && pidOf(id) === pid, 'it stays in the game, in the same process');

  // the plain client: the conversation's chip and menu, with its link
  const pg = await b.newPage({ viewport: { width: 1400, height: 900 } });
  await pg.addInitScript(() => { try { localStorage.setItem('shelter.language', 'en'); } catch {} });
  await pg.goto(`http://127.0.0.1:${PORT}/plain.html#t=${token}`, { waitUntil: 'load' });
  await pg.waitForFunction(() => !!window.__live?.get().state, null, { timeout: 30000 });
  await pg.click('[data-testid="plain-tab-rooms"]').catch(() => {});
  await pg.click(`[data-testid="plain-room-${room}"]`).catch(() => {});
  const chip = () => pg.$eval('[data-testid="caps-chip"]', el => el.textContent).catch(() => '');
  const seen = await until(async () => (await chip()).includes('📱'), 15000);
  if (!seen) await pg.screenshot({ path: path.join(DATA, 'phone-debug.png') }).then(() => console.log('     debug:', path.join(DATA, 'phone-debug.png')));
  check(seen, `the conversation's chip shows 📱: ${await chip()}`);
  await pg.click('[data-testid="caps-chip"]');
  check(await pg.waitForSelector('[data-testid="phone-switch"][aria-checked="true"]', { timeout: 5000 }).then(() => true, () => false), 'its menu marks ◉ 📱 Phone');
  check(await pg.isVisible('[data-testid="phone-url"]'), 'and links its claude.ai page');
  await pg.screenshot({ path: path.join(DATA, 'phone-rail.png') });
  await pg.keyboard.press('Escape');
  console.log('     screenshot:', path.join(DATA, 'phone-rail.png'));

  // a relaunch (the Chrome switch) turns it on again in the new process
  const firstUrl = sessions[id]?.phoneUrl;
  const chrome = await ask({ t: 'chrome', sessionId: id, on: true });
  check(!chrome.error, 'relaunched by the Chrome switch' + (chrome.error ? ': ' + chrome.error : ''));
  check(await until(() => pidOf(id) && pidOf(id) !== pid, 20000), 'a new claude process');
  check(await until(() => sessions[id]?.phone === true && CODE.test(sessions[id]?.phoneUrl ?? ''), 30000), `on the phone again: ${sessions[id]?.phoneUrl}${sessions[id]?.phoneUrl === firstUrl ? ' (same page)' : ''}`);
  ws.send(JSON.stringify({ t: 'send', sessionId: id, text: 'Which word did I ask you to remember? Reply with the word only. Use no tools.' }));
  check(await until(() => sessions[id]?.state === 'working', 20000) && await until(() => idle(id), 120000), 'a turn from the game still runs');
  check(/otter/i.test(sessions[id]?.lastText ?? ''), `the same conversation («${(sessions[id]?.lastText ?? '').trim().slice(0, 40)}»)`);

  const off = await ask({ t: 'phone', sessionId: id, on: false });
  check(!off.error && await until(() => sessions[id]?.phone === undefined && !sessions[id]?.phoneUrl, 10000), 'turned off with false');
  check(await until(async () => !(await chip()).includes('📱'), 10000), 'the chip shows it off');

  const all = await ask({ t: 'action', name: 'surface.phone', data: {} });
  check(!all.error && all.data?.sessions >= 1, `«Everything to your phone»: ${JSON.stringify(all.data ?? all.error)}`);
  check(await until(() => sessions[id]?.phone === true, 20000), 'on again');
  ws.send(JSON.stringify({ t: 'closeSession', sessionId: id }));
  check(await until(() => sessions[id]?.state === 'closed', 20000) && !sessions[id]?.phone, 'closing it takes it off');
  await sleep(1000);
} finally {
  await b.close(); ws.close(); server.kill();
  console.log(failures ? `${failures} failed` : 'all OK');
  process.exit(failures ? 1 : 0);
}
