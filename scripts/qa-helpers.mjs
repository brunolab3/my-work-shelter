// QA of helper machines (server/helpers.ts, server/helperMode.ts) on this one computer: a master game server and a helper
// (SHELTER_MODE=helper), each with its own DATOS folder and ports. The helper reaches the master's helper link through a
// forward: `ssh -N -L` to localhost with --ssh (needs this account's key in the SSH server's authorized keys, restricted
// as the Helpers panel shows), else a plain TCP forward made here that stands for it (the same bytes, no SSH).
// Checks: a socket without the seat's key is dropped (TLS 1.3 with a pre-shared key); the helper connects and advertises its clone of the room's repo; a
// conversation started on the helper from the master, marked with its name; its permissions answered in the master; a
// cut of the forward mid-turn without losing the turn; starting while the helper is away refused; the task's branch
// pushed from the helper to a throwaway remote (the clone's origin is a GitHub URL for matching, its push URL a local
// bare repo); removing the helper cuts it. Real Haiku sessions (a few short turns).
// Run from the repo root: node scripts/qa-helpers.mjs   (--no-claude: the link only; --ssh: through `ssh localhost`;
// QA_TMP=<folder>: the throwaway repos and data there instead of the system's temp folder)
import WebSocket from 'ws';
import net from 'node:net';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import os from 'node:os'; import path from 'node:path';

const ROOT = process.cwd();
const TMP = process.env.QA_TMP ? (mkdirSync(path.resolve(process.env.QA_TMP), { recursive: true }), path.resolve(process.env.QA_TMP)) : os.tmpdir();
const NO_CLAUDE = process.argv.includes('--no-claude'), SSH = process.argv.includes('--ssh');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await sleep(250); } return false; };
let failures = 0; const check = (ok, s) => { console.log((ok ? 'OK   ' : 'FAIL ') + s); if (!ok) failures++; };
const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: 'P', GIT_AUTHOR_EMAIL: 'p@x.example', GIT_COMMITTER_NAME: 'P', GIT_COMMITTER_EMAIL: 'p@x.example' };
const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { env: GIT_ENV, encoding: 'utf8' }).trim();
const ORIGIN = 'https://github.com/acme/qa-helpers.git';
const PORTS = { master: 3801, link: 3881, forward: 3891, helperGame: 3802 };

// the master's room and the helper's clone: the same GitHub origin; the helper pushes to a bare repo
const work = realpathSync(mkdtempSync(path.join(TMP, 'ws-helpers-')));
const bare = path.join(work, 'remote.git');
execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
const masterRepo = path.join(work, 'master', 'qa-helpers'); mkdirSync(masterRepo, { recursive: true });
git(masterRepo, 'init', '-q', '-b', 'main'); git(masterRepo, 'commit', '-q', '--allow-empty', '-m', 'start'); git(masterRepo, 'remote', 'add', 'origin', ORIGIN);
git(masterRepo, 'push', '-q', bare, 'main');
const helperRoot = path.join(work, 'helper-repos'); mkdirSync(helperRoot);
const helperRepo = path.join(helperRoot, 'qa-helpers');
execFileSync('git', ['clone', '-q', bare, helperRepo], { env: GIT_ENV });
git(helperRepo, 'remote', 'set-url', 'origin', ORIGIN); git(helperRepo, 'remote', 'set-url', '--push', 'origin', bare);
// the GitHub origin is fake: a fetch from it (the new worktree's) must fail at once, never ask for credentials
git(helperRepo, 'config', 'credential.helper', ''); git(helperRepo, 'config', 'credential.interactive', 'never');
git(helperRepo, 'config', 'user.name', 'P'); git(helperRepo, 'config', 'user.email', 'p@x.example');

// the forward the helper dials (ssh -L, or the plain stand-in): cut() drops it like a sleeping laptop
function forward() {
  const f = { pipes: new Set(), srv: null, child: null };
  f.open = async () => {
    if (SSH) {
      f.child = spawn('ssh', ['-N', '-o', 'ExitOnForwardFailure=yes', '-o', 'BatchMode=yes', '-L', `${PORTS.forward}:127.0.0.1:${PORTS.link}`, 'localhost'], { stdio: 'ignore', windowsHide: true });
      await until(() => new Promise(ok => { const s = net.connect(PORTS.forward, '127.0.0.1'); s.on('connect', () => { s.destroy(); ok(true); }); s.on('error', () => ok(false)); }), 15000);
      return;
    }
    f.srv = net.createServer(a => { const b = net.connect(PORTS.link, '127.0.0.1'); for (const x of [a, b]) { f.pipes.add(x); x.on('error', () => {}); x.on('close', () => { a.destroy(); b.destroy(); f.pipes.delete(x); }); } a.pipe(b); b.pipe(a); });
    await new Promise(r => f.srv.listen(PORTS.forward, '127.0.0.1', r));
  };
  f.cut = async () => {
    if (SSH) { f.child?.kill(); f.child = null; return; }
    for (const x of f.pipes) x.destroy(); f.pipes.clear(); await new Promise(r => f.srv?.close(r)); f.srv = null;
  };
  return f;
}

function master() {
  const DATA = mkdtempSync(path.join(TMP, 'ws-helpers-master-'));
  const s = { DATA, sessions: {}, state: null, helpers: null, repos: {}, notices: [], answers: new Map(), n: 0 };
  s.boot = async () => {
    s.server = spawn(process.execPath, ['--import', 'tsx', 'server/main.ts'], { cwd: ROOT, env: { ...process.env, SHELTER_DATOS: DATA, SHELTER_PUERTO: String(PORTS.master), SHELTER_HELPER_PORT: String(PORTS.link) }, stdio: 'ignore' });
    for (let i = 0; i < 240 && !(await fetch(`http://127.0.0.1:${PORTS.master}/salud`).then(() => true, () => false)); i++) await sleep(250);
    const token = readFileSync(path.join(DATA, 'token'), 'utf8').trim();
    s.ws = new WebSocket(`ws://127.0.0.1:${PORTS.master}/ws?t=${token}`, { headers: { Origin: `http://127.0.0.1:${PORTS.master}` } });
    s.ws.on('message', raw => { const m = JSON.parse(String(raw));
      if (m.t === 'welcome') { s.welcome = m; s.state = m.state; s.repos = m.repos ?? {}; for (const x of m.sessions ?? []) s.sessions[x.id] = x; }
      else if (m.t === 'state') s.state = m.state; else if (m.t === 'session') s.sessions[m.session.id] = m.session;
      else if (m.t === 'repos') s.repos = m.repos;
      else if (m.t === 'helpers') s.helpers = m.helpers; else if (m.t === 'notice') s.notices.push(m);
      else if (m.t === 'response') s.answers.get(m.request)?.(m); });
    await new Promise(ok => s.ws.on('open', ok)); s.ws.send(JSON.stringify({ t: 'hello', version: 'qa' })); await until(() => s.welcome);
  };
  s.ask = msg => new Promise(ok => { const request = 'qa' + s.n++; s.answers.set(request, ok); s.ws.send(JSON.stringify({ ...msg, request })); });
  s.action = (name, data = {}) => s.ask({ t: 'action', name, data });
  s.send = msg => s.ws.send(JSON.stringify(msg));
  s.stop = () => { try { s.ws?.close(); s.server?.kill(); } catch {} };
  return s;
}

function helper(seat) {
  const DATA = mkdtempSync(path.join(TMP, 'ws-helpers-helper-'));
  const h = { DATA, out: '' };
  h.boot = () => {
    h.server = spawn(process.execPath, ['--import', 'tsx', 'server/main.ts'], { cwd: ROOT, env: { ...process.env, SHELTER_MODE: 'helper', SHELTER_DATOS: DATA, SHELTER_PUERTO: String(PORTS.helperGame), SHELTER_SEAT_ID: seat.id, SHELTER_SEAT_PSK: seat.psk, SHELTER_HELPER_NAME: 'QA helper', SHELTER_HELPER_REPOS: helperRoot, SHELTER_HELPER_LINK_PORT: String(PORTS.forward), GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' }, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const x of [h.server.stdout, h.server.stderr]) x.on('data', d => { h.out = (h.out + d).slice(-4000); });
  };
  h.stop = () => { try { h.server?.kill(); } catch {} };
  return h;
}

const M = master(), F = forward();
let H;
try {
  await M.boot();
  await until(() => M.helpers, 5000);
  check(M.helpers && !M.helpers.listening && !M.helpers.helpers.length, `no helpers, no listener by default: ${JSON.stringify(M.helpers)}`);
  const added = (await M.ask({ t: 'helperAdd', name: 'QA helper' })).data;
  check(/^[0-9a-f]{64}$/.test(added?.psk ?? '') && /^[0-9a-f]{12}$/.test(added?.id ?? ''), 'a helper added: its seat and key shown once');
  check(await until(() => M.helpers?.listening, 5000), `listening on port ${PORTS.link} once there is a helper`);
  check((statSync(path.join(M.DATA, 'helpers', 'helpers.json')).mode & 0o077) === 0, 'its key kept in a file only this account reads');

  // plain JSON, no TLS: dropped
  const raw = net.connect(PORTS.link, '127.0.0.1'); let dropped = false; raw.on('close', () => { dropped = true; }); raw.on('error', () => {});
  await new Promise(r => raw.once('connect', r)); raw.write(JSON.stringify({ t: 'hello', token: 'b'.repeat(64) }) + '\n');
  check(await until(() => dropped, 15000), 'a socket without the seat\'s key is dropped');

  await F.open();
  H = helper(added); H.boot();
  check(await until(() => M.helpers?.helpers?.[0]?.connected, 60000), `the helper connected through the forward${SSH ? ' (ssh localhost)' : ' (plain stand-in)'}`);
  check(await until(() => M.helpers?.helpers?.[0]?.repos?.includes('acme/qa-helpers'), 30000), `it advertises its clone: ${M.helpers?.helpers?.[0]?.repos}`);

  // the master's room for the same repo
  await M.action('recruit', { path: masterRepo });
  let roomId = null;
  check(await until(() => (roomId = M.state?.rooms?.find(x => x.path && path.resolve(x.path) === path.resolve(masterRepo))?.id), 20000), `the master's room: ${roomId}`);
  await until(() => M.repos[roomId]?.github, 30000);
  const helperId = M.helpers.helpers[0].id;

  // the worker's own page (its own token, its own port) shows the master's shelter, relayed over the seat link
  const wTok = readFileSync(path.join(H.DATA, 'token'), 'utf8').trim();
  const page = new WebSocket(`ws://127.0.0.1:${PORTS.helperGame}/ws?t=${wTok}`, { headers: { Origin: `http://127.0.0.1:${PORTS.helperGame}` } });
  let pageWelcome = null, pageRefused = null;
  page.on('message', raw => { const m = JSON.parse(String(raw)); if (m.t === 'welcome') pageWelcome = m; if (m.t === 'response' && m.request === 'qa-open') pageRefused = m; });
  await new Promise(ok => page.on('open', ok)); page.send(JSON.stringify({ t: 'hello', version: 'qa' }));
  check(await until(() => pageWelcome, 15000) && pageWelcome.state?.rooms?.some(r => r.id === roomId), `the worker's page gets the master's shelter (its room ${roomId})`);
  page.send(JSON.stringify({ t: 'action', name: 'link.reveal', data: { path: masterRepo }, request: 'qa-open' }));
  check(await until(() => pageRefused, 5000) && /master/i.test(pageRefused.error ?? ''), `from the worker's screen, revealing a file on the master is refused: ${pageRefused?.error}`);
  page.close();

  if (!NO_CLAUDE) {
    const branch = 'worktree-shelter-qah-1--q1a2';
    const st = await M.ask({ t: 'start', roomId, prompt: 'Create a file named qa.txt containing the word hello, commit it with the message "qa", then run `git push -u origin HEAD`. Reply only DONE when finished.', options: { machine: helperId, worktree: 'shelter-qah-1--q1a2', model: 'haiku', permissions: 'default' } });
    const sid = st.data;
    check(!!sid && !st.error, `started on the helper from the master: ${st.error ?? sid}`);
    check(await until(() => M.sessions[sid]?.machine?.name === 'QA helper', 20000), `marked with its machine: ${JSON.stringify(M.sessions[sid]?.machine)}`);
    // the permissions (and the push gate) answered in the master; the forward cut once mid-turn
    const asked = []; let cut = false;
    const done = await until(async () => {
      const s = M.sessions[sid];
      if (s?.pending && !asked.includes(s.pending.id)) {
        asked.push(s.pending.id);
        M.send({ t: 'answer', sessionId: sid, requestId: s.pending.id, decision: 'si' });
        if (!cut) {
          cut = true; await F.cut();
          check(await until(() => M.sessions[sid]?.machine?.away, 40000), 'the cut shows: the conversation marked away');
          const refused = await M.ask({ t: 'start', roomId, prompt: 'x', options: { machine: helperId, worktree: 'shelter-qah-1--zzzz' } });
          check(/QA helper/.test(refused.error ?? ''), `starting the same task while the helper is away is refused: ${refused.error}`);
          await sleep(3000); await F.open();
          check(await until(() => M.helpers?.helpers?.[0]?.connected, 60000), 'the helper came back by itself');
        }
      }
      return ['finished', 'idle'].includes(s?.state);
    }, 300000);
    check(done, `the turn finished on the helper (state ${M.sessions[sid]?.state}, ${asked.length} permissions answered in the master)`);
    check(asked.length > 0, 'at least one permission was asked in the master');
    const pushed = (() => { try { return git(bare, 'branch', '--list', branch); } catch { return ''; } })();
    check(pushed.includes(branch), `the task's branch pushed from the helper to the throwaway remote: ${pushed || 'none'}`);
    const log = (await M.ask({ t: 'logPage', sessionId: sid, limit: 50 })).data;
    check((log?.entries?.length ?? 0) > 2, `its log read from the master: ${log?.entries?.length} entries`);
    M.send({ t: 'closeSession', sessionId: sid });
    await sleep(1500);
  }

  // removing it cuts it at once
  M.send({ t: 'helperRemove', id: helperId });
  check(await until(() => !M.helpers?.helpers?.length && !M.helpers.listening, 10000), 'removed: no helpers, no listener');
  check(await until(() => /removed/.test(H.out), 10000), 'the helper heard it was removed');
} catch (e) { console.error(e); failures++; }
finally {
  H?.stop(); M.stop(); await F.cut().catch(() => {}); await sleep(2000);
  for (const d of [M.DATA, H?.DATA, work]) try { if (d) rmSync(d, { recursive: true, force: true }); } catch {}
}
if (failures && H) console.log('\nhelper output:\n' + H.out);
console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
