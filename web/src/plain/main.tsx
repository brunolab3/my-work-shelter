// Entry of the plain client (web/plain.html): the same server and live data as the game, without the 3D world. Nothing
// here may import web/src/engine/, web/src/world/ or three (guarded by imports.test.ts beside it).
import '../migrateStorage';
import { createRoot } from 'react-dom/client';
import { client, live } from '../net/client';
import { language, t } from '@shared/language';
import { Shell } from './Shell';
import './world';
import './panels';

document.documentElement.lang = language();
document.title = t('plain.title');
createRoot(document.getElementById('plain')!).render(<Shell />);
client.connect();
Object.assign(window as any, { __client: client, __live: live });   // for QA and debugging, as in the game's entry
(window as any).__ready ??= () => Promise.resolve();   // QA (scripts/capture.mjs): nothing 3D to wait for
