// Mensajes entre salas: cualquier habitante le pasa algo al de otra sala con send_to_room (un servidor MCP en proceso en
// cada conversación). With a task key (ABC-123, or a descriptive slug outside Jira: preflight-popover), always a
// conversation with the task's history: its open one (if it is busy, an `important` one is held for when its turn ends;
// any other goes into its queue now, as the Overseer's do); with none open, the
// last one in the task's worktree, resumed; with none there, a new
// one in it (and if the room has no worktree for it yet, in a new one with the key in its name, so the task's next
// messages land there; in a room with no git, the conversation that key's messages went to while it is open). Without
// key, to the receiver's open main-copy conversation already talking with the sender's room (one per pair of rooms),
// else a new one in its main copy; the same conversation's next messages to that room
// continue in it while it is open, and its replies come back to the conversation that wrote; from a conversation in a task
// worktree to another room that has that task's conversation or worktree, it carries the task's key. A job or question
// carries who it is for (the conversation that started the chain; relays keep it), and a message without key or thread
// from its receiver to that room goes back there. A compare reviewer is never a way back: read-only, it closes after
// its turn (a reply to one goes by key, or to its room's main copy). Each room's messages are routed one at a time,
// so two close ones never both start a conversation. While one is
// waiting (held for a busy receiver's turn, over the per-minute limit, scheduled), the same conversation's next ones to
// the same place join it and go out together (server/scheduled.ts: joinMessage). With a thread (`cleanup`), to that
// thread's open conversation in the main copy, so different senders' messages queue there one at a time; request_worktree_cleanup sends a worktree's cleanup through `cleanup`.
// Also inside the same room: a dweller hands a task (or a part that goes alone) to its worktree's hologram and keeps the
// Overseer's conversation; he carries it himself, or the messenger robot does if he's busy (web/src/world/messenger.ts); to another room no robot
// carries it: it is the sender's own message, attributed to its room and dweller,
// and never to the sender's own conversation. Para repartir un plan entre varios repos sigue estando assign_work (dispatch.ts).
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { LEGACY_ROOM_IDS } from '../shared/legacyKeys.ts';
import { z } from 'zod';
import path from 'node:path';
import { t as tr } from '../shared/language.ts';
import { typedRepo } from '../shared/openRoom.ts';
import type { InfoWorktree, MessageOrigin } from '../shared/protocol.ts';
import { worktreeName, worktreeSuffix } from './sessions.ts';
import { isJiraKey, slugWorktreeName, taskKey, taskWorktreesOf, worktreeTask } from '../shared/tasks.ts';
import { describeWhen, MAX_PER_CONVERSATION, MAX_DAYS, type ScheduledMessage } from '../shared/scheduled.ts';
import { MCP } from './mcpServers.ts';
import { REPORT_EVENTS, SIGNAL_KINDS, type PlanConversation } from '../shared/verification.ts';
import { errorText, planText, type Verifications } from './verifications.ts';
import type { WorktreeCleanup } from './worktreeCleanup.ts';

export interface RoomInfo { id: string; name: string }
export interface CtxRooms {
  rooms(): RoomInfo[];
  // la conversación abierta en el worktree de la tarea, en esa sala
  sessionOfTask(roomId: string, taskKeyOf: string): string | undefined;
  // the task's worktree in that room (server/roomNotices.ts: taskWorktree; several when more than one folder carries the
  // key), read from git at the moment: one just created isn't in the last scan of the repos yet
  worktreeOfTask(roomId: string, taskKeyOf: string): Promise<string | string[] | undefined>;
  // to a busy conversation it waits for its turn to end (the scheduled list, server/scheduled.ts: hold); `fromSession`:
  // the conversation that wrote it, whose ⏰ list shows it while it waits; `now`: into its queue at once, never held
  notify(sessionId: string, text: string, origin?: MessageOrigin, fromSession?: string, now?: boolean): boolean;
  // a new conversation in that room, in auto mode: en `cwd`, en un worktree nuevo llamado `worktree` o, sin
  // ninguno, en la carpeta de la sala; `inWorktree` dice si el worktree pedido sigue en pie (falso si la carpeta de la
  // sala no es un repo git y la conversación arrancó en ella)
  start(roomId: string, prompt: string, where?: { cwd?: string; worktree?: string }): Promise<{ id: string; inWorktree: boolean }>;
  // dentro de la misma sala no hay robot: el habitante se lo da en mano al holograma de la conversación que lo recibe
  delivery?(roomId: string, a: { worktree?: string; sessionId?: string }): void;
  notice(text: string): void;
  // a GitHub repo (owner/name) with no room: the Overseer is offered «Open room»; `deliver` runs once it exists
  offerRoom?(repo: string, deliver: (roomId: string) => void): void;
  // the room whose origin is that GitHub repo, if any
  roomOfRepo?(repo: string): string | undefined;
  now?(): number;
  // los mensajes programados (scheduled.ts): schedule_message, list_scheduled y cancel_scheduled
  scheduled?: {
    schedule(since: string, fromSession: string | undefined, a: { when: string; message: string; room?: string; key?: string }): { ok: boolean; text: string };
    ofConversation(sessionId?: string): ScheduledMessage[];
    // a send_to_room over the per-minute limit, scheduled for `when` (none if the conversation's list is full), and when
    // the pending ones from one room to another go out
    defer(since: string, fromSession: string | undefined, a: { room: string; key?: string; thread?: string; message: string; important?: boolean }, when: number): ScheduledMessage | undefined;
    overLimit(since: string, roomId: string): number[];
    cancel(id: string, fromSession?: string): boolean;
  };
  // production verification plans (verifications.ts): verification_plan and verification_report, for the task of the
  // conversation's worktree (or the key the dweller passes)
  verifications?: { plans: Pick<Verifications, 'get' | 'propose' | 'report'>; taskOfSession(sessionId?: string): string | undefined; conversation?(sessionId?: string): PlanConversation | undefined };
  // the Review room's reviews (reviewRoom.ts): review_start, offered only in that room, opens a PR's review as the
  // board's «Review» does (its copy, its hologram, its conversation there)
  reviews?: { room(): string; open(ref: string): Promise<{ key: string; folder: string; id?: string }> };
  // the career ladder (workLog.ts): the Friday digest's medals (award_propose) and the verification the Overseer asks
  // for (ladder_progress), offered only in the room that runs them
  medals?: {
    room(): string;
    propose(sessionId: string | undefined, m: { award: string; source: 'github' | 'slack' | 'digest'; text: string; evidence: string[]; date?: string; task?: string }): { ok: boolean; text: string };
    progress(r: { level?: string; summary?: string; requirements: { id: string; verdict: string; evidence?: string[]; notes?: string }[] }): { ok: boolean; text: string };
  };
  // a conversation is busy (starting, working or waiting for the Overseer): a message then waits for its turn to end
  busy?(sessionId: string): boolean;
  // a conversation messages may come back to: never a compare reviewer, read-only and closed after its turn (resumed too)
  replyable?(sessionId: string): boolean;
  // the way back to a conversation closed since (idle, the cap on live ones): resumed with the message by its Claude Code
  // id, in its folder, like a scheduled one (scheduled.ts: deliveryTo); false if the game never saw its id
  reopen?(sessionId: string, text: string, origin: MessageOrigin, fromSession?: string): boolean;
  // a conversation's Claude Code id, also once closed: resumed, it gets a new id here but keeps its routes
  claudeIdOf?(sessionId: string): string | undefined;
  // the last conversation in a folder (none still open outside the game), resumed with `prompt`: its
  // id, or none if there is no such conversation
  resume?(roomId: string, cwd: string, prompt: string): Promise<string | undefined>;
  // the worktree a conversation runs in (its cwd inside one), its branch, and whether the repo has a `local` branch
  worktreeOfSession?(roomId: string, sessionId: string): Promise<{ path: string; branch: string; local: boolean; main: string } | undefined>;
  // the helper machine a conversation runs on (server/helpers.ts), if not this one: its worktree is that machine's
  machineOf?(sessionId: string): string | undefined;
  // the game's own cleanup of a worktree, with no session (worktreeCleanup.ts); without it, the cleanup thread
  cleanup?: Pick<WorktreeCleanup, 'request'>;
}

// sin bucles: como mucho LIMITE mensajes por minuto de una sala a otra
// what a dweller's send_to_room is for: a reply someone needs (an answer, a result, a blocker) always goes through;
// status, acknowledgments and "done" notes have no option, so they aren't sent
export const PURPOSES = ['job', 'answer', 'result', 'blocker', 'question'] as const;
export type Purpose = typeof PURPOSES[number];
// the ones that ask for something: their receiver works for the chain's origin until another one reaches it
const REQUESTS: readonly Purpose[] = ['job', 'question'];
const LIMIT = 3, WINDOW = 60_000;
const sent = new Map<string, number[]>();
export const forgetLimits = () => sent.clear();
// each thread's conversation, per room and thread: in memory only, since "Restart the game" closes every conversation
const threads = new Map<string, string>();
// conversation follow-ups, per sender conversation and room (`${sesión}>${sala}`): where its last message without key or
// thread went, and the way back for replies (with the task key the question came with); in memory too
const followUps = new Map<string, { session: string; answer: boolean; key?: string }>();
// who each conversation works for, by its id: the conversation (and room) that started the chain of jobs or questions
// that reached it, kept through relays; in memory too
const origins = new Map<string, { session: string; roomId: string }>();
// the same conversation: the same id, or the same Claude Code id (closed and resumed, it has a new id in the game)
const sameConversation = (ctx: CtxRooms, a: string, b: string) => { if (a === b) return true; const c = ctx.claudeIdOf?.(a); return !!c && c === ctx.claudeIdOf?.(b); };
// a route of a conversation (`${id}${suffix}`), by its id or by another id of the same conversation
function routeOf<T>(ctx: CtxRooms, m: Map<string, T>, session: string, suffix = ''): T | undefined {
  const direct = m.get(session + suffix);
  if (direct || !ctx.claudeIdOf?.(session)) return direct;
  for (const [k, v] of m) if (k.endsWith(suffix) && sameConversation(ctx, k.slice(0, k.length - suffix.length), session)) return v;
  return undefined;
}
// each pair of rooms' conversation in the main copy of one (`${otherRoom}>${itsRoom}`): the last one there that wrote to or
// got a message without key from the other room; in memory too
const talks = new Map<string, string>();
// in a room with no git (no worktrees), each key's conversation (`${room}#${key}`); in memory too
const keyed = new Map<string, string>();
export const forgetThreads = () => { threads.clear(); followUps.clear(); origins.clear(); talks.clear(); keyed.clear(); };
// each room's routing in turn (by receiving room): a start in flight is seen by the next message, never raced
const lanes = new Map<string, Promise<unknown>>();
function inLane<T>(roomId: string, f: () => Promise<T>): Promise<T> {
  const r = (lanes.get(roomId) ?? Promise.resolve()).then(f, f);
  const tail = r.catch(() => {});
  lanes.set(roomId, tail);
  tail.then(() => { if (lanes.get(roomId) === tail) lanes.delete(roomId); });
  return r;
}
const threadOf = (h: string) => { const x = h.trim().toLowerCase(); return /^[a-z0-9]+(-[a-z0-9]+)*$/.test(x) && x.length <= 40 ? x : undefined; };

// the worktree of a task among a room's: its key in its folder name, else its branch (shared/tasks.ts: taskWorktreesOf);
// when several folders carry the key, all of them, so none is picked
export function taskWorktree(worktrees: InfoWorktree[], taskKeyOf: string): string | string[] | undefined {
  const ws = taskWorktreesOf(worktrees, taskKeyOf).map(w => w.path);
  return ws.length > 1 ? ws : ws[0];
}

// old room ids (`puente` …) still reach their room: transcripts, notes and habits name them
const findRoom = (rooms: RoomInfo[], q: string) => { const k = (LEGACY_ROOM_IDS[q.trim().toLowerCase()] ?? q.trim()).toLowerCase(); return rooms.find(s => s.id.toLowerCase() === k) ?? rooms.find(s => s.name.toLowerCase() === k); };

/** `fromSession`: the conversation sending it (in its own room, it can't be the one receiving it). Over the per-minute
 *  limit, or behind other over-limit ones still waiting, it is scheduled for when the window frees up; `scheduled`: it is
 *  one of those, being delivered (`limited` if still over the limit, for the next round). `important`: to a busy
 *  receiver it waits for its turn to end; without it, it goes into its queue now */
export async function sendToRoom(ctx: CtxRooms, since: string, { room, message, key: taskKeyOf, thread: requestedThread, important, purpose }: { room: string; message: string; key?: string; thread?: string; important?: boolean; purpose?: Purpose }, fromSession?: string, o: { scheduled?: boolean } = {}): Promise<{ ok: boolean; text: string; limited?: boolean; permanent?: boolean }> {
  const rooms = ctx.rooms();
  const named = typedRepo(room), byRepo = named && ctx.roomOfRepo?.(named);
  const origin = rooms.find(s => s.id === since), target = findRoom(rooms, room) ?? (byRepo ? rooms.find(s => s.id === byRepo) : undefined);
  const repo = !target ? named : undefined;
  if (repo && ctx.offerRoom) {
    // its repo has no room: the Overseer is offered one, and the message goes there by itself once it exists
    ctx.offerRoom(repo, roomId => { sendToRoom(ctx, since, { room: roomId, message, key: taskKeyOf, thread: requestedThread, important, purpose }, fromSession).catch(() => {}); });
    return { ok: true, text: tr('tool.rooms.roomOffered', { repo }) };
  }
  if (!target) return { ok: false, text: tr('tool.rooms.noRoom', { room: room, rooms: rooms.map(s => `${s.id} (${s.name})`).join(', ') }) };
  return inLane(target.id, () => route(ctx, since, origin, target, { message, key: taskKeyOf, thread: requestedThread, important, purpose }, fromSession, o));
}

async function route(ctx: CtxRooms, since: string, origin: RoomInfo | undefined, target: RoomInfo, { message, key: taskKeyOf, thread: requestedThread, important, purpose }: { message: string; key?: string; thread?: string; important?: boolean; purpose?: Purpose }, fromSession: string | undefined, o: { scheduled?: boolean }): Promise<{ ok: boolean; text: string; limited?: boolean; permanent?: boolean }> {
  const same = target.id === since;
  if (!message.trim()) return { ok: false, text: tr('tool.rooms.empty') };
  let k = taskKeyOf?.trim() ? taskKey(taskKeyOf) : undefined;
  if (taskKeyOf?.trim() && !k) return { ok: false, text: tr('tool.rooms.badKey', { key: taskKeyOf ?? '' }) };
  const thread = requestedThread?.trim() ? threadOf(requestedThread) : undefined;
  if (requestedThread?.trim() && !thread) return { ok: false, text: tr('tool.rooms.badThread', { thread: requestedThread }) };
  if (k && thread) return { ok: false, text: tr('tool.rooms.keyAndThread') };
  const now = ctx.now?.() ?? Date.now(), pair = `${since}>${target.id}`;
  const recent = (sent.get(pair) ?? []).filter(x => now - x < WINDOW);
  const queued = o.scheduled ? [] : ctx.scheduled?.overLimit(since, target.id) ?? [];
  // the limit is between rooms: inside one room (a dweller handing work to its own holograms) nothing waits
  if (!same && (recent.length >= LIMIT || queued.length)) {
    // the first time with fewer than LIMIT sends in the minute before it, counting the ones already waiting
    const times = [...recent, ...queued].sort((a, b) => a - b);
    const when = Math.max(now, times.length >= LIMIT ? times[times.length - LIMIT] + WINDOW : now);
    const x = o.scheduled ? undefined : ctx.scheduled?.defer(since, fromSession, { room: target.id, key: k, thread, message: message.trim(), important }, when);
    if (x) return { ok: true, text: tr('tool.rooms.deferred', { n: LIMIT, room: target.name, when: describeWhen(x.when), id: x.id }) + ((x.messages?.parts.length ?? 0) > 1 ? ' ' + tr('tool.rooms.packed', { id: x.id }) : '') };
    if (recent.length >= LIMIT) return { ok: false, limited: true, text: tr('tool.rooms.limit', { n: LIMIT, room: target.name }) };
  }
  // the way back to the sender, unless it is a compare reviewer (then a reply goes by key or to the room's main copy)
  const wayBack = fromSession && (ctx.replyable?.(fromSession) ?? true) ? fromSession : undefined;
  const frame = (k?: string) => [
    tr('prompt.room.from', { room: origin?.name ?? since, task: k ? tr('prompt.room.task', { key: k }) : thread ? tr('prompt.room.thread', { thread: thread }) : '' }),
    '', message.trim(), '', ...k ? [tr('prompt.room.outside')] : [],
    tr(wayBack || !fromSession ? 'prompt.room.reply' : 'prompt.room.replyRoom', { roomId: since, key: k ? tr('prompt.room.replyKey', { key: k }) : '' }),
  ].join('\n');
  // as the receiver's intercom shows who sent it while it waits and in its log (also when it was scheduled)
  const from: MessageOrigin = { kind: 'room', roomId: since, room: origin?.name ?? since };
  let how: string | undefined, receiver: string | undefined, cwd: string | undefined, inherited: string | undefined;
  // several worktrees' folders carry the key: none is picked, it goes to the main copy saying which (shared/tasks.ts: taskWorktreesOf)
  let several: string[] | undefined;
  const worktreeOf = async (key: string) => { const w = await ctx.worktreeOfTask(target.id, key); if (Array.isArray(w)) several = w; else return w; };
  // without key or thread: the conversation that got this one's previous message, or the one that wrote to it; with the
  // key the question came with, a reply too (any other key or room is a message to others, routed by its key)
  const route = !thread && fromSession ? routeOf(ctx, followUps, fromSession, `>${target.id}`) : undefined;
  const followUp = route && (!k || (route.answer && route.key === k)) ? route : undefined;
  // to the room the sender's chain started in, without key: back to the conversation it works for, unless that room
  // wrote to it directly since
  const chain = !k && !thread && fromSession ? routeOf(ctx, origins, fromSession) : undefined;
  const toOrigin = chain && chain.roomId === target.id && !sameConversation(ctx, chain.session, fromSession!) && !followUp?.answer ? chain.session : undefined;
  // an important one gets to a busy receiver when its turn ends (ctx.notify holds it), never mid-turn; any other goes
  // into its queue now
  let held = false;
  const notify = (id: string, text: string) => { const busy = !!important && !!ctx.busy?.(id); if (!ctx.notify(id, text, from, fromSession, !important)) return false; held = busy; return true; };
  // the way back (the origin, or the conversation that wrote) resumed if it has closed since, never a new one instead
  let reopened = false;
  const back = (id: string, text: string) => notify(id, text) || (reopened = !!ctx.reopen?.(id, text, from, fromSession));
  if (toOrigin && back(toOrigin, frame())) { how = tr('tool.rooms.toOrigin'); receiver = toOrigin; }
  else if (followUp && back(followUp.session, frame())) { how = tr(followUp.answer ? 'tool.rooms.toReply' : 'tool.rooms.toFollowUp'); receiver = followUp.session; }
  // else, from a conversation in a task worktree: the sender's task, if that room has its conversation or worktree
  // (otherwise its main copy, as before: an unrelated question never makes a worktree there); in its own room only the
  // task's open conversation when it is another one (the worktree is the sender's own, and it can't write to itself)
  else if (!k && !thread && fromSession) {
    const wt = await ctx.worktreeOfSession?.(since, fromSession), t = wt && worktreeTask(wt);
    const open = t && ctx.sessionOfTask(target.id, t);
    if (t && (same ? open && open !== fromSession : open || (cwd = await worktreeOf(t)) || several)) k = inherited = t;
  }
  const text = frame(k);
  const open = k ? ctx.sessionOfTask(target.id, k) ?? keyed.get(`${target.id}#${k}`) : undefined;
  // permanent: the sender is that conversation, so no later try can deliver it (a scheduled one is dropped, not retried)
  if (!how && same && open && open === fromSession) return { ok: false, permanent: true, text: tr('tool.rooms.ownConversation', { key: k! }) };
  // a thread's conversation, while open and never the sender itself (if important, held for its turn's end if it's busy)
  const ofThread = thread ? threads.get(`${target.id}/${thread}`) : undefined;
  if (how) { /* followed up or replied */ }
  // the task's open conversation (if important, held for when its turn ends if it is busy)
  else if (open) { if (notify(open, text)) { how = tr('tool.rooms.toOpen', { key: k! }); receiver = open; } }
  else if (ofThread && ofThread !== fromSession && notify(ofThread, text)) { how = tr('tool.rooms.toThread', { thread: thread! }); receiver = ofThread; }
  // without key or thread, from another room: its open main-copy conversation already talking with the sender's room
  else if (!k && !thread && !same) { const talk = talks.get(pair); if (talk && talk !== fromSession && notify(talk, text)) { how = tr('tool.rooms.toTalk', { room: origin?.name ?? since }); receiver = talk; } }
  if (how && held) how += tr('tool.rooms.heldForTurn');
  if (how && reopened) how += tr('tool.rooms.reopened');
  if (!how) {
    cwd = k && !several ? cwd ?? await worktreeOf(k) : undefined;
    // none open: the last conversation in the task's worktree, with its history
    if (cwd && ctx.resume) {
      try { receiver = await ctx.resume(target.id, cwd, text); }
      catch (e) { return { ok: false, text: tr('tool.rooms.couldNotStart', { room: target.name, error: (e as Error).message }) }; }
      if (receiver) how = tr('tool.rooms.resumed', { key: k! });
    }
  }
  if (!how) {
    // sin worktree de la tarea, uno nuevo: la clave y el asunto en su nombre (la primera línea, sin repetir la clave); a
    // slug is descriptive already, so it goes alone and verbatim, recoverable from the name (shared/tasks.ts: slugKeyOf)
    const worktree = !k || cwd || several ? undefined : isJiraKey(k)
      ? worktreeName(`${k} ${message.trim().split('\n')[0].replace(new RegExp(k, 'ig'), '')}`, now)
      : slugWorktreeName(k, worktreeSuffix(now));
    let inWorktree: boolean;
    try { ({ id: receiver, inWorktree } = await ctx.start(target.id, several ? `${text}\n\n${tr('prompt.room.severalWorktrees', { key: k!, worktrees: several.join(', ') })}` : text, cwd ? { cwd } : worktree ? { worktree } : undefined)); }
    catch (e) { return { ok: false, text: tr('tool.rooms.couldNotStart', { room: target.name, error: (e as Error).message }) }; }
    if (thread) threads.set(`${target.id}/${thread}`, receiver);
    if (k && !cwd && !inWorktree) keyed.set(`${target.id}#${k}`, receiver);
    // dónde ha caído de verdad: si no se pudo hacer el worktree, se dice (nunca a la copia principal en silencio)
    how = cwd ? tr('tool.rooms.inTaskWorktree', { key: k! }) : thread ? tr('tool.rooms.inNewThread', { thread: thread })
      : several ? tr('tool.rooms.inMainCopySeveral', { key: k!, worktrees: several.join(', ') }) : !worktree ? tr('tool.rooms.inMainCopy')
      : inWorktree ? tr('tool.rooms.inNewWorktree', { key: k!, worktree }) : tr('tool.rooms.inMainCopyNoGit', { key: k! });
  }
  sent.set(pair, [...recent, now]);
  // the pair of rooms' talk: the receiver, if it got it without key in its main copy, and the sender, if it is in its own
  if (!same && receiver && !k && !thread && !await ctx.worktreeOfSession?.(target.id, receiver)) talks.set(pair, receiver);
  if (!same && fromSession && !await ctx.worktreeOfSession?.(since, fromSession)) talks.set(`${target.id}>${since}`, fromSession);
  // never the sender's own: recibe can't be it, so neither can a follow-up
  if (fromSession && receiver && receiver !== fromSession) {
    if (!k && !thread) followUps.set(`${fromSession}>${target.id}`, { session: receiver, answer: false });
    if (wayBack) followUps.set(`${receiver}>${since}`, { session: wayBack, answer: true, key: k });
    else followUps.delete(`${receiver}>${since}`);
    // a job or question: its receiver now works for the sender's own origin (a relay), or else for the sender
    if (purpose && REQUESTS.includes(purpose)) {
      const o = routeOf(ctx, origins, fromSession) ?? (wayBack ? { session: wayBack, roomId: since } : undefined);
      if (o && !sameConversation(ctx, o.session, receiver)) origins.set(receiver, o); else origins.delete(receiver);
    }
  }
  // sent by the dweller itself, attributed to it in the receiver's intercom: no robot carries it to another room; inside
  // its own room it hands it to the hologram in person
  if (same) ctx.delivery?.(target.id, { worktree: cwd, sessionId: receiver });
  const summary = message.trim().replace(/\s+/g, ' ');
  ctx.notice(tr('server.roomMessage', { since: origin?.name ?? since, a: target.name, summary: summary.length > 90 ? summary.slice(0, 89) + '…' : summary }));
  return { ok: true, text: tr('tool.rooms.sent', { room: target.name, as: how }) + (inherited ? ' ' + tr('tool.rooms.inheritedKey', { key: inherited }) : '') };
}

// a worktree's cleanup: the game's own (worktreeCleanup.ts), which checks the worktree now and acts once this turn ends
export async function requestCleanup(ctx: CtxRooms, since: string, fromSession: string | undefined, note?: string): Promise<{ ok: boolean; text: string }> {
  // a worktree on a helper machine is never this one's, even with the same path
  const machine = fromSession ? ctx.machineOf?.(fromSession) : undefined;
  if (machine) return { ok: false, text: tr('tool.cleanup.onHelper', { machine }) };
  const wt = fromSession ? await ctx.worktreeOfSession?.(since, fromSession) : undefined;
  if (!wt) return { ok: false, text: tr('tool.cleanup.notInWorktree') };
  if (ctx.cleanup) return ctx.cleanup.request({ roomId: since, room: ctx.rooms().find(s => s.id === since)?.name ?? since, main: wt.main, path: wt.path, branch: wt.branch, local: wt.local, note: note?.trim() || undefined });
  return cleanupThread(ctx, since, wt, note, undefined, false, fromSession);
}

// a worktree's cleanup written by the game and sent through its own room's `cleanup` thread, when the game couldn't do
// it itself (`reason`; `merged`: already merged into local). Important: a busy cleanup conversation finishes the one it is on first
export function cleanupThread(ctx: CtxRooms, since: string, wt: { path: string; branch: string; local: boolean }, note?: string, reason?: string, merged = false, fromSession?: string) {
  const message = [tr('prompt.cleanup.request', { path: wt.path, branch: wt.branch, merge: wt.local && !merged ? tr('prompt.cleanup.mergeLocal', { branch: wt.branch }) : '' }),
    reason ? tr(merged ? 'prompt.cleanup.reasonMerged' : 'prompt.cleanup.reason', { reason }) : '', note?.trim() ?? ''].filter(Boolean).join('\n\n');
  return sendToRoom(ctx, since, { room: since, message, thread: 'cleanup', important: true }, fromSession);
}

const text = (s: string) => ({ content: [{ type: 'text' as const, text: s }] });

export function mcpRooms(ctx: CtxRooms, since: string, fromSession?: string, inWorktree = false) {
  const rooms = ctx.rooms();
  return createSdkMcpServer({
    name: MCP.rooms, version: '1.0.0',
    tools: [
      tool('send_to_room', tr('tool.rooms.description', { rooms: rooms.map(s => `${s.id} (${s.name})` + (s.id === since ? tr('tool.rooms.thisRoom') : '')).join(', ') }),
        {
          room: z.string().describe(tr('tool.param.room')),
          message: z.string().describe(tr('tool.rooms.paramMessage')),
          // required and without a status option: a message only for one of these (the rule is in the description)
          purpose: z.enum(PURPOSES).describe(tr('tool.rooms.paramPurpose')),
          key: z.string().optional().describe(tr('tool.rooms.paramKey')),
          thread: z.string().optional().describe(tr('tool.rooms.paramThread')),
          important: z.boolean().optional().describe(tr('tool.rooms.paramImportant')),
        },
        async ({ room, message, purpose, key, thread, important }) => { const r = await sendToRoom(ctx, since, { room: room, message: message, key: key, thread: thread, important: important, purpose: purpose }, fromSession); return r.ok ? text(r.text) : { ...text(r.text), isError: true }; }, { alwaysLoad: true }),
      ...(ctx.scheduled ? scheduleTools(ctx.scheduled, since, fromSession) : []),
      ...(ctx.verifications ? verificationTools(ctx.verifications, fromSession) : []),
      ...(ctx.medals?.room() === since ? [medalTool(ctx.medals, fromSession), progressTool(ctx.medals)] : []),
      ...(ctx.reviews?.room() === since ? [reviewStartTool(ctx.reviews)] : []),
      ...inWorktree ? [tool('request_worktree_cleanup', tr('tool.cleanup.description'), { note: z.string().optional().describe(tr('tool.cleanup.paramNote')) },
        async ({ note }) => { const r = await requestCleanup(ctx, since, fromSession, note); return r.ok ? text(r.text) : { ...text(r.text), isError: true }; }, { alwaysLoad: true })] : [],
    ],
  });
}

// mensajes programados (scheduled.ts): para más adelante, a esta misma conversación o a una sala
function scheduleTools(p: NonNullable<CtxRooms['scheduled']>, since: string, fromSession?: string) {
  const line = (x: ScheduledMessage) => `- ${x.id} · ${describeWhen(x.when)} · ${x.target.type === 'room' ? tr('tool.schedule.toRoom', { room: x.target.room + (x.target.key ?? x.target.thread ? ' ' + (x.target.key ?? x.target.thread) : '') }) : tr('tool.schedule.toThis')}: ${x.message.replace(/\s+/g, ' ').slice(0, 160)}`;
  return [
    tool('schedule_message', tr('tool.schedule.description', { n: MAX_PER_CONVERSATION, days: MAX_DAYS }),
      {
        when: z.string().describe(tr('tool.schedule.paramWhen')),
        message: z.string().describe(tr('tool.schedule.paramMessage')),
        room: z.string().optional().describe(tr('tool.schedule.paramRoom')),
        key: z.string().optional().describe(tr('tool.rooms.paramKey')),
      },
      async ({ when, message, room, key }) => { const r = p.schedule(since, fromSession, { when: when, message: message, room: room, key: key }); return r.ok ? text(r.text) : { ...text(r.text), isError: true }; }, { alwaysLoad: true }),
    tool('list_scheduled', tr('tool.schedule.listDescription'), {},
      async () => { const l = p.ofConversation(fromSession); return text(l.length ? l.map(line).join('\n') : tr('tool.schedule.none')); }),
    tool('cancel_scheduled', tr('tool.schedule.cancelDescription'), { id: z.string().describe(tr('tool.schedule.paramId')) },
      async ({ id }) => (p.cancel(id.trim(), fromSession ?? '') ? text(tr('tool.schedule.cancelled', { id })) : { ...text(tr('tool.schedule.notFound', { id })), isError: true })),
  ];
}

// a PR's review (re)started the board's way: its copy in its own folder and the conversation there (the last one,
// resumed with its history, if it had one), never a job to this room
function reviewStartTool(r: NonNullable<CtxRooms['reviews']>) {
  return tool('review_start', tr('tool.review.description'), { pr: z.string().describe(tr('tool.review.paramPR')) },
    async ({ pr }) => {
      try { const o = await r.open(pr); return text(tr('tool.review.started', { key: o.key, folder: o.folder })); }
      catch (e) { return { ...text(String((e as Error).message).split('\n')[0]), isError: true }; }
    }, { alwaysLoad: true });
}

// a medal toward an award of the ladder, proposed with evidence from a source it allows (the Overseer accepts or
// dismisses it; manual ones only the Overseer enters, in the Vault)
function medalTool(m: NonNullable<CtxRooms['medals']>, fromSession?: string) {
  return tool('award_propose', tr('tool.medal.description'),
    {
      award: z.string().describe(tr('tool.medal.paramAward')),
      source: z.enum(['github', 'slack', 'digest']).describe(tr('tool.medal.paramSource')),
      text: z.string().describe(tr('tool.medal.paramText')),
      evidence: z.array(z.string()).describe(tr('tool.medal.paramEvidence')),
      date: z.string().optional().describe(tr('tool.medal.paramDate')),
      task: z.string().optional().describe(tr('tool.medal.paramTask')),
    },
    async a => { const r = m.propose(fromSession, a); return r.ok ? text(r.text) : { ...text(r.text), isError: true }; });
}

// the ladder's verification: the session's verdicts, which the game settles by the trophy rules and writes as the
// ladder file's "progress" key (the session never edits the file)
function progressTool(m: NonNullable<CtxRooms['medals']>) {
  return tool('ladder_progress', tr('tool.ladder.description'),
    {
      level: z.string().optional().describe(tr('tool.ladder.paramLevel')),
      summary: z.string().optional().describe(tr('tool.ladder.paramSummary')),
      requirements: z.array(z.object({ id: z.string(), verdict: z.enum(['met', 'partial', 'not-met']), evidence: z.array(z.string()).optional(), notes: z.string().optional() })).describe(tr('tool.ladder.paramRequirements')),
    },
    async a => { const r = m.progress(a); return r.ok ? text(r.text) : { ...text(r.text), isError: true }; });
}

// production verification (verifications.ts): the plan before the merge, the evidence after the deploy
function verificationTools(v: NonNullable<CtxRooms['verifications']>, fromSession?: string) {
  const taskKeyOf = (key?: string) => (key?.trim() ? taskKey(key) : v.taskOfSession(fromSession));
  const error = (s: string) => ({ ...text(s), isError: true });
  const signal = z.object({ id: z.string(), kind: z.enum(SIGNAL_KINDS as [string, ...string[]]), what: z.string(), where: z.string(), baseline: z.string().optional() });
  const checkpoint = z.object({
    id: z.string(), kind: z.enum(['pr', 'final']), pr: z.string().optional(), title: z.string().optional(),
    services: z.array(z.string()).optional(), deadline_hours: z.number().optional(), signals: z.array(signal),
  });
  return [
    tool('verification_plan', tr('tool.verification.planDescription'),
      { key: z.string().optional().describe(tr('tool.verification.paramKey')), checkpoints: z.array(checkpoint).describe(tr('tool.verification.paramCheckpoints')) },
      async ({ key, checkpoints }) => {
        const k = taskKeyOf(key); if (!k) return error(key?.trim() ? tr('tool.rooms.badKey', { key: key }) : tr('tool.verification.noTask'));
        const r = v.plans.propose(k, { checkpoints: checkpoints as any }, v.conversation?.(fromSession));
        return r.ok ? text(tr('tool.verification.saved', { key: k }) + '\n\n' + planText(r.value)) : error(errorText(r));
      }),
    tool('verification_report', tr('tool.verification.reportDescription'),
      {
        key: z.string().optional().describe(tr('tool.verification.paramKey')),
        checkpoint: z.string().describe(tr('tool.verification.paramCheckpoint')),
        event: z.enum(REPORT_EVENTS as [string, ...string[]]),
        signal: z.string().optional().describe(tr('tool.verification.paramSignal')),
        service: z.string().optional().describe(tr('tool.verification.paramService')),
        evidence: z.string().optional().describe(tr('tool.verification.paramEvidence')),
        hours: z.number().optional().describe(tr('tool.verification.paramHours')),
      },
      async ({ key, ...r }) => {
        const k = taskKeyOf(key); if (!k) return error(key?.trim() ? tr('tool.rooms.badKey', { key: key }) : tr('tool.verification.noTask'));
        const x = v.plans.report(k, r as any);
        return !x ? error(tr('tool.verification.noPlan', { key: k })) : x.ok ? text(planText(x.value)) : error(errorText(x));
      }),
  ];
}
