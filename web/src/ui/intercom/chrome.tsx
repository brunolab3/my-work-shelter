// Claude in Chrome per conversation (shared/chrome.ts): the switch on a conversation's status line and the plain rail,
// and the notice when Chrome is on but the extension didn't answer, with its install or reconnect page
import type { SessionSummary } from '@shared/protocol';
import { chromeSwitch } from '@shared/chrome';
import { t } from '@shared/language';
import { client, addNotice } from '../../net/client';
import { openLink } from '../Browsers';
import { SFX } from '../../ui-core/audio';

export function ChromeSwitch({ s, className = 'console-x' }: { s: SessionSummary; className?: string }) {
  const state = chromeSwitch(s);
  if (state === 'hidden') return null;
  const toggle = () => {
    if (state === 'busy') { SFX.notAllowed(); addNotice('warning', t('server.chrome.busy')); return; }
    SFX.toggle();
    client.ask({ t: 'chrome', sessionId: s.id, on: !s.chrome }).catch(e => { SFX.error(); addNotice('warning', (e as Error).message); });
  };
  return (
    <button className={className + ' chrome-switch' + (s.chrome ? ' on' : '')} data-testid="chrome-switch" aria-pressed={!!s.chrome}
      title={t(state === 'busy' ? 'server.chrome.busy' : s.chrome ? 'windows.chrome.onHint' : 'windows.chrome.offHint')} onClick={toggle}>
      {s.chrome ? '◉' : '○'} {t('windows.chrome.name')}
    </button>
  );
}

export function ChromeNotice({ s }: { s: SessionSummary }) {
  const off = s.chrome ? s.chromeOffline : undefined;
  if (!off) return null;
  return (
    <div className="ent system" data-testid="chrome-offline">
      ⚠ {t(`windows.chrome.${off.kind}`)}
      {off.url && <> <button className="console-x" onClick={() => openLink(off.url)}>{t(off.kind === 'install' ? 'windows.chrome.installLink' : 'windows.chrome.reconnectLink')}</button></>}
    </div>
  );
}
