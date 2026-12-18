// Barra de ventanas, abajo a la izquierda: está siempre que haya alguna ventana abierta. Una fila por tipo, una
// encima de otra: intercomunicadores (COM, one chip per room: room · state · count; those that don't fit behind «+N»,
// sticky so switching conversations doesn't reshuffle the row; and ⋯ N with every open conversation), terminales (TERM), navegadores (NAV), el cliente de git (GIT) y los archivos (ARCH). Las minimizadas van hundidas. Un clic abre la ventana o la trae delante; si ya estaba delante, la minimiza.
// Con teclado: ⌘B desde cualquier sitio (o B en el refugio) entra en la barra; ←→ eligen, ↑↓ cambian de fila,
// Intro abre, X cierra (con lo de siempre: si hay algo en marcha, pregunta) y Esc (o ⌘B) sale.
import { Fragment, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { t } from '@shared/language';
import { terminals, onFront, minimize, askClose as closeTerminal } from './Terminals';
import { intercoms, type WindowCom, minimizeIntercom, restoreIntercom, sessionPilot, withText, openConversation, askClose as closeIntercom, useFlags, useRoomOrder } from './intercom/state';
import { roomTalkers, TalkerRow } from './intercom/talkers';
import { ComTabs } from './intercom/ComTabs';
import { juego, type DwellerSummary } from './gameState';
import type { SessionSummary } from '@shared/protocol';
import { recentFirst, sessionRecency } from '@shared/recent';
import { flaggedInIntercom } from '@shared/flagged';
import { byRoomOrder, roomOrderOf, moveRoom, chipTarget } from '@shared/roomOrder';
import { live, client, addNotice } from '../net/client';
import { Store } from './store';
import { writing } from '../ui-core/keyboard';
import { SFX } from '../ui-core/audio';
import { MAC, CMD, FlagMark } from './windows';
import { interlocutor } from './copies';
import { overflowChips } from './tabOrder';
import { browsers, SPOTS, pageTitle, onFront as navOnFront, minimize as navMinimize, close as navClose } from './Browsers';
import { windowGit, onFrontGit, minimizeGit, closeGit } from './git/window';
import { filesWindow, onFrontFiles, minimizeFiles, closeFiles } from './files/window';

const STATE_TEXT: Record<string, string> = { starting: t('windows.starting'), working: t('windows.working'), waiting: t('windows.waitingForYou'), error: t('windows.fault'), finished: t('windows.finished'), idle: t('windows.ready') };
const URGENCY: Record<string, number> = { waiting: 0, error: 1, working: 2, starting: 2, finished: 3, idle: 4 };

// the intercoms grouped by room: one chip per room, opening the one with the most recent conversation (or the last
// one in front), in the order the Overseer arranged them in the ⋯ N list (shared/roomOrder.ts); its hover list holds
// one row per talker of the room (its dweller, each worktree's hologram)
type Com = { v: WindowCom; h: DwellerSummary; sess: SessionSummary[] };
export function comRooms(list: WindowCom[], sessions: Record<string, SessionSummary>, who: (id: string) => DwellerSummary | null | undefined, order = roomOrderOf(live.get().state?.settings)) {
  const rooms = new Map<string, { room: string; name: string; coms: Com[] }>();
  for (const v of list) {
    const h = who(v.dwellerId); if (!h) continue;
    const sess = v.tabs.map(p => (p.view.type === 'session' ? sessions[p.view.sessionId] : undefined)).filter(Boolean) as SessionSummary[];
    const g = rooms.get(h.room) ?? { room: h.room, name: h.nameRoom, coms: [] };
    g.coms.push({ v, h, sess }); rooms.set(h.room, g);
  }
  return byRoomOrder([...rooms.values()], g => g.room, order).map(g => {
    const last = (c: Com) => Math.max(0, ...c.sess.map(s => s.updated));
    const latest = [...g.coms].sort((a, b) => last(b) - last(a) || b.v.z - a.v.z)[0];
    const sess = g.coms.flatMap(c => c.sess.map(s => ({ s, h: c.h }))).sort((a, b) => (URGENCY[a.s.state] ?? 5) - (URGENCY[b.s.state] ?? 5) || recentFirst(sessionRecency(a.s), sessionRecency(b.s)));
    // what a click opens: the conversation with something for you (waiting, failed, unread), on its tab; else the latest
    const aTi = sess.find(x => x.s.state === 'waiting' || x.s.state === 'error' || (x.s.state === 'finished' && x.s.unread));
    return { ...g, latest, sess, aTi, open: () => (aTi ? openConversation(aTi.s.id) : restoreIntercom(latest.v.dwellerId)) };
  });
}

// the COM row's rooms left out for lack of room (by urgency), measured by the bar and kept from one measure to the
// next; the keyboard goes through them after the ones in view, on the «+N» chip
const comOutside = new Store<{ rooms: string[] }>({ rooms: [] });
// the rooms as the COM row goes: those in view in their order, then those behind «+N»
function comOrder<T extends { room: string }>(rooms: T[], outside: string[]) {
  const hidden = outside.map(s => rooms.find(g => g.room === s)).filter(Boolean) as T[];
  return { views: rooms.filter(g => !hidden.includes(g)), hidden };
}
// which rooms are most relevant to keep in view: waiting, failed, unread, then the rest in order
const roomRank = (g: ReturnType<typeof comRooms>[number]) =>
  g.aTi ? ({ waiting: 0, error: 1 } as Record<string, number>)[g.aTi.s.state] ?? 2 : 3;

interface Item { key: string; isOpen: boolean; open: () => void; minimize: () => void; close: () => void }
// las dos filas tal como se ven (las usan el ratón y el teclado)
function rows(): Item[][] {
  const talking = juego.get().talkingWith;
  const terms = terminals.get().list, visible = terms.filter(v => !v.minimized);
  const ahead = visible.length ? visible.reduce((a, b) => (b.z > a.z ? b : a)).id : null;
  const { views, hidden } = comOrder(comRooms(intercoms.get().list, live.get().sessions, id => interlocutor(id)), comOutside.get().rooms);
  const coms: Item[] = [...views, ...hidden].map(g => {
    const inRoom = g.coms.some(c => c.v.dwellerId === talking);
    return {
      key: 'c:' + g.room, isOpen: inRoom,
      open: () => { if (!inRoom) g.open(); }, minimize: minimizeIntercom,
      // closes every intercom of the room; if one asks (something running), its question shows in its window
      close: () => {
        for (const c of g.coms) closeIntercom(c.v.dwellerId);
        const question = g.coms.find(c => intercoms.get().list.find(x => x.dwellerId === c.v.dwellerId)?.confirm);
        if (question && talking !== question.v.dwellerId) restoreIntercom(question.v.dwellerId);
      },
    };
  });
  const tes: Item[] = terms.map(v => ({ key: 't:' + v.id, isOpen: !v.minimized && v.id === ahead, open: () => onFront(v.id), minimize: () => minimize(v.id), close: () => closeTerminal(v.id) }));
  const navs: Item[] = browsers.get().list.map(v => ({ key: 'n:' + v.id, isOpen: !v.minimized, open: () => navOnFront(v.id), minimize: () => navMinimize(v.id), close: () => navClose(v.id) }));
  const g = windowGit.get();
  const git: Item[] = g.open ? [{ key: 'g', isOpen: !g.minimized, open: onFrontGit, minimize: minimizeGit, close: closeGit }] : [];
  const a = filesWindow.get();
  const arch: Item[] = a.isOpen ? [{ key: 'a', isOpen: !a.minimized, open: onFrontFiles, minimize: minimizeFiles, close: closeFiles }] : [];
  return [coms, tes, navs, git, arch];
}
const hasSomething = (fs: Item[][]) => fs.some(f => f.length);
// la fila con algo más cercana a la pedida (si se vació mientras se elegía)
const validRow = (fs: Item[][], row: number) => { for (let d = 0; d < fs.length; d++) for (const f of [row - d, row + d]) if (fs[f]?.length) return f; return -1; };

// ---------------------------------------------------------------- manejo por teclado
export const selection = new Store<{ current: { row: number; i: number } | null }>({ current: null });
let before: Element | null = null;
export function enter() {
  const fs = rows();
  if (!hasSomething(fs)) { SFX.notAllowed(); return; }
  // empieza en la ventana que se está usando, o en la primera
  let row = fs.findIndex(f => f.some(x => x.isOpen)); if (row < 0) row = fs.findIndex(f => f.length);
  const i = Math.max(0, fs[row].findIndex(x => x.isOpen));
  before = document.activeElement; (document.activeElement as HTMLElement | null)?.blur?.();
  selection.set({ current: { row, i } }); SFX.open();
}
function exit(backOnFocus = true) {
  selection.set({ current: null });
  if (backOnFocus && before instanceof HTMLElement && document.contains(before)) before.focus();
  before = null;
}
addEventListener('keydown', e => {
  const cmdB = (MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && e.shiftKey) && !e.altKey && e.code === 'KeyB';
  const sel = selection.get().current;
  if (!sel) {
    const j = juego.get();
    const bLoose = e.code === 'KeyB' && !e.metaKey && !e.ctrlKey && !e.altKey && !j.talkingWith && !j.panel && !writing(e);
    if (cmdB || bLoose) { e.preventDefault(); e.stopPropagation(); enter(); }
    return;
  }
  // dentro de la barra, todas las teclas son suyas
  e.preventDefault(); e.stopPropagation();
  const fs = rows();
  const row = validRow(fs, sel.row);
  if (row < 0) { exit(); return; }
  const n = fs[row].length;
  const i = Math.min(sel.i, n - 1), el = fs[row][i];
  if (cmdB || e.code === 'Escape') { exit(); SFX.close(); }
  else if (e.code === 'ArrowRight' || e.code === 'KeyD') { selection.set({ current: { row, i: (i + 1) % n } }); SFX.tick(); }
  else if (e.code === 'ArrowLeft' || e.code === 'KeyA') { selection.set({ current: { row, i: (i - 1 + n) % n } }); SFX.tick(); }
  else if (e.code === 'ArrowUp' || e.code === 'ArrowDown' || e.code === 'KeyW' || e.code === 'KeyS') {
    const step = e.code === 'ArrowUp' || e.code === 'KeyW' ? -1 : 1;
    let other = row; do other = (other + step + fs.length) % fs.length; while (!fs[other].length);
    if (other !== row) { selection.set({ current: { row: other, i: Math.min(i, fs[other].length - 1) } }); SFX.tick(); }
  }
  else if (e.code === 'Enter' || e.code === 'KeyE' || e.code === 'Space') { exit(false); el.open(); SFX.click(); }
  else if (e.code === 'KeyX' || e.code === 'Backspace' || e.code === 'Delete') { exit(false); el.close(); }
  else if (e.code === 'KeyM') { el.minimize(); }
}, true);

// ---------------------------------------------------------------- interfaz
// testid: a data-testid prefix for QA (the plain client's `plain`: `plain-bar`, `plain-com-<room>`)
export function Bar({ testid }: { testid?: string } = {}) {
  const terms = terminals.use(e => e.list);
  const coms = intercoms.use(e => e.list);
  const talking = juego.use(e => e.talkingWith);
  const who = juego.use(e => (id: string) => interlocutor(id, e));
  const sessions = live.use(e => e.sessions);
  const dwellers = juego.use(e => e.dwellers), copies = juego.use(e => e.copies);
  const navs = browsers.use(e => e.list);
  const git = windowGit.use(e => e);
  const arch = filesWindow.use(e => e);
  const repos = live.use(e => e.repos);
  const sel = selection.use(e => e.current);
  const outside = comOutside.use(e => e.rooms);
  const flags = useFlags();
  const box = useRef<HTMLDivElement>(null), measured = useRef<HTMLDivElement>(null);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => { addEventListener('resize', redraw); return () => removeEventListener('resize', redraw); }, []);
  // hovering an intercom chip shows its panels, to go straight to one (fixed: the row clips what overflows it)
  const [peek, setPeek] = useState<{ id: string; x: number; y: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const keep = () => clearTimeout(timer.current);
  const leave = () => { clearTimeout(timer.current); timer.current = setTimeout(() => setPeek(null), 200); };
  // un clic fuera de la barra la suelta
  useEffect(() => { if (!sel) return; const f = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) exit(false); }; addEventListener('pointerdown', f, true); return () => removeEventListener('pointerdown', f, true); }, [!!sel]);
  const order = useRoomOrder();
  const rooms = comRooms(coms, sessions, who, order);
  // dragging a COM chip onto another chip's place (or ⇧←→ on a focused one) moves its room, in the same order as the
  // ⋯ N list (shared/roomOrder.ts); dropped on «+N», it goes to the end
  const [drag, setDrag] = useState<{ room: string; over?: string } | null>(null);
  const refocus = useRef<string | null>(null);
  useEffect(() => {
    if (!refocus.current) return;
    box.current?.querySelector<HTMLElement>(`.bar-row.com > [data-room="${CSS.escape(refocus.current)}"]`)?.focus(); refocus.current = null;
  });
  // how many COM chips fit: the bar is as wide as its column lets it; the chips are measured in a hidden copy of the row
  useLayoutEffect(() => {
    const m = measured.current, bar = box.current;
    if (!m || !bar) { if (comOutside.get().rooms.length) comOutside.set({ rooms: [] }); return; }
    const col = getComputedStyle(bar.parentElement ?? bar), b = getComputedStyle(bar), row = m.parentElement!;
    const px = (v: string) => parseFloat(v) || 0, gap = px(getComputedStyle(m).columnGap);
    const fixed = [...row.children].filter(x => x !== m && !x.matches('.chip-terminal, .barra-mas')).reduce((a, x) => a + (x as HTMLElement).offsetWidth + gap, 0);
    const fits = (px(col.maxWidth) || innerWidth) - px(b.paddingLeft) - px(b.paddingRight) - px(b.borderLeftWidth) - px(b.borderRightWidth) - 6 - fixed;
    const ws = rooms.map(g => (m.querySelector(`[data-room="${CSS.escape(g.room)}"]`) as HTMLElement | null)?.offsetWidth ?? 0);
    const more = (m.querySelector('.barra-mas') as HTMLElement | null)?.offsetWidth ?? 0;
    // sticky: those out stay out and the rest in; only the one in front is swapped in, for the least relevant in view
    const before = comOutside.get().rooms.map(s => rooms.findIndex(g => g.room === s)).filter(i => i >= 0);
    const front = rooms.findIndex(g => g.coms.some(c => c.v.dwellerId === talking));
    const newer = overflowChips(ws.map(w => w + gap), rooms.map(roomRank), fits, more + gap, before, front).map(i => rooms[i].room);
    if (newer.join('\n') !== comOutside.get().rooms.join('\n')) comOutside.set({ rooms: newer });
  });
  const fs = rows();
  if (!hasSomething(fs)) return null;
  const visible = terms.filter(v => !v.minimized);
  const ahead = visible.length ? visible.reduce((a, b) => (b.z > a.z ? b : a)).id : null;
  const marked = (row: number, i: number) => !!sel && validRow(fs, sel.row) === row && Math.min(sel.i, fs[row].length - 1) === i;
  const { views, hidden } = comOrder(rooms, outside);
  const shown = rooms.map(g => g.room), inView = views.map(g => g.room);
  const moveChip = (room: string, target: string | number | undefined) => {
    const to = target === undefined ? undefined : chipTarget(shown, inView, room, target); if (!to) return;
    SFX.tick();
    client.action('com.roomOrder', { order: moveRoom(order, shown, room, to) }).catch(e => { SFX.error(); addNotice('error', (e as Error).message); });
  };
  // where a dragged chip will land: a line before the chip it's over going left, after it going right, before «+N»
  const dropMark = (over: string) => !drag || drag.over !== over || !chipTarget(shown, inView, drag.room, over) ? ''
    : over === '+' || shown.indexOf(over) < shown.indexOf(drag.room) ? ' drop-before' : ' drop-after';
  const dropOn = (over: string) => ({
    onDragOver: (e: React.DragEvent) => { if (!drag) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (drag.over !== over) setDrag({ ...drag, over }); },
    onDrop: (e: React.DragEvent) => { if (!drag) return; e.preventDefault(); moveChip(drag.room, over); setDrag(null); },
  });
  // the «+N» list opens on hover or click, and by itself while the keyboard is on one of the rooms behind it
  const inHidden = !!sel && validRow(fs, sel.row) === 0 && Math.min(sel.i, fs[0].length - 1) >= views.length;
  const whoIs = (h: DwellerSummary) => h.copy ? t('windows.authorSHolographicCopyBranch', { author: h.copy.nameAuthor, branch: h.copy.branch }) : h.name;
  // how many of a room's conversations in its intercoms are marked as pending (⚑, shared/flagged.ts), closed ones too
  const flaggedOf = (g: (typeof rooms)[number]) => flaggedInIntercom(g.coms.flatMap(c => c.v.tabs), sessions, flags);
  // a room's chip: its pilot, the room, its most urgent conversation's state, how many it has open and its ⚑ pending ones
  // (who and what in its title); waiting goes before pending in its colour
  const chip = (g: (typeof rooms)[number], mark: boolean, measure = false) => {
    const worst = g.sess[0], open = g.coms.some(c => c.v.dwellerId === talking), nFlagged = flaggedOf(g);
    const h = g.coms.find(c => c.v.dwellerId === talking)?.h ?? g.aTi?.h ?? g.latest.h;
    // something typed and not sent in one of its intercoms other than the one in front
    const drafts = g.coms.filter(c => c.v.dwellerId !== talking && c.v.tabs.some(withText));
    const kind = 'chip-terminal' + (h.copy ? ' of-copy' : '') + (open ? ' front' : ' minimized') + (worst?.s.state === 'waiting' ? ' urgent' : nFlagged ? ' pending' : '') + (mark ? ' marked' : '');
    const dragKind = (drag?.room === g.room ? ' dragging' : '') + dropMark(g.room);
    const body = <>
      <span className={'pilot ' + sessionPilot(worst?.s)} />
      {g.name}{worst ? <small> · {STATE_TEXT[worst.s.state] ?? worst.s.state}</small> : null}{g.sess.length > 1 ? <small> ({g.sess.length})</small> : null}{nFlagged ? <> <FlagMark on n={nFlagged > 1 ? nFlagged : undefined} /></> : null}{drafts.length ? <span className="mark-draft"> ✎</span> : null}
    </>;
    if (measure) return <button key={g.room} tabIndex={-1} data-room={g.room} className={kind}>{body}</button>;
    return (
      <button key={g.room} data-room={g.room} data-testid={testid && `${testid}-com-${g.room}`} onMouseEnter={e => { keep(); if (drag) return; const r = e.currentTarget.getBoundingClientRect(); setPeek({ id: g.room, x: r.left, y: r.top }); }} onMouseLeave={leave}
        className={kind + dragKind} onClick={() => { if (open) minimizeIntercom(); else g.open(); }}
        draggable onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', g.name); setPeek(null); setDrag({ room: g.room }); }} onDragEnd={() => setDrag(null)} {...dropOn(g.room)}
        onKeyDown={e => {
          const step = !e.shiftKey || e.metaKey || e.ctrlKey || e.altKey ? 0 : e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
          if (!step) return;
          e.preventDefault(); e.stopPropagation(); refocus.current = g.room;
          moveChip(g.room, step);
        }}
        title={`${g.name}: ${g.coms.map(c => whoIs(c.h)).join(', ')}\n${worst ? `${whoIs(worst.h)} · ${STATE_TEXT[worst.s.state] ?? worst.s.state} · ${worst.s.title || t('windows.conversation')}\n` : ''}${nFlagged ? t(nFlagged > 1 ? 'windows.flag.marksTitle' : 'windows.flag.markTitle', { n: nFlagged }) + '\n' : ''}${drafts.length ? t('windows.unsentDraftWith', { who: drafts.map(c => whoIs(c.h)).join(', ') }) + '\n' : ''}${open ? t('windows.clickToMinimize') : t('windows.clickToGoBackTo', { name: whoIs(g.aTi?.h ?? g.latest.h) })}\n${t('windows.moveChip')}`}>
        {body}
      </button>
    );
  };
  // who a room's hover and «+N» lists show: every talker of the room (its dwellers and each worktree's hologram, with an
  // intercom panel open or not; those without a conversation last), as the selector above the portrait, with the one
  // open now selected, or else the one its chip opens (the most important); a click brings that talker's intercom,
  // opening it if it had none
  const talkersOf = (g: (typeof rooms)[number]) => roomTalkers(g.room, dwellers, copies, coms, sessions, flags);
  const isOpen = (g: (typeof rooms)[number]) => g.coms.some(c => c.v.dwellerId === talking);
  const selected = (g: (typeof rooms)[number]) => isOpen(g) ? talking : (g.aTi?.h ?? g.latest.h).id;
  const talkerRows = (g: (typeof rooms)[number], sel: boolean) => talkersOf(g).map(q => (
    <TalkerRow key={q.x.id} q={q} current={q.x.id === talking} sel={sel && q.x.id === selected(g)}
      onClick={() => { setPeek(null); if (q.x.id !== talking) restoreIntercom(q.x.id); }} />
  ));
  return (
    <div ref={box} data-testid={testid && `${testid}-bar`} className={'bar-windows interactive' + (sel ? ' selecting' : '')}>
      {sel && <div className="bar-help"><kbd>←→</kbd> {t('menu.select')} <kbd>↑↓</kbd> {t('windows.row')} <kbd>{t('windows.enter')}</kbd> {t('windows.open')} <kbd>X</kbd> {t('menu.close')} <kbd>M</kbd> {t('windows.minimize2')} <kbd>Esc</kbd> {t('windows.exit')}</div>}
      {rooms.length > 0 && (
        <div className="bar-row com">
          <span className="bar-type" title={t('windows.intercoms')}>COM</span>
          {views.map((g, i) => chip(g, marked(0, i)))}
          {hidden.length > 0 && (
            <button className={'chip-terminal barra-mas minimized' + (hidden.some(g => g.sess[0]?.s.state === 'waiting') ? ' urgent' : hidden.some(g => flaggedOf(g)) ? ' pending' : '') + (inHidden ? ' marked' : '') + dropMark('+')} {...dropOn('+')}
              onMouseEnter={e => { keep(); const r = e.currentTarget.getBoundingClientRect(); setPeek({ id: '+', x: r.left, y: r.top }); }} onMouseLeave={leave}
              onClick={e => { const r = e.currentTarget.getBoundingClientRect(); setPeek(a => (a?.id === '+' ? null : { id: '+', x: r.left, y: r.top })); }}
              title={t('windows.moreRooms', { n: hidden.length })}>
              <span className={'pilot ' + sessionPilot(hidden[0].sess[0]?.s)} />+{hidden.length}
            </button>
          )}
          {/* a hidden copy of every chip, to measure what fits */}
          <div ref={measured} className="bar-measure" aria-hidden>
            {rooms.map(g => chip(g, false, true))}
            <button tabIndex={-1} className="chip-terminal barra-mas"><span className="pilot" />+{rooms.length}</button>
          </div>
          <ComTabs />
        </div>
      )}
      {(peek?.id === '+' || inHidden) && hidden.length > 0 && (() => {
        // right above «+N», growing to the left (it sits at the row's end)
        const r = box.current?.querySelector('.bar-row.com > .barra-mas')?.getBoundingClientRect(); if (!r) return null;
        return (
          <div className="peek-bar peek-bar-more" style={{ right: innerWidth - r.right, bottom: innerHeight - r.top + 4, '--gap': `${r.right - 8}px` } as React.CSSProperties} onMouseEnter={keep} onMouseLeave={leave}>
            {hidden.map((g, j) => <Fragment key={g.room}>
              <div className="peek-bar-group">{g.name}</div>
              {talkerRows(g, hidden.some((_, k) => marked(0, views.length + k)) ? marked(0, views.length + j) : hidden.some(isOpen) ? isOpen(g) : j === 0)}
            </Fragment>)}
          </div>
        );
      })()}
      {peek && peek.id !== '+' && (() => {
        // one row per talker of the room (its dweller, each hologram), as the selector above the portrait
        const g = rooms.find(x => x.room === peek.id);
        return g ? (
          <div className="peek-bar" style={{ left: peek.x, bottom: innerHeight - peek.y + 4, '--gap': `${innerWidth - peek.x - 8}px` } as React.CSSProperties} onMouseEnter={keep} onMouseLeave={leave}>
            {talkerRows(g, true)}
          </div>
        ) : null;
      })()}
      {terms.length > 0 && (
        <div className="bar-row term">
          <span className="bar-type" title={t('windows.terminals')}>TERM</span>
          {terms.map((v, i) => {
            const inRunning = v.tabs.filter(p => !p.inPrompt);
            return (
              <button key={v.id} className={'chip-terminal' + (v.minimized ? ' minimized' : '') + (v.id === ahead ? ' front' : '') + (marked(1, i) ? ' marked' : '')}
                onClick={() => (v.minimized || v.id !== ahead ? onFront(v.id) : minimize(v.id))}
                title={`${v.cwd}\n${v.minimized ? t('windows.clickToOpen') : v.id === ahead ? t('windows.clickToMinimize2') : t('windows.clickToBringToFront')}`}>
                <span className={'pilot ' + (inRunning.length ? 'working' : 'idle')} />
                {v.title}{inRunning.length ? ` · ${inRunning.map(p => p.program).join(', ')}` : ''}{v.tabs.length > 1 ? <small> ({v.tabs.length})</small> : null}
              </button>
            );
          })}
        </div>
      )}
      {navs.length > 0 && (
        <div className="bar-row nav">
          <span className="bar-type" title={t('windows.browsers')}>NAV</span>
          {navs.map((v, i) => {
            const name = SPOTS[v.id]?.name ?? v.id, page = pageTitle(v);
            return (
              <button key={v.id} className={'chip-terminal' + (v.minimized ? ' minimized' : ' front') + (marked(2, i) ? ' marked' : '')}
                onClick={() => (v.minimized ? navOnFront(v.id) : navMinimize(v.id))}
                title={`${v.title}\n${v.url}\n${v.minimized ? t('windows.clickToOpen2') : t('windows.clickToMinimize')}`}>
                <span className={'pilot ' + (v.loading ? 'working' : 'idle')} />
                {name}{page ? <small> · {page.length > 40 ? page.slice(0, 39) + '…' : page}</small> : null}
              </button>
            );
          })}
        </div>
      )}
      {git.open && (
        <div className="bar-row git">
          <span className="bar-type" title={t('world.gitClient')}>GIT</span>
          <button className={'chip-terminal' + (git.minimized ? ' minimized' : ' front') + (marked(3, 0) ? ' marked' : '')}
            onClick={() => (git.minimized ? onFrontGit() : minimizeGit())} title={`${git.path ?? ''}\n${git.minimized ? t('windows.clickToOpen2') : t('windows.clickToMinimize')}`}>
            <span className={'pilot ' + (git.busy ? 'working' : 'idle')} />
            {git.path?.split('/').pop() ?? 'git'}{(() => { const r = Object.values(repos).find(x => x.path === git.path); return r?.branch ? <small> · {r.branch}{r.changes ? ` · ${t('windows.nChanges', { n: r.changes })}` : ''}</small> : null; })()}
          </button>
        </div>
      )}
      {arch.isOpen && (
        <div className="bar-row git">
          <span className="bar-type" title={t('windows.files')}>ARCH</span>
          <button className={'chip-terminal' + (arch.minimized ? ' minimized' : ' front') + (marked(4, 0) ? ' marked' : '')}
            onClick={() => (arch.minimized ? onFrontFiles() : minimizeFiles())} title={`${arch.root ?? ''}\n${arch.minimized ? t('windows.clickToOpen2') : t('windows.clickToMinimize')}`}>
            <span className="pilot idle" />
            {arch.root?.replace(/\/$/, '').split('/').pop() ?? t('windows.files2')}
          </button>
        </div>
      )}
      {!sel && <button className="key hint-shortcut" onClick={() => enter()} title={t('windows.useTheBarWithThe', { shortcut: `${CMD}B` })}>{CMD}B</button>}
    </div>
  );
}
