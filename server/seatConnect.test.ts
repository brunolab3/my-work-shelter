// The connect screen's server side (server/seatConnect.ts): discovery, the timed offer and its takeover, the seat file
import { afterEach, describe, expect, it } from 'vitest';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { ConnectOffer, discover, forgetSeat, writeSeat } from './seatConnect.ts';
import { requestTakeover } from './seatPairing.ts';
import { helperConfig, tunnelArgs } from './helperMode.ts';
import { keychainMemory, useKeychain } from './integrations/keychain.ts';

const keychain = keychainMemory();
useKeychain(keychain);

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function until(f: () => boolean, ms = 4000) { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) throw new Error('timeout'); await wait(10); } }
async function freePort() { const s = net.createServer(); await new Promise<void>(r => s.listen(0, '127.0.0.1', () => r())); const p = (s.address() as net.AddressInfo).port; await new Promise(r => s.close(r)); return p; }
const offers: ConnectOffer[] = [];
afterEach(() => { for (const o of offers.splice(0)) o.stop(); });

async function open(o: Partial<ConstructorParameters<typeof ConnectOffer>[0]> = {}) {
  const port = await freePort(), changes: number[] = [];
  const offer = new ConnectOffer({ name: () => 'Ideapad', port, host: '127.0.0.1', onChange: () => changes.push(Date.now()), ...o });
  offers.push(offer);
  await offer.start();
  return { offer, port, changes };
}

describe('the connect offer', () => {
  it('closed by default; open, it answers a probe with its name and port only, and closes by itself when its time is up', async () => {
    const port = await freePort();
    expect(await discover({ udpPort: port, ms: 300, targets: ['127.0.0.1'] })).toEqual([]);
    const { offer } = await open({ port, openMs: 600 });
    expect(offer.until).toBeGreaterThan(Date.now());
    expect(await discover({ udpPort: port, ms: 300, targets: ['127.0.0.1'] })).toEqual([{ name: 'Ideapad', host: '127.0.0.1', port }]);
    await until(() => !offer.open, 3000);
    expect(offer.until).toBeUndefined();
    expect(await discover({ udpPort: port, ms: 300, targets: ['127.0.0.1'] })).toEqual([]);
  });

  it('a takeover is shown with the code until answered; accepted, both hold the key and the offer closes', async () => {
    const { offer, port } = await open();
    let code = '';
    const asked = requestTakeover({ host: '127.0.0.1', port, name: 'MacBook', linkPort: 3780, onCode: c => { code = c; } });
    await until(() => !!offer.shown() && !!code);
    const shown = offer.shown()!;
    expect(shown).toMatchObject({ name: 'MacBook', from: '127.0.0.1', code });
    expect(await offer.answer('nope', true)).toBeUndefined();   // another request's id: nothing
    const kept: string[] = [];
    const mine = (await offer.answer(shown.id, true, async p => { kept.push(p.psk); }))!;
    expect(kept).toEqual([mine.psk]);   // stored before the master heard it
    const theirs = await asked;
    expect(mine).toMatchObject({ seat: theirs.seat, psk: theirs.psk, name: 'MacBook', from: '127.0.0.1', linkPort: 3780 });
    expect(offer.open).toBe(false);
    expect(offer.shown()).toBeUndefined();
  });

  it('refused, the master hears it and the offer stays open for another try', async () => {
    const { offer, port } = await open();
    const asked = requestTakeover({ host: '127.0.0.1', port, name: 'MacBook', linkPort: 3780, onCode: () => {} });
    await until(() => !!offer.shown());
    expect(await offer.answer(offer.shown()!.id, false)).toBeUndefined();
    await expect(asked).rejects.toThrow('refused');
    expect(offer.open).toBe(true);
  });

  it('the master gave up: the dialog goes', async () => {
    const { offer, port } = await open();
    const s = net.connect(port, '127.0.0.1');
    await new Promise(r => s.once('connect', r));
    s.write(JSON.stringify({ t: 'pair', seat: 'abcdefabcdef', name: 'X', linkPort: 1, pub: 'a'.repeat(64), nonce: 'b'.repeat(32) }) + '\n');
    await until(() => !!offer.shown()).catch(() => {});
    s.destroy();
    await until(() => !offer.shown());
  });
});

describe('the seat file', () => {
  it('accepted: its key in the keychain, the seat and the master\'s address in a file only this account reads; leaving forgets them and keeps the rest', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'seat-file-'));
    try {
      writeFileSync(path.join(dir, 'helper.json'), JSON.stringify({ reposRoot: '~/code', memoryThreshold: 8000 }));
      writeFileSync(path.join(dir, 'seat-cache.json'), '{}');
      await writeSeat(dir, { seat: 'abcdefabcdef', psk: 'c'.repeat(64), name: 'MacBook', from: '192.168.1.5', linkPort: 3780 });
      expect(statSync(path.join(dir, 'helper.json')).mode & 0o077).toBe(0);
      expect(readFileSync(path.join(dir, 'helper.json'), 'utf8')).not.toContain('c'.repeat(64));
      expect(keychain.data.get('seat.abcdefabcdef')).toBe('c'.repeat(64));
      const c = helperConfig(dir, {});
      expect(c).toMatchObject({ seat: 'abcdefabcdef', psk: '', host: '192.168.1.5', linkPort: 3780, master: undefined });
      // through SSH: the link goes over the forward's local end
      await writeSeat(dir, { seat: 'abcdefabcdef', psk: 'c'.repeat(64), name: 'MacBook', from: '192.168.1.5', linkPort: 3780 }, 'me@100.64.0.1');
      expect(helperConfig(dir, {})).toMatchObject({ master: 'me@100.64.0.1', host: '127.0.0.1' });
      // the forward goes to the master's own link port, the one its authorized_keys line permits (not always 3780)
      await writeSeat(dir, { seat: 'abcdefabcdef', psk: 'c'.repeat(64), name: 'MacBook', from: '192.168.1.5', linkPort: 4780 }, 'me@100.64.0.1');
      expect(tunnelArgs(helperConfig(dir, {}))).toContain('127.0.0.1:4780:127.0.0.1:4780');
      forgetSeat(dir);
      const left = JSON.parse(readFileSync(path.join(dir, 'helper.json'), 'utf8'));
      expect(left).toEqual({ reposRoot: '~/code', memoryThreshold: 8000 });
      expect(existsSync(path.join(dir, 'seat-cache.json'))).toBe(false);
      await until(() => !keychain.data.has('seat.abcdefabcdef'));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
