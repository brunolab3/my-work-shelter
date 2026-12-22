// Remote Control in place (sessions.phone): the live query turns it on with enableRemoteControl and stays in the game;
// a launch turns it on again, the end of the process takes it away, and a request answered on the phone leaves Pending
import { describe, expect, it, vi } from 'vitest';

const launched: any[] = [];
vi.mock('@anthropic-ai/claude-agent-sdk', async orig => ({
  ...(await orig<any>()),
  query: () => {
    let end!: () => void;
    const done = new Promise<void>(ok => { end = ok; });
    const q: any = {
      calls: [] as unknown[][],
      enableRemoteControl: async (...a: unknown[]) => { q.calls.push(a); return a[0] ? { session_url: 'https://claude.ai/code/session_2' } : undefined; },
      supportedCommands: async () => [],
      close: () => end(),
      async *[Symbol.asyncIterator]() { await done; },
    };
    launched.push(q);
    return q;
  },
}));

const { Sessions } = await import('./sessions.ts');
const { t } = await import('../shared/language.ts');

function session(answer: unknown = { session_url: 'https://claude.ai/code/session_1', bridge_session_id: 'cse_1' }, extra: Record<string, unknown> = {}) {
  const sess = new Sessions({ pathRoom: () => undefined, phoneName: s => `web · ${s.title}` }) as any;
  const r: any = { id: 'w1', roomId: 'room', cwd: '/tmp', state: 'idle', unread: false, title: 'Fix dates', pendingCount: 0, helpers: [], tools: 0, turns: 0, claudeId: '0f8a2c1e-4b6d-4e2f-9a1b-3c5d7e9f1a2b' };
  const calls: unknown[][] = [];
  const x: any = { r, alive: true, closing: false, interrupting: false, sent: new Map(), pending: [], queue: [], unsent: new Set(), withdrawn: new Set(), entries: [], tools: new Map(), helpers: new Map(), taskAHelper: new Map(), background: new Set(), awaitingBackground: false, commands: [], stderr: '', options: {}, partialText: '', shipments: Promise.resolve(), ...extra };
  x.q = { enableRemoteControl: async (...a: unknown[]) => { calls.push(a); return a[0] ? answer : undefined; } };
  sess.s.set('w1', x);
  return { sess, x, r, calls };
}

describe('Remote Control in place', { timeout: 20_000 }, () => {
  it('turns it on in the live query with its place and title, and keeps its page', async () => {
    const s = session();
    await s.sess.phone('w1', true);
    expect(s.calls).toEqual([[true, 'web · Fix dates']]);
    expect([s.r.phone, s.r.phoneUrl, s.x.alive]).toEqual([true, 'https://claude.ai/code/session_1', true]);
  });

  it('a page outside claude.ai is not linked', async () => {
    const s = session({ session_url: 'javascript:alert(1)' });
    await s.sess.phone('w1', true);
    expect([s.r.phone, s.r.phoneUrl]).toEqual([true, undefined]);
  });

  it('turns it off with false', async () => {
    const s = session();
    await s.sess.phone('w1', true);
    await s.sess.phone('w1', false);
    expect(s.calls.at(-1)).toEqual([false]);
    expect([s.r.phone, s.r.phoneUrl, s.x.phone]).toEqual([undefined, undefined, false]);
  });

  it('refuses a closed conversation and a compare reviewer, and says so when Claude Code lacks it', async () => {
    await expect(session(undefined, { options: { reviewer: '/tmp/c.json' } }).sess.phone('w1', true)).rejects.toThrow();
    const closed = session(); closed.r.state = 'closed';
    await expect(closed.sess.phone('w1', true)).rejects.toThrow();
    const old = session(); old.x.q = {};
    await expect(old.sess.phone('w1', true)).rejects.toThrow();
    expect([old.r.phone, old.x.phone]).toEqual([undefined, false]);
  });

  it('a request answered on the phone (withdrawn by Claude Code) leaves Pending and the turn goes on', async () => {
    const s = session();
    await s.sess.phone('w1', true);
    s.r.state = 'working';
    const abort = new AbortController();
    const answer = s.sess.canUse(s.x)('Bash', { command: 'touch b.txt' }, { signal: abort.signal, suggestions: [] });
    expect([s.x.pending.length, s.r.state]).toEqual([1, 'waiting']);
    abort.abort();
    expect(await answer).toMatchObject({ behavior: 'deny' });
    expect([s.x.pending.length, s.r.state, s.r.pending]).toEqual([0, 'working', undefined]);
    expect(s.x.entries.at(-1).text).toContain('📱');
  });

  it('a launch (Chrome switch, resume) turns it on again in the new process; its end takes it away, wish included', async () => {
    const s = session();
    await s.sess.phone('w1', true);
    s.x.alive = false;
    await s.sess.launch(s.x, s.r.claudeId);
    const q = launched.at(-1);
    await vi.waitFor(() => expect(s.r.phoneUrl).toBe('https://claude.ai/code/session_2'));
    expect(q.calls).toEqual([[true, 'web · Fix dates']]);
    q.close();
    await vi.waitFor(() => expect(s.x.alive).toBe(false));
    expect([s.r.phone, s.r.phoneUrl, s.x.phone]).toEqual([undefined, undefined, false]);
    expect(s.x.entries.at(-1).text).toContain('Remote Control');
  });

  it('a relaunch while it is turning on: the old query failing leaves the wish and the new launch turns it on', async () => {
    const s = session();
    let fail!: (e: Error) => void;
    const old = { enableRemoteControl: (on: boolean) => on ? new Promise((_, no) => { fail = no; }) : Promise.resolve() };
    s.x.q = old;
    const asked = s.sess.phone('w1', true);
    await s.sess.phone('w1', true);   // a second click while it is turning on asks nothing again
    s.x.relaunching = true; s.x.alive = false;
    await s.sess.launch(s.x, s.r.claudeId);
    s.x.relaunching = false;
    fail(new Error('process closed'));
    await expect(asked).resolves.toBeUndefined();
    await vi.waitFor(() => expect(s.r.phone).toBe(true));
    expect(s.x.phone).toBe(true);
    expect(launched.at(-1).calls).toEqual([[true, 'web · Fix dates']]);
    expect(s.x.entries.some((e: any) => e.type === 'error')).toBe(false);
  });

  it('a second click while it is turning on calls it once', async () => {
    const s = session();
    let ok!: (v: unknown) => void;
    const calls: unknown[][] = [];
    s.x.q = { enableRemoteControl: (...a: unknown[]) => { calls.push(a); return new Promise(r => { ok = r; }); } };
    const first = s.sess.phone('w1', true);
    await s.sess.phone('w1', true);
    ok({ session_url: 'https://claude.ai/code/session_1' });
    await first;
    expect([calls.length, s.r.phone]).toEqual([1, true]);
  });

  it('while the folder trust question waits, it says to answer it first', async () => {
    const s = session(undefined, { trustWaiting: true, alive: false });
    s.x.q = undefined;
    await expect(s.sess.phone('w1', true)).rejects.toThrow(t('server.phone.trustFirst'));
    expect(s.x.phone).toBeFalsy();
  });

  it('closing the conversation forgets it', async () => {
    const s = session();
    await s.sess.phone('w1', true);
    s.x.alive = false;
    await s.sess.launch(s.x, s.r.claudeId);
    await vi.waitFor(() => expect(s.r.phone).toBe(true));
    s.sess.close('w1');
    await vi.waitFor(() => expect(s.x.alive).toBe(false));
    expect(s.x.phone).toBe(false);
  });
});
