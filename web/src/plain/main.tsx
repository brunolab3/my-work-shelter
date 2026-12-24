// Entry of the plain client (web/plain.html): the same server and live data as the game, without the 3D world. Nothing
// here may import web/src/engine/, web/src/world/ or three (guarded by imports.test.ts beside it).
import '../migrateStorage';
import { createRoot } from 'react-dom/client';
import { client, live, hiddenNoticeGroups } from '../net/client';
import { watchFirstMap } from '../ui-core/focus';
import { wireWindow } from '../ui/appWindow';
import { language, t } from '@shared/language';
import { Shell } from './Shell';
import './world';
import './panels';
import { Windows, qaWindows } from './windows';
import { view } from './view';
import { Loading } from './Loading';
import './plain.css';   // after the game's styles.css (panels.tsx, windows.tsx): plain's layout on the game's variables and classes

hiddenNoticeGroups.add('reward');   // the economy is the game's: no «Néstor has finished: +n scrap» here (rewardNotice.ts)
document.documentElement.lang = language();
document.title = t('plain.title');
createRoot(document.getElementById('plain')!).render(<><Windows /><Shell /><Loading /></>);   // the windows first: windows.tsx
client.connect();
// as the game's entry: the page's background state (nothing 3D to pause), then the app window's ties (appWindow.ts)
watchFirstMap(() => {});
wireWindow();
Object.assign(window as any, { __client: client, __live: live, __plainView: view, ...qaWindows });   // for QA and debugging, as in the game's entry
(window as any).__ready ??= () => Promise.resolve();   // QA (scripts/capture.mjs): nothing 3D to wait for
