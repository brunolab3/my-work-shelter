import { describe, it, expect, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sendToRoom, requestCleanup, cleanupThread, taskWorktree, forgetLimits, forgetThreads, type CtxRooms } from './roomNotices.ts';
import { infoRepo, worktreeList } from './repos.ts';
import { Scheduled } from './scheduled.ts';

const ROOMS = [
  { id: 'express', name: 'app-web' },
  { id: 'pagos', name: 'pagos' },
  { id: 'tareas', name: 'Logística' },
  { id: 'empty', name: 'vacía' },
];

// un contexto que apunta lo que se hace: avisos a conversaciones abiertas y conversaciones nuevas
function ctx(o: { openSessions?: Record<string, string>; closed?: Set<string>; worktrees?: Record<string, string>; fails?: string; timer?: { t: number }; noGit?: boolean; worktreeOfTask?: CtxRooms['worktreeOfTask']; busy?: Set<string>; previous?: Record<string, string> } = {}) {
  const notified: { sessionId: string; text: string }[] = [], fresh: { roomId: string; prompt: string; cwd?: string; worktree?: string }[] = [], notices: string[] = [];
  const resumed: { roomId: string; cwd: string; prompt: string; id: string }[] = [], origins: unknown[] = [], senders: (string | undefined)[] = [], nows: (boolean | undefined)[] = [];
  const c: CtxRooms = {
    rooms: () => ROOMS,
    sessionOfTask: (roomId, key) => o.openSessions?.[`${roomId}/${key}`],
    worktreeOfTask: o.worktreeOfTask ?? (async (roomId, key) => o.worktrees?.[`${roomId}/${key}`]),
    notify: (sessionId, text, origin, from, now) => { if (o.closed?.has(sessionId)) return false; notified.push({ sessionId, text }); origins.push(origin); senders.push(from); nows.push(now); return true; },
    start: async (roomId, prompt, where) => { if (o.fails) throw new Error(o.fails); fresh.push({ roomId, prompt, cwd: where?.cwd, worktree: where?.worktree }); return { id: fresh.length > 1 ? `nueva-${fresh.length}` : 'nueva', inWorktree: !!(where?.cwd || (where?.worktree && !o.noGit)) }; },
    notice: t => notices.push(t),
    now: o.timer && (() => o.timer!.t),
    busy: id => !!o.busy?.has(id),
    // previas: the last conversation in each folder (cwd → its resumed id)
    resume: async (roomId, cwd, prompt) => { const id = o.previous?.[cwd]; if (id) resumed.push({ roomId, cwd, prompt, id }); return id; },
  };
  return { c, notified, fresh, notices, resumed, origins, senders, nows };
}

describe('mensajes entre salas', () => {
  beforeEach(() => { forgetLimits(); forgetThreads(); });

  it('sin clave, una conversación nueva con el habitante en su copia principal, aunque tenga otra abierta', async () => {
    const x = ctx({ openSessions: { 'express/ABC-1': 'open' } });
    const r = await sendToRoom(x.c, 'tareas', { room: 'app-web', message: '  Investiga los saltos del bloqueo de LTD  ' });
    expect(r.ok).toBe(true);
    expect(x.notified).toEqual([]);
    expect(x.fresh).toHaveLength(1);
    expect(x.fresh[0]).toMatchObject({ roomId: 'express', cwd: undefined });
    // de quién viene, el mensaje y cómo contestar
    expect(x.fresh[0].prompt).toContain('Logística');
    // the prompt and the answer name rooms and tasks, never a dweller (a character the game draws, not the session)
    const names = /Remi|Pilar|Inés/;
    expect(x.fresh[0].prompt).not.toMatch(names);
    expect(r.text).not.toMatch(names);
    expect(x.fresh[0].prompt).toContain('\nInvestiga los saltos del bloqueo de LTD\n');
    expect(x.fresh[0].prompt).toContain('tareas');
    expect(x.notices[0]).toContain('Logística → app-web: Investiga los saltos');
  });

  it('to a GitHub repo with no room: the Overseer is offered «Open room» and it is delivered there once it exists; one with a room gets it now', async () => {
    const x = ctx(), offers: { repo: string; deliver: (roomId: string) => void }[] = [];
    x.c.offerRoom = (repo, deliver) => offers.push({ repo, deliver });
    x.c.roomOfRepo = repo => repo.toLowerCase() === 'feverup/express' ? 'express' : undefined;
    const r = await sendToRoom(x.c, 'tareas', { room: 'feverup/new-repo', message: 'Read the API' });
    expect(r.ok).toBe(true);
    expect(r.text).toContain('feverup/new-repo');
    expect(offers.map(o => o.repo)).toEqual(['feverup/new-repo']);
    expect(x.fresh).toEqual([]);
    offers[0].deliver('pagos');
    await new Promise(ok => setTimeout(ok, 0));
    expect(x.fresh[0]).toMatchObject({ roomId: 'pagos' });
    expect(x.fresh[0].prompt).toContain('Read the API');
    expect((await sendToRoom(x.c, 'tareas', { room: 'FeverUp/express', message: 'b' })).ok).toBe(true);
    expect(x.fresh[1]).toMatchObject({ roomId: 'express' });
    expect(offers).toHaveLength(1);
    // a plain name with no room is still an error
    expect((await sendToRoom(x.c, 'tareas', { room: 'nowhere', message: 'c' })).ok).toBe(false);
  });

  it('con clave, a la conversación abierta de esa tarea en la sala', async () => {
    const x = ctx({ openSessions: { 'pagos/ABC-4375': 'ses-tarea' } });
    const r = await sendToRoom(x.c, 'express', { room: 'pagos', key: 'abc-4375', message: 'El endpoint cambia de nombre' });
    expect(r.ok).toBe(true);
    expect(x.fresh).toEqual([]);
    expect(x.notified).toHaveLength(1);
    expect(x.notified[0].sessionId).toBe('ses-tarea');
    expect(x.notified[0].text).toContain('ABC-4375');
  });

  it('con clave y sin conversación abierta, una nueva en el worktree de la tarea; sin worktree, en uno nuevo con la clave', async () => {
    const x = ctx({ worktrees: { 'pagos/ABC-1': '/repos/pagos/.claude/worktrees/ABC-1' } });
    await sendToRoom(x.c, 'express', { room: 'pagos', key: 'ABC-1', message: 'a' });
    const r = await sendToRoom(x.c, 'tareas', { room: 'pagos', key: 'ABC-321', message: 'ABC-321 — Weekend bundle: open a PR\nmore' });
    expect(x.fresh[0]).toMatchObject({ cwd: '/repos/pagos/.claude/worktrees/ABC-1', worktree: undefined });
    expect(x.fresh[1].cwd).toBeUndefined();
    // la clave una sola vez y el asunto: así taskWorktree lo encuentra para los siguientes mensajes de la tarea
    expect(x.fresh[1].worktree).toMatch(/^shelter-abc-321-weekend-bundle-open[a-z0-9-]*-[0-9a-z]{4}$/);
    expect(taskWorktree([{ path: '/repos/pagos/.claude/worktrees/' + x.fresh[1].worktree, main: false } as any], 'ABC-321')).toBeDefined();
    expect(r.text).toContain('worktree nuevo');
  });

  it('con clave en una sala cuya carpeta no es un repo git: a su copia principal, y la respuesta lo dice', async () => {
    const x = ctx({ noGit: true });
    const r = await sendToRoom(x.c, 'express', { room: 'tareas', key: 'WS-1', message: 'Revisa el CI' });
    expect(r.ok).toBe(true);
    expect(x.fresh[0].worktree).toMatch(/^shelter-ws-1-/);
    expect(r.text).toContain('no es un repo git');
    expect(r.text).not.toContain('worktree nuevo');
  });

  it('sin clave, nunca un worktree', async () => {
    const x = ctx();
    await sendToRoom(x.c, 'tareas', { room: 'pagos', message: 'Revisa el plan' });
    expect(x.fresh[0]).toMatchObject({ cwd: undefined, worktree: undefined });
  });

  it('dentro de la misma sala: con clave, al holograma de la tarea, con aviso', async () => {
    const x = ctx({ worktrees: { 'express/ABC-9': '/repos/app-web/.claude/worktrees/abc-9' } });
    const r = await sendToRoom(x.c, 'express', { room: 'express', key: 'ABC-9', message: 'Añade los avisos de CI' }, 'ses-supervisor');
    expect(r.ok).toBe(true);
    expect(x.fresh).toEqual([expect.objectContaining({ roomId: 'express', cwd: '/repos/app-web/.claude/worktrees/abc-9' })]);
    expect(x.notices[0]).toContain('app-web → app-web: Añade los avisos de CI');
    // sin clave, otra conversación en la copia principal de la sala
    const y = ctx();
    expect((await sendToRoom(y.c, 'express', { room: 'express', message: 'Revisa el README' }, 'ses-supervisor')).ok).toBe(true);
    expect(y.fresh[0]).toMatchObject({ roomId: 'express', cwd: undefined, worktree: undefined });
  });

  it('with a thread: one conversation per room and thread in the main copy, reused while open, never the sender; without one, always new', async () => {
    const closed = new Set<string>(), timer = { t: 1_000_000 };
    const x = ctx({ closed, timer, openSessions: { 'express/ABC-1': 'open' } });
    const r1 = await sendToRoom(x.c, 'express', { room: 'express', message: 'a', thread: 'Cleanup' }, 'holo-a');
    expect(r1.ok).toBe(true);
    expect(x.fresh).toEqual([expect.objectContaining({ roomId: 'express', cwd: undefined, worktree: undefined })]);
    expect(x.fresh[0].prompt).toContain('cleanup');
    const r2 = await sendToRoom(x.c, 'express', { room: 'express', message: 'b', thread: 'cleanup' }, 'holo-b');
    expect(r2.ok).toBe(true); expect(x.fresh).toHaveLength(1);
    expect(x.notified).toEqual([expect.objectContaining({ sessionId: 'nueva' })]);
    expect(r2.text).toContain('cleanup');
    // another room and another thread are other conversations
    await sendToRoom(x.c, 'express', { room: 'pagos', message: 'c', thread: 'cleanup' });
    await sendToRoom(x.c, 'express', { room: 'express', message: 'd', thread: 'deps' }, 'holo-a');
    expect(x.fresh).toHaveLength(3);
    // the thread's own conversation sending to it: a new one, which takes the thread over
    timer.t += 61_000;
    await sendToRoom(x.c, 'express', { room: 'express', message: 'e', thread: 'cleanup' }, 'nueva');
    expect(x.fresh).toHaveLength(4);
    await sendToRoom(x.c, 'express', { room: 'express', message: 'f', thread: 'cleanup' }, 'holo-f');
    expect(x.notified.at(-1)?.sessionId).toBe('nueva-4');
    // closed: the next one starts a new one, which becomes the thread's
    closed.add('nueva-4');
    await sendToRoom(x.c, 'express', { room: 'express', message: 'g', thread: 'cleanup' }, 'holo-g');
    expect(x.fresh).toHaveLength(5);
    timer.t += 61_000;
    await sendToRoom(x.c, 'express', { room: 'express', message: 'h', thread: 'cleanup' }, 'holo-h');
    expect(x.notified.at(-1)?.sessionId).toBe('nueva-5');
    // without key or thread, nothing changes: a new one each time
    await sendToRoom(x.c, 'express', { room: 'express', message: 'i' }, 'holo-i');
    expect(x.fresh).toHaveLength(6);
    // not with a key, and only slugs
    expect((await sendToRoom(x.c, 'pagos', { room: 'express', message: 'j', key: 'ABC-1', thread: 'cleanup' })).ok).toBe(false);
    expect((await sendToRoom(x.c, 'pagos', { room: 'express', message: 'j', thread: 'lo de ayer' })).ok).toBe(false);
  });

  it('without key or thread: the sender conversation\'s next messages to that room continue in the one that got the first, and replies come back to it', async () => {
    const closed = new Set<string>(), timer = { t: 1_000_000 };
    const x = ctx({ closed, timer });
    const r1 = await sendToRoom(x.c, 'express', { room: 'pagos', message: 'a' }, 'ses-a');
    expect(r1.text).toContain('conversación nueva');
    const r2 = await sendToRoom(x.c, 'express', { room: 'pagos', message: 'b' }, 'ses-a');
    expect(x.fresh).toHaveLength(1);
    expect(x.notified).toEqual([expect.objectContaining({ sessionId: 'nueva' })]);
    expect(r2.text).toContain('mensaje anterior');
    // the receiver replies to the sender's room: to the conversation that wrote, not a new one
    const r3 = await sendToRoom(x.c, 'pagos', { room: 'app-web', message: 'done' }, 'nueva');
    expect(x.notified.at(-1)?.sessionId).toBe('ses-a');
    expect(r3.text).toContain('te escribió');
    expect(x.fresh).toHaveLength(1);
    // another sender conversation of the same room: the conversation the two rooms already talk in
    await sendToRoom(x.c, 'express', { room: 'pagos', message: 'c' }, 'ses-b');
    expect(x.notified.at(-1)?.sessionId).toBe('nueva');
    // another room, or another sender room with no conversation: new ones
    await sendToRoom(x.c, 'express', { room: 'tareas', message: 'd' }, 'ses-a');
    await sendToRoom(x.c, 'tareas', { room: 'pagos', message: 'e' });
    expect(x.fresh).toHaveLength(3);
    // a key or a thread keep their own routing
    timer.t += 61_000;
    await sendToRoom(x.c, 'express', { room: 'pagos', message: 'f', key: 'ABC-2' }, 'ses-a');
    await sendToRoom(x.c, 'express', { room: 'pagos', message: 'g', thread: 'deps' }, 'ses-a');
    expect(x.fresh).toHaveLength(5);
    // closed: a new one, which the next messages then follow
    closed.add('nueva');
    await sendToRoom(x.c, 'express', { room: 'pagos', message: 'h' }, 'ses-a');
    expect(x.fresh).toHaveLength(6);
    timer.t += 61_000;
    await sendToRoom(x.c, 'express', { room: 'pagos', message: 'i' }, 'ses-a');
    expect(x.notified.at(-1)?.sessionId).toBe('nueva-6');
  });

  it('same room without key: never the sender\'s own conversation', async () => {
    const x = ctx();
    await sendToRoom(x.c, 'express', { room: 'express', message: 'a' }, 'holo-a');
    // the new conversation writing back to its room: to holo-a, and holo-a's next one to the new one
    await sendToRoom(x.c, 'express', { room: 'express', message: 'b' }, 'nueva');
    expect(x.notified).toEqual([expect.objectContaining({ sessionId: 'holo-a' })]);
    await sendToRoom(x.c, 'express', { room: 'express', message: 'c' }, 'holo-a');
    expect(x.notified.at(-1)?.sessionId).toBe('nueva');
    expect(x.fresh).toHaveLength(1);
  });

  it('without key, from a conversation in a task worktree to another room: that room\'s conversation or worktree for the task', async () => {
    const x = ctx({ openSessions: { 'pagos/ABC-7': 'pagos-abc7' }, worktrees: { 'tareas/ABC-7': '/repos/tareas/.claude/worktrees/shelter-abc-7-x-1a2b' } });
    x.c.worktreeOfSession = async (_room, sess) => sess === 'holo-abc7' ? { path: '/repos/app-web/.claude/worktrees/shelter-abc-7-bundle-9z9z', branch: 'worktree-shelter-abc-7-bundle-9z9z', local: false, main: '/repos/app-web' } : undefined;
    // its open conversation there, framed as the task's, and the answer says where the key came from
    const r1 = await sendToRoom(x.c, 'express', { room: 'pagos', message: 'a' }, 'holo-abc7');
    expect(x.notified).toEqual([expect.objectContaining({ sessionId: 'pagos-abc7' })]);
    expect(x.notified[0].text).toContain('tarea ABC-7');
    expect(r1.text).toContain('ABC-7');
    expect(r1.text).toContain('Sin key');
    // none open: its worktree there
    await sendToRoom(x.c, 'express', { room: 'tareas', message: 'b' }, 'holo-abc7');
    expect(x.fresh[0]).toMatchObject({ roomId: 'tareas', cwd: '/repos/tareas/.claude/worktrees/shelter-abc-7-x-1a2b' });
    // a room without the task: its main copy, never a new worktree
    const y = ctx();
    y.c.worktreeOfSession = x.c.worktreeOfSession;
    const r2 = await sendToRoom(y.c, 'express', { room: 'pagos', message: 'c' }, 'holo-abc7');
    expect(y.fresh[0]).toMatchObject({ cwd: undefined, worktree: undefined });
    expect(r2.text).not.toContain('Sin key');
  });

  it('without key, a reply still goes to the conversation that wrote; the same room and a main-copy sender are unchanged', async () => {
    const x = ctx({ openSessions: { 'pagos/ABC-7': 'pagos-abc7', 'express/ABC-7': 'holo-abc7' } });
    x.c.worktreeOfSession = async (_room, sess) => sess === 'holo-abc7' ? { path: '/repos/app-web/.claude/worktrees/shelter-abc-7-bundle-9z9z', branch: 'worktree-shelter-abc-7-bundle-9z9z', local: false, main: '/repos/app-web' } : undefined;
    // pagos' main copy asks the task worktree, which answers without key: back to the asker, not to pagos' ABC-7
    await sendToRoom(x.c, 'pagos', { room: 'app-web', message: 'question', key: 'ABC-7' }, 'pagos-main');
    const r = await sendToRoom(x.c, 'express', { room: 'pagos', message: 'answer' }, 'holo-abc7');
    expect(x.notified.at(-1)).toMatchObject({ sessionId: 'pagos-main' });
    expect(x.notified.at(-1)?.text).not.toContain('ABC-7');
    expect(r.text).toContain('te escribió');
    // to its own room, where the task's open conversation is itself: a new conversation in the main copy, as before
    const n = x.fresh.length;
    await sendToRoom(x.c, 'express', { room: 'express', message: 'b' }, 'holo-abc7');
    expect(x.fresh.slice(n)).toEqual([expect.objectContaining({ roomId: 'express', cwd: undefined, worktree: undefined })]);
    // from another of its conversations: pagos' main copy that the two rooms already talk in, not a new one
    await sendToRoom(x.c, 'express', { room: 'pagos', message: 'c' }, 'ses-principal');
    expect(x.notified.at(-1)).toMatchObject({ sessionId: 'pagos-main' });
    expect(x.fresh.slice(n)).toHaveLength(1);
  });

  it('with the key the question came with, a reply goes back to the asker; another key or room goes to others', async () => {
    const x = ctx({ openSessions: { 'pagos/ABC-7': 'pagos-abc7', 'express/ABC-7': 'holo-abc7', 'pagos/ABC-8': 'pagos-abc8' } });
    await sendToRoom(x.c, 'pagos', { room: 'app-web', message: 'question', key: 'ABC-7' }, 'pagos-main');
    // the question tells the receiver how to reply: the room and the key
    expect(x.notified.at(-1)?.text).toContain('room «pagos» y key «ABC-7»');
    const r = await sendToRoom(x.c, 'express', { room: 'pagos', message: 'answer', key: 'abc-7' }, 'holo-abc7');
    expect(r.ok).toBe(true);
    expect(x.notified.at(-1)).toMatchObject({ sessionId: 'pagos-main' });
    expect(x.notified.at(-1)?.text).not.toContain('ABC-7');
    expect(r.text).toContain('te escribió');
    // and the asker's answer with that key comes back to the same conversation
    await sendToRoom(x.c, 'pagos', { room: 'app-web', message: 'thanks', key: 'ABC-7' }, 'pagos-main');
    expect(x.notified.at(-1)).toMatchObject({ sessionId: 'holo-abc7' });
    // another key, or another room with the same key: routed by the key
    await sendToRoom(x.c, 'express', { room: 'pagos', message: 'other', key: 'ABC-8' }, 'holo-abc7');
    expect(x.notified.at(-1)).toMatchObject({ sessionId: 'pagos-abc8' });
    await sendToRoom(x.c, 'express', { room: 'tareas', message: 'c', key: 'ABC-7' }, 'holo-abc7');
    expect(x.fresh.at(-1)).toMatchObject({ roomId: 'tareas' });
  });

  it('in its own room, a reply with the task key reaches the main copy that asked, not the sender itself', async () => {
    const x = ctx({ openSessions: { 'express/ABC-7': 'holo-abc7' } });
    await sendToRoom(x.c, 'express', { room: 'express', message: 'do it', key: 'ABC-7' }, 'express-main');
    const r = await sendToRoom(x.c, 'express', { room: 'express', message: 'done', key: 'ABC-7' }, 'holo-abc7');
    expect(r).toMatchObject({ ok: true });
    expect(x.notified.at(-1)).toMatchObject({ sessionId: 'express-main' });
    // without a question to answer, the task's own conversation still can't write to itself
    forgetThreads();
    expect(await sendToRoom(x.c, 'express', { room: 'express', message: 'again', key: 'ABC-7' }, 'holo-abc7')).toMatchObject({ ok: false, permanent: true });
  });

  it('a compare reviewer is never the way back: a reply to its room goes by key, or to that room\'s main copy', async () => {
    // tareas plays the Review room: three resumed reviewers send their reviews to the app-web task conversation
    const timer = { t: 1_000_000 };
    const x = ctx({ timer, openSessions: { 'express/MUSIC-1070': 'spots-1070' } });
    x.c.replyable = id => !id.startsWith('reviewer-');
    for (const r of ['reviewer-3', 'reviewer-4', 'reviewer-5']) await sendToRoom(x.c, 'tareas', { room: 'app-web', message: `review ${r}`, key: 'MUSIC-1070', purpose: 'result' }, r);
    // the receiver is told its reply reaches the room, not the reviewer
    expect(x.notified.at(-1)?.text).toContain('revisor de solo lectura');
    const r = await sendToRoom(x.c, 'express', { room: 'Logística', message: 'thanks, no changes', key: 'MUSIC-1070' }, 'spots-1070');
    expect(r.ok).toBe(true);
    expect(x.notified.map(n => n.sessionId)).not.toContain(expect.stringMatching(/^reviewer-/));
    expect(x.fresh.at(-1)).toMatchObject({ roomId: 'tareas' });
    // a reply to a real conversation of that room still comes back to it, and a later reviewer doesn't take its place
    timer.t += 61_000;
    await sendToRoom(x.c, 'tareas', { room: 'app-web', message: 'review in its copy', key: 'MUSIC-1070' }, 'review-pr');
    await sendToRoom(x.c, 'express', { room: 'Logística', message: 'answer', key: 'MUSIC-1070' }, 'spots-1070');
    expect(x.notified.at(-1)?.sessionId).toBe('review-pr');
    timer.t += 61_000;
    await sendToRoom(x.c, 'tareas', { room: 'app-web', message: 'review 6', key: 'MUSIC-1070' }, 'reviewer-6');
    const n = x.fresh.length;
    await sendToRoom(x.c, 'express', { room: 'Logística', message: 'answer 6', key: 'MUSIC-1070' }, 'spots-1070');
    expect(x.notified.at(-1)?.sessionId).not.toBe('reviewer-6');
    expect(x.fresh).toHaveLength(n + 1);
  });

  it('the way back to a conversation closed since resumes it, never a new conversation in its main copy', async () => {
    const closed = new Set<string>(), reopened: { id: string; text: string }[] = [];
    const x = ctx({ closed, openSessions: { 'pagos/B2BI-16924': 'pagos-16924' } });
    x.c.reopen = (id, text) => { if (id === 'unknown') return false; reopened.push({ id, text }); return true; };
    await sendToRoom(x.c, 'express', { room: 'pagos', message: 'job', key: 'B2BI-16924', purpose: 'job' }, 'web-main');
    closed.add('web-main');
    const r = await sendToRoom(x.c, 'pagos', { room: 'app-web', message: 'result', purpose: 'result' }, 'pagos-16924');
    expect(reopened).toEqual([expect.objectContaining({ id: 'web-main' })]);
    expect(reopened[0].text).toContain('result');
    expect(r.text).toContain('retomada con su historia');
    expect(x.fresh).toEqual([]);
    // one the game never saw an id for: as before, by the other rules
    await sendToRoom(x.c, 'express', { room: 'pagos', message: 'job 2', key: 'B2BI-16924', purpose: 'job' }, 'unknown');
    closed.add('unknown');
    await sendToRoom(x.c, 'pagos', { room: 'app-web', message: 'result 2', purpose: 'result' }, 'pagos-16924');
    expect(x.fresh).toHaveLength(1);
  });

  it('a conversation closed and resumed (a new id in the game, the same Claude Code id) keeps its routes', async () => {
    const claude: Record<string, string> = { 'k8s-new': 'c-k8s', 'spots-new': 'c-spots' };
    const x = ctx();
    x.c.claudeIdOf = id => claude[id];
    x.c.reopen = () => false;
    // app-web's task asks pagos: a new conversation there («nueva»), which later closes and is resumed as k8s-new
    await sendToRoom(x.c, 'express', { room: 'pagos', message: 'question', purpose: 'question' }, 'spots-new');
    claude.nueva = 'c-k8s';
    const r = await sendToRoom(x.c, 'pagos', { room: 'app-web', message: 'answer', purpose: 'answer' }, 'k8s-new');
    expect(x.notified.at(-1)?.sessionId).toBe('spots-new');
    expect(r.text).toContain('te escribió');
    expect(x.fresh).toHaveLength(1);
  });

  it('a relayed job keeps who it is for: its result without key goes back to the conversation that started the chain', async () => {
    const timer = { t: 1_000_000 };
    const x = ctx({ timer, openSessions: { 'pagos/multiday-e2e': 'pagos-e2e', 'pagos/B2BI-16863': 'pagos-16863' } });
    // app-web's task asks pagos' task; that one relays a job to its own room's other task
    await sendToRoom(x.c, 'express', { room: 'pagos', message: 'question', key: 'multiday-e2e', purpose: 'question' }, 'web-e2e');
    await sendToRoom(x.c, 'pagos', { room: 'pagos', message: 'job', key: 'B2BI-16863', purpose: 'job' }, 'pagos-e2e');
    // the relayed job's results to app-web without key: both to the conversation that started it, never its main copy
    const r1 = await sendToRoom(x.c, 'pagos', { room: 'app-web', message: 'result 1', purpose: 'result' }, 'pagos-16863');
    timer.t += 61_000;
    await sendToRoom(x.c, 'pagos', { room: 'app-web', message: 'result 2', purpose: 'result' }, 'pagos-16863');
    expect(x.notified.slice(-2).map(n => n.sessionId)).toEqual(['web-e2e', 'web-e2e']);
    expect(r1.text).toContain('para la que es el trabajo');
    expect(x.fresh).toEqual([]);
    // to the room that relayed it, the conversation that wrote to it as before
    await sendToRoom(x.c, 'pagos', { room: 'pagos', message: 'done', purpose: 'result' }, 'pagos-16863');
    expect(x.notified.at(-1)?.sessionId).toBe('pagos-e2e');
    // a result reaching a conversation doesn't change who it works for; a new job from elsewhere does
    await sendToRoom(x.c, 'express', { room: 'pagos', message: 'thanks', key: 'B2BI-16863', purpose: 'answer' }, 'web-other');
    timer.t += 61_000;
    await sendToRoom(x.c, 'pagos', { room: 'app-web', message: 'result 3', purpose: 'result' }, 'pagos-16863');
    expect(x.notified.at(-1)?.sessionId).toBe('web-other');
    forgetThreads();
    await sendToRoom(x.c, 'tareas', { room: 'pagos', message: 'job', key: 'B2BI-16863', purpose: 'job' }, 'tareas-main');
    timer.t += 61_000;
    await sendToRoom(x.c, 'pagos', { room: 'Logística', message: 'result', purpose: 'result' }, 'pagos-16863');
    expect(x.notified.at(-1)?.sessionId).toBe('tareas-main');
  });

  it('without key, from a task worktree to its own room: the task\'s open conversation when it is another one', async () => {
    const x = ctx({ openSessions: { 'express/ABC-7': 'holo-abc7' } });
    x.c.worktreeOfSession = async (_room, sess) => ['holo-abc7', 'holo-otra'].includes(sess) ? { path: '/repos/app-web/.claude/worktrees/shelter-abc-7-bundle-9z9z', branch: 'worktree-shelter-abc-7-bundle-9z9z', local: false, main: '/repos/app-web' } : undefined;
    const r = await sendToRoom(x.c, 'express', { room: 'express', message: 'a' }, 'holo-otra');
    expect(r.ok).toBe(true);
    expect(x.notified).toEqual([expect.objectContaining({ sessionId: 'holo-abc7' })]);
    expect(x.notified[0].text).toContain('tarea ABC-7');
    expect(r.text).toContain('Sin key');
    expect(x.fresh).toEqual([]);
  });

  it('without key, from another room: its open main-copy conversation already talking with that room, queued if busy; none open, a new one', async () => {
    const closed = new Set<string>(), busy = new Set<string>(), timer = { t: 1_000_000 };
    const x = ctx({ closed, busy, timer });
    x.c.worktreeOfSession = async (_room, sess) => sess.startsWith('holo-') ? { path: '/repos/x/.claude/worktrees/shelter-abc-7-x-1a2b', branch: 'b', local: false, main: '/repos/x' } : undefined;
    // two conversations of one room, a day apart, about the same PR: one conversation there
    await sendToRoom(x.c, 'express', { room: 'pagos', message: 'PR #12 needs a rebase' }, 'ses-1');
    busy.add('nueva');
    const r = await sendToRoom(x.c, 'express', { room: 'pagos', message: 'PR #12 again' }, 'ses-2');
    expect(x.fresh).toHaveLength(1);
    expect(x.notified.at(-1)).toMatchObject({ sessionId: 'nueva' });
    expect(x.nows.at(-1)).toBe(true);
    expect(r.text).toContain('ya habla con app-web');
    // the other way round: pagos' main copy writing to express is the conversation express' messages then reach
    timer.t += 61_000;
    await sendToRoom(x.c, 'tareas', { room: 'pagos', message: 'q' }, 'tareas-1');
    expect(x.fresh).toHaveLength(2);
    await sendToRoom(x.c, 'pagos', { room: 'tareas', message: 'a question' }, 'pagos-main');
    expect(x.notified.at(-1)).toMatchObject({ sessionId: 'tareas-1' });
    await sendToRoom(x.c, 'tareas', { room: 'pagos', message: 'answer' }, 'tareas-2');
    expect(x.notified.at(-1)).toMatchObject({ sessionId: 'pagos-main' });
    // a conversation in a task worktree is never the pair's: the next one from elsewhere doesn't go there
    forgetThreads();   // the routes are the module's: y starts with none
    const y = ctx({ openSessions: { 'pagos/ABC-7': 'holo-pagos' } });
    y.c.worktreeOfSession = x.c.worktreeOfSession;
    await sendToRoom(y.c, 'express', { room: 'pagos', message: 'task', key: 'ABC-7' }, 'ses-1');
    await sendToRoom(y.c, 'pagos', { room: 'express', message: 'reply' }, 'holo-pagos');
    await sendToRoom(y.c, 'express', { room: 'pagos', message: 'other' }, 'ses-3');
    expect(y.fresh).toEqual([expect.objectContaining({ roomId: 'pagos', cwd: undefined, worktree: undefined })]);
    // closed: a new one, which becomes the pair's
    forgetThreads();
    await sendToRoom(x.c, 'express', { room: 'pagos', message: 'a' }, 'ses-4');
    closed.add('nueva-3');
    timer.t += 61_000;
    await sendToRoom(x.c, 'express', { room: 'pagos', message: 'b' }, 'ses-5');
    timer.t += 61_000;
    await sendToRoom(x.c, 'express', { room: 'pagos', message: 'c' }, 'ses-6');
    expect(x.fresh).toHaveLength(4);
    expect(x.notified.at(-1)).toMatchObject({ sessionId: 'nueva-4' });
    // inside one room nothing changes: a new conversation each time
    const z = ctx();
    await sendToRoom(z.c, 'express', { room: 'express', message: 'a' }, 'ses-1');
    await sendToRoom(z.c, 'express', { room: 'express', message: 'b' }, 'ses-2');
    expect(z.fresh).toHaveLength(2);
  });

  it('two messages at once to the same room: the second sees the first one\'s start, never a second conversation', async () => {
    const x = ctx();
    const start = x.c.start;
    x.c.start = async (...a) => { await new Promise(ok => setTimeout(ok, 20)); return start(...a); };
    const [a, b] = await Promise.all([
      sendToRoom(x.c, 'express', { room: 'pagos', message: 'a' }, 'ses-1'),
      sendToRoom(x.c, 'express', { room: 'pagos', message: 'b' }, 'ses-2'),
    ]);
    expect(a.ok && b.ok).toBe(true);
    expect(x.fresh).toHaveLength(1);
    expect(x.notified).toEqual([expect.objectContaining({ sessionId: 'nueva' })]);
    // and with a key, in a room with no git
    const y = ctx({ noGit: true });
    const startY = y.c.start;
    y.c.start = async (...a) => { await new Promise(ok => setTimeout(ok, 20)); return startY(...a); };
    await Promise.all([1, 2].map(i => sendToRoom(y.c, 'express', { room: 'tareas', key: 'B2BI-1', message: String(i) }, `ses-${i}`)));
    expect(y.fresh).toHaveLength(1);
    expect(y.notified).toHaveLength(1);
  });

  it('with a key, in a room with no git: that key\'s open conversation there, as a task\'s; another key or once closed, a new one', async () => {
    const closed = new Set<string>(), timer = { t: 1_000_000 };
    const x = ctx({ noGit: true, closed, timer });
    await sendToRoom(x.c, 'pagos', { room: 'tareas', key: 'B2BI-16867', message: 'a' });
    const r = await sendToRoom(x.c, 'express', { room: 'tareas', key: 'b2bi-16867', message: 'b' });
    expect(x.fresh).toHaveLength(1);
    expect(x.notified).toEqual([expect.objectContaining({ sessionId: 'nueva' })]);
    expect(x.notified[0].text).toContain('tarea B2BI-16867');
    expect(r.text).toContain('B2BI-16867');
    await sendToRoom(x.c, 'express', { room: 'tareas', key: 'B2BI-16924', message: 'c' });
    expect(x.fresh).toHaveLength(2);
    closed.add('nueva');
    timer.t += 61_000;
    await sendToRoom(x.c, 'express', { room: 'tareas', key: 'B2BI-16867', message: 'd' });
    await sendToRoom(x.c, 'express', { room: 'tareas', key: 'B2BI-16867', message: 'e' });
    expect(x.fresh).toHaveLength(3);
    expect(x.notified.at(-1)).toMatchObject({ sessionId: 'nueva-3' });
  });

  it('a reply reaches the conversation that wrote, never a new one while it is open, even with the pair\'s talk elsewhere', async () => {
    const busy = new Set<string>(['ses-a']);
    const x = ctx({ busy });
    await sendToRoom(x.c, 'express', { room: 'pagos', message: 'q1' }, 'ses-a');
    await sendToRoom(x.c, 'express', { room: 'pagos', message: 'q2', key: 'ABC-1' }, 'ses-b');
    // both replies from pagos: each to its asker, busy or not, none started
    await sendToRoom(x.c, 'pagos', { room: 'app-web', message: 'r1', important: true }, 'nueva');
    expect(x.notified.at(-1)).toMatchObject({ sessionId: 'ses-a' });
    await sendToRoom(x.c, 'pagos', { room: 'app-web', message: 'r2', key: 'ABC-1' }, 'nueva-2');
    expect(x.notified.at(-1)).toMatchObject({ sessionId: 'ses-b' });
    expect(x.fresh).toHaveLength(2);
  });

  it('request_worktree_cleanup from a conversation on a helper machine never touches this computer\'s worktree of the same path', async () => {
    const x = ctx();
    x.c.worktreeOfSession = async () => ({ path: '/repos/app-web/.claude/worktrees/a', branch: 'worktree-a', local: true, main: '/repos/app-web' });
    x.c.machineOf = sess => (sess === 'holo-a' ? 'Ideapad' : undefined);
    const r = await requestCleanup(x.c, 'express', 'holo-a', 'merged');
    expect(r.ok).toBe(false);
    expect(r.text).toContain('Ideapad');
    expect(x.fresh).toEqual([]);
  });

  it('request_worktree_cleanup: the game writes the request from the sender\'s worktree and sends it through its room\'s cleanup thread', async () => {
    const x = ctx();
    x.c.worktreeOfSession = async (_room, sess) => sess === 'holo-a' ? { path: '/repos/app-web/.claude/worktrees/a', branch: 'worktree-a', local: true, main: '/repos/app-web' }
      : sess === 'holo-b' ? { path: '/repos/app-web/.claude/worktrees/b', branch: 'worktree-b', local: false, main: '/repos/app-web' } : undefined;
    expect((await requestCleanup(x.c, 'express', 'ses-principal')).ok).toBe(false);
    const r = await requestCleanup(x.c, 'express', 'holo-a', 'PR #12 merged');
    expect(r.ok).toBe(true);
    expect(x.fresh[0]).toMatchObject({ roomId: 'express', cwd: undefined, worktree: undefined });
    expect(x.fresh[0].prompt).toContain('/repos/app-web/.claude/worktrees/a');
    expect(x.fresh[0].prompt).toContain('`local`');
    expect(x.fresh[0].prompt).toContain('PR #12 merged');
    await requestCleanup(x.c, 'express', 'holo-b');
    expect(x.fresh).toHaveLength(1);
    expect(x.notified[0]).toMatchObject({ sessionId: 'nueva' });
    expect(x.notified[0].text).toContain('worktree-b');
    expect(x.notified[0].text).not.toContain('`local`');
  });

  it('request_worktree_cleanup with the game\'s own cleanup: no conversation; its fallback tells the thread why', async () => {
    const x = ctx(), asked: any[] = [];
    x.c.worktreeOfSession = async (_room, sess) => sess === 'holo-a' ? { path: '/repos/app-web/.claude/worktrees/a', branch: 'worktree-a', local: true, main: '/repos/app-web' } : undefined;
    x.c.cleanup = { request: async p => { asked.push(p); return { ok: true, text: 'queued' }; } };
    expect(await requestCleanup(x.c, 'express', 'holo-a', ' note ')).toEqual({ ok: true, text: 'queued' });
    expect(asked).toEqual([{ roomId: 'express', room: expect.any(String), main: '/repos/app-web', path: '/repos/app-web/.claude/worktrees/a', branch: 'worktree-a', local: true, note: 'note' }]);
    expect(x.fresh).toEqual([]); expect(x.notified).toEqual([]);
    await cleanupThread(x.c, 'express', { path: '/repos/app-web/.claude/worktrees/a', branch: 'worktree-a', local: true }, undefined, 'the main copy is dirty', true);
    expect(x.fresh[0].prompt).toContain('the main copy is dirty');
    expect(x.fresh[0].prompt).not.toContain('First merge');
  });

  it('nunca a la propia conversación: la que envía ya es la de esa tarea', async () => {
    const x = ctx({ openSessions: { 'express/ABC-9': 'ses-tarea' } });
    const r = await sendToRoom(x.c, 'express', { room: 'express', key: 'ABC-9', message: 'a' }, 'ses-tarea');
    expect(r.ok).toBe(false); expect(r.text).toContain('ABC-9');
    expect(x.notified).toEqual([]);
    // otra conversación de la misma sala sí se la pasa a la de la tarea
    expect((await sendToRoom(x.c, 'express', { room: 'express', key: 'ABC-9', message: 'a' }, 'ses-supervisor')).ok).toBe(true);
    expect(x.notified[0].sessionId).toBe('ses-tarea');
  });

  it('to a busy receiver: an important one is held for its turn to end; any other goes into its queue at once', async () => {
    const x = ctx({ openSessions: { 'pagos/ABC-8': 'ses-tarea' }, busy: new Set(['ses-tarea']) });
    const held = await sendToRoom(x.c, 'express', { room: 'pagos', key: 'ABC-8', message: 'para después', important: true }, 'ses-express');
    expect(held.text).toContain('espera a que acabe su turno');
    const now = await sendToRoom(x.c, 'tareas', { room: 'pagos', key: 'ABC-8', message: 'ya' });
    expect(now.text).not.toContain('espera a que acabe');
    expect(x.notified.map(a => a.sessionId)).toEqual(['ses-tarea', 'ses-tarea']);
    expect(x.nows).toEqual([false, true]);
  });

  it('with a key, important and its conversation busy: held for its turn to end, framed as an outside request, from the sender, and the answer says so', async () => {
    const busy = new Set(['ses-tarea']);
    const x = ctx({ openSessions: { 'pagos/ABC-7': 'ses-tarea' }, busy });
    const r = await sendToRoom(x.c, 'express', { room: 'pagos', key: 'ABC-7', message: '¿Qué versión del contrato usas?', important: true }, 'ses-express');
    expect(r.ok).toBe(true);
    expect(r.text).toContain('espera a que acabe su turno');
    expect(x.fresh).toEqual([]);
    expect(x.notified).toEqual([{ sessionId: 'ses-tarea', text: expect.stringContaining('¿Qué versión del contrato usas?') }]);
    expect(x.notified[0].text).toContain('fuera de lo que estás haciendo');
    // the receiver shows who sent it, and the sender's conversation is passed along (its ⏰ list shows it while it waits)
    expect(x.origins).toEqual([{ kind: 'room', roomId: 'express', room: 'app-web' }]);
    expect(x.senders).toEqual(['ses-express']);
    // the next one too, to the same conversation; once idle, no longer held
    await sendToRoom(x.c, 'express', { room: 'pagos', key: 'ABC-7', message: 'approved', important: true }, 'ses-express');
    busy.clear();
    const r3 = await sendToRoom(x.c, 'tareas', { room: 'pagos', key: 'ABC-7', message: 'otra cosa' });
    expect(r3.text).not.toContain('espera a que acabe');
    expect(x.notified.map(a => a.sessionId)).toEqual(['ses-tarea', 'ses-tarea', 'ses-tarea']);
    // its reply without a key goes back to the sender conversation
    await sendToRoom(x.c, 'pagos', { room: 'express', message: 'Uso la v1' }, 'ses-tarea');
    expect(x.notified.at(-1)!.sessionId).toBe('ses-express');
  });

  it('with a key and none open: the last conversation in the task\'s worktree, resumed; with none there, a new one in it', async () => {
    const wt = '/repos/pagos/.claude/worktrees/ABC-5';
    const x = ctx({ worktrees: { 'pagos/ABC-5': wt, 'pagos/ABC-6': '/repos/pagos/.claude/worktrees/ABC-6' }, previous: { [wt]: 'retomada' } });
    const r = await sendToRoom(x.c, 'express', { room: 'pagos', key: 'ABC-5', message: 'Rebase sobre main' }, 'ses-express');
    expect(r.text).toContain('retomando su última conversación');
    expect(x.resumed).toEqual([{ roomId: 'pagos', cwd: wt, prompt: expect.stringContaining('Rebase sobre main'), id: 'retomada' }]);
    expect(x.resumed[0].prompt).toContain('fuera de lo que estás haciendo');
    expect(x.fresh).toEqual([]);
    // its replies come back to the sender
    await sendToRoom(x.c, 'pagos', { room: 'express', message: 'done' }, 'retomada');
    expect(x.notified.at(-1)!.sessionId).toBe('ses-express');
    await sendToRoom(x.c, 'express', { room: 'pagos', key: 'ABC-6', message: 'a' });
    expect(x.fresh[0]).toMatchObject({ cwd: '/repos/pagos/.claude/worktrees/ABC-6' });
  });

  it('only task messages are framed as outside requests', async () => {
    const x = ctx();
    await sendToRoom(x.c, 'express', { room: 'pagos', message: 'a' });
    expect(x.fresh[0].prompt).not.toContain('fuera de lo que estás haciendo');
  });

  it('with a descriptive slug key: kept as written, a new worktree named after it alone, found again by exact key', async () => {
    const x = ctx({ openSessions: { 'pagos/preflight-popover': 'ses-slug' } });
    await sendToRoom(x.c, 'express', { room: 'pagos', key: 'preflight-popover', message: 'a' });
    expect(x.notified[0].sessionId).toBe('ses-slug');
    expect(x.notified[0].text).toContain('preflight-popover');
    const r = await sendToRoom(x.c, 'tareas', { room: 'pagos', key: 'Holo-Front-Edge', message: 'Fix the hologram front edge' });
    expect(r.ok).toBe(true);
    expect(x.fresh[0].worktree).toMatch(/^shelter-holo-front-edge--[0-9a-z]{4}$/);
    const wts = [{ path: '/repos/pagos/.claude/worktrees/' + x.fresh[0].worktree, branch: 'worktree-' + x.fresh[0].worktree, main: false } as any];
    expect(taskWorktree(wts, 'holo-front-edge')).toBeDefined();
    expect(taskWorktree(wts, 'front-edge')).toBeUndefined();
    expect(taskWorktree(wts, 'holo')).toBeUndefined();
  });

  it('a room with no dweller is written to like any other: a new conversation in it', async () => {
    const x = ctx();
    expect((await sendToRoom(x.c, 'express', { room: 'empty', message: 'a' })).ok).toBe(true);
    expect(x.fresh).toEqual([expect.objectContaining({ roomId: 'empty' })]);
  });

  it('rechaza una sala que no existe (con la lista) y una clave que no lo es', async () => {
    const x = ctx();
    const r = await sendToRoom(x.c, 'express', { room: 'none', message: 'a' });
    expect(r.ok).toBe(false); expect(r.text).toContain('pagos (pagos)');
    expect((await sendToRoom(x.c, 'express', { room: 'pagos', key: 'lo de ayer', message: 'a' })).ok).toBe(false);
    expect(x.fresh).toEqual([]);
  });

  it('como mucho 3 por minuto de una sala a otra; los que fallan no cuentan', async () => {
    const timer = { t: 1_000_000 };
    const fail = ctx({ fails: 'Ya hay 4 sesiones vivas', timer });
    const e = await sendToRoom(fail.c, 'express', { room: 'pagos', message: 'x' });
    expect(e.ok).toBe(false); expect(e.text).toContain('Ya hay 4 sesiones vivas');
    const x = ctx({ timer });
    for (let i = 0; i < 3; i++) expect((await sendToRoom(x.c, 'express', { room: 'pagos', message: 'x' })).ok).toBe(true);
    expect((await sendToRoom(x.c, 'express', { room: 'pagos', message: 'x' })).ok).toBe(false);
    expect((await sendToRoom(x.c, 'express', { room: 'tareas', message: 'x' })).ok).toBe(true);   // otra sala, otra cuenta
    timer.t += 61_000;
    expect((await sendToRoom(x.c, 'express', { room: 'pagos', message: 'x' })).ok).toBe(true);
    // the same pair of rooms: the conversation they already talk in; another room, another one
    expect(x.fresh).toHaveLength(2);
    expect(x.notified).toHaveLength(3);
  });

  it('con clave, al worktree que otra conversación acaba de crear (leído de git al momento), no a la copia principal', async () => {
    const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'avisos-')));
    const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@x.example', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@x.example' };
    const g = (...a: string[]) => execFileSync('git', ['-C', dir, ...a], { stdio: 'ignore', env });
    g('init', '-b', 'main'); writeFileSync(path.join(dir, 'a.txt'), 'a'); g('add', '.'); g('commit', '-m', 'a');
    // como main.ts: la lista de worktrees de la carpeta de la sala en cada mensaje
    const x = ctx({ worktreeOfTask: async (_room, key) => taskWorktree(await worktreeList(dir), key) });
    const wt = path.join(path.dirname(dir), path.basename(dir) + '-ws-ci-idioma');
    g('worktree', 'add', '-b', 'ws-1-ci-idioma', wt);
    const r = await sendToRoom(x.c, 'express', { room: 'express', key: 'WS-1', message: 'Traduce los avisos de CI' }, 'ses-supervisor');
    expect(r.ok).toBe(true);
    expect(x.fresh[0]).toMatchObject({ cwd: wt, worktree: undefined });
    expect(r.text).toContain('worktree de WS-1');
  }, 30_000);

  it('a key never resumes a worktree whose folder carries another task, even on a branch named after it', async () => {
    const W = '/repos/feverzoneclient/.claude/worktrees/';
    const wts = [
      { path: '/repos/feverzoneclient', branch: 'main', main: true },
      { path: W + 'shelter-b2bi-16925-task-schedule-0o34', branch: 'feature/B2BI-16867-7-order-pass-days', main: false },
      { path: W + 'shelter-multi-day-pass-e2e--3eqe', branch: 'e2e/B2BI-16867-multi-day-pass-full', main: false },
      { path: W + 'shelter-pack-available-tickets--ul13', branch: 'feature/B2BI-16867-pack-available-tickets', main: false },
    ] as any[];
    const previous = Object.fromEntries(wts.map((w, i) => [w.path, `previa-${i}`]));
    const run = (list: any[]) => { const x = ctx({ previous, worktreeOfTask: async (_room, key) => taskWorktree(list, key) }); return x; };
    // no folder carries it: its own new worktree, nothing resumed
    let x = run(wts);
    await sendToRoom(x.c, 'bridge', { room: 'pagos', key: 'B2BI-16867', message: 'Recreate the worktree' });
    expect(x.resumed).toEqual([]);
    expect(x.fresh[0].worktree).toMatch(/^shelter-b2bi-16867-/);
    // a slug folder that starts with the key: resumed there
    const ktxo = { path: W + 'shelter-b2bi-16867-order-pass-days--ktxo', branch: 'feature/B2BI-16867-7-order-pass-days', main: false };
    x = ctx({ previous: { ...previous, [ktxo.path]: 'ktxo' }, worktreeOfTask: async (_room, key) => taskWorktree([...wts, ktxo], key) });
    const r = await sendToRoom(x.c, 'bridge', { room: 'pagos', key: 'B2BI-16867', message: 'B2BI-16863 answer' });
    expect(x.resumed.map(z => z.cwd)).toEqual([ktxo.path]);
    expect(r.text).toContain('B2BI-16867');
    // two folders carry it: none is resumed or picked; a new conversation in the main copy that says which
    const yo6p = { path: W + 'shelter-b2bi-16867-implement-jira-multi-yo6p', branch: 'feature/B2BI-16867-x', main: false };
    x = ctx({ previous: { ...previous, [ktxo.path]: 'ktxo', [yo6p.path]: 'yo6p' }, worktreeOfTask: async (_room, key) => taskWorktree([...wts, ktxo, yo6p], key) });
    const r2 = await sendToRoom(x.c, 'bridge', { room: 'pagos', key: 'B2BI-16867', message: 'c' });
    expect(x.resumed).toEqual([]);
    expect(x.fresh[0]).toMatchObject({ roomId: 'pagos', cwd: undefined, worktree: undefined });
    expect(x.fresh[0].prompt).toContain(ktxo.path);
    expect(x.fresh[0].prompt).toContain(yo6p.path);
    expect(r2.text).toContain(yo6p.path);
  });

  it('encuentra el worktree de la tarea en los de un repo de verdad (por su rama), nunca la copia principal', async () => {
    const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'avisos-')));
    const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@x.example', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@x.example' };
    const g = (...a: string[]) => execFileSync('git', ['-C', dir, ...a], { stdio: 'ignore', env });
    g('init', '-b', 'feature/ABC-9-principal'); writeFileSync(path.join(dir, 'a.txt'), 'a'); g('add', '.'); g('commit', '-m', 'a');
    const wt = path.join(dir, '.claude', 'worktrees', 'otra-carpeta');
    g('worktree', 'add', '-b', 'feature/ABC-4375-tax-coverage', wt);
    const info = await infoRepo(dir);
    expect(taskWorktree(info.worktrees, 'abc-4375')).toBe(wt);
    expect(taskWorktree(info.worktrees, 'ABC-9')).toBeUndefined();
    expect(taskWorktree(info.worktrees, 'ABC-1')).toBeUndefined();
  }, 30_000);
});

describe('over the per-minute limit', () => {
  beforeEach(() => { forgetLimits(); forgetThreads(); });
  // the real scheduled messages, delivering through sendToRoom like main.ts
  function withScheduled(timer: { t: number }) {
    const x = ctx({ timer }), notices: string[] = [];
    const p = new Scheduled(mkdtempSync(path.join(tmpdir(), 'limite-')), {
      session: () => undefined, rooms: () => ROOMS,
      toConversation: async () => { throw new Error('no'); },
      toRoom: (m, text) => sendToRoom(x.c, m.origin.roomId, { room: m.target.room, key: m.target.key, thread: m.target.thread, message: text }, m.origin.sessionId, { scheduled: true }),
      changed: () => {}, notice: t => notices.push(t), now: () => timer.t,
    });
    x.c.scheduled = { schedule: (...a) => p.schedule(...a), ofConversation: id => p.ofConversation(id), cancel: (id, s) => p.cancel(id, s), defer: (...a) => p.defer(...a), overLimit: (...a) => p.overLimit(...a) };
    return { ...x, p, notices };
  }

  it('is scheduled for when the window frees up, in order and spaced, and goes out as if sent then', async () => {
    const t0 = 1_000_000, timer = { t: t0 }, x = withScheduled(timer);
    const rs = [];
    for (let i = 1; i <= 7; i++) rs.push(await sendToRoom(x.c, 'tareas', { room: 'pagos', key: `ABC-${i}`, message: `Task ${i}` }, 'yo'));
    expect(rs.every(r => r.ok)).toBe(true);
    expect(x.fresh.map(f => f.prompt.includes('Task 1') || f.prompt.includes('Task 2') || f.prompt.includes('Task 3'))).toEqual([true, true, true]);
    const l = x.p.list();
    expect(rs[3].text).toContain(l[0].id);
    expect(l.map(m => [m.message, m.when - t0, m.target])).toEqual([
      ['Task 4', 60_000, { type: 'room', room: 'pagos', key: 'ABC-4' }], ['Task 5', 60_000, { type: 'room', room: 'pagos', key: 'ABC-5' }],
      ['Task 6', 60_000, { type: 'room', room: 'pagos', key: 'ABC-6' }], ['Task 7', 120_000, { type: 'room', room: 'pagos', key: 'ABC-7' }],
    ]);
    // while some wait, a new one queues behind them even with room in the window
    timer.t = t0 + 60_000;
    await x.p.sweep();
    expect(x.fresh.slice(3).map(f => f.prompt.split('\n')[2])).toEqual(['Task 4', 'Task 5', 'Task 6']);
    expect(x.fresh[3].prompt).toContain('Logística');
    expect(x.fresh[3].prompt).not.toContain('⏰');
    const r = await sendToRoom(x.c, 'tareas', { room: 'pagos', message: 'Then this', thread: 'deps' }, 'yo');
    expect(r.ok).toBe(true);
    expect(x.p.list().map(m => [m.message, m.when - t0])).toEqual([['Task 7', 120_000], ['Then this', 120_000]]);
    expect(x.p.list()[1].target).toEqual({ type: 'room', room: 'pagos', thread: 'deps' });
    // swept early (over the limit still): kept, without a warning
    timer.t = t0 + 119_000;
    x.p['items'].forEach(m => { m.when = timer.t; });
    await x.p.sweep();
    expect(x.p.list()).toHaveLength(2);
    expect(x.notices).toEqual([]);
    timer.t = t0 + 120_000;
    await x.p.sweep();
    expect(x.fresh.slice(6).map(f => f.prompt.split('\n')[2])).toEqual(['Task 7', 'Then this']);
    expect(x.p.list()).toEqual([]);
    // nothing waiting: straight away again
    timer.t = t0 + 200_000;
    expect(await sendToRoom(x.c, 'tareas', { room: 'pagos', message: 'Now' }, 'yo')).toMatchObject({ ok: true });
    expect(x.p.list()).toEqual([]);
    expect(x.fresh.at(-1)!.prompt).toContain('\nNow\n');
  });

  it('the same conversation\'s next ones to a place still waiting join it and go out together; other senders or keys apart', async () => {
    const t0 = 1_000_000, timer = { t: t0 }, x = withScheduled(timer);
    for (let i = 1; i <= 3; i++) await sendToRoom(x.c, 'tareas', { room: 'pagos', key: `ABC-${i}`, message: `Task ${i}` }, 'yo');
    const r = await sendToRoom(x.c, 'tareas', { room: 'pagos', key: 'ABC-9', message: 'Use v1' }, 'yo');
    const id = x.p.list()[0].id;
    expect(r.text).not.toContain('Se une');
    const r2 = await sendToRoom(x.c, 'tareas', { room: 'pagos', key: 'ABC-9', message: 'Sorry: v2, not v1' }, 'yo');
    expect(r2).toMatchObject({ ok: true, text: expect.stringContaining(`Se une a tu mensaje ${id}`) });
    await sendToRoom(x.c, 'tareas', { room: 'pagos', key: 'ABC-9', message: 'From another conversation' }, 'other');
    await sendToRoom(x.c, 'tareas', { room: 'pagos', key: 'ABC-8', message: 'Another task' }, 'yo');
    expect(x.p.list().map(m => m.message.split('\n')[0])).toEqual([expect.stringContaining('📦 2 mensajes de la sala «Logística», juntados'), 'From another conversation', 'Another task']);
    timer.t = t0 + 60_000; await x.p.sweep();
    // one turn, framed once as from Logística, with both in order
    const got = x.fresh.filter(f => f.prompt.includes('Use v1'));
    expect(got).toHaveLength(1);
    expect(got[0].prompt).toMatch(/Logística[^]*📦 2 mensajes[^]*Use v1[^]*Sorry: v2, not v1/);
    expect(x.fresh.filter(f => f.prompt.includes('From another conversation'))).toHaveLength(1);
  });

  it("with the conversation's scheduled list full, today's error", async () => {
    const timer = { t: 1_000_000 }, x = withScheduled(timer);
    for (let i = 0; i < 10; i++) x.p.defer('tareas', 'yo', { room: 'express', key: `ABC-${i}`, message: 'x' }, timer.t + 3_600_000);
    for (let i = 0; i < 3; i++) expect((await sendToRoom(x.c, 'tareas', { room: 'pagos', message: `m${i}` }, 'yo')).ok).toBe(true);
    const r = await sendToRoom(x.c, 'tareas', { room: 'pagos', message: 'one too many' }, 'yo');
    expect(r).toMatchObject({ ok: false, limited: true });
    expect(x.p.list()).toHaveLength(10);
  });
});
