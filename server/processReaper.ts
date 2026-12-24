// The reaper and the memory notice, on the running-things snapshot read once a minute (server/main.ts). What dwellers
// left behind (`leftovers`: a test run's workers after its Bash call was cut or timed out, a build or a dev server whose
// conversation closed or whose game restarted) is stopped: test runs and builds a minute after they start, since their
// run is gone; anything else once its conversation has had no `claude` for an hour (resumed, it keeps them). Over the
// memory threshold (settings `memoryThreshold`), a notice names the biggest processes and offers to stop those a dweller
// started; it is raised again only after the total drops below 85 % of the threshold.
import type { DwellerProcess, ProcessInfo, RunningSnapshot } from '../shared/runningThings.ts';
import { stopProcesses } from './sessionProcesses.ts';

/** Test runners and builds (also through a package manager's script): an orphaned one is never doing anything anyone
 *  waits for. Only the leftover's own command counts: a dev server's esbuild child doesn't make it a build */
const RUNNER = /\b(vitest|jest|karma|mocha|pytest|playwright|cypress|esbuild|webpack|tsc|ng (test|build|e2e)|vite build|nx (test|build)|(npm|pnpm|yarn)( run)? (test|build)\S*)(?![\w-])|\(vitest( \d+)?\)/;
export const isRunner = (command: string) => RUNNER.test(command);
export const RUNNER_AFTER_S = 60;
export const OTHER_AFTER_MS = 60 * 60_000;

const weight = (d: DwellerProcess) => d.mb + d.children.reduce((t, c) => t + c.mb, 0);
const seenKey = (p: ProcessInfo) => `${p.pid} ${p.command}`;

/** The leftovers to stop now; `seen` keeps when each was first seen without its conversation (and forgets the gone) */
export function reapable(snap: RunningSnapshot, seen: Map<string, number>, now = Date.now()): DwellerProcess[] {
  const alive = new Set(snap.dwellers.map(d => d.sessionId));
  const present = new Set<string>();
  const r = snap.leftovers.filter(l => {
    if (isRunner(l.command)) return l.ageS >= RUNNER_AFTER_S;
    if (alive.has(l.sessionId)) return false;
    const k = seenKey(l); present.add(k);
    if (!seen.has(k)) seen.set(k, now);
    return now - seen.get(k)! >= OTHER_AFTER_MS;
  });
  for (const k of seen.keys()) if (!present.has(k)) seen.delete(k);
  return r;
}

export interface Big { pid: number; mb: number; command: string; sessionId?: string; part?: string; stoppable: boolean }
/** The biggest processes, each with what it started under it: the game's own, each `claude`, each dweller's job (a
 *  direct child of its `claude`) and each leftover; only jobs and leftovers can be stopped */
export function biggest(snap: RunningSnapshot, n = 5): Big[] {
  const r: Big[] = snap.game.map(p => ({ pid: p.pid, mb: p.mb, command: p.command, part: p.part, stoppable: false }));
  for (const d of snap.dwellers) {
    r.push({ pid: d.pid, mb: d.mb, command: d.command, sessionId: d.sessionId, stoppable: false });
    d.children.forEach((c, i) => {
      if ((c.depth ?? 1) !== 1) return;
      let mb = c.mb;
      for (let j = i + 1; j < d.children.length && (d.children[j].depth ?? 1) > (c.depth ?? 1); j++) mb += d.children[j].mb;
      r.push({ pid: c.pid, mb, command: c.command, sessionId: d.sessionId, stoppable: true });
    });
  }
  for (const l of snap.leftovers) r.push({ pid: l.pid, mb: weight(l), command: l.command, sessionId: l.sessionId, stoppable: true });
  return r.sort((a, b) => b.mb - a.mb).slice(0, n);
}

export interface ReaperCtx {
  read: () => Promise<RunningSnapshot>;
  threshold: () => number;
  /** what was stopped, to tell the Overseer */
  stopped: (l: DwellerProcess[]) => void;
  /** over the threshold: the notice with the biggest */
  over: (totalMb: number, thresholdMb: number, big: Big[]) => void;
}

export class Reaper {
  private seen = new Map<string, number>();
  private armed = true;
  private timer?: ReturnType<typeof setTimeout>;
  constructor(private ctx: ReaperCtx, private stop: typeof stopProcesses = stopProcesses) {}

  async sweep(now = Date.now()) {
    const snap = await this.ctx.read();
    const dead = reapable(snap, this.seen, now);
    for (const l of dead) this.stop([l, ...l.children]);
    if (dead.length) this.ctx.stopped(dead);
    const gone = new Set(dead.flatMap(l => [l.pid, ...l.children.map(c => c.pid)]));
    const total = snap.totalMb - dead.reduce((s, l) => s + weight(l), 0), limit = this.ctx.threshold();
    if (total > limit && this.armed) { this.armed = false; this.ctx.over(total, limit, biggest({ ...snap, leftovers: snap.leftovers.filter(l => !gone.has(l.pid)) })); }
    else if (total < limit * 0.85) this.armed = true;
  }
  /** a sweep in `ms` (after an interrupted turn, whose command's workers may have been left behind) */
  soon(ms = 15_000) { clearTimeout(this.timer); this.timer = setTimeout(() => this.sweep().catch(() => {}), ms); this.timer.unref?.(); }
}
