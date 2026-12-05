// Szybkie akcje: ocenianie i dodawanie do listy „chcę obejrzeć” oraz skróty klawiszowe.
import { KINDS } from './account.js';

const validId = (id) => Number.isSafeInteger(id) && id > 0;
const validRate = (rate) => Number.isInteger(rate) && rate >= 1 && rate <= 10;

/** Treść żądania POST /api/v1/vote (jak w kliencie serwisu) albo null. */
export const voteBody = (id, kind, rate) =>
  validId(id) && KINDS.includes(kind) && validRate(rate) ? { entity: id, rate, entityName: kind } : null;

/** Treść żądania POST /api/v1/want2see albo null. Poziom 3 to zwykłe „chcę obejrzeć”. */
export const wantBody = (id, kind) =>
  validId(id) && KINDS.includes(kind) ? { entity: id, level: 3, entityName: kind, follow: false } : null;

/** Żeton XSRF z ciasteczek strony (serwis odsyła go w nagłówku X-XSRF-TOKEN). */
export function xsrfToken(cookie) {
  const match = /(?:^|;\s*)XSRF-TOKEN=([^;]+)/.exec(String(cookie || ''));
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

/** Tytuł ze ścieżki strony: /film/Tytul-1994-1048 -> { id: 1048, kind: 'film' }. */
export function titleFromPath(pathname) {
  const match = /^\/(film|serial|videogame)\/[^/]*-(\d+)(?:\/|$)/.exec(String(pathname || ''));
  if (!match) return null;
  const id = Number(match[2]);
  return validId(id) ? { id, kind: match[1] } : null;
}

/**
 * Akcja dla naciśniętego klawisza albo null. Skróty nie działają podczas pisania
 * ani z klawiszami modyfikującymi (żeby nie kolidować ze skrótami przeglądarki).
 */
export function shortcutAction({ key, ctrlKey, metaKey, altKey, editing }) {
  if (ctrlKey || metaKey || altKey || editing) return null;
  if (key === '/') return { type: 'search' };
  if (key === '?') return { type: 'help' };
  if (key === 'w' || key === 'W') return { type: 'want' };
  if (/^[0-9]$/.test(key)) return { type: 'rate', rate: key === '0' ? 10 : Number(key) };
  return null;
}

const withList = (snapshot, list, kind, items) => ({ ...snapshot, [list]: { ...snapshot[list], [kind]: items } });

/** Zapisane dane konta po wystawieniu oceny (nowa ocena trafia na początek listy). */
export function applyVote(snapshot, id, kind, rate, now = Date.now()) {
  if (!snapshot?.user || !voteBody(id, kind, rate)) return snapshot;
  const rest = (snapshot.ratings?.[kind] ?? []).filter((vote) => vote.id !== id);
  const previous = (snapshot.ratings?.[kind] ?? []).find((vote) => vote.id === id);
  const vote = { id, rate, timestamp: now, viewDate: previous?.viewDate ?? null, favorite: previous?.favorite ?? false };
  // Oceniony tytuł znika z listy „chcę obejrzeć” — tak samo robi serwis.
  const wanted = (snapshot.wantToSee?.[kind] ?? []).filter((item) => item.id !== id);
  return withList(withList(snapshot, 'ratings', kind, [vote, ...rest]), 'wantToSee', kind, wanted);
}

/** Zapisane dane konta po dodaniu do listy „chcę obejrzeć”. */
export function applyWant(snapshot, id, kind, now = Date.now()) {
  if (!snapshot?.user || !wantBody(id, kind)) return snapshot;
  if ((snapshot.wantToSee?.[kind] ?? []).some((item) => item.id === id)) return snapshot;
  return withList(snapshot, 'wantToSee', kind, [{ id, timestamp: now, level: 3 }, ...(snapshot.wantToSee?.[kind] ?? [])]);
}

export const SHORTCUT_HELP = Object.freeze([
  ['/', 'szukaj na Filmwebie'],
  ['1–9, 0', 'oceń tytuł (0 = 10)'],
  ['W', 'dodaj do „chcę obejrzeć”'],
  ['?', 'ta ściąga'],
]);
