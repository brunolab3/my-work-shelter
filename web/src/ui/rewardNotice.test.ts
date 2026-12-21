// The reward toast is worded on the client: the room's dweller, or the room when it has none (rewardNotice.ts)
import { describe, expect, it } from 'vitest';
import { rewardText } from './rewardNotice';
import { t } from '@shared/language';

const state = { rooms: [{ id: 'web', type: 'repo', name: 'app-web' }, { id: 'review', type: 'repo', name: 'reviews' }], dwellers: [{ name: 'Remi', roomId: 'web' }] };

describe('rewardText', () => {
  it('names the dweller the game draws in that room', () => {
    expect(rewardText({ roomId: 'web', scrap: 3 }, state)).toBe(t('windows.taskReward', { who: 'Remi', n: 3 }));
    expect(rewardText({ roomId: 'web', scrap: 2, piece: { name: 'Gear', rarity: 'rare' } }, state)).toBe(t('windows.taskRewardPiece', { who: 'Remi', n: 2, piece: 'Gear', rarity: 'rare' }));
  });
  it('a room with no dweller goes by its name', () => {
    expect(rewardText({ roomId: 'review', scrap: 1 }, state)).toBe(t('windows.taskReward', { who: 'reviews', n: 1 }));
  });
});
