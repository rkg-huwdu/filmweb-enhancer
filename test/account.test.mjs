import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ACCOUNT_KEY,
  ACCOUNT_TTL,
  ANONYMOUS_TTL,
  createAccountStore,
  indexSnapshot,
  isFresh,
  parseUser,
  parseVotes,
  parseWantToSee,
  viewDate,
} from '../src/lib/account.js';

test('oceny: obiekty z oceną i pary publiczne', () => {
  assert.deepEqual(
    parseVotes([
      { entity: 1048, rate: 10, viewDate: 20240131, timestamp: 1700000000000, favorite: true },
      { entity: 5, rate: 0, timestamp: 0 },
      { entity: -1, rate: 5 },
      [683, 1790000000000],
      ['x', 1],
      null,
    ]),
    [
      { id: 1048, rate: 10, timestamp: 1700000000000, viewDate: '2024-01-31', favorite: true },
      { id: 5, rate: null, timestamp: null, viewDate: null, favorite: false },
      { id: 683, rate: null, timestamp: 1790000000000, viewDate: null, favorite: false },
    ],
  );
  assert.deepEqual(parseVotes({ message: 'błąd' }), []);
  assert.deepEqual(parseVotes(null), []);
});

test('chcę obejrzeć, data obejrzenia, nick', () => {
  assert.deepEqual(parseWantToSee([{ entity: 7, timestamp: 5, level: 3 }, { entity: 0 }, [9, 4]]), [
    { id: 7, timestamp: 5, level: 3 },
    { id: 9, timestamp: 4, level: null },
  ]);
  assert.equal(viewDate(19991231), '1999-12-31');
  assert.equal(viewDate(20241340), null);
  assert.equal(viewDate(undefined), null);
  assert.equal(parseUser({ name: 'Jan_Kowalski' }), 'Jan_Kowalski');
  assert.equal(parseUser({ name: '<script>' }), null);
  assert.equal(parseUser(null), null);
});

test('świeżość: konto 6 h, brak logowania 10 min', () => {
  assert.equal(isFresh({ user: 'a', savedAt: 1000 }, 1000 + ACCOUNT_TTL - 1), true);
  assert.equal(isFresh({ user: 'a', savedAt: 1000 }, 1000 + ACCOUNT_TTL), false);
  assert.equal(isFresh({ user: null, savedAt: 1000 }, 1000 + ANONYMOUS_TTL - 1), true);
  assert.equal(isFresh({ user: null, savedAt: 1000 }, 1000 + ANONYMOUS_TTL), false);
  assert.equal(isFresh({ user: 'a', savedAt: 2000 }, 1000), false); // zegar cofnięty
  assert.equal(isFresh(undefined, 1), false);
});

function fakes(routes) {
  const calls = [];
  const data = new Map();
  let clock = 1_000_000;
  return {
    calls,
    data,
    tick: (ms) => { clock += ms; },
    deps: {
      now: () => clock,
      getJson: async (path) => {
        calls.push(path);
        const value = routes[path];
        return typeof value === 'function' ? value() : value ?? null;
      },
      storage: { get: async (key) => data.get(key), set: async (key, value) => { data.set(key, value); } },
    },
  };
}

const page = (from, count, make) => Array.from({ length: count }, (_, i) => make(from + i));

test('magazyn: stronicowanie, zapis, pamięć podręczna', async () => {
  const f = fakes({
    'logged/info': { name: 'Zadra' },
    'logged/vote/title/film?page=1': page(1, 100, (id) => ({ entity: id, rate: 7, timestamp: id })),
    'logged/vote/title/film?page=2': page(101, 30, (id) => ({ entity: id, rate: 8, timestamp: id })),
    'user/Zadra/want2see/serial?page=1': [{ entity: 900, timestamp: 1, level: 2 }],
  });
  const store = createAccountStore(f.deps);
  const [a, b] = await Promise.all([store.load(), store.load()]); // równoległe wywołania — jedno pobranie
  assert.equal(a, b);
  assert.equal(a.user, 'Zadra');
  assert.equal(a.ratings.film.length, 130);
  assert.deepEqual(a.wantToSee.serial, [{ id: 900, timestamp: 1, level: 2 }]);
  assert.deepEqual(a.ratings.videogame, []);
  assert.equal(f.calls.filter((path) => path === 'logged/info').length, 1);
  assert.ok(f.calls.includes('logged/vote/title/film?page=3'), 'czyta do pustej strony');
  assert.deepEqual(f.data.get(ACCOUNT_KEY), a);

  const index = indexSnapshot(a);
  assert.equal(index.rated.get(101), 8);
  assert.equal(index.rated.has(900), false);
  assert.equal(index.wanted.has(900), true);

  const before = f.calls.length;
  assert.equal((await store.load()).user, 'Zadra');
  assert.equal(f.calls.length, before, 'świeże dane nie są pobierane ponownie');
  f.tick(ACCOUNT_TTL);
  await store.load();
  assert.ok(f.calls.length > before, 'po upływie czasu dane są odświeżane');
  const again = f.calls.length;
  await store.load({ force: true });
  assert.ok(f.calls.length > again);
});

test('magazyn: trasa konta niedostępna — lista publiczna bez ocen', async () => {
  const f = fakes({
    'logged/info': { name: 'Zadra' },
    'user/Zadra/vote/film?page=1': [[10, 5], [11, 6]],
    'user/Zadra/want2see/film?page=1': [{ entity: 12, timestamp: 7, level: 3 }],
  });
  const snapshot = await createAccountStore(f.deps).load();
  assert.deepEqual(snapshot.ratings.film.map((vote) => [vote.id, vote.rate]), [[10, null], [11, null]]);
  assert.deepEqual(snapshot.wantToSee.film.map((item) => item.id), [12]);
});

test('magazyn: niezalogowany — null, bez pytania przy każdej stronie', async () => {
  const f = fakes({});
  const store = createAccountStore(f.deps);
  assert.equal(await store.load(), null);
  assert.deepEqual(f.calls, ['logged/info']);
  assert.equal(await store.load(), null);
  assert.equal(f.calls.length, 1);
  f.tick(ANONYMOUS_TTL);
  await store.load();
  assert.equal(f.calls.length, 2);
});

test('magazyn: powtarzająca się strona nie zapętla pobierania', async () => {
  const same = page(1, 100, (id) => ({ entity: id, rate: 5 }));
  const f = fakes({ 'logged/info': { name: 'a' } });
  f.deps.getJson = async (path) => {
    f.calls.push(path);
    if (path === 'logged/info') return { name: 'a' };
    return path.startsWith('logged/vote/title/film') ? same : null;
  };
  const snapshot = await createAccountStore(f.deps).load();
  assert.equal(snapshot.ratings.film.length, 100);
  assert.equal(f.calls.filter((path) => path.startsWith('logged/vote/title/film')).length, 2);
});

test('magazyn: błąd pobierania nie nadpisuje dobrych danych', async () => {
  let broken = false;
  const f = fakes({});
  f.deps.getJson = async (path) => {
    f.calls.push(path);
    if (path === 'logged/info') return { name: 'Zadra' };
    if (broken && path === 'logged/vote/title/film?page=2') throw new Error('HTTP 429');
    if (path === 'logged/vote/title/film?page=1') return page(1, 100, (id) => ({ entity: id, rate: 7 }));
    if (path === 'logged/vote/title/film?page=2') return page(101, 5, (id) => ({ entity: id, rate: 7 }));
    return path.startsWith('logged/vote/title/') ? [] : null;
  };
  const store = createAccountStore(f.deps);
  assert.equal((await store.load()).ratings.film.length, 105);
  broken = true;
  const after = await store.load({ force: true });
  assert.equal(after.ratings.film.length, 105, 'zwrócone poprzednie dane');
  assert.equal(f.data.get(ACCOUNT_KEY).ratings.film.length, 105, 'zapis nietknięty');
});

test('magazyn: niepełna lista z trasy konta jest uzupełniana z listy profilu', async () => {
  // Trasa konta oddaje strony po 50 i urywa się; profil ma wszystkie 230 tytułów.
  const f = fakes({
    'logged/info': { name: 'Zadra' },
    'logged/vote/title/film?page=1': page(1, 50, (id) => ({ entity: id, rate: 7 })),
    'logged/vote/title/film?page=2': page(51, 50, (id) => ({ entity: id, rate: 8 })),
    'user/Zadra/vote/film?page=1': page(1, 100, (id) => [id, id]),
    'user/Zadra/vote/film?page=2': page(101, 100, (id) => [id, id]),
    'user/Zadra/vote/film?page=3': page(201, 30, (id) => [id, id]),
    'user/Zadra/vote/film?page=4': [],
  });
  const film = (await createAccountStore(f.deps).load()).ratings.film;
  assert.equal(film.length, 230);
  assert.equal(film.find((vote) => vote.id === 60).rate, 8, 'ocena z trasy konta');
  assert.equal(film.find((vote) => vote.id === 200).rate, null, 'tytuł znany tylko z profilu');
});

test('magazyn: zmiana zalogowanej osoby unieważnia pamięć, wylogowanie ją czyści', async () => {
  const routes = { 'logged/info': { name: 'Ala' }, 'logged/vote/title/film?page=1': [{ entity: 1, rate: 9 }] };
  const f = fakes(routes);
  assert.equal((await createAccountStore(f.deps).load()).user, 'Ala');

  // Nowa karta: zalogowany jest ktoś inny, choć dane w pamięci są jeszcze świeże.
  routes['logged/info'] = { name: 'Ola' };
  routes['logged/vote/title/film?page=1'] = [{ entity: 2, rate: 3 }];
  const other = await createAccountStore(f.deps).load();
  assert.equal(other.user, 'Ola');
  assert.deepEqual(other.ratings.film.map((vote) => vote.id), [2]);

  // Kolejna karta po wylogowaniu: oceny znikają z pamięci.
  routes['logged/info'] = null;
  assert.equal(await createAccountStore(f.deps).load(), null);
  assert.deepEqual(Object.keys(f.data.get(ACCOUNT_KEY)).sort(), ['savedAt', 'user']);
});

test('magazyn: zmiana danych czeka na trwające odświeżanie', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const f = fakes({});
  f.deps.getJson = async (path) => {
    if (path === 'logged/info') return { name: 'Zadra' };
    if (path === 'logged/vote/title/film?page=1') {
      await gate;
      return [{ entity: 1, rate: 5 }];
    }
    return path.startsWith('logged/vote/title/') ? [] : null;
  };
  const store = createAccountStore(f.deps);
  const loading = store.load();
  const updating = store.update((saved) => ({ ...saved, ratings: { ...saved.ratings, film: [{ id: 2, rate: 8 }, ...saved.ratings.film] } }));
  release();
  await loading;
  const next = await updating;
  assert.deepEqual(next.ratings.film.map((vote) => vote.id), [2, 1]);
  assert.deepEqual(f.data.get(ACCOUNT_KEY).ratings.film.map((vote) => vote.id), [2, 1], 'odświeżenie nie skasowało zmiany');
  assert.equal(await createAccountStore(fakes({}).deps).update((saved) => saved), null);
});

test('magazyn: równoczesne zmiany nie nadpisują się', async () => {
  const f = fakes({ 'logged/info': { name: 'Zadra' }, 'logged/vote/title/film?page=1': [{ entity: 1, rate: 5 }] });
  const store = createAccountStore(f.deps);
  await store.load();
  const add = (id) => (saved) => ({ ...saved, ratings: { ...saved.ratings, film: [...saved.ratings.film, { id, rate: 8 }] } });
  await Promise.all([store.update(add(2)), store.update(add(3))]);
  assert.deepEqual(f.data.get(ACCOUNT_KEY).ratings.film.map((vote) => vote.id), [1, 2, 3]);
});
