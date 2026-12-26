// Helper machines (server/helpers.ts): «Helpers» in the Esc menu (add one with its seat key, shown once; remove one; each
// machine's repos, usage and reserve for the Claude apps), the top bar's light (HelperLight, hidden with no helpers) and
// the «💻 Ideapad» mark on a conversation that runs on one (MachineMark). Split mode (server/seatSplit.ts): on a worker,
// its master and what waits there; on the master, an away helper's conversations; each with «Continue here».
import { useState } from 'react';
import { live, client, addNotice } from '../net/client';
import { juego } from './gameState';
import { Device, Keys, closePanel, useMenu } from './device';
import { SFX } from '../ui-core/audio';
import { t } from '@shared/language';
import { authorizedKeysLine, busiestWindow, helperLight, HELPER_PORT, type ElsewhereSession, type Machine, type WorkerStatus } from '@shared/helpers';
import type { SessionSummary } from '@shared/protocol';
import { formatMb } from '@shared/runningThings';

const RESERVES = [0, 5, 10, 15, 20, 25, 30, 40, 50];
const back = () => { if (juego.get().panelData?.since === 'menu') { SFX.close(); juego.set({ panel: 'menu', panelData: null }); } else closePanel(); };

export function HelpersPanel() {
  const s = live.use(x => x.helpers);
  const all = live.use(x => x.sessions);
  const [name, setName] = useState('');
  const [added, setAdded] = useState<{ id: string; psk: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // one row per machine (the master first): its reserve for the Claude apps
  const rows = s ? [{ id: '', name: t('helpers.thisMachine', { name: s.master }), reserve: s.masterReserve }, ...s.helpers.map(h => ({ id: h.id, name: h.name, reserve: h.reserve }))] : [];
  const reserve = (id: string, r: number) => client.send({ t: 'helperReserve', id, reserve: r });
  const step = (k: number, d: number) => { const f = rows[k]; if (!f) return; const i = Math.max(0, RESERVES.indexOf(f.reserve)); reserve(f.id, RESERVES[Math.max(0, Math.min(RESERVES.length - 1, i + d))]); SFX.tick(); };
  const [i, setI] = useMenu(rows.length, k => step(k, 1), e => {
    if (e.code === 'ArrowLeft' || e.code === 'KeyA') { step(i, -1); return true; }
    if (e.code === 'ArrowRight' || e.code === 'KeyD') { step(i, 1); return true; }
  }, back);
  const add = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try { const r = await client.ask<{ id: string; psk: string }>({ t: 'helperAdd', name: name.trim() }); setAdded({ ...r, name: name.trim() }); setName(''); SFX.success(); }
    catch (e) { addNotice('error', (e as Error).message); SFX.notAllowed(); }
    finally { setBusy(false); }
  };
  const remove = (id: string, n: string) => { if (window.confirm(t('helpers.removeConfirm', { name: n }))) { client.send({ t: 'helperRemove', id }); if (added?.id === id) setAdded(null); } };
  const config = added && JSON.stringify({ master: 'USER@MASTER-TAILSCALE-ADDRESS', seat: added.id, psk: added.psk, name: added.name, reposRoot: '~/repos', key: '~/.ssh/id_ed25519' }, null, 2);
  return (
    <Device label={t('helpers.title')} width={64} onClose={back}>
      {s?.worker && <WorkerSeat w={s.worker} />}
      <p className="dim">{t('helpers.intro')}</p>
      <p className="dim">{s?.listening ? t('helpers.listening', { port: s.port }) : t('helpers.notListening')}</p>
      {!s?.helpers.length ? <p className="dim">{t('helpers.none')}</p> : (
        <ul className="helpers-list">
          {s.helpers.map(h => {
            const use = busiestWindow(h.usage);
            return (
              <li key={h.id}>
                <span className={'pilot ' + (h.connected ? 'finished' : 'waiting')} /> <b>💻 {h.name}</b>{' '}
                <span className="dim">
                  {h.connected ? t('helpers.connected') : t('helpers.awayMark')} · {t('helpers.repos', { n: h.repos.length })} · {t('helpers.conversations', { n: h.conversations })}
                  {use !== undefined && <> · {t('helpers.usage', { pct: Math.round(use) })}</>}
                  {h.memory && <> · {t('helpers.memory', { free: formatMb(h.memory.free / 1048576) })}</>}
                </span>
                <span className="helper-actions"><button className="chip danger" onClick={() => remove(h.id, h.name)}>{t('helpers.remove')}</button></span>
                {h.repos.length > 0 && <div className="dim helper-repos">{h.repos.join(' · ')}</div>}
                {!h.connected && <Waiting list={Object.values(all).filter(x => x.machine?.id === h.id && x.state !== 'closed').map(toWaiting)} kind="helperContinue" />}
              </li>
            );
          })}
        </ul>
      )}
      {rows.length > 0 && <>
        <h3 title={t('helpers.reserveHint')}>{t('helpers.reserve')}</h3>
        <ul className="options-console rows-fit">
          {rows.map((f, k) => (
            <li key={f.id || 'master'} className={k === i ? 'active' : ''} onMouseEnter={() => setI(k)}>
              <span className="cursor">{k === i ? '▶' : ' '}</span><span className="txt">{f.name}</span>
              <span className="selector"><button onClick={() => step(k, -1)}>◀</button><b>{f.reserve} %</b><button onClick={() => step(k, 1)}>▶</button></span>
            </li>
          ))}
        </ul>
      </>}
      <h3>{t('helpers.add')}</h3>
      <label className="field-workshop"><span className="lbl">{t('helpers.name')}</span><input value={name} onChange={e => setName(e.target.value)} placeholder="Ideapad" onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} /></label>
      <div className="button-bar"><button className="button-workshop" disabled={busy || !name.trim()} onClick={add}>{t('helpers.add')}</button></div>
      {added && (
        <div className="helper-token">
          <p className="notice-console">{t('helpers.addDone')}</p>
          <p>{t('helpers.token')}</p>
          <pre className="selectable">{added.psk}</pre>
          <p>{t('helpers.env')}</p>
          <pre className="selectable">{`SHELTER_MODE=helper\n# DATOS/helper.json\n${config}`}</pre>
          <p>{t('helpers.authorizedKeys')}</p>
          <pre className="selectable">{authorizedKeysLine('ssh-ed25519 AAAA… (the helper\'s ~/.ssh/id_ed25519.pub)')}</pre>
          <p>{t('helpers.sshLine')}</p>
          <pre className="selectable">{`ssh -N -L ${HELPER_PORT}:127.0.0.1:${HELPER_PORT} -L 3778:127.0.0.1:3778 USER@MASTER-TAILSCALE-ADDRESS`}</pre>
        </div>
      )}
      <Keys><kbd>↑↓</kbd>{t('menu.select')} <kbd>←→</kbd>{t('menu.change')} <kbd>Esc</kbd>{t('menu.back')}</Keys>
    </Device>
  );
}

const toWaiting = (x: SessionSummary): ElsewhereSession => ({ id: x.id, title: x.title, state: x.state, updated: x.updated, last: x.lastText });
const clock = (ms?: number) => (ms ? new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—');

/** On a worker: its master, joined or split since when and why, and the master's conversations waiting there */
function WorkerSeat({ w }: { w: WorkerStatus }) {
  return (
    <div className="helper-seat">
      <p><b>{t('seats.workerOf', { name: w.master })}</b> <span className="dim">{w.connected ? t('seats.joinedNow', { name: w.master }) : t('seats.splitSince', { name: w.master, why: t(`seats.why.${w.reason ?? 'unreachable'}`), time: clock(w.since) })}</span></p>
      {!w.connected && <Waiting list={w.waiting} kind="seatContinue" />}
    </div>
  );
}

/** The other shelter's conversations waiting there, each with «Continue here» */
function Waiting({ list, kind }: { list: ElsewhereSession[]; kind: 'seatContinue' | 'helperContinue' }) {
  const [busy, setBusy] = useState('');
  if (!list.length) return <p className="dim">{t('seats.noneWaiting')}</p>;
  const go = async (id: string) => {
    setBusy(id);
    try { await client.ask<string>({ t: kind, id }); addNotice('info', t('seats.continued')); SFX.success(); }
    catch (e) { addNotice('error', (e as Error).message); SFX.notAllowed(); }
    finally { setBusy(''); }
  };
  return (
    <>
      <h4>{t('seats.waiting')}</h4>
      <ul className="helpers-waiting">
        {list.map(x => (
          <li key={x.id}>
            ☁ <b>{x.title || x.id.slice(0, 8)}</b> <span className="dim">{x.room ? `${x.room} · ` : ''}{x.worktree ? `${x.worktree} · ` : ''}{x.state} · {clock(x.updated)}</span>
            <span className="helper-actions"><button className="chip" disabled={!!busy} title={t('seats.continueHint')} onClick={() => go(x.id)}>{t('seats.continue')}</button></span>
          </li>
        ))}
      </ul>
    </>
  );
}

/** The top bar's light: hidden with no helpers; green with all connected, amber with some away. On a worker split from
 *  its master: «☁ master was closed», which opens the panel to continue its conversations here */
export function HelperLight() {
  const s = live.use(x => x.helpers);
  const w = s?.worker;
  if (w && !w.connected) {
    return (
      <button className="seg phosphor helper-light partial" title={t('seats.split', { name: w.master, why: t(`seats.why.${w.reason ?? 'unreachable'}`) })} onClick={() => juego.set({ panel: 'helpers', panelData: null })}>
        <span className="pilot waiting" /> <span className="txt">{t('seats.light', { name: w.master, why: t(`seats.why.${w.reason ?? 'unreachable'}`) })}</span>
      </button>
    );
  }
  const light = helperLight(s);
  if (!s || light === 'none') return null;
  const names = s.helpers.map(h => `${h.name}${h.connected ? '' : ' ✕'}${h.conversations ? ` (${h.conversations})` : ''}`).join(', ');
  return (
    <button className={'seg phosphor helper-light ' + light} title={t(`helpers.light.${light}`, { names })} onClick={() => juego.set({ panel: 'helpers', panelData: null })}>
      <span className={'pilot ' + (light === 'up' ? 'finished' : 'waiting')} /> <span className="txt">💻 {s.helpers.filter(h => h.connected).length}/{s.helpers.length}</span>
    </button>
  );
}

/** «💻 Ideapad»: the conversation runs on that helper (dimmed while it is away) */
export function MachineMark({ m }: { m?: Machine }) {
  if (!m) return null;
  return <span className={'mark-machine' + (m.away ? ' away' : '')} title={t(m.away ? 'helpers.markAway' : 'helpers.markTitle', { name: m.name })}>💻 {m.name}</span>;
}
