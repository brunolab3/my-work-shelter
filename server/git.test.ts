import { describe, it, expect, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as G from './git.ts';
import { refreshThreads } from './prThreads.ts';
import { readDiff, assemblePatch, chunksAccepts, lanes, changeInLine, inParallel } from '../web/src/ui/git/diff.ts';
import { streaks } from '../shared/contributions.ts';

const sh = (cwd: string, ...a: string[]) => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8' });
const lines = (n: number, f = (i: number) => `línea ${i}`) => Array.from({ length: n }, (_, i) => f(i + 1)).join('\n') + '\n';

let repo = '';
beforeEach(() => {
  repo = mkdtempSync(path.join(os.tmpdir(), 'shelter-git-'));
  sh(repo, 'init', '-q', '-b', 'main');
  sh(repo, 'config', 'user.email', 'prueba@refugio'); sh(repo, 'config', 'user.name', 'Prueba'); sh(repo, 'config', 'commit.gpgsign', 'false');
  writeFileSync(path.join(repo, 'a.txt'), lines(40));
  sh(repo, 'add', '.'); sh(repo, 'commit', '-q', '-m', 'primero');
});

// dos cambios separados (dos bloques): la línea 5 cambia y tras la 30 entran dos nuevas
const edit = () => writeFileSync(path.join(repo, 'a.txt'), lines(40, i => (i === 5 ? 'cinco cambiada' : `línea ${i}`) + (i === 30 ? '\nnueva A\nnueva B' : '')));

describe('cliente de git', () => {
  it('estado: preparados, cambios y sin seguir, con rama', async () => {
    edit(); writeFileSync(path.join(repo, 'nuevo con espacios.md'), 'hola\n');
    const e = await G.state(repo);
    expect(e.branch).toBe('main');
    expect(e.changes.map(f => `${f.letter} ${f.path}`).sort()).toEqual(['? nuevo con espacios.md', 'M a.txt']);
    await G.stage(repo, ['a.txt']);
    const e2 = await G.state(repo);
    expect(e2.staged).toEqual([{ path: 'a.txt', letter: 'M' }]);
    expect(e2.changes).toEqual([{ path: 'nuevo con espacios.md', letter: '?' }]);
    await G.remove(repo, ['a.txt']);
    expect((await G.state(repo)).staged).toEqual([]);
  });

  it('preparar un bloque deja el otro en la copia de trabajo; quitarlo lo devuelve', async () => {
    edit();
    const d = readDiff((await G.diff(repo, { file: 'a.txt' })).text);
    expect(d.blocks).toHaveLength(2); expect(chunksAccepts(d)).toBe(true);
    await G.applyPatch(repo, assemblePatch(d, [1], 'forward')!, 'stage');
    expect(sh(repo, 'diff', '--cached')).toContain('+nueva A');
    expect(sh(repo, 'diff', '--cached')).not.toContain('cinco cambiada');
    expect(sh(repo, 'diff')).toContain('+cinco cambiada');
    const p = readDiff((await G.diff(repo, { file: 'a.txt', prepared: true })).text);
    await G.applyPatch(repo, assemblePatch(p, [0], 'back')!, 'unstage');
    expect(sh(repo, 'diff', '--cached')).toBe('');
  });

  it('preparar y descartar líneas sueltas', async () => {
    edit();
    const d = readDiff((await G.diff(repo, { file: 'a.txt' })).text);
    // del segundo bloque, solo «nueva B»
    const b = d.blocks[1], iB = b.lines.findIndex(l => l.text === 'nueva B');
    await G.applyPatch(repo, assemblePatch(d, [1], 'forward', new Map([[1, new Set([iB])]]))!, 'stage');
    const cached = sh(repo, 'diff', '--cached');
    expect(cached).toContain('+nueva B'); expect(cached).not.toContain('nueva A'); expect(cached).not.toContain('cinco');
    // de lo que queda sin preparar, se descarta la línea cambiada del primer bloque (vuelve a «línea 5»)
    const w = readDiff((await G.diff(repo, { file: 'a.txt' })).text);
    const sel = new Map([[0, new Set(w.blocks[0].lines.flatMap((l, i) => (l.type !== ' ' ? [i] : [])))]]);
    await G.applyPatch(repo, assemblePatch(w, [0], 'back', sel)!, 'discard');
    const final = readFileSync(path.join(repo, 'a.txt'), 'utf8');
    expect(final).toContain('línea 5\n'); expect(final).toContain('nueva A\nnueva B');
  });

  it('commit, deshacer el último y enmendar', async () => {
    edit(); await G.stage(repo, ['a.txt']);
    const r = await G.commit(repo, { message: 'Segundo: con «comillas» y\n\ncuerpo' });
    expect(r.hash).toMatch(/^[0-9a-f]+$/);
    expect(sh(repo, 'log', '-1', '--format=%B').trim()).toBe('Segundo: con «comillas» y\n\ncuerpo');
    const { message } = await G.undoCommit(repo);
    expect(message).toContain('Segundo');
    expect((await G.state(repo)).staged).toHaveLength(1);
    await G.commit(repo, { message: 'otra vez' });
    await G.commit(repo, { message: 'enmendado', amend: true });
    expect(sh(repo, 'log', '--format=%s')).toBe('enmendado\nprimero\n');
    await expect(G.commit(repo, { message: '  ' })).rejects.toThrow(/mensaje/);
  });

  it('historial con ramas y fusión, y el grafo en carriles', async () => {
    sh(repo, 'switch', '-q', '-c', 'tema'); writeFileSync(path.join(repo, 'b.txt'), 'b\n'); sh(repo, 'add', '.'); sh(repo, 'commit', '-q', '-m', 'en tema');
    sh(repo, 'switch', '-q', 'main'); edit(); sh(repo, 'commit', '-qam', 'en main');
    sh(repo, 'merge', '-q', '--no-ff', '-m', 'fusión', 'tema');
    const { commits } = await G.history(repo, {});
    expect(commits[0].subject).toBe('fusión'); expect(commits.at(-1)!.subject).toBe('primero');
    expect(commits.map(c => c.subject).sort()).toEqual(['en main', 'en tema', 'fusión', 'primero']);
    expect(commits[0].refs.join()).toContain('HEAD → main');
    const g = lanes(commits);
    expect(g[0].leave).toHaveLength(2);               // la fusión abre dos carriles
    expect(g.at(-1)!.arrive.length).toBe(2);          // y se juntan en el primero
    const det = await G.detailCommit(repo, commits.find(c => c.subject === 'en tema')!.hash);
    expect(det.files).toEqual([{ letter: 'A', path: 'b.txt', more: 1, deletions: 0 }]);
    expect((await G.diffCommit(repo, det.hash, 'b.txt')).text).toContain('+b');
  });

  it('ramas: crear, cambiar y borrar; el cajón guarda y devuelve', async () => {
    await G.createBranch(repo, { name: 'feature/x' });
    expect((await G.state(repo)).branch).toBe('feature/x');
    await G.switchBranch(repo, { branch: 'main' });
    expect((await G.branches(repo)).map(r => r.name).sort()).toEqual(['feature/x', 'main']);
    await G.deleteBranch(repo, { name: 'feature/x' });
    await expect(G.createBranch(repo, { name: 'mal nombre' })).rejects.toThrow();
    edit(); await G.saveInDrawer(repo, { message: 'a medias' });
    expect((await G.state(repo)).changes).toEqual([]);
    const c = await G.drawer(repo); expect(c[0].subject).toContain('a medias');
    await G.takeOfDrawer(repo, { ref: c[0].ref });
    expect((await G.state(repo)).changes).toHaveLength(1);
  });

  it('no acepta rutas fuera del repo ni parches raros', async () => {
    await expect(G.diff(repo, { file: '../fuera' })).rejects.toThrow();
    await expect(G.stage(repo, ['/etc/passwd'])).rejects.toThrow();
    await expect(G.applyPatch(repo, 'rm -rf /', 'stage')).rejects.toThrow();
    await expect(G.actionGit('state', { path: '/tmp' }, { allowedPath: () => false, pathsRepos: () => [], onChange: () => {} })).rejects.toThrow(/no es un repo/);
  });

  it('matriz local: un año de domingo a hoy con tus commits', async () => {
    const m = await G.localContributions([repo]);
    expect(m.source).toBe('local');
    expect(new Date(m.days[0].date + 'T12:00:00').getDay()).toBe(0);
    expect(m.days.at(-1)!.n).toBeGreaterThan(0);
    expect(m.total).toBe(1);
  });
});

describe('piezas del cliente', () => {
  it('cambio dentro de la línea y vista en paralelo', () => {
    expect(changeInLine('const a = 1;', 'const a = 2;')).toEqual({ a: [10, 11], b: [10, 11] });
    const d = readDiff('diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,3 +1,3 @@\n uno\n-dos\n+DOS\n tres\n');
    expect(inParallel(d.blocks[0]).map(f => [f.left?.text, f.right?.text])).toEqual([['uno', 'uno'], ['dos', 'DOS'], ['tres', 'tres']]);
  });
  it('rachas', () => {
    expect(streaks([1, 1, 0, 1, 1, 1, 0].map(n => ({ n })))).toEqual({ current: 3, best: 3 });
    expect(streaks([1, 1, 1, 1, 0, 1, 2].map(n => ({ n })))).toEqual({ current: 2, best: 4 });
  });
});

describe("Vault's GitHub query", () => {
  it('the parser reads the same aliases the query declares', () => {
    const aliases = [...G.QUERY.matchAll(/^\s*(\w+): search\(/gm)].map((m) => m[1]);
    expect(aliases).toEqual(['mine', 'toReview']);
    const node = (number: number) => ({ number, title: 'PR ' + number, url: 'https://github.com/o/r/pull/' + number, isDraft: false, updatedAt: '2026-11-20T10:00:00Z', reviewDecision: 'APPROVED', repository: { nameWithOwner: 'o/r' } });
    const d = G.githubOfGraphQL({ data: {
      viewer: { login: 'me', name: 'Me', contributionsCollection: { contributionCalendar: { totalContributions: 3, weeks: [{ contributionDays: [{ date: '2026-11-20', contributionCount: 3, contributionLevel: 'SECOND_QUARTILE' }] }] } } },
      mine: { issueCount: 5, nodes: [node(1), node(2), {}] },
      toReview: { issueCount: 1, nodes: [node(7)] },
    } });
    expect(d.prs?.mine.map((p) => p.number)).toEqual([1, 2]);
    expect(d.prs?.toReview).toEqual([{ number: 7, title: 'PR 7', url: 'https://github.com/o/r/pull/7', repo: 'o/r', draft: false, updated: Date.parse('2026-11-20T10:00:00Z'), review: 'APPROVED' }]);
    expect([d.prs?.nMine, d.prs?.nReview]).toEqual([5, 1]);
    expect(d.days).toEqual([{ date: '2026-11-20', n: 3, level: 2 }]);
  });
});

describe('PR del tablero de Logística', () => {
  it('estado, revisión, CI y rama de cada PR; sin GitHub, DEMO que cruza con las tareas de demo de Jira', async () => {
    const node = (number: number, state: string, isDraft: boolean, extra: any = {}) => ({ number, title: 'PR ' + number, url: 'https://github.com/o/r/pull/' + number, isDraft, state, updatedAt: '2026-11-08T10:00:00Z', reviewDecision: null, headRefName: 'ABC-' + number, repository: { nameWithOwner: 'o/r' }, commits: { nodes: [] }, ...extra });
    // the threads come from the cache (server/prThreads.ts), read with the search as the sweep does: 5 has one still waiting on its author, 6 has it answered
    const json = { data: { prs: { nodes: [
      { ...node(1, 'OPEN', false, { reviewDecision: 'APPROVED', mergeable: 'MERGEABLE', additions: 10, deletions: 2, changedFiles: 1, commits: { nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS' } } }] } }), id: 'PR1' },
      { ...node(2, 'OPEN', true, { mergeable: 'CONFLICTING' }), id: 'PR2' }, { ...node(3, 'MERGED', false, { mergeable: 'UNKNOWN' }), id: 'PR3' }, { ...node(4, 'CLOSED', false), id: 'PR4' }, {},
      { ...node(5, 'OPEN', false, { reviewDecision: '' }), id: 'PR5' },
      { ...node(6, 'OPEN', false, { reviewDecision: '' }), id: 'PR6' },
    ] } } };
    await refreshThreads(json, async () => ({ data: { nodes: [
      { id: 'PR5', author: { login: 'me' }, reviewThreads: { nodes: [{ isResolved: false, comments: { nodes: [{ author: { login: 'rev' } }] } }, { isResolved: true }] } },
      { id: 'PR6', author: { login: 'me' }, reviewThreads: { nodes: [{ isResolved: false, comments: { nodes: [{ author: { login: 'rev' } }, { author: { login: 'me' } }] } }] } },
    ] } }));
    const prs = G.prsOfGitHub(json);
    expect(prs.map(p => [p.number, p.state, p.review, p.checks, p.branch, p.conflicts])).toEqual([
      [1, 'open', 'APPROVED', 'SUCCESS', 'ABC-1', false], [2, 'draft', undefined, undefined, 'ABC-2', true], [3, 'merged', undefined, undefined, 'ABC-3', undefined], [4, 'closed', undefined, undefined, 'ABC-4', undefined],
      [5, 'open', 'CHANGES_REQUESTED', undefined, 'ABC-5', undefined],
      [6, 'open', undefined, undefined, 'ABC-6', undefined],
    ]);
    expect([prs[0].additions, prs[0].deletions, prs[0].changedFiles, prs[1].additions]).toEqual([10, 2, 1, undefined]);
    const demo = await G.prsBoard({ real: false });
    expect(demo.demo).toBe(true);
    const { demoPanelJira } = await import('./integrations/demo.ts');
    const { crossBoard } = await import('../shared/board.ts');
    const crossing = crossBoard(demoPanelJira().tareas, demo.prs);
    expect(crossing.prs.filter(p => p.tareas.length).length).toBeGreaterThanOrEqual(4);
    expect(crossing.withoutTask.map(p => p.number)).toEqual([9]);
    const { outsized } = await import('../shared/deploy.ts');
    expect(demo.prs.filter(p => outsized(p, demo.prs)).map(p => p.number)).toEqual([18]);   // every demo PR has a size; #18 stands out
  });
});
