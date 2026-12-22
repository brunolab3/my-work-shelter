// Claude in Chrome per conversation: the session drives the Overseer's real Chrome with their sign-ins (the extension), so
// it is off unless the conversation's switch turns it on (SessionSummary.chrome, WorkOptions.chrome), and never in the
// Command Bridge or the leisure rooms. server/sessions.ts launches with `--chrome` or `--no-chrome` (chromeArgs) and,
// once on, asks Claude Code whether the extension answered (getChromeDialog → chromeOffline)
import { isLeisureRoom } from './sectors.ts';

export const chromeAllowed = (roomId: string) => roomId !== 'bridge' && !isLeisureRoom(roomId);

// `--no-chrome` when off: Claude Code's own «Enabled by default» setting must not turn it on behind the switch
export const chromeArgs = (on: boolean): Record<string, null> => (on ? { chrome: null } : { 'no-chrome': null });

/** Chrome is on but no browser answers: what to show and the page that fixes it (install or reconnect) */
export interface ChromeOffline { kind: 'install' | 'reconnect' | 'unavailable'; url?: string }

// from the SDK's internal getChromeDialog() and getChromeBrowsers() (the terminal's /chrome), read defensively. The
// dialog's `connected` is the session's own server, true with no browser: a browser is there when getChromeBrowsers
// lists one. Undefined when one is, or when the answers aren't ones we understand
export function chromeOffline(dialog: unknown, browsers: unknown): ChromeOffline | undefined {
  if (!dialog || typeof dialog !== 'object') return undefined;
  const d = dialog as { allowed?: unknown; subscriber?: unknown; installed?: unknown; urls?: { install?: unknown; reconnect?: unknown } };
  if (d.allowed === false || d.subscriber === false) return { kind: 'unavailable' };
  const list = (browsers as { browsers?: unknown } | undefined)?.browsers;
  const kind = d.installed === false ? 'install' : Array.isArray(list) && !list.length ? 'reconnect' : undefined;
  if (!kind) return undefined;
  const url = d.urls?.[kind];
  return typeof url === 'string' && url.startsWith('https://') ? { kind, url } : { kind };
}

// a Claude in Chrome tool: its «always» is Claude Code's per-site rule for this conversation (ClaudeInChromeDomain)
export const isChromeTool = (name: string) => name.startsWith('mcp__claude-in-chrome__');

// the switch of a live conversation: hidden where Chrome isn't used or the conversation is closed, held while a turn runs
// or a question waits (sessions.chrome refuses then: switching relaunches it)
export const chromeSwitch = (s: { roomId: string; state: string }): 'hidden' | 'busy' | 'ready' =>
  !chromeAllowed(s.roomId) || s.state === 'closed' ? 'hidden' : ['starting', 'working', 'waiting'].includes(s.state) ? 'busy' : 'ready';
