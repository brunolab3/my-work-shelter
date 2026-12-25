// Dictado del intercomunicador: la voz del Supervisor se transcribe en el propio Mac con el dictado de macOS 26
// (SpeechAnalyzer; server/voice/transcriber.swift). Sin red, sin cuentas y sin coste: nada de inferencia del refugio.
// El cliente graba el micrófono (PCM de 16 bits, 16 kHz, mono) y lo manda en trozos; aquí cada dictado es un proceso
// del transcriptor que recibe el audio por stdin y devuelve lo transcrito, en vivo, por stdout.
// El transcriptor se compila con swiftc la primera vez (o cuando cambia su código) y se guarda en DATOS/bin.
import path from 'node:path';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { t } from '../shared/language.ts';

// On Windows the same protocol comes from Windows' own offline recognizer (System.Speech, server/voice/transcriber.cs),
// compiled once with the .NET Framework's csc.exe, which every Windows 10/11 has.
const WINDOWS = process.platform === 'win32';
const SOURCE = path.join(import.meta.dirname, 'voice', WINDOWS ? 'transcriber.cs' : 'transcriber.swift');
const MAX_MS = 5 * 60_000;   // un dictado no dura más de cinco minutos

export type VoiceEvent = { state: 'descargando' | 'ready' | 'partial' | 'final' | 'error'; text?: string };

// System.Speech lives only in the global assembly cache, not beside csc.exe
function speechAssembly(windir: string): string | undefined {
  const dir = path.join(windir, 'Microsoft.NET', 'assembly', 'GAC_MSIL', 'System.Speech');
  try { for (const v of readdirSync(dir)) { const f = path.join(dir, v, 'System.Speech.dll'); if (existsSync(f)) return f; } } catch {}
  return undefined;
}

// this platform's compiler call, writing the transcriber to `out` (no `cmd`: no compiler, and `missing` says why)
export function compiler(out: string, windir = process.env.SystemRoot ?? 'C:\\Windows'): { cmd?: string; args: string[]; missing: string } {
  if (!WINDOWS) return { cmd: '/usr/bin/xcrun', args: ['swiftc', '-O', '-suppress-warnings', '-o', out, SOURCE], missing: t('server.voice.needsXcodeTools') };
  const csc = path.join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), speech = speechAssembly(windir);
  return { cmd: existsSync(csc) && speech ? csc : undefined, args: ['-nologo', '-optimize', `-out:${out}`, `-r:${speech}`, '-r:System.Core.dll', SOURCE], missing: t('server.voice.needsDotNet') };
}

// the Windows transcriber names a missing recognizer with a code; the words for it are the game's
export function voiceText(state: string, text?: string): string | undefined {
  const missing = state === 'error' && /^NO_RECOGNIZER (\S+) \((.*)\)$/.exec(text ?? '');
  return missing ? t('server.voice.noRecognizer', { language: missing[1], installed: missing[2] }) : text;
}

let compiling: Promise<string> | null = null;
// el transcriptor compilado de este código (por su huella): si no está, se compila (una sola vez aunque lo pidan varios)
export function transcriber(dataDir: string): Promise<string> {
  return compiling ??= (async () => {
    if (process.platform !== 'darwin' && !WINDOWS) throw new Error(t('server.dictationUsesMacosSOwn'));
    const fingerprint = createHash('sha256').update(readFileSync(SOURCE)).digest('hex').slice(0, 12);
    const dir = path.join(dataDir, 'bin'), exe = WINDOWS ? '.exe' : '';
    const bin = path.join(dir, `transcriptor-${fingerprint}${exe}`);
    if (existsSync(bin)) return bin;
    mkdirSync(dir, { recursive: true });
    const tmp = path.join(dir, `transcriptor-${fingerprint}.tmp${exe}`);
    const c = compiler(tmp);
    if (!c.cmd) throw new Error(c.missing);
    await new Promise<void>((ok, ko) => execFile(c.cmd!, c.args, { timeout: 180_000, windowsHide: true }, (err, stdout, stderr) => {
      if (!err) return ok();
      const withoutCompiler = /xcrun: error|unable to find utility|no developer tools|ENOENT/i.test(String(stderr) + err.message);
      // csc writes its errors to stdout
      const said = (String(stderr).trim() || String(stdout).trim()).split(/\r?\n/).slice(-3).join(' ');
      ko(new Error(withoutCompiler ? c.missing : t('server.voice.couldNotPrepare', { error: said || err.message })));
    }));
    renameSync(tmp, bin);
    // los de versiones anteriores del transcriptor ya no sirven
    for (const f of readdirSync(dir)) if (f.startsWith('transcriptor-') && path.join(dir, f) !== bin) rmSync(path.join(dir, f), { force: true });
    return bin;
  })().catch(e => { compiling = null; throw e; });
}

interface Dictation { p?: ChildProcess; queue: Buffer[]; end: boolean; timer: NodeJS.Timeout; owner: unknown }

export class Dictations {
  private d = new Map<string, Dictation>();
  constructor(private dataDir: string) {}

  // al arrancar el servidor se compila (si hace falta) para que el primer dictado no espere
  stage() { transcriber(this.dataDir).catch(() => {}); }

  start(id: string, language: string, owner: unknown, emit: (e: VoiceEvent) => void) {
    this.cancel(id);
    const x: Dictation = { queue: [], end: false, owner, timer: setTimeout(() => this.finish(id), MAX_MS) };
    x.timer.unref();
    this.d.set(id, x);
    transcriber(this.dataDir).then(bin => {
      if (this.d.get(id) !== x) return;
      const p = spawn(bin, [/^[a-z]{2,3}([-_][A-Za-z0-9]+)*$/.test(language) ? language : 'es-ES'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      x.p = p;
      let last: VoiceEvent['state'] | null = null, err = '';
      createInterface({ input: p.stdout! }).on('line', l => {
        try { const j = JSON.parse(l); last = j.t; emit({ state: j.t, text: voiceText(j.t, j.text) }); } catch {}
      });
      p.stderr!.on('data', b => { err = (err + b).slice(-1000); });
      p.stdin!.on('error', () => {});
      p.on('close', code => {
        if (this.d.get(id) === x) { clearTimeout(x.timer); this.d.delete(id); }
        if (last !== 'final' && last !== 'error' && !p.killed) emit({ state: 'error', text: t('server.voice.cutOff', { code: code ? t('server.voice.code', { code: code }) : '', error: err.trim() ? `: ${err.trim().split('\n').pop()}` : '' }) });
      });
      for (const b of x.queue.splice(0)) p.stdin!.write(b);
      if (x.end) p.stdin!.end();
    }).catch(e => { if (this.d.get(id) === x) { clearTimeout(x.timer); this.d.delete(id); emit({ state: 'error', text: (e as Error).message }); } });
  }

  audio(id: string, base64: string) {
    const x = this.d.get(id); if (!x || x.end) return;
    const b = Buffer.from(base64, 'base64');
    if (x.p) x.p.stdin!.write(b); else x.queue.push(b);
  }

  // se acabó de hablar: el transcriptor termina con lo que tiene y manda el texto final
  finish(id: string) {
    const x = this.d.get(id); if (!x || x.end) return;
    x.end = true;
    x.p?.stdin!.end();
  }

  cancel(id: string) {
    const x = this.d.get(id); if (!x) return;
    clearTimeout(x.timer); this.d.delete(id);
    x.end = true; x.p?.kill();
  }

  // el cliente se ha ido: sus dictados, fuera
  drop(owner: unknown) { for (const [id, x] of this.d) if (x.owner === owner) this.cancel(id); }
  stopAll() { for (const id of [...this.d.keys()]) this.cancel(id); }
}
