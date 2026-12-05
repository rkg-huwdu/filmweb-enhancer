// Eksport ocen i listy „chcę obejrzeć” do CSV i JSON.
import { KINDS } from './account.js';

const KIND_LABEL = { film: 'film', serial: 'serial', videogame: 'gra' };
const iso = (timestamp) => (timestamp ? new Date(timestamp).toISOString() : '');
const link = (kind, id) => `https://www.filmweb.pl/entityLink?entityName=${kind}&id=${id}`;

/**
 * Wiersze eksportu: najpierw oceny, potem lista „chcę obejrzeć”, w kolejności z Filmwebu.
 * @param {object} snapshot dane konta (lib/account.js)
 * @param {Map<number, [string, string, number|null]>} titles
 */
export function exportRows(snapshot, titles = new Map()) {
  const rows = [];
  const base = (list, kind, item) => {
    const [title = '', original = '', year = null] = titles.get(item.id) || [];
    return { list, kind: KIND_LABEL[kind], id: item.id, title, originalTitle: original, year, url: link(kind, item.id) };
  };
  for (const kind of KINDS) {
    for (const vote of snapshot?.ratings?.[kind] ?? []) {
      rows.push({
        ...base('oceny', kind, vote),
        rate: vote.rate,
        favorite: vote.favorite,
        viewDate: vote.viewDate,
        addedAt: iso(vote.timestamp),
      });
    }
  }
  for (const kind of KINDS) {
    for (const item of snapshot?.wantToSee?.[kind] ?? []) {
      rows.push({ ...base('chcę obejrzeć', kind, item), rate: null, favorite: false, viewDate: null, addedAt: iso(item.timestamp) });
    }
  }
  return rows;
}

const COLUMNS = [
  ['lista', 'list'],
  ['rodzaj', 'kind'],
  ['id', 'id'],
  ['tytuł', 'title'],
  ['tytuł oryginalny', 'originalTitle'],
  ['rok', 'year'],
  ['ocena', 'rate'],
  ['ulubiony', 'favorite'],
  ['data obejrzenia', 'viewDate'],
  ['dodano', 'addedAt'],
  ['adres', 'url'],
];

function cell(value) {
  if (value === null || value === undefined || value === false) return '';
  if (value === true) return 'tak';
  let text = String(value);
  // Arkusze kalkulacyjne traktują takie początki jako formuły — tytuł nie może nią być.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** CSV (RFC 4180) ze znacznikiem BOM, żeby Excel poprawnie odczytał polskie znaki. */
export function toCsv(rows) {
  const lines = [COLUMNS.map(([label]) => label).join(',')];
  for (const row of rows) lines.push(COLUMNS.map(([, key]) => cell(row[key])).join(','));
  return `﻿${lines.join('\r\n')}\r\n`;
}

export function toJson(snapshot, rows) {
  return JSON.stringify(
    { user: snapshot.user, exportedAt: new Date().toISOString(), dataFrom: iso(snapshot.savedAt), items: rows },
    null,
    2,
  );
}

export function exportFileName(user, extension, date = new Date()) {
  const safe = String(user || 'konto').replace(/[^\p{L}\p{N}_.-]/gu, '_');
  return `filmweb-${safe}-${date.toISOString().slice(0, 10)}.${extension}`;
}

/** Krótki opis zawartości konta na stronę ustawień dodatku. */
export function accountSummary(snapshot) {
  const count = (lists) => KINDS.reduce((sum, kind) => sum + (lists?.[kind]?.length ?? 0), 0);
  return { ratings: count(snapshot?.ratings), wantToSee: count(snapshot?.wantToSee) };
}
