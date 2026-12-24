// The Review room's copies of a repo (reviewRoom.ts, compareReview.ts, prAiReview.ts): each one a repository of its own
// that borrows the repo room's objects (`objects/info/alternates`, as `git clone --shared` does) and fetches the rest
// from the room's own origin. Nothing of it is registered in the room's .git (no worktree record, no refs), so no git
// command run in the room sees or touches it, and removing it is deleting its folder.
// Copies made before were worktrees of the room (`.git` a file): they keep working, go with `git worktree remove` of
// their own path, and are made again as copies when nothing is open or changed in them (`legacyCopy`).
import { existsSync, lstatSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { moveAway, removeWorktree } from './worktreeRemove.ts';

type Git = (cwd: string, args: string[]) => Promise<string>;

const inside = (dir: string, p: string) => (path.resolve(p) + path.sep).startsWith(path.resolve(dir) + path.sep);

/** A copy from before: a worktree of its repo room */
export const legacyCopy = (dir: string) => { try { return lstatSync(path.join(dir, '.git')).isFile(); } catch { return false; } };

/** A new copy of the repo `room` (any of its worktrees) in `folder` (missing or empty), with no checkout yet: its
 *  `origin` is the room's, for fetching the PR (read-only towards GitHub, as a pull) */
export async function makeCopy(git: Git, room: string, folder: string) {
  const common = (await git(room, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).trim();
  const origin = (await git(room, ['remote', 'get-url', 'origin']).catch(() => '')).trim();
  await fs.mkdir(folder, { recursive: true });
  await git(folder, ['init', '-q']);
  await fs.writeFile(path.join(folder, '.git', 'objects', 'info', 'alternates'), path.join(common, 'objects') + '\n');
  if (origin) await git(folder, ['remote', 'add', 'origin', origin]);
}

/** Removes a copy inside `root`: a copy's folder leaves its place in one step and is deleted in the background
 *  (worktreeRemove.ts); one from before also leaves its room's worktree list (only its own entry). Loose files are the
 *  caller's (to the Trash first) */
export async function removeCopy(git: Git, root: string, dir: string) {
  if (!existsSync(dir) || !inside(root, dir)) return;
  if (legacyCopy(dir)) {
    const common = (await git(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir']).catch(() => '')).trim();
    if (common) await removeWorktree(git, path.dirname(common), dir, { force: true }).catch(() => '');
  }
  if (existsSync(dir)) moveAway(dir, path.join(root, '.shelter-removing'));
}
