import { describe, expect, it } from 'vitest';
import { TASKS_PALETTE, NO_TASK_COLOR, hasTaskColor, assignedColors, assignColors, textKey, taskColor, pRTask, worktreeTask, taskCaption, remoteName, worktreePRs, newWorktreeOf, taskWorktreeIn, handMadeWorktree, ghCreateOf, githubRepoOf, ORIGINAL_REPO, taskKey, isJiraKey, slugKeyOf, worktreeHasTask, assignedEpics, familyShade, colorDistance, sessionTask } from './tasks';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

describe('tareas y su color', () => {
  it('la tarea sale de la rama, del título o del nombre del worktree (que manda aunque se cambie de rama dentro)', () => {
    expect(textKey('feature/abc-123-algo')).toBe('ABC-123');
    expect(pRTask({ branch: 'arreglo', title: 'XYZ-9 cosas', number: 4 })).toBe('XYZ-9');
    expect(pRTask({ branch: 'arreglo', title: 'cosas', number: 4 })).toBe('PR-4');
    expect(worktreeTask({ path: '/r/.claude/worktrees/shelter-abc-123-titulo-a1b2', branch: 'def-4-otra' })).toBe('ABC-123');
    expect(worktreeTask({ path: '/r/.claude/worktrees/shelter-pr-12-13', branch: 'x' })).toBe('PR-12');
    expect(worktreeTask({ path: '/r/.claude/worktrees/prueba', branch: 'def-4-otra' })).toBe('DEF-4');
    expect(worktreeTask({ path: '/r/.claude/worktrees/prueba', branch: 'main' })).toBeUndefined();
  });
  it('task keys: Jira ones uppercased, descriptive slugs lowercased, anything else rejected', () => {
    expect(taskKey(' abc-12 ')).toBe('ABC-12');
    expect(taskKey('preflight-popover')).toBe('preflight-popover');
    expect(taskKey('Holo-Front-Edge')).toBe('holo-front-edge');
    expect(taskKey('cleanup')).toBe('cleanup');
    for (const no of ['lo de ayer', 'a', '-x', 'x-', 'a--b', 'fix_it', '1abc', 'x'.repeat(41), '']) expect(taskKey(no)).toBeUndefined();
    expect(isJiraKey('ABC-12')).toBe(true);
    expect(isJiraKey('preflight-popover')).toBe(false);
  });
  it('a slug key comes back from the worktree name or its branch, never from prose or a Jira worktree', () => {
    expect(slugKeyOf('shelter-preflight-popover--a1b2')).toBe('preflight-popover');
    expect(slugKeyOf('worktree-shelter-fix-2fa-login--a1b2')).toBe('fix-2fa-login');
    expect(slugKeyOf('shelter-ws-10-descriptive-task-keys-for-3vfv')).toBeUndefined();
    expect(slugKeyOf('arregla el preflight-popover--a1b2')).toBeUndefined();
    // a slug that looks like it holds a Jira key (fix-2…) is still the slug
    expect(worktreeTask({ path: '/r/.claude/worktrees/shelter-fix-2fa-login--a1b2', branch: 'worktree-shelter-fix-2fa-login--a1b2' })).toBe('fix-2fa-login');
    expect(worktreeTask({ path: '/r/.claude/worktrees/otra', branch: 'worktree-shelter-holo-front-edge--0z9y' })).toBe('holo-front-edge');
    expect(pRTask({ branch: 'worktree-shelter-holo-front-edge--0z9y', title: 'Holo front edge', number: 7 })).toBe('holo-front-edge');
    expect(textKey('the preflight-popover task')).toBeUndefined();
  });
  it('a worktree has a task only by its exact key, never a substring', () => {
    const w = { path: '/r/.claude/worktrees/shelter-preflight-popover--a1b2', branch: 'worktree-shelter-preflight-popover--a1b2' };
    expect(worktreeHasTask(w, 'preflight-popover')).toBe(true);
    expect(worktreeHasTask(w, 'popover')).toBe(false);
    expect(worktreeHasTask(w, 'preflight')).toBe(false);
    const j = { path: '/r/.claude/worktrees/shelter-abc-12-algo-a1b2', branch: 'feature/ABC-12-algo' };
    expect(worktreeHasTask(j, 'abc-12')).toBe(true);
    expect(worktreeHasTask(j, 'ABC-1')).toBe(false);
    expect(worktreeHasTask({ path: '/r/x', branch: 'feature/DEF-4-y' }, 'DEF-4')).toBe(true);
  });
  it('sin asignar, un color de la paleta por la clave (sin importar mayúsculas)', () => {
    expect(taskColor('abc-1')).toBe(taskColor('ABC-1'));
    expect(TASKS_PALETTE).toContain(taskColor('REF-236'));
  });
  it('una tarea de épica toma un matiz de la familia de la épica: su color base, de la misma tonalidad, y distinto por tarea', () => {
    assignedColors.set('EPC-1', TASKS_PALETTE[2]);
    assignedEpics.set('ABC-1', 'EPC-1'); assignedEpics.set('ABC-2', 'EPC-1'); assignedEpics.set('ABC-3', 'EPC-1');
    const base = taskColor('EPC-1');
    expect(base).toBe(TASKS_PALETTE[2]);
    const shades = ['ABC-1', 'ABC-2', 'ABC-3'].map(taskColor);
    expect(new Set(shades).size).toBe(3);
    expect(shades).not.toContain(base);
    expect(taskColor('abc-1')).toBe(taskColor('ABC-1'));
    assignedColors.set('ABC-1', TASKS_PALETTE[4]);
    expect(taskColor('ABC-1')).toBe(familyShade(TASKS_PALETTE[2], 4));
    // the family stays near its base hue (±45°)
    const hue = (hex: string) => { const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255; const d = Math.max(r, g, b) - Math.min(r, g, b); return d ? Math.round((Math.max(r, g, b) === r ? ((g - b) / d) % 6 : Math.max(r, g, b) === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60 + 360) % 360 : 0; };
    const dh = Math.abs(hue(base) - hue(shades[0])); expect(Math.min(dh, 360 - dh)).toBeLessThanOrEqual(47);
    assignedColors.delete('ABC-1');
    assignedEpics.clear(); assignedColors.delete('EPC-1');
  });
  it("an epic's tasks look clearly apart, from each other and from the epic's own color, for every palette color", () => {
    for (const base of TASKS_PALETTE) {
      const shades = TASKS_PALETTE.map((_, i) => familyShade(base, i));
      for (const [i, a] of shades.entries()) {
        expect(colorDistance(a, base)).toBeGreaterThan(15);
        expect(colorDistance(a, NO_TASK_COLOR)).toBeGreaterThan(15);
        for (const b of shades.slice(i + 1)) expect(colorDistance(a, b)).toBeGreaterThan(15);
      }
      // the first slots, which a fresh epic's tasks take, the most apart
      for (const [i, a] of shades.slice(0, 4).entries()) for (const b of shades.slice(i + 1, 4)) expect(colorDistance(a, b)).toBeGreaterThan(30);
    }
  });
  it('sin épica, una tarea conserva su color de la paleta', () => {
    assignedEpics.clear();
    assignedColors.set('ABC-9', TASKS_PALETTE[5]);
    expect(taskColor('ABC-9')).toBe(TASKS_PALETTE[5]);
    assignedColors.delete('ABC-9');
  });
  it('only Jira keys (and PR-12) get a task color: slugs and keyless worktrees share the default, outside the palette', () => {
    expect(TASKS_PALETTE).not.toContain(NO_TASK_COLOR);
    expect(hasTaskColor('REF-236')).toBe(true);
    expect(hasTaskColor('PR-12')).toBe(true);
    expect(hasTaskColor('preflight-popover')).toBe(false);
    expect(hasTaskColor(undefined)).toBe(false);
    expect(taskColor('preflight-popover')).toBe(NO_TASK_COLOR);
    expect(taskColor(worktreeTask({ path: '/r/.claude/worktrees/shelter-intercom-tab-list-in-bar--qlr0' }))).toBe(NO_TASK_COLOR);
    expect(taskColor(undefined)).toBe(NO_TASK_COLOR);
    // not even a stale assignment gives a slug a color
    assignedColors.set('PREFLIGHT-POPOVER', TASKS_PALETTE[0]);
    expect(taskColor('preflight-popover')).toBe(NO_TASK_COLOR);
    assignedColors.delete('PREFLIGHT-POPOVER');
  });
  it('las nuevas reciben el color menos usado: 16 tareas, 16 colores distintos; la 17.ª repite el primero libre', () => {
    const keys = Array.from({ length: 17 }, (_, i) => 'REF-' + (200 + i * 3));
    const a = assignColors({}, keys);
    expect(new Set(keys.slice(0, 16).map(k => a[k])).size).toBe(16);
    expect(a['REF-248']).toBe(0);
    expect(assignColors({ 'ABC-1': 0, 'ABC-2': 1 }, ['ABC-1', 'ABC-3'])).toEqual({ 'ABC-1': 0, 'ABC-2': 1, 'ABC-3': 2 });
  });

  it('el nombre en Remote Control es repo:TAREA (del worktree o del título) y, sin tarea, repo:título', () => {
    expect(remoteName('api-tienda', 'Arreglar fechas', { path: '/r/.claude/worktrees/shelter-abcd-48210-fechas-a1b2' })).toBe('api-tienda:ABCD-48210');
    expect(remoteName('api-tienda', 'ABCD-77 revisar el PR')).toBe('api-tienda:ABCD-77');
    expect(remoteName('api-tienda', 'Revisar el PR')).toBe('api-tienda:Revisar el PR');
  });
});

describe('taskCaption', () => {
  it('adds the title, shortened, and keeps the key whole', () => {
    expect(taskCaption('MSM-1085')).toBe('MSM-1085');
    expect(taskCaption('MSM-1085', '  ')).toBe('MSM-1085');
    expect(taskCaption('MSM-1085', 'Card search by partner')).toBe('MSM-1085 · Card search by partner');
    expect(taskCaption('MSM-1085', 'Card search by partner in the B2B portal')).toBe('MSM-1085 · Card search by partner in t…');
    expect(taskCaption('MSM-1085', 'Line\nbreak', 28)).toBe('MSM-1085 · Line break');
  });
});

describe('worktreePRs', () => {
  const pr = (number: number, branch: string, repo: string, updated = number, title = 'PR') => ({ number, branch, repo, title, updated });
  const prs = [
    pr(1, 'feature/ABC-1-api', 'org/api'), pr(2, 'feature/ABC-1-otra', 'org/api'), pr(3, 'arreglo', 'org/api', 3, 'ABC-1 sin clave en la rama'),
    pr(4, 'feature/ABC-1-web', 'org/web'), pr(5, 'feature/ABC-2', 'org/api'), pr(6, 'suelto', 'org/api'),
  ];
  it('todos los PR de la tarea del worktree en el repo de su sala, no solo los de su rama', () => {
    expect(worktreePRs(prs, { path: '/r/shelter-abc-1', branch: 'feature/ABC-1-api' }, '/Users/x/api').map(p => p.number)).toEqual([1, 2, 3]);
  });
  it('el repo sale de los PR de su rama aunque la carpeta se llame distinto', () => {
    expect(worktreePRs(prs, { path: '/r/shelter-abc-1', branch: 'feature/ABC-1-web' }, '/Users/x/frontal').map(p => p.number)).toEqual([4]);
  });
  it('sin PR de su rama, el repo sale del nombre de la carpeta de la sala', () => {
    expect(worktreePRs(prs, { path: '/r/shelter-abc-1', branch: 'feature/ABC-1-nueva' }, '/Users/x/web').map(p => p.number)).toEqual([4]);
  });
  it('sin tarea, solo los de su rama', () => {
    expect(worktreePRs(prs, { path: '/r/suelto', branch: 'suelto' }, '/Users/x/api').map(p => p.number)).toEqual([6]);
  });
});

describe('newWorktreeOf', () => {
  it('reconoce git worktree add (con -C y -b) y no otras órdenes', () => {
    expect(newWorktreeOf('git worktree add .claude/worktrees/abc-12-x -b feature/ABC-12-x main')).toEqual({ path: '.claude/worktrees/abc-12-x', branch: 'feature/ABC-12-x', cwd: undefined });
    expect(newWorktreeOf('cd repo && git -C ../api worktree add ../wt/ABC-3 ABC-3-otra')).toEqual({ path: '../wt/ABC-3', branch: 'ABC-3-otra', cwd: '../api' });
    expect(newWorktreeOf('git worktree add ../wt main')?.branch).toBeUndefined();
    expect(newWorktreeOf('git worktree list')).toBeNull();
    expect(newWorktreeOf('echo "git worktree add x"')).toBeNull();
  });
});

describe('handMadeWorktree', () => {
  it('only from a main copy (no worktree) and only for git worktree add', () => {
    expect(handMadeWorktree('git worktree add ../wt/ABC-3 -b ABC-3-x')).toBe(true);
    expect(handMadeWorktree('git -C ../api worktree add ../wt main', undefined)).toBe(true);
    expect(handMadeWorktree('git worktree add ../wt/ABC-3 -b ABC-3-x', '/r/.claude/worktrees/abc-3')).toBe(false);
    expect(handMadeWorktree('git worktree remove ../wt')).toBe(false);
    expect(handMadeWorktree('git worktree list')).toBe(false);
  });
});

describe('ghCreateOf and githubRepoOf', () => {
  it('finds gh pr/issue create and its -R target', () => {
    expect(ghCreateOf('gh pr create --title x')).toEqual({ repo: undefined });
    expect(ghCreateOf('git push && gh issue create -R DavidTorrijos/work-shelter-public -t x')).toEqual({ repo: ORIGINAL_REPO });
    expect(ghCreateOf('gh pr create --repo=https://github.com/a/b')).toEqual({ repo: 'a/b' });
    expect(ghCreateOf('gh pr view 3')).toBeNull();
    expect(ghCreateOf('echo "gh pr create"')).toBeNull();
  });
  it('reads owner/repo from https and ssh remotes', () => {
    expect(githubRepoOf('https://github.com/DavidTorrijos/work-shelter-public.git')).toBe(ORIGINAL_REPO);
    expect(githubRepoOf('git@github.com:a/b.git')).toBe('a/b');
    expect(githubRepoOf('https://gitlab.example/a/b')).toBeUndefined();
  });
});

describe('taskWorktreeIn', () => {
  it('con git de verdad: el worktree de la tarea (por su nombre o su rama), nunca la copia principal', () => {
    const d = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'un-worktree-')));
    const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'P', GIT_AUTHOR_EMAIL: 'p@refugio.example', GIT_COMMITTER_NAME: 'P', GIT_COMMITTER_EMAIL: 'p@refugio.example' };
    const g = (...a: string[]) => execFileSync('git', ['-C', d, ...a], { encoding: 'utf8', env });
    g('init', '-q', '-b', 'ABC-1-en-la-principal'); writeFileSync(path.join(d, 'a'), 'a'); g('add', '.'); g('commit', '-qm', 'a');
    g('worktree', 'add', '-q', '-b', 'feature/ABC-2-x', path.join(d, '.claude', 'worktrees', 'other'));
    g('worktree', 'add', '-q', '-b', 'suelta', path.join(d, '.claude', 'worktrees', 'shelter-abc-3'));
    g('worktree', 'add', '-q', '-b', 'worktree-shelter-holo-front-edge--a1b2', path.join(d, '.claude', 'worktrees', 'shelter-holo-front-edge--a1b2'));
    const list = g('worktree', 'list', '--porcelain');
    expect(taskWorktreeIn(list, 'abc-2')).toEqual({ path: path.join(d, '.claude', 'worktrees', 'other'), branch: 'feature/ABC-2-x' });
    expect(taskWorktreeIn(list, 'ABC-3')?.branch).toBe('suelta');
    expect(taskWorktreeIn(list, 'ABC-1')).toBeUndefined();
    expect(taskWorktreeIn(list, 'ABC-9')).toBeUndefined();
    expect(taskWorktreeIn(list, 'holo-front-edge')?.branch).toBe('worktree-shelter-holo-front-edge--a1b2');
    expect(taskWorktreeIn(list, 'holo-front')).toBeUndefined();
  });
});

describe('sessionTask', () => {
  it('a conversation in a task worktree has its task; one in a main copy has none, whatever its folder is called', () => {
    expect(sessionTask({ cwd: '/r/web-2', worktree: '/r/web-2/.claude/worktrees/B2BI-16709-multi-day' })).toBe('B2BI-16709');
    expect(sessionTask({ cwd: '/r/app/.claude/worktrees/shelter-task-pages-folder--1xbg' })).toBe('task-pages-folder');
    expect(sessionTask({ cwd: '/r/web-2' })).toBeUndefined();
  });
});
