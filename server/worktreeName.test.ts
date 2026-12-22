// Nombre del worktree de un trabajo nuevo (sessions.ts): la tarea se lee en la rama y en el holograma de la sala
import { describe, expect, it } from 'vitest';
import { cwdMove, worktreeName, worktreeRoot } from './sessions.ts';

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
  it('one started in a worktree stays in it', () => {
    expect(cwdMove(wt, false, { cwd: wt, worktree: wt }, main)).toBeUndefined();
    expect(cwdMove(main, true, { cwd: wt, worktree: wt }, main)).toBeUndefined();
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
