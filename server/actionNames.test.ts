// Every action the client asks for by a literal name has a case in server/main.ts's action switch
// (or one of the prefixes it hands on), so a misspelt name fails here instead of on a button click
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const sources = (readdirSync(path.join(root, 'web/src'), { recursive: true }) as string[])
  .filter(f => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
  .map(f => readFileSync(path.join(root, 'web/src', f), 'utf8'));
const main = readFileSync(path.join(root, 'server/main.ts'), 'utf8');
const sw = main.slice(main.indexOf('async function action('));
const cases = new Set([...sw.matchAll(/case '([^']+)'/g)].map(m => m[1]));
const prefixes = [...sw.matchAll(/name\.startsWith\('([^']+)'\)/g)].map(m => m[1]);

describe('client action names', () => {
  it('each literal client.action name is handled by the server', () => {
    const asked = new Set(sources.flatMap(s => [...s.matchAll(/\.action(?:<[^(]*>)?\('([^']+)'/g)].map(m => m[1])));
    expect(asked.size).toBeGreaterThan(50);
    const unknown = [...asked].filter(n => !cases.has(n) && !prefixes.some(p => n.startsWith(p)));
    expect(unknown).toEqual([]);
  });
});
