// The ways to open a link of a reply (web/src/ui/linkOptions.ts draws them): the first one is the default, which a
// click runs directly (a right click shows them all). Inside the game first whenever it can be seen there.
import { t } from './language.ts';
import { DRIVE_PATH, slashPath } from './sessionPages.ts';

export type LinkAction = 'juego' | 'browser' | 'mac' | 'finder' | 'copy' | 'room';
export interface LinkOption { action: LinkAction; text: string }
// where the server would open a file of the Mac (server/open.ts, localKind)
export type LocalKind = 'folder' | 'web' | 'preview' | 'editor' | 'finder';

/** A web link: inside (its site's browser, the «Web» window or, for a page another program serves on this Mac, the
 *  «Página» one) when it can, the system browser (or mail), its repo's room for a GitHub one (going to it, or «Open
 *  room» when it has none: shared/openRoom.ts) and copying it */
export function webLinkOptions(href: string, o: { inside: boolean; spot?: string; github?: { repo: string; room?: string } }): LinkOption[] {
  const email = /^mailto:/i.test(href);
  return [
    ...(o.inside && !email ? [{ action: 'juego' as const, text: o.spot ? t('windows.linkOpenInSpot', { name: o.spot }) : t('windows.linkOpenInGame') }] : []),
    { action: 'browser', text: email ? t('windows.linkOpenInMail') : t('windows.linkOpenInBrowser') },
    ...(o.github ? [{ action: 'room' as const, text: o.github.room ? t('windows.linkGoToRoom', { room: o.github.room }) : t('windows.linkOpenRoom', { repo: o.github.repo }) }] : []),
    { action: 'copy', text: email ? t('windows.linkCopyAddress') : t('windows.linkCopy') },
  ];
}

const ON_MAC: Record<LocalKind, string | null> = {
  folder: 'windows.linkOpenInFinder', web: 'windows.linkOpenWithDefaultApp', preview: 'windows.linkOpenInPreview', editor: 'windows.linkOpenInEditor', finder: null,
};
// on Windows (server/open.ts): File Explorer, and images and PDFs in their default app (there is no Preview)
const ON_WINDOWS: Record<LocalKind, string | null> = { ...ON_MAC, folder: 'windows.linkOpenInExplorer', preview: 'windows.linkOpenWithDefaultApp' };
/** What `link.kind` answers (server/localPages.ts): inside the game or not, where the computer opens it, and whether
 *  that computer is Windows */
export interface FileKind { juego: boolean; mac: LocalKind; windows?: boolean }
/** A file of this computer (null: it isn't there): in the game (a page, an image or text), where the computer opens it
 *  without running anything, revealed in Finder (or File Explorer) and copying its path */
export function fileLinkOptions(type: FileKind | null): LinkOption[] {
  const onMac = type && (type.windows ? ON_WINDOWS : ON_MAC)[type.mac];
  return [
    ...(type?.juego ? [{ action: 'juego' as const, text: t('windows.linkOpenInGame') }] : []),
    ...(onMac ? [{ action: 'mac' as const, text: t(onMac) }] : []),
    ...(type && type.mac !== 'folder' ? [{ action: 'finder' as const, text: t(type.windows ? 'windows.linkShowInExplorer' : 'windows.linkRevealInFinder') }] : []),
    { action: 'copy', text: t('windows.linkCopyPath') },
  ];
}

/** What «copy» puts in the clipboard: the address of a mail link, the path of a file:// one, a Windows path with its
 *  backslashes, the rest as written */
export function copyText(href: string): string {
  if (/^mailto:/i.test(href)) return decodeURIComponent(href.slice(7).split('?')[0]);
  let path = href;
  if (/^file:\/\//i.test(href)) { try { path = decodeURIComponent(new URL(href).pathname).replace(/^\/(?=[A-Za-z]:\/)/, ''); } catch {} }
  if (DRIVE_PATH.test(path)) { let p = path; try { p = decodeURI(path); } catch {} return p.replace(/\//g, '\\'); }
  return path;
}

// files of the Mac a page may link: the same places a reply's links may point at (shared/sessionPages.ts); on Windows, a
// drive path (never a network one, «\\server\share» or file://server/…)
const LOCAL = /^(?:\/Users\/|~\/|\/(?:private\/)?tmp\/|\/(?:private\/)?var\/folders\/|[A-Za-z]:\/)/;
/** What a link of a page of the Mac (at `pagina`) points at, from its raw href: a file of the Mac (a relative one, next
 *  to the page), a web or mail address, or nothing the game opens (null) */
export function pageLinkTarget(link: unknown, page: string): { path: string } | { href: string } | null {
  const href = typeof link === 'string' ? link.trim() : '';
  if (!href || href.startsWith('#')) return null;
  if (href.startsWith('~/')) return { path: href.split(/[?#]/)[0] };
  if (DRIVE_PATH.test(href)) return { path: slashPath(href.split(/[?#]/)[0]) };
  // a page of Windows («C:\…\plan.md»): file:///C:/…/plan.md, so a relative link resolves next to it
  const base = DRIVE_PATH.test(page) ? 'file:///' + encodeURI(slashPath(page)) : 'file://' + encodeURI(page);
  let u: URL; try { u = new URL(href, new URL(base)); } catch { return null; }
  if (/^(https?|mailto):$/.test(u.protocol)) return { href: u.href };
  if (u.protocol !== 'file:' || u.host) return null;
  const path = decodeURIComponent(u.pathname).replace(/^\/(?=[A-Za-z]:\/)/, '');
  return LOCAL.test(path) ? { path } : null;
}
