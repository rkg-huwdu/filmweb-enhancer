// Karta z informacjami o tytule (i dostępnością w VOD) po najechaniu na plakat.
import { filmIdFromPosterUrl } from '../lib/duration.js';
import { hexaSearchUrl, hexaTitle, hexaTitleUrl } from '../lib/hexa.js';
import { api } from '../lib/settings.js';
import { actionRow } from './actions.js';
import {
  applyMyServices,
  formatCount,
  formatRating,
  isGame,
  metaLine,
  names,
  summarizeVod,
} from '../lib/film-card.js';

const SHOW_DELAY = 350;
const HIDE_DELAY = 180;
const WIDTH = 340;
const POSTER = 'img[src*="/fpo/"]';
const STACK_DEPTH = 6;
const MOVE_INTERVAL = 90;
const MAX_INNER = 120;
// Wstążka z gwiazdką na plakacie otwiera panel oceniania serwisu: wyskakujące okienko
// (body > [data-placement]) z własną kopią plakatu. Nad jednym i drugim karty nie pokazujemy.
const RATING_UI = '[class*="__ribbon"], body > [data-placement]';

const STYLE = `
  :host { all: initial; }
  .card {
    position: fixed; z-index: 2147483000; width: ${WIDTH}px; box-sizing: border-box;
    padding: 14px 16px; border-radius: 10px; border: 1px solid #333;
    background: #1b1b1b; color: #ececec; box-shadow: 0 12px 32px rgba(0,0,0,.45);
    font: 13px/1.45 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  }
  .card[hidden] { display: none; }
  a { color: inherit; text-decoration: none; }
  a:hover, a:focus-visible { color: #ffc200; }
  h3 { margin: 0; font-size: 16px; line-height: 1.25; }
  .meta, .muted { color: #a0a0a0; }
  .meta { margin-top: 2px; }
  .rating { margin-top: 8px; font-weight: 700; }
  .rating b { color: #ffc200; font-size: 15px; }
  .rating span { color: #a0a0a0; font-weight: 400; }
  p { margin: 8px 0 0; }
  .plot { display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
  dl { display: grid; grid-template-columns: auto 1fr; gap: 2px 8px; margin: 8px 0 0; }
  dt { color: #a0a0a0; }
  dd { margin: 0; }
  h4 { margin: 12px 0 6px; padding-top: 10px; border-top: 1px solid #333;
       font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: #a0a0a0; }
  .vod { max-height: 190px; overflow-y: auto; display: grid; gap: 4px; }
  .group { margin-top: 4px; font-size: 11px; color: #a0a0a0; }
  .group:first-child { margin-top: 0; }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
  .offer { display: grid; grid-template-columns: 52px minmax(0, 1fr); grid-template-rows: auto auto; align-items: center;
           column-gap: 10px; padding: 6px 8px; border-radius: 6px; background: #242424; }
  a.offer:hover, a.offer:focus-visible { background: #303030; }
  .logo { grid-row: 1 / 3; display: flex; align-items: center; justify-content: center; height: 26px; border-radius: 4px; background: #fff; overflow: hidden; }
  .logo:empty { background: #333; }
  .logo img { width: 100%; height: 100%; object-fit: contain; }
  .count { display: inline-block; min-width: 18px; padding: 0 6px; border-radius: 9px; background: #ffc200;
           color: #111; font-weight: 700; letter-spacing: 0; text-align: center; }
  .name { font-weight: 600; line-height: 1.25; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .label { color: #a0a0a0; font-size: 12px; line-height: 1.3; }
  .included .label { color: #5fd07a; }
  .mine .offer { box-shadow: inset 0 0 0 1px #ffc200; }
  .more { margin-top: 6px; font-size: 12px; }
  .hexa-link { display: block; margin-top: 12px; padding: 9px 12px; border-radius: 6px;
               border: 1px solid #665220; background: #2a2519; color: #ffd66b;
               font-weight: 600; text-align: center; }
  .hexa-link:hover, .hexa-link:focus-visible { background: #3a301b; color: #ffe6a4; }
  .hexa-link:focus-visible { outline: 2px solid #ffc200; outline-offset: 2px; }
  .actions { margin-top: 12px; padding-top: 10px; border-top: 1px solid #333; }
  .rate { display: grid; grid-template-columns: repeat(10, 1fr); gap: 3px; }
  button { font: inherit; cursor: pointer; border: 1px solid #444; border-radius: 5px; background: #262626; color: #ececec; }
  .rate button { padding: 4px 0; font-weight: 600; }
  button:hover, button:focus-visible { border-color: #ffc200; color: #ffc200; }
  .rate button[aria-pressed="true"] { background: #ffc200; border-color: #ffc200; color: #111; }
  .want { width: 100%; margin-top: 6px; padding: 6px 8px; }
  .want:disabled { cursor: default; border-color: #333; color: #5fd07a; }
  .want[hidden] { display: none; }
`;

const memo = new Map();
function getJson(path) {
  if (!memo.has(path)) {
    memo.set(
      path,
      fetch(`${location.origin}/api/v1/${path}`, { credentials: 'omit' })
        .then((response) => (response.ok && response.status !== 204 ? response.json() : null))
        .catch(() => {
          memo.delete(path); // błąd sieci — pozwól spróbować ponownie
          return null;
        }),
    );
  }
  return memo.get(path);
}

async function loadFilm(id) {
  const preview = await getJson(`film/${id}/preview`);
  if (!preview) return [null];
  const game = isGame(preview); // dla gier nie pytamy o VOD
  return Promise.all([
    preview,
    getJson(`film/${id}/rating`),
    game ? null : getJson(`vod/film/${id}/providers/list?countryCode=PL`),
    game ? null : getJson('vod/providers/list?countryCode=PL'),
  ]);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Wiersz oferty: logo, nazwa serwisu i sposób dostępu w trzech równych kolumnach. */
function offerRow(offer) {
  const item = el('li', [offer.included ? 'included' : '', offer.mine ? 'mine' : ''].join(' ').trim());
  const row = el(offer.link ? 'a' : 'span', 'offer');
  if (offer.link) {
    row.href = offer.link;
    row.target = '_blank';
    row.rel = 'noopener noreferrer';
  }
  const logoBox = el('span', 'logo');
  if (offer.logo) {
    const logo = el('img');
    logo.src = offer.logo;
    logo.alt = '';
    logo.addEventListener('error', () => logo.remove());
    logoBox.append(logo);
  }
  row.append(logoBox, el('span', 'name', offer.name), el('span', 'label', offer.label));
  item.append(row);
  return item;
}

function buildCard(id, href, [preview, rating, offers, providers]) {
  const parts = [];
  const heading = el('h3');
  const link = el('a', null, preview.title?.title || preview.originalTitle?.title || preview.internationalTitle?.title || 'Bez tytułu');
  if (href) link.href = href;
  heading.append(link);
  parts.push(heading);

  const meta = metaLine(preview);
  if (meta) parts.push(el('div', 'meta', meta));

  const rate = formatRating(rating?.rate);
  if (rate) {
    const row = el('div', 'rating');
    const count = formatCount(rating.count);
    row.append('★ ', el('b', null, rate), ' ', el('span', null, count ? `(${count} ocen)` : ''));
    parts.push(row);
  }

  const facts = el('dl');
  const fact = (label, value) => value && facts.append(el('dt', null, label), el('dd', null, value));
  fact('gatunek', names(preview.genres, 4));
  fact('reżyseria', names(preview.directors, 2));
  fact('obsada', names(preview.mainCast, 3));
  fact('platformy', names(preview.gamePlatforms, 6));
  fact('producent', names(preview.gameDevelopers, 2));
  if (facts.childElementCount) parts.push(facts);

  const plot = preview.plotOrDescriptionSynopsis || preview.plot?.synopsis;
  if (plot) parts.push(el('p', 'plot', plot.trim()));

  if (isGame(preview)) return parts;

  const all = summarizeVod(offers, providers);
  const { offers: vod, hidden } = applyMyServices(all, vodPrefs.myVod, vodPrefs.onlyMyVod);
  const header = el('h4', null, hidden || (vodPrefs.onlyMyVod && vodPrefs.myVod.length) ? 'W moich serwisach (VOD)' : 'Gdzie obejrzeć (VOD)');
  // Licznik podpowiada, że lista bywa dłuższa niż widoczny fragment i da się ją przewijać.
  if (vod.length) header.append(' ', el('span', 'count', String(vod.length)));
  parts.push(header);
  if (vod.length) {
    // Grupy w stałej kolejności; tytuł grupy tylko wtedy, gdy jest ich więcej niż jedna.
    const groups = [
      ['Twoje serwisy', vod.filter((offer) => offer.mine)],
      ['W abonamencie lub za darmo', vod.filter((offer) => !offer.mine && offer.included)],
      ['Płatne osobno', vod.filter((offer) => !offer.mine && !offer.included)],
    ].filter(([, offers]) => offers.length);
    const box = el('div', 'vod');
    for (const [title, offers] of groups) {
      if (groups.length > 1) box.append(el('div', 'group', title));
      const list = el('ul');
      for (const offer of offers) list.append(offerRow(offer));
      box.append(list);
    }
    parts.push(box);
  } else {
    parts.push(el('div', 'muted', hidden ? 'Brak w Twoich serwisach.' : 'Brak w polskich serwisach VOD.'));
  }
  if (hidden) parts.push(el('div', 'muted more', `W innych serwisach: ${hidden}`));
  return parts;
}

let enabled = false;
let vodPrefs = { myVod: [], onlyMyVod: false };
let showHexa = true;
let host = null;
let card = null;
let current = null; // obrazek plakatu, dla którego karta jest (lub ma być) pokazana
let shownTitle = null; // { id, kind } tytułu na widocznej karcie

/** Tytuł z aktualnie widocznej karty albo null. */
/** Tytuł z widocznej karty; null, gdy karta jest otwarta, ale rodzaj tytułu nieznany; undefined bez karty. */
export const hoveredTitle = () => (card && !card.hidden ? shownTitle : undefined);
let showTimer = null;
let hideTimer = null;

function ensureCard() {
  if (card?.isConnected) return card;
  host = document.createElement('div');
  host.id = 'fwe-hover-card';
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.append(el('style', null, STYLE));
  card = el('div', 'card');
  card.hidden = true;
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', 'Informacje o tytule');
  card.addEventListener('mouseenter', () => {
    clearTimeout(hideTimer);
    hideTimer = null;
  });
  card.addEventListener('mouseleave', scheduleHide);
  shadow.append(card);
  document.documentElement.append(host);
  return card;
}

function place(anchor) {
  const rect = anchor.getBoundingClientRect();
  const gap = 10;
  const right = rect.right + gap + WIDTH <= window.innerWidth;
  const left = right ? rect.right + gap : Math.max(gap, rect.left - gap - WIDTH);
  card.style.left = `${Math.min(left, window.innerWidth - WIDTH - gap)}px`;
  const height = card.offsetHeight;
  const top = Math.min(Math.max(gap, rect.top), Math.max(gap, window.innerHeight - height - gap));
  card.style.top = `${top}px`;
}

function hide() {
  clearTimeout(showTimer);
  clearTimeout(hideTimer);
  hideTimer = null;
  current = null;
  shownTitle = null;
  if (card) card.hidden = true;
}

function scheduleHide() {
  clearTimeout(hideTimer);
  hideTimer = setTimeout(hide, HIDE_DELAY);
}

async function show(img) {
  const id = filmIdFromPosterUrl(img.currentSrc || img.src);
  if (!id) return;
  const data = await loadFilm(id);
  if (current !== img || !img.isConnected || !data[0]) return;
  const href = titleLink(img, id);
  const parts = buildCard(id, href, data);
  // Rodzaj musi być znany — ocena z błędnym rodzajem trafiłaby do innego tytułu.
  shownTitle = typeof data[0].entityName === 'string' ? { id, kind: data[0].entityName } : null;
  const actions = shownTitle && actionRow(shownTitle);
  if (actions) parts.push(actions);
  const hexa = showHexa ? hexaTitle(data[0]) : null;
  const hexaLink = hexa ? el('a', 'hexa-link', 'Szukaj w Hexa ↗') : null;
  if (hexaLink) {
    hexaLink.href = hexaSearchUrl(hexa);
    hexaLink.target = '_blank';
    hexaLink.rel = 'noopener noreferrer';
    parts.push(hexaLink);
  }
  ensureCard().replaceChildren(...parts);
  card.hidden = false;
  place(img);
  if (hexaLink) void resolveHexaLink(img, hexa, hexaLink);
}

async function resolveHexaLink(img, title, link) {
  try {
    const result = await api.runtime.sendMessage({ type: 'fwe:hexa-link', title });
    if (result?.status !== 'matched' || current !== img || !enabled ||
        !img.isConnected || !link.isConnected || !card?.contains(link)) return;
    const url = hexaTitleUrl(title.type, result.id);
    if (!url || result.url !== url) return;
    link.href = url;
    link.textContent = title.type === 'movie' ? 'Obejrzyj w Hexa ↗' : 'Wybierz odcinek w Hexa ↗';
    place(img);
  } catch {
    // Wyszukiwanie pozostaje dostępne również przy braku odpowiedzi serwisu.
  }
}

/**
 * Plakat pod kursorem. Na filmweb.pl nad obrazkiem zwykle leżą nakładki (pusty link,
 * wstążka, gradient), więc nie patrzymy na cel zdarzenia, tylko na to, co faktycznie
 * znajduje się w tym punkcie ekranu — działa to dla każdego rodzaju plakatu w serwisie.
 */
function posterAt(x, y) {
  const stack = document.elementsFromPoint(x, y);
  if (stack[0] === host) return current; // kursor nad samą kartą
  if (stack[0]?.closest(RATING_UI)) return null;
  for (let i = 0; i < Math.min(stack.length, STACK_DEPTH); i += 1) {
    if (stack[i].matches(POSTER)) return stack[i].closest(RATING_UI) ? null : stack[i];
  }
  // Plakaty z pointer-events: none (stosy plakatów na listach, kafelki programu TV)
  // nie trafiają na powyższą listę — szukamy ich wewnątrz elementu pod kursorem.
  const inner = stack[0]?.querySelectorAll(POSTER);
  if (!inner || inner.length > MAX_INNER) return null;
  let hit = null;
  for (const img of inner) {
    const rect = img.getBoundingClientRect();
    if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) hit = img; // późniejszy = wyżej
  }
  return hit;
}

/** Link do strony tytułu: z otaczającego <a> albo z najbliższego linku kończącego się jego ID. */
function titleLink(img, id) {
  const own = img.closest('a[href]');
  if (own) return /^https?:$/.test(own.protocol) ? own.href : null;
  for (let node = img.parentElement, depth = 0; node && depth < 4; node = node.parentElement, depth += 1) {
    const link = [...node.querySelectorAll('a[href]')].find((a) => new RegExp(`-${id}(?:[/?#]|$)`).test(a.href));
    if (link) return /^https?:$/.test(link.protocol) ? link.href : null;
  }
  return null;
}

let lastCheck = 0;
let trailing = null;
let pointer = null;

function onMove(event) {
  // mouseover nie wystarcza: kursor może przechodzić między plakatami w obrębie jednego
  // elementu. Sprawdzamy nie częściej niż co MOVE_INTERVAL, ale zawsze także ostatnią
  // pozycję — inaczej szybki wjazd na plakat i zatrzymanie kursora zostałyby pominięte.
  pointer = { x: event.clientX, y: event.clientY };
  if (trailing !== null) return;
  const wait = Math.max(0, MOVE_INTERVAL - (event.timeStamp - lastCheck));
  trailing = setTimeout(() => {
    trailing = null;
    lastCheck = performance.now();
    check(pointer.x, pointer.y);
  }, wait);
}

function check(x, y) {
  if (!enabled) return;
  const img = posterAt(x, y);
  if (!img) {
    // Nad gwiazdką / panelem oceniania chowamy kartę od razu, bez zwłoki.
    if (current && document.elementFromPoint(x, y)?.closest(RATING_UI)) hide();
    else if (current && hideTimer === null) scheduleHide();
    return;
  }
  clearTimeout(hideTimer);
  hideTimer = null;
  if (img === current) return;
  current = img;
  clearTimeout(showTimer);
  if (card) card.hidden = true;
  showTimer = setTimeout(() => show(img), SHOW_DELAY);
}

function onLeave() {
  if (current) scheduleHide();
}

export function setHoverCardEnabled(value, prefs) {
  if (prefs) {
    vodPrefs = { myVod: prefs.myVod || [], onlyMyVod: Boolean(prefs.onlyMyVod) };
    showHexa = prefs.hexaLink !== false;
  }
  const next = value && window.matchMedia('(hover: hover)').matches;
  if (next === enabled) return;
  enabled = next;
  const method = enabled ? 'addEventListener' : 'removeEventListener';
  document[method]('mousemove', onMove, { passive: true, capture: true });
  document.documentElement[method]('mouseleave', onLeave);
  window[method]('scroll', hide, { passive: true, capture: true });
  document[method]('keydown', hide, true);
  if (!enabled) hide();
}
