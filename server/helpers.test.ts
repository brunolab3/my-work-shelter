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
import { closeTaken, startWorker } from './helperMode.ts';
import { SeatCache, type Moved } from './seatSplit.ts';
import { StateLog, type Doc } from './seatBackup.ts';
import { WorkerSync } from './seatDocs.ts';
import { SeatCopies, conversationFiles } from './seatCopies.ts';
import { keychainMemory, useKeychain } from './integrations/keychain.ts';
import { readFileSync, writeFileSync } from 'node:fs';

// the seats' keys: in a keychain of its own (macOS Keychain or DPAPI in the game)
const keychain = keychainMemory();
useKeychain(keychain);
import tls from 'node:tls';
import { statSync } from 'node:fs';
import { Sessions } from './sessions.ts';
import { taskKey, worktreeTask } from '../shared/tasks.ts';
import { helperLight, helpersWithRepo, type DownReason, type ElsewhereSession } from '../shared/helpers.ts';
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
// split mode: the master's roster, and what a worker says it continued of the master's (server/seatSplit.ts)
let roster: ElsewhereSession[] = [];
const movedHere: Moved[] = [];

function makeHub() { return new HelperHub(hubOptions()); }
function hubOptions(): ConstructorParameters<typeof HelperHub>[0] {
  return ({
    dir, port, host: '127.0.0.1', sessions: master, name: () => 'MS-01',
    mcp: (kind, roomId) => (kind === 'rooms' ? (toolRooms.push(roomId), createSdkMcpServer({ name: 'rooms', version: '1.0.0', tools: [tool('send_to_room', 'Send a message to a room', { room: z.string(), message: z.string() }, async a => { sent.push(a); return { content: [{ type: 'text', text: `sent to ${a.room}` }] }; })] })) : undefined),
    taskOf: w => taskKey(worktreeTask({ path: w })), repoOf: () => 'acme/app',
    notice: (_l, text) => notices.push(text), awayNoticeMs: 100, pingMs: 50, deadMs: 400,
    onRelayClient: ws => relayed.push(ws),
    roster: () => roster,
    movedHere: (_h, m) => (movedHere.push(m), m.from === 'master-1' ? { roomId: 'r-orig', repo: 'acme/app', key: 'ABC-7' } : undefined),
  });
}
const helperOptions = (): ConstructorParameters<typeof HelperLink>[0] => ({ name: 'ideapad-host', sessions: fake as any, repos: () => [{ repo: 'Acme/App', path: '/h/app' }], usage: () => ({ five_hour: { status: 'allowed', utilization: 40, resetsAt: null, updated: 1 } }), connect: dialSeat({ host: '127.0.0.1', port: tunnel.port, seat: helperId, psk }), retryMs: 20, maxRetryMs: 60, pingMs: 50, deadMs: 400 });
/** The helper again, with more options (the split-mode hooks) */
async function helperWith(extra: Partial<ConstructorParameters<typeof HelperLink>[0]>) {
  helper.stop();
  await until(() => !hub.connected(helperId));
  helper = new HelperLink({ ...helperOptions(), ...extra });
  helper.start();
  await until(() => helper.connected && hub.connected(helperId));
}

beforeEach(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'helpers-'));
  port = await freePort();
  master = new Sessions({ pathRoom: () => undefined });
  hub = makeHub();
  master.useRemote(hub);
  await hub.start();
  ({ id: helperId, psk } = await hub.add('Ideapad'));
  fake = new FakeSessions();
  tunnel = new Tunnel(await freePort(), port);
  await tunnel.open();
  helper = new HelperLink(helperOptions());
  helper.start();
  await until(() => helper.connected && hub.connected(helperId));
});
afterEach(async () => { helper.stop(); hub.stop(); await tunnel.cut(); sent.length = 0; notices.length = 0; relayed.length = 0; roster = []; movedHere.length = 0; rmSync(dir, { recursive: true, force: true }); });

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
    // the key is kept in the keychain (a PSK can't be a hash), never in helpers.json, which only this account reads anyway
    expect(statSync(path.join(dir, 'helpers.json')).mode & 0o077).toBe(0);
    expect(readFileSync(path.join(dir, 'helpers.json'), 'utf8')).not.toContain(psk);
    expect(keychain.data.get(`seats.${helperId}`)).toBe(psk);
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
    // the worker started again: which are the master's comes from its seat cache
    const again = new HelperLink({ name: 'ideapad-host', sessions: fake as any, repos: () => [], usage: () => undefined, connect: dialSeat({ host: '127.0.0.1', port: tunnel.port, seat: helperId, psk }), retryMs: 20, maxRetryMs: 60, pingMs: 50, deadMs: 400, owned: { load: () => [...fake.s.keys()], save: () => {} } });
    again.start();
    await until(() => hub.connected(helperId) && master.list().filter(s => s.id.startsWith('long-')).length === 40);
    again.stop();
  });

  it('the worker\'s own conversations never cross: not mirrored, their log not sent, nothing the master asks reaches them', async () => {
    await hub.startOn(helperId, { id: 'masters', roomId: 'app', repo: 'acme/app', prompt: 'm', options: {} });
    // the worker's Overseer works in a conversation of its own
    await fake.start('worker-room', '/h/app', 'private notes', {}, [], 'own-1');
    fake.entry('own-1', 'secret plan');
    fake.update('own-1', { title: 'mine' });
    fake.entry('masters', 'for the master');
    await until(() => master.logbook('masters').length === 1);
    await wait(300);
    expect(master.list().map(s => s.id)).not.toContain('own-1');
    // the master asking by its id (it can't know it, but if it did): refused, and no op reaches it
    await expect(hub.request(helperId, 'page', { id: 'own-1', limit: 10 })).rejects.toThrow();
    await expect(hub.startOn(helperId, { id: 'own-1', roomId: 'app', repo: 'acme/app', prompt: 'x', options: {} })).rejects.toThrow();
    hub.op(helperId, 'own-1', 'send', { text: 'hi' });
    await wait(300);
    expect(fake.ops('send')).toEqual([]);
    // a worker restarted (a new link on the same list) still knows which are the master's, and only those
    helper.stop(); await until(() => !hub.connected(helperId));
    const owned: string[] = ['masters'];
    helper = new HelperLink({ ...helperOptions(), owned: { load: () => owned, save: ids => owned.splice(0, owned.length, ...ids) } });
    helper.start();
    await until(() => helper.connected && hub.connected(helperId));
    expect(helper.owns('masters')).toBe(true);
    expect(helper.owns('own-1')).toBe(false);
    // stopped, it leaves the session list alone (left and paired again: no listeners pile up)
    const before = fake.listenerCount('entries');
    helper.stop();
    expect(fake.listenerCount('entries')).toBe(before - 1);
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

describe('the seats\' keys', { timeout: 30_000 }, () => {
  it('a key still in helpers.json (from before) moves to the keychain, and the seat still connects; removed, its key is erased', async () => {
    helper.stop(); hub.stop();
    const file = path.join(dir, 'helpers.json'), j = JSON.parse(readFileSync(file, 'utf8'));
    j.helpers[0].psk = psk; keychain.data.delete(`seats.${helperId}`);
    writeFileSync(file, JSON.stringify(j));
    hub = makeHub(); master.useRemote(hub); await hub.start();
    expect(keychain.data.get(`seats.${helperId}`)).toBe(psk);
    expect(readFileSync(file, 'utf8')).not.toContain(psk);
    helper = new HelperLink(helperOptions()); helper.start();
    await until(() => helper.connected && hub.connected(helperId));
    hub.remove(helperId);
    await until(() => !keychain.data.has(`seats.${helperId}`));
  });

  it('a keychain that fails for a while (locked, DPAPI busy) is tried again: the seat connects once it answers', async () => {
    helper.stop(); hub.stop();
    let fails = 2;
    useKeychain({ ...keychain, read: async c => { if (fails-- > 0) throw new Error('locked'); return keychain.data.get(c) ?? null; } });
    try {
      hub = new HelperHub({ ...hubOptions(), keyRetryMs: 50 }); master.useRemote(hub); await hub.start();
      helper = new HelperLink(helperOptions()); helper.start();
      await until(() => helper.connected && hub.connected(helperId), 8000);
    } finally { useKeychain(keychain); }
  });

  it('a key that can\'t move to the keychain stays in the file and still works; the listener opens for every seat', async () => {
    helper.stop(); hub.stop();
    const file = path.join(dir, 'helpers.json'), j = JSON.parse(readFileSync(file, 'utf8'));
    j.helpers[0].psk = psk; writeFileSync(file, JSON.stringify(j));
    useKeychain({ ...keychain, save: async () => { throw new Error('locked'); } });
    try {
      hub = new HelperHub({ ...hubOptions(), keyRetryMs: 60_000 }); master.useRemote(hub); await hub.start();
      expect(hub.helpersStatus().listening).toBe(true);
      expect(readFileSync(file, 'utf8')).toContain(psk);
      helper = new HelperLink(helperOptions()); helper.start();
      await until(() => helper.connected && hub.connected(helperId));
    } finally { useKeychain(keychain); }
  });

  it('a worker whose keychain fails at first keeps trying and connects, instead of staying split for good', async () => {
    helper.stop(); await until(() => !hub.connected(helperId));
    const data = mkdtempSync(path.join(os.tmpdir(), 'worker-')), repos = mkdtempSync(path.join(os.tmpdir(), 'repos-'));
    writeFileSync(path.join(data, 'helper.json'), JSON.stringify({ seat: helperId, host: '127.0.0.1', linkPort: tunnel.port, name: 'Ideapad' }));
    keychain.data.set(`seat.${helperId}`, psk);
    let fails = 2;
    useKeychain({ ...keychain, read: async c => { if (fails-- > 0) throw new Error('locked'); return keychain.data.get(c) ?? null; } });
    const w = startWorker({ data, sessions: fake as any, reposRoot: () => repos, usage: () => undefined, log: () => {}, keyRetryMs: 50 });
    try {
      expect(w).toBeDefined();
      await until(() => hub.connected(helperId), 10_000);
      expect(fails).toBeLessThan(0);
    } finally { w?.quit(); useKeychain(keychain); rmSync(data, { recursive: true, force: true }); rmSync(repos, { recursive: true, force: true }); }
  });

  it('stopped while it reads the keys: it never opens the listener', async () => {
    helper.stop(); hub.stop();
    useKeychain({ ...keychain, read: async c => { await wait(200); return keychain.data.get(c) ?? null; } });
    try {
      hub = makeHub();
      const opening = hub.start(), again = hub.start();
      hub.stop();
      await Promise.all([opening, again]);
      expect(hub.helpersStatus().listening).toBe(false);
      // the port is free: nothing kept it
      const s = net.createServer(); await new Promise<void>((ok, ko) => { s.once('error', ko); s.listen(port, '127.0.0.1', () => ok()); }); s.close();
    } finally { useKeychain(keychain); hub = makeHub(); master.useRemote(hub); }
  });
});

describe('split mode and rejoin', { timeout: 30_000 }, () => {
  it('a closing shelter says why: the other shows it closed or restarting, and a plain cut unreachable', async () => {
    const downs: DownReason[] = [];
    await helperWith({ onDown: r => downs.push(r) });
    hub.closing('restarting'); await wait(50); await tunnel.cut();
    await until(() => downs.length === 1);
    expect(downs[0]).toBe('restarting');
    await tunnel.open(); await until(() => helper.connected && hub.connected(helperId));
    helper.down('closed'); await wait(50); await tunnel.cut();
    await until(() => !hub.connected(helperId) && downs.length === 2);
    expect(hub.helpersStatus().helpers[0].reason).toBe('closed');
    await tunnel.open(); await until(() => helper.connected && hub.connected(helperId));
    expect(hub.helpersStatus().helpers[0].reason).toBeUndefined();
    await tunnel.cut(); await until(() => !hub.connected(helperId) && downs.length === 3);
    expect(downs[2]).toBe('unreachable');
    expect(hub.helpersStatus().helpers[0].reason).toBe('unreachable');
    await tunnel.open();
  });

  it('the master\'s roster reaches the worker while joined, and the worker keeps it on disk to show while split', async () => {
    roster = [{ id: 'master-1', title: 'Fix login', state: 'waiting', updated: 5, repo: 'acme/app', worktree: 'ABC-7-fix', key: 'ABC-7', last: 'half done' }];
    const file = path.join(dir, 'seat-cache.json'), cache = new SeatCache(file);
    await helperWith({ onRoster: l => cache.roster(l), onUp: m => cache.joined(m), onDown: r => cache.split(r) });
    // the welcome carries it, then each change (at most every 2 s)
    await until(() => !!cache.waiting('master-1'));
    expect(cache.status(true).waiting).toEqual([]);
    roster = [...roster, { id: 'master-2', title: 'Docs', state: 'idle', updated: 6 }];
    hub.rosterSoon();
    await until(() => !!cache.waiting('master-2'), 5000);
    await tunnel.cut(); await until(() => !helper.connected);
    expect(new SeatCache(file).status(false)).toMatchObject({ master: 'MS-01', connected: false, reason: 'unreachable', waiting: [{ id: 'master-1', title: 'Fix login', last: 'half done', key: 'ABC-7' }, { id: 'master-2' }] });
    await tunnel.open();
  });

  it('rejoin: what the worker continued becomes the worker\'s; what the master continued is closed there unless it went on', async () => {
    for (const id of ['h-a', 'h-b']) await hub.startOn(helperId, { id, roomId: 'r1', repo: 'acme/app', prompt: id, options: {} });
    await until(() => master.onMachine(helperId).length === 2);
    await tunnel.cut(); await until(() => !hub.connected(helperId) && !helper.connected);
    // the master continues both here while the worker is away: no longer mirrored, its task placed here
    for (const id of ['h-a', 'h-b']) hub.tookOver(helperId, master.onMachine(helperId).find(s => s.id === id)!, `m-${id}`, 'acme/app', id === 'h-a' ? 'ABC-8' : undefined);
    expect(master.onMachine(helperId)).toHaveLength(0);
    expect(hub.placement('acme/app', 'ABC-8')).toBe('');
    // meanwhile the worker: h-b went on there, and it continued the master's master-1 as w-1
    fake.update('h-b', { updated: Date.now() });
    await fake.start('worker-room', '/h/app', 'continued', {}, [], 'w-1');
    const moved: Moved[] = [{ from: 'master-1', to: 'w-1', at: Date.now(), seen: 5 }];
    const workerNotices: string[] = [];
    helper.stop();
    helper = new HelperLink({ ...helperOptions(), moved: () => moved, onWelcome: taken => { void closeTaken(fake as any, taken, helper, (_l, text) => workerNotices.push(text)); } });
    await tunnel.open(); helper.start();
    await until(() => helper.connected && hub.connected(helperId));
    // w-1 is the worker's now, driven from the master in the original's room, its task placed there
    expect(movedHere.map(m => m.from)).toEqual(['master-1']);
    expect(helper.owns('w-1')).toBe(true);
    await until(() => master.onMachine(helperId).some(s => s.id === 'w-1'));
    expect(master.onMachine(helperId).find(s => s.id === 'w-1')!.roomId).toBe('r-orig');
    expect(hub.placement('acme/app', 'ABC-7')).toBe(helperId);
    // h-a stopped there; h-b went on in both, so both stay and both Overseers hear it
    await until(() => fake.ops('closeAndStop').length === 1 && workerNotices.length === 1);
    expect(fake.ops('closeAndStop')[0][1]).toBe('h-a');
    expect(helper.owns('h-a')).toBe(false);
    expect(workerNotices[0]).toContain('h-b');
    await until(() => notices.some(n => n.includes('Ideapad') && n.includes('h-b')));
    expect(master.onMachine(helperId).map(s => s.id)).not.toContain('h-a');
  });
});

describe('the shared state: one truth, a backup, a journal', { timeout: 30_000 }, () => {
  const held = (v: unknown, o: Partial<Doc> = {}) => { const d: any = { v, get: () => d.v, set: (x: unknown) => { d.v = structuredClone(x); }, ...o }; return d as Doc & { v: any }; };
  it('the worker\'s backup follows the master; split, its writes are journalled and replayed on rejoin by the rules, told once', async () => {
    const m = { shelter: held({ name: 'Home', settings: { theme: 'dark' }, rooms: [{ id: 'web', name: 'web' }] }), scheduled: held({ items: [{ id: 'p1', message: 'pending' }] }, { removalsWin: true }) };
    const log = new StateLog(path.join(dir, 'state'), new Map<string, Doc>(Object.entries(m)));
    hub.useSync(log);
    const reports: unknown[] = [];
    hub.stop(); hub = new HelperHub({ ...hubOptions(), sync: log, rejoined: (_h, name, r) => reports.push({ name, applied: r.applied.length, overridden: r.overridden.length }) });
    master.useRemote(hub); await hub.start();
    // the worker's own stores, and its shelter before the takeover (set aside once)
    const w = { shelter: held({ name: 'Mine', settings: {}, rooms: [] }), scheduled: held({ items: [] }, { removalsWin: true }) };
    const wdir = path.join(dir, 'worker'); mkdirSync(wdir);
    const sync = new WorkerSync({ dir: wdir, docs: new Map<string, Doc>(Object.entries(w)), own: { take: () => ({ shelter: w.shelter.v }), give: v => { w.shelter.v = v.shelter; } } });
    const rejoined: unknown[] = [];
    await helperWith({ sync, onDown: () => sync.split(), onRejoined: r => rejoined.push(r) });
    // joined: the snapshot, then each change
    await until(() => w.shelter.v.name === 'Home');
    expect(JSON.parse(readFileSync(path.join(wdir, 'own-shelter.json'), 'utf8')).shelter.name).toBe('Mine');
    m.shelter.v.rooms[0].name = 'Web'; hub.changes(log.poll());
    await until(() => w.shelter.v.rooms[0].name === 'Web');
    hub.fresh();
    await until(() => sync.backup.confirmed !== undefined);
    // split: the worker renames the room and changes the theme; the master renames the room later (its write wins)
    await tunnel.cut();
    await until(() => !helper.connected && !hub.connected(helperId));
    w.shelter.v.settings.theme = 'light'; w.shelter.v.rooms[0].name = 'from worker'; w.scheduled.v.items = []; w.scheduled.v.items.push({ id: 'w1', message: 'new' });
    sync.journal.poll();
    await wait(5);
    m.shelter.v.rooms[0].name = 'from master'; hub.changes(log.poll());
    // rejoin: the journal replays, the worker's backup catches up with the result, the Overseer is told once
    await tunnel.open();
    await until(() => rejoined.length === 1 && w.shelter.v.settings.theme === 'light' && w.shelter.v.rooms[0].name === 'from master', 8000);
    expect(m.shelter.v.settings.theme).toBe('light');
    expect(m.shelter.v.rooms[0].name).toBe('from master');
    expect(m.scheduled.v.items.map((x: any) => x.id)).toEqual(['w1']);
    expect(reports).toEqual([{ name: 'Ideapad', applied: 3, overridden: 1 }]);
    expect(sync.journal.entries).toEqual([]);
    expect(hub.helpersStatus().rejoins?.[0]).toMatchObject({ name: 'Ideapad', overridden: [expect.objectContaining({ path: 'rooms › #web › name' })] });
    // it stops working for the master: its own shelter is back
    sync.leave();
    expect(w.shelter.v.name).toBe('Mine');
  });
});

describe('copies over the seat link', { timeout: 30_000 }, () => {
  it('what a worker runs reaches the master\'s store over the link; its switch off is shown on its card and nothing more is copied', async () => {
    const mc = new SeatCopies({ dir: path.join(dir, 'mc'), local: () => [], localOne: () => undefined, forward: true, budget: 1 << 20, tickMs: 5 });
    hub.useCopies(mc);
    const project = path.join(dir, 'projects', '-h-app'); mkdirSync(project, { recursive: true });
    const transcript = path.join(project, 'c1.jsonl'); writeFileSync(transcript, '{"uuid":"1"}\n'.repeat(1000));
    const meta = { sid: 's1', owner: helperId, claudeId: 'c1', cwd: '/h/app', state: 'finished', updated: 1 };
    const wc = new SeatCopies({ dir: path.join(dir, 'wc'), local: () => [conversationFiles(meta, transcript)], localOne: () => conversationFiles(meta, transcript), budget: 1 << 20, tickMs: 5 });
    await helperWith({ copies: wc });
    await until(() => mc.store.get(helperId, 's1')?.files.t?.have === statSync(transcript).size, 8000);
    expect(readFileSync(mc.store.pathOf(helperId, 's1', 't'), 'utf8')).toBe(readFileSync(transcript, 'utf8'));
    // off on the worker: its link redials, its card says so, what it held is gone
    wc.set(false); helper.relink();
    await until(() => !!hub.helpersStatus().helpers[0]?.copiesOff, 8000);
    mc.stop(); wc.stop();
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

  it('config from the environment and the ssh line', () => {
    const c = helperConfig('/nowhere', { SHELTER_MASTER: 'vicen@100.64.0.1', SHELTER_SEAT_ID: 'abcdefabcdef', SHELTER_SEAT_PSK: 'f'.repeat(64), SHELTER_HELPER_NAME: 'Ideapad', SHELTER_HELPER_KEY: 'C:/Users/me/.ssh/id_ed25519', SHELTER_HELPER_REPOS: '~/code' } as any);
    expect(c).toMatchObject({ master: 'vicen@100.64.0.1', seat: 'abcdefabcdef', host: '127.0.0.1', name: 'Ideapad', linkPort: 3780 });
    expect(helperConfig('/nowhere', { SHELTER_MASTER_HOST: '192.168.1.20' } as any).host).toBe('192.168.1.20');
    expect(c.reposRoot).toBe(path.join(os.homedir(), 'code'));
    const a = tunnelArgs(c);
    expect(a).toContain('127.0.0.1:3780:127.0.0.1:3780');
    expect(a.join(' ')).not.toContain('3778');   // the game's port is never forwarded
    expect(a.slice(-3)).toEqual(['-i', 'C:/Users/me/.ssh/id_ed25519', 'vicen@100.64.0.1']);
  });
});
