// What `ps -E` and `lsof` tell the game on macOS (sessionProcesses.ts, runningThings.ts), read on Windows in one pass:
// every process with its parent, start time and memory and, for the user's own, its command line, working folder and
// the conversation's mark in its environment (read from its PEB, as Process Explorer does); and the local TCP ports
// listening. Windows doesn't reparent: an orphan keeps its dead parent's PID, which may already be someone else's. So a
// process whose parent is gone or started after it is given parent 1 here, as macOS would, and the rest of the game
// reads the same rows on both systems.
import { powershell } from './windowsPowerShell.ts';
import { CONVERSATION_MARK } from './sessionProcesses.ts';

// C# 5 (the compiler of Windows PowerShell 5.1); 64-bit PEB offsets (a 32-bit process, or this one in 32 bits, has no
// command, folder or mark here, only its image's name)
export const SNAPSHOT_CS = `
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class ShelterProcs {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct ENTRY { public uint size; public uint usage; public uint pid; public IntPtr heap; public uint module; public uint threads; public uint ppid; public int priority; public uint flags; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string exe; }
  [StructLayout(LayoutKind.Sequential)]
  struct MEMORY { public uint cb; public uint faults; public UIntPtr peak; public UIntPtr workingSet; public UIntPtr a; public UIntPtr b; public UIntPtr c; public UIntPtr d; public UIntPtr pagefile; public UIntPtr peakPagefile; }
  [StructLayout(LayoutKind.Sequential)]
  struct BASIC { public IntPtr exitStatus; public IntPtr peb; public IntPtr affinity; public IntPtr priority; public IntPtr pid; public IntPtr ppid; }

  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, EntryPoint = "Process32FirstW")] static extern bool First(IntPtr snap, ref ENTRY e);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, EntryPoint = "Process32NextW")] static extern bool Next(IntPtr snap, ref ENTRY e);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll")] static extern bool GetProcessTimes(IntPtr h, out long created, out long exited, out long kernel, out long user);
  [DllImport("kernel32.dll")] static extern bool IsWow64Process(IntPtr h, out bool wow);
  [DllImport("kernel32.dll")] static extern bool ReadProcessMemory(IntPtr h, IntPtr at, byte[] buf, IntPtr size, out IntPtr read);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, EntryPoint = "QueryFullProcessImageNameW")] static extern bool ImageName(IntPtr h, uint flags, StringBuilder name, ref uint size);
  [DllImport("psapi.dll")] static extern bool GetProcessMemoryInfo(IntPtr h, out MEMORY m, uint cb);
  [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr h, int cls, ref BASIC b, int len, out int ret);
  [DllImport("iphlpapi.dll")] static extern uint GetExtendedTcpTable(IntPtr table, ref int size, bool order, int family, int cls, uint reserved);

  const uint QUERY = 0x0400, VM_READ = 0x0010, LIMITED = 0x1000;

  static byte[] Read(IntPtr h, IntPtr at, int n) {
    if (n <= 0 || n > (1 << 20)) return null;
    byte[] b = new byte[n]; IntPtr got;
    return ReadProcessMemory(h, at, b, (IntPtr)n, out got) && (long)got == n ? b : null;
  }
  static IntPtr Pointer(IntPtr h, IntPtr at) { byte[] b = Read(h, at, 8); return b == null ? IntPtr.Zero : (IntPtr)BitConverter.ToInt64(b, 0); }
  // a UNICODE_STRING: Length (bytes), MaximumLength, then its buffer's address at +8
  static string Unicode(IntPtr h, IntPtr at) {
    byte[] s = Read(h, at, 16); if (s == null) return null;
    int len = BitConverter.ToUInt16(s, 0); if (len == 0) return "";
    byte[] b = Read(h, (IntPtr)BitConverter.ToInt64(s, 8), len);
    return b == null ? null : Encoding.Unicode.GetString(b);
  }
  static string Json(string s) {
    if (s == null) return "null";
    StringBuilder r = new StringBuilder("\\"");
    foreach (char c in s) {
      if (c == '"' || c == '\\\\') r.Append('\\\\').Append(c);
      else if (c < ' ') r.Append("\\\\u").Append(((int)c).ToString("x4"));
      else r.Append(c);
    }
    return r.Append('"').ToString();
  }

  public static string Snapshot(string mark) {
    StringBuilder r = new StringBuilder("{\\"procs\\":[");
    IntPtr snap = CreateToolhelp32Snapshot(2, 0);
    ENTRY e = new ENTRY(); e.size = (uint)Marshal.SizeOf(typeof(ENTRY));
    bool first = true, mine64 = IntPtr.Size == 8;
    for (bool ok = First(snap, ref e); ok; ok = Next(snap, ref e)) {
      if (e.pid == 0) continue;
      long created = 0; double mb = 0; string exe = null, command = null, cwd = null, found = null;
      bool full = true;
      IntPtr h = OpenProcess(QUERY | VM_READ, false, e.pid);
      if (h == IntPtr.Zero) { full = false; h = OpenProcess(LIMITED, false, e.pid); }
      if (h != IntPtr.Zero) {
        long x, k, u; if (GetProcessTimes(h, out created, out x, out k, out u)) created = (created - 116444736000000000L) / 10000; else created = 0;
        MEMORY m; if (GetProcessMemoryInfo(h, out m, (uint)Marshal.SizeOf(typeof(MEMORY)))) mb = (double)m.workingSet.ToUInt64() / 1048576;
        StringBuilder name = new StringBuilder(1024); uint size = 1024; if (ImageName(h, 0, name, ref size)) exe = name.ToString();
        bool wow; BASIC b = new BASIC(); int ret;
        if (full && mine64 && IsWow64Process(h, out wow) && !wow && NtQueryInformationProcess(h, 0, ref b, Marshal.SizeOf(typeof(BASIC)), out ret) == 0) {
          IntPtr pars = Pointer(h, b.peb + 0x20);
          if (pars != IntPtr.Zero) {
            cwd = Unicode(h, pars + 0x38);
            command = Unicode(h, pars + 0x70);
            IntPtr env = Pointer(h, pars + 0x80);
            byte[] sz = Read(h, pars + 0x3F0, 8);
            long envSize = sz == null ? 0 : BitConverter.ToInt64(sz, 0);
            byte[] block = env == IntPtr.Zero ? null : Read(h, env, (int)Math.Min(envSize, 1 << 20));
            if (block != null) foreach (string v in Encoding.Unicode.GetString(block).Split('\\0'))
              if (v.StartsWith(mark + "=", StringComparison.OrdinalIgnoreCase)) { found = v.Substring(mark.Length + 1); break; }
          }
        }
        CloseHandle(h);
      }
      if (!first) r.Append(','); first = false;
      r.Append("{\\"pid\\":").Append(e.pid).Append(",\\"ppid\\":").Append(e.ppid).Append(",\\"created\\":").Append(created)
        .Append(",\\"mb\\":").Append(mb.ToString("0.###", System.Globalization.CultureInfo.InvariantCulture))
        .Append(",\\"name\\":").Append(Json(e.exe)).Append(",\\"exe\\":").Append(Json(exe)).Append(",\\"command\\":").Append(Json(command))
        .Append(",\\"cwd\\":").Append(Json(cwd)).Append(",\\"mark\\":").Append(Json(found)).Append('}');
    }
    CloseHandle(snap);
    r.Append("],\\"listen\\":[");
    first = true;
    // TCP_TABLE_OWNER_PID_LISTENER for IPv4 (rows of 24 bytes: port at 8, pid at 20) and IPv6 (56 bytes: 20, 52)
    foreach (int[] f in new int[][] { new int[] { 2, 24, 8, 20 }, new int[] { 23, 56, 20, 52 } }) {
      int size = 0; GetExtendedTcpTable(IntPtr.Zero, ref size, false, f[0], 3, 0);
      if (size <= 0) continue;
      IntPtr t = Marshal.AllocHGlobal(size);
      try {
        if (GetExtendedTcpTable(t, ref size, false, f[0], 3, 0) != 0) continue;
        int n = Marshal.ReadInt32(t);
        for (int i = 0; i < n; i++) {
          IntPtr row = t + 4 + i * f[1];
          int port = Marshal.ReadInt32(row + f[2]); port = ((port & 0xFF) << 8) | ((port >> 8) & 0xFF);
          if (!first) r.Append(','); first = false;
          r.Append('[').Append((uint)Marshal.ReadInt32(row + f[3])).Append(',').Append(port).Append(']');
        }
      } finally { Marshal.FreeHGlobal(t); }
    }
    return r.Append("]}").ToString();
  }
}
`;

export interface WinProcess { pid: number; ppid: number; created: number; mb: number; name: string; exe: string | null; command: string | null; cwd: string | null; mark: string | null }
export interface WinRow { pid: number; ppid: number; mb: number; ageS: number; command: string }
export interface WindowsSnapshot {
  /** as `ps` would give them: an orphan with parent 1, the command line (or the image, `[name]` when unreadable) */
  rows: WinRow[];
  /** pid → its conversation's mark (only the user's own processes) */
  marks: Map<number, string>;
  /** pid → its working folder, without the trailing backslash Windows keeps */
  cwds: Map<number, string>;
  /** pid → its executable's path */
  exes: Map<number, string>;
  /** pid → its listening TCP ports */
  listeners: Map<number, number[]>;
}

/** The C# snapshot's JSON → the rows and maps the game reads (pure) */
export function parseWindowsSnapshot(json: string, now = Date.now()): WindowsSnapshot {
  const raw = JSON.parse(json) as { procs: WinProcess[]; listen: [number, number][] };
  const byPid = new Map(raw.procs.map(p => [p.pid, p]));
  // a parent that is gone, or a newer process that took its PID, is no parent; PID 4 is the System process
  const orphan = (p: WinProcess) => { const parent = byPid.get(p.ppid); return !parent || p.ppid <= 4 || p.ppid === p.pid || (!!parent.created && !!p.created && parent.created > p.created); };
  const snap: WindowsSnapshot = { rows: [], marks: new Map(), cwds: new Map(), exes: new Map(), listeners: new Map() };
  for (const p of raw.procs) {
    snap.rows.push({ pid: p.pid, ppid: orphan(p) ? 1 : p.ppid, mb: p.mb, ageS: p.created ? Math.max(0, Math.floor((now - p.created) / 1000)) : 0, command: p.command?.trim() || `[${p.name}]` });
    if (p.mark) snap.marks.set(p.pid, p.mark);
    if (p.cwd) snap.cwds.set(p.pid, p.cwd.length > 3 ? p.cwd.replace(/\\+$/, '') : p.cwd);
    if (p.exe) snap.exes.set(p.pid, p.exe);
  }
  for (const [pid, port] of raw.listen) if (port && !snap.listeners.get(pid)?.includes(port)) snap.listeners.set(pid, [...(snap.listeners.get(pid) ?? []), port]);
  return snap;
}

let pending: Promise<WindowsSnapshot> | null = null;
/** One snapshot now; asked again while one is being read, it gets that one */
export function windowsSnapshot(): Promise<WindowsSnapshot> {
  const script = `Add-Type -TypeDefinition $In\nOut-Result ([ShelterProcs]::Snapshot('${CONVERSATION_MARK}'))`;
  return pending ??= powershell(script, SNAPSHOT_CS, 20_000).then(j => parseWindowsSnapshot(j)).finally(() => { pending = null; });
}
