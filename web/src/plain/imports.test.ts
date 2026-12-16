// The plain client must load no 3D: nothing reachable from its entry may import web/src/engine/, web/src/world/ or three.
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../../..');
const resolveImport = (from: string, spec: string): string | null => {
  const base = spec.startsWith('@shared/') ? path.join(ROOT, 'shared', spec.slice(8)) : spec.startsWith('.') ? path.resolve(path.dirname(from), spec) : null;
  if (!base) return null;
  return ['', '.ts', '.tsx', '/index.ts', '/index.tsx'].map(x => base + x).find(f => existsSync(f) && /\.tsx?$/.test(f)) ?? null;
};

// every module reachable from the plain client's entry
const reachable = (): { seen: Set<string>; bad: string[] } => {
  const seen = new Set<string>(), bad: string[] = [];
  const visit = (f: string) => {
    if (seen.has(f)) return; seen.add(f);
    for (const m of readFileSync(f, 'utf8').matchAll(/(?:^|\n)\s*(?:import|export)[^'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g)) {
      const spec = m[1] ?? m[2] ?? m[3];
      if (spec === 'three' || spec.startsWith('three/')) { bad.push(`${path.relative(ROOT, f)} → ${spec}`); continue; }
      const to = resolveImport(f, spec);
      if (!to) continue;
      if (/^web\/src\/(engine|world)\//.test(path.relative(ROOT, to))) bad.push(`${path.relative(ROOT, f)} → ${spec}`);
      else visit(to);
    }
  };
  visit(path.join(ROOT, 'web/src/plain/main.tsx'));
  return { seen, bad };
};

describe('plain client bundle', () => {
  it('reaches no engine, world or three module from web/src/plain/main.tsx', () => {
    const { seen, bad } = reachable();
    expect(seen.size).toBeGreaterThan(5);
    expect(bad).toEqual([]);
  });

  // Electron (electron/main.cjs) calls these on whichever page the window shows: closing it, the panic key, ⌘F, ⌘K and
  // the browsers' shortcuts must work in the plain client too (test/windowGlobals.test.ts checks web/src as a whole)
  it('defines every window.__name Electron calls in the main window', () => {
    const main = readFileSync(path.join(ROOT, 'electron/main.cjs'), 'utf8');
    const calls = [...main.matchAll(/(?:mainWindow|v)\.webContents\.executeJavaScript\(([^\n]*)/g)]
      .flatMap(m => [...m[1].matchAll(/window\.(__\w+)/g)].map(n => n[1]));
    const code = [...reachable().seen].map(f => readFileSync(f, 'utf8')).join('\n');
    expect(calls.length).toBeGreaterThanOrEqual(5);
    expect(new Set(calls.filter(n => !code.includes(`(window as any).${n} =`)))).toEqual(new Set());
  });
});
