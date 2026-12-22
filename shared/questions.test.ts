import { describe, expect, it } from 'vitest';
import { multiAnswer, previewAnnotation } from './questions.ts';
import type { Question } from './protocol.ts';

const multi: Question = { question: 'Which features?', multiSelect: true, options: [{ label: 'Search' }, { label: 'Export' }, { label: 'Dark mode' }] };
const single: Question = { question: 'Which layout?', options: [{ label: 'Grid', preview: '```\n[ ][ ]\n```' }, { label: 'List' }] };

describe('multiAnswer', () => {
  it('joins the ticked labels with ", " in the options order', () => {
    expect(multiAnswer(multi, [2, 0])).toBe('Search, Dark mode');
  });
  it('adds the own text last, trimmed, and leaves it out when empty', () => {
    expect(multiAnswer(multi, [1], '  Offline sync ')).toBe('Export, Offline sync');
    expect(multiAnswer(multi, [1], '   ')).toBe('Export');
    expect(multiAnswer(multi, [], 'Only this')).toBe('Only this');
  });
});

describe('previewAnnotation', () => {
  it("carries the chosen option's preview, keyed by the question", () => {
    expect(previewAnnotation(single, 'Grid')).toEqual({ 'Which layout?': { preview: '```\n[ ][ ]\n```' } });
  });
  it('is empty without a preview, for an own answer or on a multi-select question', () => {
    expect(previewAnnotation(single, 'List')).toEqual({});
    expect(previewAnnotation(single, 'Something typed')).toEqual({});
    expect(previewAnnotation({ ...multi, options: [{ label: 'Search', preview: 'x' }] }, 'Search')).toEqual({});
  });
});
