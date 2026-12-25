// The ways to open a link of a reply (linkOptions.ts): inside the game first whenever it can be seen there
import { describe, expect, it } from 'vitest';
import { webLinkOptions, fileLinkOptions, copyText, pageLinkTarget } from './linkOptions.ts';
import { t } from './language.ts';

const actions = (l: { action: string }[]) => l.map(o => o.action);

describe("a link's options", () => {
  it('a web: inside first when the game can show it, then the browser and copying', () => {
    expect(actions(webLinkOptions('https://example.com/a', { inside: true }))).toEqual(['juego', 'browser', 'copy']);
    expect(actions(webLinkOptions('http://example.com/a', { inside: false }))).toEqual(['browser', 'copy']);
    expect(actions(webLinkOptions('mailto:ana@example.com', { inside: true }))).toEqual(['browser', 'copy']);
  });
  it('a file of the Mac: the game for pages and images, then where the Mac opens it, Finder and its path', () => {
    expect(actions(fileLinkOptions({ juego: true, mac: 'web' }))).toEqual(['juego', 'mac', 'finder', 'copy']);
    expect(actions(fileLinkOptions({ juego: false, mac: 'editor' }))).toEqual(['mac', 'finder', 'copy']);
    // a folder opens in Finder (no «reveal» besides); something that could run, only revealed
    expect(actions(fileLinkOptions({ juego: false, mac: 'folder' }))).toEqual(['mac', 'copy']);
    expect(actions(fileLinkOptions({ juego: false, mac: 'finder' }))).toEqual(['finder', 'copy']);
    expect(actions(fileLinkOptions(null))).toEqual(['copy']);
  });
  it('copies the address of a mail link and the path of a file:// one', () => {
    expect(copyText('mailto:ana@example.com?subject=x')).toBe('ana@example.com');
    expect(copyText('file:///Users/ana/mi%20plan.html')).toBe('/Users/ana/mi plan.html');
    expect(copyText('~/plan.md')).toBe('~/plan.md');
  });
  it("a PR's link (its list's right click) offers «Copy link», which copies its GitHub URL as is", () => {
    const pr = 'https://github.com/feverup/fever2/pull/123';
    const copy = webLinkOptions(pr, { inside: true }).find(o => o.action === 'copy');
    expect(copy?.text).toMatch(/Copy link|Copiar el enlace/);
    expect(copyText(pr)).toBe(pr);
  });
  it("a page's link: files of the Mac (relative ones next to the page), webs and mail; nothing else", () => {
    const P = '/Users/ana/plans/mi plan.html';
    expect(pageLinkTarget('/Users/ana/x.html', P)).toEqual({ path: '/Users/ana/x.html' });
    expect(pageLinkTarget('~/x.md', P)).toEqual({ path: '~/x.md' });
    expect(pageLinkTarget('otro%20plan.html#a', P)).toEqual({ path: '/Users/ana/plans/otro plan.html' });
    expect(pageLinkTarget('../informe.html', P)).toEqual({ path: '/Users/ana/informe.html' });
    expect(pageLinkTarget('file:///tmp/a.png', P)).toEqual({ path: '/tmp/a.png' });
    expect(pageLinkTarget('https://example.com/a', P)).toEqual({ href: 'https://example.com/a' });
    expect(pageLinkTarget('mailto:ana@example.com', P)).toEqual({ href: 'mailto:ana@example.com' });
    for (const x of ['#a', '', 'javascript:alert(1)', 'data:text/html,x', '/etc/passwd', 'file:///etc/hosts', 42]) expect(pageLinkTarget(x, P)).toBeNull();
  });
  it("Windows: a page's links resolve next to it with either slash, an absolute one too; never a network path", () => {
    const P = 'C:\\work-shelter\\plans\\mi plan.md';
    expect(pageLinkTarget('otro%20plan.md#a', P)).toEqual({ path: 'C:/work-shelter/plans/otro plan.md' });
    expect(pageLinkTarget('..\\reports\\r.html', P)).toEqual({ path: 'C:/work-shelter/reports/r.html' });
    expect(pageLinkTarget('../../../../x.md', P)).toEqual({ path: 'C:/x.md' });
    expect(pageLinkTarget('C:\\work\\a.md', P)).toEqual({ path: 'C:/work/a.md' });
    expect(pageLinkTarget('file:///D:/a%20b.png', P)).toEqual({ path: 'D:/a b.png' });
    expect(pageLinkTarget('https://example.com/a', P)).toEqual({ href: 'https://example.com/a' });
    for (const x of ['\\\\server\\share\\a.md', '//server/share/a.md', 'file://server/share/a.md', 'javascript:alert(1)']) expect(pageLinkTarget(x, P), x).toBeNull();
  });
  it('Windows: File Explorer instead of Finder, the default app instead of Preview, and paths copied with backslashes', () => {
    const texts = (k: Parameters<typeof fileLinkOptions>[0]) => fileLinkOptions(k).map(o => o.text);
    expect(texts({ juego: true, mac: 'web', windows: true })).toEqual([t('windows.linkOpenInGame'), t('windows.linkOpenWithDefaultApp'), t('windows.linkShowInExplorer'), t('windows.linkCopyPath')]);
    expect(texts({ juego: true, mac: 'preview', windows: true })[1]).toBe(t('windows.linkOpenWithDefaultApp'));
    expect(texts({ juego: false, mac: 'folder', windows: true })).toEqual([t('windows.linkOpenInExplorer'), t('windows.linkCopyPath')]);
    expect(texts({ juego: false, mac: 'folder' })[0]).toBe(t('windows.linkOpenInFinder'));
    expect(copyText('C:/work/my%20plan.md')).toBe('C:\\work\\my plan.md');
    expect(copyText('file:///C:/work/a%20b.md')).toBe('C:\\work\\a b.md');
  });
});
