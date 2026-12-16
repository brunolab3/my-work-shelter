// The page's ties to the app's window (Electron) and the server, the same for the game and the plain client: Electron's
// menus in the game's language, closing the window (Electron's confirmation calls __exitShelter), the panic key
// (__surface), presence (the remote control), macOS notifications with the Dock badge and the window's memory.
// Each entry calls wireWindow() once, after watchFirstMap (ui-core/focus.ts).
import { client, live } from '../net/client';
import { t, language } from '@shared/language';
import { watchPresence } from '../ui-core/focus';
import { watchSystemNotices } from './systemNotices';
import { watchMemory } from './memoryReload';

export function wireWindow() {
  // Electron's menus and dialogs in the game's language (electron/texts.cjs); changing it reloads the page
  (window as any).shelterVentana?.setLanguage?.(language())?.catch?.(() => {});
  (window as any).__exitShelter = () => new Promise<void>(ok => { client.send({ t: 'quit' }); setTimeout(ok, 300); });
  // panic key (Electron): what is open goes out to your desktop. It answers at once; without a connection Electron asks
  // the server by itself (./shelter superficie)
  (window as any).__surface = () => { if (!live.get().connected) return Promise.reject(new Error(t('windows.noConnection'))); client.action('surface.takeOut', { all: true, windowNew: true }).catch(() => {}); return Promise.resolve(true); };
  watchPresence(active => { client.action('presence', { active }).catch(() => {}); });
  watchSystemNotices();
  watchMemory();
}
