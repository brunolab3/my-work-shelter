import { describe, it, expect } from 'vitest';
import { chromeAllowed, chromeArgs, chromeDue, chromeOffline, chromeSwitch, isChromeTool } from './chrome.ts';

const urls = { install: 'https://example.test/install', reconnect: 'https://example.test/reconnect', permissions: 'https://example.test/perm' };
const dialog = (o: Record<string, unknown> = {}) => ({ allowed: true, subscriber: true, wsl: false, installed: true, connected: true, enabled_by_default: false, urls, ...o });

describe('Claude in Chrome per conversation', () => {
  it('never in the Command Bridge or the leisure rooms', () => {
    for (const r of ['bridge', 'disco', 'hydroponics', 'gallery', 'bodyshop']) expect(chromeAllowed(r), r).toBe(false);
    for (const r of ['webclient3', 'logistics', 'review', 'gate']) expect(chromeAllowed(r), r).toBe(true);
  });

  it('launches with --chrome when on and --no-chrome when off (the CLI setting must not turn it on behind the switch)', () => {
    expect(chromeArgs(true)).toEqual({ chrome: null });
    expect(chromeArgs(false)).toEqual({ 'no-chrome': null });
  });

  it('no notice while a browser is listed, whatever the dialog’s `connected` says', () => {
    expect(chromeOffline(dialog(), { browsers: [{ device_id: 'a', name: 'Chrome', current: true }] })).toBeUndefined();
  });

  it('`connected` is the session’s server: with no browser listed it is reconnect, with its page', () => {
    expect(chromeOffline(dialog({ connected: true }), { browsers: [] })).toEqual({ kind: 'reconnect', url: urls.reconnect });
  });

  it('no extension installed: the install page', () => {
    expect(chromeOffline(dialog({ installed: false }), undefined)).toEqual({ kind: 'install', url: urls.install });
  });

  it('not allowed or not a subscriber: unavailable, no link', () => {
    expect(chromeOffline(dialog({ allowed: false }), { browsers: [] })).toEqual({ kind: 'unavailable' });
    expect(chromeOffline(dialog({ subscriber: false }), { browsers: [] })).toEqual({ kind: 'unavailable' });
  });

  it('answers it doesn’t understand show nothing, and only https pages are linked', () => {
    expect(chromeOffline(undefined, undefined)).toBeUndefined();
    expect(chromeOffline('x', { browsers: [] })).toBeUndefined();
    expect(chromeOffline(dialog(), undefined)).toBeUndefined();
    expect(chromeOffline(dialog({ installed: false, urls: { install: 'javascript:alert(1)' } }), undefined)).toEqual({ kind: 'install' });
  });

  it('the switch: hidden where not used or closed, held while a turn runs or a question waits', () => {
    expect(chromeSwitch({ roomId: 'bridge', state: 'idle' })).toBe('hidden');
    expect(chromeSwitch({ roomId: 'webclient3', state: 'closed' })).toBe('hidden');
    for (const state of ['starting', 'working', 'waiting']) expect(chromeSwitch({ roomId: 'webclient3', state })).toBe('busy');
    for (const state of ['idle', 'finished', 'error']) expect(chromeSwitch({ roomId: 'webclient3', state })).toBe('ready');
  });

  it('its tools are told apart (their «always» is a per-site rule)', () => {
    expect(isChromeTool('mcp__claude-in-chrome__navigate')).toBe(true);
    expect(isChromeTool('mcp__rooms__send_to_room')).toBe(false);
  });
});

describe('a Chrome switch waiting for the turn (chromeDue)', () => {
  const at = (state: string, o: Partial<{ pending: number; background: boolean; closing: boolean }> = {}) => chromeDue({ state, pending: 0, background: false, closing: false, ...o });
  it('applies once the turn ended with nothing pending or in the background', () => {
    expect(at('finished')).toBe('apply'); expect(at('idle')).toBe('apply');
  });
  it('waits during a turn, a question or background work', () => {
    expect(at('working')).toBe('wait'); expect(at('starting')).toBe('wait'); expect(at('waiting', { pending: 1 })).toBe('wait');
    expect(at('finished', { pending: 1 })).toBe('wait'); expect(at('working', { background: true })).toBe('wait');
  });
  it('is dropped when the conversation closes or fails', () => {
    expect(at('error')).toBe('drop'); expect(at('closed')).toBe('drop'); expect(at('finished', { closing: true })).toBe('drop');
  });
});
