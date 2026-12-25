// Nombre del worktree de un trabajo nuevo (sessions.ts): la tarea se lee en la rama y en el holograma de la sala
import { describe, expect, it } from 'vitest';
import { cwdMove, homeOf, worktreeName, worktreeRoot } from './sessions.ts';

describe('nombreWorktree', () => {
  it('resume la tarea sin tildes ni signos y añade un sufijo', () => {
    expect(worktreeName('Arregla la validación del Login, ¡ya!', 36 ** 4 + 35)).toBe('shelter-arregla-la-validacion-del-login-000z');
  });
  it('corta por palabras enteras', () => {
    const n = worktreeName('ABCD-48210 avisar y bloquear al guardar notas con fechas pasadas', 0);
    expect(n).toBe('shelter-abcd-48210-avisar-y-bloquear-al-0000');
  });
  it('sin texto aprovechable, solo el sufijo', () => {
    expect(worktreeName('¿?', 1)).toBe('shelter-0001');
  });
});

describe('worktreeRoot', () => {
  it('la raíz del worktree, también desde una subcarpeta; fuera de uno, nada', () => {
    expect(worktreeRoot('/r/app/.claude/worktrees/ABC-1/plans/ABC')).toBe('/r/app/.claude/worktrees/ABC-1');
    expect(worktreeRoot('/r/app/.claude/worktrees/ABC-1')).toBe('/r/app/.claude/worktrees/ABC-1');
    expect(worktreeRoot('/r/app')).toBeUndefined();
  });
});

describe('cwdMove', () => {
  const main = '/r/app', wt = '/r/app/.claude/worktrees/spike';
  it('a cd into a worktree moves the conversation there; staying in it, nothing', () => {
    expect(cwdMove(main, false, { cwd: main }, `${wt}/scripts`)).toEqual({ cwd: wt, worktree: wt });
    expect(cwdMove(main, false, { cwd: wt, worktree: wt }, `${wt}/scripts`)).toBeUndefined();
  });
  it('a cd back to the main copy it started in (or below it) takes it back', () => {
    expect(cwdMove(main, false, { cwd: wt, worktree: wt }, main)).toEqual({ cwd: main });
    expect(cwdMove(main, false, { cwd: wt, worktree: wt }, `${main}/server`)).toEqual({ cwd: main });
    expect(cwdMove(main, false, { cwd: main }, `${main}/server`)).toBeUndefined();
    expect(cwdMove(main, false, { cwd: wt, worktree: wt }, '/r/application')).toBeUndefined();
    expect(cwdMove(main, false, { cwd: wt, worktree: wt }, '/tmp')).toBeUndefined();
  });
  it("a turn's init (the shell's cwd) follows the same rules: no stale worktree, nothing one turn late", () => {
    let at: { cwd: string; worktree?: string } = { cwd: main };
    for (const [cwd, expected] of [[wt, { cwd: wt, worktree: wt }], [`${main}/.claude/worktrees`, { cwd: wt, worktree: wt }], [main, { cwd: main }], [wt, { cwd: wt, worktree: wt }]] as const) {
      at = cwdMove(main, false, at, cwd) ?? at;
      expect(at).toEqual(expected);
    }
    expect(cwdMove(main, true, { cwd: main }, wt)).toEqual({ cwd: wt, worktree: wt });
  });
  it('one started in a worktree stays in it', () => {
    expect(cwdMove(wt, false, { cwd: wt, worktree: wt }, main)).toBeUndefined();
    expect(cwdMove(main, true, { cwd: wt, worktree: wt }, main)).toBeUndefined();
  });
  it("a cd into another worktree (to read it) never takes one already in a worktree, or started in one, away from its own", () => {
    const other = '/r/app/.claude/worktrees/other';
    expect(cwdMove(main, false, { cwd: wt, worktree: wt }, `${other}/server`)).toBeUndefined();
    expect(cwdMove(main, true, { cwd: wt, worktree: wt }, other)).toBeUndefined();
    expect(cwdMove(wt, false, { cwd: wt }, other)).toBeUndefined();
    expect(cwdMove(wt, false, { cwd: wt }, wt)).toEqual({ cwd: wt, worktree: wt });
    let at: { cwd: string; worktree?: string } = { cwd: wt, worktree: wt };
    for (const cwd of [other, `${wt}/server`, other]) { at = cwdMove(wt, false, at, cwd) ?? at; expect(at).toEqual({ cwd: wt, worktree: wt }); }
    // from the main copy, entering a worktree still moves it; back home, it can enter another
    at = { cwd: main };
    for (const [cwd, expected] of [[wt, { cwd: wt, worktree: wt }], [other, { cwd: wt, worktree: wt }], [main, { cwd: main }], [other, { cwd: other, worktree: other }]] as const) {
      at = cwdMove(main, false, at, cwd) ?? at;
      expect(at).toEqual(expected);
    }
  });
  it("Windows' forms of one folder (backslashes, a drive letter's case) compare as one, and it moves in slash form", () => {
    const home = 'C:\\work-shelter', link = 'C:/work-shelter/.claude/worktrees/shelter-shelter-link--p1ud';
    expect(cwdMove(home, false, { cwd: home }, 'C:\\work-shelter\\.claude\\worktrees\\shelter-shelter-link--p1ud\\server')).toEqual({ cwd: link, worktree: link });
    expect(cwdMove(home, false, { cwd: link, worktree: link }, 'c:\\work-shelter\\.claude\\worktrees\\shelter-shelter-link--p1ud')).toBeUndefined();
    expect(cwdMove(home, false, { cwd: link, worktree: link }, 'c:\\work-shelter\\server')).toEqual({ cwd: 'C:/work-shelter' });
    expect(cwdMove(home, false, { cwd: link, worktree: link }, 'C:\\work-shelter\\.claude\\worktrees\\other')).toBeUndefined();
    expect(cwdMove(home, false, { cwd: link, worktree: link }, 'C:\\work-shelter-2')).toBeUndefined();
    expect(worktreeRoot('C:\\work-shelter\\.claude\\worktrees\\x\\src')).toBe('C:/work-shelter/.claude/worktrees/x');
  });
  it('.claude and .claude/worktrees without a worktree name are not home', () => {
    expect(cwdMove(main, false, { cwd: wt, worktree: wt }, `${main}/.claude/worktrees`)).toBeUndefined();
    expect(cwdMove(main, false, { cwd: wt, worktree: wt }, `${main}/.claude`)).toBeUndefined();
    expect(cwdMove(main, false, { cwd: wt, worktree: wt }, `${main}/.claude/skills`)).toEqual({ cwd: main });
  });
  it('paths compare resolved: a trailing slash, a symlink', async () => {
    const { mkdtempSync, mkdirSync, symlinkSync } = await import('node:fs');
    const os = await import('node:os'); const path = await import('node:path');
    const base = mkdtempSync(path.join(os.tmpdir(), 'home-')), repo = path.join(base, 'repo'), link = path.join(base, 'link');
    mkdirSync(path.join(repo, '.claude', 'worktrees', 'x'), { recursive: true }); mkdirSync(path.join(repo, 'server')); symlinkSync(repo, link);
    const w = `${repo}/.claude/worktrees/x`;
    expect(cwdMove(`${repo}/`, false, { cwd: w, worktree: w }, repo)).toEqual({ cwd: repo });
    expect(cwdMove(link, false, { cwd: w, worktree: w }, repo)).toEqual({ cwd: link });
    expect(cwdMove(repo, false, { cwd: w, worktree: w }, `${link}/server`)).toEqual({ cwd: repo });
    expect(cwdMove(repo, false, { cwd: w, worktree: w }, `${link}/.claude/worktrees`)).toBeUndefined();
  });
});

describe('homeOf', () => {
  const write = async (lines: object[]) => {
    const { mkdtempSync, writeFileSync } = await import('node:fs');
    const os = await import('node:os'); const path = await import('node:path');
    const f = path.join(mkdtempSync(path.join(os.tmpdir(), 'tr-')), 't.jsonl');
    writeFileSync(f, lines.map(l => JSON.stringify(l)).join('\n') + '\n');
    return f;
  };
  const main = '/r/app', wt = '/r/app/.claude/worktrees/spike';
  it('one that moved into a worktree before a restart keeps the main copy it was started in', async () => {
    const f = await write([{ type: 'summary' }, { type: 'user', cwd: main }, { type: 'assistant', cwd: wt }]);
    expect(homeOf(wt, f)).toBe(main);
    expect(homeOf(`${wt}/scripts`, f)).toBe(main);
  });
  it('one started in a worktree, or with no transcript, keeps the folder it is resumed in', async () => {
    expect(homeOf(wt, await write([{ type: 'user', cwd: wt }]))).toBe(wt);
    expect(homeOf(wt, await write([{ type: 'user', cwd: '/r/other' }]))).toBe(wt);
    expect(homeOf(main, await write([{ type: 'user', cwd: main }]))).toBe(main);
    expect(homeOf(wt)).toBe(wt);
  });
});

describe('crearWorktree', () => {
  it('lo crea en .claude/worktrees con la rama worktree-<nombre>, desde la principal del remoto y sin seguirla', async () => {
    const { mkdtempSync, writeFileSync, realpathSync } = await import('node:fs');
    const { execFileSync } = await import('node:child_process');
    const os = await import('node:os'); const path = await import('node:path');
    const { createWorktree } = await import('./sessions.ts');
    const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'wt-')));
    const g = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=Prueba', '-c', 'user.email=prueba@example.test', ...a], { cwd, encoding: 'utf8' }).trim();
    const origin = path.join(base, 'origin'), repo = path.join(base, 'repo');
    execFileSync('git', ['init', '-q', '-b', 'master', origin]); writeFileSync(path.join(origin, 'a.txt'), '1'); g(origin, 'add', '.'); g(origin, 'commit', '-qm', 'uno');
    execFileSync('git', ['clone', '-q', origin, repo]);
    g(origin, 'commit', '-qm', 'dos', '--allow-empty');   // la principal avanza en el remoto: el worktree sale de la traída
    g(repo, 'checkout', '-qb', 'other'); g(repo, 'commit', '-qm', 'local', '--allow-empty');
    const filePath = await createWorktree(path.join(repo), 'shelter-abc-1-0000');
    expect(filePath).toBe(path.join(repo, '.claude', 'worktrees', 'shelter-abc-1-0000'));
    expect(g(filePath, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('worktree-shelter-abc-1-0000');
    expect(g(filePath, 'log', '-1', '--format=%s')).toBe('dos');
    expect(() => g(filePath, 'rev-parse', '--abbrev-ref', '@{upstream}')).toThrow();
  }, 30_000);
});
