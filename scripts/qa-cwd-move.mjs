// QA of the cwd way (cwdMove, CwdChanged and each turn's init) with a real Haiku session in a throwaway shelter and repo:
// a `cd` into a worktree moves the conversation there, `cd .claude/worktrees` leaves it, a `cd` back to the main copy
// returns it, also after a restart and a resume in the worktree; the no-op CwdChanged hook leaves nothing in the log.
// Run from the repo root: node scripts/qa-cwd-move.mjs
import WebSocket from 'ws';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import os from 'node:os'; import path from 'node:path';
const ROOT = process.cwd(); const PORT = 3796;
const DATA = mkdtempSync(path.join(os.tmpdir(), 'ws-cwd-'));
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'P', GIT_AUTHOR_EMAIL: 'p@x.example', GIT_COMMITTER_NAME: 'P', GIT_COMMITTER_EMAIL: 'p@x.example' };
const repo = path.join(realpathSync(mkdtempSync(path.join(os.tmpdir(), 'ws-cwd-repo-'))), 'shop'); mkdirSync(repo);
for (const a of [['init', '-q', '-b', 'main'], ['add', '-A'], ['commit', '-q', '--allow-empty', '-m', 'start'], ['worktree', 'add', '-q', '-b', 'wt1', '.claude/worktrees/wt1']]) execFileSync('git', ['-C', repo, ...a], { env: ENV });
const WT = path.join(repo, '.claude/worktrees/wt1');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await sleep(250); } return false; };
let failures = 0; const check = (ok, s) => { console.log((ok ? 'OK   ' : 'FAIL ') + s); if (!ok) failures++; };
let server, ws, sessions = {}, state = null, welcome = null, log = []; const answers = new Map(); let n = 0;
async function boot() {
  server = spawn(process.execPath, ['--import', 'tsx', 'server/main.ts'], { cwd: ROOT, env: { ...process.env, SHELTER_DATOS: DATA, SHELTER_PUERTO: String(PORT) }, stdio: 'ignore' });
  for (let i = 0; i < 240 && !(await fetch(`http://127.0.0.1:${PORT}/salud`).then(() => true, () => false)); i++) await sleep(250);
  const token = readFileSync(path.join(DATA, 'token'), 'utf8').trim();
  welcome = null; ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?t=${token}`, { headers: { Origin: `http://127.0.0.1:${PORT}` } });
  ws.on('message', raw => { const m = JSON.parse(String(raw));
    if (m.t === 'welcome') { welcome = m; state = m.state; for (const s of m.sessions ?? []) sessions[s.id] = s; }
    else if (m.t === 'state') state = m.state; else if (m.t === 'entries') log.push(...m.entries); else if (m.t === 'session') sessions[m.session.id] = m.session;
    else if (m.t === 'response') answers.get(m.request)?.(m); });
  await new Promise(ok => ws.on('open', ok)); ws.send(JSON.stringify({ t: 'hello', version: 'qa' })); await until(() => welcome);
}
const ask = msg => new Promise(ok => { const request = 'qa' + n++; answers.set(request, ok); ws.send(JSON.stringify({ ...msg, request })); });
const idle = id => ['finished', 'idle'].includes(sessions[id]?.state);
const turn = async (id, dir) => { ws.send(JSON.stringify({ t: 'send', sessionId: id, text: `Run exactly this one Bash command: cd ${dir} && pwd — then reply only with its output.` }));
  await until(() => sessions[id]?.state === 'working', 20000); await until(() => idle(id), 180000); await sleep(800);
  return { cwd: sessions[id]?.cwd, worktree: sessions[id]?.worktree, text: (sessions[id]?.lastText ?? '').trim().slice(0, 100) }; };
const show = o => JSON.stringify(o);
try {
  await boot();
  await ask({ t: 'action', name: 'recruit', data: { path: repo } });
  let room = null; await until(() => (room = state?.rooms?.find(x => x.path === repo)?.id ?? null), 20000);
  const started = await ask({ t: 'start', roomId: room, prompt: 'Reply only with OK. Use no tools.', options: { model: 'haiku', permissionMode: 'bypassPermissions' } });
  const id = started.data; console.log('session', id, started.error ?? '');
  if (await until(() => sessions[id]?.pending?.type === 'trust', 8000)) ws.send(JSON.stringify({ t: 'answer', sessionId: id, requestId: sessions[id].pending.id, decision: 'yes' }));
  await until(() => idle(id), 120000);
  check(realpathSync(sessions[id].cwd) === repo && !sessions[id].worktree, `starts in the main copy: ${sessions[id].cwd}`);
  let r = await turn(id, WT); check(r.worktree && realpathSync(r.cwd) === WT, `cd into the worktree moves it there: ${show(r)}`);
  r = await turn(id, path.join(repo, '.claude/worktrees')); check(r.worktree && realpathSync(r.cwd) === WT, `cd .claude/worktrees leaves it there: ${show(r)}`);
  r = await turn(id, repo); check(!r.worktree && realpathSync(r.cwd) === repo, `cd back to the main copy returns it: ${show(r)}`);
  r = await turn(id, WT); check(r.worktree && realpathSync(r.cwd) === WT, `into the worktree again: ${show(r)}`);
  const lastClaude = sessions[id].claudeId;
  ws.close(); server.kill('SIGTERM'); await sleep(4000); sessions = {};
  await boot();
  const res = await ask({ t: 'start', roomId: room, prompt: 'Reply only with OK. Use no tools.', options: { cwd: WT, resume: lastClaude, model: 'haiku', permissionMode: 'bypassPermissions' } });
  const id2 = res.data; console.log('resumed', id2, res.error ?? '');
  if (await until(() => sessions[id2]?.pending?.type === 'trust', 8000)) ws.send(JSON.stringify({ t: 'answer', sessionId: id2, requestId: sessions[id2].pending.id, decision: 'yes' }));
  await until(() => idle(id2), 120000);
  check(sessions[id2] && realpathSync(sessions[id2].cwd) === WT && !!sessions[id2].worktree, `resumed after the restart in the worktree: ${show({ cwd: sessions[id2]?.cwd, worktree: sessions[id2]?.worktree })}`);
  r = await turn(id2, repo); check(!r.worktree && realpathSync(r.cwd) === repo, `after the restart, cd back still returns it: ${show(r)}`);
  const noise = log.filter(e => /hook|CwdChanged/i.test(JSON.stringify(e)));
  check(!noise.length, `the CwdChanged hook leaves nothing in the log: ${noise.length ? JSON.stringify(noise[0]).slice(0, 200) : 'none'}`);
  ws.send(JSON.stringify({ t: 'closeSession', sessionId: id2 })); await sleep(1500);
  ws.send(JSON.stringify({ t: 'closeSession', sessionId: id })); await sleep(1500);
} catch (e) { console.log('ERROR', e); failures++; }
finally { ws?.close(); server?.kill(); console.log(failures ? `${failures} failed` : 'all OK'); process.exit(failures ? 1 : 0); }
