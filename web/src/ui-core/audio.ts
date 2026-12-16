// The sounds the UI makes, without loading the audio engine: the game plugs its own in at startup (main.tsx); without
// it (a page with no game around) the UI is silent and the audio settings keep their defaults.

export interface SettingsAudio { master: number; ambiente: number; musica: number; sfx: number; ui: number; voces: number; teclado: number; silence: boolean }
export const SETTINGS_DEF: SettingsAudio = { master: 0.8, ambiente: 0.7, musica: 0.6, sfx: 0.85, ui: 0.7, voces: 0.7, teclado: 0.6, silence: false };

const SFX_NAMES = ['click', 'tick', 'open', 'close', 'toggle', 'lowNotice', 'noticeMedia', 'highNotice', 'success', 'shortSuccess', 'error', 'notAllowed', 'coins', 'clank', 'powerOff', 'prize', 'harvest'] as const;
export type SfxName = typeof SFX_NAMES[number];

export interface Radio { pin(signal: number): void; stop(): void }
export interface UiAudio {
  sfx: Record<SfxName, () => unknown>;
  readonly settings: SettingsAudio;
  save(a: Partial<SettingsAudio>): void;
  radio(): Radio | null;
  dimAmbient(on: boolean): void;
  /** a physical key the Overseer pressed (keydown): the mechanical keyboard's sound */
  physicsKey(e: KeyboardEvent): void;
}

let plugged: UiAudio | null = null;
export function plugAudio(a: UiAudio) { plugged = a; }

export const SFX = Object.fromEntries(SFX_NAMES.map(n => [n, () => { plugged?.sfx[n](); }])) as Record<SfxName, () => void>;
export const sound = {
  get settings(): SettingsAudio { return plugged?.settings ?? SETTINGS_DEF; },
  save(a: Partial<SettingsAudio>) { plugged?.save(a); },
  radio(): Radio | null { return plugged?.radio() ?? null; },
  dimAmbient(on: boolean) { plugged?.dimAmbient(on); },
};
export function physicsKey(e: KeyboardEvent) { plugged?.physicsKey(e); }
