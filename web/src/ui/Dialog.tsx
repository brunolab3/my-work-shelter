// Intercomunicador del refugio: hablar con un habitante es una sesión REAL de Claude Code en la carpeta de su sala.
// Es una ventana como las terminales (windows.tsx): una por habitante, con pestañas, y cada conversación (cada
// trabajo) en su pestaña, así que un habitante lleva varios trabajos a la vez. ⌘T abre una pestaña con el menú.
// - Esc es «atrás»: de la ficha, el archivo o el trabajo nuevo, al menú; arriba del todo, vuelve al refugio: si hay
//   trabajos (o algo escrito), el intercomunicador se minimiza a la barra y siguen en marcha. En los menús, ← también
//   vuelve atrás. Con algo escrito, Esc avisa y solo a la segunda lo borra (en una conversación) o sale sin ello.
// - Lo escrito no se pierde nunca (guardarIntercoms): sobrevive a recargas, reinicios y a que la conversación se cierre
//   sola; cerrar a mano una pestaña con algo escrito pregunta antes.
// - Minimizar (_ · ⌘↓ · ⌘M), ampliar (▢ · ⌘↑) y cerrar (× · ⌘W la pestaña · ⌘⇧W todo). Cerrar una conversación la
//   termina (queda en el archivo para retomarla); si está trabajando o te espera, pregunta antes.
// - Desde la barra se vuelve con el habitante y se ve lo mismo que se dejó (también lo que estabas escribiendo).
// - ↗ (⌘⇧E) saca la conversación a una terminal de tu escritorio: se cierra aquí y sigue allí con `claude --resume`
//   (si estaba trabajando, se interrumpe y allí se le pide que siga). Mientras esté abierta fuera, el archivo la
//   marca y no se puede retomar aquí.
// - Ctrl+C para al habitante; Enter envía (Shift+Enter, salto de línea); Ctrl+↑/↓ o RePág/AvPág desplazan.
// - Las copias holográficas (worktrees) tienen su propio intercomunicador, como clones: su retrato en holograma, su
//   rama y sus cambios, y las conversaciones de dentro del worktree (copies.ts). Si un trabajo del habitante se muda a
//   un worktree, su pestaña pasa a la ventana de la copia, y si se estaba viendo, se sigue con la copia.
import { useEffect, useRef } from 'react';
import type { SessionSummary, HistoryElement } from '@shared/protocol';
import { flagOf } from '@shared/flagged';
import { t, tIs } from '@shared/language';
import { juego, type DwellerSummary } from './gameState';
import { live, client } from '../net/client';
import { keyboard } from '../ui-core/keyboard';
import { nextZ, windowShortcut, WindowButtons, Tabs, Confirmation, nthTab, nextTab } from './windows';
import { interlocutor, copyCaption } from './copies';
import { takeASurface, toClaudeApp } from './surface';
import { makeRoomForIntercom } from './Browsers';
import { withText, type TabCom, type WindowCom } from './intercomSync';
import { intercoms, newId, liveSessions, inRunning, urgency, sessionOf, win, update, setTab, newTab, activate, minimizeIntercom, toggleMaximize, askClose, closeAlready, takeTab, tabItem, useFlags, toggleFlag, tabConversation } from './intercom/state';
import { WhoSelector } from './intercom/talkers';
import { comList } from './intercom/ComTabs';
import { StateChip } from './intercom/actions';
import { tabInView, ModelUsage, IntercomActions, IntercomTab } from './intercom/parts';

// ---------------------------------------------------------------- interfaz
export function Dialog() {
  const id = juego.use(e => e.talkingWith);
  const h = juego.use(e => interlocutor(e.talkingWith, e));
  const v = intercoms.use(e => e.list.find(x => x.dwellerId === id));
  useEffect(() => { if (id) openIntercom(id); else shownWith = null; }, [id]);
  if (!id || !h || !v) return null;
  return <Console key={id} h={h} v={v} />;
}

// Dónde sale: si ya se veía otro intercomunicador, como estaba ese (ampliado o a la derecha); si no (venía del refugio o
// de la barra), siempre a la derecha, sin ampliar: no se recuerda que estuvo ampliado. Lo que esté ampliado delante
// (una página, un navegador) deja sitio (makeRoomForIntercom)
let shownWith: string | null = null;
function openIntercom(hid: string) {
  const before = shownWith && shownWith !== hid ? win(shownWith) : undefined, maximized = !!before?.maximized;
  shownWith = hid;
  if (win(hid)) update(hid, { maximized: maximized });
  if (!maximized) makeRoomForIntercom();
  openIntercomWindow(hid, maximized);
}
// al hablar con un habitante: su ventana, con una pestaña por cada trabajo suyo (la más urgente delante)
function openIntercomWindow(hid: string, maximized: boolean) {
  let v = win(hid);
  if (!v) {
    const sess = liveSessions(hid).sort((a, b) => a.created - b.created);
    const tabs: TabCom[] = sess.length ? sess.map(s => ({ id: newId(), view: { type: 'session', sessionId: s.id } })) : [{ id: newId(), view: { type: juego.get().workIn ? 'new' : 'menu' } }];
    const first = [...sess].sort((a, b) => urgency(a) - urgency(b) || b.updated - a.updated)[0];
    v = { dwellerId: hid, tabs, active: tabs[first ? sess.indexOf(first) : 0].id, maximized: maximized, z: nextZ(), known: sess.map(s => s.id) };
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
function Console({ h, v }: { h: DwellerSummary; v: WindowCom }) {
  const sessions = live.use(e => e.sessions);
  const repo = live.use(e => e.repos[h.room]);
  const copy = h.copy;
  const { p, s, view } = tabInView(v, sessions);
  const hid = h.id;
  // the strip holds this intercom's own conversations, in the order they were opened; the others' are reached from the
  // selector and the bar, whose ⋯ N lists them all (ComTabs)
  const flags = useFlags();
  const items = v.tabs.map(x => tabItem(x, h, sessions, flags));
  const orden = useRef(items); orden.current = items;
  useEffect(() => { keyboard.blocked = true; return () => { keyboard.blocked = false; }; }, []);
  // al abrirse, el teclado es suyo: si estaba en una terminal, se suelta
  useEffect(() => { const a = document.activeElement as HTMLElement | null; if (a?.closest?.('.window-terminal')) a.blur(); }, []);
  // atajos de ventana, también escribiendo (antes que nadie; las terminales, el cliente de git y los archivos llevan los suyos)
  const ref = useRef(v); ref.current = v;
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.('.window-terminal, .window-git')) return;
      const w = ref.current;
      windowShortcut(e, {
        maximized: w.maximized, newTab: () => newTab(hid), closeTab: () => askClose(hid, [w.active]), closeWindow: () => askClose(hid),
        minimize: minimizeIntercom, toggleMaximize: () => toggleMaximize(hid), list: () => comList.set(e => ({ open: !e.open })),
        moveTab: d => { const x = nextTab(orden.current, w.active, d); if (x) activate(hid, x); },
        goTab: n => { const x = nthTab(orden.current, n); if (x) activate(hid, x); },
        takeOut: () => takeTab(hid, w.active),
        flag: () => toggleFlag(tabConversation(w.active)),
      });
    };
    addEventListener('keydown', f, true); return () => removeEventListener('keydown', f, true);
  }, [hid]);

  if (!p || !view) return null;
  const high = v.maximized || view.type === 'session' || view.type === 'new' || view.type === 'history' || view.type === 'visitors';
  const worst = v.tabs.map(sessionOf).filter(Boolean).sort((a, b) => urgency(a!) - urgency(b!))[0];
  const confirming = v.confirm ? v.tabs.filter(x => v.confirm!.includes(x.id)).map(sessionOf).filter(inRunning) as SessionSummary[] : [];
  const written = v.confirm ? v.tabs.filter(x => v.confirm!.includes(x.id) && withText(x)).length : 0;
  const writtenNotice = written ? (written > 1 ? t('windows.youHaveUnsentTextIn', { n: written }) : v.confirm!.length > 1 ? t('windows.youHaveUnsentTextIn2') : t('windows.youHaveUnsentText')) : '';
  return (
    <div className={'console interactive' + (high ? ' high' : '') + (v.maximized ? ' maximized' : '') + (copy ? ' of-copy' : '')} role="dialog" aria-label={t('windows.talkToName', { name: h.name })}>
      <div className="console-bevel">
        <div className="console-head" onDoubleClick={e => { if (!(e.target as HTMLElement).closest('button')) toggleMaximize(hid); }}>
          <span className="grid" aria-hidden />
          <span className={'pilot ' + (worst?.state ?? 'off')} aria-hidden />
          <span className="console-label">{copy ? <>{t('windows.intercom')} · {t('windows.holographicCopyOfAuthor', { author: copy.nameAuthor })} · {copyCaption(copy)} · {h.nameRoom}</> : <>{t('windows.intercom')} · {h.name} · {h.nameRoom}</>}</span>
          <WindowButtons flag={flagOf(s, flags) === undefined ? undefined : { on: !!flagOf(s, flags), toggle: () => toggleFlag(s) }} takeOut={s ? () => takeTab(hid, p.id) : undefined} wingApp={s ? () => toClaudeApp({ sessionId: s.id }) : undefined} remote={s ? () => takeASurface({ sessions: [s.id], remote: true }) : undefined} takesThat={t('windows.thisConversation')} maximized={v.maximized} minimize={minimizeIntercom} toggleMaximize={() => toggleMaximize(hid)} close={() => askClose(hid)} closesThat={t('windows.theIntercomAndItsConversations')} />
        </div>
        <Tabs items={items} confirming={!!v.confirm} active={v.active} activate={pid => activate(hid, pid)} close={pids => askClose(hid, pids)} onNew={() => newTab(hid)} opensThat={copy ? t('windows.newTabAnotherJobInside') : t('windows.newTabAnotherJobWith')} />
        <div className="console-body">
          <aside className="console-side">
            <WhoSelector h={h} />
            <div className={'portrait-crt' + (copy ? ' holo' : '')}><LivePortrait /></div>
            {copy ? <>
              <div className="console-name">{copy.nameAuthor} <span className="mark-copy">◇</span></div>
              <div className="console-nickname">{t('windows.holographicCopy')}</div>
              <StateChip s={s} />
              <div className="console-data">{t('windows.branch')} <b>{copy.branch || t('windows.noBranch')}</b></div>
              <div className="console-data">{copy.changes ? t('windows.nChanges', { n: copy.changes }) : t('windows.noChanges')}{copy.advanced ? ` · ${t('windows.nCommitsToMerge', { n: copy.advanced })}` : ''}</div>
            </> : <>
              <div className="console-name">{h.name}</div>
              <div className="console-nickname">«{tIs(h.nickname)}»</div>
              <StateChip s={s} />
              {repo?.branch && <div className="console-data">{t('windows.branch')} <b>{repo.branch}</b>{repo.changes ? ` · ${t('windows.nChanges', { n: repo.changes })}` : ''}</div>}
            </>}
            <ModelUsage s={s} />
            <IntercomActions h={h} s={s} view={view} flags={flags} />
          </aside>
          <div className="console-tab" key={p.id}>
            <IntercomTab h={h} v={v} p={p} s={s} view={view} />
          </div>
        </div>
        {v.confirm && <Confirmation title={v.confirm.length > 1 ? t('windows.closeTheTabs') : confirming.length ? t('windows.closeThisConversation') : t('windows.closeThisTab')}
          text={confirming.length
            ? <>{copy ? t('windows.authorSCopy', { author: copy.nameAuthor }) : h.name} {t('windows.isWorkingOn')} {confirming.length > 1 ? t('windows.nJobs', { n: confirming.length }) : <>«{confirming[0]?.title ?? t('windows.aJob')}»</>}{confirming.some(x => x.state === 'waiting') ? ` ${t('windows.andIsWaitingForYou')}` : ''}. {t('windows.ifYouCloseItIt2')}{writtenNotice ? <> {writtenNotice}: {t('windows.wouldBeDeleted')}</> : null} {t('windows.toLetItCarryOn')}</>
            : <>{writtenNotice}. {t('windows.ifYouCloseItIt3')}</>}
          button={confirming.length ? undefined : t('windows.closeAndDeleteEnter')}
          close={() => closeAlready(hid, v.confirm!)} minimize={() => { update(hid, { confirm: undefined }); minimizeIntercom(); }} cancel={() => update(hid, { confirm: undefined })} />}
      </div>
    </div>
  );
}

// Monta el lienzo del retrato en vivo que prepara el mundo (busto del habitante con su animación actual)
function LivePortrait() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { const c = (window as any).__portrait as HTMLCanvasElement | undefined; if (c && ref.current) ref.current.appendChild(c); }, []);
  return <div ref={ref} className="portrait-canvas" />;
}

// una página que se abre al lado (Browsers.tsx): si el intercomunicador a la vista está ampliado, vuelve a la derecha
// para que se vean los dos
if (typeof window !== 'undefined') addEventListener('shelter:page-beside', () => {
  const hid = juego.get().talkingWith, v = hid ? win(hid) : undefined;
  if (v?.maximized) update(hid!, { maximized: false });
});
