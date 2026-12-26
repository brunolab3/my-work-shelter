// Abrir cosas del refugio en el Mac sin ejecutar nada por el camino. `open <archivo>` usa la app por defecto de su tipo,
// y para un .app, .command, .terminal, .tool, .fileloc, .webloc, .workflow o .pkg de un repo clonado (o de un adjunto)
// eso es ejecutarlo. Por eso: el editor (Cursor o VS Code) si lo hay; si no, el editor de texto del sistema (`open -t`)
// para un archivo y el Finder (`open -R`, que solo lo enseña) para una carpeta o un paquete. Y antes de nada, la ruta
// real (con los enlaces resueltos) tiene que seguir dentro de la raíz que toca.
// On Windows the same rules with its own programs, each started directly with its arguments (never through cmd.exe, so
// nothing in a path is interpreted): File Explorer for folders and to show a file (`/select,`), the default app only for
// pages, images and PDFs (their extension picks a browser or a viewer, never something that runs), and Cursor or VS Code
// (their .exe, not the .cmd shims), else Notepad, for text. Never a network path (UNC, `\\server\share`: opening it
// would reach that server) nor an alternate data stream (`a.exe:b.html`).
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { t } from '../shared/language.ts';
import type { LocalKind } from '../shared/linkOptions.ts';
import { windowsShell } from './terminals.ts';

const WINDOWS = process.platform === 'win32';
const EDITORS = [['/Applications/Cursor.app', 'Cursor'], ['/Applications/Visual Studio Code.app', 'Visual Studio Code']];
const editorOfMac = () => EDITORS.find(([path]) => existsSync(path))?.[1] ?? null;
const launch = (args: string[]) => spawn('open', args, { detached: true, stdio: 'ignore' }).unref();

// Windows: a program by its full path with its arguments; `verbatim` for explorer's «/select,"…"», which it parses itself
const windowsDir = () => process.env.SystemRoot || process.env.windir || 'C:\\Windows';
const run = (exe: string, args: string[], verbatim = false) =>
  spawn(exe, args, { detached: true, stdio: 'ignore', windowsVerbatimArguments: verbatim }).unref();
const explorer = (args: string[], verbatim = false) => run(path.join(windowsDir(), 'explorer.exe'), args, verbatim);
/** The editors of Windows, per-user install first: their .exe (the `code`/`cursor` .cmd shims would go through cmd.exe) */
export function windowsEditors(env: NodeJS.ProcessEnv = process.env): string[] {
  const local = env.LOCALAPPDATA, programs = [env.ProgramFiles, env['ProgramFiles(x86)']].filter(Boolean) as string[];
  return [
    ...(local ? [path.win32.join(local, 'Programs', 'cursor', 'Cursor.exe'), path.win32.join(local, 'Programs', 'Microsoft VS Code', 'Code.exe')] : []),
    ...programs.map(p => path.win32.join(p, 'Microsoft VS Code', 'Code.exe')),
  ];
}
const editorOfWindows = () => windowsEditors().find(p => existsSync(p)) ?? null;

/** Shows a file or folder in Finder (File Explorer on Windows), selected, without opening it */
export function revealPath(real: string) {
  // a Windows path can't hold «"», so the quotes always close where they should
  if (WINDOWS) explorer([`/select,"${real}"`], true);
  else launch(['-R', real]);
}
/** A folder, opened (Finder or File Explorer; on Windows quoted and verbatim, like revealPath: explorer.exe splits an unquoted path at its commas) */
const openFolder = (real: string) => (WINDOWS ? explorer([`"${real}"`], true) : launch([real]));
/** A page, an image or a PDF in its default app (on the Mac, images and PDFs go to Preview) */
const openDefault = (real: string, preview = false) => (WINDOWS ? explorer([`"${real}"`], true) : launch(preview ? ['-a', 'Preview', real] : [real]));
/** A text or code file (or a folder) in the editor; without one, the system's text editor */
function openEditor(real: string) {
  if (WINDOWS) { const editor = editorOfWindows(); run(editor ?? path.join(windowsDir(), 'notepad.exe'), [real]); return; }
  const editor = editorOfMac();
  launch(editor ? ['-a', editor, real] : ['-t', real]);
}
const hasEditor = () => !!(WINDOWS ? editorOfWindows() : editorOfMac());

/** Whether `a` is `root` or inside it (case-insensitive on Windows, where «C:\Work» and «c:\work» are one folder) */
export function isInside(root: string, a: string, windows = WINDOWS) {
  const P = windows ? path.win32 : path.posix;
  const [r, x] = windows ? [root.toLowerCase(), a.toLowerCase()] : [root, a];
  return x === r || x.startsWith(r.endsWith(P.sep) ? r : r + P.sep);
}
/** A real path the game may open: on Windows, never a network or device one (a link or junction could lead there) */
const safeReal = (real: string) => {
  if (WINDOWS && (!/^[A-Za-z]:\\/.test(real) || real.slice(2).includes(':'))) throw new Error(t('server.thatLinkIsNotA'));
  return real;
};
/** The real path of `p` (links resolved), refused if it is a network or device path */
export const realPath = async (p: string) => safeReal(await fs.realpath(p));

/** La ruta real de `abs`, que tiene que caer dentro de la ruta real de `raiz` */
export async function realInside(root: string, abs: string) {
  const [r, a] = await Promise.all([fs.realpath(root), fs.realpath(abs)]);
  if (!isInside(r, a)) throw new Error(t('server.thatPathIsOutsideThe'));
  return safeReal(a);
}
// paquetes: carpetas que el Finder trata como un archivo (abrirlas puede ejecutarlas)
const PACKAGE = /\.(app|bundle|framework|plugin|kext|prefpane|appex|xpc|workflow|action|saver|qlgenerator|mdimporter|pkg|mpkg|xcodeproj|xcworkspace|playground)$/i;
export const isPackage = (path: string) => !WINDOWS && PACKAGE.test(path.replace(/\/+$/, ''));

/** Un archivo o carpeta de `raiz` en el editor; sin editor, el de texto del sistema (carpetas y paquetes: en el Finder) */
export async function openInEditor(root: string, abs: string) {
  const real = await realInside(root, abs);
  const folder = (await fs.stat(real)).isDirectory();
  if (folder && (isPackage(real) || !hasEditor())) { if (WINDOWS) openFolder(real); else revealPath(real); return; }
  openEditor(real);
}

// adjuntos: imágenes y PDF en Vista Previa, texto en el editor de texto; lo demás (un .docx, un .zip, un .command…),
// enseñado en el Finder para que lo abra el Supervisor sabiendo qué es
const OF_PREVIEW = /\.(png|jpe?g|gif|webp|heic|heif|bmp|tiff?|pdf)$/i;
export const OF_TEXT = /\.(txt|md|markdown|json|jsonl|csv|tsv|log|ya?ml|toml|ini|conf|xml|html?|css|[cm]?[jt]sx?|py|rb|go|rs|java|kt|swift|c|h|cc|cpp|hpp|sh|zsh|sql|diff|patch)$/i;
export async function openAttachment(root: string, abs: string) {
  const real = await realInside(root, abs);
  if (!(await fs.stat(real)).isFile()) { revealPath(real); return; }
  if (OF_PREVIEW.test(real)) openDefault(real, true);
  else if (OF_TEXT.test(real)) { if (WINDOWS) openEditor(real); else launch(['-t', real]); }
  else revealPath(real);
}

// Un enlace a un archivo del Mac en la respuesta de un habitante («/Users/…/informe.html», «file:///…», «~/…», con o sin
// «:12» de línea): una página web en el navegador del sistema, imágenes y PDF en Vista Previa, código y texto en el
// editor y carpetas en el Finder; lo demás (un .app, un .command…) solo se enseña en el Finder, para no ejecutar nada.
// On Windows, a drive path («C:\…», «C:/…», «file:///C:/…»); a network one (UNC, file://server/…), one without a drive,
// a device path («\\?\…», «\\.\…») or an alternate data stream («a.exe:b.html») is not a link the game opens.
const OF_BROWSER = /\.(html?|svg)$/i;
export function linkPath(link: string, home: string, windows = WINDOWS): string | null {
  const P = windows ? path.win32 : path.posix;
  let r = String(link ?? '').trim();
  if (/^file:\/\//i.test(r)) {
    try { const u = new URL(r); if (u.host && u.host !== 'localhost') return null; r = decodeURIComponent(u.pathname); } catch { return null; }
    if (windows) r = r.replace(/^\/(?=[A-Za-z]:\/)/, '');
  } else { try { r = decodeURIComponent(r); } catch {} }
  r = r.replace(/[?#].*$/, '').replace(/(:\d+){1,2}$/, '');   // ?consulta, #L12 y «:12:3» de línea y columna
  if (r === '~' || r.startsWith('~/') || (windows && r.startsWith('~\\'))) r = home + r.slice(1);
  if (r.includes('\0')) return null;
  if (windows && (!/^[A-Za-z]:[\\/]/.test(r) || r.slice(2).includes(':'))) return null;
  return P.isAbsolute(r) ? P.normalize(r) : null;
}
/** The real path of a link to a file of the Mac (it has to exist) */
export async function realOfLink(link: string, home: string) {
  const path = linkPath(link, home);
  if (!path) throw new Error(t('server.thatLinkIsNotA'));
  return realPath(path).catch(() => { throw new Error(t('server.doesNotExist', { path: path })); });
}
/** Where openLocal would send it, without opening it (the options of a link, web/src/ui/linkOptions.ts) */
export async function localKind(real: string): Promise<LocalKind> {
  if ((await fs.stat(real)).isDirectory()) return isPackage(real) ? 'finder' : 'folder';
  return OF_BROWSER.test(real) ? 'web' : OF_PREVIEW.test(real) ? 'preview' : OF_TEXT.test(real) ? 'editor' : 'finder';
}
export async function openLocal(link: string, home: string) {
  const real = await realOfLink(link, home);
  const type = await localKind(real);
  if (type === 'folder') openFolder(real);
  else if (type === 'web') openDefault(real);   // la app que tengas para las páginas web: tu navegador
  else if (type === 'preview') openDefault(real, true);
  else if (type === 'editor') openEditor(real);
  else revealPath(real);
  return type;
}

/** Enseña un archivo del Mac en el Finder (seleccionado), sin abrirlo: para compartir una página (un plan, una
 *  comparación) desde allí */
export async function revealLocal(link: string, home: string) {
  revealPath(await realOfLink(link, home));
}

/** A room's folder (`real`, already checked) in Finder, a terminal or the editor. On Windows: File Explorer, a
 *  PowerShell window in it (Windows Terminal hosts it when it is the default terminal) or the editor, else File Explorer */
export function openFolderIn(app: 'finder' | 'terminal' | 'editor', real: string, windows = WINDOWS) {
  if (windows) {
    const editor = app === 'editor' ? editorOfWindows() : null;
    if (app === 'terminal') spawn(windowsShell(), ['-NoLogo', '-NoExit'], { cwd: real, detached: true, stdio: 'ignore' }).unref();
    else if (editor) run(editor, [real]);
    else explorer([`"${real}"`], true);
    return;
  }
  const args = app === 'finder' ? (isPackage(real) ? ['-R', real] : [real]) : app === 'terminal' ? ['-a', 'Terminal', real] : (existsSync('/Applications/Cursor.app') ? ['-a', 'Cursor', real] : existsSync('/Applications/Visual Studio Code.app') ? ['-a', 'Visual Studio Code', real] : ['-a', 'TextEdit', real]);
  launch(args);
}

/** Whether this computer is Windows (the link options name File Explorer instead of Finder) */
export const onWindows = () => WINDOWS;
