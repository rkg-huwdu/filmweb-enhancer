import { badgeLabel, filmIdFromPosterUrl } from '../lib/duration.js';
import { createCachedFetcher } from './cached-fetcher.js';

const DAY = 24 * 3600 * 1000;
const MIN_POSTER_WIDTH = 60;
export const POSTER = 'img[src*="/fpo/"]';
const HOSTS =
  '.poster__wrapper, .simplePoster__wrapper, .efficientPoster__wrapper, .poster, .simplePoster__poster';

/** Element, w którym umieszczamy plakietki danego plakatu (z position: relative). */
export function posterHost(img) {
  const host = img.closest(HOSTS) || img.parentElement;
  if (host && getComputedStyle(host).position === 'static') host.classList.add('fwe-duration-host');
  return host;
}

export const posterTooSmall = (img) => Boolean(img.offsetWidth) && img.offsetWidth < MIN_POSTER_WIDTH;

const seen = new WeakSet();
let enabled = false;

const viewport = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      viewport.unobserve(entry.target);
      decorate(entry.target);
    }
  },
  { rootMargin: '300px' },
);

const getInfo = createCachedFetcher({
  key: 'durationCache2',
  ttl: (info) => (info.duration ? 30 * DAY : DAY),
  async load(id) {
    const response = await fetch(`${location.origin}/api/v1/film/${id}/preview`, { credentials: 'omit' });
    if (response.status === 204 || response.status === 404) return { duration: 0 };
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    return { duration: Number(data.duration) || 0, entityName: data.entityName || 'film' };
  },
});

async function decorate(img) {
  const id = filmIdFromPosterUrl(img.currentSrc || img.src);
  if (!id || posterTooSmall(img)) return;
  const info = await getInfo(id);
  if (!info || !img.isConnected) return; // błąd sieci: zostawiamy to, co jest
  const host = posterHost(img);
  if (!host) return;
  const label = badgeLabel(info);
  let badge = host.querySelector(':scope > .fwe-duration');
  if (!label) {
    // Plakat podmieniony na tytuł bez czasu trwania — stara plakietka dotyczy innego filmu.
    if (badge && badge.dataset.fweFilm !== String(id)) badge.remove();
    return;
  }
  if (!badge) {
    badge = document.createElement('span');
    badge.className = 'fwe-duration';
    host.append(badge);
  }
  badge.dataset.fweFilm = String(id);
  badge.textContent = label.text;
  badge.title = label.title;
}

export function scanDurations(root = document) {
  if (!enabled) return;
  for (const img of root.querySelectorAll(POSTER)) {
    // Ten sam <img> może dostać nowy plakat (karuzele podmieniają src).
    const badge = img.closest(HOSTS)?.querySelector(':scope > .fwe-duration');
    const stale = badge && badge.dataset.fweFilm !== String(filmIdFromPosterUrl(img.src));
    if (seen.has(img) && !stale) continue;
    seen.add(img);
    viewport.observe(img);
  }
}

export function setDurationsEnabled(value) {
  enabled = value;
  if (enabled) scanDurations();
}
