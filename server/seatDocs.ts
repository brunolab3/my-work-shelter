// The shared state's documents on each side of a seat link (plans/2026-12-27-seats-copies-and-rooms.md, Part 0;
// server/seatBackup.ts keeps and replays them). The shelter document leaves out what belongs to one computer: each
// room's folder and the repos root; a repo room carries its GitHub repo instead, so each seat finds its own clone.
// A worker keeps its stores equal to its backup (read-only while joined: its pages are the master's), works from them
// while split with every change journalled, and sends the journal on rejoin; its own shelter from before the takeover
// is set aside once (DATOS/own-shelter.json) and given back when it stops working for the master.
import path from 'node:path';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { Backup, Journal, type Change, type Doc, type Rejoin } from './seatBackup.ts';
import type { ShelterState } from './state.ts';

type Rooms = ShelterState['rooms'];
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

/** The shelter as the seats share it: no folders, no repos root; a repo room says its GitHub repo */
export function shelterOut(e: ShelterState, repoOf: (roomId: string) => string | undefined): unknown {
  const { reposRoot, ...rest } = clone(e);
  const strip = (r: Rooms[number]) => { const repo = r.repo ?? (r.type === 'repo' ? repoOf(r.id) : undefined); delete r.path; delete r.folder; return repo ? { ...r, repo } : r; };
  return { ...rest, rooms: rest.rooms.map(strip), hidden: rest.hidden?.map(o => ({ ...o, room: strip(o.room) })) };
}

/** A shared shelter made this computer's: each room keeps its folder here (by id, else its repo's clone), the repos root
 *  stays this computer's; a repo with no clone here is a room with no folder (it runs elsewhere) */
export function shelterIn(shared: unknown, mine: ShelterState, cloneOf: (repo: string) => string | undefined, sanitize: (e: unknown) => ShelterState): ShelterState {
  const s = clone(shared) as ShelterState;
  const here = new Map([...mine.rooms, ...(mine.hidden ?? []).map(o => o.room)].map(r => [r.id, r]));
  const place = (r: Rooms[number]) => {
    const had = here.get(r.id), p = (had?.path && (!r.repo || !had.repo || had.repo.toLowerCase() === r.repo.toLowerCase()) ? had.path : undefined) ?? (r.repo ? cloneOf(r.repo) : undefined);
    if (p) r.path = p; else delete r.path;
    return r;
  };
  s.rooms = (s.rooms ?? []).map(place);
  if (s.hidden) s.hidden = s.hidden.map(o => ({ ...o, room: place(o.room) }));
  s.reposRoot = mine.reposRoot;
  return sanitize(s);
}

/** The worker's side of the shared state: its backup, its stores kept equal to it, the journal while split */
export class WorkerSync {
  readonly backup: Backup;
  readonly journal: Journal;
  private timer?: NodeJS.Timeout;
  private ownFile: string;
  constructor(private o: {
    dir: string;
    // this shelter's stores, as documents (the shelter's `set` makes the shared one this computer's: shelterIn)
    docs: Map<string, Doc>;
    // its own shelter before the takeover, as it is in memory (taken once) and given back
    own: { take(): Record<string, unknown>; give(v: Record<string, unknown>): void };
    now?: () => number;
    log?(text: string): void;
  }) {
    this.backup = new Backup(path.join(o.dir, 'seat-backup'));
    this.journal = new Journal(path.join(o.dir, 'seat-journal.json'), o.docs, o.now);
    this.ownFile = path.join(o.dir, 'own-shelter.json');
  }
  /** Once every store is ready (server/main.ts): restarted while split, the journal goes on from the stores as they are */
  begin() { if (this.journal.open) { this.journal.start(); this.watch(); } }
  /** What the hello says of the backup */
  hello() { return { shelter: this.backup.shelter, sseq: this.backup.sseq, journal: this.journal.entries.length }; }
  /** The master's changes: into the backup and, joined, into this shelter's stores; false: one is missing */
  changes(list: Change[]): boolean {
    const ok = this.backup.apply(list);
    if (!this.journal.open) for (const doc of new Set(list.map(c => c.doc))) this.adopt(doc);
    return ok;
  }
  /** A whole snapshot from the master (the first one sets this shelter's own aside) */
  snapshot(s: { shelter: string; sseq: number; docs: Record<string, unknown> }, at = Date.now()) {
    if (!existsSync(this.ownFile)) {
      writeFileSync(this.ownFile + '.tmp', JSON.stringify(this.o.own.take()), { mode: 0o600 });
      renameSync(this.ownFile + '.tmp', this.ownFile);
    }
    this.backup.replace(s, at);
    if (!this.journal.open) for (const doc of Object.keys(s.docs)) this.adopt(doc);
  }
  private adopt(doc: string) {
    const d = this.o.docs.get(doc), v = this.backup.docs[doc];
    if (d && v !== undefined) { try { d.set(v); } catch (e) { this.o.log?.(`worker: the master's ${doc}: ${(e as Error).message}`); } }
  }
  /** Split: from now on this shelter's own writes are journalled */
  split() {
    if (this.backup.shelter === undefined) return;   // never joined: nothing to journal against
    this.journal.poll();
    this.journal.start();
    this.watch();
  }
  private watch() {
    clearInterval(this.timer);
    this.timer = setInterval(() => this.journal.poll(), 1000);
    this.timer.unref();
  }
  /** The master replayed the journal: emptied, and the stores follow the master again */
  rejoined() {
    this.journal.poll();
    clearInterval(this.timer); this.timer = undefined;
    this.journal.done();
    for (const doc of Object.keys(this.backup.docs)) this.adopt(doc);
  }
  /** It stopped working for the master: its own shelter back, the backup and journal gone */
  leave() {
    clearInterval(this.timer); this.timer = undefined;
    try { this.o.own.give(JSON.parse(readFileSync(this.ownFile, 'utf8'))); rmSync(this.ownFile, { force: true }); } catch { /* never set aside */ }
    this.journal.done();
    this.backup.erase();
  }
  stop() { clearInterval(this.timer); }
}

/** The rejoin notice's counts */
export const rejoinCounts = (r: Rejoin) => ({ applied: r.applied.length, overridden: r.overridden.length + r.dropped.length, both: r.both ?? 0 });
