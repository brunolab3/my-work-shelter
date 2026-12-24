// QA of the plain client (web/plain.html, web/src/plain/): the game stays the default start, the Esc menu's «Plain View»
// opens the plain client and sticks until «Game View»; there it opens on the board (room cards with their worktrees, a
// worktree row opening its task, «Others» unfolding), Rooms shows the sidebar, a repo room
// has only its conversation and its room panel behind its ⋯ (in the header and its sidebar row; no tabs) and Version
// Control its Git client, Settings has the game's Options docked first, then the Vault, the Gate and the Bridge, a room's conversation is
// its main area (start, resume, send, ⌘T/⌘W, a question inline that leaves 1–9 to the shell, the rail's Changes and
// Terminal, the task's PRs tab, the task's Merge and clean and Discard, «go to» a dweller), the sidebar shows a ⏰ mark, ⌘K switches rooms, runs the game's finder and resumes a recent conversation, ⌘F finds in a page,
// Planning is only the Jira board (trophies from ⌘K), the Logistics room is in Rooms, Review is the Review board with the open reviews beside it (a click, Enter or «go to» docks one's conversation next to the board, Esc leaves it alone, «Git» opens Version Control's), the notices stack at the bottom right, R opens the logbook, and no request or module loads Three.js (the
// detector is checked against the game page first, which must load it). Test ids (the shell's contract): plain-board,
// plain-board-task-<id>, plain-board-others, plain-tab-<section>, plain-sidebar, plain-room-<id> (aria-current="page" on the room in front), plain-paneltab-<name>,
// plain-panel-<name>, plain-dots-<room>, plain-switcher, plain-review, plain-review-board, plain-review-list, plain-review-row (data-place), plain-review-dock, plain-review-close, plain-review-git.
// The top bar's two doors whole at 1280 px and squeezed. Also the Esc menu (Options, the hatch) and the game's single keys (F1, M, Tab, N, C, L, G), and the window hooks.
// With Electron's window bridge stood in: a yes/no notice answers the server, a request in the background gives a macOS
// notice and the Dock badge, and the window over its memory limit offers «Reload now»; the running list groups three processes of the same program in one row.
// Own server in an empty test shelter with two empty git repos as its repos root, no Claude sessions. Needs the built
// client (npx vite build). Usage: node scripts/qa-plain.mjs [screenshots-folder]   (SHELTER_PUERTO_QA, 3797)
import { chromium } from 'playwright';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync, rmSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withToken } from './token.mjs';
const ROOT = path.resolve(import.meta.dirname, '..');
const [dir = '_capturas'] = process.argv.slice(2); mkdirSync(dir, { recursive: true });
const PORT = Number(process.env.SHELTER_PUERTO_QA || 3797);
const DATA = mkdtempSync(path.join(os.tmpdir(), 'ws-plain-')); process.env.SHELTER_DATOS = DATA;
const SECTIONS = ['board', 'rooms', 'planning', 'deploy', 'review', 'work', 'settings'];
// two git repos as the shelter's repos root: they become the «Rooms» section's rooms (the default rooms are special ones)
const REPOS = mkdtempSync(path.join(os.tmpdir(), 'ws-plain-repos-'));
for (const n of ['qa-alpha', 'qa-beta']) { mkdirSync(path.join(REPOS, n)); execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: path.join(REPOS, n) }); }
// and a task's worktree of qa-alpha where tasks keep theirs
const COPY = path.join(REPOS, 'qa-alpha', '.claude', 'worktrees', 'QA-1');
const git = (...a) => execFileSync('git', ['-c', 'user.name=qa', '-c', 'user.email=qa@example.com', ...a], { cwd: path.join(REPOS, 'qa-alpha') });
git('commit', '-q', '--allow-empty', '-m', 'qa'); git('worktree', 'add', '-q', '-b', 'QA-1-copy', COPY);
// a past conversation of qa-alpha in the server's own Claude config (CLAUDE_CONFIG_DIR), for ⌘K's «recent» to resume
const CLAUDE = mkdtempSync(path.join(os.tmpdir(), 'ws-plain-claude-')), OLD = '6f1c2a54-0b7e-4c1e-9d3a-2f5b8e7a9c10';
for (const cwd of new Set([path.join(REPOS, 'qa-alpha'), realpathSync(path.join(REPOS, 'qa-alpha'))])) {
  const folder = path.join(CLAUDE, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-')); mkdirSync(folder, { recursive: true });
  const at = new Date(Date.now() - 3600e3).toISOString(), base = { sessionId: OLD, cwd, gitBranch: 'main', version: '2.0.0', isSidechain: false, userType: 'external' };
  writeFileSync(path.join(folder, OLD + '.jsonl'), [
    { ...base, type: 'user', uuid: 'a1', parentUuid: null, timestamp: at, message: { role: 'user', content: 'QA old conversation to resume' } },
    { ...base, type: 'assistant', uuid: 'a2', parentUuid: 'a1', timestamp: at, message: { role: 'assistant', model: 'x', content: [{ type: 'text', text: 'ok' }] } },
  ].map(x => JSON.stringify(x)).join('\n') + '\n');
}
// qa-alpha's compare reviewer, a copy in the Review room's folder: a review's hologram there, as a PR's review's
const REVIEWER = path.join(DATA, 'salas', 'review', 'reviewer-qa-alpha'); mkdirSync(REVIEWER, { recursive: true });
writeFileSync(path.join(DATA, 'compare-reviews.json'), JSON.stringify({ reviewers: { 'qa-alpha': { roomId: 'qa-alpha', folder: REVIEWER, repo: 'qa/qa-alpha' } }, queue: {} }));
// a scheduled message for the Command Bridge a day from now: its ⏰ goes on the bridge's row in the sidebar
writeFileSync(path.join(DATA, 'scheduled-messages.json'), JSON.stringify({ items: [{ id: 'qa-mark', created: Date.now(), when: Date.now() + 86_400_000, requested: '', message: 'QA', origin: { roomId: 'gate' }, target: { type: 'room', room: 'bridge' } }] }));
const up = () => fetch(`http://127.0.0.1:${PORT}/salud`).then(() => true, () => false);
// a server still on the port (an earlier run shutting down, or another QA) would answer for this one: wait, then give up
for (let i = 0; i < 40 && (await up()); i++) await new Promise(r => setTimeout(r, 250));
if (await up()) { console.error(`Port ${PORT} is taken: set SHELTER_PUERTO_QA`); process.exit(1); }
// three processes named like vitest's workers, each listening on a local port: the running list's dev servers group them
const WORKER = "process.title = 'node (vitest ' + process.argv[1] + ')'; require('node:net').createServer().listen(0, '127.0.0.1'); /* room for the title */";
const workers = [1, 2, 3].map(n => spawn(process.execPath, ['-e', WORKER, String(n)], { stdio: 'ignore' }));
const server = spawn(process.execPath, ['--import', 'tsx', 'server/main.ts'], { cwd: ROOT, env: { ...process.env, CLAUDE_CONFIG_DIR: CLAUDE, SHELTER_DATOS: DATA, SHELTER_PUERTO: String(PORT), SHELTER_SALIR_SIN_CLIENTES: '1' }, stdio: 'ignore' });
let failures = 0;
const check = (ok, text) => { console.log((ok ? 'OK   ' : 'FALLO ') + text); if (!ok) failures++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const id = s => `[data-testid="${s}"]`;
for (let i = 0; i < 120 && !(await up()); i++) await sleep(250);
// without Claude Code found at start (a login shell slow under load: sessions.ts, pathClaude) every conversation shows
// «I can't find Claude Code» instead of its start page: said here, not three checks later
check(await fetch(`http://127.0.0.1:${PORT}/salud`).then(r => r.json()).then(x => x.claude, () => false), 'the server finds Claude Code');
// Three.js sets window.__THREE__ when it loads; its bundle carries that name (minifying keeps property strings)
const threeIn = async pg => {
  const hits = [];
  pg.on('response', async r => {
    if (!/javascript/.test(r.headers()['content-type'] ?? '')) return;
    const body = await r.text().catch(() => '');
    if (/\bthree\b/i.test(new URL(r.url()).pathname) || body.includes('__THREE__')) hits.push(new URL(r.url()).pathname);
  });
  return hits;
};
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  // the shelter's setup goes through the plain page (no 3D), so it holds even if the game page fails to load
  const setup = await b.newPage();
  await setup.goto(withToken(`http://127.0.0.1:${PORT}/plain.html`), { waitUntil: 'load' });
  await setup.waitForFunction(() => !!window.__live?.get().state, null, { timeout: 30000 });
  await setup.evaluate(root => window.__client.action('save', { patch: { doneWelcome: true, reposRoot: root } }), REPOS);
  await setup.close();

  // the game page: its own errors (a worktree has no downloaded models, so GLTFLoader gets the page instead of a .glb)
  // are noted, not failed; a step that throws fails its check and the next ones, and the plain checks still run
  const game = await b.newPage();
  const gameErrors = [];
  game.on('pageerror', e => gameErrors.push(e.message));
  const gameThree = await threeIn(game);
  const steps = ['the detector sees Three.js in the game page', 'the default start (/) is still the game', 'the Esc menu has «Plain View»',
    '«Plain View» opens the plain client', 'the choice sticks: / opens the plain client after it', 'the plain client has «Game View»',
    '«Game View» goes back to the game', 'and / opens the game again'];
  let done = 0;
  const step = (ok, detail = '') => check(ok, steps[done++] + (detail ? ': ' + detail : ''));
  try {
    await game.goto(withToken(`http://127.0.0.1:${PORT}/`), { waitUntil: 'load' });
    await game.waitForFunction(() => !!window.__THREE__, null, { timeout: 60000 }).catch(() => {});
    await sleep(500);
    step(gameThree.length > 0, gameThree.join(', '));
    step(await game.evaluate(() => !!window.__game && !document.querySelector('[data-testid="plain-sidebar"]')));
    // Esc menu → «Plain View» takes the same tab to the plain client (the token carries over in sessionStorage); the
    // choice sticks across reloads until «Game View» in the plain client
    const isPlain = () => game.waitForSelector(id('plain-tab-rooms'), { timeout: 30000 }).then(() => true, () => false);
    const isGame = () => game.waitForFunction(() => !!window.__game, null, { timeout: 30000 }).then(() => true, () => false);
    await game.evaluate(() => window.__game.set({ panel: 'menu', panelData: null }));
    const entry = game.getByText('Plain View', { exact: true });
    step(await entry.waitFor({ timeout: 5000 }).then(() => true, () => false));
    await entry.evaluate(el => el.click());   // the 3D page keeps the menu from ever being «stable» for Playwright
    step(await isPlain(), game.url().split('#')[0]);
    await game.goto(withToken(`http://127.0.0.1:${PORT}/`), { waitUntil: 'load' });
    step(await isPlain());
    if (await game.$(id('plain-tab-settings'))) await game.click(id('plain-tab-settings'));
    const back = game.getByText('Game View', { exact: true }).first();
    step(await back.waitFor({ timeout: 5000 }).then(() => true, () => false));
    await back.click();
    step(await isGame());
    await game.goto(withToken(`http://127.0.0.1:${PORT}/`), { waitUntil: 'load' });
    step(await isGame());
  } catch (e) { while (done < steps.length) step(false, 'not reached: ' + e.message.split('\n')[0]); }
  if (gameErrors.length) console.log(`note: the game page threw ${gameErrors.length} error(s), not counted: ${[...new Set(gameErrors)].slice(0, 3).join(' | ').slice(0, 300)}`);
  await game.close();

  // the loading screen (Loading.tsx): the server's messages held back by a routed socket, the page shows the game's
  // loader, not empty panels, until the first full state; and again when the link drops, until the state comes again
  {
    const lp = await b.newPage({ viewport: { width: 1400, height: 900 } });
    await lp.addInitScript(() => { try { localStorage.setItem('shelter.language', 'en'); } catch {} });
    let hold = true, current = null; const held = [];
    await lp.routeWebSocket(/\/ws\?/, ws => { current = ws; const server = ws.connectToServer(); server.onMessage(m => (hold ? held.push([ws, m]) : ws.send(m))); });
    const release = () => { hold = false; for (const [w, m] of held.splice(0)) if (w === current) w.send(m); };
    const phase = () => lp.$eval(id('plain-loading'), x => x.dataset.phase).catch(() => null);
    await lp.goto(withToken(`http://127.0.0.1:${PORT}/plain.html`), { waitUntil: 'load' }); await sleep(800);
    const first = await phase(), panels = await lp.$$eval('[data-testid="plain-sidebar"], [data-testid="plain-board"]', l => l.length);
    await lp.screenshot({ path: `${dir}/plain-loading.png` });
    check(first === 'reading' && !panels, `before the first state, the loader and no panels (phase ${first}, ${panels} panels)`);
    release();
    check(await lp.waitForSelector(id('plain-loading'), { state: 'detached', timeout: 5000 }).then(() => true, () => false) && !!(await lp.$(id('plain-board'))), 'with the state in, the loader fades out over the board');
    hold = true; await current.close(); await sleep(1200);
    const again = await phase();
    await lp.screenshot({ path: `${dir}/plain-reconnecting.png` });
    check(again === 'reconnecting' || again === 'reading', `the link dropped, the loader covers the stale page (phase ${again})`);
    release();
    check(await lp.waitForSelector(id('plain-loading'), { state: 'detached', timeout: 8000 }).then(() => true, () => false), 'reconnected with the state, the loader goes');
    await lp.close();
  }

  const pg = await b.newPage({ viewport: { width: 1400, height: 900 } });
  pg.on('pageerror', e => check(false, 'page error: ' + e.message));
  await pg.addInitScript(() => { try { localStorage.setItem('shelter.language', 'en'); } catch {} });   // not in a sandboxed page (⌘F's)
  // Electron's window bridge (electron/preload), only what the notices and the memory watch use
  await pg.addInitScript(() => {
    const q = window.__qaWindow = { notices: [], badges: [], reloads: 0, memory: () => {} };
    window.shelterVentana = { notify: async id => { q.notices.push(id); return true; }, removeNotice: async () => {}, onNoticeClick: () => {}, setBadge: async b => { q.badges.push(b); },
      onMemory: f => { q.memory = f; }, reloadForMemory: async () => { q.reloads++; } };
  });
  const answers = [], sent = [];
  pg.on('websocket', ws => ws.on('framesent', f => { sent.push(String(f.payload)); if (String(f.payload).includes('notice.answer')) answers.push(String(f.payload)); }));
  const plainThree = await threeIn(pg);
  await pg.goto(withToken(`http://127.0.0.1:${PORT}/plain.html`), { waitUntil: 'load' });
  check(await pg.waitForSelector(id('plain-board'), { timeout: 30000 }).then(() => true, () => false), 'it opens on the board');
  // the room cards: qa-alpha's lists its worktree QA-1 (a row that opens the task), the empty rooms fold into «Others»,
  // and the widgets are only running, plan and PRs
  const alphaTask = `.plain-card:has(${id('plain-room-qa-alpha')}) [data-testid^="plain-board-task-qa-alpha:"]`;
  check(await pg.waitForSelector(alphaTask, { timeout: 15000 }).then(x => x.textContent(), () => '').then(x => x.includes('QA-1')), 'qa-alpha\'s card lists its worktree QA-1');
  const blocks = await pg.$$eval(`${id('plain-board')} > [data-testid^="plain-board-"]`, xs => xs.map(x => x.dataset.testid.slice('plain-board-'.length)));
  check(blocks.join() === 'rooms,running,plan,prs', `the Board's blocks, cards first: ${blocks.join(', ')}`);
  const folded = await pg.$$eval(`${id('plain-board-rooms')} [data-testid^="plain-room-"]`, l => l.length);
  await pg.click(id('plain-board-others')).catch(() => {}); await sleep(200);
  const unfolded = await pg.$$eval(`${id('plain-board-rooms')} [data-testid^="plain-room-"]`, l => l.length);
  check(unfolded > folded && await pg.$eval(id('plain-board-others'), x => x.getAttribute('aria-expanded')).catch(() => null) === 'true', `«Others» expands the rooms with nothing open (${folded} → ${unfolded} cards)`);
  await pg.screenshot({ path: `${dir}/plain-board.png` });
  await pg.click(alphaTask).catch(() => {}); await sleep(300);
  check(await pg.$eval(`${id('plain-sidebar')} .plain-task.selected`, x => x.textContent.includes('QA-1')).catch(() => false) && !!(await pg.$(id('plain-paneltab-taskprs'))), 'clicking the worktree row opens that task');
  const sections = await Promise.all(SECTIONS.map(s => pg.$(id('plain-tab-' + s)).then(Boolean)));
  check(sections.every(Boolean), 'the section tabs are there; missing: ' + (SECTIONS.filter((_, i) => !sections[i]).join(', ') || 'none'));
  if (sections[1]) { await pg.click(id('plain-tab-rooms')); await sleep(300); }
  check(await pg.waitForSelector(id('plain-sidebar'), { timeout: 10000 }).then(() => true, () => false), 'Rooms shows the sidebar');
  await pg.waitForSelector(`[data-testid^="plain-room-"]`, { timeout: 15000 }).catch(() => {});
  const rooms = await pg.$$eval(`[data-testid^="plain-room-"]`, xs => xs.map(x => x.dataset.testid.slice('plain-room-'.length)));
  check(rooms.length >= 2, 'the test shelter\'s rooms are listed: ' + rooms.join(', '));
  // ordering by hand: ⇧↓ on qa-alpha moves it below qa-beta (both Backend), into the saved order the intercom bar uses
  // too; a drag moves it back
  const order = () => pg.$$eval(`${id('plain-sidebar')} [data-testid^="plain-room-qa-"]`, xs => xs.map(x => x.dataset.testid.slice(11)));
  const saved = () => pg.evaluate(() => (window.__live.get().state.settings.comRoomOrder ?? []).filter(x => x.startsWith('qa-')));
  const before = await order();
  await pg.focus(id(`plain-room-${before[0]}`)); await pg.keyboard.press('Shift+ArrowDown'); await sleep(600);
  const moved = await order();
  await pg.screenshot({ path: `${dir}/plain-reorder.png` });
  check(before.length === 2 && moved.join() === [...before].reverse().join() && (await saved()).join() === moved.join() && await pg.evaluate(f => document.activeElement?.dataset.testid === `plain-room-${f}`, before[0]),
    `⇧↓ moves a room down its group, saved as comRoomOrder, keeping the focus (${before} → ${moved})`);
  await pg.dragAndDrop(id(`plain-room-${before[0]}`), id(`plain-room-${before[1]}`)); await sleep(600);
  check((await order()).join() === before.join(), `dragging it onto the other moves it back (${await order()})`);
  // grouped by the repo area: qa-beta made Frontend gets its own heading, above Backend; the Logistics room is Ungrouped
  await pg.evaluate(() => window.__client.action('room.area', { roomId: 'qa-beta', area: 'frontend' })); await sleep(600);
  const heads = await pg.$$eval(`${id('plain-sidebar')} .plain-group`, xs => xs.map(x => `${x.dataset.group}:${[...x.querySelectorAll('[data-testid^="plain-room-"]')].map(r => r.dataset.testid.slice(11)).join('+')}`));
  check(heads.join() === 'frontend:qa-beta,backend:qa-alpha,none:tareas', `the Rooms sidebar's groups: ${heads.join(', ')}`);
  await pg.screenshot({ path: `${dir}/plain-groups.png` });
  await pg.click(id('plain-group-rooms-none')); await sleep(200);
  const shut = !(await pg.$(id('plain-room-tareas')));
  await pg.click(id('plain-tab-work')); await pg.click(id('plain-tab-rooms')); await sleep(200);
  check(shut && !(await pg.$(id('plain-room-tareas'))) && !!(await pg.$(`${id('plain-sidebar')} .plain-group`)), 'a group folds, and stays folded back in its section');
  await pg.click(id('plain-group-rooms-none')); await sleep(200);
  // folded to a strip ([): lights and initials, the page nearly full width; the pointer opens it over the page without
  // moving it, and it closes a moment after leaving; a jump (j) opens it for a moment; ⇤ pins it open again
  const box = sel => pg.$eval(sel, x => { const r = x.getBoundingClientRect(); return { left: r.left, width: r.width }; });
  await pg.mouse.move(900, 500); await sleep(600); await pg.keyboard.press('['); await sleep(300);
  const strip = await box(id('plain-sidebar')), main0 = await box('.plain-main');
  await pg.screenshot({ path: `${dir}/plain-strip.png` });
  check(await pg.$eval(id('plain-side'), x => x.classList.contains('strip') && !x.classList.contains('open')) && strip.width < 60 && main0.left < 60, `[ folds the sidebar to a strip (${strip.width} px, the page from ${main0.left} px)`);
  await pg.hover(id('plain-sidebar'), { position: { x: 20, y: 200 } }); await sleep(300);
  const over = await box(id('plain-sidebar')), main1 = await box('.plain-main');
  await pg.screenshot({ path: `${dir}/plain-strip-open.png` });
  check(over.width > 200 && main1.left === main0.left, `hovering opens it over the page without moving it (${over.width} px, the page still at ${main1.left} px)`);
  await pg.mouse.move(900, 500); await sleep(150);
  const stays = await pg.$eval(id('plain-side'), x => x.classList.contains('open')); await sleep(500);
  check(stays && !(await pg.$eval(id('plain-side'), x => x.classList.contains('open'))), 'it closes a moment after the pointer leaves, not at once');
  await pg.keyboard.press('j'); await sleep(200);
  check(await pg.$eval(id('plain-side'), x => x.classList.contains('open')), 'a jump (j) opens it for a moment');
  await pg.keyboard.press('k'); await sleep(200);
  // (j may land in another section's task: back to Rooms, still folded there)
  await sleep(1800); await pg.click(id('plain-tab-rooms')); await sleep(200); await pg.click(id('plain-strip-pin')); await sleep(300);
  const pinned = await box('.plain-main');
  await pg.mouse.move(900, 500); await sleep(500);
  await pg.screenshot({ path: `${dir}/plain-pinned.png` });
  check(!(await pg.$eval(id('plain-side'), x => x.classList.contains('strip'))) && pinned.left > 200, 'its ⇤ / ⇥ button pins it open again');
  // (a repo room: the Logistics room, also in Rooms, comes first)
  if (rooms.includes('qa-alpha')) {
    await pg.click(id('plain-room-qa-alpha')); await sleep(300);
    // a repo room opens on its conversation, with no tabs: its room panel (the game's RoomMenu) is behind its ⋯
    check(await pg.isVisible(id('plain-panel-conversation')) && !(await pg.$('.plain-tabs')), 'a repo room opens on its conversation, with no tabs');
    await pg.click(`.plain-header ${id('plain-dots-qa-alpha')}`).catch(() => {});
    check(await pg.waitForSelector(`${id('plain-panel-room')} .device`, { timeout: 10000 }).then(() => true, () => false), 'its header\'s ⋯ shows its room panel (the game\'s device)');
    const menu = await pg.$eval(`${id('plain-panel-room')} .device`, x => x.textContent).catch(() => '');
    check(['Open in Finder', 'Holographic copy', 'Plans folder', 'Staging hosts', 'Production hosts', 'Link the room', 'Hide the room', 'Remove the room'].every(x => menu.includes(x)), 'with every row of the game\'s room panel');
    const tabs = await pg.$$eval(`.plain-tabs [data-testid^="plain-paneltab-"]`, xs => xs.map(x => x.dataset.testid.slice('plain-paneltab-'.length)));
    check(tabs.join() === 'conversation' && await pg.getAttribute(`.plain-header ${id('plain-dots-qa-alpha')}`, 'aria-pressed') === 'true', `its ⋯ is pressed and a Conversation tab leads back: ${tabs.join(', ')}`);
    await pg.screenshot({ path: `${dir}/plain-room.png` });
    await pg.click(`.plain-header ${id('plain-dots-qa-alpha')}`); await sleep(200);
    check(await pg.isVisible(id('plain-panel-conversation')), 'its ⋯ again goes back to the conversation');
    // the sidebar row's ⋯: another room's panel straight away, not the one shown before
    if (rooms.includes('qa-beta')) {
      await pg.hover(id('plain-room-qa-beta')); await pg.click(`${id('plain-sidebar')} ${id('plain-dots-qa-beta')}`); await sleep(300);
      check(await pg.locator(`${id('plain-panel-room')} .console-label`, { hasText: 'qa-beta' }).waitFor({ timeout: 10000 }).then(() => true, () => false)
        && await pg.getAttribute(id('plain-room-qa-beta'), 'aria-current') === 'page', 'a sidebar row\'s ⋯ opens that room\'s panel');
      await pg.click(id('plain-paneltab-conversation'));
    }
    await pg.click(id('plain-room-qa-alpha')); await sleep(200);
  }
  // Settings: the game's Options docked first, then the Vault (no tab of its own), the Gate and the Bridge
  await pg.click(id('plain-tab-settings')); await sleep(300);
  const settings = await pg.$$eval(`${id('plain-sidebar')} [data-testid^="plain-room-"]`, xs => xs.map(x => x.dataset.testid.slice('plain-room-'.length)));
  check(settings.slice(0, 2).join() === ':options,vault' && ['gate', 'bridge'].every(x => settings.includes(x)), `Settings lists Options, the Vault, the Gate and the Bridge: ${settings.join(', ')}`);
  await pg.click(id('plain-room-:options')); await sleep(300);
  const opts = await pg.waitForSelector(`${id('plain-panel-room')} .device`, { timeout: 10000 }).then(x => x.textContent(), () => '');
  check(['OPTIONS', 'Language', 'Master volume', 'Dictation'].every(x => opts.includes(x)) && !opts.includes('Frame rate'), 'Settings → Options is the game\'s options, docked');
  await pg.screenshot({ path: `${dir}/plain-settings-options.png` });
  await pg.click(id('plain-room-vault')); await sleep(300);
  const vault = await pg.waitForSelector(`${id('plain-panel-room')} .device`, { timeout: 10000 }).then(x => x.textContent(), () => '');
  check(vault.includes('repos root') && vault.includes('Shelter rooms'), 'and the Vault, with the shelter\'s settings and credentials');
  await pg.click(id('plain-tab-rooms')); await sleep(300);
  if (rooms.includes('qa-alpha')) {
  }
  // Version Control: only its Git client, whose «Pull requests» opens its side page in the windows layer, on the left of
  // the view, not in the stage
  await pg.click(id('plain-tab-work')); await sleep(300);
  if (await pg.$(id('plain-room-git'))) {
    await pg.click(id('plain-room-git')); await sleep(300);
    check(await pg.waitForSelector(`${id('plain-panel-git')} .window-git`, { timeout: 10000 }).then(() => true, () => false) && !(await pg.$('.plain-tabs')), 'Version Control shows only its Git client');
    await pg.screenshot({ path: `${dir}/plain-git.png` });
    const prsTab = `${id('plain-panel-git')} .gc-tab:has-text("Pull requests")`;
    if (await pg.waitForSelector(prsTab, { timeout: 10000 }).then(() => true, () => false)) {
      await pg.$eval(prsTab, x => x.click()); await sleep(500);
      const prs = await pg.$eval('.git-prs-side', x => { const r = x.getBoundingClientRect(); return { left: r.left, w: innerWidth, staged: !!x.closest('.plain-stage'), layer: !!x.closest('[data-testid="plain-window-prs"]') }; }).catch(() => null);
      check(prs && !prs.staged && prs.layer, 'the PRs side page opens in the windows layer, not inside the Git tab\'s stage');
      check(prs && prs.left < prs.w * 0.5, `on the left of the view (left ${Math.round(prs?.left ?? -1)} of ${prs?.w})`);
      check(await pg.isVisible(id('plain-panel-git')), 'the Git tab stays in front');
      await pg.screenshot({ path: `${dir}/plain-prs-side.png` });
      await pg.click('.git-prs-side .vt-title'); await pg.keyboard.press('Escape'); await sleep(300);
      check(!(await pg.$('.git-prs-side')), 'Esc closes the PRs side page');
      await pg.$eval(prsTab, x => x.click()); await sleep(300); await pg.click('.git-prs-side .buttons-window .console-x'); await sleep(300);
      check(!(await pg.$('.git-prs-side')), 'and so does its ×');
    } else check(false, 'the Git tab shows its «Pull requests» button');
  } else check(false, 'Work lists Version Control');
  // the Review page: the board, the open reviews beside it and, docked next to the board, a review's conversation
  await pg.click(id('plain-tab-review')); await sleep(300);
  check(await pg.isVisible(`${id('plain-review')} ${id('plain-review-board')} .kanban`) && !(await pg.$(id('plain-sidebar'))) && !(await pg.$('.plain-tabs')), 'Review is the Review board, with no rooms sidebar or tabs');
  // a started review (its copy: qa-alpha's compare reviewer's folder stands in) is a row of the list, after the room's main copy
  await pg.evaluate(f => window.__live.set(e => ({ reviews: { state: 'ok', reviews: [{ key: 'qa/qa-alpha#7', task: 'QA-7', title: 'QA review in the list', column: 'review', updated: Date.now(), started: true, folder: f,
    prs: [{ url: 'https://github.com/qa/qa-alpha/pull/7', repo: 'qa/qa-alpha', number: 7, title: 'QA review in the list', author: 'someone', column: 'review' }] }] } })), REVIEWER); await sleep(300);
  const reviewRowsQA = await pg.$$eval(`${id('plain-review-list')} ${id('plain-review-row')}`, l => l.map(x => x.dataset.place));
  check(reviewRowsQA.length === 2 && reviewRowsQA[0] === 'room:review' && reviewRowsQA[1] === 'wt:' + `${REVIEWER}`, `the list: the room's main copy, then the review's copy: ${reviewRowsQA.join(', ')}`);
  await pg.click(`${id('plain-review-list')} ${id('plain-review-row')}[data-place="wt:${REVIEWER}"]`); await sleep(500);
  const dock = id('plain-review-dock');
  check(await pg.waitForSelector(`${dock} ${id('plain-convo')}`, { timeout: 8000 }).then(() => true, () => false) && await pg.isVisible(`${id('plain-review-board')} .kanban`), 'a click docks its conversation beside the board, which stays');
  const sides = await pg.evaluate(() => { const b = document.querySelector('[data-testid="plain-review-board"]').getBoundingClientRect(), d = document.querySelector('[data-testid="plain-review-dock"]').getBoundingClientRect(); return { b: b.right, d: d.left, w: b.width }; });
  check(sides.d >= sides.b - 1 && sides.w > 300, `side by side: board to ${Math.round(sides.b)}, conversation from ${Math.round(sides.d)}`);
  check(!!(await pg.$(`${dock} ${id('plain-rail-terminal')}`)) && !(await pg.$(`${dock} ${id('plain-rail-merge')}`)) && !(await pg.$(`${dock} ${id('plain-rail-discard')}`)), 'its rail has no Merge and clean or Discard (the board retires it)');
  await pg.screenshot({ path: `${dir}/plain-review-docked.png` });
  await pg.click(`${id('plain-review-board')} h3`); await pg.keyboard.press('Escape'); await sleep(300);
  check(!(await pg.$(dock)) && await pg.isVisible(`${id('plain-review-board')} .kanban`), 'Esc leaves the board alone');
  // Enter on a row of the list docks it too
  await pg.focus(`${id('plain-review-list')} ${id('plain-review-row')}[data-place="room:review"]`); await pg.keyboard.press('Enter'); await sleep(400);
  check(await pg.evaluate(() => window.__plainView?.get().review) === 'room:review' && !!(await pg.$(dock)), 'Enter on a row docks its conversation (the room\'s main copy)');
  await pg.click(id('plain-review-close')); await sleep(200);
  check(!(await pg.$(dock)), 'its × leaves the board alone');
  // the board's ways into a review (Enter, «Review», «💬 open conversation»: shelter:go with talk) dock it, from here or
  // from another section (a compare reviewer's place, in the Review room)
  await pg.evaluate(p => window.dispatchEvent(new CustomEvent('shelter:go', { detail: { roomId: 'review', place: 'wt:' + p, talk: true } })), REVIEWER); await sleep(400);
  check(!!(await pg.$(`${dock} ${id('plain-convo')}`)) && await pg.isVisible(id('plain-review-board')), 'talking to a review (shelter:go) docks it beside the board');
  await pg.click(id('plain-tab-rooms')); await sleep(200);
  await pg.evaluate(() => window.dispatchEvent(new CustomEvent('shelter:go', { detail: { roomId: 'review', place: 'room:review', talk: true } }))); await sleep(400);
  check(await pg.isVisible(id('plain-review')) && await pg.evaluate(() => window.__plainView?.get().review) === 'room:review', 'also from another section: to the Review page, docked');
  await pg.click(id('plain-review-close')); await sleep(200);
  // Git, the Review room's tab before: the list's «Git» opens the git client in Version Control's tab
  await pg.click(id('plain-review-git')); await pg.waitForSelector(id('plain-panel-git'), { state: 'visible', timeout: 5000 }).catch(() => {});
  check(await pg.isVisible(id('plain-panel-git')) && await pg.isVisible(`${id('plain-tab-work')}[aria-selected="true"]`), 'the list\'s «Git» opens the git client in Version Control');
  await pg.evaluate(() => window.__live.set(e => ({ reviews: { ...e.reviews, reviews: [] } })));
  await pg.click(id('plain-tab-rooms')); await sleep(300);
  // the repo room's menu (open in, plans folder, link, hide, remove…); on a task, no room tab
  if (await pg.$(id('plain-room-qa-alpha'))) {
    await pg.click(id('plain-room-qa-alpha')); await pg.click(`.plain-header ${id('plain-dots-qa-alpha')}`); await sleep(300);
    const menu = await pg.waitForSelector(`${id('plain-panel-room')} .device`, { timeout: 10000 }).then(x => x.textContent(), () => '');
    check(['Open in Finder', 'Hide the room'].every(x => menu.includes(x)), 'the repo room\'s tab is its room menu (Open in Finder, Hide the room)');
    check(!!(await pg.$(`${id('plain-sidebar')} .plain-task`)), 'the worktree of qa-alpha is a task in the sidebar');
  }
  const current = () => pg.$$eval(`[data-testid^="plain-room-"][aria-current="page"]`, xs => xs.map(x => x.dataset.testid.slice('plain-room-'.length)));
  // The conversation is the room's main area (Conversation.tsx): no floating intercom; with nothing open, its start (new,
  // recent to resume); a made-up conversation (nothing reaches Claude Code) takes a message and answers a question; on
  // the task, its hologram's conversation and a «PRs» tab with that task's board; «go to» a dweller lands on its room
  if (await pg.$(id('plain-room-qa-alpha'))) {
    // the panel walk's floating windows (a terminal, a page) to the bar
    await pg.evaluate(() => { for (const w of [window.__windows.terminals, window.__windows.browsers]) w.set(e => ({ list: e.list.map(v => ({ ...v, minimized: true })) })); window.__intercoms.set({ list: [] }); });
    await pg.click(id('plain-room-qa-alpha')); await pg.click(id('plain-paneltab-conversation')); await sleep(300);
    const convo = `${id('plain-panel-conversation')} ${id('plain-convo')}`;
    check(await pg.waitForSelector(`${convo} ${id('plain-convo-start')}`, { timeout: 10000 }).then(() => true, () => false), 'with nothing open, the conversation shows its start');
    check(await pg.$$eval('.console', l => l.length) === 0 && !(await pg.$('[data-testid="plain-window-intercom"]')), 'and no floating intercom window');
    // (the server reads the history and what is open outside the shelter: slow under load)
    check(await pg.waitForSelector(`${convo} ${id('plain-convo-resume')}`, { timeout: 30000 }).then(x => x.textContent(), () => '').then(x => x.includes('QA old conversation')), 'its recent conversations list the old one');
    check(await pg.isVisible(`${convo} ${id('plain-rail')} .chip-state`), 'the right rail shows the state');
    check(!(await pg.$(`${convo} ${id('plain-rail-merge')}`)) && !(await pg.$(`${convo} ${id('plain-rail-discard')}`)), 'the room\'s main copy has no «Merge and clean» or «Discard»');
    await pg.screenshot({ path: `${dir}/plain-convo-empty.png` });
    await pg.click(`${convo} ${id('plain-convo-resume')}`); await sleep(300);
    check(await pg.isVisible(`${convo} .formulario .transcript-preview`) && await pg.evaluate(old => window.__intercoms.get().list.some(c => c.tabs.some(x => x.view.resume?.claudeId === old)), OLD), 'clicking it opens it to resume in this tab');
    await pg.click(`${convo} ${id('plain-convo-new')}`); await sleep(200);
    check(await pg.isVisible(`${convo} ${id('plain-convo-start')}`) && await pg.$eval(`${convo} ${id('plain-convo-tab')}.selected`, x => x.textContent).catch(() => '') !== '', '«+» opens a tab on the start (the untouched one to resume goes, as in the game)');
    // ⌘T another tab on the start, ⌘W closes it (nothing in it: no question)
    const qaHid = await pg.evaluate(() => window.__game.get().talkingWith);
    const activeTab = () => pg.evaluate(h => { const w = window.__intercoms.get().list.find(c => c.place === h); return w && { active: w.active, ids: w.tabs.map(x => x.id), type: w.tabs.find(x => x.id === w.active)?.view.type }; }, qaHid);
    const was = await activeTab();
    await pg.click(`${convo} ${id('plain-convo-start')} h3`); await pg.keyboard.press('Meta+t'); await sleep(300);
    const opened = await activeTab();
    check(!!opened && opened.active !== was?.active && !was?.ids.includes(opened.active) && opened.type === 'menu', '⌘T opens another conversation tab on its start');
    await pg.keyboard.press('Meta+w'); await sleep(300);
    check(!(await activeTab())?.ids.includes(opened?.active), '⌘W closes it');
    // a made-up conversation of qa-alpha's dweller
    const hid = await pg.evaluate(() => window.__game.get().dwellers.find(h => h.room === 'qa-alpha')?.id);
    check(!!hid, 'qa-alpha has a dweller');
    await pg.evaluate(([hid, cwd]) => {
      const now = Date.now();
      const sess = { id: 'qa_s', claudeId: 'qa_c', roomId: 'qa-alpha', cwd, state: 'finished', activity: null, unread: false, title: 'QA chat', pendingCount: 0, helpers: [], tools: 0, turns: 1, created: now, updated: now, model: 'claude-opus-5-5' };
      window.__live.set(e => ({ sessions: { ...e.sessions, qa_s: sess }, entries: { ...e.entries, qa_s: [{ id: 'e1', ts: now, type: 'asistente', text: 'Hello from **QA**.' }] } }));
    }, [hid, path.join(REPOS, 'qa-alpha')]);
    const chat = pg.locator(`${convo} ${id('plain-convo-tab')}`, { hasText: 'QA chat' });
    check(await chat.waitFor({ timeout: 5000 }).then(() => true, () => false), 'a live conversation gets its tab');
    await chat.locator('.plain-convo-tab-name').click(); await sleep(300);
    const area = `${convo} .session .line-entry textarea`;
    check(await pg.isVisible(area), 'its tab shows the log and the composer');
    await pg.fill(area, 'hello from plain QA'); await pg.press(area, 'Enter'); await sleep(400);
    check(sent.some(x => x.includes('"t":"send"') && x.includes('hello from plain QA') && x.includes('qa_s')), 'Enter sends the message to it');
    // ⌘W on a tab with something written asks inline first
    await pg.fill(area, 'unsent QA draft'); await pg.keyboard.press('Meta+w'); await sleep(300);
    check(await pg.isVisible(`${convo} ${id('plain-convo-confirm')}`), '⌘W on a tab with unsent text asks inline before closing');
    await pg.click(`${convo} ${id('plain-convo-confirm')} button:last-child`); await sleep(200);
    check(!(await pg.$(`${convo} ${id('plain-convo-confirm')}`)) && await pg.locator(`${convo} ${id('plain-convo-tab')}`, { hasText: 'QA chat' }).count() === 1, 'Cancel keeps the tab');
    // the notices stack at the bottom right, above the COM strip and the composer and clear of the rail, the newest at the bottom; a click
    // dismisses one, and answering a yes/no one leaves the focus (and the text) in the composer
    await pg.fill(area, 'typing while notices come'); await pg.focus(area);
    await pg.evaluate(() => { const now = Date.now(); window.__live.set(e => ({ notices: [...e.notices,
      { id: now, level: 'info', text: 'QA notice one' }, { id: now + 1, level: 'warning', text: 'QA notice two, a longer one that wraps onto a second line in its box' },
      { id: now + 2, level: 'info', text: 'QA yes/no notice', question: { id: 'qa-q0', si: 'QA sure', no: 'QA not now' } }, { id: now + 3, level: 'error', text: 'QA notice newest' }] })); });
    await sleep(400);
    const boxes = await pg.$$eval('#ui > .teletypes > .teletype', l => l.map(x => { const r = x.getBoundingClientRect(); return { text: x.textContent, top: r.top, right: r.right, bottom: r.bottom }; }));
    const rail = await pg.$eval(`${convo} ${id('plain-rail')}`, x => x.getBoundingClientRect().left);
    const comTop = await pg.evaluate(() => innerHeight - parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--plain-com-h') || '0'));
    const composerTop = await pg.$eval(`${convo} .line-entry`, x => x.getBoundingClientRect().top);
    const ours = boxes.filter(x => x.text.includes('QA'));
    check(ours.length === 4 && ours.every(x => x.right <= rail && x.bottom <= Math.min(comTop, composerTop) && x.right > 1400 / 2), `notices at the bottom right, clear of the rail (${Math.round(rail)}), above the composer (${Math.round(composerTop)}) and the COM strip (${Math.round(comTop)}): ${JSON.stringify(ours.map(x => [Math.round(x.right), Math.round(x.bottom)]))}`);
    check(ours.at(-1)?.text.includes('newest') && ours.every((x, i) => !i || x.top > ours[i - 1].top), 'stacked in order, the newest at the bottom');
    await pg.screenshot({ path: `${dir}/plain-notices.png` });
    await pg.locator('.teletypes .teletype.question button', { hasText: 'QA not now' }).click(); await sleep(300);
    check(await pg.$eval(area, x => document.activeElement === x && x.value === 'typing while notices come').catch(() => false), 'answering a yes/no notice leaves the focus and the text in the composer');
    check(answers.some(f => f.includes('"qa-q0"') && f.includes('"si":false')), 'and its «no» answers the server');
    await pg.locator('.teletypes .teletype', { hasText: 'QA notice one' }).click(); await sleep(300);
    check(await pg.locator('.teletypes .teletype', { hasText: 'QA notice one' }).count() === 0, 'a click dismisses a notice');
    await pg.evaluate(() => window.__live.set({ notices: [] }));
    await pg.fill(area, '');
    // a question waiting: answered inline, above where the composer was
    await pg.evaluate(() => window.__live.set(e => ({ sessions: { ...e.sessions, qa_s: { ...e.sessions.qa_s, state: 'waiting', pendingCount: 1,
      pending: { id: 'q1', type: 'question', tool: 'AskUserQuestion', title: '', canAlways: false, questions: [{ question: 'Which colour?', header: 'Colour', multiSelect: false, options: [{ label: 'Green' }, { label: 'Blue' }] }] } } } })));
    const blue = pg.locator(`${convo} .request .options-console li`, { hasText: 'Blue' });
    check(await blue.waitFor({ timeout: 5000 }).then(() => true, () => false), 'a pending question shows inline with its options');
    await pg.screenshot({ path: `${dir}/plain-convo-question.png` });
    await blue.click(); await sleep(300);
    check(sent.some(x => x.includes('"t":"answer"') && x.includes('q1') && x.includes('Blue')), 'clicking an option answers it');
    // another question waiting, its menu in front: «1» is still the shell's, to task 1 (not swallowed by the menu)
    await pg.evaluate(() => window.__live.set(e => ({ sessions: { ...e.sessions, qa_s: { ...e.sessions.qa_s, state: 'waiting', pendingCount: 1,
      pending: { id: 'q2', type: 'question', tool: 'AskUserQuestion', title: '', canAlways: false, questions: [{ question: 'Which size?', header: 'Size', multiSelect: false, options: [{ label: 'Small' }, { label: 'Large' }] }] } } } })));
    check(await pg.locator(`${convo} .request .options-console li`, { hasText: 'Large' }).waitFor({ timeout: 5000 }).then(() => true, () => false), 'another question shows inline');
    await pg.click(`${convo} .session .canvas`); await sleep(700);   // (the menu's keys arm after a pause)
    await pg.keyboard.press('1'); await sleep(300);
    check(await pg.$eval(`${id('plain-sidebar')} .plain-task`, x => x.classList.contains('selected')).catch(() => false), '«1» with a pending question in front goes to task 1');
    check(!sent.some(x => x.includes('"t":"answer"') && x.includes('q2')), 'and answers nothing');
    await pg.evaluate(() => window.__live.set(e => ({ sessions: { ...e.sessions, qa_s: { ...e.sessions.qa_s, state: 'finished', pendingCount: 0, pending: undefined } } })));
    await sleep(200);
    // the task: its hologram's conversation, and its PRs board in its own tab
    const taskTabs = await pg.$$eval(`${id('plain-paneltab-conversation')}, ${id('plain-paneltab-taskprs')}`, l => l.length);
    check(taskTabs === 2, 'on the task, «Conversation» and «PRs» tabs');
    await pg.click(id('plain-paneltab-conversation')); await sleep(400);
    check(await pg.waitForFunction(s => document.querySelector(s)?.textContent?.includes('QA-1-copy'), `${convo} ${id('plain-rail')}`, { timeout: 8000 }).then(() => true, () => false), 'the task shows its hologram\'s conversation (its branch in the rail)');
    check(!(await pg.$$eval(`${convo} ${id('plain-convo-tab')}`, l => l.map(x => x.textContent).join('|'))).includes('QA chat'), 'with its own tabs, not the room\'s');
    await pg.screenshot({ path: `${dir}/plain-convo-task.png` });
    // the rail: «Terminal» opens the task's terminal; «Changes» with no compare page the git client on its worktree (in
    // Version Control), and with one that page, in the review side page
    await pg.click(`${convo} ${id('plain-rail-terminal')}`); await sleep(800);
    check(await pg.evaluate(() => window.__windows.terminals.get().list.some(v => /^task:.*QA-1$/.test(v.id) && !v.minimized)), 'the rail\'s «Terminal» opens the task\'s terminal');
    await pg.evaluate(() => window.__windows.terminals.set(e => ({ list: e.list.map(v => ({ ...v, minimized: true })) })));
    await pg.click(`${convo} ${id('plain-rail-changes')}`); await sleep(800);
    check(await pg.evaluate(() => { const g = window.__windows.git.get(); return g.open && /QA-1$/.test(g.path ?? ''); }) && (await current()).includes('git') && await pg.isVisible(`${id('plain-panel-git')} .window-git`), 'with no compare page, the rail\'s «Changes» opens the git client on its worktree in Version Control');
    mkdirSync(path.join(DATA, 'compares'), { recursive: true });
    writeFileSync(path.join(DATA, 'compares', 'qa-task-compare.html'), '<h1>QA task compare</h1>');
    writeFileSync(path.join(DATA, 'compares', 'history.jsonl'), JSON.stringify({ claudeId: 'qa', ts: Date.now(), file: path.join(DATA, 'compares', 'qa-task-compare.html'), branch: 'QA-1-copy', head: 'abc', worktree: realpathSync(COPY) }) + '\n');
    await pg.click(id('plain-tab-rooms')); await pg.click(`${id('plain-sidebar')} .plain-task`); await pg.click(id('plain-paneltab-conversation')); await sleep(400);
    await pg.click(`${convo} ${id('plain-rail-changes')}`);
    check(await pg.waitForSelector('.window-browser.review-side iframe.vn-page', { timeout: 8000 }).then(() => true, () => false), 'with one, «Changes» opens its newest compare page');
    await pg.evaluate(() => window.__windows.browsers.set({ list: [] })); await sleep(200);
    await pg.click(id('plain-paneltab-taskprs'));
    check(await pg.waitForFunction(s => /QA-1/.test(document.querySelector(s)?.textContent ?? ''), `${id('plain-panel-taskprs')} .console-label`, { timeout: 10000 }).then(() => true, () => false), '«PRs» shows the deployment board of that task');
    await pg.screenshot({ path: `${dir}/plain-task-prs.png` });
    await pg.click(`${id('plain-panel-taskprs')} .console-label`); await pg.keyboard.press('Escape'); await sleep(300);
    check(await pg.isVisible(`${id('plain-panel-conversation')} ${id('plain-convo')}`), 'its Esc comes back to the conversation');
    // the task's cleanup in the rail, as its copy's panel: «Merge and clean» (with qa-alpha's dweller) and «Discard», which
    // asks first; cancelling keeps the worktree, confirming removes it and the room shows its main copy
    check(await pg.isVisible(`${convo} ${id('plain-rail-merge')}`) && await pg.isVisible(`${convo} ${id('plain-rail-discard')}`), 'on the task, the rail has «Merge and clean» and «Discard»');
    await pg.click(`${convo} ${id('plain-rail-discard')}`);
    check(await pg.waitForSelector(`${convo} ${id('plain-rail-discard-confirm')}`, { timeout: 8000 }).then(() => true, () => false), '«Discard» asks first');
    await pg.screenshot({ path: `${dir}/plain-task-discard.png` });
    await pg.click(`${convo} ${id('plain-rail-discard-no')}`); await sleep(300);
    check(!(await pg.$(`${convo} ${id('plain-rail-discard-confirm')}`)) && existsSync(COPY), 'cancelling keeps the worktree');
    // the server's rules hold: the task's terminal (opened above) keeps it, with the server's reason in the rail
    await pg.click(`${convo} ${id('plain-rail-discard')}`);
    await pg.click(`${convo} ${id('plain-rail-discard-yes')}`, { timeout: 8000 });
    check(await pg.waitForSelector(`${convo} .plain-rail-notice`, { timeout: 8000 }).then(() => true, () => false) && existsSync(COPY), 'with a terminal open in it, discarding is refused with the reason');
    await pg.evaluate(() => { for (const v of window.__windows.terminals.get().list) if (/^task:/.test(v.id)) window.__client.send({ t: 'terminalClose', id: v.id }); }); await sleep(500);
    await pg.click(`${convo} ${id('plain-rail-discard')}`);
    await pg.click(`${convo} ${id('plain-rail-discard-yes')}`, { timeout: 8000 });
    check(await pg.waitForFunction(() => !document.querySelector('[data-testid="plain-sidebar"] .plain-task'), null, { timeout: 10000 }).then(() => true, () => false) && !existsSync(COPY), 'confirming removes the worktree');
    const landed = await pg.waitForFunction(s => !JSON.parse(localStorage.getItem('shelter.plain.view') ?? '{}').rooms?.['qa-alpha']?.task && !!document.querySelector(s), convo, { timeout: 8000 }).then(() => true, () => false);
    check(landed && (await current()).includes('qa-alpha'), 'and the room shows its main copy\'s conversation');
    // «go to» a dweller to talk (a COM chip, ⌘K, a notice): its room's conversation, from any section
    await pg.click(id('plain-tab-board')); await sleep(200);
    await pg.evaluate(() => window.dispatchEvent(new CustomEvent('shelter:go', { detail: { place: 'room:qa-alpha', talk: true } })));
    await sleep(400);
    check(await pg.isVisible(convo) && (await current()).includes('qa-alpha') && await pg.$eval(`${convo} ${id('plain-convo-tab')}.selected`, x => x.textContent).catch(() => '') !== '', 'talking to a dweller from the Board opens its room\'s conversation');
    // (and the server's notices that the made-up conversation doesn't exist)
    await pg.evaluate(() => { window.__live.set(e => { const { qa_s, ...sessions } = e.sessions; return { sessions, notices: [] }; }); window.__game.set({ talkingWith: null }); window.__intercoms.set({ list: [] }); });
    await sleep(200);
  }
  if (rooms.length >= 2) {
    const to = rooms[rooms.length - 1];
    const name = (await pg.$eval(id('plain-room-' + to), x => x.querySelector('.plain-name')?.textContent ?? '')).trim();
    await pg.keyboard.press('Meta+k');
    check(await pg.waitForSelector(id('plain-switcher'), { state: 'visible', timeout: 5000 }).then(() => true, () => false), '⌘K opens the switcher');
    await pg.keyboard.type(name); await sleep(200); await pg.keyboard.press('Enter'); await sleep(400);
    check(!(await pg.isVisible(id('plain-switcher'))), 'Enter closes the switcher');
    const now = await current();
    check(now.length === 1 && now[0] === to, `⌘K "${name}" switches to room ${to}: current ${JSON.stringify(now)}`);
    await pg.keyboard.press('Meta+k'); await pg.waitForSelector(id('plain-switcher'), { timeout: 5000 }).catch(() => {});
    await pg.keyboard.press('Escape'); await sleep(200);
    check(!(await pg.isVisible(id('plain-switcher'))), 'Esc closes the switcher');
  }
  // ⌘K is also the game's finder (web/src/ui/Search.tsx): its actions (PR lists among them) and conversations
  await pg.keyboard.press('Meta+k'); await pg.waitForSelector(id('plain-switcher'), { timeout: 5000 }).catch(() => {});
  check(await pg.waitForSelector(id('plain-find-prs'), { timeout: 5000 }).then(() => true, () => false), '⌘K lists the finder\'s actions (its pull requests list among them)');
  await pg.screenshot({ path: `${dir}/plain-finder.png` });
  check(!(await pg.$(id('plain-find-bodyshop'))) && !(await pg.$(id('plain-find-inventory'))), 'but not the game-only ones (Body Shop, inventory)');
  await pg.keyboard.type('shelter map'); await sleep(200); await pg.keyboard.press('Enter'); await sleep(400);
  check(!(await pg.isVisible(id('plain-switcher'))) && await pg.evaluate(() => window.__game.get().panel === 'map'), '⌘K "shelter map" + Enter runs the finder\'s action (the map opens)');
  await pg.evaluate(() => window.__game.set({ panel: null, panelData: null })); await sleep(200);
  // and its recent conversations: Enter resumes one in its dweller's intercom (a tab to resume it, nothing sent)
  await pg.keyboard.press('Meta+k'); await pg.waitForSelector(id('plain-switcher'), { timeout: 5000 }).catch(() => {});
  check(await pg.waitForSelector(id('plain-find-rec:' + OLD), { timeout: 10000 }).then(() => true, () => false), '⌘K lists a recent conversation of the shelter\'s');
  await pg.keyboard.type('QA old conversation'); await sleep(200);
  check(await pg.$eval(`${id('plain-switcher')} li.selected`, x => x.dataset.testid).catch(() => null) === 'plain-find-rec:' + OLD, 'typing its title puts it first');
  await pg.keyboard.press('Enter');
  check(await pg.waitForFunction(old => window.__intercoms.get().list.some(c => c.tabs.some(x => x.view.resume?.claudeId === old)), OLD, { timeout: 5000 }).then(() => true, () => false), 'Enter resumes it in its dweller\'s intercom');
  check(await pg.waitForSelector(`${id('plain-convo')} .formulario .transcript-preview`, { timeout: 5000 }).then(() => true, () => false), 'shown in its room\'s conversation');
  await pg.screenshot({ path: `${dir}/plain-resume.png` });
  await pg.evaluate(() => { window.__game.set({ talkingWith: null }); window.__intercoms.set({ list: [] }); }); await sleep(200);
  // ⌘F: the find bar (web/src/ui/FindBar.tsx) on the «Página» window; with the focus in its <iframe>, Electron calls
  // window.__findShortcut, as here
  writeFileSync(path.join(DATA, 'qa-plan.md'), '# Plan\n\nPush the branch. Then push again.\n');
  const { page } = await pg.evaluate(p => window.__client.action('link.local', { path: p }), path.join(DATA, 'qa-plan.md'));
  await pg.evaluate(p => window.__windows.openPage(p.url, p.title, undefined, p.path), page);
  if (await pg.waitForSelector('.window-browser iframe.vn-page', { timeout: 8000 }).then(() => true, () => false)) {
    await sleep(800); await pg.click('.window-browser iframe.vn-page', { position: { x: 200, y: 200 } });
    check(await pg.evaluate(() => window.__findShortcut()), '⌘F (window.__findShortcut) takes the page window');
    check(await pg.waitForSelector('.vn-body .bar-find', { timeout: 5000 }).then(() => true, () => false), 'the find bar opens on it');
    await pg.keyboard.type('push');
    check(await pg.waitForFunction(() => document.querySelector('.bar-find-count')?.textContent === '1/2', null, { timeout: 5000 }).then(() => true, () => false), 'and finds the page\'s matches (1/2)');
    await pg.keyboard.press('Escape'); await sleep(300);
    check(!(await pg.$('.bar-find')), 'Esc closes the find bar');
    await pg.evaluate(() => window.__windows.browsers.set({ list: [] })); await sleep(200);
  } else check(false, 'the «Página» window opens for ⌘F');
  // a compare page (the server's compares folder) comes marked `review` and opens in the review side page, on the left,
  // not in «Página»; Esc closes it, and opening the same page while it's in front closes it too (the PRs side page's toggle)
  mkdirSync(path.join(DATA, 'compares'), { recursive: true });
  writeFileSync(path.join(DATA, 'compares', 'qa-compare.html'), '<h1>QA compare</h1><p>main → QA-1</p>');
  const { page: cmp } = await pg.evaluate(p => window.__client.action('link.local', { path: p }), path.join(DATA, 'compares', 'qa-compare.html'));
  check(cmp?.review === true, 'a compares-folder page comes marked review');
  await pg.evaluate(p => window.__windows.openPage(p.url, p.title, undefined, p.path, p.review), cmp);
  const side = '.window-browser.review-side.beside';
  if (await pg.waitForSelector(`${side} iframe.vn-page`, { timeout: 8000 }).then(() => true, () => false)) {
    check(await pg.evaluate(() => !window.__windows.browsers.get().list.some(x => x.id === 'page')), 'not in the «Página» window');
    const box = await pg.$eval(side, x => { const r = x.getBoundingClientRect(); return { left: r.left, right: r.right, w: innerWidth }; });
    check(box.left < 40 && box.right < box.w * 0.75, `on the left side (${Math.round(box.left)}–${Math.round(box.right)} of ${box.w})`);
    await sleep(600); await pg.screenshot({ path: `${dir}/plain-review-side.png` });
    await pg.click(`${side} .vt-title`); await pg.keyboard.press('Escape'); await sleep(300);
    check(!(await pg.$(side)), 'Esc closes the review side page');
    await pg.evaluate(p => window.__windows.openPage(p.url, p.title, undefined, p.path, p.review), cmp);
    await pg.waitForSelector(`${side} iframe.vn-page`, { timeout: 5000 }).catch(() => {}); await sleep(800);
    await pg.click(`${side} iframe.vn-page`, { position: { x: 200, y: 200 } }); await pg.keyboard.press('Escape'); await sleep(300);
    check(!(await pg.$(side)), 'and so does Esc inside its page');
    await pg.evaluate(p => window.__windows.openPage(p.url, p.title, undefined, p.path, p.review), cmp);
    await pg.waitForSelector(side, { timeout: 5000 }).catch(() => {});
    await pg.evaluate(p => window.__windows.openPage(p.url, p.title, undefined, p.path, p.review), cmp); await sleep(300);
    check(!(await pg.$(side)), 'opening the same page while in front closes it');
    await pg.evaluate(() => window.__windows.browsers.set({ list: [] })); await sleep(200);
  } else check(false, 'the review side page opens');
  // the sidebar's rows say little: the bridge's ⏰ is the Board's card's, not its sidebar row's
  await pg.click(id('plain-tab-settings')); await sleep(300);
  check(await pg.waitForSelector(id('plain-room-bridge'), { timeout: 10000 }).then(x => x.textContent()).then(x => !x.includes('⏰'), () => false), 'the sidebar\'s bridge row carries no ⏰');
  await pg.click(id('plain-tab-board'));
  check(await pg.waitForSelector(`.plain-card:has(${id('plain-room-bridge')}) [data-testid="plain-mark"]`, { timeout: 10000 }).then(x => x.textContent()).then(x => x.startsWith('⏰'), () => false), 'the Board\'s bridge card shows its ⏰ scheduled mark');
  // the Deploy tab is the game's deployment board
  await pg.click(id('plain-tab-deploy')); await sleep(500);
  check(await pg.waitForSelector(`${id('plain-deploy')} .device`, { timeout: 10000 }).then(() => true, () => false), 'Deploy shows the game\'s deployment board');
  await pg.screenshot({ path: `${dir}/plain-deploy.png` });
  // Planning is only the Planning room's Jira board, full width: no sidebar, no tabs, no console menu; the intercom and
  // terminals the panels opened are put away first, as they float over the boards
  await pg.evaluate(() => { window.__game.set({ talkingWith: null }); window.__windows.terminals.set(e => ({ list: e.list.map(x => ({ ...x, minimized: true })) })); });
  await pg.click(id('plain-tab-planning')); await sleep(500);
  check(await pg.locator(id('plain-planning')).locator('.console-label', { hasText: 'MY JIRA TASKS' }).waitFor({ timeout: 10000 }).then(() => true, () => false), 'Planning opens straight on the Jira board');
  check(!(await pg.$(`${id('plain-sidebar')}, .plain-tabs, ${id('plain-planning')} .options-console`)), 'Planning has no sidebar, tabs or console menu');
  await pg.screenshot({ path: `${dir}/plain-planning.png` });
  // the Logistics room (coordination) talks in Rooms; its deployment plan stays in Deploy
  await pg.click(id('plain-tab-rooms')); await sleep(300);
  check(!!(await pg.$(id('plain-room-tareas'))), 'the Logistics room is in the Rooms sidebar');
  // Sync update, trophies and the ladder: from ⌘K, over the Planning page
  await pg.keyboard.press('Meta+k'); await pg.waitForSelector(id('plain-switcher'), { timeout: 5000 }).catch(() => {});
  await pg.keyboard.type('trophies'); await sleep(300);
  await pg.click(id('plain-find-trophies')).catch(() => {}); await sleep(500);
  check(await pg.locator(id('plain-window-panels')).locator('.console-label', { hasText: 'TROPHIES AND CAREER' }).waitFor({ timeout: 5000 }).then(() => true, () => false), '⌘K «Trophies» opens the game\'s trophies and career');
  check(await pg.getAttribute(id('plain-tab-planning'), 'aria-selected') === 'true', '… on the Planning page');
  await pg.screenshot({ path: `${dir}/plain-trophies.png` });
  // the board leaves the keys to the panels over it and Esc to the menu
  const panelLabel = pg.locator(id('plain-window-panels')).locator('.console-label');
  await pg.keyboard.press('Escape'); await sleep(300);
  check(!(await panelLabel.count()), 'Esc closes the trophies, over the Jira board');
  await pg.keyboard.press('Escape');
  check(await panelLabel.getByText('OVERSEER MENU').waitFor({ timeout: 5000 }).then(() => true, () => false), 'Esc on the Jira board opens the Esc menu');
  await pg.keyboard.press('Escape'); await sleep(300);
  // R: the full logbook (the game's key, with no intercom or device in front: the Board has none)
  await pg.click(id('plain-tab-board')); await sleep(300);
  await pg.keyboard.press('r');
  const logbook = pg.locator(id('plain-window-panels')).locator('.console-label').getByText('LOGBOOK', { exact: true });
  check(await logbook.waitFor({ timeout: 5000 }).then(() => true, () => false), 'R opens the full logbook');
  await pg.screenshot({ path: `${dir}/plain-logbook.png` });
  await pg.keyboard.press('Escape'); await sleep(300);
  check(!(await logbook.count()), 'Esc closes the logbook');
  // the Esc menu and the game's single keys (from the Board: a room's board tab in front takes every key)
  await pg.click(id('plain-tab-board')); await sleep(300);
  await pg.evaluate(() => window.__game.set({ talkingWith: null })); await sleep(200);   // the intercom the panel walk left open takes Esc first
  const device = pg.locator(`${id('plain-window-panels')} .device`);
  const deviceText = async () => (await device.count()) ? (await device.first().textContent()) ?? '' : '';
  await pg.keyboard.press('Escape'); await sleep(300);
  const menuText = await deviceText();
  const items = ['Options', 'Keyboard shortcuts', 'Reload the view', 'Game View', 'Restart the game', 'Leave the shelter'];
  check(menuText.includes('OVERSEER MENU') && items.every(x => menuText.includes(x)), 'Esc opens the menu; missing: ' + (items.filter(x => !menuText.includes(x)).join(', ') || 'none'));
  check(menuText.includes('Close the menu') && !/back to the shelter|sound and language/i.test(menuText), 'the menu has the plain view\'s wording');
  await device.locator('li', { hasText: 'Options' }).first().evaluate(el => el.click());   // the panel walk's terminal window may cover it
  await sleep(300);
  const options = await pg.$eval(`${id('plain-panel-room')} .device`, x => x.textContent).catch(() => '');
  check(await device.count() === 0 && await pg.getAttribute(id('plain-tab-settings'), 'aria-selected') === 'true' && options.includes('Master volume') && !options.includes('Frame rate'),
    'the menu\'s Options go to Settings → Options, sound and language without the frame rate');
  await pg.click(id('plain-tab-board')); await sleep(200);
  await pg.keyboard.press('Escape'); await sleep(300);
  await device.locator('li', { hasText: 'Leave the shelter' }).first().evaluate(el => el.click()); await sleep(300);
  check((await deviceText()).includes('MAIN HATCH') && (await deviceText()).includes('Stay'), '«Leave the shelter» opens the hatch');
  await pg.keyboard.press('Escape'); await sleep(200);
  check((await deviceText()).includes('OVERSEER MENU'), 'Esc on the hatch goes back to the menu');
  await pg.keyboard.press('Escape'); await sleep(200);
  check(await device.count() === 0, 'Esc again closes it');
  await pg.keyboard.press('F1'); await sleep(300);
  const manual = await deviceText();
  check(manual.includes('In the plain view') && manual.includes('next / previous task') && !manual.includes('WASD') && !manual.includes('Body Shop'), 'F1 lists the plain view\'s keys (1–9, j/k, t, ⌘K), not the 3D ones');
  await pg.keyboard.press('Escape'); await sleep(200);
  for (const [key, label] of [['F1', 'OVERSEER\'S MANUAL'], ['m', 'MAP'], ['Tab', 'HAPPENING NOW']]) {
    await pg.keyboard.press(key); await sleep(300);
    check((await deviceText()).toUpperCase().includes(label), `${key} opens its panel (${label})`);
    await pg.keyboard.press('Escape'); await sleep(200);
    if (await device.count()) await pg.keyboard.press('Escape');
  }
  for (const [key, room] of [['n', 'comms'], ['c', 'calendar']]) {
    await pg.click(id('plain-tab-board')); await sleep(200);
    await pg.keyboard.press(key); await sleep(400);
    check((await current()).includes(room), `${key} goes to ${room}`);
  }
  await pg.click(id('plain-tab-board')); await sleep(200);
  await pg.keyboard.press('l'); await sleep(400);
  check(!!(await pg.$(id('plain-planning'))), 'l goes to Planning\'s Jira board');
  // the top bar's counters run the same keys: Tab opens «Happening now», N and C go to their rooms
  const counter = k => pg.locator(`${id('plain-hud')} button.counter`, { has: pg.locator('.key', { hasText: new RegExp(`^${k}$`) }) }).first();
  await counter('Tab').click(); await sleep(300);
  check((await deviceText()).toUpperCase().includes('HAPPENING NOW'), 'the Tab counter opens «Happening now»');
  await pg.keyboard.press('Escape'); await sleep(200);
  for (const [key, room] of [['N', 'comms'], ['C', 'calendar']]) {
    await pg.click(id('plain-tab-board')); await sleep(200);
    await counter(key).click(); await sleep(400);
    check((await current()).includes(room), `the ${key} counter goes to ${room}`);
  }
  await pg.click(id('plain-tab-board')); await sleep(200);
  await pg.keyboard.press('g'); await pg.waitForSelector(id('plain-panel-git'), { state: 'visible', timeout: 5000 }).catch(() => {});
  check(await pg.isVisible(id('plain-panel-git')) && (await current()).includes('git'), 'g from the Board shows the git client in the Git room');
  check(await pg.evaluate(() => typeof window.__exitShelter === 'function' && typeof window.__surface === 'function'), 'closing the window and the panic key have their hooks (__exitShelter, __surface)');
  // notices and the app window's ties (ui/appWindow.ts), with Electron's window bridge stood in by the init script
  await pg.evaluate(() => window.__live.set(e => ({ notices: [...e.notices, { id: Date.now(), level: 'info', text: 'QA question', question: { id: 'qa-q', si: 'QA yes', no: 'QA no' } }] }))); await sleep(300);
  const question = pg.locator('.teletypes .teletype.question', { hasText: 'QA question' });
  check(await question.count() === 1, 'a question shows as a teletype with its yes/no');
  await question.locator('button', { hasText: 'QA yes' }).click(); await sleep(300);
  check(answers.some(f => f.includes('"notice.answer"') && f.includes('"qa-q"') && f.includes('"si":true')) && await question.count() === 0, 'its «yes» answers the server (notice.answer) and leaves');
  await pg.evaluate(() => { document.hasFocus = () => false; window.__live.set(e => ({ sessions: { ...e.sessions, 'qa-s': { id: 'qa-s', roomId: 'qa', cwd: '/', state: 'waiting', unread: false, title: 'QA', pending: { id: 'qa-p', type: 'permission', tool: 'Bash', title: 'QA permission', canAlways: false }, pendingCount: 1, helpers: [], tools: 0, turns: 0, created: 0, updated: 0 } } })); }); await sleep(300);
  const win = await pg.evaluate(() => window.__qaWindow);
  check(win.notices.includes('qa-s') && win.badges.at(-1) === '1', `a request in the background gives a macOS notice and the Dock badge: ${JSON.stringify(win)}`);
  await pg.evaluate(() => window.__live.set(e => { const { 'qa-s': _, ...sessions } = e.sessions; return { sessions }; })); await sleep(300);
  check((await pg.evaluate(() => window.__qaWindow.badges.at(-1))) === '', 'answered, the badge clears');
  await pg.evaluate(() => window.__qaWindow.memory(99999)); await sleep(300);
  await pg.hover(`${id('plain-hud')} .processes`); await sleep(400);
  check(await pg.locator('.processes-pop').count() === 0, 'hovering the memory chip opens nothing');
  await pg.click(`${id('plain-hud')} .processes`); await sleep(400);
  await pg.screenshot({ path: `${dir}/plain-memory-pop.png` });
  const reload = pg.locator('.processes-pop .process-reload button', { hasText: 'Reload now' });
  check(await reload.count() === 1, 'the window over its memory limit offers «Reload now»');
  if (await reload.count()) await reload.click();
  check(await pg.evaluate(() => window.__qaWindow.reloads) === 1, 'and its click asks the window to reload');
  await sleep(1000);
  await pg.mouse.move(0, 400); await sleep(400); await pg.hover(`${id('plain-hud')} .processes`); await sleep(1500);
  const group = pg.locator('.processes-pop .process-group', { hasText: 'node (vitest) ×3' });
  check(await group.count() === 1, 'the running list groups the same program in one row with its count');
  if (await group.count()) { await group.click(); await sleep(300); }
  check(await pg.locator('.processes-pop .process-members .process', { hasText: 'node (vitest' }).count() === 3, 'its click shows each member');
  await pg.locator('.processes-pop').screenshot({ path: `${dir}/plain-running-groups.png` }).catch(() => {}); console.log('->', `${dir}/plain-running-groups.png`);
  check(!plainThree.length, 'no request loads Three.js: ' + (plainThree.join(', ') || 'none'));
  check(await pg.evaluate(() => window.__THREE__ === undefined), 'no module loaded Three.js (window.__THREE__ unset)');
  // the top bar's two doors stay whole, uncovered and inside the bar with key and word, at the narrowest window
  // Electron allows (1280) and with the bar squeezed far below it, where they wrap to a second row (fitBar.ts, level 5)
  const doorsWhole = () => pg.evaluate(() => {
    const strip = document.querySelector(`[data-testid="plain-hud"] .power-strip`), s = strip.getBoundingClientRect();
    const doors = [...strip.querySelectorAll('.doors .button-door')].map(d => {
      const r = d.getBoundingClientRect(), parts = [...d.children].map(c => c.getBoundingClientRect());
      const uncovered = [[.5, .5], [.1, .2], [.1, .8], [.9, .2], [.9, .8]].every(([x, y]) => d.contains(document.elementFromPoint(r.left + r.width * x, r.top + r.height * y)));
      const over = uncovered ? undefined : [[.1, .2], [.9, .8]].map(([x, y]) => { const e = document.elementFromPoint(r.left + r.width * x, r.top + r.height * y); return e && (e.className || e.tagName) + ' < ' + (e.parentElement?.className ?? ''); });
      return { text: d.innerText.replace(/\s+/g, ' '), over, ok: uncovered && r.left >= s.left && r.right <= s.right && r.left >= 0 && r.right <= innerWidth
        && parts.length === 2 && parts.every(p => p.width > 4 && p.left >= r.left - 1 && p.right <= r.right + 1) };
    });
    return { level: strip.dataset.compact, doors };
  });
  // the running chip's popover, opened by the clicks above, stays until Esc or a click outside, over the doors: closed
  // first (its chip again), and waited for, so the doors are measured uncovered
  if (await pg.locator('.processes-pop').count()) await pg.click(`${id('plain-hud')} .processes`);
  check(await pg.waitForFunction(() => !document.querySelector('.processes-pop'), null, { timeout: 5000 }).then(() => true, () => false), 'the running list closes on its chip');
  await pg.mouse.move(5, 880); await pg.setViewportSize({ width: 1280, height: 900 }); await sleep(500);
  let doors = await doorsWhole();
  check(doors.doors.length === 2 && doors.doors.every(d => d.ok), `at 1280 px both doors are whole and uncovered: ${JSON.stringify(doors)}`);
  await pg.evaluate(() => { document.querySelector('.plain-hud-fit').style.maxWidth = '300px'; }); await sleep(500);
  doors = await doorsWhole();
  await pg.locator(id('plain-hud')).screenshot({ path: `${dir}/plain-hud-narrow.png` });
  check(doors.level === '5' && doors.doors.length === 2 && doors.doors.every(d => d.ok), `squeezed, the doors wrap whole to a second row: ${JSON.stringify(doors)}`);
  await pg.evaluate(() => { document.querySelector('.plain-hud-fit').style.maxWidth = ''; }); await pg.setViewportSize({ width: 1400, height: 900 }); await sleep(300);
  await pg.screenshot({ path: `${dir}/plain.png` }); console.log('->', `${dir}/plain.png`);
} finally { await b.close(); server.kill(); for (const w of workers) w.kill(); rmSync(CLAUDE, { recursive: true, force: true }); for (let i = 0; i < 40 && (await up()); i++) await sleep(250); }
console.log(failures ? `${failures} FALLOS` : 'todo OK'); process.exit(failures ? 1 : 0);
