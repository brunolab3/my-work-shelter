// A relayed page's messages in pieces (server/seatRelay.ts), without a link: the frames one side writes are read by the other
import { describe, expect, it } from 'vitest';
import { EventEmitter } from 'node:events';
import { MAX_PIECES, PageRelay, Pieces, RelayWs, cliFrames } from './seatRelay.ts';
import type { Frame } from './linkFrames.ts';

class Page extends EventEmitter { got: string[] = []; closed?: number; send(d: string) { this.got.push(d); } close(code?: number) { this.closed = code; } }

describe('relayed messages', () => {
  it('a message of 2 M characters (past the old 64 pieces) arrives whole, both ways', () => {
    const big = 'ñ'.repeat(2_000_000), pieces = new Pieces();
    const frames = cliFrames('aaaaaaaaaaaa', big);
    expect(frames.length).toBeGreaterThan(64);
    let out: string | undefined;
    for (const f of frames) out = pieces.take(f) ?? out;
    expect(out).toBe(big);
  });

  it('past the cap, nothing is sent and the page hears it instead of waiting forever', () => {
    const huge = 'x'.repeat(16_000 * MAX_PIECES + 1);
    expect(cliFrames('aaaaaaaaaaaa', huge)).toEqual([]);
    // the master's answer too big: the page gets an error notice through the link
    const sent: Frame[] = [];
    new RelayWs('seat', 'aaaaaaaaaaaa', f => sent.push(...f)).send(huge);
    expect(sent).toHaveLength(1);
    expect(JSON.parse(String(sent[0].d))).toMatchObject({ t: 'notice', level: 'error' });
    // the page's message too big: nothing crosses, and the page gets the notice at once
    const out: Frame[] = [], page = new Page(), relay = new PageRelay(f => out.push(...f));
    relay.add(page as any);
    out.length = 0;
    page.emit('message', huge);
    expect(out).toEqual([]);
    expect(JSON.parse(page.got[0])).toMatchObject({ t: 'notice', level: 'error' });
  });
});
