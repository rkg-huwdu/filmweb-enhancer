// Przygasza albo ukrywa na listach tytuły, które użytkownik już ocenił.
import { indexSnapshot } from '../lib/account.js';
import { filmIdFromPosterUrl } from '../lib/duration.js';
import { watchedBadge, watchedPageSkipped } from '../lib/watched.js';
import { getAccount, onAccountChanged } from './account.js';
import { POSTER, posterHost, posterTooSmall } from './durations.js';

const ATTR = 'data-fwe-watched';
// Główny plakat strony tytułu i karta dodatku to nie pozycje listy.
const NOT_LIST = '.filmPosterSection, .filmCoverSection, .personPosterSection, #fwe-hover-card';
const MAX_CLIMB = 8;
const root = document.documentElement;

let active = false;
let rated = null; // Map id -> ocena; null = dane konta jeszcze nie wczytane
let started = false; // dane konta zamówione (raz na kartę)
let checked = new WeakMap(); // img -> „id:ocena” przy ostatnim sprawdzeniu
let posterCounts = new WeakMap(); // element -> liczba plakatów w środku (na czas jednego skanu)
let flagged = new WeakSet(); // img, których pozycje są oznaczone

/**
 * Pozycja listy zawierająca plakat: najwyższy przodek, w którym to jedyny plakat,
 * o ile jego rodzic ma ich więcej. Pojedynczy plakat poza listą zwraca null.
 */
function listItem(img) {
  let item = null;
  for (let node = img.parentElement, depth = 0; node && node !== document.body && depth < MAX_CLIMB; node = node.parentElement, depth += 1) {
    let count = posterCounts.get(node);
    if (count === undefined) posterCounts.set(node, (count = node.querySelectorAll(POSTER).length));
    if (count > 1) return item;
    item = node;
  }
  return null;
}

function unmark(img) {
  if (!flagged.has(img)) return;
  flagged.delete(img);
  img.closest(`[${ATTR}-item]`)?.removeAttribute(`${ATTR}-item`);
  const el = img.closest(`[${ATTR}]`);
  el?.removeAttribute(ATTR);
  el?.querySelector('.fwe-watched')?.remove();
}

function mark(img) {
  const id = filmIdFromPosterUrl(img.currentSrc || img.src);
  const state = `${id}:${rated.has(id) ? rated.get(id) : '-'}`;
  if (checked.get(img) === state) return;
  checked.set(img, state);
  unmark(img); // karuzele podmieniają plakat w tym samym <img>
  if (!id || !rated.has(id) || posterTooSmall(img) || img.closest(NOT_LIST)) return;
  const host = posterHost(img);
  if (!host) return;
  flagged.add(img);
  const badge = document.createElement('span');
  badge.className = 'fwe-watched';
  badge.textContent = watchedBadge(rated.get(id));
  badge.title = rated.get(id) ? `Twoja ocena: ${rated.get(id)}` : 'Już ocenione';
  host.append(badge);
  const item = listItem(img);
  (item || host).setAttribute(ATTR, '');
  if (item) item.setAttribute(`${ATTR}-item`, '');
}

function reset() {
  for (const el of document.querySelectorAll(`[${ATTR}], [${ATTR}-item]`)) {
    el.removeAttribute(ATTR);
    el.removeAttribute(`${ATTR}-item`);
  }
  for (const badge of document.querySelectorAll('.fwe-watched')) badge.remove();
  checked = new WeakMap();
  flagged = new WeakSet();
}

export function scanWatched() {
  if (!active || !rated || watchedPageSkipped(location.pathname)) return;
  posterCounts = new WeakMap();
  for (const img of document.querySelectorAll(POSTER)) mark(img);
}

function useSnapshot(snapshot) {
  // Bez czyszczenia wszystkiego: skan sam poprawi tylko te plakaty, których stan się zmienił.
  rated = indexSnapshot(snapshot).rated;
  scanWatched();
}

export function setWatched({ markWatched, hideWatched }) {
  root.classList.toggle('fwe-watched-dim', Boolean(markWatched));
  root.classList.toggle('fwe-watched-hide', Boolean(hideWatched));
  const next = Boolean(markWatched || hideWatched);
  if (next === active) return;
  active = next;
  if (!active) return reset();
  if (rated) return scanWatched();
  if (started) return undefined;
  started = true;
  onAccountChanged(useSnapshot);
  return getAccount().then(useSnapshot);
}
