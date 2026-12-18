import './migrateStorage';
import { createRoot } from 'react-dom/client';
import * as THREE from 'three';
import { Engine } from './engine/render';
import { watchFirstMap } from './ui-core/focus';
import { plugAudio } from './ui-core/audio';
import { plugPortraits } from './ui-core/portraits';
import { SFX, sound } from './audio/sound';
import { physicsKey } from './audio/keyboard';
import { Studio, thumbnail } from './world/figure/studio';
import { wireWindow } from './ui/appWindow';
import { Shelter } from './world/shelter';
import { Hud } from './ui/Hud';
import { Dialog } from './ui/Dialog';
import { intercoms } from './ui/intercom/state';
import { Panels } from './ui/Panels';
import { Terminals } from './ui/Terminals';
import { Bar } from './ui/Bar';
import { Browsers, browsers, openBrowser, openPage } from './ui/Browsers';
import { GitClient } from './ui/git/GitClient';
import { windowGit, openGit } from './ui/git/window';
import { Explorer } from './ui/files/Explorer';
import { filesWindow, openFiles } from './ui/files/window';
import { Notices, Loading, RoomsLoading } from './ui/Bridge';
import { Deck } from './ui/Disco';
import { Search } from './ui/Search';
import { FindBar } from './ui/FindBar';
import { PreflightPopover } from './ui/Preflight';
import { client, live } from './net/client';
import { juego } from './ui/gameState';
import { jiraBoard } from './ui/tasks';

async function loadSources() {
  const families = ['800 40px "Refugio Titulo"', '600 40px "Refugio Rotulo"', '400 20px "Refugio Mono"', '500 20px "Refugio Mono"', '600 20px "Refugio Mono"', '20px "Refugio CRT"'];
  await Promise.all(families.map(f => document.fonts.load(f, 'ÁÑáñ¿¡')));
}

// the UI's sounds and portraits come from the game's audio engine and 3D studio
plugAudio({ sfx: SFX, get settings() { return sound.settings; }, save: a => sound.save(a), radio: () => sound.radio(), dimAmbient: on => sound.dimAmbient(on), physicsKey });
plugPortraits({ thumbnail, studio: (canvas, width, height) => new Studio(canvas, width, height) });

const sources = loadSources();
const motor = new Engine(document.getElementById('world')!);
(window as any).__engine = motor;
import('./world/animations').then(m => { (window as any).__anim = m; });   // QA: componer y probar clips desde la página
(window as any).__THREE = THREE;   // para la QA (rayos, cajas)
let shelter: Shelter;
const ready = sources.then(() => { shelter = new Shelter(motor); (window as any).__shelter = shelter; return shelter.ready; });
(window as any).__ready = () => ready;
createRoot(document.getElementById('ui')!).render(<><Hud /><Dialog /><Panels /><Terminals /><Browsers /><GitClient /><Explorer /><div className="column-left"><Deck /><Bar /></div><Notices /><Search /><FindBar /><PreflightPopover /><RoomsLoading /><Loading /></>);
client.connect();
Object.assign(window as any, { __game: juego, __client: client, __live: live, __intercoms: intercoms, __browsers: { browsers, openBrowser, openPage }, __git: { windowGit, openGit }, __files: { filesWindow, openFiles }, __board: jiraBoard }); // para QA y depuración
motor.start();
// fuera de primer plano el motor deja de pintar y la interfaz deja de animarse
watchFirstMap(active => motor.onChangeFirstMap(active));
wireWindow();
