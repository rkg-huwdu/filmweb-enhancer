// Pobieranie danych o tytułach z ograniczeniem równoległości i trwałą pamięcią podręczną
// (storage.local). Używane przez plakietki na plakatach, których bywa na stronie setki.
import { api } from '../lib/settings.js';

/**
 * @param {object} options
 * @param {string} options.key        klucz w storage.local
 * @param {(id: number) => Promise<any>} options.load  pobiera wartość (rzuca przy błędzie sieci)
 * @param {(value: any) => number} options.ttl          czas życia wpisu w ms
 * @returns {(id: number) => Promise<any | null>} null = nie udało się pobrać
 */
export function createCachedFetcher({ key, load, ttl, parallel = 4, maxEntries = 4000 }) {
  let cache = null; // id -> [wartość, czas zapisu]
  let saveTimer = null;
  let running = 0;
  const queue = [];
  const inFlight = new Map();

  async function store() {
    if (!cache) cache = (await api.storage.local.get(key))[key] || {};
    return cache;
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const ids = Object.keys(cache);
      if (ids.length > maxEntries) {
        ids.sort((a, b) => cache[a][1] - cache[b][1]);
        for (const id of ids.slice(0, ids.length - maxEntries)) delete cache[id];
      }
      api.storage.local.set({ [key]: cache }).catch(() => {});
    }, 1500);
  }

  function pump() {
    while (running < parallel && queue.length) {
      running += 1;
      queue.shift()().finally(() => {
        running -= 1;
        pump();
      });
    }
  }

  return function get(id) {
    if (inFlight.has(id)) return inFlight.get(id);
    const promise = store().then((entries) => {
      const hit = entries[id];
      if (hit && Date.now() - hit[1] < ttl(hit[0])) return hit[0];
      return new Promise((resolve) => {
        queue.push(() =>
          load(id)
            .then((value) => {
              entries[id] = [value, Date.now()];
              scheduleSave();
              resolve(value);
            })
            .catch(() => resolve(null)),
        );
        pump();
      });
    });
    inFlight.set(id, promise);
    promise.finally(() => inFlight.delete(id));
    return promise;
  };
}
