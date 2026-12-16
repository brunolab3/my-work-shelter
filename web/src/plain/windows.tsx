// The game's windows in the plain client: its Hud on the right of the top bar (the plain-hud slot) and, over the whole
// page, the intercom, the terminals and the pages (the «Página» window and the browsers) with the window bar (COM, TERM,
// NAV) at the bottom left. The same components and stores as the game, so tabs, minimise to the bar, maximise and their
// shortcuts work as there; plain-panels' intercom, terminals and browsers slots only open these windows.
import { useLayoutEffect, type ReactNode } from 'react';
import { Hud } from '../ui/Hud';
import { Dialog, intercoms } from '../ui/Dialog';
import { Terminals, terminals, openTerminalIn } from '../ui/Terminals';
import { Browsers, browsers, openPage } from '../ui/Browsers';
import { juego } from '../ui/gameState';
import { Bar } from '../ui/Bar';
import { takeCmdK } from '../ui/Search';
import { registerHud } from './slots';
import { view, openSwitcher } from './view';
import '../ui/styles.css';
import './windows.css';

// its own box takes the room the section tabs leave, which is what the Hud's compaction (fitBar.ts) measures against
const PlainHud = () => <div className="plain-hud-fit"><Hud plain /></div>;
registerHud(PlainHud);
// ⌘K is the plain switcher's, also from inside a terminal or the intercom (the game's finder catches it first)
takeCmdK(() => openSwitcher(!view.get().switcher));

// the windows open below the room's panel tabs (or the top bar where there are none), so those stay in reach
// (windows.css: --plain-windows-top); measured again when the view or the window's size changes
function useWindowsTop() {
  const v = view.use(x => x);
  useLayoutEffect(() => {
    const set = () => {
      const edge = document.querySelector('.plain-tabs') ?? document.querySelector('.plain-top');
      document.documentElement.style.setProperty('--plain-windows-top', `${Math.round(edge?.getBoundingClientRect().bottom ?? 0) + 8}px`);
    };
    set();
    addEventListener('resize', set);
    return () => removeEventListener('resize', set);
  }, [v]);
}

// each window under a box of its own (display: contents) for QA: plain-window-<name>
const Win = ({ name, children }: { name: string; children: ReactNode }) => <div data-testid={`plain-window-${name}`} className="plain-window">{children}</div>;

export function Windows() {
  useWindowsTop();
  return (
    <div id="ui">
      <Win name="intercom"><Dialog /></Win>
      <Win name="terminals"><Terminals /></Win>
      <Win name="pages"><Browsers /></Win>
      <div className="column-left"><Bar testid="plain" /></div>
    </div>
  );
}

/** For QA and debugging (main.tsx puts them on window), as the game's entry does */
export const qaWindows = { __game: juego, __intercoms: intercoms, __windows: { terminals, browsers, openTerminalIn, openPage } };
