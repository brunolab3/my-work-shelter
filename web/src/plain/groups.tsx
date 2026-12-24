// The sidebar's and the Board's rooms under their group headings (model.ts: grouped; a group folds, each list its own:
// view.ts foldGroup) and moved by hand within their group, by dragging a room or ⇧↑ ⇧↓ on it, into the saved order the
// game's intercom bar keeps too (`comRoomOrder`, shared/roomOrder.ts: the server's com.roomOrder).
import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import { t } from '@shared/language';
import { SECTORS } from '@shared/sectors';
import { byRoomOrder, moveRoom, roomOrderOf } from '@shared/roomOrder';
import { client, live, addNotice } from '../net/client';
import { SFX } from '../ui-core/audio';
import { grouped, stepRoom, type Group, type PlainRoom } from './model';
import { view, foldGroup } from './view';

export const groupName = (g: Group) => (g === 'none' ? t('plain.group.none') : t(`world.${g}`));

/** Drag and ⇧↑ ⇧↓ for the rooms of `list` (as shown), within their group; `all` every room, for the saved order */
export function useRoomMoves(list: PlainRoom[], all: PlainRoom[]) {
  const settings = live.use(e => e.state?.settings);
  const [drag, setDrag] = useState<{ room: string; over?: string } | null>(null);
  // a room moved from the keyboard keeps the focus once the new order is in
  const refocus = useRef<string | null>(null);
  useEffect(() => {
    if (!refocus.current) return;
    document.querySelector<HTMLElement>(`[data-move-room="${CSS.escape(refocus.current)}"]`)?.focus(); refocus.current = null;
  });
  const move = (room: string, target: string | undefined) => {
    if (!target || target === room) return;
    const saved = roomOrderOf(settings), shown = byRoomOrder(all, r => r.id, saved).map(r => r.id);
    SFX.tick();
    client.action('com.roomOrder', { order: moveRoom(saved, shown, room, target) }).catch(e => { SFX.error(); addNotice('error', (e as Error).message); });
  };
  const sameGroup = (a: string, b: string) => list.find(r => r.id === a)?.group === list.find(r => r.id === b)?.group;
  const handlers = (r: PlainRoom) => ({
    draggable: true, 'data-move-room': r.id,
    onDragStart: (e: DragEvent) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', r.name); setDrag({ room: r.id }); },
    onDragEnd: () => setDrag(null),
    onDragOver: (e: DragEvent) => {
      if (!drag || !sameGroup(drag.room, r.id)) return;
      e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (drag.over !== r.id) setDrag({ ...drag, over: r.id });
    },
    onDrop: (e: DragEvent) => { if (!drag || !sameGroup(drag.room, r.id)) return; e.preventDefault(); move(drag.room, r.id); setDrag(null); },
    onKeyDown: (e: KeyboardEvent) => {
      if (!e.shiftKey || e.metaKey || e.ctrlKey || e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      e.preventDefault(); refocus.current = r.id; move(r.id, stepRoom(list, r.id, e.key === 'ArrowUp' ? -1 : 1));
    },
  });
  // where a dragged room will land: a line before the room it's over going up, after it going down
  const mark = (r: PlainRoom) => !drag ? '' : drag.room === r.id ? ' dragging' : drag.over !== r.id ? ''
    : list.findIndex(x => x.id === r.id) < list.findIndex(x => x.id === drag.room) ? ' drop-before' : ' drop-after';
  return { handlers, mark };
}

/** `rooms` under their groups' headings (none when every room is ungrouped), each group folding in `scope` */
export function Groups({ rooms, scope, children, className = '' }: { rooms: PlainRoom[]; scope: string; className?: string; children: (rooms: PlainRoom[], group: Group) => ReactNode }) {
  const folded = view.use(v => v.folded ?? []);
  const { headed, groups } = grouped(rooms);
  if (!headed) return <>{children(rooms, 'none')}</>;
  return <>{groups.map(({ group, rooms }) => {
    const shut = folded.includes(`${scope}:${group}`);
    return (
      <div key={group} className={'plain-group ' + className} data-group={group}>
        <button className="plain-group-head" data-testid={`plain-group-${scope}-${group}`} aria-expanded={!shut} title={t('plain.group.fold')} onClick={() => foldGroup(scope, group)}>
          <span className="plain-group-arrow">{shut ? '▸' : '▾'}</span>
          <span className="plain-group-name">{groupName(group)}</span>
          <span className="plain-group-code" aria-hidden>{group === 'none' ? '·' : SECTORS[group].code}</span>
          <span className="plain-dim plain-group-count">{rooms.length}</span>
        </button>
        {!shut && children(rooms, group)}
      </div>
    );
  })}</>;
}
