// The plain client's frame (web/plain.html, no 3D): the section tabs on the left of the top bar (Board, Rooms,
// Planning, Deploy, Review, Work, Vault, Settings), the sidebar with the section's rooms and their tasks (holograms in
// their task's color), the room in front with its panel tabs, the ⌘K switcher and one-key jumps (1–9 a task by its
// number, j/k the next or previous one). Panels are slots (slots.ts) filled once the game's own no longer pull in the
// 3D engine.
import { useEffect, useMemo, useRef, useState } from 'react';
import { t } from '@shared/language';
import { client, live } from '../net/client';
import { sidebar, matches, stepTask, taskPlaces, hasSidebar, SECTIONS, type PlainRoom, type PlainTask, type Urgency } from './model';
import { view, go, showPanel, showSection, openSwitcher, roomView, currentRoom } from './view';
import { PANELS, slots, hud, type PanelId, type PanelProps } from './slots';
import { Board, DeployBlock, usePRs } from './Board';
import { writing } from '../ui-core/keyboard';
import { takeCmdK } from '../ui/Search';

const useRooms = (): PlainRoom[] => {
  const state = live.use(e => e.state), repos = live.use(e => e.repos), sessions = live.use(e => e.sessions);
  return useMemo(() => sidebar(state, repos, sessions), [state, repos, sessions]);
};
// ⌘K is the switcher's, also from inside a terminal or the intercom (the game's finder catches it first and hands it over)
takeCmdK(() => openSwitcher(!view.get().switcher));
// back to the game: the stored choice first (plain-electron-switch's `view.set` action), then its page
const toGame = () => client.action('view.set', { value: 'game' }).catch(() => {}).finally(() => location.assign('/'));

function Light({ urgency }: { urgency: Urgency }) {
  return <i className={`plain-light ${urgency}`} title={t(`plain.urgency.${urgency}`)} />;
}

function TaskRow({ task, n, room, selected }: { task: PlainTask; n: number; room: PlainRoom; selected: boolean }) {
  const tip = task.conversations ? `${task.branch} · ${t('plain.conversations', { n: task.conversations })}` : task.branch;
  return (
    <button className={'plain-task' + (selected ? ' selected' : '') + (task.hologram ? ' hologram' : '')} onClick={() => go(room.id, room.section, task.id)} title={tip}
      style={task.hologram ? { color: task.color } : undefined}>
      <Light urgency={task.urgency} />
      <span className="plain-key">{task.key}</span>
      {task.hologram && <span className="plain-badge" style={{ borderColor: task.color }}>{t('plain.hologram')}</span>}
      {task.changes > 0 && <span className="plain-dim">±{task.changes}</span>}
      {n <= 9 && <kbd>{n}</kbd>}
    </button>
  );
}

function Sidebar({ rooms, all }: { rooms: PlainRoom[]; all: PlainRoom[] }) {
  const v = view.use(x => x);
  const numbers = new Map(taskPlaces(all).map((p, i) => [p.task!, i + 1]));
  const current = currentRoom(v);
  return (
    <nav className="plain-sidebar" data-testid="plain-sidebar">
      {!rooms.length && <p className="plain-dim plain-pad">{t('plain.noRooms')}</p>}
      {rooms.map(r => {
        const here = current === r.id, task = roomView(v, r.id).task;
        return (
          <div key={r.id} className="plain-room-group">
            <button data-testid={`plain-room-${r.id}`} aria-current={here ? 'page' : undefined} className={'plain-room' + (here && !task ? ' selected' : '') + (here ? ' here' : '')} onClick={() => go(r.id, r.section, null)}>
              <Light urgency={r.urgency} /><span>{r.name}</span>
              {r.conversations > 0 && <span className="plain-dim" title={t('plain.conversations', { n: r.conversations })}>{r.conversations}</span>}
            </button>
            {r.tasks.map(x => <TaskRow key={x.id} task={x} n={numbers.get(x.id) ?? 99} room={r} selected={here && task === x.id} />)}
          </div>
        );
      })}
    </nav>
  );
}

// Every slot is in the page (hidden when not in front); only the one in front mounts its panel
function Slot({ name, shown, props }: { name: PanelId; shown: boolean; props?: PanelProps }) {
  const Panel = slots.use(x => x[name]);
  return (
    <section className="plain-panel" data-testid={`plain-panel-${name}`} hidden={!shown}>
      {shown && props && (Panel ? <Panel {...props} /> : <>
        <p>{t('plain.panelPending', { panel: t(`plain.panel.${name}`) })}</p>
        {props.task && <p className="plain-dim">{props.task.path}</p>}
      </>)}
    </section>
  );
}

function Main({ rooms }: { rooms: PlainRoom[] }) {
  const v = view.use(x => x);
  const room = rooms.find(r => r.id === currentRoom(v));
  if (!room) return <main className="plain-main"><div className="plain-empty">{t('plain.pickRoom')}</div>{PANELS.map(p => <Slot key={p} name={p} shown={false} />)}</main>;
  const rv = roomView(v, room.id), task = room.tasks.find(x => x.id === rv.task);
  return (
    <main className="plain-main">
      <header className="plain-header">
        <b>{room.name}</b>
        <span className="plain-dim">{task ? `${task.key} · ${task.branch}` : t('plain.mainCopy')}</span>
      </header>
      <div className="plain-tabs" role="tablist">
        {PANELS.map(p => <button key={p} role="tab" data-testid={`plain-paneltab-${p}`} aria-selected={rv.panel === p} className={rv.panel === p ? 'selected' : ''} onClick={() => showPanel(p)}>{t(`plain.panel.${p}`)}</button>)}
      </div>
      {PANELS.map(p => <Slot key={p} name={p} shown={rv.panel === p} props={{ roomId: room.id, task: task && { key: task.key, branch: task.branch, path: task.path } }} />)}
    </main>
  );
}

function DeployPage() {
  const { prs, error } = usePRs();
  return <div className="plain-board plain-page"><DeployBlock prs={prs} error={error} /></div>;
}

function Switcher({ rooms }: { rooms: PlainRoom[] }) {
  const [query, setQuery] = useState(''), [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useMemo(() => matches(rooms, query).slice(0, 50), [rooms, query]);
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => setAt(0), [query]);
  const pick = (i: number) => { const m = list[i]; if (m) go(m.roomId, m.section, m.task ?? null); };
  return (
    <div className="plain-switcher-back" onMouseDown={e => { if (e.target === e.currentTarget) openSwitcher(false); }}>
      <div className="plain-switcher" role="dialog" data-testid="plain-switcher">
        <input ref={input} value={query} placeholder={t('plain.switcherPlaceholder')} onChange={e => setQuery(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setAt(i => Math.min(list.length - 1, i + 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setAt(i => Math.max(0, i - 1)); }
            else if (e.key === 'Enter') { e.preventDefault(); pick(at); }
            else if (e.key === 'Escape') { e.preventDefault(); openSwitcher(false); }
          }} />
        <ul>
          {list.map((m, i) => (
            <li key={m.task ?? m.roomId} className={i === at ? 'selected' : ''} onMouseEnter={() => setAt(i)} onClick={() => pick(i)}>
              <b>{m.label}</b> <span className="plain-dim">{m.task ? m.detail : t(`plain.section.${m.section}`)}</span>
            </li>
          ))}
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
  const connected = live.use(e => e.connected), loaded = live.use(e => !!e.state);
  const switcher = view.use(v => v.switcher), section = view.use(v => v.section);
  const Hud = hud.use(x => x.component);
  const latest = useRef(all); latest.current = all;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // not while typing or inside a game window (the game's own rule), nor a key a device or the intercom already took
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || writing(e) || (e.target as HTMLElement | null)?.tagName === 'SELECT' || view.get().switcher) return;
      const v = view.get(), id = currentRoom(v), here = id && hasSidebar(v.section) ? { task: roomView(v, id).task } : undefined;
      let to;
      if (/^[1-9]$/.test(e.key)) to = taskPlaces(latest.current)[Number(e.key) - 1];
      else if (e.key === 'j' || e.key === 'k') to = stepTask(latest.current, here, e.key === 'j' ? 1 : -1);
      if (to) { e.preventDefault(); go(to.roomId, to.section, to.task); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const body = section === 'board' ? <Board rooms={all} /> : section === 'deploy' ? <DeployPage />
    : <><Sidebar rooms={all.filter(r => r.section === section)} all={all} /><Main rooms={all.filter(r => r.section === section)} /></>;
  return (
    <div className="plain-frame">
      <div className="plain-top">
        <Sections />
        <div className="plain-hud" data-testid="plain-hud">
          {Hud ? <Hud /> : <>
            <span className="plain-dim">{t('plain.keysHint')}</span>
            <span className={'plain-status' + (connected ? ' ok' : '')}>{connected ? t('plain.connected') : t('plain.connecting')}</span>
          </>}
          <button className="plain-game-view" onClick={toGame}>{t('plain.gameView')}</button>
        </div>
      </div>
      {loaded ? <div className="plain-body">{body}</div> : <div className="plain-body plain-empty">{t('plain.connecting')}</div>}
      {switcher && <Switcher rooms={all} />}
    </div>
  );
}
