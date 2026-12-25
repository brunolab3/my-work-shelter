// One form for the paths the game compares (shared/paths.ts), with Windows-style paths on any OS
import { describe, expect, it } from 'vitest';
import { insidePath, samePath, slashPath, worktreeRootOf } from './paths.ts';

describe('slashPath', () => {
  it('forward slashes, a drive letter in capitals, no trailing or repeated slash', () => {
    expect(slashPath('C:\\work-shelter\\.claude\\worktrees\\shelter-link--p1ud')).toBe('C:/work-shelter/.claude/worktrees/shelter-link--p1ud');
    expect(slashPath('c:/work-shelter/')).toBe('C:/work-shelter');
    expect(slashPath('C:\\work-shelter/.claude\\worktrees//x\\')).toBe('C:/work-shelter/.claude/worktrees/x');
    expect(slashPath('\\\\server\\share\\repo')).toBe('//server/share/repo');
  });
  it('a root keeps its slash; a POSIX path comes back as it was (but a trailing slash)', () => {
    expect(slashPath('C:\\')).toBe('C:/');
    expect(slashPath('c:')).toBe('C:/');
    expect(slashPath('/')).toBe('/');
    expect(slashPath('/Users/me/repo')).toBe('/Users/me/repo');
    expect(slashPath('/Users/me/repo/')).toBe('/Users/me/repo');
    expect(slashPath('')).toBe('');
    expect(slashPath(undefined)).toBeUndefined();
  });
});

describe('samePath and insidePath', () => {
  const git = 'C:/work-shelter/.claude/worktrees/shelter-link--p1ud', node = 'C:\\work-shelter\\.claude\\worktrees\\shelter-link--p1ud';
  it("git's and Node's forms of one Windows folder are the same, with any drive letter's case or any case", () => {
    expect(samePath(git, node)).toBe(true);
    expect(samePath('c:\\Work-Shelter', 'C:/work-shelter/')).toBe(true);
    expect(samePath(git, 'C:/work-shelter/.claude/worktrees/other')).toBe(false);
    expect(samePath(undefined, git)).toBe(false);
  });
  it('POSIX paths keep their case', () => {
    expect(samePath('/r/App', '/r/app')).toBe(false);
    expect(samePath('/r/app/', '/r/app')).toBe(true);
  });
  it('inside: the folder itself or below it, never a sibling with the same prefix', () => {
    expect(insidePath(node + '\\server', git)).toBe(true);
    expect(insidePath(node, git)).toBe(true);
    expect(insidePath('C:/work-shelter/.claude/worktrees/shelter-link--p1ud-2', git)).toBe(false);
    expect(insidePath('c:\\work-shelter\\server', 'C:/work-shelter')).toBe(true);
    expect(insidePath('C:/anything', 'C:\\')).toBe(true);
    expect(insidePath('/r/application', '/r/app')).toBe(false);
    expect(insidePath('/r/app/x', '/r/app/')).toBe(true);
    expect(insidePath('/r/app/x', undefined)).toBe(false);
  });
});

describe('worktreeRootOf', () => {
  it('the worktree under .claude/worktrees, from any separator, in slash form', () => {
    expect(worktreeRootOf('C:\\work-shelter\\.claude\\worktrees\\shelter-link--p1ud\\server')).toBe('C:/work-shelter/.claude/worktrees/shelter-link--p1ud');
    expect(worktreeRootOf('/r/app/.claude/worktrees/ABC-1/plans')).toBe('/r/app/.claude/worktrees/ABC-1');
    expect(worktreeRootOf('C:\\work-shelter\\.claude\\worktrees')).toBeUndefined();
    expect(worktreeRootOf(undefined)).toBeUndefined();
  });
});
