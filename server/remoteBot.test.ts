import { describe, it, expect } from 'vitest';
import { RemoteBot, listingView, type RemoteDeps, type Trail, type View } from './remoteBot.ts';
import { t } from '../shared/language.ts';
import type { SessionSummary, PendingRequest } from '../shared/protocol.ts';

const session = (id: string, o: Partial<SessionSummary> = {}): SessionSummary => ({
  id, dwellerId: 'h1', roomId: 'studio', cwd: '/x', state: 'working', unread: false, title: 'Fix the login', pendingCount: 0,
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
  private saved?: Trail<number>;
  protected ready() { return true; }
  protected approves() { return true; }
  protected async post(v: View) { const id = this.id++; this.chat.set(id, v); this.log.push(`post ${id}`); return id; }
  protected async changeButtons(id: number, v: View) { this.edit(id, v); }
  protected async collect(id: number, text: string) { this.edit(id, { text, rows: [] }); }
  protected async edit(id: number, v: View) { this.log.push(`edit ${id}`); if (!this.chat.has(id)) throw new Error('gone'); this.chat.set(id, v); }
  protected async deleteMessage(id: number) { this.log.push(`delete ${id}`); this.chat.delete(id); }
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
