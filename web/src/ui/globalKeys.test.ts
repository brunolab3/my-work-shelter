import { describe, expect, it, vi } from 'vitest';
import { keyLabel, provideGlobalKeys, runGlobalKey } from './globalKeys';

describe('global keys', () => {
  it('runs the same function for a code, from the keyboard or a top bar counter', () => {
    const q = vi.fn();
    provideGlobalKeys(code => ({ KeyQ: q } as Record<string, () => void>)[code]);
    expect(runGlobalKey('KeyQ')).toBe(true);
    expect(q).toHaveBeenCalledTimes(1);
    expect(runGlobalKey('KeyZ')).toBe(false);
  });
  it('labels a code as its badge', () => {
    expect(['Tab', 'KeyQ', 'KeyN', 'KeyC'].map(keyLabel)).toEqual(['Tab', 'Q', 'N', 'C']);
  });
});
