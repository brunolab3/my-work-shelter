// Claude in Chrome per conversation (shared/chrome.ts): the notice when Chrome is on but the extension didn't answer, with
// its install or reconnect page. Its switch lives in the capabilities menu (CapsPicker in composer.tsx)
import type { SessionSummary } from '@shared/protocol';
import { t } from '@shared/language';
import { openLink } from '../Browsers';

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
