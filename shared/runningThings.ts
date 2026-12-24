// What is running (the top bar's memory chip, web/src/ui/RunningThings.tsx): the game's own processes, each dweller's
// `claude` with what it started, and the servers listening on a local port. The server reads `ps` and `lsof` only when
// asked (server/runningThings.ts), never on its own.

export interface ProcessInfo { pid: number; ppid: number; mb: number; ageS: number; command: string; ports?: number[]; depth?: number }
/** server: the game's server; supervisor: what relaunches it; main, renderer, gpu: the Electron app; terminals: the host of
 *  the game's terminals; helper: any other process of the game (Electron utilities, the launcher, git runs) */
export type GamePart = 'server' | 'supervisor' | 'main' | 'renderer' | 'gpu' | 'terminals' | 'helper';
export interface GameProcess extends ProcessInfo { part: GamePart }
/** a dweller's `claude`; children: its descendants (depth 1 = started by it), the only processes the game may stop */
export interface DwellerProcess extends ProcessInfo { sessionId: string; children: ProcessInfo[] }
/** a server listening on a local port; by: the dweller whose `claude` it descends from, if any; parent: who started it */
export interface DevServer extends ProcessInfo { sessionId?: string; parent?: { pid: number; command: string } }
/** game: its processes but the helpers, which go as one line (helpers: how many and their memory); gameMb: the section's total, helpers included */
/** `leftovers`: what dwellers started and outlived its parent (reparented to PID 1, still carrying the conversation's
 *  mark), each root with what it started under it */
export interface RunningSnapshot { at: number; game: GameProcess[]; helpers: { count: number; mb: number }; gameMb: number; dwellers: DwellerProcess[]; leftovers: DwellerProcess[]; devServers: DevServer[]; totalMb: number }

/** While the popover is open it asks again every this many ms; closed, never */
export const RUNNING_REFRESH_MS = 4000;
/** The memory threshold, chosen in Options and kept in the game's settings (`memoryThreshold`, MB): the chip is amber
 *  from 75 % of it and red over it, and over it the game raises the memory notice (server/processReaper.ts) */
export const MEMORY_THRESHOLDS = [4096, 6144, 8192, 12288, 16384, 20480, 24576];
export const DEFAULT_MEMORY_THRESHOLD = 12288;
export const memoryThresholdOf = (v: unknown) => MEMORY_THRESHOLDS.includes(v as number) ? v as number : DEFAULT_MEMORY_THRESHOLD;
export function memoryLight(totalMb: number | undefined, thresholdMb: number): 'gray' | 'green' | 'yellow' | 'red' {
  if (totalMb == null) return 'gray';
  return totalMb > thresholdMb ? 'red' : totalMb > thresholdMb * 0.75 ? 'yellow' : 'green';
}
export const formatMb = (mb: number) => mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`;

/** `ps` etime (`[[dd-]hh:]mm:ss`) → seconds */
export function parseEtime(s: string): number {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(s.trim());
  return m ? (Number(m[1] ?? 0) * 86400 + Number(m[2] ?? 0) * 3600 + Number(m[3]) * 60 + Number(m[4])) : 0;
}
