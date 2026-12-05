// Buduje dodatek do dist/<chrome|firefox|safari>. Użycie: node scripts/build.mjs [--watch]
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'src');
const watch = process.argv.includes('--watch');

const ENTRIES = {
  content: 'content/index.js',
  background: 'background.js',
  'popup/popup': 'popup/popup.js',
  // NOSTR-OFF: 'app/app': 'app/app.js',
};
const STATIC = [
  'icons',
  'rules',
  'styles',
  'popup/popup.html',
  'popup/popup.css',
  // NOSTR-OFF: 'app/app.html',
  // NOSTR-OFF: 'app/app.css',
];
const DARK_PARTS = ['base.css', 'generated.css', 'fixes.css'];

const TARGETS = {
  chrome: (manifest) => ({ ...manifest, minimum_chrome_version: '111' }),
  firefox: (manifest) => ({
    ...manifest,
    // Firefox nie uruchamia service workerów dodatków — używa strony tła.
    background: { scripts: [manifest.background.service_worker] },
    browser_specific_settings: {
      gecko: {
        id: 'filmweb-enhancer@rkg-huwdu',
        strict_min_version: '128.0',
        // Dopasowanie Hexa przesyła tytuł do zewnętrznego API metadanych.
        data_collection_permissions: { required: ['websiteContent'] },
      },
    },
  }),
  safari: (manifest) => manifest,
};

async function buildTarget(name, adapt, bundles) {
  const out = join(root, 'dist', name);
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  for (const file of bundles) {
    const dest = join(out, file.path.slice(join(root, 'dist', '_bundle').length + 1));
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, file.contents);
  }
  // Zachowaj obfuskację dokładnie w postaci zapisanej w repozytorium.
  await cp(join(src, 'content', 'page-world.js'), join(out, 'page-world.js'));
  for (const item of STATIC) {
    await cp(join(src, item), join(out, item), { recursive: true });
  }
  const dark = await Promise.all(DARK_PARTS.map((part) => readFile(join(src, 'dark', part), 'utf8')));
  await writeFile(join(out, 'styles', 'dark.css'), dark.join('\n'));
  const manifest = JSON.parse(await readFile(join(src, 'manifest.json'), 'utf8'));
  await writeFile(join(out, 'manifest.json'), JSON.stringify(adapt(manifest), null, 2));
}

async function buildAll() {
  const result = await esbuild.build({
    entryPoints: Object.fromEntries(
      Object.entries(ENTRIES).map(([out, file]) => [out, join(src, file)]),
    ),
    outdir: join(root, 'dist', '_bundle'),
    bundle: true,
    format: 'iife',
    target: ['chrome111', 'firefox128', 'safari16.4'],
    write: false,
    logLevel: 'warning',
  });
  for (const [name, adapt] of Object.entries(TARGETS)) {
    await buildTarget(name, adapt, result.outputFiles);
  }
  console.log(`[build] ${new Date().toLocaleTimeString()} → dist/{${Object.keys(TARGETS)}}`);
}

await buildAll();

if (watch) {
  const { watch: fsWatch } = await import('node:fs');
  let timer;
  fsWatch(src, { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(() => buildAll().catch((err) => console.error(err.message)), 150);
  });
  console.log('[build] obserwuję src/ …');
}
