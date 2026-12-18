// The queue of a busy conversation in sessions.ts: what is sent while it works waits until Claude Code takes it (its
// command_lifecycle frames), then moves into the log with who sent it; the Overseer can withdraw his own meanwhile
import { describe, expect, it } from 'vitest';
import { Sessions } from './sessions.ts';

function session(state = 'working') {
  const sess = new Sessions({ pathRoom: () => undefined }) as any;
  const r: any = { id: 'w1', dwellerId: 'h1', roomId: 'room', cwd: '/tmp', state, unread: false, title: 'Trabajo', pendingCount: 0, helpers: [], tools: 0, turns: 0 };
  const metered: any[] = [], cancelled: string[] = [];
  const x: any = { r, alive: true, closing: false, interrupting: false, sent: new Map(), pending: [], queue: [], unsent: new Set(), withdrawn: new Set(), entries: [], tools: new Map(), helpers: new Map(), taskAHelper: new Map(), background: new Set(), awaitingBackground: false, commands: [], stderr: '', options: {}, partialText: '', shipments: Promise.resolve() };
  x.input = { meter: (m: any) => metered.push(m), remove: () => false };
  x.q = { cancelAsyncMessage: async (uuid: string) => { cancelled.push(uuid); return true; }, getContextUsage: async () => undefined };
  sess.s.set('w1', x);
  const summaries: any[] = [];
  sess.on('session', (s: any) => summaries.push(s));
  const lifecycle = (uuid: string, st: string) => sess.handle(x, { type: 'command_lifecycle', command_uuid: uuid, state: st, uuid: crypto.randomUUID(), session_id: 'c1' });
  const users = () => x.entries.filter((e: any) => e.type === 'usuario');
  return { sess, x, r, metered, cancelled, summaries, lifecycle, users };
}
const ROOM = { kind: 'room', roomId: 'bridge', room: 'Command Bridge', dweller: 'Néstor' } as const;

describe('the queue of a busy conversation', () => {
  it('a message to a working conversation waits in its queue, with who sent it, and moves into the log when taken', async () => {
    const s = session();
    s.sess.send('w1', 'From the bridge', [], ROOM);
    await s.x.shipments;
    expect(s.users()).toEqual([]);
    expect(s.r.queue).toEqual([expect.objectContaining({ text: 'From the bridge', origin: ROOM })]);
    const id = s.r.queue[0].id;
    expect(s.metered.map(m => m.uuid)).toEqual([id]);   // the uuid Claude Code reports it by
    s.lifecycle(id, 'queued');
    expect(s.r.queue).toHaveLength(1);
    s.lifecycle(id, 'started');
    expect(s.r.queue).toBeUndefined();
    expect(s.users()).toEqual([expect.objectContaining({ text: 'From the bridge', origin: ROOM })]);
    s.lifecycle(id, 'completed');
    expect(s.users()).toHaveLength(1);
  });

  it('to an idle conversation it goes straight into the log; the Overseer\'s own carry no origin', async () => {
    const s = session('finished');
    s.sess.send('w1', 'Next step');
    expect(s.r.queue).toBeUndefined();
    expect(s.users()).toEqual([expect.objectContaining({ text: 'Next step' })]);
    expect(s.users()[0].origin).toBeUndefined();
  });

  it('withdrawn before it reaches the input, it never does; once there, it is cancelled in Claude Code\'s queue', async () => {
    const s = session();
    s.sess.send('w1', 'Never mind');
    const first = s.r.queue[0].id;
    expect(await s.sess.withdraw('w1', first)).toBe('ok');
    await s.x.shipments;
    expect(s.metered).toEqual([]);
    expect(s.cancelled).toEqual([]);
    s.sess.send('w1', 'Changed my mind');
    await s.x.shipments;
    const second = s.r.queue[0].id;
    expect(await s.sess.withdraw('w1', second)).toBe('ok');
    expect(s.cancelled).toEqual([second]);
    expect(s.r.queue).toBeUndefined();
    expect(s.users()).toEqual([]);
  });

  it("another room's message can't be withdrawn; one Claude Code already took leaves the queue for the log", async () => {
    const s = session();
    s.sess.send('w1', 'From the bridge', [], ROOM);
    expect(await s.sess.withdraw('w1', s.r.queue[0].id)).toBe('failed');
    s.sess.send('w1', 'Mine');
    await s.x.shipments;
    const mine = s.r.queue[1].id;
    s.x.q.cancelAsyncMessage = async () => false;   // Claude Code took it in the meantime, with no frame yet
    expect(await s.sess.withdraw('w1', mine)).toBe('taken');
    expect(s.r.queue).toEqual([expect.objectContaining({ text: 'From the bridge' })]);
    expect(s.users()).toEqual([expect.objectContaining({ text: 'Mine' })]);
    s.lifecycle(mine, 'started');   // the frame arriving late adds nothing
    expect(s.users()).toHaveLength(1);
  });

  it('send now takes back everything queued and, once the turn stops, sends it as one message in queue order', async () => {
    const s = session();
    s.x.q.interrupt = async () => { s.r.state = 'finished'; return { cancelled: [] }; };
    const att = (name: string) => ({ name, path: `/tmp/${name}`, image: true });
    s.sess.send('w1', 'First', [att('a.png')]);
    s.sess.send('w1', 'From the bridge', [], ROOM);
    s.sess.send('w1', 'Third', [att('b.png')]);
    await s.x.shipments;
    const ids = s.r.queue.map((m: any) => m.id);
    expect(await s.sess.sendNow('w1', ids[2])).toBe('ok');
    expect(s.cancelled).toEqual(ids);
    expect(s.r.queue).toBeUndefined();
    expect(s.users()).toEqual([expect.objectContaining({ text: 'First\n\nCommand Bridge (Néstor)>\nFrom the bridge\n\nThird', attachments: [att('a.png'), att('b.png')] })]);
    expect(s.users()[0].origin).toBeUndefined();
  });

  it('one Claude Code already took is not repeated, and one that fails to come back does not hold the rest', async () => {
    const s = session();
    s.x.q.interrupt = async () => { s.r.state = 'finished'; return { cancelled: [] }; };
    s.sess.send('w1', 'Taken');
    s.sess.send('w1', 'Stuck');
    s.sess.send('w1', 'Last');
    await s.x.shipments;
    const [taken, stuck] = s.r.queue.map((m: any) => m.id);
    s.x.q.cancelAsyncMessage = async (u: string) => { if (u === stuck) throw new Error('busy'); return u !== taken; };
    expect(await s.sess.sendNow('w1', taken)).toBe('ok');
    expect(s.users().map((e: any) => e.text)).toEqual(['Taken', 'Last']);
    expect(s.r.queue).toEqual([expect.objectContaining({ id: stuck })]);
    s.lifecycle(taken, 'started');
    expect(s.users()).toHaveLength(2);
  });

  it('a stale row (already gone from the queue) is reported and the summary sent again; a cancel that fails keeps it queued', async () => {
    const s = session();
    s.sess.send('w1', 'Mine');
    await s.x.shipments;
    const id = s.r.queue[0].id;
    s.x.q.cancelAsyncMessage = async () => { throw new Error('closed'); };
    expect(await s.sess.sendNow('w1', id)).toBe('failed');
    expect(s.r.queue).toHaveLength(1);
    s.lifecycle(id, 'cancelled');
    const before = s.summaries.length;
    expect(await s.sess.sendNow('w1', id)).toBe('gone');
    expect(s.summaries.length).toBe(before + 1);
    expect(s.summaries.at(-1).queue).toBeUndefined();
  });

  it("without lifecycle frames, the turn's result takes what it consumed", async () => {
    const s = session();
    s.sess.send('w1', 'Folded in');
    const id = s.r.queue[0].id;
    s.sess.handle(s.x, { type: 'result', subtype: 'success', is_error: false, result: 'Done', duration_ms: 1000, user_message_uuids: ['first', id] });
    expect(s.r.queue).toBeUndefined();
    expect(s.users()).toEqual([expect.objectContaining({ text: 'Folded in' })]);
  });

  it('if the conversation ends with messages still queued, the log says they were not delivered', async () => {
    const s = session();
    s.sess.send('w1', 'Lost one');
    const q = { [Symbol.asyncIterator]: () => ({ next: async () => ({ done: true, value: undefined }) }) };
    s.x.q = q;
    await s.sess.consume(s.x, q);
    expect(s.r.queue).toBeUndefined();
    expect(s.x.entries.at(-1)).toEqual(expect.objectContaining({ type: 'system', text: expect.stringContaining('Lost one') }));
  });
});
