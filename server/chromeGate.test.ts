import { describe, expect, it } from 'vitest';
import { chromeGate } from './sessions.ts';
import { hostAllowed, stagingHost, stagingHostsOf } from '../shared/chrome.ts';

const T = (n: string) => `mcp__claude-in-chrome__${n}`;
const denied = (r: Record<string, unknown>) => (r as { hookSpecificOutput?: { permissionDecision: string; permissionDecisionReason: string } }).hookSpecificOutput;

describe('Claude in Chrome production gate', () => {
  it('localhost and 127.0.0.1 pass, with or without scheme and port', () => {
    for (const url of ['http://localhost:5173/', 'localhost:3000/login', '127.0.0.1:8080', 'https://app.localhost/x', 'http://[::1]:4000'])
      expect(chromeGate(T('navigate'), { url, tabId: 1 }), url).toEqual({});
  });

  it('any other host is denied with the reason and how to allow it', () => {
    const r = denied(chromeGate(T('navigate'), { url: 'example.com', tabId: 1 }));
    expect(r?.permissionDecision).toBe('deny');
    expect(r?.permissionDecisionReason).toMatch(/example\.com/);
    expect(r?.permissionDecisionReason).toMatch(/[Ss]taging/);
  });

  it('a staging host of the room passes; `*.` covers its subdomains only', () => {
    const staging = stagingHostsOf(['staging.feverup.com', '*.preview.example.net']);
    expect(chromeGate(T('navigate'), { url: 'https://staging.feverup.com/x' }, staging)).toEqual({});
    expect(chromeGate(T('navigate'), { url: 'https://pr-12.preview.example.net' }, staging)).toEqual({});
    expect(denied(chromeGate(T('navigate'), { url: 'https://feverup.com' }, staging))?.permissionDecision).toBe('deny');
    expect(denied(chromeGate(T('navigate'), { url: 'https://staging.feverup.com.evil.io' }, staging))?.permissionDecision).toBe('deny');
    expect(denied(chromeGate(T('navigate'), { url: 'https://preview.example.net' }, staging))?.permissionDecision).toBe('deny');
  });

  it('covers every Chrome tool that carries a URL, also nested in browser_batch and written in a script', () => {
    expect(denied(chromeGate(T('browser_batch'), { actions: [{ name: 'computer', input: { action: 'screenshot', tabId: 1 } }, { name: 'navigate', input: { url: 'https://prod.example.com', tabId: 1 } }] }))?.permissionDecision).toBe('deny');
    expect(denied(chromeGate(T('javascript_tool'), { action: 'javascript_exec', text: "location.href = 'https://prod.example.com/admin'", tabId: 1 }))?.permissionDecision).toBe('deny');
    expect(denied(chromeGate(T('computer'), { action: 'type', text: 'https://prod.example.com', tabId: 1 }))?.permissionDecision).toBe('deny');
  });

  it('calls with no target pass: history, a blank tab, clicks, filters of what is read, other tools', () => {
    for (const url of ['back', 'forward', 'about:blank']) expect(chromeGate(T('navigate'), { url, tabId: 1 }), url).toEqual({});
    expect(chromeGate(T('computer'), { action: 'left_click', coordinate: [10, 20], tabId: 1 })).toEqual({});
    expect(chromeGate(T('read_network_requests'), { tabId: 1, urlPattern: 'https://api.example.com/' })).toEqual({});
    expect(chromeGate(T('tabs_create_mcp'), {})).toEqual({});
    expect(chromeGate('WebFetch', { url: 'https://example.com' })).toEqual({});
  });

  it('schemes that aren\'t web pages are denied', () => {
    for (const url of ['javascript:alert(1)', 'file:///etc/passwd', 'chrome://settings'])
      expect(denied(chromeGate(T('navigate'), { url }))?.permissionDecision, url).toBe('deny');
  });

  it('the room setting keeps host names only', () => {
    expect(stagingHost(' https://Staging.Example.com:8443/path ')).toBe('staging.example.com');
    expect(stagingHost('*.preview.example.net')).toBe('*.preview.example.net');
    expect(stagingHost('not a host')).toBeUndefined();
    expect(stagingHost('intranet')).toBeUndefined();
    expect(stagingHostsOf(['a.example.com', 'A.example.com', 3, 'bad host'])).toEqual(['a.example.com']);
    expect(hostAllowed('A.Example.com.', ['a.example.com'])).toBe(true);
  });
});
