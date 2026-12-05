import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  hexaSearchUrl,
  hexaTitle,
  hexaTitleUrl,
  matchHexaResults,
  normalizeHexaTitle,
} from '../src/lib/hexa.js';

const film = {
  type: 'movie',
  year: 1994,
  titles: ['The Shawshank Redemption', 'Skazani na Shawshank', 'Sueño de fuga'],
};
const movie = (patch = {}) => ({
  id: 278,
  title: 'Skazani na Shawshank',
  original_title: 'The Shawshank Redemption',
  release_date: '1994-09-23',
  ...patch,
});

test('dane Filmwebu: kolejność, przycinanie i deduplikacja tytułów', () => {
  assert.deepEqual(hexaTitle({
    entityName: 'film',
    originalTitle: { title: ' Alien ' },
    title: { title: ' Obcy ' },
    internationalTitle: { title: 'Alien' },
    year: 1979,
    otherYear: 1980,
  }), { type: 'movie', year: 1979, titles: ['Alien', 'Obcy'] });
  assert.deepEqual(hexaTitle({
    entityName: 'film',
    originalTitle: { title: film.titles[0] },
    title: { title: film.titles[1] },
    internationalTitle: { title: film.titles[2] },
    year: 1994,
  }), film);
});

test('serial i program TV bez polskiego tytułu otrzymują typ tv', () => {
  for (const entityName of ['serial', 'tvshow']) {
    assert.deepEqual(hexaTitle({
      entityName, originalTitle: { title: 'Breaking Bad' }, year: 2008, otherYear: 2013,
    }), { type: 'tv', year: 2008, titles: ['Breaking Bad'] });
  }
  for (const entityName of ['videogame', 'person', 'movie', 'tv', '', null]) {
    assert.equal(hexaTitle({ entityName, title: { title: 'Alien' }, year: 1979 }), null);
  }
  assert.equal(hexaTitle(null), null);
  assert.equal(hexaTitle(undefined), null);
});

test('odrzuca niepoprawne i zbyt długie aliasy bez obcinania tytułu', () => {
  assert.equal(hexaTitle({ entityName: 'film' }), null);
  assert.equal(hexaTitle({ entityName: 'film', title: { title: ' -- !! ' } }), null);
  assert.equal(hexaTitle({ entityName: 'film', title: { title: 123 } }), null);
  assert.equal(hexaTitle({ entityName: 'film', title: { title: 'x'.repeat(301) } }), null);
  assert.deepEqual(hexaTitle({
    entityName: 'film',
    originalTitle: { title: 'x'.repeat(301) },
    title: { title: ' Alien ' },
    internationalTitle: { title: '' },
  }), { type: 'movie', year: null, titles: ['Alien'] });
  assert.equal(hexaTitle({ entityName: 'film', title: { title: 'x'.repeat(300) } }).titles[0].length, 300);
});

test('rok to liczba całkowita początku produkcji w zakresie 1800–9999', () => {
  for (const year of [1800, 1994, 9999]) {
    assert.equal(hexaTitle({ entityName: 'film', title: { title: 'Film' }, year }).year, year);
  }
  for (const year of [1799, 10000, 1994.5, '1994', null, undefined, NaN, Infinity]) {
    assert.equal(hexaTitle({ entityName: 'serial', title: { title: 'Serial' }, year, otherYear: 2013 }).year, null);
  }
});

test('normalizacja zachowuje cyfry, granice słów i alfabety niełacińskie', () => {
  assert.equal(normalizeHexaTitle('  ŁÓDŹ: Amélie – 2001!  '), 'lodz amelie 2001');
  assert.equal(normalizeHexaTitle('Schindler’s List'), normalizeHexaTitle("Schindler's List"));
  assert.equal(normalizeHexaTitle('Spider-Man'), normalizeHexaTitle('Spider Man'));
  assert.equal(normalizeHexaTitle('千と千尋の神隠し'), '千と千尋の神隠し');
  assert.notEqual(normalizeHexaTitle('が'), normalizeHexaTitle('か'));
  assert.notEqual(normalizeHexaTitle('The Rapist'), normalizeHexaTitle('Therapist'));
  assert.notEqual(normalizeHexaTitle('2001'), normalizeHexaTitle('2010'));
  for (const value of ['', '!? —', '\u0301', null, 123, undefined]) assert.equal(normalizeHexaTitle(value), '');
});

test('adres wyszukiwania ma stały host, koduje tytuł i zachowuje typ', () => {
  const url = new URL(hexaSearchUrl({ type: 'movie', year: null, titles: ['A & B / ? # 日本語'] }));
  assert.equal(url.origin, 'https://hexa.su');
  assert.equal(url.pathname, '/search');
  assert.equal(url.searchParams.get('q'), 'A & B / ? # 日本語');
  assert.equal(url.searchParams.get('type'), 'movie');
  assert.equal(url.hash, '');
  assert.equal(hexaSearchUrl({ type: 'tv', year: 2008, titles: ['Breaking Bad'] }),
    'https://hexa.su/search?q=Breaking+Bad&type=tv');
});

test('odrzuca niepoprawny opis wyszukiwania i dopasowania', () => {
  for (const descriptor of [
    null, {}, { ...film, type: 'person' }, { ...film, year: '1994' },
    { ...film, titles: [] }, { ...film, titles: [' Alien '] },
    { ...film, titles: ['Alien', 'Alien'] }, { ...film, titles: ['---'] },
    { ...film, titles: ['x'.repeat(301)] }, { ...film, titles: ['a', 'b', 'c', 'd'] },
  ]) {
    assert.equal(hexaSearchUrl(descriptor), null);
    assert.deepEqual(matchHexaResults(descriptor, [movie()]), { status: 'none' });
  }
});

test('adres filmu i serialu wymaga poprawnego typu i dodatniego bezpiecznego ID', () => {
  assert.equal(hexaTitleUrl('movie', 278), 'https://hexa.su/watch/movie/278');
  assert.equal(hexaTitleUrl('tv', 1396), 'https://hexa.su/details/tv/1396');
  for (const id of [0, -1, 1.5, '278', '1/../../movie/2', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(hexaTitleUrl('movie', id), null);
  }
  for (const type of ['film', 'serial', 'person', null]) assert.equal(hexaTitleUrl(type, 278), null);
});

test('dopasowuje każdy poprawny alias przy zgodnym roku i typie', () => {
  for (const title of film.titles) {
    assert.deepEqual(matchHexaResults(film, [movie({ title, original_title: undefined })]), {
      status: 'matched', id: 278, url: 'https://hexa.su/watch/movie/278',
    });
  }
  assert.equal(matchHexaResults(film, [movie({ media_type: 'movie' })]).status, 'matched');
  assert.deepEqual(matchHexaResults(
    { type: 'movie', year: 2001, titles: ['Amélie'] },
    [{ id: 194, original_title: 'Amelie', release_date: '2001-04-25' }],
  ), { status: 'matched', id: 194, url: 'https://hexa.su/watch/movie/194' });
});

test('TV używa nazw i daty pierwszej emisji, bez traktowania Filmweb ID jak TMDB ID', () => {
  const descriptor = hexaTitle({
    id: 430668, entityName: 'serial', originalTitle: { title: 'Breaking Bad' }, year: 2008, otherYear: 2013,
  });
  const result = { id: 1396, name: 'Breaking Bad', original_name: 'Breaking Bad', first_air_date: '2008-01-20' };
  assert.deepEqual(matchHexaResults(descriptor, [result]), {
    status: 'matched', id: 1396, url: 'https://hexa.su/details/tv/1396',
  });
  assert.equal(matchHexaResults(descriptor, [{ ...result, media_type: 'tv' }]).status, 'matched');
  assert.deepEqual(matchHexaResults(descriptor, [{
    id: 1396, title: 'Breaking Bad', release_date: '2008-01-20',
  }]), { status: 'none' });
  assert.deepEqual(matchHexaResults(descriptor, [{ ...result, first_air_date: '2013-01-20' }]), { status: 'none' });
});

test('inny rok, typ, niepoprawna data lub ID nie tworzą bezpośredniego dopasowania', () => {
  for (const patch of [
    { release_date: '1995-09-23' }, { release_date: '' }, { release_date: '1994' },
    { release_date: '1994-13-01' }, { release_date: '1994-02-29' }, { release_date: '1994-09-00' },
    { release_date: '1994-09-31' }, { media_type: 'tv' }, { media_type: 'person' },
    { media_type: null }, { media_type: undefined }, { id: '278' }, { id: 0 },
    { id: Number.MAX_SAFE_INTEGER + 1 }, { title: 'Different', original_title: 'Different' },
    { title: '---', original_title: '' },
  ]) {
    assert.deepEqual(matchHexaResults(film, [movie(patch)]), { status: 'none' }, JSON.stringify(patch));
  }
  assert.deepEqual(matchHexaResults({ ...film, year: null }, [movie()]), { status: 'none' });
  for (const results of [null, {}, [], [null, {}, 'invalid']]) {
    assert.deepEqual(matchHexaResults(film, results), { status: 'none' });
  }
});

test('deduplikuje to samo ID, lecz kilku pasujących tytułów nie rozstrzyga', () => {
  assert.deepEqual(matchHexaResults(film, [movie(), movie({ title: 'Sueño de fuga' })]), {
    status: 'matched', id: 278, url: 'https://hexa.su/watch/movie/278',
  });
  assert.deepEqual(matchHexaResults(film, [movie(), movie({ id: 1234 })]), { status: 'ambiguous' });
  assert.deepEqual(matchHexaResults(film, [movie(), movie({ id: 1234, release_date: '2020-01-01' })]), {
    status: 'matched', id: 278, url: 'https://hexa.su/watch/movie/278',
  });
});

test('rozpoznaje poprawną datę w roku przestępnym', () => {
  assert.equal(matchHexaResults({ ...film, year: 2000 }, [movie({ release_date: '2000-02-29' })]).status, 'matched');
  assert.equal(matchHexaResults({ ...film, year: 1900 }, [movie({ release_date: '1900-02-29' })]).status, 'none');
});
