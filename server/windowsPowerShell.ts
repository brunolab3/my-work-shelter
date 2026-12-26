// What macOS does with its own commands (ps -E, lsof, security, trash, sips), Windows does through its own APIs, called
// from Windows PowerShell (always installed, by its full path, never through cmd.exe). The script goes in -EncodedCommand
// (not a file: no execution policy applies) and its data through stdin, never argv (a secret or a path would show in the
// process list); both ways in base64, so neither the console's code page nor a BOM touches a non-ASCII path.
import { execFile } from 'node:child_process';
import path from 'node:path';

/** Windows PowerShell 5.1 by its full path (pwsh starts slower and may be missing) */
export const windowsPowerShellPath = (env: NodeJS.ProcessEnv = process.env) =>
  path.win32.join(env.SystemRoot || env.windir || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

// `$In`: the input as text; `Out-Result`: the answer, in base64 on stdout
const PRELUDE = `$ErrorActionPreference = 'Stop'
$In = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()))
function Out-Result([string]$s) { [Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($s))) }
`;

/** The arguments that run `script` (after the prelude) */
export function powerShellArgs(script: string): string[] {
  return ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(PRELUDE + script, 'utf16le').toString('base64')];
}

export type PowerShell = (script: string, input?: string, timeoutMs?: number) => Promise<string>;

const run: PowerShell = (script, input = '', timeoutMs = 30_000) => new Promise((ok, ko) => {
  const p = execFile(windowsPowerShellPath(), powerShellArgs(script), { windowsHide: true, timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 }, (e, out, err) => {
    if (e) return ko(new Error(String(err || e.message).trim().split('\n')[0]));
    try { ok(Buffer.from(String(out).trim(), 'base64').toString('utf8')); } catch (x) { ko(x as Error); }
  });
  p.stdin?.end(Buffer.from(input, 'utf8').toString('base64'));
});

let current: PowerShell = run;
/** Runs `script` with `input` as `$In`; resolves with what it gave to Out-Result */
export const powershell: PowerShell = (script, input, timeoutMs) => current(script, input, timeoutMs);
/** Tests: a stand-in for PowerShell (undefined puts the real one back) */
export function usePowerShell(p?: PowerShell) { current = p ?? run; }
