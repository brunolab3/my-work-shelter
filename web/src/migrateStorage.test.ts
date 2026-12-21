import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MIGRATION_STEP } from '../../shared/migrateKeys.ts';
import { intercomsByPlace } from './migrateStorage.ts';

class FakeStorage {
  m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
}
const local = new FakeStorage(), session = new FakeStorage();
const load = async () => { vi.resetModules(); await import('./migrateStorage.ts'); };

describe('browser storage from before the English key names', () => {
  beforeEach(() => { local.m.clear(); session.m.clear(); vi.stubGlobal('localStorage', local); vi.stubGlobal('sessionStorage', session); });

  it('moves the Spanish keys to the English ones, the token too, and migrates the saved values once', async () => {
    local.setItem('refugio.clavesEn', '3');
    local.setItem('refugio.idioma', 'en');
    local.setItem('refugio.git.ruta', '/r/tienda');
    local.setItem('refugio.intercoms', JSON.stringify({ tabs: [{ view: { type: 'conversacion' } }] }));
    session.setItem('refugio.token', 'abc');
    await load();
    expect(Object.fromEntries(local.m)).toEqual({ 'shelter.keysStep': String(MIGRATION_STEP), 'shelter.language': 'en', 'shelter.git.path': '/r/tienda', 'shelter.intercoms': JSON.stringify({ tabs: [{ view: { type: 'conversation' } }] }) });
    expect(Object.fromEntries(session.m)).toEqual({ 'shelter.token': 'abc' });
    const before = JSON.stringify([...local.m]);
    await load();
    expect(JSON.stringify([...local.m])).toBe(before);
  });

  it('a key already saved with its new name wins; an up-to-date old marker is not run again', async () => {
    local.setItem('refugio.clavesEn', String(MIGRATION_STEP));
    local.setItem('refugio.idioma', 'es'); local.setItem('shelter.language', 'en');
    local.setItem('shelter.intercoms', JSON.stringify({ view: { type: 'conversacion' } }));
    await load();
    expect(local.getItem('shelter.language')).toBe('en');
    expect(local.getItem('refugio.idioma')).toBeNull();
    expect(local.getItem('shelter.intercoms')).toBe(JSON.stringify({ view: { type: 'conversacion' } }));
    expect(local.getItem('shelter.keysStep')).toBe(String(MIGRATION_STEP));
  });
});

describe('saved intercoms from before they were keyed by place', () => {
  const tab = (sessionId: string, draft?: string) => ({ view: { type: 'session', sessionId }, ...(draft ? { draft } : {}) });
  const saved = [
    { dwellerId: 'nestor', maximized: false, known: ['s1'], active: 0, tabs: [tab('s1', 'half-typed'), { view: { type: 'new' }, draft: 'a new job' }] },
    { dwellerId: 'holo:/r/web/.claude/worktrees/ABC-1', maximized: true, known: ['s2'], active: 0, tabs: [tab('s2', 'in the task')] },
    { dwellerId: 'lupe', maximized: false, known: ['s3'], active: 0, tabs: [tab('s3')] },
    { dwellerId: 'gone', maximized: false, known: [], active: 0, tabs: [{ view: { type: 'new' }, draft: 'lost' }] },
    { place: 'room:calendar', maximized: false, known: [], active: 0, tabs: [tab('s4')] },
  ];
  const rooms: Record<string, string> = { nestor: 'bridge', lupe: 'bridge' };

  it('before the state, holograms and windows already by place are restored and dwellers wait', () => {
    const { list, pending } = intercomsByPlace(saved);
    expect(list.map(v => v.place)).toEqual(['wt:/r/web/.claude/worktrees/ABC-1', 'room:calendar']);
    expect(list[0]).toMatchObject({ maximized: true, tabs: [tab('s2', 'in the task')] });
    expect(list[0]).not.toHaveProperty('dwellerId');
    expect(pending.map(v => v.dwellerId)).toEqual(['nestor', 'lupe', 'gone']);
  });

  it('with the state, a dweller\'s window is its room\'s main copy, with its tabs and drafts; two in one room join', () => {
    const { list, pending } = intercomsByPlace(saved, id => rooms[id]);
    expect(pending).toEqual([]);
    expect(list.map(v => v.place)).toEqual(['room:bridge', 'wt:/r/web/.claude/worktrees/ABC-1', 'room:calendar']);
    expect(list[0].tabs).toEqual([tab('s1', 'half-typed'), { view: { type: 'new' }, draft: 'a new job' }, tab('s3')]);
    expect(list[0].known).toEqual(['s1', 's3']);
  });

  it('a conversation in both joined windows keeps one tab; odd entries are skipped', () => {
    const { list } = intercomsByPlace([null, 'x', { dwellerId: 'nestor', known: [], tabs: [tab('s1', 'mine')] }, { dwellerId: 'lupe', known: [], tabs: [tab('s1')] }], id => rooms[id]);
    expect(list).toEqual([{ place: 'room:bridge', known: [], tabs: [tab('s1', 'mine')] }]);
    expect(intercomsByPlace('nope')).toEqual({ list: [], pending: [] });
  });
});
