// The game starts in English, but most tests check the Spanish texts: each test file starts in Spanish, and the ones
// about English set it themselves
import { setLanguage } from '../shared/language.ts';

setLanguage('es');

// A worker whose vitest run is gone (its Bash call cut or timed out) is reparented to PID 1 and would stay, with its
// memory, until killed: it ends itself (vitest.config.ts). SIGKILL, since vitest turns a worker's process.exit into an error
const g = globalThis as { orphanWatch?: unknown };
g.orphanWatch ??= setInterval(() => { if (process.ppid === 1) process.kill(process.pid, 'SIGKILL'); }, 2000).unref();
