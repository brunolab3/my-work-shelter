// QA of the seat's authorized_keys line (shared/authorizedKeys.ts), both forms (macOS and Windows), against a private
// sshd on 127.0.0.1 run as this user with a throwaway host key and client key: the key is accepted; a command or a
// shell runs the forced command instead (exit 1, nothing printed); -L reaches a permitted port and nothing else; -R
// anywhere but 127.0.0.1:1 is refused. On a Mac this checks the options OpenSSH for Windows parses the same way and
// `exit 1` through sh; cmd.exe and the ProgramData file need a Windows master.
//   node scripts/qa-authorized-keys.mjs [--port 2299]
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, readFileSync, chmodSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { authorizedKeysLine } from '../shared/authorizedKeys.ts';

const PORT = Number(process.argv[process.argv.indexOf('--port') + 1]) || 2299;
const dir = mkdtempSync(path.join(os.tmpdir(), 'qa-keys-'));
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', path.join(dir, 'host')]);
execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', path.join(dir, 'seat')]);
const keys = path.join(dir, 'authorized_keys');
writeFileSync(path.join(dir, 'sshd_config'), [`Port ${PORT}`, 'ListenAddress 127.0.0.1', `HostKey ${path.join(dir, 'host')}`, `AuthorizedKeysFile ${keys}`, 'StrictModes no', 'PasswordAuthentication no', 'KbdInteractiveAuthentication no', `PidFile ${path.join(dir, 'pid')}`, 'LogLevel VERBOSE'].join('\n') + '\n');

// a permitted target and a forbidden one, each answering «ok <port>»
const serve = port => new Promise(ok => { const s = net.createServer(c => c.end(`ok ${port}\n`)); s.listen(port, '127.0.0.1', () => ok(s)); });
const [allowed, other] = [PORT + 1, PORT + 2];
const servers = await Promise.all([serve(allowed), serve(other)]);
const ask = port => new Promise(ok => { const c = net.connect(port, '127.0.0.1'); let b = ''; c.on('data', d => (b += d)); c.on('close', () => ok(b.trim())); c.on('error', () => ok('')); setTimeout(() => { c.destroy(); ok(b.trim()); }, 3000); });
const SSH = ['-F', '/dev/null', '-i', path.join(dir, 'seat'), '-p', String(PORT), '-o', 'IdentitiesOnly=yes', '-o', 'StrictHostKeyChecking=no', '-o', `UserKnownHostsFile=${path.join(dir, 'known')}`, '-o', 'BatchMode=yes', '-o', 'ExitOnForwardFailure=yes'];
const target = `${os.userInfo().username}@127.0.0.1`;

const sshd = spawn('/usr/sbin/sshd', ['-D', '-e', '-f', path.join(dir, 'sshd_config')], { stdio: 'ignore' });
await sleep(800);
try {
  for (const platform of ['darwin', 'win32']) {
    const line = authorizedKeysLine(platform, { publicKey: readFileSync(path.join(dir, 'seat.pub'), 'utf8'), ports: [allowed], seatId: `qa-${platform}` });
    writeFileSync(keys, line + '\n'); chmodSync(keys, 0o600);
    console.log(`\n${platform}: ${line.replace(/ ssh-ed25519 \S+/, ' ssh-ed25519 …')}`);
    let out = '', code = 0;
    try { out = execFileSync('ssh', [...SSH, target, 'echo SHELL_RAN'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { out = String(e.stdout ?? ''); code = e.status; }
    // 255 would be ssh's own failure (a key with bad options is refused: Permission denied)
    check('the key is accepted and a command runs the forced one instead', code === 1 && !out.includes('SHELL_RAN'), `exit ${code}`);
    const fwd = (args, lp) => { const p = spawn('ssh', [...SSH, '-N', ...args, target], { stdio: 'ignore' }); return { p, lp }; };
    const a = fwd(['-L', `${PORT + 3}:127.0.0.1:${allowed}`]); await sleep(1500);
    check('-L to the permitted port works', (await ask(PORT + 3)) === `ok ${allowed}`);
    a.p.kill();
    const b = fwd(['-L', `${PORT + 4}:127.0.0.1:${other}`]); await sleep(1500);
    check('-L to any other port is refused', (await ask(PORT + 4)) === '');
    b.p.kill();
    let rcode = 0;
    try { execFileSync('ssh', [...SSH, '-N', '-R', `127.0.0.1:${PORT + 5}:127.0.0.1:${allowed}`, target], { stdio: 'ignore', timeout: 8000 }); } catch (e) { rcode = e.status ?? -1; }
    check('-R to another port is refused', rcode !== 0, `exit ${rcode}`);
  }
} finally {
  sshd.kill(); servers.forEach(s => s.close());
  rmSync(dir, { recursive: true, force: true });
}
console.log(results.every(Boolean) ? '\nall checks pass' : '\nSOME CHECKS FAILED');
process.exit(results.every(Boolean) ? 0 : 1);
