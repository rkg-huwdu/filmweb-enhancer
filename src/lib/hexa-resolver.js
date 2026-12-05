import { hexaSearchUrl, matchHexaResults } from './hexa.js';

const API = 'https://theemoviedb.hexa.su/api/tmdb/search/';
const MATCH_TTL = 6 * 60 * 60 * 1000;
const SEARCH_TTL = 5 * 60 * 1000;

function descriptor(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !['movie', 'tv'].includes(value.type)) return null;
  const { type, year, titles } = value;
  if (year !== null && (!Number.isSafeInteger(year) || year < 1800 || year > 9999)) return null;
  if (!Array.isArray(titles) || !titles.length || titles.length > 3) return null;
  if (titles.some((title) => typeof title !== 'string' || !title || title !== title.trim() || title.length > 300)) return null;
  if (new Set(titles).size !== titles.length) return null;
  return { type, year, titles: [...titles] };
}

/** Pamięć tylko na czas działania tła dodatku; błędy sieci nie zostają w cache. */
export function createHexaResolver({
  fetchImpl = globalThis.fetch,
  now = Date.now,
  timeoutMs = 5000,
  maxEntries = 256,
  parallel = 2,
} = {}) {
  if (typeof fetchImpl !== 'function' || typeof now !== 'function') throw new TypeError('Nieprawidłowy fetch lub zegar');
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || !Number.isSafeInteger(maxEntries) || maxEntries < 1 || !Number.isSafeInteger(parallel) || parallel < 1) {
    throw new RangeError('Limity resolvera muszą być dodatnie');
  }
  const cache = new Map();
  const inFlight = new Map();
  const waiting = [];
  let active = 0;

  async function limited(work) {
    if (active >= parallel) await new Promise((resolve) => waiting.push(resolve));
    else active += 1;
    try {
      return await work();
    } finally {
      // Przekazujemy zajęte miejsce kolejnej pracy, bez wyścigu z nowym żądaniem.
      if (waiting.length) waiting.shift()();
      else active -= 1;
    }
  }

  async function search(type, title) {
    const url = new URL(`${API}${type}`);
    url.search = new URLSearchParams({ language: 'pl-PL', query: title, page: '1', include_adult: 'false' });
    const controller = new AbortController();
    let timer;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error('Przekroczono czas wyszukiwania Hexa'));
      }, timeoutMs);
    });
    try {
      return await Promise.race([
        (async () => {
          const response = await fetchImpl(url.href, {
            signal: controller.signal,
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
            redirect: 'error',
            headers: { Accept: 'application/json' },
          });
          if (!response.ok) throw new Error('Błąd odpowiedzi Hexa');
          const data = await response.json();
          if (!data || !Array.isArray(data.results)) throw new Error('Nieprawidłowe wyniki Hexa');
          if (data.total_pages !== undefined && (!Number.isSafeInteger(data.total_pages) || data.total_pages < 0)) {
            throw new Error('Nieprawidłowa liczba stron Hexa');
          }
          return data;
        })(),
        deadline,
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  function remember(key, result, ttl) {
    cache.delete(key);
    cache.set(key, { result, expires: now() + ttl });
    while (cache.size > maxEntries) cache.delete(cache.keys().next().value);
    return result;
  }

  return async function resolve(input) {
    const title = descriptor(input);
    if (!title) return null;
    const url = hexaSearchUrl(title);
    if (!url) return null;
    const fallback = { status: 'search', url };
    if (title.year === null) return fallback;
    const key = JSON.stringify(title);
    const cached = cache.get(key);
    if (cached?.expires > now()) {
      cache.delete(key);
      cache.set(key, cached);
      return cached.result;
    }
    cache.delete(key);
    if (inFlight.has(key)) return inFlight.get(key);

    const task = limited(async () => {
      try {
        for (const alias of title.titles) {
          const data = await search(title.type, alias);
          // Nie wnioskujemy o jednoznaczności z pierwszej strony dłuższej listy.
          if (data.total_pages > 1) return remember(key, fallback, SEARCH_TTL);
          const match = matchHexaResults(title, data.results);
          if (match.status === 'matched') return remember(key, match, MATCH_TTL);
          if (match.status === 'ambiguous') return remember(key, fallback, SEARCH_TTL);
        }
        return remember(key, fallback, SEARCH_TTL);
      } catch {
        return fallback;
      }
    });
    inFlight.set(key, task);
    try {
      return await task;
    } finally {
      inFlight.delete(key);
    }
  };
}
