import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyVote, applyWant, shortcutAction, titleFromPath, voteBody, wantBody, xsrfToken } from '../src/lib/actions.js';

test('żądania: ocena i chcę obejrzeć', () => {
  assert.deepEqual(voteBody(1048, 'film', 9), { entity: 1048, rate: 9, entityName: 'film' });
  assert.equal(voteBody(1048, 'film', 0), null);
  assert.equal(voteBody(1048, 'film', 11), null);
  assert.equal(voteBody(1048, 'person', 5), null);
  assert.equal(voteBody(-1, 'film', 5), null);
  assert.deepEqual(wantBody(7, 'serial'), { entity: 7, level: 3, entityName: 'serial', follow: false });
  assert.equal(wantBody(7, 'x'), null);
});

test('żeton XSRF i tytuł ze ścieżki', () => {
  assert.equal(xsrfToken('a=1; XSRF-TOKEN=abc%3D123; b=2'), 'abc=123');
  assert.equal(xsrfToken('XSRF-TOKEN=%E0%A4%A'), '%E0%A4%A');
  assert.equal(xsrfToken('NOT-XSRF-TOKEN=x'), null);
  assert.equal(xsrfToken(''), null);
  assert.deepEqual(titleFromPath('/film/Skazani+na+Shawshank-1994-1048'), { id: 1048, kind: 'film' });
  assert.deepEqual(titleFromPath('/serial/Breaking+Bad-2008-430668/episodes'), { id: 430668, kind: 'serial' });
  assert.equal(titleFromPath('/person/Morgan+Freeman-93'), null);
  assert.equal(titleFromPath('/ranking/film'), null);
});

test('skróty klawiszowe', () => {
  const press = (key, extra = {}) => shortcutAction({ key, ...extra });
  assert.deepEqual(press('/'), { type: 'search' });
  assert.deepEqual(press('?'), { type: 'help' });
  assert.deepEqual(press('w'), { type: 'want' });
  assert.deepEqual(press('7'), { type: 'rate', rate: 7 });
  assert.deepEqual(press('0'), { type: 'rate', rate: 10 });
  assert.equal(press('7', { editing: true }), null);
  assert.equal(press('7', { ctrlKey: true }), null);
  assert.equal(press('w', { metaKey: true }), null);
  assert.equal(press('x'), null);
  assert.equal(press('Enter'), null);
});

test('dane konta po akcji', () => {
  const snapshot = {
    user: 'a',
    savedAt: 1,
    ratings: { film: [{ id: 1, rate: 5, timestamp: 1, viewDate: '2020-01-01', favorite: true }], serial: [], videogame: [] },
    wantToSee: { film: [{ id: 2, timestamp: 1, level: 3 }], serial: [], videogame: [] },
  };
  const rated = applyVote(snapshot, 2, 'film', 8, 99);
  assert.deepEqual(rated.ratings.film.map((vote) => [vote.id, vote.rate]), [[2, 8], [1, 5]]);
  assert.deepEqual(rated.wantToSee.film, []);
  assert.equal(snapshot.ratings.film.length, 1, 'oryginał bez zmian');
  const again = applyVote(rated, 1, 'film', 9, 100);
  assert.deepEqual(again.ratings.film[0], { id: 1, rate: 9, timestamp: 100, viewDate: '2020-01-01', favorite: true });
  assert.equal(again.ratings.film.length, 2);
  const wanted = applyWant(snapshot, 3, 'serial', 50);
  assert.deepEqual(wanted.wantToSee.serial, [{ id: 3, timestamp: 50, level: 3 }]);
  assert.equal(applyWant(snapshot, 2, 'film'), snapshot);
  assert.equal(applyVote(null, 1, 'film', 5), null);
  assert.equal(applyVote(snapshot, 1, 'film', 0), snapshot);
});
