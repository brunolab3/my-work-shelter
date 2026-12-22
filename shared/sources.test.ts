import { describe, it, expect } from 'vitest';
import { calendarProblems } from './sources.ts';

describe('calendarProblems', () => {
  it('lists the calendar sources in real mode that fail or lack setup, with their reason', () => {
    expect(calendarProblems({
      google: { mode: 'real', state: 'error', detail: 'no gws session' },
      calendario: { mode: 'real', state: 'not-configured', detail: 'Calendar is closed' },
    })).toEqual([{ source: 'google', detail: 'no gws session' }, { source: 'calendario', detail: 'Calendar is closed' }]);
  });
  it('leaves out connected, demo, off and non-calendar sources', () => {
    expect(calendarProblems({
      google: { mode: 'real', state: 'connected' },
      calendario: { mode: 'off', state: 'not-configured', detail: 'off' },
      github: { mode: 'real', state: 'error', detail: 'x' },
    })).toEqual([]);
    expect(calendarProblems({ google: { mode: 'demo', state: 'demo' } })).toEqual([]);
  });
});
