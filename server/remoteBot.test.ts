import { describe, it, expect, vi } from 'vitest';
import { RemoteBot, listingView, type RemoteDeps, type Trail, type View } from './remoteBot.ts';
import { t } from '../shared/language.ts';
import type { SessionSummary, PendingRequest } from '../shared/protocol.ts';

const session = (id: string, o: Partial<SessionSummary> = {}): SessionSummary => ({
  id, roomId: 'studio', cwd: '/x', state: 'working', unread: false, title: 'Fix the login', pendingCount: 0,
  helpers: [], tools: 0, turns: 1, created: 0, updated: 0, ...o,
} as SessionSummary);
const ROOMS = [{ id: 'studio', name: 'Studio' }, { id: 'vault', name: 'Vault' }];
const PERMISSION: PendingRequest = { id: 'p1', type: 'permission', tool: 'Bash', title: 'Run a command', canAlways: true, input: [{ type: 'code', text: 'ls' }] };

// a chat in memory: what is in it now, and every call the bot made
class FakeBot extends RemoteBot<number> {
  protected readonly channel = 'fake';
  chat = new Map<number, View>();
  log: string[] = [];
  private id = 100;
  saved?: Trail<number>;
  // the next deletions fail: `net` on the way (may be passing), `refuse` refused by the channel (too old)
  failDelete: ('net' | 'refuse')[] = [];
  protected ready() { return true; }
  protected approves() { return true; }
  protected async post(v: View) { const id = this.id++; this.chat.set(id, v); this.log.push(`post ${id}`); return id; }
  protected async changeButtons(id: number, v: View) { this.edit(id, v); }
  protected async collect(id: number, text: string) { this.edit(id, { text, rows: [] }); }
  protected async edit(id: number, v: View) { this.log.push(`edit ${id}`); if (!this.chat.has(id)) throw new Error('gone'); this.chat.set(id, v); }
  protected async deleteMessage(id: number) {
    this.log.push(`delete ${id}`);
    const f = this.failDelete.shift();
    if (f) throw Object.assign(new Error(f), { net: f === 'net' });
    this.chat.delete(id);
  }
  protected didNothing(e: unknown) { return !(e as { net?: boolean }).net; }
  restart(chat: Map<number, View>) { this.chat = chat; return this.resume(); }
  protected trail() { return this.saved; }
  protected saveTrail(r: Trail<number>) { this.saved = r; }
  tap(data: string) { return this.press(data, async () => {}); }
}
function mount(sessions: SessionSummary[]) {
  const d: RemoteDeps = { sessions: () => sessions, rooms: () => ROOMS, place: () => 'Studio', aRemoteControl: async () => ({ sessions: 0, notices: [] }),
    respond: (id) => { const s = sessions.find(x => x.id === id); if (s) { s.pending = undefined; s.state = 'working'; } } };
  return new FakeBot(d);
}

describe('remote control chat', () => {
  it('the summary is posted once and then edited in place; each request goes below it as a new message', async () => {
    const a = session('a', { state: 'waiting', pending: PERMISSION }), b = session('b', { state: 'waiting', pending: { ...PERMISSION, id: 'p2' } });
    const bot = mount([a, b]);
    await bot.sendListing();
    await bot.request(a); await bot.request(b);
    await bot.sendListing();
    await bot.tap('ls');
    expect(bot.log.filter(x => x.startsWith('post'))).toEqual(['post 100', 'post 101', 'post 102']);
    expect(bot.log.filter(x => !x.startsWith('post'))).toEqual(['edit 100', 'edit 100']);
    expect([...bot.chat.keys()]).toEqual([100, 101, 102]);
    expect(bot.chat.get(101)!.text).toMatch(/^❓/);
    // answered: its message goes, the summary stays where it was
    await bot.tap('ok:1');
    expect([...bot.chat.keys()]).toEqual([100, 102]);
  });

  it('a deletion that fails on the way is tried again (once at once, then later, also after a restart) until it goes', async () => {
    vi.useFakeTimers();
    try {
      const a = session('a', { state: 'waiting', pending: PERMISSION });
      const bot = mount([a]);
      await bot.request(a);
      bot.failDelete = ['net', 'net'];
      a.pending = undefined; a.state = 'working';
      await bot.request(a);
      // still in the chat, in full, and saved: a restart now would try it too
      expect(bot.chat.get(100)!.text).toMatch(/^❓/);
      expect(bot.saved!.requests).toEqual([100]);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(bot.chat.has(100)).toBe(false);
      expect(bot.saved!.requests).toEqual([]);

      // after a restart: a failure on the way keeps it in the trail instead of forgetting it
      const again = mount([]);
      again.saved = { requests: [7] };
      again.failDelete = ['net', 'net'];
      await again.restart(new Map([[7, { text: '❓ old', rows: [] }]]));
      expect(again.saved!.requests).toEqual([7]);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(again.chat.has(7)).toBe(false);
      expect(again.saved!.requests).toEqual([]);
    } finally { vi.useRealTimers(); }
  });

  it('a deletion the channel refuses (too old) collapses the message into one line: never a stale question in full', async () => {
    const a = session('a', { state: 'waiting', pending: PERMISSION });
    const bot = mount([a]);
    await bot.request(a);
    bot.failDelete = ['refuse'];
    a.pending = undefined;
    await bot.request(a);
    expect(bot.chat.get(100)).toEqual({ text: `${t('server.remoteAnsweredElsewhere')} · Studio · Fix the login · Run a command`, rows: [] });
    expect(bot.saved!.requests).toEqual([]);
    const again = mount([]);
    again.saved = { requests: [7] };
    again.failDelete = ['refuse'];
    await again.restart(new Map([[7, { text: '❓ old', rows: [] }]]));
    expect(again.chat.get(7)!.text).toBe(t('server.remoteExpired'));
  });

  it('a summary deleted by hand: the next refresh posts a new one, which is the one edited from then on', async () => {
    const bot = mount([session('a')]);
    await bot.sendListing();
    bot.chat.delete(100);
    await bot.sendListing();
    expect([...bot.chat.keys()]).toEqual([101]);
    bot.log.length = 0;
    await bot.tap('ls');
    expect(bot.log).toEqual(['edit 101']);
  });

  it('lists only rooms with open conversations, and says so in one line when there are none', () => {
    const v = listingView(ROOMS, [session('a'), session('b', { roomId: 'vault', state: 'closed' })], () => 'Studio');
    expect(v.text).toContain('🏠 Studio');
    expect(v.text).not.toContain('Vault');
    expect(v.rows.flat().map(x => x.data)).toEqual(['rc:a', 'ls']);
    const none = listingView(ROOMS, [session('b', { roomId: 'vault', state: 'closed' })], () => 'Studio');
    expect(none.text).toBe(t('server.remoteNoConversations'));
    expect(none.rows.flat().map(x => x.data)).toEqual(['ls']);
  });
});
