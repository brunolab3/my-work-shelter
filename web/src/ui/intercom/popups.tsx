// The intercom's popups (its pages, the task's PRs, the scheduled ones, whom to talk to, the capabilities menu, ⏰ Schedule):
// one open at a time per intercom (opening one closes the other), each drawn over the intercom (or the frame given with
// [data-intercom-frame], the plain client's conversation) at the button that opened it, as big as its rows (scrolling
// past the room on its side of it) and never past the intercom's bounds. Esc closes it first, before the intercom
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

/** Places the open panel (`ref`) over the intercom at its button and closes it with Esc. Fitted again when the intercom,
 *  the window (maximizing too) or its rows change */
export function usePopupPanel<T extends HTMLElement>(open: boolean, close: () => void) {
  const ref = useRef<T>(null);
  const closing = useRef(close); closing.current = close;
  useLayoutEffect(() => {
    const el = ref.current, frame = el?.closest(FRAME) as HTMLElement | null;
    if (!open || !el || !frame) return;
    const fit = () => placeAtButton(el, frame);
    fit();
    const sizes = new ResizeObserver(fit);
    sizes.observe(frame);
    const rows = new MutationObserver(fit);
    rows.observe(el, { childList: true, subtree: true, characterData: true });
    addEventListener('resize', fit);
    // Esc from the intercom (or nowhere in particular), not from the pre-flight or a meeting over it
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || (e.target as HTMLElement | null)?.closest?.('[data-own-keys]')) return;
      const at = document.activeElement;
      if (at && at !== document.body && at.closest(FRAME) !== frame) return;
      e.preventDefault(); e.stopPropagation(); closing.current();
    };
    addEventListener('keydown', esc, true);
    return () => { sizes.disconnect(); rows.disconnect(); removeEventListener('resize', fit); removeEventListener('keydown', esc, true); };
  }, [open]);
  return ref;
}

const GAP = 6;
function placeAtButton(el: HTMLElement, frame: HTMLElement) {
  // fixed, measured from where its containing block starts (the plain client's stage holds its own) and in CSS px of a
  // scaled ancestor
  Object.assign(el.style, { position: 'fixed', left: '0px', top: '0px', right: 'auto', bottom: 'auto', width: 'max-content', height: 'auto', minWidth: '0' });
  const origin = el.getBoundingClientRect();
  const k = el.offsetWidth ? origin.width / el.offsetWidth : 1;
  const box = frame.getBoundingClientRect();
  const zone = { left: box.left + GAP, top: box.top + GAP, right: box.right - GAP, bottom: box.bottom - GAP };
  Object.assign(el.style, { maxWidth: `${(zone.right - zone.left) / k}px`, maxHeight: `${(zone.bottom - zone.top) / k}px` });
  // as big as its rows (texts shorten past the intercom's width)
  const { width: w, height: h } = el.getBoundingClientRect();
  const button = el.parentElement!.getBoundingClientRect();
  // under its button, or over it, or else on the side with more room, scrolling, so the button stays in sight; from its
  // left edge, or its right one in the intercom's right half
  const below = zone.bottom - button.bottom - 2, above = button.top - 2 - zone.top;
  const down = h <= below || (h > above && below >= above);
  if (h > (down ? below : above)) el.style.maxHeight = `${(down ? below : above) / k}px`;
  const top = down ? button.bottom + 2 : button.top - 2 - Math.min(h, above);
  const right = button.left + button.width / 2 > (box.left + box.right) / 2;
  const left = Math.max(zone.left, Math.min(right ? button.right - w : button.left, zone.right - w));
  Object.assign(el.style, { left: `${(left - origin.left) / k}px`, top: `${(top - origin.top) / k}px` });
}
