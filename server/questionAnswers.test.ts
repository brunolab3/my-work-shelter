// An answered AskUserQuestion goes back to Claude Code as its own output format: `answers`, plus `annotations` (the
// chosen option's preview) only when there are some
import { describe, expect, it } from 'vitest';
import { Sessions } from './sessions.ts';

function pending() {
  const sess = new Sessions({ pathRoom: () => undefined }) as any;
  const r: any = { id: 'w1', roomId: 'room', cwd: '/tmp', state: 'waiting', unread: false, title: 'T', helpers: [], tools: 0, turns: 0 };
  const got: any[] = [];
  const x = { r, alive: true, pending: [{ pet: { id: 'p1', type: 'question' }, input: { questions: [] }, resolver: (v: any) => got.push(v) }], queue: [], entries: [] as any[], helpers: new Map(), background: new Set() };
  sess.s.set('w1', x);
  return { sess, got };
}

describe('AskUserQuestion answers', { timeout: 30_000 }, () => {
  it('carry the annotations next to the answers', () => {
    const { sess, got } = pending();
    sess.respond('w1', 'p1', 'si', undefined, { 'Which layout?': 'Grid' }, { 'Which layout?': { preview: '[ ][ ]' } });
    expect(got[0].updatedInput).toEqual({ questions: [], answers: { 'Which layout?': 'Grid' }, annotations: { 'Which layout?': { preview: '[ ][ ]' } } });
  });
  it('leave annotations out when there are none', () => {
    const { sess, got } = pending();
    sess.respond('w1', 'p1', 'si', undefined, { 'Which features?': 'Search, Export' }, {});
    expect(got[0].updatedInput).toEqual({ questions: [], answers: { 'Which features?': 'Search, Export' } });
  });
});
