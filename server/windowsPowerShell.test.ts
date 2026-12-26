// The Windows-only paths that go through PowerShell (windowsPowerShell.ts), run here with a stand-in for it: what each
// sends, never in argv, and what macOS keeps. Their scripts parse in PowerShell and their C# compiles (see the commit)
import { afterEach, describe, expect, it } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { powerShellArgs, usePowerShell, windowsPowerShellPath } from './windowsPowerShell.ts';
import { keychainWindows } from './integrations/keychain.ts';
import { sipsRequest } from './attachments.ts';
import { toTrash } from './files.ts';

afterEach(() => usePowerShell());

describe('PowerShell', () => {
  it('Windows PowerShell by its full path, the script encoded after its prelude, nothing else in argv', () => {
    expect(windowsPowerShellPath({ SystemRoot: 'D:\\Win' })).toBe('D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    const args = powerShellArgs('Out-Result $In');
    expect(args.slice(0, -1)).toEqual(['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand']);
    const script = Buffer.from(args.at(-1)!, 'base64').toString('utf16le');
    expect(script).toMatch(/^\$ErrorActionPreference = 'Stop'\n\$In = .*FromBase64String\(\[Console\]::In\.ReadToEnd/);
    expect(script.endsWith('Out-Result $In')).toBe(true);
  });
});

describe('secrets on Windows (DPAPI)', () => {
  // a stand-in for DPAPI that can be told apart from the plain text
  const fake = () => {
    const calls: string[] = [];
    usePowerShell(async (script, input = '') => {
      calls.push(input);
      expect(script).toContain('ProtectedData');
      const [op, data] = input.split(' ');
      const b = Buffer.from(data, 'base64');
      return (op === 'protect' ? Buffer.concat([Buffer.from('SEALED:'), b.reverse()]) : Buffer.from(b.subarray(7)).reverse()).toString('base64');
    });
    return calls;
  };
  it('saves only the sealed bytes in DATOS/secrets/<account>.dpapi, reads them back and deletes them', async () => {
    const calls = fake(), dir = mkdtempSync(path.join(os.tmpdir(), 'shelter-dpapi-'));
    const k = keychainWindows(() => path.join(dir, 'secrets'));
    expect(await k.read('seats.abc')).toBeNull();
    await k.save('seats.abc', 'pairing key ñ');
    const file = path.join(dir, 'secrets', 'seats.abc.dpapi');
    expect(readFileSync(file).toString('utf8')).not.toContain('pairing key');
    expect(readdirSync(path.join(dir, 'secrets'))).toEqual(['seats.abc.dpapi']);
    expect(await k.read('seats.abc')).toBe('pairing key ñ');
    expect(calls[0]).toBe(`protect ${Buffer.from('pairing key ñ').toString('base64')}`);
    await k.deleteMessage('seats.abc');
    expect(await k.read('seats.abc')).toBeNull();
  });
  it('refuses an account that could name another file', async () => {
    fake();
    const k = keychainWindows(() => os.tmpdir());
    await expect(k.save('../x', 'v')).rejects.toThrow();
    await expect(k.read('a.b\\c')).rejects.toThrow();
  });
  it('a DPAPI failure says so, without the secret', async () => {
    usePowerShell(async () => { throw new Error('Key not valid for use in specified state.'); });
    const k = keychainWindows(() => os.tmpdir());
    await expect(k.save('linear.apiKey', 'lin_api_SECRET')).rejects.toThrow(/DPAPI: Key not valid/);
    await expect(k.save('linear.apiKey', 'lin_api_SECRET')).rejects.not.toThrow(/SECRET/);
  });
});

describe('images on Windows', () => {
  it('reads each sips call of attachments.ts as a System.Drawing request', () => {
    expect(sipsRequest(['-g', 'pixelWidth', '-g', 'pixelHeight', 'C:\\up\\a.png'])).toEqual({ op: 'size', file: 'C:\\up\\a.png' });
    expect(sipsRequest(['-Z', '360', '-s', 'format', 'jpeg', '-s', 'formatOptions', '75', 'C:\\up\\a.png', '--out', 'C:\\t\\m.jpg']))
      .toEqual({ op: 'convert', file: 'C:\\up\\a.png', out: 'C:\\t\\m.jpg', format: 'jpeg', maxSide: 360, quality: 75 });
    expect(sipsRequest(['-s', 'format', 'png', 'C:\\up\\a.png', '--out', 'C:\\t\\i.png'])).toEqual({ op: 'convert', file: 'C:\\up\\a.png', out: 'C:\\t\\i.png', format: 'png' });
  });
});

describe('the Recycle Bin', () => {
  it('on Windows, the paths through stdin to SHFileOperation, with no dialog', async () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    const seen: { script: string; input?: string }[] = [];
    usePowerShell(async (script, input) => { seen.push({ script, input }); return ''; });
    Object.defineProperty(process, 'platform', { value: 'win32' });
    try { await toTrash(['C:\\r\\a b.txt', 'C:\\r\\dir']); } finally { Object.defineProperty(process, 'platform', platform); }
    expect(seen[0].input).toBe('C:\\r\\a b.txt\nC:\\r\\dir');
    expect(seen[0].script).toContain('op.flags = 0x0454');
  });
  it('a failure is the game\'s error', async () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    usePowerShell(async () => { throw new Error('SHFileOperation: 2'); });
    Object.defineProperty(process, 'platform', { value: 'win32' });
    try { await expect(toTrash(['C:\\r\\a'])).rejects.toThrow(/SHFileOperation: 2/); } finally { Object.defineProperty(process, 'platform', platform); }
  });
});
