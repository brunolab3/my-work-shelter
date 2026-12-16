// The game's frame-rate setting (Esc menu). Painting the shelter costs the same at low or high resolution (about 650
// draw calls per frame): what spends CPU is how many frames get painted. On auto, 60 fps while something moves by your
// hand (the Overseer walks, the camera moves, mouse or keys over the shelter), 30 when only watching (dwellers look just
// as smooth) and 10 with a maximized window on top. Stored in this browser; the engine reads it (engine/frameRate.ts).

export type FrameRate = 'auto' | '60' | '30';
export const FRAME_RATES: FrameRate[] = ['auto', '60', '30'];
const KEY = 'shelter.frameRate';

let current: FrameRate = (() => {
  try { const v = localStorage.getItem(KEY); if (FRAME_RATES.includes(v as FrameRate)) return v as FrameRate; } catch {}
  return 'auto';
})();
export function frameRate(): FrameRate { return current; }
export function setFrameRate(v: FrameRate) { current = v; try { localStorage.setItem(KEY, v); } catch {} }
