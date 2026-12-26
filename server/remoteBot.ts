// Mando a distancia: lo común a los bots del propio Supervisor (hoy, el de Slack: slackBot.ts). Lo normal es no salir del refugio: el bot solo escribe cuando un habitante pide aprobación (permiso, plan, pregunta o
// confianza) y se responde ahí mismo con sus botones. Además, a demanda, la lista de salas y conversaciones para pasarlas
// a Remote Control (la app de Claude). Nunca pasa lo que se habla: solo los rótulos (habitante, título, estado) y, para
// aprobar, la petición tal cual la ve el diálogo del juego, con los secretos tapados, los invisibles a la vista y borrada
// al responderla. Aquí, los mensajes y botones en un modelo neutro ({ text, filas }); cada bot los pinta a su manera y
// trae de vuelta el `dato` del botón pulsado. Con varios emparejados, la petición va a todos: al responderla en uno,
// la conversación cambia y los demás recogen su mensaje (`peticion`), como si se hubiera respondido en el refugio.
// Las peticiones esperan unos minutos (`delayMs`) antes de salir del refugio: si se responden ahí antes, no se mandan;
// y mientras el Supervisor esté usando el juego (`enUso`: la ventana delante y tocándola), siguen esperando.
// Once one has waited its full delay unanswered, the Overseer is away (`away`) and every request goes out at
// once, until the Overseer touches the game again.
// The chat always reads: on top, one summary message (the rooms with open conversations) that is edited in place,
// silently, when something changes, and never sent again unless it is gone; below it, the open decisions. What is
// resolved (here, in the shelter or on another remote) and those of conversations no longer there are deleted. What was
// written is saved (`Trail`): after a restart, the earlier decisions (no longer valid) are deleted and the summary updated.
// A deletion the channel refuses (too old) collapses the message into one line; one that fails on the way (network) is
// tried again until it goes, also after a restart, so a stale decision never stays in full.
// Daily clean (on by default, per channel): the first message the bot posts on a new local day is preceded by a fresh
// summary, the open decisions are posted again below it, and every message of earlier days the bot recorded is deleted
// (as far as the channel allows: `deleteWithin`), so the chat holds only today's. Nothing is posted just to start a day.
import path from 'node:path';
import { t, locale } from '../shared/language.ts';
import type { SessionSummary, PendingRequest } from '../shared/protocol.ts';
import { visible } from '../shared/visible.ts';
import { MAX_TEXT_CHARS } from '../shared/longText.ts';
import { multiAnswer } from '../shared/questions.ts';
import { recentFirst, sessionRecency } from '../shared/recent.ts';

export const PAIRING_MS = 10 * 60_000;
/** Lo que espera una petición antes de salir al móvil, y cada cuánto se vuelve a mirar si el juego sigue en uso */
export const REMOTE_DELAY_MS = 3 * 60_000;
const RECHECK_MS = 30_000;
const STATUS_MS = 4_000;     // el estado se pone al día como mucho cada tanto (se edita: no avisa)
const NOTE_MS = 2 * 60_000;  // lo que contesta un botón (Remote Control abierto…) se lee en el estado un rato
const RETRY_MS = 60_000;     // a deletion that failed on the way is tried again this often
const MAX_REQUEST = 3500;   // lo que no cabe entero en un mensaje no se aprueba desde el móvil

/** Un botón: lo que se lee y lo que vuelve al pulsarlo (≤ 64 bytes, para que quepa en cualquier canal) */
export interface Button { text: string; data: string }
export type Rows = Button[][];
/** Un mensaje en texto plano (nunca Markdown: nada puede cerrar un bloque) con sus filas de botones; `silencio`: sin
 *  notificación, donde el canal lo permite (el estado) */
export interface View { text: string; rows: Rows; silent?: boolean }
/** Lo que el bot tiene escrito en el chat (se guarda: tras un reinicio se borra o se pone al día) */
export interface Trail<R> { requests: R[]; state?: R; day?: string; posted?: Posted<R>[]; stale?: Posted<R>[] }
/** A message the bot posted and when: `posted`, today's (the local `day`); `stale`, earlier days' still to delete */
export interface Posted<R> { ref: R; at: number }
/** The local day a moment falls on (YYYY-MM-DD) */
export const localDay = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const KEEP_POSTED = 300;   // with the daily clean off, the record still keeps the latest messages

export interface RemoteDeps {
  sessions: () => SessionSummary[];
  rooms: () => { id: string; name: string }[];
  place: (s: SessionSummary) => string;
  /** pasa esas conversaciones a Remote Control (todas, sin ids) */
  aRemoteControl: (ids?: string[]) => Promise<{ sessions: number; notices: string[] }>;
  /** la respuesta a una petición, como la del diálogo del juego (nunca «siempre» desde el móvil) */
  respond: (sessionId: string, requestId: string, decision: 'si' | 'no', responses?: Record<string, string>) => void;
  onChange?: () => void;
  /** lo que espera una petición antes de mandarse (sin él, sale en el acto) */
  delayMs?: number;
  /** el Supervisor está usando el juego: las peticiones esperan */
  inUse?: () => boolean;
  /** the Overseer is away (AFK): requests go out at once. Only touching the game clears it (main.ts, presence) */
  away?: () => boolean;
  /** a request waited its full delay with the game not in use: mark the Overseer as away */
  markAway?: () => void;
}

const ICON: Record<string, string> = { starting: '🟡', working: '🟢', waiting: '⏳', finished: '✅', idle: '⚪', error: '🔴' };
export const openSessions = (l: SessionSummary[]) => l.filter(s => s.state !== 'closed').sort((a, b) => recentFirst(sessionRecency(a), sessionRecency(b)));

// lo único de cada conversación que sale hacia el móvil: habitante y título (y el worktree, si lo hay)
export const label = (s: SessionSummary, place: string) => [place, s.title?.trim() || undefined].filter(Boolean).join(' · ');
const time = (ms: number) => new Date(ms).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
const STATE: Record<string, string> = { starting: 'server.remoteStarting', working: 'server.remoteWorking', waiting: 'server.remoteWaiting', idle: 'server.remoteIdle', error: 'server.remoteStuck' };
export function stateOf(s: SessionSummary) { return s.state === 'finished' ? t('server.remoteFinishedAt', { time: time(s.updated) }) : t(STATE[s.state] ?? 'server.remoteIdle'); }

/** What goes to the phone: each room with open conversations (the rest are left out), and a Remote Control button per
 *  conversation (and one for all). At most 4000 characters and 60 conversations with a button */
export function listingView(rooms: { id: string; name: string }[], sessions: SessionSummary[], place: (s: SessionSummary) => string): View {
  const l = openSessions(sessions);
  const lines: string[] = [];
  const withButton: SessionSummary[] = [];
  const known = new Set(rooms.map(x => x.id));
  const groups = [...rooms.map(x => ({ name: x.name, sess: l.filter(s => s.roomId === x.id) })), { name: '—', sess: l.filter(s => !known.has(s.roomId)) }];
  for (const g of groups) {
    if (!g.sess.length) continue;
    lines.push(`🏠 ${g.name}`);
    for (const s of g.sess) { lines.push(`   ${ICON[s.state] ?? '⚪'} ${label(s, place(s))} — ${stateOf(s)}`); withButton.push(s); }
  }
  let text = l.length ? t('server.remoteChooseConversation') + '\n\n' + lines.join('\n') : t('server.remoteNoConversations');
  if (text.length > 4000) text = text.slice(0, 3990) + '\n…';
  const rows: Rows = withButton.slice(0, 60).map(s => [{ text: `📱 ${ICON[s.state] ?? ''} ${label(s, place(s))}`.slice(0, 60), data: `rc:${s.id}`.slice(0, 64) }]);
  if (withButton.length > 1) rows.push([{ text: t('server.remoteAllToRemoteControl', { n: withButton.length }), data: 'rc:*' }]);
  rows.push([{ text: t('server.remoteRefresh'), data: 'ls' }]);
  return { text, rows };
}

// secretos con forma conocida (tokens de GitHub, Slack, OpenAI/Anthropic, AWS, Google, JWT, bots de Telegram y claves
// privadas): solo caracteres de token, para que tapar nunca esconda código (un `$(…)` o un `;` no encajan)
const SECRETS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bxapp-[A-Za-z0-9-]{10,}\b/g,
  /\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}\b/g,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\bAIza[A-Za-z0-9_-]{35}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  /\b\d{6,12}:AA[A-Za-z0-9_-]{30,}\b/g,
];
export function hideSecrets(text: string) {
  let n = 0;
  for (const re of SECRETS) text = text.replace(re, () => { n++; return '⟦secreto oculto⟧'; });
  return { text, hidden: n };
}

/** La petición como mensaje: texto plano, invisibles a la vista, secretos tapados. `revisable`: cabe entera (si no, no
 *  se ofrece aprobar desde el móvil) */
export function requestView(pet: PendingRequest, who: string) {
  const parts: string[] = [];
  parts.push(`❓ ${who}`, pet.title + (pet.ofHelper ? ` (${pet.ofHelper})` : ''));
  if (pet.reason) parts.push(t('server.remoteReason', { reason: pet.reason }));
  for (const b of pet.input ?? []) parts.push(b.type === 'path' ? `📄 ${b.text}` : b.type === 'code' ? `────────\n${b.text}\n────────` : b.text);
  if (pet.type === 'plan' && pet.detail) parts.push(pet.detail);
  for (const [k, q] of (pet.questions ?? []).entries()) parts.push(`${k + 1}. ${q.question}${q.multiSelect ? ` ${t('server.remoteSeveral')}` : ''}\n` + q.options.map((o, j) => `   ${String.fromCharCode(65 + j)}) ${o.label}${o.description ? ` — ${o.description}` : ''}`).join('\n'));
  // a huge request is cut before the secrets scan: past MAX_REQUEST it only shows its start anyway
  const { text, hidden } = hideSecrets(visible(parts.join('\n\n').slice(0, MAX_TEXT_CHARS)));
  const withNotice = hidden ? `${text}\n\n${t('server.remoteSecretsHidden', { n: hidden })}` : text;
  const revisable = withNotice.length <= MAX_REQUEST;
  return { text: revisable ? withNotice : withNotice.slice(0, 1500) + '\n…\n\n' + t('server.remoteTooLong'), revisable };
}
// botones de una petición: sí/no; en las preguntas, una opción por botón (de una en una); en las de varias opciones,
// cada botón marca o desmarca la suya (✅/⬜, el mensaje se cambia en cada toque) y «Enviar» manda las marcadas
export function requestButtons(pet: PendingRequest, k: string, step: number, revisable: boolean, sessionId: string, ticked: number[] = []): Rows {
  const rc = [{ text: t('server.remoteContinueOnPhone'), data: `rc:${sessionId}` }];
  if (!revisable) return [rc];
  if (pet.type === 'question') {
    const q = pet.questions?.[step];
    if (!q || !q.options.length) return [rc];
    if (q.multiSelect) return [
      ...q.options.map((o, j) => [{ text: `${ticked.includes(j) ? '✅' : '⬜'} ${String.fromCharCode(65 + j)}) ${o.label}`.slice(0, 60), data: `x:${k}:${j}` }]),
      [{ text: t('server.remoteSendTicked', { n: ticked.length }), data: `qs:${k}` }], rc,
    ];
    return [...q.options.map((o, j) => [{ text: `${String.fromCharCode(65 + j)}) ${o.label}`.slice(0, 60), data: `q:${k}:${j}` }]), rc];
  }
  const si = pet.type === 'plan' ? 'server.remoteApprovePlan' : pet.type === 'trust' ? 'server.remoteTrustOnce' : 'server.remoteYes';
  const no = pet.type === 'plan' ? 'server.remoteKeepPlanning' : 'server.remoteNo';
  return [[{ text: t(si), data: `ok:${k}` }, { text: t(no), data: `no:${k}` }], rc];
}

interface Sent<R> { sessionId: string; pet: PendingRequest; who: string; text: string; ref?: R; step: number; answers: Record<string, string>; revisable: boolean; ticked?: number[] }
/** La respuesta breve a un botón pulsado (sin texto: solo se da por recibido) */
export type Notice = (text?: string) => Promise<unknown>;

/** Un bot de mando a distancia: las peticiones mandadas, los botones y la lista. Cada canal pone cómo se manda, se
 *  cambia y se recoge un mensaje (`R`: con qué se encuentra luego un mensaje mandado) */
export abstract class RemoteBot<R> {
  // peticiones mandadas al móvil: clave corta (la del botón) → de qué sesión es, su mensaje y lo respondido hasta ahora
  private sent = new Map<string, Sent<R>>();
  // peticiones que aún esperan para salir: id de la petición → de qué sesión es y su temporizador
  private waiting = new Map<string, { sessionId: string; timer: ReturnType<typeof setTimeout> }>();
  private next = 1;
  protected abstract readonly channel: string;
  constructor(protected d: RemoteDeps) {}
  /** con token y emparejado: puede escribir */
  protected abstract ready(): boolean;
  /** «aprobar desde el móvil» encendido */
  protected abstract approves(): boolean;
  protected abstract post(v: View): Promise<R | undefined>;
  /** mismo texto, otros botones (la siguiente pregunta) */
  protected abstract changeButtons(ref: R, v: View): Promise<unknown>;
  /** el mensaje se queda en esta línea, sin botones */
  protected abstract collect(ref: R, text: string): Promise<unknown>;
  /** el mensaje con otro texto y otros botones (el estado) */
  protected abstract edit(ref: R, v: View): Promise<unknown>;
  /** el mensaje fuera del chat */
  protected abstract deleteMessage(ref: R): Promise<unknown>;
  /** lo que quedó escrito (guardado por el canal en su archivo) y cómo guardarlo */
  protected abstract trail(): Trail<R> | undefined;
  protected abstract saveTrail(r: Trail<R>): void;
  /** that failure was the channel refusing it, so nothing happened there; otherwise (timeout, network, its own outage)
   *  it may have gone through, and doing it again could leave it twice in the chat */
  protected didNothing(_e: unknown) { return true; }
  /** «Clean up old messages daily» on */
  protected cleansDaily() { return true; }
  /** how long after posting the channel still lets the bot delete a message (undefined: always) */
  protected readonly deleteWithin?: number;
  /** Deletes earlier days' messages; returns those that failed on the way, to try again. One the channel refuses is
   *  forgotten. A channel that can delete several at once overrides it */
  protected async deleteOld(refs: R[]): Promise<R[]> {
    const again: R[] = [];
    for (const ref of refs) await this.deleteMessage(ref).catch(e => { if (!this.didNothing(e)) again.push(ref); });
    return again;
  }

  // resolved messages whose deletion failed on the way, and the line each collapses into if the channel refuses it
  private undeleted: { ref: R; line: string }[] = [];
  private retryTimer?: ReturnType<typeof setTimeout>;
  private stateRef?: R;
  private stateSignature = '';
  private stateTimer?: ReturnType<typeof setTimeout>;
  private tail: Promise<unknown> = Promise.resolve();
  private note?: { text: string; until: number };
  // the daily clean's record (kept in the Trail, read the first time it is needed)
  private day?: string;
  private posted: Posted<R>[] = [];
  private stale: Posted<R>[] = [];
  private loaded = false;

  /** The summary brought up to date where it is (asked for by whoever writes to the bot); a new one only if it is gone */
  async sendListing() { await this.setState(true); }

  /** Al arrancar con el chat emparejado: las decisiones de antes del reinicio ya no valen (se borran) y el estado se
   *  pone al día donde estaba */
  protected async resume() {
    if (!this.ready()) return;
    const r = this.trail();
    for (const ref of r?.requests ?? []) await this.removeRef(ref, t('server.remoteExpired'));
    this.stateRef = r?.state;
    this.persist();
    await this.setState();
  }
  /** Al desemparejar: lo escrito se olvida (el chat ya no es suyo) */
  protected forget() {
    this.sent.clear(); this.undeleted = []; this.stateRef = undefined; this.stateSignature = '';
    this.day = undefined; this.posted = []; this.stale = []; this.loaded = true;
    clearTimeout(this.stateTimer); this.stateTimer = undefined; clearTimeout(this.retryTimer); this.retryTimer = undefined;
  }
  private persist() {
    this.load();
    const sent = [...this.sent.values()].flatMap(e => e.ref !== undefined ? [e.ref] : []);
    this.saveTrail({ requests: [...sent, ...this.undeleted.map(x => x.ref)], state: this.stateRef, day: this.day, posted: this.posted, stale: this.stale });
  }
  private load() {
    if (this.loaded) return;
    const r = this.trail();
    this.day = r?.day; this.posted = r?.posted ?? []; this.stale = r?.stale ?? []; this.loaded = true;
  }
  private queue<T>(f: () => Promise<T>) {
    const r = this.tail.then(f);
    this.tail = r.catch(() => {});
    return r;
  }

  /** Every message the bot posts goes through here: recorded for the daily clean */
  protected async write(v: View) {
    const ref = await this.post(v);
    if (ref === undefined) return ref;
    this.load();
    this.day ??= localDay(Date.now());
    const now = Date.now(), within = this.deleteWithin;
    this.posted = [...this.posted, { ref, at: now }].filter(p => within === undefined || now - p.at < within).slice(-KEEP_POSTED);
    this.persist();
    return ref;
  }
  // a message gone from the chat leaves the record
  private drop(ref: R) {
    const k = JSON.stringify(ref);
    const n = this.posted.length;
    this.posted = this.posted.filter(p => JSON.stringify(p.ref) !== k);
    return n !== this.posted.length;
  }
  /** Before the first post of a new local day (queued): a fresh summary on top, the open decisions posted again below
   *  it, and earlier days' messages deleted. True when it posted the summary. A first day (just paired, or a record
   *  from before the daily clean) only starts it */
  private async newDay() {
    this.load();
    const today = localDay(Date.now());
    if (!this.ready() || this.day === today) return false;
    if (this.day === undefined || !this.cleansDaily()) { this.day = today; this.persist(); return false; }
    const before = { day: this.day, posted: this.posted, stateRef: this.stateRef };
    // the summary of before goes with the rest of the day's messages
    this.day = today; this.posted = []; this.stateRef = undefined;
    try { await this.postState(); }
    catch (e) { this.day = before.day; this.posted = before.posted; this.stateRef = before.stateRef; throw e; }
    const kept = new Set<string>();
    for (const [k, e] of this.sent) {
      if (e.ref === undefined) continue;
      try { e.ref = await this.write({ text: e.text, rows: requestButtons(e.pet, k, e.step, e.revisable, e.sessionId, e.ticked) }) ?? e.ref; }
      catch (err) { console.error(`${this.channel}:`, (err as Error).message); kept.add(JSON.stringify(e.ref)); this.posted.push(...before.posted.filter(p => JSON.stringify(p.ref) === JSON.stringify(e.ref))); }
    }
    this.stale.push(...before.posted.filter(p => !kept.has(JSON.stringify(p.ref))));
    this.persist();
    await this.clearStale();
    return true;
  }
  // earlier days' messages out, as far as the channel allows; those that failed on the way, with the next post
  private async clearStale() {
    const now = Date.now(), within = this.deleteWithin;
    const live = this.stale.filter(p => within === undefined || now - p.at < within);
    if (!live.length) { if (this.stale.length) { this.stale = []; this.persist(); } return; }
    const again = new Set((await this.deleteOld(live.map(p => p.ref)).catch(() => [] as R[])).map(r => JSON.stringify(r)));
    this.stale = live.filter(p => again.has(JSON.stringify(p.ref)));
    this.persist();
  }

  /** The summary message: only one, edited where it is, silently, only if it changed (`force`: even if not, which also
   *  finds out whether it was deleted by hand). A new one is posted only when there is none or it can't be edited
   *  (gone), and that one is the summary from then on. Queued: never two at once */
  protected setState(force = false) {
    const r = this.tail.then(() => this.currentState(force)).catch(e => console.error(`${this.channel}:`, (e as Error).message));
    this.tail = r;
    return r;
  }
  private async currentState(force: boolean) {
    clearTimeout(this.stateTimer); this.stateTimer = undefined;
    if (!this.ready()) return;
    const v = this.stateView();
    const signature = JSON.stringify(v);
    if (this.stateRef !== undefined) {
      if (!force && signature === this.stateSignature) return;
      try { await this.edit(this.stateRef, v); this.stateSignature = signature; return; }
      catch { /* borrado a mano o demasiado viejo para editarlo: va otro abajo */ }
    }
    if (await this.newDay()) return;
    await this.postState(v);
  }
  // a new summary below; the one before (if any) out
  private async postState(v = this.stateView()) {
    const old = this.stateRef;
    this.stateRef = await this.write({ ...v, silent: true });
    this.stateSignature = JSON.stringify(v);
    this.persist();
    if (old !== undefined) await this.deleteMessage(old).then(() => { if (this.drop(old)) this.persist(); }, () => {});
    if (this.stale.length) await this.clearStale();
  }
  private stateView() {
    const v = listingView(this.d.rooms(), this.d.sessions(), this.d.place);
    if (this.note && this.note.until > Date.now()) v.text = this.note.text + '\n\n' + v.text; else this.note = undefined;
    return v;
  }
  private refreshState() {
    if (this.stateTimer || !this.ready()) return;
    this.stateTimer = setTimeout(() => { this.stateTimer = undefined; this.setState(); }, STATUS_MS);
    this.stateTimer.unref?.();
  }

  /** Con cada cambio de una conversación: si pide aprobación, se manda al móvil (una vez, pasado `retrasoMs`); si lo que
   *  se mandó ya no está pendiente (respondido en el refugio o en otro mando, cancelado o cerrada), su mensaje se recoge
   *  en una línea, y lo que aún esperaba ya no sale */
  async request(s: SessionSummary) {
    for (const [id, w] of this.waiting) if (w.sessionId === s.id && (s.pending?.id !== id || s.state === 'closed')) {
      clearTimeout(w.timer);
      this.waiting.delete(id);
    }
    if (!this.ready()) return;
    // lo ya resuelto fuera (o de una conversación cerrada o que ya no está) se borra
    const live = new Map(this.d.sessions().map(x => [x.id, x]));
    live.set(s.id, s);
    let removed = false;
    for (const [k, e] of this.sent) {
      const x = live.get(e.sessionId);
      if (x && x.pending?.id === e.pet.id && x.state !== 'closed') continue;
      this.sent.delete(k); removed = true;
      await this.removeMessage(e, t('server.remoteAnsweredElsewhere'));
    }
    if (removed) this.persist();
    this.refreshState();
    const pet = s.pending;
    if (!pet || s.state === 'closed' || !this.approves() || this.waiting.has(pet.id) || [...this.sent.values()].some(e => e.pet.id === pet.id)) return;
    if (this.d.delayMs && !(this.d.away?.() && !this.d.inUse?.())) this.wait(s.id, pet.id, this.d.delayMs);
    else await this.send(s, pet);
  }

  // pasado el plazo, sale si sigue pendiente y el juego no está en uso; si lo está, se vuelve a mirar en un rato
  private wait(sessionId: string, petId: string, ms: number) {
    const timer = setTimeout(() => this.due(sessionId, petId), ms);
    timer.unref?.();
    this.waiting.set(petId, { sessionId, timer });
  }
  // the first one that goes out unanswered marks the Overseer as away (shared by every bot), and the rest still waiting
  // go with it
  private due(sessionId: string, petId: string) {
    this.waiting.delete(petId);
    const s = this.d.sessions().find(x => x.id === sessionId);
    if (!s?.pending || s.pending.id !== petId || s.state === 'closed' || !this.ready() || !this.approves()) return;
    if (this.d.inUse?.()) { this.wait(sessionId, petId, RECHECK_MS); return; }
    if (!this.d.away?.()) this.d.markAway?.();
    if (this.d.away?.()) {
      const rest = [...this.waiting];
      this.waiting.clear();
      for (const [id, w] of rest) { clearTimeout(w.timer); this.due(w.sessionId, id); }
    }
    this.send(s, s.pending).catch(() => {});
  }

  private async send(s: SessionSummary, pet: PendingRequest) {
    if ([...this.sent.values()].some(e => e.pet.id === pet.id)) return;
    await this.queue(() => this.newDay()).catch(e => console.error(`${this.channel}:`, (e as Error).message));
    if ([...this.sent.values()].some(e => e.pet.id === pet.id)) return;
    const k = String(this.next++);
    const who = label(s, this.d.place(s));
    const v = requestView(pet, who);
    const e: Sent<R> = { sessionId: s.id, pet, who, text: v.text, step: 0, answers: {}, revisable: v.revisable };
    this.sent.set(k, e);
    try { e.ref = await this.write({ text: v.text, rows: requestButtons(pet, k, 0, v.revisable, s.id) }); }
    catch (err) { this.sent.delete(k); console.error(`${this.channel}:`, (err as Error).message); return; }
    this.persist();
  }

  /** Un botón pulsado por quien toca (el canal ya lo ha comprobado) */
  protected async press(data: string, notice: Notice) {
    const aim = /^(ok|no|q|x|qs):(\d+)(?::(\d+))?$/.exec(data);
    if (aim) { await this.answer(notice, aim[2], aim[1] as 'ok' | 'no' | 'q' | 'x' | 'qs', Number(aim[3])); return; }
    if (data === 'ls') { await notice(); await this.setState(true); return; }
    if (!data.startsWith('rc:')) { await notice(); return; }
    const id = data.slice(3);
    const live = openSessions(this.d.sessions());
    const ids = id === '*' ? undefined : live.some(s => s.id === id) ? [id] : [];
    if (ids && !ids.length) { await notice(t('server.remoteNoLongerOpen')); return; }
    await notice(t('server.remoteOpeningRemoteControl'));
    const r = await this.d.aRemoteControl(ids).catch(e => ({ sessions: 0, notices: [(e as Error).message] }));
    const text = r.sessions ? t('server.remoteOpenedInRemoteControl', { n: r.sessions }) : t('server.remoteCouldNotOpen');
    // se lee en el estado un rato (sin otro mensaje en el chat)
    this.note = { text: [text, ...r.notices].join('\n'), until: Date.now() + NOTE_MS };
    await this.setState();
  }

  private async answer(notice: Notice, k: string, what: 'ok' | 'no' | 'q' | 'x' | 'qs', option: number) {
    const e = this.sent.get(k);
    const sess = e && this.d.sessions().find(s => s.id === e.sessionId);
    // solo vale mientras siga siendo la petición pendiente de esa conversación (nada de botones viejos)
    if (!e || !sess || sess.state === 'closed' || sess.pending?.id !== e.pet.id || !e.revisable) {
      await notice(t('server.remoteNoLongerPending'));
      return;
    }
    const buttons = () => e.ref !== undefined ? this.changeButtons(e.ref, { text: e.text, rows: requestButtons(e.pet, k, e.step, true, e.sessionId, e.ticked) }).catch(() => {}) : undefined;
    if (what === 'x') {
      const q = e.pet.questions?.[e.step];
      if (!q?.multiSelect || !q.options[option]) { await notice(); return; }
      const l = e.ticked ?? [];
      e.ticked = l.includes(option) ? l.filter(j => j !== option) : [...l, option];
      await notice();
      await buttons();
      return;
    }
    if (what === 'q' || what === 'qs') {
      const q = e.pet.questions?.[e.step], o = q?.options[option];
      if (!q || (what === 'q' ? !o || q.multiSelect : !q.multiSelect)) { await notice(); return; }
      if (what === 'qs' && !e.ticked?.length) { await notice(t('server.remoteTickFirst')); return; }
      const a = what === 'q' ? o!.label : multiAnswer(q, e.ticked!);
      e.answers[q.question] = a; e.step++; e.ticked = [];
      if (e.step < (e.pet.questions?.length ?? 0)) {
        await notice(a.slice(0, 190));
        await buttons();
        return;
      }
    }
    this.sent.delete(k);
    const decision = what === 'no' ? 'no' : 'si';
    try { this.d.respond(e.sessionId, e.pet.id, decision, what === 'q' || what === 'qs' ? e.answers : undefined); }
    catch (err) { await notice((err as Error).message.slice(0, 190)); return; }
    await notice(t(decision === 'si' ? 'server.remoteDoneYes' : 'server.remoteDoneNo'));
    await this.removeMessage(e, t(what === 'q' || what === 'qs' ? 'server.remoteAnswered' : decision === 'si' ? 'server.remoteApproved' : 'server.remoteDenied'));
    this.persist();
    this.refreshState();
  }
  // resuelta: el mensaje de la petición se borra; si el canal no deja, se queda en una línea, sin el comando, el diff
  // ni el plan
  private async removeMessage(e: Sent<R>, how: string) {
    if (e.ref !== undefined) await this.removeRef(e.ref, visible(`${how} · ${e.who} · ${e.pet.title}`));
  }
  private async removeRef(ref: R, line: string) {
    if (!await this.settle(ref, line)) { this.undeleted.push({ ref, line }); this.retryLater(); }
  }
  // deleted, or collapsed into `line` when the channel refuses (too old to delete); a failure on the way (a connection
  // that went stale while idle) gets one more try at once. False: still there, in full
  private async settle(ref: R, line: string) {
    for (let tries = 2; tries--;) {
      try { await this.deleteMessage(ref); if (this.drop(ref)) this.persist(); return true; }
      catch (e) {
        if (!this.didNothing(e)) { console.error(`${this.channel}:`, (e as Error).message); continue; }
        try { await this.collect(ref, line); return true; }
        catch (e2) { if (this.didNothing(e2)) return true; }   // already gone
      }
    }
    return false;
  }
  private retryLater() {
    if (this.retryTimer || !this.undeleted.length) return;
    this.retryTimer = setTimeout(async () => {
      this.retryTimer = undefined;
      if (!this.ready()) return;
      for (const x of this.undeleted.splice(0)) await this.removeRef(x.ref, x.line);
      this.persist();
    }, RETRY_MS);
    this.retryTimer.unref?.();
  }
}
