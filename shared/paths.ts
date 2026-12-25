// One form for the paths the game compares (session cwds, worktree paths, room folders), on any OS and in the client,
// which doesn't know the server's OS. On Windows Node gives `C:\repo\.claude\worktrees\x` (path.join, a hook's cwd) and
// git `C:/repo/.claude/worktrees/x`; a drive letter may come in either case. Pure, so tests run with Windows-style paths
// anywhere.

/** Forward slashes, a drive letter in capitals, no repeated or trailing slash (a root keeps its own: `/`, `C:/`; a UNC
 *  path its leading `//`). A POSIX path without backslashes comes back as it was */
export function slashPath(p: string): string;
export function slashPath(p: string | undefined): string | undefined;
export function slashPath(p: string | undefined): string | undefined {
  if (!p) return p;
  const unc = /^[\\/]{2}(?![\\/])/.test(p);
  let s = p.replace(/[\\/]+/g, '/').replace(/^([a-z]):/, (_, d: string) => d.toUpperCase() + ':');
  if (unc) s = '/' + s;
  if (s.length > 1 && s.endsWith('/') && !/^[A-Z]:\/$/.test(s) && !(unc && s === '//')) s = s.slice(0, -1);
  return /^[A-Z]:$/.test(s) ? s + '/' : s;
}

/** A Windows path (a drive letter or UNC): its file system ignores case */
const windowsPath = (p: string) => /^[A-Z]:\//.test(p) || p.startsWith('//');
const keyOf = (p: string) => { const s = slashPath(p); return windowsPath(s) ? s.toLowerCase() : s; };

/** The same folder, whatever the separators, the drive letter's case or a trailing slash (and, on Windows, any case) */
export function samePath(a: string | undefined, b: string | undefined): boolean {
  return !!a && !!b && keyOf(a) === keyOf(b);
}

/** `p` is `dir` or below it, with the same tolerance as samePath */
export function insidePath(p: string | undefined, dir: string | undefined): boolean {
  if (!p || !dir) return false;
  const a = keyOf(p), d = keyOf(dir);
  return a === d || a.startsWith(d.endsWith('/') ? d : d + '/');
}

/** The root of the worktree under `.claude/worktrees` a folder is in (also from a subfolder of it), in slash form */
export function worktreeRootOf(dir: string | undefined): string | undefined {
  return dir ? /^(.*\/\.claude\/worktrees\/[^/]+)/.exec(slashPath(dir))?.[1] : undefined;
}
