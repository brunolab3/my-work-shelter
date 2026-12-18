import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from '@shared/language';
import { juego } from '../gameState';
import { live, client, addNotice } from '../../net/client';
import { SFX } from '../../ui-core/audio';
import { Store } from '../store';
import { CMD, MAC, TabList, FlagMark, TaskMark, type ItemTab } from '../windows';
import { interlocutor, copyTask } from '../copies';
import { groupTabs } from '../tabOrder';
import { byRoomOrder, moveRoom } from '@shared/roomOrder';
import { intercoms, created, tabItem, useRoomOrder, useFlags, toggleFlag, tabConversation, goTab, closeTabs } from './state';
import { TalkerBust, talkerName } from './talkers';

// The ⋯ N button at the end of the bar's COM row (Bar.tsx; ⌘⇧A from an intercom): every open conversation of every
// intercom, by room, to filter, go to one (switching to its intercom) and close. Other intercoms' menus stay out.
export const comList = new Store<{ open: boolean }>({ open: false });
const LIST_SHORTCUT = `${CMD}${MAC ? '⇧' : ''}A`;
export function ComTabs() {
  const list = intercoms.use(e => e.list);
  const sessions = live.use(e => e.sessions);
  const talking = juego.use(e => e.talkingWith);
  const who = juego.use(e => (id: string) => interlocutor(id, e));
  const open = comList.use(e => e.open);
  const flags = useFlags();
  const button = useRef<HTMLButtonElement>(null);
  const current = list.find(w => w.dwellerId === talking);
  const order = useRoomOrder();
  // by room, in the order the Overseer arranged them (new rooms after, where their first-opened tab is), and in it by
  // whose they are (its dweller, each hologram), each where its first-opened tab is
  const items = byRoomOrder(groupTabs(groupTabs(list.flatMap(w => {
    const o = who(w.dwellerId); if (!o) return [];
    return w.tabs.filter(x => w === current || x.view.type === 'session' || x.sessionWait).map((x): ItemTab => ({ ...tabItem(x, o, sessions, flags),
      group: o.id, who: talkerName(o) }));
  }).sort((a, b) => created(a.id) - created(b.id))), x => x.roomId ?? ''), x => x.roomId ?? '', order);
  // dragging a room's header (or ⇧↑↓ on it) moves the whole room; the drop goes to the room whose rows are under the pointer
  const [drag, setDrag] = useState<{ room: string; over?: string } | null>(null);
  const refocus = useRef<string | null>(null);
  useEffect(() => {
    if (!refocus.current) return;
    document.querySelector<HTMLElement>(`.bar-list-com .vt-list-group[data-room="${CSS.escape(refocus.current)}"]`)?.focus(); refocus.current = null;
  });
  if (items.length < 2) return null;
  const shown = [...new Set(items.map(p => p.roomId ?? ''))];
  const move = (room: string, target: string | undefined) => {
    if (!target || target === room) return;
    SFX.tick();
    client.action('com.roomOrder', { order: moveRoom(order, shown, room, target) }).catch(e => { SFX.error(); addNotice('error', (e as Error).message); });
  };
  const roomUnder = (y: number) => [...document.querySelectorAll<HTMLElement>('.bar-list-com .vt-list-group[data-room]')]
    .filter(el => el.getBoundingClientRect().top <= y).at(-1)?.dataset.room;
  const exit = () => comList.set({ open: false });
  const go = (pid: string) => { exit(); goTab(pid); };
  // above the bar, from its left edge
  const r = open ? button.current?.closest('.bar-windows')?.getBoundingClientRect() : undefined;
  return <>
    <button ref={button} className={'vt-all' + (open ? ' active' : '')} onClick={() => comList.set(e => ({ open: !e.open }))} title={t('windows.allConversations', { n: items.length, shortcut: LIST_SHORTCUT })}>⋯ {items.length} <FlagMark n={items.filter(p => p.flagged).length} /></button>
    {/* the list steps aside while a close is being confirmed */}
    {open && r && !list.some(w => w.confirm) && createPortal(
      <div className="bar-list-com" style={{ left: r.left, bottom: innerHeight - r.top + 4, '--gap': `${innerWidth - r.left - 8}px` } as React.CSSProperties}
        onDragOver={e => { if (!drag) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; const over = roomUnder(e.clientY); if (over !== drag.over) setDrag({ ...drag, over }); }}
        onDrop={e => { if (!drag) return; e.preventDefault(); move(drag.room, roomUnder(e.clientY)); setDrag(null); }}>
        <TabList items={items} group active={current?.active ?? ''} activate={go} close={closeTabs} exit={exit} flag={pid => toggleFlag(tabConversation(pid))} header={(p, before) => {
          // the room once, then whose: their bust and name, a hologram's task in its color
          const o = who(p.group!), task = o?.copy ? copyTask(o.copy) : undefined;
          return <>
            {p.roomId !== before?.roomId && <div className={'vt-list-group movable' + (drag?.room === p.roomId ? ' dragging' : drag?.over === p.roomId && drag?.room !== p.roomId ? ' drop-target' : '')}
              data-room={p.roomId} tabIndex={0} draggable title={t('windows.moveRoom')}
              onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', p.room ?? ''); setDrag({ room: p.roomId! }); }}
              onDragEnd={() => setDrag(null)}
              onKeyDown={e => {
                const step = !e.shiftKey ? 0 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : 0;
                if (!step) return;
                e.preventDefault(); e.stopPropagation(); refocus.current = p.roomId!;
                move(p.roomId!, shown[shown.indexOf(p.roomId!) + step]);
              }}>{p.room}</div>}
            {o && <div className={'vt-list-who' + (o.copy ? ' of-copy' : '') + (o.id === talking ? ' current' : '')}><TalkerBust x={o} /><b>{p.who}</b>{task && <TaskMark taskKey={task} />}</div>}
          </>;
        }} />
      </div>, document.body)}
  </>;
}
