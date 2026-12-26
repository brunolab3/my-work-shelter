// A tab without a conversation: the menu, a new job (or one to resume), the profile, the archive and the visitors.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { LogInput, HistoryElement, Visitor } from '@shared/protocol';
import { MODELS, EFFORTS, PERMISSION_MODES } from '@shared/protocol';
import { chromeAllowed } from '@shared/chrome';
import { autoPick, helpersWithRepo } from '@shared/helpers';
import { t, tIs, trBio } from '@shared/language';
import { juego, type DwellerSummary } from '../gameState';
import { live, client, addNotice, loadHistory } from '../../net/client';
import { keyboard } from '../../ui-core/keyboard';
import { SFX, physicsKey } from '../../ui-core/audio';
import { useMenu as useMenuBase, Options } from '../device';
import { CMD } from '../windows';
import { branchCaption } from '../copies';
import { type ScheduledMessage } from '@shared/scheduled';
import { recentFirst } from '@shared/recent';
import { chooseFiles, uploading, listsPaths, AttachmentsTray, useDictation, InputButtons, DictationStrip, attachShortcut, usePaste } from '../inputLine';
import { type View, type TabCom } from '../intercomSync';
import { update, setTab, attach, removeAttachment, sync, useFlags, ago } from './state';
import { Entry } from './Session';
import { useEscDouble, useDrop, laterDone, ComposerHelp } from './composer';

const PREFERENCES = 'shelter.work';
function prefs() { try { return JSON.parse(localStorage.getItem(PREFERENCES) || '{}'); } catch { return {}; } }

export function WithoutConnection() {
  const attempts = live.use(e => e.attempts);
  return <div className="screen-console phosphor"><p className="notice-console">{t('windows.noLinkToTheShelter')}{'.'.repeat(1 + (attempts % 3))}</p><p className="dim">{t('windows.ifYouClosedItReopen')} <code>./shelter</code>.</p></div>;
}
export function WithoutClaude() {
  return <div className="screen-console phosphor"><p className="notice-console">{t('windows.iCanTFindClaude')}</p><p>{t('windows.theDwellersWorkWithYour')} (<code>claude</code> {t('windows.inATerminalThen')} <code>/login</code>) {t('windows.andReopenTheShelter')}</p></div>;
}

// ---------------------------------------------------------------- menús con teclado: Esc (y ←) es «atrás»
const useMenu = (n: number, f: (i: number) => void, behind: () => void, extra?: (e: KeyboardEvent) => boolean | void) =>
  useMenuBase(n, f, e => { const x = extra?.(e); if (x !== undefined) return x; if (e.code === 'ArrowLeft' || e.code === 'Backspace') { behind(); return true; } return undefined; }, behind);

export function Menu({ h, go, exit }: { h: DwellerSummary; go: (v: View) => void; exit: () => void }) {
  // trabajo y terminal van en la carpeta de trabajo de su sala (las especiales tienen una propia); los de una copia, en su worktree
  const folder = h.folder ?? h.path, copy = h.copy;
  const terminal = async () => {
    if (!copy) { window.dispatchEvent(new CustomEvent('shelter:terminal', { detail: { roomId: h.room } })); return; }
    const { openTerminalIn } = await import('../Terminals');
    openTerminalIn('wt:' + copy.path, h.room, `${h.nameRoom} · ${copy.branch}`, copy.path);
  };
  // revisar la copia (cambios, commits, integrar, desechar) es el aparato de la copia: el intercomunicador baja a la barra
  const toReview = () => { exit(); juego.set({ panel: 'worktree', panelData: { roomId: h.room, device: 'wt:' + copy!.path } }); };
  const options = [
    { text: copy ? t('windows.startANewJobInside') : t('windows.startANewJob'), hint: t('windows.inFolder', { folder: (folder ?? t('windows.theirRoom')).replace(/^\/Users\/[^/]+/, '~') }), f: () => go({ type: 'new' }) },
    { text: t('windows.resumeAPreviousJob'), hint: copy ? t('windows.fromThisWorktree') : t('windows.includingTerminalOnes'), f: () => go({ type: 'history' }) },
    ...(folder ? [{ text: copy ? t('windows.openATerminalInside') : t('windows.openTheirTerminal'), hint: 'T', f: terminal }] : []),
    ...(copy ? [{ text: t('windows.reviewTheCopyChangesCommits'), f: toReview }] : []),
    { text: t('windows.viewTheirProfile'), f: () => go({ type: 'card' }) },
    // their look is changed in the Body Shop's fitting room (the Octocat is as she is; a room with no dweller has none)
    ...(!copy && h.id !== h.place && h.type !== 'Octocat' ? [{ text: t('windows.changeTheirLook'), hint: t('world.bodyShop'), f: () => { exit(); juego.set({ panel: 'bodyshop', panelData: { who: h.id } }); } }] : []),
    { text: t('menu.backToTheShelter'), hint: 'Esc', f: exit },
  ];
  const items = options;
  const pick = (j: number) => options[j]?.f();
  const [i, setI] = useMenu(items.length, pick, exit, e => { if (e.code === 'KeyT' && folder) { terminal(); return true; } return undefined; });
  const greeting = useMemo(() => greetingOf(h), [h.id]);
  return (
    <div className="screen-console phosphor">
      <p className="voice">{greeting}</p>
      <Options items={items} i={i} setI={setI} onChoose={pick} />
      <p className="help-console"><kbd>↑↓</kbd> {t('menu.select')} <kbd>Enter</kbd> {t('menu.accept')} <kbd>Esc</kbd> {t('menu.backToTheShelter2')} <kbd>{CMD}T</kbd> {t('windows.anotherTab')}</p>
    </div>
  );
}

function greetingOf(h: DwellerSummary) {
  if (h.copy) {
    const r = branchCaption(h.copy.branch);
    const phrases = [t('windows.copyOfAuthorOnlineHere', { author: h.copy.nameAuthor, branch: r }), t('windows.iMAuthorSCopy', { author: h.copy.nameAuthor, branch: r }), h.copy.changes ? t('windows.projectionStableBranchWith', { branch: r, n: h.copy.changes }) : t('windows.projectionStableBranchShall', { branch: r })];
    return phrases[Math.floor(Math.random() * phrases.length)];
  }
  const phrases = h.robot
    ? [t('windows.unitReadyStateTheTask'), t('windows.diagnosticsCompleteAwaitingOrders'), t('windows.myCircuitsAreAtYour')]
    : h.state === 'sleeping' ? [t('windows.huhWhatOhOverseerI'), t('windows.fiveMoreMinutesOkayOkay')]
    : [t('windows.whatAreWeDoingToday'), t('windows.tellMeWhatSUp'), t('windows.hereIAmShallWe'), t('windows.allQuietInRoomFor', { room: h.nameRoom })];
  return phrases[Math.floor(Math.random() * phrases.length)];
}

export function Card({ h, goBack }: { h: DwellerSummary; goBack: () => void }) {
  const repo = live.use(e => e.repos[h.room]);
  const [i, setI] = useMenu(1, () => goBack(), goBack);
  const c = h.copy;
  if (c) return (
    <div className="screen-console phosphor card">
      <dl>
        <dt>{t('windows.copyOf')}</dt><dd>{c.nameAuthor} «{tIs(c.nicknameAuthor)}»</dd>
        <dt>{t('windows.room')}</dt><dd>{h.nameRoom}</dd>
        <dt>Worktree</dt><dd><code>{c.path}</code></dd>
        <dt>{t('windows.branch2')}</dt><dd>{c.branch || t('windows.noBranch')} · {t('windows.nUncommittedChanges', { n: c.changes })} · {t('windows.nCommitsToMerge', { n: c.advanced })}</dd>
        <dt>{t('windows.status')}</dt><dd>{tIs(h.state)}{h.detail ? ' · ' + h.detail : ''}</dd>
        <dt>{t('windows.record')}</dt><dd>{trBio(h.bio)}</dd>
      </dl>
      <Options items={[{ text: t('windows.back'), hint: 'Esc' }]} i={i} setI={setI} onChoose={goBack} />
    </div>
  );
  return (
    <div className="screen-console phosphor card">
      <dl>
        <dt>{t('windows.name')}</dt><dd>{h.name} «{tIs(h.nickname)}»</dd>
        <dt>{t('windows.room')}</dt><dd>{h.nameRoom}{h.folder ?? h.path ? <> · <code>{h.folder ?? h.path}</code></> : null}</dd>
        {repo?.branch && <><dt>{t('windows.branch2')}</dt><dd>{repo.branch} · {t('windows.nUncommittedChanges', { n: repo.changes })}</dd></>}
        {repo?.lastCommit && <><dt>{t('windows.lastCommit')}</dt><dd>{repo.lastCommit.message} <span className="dim">({ago(repo.lastCommit.date)})</span></dd></>}
        <dt>{t('windows.status')}</dt><dd>{tIs(h.state)}{h.detail ? ' · ' + h.detail : ''}</dd>
        <dt>{t('windows.record')}</dt><dd>{trBio(h.bio)}</dd>
      </dl>
      <Options items={[{ text: t('windows.back'), hint: 'Esc' }]} i={i} setI={setI} onChoose={goBack} />
    </div>
  );
}

// ---------------------------------------------------------------- historial (conversaciones reales de la carpeta)
export function HistoryView({ h, goBack, pick }: { h: DwellerSummary; goBack: () => void; pick: (el: HistoryElement) => void }) {
  const [list, setList] = useState<HistoryElement[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { loadHistory(h.room, h.copy?.path).then(r => { setList(r.list); setError(r.error ?? ''); }); }, [h.room, h.copy?.path]);
  const flags = useFlags();
  const items = [...(list ?? []).map(el => ({ text: (flags.has(el.claudeId) ? t('windows.flag.mark') + ' ' : '') + (el.outside ? '↗ ' : '') + el.title, hint: `${ago(el.modified)}${el.branch ? ' · ' + el.branch : ''}${el.inProgress ? ` · ${t('windows.inProgress')}` : ''}${el.outside ? ` · ${t('windows.openOnYourDesktop')}` : ''}` })), { text: t('windows.back'), hint: 'Esc' }];
  // la que sigue abierta en tu escritorio no se retoma aquí a la vez (se corrompería): primero /exit allí o, si la
  // pestaña se cerró sin salir y el proceso sigue vivo, Enter otra vez la cierra a la fuerza y la retoma aquí
  const [force, setForce] = useState(-1);
  const onChoose = (k: number) => {
    if (!list || k >= list.length) return goBack();
    const el = list[k];
    if (!el.outside) return pick(el);
    if (force !== k) { SFX.notAllowed(); setForce(k); setError(t('windows.thatConversationIsStillOpen')); return; }
    setForce(-1); setError(t('windows.forcingClose'));
    client.action<number>('surface.forceClose', { claudeId: el.claudeId })
      .then(() => { setError(''); pick({ ...el, outside: false }); })
      .catch(e => { SFX.error(); setError((e as Error).message); });
  };
  const [i, setI] = useMenu(items.length, onChoose, goBack);
  return (
    <div className="screen-console phosphor">
      <p className="voice">{list === null ? t('windows.searchingTheArchive') : list.length ? (h.copy ? t('windows.thisIsWhatIsIn') : t('windows.thisIsWhatIsIn2')) : t('windows.thereAreNoPreviousConversations')}</p>
      {error && <p className="notice-console">{error}</p>}
      <div className="list-scrollable"><Options items={items} i={i} setI={setI} onChoose={onChoose} /></div>
      <p className="help-console"><kbd>↑↓</kbd> {t('menu.select')} <kbd>Enter</kbd> {t('windows.resume')} <kbd>Esc</kbd> <kbd>←</kbd> {t('windows.back2')}</p>
    </div>
  );
}

// ---------------------------------------------------------------- visitantes (sesiones de la sala abiertas fuera del refugio)
// Solo las de fuera, la más reciente arriba; los títulos y si siguen con `claude --resume` vienen del archivo de la sala y
// de cada worktree con visitas. Enter la retoma aquí (si sigue abierta con --resume, la cierra allí antes)
export function Visitors({ h, goBack, resume }: { h: DwellerSummary; goBack: () => void; resume: (el: HistoryElement) => void }) {
  const visits = live.use(e => e.visitors.filter(v => v.roomId === h.room));
  const branches = live.use(e => e.repos[h.room]?.worktrees);
  const [file, setArchive] = useState<Map<string, HistoryElement> | null>(null);
  const [error, setError] = useState('');
  // la lista del último aviso del servidor puede ir hasta 15 s atrasada: se pide al momento y, hasta tenerla con sus
  // títulos, se enseña «cargando» (no media lista que luego crece)
  const [fresh, setFresh] = useState(false);
  useEffect(() => { client.action<Visitor[]>('visitors').then(v => live.set({ visitors: v })).catch(() => {}).finally(() => setFresh(true)); }, []);
  const dirs = [...new Set(visits.map(v => v.worktree ?? ''))].sort().join('|');
  useEffect(() => {
    if (!fresh) return;
    Promise.all(dirs.split('|').map(d => client.ask<HistoryElement[]>({ t: 'history', roomId: h.room, cwd: d || undefined }).catch(() => [])))
      .then(ls => setArchive(new Map(ls.flat().map(x => [x.claudeId, x]))));
  }, [h.room, dirs, fresh]);
  const list: HistoryElement[] = visits.map(v => {
    const x = file?.get(v.claudeId);
    return { claudeId: v.claudeId, title: x?.title || v.title, modified: v.modified, cwd: v.cwd, outside: x?.outside, branch: v.worktree ? branches?.find(w => w.path === v.worktree)?.branch || v.worktree.split('/').pop() : undefined };
  }).sort((a, b) => recentFirst({ when: a.modified, name: a.title, id: a.claudeId }, { when: b.modified, name: b.title, id: b.claudeId }));
  const items = [...list.map(el => ({ text: '↗ ' + el.title, hint: `${ago(el.modified)}${el.branch ? ' · ◇ ' + el.branch : ''}` })), { text: t('windows.back'), hint: 'Esc' }];
  const onChoose = (k: number) => {
    if (k >= list.length) return goBack();
    const el = list[k];
    if (!el.outside) return resume(el);
    setError(t('windows.forcingClose'));
    client.action<number>('surface.forceClose', { claudeId: el.claudeId }).then(() => resume({ ...el, outside: false })).catch(e => { SFX.error(); setError((e as Error).message); });
  };
  const [i, setI] = useMenu(items.length, onChoose, goBack);
  if (!file) return <div className="screen-console phosphor"><p className="voice">{t('windows.lookingForVisitors')}</p></div>;
  return (
    <div className="screen-console phosphor">
      <p className="voice">{list.length ? t('windows.visitorSessionsHere') : t('windows.noVisitorSessions')}</p>
      {error && <p className="notice-console">{error}</p>}
      <div className="list-scrollable"><Options items={items} i={i} setI={setI} onChoose={onChoose} /></div>
      <p className="help-console"><kbd>↑↓</kbd> {t('menu.select')} <kbd>Enter</kbd> {t('windows.resumeHere')} <kbd>Esc</kbd> <kbd>←</kbd> {t('windows.back2')}</p>
    </div>
  );
}

// ---------------------------------------------------------------- trabajo nuevo / retomar
export function New({ h, p, resume, goBack }: { h: DwellerSummary; p: TabCom; resume?: HistoryElement; goBack: () => void }) {
  const p0 = prefs();
  const [text, setText0] = useState(p.draft ?? '');
  const setText = (t: string | ((x: string) => string)) => setText0(x => { const n = typeof t === 'function' ? t(x) : t; setTab(h.place, p.id, { draft: n }); return n; });
  const [model, setModel] = useState<string>(p0.model ?? '');
  const [effort, setEffort] = useState<string>(p0.effort ?? '');
  // los permisos no se recuerdan: cada conversación nueva empieza en automático (lo demás se elige para esa)
  const [permissions, setPermissions] = useState<string>('auto');
  // hablar con el habitante de la sala es trabajar en su copia principal: los worktrees son de las tareas (organizar la
  // sala por tareas, el reparto de Planificación) o de quien lo elija aquí. Las demás (Puente de Mando…) trabajan siempre
  // en su carpeta
  const ofProject = live.use(e => (e.state?.rooms ?? []).find((s: any) => s.id === h.room)?.type === 'repo');
  const [worktree, setWorktree] = useState(false);
  // Claude in Chrome: off unless chosen here, for this conversation; never in the Bridge or leisure (shared/chrome.ts)
  const withChrome = chromeAllowed(h.room);
  const [chrome, setChrome] = useState(false);
  const workInGame = juego.use(e => e.workIn);
  // una copia trabaja siempre dentro de su worktree, como su autor
  const workIn = h.copy ? { cwd: h.copy.path, branch: h.copy.branch } : workInGame;
  // where it runs (server/helpers.ts): this computer or a connected helper with a clone of the room's repo; not when
  // resuming (its history is here) nor inside a copy of this computer's
  const repo = live.use(e => e.repos[h.room]?.github);
  const helpers = live.use(e => e.helpers);
  const where = resume || workIn || !ofProject ? [] : helpersWithRepo(helpers, repo);
  // until the Overseer picks one, the machine with the most plan left (autoPlace)
  const masterUsage = live.use(e => e.planLimits);
  const [machine, setMachine] = useState<string | undefined>(undefined);
  const machines = where.length ? [{ id: '', name: helpers!.master }, ...where.map(m => ({ id: m.id, name: m.name }))] : [];
  const auto = autoPick(helpers, repo, masterUsage), picked = machine ?? auto.id;
  const onMachine = machines.some(m => m.id === picked) ? picked : '';
  const [row, setRow] = useState(0); // 0 text, 1 model, 2 effort, 3 permissions, 4 worktree, 5 Chrome, 6 where
  const [transcript, setTranscript] = useState<LogInput[] | null>(null);
  const [error, setError] = useState('');
  const area = useRef<HTMLTextAreaElement>(null);
  const esc = useEscDouble();
  const behind = () => esc.press(!!text.trim(), goBack);
  useEffect(() => { area.current?.focus(); }, []);
  useEffect(() => { if (resume) client.ask<LogInput[]>({ t: 'loadConversation', roomId: h.room, claudeId: resume.claudeId, limit: RESUME_PREVIEW }).then(setTranscript).catch(() => setTranscript([])); }, [resume?.claudeId]);
  const rows = [
    { name: t('windows.model'), values: MODELS, current: model, set: setModel },
    { name: t('windows.effort'), values: EFFORTS, current: effort, set: setEffort },
    { name: t('windows.permissions'), values: PERMISSION_MODES, current: permissions, set: setPermissions },
  ];
  // la pestaña espera a que el servidor diga qué sesión es la suya y pasa a la conversación
  const send = (txt = text) => {
    if (uploading(p.attachments)) { SFX.notAllowed(); setError(t('windows.waitForTheAttachmentsTo')); return; }
    const paths = listsPaths(p.attachments);
    if (!txt.trim() && !resume && !paths.length) { SFX.notAllowed(); return; }
    try { localStorage.setItem(PREFERENCES, JSON.stringify({ model, effort })); } catch {}
    setError('');
    const hid = h.place, pid = p.id;
    setTab(hid, pid, { sessionWait: true });
    const inside = h.copy ? workIn : juego.get().workIn;
    client.ask<string>({ t: 'start', roomId: h.room, prompt: txt.trim(), attachments: paths, options: { model, effort, permissions, worktree: inside || !ofProject ? false : worktree, resume: resume?.claudeId, cwd: resume?.cwd ?? inside?.cwd, chrome: withChrome && chrome && !onMachine, ...onMachine ? { machine: onMachine } : {} } })
      .then(sessionId => {
        update(hid, v => ({ known: [...v.known, sessionId], tabs: v.tabs.filter(x => x.id === pid || !(x.view.type === 'session' && x.view.sessionId === sessionId)).map(x => (x.id === pid ? { ...x, sessionWait: false, draft: undefined, attachments: undefined, view: { type: 'session', sessionId } } : x)) }));
        sync();
      })
      .catch(e => { setTab(hid, pid, { sessionWait: false }); SFX.error(); setError((e as Error).message); });
    juego.set({ workIn: null });
    SFX.shortSuccess();
  };
  // ⌥Enter: background work for the day's final 5-hour window or, with `when` (⏰ Schedule), at that time (server/scheduled.ts),
  // to the conversation being resumed or a new one here
  const sendLater = (when?: string) => {
    if (!text.trim()) { SFX.notAllowed(); return; }
    if (p.attachments?.length) { SFX.notAllowed(); setError(t('windows.nextWindowNoAttachments')); return; }
    const inside = h.copy ? workIn : juego.get().workIn;
    if (!inside && !resume && ofProject && worktree) { SFX.notAllowed(); setError(t('windows.nextWindowNoWorktree')); return; }
    setError('');
    client.action<ScheduledMessage>('scheduled.window', { roomId: h.room, cwd: resume?.cwd ?? inside?.cwd, claudeId: resume?.claudeId, title: resume?.title, message: text, when })
      .then(x => { setText(''); SFX.shortSuccess(); addNotice('info', laterDone(x)); })
      .catch(e => { SFX.error(); setError((e as Error).message); });
  };
  useEffect(() => keyboard.listen(e => {
    if (e.code === 'Escape') { behind(); return true; }
    if (row > 0) {
      const shown = [0, 1, 2, 3, ...(ofProject && !workIn ? [4] : []), ...(withChrome ? [5] : []), ...(machines.length ? [6] : [])];
      if (e.code === 'ArrowDown' || e.code === 'Tab') { setRow(f => shown[Math.min(shown.length - 1, shown.indexOf(f) + 1)]); return true; }
      if (e.code === 'ArrowUp') { setRow(f => { const n = shown[Math.max(0, shown.indexOf(f) - 1)]; if (n === 0) setTimeout(() => area.current?.focus()); return n; }); return true; }
      if (row <= 3 && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
        const fr = rows[row - 1]; const k = fr.values.findIndex(v => v.value === fr.current); const n = (k + (e.code === 'ArrowRight' ? 1 : -1) + fr.values.length) % fr.values.length; fr.set(fr.values[n].value); SFX.tick(); return true;
      }
      if (row === 4 && (e.code === 'ArrowLeft' || e.code === 'ArrowRight' || e.code === 'Space')) { setWorktree(w => !w); SFX.toggle(); return true; }
      if (row === 5 && (e.code === 'ArrowLeft' || e.code === 'ArrowRight' || e.code === 'Space')) { setChrome(w => !w); SFX.toggle(); return true; }
      if (row === 6 && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) { const k = Math.max(0, machines.findIndex(m => m.id === onMachine)); setMachine(machines[(k + (e.code === 'ArrowRight' ? 1 : -1) + machines.length) % machines.length].id); SFX.tick(); return true; }
      if (e.code === 'Enter') { send(); return true; }
      return true;
    }
    return true;
  }), [row, text, model, effort, permissions, worktree, chrome, withChrome, !!workIn, ofProject, p.attachments, machines.map(m => m.id).join(), onMachine]);
  const dictation = useDictation({ area, text, setText, onSend: send });
  const [onTop, drop] = useDrop(f => attach(h.place, p.id, f));
  const paste = usePaste(area, setText, (f, x) => attach(h.place, p.id, f, x));
  return (
    <div className={'screen-console phosphor formulario' + (onTop ? ' dropping' : '')} {...drop}>
      {resume && (
        <div className="transcript-preview">
          <p className="voice">{t('windows.resumingTitleWhen', { title: resume.title, when: ago(resume.modified) })}</p>
          <div className="list-scrollable mini">{transcript === null ? <p className="dim">{t('windows.loading')}</p> : transcript.map(e => <Entry key={e.id} e={e} base={resume.cwd} />)}</div>
        </div>
      )}
      <p className="voice">{resume ? t('windows.whatDoIDoWith') : t('windows.whatNeedsDoing')}</p>
      {/* la caja de texto ocupa la mitad superior; las opciones, la inferior */}
      <div className="form-write">
        <div className={'line-entry' + (row === 0 ? ' active' : '')}>
          <span className="prompt-sim">&gt;</span>
          <textarea ref={area} value={text} rows={3} readOnly={dictation.active} placeholder={resume ? t('windows.optionalAddAnInstructionOr') : t('windows.describeTheJobAsIn')}
            onFocus={() => setRow(0)}
            onChange={e => { setText(e.target.value); }}
            onPaste={paste.onPaste}
            onKeyDown={e => {
              physicsKey(e.nativeEvent);
              if (dictation.key(e)) return;
              if (paste.key(e)) return;
              if (attachShortcut(e)) { e.preventDefault(); chooseFiles(f => attach(h.place, p.id, f)); return; }
              if (e.key === 'Enter' && e.altKey) { e.preventDefault(); sendLater(); }
              else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
              else if (e.key === 'Escape') { e.preventDefault(); behind(); }
              else if (e.key === 'Tab' || (e.key === 'ArrowDown' && !text.includes('\n'))) { e.preventDefault(); setRow(1); area.current?.blur(); }
            }} />
          <InputButtons attach={() => chooseFiles(f => attach(h.place, p.id, f))} dictation={dictation} />
        </div>
        <AttachmentsTray list={p.attachments} remove={removeAttachment(h.place, p.id)} insert={a => { removeAttachment(h.place, p.id)(a.id); paste.insert(a.text!); }} />
        <DictationStrip dictation={dictation} />
      </div>
      <div className="form-options">
        {rows.map((fr, k) => (
          <div key={fr.name} className={'row-chips' + (row === k + 1 ? ' active' : '')} onClick={() => setRow(k + 1)}>
            <span className="lbl">{fr.name}</span>
            {fr.values.map(v => <button key={v.value} className={'chip' + (v.value === fr.current ? ' on' : '')} onClick={() => fr.set(v.value)} title={(v as any).hint ? t((v as any).hint) : ''}>{t(v.text)}</button>)}
          </div>
        ))}
        {workIn ? <div className="row-chips"><span className="lbl">Worktree</span><span className="chip on">{t('windows.insideTheCopyBranch', { branch: workIn.branch })}</span></div> :
        // un worktree solo tiene sentido en una sala de proyecto (las demás trabajan en su carpeta)
        ofProject && <div className={'row-chips' + (row === 4 ? ' active' : '')} onClick={() => setRow(4)}>
          <span className="lbl">Worktree</span>
          <button className={'chip' + (!worktree ? ' on' : '')} onClick={() => setWorktree(false)}>{t('windows.inTheMainCopy')}</button>
          <button className={'chip' + (worktree ? ' on' : '')} onClick={() => setWorktree(true)}>{t('windows.inASeparateWorktree')}</button>
        </div>}
        {withChrome && <div className={'row-chips' + (row === 5 ? ' active' : '')} onClick={() => setRow(5)} title={t('windows.chrome.newHint')}>
          <span className="lbl">{t('windows.chrome.row')}</span>
          <button className={'chip' + (!chrome ? ' on' : '')} onClick={() => setChrome(false)}>{t('windows.chrome.no')}</button>
          <button className={'chip' + (chrome ? ' on' : '')} data-testid="new-chrome" onClick={() => setChrome(true)}>{t('windows.chrome.yes')}</button>
        </div>}
        {machines.length > 0 && <div className={'row-chips' + (row === 6 ? ' active' : '')} onClick={() => setRow(6)} title={t('helpers.whereHint')}>
          <span className="lbl">{t('helpers.where')}</span>
          {machines.map(m => <button key={m.id || 'master'} className={'chip' + (m.id === onMachine ? ' on' : '')} data-testid={`machine-${m.id || 'master'}`} onClick={() => setMachine(m.id)}>{m.id ? '💻 ' : ''}{m.name}</button>)}
          {machine === undefined && <span className="dim" data-testid="where-why">{t(`helpers.why.${auto.by}`, { name: machines.find(m => m.id === auto.id)?.name ?? '', left: auto.left, window: t(auto.window === 'seven_day' ? 'helpers.window.sevenDay' : 'helpers.window.fiveHour') })}</span>}
        </div>}
        {error && <p className="notice-console">{error}</p>}
        <ComposerHelp send={t('windows.start')} shortcuts={t('windows.shortcutsNewHint', { cmd: CMD })} sendLater={sendLater} armed={esc.armed && t('windows.againGoBackAndDelete')} />
      </div>
    </div>
  );
}

// how many of its last entries a conversation to resume shows (read from its transcript)
const RESUME_PREVIEW = 12;
