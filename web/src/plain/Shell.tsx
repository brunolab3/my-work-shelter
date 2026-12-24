// The plain client's frame (web/plain.html, no 3D): the section tabs on the left of the top bar (Board, Rooms,
// Planning, Deploy, Review, Work, Settings), the pages (Board, Planning's Jira board, Deploy, Review: ReviewPage.tsx), the sidebar with the section's rooms and their tasks (holograms in
// their task's color), the room in front with its type's tabs (model.ts: roomTabs; its board, sections.tsx, and the
// panels, panels.tsx; a talking room's panel opens from its ⋯, in the header and its sidebar row), the ⌘K switcher (with the game's finder) and one-key jumps (1–9 a task by its number, j/k the
// next or previous one, t the terminal in front's room or task, as the game's T), also over the conversation's menus.
// The game's own keys (Esc menu, F1, M, Tab, Q, N, C, L, G, R) come with its panels (windows.tsx).
import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { t } from '@shared/language';
import { live } from '../net/client';
import { sidebar, matches, stepTask, taskPlaces, hasSidebar, hasDots, roomTabs, isJumpKey, initials, OPTIONS, SECTIONS, type PlainRoom, type PlainTask, type Match, type Section } from './model';
import { Light } from './rows';
import { view, go, showPanel, showSection, openSwitcher, roomView, currentRoom, toggleStrip, type RoomPanel } from './view';
import { Groups, useRoomMoves } from './groups';
import { Store } from '../ui/store';
import { PANELS, slots, hud, type PanelProps } from './slots';
import { boardOf } from './sections';
import { Board } from './Board';
import { ReviewPage } from './ReviewPage';
import { Stage, openTerminalOf } from './panels';
import { writing, keyboard } from '../ui-core/keyboard';
import { juego } from '../ui/gameState';
import { takeCmdK, useFinderRows, runRow, type Row } from '../ui/Search';
import { switchView } from '../ui/Panels';
import { DeploymentBoard } from '../ui/Deploy';
import { JiraBoard } from '../ui/Operations';
import { PLANNING_ROOM } from '@shared/layout';
import { jiraBoard, myPRs, readJiraTasks, taskTitle } from '../ui/tasks';

// the sidebar's marks: scheduled messages and visitors (live), your PRs (every two minutes, as the rooms' task boards
// read them) and the tasks' Jira titles (read on arrival, as Planning's wall does); ⏰ says «in 5 min», so each minute
const useRooms = (): PlainRoom[] => {
  const state = live.use(e => e.state), repos = live.use(e => e.repos), sessions = live.use(e => e.sessions);
  const scheduled = live.use(e => e.scheduled), visitors = live.use(e => e.visitors);
  const prs = jiraBoard.use(e => e.prs), tasks = jiraBoard.use(e => e.tareas);
  const [minute, setMinute] = useState(0);
  useEffect(() => {
    readJiraTasks(); myPRs();
    const i = setInterval(() => { myPRs(); setMinute(m => m + 1); }, 60_000);
    return () => clearInterval(i);
  }, []);
  return useMemo(() => sidebar(state, repos, sessions, { scheduled, visitors, prs, title: taskTitle }), [state, repos, sessions, scheduled, visitors, prs, tasks, minute]);
};
// ⌘K is the switcher's, also from inside a terminal or the conversation (the game's finder catches it first and hands it over)
takeCmdK(() => openSwitcher(!view.get().switcher));

/** A talking room's ⋯ (hasDots): its room panel in its main copy, or back to its conversation from there */
function Dots({ room, className }: { room: PlainRoom; className: string }) {
  const on = view.use(v => currentRoom(v) === room.id && !roomView(v, room.id).task && roomView(v, room.id).panel === 'room');
  const open = () => { if (on) { showPanel('conversation'); return; } go(room.id, room.section, null); showPanel('room'); };
  return <button className={className + (on ? ' selected' : '')} data-testid={`plain-dots-${room.id}`} aria-pressed={on} title={t('plain.roomPanel')} aria-label={t('plain.roomPanel')} onClick={open}>⋯</button>;
}

// The sidebar's rows say little, in two colours only: the light the state (waiting, working, error, unread) and, on a
// task with a conversation open (its hologram), a bar in the task's colour; the rest is neutral text, ⚑ included. The
// Board's cards keep the detail (PRs, ⏰, ±changes, visitors). The numbers 1–9 show while the pointer is on the list.
function TaskRow({ task, n, room, selected }: { task: PlainTask; n: number; room: PlainRoom; selected: boolean }) {
  const tip = [task.key, task.title, task.branch, task.conversations && t('plain.conversations', { n: task.conversations })].filter(Boolean).join(' · ');
  return (
    <button className={'plain-task' + (selected ? ' selected' : '') + (task.hologram ? ' hologram' : '')} onClick={() => go(room.id, room.section, task.id)} title={tip}
      style={task.hologram ? { '--task': task.color } as React.CSSProperties : undefined}>
      <Light urgency={task.urgency} />
      <span className="plain-key">{task.key}</span>
      {task.title && <span className="plain-dim plain-title">{task.title}</span>}
      {task.flagged && <span className="plain-dim" title={t('windows.flag.markTitle')}>{task.flagged}</span>}
      {n <= 9 && <kbd>{n}</kbd>}
    </button>
  );
}

// A room's row: its light, its name (its initials in the folded strip), its marks; moved by hand within its group
// (the options, Settings' first row, are no room and don't move)
function RoomRow({ r, here, selected, move }: { r: PlainRoom; here: boolean; selected: boolean; move?: ReturnType<typeof useRoomMoves> }) {
  return (
    <button data-testid={`plain-room-${r.id}`} aria-current={here ? 'page' : undefined} className={'plain-room' + (selected ? ' selected' : '') + (here ? ' here' : '') + (move?.mark(r) ?? '')}
      onClick={() => go(r.id, r.section, null)} title={move ? t('plain.moveRoom', { name: r.name }) : r.name} {...move?.handlers(r)}>
      <Light urgency={r.urgency} /><span className="plain-initials" aria-hidden>{initials(r.name)}</span><span className="plain-name">{r.name}</span>
      {r.flagged && <span className="plain-dim" title={t('windows.flag.markTitle')}>{r.flagged}</span>}
      {r.conversations > 0 && <span className="plain-dim plain-count" title={t('plain.conversations', { n: r.conversations })}>{r.conversations}</span>}
    </button>
  );
}

// the folded sidebar opens over the page while the pointer is on it (closing a moment after it leaves, so it doesn't
// flicker), while the keyboard is in it, while ⌘K is open and for a moment after a jump (1–9, j/k: sidePeek)
const CLOSE_MS = 350, PEEK_MS = 1500;
const sidePeek = new Store({ n: 0 });
function useOverlay(section: Section) {
  const folded = view.use(v => (v.strip ?? []).includes(section)), switcher = view.use(v => v.switcher), peek = sidePeek.use(x => x.n);
  const [hover, setHover] = useState(false), [focus, setFocus] = useState(false), [peeking, setPeeking] = useState(false);
  const leave = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => { if (!peek) return; setPeeking(true); const h = setTimeout(() => setPeeking(false), PEEK_MS); return () => clearTimeout(h); }, [peek]);
  useEffect(() => () => clearTimeout(leave.current), []);
  const events = {
    onMouseEnter: () => { clearTimeout(leave.current); setHover(true); },
    onMouseLeave: () => { clearTimeout(leave.current); leave.current = setTimeout(() => setHover(false), CLOSE_MS); },
    // the keyboard's focus (Tab), not a click's, which would keep it open once the pointer leaves
    onFocus: (e: React.FocusEvent) => setFocus((e.target as HTMLElement).matches(':focus-visible')),
    onBlur: (e: React.FocusEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocus(false); },
  };
  return { folded, open: folded && (hover || focus || peeking || switcher), events };
}

function Sidebar({ rooms, all, section }: { rooms: PlainRoom[]; all: PlainRoom[]; section: Section }) {
  const v = view.use(x => x);
  const numbers = new Map(taskPlaces(all).map((p, i) => [p.task!, i + 1]));
  const current = currentRoom(v), move = useRoomMoves(rooms, all), { folded, open, events } = useOverlay(section);
  return (
    <div className={'plain-side' + (folded ? ' strip' : '') + (open ? ' open' : '')} data-testid="plain-side" {...events}>
      <nav className="plain-sidebar" data-testid="plain-sidebar" title={t('plain.keysHint')}>
        <button className="plain-strip-pin" data-testid="plain-strip-pin" aria-pressed={!folded} title={t(folded ? 'plain.strip.pin' : 'plain.strip.fold')} onClick={() => toggleStrip(section)}>{folded ? '⇥' : '⇤'}</button>
        {!rooms.length && <p className="plain-dim plain-pad">{t('plain.noRooms')}</p>}
        <Groups rooms={rooms} scope={section}>{list => list.map(r => {
          // a saved task whose worktree is gone counts as none (the main copy)
          const here = current === r.id, saved = roomView(v, r.id).task, task = r.tasks.some(x => x.id === saved) ? saved : undefined;
          return (
            <div key={r.id} className="plain-room-group">
              <div className="plain-room-line">
                <RoomRow r={r} here={here} selected={here && !task} move={r.id === OPTIONS ? undefined : move} />
                {hasDots(r.type) && <Dots room={r} className="plain-dots-row" />}
              </div>
              {r.tasks.map(x => <TaskRow key={x.id} task={x} n={numbers.get(x.id) ?? 99} room={r} selected={here && task === x.id} />)}
            </div>
          );
        })}</Groups>
      </nav>
    </div>
  );
}

// Every slot is in the page (hidden when not in front); only the one in front mounts its panel
function Slot({ name, Panel, shown, props }: { name: RoomPanel; Panel?: ComponentType<PanelProps>; shown: boolean; props?: PanelProps }) {
  return <section className="plain-panel" data-testid={`plain-panel-${name}`} hidden={!shown}>{shown && props && Panel && <Panel {...props} />}</section>;
}

function Main({ rooms }: { rooms: PlainRoom[] }) {
  const v = view.use(x => x), panels = slots.use(x => x);
  const room = rooms.find(r => r.id === currentRoom(v));
  if (!room) return <main className="plain-main"><div className="plain-empty">{t('plain.pickRoom')}</div>{PANELS.map(p => <Slot key={p} name={p} shown={false} />)}</main>;
  const Board = boardOf(room.type), rv = roomView(v, room.id), task = room.tasks.find(x => x.id === rv.task);
  // its type's tabs (model.ts); a tab it has not (an older saved view, a task's PRs in the main copy) opens the first
  const tabs = roomTabs(room.type, !!task), shown = tabs.includes(rv.panel) ? rv.panel : tabs[0];
  const props: PanelProps = { roomId: room.id, task: task && { key: task.key, branch: task.branch, path: task.path } };
  // the room panel's tab stays hidden where its ⋯ opens it: the bar shows to go back to the conversation from it
  const dots = hasDots(room.type), bar = dots ? tabs.filter(p => p !== 'room') : tabs;
  return (
    <main className="plain-main">
      <header className="plain-header">
        <b>{room.name}</b>
        <span className="plain-dim">{task ? `${task.key} · ${task.branch}` : t('plain.mainCopy')}</span>
        {dots && <Dots room={room} className="plain-dots" />}
      </header>
      {(bar.length > 1 || shown === 'room' && dots) && <div className="plain-tabs" role="tablist">
        {bar.map(p => <button key={p} role="tab" data-testid={`plain-paneltab-${p}`} aria-selected={shown === p} className={shown === p ? 'selected' : ''} onClick={() => showPanel(p)}>{p === 'room' ? room.name : t(`plain.panel.${p}`)}</button>)}
      </div>}
      {tabs.map(p => <Slot key={p} name={p} Panel={p === 'room' ? Board : panels[p]} shown={shown === p} props={props} />)}
    </main>
  );
}

// the game's deployment plan (the coordination room's, as its room panel opens it): blockers, pre-flight, the plan
// Planning: only the Planning room's Jira board, full width (Sync update, trophies, the ladder and Linear: ⌘K); it
// leaves the keys to a game panel open over it and Esc to the menu
const PlanningPage = () => <div className="plain-panel" data-testid="plain-planning"><Stage><JiraBoard page goBack={() => {}} /></Stage></div>;
const DeployPage = () => <div className="plain-panel" data-testid="plain-deploy"><Stage><DeploymentBoard roomId={PLANNING_ROOM} goBack={() => {}} /></Stage></div>;

// ⌘K: the rooms and tasks of the shell, then the game's finder (Search.tsx: conversations, actions, PR lists,
// dwellers; its «go to» rooms are the switcher's own already)
// the finder's actions with nothing to show here: the economy's panels (Panels drops their keys too) and the 3D scene
const GAME_ONLY = new Set(['bodyshop', 'inventory', 'adapt']);
type Item = { place: Match; row?: undefined } | { row: Row; place?: undefined };
function Switcher({ rooms }: { rooms: PlainRoom[] }) {
  const [query, setQuery] = useState(''), [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null), ul = useRef<HTMLUListElement>(null);
  const { rows } = useFinderRows(query, true);
  // the rooms and tasks first, then the finder's in its order
  const list = useMemo<Item[]>(() => [...matches(rooms, query).slice(0, 50).map(place => ({ place })),
    ...rows.filter(r => !r.id.startsWith('room:') && !GAME_ONLY.has(r.id)).map(row => ({ row }))], [rooms, query, rows]);
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => setAt(0), [query]);
  useEffect(() => { ul.current?.querySelector('li.selected')?.scrollIntoView({ block: 'nearest' }); }, [at]);
  const pick = (i: number) => {
    const m = list[i];
    if (m?.place) go(m.place.roomId, m.place.section, m.place.task ?? null);
    else if (m?.row) { openSwitcher(false); runRow(m.row); }
  };
  const section = (m?: Item) => m && (m.place ? t('plain.switcherPlaces') : m.row.section);
  return (
    <div className="plain-switcher-back" onMouseDown={e => { if (e.target === e.currentTarget) openSwitcher(false); }}>
      <div className="plain-switcher plate" role="dialog" data-testid="plain-switcher">
        <input ref={input} value={query} placeholder={t('plain.switcherPlaceholder')} onChange={e => setQuery(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setAt(i => Math.min(list.length - 1, i + 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setAt(i => Math.max(0, i - 1)); }
            else if (e.key === 'Enter') { e.preventDefault(); pick(at); }
            else if (e.key === 'Escape') { e.preventDefault(); openSwitcher(false); }
          }} />
        <ul ref={ul}>
          {list.map((m, i) => [
            section(m) !== section(list[i - 1]) && <li key={'§' + i} className="plain-switcher-section">{section(m)}</li>,
            <li key={m.place ? m.place.task ?? m.place.roomId : m.row.id} data-testid={m.row && `plain-find-${m.row.id}`} className={i === at ? 'selected' : ''} onMouseEnter={() => setAt(i)} onClick={() => pick(i)}>
              {m.place ? <><b>{m.place.label}</b> <span className="plain-dim">{m.place.task ? m.place.detail : t(`plain.section.${m.place.section}`)}</span></>
                : <>{m.row.state && <Light urgency={m.row.state === 'waiting' || m.row.state === 'error' ? m.row.state : m.row.state === 'working' || m.row.state === 'starting' ? 'working' : 'idle'} />}<b>{m.row.text}</b> {m.row.hint && <span className="plain-dim">{m.row.hint}</span>}{m.row.key && <kbd>{m.row.key}</kbd>}</>}
            </li>,
          ])}
          {!list.length && <li className="plain-dim">{t('plain.noMatches')}</li>}
        </ul>
      </div>
    </div>
  );
}

// The section tabs: the left of the top bar (the rest of the bar, plain-hud, is where the game's Hud goes)
function Sections() {
  const section = view.use(v => v.section);
  return (
    <div className="plain-sections" role="tablist">
      {SECTIONS.map(s => <button key={s} role="tab" data-testid={`plain-tab-${s}`} aria-selected={section === s} className={section === s ? 'selected' : ''} onClick={() => showSection(s)}>{t(`plain.section.${s}`)}</button>)}
    </div>
  );
}

export function Shell() {
  const all = useRooms();
  const loaded = live.use(e => !!e.state);
  const switcher = view.use(v => v.switcher), section = view.use(v => v.section);
  const Hud = hud.use(x => x.component);
  const latest = useRef(all); latest.current = all;
  useEffect(() => {
    const jump = (e: KeyboardEvent): boolean => {
      const v = view.get(), id = currentRoom(v), here = id && hasSidebar(v.section) ? { task: roomView(v, id).task } : undefined;
      let to;
      if (e.key === '[') { if (!hasSidebar(v.section)) return false; toggleStrip(v.section); return true; }
      if (/^[1-9]$/.test(e.key)) to = taskPlaces(latest.current)[Number(e.key) - 1];
      else if (e.key === 'j' || e.key === 'k') to = stepTask(latest.current, here, e.key === 'j' ? 1 : -1);
      else if (e.key === 't' && id && here) {
        const task = latest.current.find(r => r.id === id)?.tasks.find(x => x.id === here.task);
        openTerminalOf(id, task);
        return true;
      }
      if (to) { go(to.roomId, to.section, to.task); sidePeek.set(x => ({ n: x.n + 1 })); }
      return !!to;
    };
    const onKey = (e: KeyboardEvent) => {
      // not while typing or inside a game window (the game's own rule), nor a key a device or a conversation's menu already took
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || writing(e) || (e.target as HTMLElement | null)?.tagName === 'SELECT' || view.get().switcher) return;
      if (jump(e)) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    // with the conversation in front, its menus (a pending question, the history and visitors lists) take every key: the
    // shell's single keys go first there (their arrows and Enter stay theirs), unless a game panel is open over it
    const off = keyboard.listen(e => isJumpKey(e) && !view.get().switcher && !juego.get().panel && (e.target as HTMLElement | null)?.tagName !== 'SELECT'
      && !!document.querySelector('.plain-main [data-intercom-frame]') && jump(e), true);
    return () => { window.removeEventListener('keydown', onKey); off(); };
  }, []);
  const body = section === 'board' ? <Board rooms={all} /> : section === 'planning' ? <PlanningPage /> : section === 'deploy' ? <DeployPage /> : section === 'review' ? <ReviewPage />
    : <><Sidebar rooms={all.filter(r => r.section === section)} all={all} section={section} /><Main rooms={all.filter(r => r.section === section)} /></>;
  return (
    <div className="plain-frame">
      <div className="plain-top">
        <Sections />
        <div className="plain-hud" data-testid="plain-hud">
          {Hud && <Hud />}
          <button className="plain-game-view" onClick={() => switchView('game')}>{t('plain.gameView')}</button>
        </div>
      </div>
      {/* until the first state, nothing: the loading screen (Loading.tsx) is over it */}
      <div className="plain-body">{loaded && body}</div>
      {switcher && <Switcher rooms={all} />}
    </div>
  );
}
