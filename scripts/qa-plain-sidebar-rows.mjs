// The plain client's sidebar with a busy shelter's data, the same every run, to compare its rows before and after a
// change: the built client in `dist` (any build, an older one too) served as is, and a stand-in server behind a routed
// WebSocket (no server, no Claude) whose welcome brings three repo rooms with tasks: holograms, waiting, working and
// failed conversations, ⏰ ✉ ⚑ marks, visitors, ±changes and the PRs' rollups (git.prsBoard). Rooms section, 1400×900.
// Usage: node scripts/qa-plain-sidebar-rows.mjs [dist folder] [screenshot.png]   (defaults: web/dist, _capturas/plain-sidebar-rows.png)
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
const ROOT = path.resolve(import.meta.dirname, '..');
const [dist = path.join(ROOT, 'web/dist'), out = '_capturas/plain-sidebar-rows.png'] = process.argv.slice(2);
mkdirSync(path.dirname(out), { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' };
const http = createServer((req, res) => {
  const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!f.startsWith(dist) || !existsSync(f) || statSync(f).isDirectory()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }).end(readFileSync(f));
}).listen(0, '127.0.0.1');
await new Promise(r => http.once('listening', r));
const base = `http://127.0.0.1:${http.address().port}`;

const now = Date.now(), H = 3600e3;
const wt = (room, name, branch, changes = 0) => ({ path: `/r/${room}/.claude/worktrees/${name}`, branch, main: false, changes, advanced: 0 });
const repo = (room, wts) => ({ path: `/r/${room}`, exists: true, isGit: true, changes: 0, type: 'node', worktrees: [{ path: `/r/${room}`, branch: 'main', main: true, changes: 2, advanced: 0 }, ...wts] });
const rooms = [['fever2', 'backend'], ['feverzoneclient', 'frontend'], ['b2b-spots', 'backend'], ['partners', 'critical'], ['webclient3', 'frontend']]
  .map(([id, area], i) => ({ id, name: id, type: 'repo', area, path: `/r/${id}`, floor: 3 + i, side: 'left', orden: 0, variant: 'web' }));
const repos = {
  fever2: repo('fever2', [wt('fever2', 'B2BI-16709', 'B2BI-16709-multiday', 3), wt('fever2', 'B2BI-16772', 'B2BI-16772-fix'), wt('fever2', 'B2BI-16864', 'B2BI-16864-x', 12), wt('fever2', 'MUSIC-977', 'MUSIC-977-v')]),
  feverzoneclient: repo('feverzoneclient', [wt('feverzoneclient', 'B2BI-16924', 'B2BI-16924-ph'), wt('feverzoneclient', 'B2BI-16925', 'B2BI-16925-ph', 5), wt('feverzoneclient', 'MUSIC-1068', 'MUSIC-1068-r')]),
  'b2b-spots': repo('b2b-spots', [wt('b2b-spots', 'MUSIC-1011', 'MUSIC-1011-a', 1), wt('b2b-spots', 'MUSIC-1020', 'MUSIC-1020-b', 3)]),
  partners: repo('partners', []), webclient3: repo('webclient3', []),
};
const session = (id, roomId, cwd, extra = {}) => ({ id, roomId, cwd, claudeId: 'c-' + id, state: 'idle', unread: false, title: '', pendingCount: 0, helpers: [], tools: 0, turns: 0, created: now - H, updated: now - H, ...extra });
const sessions = [
  session('s1', 'fever2', '/r/fever2/.claude/worktrees/B2BI-16864', { state: 'working' }),
  session('s2', 'feverzoneclient', '/r/feverzoneclient/.claude/worktrees/B2BI-16925', { state: 'waiting', pendingCount: 1 }),
  session('s3', 'b2b-spots', '/r/b2b-spots/.claude/worktrees/MUSIC-1020', { state: 'error' }),
  session('s4', 'b2b-spots', '/r/b2b-spots', { unread: true }),
  session('s5', 'fever2', '/r/fever2/.claude/worktrees/MUSIC-977', { state: 'idle', queued: ['a', 'b'] }),
];
const pr = (n, branch, repoName, state, extra = {}) => ({ number: n, title: 'PR ' + n, url: `https://github.com/org/${repoName}/pull/${n}`, repo: 'org/' + repoName, branch, state, updated: now, ...extra });
const prs = [
  pr(1, 'B2BI-16709-multiday', 'fever2', 'merged'), pr(2, 'B2BI-16709-multiday', 'fever2', 'merged'),
  pr(3, 'B2BI-16864-x', 'fever2', 'open', { checks: 'FAILURE' }), pr(4, 'MUSIC-977-v', 'fever2', 'open', { review: 'REVIEW_REQUIRED' }),
  pr(5, 'B2BI-16924-ph', 'feverzoneclient', 'open', { review: 'APPROVED' }), pr(6, 'MUSIC-1068-r', 'feverzoneclient', 'open', { review: 'REVIEW_REQUIRED' }),
  pr(7, 'MUSIC-1011-a', 'b2b-spots', 'merged'),
];
const scheduled = [{ id: 'q1', created: now, when: now + 20 * H, requested: '', message: 'x', origin: { roomId: 'gate' }, target: { type: 'room', room: 'fever2', key: 'B2BI-16772' } },
  { id: 'q2', created: now, when: now + 30 * H, requested: '', message: 'x', origin: { roomId: 'gate' }, target: { type: 'room', room: 'b2b-spots' } }];
const state = { version: 1, created: now, name: 'QA', doneWelcome: true, supervisor: { character: 'Engineer', name: 'QA', accessories: [] }, reposRoot: '/r', sessionLimit: 8, language: 'en', rooms, dwellers: [],
  jugador: { scrap: 0, inventario: {}, outfit: [], tienda: [], records: {}, achievements: [], finishedTasks: 0, toolsCalls: 0, cultivos: [] }, integrations: {}, viewsNotifications: [],
  settings: { view: 'plain', comRoomOrder: ['fever2', 'feverzoneclient', 'b2b-spots'], flaggedConversations: ['c-s3'] } };

const b = await chromium.launch();
try {
  const pg = await b.newPage({ viewport: { width: 1400, height: 900 } });
  pg.on('pageerror', e => console.log('page error:', e.message));
  await pg.addInitScript(() => { localStorage.setItem('shelter.language', 'en'); localStorage.setItem('shelter.plain.view', JSON.stringify({ section: 'rooms', sectionRoom: { rooms: 'fever2' }, rooms: {} })); });
  await pg.routeWebSocket(/\/ws/, ws => {
    ws.onMessage(raw => {
      const m = JSON.parse(String(raw));
      if (m.t === 'hello') {
        ws.send(JSON.stringify({ t: 'welcome', claudeOk: true, versionClaude: '2', state, sessions, repos }));
        ws.send(JSON.stringify({ t: 'scheduled', list: scheduled }));
        ws.send(JSON.stringify({ t: 'visitors', visitors: [{ roomId: 'feverzoneclient' }, { roomId: 'b2b-spots' }] }));
      } else if (m.request) ws.send(JSON.stringify({ t: 'response', request: m.request, data: m.name === 'git.prsBoard' ? { prs } : {} }));
    });
  });
  await pg.goto(`${base}/plain.html`, { waitUntil: 'load' });
  await pg.waitForSelector('[data-testid="plain-sidebar"] .plain-task', { timeout: 20000 });
  await pg.evaluate(() => window.__client?.action('git.prsBoard')); await new Promise(r => setTimeout(r, 1500));
  await pg.mouse.move(700, 450);
  await pg.locator('[data-testid="plain-sidebar"]').screenshot({ path: out });
  console.log('->', out);
} finally { await b.close(); http.close(); }
