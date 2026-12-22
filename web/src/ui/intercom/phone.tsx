// Remote Control in place (server/sessions.ts phone()): the conversation stays in the game and is also followed and
// answered from the Claude app or claude.ai/code. The switch on the status line and the plain rail, with its page's link
import type { SessionSummary } from '@shared/protocol';
import { t } from '@shared/language';
import { client, addNotice } from '../../net/client';
import { openLink } from '../Browsers';
import { SFX } from '../../ui-core/audio';

export function togglePhone(s: SessionSummary, on = !s.phone) {
  SFX.toggle();
  client.ask({ t: 'phone', sessionId: s.id, on }).catch(e => { SFX.error(); addNotice('warning', (e as Error).message); });
}

export function PhoneSwitch({ s, className = 'console-x' }: { s: SessionSummary; className?: string }) {
  if (s.state === 'closed') return null;
  return (
    <>
      <button className={className + ' phone-switch' + (s.phone ? ' on' : '')} data-testid="phone-switch" aria-pressed={!!s.phone}
        title={t(s.phone ? 'windows.phone.onHint' : 'windows.phone.offHint')} onClick={() => togglePhone(s)}>
        {s.phone ? '◉' : '○'} 📱 {t('windows.phone.name')}
      </button>
      {s.phone && s.phoneUrl && <button className={className} data-testid="phone-url" title={s.phoneUrl} onClick={() => openLink(s.phoneUrl)}>↗ {t('windows.phone.open')}</button>}
    </>
  );
}
