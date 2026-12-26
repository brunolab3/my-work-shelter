// A worker's screen shows the master's shelter (plans/2026-12-26-shared-shelter-seats.md, «The master's shelter on the
// worker's screen»): the worker's own page (its own boot token, as on any shelter) opens its WebSocket to its own
// server, which, while the seat is joined, relays it to the master over the seat link as `cli` frames. The master sees a
// client like any other (RelayWs), tagged with the seat, so the game port is never forwarded and nothing local on the
// worker reaches the master. A client message or a server message bigger than a frame goes in pieces.
import { EventEmitter } from 'node:events';
import { randomBytes } from 'node:crypto';
import type { Frame } from './linkFrames.ts';
import { t } from '../shared/language.ts';

// characters per piece: at most 3 bytes each in UTF-8 (JSON escapes aside), well inside a 64 KB frame; and at most this
// many pieces (10 M characters: a big shelter's welcome, a large attachment or preview)
const PIECE = 16_000;
export const MAX_PIECES = 640;

/** What a page sees instead of a message too big to relay: an error notice, never silence */
const tooBig = (d: string) => JSON.stringify({ t: 'notice', level: 'error', text: t('seats.tooBig', { mb: Math.round(d.length / 1e6) }) });

/** The `cli` frames for one message of a relayed client (a message too big becomes `tooBig`'s, for the page) */
/** Any JSON too big for one frame, in pieces (`cid` names the stream; taken back with Pieces): the shared state's
 *  changes, snapshots and journals (server/seatBackup.ts); empty past MAX_PIECES */
export function pieceFrames(t: string, cid: string, d: string): Frame[] {
  if (d.length <= PIECE) return [{ t, cid, d }];
  const n = Math.ceil(d.length / PIECE);
  if (n > MAX_PIECES) return [];
  return Array.from({ length: n }, (_, i) => ({ t, cid, d: d.slice(i * PIECE, (i + 1) * PIECE), i, n }));
}
export function cliFrames(cid: string, d: string): Frame[] {
  if (d.length <= PIECE) return [{ t: 'cli', cid, op: 'msg', d }];
  const n = Math.ceil(d.length / PIECE);
  if (n > MAX_PIECES) return [];
  return Array.from({ length: n }, (_, i) => ({ t: 'cli', cid, op: 'msg', d: d.slice(i * PIECE, (i + 1) * PIECE), i, n }));
}

/** Puts a relayed message back together; undefined while pieces are missing. A message is at most MAX_PIECES pieces: a
 *  bigger one, or pieces out of order, drop what was gathered (the sender never sends one) */
export class Pieces {
  private got = new Map<string, string[]>();
  take(f: Frame): string | undefined {
    const cid = String(f.cid), d = typeof f.d === 'string' ? f.d : '';
    if (typeof f.n !== 'number') return d;
    const n = f.n, i = Number(f.i), list = this.got.get(cid) ?? [];
    if (!Number.isInteger(n) || n < 2 || n > MAX_PIECES || i !== list.length) { this.got.delete(cid); return undefined; }
    list.push(d);
    if (list.length < n) { this.got.set(cid, list); return undefined; }
    this.got.delete(cid);
    return list.join('');
  }
  drop(cid: string) { this.got.delete(cid); }
}

/** The master's end of a relayed client: what server/main.ts uses of a WebSocket (send, readyState, message, close) */
export class RelayWs extends EventEmitter {
  readonly OPEN = 1;
  readyState = 1;
  constructor(readonly seat: string, readonly cid: string, private out: (frames: Frame[]) => void) { super(); }
  send(data: string | Buffer) {
    if (this.readyState !== 1) return;
    const d = String(data), frames = cliFrames(this.cid, d);
    // too big for the link: the page hears it (its request then fails as any unanswered one)
    this.out(frames.length ? frames : cliFrames(this.cid, tooBig(d)));
  }
  /** Closed from here (the master): the worker closes its page's socket */
  close() { if (this.readyState !== 1) return; this.out([{ t: 'cli', cid: this.cid, op: 'close' }]); this.gone(); }
  /** Closed from there (the page left, or the link dropped) */
  gone() { if (this.readyState !== 1) return; this.readyState = 3; this.emit('close'); }
  /** A message from the page */
  received(text: string) { if (this.readyState === 1) this.emit('message', Buffer.from(text)); }
}

/** What the worker relays of its page's socket (a `ws` WebSocket) */
export interface PageSocket { send(data: string): void; close(code?: number, reason?: string): void; on(ev: 'message', f: (raw: Buffer | string) => void): unknown; on(ev: 'close', f: () => void): unknown }

/** The worker's end: each page socket relayed while joined; cut, they close (and reopen on this shelter) */
export class PageRelay {
  private pages = new Map<string, PageSocket>();
  private pieces = new Pieces();
  constructor(private out: (frames: Frame[]) => void) {}
  get size() { return this.pages.size; }
  add(ws: PageSocket) {
    const cid = randomBytes(6).toString('hex');
    this.pages.set(cid, ws);
    this.out([{ t: 'cli', cid, op: 'open' }]);
    ws.on('message', raw => {
      if (!this.pages.has(cid)) return;
      const d = String(raw), frames = cliFrames(cid, d);
      if (frames.length) this.out(frames); else ws.send(tooBig(d));
    });
    ws.on('close', () => { if (this.pages.delete(cid)) this.out([{ t: 'cli', cid, op: 'close' }]); this.pieces.drop(cid); });
  }
  /** A `cli` frame from the master */
  frame(f: Frame) {
    const cid = String(f.cid), ws = this.pages.get(cid);
    if (!ws) return;
    if (f.op === 'close') { this.pages.delete(cid); this.pieces.drop(cid); ws.close(4001, 'master'); return; }
    const text = this.pieces.take(f);
    if (text !== undefined) ws.send(text);
  }
  /** The link dropped: every relayed page closes, and reopens on this shelter */
  closeAll() { for (const [cid, ws] of [...this.pages]) { this.pages.delete(cid); ws.close(4002, 'split'); } }
}
