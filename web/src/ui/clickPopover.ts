// A top-bar chip whose popover opens and closes on click (the plan meter in Hud.tsx, RunningThings.tsx): a click or
// Enter/Space on the chip toggles it, a click outside both or Esc closes it; hovering or focusing opens nothing.
import { useEffect, useState, type KeyboardEvent, type MouseEvent, type RefObject } from 'react';

export type PopoverInput =
  | { type: 'click'; inPopover: boolean }
  | { type: 'keydown'; key: string; onChip: boolean }
  | { type: 'pointerdown'; inside: boolean }
  | { type: 'hover' | 'focus' | 'blur' };

/** Whether the popover is open after an event */
export function popoverAfter(open: boolean, e: PopoverInput): boolean {
  switch (e.type) {
    // clicks in the popover bubble to the chip through the portal: they don't toggle it
    case 'click': return e.inPopover ? open : !open;
    case 'keydown': return e.key === 'Escape' ? false : e.onChip && (e.key === 'Enter' || e.key === ' ') ? !open : open;
    case 'pointerdown': return e.inside && open;
    default: return open;
  }
}

/** While open: a pointerdown outside (`inside` false) or Esc anywhere calls `close`; returns the unsubscribe */
export function dismissOn(doc: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>, inside: (target: EventTarget | null) => boolean, close: (byKey: boolean) => void) {
  const down = (e: Event) => { if (!popoverAfter(true, { type: 'pointerdown', inside: inside(e.target) })) close(false); };
  const key = (e: Event) => { if ((e as globalThis.KeyboardEvent).key === 'Escape') { e.stopPropagation(); close(true); } };
  doc.addEventListener('pointerdown', down, { capture: true });
  doc.addEventListener('keydown', key, { capture: true });
  return () => { doc.removeEventListener('pointerdown', down, { capture: true }); doc.removeEventListener('keydown', key, { capture: true }); };
}

/** The chip's open state and the props for its element; `popSelector` matches the portalled popover */
export function useClickPopover(box: RefObject<HTMLElement | null>, popSelector: string) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const inside = (t: EventTarget | null) => !!t && (!!box.current?.contains(t as Node) || !!(t as Element).closest?.(popSelector));
    // closed by Esc, the focus goes back to the chip (it may have been on a button in the popover)
    return dismissOn(document, inside, byKey => { setOpen(false); if (byKey) box.current?.focus(); });
  }, [open, box, popSelector]);
  const chip = {
    role: 'button', 'aria-haspopup': 'dialog' as const, 'aria-expanded': open,
    onClick: (e: MouseEvent) => setOpen(o => popoverAfter(o, { type: 'click', inPopover: !!(e.target as Element).closest?.(popSelector) })),
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === 'Escape') return;
      const next = popoverAfter(open, { type: 'keydown', key: e.key, onChip: e.target === e.currentTarget });
      if (next !== open) { e.preventDefault(); setOpen(next); }
    },
  };
  return { open, chip };
}
