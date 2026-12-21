// QA of a shelter saved before sessions stopped carrying a dweller: shelter.json with worktree authors and the room's last
// conversation on its dweller, scheduled messages that name their sender's dweller, a limit-resume queue with each
// conversation's dweller and open-sessions.json by dweller. It loads: rooms, worktrees by room, scheduled messages
// without the name, no session with a dweller id, and `./shelter surface --lista` still lists the open ones. Own
// server and data folder; spends no Claude turn. Usage: node scripts/qa-old-shelter.mjs   (SHELTER_PUERTO_QA, 3800)
import WebSocket from 'ws';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, realpathSync } from 'node:fs';
import os from 'node:os'; import path from 'node:path';
const ROOT = path.resolve(import.meta.dirname, '..'); const PORT = Number(process.env.SHELTER_PUERTO_QA || 3800);
const DATA = mkdtempSync(path.join(os.tmpdir(), 'ws-old-'));
const ROOTS = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'ws-old-repos-'))), REPO = path.join(ROOTS, 'qa'); mkdirSync(REPO);
const git = (...a) => execFileSync('git', ['-C', REPO, ...a], { stdio: 'pipe' }).toString();
git('init', '-q', '-b', 'main'); writeFileSync(path.join(REPO, 'a.txt'), 'a'); git('add', '.'); git('-c', 'user.email=q@q', '-c', 'user.name=q', 'commit', '-qm', 'a');
const WT = path.join(REPO, '.claude', 'worktrees', 'shelter-old--aaaa');
git('worktree', 'add', '-q', '-b', 'worktree-shelter-old--aaaa', WT);
let fails = 0; const check = (ok, s) => { console.log((ok ? 'OK   ' : 'FAIL ') + s); if (!ok) fails++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const env = { ...process.env, SHELTER_DATOS: DATA, SHELTER_PUERTO: String(PORT) };
let srv;
async function boot() {
  srv = spawn(process.execPath, ['--import', 'tsx', 'server/main.ts'], { cwd: ROOT, env, stdio: 'ignore' });
  for (let i = 0; i < 240 && !(await fetch(`http://127.0.0.1:${PORT}/salud`).then(() => true, () => false)); i++) await sleep(250);
}
async function stop() { srv.kill('SIGTERM'); await new Promise(r => srv.on('exit', r)); }
try {
  await boot(); await stop();
  const f = path.join(DATA, 'shelter.json'), e = JSON.parse(readFileSync(f, 'utf8'));
  e.doneWelcome = true; e.reposRoot = ROOTS;
  e.rooms.push({ id: 'qa', type: 'repo', name: 'qa', path: REPO, floor: 1, side: 'left', orden: 9, variant: 'workshop' });
  e.dwellers.push({ id: 'qadweller', name: 'Q', nickname: '', type: 'Hiker', bio: '', roomId: 'qa', voice: 100, lastSession: 'old-claude-id' });
  e.settings = { ...e.settings, trustedFolders: [ROOTS], authorsWorktree: { [WT]: 'qadweller' } };
  writeFileSync(f, JSON.stringify(e));
  const later = Date.now() + 7 * 86400_000;
  writeFileSync(path.join(DATA, 'scheduled-messages.json'), JSON.stringify({ items: [
    { id: 'old1', created: Date.now(), when: later, requested: 'next week', message: 'old room message', origin: { roomId: 'bridge' }, target: { type: 'room', room: 'qa' },
      messages: { room: 'Command Bridge', dweller: 'Néstor', parts: [{ kind: 'message', text: 'old room message' }] } },
    { id: 'old2', created: Date.now(), when: later, requested: 'after-turn', message: 'old held message', origin: { roomId: 'bridge' }, afterTurn: true,
      target: { type: 'conversation', roomId: 'qa', claudeId: 'old-claude-id', cwd: REPO }, from: { kind: 'room', roomId: 'bridge', room: 'Command Bridge', dweller: 'Néstor' },
      messages: { room: 'Command Bridge', dweller: 'Néstor', parts: [{ kind: 'message', text: 'old held message' }] } },
  ] }));
  writeFileSync(path.join(DATA, 'limit-resume.json'), JSON.stringify({ items: [{ claudeId: 'old-claude-id', cwd: REPO, roomId: 'qa', dwellerId: 'qadweller', title: 'old', stoppedAt: Date.now() - 1000, resetsAt: later, resumeAt: later }] }));
  writeFileSync(path.join(DATA, 'open-sessions.json'), JSON.stringify([{ claudeId: 'old-claude-id', cwd: REPO, title: 'Old open job', dweller: 'Q', state: 'idle', permissions: 'default' }]));
  // `./shelter surface --lista` with the game closed: the open ones from the old file
  const listed = execFileSync(process.execPath, ['--import', 'tsx', 'server/surface.ts', 'surface', '--lista'], { cwd: ROOT, env, stdio: 'pipe' }).toString();
  check(listed.includes('qa · Old open job') && !/\bQ · /.test(listed), 'surface lists the old open-sessions.json by its folder, not its dweller: ' + listed.trim().split('\n').find(l => l.includes('Old open job')));
  await boot();
  const token = readFileSync(path.join(DATA, 'token'), 'utf8').trim();
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?t=${token}`, { headers: { Origin: `http://127.0.0.1:${PORT}` } });
  const c = { welcome: null, repos: null, scheduled: null };
  ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', version: 'qa' })));
  ws.on('message', raw => { const m = JSON.parse(String(raw)); if (m.t === 'welcome') { c.welcome = m; c.repos = m.repos; } if (m.t === 'repos') c.repos = m.repos; if (m.t === 'scheduled') c.scheduled = m.list; });
  for (let i = 0; i < 480 && !(c.welcome && c.repos?.qa && c.scheduled); i++) await sleep(250);
  const s = c.welcome?.state;
  check(!!s?.rooms.some(r => r.id === 'qa') && s.dwellers.some(h => h.id === 'qadweller'), 'rooms and dwellers load');
  check(s?.settings.worktreeRoom?.[WT] === 'qa' && s.rooms.find(r => r.id === 'qa')?.lastSession === 'old-claude-id', 'the worktree is its room\'s and the room keeps its last conversation');
  check(c.repos?.qa?.worktrees?.find(w => w.path === WT)?.room === 'qa', 'its InfoWorktree.room');
  check(c.scheduled?.length === 2, 'both old scheduled messages load: ' + (c.scheduled ?? []).map(x => x.id).join(', '));
  check(!JSON.stringify(c.scheduled ?? []).includes('Néstor'), 'no dweller name in them');
  check(c.welcome?.sessions.every(x => !('dwellerId' in x)), 'no session carries a dweller id');
  ws.close();
} finally { try { await stop(); } catch {} }
console.log(fails ? `${fails} failed` : 'all OK', DATA, REPO);
process.exit(fails ? 1 : 0);
