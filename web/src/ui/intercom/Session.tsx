// A live conversation: its log, what is queued, the pending permission, question or plan, and the composer.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { SessionSummary, LogInput, ToolOutput, Command, PendingRequest, QueuedMessage } from '@shared/protocol';
import { originLabel, QUEUE_FAILURE, withdrawable, type QueueOutcome } from '@shared/messageQueue';
import { modeChangeable } from '../modeMenu';
import { t } from '@shared/language';
import { type DwellerSummary } from '../gameState';
import { live, client, loadLog, loadOlder, trimLog, addNotice } from '../../net/client';
import { scrollAfterPrepend } from '@shared/logPages';
import { markdown, markdownLine } from '../markdown';
import { overCap, cutText, joinCut, sizeLabel } from '@shared/longText';
import { openPage } from '../Browsers';
import { RequestView, ToolText } from '../plainText';
import { keyboard } from '../../ui-core/keyboard';
import { SFX, physicsKey } from '../../ui-core/audio';
import { useMenu as useMenuBase, Options } from '../device';
import { CMD } from '../windows';
import { Usage, tokensShort } from '../usage';
import { type ScheduledMessage } from '@shared/scheduled';
import { chooseFiles, uploading, listsPaths, AttachmentsTray, SentAttachments, useDictation, InputButtons, DictationStrip, attachShortcut, usePaste, uploadFiles, type AttachmentLocal } from '../inputLine';
import { type TabCom } from '../intercomSync';
import { setTab, changeAttachments, attach, removeAttachment } from './state';
import { answerWithFiles } from '@shared/pastedText';
import { useEscDouble, useDrop, laterDone, CapsPicker, ComposerHelp } from './composer';
import { usePopup } from './popups';
import { ChromeNotice } from './chrome';
import { isChromeTool } from '@shared/chrome';
import { multiAnswer, previewAnnotation, type Annotations } from '@shared/questions';
import { MachineMark } from '../Helpers';

// ---------------------------------------------------------------- conversación viva
// la carpeta de una conversación (su worktree, si trabaja en uno): ahí apuntan las rutas relativas de sus respuestas
export const folderOf = (s: SessionSummary) => s.worktree ?? s.cwd;
export function Entry({ e, base, sessionId }: { e: LogInput; base?: string; sessionId?: string }) {
  const at = { 'data-entry': e.id };   // ⌘F scrolls to a match by it (FindBar.tsx)
  // a text past the cap the server did not cut (shared/longText.ts): folded, in plain text, never parsed as markdown
  const c = !e.cut && overCap(e.text) ? cutText(e.text) : null;
  if (c) return <div {...at} className={'ent ' + (e.type === 'usuario' ? 'user' : e.type)}>{e.type === 'usuario' && <span className="who">{originLabel(e.origin)}&gt;</span>}<pre className="detail-err">{joinCut(c, t('windows.textCut', { lines: c.lines, size: sizeLabel(c.chars) }))}</pre></div>;
  if (e.cut?.file) return <div {...at}><EntryBody e={e} base={base} sessionId={sessionId} /><FullText file={e.cut.file} sessionId={sessionId} /></div>;
  return <EntryBody e={e} base={base} sessionId={sessionId} />;
}
// the full text of an entry the server cut, in the page window
function FullText({ file, sessionId }: { file: string; sessionId?: string }) {
  const open = () => client.action<any>('link.local', { path: file })
    .then(r => { if (r?.page) openPage(r.page.url, r.page.title, sessionId, r.page.path); else throw new Error('gone'); })
    .catch(() => { SFX.notAllowed(); addNotice('warning', t('windows.fullTextGone')); });
  return <button className="console-x full-text" onClick={() => { SFX.click(); open(); }}>📄 {t('windows.openFullText')}</button>;
}
function EntryBody({ e, base, sessionId }: { e: LogInput; base?: string; sessionId?: string }) {
  const at = { 'data-entry': e.id };
  if (e.type === 'asistente' || e.type === 'lateral') return <div {...at} className={'ent ' + e.type} dangerouslySetInnerHTML={{ __html: markdown(e.text, base) }} />;
  if (e.type === 'usuario') return <div {...at} className={'ent user' + (e.origin ? ' from-outside' : '')}><span className="who">{originLabel(e.origin)}&gt;</span> <span dangerouslySetInnerHTML={{ __html: markdown(e.text, base) }} />{e.attachments?.length ? <SentAttachments list={e.attachments} /> : null}</div>;
  if (e.type === 'tool') return <div {...at} className={'ent tool' + (e.isError ? ' error' : '') + (e.helper ? ' of-helper' : '')}>{e.helper ? '  ⚙ ' : '⚙ '}<span><ToolText t={e.text} /></span>{e.detail && <pre className="detail-err">{e.detail}</pre>}{e.output && sessionId && <OutputView o={e.output} sessionId={sessionId} id={e.id} tool={e.tool} />}</div>;
  if (e.type === 'error') return <div {...at} className="ent error" dangerouslySetInnerHTML={{ __html: markdown(e.text) }} />;
  return <div {...at} className={'ent ' + e.type}>{e.text}</div>;
}

// A failed tool's output, folded to one line (tool, size, first line): the whole text stays on disk
// (server/toolOutputs.ts) until it is opened or copied
const readOutput = (sessionId: string, id: string) => client.action<string | null>('output.read', { sessionId, id });
function OutputView({ o, sessionId, id, tool }: { o: ToolOutput; sessionId: string; id: string; tool?: string }) {
  const [text, setText] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const whole = async (): Promise<string> => {
    if (text != null) return text;
    const x = await readOutput(sessionId, id);
    if (x == null) throw new Error('gone');
    setText(x); return x;
  };
  const toggle = () => { SFX.click(); if (open) { setOpen(false); return; } whole().then(() => setOpen(true)).catch(() => { SFX.notAllowed(); addNotice('warning', t('windows.output.gone')); }); };
  const copy = () => whole().then(x => navigator.clipboard.writeText(x)).then(() => SFX.shortSuccess()).catch(() => { SFX.notAllowed(); addNotice('warning', t('windows.output.gone')); });
  return <div className="output-tool">
    <button className="console-x output-line" aria-expanded={open} title={t(open ? 'windows.output.hide' : 'windows.output.show')} onClick={toggle}>
      {open ? '▾' : '▸'} {tool ?? ''} · {sizeLabel(o.size)} · <span className="dim">{o.first}</span>
    </button>
    <button className="console-x" title={t('windows.output.copyHint')} onClick={copy}>⧉ {t('windows.output.copy')}</button>
    {open && text != null && <pre className="detail-err">{text}</pre>}
  </div>;
}

// What was sent to this conversation while it was busy and it has not taken yet (shared/messageQueue.ts), oldest first:
// it moves into the log when Claude Code takes it. What the Overseer wrote can be withdrawn, or taken back to the composer
function Queued({ s, edit }: { s: SessionSummary; edit: (m: QueuedMessage) => void }) {
  const queue = s.queue ?? [];
  // what Claude Code already took moves into the log and leaves the list; any failure says why (QueueOutcome)
  const ask = async (kind: 'withdraw' | 'sendNow', m: QueuedMessage, then?: () => void) => {
    const r = await client.ask<QueueOutcome>({ t: kind, sessionId: s.id, messageId: m.id }).catch((): QueueOutcome => 'failed');
    if (r !== 'ok') { SFX.notAllowed(); addNotice('warning', t(QUEUE_FAILURE[r] ?? QUEUE_FAILURE.failed)); return; }
    SFX.click(); then?.();
  };
  const withdraw = (m: QueuedMessage, then?: () => void) => ask('withdraw', m, then);
  // Enviar ya: interrupts the turn and sends everything queued now as one message; the server takes them back from the queue
  const sendNow = (m: QueuedMessage) => ask('sendNow', m);
  return (
    <div className="queue-messages">
      <div className="queue-title">{t('windows.queue.title', { n: queue.length })} <span className="dim">· {t('windows.queue.hint')}</span></div>
      {queue.map(m => (
        <div key={m.id} className={'queue-message' + (m.origin.kind !== 'overseer' ? ' from-outside' : '')}>
          <span className="who">{originLabel(m.origin)}&gt;</span>
          <span className="queue-text" title={m.text}>{m.text.replace(/\s+/g, ' ')}{m.attachments?.length ? ` 📎${m.attachments.length}` : ''}</span>
          {withdrawable(m) && <span className="queue-actions">
            <button onClick={() => sendNow(m)} title={t('windows.queue.sendNowTitle')}>{t('windows.queue.sendNow')}</button>
            <button onClick={() => withdraw(m, () => edit(m))} title={t('windows.queue.editTitle')}>{t('windows.queue.edit')}</button>
            <button onClick={() => withdraw(m)}>{t('windows.queue.withdraw')}</button>
          </span>}
        </div>
      ))}
    </div>
  );
}

/** frameKeys: the keys a frame given from outside keeps for itself (the plain client's jumps), so typing them away from the
 *  composer doesn't go to it */
export function Session({ h, s, p, exit, onClose, frameKeys }: { h: DwellerSummary; s: SessionSummary; p: TabCom; exit: () => void; onClose: () => void; frameKeys?: (e: KeyboardEvent) => boolean }) {
  const entries = live.use(e => e.entries[s.id]) ?? [];
  const older = live.use(e => !!e.older[s.id]);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const partial = live.use(e => e.partial[s.id]) ?? '';
  const [text, setText0] = useState(p.draft ?? '');
  const setText = (t: string | ((x: string) => string)) => setText0(x => { const n = typeof t === 'function' ? t(x) : t; setTab(h.place, p.id, { draft: n }); return n; });
  const [commands, setCommands] = useState<Command[]>([]);
  const [selCmd, setSelCmd] = useState(0);
  const canvas = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const pinned = useRef(true);
  const workingLive = s.state === 'working' || s.state === 'starting';
  // al verla, la respuesta queda leída
  useEffect(() => { if (s.unread && (s.state === 'finished' || s.state === 'error')) client.send({ t: 'read', sessionId: s.id }); }, [s.unread, s.state]);
  useEffect(() => { loadLog(s.id); }, [s.id]);
  useEffect(() => { const el = canvas.current; if (el && pinned.current) el.scrollTop = el.scrollHeight; }, [entries.length, partial, s.pending?.id]);
  // older pages as the Overseer reaches the top (shared/logPages.ts), with what was in view kept in place; back at the
  // bottom, only the latest page stays held
  const beforeOlder = useRef<{ top: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const el = canvas.current, b = beforeOlder.current;
    if (!el || !b) return;
    beforeOlder.current = null;
    el.scrollTop = scrollAfterPrepend(b.top, b.height, el.scrollHeight);
  }, [entries[0]?.id]);
  const askOlder = (el: HTMLDivElement) => {
    if (el.scrollTop >= OLDER_AT_PX || !older || loadingOlder) return;
    setLoadingOlder(true);
    beforeOlder.current = { top: el.scrollTop, height: el.scrollHeight };
    loadOlder(s.id).then(got => { if (!got) beforeOlder.current = null; }).finally(() => setLoadingOlder(false));
  };
  const onScroll = (el: HTMLDivElement) => {
    pinned.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 4;
    if (pinned.current) trimLog(s.id);
    askOlder(el);
  };
  // a page that doesn't fill the intercom has no scroll to reach the top with: the next one comes on its own
  useEffect(() => { const el = canvas.current; if (el && el.scrollHeight <= el.clientHeight) askOlder(el); }, [entries.length, older, loadingOlder]);
  useEffect(() => { if (!s.pending) area.current?.focus(); }, [s.pending?.id]);
  useEffect(() => { if (text.startsWith('/') && !commands.length) client.ask<Command[]>({ t: 'commands', sessionId: s.id }).then(c => setCommands(c?.length ? c : COMMANDS_BASE)).catch(() => setCommands(COMMANDS_BASE)); }, [text]);
  const suggestions = text.startsWith('/') && !text.includes(' ') ? [...OWN_COMMANDS, ...commands].filter(c => c.name.toLowerCase().startsWith(text.slice(1).toLowerCase())).slice(0, 8) : [];
  const scroll = (d: number) => { const el = canvas.current; if (el) { el.scrollTop += d * el.clientHeight * 0.8; onScroll(el); } };
  const interrupt = () => { client.send({ t: 'interrupt', sessionId: s.id }); SFX.click(); };
  const compact = () => { client.send({ t: 'send', sessionId: s.id, text: '/compact' }); pinned.current = true; SFX.click(); };
  // the handoff notice's other choice (server/sessions.ts: handoff()): the new session starts once the summary is written
  const handoff = () => { pinned.current = true; client.action('session.handoff', { sessionId: s.id }).then(() => SFX.click()).catch(e => { SFX.error(); addNotice('error', (e as Error).message); }); };
  const send = (raw = text) => {
    const t = raw.trim();
    if (uploading(p.attachments)) { SFX.notAllowed(); return; }
    const paths = listsPaths(p.attachments);
    if (!t && !paths.length) return;
    if (paths.length && (!t || !t.startsWith('/'))) { client.send({ t: 'send', sessionId: s.id, text: t, attachments: paths }); setTab(h.place, p.id, { attachments: undefined }); }
    else if (t === '/stop' || t === '/parar') client.send({ t: 'interrupt', sessionId: s.id });
    else if (t.startsWith('/btw ')) client.send({ t: 'sideQuestion', sessionId: s.id, question: t.slice(5) });
    else if (t === '/cuaderno') window.dispatchEvent(new CustomEvent('shelter:log', { detail: { sessionId: s.id } }));
    else if (t === '/cerrar') { setText(''); onClose(); return; }
    else client.send({ t: 'send', sessionId: s.id, text: t });
    setText(''); pinned.current = true; SFX.shortSuccess();
  };
  // ⌥Enter: background work for this conversation in the day's final 5-hour window or, with `when` (⏰ Schedule), at that time (server/scheduled.ts)
  const sendLater = (when?: string) => {
    if (!text.trim() || text.trim().startsWith('/')) { SFX.notAllowed(); return; }
    if (p.attachments?.length) { SFX.notAllowed(); addNotice('warning', t('windows.nextWindowNoAttachments')); return; }
    client.action<ScheduledMessage>('scheduled.window', { sessionId: s.id, message: text, when })
      .then(x => { setText(''); SFX.shortSuccess(); addNotice('info', laterDone(x)); })
      .catch(e => { SFX.error(); addNotice('warning', (e as Error).message); });
  };
  useEffect(() => keyboard.listen(e => {
    if ((e.ctrlKey && (e.code === 'ArrowUp' || e.code === 'KeyW')) || e.code === 'PageUp') { scroll(-1); return true; }
    if ((e.ctrlKey && (e.code === 'ArrowDown' || e.code === 'KeyS')) || e.code === 'PageDown') { scroll(1); return true; }
    if (e.ctrlKey && e.code === 'KeyC') { interrupt(); return true; }
    if (e.code === 'Escape') { exit(); return true; }
    // escribir sin estar en el campo lleva a él; ⌘, Ctrl, ⌥ o una tecla sola (⌘ de ⌘C) no: el foco se llevaría la
    // selección de la conversación y no habría nada que copiar
    if (!s.pending && !e.metaKey && !e.ctrlKey && !e.altKey && (e.key.length === 1 || e.key === 'Enter' || e.key === 'Backspace') && !frameKeys?.(e)) { area.current?.focus(); return false; }
    return false;
  }), [s.pending?.id]);
  const [modeOpen, setModeOpen] = usePopup();
  const dictation = useDictation({ area, text, setText, onSend: send });
  const esc = useEscDouble();
  const [onTop, drop] = useDrop(f => attach(h.place, p.id, f));
  const paste = usePaste(area, setText, (f, x) => attach(h.place, p.id, f, x));
  const lineState = s.state === 'starting' ? t('windows.gettingReady') : s.activity ? s.activity.text : workingLive && s.background ? t('windows.waitingNInBackground', { n: s.background }) : workingLive ? t('windows.thinking') : '';
  const helpers = s.helpers.filter(a => a.state === 'working').length;
  return (
    <div className={'screen-console phosphor session' + (onTop ? ' dropping' : '')} data-session={s.id} {...drop}>
      <div className="title-session">{s.title}{s.worktree ? <span className="dim"> · worktree</span> : null}{s.machine && <> <MachineMark m={s.machine} /></>}</div>
      <div className="canvas" ref={canvas} onScroll={e => onScroll(e.currentTarget)}>
        {entries.length > 0 && <div className="ent system dim notebook-start">{older ? (loadingOlder ? t('windows.log.loadingOlder') : t('windows.log.scrollForOlder')) : t('windows.log.start')}</div>}
        {(s.pending ? entries.filter((e, i) => !(e.type === 'system' && e.text.startsWith('❓')) && !(e.type === 'tool' && i >= entries.length - 3)) : entries).map(e => <Entry key={e.id} e={e} base={folderOf(s)} sessionId={s.id} />)}
        {partial && workingLive && <div className="ent asistente partial" dangerouslySetInnerHTML={{ __html: markdown(partial, folderOf(s)) + '<span class="cursor-typing">▌</span>' }} />}
        {s.pending && <Pending s={s} p={s.pending} tab={p} hid={h.place} exit={exit} />}
        {s.state === 'error' && s.error && <div className="ent error">⚠ {s.error}</div>}
        {s.limit && !workingLive && <div className="ent system">⏳ {limitLine(s.limit)}</div>}
        <ChromeNotice s={s} />
        {s.handoff === 'offered' && !workingLive && <div className="ent system notice-handover">
          <p>{t('windows.handoff.notice', { used: tokensShort(s.context?.used ?? 0) })}</p>
          <div className="buttons-handover"><button onClick={compact}>{t('windows.compact')}</button><button title={t('windows.handoff.newHint')} onClick={handoff}>{t('windows.handoff.new')}</button></div>
        </div>}
        {s.handoff === 'writing' && <div className="ent system">✎ {t('windows.handoff.writing')}</div>}
      </div>
      {!!s.queue?.length && <Queued s={s} edit={m => {
        // back to the composer, after whatever is being written, with its attachments
        setText(x => x.trim() ? `${x}\n${m.text}` : m.text);
        if (m.attachments?.length) changeAttachments(h.place, p.id, l => [...l, ...m.attachments!.map(a => ({ id: `cola-${m.id}-${a.path}`, name: a.name, image: a.image, path: a.path }))]);
        area.current?.focus();
      }} />}
      {!s.pending && <div className={'line-state' + (modeOpen ? ' mode-open' : '')}>
        {workingLive ? <span className="spinning">◐</span> : s.state === 'waiting' ? <span className="urgent">?</span> : s.state === 'finished' ? <span>✓</span> : <span>·</span>}
        <span className="txt"><ToolText t={lineState || (s.limit ? limitLine(s.limit) : s.state === 'finished' || s.state === 'idle' ? t('windows.doneYouCanReplyOpen') : '')} /></span>
        {helpers > 0 && <span className="dim"> · {helpers > 1 ? t('windows.nHelpers', { n: helpers }) : t('windows.nHelper', { n: helpers })}</span>}
        {s.lateral && !s.lateral.answer && <span className="dim"> · {t('windows.sideQuestion')}</span>}
        <Usage s={s} compact={compact} />
        <CapsPicker s={s} open={modeOpen} setOpen={setModeOpen} />
      </div>}
      {!s.pending && (
        <div className="line-entry active">
          {suggestions.length > 0 && <ul className="suggestions">{suggestions.map((c, k) => <li key={c.name} className={k === selCmd ? 'active' : ''} onMouseDown={ev => { ev.preventDefault(); setText('/' + c.name + ' '); }}><b>/{c.name}</b> <span>{c.description}</span></li>)}</ul>}
          <span className="prompt-sim">&gt;</span>
          <textarea ref={area} value={text} rows={2} readOnly={dictation.active} placeholder={workingLive ? t('windows.addSomethingWhileItWorks') : t('windows.replyDictateWithDOr')}
            onChange={e => { setText(e.target.value); setSelCmd(0); }}
            onPaste={paste.onPaste}
            onKeyDown={e => {
              physicsKey(e.nativeEvent);
              if (dictation.key(e)) return;
              if (paste.key(e)) return;
              if (attachShortcut(e)) { e.preventDefault(); chooseFiles(f => attach(h.place, p.id, f)); return; }
              if (suggestions.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); setSelCmd(k => (k + (e.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length); return; }
              if (suggestions.length && e.key === 'Tab') { e.preventDefault(); setText('/' + suggestions[selCmd].name + ' '); return; }
              if (e.key === 'Tab' && e.shiftKey && modeChangeable(s)) { e.preventDefault(); setModeOpen(true); return; }
              if (e.key === 'Enter' && e.altKey) { e.preventDefault(); sendLater(); return; }
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (suggestions.length && text.trim() === text && !text.includes(' ')) setText('/' + suggestions[selCmd].name + ' '); else send(); return; }
              if (e.key === 'Escape') { e.preventDefault(); if (text) esc.press(true, () => setText('')); else exit(); return; }
              if ((e.ctrlKey && (e.key === 'ArrowUp' || e.key === 'w')) || e.key === 'PageUp') { e.preventDefault(); scroll(-1); return; }
              if ((e.ctrlKey && (e.key === 'ArrowDown' || e.key === 's')) || e.key === 'PageDown') { e.preventDefault(); scroll(1); return; }
              if (e.key === 'c' && e.ctrlKey && !text) { e.preventDefault(); interrupt(); return; }
            }} />
          <InputButtons attach={() => chooseFiles(f => attach(h.place, p.id, f))} dictation={dictation} />
        </div>
      )}
      {!s.pending && <AttachmentsTray list={p.attachments} remove={removeAttachment(h.place, p.id)} insert={a => { removeAttachment(h.place, p.id)(a.id); paste.insert(a.text!); }} />}
      {!s.pending && <DictationStrip dictation={dictation} />}
      <ComposerHelp send={t('windows.send')} shortcuts={t('windows.shortcutsHint', { cmd: CMD }) + '\n' + t('windows.mode.shortcut')} sendLater={sendLater} armed={esc.armed && t('windows.againDeleteWhatYouWrote')} afterTurn />
    </div>
  );
}

// how close to the top the next older page is asked for
const OLDER_AT_PX = 120;

// stopped by the usage limit (server/limitResume.ts): when it resumes, or when the limit renews until it's queued
const hhmm = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const limitLine = (l: NonNullable<SessionSummary['limit']>) => l.resumeAt ? t('windows.limitWaiting', { when: hhmm(l.resumeAt) }) : t('windows.limitWaitingReset', { when: hhmm(l.resetsAt) });

const OWN_COMMANDS: Command[] = [
  { name: 'btw', description: t('windows.sideQuestionWithoutInterruptingThe'), hint: t('windows.question') },
  { name: 'stop', description: t('windows.stopWhatItIsDoing') },
  { name: 'log', description: t('windows.openTheConversationNotebookR') },
  { name: 'cerrar', description: t('windows.closeThisConversationItStays') },
];
const COMMANDS_BASE: Command[] = [
  { name: 'compact', description: t('windows.compactTheConversation') }, { name: 'context', description: t('windows.contextUsage') },
  { name: 'model', description: t('windows.changeModel') }, { name: 'effort', description: t('windows.changeEffort') }, { name: 'clear', description: t('windows.startFromScratch') },
];

// ---------------------------------------------------------------- permisos, preguntas y planes
const ARMED_MS = 800;
function Pending({ s, p, tab, hid, exit }: { s: SessionSummary; p: PendingRequest; tab: TabCom; hid: string; exit: () => void }) {
  // lo que se está escribiendo (el porqué de un no, otra respuesta) se guarda en la pestaña: minimizar no lo pierde
  const [reason, setReason0] = useState<string | null>(tab.reason?.request === p.id ? tab.reason.text : null);
  const setReason = (t: string | null) => { setReason0(t); setTab(hid, tab.id, { reason: t === null ? undefined : { request: p.id, text: t } }); };
  // a long paste (or a file) in the answer goes as a file: the answer carries its path (answerWithFiles)
  const [files, setFiles] = useState<AttachmentLocal[]>([]);
  useEffect(() => { if (reason === null) setFiles([]); }, [reason === null]);
  const box = useRef<HTMLTextAreaElement>(null);
  const paste = usePaste(box, f => setReason(f(reason ?? '')), (f, x) => uploadFiles(f, a => setFiles(l => [...l, a]), (id, c) => setFiles(l => l.map(a => (a.id === id ? { ...a, ...c } : a))), x));
  const withFiles = (text: string) => uploading(files) ? null : answerWithFiles(text, listsPaths(files));
  const [responses, setResponses] = useState<Record<string, string>>({});
  const [annotations, setAnnotations] = useState<Annotations>({});
  const [qi, setPq] = useState(0);
  // a multi-select question's ticked options (indexes), started again on each question
  const [ticked, setTicked] = useState<number[]>([]);
  useEffect(() => setTicked([]), [qi]);
  const respond = (decision: 'si' | 'always' | 'no', message?: string, answer?: Record<string, string>, notes?: Annotations) => { client.send({ t: 'answer', sessionId: s.id, requestId: p.id, decision, message, responses: answer, annotations: notes }); SFX.click(); };
  let items: { text: React.ReactNode; hint?: React.ReactNode; danger?: boolean; kind?: string; f: () => void }[] = [];
  const question = p.type === 'question' ? p.questions?.[qi] : undefined;
  const multi = !!question?.multiSelect;
  // this question's answer: on to the next one, or all of them to Claude Code
  const answer = (text: string, note: Annotations = {}) => {
    if (!question) return;
    const r = { ...responses, [question.question]: text }, a = { ...annotations, ...note };
    if (qi + 1 < (p.questions?.length ?? 0)) { setResponses(r); setAnnotations(a); setPq(qi + 1); setReason(null); } else respond('si', undefined, r, a);
  };
  const confirm = () => { if (!question || !ticked.length) { SFX.notAllowed(); return; } answer(multiAnswer(question, ticked)); };
  if (p.type === 'permission') items = [
    { text: t('windows.yes'), f: () => respond('si') },
    ...(p.canAlways ? [{ text: t(isChromeTool(p.tool) ? 'windows.chrome.allowSite' : 'windows.yesAndDonTAsk'), f: () => respond('always') }] : []),
    { text: t('windows.noAndILlTell'), danger: true, f: () => setReason('') },
  ];
  else if (p.type === 'trust') items = [
    { text: t('windows.yesLoadItThisTime'), f: () => respond('si') },
    { text: t('windows.yesAndDonTAsk2'), f: () => respond('always') },
    { text: t('windows.noWorkWithoutIt'), danger: true, f: () => respond('no') },
  ];
  else if (p.type === 'plan') items = [
    { text: t('windows.approveThePlan'), hint: t('windows.willAskPermissionToEdit'), f: () => respond('si') },
    { text: t('windows.approveAndLetItEdit'), f: () => respond('always') },
    { text: t('windows.keepPlanningILlTell'), danger: true, f: () => setReason('') },
  ];
  else if (question) items = [
    // las respuestas de una pregunta pueden ser largas o llevar enlaces: enteras, en varias líneas (clase «larga»)
    ...question.options.map((o, j) => ({
      text: multi ? <><span className="tick">{ticked.includes(j) ? '[x]' : '[ ]'}</span> {o.label}</> : o.label,
      hint: o.description ? <span dangerouslySetInnerHTML={{ __html: markdownLine(o.description, folderOf(s)) }} /> : undefined, kind: 'long',
      f: multi ? () => setTicked(l => (l.includes(j) ? l.filter(x => x !== j) : [...l, j])) : () => answer(o.label, previewAnnotation(question, o.label)),
    })),
    ...(multi ? [{ text: t('windows.question.confirm'), hint: ticked.length ? t('windows.question.ticked', { n: ticked.length }) : t('windows.question.tickFirst'), f: confirm }] : []),
    { text: multi ? t('windows.question.somethingElseToo') : t('windows.somethingElse'), f: () => setReason('') },
    { text: t('windows.skipTheQuestion'), danger: true, f: () => respond('no', t('prompt.userPreferredNotToAnswer')) },
  ];
  // una petición que aparece mientras se escribe no se contesta con las teclas que venían detrás (Espacio, Enter, E,
  // W/S): el menú solo atiende al teclado tras una pausa sin teclear; cada tecla antes de eso se traga y alarga la espera
  const armed = useRef(Date.now() + ARMED_MS);
  useEffect(() => { armed.current = Date.now() + ARMED_MS; }, [p.id, qi]);
  // aquí ← no es «atrás» (la petición sigue esperando): Esc vuelve al refugio y la deja pendiente
  // multi-select: Space or a click ticks an option, Enter on an option sends what is ticked
  const at = useRef(0);
  const [i, setI] = useMenuBase(items.length, k => items[k]?.f(), e => {
    if (e.code === 'Escape') return undefined;
    if (reason !== null) return false;
    if (Date.now() < armed.current) { armed.current = Date.now() + ARMED_MS; return true; }
    if (multi && e.code === 'Enter' && at.current < (question?.options.length ?? 0)) { confirm(); return true; }
  }, exit);
  at.current = i;
  useEffect(() => setI(0), [qi]);   // each question starts on its first option
  const preview = !multi ? question?.options[i]?.preview : undefined;
  return (
    <div className={'request ' + p.type}>
      <div className="request-title">{p.ofHelper ? t('windows.aHelperNameAsks', { name: p.ofHelper }) : ''}{question ? null : p.title}</div>
      {/* la pregunta es prosa de Claude: en markdown (enlaces que se abren, listas), con su propio scroll si es muy larga */}
      {question && <div className="request-question" dangerouslySetInnerHTML={{ __html: markdown(question.question, folderOf(s)) }} />}
      {/* lo que pide una herramienta, siempre en texto plano (plainText.tsx); el plan, que es prosa, en markdown */}
      {(p.type === 'permission' || p.type === 'trust') && (p.input?.length || p.reason) ? <RequestView blocks={p.input ?? []} reason={p.reason} /> : null}
      {p.type === 'plan' && p.detail && <div className="request-detail" dangerouslySetInnerHTML={{ __html: markdown(p.detail, folderOf(s)) }} />}
      {reason === null ? <Options items={items} i={i} setI={setI} onChoose={k => items[k]?.f()} /> : (
        <>{multi && question && ticked.length > 0 && <div className="request-ticked">{t('windows.question.withTicked', { labels: multiAnswer(question, ticked) })}</div>}
        <div className="line-entry active">
          <span className="prompt-sim">&gt;</span>
          <textarea ref={box} autoFocus rows={2} value={reason} placeholder={p.type === 'question' ? t('windows.yourAnswer') : t('windows.tellItWhyOrEnter')} onChange={e => setReason(e.target.value)}
            onPaste={paste.onPaste}
            onKeyDown={e => {
              e.stopPropagation();
              if (paste.key(e)) return;
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                const text = withFiles(reason);
                if (text === null) { SFX.notAllowed(); return; }
                if (p.type === 'question' && question) {
                  const all = multi ? multiAnswer(question, ticked, text) : text;
                  if (multi && !all) { SFX.notAllowed(); return; }
                  answer(all);
                } else respond('no', text);
              }
              if (e.key === 'Escape') { e.preventDefault(); setReason(null); }
            }} />
        </div></>
      )}
      {/* the focused option's preview (a mockup or code, in markdown), read-only like the log */}
      {reason === null && preview && <div className="request-preview" dangerouslySetInnerHTML={{ __html: markdown(preview, folderOf(s)) }} />}
      {reason !== null && <AttachmentsTray list={files} remove={id => setFiles(l => l.filter(a => a.id !== id))} insert={a => { setFiles(l => l.filter(x => x.id !== a.id)); paste.insert(a.text!); }} />}
    </div>
  );
}
