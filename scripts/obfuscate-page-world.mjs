import { readFile, rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import JavaScriptObfuscator from 'javascript-obfuscator';

const root = fileURLToPath(new URL('../', import.meta.url));
const generated = '/* Generated: npm run obfuscate:ads */';

// Stały seed i przypięta wersja narzędzia zapewniają powtarzalny wynik.
export function obfuscatePageWorld(source) {
  if (source.startsWith(generated)) {
    throw new Error('Podaj czytelne źródło, nie wcześniej wygenerowany plik.');
  }
  new Script(source);
  const result = JavaScriptObfuscator.obfuscate(source, {
    target: 'browser-no-eval',
    seed: 481516,
    compact: true,
    identifierNamesGenerator: 'hexadecimal',
    renameGlobals: true,
    renameProperties: false,
    controlFlowFlattening: true,
    controlFlowFlatteningThreshold: 1,
    deadCodeInjection: true,
    deadCodeInjectionThreshold: 1,
    numbersToExpressions: true,
    simplify: true,
    splitStrings: true,
    splitStringsChunkLength: 3,
    stringArray: true,
    stringArrayThreshold: 1,
    stringArrayEncoding: ['rc4'],
    stringArrayCallsTransform: true,
    stringArrayCallsTransformThreshold: 1,
    stringArrayIndexShift: true,
    stringArrayRotate: true,
    stringArrayShuffle: true,
    stringArrayWrappersCount: 5,
    stringArrayWrappersChainedCalls: true,
    stringArrayWrappersParametersMaxCount: 5,
    stringArrayWrappersType: 'function',
    transformObjectKeys: true,
    unicodeEscapeSequence: false,
    sourceMap: false,
    selfDefending: false,
    debugProtection: false,
    debugProtectionInterval: 0,
    disableConsoleOutput: false,
  });
  // Dekodery również muszą pozostać lokalne: skrypt działa w świecie MAIN.
  const output = `${generated}\n(()=>{${result.getObfuscatedCode()}})();\n`;
  new Script(output);
  return output;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || args[0]?.startsWith('-')) {
    throw new Error('Użycie: npm run obfuscate:ads -- [ścieżka-do-czytelnego-źródła.js]');
  }
  const input = resolve(root, args[0] || '.private/page-world.source.js');
  const output = resolve(root, 'src/content/page-world.js');
  if (input === output) throw new Error('Plik wejściowy nie może być plikiem wynikowym.');
  const source = await readFile(input, 'utf8').catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    throw new Error('Brak czytelnego źródła. Umieść je w .private/page-world.source.js lub podaj jego ścieżkę.');
  });
  const protectedSource = obfuscatePageWorld(source);
  const temporary = `${output}.tmp`;
  await writeFile(temporary, protectedSource);
  await rename(temporary, output);
  console.log(`[obfuscate] src/content/page-world.js (${Buffer.byteLength(protectedSource)} bajtów)`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
