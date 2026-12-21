// QA of a session's place and the room on its worktree (SessionSummary.place, settings.worktreeRoom, rooms[].lastSession):
// an old shelter.json migrates; a task conversation gets its place and its worktree the room; after a restart with the
// room's dweller deleted the worktree stays in its room and the room's last conversation resumes there. Own server and
// data folder; spends two tiny Claude Code turns (haiku). Usage: node scripts/qa-place-on-session.mjs   (SHELTER_PUERTO_QA, 3797)
import WebSocket from 'ws';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, realpathSync } from 'node:fs';
import os from 'node:os'; import path from 'node:path';
const ROOT = path.resolve(import.meta.dirname, '..'); const PORT = Number(process.env.SHELTER_PUERTO_QA || 3797);
const DATA = mkdtempSync(path.join(os.tmpdir(), 'ws-place-'));
// the repo room's folder inside its own repos root (a room outside the root is taken out at startup)
const ROOTS = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'ws-place-repos-'))), REPO = path.join(ROOTS, 'qa'); mkdirSync(REPO);
const git = (...a) => execFileSync('git', ['-C', REPO, ...a], { stdio: 'pipe' }).toString();
git('init', '-q', '-b', 'main'); writeFileSync(path.join(REPO, 'a.txt'), 'a'); git('add', '.'); git('-c', 'user.email=q@q', '-c', 'user.name=q', 'commit', '-qm', 'a');
const wt = n => path.join(REPO, '.claude', 'worktrees', n);
for (const n of ['shelter-old-ghost--aaaa', 'shelter-old-q--bbbb', 'shelter-qa-place--cccc']) git('worktree', 'add', '-q', '-b', 'worktree-' + n, wt(n));
let fails = 0; const check = (ok, s) => { console.log((ok ? 'OK   ' : 'FAIL ') + s); if (!ok) fails++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let srv;
async function boot() {
  srv = spawn(process.execPath, ['--import', 'tsx', 'server/main.ts'], { cwd: ROOT, env: { ...process.env, SHELTER_DATOS: DATA, SHELTER_PUERTO: String(PORT) }, stdio: 'ignore' });
  for (let i = 0; i < 240 && !(await fetch(`http://127.0.0.1:${PORT}/salud`).then(() => true, () => false)); i++) await sleep(250);
}
async function stop() { srv.kill('SIGTERM'); await new Promise(r => srv.on('exit', r)); }
function connect() {
  const token = readFileSync(path.join(DATA, 'token'), 'utf8').trim();
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?t=${token}`, { headers: { Origin: `http://127.0.0.1:${PORT}` } });
  const c = { ws, welcome: null, sessions: new Map(), repos: null, state: null, waiters: [] };
  ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', version: 'qa' })));
  ws.on('message', raw => { const m = JSON.parse(String(raw));
    if (m.t === 'welcome') { c.welcome = m; c.state = m.state; c.repos = m.repos; for (const s of m.sessions) c.sessions.set(s.id, s); }
    if (m.t === 'session') c.sessions.set(m.session.id, m.session);
    if (m.t === 'repos') c.repos = m.repos; if (m.t === 'state') c.state = m.state;
    if (m.t === 'notice' && m.level === 'error') console.log('notice:', m.text); });
  c.until = async (f, ms = 120000) => { for (let i = 0; i < ms / 250; i++) { const v = f(); if (v) return v; await sleep(250); } return null; };
  return c;
}
try {
  await boot(); await stop();
  // an old shelter.json: authors by dweller (one deleted), the room's last conversation on its dweller
  const f = path.join(DATA, 'shelter.json'), e = JSON.parse(readFileSync(f, 'utf8'));
  e.doneWelcome = true; e.reposRoot = ROOTS;
  e.rooms.push({ id: 'qa', type: 'repo', name: 'qa', path: REPO, floor: 1, side: 'left', orden: 9, variant: 'workshop' });
  e.dwellers.push({ id: 'qadweller', name: 'Q', nickname: '', type: 'Hiker', bio: '', roomId: 'qa', voice: 100, lastSession: 'old-claude-id' });
  e.settings = { ...e.settings, trustedFolders: [ROOTS], authorsWorktree: { [wt('shelter-old-ghost--aaaa')]: 'ghost', [wt('shelter-old-q--bbbb')]: 'qadweller' } };
  writeFileSync(f, JSON.stringify(e));
  await boot();
  let c = connect(); await c.until(() => c.welcome && c.repos?.qa);
  check(JSON.stringify(c.state.settings.worktreeRoom) === JSON.stringify({ [wt('shelter-old-q--bbbb')]: 'qa' }) && !c.state.settings.authorsWorktree, 'migrated: authorsWorktree → worktreeRoom, the unknown dweller dropped');
  check(c.state.rooms.find(r => r.id === 'qa')?.lastSession === 'old-claude-id' && !c.state.dwellers.some(h => 'lastSession' in h), 'migrated: lastSession on the room');
  // a task conversation in a worktree
  c.ws.send(JSON.stringify({ t: 'start', roomId: 'qa', prompt: 'Reply with just: OK', options: { cwd: wt('shelter-qa-place--cccc'), permissions: 'default', model: 'haiku' } }));
  const s = await c.until(() => [...c.sessions.values()].find(x => x.state === 'finished' && x.claudeId));
  check(!!s, 'the task conversation finished: ' + (s?.lastText ?? '').slice(0, 40));
  check(s?.place?.kind === 'task' && s.place.key === 'qa-place' && s.place.worktree === wt('shelter-qa-place--cccc'), 'its place: ' + JSON.stringify(s?.place));
  await c.until(() => c.repos?.qa?.worktrees?.find(w => w.path === wt('shelter-qa-place--cccc'))?.room, 5000);
  const w1 = c.repos.qa.worktrees.find(w => w.path === wt('shelter-qa-place--cccc'));
  check(w1?.room === 'qa' && w1.author === 'qadweller', 'its worktree is the room\'s (look: its dweller): ' + JSON.stringify({ room: w1?.room, author: w1?.author, busy: w1?.busy }));
  const claudeId = s.claudeId; c.ws.close(); await stop();
  // the room's dweller is deleted while the game is closed
  const e2 = JSON.parse(readFileSync(f, 'utf8'));
  check(e2.settings.worktreeRoom[wt('shelter-qa-place--cccc')] === 'qa' && e2.rooms.find(r => r.id === 'qa').lastSession === claudeId, 'saved: the worktree\'s room and the room\'s last conversation');
  e2.dwellers = e2.dwellers.filter(h => h.id !== 'qadweller'); writeFileSync(f, JSON.stringify(e2));
  await boot();
  c = connect(); await c.until(() => c.welcome && c.repos?.qa); await sleep(1500);
  check(c.state.settings.worktreeRoom[wt('shelter-qa-place--cccc')] === 'qa' && c.state.settings.worktreeRoom[wt('shelter-old-q--bbbb')] === 'qa', 'after the restart, with its dweller deleted, the worktrees stay in their room (stale cleanup kept them)');
  check(c.repos.qa.worktrees.find(w => w.path === wt('shelter-qa-place--cccc'))?.room === 'qa', 'its InfoWorktree.room after the restart');
  // the room's last conversation resumes in its worktree
  c.ws.send(JSON.stringify({ t: 'start', roomId: 'qa', prompt: 'Reply with just: AGAIN', options: { cwd: wt('shelter-qa-place--cccc'), resume: claudeId, permissions: 'default', model: 'haiku' } }));
  const r = await c.until(() => [...c.sessions.values()].find(x => x.claudeId === claudeId && x.state === 'finished' && x.turns >= 1));
  check(!!r && r.place?.kind === 'task', 'the last conversation resumed in its place: ' + (r?.lastText ?? '').slice(0, 40));
  check(c.state.rooms.find(x => x.id === 'qa')?.lastSession === claudeId || JSON.parse(readFileSync(f, 'utf8')).rooms.find(x => x.id === 'qa').lastSession === claudeId, 'the room keeps it as its last conversation');
  c.ws.close();
} finally { try { await stop(); } catch {} }
console.log(fails ? `${fails} failed` : 'all OK', DATA, REPO);
process.exit(fails ? 1 : 0);
