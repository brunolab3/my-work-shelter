// «Open room»: which repo a link or a typed text names, and which room holds it (openRoom.ts)
import { describe, expect, it } from 'vitest';
import { githubLink, typedRepo, roomOfGitHub } from './openRoom.ts';
import { webLinkOptions } from './linkOptions.ts';

describe('«Open room»', () => {
  it("a GitHub link's repo, and its PR number when it is one", () => {
    expect(githubLink('https://github.com/feverup/fever2')).toEqual({ repo: 'feverup/fever2' });
    expect(githubLink('https://github.com/feverup/fever2/pull/123/files')).toEqual({ repo: 'feverup/fever2', number: 123 });
    expect(githubLink('https://www.github.com/a/b.git')).toEqual({ repo: 'a/b' });
    expect(githubLink('https://github.com/a/b/tree/main/src')).toEqual({ repo: 'a/b' });
  });
  it("GitHub's own pages, an owner alone and other sites are no repo", () => {
    for (const u of ['https://github.com/orgs/feverup/teams', 'https://github.com/settings/tokens', 'https://github.com/notifications', 'https://github.com/feverup', 'https://gitlab.com/a/b', 'https://github.com/pulls/review-requested', 'mailto:a@b.c', 'no link'])
      expect(githubLink(u), u).toBeUndefined();
  });
  it('typed in ⌘K: owner/name or a github.com link, with or without https', () => {
    expect(typedRepo(' feverup/fever2 ')).toBe('feverup/fever2');
    expect(typedRepo('github.com/feverup/fever2/pull/9')).toBe('feverup/fever2');
    expect(typedRepo('https://github.com/feverup/fever2')).toBe('feverup/fever2');
    expect(typedRepo('fever2')).toBeUndefined();
    expect(typedRepo('a b/c')).toBeUndefined();
    expect(typedRepo('src/main.ts/x')).toBeUndefined();
  });
  it("a repo's room: by its origin, in any case", () => {
    const rooms = [{ id: 'r1' }, { id: 'r2' }];
    expect(roomOfGitHub(rooms, { r1: { github: 'a/x' }, r2: { github: 'feverup/fever2' } }, 'FeverUp/Fever2')).toEqual({ id: 'r2' });
    expect(roomOfGitHub(rooms, { r1: {} }, 'a/x')).toBeUndefined();
  });
  it("a GitHub link's options: its room, or «Open room», before copying; the default click stays", () => {
    const actions = (o: Parameters<typeof webLinkOptions>[1]) => webLinkOptions('https://github.com/a/b', o).map(x => x.action);
    expect(actions({ inside: true, github: { repo: 'a/b' } })).toEqual(['juego', 'browser', 'room', 'copy']);
    expect(webLinkOptions('https://github.com/a/b', { inside: false, github: { repo: 'a/b', room: 'B' } })[1].text).toMatch(/B/);
    expect(actions({ inside: false })).toEqual(['browser', 'copy']);
  });
});
