// Puente entre los datos vivos del servidor y la interfaz: contadores de la regleta, nombre del refugio, chatarra,
// sonido de llegada de notificaciones según prioridad; avisos del servidor como teletipos; pantalla de carga y
// bienvenida del primer arranque.
import React, { useEffect, useRef, useState } from 'react';
import { juego } from './gameState';
import { t, tIs } from '@shared/language';
import { live, client, type Notice } from '../net/client';
import { SFX } from '../ui-core/audio';
import { Device, Keys, useKeys } from './device';
import { LOOK } from '@shared/labels';
import { GAME_NAME } from '@shared/protocol';
import { STOCK } from '@shared/appearance';
import { openRoom } from './openRoom';

let views = new Set<string>(); let first = true;
live.subscribe(() => {
  const v = live.get(); const e = v.state;
  const unseen = v.notifications.filter((n: any) => !n.view);
  const demo = Object.values(v.integrations).some((i: any) => i.mode === 'demo');
  const p: any = { unseenNotifications: unseen.length, demo };
  if (e) { p.shelter = e.name || GAME_NAME; p.scrap = e.jugador?.scrap ?? 0; }
  const j = juego.get();
  if (Object.keys(p).some(k => (j as any)[k] !== p[k] && JSON.stringify((j as any)[k]) !== JSON.stringify(p[k]))) juego.set(p);
  // llegada de notificaciones: sonido según la prioridad más alta de las nuevas
  const fresh = unseen.filter((n: any) => !views.has(n.id));
  if (fresh.length && !first) { const high = fresh.some((n: any) => n.priority === 'high'), media = fresh.some((n: any) => n.priority === 'medium'); high ? SFX.highNotice() : media ? SFX.noticeMedia() : SFX.lowNotice(); }
  if (v.notifications.length) first = false;
  views = new Set(v.notifications.map((n: any) => n.id));
  // primer arranque
  if (e && !e.doneWelcome && !j.panel && !shownWelcome) { shownWelcome = true; juego.set({ panel: 'welcome' }); }
});
let shownWelcome = false;

// ---------------------------------------------------------------- teletipos (avisos del servidor y del juego)
// A new notice shows on its own for a few seconds and then folds into a single "earlier notices" slot (colored by its
// most severe level) until read: clicking the slot unfolds them, clicking one dismisses it, "read all" dismisses them all.
// Questions are never folded: they stay on their own until answered (the answer goes to the server: aviso.responder).
const freshFor = (a: Notice) => (a.level === 'error' ? 9000 : 5000);
const SEVERITY = ['error', 'warning'];
export function Notices() {
  const notices = live.use(e => e.notices);
  const [now, setNow] = useState(Date.now());
  const [open, setOpen] = useState(false);
  // the finished notices' groups (one sender's, see NoticeGroup) that are unfolded
  const [unfolded, setUnfolded] = useState<Set<string>>(new Set());
  const heard = useRef(0);
  // the sound, only for a notice that just arrived (not when dismissing one leaves an older one last)
  useEffect(() => { const last = notices[notices.length - 1]; if (!last || last.id <= heard.current) return; heard.current = last.id; last.level === 'error' ? SFX.error() : SFX.lowNotice(); }, [notices]);
  const fresh = (a: Notice) => a.id + freshFor(a) > now;
  // re-render when the next fresh one should fold
  useEffect(() => { const t = notices.filter(a => !a.question && fresh(a)).map(a => a.id + freshFor(a) - Date.now()); if (!t.length) return; const h = setTimeout(() => setNow(Date.now()), Math.max(0, Math.min(...t)) + 20); return () => clearTimeout(h); }, [notices, now]);
  const stale = notices.filter(a => !a.question && !fresh(a));
  useEffect(() => { if (!stale.length) setOpen(false); }, [stale.length]);
  const remove = (...ids: number[]) => live.set(e => ({ notices: e.notices.filter(a => !ids.includes(a.id)) }));
  const respond = (a: Notice, si: boolean) => { client.action('notice.answer', { id: a.question!.id, si }).catch(() => SFX.notAllowed()); SFX.click(); remove(a.id); };
  const one = (a: Notice) => a.question
    ? <div key={a.id} className={'teletype interactive question ' + a.level}>{a.text}<div className="button-bar"><button className="button-workshop" onClick={() => respond(a, false)}>{a.question.no}</button><button className="button-workshop danger" onClick={() => respond(a, true)}>{a.question.si}</button></div></div>
    : a.openRoom ? <div key={a.id} className={'teletype interactive question ' + a.level}>{a.text}<div className="button-bar"><button className="button-workshop" onClick={() => remove(a.id)}>{t('panels.noticeDismiss')}</button><button className="button-workshop" onClick={() => { remove(a.id); openRoom(a.openRoom!); }}>{t('panels.openRoom')}</button></div></div>
    : <div key={a.id} className={'teletype interactive ' + a.level} title={a.text} onClick={() => remove(a.id)}>{a.text}</div>;
  // the finished ones of one sender fold into a line with their count (a single one stays as it is)
  const packed = (list: Notice[]) => {
    const parts: (Notice | { group: string; items: Notice[] })[] = [], byGroup = new Map<string, Notice[]>();
    for (const a of list) {
      if (!a.group) { parts.push(a); continue; }
      let items = byGroup.get(a.group);
      if (!items) { items = []; byGroup.set(a.group, items); parts.push({ group: a.group, items }); }
      items.push(a);
    }
    return parts.map(p => {
      if (!('items' in p)) return one(p);
      if (p.items.length === 1) return one(p.items[0]);
      const folded = unfolded.has(p.group), lvl = SEVERITY.find(n => p.items.some(a => a.level === n)) ?? 'info';
      return <div key={'pack-' + p.group} className={'pack ' + (folded ? 'open ' : '') + lvl}>
        <div className={'teletype interactive pack-line ' + lvl} onClick={() => { SFX.click(); setUnfolded(u => { const n = new Set(u); n.has(p.group) ? n.delete(p.group) : n.add(p.group); return n; }); }}>
          {(folded ? '▾ ' : '▸ ') + t(`panels.noticeGroup.${p.group}`) + ' · ' + p.items.length}
        </div>
        {folded && <div className="pack-items">{p.items.map(one)}</div>}
      </div>;
    });
  };
  const level = SEVERITY.find(n => stale.some(a => a.level === n)) ?? 'info';
  // mousedown is cancelled so that dismissing or answering one leaves the focus in what you were typing
  // a question waiting for an answer keeps the strip in its column (the top row is for one-line notices only)
  return <div className={'teletypes' + (notices.some(a => a.question) ? ' has-question' : '')} onMouseDown={e => e.preventDefault()}>
    {stale.length > 0 && <div className={'teletypes-group' + (open ? ' open' : '')}>
      <div className={'teletype interactive group ' + level} title={t(open ? 'panels.noticesFold' : 'panels.noticesUnfold')} onClick={() => { SFX.click(); setOpen(!open); }}>
        {(open ? '▾ ' : '▸ ') + t('panels.earlierNotices', { n: stale.length })}
        {open && <button className="read-all" onClick={e => { e.stopPropagation(); SFX.click(); remove(...stale.map(a => a.id)); }}>{t('panels.readAllNotices')}</button>}
      </div>
      {open && <div className="list">{packed(stale)}</div>}
    </div>}
    {notices.filter(a => a.question || fresh(a)).map(one)}
  </div>;
}

// ---------------------------------------------------------------- pantalla de carga (hasta que la primera sala está lista)
export function Loading() {
  const [p, setP] = useState({ progreso: 0, room: '' });
  const [outside, setOutside] = useState(false);
  const [removed, setRemoved] = useState(false);
  useEffect(() => {
    const f = (e: any) => { setP(e.detail); if (e.detail.progreso > 0) setTimeout(() => setOutside(true), 250); };
    addEventListener('shelter:load', f);
    return () => removeEventListener('shelter:load', f);
  }, []);
  useEffect(() => { if (outside) { const t = setTimeout(() => setRemoved(true), 900); return () => clearTimeout(t); } }, [outside]);
  if (removed) return null;
  return (
    <div className={'screen-loading' + (outside ? ' out' : '')}>
      <div className="gear-loading" aria-hidden />
      <div className="title-loading">work-shelter</div>
      <div className="bar-loading"><span style={{ width: `${Math.max(6, p.progreso * 100)}%` }} /></div>
      <div className="text-loading">{p.room ? t('panels.poweringUpRoom', { room: p.room }) : t('panels.loweringTheHatch')}</div>
    </div>
  );
}
// el resto de salas aparece por partes con el refugio ya a la vista: un indicador discreto
export function RoomsLoading() {
  const [p, setP] = useState(0);
  useEffect(() => { const f = (e: any) => setP(e.detail.progreso); addEventListener('shelter:load', f); return () => removeEventListener('shelter:load', f); }, []);
  if (p >= 1 || p === 0) return null;
  return <div className="loading-rooms">{t('panels.poweringUpRooms')} · {Math.round(p * 100)} %</div>;
}

// ---------------------------------------------------------------- bienvenida (primer arranque): lore, Supervisor, nombre,
// raíz de repos (sus repos entran como salas) y, al entrar, a la cámara acorazada a conectar las fuentes (sin datos DEMO)
const CHARACTERS = ['Protagonist_B', 'Protagonist_A', 'Engineer', 'Survivalist', 'Hiker', 'Hoarder', 'Driver', 'SpaceRanger'];
export function Welcome() {
  const e = live.use(x => x.state);
  const [k, setK] = useState(Math.max(0, CHARACTERS.indexOf(e?.supervisor?.character ?? 'Protagonist_B')));
  const [name, setName] = useState(e?.name || GAME_NAME);
  const [root, setRoot] = useState(e?.reposRoot ?? '~');
  const [focus, setFocus] = useState(0);
  // el Supervisor del refugio, detrás, se viste con cada uno (el aspecto entero se cambia luego en Chapa y Pintura)
  const change = (d: number) => { const n = (k + d + CHARACTERS.length) % CHARACTERS.length; setK(n); SFX.tick(); window.dispatchEvent(new CustomEvent('shelter:try-on', { detail: { who: 'supervisor', look: STOCK[CHARACTERS[n]] } })); };
  const enter = async () => {
    await client.action('save', { patch: { doneWelcome: true, name: name.trim() || GAME_NAME, reposRoot: root.trim() || '~', supervisor: { ...(e?.supervisor ?? {}), character: CHARACTERS[k], look: null } } });
    SFX.success();
    window.dispatchEvent(new CustomEvent('shelter:go', { detail: { roomId: 'vault' } }));
    juego.set({ panel: 'vault', panelData: null });
  };
  useKeys(ev => {
    if (focus === 0 && (ev.code === 'ArrowLeft' || ev.code === 'KeyA')) change(-1);
    else if (focus === 0 && (ev.code === 'ArrowRight' || ev.code === 'KeyD')) change(1);
    else if (ev.code === 'ArrowDown' || ev.code === 'Tab') setFocus(f => Math.min(3, f + 1));
    else if (ev.code === 'ArrowUp') setFocus(f => Math.max(0, f - 1));
    else if (ev.code === 'Enter') { if (focus === 0) setFocus(1); else enter(); }
  }, [k, focus, name, root]);
  const refN = React.useRef<HTMLInputElement>(null), refR = React.useRef<HTMLInputElement>(null);
  useEffect(() => { if (focus === 1) refN.current?.focus(); else if (focus === 2) refR.current?.focus(); else (document.activeElement as HTMLElement)?.blur?.(); }, [focus]);
  return (
    <Device label={t('panels.welcomeOverseerRegistration')} width={52} onClose={enter}>
      <p className="voice">{t('panels.theSurfaceHasBeenSilent')}</p>
      <div className={'row-chips' + (focus === 0 ? ' active' : '')} onClick={() => setFocus(0)}>
        <span className="lbl">{t('panels.yourLook')}</span>
        <button className="chip" onClick={() => change(-1)}>◀</button><b className="choice">{tIs(LOOK[CHARACTERS[k]])}</b><button className="chip" onClick={() => change(1)}>▶</button>
        <span className="dim">{t('panels.shownBehindInTheShelter')} <kbd>P</kbd>{t('panels.inChromePaintEverythingCan')}</span>
      </div>
      <label className={'field-workshop' + (focus === 1 ? ' active' : '')} onClick={() => setFocus(1)}>
        <span className="lbl">{t('panels.shelterName2')}</span>
        <input ref={refN} value={name} onChange={ev => setName(ev.target.value)} onKeyDown={ev => { if (ev.key === 'Enter') { ev.preventDefault(); enter(); } else if (ev.key === 'ArrowUp') { ev.preventDefault(); setFocus(0); } else if (ev.key === 'ArrowDown') { ev.preventDefault(); setFocus(2); } }} spellCheck={false} />
      </label>
      <label className={'field-workshop' + (focus === 2 ? ' active' : '')} onClick={() => setFocus(2)}>
        <span className="lbl">{t('panels.welcomeReposRoot')}</span>
        <input ref={refR} value={root} onChange={ev => setRoot(ev.target.value)} onKeyDown={ev => { if (ev.key === 'Enter') { ev.preventDefault(); enter(); } else if (ev.key === 'ArrowUp') { ev.preventDefault(); setFocus(1); } else if (ev.key === 'ArrowDown') { ev.preventDefault(); setFocus(3); } }} spellCheck={false} placeholder="~/Developer" />
      </label>
      <p className="dim">{t('panels.welcomeReposRootHint')}</p>
      <div className="button-bar"><button className={'button-workshop' + (focus === 3 ? ' active' : '')} onClick={enter}>{t('panels.openTheShelter')}</button></div>
      <Keys><kbd>←→</kbd>{t('panels.look')} <kbd>↑↓</kbd>{t('panels.move')} <kbd>Enter</kbd>{t('panels.openTheShelterThen')} <kbd>F1</kbd>{t('panels.showsAllTheControls')}</Keys>
    </Device>
  );
}
