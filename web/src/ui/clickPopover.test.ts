import { describe, expect, it, vi } from 'vitest';
import { dismissOn, popoverAfter } from './clickPopover';

describe('a top-bar chip popover opened by click', () => {
  it('a click on the chip toggles it; one inside the popover leaves it as it is', () => {
    expect(popoverAfter(false, { type: 'click', inPopover: false })).toBe(true);
    expect(popoverAfter(true, { type: 'click', inPopover: false })).toBe(false);
    expect(popoverAfter(true, { type: 'click', inPopover: true })).toBe(true);
  });
  it('Enter or Space on the chip toggles it, Esc closes it, other keys and keys inside it do nothing', () => {
    expect(popoverAfter(false, { type: 'keydown', key: 'Enter', onChip: true })).toBe(true);
    expect(popoverAfter(true, { type: 'keydown', key: ' ', onChip: true })).toBe(false);
    expect(popoverAfter(true, { type: 'keydown', key: 'Enter', onChip: false })).toBe(true);
    expect(popoverAfter(true, { type: 'keydown', key: 'Escape', onChip: false })).toBe(false);
    expect(popoverAfter(false, { type: 'keydown', key: 'a', onChip: true })).toBe(false);
  });
  it('hovering or focusing alone opens nothing and closes nothing', () => {
    for (const type of ['hover', 'focus', 'blur'] as const) {
      expect(popoverAfter(false, { type })).toBe(false);
      expect(popoverAfter(true, { type })).toBe(true);
    }
  });
  it('while open, a pointerdown outside or Esc closes it; one inside does not; unsubscribed, nothing', () => {
    const doc = new EventTarget(), inEl = new EventTarget(), outEl = new EventTarget();
    const close = vi.fn();
    const stop = dismissOn(doc, t => t === inEl, close);
    const down = (target: EventTarget) => { const e = new Event('pointerdown'); Object.defineProperty(e, 'target', { value: target }); doc.dispatchEvent(e); };
    const key = (k: string) => doc.dispatchEvent(Object.assign(new Event('keydown'), { key: k }));
    down(inEl); key('a');
    expect(close).not.toHaveBeenCalled();
    down(outEl); key('Escape');
    expect(close.mock.calls).toEqual([[false], [true]]);
    stop(); down(outEl); key('Escape');
    expect(close).toHaveBeenCalledTimes(2);
  });
});
