// Dane konta zalogowanego użytkownika Filmwebu: oceny i lista „chcę obejrzeć”.
// Czysta logika + magazyn z wstrzykiwanym pobieraniem i pamięcią, żeby dało się go testować.

export const ACCOUNT_KEY = 'fwe:account';
export const ACCOUNT_TTL = 6 * 60 * 60 * 1000;
/** Jak długo pamiętać, że nikt nie jest zalogowany (żeby nie pytać przy każdej stronie). */
export const ANONYMOUS_TTL = 10 * 60 * 1000;
/** Rodzaje tytułów w API serwisu. */
export const KINDS = Object.freeze(['film', 'serial', 'videogame']);
const MAX_PAGES = 300;

const validId = (id) => Number.isSafeInteger(id) && id > 0;
const time = (value) => (Number.isFinite(value) && value > 0 ? value : null);
const rate = (value) => (Number.isInteger(value) && value >= 1 && value <= 10 ? value : null);

/** Data obejrzenia z API (liczba RRRRMMDD) jako „RRRR-MM-DD” albo null. */
export function viewDate(value) {
  const text = String(value ?? '');
  if (!/^\d{8}$/.test(text)) return null;
  const [y, m, d] = [text.slice(0, 4), text.slice(4, 6), text.slice(6, 8)];
  return Number(m) >= 1 && Number(m) <= 12 && Number(d) >= 1 && Number(d) <= 31 ? `${y}-${m}-${d}` : null;
}

/**
 * Strona ocen. Serwis zwraca obiekty ({entity, rate, viewDate, timestamp, favorite})
 * albo — dla list publicznych — same pary [id, czas].
 */
export function parseVotes(json) {
  const out = [];
  for (const item of Array.isArray(json) ? json : []) {
    if (Array.isArray(item)) {
      if (validId(item[0])) out.push({ id: item[0], rate: null, timestamp: time(item[1]), viewDate: null, favorite: false });
    } else if (item && validId(item.entity ?? item.id)) {
      out.push({
        id: item.entity ?? item.id,
        rate: rate(item.rate),
        timestamp: time(item.timestamp),
        viewDate: viewDate(item.viewDate),
        favorite: Boolean(item.favorite),
      });
    }
  }
  return out;
}

/** Strona listy „chcę obejrzeć”: [{entity, timestamp, level}]. */
export function parseWantToSee(json) {
  const out = [];
  for (const item of Array.isArray(json) ? json : []) {
    if (Array.isArray(item)) {
      if (validId(item[0])) out.push({ id: item[0], timestamp: time(item[1]), level: null });
    } else if (item && validId(item.entity ?? item.id)) {
      out.push({
        id: item.entity ?? item.id,
        timestamp: time(item.timestamp),
        level: Number.isInteger(item.level) ? item.level : null,
      });
    }
  }
  return out;
}

/** Nick z odpowiedzi /logged/info albo null. */
export function parseUser(json) {
  const name = json?.name ?? json?.login;
  return typeof name === 'string' && /^[\p{L}\p{N}_.\-]{1,64}$/u.test(name) ? name : null;
}

export function isFresh(snapshot, now) {
  if (!snapshot || !Number.isFinite(snapshot.savedAt) || now < snapshot.savedAt) return false;
  return now - snapshot.savedAt < (snapshot.user ? ACCOUNT_TTL : ANONYMOUS_TTL);
}

export function emptySnapshot(user, savedAt) {
  const lists = () => Object.fromEntries(KINDS.map((kind) => [kind, []]));
  return { user, savedAt, ratings: lists(), wantToSee: lists() };
}

/** Zbiory ID do szybkiego sprawdzania „oceniony / na liście”. */
export function indexSnapshot(snapshot) {
  const rated = new Map();
  const wanted = new Set();
  for (const kind of KINDS) {
    for (const vote of snapshot?.ratings?.[kind] ?? []) rated.set(vote.id, vote.rate);
    for (const item of snapshot?.wantToSee?.[kind] ?? []) wanted.add(item.id);
  }
  return { rated, wanted };
}

/**
 * Wszystkie strony listy, aż do pustej strony (rozmiar strony bywa różny, więc nie zgadujemy go).
 * Brak strony (null) kończy listę; błąd pobierania przerywa całość, żeby nie zapisać obciętej listy.
 */
async function allPages(fetchPage, parse, firstPage) {
  const seen = new Set();
  const out = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const json = page === 1 && firstPage !== undefined ? firstPage : await fetchPage(page);
    const items = parse(json);
    const fresh = items.filter((item) => !seen.has(item.id));
    for (const item of fresh) seen.add(item.id);
    out.push(...fresh);
    // Brak nowych pozycji: koniec listy albo serwis ignoruje numer strony.
    if (fresh.length === 0) break;
  }
  return out;
}

/**
 * @param {object} deps
 * @param {(path: string) => Promise<any|null>} deps.getJson  GET /api/v1/<path> z ciasteczkami sesji.
 *   Zwraca null, gdy zasobu nie ma albo nikt nie jest zalogowany (401/404/204);
 *   rzuca wyjątek przy błędzie sieci lub serwera.
 * @param {{get: (key: string) => Promise<any>, set: (key: string, value: any) => Promise<void>}} deps.storage
 * @param {() => number} [deps.now]
 */
export function createAccountStore({ getJson, storage, now = Date.now }) {
  let pending = null;
  let busy = Promise.resolve(); // ostatnie wczytywanie — zmiany danych czekają na jego koniec
  let verified; // nick potwierdzony w tej karcie (null = nikt), undefined = jeszcze nie sprawdzany

  async function votes(user, kind) {
    const path = (page) => `logged/vote/title/${kind}?page=${page}`;
    const first = await getJson(path(1));
    // Trasa konta zwraca oceny, ale nie zawsze całą listę; publiczna lista profilu ma wszystkie
    // tytuły (bez ocen), więc dopisujemy z niej te, których zabrakło.
    const [own, all] = await Promise.all([
      first === null ? [] : allPages((page) => getJson(path(page)), parseVotes, first),
      allPages((page) => getJson(`user/${encodeURIComponent(user)}/vote/${kind}?page=${page}`), parseVotes),
    ]);
    const known = new Set(own.map((vote) => vote.id));
    return [...own, ...all.filter((vote) => !known.has(vote.id))];
  }

  // Serwis nie ma osobnej trasy konta dla tej listy — własną czyta się jak listę profilu.
  const wanted = (user, kind) =>
    allPages((page) => getJson(`user/${encodeURIComponent(user)}/want2see/${kind}?page=${page}`), parseWantToSee);

  async function refresh() {
    const user = parseUser(await getJson('logged/info'));
    verified = user;
    if (!user) {
      // Wylogowanie usuwa zapisane oceny poprzedniej osoby.
      await storage.set(ACCOUNT_KEY, { user: null, savedAt: now() });
      return null;
    }
    const snapshot = emptySnapshot(user, now());
    await Promise.all(
      KINDS.flatMap((kind) => [
        votes(user, kind).then((list) => { snapshot.ratings[kind] = list; }),
        wanted(user, kind).then((list) => { snapshot.wantToSee[kind] = list; }),
      ]),
    );
    await storage.set(ACCOUNT_KEY, snapshot);
    return snapshot;
  }

  /** Czy zapisane dane należą do osoby zalogowanej teraz (sprawdzane raz na kartę). */
  async function sameUser(saved) {
    if (verified === undefined) {
      try {
        verified = parseUser(await getJson('logged/info'));
      } catch {
        return true; // chwilowy błąd — ufamy pamięci, sprawdzimy przy następnej okazji
      }
    }
    return verified === (saved.user ?? null);
  }

  return {
    /**
     * Dane konta: z pamięci, jeśli świeże i należą do zalogowanej osoby, inaczej pobrane.
     * null = nikt nie jest zalogowany. Gdy pobranie się nie uda, zostają poprzednie dane.
     */
    load(options) {
      const result = loadOnce(options);
      busy = result.catch(() => {});
      return result;
    },
    /** Zmienia zapisane dane (np. po wystawieniu oceny), czekając na trwające wczytywanie. */
    update(change) {
      // Kolejka: każda zmiana czyta dane dopiero po zapisaniu poprzedniej.
      const result = busy.then(async () => {
        const saved = await storage.get(ACCOUNT_KEY);
        if (!saved?.user) return null;
        const next = change(saved);
        if (next !== saved) await storage.set(ACCOUNT_KEY, next);
        return next;
      });
      busy = result.catch(() => {});
      return result;
    },
  };

  async function loadOnce({ force = false } = {}) {
    const saved = await storage.get(ACCOUNT_KEY);
    if (!force && isFresh(saved, now()) && (await sameUser(saved))) return saved.user ? saved : null;
    pending ??= refresh().finally(() => { pending = null; });
    try {
      return await pending;
    } catch {
      return saved?.user && (await sameUser(saved)) ? saved : null;
    }
  }
}
