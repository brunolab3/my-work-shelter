// QA of the Review room (shared/reviews.ts, server/reviewRoom.ts, web/src/world/rooms/review.ts, web/src/ui/Review.tsx),
// with a server of its own on a test shelter and Playwright. GitHub isn't connected there, so the board's data is made up
// in the page (the copies, their retirement and review_start are covered by server/reviewRoom.test.ts and
// server/mcpTools.test.ts):
// - the room exists in a new shelter, on floor 2 next to Communications, with its dweller; without GitHub the board
//   says so;
// - the wall screen shows three columns with each review (one PR) in its column, with its task's key when it has one;
// - ⌘K «PRs to review (n)» opens the board: three columns, the cards, the buttons; Enter on a card asks the server to
//   open that review (`revision.abrir`, captured), X is only offered once started;
// - a started review's hologram (the server publishes it as the Review room's worktree) stands in the Review room, its
//   tag with the task, its PR (repo#n), its own title and its column (a stacked PR of the same task, its own), and none appears in the repo's room; while its AI review (in that same copy and
//   conversation, server/prAiReview.ts) waits for the Overseer, that one hologram shows ⏳;
// - its conversation's intercom shows the PR and «Compare», and «📝 review page» (opening the draft's page) only once
//   its review has a page (`page`, AI or plain), and with no conversation open there the same buttons, from its copy's
//   folder, and no «💬 open conversation» (the page window's);
// - «💬 open conversation» on the board row opens the review's open conversation, resumes a closed one in a tab, and
//   does nothing when it has none;
// - a plain review's page (no AI review): «📝 review page» on its board row and «📝 Review page of …» in ⌘K open it;
// - a page window's bar has «💬 open conversation» (page.conversation, server/pageConversation.ts): a compare page
//   opened from an open conversation goes to it; one opened alone resumes the conversation that made it (compare
//   history) in its room dweller's intercom; a page no conversation made shows none.
// Needs the built client (npx vite build). Usage: node scripts/qa-review-room.mjs [screenshots-folder]   (SHELTER_PUERTO_QA, 3795)
import { chromium } from 'playwright';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withToken } from './token.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const [dir = '_capturas'] = process.argv.slice(2);
mkdirSync(dir, { recursive: true });
const PORT = Number(process.env.SHELTER_PUERTO_QA || 3795);
const DATA = mkdtempSync(path.join(os.tmpdir(), 'ws-review-'));
process.env.SHELTER_DATOS = DATA;   // the page's token (token.mjs)
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 't@shelter.example', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 't@shelter.example' };
const sh = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8', env: ENV }).trim();

// a repo room for one of the PRs (its holograms must not include the review's)
const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'ws-review-repos-')));
const repo = path.join(base, 'web');
mkdirSync(repo); sh(repo, 'init', '-q', '-b', 'main');
writeFileSync(path.join(repo, 'README'), 'web'); sh(repo, 'add', '.'); sh(repo, 'commit', '-q', '-m', 'start');

const server = spawn(process.execPath, ['--import', 'tsx', 'server/main.ts'], { cwd: ROOT, env: { ...process.env, SHELTER_DATOS: DATA, SHELTER_PUERTO: String(PORT), SHELTER_SALIR_SIN_CLIENTES: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
let output = ''; server.stdout.on('data', d => { output += d; }); server.stderr.on('data', d => { output += d; });
let failures = 0;
const check = (ok, text) => { console.log((ok ? 'OK   ' : 'FAIL ') + text); if (!ok) failures++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
for (let i = 0; i < 120 && !(await fetch(`http://127.0.0.1:${PORT}/salud`).then(() => true, () => false)); i++) await sleep(250);

const pr = (o) => ({ repo: 'acme/web', number: 12, url: `https://github.com/${o.repo ?? 'acme/web'}/pull/${o.number ?? 12}`, title: 'Cart totals with taxes', author: 'ana', draft: false, branch: 'QA-7-cart', head: 'a'.repeat(40), base: 'main', updated: Date.now(), requested: true, reviewed: false, column: 'review', ...o });
const FOLDER = path.join(DATA, 'salas', 'review', 'web-12');
const board = started => ({ state: 'ok', reviews: [
  { key: 'acme/web#12', task: 'QA-7', title: 'Cart totals with taxes', column: 'review', updated: 4, started, ...(started ? { folder: FOLDER } : {}), prs: [pr({})] },
  { key: 'acme/api#40', task: 'QA-7', title: 'Cart totals with taxes', column: 'review', updated: 3, started: false, prs: [pr({ repo: 'acme/api', number: 40, author: 'bob' })], missing: ['acme/api'] },
  { key: 'acme/web#13', task: 'QA-9', title: 'Checkout copy', column: 'changes', updated: 2, started: false, prs: [pr({ number: 13, branch: 'QA-9-copy', title: 'Checkout copy', requested: false, verdict: 'CHANGES_REQUESTED', column: 'changes' })] },
  { key: 'acme/web#14', title: 'Bump deps', column: 'approved', updated: 1, started: false, prs: [pr({ number: 14, branch: 'deps', title: 'Bump deps', requested: false, verdict: 'APPROVED', column: 'approved', draft: true })] },
] });

const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const pg = await b.newPage({ viewport: { width: 1600, height: 1000 } });
  const errors = [];
  pg.on('pageerror', e => errors.push(e.message));
  await pg.goto(withToken(`http://127.0.0.1:${PORT}`), { waitUntil: 'load' });
  await pg.waitForFunction(() => typeof window.__ready === 'function', null, { timeout: 60000 });
  await pg.evaluate(async r => { await window.__ready(); await window.__client.action('recruit', { path: r }); await window.__client.action('save', { patch: { doneWelcome: true } }); window.__game.set({ panel: null, panelData: null }); }, repo);
  const until = async (f, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await pg.waitForTimeout(200); } return false; };

  // ---- the room
  const rooms = await pg.evaluate(() => window.__live.get().state.rooms.map(s => ({ id: s.id, type: s.type, floor: s.floor, side: s.side, orden: s.orden })));
  const rev = rooms.find(s => s.id === 'review'), com = rooms.find(s => s.id === 'comms');
  check(rev?.type === 'review' && rev.floor === com.floor && rev.side === com.side && rev.orden === com.orden + 1, `the Review room stands next to Communications (${JSON.stringify(rev)})`);
  check(await pg.evaluate(() => window.__live.get().state.dwellers.some(h => h.roomId === 'review')), 'it has its dweller');
  check(await until(() => pg.evaluate(() => window.__live.get().reviews.state === 'off')), 'without GitHub the board says it is off');

  // ---- the wall screen
  await pg.evaluate(() => window.dispatchEvent(new CustomEvent('shelter:go', { detail: { roomId: 'review' } })));
  await pg.evaluate(bd => window.__live.set({ reviews: bd }), board(false));
  const shown = () => pg.evaluate(() => window.__shelter.rooms.find(s => s.id === 'review')?.userData.reviewScreen?.shown());
  check(await until(async () => (await shown())?.[1]?.length === 4), 'the wall screen paints the reviews');
  const sc = await shown();
  check(JSON.stringify(sc?.[1]?.map(r => [r[0], r[1]])) === JSON.stringify([['acme/web#12', 'review'], ['acme/api#40', 'review'], ['acme/web#13', 'changes'], ['acme/web#14', 'approved']]), `one card per PR in its column (${JSON.stringify(sc?.[1]?.map(r => [r[0], r[1]]))})`);
  check(sc?.[1]?.[0]?.[4] === sc?.[1]?.[1]?.[4] && sc?.[1]?.[0]?.[5]?.length === 1, 'two PRs of one task are two cards in its colour');

  // ---- the board, from ⌘K
  const opened = [];
  await pg.exposeFunction('__qaOpened', k => opened.push(k));
  await pg.evaluate(() => { const orig = window.__client.action.bind(window.__client); window.__client.action = (n, d) => n === 'review.open' ? (window.__qaOpened(d.key), Promise.resolve('s1')) : orig(n, d); });
  await pg.keyboard.press('Meta+KeyK');
  await pg.waitForSelector('.search input');
  await pg.keyboard.type('review');
  check(await until(async () => (await pg.$$eval('.row-search .txt', f => f.map(x => x.textContent))).some(x => /\(2\)/.test(x ?? ''))), '⌘K offers «PRs to review (2)»');
  await pg.$$eval('.row-search', f => f.find(x => /\(2\)/.test(x.querySelector('.txt')?.textContent ?? ''))?.click());
  check(await until(() => pg.$$eval('.kanban-col', c => c.length === 3)), 'the board opens with three columns');
  const cols = await pg.$$eval('.kanban-col', c => c.map(x => x.querySelectorAll('.card-issue').length));
  check(JSON.stringify(cols) === '[2,1,1]', `one card per PR (${JSON.stringify(cols)})`);
  check(await pg.$$eval('.kanban-col:first-child .card-issue', f => f.every(x => x.querySelectorAll('.row-pr-review').length === 1 && /QA-7/.test(x.querySelector('.ident')?.textContent ?? ''))), 'each card lists its PR under the task key');
  check(!(await pg.$$eval('.button-bar button', bs => bs.some(x => /Done with this review|Terminar revisión/.test(x.textContent ?? '')))), 'X is not offered before the review starts');
  await pg.screenshot({ path: path.join(dir, 'review-board.png'), animations: 'disabled', timeout: 15000 }).catch(() => console.log('(no board screenshot: timed out)'));
  await pg.keyboard.press('Enter');
  check(await until(async () => opened.includes('acme/web#12')), 'Enter opens the selected review (review.open acme/web#12)');
  await pg.evaluate(() => window.__game.set({ panel: null, panelData: null }));

  // ---- the started review's hologram, in the Review room and not in the repo's
  let waiting = false;
  const publish = async () => pg.evaluate(([bd, folder, waiting]) => {
    window.__live.set({ reviews: bd });
    window.__live.set(e => ({ repos: { ...e.repos, review: { path: folder.replace(/\/web-12$/, ''), exists: true, isGit: false, changes: 0, type: 'generic', worktrees: [{ path: folder, branch: '', main: false, changes: 0, advanced: 0, review: { key: 'acme/web#12', task: 'QA-7', title: 'Cart totals with taxes', repos: ['acme/web'], column: 'approved', ...waiting ? { waiting: true } : {} } },
      // a stacked PR of the same task: a hologram of its own
      { path: folder.replace(/web-12$/, 'web-13'), branch: '', main: false, changes: 0, advanced: 0, review: { key: 'acme/web#13', task: 'QA-7', title: 'Cart totals, part 2', repos: ['acme/web'] } }] } } }));
  }, [board(true), FOLDER, waiting]);
  await publish();
  const copy = () => pg.evaluate(f => window.__game.get().copies.find(c => c.id === 'wt:' + f), FOLDER);
  check(await until(async () => { await publish(); return !!(await copy()); }), 'the started review gets its hologram');
  const c = await copy();
  check(c?.room === 'review', `it stands in the Review room (${c?.room})`);
  check(/QA-7 web#12 · Cart totals/.test(c?.name ?? '') && /(Approved|Aprobados)$/.test(c?.name ?? ''), `its tag names the task, its PR, its title and its column (${c?.name})`);
  const sibling = await pg.evaluate(f => window.__game.get().copies.find(c => c.id === 'wt:' + f.replace(/web-12$/, 'web-13')), FOLDER);
  check(/QA-7 web#13 · Cart totals, part 2/.test(sibling?.name ?? ''), `a stacked PR of the same task has its own hologram, named by its PR (${sibling?.name})`);
  const webRoom = await pg.evaluate(() => window.__live.get().state.rooms.find(s => s.type === 'repo')?.id);
  check(!(await pg.evaluate(id => window.__game.get().copies.some(x => x.room === id), webRoom)), 'no hologram for it in the repo room');
  // the room itself, opened straight on it (?sala=review), with the screen and the hologram
  await pg.goto(withToken(`http://127.0.0.1:${PORT}/?sala=review`), { waitUntil: 'load' });
  await pg.waitForFunction(() => typeof window.__ready === 'function', null, { timeout: 60000 });
  await pg.evaluate(async () => { await window.__ready(); window.__game.set({ panel: null, panelData: null }); });
  await publish();
  await until(async () => { await publish(); return !!(await copy()); });
  await sleep(6000); await publish();
  // its AI review waits for the Overseer: the same hologram (the only one for the PR) shows ⏳
  waiting = true; await publish();
  // (the server's own repos come every few seconds and rebuild it: publish and sync in one step, then read what its
  // tag shows ⏳ from, `review.waiting` of its worktree, web/src/world/holograms.ts)
  const mark = async () => { await publish(); return pg.evaluate(f => { window.__shelter.syncHolograms(); return !!window.__shelter.holograms.figures.get(f)?.w.review?.waiting; }, FOLDER); };
  check(await until(mark), "a waiting AI review marks the review's own hologram (⏳)");
  await publish();
  check(await pg.evaluate(f => { window.__shelter.syncHolograms(); return [...window.__shelter.holograms.figures.values()].filter(x => x.room.id === 'review' && !x.leaving && x.path === f).length === 1; }, FOLDER), 'one hologram for the PR');
  await pg.screenshot({ path: path.join(dir, 'review-room.png'), animations: 'disabled', timeout: 15000 }).catch(() => console.log('(no room screenshot: timed out)'));

  // ---- the review's conversation: its intercom has the PR and «Compare», and «📝 review page» only once it has a draft
  const DRAFT = path.join(DATA, 'review-pages', 'review-web-12.html');
  // (the server's repos rebuild the holograms every few seconds: publish until the review's is there)
  const holo = async () => { await until(async () => { await publish(); return !!(await copy()); }); return copy(); };
  const talk = async draft => { const bd = board(true); if (draft) bd.reviews[0].prs[0].page = DRAFT;
    await pg.evaluate(([bd, folder, holo]) => { const now = Date.now();
      const sess = { id: 'qa_r', claudeId: 'qa_rc', roomId: 'review', cwd: folder, state: 'finished', activity: null, unread: false, title: 'Review web#12', pending: 0, helpers: [], tools: 0, turns: 1, created: now, updated: now, model: 'claude-opus-5-5' };
      window.__live.set(e => ({ reviews: bd, sessions: { ...e.sessions, qa_r: sess } }));
      window.__game.set({ talkingWith: holo.id });
    }, [bd, FOLDER, await holo()]); };
  const intercom = () => pg.$$eval('.pr-review .console-x', l => l.map(x => x.textContent));
  await talk(false);
  check(await until(async () => (await intercom()).length === 2), `without a draft: the PR and «Compare» only (${JSON.stringify(await intercom())})`);
  await talk(true);
  check(await until(async () => (await intercom()).some(x => /📝/.test(x ?? ''))), `with a draft: «📝 review page» next to «Compare» (${JSON.stringify(await intercom())})`);
  const local = [];
  await pg.exposeFunction('__qaLocal', p => local.push(p));
  await pg.evaluate(() => { const orig = window.__client.action.bind(window.__client); window.__client.action = (n, d) => n === 'link.local' ? (window.__qaLocal(d.path), Promise.resolve({})) : orig(n, d); });
  await pg.$eval('.pr-review .review-draft', x => x.click());   // (the intercom re-renders as the server publishes)
  check(await until(async () => local.includes(DRAFT)), `it opens the draft's page (link.local ${JSON.stringify(local)})`);

  // ---- with no conversation open: the same buttons, from the hologram's folder
  await pg.evaluate(() => window.__game.set({ talkingWith: null }));
  await pg.evaluate(([bd, holo]) => { bd.reviews[0].prs[0].page = holo.draft;
    window.__live.set(e => { const { qa_r, ...rest } = e.sessions; return { reviews: bd, sessions: rest }; });
    window.__game.set({ talkingWith: holo.id });
  }, [board(true), { ...(await holo()), draft: DRAFT }]);
  check(await until(async () => !(await pg.$('.console-tab .session'))
    && (await intercom()).length === 3 && (await intercom()).some(x => /📝/.test(x ?? '')) && !(await intercom()).some(x => /💬/.test(x ?? ''))), `no conversation open: the PR, «Compare» and «📝 review page» still show, and no «💬 open conversation» (${JSON.stringify(await intercom())})`);
  await pg.evaluate(bd => window.__live.set({ reviews: { ...bd, reviews: bd.reviews.map(r => ({ ...r, started: false, folder: undefined })) } }), board(true));
  check(await until(async () => (await intercom()).length === 0), `with no review for the copy, nothing (${JSON.stringify(await intercom())})`);

  // ---- «💬 open conversation» on the board row (review.conversation, captured): the open conversation, a tab resuming
  // the closed one with its history, or nothing without one
  const convAsked = [];
  await pg.exposeFunction('__qaConv', u => convAsked.push(u));
  await pg.evaluate(() => { const orig = window.__client.action.bind(window.__client); window.__client.action = (n, d) => n === 'review.conversation' ? (window.__qaConv(d.url), Promise.resolve(window.__qaAnswer)) : orig(n, d); });
  // (which one, open or to resume, and the intercom tab it gets: web/src/ui/reviewCard.test.ts; here the board leaves for
  // the intercom only when there is one; the hologram itself may not finish loading headless)
  const fromBoard = async answer => {
    await pg.evaluate(([a, bd]) => { window.__qaAnswer = a; window.__live.set({ reviews: bd }); window.__game.set({ talkingWith: null, panel: 'review', panelData: { roomId: 'review' } }); }, [answer, board(true)]);
    await pg.waitForSelector('.review-conversation', { timeout: 10000 });
    await pg.$eval('.review-conversation', x => x.click());
  };
  const left = () => until(() => pg.evaluate(() => !window.__game.get().panel), 5000);
  await fromBoard({ folder: FOLDER, sessionId: 'qa_r' });
  check(await left() && convAsked.at(-1) === 'https://github.com/acme/web/pull/12', `open: it asks for the PR's conversation and leaves the board for its intercom (${JSON.stringify(convAsked)})`);
  await fromBoard({ folder: FOLDER, resume: { claudeId: 'qa_old', title: 'Old review talk', modified: Date.now() - 60000, cwd: FOLDER } });
  check(await left(), 'closed: it leaves the board to resume it in the intercom');
  await fromBoard({});
  await sleep(500);
  check(await pg.evaluate(() => window.__game.get().panel === 'review'), 'none: nothing opens');

  // ---- a plain review's page (no AI review): on its board row and in ⌘K
  const plain = board(true); plain.reviews[0].prs[0].page = DRAFT;
  await pg.evaluate(bd => { window.__live.set({ reviews: bd }); window.__game.set({ talkingWith: null, panel: 'review', panelData: { roomId: 'review' } }); }, plain);
  check(await until(async () => (await pg.$$eval('.row-pr-review a', l => l.map(x => x.textContent))).some(x => /📝/.test(x ?? ''))), "a plain review's board row shows «📝 review page»");
  local.length = 0;
  await pg.$$eval('.row-pr-review a', l => l.find(x => /📝/.test(x.textContent ?? ''))?.click());
  check(await until(async () => local.includes(DRAFT)), `the row opens its page (link.local ${JSON.stringify(local)})`);
  await pg.evaluate(() => window.__game.set({ panel: null, panelData: null }));
  await pg.keyboard.press('Meta+KeyK');
  await pg.waitForSelector('.search input');
  await pg.keyboard.type('acme/web#12');
  const pageRow = () => pg.$$eval('.row-search', f => f.findIndex(x => /📝.*acme\/web#12/.test(x.querySelector('.txt')?.textContent ?? '')));
  check(await until(async () => (await pageRow()) >= 0), '⌘K offers «📝 Review page of acme/web#12»');
  local.length = 0;
  await pg.$$eval('.row-search', f => f.find(x => /📝.*acme\/web#12/.test(x.querySelector('.txt')?.textContent ?? ''))?.click());
  check(await until(async () => local.includes(DRAFT)), `⌘K opens its page (link.local ${JSON.stringify(local)})`);
  await pg.keyboard.press('Escape');

  // ---- a page window's «💬 open conversation»: a compare page the web room's conversation made (compare history)
  const COMPARE = path.join(DATA, 'compares', 'qa-web.html');
  mkdirSync(path.dirname(COMPARE), { recursive: true });
  writeFileSync(COMPARE, '<html><body>QA compare</body></html>');
  writeFileSync(path.join(DATA, 'compares', 'history.jsonl'), JSON.stringify({ claudeId: 'qa_cmp', ts: Date.now(), file: COMPARE, branch: 'main', head: 'b'.repeat(40), worktree: repo }) + '\n');
  const [webRoomId, webDweller] = await pg.evaluate(r => { const s = window.__live.get().state; const room = s.rooms.find(x => x.path === r); return [room?.id, s.dwellers.find(h => h.roomId === room?.id)?.id]; }, repo);
  const pageButton = () => pg.$('.window-browser .page-conversation');
  const openAs = async (file, session) => {
    await pg.evaluate(() => { window.__browsers.browsers.set({ list: [] }); window.__intercoms.set({ list: [] }); window.__game.set({ talkingWith: null, panel: null, panelData: null }); });
    await pg.evaluate(([file, session]) => window.__browsers.openPage('about:blank', 'QA compare', session, file), [file, session]);
  };
  const tabsOf = () => pg.evaluate(() => window.__intercoms.get().list.flatMap(w => w.tabs.map(x => ({ who: w.place, ...x.view }))));
  // from an open conversation (openPage's session): the button opens it
  await pg.evaluate(([cwd, h, roomId]) => { const now = Date.now(); window.__live.set(e => ({ sessions: { ...e.sessions, qa_p: { id: 'qa_p', claudeId: 'qa_pc', roomId, cwd, state: 'idle', activity: null, unread: false, title: 'Web work', pending: 0, helpers: [], tools: 0, turns: 1, created: now, updated: now } } })); }, [repo, webDweller, webRoomId]);
  await openAs(COMPARE, 'qa_p');
  check(await until(async () => !!(await pageButton())), 'a page opened from a conversation has «💬 open conversation» in its window bar');
  await pg.$eval('.window-browser .page-conversation', x => x.click());
  check(await until(async () => (await tabsOf()).some(x => x.type === 'session' && x.sessionId === 'qa_p')), `it opens that conversation in the intercom (${JSON.stringify(await tabsOf())})`);
  // opened alone: the server finds the conversation that made it, closed, to resume in the web room's intercom
  await pg.evaluate(() => window.__live.set(e => { const { qa_p, ...rest } = e.sessions; return { sessions: rest }; }));
  await openAs(COMPARE, undefined);
  check(await until(async () => !!(await pageButton())), 'a compare page opened alone has it too (by the compare history)');
  await pg.$eval('.window-browser .page-conversation', x => x.click());
  check(await until(async () => (await tabsOf()).some(x => x.who === 'room:' + webRoomId && x.resume?.claudeId === 'qa_cmp')), `it resumes the one that made it in its room's intercom (${JSON.stringify(await tabsOf())})`);
  // a page no conversation made: none
  const OTHER = path.join(DATA, 'compares', 'qa-other.html');
  writeFileSync(OTHER, '<html><body>QA other</body></html>');
  await openAs(OTHER, undefined);
  await sleep(1500);
  check(!(await pageButton()), 'a page no conversation made or linked has none');
  await pg.evaluate(() => window.__browsers.browsers.set({ list: [] }));

  check(!errors.length, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
} catch (e) {
  console.log('FAIL', e.message); failures++;
} finally {
  await b.close();
  server.kill();
  if (failures) console.log(output.split('\n').slice(-30).join('\n'));
  console.log(failures ? `${failures} failures` : 'all OK');
  process.exit(failures ? 1 : 0);
}
