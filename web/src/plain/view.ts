// What the plain client shows: the section (top tab), the room in front in each section and, for each room, its own
// view (the task and the panel it was on), so going back to a section or a room finds it as it was left. Kept in this
// browser.
import { Store } from '../ui/store';
import { PANELS, type PanelId } from './slots';
import { SECTIONS, type Section } from './model';

/** A room's tab: a panel, or `room` (its board, sections.tsx) */
export type RoomPanel = PanelId | 'room';
export interface RoomView { task?: string; panel: RoomPanel }
// rail: the conversation's right rail is folded (Conversation.tsx); review: the place whose conversation is docked
// beside the Review board (ReviewPage.tsx); folded: the room groups folded, as `<section>:<group>` (the Board's as
// `board:<group>`), each list its own; strip: the sections whose sidebar is folded to its strip
export interface PlainView { section: Section; sectionRoom: Partial<Record<Section, string>>; rooms: Record<string, Partial<RoomView>>; switcher: boolean; railFolded?: boolean; review?: string; folded?: string[]; strip?: Section[] }

const KEY = 'shelter.plain.view';
function saved(): PlainView {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    const list = (x: unknown) => (Array.isArray(x) ? x.filter(y => typeof y === 'string') : []);
    if (v && v.rooms && typeof v.rooms === 'object') return { section: SECTIONS.includes(v.section) ? v.section : 'board', sectionRoom: v.sectionRoom ?? {}, rooms: v.rooms, switcher: false, railFolded: !!v.railFolded,
      ...(typeof v.review === 'string' ? { review: v.review } : {}), folded: list(v.folded), strip: list(v.strip).filter((x): x is Section => SECTIONS.includes(x as Section)) };
  } catch {}
  return { section: 'board', sectionRoom: {}, rooms: {}, switcher: false };
}
export const view = new Store<PlainView>(saved());
view.subscribe(() => { const { section, sectionRoom, rooms, railFolded, review, folded, strip } = view.get(); try { localStorage.setItem(KEY, JSON.stringify({ section, sectionRoom, rooms, railFolded, review, folded, strip })); } catch {} });

/** A room's own view; none yet, or a panel no longer known (an older saved view), opens on `first`. A task's PRs are
 *  only a task's: in its main copy the room shows its conversation */
export const roomView = (v: PlainView, roomId: string, first: RoomPanel = 'conversation'): RoomView => {
  const r = v.rooms[roomId], panel = r?.panel;
  const known = panel && (panel === 'room' || PANELS.includes(panel)) ? panel : first;
  return { ...r, panel: known === 'taskprs' && !r?.task ? 'conversation' : known };
};
export const currentRoom = (v: PlainView) => v.sectionRoom[v.section];
export const showSection = (section: Section) => view.set({ section, switcher: false });
/** Goes to a room in its section (its own view as left) or, with `task`, to that task in it (null: its main copy); in
 *  the Review page, a task (a review's copy, taskId's path) or the main copy docks its conversation beside the board */
export function go(roomId: string, section: Section, task?: string | null) {
  if (section === 'review') { view.set(v => ({ section, switcher: false, review: task ? 'wt:' + task.slice(roomId.length + 1) : task === null ? 'room:' + roomId : v.review })); return; }
  view.set(v => ({ section, sectionRoom: { ...v.sectionRoom, [section]: roomId }, switcher: false,
    rooms: task === undefined ? v.rooms : { ...v.rooms, [roomId]: { ...v.rooms[roomId], task: task ?? undefined } } }));
}
export function showPanel(panel: RoomPanel) {
  view.set(v => { const id = currentRoom(v); return id ? { rooms: { ...v.rooms, [id]: { ...v.rooms[id], panel } } } : {}; });
}
/** The Review page's docked conversation: a place, or none (the board alone) */
export const dockReview = (place?: string) => view.set({ section: 'review', switcher: false, review: place });
export const openSwitcher = (open: boolean) => view.set({ switcher: open });
export const foldRail = (folded: boolean) => view.set({ railFolded: folded });
const toggled = <T>(l: T[] | undefined, x: T) => (l ?? []).includes(x) ? (l ?? []).filter(y => y !== x) : [...(l ?? []), x];
/** Folds or unfolds a room group in a list (`scope`: a section, or `board`) */
export const foldGroup = (scope: string, group: string) => view.set(v => ({ folded: toggled(v.folded, `${scope}:${group}`) }));
/** Pins a section's sidebar open or folds it to its strip (which opens over the page on hover or focus) */
export const toggleStrip = (section: Section) => view.set(v => ({ strip: toggled(v.strip, section) }));
