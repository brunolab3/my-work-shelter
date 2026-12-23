// The intercom's popups (its pages, the task's PRs, the scheduled ones, whom to talk to, the capabilities menu, ⏰ Schedule):
// one open at a time per intercom (opening one closes the other) and each a side panel as tall as the intercom, beside it
// on the side with the most room; a maximized intercom or a frame given with [data-intercom-frame] (the plain client's
// conversation) holds it inside, over the conversation. Esc closes it first, before the intercom
import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Store } from '../store';

type Popups = Store<{ open: string | null }>;
const Scope = createContext<Popups | null>(null);
// with no scope given (a part shown on its own), they still take turns
const loose: Popups = new Store({ open: null as string | null });

/** One shared «open popup» per intercom: the game's window (Dialog.tsx) and the plain client's conversation give one each */
export function PopupScope({ children }: { children: ReactNode }) {
  const [popups] = useState<Popups>(() => new Store({ open: null as string | null }));
  return <Scope.Provider value={popups}>{children}</Scope.Provider>;
}

/** This popup's open state in its intercom's scope: opening it closes the one that was open */
export function usePopup(): [boolean, (x: boolean | ((open: boolean) => boolean)) => void] {
  const id = useId();
  const popups = useContext(Scope) ?? loose;
  const open = popups.use(e => e.open === id);
  useEffect(() => () => { if (popups.get().open === id) popups.set({ open: null }); }, [popups, id]);
  const set = (x: boolean | ((open: boolean) => boolean)) => {
    const now = popups.get().open === id;
    const next = typeof x === 'function' ? x(now) : x;
    if (next !== now) popups.set({ open: next ? id : null });
  };
  return [open, set];
}

const FRAME = '.console, [data-intercom-frame]';
/** Panels that handle their own Esc (a step back inside them first) carry it on their element */
export const OWN_KEYS = { 'data-own-keys': '' };

/** Places the open panel (`ref`) beside the intercom and closes it with Esc. Fitted again when the intercom or the window
 *  resizes (maximizing too) */
export function useSidePanel<T extends HTMLElement>(open: boolean, close: () => void) {
  const ref = useRef<T>(null);
  const closing = useRef(close); closing.current = close;
  useLayoutEffect(() => {
    const el = ref.current, frame = el?.closest(FRAME) as HTMLElement | null;
    if (!open || !el || !frame) return;
    const fit = () => placeBeside(el, frame);
    fit();
    const sizes = new ResizeObserver(fit);
    sizes.observe(frame);
    addEventListener('resize', fit);
    // Esc from the intercom (or nowhere in particular), not from the pre-flight or a meeting over it
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || (e.target as HTMLElement | null)?.closest?.('[data-own-keys]')) return;
      const at = document.activeElement;
      if (at && at !== document.body && at.closest(FRAME) !== frame) return;
      e.preventDefault(); e.stopPropagation(); closing.current();
    };
    addEventListener('keydown', esc, true);
    return () => { sizes.disconnect(); removeEventListener('resize', fit); removeEventListener('keydown', esc, true); };
  }, [open]);
  return ref;
}

/** A comfortable width, in the panel's own em, and the least it is worth opening outside with */
const WIDE = 44, NARROW = 24, GAP = 8;
function placeBeside(el: HTMLElement, frame: HTMLElement) {
  // fixed, measured from where its containing block starts (the plain client's stage holds its own) and in CSS px of a
  // scaled ancestor
  Object.assign(el.style, { position: 'fixed', left: '0px', top: '0px', right: 'auto', bottom: 'auto', maxHeight: 'none', maxWidth: 'none', minWidth: '0' });
  const origin = el.getBoundingClientRect();
  const k = el.offsetWidth ? origin.width / el.offsetWidth : 1;
  const em = parseFloat(getComputedStyle(el).fontSize) * k;
  const wide = WIDE * em, narrow = NARROW * em;
  const put = (left: number, top: number, width: number, height: number) => Object.assign(el.style, {
    left: `${(left - origin.left) / k}px`, top: `${(top - origin.top) / k}px`, width: `${width / k}px`, height: `${height / k}px`,
  });
  const box = frame.getBoundingClientRect();
  const inside = frame.matches('[data-intercom-frame], .maximized');
  if (!inside) {
    const left = box.left - 2 * GAP, right = innerWidth - box.right - 2 * GAP;
    const room = Math.max(left, right);
    if (room >= narrow) {
      const w = Math.min(wide, room);
      put(right >= left ? box.right + GAP : box.left - GAP - w, box.top, w, box.height);
      return;
    }
  }
  // inside: over the conversation (beside the side column: the portrait and actions, or the plain rail), as tall as the
  // body, at the end away from its own button, which stays in sight
  const zone = (frame.querySelector('.console-body') ?? frame).getBoundingClientRect();
  const side = frame.querySelector('.console-side, .plain-rail')?.getBoundingClientRect();
  const free = !side ? { left: zone.left, right: zone.right } : side.left - zone.left > zone.right - side.right ? { left: zone.left, right: side.left } : { left: side.right, right: zone.right };
  const w = Math.min(wide, free.right - free.left - 2 * GAP);
  const button = el.parentElement!.getBoundingClientRect(), mid = button.left + button.width / 2;
  put(mid > (free.left + free.right) / 2 ? free.left + GAP : free.right - GAP - w, zone.top + GAP, w, zone.height - 2 * GAP);
}
