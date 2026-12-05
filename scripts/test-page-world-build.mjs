import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = await readFile(join(root, 'src/content/page-world.js'), 'utf8');

for (const browser of ['chrome', 'firefox', 'safari']) {
  const target = `dist/${browser}/page-world.js`;
  assert.equal(await readFile(join(root, target), 'utf8'), source, `${browser}: skrypt musi być kopiowany bez zmian`);
  const files = await readdir(join(root, 'dist', browser), { recursive: true });
  assert.ok(!files.some((file) => file.endsWith('.map')), `${browser}: paczka nie może zawierać map źródeł`);
  assert.ok(!files.some((file) => file.includes('.private') || file.endsWith('.source.js')), `${browser}: paczka nie może zawierać prywatnego źródła`);
  console.log(`[test] ${target}`);
  const result = spawnSync(process.execPath, ['--test', 'test/page-world.test.mjs'], {
    cwd: root,
    env: { ...process.env, FWE_PAGE_WORLD_FILE: target },
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}
