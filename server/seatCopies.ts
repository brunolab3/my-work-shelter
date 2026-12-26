// Copies on every seat (plans/2026-12-27-seats-copies-and-rooms.md, Part 1): each linked seat keeps a copy of every
// conversation of the shelter (its Claude Code transcript and sidecar folder; the worktree's state follows in
// server/seatSnapshot.ts), so «Continue here» on a down seat's conversation resumes it with its whole history. Copies
// go only over the authenticated seat link, one way (the seat running a conversation to the others; the master, the
// hub of the star, keeps every worker's and forwards them), in the background: paced to a byte budget, sent only while
// the link has nothing else queued, after each turn and when a link comes up, with no turn ever waiting on them. Each
// file is synced by offset: the sender offers its size and the hash of its first 4 KB, the receiver answers what it
// has (0 if the start changed), and the bytes after that follow in chunks; a cut just offers again. Stored in
// DATOS/seat-copies/<owner>/<session>/ (folders 0700, files 0600), within limits (per conversation, per store) and
// kept 14 days after the conversation closed. A per-seat switch turns copying off both ways and erases what it held.
import path from 'node:path';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, appendFileSync, lstatSync } from 'node:fs';
import type { Frame } from './linkFrames.ts';
import { BUNDLE_MAX, workOf, type Work } from './seatSnapshot.ts';

/** What a copy says about its conversation */
export interface CopyMeta {
  sid: string;
  // the seat that runs it ('' the master) and its Claude Code id, folder and worktree there
  owner: string;
  claudeId: string;
  cwd: string;
  worktree?: string;
  repo?: string;
  roomId?: string;
  title?: string;
  state: string;
  updated: number;
  closedAt?: number;
  // over the per-conversation limit: no longer copied (Continue here falls back to the handover)
  over?: boolean;
  // its worktree's state as last snapshotted (server/seatSnapshot.ts): the bundle is file `b`
  work?: Work;
}

export const LIMITS = { conversation: 50 * 1024 * 1024, store: 2 * 1024 * 1024 * 1024, keepMs: 14 * 86_400_000 };
const CHUNK = 32 * 1024;
const ACK_EVERY = 256 * 1024;
const SID = /^[\w-]{1,64}$/, OWNER = /^([0-9a-f]{12})?$/;

/** A copy's file name: `t` (the transcript), `s/<path>` (a sidecar file), `b` (the worktree's bundle) */
export function fileOk(file: unknown): file is string {
  if (file === 't' || file === 'b') return true;
  if (typeof file !== 'string' || !file.startsWith('s/') || file.length > 300) return false;
  const parts = file.slice(2).split('/');
  return parts.length <= 6 && parts.every(p => /^[\w.-]{1,120}$/.test(p) && p !== '.' && p !== '..');
}
const head = (p: string, size: number) => {
  if (!size) return '';
  const b = Buffer.alloc(Math.min(4096, size)), fd = openSync(p, 'r');
  try { readSync(fd, b, 0, b.length, 0); } finally { closeSync(fd); }
  return createHash('sha256').update(b).digest('base64url');
};

/** The receiving side: what this seat holds of the others' conversations */
export class CopyStore {
  constructor(readonly dir: string, private limits = LIMITS, private now = () => Date.now()) {}
  /** A conversation's copy: its folder (transcript.jsonl, sidecar/, work.bundle) and its meta, if held */
  get(owner: string, sid: string): { dir: string; meta: CopyMeta; files: Record<string, { have: number; head: string }> } | undefined {
    if (!OWNER.test(owner) || !SID.test(sid)) return undefined;
    const dir = this.folder(owner, sid);
    try { const j = JSON.parse(readFileSync(path.join(dir, 'meta.json'), 'utf8')); return { dir, meta: j.meta, files: j.files ?? {} }; } catch { return undefined; }
  }
  /** Every copy held, any owner */
  list(): { owner: string; sid: string; meta: CopyMeta }[] {
    const out: { owner: string; sid: string; meta: CopyMeta }[] = [];
    for (const o of this.names(this.dir)) for (const sid of this.names(path.join(this.dir, o))) { const c = this.get(o === '_' ? '' : o, sid); if (c) out.push({ owner: o === '_' ? '' : o, sid, meta: c.meta }); }
    return out;
  }
  /** The copy of the conversation with this Claude Code id, if any */
  byClaude(claudeId: string) { return this.list().find(c => c.meta.claudeId === claudeId); }
  pathOf(owner: string, sid: string, file: string) { return path.join(this.folder(owner, sid), file === 't' ? 'transcript.jsonl' : file === 'b' ? 'work.bundle' : path.join('sidecar', ...file.slice(2).split('/'))); }
  private names(d: string) { try { return readdirSync(d).filter(n => !n.startsWith('.')); } catch { return []; } }
  private folder(owner: string, sid: string) { return path.join(this.dir, owner || '_', sid); }
  private saveMeta(owner: string, sid: string, meta: CopyMeta, files: Record<string, { have: number; head: string }>) {
    const dir = this.folder(owner, sid);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(path.join(dir, 'meta.json.tmp'), JSON.stringify({ meta, files }), { mode: 0o600 });
    renameSync(path.join(dir, 'meta.json.tmp'), path.join(dir, 'meta.json'));
  }

  /** An offer: what is held of that file (0 when its start changed or it isn't held) */
  offer(f: Frame): Frame | undefined {
    const owner = String(f.owner ?? ''), sid = String(f.sid ?? ''), file = f.file, meta = metaOf(f.meta, owner, sid);
    if (!OWNER.test(owner) || !SID.test(sid) || !fileOk(file) || !meta) return undefined;
    const had = this.get(owner, sid), files = had?.files ?? {};
    const size = Number(f.size), h = typeof f.head === 'string' ? f.head : '';
    if (!Number.isFinite(size) || size < 0) return undefined;
    let have = files[file]?.head === h || (!h && !size) ? Math.min(files[file]?.have ?? 0, size) : 0;
    const p = this.pathOf(owner, sid, file);
    if (have && (!existsSync(p) || statSync(p).size < have)) have = 0;
    files[file] = { have, head: h };
    this.saveMeta(owner, sid, meta, files);
    if (meta.over) return { t: 'copyAck', owner, sid, file, have: size };
    return { t: 'copyAck', owner, sid, file, have };
  }
  /** A chunk: appended where it follows on (0 starts the file again); else what is held, so the sender goes on from it */
  data(f: Frame): Frame | undefined {
    const owner = String(f.owner ?? ''), sid = String(f.sid ?? ''), file = f.file, off = Number(f.off);
    if (!OWNER.test(owner) || !SID.test(sid) || !fileOk(file) || !Number.isInteger(off) || off < 0 || typeof f.d !== 'string') return undefined;
    const c = this.get(owner, sid);
    if (!c || !c.files[file]) return undefined;
    const have = c.files[file].have;
    if (off !== 0 && off !== have) return { t: 'copyAck', owner, sid, file, have };
    const bytes = Buffer.from(f.d, 'base64');
    if (off + bytes.length > (file === 'b' ? BUNDLE_MAX : this.limits.conversation)) { c.meta.over = true; this.saveMeta(owner, sid, c.meta, c.files); return { t: 'copyAck', owner, sid, file, have: Number.MAX_SAFE_INTEGER }; }
    const p = this.pathOf(owner, sid, file);
    mkdirSync(path.dirname(p), { recursive: true, mode: 0o700 });
    // never through a link someone put there
    try { if (lstatSync(p).isSymbolicLink()) rmSync(p); } catch { /* none yet */ }
    if (off === 0) writeFileSync(p, bytes, { mode: 0o600 }); else appendFileSync(p, bytes, { mode: 0o600 });
    c.files[file].have = off + bytes.length;
    this.saveMeta(owner, sid, c.meta, c.files);
    const done = f.last === true;
    return done || Math.floor(c.files[file].have / ACK_EVERY) > Math.floor(have / ACK_EVERY) ? { t: 'copyAck', owner, sid, file, have: c.files[file].have } : undefined;
  }
  /** Copies of closed conversations past the retention, then the oldest past the store's limit */
  sweep() {
    const now = this.now();
    const all = this.list().map(c => ({ ...c, size: dirSize(this.folder(c.owner, c.sid)) }));
    for (const c of all) if (c.meta.closedAt && now - c.meta.closedAt > this.limits.keepMs) this.erase(c.owner, c.sid);
    let left = all.filter(c => existsSync(this.folder(c.owner, c.sid)));
    let total = left.reduce((n, c) => n + c.size, 0);
    left = left.sort((a, b) => (a.meta.closedAt ? 0 : 1) - (b.meta.closedAt ? 0 : 1) || a.meta.updated - b.meta.updated);
    for (const c of left) { if (total <= this.limits.store) break; this.erase(c.owner, c.sid); total -= c.size; }
  }
  erase(owner: string, sid: string) { rmSync(this.folder(owner, sid), { recursive: true, force: true }); }
  /** Every copy of one seat's conversations (it was removed), or all of them (copying off, or this seat left) */
  eraseOwner(owner: string) { rmSync(path.join(this.dir, owner || '_'), { recursive: true, force: true }); }
  eraseAll() { rmSync(this.dir, { recursive: true, force: true }); }
}
function dirSize(d: string): number {
  let n = 0;
  for (const x of (() => { try { return readdirSync(d, { withFileTypes: true }); } catch { return []; } })()) { const p = path.join(d, x.name); n += x.isDirectory() ? dirSize(p) : (() => { try { return statSync(p).size; } catch { return 0; } })(); }
  return n;
}
function metaOf(v: any, owner: string, sid: string): CopyMeta | undefined {
  if (!v || typeof v !== 'object' || typeof v.claudeId !== 'string' || !SID.test(v.claudeId) || typeof v.cwd !== 'string') return undefined;
  const s = (x: unknown, n: number) => (typeof x === 'string' ? x.slice(0, n) : undefined);
  return {
    sid, owner, claudeId: v.claudeId, cwd: v.cwd.slice(0, 1000), worktree: s(v.worktree, 120), repo: typeof v.repo === 'string' && /^[\w.-]+\/[\w.-]+$/.test(v.repo) ? v.repo : undefined,
    roomId: s(v.roomId, 120), title: s(v.title, 200), state: s(v.state, 20) ?? 'closed', updated: Number(v.updated) || 0, closedAt: Number(v.closedAt) || undefined, over: v.over === true || undefined, work: workOf(v.work),
  };
}

/** One file to keep copied on a peer: where it is here and the conversation it belongs to */
export interface CopyFile { owner: string; sid: string; file: string; path: string; meta: CopyMeta }

/** The sending side towards one peer: offers, then the bytes it lacks, paced */
export class CopyOut {
  private pos = new Map<string, { f: CopyFile; size: number; at?: number }>();
  private order: string[] = [];
  private tokens = 0;
  private timer?: NodeJS.Timeout;
  constructor(private o: { send(f: Frame): boolean; backlog(): number; budget?: number; tickMs?: number }) {
    const ms = o.tickMs ?? 100;
    this.timer = setInterval(() => this.tick(ms), ms);
    this.timer.unref();
  }
  stop() { clearInterval(this.timer); this.pos.clear(); this.order = []; }
  /** Keeps this file copied: offered now with its size and first bytes' hash */
  offer(f: CopyFile) {
    let size = 0;
    try { const st = statSync(f.path); if (!st.isFile()) return; size = st.size; } catch { return; }
    const k = `${f.owner}|${f.sid}|${f.file}`, had = this.pos.get(k);
    if (had && had.size === size && had.at === size) return;   // nothing new
    this.pos.set(k, { f, size, at: undefined });
    if (!this.order.includes(k)) this.order.push(k);
    this.o.send({ t: 'copyOffer', owner: f.owner, sid: f.sid, file: f.file, size, head: head(f.path, size), meta: f.meta });
  }
  /** The peer's answer: what it has */
  ack(a: Frame) {
    const k = `${a.owner}|${a.sid}|${a.file}`, p = this.pos.get(k);
    if (!p) return;
    const have = Number(a.have);
    p.at = Number.isFinite(have) && have >= 0 ? Math.min(have, p.size) : 0;
  }
  /** Everything offered is on the peer */
  get idle() { return [...this.pos.values()].every(p => p.at !== undefined && p.at >= p.size); }
  private tick(ms: number) {
    const budget = this.o.budget ?? 256 * 1024;
    this.tokens = Math.min(budget, this.tokens + budget * ms / 1000);
    while (this.tokens >= Math.min(CHUNK, budget) && this.o.backlog() < 256 * 1024) {
      const k = this.order.find(x => { const p = this.pos.get(x); return p && p.at !== undefined && p.at < p.size; });
      if (!k) return;
      const p = this.pos.get(k)!, n = Math.min(CHUNK, p.size - p.at!);
      const b = Buffer.alloc(n);
      try { const fd = openSync(p.f.path, 'r'); try { readSync(fd, b, 0, n, p.at!); } finally { closeSync(fd); } }
      catch { this.pos.delete(k); this.order = this.order.filter(x => x !== k); continue; }
      const last = p.at! + n >= p.size;
      if (!this.o.send({ t: 'copyData', owner: p.f.owner, sid: p.f.sid, file: p.f.file, off: p.at, d: b.toString('base64'), ...last ? { last: true } : {} })) return;
      p.at! += n; this.tokens -= n;
      if (last) this.order = this.order.filter(x => x !== k);
    }
  }
}

/** A conversation's transcript and sidecar files on this computer, as copies to offer */
export function conversationFiles(meta: CopyMeta, transcript: string | undefined, limit = LIMITS.conversation, bundle?: string): CopyFile[] {
  if (!transcript) return [];
  const out: CopyFile[] = [{ owner: meta.owner, sid: meta.sid, file: 't', path: transcript, meta }];
  // its work's bundle, when its last snapshot made one (it has its own limit: server/seatSnapshot.ts)
  const work = meta.work?.bundled && bundle && existsSync(bundle) ? [{ owner: meta.owner, sid: meta.sid, file: 'b', path: bundle, meta }] : [];
  const side = path.join(path.dirname(transcript), meta.claudeId);
  const walk = (d: string, rel: string[], depth: number) => {
    if (depth > 5 || out.length > 500) return;
    for (const x of (() => { try { return readdirSync(d, { withFileTypes: true }); } catch { return []; } })()) {
      if (x.isSymbolicLink()) continue;
      const r = [...rel, x.name], file = 's/' + r.join('/');
      if (x.isDirectory()) walk(path.join(d, x.name), r, depth + 1);
      else if (x.isFile() && fileOk(file)) out.push({ owner: meta.owner, sid: meta.sid, file, path: path.join(d, x.name), meta });
    }
  };
  walk(side, [], 0);
  const total = out.reduce((n, f) => { try { return n + statSync(f.path).size; } catch { return n; } }, 0);
  if (total > limit) return [{ ...out[0], meta: { ...meta, over: true } }, ...work];
  return [...out, ...work];
}

/** A seat's copies: what it keeps of others', and what it sends to each peer (the master forwards each worker's to the rest) */
export class SeatCopies {
  readonly store: CopyStore;
  private peers = new Map<string, CopyOut>();
  private soon = new Map<string, NodeJS.Timeout>();
  private settingsFile: string;
  private sweeper: NodeJS.Timeout;
  on: boolean;
  private get forwards() { const f = this.o.forward; return typeof f === 'function' ? f() : !!f; }
  constructor(private o: {
    dir: string;
    // this seat's own conversations to copy out (on a worker, the ones it runs), as files
    local(): CopyFile[][];
    // one of them, by session id
    localOne(sid: string): CopyFile[] | undefined;
    // the master: forwards what one worker sends to the other workers (asked each time: a shelter can become a worker)
    forward?: boolean | (() => boolean);
    budget?: number; debounceMs?: number; tickMs?: number; limits?: typeof LIMITS;
  }) {
    this.store = new CopyStore(path.join(o.dir, 'seat-copies'), o.limits);
    this.settingsFile = path.join(o.dir, 'seat-copies.json');
    let off = false;
    try { off = JSON.parse(readFileSync(this.settingsFile, 'utf8')).off === true; } catch { /* on by default */ }
    this.on = !off;
    this.sweeper = setInterval(() => { try { this.store.sweep(); } catch { /* next hour */ } }, 3_600_000);
    this.sweeper.unref();
  }
  /** The per-seat switch: off stops copying both ways and erases what this seat held */
  set(on: boolean) {
    this.on = on;
    mkdirSync(this.o.dir, { recursive: true, mode: 0o700 });
    writeFileSync(this.settingsFile, JSON.stringify({ off: !on }), { mode: 0o600 });
    if (!on) { for (const p of this.peers.values()) p.stop(); this.peers.clear(); this.store.eraseAll(); }
  }
  /** A peer linked (and willing: its own switch on): everything is offered to it */
  up(id: string, link: { write(f: Frame): boolean; backlog: number }, peerOn: boolean) {
    this.down(id);
    if (!this.on || !peerOn) return;
    this.peers.set(id, new CopyOut({ send: f => link.write(f), backlog: () => link.backlog, budget: this.o.budget, tickMs: this.o.tickMs }));
    this.offerAll(id);
  }
  down(id: string) { this.peers.get(id)?.stop(); this.peers.delete(id); }
  private offerAll(id: string) {
    const out = this.peers.get(id);
    if (!out) return;
    for (const files of this.o.local()) for (const f of files) out.offer(f);
    // the master also offers what the other workers sent it
    if (this.forwards) for (const c of this.store.list()) if (c.owner !== id) for (const f of this.heldFiles(c.owner, c.sid)) out.offer(f);
  }
  private heldFiles(owner: string, sid: string): CopyFile[] {
    const c = this.store.get(owner, sid);
    if (!c) return [];
    return Object.keys(c.files).filter(f => c.files[f].have > 0).map(file => ({ owner, sid, file, path: this.store.pathOf(owner, sid, file), meta: c.meta }));
  }
  /** One of this seat's conversations changed (a turn ended): offered to every peer a moment later */
  changed(sid: string) {
    if (!this.on || !this.peers.size) return;
    clearTimeout(this.soon.get(sid));
    const t = setTimeout(() => {
      this.soon.delete(sid);
      const files = this.o.localOne(sid);
      if (files) for (const out of this.peers.values()) for (const f of files) out.offer(f);
    }, this.o.debounceMs ?? 5000);
    t.unref();
    this.soon.set(sid, t);
  }
  /** A copy frame from a peer: kept (and, on the master, passed on to the other workers once a file is whole) */
  frame(from: string, f: Frame, reply: (x: Frame) => void) {
    if (!this.on) return;
    if (f.t === 'copyAck') return void this.peers.get(from)?.ack(f);
    // a worker can only send copies of its own conversations (the master's word on who runs what is the owner)
    if (this.forwards && String(f.owner ?? '') !== from) return;
    const r = f.t === 'copyOffer' ? this.store.offer(f) : f.t === 'copyData' ? this.store.data(f) : undefined;
    if (r) reply(r);
    if (this.forwards && f.t === 'copyData' && f.last === true) {
      const owner = String(f.owner), sid = String(f.sid), file = String(f.file);
      for (const [id, out] of this.peers) if (id !== owner) for (const x of this.heldFiles(owner, sid)) if (x.file === file) out.offer(x);
    }
  }
  /** It has a peer to copy to now */
  get linked() { return this.on && this.peers.size > 0; }
  /** Everything offered has reached every peer (tests, QA) */
  get idle() { return [...this.peers.values()].every(p => p.idle); }
  stop() { clearInterval(this.sweeper); for (const p of this.peers.values()) p.stop(); this.peers.clear(); for (const t of this.soon.values()) clearTimeout(t); }
}

/** The copy frames, both ways (shared/helpers.ts lists them per side) */
export const COPY_FRAMES = ['copyOffer', 'copyAck', 'copyData'] as const;
