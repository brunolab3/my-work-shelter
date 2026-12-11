// What's left to answer on a PR of yours: the unresolved review threads others opened (a review's summary text doesn't
// count: only threads can be left open). So a review isn't dismissed or requested again with something unanswered.
// Pure: used by the server (server/prReviews.ts), the deployment board and the tests. Takes GraphQL's PullRequest node as is.

export interface ReviewLedger {
  unresolved: number;            // hilos sin resolver que abrió otro (los tuyos, notas propias, no cuentan)
  outdated: number;              // de esos, los que se quedaron atrás porque el código cambió: hay que contestarlos o resolverlos igual
}

// lo que no pide nada: un visto bueno, un agradecimiento o un emoji («LGTM», «Thanks!», «👍», «Gracias, perfecto»).
// Solo si es corto y no lleva pregunta: con eso no hay plan que hacer
const COURTESY = /^(lgtm|looks good( to me)?|lg|thanks?( a lot| you( so much)?)?|thx|ty|nice( work| job| one)?|great( work| job)?|good (work|job|catch|stuff)|well done|awesome|cool|perfect|ship ?it|approved?|ok(ay)?|done|resolved|\+1|gracias|muchas gracias|perfecto|genial|vale|bien|buen trabajo|ok gracias|todo bien|aprobado|de acuerdo)$/;
export function withoutNothingThatMake(body: string): boolean {
  const t = body.toLowerCase().replace(/@[\w-]+/g, ' ').replace(/:[a-z0-9_+-]+:/g, ' ').replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{1F3FB}-\u{1F3FF}]/gu, ' ');
  if (t.includes('?') || t.length > 80) return false;
  const parts = t.split(/[\n.,;!¡]+/).map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
  return parts.every(x => COURTESY.test(x));
}

// los bots esconden sus marcas en comentarios HTML (<!-- ci-status: … -->): fuera
export const cleanBody = (b: unknown) => String(b ?? '').replace(/<!--[\s\S]*?-->/g, '').trim();

/** A PR's ledger (GraphQL PullRequest node with reviewThreads), `author` being its author */
export function reviewLedger(n: any, author: string): ReviewLedger {
  const me = author.toLowerCase();
  const other = (a: any) => !!a?.login && String(a.login).toLowerCase() !== me;
  let unresolved = 0, outdated = 0;
  for (const h of n?.reviewThreads?.nodes ?? []) {
    if (!h || h.isResolved) continue;
    const opener = h.first?.nodes?.[0] ?? h.comments?.nodes?.[0];
    if (!other(opener?.author)) continue;
    unresolved++; if (h.isOutdated) outdated++;
  }
  return { unresolved, outdated };
}

/** Un hilo de revisión sin resolver que abrió otro: dónde, quién, su primera línea y su enlace */
export interface ReviewThread { file: string; line?: number; author: string; text: string; url: string; outdated: boolean }
/** Los hilos sin resolver de un PR (los mismos que cuenta reviewLedger), siendo `author` su autor */
export function openThreads(n: any, author: string): ReviewThread[] {
  const me = author.toLowerCase(), out: ReviewThread[] = [];
  for (const h of n?.reviewThreads?.nodes ?? []) {
    if (!h || h.isResolved) continue;
    const opener = h.first?.nodes?.[0] ?? h.comments?.nodes?.[0];
    const login = opener?.author?.login ? String(opener.author.login) : '';
    if (!login || login.toLowerCase() === me) continue;
    const text = cleanBody(opener?.body ?? h.comments?.nodes?.[0]?.body).split('\n').map((l: string) => l.trim()).find(Boolean) ?? '';
    out.push({ file: String(h.path ?? ''), line: Number(h.line) || undefined, author: login, text: text.length > 160 ? text.slice(0, 159) + '…' : text,
      url: String(opener?.url ?? h.comments?.nodes?.[0]?.url ?? n?.url ?? ''), outdated: !!h.isOutdated });
  }
  return out;
}

/** Is anything left to answer? */
export const ledgerPending = (l?: ReviewLedger) => !!l && l.unresolved > 0;
