// Connecting two shelters from their screens (plans/2026-12-26-shared-shelter-seats.md, «Connect screen»). On the one
// that will be the worker, «Let another shelter connect» opens, for 10 minutes, the pairing listener
// (server/seatPairing.ts) and a discovery beacon: a UDP socket on the same port number that answers a master's
// broadcast probe with this shelter's name. A takeover request blocks its screen with the master's name and the code
// (TakeoverDialog); accepted, the seat's key and the master's address go into DATOS/helper.json (only this account
// reads it) and the shelter becomes its worker. On the master, «Connect a worker» finds shelters that are open on the
// local network (or takes an address: one on Tailscale, say) and shows the same code while the other screen decides.
import dgram from 'node:dgram';
import os from 'node:os';
import path from 'node:path';
import { renameSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { PAIRING_PORT, PairingListener, type Paired, type TakeoverRequest } from './seatPairing.ts';
import { machineName } from '../shared/helpers.ts';
import { eraseSecret, saveSecret } from './integrations/keychain.ts';

/** The worker's copy of its seat key: the keychain (macOS) or DPAPI (Windows), never DATOS/helper.json */
export const seatKeyAccount = (seat: string) => `seat.${seat}`;

// how long «Let another shelter connect» stays on
export const OPEN_MS = 10 * 60_000;

/** A shelter open to connect, as a master's probe found it */
export interface Found { name: string; host: string; port: number }

/** The beacon: answers probes while the offer is open. Only a name and a port, never anything of the shelter */
export class Beacon {
  private sock?: dgram.Socket;
  constructor(private o: { name(): string; port(): number; udpPort?: number; host?: string }) {}
  async start() {
    if (this.sock) return;
    const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    s.on('message', (msg, from) => {
      let j: any; try { j = JSON.parse(String(msg)); } catch { return; }
      if (j?.t !== 'work-shelter?') return;
      s.send(JSON.stringify({ t: 'work-shelter', name: this.o.name(), port: this.o.port() }), from.port, from.address);
    });
    s.on('error', () => {});
    await new Promise<void>((ok, ko) => { s.once('error', ko); s.bind(this.o.udpPort ?? PAIRING_PORT, this.o.host ?? '0.0.0.0', () => { s.off('error', ko); ok(); }); });
    this.sock = s;
  }
  stop() { try { this.sock?.close(); } catch { /* closed */ } this.sock = undefined; }
}

/** The master's probe: a broadcast on the local network (and this computer), the answers gathered for a moment */
export async function discover(o: { udpPort?: number; ms?: number; targets?: string[] } = {}): Promise<Found[]> {
  const s = dgram.createSocket('udp4');
  const found = new Map<string, Found>();
  s.on('message', (msg, from) => {
    let j: any; try { j = JSON.parse(String(msg)); } catch { return; }
    const port = Number(j?.port);
    if (j?.t !== 'work-shelter' || !Number.isInteger(port) || port <= 0 || port > 65535) return;
    // one shelter answers once per address it has (loopback, Wi-Fi...): the first answer stands
    const name = machineName(j.name, from.address);
    if (![...found.values()].some(f => f.name === name && f.port === port)) found.set(`${from.address}:${port}`, { name, host: from.address, port });
  });
  s.on('error', () => {});
  await new Promise<void>(ok => s.bind(0, () => ok()));
  s.setBroadcast(true);
  const probe = Buffer.from(JSON.stringify({ t: 'work-shelter?' }));
  for (const h of o.targets ?? ['255.255.255.255', ...broadcastAddresses(), '127.0.0.1']) s.send(probe, o.udpPort ?? PAIRING_PORT, h);
  await new Promise(r => setTimeout(r, o.ms ?? 1500));
  s.close();
  return [...found.values()];
}
// each local IPv4 network's own broadcast address (some routers drop 255.255.255.255)
function broadcastAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) for (const a of list ?? []) {
    if (a.family !== 'IPv4' || a.internal) continue;
    const ip = a.address.split('.').map(Number), mask = a.netmask.split('.').map(Number);
    out.push(ip.map((b, i) => (b & mask[i]) | (~mask[i] & 255)).join('.'));
  }
  return [...new Set(out)];
}

/** The pending takeover as its screen shows it */
export interface TakeoverShown { id: string; name: string; from: string; code: string }

/** «Let another shelter connect» on the worker-to-be: the pairing listener and the beacon, for OPEN_MS; one request at a
 *  time, shown until it is answered, it times out or the master gives up */
export class ConnectOffer {
  private listener: PairingListener;
  private beacon: Beacon;
  private timer?: NodeJS.Timeout;
  private req?: TakeoverRequest & { id: string };
  private n = 0;
  until?: number;
  constructor(private o: { name(): string; port?: number; udpPort?: number; host?: string; onChange(): void; openMs?: number }) {
    this.listener = new PairingListener({ name: o.name, port: o.port, host: o.host, onRequest: r => this.request(r), onGone: () => this.drop() });
    this.beacon = new Beacon({ name: o.name, port: () => this.listener.port(), udpPort: o.udpPort ?? o.port, host: o.host });
  }
  get open() { return this.listener.open; }
  async start() {
    await this.listener.start();
    await this.beacon.start().catch(() => {});   // without discovery, an address still works
    clearTimeout(this.timer);
    this.until = Date.now() + (this.o.openMs ?? OPEN_MS);
    this.timer = setTimeout(() => this.stop(), this.o.openMs ?? OPEN_MS);
    this.timer.unref();
    this.o.onChange();
  }
  stop() {
    clearTimeout(this.timer); this.until = undefined;
    this.listener.stop(); this.beacon.stop();
    this.req?.refuse(); this.req = undefined;
    this.o.onChange();
  }
  port() { return this.listener.port(); }
  shown(): TakeoverShown | undefined { const r = this.req; return r && { id: r.id, name: r.name, from: r.from, code: r.code }; }
  private request(r: TakeoverRequest) { this.req = { ...r, id: String(++this.n) }; this.o.onChange(); }
  private drop() { this.req = undefined; this.o.onChange(); }
  /** The Overseer's answer on this screen: accepted, `keep` stores the seat (its key, the master's address) before the
   *  master hears it, and the offer closes; if storing fails, the master hears «refused» and this throws */
  async answer(id: string, accept: boolean, keep?: (p: Paired & { from: string; linkPort: number }) => Promise<void>): Promise<(Paired & { from: string; linkPort: number }) | undefined> {
    const r = this.req;
    if (!r || r.id !== id) return undefined;
    this.req = undefined;
    if (!accept) { r.refuse(); this.o.onChange(); return undefined; }
    try {
      const p = await r.accept(async x => keep?.({ ...x, from: r.from, linkPort: r.linkPort }));
      return { ...p, from: r.from, linkPort: r.linkPort };
    } finally { this.stop(); }
  }
}

/** The worker's seat, written once accepted: its key in the keychain; in DATOS/helper.json (0600) the seat, where its
 *  master is and, optionally, the SSH target to reach it through (then the link goes over the forward's local end) */
export async function writeSeat(data: string, p: Paired & { from: string; linkPort: number }, ssh?: string) {
  await saveSecret(seatKeyAccount(p.seat), p.psk);
  const file = path.join(data, 'helper.json');
  let had: Record<string, unknown> = {};
  try { had = JSON.parse(readFileSync(file, 'utf8')); } catch { /* none */ }
  delete had.psk;
  const seat = { ...had, seat: p.seat, host: p.from, linkPort: p.linkPort, masterPort: p.linkPort, masterName: p.name, ...ssh ? { master: ssh } : {} };
  if (!ssh) delete (seat as Record<string, unknown>).master;
  secretFile(file, seat);
}
// a fresh file renamed over the old one: an existing helper.json made by hand (0644) never keeps a key readable by others
function secretFile(file: string, j: unknown) {
  rmSync(file + '.tmp', { force: true });
  writeFileSync(file + '.tmp', JSON.stringify(j, null, 2), { mode: 0o600 });
  renameSync(file + '.tmp', file);
}
/** Leaving (or removed by) the master: the seat and its cache go, and this shelter is on its own again */
export function forgetSeat(data: string) {
  const file = path.join(data, 'helper.json');
  try {
    const j = JSON.parse(readFileSync(file, 'utf8'));
    if (typeof j.seat === 'string' && /^[0-9a-f]{12}$/.test(j.seat)) eraseSecret(seatKeyAccount(j.seat)).catch(() => {});
    for (const k of ['seat', 'psk', 'host', 'linkPort', 'masterPort', 'master', 'masterName']) delete j[k];
    secretFile(file, j);
  } catch { /* none */ }
  rmSync(path.join(data, 'seat-cache.json'), { force: true });
}
