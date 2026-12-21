// Lo que guarda el navegador (borradores, pestañas, preferencias) con las claves de antes de pasar el código a inglés: se
// pone al día antes de que ningún módulo lo lea (es lo primero que importa main.tsx), con los pasos que falten (la marca
// guarda el último aplicado; «sí» de antes, el primero). Ver shared/migrateKeys.ts
import { migrateKeys, MIGRATION_STEP } from '@shared/migrateKeys';
import { LEGACY_STORAGE_KEYS } from '@shared/legacyKeys';

// the marker was 'refugio.clavesEn' before the keys took English names
const MARKER = 'shelter.keysStep', OLD_MARKER = 'refugio.clavesEn';
try {
  // keys with Spanish names move to their English ones, sessionStorage too (the token)
  for (const st of [localStorage, sessionStorage]) for (const [old, now] of Object.entries(LEGACY_STORAGE_KEYS)) {
    const v = st.getItem(old); if (v === null) continue;
    if (st.getItem(now) === null) st.setItem(now, v);
    st.removeItem(old);
  }
  const m = localStorage.getItem(MARKER) ?? localStorage.getItem(OLD_MARKER), done = !m ? 0 : /^\d+$/.test(m) ? Number(m) : 1;
  if (done < MIGRATION_STEP) {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i); if (!k || k === MARKER) continue;
      const v = localStorage.getItem(k); if (!v || !/^[[{]/.test(v)) continue;
      try { localStorage.setItem(k, JSON.stringify(migrateKeys(JSON.parse(v), done))); } catch {}
    }
  }
  localStorage.setItem(MARKER, String(Math.max(done, MIGRATION_STEP)));
  localStorage.removeItem(OLD_MARKER);
} catch {}

/** The saved intercoms (`shelter.intercoms`, intercomSync.ts) from before they were keyed by place: each window's
 *  `dwellerId` becomes its place, a hologram's `holo:<path>` its worktree's `wt:<path>` and a dweller's its room's
 *  `room:<roomId>` (through `dwellerRoom`, from the server's state: intercom/state.ts runs it again on the welcome).
 *  Windows that land on the same place join their tabs (a conversation's once). Without `dwellerRoom` (no state yet) a
 *  dweller's window waits in `pending`, under its old id; with it, one of a dweller no longer in the shelter goes. */
export function intercomsByPlace(saved: unknown, dwellerRoom?: (id: string) => string | undefined): { list: any[]; pending: any[] } {
  const list: any[] = [], pending: any[] = [];
  for (const v of Array.isArray(saved) ? saved : []) {
    if (!v || typeof v !== 'object') continue;
    if (typeof v.place === 'string') { list.push(v); continue; }
    const id = typeof v.dwellerId === 'string' ? v.dwellerId : '';
    const room = id.startsWith('holo:') ? undefined : dwellerRoom?.(id);
    const place = id.startsWith('holo:') ? 'wt:' + id.slice('holo:'.length) : room ? 'room:' + room : '';
    if (!place) { if (id && !dwellerRoom) pending.push(v); continue; }
    const { dwellerId, ...rest } = v, w = { ...rest, place };
    const same = list.find(x => x.place === place);
    if (!same) { list.push(w); continue; }
    const sessionOf = (p: any) => p?.view?.type === 'session' ? p.view.sessionId : undefined;
    const tabs = (w.tabs ?? []).filter((p: any) => !sessionOf(p) || !(same.tabs ?? []).some((q: any) => sessionOf(q) === sessionOf(p)));
    same.tabs = [...same.tabs ?? [], ...tabs];
    same.known = [...new Set([...same.known ?? [], ...w.known ?? []])];
  }
  return { list, pending };
}
