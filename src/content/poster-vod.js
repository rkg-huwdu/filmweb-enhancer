// Znacznik na plakacie: tytuł jest dostępny w serwisach VOD zaznaczonych przez użytkownika.
import { filmIdFromPosterUrl } from '../lib/duration.js';
import { currentProviderIds, providerLogo } from '../lib/film-card.js';
import { createCachedFetcher } from './cached-fetcher.js';
import { POSTER, posterHost, posterTooSmall } from './durations.js';

const HOUR = 3600 * 1000;
const MAX_LOGOS = 2;

let mine = new Set();
let seen = new WeakSet();
let providers = null; // Promise<Map<id, dostawca>>

const getProviderIds = createCachedFetcher({
  key: 'vodCache',
  ttl: () => 12 * HOUR,
  parallel: 3,
  async load(id) {
    const response = await fetch(`${location.origin}/api/v1/vod/film/${id}/providers/list?countryCode=PL`, {
      credentials: 'omit',
    });
    if (response.status === 204 || response.status === 404) return [];
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return currentProviderIds(await response.json());
  },
});

function loadProviders() {
  providers ??= fetch(`${location.origin}/api/v1/vod/providers/list?countryCode=PL`, { credentials: 'omit' })
    .then((response) => (response.ok ? response.json() : []))
    .then((list) => new Map((Array.isArray(list) ? list : []).map((provider) => [provider.id, provider])))
    .catch(() => {
      providers = null; // spróbujemy przy następnym plakacie
      return new Map();
    });
  return providers;
}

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

async function decorate(img) {
  const id = filmIdFromPosterUrl(img.currentSrc || img.src);
  if (!id || posterTooSmall(img) || !mine.size) return;
  const [ids, byId] = await Promise.all([getProviderIds(id), loadProviders()]);
  if (!ids || !img.isConnected) return;
  const host = posterHost(img);
  if (!host) return;
  host.querySelector(':scope > .fwe-vod')?.remove();
  const available = ids.filter((providerId) => mine.has(providerId)).map((providerId) => byId.get(providerId)).filter(Boolean);
  if (!available.length) return;

  const badge = document.createElement('span');
  badge.className = 'fwe-vod';
  badge.dataset.fweFilm = String(id);
  const names = available.map((provider) => provider.displayName || provider.name);
  badge.title = `W Twoich serwisach: ${names.join(', ')}`;
  for (const provider of available.slice(0, MAX_LOGOS)) {
    const logo = providerLogo(provider);
    if (logo) {
      const image = document.createElement('img');
      image.src = logo;
      image.alt = provider.displayName || provider.name;
      image.addEventListener('error', () => image.replaceWith(image.alt));
      badge.append(image);
    } else {
      badge.append(provider.displayName || provider.name);
    }
  }
  if (available.length > MAX_LOGOS) {
    const more = document.createElement('b');
    more.textContent = `+${available.length - MAX_LOGOS}`;
    badge.append(more);
  }
  host.append(badge);
}

export function scanPosterVod(root = document) {
  if (!mine.size) return;
  for (const img of root.querySelectorAll(POSTER)) {
    // Ten sam <img> może dostać nowy plakat (karuzele podmieniają src).
    const badge = img.closest('.fwe-duration-host')?.querySelector(':scope > .fwe-vod');
    const stale = badge && badge.dataset.fweFilm !== String(filmIdFromPosterUrl(img.src));
    if (seen.has(img) && !stale) continue;
    seen.add(img);
    viewport.observe(img);
  }
}

export function setMyVod(ids) {
  const next = new Set(ids);
  if (next.size === mine.size && [...next].every((id) => mine.has(id))) return;
  mine = next;
  // Zmiana listy serwisów: zaczynamy od zera.
  for (const badge of document.querySelectorAll('.fwe-vod')) badge.remove();
  seen = new WeakSet();
  scanPosterVod();
}
