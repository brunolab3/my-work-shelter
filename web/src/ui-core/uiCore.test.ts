import { describe, it, expect, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SFX, sound, physicsKey, plugAudio, SETTINGS_DEF, type UiAudio } from './audio';
import { thumbnail, studio, plugPortraits } from './portraits';

const UI = join(__dirname, '..', 'ui');
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []);

describe('UI without the 3D engine', () => {
  it('nothing in web/src/ui/ imports the engine, the audio or the world', () => {
    const offenders = files(UI).filter(f => /from '(\.\.\/)+(engine|audio|world)\//.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('unplugged, the UI is silent and has no portraits or preview', async () => {
    expect(() => { SFX.click(); sound.dimAmbient(true); sound.save({ master: 0 }); physicsKey(new Event('keydown') as KeyboardEvent); }).not.toThrow();
    expect(sound.settings).toEqual(SETTINGS_DEF);
    expect(sound.radio()).toBeNull();
    expect(await thumbnail({} as any, 'torso')).toBeNull();
    expect(studio({} as HTMLCanvasElement, 10, 10)).toBeNull();
  });

  it('plugged, every call reaches the game', async () => {
    const settings = { ...SETTINGS_DEF, master: 0.3 };
    const game = { sfx: { click: vi.fn(), error: vi.fn() }, settings, save: vi.fn(), radio: vi.fn(() => null), dimAmbient: vi.fn(), physicsKey: vi.fn() };
    plugAudio(game as unknown as UiAudio);
    SFX.click(); SFX.error(); sound.save({ ui: 0.1 }); sound.dimAmbient(true);
    expect(game.sfx.click).toHaveBeenCalledOnce();
    expect(game.sfx.error).toHaveBeenCalledOnce();
    expect(game.save).toHaveBeenCalledWith({ ui: 0.1 });
    expect(game.dimAmbient).toHaveBeenCalledWith(true);
    expect(sound.settings).toBe(settings);
    plugPortraits({ thumbnail: async () => 'data:bust', studio: () => ({ rotation: 7 } as any) });
    expect(await thumbnail({} as any, 'body')).toBe('data:bust');
    expect(studio({} as HTMLCanvasElement, 10, 10)?.rotation).toBe(7);
  });
});
