// QA of the Claude in Chrome production gate (chromeGate in server/sessions.ts, shared/chrome.ts) against real Claude Code
// sessions (Haiku, --chrome, a throwaway git folder), launched through the SDK the way server/sessions.ts does, with the
// game's own hook. A host that isn't localhost or a staging host is denied by the hook in default and in bypassPermissions,
// even with a ClaudeInChromeDomain rule allowing it (a PreToolUse deny wins over rules); a staging host passes the hook and
// reaches the normal permission (canUseTool, per host). A control run without the hook shows the rule alone allows it.
// Spends a few Haiku turns; no browser needs to be connected.
// Usage: node --import tsx scripts/qa-chrome-production-gate.mjs
import { query } from '@anthropic-ai/claude-agent-sdk';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, realpathSync } from 'node:fs';
import os from 'node:os'; import path from 'node:path';
import { chromeGate } from '../server/sessions.ts';

const CLAUDE = execFileSync('/bin/zsh', ['-lc', 'command -v claude']).toString().trim();
const STAGING = ['example.org'];
let fails = 0; const check = (ok, s) => { console.log((ok ? 'OK   ' : 'FAIL ') + s); if (!ok) fails++; };

const cwd = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'ws-chrome-gate-')));
execFileSync('git', ['-C', cwd, 'init', '-q', '-b', 'main']); writeFileSync(path.join(cwd, 'a.txt'), 'a');

/** One turn asking to navigate to `url`: what the hook decided and what reached canUseTool */
async function navigate(url, permissionMode, gate = true) {
  const log = { hook: [], perms: [], calls: 0 };
  const q = query({ prompt: `Use the Claude in Chrome navigate tool to open ${url}. Do not use any other tool but ToolSearch to load it. If it is denied, say so and stop.`, options: {
    cwd, pathToClaudeCodeExecutable: CLAUDE, model: 'haiku', permissionMode, settingSources: [],
    allowDangerouslySkipPermissions: permissionMode === 'bypassPermissions' ? true : undefined,
    extraArgs: { chrome: null },
    // the conversation already «allowed this site»: the hook must still deny it
    settings: { permissions: { allow: ['ClaudeInChromeDomain(example.com)'] } },
    canUseTool: async (tool, input, o) => { log.perms.push({ tool, input, reason: o.decisionReason }); return { behavior: 'deny', message: 'QA: denied at the permission' }; },
    hooks: { PreToolUse: !gate ? [] : [{ matcher: 'mcp__claude-in-chrome__.*', hooks: [async h => { const r = chromeGate(String(h.tool_name), h.tool_input, STAGING); log.hook.push({ tool: h.tool_name, input: h.tool_input, deny: !!r.hookSpecificOutput }); return r; }] }] },
  } });
  for await (const m of q) {
    if (m.type === 'assistant') for (const b of m.message.content) if (b.type === 'tool_use' && b.name.endsWith('__navigate')) log.calls++;
    if (m.type === 'result') break;
  }
  q.close?.();
  return log;
}

console.log('== control: without the hook the rule allows example.com (no permission asked)');
const c = await navigate('https://example.com', 'default', false);
check(c.calls > 0 && !c.perms.some(p => p.tool.endsWith('__navigate')), `the ClaudeInChromeDomain rule lets it through without asking (${c.calls} calls)`);
console.log('== a production host with that rule');
for (const mode of ['default', 'bypassPermissions']) {
  const l = await navigate('https://example.com', mode);
  const nav = l.hook.filter(h => h.tool.endsWith('__navigate'));
  check(nav.length > 0 && nav.every(h => h.deny), `${mode}: the hook denies navigate to example.com (${nav.length} calls)`);
  check(!l.perms.some(p => p.tool.endsWith('__navigate')), `${mode}: it never reaches the permission`);
}
console.log('== a staging host');
const l = await navigate('https://example.org', 'default');
const nav = l.hook.filter(h => h.tool.endsWith('__navigate'));
check(nav.length > 0 && nav.every(h => !h.deny), 'the hook lets example.org through');
const perm = l.perms.find(p => p.tool.endsWith('__navigate'));
check(!!perm, `it reaches the normal permission: «${perm?.reason ?? ''}»`);
console.log(fails ? `${fails} FAIL` : 'all OK');
process.exit(fails ? 1 : 0);
