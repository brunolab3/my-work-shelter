// The line a master adds to its SSH server's authorized_keys for a seat's key: the forwards to the master's own local
// ports and nothing else. `restrict` turns everything off and `port-forwarding` turns -L and -R back on, so -L goes only
// to `permitopen` and -R only to 127.0.0.1:1 (`permitlisten="none"` makes OpenSSH reject the whole key); the forced
// command stands in for a shell or a command. OpenSSH for Windows reads the same options (8.1 or later: the 7.7 of
// Windows 10 1809 doesn't know permitlisten) and runs the command through its DefaultShell, cmd.exe unless set, so
// there it is `exit 1`, which cmd, PowerShell and sh all understand. Windows has no privileged ports: an -R to
// 127.0.0.1:1 binds there, a loopback listener nobody connects to. For an administrator account, Windows' sshd reads
// only %ProgramData%\ssh\administrators_authorized_keys, and only while Administrators and SYSTEM alone can write it.
// Checked against a private sshd by scripts/qa-authorized-keys.mjs.
export type KeyPlatform = 'darwin' | 'win32' | 'linux';

const KEY = /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521)|sk-ssh-ed25519@openssh\.com|sk-ecdsa-sha2-nistp256@openssh\.com) [A-Za-z0-9+/]+={0,3}$/;
const forcedCommand = (platform: KeyPlatform) => (platform === 'win32' ? 'exit 1' : '/usr/bin/false');

/** The key line for a seat: its public key (type and data; its own comment is replaced by `work-shelter-seat:<id>`, so
 *  Remove finds it), forwards only to 127.0.0.1:<each of `ports`> */
export function authorizedKeysLine(platform: KeyPlatform, o: { publicKey: string; ports: number[]; seatId: string }): string {
  const key = o.publicKey.trim().split(/\s+/).slice(0, 2).join(' ');
  if (!KEY.test(key)) throw new Error('not an SSH public key');
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(o.seatId)) throw new Error('invalid seat id');
  if (!o.ports.length || !o.ports.every(p => Number.isInteger(p) && p > 0 && p < 65536)) throw new Error('invalid port');
  const opens = o.ports.map(p => `permitopen="127.0.0.1:${p}"`).join(',');
  return `restrict,port-forwarding,command="${forcedCommand(platform)}",permitlisten="127.0.0.1:1",${opens} ${key} work-shelter-seat:${o.seatId}`;
}

/** Where the master's sshd reads that line: on Windows, for an account in Administrators, the shared file of ProgramData */
export function authorizedKeysFile(platform: KeyPlatform, o: { home: string; admin?: boolean; programData?: string }): string {
  if (platform === 'win32') return o.admin ? `${(o.programData || 'C:\\ProgramData').replace(/\\+$/, '')}\\ssh\\administrators_authorized_keys` : `${o.home.replace(/\\+$/, '')}\\.ssh\\authorized_keys`;
  return `${o.home.replace(/\/+$/, '')}/.ssh/authorized_keys`;
}

/** What an administrator pastes in an elevated PowerShell on a Windows master (the game, not elevated, can't write
 *  ProgramData\ssh): the line added on a line of its own in ASCII, and the file's ACL reset to Administrators and SYSTEM
 *  by SID (their names depend on Windows' language), as sshd requires */
export function windowsAdminKeysScript(line: string): string {
  if (/[\r\n']/.test(line)) throw new Error('invalid key line');
  return [
    `$f = Join-Path $env:ProgramData 'ssh\\administrators_authorized_keys'`,
    `if ((Test-Path -LiteralPath $f) -and (Get-Item -LiteralPath $f).Length -gt 0 -and -not ((Get-Content -LiteralPath $f -Raw) -match "\`n$")) { Add-Content -LiteralPath $f -Value '' -Encoding ascii }`,
    `Add-Content -LiteralPath $f -Value '${line}' -Encoding ascii`,
    `icacls.exe $f /inheritance:r /grant '*S-1-5-32-544:F' /grant '*S-1-5-18:F'`,
  ].join('\n');
}
