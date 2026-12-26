// Pairing two shelters as master and worker (plans/2026-12-26-shared-shelter-seats.md, «Transport»): the master asks,
// over a plain socket to the worker's pairing listener, to take it over. Both send an X25519 public key and a nonce;
// both show a 6-digit code derived from the two keys and the two nonces (a man in the middle would make each side show
// a different one), and nothing is kept until the worker's Overseer accepts on its own screen. Then both derive the
// same 32-byte pre-shared key (HKDF of the X25519 secret) for the seat's TLS 1.3 link (server/seatLink.ts): no
// certificates, and the key itself never crosses the network.
import net from 'node:net';
import { createHash, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, type KeyObject } from 'node:crypto';
import { FrameLink, type Frame } from './linkFrames.ts';
import { PAIRING_PORT, machineName } from '../shared/helpers.ts';

export { PAIRING_PORT };
// how long a takeover may wait for the worker's Overseer
const ANSWER_MS = 3 * 60_000;

/** What both ends keep of a seat once paired: the PSK's identity is the seat's id */
export interface Paired { seat: string; name: string; psk: string }

// raw 32-byte X25519 public keys on the wire, through JWK (its `x` is the key itself)
const rawPub = (k: KeyObject) => Buffer.from(k.export({ format: 'jwk' }).x!, 'base64url');
const pubOf = (raw: Buffer) => createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: raw.toString('base64url') }, format: 'jwk' });
const hex = (v: unknown, bytes: number) => typeof v === 'string' && new RegExp(`^[0-9a-f]{${bytes * 2}}$`).test(v) ? Buffer.from(v, 'hex') : undefined;

/** The code both screens show: the master's key and nonce first */
export function sasCode(masterPub: Buffer, workerPub: Buffer, masterNonce: Buffer, workerNonce: Buffer): string {
  const h = createHash('sha256').update('work-shelter seat code').update(masterPub).update(workerPub).update(masterNonce).update(workerNonce).digest();
  return String(h.readUInt32BE(0) % 1_000_000).padStart(6, '0');
}

/** The seat's pre-shared key, from the X25519 secret and both nonces */
export function seatPsk(secret: Buffer, masterNonce: Buffer, workerNonce: Buffer): string {
  return Buffer.from(hkdfSync('sha256', secret, Buffer.concat([masterNonce, workerNonce]), 'work-shelter seat psk', 32)).toString('hex');
}

function exchange() {
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  return { pub: rawPub(publicKey), nonce: randomBytes(16), secret: (theirs: Buffer) => diffieHellman({ privateKey, publicKey: pubOf(theirs) }) };
}

export interface TakeoverRequest {
  // the master's name and the address it came from (where the worker will dial its link)
  name: string; from: string; linkPort: number; code: string;
  // `keep` stores the key first (the keychain): only then the master hears «accepted»; if it fails, «refused»
  accept(keep?: (p: Paired) => Promise<void>): Promise<Paired>; refuse(): void;
}

/** The worker's end: listens while «Let another shelter connect» is on, one request at a time */
export class PairingListener {
  private srv?: net.Server;
  private busy = false;
  constructor(private o: { name(): string; onRequest(r: TakeoverRequest): void; onGone?(): void; host?: string; port?: number; answerMs?: number }) {}
  get open() { return !!this.srv?.listening; }
  port() { const a = this.srv?.address(); return a && typeof a === 'object' ? a.port : this.o.port ?? PAIRING_PORT; }
  async start() {
    if (this.srv) return;
    const srv = net.createServer(s => this.accepted(s));
    await new Promise<void>((ok, ko) => { srv.once('error', ko); srv.listen(this.o.port ?? PAIRING_PORT, this.o.host ?? '0.0.0.0', () => { srv.off('error', ko); ok(); }); });
    srv.on('error', () => {});
    this.srv = srv;
  }
  stop() { this.srv?.close(); this.srv = undefined; }

  private accepted(s: net.Socket) {
    if (this.busy) return void s.destroy();
    this.busy = true;
    let done = false;
    const end = () => { if (done) return; done = true; this.busy = false; clearTimeout(timer); };
    const timer = setTimeout(() => { link.close(); }, this.o.answerMs ?? ANSWER_MS);
    timer.unref();
    const me = exchange();
    let answered = false, seen = false;
    const link: FrameLink = new FrameLink(s, {
      types: ['pair'],
      onClose: () => { const was = !answered; end(); if (was && seen) this.o.onGone?.(); },
      onFrame: f => {
        if (seen) return;
        const pub = hex(f.pub, 32), nonce = hex(f.nonce, 16), seat = typeof f.seat === 'string' && /^[0-9a-f]{12}$/.test(f.seat) ? f.seat : undefined;
        const linkPort = Number(f.linkPort);
        if (!pub || !nonce || !seat || !Number.isInteger(linkPort) || linkPort <= 0 || linkPort > 65535) return link.close();
        seen = true;
        link.write({ t: 'pair', name: this.o.name(), pub: me.pub.toString('hex'), nonce: me.nonce.toString('hex') });
        const code = sasCode(pub, me.pub, nonce, me.nonce), name = machineName(f.name, 'Shelter');
        this.o.onRequest({
          name, from: s.remoteAddress?.replace(/^::ffff:/, '') ?? '', linkPort, code,
          accept: async keep => {
            if (answered || !link.open) throw new Error('gone');
            answered = true;
            const p = { seat, name, psk: seatPsk(me.secret(pub), nonce, me.nonce) };
            try { await keep?.(p); }
            catch (e) { link.write({ t: 'refused' }); setTimeout(() => link.close(), 200).unref(); throw e; }
            if (!link.open) throw new Error('gone');
            link.write({ t: 'accepted' });
            setTimeout(() => link.close(), 200).unref();
            return p;
          },
          refuse: () => { if (answered) return; answered = true; link.write({ t: 'refused' }); setTimeout(() => link.close(), 200).unref(); },
        });
      },
    });
  }
}

/** The master's end: asks a worker to be taken over. `onCode` gets the code to show while the worker decides */
export function requestTakeover(o: { host: string; port?: number; name: string; linkPort: number; onCode(code: string): void; answerMs?: number }): Promise<Paired> {
  const me = exchange(), seat = randomBytes(6).toString('hex');
  return new Promise((ok, ko) => {
    let theirs: { pub: Buffer; nonce: Buffer; name: string } | undefined, settled = false;
    const finish = (e?: Error, p?: Paired) => { if (settled) return; settled = true; clearTimeout(timer); link.close(); if (e) ko(e); else ok(p!); };
    const s = net.connect({ host: o.host, port: o.port ?? PAIRING_PORT });
    s.once('error', e => finish(e));
    const timer = setTimeout(() => finish(new Error('timeout')), (o.answerMs ?? ANSWER_MS) + 5000);
    timer.unref();
    const link: FrameLink = new FrameLink(s, {
      types: ['pair', 'accepted', 'refused'],
      onClose: () => finish(new Error(theirs ? 'gone' : 'refused')),
      onFrame: (f: Frame) => {
        if (f.t === 'pair' && !theirs) {
          const pub = hex(f.pub, 32), nonce = hex(f.nonce, 16);
          if (!pub || !nonce) return finish(new Error('bad answer'));
          theirs = { pub, nonce, name: machineName(f.name, 'Shelter') };
          o.onCode(sasCode(me.pub, pub, me.nonce, nonce));
        } else if (f.t === 'accepted' && theirs) finish(undefined, { seat, name: theirs.name, psk: seatPsk(me.secret(theirs.pub), me.nonce, theirs.nonce) });
        else if (f.t === 'refused') finish(new Error('refused'));
      },
    });
    s.once('connect', () => link.write({ t: 'pair', seat, name: o.name, linkPort: o.linkPort, pub: me.pub.toString('hex'), nonce: me.nonce.toString('hex') }));
  });
}
