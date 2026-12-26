// Pairing two shelters (server/seatPairing.ts) and the TLS link its key opens (server/seatLink.ts), in-process
import { describe, expect, it } from 'vitest';
import net from 'node:net';
import { PairingListener, requestTakeover, sasCode, type TakeoverRequest } from './seatPairing.ts';
import { dialSeat, seatServer } from './seatLink.ts';

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function until(f: () => boolean, ms = 4000) { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) throw new Error('timeout'); await wait(10); } }

async function worker(onRequest: (r: TakeoverRequest) => void) {
  const l = new PairingListener({ name: () => 'Ideapad', onRequest, host: '127.0.0.1', port: 0 });
  await l.start();
  return l;
}

describe('takeover', () => {
  it('both screens show the same code; once the worker accepts both hold the same key, and it opens the TLS link', async () => {
    let req: TakeoverRequest | undefined, masterCode = '';
    const l = await worker(r => { req = r; });
    const asked = requestTakeover({ host: '127.0.0.1', port: l.port(), name: 'MacBook', linkPort: 3780, onCode: c => { masterCode = c; } });
    await until(() => !!req && !!masterCode);
    expect(req!.name).toBe('MacBook');
    expect(req!.linkPort).toBe(3780);
    expect(req!.from).toBe('127.0.0.1');
    expect(req!.code).toMatch(/^\d{6}$/);
    expect(req!.code).toBe(masterCode);
    const mine = await req!.accept();
    const theirs = await asked;
    expect(theirs).toEqual({ seat: mine.seat, name: 'Ideapad', psk: mine.psk });
    expect(mine.name).toBe('MacBook');
    expect(mine.psk).toMatch(/^[0-9a-f]{64}$/);
    l.stop();

    // the key opens the seat's link, both ways proven in the handshake; another key doesn't
    let got = '';
    const srv = seatServer(seat => (seat === theirs.seat ? theirs.psk : undefined), (s, seat) => { got = seat; s.end('hi'); });
    await new Promise<void>(r => srv.listen(0, '127.0.0.1', () => r()));
    const port = (srv.address() as net.AddressInfo).port;
    const ok = dialSeat({ host: '127.0.0.1', port, seat: mine.seat, psk: mine.psk })();
    let secure = false; ok.on('secureConnect', () => { secure = true; }); ok.on('data', () => {}); ok.on('error', () => {});
    await until(() => secure && got === mine.seat);
    const bad = dialSeat({ host: '127.0.0.1', port, seat: mine.seat, psk: 'c'.repeat(64) })();
    let badSecure = false, badClosed = false; bad.on('secureConnect', () => { badSecure = true; }); bad.on('error', () => {}); bad.on('close', () => { badClosed = true; });
    await until(() => badClosed);
    expect(badSecure).toBe(false);
    ok.destroy(); srv.close();
  });

  it('accepted but the key can\'t be stored on the worker: the master hears «refused», so neither side keeps the seat', async () => {
    let req: TakeoverRequest | undefined;
    const l = await worker(r => { req = r; });
    const asked = requestTakeover({ host: '127.0.0.1', port: l.port(), name: 'MacBook', linkPort: 3780, onCode: () => {} });
    await until(() => !!req);
    await expect(req!.accept(async () => { throw new Error('keychain locked'); })).rejects.toThrow('keychain locked');
    await expect(asked).rejects.toThrow('refused');
    l.stop();
  });

  it('refused on the worker: the master hears it and nothing is kept', async () => {
    const l = await worker(r => r.refuse());
    await expect(requestTakeover({ host: '127.0.0.1', port: l.port(), name: 'MacBook', linkPort: 3780, onCode: () => {} })).rejects.toThrow('refused');
    l.stop();
  });

  it('one request at a time: a second one while the first waits is dropped', async () => {
    const reqs: TakeoverRequest[] = [];
    const l = await worker(r => reqs.push(r));
    const first = requestTakeover({ host: '127.0.0.1', port: l.port(), name: 'A', linkPort: 1, onCode: () => {} });
    await until(() => reqs.length === 1);
    await expect(requestTakeover({ host: '127.0.0.1', port: l.port(), name: 'B', linkPort: 1, onCode: () => {} })).rejects.toThrow();
    reqs[0].refuse();
    await expect(first).rejects.toThrow('refused');
    l.stop();
  });

  it('a relay in the middle makes each side show a different code', async () => {
    // the relay pairs with the worker as a «master» and shows the real master a worker of its own
    let workerCode = '', masterCode = '';
    const real = await worker(r => { workerCode = r.code; });
    const fakeWorker = await worker(r => { void requestTakeover({ host: '127.0.0.1', port: real.port(), name: r.name, linkPort: r.linkPort, onCode: () => {} }).catch(() => {}); });
    void requestTakeover({ host: '127.0.0.1', port: fakeWorker.port(), name: 'MacBook', linkPort: 3780, onCode: c => { masterCode = c; } }).catch(() => {});
    await until(() => !!workerCode && !!masterCode);
    expect(workerCode).not.toBe(masterCode);
    real.stop(); fakeWorker.stop();
  });

  it('the code depends on both keys and both nonces', () => {
    const b = (n: number) => Buffer.alloc(32, n), n = (x: number) => Buffer.alloc(16, x);
    const base = sasCode(b(1), b(2), n(3), n(4));
    for (const other of [sasCode(b(9), b(2), n(3), n(4)), sasCode(b(1), b(9), n(3), n(4)), sasCode(b(1), b(2), n(9), n(4)), sasCode(b(1), b(2), n(3), n(9)), sasCode(b(2), b(1), n(3), n(4))]) expect(other).not.toBe(base);
  });
});
