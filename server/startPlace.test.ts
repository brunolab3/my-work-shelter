// A start is checked by room and folder only; the dweller drawn for it is a look hint (startPlace.ts)
import { describe, expect, it } from 'vitest';
import { startPlace, type StartCtx } from './startPlace.ts';
import { t } from '../shared/language.ts';

const ctx: StartCtx<{ id: string }> = {
  rooms: [{ id: 'web' }, { id: 'review' }, { id: 'api' }],
  dwellers: [{ id: 'lola', roomId: 'web' }, { id: 'remi', roomId: 'api' }],
  folderOf: r => `/repos/${r.id}`,
  pathRoom: f => f.startsWith('/repos/web') ? 'web' : f.startsWith('/reviews/') ? 'review' : undefined,
  worktrees: id => id === 'review' ? [{ path: '/reviews/pr-1', author: 'remi' }, { path: '/reviews/reviewer-web', room: 'web' }] : [],
};

describe('startPlace', () => {
  it('a room with no dweller starts in its folder, with no look', () => {
    expect(startPlace(ctx, 'review', undefined)).toMatchObject({ room: { id: 'review' }, cwd: '/repos/review', dwellerId: undefined });
  });
  it('an unknown room fails: that room does not exist', () => {
    expect(() => startPlace(ctx, 'nope', undefined)).toThrow(t('server.thatRoomDoesNotExist'));
  });
  it('a folder of another room fails', () => {
    expect(() => startPlace(ctx, 'web', '/repos/api')).toThrow(t('server.thatFolderDoesNotBelong3'));
  });
  it('the look is the room\'s dweller unless the one asked for lives there or the worktree is for its room (or looks like them); never an error', () => {
    expect(startPlace(ctx, 'web', '/repos/web/.claude/worktrees/x').dwellerId).toBe('lola');
    expect(startPlace(ctx, 'web', undefined, 'remi').dwellerId).toBe('lola');
    expect(startPlace(ctx, 'web', undefined, 'ghost').dwellerId).toBe('lola');
    expect(startPlace(ctx, 'review', '/reviews/pr-1', 'remi').dwellerId).toBe('remi');
    expect(startPlace(ctx, 'review', '/reviews/pr-1/sub', 'remi').dwellerId).toBe('remi');
    // a compare reviewer's copy is for a room: that room's dweller is its look
    expect(startPlace(ctx, 'review', '/reviews/reviewer-web', 'lola').dwellerId).toBe('lola');
    expect(startPlace(ctx, 'review', '/reviews/reviewer-web', 'remi').dwellerId).toBe(undefined);
  });
});
