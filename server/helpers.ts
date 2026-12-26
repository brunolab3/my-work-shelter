// The master's side of its helper machines (plans/2026-12-26-shared-shelter-seats.md). A second listener on port
// 3780, TLS 1.3 with each seat's pre-shared key from pairing as the only way in (server/seatLink.ts): a socket that
// can't finish the handshake never gets a frame read, and «Remove» deletes the key at once. A helper reaches it on the
// local network or through its SSH forward. The first frame must be a `hello`; then:
// - the helper's conversations are mirrored in the master's session list (Sessions.mirror), marked with its name, and
//   what the Overseer does to them (send, answer a permission or question, interrupt, close...) goes back as frames;
// - the game's room tools of a conversation there (send_to_room, schedule_message...) run here, on the master's own
//   servers (mcpCall), so they are routed as today;
// - a task's machine is recorded when it starts (placements) and never moved, and nothing is sent to a helper that is
//   away but frames held for it (Outbox), sent again in order when it is back.
import type tls from 'node:tls';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk';
import { FrameLink, Inbox, Outbox, type Frame } from './linkFrames.ts';
import { seatServer } from './seatLink.ts';
import { Pieces, RelayWs, pieceFrames } from './seatRelay.ts';
import type { Change, Entry, Rejoin, StateLog } from './seatBackup.ts';
import type { SeatCopies } from './seatCopies.ts';
import type { Paired } from './seatPairing.ts';
import { movedList, reasonOf, type Moved } from './seatSplit.ts';
import { eraseSecret, readSecret, saveSecret } from './integrations/keychain.ts';
import { DEFAULT_RESERVE, FROM_HELPER, HELPER_PORT, HELPER_RATES, machineName, placementKey, type DownReason, type ElsewhereSession, type HelperInfo, type HelperRepo, type HelpersStatus, type Machine, type RejoinReport, type SessionOp } from '../shared/helpers.ts';
import type { Command, LogInput, SessionSummary, WorkOptions } from '../shared/protocol.ts';
import type { PlanLimits } from '../shared/planLimits.ts';
import { t } from '../shared/language.ts';

/** What the hub needs of the master's session list (server/sessions.ts) */
export interface MirrorTarget {
  mirror(machine: Machine, r: SessionSummary): void;
  mirrorEntries(id: string, entries: LogInput[]): void;
  mirrorText(id: string, delta: string): void;
  mirrorCommands(id: string, commands: Command[]): void;
  mirrorRemoved(id: string): void;
  machineAway(machineId: string, away: boolean): void;
  onMachine(machineId: string): SessionSummary[];
}

/** The game's own tool servers a conversation gets in a room (rooms, the room's decor, the shared plan) */
export type ToolKind = 'rooms' | 'room' | 'plan';
export const TOOL_KINDS: readonly ToolKind[] = ['rooms', 'room', 'plan'];

export interface HubOptions {
  dir: string;
  port?: number;
  // where the listener binds: every interface by default (a helper on the local network), 127.0.0.1 for SSH only
  host?: string;
  sessions: MirrorTarget;
  // this machine's name (the master's), as the helpers and the picker show it
  name(): string;
  mcp(kind: ToolKind, roomId: string, sessionId: string, inWorktree: boolean): McpSdkServerConfigWithInstance | undefined;
  // a task's key from a worktree's folder (shared/tasks.ts), to record its placement
  taskOf(worktree: string): string | undefined;
  // a room's GitHub repo (owner/name)
  repoOf(roomId: string): string | undefined;
  onChange?(): void;
  // a worker's page relayed here (server/seatRelay.ts): handled as one of this server's own clients
  onRelayClient?(ws: RelayWs): void;
  notice?(level: 'info' | 'warning', text: string): void;
  log?(text: string): void;
  // split mode (server/seatSplit.ts): this master's own conversations, sent to its workers while joined; and one of
  // them a worker continued while split, told on rejoin: its room and task here (undefined: unknown, not taken)
  roster?(): ElsewhereSession[];
  movedHere?(helper: string, m: Moved): { roomId: string; repo?: string; key?: string } | undefined;
  // the shared state (server/seatBackup.ts): its change log, kept as each worker's backup, and a split worker's journal
  // replayed onto it on rejoin (told to the Overseer once, `rejoined`)
  sync?: StateLog;
  // copies of conversations (server/seatCopies.ts): the master keeps each worker's and forwards them to the others
  copies?: SeatCopies;
  rejoined?(helper: string, name: string, r: Rejoin): void;
  // test hooks
  helloMs?: number; keyRetryMs?: number; awayNoticeMs?: number; requestMs?: number; pingMs?: number; deadMs?: number;
}

// the key is in memory only (the TLS handshake asks for it synchronously): on disk it is in the keychain (macOS) or
// DPAPI (Windows), account `seats.<id>`, never in helpers.json
interface Saved { id: string; name: string; psk?: string; added: number; reserve: number }
const keyAccount = (id: string) => `seats.${id}`;
interface Live {
  link?: FrameLink; since?: number;
  repos: HelperRepo[]; usage?: PlanLimits; memory?: { free: number; total: number };
  // why it went away, if it said (a `down` frame before the cut)
  reason?: DownReason;
  platform?: string;
  pages?: Map<string, RelayWs>; pieces?: Pieces;
  // the shared state: its backup as the hello said, a journal still to come (catch-up waits for it), its pieces, and how
  // many conversations it continued while split
  backup?: { shelter?: string; sseq: number }; journalDue?: boolean; syncPieces?: Pieces; moved?: number;
  // its copies switch is off
  copiesOff?: boolean;
  inbox: Inbox; outbox: Outbox; ackTimer?: NodeJS.Timeout; awayTimer?: NodeJS.Timeout; awayNoticed?: boolean;
}

const repoList = (v: unknown): HelperRepo[] => (Array.isArray(v) ? v : []).flatMap(r => (r && typeof r.repo === 'string' && /^[\w.-]+\/[\w.-]+$/.test(r.repo) && typeof r.path === 'string' ? [{ repo: r.repo, path: r.path }] : [])).slice(0, 500);

export class HelperHub {
  private saved: Saved[] = [];
  private masterReserve = DEFAULT_RESERVE;
  private placements: Record<string, string> = {};
  // what this master started on each helper: the room is the master's word, never the helper's (it can't pick another
  // room's tools by reporting one); kept across restarts with the placements
  private records: Record<string, { helper: string; roomId: string }> = {};
  // a start whose answer was lost (a cut mid-request): the same request again reuses its id, so the helper, which
  // takes each id once, never starts it twice
  private pendingStarts = new Map<string, { id: string; at: number }>();
  // what this master continued of each helper's conversations while it was away: told in its next welcome
  private taken: Record<string, Moved[]> = {};
  private rosterTimer?: NodeJS.Timeout;
  // seats whose key is still in helpers.json (from before the keychain), until moved; the listener's opening and its generation
  private inFile = new Set<string>();
  private opening?: Promise<void>;
  private gen = 0;
  private keyRetry?: NodeJS.Timeout;
  private live = new Map<string, Live>();
  private server?: tls.Server;
  private requests = new Map<string, { ok: (v: any) => void; ko: (e: Error) => void; timer: NodeJS.Timeout; helper: string }>();
  private clients = new Map<string, Client>();
  private file: string;
  // the last rejoins, as «Last rejoin» lists them (DATOS/helpers/rejoins.json)
  private rejoinList: RejoinReport[] = [];

  constructor(private o: HubOptions) {
    this.file = path.join(o.dir, 'helpers.json');
    try {
      const j = JSON.parse(readFileSync(this.file, 'utf8'));
      // (a key still in the file, from before: moved to the keychain by start())
      this.saved = (Array.isArray(j.helpers) ? j.helpers : []).filter((h: any) => h && typeof h.id === 'string' && /^[0-9a-f]{12}$/.test(h.id)).map((h: any) => ({ id: h.id, name: machineName(h.name), ...typeof h.psk === 'string' && /^[0-9a-f]{64}$/.test(h.psk) ? { psk: h.psk } : {}, added: Number(h.added) || 0, reserve: reserveOf(h.reserve) }));
      this.masterReserve = reserveOf(j.masterReserve);
      if (j.placements && typeof j.placements === 'object') this.placements = Object.fromEntries(Object.entries(j.placements).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
      for (const h of this.saved) if (h.psk) this.inFile.add(h.id);
      if (j.taken && typeof j.taken === 'object') this.taken = Object.fromEntries(Object.entries(j.taken).map(([k, v]) => [k, movedList(v)]));
      if (j.records && typeof j.records === 'object') this.records = Object.fromEntries(Object.entries(j.records).filter(([, v]: [string, any]) => v && typeof v.helper === 'string' && typeof v.roomId === 'string')) as typeof this.records;
    } catch { /* none yet */ }
    try { const r = JSON.parse(readFileSync(path.join(o.dir, 'rejoins.json'), 'utf8')); if (Array.isArray(r)) this.rejoinList = r.slice(0, REJOINS_KEPT); } catch { /* none yet */ }
  }

  private save() {
    mkdirSync(this.o.dir, { recursive: true, mode: 0o700 });
    writeFileSync(this.file + '.tmp', JSON.stringify({ helpers: this.saved.map(({ psk, ...h }) => (this.inFile.has(h.id) ? { ...h, psk } : h)), masterReserve: this.masterReserve, placements: this.placements, records: this.records, taken: this.taken }, null, 2), { mode: 0o600 });
    renameSync(this.file + '.tmp', this.file);
  }
  private changed() { this.o.onChange?.(); }
  private state(id: string): Live {
    let l = this.live.get(id);
    if (!l) { l = { repos: [], inbox: new Inbox(), outbox: new Outbox() }; this.live.set(id, l); }
    return l;
  }

  // ---------------------------------------------------------------- the listener
  async start(): Promise<void> {
    if (this.server) return;
    // one opening at a time; a stop() meanwhile wins (it bumps `gen`)
    return (this.opening ??= this.open().finally(() => { this.opening = undefined; }));
  }
  private async open() {
    const gen = this.gen;
    await this.keys();
    if (gen !== this.gen || this.server) return;
    const srv = seatServer(seat => this.saved.find(h => h.id === seat)?.psk, (s, seat) => this.accepted(s, seat));
    // handshakes that never finish are dropped after 10 s (seatServer); and no more sockets than a few seats could need
    srv.maxConnections = 64;
    srv.on('error', e => this.o.log?.(`helpers: ${e.message}`));
    await new Promise<void>((ok, ko) => { srv.once('error', ko); srv.listen(this.o.port ?? HELPER_PORT, this.o.host ?? '0.0.0.0', () => { srv.off('error', ko); ok(); }); });
    if (gen !== this.gen) { srv.close(); return; }
    this.server = srv;
    this.changed();
  }
  /** Each seat's key into memory from the keychain (all at once: on Windows each read is a PowerShell), and one still in
   *  helpers.json moved there. A read or a move that fails (the keychain locked, DPAPI busy) is tried again every 30 s,
   *  never taken as «no key», and doesn't hold the other seats back; a key the keychain doesn't have (erased by hand)
   *  leaves its seat listed, unable to connect, to be removed */
  private async keys() {
    let moved = false, failed = false;
    await Promise.all(this.saved.map(async h => {
      try {
        if (this.inFile.has(h.id) && h.psk) { await saveSecret(keyAccount(h.id), h.psk); this.inFile.delete(h.id); moved = true; }
        else if (!h.psk) h.psk = (await readSecret(keyAccount(h.id))) ?? undefined;
      } catch (e) { failed = true; this.o.log?.(`helpers: the keychain for ${h.name}: ${(e as Error).message}`); }
    }));
    if (moved) this.save();
    clearTimeout(this.keyRetry);
    if (failed) { this.keyRetry = setTimeout(() => { void this.keys(); }, this.o.keyRetryMs ?? 30_000); this.keyRetry.unref(); }
  }
  stop() {
    this.gen++; clearTimeout(this.keyRetry);
    this.server?.close(); this.server = undefined;
    clearTimeout(this.rosterTimer);
    for (const l of this.live.values()) { l.link?.close(); clearTimeout(l.ackTimer); clearTimeout(l.awayTimer); }
    for (const r of this.requests.values()) { clearTimeout(r.timer); r.ko(new Error('stopped')); }
    this.requests.clear();
    for (const c of this.clients.values()) c.close().catch(() => {});
    this.clients.clear();
  }
  port() { const a = this.server?.address(); return a && typeof a === 'object' ? a.port : this.o.port ?? HELPER_PORT; }

  // a socket here has proven its seat's key in the TLS handshake
  private accepted(s: tls.TLSSocket, seat: string) {
    let helper: string | undefined;
    const link: FrameLink = new FrameLink(s, {
      types: FROM_HELPER, rates: HELPER_RATES, pingMs: this.o.pingMs, deadMs: this.o.deadMs, log: this.o.log,
      onFrame: f => {
        if (!helper) {
          if (f.t !== 'hello') return link.close();
          helper = this.hello(link, f, seat);
          if (!helper) link.close();
          return;
        }
        this.frame(helper, link, f);
      },
      onClose: () => { clearTimeout(timer); if (helper) this.down(helper, link); },
    });
    // no hello in time: dropped
    const timer = setTimeout(() => { if (!helper) link.close(); }, this.o.helloMs ?? 10_000);
    timer.unref();
  }

  private hello(link: FrameLink, f: Frame, seat: string): string | undefined {
    // removed while it was handshaking
    const who = this.saved.find(x => x.id === seat);
    if (!who) return undefined;
    const l = this.state(who.id);
    // one link per helper: the new one replaces the old (a laptop back from sleep before the old one timed out)
    const old = l.link; l.link = link;
    if (old && old !== link) old.close();
    const back = !l.since;
    l.since = Date.now(); l.reason = undefined;
    clearTimeout(l.awayTimer);
    if (l.awayNoticed) { l.awayNoticed = false; this.o.notice?.('info', t('helpers.back', { name: who.name })); }
    this.status(who.id, f);
    const seen = l.inbox.meet(f.epoch);
    // what it continued of ours while split: its to drive from now on (recorded, its task placed there)
    for (const m of movedList(f.moved)) this.adopt(who.id, m);
    const taken = this.taken[who.id] ?? [];
    link.write({ t: 'welcome', epoch: l.outbox.epoch, seen, master: this.o.name(), taken, now: Date.now(), ...this.o.copies ? { copies: this.o.copies.on } : {} });
    if (taken.length) { delete this.taken[who.id]; this.save(); }
    const roster = this.o.roster?.();
    if (roster) link.write({ t: 'roster', list: roster });
    // the shared state: what its backup missed, after its journal (if it has one) is replayed here
    if (this.o.sync) {
      const b = f.backup && typeof f.backup === 'object' ? f.backup as { shelter?: unknown; sseq?: unknown; journal?: unknown } : {};
      l.backup = { shelter: typeof b.shelter === 'string' ? b.shelter : undefined, sseq: Number(b.sseq) || 0 };
      l.journalDue = Number(b.journal) > 0; l.moved = movedList(f.moved).length + taken.length;
      if (!l.journalDue) this.catchUp(who.id);
    }
    // what it hasn't seen of ours: all of it if it is another process of ours it saw before (we restarted)
    const theirs = f.seen && typeof f.seen === 'object' ? f.seen as { epoch?: unknown; n?: unknown } : {};
    for (const x of l.outbox.since(theirs.epoch === l.outbox.epoch ? Number(theirs.n) || 0 : 0)) link.write(x);
    // the conversations it has now (each follows as a `session` frame): ones it no longer has are gone (it restarted)
    const ids = new Set((Array.isArray(f.ids) ? f.ids : []).filter((x: unknown): x is string => typeof x === 'string'));
    for (const s of this.o.sessions.onMachine(who.id)) if (!ids.has(s.id)) this.o.sessions.mirrorRemoved(s.id);
    l.copiesOff = f.copies === false;
    this.o.copies?.up(who.id, link, f.copies !== false);
    this.o.sessions.machineAway(who.id, false);
    if (back) this.o.log?.(`helpers: ${who.name} connected`);
    this.changed();
    return who.id;
  }

  private status(id: string, f: Frame) {
    const l = this.state(id);
    if (f.repos !== undefined) l.repos = repoList(f.repos);
    if (f.usage && typeof f.usage === 'object') l.usage = f.usage as PlanLimits;
    const m = f.memory as any;
    if (m && Number.isFinite(m.free) && Number.isFinite(m.total)) l.memory = { free: m.free, total: m.total };
    if (typeof f.platform === 'string' && /^[a-z0-9]{1,16}$/.test(f.platform)) l.platform = f.platform;
  }

  private down(id: string, link: FrameLink) {
    const l = this.live.get(id);
    if (!l || l.link !== link) return;
    l.link = undefined; l.since = undefined; l.reason ??= 'unreachable';
    this.o.copies?.down(id);
    // its relayed pages go with the link (the worker reopens them on its own shelter)
    this.closePages(id);
    for (const [k, r] of this.requests) if (r.helper === id) { clearTimeout(r.timer); this.requests.delete(k); r.ko(new Error(this.awayText(id))); }
    this.o.sessions.machineAway(id, true);
    // away for long with live conversations: the Overseer hears it once, and when it is back
    const name = this.nameOf(id);
    clearTimeout(l.awayTimer);
    l.awayTimer = setTimeout(() => {
      const live = this.o.sessions.onMachine(id).filter(s => s.state !== 'closed').length;
      if (!l.link && live) { l.awayNoticed = true; this.o.notice?.('warning', t('helpers.awayLong', { name, n: live })); }
    }, this.o.awayNoticeMs ?? 5 * 60_000);
    l.awayTimer.unref();
    this.o.log?.(`helpers: ${name} away`);
    this.changed();
  }

  private frame(id: string, link: FrameLink, f: Frame) {
    const l = this.state(id);
    if (l.link !== link) return;
    if (f.t === 'ack') return void l.outbox.ack(Number(f.seen) || 0);
    if (!l.inbox.accept(f)) return;
    if (typeof f.seq === 'number') this.ackSoon(id);
    const mine = (sid: unknown) => typeof sid === 'string' && this.o.sessions.onMachine(id).some(s => s.id === sid);
    const machine = (): Machine => ({ id, name: this.nameOf(id) });
    switch (f.t) {
      case 'session': { const s = f.s as SessionSummary; if (s && typeof s.id === 'string') this.mirror(id, machine(), s); break; }
      case 'entries': if (mine(f.id)) this.o.sessions.mirrorEntries(f.id as string, f.entries as LogInput[]); break;
      case 'text': if (mine(f.id)) this.o.sessions.mirrorText(f.id as string, f.delta as string); break;
      case 'commands': if (mine(f.id)) this.o.sessions.mirrorCommands(f.id as string, f.commands as Command[]); break;
      case 'removed': if (mine(f.id)) { this.o.sessions.mirrorRemoved(f.id as string); this.dropClients(f.id as string); delete this.records[f.id as string]; this.save(); } break;
      case 'status': this.status(id, f); this.changed(); break;
      // it is closing or restarting: shown so once the link drops, not as unreachable
      case 'down': l.reason = reasonOf(f.reason); break;
      // the helper's own notices (its reaper, its memory), shown here with its name
      case 'notice': if (typeof f.text === 'string') this.o.notice?.(f.level === 'warning' ? 'warning' : 'info', `💻 ${this.nameOf(id)}: ${f.text.slice(0, 2000)}`); break;
      case 'res': {
        const r = this.requests.get(String(f.rid));
        if (!r || r.helper !== id) break;
        clearTimeout(r.timer); this.requests.delete(String(f.rid));
        if (typeof f.error === 'string') r.ko(new Error(f.error)); else r.ok(f.data);
        break;
      }
      case 'req': this.helperAsks(id, link, f).catch(() => {}); break;
      case 'cli': this.relayed(id, link, f); break;
      case 'resync': if (this.o.sync) { l.backup = { shelter: typeof f.shelter === 'string' ? f.shelter : undefined, sseq: Number(f.sseq) || 0 }; this.catchUp(id); } break;
      case 'journal': this.journal(id, f); break;
      case 'copyOffer': case 'copyAck': case 'copyData': this.o.copies?.frame(id, f, x => link.write(x)); break;
    }
  }

  // a worker's page, relayed: opened, a message (maybe in pieces), closed
  private relayed(id: string, link: FrameLink, f: Frame) {
    const l = this.state(id), cid = String(f.cid ?? '');
    if (!/^[0-9a-f]{12}$/.test(cid) || !this.o.onRelayClient) return;
    const pages = (l.pages ??= new Map()), pieces = (l.pieces ??= new Pieces());
    if (f.op === 'open') {
      if (pages.has(cid) || pages.size >= 8) return;
      const ws = new RelayWs(id, cid, frames => { for (const x of frames) l.link?.write(x); });
      ws.on('close', () => { pages.delete(cid); pieces.drop(cid); });
      pages.set(cid, ws);
      this.o.onRelayClient(ws);
      return;
    }
    const ws = pages.get(cid);
    if (!ws) return;
    if (f.op === 'close') return ws.gone();
    const text = pieces.take(f);
    if (text !== undefined) ws.received(text);
  }
  // ---------------------------------------------------------------- the shared state (server/seatBackup.ts)
  /** What a worker's backup is missing: the changes after its sequence, else the whole snapshot */
  private catchUp(id: string) {
    const l = this.live.get(id), sync = this.o.sync;
    if (!l?.link || !sync) return;
    const list = sync.since(l.backup?.sseq ?? 0, l.backup?.shelter);
    if (list) { this.sendChanges(l.link, list); l.link.write({ t: 'fresh', sseq: sync.sseq, shelter: sync.shelter }); }
    else for (const x of pieceFrames('snapshot', 'snapshot', JSON.stringify(sync.snapshot()))) l.link.write(x);
    l.backup = { shelter: sync.shelter, sseq: sync.sseq };
  }
  private sendChanges(link: FrameLink, list: Change[]) {
    // in batches that each stay a frame or a few pieces
    for (let i = 0; i < list.length;) {
      let j = i, size = 0;
      while (j < list.length && (j === i || size < 12_000)) size += JSON.stringify(list[j++]).length;
      for (const x of pieceFrames('change', 'change', JSON.stringify(list.slice(i, j)))) link.write(x);
      i = j;
    }
  }
  /** The shared state's log, once every store is ready (server/main.ts) */
  useSync(log: StateLog) { this.o.sync = log; }
  useCopies(c: SeatCopies) { this.o.copies = c; }
  /** The copies switch changed here: each worker's link is cut and redials, so both sides agree from the next hello */
  relink() { for (const l of this.live.values()) l.link?.close(); }
  /** The master's state changed: every worker connected and caught up hears it (one away catches up at its hello) */
  changes(list: Change[]) {
    if (!list.length || !this.o.sync) return;
    for (const l of this.live.values()) if (l.link && !l.journalDue) { this.sendChanges(l.link, list); l.backup = { shelter: this.o.sync.shelter, sseq: this.o.sync.sseq }; }
  }
  /** Where the state is: a worker that is behind asks again (`resync`), one that isn't knows its backup is complete */
  fresh() { const s = this.o.sync; if (s) for (const l of this.live.values()) if (l.link && !l.journalDue) l.link.write({ t: 'fresh', sseq: s.sseq, shelter: s.shelter }); }
  /** A split worker's journal (in pieces): replayed onto this state by its rules, told once, then its backup catches up */
  private journal(id: string, f: Frame) {
    const l = this.state(id), sync = this.o.sync;
    if (!sync || !l.link) return;
    const text = (l.syncPieces ??= new Pieces()).take(f);
    if (text === undefined) return;
    let j: { since?: unknown; offset?: unknown; entries?: unknown } = {};
    try { j = JSON.parse(text); } catch { /* a torn one: told as nothing applied */ }
    const offset = Number(j.offset) || 0, since = (Number(j.since) || 0) + offset;
    const entries = (Array.isArray(j.entries) ? j.entries : []).filter((e: any): e is Entry => e && Number.isFinite(e.n) && Number.isFinite(e.at) && typeof e.doc === 'string' && Array.isArray(e.op?.path) && e.op.path.every((x: unknown) => typeof x === 'string') && e.doc !== 'hub').slice(0, 20_000);
    const r = sync.replay(entries, offset, since);
    r.both = l.moved ?? 0;
    l.journalDue = false;
    l.link.write({ t: 'rejoined', applied: r.applied.length, overridden: r.overridden.length + r.dropped.length, both: r.both });
    const where = (p: string[]) => p.join(' › ');
    this.rejoinList = [{
      seat: id, name: this.nameOf(id), at: r.at, both: r.both,
      applied: r.applied.slice(0, 200).map(x => ({ doc: x.doc, path: where(x.path), at: x.at })),
      overridden: [...r.overridden.map(x => ({ doc: x.doc, path: where(x.path), at: x.at, by: x.by })), ...r.dropped.map(x => ({ doc: x.doc, path: where(x.path), at: x.at, dropped: true }))].slice(0, 200),
    }, ...this.rejoinList].slice(0, REJOINS_KEPT);
    writeFileSync(path.join(this.o.dir, 'rejoins.json.tmp'), JSON.stringify(this.rejoinList), { mode: 0o600 });
    renameSync(path.join(this.o.dir, 'rejoins.json.tmp'), path.join(this.o.dir, 'rejoins.json'));
    this.o.rejoined?.(id, this.nameOf(id), r);
    this.changed();
    this.catchUp(id);
  }

  private closePages(id: string) { const l = this.live.get(id); for (const ws of [...l?.pages?.values() ?? []]) ws.gone(); }

  private ackSoon(id: string) {
    const l = this.state(id);
    if (l.ackTimer) return;
    l.ackTimer = setTimeout(() => { l.ackTimer = undefined; l.link?.write({ t: 'ack', seen: l.inbox.seen }); }, 300);
    l.ackTimer.unref();
  }

  // a helper's conversation, mirrored; a conversation of another machine's (or a local one) is never touched
  private mirror(id: string, machine: Machine, s: SessionSummary) {
    const other = this.ownerOf(s.id);
    if (other !== undefined && other !== id) return;
    // only what this master started there, in the room it chose
    const rec = this.records[s.id];
    if (!rec || rec.helper !== id) return;
    s = { ...s, roomId: rec.roomId };
    this.o.sessions.mirror({ ...machine, away: this.live.get(id)?.link ? undefined : true }, s);
    // a task's machine is recorded as soon as it works in it (if it had none): never moved after
    const key = s.worktree ? this.o.taskOf(s.worktree) : undefined, repo = this.o.repoOf(s.roomId);
    if (key && repo && !this.placements[placementKey(repo, key)]) this.place(repo, key, id);
  }
  // '' local, undefined unknown
  private ownerOf(sid: string): string | undefined {
    for (const h of this.saved) if (this.o.sessions.onMachine(h.id).some(s => s.id === sid)) return h.id;
    return undefined;
  }

  // ---------------------------------------------------------------- the room tools of a conversation on a helper
  private async helperAsks(id: string, link: FrameLink, f: Frame) {
    const answer = (data?: unknown, error?: string) => link.write({ t: 'res', rid: f.rid, ...error !== undefined ? { error } : { data } });
    const a = (f.args && typeof f.args === 'object' ? f.args : {}) as Record<string, unknown>;
    try {
      const sid = String(a.sid ?? ''), kind = a.kind as ToolKind;
      const s = this.o.sessions.onMachine(id).find(x => x.id === sid), rec = this.records[sid];
      if (!s || rec?.helper !== id) throw new Error(t('server.unknownSession'));
      if (!TOOL_KINDS.includes(kind)) throw new Error('unknown tools');
      const client = await this.client(kind, { ...s, roomId: rec.roomId }, !!a.inWorktree);
      if (f.op === 'tools') return answer(client ? (await client.listTools()).tools : []);
      if (f.op === 'call') {
        if (!client) throw new Error('no tools');
        const r = await client.callTool({ name: String(a.name), arguments: a.args && typeof a.args === 'object' ? a.args as Record<string, unknown> : {} });
        return answer(r);
      }
      throw new Error('unknown request');
    } catch (e) { answer(undefined, (e as Error).message); }
  }
  private async client(kind: ToolKind, s: SessionSummary, inWorktree: boolean): Promise<Client | undefined> {
    const k = `${s.id}|${kind}|${inWorktree ? 1 : 0}`;
    const had = this.clients.get(k);
    if (had) return had;
    const server = this.o.mcp(kind, s.roomId, s.id, inWorktree);
    if (!server) return undefined;
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.instance.connect(a);
    const c = new Client({ name: 'work-shelter-helper', version: '1.0.0' });
    await c.connect(b);
    this.clients.set(k, c);
    return c;
  }
  private dropClients(sid: string) { for (const [k, c] of this.clients) if (k.startsWith(sid + '|')) { this.clients.delete(k); c.close().catch(() => {}); } }

  // ---------------------------------------------------------------- what the master does
  /** A seat paired by takeover (server/seatPairing.ts), or by hand (`add`) until the takeover screen exists */
  async addPaired(p: Paired) {
    await saveSecret(keyAccount(p.seat), p.psk);
    this.saved = this.saved.filter(h => h.id !== p.seat);
    this.saved.push({ id: p.seat, name: machineName(p.name), psk: p.psk, added: Date.now(), reserve: DEFAULT_RESERVE });
    this.save(); this.changed();
  }
  /** Adds a helper by hand: its seat id and key, shown once, go into the helper's DATOS/helper.json */
  async add(name: string): Promise<{ id: string; psk: string }> {
    const psk = randomBytes(32).toString('hex'), id = randomBytes(6).toString('hex');
    await saveSecret(keyAccount(id), psk);
    this.saved.push({ id, name: machineName(name), psk, added: Date.now(), reserve: DEFAULT_RESERVE });
    this.save(); this.changed();
    return { id, psk };
  }
  /** Revokes a helper at once: its link is cut and its key no longer opens one */
  remove(id: string) {
    const i = this.saved.findIndex(h => h.id === id);
    if (i < 0) return;
    this.saved.splice(i, 1);
    this.inFile.delete(id);
    eraseSecret(keyAccount(id)).catch(() => {});
    this.closePages(id);
    const l = this.live.get(id);
    if (l?.link) { l.link.write({ t: 'bye' }); const link = l.link; l.link = undefined; setTimeout(() => link.close(), 200).unref(); }
    if (l) { clearTimeout(l.awayTimer); clearTimeout(l.ackTimer); }
    this.live.delete(id);
    // its copies go with it
    this.o.copies?.down(id); this.o.copies?.store.eraseOwner(id);
    for (const s of this.o.sessions.onMachine(id)) { this.o.sessions.mirrorRemoved(s.id); this.dropClients(s.id); }
    // its tasks may start elsewhere now, and nothing of its conversations stays recorded
    for (const [k, m] of Object.entries(this.placements)) if (m === id) delete this.placements[k];
    for (const [k, r] of Object.entries(this.records)) if (r.helper === id) delete this.records[k];
    for (const [k, p] of this.pendingStarts) if (k.startsWith(id + '\u0000')) this.pendingStarts.delete(k);
    this.save(); this.changed();
  }
  rename(id: string, name: string) { const h = this.saved.find(x => x.id === id); if (!h) return; h.name = machineName(name, h.name); this.save(); this.changed(); }
  /** The share kept for the Claude apps: a helper's, or '' for the master's own */
  setReserve(id: string, pct: number) {
    const r = reserveOf(pct);
    if (!id) this.masterReserve = r; else { const h = this.saved.find(x => x.id === id); if (!h) return; h.reserve = r; }
    this.save(); this.changed();
  }

  connected(id: string) { return !!this.live.get(id)?.link?.open; }
  nameOf(id: string) { return this.saved.find(h => h.id === id)?.name ?? id; }
  known(id: string) { return this.saved.some(h => h.id === id); }
  /** A helper's folder for a repo, if it has a clone */
  pathOf(id: string, repo: string) { const r = repo.toLowerCase(); return this.live.get(id)?.repos.find(x => x.repo.toLowerCase() === r)?.path; }
  private awayText(id: string) { return t('helpers.away', { name: this.nameOf(id) }); }

  // ---------------------------------------------------------------- split mode and rejoin (server/seatSplit.ts)
  /** This master's conversations changed: its workers' rosters follow, at most every 2 s */
  rosterSoon() {
    if (this.rosterTimer || !this.o.roster) return;
    this.rosterTimer = setTimeout(() => {
      this.rosterTimer = undefined;
      const links = [...this.live.values()].flatMap(l => (l.link ? [l.link] : []));
      if (!links.length) return;
      const list = this.o.roster!();
      for (const link of links) link.write({ t: 'roster', list });
    }, 2000);
    this.rosterTimer.unref();
  }
  /** This shelter is closing or restarting: its workers show it so */
  closing(reason: 'closed' | 'restarting') { for (const l of this.live.values()) l.link?.write({ t: 'down', reason }); }
  /** One of a helper's conversations, continued here while it was away: no longer mirrored, its task placed here, and the
   *  helper closes it on its return (unless it went on there too) */
  tookOver(helper: string, from: SessionSummary, to: string, repo?: string, key?: string) {
    if (from.machine?.id !== helper) return;
    (this.taken[helper] ??= []).push({ from: from.id, to, at: Date.now(), seen: from.updated });
    delete this.records[from.id];
    this.o.sessions.mirrorRemoved(from.id); this.dropClients(from.id);
    if (repo && key) this.placements[placementKey(repo, key)] = '';
    this.save(); this.changed();
  }
  /** A helper's word that it continued one of this master's while split: it is that helper's from now on */
  private adopt(helper: string, m: Moved) {
    const here = this.o.movedHere?.(helper, m);
    if (!here || this.records[m.to]) return;
    this.records[m.to] = { helper, roomId: here.roomId };
    if (here.repo && here.key) this.placements[placementKey(here.repo, here.key)] = helper;
    this.save();
  }
  /** Before a conversation continues here: its task is placed here, so the start isn't sent back to the helper */
  placeHere(repo: string, key: string) { this.placements[placementKey(repo, key)] = ''; this.save(); }

  /** Where a task was started ('' the master, a helper's id), if anywhere */
  placement(repo: string, key: string): string | undefined { return this.placements[placementKey(repo, key)]; }
  place(repo: string, key: string, machine: string) {
    const k = placementKey(repo, key);
    if (this.placements[k] !== undefined) return;
    this.placements[k] = machine;
    // a long list keeps the newest
    const keys = Object.keys(this.placements);
    if (keys.length > 2000) for (const old of keys.slice(0, keys.length - 2000)) delete this.placements[old];
    this.save();
  }

  /** Starts a conversation on a helper; its summary comes back mirrored. Refused while the helper is away */
  async startOn(helper: string, a: { id: string; roomId: string; repo: string; prompt: string; options: WorkOptions; key?: string }): Promise<SessionSummary> {
    if (!this.known(helper)) throw new Error(t('helpers.unknown'));
    if (!this.connected(helper)) throw new Error(this.awayText(helper));
    if (!this.pathOf(helper, a.repo)) throw new Error(t('helpers.noClone', { name: this.nameOf(helper), repo: a.repo }));
    const o = a.options;
    const options: WorkOptions = { model: o.model, effort: o.effort, permissions: o.permissions, worktree: o.worktree, resume: o.resume };
    // the same start again (its answer was lost in a cut) keeps its id
    const same = [helper, a.roomId, a.repo, a.key ?? '', String(options.worktree ?? ''), a.prompt].join('\u0000'), now = Date.now();
    for (const [k, p] of this.pendingStarts) if (now - p.at > START_RETRY_MS) this.pendingStarts.delete(k);
    const id = this.pendingStarts.get(same)?.id ?? a.id;
    this.pendingStarts.set(same, { id, at: now });
    this.records[id] = { helper, roomId: a.roomId };
    const ids = Object.keys(this.records);
    if (ids.length > 2000) for (const old of ids.slice(0, ids.length - 2000)) delete this.records[old];
    this.save();
    const r = await this.request<SessionSummary>(helper, 'start', { id, roomId: a.roomId, repo: a.repo, prompt: a.prompt, options });
    this.pendingStarts.delete(same);
    // placed once it really started there
    if (a.key) this.place(a.repo, a.key, helper);
    this.mirror(helper, { id: helper, name: this.nameOf(helper) }, r);
    return { ...r, roomId: a.roomId };
  }

  /** An action on a helper's conversation: sent now, or held until the helper is back (in order) */
  op(helper: string, sessionId: string, op: SessionOp, args: Record<string, unknown>) {
    if (!this.known(helper)) throw new Error(t('helpers.unknown'));
    const l = this.state(helper);
    const f = l.outbox.push({ t: 'op', op, id: sessionId, args });
    l.link?.write(f);
  }

  /** A question to a helper that needs its answer (a page of a log, a search, starting): fails while it is away */
  request<T>(helper: string, op: string, args: Record<string, unknown>): Promise<T> {
    const link = this.live.get(helper)?.link;
    if (!link) return Promise.reject(new Error(this.awayText(helper)));
    const rid = randomBytes(8).toString('hex');
    return new Promise<T>((ok, ko) => {
      const timer = setTimeout(() => { this.requests.delete(rid); ko(new Error(t('helpers.noAnswer', { name: this.nameOf(helper) }))); }, this.o.requestMs ?? 30_000);
      timer.unref();
      this.requests.set(rid, { ok, ko, timer, helper });
      if (!link.write({ t: 'req', rid, op, args })) { clearTimeout(timer); this.requests.delete(rid); ko(new Error(this.awayText(helper))); }
    });
  }

  helpersStatus(): HelpersStatus {
    return {
      listening: !!this.server?.listening, port: this.port(), master: this.o.name(), masterReserve: this.masterReserve, rejoins: this.rejoinList, copies: this.o.copies?.on,
      helpers: this.saved.map((h): HelperInfo => {
        const l = this.live.get(h.id);
        return { id: h.id, name: h.name, added: h.added, connected: !!l?.link, since: l?.since, repos: (l?.repos ?? []).map(r => r.repo), usage: l?.usage, reserve: h.reserve, memory: l?.memory, reason: l?.link ? undefined : l?.reason, platform: l?.platform, ...l?.copiesOff ? { copiesOff: true } : {}, conversations: this.o.sessions.onMachine(h.id).filter(s => s.state !== 'closed').length };
      }),
    };
  }
}

// the rejoins «Last rejoin» keeps
const REJOINS_KEPT = 5;
// how long a start whose answer was lost is still the same start when asked again
const START_RETRY_MS = 10 * 60_000;
const reserveOf = (v: unknown) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= 0 && n <= 90 ? n : DEFAULT_RESERVE; };

/** The DATOS folder's place for the helpers' list (server/state.ts: DATA) */
export const helpersDir = (data: string) => { const d = path.join(data, 'helpers'); if (!existsSync(d)) mkdirSync(d, { recursive: true, mode: 0o700 }); return d; };
