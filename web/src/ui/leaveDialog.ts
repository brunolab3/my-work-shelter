import { t } from '@shared/language';
import type { SessionSummary } from '@shared/protocol';

// at most this many conversations in progress are named in the Main Hatch's notice
export const LISTED = 3;

/** What closing the game stops, for the Main Hatch (Exit in Panels.tsx): the conversations still open split into those in progress
 *  (working, starting, waiting for the Overseer or with background tasks) and those ready, which only close and resume later */
export function leaveDialog(sessions: SessionSummary[]): { open: number; busy: number; notice?: string; listed: string[]; leave: string; elsewhere?: string } {
  // those on a helper machine go on there whatever this one does (closeAll and cutTurns leave them): only said
  const away = sessions.filter(s => s.state !== 'closed' && s.machine).length;
  const elsewhere = away ? (away === 1 ? t('menu.onHelperOne') : t('menu.onHelperN', { n: away })) : undefined;
  const r = leaveLocal(sessions.filter(s => !s.machine));
  return elsewhere ? { ...r, elsewhere } : r;
}

function leaveLocal(sessions: SessionSummary[]): { open: number; busy: number; notice?: string; listed: string[]; leave: string } {
  const open = sessions.filter(s => s.state !== 'closed');
  const inProgress = open.filter(s => ['starting', 'working', 'waiting'].includes(s.state) || (s.background ?? 0) > 0);
  const busy = inProgress.length, ready = open.length - busy;
  if (!open.length) return { open: 0, busy: 0, listed: [], leave: t('menu.leaveTheShelter') };
  if (!busy) return {
    open: open.length, busy, listed: [],
    notice: open.length === 1 ? t('menu.allReadyOne') : t('menu.allReadyN', { n: open.length }),
    leave: open.length === 1 ? t('menu.leaveCloseOne') : t('menu.leaveCloseN', { n: open.length }),
  };
  const listed = inProgress.slice(0, LISTED).map(s => s.title || t('windows.conversation'));
  if (busy > LISTED) listed.push(t('menu.andNMore', { n: busy - LISTED }));
  const rest = ready === 0 ? '' : ' ' + (ready === 1 ? t('menu.otherReadyOne') : t('menu.otherReadyN', { n: ready }));
  return {
    open: open.length, busy, listed,
    notice: (busy === 1 ? t('menu.inProgressOne') : t('menu.inProgressN', { n: busy })) + rest,
    leave: busy === 1 ? t('menu.leaveAndStopTheOneInProgress') : t('menu.leaveAndStopTheNInProgress', { n: busy }),
  };
}
