// Lo que se carga en cada sesión cuesta contexto en todas (AGENTS.md, «Lean knowledge»): estos topes lo mantienen
// corto. Si una prueba falla, no subas el tope: arréglalo en código, muévelo a docs/map.md (se lee cuando hace falta) o
// recórtalo. Lo que sale bajo demanda (la guía de decorados, el resultado de una herramienta) no cuenta.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { TEXTS } from '../shared/texts.ts';
import { ANNEX, bridgeAnnex, annexGit, reviewAnnex, taskAnnex, HIDDEN_SKILLS, withoutWorkConnectors } from '../server/annex.ts';

const root = path.resolve(__dirname, '..');
const length = (k: string) => Math.max(TEXTS[k].es.length, TEXTS[k].en?.length ?? 0);

describe('contexto de cada sesión', () => {
  it('AGENTS.md (every session in this repo) fits in 1.6 KB: features go in docs/map.md', () => {
    expect(Buffer.byteLength(readFileSync(path.join(root, 'AGENTS.md'), 'utf8'))).toBeLessThanOrEqual(1600);
    expect(readFileSync(path.join(root, 'CLAUDE.md'), 'utf8').trim()).toBe('@AGENTS.md');
  });
  it('el anexo de los habitantes (cada conversación del juego) es corto', () => {
    expect(ANNEX.length).toBeLessThanOrEqual(1465);
    expect(bridgeAnnex().length).toBeLessThanOrEqual(320);
    expect(annexGit([]).length).toBeLessThanOrEqual(300);
    expect(reviewAnnex().length).toBeLessThanOrEqual(330);
    expect(taskAnnex({ plans: '/w/tmp/plans', reports: '/w/tmp/reports', tmp: '/w/tmp' }).length).toBeLessThanOrEqual(160);
  });
  it('cada descripción de una herramienta del juego (va en el contexto de cada conversación que la tiene) cabe en 800 caracteres, y la de un parámetro en 250', () => {
    expect(Object.keys(TEXTS).filter(k => k.startsWith('tool.') && /description$/i.test(k) && length(k) > 800)).toEqual([]);
    expect(Object.keys(TEXTS).filter(k => /^tool\.([a-z]+\.)?param/i.test(k) && length(k) > 250)).toEqual([]);
  });
  it('las herramientas que lleva toda conversación (salas, comparar, pre-flight), con un refugio de 30 salas, caben en 2,8 KB', () => {
    const rooms = Array.from({ length: 30 }, (_, i) => `sala-${i} (Sala del repo ${i})`).join(', ');
    const send = Math.max(...(['es', 'en'] as const).map(i => (TEXTS['tool.rooms.description'][i] ?? '').replace('{salas}', rooms).length));
    const rest = ['tool.param.room', 'tool.rooms.paramMessage', 'tool.rooms.paramPurpose', 'tool.rooms.paramKey', 'tool.rooms.paramThread', 'tool.compare.description', 'tool.compare.paramBase', 'tool.compare.paramUncommitted',
      'tool.compare.paramFolder', 'tool.preflight.statusDescription', 'tool.preflight.answerDescription'].reduce((n, k) => n + length(k), 0);
    expect(send + rest).toBeLessThanOrEqual(2800);
  });
  it('the claude.ai skills hidden from dwellers use their plugin-qualified name (the plain name is silently ignored)', () => {
    expect(HIDDEN_SKILLS.length).toBeGreaterThan(0);
    for (const n of HIDDEN_SKILLS) expect(n).toMatch(/^anthropic-skills:[a-z-]+$/);
  });
  it('the Command Bridge and the leisure rooms go without the claude.ai work connectors; work rooms keep them', () => {
    expect(['bridge', 'disco', 'hydroponics', 'gallery', 'bodyshop'].every(withoutWorkConnectors)).toBe(true);
    expect(['logistics', 'tareas', 'comms', 'calendar', 'git', 'vault', 'gate', 'tienda', 'api-pagos'].some(withoutWorkConnectors)).toBe(false);
  });
});
