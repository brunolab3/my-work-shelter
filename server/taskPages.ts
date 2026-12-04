// A task's pages on disk (shared/sessionPages.ts, TASK_LAYOUT): the plans and reports in its worktrees' `tmp/`, the
// repo's own `plans/` entries naming its key and its room's plans folder, so 📄 lists them linked or not and across
// conversations. Read when the intercom asks (on opening and after each turn), never polled; the same key within 10 s
// shares one read. When the worktree is removed (server/taskCleanup.ts), its plans and reports are archived first.
// Room settings: SavedRoom.plansFolder.
import { promises as fs, existsSync } from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { TASK_LAYOUT, isCompare } from '../shared/sessionPages.ts';

const OF_PAGE = /\.(html?|md|markdown)$/i;
const MAX = 200;

/** Where a task worktree's plans go: the repo's own `plans/` when it has one, else the room's plans folder, else
 *  `tmp/plans` (TASK_LAYOUT); reports in the plans folder or `tmp/reports`. Absolute paths */
export function taskFolders(worktree: string, key: string, plansFolder?: string) {
  const own = plansFolder ? path.join(plansFolder, key) : undefined;
  return {
    plans: existsSync(path.join(worktree, 'plans')) ? path.join(worktree, 'plans', key) : own ?? path.join(worktree, TASK_LAYOUT.plans),
    reports: own ?? path.join(worktree, TASK_LAYOUT.reports),
    tmp: path.join(worktree, 'tmp'),
  };
}

// the pages in a folder and its subfolders down to `depth` (path → mtime)
async function pagesIn(dir: string, depth: number, out: Map<string, number>) {
  const list = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const d of list) {
    if (out.size >= MAX) return;
    const p = path.join(dir, d.name);
    if (d.isDirectory() && depth > 0) await pagesIn(p, depth - 1, out);
    else if (d.isFile() && OF_PAGE.test(d.name) && !isCompare(p)) { const st = await fs.stat(p).catch(() => null); if (st) out.set(p, st.mtimeMs); }
  }
}

/** The pages of task `key` (path → when it last changed) in its worktrees and in `folders` (its rooms' plans folder
 *  `<folder>/<KEY>` and `<folder>/archivo/<KEY>`, the game's archive of it) */
export async function taskPages(key: string, worktrees: string[], folders: string[]): Promise<Record<string, number>> {
  const out = new Map<string, number>();
  const named = (n: string) => n.toLowerCase().includes(key.toLowerCase());
  for (const w of worktrees) {
    // loose pages in tmp/ (where dwellers left them before the layout), then plans and reports; logs, shots, scratch never
    await pagesIn(path.join(w, 'tmp'), 0, out);
    await pagesIn(path.join(w, TASK_LAYOUT.plans), 2, out);
    await pagesIn(path.join(w, TASK_LAYOUT.reports), 2, out);
    // the repo's own convention: plans/<KEY>/, plans/<KEY>_spec.md
    for (const d of await fs.readdir(path.join(w, 'plans'), { withFileTypes: true }).catch(() => [])) {
      if (!named(d.name)) continue;
      const p = path.join(w, 'plans', d.name);
      if (d.isDirectory()) await pagesIn(p, 2, out);
      else if (OF_PAGE.test(d.name)) { const st = await fs.stat(p).catch(() => null); if (st) out.set(p, st.mtimeMs); }
    }
  }
  for (const f of new Set(folders)) await pagesIn(f, 2, out);
  return Object.fromEntries([...out].slice(0, MAX));
}

const recent = new Map<string, { at: number; read: Promise<Record<string, number>> }>();
/** `taskPages`, shared by the intercoms that ask for the same task within 10 s */
export function taskPagesCached(key: string, worktrees: string[], folders: string[], now = Date.now()) {
  const id = [key, ...worktrees, '|', ...folders].join('\n'), r = recent.get(id);
  if (r && now - r.at < 10_000) return r.read;
  for (const [k, x] of recent) if (now - x.at >= 10_000) recent.delete(k);
  const read = taskPages(key, worktrees, folders);
  recent.set(id, { at: now, read });
  return read;
}

/** Before a task worktree is removed: its plans and reports in `tmp/` (and loose pages there) are copied to `archive`
 *  (`<plans folder>/archivo/<KEY>` or the game's own), keeping their names (a taken one gets a time suffix), and the
 *  room's `<plans folder>/<KEY>` (`own`) moves there too. Logs, shots and scratch go with the worktree. How many */
export async function archiveTaskPages(worktree: string, archive: string, own?: string): Promise<number> {
  const found = new Map<string, number>();
  await pagesIn(path.join(worktree, 'tmp'), 0, found);
  await pagesIn(path.join(worktree, TASK_LAYOUT.plans), 2, found);
  await pagesIn(path.join(worktree, TASK_LAYOUT.reports), 2, found);
  if (own) await pagesIn(own, 2, found);
  if (!found.size) return 0;
  await fs.mkdir(archive, { recursive: true });
  let n = 0;
  for (const p of found.keys()) {
    const name = path.basename(p), to = existsSync(path.join(archive, name)) ? path.join(archive, name.replace(/(\.[^.]+)$/, `-${Date.now()}$1`)) : path.join(archive, name);
    await (own && p.startsWith(own + path.sep) ? fs.rename(p, to) : fs.copyFile(p, to)).then(() => { n++; }, () => {});
  }
  // the plans folder's own, emptied of pages: gone if nothing else is left in it
  if (own) await fs.rmdir(own).catch(() => {});
  return n;
}

/** The game's archive for tasks whose room has no plans folder, cleaned after `days` like the compares */
export async function cleanArchive(dir: string, days = 30) {
  const limit = Date.now() - days * 86_400_000;
  for (const d of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (!d.isDirectory()) continue;
    const p = path.join(dir, d.name), st = await fs.stat(p).catch(() => null);
    if (st && st.mtimeMs < limit) await fs.rm(p, { recursive: true, force: true }).catch(() => {});
  }
}

/** A task worktree's `tmp/` stays out of git: when the repo doesn't ignore it, `tmp/` goes into its `.git/info/exclude`
 *  (local, never committed). Once per worktree per run */
const excluded = new Set<string>();
export function excludeTmp(worktree: string) {
  if (excluded.has(worktree)) return;
  excluded.add(worktree);
  execFile('git', ['-C', worktree, 'check-ignore', '-q', 'tmp/x.md'], err => {
    if (!err || (err as any).code !== 1) return;   // 0: already ignored; anything but 1: not a repo
    execFile('git', ['-C', worktree, 'rev-parse', '--git-common-dir'], async (e, out) => {
      if (e) return;
      const file = path.join(path.resolve(worktree, String(out).trim()), 'info', 'exclude');
      const text = await fs.readFile(file, 'utf8').catch(() => '');
      await fs.mkdir(path.dirname(file), { recursive: true }).catch(() => {});
      await fs.appendFile(file, `${text && !text.endsWith('\n') ? '\n' : ''}# work-shelter: task pages and scratch (TASK_LAYOUT)\ntmp/\n`).catch(() => {});
    });
  });
}
