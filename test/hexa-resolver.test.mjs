import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHexaResolver } from '../src/lib/hexa-resolver.js';

const film = { type: 'movie', year: 1994, titles: ['The Shawshank Redemption'] };
const series = { type: 'tv', year: 2008, titles: ['Breaking Bad'] };
const movie = { id: 278, title: 'The Shawshank Redemption', release_date: '1994-09-23' };
const tv = { id: 1396, name: 'Breaking Bad', first_air_date: '2008-01-20' };
const response = (results = [], extra = {}) => ({ ok: true, json: async () => ({ results, total_pages: 1, ...extra }) });
const tick = () => new Promise((resolve) => setImmediate(resolve));

test('resolver korzysta ze stałego API, koduje tytuł i nie wysyła poświadczeń ani referrera', async () => {
  const title = 'Film & /?# = Zażółć';
  const resolve = createHexaResolver({
    fetchImpl: async (url, options) => {
      const parsed = new URL(url);
      assert.equal(parsed.origin, 'https://theemoviedb.hexa.su');
      assert.equal(parsed.pathname, '/api/tmdb/search/movie');
      assert.deepEqual(Object.fromEntries(parsed.searchParams), { language: 'pl-PL', query: title, page: '1', include_adult: 'false' });
      assert.equal(parsed.hash, '');
      assert.equal(options.credentials, 'omit');
      assert.equal(options.referrerPolicy, 'no-referrer');
      assert.equal(options.redirect, 'error');
      assert.equal(options.signal.aborted, false);
      return response([{ id: 123, title, release_date: '2020-01-02', url: 'https://unexpected.example/' }]);
    },
  });
  assert.deepEqual(await resolve({ type: 'movie', year: 2020, titles: [title] }), {
    status: 'matched', id: 123, url: 'https://hexa.su/watch/movie/123',
  });
});

test('bezpośredni wynik filmu prowadzi do playera, a serialu do wyboru odcinków', async () => {
  const resolve = createHexaResolver({ fetchImpl: async (url) => response([url.includes('/search/tv?') ? tv : movie]) });
  assert.deepEqual(await resolve(film), { status: 'matched', id: 278, url: 'https://hexa.su/watch/movie/278' });
  assert.deepEqual(await resolve(series), { status: 'matched', id: 1396, url: 'https://hexa.su/details/tv/1396' });
});

test('nierozstrzygnięte dopasowanie kończy się wyszukiwaniem bez kolejnego aliasu', async () => {
  let calls = 0;
  const resolve = createHexaResolver({ fetchImpl: async () => {
    calls += 1;
    return response([movie, { ...movie, id: 999 }]);
  } });
  const result = await resolve({ ...film, titles: [...film.titles, 'Skazani na Shawshank'] });
  assert.equal(result.status, 'search');
  assert.equal(new URL(result.url).origin, 'https://hexa.su');
  assert.equal(calls, 1);
});

test('brak wyniku uruchamia następny alias; dopasowanie przerywa kolejne zapytania', async () => {
  const queries = [];
  const resolve = createHexaResolver({ fetchImpl: async (url) => {
    queries.push(new URL(url).searchParams.get('query'));
    return response(queries.length === 1 ? [] : [movie]);
  } });
  const result = await resolve({ ...film, titles: ['Skazani na Shawshank', ...film.titles, 'Shawshank'] });
  assert.equal(result.id, 278);
  assert.deepEqual(queries, ['Skazani na Shawshank', 'The Shawshank Redemption']);
});

test('więcej stron uniemożliwia uznanie dopasowania za jednoznaczne', async () => {
  let calls = 0;
  const resolve = createHexaResolver({ fetchImpl: async () => {
    calls += 1;
    return response([movie], { total_pages: 2 });
  } });
  assert.equal((await resolve({ ...film, titles: [...film.titles, 'Drugi alias'] })).status, 'search');
  assert.equal(calls, 1);
});

test('brak total_pages jest dozwolony w pełnej odpowiedzi z dopasowaniem', async () => {
  const resolve = createHexaResolver({ fetchImpl: async () => response([movie], { total_pages: undefined }) });
  assert.equal((await resolve(film)).status, 'matched');
});

test('nieprawidłowy opis nie uruchamia żadnego żądania', async () => {
  let calls = 0;
  const resolve = createHexaResolver({ fetchImpl: async () => { calls += 1; return response(); } });
  for (const value of [
    null, undefined, {}, 'title', [],
    { ...film, type: 'film' }, { ...film, type: '../movie' },
    { ...film, year: undefined }, { ...film, year: 1799 }, { ...film, year: 10000 },
    { ...film, year: 2020.5 }, { ...film, year: NaN }, { ...film, year: '1994' },
    { ...film, titles: [] }, { ...film, titles: 'title' }, { ...film, titles: [''] },
    { ...film, titles: [' a '] }, { ...film, titles: ['a', 'a'] }, { ...film, titles: ['!?—'] },
    { ...film, titles: ['a', 'b', 'c', 'd'] }, { ...film, titles: ['x'.repeat(301)] },
    { ...film, titles: [123] },
  ]) assert.equal(await resolve(value), null);
  assert.equal(calls, 0);
});

test('tytuł bez roku dostaje wyszukiwanie bez zbędnych zapytań API', async () => {
  const resolve = createHexaResolver({ fetchImpl: async () => { assert.fail('Nie należy pytać API bez roku'); } });
  const result = await resolve({ ...film, year: null });
  assert.equal(result.status, 'search');
  assert.equal(new URL(result.url).searchParams.get('q'), film.titles[0]);
});

test('timeout przerywa żądanie i pozwala ponowić próbę zamiast utrwalać błąd', async () => {
  let calls = 0;
  let signal;
  const resolve = createHexaResolver({ timeoutMs: 15, fetchImpl: async (_, options) => {
    calls += 1;
    if (calls === 1) {
      signal = options.signal;
      return new Promise(() => {}); // test również transportu ignorującego abort
    }
    return response([movie]);
  } });
  assert.equal((await resolve(film)).status, 'search');
  assert.equal(signal.aborted, true);
  assert.equal((await resolve(film)).status, 'matched');
  assert.equal(calls, 2);
});

test('błędy HTTP, JSON, sieci i formatu kończą aliasy i nie trafiają do cache', async () => {
  const failures = [
    async () => ({ ok: false, json: async () => assert.fail('Nie czytaj błędnej odpowiedzi') }),
    async () => ({ ok: true, json: async () => { throw new SyntaxError('json'); } }),
    async () => { throw new Error('network'); },
    async () => ({ ok: true, json: async () => ({ results: null }) }),
    async () => response([movie], { total_pages: '1' }),
  ];
  for (const failure of failures) {
    let calls = 0;
    const resolve = createHexaResolver({ fetchImpl: async () => {
      calls += 1;
      return calls === 1 ? failure() : response([movie]);
    } });
    const input = { ...film, titles: [...film.titles, 'Skazani na Shawshank'] };
    assert.equal((await resolve(input)).status, 'search');
    assert.equal(calls, 1);
    assert.equal((await resolve(input)).status, 'matched');
    assert.equal(calls, 2);
  }
});

test('równoczesne żądania tego samego tytułu współdzielą pobranie', async () => {
  let calls = 0;
  let finish;
  const resolve = createHexaResolver({ fetchImpl: () => {
    calls += 1;
    return new Promise((done) => { finish = done; });
  } });
  const first = resolve(film);
  const second = resolve({ ...film, titles: [...film.titles] });
  await tick();
  assert.equal(calls, 1);
  finish(response([movie]));
  assert.deepEqual(await first, await second);
});

test('najwyżej dwa różne tytuły są pobierane równocześnie', async () => {
  const pending = [];
  let active = 0;
  let highest = 0;
  const resolve = createHexaResolver({ fetchImpl: () => {
    active += 1;
    highest = Math.max(highest, active);
    return new Promise((done) => pending.push(() => { active -= 1; done(response()); }));
  } });
  const work = ['A', 'B', 'C'].map((title) => resolve({ ...film, titles: [title] }));
  await tick();
  assert.equal(pending.length, 2);
  pending.shift()();
  await tick();
  assert.equal(pending.length, 2);
  for (const finish of pending) finish();
  await Promise.all(work);
  assert.equal(highest, 2);
});

test('trafienia wygasają po sześciu godzinach, brak wyniku po pięciu minutach', async () => {
  for (const [results, ttl] of [[[movie], 6 * 60 * 60 * 1000], [[], 5 * 60 * 1000]]) {
    let time = 0;
    let calls = 0;
    const resolve = createHexaResolver({ now: () => time, fetchImpl: async () => { calls += 1; return response(results); } });
    await resolve(film);
    time = ttl - 1;
    await resolve(film);
    assert.equal(calls, 1);
    time = ttl;
    await resolve(film);
    assert.equal(calls, 2);
  }
});

test('cache ma ograniczony rozmiar i zachowuje ostatnio używane tytuły', async () => {
  const queries = [];
  const resolve = createHexaResolver({ maxEntries: 2, fetchImpl: async (url) => {
    queries.push(new URL(url).searchParams.get('query'));
    return response();
  } });
  for (const title of ['A', 'B', 'A', 'C', 'A', 'B']) await resolve({ ...film, titles: [title] });
  assert.deepEqual(queries, ['A', 'B', 'C', 'B']);
});
