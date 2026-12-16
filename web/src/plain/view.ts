// What the plain client shows: the section (top tab), the room in front in each section and, for each room, its own
// view (the task and the panel it was on), so going back to a section or a room finds it as it was left. Kept in this
// browser.
import { Store } from '../ui/store';
import { PANELS, type PanelId } from './slots';
import { SECTIONS, type Section } from './model';

export interface RoomView { task?: string; panel: PanelId }
export interface PlainView { section: Section; sectionRoom: Partial<Record<Section, string>>; rooms: Record<string, RoomView>; switcher: boolean }

const KEY = 'shelter.plain.view';
function saved(): PlainView {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (v && v.rooms && typeof v.rooms === 'object') return { section: SECTIONS.includes(v.section) ? v.section : 'board', sectionRoom: v.sectionRoom ?? {}, rooms: v.rooms, switcher: false };
  } catch {}
  return { section: 'board', sectionRoom: {}, rooms: {}, switcher: false };
}
export const view = new Store<PlainView>(saved());
view.subscribe(() => { const { section, sectionRoom, rooms } = view.get(); try { localStorage.setItem(KEY, JSON.stringify({ section, sectionRoom, rooms })); } catch {} });

/** A room's own view; a panel no longer known (an older saved view) falls back to the intercom */
export const roomView = (v: PlainView, roomId: string): RoomView => {
  const r = v.rooms[roomId];
  return r && PANELS.includes(r.panel) ? r : { ...r, panel: 'intercom' };
};
export const currentRoom = (v: PlainView) => v.sectionRoom[v.section];
export const showSection = (section: Section) => view.set({ section, switcher: false });
/** Goes to a room in its section (its own view as left) or, with `task`, to that task in it (null: its main copy) */
export function go(roomId: string, section: Section, task?: string | null) {
  view.set(v => {
    const r = roomView(v, roomId);
    return { section, sectionRoom: { ...v.sectionRoom, [section]: roomId }, switcher: false, rooms: { ...v.rooms, [roomId]: task === undefined ? r : { ...r, task: task ?? undefined } } };
  });
}
export function showPanel(panel: PanelId) {
  view.set(v => { const id = currentRoom(v); return id ? { rooms: { ...v.rooms, [id]: { ...roomView(v, id), panel } } } : {}; });
}
export const openSwitcher = (open: boolean) => view.set({ switcher: open });
