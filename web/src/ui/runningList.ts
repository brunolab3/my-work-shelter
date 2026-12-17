// The running-things chip's logic (component: RunningThings.tsx): the snapshot asked while its popover is open, the
// chip's threshold kept in this browser, and how a process is named.
import { DEFAULT_MEMORY_THRESHOLD, MEMORY_THRESHOLDS } from '@shared/runningThings';

/** Asks `read` at once on open and again `everyMs` after each answer while open; closed, nothing runs */
export function pollWhileOpen(read: () => Promise<unknown>, everyMs: number) {
  let open = false, timer: ReturnType<typeof setTimeout> | undefined, run = 0;
  const tick = (n: number) => {
    read().catch(() => {}).finally(() => { if (open && n === run) timer = setTimeout(() => tick(n), everyMs); });
  };
  return {
    open() { if (open) return; open = true; tick(++run); },
    close() { open = false; run++; clearTimeout(timer); },
  };
}

const KEY = 'shelter.memoryThreshold';
let threshold = (() => {
  try { const v = Number(localStorage.getItem(KEY)); if (MEMORY_THRESHOLDS.includes(v)) return v; } catch {}
  return DEFAULT_MEMORY_THRESHOLD;
})();
export const memoryThreshold = () => threshold;
export function setMemoryThreshold(mb: number) { threshold = mb; try { localStorage.setItem(KEY, String(mb)); } catch {} }

/** A process's name: the app's executable (`Electron Helper (Renderer)`) or the command without its path */
export function shortCommand(command: string): string {
  const app = /\.app\/Contents\/MacOS\/(.+?)(?= --|$)/.exec(command);
  if (app) return app[1];
  const [first, ...rest] = command.split(' ');
  const s = [first.split('/').pop(), ...rest].join(' ');
  return s.length > 90 ? s.slice(0, 89) + '…' : s;
}

/** How long it has been running: 45 s, 12 min, 3 h 5 min, 2 d 3 h */
export function formatAge(s: number): string {
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) { const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return m ? `${h} h ${m} min` : `${h} h`; }
  const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600);
  return h ? `${d} d ${h} h` : `${d} d`;
}

/** What groups processes: the name without a trailing instance number, so «node (vitest 13)» joins «node (vitest)» */
export const groupKey = (command: string) => shortCommand(command).replace(/\s+\d+\)$/, ')');

/** Processes that are the same program, as one row: their count, total memory and the oldest age */
export interface ProcessGroup<T> { key: string; count: number; mb: number; ageS: number; members: T[] }

/** One group per program (a lone process is a group of one), largest total first; members keep their order */
export function groupRows<T extends { command: string; mb: number; ageS: number }>(rows: T[], key: (p: T) => string = p => groupKey(p.command)): ProcessGroup<T>[] {
  const by = new Map<string, ProcessGroup<T>>();
  for (const p of rows) {
    const k = key(p), g = by.get(k);
    if (g) { g.count++; g.mb += p.mb; g.ageS = Math.max(g.ageS, p.ageS); g.members.push(p); }
    else by.set(k, { key: k, count: 1, mb: p.mb, ageS: p.ageS, members: [p] });
  }
  return [...by.values()].sort((a, b) => b.mb - a.mb);
}

/** A tree of processes (each with its pid and ppid) grouped among siblings: `inside[i]` is what members[i] started */
export interface GroupedTree<T> { group: ProcessGroup<T>; inside: GroupedTree<T>[][] }
export function groupTree<T extends { pid: number; ppid: number; command: string; mb: number; ageS: number }>(rows: T[]): GroupedTree<T>[] {
  const pids = new Set(rows.map(p => p.pid)), kids = new Map<number, T[]>(), roots: T[] = [];
  for (const p of rows) if (pids.has(p.ppid)) kids.set(p.ppid, [...kids.get(p.ppid) ?? [], p]); else roots.push(p);
  const level = (l: T[]): GroupedTree<T>[] => groupRows(l).map(group => ({ group, inside: group.members.map(m => level(kids.get(m.pid) ?? [])) }));
  return level(roots);
}
