// Helper machines (server/helpers.ts): «Helpers» in the Esc menu (connect a worker: found on the network or by address,
// with the code to compare; let another shelter connect; remove one; each machine's repos, usage and reserve for the
// Claude apps), the blocking takeover dialog (TakeoverDialog), the top bar's light (HelperLight, hidden with no helpers) and
// the «💻 Ideapad» mark on a conversation that runs on one (MachineMark). Split mode (server/seatSplit.ts): on a worker,
// its master and what waits there; on the master, an away helper's conversations; each with «Continue here».
import { useEffect, useState } from 'react';
import { live, client, addNotice } from '../net/client';
import { juego } from './gameState';
import { Device, Keys, closePanel, useMenu } from './device';
import { SFX } from '../ui-core/audio';
import { t } from '@shared/language';
import { helperLight, windowsUse, PAIRING_PORT, type ElsewhereSession, type Machine, type RejoinReport, type WorkerStatus } from '@shared/helpers';
import type { SessionSummary } from '@shared/protocol';
import { authorizedKeysFile, authorizedKeysLine, windowsAdminKeysScript } from '@shared/authorizedKeys';
import { formatMb } from '@shared/runningThings';

const RESERVES = [0, 5, 10, 15, 20, 25, 30, 40, 50];
const back = () => { if (juego.get().panelData?.since === 'menu') { SFX.close(); juego.set({ panel: 'menu', panelData: null }); } else closePanel(); };

export function HelpersPanel() {
  const s = live.use(x => x.helpers);
  const all = live.use(x => x.sessions);
  const you = live.use(x => x.seatYou);
  const mine = windowsUse(live.use(x => x.planLimits));
  // one row per machine (the master first): its reserve for the Claude apps
  const rows = s ? [{ id: '', name: t('helpers.thisMachine', { name: s.master }), reserve: s.masterReserve }, ...s.helpers.map(h => ({ id: h.id, name: h.name, reserve: h.reserve }))] : [];
  const reserve = (id: string, r: number) => client.send({ t: 'helperReserve', id, reserve: r });
  const step = (k: number, d: number) => { const f = rows[k]; if (!f) return; const i = Math.max(0, RESERVES.indexOf(f.reserve)); reserve(f.id, RESERVES[Math.max(0, Math.min(RESERVES.length - 1, i + d))]); SFX.tick(); };
  const [i, setI] = useMenu(rows.length, k => step(k, 1), e => {
    if (e.code === 'ArrowLeft' || e.code === 'KeyA') { step(i, -1); return true; }
    if (e.code === 'ArrowRight' || e.code === 'KeyD') { step(i, 1); return true; }
  }, back);
  const remove = (id: string, n: string) => { if (window.confirm(t('helpers.removeConfirm', { name: n }))) client.send({ t: 'helperRemove', id }); };
  return (
    <Device label={t('helpers.title')} width={64} onClose={back}>
      {you && <p className="helper-seat"><b>{t('seats.thisScreen', { name: you.name, master: s?.master ?? '' })}</b> <button className="chip danger" onClick={leave}>{t('seats.leave')}</button></p>}
      {s?.worker && <WorkerSeat w={s.worker} />}
      <p className="dim">{t('helpers.intro')}</p>
      <p className="dim">{s?.listening ? t('helpers.listening', { port: s.port }) : t('helpers.notListening')}</p>
      {!!s?.helpers.length && <p className="dim">{t('helpers.thisMachine', { name: s.master })} · {t('helpers.usage', { five: pct(mine.fiveHour), week: pct(mine.week) })}</p>}
      {!s?.helpers.length ? <p className="dim">{t('helpers.none')}</p> : (
        <ul className="helpers-list">
          {s.helpers.map(h => {
            const use = windowsUse(h.usage);
            return (
              <li key={h.id}>
                <span className={'pilot ' + (h.connected ? 'finished' : 'waiting')} /> <b>💻 {h.name}</b>{' '}
                <span className="dim">
                  {h.connected ? t('helpers.connected') : t('helpers.awayMark')} · {t('helpers.repos', { n: h.repos.length })} · {t('helpers.conversations', { n: h.conversations })}
                  {(use.fiveHour !== undefined || use.week !== undefined) && <> · {t('helpers.usage', { five: pct(use.fiveHour), week: pct(use.week) })}</>}
                  {h.memory && <> · {t('helpers.memory', { free: formatMb(h.memory.free / 1048576) })}</>}
                  {!h.connected && h.reason && <> · {t(`seats.why.${h.reason}`)}</>}
                  {h.copiesOff && <> · {t('seats.copiesOffThere')}</>}
                </span>
                {h.platform === 'win32' && <div className="dim helper-repos notice-console">{t('seats.windowsWorker')}</div>}
                <SshAccess seat={h.id} port={s.port} />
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
      {!!s?.rejoins?.length && <LastRejoin r={s.rejoins[0]} />}
      {(!!s?.helpers.length || !!s?.worker) && <p className="dim" title={t('seats.copiesHint')}>
        {t('seats.copies')}: <button className={'chip' + (s.copies !== false ? ' on' : '')} data-testid="copies-on" onClick={() => client.send({ t: 'seatCopies', on: true })}>{t('seats.copiesOn')}</button>
        <button className={'chip' + (s.copies === false ? ' on' : '')} data-testid="copies-off" onClick={() => { if (window.confirm(t('seats.copiesOffConfirm'))) client.send({ t: 'seatCopies', on: false }); }}>{t('seats.copiesOff')}</button>
      </p>}
      {!you && !s?.worker && <Connect />}
      {!you && !s?.worker && !s?.helpers.length && <LetConnect until={s?.offer?.until} />}
      <Keys><kbd>↑↓</kbd>{t('menu.select')} <kbd>←→</kbd>{t('menu.change')} <kbd>Esc</kbd>{t('menu.back')}</Keys>
    </Device>
  );
}

const leave = () => { if (window.confirm(t('seats.leaveConfirm'))) client.send({ t: 'seatLeave' }); };

/** «Connect a worker»: shelters open on the local network, or an address (Tailscale, another network); while the other
 *  screen decides, the code to compare. Through SSH: the worker reaches this computer with a restricted key */
function Connect() {
  const [found, setFound] = useState<{ name: string; host: string; port: number }[] | null>(null);
  const [looking, setLooking] = useState(false);
  const [address, setAddress] = useState('');
  const [asking, setAsking] = useState('');
  const code = live.use(x => x.seatCode);
  const look = async () => {
    setLooking(true);
    try { setFound(await client.ask<{ name: string; host: string; port: number }[]>({ t: 'seatFind' })); } catch (e) { addNotice('error', (e as Error).message); }
    finally { setLooking(false); }
  };
  const connect = async (host: string, port?: number) => {
    setAsking(host); live.set({ seatCode: undefined });
    try { const r = await client.ask<{ name: string }>({ t: 'seatConnect', host, port }, 200_000); addNotice('info', t('seats.connected', { name: r.name })); SFX.success(); setAddress(''); }
    catch (e) { addNotice('error', (e as Error).message); SFX.notAllowed(); }
    finally { setAsking(''); live.set({ seatCode: undefined }); }
  };
  const [host, port] = address.trim().split(/:(?=\d+$)/);
  return (
    <>
      <h3>{t('seats.connectTitle')}</h3>
      <p className="dim">{t('seats.connectIntro')}</p>
      {asking ? (
        <p className="notice-console">{code?.host === asking ? t('seats.compare', { code: code.code }) : t('seats.asking', { host: asking })}</p>
      ) : <>
        <div className="button-bar"><button className="button-workshop" disabled={looking} onClick={look}>{looking ? t('seats.looking') : t('seats.look')}</button></div>
        {found && (found.length ? (
          <ul className="helpers-waiting">{found.map(f => <li key={f.host + f.port}>💻 <b>{f.name}</b> <span className="dim">{f.host}</span><span className="helper-actions"><button className="chip" onClick={() => connect(f.host, f.port)}>{t('seats.connect')}</button></span></li>)}</ul>
        ) : <p className="dim">{t('seats.noneFound')}</p>)}
        <label className="field-workshop"><span className="lbl">{t('seats.address')}</span><input value={address} onChange={e => setAddress(e.target.value)} placeholder={`100.64.0.2:${PAIRING_PORT}`} onKeyDown={e => { if (e.key === 'Enter' && host) { e.preventDefault(); connect(host, port ? Number(port) : undefined); } }} /></label>
        <div className="button-bar"><button className="button-workshop" disabled={!host} onClick={() => connect(host, port ? Number(port) : undefined)}>{t('seats.connect')}</button></div>
      </>}
      <p className="dim">{t('seats.throughSsh')}: {t('seats.sshAccept')}</p>
    </>
  );
}

/** «Let another shelter connect»: off by default, on for 10 minutes */
function LetConnect({ until }: { until?: number }) {
  const [, tick] = useState(0);
  useEffect(() => { if (!until) return; const i = setInterval(() => tick(n => n + 1), 1000); return () => clearInterval(i); }, [until]);
  const left = until ? Math.max(0, Math.round((until - Date.now()) / 1000)) : 0;
  return (
    <>
      <h3>{t('seats.letTitle')}</h3>
      <p className="dim">{t('seats.letIntro')}</p>
      <div className="button-bar">
        <button className={'button-workshop' + (until ? ' active' : '')} onClick={() => client.send({ t: 'seatOpen', on: !until })}>{until ? t('seats.letOff', { time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` }) : t('seats.letOn')}</button>
      </div>
    </>
  );
}

/** A master asks to take this shelter over: the whole screen waits for the answer, with the code to compare */
export function TakeoverDialog() {
  const r = live.use(x => x.takeover);
  const [ssh, setSsh] = useState('');
  if (!r) return null;
  const answer = (accept: boolean) => { client.send({ t: 'takeoverAnswer', id: r.id, accept, ...accept && ssh.trim() ? { ssh: ssh.trim() } : {} }); live.set({ takeover: null }); };
  return (
    <div className="farewell interactive takeover">
      <div className="takeover-box">
        <p className="plate-farewell">{t('seats.takeoverTitle', { name: r.name })}</p>
        <p>{t('seats.takeoverFrom', { from: r.from })}</p>
        <p className="takeover-code">{r.code}</p>
        <p className="dim">{t('seats.takeoverCompare')}</p>
        <p className="dim">{t('seats.takeoverMeans', { name: r.name })}</p>
        <label className="field-workshop"><span className="lbl">{t('seats.sshTarget')}</span><input value={ssh} onChange={e => setSsh(e.target.value)} placeholder="user@100.64.0.1" /></label>
        <div className="button-bar">
          <button className="button-workshop" onClick={() => answer(true)}>{t('seats.accept')}</button>
          <button className="button-workshop danger" onClick={() => answer(false)}>{t('seats.refuse')}</button>
        </div>
      </div>
    </div>
  );
}

/** «Through SSH» on a worker's card: its public key pasted here gives the line for this computer's authorized_keys (only
 *  the seat link forwarded, no shell; shared/authorizedKeys.ts), and on a Windows master what to paste in an elevated
 *  PowerShell (the game, not elevated, can't write ProgramData\ssh) */
function SshAccess({ seat, port }: { seat: string; port: number }) {
  const windows = live.use(x => !!x.windows);
  const [key, setKey] = useState('');
  let line = '', error = '';
  if (key.trim()) try { line = authorizedKeysLine(windows ? 'win32' : 'darwin', { publicKey: key, ports: [port], seatId: seat }); } catch { error = t('seats.badKey'); }
  return (
    <details className="helper-repos">
      <summary className="dim">{t('seats.throughSsh')}</summary>
      <label className="field-workshop"><span className="lbl">{t('seats.publicKey')}</span><input value={key} onChange={e => setKey(e.target.value)} placeholder="ssh-ed25519 AAAA… (~/.ssh/id_ed25519.pub)" /></label>
      {error && <p className="notice-console">{error}</p>}
      {line && (windows ? <>
        <p className="dim">{t('seats.windowsAdminKeys', { file: authorizedKeysFile('win32', { home: '%USERPROFILE%', admin: true }) })}</p>
        <pre className="selectable">{windowsAdminKeysScript(line)}</pre>
        <p className="dim">{t('seats.windowsUserKeys', { file: authorizedKeysFile('win32', { home: '%USERPROFILE%' }) })}</p>
        <pre className="selectable">{line}</pre>
      </> : <>
        <p className="dim">{t('seats.macKeys', { file: authorizedKeysFile('darwin', { home: '~' }) })}</p>
        <pre className="selectable">{line}</pre>
      </>)}
    </details>
  );
}

const toWaiting = (x: SessionSummary): ElsewhereSession => ({ id: x.id, title: x.title, state: x.state, updated: x.updated, last: x.lastText });
const pct = (n?: number) => (n === undefined ? '—' : `${Math.round(n)} %`);
const clock = (ms?: number) => (ms ? new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—');

/** On a worker: its master, joined or split since when and why, and the master's conversations waiting there */
function WorkerSeat({ w }: { w: WorkerStatus }) {
  return (
    <div className="helper-seat">
      <p><b>{t('seats.workerOf', { name: w.master })}</b> <button className="chip danger" onClick={leave}>{t('seats.leave')}</button> <span className="dim">{w.connected ? t('seats.joinedNow', { name: w.master }) : t('seats.splitSince', { name: w.master, why: t(`seats.why.${w.reason ?? 'unreachable'}`), time: clock(w.since) })}</span></p>
      {!w.connected && w.backupAt && <p className="dim" data-testid="backup-at">{t('seats.backupAt', { time: clock(w.backupAt) })}</p>}
      {!w.connected && <Waiting list={w.waiting} kind="seatContinue" />}
    </div>
  );
}

/** What the last rejoin did, read-only: every change of the worker's applied or overridden by a newer one, nothing to
 *  decide (server/seatBackup.ts) */
function LastRejoin({ r }: { r: RejoinReport }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="helper-seat" data-testid="last-rejoin">
      <p><b>{t('seats.lastRejoin')}</b> <span className="dim">{t('seats.rejoined', { name: r.name, applied: r.applied.length, overridden: r.overridden.length, both: r.both })} · {clock(r.at)}</span>{' '}
        {(r.applied.length + r.overridden.length) > 0 && <button className="chip" onClick={() => setOpen(!open)}>{open ? '▾' : '▸'}</button>}</p>
      {open && <ul className="dim helper-repos">
        {r.applied.map((x, i) => <li key={'a' + i}>✓ {x.doc} › {x.path}</li>)}
        {r.overridden.map((x, i) => <li key={'o' + i}>{x.dropped ? t('seats.rejoinDropped', { what: `${x.doc} › ${x.path}` }) : t('seats.rejoinOverridden', { what: `${x.doc} › ${x.path}`, time: clock(x.by) })}</li>)}
      </ul>}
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
      <button className="seg phosphor helper-light partial" title={t('seats.split', { name: w.master, why: t(`seats.why.${w.reason ?? 'unreachable'}`) }) + (w.backupAt ? ' ' + t('seats.backupAt', { time: clock(w.backupAt) }) : '')} onClick={() => juego.set({ panel: 'helpers', panelData: null })}>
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
