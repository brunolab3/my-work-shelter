// Páginas HTML del Mac dentro del juego (localPages.ts): se sirven con su llave, aisladas y sin salir de su carpeta
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { openLink, linkKind, imageThumbnail, servePage, exportMarkdown, markdownPage, PAGE_CSP, TEXT_CAP, withNotes } from './localPages.ts';
import { mcpReview } from './compare.ts';

const base = mkdtempSync(path.join(os.tmpdir(), 'paginas-'));
const folder = path.join(base, 'repo', 'tmp'); mkdirSync(folder, { recursive: true });
writeFileSync(path.join(folder, 'mi plan.html'), '<h1>Plan</h1>');
writeFileSync(path.join(folder, 'estilo.css'), 'h1{}');
writeFileSync(path.join(base, 'repo', 'secreto.env'), 'CLAVE=1');
symlinkSync(path.join(base, 'repo', 'secreto.env'), path.join(folder, 'atajo.env'));

const server = http.createServer((req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  servePage(req, res, url).then(ok => { if (!ok) { res.writeHead(404); res.end(); } });
});
const ready = new Promise<number>(ok => server.listen(0, '127.0.0.1', () => ok((server.address() as any).port)));
afterAll(() => server.close());
const request = async (path: string) => { const r = await fetch(`http://127.0.0.1:${await ready}${path}`); return { status: r.status, csp: r.headers.get('content-security-policy'), type: r.headers.get('content-type'), text: await r.text() }; };

describe('páginas HTML del Mac en el juego', () => {
  it("a link's kind, without opening it: inside the game or not, and where the Mac would open it", async () => {
    expect(await linkKind(path.join(folder, 'mi plan.html') + ':3', '/Users/nadie')).toEqual({ juego: true, mac: 'web' });
    expect(await linkKind(path.join(folder, 'estilo.css'), '/Users/nadie')).toEqual({ juego: true, mac: 'editor' });
    expect(await linkKind(folder, '/Users/nadie')).toEqual({ juego: false, mac: 'folder' });
    await expect(linkKind(path.join(folder, 'falta.html'), '/Users/nadie')).rejects.toThrow();
  });
  it('un enlace a una página da su dirección en el juego (con llave) en vez de abrirla en el Mac', async () => {
    const r = await openLink(path.join(folder, 'mi plan.html') + ':3', '/Users/nadie') as any;
    expect(r.page.title).toBe('mi plan.html');
    expect(r.page.url).toMatch(/^\/pagina\/[0-9a-f]{32}\/mi%20plan\.html$/);
    expect(r.page.review).toBeUndefined();
  });
  it('a page inside a review folder (compares, PR review pages) comes marked for the review side page', async () => {
    expect((await openLink(path.join(folder, 'mi plan.html'), '/Users/nadie', false, [folder]) as any).page.review).toBe(true);
    expect((await openLink(path.join(folder, 'mi plan.html'), '/Users/nadie', false, [folder + '-otra', '/no/existe']) as any).page.review).toBeUndefined();
  });
  it('se sirve con la cabecera sandbox y sin conexiones, y también lo relativo de su carpeta', async () => {
    const { page } = await openLink(`file://${encodeURI(path.join(folder, 'mi plan.html'))}`, '/Users/nadie') as any;
    const p = await request(page.url);
    expect([p.status, p.type]).toEqual([200, 'text/html; charset=utf-8']);
    expect(p.text.startsWith('<h1>Plan</h1><script>')).toBe(true);   // con la capa de notas al final
    expect(p.csp).toBe(PAGE_CSP);
    expect(PAGE_CSP).toMatch(/^sandbox allow-scripts/); expect(PAGE_CSP).not.toContain('allow-same-origin'); expect(PAGE_CSP).toContain("connect-src 'none'");
    expect((await request(page.url.replace('mi%20plan.html', 'estilo.css'))).status).toBe(200);
  });
  it('carga scripts de los CDN públicos (marked, mermaid), pero no de cualquier sitio ni imágenes de fuera', () => {
    const scripts = PAGE_CSP.split('; ').find(d => d.startsWith('script-src '))!;
    expect(scripts).toContain('https://cdn.jsdelivr.net');
    expect(scripts.split(' ')).not.toContain('https:');
    expect(PAGE_CSP.split('; ').find(d => d.startsWith('img-src '))).not.toContain('https');
  });
  it('un .md se ve como página en el juego: pasado a HTML, con sus diagramas mermaid y la capa de notas', async () => {
    writeFileSync(path.join(folder, 'plan.md'), '# Plan <b>\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```mermaid\nflowchart TD\n  A --> B\n```\n');
    const { page } = await openLink(path.join(folder, 'plan.md'), '/Users/nadie') as any;
    expect(page.url).toMatch(/\/plan\.md$/);
    const p = await request(page.url);
    expect([p.status, p.type, p.csp]).toEqual([200, 'text/html; charset=utf-8', PAGE_CSP]);
    expect(p.text).toContain('<title>plan.md</title>');
    expect(p.text).toContain('<td>1</td>');
    expect(p.text).toContain('<pre class="mermaid">flowchart TD\n  A --&gt; B\n</pre>');
    expect(p.text).toContain('mermaid.min.js');
    expect(p.text).toContain('postMessage');
  });
  it('«Export HTML» writes <name>.html next to the .md, with its mermaid diagram and styles, reveals it and refuses what is not a .md', async () => {
    writeFileSync(path.join(folder, 'flow.md'), '# Flow\n\n```mermaid\nflowchart LR\n  A --> B\n```\n');
    const revealed: string[] = [];
    const out = await exportMarkdown(path.join(folder, 'flow.md'), '/Users/nadie', async r => { revealed.push(r); });
    expect(out).toBe(path.join(realpathSync(folder), 'flow.html'));
    expect(revealed).toEqual([out]);
    const html = readFileSync(out, 'utf8');
    expect(html).toContain('<pre class="mermaid">flowchart LR\n  A --&gt; B\n</pre>');
    expect(html).toContain('mermaid.min.js');
    expect(html).toContain('<style>');
    expect(html).not.toContain('postMessage');   // without the game's notes layer
    await expect(exportMarkdown(path.join(folder, 'mi plan.html'), '/Users/nadie', async () => {})).rejects.toThrow();
  });
  it('la capa de notas va una vez, antes del último </body>, y sin cerrar su <script> antes de tiempo', () => {
    const html = withNotes('<html><body><p>a</p><pre>&lt;/body&gt;</pre></body></html>');
    expect(html.match(/<script>/g)).toHaveLength(1);
    expect(html.endsWith('</script></body></html>')).toBe(true);
    expect(html).toContain("postMessage");
    expect(html.slice(html.indexOf('<script>') + 8, html.lastIndexOf('</script>'))).not.toMatch(/<\/script/i);
    expect(withNotes('<p>sin body</p>').startsWith('<p>sin body</p><script>')).toBe(true);
  });
  it('nada fuera de la carpeta de la página: ni subiendo, ni por un enlace simbólico, ni con otra llave', async () => {
    const { page } = await openLink(path.join(folder, 'mi plan.html'), '/Users/nadie') as any;
    const key = page.url.split('/')[2];
    expect((await request(`/pagina/${key}/..%2Fsecreto.env`)).status).toBe(404);
    expect((await request(`/pagina/${key}/atajo.env`)).status).toBe(404);
    expect((await request(`/pagina/${'0'.repeat(32)}/mi%20plan.html`)).status).toBe(404);
  });
});

describe('Markdown pages: code blocks and images', () => {
  const docs = path.join(base, 'docs'); mkdirSync(path.join(docs, 'img'), { recursive: true });
  const shots = path.join(base, 'shots'); mkdirSync(shots);
  writeFileSync(path.join(docs, 'img', 'sub.png'), 'SUB'); writeFileSync(path.join(shots, 'abs.png'), 'ABS');
  writeFileSync(path.join(shots, 'beside.png'), 'BESIDE'); writeFileSync(path.join(shots, 'notes.txt'), 'secret');
  const TREE = 'master\n└─ #18965  form\n   ├── a\t<b>\n   │  └─ c\n';
  const md = [
    '# Doc', '', '```ts', 'const a: number = 1 < 2 ? 1 : 2;', '```', '', '```', TREE + '```', '', '    indented  block', '',
    '![sub](img/sub.png) ![up](../shots/beside.png)', `![abs](${path.join(shots, 'abs.png')}) ![file](file://${path.join(shots, 'abs.png')}) ![home](~/shots/abs.png)`,
    '![pixel](https://tracker.example.com/p.gif?u=1&v=2) <img src="img/sub.png" alt="raw"> ![gone](img/missing.png) ![txt](../shots/notes.txt)', '',
  ].join('\n');
  writeFileSync(path.join(docs, 'doc.md'), md);
  // the server resolves ~/ with the Mac's home: here, the test's folder
  const served = async () => {
    const { page } = await openLink(path.join(docs, 'doc.md'), base) as any;
    const home = process.env.HOME; process.env.HOME = base;
    try { return { page, p: await request(page.url) }; } finally { process.env.HOME = home; }
  };

  it('code keeps its whitespace and tree glyphs, scrolls sideways in a font with box drawing, and only blocks with a language are highlighted', async () => {
    const html = await markdownPage(md, 'doc.md');
    expect(html).toContain('<pre><code class="language-ts">const a: number = 1 &lt; 2 ? 1 : 2;\n</code></pre>');
    expect(html).toContain('<pre><code>master\n└─ #18965  form\n   ├── a\t&lt;b&gt;\n   │  └─ c\n</code></pre>');
    expect(html).toContain('<pre><code>indented  block\n</code></pre>');
    expect(html).toMatch(/pre\{[^}]*overflow-x:auto[^}]*white-space:pre[^}]*tab-size:4/);
    expect(html).toMatch(/code\{[^}]*font-family:Menlo,/);
    expect(html).toContain('highlight.min.js'); expect(html).toContain('github-dark.min.css');
    expect(html).toContain(`querySelectorAll('pre code[class*="language-"]')`);
    const plain = await markdownPage('```\n' + TREE + '```\n', 'tree.md');
    expect(plain).not.toContain('highlight.min.js');
    expect(PAGE_CSP.split('; ').find(d => d.startsWith('script-src '))).toContain('https://cdn.jsdelivr.net');
  });
  it('images: one below the folder uses the page\'s key, any other of the Mac a key for that image only, a remote one is never loaded', async () => {
    const { page, p } = await served();
    const key = page.url.split('/')[2];
    expect(p.text).toContain('<img src="img/sub.png" alt="sub">');
    expect(p.text).toContain('<img src="img/sub.png" alt="raw">');
    expect((await request(page.url.replace('doc.md', 'img/sub.png'))).text).toBe('SUB');
    const own = [...p.text.matchAll(/<img src="(\/pagina\/([0-9a-f]{32})\/[^"]+)" alt="(\w+)">/g)].map(m => ({ alt: m[3], url: m[1], key: m[2] }));
    expect(own.map(o => o.alt)).toEqual(['up', 'abs', 'file', 'home']);
    expect(own.every(o => o.key !== key)).toBe(true);
    expect(new Set(own.slice(1).map(o => o.key)).size).toBe(1);   // the same image, the same key
    expect((await request(own[0].url)).text).toBe('BESIDE');
    expect((await request(own[1].url)).text).toBe('ABS');
    expect((await request(own[1].url.replace('abs.png', 'beside.png'))).status).toBe(404);   // only that image
    expect((await request(own[1].url.replace('abs.png', 'notes.txt'))).status).toBe(404);
    expect(p.text).not.toMatch(/<img[^>]*tracker\.example\.com/);
    expect(p.text).toContain('<a class="remote-img" href="https://tracker.example.com/p.gif?u=1&amp;v=2" target="_blank" rel="noopener noreferrer"');
    expect(p.text).toContain('tracker.example.com');
    expect(p.text).toContain('<img src="img/missing.png" alt="gone">');   // missing: left as it was
    expect(p.text).toContain('<img src="../shots/notes.txt" alt="txt">');   // not an image: no key
    expect(PAGE_CSP.split('; ').find(d => d.startsWith('img-src '))).toBe("img-src 'self' data: blob:");
  });
  it('«Export HTML» puts the local images inside, keeps remote ones as images and highlights the same way', async () => {
    const out = await exportMarkdown(path.join(docs, 'doc.md'), base, async () => {});
    const html = readFileSync(out, 'utf8');
    expect(html).toContain(`<img src="data:image/png;base64,${Buffer.from('SUB').toString('base64')}" alt="sub">`);
    expect(html).toContain(`<img src="data:image/png;base64,${Buffer.from('ABS').toString('base64')}" alt="home">`);
    expect(html).toContain(`<img src="data:image/png;base64,${Buffer.from('BESIDE').toString('base64')}" alt="up">`);
    expect(html).toContain('<img src="https://tracker.example.com/p.gif?u=1&amp;v=2" alt="pixel">');
    expect(html).not.toContain('/pagina/');
    expect(html).toContain('highlight.min.js');
    expect(html).toContain('└─ #18965');
  });
  it('dwellers export with export_page_html: a path relative to their folder, its link back; not a .md, an error', async () => {
    const tools = (mcpReview(() => docs) as any).instance._registeredTools;
    const call = (args: unknown) => { const x = tools.export_page_html; return (x.handler ?? x.callback)(args, {}); };
    const ok = await call({ path: 'doc.md' });
    expect(ok.isError).toBeUndefined();
    expect(ok.content[0].text).toContain(path.join(realpathSync(docs), 'doc.html'));
    expect((await call({ path: 'img/sub.png' })).isError).toBe(true);
  });
});

describe('images of the Mac in the game', () => {
  const photos = path.join(base, 'fotos'); mkdirSync(photos);
  writeFileSync(path.join(photos, 'captura.png'), 'PNG'); writeFileSync(path.join(photos, 'vecina.png'), 'PNG');
  writeFileSync(path.join(photos, 'nota.txt'), 'text'); writeFileSync(path.join(photos, 'foto.heic'), 'HEIC');
  it('a link to an image opens in the «Página» window, with a key that serves that image only', async () => {
    const { page } = await openLink(path.join(photos, 'captura.png'), '/Users/nadie') as any;
    expect(page).toMatchObject({ title: 'captura.png', path: path.join(realpathSync(photos), 'captura.png') });
    const p = await request(page.url);
    expect([p.status, p.type, p.csp]).toEqual([200, 'image/png', PAGE_CSP]);
    expect((await request(page.url.replace('captura.png', 'vecina.png'))).status).toBe(404);
    expect((await request(page.url.replace('captura.png', 'nota.txt'))).status).toBe(404);
  });
  it('thumbnails: only images the game draws (not text, not HEIC, not a folder)', async () => {
    expect(await imageThumbnail(`file://${path.join(photos, 'captura.png')}`, '/Users/nadie')).toMatch(/^\/pagina\/[0-9a-f]{32}\/captura\.png$/);
    expect(await imageThumbnail(path.join(photos, 'nota.txt'), '/Users/nadie')).toBeNull();
    expect(await imageThumbnail(path.join(photos, 'foto.heic'), '/Users/nadie')).toBeNull();
    expect(await imageThumbnail(path.join(photos, 'falta.png'), '/Users/nadie')).toBeNull();
    expect(await imageThumbnail('relativa.png', '/Users/nadie')).toBeNull();
  });
  it('an image beside a page uses the page folder\'s key; a page beside an image gets the folder\'s', async () => {
    writeFileSync(path.join(folder, 'grafica.png'), 'PNG');
    const page = (await openLink(path.join(folder, 'mi plan.html'), '/Users/nadie') as any).page.url.split('/')[2];
    expect((await imageThumbnail(path.join(folder, 'grafica.png'), '/Users/nadie'))!.split('/')[2]).toBe(page);
    writeFileSync(path.join(photos, 'informe.html'), '<p>x</p>');
    const img = (await imageThumbnail(path.join(photos, 'captura.png'), '/Users/nadie'))!.split('/')[2];
    const lower = (await openLink(path.join(photos, 'informe.html'), '/Users/nadie') as any).page.url.split('/')[2];
    expect(lower).not.toBe(img);
    expect((await request(`/pagina/${lower}/vecina.png`)).status).toBe(200);
  });
});

describe('text and code files of the Mac in the game', () => {
  const code = path.join(base, 'codigo'); mkdirSync(code);
  writeFileSync(path.join(code, 'app.ts'), 'const a = 1;\nif (a < 2 && "x") {}\n</pre><script>alert(1)</script>\n');
  writeFileSync(path.join(code, 'informe.html'), '<p>informe</p>');
  writeFileSync(path.join(code, 'huge.log'), ('a line of a huge log that goes on\n').repeat(Math.ceil(2 * 1024 * 1024 / 34)));
  it('a .ts link opens in the game (its editor option stays), escaped, numbered, at its line', async () => {
    expect(await linkKind(path.join(code, 'app.ts'), '/Users/nadie')).toEqual({ juego: true, mac: 'editor' });
    const { page } = await openLink(path.join(code, 'app.ts') + ':2', '/Users/nadie') as any;
    expect(page).toMatchObject({ title: 'app.ts', path: path.join(realpathSync(code), 'app.ts') });
    expect(page.url).toMatch(/^\/pagina\/[0-9a-f]{32}\/app\.ts#L2$/);
    const p = await request(page.url.split('#')[0]);
    expect([p.status, p.type, p.csp]).toEqual([200, 'text/html; charset=utf-8', PAGE_CSP]);
    expect(p.text).toContain('<span class="l" id="L2">if (a &lt; 2 &amp;&amp; &quot;x&quot;) {}</span>');
    expect(p.text).toContain('&lt;/pre&gt;&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(p.text).not.toContain('id="L4"');
    expect(p.text.match(/<script>/g)).toHaveLength(1);   // only the notes layer
    expect((await request(page.url.replace(/app\.ts.*/, 'informe.html'))).status).toBe(404);   // its key serves that file only
  });
  it('an .html link does not change: the page itself, with its folder\'s key', async () => {
    expect(await linkKind(path.join(code, 'informe.html'), '/Users/nadie')).toEqual({ juego: true, mac: 'web' });
    const { page } = await openLink(path.join(code, 'informe.html'), '/Users/nadie') as any;
    expect((await request(page.url)).text.startsWith('<p>informe</p><script>')).toBe(true);
    expect((await request(page.url.replace('informe.html', 'app.ts'))).text).toBe('const a = 1;\nif (a < 2 && "x") {}\n</pre><script>alert(1)</script>\n');
  });
  it('a 2 MB file shows its first lines only, and says so', async () => {
    const { page } = await openLink(path.join(code, 'huge.log'), '/Users/nadie') as any;
    const p = await request(page.url);
    expect(p.status).toBe(200);
    expect(p.text).toMatch(/<div class="cap">[^<]*512 KB[^<]*2\.0 MB/);
    expect(p.text.length).toBeLessThan(TEXT_CAP * 3);
    expect(p.text).not.toContain(`id="L${Math.floor(TEXT_CAP / 34) + 1}"`);
    expect(p.text).toContain(`<span class="l" id="L${Math.floor(TEXT_CAP / 34)}">a line of a huge log that goes on</span>`);
  });
});

describe('existingPages', () => {
  it('solo las que siguen en el Mac (las de un worktree quitado, no)', async () => {
    const { existingPages } = await import('./localPages.ts');
    const { mkdtempSync, writeFileSync } = await import('node:fs');
    const os = await import('node:os'); const path = await import('node:path');
    const d = mkdtempSync(path.join(os.tmpdir(), 'paginas-'));
    writeFileSync(path.join(d, 'plan.html'), '<p>plan</p>');
    expect(await existingPages([path.join(d, 'plan.html'), path.join(d, 'quitada', 'plan.html'), 42], os.homedir())).toEqual([path.join(d, 'plan.html')]);
  });
  it('con cuándo se cambió cada una por última vez', async () => {
    const { pagesUpdated } = await import('./localPages.ts');
    const { mkdtempSync, writeFileSync, utimesSync } = await import('node:fs');
    const os = await import('node:os'); const path = await import('node:path');
    const d = mkdtempSync(path.join(os.tmpdir(), 'paginas-'));
    writeFileSync(path.join(d, 'plan.html'), '<p>plan</p>');
    const when = new Date('2026-11-10T09:30:00Z');
    utimesSync(path.join(d, 'plan.html'), when, when);
    expect(await pagesUpdated([path.join(d, 'plan.html'), path.join(d, 'quitada.html')], os.homedir())).toEqual({ [path.join(d, 'plan.html')]: when.getTime() });
  });
});
