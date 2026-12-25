// Las páginas de una conversación: los planes e informes (HTML o Markdown del Mac) que ha enlazado el habitante y, en
// una tarea, los de sus carpetas (TASK_LAYOUT). El intercomunicador las lista (web/src/ui/intercom/actions.tsx) para saber cuáles quedan
// por revisar: una página está contestada cuando el Supervisor le ha mandado notas o la ha validado después de la
// última vez que se enlazó o cambió (si el habitante la vuelve a enlazar o la reescribe, queda otra vez por revisar).
// Puro: lo usan el cliente y las pruebas.

/** Lo que el Supervisor ha hecho con una página: mandarle notas, validarla sin notas o quitarla de la lista (vuelve si
 *  se enlaza otra vez) */
export interface PageAnswer { state: 'notes' | 'validated' | 'quitada'; ts: number }
export interface SessionPage { path: string; name: string; ts: number; answer?: PageAnswer }

const OF_PAGE = /\.(html?|md|markdown)$/i;
/** Images the game shows itself (thumbnails in replies, the «Página» window): the ones Chromium draws. HEIC, TIFF and
 *  PDF still open in Preview (server/open.ts) */
export const IMAGE_FILE = /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i;
// [texto](/Users/…), [texto](<…con espacios…>), [texto](file:///…) y la ruta suelta (sin espacios)
const SEG = `[^\\s/<>()[\\]"'\`»]+`;
// también las carpetas temporales del Mac (/tmp, /private/tmp, /var/folders): ahí deja Claude Code sus páginas a veces
// and a Windows drive path (windowsLinks, below, has already given it forward slashes)
const START = '(?:\\/Users\\/|~\\/|file:\\/\\/\\/|\\/(?:private\\/)?tmp\\/|\\/(?:private\\/)?var\\/folders\\/|[A-Za-z]:\\/)';
// [texto](<ruta>) · [texto](ruta, también con espacios si es una página) · una página suelta en una carpeta con espacios
// (como «Application Support») · cualquier otra ruta suelta
const LINK = new RegExp([
  `\\]\\(\\s*<(${START}[^>\\n]+)>\\s*\\)`,
  `\\]\\(\\s*(${START}[^)\\n]+?)\\s*\\)`,
  `(?<=^|[\\s(*_\`«"'])(${START}(?:${SEG}(?: ${SEG})*\\/)*${SEG}\\.(?:html?|md|markdown)(?![\\w-]))`,
  `(?<=^|[\\s(*_\`«"'])(${START}${SEG})`,
].join('|'), 'g');

/** A Windows drive path: «C:\…» or «C:/…» */
export const DRIVE_PATH = /^[A-Za-z]:[\\/]/;
/** A drive path with forward slashes («C:/work/plan.md»), the form its links carry; any other path as it is */
export const slashPath = (p: string) => (DRIVE_PATH.test(p) ? p.replace(/\\/g, '/') : p);

/** The path of a link as the server reads it (without file:// and %20; a drive path with forward slashes) */
export function normalizePath(link: string): string {
  let r = link.trim().replace(/[.,;:!?]+$/, '');
  if (/^file:\/\//i.test(r)) r = r.replace(/^file:\/\//i, '').replace(/^\/(?=[A-Za-z]:[\\/])/, '');
  try { r = decodeURI(r); } catch {}
  return slashPath(r).replace(/#.*$/, '').replace(/\/{2,}/g, '/');
}

// Windows paths in a reply («C:\work\plans\a.md», «C:/…», «file:///C:/…»): Markdown reads a backslash before punctuation
// as an escape («\.claude» becomes «.claude») and doesn't link a loose path, so before parsing they become links with
// forward slashes in `<…>` («[C:\…\a.md](<C:/…/a.md>)»): as a link's (or an image's) target, loose (spaces only in a
// page's folders, as on the Mac) or alone in inline code. Never inside a code block. A network path («\\server\share»)
// never matches: opening it would reach that server.
const WSEG = String.raw`[^\s\\/<>()[\]"'\x60|*?»]+`;
const WIN_PAGE = String.raw`[A-Za-z]:[\\/](?:${WSEG}(?: ${WSEG})*[\\/])*${WSEG}\.(?:html?|md|markdown)(?![\w-])`;
const WIN_ANY = String.raw`[A-Za-z]:[\\/][^\s<>()[\]"'\x60|*?»]*`;
const WIN_LOOSE = new RegExp(String.raw`(?<=^|[\s(*_«"'])(?:${WIN_PAGE}|${WIN_ANY})(?![^\[\]\n]*\]\()`, 'g');
const WIN_TARGET = /\]\(\s*(?:<((?:file:\/\/\/)?[A-Za-z]:[\\/][^>\n]*)>|((?:file:\/\/\/)?[A-Za-z]:[\\/][^)\n]*?))\s*\)/gi;
const WIN_CODE = new RegExp(String.raw`^\x60(${WIN_ANY})\x60$`);
// a link's text that is itself a Windows path, before a Windows target: its backslashes kept too
const WIN_TEXT = /\[([A-Za-z]:\\[^[\]\n]*)\](?=\(\s*<?(?:file:\/\/\/)?[A-Za-z]:[\\/])/g;
// what Markdown would read as an escape or formatting in a link's text
const mdText = (s: string) => s.replace(/[\\`*_[\]]/g, '\\$&');

/** The text with its Windows paths as links Markdown keeps whole */
export function windowsLinks(text: string): string {
  if (!text || !/[A-Za-z]:[\\/]/.test(text)) return text ?? '';
  return text.split(/(^```[\s\S]*?^```)/m).map((chunk, i) => i % 2 ? chunk : chunk.split(/(\x60[^\x60\n]+\x60)/).map((x, j, l) => {
    if (j % 2) { const m = WIN_CODE.exec(x); return m && !l[j - 1].endsWith('[') ? `[${x}](<${slashPath(m[1])}>)` : x; }
    return x.replace(WIN_TEXT, (_, path) => `[${path.replace(/\\/g, '\\\\')}]`).replace(WIN_TARGET, (_, angled, plain) => `](<${slashPath(String(angled ?? plain).trim().replace(/^file:\/\/\//i, ''))}>)`)
      .replace(WIN_LOOSE, m => {
        const path = m.replace(/[.,;:!?]+$/, '');
        return `[${mdText(path)}](<${slashPath(path)}>)${m.slice(path.length)}`;
      });
  }).join('')).join('');
}

/** Las páginas (HTML o Markdown) que enlaza un texto, sin repetir */
export function pagesInText(text: string): string[] {
  const out: string[] = [];
  for (const m of windowsLinks(text ?? '').matchAll(LINK)) {
    const r = normalizePath(m[1] ?? m[2] ?? m[3] ?? m[4] ?? '');
    if (OF_PAGE.test(r) && !out.includes(r)) out.push(r);
  }
  return out;
}

// A relative path («tmp/report.md», `docs/plan.html`, ![](tmp/shots/a.png)): Claude Code often writes them relative to
// the folder it works in. With that folder, they become links to their full path, so they open (a page, an image, a
// text file) and thumbnail like an absolute one, and pages show up in the conversation's pages. Loose and in inline code,
// only pages and images; as a link's target, any file (keeping its #anchor). Never inside a code block, nor a path that
// climbs out of the folder with «..»; if the file doesn't exist, the server says so (server/open.ts).
const REL = String.raw`(?:\.\/)?(?:[\w@][\w@.-]*\/)*[\w@][\w@.-]*\.(?:html?|md|markdown|png|jpe?g|gif|webp|avif|bmp|svg)`;
const END = String.raw`(?![\w/-]|\.\w)`;
const BARE = new RegExp(String.raw`(?<=^|[\s«"'*_])(${REL})${END}(?![^\[\]\n]*\]\()`, 'g');
const TARGET = /\]\(\s*(?:<([^>\n]+)>|([^\s()<>]+))\s*\)/g;
const CODE = new RegExp(String.raw`^\x60(${REL})\x60$`);
// lo que ya es una ruta completa o una web (suelta o como destino de un enlace) no se toca: dentro, «_plan.md» de
// «/…/ABC-1_plan.md» parecería una página relativa
const ABSOLUTE = /(\]\(\s*<(?:\/|~\/|[a-z]+:)[^>\n]*>\s*\)|\]\(\s*(?:\/|~\/|[a-z]+:)[^)\n]*\)|(?<![\w.@-])(?:\/|~\/|[a-z]+:\/\/|[a-z]:[\\/])[^\s)>\]]*)/gi;

/** Whether a link's target is a path relative to the conversation's folder that stays inside it: no scheme, not
 *  absolute, home or an anchor, and no «..» (also escaped as %2e%2e) */
export function isRelativeInside(target: string): boolean {
  const r = target.trim();
  if (!r || /^(?:[a-z][a-z\d+.-]*:|[/~#?\\])/i.test(r)) return false;
  let d = r; try { d = decodeURIComponent(r); } catch {}
  return ![r, d].some(x => /(^|[/\\])\.\.([/\\#?]|$)/.test(x) || x.includes('\0'));
}

/** The text with its relative paths linked to their path in `base` (the conversation's folder) */
export function relativeLinks(text: string, base?: string): string {
  if (!text || !base) return text ?? '';
  // a Windows folder: forward slashes, also in a target written with backslashes («plans\a.md»)
  const win = DRIVE_PATH.test(base);
  const abs = (rel: string) => `${slashPath(base).replace(/\/+$/, '')}/${(win ? rel.replace(/\\/g, '/') : rel).trim().replace(/^(\.\/)+/, '')}`;
  // fuera de los bloques de código; dentro de cada trozo, el código en línea por un lado y el texto por otro
  return text.split(/(^```[\s\S]*?^```)/m).map((chunk, i) => i % 2 ? chunk : chunk.split(/(\x60[^\x60\n]+\x60)/).map((x, j, l) => {
    if (j % 2) { const m = CODE.exec(x); return m && !l[j - 1].endsWith('[') ? `[${x}](<${abs(m[1])}>)` : x; }
    const inside = (y: string) => { const r = [...y.matchAll(ABSOLUTE)].map(m => [m.index!, m.index! + m[0].length]); return (i: number) => r.some(([a, b]) => i >= a && i < b); };
    const d1 = inside(x), y = x.replace(TARGET, (m, angled, plain, i) => d1(i) || !isRelativeInside(angled ?? plain) ? m : `](<${abs(angled ?? plain)}>)`);
    const d2 = inside(y);
    return y.replace(BARE, (m, rel, i) => d2(i) ? m : `[${rel}](<${abs(rel)}>)`);
  }).join('')).join('');
}

/** Si dos rutas son la misma página: la del enlace puede ir con ~ y la del servidor es la real (/private/tmp por /tmp) */
export function samePage(a: string, b: string): boolean {
  // a Windows path's case doesn't matter
  const n = (x: string) => { const r = normalizePath(x).replace(/^\/private(?=\/(tmp|var)\/)/, ''); return DRIVE_PATH.test(r) ? r.toLowerCase() : r; };
  const x = n(a), y = n(b);
  if (x === y) return true;
  const home = (r: string, other: string) => r.startsWith('~/') && /^\/Users\/[^/]+\//.test(other) && other.replace(/^\/Users\/[^/]+/, '~') === r;
  return home(x, y) || home(y, x);
}

/** Si una entrada cuenta para las páginas de la conversación: lo que escribe el habitante, sus preguntas (la respuesta
 *  las lleva; «¿la subo? La comparación está en …») y lo que le llega de otra sala (el plan o los documentos que
 *  acompañan a un encargo, server/roomNotices.ts: empieza por 📨) */
export const linksPages = (e: { type: string; text: string; question?: boolean }) => e.type === 'asistente' || (e.type === 'usuario' && (!!e.question || e.text.startsWith('📨')));

/** Una pregunta del habitante aún sin contestar, como entrada para las páginas: lo que enlaza sale ya en la lista, que
 *  es cuando hace falta (la comparación que pide aprobar) */
export const questionInput = (questions: { question: string; options?: { label: string; description?: string }[] }[], ts: number) =>
  ({ id: 'question', type: 'asistente' as const, ts, text: questions.map(q => [q.question, ...(q.options ?? []).map(o => o.description ?? '')].join('\n')).join('\n\n') });

/** A compare (the game's in its `compares` folder, or a dweller's own `compare-*.html`): reached through the compare
 *  flow and the push gate, never listed in 📄 */
export const isCompare = (path: string) => /\/(compares|comparaciones)\/[^/]+$/.test(path) || /^compare[-_][^/]*\.html?$/i.test(path.split('/').pop() ?? '');

/** One compare a conversation made with `compare_changes` (server/compare.ts): its page, branch and commit, and when */
export interface CompareRow { file: string; branch: string; head: string; ts: number; worktree: string }
/** Compares live two weeks (cleanCompares) */
export const COMPARE_DAYS = 14;
/** The compares listed under 📄 Pages, newest first: one row per compare (each commit's is a step on the last one, not
 *  a replacement), from the last COMPARE_DAYS, without those whose commit is already on its remote branch (`pushed`).
 *  Leaving one out only hides it: its page stays until the cleanup */
export const compareRows = <R extends CompareRow>(l: R[], pushed: (r: R) => boolean, now = Date.now()): R[] =>
  l.filter(r => r.ts >= now - COMPARE_DAYS * 86_400_000 && !pushed(r)).sort((a, b) => b.ts - a.ts);

/** Las páginas de una conversación (lo que ha escrito el habitante o le ha llegado de otra sala) y, en una tarea, las
 *  de sus carpetas (`found`: ruta → cuándo se cambió, server/taskPages.ts), la más reciente primero, con lo que se ha
 *  hecho con cada una. Sin comparaciones */
export function sessionPages(entries: { type: string; text: string; ts: number; question?: boolean }[], answers: Record<string, PageAnswer>, base?: string, found: Record<string, number> = {}): SessionPage[] {
  const last = new Map<string, number>();
  for (const e of entries) if (linksPages(e)) for (const r of pagesInText(relativeLinks(e.text, base))) last.set(r, Math.max(last.get(r) ?? 0, e.ts));
  for (const [r, ts] of Object.entries(found)) {
    const linked = [...last.keys()].find(k => samePage(k, r));
    last.set(linked ?? r, Math.max(last.get(linked ?? r) ?? 0, ts));
  }
  return [...last].filter(([path]) => !isCompare(path)).map(([path, ts]) => {
    const key = Object.keys(answers).find(k => samePage(k, path));
    const r = key ? answers[key] : undefined;
    return { path, name: path.split('/').pop() || path, ts, ...(r && r.ts >= ts ? { answer: r } : {}) };
  }).filter(p => p.answer?.state !== 'quitada').sort((a, b) => b.ts - a.ts);
}

/** A handoff (server/handoff.ts): the old conversation's answers carried into the new one's (`into`). An answer the
 *  new one already gave to that page stays when it is as recent; `into` itself when nothing changes */
export function carryAnswers(from: Record<string, PageAnswer> | undefined, into: Record<string, PageAnswer> | undefined): Record<string, PageAnswer> {
  const out = { ...into };
  let changed = false;
  for (const [path, r] of Object.entries(from ?? {})) {
    const key = Object.keys(out).find(k => samePage(k, path));
    if (key && out[key].ts >= r.ts) continue;
    if (key) delete out[key];
    out[path] = r; changed = true;
  }
  return changed ? out : into ?? {};
}

/** Las que se listan: las que siguen en el Mac (`existen`: las rutas que el servidor ha encontrado; sin saberlo aún,
 *  todas), las ya contestadas solo si se enlazaron en las dos últimas semanas y las pendientes durante el mes que se
 *  recuerdan las respuestas (Browsers.tsx). Las de un worktree ya quitado desaparecen solas */
export const PAGES_DAYS = 14;
export const PENDING_PAGES_DAYS = 30;
export const livePages = (l: SessionPage[], existing: Set<string> | null, now = Date.now()) =>
  l.filter(p => p.ts >= now - (p.answer ? PAGES_DAYS : PENDING_PAGES_DAYS) * 86_400_000 && (!existing || existing.has(p.path)));

/** Las que quedan por revisar */
export const pendingPages = (l: SessionPage[]) => l.filter(p => !p.answer);

/** Un enlace Markdown a una ruta que siempre se lee entero (con espacios, como «Application Support») */
export const pageLink = (path: string, text = path.split(/[\\/]/).pop() || path) => { const p = slashPath(path); return `[${text.replace(/[[\]]/g, '')}](${/[\s()<>]/.test(p) ? `<${p}>` : p})`; };

/** Where a task's dwellers write each kind of output, inside the task worktree (`tmp/` is git-ignored and goes with the
 *  worktree). 📄 lists `plans` and `reports` (and pages loose in `tmp/`); the rest never. A repo that tracks its own
 *  `plans/` keeps its plans there (`plans/<KEY>…`), and a room with a plans folder keeps plans and reports in
 *  `<folder>/<KEY>/` (archived ones in `<folder>/archivo/<KEY>/`). Compares are the game's (`.data/compares`). The map
 *  and its reasons: docs/map.md */
export const TASK_LAYOUT = { plans: 'tmp/plans', reports: 'tmp/reports', shots: 'tmp/shots', logs: 'tmp/logs', scratch: 'tmp/scratch' } as const;

/** The answers shared by every conversation of a task (and its hologram), next to each conversation's own */
export const taskAnswersKey = (key: string) => `task:${key}`;
