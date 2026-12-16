// The marks a dweller (its room's main copy) or a hologram (a worktree) carries in the shelter, and the plain client's
// sidebar on its rooms and tasks: ⏰ when its next scheduled message is due, ✉ n messages its conversations have not
// taken yet, ⚑ (or ⚑ n) conversations the Overseer marked as pending. Pure, so both clients show the same thing.
import type { InfoWorktree, SessionSummary } from './protocol.ts';
import { soonestByPlace, describeWhenShort, type ScheduledMessage } from './scheduled.ts';
import { queuedIn } from './messageQueue.ts';
import { flaggedIn, flagMark } from './flagged.ts';
import { t } from './language.ts';

/** ✉ n: messages these conversations have not taken yet (shared/messageQueue.ts) */
export function queuedMark(sessions: SessionSummary[]): string | undefined {
  const n = queuedIn(sessions);
  return n ? t('windows.queue.mark', { n }) : undefined;
}

/** A hologram's ✉ n, and ⏳ while a PR's AI review waits for the Overseer's notes (server/prAiReview.ts) */
export const copyQueuedMark = (sessions: SessionSummary[], w: Pick<InfoWorktree, 'review'>) =>
  [queuedMark(sessions), w.review?.waiting ? '⏳' : undefined].filter(Boolean).join(' ') || undefined;

/** ⚑ (or ⚑ n): those of them marked as pending (shared/flagged.ts); `ids` from flaggedIds(settings) */
export const flaggedMark = (sessions: SessionSummary[], ids: Set<string>) => flagMark(flaggedIn(sessions, ids));

/** The ⏰ of each room's main copy and worktree with a scheduled message pending, with when the next one is due,
 *  keyed `roomId|worktree` (`roomId|` for the main copy) */
export function scheduledMarks(list: ScheduledMessage[], worktreesOf: (roomId: string) => { path: string; branch?: string; main?: boolean }[], now = Date.now()): Map<string, string> {
  const m = new Map<string, string>();
  for (const [k, x] of soonestByPlace(list, worktreesOf)) m.set(k, t('world.scheduledMark', { when: describeWhenShort(x.when, now) }));
  return m;
}
export const placeKey = (roomId: string, worktree?: string) => `${roomId}|${worktree ?? ''}`;
