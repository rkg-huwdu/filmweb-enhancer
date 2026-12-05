// Podstawowe dane tytułów (nazwa, rok) pobierane z /api/v1/title/<id>/info i trzymane w pamięci dodatku.

export const TITLES_KEY = 'fwe:titles';

/** Odpowiedź /title/<id>/info jako zwarta krotka [tytuł, tytuł oryginalny, rok] albo null. */
export function parseTitleInfo(json) {
  const title = typeof json?.title === 'string' ? json.title.trim() : '';
  const original = typeof json?.originalTitle === 'string' ? json.originalTitle.trim() : '';
  if (!title && !original) return null;
  return [title || original, original || title, Number.isInteger(json.year) ? json.year : null];
}

/**
 * Uzupełnia dane brakujących tytułów. Zwraca mapę id -> krotka; tytuły, których nie udało się
 * pobrać, są pomijane (kolejne wywołanie spróbuje ponownie).
 * @param {number[]} ids
 * @param {object} deps
 * @param {(id: number) => Promise<any|null>} deps.fetchInfo
 * @param {{get: (key: string) => Promise<any>, set: (key: string, value: any) => Promise<void>}} deps.storage
 * @param {(done: number, total: number) => void} [deps.onProgress]
 */
export async function loadTitles(ids, { fetchInfo, storage, onProgress = () => {}, parallel = 6 }) {
  const cache = (await storage.get(TITLES_KEY)) || {};
  const unique = [...new Set(ids)];
  const missing = unique.filter((id) => !cache[id]);
  let done = unique.length - missing.length;
  onProgress(done, unique.length);
  let next = 0;
  let unsaved = 0;
  async function worker() {
    while (next < missing.length) {
      const id = missing[next];
      next += 1;
      const info = parseTitleInfo(await fetchInfo(id).catch(() => null));
      if (info) {
        cache[id] = info;
        unsaved += 1;
        // Zapis co jakiś czas: przerwane pobieranie nie zaczyna od zera.
        if (unsaved >= 200) {
          unsaved = 0;
          await storage.set(TITLES_KEY, cache);
        }
      }
      done += 1;
      onProgress(done, unique.length);
    }
  }
  await Promise.all(Array.from({ length: Math.min(parallel, missing.length) }, worker));
  if (missing.length) await storage.set(TITLES_KEY, cache);
  return new Map(unique.filter((id) => cache[id]).map((id) => [id, cache[id]]));
}
