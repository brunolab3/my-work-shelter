// One source of truth and a backup (plans/2026-12-27-seats-copies-and-rooms.md, Part 0). While linked, the master's
// state is the shelter's: it is kept as named documents (the shelter, the scheduled list, plans, colours…), and every
// change it saves becomes a numbered patch (`sseq`, kept across restarts) that its workers apply to a read-only backup
// on disk. A worker that missed more than the master still holds gets the whole snapshot instead. While split, a worker
// works from its backup as its own state and each change it makes is journalled; on rejoin the journal replays onto the
// master by fixed rules, with nothing left for the Overseer to decide: the latest write wins (the master's clock is the
// reference, each worker's offset learnt at hello), a scheduled message cancelled on either side stays cancelled, one
// already sent stays sent, and additions from both sides are all kept.
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';

/** A place in a document: object keys, and `#<id>` for an item of an array whose items all carry a string `id` */
export type Path = string[];
/** One write: the value at a path, or its removal (`gone`) */
export interface Op { path: Path; value?: unknown; gone?: true }
/** One saved change of the master's state */
export interface Change { sseq: number; doc: string; at: number; ops: Op[] }
/** One change a split worker made to its state, timed by its own clock */
export interface Entry { n: number; at: number; doc: string; op: Op }

/** What a document is to the backup: how to read it and write it here; `scheduled`-like lists name their rules */
export interface Doc {
  get(): unknown;
  set(v: unknown): void;
  // removals of its `#id` items always win and additions are always kept (the scheduled list); else latest write wins
  removalsWin?: boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const keyed = (v: unknown): v is { id: string }[] => Array.isArray(v) && v.length > 0 && v.every(x => isObj(x) && typeof x.id === 'string');
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

/** The writes that turn `a` into `b`, as deep as their keys go (objects by key, id-keyed lists by id; anything else whole) */
export function diff(a: unknown, b: unknown, at: Path = []): Op[] {
  if (same(a, b)) return [];
  if (isObj(a) && isObj(b)) {
    const out: Op[] = [];
    for (const k of Object.keys(a)) if (!(k in b) || b[k] === undefined) { if (a[k] !== undefined) out.push({ path: [...at, k], gone: true }); }
    for (const k of Object.keys(b)) if (b[k] !== undefined) out.push(...diff(a[k], b[k], [...at, k]));
    return out;
  }
  if ((keyed(a) || (Array.isArray(a) && !a.length)) && (keyed(b) || (Array.isArray(b) && !b.length)) && (a.length || b.length)) {
    const bi = new Map(b.map(x => [x.id, x])), ai = new Map(a.map(x => [x.id, x]));
    // the order of an id-keyed list is a write of its own (rooms reordered), kept apart from its items
    const out: Op[] = [];
    for (const x of a) if (!bi.has(x.id)) out.push({ path: [...at, '#' + x.id], gone: true });
    for (const x of b) out.push(...diff(ai.get(x.id), x, [...at, '#' + x.id]));
    const order = (l: { id: string }[]) => l.map(x => x.id).filter(id => ai.has(id) && bi.has(id));
    if (!same(order(a), order(b))) out.push({ path: [...at, '@order'], value: b.map(x => x.id) });
    return out;
  }
  return [{ path: at, value: clone(b) }];
}

/** Writes one op into a document (which it changes and returns); a path through something missing creates it */
export function applyOp(doc: unknown, op: Op): unknown {
  if (!op.path.length) return op.gone ? undefined : clone(op.value);
  const root = isObj(doc) || Array.isArray(doc) ? doc : {};
  let at: any = root;
  for (let i = 0; i < op.path.length - 1; i++) {
    const k = op.path[i], next = op.path[i + 1];
    const child = step(at, k);
    if (child === undefined || (typeof child !== 'object')) {
      const made = next.startsWith('#') || next === '@order' ? [] : {};
      if (!put(at, k, made)) return root;
      at = made;
    } else at = child;
  }
  const last = op.path[op.path.length - 1];
  if (last === '@order') {
    if (Array.isArray(at) && Array.isArray(op.value)) {
      const ids = op.value as string[], pos = (x: any) => { const i = ids.indexOf(x?.id); return i < 0 ? Infinity : i; };
      // the order as written; items it doesn't name keep their place after them
      const sorted = [...at].map((x, i) => ({ x, i })).sort((p, q) => pos(p.x) - pos(q.x) || p.i - q.i).map(p => p.x);
      at.splice(0, at.length, ...sorted);
    }
    return root;
  }
  if (op.gone) { remove(at, last); return root; }
  put(at, last, clone(op.value));
  return root;
}
function step(at: any, k: string): any {
  if (Array.isArray(at) && k.startsWith('#')) return at.find((x: any) => x?.id === k.slice(1));
  return isObj(at) ? at[k] : undefined;
}
function put(at: any, k: string, v: unknown): boolean {
  if (Array.isArray(at)) {
    if (!k.startsWith('#')) return false;
    const id = k.slice(1), i = at.findIndex((x: any) => x?.id === id);
    const item = isObj(v) ? { ...v, id } : v;
    if (i >= 0) at[i] = item; else at.push(item);
    return true;
  }
  if (isObj(at)) { at[k] = v; return true; }
  return false;
}
function remove(at: any, k: string) {
  if (Array.isArray(at) && k.startsWith('#')) { const i = at.findIndex((x: any) => x?.id === k.slice(1)); if (i >= 0) at.splice(i, 1); }
  else if (isObj(at)) delete at[k];
}

const pathKey = (doc: string, p: Path) => [doc, ...p].join('\u0000');
/** Is `a` the same place as `b` or inside it, or `b` inside `a` (a write to either touches the other) */
const overlaps = (a: Path, b: Path) => { const n = Math.min(a.length, b.length); for (let i = 0; i < n; i++) if (a[i] !== b[i]) return false; return true; };

// the changes the master keeps to catch a worker up; past them, a snapshot
export const KEEP = 5000;

/** The master's side: its documents, polled for changes (each store saves on its own; a poll costs a JSON of each),
 *  each change numbered and kept, last writes timed per path for the replay */
export class StateLog {
  sseq = 0;
  readonly shelter: string;
  private prev = new Map<string, unknown>();
  private log: Change[] = [];
  private file: string;
  private meta: string;
  constructor(private dir: string, private docs: Map<string, Doc>, private now = () => Date.now()) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.file = path.join(dir, 'changes.jsonl');
    this.meta = path.join(dir, 'state-log.json');
    let shelter = '';
    try { const j = JSON.parse(readFileSync(this.meta, 'utf8')); this.sseq = Number(j.sseq) || 0; shelter = typeof j.shelter === 'string' ? j.shelter : ''; } catch { /* first time */ }
    this.shelter = /^[0-9a-f]{16}$/.test(shelter) ? shelter : randomBytes(8).toString('hex');
    try {
      for (const l of readFileSync(this.file, 'utf8').split('\n')) { if (!l) continue; try { const c = JSON.parse(l); if (Number.isFinite(c.sseq) && c.sseq <= this.sseq) this.log.push(c); } catch { /* a torn line */ } }
    } catch { /* none yet */ }
    this.log = this.log.slice(-KEEP);
    for (const [k, d] of docs) this.prev.set(k, clone(d.get()));
    this.saveMeta();
  }
  private saveMeta() { writeFileSync(this.meta + '.tmp', JSON.stringify({ sseq: this.sseq, shelter: this.shelter }), { mode: 0o600 }); renameSync(this.meta + '.tmp', this.meta); }
  /** What changed since the last poll, as numbered changes (also kept on disk) */
  poll(): Change[] {
    const out: Change[] = [];
    for (const [k, d] of this.docs) {
      const v = d.get(), ops = diff(this.prev.get(k), v);
      if (!ops.length) continue;
      this.prev.set(k, clone(v));
      out.push(this.record(k, ops));
    }
    return out;
  }
  private record(doc: string, ops: Op[]): Change {
    const c: Change = { sseq: ++this.sseq, doc, at: this.now(), ops };
    this.log.push(c);
    appendFileSync(this.file, JSON.stringify(c) + '\n', { mode: 0o600 });
    if (this.log.length > KEEP * 1.2) {
      this.log = this.log.slice(-KEEP);
      writeFileSync(this.file + '.tmp', this.log.map(x => JSON.stringify(x)).join('\n') + '\n', { mode: 0o600 }); renameSync(this.file + '.tmp', this.file);
    }
    this.saveMeta();
    return c;
  }
  /** The changes after `seen`, or undefined when some are no longer kept (or it is another shelter's backup) */
  since(seen: number, shelter?: string): Change[] | undefined {
    if (shelter !== this.shelter || seen > this.sseq) return undefined;
    if (seen === this.sseq) return [];
    const first = this.log[0]?.sseq ?? this.sseq + 1;
    if (seen + 1 < first) return undefined;
    return this.log.filter(c => c.sseq > seen);
  }
  /** Every document as it is now, with the sequence it is at */
  snapshot(): { shelter: string; sseq: number; docs: Record<string, unknown> } {
    this.poll();
    return { shelter: this.shelter, sseq: this.sseq, docs: Object.fromEntries([...this.docs].map(([k, d]) => [k, clone(d.get())])) };
  }
  /** When the master last wrote this place (or inside it, or around it), if since `after` */
  lastWrite(doc: string, p: Path, after = 0): number | undefined {
    let t: number | undefined;
    for (let i = this.log.length - 1; i >= 0; i--) {
      const c = this.log[i];
      if (c.at <= after) break;
      if (c.doc === doc && c.ops.some(o => overlaps(o.path, p))) { t = c.at; break; }
    }
    return t;
  }

  /** A split worker's journal, replayed in order onto the master's documents (Part 0, «Rejoin resolves itself»).
   *  `offset` turns the worker's clock into the master's; `since` is when it split (master's clock) */
  replay(entries: Entry[], offset: number, since: number): Rejoin {
    const r: Rejoin = { at: this.now(), applied: [], overridden: [], dropped: [] };
    const touched = new Map<string, unknown>();
    for (const e of [...entries].sort((a, b) => a.n - b.n)) {
      const d = this.docs.get(e.doc);
      if (!d) continue;
      const at = e.at + offset, doc = touched.has(e.doc) ? touched.get(e.doc) : clone(d.get());
      const line = { doc: e.doc, path: e.op.path, at };
      const item = d.removalsWin && e.op.path.length === 2 && e.op.path[1].startsWith('#') ? e.op.path : undefined;
      if (item && e.op.gone) {
        // a cancel wins over a pending one; one already gone here (sent, or cancelled too) has nothing to cancel
        if (step(step(doc, item[0]), item[1]) === undefined) { r.dropped.push(line); continue; }
        touched.set(e.doc, applyOp(doc, e.op)); r.applied.push(line); continue;
      }
      if (d.removalsWin && e.op.path.length >= 2 && e.op.path[1].startsWith('#') && !e.op.gone && e.op.path.length > 2 && step(step(doc, e.op.path[0]), e.op.path[1]) === undefined) {
        // an edit to an item the master no longer has (sent or cancelled there): it stays gone
        r.dropped.push(line); continue;
      }
      const master = this.lastWrite(e.doc, e.op.path, since);
      if (master !== undefined && master >= at && !(item && !e.op.gone && step(step(doc, item[0]), item[1]) === undefined)) { r.overridden.push({ ...line, by: master }); continue; }
      touched.set(e.doc, applyOp(doc, e.op)); r.applied.push(line);
    }
    for (const [k, v] of touched) this.docs.get(k)!.set(v);
    this.poll();
    return r;
  }
}

/** What a rejoin did, as the notice and «Last rejoin» tell it */
export interface Rejoin {
  at: number;
  applied: { doc: string; path: Path; at: number }[];
  overridden: { doc: string; path: Path; at: number; by: number }[];
  dropped: { doc: string; path: Path; at: number }[];
  // conversations continued on both seats (two tabs), counted by the caller
  both?: number;
}

/** The worker's side: the master's documents as last received, on disk (0600), with how fresh they are */
export class Backup {
  shelter?: string;
  sseq = 0;
  // the time of the last change applied, and the last time the master said nothing was missing
  asOf?: number;
  confirmed?: number;
  docs: Record<string, unknown> = {};
  constructor(private dir: string) {
    try {
      const j = JSON.parse(readFileSync(path.join(dir, 'backup.json'), 'utf8'));
      this.shelter = typeof j.shelter === 'string' ? j.shelter : undefined; this.sseq = Number(j.sseq) || 0;
      this.asOf = Number(j.asOf) || undefined; this.confirmed = Number(j.confirmed) || undefined;
      for (const f of readdirSync(path.join(dir, 'docs'))) if (f.endsWith('.json')) { try { this.docs[f.slice(0, -5)] = JSON.parse(readFileSync(path.join(dir, 'docs', f), 'utf8')); } catch { /* a torn one waits for the next snapshot */ } }
    } catch { /* none yet */ }
  }
  /** The master's changes in order; false when one is missing (then a snapshot is asked for) */
  apply(list: Change[]): boolean {
    const touched = new Set<string>();
    for (const c of list) {
      if (c.sseq <= this.sseq) continue;
      if (c.sseq !== this.sseq + 1) { this.save(touched); return false; }
      let d = this.docs[c.doc];
      for (const op of c.ops) d = applyOp(d, op);
      this.docs[c.doc] = d; this.sseq = c.sseq; this.asOf = c.at; touched.add(c.doc);
    }
    this.save(touched);
    return true;
  }
  /** A whole snapshot: written beside, then swapped in */
  replace(s: { shelter: string; sseq: number; docs: Record<string, unknown> }, at: number) {
    const fresh = this.dir + '.new';
    rmSync(fresh, { recursive: true, force: true });
    mkdirSync(path.join(fresh, 'docs'), { recursive: true, mode: 0o700 });
    for (const [k, v] of Object.entries(s.docs)) if (/^[\w.-]{1,64}$/.test(k)) writeFileSync(path.join(fresh, 'docs', k + '.json'), JSON.stringify(v), { mode: 0o600 });
    writeFileSync(path.join(fresh, 'backup.json'), JSON.stringify({ shelter: s.shelter, sseq: s.sseq, asOf: at, confirmed: at }), { mode: 0o600 });
    const old = this.dir + '.old';
    rmSync(old, { recursive: true, force: true });
    if (existsSync(this.dir)) renameSync(this.dir, old);
    renameSync(fresh, this.dir);
    rmSync(old, { recursive: true, force: true });
    this.shelter = s.shelter; this.sseq = s.sseq; this.docs = clone(s.docs); this.asOf = at; this.confirmed = at;
  }
  /** The master said it is at `sseq`: if so is this, nothing is missing as of now */
  confirm(sseq: number, at: number) { if (sseq === this.sseq) { this.confirmed = at; this.save(new Set()); } }
  /** «Backup as of 10:42»: when it was last known complete */
  get freshness(): number | undefined { return this.confirmed ?? this.asOf; }
  private save(touched: Set<string>) {
    mkdirSync(path.join(this.dir, 'docs'), { recursive: true, mode: 0o700 });
    for (const k of touched) if (/^[\w.-]{1,64}$/.test(k)) { const f = path.join(this.dir, 'docs', k + '.json'); writeFileSync(f + '.tmp', JSON.stringify(this.docs[k]), { mode: 0o600 }); renameSync(f + '.tmp', f); }
    writeFileSync(path.join(this.dir, 'backup.json'), JSON.stringify({ shelter: this.shelter, sseq: this.sseq, asOf: this.asOf, confirmed: this.confirmed }), { mode: 0o600 });
  }
  erase() { rmSync(this.dir, { recursive: true, force: true }); this.docs = {}; this.sseq = 0; this.shelter = undefined; this.asOf = this.confirmed = undefined; }
}

/** A split worker's writes, in order, from its own documents polled against what they were (on disk, 0600) */
export class Journal {
  private prev = new Map<string, unknown>();
  entries: Entry[] = [];
  since?: number;
  constructor(private file: string, private docs: Map<string, Doc>, private now = () => Date.now()) {
    try {
      const j = JSON.parse(readFileSync(file, 'utf8'));
      this.entries = Array.isArray(j.entries) ? j.entries.filter((e: any) => e && Number.isFinite(e.n) && typeof e.doc === 'string' && Array.isArray(e.op?.path)) : [];
      this.since = Number(j.since) || undefined;
    } catch { /* none */ }
  }
  /** Split: from now on what changes here is journalled */
  start(at = this.now()) {
    this.since ??= at;
    for (const [k, d] of this.docs) this.prev.set(k, clone(d.get()));
    this.save();
  }
  get open() { return this.since !== undefined; }
  poll() {
    if (!this.open) return;
    let n = this.entries.at(-1)?.n ?? 0, any = false;
    for (const [k, d] of this.docs) {
      const v = d.get(), ops = diff(this.prev.get(k), v);
      if (!ops.length) continue;
      this.prev.set(k, clone(v));
      const at = this.now();
      for (const op of ops) this.entries.push({ n: ++n, at, doc: k, op });
      any = true;
    }
    if (any) this.save();
  }
  /** Replayed on the master: emptied */
  done() { this.entries = []; this.since = undefined; this.prev.clear(); this.save(); }
  private save() {
    mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    writeFileSync(this.file + '.tmp', JSON.stringify({ since: this.since, entries: this.entries }), { mode: 0o600 });
    renameSync(this.file + '.tmp', this.file);
  }
}

/** The worker's clock against the master's, from the hello's times: what to add to a worker time */
export const clockOffset = (workerSent: number, masterNow: number, workerGot: number) => Math.round(masterNow - (workerSent + workerGot) / 2);
