// The plain client's board (top tab Board): the overview. Room cards first, each with its main copy and its worktrees
// (as the sidebar has them: model.ts), the rooms with nothing open folded into «Others»; then the widgets: running
// conversations, plan usage, your PRs and reviews. Read-only, from the live data and the server's existing actions; the
// deployment plan has its own tab (Deploy).
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { t } from '@shared/language';
import type { PRBoard } from '@shared/board';
import { BAR_WINDOWS, describeReset, limitLight } from '@shared/planLimits';
import { REVIEW_COLUMNS } from '@shared/reviews';
import { client, live } from '../net/client';
import { UsageGraph } from '../ui/UsageGraph';
import { go } from './view';
import { boardCards, running, type PlainRoom, type PlainTask } from './model';
import { Light, MarkTags, PRTag, shortTokens } from './rows';
import { Groups, useRoomMoves } from './groups';
import { roomOrderOf } from '@shared/roomOrder';
import { MachineMark } from '../ui/Helpers';

const REFRESH_MS = 60_000;
/** Polls a server action while mounted (every `ms`); undefined until its first answer */
function useAction<T>(name: string, ms = REFRESH_MS): { data?: T; error?: string } {
  const [r, setR] = useState<{ data?: T; error?: string }>({});
  useEffect(() => {
    let alive = true;
    const ask = () => client.action<T>(name, {}).then(data => alive && setR({ data }), (e: Error) => alive && setR(x => ({ ...x, error: e.message })));
    ask(); const h = setInterval(ask, ms);
    return () => { alive = false; clearInterval(h); };
  }, [name, ms]);
  return r;
}
const usePRs = () => { const r = useAction<{ prs?: PRBoard[]; error?: string }>('git.prsBoard'); return { prs: r.data?.prs, error: r.data?.error ?? r.error }; };

function Block({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return <section className="plain-block plate" data-testid={`plain-board-${id}`}><h2>{title}</h2>{children}</section>;
}
const Empty = ({ text }: { text: string }) => <p className="plain-dim">{text}</p>;
const WINDOW_TEXT: Record<string, string> = { five_hour: 'plain.board.window.fiveHour', seven_day: 'plain.board.window.sevenDay' };
const REVIEW_TEXT: Record<string, string> = { APPROVED: 'plain.board.review.approved', CHANGES_REQUESTED: 'plain.board.review.changesRequested', REVIEW_REQUIRED: 'plain.board.review.reviewRequired' };
const prRef = (p: PRBoard) => `${p.repo.split('/').pop()}#${p.number}`;

function TaskLine({ room, task }: { room: PlainRoom; task: PlainTask }) {
  return (
    <button className={'plain-card-task' + (task.hologram ? ' hologram' : '')} data-testid={`plain-board-task-${task.id}`} onClick={() => go(room.id, room.section, task.id)}
      title={[task.key, task.title, task.branch].filter(Boolean).join(' · ')}>
      <Light urgency={task.urgency} />
      <span className="plain-key" style={task.hologram ? { color: task.color } : undefined}>{task.key}</span>
      {task.title && <span className="plain-dim plain-title">{task.title}</span>}
      {task.hologram && <span className="plain-badge" style={{ borderColor: task.color, color: task.color }}>{t('plain.hologram')}</span>}
      <MarkTags m={task} />
      <PRTag task={task} />
      {task.changes > 0 && <span className="plain-dim">±{task.changes}</span>}
    </button>
  );
}

// a room's card: its head (opens the room), its main copy's line and a row per worktree (each opens that task)
function RoomCard({ room, tokens, move }: { room: PlainRoom; tokens: number; move?: ReturnType<typeof useRoomMoves> }) {
  const m = room.main;
  return (
    <div className={'plain-card' + (move?.mark(room) ?? '')}>
      <button className="plain-card-head" data-testid={`plain-room-${room.id}`} onClick={() => go(room.id, room.section, null)} title={move ? t('plain.moveRoom', { name: room.name }) : room.name} {...move?.handlers(room)}>
        <Light urgency={room.urgency} /><b className="plain-name">{room.name}</b>
        {tokens > 0 && <span className="plain-dim">{t('plain.board.tokens', { n: shortTokens(tokens) })}</span>}
      </button>
      <div className="plain-card-main">
        <Light urgency={m.urgency} />
        <span>{m.branch ? t('plain.mainCopy') : t('plain.board.inRoom')}</span>
        {m.branch && <span className="plain-dim plain-title">{m.branch}</span>}
        <MarkTags m={room} />
        {(m.changes ?? 0) > 0 && <span className="plain-dim">±{m.changes}</span>}
        <span className="plain-dim">{m.conversations ? t('plain.conversations', { n: m.conversations }) : t('plain.board.noneOpen')}</span>
        {room.visitors > 0 && <span className="plain-mark" title={t('world.visitorOutside')}>↙ {room.visitors}</span>}
      </div>
      {room.tasks.map(x => <TaskLine key={x.id} room={room} task={x} />)}
    </div>
  );
}

function RoomsBlock({ rooms }: { rooms: PlainRoom[] }) {
  const sessions = live.use(e => e.sessions);
  const [unfolded, setUnfolded] = useState(false);
  // the cards in use under their groups (each group in the saved order, whatever their sections), moved by hand within it
  const settings = live.use(e => e.state?.settings);
  const { cards, others } = useMemo(() => boardCards(rooms, roomOrderOf(settings)), [rooms, settings]);
  const move = useRoomMoves(cards, rooms);
  const tokens = (id: string) => Object.values(sessions).filter(s => s.roomId === id).reduce((n, s) => n + (s.tokens ?? 0), 0);
  return (
    <Block id="rooms" title={t('plain.board.rooms')}>
      <Groups rooms={cards} scope="board">{list => <div className="plain-cards">{list.map(r => <RoomCard key={r.id} room={r} tokens={tokens(r.id)} move={move} />)}</div>}</Groups>
      {others.length > 0 && <>
        <button className="plain-others" data-testid="plain-board-others" aria-expanded={unfolded} onClick={() => setUnfolded(!unfolded)}>
          {unfolded ? '▾' : '▸'} {t('plain.board.others', { n: others.length })}
        </button>
        {unfolded && <div className="plain-cards">{others.map(r => <RoomCard key={r.id} room={r} tokens={tokens(r.id)} />)}</div>}
      </>}
    </Block>
  );
}

// the open conversations, named by room and task (or title), each opening its place
function RunningBlock({ rooms }: { rooms: PlainRoom[] }) {
  const sessions = live.use(e => e.sessions);
  const open = useMemo(() => running(rooms, sessions), [rooms, sessions]);
  return (
    <Block id="running" title={t('plain.board.running')}>
      {open.length ? <ul className="plain-list">{open.map(s => (
        <li key={s.id}><button className="plain-running" disabled={!s.section} onClick={() => s.section && go(s.roomId, s.section, s.task?.id ?? null)}>
          <span className={`plain-state ${s.state}`}>{t(`plain.state.${s.state}`)}</span> <b>{s.room}</b>
          {s.task && <b style={{ color: s.task.color }}>{s.task.key}</b>}
          {s.title && <span className="plain-dim plain-title">{s.title}</span>}
          <MachineMark m={sessions[s.id]?.machine} />
        </button></li>))}</ul>
        : <Empty text={t('plain.board.noConversations')} />}
    </Block>
  );
}

function PlanBlock() {
  const limits = live.use(e => e.planLimits);
  const [now, setNow] = useState(Date.now()), [graph, setGraph] = useState(false);
  useEffect(() => { const h = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(h); }, []);
  return (
    <Block id="plan" title={t('plain.board.plan')}>
      {BAR_WINDOWS.map(w => {
        const l = limits[w];
        return (
          <div key={w} className="plain-meter">
            <span>{t(WINDOW_TEXT[w])}</span>
            <span className="plain-bar"><i className={limitLight(l, w, now)} style={{ width: `${Math.min(100, l?.utilization ?? 0)}%` }} /></span>
            <span className="plain-dim">{l?.utilization != null ? `${Math.round(l.utilization)}%` : '—'}{l?.resetsAt ? ` · ${describeReset(l.resetsAt, now).relative}` : ''}</span>
          </div>
        );
      })}
      <details className="plain-graph" onToggle={e => setGraph((e.target as HTMLDetailsElement).open)}>
        <summary className="plain-dim">{t('plain.board.graph')}</summary>
        {graph && <UsageGraph limits={limits} now={now} />}
      </details>
    </Block>
  );
}

function PRsBlock({ prs, error }: { prs?: PRBoard[]; error?: string }) {
  const reviews = live.use(e => e.reviews);
  const mine = (prs ?? []).filter(p => p.state === 'open' || p.state === 'draft');
  return (
    <Block id="prs" title={t('plain.board.prs')}>
      {error ? <Empty text={error} /> : !prs ? <Empty text={t('plain.board.reading')} /> : !mine.length ? <Empty text={t('plain.board.noPRs')} /> :
        <ul className="plain-list">{mine.map(p => (
          <li key={p.url}><a href={p.url} target="_blank" rel="noreferrer">{prRef(p)}</a> {p.title}
            {p.state === 'draft' && <span className="plain-tag">{t('plain.board.draft')}</span>}
            {p.review && <span className="plain-tag">{t(REVIEW_TEXT[p.review])}</span>}
            {(p.checks === 'FAILURE' || p.checks === 'ERROR') && <span className="plain-tag bad">{t('plain.board.ciFailed')}</span>}
          </li>))}</ul>}
      <p className="plain-dim">{t('plain.board.toReview')}: {REVIEW_COLUMNS.map(c => `${t(`plain.board.reviewColumn.${c}`)} ${reviews.reviews.filter(r => r.column === c).length}`).join(' · ')}</p>
    </Block>
  );
}

export function Board({ rooms }: { rooms: PlainRoom[] }) {
  const { prs, error } = usePRs();
  return (
    <div className="plain-board" data-testid="plain-board">
      <RoomsBlock rooms={rooms} />
      <RunningBlock rooms={rooms} />
      <PlanBlock />
      <PRsBlock prs={prs} error={error} />
    </div>
  );
}
