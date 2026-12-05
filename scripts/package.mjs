// Pakuje dist/<przeglądarka> do plików zip dla sklepów z dodatkami.
// Użycie: npm run package  (najpierw buduje)
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(readFileSync(join(root, 'src', 'manifest.json'), 'utf8'));

for (const target of ['chrome', 'firefox']) {
  const dir = join(root, 'dist', target);
  if (!existsSync(join(dir, 'manifest.json'))) throw new Error(`Brak dist/${target} — uruchom npm run build.`);
  const zip = join(root, 'dist', `filmweb-enhancer-${target}-${version}.zip`);
  rmSync(zip, { force: true });
  // -X: bez atrybutów systemowych, żeby paczka była powtarzalna.
  execFileSync('zip', ['-r', '-X', '-q', zip, '.', '-x', '.DS_Store'], { cwd: dir });
  console.log(`[package] ${zip}`);
}
