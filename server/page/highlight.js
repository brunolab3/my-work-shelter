// Syntax colors for a compare page (compare.ts), with highlight.js from the CDN: runs before the notes layer, and only
// wraps the code's text in spans, so each td.c keeps its exact text and notes.js still finds its quotes. Each hunk is
// highlighted as two streams, the old file (context and «−») and the new one (context and «+»), so a multi-line string
// or comment colors like in the file; a context line takes the new side's colors
(() => {
  if (!window.hljs) return;   // offline: the page stays as it was
  // the highlighted HTML of a stream, one per line: the spans still open at a line break are closed and opened again
  const byLine = html => {
    const lines = [], open = [];
    let line = '';
    for (const part of html.split(/(<span[^>]*>|<\/span>|\n)/)) {
      if (part === '\n') { lines.push(line + '</span>'.repeat(open.length)); line = open.join(''); }
      else if (part.startsWith('<span')) { open.push(part); line += part; }
      else if (part === '</span>') { open.pop(); line += part; }
      else line += part;
    }
    lines.push(line);
    return lines;
  };
  const paint = (cells, language) => {
    if (!cells.length) return [];
    const code = cells.map(c => c.code).join('\n');
    try { return byLine(hljs.highlight(code, { language, ignoreIllegals: true }).value); } catch { return []; }
  };
  for (const section of document.querySelectorAll('section[data-section]')) {
    const file = section.getAttribute('data-section').split('/').pop().toLowerCase();
    const language = [file.split('.').pop(), file].find(l => hljs.getLanguage(l));
    if (!language) continue;
    let hunk = [];
    const flush = () => {
      const old = hunk.filter(c => c.side !== 'add'), now = hunk.filter(c => c.side !== 'del');
      const colors = new Map();
      paint(old, language).forEach((h, i) => colors.set(old[i], h));
      paint(now, language).forEach((h, i) => colors.set(now[i], h));   // a context line: the new side wins
      for (const c of hunk) {
        const html = colors.get(c);
        if (html == null) continue;
        const span = document.createElement('span');
        span.innerHTML = html;
        if (span.textContent !== c.code) continue;   // never change what the line says
        c.nodes.forEach(n => n.remove());
        c.cell.append(...span.childNodes);
      }
      hunk = [];
    };
    for (const tr of section.querySelectorAll('tr')) {
      if (tr.classList.contains('hunk')) { flush(); continue; }
      const cell = tr.querySelector(':scope > td.c'), sign = cell && cell.querySelector(':scope > .s');
      if (!sign || tr.hasAttribute('data-shelter-finding')) continue;
      const nodes = [];
      for (let n = sign.nextSibling; n; n = n.nextSibling) nodes.push(n);
      hunk.push({ cell, nodes, code: nodes.map(n => n.textContent).join(''), side: tr.classList.contains('add') ? 'add' : tr.classList.contains('del') ? 'del' : '' });
    }
    flush();
  }
})();
