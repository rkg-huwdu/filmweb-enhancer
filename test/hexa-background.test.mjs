import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createContext, Script } from 'node:vm';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));
const bundle = await build({
  absWorkingDir: root,
  entryPoints: ['src/background.js'],
  bundle: true,
  format: 'iife',
  write: false,
  logLevel: 'silent',
});
const script = new Script(bundle.outputFiles[0].text);
const title = { type: 'movie', year: 1994, titles: ['The Shawshank Redemption'] };
const message = { type: 'fwe:hexa-link', title };
const sender = { id: 'filmweb-enhancer-test', url: 'https://www.filmweb.pl/film/test-1048' };
const metadata = {
  results: [{ id: 278, title: 'The Shawshank Redemption', release_date: '1994-09-23' }],
  total_pages: 1,
};

function worker(fetchResult = async () => ({ ok: true, json: async () => metadata }), namespace = 'browser') {
  const calls = [];
  const listeners = [];
  const ignoredEvent = { addListener() {} };
  const api = {
    runtime: {
      id: sender.id,
      onInstalled: ignoredEvent,
      onStartup: ignoredEvent,
      onMessage: { addListener: (listener) => listeners.push(listener) },
    },
    storage: {
      sync: { get: async () => ({}), set: async () => {} },
      onChanged: ignoredEvent,
    },
    declarativeNetRequest: {
      getEnabledRulesets: async () => [],
      updateEnabledRulesets: async () => {},
    },
  };
  const context = createContext({
    [namespace]: api,
    URL,
    URLSearchParams,
    AbortController,
    setTimeout,
    clearTimeout,
    console,
    fetch: async (url, options) => {
      calls.push({ url: String(url), options });
      return fetchResult(url, options);
    },
  }, { codeGeneration: { strings: false, wasm: false } });
  script.runInContext(context, { timeout: 1000 });
  assert.equal(listeners.length, 1);

  function dispatch(input = message, origin = sender) {
    const responses = [];
    let reply;
    const response = new Promise((resolve) => { reply = resolve; });
    const keepAlive = listeners[0](input, origin, (value) => {
      const plain = value == null ? value : JSON.parse(JSON.stringify(value));
      responses.push(plain);
      reply(plain);
    });
    return { keepAlive, response, responses };
  }
  return { calls, dispatch };
}

for (const namespace of ['browser', 'chrome']) {
  test(`Hexa w tle: ${namespace} odpowiada asynchronicznie przez otwarty kanał`, { timeout: 1500 }, async () => {
    const harness = worker(undefined, namespace);
    const request = harness.dispatch();
    assert.equal(request.keepAlive, true);
    assert.deepEqual(request.responses, []);
    assert.deepEqual(await request.response, {
      status: 'matched', id: 278, url: 'https://hexa.su/watch/movie/278',
    });
    assert.equal(request.responses.length, 1);
    assert.equal(harness.calls.length, 1);
    const url = new URL(harness.calls[0].url);
    assert.equal(url.origin, 'https://theemoviedb.hexa.su');
    assert.equal(url.pathname, '/api/tmdb/search/movie');
    assert.equal(url.searchParams.get('query'), title.titles[0]);
  });
}

test('Hexa w tle: odrzuca obcych nadawców i domeny podszywające się pod Filmweb', () => {
  const harness = worker();
  for (const origin of [
    { ...sender, id: 'other-extension' },
    { ...sender, url: 'https://filmweb.pl.example.org/' },
    { ...sender, url: 'https://notfilmweb.pl/' },
    { ...sender, url: 'https://example.org/' },
    { ...sender, url: 'file:///filmweb.pl/' },
    { id: sender.id },
    {},
  ]) {
    const request = harness.dispatch(message, origin);
    assert.equal(request.keepAlive, false);
    assert.deepEqual(request.responses, [null]);
  }
  assert.equal(harness.calls.length, 0);
});

test('Hexa w tle: nieprawidłowe dane nie powodują zapytania do serwisu', { timeout: 1500 }, async () => {
  const harness = worker();
  for (const invalid of [undefined, {}, { ...title, type: 'videogame' }, { ...title, titles: ['x'.repeat(301)] }]) {
    const request = harness.dispatch({ ...message, title: invalid });
    assert.equal(await request.response, null);
  }
  assert.equal(harness.calls.length, 0);
});

test('Hexa w tle: niezwiązane wiadomości nie otrzymują odpowiedzi', () => {
  const harness = worker();
  for (const input of [null, {}, { type: 'another-feature' }]) {
    const request = harness.dispatch(input);
    assert.equal(request.keepAlive, undefined);
    assert.deepEqual(request.responses, []);
  }
  assert.equal(harness.calls.length, 0);
});

test('Hexa w tle: błąd sieci zwraca działający link do wyszukiwarki', { timeout: 1500 }, async () => {
  const harness = worker(async () => { throw new TypeError('Network unavailable'); });
  const request = harness.dispatch();
  assert.equal(request.keepAlive, true);
  assert.deepEqual(await request.response, {
    status: 'search',
    url: 'https://hexa.su/search?q=The+Shawshank+Redemption&type=movie',
  });
  assert.equal(harness.calls.length, 1);
});
