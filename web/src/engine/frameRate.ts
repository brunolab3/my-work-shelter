// How fast the engine paints, from the frame-rate setting (ui-core/frameRate.ts) and what is going on on screen.
import type { FrameRate } from '../ui-core/frameRate';

/** la cámara se ha movido (con margen: su suavizado se acerca al objetivo sin llegar nunca del todo) */
export function cameraMoved(a: ArrayLike<number>, b: ArrayLike<number>, margin = 1e-4): boolean {
  for (let i = 0; i < 16; i++) if (Math.abs(a[i] - b[i]) > margin) return true;
  return false;
}

/** fps a los que pintar: con una ventana maximizada encima, 10 en automático; si no, 60 moviéndose y 30 quieto */
export function targetFps(mode: FrameRate, s: { moving: boolean; covered: boolean }): number {
  if (mode === '60') return 60;
  if (mode === '30') return 30;
  if (s.covered) return 10;
  return s.moving ? 60 : 30;
}
