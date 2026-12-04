// Stan nostr (w tym klucz prywatny) trzymany w IndexedDB dodatku. Dostęp mają do niej
// tylko strony samego dodatku — nie strona filmweb.pl ani skrypty w nią wstrzykiwane
// (te widzą chrome.storage, dlatego klucza tam nie zapisujemy). Nic nie jest synchronizowane.
import { parseNick } from '../lib/users.js';
import {
  DEFAULT_RELAYS,
  descriptionProves,
  findClaimedUserIds,
  findClaims,
  normalizeRelays,
  parsePubkey,
} from './core.js';

const DB = 'fwe-nostr';
const STORE = 'kv';
const KEY = 'state';

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function normalize(stored) {
  const state = stored && typeof stored === 'object' ? stored : {};
  const relays = normalizeRelays(state.relays);
  return {
    nsec: state.nsec || null,
    nick: state.nick || '',
    fwId: Number.isSafeInteger(state.fwId) ? state.fwId : null,
    relays: relays.length ? relays : [...DEFAULT_RELAYS],
    contacts: state.contacts && typeof state.contacts === 'object' ? state.contacts : {},
  };
}

/**
 * Odczyt i zapis w jednej transakcji: `change(stan)` zwraca nowy stan. Dzięki temu
 * równoległe zmiany (kilka kontaktów naraz, dwie karty) nie nadpisują się nawzajem.
 */
export async function updateNostr(change) {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const read = store.get(KEY);
      let next;
      let failure = null;
      read.onsuccess = () => {
        try {
          next = normalize(change(normalize(read.result)));
          store.put(next, KEY);
        } catch (error) {
          failure = error;
          tx.abort();
        }
      };
      tx.oncomplete = () => resolve(next);
      tx.onabort = tx.onerror = () => reject(failure || tx.error || new Error('Nie udało się zapisać stanu.'));
    });
  } finally {
    db.close();
  }
}

export const loadNostr = () => updateNostr((state) => state);
export const saveNostr = (patch) => updateNostr((state) => ({ ...state, ...patch }));

const API = 'https://www.filmweb.pl/api/v1';

async function getProfile(path) {
  const response = await fetch(`${API}/${path}`, { credentials: 'omit' });
  if (!response.ok || response.status === 204) return null;
  const data = await response.json();
  if (!Number.isSafeInteger(data?.id) || data.id <= 0 || typeof data.name !== 'string') return null;
  return { id: data.id, name: data.name, description: typeof data.description === 'string' ? data.description : '' };
}

/** Publiczne dane profilu po nicku: niezmienne ID, aktualny nick i opis (tam szukamy dowodu). */
export const fetchFilmwebProfile = (nick) => getProfile(`user/${encodeURIComponent(nick)}/preview`);

/** To samo po ID — działa także po zmianie nicku. */
export const fetchFilmwebProfileById = (id) => getProfile(`users/${Number(id)}`);

const OTHER_KEY = /npub1[02-9ac-hj-np-z]{58}/;

/**
 * Ocena, czy klucz należy do konta: verified = npub jest w opisie profilu;
 * impostor = brak dowodu, a profil wskazuje inny klucz albo użytkownik zaufał już
 * innemu kluczowi dla tego konta.
 */
function assess(profile, pubkey, contacts = {}) {
  const verified = descriptionProves(profile.description, pubkey);
  const rival = Object.entries(contacts).some(
    ([other, contact]) => other !== pubkey && contact.fwId === profile.id && (contact.verified || contact.trusted),
  );
  return {
    fwId: profile.id,
    nick: profile.name,
    verified,
    impostor: !verified && (OTHER_KEY.test(profile.description) || rival),
  };
}

/**
 * Zamienia „nick albo npub” na klucz rozmówcy. Nick służy tylko do znalezienia konta;
 * powiązanie i zaufanie są przypisane do jego ID.
 */
export async function resolveWho(input, { pool, relays, contacts }) {
  const direct = parsePubkey(input);
  if (direct) return { pubkey: direct, ...(contacts[direct] || {}) };

  const nick = parseNick(input);
  if (!nick) throw new Error('Podaj nick z Filmwebu albo klucz npub.');
  const profile = await fetchFilmwebProfile(nick);
  if (!profile) throw new Error(`Na Filmwebie nie ma użytkownika „${nick}”.`);

  const claims = await findClaims(pool, relays, profile.id);
  const proven = claims.find((claim) => descriptionProves(profile.description, claim.pubkey));
  if (proven) return { pubkey: proven.pubkey, ...assess(profile, proven.pubkey) };

  // Bez dowodu trzymamy się klucza, któremu użytkownik już kiedyś zaufał dla tego konta.
  // (Chyba że profil wskazuje dziś inny klucz — wtedy stare zaufanie nie obowiązuje.)
  const pinned = Object.entries(contacts).find(([, contact]) => contact.trusted && contact.fwId === profile.id);
  if (pinned && (pinned[1].overridden || !assess(profile, pinned[0]).impostor)) {
    return { pubkey: pinned[0], ...pinned[1], ...assess(profile, pinned[0]) };
  }

  if (!claims.length) {
    throw new Error(`${profile.name} nie ma jeszcze klucza nostr powiązanego z kontem Filmweb.`);
  }
  if (claims.length > 1) {
    // Nie zgadujemy: kolejność i daty deklaracji ustawia ten, kto je publikuje.
    throw new Error(
      `Kilka kluczy (${claims.length}) podaje się za konto ${profile.name} i żaden nie jest potwierdzony w opisie profilu. ` +
        'Poproś tę osobę o wpisanie npub do opisu profilu albo podaj jej npub wprost.',
    );
  }
  return { pubkey: claims[0].pubkey, ...assess(profile, claims[0].pubkey, contacts) };
}

/** Dla nieznanego klucza: jakie konto deklaruje i czy opis profilu to potwierdza. */
export async function identifyPubkey(pubkey, { pool, relays, contacts }) {
  let fallback = null;
  for (const userId of await findClaimedUserIds(pool, relays, pubkey)) {
    const profile = await fetchFilmwebProfileById(userId).catch(() => null);
    if (!profile) continue;
    const result = assess(profile, pubkey, contacts);
    if (result.verified) return result;
    fallback ??= result;
  }
  return fallback;
}

/** Ponowna ocena znanego kontaktu (dowód mógł zniknąć z profilu albo się pojawić). */
export async function reassessContact(pubkey, contacts) {
  const contact = contacts[pubkey];
  if (!contact?.fwId) return null;
  // Błąd sieci rzuca wyjątek (nic nie zmieniamy); brak konta oznacza utratę potwierdzenia.
  const profile = await fetchFilmwebProfileById(contact.fwId);
  return profile
    ? assess(profile, pubkey, contacts)
    : { fwId: contact.fwId, nick: contact.nick, verified: false, impostor: false };
}
