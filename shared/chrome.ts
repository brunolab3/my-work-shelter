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

// ---------------------------------------------------------------- production gate
// A Claude in Chrome call may only aim at localhost or one of the room's staging hosts (SavedRoom.stagingHosts):
// anything else is denied by a PreToolUse hook (server/sessions.ts), in every permission mode. In auto and bypass the
// extension gets skip_all_permission_checks, and a ClaudeInChromeDomain session rule allows a host without asking: a
// hook's deny wins over both. Claude Code still asks per host for what passes (Pending)

const LOCAL = /^(localhost|127(\.\d{1,3}){3}|\[?::1\]?|.+\.localhost)$/;
// keys that only filter what is read (read_network_requests), never where the browser goes
const FILTERS = new Set(['urlPattern']);
const URL_IN_TEXT = /\bhttps?:\/\/[^\s'"`<>()\\]+/gi;

/** A staging host as the Overseer typed it: its host name, lowercase, without scheme, port or path; `*.` kept */
export function stagingHost(raw: string): string | undefined {
  const s = raw.trim().toLowerCase();
  if (!s) return undefined;
  const wild = s.startsWith('*.');
  try {
    const h = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(s) ? s : `https://${wild ? s.slice(2) : s}`).hostname;
    return h && /^[a-z0-9.-]+$/.test(h) && (h.includes('.') || h === 'localhost') ? (wild ? `*.${h}` : h) : undefined;
  } catch { return undefined; }
}

/** A room's saved list, cleaned: what isn't a host is dropped, no repeats */
export const stagingHostsOf = (list: unknown): string[] =>
  Array.isArray(list) ? [...new Set(list.map(h => (typeof h === 'string' ? stagingHost(h) : undefined)).filter((h): h is string => !!h))] : [];

/** Whether a host may be opened: localhost, or a staging host (exact, or below a `*.` one) */
export function hostAllowed(host: string, staging: readonly string[] = []): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  if (LOCAL.test(h)) return true;
  return staging.some(s => (s.startsWith('*.') ? h.endsWith(s.slice(1)) : h === s));
}

// the targets of a call: every `url` (navigate's may come without its scheme), and any http(s) URL written in another
// text (a script, typed text), also inside browser_batch's nested calls. `back`/`forward` and about:blank aim nowhere new
function targets(v: unknown, key: string, out: string[]) {
  if (typeof v === 'string') {
    if (FILTERS.has(key)) return;
    if (key === 'url') { const s = v.trim(); if (s && !['back', 'forward', 'about:blank'].includes(s.toLowerCase())) out.push(s); return; }
    for (const m of v.matchAll(URL_IN_TEXT)) out.push(m[0]);
  } else if (Array.isArray(v)) for (const x of v) targets(x, key, out);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) targets(x, k, out);
}

/** The hosts a Chrome call would open that aren't allowed ('' for a URL with no web host: file:, chrome:, javascript:…) */
export function chromeBlocked(tool: string, input: unknown, staging: readonly string[] = []): string[] {
  if (!isChromeTool(tool)) return [];
  const found: string[] = [];
  targets(input, '', found);
  const hosts = found.map(u => {
    try { const p = new URL(/^[a-z][a-z0-9+.-]*:/i.test(u) && !/^[^:/]+:\d+(\/|$)/.test(u) ? u : `https://${u}`); return /^https?:$/.test(p.protocol) ? p.hostname : ''; }
    catch { return ''; }
  });
  return [...new Set(hosts.filter(h => !h || !hostAllowed(h, staging)))];
}
