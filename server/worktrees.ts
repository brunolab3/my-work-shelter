// Worktrees como copias holográficas de quien los creó: inspeccionar (estado y commits), desechar (con lo que se pierde a la vista)
// e integrar (lo hace un habitante con sus permisos). Basado en code-town/server/worktrees.ts (MIT).
import { execFile } from 'node:child_process';
import type { Sessions } from './sessions.ts';
import type { InfoRepo } from '../shared/protocol.ts';
import type { Store } from './state.ts';
import { gitEnvironment } from './gitEnv.ts';
import { stopInFolder } from './sessionProcesses.ts';
import { t } from '../shared/language.ts';
import { RemoveError, removeWorktree } from './worktreeRemove.ts';

function git(cwd: string, args: string[], timeout = 15000): Promise<string> {
  return new Promise((res, rej) => execFile('git', ['-C', cwd, ...args], { timeout, maxBuffer: 8 * 1024 * 1024, env: gitEnvironment() }, (err, out, errOut) => err ? rej(new Error(String(errOut || err.message).trim())) : res(String(out))));
}

interface Ctx { sessions: Sessions; repos: Record<string, InfoRepo>; pathRoom: (r: string) => string | undefined; store: Store; terminals?: { openSessions(): { id: string; cwd: string }[] } }

export function busy(path: string, ctx: Ctx) {
  return ctx.sessions.list().some(s => s.state !== 'closed' && (s.cwd === path || s.cwd.startsWith(path + '/') || s.cwd.startsWith(path + '\\')));
}

export async function actionWorktree(name: string, d: Record<string, any>, ctx: Ctx) {
  const roomId = ctx.pathRoom(String(d.path));
  const room = ctx.store.state.rooms.find(s => s.id === roomId);
  if (!room?.path) throw new Error(t('server.thatWorktreeDoesNotBelong'));
  const wt = ctx.repos[room.id]?.worktrees.find(w => w.path === d.path);
  if (!wt || wt.main) throw new Error(t('server.iCannotFindThatWorktree'));
  const base = ctx.repos[room.id]?.worktrees.find(w => w.main)?.branch || 'main';
  switch (name) {
    case 'inspect': {
      const [state, ignored, log] = await Promise.all([
        git(wt.path, ['status', '--short']),
        git(wt.path, ['status', '--porcelain', '--ignored', '--untracked-files=normal']).then(o => o.split('\n').filter(l => l.startsWith('!! ')).map(l => l.slice(3))),
        git(wt.path, ['log', '--oneline', '-n', '30', `${base}..HEAD`]).catch(() => ''),
      ]);
      return { path: wt.path, branch: wt.branch, base, state: state.split('\n').filter(Boolean), ignored, commits: log.split('\n').filter(Boolean), busy: busy(wt.path, ctx) };
    }
    case 'discard': {
      if (busy(wt.path, ctx)) throw new Error(t('server.someoneIsWorkingInThere'));
      if (ctx.terminals?.openSessions().some(t => t.cwd === wt.path || t.cwd.startsWith(wt.path + '/') || t.cwd.startsWith(wt.path + '\\'))) throw new Error(t('server.thereIsATerminalOpen'));
      // Claude Code leaves the worktrees it creates locked: unlocked first; out of place in one step (worktreeRemove.ts)
      await git(room.path, ['worktree', 'unlock', wt.path]).catch(() => '');
      // what dwellers left working there (dev servers, test runs) goes with it
      await stopInFolder(wt.path).catch(() => 0);
      try { await removeWorktree((c, a) => git(c, a, 60000), room.path, wt.path, { force: !!d.force }); }
      catch (e) {
        const code = e instanceof RemoveError ? e.code : 'failed';
        if (code === 'dirty') throw new Error(t('server.theCopyHasUnsavedChanges'));
        if (code === 'locked') throw new Error(t('server.theCopyIsLockedBy'));
        throw new Error(t('server.couldNotDiscardCopy', { error: (e as Error).message.split('\n')[0] }));
      }
      if (wt.branch) await git(room.path, ['branch', d.force ? '-D' : '-d', wt.branch]).catch(() => '');
      return true;
    }
    case 'integratePrompt':
      return t('prompt.merge.worktree', { branch: wt.branch ?? '', path: wt.path, base });
    default: throw new Error(t('server.unknownAction', { name: 'worktree.' + name }));
  }
}
