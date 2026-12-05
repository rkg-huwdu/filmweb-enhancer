import assert from 'node:assert/strict';
import { test } from 'node:test';
import { badgeLabel, describeMinutes, filmIdFromPosterUrl, formatMinutes } from '../src/lib/duration.js';
import {
  darkDeclarations,
  isYellow,
  prefixSelector,
  softDeclarations,
  softSelector,
  splitSelectors,
} from '../src/lib/dark-rules.js';
import { accessLabel, applyMyServices, currentProviderIds, formatCount, formatRating, isGame, metaLine, names, summarizeVod } from '../src/lib/film-card.js';
import { nickFromHref, parseNick } from '../src/lib/users.js';
import { formatColor, mapBackground, mapText, parseColor, rewriteColors } from '../src/lib/dark-colors.js';

test('id tytułu z adresu plakatu', () => {
  assert.equal(filmIdFromPosterUrl('https://fwcdn.pl/fpo/10/48/1048/6925401_1.7.webp'), 1048);
  assert.equal(filmIdFromPosterUrl('https://fwcdn.pl/fpo/51/94/10065194/8250620.8.webp'), 10065194);
  assert.equal(filmIdFromPosterUrl('https://fwcdn.pl/ppo/01/76/176/449882.1.jpg'), null);
  assert.equal(filmIdFromPosterUrl(undefined), null);
});

test('zapis czasu trwania', () => {
  assert.equal(formatMinutes(142), '2h 22m');
  assert.equal(formatMinutes(120), '2h');
  assert.equal(formatMinutes(45), '45m');
  assert.equal(formatMinutes(0), null);
  assert.equal(formatMinutes(undefined), null);
  assert.equal(describeMinutes(142), '2 godz. 22 min');
  assert.equal(describeMinutes(45), '45 min');
});

test('plakietka: film a serial / program', () => {
  assert.deepEqual(badgeLabel({ duration: 142, entityName: 'film' }), {
    text: '2h 22m',
    title: 'Czas trwania: 2 godz. 22 min',
  });
  assert.deepEqual(badgeLabel({ duration: 45, entityName: 'serial' }), {
    text: '45m / odc.',
    title: 'Średni czas trwania odcinka: 45 min',
  });
  assert.equal(badgeLabel({ duration: 30, entityName: 'tvshow' }).text, '30m / odc.');
  assert.equal(badgeLabel({ duration: 0, entityName: 'film' }), null);
  assert.equal(badgeLabel(null), null);
});

test('rozpoznawanie nicków', () => {
  assert.equal(parseNick('  Jan_Kowalski '), 'Jan_Kowalski');
  assert.equal(parseNick('@zażółć'), 'zażółć');
  assert.equal(parseNick('https://www.filmweb.pl/user/Jan_Kowalski/films?page=2'), 'Jan_Kowalski');
  assert.equal(parseNick('filmweb.pl/user/a.b-c'), 'a.b-c');
  assert.equal(parseNick(''), null);
  assert.equal(parseNick('dwa słowa'), null);
  assert.equal(parseNick('<script>'), null);
  assert.equal(nickFromHref('/user/Body#friends'), 'Body');
  assert.equal(nickFromHref('/users/7be009f7-f36c-45ce-b12e-0b33d1e02026'), null);
  assert.equal(nickFromHref('/film/user/x'), null);
});

test('przeliczanie kolorów na tryb ciemny', () => {
  const hex = (value, mapper) => formatColor(mapper(parseColor(value)));
  assert.equal(hex('#fff', mapBackground), '#171717');
  assert.equal(hex('#000', mapBackground), '#000000');
  assert.equal(hex('#ffc200', mapBackground), '#ffc200'); // żółty marki zostaje
  assert.equal(hex('#fff', mapText), '#ffffff');
  assert.equal(hex('#000', mapText), '#ededed');
  assert.equal(rewriteColors('#fff url(a#fff.png) no-repeat', mapBackground), '#171717 url(a#fff.png) no-repeat');
  assert.equal(rewriteColors('rgba(255, 255, 255, .9)', mapBackground), 'rgba(23,23,23,0.9)');
  assert.equal(rewriteColors('255, 255, 255', mapBackground), '23, 23, 23');
  assert.equal(rewriteColors('transparent', mapBackground), 'transparent');
  assert.equal(rewriteColors('linear-gradient(white, #0000)', mapBackground), 'linear-gradient(#171717, #0000)');
});

test('reguły trybu ciemnego', () => {
  assert.deepEqual(
    darkDeclarations([
      ['background-color', 'rgb(255, 255, 255)', false],
      ['color', '#242424', true],
      ['margin', '0', false],
    ]),
    ['background-color:#171717', 'color:var(--fwe-ink,#d8d8d8)!important', '--fwe-ink:initial'],
  );
  assert.deepEqual(darkDeclarations([['color', '#242424', false]]), ['color:var(--fwe-ink,#d8d8d8)']);
  // Na żółtym tle wszystko jest czarne — także biały tekst serwisu i tekst potomków (przez --fwe-ink).
  const onYellow = ['color:#111!important', '--fwe-ink:#111', '--main-text-color:#111', '--secondary-text-color:#333'];
  assert.deepEqual(darkDeclarations([['background', '#ffc200', false], ['color', '#242424', false]]), onYellow);
  assert.deepEqual(darkDeclarations([['background-color', 'rgb(255, 217, 0)', false], ['color', '#fff', false]]), onYellow);
  assert.deepEqual(darkDeclarations([['background', '#e7a90f url(x.png) no-repeat', false]]), onYellow);
  // Gradient z żółtym to nie żółte tło; zielony przycisk zachowuje swój tekst.
  assert.deepEqual(darkDeclarations([['background', 'linear-gradient(#ffc200, #000)', false], ['color', '#242424', false]]), ['color:var(--fwe-ink,#d8d8d8)']);
  assert.deepEqual(darkDeclarations([['background', '#8fd19e', false], ['color', '#242424', false]]), ['--fwe-ink:initial']);
  // Ciemne tło wewnątrz żółtego elementu przywraca jasny tekst.
  assert.deepEqual(darkDeclarations([['background-color', '#000', false]]), ['--fwe-ink:initial']);
  for (const [hex, expected] of [['#ffc200', true], ['#ffd900', true], ['#e7a90f', true], ['#fff', false], ['#f04438', false], ['#36af4d', false], ['#fff8e0', false], ['#976103', false]]) {
    assert.equal(isYellow(parseColor(hex)), expected, hex);
  }
  assert.deepEqual(darkDeclarations([['--main-background-color', '#fff', false]]), ['--main-background-color:#171717']);
  assert.deepEqual(darkDeclarations([['background-color', '', false]]), []);
  // Przyciemnione tło bez własnego koloru tekstu dostaje jasny tekst „miękką” regułą.
  assert.deepEqual(softDeclarations([['background-color', '#fff', false]]), ['color:#d8d8d8']);
  assert.deepEqual(softDeclarations([['background-color', '#fff', false], ['color', '#ffc200', false]]), []);
  assert.deepEqual(softDeclarations([['background-color', '#ffc200', false]]), []);
  assert.deepEqual(softDeclarations([['background-color', '#000', false]]), []);
  assert.equal(softSelector('.x .y'), ':where(html.fwe-dark) .x .y');
  assert.equal(softSelector('html.mouse .x'), null);
  assert.deepEqual(splitSelectors('.a, .b:is(.c, .d) > e, [x="1,2"]'), ['.a', '.b:is(.c, .d) > e', '[x="1,2"]']);
  assert.equal(prefixSelector('html.mouse .x'), 'html.fwe-dark.mouse .x');
  assert.equal(prefixSelector(':root'), 'html.fwe-dark');
  assert.equal(prefixSelector('.x'), 'html.fwe-dark .x');
  assert.equal(prefixSelector('htmlish'), 'html.fwe-dark htmlish');
});

test('karta filmu: ocena, liczba ocen, wiersz opisu', () => {
  assert.equal(formatRating(8.77123), '8,8');
  assert.equal(formatRating(0), null);
  assert.equal(formatCount(989432), '989 tys.');
  assert.equal(formatCount(1_100_000), '1,1 mln');
  assert.equal(formatCount(347), '347');
  assert.equal(formatCount(0), null);
  assert.equal(
    metaLine({ title: { title: 'Skazani na Shawshank' }, originalTitle: { title: 'The Shawshank Redemption' }, year: 1994, duration: 142, entityName: 'film' }),
    'The Shawshank Redemption · 1994 · 2h 22m',
  );
  assert.equal(
    metaLine({ title: { title: 'Breaking Bad' }, originalTitle: { title: 'Breaking Bad' }, year: 2008, otherYear: 2013, duration: 45, entityName: 'serial' }),
    '2008–2013 · 45m / odc.',
  );
});

test('karta: gry bez VOD, nazwy z list API', () => {
  assert.equal(isGame({ entityName: 'videogame' }), true);
  assert.equal(isGame({ entityName: 'film' }), false);
  assert.equal(isGame({ entityName: 'serial' }), false);
  assert.equal(isGame(null), false);
  assert.equal(names([{ name: 'A' }, { name: { text: 'B' } }, {}, { name: 'C' }, { name: 'D' }]), 'A, B, C');
  assert.equal(names(undefined), '');
  assert.equal(
    metaLine({ originalTitle: { title: 'Wiedźmin 3: Dziki Gon' }, year: 2015, entityName: 'videogame' }),
    'Wiedźmin 3: Dziki Gon · 2015',
  );
});

test('karta filmu: dostępność w VOD', () => {
  assert.equal(accessLabel(undefined), 'w abonamencie');
  assert.equal(
    accessLabel([
      { rent: true, price: 1290 },
      { rent: true, price: 990 },
      { buy: true, price: 3990 },
    ]),
    'wypożyczenie 9,90 zł · zakup 39,90 zł',
  );
  assert.equal(accessLabel([{ free: true, price: 0 }]), 'za darmo');

  const providers = [
    { id: 2, displayName: 'Netflix', path: '/2_5.$.svg', order: 1 },
    { id: 11, displayName: 'Chili', path: '/11_2.$.svg', order: 9 },
    { id: 9, displayName: 'Apple TV', order: 4 },
  ];
  const now = Date.parse('2026-12-04T12:00:00');
  const offers = [
    { vodProvider: 11, link: 'https://pl.chili.com/x', payments: [{ rent: true, price: 990 }] },
    { vodProvider: 2, link: 'https://www.netflix.com/pl/title/1', start: '2016-01-06T00:00:00' },
    { vodProvider: 2, link: 'https://www.netflix.com/pl/title/duplikat' },
    { vodProvider: 9, link: 'javascript:alert(1)', payments: [{ buy: true, price: 3999 }] },
    { vodProvider: 9, link: 'https://tv.apple.com/x', end: '2020-01-01T00:00:00' },
    { vodProvider: 77, link: 'https://nieznany.example' },
    { vodProvider: 11, link: 'https://przyszlosc.example', start: '2027-01-01T00:00:00' },
  ];
  assert.deepEqual(
    summarizeVod(offers, providers, now).map((o) => [o.name, o.label, o.link, o.logo]),
    [
      ['Netflix', 'w abonamencie', 'https://www.netflix.com/pl/title/1', 'https://fwcdn.pl/vodp/2_5.1.svg'],
      ['Apple TV', 'zakup 39,99 zł', null, null],
      ['Chili', 'wypożyczenie 9,90 zł', 'https://pl.chili.com/x', 'https://fwcdn.pl/vodp/11_2.1.svg'],
    ],
  );
  assert.deepEqual(summarizeVod(null, providers), []);

  // Znacznik na plakacie: dostawcy z aktualną ofertą (bez przyszłych i wygasłych)
  assert.deepEqual(currentProviderIds(offers, now), [11, 2, 9, 77]);
  assert.deepEqual(currentProviderIds([{ vodProvider: 9, end: '2020-01-01T00:00:00' }, { vodProvider: 'x' }, null], now), []);
  assert.deepEqual(currentProviderIds(undefined), []);

  // Filtr „moje serwisy”
  const all = summarizeVod(offers, providers, now);
  assert.deepEqual(all.map((o) => o.id), [2, 9, 11]);
  assert.deepEqual(applyMyServices(all, [], true), { offers: all.map((o) => ({ ...o, mine: false })), hidden: 0 });
  const top = applyMyServices(all, [11], false);
  assert.deepEqual(top.offers.map((o) => [o.name, o.mine]), [['Chili', true], ['Netflix', false], ['Apple TV', false]]);
  assert.equal(top.hidden, 0);
  const only = applyMyServices(all, [11, 2, 12345], true);
  assert.deepEqual(only.offers.map((o) => o.name), ['Netflix', 'Chili']);
  assert.equal(only.hidden, 1);
  assert.deepEqual(applyMyServices(all, [12345], true), { offers: [], hidden: 3 });
});

test('obejrzane: plakietka i strony pomijane', async () => {
  const { watchedBadge, watchedPageSkipped } = await import('../src/lib/watched.js');
  assert.equal(watchedBadge(8), '✓ 8');
  assert.equal(watchedBadge(null), '✓');
  assert.equal(watchedBadge(11), '✓');
  assert.equal(watchedPageSkipped('/user/Zadra/films'), true);
  assert.equal(watchedPageSkipped('/my/votes'), true);
  assert.equal(watchedPageSkipped('/ranking/film'), false);
  assert.equal(watchedPageSkipped('/userzy'), false);
});
