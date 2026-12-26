// Páginas HTML del Mac dentro del juego: un enlace a «/Users/…/plan.html» en la respuesta de un habitante (un plan, un
// informe, una comparación) se ve en una ventana del refugio, no en la app que el Mac tenga para los .html (que puede ser
// un editor). El servidor la sirve en /pagina/<llave>/<archivo>: la llave es aleatoria y vale solo para la carpeta de esa
// página (sus imágenes y estilos relativos), sin salir de ella ni por enlaces. La página va aislada: cabecera
// `sandbox` (origen opaco: no ve el juego, su secreto ni su almacenamiento) y sin pedir datos (connect-src 'none'). Solo
// carga de fuera scripts, estilos y fuentes de los CDN públicos de siempre (CDNS): las páginas que escriben los habitantes
// traen marked, mermaid o highlight.js de ahí y sin ellos se quedan en blanco. Un .md se ve igual: el servidor lo pasa a
// HTML (con sus diagramas mermaid) en vez de abrirlo en el editor. A cada página se le añade la capa de notas del
// Supervisor (server/page/notes.js). Una imagen enlazada también se ve en el juego, pero su llave vale solo para ella
// (no para su carpeta): es lo que piden las miniaturas de las respuestas (imageThumbnail). A text or code file (.ts,
// .json, .log…, OF_TEXT in open.ts) is shown too, as a read-only page of its own: escaped, monospace, with line numbers,
// its first TEXT_CAP bytes only, and a «:12» in the link marks and scrolls to that line (#L12). Its key is for that file only.
import { randomBytes } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import os from 'node:os';
import type http from 'node:http';
import { marked } from 'marked';
import { isInside, linkPath, localKind, onWindows, openLocal, realInside, realOfLink, realPath, revealLocal, OF_TEXT } from './open.ts';
import { t } from '../shared/language.ts';
import type { FileKind } from '../shared/linkOptions.ts';
import { IMAGE_FILE, windowsLinks } from '../shared/sessionPages.ts';

const OF_PAGE = /\.(html?|md|markdown)$/i;
const OF_MARKDOWN = /\.(md|markdown)$/i;
// text and code shown as a read-only page: what the Mac would open in the editor that isn't already a page
const isText = (real: string) => OF_TEXT.test(real) && !OF_PAGE.test(real);
export const TEXT_CAP = 512 * 1024;
const CDNS = 'https://cdn.jsdelivr.net https://unpkg.com https://cdnjs.cloudflare.com';
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.avif': 'image/avif', '.bmp': 'image/bmp', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
};
export const PAGE_CSP = `sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox; default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' ${CDNS}; style-src 'self' 'unsafe-inline' ${CDNS}; img-src 'self' data: blob:; font-src 'self' data: ${CDNS}; media-src 'self' data: blob:; connect-src 'none'; form-action 'none'; frame-ancestors 'self'`;

// key → the page's folder, or a single image or text file (the latest; forgotten when the server restarts)
const keys = new Map<string, { folder: string; file?: string; text?: boolean }>();
const MAX_KEYS = 300;

export interface LocalPage { url: string; title: string; path: string; review?: boolean }   // review: a compare or PR review page (the review side page)

// la capa de notas, al final de la página (se lee una vez; «</script» no puede salir dentro)
const NOTES_LAYER = `<script>${readFileSync(path.join(import.meta.dirname, 'page', 'notes.js'), 'utf8').replace(/<\/script/gi, '<\\/script')}</script>`;
export const withNotes = (html: string) => (/<\/body>/i.test(html) ? html.replace(/<\/body>(?![\s\S]*<\/body>)/i, () => `${NOTES_LAYER}</body>`) : html + NOTES_LAYER);

// a .md as a page: dark, its ```mermaid blocks drawn and the code blocks with a language highlighted (highlight.js). Its
// images: one in its folder (or below) loads with the page's key; any other image of the Mac (../, /Users/…, file://,
// ~/) gets a key for that image only; a remote one is not loaded (it would tell its server the page was opened): it
// becomes a link that opens it in the browser. Exported (`inline`), the local ones go inside the .html and the remote
// ones stay images, so the file opens the same anywhere.
const MERMAID = 'https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.min.js';
const HLJS = 'https://cdn.jsdelivr.net/npm/@highlightjs/cdn-assets@11';
const MONO = "Menlo,ui-monospace,SFMono-Regular,Consolas,'DejaVu Sans Mono',monospace";   // Menlo first: it has every box-drawing glyph (├── └─ │)
const MD_STYLE = `body{background:#0d1117;color:#e6edf3;font:15px/1.6 -apple-system,sans-serif;margin:0 auto;max-width:980px;padding:24px 40px}a{color:#58a6ff}h1,h2{border-bottom:1px solid #30363d;padding-bottom:.3em}table{border-collapse:collapse;margin:12px 0}td,th{border:1px solid #30363d;padding:6px 10px;vertical-align:top}th{background:#161b22}code{background:#161b22;padding:2px 5px;border-radius:4px;font-size:13px;font-family:${MONO}}pre{background:#161b22;padding:12px 14px;border-radius:6px;overflow-x:auto;white-space:pre;tab-size:4;line-height:1.35}pre code,body pre code.hljs{padding:0;background:none;white-space:inherit;display:block}pre.mermaid{text-align:center;line-height:normal}blockquote{color:#8b949e;border-left:3px solid #30363d;margin:0;padding-left:12px}img{max-width:100%}a.remote-img{display:inline-block;border:1px dashed #30363d;border-radius:6px;padding:6px 10px;color:#8b949e;text-decoration:none;font-size:13px}`;
const escapeHtml = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const unescapeHtml = (s: string) => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[e as string]!);
const INLINE_CAP = 8 * 1024 * 1024;   // an exported image bigger than this stays a file:// link
export interface MarkdownImages { folder: string; home: string; inline?: boolean }
export async function markdownPage(md: string, title: string, images?: MarkdownImages) {
  // a Windows path keeps its backslashes and becomes a link (shared/sessionPages.ts)
  let body = (marked.parse(process.platform === 'win32' ? windowsLinks(md) : md, { async: false, gfm: true }) as string)
    .replace(/<pre><code class="language-mermaid">([\s\S]*?)<\/code><\/pre>/g, (_, c) => `<pre class="mermaid">${c}</pre>`);
  if (images) body = await withImages(body, images);
  const diagrams = body.includes('<pre class="mermaid">') ? `<script src="${MERMAID}"></script><script>mermaid.initialize({startOnLoad:true,theme:'dark'})</script>` : '';
  // only blocks that name their language: guessing would colour a tree or a log at random
  const code = /<pre><code class="language-/.test(body)
    ? `<link rel="stylesheet" href="${HLJS}/styles/github-dark.min.css"><script src="${HLJS}/highlight.min.js"></script><script>document.querySelectorAll('pre code[class*="language-"]').forEach(e=>{try{hljs.highlightElement(e)}catch{}})</script>` : '';
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>${MD_STYLE}</style></head><body>${body}${diagrams}${code}</body></html>`;
}
// every <img src="…"> of the page (from ![](…) or raw HTML), pointed at what the game can serve
async function withImages(html: string, o: MarkdownImages) {
  const folder = await fs.realpath(o.folder).catch(() => o.folder);
  const tags = [...html.matchAll(/<img\b[^>]*?\ssrc="([^"]*)"[^>]*>/gi)];
  const done = await Promise.all(tags.map(async ([tag, raw]) => {
    const src = unescapeHtml(raw);
    if (/^https?:\/\//i.test(src)) return o.inline ? tag : remoteImage(tag, src);
    if (/^(data|blob):/i.test(src)) return tag;
    const absolute = /^(file:|\/|~\/|[a-z]:[\\/])/i.test(src);
    const p = absolute ? linkPath(src, o.home) : (() => { try { return path.resolve(folder, decodeURIComponent(src.replace(/[?#].*$/, ''))); } catch { return null; } })();
    const real = p && IMAGE_FILE.test(p) ? await realPath(p).catch(() => null) : null;
    const st = real && IMAGE_FILE.test(real) ? await fs.stat(real).catch(() => null) : null;
    if (!real || !st?.isFile()) return tag;   // missing: a broken image, as anywhere
    let url: string;
    if (o.inline) url = st.size <= INLINE_CAP ? `data:${TYPES[path.extname(real).toLowerCase()]};base64,${(await fs.readFile(real)).toString('base64')}` : pathToFileURL(real).href;
    else if (!absolute && real !== folder && isInside(folder, real)) return tag;   // the page's own key serves it
    else url = registerImage(real).url;
    return tag.replace(`src="${raw}"`, () => `src="${escapeHtml(url)}"`);
  }));
  let i = 0;
  return html.replace(/<img\b[^>]*?\ssrc="([^"]*)"[^>]*>/gi, () => done[i++]);
}
const remoteImage = (tag: string, src: string) => {
  const alt = unescapeHtml(/\salt="([^"]*)"/i.exec(tag)?.[1] ?? '');
  let host = src; try { host = new URL(src).host; } catch {}
  return `<a class="remote-img" href="${escapeHtml(src)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(src)}">🖼 ${escapeHtml(t('server.remoteImage', { alt: alt || path.basename(src.replace(/[?#].*$/, '')), host }))}</a>`;
};

// a text file as a page: each line a numbered <span id="L…">, the linked one highlighted (:target)
const TEXT_STYLE = 'body{background:#0d1117;color:#e6edf3;margin:0;font:12.5px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace}pre{margin:0;padding:8px 0;font:inherit;counter-reset:n}.l{display:block;padding-right:16px;white-space:pre-wrap;word-break:break-all;padding-left:5.5em;text-indent:-5.5em;counter-increment:n;scroll-margin-top:35vh}.l::before{content:counter(n);display:inline-block;width:4.5em;margin-right:1em;text-align:right;color:#6e7681;text-indent:0;user-select:none}.l:target{background:#bb800933}.l:target::before{color:#e3b341}.cap{position:sticky;top:0;background:#3d2e00;color:#e3b341;padding:6px 14px;font:13px -apple-system,sans-serif;border-bottom:1px solid #9e6a03}';
export function textPage(text: string, title: string, size: number) {
  const capped = size > TEXT_CAP;
  // a cut file ends at its last whole line (and a half character never shows)
  const shown = capped ? text.slice(0, Math.max(0, text.lastIndexOf('\n'))) : text.replace(/\n$/, '');
  const lines = shown.split('\n').map((l, i) => `<span class="l" id="L${i + 1}">${escapeHtml(l)}</span>`).join('');
  const notice = capped ? `<div class="cap">${escapeHtml(t('server.textPageCapped', { shown: kb(TEXT_CAP), size: kb(size) }))}</div>` : '';
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>${TEXT_STYLE}</style></head><body>${notice}<pre>${lines}</pre></body></html>`;
}
const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);
async function readStart(real: string, bytes: number) {
  const f = await fs.open(real, 'r');
  try { const buf = Buffer.alloc(bytes); const { bytesRead } = await f.read(buf, 0, bytes, 0); return buf.subarray(0, bytesRead).toString('utf8'); }
  finally { await f.close(); }
}

/** Registra una página del Mac para verla en el juego */
export async function registerPage(real: string): Promise<LocalPage> {
  return register(real, false);
}
/** An image of the Mac to see in the game: its key serves that file only, unless its folder already has a page's key */
const registerImage = (real: string) => register(real, true);
function register(real: string, image: boolean, text = false): LocalPage {
  const folder = path.dirname(real);
  // an image: its own key, or else its folder's; a page: its folder's; a text file: its own (its folder's serves it raw)
  const theirs = image || text ? [...keys].find(([, k]) => k.file === real && !!k.text === text) : undefined;
  let key = (theirs ?? (text ? undefined : [...keys].find(([, k]) => k.folder === folder && !k.file)))?.[0];
  if (key) { const k = keys.get(key)!; keys.delete(key); keys.set(key, k); }   // the latest used go last
  else {
    key = randomBytes(16).toString('hex'); keys.set(key, text ? { folder, file: real, text } : image ? { folder, file: real } : { folder });
    while (keys.size > MAX_KEYS) keys.delete(keys.keys().next().value!);
  }
  return { url: `/pagina/${key}/${encodeURIComponent(path.basename(real))}`, title: path.basename(real), path: real };
}

/** «Export HTML» on a Markdown page: writes <name>.html next to the .md, the same page the game serves (without the notes
 *  layer), so it opens in any browser (mermaid from the CDN), reveals it in Finder and returns its path */
export async function exportMarkdown(link: string, home: string, reveal = revealLocal): Promise<string> {
  const md = await linkedFile(link, home, OF_MARKDOWN);
  if (!md) throw new Error(t('server.notAMarkdownPage'));
  const out = md.replace(OF_MARKDOWN, '.html');
  await fs.writeFile(out, await markdownPage(await fs.readFile(md, 'utf8'), path.basename(md), { folder: path.dirname(md), home, inline: true }));
  await reveal(out, home);
  return out;
}

// the real path of a link to a file of the Mac whose name matches `tipo` (null if it isn't one)
async function linkedFile(link: string, home: string, type: RegExp) {
  const path = linkPath(link, home);
  const real = path ? await realPath(path).catch(() => null) : null;
  return real && type.test(real) && (await fs.stat(real)).isFile() ? real : null;
}

/** Un enlace a un archivo del Mac: una página HTML, un .md, una imagen o un archivo de texto o código se ve en el
 *  juego; lo demás se abre como siempre (open.ts). With `fuera`, outside the game even if it could be seen inside (the
 *  link's options). A page inside one of `reviewFolders` (compares, PR review pages) comes marked `review` */
export async function openLink(link: string, home: string, outside = false, reviewFolders: string[] = []): Promise<string | { page: LocalPage }> {
  if (outside) return openLocal(link, home);
  const page = await linkedFile(link, home, OF_PAGE);
  if (page) {
    const roots = await Promise.all(reviewFolders.map(f => fs.realpath(f).catch(() => null)));
    const review = roots.some(r => r && r !== page && isInside(r, page));
    return { page: { ...await registerPage(page), ...review ? { review } : {} } };
  }
  const image = await linkedFile(link, home, IMAGE_FILE);
  if (image) return { page: registerImage(image) };
  const text = await linkedFile(link, home, OF_TEXT);
  if (text && isText(text)) {
    const p = register(text, false, true), line = linkLine(link);
    return { page: { ...p, url: p.url + (line ? `#L${line}` : '') } };
  }
  return openLocal(link, home);
}
// the line a link points at: «:12», «:12:3» or «#L12»
const linkLine = (link: string) => Number(/(?::(\d+)(?::\d+)?|#L(\d+))$/.exec(String(link).trim())?.slice(1).find(Boolean)) || 0;

/** What a link to a file of the Mac can open in, without opening it: inside the game (a page, an image or text) and where
 *  the Mac would open it (open.ts) */
export async function linkKind(link: string, home: string): Promise<FileKind> {
  const real = await realOfLink(link, home);
  const mac = await localKind(real);
  return { juego: mac !== 'folder' && (OF_PAGE.test(real) || IMAGE_FILE.test(real) || isText(real)) && (await fs.stat(real)).isFile(), mac, ...onWindows() ? { windows: true } : {} };
}

/** The thumbnail of an image a reply links: its address in the game, or null if the link isn't an image of the Mac */
export async function imageThumbnail(link: string, home: string): Promise<string | null> {
  const image = await linkedFile(link, home, IMAGE_FILE);
  return image ? registerImage(image).url : null;
}

/** GET /pagina/<llave>/<ruta>: un archivo de la carpeta de una página registrada (false si no es de aquí) */
export async function servePage(req: http.IncomingMessage, res: http.ServerResponse, url: string): Promise<boolean> {
  const m = /^\/pagina\/([0-9a-f]{32})\/(.+)$/.exec(url);
  const key = m ? keys.get(m[1]) : undefined;
  if (!m || !key || req.method !== 'GET') return false;
  const real = await realInside(key.folder, path.join(key.folder, path.normalize('/' + m[2]))).catch(() => null);
  const st = real ? await fs.stat(real).catch(() => null) : null;
  if (!real || !st?.isFile() || (key.file && real !== key.file)) return false;
  const headers = { 'Content-Security-Policy': PAGE_CSP, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
  if (key.text) {
    const html = Buffer.from(withNotes(textPage(await readStart(real, TEXT_CAP), path.basename(real), st.size)));
    res.writeHead(200, { ...headers, 'Content-Type': TYPES['.html'], 'Content-Length': html.length }); res.end(html);
    return true;
  }
  if (OF_PAGE.test(real)) {
    const text = await fs.readFile(real, 'utf8');
    const html = Buffer.from(withNotes(OF_MARKDOWN.test(real) ? await markdownPage(text, path.basename(real), { folder: path.dirname(real), home: os.homedir() }) : text));
    res.writeHead(200, { ...headers, 'Content-Type': TYPES['.html'], 'Content-Length': html.length }); res.end(html);
    return true;
  }
  res.writeHead(200, { ...headers, 'Content-Type': TYPES[path.extname(real).toLowerCase()] || 'application/octet-stream', 'Content-Length': st.size });
  createReadStream(real).pipe(res);
  return true;
}

/** De unas páginas enlazadas, las que siguen en el Mac (las de un worktree ya quitado no): el intercomunicador solo
 *  lista esas */
export async function existingPages(paths: unknown, home: string): Promise<string[]> {
  return Object.keys(await pagesUpdated(paths, home));
}

/** Lo mismo con cuándo se cambió cada una por última vez (ruta → ms): el intercomunicador lo enseña en la lista */
export async function pagesUpdated(paths: unknown, home: string): Promise<Record<string, number>> {
  const list = Array.isArray(paths) ? paths.filter((r): r is string => typeof r === 'string').slice(0, 200) : [];
  const dates = await Promise.all(list.map(async r => { const p = linkPath(r, home); return p ? fs.stat(p).then(st => (st.isFile() ? st.mtimeMs : null), () => null) : null; }));
  return Object.fromEntries(list.flatMap((r, i) => (dates[i] === null ? [] : [[r, dates[i]!]])));
}
