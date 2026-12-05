// Generuje src/dark/generated.css: ciemne nadpisania kolorów wyliczone z bieżących
// arkuszy filmweb.pl. Uruchom ponownie (npm run gen:dark), gdy serwis zmieni wygląd.
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';
import { darkDeclarations, prefixSelector, softDeclarations, softSelector } from '../src/lib/dark-rules.js';

const ORIGIN = 'https://www.filmweb.pl';
const PAGES = [
  '/',
  '/films',
  '/serials',
  '/ranking/film',
  '/ranking/serial',
  '/film/Skazani+na+Shawshank-1994-1048',
  '/film/Skazani+na+Shawshank-1994-1048/discussion',
  '/film/Skazani+na+Shawshank-1994-1048/cast/actors',
  '/film/Skazani+na+Shawshank-1994-1048/opinie',
  '/serial/Breaking+Bad-2008-430668',
  '/serial/Breaking+Bad-2008-430668/episode/list',
  '/person/Morgan+Freeman-176',
  '/news',
  // Pojedynczy artykuł ma własne arkusze (treść, nagłówek, powiązane filmy), których lista newsów nie ładuje.
  '/news/Box+office+Polska%3A+%22Ebenezer%22+i+Igrzyska+%C5%9Bmierci%22+hitami+listopada-170004',
  '/reviews',
  '/vod',
  '/program-tv',
  '/games',
  '/awards',
  '/search?q=matrix',
  '/login',
  '/showtimes',
  '/trailers',
  '/user/Zadra',
];
const UA = 'Mozilla/5.0 (compatible; theme-generator)';
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'dark', 'generated.css');

async function get(url) {
  const response = await fetch(url, { headers: { 'user-agent': UA } });
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  return response.text();
}

function wrappers(rule) {
  const chain = [];
  for (let node = rule.parent; node && node.type === 'atrule'; node = node.parent) {
    chain.unshift(`@${node.name} ${node.params}`);
  }
  return chain;
}

const seen = new Set();
const blocks = [];

function collect(css) {
  postcss.parse(css).walkRules((rule) => {
    const chain = wrappers(rule);
    if (chain.some((at) => /^@(-webkit-)?keyframes|^@font-face|^@media print/.test(at))) return;
    const entries = [];
    rule.each((decl) => {
      if (decl.type === 'decl') entries.push([decl.prop, decl.value, Boolean(decl.important)]);
    });
    const emit = (selectors, decls) => {
      if (!decls.length || !selectors.length) return;
      const body = `${selectors.join(',')}{${decls.join(';')}}`;
      const block = chain.reduceRight((inner, at) => `${at}{${inner}}`, body);
      if (!seen.has(block)) {
        seen.add(block);
        blocks.push(block);
      }
    };
    emit(rule.selectors.map(prefixSelector), darkDeclarations(entries));
    emit(rule.selectors.map(softSelector).filter(Boolean), softDeclarations(entries));
  });
}

const ASSETS = 'https://fwcdn.pl/front/assets/';
const sheets = new Set();
const scripts = new Set();
const pending = [];

function addAssets(text, absolute) {
  const pattern = absolute
    ? /https:\/\/fwcdn\.pl\/front\/assets\/([\w-]+\.(?:css|js))/g
    : /["'`](?:\.\/|assets\/)?([\w-]+\.(?:css|js))["'`]/g;
  for (const [, file] of text.matchAll(pattern)) {
    const url = ASSETS + file;
    if (file.endsWith('.css')) sheets.add(url);
    else if (!scripts.has(url)) {
      scripts.add(url);
      pending.push(url);
    }
  }
}

for (const page of PAGES) {
  try {
    const html = await get(ORIGIN + page);
    addAssets(html, true);
    // Style wpisane bezpośrednio w dokument.
    for (const [, inline] of html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
      try {
        collect(inline);
      } catch {
        /* niepoprawny CSS w dokumencie — pomijamy */
      }
    }
  } catch (error) {
    console.warn(`[gen-dark] pomijam ${page}: ${error.message}`);
  }
}

// Część arkuszy serwis doładowuje dopiero ze skryptów (np. panel oceniania),
// więc przechodzimy też po grafie modułów JS i zbieramy wymienione w nich pliki CSS.
while (pending.length) {
  const batch = pending.splice(0, 16);
  await Promise.all(
    batch.map((url) =>
      get(url)
        .then((code) => addAssets(code, false))
        .catch(() => {}),
    ),
  );
}

for (const url of [...sheets].sort()) {
  try {
    collect(await get(url));
  } catch (error) {
    console.warn(`[gen-dark] pomijam ${url}: ${error.message}`);
  }
}

const header = `/* WYGENEROWANE przez scripts/gen-dark.mjs — nie edytuj ręcznie.\n   Poprawki wpisuj do src/dark/fixes.css. Arkuszy źródłowych: ${sheets.size}, modułów JS: ${scripts.size}. */\n`;
await writeFile(out, header + blocks.join('\n') + '\n');
console.log(`[gen-dark] ${sheets.size} arkuszy → ${blocks.length} reguł → ${out}`);
