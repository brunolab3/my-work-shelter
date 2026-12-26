import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { setLanguage } from '@shared/language';
import type { SessionSummary, SessionState } from '@shared/protocol';
import { leaveDialog } from './leaveDialog';

const s = (state: SessionState, title = 'c', extra: Partial<SessionSummary> = {}) => ({ id: title, roomId: 'r', cwd: '/', state, title, unread: false, pendingCount: 0, helpers: [], tools: 0, turns: 0, ...extra }) as SessionSummary;

describe('the Main Hatch says what closing stops', () => {
  beforeEach(() => setLanguage('en'));
  afterEach(() => setLanguage('es'));
  it('conversations on a helper machine are never counted as cut off: they go on there, and it says so', () => {
    const d = leaveDialog([s('working', 'here'), s('working', 'there', { machine: { id: 'h1', name: 'Ideapad' } }), s('idle', 'there2', { machine: { id: 'h1', name: 'Ideapad' } })]);
    expect(d.busy).toBe(1);
    expect(d.open).toBe(1);
    expect(d.listed).toEqual(['here']);
    expect(d.elsewhere).toBe('2 conversations work on other computers of the shelter and go on there.');
    expect(leaveDialog([s('working', 'there', { machine: { id: 'h1', name: 'Ideapad' } })])).toMatchObject({ open: 0, busy: 0, leave: 'Leave the shelter', elsewhere: '1 conversation works on another of the shelter\'s computers and goes on there.' });
  });
  it('nothing open: just leave', () => {
    expect(leaveDialog([s('closed')])).toEqual({ open: 0, busy: 0, listed: [], leave: 'Leave the shelter' });
  });
  it('all ready: nothing in progress stops, the option only closes them', () => {
    const d = leaveDialog([...Array(10)].map(() => s('idle')).concat(s('finished'), s('closed')));
    expect(d.notice).toBe('All 11 open conversations are ready: nothing in progress stops. They close and resume later with their history.');
    expect(d.leave).toBe('Leave (close the 11 open conversations)');
    expect(leaveDialog([s('idle')]).leave).toBe('Leave (close the open conversation)');
  });
  it('some mid-turn (working, waiting or with background tasks): the stronger warning, naming them', () => {
    const d = leaveDialog([s('working', 'fix login'), s('idle'), s('waiting', 'review PR'), s('idle', 'bg', { background: 1 }), s('idle')]);
    expect(d.busy).toBe(3);
    expect(d.notice).toBe('There are 3 conversations mid-turn (working or waiting for you): they carry on on your desktop or phone; if you close, they are cut off (they are saved and can be resumed). The other 2 open ones are ready and just close.');
    expect(d.listed).toEqual(['fix login', 'review PR', 'bg']);
    expect(d.leave).toBe('Leave and cut off the 3 conversations mid-turn');
  });
  it('lists at most three, then how many more', () => {
    const d = leaveDialog(['a', 'b', 'c', 'd', 'e'].map(x => s('working', x)));
    expect(d.listed).toEqual(['a', 'b', 'c', '…and 2 more']);
    expect(d.notice).not.toContain('ready');
    expect(leaveDialog([s('starting')]).leave).toBe('Leave and cut off the conversation mid-turn');
  });
});
