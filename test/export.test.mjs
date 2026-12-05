import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accountSummary, exportFileName, exportRows, toCsv, toJson } from '../src/lib/export.js';
import { loadTitles, parseTitleInfo, TITLES_KEY } from '../src/lib/titles.js';

const snapshot = {
  user: 'Zadra',
  savedAt: Date.UTC(2026, 0, 2, 3, 4, 5),
  ratings: {
    film: [{ id: 1048, rate: 10, timestamp: Date.UTC(2024, 0, 31), viewDate: '2024-01-30', favorite: true }],
    serial: [{ id: 430668, rate: null, timestamp: null, viewDate: null, favorite: false }],
    videogame: [],
  },
  wantToSee: { film: [{ id: 7, timestamp: Date.UTC(2025, 5, 1), level: 3 }], serial: [], videogame: [] },
};
const titles = new Map([
  [1048, ['Skazani na Shawshank', 'The Shawshank Redemption', 1994]],
  [7, ['=SUMA(A1), "cudzysłów"', 'x', null]],
]);

test('eksport: wiersze, CSV i JSON', () => {
  const rows = exportRows(snapshot, titles);
  assert.deepEqual(rows.map((row) => [row.list, row.kind, row.id, row.rate]), [
    ['oceny', 'film', 1048, 10],
    ['oceny', 'serial', 430668, null],
    ['chcę obejrzeć', 'film', 7, null],
  ]);
  assert.equal(rows[0].url, 'https://www.filmweb.pl/entityLink?entityName=film&id=1048');

  const csv = toCsv(rows);
  assert.ok(csv.startsWith('﻿lista,rodzaj,id,tytuł,tytuł oryginalny,rok,ocena,ulubiony,data obejrzenia,dodano,adres\r\n'));
  const lines = csv.trimEnd().split('\r\n');
  assert.equal(lines.length, 4);
  assert.equal(
    lines[1],
    'oceny,film,1048,Skazani na Shawshank,The Shawshank Redemption,1994,10,tak,2024-01-30,2024-01-31T00:00:00.000Z,https://www.filmweb.pl/entityLink?entityName=film&id=1048',
  );
  assert.equal(lines[2], 'oceny,serial,430668,,,,,,,,https://www.filmweb.pl/entityLink?entityName=serial&id=430668');
  // Formuła unieszkodliwiona, przecinek i cudzysłów w cudzysłowie.
  assert.ok(lines[3].includes(`"'=SUMA(A1), ""cudzysłów"""`), lines[3]);

  const json = JSON.parse(toJson(snapshot, rows));
  assert.equal(json.user, 'Zadra');
  assert.equal(json.dataFrom, '2026-01-02T03:04:05.000Z');
  assert.equal(json.items.length, 3);
  assert.deepEqual(accountSummary(snapshot), { ratings: 2, wantToSee: 1 });
  assert.deepEqual(accountSummary(null), { ratings: 0, wantToSee: 0 });
  assert.equal(exportFileName('Za/dra', 'csv', new Date(Date.UTC(2026, 11, 5))), 'filmweb-Za_dra-2026-12-05.csv');
});

test('tytuły: krotka z odpowiedzi serwisu', () => {
  assert.deepEqual(parseTitleInfo({ title: ' Notting Hill ', originalTitle: 'Notting Hill', year: 1999 }), ['Notting Hill', 'Notting Hill', 1999]);
  assert.deepEqual(parseTitleInfo({ originalTitle: 'Behemoth!' }), ['Behemoth!', 'Behemoth!', null]);
  assert.equal(parseTitleInfo({}), null);
  assert.equal(parseTitleInfo(null), null);
});

test('tytuły: pobierane tylko brakujące, błędy do ponowienia', async () => {
  const data = new Map([[TITLES_KEY, { 1: ['A', 'A', 2000] }]]);
  const storage = { get: async (key) => data.get(key), set: async (key, value) => { data.set(key, structuredClone(value)); } };
  const asked = [];
  const progress = [];
  const fetchInfo = async (id) => {
    asked.push(id);
    if (id === 3) throw new Error('sieć');
    return { title: `T${id}`, year: 2001 };
  };
  const result = await loadTitles([1, 2, 3, 2], { fetchInfo, storage, onProgress: (done, total) => progress.push(`${done}/${total}`) });
  assert.deepEqual(asked.sort(), [2, 3]);
  assert.deepEqual([...result.keys()], [1, 2]);
  assert.deepEqual(progress.at(0), '1/3');
  assert.deepEqual(progress.at(-1), '3/3');
  assert.deepEqual(Object.keys(data.get(TITLES_KEY)), ['1', '2']);
  asked.length = 0;
  await loadTitles([1, 2, 3], { fetchInfo: async (id) => { asked.push(id); return null; }, storage });
  assert.deepEqual(asked, [3]);
});
