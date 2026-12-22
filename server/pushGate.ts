// The push gate: a session's `git push` to a protected branch (main, master or the remote's default branch) of any repo
// but the game's own is denied, like `gh pr merge`: landing on main is the Overseer's, through a PR. The game's own repo is
// pushed to main by its task sessions after the Overseer's OK (CLAUDE.local.md), so it isn't gated. A PreToolUse hook
// (sessions.ts), so it holds in every permission mode. Pushes to any other branch pass.
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { gitEnvironment } from './gitEnv.ts';
import { pushesOf } from '../shared/preflight.ts';
import { t } from '../shared/language.ts';

export const PROTECTED = ['main', 'master'];
export type Git = (cwd: string, args: string[]) => Promise<string>;
/** A ref a push writes: the commit it sends (`src`, empty for a deletion) and the remote branch it lands on */
export interface PushTarget { remote: string; src: string; dst: string }

export const gitRun: Git = (cwd, args) => new Promise((ok, fail) => execFile('git', ['-C', cwd, ...args], { timeout: 15_000, env: gitEnvironment() },
  (err, o, e) => err ? fail(new Error(String(e || err.message).trim())) : ok(String(o).trim())));
const gitOr = (git: Git, cwd: string, args: string[]) => git(cwd, args).catch(() => '');

// push options that take a value as the next word
const WITH_VALUE = new Set(['-o', '--push-option', '--repo', '--receive-pack', '--exec']);

/** What a `git push <args>` run in `cwd` writes, as git reads it; 'all' for --all, --mirror or --branches */
export async function pushTargets(cwd: string, args: string[], git: Git): Promise<PushTarget[] | 'all'> {
  const pos: string[] = [];
  let del = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--all' || a === '--mirror' || a === '--branches') return 'all';
    if (a === '--delete' || a === '-d') del = true;
    else if (WITH_VALUE.has(a)) i++;
    else if (a !== '--' && !a.startsWith('-')) pos.push(a);
  }
  const current = await gitOr(git, cwd, ['branch', '--show-current']);
  const config = (key: string) => gitOr(git, cwd, ['config', key]);
  const remote = pos[0] || (current && (await config(`branch.${current}.pushRemote`) || await config(`branch.${current}.remote`)))
    || await config('remote.pushDefault') || 'origin';
  const branchOf = (ref: string) => ref.replace(/^refs\/heads\//, '');
  const specs = pos.slice(1);
  if (!specs.length) {
    if (!current) return [];
    // push.default simple/upstream: to its upstream on that remote; otherwise to a branch of the same name
    const upstream = await config(`branch.${current}.merge`);
    const upRemote = await config(`branch.${current}.remote`);
    const mode = await config('push.default') || 'simple';
    const dst = upstream && upRemote === remote && mode !== 'current' && mode !== 'matching' ? branchOf(upstream) : current;
    return [{ remote, src: 'HEAD', dst }];
  }
  return specs.map(s => {
    const spec = s.replace(/^\+/, '');
    if (del) return { remote, src: '', dst: branchOf(spec) };
    const [src, dst] = spec.includes(':') ? [spec.slice(0, spec.indexOf(':')), spec.slice(spec.indexOf(':') + 1)] : [spec, spec === 'HEAD' || spec === '@' ? current : spec];
    return { remote, src, dst: branchOf(dst) };
  }).filter(x => x.dst && !x.dst.startsWith('refs/'));   // tags and other refs are not branches
}

/** A repo's git common dir (shared by its worktrees), real path */
const commonDir = async (cwd: string, git: Git) => realpathSync(path.resolve(cwd, await git(cwd, ['rev-parse', '--git-common-dir'])));
const deny = (reason: string) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } });

/** The hook: each push in the Bash line, from the conversation's folder `base`; `free` is the git common dir of the repo
 *  that isn't gated (the game's own). A gate that can't read the repo denies */
export async function pushGate(cmd: string, base: string, d: { git: Git; free?: string }): Promise<Record<string, unknown>> {
  const pushes = pushesOf(cmd);
  const free = d.free && pushes.length ? await commonDir(d.free, d.git).catch(() => '') : '';
  for (const p of pushes) {
    const cwd = p.cwd ? path.resolve(base, p.cwd.replace(/^~(?=\/|$)/, os.homedir())) : base;
    try {
      if (free && await commonDir(cwd, d.git) === free) continue;
      const targets = await pushTargets(cwd, p.args, d.git);
      if (targets === 'all') return deny(t('server.pushAllDenied'));
      for (const x of targets) {
        const theirDefault = (await gitOr(d.git, cwd, ['symbolic-ref', '--quiet', '--short', `refs/remotes/${x.remote}/HEAD`])).replace(`${x.remote}/`, '');
        if (!PROTECTED.includes(x.dst) && x.dst !== theirDefault) continue;
        return deny(x.src ? t('server.pushToMainDenied', { branch: x.dst }) : t('server.pushDeleteDenied', { branch: x.dst }));
      }
    } catch (e) {
      return deny(t('server.pushGateFailed', { error: String((e as Error).message).split('\n')[0] }));
    }
  }
  return {};
}
