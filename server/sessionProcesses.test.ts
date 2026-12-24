import { describe, expect, it } from 'vitest';
import { CONVERSATION_MARK, descendants, inFolder, markedChild, orphans, parseCwds, parsePs } from './sessionProcesses.ts';

const PS = `
    1     0 /sbin/launchd
  500     1 node server/main.ts
  600   500 /opt/homebrew/bin/claude --output-format stream-json --resume=a
  601   500 /opt/homebrew/bin/claude --output-format stream-json
  700   600 /bin/zsh -c pnpm run serve-legacy
  701   700 node /x/.bin/pnpm run serve-legacy
  702   701 node ng serve --port 5216
  703   702 /x/esbuild --service=0.25.0
  710   601 /bin/zsh -c npm test
  800     1 node orphan-from-a-closed-conversation
`;

describe('processes a conversation started', () => {
  it('reads a ps snapshot', () => {
    expect(parsePs(PS)[2]).toEqual({ pid: 600, ppid: 500, command: '/opt/homebrew/bin/claude --output-format stream-json --resume=a' });
  });
  it('walks every descendant of its claude, and only those', () => {
    expect(descendants(parsePs(PS), 600, 500).map(p => p.pid)).toEqual([700, 701, 702, 703]);
    expect(descendants(parsePs(PS), 601, 500).map(p => p.pid)).toEqual([710]);
  });
  it('never takes the game itself nor PID 1, even in a broken snapshot', () => {
    const rows = parsePs(PS).concat({ pid: 500, ppid: 703, command: 'cycle' }, { pid: 1, ppid: 703, command: 'cycle' });
    expect(descendants(rows, 600, 500).map(p => p.pid)).toEqual([700, 701, 702, 703]);
  });
  it('finds its claude by the mark in its environment', () => {
    const envs = `  600 /opt/homebrew/bin/claude --resume=a HOME=/u ${CONVERSATION_MARK}=s1 PATH=/bin\n  601 /opt/homebrew/bin/claude HOME=/u ${CONVERSATION_MARK}=s10\n`;
    expect(markedChild(envs, 's1')).toBe(600);
    expect(markedChild(envs, 's10')).toBe(601);
    expect(markedChild(envs, 's2')).toBeUndefined();
  });

  it('what a conversation left behind: reparented to PID 1 with its mark, never a claude nor the game itself', () => {
    const rows = parsePs(PS + `  801     1 node (vitest 2)\n  802   801 /x/esbuild\n  803     1 /opt/homebrew/bin/claude -p hi\n  804     1 node qa-game/server/main.ts\n`);
    const marks = new Map([[801, 's1'], [803, 's1'], [804, 'mine'], [600, 's1']]);
    expect(orphans(rows, marks, 500, 'mine').map(o => [o.root.pid, o.sessionId, o.tree.map(c => c.pid)])).toEqual([[801, 's1', [802]]]);
  });
  it('what dwellers work in a folder about to go: marked, its cwd inside, with what it started; not a claude', () => {
    const rows = parsePs(PS);
    const cwds = parseCwds('p700\nfcwd\nn/r/.claude/worktrees/a\np710\nfcwd\nn/r/.claude/worktrees/ab\np600\nfcwd\nn/r/.claude/worktrees/a/sub\n');
    const marks = new Map([[700, 's1'], [710, 's2'], [600, 's1']]);
    expect(inFolder(rows, marks, cwds, '/r/.claude/worktrees/a', 500, undefined).map(p => p.pid)).toEqual([700, 701, 702, 703]);
  });
});
