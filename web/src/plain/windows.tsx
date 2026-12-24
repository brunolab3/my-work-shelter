// The game's windows in the plain client: its Hud on the right of the top bar (the plain-hud slot) and, over the whole
// page, the terminals, the pages (the «Página» window and the browsers), Files (the git window's) and the git window's «Pull requests» side page
// (on the left, as the review one; GitClient in the Git tab leaves it out) with the window bar (COM, TERM, NAV) at the
// bottom left, the notices (teletypes; at the bottom right, clear of the rail and the composer), ⌘F's find bar, the pre-flight box and the game's panels (Esc menu, options, F1,
// map, busy list, a holographic copy's panel…) with their keys. The same components and stores as the game, in the same
// order, so tabs, minimise to the bar, maximise and their shortcuts work as there; the conversation's rail opens a
// place's terminal. The intercom is no window here: it is the room's conversation (Conversation.tsx), where
// everything that opens one (COM chips, ⌘K, notices) goes (world.ts). main.tsx mounts this before the shell, so the
// panels' keys are registered before a room's board (sections.tsx; keyboard.ts: the last one wins), which keeps its own
// (N, C, R…).
import { useLayoutEffect, type ReactNode } from 'react';
import { Hud } from '../ui/Hud';
import { intercoms } from '../ui/intercom/state';
import { Terminals, terminals, openTerminalIn } from '../ui/Terminals';
import { Browsers, browsers, openPage } from '../ui/Browsers';
import { PRsSidePage } from '../ui/git/GitClient';
import { windowGit } from '../ui/git/window';
import { Explorer } from '../ui/files/Explorer';
import { juego } from '../ui/gameState';
import { Bar } from '../ui/Bar';
import { Panels } from '../ui/Panels';
import { Notices } from '../ui/Bridge';
import { FindBar } from '../ui/FindBar';
import { PreflightPopover, openPreflight } from '../ui/Preflight';
import { registerHud } from './slots';
import { view } from './view';
import '../ui/styles.css';
import './windows.css';

// its own box takes the room the section tabs leave, which is what the Hud's compaction (fitBar.ts) measures against
const PlainHud = () => <div className="plain-hud-fit"><Hud plain /></div>;
registerHud(PlainHud);

// the windows open below the room's panel tabs (or the top bar where there are none), so those stay in reach
// (windows.css: --plain-windows-top); measured again when the view, the window's size or the top bar's height changes
// (the Hud's doors wrapping to a second row, fitBar.ts)
function useWindowsTop() {
  const v = view.use(x => x);
  useLayoutEffect(() => {
    const set = () => {
      const edge = document.querySelector('.plain-tabs') ?? document.querySelector('.plain-top');
      document.documentElement.style.setProperty('--plain-windows-top', `${Math.round(edge?.getBoundingClientRect().bottom ?? 0) + 8}px`);
    };
    set();
    addEventListener('resize', set);
    const top = document.querySelector('.plain-top'), ro = new ResizeObserver(set);
    if (top) ro.observe(top);
    return () => { removeEventListener('resize', set); ro.disconnect(); };
  }, [v]);
}

// the COM bar (fixed, bottom left) gets a strip of its own at the page's foot, so it never covers the composer or the
// sidebar's last rows (plain.css: --plain-com-h); measured whenever the bar changes (rows added, a second group)
function useComStrip() {
  useLayoutEffect(() => {
    const column = document.querySelector('#ui > .column-left');
    if (!column) return;
    let last = '';
    const set = () => {   // (the bar's chips change text often: the page's style is touched only when the height does)
      const bar = column.querySelector('.bar-windows');
      const h = `${bar ? Math.max(0, Math.round(innerHeight - bar.getBoundingClientRect().top) + 6) : 0}px`;
      if (h !== last) document.documentElement.style.setProperty('--plain-com-h', last = h);
    };
    set();
    addEventListener('resize', set);
    const ro = new ResizeObserver(set), mo = new MutationObserver(set);
    ro.observe(column); mo.observe(column, { childList: true, subtree: true, characterData: true });
    return () => { removeEventListener('resize', set); ro.disconnect(); mo.disconnect(); };
  }, []);
}

// the notices keep clear of a conversation's rail and its composer (windows.css: --plain-notices-right and -bottom):
// the rail's left edge and the composer's top, measured when the page's parts come and go (a conversation docked or
// left, the rail folded, a tab switched) or the window's size changes, once a frame
function useNoticesPlace() {
  useLayoutEffect(() => {
    let last = '', frame = 0;
    const set = () => {
      frame = 0;
      const rail = document.querySelector('.plain-rail'), composer = document.querySelector('.plain-convo .line-entry');
      const right = `${rail ? Math.round(innerWidth - rail.getBoundingClientRect().left) + 8 : 14}px`;
      const bottom = composer ? `${Math.round(innerHeight - composer.getBoundingClientRect().top) + 8}px` : '';
      if (right + bottom === last) return;
      last = right + bottom;
      document.documentElement.style.setProperty('--plain-notices-right', right);
      document.documentElement.style.setProperty('--plain-notices-bottom', bottom || 'calc(var(--plain-com-h, 0px) + 10px)');
    };
    const soon = () => { frame ||= requestAnimationFrame(set); };
    set();
    addEventListener('resize', soon);
    const mo = new MutationObserver(soon), root = document.getElementById('plain');
    if (root) mo.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    return () => { removeEventListener('resize', soon); mo.disconnect(); cancelAnimationFrame(frame); };
  }, []);
}

// each window under a box of its own (display: contents) for QA: plain-window-<name>
const Win = ({ name, children }: { name: string; children: ReactNode }) => <div data-testid={`plain-window-${name}`} className="plain-window">{children}</div>;

export function Windows() {
  useWindowsTop();
  useComStrip();
  useNoticesPlace();
  return (
    <div id="ui">
      <Win name="panels"><Panels plain /></Win>
      <Win name="terminals"><Terminals /></Win>
      <Win name="pages"><Browsers /></Win>
      <Win name="prs"><PRsSidePage /></Win>
      <Win name="files"><Explorer /></Win>
      <div className="column-left"><Bar testid="plain" /></div>
      <Notices />
      <FindBar />
      <PreflightPopover />
    </div>
  );
}

/** For QA and debugging (main.tsx puts them on window), as the game's entry does */
export const qaWindows = { __game: juego, __intercoms: intercoms, __windows: { terminals, browsers, openTerminalIn, openPage, openPreflight, git: windowGit } };
