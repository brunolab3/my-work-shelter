// QA of the intercom's «Actions» section (Dialog.tsx) on a hologram with pages + PRs (with their diff sizes) + pre-flight + scheduled at once,
// with its own server in a test shelter and Playwright: the four buttons in order of importance right under the
// dweller's data; each list opens over the intercom at its button, as big as its rows (a few: no empty panel; many: all
// the room on its side of the button, scrolling), maximized too; one at a time (the talkers' list and the capabilities
// menu too) and Esc closes it before the intercom; with forty scheduled ones (⏳, 📦, next window, to other rooms) every row's buttons
// reachable; in the plain client, the same inside the conversation's frame; the room's dweller's ⏰ list grouped
// by hologram. Task pages: an unlinked plan in the worktree's tmp/plans is listed, compares and logs are not, and the
// hologram with no conversation open lists it too, with the answers its conversations share. The ⑂ list's board row opens
// the task's deployment board, and Esc there comes back to the intercom. A huge entry (an 18 MB pasted log) renders folded,
// and one the server cut opens its full text in the page window (shared/longText.ts). Screenshots of each.
// Needs the built client (npx vite build). Usage: node scripts/qa-intercom-actions.mjs [screenshots-folder]   (SHELTER_PUERTO_QA, 3797)
import { chromium } from 'playwright';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const ROOT = path.resolve(import.meta.dirname, '..');
import { withToken } from './token.mjs';
const [dir = '_capturas'] = process.argv.slice(2); mkdirSync(dir, { recursive: true });
const PORT = Number(process.env.SHELTER_PUERTO_QA || 3797);
const DATA = mkdtempSync(path.join(os.tmpdir(), 'ws-acciones-')); process.env.SHELTER_DATOS = DATA;
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'P', GIT_AUTHOR_EMAIL: 'p@x.example', GIT_COMMITTER_NAME: 'P', GIT_COMMITTER_EMAIL: 'p@x.example' };
const sh = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8', env: ENV }).trim();
const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'ws-acciones-repos-')));
const repo = path.join(base, 'tienda'); mkdirSync(repo); sh(repo, 'init', '-q', '-b', 'main');
writeFileSync(path.join(repo, 'README'), 'tienda'); sh(repo, 'add', '.'); sh(repo, 'commit', '-q', '-m', 'inicio');
const wt = path.join(repo, '.claude/worktrees/shelter-qa-7'); sh(repo, 'worktree', 'add', '-q', '-b', 'QA-7-carrito', wt);
const full = path.join(DATA, 'uploads', '2026-12-21', 'full-qa.txt'); mkdirSync(path.dirname(full), { recursive: true }); writeFileSync(full, 'the whole Jenkins log\n'.repeat(1000));
const pages = [1, 2, 3, 4, 5, 6].map(i => { const f = path.join(base, `plan-${i}.html`); writeFileSync(f, `<h1>Plan ${i}</h1>`); return f; });
// the task's own folders (server/taskPages.ts): listed without being linked, except compares and logs
for (const [r, text] of [['tmp/plans/unlinked-plan.md', '# Plan'], ['tmp/compare-QA-7.html', '<h1>c</h1>'], ['tmp/logs/gate.md', 'log']]) { mkdirSync(path.dirname(path.join(wt, r)), { recursive: true }); writeFileSync(path.join(wt, r), text); }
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
  await pg.evaluate(async r => { await window.__ready(); await window.__client.action('recruit', { path: r }); await window.__client.action('save', { patch: { doneWelcome: true } }); window.__game.set({ panel: null, panelData: null }); }, repo);
  await pg.waitForFunction(w => window.__game.get().copies.some(c => c.copy?.path === w), wt, { timeout: 90000 });
  const holo = await pg.evaluate(w => window.__game.get().copies.find(c => c.copy?.path === w), wt);
  console.log('copy', holo.id, holo.room);
  await pg.evaluate(([holo, wt, pages, full]) => {
    const now = Date.now();
    const c = window.__client, orig = c.action.bind(c);
    const pr = (number, branch, state = 'open', additions = 120, deletions = 30) => ({ number, title: 'Carrito: parte ' + number, url: `https://github.com/acme/tienda/pull/${number}`, repo: 'acme/tienda', branch, state, updated: 0, base: 'main', additions, deletions, changedFiles: 4 });
    // #8 is outsized (3200 changed lines: over the limit)
    const prs = [pr(7, 'QA-7-carrito'), pr(8, 'QA-7-carrito-2', 'draft', 2400, 800), pr(6, 'QA-7-base', 'merged')];
    c.action = (n, d) => n === 'git.prsBoard' ? Promise.resolve({ prs }) : orig(n, d);
    window.__board.set({ prs });
    const sess = { id: 'qa_s', claudeId: 'qa_c', dwellerId: holo.copy.authorId, roomId: holo.room, cwd: wt, state: 'finished', activity: null, unread: false, title: 'QA carrito', pending: 0, helpers: [], tools: 0, turns: 1, created: now, updated: now, model: 'claude-opus-5-5' };
    const entries = [...pages.map((p, i) => ({ id: 'e' + i, ts: now - i * 1000, type: 'asistente', text: `Plan: [plan ${i + 1}](${p})` })),
      { id: 'cmp', ts: now - 500, type: 'asistente', text: `Compare: [c](${wt}/tmp/compare-QA-7.html)` }];
    const prog = (id, h, m) => ({ id, created: now, when: now + h * 3600e3, requested: '', message: m, origin: { roomId: holo.room, sessionId: 'qa_s', claudeId: 'qa_c' }, target: { type: 'conversation', roomId: holo.room, sessionId: 'qa_s', claudeId: 'qa_c', cwd: wt, title: 'QA carrito' } });
    // an 18 MB pasted log the server did not cut (the client folds it) and one it cut, with its full text on disk
    const huge = Array.from({ length: 400000 }, (_, i) => `[10:14:00] Jenkins console line ${i}`).join('\n');
    entries.push({ id: 'huge', ts: now - 300, type: 'usuario', text: huge, question: true },
      { id: 'cut', ts: now - 200, type: 'usuario', text: 'head of the log\n\n… 399000 lines (18.0 MB) left out …\n\ntail of the log', cut: { lines: 399000, file: full } });
    window.__live.set(e => ({ sessions: { ...e.sessions, qa_s: sess }, entries: { ...e.entries, qa_s: entries }, scheduled: [prog('p1', 20, 'Revisar el carrito el lunes'), prog('p2', 50, 'Mirar CI')] }));
    window.__game.set({ talkingWith: holo.id });
  }, [holo, wt, pages, full]);
  await pg.waitForSelector('.console-actions', { timeout: 15000 });
  await sleep(2500);
  const side = async n => { await pg.screenshot({ path: `${dir}/${n}.png`, timeout: 120000 }); console.log('->', `${dir}/${n}.png`); };
  // the huge entries: folded, never drawn whole; «open full text» opens the cut one's file in the page window
  check(await pg.$eval('[data-entry="huge"]', x => x.textContent.length < 25000 && !!x.querySelector('pre')), 'an 18 MB entry renders folded, in plain text');
  await pg.click('.console .full-text');
  check(await pg.waitForFunction(() => window.__browsers.browsers.get().list.some(b => /full-qa\.txt/.test(b.title ?? b.url ?? '')), null, { timeout: 10000 }).then(() => true, () => false), '«open full text» opens the full text in the page window');
  await pg.screenshot({ path: `${dir}/00-huge-entry.png`, timeout: 120000 });
  await pg.evaluate(() => window.__browsers.browsers.set(e => ({ list: e.list.filter(b => !/full-qa/.test(b.title ?? b.url ?? '')) })));
  const buttons = await pg.$$eval('.console-actions .console-x', l => l.map(x => x.textContent).filter(x => !x.startsWith('⚑')));
  check(/📄/.test(buttons[0]) && /⑂/.test(buttons[1]) && /✈/.test(buttons[2]) && /⏰/.test(buttons[3]) && buttons.length === 4, 'pages, PRs, pre-flight and scheduled, in that order: ' + buttons.join(' | '));
  check(await pg.$eval('.pages-main', e => e.nextElementSibling?.classList.contains('prs-copia')), 'the PRs button right under the pages');
  await pg.click('.prs-copia > .console-x'); await sleep(300);
  const order = await pg.$$eval('.prs-copia .pages-list .page-name', l => l.slice(1).map(x => x.textContent.match(/#(\d+)/)[1]).join(','));
  check(order === '8,7,6', 'the PRs list newest first: ' + order);
  await pg.click('.prs-copia > .console-x'); await sleep(200);
  await pg.click('.pages-main > .console-x'); await sleep(600);
  const names = await pg.$$eval('.pages-list .page-name', l => l.map(x => x.textContent));
  check(names.includes('unlinked-plan.md') && !names.some(n => /compare|gate/.test(n)) && names.length === 7, 'task pages: the unlinked plan listed, no compare nor log: ' + names.join(', '));
  const folders = await pg.$$eval('.pages-list .pages-group', l => l.map(x => x.textContent));
  check(folders.length === 2 && folders.some(f => f.startsWith('📁 tmp/plans')), 'one 📁 per folder, the worktree\'s relative: ' + folders.join(' | '));
  check(await pg.$$eval('.pages-list li:not(.pages-group)', l => l.every(x => !x.textContent.includes('📁'))), 'no 📁 in the page rows');
  // opening a page marks it seen (still to review); the others stay «not opened»
  await pg.evaluate(() => [...document.querySelectorAll('.pages-list .page-name')].find(x => x.textContent === 'plan-2.html').click());
  await sleep(800);
  await pg.click('.pages-main > .console-x'); await sleep(400);
  const states = await pg.$$eval('.pages-list li:not(.pages-group)', l => Object.fromEntries(l.map(x => [x.querySelector('.page-name').textContent, x.className])));
  check(states['plan-2.html'] === 'page-seen' && states['plan-1.html'] === 'page-new', 'opened: seen; the rest not opened: ' + JSON.stringify(states));
  check(/📄 ●6(Pages|Páginas) · 0\/7 ✓/.test(await pg.$eval('.pages-main > .console-x', b => b.textContent)), 'the pending count stays, the not-opened ones beside it');
  await side('2b-paginas-vista');
  await pg.click('.pages-main > .console-x'); await sleep(200);
  check(await pg.$eval('.console-actions', a => a.getBoundingClientRect().top - [...a.parentElement.children].at(-2).getBoundingClientRect().bottom < 30), 'the section sits right under the dweller\'s data');
  // where the open list is: 'encima' (over the intercom or the plain frame, at its button, on top) or 'mal …'; and its
  // size: 'pocas' (all its rows, well under the intercom's height and width) or 'muchas' (all the room on its side of the
  // button, scrolling)
  const where = u => {
    const f = u.closest('.console, [data-intercom-frame]').getBoundingClientRect(), l = u.getBoundingClientRect(), b = u.parentElement.getBoundingClientRect();
    const inside = l.left >= f.left - 1 && l.right <= f.right + 1 && l.top >= f.top - 1 && l.bottom <= f.bottom + 1;
    // tall: all the room on its side of the button (it never covers it)
    const fits = u.scrollHeight <= u.clientHeight + 1, tall = l.height >= Math.max(f.bottom - b.bottom, b.top - f.top) - 16;
    const atButton = l.left <= b.right && l.right >= b.left && (Math.abs(l.top - b.bottom - 2) < 3 || Math.abs(l.bottom - b.top + 2) < 3);
    const top = u.contains(document.elementFromPoint(l.left + l.width / 2, l.top + l.height / 2));
    const size = fits && l.height < f.height * .6 && l.width < f.width * .9 ? 'pocas' : !fits && tall ? 'muchas' : 'otra';
    return (inside && atButton && top ? 'encima' : 'mal ' + JSON.stringify({ inside, atButton, top, l: [l.left, l.top, l.right, l.bottom], f: [f.left, f.top, f.right, f.bottom] })) + ' ' + size;
  };
  const spot = (sel = '.pages-list') => pg.$eval(sel, where);
  check(await pg.$eval('.prs-copia > .console-x', b => !!b.querySelector('.pr-size.outsized') && b.textContent.includes('⚠')), 'the closed PRs button shows ⚠ when one is outsized');
  await side('1-cerrado');
  for (const [sel, n] of [['.pages-main > .console-x', '2-paginas'], ['.prs-copia > .console-x', '3-prs'], ['.scheduled-session > .console-x', '4-programados']]) {
    await pg.click(sel); await sleep(400); const at = await spot(); check(at === 'encima pocas', n + ': the list opens over the intercom at its button, as big as its rows: ' + at); await side(n);
    if (n === '3-prs') {
      const sizes = await pg.$$eval('.pages-list .pr-size', l => l.map(x => (x.classList.contains('outsized') ? '!' : '') + x.textContent));
      check(sizes.length === 3 && sizes.filter(x => x.startsWith('!⚠')).length === 1 && sizes.some(x => x.includes('+2.4k −800')) && sizes.some(x => x === '+120 −30'), 'each PR row shows its size, the outsized one with ⚠: ' + sizes.join(' | '));
    }
    await pg.click(sel); await sleep(200);
  }
  await pg.evaluate(() => { const hid = window.__game.get().talkingWith; window.__intercoms.set(e => ({ list: e.list.map(v => v.place === hid ? { ...v, maximized: true } : v) })); });
  await sleep(800); await side('5-max');
  await pg.click('.pages-main > .console-x'); await sleep(400); let at = await spot(); check(at === 'encima pocas', 'maximized: at its button, as big as its rows: ' + at); await side('6-max-paginas'); await pg.click('.pages-main > .console-x');
  await pg.click('.scheduled-session > .console-x'); await sleep(400); at = await spot(); check(at === 'encima pocas', 'maximized: the scheduled list at its button, as big as its rows: ' + at); await side('7-max-programados'); await pg.click('.scheduled-session > .console-x');
  await pg.evaluate(() => { const hid = window.__game.get().talkingWith; window.__intercoms.set(e => ({ list: e.list.map(v => v.place === hid ? { ...v, maximized: false } : v) })); });
  // a short window: still over the intercom at its button
  await pg.setViewportSize({ width: 1400, height: 640 }); await sleep(800);
  await pg.click('.scheduled-session > .console-x'); await sleep(400); at = await spot(); check(at.startsWith('encima'), 'short window: the scheduled list over the intercom at its button: ' + at); await side('8-bajo-programados'); await pg.click('.scheduled-session > .console-x');
  await pg.click('.pages-main > .console-x'); await sleep(400); at = await spot(); check(at.startsWith('encima'), 'short window: the pages list over the intercom at its button: ' + at); await side('9-bajo-paginas');
  await pg.click('.pages-main > .console-x'); await sleep(200);
  await pg.setViewportSize({ width: 1600, height: 1000 }); await sleep(800);
  // one at a time: opening another closes the open one, the talkers' list and the capabilities menu too
  const lists = () => pg.$$eval('.console .pages-list, .console .console-who-list', l => l.map(x => x.className));
  // (the pages list covers the buttons under it: PRs first, then the pages above it)
  await pg.click('.prs-copia > .console-x'); await sleep(300);
  await pg.click('.pages-main > .console-x'); await sleep(300);
  let open = await lists(); check(open.length === 1 && (await pg.$('.pages-main .pages-list')), 'PRs, then pages: only the pages list is open: ' + open.join(' | '));
  await pg.click('.console-who > button'); await sleep(300);
  open = await lists(); check(open.length === 1 && /console-who-list/.test(open[0]), 'then the talkers: only their list: ' + open.join(' | '));
  at = await spot('.console-who-list'); check(at === 'encima pocas', 'the talkers\' list at its chip, as big as its rows: ' + at); await side('9b-quien');
  await pg.click('[data-testid="caps-chip"]'); await sleep(300);
  open = await lists(); check(open.length === 1 && /caps-list/.test(open[0]), 'then the capabilities menu: only it: ' + open.join(' | '));
  at = await spot('.caps-list'); check(at.startsWith('encima'), 'the capabilities menu at its chip, over the intercom: ' + at); await side('9c-capacidades');
  await pg.keyboard.press('Escape'); await sleep(300);
  check(!(await lists()).length && await pg.$('.console'), 'Esc closes the capabilities menu, the intercom stays');
  await pg.click('.pages-main > .console-x'); await sleep(300);
  await pg.keyboard.press('Escape'); await sleep(300);
  check(!(await lists()).length && await pg.$('.console'), 'Esc closes the pages list, the intercom stays');
  // over the COM chips: the intercom lifts above the bar while a list is open
  await pg.click('.pages-main > .console-x'); await sleep(300);
  check(await pg.$eval('.console', c => getComputedStyle(c).zIndex === '100001'), 'with a list open the intercom lifts over the bar');
  await pg.click('.pages-main > .console-x'); await sleep(200);
  // many scheduled ones (forty: ⏳ after the turn, 📦 packed, next window, dated, to other rooms): every row's buttons reachable,
  // in a short window and in a normal one, scrolling inside the list when it doesn't fit
  await pg.evaluate(() => {
    const now = Date.now(), wt = window.__live.get().sessions.qa_s.cwd, room = window.__live.get().sessions.qa_s.roomId;
    const target = { type: 'conversation', roomId: room, sessionId: 'qa_s', claudeId: 'qa_c', cwd: wt, title: 'QA carrito' };
    const origin = { roomId: room, sessionId: 'qa_s', claudeId: 'qa_c' };
    const prog = (i, extra) => ({ id: 'm' + i, created: now + i, when: now + (i + 1) * 3600e3, requested: '', message: `Mensaje programado número ${i}: revisar el carrito, los tests y el despliegue antes del lunes`, origin, target, ...extra });
    const part = n => ({ kind: 'ci', text: 'CI ' + n });
    window.__live.set(e => ({ ...e, scheduled: [
      prog(0, { afterTurn: true }), prog(1, { afterTurn: true, pr: { url: 'https://github.com/acme/tienda/pull/7', label: 'acme/tienda#7', parts: [part(1), part(2), part(3)] } }),
      prog(2, { afterTurn: true, pr: { url: 'https://github.com/acme/tienda/pull/8', label: 'acme/tienda#8', parts: [part(1)] } }),
      prog(3, { nextWindow: true }), prog(4, { nextWindow: true }), prog(5, { overLimit: true, target: { type: 'room', room: 'plataforma-de-pagos', key: 'una-tarea-con-una-clave-bastante-larga' } }),
      prog(6, {}), prog(7, {}), prog(8, { target: { type: 'room', room: 'logistics', thread: 'cleanup' } }), prog(9, {}),
      ...Array.from({ length: 30 }, (_, i) => prog(10 + i, {})) ] }));
  });
  const reachable = () => pg.$eval('.pages-list', u => {
    // only the list scrolls (scrollIntoView would also scroll the intercom's clipping box and hide the problem)
    const c = { left: 0, top: 0, right: innerWidth, bottom: innerHeight }, bad = u.scrollWidth > u.clientWidth + 1 ? ['scrolls sideways'] : [];
    for (const [i, li] of [...u.children].entries()) for (const b of li.querySelectorAll('button')) {
      u.scrollTop = Math.max(0, li.offsetTop + li.offsetHeight - u.clientHeight);
      const r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
      const inside = r.left >= c.left - 1 && r.right <= c.right + 1 && r.top >= c.top - 1 && r.bottom <= c.bottom + 1;
      if (!inside || document.elementFromPoint(x, y) !== b) bad.push(`row ${i} ${b.textContent}${inside ? '' : ' outside'}`);
    }
    return bad;
  });
  for (const [w, h, n, max] of [[1400, 640, 'a-bajo'], [1600, 1000, 'b-normal'], [1000, 560, 'c-pequeño'], [1400, 640, 'd-max-bajo', true], [1600, 1000, 'e-max', true]]) {
    await pg.evaluate(max => { const hid = window.__game.get().talkingWith; window.__intercoms.set(e => ({ list: e.list.map(v => v.place === hid ? { ...v, maximized: max } : v) })); }, !!max);
    await pg.setViewportSize({ width: w, height: h }); await sleep(800);
    await pg.click('.scheduled-session > .console-x'); await sleep(400);
    await pg.$eval('.pages-list', u => { u.scrollTop = 0; });
    await side(`10${n}-muchos-programados`);
    const bad = await reachable();
    check(!bad.length, `${w}×${h}: every scheduled row's buttons visible and clickable` + (bad.length ? ': ' + bad.join(', ') : ''));
    const at = await spot(); check(at === 'encima muchas', `${w}×${h}${max ? ' maximized' : ''}: the scheduled list over the intercom at its button, as tall as it has room for, scrolling: ` + at);
    await side(`10${n}-muchos-programados-fin`);
    await pg.click('.scheduled-session > .console-x'); await sleep(200);
  }
  // the room's dweller lists the whole room by hologram: the main copy first (with one of a removed worktree), then the task
  await pg.setViewportSize({ width: 1600, height: 1000 });
  await pg.evaluate(([holo, wt]) => {
    const now = Date.now(), to = (id, h, target) => ({ id, created: now, when: now + h * 3600e3, requested: '', message: 'Mensaje ' + id, origin: { roomId: holo.room }, target });
    window.__live.set(e => ({ ...e, sessions: {}, scheduled: [to('w1', 1, { type: 'conversation', roomId: holo.room, cwd: wt }), to('m1', 2, { type: 'room', room: holo.room }),
      to('g1', 3, { type: 'conversation', roomId: holo.room, cwd: wt.replace(/qa-7$/, 'gone-1') }), to('w2', 4, { type: 'room', room: holo.room, key: 'QA-7' })] }));
    window.__game.set({ talkingWith: 'room:' + holo.room });
  }, [holo, wt]);
  await sleep(1500);
  await pg.click('.scheduled-session > .console-x'); await sleep(400);
  const rows = await pg.$$eval('.scheduled-list li', l => l.map(x => x.classList.contains('scheduled-group') ? '# ' + x.textContent : x.querySelector('.page-name')?.textContent));
  check(JSON.stringify(rows) === JSON.stringify(['# Main copy · 2', 'Mensaje m1', 'Mensaje g1', '# ◇ QA-7 · 2', 'Mensaje w1', 'Mensaje w2']) || JSON.stringify(rows) === JSON.stringify(['# Copia principal · 2', 'Mensaje m1', 'Mensaje g1', '# ◇ QA-7 · 2', 'Mensaje w1', 'Mensaje w2']), 'the room\'s list by hologram, main copy first: ' + JSON.stringify(rows));
  await side('11-sala-por-holograma');
  // the hologram with no conversation open: its task's pages; validated there, the conversation sees it answered
  await pg.evaluate(holo => { window.__live.set(e => ({ ...e, sessions: {}, scheduled: [] })); window.__game.set({ talkingWith: holo.id }); }, holo);
  await sleep(1500);
  await pg.click('.pages-main > .console-x'); await sleep(600);
  check((await pg.$$eval('.pages-list .page-name', l => l.map(x => x.textContent))).join() === 'unlinked-plan.md', 'hologram without a conversation: its task\'s pages');
  await side('12-holograma-paginas');
  await pg.evaluate(() => { const li = [...document.querySelectorAll('.pages-list li')].find(x => x.textContent.includes('unlinked-plan.md')); [...li.querySelectorAll('button')].find(b => b.textContent.includes('✓')).click(); });
  await sleep(300);
  const answers = await pg.evaluate(() => JSON.parse(localStorage.getItem('shelter.pageAnswers') || '{}'));
  check(Object.keys(answers['task:QA-7'] ?? {}).some(k => k.endsWith('unlinked-plan.md')), 'validated from the hologram: kept as the task\'s answer');
  // the ⑂ list's first row opens the task's board (only its PRs); Esc there brings this intercom back
  await pg.click('.prs-copia > .console-x'); await sleep(400);
  check(await pg.$eval('.pages-list li:first-child', li => li.classList.contains('prs-board')), 'the PRs list starts with its board row');
  await pg.click('.pages-list .prs-board .page-name');
  check(await pg.waitForFunction(() => document.querySelectorAll('.card-pr').length === 3, null, { timeout: 15000 }).then(() => true, () => false), 'the task\'s board, with its 3 PRs');
  check(await pg.evaluate(() => { const d = window.__game.get().panelData; return d?.view === 'deployment' && d?.task === 'QA-7'; }), 'opened as QA-7\'s board');
  await pg.screenshot({ path: `${dir}/13-tablero-tarea.png`, timeout: 120000 });
  await pg.keyboard.press('Escape'); await sleep(800);
  const after = await pg.evaluate(() => ({ panel: window.__game.get().panel, talking: window.__game.get().talkingWith }));
  check(!after.panel && after.talking === holo.id, 'Esc: the board closes and the intercom comes back: ' + JSON.stringify(after));
  // the plain client: the conversation is docked with the rail on the right; the lists open inside its frame at their
  // button, as big as their rows; one at a time and Esc closes them there too
  const pp = await b.newPage({ viewport: { width: 1600, height: 1000 } });
  pp.on('pageerror', e => check(false, 'plain page error: ' + e.message));
  await pp.goto(withToken(`http://127.0.0.1:${PORT}/plain.html`), { waitUntil: 'load' });
  await pp.waitForFunction(() => !!window.__live?.get().state, null, { timeout: 30000 });
  await pp.evaluate(([holo, wt, pages]) => {
    const now = Date.now();
    const sess = { id: 'qa_p', claudeId: 'qa_pc', dwellerId: holo.copy.authorId, roomId: holo.room, cwd: wt, state: 'finished', activity: null, unread: false, title: 'QA plain', pending: 0, helpers: [], tools: 0, turns: 1, created: now, updated: now, model: 'claude-opus-5-5' };
    const entries = pages.map((p, i) => ({ id: 'e' + i, ts: now - i * 1000, type: 'asistente', text: `Plan: [plan ${i + 1}](${p})` }));
    const target = { type: 'conversation', roomId: holo.room, sessionId: 'qa_p', claudeId: 'qa_pc', cwd: wt, title: 'QA plain' };
    window.__live.set(e => ({ sessions: { ...e.sessions, qa_p: sess }, entries: { ...e.entries, qa_p: entries }, scheduled: [{ id: 'pp1', created: now, when: now + 7200e3, requested: '', message: 'Revisar el carrito', origin: { roomId: holo.room, sessionId: 'qa_p', claudeId: 'qa_pc' }, target }] }));
  }, [holo, wt, pages]);
  await pp.click('[data-testid="plain-tab-rooms"]').catch(() => {});
  await pp.click('.plain-task').catch(() => {});
  check(await pp.waitForSelector('.plain-rail .pages-main > .console-x', { timeout: 15000 }).then(() => true, () => false), 'plain: the rail shows the pages button');
  const plainSpot = sel => pp.$eval(sel, where);
  await pp.click('.plain-rail .pages-main > .console-x'); await sleep(400);
  let pat = await plainSpot('.pages-list'); check(pat === 'encima pocas', 'plain: the pages list inside the frame at its button, as big as its rows: ' + pat);
  await pp.screenshot({ path: `${dir}/14-plain-paginas.png` }); console.log('->', `${dir}/14-plain-paginas.png`);
  await pp.evaluate(() => { const s = window.__live.get().sessions.qa_p, now = Date.now();
    window.__live.set({ scheduled: [{ id: 'pp1', created: now, when: now + 7200e3, requested: '', message: 'Revisar el carrito', origin: { roomId: s.roomId, sessionId: 'qa_p', claudeId: 'qa_pc' }, target: { type: 'conversation', roomId: s.roomId, sessionId: 'qa_p', claudeId: 'qa_pc', cwd: s.cwd, title: 'QA plain' } }] }); });
  await sleep(300);
  // (the pages list covers the buttons under it)
  await pp.$eval('.plain-rail .scheduled-session > .console-x', b => b.click()); await sleep(300);
  check((await pp.$$('[data-intercom-frame] .pages-list')).length === 1 && await pp.$('.scheduled-list'), 'plain: opening the scheduled closes the pages');
  await pp.click('[data-testid="caps-chip"]'); await sleep(300);
  const capsSpot = await plainSpot('.caps-list');
  check((await pp.$$('[data-intercom-frame] .pages-list')).length === 1 && capsSpot.startsWith('encima'), 'plain: the capabilities menu alone, inside the frame at its chip, over the composer: ' + capsSpot);
  await pp.screenshot({ path: `${dir}/15-plain-capacidades.png` }); console.log('->', `${dir}/15-plain-capacidades.png`);
  await pp.keyboard.press('Escape'); await sleep(300);
  check(!(await pp.$('[data-intercom-frame] .pages-list')) && await pp.$('[data-intercom-frame]'), 'plain: Esc closes it, the conversation stays');
  // many scheduled ones in a short window: as tall as the frame, scrolling
  await pp.setViewportSize({ width: 1400, height: 640 });
  await pp.evaluate(() => { const s = window.__live.get().sessions.qa_p, now = Date.now();
    const target = { type: 'conversation', roomId: s.roomId, sessionId: 'qa_p', claudeId: 'qa_pc', cwd: s.cwd, title: 'QA plain' };
    window.__live.set({ scheduled: Array.from({ length: 14 }, (_, i) => ({ id: 'pm' + i, created: now + i, when: now + (i + 1) * 3600e3, requested: '', message: `Mensaje programado número ${i}: revisar el carrito y los tests`, origin: { roomId: s.roomId, sessionId: 'qa_p', claudeId: 'qa_pc' }, target })) }); });
  await sleep(500);
  await pp.click('.plain-rail .scheduled-session > .console-x'); await sleep(400);
  pat = await plainSpot('.scheduled-list'); check(pat === 'encima muchas', 'plain: many scheduled, as tall as the frame, scrolling: ' + pat);
  await pp.screenshot({ path: `${dir}/16-plain-muchos-programados.png` }); console.log('->', `${dir}/16-plain-muchos-programados.png`);
  await pp.keyboard.press('Escape'); await sleep(200);
} finally { await b.close(); server.kill(); }
process.exit(failures ? 1 : 0);
