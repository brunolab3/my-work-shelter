import { describe, it, expect, afterEach } from 'vitest';
import net from 'node:net';
import { FrameLink, Outbox, Inbox, Redial, MAX_FRAME, type Frame } from './linkFrames.ts';

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function until(f: () => boolean, ms = 3000) { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) throw new Error('timeout'); await wait(10); } }

const servers: net.Server[] = [];
afterEach(() => { for (const s of servers.splice(0)) s.close(); });

// a listener on a free 127.0.0.1 port; each accepted socket goes to `on`
async function listen(on: (s: net.Socket) => void): Promise<number> {
  const srv = net.createServer(on); servers.push(srv);
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', () => r()));
  return (srv.address() as net.AddressInfo).port;
}

describe('FrameLink', () => {
  it('frames both ways, drops unknown types and malformed lines', async () => {
    const got: Frame[] = [];
    const port = await listen(s => { new FrameLink(s, { types: ['a'], onFrame: f => got.push(f) }); });
    const c = net.connect(port, '127.0.0.1');
    await new Promise(r => c.once('connect', r));
    const mine = new FrameLink(c, { types: [], onFrame: () => {} });
    c.write('not json\n');
    mine.write({ t: 'b', x: 1 });
    mine.write({ t: 'a', x: 2 });
    await until(() => got.length === 1);
    expect(got[0]).toEqual({ t: 'a', x: 2 });
    mine.close();
  });

  it('a frame over 64 KB is never sent, and a peer sending one is cut', async () => {
    let closed = false;
    const port = await listen(s => { new FrameLink(s, { types: ['a'], onFrame: () => {}, onClose: () => { closed = true; } }); });
    const c = net.connect(port, '127.0.0.1');
    await new Promise(r => c.once('connect', r));
    const mine = new FrameLink(c, { types: [], onFrame: () => {} });
    expect(mine.write({ t: 'a', x: 'y'.repeat(MAX_FRAME) })).toBe(false);
    c.write('{"t":"a","x":"' + 'y'.repeat(MAX_FRAME + 10));
    await until(() => closed);
  });

  it('per-type rate limit', async () => {
    const got: Frame[] = [];
    const port = await listen(s => { new FrameLink(s, { types: ['a', 'b'], rates: { b: 3 }, onFrame: f => got.push(f) }); });
    const c = net.connect(port, '127.0.0.1');
    await new Promise(r => c.once('connect', r));
    const mine = new FrameLink(c, { types: [], onFrame: () => {} });
    for (let i = 0; i < 130; i++) mine.write({ t: 'a', i });
    for (let i = 0; i < 10; i++) mine.write({ t: 'b', i });
    await wait(200);
    expect(got.filter(f => f.t === 'a').length).toBe(120);
    expect(got.filter(f => f.t === 'b').length).toBe(3);
    mine.close();
  });

  it('numbered frames are never rate-dropped (their resend would be taken as seen)', async () => {
    const got: Frame[] = [];
    const port = await listen(s => { new FrameLink(s, { types: ['b'], rates: { b: 3 }, onFrame: f => got.push(f) }); });
    const c = net.connect(port, '127.0.0.1');
    await new Promise(r => c.once('connect', r));
    const mine = new FrameLink(c, { types: [], onFrame: () => {} });
    for (let i = 1; i <= 10; i++) mine.write({ t: 'b', seq: i });
    await until(() => got.length === 10);
    expect(got.map(f => f.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    mine.close();
  });

  it('a character split across two chunks arrives whole, and a long line in many chunks too', async () => {
    const got: Frame[] = [];
    const port = await listen(s => { new FrameLink(s, { types: ['a'], onFrame: f => got.push(f) }); });
    const c = net.connect(port, '127.0.0.1');
    c.setNoDelay(true);
    await new Promise(r => c.once('connect', r));
    const bytes = Buffer.from(JSON.stringify({ t: 'a', x: 'año 😀 ' + 'é'.repeat(3000) }) + '\n');
    const cut = bytes.indexOf(Buffer.from('😀')) + 2;   // inside the emoji's four bytes
    c.write(bytes.subarray(0, cut)); await wait(30);
    for (let i = cut; i < bytes.length; i += 1000) { c.write(bytes.subarray(i, i + 1000)); await wait(5); }
    await until(() => got.length === 1);
    expect(got[0].x).toBe('año 😀 ' + 'é'.repeat(3000));
    c.destroy();
  });

  it('pings keep a link alive and a silent one is cut', async () => {
    let closes = 0;
    const port = await listen(s => { new FrameLink(s, { types: [], onFrame: () => {}, pingMs: 30, deadMs: 120, onClose: () => { closes++; } }); });
    const c = net.connect(port, '127.0.0.1');
    await new Promise(r => c.once('connect', r));
    const mine = new FrameLink(c, { types: [], onFrame: () => {}, pingMs: 30, deadMs: 120 });
    await wait(300);
    expect(closes).toBe(0);
    expect(mine.open).toBe(true);
    // a peer that stops answering (a sleeping laptop): the other side cuts it
    const raw = net.connect(port, '127.0.0.1');
    await new Promise(r => raw.once('connect', r));
    raw.pause();
    await until(() => closes === 1, 2000);
    raw.destroy();
    mine.close();
  });
});

describe('Outbox and Inbox', () => {
  it('resends what the other side has not seen, takes each frame once', () => {
    const out = new Outbox(), inb = new Inbox();
    expect(inb.meet(out.epoch)).toBe(0);
    const a = out.push({ t: 'x', n: 1 }), b = out.push({ t: 'x', n: 2 });
    expect(inb.accept(a)).toBe(true);
    // cut before b arrives: the receiver says 1, b goes again
    expect(out.since(inb.meet(out.epoch))).toEqual([b]);
    expect(inb.accept(b)).toBe(true);
    expect(inb.accept(b)).toBe(false);
    out.ack(2);
    expect(out.size).toBe(0);
    // frames without a number always pass
    expect(inb.accept({ t: 'text' })).toBe(true);
  });

  it('another process on the other side starts the count again; the cap keeps the newest', () => {
    const inb = new Inbox();
    inb.meet('one'); inb.accept({ t: 'x', seq: 5 });
    expect(inb.meet('one')).toBe(5);
    expect(inb.meet('two')).toBe(0);
    const out = new Outbox(3);
    for (let i = 0; i < 5; i++) out.push({ t: 'x', i });
    expect(out.since(0).map(f => f.i)).toEqual([2, 3, 4]);
  });
});

describe('Redial', () => {
  it('dials again with backoff after a refusal and after a cut', async () => {
    // a port nobody listens on yet
    const tmp = net.createServer(); await new Promise<void>(r => tmp.listen(0, '127.0.0.1', () => r()));
    const port = (tmp.address() as net.AddressInfo).port; tmp.close();
    let sockets = 0;
    const d = new Redial({ connect: () => net.connect(port, '127.0.0.1'), onSocket: () => { sockets++; d.up(); }, retryMs: 20, maxRetryMs: 50 });
    d.start();
    await wait(100);
    expect(sockets).toBe(0);
    const accepted: net.Socket[] = [];
    const srv = net.createServer(s => accepted.push(s)); servers.push(srv);
    await new Promise<void>(r => srv.listen(port, '127.0.0.1', () => r()));
    await until(() => sockets === 1);
    // the master cuts it: the helper dials again
    await until(() => accepted.length === 1);
    accepted[0].destroy();
    await until(() => sockets === 2);
    d.stop();
  });
});
