// Copies on every seat (server/seatCopies.ts): offsets, a cut, a changed start, limits, the master forwarding, the switch
import { describe, expect, it } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { CopyStore, SeatCopies, conversationFiles, fileOk, type CopyFile, type CopyMeta } from './seatCopies.ts';
import type { Frame } from './linkFrames.ts';

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function until(f: () => boolean, ms = 4000) { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) throw new Error('timeout'); await wait(10); } }
const tmp = () => mkdtempSync(path.join(os.tmpdir(), 'ws-copies-'));

/** A conversation on disk as Claude Code keeps it: <project>/<id>.jsonl and its <id>/ sidecar folder */
function conversation(root: string, owner: string, sid: string, claudeId: string) {
  const project = path.join(root, 'projects', '-r-app'); mkdirSync(path.join(project, claudeId, 'subagents'), { recursive: true });
  const transcript = path.join(project, claudeId + '.jsonl');
  writeFileSync(transcript, '{"uuid":"1","cwd":"/r/app"}\n');
  writeFileSync(path.join(project, claudeId, 'subagents', 'a.jsonl'), 'sub\n');
  const meta: CopyMeta = { sid, owner, claudeId, cwd: '/r/app', state: 'finished', updated: 1, repo: 'acme/app' };
  return { transcript, meta, files: () => conversationFiles(meta, transcript) };
}

/** Two or three seats wired by in-memory links; `cut` drops what is in flight */
function seats(defs: { id: string; forward?: boolean; local: () => CopyFile[][] }[]) {
  const root = tmp(), live = new Map<string, boolean>();
  const all = new Map<string, SeatCopies>();
  for (const d of defs) {
    const dir = path.join(root, d.id); mkdirSync(dir);
    all.set(d.id, new SeatCopies({ dir, local: d.local, localOne: sid => d.local().find(x => x[0]?.sid === sid), forward: d.forward, budget: 1 << 20, tickMs: 5, debounceMs: 5 }));
  }
  const link = (a: string, b: string, peerId: string, from: string) => ({
    write: (f: Frame) => { if (!live.get([a, b].sort().join())) return false; setImmediate(() => all.get(b)!.frame(from, structuredClone(f), x => all.get(a)!.frame(peerId, x, () => {}))); return true; },
    backlog: 0,
  });
  /** a joins b: a's id on b's side is `asA`, b's on a's is `asB` */
  const join = (a: string, asA: string, b: string, asB: string) => {
    live.set([a, b].sort().join(), true);
    all.get(a)!.up(asB, link(a, b, asB, asA), true);
    all.get(b)!.up(asA, link(b, a, asA, asB), true);
  };
  const cut = (a: string, b: string, asA: string, asB: string) => { live.set([a, b].sort().join(), false); all.get(a)!.down(asB); all.get(b)!.down(asA); };
  return { root, all, join, cut };
}

describe('copies on every seat', { timeout: 20_000 }, () => {
  it('a conversation reaches the other seat whole, then only what was appended; a cut resumes from what it has', async () => {
    const w = conversation(tmp(), 'aaaaaaaaaaaa', 's1', 'c1');
    const s = seats([{ id: 'master', forward: true, local: () => [] }, { id: 'w1', local: () => [w.files()] }]);
    s.join('w1', 'aaaaaaaaaaaa', 'master', '');
    const master = s.all.get('master')!;
    await until(() => master.store.get('aaaaaaaaaaaa', 's1')?.files.t?.have === statSync(w.transcript).size);
    expect(readFileSync(master.store.pathOf('aaaaaaaaaaaa', 's1', 't'), 'utf8')).toBe(readFileSync(w.transcript, 'utf8'));
    expect(readFileSync(master.store.pathOf('aaaaaaaaaaaa', 's1', 's/subagents/a.jsonl'), 'utf8')).toBe('sub\n');
    expect(statSync(master.store.pathOf('aaaaaaaaaaaa', 's1', 't')).mode & 0o777).toBe(0o600);
    // a long turn later, while the link is cut; back, only the rest goes
    s.cut('w1', 'master', 'aaaaaaaaaaaa', '');
    appendFileSync(w.transcript, 'x'.repeat(200_000) + '\n');
    s.join('w1', 'aaaaaaaaaaaa', 'master', '');
    await until(() => master.store.get('aaaaaaaaaaaa', 's1')?.files.t?.have === statSync(w.transcript).size);
    expect(readFileSync(master.store.pathOf('aaaaaaaaaaaa', 's1', 't'), 'utf8')).toBe(readFileSync(w.transcript, 'utf8'));
  });

  it('a transcript whose start changed is copied again from 0', async () => {
    const m = conversation(tmp(), '', 's2', 'c2');
    const s = seats([{ id: 'master', forward: true, local: () => [m.files()] }, { id: 'w1', local: () => [] }]);
    s.join('w1', 'aaaaaaaaaaaa', 'master', '');
    const w1 = s.all.get('w1')!;
    await until(() => w1.store.get('', 's2')?.files.t?.have === statSync(m.transcript).size);
    s.cut('w1', 'master', 'aaaaaaaaaaaa', '');
    writeFileSync(m.transcript, '{"uuid":"other"}\n{"more":1}\n');
    s.join('w1', 'aaaaaaaaaaaa', 'master', '');
    await until(() => readFileSync(w1.store.pathOf('', 's2', 't'), 'utf8') === readFileSync(m.transcript, 'utf8'));
  });

  it('the master forwards one worker\'s copies to the other, and a worker cannot send copies of another seat\'s', async () => {
    const a = conversation(tmp(), 'aaaaaaaaaaaa', 'sa', 'ca');
    const forged = conversation(tmp(), 'bbbbbbbbbbbb', 'sf', 'cf');
    const s = seats([{ id: 'master', forward: true, local: () => [] }, { id: 'wa', local: () => [a.files(), forged.files()] }, { id: 'wb', local: () => [] }]);
    s.join('wb', 'bbbbbbbbbbbb', 'master', '');
    s.join('wa', 'aaaaaaaaaaaa', 'master', '');
    const wb = s.all.get('wb')!, master = s.all.get('master')!;
    await until(() => wb.store.get('aaaaaaaaaaaa', 'sa')?.files.t?.have === statSync(a.transcript).size);
    expect(readFileSync(wb.store.pathOf('aaaaaaaaaaaa', 'sa', 't'), 'utf8')).toBe(readFileSync(a.transcript, 'utf8'));
    expect(master.store.get('bbbbbbbbbbbb', 'sf')).toBeUndefined();
  });

  it('the work\'s bundle travels with the copy as work.bundle, its Work in the meta', async () => {
    const m = conversation(tmp(), '', 's7', 'c7');
    const bundle = path.join(tmp(), 's7.bundle'); writeFileSync(bundle, 'bundle bytes');
    const work = { head: 'a'.repeat(40), branch: 'worktree-ABC-7', bundled: true, at: 5 };
    const s = seats([{ id: 'master', forward: true, local: () => [conversationFiles({ ...m.meta, work }, m.transcript, undefined, bundle)] }, { id: 'w1', local: () => [] }]);
    s.join('w1', 'aaaaaaaaaaaa', 'master', '');
    const w1 = s.all.get('w1')!;
    await until(() => w1.store.get('', 's7')?.files.b?.have === 12);
    expect(readFileSync(path.join(w1.store.get('', 's7')!.dir, 'work.bundle'), 'utf8')).toBe('bundle bytes');
    expect(w1.store.get('', 's7')!.meta.work).toMatchObject({ head: 'a'.repeat(40), bundled: true });
  });

  it('over the per-conversation limit: not copied, marked so', () => {
    const m = conversation(tmp(), '', 's3', 'c3');
    appendFileSync(m.transcript, 'y'.repeat(5000));
    const files = conversationFiles(m.meta, m.transcript, 1000);
    expect(files).toHaveLength(1);
    expect(files[0].meta.over).toBe(true);
  });

  it('the switch off erases what this seat held and copies nothing more', async () => {
    const m = conversation(tmp(), '', 's4', 'c4');
    const s = seats([{ id: 'master', forward: true, local: () => [m.files()] }, { id: 'w1', local: () => [] }]);
    s.join('w1', 'aaaaaaaaaaaa', 'master', '');
    const w1 = s.all.get('w1')!;
    await until(() => !!w1.store.get('', 's4')?.files.t?.have);
    w1.set(false);
    expect(existsSync(w1.store.dir)).toBe(false);
    expect(JSON.parse(readFileSync(path.join(s.root, 'w1', 'seat-copies.json'), 'utf8')).off).toBe(true);
  });

  it('retention: a closed conversation\'s copy goes after 14 days; names that could leave the folder are refused', () => {
    let now = 1000;
    const store = new CopyStore(tmp(), undefined, () => now);
    const meta = { claudeId: 'c5', cwd: '/r', state: 'closed', updated: 1, closedAt: 1000 };
    store.offer({ t: 'copyOffer', owner: '', sid: 's5', file: 't', size: 3, head: 'h', meta });
    store.data({ t: 'copyData', owner: '', sid: 's5', file: 't', off: 0, d: Buffer.from('abc').toString('base64'), last: true });
    store.sweep();
    expect(store.get('', 's5')).toBeDefined();
    now += 15 * 86_400_000;
    store.sweep();
    expect(store.get('', 's5')).toBeUndefined();
    for (const bad of ['s/../x', 's//x', '/etc/passwd', 's/a/../../b', 'x']) expect(fileOk(bad)).toBe(false);
    expect(fileOk('s/subagents/a.jsonl')).toBe(true);
    expect(store.offer({ t: 'copyOffer', owner: '../x', sid: 's6', file: 't', size: 1, head: '', meta })).toBeUndefined();
  });
});
