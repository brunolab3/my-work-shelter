// The dwellers' figures the UI shows (the intercom's busts, the body shop's thumbnails and its turning preview), without
// loading the 3D studio: the game plugs its own in at startup (main.tsx); without it there are no portraits and no
// preview.
import type { Look, Slot, Region } from '@shared/appearance';

export type Focus = 'cara' | 'cabeza' | 'torso' | 'piernas' | 'body' | 'espalda';
export const FOCUS: Record<Slot | 'colores', Focus> = {
  cara: 'cara', cejas: 'cara', pelo: 'cabeza', barba: 'cara', cabeza: 'cabeza', sombrero: 'cabeza', gafas: 'cara',
  torso: 'torso', brazos: 'torso', piernas: 'piernas', espalda: 'espalda', complemento: 'body', colores: 'body',
};

/** the body shop's big preview: a figure on a canvas that turns and frames a part of the body */
export interface StudioView {
  rotation: number;
  p: { figure: { regions: Set<number>; fallback: Partial<Record<Region, string>> } | null } | null;
  set(look: Look): Promise<boolean>;
  frame(focus: Focus, immediate?: boolean): void;
  resize(width: number, height: number): void;
  update(dt: number): void;
  destroy(): void;
}

export interface Portraits {
  thumbnail(look: Look, focus: Focus, current?: () => boolean): Promise<string | null>;
  studio(canvas: HTMLCanvasElement, width: number, height: number): StudioView;
}

let plugged: Portraits | null = null;
export function plugPortraits(p: Portraits) { plugged = p; }

export function thumbnail(look: Look, focus: Focus, current?: () => boolean): Promise<string | null> {
  return plugged ? plugged.thumbnail(look, focus, current) : Promise.resolve(null);
}
/** null when no studio is plugged in */
export function studio(canvas: HTMLCanvasElement, width: number, height: number): StudioView | null {
  return plugged?.studio(canvas, width, height) ?? null;
}
