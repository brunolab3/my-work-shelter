// QA of the Claude in Chrome switch per conversation (shared/chrome.ts, sessions.chrome in server/sessions.ts), with its
// own server in a test shelter, over the WebSocket, and a real Claude Code session (Haiku, short replies) in a throwaway
// repo: a conversation started with Chrome on runs `claude --chrome` and sees the claude-in-chrome tools; switching it
// off between turns relaunches it with `--no-chrome --resume` and it still remembers the first turn; switched on mid-turn it
// is scheduled (cancelled by choosing it again), a message sent meanwhile waits, and right after the turn it relaunches
// with `--chrome` and the message runs already seeing the Chrome tools; the Bridge refuses it.
// The «no browser» notice (chromeOffline) is printed, not checked: it depends on this Mac's Chrome.
// Usage: node scripts/qa-chrome-switch.mjs   (SHELTER_PUERTO_QA, 3799)
// Careful: it starts a real Claude Code session (it uses your plan), in a test shelter, never yours.
import WebSocket from 'ws';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = Number(process.env.SHELTER_PUERTO_QA || 3799);
const DATA = mkdtempSync(path.join(os.tmpdir(), 'ws-chrome-'));
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'P', GIT_AUTHOR_EMAIL: 'p@x.example', GIT_COMMITTER_NAME: 'P', GIT_COMMITTER_EMAIL: 'p@x.example' };
const repo = path.join(realpathSync(mkdtempSync(path.join(os.tmpdir(), 'ws-chrome-repo-'))), 'shop'); mkdirSync(repo);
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
// the `claude` process of a conversation, found by the mark the game puts in its environment
const argsOf = id => { try { return execFileSync('ps', ['-axwwEo', 'command='], { encoding: 'utf8' }).split('\n').find(l => l.includes(`WORK_SHELTER_CONVERSATION=${id}`)) ?? ''; } catch { return ''; } };
const idle = id => ['finished', 'idle'].includes(sessions[id]?.state);
const answerTrust = async id => { if (await until(() => sessions[id]?.pending?.type === 'trust', 8000)) ws.send(JSON.stringify({ t: 'answer', sessionId: id, requestId: sessions[id].pending.id, decision: 'no' })); };

try {
  const r = await ask({ t: 'action', name: 'recruit', data: { path: repo } });
  check(!r.error, 'the throwaway repo becomes a room' + (r.error ? ': ' + r.error : ''));
  let room = null;
  await until(() => (room = state?.rooms?.find(x => x.path === repo)?.id ?? null), 20000);
  check(!!room, `the room is there: ${room}`);

  const started = await ask({ t: 'start', roomId: room, prompt: 'Remember the word PELICAN. Then reply only with how many of your tools have names starting with mcp__claude-in-chrome__ (a number). Use no tools.', options: { model: 'haiku', chrome: true } });
  const id = started.data;
  check(!!id && !started.error, 'a conversation starts with Chrome on' + (started.error ? ': ' + started.error : ''));
  await answerTrust(id);
  check(sessions[id]?.chrome === true, 'its summary says Chrome is on');
  check(await until(() => / --chrome( |$)/.test(argsOf(id)), 20000), 'its claude runs with --chrome');
  check(await until(() => idle(id), 120000), 'it replies and goes idle');
  const count = Number((sessions[id]?.lastText ?? '').match(/\d+/)?.[0] ?? 0);
  check(count > 0, `it sees the claude-in-chrome tools: «${(sessions[id]?.lastText ?? '').trim().slice(0, 80)}»`);
  await sleep(6000);
  console.log('     no-browser notice:', JSON.stringify(sessions[id]?.chromeOffline ?? null));
  const claudeId = sessions[id]?.claudeId;

  const off = await ask({ t: 'chrome', sessionId: id, on: false });
  check(!off.error, 'switching it off between turns' + (off.error ? ': ' + off.error : ''));
  check(await until(() => / --no-chrome( |$)/.test(argsOf(id)) && argsOf(id).includes(`--resume=${claudeId}`), 20000), `it is relaunched with --no-chrome --resume ${claudeId}`);
  check(sessions[id]?.chrome === undefined, 'its summary says Chrome is off');
  ws.send(JSON.stringify({ t: 'send', sessionId: id, text: 'Which word did I ask you to remember? Then, how many of your tools now start with mcp__claude-in-chrome__? Reply as WORD NUMBER. Use no tools.' }));
  check(await until(() => sessions[id]?.state === 'working', 20000) && await until(() => idle(id), 120000), 'the second turn ends');
  const second = sessions[id]?.lastText ?? '';
  check(/pelican/i.test(second), `the same conversation: it remembers the word («${second.trim().slice(0, 80)}»)`);
  check(/\b0\b/.test(second), 'and no longer sees the Chrome tools');
  check(sessions[id]?.claudeId === claudeId, 'the same Claude Code id');

  // mid-turn: scheduled for when the turn ends (chromeNext), choosing it again cancels, a message sent meanwhile is held
  // and runs after the relaunch, with Chrome
  ws.send(JSON.stringify({ t: 'send', sessionId: id, text: 'Write the numbers from 1 to 300 in English words, one per line. Use no tools.' }));
  check(await until(() => sessions[id]?.state === 'working', 20000), 'a long turn runs');
  const pidBefore = argsOf(id);
  const later = await ask({ t: 'chrome', sessionId: id, on: true });
  check(!later.error && await until(() => sessions[id]?.chromeNext === true, 3000), 'switching Chrome on mid-turn is scheduled, not refused' + (later.error ? ': ' + later.error : ''));
  await ask({ t: 'chrome', sessionId: id, on: false });
  check(await until(() => sessions[id]?.chromeNext === undefined, 3000), 'choosing it again cancels it');
  await ask({ t: 'chrome', sessionId: id, on: true });
  check(await until(() => sessions[id]?.chromeNext === true, 3000), 'and once more schedules it');
  ws.send(JSON.stringify({ t: 'send', sessionId: id, text: 'How many of your tools start with mcp__claude-in-chrome__ now? Reply with the number only. Use no tools.' }));
  check(await until(() => sessions[id]?.queue?.length === 1, 3000), 'a message sent meanwhile waits in the queue');
  check(sessions[id]?.state === 'working' && argsOf(id) === pidBefore, 'the turn is not cut');
  check(await until(() => / --chrome( |$)/.test(argsOf(id)) && argsOf(id).includes(`--resume=${claudeId}`), 180000), 'right after the turn it is relaunched with --chrome --resume');
  check(sessions[id]?.chrome === true && sessions[id]?.chromeNext === undefined, 'its summary says Chrome is on, nothing pending');
  check(await until(() => sessions[id]?.state === 'working', 20000) && await until(() => idle(id) && !sessions[id]?.queue?.length, 120000), 'the queued message then runs');
  const third = sessions[id]?.lastText ?? '';
  check(Number(third.match(/\d+/)?.[0] ?? 0) > 0, `and already sees the Chrome tools («${third.trim().slice(0, 40)}»)`);

  const bridge = await ask({ t: 'start', roomId: 'bridge', prompt: '', options: { chrome: true } });
  const bid = bridge.data;
  check(!bid || sessions[bid]?.chrome !== true, 'the Bridge never starts with Chrome on');
  if (bid) { const refuse = await ask({ t: 'chrome', sessionId: bid, on: true }); check(!!refuse.error, `and refuses the switch: ${refuse.error}`); ws.send(JSON.stringify({ t: 'closeSession', sessionId: bid })); }
  ws.send(JSON.stringify({ t: 'closeSession', sessionId: id }));
  await sleep(1500);
} finally {
  ws.close(); server.kill();
  console.log(failures ? `${failures} failed` : 'all OK');
  process.exit(failures ? 1 : 0);
}
