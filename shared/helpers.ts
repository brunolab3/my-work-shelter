// Helper machines (plans/2026-12-25-shelter-link.md, phase 2): the master shelter's view of the computers that run
// conversations for it, shared by the server (server/helpers.ts, server/helperMode.ts) and the client (the top bar's
// light, the «Helpers» panel, the machine picker and mark).
import type { PlanLimit, PlanLimits } from './planLimits.ts';

/** A clone on a helper: its GitHub repo (`owner/name`, how rooms are matched) and its folder there */
export interface HelperRepo { repo: string; path: string }

export interface HelperInfo {
  id: string;
  name: string;
  added: number;
  connected: boolean;
  // when it connected, or was last seen
  since?: number;
  repos: string[];
  // its own Claude plan usage (its account, not the master's)
  usage?: PlanLimits;
  // the share kept for the Claude apps on that account, in % of each window (shown; phase 3 assigns by it)
  reserve: number;
  memory?: { free: number; total: number };
  conversations: number;
  // why it is away, if it said (closed, restarting)
  reason?: DownReason;
  // its operating system (process.platform): a Windows worker is partial (README's Requirements)
  platform?: string;
  // its switch for copies of conversations is off (server/seatCopies.ts): nothing is copied to or from it
  copiesOff?: boolean;
}

/** A conversation of the other shelter as last seen, for «not in this shelter» (plans/2026-12-26-shared-shelter-seats.md,
 *  «Severed»): a worker's cache of its master's, sent while joined (`roster`) */
export interface ElsewhereSession {
  id: string; title?: string; state: string; updated: number;
  // its room's GitHub repo and name there, its task's worktree folder, branch and key, its last words
  repo?: string; room?: string; worktree?: string; branch?: string; key?: string; last?: string;
}
/** Why the other shelter is gone: it said it closed or is restarting (`down`), or it just stopped answering */
export type DownReason = 'closed' | 'restarting' | 'unreachable';

/** This shelter as a worker of another */
export interface WorkerStatus {
  master: string; connected: boolean;
  // since when it is split, and why
  since?: number; reason?: DownReason;
  // the master's conversations as last seen, waiting there
  waiting: ElsewhereSession[];
  // «Backup as of 10:42»: when this shelter's copy of the master's state was last known complete (server/seatBackup.ts)
  backupAt?: number;
}

/** One rejoin, as «Last rejoin» lists it: what a split worker's journal did on the master, nothing left to decide */
export interface RejoinReport {
  seat: string; name: string; at: number;
  applied: { doc: string; path: string; at: number }[];
  overridden: { doc: string; path: string; at: number; by?: number; dropped?: boolean }[];
  both: number;
}

export interface HelpersStatus {
  // the master's helper listener (127.0.0.1 only, reached through each helper's SSH forward)
  listening: boolean;
  port: number;
  // this machine's name, as conversations started here are marked
  master: string;
  masterReserve: number;
  helpers: HelperInfo[];
  // this shelter is a worker of another one
  worker?: WorkerStatus;
  // «Let another shelter connect» is on until then (ms), on this port
  offer?: { until: number; port: number };
  // the last rejoins, newest first
  rejoins?: RejoinReport[];
  // this seat keeps (and sends) copies of the shelter's conversations (server/seatCopies.ts)
  copies?: boolean;
}

/** Where a conversation runs, on the master's list: a helper's id and name (no mark: the master itself) */
export interface Machine { id: string; name: string; away?: boolean }

export const HELPER_PORT = 3780;
// a worker-to-be's pairing listener (TCP) and discovery beacon (UDP), while «Let another shelter connect» is on
export const PAIRING_PORT = 3779;
export const DEFAULT_RESERVE = 20;

/** The frames a helper may send, and those the master may send (anything else is dropped: server/linkFrames.ts) */
// `journal`/`resync` and `change`/`snapshot`/`fresh`/`rejoined`: the shared state's backup (server/seatBackup.ts)
export const FROM_HELPER = ['hello', 'ack', 'session', 'entries', 'text', 'removed', 'commands', 'status', 'res', 'req', 'notice', 'cli', 'down', 'journal', 'resync', 'copyOffer', 'copyAck', 'copyData'] as const;
export const FROM_MASTER = ['welcome', 'ack', 'op', 'req', 'res', 'bye', 'cli', 'down', 'roster', 'change', 'snapshot', 'fresh', 'rejoined', 'copyOffer', 'copyAck', 'copyData'] as const;
// high-volume types: a busy helper with several conversations
// `cli`: the worker's page relayed to the master (server/seatRelay.ts), a whole client's traffic
export const HELPER_RATES: Record<string, number> = { session: 2000, entries: 2000, text: 1000, res: 600, req: 600, cli: 20_000, journal: 2000, resync: 60, copyOffer: 2000, copyAck: 2000, copyData: 400 };
export const MASTER_RATES: Record<string, number> = { op: 600, req: 600, res: 600, cli: 20_000, change: 2000, snapshot: 2000, fresh: 60, copyOffer: 2000, copyAck: 2000, copyData: 400 };

/** What the master asks a helper to do to one of its conversations (all but start, which is a request) */
export const SESSION_OPS = ['send', 'deliver', 'respond', 'interrupt', 'close', 'read', 'mode', 'model', 'effort'] as const;
export type SessionOp = (typeof SESSION_OPS)[number];

/** A task's placement key: the repo (any case) and the task's key */
export const placementKey = (repo: string, key: string) => `${repo.trim().toLowerCase()}#${key.trim()}`;

/** The connected helpers that have a clone of this repo */
export function helpersWithRepo(s: HelpersStatus | undefined, repo: string | undefined): HelperInfo[] {
  if (!s || !repo) return [];
  const r = repo.toLowerCase();
  return s.helpers.filter(h => h.connected && h.repos.some(x => x.toLowerCase() === r));
}

/** The top bar's light: none (no helpers), up (all connected), partial, away (none connected) */
export function helperLight(s: HelpersStatus | undefined): 'none' | 'up' | 'partial' | 'away' {
  const h = s?.helpers ?? [];
  if (!h.length) return 'none';
  const n = h.filter(x => x.connected).length;
  return n === h.length ? 'up' : n ? 'partial' : 'away';
}

/** The window of the helper's usage that is fullest, in %, or undefined (a window past its reset counts as 0) */
export function busiestWindow(u: PlanLimits | undefined, now = Date.now()): number | undefined {
  const v = Object.values(u ?? {}).map(l => usedNow(l, now)).filter((x): x is number => typeof x === 'number');
  return v.length ? Math.max(...v) : undefined;
}
// a window's use now: 0 once its reset time has passed (the number is from before it)
const usedNow = (l: PlanLimit | undefined, now: number) => (typeof l?.utilization !== 'number' ? undefined : l.resetsAt != null && l.resetsAt <= now ? 0 : l.utilization);

/** The 5-hour and weekly use, in %, as the connect screen shows them (undefined: not known yet) */
export function windowsUse(u: PlanLimits | undefined, now = Date.now()): { fiveHour?: number; week?: number } {
  return { fiveHour: usedNow(u?.five_hour, now), week: usedNow(u?.seven_day, now) };
}

/** Why a machine was picked: its room left in the stricter window, then (a tie) more free memory or fewer conversations */
export interface Pick { id: string; left: number; window: 'five_hour' | 'seven_day'; by: 'usage' | 'memory' | 'conversations' | 'tie' }

// a window not known yet counts as half used, so a machine can't win on a window it hasn't reported
const UNKNOWN = 50;
/** Where a new conversation in a repo goes by default (plans/2026-12-27-seats-copies-and-rooms.md, «Load balancing»):
 *  the machine with the most room left after its reserve in the stricter of its 5-hour and weekly windows (any other
 *  window it reports counts too: stricter, never looser), then the less used of the two together, then the most free
 *  memory, then the fewest conversations; '' is the master, which wins a tie. The «Where» row starts on it, says why,
 *  and the Overseer can pick another */
export function autoPick(s: HelpersStatus | undefined, repo: string | undefined, masterUsage: PlanLimits | undefined, now = Date.now()): Pick {
  const measure = (u: PlanLimits | undefined, reserve: number) => {
    const w = windowsUse(u, now), five = w.fiveHour ?? UNKNOWN, week = w.week ?? UNKNOWN;
    const strict = Math.max(five, week, busiestWindow(u, now) ?? 0);
    return { room: 100 - reserve - strict, both: five + week, window: (week > five ? 'seven_day' : 'five_hour') as Pick['window'] };
  };
  const m = measure(masterUsage, s?.masterReserve ?? DEFAULT_RESERVE);
  let best = { id: '', ...m, free: -1, n: Infinity }, by: Pick['by'] = 'usage', rivals = 0;
  for (const h of helpersWithRepo(s, repo)) {
    rivals++;
    const c = { id: h.id, ...measure(h.usage, h.reserve), free: h.memory?.free ?? 0, n: h.conversations };
    const why: Pick['by'] | undefined = c.room !== best.room ? (c.room > best.room ? 'usage' : undefined)
      : c.both !== best.both ? (c.both < best.both ? 'usage' : undefined)
      : !best.id ? undefined
      : c.free !== best.free ? (c.free > best.free ? 'memory' : undefined)
      : c.n < best.n ? 'conversations' : undefined;
    if (why) { best = c; by = why; }
    else if (c.room === best.room && c.both === best.both && !best.id) by = 'tie';
  }
  return { id: best.id, left: Math.max(0, Math.round(best.room)), window: best.window, by: rivals ? by : 'usage' };
}
export const autoPlace = (s: HelpersStatus | undefined, repo: string | undefined, masterUsage: PlanLimits | undefined, now = Date.now()) => autoPick(s, repo, masterUsage, now).id;

/** A clean machine name: no control characters, at most 40 */
export const machineName = (v: unknown, fallback = 'Helper') => String(typeof v === 'string' ? v : '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40) || fallback;

/** The line the helper runs to reach the master: one local forward, to the seat link, bound to 127.0.0.1 only. The
 *  master's game port is never forwarded: the worker's own page shows the master's shelter through the link
 *  (server/seatRelay.ts) */
// linkPort: the forward's local end here; masterPort: the master's link port there (SHELTER_HELPER_PORT on the master,
// learnt at takeover), the one its authorized_keys line permits
export function sshLine(target: string, o: { key?: string; linkPort?: number; masterPort?: number } = {}): string[] {
  const link = o.linkPort ?? HELPER_PORT;
  return ['-N', '-o', 'ExitOnForwardFailure=yes', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3', '-o', 'BatchMode=yes',
    '-L', `127.0.0.1:${link}:127.0.0.1:${o.masterPort ?? HELPER_PORT}`, ...o.key ? ['-i', o.key] : [], target];
}
