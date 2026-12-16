// QA of the git window's «Pull requests» side page (GitClient.tsx, git/window.ts): the tab opens its lists on the left,
// full height, where the «Página» window goes, in front of the git window; a maximized git window steps back; rows keep
// their click and right-click link menu; ×, Esc and the tab close it; ⌘K's «Pull requests» (openGit view 'prs') opens it.
// With its own server in an empty test shelter and Playwright, git.prsBoard and git.github stubbed. Screenshots.
// Needs the built client (npx vite build). Usage: node scripts/qa-git-prs-side.mjs [screenshots-folder]   (SHELTER_PUERTO_QA, 3798)
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withToken } from './token.mjs';
const ROOT = path.resolve(import.meta.dirname, '..');
const [dir = '_capturas'] = process.argv.slice(2); mkdirSync(dir, { recursive: true });
const PORT = Number(process.env.SHELTER_PUERTO_QA || 3798);
const DATA = mkdtempSync(path.join(os.tmpdir(), 'ws-git-prs-')); process.env.SHELTER_DATOS = DATA;
const server = spawn(process.execPath, ['--import', 'tsx', 'server/main.ts'], { cwd: ROOT, env: { ...process.env, SHELTER_DATOS: DATA, SHELTER_PUERTO: String(PORT), SHELTER_SALIR_SIN_CLIENTES: '1' }, stdio: 'ignore' });
let failures = 0;
const check = (ok, text) => { console.log((ok ? 'OK   ' : 'FALLO ') + text); if (!ok) failures++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
for (let i = 0; i < 120 && !(await fetch(`http://127.0.0.1:${PORT}/salud`).then(() => true, () => false)); i++) await sleep(250);
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const pg = await b.newPage({ viewport: { width: 1600, height: 1000 } });
  pg.on('pageerror', e => check(false, 'page error: ' + e.message));
  await pg.goto(withToken(`http://127.0.0.1:${PORT}`), { waitUntil: 'load' });
  await pg.waitForFunction(() => typeof window.__ready === 'function', null, { timeout: 60000 });
  await pg.evaluate(async () => {
    await window.__ready(); await window.__client.action('save', { patch: { doneWelcome: true } }); window.__game.set({ panel: null, panelData: null });
    const now = Date.now(), pr = (n, state = 'open') => ({ number: n, title: 'PR ' + n, url: 'https://github.com/o/r/pull/' + n, repo: 'o/r', branch: 'QA-' + n, base: 'main', state, updated: now - n * 60000, additions: 10, deletions: 2 });
    const c = window.__client, orig = c.action.bind(c);
    c.action = (n, d) => n === 'git.prsBoard' ? Promise.resolve({ prs: [pr(1), pr(2, 'draft'), pr(3, 'merged')] })
      : n === 'git.github' ? Promise.resolve({ source: 'local', total: 0, days: [], ts: now, prs: { toReview: [{ number: 9, title: 'Review me', url: 'https://github.com/o/r/pull/9', repo: 'o/r', draft: false, updated: now }], nReview: 1 } })
      : orig(n, d);
    window.__git.openGit({ view: 'changes' });
  });
  await sleep(600);
  const side = () => pg.evaluate(() => {
    const w = document.querySelector('.git-prs-side'), g = document.querySelector('.window-git');
    if (!w) return null;
    const a = w.getBoundingClientRect();
    return { left: Math.round(a.left), height: Math.round(a.height), front: +getComputedStyle(w).zIndex > +getComputedStyle(g).zIndex, rows: w.querySelectorAll('.gg-prs li').length, gitMax: g.classList.contains('maximized') };
  });
  check(!(await side()), 'closed until the tab is clicked');
  check(!(await pg.$('.gc-tab.active:has-text("Pull requests")')) && !!(await pg.$('.gc-tab:has-text("Pull requests")')), 'the git window still has its «Pull requests» tab');
  await pg.click('.gc-tab:has-text("Pull requests")'); await sleep(600);
  let s = await side();
  check(!!s && s.left < 60 && s.height > 800 && s.front && s.rows === 4, 'the tab opens a side page on the left, full height, in front: ' + JSON.stringify(s));
  check(await pg.$eval('.window-git .gc-tab.active', x => x.textContent !== 'Pull requests'), 'the git window keeps its own view');
  await pg.screenshot({ path: `${dir}/git-prs-1.png` }); console.log('->', `${dir}/git-prs-1.png`);
  await pg.click('.git-prs-side .gg-prs li >> nth=1', { button: 'right' }); await sleep(300);
  check(!!(await pg.$('.options-link')), 'a right click on a row opens the link menu');
  await pg.keyboard.press('Escape'); await sleep(200);
  await pg.click('.git-prs-side .buttons-window .console-x'); await sleep(300);
  check(!(await side()), '× closes it');
  await pg.evaluate(() => window.__git.windowGit.set({ maximized: true }));
  await pg.click('.gc-tab:has-text("Pull requests")'); await sleep(500);
  s = await side();
  check(!!s && !s.gitMax && s.front, 'from a maximized git window: it steps back and the page shows in front: ' + JSON.stringify(s));
  await pg.click('.git-prs-side .vt-title'); await pg.keyboard.press('Escape'); await sleep(300);
  check(!(await side()), 'Esc closes it');
  await pg.click('.gc-tab:has-text("Pull requests")'); await sleep(300); await pg.click('.gc-tab:has-text("Pull requests")'); await sleep(300);
  check(!(await side()), 'the tab toggles it');
  await pg.evaluate(() => window.__git.openGit({ view: 'prs' })); await sleep(500);
  check(!!(await side()), 'openGit({ view: \'prs\' }) (⌘K) opens it');
} finally { await b.close(); server.kill(); }
console.log(failures ? `${failures} FALLOS` : 'todo OK'); process.exit(failures ? 1 : 0);
