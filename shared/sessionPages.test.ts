import { describe, expect, it } from 'vitest';
import { Marked } from 'marked';
import { pagesInText, sessionPages, pendingPages, samePage, pageLink, livePages, relativeLinks, isRelativeInside, questionInput, carryAnswers, isCompare, compareRows, COMPARE_DAYS, windowsLinks, normalizePath } from './sessionPages.ts';

// Windows paths: Markdown would eat «\.» and leave a loose path without a link (windowsLinks)
describe('Windows paths in a reply', () => {
  const PLAN = 'C:\\work-shelter\\plans\\2026-12-25-shelter-link.md';
  const md = (text: string) => new Marked({ gfm: true }).parse(windowsLinks(text), { async: false }) as string;
  it('a link to an absolute path with backslashes keeps them all, with forward slashes in its target', () => {
    expect(windowsLinks(`[plans/2026-12-25-shelter-link.md](${PLAN})`)).toBe('[plans/2026-12-25-shelter-link.md](<C:/work-shelter/plans/2026-12-25-shelter-link.md>)');
    expect(md('[p](C:\\work-shelter\\.claude\\worktrees\\x\\_a\\plan.md)')).toContain('href="C:/work-shelter/.claude/worktrees/x/_a/plan.md"');
    expect(md('[p](<C:\\My Docs\\a plan.md>) [q](C:\\My Docs\\b.md) ![s](C:\\shots\\a.png)'))
      .toMatch(/href="C:\/My%20Docs\/a%20plan\.md".*href="C:\/My%20Docs\/b\.md".*src="C:\/shots\/a\.png"/);
    expect(windowsLinks('[x](file:///C:/work/a.md)')).toBe('[x](<C:/work/a.md>)');
    expect(windowsLinks('[x](C:/work/a.md)')).toBe('[x](<C:/work/a.md>)');
  });
  it('a loose path or one alone in inline code becomes a link showing its backslashes; the sentence ending stays out', () => {
    expect(md(`Plan: ${PLAN}. Ready?`)).toBe(`<p>Plan: <a href="C:/work-shelter/plans/2026-12-25-shelter-link.md">${PLAN}</a>. Ready?</p>\n`);
    expect(md('See C:\\work\\.claude\\_x_\\a*b.ts')).toContain('>C:\\work\\.claude\\_x_\\a</a>');
    expect(md('in `C:\\work\\.claude\\plan.md`')).toContain('<a href="C:/work/.claude/plan.md"><code>C:\\work\\.claude\\plan.md</code></a>');
    expect(md('page C:\\Users\\ana\\Application Support\\x\\plan.md — 5 files')).toContain('href="C:/Users/ana/Application%20Support/x/plan.md"');
  });
  it('never inside a code block, the text of a link, a network path or a web address', () => {
    const block = '```\nC:\\work\\a.md\n```';
    expect(windowsLinks(block)).toBe(block);
    expect(windowsLinks('`C:\\work\\a.md --flag`')).toBe('`C:\\work\\a.md --flag`');
    expect(windowsLinks('[C:\\work\\a.md](C:\\work\\a.md)')).toBe('[C:\\\\work\\\\a.md](<C:/work/a.md>)');
    expect(md('[C:\\work\\.claude\\a.md](C:\\work\\.claude\\a.md)')).toBe('<p><a href="C:/work/.claude/a.md">C:\\work\\.claude\\a.md</a></p>\n');
    expect(windowsLinks('share \\\\server\\share\\a.md and https://x.com/C:/a')).toBe('share \\\\server\\share\\a.md and https://x.com/C:/a');
    expect(windowsLinks('ratio 1:2 or a:b')).toBe('ratio 1:2 or a:b');
  });
  it('as pages of the conversation, the same page with any slashes or case', () => {
    expect(pagesInText(`[plan](${PLAN}) and C:/work/b.html, file:///C:/work/c%20d.md, \`C:\\work\\e.md\``))
      .toEqual(['C:/work-shelter/plans/2026-12-25-shelter-link.md', 'C:/work/b.html', 'C:/work/c d.md', 'C:/work/e.md']);
    expect(normalizePath('file:///C:/work/a%20b.md#x')).toBe('C:/work/a b.md');
    expect(samePage(PLAN, 'c:/WORK-SHELTER/plans/2026-12-25-shelter-link.md')).toBe(true);
    expect(samePage('C:/work/a.md', 'C:/work/b.md')).toBe(false);
    expect(sessionPages([{ type: 'asistente', text: `[p](${PLAN})`, ts: 1 }], {})[0]).toMatchObject({ path: 'C:/work-shelter/plans/2026-12-25-shelter-link.md', name: '2026-12-25-shelter-link.md' });
  });
  it('relative paths against a Windows folder, also written with backslashes; never climbing out', () => {
    const base = 'C:\\work-shelter\\.claude\\worktrees\\wt';
    expect(relativeLinks('see tmp/plans/a.md', base)).toBe('see [tmp/plans/a.md](<C:/work-shelter/.claude/worktrees/wt/tmp/plans/a.md>)');
    expect(relativeLinks('[a](plans\\a.md)', base)).toBe('[a](<C:/work-shelter/.claude/worktrees/wt/plans/a.md>)');
    expect(relativeLinks('[a](..\\secret.md)', base)).toBe('[a](..\\secret.md)');
    expect(relativeLinks(`[p](${PLAN})`, base)).toBe(`[p](${PLAN})`);
    expect(pageLink('C:\\work\\my plan.md')).toBe('[my plan.md](<C:/work/my plan.md>)');
  });
});

const CMP = '/Users/ana/Library/Application Support/work-shelter-public/comparaciones/repo-rama.html';

describe('pagesInText', () => {
  it('enlaces Markdown, con <…> (espacios), file:// y rutas sueltas; solo HTML y Markdown, sin repetir', () => {
    const text = `Plan: [plan](/Users/ana/repo/tmp/plan.html). Compare: [c](<${CMP}>) y [otra vez](/Users/ana/repo/tmp/plan.html)
      Informe en /Users/ana/repo/informe.md, código en /Users/ana/repo/a.ts y [x](file:///Users/ana/r/b%20c.htm)`;
    expect(pagesInText(text)).toEqual(['/Users/ana/repo/tmp/plan.html', CMP, '/Users/ana/repo/informe.md', '/Users/ana/r/b c.htm']);
  });
  it('también en las carpetas temporales del Mac (/tmp, /private/tmp, /var/folders)', () => {
    expect(pagesInText('Informe: /tmp/informe.html y [plan](/private/tmp/x/plan.md), [c](</var/folders/ab/T/c d.html>); no /tmpx/a.html'))
      .toEqual(['/tmp/informe.html', '/private/tmp/x/plan.md', '/var/folders/ab/T/c d.html']);
  });
});

describe('pagesInText con espacios', () => {
  it('[x](ruta con espacios) sin <…> y la ruta suelta, sin tragarse la frase', () => {
    expect(pagesInText(`[c](${CMP}) — 5 archivos`)).toEqual([CMP]);
    expect(pagesInText(`Lista en ${CMP}. Revísala`)).toEqual([CMP]);
    expect(pagesInText('Mira /Users/ana/a.html y luego b.html')).toEqual(['/Users/ana/a.html']);
  });
});

describe('samePage', () => {
  it('~ frente a /Users/<nombre> y /tmp frente a /private/tmp', () => {
    expect(samePage('~/r/p.html', '/Users/ana/r/p.html')).toBe(true);
    expect(samePage('/private/tmp/p.html', '/tmp/p.html')).toBe(true);
    expect(samePage('/Users/ana/r/p.html', '/Users/ana/r/q.html')).toBe(false);
  });
});

describe('sessionPages', () => {
  const REP = '/Users/ana/r/tmp/reports/informe.md';
  const entries = [
    { type: 'asistente', text: 'Mira [plan](/Users/ana/r/plan.html)', ts: 10 },
    { type: 'usuario', text: 'y /Users/ana/r/mio.html', ts: 15 },
    { type: 'asistente', text: `El informe: [i](${REP}) y la comparación: [c](<${CMP}>)`, ts: 20 },
    { type: 'asistente', text: 'Plan cambiado: /Users/ana/r/plan.html', ts: 30 },
  ];
  it('las que enlaza el habitante, la última primero; contestadas solo si es después de la última vez que se enlazó', () => {
    const l = sessionPages(entries, { '/Users/ana/r/plan.html': { state: 'notes', ts: 25 }, [REP]: { state: 'validated', ts: 21 } });
    expect(l.map(p => [p.name, p.ts, p.answer?.state])).toEqual([['plan.html', 30, undefined], ['informe.md', 20, 'validated']]);
    expect(pendingPages(l).map(p => p.name)).toEqual(['plan.html']);
  });
  it('las quitadas de la lista no salen, salvo que se vuelvan a enlazar después', () => {
    expect(sessionPages(entries, { '/Users/ana/r/plan.html': { state: 'quitada', ts: 31 } }).map(p => p.name)).toEqual(['informe.md']);
    expect(sessionPages(entries, { '/Users/ana/r/plan.html': { state: 'quitada', ts: 25 } }).map(p => p.name)).toEqual(['plan.html', 'informe.md']);
  });
  it('compares never appear: the game\'s (compares, comparaciones) and a dweller\'s own compare-*.html', () => {
    expect(isCompare(CMP)).toBe(true);
    expect(isCompare('/Users/ana/.work-shelter/.data/compares/fever2-B2BI-1.html')).toBe(true);
    expect(isCompare('/Users/ana/r/tmp/compare-B2BI-16709.html')).toBe(true);
    expect(isCompare('/Users/ana/r/tmp/plans/compare-options.md')).toBe(false);
    expect(isCompare('/Users/ana/r/tmp/plans/plan.md')).toBe(false);
    expect(sessionPages(entries, {}).map(p => p.name)).not.toContain('repo-rama.html');
  });
  it('a task\'s pages on disk join the linked ones without repeating, at their latest time (linked or changed)', () => {
    const found = { '/Users/ana/r/plan.html': 40, '/Users/ana/r/tmp/plans/nuevo.md': 5, '/Users/ana/r/tmp/compare-x.html': 50 };
    const l = sessionPages(entries, { '/Users/ana/r/plan.html': { state: 'validated', ts: 35 }, '/Users/ana/r/tmp/plans/nuevo.md': { state: 'notes', ts: 6 } }, undefined, found);
    // plan.html rewritten after it was validated: pending again; nuevo.md never linked, answered after it changed
    expect(l.map(p => [p.name, p.ts, p.answer?.state])).toEqual([['plan.html', 40, undefined], ['informe.md', 20, undefined], ['nuevo.md', 5, 'notes']]);
  });
  it('a found page with ~ in its link is the same page', () => {
    const l = sessionPages([{ type: 'asistente', text: '[p](~/r/tmp/plans/p.md)', ts: 10 }], {}, undefined, { '/Users/ana/r/tmp/plans/p.md': 20 });
    expect(l.map(p => [p.path, p.ts])).toEqual([['~/r/tmp/plans/p.md', 20]]);
  });
});

describe('pageLink', () => {
  it('con espacios va entre <…>, para que el enlace no se corte', () => {
    expect(pageLink(CMP)).toBe(`[repo-rama.html](<${CMP}>)`);
    expect(pageLink('/Users/ana/r/p.html', 'Plan')).toBe('[Plan](/Users/ana/r/p.html)');
    expect(pagesInText(pageLink(CMP))).toEqual([CMP]);
  });
});

describe('livePages', () => {
  it('las contestadas, solo las enlazadas en las dos últimas semanas; las pendientes, durante un mes; y que sigan en el Mac', () => {
    const now = 100 * 86_400_000, day = 86_400_000;
    const l = sessionPages([
      { type: 'asistente', text: '/Users/ana/r/vieja.html', ts: now - 20 * day },
      { type: 'asistente', text: '/Users/ana/r/revisada.html', ts: now - 20 * day },
      { type: 'asistente', text: '/Users/ana/r/antigua.html', ts: now - 40 * day },
      { type: 'asistente', text: '/Users/ana/r/.claude/worktrees/x/plan.html', ts: now - day },
      { type: 'asistente', text: '/Users/ana/r/nueva.html', ts: now - day },
    ], { '/Users/ana/r/revisada.html': { state: 'validated', ts: now - 19 * day } });
    expect(livePages(l, null, now).map(p => p.name).sort()).toEqual(['nueva.html', 'plan.html', 'vieja.html']);
    expect(livePages(l, new Set(['/Users/ana/r/nueva.html']), now).map(p => p.name)).toEqual(['nueva.html']);
  });
});

describe('páginas con ruta relativa', () => {
  const B = '/Users/ana/Code/app-web/.claude/worktrees/ltd';
  it('las enlaza a la carpeta de la conversación: sueltas, en código en línea y como destino de un enlace', () => {
    expect(relativeLinks('The investigation is done (report in tmp/ltd-lock-skips-report.md). What next?', B))
      .toBe(`The investigation is done (report in [tmp/ltd-lock-skips-report.md](<${B}/tmp/ltd-lock-skips-report.md>)). What next?`);
    expect(relativeLinks('Informe: `tmp/informe.md`, plan en ./docs/plan.html.', B))
      .toBe(`Informe: [\`tmp/informe.md\`](<${B}/tmp/informe.md>), plan en [./docs/plan.html](<${B}/docs/plan.html>).`);
    expect(relativeLinks('[el informe](tmp/a.md) y [README](<README.md>)', B)).toBe(`[el informe](<${B}/tmp/a.md>) y [README](<${B}/README.md>)`);
  });
  it('deja como estaban las rutas absolutas, las web, los bloques de código, «..», otros archivos y el texto de un enlace', () => {
    const same = [
      'Mira /Users/ana/r/plan.html y ~/x/b.md',
      'En https://example.com/docs/a.md y file:///tmp/a.html',
      '```\ncat tmp/a.md\n```',
      'Sube a ../fuera.md',
      'Cambia src/app/main.py y tmp/a.md.bak',
      '[ver tmp/a.md](https://example.com)',
      'The source is [ABC-1_multi-day-pass.md](/Users/ana/r/.claude/worktrees/ABC-1/plans/ABC-1_multi-day-pass.md), committed',
      'Compare: /Users/ana/r/tmp/compare_ABC-1.html and [x](<~/a b/plan_v2.md>)',
    ];
    for (const x of same) expect(relativeLinks(x, B)).toBe(x);
    expect(relativeLinks('tmp/a.md', undefined)).toBe('tmp/a.md');
  });
  it('links any relative file a link points to, and loose or quoted images, keeping its anchor', () => {
    expect(relativeLinks('- [Report](tmp/reports/r.md)\n- [Screenshot](tmp/shots/a.png)\n- ![shot](./tmp/shots/b.png)', B))
      .toBe(`- [Report](<${B}/tmp/reports/r.md>)\n- [Screenshot](<${B}/tmp/shots/a.png>)\n- ![shot](<${B}/tmp/shots/b.png>)`);
    expect(relativeLinks('[log](tmp/logs/run.log) · [main](src/app/main.py#L12) · [plan](docs/plan.md#steps)', B))
      .toBe(`[log](<${B}/tmp/logs/run.log>) · [main](<${B}/src/app/main.py#L12>) · [plan](<${B}/docs/plan.md#steps>)`);
    expect(relativeLinks('Shot in tmp/shots/a.png and `tmp/shots/b.jpg`.', B))
      .toBe(`Shot in [tmp/shots/a.png](<${B}/tmp/shots/a.png>) and [\`tmp/shots/b.jpg\`](<${B}/tmp/shots/b.jpg>).`);
  });
  it('never resolves a link that climbs out of the folder, an anchor, a web or an absolute path', () => {
    const same = ['[up](../secret.png)', '[up](tmp/../../x.md)', '[up](tmp/%2e%2e/%2e%2e/x.md)', '[top](#steps)', '[web](https://example.com/a.png)',
      '[mail](mailto:a@b.c)', '[abs](/Users/ana/a.png)', '[home](~/a.png)', '![](../../a.png)'];
    for (const x of same) expect(relativeLinks(x, B)).toBe(x);
    expect(isRelativeInside('tmp/a..b.md')).toBe(true);
    expect(isRelativeInside('..')).toBe(false);
    expect(isRelativeInside('a\\..\\b')).toBe(false);
  });
  it('salen en las páginas de la conversación con su ruta completa', () => {
    const l = sessionPages([{ type: 'asistente', text: 'Done: tmp/ltd-lock-skips-report.md and /Users/ana/r/plan.html', ts: 5 }], {}, B);
    expect(l.map(p => p.path).sort()).toEqual([`${B}/tmp/ltd-lock-skips-report.md`, '/Users/ana/r/plan.html']);
    expect(pagesInText('Done: tmp/ltd-lock-skips-report.md')).toEqual([]);   // sin carpeta, como antes
  });
});

describe('páginas enlazadas en una pregunta', () => {
  it('cuentan la pregunta pendiente (también sus opciones) y la respuesta que la lleva; lo demás que escribe el Supervisor, no', () => {
    const q = questionInput([{ question: 'Push? The compare is at /Users/ana/r/tmp/compare.html.', options: [{ label: 'Sí', description: 'Plan in /Users/ana/r/plan.md' }] }], 3);
    expect(sessionPages([q], {}).map(p => p.path).sort()).toEqual(['/Users/ana/r/plan.md', '/Users/ana/r/tmp/compare.html']);
    const answered = { type: 'usuario', text: '**Push? The compare is at /Users/ana/r/tmp/compare.html.** → Sí', ts: 4, question: true };
    expect(sessionPages([answered], {}).map(p => p.path)).toEqual(['/Users/ana/r/tmp/compare.html']);
    expect(sessionPages([{ ...answered, question: undefined }], {})).toEqual([]);
  });
});

describe('páginas que llegan con un encargo de otra sala', () => {
  it('cuentan las del mensaje 📨 (y no lo que escribe el Supervisor)', () => {
    const l = sessionPages([
      { type: 'usuario', text: '📨 Message from the “Logística” room (Inés), task ABC-1:\n\nPlan: /Users/ana/r/plans/03-target.md', ts: 1 },
      { type: 'usuario', text: 'mira /Users/ana/r/otra.md', ts: 2 },
    ], {});
    expect(l.map(p => p.path)).toEqual(['/Users/ana/r/plans/03-target.md']);
  });
});

describe('a handoff carries the pages over', () => {
  const old = [{ type: 'asistente', text: 'Plan: /Users/ana/r/plan.html y [c](/Users/ana/r/cmp.html)', ts: 10 }];
  const mine = [{ type: 'asistente', text: 'Plan cambiado: /Users/ana/r/plan.html y /Users/ana/r/nuevo.md', ts: 30 }];
  it('the old conversation\'s pages join the new one\'s list, once each', () => {
    expect(sessionPages([...old, ...mine], {}).map(p => [p.name, p.ts])).toEqual([['plan.html', 30], ['nuevo.md', 30], ['cmp.html', 10]]);
  });
  it('their answers carry over; one the new conversation gave as recently stays', () => {
    const from = { '/Users/ana/r/cmp.html': { state: 'validated' as const, ts: 12 }, '~/r/plan.html': { state: 'notes' as const, ts: 11 }, '/Users/ana/r/x.md': { state: 'quitada' as const, ts: 5 } };
    const into = { '/Users/ana/r/plan.html': { state: 'validated' as const, ts: 40 } };
    const y = carryAnswers(from, into);
    expect(y).toEqual({ '/Users/ana/r/plan.html': { state: 'validated', ts: 40 }, '/Users/ana/r/cmp.html': { state: 'validated', ts: 12 }, '/Users/ana/r/x.md': { state: 'quitada', ts: 5 } });
    expect(carryAnswers(from, y)).toBe(y);
    expect(carryAnswers({ '/Users/ana/r/plan.html': { state: 'notes', ts: 50 } }, into)).toEqual({ '/Users/ana/r/plan.html': { state: 'notes', ts: 50 } });
    expect(sessionPages([...old, ...mine], y).map(p => [p.name, p.answer?.state])).toEqual([['plan.html', 'validated'], ['nuevo.md', undefined], ['cmp.html', 'validated']]);
  });
});

describe('compareRows', () => {
  const now = Date.UTC(2026, 11, 15), day = 86_400_000;
  const row = (head: string, ts: number) => ({ file: '/d/compares/repo-b.html', branch: 'b', head, ts, worktree: '/w' });
  it('one row per compare, newest first, the same page included', () => {
    expect(compareRows([row('a1', now - 3 * day), row('c3', now - 60_000), row('b2', now - day)], () => false, now).map(r => r.head)).toEqual(['c3', 'b2', 'a1']);
  });
  it('only the last COMPARE_DAYS (the compares cleanup)', () => {
    expect(compareRows([row('old', now - (COMPARE_DAYS + 1) * day), row('edge', now - COMPARE_DAYS * day)], () => false, now).map(r => r.head)).toEqual(['edge']);
  });
  it('drops those whose commit is already on its remote branch', () => {
    expect(compareRows([row('pushed', now - 2 * day), row('local', now - day)], r => r.head === 'pushed', now).map(r => r.head)).toEqual(['local']);
  });
});
