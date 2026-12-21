// QA of plain by place (web/src/plain/, web/src/ui/copies.ts: talkerPlace): a room with no dweller (its dweller deleted
// while the game was closed) and its worktree open their docked conversations, the worktree's rail has Merge and clean
// and Discard, the room's lastSession is in its recent list after a restart (not a visitor), and no dweller's name shows
// anywhere in plain (text, titles, aria-labels): Board, rooms, tasks' rails, Review, ⌘K and the sidebar. Own server on a
// test shelter, no Claude turns.
// Needs the built client (npx vite build). Usage: node scripts/qa-places-seams.mjs [screenshots-folder]   (SHELTER_PUERTO_QA, 3883)
import { chromium } from 'playwright';
import { withToken } from './token.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const ROOT = path.resolve(import.meta.dirname, '..');
const [SHOTS = '_capturas'] = process.argv.slice(2);
mkdirSync(SHOTS, { recursive: true });
const PORT = Number(process.env.SHELTER_PUERTO_QA || 3883);
const DATA = mkdtempSync(path.join(os.tmpdir(), 'ws-seams-')); process.env.SHELTER_DATOS = DATA;
const REPOS = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'ws-seams-repos-')));
const CLAUDE = mkdtempSync(path.join(os.tmpdir(), 'ws-seams-claude-'));
const git = (repo, ...a) => execFileSync('git', ['-c', 'user.name=qa', '-c', 'user.email=qa@example.com', ...a], { cwd: path.join(REPOS, repo) });
for (const n of ['qa-alpha', 'qa-beta']) { mkdirSync(path.join(REPOS, n)); git(n, 'init', '-q', '-b', 'main'); git(n, 'commit', '-q', '--allow-empty', '-m', 'qa'); }
const WT_A = path.join(REPOS, 'qa-alpha', '.claude', 'worktrees', 'QA-2'), WT_B = path.join(REPOS, 'qa-beta', '.claude', 'worktrees', 'QB-7');
git('qa-alpha', 'worktree', 'add', '-q', '-b', 'QA-2-copy', WT_A); git('qa-beta', 'worktree', 'add', '-q', '-b', 'QB-7-copy', WT_B);
// the room's last conversation, written just now (a visitor unless the shelter owns it)
const LAST = '7a1c2a54-0b7e-4c1e-9d3a-2f5b8e7a9c11';
{
  const cwd = path.join(REPOS, 'qa-alpha'), folder = path.join(CLAUDE, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-')); mkdirSync(folder, { recursive: true });
  const at = new Date().toISOString(), base = { sessionId: LAST, cwd, gitBranch: 'main', version: '2.0.0', isSidechain: false, userType: 'external' };
  writeFileSync(path.join(folder, LAST + '.jsonl'), [
    { ...base, type: 'user', uuid: 'a1', parentUuid: null, timestamp: at, message: { role: 'user', content: 'QA last conversation of the room' } },
    { ...base, type: 'assistant', uuid: 'a2', parentUuid: 'a1', timestamp: at, message: { role: 'assistant', model: 'x', content: [{ type: 'text', text: 'ok' }] } },
  ].map(x => JSON.stringify(x)).join('\n') + '\n');
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const up = () => fetch(`http://127.0.0.1:${PORT}/salud`).then(() => true, () => false);
let srv;
const start = async () => {
  srv = spawn(process.execPath, ['--import', 'tsx', 'server/main.ts'], { cwd: ROOT, env: { ...process.env, CLAUDE_CONFIG_DIR: CLAUDE, SHELTER_DATOS: DATA, SHELTER_PUERTO: String(PORT) }, stdio: 'ignore' });
  for (let i = 0; i < 240 && !(await up()); i++) await sleep(250);
};
const stop = async () => { srv.kill('SIGTERM'); for (let i = 0; i < 80 && (await up()); i++) await sleep(250); };
let failures = 0;
const check = (ok, text) => { console.log((ok ? 'OK   ' : 'FAIL  ') + text); if (!ok) failures++; };
const note = text => console.log('NOTE ' + text);
const id = s => `[data-testid="${s}"]`;
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  await start();
  let pg = await b.newPage();
  await pg.goto(withToken(`http://127.0.0.1:${PORT}/plain.html`), { waitUntil: 'load' });
  await pg.waitForFunction(() => !!window.__live?.get().state, null, { timeout: 60000 });
  await pg.evaluate(root => window.__client.action('save', { patch: { doneWelcome: true, reposRoot: root } }), REPOS);
  await pg.waitForFunction(() => (window.__live.get().state.rooms ?? []).filter(r => r.type === 'repo').length >= 2, null, { timeout: 60000 });
  await sleep(1500);
  await pg.close(); await stop();
  // the shelter on disk: qa-beta's and Review's dwellers deleted, both worktrees given their room
  const f = path.join(DATA, 'shelter.json'), e = JSON.parse(readFileSync(f, 'utf8'));
  const alpha = e.rooms.find(r => r.path === path.join(REPOS, 'qa-alpha')), beta = e.rooms.find(r => r.path === path.join(REPOS, 'qa-beta'));
  const review = e.rooms.find(r => r.type === 'review' || r.id === 'review');
  const names = e.dwellers.map(h => h.name);
  note(`rooms: alpha=${alpha?.id} beta=${beta?.id} review=${review?.id}; dwellers ${e.dwellers.map(h => `${h.name}@${h.roomId}`).join(', ')}`);
  e.dwellers = e.dwellers.filter(h => h.roomId !== beta.id && h.roomId !== review?.id);
  e.settings.worktreeRoom = { [WT_A]: alpha.id, [WT_B]: beta.id };
  alpha.lastSession = LAST;
  writeFileSync(f, JSON.stringify(e));
  await start();
  pg = await b.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = []; pg.on('pageerror', x => errors.push(x.message));
  await pg.addInitScript(() => { try { localStorage.setItem('shelter.language', 'en'); } catch {} });
  await pg.goto(withToken(`http://127.0.0.1:${PORT}/plain.html`), { waitUntil: 'load' });
  check(await pg.waitForSelector(id('plain-board'), { timeout: 60000 }).then(() => true, () => false), 'plain opens on the board after the restart');
  // its worktree with its room (the room comes with a later repos read than the worktree itself)
  await pg.waitForFunction(([b, p]) => !!window.__live.get().repos[b]?.worktrees?.find(w => w.path === p)?.room, [beta.id, WT_B], { timeout: 60000 }).catch(() => {});
  const wB = await pg.evaluate(([b, p]) => window.__live.get().repos[b]?.worktrees?.find(w => w.path === p), [beta.id, WT_B]);
  note('beta worktrees: ' + JSON.stringify(await pg.evaluate(b => window.__live.get().repos[b]?.worktrees, beta.id)) + ' WT_B=' + WT_B);
  check(wB?.room === beta.id, `qa-beta's worktree kept in its room with no dweller: ${JSON.stringify({ room: wB?.room, author: wB?.author })}`);
  await sleep(1500);
  const leaks = async where => {
    const text = await pg.evaluate(() => document.body.innerText + ' ' + [...document.querySelectorAll('[title],[aria-label]')].map(x => (x.getAttribute('title') ?? '') + ' ' + (x.getAttribute('aria-label') ?? '')).join(' '));
    const found = names.filter(n => new RegExp(`\\b${n}\\b`).test(text));
    const spots = found.length ? await pg.evaluate(ns => {
      const out = [];
      for (const el of document.querySelectorAll('body *')) {
        const own = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('');
        for (const n of ns) {
          const re = new RegExp(`\\b${n}\\b`);
          const at = re.test(own) ? 'text' : ['title', 'aria-label'].find(a => re.test(el.getAttribute(a) ?? ''));
          if (at) out.push(`${n} in <${el.tagName.toLowerCase()} class="${el.className}"${el.dataset.testid ? ' testid=' + el.dataset.testid : ''}> ${at}: ${(at === 'text' ? own : el.getAttribute(at)).slice(0, 80)}`);
        }
      }
      return out;
    }, found) : [];
    check(!found.length, `${where}: no dweller name` + (found.length ? ` — shows ${found.join(', ')}\n      ` + spots.join('\n      ') : ''));
  };
  // Board
  check(!!(await pg.$(`${id('plain-board')} ${id('plain-room-' + beta.id)}`)), 'Board: qa-beta (no dweller) has its card');
  const taskB = await pg.$$eval('[data-testid^="plain-board-task-"]', (l, k) => l.filter(x => x.textContent.includes(k)).map(x => x.dataset.testid), 'QB-7');
  check(taskB.length === 1, `Board: qa-beta's worktree QB-7 on its card: ${taskB}`);
  await pg.screenshot({ path: path.join(SHOTS, 'seams-board.png') });
  await leaks('Board');
  // the dweller-less room's main copy
  await pg.click(`${id('plain-board')} ${id('plain-room-' + beta.id)}`); await sleep(1200);
  const convoB = !!(await pg.$(id('plain-convo')));
  const nobody = await pg.getByText('Nobody to talk to in this room').count();
  check(convoB, `qa-beta's main copy opens its docked conversation${nobody ? ' — shows «Nobody to talk to in this room»' : ''}`);
  await pg.screenshot({ path: path.join(SHOTS, 'seams-room-no-dweller.png') });
  await leaks('qa-beta main copy');
  // its worktree (author gone)
  await pg.click(id('plain-tab-board')); await sleep(800);
  await pg.click(id(taskB[0])); await sleep(1500);
  check(!!(await pg.$(id('plain-convo'))), 'qa-beta\'s orphan worktree opens its docked conversation');
  const rail = { changes: !!(await pg.$(id('plain-rail-changes'))), terminal: !!(await pg.$(id('plain-rail-terminal'))), merge: !!(await pg.$(id('plain-rail-merge'))), discard: !!(await pg.$(id('plain-rail-discard'))) };
  check(rail.changes && rail.terminal && rail.merge && rail.discard, `its rail: ${JSON.stringify(rail)}`);
  const who = await pg.$eval('.plain-rail-who', x => x.innerText).catch(() => '');
  note(`its rail's who: ${JSON.stringify(who)}; tab texts: ${JSON.stringify(await pg.$$eval(id('plain-convo-tab'), l => l.map(x => x.innerText)))}`);
  await pg.screenshot({ path: path.join(SHOTS, 'seams-orphan-worktree.png') });
  await leaks('qa-beta task QB-7');
  if (rail.discard) {
    await pg.click(id('plain-rail-discard')); await sleep(1500);
    check(!!(await pg.$(id('plain-rail-discard-confirm'))), 'Discard asks inline on the orphan worktree');
    if (await pg.$(id('plain-rail-discard-no'))) await pg.click(id('plain-rail-discard-no'));
  }
  // qa-alpha: its main copy (has a dweller), its last conversation in «recent» and not a visitor
  await pg.click(id('plain-tab-board')); await sleep(800);
  await pg.click(`${id('plain-board')} ${id('plain-room-' + alpha.id)}`); await sleep(2500);
  check(!!(await pg.$(id('plain-convo'))), 'qa-alpha\'s main copy opens its docked conversation');
  const resumes = await pg.$$eval(id('plain-convo-resume'), l => l.map(x => x.innerText));
  check(resumes.some(x => x.includes('QA last conversation')), `after the restart the room's lastSession is in its recent list to resume: ${JSON.stringify(resumes)}`);
  check(!(await pg.$(id('plain-visitors'))), 'and it is not counted as a visitor');
  await leaks('qa-alpha main copy');
  await pg.screenshot({ path: path.join(SHOTS, 'seams-alpha-main.png') });
  await pg.click(id('plain-tab-board')); await sleep(800);
  const taskA2 = await pg.$$eval('[data-testid^="plain-board-task-"]', (l, k) => l.filter(x => x.textContent.includes(k)).map(x => x.dataset.testid), 'QA-2');
  if (taskA2[0]) { await pg.click(id(taskA2[0])); await sleep(1500); await leaks('qa-alpha task QA-2'); note('QA-2 rail who: ' + JSON.stringify(await pg.$eval('.plain-rail-who', x => x.innerText).catch(() => ''))); }
  // Review (no dweller)
  if (review) {
    await pg.click(id('plain-tab-review')).catch(() => {}); await sleep(1500);
    const r = await pg.$(id('plain-room-' + review.id)); if (r) { await r.click(); await sleep(1500); }
    note(`Review room: convo=${!!(await pg.$(id('plain-convo')))} nobody=${await pg.getByText('Nobody to talk to in this room').count()}`);
    await pg.screenshot({ path: path.join(SHOTS, 'seams-review.png') });
    await leaks('Review section');
  }
  // ⌘K empty and typing
  await pg.keyboard.press('Meta+k'); await sleep(800);
  await leaks('⌘K (empty)');
  await pg.keyboard.type('qa'); await sleep(800);
  await leaks('⌘K «qa»');
  await pg.screenshot({ path: path.join(SHOTS, 'seams-switcher.png') });
  await pg.keyboard.press('Escape');
  // Rooms sidebar
  await pg.click(id('plain-tab-rooms')); await sleep(800); await leaks('Rooms sidebar');
  check(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
} catch (err) { check(false, 'threw: ' + err.message.split('\n')[0]); }
finally { await b.close(); await stop(); }
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
