// The intercoms' shared state and actions: every place's tabs (`intercoms`, keyed by place: ../copies.ts), what is written in them, and opening,
// switching, closing and resuming conversations. The game's window (../Dialog.tsx) and the plain client read the same.
import type { SessionSummary, HistoryElement } from '@shared/protocol';
import { queuedIn } from '@shared/messageQueue';
import { flaggedIds, flagOf, tabFlaggable, type Flaggable } from '@shared/flagged';
import { t } from '@shared/language';
import { juego, type DwellerSummary } from '../gameState';
import { live, client, addNotice } from '../../net/client';
import { SFX } from '../../ui-core/audio';
import { Store } from '../store';
import { nextZ, type ItemTab, type TabState } from '../windows';
import { sessionPlace, interlocutor, roomPlace, copyTask, pathWorktree, worktreesKnown } from '../copies';
import { takeASurface } from '../surface';
import { roomOrderOf } from '@shared/roomOrder';
import { type AttachmentLocal, uploadFiles } from '../inputLine';
import { intercomsByPlace } from '../../migrateStorage';
import { syncIntercoms, dropLeft, savedIntercoms, restoredIntercoms, withText, type InView, type View, type TabCom, type WindowCom } from '../intercomSync';
export { withText, type WindowCom };

export const intercoms = new Store<{ list: WindowCom[] }>({ list: [] });

// ---------------------------------------------------------------- ventanas y pestañas
let nTab = 0;
export const newId = () => 'p' + (++nTab);
/** When a tab was opened, across intercoms: ids count up */
export const created = (id: string) => Number(id.slice(1));

// ---------------------------------------------------------------- lo escrito no se pierde
// Las pestañas y lo que el Supervisor tiene escrito en ellas (texto y adjuntos ya subidos) se guardan en la página y
// sobreviven a una recarga («Aplicar los cambios del juego»), a un reinicio del servidor y a que la conversación se
// cierre sin que él la cierre (sola, al reiniciar, desde fuera): entonces la pestaña se queda, lista para retomar la
// conversación (Enter), con lo escrito si lo había. Las pestañas se quedan hasta que él las cierra (Esc dos veces o
// cerrando la pestaña tras confirmarlo, si hay algo escrito).
// Tabs with nothing in them and no conversation are not kept: they go once he leaves them (dropLeft), and a reload
// doesn't bring them back.
const SAVED = 'shelter.intercoms';
// windows saved by dweller (before they were keyed by place) whose room comes with the server's state (adoptPending)
let pending: unknown[] = [];
/** Writes the intercoms to the page's storage now (also before the memory watchdog reloads: memoryReload.ts) */
export function saveIntercoms() {
  try { localStorage.setItem(SAVED, JSON.stringify([...savedIntercoms(intercoms.get().list), ...pending])); } catch {}
}
function restoreIntercoms(): WindowCom[] {
  try {
    const m = intercomsByPlace(JSON.parse(localStorage.getItem(SAVED) || '[]'));
    pending = m.pending;
    return restoredIntercoms(m.list, newId, nextZ);
  } catch { return []; }
}
// on the welcome: those windows to their rooms' places, joining one already open there
function adoptPending(state: any) {
  if (!pending.length) return;
  const dwellers: any[] = state?.dwellers ?? [];
  const m = intercomsByPlace(pending, id => dwellers.find(h => h.id === id)?.roomId);
  pending = [];
  const list = intercoms.get().list, adopted = restoredIntercoms(m.list, newId, nextZ);
  intercoms.set({ list: [...list.map(v => {
    const w = adopted.find(x => x.place === v.place); if (!w) return v;
    const has = (p: TabCom) => p.view.type === 'session' && v.tabs.some(q => q.view.type === 'session' && q.view.sessionId === (p.view as { sessionId: string }).sessionId);
    return { ...v, tabs: [...v.tabs, ...w.tabs.filter(p => !has(p))], known: [...new Set([...v.known, ...w.known])] };
  }), ...adopted.filter(w => !list.some(v => v.place === w.place))] });
  saveIntercoms();
}
if (typeof window !== 'undefined') {
  intercoms.set({ list: restoreIntercoms() });
  let t: ReturnType<typeof setTimeout> | undefined;
  intercoms.subscribe(() => { clearTimeout(t); t = setTimeout(saveIntercoms, 250); });
  addEventListener('pagehide', saveIntercoms); addEventListener('beforeunload', saveIntercoms);
}
// Al servidor, las conversaciones que se están viendo o tienen algo escrito: esas no se cierran solas (media hora
// quietas) mientras el Supervisor las lee o contesta
let useSignature = '';
function notifyInUse() {
  const talking = juego.get().talkingWith, ids = new Set<string>();
  for (const v of intercoms.get().list) for (const p of v.tabs) if (p.view.type === 'session' && (withText(p) || (v.place === talking && p.id === v.active))) ids.add(p.view.sessionId);
  const f = [...ids].sort().join('|'); if (f === useSignature) return;
  useSignature = f; client.send({ t: 'inUse', sessions: [...ids] });
}
export const liveSessions = (place: string) => Object.values(live.get().sessions).filter(s => sessionPlace(s) === place && s.state !== 'closed' && !closingSessions.has(s.id));
export const closingSessions = new Set<string>();   // sesiones que se han mandado cerrar (no vuelven a abrir pestaña)
export const inRunning = (s?: SessionSummary) => !!s && (s.state === 'starting' || s.state === 'working' || s.state === 'waiting');
export const urgency = (s: SessionSummary) => s.state === 'waiting' ? 0 : s.state === 'error' ? 1 : s.state === 'finished' && s.unread ? 2 : inRunning(s) ? 3 : 4;
/** Its state on the tabs (windows.tsx): unread is not the same as read */
export const tabState = (s?: SessionSummary): TabState | undefined => !s ? undefined : s.state === 'waiting' ? 'waiting' : s.state === 'error' ? 'error' : s.state === 'finished' && s.unread ? 'unread' : inRunning(s) ? 'working' : 'idle';
export const sessionPilot = (s?: SessionSummary) => !s ? 'idle' : s.state === 'waiting' ? 'waiting' : s.state === 'error' ? 'error' : inRunning(s) ? 'working' : 'idle';
export const sessionOf = (p: TabCom) => (p.view.type === 'session' ? live.get().sessions[p.view.sessionId] : undefined);

export const win = (place: string) => intercoms.get().list.find(v => v.place === place);
/** La conversación de la pestaña a la vista en el intercomunicador abierto (para el buscador). */
export function sessionInView(): SessionSummary | undefined {
  const hid = juego.get().talkingWith, v = hid ? win(hid) : undefined, p = v?.tabs.find(x => x.id === v.active);
  const s = p && sessionOf(p);
  return s && s.state !== 'closed' ? s : undefined;
}
export function update(hid: string, f: Partial<WindowCom> | ((v: WindowCom) => Partial<WindowCom>)) {
  intercoms.set(e => ({ list: e.list.map(v => (v.place === hid ? { ...v, ...(typeof f === 'function' ? f(v) : f) } : v)) }));
}
export function setTab(hid: string, pid: string, p: Partial<TabCom>) { update(hid, v => ({ tabs: v.tabs.map(x => (x.id === pid ? { ...x, ...p } : x)) })); }

export function newTab(hid: string, view: View = { type: 'menu' }) {
  const id = newId();
  update(hid, v => ({ tabs: [...v.tabs, { id, view }], active: id }));
  SFX.open();
}
export function activate(hid: string, pid: string) {
  update(hid, { active: pid }); SFX.tick();
}
export function goView(hid: string, pid: string, view: View) { setTab(hid, pid, { view, draft: undefined, attachments: undefined }); }
// los adjuntos que esperan en la pestaña (se suben solos: la pestaña puede minimizarse mientras tanto)
export function changeAttachments(hid: string, pid: string, f: (l: AttachmentLocal[]) => AttachmentLocal[]) { update(hid, v => ({ tabs: v.tabs.map(x => (x.id === pid ? { ...x, attachments: f(x.attachments ?? []) } : x)) })); }
export function attach(hid: string, pid: string, files: FileList | File[] | null | undefined, text?: string) {
  if (!files?.length) return;
  uploadFiles(files, a => changeAttachments(hid, pid, l => [...l, a]), (id, c) => changeAttachments(hid, pid, l => l.map(x => (x.id === id ? { ...x, ...c } : x))), text);
  SFX.tick();
}
export const removeAttachment = (hid: string, pid: string) => (id: string) => { changeAttachments(hid, pid, l => l.filter(x => x.id !== id)); SFX.click(); };

// volver al refugio sin cerrar nada: la ventana queda en la barra
export function minimizeIntercom() {
  if (!juego.get().talkingWith) return;
  SFX.close(); juego.set({ talkingWith: null, workIn: null }); window.dispatchEvent(new CustomEvent('shelter:dialog-end'));
}
/** Talking to a place (a dweller, a hologram): its intercom, with a tab for each of its jobs (the most urgent in front),
 *  brought to the front; the game's window (Dialog.tsx) and the plain client's room open it alike */
export function ensureIntercom(hid: string, maximized = false) {
  let v = win(hid);
  if (!v) {
    const sess = liveSessions(hid).sort((a, b) => a.created - b.created);
    const tabs: TabCom[] = sess.length ? sess.map(s => ({ id: newId(), view: { type: 'session', sessionId: s.id } })) : [{ id: newId(), view: { type: juego.get().workIn ? 'new' : 'menu' } }];
    const first = [...sess].sort((a, b) => urgency(a) - urgency(b) || b.updated - a.updated)[0];
    v = { place: hid, tabs, active: tabs[first ? sess.indexOf(first) : 0].id, maximized: maximized, z: nextZ(), known: sess.map(s => s.id) };
    intercoms.set(e => ({ list: [...e.list, v!] }));
    // una copia holográfica sin conversación abierta retoma por defecto la última de su worktree (si sigue en el menú)
    if (!sess.length && !juego.get().workIn) resumeLastOfCopy(hid, tabs[0].id);
    if (!sess.length) return;
  } else update(hid, { z: nextZ() });
  // «trabajar dentro de la copia» (worktree) llega con el worktree elegido: pestaña de trabajo nuevo
  if (juego.get().workIn) newTab(hid, { type: 'new' });
}
function resumeLastOfCopy(hid: string, pid: string) {
  const c = interlocutor(hid);
  if (!c?.copy) return;
  client.ask<HistoryElement[]>({ t: 'history', roomId: c.room, cwd: c.copy.path }).then(list => {
    const last = list.filter(x => !x.outside).sort((a, b) => b.modified - a.modified)[0];
    if (!last) return;
    const p = win(hid)?.tabs.find(x => x.id === pid);
    if (p?.view.type === 'menu') setTab(hid, pid, { view: { type: 'new', resume: last } });
  }).catch(() => {});
}
// Esc arriba del todo: con trabajos (o algo escrito), minimizar; sin ellos no queda nada que guardar y se cierra
export function exit(hid: string) {
  const v = win(hid);
  if (v?.tabs.some(p => sessionOf(p) || withText(p))) minimizeIntercom();
  else { intercoms.set(e => ({ list: e.list.filter(x => x.place !== hid) })); minimizeIntercom(); }
}
// The intercom shows that place's window as it was. Switching conversation (an intercom or a panel already open)
// leaves the view where it is; from the shelter, or with `travel` (⌘K), it fast-travels to whoever is drawn for it
export function restoreIntercom(hid: string, travel = false) {
  const h = interlocutor(hid); if (!h) return;
  const j = juego.get(), stay = !travel && (!!j.talkingWith || !!j.panel);
  window.dispatchEvent(new CustomEvent('shelter:go', { detail: { roomId: h.room, place: hid, talk: true, stay } }));
}
// Desde el buscador (⌘K): una conversación abierta, en su pestaña y con su habitante a la vista
export function openConversation(sessionId: string, travel = false) {
  const s = live.get().sessions[sessionId]; if (!s || s.state === 'closed') return;
  const hid = sessionPlace(s);
  sync();   // la ventana y la pestaña de cada trabajo vivo existen siempre
  const v = win(hid);
  const t = v?.tabs.find(p => p.view.type === 'session' && p.view.sessionId === sessionId);
  if (v && t) update(hid, { active: t.id, z: nextZ() });
  else if (v) newTab(hid, { type: 'session', sessionId });
  restoreIntercom(hid, travel);
}
// …o una del archivo: si sigue viva, a ella; si no, a una pestaña para retomarla (Enter y sigue)
export function resumeConversation(hid: string, el: HistoryElement, travel = false) {
  const alive = Object.values(live.get().sessions).find(x => x.claudeId === el.claudeId && x.state !== 'closed');
  if (alive) { openConversation(alive.id, travel); return; }
  if (win(hid)) newTab(hid, { type: 'new', resume: el });
  else {
    // the new window also carries the place's live jobs, but the one being resumed in front
    const sess = liveSessions(hid).sort((a, b) => a.created - b.created), id = newId();
    const tabs: TabCom[] = [...sess.map(x => ({ id: newId(), view: { type: 'session' as const, sessionId: x.id } })), { id, view: { type: 'new', resume: el } }];
    intercoms.set(e => ({ list: [...e.list, { place: hid, tabs, active: id, maximized: false, z: nextZ(), known: sess.map(x => x.id) }] }));
  }
  restoreIntercom(hid, travel);
}
// A room's visitors (its sessions open outside the shelter): to its main copy's intercom, with the list of those
// sessions (the latest on top); each is resumed there (a worktree's moves by itself to its hologram)
export function claimVisitors(roomId: string) {
  const place = roomPlace(roomId);
  if (!interlocutor(place)) { SFX.notAllowed(); return; }
  const v = win(place), already = v?.tabs.find(x => x.view.type === 'visitors');
  if (already) update(place, { active: already.id });
  else if (v) newTab(place, { type: 'visitors' });
  else {
    const sess = liveSessions(place).sort((a, b) => a.created - b.created), id = newId();
    const tabs: TabCom[] = [...sess.map(x => ({ id: newId(), view: { type: 'session' as const, sessionId: x.id } })), { id, view: { type: 'visitors' } }];
    intercoms.set(e => ({ list: [...e.list, { place, tabs, active: id, maximized: false, z: nextZ(), known: sess.map(x => x.id) }] }));
  }
  restoreIntercom(place);
}
// retomar en esta pestaña una conversación del archivo, sin pasar por «trabajo nuevo» (la del visitante, ya confirmada)
export function resumeHere(h: DwellerSummary, pid: string, el: HistoryElement) {
  const hid = h.place;
  setTab(hid, pid, { sessionWait: true });
  client.ask<string>({ t: 'start', roomId: h.room, prompt: '', options: { resume: el.claudeId, cwd: el.cwd } })
    .then(sessionId => {
      update(hid, v => ({ known: [...v.known, sessionId], tabs: v.tabs.filter(x => x.id === pid || !(x.view.type === 'session' && x.view.sessionId === sessionId)).map(x => (x.id === pid ? { ...x, sessionWait: false, view: { type: 'session', sessionId } } : x)) }));
      sync();
    })
    .catch(() => { SFX.error(); setTab(hid, pid, { sessionWait: false, view: { type: 'new', resume: el } }); });
  SFX.shortSuccess();
}
export function toggleMaximize(hid: string) { update(hid, v => ({ maximized: !v.maximized })); SFX.click(); }
// cerrar termina las conversaciones de esas pestañas (quedan en el archivo); si alguna trabaja o espera, o tiene
// algo escrito sin enviar (que se borraría), se pregunta
export function askClose(hid: string, ids?: string[]) {
  const v = win(hid); if (!v) return;
  const which = ids ?? v.tabs.map(p => p.id);
  if (v.tabs.some(p => which.includes(p.id) && (inRunning(sessionOf(p)) || withText(p)))) { update(hid, { confirm: which }); SFX.lowNotice(); return; }
  closeAlready(hid, which);
}
export function closeAlready(hid: string, ids: string[]) {
  const v = win(hid); if (!v) return;
  for (const p of v.tabs) if (ids.includes(p.id)) { const s = sessionOf(p); if (s) { closingSessions.add(s.id); client.send({ t: 'closeSession', sessionId: s.id }); } }
  const rest = v.tabs.filter(p => !ids.includes(p.id));
  SFX.close();
  if (!rest.length) { intercoms.set(e => ({ list: e.list.filter(x => x.place !== hid) })); if (juego.get().talkingWith === hid) minimizeIntercom(); return; }
  const i = v.tabs.findIndex(p => p.id === v.active);
  update(hid, { tabs: rest, confirm: undefined, active: rest.some(p => p.id === v.active) ? v.active : rest[Math.min(i, rest.length - 1)].id });
}

// a la superficie: la conversación de esa pestaña sigue en tu escritorio; la pestaña se va sola cuando se cierra aquí
export function takeTab(hid: string, pid: string) {
  const p = win(hid)?.tabs.find(x => x.id === pid);
  const s = p && sessionOf(p);
  if (!s) { SFX.notAllowed(); return; }
  takeASurface({ sessions: [s.id] });
}

// Each live conversation has its tab, and one that starts by itself never takes the one in view (intercomSync.ts).
// Only with this connection's session list: before the welcome (on page load) or offline, the one there is not valid
// and tabs still alive would be removed.
let onDay = false;
export function sync() {
  if (!onDay) return;
  const list = intercoms.get().list;
  const { next, handoff } = syncIntercoms({ list, sessions: live.get().sessions, owner: s => sessionPlace(s), closing: closingSessions, talking: juego.get().talkingWith, newId, nextZ });
  if (next !== list) intercoms.set({ list: next });
  if (handoff) setTimeout(() => restoreIntercom(handoff));
}
live.subscribe(() => { if (!live.get().connected) onDay = false; sync(); });
client.listen(m => { if (m.t === 'welcome') { adoptPending(m.state); onDay = true; useSignature = ''; sync(); notifyInUse(); } });
intercoms.subscribe(notifyInUse); juego.subscribe(notifyInUse);
// a tab with nothing in it and no conversation goes once the Overseer leaves it (for another tab or out of the intercom)
const inView = (): InView => { const talking = juego.get().talkingWith; return { talking, active: talking ? win(talking)?.active : undefined }; };
export let seen = inView();
function dropLeftTabs() {
  const before = seen; seen = inView();
  const list = intercoms.get().list, next = dropLeft(list, before, seen);
  if (next !== list) intercoms.set({ list: next });
}
intercoms.subscribe(dropLeftTabs); juego.subscribe(dropLeftTabs);
// las copias aparecen (y se van) con el mundo: entonces cambia de quién son algunas conversaciones
let copiesSignature = '';
juego.subscribe(() => { const f = juego.get().copies.map(c => c.id).join('|'); if (f !== copiesSignature) { copiesSignature = f; sync(); } });

const VIEW_NAME: Record<string, string> = { menu: t('windows.menu'), new: t('windows.newJob'), history: t('windows.archive'), card: t('windows.profile'), visitors: t('world.visitors') };
/** A tab of `o`'s intercom as the strip and the list show it; flags: the conversations marked as pending */
export function tabItem(x: TabCom, o: DwellerSummary, sessions: Record<string, SessionSummary>, flags: Set<string>): ItemTab {
  const sx = x.view.type === 'session' ? sessions[x.view.sessionId] : undefined, path = pathWorktree(sx?.cwd, worktreesKnown());
  return { id: x.id, name: sx ? sx.title || t('windows.conversation') : x.sessionWait ? t('windows.starting2') : VIEW_NAME[x.view.type] ?? t('windows.menu'), state: x.sessionWait ? 'working' : tabState(sx),
    title: sx?.title, room: o.nameRoom, roomId: o.room, task: path ? copyTask(worktreesKnown().find(w => w.path === path) ?? { path }) : o.copy ? copyTask(o.copy) : undefined, activity: sx ? ago(sx.updated) : undefined, draft: withText(x), queued: queuedIn([sx]) || undefined,
    flagged: flagOf(tabFlaggable(x, sessions), flags) };
}
/** The rooms' order in the intercom lists (shared/roomOrder.ts), repainting when it changes */
export const useRoomOrder = () => roomOrderOf(live.use(e => e.state?.settings));
/** The conversations marked as pending (shared/flagged.ts), repainting when they change */
export const useFlags = () => flaggedIds(live.use(e => e.state?.settings));
/** ⚑ Mark a conversation as pending, or clear it: only the Overseer does (sending to it doesn't) */
export function toggleFlag(s: Flaggable | undefined) {
  const on = flagOf(s, flaggedIds(live.get().state?.settings));
  if (on === undefined) { SFX.notAllowed(); return; }
  SFX.tick();
  client.action('conversation.pending', { claudeId: s!.claudeId, on: !on }).catch(e => { SFX.error(); addNotice('error', (e as Error).message); });
}
/** The conversation of a tab, open or closed (shown, or about to be resumed), for its ⚑ */
export const tabConversation = (pid: string): Flaggable | undefined => { const p = intercoms.get().list.flatMap(w => w.tabs).find(x => x.id === pid); return tabFlaggable(p, live.get().sessions); };

/** Go to an intercom tab: its intercom comes to the front (if another was) on that tab */
export function goTab(pid: string) {
  const d = intercoms.get().list.find(w => w.tabs.some(p => p.id === pid))?.place; if (!d) return;
  if (d === juego.get().talkingWith) { activate(d, pid); return; }
  update(d, { active: pid, z: nextZ() }); SFX.tick(); restoreIntercom(d);
}
/** Close tabs of several intercoms: each asks about its own; if another one than the one in front has to ask, it switches to it */
export function closeTabs(pids: string[]) {
  const hid = juego.get().talkingWith;
  let other: string | undefined;
  for (const w of intercoms.get().list) {
    const ids = w.tabs.filter(p => pids.includes(p.id)).map(p => p.id); if (!ids.length) continue;
    askClose(w.place, ids);
    if (w.place !== hid && win(w.place)?.confirm) other ??= w.place;
  }
  if (other && !(hid && win(hid)?.confirm)) { update(other, { active: win(other)!.confirm![0] }); restoreIntercom(other); }
}

export function ago(when: number) {
  const m = Math.round((Date.now() - when) / 60000);
  if (m < 1) return t('windows.justNow'); if (m < 60) return t('windows.nMinAgo', { n: m }); const hh = Math.round(m / 60); if (hh < 48) return t('windows.nHAgo', { n: hh }); return t('windows.nDaysAgo', { n: Math.round(hh / 24) });
}
