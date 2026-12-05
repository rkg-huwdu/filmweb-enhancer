import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext, Script } from 'node:vm';

const root = fileURLToPath(new URL('../', import.meta.url));
const filename = resolve(root, process.env.FWE_PAGE_WORLD_FILE || 'src/content/page-world.js');
const script = new Script(await readFile(filename, 'utf8'), { filename });
const evaluate = (context, code) => runInContext(code, context, { timeout: 1000 });

function start({ stored = null, storageError = false, before = '' } = {}) {
  const context = createContext(
    {
      localStorage: {
        getItem(key) {
          assert.equal(key, 'fwe:flags');
          if (storageError) throw new Error('Dostęp do localStorage zablokowany');
          return stored;
        },
      },
    },
    { codeGeneration: { strings: false, wasm: false } },
  );
  evaluate(context, 'window = globalThis');
  if (before) evaluate(context, before);
  const globals = new Set(evaluate(context, 'Object.getOwnPropertyNames(window)'));
  script.runInContext(context, { timeout: 1000 });
  return { context, globals };
}

test('blokowanie reklam jest domyślnie włączone przy braku ustawień', async () => {
  const { context } = start();
  assert.equal(evaluate(context, 'window === globalThis'), true);
  assert.equal(context.IRI_DA, true);
  assert.equal(await context.IRI.csa, false);

  const value = Object.getOwnPropertyDescriptor(context.IRI, 'csa');
  assert.equal(typeof value.get, 'function');
  assert.equal(typeof value.set, 'function');
  assert.equal(value.enumerable, true);
  assert.equal(value.configurable, false);

  const flag = Object.getOwnPropertyDescriptor(context, 'IRI_DA');
  assert.equal(flag.writable, false);
  assert.equal(flag.configurable, false);
});

test('wyłączenie blokowania nie tworzy ani nie zmienia właściwości strony', async () => {
  const options = { stored: '{"blockAds":false}' };
  const { context, globals } = start(options);
  assert.deepEqual(new Set(evaluate(context, 'Object.getOwnPropertyNames(window)')), globals);
  assert.equal(Object.hasOwn(context, 'IRI'), false);
  assert.equal(Object.hasOwn(context, 'IRI_DA'), false);

  const existing = start({
    ...options,
    before: 'window.IRI = { csa: Promise.resolve(true) }; window.IRI_DA = false;',
  }).context;
  assert.equal(await existing.IRI.csa, true);
  assert.equal(existing.IRI_DA, false);
  assert.equal(Object.getOwnPropertyDescriptor(existing.IRI, 'csa').writable, true);
  assert.equal(Object.getOwnPropertyDescriptor(existing, 'IRI').configurable, true);
});

test('uszkodzony lub niedostępny localStorage zachowuje blokowanie domyślne', async () => {
  for (const options of [{ stored: '{broken' }, { storageError: true }]) {
    const { context } = start(options);
    assert.equal(context.IRI_DA, true);
    assert.equal(await context.IRI.csa, false);
  }
});

test('zachowuje istniejący obiekt strony i jego niezwiązane właściwości', async () => {
  const { context } = start({
    before: `
      window.original = { globals: { ready: true }, marker: 7, csa: Promise.resolve(true) };
      window.IRI = window.original;
    `,
  });
  assert.equal(context.IRI, context.original);
  assert.equal(context.IRI.marker, 7);
  assert.equal(context.IRI.globals.ready, true);
  assert.equal(await context.IRI.csa, false);
});

test('przypisania i próby redefinicji nie przywracają reklam', async () => {
  const { context } = start();
  const original = context.IRI.csa;
  evaluate(context, '"use strict"; window.IRI.csa = Promise.resolve(true);');
  assert.equal(context.IRI.csa, original);
  assert.equal(await context.IRI.csa, false);
  assert.equal(evaluate(context, 'Reflect.set(window, "IRI_DA", false)'), false);
  assert.equal(context.IRI_DA, true);
  assert.equal(evaluate(context, 'Reflect.defineProperty(window.IRI, "csa", { value: true })'), false);
  assert.equal(evaluate(context, 'Reflect.defineProperty(window, "IRI", { value: {} })'), false);
});

test('podmiana obiektu strony zachowuje jego dane i nadal blokuje reklamy', async () => {
  const { context } = start();
  const promise = context.IRI.csa;
  evaluate(context, `
    window.replacement = { globals: { ready: true }, csa: Promise.resolve(true), marker: 9 };
    window.IRI = window.replacement;
  `);
  assert.equal(context.IRI, context.replacement);
  assert.equal(context.IRI.marker, 9);
  assert.equal(context.IRI.globals.ready, true);
  assert.equal(context.IRI.csa, promise);
  assert.equal(await context.IRI.csa, false);
  evaluate(context, 'window.IRI = window.IRI');
  assert.equal(context.IRI, context.replacement);
});

test('przypisanie wartości innych niż obiekt pozostawia działający obiekt strony', async () => {
  const { context } = start();
  const original = context.IRI;
  for (const candidate of ['null', 'undefined', '0', 'false', '"text"', '() => {}']) {
    evaluate(context, `window.IRI = ${candidate}`);
    assert.equal(context.IRI, original, candidate);
  }
  assert.equal(await context.IRI.csa, false);
});

test('odrzuca nowy obiekt, którego właściwości nie można zablokować', async () => {
  const { context } = start();
  const original = context.IRI;
  evaluate(context, `
    const rejected = {};
    Object.defineProperty(rejected, 'csa', { value: Promise.resolve(true), configurable: false });
    window.IRI = rejected;
  `);
  assert.equal(context.IRI, original);
  assert.equal(await context.IRI.csa, false);
});

test('wcześniej zablokowana flaga nie przerywa drugiego mechanizmu', async () => {
  const { context } = start({
    before: 'Object.defineProperty(window, "IRI_DA", { value: false, configurable: false });',
  });
  assert.equal(context.IRI_DA, false);
  assert.equal(await context.IRI.csa, false);
});

test('wcześniej zablokowany obiekt strony nie przerywa uruchomienia', async () => {
  const { context } = start({
    before: 'Object.defineProperty(window, "IRI", { value: { marker: 5 }, configurable: false });',
  });
  assert.equal(context.IRI_DA, true);
  assert.equal(context.IRI.marker, 5);
  assert.equal(await context.IRI.csa, false);
});

test('wcześniej zablokowana właściwość pozostawia działającą flagę', async () => {
  const { context } = start({
    before: `
      window.IRI = {};
      Object.defineProperty(window.IRI, 'csa', { value: Promise.resolve(true), configurable: false });
    `,
  });
  assert.equal(context.IRI_DA, true);
  assert.equal(await context.IRI.csa, true);
});

test('kod pomocniczy nie dodaje globalnych nazw do kontekstu strony', () => {
  const { context, globals } = start();
  const added = Array.from(evaluate(context, 'Object.getOwnPropertyNames(window)'))
    .filter((name) => !globals.has(name))
    .sort();
  assert.deepEqual(added, ['IRI', 'IRI_DA']);
});

test('działa przy zablokowanych eval i konstruktorze Function', async () => {
  const { context } = start();
  assert.throws(() => evaluate(context, 'eval("1")'), { name: 'EvalError' });
  assert.throws(() => evaluate(context, 'new Function("return 1")()'), { name: 'EvalError' });
  assert.equal(await context.IRI.csa, false);
});

test('powtórne uruchomienie zachowuje istniejącą blokadę', async () => {
  const { context } = start();
  const original = context.IRI;
  const promise = original.csa;
  script.runInContext(context, { timeout: 1000 });
  assert.equal(context.IRI, original);
  assert.equal(context.IRI.csa, promise);
  assert.equal(await context.IRI.csa, false);
  assert.equal(context.IRI_DA, true);
});
