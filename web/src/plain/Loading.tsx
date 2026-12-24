// The plain client's loading screen, the game's (ui/Bridge.tsx: Loading) without its 3D progress: over the whole page
// until the first full state (the server's welcome) arrives, and again while the link is down (after a short grace, so
// a blip doesn't flash it) or the server restarts, so stale or empty panels never pass for live ones. The page stays
// mounted under it: a draft in the composer survives a reconnection.
import { useEffect, useState } from 'react';
import { t } from '@shared/language';
import { client, live } from '../net/client';
import { Store } from '../ui/store';
import { loadPhase, type LoadPhase } from './model';

// synced: a welcome since the last (re)connection; once: one ever, in this page
const link = new Store({ synced: false, once: false });
client.listen(m => { if (m.t === 'welcome') link.set({ synced: true, once: true }); });
live.subscribe(() => { if (!live.get().connected && link.get().synced) link.set({ synced: false }); });

const GRACE_MS = 600, FADE_MS = 900;
const TEXT: Record<Exclude<LoadPhase, 'ready'>, string> = { connecting: 'plain.connecting', reading: 'plain.loading.reading', reconnecting: 'plain.loading.reconnecting', restarting: 'panels.restarting' };
const PROGRESS: Record<LoadPhase, number> = { connecting: 0.15, reconnecting: 0.15, restarting: 0.15, reading: 0.6, ready: 1 };

export function Loading() {
  const connected = live.use(e => e.connected), restarting = live.use(e => e.restarting), { synced, once } = link.use(e => e);
  const phase = loadPhase({ connected, restarting, synced, loadedOnce: once });
  const [shown, setShown] = useState(phase !== 'ready');
  // what it said last, to fade out with it
  const [said, setSaid] = useState<Exclude<LoadPhase, 'ready'>>('connecting');
  useEffect(() => {
    if (phase === 'ready') { const h = setTimeout(() => setShown(false), FADE_MS); return () => clearTimeout(h); }
    setSaid(phase);
    if (phase !== 'reconnecting') { setShown(true); return; }
    const h = setTimeout(() => setShown(true), GRACE_MS); return () => clearTimeout(h);
  }, [phase]);
  if (!shown) return null;
  return (
    <div className={'screen-loading plain-loading' + (phase === 'ready' ? ' out' : '')} data-testid="plain-loading" data-phase={phase} role="status">
      <div className="gear-loading" aria-hidden />
      <div className="title-loading">work-shelter</div>
      <div className="bar-loading"><span style={{ width: `${PROGRESS[phase] * 100}%` }} /></div>
      <div className="text-loading">{t(TEXT[said])}</div>
    </div>
  );
}
