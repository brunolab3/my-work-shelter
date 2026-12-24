// The composer's pieces shared by a new job and a conversation: Esc twice, dropping files, scheduling and the capabilities menu.
import { useEffect, useRef, useState } from 'react';
import type { SessionSummary } from '@shared/protocol';
import { PERMISSION_MODES, MODELS, EFFORTS } from '@shared/protocol';
import { capRows, capsSummary, confirmsFirst, effortValue, modeChangeable, modelValue, modeRows, type CapRow } from '../modeMenu';
import { togglePhone } from './phone';
import { openLink } from '../Browsers';
import { t } from '@shared/language';
import { client, addNotice, live } from '../../net/client';
import { SFX } from '../../ui-core/audio';
import { usePopup, usePopupPanel, OWN_KEYS } from './popups';
import { AFTER_TURN, describeWhenShort, localInput, schedulePresets, type ScheduledMessage } from '@shared/scheduled';

// Esc con algo escrito no lo borra a la primera (como en Claude Code): avisa y, si se repite enseguida, lo hace
export function useEscDouble() {
  const [armed, setArmed] = useState(false);
  const ref = useRef(false); ref.current = armed;
  useEffect(() => { if (!armed) return; const t = setTimeout(() => setArmed(false), 1600); return () => clearTimeout(t); }, [armed]);
  return { armed, press: (hasText: boolean, action: () => void) => { if (!hasText || ref.current) { ref.current = false; setArmed(false); action(); } else { ref.current = true; setArmed(true); SFX.tick(); } } };
}

// soltar archivos en cualquier parte de la conversación los adjunta (y no deja que la ventana navegue al archivo)
export function useDrop(onDrop: (f: FileList) => void) {
  const [onTop, setAbove] = useState(false);
  const withFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
  return [onTop, {
    onDragOver: (e: React.DragEvent) => { if (!withFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; if (!onTop) setAbove(true); },
    onDragLeave: (e: React.DragEvent) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setAbove(false); },
    onDrop: (e: React.DragEvent) => { if (!withFiles(e)) return; e.preventDefault(); setAbove(false); onDrop(e.dataTransfer.files); },
  }] as const;
}

export const laterDone = (x: ScheduledMessage) => t(x.afterTurn ? 'windows.scheduleAfterTurnDone' : x.nextWindow ? 'windows.nextWindowDone' : 'windows.scheduleAtDone', { when: describeWhenShort(x.when) });

// ⏰ Schedule in the composer's help line: in an open conversation «When it finishes» first (AFTER_TURN: when its turn
// ends), then one-click presets (schedulePresets) or any date and time; `pick` sends the draft for then (action
// `programados.ventana` with `when`, checked on the server like schedule_message). It opens over the intercom at its button (popups.tsx)
// The composer's bottom line: only what it needs as buttons (schedule first, then the day's last window: both send it
// later); every shortcut is in the ⌨'s panel, shown on hover or keyboard focus (a native title barely shows in Electron).
// It wraps instead of clipping when the intercom is narrow.
// The conversation's settings, at the right of its status line: one chip that sums them up (capsSummary in ../modeMenu.ts,
// «Opus · high · auto · Chrome · 📱») and, on click or ⇧Tab in the composer, a menu over the intercom at the chip (popups.tsx) with its model, effort,
// permission mode and on/off capabilities (Claude in Chrome, its production reads, Remote Control). ↑↓ move between rows, ←→ change the model
// or effort, Space or Enter picks or toggles, Esc closes back to the composer. «No limits» asks first; a capability that
// can't change now stays in sight, dimmed, with why. A closed conversation only shows the chip. Claude Code may refuse a
// mode (bypassPermissions in a process not started with it): then a notice says so
export function CapsPicker({ s, open, setOpen }: { s: SessionSummary; open: boolean; setOpen: (x: boolean) => void }) {
  const [asking, setAsking] = useState(false);
  const production = live.use(e => !!e.state?.rooms?.find((r: any) => r.id === s.roomId)?.productionHosts?.length);
  const box = useRef<HTMLSpanElement>(null);
  const latest = useRef(s); latest.current = s;
  const name = (m?: string) => t(PERMISSION_MODES.find(x => x.value === m)?.text ?? m ?? '');
  const parts = capsSummary(s).map((x, k) => <span key={k} className={x.urgent ? 'urgent' : undefined}>{k ? ' · ' : ''}{x.raw ? x.text : t(x.text)}</span>);
  const close = (refocus = true) => { setOpen(false); setAsking(false); if (refocus) (box.current?.closest('.session')?.querySelector('.line-entry textarea') as HTMLTextAreaElement | null)?.focus(); };
  const list = usePopupPanel<HTMLUListElement>(open, close);
  useEffect(() => {
    if (!open) return;
    (box.current?.querySelector<HTMLButtonElement>('.caps-list li:first-child button.on') ?? box.current?.querySelector<HTMLButtonElement>('.caps-list button'))?.focus();
    const out = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) close(false); };
    document.addEventListener('mousedown', out);
    return () => document.removeEventListener('mousedown', out);
  }, [open]);
  useEffect(() => { if (asking) (box.current?.querySelector('.mode-confirm button') as HTMLButtonElement | null)?.focus(); }, [asking]);
  if (!modeChangeable(s)) return <span className="mode caps" title={t('windows.caps.closed')}>{parts}</span>;
  const fail = (e: unknown) => { SFX.error(); addNotice('warning', (e as Error).message); };
  const apply = (mode: string) => {
    close();
    if (mode === s.permissionMode) return;
    client.send({ t: 'permissionMode', sessionId: s.id, mode });
    SFX.toggle();
    setTimeout(() => { const now = latest.current; if (now.state !== 'closed' && now.permissionMode !== mode) addNotice('warning', t('windows.mode.refused', { mode: name(mode), current: name(now.permissionMode) })); }, 4000);
  };
  const pick = (mode: string) => { if (confirmsFirst(mode, s.permissionMode)) { setAsking(true); SFX.click(); } else apply(mode); };
  const set = (kind: 'model' | 'effort', value: string) => {
    if (value === (kind === 'model' ? modelValue(s.model) : effortValue(s.effort))) return;
    SFX.toggle(); client.ask({ t: kind, sessionId: s.id, value }).catch(fail);
  };
  const toggle = (c: CapRow) => {
    if (c.held) { SFX.notAllowed(); return; }
    if (c.key === 'phone') togglePhone(s);
    else if (c.key === 'production') { SFX.toggle(); client.ask({ t: 'productionReads', sessionId: s.id, on: !c.on }).catch(fail); }
    // a switch waiting for the turn is cancelled by asking for what it is now
    else { SFX.toggle(); client.ask({ t: 'chrome', sessionId: s.id, on: c.next !== undefined ? c.on : !c.on }).catch(fail); }
  };
  // ↑↓ between rows (to a row's marked value), ←→ along a model or effort row, applying it
  const keys = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); if (asking) setAsking(false); else close(); return; }
    const at = document.activeElement as HTMLButtonElement | null;
    const row = at?.closest('li');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const rows = [...(box.current?.querySelectorAll<HTMLLIElement>('.caps-list li:has(button)') ?? [])];
      const next = rows[(rows.indexOf(row as HTMLLIElement) + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length];
      (next?.querySelector<HTMLButtonElement>('button.on') ?? next?.querySelector('button'))?.focus();
    } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && row?.classList.contains('caps-values')) {
      e.preventDefault();
      const values = [...row.querySelectorAll('button')];
      const next = values[values.indexOf(at!) + (e.key === 'ArrowRight' ? 1 : -1)];
      if (next) { next.focus(); next.click(); }
    }
  };
  const values = (kind: 'model' | 'effort', list: { value: string; text: string }[], current: string) =>
    <li className="caps-values" data-testid={`caps-${kind}`}>
      <span className="caps-label dim">{t(`windows.caps.${kind}`)}</span>
      {list.map(v => <button key={v.value} className={'chip' + (v.value === current ? ' on' : '')} aria-pressed={v.value === current} onClick={() => set(kind, v.value)}>
        {v.value ? (v.text.startsWith('windows.') ? t(v.text) : v.text) : t('windows.caps.default')}</button>)}
    </li>;
  const caps = capRows(s, production);
  return (
    <span ref={box} className="mode mode-picker caps-picker">
      <button className="mode-current" data-testid="caps-chip" aria-haspopup="menu" aria-expanded={open} title={t('windows.caps.change')} onClick={() => { if (open) close(); else { setOpen(true); SFX.click(); } }}>{parts} ▾</button>
      {open && <ul ref={list} className="pages-list mode-list caps-list" {...OWN_KEYS} onKeyDown={keys}>
        {asking
          ? <li className="mode-confirm"><span className="urgent">{t('windows.mode.bypassConfirm')}</span>
              <button className="console-x" onClick={() => apply('bypassPermissions')}>{t('windows.mode.bypassYes')}</button>
              <button className="console-x" onClick={() => setAsking(false)}>{t('windows.mode.cancel')}</button></li>
          : <>
            {values('model', MODELS, modelValue(s.model))}
            {values('effort', EFFORTS, effortValue(s.effort))}
            <li className="caps-heading dim" aria-hidden>{t('windows.caps.permissions')}</li>
            {modeRows(s.permissionMode).map(r => <li key={r.value} className={'caps-mode' + (r.current ? ' on' : '')}>
              <button className="chip" onClick={() => pick(r.value)}><span className="mode-mark">{r.current ? '●' : '○'}</span> {t(r.text)} <span className="dim">{t(r.hint)}</span></button>
            </li>)}
            {caps.length > 0 && <li className="caps-heading dim" aria-hidden>{t('windows.caps.capabilities')}</li>}
            {caps.map(c => <li key={c.key} className={(c.on ? 'on' : '') + (c.held ? ' held' : '') + (c.next !== undefined ? ' next' : '')}>
              <button className="chip" data-testid={`${c.key}-switch`} role="switch" aria-checked={c.on} aria-disabled={!!c.held} onClick={() => toggle(c)}
                title={t(`windows.${c.key}.${c.on ? 'onHint' : 'offHint'}`)}>
                <span className="mode-mark">{c.next !== undefined ? '⏳' : c.on ? '◉' : '○'}</span> {c.key === 'phone' ? '📱 ' : c.key === 'production' ? '👁 ' : ''}{t(`windows.${c.key}.name`)}{' '}
                <span className="dim">{t(c.held ?? (c.next !== undefined ? (c.next ? 'windows.caps.chromeNextOn' : 'windows.caps.chromeNextOff') : `windows.caps.${c.key}Hint`))}</span>
              </button>
            </li>)}
            {s.phone && s.phoneUrl && <li><button className="chip" data-testid="phone-url" title={s.phoneUrl} onClick={() => { close(); openLink(s.phoneUrl); }}><span className="mode-mark">↗</span> {t('windows.phone.open')}</button></li>}
          </>}
      </ul>}
    </span>
  );
}

export function ComposerHelp({ send, shortcuts, sendLater, armed, afterTurn }: { send: string; shortcuts: string; sendLater: (when?: string) => void; armed: string | false; afterTurn?: boolean }) {
  return (
    <p className="help-console help-composer">
      <span><kbd>Enter</kbd> {send}</span>
      <ScheduleAt pick={sendLater} afterTurn={afterTurn} />
      <button className="console-x" onClick={() => sendLater()} title={`${t('windows.nextWindowHint')} (⌥ Enter)`}>⏳ {t('windows.nextWindow')}</button>
      {armed && <span className="urgent">{armed}</span>}
      <span className="shortcuts-composer" tabIndex={0} aria-label={shortcuts.replace(/[[\]]/g, '')}>⌨ {t('windows.shortcuts')}
        <span className="shortcuts-panel" aria-hidden>
          {shortcuts.split(/\n| · /).map((x, i) => <span key={i}>{x.split(/(\[[^\]]+\])/).map((p, j) => p.startsWith('[') ? <kbd key={j}>{p.slice(1, -1)}</kbd> : p)}</span>)}
        </span>
      </span>
    </p>
  );
}

function ScheduleAt({ pick, afterTurn }: { pick: (when: string) => void; afterTurn?: boolean }) {
  const [open, setOpen] = usePopup();
  const list = usePopupPanel<HTMLUListElement>(open, () => setOpen(false));
  const [when, setWhen] = useState('');
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const out = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', out);
    return () => document.removeEventListener('mousedown', out);
  }, [open]);
  const go = (w: string) => { if (!w) { SFX.notAllowed(); return; } setOpen(false); pick(w); };
  const now = Date.now();
  return (
    <span ref={box} className="schedule-time">
      <button className="console-x" title={t('windows.scheduleAtHint')} onClick={() => { setOpen(x => !x); setWhen(localInput(now + 3_600_000)); SFX.click(); }}>⏰ {t('windows.scheduleAt')}</button>
      {open && <ul ref={list} className="pages-list schedule-list" onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') setOpen(false); if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') go(when); }}>
        {afterTurn && <li><button className="chip" title={t('windows.scheduleAfterTurnHint')} onClick={() => go(AFTER_TURN)}>{t('windows.scheduleAfterTurn')}</button></li>}
        {schedulePresets(now).map(x => <li key={x.key}><button className="chip" onClick={() => go(localInput(x.when))}>{t(PRESET_TEXT[x.key])} <span className="dim">{describeWhenShort(x.when, now)}</span></button></li>)}
        <li><input type="datetime-local" value={when} min={localInput(now)} onChange={e => setWhen(e.target.value)} /> <button className="console-x" onClick={() => go(when)}>{t('windows.scheduleAtGo')}</button></li>
      </ul>}
    </span>
  );
}
const PRESET_TEXT = { in1h: 'windows.scheduleIn1h', in3h: 'windows.scheduleIn3h', tomorrow: 'windows.scheduleTomorrow', monday: 'windows.scheduleMonday' } as const;
