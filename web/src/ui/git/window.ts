// Estado de la ventana del cliente de git: una sola, como un navegador del refugio (centrada; ampliar a toda la pantalla;
// minimizar a la barra, fila GIT). Se abre desde el puesto de Control de Versiones, con G en el refugio (en una sala de
// repo, con ese repo) o desde el panel de cualquier sala de repo.
import { Store } from '../store';
import { SFX } from '../../ui-core/audio';
import { nextZ } from '../windows';

export type ViewGit = 'changes' | 'history' | 'branches' | 'github';
// prs: the «Pull requests» side page, 0 closed or the z it came to the front with
export interface WindowGit { open: boolean; minimized: boolean; maximized: boolean; z: number; path: string | null; view: ViewGit; busy: boolean; prs: number }
export const windowGit = new Store<WindowGit>({ open: false, minimized: false, maximized: false, z: 0, path: null, view: 'changes', busy: false, prs: 0 });

const REMEMBERED = 'shelter.git';
const LAST = 'shelter.git.path';
export const lastPath = () => { try { return localStorage.getItem(LAST); } catch { return null; } };
export function choosePath(path: string) { windowGit.set({ path }); try { localStorage.setItem(LAST, path); } catch {} }

export function openGit(o: { path?: string; view?: ViewGit | 'prs' } = {}) {
  const v = windowGit.get();
  if (!v.open || v.minimized) SFX.open();
  if (o.path) choosePath(o.path);
  windowGit.set({ open: true, minimized: false, z: nextZ(), ...(o.view && o.view !== 'prs' ? { view: o.view } : {}) });
  if (o.view === 'prs') openPRs();
}
// The «Pull requests» side page: where the «Página» window goes (on the left, full height, beside the intercom or the
// room in front); a maximized git window or intercom steps back so both show
export function openPRs() {
  dispatchEvent(new CustomEvent('shelter:page-beside'));
  windowGit.set({ maximized: false, prs: nextZ() });
}
export function closePRs() { if (windowGit.get().prs) windowGit.set({ prs: 0 }); }
export function togglePRs() { SFX.click(); if (windowGit.get().prs) closePRs(); else openPRs(); }
export function onFrontPRs() { windowGit.set({ prs: nextZ() }); }
export function minimizeGit() { const v = windowGit.get(); if (!v.open || v.minimized) return; (document.activeElement as HTMLElement | null)?.blur?.(); windowGit.set({ minimized: true }); SFX.close(); }
export function closeGit() { if (!windowGit.get().open) return; (document.activeElement as HTMLElement | null)?.blur?.(); windowGit.set({ open: false, minimized: false, prs: 0 }); SFX.close(); }
export function onFrontGit() { const v = windowGit.get(); if (!v.open) return openGit(); if (v.minimized) SFX.open(); windowGit.set({ minimized: false, z: nextZ() }); }
export function toggleMaximizeGit() { windowGit.set(v => ({ maximized: !v.maximized })); SFX.click(); }

// tras una recarga (aplicar cambios del juego, reiniciar), vuelve como estaba
addEventListener('pagehide', () => { try { const { open, minimized, maximized, path, view, prs } = windowGit.get(); sessionStorage.setItem(REMEMBERED, JSON.stringify({ open, minimized, maximized, path, view, prs: !!prs })); } catch {} });
try {
  const r = JSON.parse(sessionStorage.getItem(REMEMBERED) || 'null'); sessionStorage.removeItem(REMEMBERED);
  if (r?.open) windowGit.set({ open: true, minimized: !!r.minimized, maximized: !!r.maximized, path: typeof r.path === 'string' ? r.path : null, view: ['changes', 'history', 'branches', 'github'].includes(r.view) ? r.view : 'changes', z: nextZ() });
  if (r?.open && (r.prs || r.view === 'prs')) windowGit.set({ prs: nextZ() });
} catch {}
