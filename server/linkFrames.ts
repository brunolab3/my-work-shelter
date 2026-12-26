// The helper link's frames, over any socket (server/helpers.ts on the master, server/helperMode.ts on a helper): the
// connection itself is a plain TCP socket to 127.0.0.1 carried by the helper's SSH forward, so SSH encrypts and
// authenticates it and nothing here does TLS. Newline-delimited JSON of at most 64 KB a frame, a per-type rate limit,
// unknown types dropped, pings every 10 s (a silent link is cut after 35 s), and a dialer that reconnects with backoff.
// Frames that must not be lost across a cut carry a sequence number (Outbox/Inbox): on reconnect each side says the
// last one it saw and the other resends the rest.
import type { Duplex } from 'node:stream';
import net from 'node:net';
import { randomBytes } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';

export interface Frame { t: string; seq?: number; [k: string]: unknown }

export const MAX_FRAME = 64 * 1024;
// frames per type in RATE_WINDOW, unless the type has its own; pings aren't counted
const RATE = 120, RATE_WINDOW = 10_000;

export interface FrameLinkOptions {
  // the frame types this side handles: anything else is dropped
  types: readonly string[];
  // a type's own limit per RATE_WINDOW (high-volume ones: entries, session state)
  rates?: Record<string, number>;
  onFrame(f: Frame): void;
  onClose?(): void;
  log?(text: string): void;
  pingMs?: number; deadMs?: number;
}

/** One link over one socket: framing, caps, rates and pings. Closing it destroys the socket */
export class FrameLink {
  private buf = '';
  // a character split across two chunks is decoded whole
  private decoder = new StringDecoder('utf8');
  private last = Date.now();
  private rates = new Map<string, number[]>();
  private pinger: NodeJS.Timeout;
  private closed = false;

  constructor(private socket: Duplex, private o: FrameLinkOptions) {
    socket.on('data', (d: Buffer) => this.received(d));
    socket.on('error', () => {});
    socket.on('close', () => this.end());
    (socket as net.Socket).setNoDelay?.(true);
    this.pinger = setInterval(() => {
      if (Date.now() - this.last > (o.deadMs ?? 35_000)) { this.o.log?.('link: silent, cut'); return this.close(); }
      this.write({ t: 'ping' });
    }, o.pingMs ?? 10_000);
    this.pinger.unref();
  }

  get open() { return !this.closed; }
  /** Bytes written and not yet sent: background traffic (copies) waits while live frames queue */
  get backlog() { return (this.socket as net.Socket).writableLength ?? 0; }

  private end() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.pinger);
    this.o.onClose?.();
  }

  close() { if (!this.socket.destroyed) this.socket.destroy(); this.end(); }

  private received(d: Buffer) {
    if (this.closed) return;
    const text = this.decoder.write(d);
    this.last = Date.now();
    // a chunk with no newline only grows the line: no rescan of what came before
    if (!text.includes('\n')) {
      this.buf += text;
      if (Buffer.byteLength(this.buf) > MAX_FRAME) { this.o.log?.('link: frame too big, cut'); this.close(); }
      return;
    }
    this.buf += text;
    let i: number;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i); this.buf = this.buf.slice(i + 1);
      if (Buffer.byteLength(line) > MAX_FRAME) { this.o.log?.('link: frame too big, cut'); return this.close(); }
      let f: Frame; try { f = JSON.parse(line); } catch { continue; }
      if (!f || typeof f !== 'object' || typeof f.t !== 'string') continue;
      this.frame(f);
      if (this.closed) return;
    }
    if (Buffer.byteLength(this.buf) > MAX_FRAME) { this.o.log?.('link: frame too big, cut'); this.close(); }
  }

  private frame(f: Frame) {
    if (f.t === 'ping') return void this.write({ t: 'pong' });
    if (f.t === 'pong') return;
    if (!this.o.types.includes(f.t)) return;
    const now = Date.now(), r = (this.rates.get(f.t) ?? []).filter(x => now - x < RATE_WINDOW);
    // a numbered frame is never dropped (the receiver's count would pass it and its resend be taken as seen): only the
    // unnumbered ones are limited; the other end is authenticated, so a flood of numbered ones is a bug, not an attack
    if (r.length >= (this.o.rates?.[f.t] ?? RATE) && typeof f.seq !== 'number') { this.rates.set(f.t, r); return; }
    r.push(now); this.rates.set(f.t, r);
    try { this.o.onFrame(f); } catch (e) { this.o.log?.(`link frame ${f.t}: ${(e as Error).message}`); }
  }

  /** false if the link is closed or the frame is too big (it is never cut in two) */
  write(f: Frame): boolean {
    if (this.closed || this.socket.destroyed) return false;
    let s: string; try { s = JSON.stringify(f); } catch { return false; }
    if (Buffer.byteLength(s) >= MAX_FRAME) { this.o.log?.(`link: ${f.t} too big, not sent`); return false; }
    this.socket.write(s + '\n');
    return true;
  }
}

/** Frames that must survive a cut, numbered and kept until the other side has seen them */
export class Outbox {
  readonly epoch = randomBytes(8).toString('hex');
  private n = 0;
  private q: Frame[] = [];
  constructor(private max = 5000) {}
  push(f: Frame): Frame {
    const x = { ...f, seq: ++this.n };
    this.q.push(x);
    // past the cap, the oldest go: a helper away for days keeps its newest frames
    if (this.q.length > this.max) this.q.splice(0, this.q.length - this.max);
    return x;
  }
  ack(seen: number) { if (this.q.length && this.q[0].seq! <= seen) this.q = this.q.filter(f => f.seq! > seen); }
  since(seen: number): Frame[] { return this.q.filter(f => f.seq! > seen); }
  get size() { return this.q.length; }
}

/** The receiving end: what was seen of the other side's process (its epoch), so a resent frame is taken once */
export class Inbox {
  epoch?: string;
  seen = 0;
  /** At hello: the same process as before keeps its count, a new one starts from 0 */
  meet(epoch: unknown) { if (typeof epoch !== 'string' || epoch !== this.epoch) { this.epoch = typeof epoch === 'string' ? epoch : undefined; this.seen = 0; } return this.seen; }
  /** false: already taken (a resend) */
  accept(f: Frame): boolean {
    if (typeof f.seq !== 'number' || !Number.isFinite(f.seq)) return true;
    if (f.seq <= this.seen) return false;
    this.seen = f.seq;
    return true;
  }
}

export interface RedialOptions {
  connect(): Duplex;
  // the socket is connected: the caller builds its FrameLink and says hello; up() once the other side has answered
  onSocket(socket: Duplex): void;
  retryMs?: number; maxRetryMs?: number;
}

/** Keeps one outgoing connection: dials, and after a cut or a failure dials again with backoff (1 s, 2 s… 30 s) */
export class Redial {
  private n = 0;
  private timer?: NodeJS.Timeout;
  private socket?: Duplex;
  private stopped = true;
  constructor(private o: RedialOptions) {}
  start() { if (!this.stopped) return; this.stopped = false; this.dial(); }
  stop() { this.stopped = true; clearTimeout(this.timer); this.socket?.destroy(); this.socket = undefined; }
  /** The link answered: the next cut starts the backoff from the beginning */
  up() { this.n = 0; }
  /** Dial now (the network came back, the settings changed) */
  now() { if (this.stopped) return; clearTimeout(this.timer); this.timer = undefined; if (!this.socket) this.dial(); }
  private dial() {
    if (this.stopped || this.socket) return;
    let s: Duplex;
    try { s = this.o.connect(); } catch { return this.retry(); }
    this.socket = s;
    s.on('error', () => {});
    // a TLS socket (server/seatLink.ts) is ready once its handshake is done, a plain one once connected
    s.once('encrypted' in s ? 'secureConnect' : 'connect', () => this.o.onSocket(s));
    s.once('close', () => { if (this.socket === s) this.socket = undefined; this.retry(); });
  }
  private retry() {
    if (this.stopped) return;
    clearTimeout(this.timer);
    const ms = Math.min(this.o.maxRetryMs ?? 30_000, (this.o.retryMs ?? 1000) * 2 ** this.n);
    this.n = Math.min(this.n + 1, 16);
    this.timer = setTimeout(() => { this.timer = undefined; this.dial(); }, ms);
    this.timer.unref();
  }
}

/** A connection to a port on this computer (the helper's end of its SSH forward) */
export const dialLocal = (port: number) => () => net.connect({ host: '127.0.0.1', port });
