// QA spike of the Claude app's features under the game's SDK (plan 2026-12-22-claude-app-features.md, task 1). Talks to
// the SDK directly, the way server/sessions.ts launches a conversation (same CLI, streaming input, canUseTool, a PreToolUse
// hook like mergeGate), in a throwaway git folder. Spends a few Haiku turns.
//   node scripts/qa-claude-app-spike.mjs            chrome (0 or N browsers), site permission, /claude-test, RC on/off, tail
//   node scripts/qa-claude-app-spike.mjs rc-wait    RC on and wait (10 min): turns, hooks and approvals from the phone
//   node scripts/qa-claude-app-spike.mjs tail <id>  follow a transcript someone else writes (the Claude app), entrypoint per line
import { query } from '@anthropic-ai/claude-agent-sdk';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, realpathSync, openSync, readSync, fstatSync, closeSync, watch, readdirSync, existsSync } from 'node:fs';
import os from 'node:os'; import path from 'node:path';

const CLAUDE = execFileSync('/bin/zsh', ['-lc', 'command -v claude']).toString().trim();
const [mode = 'auto', arg] = process.argv.slice(2);
let fails = 0; const check = (ok, s) => { console.log((ok ? 'OK   ' : 'FAIL ') + s); if (!ok) fails++; };
const note = (s, v) => console.log('     ' + s + (v === undefined ? '' : ' ' + JSON.stringify(v)));
const sleep = ms => new Promise(r => setTimeout(r, ms));

function repo() {
  const d = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'ws-spike-')));
  const git = (...a) => execFileSync('git', ['-C', d, ...a], { stdio: 'pipe' });
  git('init', '-q', '-b', 'main'); writeFileSync(path.join(d, 'a.txt'), 'a'); git('add', '.');
  git('-c', 'user.email=q@q', '-c', 'user.name=q', 'commit', '-qm', 'a');
  return d;
}

/** A conversation like the game's: streaming input, every permission and dialog logged; `answer` decides the permission */
function conversation({ cwd, chrome, answer, onDialog }) {
  const queue = [], waiting = [];
  const push = text => { const m = { type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null }; const w = waiting.shift(); w ? w({ value: m, done: false }) : queue.push(m); };
  let closed = false;
  const input = { [Symbol.asyncIterator]: () => ({ next: () => closed ? Promise.resolve({ done: true }) : queue.length ? Promise.resolve({ value: queue.shift(), done: false }) : new Promise(r => waiting.push(r)) }) };
  const log = { perms: [], hooks: [], dialogs: [], results: [], init: null, texts: [] };
  const q = query({ prompt: input, options: {
    cwd, pathToClaudeCodeExecutable: CLAUDE, model: 'haiku', permissionMode: 'default', settingSources: ['user'],
    extraArgs: chrome ? { chrome: null } : {},
    canUseTool: async (tool, input, o) => { log.perms.push({ tool, input, decisionReason: o.decisionReason, suggestions: o.suggestions, title: o.title }); return answer ? answer(tool, input, o) : { behavior: 'deny', message: 'QA spike: denied' }; },
    onUserDialog: async (req) => { log.dialogs.push(req); return onDialog ? onDialog(req) : null; },
    hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [async (h) => {
      const cmd = String(h?.tool_input?.command ?? ''); log.hooks.push(cmd);
      return /\bgh\s+pr\s+merge\b/.test(cmd) ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'QA mergeGate: merging is the Overseer\'s' } } : {};
    }] }] },
  } });
  const turns = [];
  (async () => { for await (const m of q) {
    if (m.type === 'system' && m.subtype === 'init') log.init = m;
    if (m.type === 'assistant') for (const b of m.message.content) if (b.type === 'text') log.texts.push(b.text);
    if (m.type === 'result') { log.results.push(m); turns.shift()?.(m); }
  } })().catch(e => { console.error('stream:', e.message); turns.forEach(t => t(null)); });
  const turn = text => new Promise(r => { turns.push(r); push(text); });
  return { q, log, turn, close: () => { closed = true; waiting.forEach(w => w({ done: true })); q.close?.(); } };
}

function transcriptOf(cwd, id) {
  const p = path.join(os.homedir(), '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), id + '.jsonl');
  return existsSync(p) ? p : null;
}
/** Follows a JSONL file from `from`, handing whole lines only (a write cut mid-line waits for its end) */
function follow(file, onLine, from = 0) {
  let pos = from, rest = '';
  const read = () => {
    const fd = openSync(file, 'r'); const size = fstatSync(fd).size;
    if (size > pos) { const b = Buffer.alloc(size - pos); readSync(fd, b, 0, b.length, pos); pos = size; const parts = (rest + b.toString('utf8')).split('\n'); rest = parts.pop(); parts.filter(Boolean).forEach(onLine); }
    closeSync(fd);
  };
  const w = watch(file, read); const t = setInterval(read, 1000); read();
  return () => { w.close(); clearInterval(t); };
}

async function auto() {
  const cwd = repo();
  console.log('== 1. --chrome under the SDK');
  const c = conversation({ cwd, chrome: true });
  await c.turn('Reply with the single word ready.');
  const chromeSrv = c.log.init?.mcp_servers?.find(s => s.name === 'claude-in-chrome');
  check(!!chromeSrv, `extraArgs { chrome: null } loads claude-in-chrome (status ${chromeSrv?.status})`);
  note('chrome tools:', c.log.init?.tools?.filter(t => t.includes('claude-in-chrome')).length);
  const dialog = await c.q.getChromeDialog().catch(e => ({ error: e.message })); note('getChromeDialog():', dialog);
  const browsers = await c.q.getChromeBrowsers().catch(e => ({ error: e.message })); note('getChromeBrowsers():', browsers);
  check(dialog && !dialog.error, 'getChromeDialog answers');

  console.log('== 2. a site permission: canUseTool or onUserDialog?');
  await c.turn('Use the Claude in Chrome navigate tool to open https://example.com in a new tab. Do not use any other tool. If it is denied, say so and stop.');
  const nav = c.log.perms.filter(p => p.tool.startsWith('mcp__claude-in-chrome__'));
  note('Chrome permission requests:', nav.map(p => ({ tool: p.tool, decisionReason: p.decisionReason, title: p.title, suggestions: p.suggestions })));
  note('onUserDialog requests:', c.log.dialogs);
  check(c.log.dialogs.length === 0, 'no request_user_dialog reaches onUserDialog (no supportedDialogKinds declared)');
  check(nav.length > 0 && nav.every(p => /^Claude in Chrome/.test(p.decisionReason ?? '')), 'the site permission reaches canUseTool (decisionReason «Claude in Chrome action on <host>», rule ClaudeInChromeDomain)');
  c.close();

  console.log('== 3. /claude-test in an SDK session');
  const t = conversation({ cwd });
  const r = await t.turn('/claude-test');
  const said = [r?.result, ...t.log.texts].filter(Boolean).join(' ');
  check(!t.log.init?.slash_commands?.includes('claude-test') && !t.log.init?.plugins?.some(p => p.name === 'claude-test'), 'no /claude-test under the SDK (the builtin plugin is not loaded)');
  note('the session says:', said.slice(0, 160));

  console.log('== 4. Remote Control in place');
  const on = await t.q.enableRemoteControl(true, 'QA spike').catch(e => ({ error: e.message }));
  note('enableRemoteControl(true):', on);
  check(!!on?.session_url || !!on?.bridge_session_id, 'enableRemoteControl answers with a session url');
  const off = await t.q.enableRemoteControl(false).catch(e => ({ error: e.message })); note('enableRemoteControl(false):', off);

  console.log('== 5. Tailing a transcript while it is written');
  const id = t.log.init?.session_id, file = id && transcriptOf(cwd, id);
  check(!!file, 'transcript found ' + file);
  if (file) {
    const lines = []; let bad = 0;
    const stop = follow(file, l => { try { lines.push(JSON.parse(l)); } catch { bad++; } }, fstatSync(openSync(file, 'r')).size);
    await t.turn('Count from 1 to 40, one number per line.'); await sleep(1500); stop();
    check(lines.length > 0 && bad === 0, `followed ${lines.length} new lines, ${bad} unreadable`);
    note('entrypoints:', [...new Set(lines.map(l => l.entrypoint).filter(Boolean))]);
  }
  t.close();
}

async function rcWait() {
  const cwd = repo();
  const ask = new Map();
  const c = conversation({ cwd, answer: (tool, input, o) => new Promise(res => {
    console.log(`canUseTool ${tool} ${JSON.stringify(input).slice(0, 120)} — waiting for the phone (or this terminal: y/n)`);
    o.signal.addEventListener('abort', () => { console.log('  … cancelled by the CLI (answered elsewhere?)'); res({ behavior: 'deny', message: 'aborted' }); });
    ask.set(tool, res);
  }) });
  process.stdin.on('data', d => { const [k, res] = [...ask.entries()].at(-1) ?? []; if (!res) return; ask.delete(k); res(String(d).trim() === 'y' ? { behavior: 'allow', updatedInput: undefined } : { behavior: 'deny', message: 'denied in terminal' }); });
  await c.turn('Reply with the single word ready.');
  const on = await c.q.enableRemoteControl(true, 'QA spike (rc-wait)');
  console.log('Remote Control on:', JSON.stringify(on));
  console.log('From the phone or claude.ai/code, send: 1) "run: touch b.txt" (approve it on the phone)  2) "run: gh pr merge 1" (the hook must deny)');
  let seen = 0;
  const t = setInterval(() => {
    for (; seen < c.log.results.length; seen++) console.log(`turn ${seen + 1} ended: ${String(c.log.results[seen].result ?? '').slice(0, 120)}`);
  }, 1000);
  await sleep(10 * 60_000); clearInterval(t);
  console.log('hooks seen:', c.log.hooks); console.log('permissions seen:', c.log.perms.map(p => p.tool));
  console.log('b.txt exists:', existsSync(path.join(cwd, 'b.txt')));
  await c.q.enableRemoteControl(false).catch(() => {}); c.close();
}

function tail(id) {
  const base = path.join(os.homedir(), '.claude', 'projects');
  const dir = readdirSync(base).find(d => existsSync(path.join(base, d, id + '.jsonl')));
  if (!dir) { console.log('no transcript for', id); process.exit(1); }
  const file = path.join(base, dir, id + '.jsonl'); console.log('following', file, '(Ctrl-C to stop)');
  follow(file, l => { try { const j = JSON.parse(l); console.log(j.entrypoint ?? '-', j.type, j.message?.role ?? '', String(JSON.stringify(j.message?.content ?? '')).slice(0, 80)); } catch { console.log('UNREADABLE', l.slice(0, 80)); } }, fstatSync(openSync(file, 'r')).size);
}

if (mode === 'tail') tail(arg);
else { await (mode === 'rc-wait' ? rcWait() : auto()); console.log(fails ? `${fails} FAIL` : 'all OK'); process.exit(fails ? 1 : 0); }
