// TEMPORARY until server/db/open.ts lands (plan 2026-12-27-local-data-sqlite.md): then this file goes.
// node:sqlite, loaded without its ExperimentalWarning (Node 22 prints one on first use; 24 doesn't), for the conversation
// index's records and the FTS5 fallback. Files made 0600 inside a 0700 folder.
import { createRequire } from 'node:module';
import { chmodSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync as Database } from 'node:sqlite';

export type { Database };
let Ctor: typeof Database | undefined;
function sqlite(): typeof Database {
  if (Ctor) return Ctor;
  const emit = process.emitWarning;
  process.emitWarning = ((w: string | Error, ...rest: unknown[]) => {
    if (/sqlite/i.test(String((w as Error)?.message ?? w))) return;
    (emit as (...a: unknown[]) => void).call(process, w, ...rest);
  }) as typeof process.emitWarning;
  try { Ctor = (createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite')).DatabaseSync; }
  finally { process.emitWarning = emit; }
  return Ctor;
}

export function openDatabase(file: string): Database {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const db = new (sqlite())(file);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000');
  for (const f of [file, file + '-wal', file + '-shm']) if (existsSync(f)) chmodSync(f, 0o600);
  return db;
}
