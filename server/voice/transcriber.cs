// Intercom dictation on Windows, the counterpart of transcriber.swift: Windows' own offline recognizer (System.Speech,
// SAPI desktop dictation), no network, no account, no cost. Raw PCM (16-bit, 16 kHz, mono) on stdin; JSON lines on
// stdout: {"t":"ready"}, {"t":"partial","text":…} while speaking, and one {"t":"final","text":…} when stdin ends, or
// {"t":"error","text":…}. Compiled once by server/voice.ts with the .NET Framework's csc.exe (C# 5).
using System;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Speech.AudioFormat;
using System.Speech.Recognition;
using System.Text;
using System.Threading;

// SAPI asks for a seekable stream and checks its position; stdin is a pipe, so this one only counts what was read
class PipeStream : Stream {
  readonly Stream inner; long read;
  public PipeStream(Stream inner) { this.inner = inner; }
  public override bool CanRead { get { return true; } }
  public override bool CanSeek { get { return true; } }
  public override bool CanWrite { get { return false; } }
  public override long Length { get { return long.MaxValue; } }
  public override long Position { get { return read; } set { } }
  public override int Read(byte[] buffer, int offset, int count) { var n = inner.Read(buffer, offset, count); read += n; return n; }
  public override long Seek(long offset, SeekOrigin origin) { return read; }
  public override void Flush() { }
  public override void SetLength(long value) { throw new NotSupportedException(); }
  public override void Write(byte[] buffer, int offset, int count) { throw new NotSupportedException(); }
}

static class Transcriber {
  static readonly object Gate = new object();
  static Stream output;

  static string Json(string s) {
    var b = new StringBuilder("\"");
    foreach (var c in s) {
      if (c == '"' || c == '\\') b.Append('\\').Append(c);
      else if (c < ' ') b.AppendFormat("\\u{0:x4}", (int)c);
      else b.Append(c);
    }
    return b.Append('"').ToString();
  }

  static void Emit(string t, string text = null) {
    var line = "{\"t\":" + Json(t) + (text == null ? "" : ",\"text\":" + Json(text)) + "}\n";
    var bytes = Encoding.UTF8.GetBytes(line);
    lock (Gate) { output.Write(bytes, 0, bytes.Length); output.Flush(); }
  }

  // the installed recognizer for the language: the same culture, else one of the same language (es-MX for es-ES)
  static RecognizerInfo Pick(string language) {
    var all = SpeechRecognitionEngine.InstalledRecognizers();
    CultureInfo wanted;
    try { wanted = new CultureInfo(language.Replace('_', '-')); } catch { wanted = CultureInfo.CurrentUICulture; }
    return all.FirstOrDefault(r => r.Culture.Name.Equals(wanted.Name, StringComparison.OrdinalIgnoreCase))
      ?? all.FirstOrDefault(r => r.Culture.TwoLetterISOLanguageName == wanted.TwoLetterISOLanguageName);
  }

  static int Main(string[] args) {
    output = Console.OpenStandardOutput();
    var language = args.Length > 0 ? args[0] : "es-ES";
    try {
      var info = Pick(language);
      if (info == null) {
        var have = string.Join(", ", SpeechRecognitionEngine.InstalledRecognizers().Select(r => r.Culture.Name));
        Emit("error", "NO_RECOGNIZER " + language + " (" + (have.Length > 0 ? have : "-") + ")");
        return 2;
      }
      var said = new StringBuilder();
      var done = new ManualResetEvent(false);
      using (var engine = new SpeechRecognitionEngine(info)) {
        engine.LoadGrammar(new DictationGrammar());
        engine.SetInputToAudioStream(new PipeStream(Console.OpenStandardInput()),new SpeechAudioFormatInfo(16000, AudioBitsPerSample.Sixteen, AudioChannel.Mono));
        engine.SpeechHypothesized += (s, e) => { lock (said) Emit("partial", (said + e.Result.Text).Trim()); };
        engine.SpeechRecognized += (s, e) => { lock (said) { said.Append(e.Result.Text).Append(' '); Emit("partial", said.ToString().Trim()); } };
        engine.RecognizeCompleted += (s, e) => {
          if (e.Error != null) Emit("error", e.Error.Message);
          else lock (said) Emit("final", said.ToString().Trim());
          done.Set();
        };
        engine.RecognizeAsync(RecognizeMode.Multiple);
        Emit("ready");
        done.WaitOne();
      }
      return 0;
    } catch (Exception e) {
      Emit("error", e.Message);
      return 1;
    }
  }
}
