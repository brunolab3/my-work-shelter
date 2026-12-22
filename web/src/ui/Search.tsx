// Buscador del refugio (⌘K, desde cualquier sitio: el refugio, un intercomunicador, una terminal o un navegador).
// Todo lo que no es del juego en sí (eso va en el menú de Esc) se encuentra aquí escribiendo, sin acordarse de teclas:
// - Conversaciones: las abiertas (las que te esperan, delante) y las recientes de todas las salas, para retomarlas.
// - Acciones: lo que antes estaba en teclas y botones sueltos (plano, git, cuaderno, terminal, música, webs…), cada
//   una con su tecla a la vista para aprenderla; sin escribir, las que más usas, primero.
// - Al escribir, también habitantes (hablar con…) y salas (ir a…).
// ↑↓ eligen, Enter abre, Esc o ⌘K cierran. Lo elegido se apunta (en este navegador) para ordenar las recurrentes.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { RecentConversation, SessionSummary } from '@shared/protocol';
import { Store } from './store';
import { t, tIs } from '@shared/language';
import { juego } from './gameState';
import { live, client, addNotice } from '../net/client';
import { SFX } from '../ui-core/audio';
import { MAC } from './windows';
import { openPanel, goA, busy, openGitOfRoom } from './Panels';
import { minimizeIntercom, openConversation, resumeConversation, ago, sessionInView } from './intercom/state';
import { toClaudeApp, allToPhone } from './surface';
import { togglePhone } from './intercom/phone';
import { reloadView } from '../ui-core/view';
import { sessionPlace, placeOf, interlocutor, roomPlace, talkerPlace } from './copies';
import { openBrowser } from './Browsers';
import { openGit } from './git/window';
import { musicShortcut } from './Disco';
import { enter as enterBar } from './Bar';
import { adaptRoom } from './RoomPanels';
import { describeWhen, describeWhenShort } from '@shared/scheduled';
import { openPreflight } from './Preflight';
import { verifyLadder } from './WorkLog';
import { jiraBoard } from './tasks';
import { worktreeTask } from '@shared/tasks';
import { openReviewPage } from './Review';
import { reviewPages } from './reviewCard';
import { pRKey } from '@shared/deploy';
import { taskHasPRs } from '@shared/preflight';
import { recentFirst, sessionRecency } from '@shared/recent';
import { typedRepo } from '@shared/openRoom';
import { githubRoom, openRoom } from './openRoom';

export const search = new Store<{ open: boolean }>({ open: false });
let recentLast: RecentConversation[] | null = null;   // las de la última vez: salen al momento mientras se piden otra vez
let before: Element | null = null;
export function openSearch() {
  if (ownCmdK) { ownCmdK(); return; }
  if (search.get().open) return;
  before = document.activeElement;
  search.set({ open: true }); SFX.open();
}
function closeSearch(backOnFocus = true) {
  if (!search.get().open) return;
  search.set({ open: false });
  if (backOnFocus && before instanceof HTMLElement && document.contains(before)) before.focus();
  before = null;
}
const isCmdK = (e: KeyboardEvent) => (MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey) && !e.altKey && !e.shiftKey && e.code === 'KeyK';
// a page with a ⌘K of its own (the plain client's switcher) takes it instead of the finder
let ownCmdK: (() => void) | null = null;
export const takeCmdK = (f: () => void) => { ownCmdK = f; };
const toggleSearch = () => { if (ownCmdK) ownCmdK(); else if (search.get().open) closeSearch(); else openSearch(); };
// in capture: before the terminals and the intercoms (⌘K is the shelter's everywhere)
addEventListener('keydown', e => {
  if (!isCmdK(e)) return;
  e.preventDefault(); e.stopPropagation();
  toggleSearch();
}, true);
// with the focus in a browser (<webview>) keys don't reach the page: Electron sends ⌘K here
(window as any).__searchShortcut = toggleSearch;

// ---------------------------------------------------------------- lo que se puede hacer
// antes de una acción del refugio, se despeja la vista (aparato abierto o intercomunicador delante)
function onShelter() { if (juego.get().panel) juego.set({ panel: null, panelData: null }); minimizeIntercom(); }
const K = MAC ? '⌘' : 'Ctrl+';
interface Action { id: string; text: string; hint?: string; key?: string; keys?: string; f: () => void }
// the tasks with a pre-flight at hand: those of the copies (worktrees, PR or not: their compare is reviewed before the
// first push), of your open PRs and then of the merged ones (to confirm a task fully landed)
function preflightTasks(): string[] {
  const out = new Set<string>();
  const prs = jiraBoard.get().prs;
  for (const c of juego.get().copies) { const k = c.copy && worktreeTask(c.copy); if (k) out.add(k); }
  for (const p of prs) { const k = (p.state === 'open' || p.state === 'draft') && pRKey(p); if (k) out.add(k); }
  for (const p of prs) { const k = p.state === 'merged' && pRKey(p); if (k) out.add(k); }
  return [...out].slice(0, 16);
}
const preflightAction = (k: string): Action => ({ id: 'preflight:' + k, text: t('preflight.action', { key: k }), hint: t('preflight.actionHint'), keys: `preflight pre-flight vuelo checks ci sync revision review bloqueos ${k}`, f: () => openPreflight(k) });   // over whatever is open: nothing closes
function actions(): Action[] {
  const j = juego.get();
  const room = (live.get().state?.rooms ?? []).find((s: any) => s.id === j.currentRoom);
  const coordination = ((live.get().state?.rooms ?? []) as any[]).find(s => s.type === 'coordination' && s.path);
  const withFolder =!!room && (room.path || room.folder || ['bridge', 'git', 'comms', 'calendar', 'logistics'].includes(room.type));
  const toView = sessionInView();
  return [
    ...(toView ? [{ id: 'app-claude', text: t('panels.continueTitleInTheClaude', { title: toView.title || t('windows.thisConversation') }), hint: t('panels.itClosesHere'), keys: 'claude app escritorio desktop abrir sacar', f: () => toClaudeApp({ sessionId: toView.id }) },
      { id: 'remote-control', text: t('panels.continueTitleOnYourPhone', { title: toView.title || t('windows.thisConversation') }), hint: t('panels.itStaysHere'), keys: 'remote control movil móvil phone telefono teléfono mobile', f: () => togglePhone(toView, true) }] : []),
    { id: 'all-to-phone', text: t('menu.everythingToYourPhone'), hint: t('menu.openConversationsWithRemoteControl'), keys: 'remote control movil móvil phone telefono teléfono mobile superficie todo', f: () => allToPhone() },
    { id: 'waiting', text: t('panels.goToWhoeverIsWaiting'), key: 'Q', keys: 'pendiente permiso pregunta urgente', f: () => { const h = busy([...j.dwellers, ...j.copies]).find(x => x.state === 'waiting' || x.state === 'error'); if (h) goA(h.room, h.place, true); else SFX.notAllowed(); } },
    { id: 'busy', text: t('panels.whoIsBusy'), hint: t('panels.workingWaitingBrokenDown'), key: 'Tab', keys: 'ocupados trabajos estado', f: () => { onShelter(); openPanel('busy'); } },
    { id: 'map', text: t('panels.shelterMap'), hint: t('panels.fastTravelToAnyRoom'), key: 'M', keys: 'mapa viajar salas', f: () => { onShelter(); openPanel('map'); } },
    { id: 'log', text: t('panels.logbookOfAConversation'), hint: t('panels.theFullTranscript'), key: 'R', keys: 'transcripcion historial leer', f: () => { onShelter(); openPanel('log'); } },
    ...(withFolder ? [{ id: 'terminal', text: t('panels.roomTerminal', { room: room.name }), hint: t('panels.shellInTheRoomS'), key: 'T', keys: 'terminal shell consola pty', f: () => window.dispatchEvent(new CustomEvent('shelter:terminal', { detail: { roomId: room.id } })) }] : []),
    ...(room && (room.type === 'repo' || room.type === 'coordination') ? [{ id: 'adapt', text: t('panels.adaptRoomToTheRepo', { room: room.name }), hint: t('panels.itsDwellerDesignsAScene'), keys: 'decorar decorado escena sala personalizar atrezo', f: () => { onShelter(); adaptRoom(room.id).catch(() => SFX.error()); } }] : []),
    { id: 'git', text: t('panels.versionControl'), hint: t('panels.changesCommitsBranchesAndGithub'), key: 'G', keys: 'git github commit rama pull push pr', f: () => openGitOfRoom(j.currentRoom) },
    { id: 'comms', text: t('world.communications'), hint: t('panels.emailAndChats'), key: 'N', keys: 'correo mail chats avisos notificaciones tablon', f: () => { onShelter(); goA('comms'); } },
    { id: 'calendar', text: t('world.calendar'), hint: t('panels.calendarAndMeetings'), key: 'C', keys: 'calendario agenda reuniones eventos', f: () => { onShelter(); goA('calendar'); } },
    { id: 'organize', text: t('panels.organizeTheRoomsByTasks'), hint: t('panels.aWorktreeAndAConversation'), keys: 'organizar worktree worktrees tareas pr prs pull requests salas sesiones stack apilados', f: () => { onShelter(); openPanel('organize'); } },
    { id: 'prs', text: t('panels.pullRequests'), hint: t('panels.yourPrsAndThoseAwaiting'), keys: 'pr prs pull requests revisiones review github', f: () => openGit({ view: 'prs' }) },
    { id: 'review', text: t('reviews.boardAction', { n: live.get().reviews.reviews.filter(r => r.column === 'review').length }), hint: t('reviews.goToRoomHint'), keys: 'revision revisar review reviews pr prs pull requests otros aprobar cambios', f: () => { onShelter(); goA('review'); openPanel('review', { roomId: 'review' }); } },
    ...reviewPages(live.get().reviews.reviews).map(p => ({ id: 'review-page:' + p.url, text: t('reviews.page.action', { pr: p.pr }), hint: p.title, keys: `revision review pagina page borrador draft pr ${p.pr}`, f: () => { onShelter(); openReviewPage(p.page); } })),
    { id: 'review-room', text: t('reviews.goToRoom'), hint: t('world.prsAwaitingYourReview'), keys: 'revision review sala hologramas', f: () => { onShelter(); goA('review'); } },
    { id: 'logistics', text: t('world.planning'), hint: t('panels.jiraBoard'), key: 'L', keys: 'jira linear tareas issues tablero', f: () => { onShelter(); goA('logistics'); } },
    { id: 'worklog', text: t('worklog.menu'), hint: t('world.planning'), keys: 'sync update su bitacora log diario standup hecho tareas pr worktrees', f: () => { onShelter(); goA('logistics'); openPanel('logistics', { view: 'log' }); } },
    { id: 'verify-ladder', text: t('trophies.verify.menu'), hint: t('trophies.verify.hint'), keys: 'verificar escalera carrera nivel career ladder level verify', f: () => { onShelter(); verifyLadder().catch(() => SFX.notAllowed()); } },
    { id: 'trophies', text: t('trophies.menu'), hint: t('panels.planning'), keys: 'trofeos logros carrera escalera career ladder trophies achievements', f: () => { onShelter(); goA('logistics'); openPanel('logistics', { view: 'trophies' }); } },
    ...(coordination ? [{ id: 'assignment', text: t('panels.planTasksInRoom', { room: coordination.name }), hint: t('panels.analyzeAJiraTaskWith'), keys: 'jira tareas planificar planificacion plan repartir reparto coordinacion worktrees salas', f: () => { onShelter(); goA(coordination.id); openPanel('room', { roomId: coordination.id, view: 'assignment' }); } },
      { id: 'deployment', text: t('world.deploymentPlan2'), hint: t('panels.yourPrsByStatusAnd', { room: coordination.name }), keys: 'despliegue deploy desplegar pr prs pull requests bloqueos dependencias orden fusionar merge', f: () => { onShelter(); goA(coordination.id); openPanel('room', { roomId: coordination.id, view: 'deployment' }); } }] : []),
    ...preflightTasks().map(preflightAction),
    { id: 'music', text: t('panels.music'), hint: t('panels.spotifyAndTheDeck'), key: `${K}J`, keys: 'spotify musica discoteca pletina', f: () => musicShortcut() },
    { id: 'recargar', text: t('menu.reloadTheView'), hint: t('menu.ifTheShelterGoesBlack'), keys: 'negro pantalla recargar reload refrescar', f: () => reloadView() },
    { id: 'bar', text: t('panels.openWindows'), hint: t('panels.theBarAtTheBottom'), key: `${K}B`, keys: 'barra ventanas minimizadas', f: () => enterBar() },
    { id: 'bodyshop', text: t('world.bodyShop'), hint: t('panels.changeYourLookOrA'), key: 'P', keys: 'aspecto ropa pelo probador personaje', f: () => { onShelter(); openPanel('bodyshop'); } },
    { id: 'inventory', text: t('panels.inventoryAndShop'), key: 'I', keys: 'tienda chatarra accesorios guia', f: () => { onShelter(); openPanel('inventory'); } },
    { id: 'vault', text: t('world.vault'), hint: t('panels.credentialsIntegrationsAndShelterSettings'), keys: 'credenciales claves integraciones ajustes llavero limite sesiones raiz repos atuendo', f: () => { onShelter(); goA('vault'); openPanel('vault'); } },
    { id: 'web-linear', text: t('panels.openLinear'), hint: t('panels.web'), keys: 'navegador web', f: () => openBrowser('linear') },
    { id: 'web-outlook', text: t('panels.openOutlook'), hint: t('panels.web'), keys: 'navegador web correo mail', f: () => openBrowser('outlook') },
    { id: 'web-discord', text: t('panels.openDiscord'), hint: t('panels.web'), keys: 'navegador web chat', f: () => openBrowser('discord') },
    { id: 'web-slack', text: t('panels.openSlack'), hint: t('panels.web'), keys: 'navegador web chat', f: () => openBrowser('slack') },
    { id: 'web-github', text: t('panels.openGithub'), hint: t('panels.web'), keys: 'navegador web notificaciones', f: () => openBrowser('github') },
  ];
}

// ---------------------------------------------------------------- búsqueda
const normal = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
// cada palabra escrita tiene que estar en el texto (o en sus claves); puntúa más empezar palabra y estar en el título
function score(q: string[], title: string, rest = ''): number {
  if (!q.length) return 1;
  const t = normal(title), r = normal(rest);
  let p = 0;
  for (const w of q) {
    const i = t.indexOf(w);
    if (i >= 0) p += 3 + (i === 0 || /\W/.test(t[i - 1]) ? 2 : 0);
    else if (r.includes(w)) p += 1;
    else return 0;
  }
  return p;
}
const USES = 'shelter.search.uses';
const uses = (): Record<string, number> => { try { return JSON.parse(localStorage.getItem(USES) || '{}'); } catch { return {}; } };
function log(id: string) { try { const u = uses(); u[id] = (u[id] ?? 0) + 1; localStorage.setItem(USES, JSON.stringify(u)); } catch {} }

export interface Row { id: string; section: string; text: string; hint?: string; key?: string; state?: string; f: () => void; p: number }
const STATE_ORDER: Record<string, number> = { waiting: 0, error: 1, working: 2, starting: 2, finished: 3, idle: 4 };
const TXT_STATE: Record<string, string> = { waiting: 'te espera', error: 'avería', working: 'trabajando', starting: 'arrancando', finished: 'terminado', idle: 'listo' };

/** Runs a picked row, counted for the recurring ones (the finder closed first) */
export function runRow(f: Row) { log(f.id.startsWith('sess:') || f.id.startsWith('rec:') ? 'conversations' : f.id); SFX.click(); f.f(); }

export function Search() {
  const open = search.use(e => e.open);
  return open ? <Window /> : null;
}

/** The finder's results for what is typed: open and recent conversations, scheduled messages, actions (PR lists and
 *  pre-flights among them) and, typing, dwellers and rooms; also the plain client's switcher's (web/src/plain/Shell.tsx),
 *  with no dwellers (`places`: it lists rooms and tasks itself). Conversations go by their place, never a dweller */
export function useFinderRows(q: string, places = false): { rows: Row[]; recent: RecentConversation[] | null } {
  const [recent, setRecent] = useState<RecentConversation[] | null>(recentLast);
  const sessions = live.use(e => e.sessions);
  const dwellers = juego.use(e => e.dwellers);
  const copies = juego.use(e => e.copies);
  const rooms: any[] = live.use(e => e.state?.rooms ?? []);
  const scheduled = live.use(e => e.scheduled);
  useEffect(() => { client.action<RecentConversation[]>('conversations.recent', { limit: 20 }).then(r => { recentLast = r; setRecent(r); }).catch(() => setRecent(x => x ?? [])); }, []);

  const rows = useMemo<Row[]>(() => {
    const words = normal(q).split(/\s+/).filter(Boolean);
    const searching = words.length > 0;
    const nameOf = (place: string) => interlocutor(place, { dwellers, copies });
    const label = (h: ReturnType<typeof nameOf>) => h ? talkerPlace(h) : '?';
    const out: Row[] = [];
    // conversaciones abiertas: las que te esperan, delante
    const openSessions = Object.values(sessions).filter(s => s.state !== 'closed').sort((a, b) => (STATE_ORDER[a.state] ?? 5) - (STATE_ORDER[b.state] ?? 5) || recentFirst(sessionRecency(a), sessionRecency(b)));
    for (const s of openSessions as SessionSummary[]) {
      const h = nameOf(sessionPlace(s, copies));
      const p = score(words, s.title, `${h?.name ?? ''} ${h?.nameRoom ?? ''} conversacion chat`);
      if (p) out.push({ id: 'sess:' + s.id, section: t('panels.searchOpenConversations'), text: s.title || t('windows.conversation'), hint: label(h), state: s.state, f: () => openConversation(s.id, true), p: p + 2 });
    }
    // recientes del archivo (las que no están abiertas ya)
    const liveIds = new Set(openSessions.map(s => s.claudeId).filter(Boolean));
    let n = 0;
    for (const r of recent ?? []) {
      if (liveIds.has(r.claudeId) || r.inProgress) continue;
      const place = placeOf(r.roomId, r.cwd, copies), h = nameOf(place);
      const p = score(words, r.title, `${h?.name ?? ''} ${h?.nameRoom ?? ''} ${r.branch ?? ''} conversacion chat reciente`);
      if (!p || (!searching && n >= 6)) continue;
      n++;
      out.push({ id: 'rec:' + r.claudeId, section: t('panels.searchRecentConversations'), text: r.title, hint: `${label(h)} · ${ago(r.modified)}${r.outside ? ' · ' + t('windows.openOnYourDesktop') : ''}`,
        f: () => { if (r.outside) { SFX.notAllowed(); addNotice('warning', t('panels.thatConversationIsStillOpen')); return; } onShelter(); resumeConversation(place, r, true); }, p });
    }
    // mensajes programados (server/scheduled.ts): cuándo, quién y a dónde; Enter abre la conversación que lo
    // programó si sigue abierta o, si no, lleva con su habitante (cancelarlos o cambiarlos, en su intercomunicador)
    for (const x of scheduled) {
      const room = rooms.find(y => y.id === x.origin.roomId), h = dwellers.find(y => y.room === x.origin.roomId);
      const p = score(words, x.message, `${h?.name ?? ''} ${room?.name ?? ''} ${describeWhen(x.when)} programado programados mensaje recordatorio scheduled reminder`);
      if (!p) continue;
      const open = Object.values(sessions).find(y => y.state !== 'closed' && ((x.origin.claudeId && y.claudeId === x.origin.claudeId) || y.id === x.origin.sessionId));
      out.push({ id: 'prog:' + x.id, section: t('panels.scheduledMessages'), text: x.message.replace(/\s+/g, ' ').slice(0, 140),
        hint: t('panels.scheduledFor', { when: describeWhenShort(x.when), room: room?.name ?? x.origin.roomId }) + (x.target.type === 'room' ? ' ' + t('panels.scheduledToRoom', { room: x.target.room }) : ''),
        f: () => { if (open) openConversation(open.id, true); else { onShelter(); goA(x.origin.roomId, roomPlace(x.origin.roomId), true); } }, p: p + 1 });
    }
    // acciones: sin escribir, las recurrentes (las que más usas) delante
    const u = uses();
    const acc = actions().map(a => ({ a, p: score(words, a.text, `${a.hint ?? ''} ${a.keys ?? ''} ${a.key ?? ''}`) })).filter(x => x.p);
    if (!searching) acc.sort((x, y) => (u[y.a.id] ?? 0) - (u[x.a.id] ?? 0));
    for (const { a, p } of acc) out.push({ id: a.id, section: !searching && (u[a.id] ?? 0) > 0 ? t('panels.searchFrequentActions') : t('windows.actions'), text: a.text, hint: a.hint, key: a.key, f: a.f, p: p + (u[a.id] ?? 0) * 0.01 });
    // a typed key («pre-flight abc-12») with a PR, even beyond the ones listed
    const typed = words.find(w => /^[a-z][a-z0-9]+-\d+$/.test(w))?.toUpperCase();
    if (typed && taskHasPRs(typed, jiraBoard.get().prs) && !out.some(f => f.id === 'preflight:' + typed)) { const a = preflightAction(typed); out.push({ id: a.id, section: t('windows.actions'), text: a.text, hint: a.hint, f: a.f, p: 4 }); }
    if (searching) {
      if (!places) for (const h of dwellers) { const p = score(words, t('windows.talkToName', { name: h.name }), `${h.nickname} ${h.nameRoom} habitante`); if (p) out.push({ id: 'dweller:' + h.id, section: t('panels.dwellers'), text: t('windows.talkToName', { name: h.name }), hint: h.nameRoom, f: () => { onShelter(); goA(h.room, h.place, true); }, p }); }
      for (const s of rooms) { const p = score(words, t('panels.goToRoom', { room: s.name }), `${s.type} sala`); if (p) out.push({ id: 'room:' + s.id, section: t('panels.searchRooms'), text: t('panels.goToRoom', { room: s.name }), hint: s.path ? s.path.replace(/^\/Users\/[^/]+/, '~') : undefined, f: () => { onShelter(); goA(s.id); }, p }); }
      // `owner/name` or a GitHub link: its room, or «Open room» when it has none (openRoom.ts)
      const repo = typedRepo(q);
      if (repo) { const room = githubRoom(repo); out.push({ id: 'github:' + repo.toLowerCase(), section: t('panels.searchRooms'), text: room ? t('panels.goToRoom', { room: room.name }) : t('panels.openRoomFor', { repo }), hint: room ? repo : t('panels.openRoomHint'), f: () => { onShelter(); openRoom(repo); }, p: 5 }); }
    }
    // con algo escrito, por secciones en el orden de la mejor de cada una
    if (!searching) return out;
    const best = new Map<string, number>();
    for (const f of out) best.set(f.section, Math.max(best.get(f.section) ?? 0, f.p));
    return out.sort((a, b) => (best.get(b.section)! - best.get(a.section)!) || (a.section === b.section ? b.p - a.p : a.section.localeCompare(b.section))).slice(0, 40);
  }, [q, places, sessions, recent, dwellers, copies, rooms, scheduled]);
  return { rows, recent };
}

function Window() {
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const { rows, recent } = useFinderRows(q);
  useEffect(() => { input.current?.focus(); }, []);

  useEffect(() => { setI(0); }, [q]);
  useEffect(() => { list.current?.querySelector('.row-search.active')?.scrollIntoView({ block: 'nearest' }); }, [i]);
  const pick = (k: number) => { const f = rows[k]; if (!f) { SFX.notAllowed(); return; } closeSearch(false); runRow(f); };

  return (
    <div className="search-backdrop interactive" onMouseDown={e => { if (e.target === e.currentTarget) closeSearch(); }}>
      <div className="search" role="dialog" aria-label={t('panels.shelterSearch')}>
        <div className="search-head">
          <span className="prompt-sim">&gt;</span>
          <input ref={input} value={q} placeholder={t('panels.searchConversationsActionsDwellersOr')} spellCheck={false}
            onChange={e => setQ(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSearch(); }
              else if (e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey)) { e.preventDefault(); setI(x => Math.min(rows.length - 1, x + 1)); SFX.tick(); }
              else if (e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey)) { e.preventDefault(); setI(x => Math.max(0, x - 1)); SFX.tick(); }
              else if (e.key === 'PageDown') { e.preventDefault(); setI(x => Math.min(rows.length - 1, x + 8)); }
              else if (e.key === 'PageUp') { e.preventDefault(); setI(x => Math.max(0, x - 8)); }
              else if (e.key === 'Enter') { e.preventDefault(); pick(i); }
              e.stopPropagation();
            }} />
          <span className="key">{K}K</span>
        </div>
        <div className="search-list" ref={list}>
          {rows.map((f, k) => (
            <div key={f.id}>
              {(k === 0 || rows[k - 1].section !== f.section) && <div className="section-search">{f.section}{f.section === t('panels.searchRecentConversations') && recent === null ? ' · ' + t('panels.searching') : ''}</div>}
              <div className={'row-search' + (k === i ? ' active' : '')} data-testid={'search-' + f.id} onMouseMove={() => { if (k !== i) setI(k); }} onClick={() => pick(k)}>
                {f.state && <span className={'pilot ' + (f.state === 'waiting' ? 'waiting' : f.state === 'error' ? 'error' : f.state === 'working' || f.state === 'starting' ? 'working' : 'idle')} />}
                <span className="txt">{f.text}</span>
                {f.hint && <span className="hint">{f.hint}{f.state ? ` · ${tIs(TXT_STATE[f.state] ?? f.state)}` : ''}</span>}
                {f.key && <span className="key">{f.key}</span>}
              </div>
            </div>
          ))}
          {!rows.length && <p className="dim blank-search">{t('panels.nothingForQTryAnother', { q })}</p>}
        </div>
        <div className="help-console"><kbd>↑↓</kbd> {t('menu.select')} <kbd>Enter</kbd> {t('windows.open')} <kbd>Esc</kbd> {t('menu.close')} <span className="dim">· {t('panels.gameStuffOptionsRestartQuit')}</span> <kbd>Esc</kbd></div>
      </div>
    </div>
  );
}
