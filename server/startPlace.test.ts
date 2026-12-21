// A start is checked by room and folder only, never by a dweller (startPlace.ts)
import { describe, expect, it } from 'vitest';
import { startPlace, type StartCtx } from './startPlace.ts';
import { t } from '../shared/language.ts';

const ctx: StartCtx<{ id: string }> = {
  rooms: [{ id: 'web' }, { id: 'review' }, { id: 'api' }],
  folderOf: r => `/repos/${r.id}`,
  pathRoom: f => f.startsWith('/repos/web') ? 'web' : f.startsWith('/reviews/') ? 'review' : undefined,
};

describe('startPlace', () => {
  it('a room starts in its folder, dweller or not', () => {
    expect(startPlace(ctx, 'review', undefined)).toEqual({ room: { id: 'review' }, folder: '/repos/review', cwd: '/repos/review' });
  });
  it('one of its worktrees, or a folder the room owns', () => {
    expect(startPlace(ctx, 'web', '/repos/web/.claude/worktrees/x').cwd).toBe('/repos/web/.claude/worktrees/x');
    expect(startPlace(ctx, 'review', '/reviews/pr-1').cwd).toBe('/reviews/pr-1');
  });
  it('an unknown room fails: that room does not exist', () => {
    expect(() => startPlace(ctx, 'nope', undefined)).toThrow(t('server.thatRoomDoesNotExist'));
  });
  it('a folder of another room fails', () => {
    expect(() => startPlace(ctx, 'web', '/repos/api')).toThrow(t('server.thatFolderDoesNotBelong3'));
  });
});
