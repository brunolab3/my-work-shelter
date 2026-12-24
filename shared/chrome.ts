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

// a switch chosen during a turn or a question (Session.chromeNext in server/sessions.ts) is applied once the turn has
// ended with nothing pending and nothing left in the background, before any held message goes; a closing or failed
// conversation drops it
export function chromeDue(x: { state: string; pending: number; background: boolean; closing: boolean }): 'apply' | 'wait' | 'drop' {
  if (x.closing || x.state === 'closed' || x.state === 'error') return 'drop';
  return (x.state === 'finished' || x.state === 'idle') && !x.pending && !x.background ? 'apply' : 'wait';
}

// ---------------------------------------------------------------- production gate
// A Claude in Chrome call may only act on, or aim at, localhost or one of the room's staging hosts
// (SavedRoom.stagingHosts): anything else is denied by a PreToolUse hook (server/sessions.ts), in every permission mode.
// In auto and bypass the extension gets skip_all_permission_checks, and a ClaudeInChromeDomain session rule allows a host
// without asking: a hook's deny wins over both. Claude Code still asks per host for what passes (Pending).
// The room's production hosts (SavedRoom.productionHosts), in a conversation whose «production reads» are on, are a third
// class: read-only. `navigate` may open them by URL and only the READ tools may run on a tab there; a click, typed text, a
// form, a script or anything else (also a tool the extension adds later) is denied.
// Two checks: what a call's input aims at (a navigate's url, a URL written in a script or typed text), and the page the
// tab it acts on is on. The extension reports every tab of the conversation's group with its URL at the end of nearly
// every result (a «Tab Context» block; tabs_context_mcp also as JSON): a PostToolUse hook keeps the last one per tab
// (chromeTabsSeen), and a call on a tab never seen, or last seen anywhere else, is denied (chromeTabBlocked). A navigation
// still loading when a result was taken (a click on a link whose server hasn't answered yet) only shows in a later one

const LOCAL = /^(localhost|127(\.\d{1,3}){3}|\[?::1\]?|.+\.localhost)$/;
// keys that only filter what is read (read_network_requests), never where the browser goes
const FILTERS = new Set(['urlPattern']);
const URL_IN_TEXT = /\bhttps?:\/\/[^\s'"`<>()\\]+/gi;
// wildcards that would cover other people's sites: a two-level public suffix (`*.co.uk`) or a shared hosting domain
const PUBLIC_SUFFIX = /^((co|com|net|org|gov|edu|ac|ne|or|go|gob|nic|mil)\.[a-z]{2}|github\.io|vercel\.app|netlify\.app|pages\.dev|web\.app|firebaseapp\.com|herokuapp\.com|appspot\.com|azurewebsites\.net|cloudfront\.net|amazonaws\.com|blogspot\.com)$/;

/** A staging host as the Overseer typed it: its host name, lowercase, without scheme, port or path; `*.` kept */
export function stagingHost(raw: string): string | undefined {
  const s = raw.trim().toLowerCase();
  if (!s) return undefined;
  const wild = s.startsWith('*.');
  try {
    const h = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(s) ? s : `https://${wild ? s.slice(2) : s}`).hostname;
    if (wild && PUBLIC_SUFFIX.test(h)) return undefined;
    return h && /^[a-z0-9.-]+$/.test(h) && (h.includes('.') || h === 'localhost') ? (wild ? `*.${h}` : h) : undefined;
  } catch { return undefined; }
}

/** A room's saved list, cleaned: what isn't a host is dropped, no repeats */
export const stagingHostsOf = (list: unknown): string[] =>
  Array.isArray(list) ? [...new Set(list.map(h => (typeof h === 'string' ? stagingHost(h) : undefined)).filter((h): h is string => !!h))] : [];

/** A production host as the Overseer typed it: like a staging host, but never localhost (it is always full) */
export const productionHost = (raw: string): string | undefined => { const h = stagingHost(raw); return h && !LOCAL.test(h.replace(/^\*\./, '')) ? h : undefined; };
export const productionHostsOf = (list: unknown): string[] => stagingHostsOf(list).filter(h => productionHost(h));

// how specific a list's best entry for a host is: an exact host beats any `*.`, a longer `*.` beats a shorter one; 0 none
const match = (h: string, list: readonly string[]) => Math.max(0, ...list.map(s => (s.startsWith('*.') ? (h.endsWith(s.slice(1)) ? s.length : 0) : h === s ? 1e4 : 0)));

/** What Chrome may do on a host: 'full' (localhost, a staging host), 'read' (a production host) or 'blocked'. A host in
 *  both lists goes by the more specific entry; on a tie, read */
export function hostClass(host: string, staging: readonly string[] = [], production: readonly string[] = []): 'full' | 'read' | 'blocked' {
  const h = host.toLowerCase().replace(/\.$/, '');
  if (LOCAL.test(h)) return 'full';
  const s = match(h, staging), p = match(h, production);
  return p && p >= s ? 'read' : s ? 'full' : 'blocked';
}

/** Whether Chrome may act on a host: localhost, or a staging host (exact, or below a `*.` one) not overridden by production */
export const hostAllowed = (host: string, staging: readonly string[] = [], production: readonly string[] = []) => hostClass(host, staging, production) === 'full';

// the targets of a call: every `url` (navigate's may come without its scheme; `nav`), and any http(s) URL written in another
// text (a script, typed text), also inside browser_batch's nested calls. `back`/`forward` and about:blank aim nowhere new
function targets(v: unknown, key: string, out: { url: string; nav: boolean }[]) {
  if (typeof v === 'string') {
    if (FILTERS.has(key)) return;
    if (key === 'url') { const s = v.trim(); if (s && !['back', 'forward', 'about:blank'].includes(s.toLowerCase())) out.push({ url: s, nav: true }); return; }
    for (const m of v.matchAll(URL_IN_TEXT)) out.push({ url: m[0], nav: false });
  } else if (Array.isArray(v)) for (const x of v) targets(x, key, out);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) targets(x, k, out);
}

const webHost = (u: string) => {
  try { const p = new URL(/^[a-z][a-z0-9+.-]*:/i.test(u) && !/^[^:/]+:\d+(\/|$)/.test(u) ? u : `https://${u}`); return /^https?:$/.test(p.protocol) ? p.hostname : ''; }
  catch { return ''; }
};

/** The hosts a Chrome call would open that aren't allowed ('' for a URL with no web host: file:, chrome:, javascript:…).
 *  A production host only as a navigate's url: written in a script, typed text or another tool's url it is denied */
export function chromeBlocked(tool: string, input: unknown, staging: readonly string[] = [], production: readonly string[] = []): string[] {
  if (!isChromeTool(tool)) return [];
  const found: { url: string; nav: boolean }[] = [];
  const scan = (name: string, inp: unknown) => { const at = found.length; targets(inp, '', found); for (const f of found.slice(at)) f.nav &&= name === 'navigate'; };
  const name = shortName(tool);
  const actions = name === 'browser_batch' ? (input as { actions?: unknown } | undefined)?.actions : undefined;
  if (Array.isArray(actions)) {
    scan(name, { ...(input as object), actions: undefined });
    for (const a of actions) scan(shortName(String((a as { name?: unknown })?.name ?? '')), (a as { input?: unknown })?.input);
  } else scan(name, input);
  const bad = found.map(f => ({ host: webHost(f.url), nav: f.nav })).filter(({ host, nav }) => {
    if (!host) return true;
    const c = hostClass(host, staging, production);
    return c === 'blocked' || (c === 'read' && !nav);
  });
  return [...new Set(bad.map(b => b.host))];
}

// ---- the tab a call acts on

// tools that don't act on a page: the tab list, opening, closing or sizing a tab, the browser picker, a GIF of what was
// recorded. Any other (also one the extension adds later) needs a tabId whose page is allowed
const NO_PAGE = new Set(['tabs_context_mcp', 'tabs_create_mcp', 'tabs_close_mcp', 'resize_window', 'list_connected_browsers', 'select_browser', 'switch_browser', 'shortcuts_list', 'gif_creator', 'update_plan']);

// what may run on a production tab: reading it. `computer` only with these actions; anything else acts, also unknown tools
const READ = new Set(['read_page', 'get_page_text', 'find', 'read_console_messages', 'read_network_requests']);
const READ_ACTIONS = new Set(['screenshot', 'zoom', 'scroll', 'scroll_to', 'wait']);
const reads = (name: string, input: unknown) => READ.has(name) || (name === 'computer' && READ_ACTIONS.has(String((input as { action?: unknown } | undefined)?.action ?? ''))) || (name === 'navigate' && isHistory(input));

/** What a page the extension reported allows: http(s) on localhost or a staging host 'full', a production host 'read' */
export function pageClass(url: string | undefined, staging: readonly string[] = [], production: readonly string[] = []): 'full' | 'read' | 'blocked' {
  if (!url) return 'blocked';
  try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? hostClass(u.hostname, staging, production) : 'blocked'; } catch { return 'blocked'; }
}
export const pageAllowed = (url: string | undefined, staging: readonly string[] = [], production: readonly string[] = []) => pageClass(url, staging, production) === 'full';

const shortName = (tool: string) => tool.replace(/^mcp__claude-in-chrome__/, '');
const tabIdOf = (input: unknown) => { const id = (input as { tabId?: unknown } | undefined)?.tabId; return typeof id === 'number' ? id : undefined; };
const isHistory = (input: unknown) => { const u = (input as { url?: unknown } | undefined)?.url; return typeof u === 'string' && ['back', 'forward'].includes(u.trim().toLowerCase()); };

/** Why a Chrome call can't act on its tab: 'none' (no tabId), 'unknown' (never seen), 'blocked' (on another page),
 *  'readOnly' (a production page, and the call isn't a read), 'batch' (a browser_batch acting on a tab after navigating
 *  it); undefined when it may. `tabs` is the last URL seen per tab (chromeTabsSeen). A navigate with a url doesn't need its
 *  tab (its url is checked; the page it leaves doesn't matter) */
export function chromeTabBlocked(tool: string, input: unknown, tabs: ReadonlyMap<number, string>, staging: readonly string[] = [], production: readonly string[] = []): { why: 'none' | 'unknown' | 'blocked' | 'readOnly' | 'batch'; tabId?: number; url?: string } | undefined {
  if (!isChromeTool(tool)) return undefined;
  const one = (name: string, inp: unknown, moved: Set<number>) => {
    if (NO_PAGE.has(name)) return undefined;
    const id = tabIdOf(inp);
    if (name === 'navigate' && !isHistory(inp)) { if (id !== undefined) moved.add(id); return undefined; }
    if (id === undefined) return { why: 'none' as const };
    if (moved.has(id)) return { why: 'batch' as const, tabId: id };
    const url = tabs.get(id);
    if (url === undefined) return { why: 'unknown' as const, tabId: id };
    const c = pageClass(url, staging, production);
    return c === 'full' || (c === 'read' && reads(name, inp)) ? undefined : { why: c === 'read' ? 'readOnly' as const : 'blocked' as const, tabId: id, url };
  };
  const name = shortName(tool);
  if (name !== 'browser_batch') return one(name, input, new Set());
  // its calls run in order with no result in between: a tab it navigates can't be acted on later in the same batch
  const actions = (input as { actions?: unknown } | undefined)?.actions;
  if (!Array.isArray(actions)) return undefined;
  const moved = new Set<number>();
  for (const a of actions) {
    const r = one(shortName(String((a as { name?: unknown })?.name ?? '')), (a as { input?: unknown })?.input, moved);
    if (r) return r;
  }
  return undefined;
}

const JSON_STRING = '"(?:[^"\\\\]|\\\\.)*"';
const TAB_LINE = new RegExp(`^  • tabId (\\d+): ${JSON_STRING} \\((${JSON_STRING})\\)$`);

/** The URL of each tab a Chrome result reports. Only the extension's own parts are read, never a page's text: the
 *  «Tab Context» block, a part of its own after the tool's output (a script's output or a page's text can't add one
 *  after it), and the JSON list a tabs tool answers with. A tab a tabs_close_mcp closed is reported as '' */
export function chromeTabsSeen(tool: string, input: unknown, response: unknown): Map<number, string> {
  const seen = new Map<number, string>();
  if (!isChromeTool(tool)) return seen;
  const name = shortName(tool);
  const parts = (Array.isArray(response) ? response : (response as { content?: unknown } | undefined)?.content);
  if (!Array.isArray(parts)) return seen;
  const texts = parts.map(p => (p && typeof p === 'object' && (p as { type?: unknown }).type === 'text' && typeof (p as { text?: unknown }).text === 'string' ? (p as { text: string }).text : undefined));
  if (name === 'tabs_context_mcp' && texts[0] !== undefined) {
    try {
      const list = (JSON.parse(texts[0]) as { availableTabs?: unknown }).availableTabs;
      if (Array.isArray(list)) for (const t of list) if (typeof t?.tabId === 'number' && typeof t?.url === 'string') seen.set(t.tabId, t.url);
    } catch { /* not the list */ }
  }
  // the last part that isn't a reminder Claude Code appends, if it is the block and not the first part (the output)
  let i = texts.length - 1;
  while (i > 0 && texts[i]?.startsWith('<system-reminder>')) i--;
  const block = texts[i];
  if (i > 0 && block?.startsWith('\n\nTab Context:')) {
    for (const line of block.split('\n')) {
      const m = TAB_LINE.exec(line);
      if (!m) continue;
      try { const url = JSON.parse(m[2]); if (typeof url === 'string') seen.set(Number(m[1]), url); } catch { /* skipped */ }
    }
  }
  if (name === 'tabs_close_mcp') { const id = tabIdOf(input); if (id !== undefined && !seen.has(id)) seen.set(id, ''); }
  return seen;
}
