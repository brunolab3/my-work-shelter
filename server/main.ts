// Servidor local de work-shelter: sirve el juego, el material y un WebSocket con el estado, las sesiones de Claude Code,
// las terminales y las integraciones. Solo escucha en 127.0.0.1 y rechaza otros orígenes.
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { createReadStream, existsSync, statSync, mkdirSync, writeFileSync, readdirSync, rmSync, readFileSync, mkdtempSync, mkdir } from 'node:fs';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { WebSocketServer, type WebSocket } from 'ws';
import { GAME_NAME, LEGACY_WIRE, type ClientMessage, type ServerMessage, type InfoRepo, type Visitor, type SessionSummary, type MessageOrigin, type LogInput } from '../shared/protocol.ts';
import { DEFAULT_LOG_PAGE } from '../shared/logPages.ts';
import { linksPages } from '../shared/sessionPages.ts';
import { ToolOutputs } from './toolOutputs.ts';
import { Sessions, transcriptFile } from './sessions.ts';
import { Attachments } from './attachments.ts';
import { openAttachment, revealLocal, openFolderIn } from './open.ts';
import { openLink, linkKind, imageThumbnail, servePage, existingPages, pagesUpdated, exportMarkdown } from './localPages.ts';
import { taskAnnex } from './annex.ts';
import { taskPagesCached, taskFolders, archiveTaskPages, cleanArchive, excludeTmp } from './taskPages.ts';
import { cleanCompares, buildCompare, comparesOf, latestCompareOf, COMPARES_FOLDER } from './compare.ts';
import { isCloneOfExample } from './examples.ts';
import { mcpDecor, adaptPrompt, type CtxDecor } from './roomDecor.ts';
import { mcpAssignment, mcpPlan, type CtxAssignment } from './dispatch.ts';
import { mcpRooms, sendToRoom, taskWorktree, cleanupThread, type CtxRooms } from './roomNotices.ts';
import { Plans, tasksOrder } from './plans.ts';
import { Verifications } from './verifications.ts';
import { boardsSetup, doneTransition, saveBoard, startupNotices, taskTracker, type CtxTrackers, type Tracker } from './verificationBoards.ts';
import { finalCheckpoint, prRef, summaryOf, type BoardStatuses } from '../shared/verification.ts';
import { BlockersPR } from './prBlocks.ts';
import { TasksColors } from './taskColors.ts';
import { groupByTask, roomPlan, applyPlan } from './organize.ts';
import { ReviewsPR, remoteRepo } from './prReviews.ts';
import { searchView, reviewRoomView, CYCLE } from './githubSnapshot.ts';
import { CIFailures } from './ciFailures.ts';
import { cachedPRs, cachedTaskPRs, preflightOf, PageReviews, gatePush, preflightTools, type CtxPreflight } from './preflight.ts';
import { checklistFromClaudeMd } from '../shared/preflight.ts';
import { autoCompactWindow, handoffThreshold } from '../shared/compact.ts';
import { startFromHandoff } from './handoff.ts';
import { setFlag } from '../shared/flagged.ts';
import { roomOrderOf } from '../shared/roomOrder.ts';
import type { JiraTransition, PRBoard } from '../shared/board.ts';
import { blockersBetween, pRKey } from '../shared/deploy.ts';
import { TasksCleanup, orphanedConversations, scheduledIn } from './taskCleanup.ts';
import { WorktreeCleanup } from './worktreeCleanup.ts';
import { ReviewRoom, REVIEW_ROOM, reviewLook } from './reviewRoom.ts';
import { CompareReviewer, inReviewerFolder, REVIEWER_MODEL, REVIEWER_EFFORT } from './compareReview.ts';
import { PRAiReviews, PR_REVIEWER_MODEL, PR_REVIEWER_EFFORT } from './prAiReview.ts';
import { pageConversation } from './pageConversation.ts';
import { WorkLog, type WorkLogSources } from './workLog.ts';
import type { ReviewBoard } from '../shared/reviews.ts';
import { Scheduled, deliveryTo, summary } from './scheduled.ts';
import { LimitResumes, scanStopped, resetMs, stopsWork, UNKNOWN_RESET_MS } from './limitResume.ts';
import type { PackPart, UsageWindow } from '../shared/scheduled.ts';
import { gitEnvironment } from './gitEnv.ts';
import { roomOfGitHub } from '../shared/openRoom.ts';
import { Clones, cloneDestination, cloneUrl, clonedRepos, listRepos, repoInfo, repoRef } from './githubClone.ts';
import { captureRoom } from './roomCapture.ts';
import { baseStock } from '../shared/decor.ts';
import { readSecret } from './integrations/keychain.ts';
import { Dictations } from './voice.ts';
import { Terminals, terminalSocket } from './terminals.ts';
import { raisedSessionLimit } from './sessionLimit.ts';
import { openInDesktop, openInAppClaude, outsideOpen, closeOutside, hookCommand, resumeCommand, type ItemDesktop } from './desktop.ts';
import { tonesForRepeated } from '../shared/recruits.ts';
import { startPlace } from './startPlace.ts';
import { placeLabel, pRTask, sessionPlace, taskKey, taskWorktreesOf, worktreeHasTask, worktreeTask } from '../shared/tasks.ts';
import { productionHost, productionHostsOf, stagingHost, stagingHostsOf } from '../shared/chrome.ts';
import { Store, DATA, folderOf, reposRoot, hideRoom, showRoom, isHideable, roomIdOf, dropStaleWorktreeRooms, sanitize, ensureFolders } from './state.ts';
import { StateLog, type Doc } from './seatBackup.ts';
import { WorkerSync, shelterIn, shelterOut, rejoinCounts } from './seatDocs.ts';
import { SeatCopies, conversationFiles, type CopyMeta } from './seatCopies.ts';
import { takeSnapshot, type Work } from './seatSnapshot.ts';
import { infoRepo, suggestions, expand, recentTranscripts, liveSessions, worktreeList, hasBranch, branchesVisited, roomStyle, projectType, hideWorktreesUnder } from './repos.ts';
import { Integrations } from './integrations/index.ts';
import { gameAction, ensurePlayer, growCrops, taskReward } from './game.ts';
import { generateRecruit } from '../shared/recruits.ts';
import { distribute, defaultLayout, isRoomOfRepo, PLANNING_ROOM, placeRoom, moveFloor } from '../shared/layout.ts';
import { STYLE_PALETTE, areaByType, isArea } from '../shared/sectors.ts';
import { isLanguage, setLanguage, locale, tIs, roomNameIs } from '../shared/language.ts';
import * as controlRemoto from './remoteControl.ts';
import { SlackRemote } from './slackBot.ts';
import { REMOTE_DELAY_MS, label, type RemoteDeps } from './remoteBot.ts';
import { sanitizeLook, TYPES_STOCK } from '../shared/appearance.ts';
import { t } from '../shared/language.ts';
import { insidePath, samePath, slashPath, worktreeRootOf } from '../shared/paths.ts';
import { planLimits } from './planLimits.ts';
import { runningThings, stopDwellerProcess } from './runningThings.ts';
import { Reaper } from './processReaper.ts';
import { stopInFolder } from './sessionProcesses.ts';
import { formatMb, memoryThresholdOf } from '../shared/runningThings.ts';
import { usageSpend } from './usageSpend.ts';
import { HelperHub, helpersDir } from './helpers.ts';
import { filesFor, handover, rosterOf, wentOn } from './seatSplit.ts';
import { ConnectOffer, discover, forgetSeat, writeSeat } from './seatConnect.ts';
import { requestTakeover } from './seatPairing.ts';
import { startWorker, type HelperLink } from './helperMode.ts';
import { RelayWs } from './seatRelay.ts';
import { MCP } from './mcpServers.ts';
import { HELPER_PORT } from '../shared/helpers.ts';

// reinicio desde el juego: antes de apagar el servidor viejo se carga el nuevo con esta variable para ver que arranca
// (un error de sintaxis o una importación rota se detectan aquí y el juego sigue en marcha)
if (process.env.SHELTER_COMPROBAR) process.exit(0);

const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = Number(process.env.SHELTER_PUERTO || 3778);
const WEB = path.join(ROOT, 'dist', 'web');
const ASSETS = path.join(ROOT, 'assets');
const GRACE_MS = 20_000;
// huellas del código (scripts/fingerprints.cjs): /salud dice la de este servidor para que ./shelter sepa si es de antes de
// los últimos cambios, y el reinicio las usa para recompilar el cliente o volver a abrir la app entera si hace falta
const fingerprints = createRequire(import.meta.url)('../scripts/fingerprints.cjs') as { fingerprint(group: 'client' | 'server' | 'app'): string; clientUpToDate(): boolean };
const SERVER_FINGERPRINT = fingerprints.fingerprint('server');
// los orígenes del servidor de desarrollo (Vite, 5173) solo con SHELTER_DEV=1: en uso normal, solo el propio refugio
const DEVELOPMENT = !!process.env.SHELTER_DEV;
const VITE = Number(process.env.SHELTER_PUERTO_VITE || 5173);   // varios refugios de prueba a la vez, cada uno con su Vite
const ORIGINS = new Set([`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`, ...(DEVELOPMENT ? [`http://127.0.0.1:${VITE}`, `http://localhost:${VITE}`] : [])]);
// secreto por arranque: va dentro de la página que sirve el refugio (o en DATOS/token para Vite en desarrollo) y se exige
// al abrir el WebSocket. Otra web no puede leerlo y otro usuario del Mac no puede leer el archivo (0600).
// Con el supervisor (./shelter) el secreto es del arranque entero y sobrevive a los reinicios del servidor.
const TOKEN = /^[0-9a-f]{32,}$/.test(process.env.SHELTER_TOKEN ?? '') ? process.env.SHELTER_TOKEN! : randomBytes(24).toString('hex');
delete process.env.SHELTER_TOKEN;   // que no lo herede nada de lo que lanza el servidor
// se escribe al conseguir el puerto (un segundo servidor que no arranca no pisa el del primero)
const writeToken = () => { try { mkdirSync(DATA, { recursive: true, mode: 0o700 }); writeFileSync(path.join(DATA, 'token'), TOKEN, { mode: 0o600 }); } catch (e) { console.error('No pude escribir el token:', (e as Error).message); } };
const tokenValid = (t: string | null) => { if (!t) return false; const a = Buffer.from(t), b = Buffer.from(TOKEN); return a.length === b.length && timingSafeEqual(a, b); };
const HOSTS = /^(127\.0\.0\.1|localhost):\d+$/;
process.on('uncaughtException', e => console.error('Error no capturado (el refugio sigue):', e));
// si se cae la ventana que lo lanzó, su salida ya no va a ningún sitio: escribir en ella no puede tumbar el servidor
for (const f of [process.stdout, process.stderr]) f.on('error', () => {});
process.on('unhandledRejection', e => console.error('Promesa rechazada sin capturar (el refugio sigue):', e));

const insideOf = insidePath;
const store = new Store();
if (store.state.language) setLanguage(store.state.language);
ensurePlayer(store);
const repos: Record<string, InfoRepo> = {};
const clients = new Set<WebSocket>();
let graceTimer: NodeJS.Timeout | null = null;

function pathRoom(filePath: string): string | undefined {
  // las rutas dentro de un worktree (.claude/worktrees/x o worktrees externos) se resuelven al repo principal
  let best: { id: string; length: number } | undefined;
  for (const s of store.state.rooms) {
    const candidates = [folderOf(s), ...(s.path ? (repos[s.id]?.worktrees ?? []).map(w => w.path) : [])];
    for (const c of candidates) if (insidePath(filePath, c) && c.length > (best?.length ?? 0)) best = { id: s.id, length: c.length };
  }
  return best?.id;
}

const attachments = new Attachments(DATA);
// el decorado de las salas de repo, para las herramientas de su habitante («Adaptar la sala al repo», roomDecor.ts)
const ctxDecor: CtxDecor = {
  room: id => store.state.rooms.find(s => s.id === id && isRoomOfRepo(s.type)),
  template: id => { const s = store.state.rooms.find(x => x.id === id); return s ? baseStock(s, repos[id]) : 'workshop'; },
  save: (id, d) => {
    store.change(x => { const s = x.rooms.find(y => y.id === id); if (!s) return; if (d) s.decor = d; else delete s.decor; });
    broadcast({ t: 'state', state: store.state as any });
  },
  // la foto, con el propio juego (en desarrollo, el de Vite: el compilado puede ser de antes)
  capture: id => captureRoom(`http://127.0.0.1:${DEVELOPMENT ? VITE : PORT}/?sala=${encodeURIComponent(id)}&revisar#t=${TOKEN}`, id),
};
// el reparto del trabajo desde las salas de coordinación (dispatch.ts): cada parte, un trabajo nuevo en la sala de su
// repo y en un worktree propio
// a conversation's place as it is named outside the game (Room, or Room · KEY): never its dweller's name
function placeOf(s: { roomId: string; cwd: string; worktree?: string }) {
  const r = store.state.rooms.find(x => x.id === s.roomId);
  return placeLabel(r ? roomNameIs(r) : s.roomId, s);
}
const ctxAssignment = (wing: string): CtxAssignment => ({
  rooms: () => store.state.rooms.filter(s => s.type === 'repo' && s.path).map(s => ({
    id: s.id, name: s.name, path: s.path!, branch: repos[s.id]?.branch,
    inIsWing: insidePath(s.path, wing) && !samePath(s.path, wing),
  })),
  pathRoom,
  start: async (roomId, prompt) => {
    const sid = await startWork(undefined, { t: 'start', roomId, prompt, options: { worktree: true } });
    const s = sessions.list().find(x => x.id === sid);
    return { sessionId: sid, place: s ? placeOf(s) : placeOf({ roomId, cwd: '' }) };
  },
  ...ctxPlan,
  offerRoom: repo => offerRoom(repo),
  roomOfRepo: repo => roomOfGitHub(store.state.rooms, repos, repo)?.id,
});
// el plan compartido de cada tarea repartida (plans.ts): lo leen las salas de sus partes y los cambios les llegan como mensaje
const plans = new Plans(DATA);
// the production verification plan of each task (verifications.ts): the dweller writes it, the Overseer approves it in the pre-flight
const verifications = new Verifications(DATA, Date.now, () => broadcast({ t: 'verifications', states: verificationSummaries() }));
const verificationSummaries = () => Object.fromEntries(Object.entries(verifications.states()).map(([k, p]) => [k, summaryOf(p)]));
// the tracker's side (verificationBoards.ts): Jira's one prod-check and done pair, each Linear team's, linked or picked in the vault
const ctxTrackers: CtxTrackers = {
  action: (name, d) => integrations.action(name, d),
  connected: f => { const s = integrations.states()[f]; return s?.mode === 'real' && s.state === 'connected'; },
  settings: () => { const a = store.state.settings as any; return { jira: a.verificationJira as BoardStatuses | undefined, boards: (a.verificationBoards ?? {}) as Record<string, BoardStatuses> }; },
  save: p => {   // the board's prod-check column follows it
    const a = store.state.settings as any;
    if (p.jira) a.verificationJira = p.jira;
    if (p.boards) a.verificationBoards = p.boards;
    store.save(); broadcast({ t: 'state', state: store.state as any });
  },
};
// bloqueos entre PR marcados a mano en el tablero de despliegue de la sala de planificación
const prBlockers = new BlockersPR(DATA);
// el color de cada tarea en tableros y hologramas (shared/tasks.ts)
const taskColors = new TasksColors(DATA);
const ctxPlan: Pick<CtxAssignment, 'plans' | 'notify' | 'messenger' | 'sessionOfTask'> = {
  plans,
  // `origin`: who sent it, shown with it in the intercom (the game itself unless said: PR reviews, CI failures, plans). To
  // a busy conversation it waits in the scheduled list until its turn ends (never taken mid-turn, where it would
  // derail what it was doing), then starts a turn of its own; `fromSession`: the conversation that wrote it
  notify: (id: string, text: string, origin: MessageOrigin = { kind: 'game' }, fromSession?: string) => {
    try {
      const s = sessions.list().find(x => x.id === id);
      if (!s || s.state === 'closed') return false;
      if (busyState(s.state)) {
        const sender = fromSession ? sessions.list().find(x => x.id === fromSession) : undefined;
        scheduled.hold({ roomId: s.roomId, sessionId: s.id, claudeId: s.claudeId, cwd: path.resolve(s.worktree ?? s.cwd), title: s.title }, text, origin,
          origin.kind === 'room' ? { roomId: origin.roomId, sessionId: sender?.id, claudeId: sender?.claudeId } : { roomId: s.roomId });
        return true;
      }
      sessions.deliver(id, text, origin); return true;
    } catch { return false; }
  },
  // the open conversation in the task's worktree, only when one worktree carries the key (shared/tasks.ts: taskWorktreesOf):
  // with several, none, never the most recent of them; in a room with no git (no worktrees), a conversation whose title
  // starts with the key, as the Jira board's Plan starts one
  sessionOfTask: (roomId, key) => {
    if (repos[roomId]?.isGit === false)
      return sessions.list().filter(s => s.roomId === roomId && s.state !== 'closed' && s.title.startsWith(key + ' ')).sort((a, b) => b.updated - a.updated)[0]?.id;
    if (taskWorktreesOf(repos[roomId]?.worktrees ?? [], key).length > 1) return undefined;
    const ofTask = sessions.list().flatMap(s => { const p = sessionPlace(s); return s.roomId === roomId && s.state !== 'closed' && p.kind === 'task' && worktreeHasTask({ path: p.worktree }, key) ? [{ s, w: p.worktree }] : []; });
    return new Set(ofTask.map(x => x.w)).size === 1 ? ofTask.sort((a, b) => b.s.updated - a.s.updated)[0].s.id : undefined;
  },
  messenger: (since, a, reason) => broadcast({ t: 'messenger', since, a, reason }),
};
// a PR's CI failure or new reviews (ciFailures.ts, prReviews.ts): packed with the others of that PR for that conversation
// (scheduled.ts: pack), which go together once its turn ends and the PR's checks have finished: at once if both already
const prSettled = (url: string) => !ciFailures.checksOf(url)?.some(c => c.state === 'pending');
const notifyPR = (id: string, text: string, pr: PackPart & { url: string; label: string }) => {
  const s = sessions.list().find(x => x.id === id);
  if (!s || s.state === 'closed') return false;
  try { scheduled.pack({ roomId: s.roomId, sessionId: s.id, claudeId: s.claudeId, cwd: path.resolve(s.worktree ?? s.cwd), title: s.title }, { ...pr, text }, { roomId: s.roomId }); }
  catch { return false; }
  scheduled.sweep().catch(() => {});
  return true;
};
// mensajes entre salas (roomNotices.ts): a la conversación de la tarea o a una nueva con el habitante, en automático
const busyState = (state?: string) => ['starting', 'working', 'waiting'].includes(state ?? '');
// «Open room» for a GitHub repo a dweller wrote to (send_to_room, assign_work): offered to the Overseer as a notice, and
// what waits on it runs once a room with that origin is recruited (in memory: a restart drops it)
const roomOffers = new Map<string, ((roomId: string) => void)[]>();
function offerRoom(repo: string, deliver?: (roomId: string) => void) {
  const k = repo.toLowerCase(), l = roomOffers.get(k) ?? [];
  if (deliver) l.push(deliver);
  roomOffers.set(k, l);
  broadcast({ t: 'notice', level: 'info', text: t('server.roomOffered', { repo }), openRoom: repo });
}
const ctxRooms: CtxRooms = {
  rooms: () => store.state.rooms.map(s => ({ id: s.id, name: roomNameIs(s) })),
  offerRoom,
  roomOfRepo: repo => roomOfGitHub(store.state.rooms, repos, repo)?.id,
  sessionOfTask: (roomId, key) => ctxPlan.sessionOfTask!(roomId, key),
  // de git al momento: un worktree recién creado (por otra conversación) aún no está en `repos`, que se repasa cada 20 s
  worktreeOfTask: async (roomId, key) => { const s = store.state.rooms.find(x => x.id === roomId); return s ? taskWorktree(await worktreeList(folderOf(s)), key) : undefined; },
  // not important: into a busy conversation's queue now, as the Overseer's (sessions.deliver), never held
  notify: (id, text, origin, fromSession, now) => {
    if (!now) return ctxPlan.notify(id, text, origin, fromSession);
    const s = sessions.list().find(x => x.id === id);
    if (!s || s.state === 'closed') return false;
    try { sessions.deliver(id, text, origin); return true; } catch { return false; }
  },
  busy: id => busyState(sessions.list().find(s => s.id === id)?.state),
  reopen: (id, text, origin, fromSession) => {
    const c = seenConversations.get(id);
    if (!c || sessions.list().some(s => s.id === id && s.state !== 'closed')) return false;
    const sender = fromSession ? sessions.list().find(x => x.id === fromSession) : undefined;
    scheduled.hold(c, text, origin, origin.kind === 'room' ? { roomId: origin.roomId, sessionId: sender?.id, claudeId: sender?.claudeId } : { roomId: c.roomId });
    scheduled.sweep().catch(() => {});
    return true;
  },
  claudeIdOf: id => sessions.get(id)?.r.claudeId ?? seenConversations.get(id)?.claudeId,
  replyable: id => { const s = sessions.get(id); return !s || (!s.options.reviewer && !inReviewerFolder(reviewsRoot(), s.r.worktree ?? s.r.cwd)); },
  resume: (roomId, cwd, prompt) => resumeInFolder(roomId, cwd, prompt, 'auto'),
  start: async (roomId, prompt, where) => {
    const m: Extract<ClientMessage, { t: 'start' }> = { t: 'start', roomId, prompt, options: { cwd: where?.cwd, worktree: where?.worktree, permissions: 'auto' } };
    const id = await startWork(undefined, m);
    // startWork quita el worktree si la carpeta no es un repo git; el nuevo se ve en los hologramas cuanto antes
    if (m.options.worktree) refreshReposSoon();
    return { id, inWorktree: !!(where?.cwd || m.options.worktree) };
  },
  delivery: (room, a) => broadcast({ t: 'delivery', room, ...a }),
  notice: text => broadcast({ t: 'notice', level: 'info', text }),
  scheduled: { schedule: (...a) => scheduled.schedule(...a), ofConversation: id => scheduled.ofConversation(id), defer: (...a) => scheduled.defer(...a), overLimit: (...a) => scheduled.overLimit(...a), cancel: (id, since) => scheduled.cancel(id, since) },
  verifications: { plans: verifications,
    conversation: id => { const s = id ? sessions.list().find(x => x.id === id) : undefined; return s && { roomId: s.roomId, sessionId: s.id, claudeId: s.claudeId, cwd: path.resolve(s.worktree ?? s.cwd), title: s.title }; },
    taskOfSession: id => { const s = id ? sessions.list().find(x => x.id === id) : undefined; return s ? worktreeTask({ path: s.worktree ?? s.cwd }) : undefined; } },
  reviews: { room: () => REVIEW_ROOM, open: ref => reviewRoom.openRef(ref) },
  medals: { room: () => workLog.digestRoom(),
    propose: (sid, m) => {
      const claudeId = sid ? sessions.list().find(x => x.id === sid)?.claudeId : undefined;
      const r = workLog.proposeMedal({ ...m, ...(claudeId ? { conversation: claudeId } : {}) });
      if (!r.ok) return { ok: false, text: r.error };
      const medal = r.medal;
      ask(t('trophies.medal.ask', { req: medal.award ?? medal.requirement, source: t(`trophies.source.${medal.source ?? 'digest'}`), text: medal.text, tests: medal.evidence.join(' · ') }), { si: t('trophies.medal.accept'), no: t('trophies.medal.dismiss') },
        async si => { workLog.decideMedal(medal.id, si); });
      return { ok: true, text: t('tool.medal.proposed', { req: medal.award ?? medal.requirement }) };
    },
    progress: report => {
      const r = workLog.recordProgress(report);
      if (!r.ok) return { ok: false, text: r.error };
      const level = r.progress.level ?? '—';
      broadcast({ t: 'notice', level: 'info', text: t('trophies.verify.done', { level: level }) });
      return { ok: true, text: [t('tool.ladder.saved', { level: level }),
        ...(r.overridden.length ? [t('tool.ladder.overridden', { reqs: r.overridden.join(', ') })] : []),
        ...(r.unproven.length ? [t('tool.ladder.unproven', { reqs: r.unproven.join(', ') })] : [])].join('\n') };
    } },
  worktreeOfSession: async (roomId, sid) => {
    const s = store.state.rooms.find(x => x.id === roomId), sess = sessions.list().find(x => x.id === sid), cwd = sess && (sess.worktree ?? sess.cwd);
    if (!s || !cwd) return undefined;
    // on a helper machine: its worktree's folder name carries the task (for routing); its paths are never matched here
    if (sess.machine) { const w = worktreeRootOf(cwd); return w ? { path: w, branch: '', local: false, main: '' } : undefined; }
    const list = await worktreeList(folderOf(s)), w = list.find(w => !w.main && insidePath(cwd, w.path));
    return w && { path: w.path, branch: w.branch, local: await hasBranch(w.path, 'local'), main: list.find(x => x.main)?.path ?? folderOf(s) };
  },
  cleanup: { request: p => worktreeCleanup.request(p) },
  machineOf: sid => sessions.list().find(x => x.id === sid)?.machine?.name,
};
// failed tools' full outputs, on disk while their session lives (server/toolOutputs.ts)
const toolOutputs = new ToolOutputs(path.join(DATA, 'outputs'));
toolOutputs.clear();
const sessions = new Sessions({
  phoneName: s => label(s, placeOf(s)),
  pathRoom, reposOfShelter: () => gitPaths(),
  taskAnnex: (roomId, worktree) => {
    const key = taskKey(worktreeTask({ path: worktree }));
    if (!key) return '';
    excludeTmp(worktree);
    return taskAnnex(taskFolders(worktree, key, store.state.rooms.find(s => s.id === roomId)?.plansFolder));
  }, mcpRoom: id => (ctxDecor.room(id) ? mcpDecor(id, ctxDecor) : undefined),
  mcpAssignment: (id, ask, sid) => { const s = store.state.rooms.find(x => x.id === id && x.type === 'coordination' && x.path); return s ? mcpAssignment(ctxAssignment(s.path!), { coordination: roomNameIs(s), roomId: s.id, sessionId: sid, ask }) : undefined; },
  // a conversation the master started here (this shelter as its worker): its room tools are the master's
  mcpRooms: (id, sid, inWorktree) => (worker?.owns(sid) ? worker.toolProxy('rooms', MCP.rooms, sid, inWorktree) : mcpRooms(ctxRooms, id, sid, inWorktree)),
  mcpReviewer: (file, sid) => (prAiReviews.owns(file) ? prAiReviews.mcp(file, sid) : compareReviewer.mcp(file, sid)),
  mcpReviewDraft: (cwd, ask) => prAiReviews.draftServer(cwd, ask),
  mcpReviewerDraft: (file, cwd) => (prAiReviews.owns(file) ? prAiReviews.draftServer(cwd) : undefined),
  reviewDraftPending: cwd => prAiReviews.pendingDraft(cwd),
  mcpPlan: id => { const s = store.state.rooms.find(x => x.id === id && x.type === 'repo'); return s && plans.ofRoom(id).length ? mcpPlan(ctxPlan, { roomId: id, room: s.name }) : undefined; },
  preflight: { state: cwd => preflightToolset.state(cwd), respond: (cwd, item, state, note) => preflightToolset.respond(cwd, item, state, note) },
  stagingHosts: roomId => stagingHostsOf(store.state.rooms.find(s => s.id === roomId)?.stagingHosts),
  productionHosts: roomId => productionHostsOf(store.state.rooms.find(s => s.id === roomId)?.productionHosts),
  trustedFolders: () => ((store.state.settings as any).trustedFolders ?? []) as string[],
  trust: filePath => { const a = store.state.settings as any; a.trustedFolders = [...new Set([...(a.trustedFolders ?? []).filter((r: string) => existsSync(r)), path.resolve(filePath)])]; store.save(); },
  clonedFolders: () => ((store.state.settings as any).clonedFolders ?? []) as string[],
  autoCompactWindow: () => autoCompactWindow((store.state.settings as any).autoCompactWindow),
  handoff: {
    threshold: () => handoffThreshold((store.state.settings as any).handoffAt),
    offered: id => (((store.state.settings as any).handoffOffered ?? []) as string[]).includes(id),
    mark: id => { const a = store.state.settings as any; a.handoffOffered = [...(a.handoffOffered ?? []), id].slice(-300); store.save(); },
  },
}, attachments, toolOutputs);
// helper machines (server/helpers.ts): their conversations mirrored in this list; the listener (127.0.0.1 only) is open
// only while there is a helper in the allow-list
// SHELTER_HELPER_PORT: another port for it (several test shelters on one computer); the helpers' forward must match
const HELPERS_AT = Number(process.env.SHELTER_HELPER_PORT) || HELPER_PORT;
// this computer's name among the seats (SHELTER_HELPER_NAME: another, for test shelters on one computer)
const seatName = () => process.env.SHELTER_HELPER_NAME || os.hostname();
const helperHub = new HelperHub({
  dir: helpersDir(DATA), sessions, name: seatName, port: HELPERS_AT,
  mcp: (kind, id, sid, inWorktree) => (kind === 'rooms' ? mcpRooms(ctxRooms, id, sid, inWorktree) : undefined),
  taskOf: w => taskKey(worktreeTask({ path: w })),
  repoOf: id => repos[id]?.github,
  onChange: () => broadcast({ t: 'helpers', helpers: helpersNow() }),
  // a worker's page, relayed: one more client of this shelter, tagged with its seat
  onRelayClient: ws => serveClient(ws as unknown as WebSocket, true),
  notice: (level, text) => broadcast({ t: 'notice', level, text }),
  log: text => console.log(text),
  // a split worker's journal replayed here: told once, nothing to decide (Esc › Helpers › Last rejoin lists it)
  rejoined: (_helper, name, r) => broadcast({ t: 'notice', level: 'info', text: t('seats.rejoined', { name, ...rejoinCounts(r) }) }),
  roster: () => rosterOf(sessions.list(), id => { const r = store.state.rooms.find(x => x.id === id); return { repo: repos[id]?.github, room: r ? roomNameIs(r) : undefined }; }),
  // one of this shelter's conversations a worker continued while split: closed here, unless it went on here too
  movedHere: (helper, m) => {
    const s = sessions.list().find(x => x.id === m.from && !x.machine);
    // gone here (this shelter closed meanwhile): the room of its repo
    if (!s) { const room = m.repo ? store.state.rooms.find(r => repos[r.id]?.github?.toLowerCase() === m.repo!.toLowerCase()) : undefined; return room && { roomId: room.id, repo: m.repo, key: m.key }; }
    if (s.state !== 'closed') {
      if (wentOn(s.updated, m.seen)) broadcast({ t: 'notice', level: 'warning', text: t('seats.conflict', { title: s.title, other: helperHub.nameOf(helper) }) });
      else sessions.closeAndStop(s.id).catch(() => {});
    }
    return { roomId: s.roomId, repo: repos[s.roomId]?.github, key: s.worktree ? taskKey(worktreeTask({ path: s.worktree })) : undefined };
  },
});
sessions.useRemote(helperHub);
sessions.on('session', () => helperHub.rosterSoon());
sessions.on('removed', () => helperHub.rosterSoon());
const helperListener = () => { if (helperHub.helpersStatus().helpers.length) helperHub.start().catch(e => broadcast({ t: 'notice', level: 'error', text: t('helpers.listenFailed', { port: HELPERS_AT, error: (e as Error).message }) })); };
helperListener();
// this shelter as a worker of another (server/helperMode.ts: DATOS/helper.json or SHELTER_SEAT_ID): the master's
// conversations run in these sessions, and this shelter's pages show the master's shelter while joined
// (started again once a takeover is accepted on this screen, server/seatConnect.ts)
// the shared state (plans/2026-12-27-seats-copies-and-rooms.md, Part 0): the master's documents, kept as each worker's
// backup; on a worker, the same stores follow the master's and are journalled while split. Getters only: the stores
// further down are read once the game has started (begin, useSync)
const cloneOfRepo = (repo: string) => {
  const r = repo.toLowerCase();
  return worker ? worker.clones().find(c => c.repo.toLowerCase() === r)?.path : store.state.rooms.find(x => x.path && repos[x.id]?.github?.toLowerCase() === r)?.path;
};
const sharedDocs = new Map<string, Doc>([
  ['shelter', { get: () => shelterOut(store.state, id => repos[id]?.github), set: v => { store.state = shelterIn(v, store.state, cloneOfRepo, sanitize); ensureFolders(store.state); store.save(); broadcast({ t: 'state', state: store.state as any }); refreshReposSoon(); } }],
  ['scheduled', { get: () => scheduled.doc(), set: v => scheduled.setDoc(v), removalsWin: true }],
  ['plans', { get: () => plans.doc(), set: v => plans.setDoc(v) }],
  ['colors', { get: () => taskColors.doc(), set: v => taskColors.setDoc(v) }],
  ['verifications', { get: () => verifications.doc(), set: v => verifications.setDoc(v) }],
]);
const workerSync = new WorkerSync({
  dir: DATA, docs: sharedDocs, log: text => console.log(text),
  own: {
    take: () => ({ shelter: store.state, scheduled: scheduled.doc(), plans: plans.doc(), colors: taskColors.doc(), verifications: verifications.doc() }),
    give: v => {
      try { store.state = sanitize(v.shelter); ensureFolders(store.state); store.save(); } catch (e) { console.error('worker: its own shelter could not be given back:', (e as Error).message); }
      scheduled.setDoc(v.scheduled); plans.setDoc(v.plans); taskColors.setDoc(v.colors); verifications.setDoc(v.verifications);
      broadcast({ t: 'state', state: store.state as any }); refreshReposSoon();
    },
  },
});
// copies of conversations (server/seatCopies.ts): what this seat runs goes to its peers (a worker's: the master's it runs;
// the master's: its own), and it keeps theirs; the master forwards each worker's to the others
// each conversation's worktree, snapshotted after its turns for its copies (server/seatSnapshot.ts): one at a time, at
// most once a minute each, only while there is a peer to copy to
const works = new Map<string, { work: Work; at: number }>();
const snapshotDir = path.join(DATA, 'seat-snapshots');
const bundleOf = (sid: string) => path.join(snapshotDir, sid + '.bundle');
let snapping: Promise<void> = Promise.resolve();
function afterTurn(s: SessionSummary) {
  if (!copies.linked || !copyable(s)) return;
  const had = works.get(s.id);
  if (!s.worktree || s.state === 'closed' || (had && Date.now() - had.at < 60_000)) { copies.changed(s.id); return; }
  snapping = snapping.then(async () => {
    const work = await takeSnapshot(s.worktree!, bundleOf(s.id), s.id).catch(e => { console.log(`copies: the snapshot of ${s.title}: ${(e as Error).message}`); return undefined; });
    if (work) works.set(s.id, { work, at: Date.now() });
  }).finally(() => copies.changed(s.id));
}
sessions.on('removed', (sid: string) => { works.delete(sid); rmSync(bundleOf(sid), { force: true }); });
const copyMeta = (s: SessionSummary, owner: string): CopyMeta => ({ work: works.get(s.id)?.work, sid: s.id, owner, claudeId: s.claudeId!, cwd: s.cwd, worktree: s.worktree ? path.basename(s.worktree) : undefined, repo: repos[s.roomId]?.github ?? store.state.rooms.find(r => r.id === s.roomId)?.repo, roomId: s.roomId, title: s.title, state: s.state, updated: s.updated, closedAt: s.state === 'closed' ? s.updated : undefined });
const copyable = (s: SessionSummary) => !!s.claudeId && !s.machine && (worker ? worker.owns(s.id) : true);
const filesOf = (s: SessionSummary) => conversationFiles(copyMeta(s, worker?.seatId ?? ''), transcriptFile(s.claudeId!, s.cwd), undefined, bundleOf(s.id));
const copies = new SeatCopies({
  dir: DATA, forward: () => !worker,
  local: () => sessions.list().filter(copyable).map(filesOf),
  localOne: sid => { const s = sessions.list().find(x => x.id === sid); return s && copyable(s) ? filesOf(s) : undefined; },
});
helperHub.useCopies(copies);
// (a turn ends once: the state is remembered so the snapshot isn't taken again for every later summary)
const turnState = new Map<string, string>();
sessions.on('session', (r: SessionSummary) => {
  const was = turnState.get(r.id); turnState.set(r.id, r.state);
  if (was !== r.state && ['finished', 'idle', 'waiting', 'closed'].includes(r.state)) afterTurn(r);
});
sessions.on('removed', (sid: string) => turnState.delete(sid));
const startSeat = (): HelperLink | undefined => startWorker({
  sync: workerSync, copies,
  onRejoined: r => console.log(`worker: rejoined (${r.applied} applied, ${r.overridden} overridden)`),
  data: DATA, sessions, reposRoot: () => reposRoot(store.state), usage: () => planLimits.get(), log: text => console.log(text),
  notice: (level, text) => broadcast({ t: 'notice', level, text }), onChange: () => broadcast({ t: 'helpers', helpers: helpersNow() }),
  // removed by the master: on its own again
  onRemoved: () => leaveSeat(),
});
let worker: HelperLink | undefined = startSeat();
function leaveSeat() {
  worker?.quit(); worker = undefined;
  workerSync.leave();
  copies.store.eraseAll();
  forgetSeat(DATA);
  broadcast({ t: 'helpers', helpers: helpersNow() });
}
// «Let another shelter connect» (SHELTER_PAIRING_PORT: another port, for test shelters on one computer): a takeover
// request blocks every screen of this shelter until it is answered
const offer = new ConnectOffer({
  name: seatName, port: Number(process.env.SHELTER_PAIRING_PORT) || undefined,
  onChange: () => { broadcast({ t: 'takeover', req: offer.shown() ?? null }); broadcast({ t: 'helpers', helpers: helpersNow() }); },
});
// the helpers' panel and light: this shelter's helpers, and, on a worker, its master (joined, or split with what waits
// there); whether it is open to be taken over
function helpersNow() { return { ...helperHub.helpersStatus(), worker: worker?.workerStatus(), offer: offer?.until ? { until: offer.until, port: offer.port() } : undefined }; }
// trusted and cloned folders that no longer exist (removed worktrees, deleted clones) are dropped at startup, so the lists don't keep growing
for (const k of ['trustedFolders', 'clonedFolders']) { const a = store.state.settings as any; if (Array.isArray(a[k])) { const live = a[k].filter((r: unknown) => typeof r === 'string' && existsSync(r)); if (live.length !== a[k].length) { a[k] = live; store.save(); } } }
// clones from GitHub at the Main Gate: once done, the folder is a trust boundary (sessions.ts, confianza())
const clones = new Clones(undefined, c => { if (c.state !== 'done') return; const a = store.state.settings as any; a.clonedFolders = [...new Set([...(a.clonedFolders ?? []), c.path])]; store.save(); });
const ghConnected = async (): Promise<{ gh?: (args: string[]) => Promise<string> }> => { const c = await connectionGitHub(); return c.real ? { gh: async args => (await import('./git.ts')).gh(args, c.token, 30_000) } : {}; };
const dictations = new Dictations(DATA);
dictations.stage();
const terminals = new Terminals(cwd => !!pathRoom(cwd) || store.state.rooms.some(s => insidePath(cwd, folderOf(s))), () => [...clients].map(outputOf));
const integrations = new Integrations(store, (m) => broadcast(m));

// mando a distancia por Slack (remoteBot.ts, slackBot.ts): las peticiones de aprobación, para responderlas sin salir del
// refugio, y la lista de salas y conversaciones para pasarlas a Remote Control; con una app propia y Socket Mode
// el Supervisor está usando el juego: lo dice cada página cada 30 s mientras su ventana está delante y la tocan
// (web/src/engine/focus.ts, watchPresence); sin aviso en 90 s, no
let lastUse = 0;
// away (AFK): a request waited its full delay unanswered; until the Overseer touches the game, requests go out at once
let away = false;
const remoteDeps: RemoteDeps = {
  delayMs: REMOTE_DELAY_MS,
  inUse: () => Date.now() - lastUse < 90_000,
  away: () => away,
  markAway: () => { away = true; },
  sessions: () => sessions.list(),
  rooms: () => store.state.rooms.filter(s => isRoomOfRepo(s.type) || sessions.list().some(x => x.roomId === s.id && x.state !== 'closed')).map(s => ({ id: s.id, name: roomNameIs(s) })),
  place: placeOf,
  respond: (id, requestId, decision, responses) => sessions.respond(id, requestId, decision, undefined, responses),
  aRemoteControl: ids => toPhone(ids),
};
const slackRemote = new SlackRemote({ data: DATA, ...remoteDeps });

// una función de salida por socket (las terminales la recuerdan para enviar a cada pestaña y soltarla al cerrar)
const outputs = new WeakMap<WebSocket, (m: any) => void>();
function outputOf(ws: WebSocket) { let f = outputs.get(ws); if (!f) { f = x => send(ws, x); outputs.set(ws, f); } return f; }
function send(ws: WebSocket, m: ServerMessage) { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); }
function broadcast(m: ServerMessage) {
  const s = JSON.stringify(m); for (const c of clients) if (c.readyState === c.OPEN) c.send(s);
  // a worker whose pages show the master's shelter: its own notices (reaper, memory, errors) go there
  if (m.t === 'notice' && !clients.size && worker?.connected) worker.notice(m.level === 'warning' || m.level === 'error' ? 'warning' : 'info', m.text);
}

// conversaciones nacidas en el refugio (para no confundirlas con visitantes, aunque se cierren o se reinicie el servidor)
const ownIds = new Set<string>(((store.state.settings as any).ownSessions ?? []) as string[]);
sessions.on('session', s => {
  broadcast({ t: 'session', session: s });
  if (s.claudeId && !ownIds.has(s.claudeId)) { ownIds.add(s.claudeId); (store.state.settings as any).ownSessions = [...ownIds].slice(-300); store.save(); }
  // the room of the first conversation working inside a worktree owns it: the task is that room's (its hologram takes
  // the look of that room's dweller, on the client)
  const wt = s.state !== 'closed' && !s.machine ? pathWorktree(s.cwd) : undefined;
  if (wt && !worktreeRoom()[wt]) { worktreeRoom()[wt] = s.roomId; store.save(); refreshReposSoon(); }
});
// keyed by the worktree's path in one form (shared/paths.ts): keys saved before with Windows' backslashes are rewritten
function worktreeRoom(): Record<string, string> {
  const a = store.state.settings as any, owners: Record<string, string> = (a.worktreeRoom ??= {});
  for (const k of Object.keys(owners)) { const n = slashPath(k); if (n !== k) { owners[n] ??= owners[k]; delete owners[k]; } }
  return owners;
}
function pathWorktree(cwd: string) {
  for (const info of Object.values(repos)) for (const w of info.worktrees) if (!w.main && insidePath(cwd, w.path)) return w.path;
  return worktreeRootOf(cwd);
}
let timerRepos: NodeJS.Timeout | null = null;
function refreshReposSoon() { if (timerRepos) return; timerRepos = setTimeout(() => { timerRepos = null; refreshRepos().catch(() => {}); }, 400); }
sessions.on('session', () => aimOpen());
// a turn ended: what waited for it in the scheduled list goes out (scheduled.ts: hold)
// each conversation's Claude Code id and folder, by its id: a room message's way back to one closed since resumes it
// (ctxRooms.reopen); in memory, as the routes that use it (roomNotices.ts)
const seenConversations = new Map<string, { roomId: string; claudeId: string; cwd: string; title?: string }>();
sessions.on('session', (s: SessionSummary) => {
  if (!s.claudeId || s.machine) return;
  seenConversations.delete(s.id); seenConversations.set(s.id, { roomId: s.roomId, claudeId: s.claudeId, cwd: path.resolve(s.worktree ?? s.cwd), title: s.title });
  if (seenConversations.size > 1000) seenConversations.delete(seenConversations.keys().next().value!);
});
sessions.on('session', (s: SessionSummary) => { scheduled.learnClaudeId(s.id, s.claudeId); if (!busyState(s.state)) scheduled.turnEnded({ sessionId: s.id, claudeId: s.claudeId }); });
// lo que pide aprobación, también al móvil (y su mensaje se recoge en cuanto se responde, aquí o allí)
sessions.on('session', s => { slackRemote.request(s).catch(() => {}); });
sessions.on('entries', (sid, entries) => broadcast({ t: 'entries', sessionId: sid, entries }));
sessions.on('text', (sid, delta) => broadcast({ t: 'text', sessionId: sid, delta }));
// the handoff summary is written: the new session starts from it and the old one closes (server/handoff.ts)
sessions.on('handoff', (old: SessionSummary, summary: string) => {
  startFromHandoff({ start: m => startWork(undefined, { t: 'start', ...m }), close: id => sessions.close(id), moved: (o, id) => scheduled.retarget(o, id) }, old, summary)
    .catch(err => broadcast({ t: 'notice', level: 'error', text: t('server.handoffFailed', { error: (err as Error).message }) }));
});
sessions.on('removed', sid => { toolOutputs.drop(sid); broadcast({ t: 'sessionRemoved', sessionId: sid }); });
sessions.on('tool', () => {
  const before = store.state.jugador.cultivos.map(c => c.phase).join();
  store.state.jugador.toolsCalls++; growCrops(store); store.save();
  if (store.state.jugador.cultivos.map(c => c.phase).join() !== before) broadcast({ t: 'state', state: store.state as any });
});
// the plan's usage, in the top bar (server/planLimits.ts): from the events and, while a session lives, read now and
// then (after each turn, at most once a minute, and every 5 min)
planLimits.on('change', limits => broadcast({ t: 'limits', limits }));
let usageReadAt = 0;
function readPlanUsage() {
  if (Date.now() - usageReadAt < 60_000) return;
  usageReadAt = Date.now();
  sessions.planUsage().then(rl => planLimits.fromUsage(rl)).catch(() => {});
}
setInterval(readPlanUsage, 5 * 60_000).unref();
// the tokens spent, on hover over that meter (server/usageSpend.ts): the first read of the transcripts is the long one,
// so it is done once the game has started
setTimeout(() => usageSpend.buckets().catch(() => {}), 20_000).unref();
// límites de uso del plan de Claude: el refugio avisa (una vez por estado) en vez de callarlo
let lastLimit = '';
// the plan's 5-hour window as the sessions report it: next-window messages wait for it to end (scheduled.ts)
const usage: UsageWindow = {};
sessions.on('limit', (i: any) => {
  const resets = resetMs(i?.resetsAt);
  if (resets && (!i.rateLimitType || i.rateLimitType === 'five_hour')) usage.endsAt = resets;
  if (stopsWork(i)) usage.blockedUntil = resets ?? Date.now() + UNKNOWN_RESET_MS; else if (i?.status === 'allowed') delete usage.blockedUntil;
  planLimits.fromEvent(i);
  if (!i || i.status === 'allowed') { lastLimit = ''; return; }
  const key = i.status + i.rateLimitType; if (key === lastLimit) return; lastLimit = key;
  const type = ({ five_hour: t('server.limit.fiveHour'), seven_day: t('server.limit.weekly'), seven_day_opus: t('server.limit.weeklyOpus'), seven_day_sonnet: t('server.limit.weeklySonnet') } as any)[i.rateLimitType] ?? '';
  const renews = i.resetsAt ? t('server.limit.renews', { when: new Date(i.resetsAt * (i.resetsAt < 1e12 ? 1000 : 1)).toLocaleString(locale(), { weekday: 'long', hour: '2-digit', minute: '2-digit' }) }) : '';
  broadcast({ t: 'notice', level: i.status === 'rejected' ? 'error' : 'warning', text: i.status === 'rejected' ? t('server.limit.reached', { type: type, renews: renews }) : t('server.limit.close', { type: type, renews: renews, pct: i.utilization ? ` (${Math.round(i.utilization * 100)} %)` : '' }) });
});
sessions.on('turn', r => {
  readPlanUsage();
  // cada tarea terminada produce algo en el refugio: chatarra y, a veces, una pieza para la guía de campo
  if (r.state === 'finished' && r.turnTools > 0) {
    const p = taskReward(store, r.turnTools);
    broadcast({ t: 'state', state: store.state as any });
    broadcast({ t: 'reward', roomId: r.roomId, scrap: p.scrap, ...(p.pieza ? { piece: { name: tIs(p.pieza.nombre), rarity: tIs(p.pieza.rarity) } } : {}) });
  }
  const room = store.state.rooms.find(x => x.id === r.roomId); if (room && r.claudeId && room.lastSession !== r.claudeId) { room.lastSession = r.claudeId; store.save(); }
});

// las conversaciones abiertas, en disco: si el refugio entero se cae, `./shelter superficie` las retoma fuera
let openTimer: NodeJS.Timeout | null = null;
function aimOpen() {
  if (openTimer) return;
  openTimer = setTimeout(() => {
    openTimer = null;
    if (switchingOff) return;
    const list = sessions.list().filter(s => s.state !== 'closed' && s.claudeId && !s.machine).map(s => ({ claudeId: s.claudeId, cwd: s.cwd, title: s.title, label: placeOf(s), state: s.state, permissions: s.permissionMode }));
    try { writeFileSync(path.join(DATA, 'open-sessions.json'), JSON.stringify(list), { mode: 0o600 }); } catch {}
  }, 1000);
}

// ---------------------------------------------------------------- salir a la superficie
// Lo que estaba en el juego (conversaciones y terminales) sigue en tu escritorio: el botón ↗ de cada ventana, la tecla
// de pánico (⇧⌥⌘Esc), `./shelter superficie` o, solo, si el juego se cae (desktop.ts)
const SHELTER = path.join(ROOT, 'shelter');
const uploading = new Set<string>();   // conversaciones que ya van camino de la superficie (no se abren dos veces)
async function exitASurface(d: Record<string, any>) {
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  const sessionIds = (d.all ? sessions.list().filter(s => s.state !== 'closed').map(s => s.id) : list(d.sessions)).filter(id => !uploading.has(id));
  for (const id of sessionIds) uploading.add(id);
  try { return await upload(d, sessionIds); } finally { for (const id of sessionIds) uploading.delete(id); }
}
async function upload(d: Record<string, any>, idsSes: string[]) {
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  const idsTerm = d.all ? terminals.openSessions().filter(t => !t.fuera).map(t => t.id) : list(d.terminals).filter(id => terminals.exists(id));
  const notices: string[] = [];
  const roomOf = (cwd: string) => { const s = store.state.rooms.find(x => x.id === pathRoom(cwd)); return s ? roomNameIs(s) : path.basename(cwd); };
  // primero las terminales (al momento); las conversaciones que trabajan tardan un poco en pararse
  const terms: ItemDesktop[] = [];
  if (idsTerm.length && !terminals.outsideAccepts()) notices.push(t('server.oldTerminalsCannotGoOut'));
  else for (const id of idsTerm) { const term = terminals.openSessions().find(x => x.id === id); if (term) terms.push({ title: t('server.surface.terminalTitle', { folder: roomOf(term.cwd) }), command: hookCommand(SHELTER, terminalSocket(), id) }); }
  let app = '';
  const open = async (items: ItemDesktop[], windowNew: boolean) => { try { app = await openInDesktop(items, { windowNew }); return true; } catch (e) { notices.push((e as Error).message); return false; } };
  if (terms.length) await open(terms, !!d.windowNew);
  const taken = (await Promise.all(idsSes.map(id => sessions.takeOut(id).catch(e => { notices.push((e as Error).message); return null; })))).filter(Boolean) as Awaited<ReturnType<typeof sessions.takeOut>>[];
  const conv = taken.map(r => ({ title: `${placeOf(r)} · ${r.title}`, command: resumeCommand(r) }));
  if (conv.length && !(await open(conv, !!d.windowNew && !terms.length)))
    notices.push(t('server.conversationsSavedResume', { commands: taken.map(r => `claude --resume ${r.claudeId}`).join(', ') }));
  if (terms.length || conv.length) broadcast({ t: 'notice', level: 'info', text: t('server.surface.toTheSurface', { n: conv.length, m: terms.length, app: app || t('server.surface.yourDesktop') }) });
  for (const a of notices) broadcast({ t: 'notice', level: 'warning', text: a });
  return { sessions: conv.length, terminals: terms.length, notices, app };
}
// To the phone: Remote Control in place on those live conversations (all, without ids); they stay in the game
// (sessions.phone). The intercom's 📱, ⌘K, the Esc menu and the remote bot's buttons
async function toPhone(ids?: string[]) {
  const live = sessions.list().filter(s => s.state !== 'closed' && (ids ? ids.includes(s.id) : !sessions.get(s.id)?.options.reviewer));
  const notices: string[] = [];
  const done = await Promise.all(live.map(s => sessions.phone(s.id, true).then(() => true, e => { notices.push(`${placeOf(s)} · ${s.title}: ${(e as Error).message}`); return false; })));
  return { sessions: done.filter(Boolean).length, notices };
}
// A la app de Claude: una conversación abierta se cierra antes en el juego (no se escribe en dos sitios a la vez);
// una del archivo (claudeId) va tal cual, si no está viva aquí
async function toClaudeApp(d: Record<string, any>) {
  let claudeId = String(d.claudeId ?? '');
  if (d.sessionId) {
    const id = String(d.sessionId);
    if (uploading.has(id)) return { claudeId: null };
    uploading.add(id);
    try { claudeId = (await sessions.takeOut(id, t('server.theClaudeApp'))).claudeId; } finally { uploading.delete(id); }
  } else if (sessions.list().some(s => s.claudeId === claudeId && s.state !== 'closed')) throw new Error(t('server.thatConversationIsOpenIn'));
  await openInAppClaude(claudeId);
  broadcast({ t: 'notice', level: 'info', text: t('server.theConversationContinuesInThe') });
  return { claudeId };
}
// tras sacar terminales, se espera a que se enganchen fuera antes de cerrar nada (si no, se irían con el juego)
async function waitHooks(ids: string[], ms = 10_000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 200))) if (ids.every(id => !terminals.exists(id) || terminals.outside(id) > 0)) return;
}

// ---------------------------------------------------------------- repos y visitantes
// GitHub en la sala de Control de Versiones: solo con la integración conectada (en DEMO, de prueba; apagada, nada), con
// su token si lo hay
async function connectionGitHub() {
  const r = store.state.integrations.github;
  if (r?.mode !== 'real') return { real: false, off: r?.mode !== 'demo' };
  const token = r.secrets?.includes('token') ? await readSecret('github.token').catch(() => null) : null;
  return { real: true, token: token ?? undefined };
}
// the shared read of GitHub (githubSnapshot.ts): one round a cycle on this timer; every poller below reads it
const snapshotOf = async (token?: string) => (await import('./git.ts')).snapshot.get({ token });
setInterval(() => { connectionGitHub().then(c => c.real ? snapshotOf(c.token) : undefined).catch(err => console.error('GitHub:', String((err as Error).message).split('\n')[0])); }, CYCLE).unref();
// un repo de ejemplo que ya no usa ninguna sala (se ha retirado o vinculado a otra carpeta): su copia, a la papelera
// (se recupera desde el Finder). Las carpetas tuyas nunca se tocan
async function throwCloneOfExample(filePath?: string) {
  if (!filePath || !isCloneOfExample(filePath) || !existsSync(filePath) || store.state.rooms.some(s => s.path === filePath)) return;
  try { const { moveToTrash: toTrash } = await import('./files.ts'); await toTrash(path.dirname(filePath), [path.basename(filePath)]); }
  catch (err) { console.error('No pude tirar a la papelera el repo de ejemplo:', (err as Error).message); }
}
// una carpeta pasa a ser sala (desde la Puerta o al tomar la raíz de repos), con su recluta: el que viene de la puerta o
// uno nuevo. Devuelve su id ('' si ya tenía sala)
async function addRoom(filePath: string, dweller?: any): Promise<string> {
  const type = projectType(filePath);
  const info = await infoRepo(filePath);
  const isWing = !info.isGit && (info.subrepos?.length ?? 0) > 1;
  // id y hueco se deciden dentro del mismo cambio (dos reclutamientos a la vez no comparten hueco ni nombre)
  let id = '';
  store.change(x => {
    if (x.rooms.some(s => s.path === filePath) || x.hidden?.some(o => o.room.path === filePath)) return;
    const base = roomIdOf(filePath);
    id = x.rooms.some(s => s.id === base) ? base + '-' + Date.now().toString(36) : base;
    // entra en la planta de repos por orden alfabético (las demás se corren lo que haga falta)
    x.rooms = distribute([...x.rooms, { id, type: isWing ? 'coordination' : 'repo', name: isWing ? wingName(x.rooms, filePath) : path.basename(filePath), path: filePath, floor: 0, side: 'left', orden: 0, variant: STYLE_PALETTE[roomStyle(filePath, type)], style: roomStyle(filePath, type), area: areaByType(type) }]);
    // el recluta: el que viene de la puerta, o uno nuevo con el aspecto menos visto del refugio
    const card = dweller && typeof dweller === 'object' && dweller.name ? dweller : generateRecruit(Date.now() % 1e9, x.dwellers.map(h => h.name.toLowerCase()), false, x.dwellers.map(h => h.type));
    const h = cleanDweller({ ...card, roomId: id });
    if (h) { if (x.dwellers.some(o => o.id === h.id)) h.id += '-' + Date.now().toString(36); x.dwellers.push(h); }
    x.dwellers = tonesForRepeated(x.dwellers);   // si repite modelo, otro tono desde ya (no al siguiente arranque)
  });
  if (id) repos[id] = info;
  return id;
}
// retira una sala de repo (ya comprobado que nadie trabaja en ella): cierra sus conversaciones y sus terminales
function removeRoom(sr: { id: string; path?: string }) {
  closeRoom(sr);
  store.change(x => { x.rooms = distribute(x.rooms.filter(s => s.id !== sr.id)); x.dwellers = x.dwellers.filter(h => h.roomId !== sr.id); });
  delete repos[sr.id];
}
// cierra las conversaciones, las terminales y el Remote Control de una sala que sale del juego (retirada u oculta)
function closeRoom(sr: { id: string; path?: string }) {
  for (const sess of sessions.list()) if (sess.roomId === sr.id) sessions.close(sess.id);
  // las terminales abiertas dentro de su carpeta se cierran con ella (no quedan shells invisibles)
  if (sr.path) for (const t of terminals.openSessions()) if (insidePath(t.cwd, sr.path)) terminals.close(t.id);
  controlRemoto.shutDown(sr.id);
}
// La raíz de repos recién elegida (bienvenida o cámara acorazada): entra cada repo de git de primer nivel (y las alas,
// carpetas con varios repos dentro) y se retiran las salas de repo de fuera de ella, salvo con alguien trabajando.
// Con la raíz en el hogar o en / no se toca nada (son demasiado amplias: ahí, la Puerta sugiere)
// las carpetas que ya tienen sala, a la vista u oculta (ni la raíz ni la Puerta las vuelven a proponer)
const takenFolders = (e: typeof store.state) => [...e.rooms.map(s => s.path), ...(e.hidden ?? []).map(o => o.room.path)].filter(Boolean) as string[];
async function takeRoot() {
  const e = store.state, root = reposRoot(e);
  if (root === os.homedir() || root === path.parse(root).root || !existsSync(root)) return;
  const busy = (id: string) => sessions.list().some(s => s.roomId === id && ['starting', 'working', 'waiting'].includes(s.state));
  const outside = e.rooms.filter(s => (s.type === 'repo' || s.type === 'coordination') && s.id !== PLANNING_ROOM && s.path && !(insidePath(s.path, root) && !samePath(s.path, root)) && !busy(s.id));
  for (const sr of outside) { removeRoom(sr); await throwCloneOfExample(sr.path); }
  // las ocultas de fuera de la nueva raíz se olvidan (como las retiradas); las de dentro siguen sin volver
  const under = (p?: string) => insidePath(p, root) && !samePath(p, root);
  if (e.hidden?.some(o => !under(o.room.path))) store.change(x => { x.hidden = x.hidden?.filter(o => under(o.room.path)); });
  for (const c of suggestions(e.reposRoot, takenFolders(e))) {
    if (c.group || !c.isGit && ((await infoRepo(c.path)).subrepos?.length ?? 0) < 2) continue;
    try { await addRoom(c.path); } catch (err) { console.error(`No pude meter ${c.path} en el refugio:`, (err as Error).message); }
  }
  broadcast({ t: 'state', state: store.state as any }); broadcast({ t: 'repos', repos });
}
async function refreshRepos() {
  const rooms = store.state.rooms.filter(s => s.path);
  // with each repo room's GitHub remote read too: a review's hologram is placed and looks by it (reviewCopies), and
  // with the remote still unread it would first stand in the Review room as Lupe and then swap to its repo room dweller
  await Promise.all(rooms.map(async s => { [repos[s.id]] = await Promise.all([infoRepo(s.path!), s.type === 'repo' ? roomRepo(s.path!) : undefined]); }));
  reviewCopies();
  // which room works inside each worktree (it can't be discarded with someone inside) and whose task it is: kept while
  // the folder and its room exist, whatever happens to that room's dweller
  const owners = worktreeRoom();
  if (dropStaleWorktreeRooms(owners, store.state.rooms.map(r => r.id), existsSync)) store.save();
  for (const info of Object.values(repos)) for (const w of info.worktrees) {
    const s = sessions.list().find(x => x.state !== 'closed' && insidePath(x.cwd, w.path));
    w.busy = s?.roomId;
    // the client draws it as its room's dweller; a review's hologram keeps the look reviewCopies gave it
    if (!w.main && !w.review) w.room = owners[w.path] ?? s?.roomId;
  }
  broadcast({ t: 'repos', repos });
}
// `wts`: las rutas de los worktrees de cada sala, si se acaban de leer (si no, las del último repaso de los repos)
function visitors(wts?: Map<string, string[]>): Visitor[] {
  // las del propio refugio no son visitantes, tampoco las de antes de reiniciar el servidor (última de cada habitante)
  const own = new Set([...sessions.list().map(s => s.claudeId), ...store.state.rooms.map(r => r.lastSession), ...ownIds].filter(Boolean));
  const out: Visitor[] = [];
  // en la carpeta de la sala y en cada uno de sus worktrees (cada uno es otro proyecto para Claude Code)
  const seen = new Set<string>();
  const live = liveSessions();
  const inGame = new Set(sessions.list().filter(s => s.state !== 'closed').map(s => s.claudeId).filter(Boolean));
  for (const s of store.state.rooms) {
    if (!s.path || s.type === 'bridge') continue;
    const dirs = [s.path, ...(wts?.get(s.id) ?? (repos[s.id]?.worktrees ?? []).filter(w => !w.main).map(w => w.path))];
    // las abiertas ahora (aunque estén quietas) y las que han escrito hace poco (Claude Code sin ficha de sesión)
    for (const dir of dirs) for (const tr of [...live.filter(v => samePath(v.cwd, dir)), ...recentTranscripts(dir)]) {
      // una abierta fuera ahora mismo es visitante aunque el refugio la llevara antes (salió a la superficie, se retomó
      // en la app de Claude): solo no lo es la que el refugio tiene abierta ahora
      const outside = 'cwd' in tr;
      if ((outside ? inGame : own).has(tr.id) || seen.has(tr.id)) continue;
      seen.add(tr.id);
      out.push({ claudeId: tr.id, roomId: s.id, cwd: dir, title: t('server.sessionInATerminal'), modified: tr.modified, ...(dir !== s.path ? { worktree: dir } : {}) });
    }
  }
  return out;
}
setInterval(() => { refreshRepos().catch(() => {}); }, 20_000).unref();
// limpieza de adjuntos de más de una semana
attachments.clean();
// and of the compares whose task is finished or that are over two weeks old (compare.ts)
cleanCompares().catch(() => {});
setInterval(() => { cleanCompares().catch(() => {}); }, 5 * 60_000).unref();

// a task's places (server/taskPages.ts): its worktrees in every room (a task can span repos), those rooms' plans folders
// (its own and archived) and the game's archive of it
const TASK_ARCHIVE = path.join(DATA, 'task-pages');
function taskPlaces(key: string) {
  const worktrees: string[] = [], folders = [path.join(TASK_ARCHIVE, key)];
  for (const r of store.state.rooms) for (const w of repos[r.id]?.worktrees ?? []) {
    if (w.main || w.review || !worktreeHasTask(w, key)) continue;
    worktrees.push(w.path);
    if (r.plansFolder) folders.push(path.join(r.plansFolder, key), path.join(r.plansFolder, 'archivo', key));
  }
  return { worktrees, folders };
}
cleanArchive(TASK_ARCHIVE).catch(() => {});
setInterval(() => { cleanArchive(TASK_ARCHIVE).catch(() => {}); }, 6 * 3_600_000).unref();
setInterval(() => broadcast({ t: 'visitors', visitors: visitors() }), 15_000).unref();
// las sesiones terminadas, leídas y quietas media hora se cierran solas (la conversación queda para retomarla)
// y nunca hay más de 12 procesos de Claude Code vivos: se cierran las terminadas más antiguas (aunque no se hayan leído).
// Nunca las que el Supervisor tiene a la vista o con algo escrito en su intercomunicador (enUso): se le cerraban
// mientras escribía una respuesta larga. Those of a worktree already removed close as soon as they are idle and read
const inUse = new Map<WebSocket, Set<string>>();
setInterval(() => {
  const used = new Set([...inUse.values()].flatMap(x => [...x]));
  // a worker leaves the master's conversations to the master
  const ours = sessions.list().filter(s => !worker?.owns(s.id));
  for (const id of orphanedConversations(ours.filter(s => !s.machine), used, existsSync, reviewsRoot())) sessions.close(id);
  for (const s of ours) if ((s.state === 'finished' || s.state === 'idle') && !s.unread && !used.has(s.id) && Date.now() - s.updated > 30 * 60_000) sessions.close(s.id);
  const still = ours.filter(s => (s.state === 'finished' || s.state === 'idle' || s.state === 'error') && !used.has(s.id)).sort((a, b) => a.updated - b.updated);
  const live = sessions.list().filter(s => s.state !== 'closed').length;
  for (const s of still.slice(0, Math.max(0, live - 12))) sessions.close(s.id);
}, 60_000).unref();

// avisos que preguntan sí o no al Supervisor (protocolo: NoticeQuestion): se quedan a la vista hasta contestarlos y la
// respuesta llega con la acción aviso.responder. Si el servidor se reinicia antes, la pregunta se pierde (no se hace nada)
const questions = new Map<string, (si: boolean) => Promise<void>>();
function ask(text: string, buttons: { si: string; no: string }, answer: (si: boolean) => Promise<void>) {
  const id = randomUUID();
  questions.set(id, answer);
  broadcast({ t: 'notice', level: 'warning', text, question: { id, ...buttons } });
}

// un mensaje a la conversación de una sala en una carpeta (su copia principal o un worktree): la abierta ahí; si no, se
// retoma la última de ahí (si no sigue abierta fuera) o se empieza una
async function sendToFolder(roomId: string, cwd: string, text: string, permissions: 'plan') {
  const open = openInFolder(roomId, cwd);
  if (open) return ctxPlan.notify(open.id, text);
  if (await resumeInFolder(roomId, cwd, text, permissions)) return true;
  await startWork(undefined, { t: 'start', roomId, prompt: text, options: { cwd: path.resolve(cwd), permissions } });
  return true;
}
const openInFolder = (roomId: string, cwd: string) => sessions.list().find(x => x.state !== 'closed' && x.roomId === roomId && path.resolve(x.worktree ?? x.cwd) === path.resolve(cwd));
// the last conversation in a folder resumed with `texto` (none still open outside the game, and never an old fork): its id,
// or none if there is no such conversation
async function resumeInFolder(roomId: string, cwd: string, text: string, permissions: 'plan' | 'auto'): Promise<string | undefined> {
  const previous = await lastInFolder(cwd);
  return previous && startWork(undefined, { t: 'start', roomId, prompt: text, options: { cwd: path.resolve(cwd), permissions, resume: previous.claudeId } });
}
async function lastInFolder(cwd: string) {
  const dir = path.resolve(cwd), outside = outsideOpen();
  return (await sessions.history(dir).catch(() => [])).filter(x => (!x.cwd || path.resolve(x.cwd) === dir) && !x.fork && !outside.has(x.claudeId.toLowerCase())).sort((a, b) => b.modified - a.modified)[0];
}

// las revisiones de tus PR (prReviews.ts), cada minuto con GitHub conectado: a la conversación de la rama del PR
const remote = new Map<string, string | undefined>();
const roomRepo = (filePath: string) => remote.has(filePath) ? Promise.resolve(remote.get(filePath))
  : new Promise<string | undefined>(ok => execFile('git', ['-C', filePath, 'remote', 'get-url', 'origin'], { timeout: 6000, env: gitEnvironment() }, (err, out) => { const r = err ? undefined : remoteRepo(String(out)); if (!err) remote.set(filePath, r); ok(r); }));
// las salas de repo git, con sus worktrees (and the branches each one had: a PR goes to the worktree that made it) y su
// repo de GitHub (owner/nombre)
const repoRooms = () => Promise.all(store.state.rooms.filter(s => s.type === 'repo' && s.path && repos[s.id]?.isGit).map(async s => ({
  id: s.id, name: s.name, path: s.path!, branch: repos[s.id]?.branch, repo: await roomRepo(s.path!),
  worktrees: await Promise.all((repos[s.id]?.worktrees ?? []).map(async w => (w.main ? w : { ...w, visited: await branchesVisited(w.path) }))),
})));
const prReviews = new ReviewsPR(DATA, {
  connection: connectionGitHub,
  query: async token => { const s = await snapshotOf(token); return searchView(s, s.open); },
  rooms: repoRooms,
  sessions: () => sessions.list(),
  notify: notifyPR,
  // sin conversación abierta en el worktree de la tarea: se retoma la última de ahí o se empieza, en modo plan
  open: (roomId, cwd, text) => sendToFolder(roomId, cwd, text, 'plan'),
  delivered: (roomId, worktree, pr, events) => {
    broadcast({ t: 'messenger', since: 'git', a: [roomId], reason: 'review', worktree });
    // que se vea: si no estás mirando esa conversación, la entrega pasaba desapercibida
    const room = store.state.rooms.find(s => s.id === roomId)?.name ?? roomId, authors = [...new Set(events.map(e => e.author))].join(', ');
    broadcast({ t: 'notice', level: 'info', group: 'review', text: t('server.newReviewDelivered', { authors, number: pr.number, repo: pr.repo, room: room, branch: pr.branch }) });
  },
  withoutConversation: (text, openRoom) => broadcast({ t: 'notice', level: 'info', text, ...(openRoom ? { openRoom } : {}) }),
});
setInterval(() => { prReviews.poll().catch(err => console.error('Revisiones de PR:', String((err as Error).message).split('\n')[0])); }, 60_000).unref();

// la CI que falla en tus PR (ciFailures.ts), cada minuto con GitHub conectado: una vez por PR y commit, a la conversación
// del worktree del PR (como las revisiones), con la clave de su tarea y los PR que esperan a ese
const roomRepoById = (id: string) => { const s = store.state.rooms.find(x => x.id === id); return s?.path ? roomRepo(s.path) : Promise.resolve(undefined); };
const ciFailures = new CIFailures(DATA, {
  connection: connectionGitHub,
  query: async token => { const s = await snapshotOf(token); return searchView(s, s.open); },
  log: async (repo, run, token) => (await import('./git.ts')).gh(['run', 'view', String(run), '-R', repo, '--log-failed'], token, 30_000),
  blockers: async prs => blockersBetween(prs, prBlockers.all(), await tasksOrder(plans.all(), roomRepoById)),
  rooms: repoRooms,
  sessions: () => sessions.list(),
  notify: notifyPR,
  open: (roomId, cwd, text) => sendToFolder(roomId, cwd, text, 'plan'),
  delivered: (roomId, worktree, pr, blocks) => {
    broadcast({ t: 'messenger', since: 'git', a: [roomId], reason: 'ci', worktree });
    const room = store.state.rooms.find(s => s.id === roomId)?.name ?? roomId, key = pRKey(pr);
    broadcast({ t: 'notice', level: 'warning', group: 'ci', text: t('server.ciFailureDelivered', {
      key: key ? `[${key}] ` : '', number: pr.number, repo: pr.repo, room: room, branch: pr.branch, checks: pr.failures.map(f => f.name).slice(0, 3).join(', ') || 'CI',
      blocks: blocks.length ? t('server.ciFailureBlocks', { prs: blocks.join(', ') }) : '',
    }) });
  },
  withoutConversation: text => broadcast({ t: 'notice', level: 'info', text }),
});
setInterval(() => { ciFailures.poll().then(() => scheduled.sweep()).catch(err => console.error('Fallos de CI:', String((err as Error).message).split('\n')[0])); }, 60_000).unref();

// the permission modes a conversation the game resumes on its own may get (none that skips permissions)
const SAFE_MODES = ['auto', 'default', 'acceptEdits', 'plan'];
// mensajes programados (scheduled.ts): cada minuto, lo vencido a su conversación (abierta o retomada en su carpeta,
// en modo plan) o a su sala como send_to_room. El primer repaso, cuando ya se han leído los worktrees de las salas
const scheduled: Scheduled = new Scheduled(DATA, {
  // a worker sends none of the master's while joined (the master does); split, only what is this shelter's: written here
  // since the split, or to one of its own conversations
  mayDeliver: x => {
    if (!worker) return true;
    if (worker.connected) return false;
    const since = workerSync.journal.since;
    return (since !== undefined && x.created >= since) || (x.target.type === 'conversation' && sessions.list().some(s => s.id === (x.target as { sessionId?: string }).sessionId && !s.machine));
  },
  session: id => sessions.list().find(s => s.id === id),
  busy: d => busyState(sessions.list().find(s => s.state !== 'closed' && ((d.sessionId && s.id === d.sessionId) || (d.claudeId && s.claudeId === d.claudeId)))?.state),
  rooms: () => ctxRooms.rooms(),
  toConversation: async (x, text) => {
    const d = x.target, room = store.state.rooms.find(s => s.id === d.roomId);
    // the open one, else that conversation resumed (with its worktree gone, from the room's folder); a new one only without its transcript
    const to = deliveryTo(d, { open: sessions.list().filter(s => s.state !== 'closed'), exists: existsSync, roomFolder: room ? folderOf(room) : d.cwd, transcript: c => !!transcriptFile(c, d.cwd) });
    let id: string;
    // straight in (not ctxPlan.notify, which would hold it again): scheduled.ts only delivers when it may
    if ('open' in to) { sessions.deliver(to.open, text, x.from ?? { kind: 'scheduled' }); id = to.open; }
    else {
      if (!room) throw new Error(t('server.scheduledNoRoom'));
      // background work the Overseer left is their own job (the intercom's default mode); a dweller's own reminder, in plan mode
      // a turn cut by closing the game, in the mode it had (never one that skips permissions)
      const permissions = x.cut ? (SAFE_MODES.includes(x.cut.permissions ?? '') ? x.cut.permissions : 'auto') : x.overseer || x.from?.kind === 'room' ? 'auto' : 'plan';
      id = await startWork(undefined, { t: 'start', roomId: room.id, prompt: text, options: { cwd: to.cwd, permissions, resume: 'resume' in to ? to.resume : undefined } });
    }
    const where = room ? roomNameIs(room) : d.roomId, fresh = 'fresh' in to && (d.sessionId || d.claudeId);
    // one that waited for a turn to end was already announced when sent: it just goes in (unless it had to start anew)
    if (x.from && !fresh) return id;
    const cwd = 'open' in to ? d.cwd : to.cwd;
    broadcast({ t: 'delivery', room: d.roomId, sessionId: id, ...(room && path.resolve(cwd) !== path.resolve(folderOf(room)) ? { worktree: cwd } : {}) });
    broadcast({ t: 'notice', level: fresh ? 'warning' : 'info', group: 'scheduled', text: t(fresh ? 'server.scheduledNewConversation' : 'server.scheduledDelivered', { room: where, summary: summary(x.message), title: d.title ?? '' }) });
    return id;
  },
  // a send_to_room over the limit keeps its own `important`; one scheduled with schedule_message waits for a busy turn as before
  toRoom: (x, text) => sendToRoom(ctxRooms, x.origin.roomId, { room: x.target.room, key: x.target.key, thread: x.target.thread, message: text, important: x.overLimit ? x.important : true }, x.origin.sessionId, { scheduled: true }),
  wake: at => { setTimeout(() => { scheduled.sweep().catch(() => {}); }, Math.max(0, at - Date.now()) + 1_000).unref(); },
  changed: list => broadcast({ t: 'scheduled', list }),
  notice: text => broadcast({ t: 'notice', level: 'warning', text }),
  usage: () => usage,
  settled: prSettled,
});
// the shared state, now that every store exists: a worker's journal goes on if it restarted split; a master logs each
// change of its documents (polled each second while it has helpers) for its workers' backups, and says where it is
// every 15 s so a worker that missed something asks again
workerSync.begin();
if (!worker) {
  const stateLog = new StateLog(path.join(helpersDir(DATA), 'state'), sharedDocs);
  helperHub.useSync(stateLog);
  let ticks = 0;
  setInterval(() => {
    if (!helperHub.helpersStatus().helpers.length) return;
    helperHub.changes(stateLog.poll());
    if (++ticks % 15 === 0) helperHub.fresh();
  }, 1000).unref();
}
setTimeout(() => {
  const sweep = () => { scheduled.sweep().catch(err => console.error('Mensajes programados:', String((err as Error).message).split('\n')[0])); };
  sweep(); setInterval(sweep, 60_000).unref();
}, 15_000).unref();

// conversations stopped by the usage limit (limitResume.ts): resumed one at a time once it renews, in their folder by
// Claude Code id if they are no longer open. Never with more permissions than they had
const limitResumes: LimitResumes = new LimitResumes(DATA, {
  resume: async (x, text) => {
    const open = sessions.list().find(s => s.state !== 'closed' && s.claudeId === x.claudeId);
    if (open) {
      if (!open.limit) return 'gone';   // the Overseer already continued it
      if (!ctxPlan.notify(open.id, text)) throw new Error(t('server.thatConversationIsStillOpen'));
      return 'ok';
    }
    if (!existsSync(x.cwd)) return 'gone';
    const roomId = x.roomId && store.state.rooms.some(r => r.id === x.roomId) ? x.roomId : pathRoom(x.cwd);
    const room = store.state.rooms.find(r => r.id === roomId);
    if (!room) return 'gone';
    const id = await startWork(undefined, { t: 'start', roomId: room.id, prompt: text, options: { cwd: x.cwd, resume: x.claudeId, permissions: SAFE_MODES.includes(x.permissions ?? '') ? x.permissions : 'auto', model: x.model, effort: x.effort } });
    broadcast({ t: 'delivery', room: room.id, sessionId: id, ...(path.resolve(x.cwd) !== path.resolve(folderOf(room)) ? { worktree: x.cwd } : {}) });
    return 'ok';
  },
  changed: list => { for (const x of list) sessions.limitAt(x.claudeId, x.resumeAt); },
  notice: text => broadcast({ t: 'notice', level: 'info', text }),
});
sessions.on('limitStopped', (r: SessionSummary & { stoppedAt: number }) => {
  if (!r.claudeId || !r.limit) return;
  limitResumes.add({ claudeId: r.claudeId, cwd: path.resolve(r.worktree ?? r.cwd), roomId: r.roomId, title: r.title, permissions: r.permissionMode, model: r.model, effort: r.effort, stoppedAt: r.stoppedAt, resetsAt: r.limit.resetsAt });
});
sessions.on('limitCleared', (claudeId: string) => limitResumes.drop(claudeId));
sessions.on('limit', (i: any) => { if (stopsWork(i)) limitResumes.hold(resetMs(i.resetsAt) ?? Date.now() + UNKNOWN_RESET_MS); });
// on start, once the rooms' worktrees are read: conversations whose transcript ends in a limit stop (stopped before
// this existed, or with the queue lost) join the queue; then a round every half minute
setTimeout(() => {
  const folders = store.state.rooms.flatMap(r => [folderOf(r), ...(r.path ? (repos[r.id]?.worktrees ?? []).map(w => w.path) : [])]);
  const outside = outsideOpen(), live = new Set(sessions.list().map(s => s.claudeId));
  const found = scanStopped(folders).filter(f => !limitResumes.has(f.claudeId) && !live.has(f.claudeId) && !outside.has(f.claudeId.toLowerCase()));
  for (const f of found) limitResumes.add({ claudeId: f.claudeId, cwd: f.cwd, roomId: pathRoom(f.cwd), stoppedAt: f.at, resetsAt: f.resetsAt ?? f.at + UNKNOWN_RESET_MS, permissions: f.permissions });
  const first = limitResumes.list()[0];
  if (found.length && first) broadcast({ t: 'notice', level: 'info', text: t('server.limitFound', { n: limitResumes.list().length, when: new Date(first.resumeAt).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }) }) });
  const sweep = () => { limitResumes.sweep().catch(err => console.error('Reanudar tras el límite:', String((err as Error).message).split('\n')[0])); };
  sweep(); setInterval(sweep, 30_000).unref();
}, 20_000).unref();

// el pre-flight de una tarea (preflight.ts): sus partes en todas las salas, con sincronía, CI, revisión y bloqueos.
// Solo lectura; los PR de GitHub, a lo sumo una lectura por minuto (R en la ventana fuerza otra)
const prsPreflight = cachedPRs(async () => {
  const G = await import('./git.ts'), c = await connectionGitHub();
  const [recent, open] = await Promise.all([G.prsBoard(c), G.prsOpen(c).catch(() => ({ prs: [] as PRBoard[] }))]);
  const byUrl = new Map([...recent.prs, ...open.prs].map(p => [p.url, p]));
  return { prs: [...byUrl.values()], demo: recent.demo, error: recent.error };
});
// la lista «antes de subir» del Supervisor (ajustes.checklistPreflight, en la cámara acorazada): la primera vez se toma
// de la sección «Before pushing» de su ~/.claude/CLAUDE.md, una sola vez; luego es suya y se edita en el juego
function checklistItems(): string[] {
  const a = store.state.settings as any;
  if (!Array.isArray(a.checklistPreflight)) {
    let text = ''; try { text = readFileSync(path.join(os.homedir(), '.claude', 'CLAUDE.md'), 'utf8'); } catch {}
    a.checklistPreflight = checklistFromClaudeMd(text); store.save();
  }
  return (a.checklistPreflight as unknown[]).filter((x): x is string => typeof x === 'string');
}
// lo que el Supervisor hace con las páginas de comparación (validarlas o mandarles notas), atado a su commit
const pageReviews = new PageReviews(DATA, COMPARES_FOLDER);
const ctxPreflight: CtxPreflight = {
  prs: prsPreflight,
  // and the ones naming the task at any age: a task merged weeks ago is out of the board's two weeks (searched only when
  // the shared read has none of the task's)
  taskPrs: cachedTaskPRs(async key => (await import('./git.ts')).prsOfTask(await connectionGitHub(), key), async () => (await prsPreflight(false)).prs),
  // worktrees read live: repos[] refreshes every 20 s, and one made and pushed in between would escape the push gate
  rooms: async () => Promise.all((await repoRooms()).map(async s => {
    const live = await worktreeList(s.path).catch(() => []);
    return live.length ? { ...s, worktrees: live } : s;
  })),
  manual: () => prBlockers.all(),
  orden: () => tasksOrder(plans.all(), roomRepoById),
  verification: key => verifications.get(key),
  tracker: key => { const p = verifications.get(key); return taskTracker(ctxTrackers, key, !!p && finalCheckpoint(p)?.state === 'evidenced'); },
  plan: key => plans.get(key)?.parts.map(x => ({ roomId: x.roomId, room: x.room, title: x.title, waitA: x.waitA })),
  color: key => taskColors.colors([key])[key],
  compares: () => pageReviews.compares(),
  reviews: url => ({ ledger: prReviews.ledgerOf(url), threads: prReviews.threadsOf(url) }),
  ciChecks: url => ciFailures.checksOf(url),
  checklist: () => ({ items: checklistItems(), answers: key => pageReviews.checklistOf(key) }),
  git: (cwd, args) => new Promise((ok, fail) => execFile('git', ['-C', cwd, ...args], { timeout: 15_000, env: gitEnvironment() }, (err, o, e) => err ? fail(new Error(String(e || err.message).trim())) : ok(String(o)))),
};
// las del habitante (preflight_status, preflight_answer) y la puerta de `git push` de sus conversaciones
// production verification (verifications.ts): every five minutes, open what merged and keep the rechecks scheduled
const sweepVerifications = () => verifications.sweep({
  prs: async (key, plan) => {
    const [all, taskPrs] = await Promise.all([prsPreflight(false), ctxPreflight.taskPrs!(key, false).catch(() => [] as PRBoard[])]);
    const refs = new Set(plan.points.map(c => c.pr).filter(Boolean));
    return [...new Map([...taskPrs, ...all.prs].map(p => [p.url, p])).values()]
      .filter(p => p.state !== 'closed' && (pRTask(p) === key || refs.has(prRef(`${p.repo}#${p.number}`))))
      .map(p => ({ ref: prRef(`${p.repo}#${p.number}`)!, merged: p.state === 'merged' }));
  },
  inProdCheck: async key => !!(await taskTracker(ctxTrackers, key))?.inProdCheck,
  schedule: (c, when, message) => scheduled.scheduleGame(c, when, message),
  pending: id => scheduled.pending(id),
  cancel: id => { scheduled.cancel(id); },
  notify: (text, level) => broadcast({ t: 'notice', level, text }),
}).catch(err => console.error('Verificaciones:', String((err as Error).message).split('\n')[0]));
setTimeout(() => { sweepVerifications(); setInterval(sweepVerifications, 5 * 60_000).unref(); }, 30_000).unref();
// once per start: Jira's pair set up if it never was, and what is still without a prod-check status
setTimeout(() => {
  startupNotices(ctxTrackers).then(l => { for (const text of l) broadcast({ t: 'notice', level: 'info', text }); }).catch(() => {});
}, 90_000).unref();
const preflightToolset = preflightTools(ctxPreflight, (key, worktree, head, item, a) => pageReviews.answer(key, worktree, head, item, a));

// a worktree's cleanup requested by its own conversation (worktreeCleanup.ts): the game does it without a session once
// its conversations are idle and read, on every conversation change and in the minute sweep
const worktreeCleanup = new WorktreeCleanup(DATA, {
  git: (cwd, args) => new Promise((ok, fail) => execFile('git', ['-C', cwd, ...args], { timeout: 60_000, env: gitEnvironment() }, (err, o, e) => err ? fail(new Error(String(e || err.message).trim())) : ok(String(o)))),
  sessions: () => sessions.list(),
  used: () => new Set([...inUse.values()].flatMap(x => [...x])),
  close: async id => {
    sessions.close(id);
    for (let i = 0; i < 100 && sessions.list().some(x => x.id === id && x.state !== 'closed'); i++) await new Promise(r => setTimeout(r, 100));
  },
  scheduledIn: (roomId, w) => scheduledIn(scheduled.list(), { id: roomId, name: '', path: '', worktrees: repos[roomId]?.worktrees ?? [] }, { path: w, branch: '', main: false, changes: 0, advanced: 0 }).length,
  trash: async paths => (await import('./files.ts')).toTrash(paths),
  stopIn: dir => stopInFolder(dir),
  notice: (text, level = 'info') => broadcast({ t: 'notice', level, group: 'cleanup', text }),
  fallback: async (p, reason, merged) => { await cleanupThread(ctxRooms, p.roomId, p, p.note, reason, merged); },
  changed: () => { refreshRepos().catch(() => {}); },
  gameRoot: path.resolve(import.meta.dirname, '..'),
});
sessions.on('session', () => worktreeCleanup.kick());
setInterval(() => worktreeCleanup.kick(), 60_000).unref();

// las tareas con todos sus PR fusionados o cerrados (taskCleanup.ts), cada cinco minutos con GitHub conectado: el juego
// quita solo sus worktrees si no queda otro trabajo en ellos (si queda, avisa de qué), once a merged one is verified in production
const tasksCleanup = new TasksCleanup(DATA, {
  connection: connectionGitHub,
  prs: async c => {
    const G = await import('./git.ts');
    const [recent, open] = await Promise.all([G.prsBoard(c), G.prsOpen(c)]);
    if (recent.error) throw new Error(recent.error);
    // los abiertos de hace más de dos semanas no salen en el tablero: sin ellos, una tarea parecería terminada
    const byUrl = new Map([...recent.prs, ...open.prs].map(p => [p.url, p]));
    return [...byUrl.values()];
  },
  rooms: repoRooms,
  sessions: () => sessions.list(),
  scheduled: () => scheduled.list(),
  plans: () => verifications.states(),
  noPlan: (roomId, task, w, key, plan, session, skip) => {
    const room = store.state.rooms.find(s => s.id === roomId)?.name ?? roomId;
    // to the conversation that proposed the plan, else the latest in the worktree, else a new one there
    const c = plan?.conversation ?? (session ? { roomId, sessionId: session.id, claudeId: session.claudeId, cwd: path.resolve(session.worktree ?? session.cwd), title: session.title } : { roomId, cwd: path.resolve(w.path) });
    scheduled.scheduleGame(c, Date.now(), t(plan ? 'prompt.verification.cleanupUnapproved' : 'prompt.verification.cleanupNoPlan', { key: key }));
    ask(t(plan ? 'server.cleanupUnapproved' : 'server.cleanupNoPlan', { task: key, room: room, name: path.basename(w.path) }), { si: t('server.cleanupSkipVerification'), no: t('server.cleanupWaitVerification') }, async si => {
      if (!si) return;
      skip();
      tasksCleanup.poll().catch(err => console.error('Limpieza de tareas:', String((err as Error).message).split('\n')[0]));
    });
  },
  git: (cwd, args) => new Promise((ok, fail) => execFile('git', ['-C', cwd, ...args], { timeout: 60_000, env: gitEnvironment() }, (err, o, e) => err ? fail(new Error(String(e || err.message).trim())) : ok(String(o)))),
  trash: async paths => (await import('./files.ts')).toTrash(paths),
  stopIn: dir => stopInFolder(dir),
  archive: async (roomId, w) => {
    const key = taskKey(worktreeTask(w)), folder = store.state.rooms.find(s => s.id === roomId)?.plansFolder;
    if (key) await archiveTaskPages(w.path, folder ? path.join(folder, 'archivo', key) : path.join(TASK_ARCHIVE, key), folder ? path.join(folder, key) : undefined);
  },
  removed: (roomId, task, w, loose, missing) => {
    const room = store.state.rooms.find(s => s.id === roomId)?.name ?? roomId;
    const text = [t('server.cleanupRemoved', { task: task.task, room: room, name: path.basename(w.path), branch: w.branch || '—' })];
    if (missing) text.push(t('server.cleanupHalfDeleted', { n: missing }));
    if (loose) text.push(t('server.cleanupTrashed', { n: loose }));
    broadcast({ t: 'notice', level: 'info', group: 'cleanup', text: text.join(' ') });
  },
  ask: (roomId, task, w, what, remove) => {
    const room = store.state.rooms.find(s => s.id === roomId)?.name ?? roomId;
    const text = what.map(x => x.type === 'conversation' ? t('server.cleanupLeftOpen') : t(x.type === 'changes' ? 'server.cleanupLeftChanges' : x.type === 'stash' ? 'server.cleanupLeftStash' : x.type === 'scheduled' ? 'server.cleanupLeftScheduled' : 'server.cleanupLeftCommits', { n: x.n })).join(', ');
    ask(t('server.cleanupLeft', { task: task.task, room: room, path: w.path, what: text }), { si: t('server.cleanupRemoveAnyway'), no: t('server.cleanupKeep') }, async si => {
      if (!si) return;
      const r = await remove().catch(e => { broadcast({ t: 'notice', level: 'error', text: t('server.cleanupCouldNot', { path: w.path, error: String((e as Error).message).split('\n')[0].slice(0, 160) }) }); return undefined; });
      if (r === 'waiting') broadcast({ t: 'notice', level: 'info', text: t('server.cleanupWhenClosed', { path: w.path }) });
    });
  },
  changed: () => { refreshRepos().catch(() => {}); },
  pending: w => worktreeCleanup.has(w),
});
setInterval(() => { tasksCleanup.poll().catch(err => console.error('Limpieza de tareas:', String((err as Error).message).split('\n')[0])); }, 5 * 60_000).unref();

// the Review room (reviewRoom.ts): others' PRs that ask for the Overseer's review, every minute with GitHub connected;
// each review opened has its folder (its copy, not in the repos' rooms' .git: reviewCopy.ts) and its conversation in the room
const reviewsRoot = () => { const s = store.state.rooms.find(x => x.id === REVIEW_ROOM); return s ? folderOf(s) : path.join(DATA, 'salas', REVIEW_ROOM); };
hideWorktreesUnder([reviewsRoot()]);
let reviewState: { state: ReviewBoard['state']; error?: string } = { state: 'reading' };
const reviewBoard = (): ReviewBoard => ({ ...reviewState, reviews: reviewState.state === 'ok'
  ? reviewRoom.reviews().map(r => ({ ...r, prs: r.prs.map(p => { const ai = prAiReviews.ofPR(p.url), page = prAiReviews.pageOf(p.url); return { ...p, ...ai ? { ai } : {}, ...page ? { page } : {} }; }) })) : [] });
// the started reviews stand in the Review room as holograms: their folders, as that room's worktrees
// the repo room of a GitHub repo (owner/name), with its dweller, by the remotes already read (reviewAuthor) or, async,
// reading the ones still unread or that failed
const repoRoomList = () => store.state.rooms.filter(x => x.type === 'repo' && x.path);
const roomOfRepo = (s?: (typeof store.state.rooms)[number]) => s && { id: s.id, path: s.path!, author: store.state.dwellers.find(h => h.roomId === s.id)?.id };
const knownRepoRoomOf = (repo: string) => roomOfRepo(repoRoomList().find(x => remote.get(x.path!) === repo.toLowerCase()));
const repoRoomOf = async (repo: string) => {
  const rooms = repoRoomList(), origins = await Promise.all(rooms.map(x => roomRepo(x.path!)));
  return roomOfRepo(rooms.find((_, i) => origins[i] === repo.toLowerCase()));
};
// why a GitHub repo has no room: a repo room named like it whose origin is another repo (a fork, a rename) or unreadable
async function noRoomFor(repo: string) {
  const name = repo.split('/').pop()!.toLowerCase();
  const s = repoRoomList().find(x => x.name.toLowerCase() === name || path.basename(x.path!).toLowerCase() === name);
  if (!s) return t('reviewer.prNoRoom', { repo });
  const origin = await gitIn(s.path!, ['remote', 'get-url', 'origin']).then(o => o.trim().replace(/\/\/[^@/]+@/, '//'), () => t('reviewer.originUnreadable'));
  return t('reviewer.prRoomOtherOrigin', { repo, room: s.name, origin });
}
// a started review's hologram (only its look: its conversations are the Review room dweller's) looks like the dweller of its PRs' repo room when they are all in one; otherwise like the Review room's
// (reviewLook); with a remote still unread (startup, a failed read) it keeps its last look, saved by folder, instead of
// flipping to Lupe and back, which recreated the hologram
function reviewAuthor(folder: string, repos: string[]) {
  const looks: Record<string, string> = ((store.state.settings as any).reviewLooks ??= {});
  const unread = repoRoomList().some(x => !remote.has(x.path!));
  const last = store.state.dwellers.some(h => h.id === looks[folder]) ? looks[folder] : undefined;
  const rooms = repos.map(knownRepoRoomOf), sure = !unread || rooms.every(Boolean);
  const author = reviewLook(rooms, unread, store.state.dwellers.find(h => h.roomId === REVIEW_ROOM)?.id, last);
  if (sure && author && looks[folder] !== author) { looks[folder] = author; store.save(); }
  return author;
}
function reviewCopies() {
  const lupe = store.state.dwellers.find(h => h.roomId === REVIEW_ROOM)?.id;
  const looks: Record<string, string> | undefined = (store.state.settings as any).reviewLooks;
  for (const k of Object.keys(looks ?? {})) if (!existsSync(k)) { delete looks![k]; store.save(); }
  repos[REVIEW_ROOM] = { path: reviewsRoot(), exists: true, isGit: false, changes: 0, type: 'generic',
    worktrees: [
      // ⏳ while its AI review waits for the Overseer's notes (prAiReview.ts, in that review's conversation)
      ...reviewRoom.startedReviews().filter(r => existsSync(r.folder)).map(r => ({ path: r.folder, branch: '', main: false, changes: 0, advanced: 0, author: reviewAuthor(r.folder, r.repos),
        review: { key: r.key, ...r.task ? { task: r.task } : {}, title: r.title, repos: r.repos, column: r.column, ...prAiReviews.waiting(r.folder) ? { waiting: true } : {} } })),
      // each repo room's compare reviewer, with that room dweller's look (compareReview.ts)
      ...compareReviewer.list().map(r => ({ path: r.folder, branch: '', main: false, changes: 0, advanced: 0, room: r.roomId, author: r.author ?? lupe,
        review: { key: 'reviewer:' + r.roomId, title: t('reviewer.hologram', { room: store.state.rooms.find(x => x.id === r.roomId)?.name ?? r.roomId }), repos: [r.repo], ...r.file && existsSync(r.file) ? { page: r.file } : {} } })),
    ] };
}
const gitIn = (cwd: string, args: string[]) => new Promise<string>((ok, fail) => execFile('git', ['-C', cwd, ...args], { timeout: 120_000, env: gitEnvironment() }, (err, o, e) => err ? fail(new Error(String(e || err.message).trim())) : ok(String(o))));
async function jiraContext(key: string) {
  if (!ctxTrackers.connected('jira')) return undefined;
  const x: any = await integrations.action('task', { source: 'jira', key });
  return x?.title ? { title: x.title as string, status: x.state as string | undefined, epic: x.epic ? `${x.epic.key} ${x.epic.title}` : undefined, description: x.description as string | undefined } : undefined;
}
// the compare pages' reviewers, one per repo room (compareReview.ts)
const reviewerRoomOf = (worktree: string) => {
  const w = path.resolve(worktree);
  const s = store.state.rooms.find(x => x.type === 'repo' && x.path && (path.resolve(x.path) === w || (repos[x.id]?.worktrees ?? []).some(y => path.resolve(y.path) === w)));
  return s && { id: s.id, author: store.state.dwellers.find(h => h.roomId === s.id)?.id };
};
const compareReviewer = new CompareReviewer(DATA, {
  root: reviewsRoot,
  git: gitIn,
  roomOf: reviewerRoomOf,
  rooms: () => store.state.rooms.filter(x => x.type === 'repo').map(x => x.id),
  jira: jiraContext,
  start: async (r, file, prompt) => {
    reviewCopies(); broadcast({ t: 'repos', repos });
    return startWork(undefined, { t: 'start', roomId: REVIEW_ROOM, prompt, options: { cwd: r.folder, permissions: 'dontAsk', model: REVIEWER_MODEL, effort: REVIEWER_EFFORT, reviewer: file } });
  },
  changed: () => { reviewCopies(); broadcast({ t: 'repos', repos }); },
  close: id => { if (sessions.get(id)) sessions.closeAndStop(id).catch(() => {}); },
  done: (file, branch, n) => broadcast({ t: 'notice', level: 'info', text: t('reviewer.doneNotice', { branch, n, link: path.basename(file) }) }),
  // like a scheduled message: into its queue once its turn ends, or resumed if closed (toConversation)
  tell: (to, text) => {
    const open = sessions.list().find(s => s.state !== 'closed' && s.claudeId === to.claudeId);
    const roomId = open?.roomId ?? reviewerRoomOf(to.worktree)?.id ?? pathRoom(to.worktree);
    if (!roomId) return;
    scheduled.hold({ roomId, sessionId: open?.id, claudeId: to.claudeId, cwd: path.resolve(to.worktree), title: open?.title ?? to.branch }, text, { kind: 'game' }, { roomId });
    scheduled.sweep().catch(() => {});
  },
});
// a review is one turn: when it ends (reported, failed or interrupted) its conversation closes, so nothing of it keeps
// running (background subagents) and its hologram doesn't stay lit as «finished» until someone opens it
sessions.on('session', (s: SessionSummary) => {
  if (busyState(s.state) || !compareReviewer.isReviewer(s.id)) return;
  compareReviewer.ended(s.id, s.error).catch(() => {});
  if (s.state !== 'closed') sessions.close(s.id);
});
setTimeout(() => { compareReviewer.resume().catch(() => {}); }, 3_000).unref();
setInterval(() => { compareReviewer.prune().catch(() => {}); }, 10 * 60_000).unref();
// a review's conversation, by its PR or one of its pages; a review with no AI review by its folder (prAiReview.ts)
const reviewConversation = (o: { url?: unknown; file?: unknown }) => {
  const folder = typeof o.url === 'string' ? reviewRoom.reviews().find(r => r.prs.some(p => p.url === o.url))?.folder : undefined;
  return prAiReviews.conversation({ ...o, folder });
};
// the AI review of others' PRs, in each PR's review: its copy and its conversation (prAiReview.ts)
const firstLineOf = (e: unknown) => String((e as Error)?.message ?? e).split('\n')[0].slice(0, 200);
const closed = async (id?: string) => {
  if (!id || !sessions.get(id)) return;
  await sessions.closeAndStop(id).catch(() => {});
  for (let k = 0; k < 100 && sessions.get(id)?.alive; k++) await new Promise(r => setTimeout(r, 100));
};
const prAiReviews: PRAiReviews = new PRAiReviews(DATA, {
  root: reviewsRoot,
  prepare: p => reviewRoom.prepare(p.url),
  last: folder => lastInFolder(folder),
  git: gitIn,
  room: repoRoomOf,
  noRoom: noRoomFor,
  build: async (worktree, o) => (await buildCompare(worktree, { ...o, uncommitted: false })).file,
  jira: jiraContext,
  start: async o => {
    for (const id of o.close) await closed(id);
    reviewCopies(); broadcast({ t: 'repos', repos });
    return startWork(undefined, { t: 'start', roomId: REVIEW_ROOM, prompt: o.prompt, options: { cwd: o.folder, model: PR_REVIEWER_MODEL, effort: PR_REVIEWER_EFFORT, resume: o.resume,
      ...o.mode === 'review' ? { permissions: 'dontAsk', reviewer: o.file } : { permissions: 'auto' } } });
  },
  session: id => sessions.list().find(x => x.id === id),
  sessions: () => sessions.list(),
  changed: () => { reviewCopies(); broadcast({ t: 'repos', repos }); broadcast({ t: 'reviews', board: reviewBoard() }); },
  notice: text => broadcast({ t: 'notice', level: 'info', text }),
  // the review the Overseer OKed on its review page (post_review): the one external write of the AI review (SECURITY.md)
  post: async (repo, number, payload) => {
    const { gh } = await ghConnected();
    if (!gh) throw new Error(t('reviews.page.noGitHub'));
    const dir = mkdtempSync(path.join(os.tmpdir(), 'shelter-review-'));
    try {
      const file = path.join(dir, 'review.json');
      writeFileSync(file, JSON.stringify(payload), { mode: 0o600 });
      const out = await gh(['api', '--method', 'POST', `repos/${repo}/pulls/${number}/reviews`, '--input', file]);
      try { return String(JSON.parse(out)?.html_url ?? '') || undefined; } catch { return undefined; }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  },
  prs: () => reviewRoom.reviews().flatMap(r => r.prs),
  review: cwd => reviewRoom.reviewOf(cwd),
  // a review page's lines when its folder can't tell (a repo with no room): read-only `gh api`
  readAt: async (repo, head, file) => {
    const { gh } = await ghConnected(); if (!gh) throw new Error(t('reviews.page.noGitHub'));
    return gh(['api', '-H', 'Accept: application/vnd.github.raw', `repos/${repo}/contents/${file.split('/').map(encodeURIComponent).join('/')}?ref=${head}`]);
  },
  diffAt: async (repo, base, head) => {
    const { gh } = await ghConnected(); if (!gh) throw new Error(t('reviews.page.noGitHub'));
    return gh(['api', '-H', 'Accept: application/vnd.github.diff', `repos/${repo}/compare/${encodeURIComponent(base)}...${head}`]);
  },
});
sessions.on('session', (s: SessionSummary) => { prAiReviews.sessionChanged(s).catch(() => {}); });
sessions.on('reviewPost', (id: string, cmd: string) => { prAiReviews.posted(id, cmd).catch(() => {}); });
setTimeout(() => { prAiReviews.restarted().catch(() => {}); }, 3_000).unref();
const reviewRoom = new ReviewRoom(DATA, {
  connection: connectionGitHub,
  query: async token => reviewRoomView(await snapshotOf(token)),
  rooms: async () => (await repoRooms()).map(r => ({ id: r.id, path: r.path, repo: r.repo })),
  root: reviewsRoot,
  git: gitIn,
  sessions: () => sessions.list(),
  open: async (folder, text, tell) => {
    const o = openInFolder(REVIEW_ROOM, folder);
    if (o) { if (tell) ctxPlan.notify(o.id, text); return o.id; }
    const resumed = await resumeInFolder(REVIEW_ROOM, folder, text, 'auto');
    if (resumed) return resumed;
    // a Review room conversation, through its hologram, which keeps the repo room dweller's look (reviewAuthor)
    reviewCopies();   // its hologram first, so the conversation is the hologram's
    return startWork(undefined, { t: 'start', roomId: REVIEW_ROOM, prompt: text, options: { cwd: folder, permissions: 'auto' } });
  },
  tell: async (folder, text) => {
    const o = openInFolder(REVIEW_ROOM, folder);
    if (o) return ctxPlan.notify(o.id, text);
    return !!(await resumeInFolder(REVIEW_ROOM, folder, text, 'auto'));
  },
  // the game closing an idle conversation (not the Overseer: what it started is left alone), waiting for its claude
  close: async id => {
    sessions.close(id);
    for (let k = 0; k < 100 && sessions.get(id)?.alive; k++) await new Promise(r => setTimeout(r, 100));
  },
  // read-only: the state of the PRs that left the board, one GraphQL read for all of them
  states: async urls => {
    const c = await connectionGitHub();
    if (!c.real) return {};
    const j = await (await import('./git.ts')).graphQL(`query { ${urls.map((u, i) => `p${i}: resource(url: ${JSON.stringify(u)}) { ... on PullRequest { state } }`).join(' ')} }`, c.token);
    return Object.fromEntries(urls.flatMap((u, i) => j?.data?.[`p${i}`]?.state ? [[u, String(j.data[`p${i}`].state)]] : []));
  },
  unsent: url => prAiReviews.unsent(url),
  jira: jiraContext,
  aiPage: url => prAiReviews.page(url),
  aiFollows: url => prAiReviews.follows(url),
  trash: async paths => (await import('./files.ts')).toTrash(paths),
  ask: (text, yes) => ask(text, { si: t('reviews.removeAnyway'), no: t('reviews.keep') }, async si => { if (si) await yes().catch(e => broadcast({ t: 'notice', level: 'error', text: String((e as Error).message).split('\n')[0] })); }),
  notice: text => broadcast({ t: 'notice', level: 'info', text }),
  changed: () => { reviewCopies(); broadcast({ t: 'reviews', board: reviewBoard() }); broadcast({ t: 'repos', repos }); },
});
async function pollReviews() {
  const c = await connectionGitHub();
  if (!c.real) { if (reviewState.state !== 'off') { reviewState = { state: 'off' }; broadcast({ t: 'reviews', board: reviewBoard() }); } return; }
  try {
    await reviewRoom.poll(); reviewState = { state: 'ok' };
    await prAiReviews.follow(reviewRoom.reviews().flatMap(r => r.prs)).catch(e => console.error('PR AI reviews:', firstLineOf(e)));
    await offerStaleCleanup().catch(e => console.error('Review cleanup:', firstLineOf(e)));
  }
  catch (err) { reviewState = { state: reviewRoom.ready ? 'ok' : 'error', error: String((err as Error).message).split('\n')[0].slice(0, 200) }; console.error('Review room:', reviewState.error); }
  broadcast({ t: 'reviews', board: reviewBoard() });
}
// once, after GitHub's first answer with a window open: what is stale in the Review room's folder now (reviews whose PR
// left the board, reviews with nothing in them, compare reviewers whose task is finished), listed for the Overseer, who
// confirms before anything goes. From then on the rules retire them by themselves (reviewRoom.ts, compareReview.ts)
async function offerStaleCleanup() {
  const settings = store.state.settings as any;
  if (settings.reviewCleanupOffered || ![...clients].some(c => c.readyState === c.OPEN)) return;
  const reviews = reviewRoom.stale(), reviewers = await compareReviewer.stale();
  if (!reviews.length && !reviewers.length) return;
  settings.reviewCleanupOffered = true; store.save();
  const lines = [
    ...reviews.map(r => t(r.why === 'gone' ? 'reviews.staleGone' : 'reviews.staleEmpty', { key: r.key, title: r.title })),
    ...reviewers.map(r => t('reviews.staleReviewer', { room: store.state.rooms.find(x => x.id === r.roomId)?.name ?? r.roomId })),
  ];
  ask(t('reviews.staleCleanup', { n: lines.length, list: lines.map(l => `- ${l}`).join('\n') }), { si: t('reviews.staleRemove'), no: t('reviews.keep') }, async si => {
    if (!si) return;
    await reviewRoom.cleanStale(reviews.map(r => r.key));
    await compareReviewer.prune();
  });
}
setTimeout(() => { pollReviews().catch(() => {}); }, 5_000).unref();
setInterval(() => { pollReviews().catch(() => {}); }, 60_000).unref();

// the work log and trophies (workLog.ts): every minute the rooms' worktrees and the conversations, every five also
// what Jira and GitHub already gave the boards, merged into DATOS/work-log.json; read by the Sync update panel (Planning)
// and the trophies' panel and shelf (Vault)
const workLog = new WorkLog(DATA, path.join(ROOT, 'docs', 'ladder.example.json'));
const workLogSources: WorkLogSources = {
  jira: async () => integrations.action('panel', { source: 'jira' }) as any,   // off: it throws, and the sweep skips it
  prs: async () => prsPreflight(false),
  worktrees: () => {
    const rooms = store.state.rooms.filter(s => s.type === 'repo' && repos[s.id]?.isGit);
    return { rooms: rooms.map(s => s.id), live: rooms.flatMap(s => (repos[s.id]?.worktrees ?? []).filter(w => !w.main).map(w => ({ path: w.path, roomId: s.id, branch: w.branch || undefined }))) };
  },
  sessions: () => sessions.list().filter(s => s.roomId !== REVIEW_ROOM),
  reviews: () => reviewState.state === 'ok' ? reviewRoom.reviews().flatMap(r => r.prs) : null,
  verified: () => Object.entries(verifications.states()).filter(([, p]) => finalCheckpoint(p)?.state === 'evidenced').map(([k]) => k),
  notify: text => broadcast({ t: 'notice', level: 'info', text }),
};
let workLogRound = 0;
const sweepWorkLog = () => {
  workLog.sweep(workLogSources, workLogRound++ % 5 === 0).then(() => {
    // the Friday digest: one conversation a week in the ladder's digestRoom (Planning by default), which proposes medals with award_propose
    const room = workLog.digestRoom(), prompt = workLog.digest();
    if (prompt) startWork(undefined, { t: 'start', roomId: room, prompt, options: { permissions: 'auto' } }).catch(err => console.error('Medallas:', String((err as Error).message).split('\n')[0]));
  }).catch(err => console.error('Bitácora:', String((err as Error).message).split('\n')[0]));
};
setTimeout(() => { sweepWorkLog(); setInterval(sweepWorkLog, 60_000).unref(); }, 45_000).unref();

// organizar las salas por tareas (organize.ts): el plan de cada sala de repo y, confirmado, hacerlo
async function organizeRooms(roomId: string | undefined, apply: boolean) {
  const G = await import('./git.ts');
  const { prs, demo } = await G.prsOpen(await connectionGitHub());
  if (apply && demo) throw new Error(t('server.withoutGithubConnectedDemoThere'));
  const rooms = store.state.rooms.filter(s => s.type === 'repo' && s.path && repos[s.id]?.isGit && (!roomId || s.id === roomId));
  const out: { roomId: string; room: string; repo?: string; steps: { task: string; prs: string[]; where: string; create: boolean; main: boolean; conversation: boolean }[]; done?: string[] }[] = [];
  for (const s of rooms) {
    const repo = await roomRepo(s.path!);
    // en DEMO los repos inventados (refugio/express) caen en la sala de su nombre
    const theirs = prs.filter(p => repo && (p.repo.toLowerCase() === repo || (demo && p.repo.split('/').pop()!.toLowerCase() === repo.split('/').pop())));
    const groups = groupByTask(theirs);
    if (!groups.length) { out.push({ roomId: s.id, room: s.name, repo, steps: [] }); continue; }
    const info = repos[s.id]!;
    const steps = roomPlan({ path: s.path!, branch: info.branch, worktrees: info.worktrees }, groups, sessions.list());
    const row = { roomId: s.id, room: s.name, repo, steps: steps.map(p => ({ task: p.group.key ?? `PR #${p.group.prs[0].number}`, prs: p.group.prs.map(x => `#${x.number} ${x.title}`), where: path.basename(p.path), create: p.create, main: p.main, conversation: !!p.session })) } as (typeof out)[number];
    if (apply) {
      const live = () => sessions.list().filter(x => ['starting', 'working', 'waiting'].includes(x.state)).length;
      row.done = await applyPlan({
        git: (cwd, args) => new Promise((ok, fail) => execFile('git', ['-C', cwd, ...args], { timeout: 60_000, env: gitEnvironment() }, (err, o, e) => err ? fail(new Error(String(e || err.message).trim())) : ok(String(o)))),
        start: (id, cwd, prompt) => startWork(undefined, { t: 'start', roomId: id, prompt, options: { cwd, permissions: 'plan' } }),
      }, { id: s.id, path: s.path! }, steps, repo ?? s.name, () => store.state.sessionLimit - live());
    }
    out.push(row);
  }
  if (apply) await refreshRepos().catch(() => {});
  return { demo, rooms: out };
}

// ---------------------------------------------------------------- acciones (peticiones con respuesta)
// a dweller's `claude` by the Claude session it resumes (server/runningThings.ts: those started before the mark)
const sessionOfClaude = (claudeId: string) => sessions.list().find(s => s.claudeId === claudeId)?.id;

// what dwellers left behind is stopped and, over the memory threshold, a notice names the biggest (processReaper.ts):
// the snapshot once a minute, a first one shortly after starting (what the last run of the game left) and one after
// an interrupted turn
const whoOf = (sessionId?: string) => { const s = sessions.list().find(x => x.id === sessionId); return s ? placeOf(s) : t('server.running.unknownConversation'); };
const reaper = new Reaper({
  read: () => runningThings(sessionOfClaude),
  threshold: () => memoryThresholdOf((store.state.settings as any).memoryThreshold),
  stopped: l => broadcast({ t: 'notice', level: 'info', text: t('server.reaper.stopped', {
    n: l.reduce((s, x) => s + 1 + x.children.length, 0), mb: formatMb(l.reduce((s, x) => s + x.mb + x.children.reduce((t, c) => t + c.mb, 0), 0)),
    list: l.slice(0, 4).map(x => `${x.command.slice(0, 80)} (${whoOf(x.sessionId)})`).join('; '),
  }) }),
  over: (total, limit, big) => {
    const text = t('server.reaper.over', { total: formatMb(total), threshold: formatMb(limit), list: big.map(b => `${b.command.slice(0, 70)} · ${formatMb(b.mb)} · ${b.sessionId != null ? whoOf(b.sessionId) : t('server.reaper.theGame')}`).join('; ') });
    const stoppable = big.filter(b => b.stoppable);
    if (!stoppable.length) { broadcast({ t: 'notice', level: 'warning', text: `${text} ${t('server.reaper.nothingToStop')}` }); return; }
    ask(`${text} ${t('server.reaper.offer', { n: stoppable.length, mb: formatMb(stoppable.reduce((s, b) => s + b.mb, 0)) })}`, { si: t('server.reaper.stopThem'), no: t('server.reaper.leaveThem') }, async si => {
      if (si) for (const b of stoppable) await stopDwellerProcess(b.pid, sessionOfClaude).catch(() => {});
    });
  },
});
setTimeout(() => reaper.sweep().catch(() => {}), 20_000).unref();
setInterval(() => reaper.sweep().catch(() => {}), 60_000).unref();
async function action(name: string, d: Record<string, any> = {}): Promise<unknown> {
  const e = store.state;
  switch (name) {
    case 'suggestions': return suggestions(e.reposRoot, takenFolders(e));
    // «From GitHub…»: your repos (with the integration connected) and where each one is already cloned
    case 'github.repos': {
      const c = await ghConnected(), already = clonedRepos(expand(e.reposRoot), [...e.rooms, ...(e.hidden ?? []).map(o => o.room)]);
      const mark = <T extends { repo: string }>(r: T) => ({ ...r, cloned: already.get(r.repo.toLowerCase()) });
      if (!c.gh) return { off: true, repos: [] };
      try { return { repos: (await listRepos(c.gh)).map(mark) }; }
      catch (err) { return { error: (err as Error).message, repos: [] }; }
    }
    case 'github.repo': {
      const repo = repoRef(String(d.text ?? ''));
      if (!repo) throw new Error(t('server.githubRepoBadRef'));
      const c = await ghConnected(), already = clonedRepos(expand(e.reposRoot), [...e.rooms, ...(e.hidden ?? []).map(o => o.room)]);
      // without the integration the repo isn't checked: git clone says if it doesn't exist or you can't read it
      const info = c.gh ? await repoInfo(c.gh, repo) : { repo, name: repo.split('/')[1], isPrivate: false, archived: false, description: '', pushed: 0 };
      return { ...info, cloned: already.get(info.repo.toLowerCase()) };
    }
    case 'github.clone': {
      const repo = repoRef(String(d.repo ?? ''));
      if (!repo) throw new Error(t('server.githubRepoBadRef'));
      const target = cloneDestination(expand(String(d.path ?? '')), expand(e.reposRoot), takenFolders(e));
      const protocol = await (await import('./git.ts')).gh(['config', 'get', 'git_protocol', '-h', 'github.com']).catch(() => '');
      return clones.start(repo, target, cloneUrl(repo, protocol));
    }
    case 'github.cloneStatus': { const c = clones.check(String(d.id)); if (!c) throw new Error(t('server.cloneFailed')); return c; }
    case 'github.cancel': return clones.cancel(String(d.id));
    case 'recruit': {
      const filePath = path.resolve(expand(String(d.path || '')));
      if (filePath === path.parse(filePath).root || filePath === os.homedir()) throw new Error(t('server.thatFolderIsTooBroad'));
      if (!existsSync(filePath)) {
        if (!d.create) throw new Error(t('server.thatFolderDoesNotExist'));
        const root = path.resolve(expand(e.reposRoot));
        if (!filePath.startsWith(root + path.sep)) throw new Error(t('server.newFoldersInsideRoot', { root: e.reposRoot }));
        await createFolder(filePath, !!d.git);
      }
      if (takenFolders(e).includes(filePath)) throw new Error(t('server.thatFolderAlreadyHasA'));
      const id = await addRoom(filePath, d.dweller);
      if (!id) throw new Error(t('server.thatFolderAlreadyHasA'));
      broadcast({ t: 'state', state: store.state as any }); broadcast({ t: 'repos', repos });
      reviewRoom.roomsChanged().catch(() => {});
      const g = repos[id]?.github, waiting = g ? roomOffers.get(g) : undefined;
      if (g && waiting) { roomOffers.delete(g); for (const f of waiting) f(id); }
      return { id };
    }
    case 'removeRoom': {
      const sr = e.rooms.find(s => s.id === d.roomId);
      if (!sr) throw new Error(t('server.thatRoomDoesNotExist'));
      if ((sr.type !== 'repo' && sr.type !== 'coordination') || sr.id === PLANNING_ROOM) throw new Error(t('server.theShelterSServiceRooms'));
      // primero se comprueba (nada se corta) y luego se cierran las conversaciones terminadas de la sala
      if (sessions.list().some(s => s.roomId === d.roomId && ['starting', 'working', 'waiting'].includes(s.state))) throw new Error(t('server.someoneIsWorkingInThat'));
      removeRoom(sr);
      broadcast({ t: 'state', state: store.state as any }); broadcast({ t: 'repos', repos });
      await throwCloneOfExample(sr.path);
      return true;
    }
    // ocultar una sala de repo la saca del juego (la planta que se queda vacía desaparece) sin olvidarla: vuelve, con su
    // habitante y su escena, desde la cámara acorazada (Salas del refugio)
    case 'room.hide': {
      const sr = e.rooms.find(s => s.id === d.roomId);
      if (!sr) throw new Error(t('server.thatRoomDoesNotExist'));
      if (!isHideable(sr)) throw new Error(t('server.serviceRoomsCannotBeHidden'));
      if (sessions.list().some(s => s.roomId === sr.id && ['starting', 'working', 'waiting'].includes(s.state))) throw new Error(t('server.someoneIsWorkingInThatHide'));
      closeRoom(sr);
      store.change(x => { hideRoom(x, sr.id); });
      delete repos[sr.id];
      broadcast({ t: 'state', state: store.state as any }); broadcast({ t: 'repos', repos });
      return true;
    }
    case 'room.show': {
      let done = false;
      store.change(x => { done = showRoom(x, String(d.roomId)); });
      if (!done) throw new Error(t('server.thatRoomDoesNotExist'));
      const sr = store.state.rooms.find(s => s.id === d.roomId);
      if (sr?.path) repos[sr.id] = await infoRepo(sr.path);
      broadcast({ t: 'repos', repos }); broadcast({ t: 'state', state: store.state as any });
      return true;
    }
    // la sala pasa a otra carpeta (un repo tuyo): conserva su sitio, su habitante y su aspecto; la escena vuelve a la
    // plantilla de su nuevo tipo de repo (luego el habitante la puede adaptar)
    case 'linkRoom': {
      const sr = e.rooms.find(s => s.id === d.roomId);
      if (!sr || !isRoomOfRepo(sr.type)) throw new Error(t('server.onlyRepoRoomsCanBe'));
      if (sr.id === PLANNING_ROOM) throw new Error(t('server.theLogisticsRoomSFolder'));
      const filePath = path.resolve(expand(String(d.path || '')));
      if (filePath === path.parse(filePath).root || filePath === os.homedir()) throw new Error(t('server.thatFolderIsTooBroad'));
      if (!existsSync(filePath) || !statSync(filePath).isDirectory()) throw new Error(t('server.thatFolderDoesNotExist'));
      if (samePath(filePath, sr.path)) throw new Error(t('server.thatIsAlreadyThisRoom'));
      if (takenFolders(e).some(p => samePath(p, filePath))) throw new Error(t('server.thatFolderAlreadyHasA'));
      if (sessions.list().some(s => s.roomId === sr.id && ['starting', 'working', 'waiting'].includes(s.state))) throw new Error(t('server.someoneIsWorkingInThat2'));
      for (const sess of sessions.list()) if (sess.roomId === sr.id) sessions.close(sess.id);
      const previous = sr.path;
      if (previous) for (const t of terminals.openSessions()) if (insidePath(t.cwd, previous)) terminals.close(t.id);
      controlRemoto.shutDown(sr.id);
      const type = projectType(filePath);
      const info = await infoRepo(filePath);
      const isWing = !info.isGit && (info.subrepos?.length ?? 0) > 1;
      store.change(x => {
        const s = x.rooms.find(y => y.id === sr.id); if (!s) return;
        const style = roomStyle(filePath, type);
        Object.assign(s, { path: filePath, name: isWing ? wingName(x.rooms.filter(y => y !== s), filePath) : path.basename(filePath), type: isWing ? 'coordination' : 'repo', style, variant: STYLE_PALETTE[style], area: areaByType(type) });
        delete s.decor;
        // su última conversación era de la otra carpeta: no se retoma aquí
        delete s.lastSession;
        x.rooms = distribute(x.rooms);
      });
      // primero los repos: la sala se vuelve a montar con la plantilla del tipo nuevo, no con la del anterior
      repos[sr.id] = info; broadcast({ t: 'repos', repos }); broadcast({ t: 'state', state: store.state as any });
      await throwCloneOfExample(previous);
      return { id: sr.id };
    }
    // obras desde el plano: arrastrar una sala a un hueco (o a una planta nueva) o una planta entera a otra altura, o
    // volver a la disposición de serie
    case 'shelter.move': {
      let done = false;
      store.change(x => {
        const fresh = d.roomId
          ? placeRoom(x.rooms, String(d.roomId), { floor: Number(d.floor), side: d.side === 'right' ? 'right' : 'left', orden: Number(d.orden) || 0, newFloor: d.newFloor === true })
          : moveFloor(x.rooms, Number(d.from), Number(d.a));
        if (fresh) { x.rooms = fresh; done = true; }
      });
      if (!done) throw new Error(t('server.itCannotBeMovedThat'));
      broadcast({ t: 'state', state: store.state as any });
      return true;
    }
    case 'shelter.defaultLayout': { store.change(x => { x.rooms = defaultLayout(x.rooms); }); broadcast({ t: 'state', state: store.state as any }); return true; }
    // idioma de los textos (shared/language.ts): el cliente lo elige en Opciones y el servidor lo usa en sus avisos
    case 'language': {
      if (!isLanguage(d.language)) throw new Error(t('server.unknownLanguage'));
      setLanguage(d.language); store.change(x => { x.language = d.language; });
      return true;
    }
    // which client the window opens at start (Esc «Plain View» / the plain client's «Game View»); kept in settings
    case 'view.set': {
      if (d.value !== 'game' && d.value !== 'plain') throw new Error(t('server.unknownView'));
      store.change(x => { if (d.value === 'plain') x.settings.view = 'plain'; else delete x.settings.view; });
      return true;
    }
    // el área de un repo (frontend, backend o crítico): su sector y su color
    case 'room.area': {
      const sr = e.rooms.find(s => s.id === d.roomId);
      if (!sr || !isRoomOfRepo(sr.type) || sr.id === PLANNING_ROOM) throw new Error(t('server.onlyRepoRoomsHaveAn'));
      if (!isArea(d.area)) throw new Error(t('server.unknownArea'));
      store.change(x => { const s = x.rooms.find(y => y.id === sr.id); if (s) s.area = d.area; });
      broadcast({ t: 'state', state: store.state as any });
      return true;
    }
    // where a room's tasks keep their plans and reports (server/taskPages.ts); empty: the worktree's tmp/
    case 'room.plansFolder': {
      const sr = e.rooms.find(s => s.id === d.roomId);
      if (!sr) throw new Error(t('server.thatRoomDoesNotExist'));
      const raw = String(d.path ?? '').trim(), folder = raw ? path.resolve(raw.replace(/^~(?=\/|$)/, os.homedir())) : undefined;
      if (folder && !existsSync(folder)) throw new Error(t('server.plansFolderMissing', { path: folder }));
      store.change(x => { const s = x.rooms.find(y => y.id === sr.id); if (s) { if (folder) s.plansFolder = folder; else delete s.plansFolder; } });
      broadcast({ t: 'state', state: store.state as any });
      return true;
    }
    // the hosts Claude in Chrome may open in the room besides localhost (chromeGate in server/sessions.ts): a list typed
    // with commas, spaces or lines; empty: localhost only
    case 'room.stagingHosts': {
      const sr = e.rooms.find(s => s.id === d.roomId);
      if (!sr) throw new Error(t('server.thatRoomDoesNotExist'));
      const typed = String(d.hosts ?? '').split(/[\s,]+/).filter(Boolean);
      const bad = typed.filter(h => !stagingHost(h));
      if (bad.length) throw new Error(t('server.stagingHostsBad', { hosts: bad.join(', ') }));
      const hosts = stagingHostsOf(typed);
      store.change(x => { const s = x.rooms.find(y => y.id === sr.id); if (s) { if (hosts.length) s.stagingHosts = hosts; else delete s.stagingHosts; } });
      broadcast({ t: 'state', state: store.state as any });
      return true;
    }
    // the hosts Claude in Chrome may only read in the room, with a conversation's production reads on (chromeGate)
    case 'room.productionHosts': {
      const sr = e.rooms.find(s => s.id === d.roomId);
      if (!sr) throw new Error(t('server.thatRoomDoesNotExist'));
      const typed = String(d.hosts ?? '').split(/[\s,]+/).filter(Boolean);
      const bad = typed.filter(h => !productionHost(h));
      if (bad.length) throw new Error(t('server.productionHostsBad', { hosts: bad.join(', ') }));
      const hosts = productionHostsOf(typed);
      store.change(x => { const s = x.rooms.find(y => y.id === sr.id); if (s) { if (hosts.length) s.productionHosts = hosts; else delete s.productionHosts; } });
      broadcast({ t: 'state', state: store.state as any });
      return true;
    }
    case 'room.adaptPrompt': return adaptPrompt();
    case 'room.removeDecor': { if (!ctxDecor.room(String(d.roomId))) throw new Error(t('server.thatRoomDoesNotExist')); ctxDecor.save(String(d.roomId), null); return true; }
    case 'openIn': return openIn(String(d.app), String(d.path));
    case 'save': {
      const before = { root: reposRoot(e), welcome: e.doneWelcome };
      store.change(x => applySettings(x, d.patch ?? {})); broadcast({ t: 'state', state: store.state as any });
      // la raíz elegida (otra, o la de la bienvenida al entrar) trae sus repos
      if (reposRoot(store.state) !== before.root || (!before.welcome && store.state.doneWelcome)) await takeRoot();
      if (typeof d.patch?.reposRoot === 'string') refreshReposSoon();
      return true;
    }   // la sala de planificación cambia de carpeta con la raíz
    case 'look.save': {
      // el aspecto que se elige en Chapa y Pintura: del Supervisor o de un habitante (la Octocat no se cambia)
      const a = d.look === null ? null : sanitizeLook(d.look);
      if (d.look !== null && !a) throw new Error(t('server.thatLookIsNotValid'));
      if (d.who === 'supervisor') store.change(x => { if (a) x.supervisor.look = a; else delete x.supervisor.look; });
      else {
        const h = e.dwellers.find(x => x.id === d.who); if (!h) throw new Error(t('server.thereIsNobodyWithThat'));
        if (h.type === 'Octocat') throw new Error(t('server.theOctocatIsWhatIt'));
        store.change(() => { if (a) { h.look = a; delete h.tone; } else delete h.look; });
      }
      broadcast({ t: 'state', state: store.state as any });
      return true;
    }
    case 'restartShelter': { sessions.closeAll(); terminals.closeAll(); store.restart(); await refreshRepos(); broadcast({ t: 'state', state: store.state as any }); return true; }
    // al abrir la lista de un visitante: al momento (con los worktrees al día), no la del último aviso (cada 15 s).
    // Solo `git worktree list`: el repaso entero de los repos (`git status` en cada uno) tardaba segundos en los grandes
    case 'visitors': {
      const rooms = store.state.rooms.filter(s => s.path && s.type !== 'bridge');
      const wts = new Map(await Promise.all(rooms.map(async s => [s.id, (await worktreeList(s.path!)).filter(w => !w.main).map(w => w.path)] as const)));
      const v = visitors(wts); broadcast({ t: 'visitors', visitors: v }); return v;
    }
    // the search (⌘K): the latest conversations of every room, together and from the newest to the oldest
    case 'conversations.recent': {
      const outside = outsideOpen();
      const lists = await Promise.all(e.rooms.map(async s => {
        const dir = folderOf(s);
        if (!existsSync(dir)) return [];
        try { return (await sessions.history(dir, 6)).map(x => ({ ...x, roomId: s.id, outside: outside.has(x.claudeId.toLowerCase()) && !x.inProgress })); } catch { return []; }
      }));
      return lists.flat().sort((a, b) => b.modified - a.modified).slice(0, Math.min(40, Number(d.limit) || 20));
    }
    case 'applyClient': return applyClient();
    case 'restartGame': return restartGame();
    case 'surface.takeOut': return exitASurface(d);
    case 'surface.phone': return toPhone(Array.isArray(d.sessions) ? d.sessions.map(String) : undefined);
    case 'surface.claudeApp': return toClaudeApp(d);
    case 'presence': lastUse = d.active ? Date.now() : 0; if (d.active) away = false; return true;
    // the top bar's memory chip (web/src/ui/RunningThings.tsx): read only while its popover is open
    case 'processes': return runningThings(sessionOfClaude);
    case 'processes.stop': {
      const r = await stopDwellerProcess(Number(d.pid), sessionOfClaude);
      if ('error' in r) throw new Error(t('server.running.notADwellers'));
      const s = sessions.list().find(x => x.id === r.sessionId);
      const who = s ? placeOf(s) : t('server.running.unknownConversation');
      broadcast({ t: 'notice', level: 'info', text: t('server.running.stopped', { who: who, order: r.command.slice(0, 120), n: r.n }) });
      return true;
    }
    case 'slackRemote.state': return slackRemote.state();
    case 'slackRemote.connect': return slackRemote.connect(String(d.appToken ?? ''), String(d.botToken ?? ''));
    case 'slackRemote.pair': return slackRemote.pair();
    case 'slackRemote.approve': return slackRemote.setApprove(!!d.si);
    case 'slackRemote.daily': return slackRemote.setDaily(!!d.si);
    case 'slackRemote.disconnect': return slackRemote.disconnect();
    // Remote Control de la sala (`claude remote-control` en su carpeta): sesiones desde claude.ai/code y el móvil
    case 'room.remoteControl': {
      const sr = e.rooms.find(s => s.id === d.roomId);
      if (!sr || !isRoomOfRepo(sr.type) || !sr.path) throw new Error(t('server.remoteControlOnlyWorksIn'));
      if (d.switchOn === undefined) return controlRemoto.state(sr.id);
      if (!d.switchOn) { controlRemoto.shutDown(sr.id); return controlRemoto.state(sr.id); }
      return controlRemoto.switchOn(sr.id, folderOf(sr), sr.name);
    }
    // organizar salas de repo por tareas: un worktree y una conversación por tarea con PR abiertos (organize.ts).
    // Sin aplicar, solo el plan; con aplicar, lo hace (el Supervisor lo ha confirmado en el panel)
    case 'room.organize': return organizeRooms(d.roomId ? String(d.roomId) : undefined, !!d.apply);
    case 'tasks.colors': return taskColors.colors(d.keys);
    case 'deploy.blockers': return prBlockers.all();
    case 'usage.spend': return usageSpend.buckets();
    case 'preflight.task': return preflightOf(String(d.key ?? ''), ctxPreflight, !!d.force);
    case 'preflight.checklist': return checklistItems();
    case 'verification.boards': return boardsSetup(ctxTrackers, (['jira', 'linear'] as const).find(f => f === d.source) as Tracker | undefined);
    case 'verification.board': return saveBoard(ctxTrackers, d.source, d.board, d);
    // the workflow's own transition to the done status, once the task is verified (the Overseer's click in the pre-flight)
    case 'verification.close': {
      const k = taskKey(String(d.key ?? '')), p = k ? verifications.get(k) : undefined;
      const tr = k ? await taskTracker(ctxTrackers, k, !!p && finalCheckpoint(p)?.state === 'evidenced') : undefined;
      if (!k || !tr?.move) throw new Error(t('verification.cannotMove'));
      const { transitions } = (await integrations.action('transitions', { source: 'jira', key: k, column: 'done', current: tr.state })) as { transitions?: JiraTransition[] };
      const x = doneTransition((transitions ?? []) as JiraTransition[], tr.done);
      if (!x) throw new Error(t('verification.noDoneTransition', { state: tr.done ?? '—' }));
      return integrations.action('move', { source: 'jira', key: k, column: 'done', id: x.id });
    }
    // ⚑ a conversation the Overseer still has to act on (shared/flagged.ts), by its Claude Code session id
    case 'conversation.pending': {
      const id = String(d.claudeId ?? ''); if (!id) throw new Error(t('server.isStillStartingFlag'));
      const a = store.state.settings as any; a.flaggedConversations = setFlag(a.flaggedConversations, id, !!d.on); store.save();
      broadcast({ t: 'state', state: store.state as any }); return true;
    }
    // the rooms' order in the intercom lists, as the Overseer arranged it (shared/roomOrder.ts)
    case 'com.roomOrder': {
      const a = store.state.settings as any; a.comRoomOrder = roomOrderOf({ comRoomOrder: d.order }); store.save();
      broadcast({ t: 'state', state: store.state as any }); return true;
    }
    case 'review.board': return reviewBoard();
    case 'review.open': { const k = String(d.key ?? ''); if (!k) throw new Error(t('reviews.notFound', { key: '—' })); return reviewRoom.open(k); }
    case 'review.finish': return reviewRoom.finish(String(d.key ?? ''));
    // «Compare» on a review's card: the PR's compare page from its review's copy (prAiReview.ts)
    case 'review.compare': {
      const p = reviewRoom.reviews().flatMap(r => r.prs).find(x => x.url === d.url);
      if (!p) throw new Error(t('reviews.notFound', { key: String(d.url ?? '—') }));
      return { path: await prAiReviews.compare(p) };
    }
    case 'review.aiReview': {
      const p = reviewRoom.reviews().flatMap(r => r.prs).find(x => x.url === d.url);
      if (!p) throw new Error(t('reviews.notFound', { key: String(d.url ?? '—') }));
      return prAiReviews.start(p);
    }
    // «💬 open conversation» on a review's board row (prAiReview.ts): open, to resume, or none
    case 'review.conversation': return reviewConversation({ url: d.url, file: d.path });
    // …and in a page window's bar: the conversation that made a local page (pageConversation.ts)
    case 'page.conversation': return pageConversation(String(d.path ?? ''), {
      review: reviewConversation,
      sessions: () => sessions.list(),
      history: folder => sessions.history(path.resolve(folder)),
      roomOf: folder => pathRoom(path.resolve(folder)),
    });
    // the review page's buttons (server/reviewPage.ts): a comment switched, an answer (a long paste, as a snippet file), the
    // answers or the post asked for
    case 'reviews.page.act': return prAiReviews.act(d.path, d.type, d.id, d.type === 'answer' ? attachments.answer(String(d.value ?? '')) : d.value);
    case 'workLog.read': return workLog.read(workLogSources);
    case 'workLog.ladder': return workLog.ensureLadder();
    // the Overseer asks for the ladder's verification: one conversation with the dweller of the ladder's room
    case 'ladder.verify': {
      const room = workLog.digestRoom();
      const id = await startWork(undefined, { t: 'start', roomId: room, prompt: workLog.verifyPrompt(), options: { permissions: 'auto' } });
      return { id, roomId: room };
    }
    // «Draft my career ladder»: the same dweller, in plan mode (nothing is written until the Overseer approves the plan)
    case 'ladder.draft': {
      const room = workLog.digestRoom();
      const id = await startWork(undefined, { t: 'start', roomId: room, prompt: workLog.draftPrompt(), options: { permissions: 'plan' } });
      return { id, roomId: room };
    }
    case 'medal.decide': return workLog.decideMedal(String(d.id ?? ''), d.accept === true) ?? null;
    case 'medal.add': { const r = workLog.enterMedal({ award: String(d.award ?? ''), text: String(d.text ?? ''), evidence: [String(d.evidence ?? '')] }); if (!r.ok) throw new Error(r.error); return r.medal; }
    case 'verification.approve': { const k = taskKey(String(d.key ?? '')); return (k && verifications.approve(k)) ?? null; }
    case 'pages.answer': return pageReviews.respond(d.path, d.state);
    // a PR's page (compare or review page): its notes go to that PR's review conversation (prAiReviews.owner)
    case 'compare.reviewState': {
      const r = await compareReviewer.state(d.path), owner = prAiReviews.owner(d.path, r?.pr?.url);
      return r ? { ...r, ...owner ? { owner } : {} } : owner ? { reviewable: false, owner } : null;
    }
    case 'compare.review': return compareReviewer.start(d.path);
    case 'compare.reviewMark': return compareReviewer.mark(d.path, d.id, d.how) ?? null;
    case 'preflight.gate': { const r = path.resolve(String(d.path ?? '')); if (!gitPath(r)) throw new Error(t('server.thatFolderIsNotA')); return gatePush(r, ctxPreflight); }
    case 'deploy.block': return prBlockers.mark(d.from, d.by, !!d.remove);
    // el orden entre repos de cada tarea repartida (la parte de una sala espera a la de otra: plans.ts), por repo de GitHub
    case 'deploy.order': return tasksOrder(plans.all(), id => { const s = e.rooms.find(x => x.id === id); return s?.path ? roomRepo(s.path) : Promise.resolve(undefined); });
    case 'surface.forceClose': return closeOutside(String(d.claudeId ?? ''));
    case 'repo': { const room = e.rooms.find(s => s.id === d.roomId); if (!room?.path) throw new Error(t('server.roomWithoutAFolder')); return repos[room.id] = await infoRepo(room.path); }
    // archivo adjuntado en el intercomunicador: se copia a DATOS/uploads (se limpian a la semana) y se devuelve su ruta
    case 'upload': return attachments.save(String(d.name || ''), String(d.data || ''));
    case 'attachment.thumbnail': return attachments.thumbnail(String(d.path || ''));
    // un adjunto del cuaderno: imágenes y PDF en Vista Previa, texto en el editor de texto, lo demás en el Finder (open.ts)
    // un enlace a un archivo del Mac en una respuesta (web/src/ui/markdown.ts): sin ejecutar nada (open.ts)
    case 'notice.answer': { const f = questions.get(String(d.id ?? '')); questions.delete(String(d.id ?? '')); if (f) await f(!!d.si); return true; }
    // mensajes programados (scheduled.ts): el Supervisor los cancela o les cambia la hora o el texto
    // «New session with a handoff» in the intercom's notice (sessions.ts: handoff())
    case 'session.handoff': sessions.handoff(String(d.sessionId ?? '')); return true;
    case 'scheduled.cancel': return scheduled.cancel(String(d.id ?? ''));
    // the Overseer's ⌥Enter / ⏰ Schedule in the intercom (`when`: a time, or by default the day's final 5-hour window): to its
    // conversation (`sessionId`), the one being resumed, or a new one
    case 'scheduled.window': {
      const sess = d.sessionId ? sessions.list().find(x => x.id === d.sessionId) : undefined, room = e.rooms.find(x => x.id === (sess?.roomId ?? d.roomId));
      if (!room) throw new Error(t('server.thatRoomDoesNotExist'));
      const cwd = sess ? sess.worktree ?? sess.cwd : typeof d.cwd === 'string' && d.cwd ? d.cwd : folderOf(room);
      const x = scheduled.scheduleOverseer({ roomId: room.id, sessionId: sess?.id, claudeId: sess?.claudeId ?? (typeof d.claudeId === 'string' ? d.claudeId : undefined), cwd: path.resolve(cwd), title: sess?.title ?? (typeof d.title === 'string' ? d.title : undefined) }, String(d.message ?? ''), typeof d.when === 'string' && d.when ? d.when : undefined);
      // «When it finishes» to a conversation that is already free goes out now
      if (x.afterTurn) scheduled.turnEnded({ sessionId: x.origin.sessionId });
      return x;
    }
    case 'scheduled.now': await scheduled.sendNow(String(d.id ?? '')); return true;
    case 'scheduled.edit': return scheduled.edit(String(d.id ?? ''), { when: d.when === undefined ? undefined : String(d.when), message: d.message === undefined ? undefined : String(d.message) });
    case 'pages.exist': return existingPages(d.paths, os.homedir());
    // a task's pages on disk, linked or not (server/taskPages.ts): path → when it last changed
    case 'pages.ofTask': {
      const key = taskKey(String(d.key ?? ''));
      if (!key) return {};
      const p = taskPlaces(key);
      return taskPagesCached(key, p.worktrees, p.folders);
    }
    case 'output.read': return toolOutputs.read(String(d.sessionId ?? ''), String(d.id ?? ''));
    // the entries of a conversation that can link pages (shared/sessionPages.ts), the whole log's: a live one's or, by
    // room and claudeId, a closed one's transcript. The intercom holds only a page of the log
    case 'log.links': {
      const room = d.roomId ? store.state.rooms.find(s => s.id === d.roomId) : undefined;
      const all: LogInput[] = d.sessionId ? (await sessions.page(String(d.sessionId), Number.MAX_SAFE_INTEGER)).entries : room && d.claudeId ? await sessions.transcript(String(d.claudeId), folderOf(room)) : [];
      return all.filter(linksPages).map(({ id, ts, type, text, question }) => ({ id, ts, type, text, ...(question ? { question } : {}) }));
    }
    // the compares a conversation made (server/compare.ts), for the intercom's list under 📄 Pages
    // the newest compare of a worktree or repo, for the plain client's «Changes»
    case 'compares.ofWorktree': return typeof d.path === 'string' && d.path ? latestCompareOf(d.path) : null;
    case 'compares.ofConversation': return comparesOf((Array.isArray(d.claudeIds) ? d.claudeIds : []).filter((x: unknown): x is string => typeof x === 'string' && !!x));
    case 'pages.updated': return pagesUpdated(d.paths, os.homedir());
    case 'link.local': return openLink(String(d.path ?? ''), os.homedir(), d.outside === true, [COMPARES_FOLDER, prAiReviews.pages]);
    case 'link.kind': return linkKind(String(d.path ?? ''), os.homedir());
    case 'link.thumbnail': return imageThumbnail(String(d.path ?? ''), os.homedir());
    case 'link.reveal': return revealLocal(String(d.path ?? ''), os.homedir());
    case 'page.exportHtml': return exportMarkdown(String(d.path ?? ''), os.homedir());
    case 'attachment.open': { const r = String(d.path || ''); if (!attachments.own(r)) throw new Error(t('server.thatAttachmentIsGoneThey')); await openAttachment(attachments.dir, path.resolve(r)); return true; }
    default:
      if (name.startsWith('integration.')) {
        const r: any = await integrations.action(name.slice(12), d);
        // Logística reparte los colores de las tareas: al leer el tablero de Jira, cada tarea recibe el suyo (o conserva
        // el que tenía) y viaja con ella; los demás tableros, las pantallas y los hologramas usan ese mismo
        if (name === 'integration.panel' && d.source === 'jira' && Array.isArray(r?.tareas)) {
          return { ...r, tareas: taskColors.paint(r.tareas) };
        }
        return r;
      }
      if (name.startsWith('juego.')) { const r = gameAction(name.slice(6), d, store); broadcast({ t: 'state', state: store.state as any }); return r; }
      if (name.startsWith('worktree.')) {
        const r = await (await import('./worktrees.ts')).actionWorktree(name.slice(9), d, { sessions, repos, pathRoom, store, terminals });
        if (name === 'worktree.discard') await refreshRepos().catch(() => {});   // todas las ventanas apagan el holograma ya
        return r;
      }
      if (name.startsWith('git.')) return (await import('./git.ts')).actionGit(name.slice(4), d, { allowedPath: gitPath, pathsRepos: gitPaths, onChange: () => refreshReposSoon(), github: connectionGitHub, ledger: url => prReviews.ledgerOf(url) });
      if (name.startsWith('files.')) return (await import('./files.ts')).filesAction(name.slice(6), d, { allowedRoots: filesRoots, onChange: () => refreshReposSoon() });
      throw new Error(t('server.unknownAction', { name: name }));
  }
}

// Repos que maneja el cliente de git de Control de Versiones: los de las salas (y el del propio juego), sus worktrees
// y los repos de las alas de coordinación
function gitPaths() {
  const out = new Set<string>();
  for (const s of store.state.rooms) {
    if (!s.path) continue;
    const info = repos[s.id];
    if (info?.isGit) { out.add(info.path); for (const w of info.worktrees) out.add(w.path); }
    for (const r of info?.subrepos ?? []) out.add(r);
  }
  return [...out];
}
const gitPath = (r: string) => gitPaths().includes(r);
// Carpetas que se pueden explorar y editar en la ventana de Archivos: las de las salas de repo y de las alas, y los
// worktrees de sus repos
function filesRoots() {
  const out = new Set<string>();
  for (const s of store.state.rooms) {
    if (!s.path) continue;
    out.add(path.resolve(s.path));
    for (const w of repos[s.id]?.worktrees ?? []) out.add(path.resolve(w.path));
  }
  return [...out];
}

// Ajustes que el jugador puede cambiar desde la cámara acorazada y la bienvenida (lista blanca, con tipos)
const CHARACTERS = ['Protagonist_A', 'Protagonist_B', 'Engineer', 'Survivalist', 'Hiker', 'Hoarder', 'Driver', 'SpaceRanger'];
function applySettings(x: typeof store.state, p: Record<string, any>) {
  if (typeof p.name === 'string') x.name = p.name.trim().slice(0, 32) || GAME_NAME;
  if (typeof p.reposRoot === 'string' && p.reposRoot.trim()) x.reposRoot = p.reposRoot.trim().slice(0, 300);
  if (Number.isFinite(p.sessionLimit)) x.sessionLimit = Math.max(1, Math.min(20, Math.round(p.sessionLimit)));
  // the memory threshold: the chip's red and the memory notice (processReaper.ts)
  if (Number.isFinite(p.memoryThreshold)) (x.settings as any).memoryThreshold = memoryThresholdOf(p.memoryThreshold);
  if (typeof p.doneWelcome === 'boolean') x.doneWelcome = p.doneWelcome;
  // the window dwellers auto-compact at, in tokens (0: Claude Code's own); it applies to conversations launched afterwards
  if (Number.isFinite(p.autoCompactWindow)) (x.settings as any).autoCompactWindow = p.autoCompactWindow === 0 ? 0 : autoCompactWindow(p.autoCompactWindow);
  // from how much context the intercom suggests a new session with a handoff, in tokens (0: never)
  if (Number.isFinite(p.handoffAt)) (x.settings as any).handoffAt = p.handoffAt === 0 ? 0 : handoffThreshold(p.handoffAt);
  // la lista «antes de subir» del pre-flight: un punto por línea
  if (Array.isArray(p.checklistPreflight)) (x.settings as any).checklistPreflight = [...new Set(p.checklistPreflight.filter((i: unknown) => typeof i === 'string').map((i: string) => i.trim().slice(0, 160)).filter(Boolean))].slice(0, 30);
  if (p.supervisor && typeof p.supervisor === 'object') {
    if (CHARACTERS.includes(p.supervisor.character)) x.supervisor.character = p.supervisor.character;
    // el aspecto por piezas (del probador); null lo quita y vuelve el del personaje de serie
    if (p.supervisor.look === null) delete x.supervisor.look;
    else if (p.supervisor.look !== undefined) { const a = sanitizeLook(p.supervisor.look); if (a) x.supervisor.look = a; }
    if (Array.isArray(p.supervisor.accessories)) x.supervisor.accessories = p.supervisor.accessories.filter((a: unknown) => typeof a === 'string' && x.jugador.tienda.includes(a)).slice(0, 4);
  }
}
function cleanDweller(h: any) {
  if (!h || typeof h !== 'object' || typeof h.roomId !== 'string') return null;
  const txt = (v: unknown, n: number, def = '') => (typeof v === 'string' ? v.slice(0, n) : def);
  const types = [...new Set([...CHARACTERS, ...TYPES_STOCK])];
  const look = sanitizeLook(h.look);
  return { id: txt(h.id, 60, 'h-' + Date.now().toString(36)).replace(/[^\w-]/g, '-'), name: txt(h.name, 30, 'Recluta'), nickname: txt(h.nickname, 40), type: types.includes(h.type) && h.type !== 'Protagonist_B' ? h.type : 'Hiker', bio: txt(h.bio, 300), roomId: h.roomId, voice: Number.isFinite(h.voice) ? Math.max(60, Math.min(260, h.voice)) : 120, ...(Number.isFinite(h.tone) && h.tone > 0 ? { tone: Math.min(359, Math.max(1, Math.round(h.tone) % 360 || 1)) } : {}), ...(look ? { look } : {}) };
}

// Puente de Mando: el habitante cambia el propio juego; el cliente se recompila y se recarga en caliente.
// Las sesiones viven en el servidor y la recarga cae dentro del margen de reconexión: nadie pierde su trabajo.
let compiling: Promise<unknown> | null = null;
function compileClient() {
  if (compiling) return Promise.reject(new Error(t('server.iAmAlreadyRebuildingThe')));
  return compiling = new Promise((ok, ko) => execFile(process.execPath, [path.join(ROOT, 'scripts', 'fingerprints.cjs'), 'build'], { cwd: ROOT, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 }, (err, _out, errOut) => {
    compiling = null;
    if (err) { broadcast({ t: 'notice', level: 'error', text: t('server.buildFailed', { detail: String(errOut || err.message).split('\n').filter(Boolean).slice(-3).join(' · ') }) }); ko(err); return; }
    ok(true);
  }));
}
function applyClient() {
  if (compiling) throw new Error(t('server.iAmAlreadyRebuildingThe'));
  broadcast({ t: 'notice', level: 'info', text: t('server.maintenanceRebuildingTheShelterClient') });
  compileClient().then(() => {
    broadcast({ t: 'notice', level: 'info', text: t('server.newClientReadyReloadingWithout') });
    setTimeout(() => broadcast({ t: 'reload' }), 900);
  }, () => {});
  return { inProgress: true };
}

// Reinicio desde la regleta: recompila el cliente si su código ha cambiado, comprueba que el servidor nuevo
// carga y sale con el código 75 para que el supervisor (./shelter o npm run dev) lo vuelva a lanzar con el mismo
// secreto. Las terminales siguen vivas en su anfitrión; las conversaciones de los habitantes se cortan y quedan
// guardadas para retomarlas. Si algo falla, no se apaga nada y el juego sigue como estaba.
// Abierto como app, si han cambiado archivos que solo se leen al abrirla (Electron, el supervisor, ./shelter; la app
// pasa su huella en SHELTER_HUELLA_APP), sale con el 76: el supervisor y ./shelter salen con él y la app se vuelve a
// abrir sola, con las terminales igual de vivas.
const RESTART_CODE = 75, RELAY_CODE = 76;
let restarting = false;
async function restartGame() {
  if (!process.env.SHELTER_SUPERVISADO) throw new Error(t('server.thisServerWasNotStarted'));
  if (restarting) throw new Error(t('server.iAmAlreadyRestarting'));
  restarting = true;
  try {
    if (!DEVELOPMENT && !fingerprints.clientUpToDate()) { broadcast({ t: 'notice', level: 'info', text: t('server.restartRebuildingTheClient') }); await compileClient(); }
    await checkServer();
  } catch (e) { restarting = false; throw e; }
  const handover = !!process.env.SHELTER_HUELLA_APP && process.env.SHELTER_HUELLA_APP !== fingerprints.fingerprint('app');
  console.log(handover ? '\nReiniciando la app entera a petición del Supervisor…' : '\nReiniciando el servidor a petición del Supervisor…');
  broadcast({ t: 'restarting' });
  // the other seats show this shelter as restarting, not as unreachable
  helperHub.closing('restarting'); worker?.down('restarting');
  await cutTurns();
  dropAll();
  setTimeout(() => process.exit(handover ? RELAY_CODE : RESTART_CODE), 400);
  return true;
}
// Closing or restarting the game cuts the turns in progress: each is interrupted like the Stop button (its log says so)
// and gets a message from the game, due at once, that continues it when the game opens again (scheduled.ts:
// continueCut). Nothing scheduled goes out meanwhile. Once per process; not when it crashes (no time for it)
let cut: Promise<void> | undefined;
function cutTurns() {
  return cut ??= (async () => {
    scheduled.stop();
    // a helper's conversations go on there: a restart of the master doesn't cut them
    const open = sessions.list().filter(s => s.state !== 'closed' && !s.machine);
    try { scheduled.continueCut(open); } catch (e) { console.error('Al cortar los turnos:', (e as Error).message); }
    const busy = open.filter(s => busyState(s.state));
    if (!busy.length) return;
    // the interrupt's «result» brings its «interrupted» line before the conversation closes (at most a couple of seconds)
    const stillBusy = () => busy.some(s => busyState(sessions.list().find(x => x.id === s.id)?.state));
    const done = Promise.all(busy.map(s => sessions.interrupt(s.id).catch(() => {}))).then(async () => { for (let i = 0; i < 15 && stillBusy(); i++) await new Promise(r => setTimeout(r, 100)); });
    await Promise.race([done, new Promise(r => setTimeout(r, 2000))]);
  })();
}
// lo que se deja al reiniciar: las conversaciones se cortan (quedan guardadas) y las terminales siguen en su anfitrión
function dropAll() {
  for (const step of [() => sessions.closeAll(), () => dictations.stopAll(), () => terminals.dropHost(), () => integrations.stop(), () => slackRemote.stop(), () => store.saveAlready()])
    try { step(); } catch (e) { console.error('Al reiniciar:', (e as Error).message); }
}
// ./shelter abre la app y se encuentra en marcha un servidor de antes de los últimos cambios (scripts/fingerprints.cjs,
// ponerAlDia): con ventanas conectadas se reinicia como con el botón; sin ninguna (la app de antes ya se cerró) se
// aparta, sin cerrar las terminales, para que la app nueva lance el suyo y sea suyo.
function setOnDay(): 'restart' | 'handover' {
  if (clients.size) { restartGame().catch(e => console.error('Al poner al día:', (e as Error).message)); return 'restart'; }
  if (graceTimer) { clearTimeout(graceTimer); graceTimer = null; }
  console.log('\nSe abre una app con el código nuevo: le dejo el sitio.');
  cutTurns().finally(() => { dropAll(); setTimeout(() => process.exit(0), 400); });
  return 'handover';
}
function checkServer() {
  return new Promise<void>((ok, ko) => execFile(process.execPath, [...process.execArgv.filter(a => !a.startsWith('--inspect')), path.join(ROOT, 'server', 'main.ts')], { cwd: ROOT, timeout: 60_000, env: { ...process.env, SHELTER_COMPROBAR: '1' } }, (err, _out, errOut) => {
    if (!err) { ok(); return; }
    const detail = String(errOut || err.message).split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('at ')).slice(-4).join(' · ');
    ko(new Error(t('server.noRestartNewServerFails', { detail: detail })));
  }));
}

function createFolder(filePath: string, withGit: boolean) {
  return new Promise<void>((res, rej) => mkdir(filePath, { recursive: true }, err => err ? rej(err) : withGit ? execFile('git', ['init', filePath], e2 => e2 ? rej(e2) : res()) : res()));
}

function openIn(app: string, filePath: string) {
  const r = path.resolve(filePath);
  if (!pathRoom(r)) throw new Error(t('server.thatFolderDoesNotBelong2'));
  if (!['finder', 'terminal', 'editor'].includes(app) || !existsSync(r) || !statSync(r).isDirectory()) throw new Error(t('server.onlyRoomFoldersOpenIn'));
  openFolderIn(app as 'finder' | 'terminal' | 'editor', r);
  return true;
}

// Un habitante puede llevar varios trabajos a la vez (una pestaña del intercomunicador por conversación). Solo
// limita el máximo de sesiones vivas del refugio.
// a folder with several repos is a Logistics room (it plans and assigns tasks across its repos); if there is one
// already, the new one also carries its folder's name
const wingName = (rooms: { type: string; name: string }[], filePath: string) => rooms.some(s => s.type === 'coordination' && s.name.startsWith('Logistics')) ? `Logistics ${path.basename(filePath)}` : 'Logistics';
const pathsList = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 20) : []);
// ws: quien lo pide (sin él, lo lanza el propio refugio: el reparto desde una sala de coordinación)
async function startWork(ws: WebSocket | undefined, m: Extract<ClientMessage, { t: 'start' }>): Promise<string> {
  const e = store.state;
  if (typeof m.roomId !== 'string' || typeof m.prompt !== 'string') throw new Error(t('server.malformedMessage'));
  m.options = m.options && typeof m.options === 'object' ? m.options : {};
  // solo en la carpeta de trabajo de la sala o en uno de sus worktrees (las especiales tienen una propia)
  const { room, folder, cwd } = startPlace({ rooms: e.rooms, folderOf, pathRoom }, m.roomId, m.options.cwd);
  if (!room.path) mkdirSync(folder, { recursive: true });
  // retomar una conversación que ya está abierta no la duplica: se vuelve a ella
  const open = m.options.resume ? sessions.list().find(p => p.claudeId === m.options.resume && p.state !== 'closed') : undefined;
  if (open) return open.id;
  if (m.options.resume && outsideOpen().has(m.options.resume.toLowerCase())) throw new Error(t('server.thatConversationIsStillOpen'));
  // on a helper machine: the one chosen, or the one its task was started on (placements are never moved)
  const remote = await startOnHelper(m, room);
  if (remote) return remote;
  // el límite cuenta las que trabajan o esperan; las terminadas ociosas no bloquean (y se cierran solas a los 30 min)
  const live = sessions.list().filter(x => ['starting', 'working', 'waiting'].includes(x.state)).length;
  if (live >= e.sessionLimit) {
    // el error sigue yendo a quien lo pidió; además se ofrece subir el límite y, si el Supervisor acepta, se reintenta
    const nuevo = raisedSessionLimit(e.sessionLimit);
    if (nuevo) ask(t('server.limitQuestion', { live: live, sessionLimit: e.sessionLimit, new: nuevo }), { si: t('server.limitRaise', { new: nuevo }), no: t('server.limitDismiss') }, async si => {
      if (!si) return;
      store.state.sessionLimit = Math.max(store.state.sessionLimit, nuevo); store.save(); broadcast({ t: 'state', state: store.state as any });
      await startWork(undefined, m).catch(err => broadcast({ t: 'notice', level: 'error', text: (err as Error).message }));
    });
    throw new Error(t('server.thereAreAlreadyLiveSessions', { live: live, sessionLimit: e.sessionLimit }));
  }
  // los worktrees son de las salas de proyecto: el Puente de Mando y las especiales trabajan en su carpeta, salvo el
  // worktree con nombre de una tarea (mensajes entre salas) si su carpeta es un repo git (lo comprueba lo de abajo)
  // un nombre de worktree (mensajes entre salas): solo letras, números, guiones y puntos; si no, uno con el título
  // (in a special room, none: it only gets a task-named one)
  if (typeof m.options.worktree === 'string' && !/^[\w.-]{1,80}$/.test(m.options.worktree)) m.options.worktree = room.type === 'repo';
  if (room.type !== 'repo' && typeof m.options.worktree !== 'string') m.options.worktree = false;
  // en un ala (carpeta con varios repos) no hay un único repo donde crear el worktree: se trabaja en la carpeta
  if (m.options.worktree && !existsSync(path.join(cwd, '.git'))) { m.options.worktree = false; const notice: ServerMessage = { t: 'notice', level: 'warning', text: t('server.isNotAGitRepo', { name: roomNameIs(room) }) }; if (ws) send(ws, notice); else broadcast(notice); }
  const r = await sessions.start(m.roomId, cwd, m.prompt, m.options, attachments.describe(pathsList(m.attachments)));
  if (m.options.resume && ws) send(ws, { t: 'entries', sessionId: r.id, entries: sessions.logbook(r.id) });
  if (m.options.resume && !m.options.reviewer) prAiReviews.resumed(m.options.resume, r.id).catch(() => {});
  return r.id;
}

// A conversation on a helper (server/helpers.ts): chosen at start (options.machine), or where its task was placed. A
// task started on the master stays there, and one on a helper is refused while that helper is away
async function startOnHelper(m: Extract<ClientMessage, { t: 'start' }>, room: { id: string; type: string; name: string }): Promise<string | undefined> {
  const o = m.options;
  const repo = repos[room.id]?.github;
  const key = taskKey(worktreeTask({ path: typeof o.worktree === 'string' ? o.worktree : o.cwd ?? '' }));
  const placed = repo && key ? helperHub.placement(repo, key) : undefined;
  const want = typeof o.machine === 'string' && o.machine ? o.machine : undefined;
  if (want && placed !== undefined && placed !== want) throw new Error(t('helpers.placedElsewhere', { key: key!, name: placed ? helperHub.nameOf(placed) : os.hostname() }));
  const machine = want ?? (placed || undefined);
  if (!machine) { if (repo && key && !o.reviewer) helperHub.place(repo, key, ''); return undefined; }
  if (!repo || room.type !== 'repo') throw new Error(t('helpers.noRepo', { name: roomNameIs(room as any) }));
  if (o.resume) throw new Error(t('helpers.noResume'));
  if (pathsList(m.attachments).length) throw new Error(t('helpers.noAttachments', { machine: helperHub.nameOf(machine) }));
  const r = await helperHub.startOn(machine, { id: randomUUID(), roomId: room.id, repo, prompt: m.prompt, options: { ...o, worktree: typeof o.worktree === 'string' ? o.worktree : o.cwd ? path.basename(o.cwd) : o.worktree }, key });
  return r.id;
}

// Split mode (server/seatSplit.ts): «Continue here» on a worker, for one of its master's conversations waiting there
async function continueMasters(ws: WebSocket, id: string): Promise<string> {
  const st = worker?.workerStatus(), s = worker?.seat?.waiting(id);
  if (!worker || !st || !s) throw new Error(t('seats.gone'));
  if (st.connected) throw new Error(t('seats.joined', { name: st.master }));
  const room = store.state.rooms.find(r => r.type === 'repo' && !!s.repo && repos[r.id]?.github?.toLowerCase() === s.repo.toLowerCase());
  if (!room) throw new Error(t('seats.noRoom', { repo: s.repo ?? '—' }));
  const f = await filesFor(folderOf(room), s);
  const to = await startWork(ws, { t: 'start', roomId: room.id, prompt: handover(s, { from: st.master, why: st.reason ?? 'unreachable', files: f.from, branch: f.branch }), options: f.options });
  worker.seat!.moved({ from: s.id, to, at: Date.now(), seen: s.updated, repo: s.repo, key: s.key });
  broadcast({ t: 'helpers', helpers: helpersNow() });
  return to;
}
// ... and on the master, for one of an away helper's
async function continueHelpers(ws: WebSocket, id: string): Promise<string> {
  const s = sessions.list().find(x => x.id === id && x.machine);
  if (!s?.machine) throw new Error(t('seats.gone'));
  const helper = s.machine.id;
  if (helperHub.connected(helper)) throw new Error(t('seats.joined', { name: s.machine.name }));
  const room = store.state.rooms.find(r => r.id === s.roomId);
  if (!room || room.type !== 'repo') throw new Error(t('seats.noRoom', { repo: repos[s.roomId]?.github ?? s.roomId }));
  const repo = repos[room.id]?.github, worktree = s.worktree ? path.basename(s.worktree) : undefined, key = worktree ? taskKey(worktreeTask({ path: worktree })) : undefined;
  // its task is this computer's from now on, so the start stays here
  if (repo && key) helperHub.placeHere(repo, key);
  const f = await filesFor(folderOf(room), { worktree, key });
  const reason = helperHub.helpersStatus().helpers.find(h => h.id === helper)?.reason ?? 'unreachable';
  const to = await startWork(ws, { t: 'start', roomId: room.id, prompt: handover({ title: s.title, last: s.lastText?.slice(0, 600) }, { from: s.machine.name, why: reason, files: f.from, branch: f.branch }), options: f.options });
  helperHub.tookOver(helper, s, to, repo, key);
  return to;
}

// ---------------------------------------------------------------- mensajes de un cliente
// actions that open something on this computer's screen: refused to a worker's relayed page (it would open here)
const THIS_COMPUTER = new Set(['openIn', 'link.local', 'link.reveal']);
async function handle(ws: WebSocket, m: ClientMessage) {
  const e = store.state;
  switch (m.t) {
    case 'hello':
      send(ws, { t: 'welcome', versionClaude: sessions.version, claudeOk: !!sessions.claude, windows: process.platform === 'win32', state: e as any, sessions: sessions.list(), repos, demo: Object.values(e.integrations).length > 0 && Object.values(e.integrations).every(i => i.mode === 'demo') });
      send(ws, { t: 'visitors', visitors: visitors() });
      send(ws, { t: 'scheduled', list: scheduled.list() });
      send(ws, { t: 'verifications', states: verificationSummaries() });
      send(ws, { t: 'reviews', board: reviewBoard() });
      send(ws, { t: 'limits', limits: planLimits.get() });
      send(ws, { t: 'helpers', helpers: helpersNow() });
      send(ws, { t: 'takeover', req: offer.shown() ?? null });
      if (ws instanceof RelayWs) send(ws, { t: 'seatYou', seat: ws.seat, name: helperHub.nameOf(ws.seat) });
      integrations.greet(ws, send);
      for (const t of terminals.openSessions()) terminals.open(t.id, t.cwd, 80, 24, outputOf(ws));
      break;
    case 'start': {
      if (m.options && typeof m.options === 'object') delete m.options.reviewer;   // the server's own, never a client's
      // con `peticion`, se contesta con el id de la sesión (la pestaña del intercomunicador la sigue) o con el error
      try { const id = await startWork(ws, m); if (m.request) send(ws, { t: 'response', request: m.request, data: id }); }
      catch (err) { if (m.request) send(ws, { t: 'response', request: m.request, error: (err as Error).message }); else throw err; }
      break;
    }
    case 'send':
      // the Overseer's notes to a PR's AI review waiting for them resume its conversation to draft (prAiReview.ts)
      if (prAiReviews.catches(m.sessionId)) { prAiReviews.draft(m.sessionId, String(m.text ?? '')).catch(err => send(ws, { t: 'notice', level: 'error', text: firstLineOf(err) })); break; }
      sessions.send(m.sessionId, String(m.text ?? ''), attachments.describe(pathsList(m.attachments))); break;
    case 'voiceStart': dictations.start(String(m.id), String(m.language || 'es-ES'), ws, ev => send(ws, { t: 'voice', id: m.id, ...ev })); break;
    case 'voiceAudio': dictations.audio(String(m.id), String(m.data || '')); break;
    case 'voiceEnd': dictations.finish(String(m.id)); break;
    case 'voiceCancel': dictations.cancel(String(m.id)); break;
    case 'answer': sessions.respond(m.sessionId, m.requestId, m.decision, m.message, m.responses, m.annotations); break;
    case 'interrupt': await sessions.interrupt(m.sessionId); reaper.soon(); break;
    case 'helperAdd': {
      const h = await helperHub.add(String(m.name ?? ''));
      helperListener();
      send(ws, { t: 'response', request: m.request, data: { ...h, port: HELPERS_AT } });
      break;
    }
    case 'helperRemove': helperHub.remove(String(m.id)); if (!helperHub.helpersStatus().helpers.length) { helperHub.stop(); broadcast({ t: 'helpers', helpers: helpersNow() }); } break;
    // the connect screen (server/seatConnect.ts)
    case 'seatOpen':
      if (worker) throw new Error(t('seats.alreadyWorker'));
      // a master stays one: its workers would have no master while it works for another
      if (m.on && helperHub.helpersStatus().helpers.length) throw new Error(t('seats.isMaster'));
      if (m.on) await offer.start().catch(err => { throw new Error(t('seats.openFailed', { error: (err as Error).message })); }); else offer.stop();
      break;
    case 'seatFind': send(ws, { t: 'response', request: m.request, data: await discover({ udpPort: Number(process.env.SHELTER_PAIRING_PORT) || undefined }) }); break;
    case 'seatConnect': {
      try {
        if (worker) throw new Error(t('seats.alreadyWorker'));
        const host = String(m.host ?? '').trim();
        if (!/^[\w.:-]{1,253}$/.test(host)) throw new Error(t('seats.badAddress'));
        const p = await requestTakeover({ host, port: Number(m.port) || Number(process.env.SHELTER_PAIRING_PORT) || undefined, name: seatName(), linkPort: HELPERS_AT, onCode: code => send(ws, { t: 'seatCode', host, code }) });
        await helperHub.addPaired(p);
        helperListener();
        send(ws, { t: 'response', request: m.request, data: { id: p.seat, name: p.name } });
      } catch (err) { send(ws, { t: 'response', request: m.request, error: (err as Error).message === 'refused' ? t('seats.refused') : (err as Error).message }); }
      break;
    }
    case 'takeoverAnswer': {
      const ssh = typeof m.ssh === 'string' && /^[\w.@-]{1,200}$/.test(m.ssh.trim()) ? m.ssh.trim() : undefined;
      let p;
      try { p = await offer.answer(String(m.id), !!m.accept, x => writeSeat(DATA, x, ssh)); }
      catch (err) { broadcast({ t: 'notice', level: 'error', text: t('seats.keepFailed', { error: (err as Error).message }) }); break; }
      if (!p) break;
      worker = startSeat();
      broadcast({ t: 'notice', level: 'info', text: t('seats.nowWorker', { name: p.name }) });
      broadcast({ t: 'helpers', helpers: helpersNow() });
      break;
    }
    // from a worker's own screen relayed here: the master removes that seat; from a worker's screen while split: it forgets its seat
    case 'seatCopies': copies.set(m.on === true); helperHub.relink(); worker?.relink(); broadcast({ t: 'helpers', helpers: helpersNow() }); break;
    case 'seatLeave':
      if (ws instanceof RelayWs) { const n = helperHub.nameOf(ws.seat); helperHub.remove(ws.seat); broadcast({ t: 'notice', level: 'info', text: t('seats.left', { name: n }) }); }
      else if (worker) leaveSeat();
      break;
    // split mode (server/seatSplit.ts): one of the other shelter's conversations, continued here while it is down
    case 'seatContinue': case 'helperContinue':
      try { send(ws, { t: 'response', request: m.request, data: await (m.t === 'seatContinue' ? continueMasters(ws, String(m.id)) : continueHelpers(ws, String(m.id))) }); }
      catch (err) { send(ws, { t: 'response', request: m.request, error: (err as Error).message }); }
      break;
    case 'helperReserve': helperHub.setReserve(String(m.id ?? ''), Number(m.reserve)); break;
    case 'closeSession': await sessions.closeAndStop(m.sessionId); break;
    case 'read': sessions.markRead(m.sessionId); break;
    case 'withdraw': send(ws, { t: 'response', request: m.request, data: await sessions.withdraw(m.sessionId, m.messageId).catch(() => 'failed') }); break;
    case 'sendNow': send(ws, { t: 'response', request: m.request, data: await sessions.sendNow(m.sessionId, m.messageId).catch(() => 'failed') }); break;
    case 'inUse': inUse.set(ws, new Set(Array.isArray(m.sessions) ? m.sessions.map(String) : [])); break;
    case 'sideQuestion': await sessions.lateral(m.sessionId, m.question); break;
    case 'permissionMode': await sessions.mode(m.sessionId, m.mode); break;
    case 'model': case 'effort':
      try { await (m.t === 'model' ? sessions.model(m.sessionId, String(m.value ?? '')) : sessions.effort(m.sessionId, String(m.value ?? ''))); if (m.request) send(ws, { t: 'response', request: m.request, data: true }); }
      catch (err) { if (m.request) send(ws, { t: 'response', request: m.request, error: (err as Error).message }); else send(ws, { t: 'notice', level: 'error', text: firstLineOf(err) }); }
      break;
    case 'phone':
      try { await sessions.phone(m.sessionId, !!m.on); if (m.request) send(ws, { t: 'response', request: m.request, data: true }); }
      catch (err) { if (m.request) send(ws, { t: 'response', request: m.request, error: (err as Error).message }); else send(ws, { t: 'notice', level: 'error', text: firstLineOf(err) }); }
      break;
    case 'productionReads':
      try { sessions.productionReads(m.sessionId, !!m.on); if (m.request) send(ws, { t: 'response', request: m.request, data: true }); }
      catch (err) { if (m.request) send(ws, { t: 'response', request: m.request, error: (err as Error).message }); else send(ws, { t: 'notice', level: 'error', text: firstLineOf(err) }); }
      break;
    case 'chrome':
      try { await sessions.chrome(m.sessionId, !!m.on); if (m.request) send(ws, { t: 'response', request: m.request, data: true }); }
      catch (err) { if (m.request) send(ws, { t: 'response', request: m.request, error: (err as Error).message }); else send(ws, { t: 'notice', level: 'error', text: firstLineOf(err) }); }
      break;
    case 'history': {
      const room = e.rooms.find(s => s.id === m.roomId);
      // el de una copia holográfica, el de su worktree (si es de esa sala)
      const ofCopy = !!(room && m.cwd && pathRoom(path.resolve(m.cwd)) === room.id);
      const dir = ofCopy ? path.resolve(String(m.cwd)) : room && folderOf(room);
      const outside = outsideOpen();
      // Claude Code junta en un proyecto las conversaciones de todos los worktrees del repo: la copia solo ve las de
      // dentro del suyo (las que no dicen dónde se hicieron no son de ningún worktree), y el habitante, las que no son de
      // ninguna copia holográfica, corran o no en otra pestaña
      const list = dir ? ofCopy ? (await sessions.history(dir)).filter(x => !!x.cwd && insideOf(path.resolve(x.cwd), dir)) : (await sessions.history(dir)).filter(x => !(x.cwd && pathWorktree(x.cwd))) : [];
      send(ws, { t: 'response', request: m.request, data: list.map(x => (outside.has(x.claudeId.toLowerCase()) && !x.inProgress ? { ...x, outside: true } : x)) }); break;
    }
    case 'loadConversation': { const room = e.rooms.find(s => s.id === m.roomId); const l = room ? await sessions.transcript(m.claudeId, folderOf(room)) : []; send(ws, { t: 'response', request: m.request, data: m.limit ? l.slice(-m.limit) : l }); break; }
    case 'log': send(ws, { t: 'response', request: m.request, data: sessions.logbook(m.sessionId) }); break;
    case 'logFind': try { send(ws, { t: 'response', request: m.request, data: await sessions.find(m.sessionId, String(m.query ?? '')) }); } catch (err) { send(ws, { t: 'response', request: m.request, error: (err as Error).message }); } break;
    case 'logPage': try { send(ws, { t: 'response', request: m.request, data: await sessions.page(m.sessionId, Math.min(1000, Number(m.limit) || DEFAULT_LOG_PAGE), m.before) }); } catch (err) { send(ws, { t: 'response', request: m.request, error: (err as Error).message }); } break;
    case 'commands': send(ws, { t: 'response', request: m.request, data: m.sessionId ? sessions.commands(m.sessionId) : [] }); break;
    case 'terminalOpen': if (ws instanceof RelayWs) throw new Error(t('helpers.onMaster', { name: os.hostname() })); terminals.open(m.id, m.cwd, m.cols, m.rows, outputOf(ws)); break;
    case 'terminalInput': terminals.input(m.id, m.data); break;
    case 'terminalResize': terminals.resize(m.id, m.cols, m.rows); break;
    case 'terminalClose': terminals.close(m.id); break;
    case 'quit': shutDown(t('server.overseerClosedTheShelter')); break;
    case 'action': {
      // from a worker's screen, what would act on this computer (open a file here, reveal it, an app) is refused
      if (ws instanceof RelayWs && THIS_COMPUTER.has(m.name)) { send(ws, { t: 'response', request: m.request ?? '', error: t('helpers.onMaster', { name: os.hostname() }) }); break; }
      try { send(ws, { t: 'response', request: m.request ?? '', data: await action(m.name, m.data) }); }
      catch (err) { send(ws, { t: 'response', request: m.request ?? '', error: (err as Error).message }); }
      break;
    }
  }
}

// ---------------------------------------------------------------- HTTP estático
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ogg': 'audio/ogg', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.wasm': 'application/wasm' };
// Caché: lo compilado lleva la huella en el nombre (dist/web/assets/*-<hash>.js) y no cambia nunca; todo lo demás
// (modelos, texturas, índices, que se rehacen con el mismo nombre) se vuelve a comprobar en cada carga con su ETag
// y, si no ha cambiado, va un 304 sin cuerpo. Así nunca se ve una versión vieja de nada.
function serve(req: http.IncomingMessage, res: http.ServerResponse, root: string, rel: string) {
  const filePath = path.normalize(path.join(root, rel));
  if (!(filePath === root || filePath.startsWith(root + path.sep)) || !existsSync(filePath)) return false;
  const st = statSync(filePath);
  if (!st.isFile()) return false;
  const immutable = root === WEB && rel.startsWith('/assets/');
  const etag = `"${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}"`;
  const headers = { 'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache', ETag: etag, 'X-Content-Type-Options': 'nosniff' };
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); res.end(); return true; }
  res.writeHead(200, { ...headers, 'Content-Type': TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream', 'Content-Length': st.size });
  createReadStream(filePath).pipe(res);
  return true;
}
const server = http.createServer((req, res) => {
  const host = req.headers.host || '';
  if (!/^(127\.0\.0\.1|localhost):\d+$/.test(host)) { res.writeHead(403); res.end(); return; }
  let url: string;
  try { url = decodeURIComponent((req.url || '/').split('?')[0]); } catch { res.writeHead(400); res.end(); return; }
  // /assets/* is the downloaded models and the built bundle: a missing one is a 404, never the game page
  // (a loader handed that HTML fails with «Unexpected token '<'», as in a worktree without the downloaded models)
  if (url.startsWith('/assets/')) { if (!serve(req, res, ASSETS, url.slice(8)) && !(existsSync(WEB) && serve(req, res, WEB, url))) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(); } return; }
  // las páginas HTML del Mac que se ven en el juego (localPages.ts), con su llave y aisladas
  if (url.startsWith('/pagina/')) { servePage(req, res, url).then(ok => { if (!ok) { res.writeHead(404); res.end(); } }, () => { if (!res.headersSent) res.writeHead(500); res.end(); }); return; }
  if (url === '/salud') { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify({ ok: true, claude: !!sessions.claude, version: sessions.version, code: SERVER_FINGERPRINT })); return; }
  // ./shelter, al abrir la app con un servidor de antes de los últimos cambios aún en marcha, le pide ponerse al día.
  // Con el secreto del arranque y sin Origin: una página web no puede pedirlo.
  if (url === '/poner-al-dia' && req.method === 'POST') {
    const t = req.headers['x-shelter-token'];
    if (req.headers.origin || typeof t !== 'string' || !tokenValid(t)) { res.writeHead(403); res.end(); return; }
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(setOnDay());
    return;
  }
  // (frame-src: la ventana «Página» enseña páginas de este Mac: las de /pagina/ y las que sirve una herramienta en local,
  // como una página de revisión con notas; cada una en su <iframe> aislado, web/src/ui/Browsers.tsx)
  // la página del juego lleva el secreto de este arranque para abrir el WebSocket
  // la página NO lleva el secreto (cualquier proceso local podría pedirla): llega en el fragmento #t= de la URL que abre
  // el lanzador (leído de DATOS/token, 0600), como hace Jupyter. Política de contenido estricta: nada se carga de fuera
  // salvo las carátulas de lo que suena en la discoteca (imágenes del CDN de Spotify, que lee la pletina).
  const csp = `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://i.scdn.co; media-src 'self' blob:; font-src 'self' data:; connect-src 'self' blob: data: ws://127.0.0.1:${PORT} ws://localhost:${PORT}; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; frame-src 'self' http://127.0.0.1:* http://localhost:*`;
  const page = (name = 'index.html') => { const f = path.join(WEB, name); if (!existsSync(f)) return false; res.writeHead(200, { 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': csp, 'Referrer-Policy': 'no-referrer' }); res.end(readFileSync(f, 'utf8')); return true; };
  // the plain client (Esc → «Plain View», then every start at / until «Game View») gets the game page's headers;
  // until it is built, the game
  const start = () => (store.state.settings.view === 'plain' && page('plain.html')) || page();
  if (existsSync(WEB) && (url === '/' ? start() : url === '/index.html' ? page() : url === '/plain.html' ? page('plain.html') || page() : (serve(req, res, WEB, url) || page()))) return;
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(t('server.notBuilt'));
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 * 1024 });
server.on('upgrade', (req, socket, head) => {
  const origin = req.headers.origin || '';
  const t = new URL(req.url || '/', 'http://x').searchParams.get('t');
  if (!ORIGINS.has(origin) || !HOSTS.test(req.headers.host || '') || !(req.url || '').startsWith('/ws') || !tokenValid(t)) { socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
});
// the windows that keep this shelter's dwellers going: its own pages, not a worker's relayed to it (each shelter
// stops with its own last window); on a worker, its pages showing the master's count too
const ownWindows = () => [...clients].some(c => !(c instanceof RelayWs)) || !!worker?.pageCount;
wss.on('connection', ws => {
  // a worker joined to its master: this page shows the master's shelter (server/seatRelay.ts)
  if (worker?.relay(ws)) {
    if (graceTimer) { clearTimeout(graceTimer); graceTimer = null; }
    ws.on('close', () => { if (!ownWindows()) noWindowsSoon(); });
    return;
  }
  serveClient(ws, false);
});
function serveClient(ws: WebSocket, relayed: boolean) {
  clients.add(ws);
  if (!relayed && graceTimer) { clearTimeout(graceTimer); graceTimer = null; }
  ws.on('message', async raw => {
    let m: ClientMessage;
    try { m = JSON.parse(String(raw)); } catch { return; }
    // a tab still running the client from before the English message names greets in Spanish: make it reload
    if ((m as { t: string }).t === LEGACY_WIRE.hello) { ws.send(JSON.stringify({ t: LEGACY_WIRE.reload })); return; }
    // a request always gets its answer (the client would wait on it: the archive «searching…», a preview «loading…»)
    try { await handle(ws, m); } catch (err) {
      const request = (m as { request?: unknown }).request;
      send(ws, typeof request === 'string' && request ? { t: 'response', request, error: (err as Error).message } : { t: 'notice', level: 'error', text: (err as Error).message });
    }
  });
  ws.on('close', () => {
    clients.delete(ws); inUse.delete(ws); terminals.drop(outputOf(ws)); dictations.drop(ws);
    if (!ownWindows()) noWindowsSoon();
  });
}
function noWindowsSoon() {
  if (graceTimer) return;
  graceTimer = setTimeout(async () => {
    graceTimer = null;
    // el juego se ha caído (nadie ha pulsado Salir: eso apaga al momento): lo que estaba abierto sale a tu escritorio
    // en vez de perderse. Solo con la ventana del juego (./shelter o la app) y con los datos de verdad (o en la QA)
    if (process.env.SHELTER_SALIR_SIN_CLIENTES && (!process.env.SHELTER_DATOS || process.env.SHELTER_ESCRITORIO_PRUEBA) && (sessions.list().some(s => s.state !== 'closed') || terminals.openSessions().length)) {
      console.log('El juego se ha caído: saco a tu escritorio lo que estaba abierto.');
      const ids = terminals.openSessions().map(t => t.id);
      try { await exitASurface({ all: true, windowNew: true }); await waitHooks(ids); } catch (e) { console.error('No pude salir a la superficie:', (e as Error).message); }
      if (ownWindows()) return;   // ha vuelto alguien mientras tanto
    }
    // nadie ha vuelto: se paran las sesiones y las terminales (recargar dentro del margen no mata nada); las que
    // están abiertas en tu escritorio siguen
    if (process.env.SHELTER_SALIR_SIN_CLIENTES) await cutTurns();
    const n = sessions.live().length; sessions.closeAll(); const t = terminals.closeAll(true);
    if (n || t) console.log(`Sin clientes durante ${GRACE_MS / 1000} s: ${n} sesiones y ${t} terminales paradas.`);
    if (process.env.SHELTER_SALIR_SIN_CLIENTES) shutDown('Sin clientes');
  }, GRACE_MS);
}

let switchingOff = false;
async function shutDown(reason: string) {
  if (switchingOff) return; switchingOff = true;
  console.log(`\nApagando el refugio (${reason})…`);
  helperHub.closing('closed'); worker?.down('closed');
  await cutTurns();
  // cada paso por separado: si uno falla (p. ej. no se puede guardar), el resto se hace igual y el proceso sale
  // al salir de verdad no queda nada abierto (para `./shelter superficie`, si luego no hay refugio)
  for (const step of [() => sessions.closeAll(), () => dictations.stopAll(), () => writeFileSync(path.join(DATA, 'open-sessions.json'), '[]'), () => terminals.shutDown(), () => integrations.stop(), () => slackRemote.stop(), () => store.saveAlready(), () => broadcast({ t: 'notice', level: 'info', text: t('server.workShelterHasClosedSee') })])
    try { step(); } catch (e) { console.error('Al apagar:', (e as Error).message); }
  setTimeout(() => process.exit(0), 1200);
}
process.on('SIGINT', () => shutDown('Ctrl+C'));
process.on('SIGTERM', () => shutDown('SIGTERM'));

server.on('error', (e: NodeJS.ErrnoException) => {
  if (e.code === 'EADDRINUSE') { console.error(`El puerto ${PORT} ya está en uso: ¿hay otro work-shelter abierto? Ciérralo o usa SHELTER_PUERTO.`); process.exit(2); }
  throw e;
});
server.listen(PORT, '127.0.0.1', async () => {
  writeToken();
  console.log(`work-shelter escucha en http://127.0.0.1:${PORT}  (datos: ${DATA})`);
  if (!sessions.claude) console.warn('AVISO: no encuentro el binario `claude`. Instala Claude Code e inicia sesión para que los habitantes trabajen.');
  else console.log(`Claude Code: ${sessions.version}`);
  await refreshRepos();
  integrations.start();
  // solo el refugio de verdad escucha al mando de Slack (una segunda conexión de Socket Mode a la misma app se repartiría
  // los eventos); los de prueba, con SHELTER_SLACK=1
  if (!process.env.SHELTER_DATOS || process.env.SHELTER_SLACK === '1') slackRemote.start().catch(e => console.error('Slack (mando):', (e as Error).message));
  controlRemoto.restore(store.state.rooms.map(s => ({ id: s.id, name: s.name, cwd: isRoomOfRepo(s.type) && s.path ? folderOf(s) : undefined }))).catch(() => {});
});
