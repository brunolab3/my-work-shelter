// Helper machines (plans/2026-12-25-shelter-link.md, phase 2): the master shelter's view of the computers that run
// conversations for it, shared by the server (server/helpers.ts, server/helperMode.ts) and the client (the top bar's
// light, the «Helpers» panel, the machine picker and mark).
import type { PlanLimits } from './planLimits.ts';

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
}

/** Where a conversation runs, on the master's list: a helper's id and name (no mark: the master itself) */
export interface Machine { id: string; name: string; away?: boolean }

export const HELPER_PORT = 3780;
// a worker-to-be's pairing listener (TCP) and discovery beacon (UDP), while «Let another shelter connect» is on
export const PAIRING_PORT = 3779;
export const DEFAULT_RESERVE = 20;

/** The frames a helper may send, and those the master may send (anything else is dropped: server/linkFrames.ts) */
export const FROM_HELPER = ['hello', 'ack', 'session', 'entries', 'text', 'removed', 'commands', 'status', 'res', 'req', 'notice', 'cli', 'down'] as const;
export const FROM_MASTER = ['welcome', 'ack', 'op', 'req', 'res', 'bye', 'cli', 'down', 'roster'] as const;
// high-volume types: a busy helper with several conversations
// `cli`: the worker's page relayed to the master (server/seatRelay.ts), a whole client's traffic
export const HELPER_RATES: Record<string, number> = { session: 2000, entries: 2000, text: 1000, res: 600, req: 600, cli: 20_000 };
export const MASTER_RATES: Record<string, number> = { op: 600, req: 600, res: 600, cli: 20_000 };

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

/** The window of the helper's usage that is fullest, in %, or undefined */
export function busiestWindow(u: PlanLimits | undefined): number | undefined {
  const v = Object.values(u ?? {}).map(l => l.utilization).filter((x): x is number => typeof x === 'number');
  return v.length ? Math.max(...v) : undefined;
}

/** Where a new conversation in a repo goes by default (plans/2026-12-26-shared-shelter-seats.md, «Ownership and
 *  placement»): the machine with the most room left in its fullest plan window after its reserve, then the most free
 *  memory, then the fewest conversations; '' is the master, which wins a tie. A machine whose usage isn't known yet
 *  counts as half used. The «Where» row starts on it and the Overseer can pick another */
export function autoPlace(s: HelpersStatus | undefined, repo: string | undefined, masterUsage: PlanLimits | undefined): string {
  const room = (u: PlanLimits | undefined, reserve: number) => 100 - (busiestWindow(u) ?? 50) - reserve;
  let best = { id: '', room: room(masterUsage, s?.masterReserve ?? DEFAULT_RESERVE), free: -1, n: Infinity };
  for (const h of helpersWithRepo(s, repo)) {
    const c = { id: h.id, room: room(h.usage, h.reserve), free: h.memory?.free ?? 0, n: h.conversations };
    if (c.room > best.room || (c.room === best.room && best.id && (c.free > best.free || (c.free === best.free && c.n < best.n)))) best = c;
  }
  return best.id;
}

/** A clean machine name: no control characters, at most 40 */
export const machineName = (v: unknown, fallback = 'Helper') => String(typeof v === 'string' ? v : '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40) || fallback;

/** The line the helper runs to reach the master: one local forward, to the seat link, bound to 127.0.0.1 only. The
 *  master's game port is never forwarded: the worker's own page shows the master's shelter through the link
 *  (server/seatRelay.ts) */
export function sshLine(target: string, o: { key?: string; linkPort?: number } = {}): string[] {
  const link = o.linkPort ?? HELPER_PORT;
  return ['-N', '-o', 'ExitOnForwardFailure=yes', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3', '-o', 'BatchMode=yes',
    '-L', `127.0.0.1:${link}:127.0.0.1:${HELPER_PORT}`, ...o.key ? ['-i', o.key] : [], target];
}

/** The `authorized_keys` line on the master (macOS) for a helper's key: local forwards to the game's ports only. `restrict`
 *  alone still runs commands, so a forced command that does nothing; only the seat link may be forwarded (never the
 *  game's port); `port-forwarding` would also allow remote forwards,
 *  and OpenSSH has no `permitlisten="none"` (it rejects the whole key), so the only listen allowed is privileged port 1,
 *  which the user's sshd child can't bind. Checked against a real sshd (scripts/qa-ssh-key-line.mjs) */
export const authorizedKeysLine = (publicKey: string) => `restrict,port-forwarding,command="/usr/bin/false",permitlisten="127.0.0.1:1",permitopen="127.0.0.1:${HELPER_PORT}" ${publicKey.trim()}`;
