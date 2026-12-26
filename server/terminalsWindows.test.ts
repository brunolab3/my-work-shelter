// The terminal host on Windows (terminals.ts): a named pipe any local user can list, so its name can't be guessed and
// is new for each host; and the shell, by its full path
import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { windowsPipe, windowsShell } from './terminals.ts';

describe('windowsPipe', () => {
  const file = path.join(mkdtempSync(path.join(os.tmpdir(), 'ws-pipe-')), 'terminal-pipe');
  it('a random name kept in DATOS, the same until a new host asks for a fresh one', () => {
    const first = windowsPipe(false, file);
    expect(first).toMatch(/^\\\\\.\\pipe\\work-shelter-[0-9a-f]{10}-[0-9a-f]{32}$/);
    expect(windowsPipe(false, file)).toBe(first);
    expect(first.endsWith(readFileSync(file, 'utf8'))).toBe(true);
    const fresh = windowsPipe(true, file);
    expect(fresh).not.toBe(first);
    expect(windowsPipe(false, file)).toBe(fresh);
  });
});

describe('windowsShell', () => {
  it('PowerShell 7 if installed, else Windows PowerShell under SystemRoot', () => {
    const env = { ProgramFiles: 'C:\\Program Files', SystemRoot: 'D:\\Win' };
    expect(windowsShell(env, p => p.endsWith('pwsh.exe'))).toBe('C:\\Program Files\\PowerShell\\7\\pwsh.exe');
    expect(windowsShell(env, () => false)).toBe('D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  });
});
