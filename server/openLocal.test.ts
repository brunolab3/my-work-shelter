import { describe, expect, it } from 'vitest';
import { isInside, linkPath, windowsEditors } from './open.ts';

describe('enlaces a archivos del Mac en las respuestas', () => {
  it('ruta absoluta, file://, ~ y sin la línea, la consulta ni el ancla', () => {
    expect(linkPath('/Users/ana/repo/informe.html', '/Users/ana', false)).toBe('/Users/ana/repo/informe.html');
    expect(linkPath('file:///Users/ana/mi%20informe.html', '/Users/ana', false)).toBe('/Users/ana/mi informe.html');
    expect(linkPath('~/repo/src/a.ts:12:3', '/Users/ana', false)).toBe('/Users/ana/repo/src/a.ts');
    expect(linkPath('/Users/ana/repo/a.ts#L40', '/Users/ana', false)).toBe('/Users/ana/repo/a.ts');
  });
  it('lo que no es una ruta de este Mac, no', () => {
    expect(linkPath('src/a.ts', '/Users/ana', false)).toBeNull();
    expect(linkPath('https://example.com/a.html', '/Users/ana', false)).toBeNull();
    expect(linkPath('file://server/share/a.html', '/Users/ana', false)).toBeNull();
  });
});

describe('links to files of Windows', () => {
  const HOME = 'C:\\Users\\ana';
  it('a drive path with backslashes or slashes, file:///C:/…, ~ and without the line, query or anchor', () => {
    expect(linkPath('C:\\work-shelter\\plans\\2026-12-25-shelter-link.md', HOME, true)).toBe('C:\\work-shelter\\plans\\2026-12-25-shelter-link.md');
    expect(linkPath('C:/work-shelter/.claude/a%20b/plan.md', HOME, true)).toBe('C:\\work-shelter\\.claude\\a b\\plan.md');
    expect(linkPath('file:///C:/work/mi%20informe.html', HOME, true)).toBe('C:\\work\\mi informe.html');
    expect(linkPath('file://localhost/C:/work/a.md', HOME, true)).toBe('C:\\work\\a.md');
    expect(linkPath('C:/repo/src/a.ts:12:3', HOME, true)).toBe('C:\\repo\\src\\a.ts');
    expect(linkPath('d:\\repo\\a.ts#L40', HOME, true)).toBe('d:\\repo\\a.ts');
    expect(linkPath('~/repo/a.md', HOME, true)).toBe('C:\\Users\\ana\\repo\\a.md');
    expect(linkPath('~\\repo\\a.md', HOME, true)).toBe('C:\\Users\\ana\\repo\\a.md');
    expect(linkPath('C:\\work\\..\\Users\\ana\\a.md', HOME, true)).toBe('C:\\Users\\ana\\a.md');
  });
  it('never a network or device path, one without a drive, an alternate data stream or a relative one', () => {
    for (const x of ['\\\\server\\share\\a.html', '//server/share/a.html', 'file://server/share/a.html', 'file:////server/share/a.html',
      '\\\\?\\C:\\a.html', '\\\\.\\C:\\a.html', '/Users/ana/a.html', '\\work\\a.html', 'C:\\a\\run.exe:evil.html', 'plans\\a.md', 'C:a.md', 'C:\\a\0.md'])
      expect(linkPath(x, HOME, true), x).toBeNull();
  });
  it('inside a root regardless of case on Windows, never a sibling with the same prefix', () => {
    expect(isInside('C:\\Work\\Repo', 'c:\\work\\repo\\a.md', true)).toBe(true);
    expect(isInside('C:\\Work\\Repo', 'C:\\Work\\Repo', true)).toBe(true);
    expect(isInside('C:\\', 'C:\\a.md', true)).toBe(true);
    expect(isInside('C:\\Work\\Repo', 'C:\\Work\\Repo2\\a.md', true)).toBe(false);
    expect(isInside('/Users/ana', '/users/ana/a.md', false)).toBe(false);
  });
  it('the editors are their .exe, never a .cmd shim that would go through cmd.exe', () => {
    const l = windowsEditors({ LOCALAPPDATA: 'C:\\Users\\ana\\AppData\\Local', ProgramFiles: 'C:\\Program Files' });
    expect(l).toEqual(['C:\\Users\\ana\\AppData\\Local\\Programs\\cursor\\Cursor.exe', 'C:\\Users\\ana\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe', 'C:\\Program Files\\Microsoft VS Code\\Code.exe']);
    expect(windowsEditors({})).toEqual([]);
  });
});
