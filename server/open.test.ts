// A room's folder in Finder, a terminal or the editor (openFolderIn), with the programs it would start recorded
import { beforeEach, describe, expect, it, vi } from 'vitest';

const spawned: { exe: string; args: string[]; opts: any }[] = [];
vi.mock('node:child_process', async orig => ({ ...(await orig<typeof import('node:child_process')>()), spawn: (exe: string, args: string[], opts: any) => { spawned.push({ exe, args, opts }); return { unref() {} }; } }));
const { openFolderIn } = await import('./open.ts');
beforeEach(() => { spawned.length = 0; });

describe('a room folder, opened in', () => {
  it('macOS: Finder, Terminal, the editor (as before)', () => {
    openFolderIn('finder', '/r/a', false);
    openFolderIn('terminal', '/r/a', false);
    openFolderIn('editor', '/r/a', false);
    expect(spawned.map(s => [s.exe, s.args])).toEqual([['open', ['/r/a']], ['open', ['-a', 'Terminal', '/r/a']], ['open', expect.arrayContaining(['-a', '/r/a'])]]);
    expect(spawned.every(s => s.opts.detached && s.opts.stdio === 'ignore')).toBe(true);
  });
  it('Windows: File Explorer quoted and verbatim, PowerShell in the folder, no cmd.exe', () => {
    openFolderIn('finder', 'C:\\r\\a,b', true);
    openFolderIn('terminal', 'C:\\r\\a,b', true);
    expect(spawned[0].exe).toMatch(/explorer\.exe$/);
    expect(spawned[0].args).toEqual(['"C:\\r\\a,b"']);
    expect(spawned[0].opts.windowsVerbatimArguments).toBe(true);
    expect(spawned[1].exe).toMatch(/(pwsh|powershell)\.exe$/);
    expect(spawned[1].args).toEqual(['-NoLogo', '-NoExit']);
    expect(spawned[1].opts.cwd).toBe('C:\\r\\a,b');
    expect(spawned.some(s => /cmd(\.exe)?$/i.test(s.exe))).toBe(false);
  });
  it('Windows without an editor: File Explorer', () => {
    openFolderIn('editor', 'C:\\r\\a', true);
    expect(spawned[0].exe).toMatch(/explorer\.exe$|Code\.exe$|Cursor\.exe$/);
  });
});
