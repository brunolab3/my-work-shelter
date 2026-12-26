import { describe, expect, it } from 'vitest';
import { authorizedKeysFile, authorizedKeysLine, windowsAdminKeysScript } from './authorizedKeys.ts';

const KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOx9 ana@ideapad\n';

describe('a seat\'s authorized_keys line', () => {
  it('macOS: /usr/bin/false forced, forwards only to the given ports, its own comment', () => {
    expect(authorizedKeysLine('darwin', { publicKey: KEY, ports: [3780, 3778], seatId: 'a1' }))
      .toBe('restrict,port-forwarding,command="/usr/bin/false",permitlisten="127.0.0.1:1",permitopen="127.0.0.1:3780",permitopen="127.0.0.1:3778" ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOx9 work-shelter-seat:a1');
  });
  it('Windows: the same options with `exit 1`, which its DefaultShell runs', () => {
    expect(authorizedKeysLine('win32', { publicKey: KEY, ports: [3780], seatId: 'a1' }))
      .toBe('restrict,port-forwarding,command="exit 1",permitlisten="127.0.0.1:1",permitopen="127.0.0.1:3780" ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOx9 work-shelter-seat:a1');
  });
  it('refuses what could add options or a second line', () => {
    expect(() => authorizedKeysLine('darwin', { publicKey: 'command="sh" ssh-ed25519 AAAA', ports: [1], seatId: 'a' })).toThrow();
    expect(() => authorizedKeysLine('darwin', { publicKey: 'ssh-ed25519 AA"AA', ports: [1], seatId: 'a' })).toThrow();
    expect(() => authorizedKeysLine('darwin', { publicKey: KEY, ports: [1], seatId: 'a\nb' })).toThrow();
    expect(() => authorizedKeysLine('darwin', { publicKey: KEY, ports: [70000], seatId: 'a' })).toThrow();
    expect(() => authorizedKeysLine('darwin', { publicKey: KEY, ports: [], seatId: 'a' })).toThrow();
  });
});

describe('where the master\'s sshd reads it', () => {
  it('an administrator on Windows: ProgramData; anyone else: their .ssh', () => {
    expect(authorizedKeysFile('win32', { home: 'C:\\Users\\ana', admin: true, programData: 'D:\\ProgramData\\' })).toBe('D:\\ProgramData\\ssh\\administrators_authorized_keys');
    expect(authorizedKeysFile('win32', { home: 'C:\\Users\\ana', admin: true })).toBe('C:\\ProgramData\\ssh\\administrators_authorized_keys');
    expect(authorizedKeysFile('win32', { home: 'C:\\Users\\ana\\' })).toBe('C:\\Users\\ana\\.ssh\\authorized_keys');
    expect(authorizedKeysFile('darwin', { home: '/Users/ana' })).toBe('/Users/ana/.ssh/authorized_keys');
  });
  it('the elevated script adds the line and resets the ACL by SID', () => {
    const line = authorizedKeysLine('win32', { publicKey: KEY, ports: [3780], seatId: 'a1' });
    const s = windowsAdminKeysScript(line);
    expect(s).toContain(`Add-Content -LiteralPath $f -Value '${line}' -Encoding ascii`);
    expect(s).toContain(`/grant '*S-1-5-32-544:F' /grant '*S-1-5-18:F'`);
    expect(() => windowsAdminKeysScript("a' ; rm x")).toThrow();
  });
});
