// A page window's «💬 open conversation»: the conversation of a local page, by its file (pageConversation.ts)
import { describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SessionSummary } from '@shared/protocol';
import type { ReviewConversation } from '@shared/reviews';
import { pageConversation, type CtxPageConversation } from './pageConversation.ts';

function setup(o: { sessions?: Partial<SessionSummary>[]; review?: (x: { file?: string; url?: string }) => ReviewConversation } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'page-conv-'));
  const compares = path.join(dir, 'history.jsonl');
  const asked: { file?: string; url?: string }[] = [];
  const ctx: CtxPageConversation = {
    review: async x => { asked.push(x); return o.review?.(x) ?? {}; },
    sessions: () => (o.sessions ?? []) as SessionSummary[],
    history: async folder => folder === '/r/web' ? [{ claudeId: 'c-old', title: 'Old', modified: 5, cwd: '/r/web' }] : [],
    dwellerOf: folder => folder.startsWith('/r/web') ? 'h-web' : undefined,
    compares,
  };
  const page = (name: string) => path.join(dir, name);
  const record = (r: object) => writeFileSync(compares, JSON.stringify(r) + '\n', { flag: 'a' });
  return { ctx, page, record, asked, dir };
}

describe('pageConversation', () => {
  it('a compare page: the conversation that made it, open or to resume with its history in its room\'s dweller', async () => {
    const s = setup();
    s.record({ claudeId: 'c-old', ts: 1, file: s.page('web.html'), branch: 'b', head: 'h1', worktree: '/r/web' });
    expect(await pageConversation(s.page('web.html'), s.ctx)).toEqual({ folder: '/r/web', resume: { claudeId: 'c-old', title: 'Old', modified: 5, cwd: '/r/web' }, dwellerId: 'h-web' });
    // made again by another conversation, now open: that one
    s.record({ claudeId: 'c-new', ts: 2, file: s.page('web.html'), branch: 'b', head: 'h2', worktree: '/r/web' });
    const open = setup({ sessions: [{ id: 's9', claudeId: 'c-new', state: 'idle', cwd: '/r/web' }] });
    expect(await pageConversation(s.page('web.html'), { ...open.ctx, compares: s.ctx.compares })).toEqual({ folder: '/r/web', sessionId: 's9' });
    // not in its folder's history (a closed one): resumed by its id there
    expect(await pageConversation(s.page('web.html'), s.ctx)).toEqual({ folder: '/r/web', resume: { claudeId: 'c-new', title: 'b', modified: 2, cwd: '/r/web' }, dwellerId: 'h-web' });
  });

  it('a review page: its review\'s conversation', async () => {
    const s = setup({ review: x => x.file?.endsWith('review-web-3.html') ? { folder: '/rev/web-3', sessionId: 's3' } : {} as ReviewConversation });
    expect(await pageConversation(s.page('review-web-3.html'), s.ctx)).toEqual({ folder: '/rev/web-3', sessionId: 's3' });
  });

  it('a PR\'s compare page no conversation made itself: its review\'s, by the PR in its sidecar', async () => {
    const url = 'https://github.com/acme/web/pull/4';
    const s = setup({ review: x => x.url === url ? { folder: '/rev/web-4', sessionId: 's4' } : {} as ReviewConversation });
    writeFileSync(s.page('pr-web-4.json'), JSON.stringify({ ts: 1, parts: [], pr: { repo: 'acme/web', number: 4, url, title: 'x', author: 'ana' } }));
    expect(await pageConversation(s.page('pr-web-4.html'), s.ctx)).toEqual({ folder: '/rev/web-4', sessionId: 's4' });
    expect(s.asked.at(-1)).toEqual({ url });
  });

  it('an unknown file: none', async () => {
    const s = setup();
    expect(await pageConversation(s.page('plan.md'), s.ctx)).toEqual({});
    expect(await pageConversation('', s.ctx)).toEqual({});
  });
});
