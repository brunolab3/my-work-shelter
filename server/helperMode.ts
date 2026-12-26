// A worker shelter (plans/2026-12-26-shared-shelter-seats.md): the normal game, with a seat in DATOS/helper.json (or
// SHELTER_SEAT_ID/SHELTER_SEAT_PSK). Its own server and window as any shelter; while joined, its pages show the master's
// shelter through the seat link (server/seatRelay.ts), and it runs the conversations the master starts on it, with this
// machine's own Claude Code login, in its own sessions (every gate on: the push gate, folder trust, permissions asked
// of the Overseer). It dials the master's link (server/helpers.ts, TLS with the seat's key: server/seatLink.ts) on the
// network or through `ssh -N -L…` (kept alive, redialed after sleep or a cut), advertises the GitHub repos it has a
// clone of (rooms are matched by repo), its plan usage and free memory, and sends back each conversation's state, log
// and questions. Frames that must not be lost wait for the master's ack and are resent after a cut. The game's room
// tools of the master's conversations (send_to_room, schedule_message...) run on the master (tool proxies).
import os from 'node:os';
import path from 'node:path';
import { spawn, execFile, type ChildProcess } from 'node:child_process';
import { readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { Duplex } from 'node:stream';
import type { EventEmitter } from 'node:events';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import type { McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk';
import { FrameLink, Inbox, Outbox, Redial, MAX_FRAME, type Frame } from './linkFrames.ts';
import { dialSeat } from './seatLink.ts';
import { PageRelay, Pieces, pieceFrames, type PageSocket } from './seatRelay.ts';
import { clockOffset, type Change } from './seatBackup.ts';
import type { WorkerSync } from './seatDocs.ts';
import type { SeatCopies } from './seatCopies.ts';
import { readSecret, saveSecret } from './integrations/keychain.ts';
import { seatKeyAccount } from './seatConnect.ts';
import { SeatCache, movedList, reasonOf, taskWorktreeHere, wentOn, type Moved } from './seatSplit.ts';
export { taskWorktreeHere };
import { FROM_MASTER, HELPER_PORT, MASTER_RATES, SESSION_OPS, machineName, sshLine, type DownReason, type HelperRepo, type SessionOp, type WorkerStatus } from '../shared/helpers.ts';
import type { Attachment, LogInput, MessageOrigin, SessionSummary, WorkOptions } from '../shared/protocol.ts';
import type { PlanLimits } from '../shared/planLimits.ts';
import type { Annotations } from '../shared/questions.ts';
import { githubRepoOf, taskKey, worktreeTask } from '../shared/tasks.ts';
import { slashPath } from '../shared/paths.ts';
import { t } from '../shared/language.ts';
import type { ToolKind } from './helpers.ts';

/** What the helper uses of its session list (server/sessions.ts: Sessions) */
export interface HelperSessions extends EventEmitter {
  start(roomId: string, cwd: string, prompt: string, o: WorkOptions, attachments?: Attachment[], id?: string): Promise<SessionSummary>;
  send(id: string, text: string, attachments?: Attachment[], origin?: MessageOrigin): unknown;
  deliver(id: string, text: string, origin?: MessageOrigin): unknown;
  respond(id: string, requestId: string, decision: 'si' | 'always' | 'no', message?: string, responses?: Record<string, string>, annotations?: Annotations): unknown;
  interrupt(id: string): Promise<unknown>;
  close(id: string): unknown;
  closeAndStop(id: string): Promise<unknown>;
  markRead(id: string): unknown;
  mode(id: string, mode: string): Promise<unknown>;
  model(id: string, model: string): Promise<unknown>;
  effort(id: string, effort: string): Promise<unknown>;
  withdraw(id: string, messageId: string): Promise<unknown>;
  sendNow(id: string, messageId: string): Promise<unknown>;
  page(id: string, limit: number, before?: { id: string; ts: number }): Promise<{ entries: LogInput[]; more: boolean }>;
  find(id: string, query: string): Promise<unknown>;
  list(): SessionSummary[];
}

export interface HelperLinkOptions {
  name: string;
  sessions: HelperSessions;
  repos(): HelperRepo[];
  usage(): PlanLimits | undefined;
  connect(): Duplex;
  log?(text: string): void;
  // the master removed this helper (its key no longer opens the link)
  onBye?(): void;
  onUp?(master: string): void;
  // the master went away: it said why (closed, restarting), or it just stopped answering
  onDown?(reason: DownReason): void;
  // split mode (server/seatSplit.ts): the master's conversations as it sends them; what this shelter continued of them
  // while split (told in the hello); what the master continued of this one's meanwhile (in its welcome)
  onRoster?(list: unknown): void;
  moved?(): Moved[];
  onWelcome?(taken: Moved[]): void;
  // the conversations the master owns here, kept across a restart of this shelter (SeatCache)
  owned?: { load(): string[]; save(ids: string[]): void };
  // the shared state (server/seatDocs.ts): the backup of the master's, this shelter's stores kept equal to it, the journal
  sync?: WorkerSync;
  // copies of conversations (server/seatCopies.ts): what it runs goes to the master, and it keeps the shelter's
  copies?: SeatCopies;
  onRejoined?(r: { applied: number; overridden: number; both: number }): void;
  statusMs?: number; retryMs?: number; maxRetryMs?: number; pingMs?: number; deadMs?: number;
}

// the conversations a hello names (36-character ids: well inside a frame)
const HELLO_IDS = 500;
// a frame must fit in MAX_FRAME: long strings are cut (from 16 000 characters down), never the frame
const ROOM = MAX_FRAME - 2048;
export function fit<T>(x: T): T {
  // bytes, as the link counts them (an accented or CJK text is up to three times its length)
  const size = (v: unknown) => Buffer.byteLength(JSON.stringify(v));
  if (size(x) < ROOM) return x;
  for (const n of [16_000, 4000, 1000, 200]) {
    const cut = (v: unknown): unknown => typeof v === 'string' ? (v.length > n ? v.slice(0, n) + '…' : v) : Array.isArray(v) ? v.map(cut) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, w]) => [k, cut(w)])) : v;
    const y = cut(x) as T;
    if (size(y) < ROOM) return y;
  }
  return x;
}

/** The helper's end of the link: its conversations out, the master's actions in */
export class HelperLink {
  private outbox = new Outbox();
  private inbox = new Inbox();
  private link?: FrameLink;
  private up = false;
  private dial: Redial;
  private requests = new Map<string, { ok: (v: any) => void; ko: (e: Error) => void; timer: NodeJS.Timeout }>();
  private waiters: (() => void)[] = [];
  private texts = new Map<string, string>();
  // the conversations the master started here: their room tools are the master's (toolProxy)
  private owned = new Set<string>();
  private textTimer?: NodeJS.Timeout;
  private ackTimer?: NodeJS.Timeout;
  private statusTimer?: NodeJS.Timeout;
  private stopped = true;
  // why the master is going away, if it said so before the link dropped
  private downReason?: DownReason;
  // this shelter's pages, showing the master's while joined (server/seatRelay.ts)
  private pages = new PageRelay(frames => { if (this.up) for (const f of frames) this.link?.write(f); });
  // the shared state's pieces, and when the hello went (the clock offset is measured from it)
  private syncPieces = new Pieces();
  private helloAt = 0;
  master?: string;
  // this worker's seat id (startWorker): the owner of the copies it sends
  seatId = '';
  // split mode: the master's conversations as last seen, and what was continued here (startWorker)
  seat?: SeatCache;
  // set after construction by startWorker (the tunnel it stops is made later); else the options' onBye
  onBye?: () => void;
  /** Stops the link and its tunnel for good (leaving the master) */
  quit = () => this.stop();

  // only the master's conversations cross, never this shelter's own (its Overseer's work stays here): state, only the
  // newest matters and each hello carries all of them, so sent while up and never queued; the rest is reliable.
  // Attached while started, so a link that stopped (left, removed) leaves the shared session list alone
  private listeners: [string, (...a: any[]) => void][] = [
    ['session', (r: SessionSummary) => { if (this.up && this.owned.has(r.id)) this.link?.write({ t: 'session', s: fit(r) }); }],
    ['entries', (id: string, entries: LogInput[]) => { if (this.owned.has(id)) for (const e of entries) this.reliable({ t: 'entries', id, entries: [fit(e)] }); }],
    ['text', (id: string, delta: string) => { if (this.owned.has(id)) this.text(id, delta); }],
    ['commands', (id: string, commands: unknown) => { if (this.owned.has(id)) this.reliable({ t: 'commands', id, commands: fit(commands) }); }],
    ['removed', (id: string) => { if (this.owned.has(id)) { this.reliable({ t: 'removed', id }); this.disown(id); } }],
  ];

  constructor(private o: HelperLinkOptions) {
    this.dial = new Redial({ connect: o.connect, onSocket: s => this.socket(s), retryMs: o.retryMs, maxRetryMs: o.maxRetryMs });
    for (const id of o.owned?.load() ?? []) this.owned.add(id);
  }
  private own(id: string) { if (this.owned.has(id)) return; this.owned.add(id); this.o.owned?.save([...this.owned]); }
  private disown(id: string) { if (this.owned.delete(id)) this.o.owned?.save([...this.owned]); }
  /** The master's conversations here, as they are now */
  private mine() { return this.o.sessions.list().filter(s => this.owned.has(s.id)).slice(-HELLO_IDS); }

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    for (const [ev, f] of this.listeners) this.o.sessions.on(ev, f);
    this.dial.start();
    this.statusTimer = setInterval(() => { if (this.up) this.link?.write({ t: 'status', ...this.status() }); }, this.o.statusMs ?? 60_000);
    this.statusTimer.unref();
  }
  stop() {
    if (!this.stopped) for (const [ev, f] of this.listeners) this.o.sessions.off(ev, f);
    this.stopped = true;
    this.dial.stop();
    clearInterval(this.statusTimer); clearTimeout(this.textTimer); clearTimeout(this.ackTimer);
    this.link?.close();
    this.pages.closeAll();
    for (const r of this.requests.values()) { clearTimeout(r.timer); r.ko(new Error('stopped')); }
    this.requests.clear();
  }
  get connected() { return this.up; }
  /** The copies switch changed here: the link is cut and redials, so both sides agree from the next hello */
  relink() { this.link?.close(); }
  /** The GitHub repos with a clone on this computer (by their origin), as the master's rooms are matched to them */
  clones() { return this.o.repos(); }
  owns(sessionId: string) { return this.owned.has(sessionId); }
  /** This shelter's pages showing the master's now */
  get pageCount() { return this.pages.size; }
  /** One of this shelter's pages, shown the master's shelter: false while not joined (it stays on this one) */
  relay(ws: PageSocket): boolean { if (!this.up) return false; this.pages.add(ws); return true; }

  private status() { return { repos: this.o.repos(), usage: this.o.usage(), memory: { free: os.freemem(), total: os.totalmem() }, platform: process.platform }; }

  private socket(s: Duplex) {
    const link: FrameLink = new FrameLink(s, {
      types: FROM_MASTER, rates: MASTER_RATES, log: this.o.log, pingMs: this.o.pingMs, deadMs: this.o.deadMs,
      onFrame: f => this.frame(link, f),
      onClose: () => {
        if (this.link !== link) return;
        const was = this.up, reason = this.downReason ?? 'unreachable';
        this.link = undefined; this.up = false; this.downReason = undefined;
        this.o.copies?.down('');
        this.pages.closeAll();
        if (was) { this.o.log?.(`helper: the master is away (${reason})`); this.o.onDown?.(reason); }
      },
    });
    this.link = link; this.up = false;
    this.helloAt = Date.now();
    link.write({ t: 'hello', name: this.o.name, epoch: this.outbox.epoch, seen: { epoch: this.inbox.epoch, n: this.inbox.seen }, ...this.status(), ids: this.mine().map(s => s.id), moved: this.o.moved?.() ?? [], ...this.o.sync ? { backup: this.o.sync.hello() } : {}, ...this.o.copies ? { copies: this.o.copies.on } : {} });
  }

  private frame(link: FrameLink, f: Frame) {
    if (this.link !== link) return;
    if (f.t === 'welcome') {
      this.inbox.meet(f.epoch);
      this.master = machineName(f.master, 'Master');
      // what the master hasn't seen of ours
      for (const x of this.outbox.since(Number(f.seen) || 0)) link.write(x);
      // its conversations as they are now, one frame each (the hello only names them, so it never outgrows a frame)
      // what each side continued of the other's while split: ours are the master's to drive now, its are closed here
      for (const m of this.o.moved?.() ?? []) this.own(m.to);
      const taken = movedList(f.taken);
      for (const m of taken) this.disown(m.from);
      this.o.onWelcome?.(taken);
      // what this shelter wrote while split, replayed on the master (its catch-up follows); the clock offset from the hello
      const sync = this.o.sync;
      if (sync?.journal.entries.length) {
        sync.journal.poll();
        const offset = Number.isFinite(Number(f.now)) ? clockOffset(this.helloAt, Number(f.now), Date.now()) : 0;
        const frames = pieceFrames('journal', 'journal', JSON.stringify({ since: sync.journal.since, offset, entries: sync.journal.entries }));
        if (frames.length) for (const x of frames) link.write(x);
        else { this.o.log?.('worker: the journal is too big to send; it is dropped'); link.write({ t: 'journal', cid: 'journal', d: JSON.stringify({ entries: [] }) }); }
      }
      for (const s of this.mine()) link.write({ t: 'session', s: fit(s) });
      this.up = true; this.dial.up();
      this.o.copies?.up('', link, f.copies !== false);
      for (const w of this.waiters.splice(0)) w();
      this.o.log?.(`helper: connected to ${this.master}`);
      this.o.onUp?.(this.master);
      return;
    }
    if (!this.up) return;
    if (f.t === 'bye') { this.o.log?.('helper: removed by the master'); this.stop(); (this.onBye ?? this.o.onBye)?.(); return; }
    if (f.t === 'ack') return void this.outbox.ack(Number(f.seen) || 0);
    if (f.t === 'cli') return void this.pages.frame(f);
    if (f.t === 'down') { this.downReason = reasonOf(f.reason); return; }
    if (f.t === 'roster') return void this.o.onRoster?.(f.list);
    if (f.t === 'change' || f.t === 'snapshot' || f.t === 'fresh' || f.t === 'rejoined') return void this.shared(link, f);
    if (f.t === 'copyOffer' || f.t === 'copyAck' || f.t === 'copyData') return void this.o.copies?.frame('', f, x => link.write(x));
    if (!this.inbox.accept(f)) return;
    if (typeof f.seq === 'number') this.ackSoon();
    if (f.t === 'op') return void this.op(f).catch(e => this.o.log?.(`helper op ${String(f.op)}: ${(e as Error).message}`));
    if (f.t === 'req') return void this.answer(link, f);
    if (f.t === 'res') {
      const r = this.requests.get(String(f.rid));
      if (!r) return;
      clearTimeout(r.timer); this.requests.delete(String(f.rid));
      if (typeof f.error === 'string') r.ko(new Error(f.error)); else r.ok(f.data);
    }
  }

  // the master's state into the backup (server/seatDocs.ts); a gap or a backup of another shelter asks again
  private shared(link: FrameLink, f: Frame) {
    const sync = this.o.sync;
    if (!sync) return;
    const resync = () => link.write({ t: 'resync', sseq: sync.backup.sseq, shelter: sync.backup.shelter });
    if (f.t === 'fresh') {
      if (f.shelter !== sync.backup.shelter || Number(f.sseq) > sync.backup.sseq) resync(); else sync.backup.confirm(Number(f.sseq), Date.now());
      return;
    }
    if (f.t === 'rejoined') { sync.rejoined(); this.o.onRejoined?.({ applied: Number(f.applied) || 0, overridden: Number(f.overridden) || 0, both: Number(f.both) || 0 }); return; }
    const text = this.syncPieces.take({ ...f, cid: f.t });
    if (text === undefined) return;
    try {
      const v = JSON.parse(text);
      if (f.t === 'snapshot') { if (v && typeof v.shelter === 'string' && Number.isFinite(v.sseq) && v.docs && typeof v.docs === 'object') sync.snapshot(v); }
      else if (Array.isArray(v) && !sync.changes(v as Change[])) resync();
    } catch (e) { this.o.log?.(`worker: the master's state: ${(e as Error).message}`); resync(); }
  }

  private ackSoon() {
    if (this.ackTimer) return;
    this.ackTimer = setTimeout(() => { this.ackTimer = undefined; this.link?.write({ t: 'ack', seen: this.inbox.seen }); }, 300);
    this.ackTimer.unref();
  }

  private reliable(f: Frame) { const x = this.outbox.push(f); if (this.up) this.link?.write(x); }
  /** This shelter as a worker, for its own screen: joined, or split with the master's conversations waiting there */
  workerStatus(): WorkerStatus | undefined { const s = this.seat?.status(this.up, this.master); return s && this.o.sync ? { ...s, backupAt: this.o.sync.backup.freshness } : s; }
  /** This shelter is closing or restarting: the master shows it so, not as unreachable */
  down(reason: 'closed' | 'restarting') { if (this.up) this.link?.write({ t: 'down', reason }); }
  /** A notice for the master's Overseer (this machine's reaper, its memory): kept until it is back */
  notice(level: 'info' | 'warning', text: string) { this.reliable({ t: 'notice', level, text: text.slice(0, 2000) }); }

  // partial text, at most ten frames a second per conversation; lost in a cut (the entry that follows has it all)
  private text(id: string, delta: string) {
    if (!this.up) return;
    this.texts.set(id, (this.texts.get(id) ?? '') + delta);
    if (this.textTimer) return;
    this.textTimer = setTimeout(() => {
      this.textTimer = undefined;
      for (const [k, v] of this.texts) this.link?.write(fit({ t: 'text', id: k, delta: v }));
      this.texts.clear();
    }, 100);
    this.textTimer.unref();
  }

  // ---------------------------------------------------------------- the master's actions
  private async op(f: Frame) {
    const op = f.op as SessionOp, id = String(f.id ?? ''), a = (f.args && typeof f.args === 'object' ? f.args : {}) as Record<string, any>;
    if (!SESSION_OPS.includes(op)) return;
    const s = this.o.sessions;
    if (!this.owned.has(id) || !s.list().some(x => x.id === id)) return;
    const origin = originOf(a.origin);
    switch (op) {
      case 'send': s.send(id, String(a.text ?? ''), [], origin ?? { kind: 'overseer' }); break;
      case 'deliver': s.deliver(id, String(a.text ?? ''), origin ?? { kind: 'game' }); break;
      case 'respond': s.respond(id, String(a.requestId), a.decision === 'si' || a.decision === 'always' ? a.decision : 'no', typeof a.message === 'string' ? a.message : undefined, a.responses && typeof a.responses === 'object' ? a.responses : undefined, a.annotations && typeof a.annotations === 'object' ? a.annotations : undefined); break;
      case 'interrupt': await s.interrupt(id); break;
      case 'close': if (a.stop) await s.closeAndStop(id); else s.close(id); break;
      case 'read': s.markRead(id); break;
      case 'mode': await s.mode(id, String(a.value ?? '')); break;
      case 'model': await s.model(id, String(a.value ?? '')); break;
      case 'effort': await s.effort(id, String(a.value ?? '')); break;
    }
  }

  private async answer(link: FrameLink, f: Frame) {
    const a = (f.args && typeof f.args === 'object' ? f.args : {}) as Record<string, any>;
    const reply = (x: Record<string, unknown>) => link.write({ t: 'res', rid: f.rid, ...x });
    try {
      const s = this.o.sessions;
      // a request about a conversation: only the master's own here
      if (f.op !== 'start' && !this.owned.has(String(a.id))) throw new Error(t('server.unknownSession'));
      switch (f.op) {
        case 'start': return reply({ data: fit(await this.startHere(a)) });
        case 'page': {
          const p = await s.page(String(a.id), Math.min(1000, Number(a.limit) || 100), a.before && typeof a.before === 'object' ? { id: String(a.before.id), ts: Number(a.before.ts) } : undefined);
          // a page that doesn't fit in a frame keeps its newest entries; the rest come with the next page
          let entries = p.entries, more = p.more;
          while (entries.length > 1 && JSON.stringify(entries).length > MAX_FRAME / 2) { entries = entries.slice(Math.ceil(entries.length / 2)); more = true; }
          return reply({ data: fit({ entries, more }) });
        }
        case 'find': return reply({ data: fit(await s.find(String(a.id), String(a.query ?? ''))) });
        case 'withdraw': return reply({ data: await s.withdraw(String(a.id), String(a.messageId)) });
        case 'sendNow': return reply({ data: await s.sendNow(String(a.id), String(a.messageId)) });
      }
      reply({ error: 'unknown request' });
    } catch (e) { reply({ error: (e as Error).message }); }
  }

  private async startHere(a: Record<string, any>): Promise<SessionSummary> {
    // the same start again (the master lost the answer in a cut): the conversation it already started
    const had = this.o.sessions.list().find(s => s.id === String(a.id));
    if (had) { if (!this.owned.has(had.id)) throw new Error(t('server.unknownSession')); return had; }
    const repo = String(a.repo ?? '').toLowerCase();
    const clone = this.o.repos().find(r => r.repo.toLowerCase() === repo);
    if (!clone) throw new Error(t('helpers.noClone', { name: this.o.name, repo: a.repo }));
    const o = (a.options && typeof a.options === 'object' ? a.options : {}) as WorkOptions;
    // only what a helper's conversation may choose: its own folder is the clone (or the task's worktree it creates there)
    const options: WorkOptions = {
      ...typeof o.model === 'string' ? { model: o.model } : {}, ...typeof o.effort === 'string' ? { effort: o.effort } : {},
      ...typeof o.permissions === 'string' ? { permissions: o.permissions } : {},
      ...typeof o.worktree === 'string' && /^[\w.-]{1,80}$/.test(o.worktree) ? { worktree: o.worktree } : { worktree: o.worktree === true },
      ...typeof o.resume === 'string' ? { resume: o.resume } : {},
    };
    // the task's worktree here, if it has one already: it carries on there instead of in a new one
    const key = typeof options.worktree === 'string' ? taskKey(worktreeTask({ path: options.worktree })) : undefined;
    const there = key ? taskWorktreeHere(clone.path, key) : undefined;
    if (there) { options.cwd = there; delete options.worktree; }
    this.own(String(a.id));
    return this.o.sessions.start(String(a.roomId), clone.path, String(a.prompt ?? ''), options, [], String(a.id));
  }

  // ---------------------------------------------------------------- the room tools, run on the master
  whenUp(ms: number): Promise<boolean> {
    if (this.up) return Promise.resolve(true);
    return new Promise(ok => { const timer = setTimeout(() => ok(false), ms); timer.unref(); this.waiters.push(() => { clearTimeout(timer); ok(true); }); });
  }
  async request<T>(op: string, args: Record<string, unknown>, waitMs = 60_000): Promise<T> {
    if (!(await this.whenUp(waitMs))) throw new Error(t('helpers.masterAway'));
    const rid = Math.random().toString(36).slice(2) + Date.now().toString(36);
    return new Promise<T>((ok, ko) => {
      const timer = setTimeout(() => { this.requests.delete(rid); ko(new Error(t('helpers.masterAway'))); }, 60_000);
      timer.unref();
      this.requests.set(rid, { ok, ko, timer });
      if (!this.link?.write(fit({ t: 'req', rid, op, args }))) { clearTimeout(timer); this.requests.delete(rid); ko(new Error(t('helpers.masterAway'))); }
    });
  }

  /** One of the game's tool servers for a conversation here: the same names, listed and run by the master */
  toolProxy(kind: ToolKind, name: string, sid: string, inWorktree: boolean): McpSdkServerConfigWithInstance {
    const mcp = new McpServer({ name, version: '1.0.0' }, { capabilities: { tools: {} } });
    const args = { kind, sid, inWorktree };
    mcp.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: await this.request<any[]>('tools', args, 20_000).catch(() => []) }));
    mcp.server.setRequestHandler(CallToolRequestSchema, async req => {
      try { return await this.request<any>('call', { ...args, name: req.params.name, args: req.params.arguments ?? {} }); }
      catch (e) { return { content: [{ type: 'text', text: (e as Error).message }], isError: true }; }
    });
    return { type: 'sdk', name, instance: mcp } as McpSdkServerConfigWithInstance;
  }
}

const originOf = (v: any): MessageOrigin | undefined => (v && typeof v === 'object' && typeof v.kind === 'string' ? v as MessageOrigin : undefined);

// ---------------------------------------------------------------- the clones on this machine
/** The GitHub repos with a clone under the root (one or two levels down), by their `origin` */
export async function scanRepos(root: string): Promise<HelperRepo[]> {
  const dirs: string[] = [];
  const walk = (d: string, depth: number) => {
    let names: string[] = [];
    try { names = readdirSync(d); } catch { return; }
    if (names.includes('.git')) { dirs.push(d); return; }
    if (depth <= 0) return;
    for (const n of names) if (!n.startsWith('.') && n !== 'node_modules') { const p = path.join(d, n); try { if (readdirSync(p)) walk(p, depth - 1); } catch { /* a file */ } }
  };
  walk(root, 2);
  const out: HelperRepo[] = [];
  await Promise.all(dirs.map(d => new Promise<void>(ok => execFile('git', ['-C', d, 'remote', 'get-url', 'origin'], { timeout: 8000, windowsHide: true }, (err, stdout) => {
    const repo = !err ? githubRepoOf(String(stdout)) : undefined;
    if (repo) out.push({ repo, path: slashPath(d) });
    ok();
  }))));
  // one folder per repo: the shortest path (the main clone, not a copy further down)
  const byRepo = new Map<string, HelperRepo>();
  for (const r of out.sort((a, b) => a.path.length - b.path.length)) if (!byRepo.has(r.repo.toLowerCase())) byRepo.set(r.repo.toLowerCase(), r);
  return [...byRepo.values()];
}

// ---------------------------------------------------------------- the SSH forward
/** Keeps `ssh -N -L…` to the master running: started again with backoff when it ends (sleep, a network cut) */
export class SshTunnel {
  private child?: ChildProcess;
  private n = 0;
  private timer?: NodeJS.Timeout;
  private stopped = true;
  lastError = '';
  constructor(private args: string[], private o: { bin?: string; log?(text: string): void; onStart?(): void } = {}) {}
  start() { if (!this.stopped) return; this.stopped = false; this.run(); }
  stop() { this.stopped = true; clearTimeout(this.timer); this.child?.kill(); this.child = undefined; }
  private run() {
    if (this.stopped) return;
    const started = Date.now();
    const c = spawn(this.o.bin ?? 'ssh', this.args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    this.child = c;
    let err = '';
    c.stderr?.on('data', d => { err = (err + d.toString()).slice(-2000); });
    c.on('error', e => { err = e.message; });
    c.on('spawn', () => this.o.onStart?.());
    c.on('close', code => {
      if (this.child === c) this.child = undefined;
      if (this.stopped) return;
      this.lastError = err.trim().split('\n').slice(-3).join(' / ');
      this.o.log?.(`helper: ssh ended (${code})${this.lastError ? ': ' + this.lastError : ''}`);
      // a forward that lived a while starts the backoff again
      if (Date.now() - started > 60_000) this.n = 0;
      const ms = Math.min(60_000, 2000 * 2 ** this.n); this.n = Math.min(this.n + 1, 8);
      this.timer = setTimeout(() => this.run(), ms); this.timer.unref();
    });
  }
}

// ---------------------------------------------------------------- helper mode
export interface HelperConfig {
  // the master's SSH target (user@its Tailscale address, or an ~/.ssh/config Host)
  master?: string;
  sshPort?: number;
  // the SSH key to use (else ssh's own defaults)
  key?: string;
  // the seat's id and pre-shared key from pairing (server/seatPairing.ts), the link's only credential
  seat: string;
  psk: string;
  // where the master's link listener is: its address on the local network, or 127.0.0.1 through the SSH forward
  host: string;
  name: string;
  reposRoot: string;
  // the memory threshold for its reaper's notice, in MB (shared/runningThings.ts)
  memoryThreshold?: number;
  // the master's seat link port (through SSH, the forward's local end)
  linkPort: number;
  // the master's own link port (through SSH, where the forward goes there)
  masterPort: number;
}

/** From DATOS/helper.json and the environment (SHELTER_MASTER, SHELTER_SEAT_PSK...): the environment wins */
export function helperConfig(data: string, env = process.env): HelperConfig {
  let f: Record<string, any> = {};
  try { f = JSON.parse(readFileSync(path.join(data, 'helper.json'), 'utf8')); } catch { /* none */ }
  const num = (v: unknown, d: number) => { const n = Number(v); return Number.isInteger(n) && n > 0 && n < 65536 ? n : d; };
  const master = env.SHELTER_MASTER ?? f.master;
  return {
    master, sshPort: env.SHELTER_MASTER_SSH_PORT || f.sshPort ? num(env.SHELTER_MASTER_SSH_PORT ?? f.sshPort, 22) : undefined,
    key: env.SHELTER_HELPER_KEY ?? f.key,
    seat: String(env.SHELTER_SEAT_ID ?? f.seat ?? '').trim(), psk: String(env.SHELTER_SEAT_PSK ?? f.psk ?? '').trim(),
    // through SSH the forward's local end; else the master's address on the network
    host: master ? '127.0.0.1' : String(env.SHELTER_MASTER_HOST ?? f.host ?? '127.0.0.1'),
    name: machineName(env.SHELTER_HELPER_NAME ?? f.name ?? os.hostname()),
    reposRoot: path.resolve(String(env.SHELTER_HELPER_REPOS ?? f.reposRoot ?? path.join(os.homedir(), 'repos')).replace(/^~(?=$|[\\/])/, os.homedir())),
    memoryThreshold: Number.isFinite(Number(f.memoryThreshold)) ? Number(f.memoryThreshold) : undefined,
    linkPort: num(env.SHELTER_HELPER_LINK_PORT ?? f.linkPort, HELPER_PORT),
    masterPort: num(env.SHELTER_MASTER_LINK_PORT ?? f.masterPort ?? f.linkPort, HELPER_PORT),
  };
}

/** The ssh arguments for this helper's forwards */
export function tunnelArgs(c: HelperConfig): string[] {
  const args = sshLine(c.master!, { key: c.key, linkPort: c.linkPort, masterPort: c.masterPort });
  return c.sshPort ? ['-p', String(c.sshPort), ...args] : args;
}

/** A shelter that is a worker (server/main.ts, with DATOS/helper.json or SHELTER_SEAT_ID): the link to its master over
 *  this shelter's own sessions, its clones scanned for the master's rooms, and the SSH tunnel if it goes through one.
 *  Undefined without a seat. The rest (its reaper, its memory threshold, its trusted folders, its page) is the shelter's */
export function startWorker(o: { data: string; sessions: HelperSessions; reposRoot(): string; usage(): PlanLimits | undefined; log(text: string): void; notice?(level: 'info' | 'warning', text: string): void; onChange?(): void; onRemoved?(): void; keyRetryMs?: number; sync?: WorkerSync; copies?: SeatCopies; onRejoined?(r: { applied: number; overridden: number; both: number }): void }): HelperLink | undefined {
  const c = helperConfig(o.data);
  delete process.env.SHELTER_SEAT_PSK;   // nothing it launches inherits it
  if (!c.seat && !c.psk) return undefined;
  if (!/^[0-9a-f]{12}$/.test(c.seat) || (c.psk && !/^[0-9a-f]{64}$/.test(c.psk))) { o.log(t('helpers.noToken')); return undefined; }
  // its key: the keychain's (DPAPI on Windows); one given by SHELTER_SEAT_PSK, or still in helper.json from before (moved
  // to the keychain and out of the file)
  let psk = c.psk, gone = false;
  const key = (async () => {
    const file = path.join(o.data, 'helper.json');
    let j: Record<string, unknown> = {};
    try { j = JSON.parse(readFileSync(file, 'utf8')); } catch { /* none */ }
    // (if the keychain can't take it now, it stays in the file and is moved at the next start)
    if (typeof j.psk === 'string' && j.psk === psk) {
      try {
        await saveSecret(seatKeyAccount(c.seat), psk);
        delete j.psk;
        writeFileSync(file + '.tmp', JSON.stringify(j, null, 2), { mode: 0o600 }); renameSync(file + '.tmp', file);
      } catch (e) { o.log(`worker: the keychain: ${(e as Error).message}`); }
    }
    // a keychain that fails (locked, DPAPI busy) is tried again, never taken as «no key»
    for (let wait = o.keyRetryMs ?? 5000; !psk && !gone; wait = Math.min(wait * 2, 60_000)) {
      try { psk = (await readSecret(seatKeyAccount(c.seat))) ?? ''; if (!psk) break; }
      catch (e) { o.log(`worker: the keychain: ${(e as Error).message}; trying again`); await new Promise(r => setTimeout(r, wait).unref()); }
    }
    if (gone) return false;
    if (!/^[0-9a-f]{64}$/.test(psk)) { o.log(t('helpers.noToken')); return false; }
    return true;
  })().catch(e => { o.log(`worker: ${(e as Error).message}`); return false; });
  // its clones: under the root DATOS/helper.json or SHELTER_HELPER_REPOS name, else under this shelter's own repos root
  let named = !!process.env.SHELTER_HELPER_REPOS;
  try { named ||= !!JSON.parse(readFileSync(path.join(o.data, 'helper.json'), 'utf8')).reposRoot; } catch { /* none */ }
  const root = () => (named ? c.reposRoot : o.reposRoot());
  let repos: HelperRepo[] = [];
  const rescan = async () => { repos = await scanRepos(root()).catch(() => repos); };
  // the first scan before dialing, so the hello already names its clones
  const scanned = Promise.all([rescan().catch(() => {}), key]).then(([, ok]) => { if (!ok) throw new Error('no key'); });
  scanned.catch(() => {});
  setInterval(() => { rescan().catch(() => {}); }, 120_000).unref();
  const seat = new SeatCache(path.join(o.data, 'seat-cache.json'));
  const link: HelperLink = new HelperLink({
    name: c.name, sessions: o.sessions, repos: () => repos, usage: o.usage, connect: () => dialSeat({ host: c.host, port: c.linkPort, seat: c.seat, psk })(), log: o.log,
    onRoster: list => { seat.roster(list); o.onChange?.(); },
    onUp: master => { seat.joined(master); o.onChange?.(); },
    // split: this shelter carries on alone; its pages reopen on it, so the notice waits for them a moment
    sync: o.sync, copies: o.copies, onRejoined: o.onRejoined,
    onDown: reason => { seat.split(reason); o.sync?.split(); o.onChange?.(); setTimeout(() => o.notice?.('warning', t('seats.split', { name: link.master ?? '?', why: t(`seats.why.${reason}`) })), 3000).unref(); },
    moved: () => seat.pending,
    owned: { load: () => seat.owned, save: ids => seat.setOwned(ids) },
    onWelcome: taken => { seat.told(); void closeTaken(o.sessions, taken, link, o.notice); },
  });
  link.seat = seat;
  link.seatId = c.seat;
  // removed by the master: the link stops, and so does the tunnel (it would only redial a revoked key)
  let tunnel: SshTunnel | undefined;
  link.onBye = () => { tunnel?.stop(); o.log(t('helpers.removedHere')); o.onRemoved?.(); };
  link.quit = () => { gone = true; tunnel?.stop(); link.stop(); };
  if (c.master) {
    tunnel = new SshTunnel(tunnelArgs(c), { log: o.log, onStart: () => setTimeout(() => { void scanned.then(() => link.start(), () => {}); }, 1500) });
    tunnel.start();
  } else void scanned.then(() => link.start(), () => {});   // the master on the network, or a forward made by hand
  o.log(`worker: ${c.name}, repos under ${root()}, ${c.master ? `master ${c.master} through ssh` : `link on ${c.host}:${c.linkPort}`}`);
  return link;
}

/** What the master continued of this worker's conversations while split: closed here, unless one also went on here
 *  after the move (then both stay, and both Overseers are told) */
export async function closeTaken(sessions: HelperSessions, taken: Moved[], link: { notice(level: 'info' | 'warning', text: string): void; master?: string }, notice?: (level: 'info' | 'warning', text: string) => void) {
  for (const m of taken) {
    const s = sessions.list().find(x => x.id === m.from);
    if (!s || s.state === 'closed') continue;
    if (wentOn(s.updated, m.seen)) {
      const text = t('seats.conflict', { title: s.title, other: link.master ?? '?' });
      notice?.('warning', text); link.notice('warning', text);
    } else await Promise.resolve(sessions.closeAndStop(m.from)).catch(() => {});
  }
}
