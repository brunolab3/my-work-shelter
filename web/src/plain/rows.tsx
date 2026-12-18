// The sidebar's and the Board's row parts: the urgency light, a place's ⏰ ✉ ⚑, a task's PR rollup and tokens in short
import { t, language } from '@shared/language';
import type { Marks, PlainTask, Urgency } from './model';

export function Light({ urgency }: { urgency: Urgency }) {
  return <i className={`plain-light ${urgency}`} title={t(`plain.urgency.${urgency}`)} />;
}

// a hologram's or a dweller's ⏰ ✉ ⚑, as its tag in the shelter shows them
export function MarkTags({ m }: { m: Marks }) {
  return <>
    {m.scheduled && <span className="plain-mark scheduled" data-testid="plain-mark">{m.scheduled}</span>}
    {m.queued && <span className="plain-mark queued" data-testid="plain-mark">{m.queued}</span>}
    {m.flagged && <span className="plain-mark flagged" data-testid="plain-mark" title={t('windows.flag.markTitle')}>{m.flagged}</span>}
  </>;
}

// one state for the task's PRs, as the room's task board colors it (×n with more than one)
export function PRTag({ task }: { task: PlainTask }) {
  if (!task.pr) return null;
  const pr = t(`world.taskBoard.pr.${task.pr}`);
  return <span className={`plain-pr ${task.pr}`} data-testid="plain-pr">{task.prs > 1 ? `${pr} ×${task.prs}` : pr}</span>;
}

/** Tokens in short: «1.3M», «850K» */
export const shortTokens = (n: number) => new Intl.NumberFormat(language() === 'en' ? 'en-GB' : 'es-ES', { notation: 'compact', maximumSignificantDigits: 2 }).format(n);
