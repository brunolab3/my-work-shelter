// One source of truth and a backup (server/seatBackup.ts): patches, catch-up, snapshot, journal and the replay's rules
import { describe, expect, it } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { Backup, Journal, StateLog, applyOp, clockOffset, diff, type Doc } from './seatBackup.ts';

const tmp = () => mkdtempSync(path.join(os.tmpdir(), 'ws-backup-'));
/** A document held in a variable, as the stores hold theirs */
function held(v: unknown, o: Partial<Doc> = {}): Doc & { v: any } {
  const d: any = { v, get: () => d.v, set: (x: unknown) => { d.v = x; }, ...o };
  return d;
}
const shelter = () => ({ name: 'Home', settings: { theme: 'dark' }, rooms: [{ id: 'web', name: 'web', floor: 3 }, { id: 'api', name: 'api', floor: 3 }] });

describe('diff and applyOp', () => {
  it('by key and by id, and the order of an id-keyed list apart', () => {
    const a = shelter(), b = shelter();
    b.rooms[0].name = 'Web'; b.rooms.reverse(); b.rooms.push({ id: 'new', name: 'new', floor: 4 }); delete (b.settings as any).theme;
    const ops = diff(a, b);
    expect(ops).toContainEqual({ path: ['settings', 'theme'], gone: true });
    expect(ops).toContainEqual({ path: ['rooms', '#web', 'name'], value: 'Web' });
    expect(ops).toContainEqual({ path: ['rooms', '#new'], value: { id: 'new', name: 'new', floor: 4 } });
    expect(ops).toContainEqual({ path: ['rooms', '@order'], value: ['api', 'web', 'new'] });
    let x: unknown = shelter();
    for (const op of ops) x = applyOp(x, op);
    expect(x).toEqual(b);
  });
  it('nothing for equal documents; a list without ids is written whole', () => {
    expect(diff(shelter(), shelter())).toEqual([]);
    expect(diff({ l: [1, 2] }, { l: [1, 3] })).toEqual([{ path: ['l'], value: [1, 3] }]);
  });
});

describe('StateLog and Backup: catch-up', () => {
  it('numbered patches across a cut and a master restart; a snapshot past what is kept or for another shelter', () => {
    const dir = tmp(), doc = held(shelter());
    let log = new StateLog(path.join(dir, 'm'), new Map([['shelter', doc]]));
    const backup = new Backup(path.join(dir, 'w'));
    backup.replace(log.snapshot(), 1);
    doc.v.rooms[0].name = 'Web';
    const c1 = log.poll();
    expect(c1).toHaveLength(1);
    expect(backup.apply(c1)).toBe(true);
    expect((backup.docs.shelter as any).rooms[0].name).toBe('Web');
    // a cut: two changes meanwhile, then the master restarts (its sequence and shelter id survive)
    doc.v.settings.theme = 'light'; log.poll();
    doc.v.rooms.pop(); log.poll();
    log = new StateLog(path.join(dir, 'm'), new Map([['shelter', doc]]));
    const missed = log.since(backup.sseq, backup.shelter);
    expect(missed?.map(c => c.sseq)).toEqual([2, 3]);
    expect(backup.apply(missed!)).toBe(true);
    expect(backup.docs.shelter).toEqual(doc.v);
    // a gap is refused (a snapshot is asked for instead)
    expect(backup.apply([{ sseq: 9, doc: 'shelter', at: 1, ops: [] }])).toBe(false);
    expect(log.since(0, 'another-shelter')).toBeUndefined();
    // on disk, 0600, and read back
    expect(statSync(path.join(dir, 'w', 'docs', 'shelter.json')).mode & 0o777).toBe(0o600);
    expect(new Backup(path.join(dir, 'w')).docs.shelter).toEqual(doc.v);
  });
  it('freshness: the last time the master said nothing was missing', () => {
    const b = new Backup(tmp());
    b.replace({ shelter: 's', sseq: 4, docs: {} }, 100);
    b.confirm(5, 200);
    expect(b.freshness).toBe(100);
    b.confirm(4, 300);
    expect(b.freshness).toBe(300);
  });
});

describe('the journal replayed on rejoin', () => {
  // a master and a worker from the same snapshot, the worker split at `split`
  function pair(o: { masterNow: () => number; workerNow: () => number }) {
    const dir = tmp();
    const m = { shelter: held(shelter()), scheduled: held({ items: [{ id: 'p1', message: 'pending' }, { id: 's1', message: 'will be sent' }] }, { removalsWin: true }) };
    const log = new StateLog(path.join(dir, 'm'), new Map<string, Doc>(Object.entries(m)), o.masterNow);
    const w = { shelter: held(structuredClone(m.shelter.v)), scheduled: held(structuredClone(m.scheduled.v), { removalsWin: true }) };
    const journal = new Journal(path.join(dir, 'journal.json'), new Map<string, Doc>(Object.entries(w)), o.workerNow);
    return { m, w, log, journal, dir };
  }

  it('latest write wins by the master clock, with a skewed worker clock', () => {
    let mt = 1000, wt = 1000 + 60_000;   // the worker's clock is a minute fast
    const { m, w, log, journal } = pair({ masterNow: () => mt, workerNow: () => wt });
    journal.start();
    // the worker renames web at master-time 1100, the master renames it at 1200: the master's wins
    wt = 1100 + 60_000; w.shelter.v.rooms[0].name = 'from worker'; journal.poll();
    mt = 1200; m.shelter.v.rooms[0].name = 'from master'; log.poll();
    // the master changed the theme at 1300, the worker at 1400: the worker's wins
    mt = 1300; m.shelter.v.settings.theme = 'master theme'; log.poll();
    wt = 1400 + 60_000; w.shelter.v.settings.theme = 'worker theme'; journal.poll();
    // and the worker's new room, which nobody else wrote
    w.shelter.v.rooms.push({ id: 'docs', name: 'docs', floor: 4 }); journal.poll();
    mt = 2000;
    const r = log.replay(journal.entries, -60_000, 1000);
    expect(m.shelter.v.rooms.find((x: any) => x.id === 'web').name).toBe('from master');
    expect(m.shelter.v.settings.theme).toBe('worker theme');
    expect(m.shelter.v.rooms.some((x: any) => x.id === 'docs')).toBe(true);
    expect(r.overridden).toHaveLength(1);
    expect(r.overridden[0]).toMatchObject({ path: ['rooms', '#web', 'name'], by: 1200 });
    expect(r.applied.length).toBeGreaterThanOrEqual(2);
  });

  it('scheduled: a cancel wins over a pending one, a cancel of a sent one is dropped, additions from both are kept', () => {
    let mt = 1000, wt = 1000;
    const { m, w, log, journal } = pair({ masterNow: () => mt, workerNow: () => wt });
    journal.start();
    // the worker cancels p1 (still pending on the master, which even edited it later) and s1, which the master sent
    wt = 1100; w.scheduled.v.items = w.scheduled.v.items.filter((x: any) => x.id !== 'p1' && x.id !== 's1'); journal.poll();
    mt = 1200; m.scheduled.v.items = m.scheduled.v.items.filter((x: any) => x.id !== 's1'); m.scheduled.v.items[0].message = 'edited'; log.poll();
    // each side adds one
    wt = 1300; w.scheduled.v.items.push({ id: 'w1', message: 'from worker' }); journal.poll();
    mt = 1400; m.scheduled.v.items.push({ id: 'm1', message: 'from master' }); log.poll();
    const r = log.replay(journal.entries, 0, 1000);
    expect(m.scheduled.v.items.map((x: any) => x.id).sort()).toEqual(['m1', 'w1']);
    expect(r.dropped).toEqual([expect.objectContaining({ path: ['items', '#s1'] })]);
  });

  it('the journal is kept on disk (0600) and emptied once replayed', () => {
    const { w, journal, dir } = pair({ masterNow: () => 1, workerNow: () => 1 });
    journal.start(5);
    w.shelter.v.name = 'Split home'; journal.poll();
    const again = new Journal(path.join(dir, 'journal.json'), new Map(), () => 1);
    expect(again.entries).toHaveLength(1);
    expect(again.since).toBe(5);
    expect(statSync(path.join(dir, 'journal.json')).mode & 0o777).toBe(0o600);
    journal.done();
    expect(JSON.parse(readFileSync(path.join(dir, 'journal.json'), 'utf8')).entries).toEqual([]);
  });

  it('clockOffset: the worker clock against the master, half the round trip taken off', () => {
    expect(clockOffset(10_000, 5_100, 10_200)).toBe(-5000);
  });
});
