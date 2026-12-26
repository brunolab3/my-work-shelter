// Claude Code's binary (sessions.ts: pathClaude): a login shell that times out under load must not leave the game
// saying Claude Code is missing when it sits where its installers put it
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathClaude, windowsClaudePlaces } from './sessions.ts';

const saved = process.env.CLAUDE_BIN;
afterEach(() => { if (saved === undefined) delete process.env.CLAUDE_BIN; else process.env.CLAUDE_BIN = saved; });

describe('pathClaude', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ws-claude-bin-')), there = path.join(dir, 'claude');
  writeFileSync(there, '');
  it('takes the login shell\'s claude', () => {
    delete process.env.CLAUDE_BIN;
    expect(pathClaude(() => '/from/shell/claude', [there])).toBe('/from/shell/claude');
  });
  it('with the shell timed out or empty, finds it in the usual places', () => {
    delete process.env.CLAUDE_BIN;
    expect(pathClaude(() => undefined, [path.join(dir, 'missing'), there])).toBe(there);
  });
  it('nowhere: missing', () => {
    delete process.env.CLAUDE_BIN;
    expect(pathClaude(() => undefined, [path.join(dir, 'missing')])).toBeUndefined();
  });
  it('CLAUDE_BIN first', () => {
    process.env.CLAUDE_BIN = there;
    expect(pathClaude(() => '/from/shell/claude', [])).toBe(there);
  });
});

describe('windowsClaudePlaces', () => {
  it('the native installer\'s, then npm\'s global package: its binary or its cli.js, never the .cmd shim', () => {
    expect(windowsClaudePlaces({ APPDATA: 'C:\\Users\\ana\\AppData\\Roaming' }, 'C:\\Users\\ana')).toEqual([
      'C:\\Users\\ana\\.local\\bin\\claude.exe',
      'C:\\Users\\ana\\AppData\\Roaming\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe',
      'C:\\Users\\ana\\AppData\\Roaming\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js',
    ]);
    expect(windowsClaudePlaces({}, 'C:\\Users\\ana')).toEqual(['C:\\Users\\ana\\.local\\bin\\claude.exe']);
  });
});
