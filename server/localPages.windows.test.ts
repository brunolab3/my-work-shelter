// Links to files of Windows in the game (localPages.ts, open.ts): run on win32 only, with real files and paths
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openLink, linkKind, imageThumbnail, markdownPage } from './localPages.ts';
import { realOfLink } from './open.ts';

describe.runIf(process.platform === 'win32')('files of Windows in the game', () => {
  const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'win-pages-')));
  afterAll(() => rmSync(base, { recursive: true, force: true }));
  const plans = path.join(base, '.claude', 'my plans'); mkdirSync(plans, { recursive: true });
  const plan = path.join(plans, 'plan.md'), shot = path.join(base, 'shot.png');
  writeFileSync(plan, '# Plan\n'); writeFileSync(shot, 'PNG'); writeFileSync(path.join(base, 'notes.ts'), 'const a = 1;\n');

  it('a .md by its backslash path, with forward slashes, as file:/// and in another case opens in the «Página» window', async () => {
    for (const link of [plan, plan.replace(/\\/g, '/'), 'file:///' + encodeURI(plan.replace(/\\/g, '/')), plan.toUpperCase()]) {
      const r = await openLink(link, base) as { page: { url: string; title: string } };
      expect(r.page.url, link).toMatch(/^\/pagina\/[0-9a-f]{32}\/plan\.md$/i);
    }
  });
  it('what it opens in: inside the game and the default app or editor, marked as Windows', async () => {
    expect(await linkKind(plan, base)).toEqual({ juego: true, mac: 'editor', windows: true });
    expect(await linkKind(shot, base)).toEqual({ juego: true, mac: 'preview', windows: true });
    expect(await linkKind(plans, base)).toEqual({ juego: false, mac: 'folder', windows: true });
    expect(await imageThumbnail(shot.replace(/\\/g, '/'), base)).toMatch(/^\/pagina\/[0-9a-f]{32}\/shot\.png$/);
    expect((await openLink(path.join(base, 'notes.ts:1'), base) as { page: { url: string } }).page.url).toMatch(/notes\.ts#L1$/);
  });
  it('an image of a .md by its Windows path gets its own key; the backslashes of a link survive Markdown', async () => {
    const html = await markdownPage(`![s](${shot}) [p](${plan}) C:\\x\\.claude\\y.md`, 'doc', { folder: plans, home: base });
    expect(html).toMatch(/<img src="\/pagina\/[0-9a-f]{32}\/shot\.png" alt="s">/);
    expect(html).toContain(`href="${encodeURI(plan.replace(/\\/g, '/'))}"`);
    expect(html).toContain('href="C:/x/.claude/y.md">C:\\x\\.claude\\y.md</a>');
  });
  it('never a network path, an alternate data stream or a missing file', async () => {
    await expect(realOfLink('\\\\server\\share\\a.md', base)).rejects.toThrow();
    await expect(realOfLink(`${shot}:evil.html`, base)).rejects.toThrow();
    await expect(realOfLink(path.join(base, 'missing.md'), base)).rejects.toThrow();
  });
});
