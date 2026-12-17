// The shelter's global keys (Tab, Q, N, C…), defined once in Panels.tsx and run from its keyboard listener and from
// the top bar's counters (Hud.tsx), so a click does exactly what its key does
type Shortcuts = (code: string) => (() => void) | undefined;
let source: Shortcuts = () => undefined;

export const provideGlobalKeys = (f: Shortcuts) => { source = f; };
/** Runs the global key with this code (KeyboardEvent.code); false when it has none */
export function runGlobalKey(code: string) {
  const f = source(code); if (!f) return false;
  f(); return true;
}
/** The badge shown for a key code: «Tab», «Q»… */
export const keyLabel = (code: string) => code.replace(/^Key/, '');
