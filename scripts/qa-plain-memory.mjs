// Memory and CPU of the game window against the plain client (web/plain.html), each in its own Electron window on the
// same empty test shelter, idle: after a warm-up, samples every Electron process (ps, as Activity Monitor) for the given
// time and prints, per process type, average and peak RSS and average CPU. With --plan <file>, appends the table to it.
// The game's welcome is marked done first (over CDP, then disconnected) so both windows show the same idle shelter.
// Needs the built client (npx vite build) and Electron. Usage:
//   node scripts/qa-plain-memory.mjs [--seconds 60] [--warmup 20] [--plan <file.md>]   (SHELTER_PUERTO_QA, 3796)
import { chromium } from 'playwright';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, appendFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withToken } from './token.mjs';
const ROOT = path.resolve(import.meta.dirname, '..');
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const SECONDS = Number(arg('seconds', 60)), WARMUP = Number(arg('warmup', 20)), PLAN = arg('plan');
const PORT = Number(process.env.SHELTER_PUERTO_QA || 3796);
const ELECTRON = path.join(ROOT, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron');
if (!existsSync(ELECTRON)) { console.error('No Electron at ' + ELECTRON); process.exit(1); }
if (!existsSync(path.join(ROOT, 'dist/web/plain.html'))) console.warn('dist/web/plain.html is missing: /plain.html will serve the game page');
// a locked or sleeping screen stops rendering in every window: the game would look idle for free
const idle = Number(/"HIDIdleTime" = (\d+)/.exec(execFileSync('ioreg', ['-c', 'IOHIDSystem'], { encoding: 'utf8' }))?.[1] ?? 0) / 1e9;
if (idle > 120) console.warn(`The Mac has had no input for ${Math.round(idle / 60)} min: with the screen locked or asleep, CPU and GPU numbers are not valid`);
const DATA = mkdtempSync(path.join(os.tmpdir(), 'ws-plain-mem-')); process.env.SHELTER_DATOS = DATA;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const up = () => fetch(`http://127.0.0.1:${PORT}/salud`).then(() => true, () => false);
const server = spawn(process.execPath, ['--import', 'tsx', 'server/main.ts'], { cwd: ROOT, env: { ...process.env, SHELTER_DATOS: DATA, SHELTER_PUERTO: String(PORT) }, stdio: 'ignore' });
const apps = new Set();
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { for (const a of apps) a.kill('SIGKILL'); server.kill(); process.exit(1); });
for (let i = 0; i < 120 && !(await up()); i++) await sleep(250);

// every process under `root` (Electron's helpers are its children), with its type from --type= (none: main)
function snapshot(root) {
  const rows = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,rss=,%cpu=,command='], { encoding: 'utf8' }).trim().split('\n').map(l => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+([\d.]+)\s+(.*)$/.exec(l);
    return m && { pid: +m[1], ppid: +m[2], rss: +m[3] / 1024, cpu: +m[4], type: /--type=([\w-]+)/.exec(m[5])?.[1] ?? 'main', util: /--utility-sub-type=([\w.]+)/.exec(m[5])?.[1] };
  }).filter(Boolean);
  const tree = new Set([root]);
  for (let grew = true; grew;) { grew = false; for (const r of rows) if (!tree.has(r.pid) && tree.has(r.ppid)) { tree.add(r.pid); grew = true; } }
  return rows.filter(r => tree.has(r.pid)).map(r => ({ ...r, type: r.type === 'utility' && r.util ? 'utility ' + r.util.split('.').pop() : r.type }));
}

// each window with its own CDP port and Electron profile (the real app's userData and HTTP cache are not touched)
async function measure(label, url, CDP) {
  const app = spawn(ELECTRON, ['electron/main.cjs', '--user-data-dir=' + path.join(DATA, 'electron-' + label)], { cwd: ROOT, env: { ...process.env, SHELTER_URL: withToken(url), SHELTER_CDP: String(CDP), SHELTER_DEV: '1' }, stdio: 'ignore' });
  apps.add(app);
  try {
    let b;
    for (let i = 0; i < 60 && !b; i++) { b = await chromium.connectOverCDP(`http://127.0.0.1:${CDP}`).catch(() => null); if (!b) await sleep(500); }
    if (!b) throw new Error('no CDP from Electron');
    let pg; for (let i = 0; i < 60 && !(pg = b.contexts()[0]?.pages().find(p => p.url().startsWith('http'))); i++) await sleep(500);
    await pg.waitForLoadState('load');
    // same idle state in both: welcome done, no panel open (the game's own globals; the plain page has none)
    await pg.evaluate(async () => { if (typeof window.__ready !== 'function') return; await window.__ready(); await window.__client.action('save', { patch: { doneWelcome: true } }); window.__game.set({ panel: null, panelData: null }); }).catch(() => {});
    await b.close();   // over CDP: disconnects, the window stays
    console.log(`${label}: warm-up ${WARMUP} s, then ${SECONDS} s of samples`);
    await sleep(WARMUP * 1000);
    const byType = new Map();
    for (let t = 0; t < SECONDS; t += 2) {
      const sums = new Map();
      for (const r of snapshot(app.pid)) { const s = sums.get(r.type) ?? { rss: 0, cpu: 0, n: 0 }; s.rss += r.rss; s.cpu += r.cpu; s.n++; sums.set(r.type, s); }
      for (const [k, s] of sums) { const a = byType.get(k) ?? []; a.push(s); byType.set(k, a); }
      await sleep(2000);
    }
    return [...byType].map(([type, xs]) => ({ type, n: Math.max(...xs.map(x => x.n)), rss: xs.reduce((a, x) => a + x.rss, 0) / xs.length, peak: Math.max(...xs.map(x => x.rss)), cpu: xs.reduce((a, x) => a + x.cpu, 0) / xs.length }))
      .sort((a, b) => b.rss - a.rss);
  } finally {
    // SIGTERM may stop at the window's «close?» question: then SIGKILL, so the next window is measured alone
    const gone = async () => { for (let i = 0; i < 40 && app.exitCode === null && app.signalCode === null; i++) await sleep(250); return app.exitCode !== null || app.signalCode !== null; };
    app.kill('SIGTERM');
    if (!(await gone())) { app.kill('SIGKILL'); await gone(); }
  }
}

const table = (label, rows) => [`**${label}**`, '', '| Process | n | RSS avg (MB) | RSS peak (MB) | CPU avg (%) |', '|---|---|---|---|---|',
  ...rows.map(r => `| ${r.type} | ${r.n} | ${r.rss.toFixed(0)} | ${r.peak.toFixed(0)} | ${r.cpu.toFixed(1)} |`),
  `| **total** | ${rows.reduce((a, r) => a + r.n, 0)} | ${rows.reduce((a, r) => a + r.rss, 0).toFixed(0)} | | ${rows.reduce((a, r) => a + r.cpu, 0).toFixed(1)} |`, ''].join('\n');
let out;
try {
  const game = await measure('game', `http://127.0.0.1:${PORT}/`, PORT + 1000);
  const plain = await measure('plain', `http://127.0.0.1:${PORT}/plain.html`, PORT + 1001);
  const when = new Date().toLocaleString('sv-SE').slice(0, 16);   // local time, YYYY-MM-DD HH:MM
  out = [`### Memory comparison, ${when}${idle > 120 ? ' — screen possibly locked, CPU and GPU not valid' : ''} (scripts/qa-plain-memory.mjs, ${SECONDS} s after ${WARMUP} s warm-up, empty test shelter, idle, ${os.cpus()[0].model})`, '',
    table('Game window', game), table('Plain window', plain)].join('\n');
  console.log('\n' + out);
} finally { server.kill(); }
if (PLAN && out) { appendFileSync(PLAN, '\n' + out); console.log('-> ' + PLAN); }
