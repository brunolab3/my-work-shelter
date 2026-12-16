import { describe, it, expect, beforeEach } from 'vitest';
import { view, go, showPanel, showSection, roomView, currentRoom } from './view';

describe('plain view', () => {
  beforeEach(() => view.set({ section: 'board', sectionRoom: {}, rooms: {}, switcher: true }));

  it('a room opens on its first tab until one is picked; an unknown saved panel falls back to it', () => {
    expect(roomView(view.get(), 'a').panel).toBe('intercom');
    expect(roomView(view.get(), 'a', 'room').panel).toBe('room');
    view.set({ rooms: { a: { panel: 'gone' as any } } });
    expect(roomView(view.get(), 'a', 'git').panel).toBe('git');
  });

  it('going to a room sets its section, closes the switcher and keeps the room\'s own view', () => {
    go('a', 'rooms', 'a:/w');
    showPanel('files');
    showSection('work'); go('g', 'work');
    expect(currentRoom(view.get())).toBe('g');
    go('a', 'rooms');
    expect(view.get()).toMatchObject({ section: 'rooms', switcher: false });
    expect(roomView(view.get(), 'a')).toEqual({ task: 'a:/w', panel: 'files' });
    go('a', 'rooms', null);
    expect(roomView(view.get(), 'a')).toEqual({ task: undefined, panel: 'files' });
  });

  it('going to a room stores no panel, so a board room still opens on its board', () => {
    go('v', 'vault', 'v:/w');
    expect(view.get().rooms.v.panel).toBeUndefined();
    expect(roomView(view.get(), 'v', 'room').panel).toBe('room');
  });

  it('each section remembers its own room', () => {
    go('a', 'rooms'); go('g', 'work');
    showSection('rooms');
    expect(currentRoom(view.get())).toBe('a');
  });
});
