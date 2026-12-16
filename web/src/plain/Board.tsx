// The plain client's board (top tab Board): the state of everything on one page, read-only blocks from the live data
// and the server's existing actions: rooms, running work, plan usage, your PRs and reviews, finished tasks and the
// deployment plan (also the Deploy tab, full size). Light views of what the game's panels show; the game's own
// components replace them once web/src/ui/ no longer pulls in the 3D engine.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { t } from '@shared/language';
import type { PRBoard } from '@shared/board';
import { BAR_WINDOWS, describeReset, limitLight } from '@shared/planLimits';
import { formatMb, type RunningSnapshot } from '@shared/runningThings';
import { blockersBetween, deployWaves, type BlockerManual, type TaskOrder } from '@shared/deploy';
import { REVIEW_COLUMNS } from '@shared/reviews';
import { pRTask } from '@shared/tasks';
import { client, live } from '../net/client';
import { UsageGraph } from '../ui/UsageGraph';
import { go } from './view';
import { finishedTasks, type PlainRoom } from './model';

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
export const usePRs = () => { const r = useAction<{ prs?: PRBoard[]; error?: string }>('git.prsBoard'); return { prs: r.data?.prs, error: r.data?.error ?? r.error }; };

function Block({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return <section className="plain-block" data-testid={`plain-board-${id}`}><h2>{title}</h2>{children}</section>;
}
const Empty = ({ text }: { text: string }) => <p className="plain-dim">{text}</p>;
const WINDOW_TEXT: Record<string, string> = { five_hour: 'plain.board.window.fiveHour', seven_day: 'plain.board.window.sevenDay' };
const REVIEW_TEXT: Record<string, string> = { APPROVED: 'plain.board.review.approved', CHANGES_REQUESTED: 'plain.board.review.changesRequested', REVIEW_REQUIRED: 'plain.board.review.reviewRequired' };
const prRef = (p: PRBoard) => `${p.repo.split('/').pop()}#${p.number}`;

function RoomsBlock({ rooms }: { rooms: PlainRoom[] }) {
  const sessions = live.use(e => e.sessions);
  const tokens = (id: string) => Object.values(sessions).filter(s => s.roomId === id).reduce((n, s) => n + (s.tokens ?? 0), 0);
  return (
    <Block id="rooms" title={t('plain.board.rooms')}>
      <div className="plain-cards">
        {rooms.map(r => {
          const k = tokens(r.id);
          return (
            <button key={r.id} className="plain-card" data-testid={`plain-room-${r.id}`} onClick={() => go(r.id, r.section)}>
              <b><i className={`plain-light ${r.urgency}`} title={t(`plain.urgency.${r.urgency}`)} /> {r.name}</b>
              <span className="plain-dim">{t('plain.board.roomLine', { tasks: r.tasks.length, conversations: r.conversations })}</span>
              {k > 0 && <span className="plain-dim">{t('plain.board.tokens', { n: (k / 1000).toFixed(0) })}</span>}
            </button>
          );
        })}
      </div>
    </Block>
  );
}

function RunningBlock() {
  const snap = useAction<RunningSnapshot>('processes', 15_000).data;
  const sessions = live.use(e => e.sessions), state = live.use(e => e.state);
  const name = (id: string) => (state?.dwellers ?? []).find((h: any) => h.id === id)?.name ?? id;
  const room = (id: string) => (state?.rooms ?? []).find((s: any) => s.id === id)?.name ?? id;
  const open = Object.values(sessions).filter(s => s.state !== 'closed').sort((a, b) => b.updated - a.updated);
  return (
    <Block id="running" title={t('plain.board.running')}>
      <p>{snap ? t('plain.board.memory', { mb: formatMb(snap.totalMb) }) : t('plain.board.reading')}</p>
      {open.length ? <ul className="plain-list">{open.map(s => <li key={s.id}><span className={`plain-state ${s.state}`}>{t(`plain.state.${s.state}`)}</span> <b>{name(s.dwellerId)}</b> <span className="plain-dim">{room(s.roomId)} · {s.title}</span></li>)}</ul>
        : <Empty text={t('plain.board.noConversations')} />}
    </Block>
  );
}

function PlanBlock() {
  const limits = live.use(e => e.planLimits);
  const [now, setNow] = useState(Date.now());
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
      <UsageGraph limits={limits} now={now} />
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

function FinishedBlock({ rooms, prs }: { rooms: PlainRoom[]; prs?: PRBoard[] }) {
  const done = useMemo(() => (prs ? finishedTasks(rooms, prs) : []), [rooms, prs]);
  return (
    <Block id="finished" title={t('plain.board.finished')}>
      {!prs ? <Empty text={t('plain.board.reading')} /> : !done.length ? <Empty text={t('plain.board.noFinished')} /> :
        <ul className="plain-list">{done.map(d => <li key={d.task.id}><b style={{ color: d.task.color }}>{d.task.key}</b> <span className="plain-dim">{d.room} · {d.prs.map(prRef).join(', ')}</span></li>)}</ul>}
    </Block>
  );
}

export function DeployBlock({ prs, error }: { prs?: PRBoard[]; error?: string }) {
  const manual = useAction<BlockerManual[]>('deploy.blockers').data, order = useAction<TaskOrder[]>('deploy.order').data;
  const { waves, cycle } = useMemo(() => (prs ? deployWaves(prs, blockersBetween(prs, manual ?? [], order ?? [])) : { waves: [], cycle: [] }), [prs, manual, order]);
  return (
    <Block id="deploy" title={t('plain.board.deploy')}>
      {error ? <Empty text={error} /> : !prs ? <Empty text={t('plain.board.reading')} /> : !waves.length && !cycle.length ? <Empty text={t('plain.board.noPRs')} /> : <>
        {waves.map((w, i) => <div key={i} className="plain-wave"><span className="plain-dim">{t('plain.board.wave', { n: i + 1 })}</span>{w.map(p => <a key={p.url} className="plain-tag" href={p.url} target="_blank" rel="noreferrer" title={p.title}>{pRTask(p)} · {prRef(p)}</a>)}</div>)}
        {cycle.length > 0 && <p className="plain-tag bad">{t('plain.board.cycle', { prs: cycle.map(prRef).join(', ') })}</p>}
      </>}
    </Block>
  );
}

export function Board({ rooms }: { rooms: PlainRoom[] }) {
  const { prs, error } = usePRs();
  return (
    <div className="plain-board" data-testid="plain-board">
      <RoomsBlock rooms={rooms} />
      <RunningBlock />
      <PlanBlock />
      <PRsBlock prs={prs} error={error} />
      <FinishedBlock rooms={rooms} prs={prs} />
      <DeployBlock prs={prs} error={error} />
    </div>
  );
}
