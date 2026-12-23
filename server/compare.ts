// La comparación de cambios para revisar antes de subir: lo que lleva una rama (y lo que aún no está en un commit)
// frente a su base, como una página HTML oscura al estilo de GitHub. La pide el habitante con la herramienta
// `compare_changes` (mcpReview) y la enlaza en su respuesta: el Supervisor la abre en la ventana «Página» del juego,
// deja notas en las líneas que quiera y le llegan a esa misma conversación (server/localPages.ts y
// server/page/notes.js). Solo lee el repo: git diff y poco más, con el entorno de git del juego.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { z } from 'zod';
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { gitEnvironment } from './gitEnv.ts';
import { DATA, ROOMS_FOLDERS } from './state.ts';
import { pageLink, compareRows, COMPARE_DAYS, type CompareRow } from '../shared/sessionPages.ts';
import { t, language } from '../shared/language.ts';
import { MCP } from './mcpServers.ts';
import { exportMarkdown } from './localPages.ts';
import { followFindings, type CompareReview, type PRRef } from '../shared/compareReview.ts';

/** Where the pages are saved: in the game's data (git-ignored), never in the compared repo. A path without spaces, so
 *  the link also works outside the game; they used to live in Application Support, which has one */
export const COMPARES_FOLDER = path.join(DATA, 'compares');
const OLD_COMPARES_FOLDER = path.join(path.dirname(ROOMS_FOLDERS), 'comparaciones');
const MAX_LINES_FILE = 4000, MAX_LINES = 30000, MAX_LINE_CHARS = 10_000;

const git = (cwd: string, args: string[]) => new Promise<string>((ok, fail) =>
  execFile('git', ['-c', 'core.quotepath=off', ...args], { cwd, env: gitEnvironment(), timeout: 30_000, maxBuffer: 64 * 1024 * 1024 }, (err, out, errOut) => (err ? fail(new Error(String(errOut || err.message).trim())) : ok(out))));
const gitOr = (cwd: string, args: string[]) => git(cwd, args).then(s => s.trim(), () => '');
/** A git command's output when it exits with one of `codes` (merge-tree: 1 when it conflicts); '' otherwise */
const gitStdout = (cwd: string, args: string[], codes: number[]) => new Promise<string>(ok =>
  execFile('git', ['-c', 'core.quotepath=off', ...args], { cwd, env: gitEnvironment(), timeout: 30_000, maxBuffer: 64 * 1024 * 1024 }, (err, out) => ok(!err || codes.includes(Number((err as { code?: unknown }).code)) ? out : '')));

/** La base con la que comparar: la pedida; si no, lo ya subido de la rama (la remota que sigue u origin/<rama>); si la
 *  rama no se ha subido nunca, la principal del remoto (o la local) */
export async function compareBase(cwd: string, requested?: string): Promise<string> {
  const exists = async (c: string) => !!c && !!(await gitOr(cwd, ['rev-parse', '--verify', '--quiet', c + '^{commit}']));
  if (requested) { if (!(await exists(requested))) throw new Error(t('tool.compare.noSuchBase', { base: requested })); return requested; }
  const branch = await gitOr(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const upstream = await gitOr(cwd, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}']);
  const remote = await gitOr(cwd, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']);
  for (const c of [upstream, `origin/${branch}`, remote, 'origin/main', 'origin/master', 'main', 'master']) if (c && c !== branch && await exists(c)) return c;
  throw new Error(t('tool.compare.noBase'));
}

/** What a branch's newest merge of the default branch (master/main brought in) leaves on the page: its changes drop
 *  out and only how its conflicts were resolved shows, with a note of what was left out. Pushed (`base` is the pushed
 *  head, or another branch it stacks on): the page starts from `base` merged with that same commit (a commit made here
 *  with both parents, not a ref), its conflicts with their markers, so the diff shows the resolutions and the new
 *  commits. Never pushed (`base` is the default branch): the merge-base already leaves them out, only the note. Nothing
 *  (`{}`) when the branch merged none of it after `base` */
export async function mergedBase(cwd: string, base: string, ref: string): Promise<{ since?: string; note?: string }> {
  const exists = async (c: string) => !!c && !!(await gitOr(cwd, ['rev-parse', '--verify', '--quiet', c + '^{commit}']));
  const isAncestor = (a: string, b: string) => git(cwd, ['merge-base', '--is-ancestor', a, b]).then(() => true, () => false);
  const remote = await gitOr(cwd, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']);
  let main = '';
  for (const c of [remote, 'origin/main', 'origin/master', 'main', 'master']) if (c && await exists(c)) { main = c; break; }
  if (!main || !(await isAncestor(base, ref))) return {};
  const pushed = main !== base;
  // the merges made on the branch itself after `base`, newest first, and the commit of the default branch they brought
  let merged = '', before = '';
  for (const l of (await gitOr(cwd, ['rev-list', '--merges', '--first-parent', '--parents', `${base}..${ref}`])).split('\n').filter(Boolean)) {
    const [, first, ...others] = l.split(' ');
    for (const p of others) if (await isAncestor(p, main) && (!pushed || !(await isAncestor(p, base)))) { merged = p; before = first; break; }
    if (merged) break;
  }
  if (!merged) return {};
  const files = (await gitOr(cwd, ['diff', '--name-only', '--no-renames', `${before}...${merged}`])).split('\n').filter(Boolean).length;
  // git merge-tree: the merged tree (with conflict markers where it conflicts, exit 1) and the conflicted files
  const [tree, ...conflicted] = (await gitStdout(cwd, ['merge-tree', '--write-tree', '--name-only', '--no-messages', pushed ? base : before, merged], [0, 1])).split('\n').filter(Boolean);
  const note = t('tool.compare.mainMerged', { main, commit: merged.slice(0, 12), conflicts: conflicted.length, files });
  if (!pushed) return tree ? { note } : {};
  const since = tree && await gitOr(cwd, ['-c', 'user.name=work-shelter', '-c', 'user.email=work-shelter@localhost', 'commit-tree', tree, '-p', base, '-p', merged, '-m', 'work-shelter: compare base']);
  if (since) return { since, note };
  const fallback = await gitOr(cwd, ['merge-base', ref, main]);
  return fallback ? { since: fallback, note: t('tool.compare.mergedConflicts', { base, main }) } : {};
}

interface Line { type: ' ' | '+' | '-' | '@'; text: string; old?: number; newer?: number }
interface FileDiff { path: string; before?: string; state: 'new' | 'deleted' | 'renamed' | 'changed'; binary: boolean; more: number; deletions: number; lines: Line[]; truncated: boolean;
  leftOut?: boolean }   // its diff left out of the page so the rest fits (fitDiff); its counts stay

/** A unified git diff, by files and lines (with their numbers on each side), fed line by line: the diff of a large
 *  merge does not fit in memory as one string, so only the lines each file keeps are held */
export function diffParser() {
  const files: FileDiff[] = []; let f: FileDiff | null = null; let old = 0, newer = 0;
  const line = (l: string) => {
    if (l.startsWith('diff --git ')) {
      const m = /^diff --git a\/(.*) b\/(.*)$/.exec(l);
      f = { path: m?.[2] ?? l.slice(11), state: 'changed', binary: false, more: 0, deletions: 0, lines: [], truncated: false }; files.push(f); return;
    }
    if (!f) return;
    if (l.startsWith('new file mode')) f.state = 'new';
    else if (l.startsWith('deleted file mode')) f.state = 'deleted';
    else if (l.startsWith('rename from ')) { f.state = 'renamed'; f.before = l.slice(12); }
    else if (l.startsWith('rename to ')) f.path = l.slice(10);
    else if (l.startsWith('Binary files ')) f.binary = true;
    else if (l.startsWith('@@')) {
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(l);
      old = Number(m?.[1] ?? 0); newer = Number(m?.[2] ?? 0);
      if (f.lines.length < MAX_LINES_FILE) f.lines.push({ type: '@', text: l.slice(0, MAX_LINE_CHARS) });
    } else if (/^[ +-]/.test(l) && !l.startsWith('+++ ') && !l.startsWith('--- ')) {
      const type = l[0] as ' ' | '+' | '-';
      if (type === '+') f.more++; else if (type === '-') f.deletions++;
      if (f.lines.length >= MAX_LINES_FILE) { f.truncated = true; if (type !== '-') newer++; if (type !== '+') old++; return; }
      if (l.length > MAX_LINE_CHARS + 1) f.truncated = true;   // a minified line: its start is enough
      f.lines.push({ type, text: l.slice(1, MAX_LINE_CHARS + 1), old: type === '+' ? undefined : old, newer: type === '-' ? undefined : newer });
      if (type !== '-') newer++; if (type !== '+') old++;
    }
  };
  return { line, files };
}
export function parseDiff(diff: string): FileDiff[] {
  const p = diffParser();
  for (const l of diff.split('\n')) p.line(l);
  return p.files;
}

// generated files and lockfiles: the first ones left out of a page that does not fit
const GENERATED = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|go\.sum|[^/]+\.lock|[^/]+\.lockb)$|\.min\.(js|css)$|\.(map|snap)$|(^|\/)(dist|build|vendor|node_modules|generated|__generated__)\//;
/** Leaves diffs out until the page's lines fit: generated files and lockfiles first, the largest first, then the
 *  largest of the rest. Their counts stay in the list. Returns how many were left out */
export function fitDiff(files: FileDiff[], max = MAX_LINES): number {
  let total = files.reduce((n, f) => n + f.lines.length, 0), out = 0;
  const order = files.filter(f => f.lines.length).sort((a, b) => Number(GENERATED.test(b.path)) - Number(GENERATED.test(a.path)) || b.lines.length - a.lines.length);
  for (const f of order) {
    if (total <= max) break;
    total -= f.lines.length; f.lines = []; f.leftOut = true; out++;
  }
  return out;
}

// syntax colors: highlight.js from the CDN (the page's CSP allows cdnjs), applied by page/highlight.js before the notes layer
const HLJS = 'https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.11.1';
const HIGHLIGHT = `<script src="${HLJS}/highlight.min.js"></script><script>${readFileSync(path.join(import.meta.dirname, 'page', 'highlight.js'), 'utf8').replace(/<\/script/gi, '<\\/script')}</script>`;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const anchor = (path: string) => 'f-' + path.replace(/[^a-zA-Z0-9]+/g, '-');
const STATE: Record<FileDiff['state'], string> = { new: 'nuevo', deleted: 'borrado', renamed: 'renombrado', changed: '' };

/** La página: resumen, índice de archivos y cada archivo con sus líneas (data-section: la nota dice de qué archivo es) */
export function compareHtml(title: string, subtitle: string, files: FileDiff[], notes: string[] = []): string {
  const more = files.reduce((n, f) => n + f.more, 0), deletions = files.reduce((n, f) => n + f.deletions, 0);
  let total = 0;
  const body = files.map(f => {
    const header = `<h2 class="fh"><a href="#${anchor(f.path)}">${esc(f.before ? `${f.before} → ${f.path}` : f.path)}</a> <span class="cuenta"><b class="mas">+${f.more}</b> <b class="menos">−${f.deletions}</b>${STATE[f.state] ? ` · ${STATE[f.state]}` : ''}</span></h2>`;
    if (f.binary) return `<section id="${anchor(f.path)}" data-section="${esc(f.path)}">${header}<p class="nota">${t('tool.compare.binary')}</p></section>`;
    if (f.leftOut) return `<section id="${anchor(f.path)}" data-section="${esc(f.path)}">${header}<p class="nota">${t('tool.compare.leftOutFile')}</p></section>`;
    const rows = (total > MAX_LINES ? [] : f.lines).map(l => {
      total++;
      if (l.type === '@') return `<tr class="hunk"><td colspan="3">${esc(l.text)}</td></tr>`;
      const c = l.type === '+' ? 'add' : l.type === '-' ? 'del' : '';
      const line = l.newer ?? l.old;
      return `<tr class="${c}" data-section="${esc(`${f.path}:${line}`)}"><td class="n">${l.old ?? ''}</td><td class="n">${l.newer ?? ''}</td><td class="c"><span class="s">${l.type === ' ' ? ' ' : l.type}</span>${esc(l.text) || ' '}</td></tr>`;
    }).join('');
    const truncation = f.truncated || total > MAX_LINES ? `<p class="nota">${t('tool.compare.truncated')}</p>` : '';
    return `<section id="${anchor(f.path)}" data-section="${esc(f.path)}">${header}<table>${rows}</table>${truncation}</section>`;
  }).join('\n');
  const index = files.map(f => `<li><a href="#${anchor(f.path)}">${esc(f.path)}</a> <b class="mas">+${f.more}</b> <b class="menos">−${f.deletions}</b>${f.leftOut ? ` <span class="nota-i">· ${t('tool.compare.leftOutMark')}</span>` : ''}</li>`).join('');
  return `<!doctype html><html lang="${language()}"><head><meta charset="utf-8"><title>${esc(title)}</title><link rel="stylesheet" href="${HLJS}/styles/github-dark.min.css"><style>
body{margin:0;background:#0d1117;color:#e6edf3;font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
main{max-width:1200px;margin:0 auto;padding:24px}
h1{font-size:22px;margin:0 0 4px}.sub{color:#8b949e;margin:0 0 16px}
.resumen{color:#8b949e;margin-bottom:12px}.mas{color:#3fb950}.menos{color:#f85149}
ul.indice{list-style:none;padding:0;margin:0 0 24px;border:1px solid #30363d;border-radius:6px}
ul.indice li{padding:4px 12px;border-top:1px solid #21262d}ul.indice li:first-child{border-top:0}
a{color:#58a6ff;text-decoration:none}
section{border:1px solid #30363d;border-radius:6px;margin-bottom:20px;overflow:hidden}
h2.fh{position:sticky;top:0;margin:0;padding:8px 12px;background:#161b22;border-bottom:1px solid #30363d;font:600 13px ui-monospace,Menlo,monospace;z-index:1}
h2.fh .cuenta{font-weight:400;color:#8b949e;margin-left:8px}
table{border-collapse:collapse;width:100%;font:12px/1.5 ui-monospace,Menlo,monospace}
td.n{width:1%;min-width:44px;padding:0 8px;text-align:right;color:#6e7681;user-select:none;vertical-align:top}
td.c{white-space:pre-wrap;word-break:break-word;padding:0 12px 0 4px}.s{display:inline-block;width:14px;color:#8b949e;user-select:none}
tr.add{background:rgba(46,160,67,.15)}tr.del{background:rgba(248,81,73,.15)}
tr.hunk td{background:rgba(56,139,253,.1);color:#8b949e;padding:2px 12px}
.nota{color:#8b949e;padding:8px 12px;margin:0}.nota-i{color:#d29922}
.aviso{border:1px solid #9e6a03;background:rgba(187,128,9,.15);border-radius:6px;padding:8px 12px;margin:0 0 12px}
</style></head><body><main>
<h1>${esc(title)}</h1><p class="sub">${esc(subtitle)}</p>
${notes.map(n => `<p class="aviso">${esc(n)}</p>`).join('')}
<p class="resumen">${t(files.length === 1 ? 'tool.compare.filesOne' : 'tool.compare.filesMany', { n: files.length })}, <b class="mas">+${more}</b> <b class="menos">−${deletions}</b>. ${t('tool.compare.howToNote')}</p>
${files.length ? `<ul class="indice">${index}</ul>` : `<p class="nota">${t('tool.compare.noChanges')}</p>`}
${body}
</main>${HIGHLIGHT}</body></html>`;
}

/** git's output, line by line as it comes and never whole: a diff has no size limit (a merge, a lockfile). `codes`: the
 *  exit codes that are not an error (git diff --no-index exits with 1 when there are differences) */
const gitLines = (cwd: string, args: string[], line: (l: string) => void, codes = [0]) => new Promise<void>((ok, fail) => {
  const p = spawn('git', ['-c', 'core.quotepath=off', ...args], { cwd, env: gitEnvironment(), timeout: 120_000 });
  let rest = '', errOut = '';
  p.stdout.setEncoding('utf8');
  p.stdout.on('data', (d: string) => { const ls = (rest + d).split('\n'); rest = ls.pop()!; for (const l of ls) line(l); });
  p.stderr.on('data', d => { if (errOut.length < 4000) errOut += d; });
  p.on('error', fail);
  p.on('close', code => { if (rest) line(rest); codes.includes(code ?? -1) ? ok() : fail(new Error(errOut.trim() || `git ${args[0]}: ${code}`)); });
});

/** Compares go once their task is finished (every worktree they cover removed, by the game's task cleanup or by
 *  hand) and, the rest, after two weeks: nobody reviews them any more. At startup and every few minutes (main.ts) */
export async function cleanCompares(days = COMPARE_DAYS, folders = [COMPARES_FOLDER, OLD_COMPARES_FOLDER], history = path.join(folders[0], 'history.jsonl')) {
  const limit = Date.now() - days * 86_400_000;
  const all = await readHistory(history), kept = all.filter(r => r.ts >= limit);
  if (kept.length < all.length) await fs.writeFile(history + '.tmp', kept.map(r => JSON.stringify(r) + '\n').join('')).then(() => fs.rename(history + '.tmp', history), () => {});
  for (const folder of folders) {   // the old folder too, which empties itself this way
    const names = await fs.readdir(folder).catch(() => [] as string[]);
    for (const n of names) if (n.endsWith('.html') || n.endsWith('.json')) {
      const f = path.join(folder, n);
      const st = await fs.stat(f).catch(() => null);
      if (st && st.mtimeMs < limit) await fs.rm(f, { force: true }).catch(() => {});
      else if (n.endsWith('.json') && await taskFinished(f)) for (const x of [f, f.replace(/\.json$/, '.html')]) await fs.rm(x, { force: true }).catch(() => {});
    }
  }
}
const taskFinished = async (sidecar: string) => {
  const parts = await fs.readFile(sidecar, 'utf8').then(j => (JSON.parse(j) as CompareSidecar).parts, () => null);
  return Array.isArray(parts) && parts.length > 0 && parts.every(p => typeof p?.worktree === 'string' && !existsSync(p.worktree));
};

/** What a repo (or worktree) carries against its base, by files, at the head looked at: its HEAD, or another branch or
 *  commit of the same repo (`head`), so a branch is compared from the main copy without opening a worktree for it */
export async function compareFiles(cwd: string, o: { base?: string; uncommitted?: boolean; head?: string } = {}) {
  const root = (await git(cwd, ['rev-parse', '--show-toplevel'])).trim();
  const other = !!o.head && o.head !== 'HEAD';
  if (other && o.uncommitted) throw new Error(t('tool.compare.uncommittedOtherHead', { head: o.head! }));
  const ref = other ? o.head! : 'HEAD';
  const head = await gitOr(root, ['rev-parse', '--verify', '--quiet', ref + '^{commit}']);
  if (other && !head) throw new Error(t('tool.compare.noSuchHead', { head: ref }));
  const base = await compareBase(root, o.base);
  const merged = o.base ? {} : await mergedBase(root, base, ref);   // a base passed explicitly is used as is
  const since = merged.since || (await gitOr(root, ['merge-base', base, ref])) || base;
  // its name: the branch's, or the commit itself (never the checkout's branch, so the pre-flight gate only takes it for that branch)
  const branch = (await gitOr(root, ['rev-parse', '--abbrev-ref', ref])) || (other ? head.slice(0, 12) : 'HEAD');
  const uncommitted = !other && o.uncommitted !== false;
  const p = diffParser();
  await gitLines(root, ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '-M', '--unified=3', since, ...(uncommitted ? [] : [head || 'HEAD']), '--'], p.line);
  // new files git does not track yet count too (otherwise what was just created would not show)
  if (uncommitted) for (const f of (await gitOr(root, ['ls-files', '--others', '--exclude-standard', '-z'])).split('\0').filter(Boolean).slice(0, 100))
    await gitLines(root, ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-index', '--', '/dev/null', f], p.line, [0, 1]).catch(() => {});
  const leftOut = fitDiff(p.files);
  const notes = [merged.note, leftOut ? t('tool.compare.leftOut', { n: leftOut }) : ''].filter((n): n is string => !!n);
  return { root, base, since: merged.since, branch, head, uncommitted, files: p.files, notes };
}

/** Lo que dice de sí una página de comparación (`<página>.json` al lado): de qué worktree, rama y commit es cada parte.
 *  Así una validación queda atada a un commit: uno nuevo la deja vieja (shared/preflight.ts) */
export interface CompareSidecar { ts: number; parts: { worktree: string; branch: string; head: string; base: string; uncommitted?: boolean;
  since?: string }[];   // the commit the diff starts from, when it is not the merge-base with `base` (mergedBase)
  review?: CompareReview;
  pr?: PRRef }   // a page of someone else's PR, reviewed in the Review room (server/prAiReview.ts)
export const sidecarOf = (file: string) => file.replace(/\.html$/, '.json');
export const readSidecar = (file: string): Promise<CompareSidecar | undefined> =>
  fs.readFile(sidecarOf(file), 'utf8').then(j => { const x = JSON.parse(j); return Array.isArray(x?.parts) ? x as CompareSidecar : undefined; }, () => undefined);
export async function writeSidecar(file: string, sidecar: CompareSidecar) {
  const tmp = sidecarOf(file) + '.tmp';
  await fs.writeFile(tmp, JSON.stringify(sidecar));
  await fs.rename(tmp, sidecarOf(file));
}
async function writePage(file: string, html: string, sidecar: CompareSidecar) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, html);
  await writeSidecar(file, sidecar);
}
/** The page's AI review, kept when the page is made again for the same worktree: its findings move along to the new
 *  commit (outdated where their own line changed). Reviews read commits only, so uncommitted changes don't move them */
async function keptReview(file: string, root: string, head: string): Promise<CompareReview | undefined> {
  const prev = await readSidecar(file);
  const r = prev?.review;
  if (!r || prev.parts[0]?.worktree !== path.resolve(root)) return undefined;
  if (!head || r.anchor === head || !r.findings.length) return r;
  const diff = await git(root, ['diff', '--no-color', '--no-ext-diff', '-U0', '-M', r.anchor, head, '--']).catch(() => null);
  return diff === null ? { ...r, findings: r.findings.map(f => ({ ...f, outdated: true })), anchor: head } : { ...r, findings: followFindings(r.findings, diff), anchor: head };
}
const pageName = (s: string) => s.replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 100) + '.html';

/** Genera la página de un repo y devuelve dónde ha quedado */
export async function buildCompare(cwd: string, o: { base?: string; uncommitted?: boolean; head?: string; title?: string; name?: string; pr?: PRRef } = {}, folder = COMPARES_FOLDER) {
  const { root, base, since, branch, head, uncommitted, files, notes } = await compareFiles(cwd, o);
  const repo = path.basename(root);
  const title = o.title?.trim() || `${repo} · ${branch}`;
  const subtitle = t('tool.compare.subtitle', { branch: branch, base }) + (uncommitted ? t('tool.compare.withUncommitted') : '');
  const file = path.join(folder, pageName(o.name ?? `${repo}-${branch}`));
  const review = await keptReview(file, root, head);
  await writePage(file, compareHtml(title, subtitle, files, notes), { ts: Date.now(), parts: [{ worktree: path.resolve(root), branch, head, base, ...uncommitted ? { uncommitted } : {}, ...since ? { since } : {} }], ...review ? { review } : {}, ...o.pr ? { pr: o.pr } : {} });
  return { file, root, base, branch, head, notes, files: files.length, more: files.reduce((n, f) => n + f.more, 0), deletions: files.reduce((n, f) => n + f.deletions, 0) };
}

/** Which conversation made each compare (its Claude Code id): the intercom lists them under 📄 Pages. One line per
 *  compare, so a page made again for the same branch keeps a row per commit; trimmed with the pages (cleanCompares) */
export const COMPARE_HISTORY = path.join(COMPARES_FOLDER, 'history.jsonl');
export type CompareRecord = CompareRow & { claudeId: string };
export const readHistory = (file = COMPARE_HISTORY): Promise<CompareRecord[]> => fs.readFile(file, 'utf8').then(j => j.split('\n').flatMap(l => {
  try { const r = JSON.parse(l); return typeof r?.claudeId === 'string' && typeof r.file === 'string' && typeof r.ts === 'number' ? [r as CompareRecord] : []; } catch { return []; }
}), () => []);
export async function recordCompare(r: CompareRecord, file = COMPARE_HISTORY) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.appendFile(file, JSON.stringify(r) + '\n');
}
/** The compares of a conversation (and the one it came from, after a handoff) still worth reviewing, newest first:
 *  the last two weeks', whose page still exists and whose commit isn't on its remote branch yet */
export async function comparesOf(claudeIds: string[], file = COMPARE_HISTORY): Promise<CompareRow[]> {
  const mine = compareRows((await readHistory(file)).filter(r => claudeIds.includes(r.claudeId)), () => false);
  const pushed = new Set<string>();
  await Promise.all(mine.map(async r => {
    const on = !existsSync(r.file) || !existsSync(r.worktree)
      || await git(r.worktree, ['merge-base', '--is-ancestor', r.head, `origin/${r.branch}`]).then(() => true, () => false);
    if (on) pushed.add(r.file + '\n' + r.head);
  }));
  return compareRows(mine, r => pushed.has(r.file + '\n' + r.head)).map(({ file, branch, head, ts, worktree }) => ({ file, branch, head, ts, worktree }));
}

/** The newest compare page of a worktree or repo, made by any conversation, from the last COMPARE_DAYS and still there:
 *  the plain client's «Changes» */
export async function latestCompareOf(worktree: string, file = COMPARE_HISTORY): Promise<CompareRow | null> {
  const here = new Set([path.resolve(worktree), await fs.realpath(worktree).catch(() => path.resolve(worktree))]);
  const r = compareRows((await readHistory(file)).filter(x => here.has(x.worktree) && existsSync(x.file)), () => false)[0];
  return r ? { file: r.file, branch: r.branch, head: r.head, ts: r.ts, worktree: r.worktree } : null;
}

/** Another copy (worktree) of the same repo as the conversation: only those, never just any folder. A conversation
 *  outside any repo (a review's folder in the Review room, with one copy per PR below it) may name a copy below it */
export async function sameRepoWorktree(cwd: string, folder: string): Promise<string> {
  const real = (d: string) => fs.realpath(d).catch(() => path.resolve(d));   // /var → /private/var
  const requested = await real(path.resolve(cwd, folder));
  if (!(await gitOr(cwd, ['rev-parse', '--git-dir']))) {
    if (inside(await real(cwd), requested) && await real(await gitOr(requested, ['rev-parse', '--show-toplevel']) || '/') === requested) return requested;
    throw new Error(t('tool.compare.notAWorktree', { folder: requested }));
  }
  const list = await gitOr(cwd, ['worktree', 'list', '--porcelain']);
  const copies = await Promise.all(list.split('\n').filter(l => l.startsWith('worktree ')).map(l => real(l.slice(9))));
  if (!copies.includes(requested)) throw new Error(t('tool.compare.notAWorktree', { folder: requested }));
  return requested;
}
const inside = (dir: string, p: string) => p !== dir && p.startsWith(dir + path.sep);

/** What `compare_changes` compares: the folder asked for, or the conversation's own; outside any repo, the only copy
 *  in a subfolder of it (a review of one PR), or which ones there are */
export async function compareFolder(cwd: string, folder?: string): Promise<string> {
  if (folder) return sameRepoWorktree(cwd, folder);
  if (await gitOr(cwd, ['rev-parse', '--git-dir'])) return cwd;
  const subs = (await fs.readdir(cwd, { withFileTypes: true }).catch(() => [])).filter(d => d.isDirectory() && existsSync(path.join(cwd, d.name, '.git')));
  if (subs.length === 1) return sameRepoWorktree(cwd, subs[0].name);
  throw new Error(subs.length ? t('tool.compare.pickCopy', { copies: subs.map(d => path.join(cwd, d.name)).join(', ') }) : t('tool.compare.notARepo'));
}

/** La herramienta del habitante, en la carpeta de su conversación (la del worktree, si trabaja en uno) */
export function mcpReview(cwd: () => string, preflight?: { state(cwd: string): Promise<string>; respond(cwd: string, item: string, state: 'ok' | 'n/a' | 'pending', note?: string): Promise<string> }, claudeId?: () => string | undefined) {
  const text = (text: string) => ({ content: [{ type: 'text' as const, text }] });
  return createSdkMcpServer({
    name: MCP.review, version: '1.0.0',
    tools: [
      // el pre-flight de su parte de la tarea (server/preflight.ts): leerlo y contestar la lista «antes de subir»
      ...(preflight ? [
        tool('preflight_status', t('tool.preflight.statusDescription'), {}, async () => text(await preflight.state(cwd()).catch(e => (e as Error).message))),
        tool('preflight_answer', t('tool.preflight.answerDescription'),
          { item: z.string(), status: z.enum(['ok', 'n/a', 'pending']), note: z.string().optional() },
          async a => text(await preflight.respond(cwd(), a.item, a.status === 'pending' ? 'pending' : a.status, a.note).catch(e => (e as Error).message))),
      ] : []),
      // «Export HTML» of a Markdown page, for a dweller asked for an .html to send (so it doesn't write a converter of its own)
      tool('export_page_html', t('tool.exportHtml.description'), { path: z.string().describe(t('tool.exportHtml.paramPath')) },
        async a => {
          const p = /^(file:|~)/i.test(a.path.trim()) ? a.path : path.resolve(cwd(), a.path.trim());
          return exportMarkdown(p, os.homedir(), async () => {}).then(out => text(pageLink(out)), e => ({ ...text(t('tool.exportHtml.failed', { error: (e as Error).message })), isError: true }));
        }),
      tool('compare_changes', t('tool.compare.description'),
        { base: z.string().optional().describe(t('tool.compare.paramBase')), uncommitted: z.boolean().optional().describe(t('tool.compare.paramUncommitted')),
          head: z.string().optional().describe(t('tool.compare.paramHead')), title: z.string().optional(),
          folder: z.string().optional().describe(t('tool.compare.paramFolder')) },
        async ({ folder, base, uncommitted, head, title }) => {
          try {
            const where = await compareFolder(cwd(), folder);
            const r = await buildCompare(where, { base, uncommitted, head, title });
            const id = claudeId?.();
            if (id && r.head) await recordCompare({ claudeId: id, ts: Date.now(), file: r.file, branch: r.branch, head: r.head, worktree: path.resolve(r.root) }).catch(() => {});
            return { content: [{ type: 'text', text: [t('tool.compare.ready', { link: pageLink(r.file), branch: r.branch, base: r.base, n: r.files, more: r.more, less: r.deletions }), ...r.notes].join('\n') }] };
          } catch (e) { return { content: [{ type: 'text', text: t('tool.compare.failed', { error: (e as Error).message }) }], isError: true }; }
        }),
    ],
  });
}
