// QA of the client keyed by place (web/src/ui/copies.ts: `room:<id>` / `wt:<path>`), in the game page with its own
// server and Playwright, no Claude sessions. Intercoms saved by dweller before the switch (`shelter.intercoms`: two
// dwellers' windows with a draft and a closed conversation to resume, a hologram's, one of a dweller no longer in the
// shelter) come back by place on the welcome (web/src/migrateStorage.ts: intercomsByPlace), the draft in its tab, and stay
// so after a reload; the deleted dweller's goes. A room with no dweller (a repo room whose dweller was deleted while the
// game was closed) gets its conversation's intercom window and COM chip, and talking to it opens it with the room's name
// and no portrait.
// Needs the built client (npx vite build). Usage: node scripts/qa-client-by-place.mjs [screenshots-folder]   (SHELTER_PUERTO_QA, 3797)
import { chromium } from 'playwright';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withToken } from './token.mjs';
const ROOT = path.resolve(import.meta.dirname, '..');
const [dir = '_capturas'] = process.argv.slice(2); mkdirSync(dir, { recursive: true });
const PORT = Number(process.env.SHELTER_PUERTO_QA || 3797);
const DATA = mkdtempSync(path.join(os.tmpdir(), 'ws-by-place-')); process.env.SHELTER_DATOS = DATA;
// a repo room's folder inside its own repos root
const ROOTS = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'ws-by-place-repos-'))), REPO = path.join(ROOTS, 'qa'); mkdirSync(REPO);
execFileSync('git', ['-C', REPO, 'init', '-q', '-b', 'main']);
let failures = 0;
const check = (ok, text) => { console.log((ok ? 'OK   ' : 'FAIL ') + text); if (!ok) failures++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let server;
async function boot(leave = false) {
  server = spawn(process.execPath, ['--import', 'tsx', 'server/main.ts'], { cwd: ROOT, env: { ...process.env, SHELTER_DATOS: DATA, SHELTER_PUERTO: String(PORT), ...leave ? { SHELTER_SALIR_SIN_CLIENTES: '1' } : {} }, stdio: 'ignore' });
  for (let i = 0; i < 240 && !(await fetch(`http://127.0.0.1:${PORT}/salud`).then(() => true, () => false)); i++) await sleep(250);
}
const stop = async () => { server.kill('SIGTERM'); await new Promise(r => server.on('exit', r)); };

// a first start writes the shelter; with the game closed, a repo room is added whose dweller is gone
await boot(); await stop();
const f = path.join(DATA, 'shelter.json'), e = JSON.parse(readFileSync(f, 'utf8'));
e.doneWelcome = true; e.reposRoot = ROOTS; e.settings = { ...e.settings, trustedFolders: [ROOTS] };
e.rooms.push({ id: 'qa', type: 'repo', name: 'qa', path: REPO, floor: 1, side: 'left', orden: 9, variant: 'workshop' });
writeFileSync(f, JSON.stringify(e));
const bridge = e.dwellers.find(h => h.roomId === 'bridge').id, vault = e.dwellers.find(h => h.roomId === 'vault').id;
const resume = { claudeId: 'qa-old', title: 'QA old conversation', modified: 1, cwd: '/tmp' };
// what the page had saved before it was keyed by place
const saved = [
  { dwellerId: bridge, maximized: false, known: [], active: 0, tabs: [{ view: { type: 'new' }, draft: 'QA draft for the bridge' }, { view: { type: 'new', resume }, memory: resume }] },
  { dwellerId: vault, maximized: false, known: [], active: 0, tabs: [{ view: { type: 'new' }, draft: 'QA vault note' }] },
  { dwellerId: 'holo:/tmp/qa-gone-worktree', maximized: false, known: [], active: 0, tabs: [{ view: { type: 'new' }, draft: 'QA hologram note' }] },
  { dwellerId: 'qa-gone-dweller', maximized: false, known: [], active: 0, tabs: [{ view: { type: 'new' }, draft: 'QA lost with its dweller' }] },
];
await boot(true);
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const pg = await b.newPage({ viewport: { width: 1600, height: 1000 } });
  pg.on('pageerror', e => { if (!/\.glb/.test(e.message)) check(false, 'page error: ' + e.message); });
  await pg.addInitScript(l => { if (!sessionStorage.getItem('qa.seeded')) { sessionStorage.setItem('qa.seeded', '1'); localStorage.setItem('shelter.language', 'en'); localStorage.setItem('shelter.intercoms', JSON.stringify(l)); } }, saved);
  await pg.goto(withToken(`http://127.0.0.1:${PORT}`), { waitUntil: 'load' });
  await pg.waitForFunction(() => typeof window.__ready === 'function' && window.__live?.get().state, null, { timeout: 60000 });
  await pg.evaluate(() => window.__ready());
  await sleep(1500);
  const windows = () => pg.evaluate(() => window.__intercoms.get().list.map(v => ({ place: v.place, drafts: v.tabs.map(p => p.draft ?? p.view.resume?.claudeId ?? p.view.type) })));
  const w = await windows();
  console.log(JSON.stringify(w));
  check(w.some(v => v.place === 'room:bridge' && v.drafts.join() === 'QA draft for the bridge,qa-old'), 'the Bridge dweller\'s window is the Bridge\'s main copy, with its draft and the conversation to resume');
  check(w.some(v => v.place === 'room:vault' && v.drafts.join() === 'QA vault note'), 'the Vault dweller\'s, the Vault\'s');
  check(w.some(v => v.place === 'wt:/tmp/qa-gone-worktree' && v.drafts.join() === 'QA hologram note'), 'a hologram\'s, its worktree\'s');
  check(!w.some(v => v.drafts.includes('QA lost with its dweller')), 'a dweller no longer in the shelter: its window goes');
  await sleep(600);
  const stored = await pg.evaluate(() => JSON.parse(localStorage.getItem('shelter.intercoms') || '[]'));
  check(stored.length === 3 && stored.every(v => v.place && !('dwellerId' in v)), 'the page saves them by place: ' + stored.map(v => v.place).join(', '));
  // talking to the Bridge: its intercom, on the tab with the draft
  await pg.evaluate(() => window.dispatchEvent(new CustomEvent('shelter:go', { detail: { roomId: 'bridge', place: 'room:bridge', talk: true } })));
  await pg.waitForSelector('.console', { timeout: 30000 }).catch(() => {});
  const draft = await pg.evaluate(() => [...document.querySelectorAll('.console textarea')].map(x => x.value).join('|'));
  check(draft.includes('QA draft for the bridge'), 'its intercom opens with the draft in its composer');
  await pg.screenshot({ path: `${dir}/by-place-bridge.png` });
  // after a reload, the same
  await pg.reload({ waitUntil: 'load' });
  await pg.waitForFunction(() => window.__live?.get().state, null, { timeout: 60000 });
  await sleep(1500);
  const again = await windows();
  check(JSON.stringify(again.map(v => v.place).sort()) === JSON.stringify(['room:bridge', 'room:vault', 'wt:/tmp/qa-gone-worktree']) && again.find(v => v.place === 'room:bridge')?.drafts.includes('QA draft for the bridge'), 'after a reload, the same windows by place and the draft');
  // a room with no dweller: its conversation gets a window, and talking to it opens it by the room's name
  await pg.evaluate(() => { window.__game.set({ talkingWith: null }); const now = Date.now(); window.__live.set(x => ({ sessions: { ...x.sessions, qa_cal: { id: 'qa_cal', claudeId: 'qa_calc', roomId: 'qa', cwd: '/tmp', state: 'finished', activity: null, unread: true, title: 'QA calendar work', pending: 0, helpers: [], tools: 0, turns: 1, created: now, updated: now } } })); });
  await sleep(800);
  check(await pg.evaluate(() => window.__intercoms.get().list.some(v => v.place === 'room:qa' && v.tabs.some(p => p.view.sessionId === 'qa_cal'))), 'a room with no dweller gets its conversation\'s intercom window');
  check(await pg.evaluate(() => window.__game.get().dwellers.every(h => h.room !== 'qa')), '(the qa room has no dweller)');
  check(await pg.locator('.bar-row.com > [data-room="qa"]').count() === 1, 'and its COM chip on the bar');
  await pg.evaluate(() => window.dispatchEvent(new CustomEvent('shelter:go', { detail: { roomId: 'qa', place: 'room:qa', talk: true } })));
  await sleep(1500);
  const label = await pg.evaluate(() => document.querySelector('.console .console-label')?.textContent ?? '');
  const room = await pg.evaluate(() => window.__live.get().state.rooms.find(r => r.id === 'qa').name);
  check(label.includes(room) && await pg.evaluate(() => window.__game.get().talkingWith) === 'room:qa', `talking to it opens its intercom by the room's name: «${label}»`);
  check(!(await pg.$('.console .portrait-crt canvas')), 'with no portrait');
  await pg.screenshot({ path: `${dir}/by-place-no-dweller.png` });
} finally { await b.close(); try { await stop(); } catch {} }
console.log(failures ? `${failures} failed` : 'all OK', DATA);
process.exit(failures ? 1 : 0);
