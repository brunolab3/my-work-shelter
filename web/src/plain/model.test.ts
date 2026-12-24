import { describe, it, expect } from 'vitest';
import { grouped, stepRoom, initials, loadPhase, sidebar, stepTask, taskPlaces, matches, boardCards, running, taskId, placeOfView, isJumpKey, roomTabs, railActions, goTarget, sectionOf, hasSidebar, hasDots, OPTIONS, reviewRows } from './model';

const wt = (path: string, branch: string, main = false) => ({ path, branch, main, changes: 0, advanced: 0 });
const repo = (worktrees: any[]) => ({ path: '/r', exists: true, isGit: true, changes: 0, type: 'node', worktrees });
const session = (id: string, roomId: string, cwd: string, extra: any = {}) => ({ id, roomId, cwd, state: 'idle', unread: false, title: '', pendingCount: 0, helpers: [], tools: 0, turns: 0, created: 0, updated: 0, ...extra });

const state = { rooms: [{ id: 'v', name: 'Vault', type: 'vault' }, { id: 'a', name: 'Alpha', type: 'repo' }, { id: 'd', name: 'Disco', type: 'disco' }, { id: 'b', name: 'Beta', type: 'repo' }, { id: 'g', name: 'Git', type: 'git' }], settings: { comRoomOrder: ['b'] } };
const repos: any = {
  a: repo([wt('/a', 'main', true), wt('/a/.claude/worktrees/shelter-zeta--1', 'worktree-shelter-zeta--1'), wt('/a/.claude/worktrees/ABC-12', 'ABC-12-fix')]),
  b: repo([wt('/b', 'main', true)]),
};
const sessions: any = {
  s1: session('s1', 'a', '/a/.claude/worktrees/ABC-12', { state: 'waiting' }),
  s2: session('s2', 'a', '/a', { unread: true }),
  s3: session('s3', 'a', '/a/.claude/worktrees/ABC-12', { state: 'closed' }),
};

describe('plain sidebar', () => {
  const rooms = sidebar(state, repos, sessions), alpha = rooms.find(r => r.id === 'a')!;
  it('groups rooms by section, in the saved order within each, without the game-only rooms', () => {
    expect(sidebar(state, repos, {}).map(r => `${r.section}:${r.id}`)).toEqual(['rooms:b', 'rooms:a', 'work:g', `settings:${OPTIONS}`, 'settings:v']);
  });
  it('raises a room waiting for the Overseer to the top of its group, and its waiting tasks above the rest', () => {
    expect(rooms.map(r => `${r.section}:${r.id}`)).toEqual(['rooms:a', 'rooms:b', 'work:g', `settings:${OPTIONS}`, 'settings:v']);
    expect(alpha.tasks.map(t => t.key)).toEqual(['ABC-12', 'zeta']);
    const zeta = { s9: session('s9', 'a', '/a/.claude/worktrees/shelter-zeta--1', { pendingCount: 1 }) };
    expect(sidebar(state, repos, zeta).find(r => r.id === 'a')!.tasks.map(t => t.key)).toEqual(['zeta', 'ABC-12']);
  });
  it('groups a section\'s rooms by their repo area (SavedRoom.area), the rest ungrouped, each group in the saved order', () => {
    const areas = { rooms: [{ id: 'p', name: 'Planning', type: 'coordination' }, { id: 'f', name: 'Front', type: 'repo', area: 'frontend' }, { id: 'c', name: 'Core', type: 'repo', area: 'critical' },
      { id: 'b', name: 'Back', type: 'repo' }, { id: 'f2', name: 'Front 2', type: 'repo', area: 'frontend' }, { id: 'g', name: 'Git', type: 'git' }], settings: { comRoomOrder: ['f2', 'p'] } };
    const l = sidebar(areas, {}, {});
    expect(l.map(r => `${r.group}:${r.id}`)).toEqual(['frontend:f2', 'frontend:f', 'backend:p', 'backend:b', 'critical:c', 'none:g', `none:${OPTIONS}`]);
    const g = grouped(l.filter(r => r.section === 'rooms'));
    expect([g.headed, g.groups.map(x => `${x.group} ${x.rooms.length}`)]).toEqual([true, ['frontend 2', 'backend 2', 'critical 1']]);
    // a section with no repo room shows no heading
    expect(grouped(l.filter(r => r.section === 'work')).headed).toBe(false);
    // ⇧↑ ⇧↓ only within a group
    expect([stepRoom(l, 'f', -1), stepRoom(l, 'f', 1), stepRoom(l, 'b', 1)]).toEqual(['f2', undefined, undefined]);
  });
  it('names a room in the folded strip by its initials', () => {
    expect(['Command Bridge', 'qa-alpha', 'Vault', 'b2b_iam', ''].map(initials)).toEqual(['CB', 'QA', 'VA', 'BI', '']);
  });
  it('Settings: the game\'s options, then the Vault, then the Gate and the Bridge in the saved order', () => {
    const st = { rooms: [{ id: 'bridge', name: 'Bridge', type: 'bridge' }, { id: 'gate', name: 'Gate', type: 'gate' }, { id: 'v', name: 'Vault', type: 'vault' }], settings: { comRoomOrder: ['bridge', 'gate'] } };
    expect(sidebar(st, {}, {}).map(r => r.id)).toEqual([OPTIONS, 'v', 'bridge', 'gate']);
  });
  it('lists each room\'s tasks by key, without the main copy', () => {
    expect(alpha.tasks.map(t => t.key)).toEqual(['ABC-12', 'zeta']);
  });
  it('a task\'s id is its room and folder, with or without a trailing slash', () => {
    expect(alpha.tasks[0].id).toBe(taskId('a', '/a/.claude/worktrees/ABC-12/'));
  });
  it('marks a task worked in by a dweller as a hologram in its task color', () => {
    expect(alpha.tasks.map(t => t.hologram)).toEqual([true, false]);
    expect(alpha.tasks[0].color).toMatch(/^#/);
  });
  it('counts open conversations per task and room, with the most urgent state', () => {
    const abc = alpha.tasks[0];
    expect([abc.conversations, abc.urgency]).toEqual([1, 'waiting']);
    expect([alpha.conversations, alpha.urgency]).toEqual([2, 'waiting']);
    expect(alpha.tasks[1].urgency).toBe('idle');
  });
  it('jumps between tasks, wrapping', () => {
    const l = taskPlaces(rooms);
    expect(stepTask(rooms, undefined, 1)).toEqual(l[0]);
    expect(stepTask(rooms, l[1], 1)).toEqual(l[0]);
    expect(stepTask(rooms, l[0], -1)).toEqual(l[1]);
    expect(stepTask([], undefined, 1)).toBeUndefined();
  });
  it('gives each room its main copy\'s line: its conversations, their state, branch and changes', () => {
    expect(alpha.main).toEqual({ conversations: 1, urgency: 'unread', branch: 'main', changes: 0 });
    expect(rooms.find(r => r.id === 'v')!.main).toEqual({ conversations: 0, urgency: 'idle' });
  });
  it('the Board\'s cards: rooms in use with their worktrees, in sidebar order; the rest fold into Others', () => {
    const { cards, others } = boardCards(rooms);
    expect(cards.map(r => r.id)).toEqual(['a']);
    expect(cards[0].tasks.map(t => t.key)).toEqual(['ABC-12', 'zeta']);
    expect(others.map(r => r.id)).toEqual(['b', 'g', 'v']);
    // a visitor or a mark keeps a room out of the fold
    const marked = sidebar(state, repos, sessions, { visitors: [{ roomId: 'b' } as any] });
    expect(boardCards(marked).cards.map(r => r.id)).toEqual(['a', 'b']);
    // each group in the saved order across sections, the waiting rooms first
    expect(boardCards(sidebar(state, repos, {}, { visitors: [{ roomId: 'a' }, { roomId: 'b' }, { roomId: 'g' }, { roomId: 'v' }] as any }), ['v', 'b', 'g']).cards.map(r => r.id)).toEqual(['b', 'a', 'v', 'g']);
  });
  it('names running conversations by room and task, newest first, without the closed ones', () => {
    const l = running(rooms, { ...sessions, s2: { ...sessions.s2, updated: 5 } });
    expect(l.map(x => [x.id, x.room, x.task?.key])).toEqual([['s2', 'Alpha', undefined], ['s1', 'Alpha', 'ABC-12']]);
    expect(l[1].section).toBe('rooms');
  });
  it('matches rooms and tasks by every word typed', () => {
    expect(matches(rooms, 'alpha abc').map(m => m.label)).toEqual(['ABC-12']);
    expect(matches(rooms, 'beta').map(m => m.label)).toEqual(['Beta']);
  });
});

describe('plain sidebar marks', () => {
  const now = Date.UTC(2026, 11, 16, 10);
  const abc = '/a/.claude/worktrees/ABC-12';
  const st = { ...state, rooms: state.rooms.map(r => (r.id === 'a' ? { ...r, path: '/a' } : r)), settings: { ...state.settings, flaggedConversations: ['c2'] } };
  const msg = (id: string, when: number, target: any) => ({ id, created: 0, when, requested: '', message: '', origin: { roomId: 'b' }, target });
  const ses: any = {
    s1: session('s1', 'a', abc, { queue: [{}, {}] }),
    s2: session('s2', 'a', '/a', { claudeId: 'c2' }),
  };
  const reposA: any = { ...repos, a: repo([wt('/a', 'main', true), { ...wt(abc, 'ABC-12-fix'), review: { waiting: true } }, wt('/a/.claude/worktrees/shelter-zeta--1', 'worktree-shelter-zeta--1')]) };
  const pr = (n: number, state: string, extra: any = {}) => ({ number: n, title: '', url: '', repo: 'org/a', branch: 'ABC-12-fix', state, updated: 0, ...extra });
  const rooms = sidebar(st, reposA, ses, {
    now, scheduled: [msg('m1', now + 3_600_000, { type: 'room', room: 'a', key: 'ABC-12' }), msg('m2', now + 60_000, { type: 'room', room: 'a' })] as any,
    visitors: [{ claudeId: 'v', roomId: 'a', cwd: '/a', title: '', modified: 0 }],
    prs: [pr(1, 'open', { checks: 'FAILURE' }), pr(2, 'merged')] as any,
    title: k => (k === 'ABC-12' ? 'Fix the thing' : undefined),
  });
  const alpha = rooms.find(r => r.id === 'a')!, [task, zeta] = alpha.tasks;
  it('puts a scheduled message\'s ⏰ on its task or on the room (its main copy)', () => {
    expect(task.scheduled).toMatch(/^⏰ /);
    expect(alpha.scheduled).toMatch(/^⏰ /);
    expect(zeta.scheduled).toBeUndefined();
  });
  it('marks queued messages (with ⏳ for an AI review waiting) and pending conversations where they are', () => {
    expect(task.queued).toBe('✉ 2 ⏳');
    expect(alpha.queued).toBeUndefined();
    expect(alpha.flagged).toBe('⚑');
    expect(task.flagged).toBeUndefined();
  });
  it('counts a room\'s visitors', () => {
    expect([alpha.visitors, rooms.find(r => r.id === 'b')!.visitors]).toEqual([1, 0]);
  });
  it('gives a task its title and its PRs\' rollup from the room\'s task board', () => {
    expect([task.title, task.pr, task.prs]).toEqual(['Fix the thing', 'ci', 2]);
    expect([zeta.title, zeta.pr, zeta.prs]).toEqual([undefined, undefined, 0]);
  });
  it('without extras, no marks', () => {
    const plain = sidebar(st, reposA, {}).find(r => r.id === 'a')!;
    expect([plain.scheduled, plain.visitors, plain.tasks[0].pr, plain.tasks[0].queued]).toEqual([undefined, 0, undefined, '⏳']);
  });
});

describe('which conversation a place shows', () => {
  const copies = [{ place: 'wt:/a/.claude/worktrees/ABC-12', room: 'a', copy: { path: '/a/.claude/worktrees/ABC-12' } }];
  it('a task shows its worktree\'s place, once its hologram is known', () => {
    expect(placeOfView('a', '/a/.claude/worktrees/ABC-12/', copies)).toBe('wt:/a/.claude/worktrees/ABC-12');
    expect(placeOfView('a', '/a/.claude/worktrees/gone', copies)).toBeUndefined();
  });
  it('a room\'s main copy is the room\'s place, whoever is drawn for it', () => {
    expect(placeOfView('a', undefined, copies)).toBe('room:a');
    expect(placeOfView('z', undefined, [])).toBe('room:z');
  });
  it('the shell keeps its single keys from the composer, not their ⌘ or ⌥ shortcuts', () => {
    expect(['1', '9', 'j', 'k', 't'].every(key => isJumpKey({ key }))).toBe(true);
    expect([{ key: '0' }, { key: 'a' }, { key: 'J' }, { key: 't', metaKey: true }, { key: '1', altKey: true }].some(isJumpKey)).toBe(false);
  });
});

describe('which tabs a room gets', () => {
  it('where one talks to a dweller: the conversation and its room panel, or on a task the conversation and its PRs', () => {
    for (const type of ['repo', 'bridge', 'coordination']) {
      expect(roomTabs(type, false)).toEqual(['conversation', 'room']);
      expect(roomTabs(type, true)).toEqual(['conversation', 'taskprs']);
    }
  });
  it('the room panel of a talking room opens from its ⋯, not a tab', () => {
    expect(['repo', 'bridge', 'coordination'].every(hasDots)).toBe(true);
    expect(['review', 'git', 'vault', 'gate', 'options'].some(hasDots)).toBe(false);
  });
  it('Version Control its Git client, the rest only their board (Review is a page)', () => {
    expect(roomTabs('git', false)).toEqual(['git']);
    for (const type of ['comms', 'calendar', 'vault', 'gate']) expect(roomTabs(type, false)).toEqual(['room']);
  });
});

describe('which section a room goes in', () => {
  it('the Vault is in Settings, with the options', () => {
    expect([sectionOf('vault'), sectionOf('options'), sectionOf('gate'), sectionOf('bridge')]).toEqual(['settings', 'settings', 'settings', 'settings']);
  });
  it('Planning and Review are pages with no sidebar; the Logistics room talks in Rooms', () => {
    expect(sectionOf('logistics')).toBe('planning');
    expect(sectionOf('coordination')).toBe('rooms');
    expect(sectionOf('review')).toBe('review');
    expect((['board', 'planning', 'deploy', 'review'] as const).some(hasSidebar)).toBe(false);
    expect((['rooms', 'work', 'settings'] as const).every(hasSidebar)).toBe(true);
  });
});

describe('the conversation rail\'s actions', () => {
  it('a task can be merged and cleaned or discarded; a room\'s main copy can\'t', () => {
    expect(railActions(true)).toEqual(['changes', 'terminal', 'merge', 'discard']);
    expect(railActions(false)).toEqual(['changes', 'terminal']);
  });
  it('a review\'s copy is retired from the Review board, not merged or discarded', () => {
    expect(railActions(true, 'review')).toEqual(['changes', 'terminal']);
    expect(railActions(true, 'repo')).toEqual(['changes', 'terminal', 'merge', 'discard']);
  });
});

describe('«go to» (shelter:go)', () => {
  const shown = (type: string, to: ReturnType<typeof goTarget>) => to.panel && roomTabs(type, !!to.task).includes(to.panel);
  it('talking to a review docks it beside the Review board: a compare reviewer, the Review room\'s main copy, a PR\'s copy in its repo room', () => {
    expect(goTarget('review', 'wt:/reviews/web-12', { room: 'review' }, 'review', 'a', true)).toEqual({ go: false, section: 'review', dock: 'wt:/reviews/web-12' });
    expect(goTarget('review', 'room:review', { room: 'review' }, 'review', 'review', true)).toEqual({ go: false, section: 'review', dock: 'room:review' });
    expect(goTarget('a', 'wt:/a/.claude/worktrees/review-web-12', { room: 'a' }, 'repo', 'a', true, true)).toEqual({ go: false, section: 'review', dock: 'wt:/a/.claude/worktrees/review-web-12' });
  });
  it('the Review room without talking goes to the Review page', () => {
    expect(goTarget('review', undefined, undefined, 'review', 'a')).toEqual({ go: true, roomId: 'review', section: 'review', task: undefined });
  });
  it('a task in a repo room, from anywhere; a room alone keeps its view and, in front, stays', () => {
    const to = goTarget('review', 'wt:/a/.claude/worktrees/ABC-12', { room: 'a' }, 'repo', 'review', true);
    expect(to).toMatchObject({ go: true, roomId: 'a', section: 'rooms', task: taskId('a', '/a/.claude/worktrees/ABC-12'), panel: 'conversation' });
    expect(shown('repo', to)).toBe(true);
    expect(goTarget('a', undefined, undefined, 'repo', 'b')).toEqual({ go: true, roomId: 'a', section: 'rooms', task: undefined });
    expect(goTarget('a', undefined, undefined, 'repo', 'a').go).toBe(false);
  });
});

describe('the Review page\'s list', () => {
  const review = (key: string, extra: any = {}): any => ({ key, title: 'T ' + key, column: 'review', prs: [], updated: 0, started: false, ...extra });
  const reviews = [review('o/web#12', { task: 'WEB-12', started: true, folder: '/s/salas/review/o-web-12' }), review('o/api#3'), review('o/app#7', { started: true, folder: '/a/.claude/worktrees/o-app-7' })];
  const ss: any = {
    m: session('m', 'review', '/s/salas/review', { unread: true }),
    w: session('w', 'review', '/s/salas/review/o-web-12', { state: 'waiting' }),
    c: session('c', 'review', '/s/salas/review/reviewer-qa'),
    x: session('x', 'a', '/a/.claude/worktrees/o-app-7', { state: 'closed' }),
  };
  it('the Review room\'s main copy first, then each started review by its task or key; not a review never opened', () => {
    const rows = reviewRows(reviews, ss, 'Review');
    expect(rows.map(r => [r.place, r.label])).toEqual([['room:review', 'Review'], ['wt:/s/salas/review/o-web-12', 'WEB-12'], ['wt:/a/.claude/worktrees/o-app-7', 'o/app#7']]);
  });
  it('each with its open conversations\' most urgent state; a compare reviewer\'s neither a row nor the main copy\'s', () => {
    const [main, web, app] = reviewRows(reviews, ss, 'Review', ['/s/salas/review/reviewer-qa', '/s/salas/review/o-web-12']);
    expect([main.conversations, main.urgency]).toEqual([1, 'unread']);
    expect([web.conversations, web.urgency]).toEqual([1, 'waiting']);
    expect([app.conversations, app.urgency]).toEqual([0, 'idle']);
  });
});

describe('plain loading', () => {
  const at = (x: Partial<Parameters<typeof loadPhase>[0]>) => loadPhase({ connected: false, restarting: false, synced: false, loadedOnce: false, ...x });
  it('waits for the first full state, connecting then reading', () => {
    expect([at({}), at({ connected: true }), at({ connected: true, synced: true, loadedOnce: true })]).toEqual(['connecting', 'reading', 'ready']);
  });
  it('covers the stale panels while the link is down and until the state comes again', () => {
    expect([at({ loadedOnce: true }), at({ connected: true, loadedOnce: true })]).toEqual(['reconnecting', 'reading']);
  });
  it('says the server is restarting, live state or not', () => {
    expect([at({ restarting: true, connected: true, synced: true, loadedOnce: true }), at({ restarting: true, loadedOnce: true })]).toEqual(['restarting', 'restarting']);
  });
});
