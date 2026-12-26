import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { z } from 'zod';
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { HelperHub } from './helpers.ts';
import { HelperLink, fit, taskWorktreeHere, helperConfig, tunnelArgs } from './helperMode.ts';
import { MAX_FRAME } from './linkFrames.ts';
import { dialSeat } from './seatLink.ts';
import { RelayWs, type PageSocket } from './seatRelay.ts';
import tls from 'node:tls';
import { statSync } from 'node:fs';
import { Sessions } from './sessions.ts';
import { taskKey, worktreeTask } from '../shared/tasks.ts';
import { authorizedKeysLine, helperLight, helpersWithRepo } from '../shared/helpers.ts';
import type { LogInput, SessionSummary, WorkOptions } from '../shared/protocol.ts';

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function until(f: () => boolean, ms = 4000) { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) throw new Error('timeout'); await wait(10); } }
async function freePort() { const s = net.createServer(); await new Promise<void>(r => s.listen(0, '127.0.0.1', () => r())); const p = (s.address() as net.AddressInfo).port; await new Promise(r => s.close(r)); return p; }

// the helper's conversations, without Claude Code: what the master asks is recorded, and the test plays the rest
class FakeSessions extends EventEmitter {
  s = new Map<string, SessionSummary>();
  calls: unknown[][] = [];
  async start(roomId: string, cwd: string, prompt: string, o: WorkOptions, _a: unknown[] = [], id = 'x'): Promise<SessionSummary> {
    this.calls.push(['start', roomId, cwd, prompt, o, id]);
    const r: SessionSummary = { id, roomId, cwd: o.cwd ?? cwd, state: 'working', unread: false, title: prompt, pendingCount: 0, helpers: [], tools: 0, turns: 0, created: 1, updated: 1, ...typeof o.worktree === 'string' ? { worktree: `${cwd}/.claude/worktrees/${o.worktree}` } : {} };
    this.s.set(id, r);
    this.emit('session', r);
    return r;
  }
  update(id: string, p: Partial<SessionSummary>) { const r = { ...this.s.get(id)!, ...p }; this.s.set(id, r); this.emit('session', r); }
  entry(id: string, text: string) { const e: LogInput = { id: Math.random().toString(36).slice(2), ts: Date.now(), type: 'asistente', text } as LogInput; this.emit('entries', id, [e]); return e; }
  send(...a: unknown[]) { this.calls.push(['send', ...a]); }
  deliver(...a: unknown[]) { this.calls.push(['deliver', ...a]); }
  respond(...a: unknown[]) { this.calls.push(['respond', ...a]); }
  async interrupt(...a: unknown[]) { this.calls.push(['interrupt', ...a]); }
  close(...a: unknown[]) { this.calls.push(['close', ...a]); }
  async closeAndStop(...a: unknown[]) { this.calls.push(['closeAndStop', ...a]); }
  markRead(...a: unknown[]) { this.calls.push(['read', ...a]); }
  async mode(...a: unknown[]) { this.calls.push(['mode', ...a]); }
  async model(...a: unknown[]) { this.calls.push(['model', ...a]); }
  async effort(...a: unknown[]) { this.calls.push(['effort', ...a]); }
  async withdraw() { return 'ok'; }
  async sendNow() { return 'ok'; }
  async page(_id: string, limit: number) { return { entries: Array.from({ length: Math.min(limit, 300) }, (_, i) => ({ id: String(i), ts: i, type: 'asistente', text: 'y'.repeat(2000) } as LogInput)), more: false }; }
  async find() { return []; }
  list() { return [...this.s.values()]; }
  ops(kind: string) { return this.calls.filter(c => c[0] === kind); }
}

// the SSH forward, as the helper sees it: a local port piped to the master's; a cut drops it and refuses new ones
class Tunnel {
  private srv?: net.Server; private pipes = new Set<net.Socket>();
  constructor(readonly port: number, private target: number) {}
  async open() {
    this.srv = net.createServer(a => { const b = net.connect(this.target, '127.0.0.1'); for (const x of [a, b]) { this.pipes.add(x); x.on('error', () => {}); x.on('close', () => { a.destroy(); b.destroy(); this.pipes.delete(x); }); } a.pipe(b); b.pipe(a); });
    await new Promise<void>(r => this.srv!.listen(this.port, '127.0.0.1', () => r()));
  }
  async cut() { for (const x of this.pipes) x.destroy(); this.pipes.clear(); await new Promise(r => this.srv?.close(r)); }
}
let tunnel: Tunnel;
let dir: string, port: number, master: Sessions, hub: HelperHub, fake: FakeSessions, helper: HelperLink, helperId: string, psk: string;
const sent: unknown[] = [];
const toolRooms: string[] = [];
const relayed: RelayWs[] = [];
const notices: string[] = [];

function makeHub() {
  return new HelperHub({
    dir, port, host: '127.0.0.1', sessions: master, name: () => 'MS-01',
    mcp: (kind, roomId) => (kind === 'rooms' ? (toolRooms.push(roomId), createSdkMcpServer({ name: 'rooms', version: '1.0.0', tools: [tool('send_to_room', 'Send a message to a room', { room: z.string(), message: z.string() }, async a => { sent.push(a); return { content: [{ type: 'text', text: `sent to ${a.room}` }] }; })] })) : undefined),
    taskOf: w => taskKey(worktreeTask({ path: w })), repoOf: () => 'acme/app',
    notice: (_l, text) => notices.push(text), awayNoticeMs: 100, pingMs: 50, deadMs: 400,
    onRelayClient: ws => relayed.push(ws),
  });
}

beforeEach(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'helpers-'));
  port = await freePort();
  master = new Sessions({ pathRoom: () => undefined });
  hub = makeHub();
  master.useRemote(hub);
  await hub.start();
  ({ id: helperId, psk } = hub.add('Ideapad'));
  fake = new FakeSessions();
  tunnel = new Tunnel(await freePort(), port);
  await tunnel.open();
  helper = new HelperLink({ name: 'ideapad-host', sessions: fake as any, repos: () => [{ repo: 'Acme/App', path: '/h/app' }], usage: () => ({ five_hour: { status: 'allowed', utilization: 40, resetsAt: null, updated: 1 } }), connect: dialSeat({ host: '127.0.0.1', port: tunnel.port, seat: helperId, psk }), retryMs: 20, maxRetryMs: 60, pingMs: 50, deadMs: 400 });
  helper.start();
  await until(() => helper.connected && hub.connected(helperId));
});
afterEach(async () => { helper.stop(); hub.stop(); await tunnel.cut(); sent.length = 0; notices.length = 0; relayed.length = 0; rmSync(dir, { recursive: true, force: true }); });

// two servers in-process: slower under a full parallel run
describe('the helper link', { timeout: 30_000 }, () => {
  it('only a seat that holds its key gets in: plain sockets, wrong keys and unknown seats never reach a frame', async () => {
    const closes = (s: net.Socket) => new Promise<void>(ok => { s.on('error', () => {}); s.on('close', () => ok()); });
    // plain JSON, as the old token hello: no TLS, dropped
    const raw = net.connect(port, '127.0.0.1');
    await new Promise(r => raw.once('connect', r));
    raw.write(JSON.stringify({ t: 'hello', token: 'a'.repeat(64) }) + '\n');
    await closes(raw);
    // the right seat with a wrong key, and an unknown seat: the handshake fails, nothing is read
    for (const o of [{ seat: helperId, psk: 'b'.repeat(64) }, { seat: 'abcdefabcdef', psk }]) {
      const s = tls.connect({ host: '127.0.0.1', port, minVersion: 'TLSv1.3', pskCallback: () => ({ psk: Buffer.from(o.psk, 'hex'), identity: o.seat }), checkServerIdentity: () => undefined });
      let secure = false; s.on('secureConnect', () => { secure = true; });
      await closes(s);
      expect(secure).toBe(false);
    }
    // the key is kept (a PSK can't be a hash) in a file only this account reads
    expect(statSync(path.join(dir, 'helpers.json')).mode & 0o077).toBe(0);
    const st = hub.helpersStatus();
    expect(st.helpers[0]).toMatchObject({ name: 'Ideapad', connected: true, repos: ['Acme/App'], reserve: 20 });
    expect(st.helpers[0].usage?.five_hour?.utilization).toBe(40);
    expect(helpersWithRepo(st, 'acme/app').map(h => h.id)).toEqual([helperId]);
    expect(helperLight(st)).toBe('up');
  });

  it('a helper with many long conversations still connects: its hello names them and each follows in its own frame', async () => {
    for (let i = 0; i < 40; i++) await hub.startOn(helperId, { id: `long-${i}`, roomId: 'app', repo: 'acme/app', prompt: `p${i}`, options: {} });
    helper.stop();
    await until(() => !hub.connected(helperId));
    for (const [id, r] of fake.s) fake.s.set(id, { ...r, lastText: 'z'.repeat(3000) });
    const again = new HelperLink({ name: 'ideapad-host', sessions: fake as any, repos: () => [], usage: () => undefined, connect: dialSeat({ host: '127.0.0.1', port: tunnel.port, seat: helperId, psk }), retryMs: 20, maxRetryMs: 60, pingMs: 50, deadMs: 400 });
    again.start();
    await until(() => hub.connected(helperId) && master.list().filter(s => s.id.startsWith('long-')).length === 40);
    again.stop();
  });

  it('a conversation started on the helper is mirrored with its machine; what the Overseer does goes there', async () => {
    const r = await hub.startOn(helperId, { id: 'conv-1', roomId: 'app', repo: 'acme/app', prompt: 'fix it', options: { worktree: 'ABC-7-fix--a1b2', permissions: 'auto', cwd: '/master/path' } as WorkOptions, key: 'ABC-7' });
    expect(r.id).toBe('conv-1');
    const start = fake.ops('start')[0];
    expect(start.slice(1, 4)).toEqual(['app', '/h/app', 'fix it']);
    expect((start[4] as WorkOptions).cwd).toBeUndefined();   // never a master's folder
    expect(start[5]).toBe('conv-1');
    const mine = master.list().find(s => s.id === 'conv-1')!;
    expect(mine.machine).toEqual({ id: helperId, name: 'Ideapad' });
    expect(hub.placement('acme/app', 'ABC-7')).toBe(helperId);
    // the log and a permission come back; the answer goes there
    const e = fake.entry('conv-1', 'hello from the helper');
    await until(() => master.logbook('conv-1').some(x => x.id === e.id));
    fake.update('conv-1', { state: 'waiting', pendingCount: 1, pending: { id: 'req-1', type: 'permission', tool: 'Bash', title: 'Run npm test', canAlways: true } });
    await until(() => master.list().find(s => s.id === 'conv-1')?.pending?.id === 'req-1');
    master.respond('conv-1', 'req-1', 'si');
    master.send('conv-1', 'and the docs');
    await master.interrupt('conv-1');
    await master.mode('conv-1', 'plan');
    await until(() => fake.ops('mode').length === 1);
    expect(fake.ops('respond')[0].slice(1, 4)).toEqual(['conv-1', 'req-1', 'si']);
    expect(fake.ops('send')[0].slice(1, 3)).toEqual(['conv-1', 'and the docs']);
    expect(fake.ops('interrupt')).toHaveLength(1);
    // a page of a long log fits in frames: the newest entries, the rest with the next page
    const page = await master.page('conv-1', 300);
    expect(page.more).toBe(true);
    expect(page.entries.length).toBeGreaterThan(0);
    expect(page.entries.at(-1)!.id).toBe('299');
    // what can't be done there yet says so
    await expect(master.phone('conv-1', true)).rejects.toThrow(/Ideapad/);
    expect(() => master.send('conv-1', 'x', [{ name: 'a.png', path: '/a.png' } as any])).toThrow(/Ideapad/);
  });

  it('a cut: the helper keeps working, nothing is lost or taken twice, and messages wait for it', async () => {
    await hub.startOn(helperId, { id: 'conv-2', roomId: 'app', repo: 'acme/app', prompt: 'go', options: {} });
    const before = fake.entry('conv-2', 'one');
    await until(() => master.logbook('conv-2').length === 1);
    await tunnel.cut();
    await until(() => !helper.connected);
    await until(() => !!master.list().find(s => s.id === 'conv-2')?.machine?.away);
    // during the cut: the helper's turn goes on, the Overseer writes to it, a new start there is refused
    const during = [fake.entry('conv-2', 'two'), fake.entry('conv-2', 'three')];
    master.send('conv-2', 'waiting for you');
    await expect(hub.startOn(helperId, { id: 'conv-3', roomId: 'app', repo: 'acme/app', prompt: 'x', options: {} })).rejects.toThrow(/Ideapad/);
    await until(() => notices.length === 1);   // away with live conversations
    expect(fake.ops('send')).toHaveLength(0);
    await tunnel.open();
    await until(() => helper.connected && hub.connected(helperId));
    await until(() => fake.ops('send').length === 1 && master.logbook('conv-2').length === 3);
    await wait(150);
    expect(master.logbook('conv-2').map(e => e.id)).toEqual([before.id, ...during.map(e => e.id)]);
    expect(fake.ops('send')).toHaveLength(1);
    expect(master.list().find(s => s.id === 'conv-2')?.machine?.away).toBeUndefined();
    expect(notices.at(-1)).toMatch(/Ideapad/);
  });

  it('the master restarting: the helper\'s conversations come back from its hello', async () => {
    await hub.startOn(helperId, { id: 'conv-4', roomId: 'app', repo: 'acme/app', prompt: 'go', options: {} });
    hub.stop();
    master = new Sessions({ pathRoom: () => undefined });
    hub = makeHub(); master.useRemote(hub);
    await hub.start();
    await until(() => helper.connected && master.list().some(s => s.id === 'conv-4'));
    expect(master.list().find(s => s.id === 'conv-4')!.machine!.name).toBe('Ideapad');
  });

  it('the room tools of a conversation there run on the master', async () => {
    await hub.startOn(helperId, { id: 'conv-5', roomId: 'app', repo: 'acme/app', prompt: 'go', options: {} });
    const proxy = helper.toolProxy('rooms', 'rooms', 'conv-5', false);
    const [a, b] = InMemoryTransport.createLinkedPair();
    await proxy.instance.connect(a);
    const c = new Client({ name: 't', version: '1' }); await c.connect(b);
    expect((await c.listTools()).tools.map(x => x.name)).toEqual(['send_to_room']);
    const r = await c.callTool({ name: 'send_to_room', arguments: { room: 'bridge', message: 'done' } });
    expect((r.content as any)[0].text).toBe('sent to bridge');
    expect(sent).toEqual([{ room: 'bridge', message: 'done' }]);
    // a conversation that isn't the helper's gets nothing
    const other = helper.toolProxy('rooms', 'rooms', 'someone-else', false);
    const [a2, b2] = InMemoryTransport.createLinkedPair();
    await other.instance.connect(a2);
    const c2 = new Client({ name: 't', version: '1' }); await c2.connect(b2);
    expect((await c2.listTools()).tools).toEqual([]);
  });

  it('a worker\'s page shows the master\'s shelter: relayed both ways, big messages in pieces, closed by a cut', async () => {
    // the worker's page socket, as the ws library gives it
    class Page extends EventEmitter { got: string[] = []; closed?: number; send(d: string) { this.got.push(d); } close(code?: number) { this.closed = code; this.emit('close'); } }
    const page = new Page();
    expect(helper.relay(page as unknown as PageSocket)).toBe(true);
    await until(() => relayed.length === 1);
    const ws = relayed[0];
    expect(ws.seat).toBe(helperId);
    const fromPage: string[] = [];
    ws.on('message', (raw: Buffer) => fromPage.push(String(raw)));
    const big = JSON.stringify({ t: 'hello', x: 'ñ'.repeat(100_000) });
    page.emit('message', Buffer.from(big));
    await until(() => fromPage.length === 1);
    expect(fromPage[0]).toBe(big);
    const welcome = JSON.stringify({ t: 'welcome', state: { rooms: [{ id: 'app' }], pad: 'é'.repeat(200_000) } });
    ws.send(welcome);
    await until(() => page.got.length === 1);
    expect(page.got[0]).toBe(welcome);
    // the page closing closes it on the master; a cut closes the page (it reopens on the worker's own shelter)
    const page2 = new Page();
    helper.relay(page2 as unknown as PageSocket);
    await until(() => relayed.length === 2);
    let closedHere = false; relayed[1].on('close', () => { closedHere = true; });
    page2.emit('close');
    await until(() => closedHere);
    await tunnel.cut();
    await until(() => page.closed === 4002);
    expect(ws.readyState).toBe(3);
    expect(helper.relay(new Page() as unknown as PageSocket)).toBe(false);
  });

  it('the helper\'s own notices (its reaper, its memory) reach the master\'s Overseer with its name, even after a cut', async () => {
    await tunnel.cut();
    await until(() => !hub.connected(helperId));
    helper.notice('warning', 'over 12 GB: vitest 3.1 GB');
    await tunnel.open();
    await until(() => notices.some(n => n === '💻 Ideapad: over 12 GB: vitest 3.1 GB'), 8000);
  });

  it('the room is the master\'s word: a helper reporting another room gets neither its mark nor its tools', async () => {
    await hub.startOn(helperId, { id: 'conv-8', roomId: 'app', repo: 'acme/app', prompt: 'go', options: {} });
    fake.update('conv-8', { roomId: 'bridge', state: 'idle' });
    await until(() => master.list().find(s => s.id === 'conv-8')?.state === 'idle');
    expect(master.list().find(s => s.id === 'conv-8')?.roomId).toBe('app');
    const mine = helper.toolProxy('rooms', 'rooms', 'conv-8', false);
    const [a0, b0] = InMemoryTransport.createLinkedPair();
    await mine.instance.connect(a0);
    const c0 = new Client({ name: 't', version: '1' }); await c0.connect(b0);
    await c0.listTools();
    expect(toolRooms.at(-1)).toBe('app');
    // a conversation the master never started there (the helper's own) isn't mirrored and has no tools
    fake.s.set('own-1', { id: 'own-1', roomId: 'bridge', cwd: '/h/app', state: 'idle', unread: false, title: 'mine', pendingCount: 0, helpers: [], tools: 0, turns: 0, created: 1, updated: 1 } as SessionSummary);
    fake.emit('session', fake.s.get('own-1'));
    await wait(200);
    expect(master.list().some(s => s.id === 'own-1')).toBe(false);
    const proxy = helper.toolProxy('rooms', 'rooms', 'own-1', false);
    const [a, b] = InMemoryTransport.createLinkedPair();
    await proxy.instance.connect(a);
    const c = new Client({ name: 't', version: '1' }); await c.connect(b);
    expect((await c.listTools()).tools).toEqual([]);
  });

  it('a start whose answer was lost: asked again it is the same conversation, started once', async () => {
    const realRequest = hub.request.bind(hub);
    let first = true;
    // the first answer never arrives (the link dropped after the helper started it)
    (hub as any).request = (h: string, op: string, args: Record<string, unknown>) => {
      if (op === 'start' && first) { first = false; return realRequest(h, op, args).then(() => { throw new Error('cut'); }); }
      return realRequest(h, op, args);
    };
    const a = { roomId: 'app', repo: 'acme/app', prompt: 'build it', options: { worktree: 'abc-3-x--q1w2' } as WorkOptions, key: 'ABC-3' };
    await expect(hub.startOn(helperId, { id: 'try-1', ...a })).rejects.toThrow('cut');
    const r = await hub.startOn(helperId, { id: 'try-2', ...a });
    expect(r.id).toBe('try-1');
    expect(fake.ops('start').length).toBe(1);
    expect(hub.placement('acme/app', 'ABC-3')).toBe(helperId);
    // a start the helper fails isn't placed there
    fake.start = async () => { throw new Error('no claude here'); };
    await expect(hub.startOn(helperId, { id: 'try-3', ...a, prompt: 'other', key: 'ABC-5', options: { worktree: 'abc-5-z--t5y6' } as WorkOptions })).rejects.toThrow('no claude here');
    expect(hub.placement('acme/app', 'ABC-5')).toBeUndefined();
  });

  it('removing a helper forgets its placements: its tasks can start elsewhere', async () => {
    await hub.startOn(helperId, { id: 'conv-9', roomId: 'app', repo: 'acme/app', prompt: 'go', options: { worktree: 'abc-4-y--e3r4' } as WorkOptions, key: 'ABC-4' });
    expect(hub.placement('acme/app', 'ABC-4')).toBe(helperId);
    hub.remove(helperId);
    expect(hub.placement('acme/app', 'ABC-4')).toBeUndefined();
  });

  it('a task placed on the master is never started on a helper; a task worktree on the helper is reused', () => {
    hub.place('acme/app', 'ABC-9', '');
    expect(hub.placement('ACME/app', 'ABC-9')).toBe('');
    hub.place('acme/app', 'ABC-9', helperId);   // never moved
    expect(hub.placement('acme/app', 'ABC-9')).toBe('');
    const clone = mkdtempSync(path.join(os.tmpdir(), 'clone-'));
    mkdirSync(path.join(clone, '.claude', 'worktrees', 'abc-9-the-fix--z9y8'), { recursive: true });
    expect(taskWorktreeHere(clone, 'ABC-9')).toMatch(/abc-9-the-fix--z9y8$/);
    expect(taskWorktreeHere(clone, 'ABC-10')).toBeUndefined();
    rmSync(clone, { recursive: true, force: true });
  });

  it('removing a helper cuts it at once and its key no longer opens the link', async () => {
    let bye = false;
    helper.stop();
    helper = new HelperLink({ name: 'x', sessions: fake as any, repos: () => [], usage: () => undefined, connect: dialSeat({ host: '127.0.0.1', port, seat: helperId, psk }), retryMs: 20, maxRetryMs: 40, onBye: () => { bye = true; } });
    helper.start();
    await until(() => helper.connected);
    hub.remove(helperId);
    await until(() => bye);
    const again = new HelperLink({ name: 'x', sessions: new FakeSessions() as any, repos: () => [], usage: () => undefined, connect: dialSeat({ host: '127.0.0.1', port, seat: helperId, psk }), retryMs: 20, maxRetryMs: 40 });
    again.start();
    await wait(300);
    expect(again.connected).toBe(false);
    again.stop();
  });
});

describe('helper pieces', () => {
  it('fit cuts long strings so a frame never passes 64 KB', () => {
    const big = { t: 'session', s: { lastText: 'x'.repeat(200_000), pending: { input: [{ type: 'code', text: 'y'.repeat(90_000) }] } } };
    expect(JSON.stringify(fit(big)).length).toBeLessThan(MAX_FRAME);
    expect(fit({ a: 'short' })).toEqual({ a: 'short' });
    // bytes, not characters: 40 000 «é» are 80 KB though under 64 K characters
    expect(Buffer.byteLength(JSON.stringify(fit({ t: 'session', s: { lastText: 'é'.repeat(40_000) } })))).toBeLessThan(MAX_FRAME);
  });

  it('config from the environment, the ssh line and the authorized_keys restriction', () => {
    const c = helperConfig('/nowhere', { SHELTER_MASTER: 'vicen@100.64.0.1', SHELTER_SEAT_ID: 'abcdefabcdef', SHELTER_SEAT_PSK: 'f'.repeat(64), SHELTER_HELPER_NAME: 'Ideapad', SHELTER_HELPER_KEY: 'C:/Users/me/.ssh/id_ed25519', SHELTER_HELPER_REPOS: '~/code' } as any);
    expect(c).toMatchObject({ master: 'vicen@100.64.0.1', seat: 'abcdefabcdef', host: '127.0.0.1', name: 'Ideapad', linkPort: 3780 });
    expect(helperConfig('/nowhere', { SHELTER_MASTER_HOST: '192.168.1.20' } as any).host).toBe('192.168.1.20');
    expect(c.reposRoot).toBe(path.join(os.homedir(), 'code'));
    const a = tunnelArgs(c);
    expect(a).toContain('127.0.0.1:3780:127.0.0.1:3780');
    expect(a.join(' ')).not.toContain('3778');   // the game's port is never forwarded
    expect(a.slice(-3)).toEqual(['-i', 'C:/Users/me/.ssh/id_ed25519', 'vicen@100.64.0.1']);
    expect(authorizedKeysLine('ssh-ed25519 AAAA me@ideapad\n')).toBe('restrict,port-forwarding,command="/usr/bin/false",permitlisten="127.0.0.1:1",permitopen="127.0.0.1:3780" ssh-ed25519 AAAA me@ideapad');
  });
});
