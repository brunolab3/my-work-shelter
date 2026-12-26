// Protocolo entre el cliente (juego) y el servidor local (127.0.0.1). JSON sobre WebSocket con discriminante `t`.

export type SessionState = 'starting' | 'working' | 'waiting' | 'finished' | 'idle' | 'error' | 'closed';

export interface Activity { tool: string; text: string; mode: 'read' | 'write' | 'think' | 'terminal' | 'web' }

export interface Helper {           // subagente → robot ayudante en la sala del repo que toca
  id: string; description: string; type?: string;
  state: 'working' | 'done' | 'failed';
  mode: 'read' | 'write';
  roomId?: string;                     // repo real al que pertenecen los archivos que toca
  lastTool?: string; tools: number;
}

export interface QuestionOption { label: string; description?: string; preview?: string }   // preview: markdown shown while focused (single-select only)
export interface Question { question: string; header?: string; multiSelect?: boolean; options: QuestionOption[] }

// Vista previa de lo que una herramienta pide hacer: SIEMPRE texto plano (el cliente nunca la pasa por markdown ni
// HTML), para que nada dentro de un comando o de un contenido pueda cerrar su bloque y esconder parte de sí mismo.
//   ruta: archivo o dirección; codigo: comando, contenido o JSON (con su lenguaje); diff: líneas «- » y «+ »; texto: el resto
export interface InputView { type: 'path' | 'code' | 'diff' | 'text'; text: string; language?: string }

export interface PendingRequest {
  id: string;
  type: 'permission' | 'question' | 'plan' | 'trust';   // confianza: cargar o no la configuración de Claude Code de la carpeta
  tool: string;
  title: string;           // frase en español
  input?: InputView[]; // permiso: lo que va a hacer la herramienta, exacto y en texto plano; confianza: lo que trae
  reason?: string;          // permiso: por qué lo pregunta Claude Code (texto plano)
  detail?: string;         // plan: el plan, en markdown
  questions?: Question[];
  canAlways: boolean;    // ofrecer «sí, y no vuelvas a preguntar»
  ofHelper?: string;      // descripción del subagente que pregunta
}

// archivo que el Supervisor adjunta en el intercomunicador (guardado en la carpeta de adjuntos del refugio)
export interface Attachment { path: string; name: string; image: boolean }

export interface LogInput {
  id: string; ts: number;
  type: 'usuario' | 'asistente' | 'tool' | 'system' | 'error' | 'result' | 'lateral';
  text: string;
  attachments?: Attachment[];
  tool?: string;
  detail?: string;
  output?: ToolOutput;     // herramienta: a failed tool's output, kept on disk (server/toolOutputs.ts): read when opened
  helper?: string;
  isError?: boolean;
  question?: boolean;      // usuario: la respuesta a una pregunta del habitante (lleva sus preguntas: pueden enlazar páginas)
  cut?: { lines: number; file?: string };   // text past the cap (shared/longText.ts): head and tail only; the full text in `file`
  origin?: MessageOrigin;   // usuario: who sent it when it was not the Overseer typing (another room, a scheduled message, the game)
}

export interface ToolOutput { size: number; first: string }   // bytes and the first line

// who sent a message to a conversation: the Overseer, another room's session (send_to_room, the cleanup thread), a
// scheduled message, or the game itself (PR reviews, CI failures, plan notices)
export type MessageOrigin = { kind: 'overseer' } | { kind: 'room'; roomId: string; room: string } | { kind: 'scheduled' } | { kind: 'game' };
// a message sent to a busy conversation that Claude Code has not taken yet (shared/messageQueue.ts): it moves into the
// log when the conversation takes it, at its next tool boundary or once its turn ends
export interface QueuedMessage { id: string; ts: number; text: string; origin: MessageOrigin; attachments?: Attachment[] }

/** A conversation's place in its room: the main copy, or a task's worktree (`key`: its Jira key or slug, if named so) */
export type SessionPlace = { kind: 'main' } | { kind: 'task'; key?: string; worktree: string };

export interface SessionSummary {
  id: string;                    // id del refugio (no el de Claude Code)
  roomId: string;
  place?: SessionPlace;          // where it works, derived from its folder (sessionPlace, shared/tasks.ts): never saved
  claudeId?: string;             // session_id real de Claude Code
  cwd: string;
  state: SessionState;
  background?: number;         // tareas en segundo plano vivas (subagentes, terminales): mientras, sigue trabajando
  unread: boolean;
  title: string;
  lastText?: string;          // última narración / respuesta (markdown)
  activity?: Activity;
  pending?: PendingRequest;
  pendingCount: number;
  queue?: QueuedMessage[];   // messages waiting for the conversation to take them, oldest first
  helpers: Helper[];
  tools: number;          // nº de llamadas a herramientas (crece la actividad de la sala)
  turns: number;
  model?: string;
  effort?: string;
  permissionMode?: string;
  chrome?: boolean;              // Claude in Chrome on (shared/chrome.ts): the switch's state
  chromeNext?: boolean;          // the Chrome switch chosen during a turn: on (true) or off (false) once it ends
  chromeOffline?: ChromeOffline; // on, but the extension didn't answer: the notice and its install or reconnect page
  productionReads?: boolean;     // with Chrome on, the room's production hosts may be read (never acted on); off at each launch
  phone?: boolean;               // Remote Control on in place: reachable from claude.ai/code and the Claude phone app
  phoneUrl?: string;             // its page at claude.ai/code (enableRemoteControl's session_url)
  worktree?: string;
  // runs on a helper machine (shared/helpers.ts): its name, and whether it is away now; none: on this one, the master
  machine?: import('./helpers.ts').Machine;
  error?: string;
  limit?: { resetsAt: number; resumeAt?: number };   // stopped by the usage limit: resumes on its own (server/limitResume.ts)
  cost?: number;                // estimación del SDK (con plan no se factura; informativa)
  tokens?: number;               // tokens de la sesión hasta ahora (entrada, salida y caché, todos los modelos)
  context?: { used: number; max: number; percentage: number };   // ventana de contexto ocupada tras el último turno
  lateral?: { question: string; answer?: string; ts: number };
  // past the handoff threshold (shared/compact.ts): 'offered' while the intercom suggests a new session, 'writing' while
  // the session writes the handoff summary that will start it
  handoff?: 'offered' | 'writing';
  handoffFrom?: string;          // the conversation this one took over from with a handoff (its intercom tab follows)
  handoffClaudeId?: string;      // that one's Claude Code id: its pages and their answers follow (intercom/actions.tsx: PagesMenu)
  created: number;
  updated: number;
}

/** The sender of a notice that repeats (its finished ones pack into one line with a count in the Bridge) */
export type NoticeGroup = 'reward' | 'review' | 'ci' | 'scheduled' | 'cleanup';
export interface HistoryElement { claudeId: string; title: string; firstPrompt?: string; modified: number; branch?: string; cwd?: string; inProgress?: string; outside?: boolean; fork?: boolean }   // fuera: sigue abierta en una terminal de tu escritorio; fork: a read-only fork older versions made (room messages), never resumed
export interface RecentConversation extends HistoryElement { roomId: string }   // the search's (⌘K), from every room
export interface Command { name: string; description?: string; hint?: string }

export interface InfoRepo {
  path: string; exists: boolean; isGit: boolean;
  branch?: string; changes: number; lastCommit?: { hash: string; message: string; author: string; date: number };
  type: string;                  // web, vídeo, marca, landing, node, python…
  worktrees: InfoWorktree[];
  commits?: { hash: string; message: string; author: string; date: number }[];   // los últimos (para las pantallas de la sala)
  subrepos?: string[];           // carpeta con varios repos: ala con sala de coordinación
  example?: boolean;             // copia de un repo de ejemplo del refugio de serie (la clona el juego: al retirarla va a la papelera)
  github?: string;               // its origin on GitHub (owner/name, lower case): a GitHub repo with no room offers «Open room» (web/src/ui/openRoom.ts)
}
// room: whose task it is (the room of its first conversation; a compare reviewer's copy, the room it reviews for): the
// client draws its hologram as that room's dweller; author: a started review's look only (reviewLook, a dweller's id);
// busy: the room of a conversation working inside
// moved: when its HEAD last moved (a commit, checkout or rebase there; ms), the time its hologram shows without a conversation
export interface InfoWorktree { path: string; branch: string; main: boolean; changes: number; advanced: number; moved?: number; busy?: string; external?: boolean; room?: string; author?: string; review?: ReviewCopy }
/** A started review's hologram in the Review room (shared/reviews.ts): its folder stands in for a worktree. `key`: the
 *  review's own, one per PR (reviewKey, `owner/repo#12`; a compare reviewer's `reviewer:<room>`); `task`: its PR's task,
 *  for its colour and grouping only (stacked PRs share it) */
export interface ReviewCopy { key: string; task?: string; title: string; repos: string[];
  column?: 'review' | 'changes' | 'approved';   // a PR review's column on the board (shared/reviews.ts ReviewColumn)
  waiting?: boolean;   // a PR's AI review waiting for the Overseer (server/prAiReview.ts)
  page?: string }      // the compare page a repo room's reviewer reviews or last reviewed (server/compareReview.ts)

// La música del refugio (la discoteca): Spotify web, que suena dentro del juego en su navegador. No pasa por el
// servidor: el cliente la lee de la página (web/src/ui/Disco.tsx) y la deja en vivo.musica
export interface MusicTrack { title: string; artist: string; album: string; duration: number; cover?: string }
export interface MusicState {
  state: 'playing' | 'paused' | 'stopped';
  hint?: MusicTrack;
  position: number;                // segundos, medidos en `medido` (la pletina la adelanta mientras suena)
  measured: number;
  volume: number;                 // 0..100
  silence: boolean;
  seek: boolean;                 // la página deja saltar a un punto del tema
}

// worktree: la copia de la sala donde trabaja (si no, en su carpeta principal)
export interface Visitor { claudeId: string; roomId: string; cwd: string; title: string; modified: number; worktree?: string }

// ---------------------------------------------------------------- mensajes
export interface WorkOptions { model?: string; effort?: string; permissions?: string; worktree?: boolean | string; resume?: string; cwd?: string; handoffFrom?: string; handoffClaudeId?: string;
  /** the helper machine to run it on (its id, shared/helpers.ts); none: this one, or where the task already is */
  machine?: string;
  /** Claude in Chrome on (shared/chrome.ts); dropped where chromeAllowed says no */
  chrome?: boolean;
  /** a compare page's reviewer (server/compareReview.ts): read-only, its report tool only. Set by the server, never by a client */
  reviewer?: string }

/** The handshake and the reload of the client from before the English message names: a tab still running it after
 *  «Restart the game» greets with `hola` and is told to reload, in the words it understands */
export const LEGACY_WIRE = { hello: 'hola', reload: 'recargar' } as const;

export type ClientMessage =
  | { t: 'hello'; version: string }
  | { t: 'start'; roomId: string; prompt: string; options: WorkOptions; attachments?: string[]; request?: string }
  | { t: 'send'; sessionId: string; text: string; attachments?: string[] }   // adjuntos: rutas que ha devuelto la acción «subir»
  | { t: 'withdraw'; sessionId: string; messageId: string; request: string }   // take back a queued message of the Overseer's (data: a QueueOutcome, shared/messageQueue.ts)
  | { t: 'sendNow'; sessionId: string; messageId: string; request: string }   // interrupt the turn and send a queued message of the Overseer's now (data: a QueueOutcome)
  | { t: 'answer'; sessionId: string; requestId: string; decision: 'si' | 'always' | 'no'; message?: string; responses?: Record<string, string>; annotations?: Record<string, { preview?: string; notes?: string }> }
  | { t: 'interrupt'; sessionId: string }
  // helper machines (Esc › Helpers): add one (data: its id, its token, shown once), remove one, its share for the Claude apps
  | { t: 'helperAdd'; name: string; request: string }
  | { t: 'helperRemove'; id: string }
  | { t: 'helperReserve'; id: string; reserve: number }
  // split mode: one of the other shelter's conversations, continued here (a worker: its master's; the master: a helper's)
  | { t: 'seatContinue'; id: string; request: string }
  | { t: 'helperContinue'; id: string; request: string }
  // the connect screen (server/seatConnect.ts): open this shelter to be taken over for a while; look for open ones on the
  // network; take one over (by its address); answer a takeover; leave the master (from either screen)
  | { t: 'seatOpen'; on: boolean }
  | { t: 'seatFind'; request: string }
  | { t: 'seatConnect'; host: string; port?: number; request: string }
  | { t: 'takeoverAnswer'; id: string; accept: boolean; ssh?: string }
  | { t: 'seatLeave' }
  | { t: 'seatCopies'; on: boolean }
  | { t: 'closeSession'; sessionId: string }
  | { t: 'read'; sessionId: string }
  | { t: 'inUse'; sessions: string[] }   // las que el Supervisor está viendo o tienen algo suyo escrito: no se cierran solas
  | { t: 'sideQuestion'; sessionId: string; question: string }
  | { t: 'permissionMode'; sessionId: string; mode: string }
  | { t: 'chrome'; sessionId: string; on: boolean; request?: string }   // the Claude in Chrome switch: relaunches it with resume
  | { t: 'productionReads'; sessionId: string; on: boolean; request?: string }   // read-only production hosts in Chrome
  | { t: 'phone'; sessionId: string; on: boolean; request?: string }    // Remote Control in place on the live conversation
  | { t: 'model' | 'effort'; sessionId: string; value: string; request?: string }   // the capabilities menu: from the next turn
  | { t: 'history'; roomId: string; cwd?: string; request: string }   // cwd: un worktree de la sala (el archivo de una copia holográfica)
  | { t: 'loadConversation'; roomId: string; claudeId: string; limit?: number; request: string }   // limit: only the last ones
  | { t: 'log'; sessionId: string; request: string }
  | { t: 'logPage'; sessionId: string; limit: number; before?: { id: string; ts: number }; request: string }   // a page of the log (shared/logPages.ts): LogPage
  | { t: 'logFind'; sessionId: string; query: string; request: string }   // ⌘F: the matches in the whole log (shared/findText.ts): LogHits
  | { t: 'commands'; sessionId?: string; roomId?: string; request: string }
  | { t: 'terminalOpen'; id: string; cwd: string; cols: number; rows: number }
  | { t: 'terminalInput'; id: string; data: string }
  | { t: 'terminalResize'; id: string; cols: number; rows: number }
  | { t: 'terminalClose'; id: string }
  | { t: 'saveState'; patch: Record<string, unknown> }
  | { t: 'quit' }
  // dictado (server/voice.ts): audio PCM de 16 bits, 16 kHz, mono, en base64, por trozos; vozFin, transcribir lo que queda
  | { t: 'voiceStart'; id: string; language?: string }
  | { t: 'voiceAudio'; id: string; data: string }
  | { t: 'voiceEnd'; id: string }
  | { t: 'voiceCancel'; id: string }
  | { t: 'action'; name: string; data?: Record<string, unknown>; request?: string };

export type ServerMessage =
  | { t: 'welcome'; versionClaude?: string; claudeOk: boolean; windows?: boolean; state: Record<string, unknown>; sessions: SessionSummary[]; repos: Record<string, InfoRepo>; demo: boolean }
  | { t: 'session'; session: SessionSummary }
  | { t: 'sessionRemoved'; sessionId: string }
  | { t: 'entries'; sessionId: string; entries: LogInput[] }
  | { t: 'text'; sessionId: string; delta: string }   // narración en streaming
  | { t: 'response'; request: string; data?: unknown; error?: string }
  | { t: 'repos'; repos: Record<string, InfoRepo> }
  | { t: 'visitors'; visitors: Visitor[] }
  // helper machines (server/helpers.ts): the top bar's light, the «Helpers» panel, the machine picker
  | { t: 'helpers'; helpers: import('./helpers.ts').HelpersStatus }
  // a master asks to take this shelter over: its screen is blocked until it is answered (null: gone)
  | { t: 'takeover'; req: { id: string; name: string; from: string; code: string } | null }
  // the code to compare while the other screen decides (seatConnect)
  | { t: 'seatCode'; host: string; code: string }
  // this page is a worker's screen, relayed: which seat (its «Leave» is the master's «Remove» of it)
  | { t: 'seatYou'; seat: string; name: string }
  | { t: 'terminalData'; id: string; data: string; repaint?: boolean }
  | { t: 'terminalState'; id: string; inPrompt: boolean; program?: string; live: boolean; outside?: number }   // fuera: terminales de tu escritorio enganchadas a esta
  | { t: 'notifications'; list: unknown[] }
  | { t: 'events'; list: unknown[] }
  | { t: 'integration'; id: string; state: unknown }
  | { t: 'state'; state: Record<string, unknown> }
  | { t: 'notice'; level: 'info' | 'warning' | 'error'; text: string; question?: NoticeQuestion; group?: NoticeGroup; openRoom?: string }   // openRoom: a GitHub repo (owner/name) with no room, offered as «Open room»; con pregunta, se queda hasta contestarla; group: the sender, to pack the finished ones
  // a finished task's scrap (and piece) for the economy: the 3D client words its toast with the room's dweller
  | { t: 'reward'; roomId: string; scrap: number; piece?: { name: string; rarity: string } }
  | { t: 'voice'; id: string; state: 'descargando' | 'ready' | 'partial' | 'final' | 'error'; text?: string }   // lo transcrito de un dictado
  | { t: 'messenger'; since: string; a: string[]; reason: 'assignment' | 'change' | 'proposal' | 'review' | 'ci'; worktree?: string }   // el robot que lleva el plan de sala en sala (o una revisión o un fallo de CI de un PR desde Control de Versiones, en mano al holograma de su worktree)
  | { t: 'delivery'; room: string; worktree?: string; sessionId?: string }   // un mensaje dentro de la misma sala: el habitante se lo da en mano al holograma de la tarea (messenger.ts)
  | { t: 'reviews'; board: ReviewBoard }   // the Review room's PRs (server/reviewRoom.ts)
  | { t: 'verifications'; states: Record<string, VerificationSummary> }   // each task's production verification (shared/verification.ts)
  | { t: 'limits'; limits: PlanLimits }   // the Claude plan's usage windows (server/planLimits.ts)
  | { t: 'scheduled'; list: ScheduledMessage[] }   // los mensajes programados pendientes (shared/scheduled.ts)
  | { t: 'reload' }
  | { t: 'restarting' };

import type { VerificationSummary } from './verification.ts';
import type { ScheduledMessage } from './scheduled.ts';
import type { PlanLimits } from './planLimits.ts';
import type { ReviewBoard } from './reviews.ts';
import type { ChromeOffline } from './chrome.ts';

// el nombre del juego y, por defecto, del refugio
export const GAME_NAME = 'work-shelter';

// selector texts are text keys (shared/texts/windows.ts), shown with t(); a model's own name is its own text
export const MODELS = [
  { value: '', text: 'windows.modelFromYourSettings' },
  { value: 'opus', text: 'Opus' },
  { value: 'fable', text: 'Fable' },
  { value: 'sonnet', text: 'Sonnet' },
  { value: 'haiku', text: 'Haiku' },
];
export const EFFORTS = [
  { value: '', text: 'windows.effortDefault' }, { value: 'low', text: 'windows.effortLow' }, { value: 'medium', text: 'windows.effortMedium' },
  { value: 'high', text: 'windows.effortHigh' }, { value: 'xhigh', text: 'windows.effortVeryHigh' }, { value: 'max', text: 'windows.effortMax' },
];
export const PERMISSION_MODES = [
  { value: 'default', text: 'windows.permAskMe', hint: 'windows.permAskMeHint' },
  { value: 'acceptEdits', text: 'windows.permEditFreely', hint: 'windows.permEditFreelyHint' },
  { value: 'plan', text: 'windows.permPlanFirst', hint: 'windows.permPlanFirstHint' },
  { value: 'auto', text: 'windows.permAuto', hint: 'windows.permAutoHint' },
  { value: 'bypassPermissions', text: 'windows.permBypass', hint: 'windows.permBypassHint' },
];

/** Un aviso que pregunta sí o no al Supervisor (p. ej. quitar un worktree con cambios sin guardar): la respuesta vuelve
 *  con la acción `aviso.responder` */
export interface NoticeQuestion { id: string; si: string; no: string }
