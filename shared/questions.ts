// AskUserQuestion's answers, in Claude Code's own format (sdk-tools.d.ts, AskUserQuestionOutput): `answers` maps each
// question's text to its answer, a multi-select answer being its labels comma-separated; `annotations` carries, per
// question, the preview of the option chosen (previews exist only on single-select questions)
import type { Question } from './protocol.ts';

export type Annotations = Record<string, { preview?: string; notes?: string }>;

/** A multi-select answer: the ticked labels in the options' order, then the Overseer's own text, joined with ", " */
export function multiAnswer(q: Question, ticked: Iterable<number>, other?: string) {
  const set = new Set(ticked);
  const labels = q.options.filter((_, j) => set.has(j)).map(o => o.label);
  const own = other?.trim();
  return [...labels, ...(own ? [own] : [])].join(', ');
}

/** The annotation of a single-select answer: the chosen option's preview, if it had one */
export function previewAnnotation(q: Question, label: string): Annotations {
  const preview = q.multiSelect ? undefined : q.options.find(o => o.label === label)?.preview;
  return preview ? { [q.question]: { preview } } : {};
}
