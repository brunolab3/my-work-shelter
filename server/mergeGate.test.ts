import { describe, expect, it } from 'vitest';
import { mergeGate } from './sessions.ts';

describe('merge gate', () => {
  it('git merge runs with no dialog in any folder and into any branch, also on a detached HEAD', () => {
    expect(mergeGate('git switch -q --detach origin/feature/MUSIC-977-seating-seat && git merge --no-edit 765df05')).toEqual({});
    expect(mergeGate('cd /Users/x/repo && git merge --no-edit worktree-shelter-a -m "merge"')).toEqual({});
    expect(mergeGate('git checkout main && git merge feature/ABC-1')).toEqual({});
  });
  it('gh pr merge is denied with a reason, with no dialog', () => {
    const r = mergeGate('gh pr merge 12 --squash') as { hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string } };
    expect(r.hookSpecificOutput.permissionDecision).toBe('deny');
    expect(r.hookSpecificOutput.permissionDecisionReason).toMatch(/gh pr merge/);
  });
});
