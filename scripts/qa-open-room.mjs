// QA of «Open room» (web/src/ui/openRoom.ts, shared/openRoom.ts) in the plain client: a room carries its GitHub origin;
// ⌘K offers «Open room for owner/name» for a repo with no room and «Go to the room» for one with it; Enter opens the
// Main Gate's clone step for that repo (nothing is cloned: Esc backs out); a notice with a repo offers «Open room»; the
// Review board offers it for a PR whose repo has no room (a board stood in); the Deploy and Jira boards (DEMO without
// GitHub and Jira in DEMO) for a selected PR in a repo with no room. Saves one screenshot per step.
// Own server in an empty test shelter with one git repo (origin github.com/qa/qa-alpha) as its repos root, no Claude
// sessions, no GitHub. Needs the built client (npx vite build). Usage: node scripts/qa-open-room.mjs [screenshots-folder]
//   (SHELTER_PUERTO_QA, 3798)
import { chromium } from 'playwright';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withToken } from './token.mjs';
const ROOT = path.resolve(import.meta.dirname, '..');
const [dir = '_capturas/open-room'] = process.argv.slice(2); mkdirSync(dir, { recursive: true });
const PORT = Number(process.env.SHELTER_PUERTO_QA || 3798);
const DATA = mkdtempSync(path.join(os.tmpdir(), 'ws-open-room-')); process.env.SHELTER_DATOS = DATA;
const REPOS = mkdtempSync(path.join(os.tmpdir(), 'ws-open-room-repos-')), ALPHA = path.join(REPOS, 'qa-alpha');
mkdirSync(ALPHA); execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: ALPHA });
execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/qa/qa-alpha.git'], { cwd: ALPHA });
const CLAUDE = mkdtempSync(path.join(os.tmpdir(), 'ws-open-room-claude-'));
const up = () => fetch(`http://127.0.0.1:${PORT}/salud`).then(() => true, () => false);
if (await up()) { console.error(`Port ${PORT} is taken: set SHELTER_PUERTO_QA`); process.exit(1); }
const server = spawn(process.execPath, ['--import', 'tsx', 'server/main.ts'], { cwd: ROOT, env: { ...process.env, CLAUDE_CONFIG_DIR: CLAUDE, SHELTER_DATOS: DATA, SHELTER_PUERTO: String(PORT), SHELTER_SALIR_SIN_CLIENTES: '1' }, stdio: 'ignore' });
let failures = 0;
const check = (ok, text) => { console.log((ok ? 'OK   ' : 'FAIL ') + text); if (!ok) failures++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const id = s => `[data-testid="${s}"]`;
for (let i = 0; i < 120 && !(await up()); i++) await sleep(250);
const b = await chromium.launch();
try {
  const pg = await b.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = []; pg.on('pageerror', e => errors.push(e.message));
  await pg.addInitScript(() => localStorage.setItem('shelter.language', 'en'));
  await pg.goto(withToken(`http://127.0.0.1:${PORT}/plain.html`), { waitUntil: 'load' });
  await pg.waitForFunction(() => !!window.__live?.get().state, null, { timeout: 30000 });
  await pg.evaluate(async root => {
    await window.__client.action('save', { patch: { doneWelcome: true, reposRoot: root } });
    for (const source of ['github', 'jira']) await window.__client.action('integration.mode', { source, mode: 'demo' });
  }, REPOS);
  const alpha = await pg.waitForFunction(() => Object.entries(window.__live.get().repos).find(([, r]) => r.github === 'qa/qa-alpha')?.[0], null, { timeout: 30000 }).then(h => h.jsonValue(), () => undefined);
  check(!!alpha, `the qa-alpha room carries its origin (repos[${alpha}].github)`);
  const panel = () => pg.evaluate(() => ({ panel: window.__game.get().panel, data: window.__game.get().panelData }));

  // ⌘K: a repo with no room, and one with it
  await pg.keyboard.press('Meta+k'); await pg.waitForSelector(id('plain-switcher'), { timeout: 5000 });
  await pg.keyboard.type('qa/new-repo'); await sleep(300);
  const row = pg.locator(id('plain-find-github:qa/new-repo'));
  check(await row.count() === 1 && /Open room for qa\/new-repo/.test(await row.textContent()), '⌘K «owner/name» with no room offers «Open room for qa/new-repo»');
  await pg.screenshot({ path: `${dir}/1-finder-open-room.png` });
  await row.click(); await sleep(600);
  const gate = await panel();
  check(gate.panel === 'gate' && gate.data?.repo === 'qa/new-repo', '… and opens the Main Gate for that repo');
  const input = pg.locator('.device input.field');
  check(await input.waitFor({ timeout: 10000 }).then(() => true, () => false) && (await input.inputValue()).endsWith('/new-repo'), '… straight on its clone step, its folder under the repos root');
  await pg.locator('.device').first().screenshot({ path: `${dir}/2-clone-step.png` });
  await pg.keyboard.press('Escape'); await sleep(400);
  check((await panel()).panel === null, 'Esc backs out of it: the panel closes, nothing cloned');
  await pg.keyboard.press('Meta+k'); await pg.waitForSelector(id('plain-switcher'), { timeout: 5000 });
  await pg.keyboard.type('github.com/qa/qa-alpha/pull/3'); await sleep(300);
  check(/Go to/.test(await pg.locator(id('plain-find-github:qa/qa-alpha')).textContent().catch(() => '')), '⌘K with a PR link of a repo with a room offers going to it');
  await pg.keyboard.press('Escape'); await sleep(200);

  // a notice with a repo (new reviews on a PR whose repo has no room)
  await pg.evaluate(() => window.__live.set(e => ({ notices: [...e.notices, { id: Date.now(), level: 'info', text: 'New review on PR #7 in qa/new-repo: that repo has no room in the shelter.', openRoom: 'qa/new-repo' }] }))); await sleep(300);
  const notice = pg.locator('.teletypes .teletype', { hasText: 'PR #7' });
  check(await notice.locator('button', { hasText: 'Open room' }).count() === 1, 'the notice offers «Open room»');
  await pg.screenshot({ path: `${dir}/3-notice.png` });
  await notice.locator('button', { hasText: 'Open room' }).click(); await sleep(500);
  check((await panel()).data?.repo === 'qa/new-repo' && await notice.count() === 0, '… which opens it and dismisses the notice');
  await pg.evaluate(() => window.__game.set({ panel: null, panelData: null })); await sleep(300);

  // the Review board: a PR whose repo has no room (the board is stood in: no GitHub here)
  await sleep(6000);   // after the server's first «off» broadcast
  await pg.evaluate(() => {
    const pr = { repo: 'qa/new-repo', number: 7, url: 'https://github.com/qa/new-repo/pull/7', title: 'QA PR', author: 'someone', draft: false, branch: 'b', head: 'abc', base: 'main', updated: Date.now(), requested: true, column: 'review' };
    window.__live.set({ reviews: { state: 'ok', reviews: [{ key: 'qa/new-repo#7', title: 'QA PR', column: 'review', prs: [pr], updated: Date.now(), started: false, missing: ['qa/new-repo'] }] } });
    window.__game.set({ panel: 'review', panelData: { roomId: 'review' } });
  }); await sleep(600);
  const reviewButton = pg.locator('.device .row-pr-review button', { hasText: 'Open room' });
  check(await reviewButton.count() === 1, 'the Review board offers «Open room» on a PR whose repo has no room');
  await pg.locator('.device').first().screenshot({ path: `${dir}/4-review-board.png` });
  await reviewButton.click(); await sleep(500);
  const fromReview = await panel();
  check(fromReview.panel === 'gate' && fromReview.data?.then?.type === 'aiReview' && fromReview.data.then.url.endsWith('/pull/7'), '… and its AI review starts once the room is made (then: aiReview)');
  await pg.evaluate(() => window.__game.set({ panel: null, panelData: null })); await sleep(300);

  // the Deploy board, DEMO without GitHub: a selected PR in a repo with no room
  await pg.click(id('plain-tab-deploy')); await sleep(1500);
  const deployButton = pg.locator(`${id('plain-deploy')} .button-bar button`, { hasText: 'Open room for' });
  check(await deployButton.count() === 1, 'the Deploy board offers «Open room for …» for the selected PR');
  await pg.screenshot({ path: `${dir}/5-deploy.png` });

  // the Jira board (Planning page), DEMO: a task whose PRs are in repos with no room
  await pg.click(id('plain-tab-planning')); await sleep(1500);
  for (let k = 0; k < 8 && !(await pg.locator(`${id('plain-planning')} .button-bar button`, { hasText: 'Open room for' }).count()); k++) { await pg.keyboard.press('ArrowRight'); await sleep(200); }
  check(await pg.locator(`${id('plain-planning')} .button-bar button`, { hasText: 'Open room for' }).count() > 0, 'the Jira board offers «Open room for …» for a task\'s PRs');
  await pg.screenshot({ path: `${dir}/6-jira.png` });
  check(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
} finally { await b.close(); server.kill(); for (let i = 0; i < 40 && (await up()); i++) await sleep(250); rmSync(CLAUDE, { recursive: true, force: true }); }
console.log(failures ? `${failures} FAILURES` : 'all OK'); process.exit(failures ? 1 : 0);
