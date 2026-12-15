// Sessions never create worktrees of their own (server/sessions.ts: noOwnWorktree): the PreToolUse hooks the SDK runs
// deny `git worktree add`, EnterWorktree and worktree-isolated subagents, and let branch switches through
import { describe, expect, it } from 'vitest';
import { Sessions } from './sessions.ts';
import { t } from '../shared/language.ts';

// what every PreToolUse hook matching the tool answers, merged the way the SDK reads the first deny
const sess = new Sessions({ pathRoom: () => undefined }) as any;
async function decide(tool: string, input: Record<string, unknown>) {
  const r: any = { id: 'w1', dwellerId: 'h1', roomId: 'room', cwd: '/tmp/repo/.claude/worktrees/shelter-x--a1b2', worktree: '/tmp/repo/.claude/worktrees/shelter-x--a1b2', state: 'idle', unread: false, title: 'Job', pendingCount: 0, helpers: [], tools: 0, turns: 0, permissionMode: 'auto' };
  const x: any = { r, alive: true, closing: false, sent: new Map(), pending: [], queue: [], entries: [], tools: new Map(), helpers: new Map(), background: new Set(), commands: [], options: {} };
  const hooks = sess.optionsBase(x).hooks.PreToolUse.filter((m: any) => !m.matcher || new RegExp(`^(${m.matcher})$`).test(tool));
  for (const m of hooks) for (const h of m.hooks) {
    const out = await h({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input }, undefined, { signal: new AbortController().signal });
    if (out?.hookSpecificOutput?.permissionDecision === 'deny') return out.hookSpecificOutput;
  }
  return {};
}

describe('a session creating a worktree of its own', () => {
  it('git worktree add, in any form, is denied with the reason', async () => {
    for (const command of ['git worktree add .claude/worktrees/abc-1 -b ABC-1-x', 'cd .. && git -C ../api worktree add ../wt main']) {
      expect(await decide('Bash', { command })).toEqual({ hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: t('server.noOwnWorktree') });
    }
  });
  it('EnterWorktree and a subagent with worktree isolation are denied', async () => {
    expect((await decide('EnterWorktree', { name: 'other' }) as any).permissionDecision).toBe('deny');
    expect((await decide('Agent', { description: 'x', prompt: 'y', isolation: 'worktree' }) as any).permissionDecision).toBe('deny');
  });
  it('a new branch in the current worktree, listing worktrees and a plain subagent go through', async () => {
    expect(await decide('Bash', { command: 'git switch -c ABC-1-second' })).toEqual({});
    expect(await decide('Bash', { command: 'git worktree list' })).toEqual({});
    expect(await decide('Agent', { description: 'x', prompt: 'y' })).toEqual({});
  });
});
