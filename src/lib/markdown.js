// Mały, bezpieczny Markdown dla wpisów bloga. Parser zwraca drzewo (bez HTML),
// a renderDom buduje z niego węzły DOM — treść z sieci nigdy nie trafia do innerHTML.

const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*)|(!?\[[^\]\n]*\]\([^)\s]+\))/g;

function safeUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null;
  } catch {
    return null;
  }
}

export function parseInline(text) {
  const out = [];
  let last = 0;
  for (const match of text.matchAll(INLINE)) {
    if (match.index > last) out.push({ type: 'text', text: text.slice(last, match.index) });
    const token = match[0];
    if (match[1]) out.push({ type: 'code', text: token.slice(1, -1) });
    else if (match[2]) out.push({ type: 'strong', children: parseInline(token.slice(2, -2)) });
    else if (match[3]) out.push({ type: 'em', children: parseInline(token.slice(1, -1)) });
    else {
      const image = token.startsWith('!');
      const [, label, href] = /^!?\[([^\]]*)\]\(([^)\s]+)\)$/.exec(token);
      const url = safeUrl(href);
      // Obrazków nie ładujemy automatycznie (zdradzałoby to adres IP czytelnika) — są linkami.
      if (url) out.push({ type: 'link', href: url, text: label || url, image });
      else out.push({ type: 'text', text: label });
    }
    last = match.index + token.length;
  }
  if (last < text.length) out.push({ type: 'text', text: text.slice(last) });
  return out;
}

export function parseMarkdown(source) {
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let i = 0;
  const collect = (test, strip) => {
    const items = [];
    while (i < lines.length && test.test(lines[i])) items.push(lines[i++].replace(strip, ''));
    return items;
  };
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
    } else if (line.startsWith('```')) {
      i += 1;
      const code = [];
      while (i < lines.length && !lines[i].startsWith('```')) code.push(lines[i++]);
      i += 1;
      blocks.push({ type: 'pre', text: code.join('\n') });
    } else if (/^#{1,6}\s/.test(line)) {
      const level = line.match(/^#+/)[0].length;
      blocks.push({ type: 'heading', level, children: parseInline(line.slice(level).trim()) });
      i += 1;
    } else if (/^(-{3,}|\*{3,})\s*$/.test(line)) {
      blocks.push({ type: 'hr' });
      i += 1;
    } else if (/^>\s?/.test(line)) {
      blocks.push({ type: 'quote', children: parseInline(collect(/^>\s?/, /^>\s?/).join(' ')) });
    } else if (/^[-*]\s+/.test(line)) {
      blocks.push({ type: 'ul', items: collect(/^[-*]\s+/, /^[-*]\s+/).map(parseInline) });
    } else if (/^\d+[.)]\s+/.test(line)) {
      blocks.push({ type: 'ol', items: collect(/^\d+[.)]\s+/, /^\d+[.)]\s+/).map(parseInline) });
    } else {
      const para = [];
      while (i < lines.length && lines[i].trim() && !/^(```|#{1,6}\s|>\s?|[-*]\s+|\d+[.)]\s+)/.test(lines[i])) {
        para.push(lines[i++]);
      }
      blocks.push({ type: 'p', children: parseInline(para.join('\n')) });
    }
  }
  return blocks;
}

function inlineDom(doc, nodes) {
  return nodes.map((node) => {
    if (node.type === 'text') return doc.createTextNode(node.text);
    if (node.type === 'link') {
      const a = doc.createElement('a');
      a.href = node.href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer nofollow';
      a.textContent = node.image ? `🖼 ${node.text}` : node.text;
      return a;
    }
    const el = doc.createElement(node.type);
    if (node.type === 'code') el.textContent = node.text;
    else el.append(...inlineDom(doc, node.children));
    return el;
  });
}

export function renderDom(source, doc = document) {
  const fragment = doc.createDocumentFragment();
  for (const block of parseMarkdown(source)) {
    let el;
    if (block.type === 'heading') {
      el = doc.createElement(`h${Math.min(block.level + 1, 6)}`); // h1 zostaje dla tytułu wpisu
      el.append(...inlineDom(doc, block.children));
    } else if (block.type === 'pre') {
      el = doc.createElement('pre');
      el.textContent = block.text;
    } else if (block.type === 'hr') {
      el = doc.createElement('hr');
    } else if (block.type === 'ul' || block.type === 'ol') {
      el = doc.createElement(block.type);
      for (const item of block.items) {
        const li = doc.createElement('li');
        li.append(...inlineDom(doc, item));
        el.append(li);
      }
    } else {
      el = doc.createElement(block.type === 'quote' ? 'blockquote' : 'p');
      el.append(...inlineDom(doc, block.children));
    }
    fragment.append(el);
  }
  return fragment;
}
