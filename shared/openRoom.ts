// «Open room»: a GitHub repo the game shows (a link, a PR on the Review board, ⌘K, a notice) that has no room is cloned
// and made a room with the Main Gate's flow (web/src/ui/RoomPanels.tsx, OpenRoom; server/githubClone.ts). These are the
// pure parts: which repo a link or a typed text points at, and which room holds a repo.
import type { InfoRepo } from './protocol.ts';

// github.com/<owner>/… paths that are GitHub's own pages, not a repo's
const NOT_OWNER = new Set(['orgs', 'settings', 'notifications', 'marketplace', 'explore', 'topics', 'login', 'logout', 'sponsors', 'features', 'pulls', 'issues', 'search', 'apps', 'enterprise', 'about', 'pricing', 'new', 'codespaces', 'users', 'collections', 'trending', 'organizations', 'site', 'security', 'customer-stories', 'readme', 'team', 'dashboard', 'watching', 'stars']);
const OWNER = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/, NAME = /^[A-Za-z0-9_.-]{1,100}$/;

/** The repo (owner/name) of a github.com link, and its PR number when it is one; undefined for anything else */
export function githubLink(href: string): { repo: string; number?: number } | undefined {
  let u: URL; try { u = new URL(href); } catch { return; }
  if (!/^https?:$/.test(u.protocol) || !/^(www\.)?github\.com$/i.test(u.hostname)) return;
  const [owner, rawName, kind, n] = u.pathname.split('/').filter(Boolean);
  const name = rawName?.replace(/\.git$/i, '');
  if (!owner || !name || NOT_OWNER.has(owner.toLowerCase()) || !OWNER.test(owner) || !NAME.test(name) || name === '.' || name === '..') return;
  const number = kind === 'pull' && /^\d+$/.test(n ?? '') ? Number(n) : undefined;
  return { repo: `${owner}/${name}`, ...(number ? { number } : {}) };
}

/** What was typed in ⌘K, when it names a GitHub repo: `owner/name` or a github.com link */
export function typedRepo(text: string): string | undefined {
  const s = text.trim();
  if (/^(https?:\/\/)?(www\.)?github\.com\//i.test(s)) return githubLink(/^https?:/i.test(s) ? s : 'https://' + s)?.repo;
  const m = /^([^/\s]+)\/([^/\s]+)$/.exec(s);
  return m && OWNER.test(m[1]) && NAME.test(m[2]) && m[2] !== '.' && m[2] !== '..' ? s : undefined;
}

/** The room whose folder's origin is `repo` (case-insensitive) */
export function roomOfGitHub<R extends { id: string }>(rooms: R[], repos: Record<string, Pick<InfoRepo, 'github'>>, repo: string): R | undefined {
  const k = repo.toLowerCase();
  return rooms.find(s => repos[s.id]?.github === k);
}
