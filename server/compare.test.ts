// La página de comparación para revisar cambios con notas (compare.ts): con un repo de verdad
import { describe, expect, it } from 'vitest';
import { buildCompare, cleanCompares, compareFolder, comparesOf, latestCompareOf, fitDiff, parseDiff, recordCompare, readHistory, COMPARES_FOLDER, sameRepoWorktree, sidecarOf } from './compare.ts';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';


function repo() {
  const d = mkdtempSync(path.join(os.tmpdir(), 'comparar-'));
  const g = (...a: string[]) => execFileSync('git', a, { cwd: d, env: { ...process.env, GIT_AUTHOR_NAME: 'Ana', GIT_AUTHOR_EMAIL: 'ana@example.com', GIT_COMMITTER_NAME: 'Ana', GIT_COMMITTER_EMAIL: 'ana@example.com' } });
  g('init', '-q', '-b', 'main');
  writeFileSync(path.join(d, 'a.ts'), 'const a = 1;\nconst b = 2;\n'); g('add', '.'); g('commit', '-qm', 'base');
  g('checkout', '-qb', 'tarea');
  writeFileSync(path.join(d, 'a.ts'), 'const a = 1;\nconst b = "<script>3</script>";\n'); writeFileSync(path.join(d, 'nuevo.md'), '# hola\n'); g('add', '.'); g('commit', '-qm', 'change');
  writeFileSync(path.join(d, 'a.ts'), 'const a = 1;\nconst b = "<script>3</script>";\nconst c = 4;\n');   // sin commit
  writeFileSync(path.join(d, 'suelto.ts'), 'export const x = 1;\n');   // nuevo, aún sin seguir
  return d;
}

describe('comparación de cambios', () => {
  it('la rama sin subir frente a la principal, con lo que no está en un commit: archivos, cuentas y nada sin escapar', async () => {
    const r = await buildCompare(repo());
    expect([r.base, r.branch, r.files, r.more, r.deletions]).toEqual(['main', 'tarea', 3, 4, 1]);
    expect(readFileSync(r.file, 'utf8')).toContain('data-section="suelto.ts"');
    expect(path.dirname(r.file)).toBe(COMPARES_FOLDER);
    const html = readFileSync(r.file, 'utf8');
    expect(html).toContain('data-section="a.ts"');
    expect(html).toContain('data-section="a.ts:3"');          // cada línea dice de qué archivo y línea es
    expect(html).toContain('&lt;script&gt;3&lt;/script&gt;');
    expect(html).not.toContain('<script>3');
    expect(html).toContain('nuevo.md');
    expect(html).toContain('highlight.js/11.11.1/highlight.min.js');   // syntax colors, from a CDN the page's CSP allows
  });
  it('sin lo que no está en un commit, solo lo de la rama; y una base que no existe se dice', async () => {
    const d = repo();
    expect((await buildCompare(d, { uncommitted: false })).more).toBe(2);
    await expect(buildCompare(d, { base: 'no-existe' })).rejects.toThrow(/no-existe/);
  });
  it('otra copia del mismo repo se puede comparar desde la conversación; una carpeta que no es su worktree, no', async () => {
    const d = repo();
    const copy = path.join(mkdtempSync(path.join(os.tmpdir(), 'copia-')), 'other');
    execFileSync('git', ['worktree', 'add', '-q', '-b', 'other', copy, 'main'], { cwd: d });
    expect(await sameRepoWorktree(d, copy)).toBe(realpathSync(copy));
    await expect(sameRepoWorktree(d, os.tmpdir())).rejects.toThrow();
    await expect(sameRepoWorktree(copy, d)).resolves.toBe(realpathSync(d));
    expect((await buildCompare(await sameRepoWorktree(d, copy))).branch).toBe('other');
  });
  it('from a folder outside any repo (a review in the Review room): a copy below it, the only one by itself, never one elsewhere', async () => {
    const d = repo();
    const review = mkdtempSync(path.join(os.tmpdir(), 'review-'));
    const copy = path.join(review, 'web-12');
    execFileSync('git', ['worktree', 'add', '-q', '--detach', copy, 'tarea'], { cwd: d });
    expect(await sameRepoWorktree(review, copy)).toBe(realpathSync(copy));
    expect(await compareFolder(review)).toBe(realpathSync(copy));
    await expect(sameRepoWorktree(review, d)).rejects.toThrow();
    expect((await buildCompare(await compareFolder(review), { base: 'main' })).files).toBe(2);
    execFileSync('git', ['worktree', 'add', '-q', '--detach', path.join(review, 'web-13'), 'main'], { cwd: d });
    await expect(compareFolder(review)).rejects.toThrow(/web-12.*web-13|web-13.*web-12/);
    await expect(compareFolder(mkdtempSync(path.join(os.tmpdir(), 'empty-')))).rejects.toThrow();
    expect(await compareFolder(d)).toBe(d);
  });
  it('another branch or commit of the same repo as head, from a copy on another branch: only its commits, named by itself in the sidecar', async () => {
    const d = repo();
    const copy = path.join(mkdtempSync(path.join(os.tmpdir(), 'copia-')), 'other');
    execFileSync('git', ['worktree', 'add', '-q', '-b', 'other', copy, 'main'], { cwd: d });
    const sha = execFileSync('git', ['rev-parse', 'tarea'], { cwd: d }).toString().trim();
    const byBranch = await buildCompare(copy, { head: 'tarea' });
    expect([byBranch.base, byBranch.branch, byBranch.head, byBranch.files, byBranch.more]).toEqual(['main', 'tarea', sha, 2, 2]);
    expect(JSON.parse(readFileSync(sidecarOf(byBranch.file), 'utf8')).parts).toEqual([{ worktree: realpathSync(copy), branch: 'tarea', head: sha, base: 'main' }]);
    const byCommit = await buildCompare(copy, { head: sha });
    expect([byCommit.branch, byCommit.head, byCommit.more]).toEqual([sha.slice(0, 12), sha, 2]);
    expect(JSON.parse(readFileSync(sidecarOf(byCommit.file), 'utf8')).parts[0]).toMatchObject({ branch: sha.slice(0, 12), head: sha });
  });
  it('an unknown head, or uncommitted changes with a head other than HEAD, is said', async () => {
    const d = repo();
    await expect(buildCompare(d, { head: 'no-existe' })).rejects.toThrow(/no-existe/);
    await expect(buildCompare(d, { head: 'main', uncommitted: true })).rejects.toThrow(/main/);
    expect((await buildCompare(d, { head: 'HEAD', uncommitted: false })).more).toBe(2);
  });

  it('a branch that merged main after its push: only what it adds on top, not what main brought; a conflicting merge shows only how it was resolved', async () => {
    const d = repo();
    const g = (...a: string[]) => execFileSync('git', ['-c', 'user.name=Ana', '-c', 'user.email=ana@example.com', ...a], { cwd: d }).toString();
    const origin = mkdtempSync(path.join(os.tmpdir(), 'origin-'));
    execFileSync('git', ['init', '-q', '--bare', origin]);
    g('remote', 'add', 'origin', origin); g('add', '.'); g('commit', '-qm', 'more'); g('push', '-q', '-u', 'origin', 'main', 'tarea');
    g('checkout', '-q', 'main');
    writeFileSync(path.join(d, 'master1.ts'), 'export const m = 1;\n'); writeFileSync(path.join(d, 'master2.ts'), 'export const n = 2;\n');
    g('add', '.'); g('commit', '-qm', 'main moves'); g('push', '-q', 'origin', 'main');
    g('checkout', '-q', 'tarea'); g('merge', '-q', '--no-edit', 'origin/main');
    writeFileSync(path.join(d, 'despues.ts'), 'export const z = 3;\n'); g('add', '.'); g('commit', '-qm', 'after the merge');
    const r = await buildCompare(d, { uncommitted: false });
    const html = readFileSync(r.file, 'utf8');
    expect([r.base, r.files]).toEqual(['origin/tarea', 1]);
    expect(html).toContain('despues.ts');
    expect(html).not.toContain('master1.ts');
    expect(r.notes.join()).toMatch(/^origin\/main \D+ [0-9a-f]{12} · 0 \D+ · 2 \D+ origin\/main/);
    expect(JSON.parse(readFileSync(sidecarOf(r.file), 'utf8')).parts[0].since).toMatch(/^[0-9a-f]{40}$/);
    expect((await buildCompare(d, { base: 'origin/tarea', uncommitted: false })).files).toBe(3);   // a base passed explicitly, as is
    // main changes a.ts against the pushed head: merging it onto origin/tarea conflicts
    g('checkout', '-q', 'main'); writeFileSync(path.join(d, 'a.ts'), 'const a = 9;\nconst b = 0;\n'); g('commit', '-qam', 'conflict'); g('push', '-q', 'origin', 'main');
    g('checkout', '-q', 'tarea');
    try { g('merge', '-q', '--no-edit', 'origin/main'); } catch { /* conflict */ }
    writeFileSync(path.join(d, 'a.ts'), 'const a = 9;\nconst b = "<script>3</script>";\n'); g('commit', '-qam', 'resolved');
    const c = await buildCompare(d, { uncommitted: false });
    const conflicted = readFileSync(c.file, 'utf8');
    expect(c.notes.join()).toMatch(/[0-9a-f]{12} · 1 \D+ · 1 \D+ origin\/main/);
    expect([c.files, conflicted.includes('master1.ts')]).toEqual([2, false]);   // a.ts (its resolution) and despues.ts
    expect(conflicted).toContain('&lt;&lt;&lt;&lt;&lt;&lt;&lt;');   // from the conflict markers to the resolution
    expect(JSON.parse(readFileSync(sidecarOf(c.file), 'utf8')).parts[0].since).not.toBe(execFileSync('git', ['merge-base', 'HEAD', 'origin/main'], { cwd: d }).toString().trim());
 
  }, 90_000);   // many real git repos and pages: past 30 s under a full run
  it('a branch never pushed that merged main: the merge-base leaves main out, and the page says so', async () => {
    const d = repo();
    const g = (...a: string[]) => execFileSync('git', ['-c', 'user.name=Ana', '-c', 'user.email=ana@example.com', ...a], { cwd: d }).toString();
    g('add', '.'); g('commit', '-qm', 'more');
    g('checkout', '-q', 'main'); writeFileSync(path.join(d, 'master1.ts'), 'export const m = 1;\n'); g('add', '.'); g('commit', '-qm', 'main moves');
    g('checkout', '-q', 'tarea'); g('merge', '-q', '--no-edit', 'main');
    const r = await buildCompare(d, { uncommitted: false });
    expect([r.base, r.files, readFileSync(r.file, 'utf8').includes('master1.ts')]).toEqual(['main', 3, false]);
    expect(r.notes.join()).toMatch(/^main \D+ [0-9a-f]{12} · 0 \D+ · 1 \D+ main/);
  });
  it('a diff over the limit: a page with every file and its counts, the diffs that fit, lockfiles left out first, and a note', async () => {
    const d = repo();
    const big = (n: number) => Array.from({ length: n }, (_, i) => `line ${i}`).join('\n') + '\n';
    writeFileSync(path.join(d, 'package-lock.json'), big(3500));
    for (let i = 0; i < 9; i++) writeFileSync(path.join(d, `big${i}.ts`), big(3900));
    const r = await buildCompare(d);
    const html = readFileSync(r.file, 'utf8');
    expect(r.files).toBe(13);
    expect(r.notes.join()).toMatch(/^3 /);   // the lockfile, then the two largest
    expect(html).toMatch(/package-lock\.json<\/a> <b class="mas">\+3500<\/b>/);
    expect(html).toContain('data-section="suelto.ts:1"');   // the small ones keep their diff
    expect(html).not.toContain('data-section="package-lock.json:1"');
    const files = parseDiff('diff --git a/yarn.lock b/yarn.lock\n@@ -1 +1 @@\n-a\n+b\ndiff --git a/x.ts b/x.ts\n@@ -1,2 +1,2 @@\n-a\n+b\n c\n');
    expect(fitDiff(files, 4)).toBe(1);
    expect(files.map(f => [f.path, !!f.leftOut, f.more])).toEqual([['yarn.lock', true, 1], ['x.ts', false, 1]]);
  });

  it('los números de línea de cada lado', () => {
    const [f] = parseDiff('diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -10,2 +10,3 @@ f\n uno\n-dos\n+DOS\n+tres\n');
    expect(f.lines.map(l => [l.type, l.old, l.newer])).toEqual([['@', undefined, undefined], [' ', 10, 10], ['-', 11, undefined], ['+', undefined, 11], ['+', undefined, 12]]);
  });
});

describe('cleaning compares', () => {
  it('a compare goes once every worktree it covers is removed; one still in use stays', async () => {
    const d = repo(), folder = mkdtempSync(path.join(os.tmpdir(), 'compares-'));
    const copy = path.join(mkdtempSync(path.join(os.tmpdir(), 'copia-')), 'other');
    execFileSync('git', ['worktree', 'add', '-q', '-b', 'other', copy, 'main'], { cwd: d });
    const alive = await buildCompare(d, {}, folder), removed = await buildCompare(copy, {}, folder);
    execFileSync('git', ['worktree', 'remove', copy], { cwd: d });
    await cleanCompares(14, [folder]);
    expect(readdirSync(folder).sort()).toEqual([path.basename(alive.file), path.basename(alive.file).replace(/\.html$/, '.json')].sort());
    expect(existsSync(removed.file)).toBe(false);
  });
});

describe('the compares of a conversation', () => {
  it('newest first, its own and its handoff\'s; one whose commit is on its remote branch drops, its page stays; the cleanup trims the history', async () => {
    const d = repo(), folder = mkdtempSync(path.join(os.tmpdir(), 'compares-')), history = path.join(folder, 'history.jsonl');
    const origin = mkdtempSync(path.join(os.tmpdir(), 'origin-'));
    execFileSync('git', ['init', '-q', '--bare', origin]);
    execFileSync('git', ['remote', 'add', 'origin', origin], { cwd: d });
    const first = await buildCompare(d, {}, folder);
    execFileSync('git', ['push', '-q', 'origin', 'tarea'], { cwd: d });
    execFileSync('git', ['-c', 'user.name=Ana', '-c', 'user.email=ana@example.com', 'commit', '-qam', 'more'], { cwd: d });
    const second = await buildCompare(d, {}, folder);
    const rec = (claudeId: string, r: typeof first, ts: number) => recordCompare({ claudeId, ts, file: r.file, branch: r.branch, head: r.head, worktree: r.root }, history);
    const now = Date.now();
    await rec('a', first, now - 3000); await rec('old', second, now - 2000); await rec('a', second, now - 1000); await rec('other', second, now);
    await rec('a', second, now - 15 * 86_400_000);
    expect((await comparesOf(['a', 'old'], history)).map(r => r.head)).toEqual([second.head, second.head]);
    // a worktree's newest compare, by any conversation, pushed or not; none for another folder
    expect((await latestCompareOf(d + '/', history))?.head).toBe(second.head);
    expect(await latestCompareOf(os.tmpdir(), history)).toBeNull();
    expect(existsSync(first.file)).toBe(true);
    await cleanCompares(14, [folder]);
    expect((await readHistory(history)).length).toBe(4);
  });
});
