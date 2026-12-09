import { describe, expect, it } from 'vitest';
import { groupTabs, nthTab, nextTab, overflowChips, talkerFirst, talksIn, type TabState } from './tabOrder';

const tab = (id: string, state?: TabState, group?: string) => ({ id, state, group });
const ids = (l: { id: string }[]) => l.map(x => x.id).join(' ');

describe('groupTabs', () => {
  it('keeps each group where its first tab is and the order inside it, whatever the state', () => {
    const l = [tab('a', 'idle', 'x'), tab('b', 'waiting', 'y'), tab('c', 'working', 'x'), tab('d', 'unread', 'z'), tab('e', 'error', 'y')];
    expect(ids(groupTabs(l))).toBe('a c b e d');
  });
  it('nests: by talker, then by room, each room where its first tab is and its talkers in order inside it', () => {
    const q = (id: string, who: string, room: string) => ({ id, group: who, room });
    const l = [q('a', 'ana', 'x'), q('b', 'holo', 'y'), q('c', 'eva', 'x'), q('d', 'luz', 'y'), q('e', 'ana', 'x'), q('f', 'holo', 'y')];
    expect(ids(groupTabs(groupTabs(l), x => x.room))).toBe('a e c b f d');
  });
});

describe('nthTab and nextTab follow the visible order', () => {
  const l = [tab('c'), tab('a'), tab('b')];
  it('⌘n and ⌘9', () => { expect(nthTab(l, 1)).toBe('c'); expect(nthTab(l, 9)).toBe('b'); expect(nthTab(l, 5)).toBeUndefined(); });
  it('⌃Tab wraps', () => { expect(nextTab(l, 'b', 1)).toBe('c'); expect(nextTab(l, 'c', -1)).toBe('b'); expect(nextTab([tab('a')], 'a', 1)).toBeUndefined(); });
});

describe('talkerFirst', () => {
  const MIN = 60_000;
  const q = (id: string, state?: TabState, minute?: number, name = id) => ({ id, state, when: minute === undefined ? 0 : 1_000 * MIN + minute * MIN, name });
  it('orders by state (waiting, failed, unread, working, the rest), then last seen by the minute, then by name; those never seen last, as given', () => {
    const l = [q('zeta'), q('lista', 'idle', 9), q('obrera', 'working', 1), q('alfa'), q('wait', 'waiting', 0), q('rota', 'error', 5),
      q('nueva', 'unread', 2), q('b-vieja', 'idle', 3), q('a-vieja', 'idle', 3), q('urge', 'waiting', 4), q('copia', undefined, 6)];
    expect(ids([...l].sort(talkerFirst))).toBe('urge wait rota nueva obrera lista copia a-vieja b-vieja zeta alfa');
  });
});

describe('overflowChips', () => {
  it('leaves nothing out when every chip fits', () => {
    expect(overflowChips([10, 20, 30], [3, 3, 3], 60, 8)).toEqual([]);
  });
  it('with nothing before, keeps the most urgent ones beside the «+N» chip and fills what is left by rank', () => {
    // room 3 waits (rank 0), room 0 is in front: they stay; the rest leave from the last one until it fits, 4 comes back
    expect(overflowChips([10, 20, 30, 15, 5], [3, 3, 3, 0, 3], 60, 8, [], 0)).toEqual([2]);
    expect(overflowChips([10, 20, 30, 15, 5], [3, 3, 3, 0, 3], 40, 8)).toEqual([1, 2]);
  });
  it('is sticky: switching to a room in view, or between rooms whose state changes, moves nothing', () => {
    const widths = [10, 10, 10, 10, 10], before = [3, 4];
    expect(overflowChips(widths, [3, 3, 3, 3, 3], 40, 8, before, 0)).toEqual([3, 4]);
    expect(overflowChips(widths, [3, 3, 3, 3, 3], 40, 8, before, 2)).toEqual([3, 4]);
    // a hidden room starts waiting: it stays behind «+N» (which turns urgent), first in its list
    expect(overflowChips(widths, [3, 3, 3, 3, 0], 40, 8, before, 1)).toEqual([4, 3]);
  });
  it('opening a hidden room swaps out only the least relevant one in view; the rest keep their place', () => {
    // 1 waits (rank 0): opening 3 sends out the last of the ones with nothing for you (2), not 1 or 0
    expect(overflowChips([10, 10, 10, 10, 10], [3, 0, 3, 3, 3], 40, 8, [3, 4], 3)).toEqual([2, 4]);
    // and once 3 is in view, going back to 0 keeps it there
    expect(overflowChips([10, 10, 10, 10, 10], [3, 0, 3, 3, 3], 40, 8, [2, 4], 0)).toEqual([2, 4]);
  });
  it('a room closing makes room for the hidden ones, by rank', () => {
    expect(overflowChips([10, 10, 10, 12], [3, 3, 1, 3], 40, 8, [2, 3], 0)).toEqual([3]);
  });
});

describe('talksIn', () => {
  const copy = (room: string, review?: object) => ({ room, copy: review ? { review } : {} });
  it('lists a worktree hologram and a dweller in their own room only', () => {
    expect(talksIn(copy('app'), 'app')).toBe(true);
    expect(talksIn({ room: 'app' }, 'app')).toBe(true);
    expect(talksIn(copy('app'), 'web')).toBe(false);
  });
  it('lists a review hologram only in the Review room', () => {
    expect(talksIn(copy('review', { key: 'k' }), 'review')).toBe(true);
    expect(talksIn(copy('app', { key: 'k' }), 'app')).toBe(false);
  });
});
