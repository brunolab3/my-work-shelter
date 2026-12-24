// The plain client's slots: the mount points the panels (panels.tsx) and the top bar's Hud (windows.tsx) plug into. A
// slot shows its registered component for the room and task in front. Slot names and their data-testid
// (`plain-panel-<name>`) are a fixed contract with QA (scripts/qa-plain*.mjs).
import type { ComponentType } from 'react';
import { Store } from '../ui/store';

export const PANELS = ['conversation', 'taskprs', 'git'] as const;
export type PanelId = typeof PANELS[number];
/** What a panel receives: the room in front and, when one is picked, its task's worktree; `docked`, a review's
 *  conversation beside the Review board (ReviewPage.tsx), closes it */
export interface PanelProps { roomId: string; task?: { key: string; branch: string; path: string }; docked?: () => void }

export const slots = new Store<Partial<Record<PanelId, ComponentType<PanelProps>>>>({});
export const registerPanel = (name: PanelId, panel: ComponentType<PanelProps>) => slots.set({ [name]: panel });

/** The right of the top bar (data-testid `plain-hud`): the game's Hud and COM row go here (plain-windows) */
export const hud = new Store<{ component?: ComponentType }>({});
export const registerHud = (component: ComponentType) => hud.set({ component });
