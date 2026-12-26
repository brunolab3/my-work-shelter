// A helper machine (plans/2026-12-25-shelter-link.md, phase 2): the same game server started with SHELTER_MODE=helper.
// It serves no UI and has no rooms of its own: its window is the master's (the SSH forward of 3778), and it runs the
// conversations the master starts on it, with this machine's own Claude Code login, through the same server/sessions.ts
// (every gate on: the push gate, folder trust, permissions asked of the Overseer in the master's UI). It dials the
// master's helper link (server/helpers.ts) through `ssh -N -L…` (kept alive, redialed after sleep or a cut), advertises
// the GitHub repos it has a clone of (rooms are matched by repo), its plan usage and free memory, and sends back each
// conversation's state, log and questions. Frames that must not be lost wait for the master's ack and are resent after
// a cut. The game's room tools of its conversations (send_to_room, schedule_message...) run on the master (tool proxies).
import os from 'node:os';
import path from 'node:path';
import { spawn, execFile, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import type { Duplex } from 'node:stream';
import type { EventEmitter } from 'node:events';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import type { McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk';
import { FrameLink, Inbox, Outbox, Redial, MAX_FRAME, type Frame } from './linkFrames.ts';
import { dialSeat } from './seatLink.ts';
import { FROM_MASTER, HELPER_PORT, MASTER_RATES, SESSION_OPS, machineName, sshLine, type HelperRepo, type SessionOp } from '../shared/helpers.ts';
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
  onDown?(): void;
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
  private textTimer?: NodeJS.Timeout;
  private ackTimer?: NodeJS.Timeout;
  private statusTimer?: NodeJS.Timeout;
  private stopped = true;
  master?: string;
  // set after construction by runHelper (the tunnel it stops is made later); else the options' onBye
  onBye?: () => void;

  constructor(private o: HelperLinkOptions) {
    this.dial = new Redial({ connect: o.connect, onSocket: s => this.socket(s), retryMs: o.retryMs, maxRetryMs: o.maxRetryMs });
    const s = o.sessions;
    // state: only the newest matters, and each hello carries all of them: sent while up, never queued
    s.on('session', (r: SessionSummary) => { if (this.up) this.link?.write({ t: 'session', s: fit(r) }); });
    s.on('entries', (id: string, entries: LogInput[]) => { for (const e of entries) this.reliable({ t: 'entries', id, entries: [fit(e)] }); });
    s.on('text', (id: string, delta: string) => this.text(id, delta));
    s.on('commands', (id: string, commands: unknown) => this.reliable({ t: 'commands', id, commands: fit(commands) }));
    s.on('removed', (id: string) => this.reliable({ t: 'removed', id }));
  }

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    this.dial.start();
    this.statusTimer = setInterval(() => { if (this.up) this.link?.write({ t: 'status', ...this.status() }); }, this.o.statusMs ?? 60_000);
    this.statusTimer.unref();
  }
  stop() {
    this.stopped = true;
    this.dial.stop();
    clearInterval(this.statusTimer); clearTimeout(this.textTimer); clearTimeout(this.ackTimer);
    this.link?.close();
    for (const r of this.requests.values()) { clearTimeout(r.timer); r.ko(new Error('stopped')); }
    this.requests.clear();
  }
  get connected() { return this.up; }

  private status() { return { repos: this.o.repos(), usage: this.o.usage(), memory: { free: os.freemem(), total: os.totalmem() } }; }

  private socket(s: Duplex) {
    const link: FrameLink = new FrameLink(s, {
      types: FROM_MASTER, rates: MASTER_RATES, log: this.o.log, pingMs: this.o.pingMs, deadMs: this.o.deadMs,
      onFrame: f => this.frame(link, f),
      onClose: () => {
        if (this.link !== link) return;
        const was = this.up;
        this.link = undefined; this.up = false;
        if (was) { this.o.log?.('helper: the master is away'); this.o.onDown?.(); }
      },
    });
    this.link = link; this.up = false;
    link.write({ t: 'hello', name: this.o.name, epoch: this.outbox.epoch, seen: { epoch: this.inbox.epoch, n: this.inbox.seen }, ...this.status(), ids: this.o.sessions.list().slice(-HELLO_IDS).map(s => s.id) });
  }

  private frame(link: FrameLink, f: Frame) {
    if (this.link !== link) return;
    if (f.t === 'welcome') {
      this.inbox.meet(f.epoch);
      this.master = machineName(f.master, 'Master');
      // what the master hasn't seen of ours
      for (const x of this.outbox.since(Number(f.seen) || 0)) link.write(x);
      // its conversations as they are now, one frame each (the hello only names them, so it never outgrows a frame)
      for (const s of this.o.sessions.list().slice(-HELLO_IDS)) link.write({ t: 'session', s: fit(s) });
      this.up = true; this.dial.up();
      for (const w of this.waiters.splice(0)) w();
      this.o.log?.(`helper: connected to ${this.master}`);
      this.o.onUp?.(this.master);
      return;
    }
    if (!this.up) return;
    if (f.t === 'bye') { this.o.log?.('helper: removed by the master'); this.stop(); (this.onBye ?? this.o.onBye)?.(); return; }
    if (f.t === 'ack') return void this.outbox.ack(Number(f.seen) || 0);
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

  private ackSoon() {
    if (this.ackTimer) return;
    this.ackTimer = setTimeout(() => { this.ackTimer = undefined; this.link?.write({ t: 'ack', seen: this.inbox.seen }); }, 300);
    this.ackTimer.unref();
  }

  private reliable(f: Frame) { const x = this.outbox.push(f); if (this.up) this.link?.write(x); }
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
    if (!s.list().some(x => x.id === id)) return;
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
    if (had) return had;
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

/** A task's worktree in a clone (.claude/worktrees/<name> carrying its key), if any */
export function taskWorktreeHere(clone: string, key: string): string | undefined {
  const dir = path.join(clone, '.claude', 'worktrees');
  let names: string[] = [];
  try { names = readdirSync(dir); } catch { return undefined; }
  const n = names.find(x => worktreeTask({ path: x }) === key);
  return n ? slashPath(path.join(dir, n)) : undefined;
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
  // the local ends of the forwards: the helper link and the master's game (its window, http://127.0.0.1:<gamePort>)
  linkPort: number;
  gamePort: number;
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
    linkPort: num(env.SHELTER_HELPER_LINK_PORT ?? f.linkPort, HELPER_PORT), gamePort: num(env.SHELTER_HELPER_GAME_PORT ?? f.gamePort, 3778),
  };
}

/** The ssh arguments for this helper's forwards */
export function tunnelArgs(c: HelperConfig): string[] {
  const args = sshLine(c.master!, { key: c.key, linkPort: c.linkPort, gamePort: c.gamePort });
  return c.sshPort ? ['-p', String(c.sshPort), ...args] : args;
}

/** SHELTER_MODE=helper (server/main.ts): runs until the process ends */
export async function runHelper(data: string): Promise<void> {
  const { Sessions } = await import('./sessions.ts');
  const { planLimits } = await import('./planLimits.ts');
  const { MCP } = await import('./mcpServers.ts');
  const c = helperConfig(data);
  delete process.env.SHELTER_SEAT_PSK;   // nothing it launches inherits it
  if (!/^[0-9a-f]{12}$/.test(c.seat) || !/^[0-9a-f]{64}$/.test(c.psk)) throw new Error(t('helpers.noToken'));
  const log = (s: string) => console.log(s);
  // folders the Overseer trusted from the master's UI (a conversation's «trust this folder»), kept here
  const trustFile = path.join(data, 'helper-trusted.json');
  let trusted: string[] = [];
  try { trusted = JSON.parse(readFileSync(trustFile, 'utf8')); } catch { /* none */ }
  let repos: HelperRepo[] = [];
  const rescan = async () => { repos = await scanRepos(c.reposRoot).catch(() => repos); };
  await rescan();
  setInterval(() => { rescan().catch(() => {}); }, 120_000).unref();
  let link!: HelperLink;
  const sessions = new Sessions({
    pathRoom: () => undefined,
    mcpRooms: (_roomId, sid, inWorktree) => link.toolProxy('rooms', MCP.rooms, sid, inWorktree),
    trustedFolders: () => trusted,
    trust: p => { trusted = [...new Set([...trusted, slashPath(path.resolve(p))])]; mkdirSync(data, { recursive: true }); writeFileSync(trustFile + '.tmp', JSON.stringify(trusted)); renameSync(trustFile + '.tmp', trustFile); },
  });
  sessions.on('limit', (i: any) => planLimits.fromEvent(i));
  // what its dwellers leave behind is stopped here as on any shelter (server/processReaper.ts), and over the memory
  // threshold (DATOS/helper.json memoryThreshold, else the default) the master's Overseer hears which are the biggest
  const { Reaper } = await import('./processReaper.ts');
  const { runningThings } = await import('./runningThings.ts');
  const { formatMb, memoryThresholdOf } = await import('../shared/runningThings.ts');
  const sessionOfClaude = (claudeId: string) => sessions.list().find(s => s.claudeId === claudeId)?.id;
  const reaper = new Reaper({
    read: () => runningThings(sessionOfClaude),
    threshold: () => memoryThresholdOf(c.memoryThreshold),
    stopped: l => link.notice('info', t('server.reaper.stopped', { n: l.reduce((s, x) => s + 1 + x.children.length, 0), mb: formatMb(l.reduce((s, x) => s + x.mb + x.children.reduce((u, y) => u + y.mb, 0), 0)), list: l.slice(0, 4).map(x => x.command.slice(0, 80)).join('; ') })),
    over: (total, limit, big) => link.notice('warning', t('server.reaper.over', { total: formatMb(total), threshold: formatMb(limit), list: big.map(b => `${b.command.slice(0, 70)} · ${formatMb(b.mb)}`).join('; ') })),
  });
  setTimeout(() => reaper.sweep().catch(() => {}), 20_000).unref();
  setInterval(() => reaper.sweep().catch(() => {}), 60_000).unref();
  link = new HelperLink({ name: c.name, sessions, repos: () => repos, usage: () => planLimits.get(), connect: dialSeat({ host: c.host, port: c.linkPort, seat: c.seat, psk: c.psk }), log });
  // removed by the master: the link stops, and so does the tunnel (it would only redial a revoked key)
  let tunnel: SshTunnel | undefined;
  link.onBye = () => { tunnel?.stop(); log(t('helpers.removedHere')); };
  if (c.master) {
    tunnel = new SshTunnel(tunnelArgs(c), { log, onStart: () => setTimeout(() => link.start(), 1500) });
    tunnel.start();
  } else link.start();   // a forward made by hand (QA, or another tunnel): just dial the local port
  log(`helper: ${c.name}, ${repos.length} repos under ${c.reposRoot}, ${c.master ? `master ${c.master} through ssh` : `link on ${c.host}:${c.linkPort}`}`);
  // keep the process alive while the link redials
  setInterval(() => {}, 60_000);
  if (!existsSync(c.reposRoot)) log(`helper: ${c.reposRoot} does not exist (SHELTER_HELPER_REPOS)`);
}
