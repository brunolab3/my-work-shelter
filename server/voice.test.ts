import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { Dictations, voiceText, type VoiceEvent } from './voice.ts';

describe('dictation', () => {
  it("names a language Windows can't recognise offline in the game's words", () => {
    const s = voiceText('error', 'NO_RECOGNIZER ja-JP (es-ES)');
    expect(s).toContain('ja-JP');
    expect(s).toContain('es-ES');
    expect(s).not.toContain('NO_RECOGNIZER');
    expect(voiceText('partial', 'hola')).toBe('hola');
    expect(voiceText('error', 'otra cosa')).toBe('otra cosa');
  });

  // Windows' own offline recognizer, end to end: Spanish speech synthesised by Windows goes in as the client sends it
  // (16-bit PCM, 16 kHz, mono, in chunks), and the transcript comes back as partials and one final
  it.runIf(process.platform === 'win32')('transcribes speech on Windows, offline', async () => {
    // inside the game's ignored data folder, not %TEMP%: Windows may refuse to run a program from there (spawn EPERM)
    const data = path.join(import.meta.dirname, '..', '.data');
    mkdirSync(data, { recursive: true });
    const dir = mkdtempSync(path.join(data, 'voice-test-'));
    try {
      const pcm = path.join(dir, 'sample.pcm');
      execFileSync('powershell.exe', ['-NoProfile', '-Command', [
        'Add-Type -AssemblyName System.Speech',
        '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
        "$v = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like 'es*' } | Select-Object -First 1",
        'if ($v) { $s.SelectVoice($v.VoiceInfo.Name) }',
        '$f = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)',
        '$m = New-Object System.IO.MemoryStream; $s.SetOutputToAudioStream($m, $f)',
        "$s.Speak('Abre el plan de trabajo, por favor.')",
        `[System.IO.File]::WriteAllBytes('${pcm}', $m.ToArray())`,
      ].join('; ')], { windowsHide: true });
      const audio = readFileSync(pcm);
      const events: VoiceEvent[] = [];
      const d = new Dictations(dir);
      const final = new Promise<VoiceEvent>(ok => d.start('v1', 'es-ES', {}, e => { events.push(e); if (e.state === 'final' || e.state === 'error') ok(e); }));
      for (let i = 0; i < audio.length; i += 8000) d.audio('v1', audio.subarray(i, i + 8000).toString('base64'));
      d.finish('v1');
      const end = await final;
      expect(end.state, end.text).toBe('final');
      expect(end.text?.toLowerCase()).toContain('plan de trabajo');
      expect(events.some(e => e.state === 'partial')).toBe(true);
    } finally {
      // the transcriber exits just after its final, and Windows holds its folder a moment longer
      for (let i = 0; ; i++) {
        try { rmSync(dir, { recursive: true, force: true }); break; }
        catch (e) { if (i >= 40) throw e; await new Promise(r => setTimeout(r, 250)); }
      }
    }
  }, 240_000);
});
