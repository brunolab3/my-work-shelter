// The seat link's socket (plans/2026-12-26-shared-shelter-seats.md, «Transport»): TLS 1.3 with the seat's pre-shared
// key from pairing (server/seatPairing.ts) as its only credential, both ways: a worker that doesn't hold the key can't
// finish the handshake, and neither can a «master» that doesn't, so nothing (no frame, no token) reaches an end that
// hasn't proven it. ECDHE on top of the PSK gives forward secrecy. The PSK's identity is the seat's id. It runs on any
// carrier: the local network, or 127.0.0.1 through an SSH forward.
import tls from 'node:tls';
import type { Duplex } from 'node:stream';

const SEAT = /^[0-9a-f]{12}$/;
const keyOf = (psk: string) => Buffer.from(psk, 'hex');

/** The master's listener: `pskOf(seat)` gives a known seat's key (undefined: refused); `onSeat` gets each socket once
 *  the handshake is done, with its seat */
export function seatServer(pskOf: (seat: string) => string | undefined, onSeat: (socket: tls.TLSSocket, seat: string) => void): tls.Server {
  const seats = new WeakMap<object, string>();
  const srv = tls.createServer({
    minVersion: 'TLSv1.3',
    pskCallback: (socket, identity) => {
      const psk = SEAT.test(identity) ? pskOf(identity) : undefined;
      if (!psk) return null;
      seats.set(socket, identity);
      return keyOf(psk);
    },
    // a handshake that stalls (an unauthenticated peer holding the socket) is dropped
    handshakeTimeout: 10_000,
  }, socket => { const seat = seats.get(socket); if (seat) onSeat(socket, seat); else socket.destroy(); });
  srv.on('tlsClientError', () => {});
  return srv;
}

/** The worker's dialer: a TLS socket to the master's listener; it emits `secureConnect` once the master proved the key */
export const dialSeat = (o: { host: string; port: number; seat: string; psk: string }) => (): Duplex =>
  tls.connect({ host: o.host, port: o.port, minVersion: 'TLSv1.3', pskCallback: () => ({ psk: keyOf(o.psk), identity: o.seat }), checkServerIdentity: () => undefined });
