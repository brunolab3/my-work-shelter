// QA of a shared shelter (plans/2026-12-26-shared-shelter-seats.md) on this one computer: a master and two workers, each
// a full game server with its own DATOS folder and ports, connected through the connect screen's messages as the
// Overseer would (server/seatConnect.ts). Checks: closed to connections by default; «Let another shelter connect» opens
// it for 10 minutes; the master finds it on the network; the takeover shows the same code on both screens; accepted, it
// becomes a worker whose new pages show the master's shelter; a takeover refused keeps nothing; severed both ways (a
// worker closed, the master closed, the master killed: «closed» or «unreachable»), each side carrying on and rejoining by
// itself; «Stop working for it» from the worker's relayed screen removes its seat on both sides.
// With Claude (default; --no-claude skips it): a conversation of the master continued on a worker while the master is
// closed, and on rejoin mirrored on the master as that worker's, in its room. Real Haiku sessions (two short turns).
// Run from the repo root: node scripts/qa-seats.mjs   (QA_TMP=<folder>: the throwaway data there)
import WebSocket from 'ws';
import net from 'node:net';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import os from 'node:os'; import path from 'node:path';

const ROOT = process.cwd();
const TMP = process.env.QA_TMP ? (mkdirSync(path.resolve(process.env.QA_TMP), { recursive: true }), path.resolve(process.env.QA_TMP)) : os.tmpdir();
const NO_CLAUDE = process.argv.includes('--no-claude');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await sleep(250); } return false; };
let failures = 0; const check = (ok, s) => { console.log((ok ? 'OK   ' : 'FAIL ') + s); if (!ok) failures++; };
const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: 'P', GIT_AUTHOR_EMAIL: 'p@x.example', GIT_COMMITTER_NAME: 'P', GIT_COMMITTER_EMAIL: 'p@x.example' };
const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { env: GIT_ENV, encoding: 'utf8' }).trim();
const ORIGIN = 'https://github.com/acme/qa-seats.git';
// the master probes W1's discovery port; W2 is reached by address
const PORTS = { master: 3811, link: 3885, w1: 3812, w1pair: 3875, w2: 3813, w2pair: 3876 };

// the same repo on the master and on W1 (the room a continued conversation needs), pushing to a throwaway bare repo
const work = realpathSync(mkdtempSync(path.join(TMP, 'ws-seats-')));
const bare = path.join(work, 'remote.git');
execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
const clone = name => {
  const dir = path.join(work, name, 'qa-seats');
  execFileSync('git', ['clone', '-q', bare, dir], { env: GIT_ENV });
  git(dir, 'remote', 'set-url', 'origin', ORIGIN); git(dir, 'remote', 'set-url', '--push', 'origin', bare);
  git(dir, 'config', 'credential.helper', ''); git(dir, 'config', 'credential.interactive', 'never');
  return dir;
};
{ const seed = path.join(work, 'seed'); execFileSync('git', ['clone', '-q', bare, seed]); git(seed, 'commit', '-q', '--allow-empty', '-m', 'start'); git(seed, 'push', '-q', 'origin', 'HEAD:main'); }
const masterRepo = clone('master'), w1Repo = clone('w1');

/** One shelter: its server (started again on the same data), and one page of its own */
function shelter(name, env) {
  const DATA = mkdtempSync(path.join(TMP, `ws-seats-${name}-`));
  const s = { name, DATA, out: '', port: Number(env.SHELTER_PUERTO) };
  s.boot = async () => {
    s.server = spawn(process.execPath, ['--import', 'tsx', 'server/main.ts'], { cwd: ROOT, env: { ...process.env, SHELTER_DATOS: DATA, SHELTER_HELPER_NAME: name, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const x of [s.server.stdout, s.server.stderr]) x.on('data', d => { s.out = (s.out + d).slice(-6000); });
    for (let i = 0; i < 240 && !(await fetch(`http://127.0.0.1:${env.SHELTER_PUERTO}/salud`).then(() => true, () => false)); i++) await sleep(250);
    s.page = await page(s);
  };
  s.stop = (signal = 'SIGTERM') => new Promise(ok => { if (!s.server || s.server.exitCode !== null) return ok(); s.server.once('exit', ok); s.page?.ws.close(); s.server.kill(signal); });
  return s;
}
/** A page (WebSocket with the boot token) of a shelter: on a joined worker, it shows the master's shelter */
async function page(s) {
  const port = s.port;
  const token = readFileSync(path.join(s.DATA, 'token'), 'utf8').trim();
  const p = { sessions: {}, notices: [], answers: new Map(), n: 0, helpers: null, takeover: null, code: null, you: null };
  p.ws = new WebSocket(`ws://127.0.0.1:${port}/ws?t=${token}`, { headers: { Origin: `http://127.0.0.1:${port}` } });
  p.ws.on('message', raw => { const m = JSON.parse(String(raw));
    if (m.t === 'welcome') { p.welcome = m; p.state = m.state; p.repos = m.repos ?? {}; for (const x of m.sessions ?? []) p.sessions[x.id] = x; }
    else if (m.t === 'state') p.state = m.state; else if (m.t === 'session') p.sessions[m.session.id] = m.session;
    else if (m.t === 'repos') p.repos = m.repos;
    else if (m.t === 'helpers') p.helpers = m.helpers; else if (m.t === 'notice') p.notices.push(m);
    else if (m.t === 'takeover') p.takeover = m.req; else if (m.t === 'seatCode') p.code = m.code; else if (m.t === 'seatYou') p.you = m;
    else if (m.t === 'response') p.answers.get(m.request)?.(m); });
  p.ws.on('error', () => {});
  await new Promise(ok => p.ws.on('open', ok)); p.ws.send(JSON.stringify({ t: 'hello', version: 'qa' })); await until(() => p.welcome, 15000);
  p.ask = msg => new Promise(ok => { const request = 'qa' + p.n++; p.answers.set(request, ok); p.ws.send(JSON.stringify({ ...msg, request })); });
  p.send = msg => p.ws.send(JSON.stringify(msg));
  return p;
}
const closed = port => new Promise(ok => { const s = net.connect(port, '127.0.0.1'); s.on('connect', () => { s.destroy(); ok(false); }); s.on('error', () => ok(true)); });

const M = shelter('Master', { SHELTER_PUERTO: String(PORTS.master), SHELTER_HELPER_PORT: String(PORTS.link), SHELTER_PAIRING_PORT: String(PORTS.w1pair) });
const W1 = shelter('W1', { SHELTER_PUERTO: String(PORTS.w1), SHELTER_PAIRING_PORT: String(PORTS.w1pair) });
const W2 = shelter('W2', { SHELTER_PUERTO: String(PORTS.w2), SHELTER_PAIRING_PORT: String(PORTS.w2pair) });
const helperOf = name => M.page?.helpers?.helpers?.find(h => h.name === name);
try {
  await Promise.all([M.boot(), W1.boot(), W2.boot()]);
  await until(() => W1.page.helpers, 5000);
  check(!W1.page.helpers?.offer && await closed(PORTS.w1pair), 'a shelter is closed to connections by default');

  // W1 opens; the master finds it and takes it over; both screens show the same code
  W1.page.send({ t: 'seatOpen', on: true });
  check(await until(() => W1.page.helpers?.offer?.until > Date.now() + 9 * 60_000, 5000), '«Let another shelter connect» opens it for 10 minutes');
  const found = (await M.page.ask({ t: 'seatFind' })).data ?? [];
  check(found.some(f => f.port === PORTS.w1pair && f.name === 'W1'), `the master finds it on the network: ${JSON.stringify(found)}`);
  const asked = M.page.ask({ t: 'seatConnect', host: '127.0.0.1', port: PORTS.w1pair });
  check(await until(() => W1.page.takeover && M.page.code, 10000) && W1.page.takeover.code === M.page.code && W1.page.takeover.name === 'Master', `the takeover blocks W1's screen with the master's name and the same code (${W1.page.takeover?.code} / ${M.page.code})`);
  W1.page.send({ t: 'takeoverAnswer', id: W1.page.takeover.id, accept: true });
  const r1 = await asked;
  check(!r1.error && r1.data?.name === 'W1', `accepted: W1 is a helper of the master (${r1.error ?? r1.data?.name})`);
  check(await until(() => helperOf('W1')?.connected, 30000), 'W1 dials the master\'s link by itself');
  const seatFile = JSON.parse(readFileSync(path.join(W1.DATA, 'helper.json'), 'utf8'));
  check(/^[0-9a-f]{12}$/.test(seatFile.seat) && !seatFile.psk && (statSync(path.join(W1.DATA, 'helper.json')).mode & 0o077) === 0, 'its seat in a file only this account reads, its key not there (the keychain)');
  check(await until(() => !W1.page.helpers?.offer, 5000) && await closed(PORTS.w1pair), 'the offer closed once accepted');
  check(seatFile.masterPort === PORTS.link, `it knows the master's own link port (${seatFile.masterPort}), where an SSH forward must go`);
  const relayed = await page(W1);
  check(await until(() => relayed.you && relayed.helpers?.helpers?.some(h => h.name === 'W1'), 15000), `a new page of W1 shows the master's shelter, and knows it is W1's screen (${JSON.stringify(relayed.you)})`);
  // a message too big for the link: the page hears it instead of waiting forever
  relayed.ws.send(JSON.stringify({ t: 'hello', pad: 'x'.repeat(10_300_000) }));
  check(await until(() => relayed.notices.some(n => n.level === 'error' && /MB/.test(n.text)), 15000), 'a message too big to relay: the page gets an error, not silence');
  relayed.ws.close();

  // W2 refuses once (nothing kept), then accepts
  W2.page.send({ t: 'seatOpen', on: true });
  await until(() => W2.page.helpers?.offer, 5000);
  const refused = M.page.ask({ t: 'seatConnect', host: '127.0.0.1', port: PORTS.w2pair });
  await until(() => W2.page.takeover, 10000);
  W2.page.send({ t: 'takeoverAnswer', id: W2.page.takeover.id, accept: false });
  const rr = await refused;
  check(/no/i.test(rr.error ?? '') && !helperOf('W2'), `refused on W2: the master hears it and keeps nothing (${rr.error})`);
  W2.page.takeover = null;
  const asked2 = M.page.ask({ t: 'seatConnect', host: '127.0.0.1', port: PORTS.w2pair });
  await until(() => W2.page.takeover, 10000);
  W2.page.send({ t: 'takeoverAnswer', id: W2.page.takeover.id, accept: true });
  check(!(await asked2).error && await until(() => helperOf('W2')?.connected, 30000), 'asked again, W2 accepts and connects: two workers');

  // a worker closed: the master shows it so; started again, it rejoins by itself
  await W2.stop();
  check(await until(() => helperOf('W2') && !helperOf('W2').connected && helperOf('W2').reason === 'closed', 15000), `W2 closed: the master shows «closed» (${helperOf('W2')?.reason})`);
  await W2.boot();
  check(await until(() => helperOf('W2')?.connected, 30000), 'W2 opened again: it rejoins by itself');

  // a conversation of the master, then the master closed: W1 carries on alone and can continue it
  let roomM = null, sid = null;
  if (!NO_CLAUDE) {
    M.page.send({ t: 'action', name: 'recruit', data: { path: masterRepo } });
    check(await until(() => (roomM = M.page.state?.rooms?.find(x => x.path && path.resolve(x.path) === path.resolve(masterRepo))?.id), 20000), `the master's room: ${roomM}`);
    const st = await M.page.ask({ t: 'start', roomId: roomM, prompt: 'Reply only with the word READY.', options: { model: 'haiku', machine: '' } });
    sid = st.data;
    check(!st.error && await until(() => ['idle', 'finished'].includes(M.page.sessions[sid]?.state), 120000), `a conversation on the master: ${st.error ?? M.page.sessions[sid]?.state}`);
    W1.page.send({ t: 'action', name: 'recruit', data: { path: w1Repo } });
    let roomW = null;
    await until(() => (roomW = W1.page.state?.rooms?.find(x => x.path && path.resolve(x.path) === path.resolve(w1Repo))?.id), 20000);
    // W1's own Overseer works in a conversation of its own (its page opened before joining stays on W1): it never reaches the master
    const own = await W1.page.ask({ t: 'start', roomId: roomW, prompt: 'Reply only with the word MINE.', options: { model: 'haiku' } });
    check(!own.error && await until(() => ['idle', 'finished'].includes(W1.page.sessions[own.data]?.state), 120000), `a conversation of W1's own: ${own.error ?? W1.page.sessions[own.data]?.state}`);
    await sleep(1500);
    check(!M.page.sessions[own.data], 'W1\'s own conversation is not on the master');
    await sleep(3000);   // the roster follows within 2 s
  }
  await M.stop();
  check(await until(() => W1.page.helpers?.worker && !W1.page.helpers.worker.connected && W1.page.helpers.worker.reason === 'closed', 15000), `the master closed: W1 shows «closed» and carries on alone (${JSON.stringify(W1.page.helpers?.worker && { ...W1.page.helpers.worker, waiting: W1.page.helpers.worker.waiting.length })})`);
  check(await until(() => W1.page.notices.some(n => /carries on alone|sigue solo/.test(n.text)), 10000), 'W1 hears it in a notice');
  let continued = null;
  if (!NO_CLAUDE) {
    check(W1.page.helpers.worker.waiting.some(x => x.id === sid), 'the master\'s conversation waits there, in W1\'s list');
    const c = await W1.page.ask({ t: 'seatContinue', id: sid });
    continued = c.data;
    // (it may ask to read the branch's history: allowed, as the Overseer would)
    const answered = new Set();
    check(!c.error && await until(() => {
      const s = W1.page.sessions[continued];
      if (s?.pending && !answered.has(s.pending.id)) { answered.add(s.pending.id); W1.page.send({ t: 'answer', sessionId: continued, requestId: s.pending.id, decision: 'si' }); }
      return ['idle', 'finished'].includes(s?.state);
    }, 180000), `continued on W1 with a handover: ${c.error ?? W1.page.sessions[continued]?.state} (${answered.size} permissions answered)`);
  }

  // the master again: W1 rejoins, and what it continued is its own, mirrored on the master in the master's room
  await M.boot();
  check(await until(() => helperOf('W1')?.connected && helperOf('W2')?.connected, 40000), 'the master opened again: both workers rejoin by themselves');
  if (!NO_CLAUDE) check(await until(() => M.page.sessions[continued]?.machine?.name === 'W1' && M.page.sessions[continued]?.roomId === roomM, 20000), `the continued conversation is W1's, in the master's room: ${JSON.stringify(M.page.sessions[continued]?.machine)}`);

  // the master killed (no word): «unreachable»; back, rejoined
  await M.stop('SIGKILL');
  check(await until(() => W1.page.helpers?.worker?.reason === 'unreachable', 30000), `the master killed: W1 shows «unreachable» (${W1.page.helpers?.worker?.reason})`);
  await M.boot();
  check(await until(() => helperOf('W1')?.connected, 40000), 'back: W1 rejoins');

  // «Stop working for it» from W1's relayed screen: removed on the master, its seat gone on W1
  const screen = await page(W1);
  await until(() => screen.you, 10000);
  screen.send({ t: 'seatLeave' });
  check(await until(() => !helperOf('W1') && W1.page.helpers && !W1.page.helpers.worker, 15000), 'W1 stopped working for the master: gone from its list, and on its own again');
  check(!JSON.parse(readFileSync(path.join(W1.DATA, 'helper.json'), 'utf8')).seat, 'its seat deleted on W1');
  // and paired again, from scratch: it works as the first time
  W1.page.send({ t: 'seatOpen', on: true });
  await until(() => W1.page.helpers?.offer, 5000);
  W1.page.takeover = null;
  const again = M.page.ask({ t: 'seatConnect', host: '127.0.0.1', port: PORTS.w1pair });
  await until(() => W1.page.takeover, 10000);
  W1.page.send({ t: 'takeoverAnswer', id: W1.page.takeover.id, accept: true });
  check(!(await again).error && await until(() => helperOf('W1')?.connected, 30000), 'W1 paired again after leaving: connected');
  M.page.send({ t: 'helperRemove', id: helperOf('W1').id });
  await until(() => !helperOf('W1'), 10000);
  // the seat keys live in this Mac's keychain (accounts seats.<id> and seat.<id>): W2 removed too, so none is left
  const w2 = helperOf('W2')?.id;
  check(!!w2 && !JSON.stringify(JSON.parse(readFileSync(path.join(M.DATA, 'helpers', 'helpers.json'), 'utf8'))).includes('psk') && !readFileSync(path.join(W2.DATA, 'helper.json'), 'utf8').includes('psk'), 'no seat key in either JSON file (they are in the keychain)');
  M.page.send({ t: 'helperRemove', id: w2 });
  check(await until(() => !helperOf('W2') && W2.page.helpers && !W2.page.helpers.worker, 15000), 'W2 removed: on its own again');
  if (process.platform === 'darwin') {
    await sleep(1000);
    const left = execFileSync('security', ['dump-keychain'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20 }).split('\n').filter(l => /"acct"<blob>="seats?\./.test(l) && l.includes(w2));
    check(!left.length, `W2's seat keys erased from the keychain on both sides (${left.length} left)`);
  }
} catch (e) { console.error(e); failures++; }
finally {
  await Promise.all([M.stop(), W1.stop(), W2.stop()]).catch(() => {});
  await sleep(1000);
  for (const d of [M.DATA, W1.DATA, W2.DATA, work]) try { rmSync(d, { recursive: true, force: true }); } catch {}
}
if (failures) for (const s of [M, W1, W2]) console.log(`\n${s.name} output:\n${s.out}`);
console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
