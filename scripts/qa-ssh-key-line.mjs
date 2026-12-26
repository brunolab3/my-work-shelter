// QA of the master's authorized_keys line for a helper (authorizedKeysLine in shared/helpers.ts) against a real sshd:
// a throwaway one on 127.0.0.1 with its own host key, user key and authorized_keys, run as this account (no root, no
// change to this Mac's SSH). Checks: a command runs nothing (forced /usr/bin/false); a local forward to a permitted port
// works; one to any other port is refused; a remote forward is refused (or, on privileged port 1, can't bind); and that
// OpenSSH rejects the whole key with permitlisten="none" (why the line doesn't use it).
// Run from the repo root: node --import tsx scripts/qa-ssh-key-line.mjs   (macOS or Linux with OpenSSH's sshd)
import net from 'node:net';
import { spawn, execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os'; import path from 'node:path';
import { authorizedKeysLine } from '../shared/helpers.ts';

const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0; const check = (ok, s) => { console.log((ok ? 'OK   ' : 'FAIL ') + s); if (!ok) failures++; };
const SSHD = ['/usr/sbin/sshd', '/usr/bin/sshd'].find(p => { try { execFileSync(p, ['-V'], { stdio: 'ignore' }); return true; } catch (e) { return e.status !== undefined && e.code !== 'ENOENT'; } });
if (!SSHD) { console.log('No sshd here: skipped'); process.exit(0); }
const D = mkdtempSync(path.join(os.tmpdir(), 'ws-sshd-'));
const PORT = 22000 + Math.floor(Math.random() * 1000), LINK = 23780, GAME = 23778, OTHER = 23790;
execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', path.join(D, 'host')]);
execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', path.join(D, 'user')]);
writeFileSync(path.join(D, 'sshd_config'), [`Port ${PORT}`, 'ListenAddress 127.0.0.1', `HostKey ${D}/host`, `AuthorizedKeysFile ${D}/authorized_keys`, 'PasswordAuthentication no', 'KbdInteractiveAuthentication no', 'UsePAM no', 'StrictModes no', `PidFile ${D}/pid`].join('\n') + '\n');
const pub = readFileSync(path.join(D, 'user.pub'), 'utf8').trim();
const keyLine = authorizedKeysLine(pub).replace('127.0.0.1:3780', `127.0.0.1:${LINK}`).replace('127.0.0.1:3778', `127.0.0.1:${GAME}`);
const sshd = spawn(SSHD, ['-D', '-e', '-f', path.join(D, 'sshd_config')], { stdio: 'ignore' });
const SSH = ['-F', '/dev/null', '-p', String(PORT), '-i', path.join(D, 'user'), '-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=/dev/null', '-o', 'BatchMode=yes', '-o', 'LogLevel=ERROR', `${os.userInfo().username}@127.0.0.1`];
const servers = [LINK, OTHER].map(p => net.createServer(s => s.end(`hi${p}\n`)).listen(p, '127.0.0.1'));
const read = port => new Promise(ok => { let got = ''; const s = net.connect(port, '127.0.0.1'); s.on('data', d => { got += d; }); s.on('error', () => ok('')); s.on('close', () => ok(got.trim())); setTimeout(() => s.destroy(), 2000); });
// sshd delays a key after a failure: each try waits it out
const run = args => spawnSync('ssh', [...SSH, ...args], { encoding: 'utf8', timeout: 15000 });
try {
  await sleep(800);
  writeFileSync(path.join(D, 'authorized_keys'), `restrict ${pub}\n`);
  check(run(['echo SHELL_RAN']).stdout.includes('SHELL_RAN'), '`restrict` alone still runs a command (why the line forces one)');
  writeFileSync(path.join(D, 'authorized_keys'), `restrict,permitlisten="none" ${pub}\n`);
  check(/Permission denied/.test(run(['true']).stderr), 'permitlisten="none" makes OpenSSH reject the whole key');
  await sleep(5500);
  writeFileSync(path.join(D, 'authorized_keys'), keyLine + '\n');
  const exec = run(['echo SHELL_RAN']);
  check(!exec.stdout.includes('SHELL_RAN') && exec.status === 1, `the helper's key runs no command (exit ${exec.status})`);
  const fwd = spawn('ssh', [...SSH, '-N', '-L', `13780:127.0.0.1:${LINK}`, '-L', `13790:127.0.0.1:${OTHER}`, '-R', `127.0.0.1:14000:127.0.0.1:${OTHER}`, '-R', `127.0.0.1:1:127.0.0.1:${OTHER}`], { stdio: 'ignore' });
  await sleep(2500);
  check(await read(13780) === `hi${LINK}`, 'a local forward to the link port works');
  check(await read(13790) === '', 'a local forward to any other port is refused');
  check(await read(14000) === '', 'a remote forward is refused');
  check(await read(1) === '', 'a remote forward on port 1 can\'t bind');
  fwd.kill();
} catch (e) { console.error(e); failures++; }
finally { sshd.kill(); for (const s of servers) s.close(); await sleep(300); rmSync(D, { recursive: true, force: true }); }
console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
