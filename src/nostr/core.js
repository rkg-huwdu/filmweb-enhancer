// Logika nostr niezależna od przeglądarki: klucze, powiązanie z nickiem Filmwebu,
// wiadomości prywatne (NIP-17: NIP-44 + gift wrap) i blog (NIP-23).
// Funkcje sieciowe dostają `pool` (SimplePool) i listę przekaźników z zewnątrz.
import { finalizeEvent, generateSecretKey, getEventHash, getPublicKey, verifyEvent } from 'nostr-tools/pure';
import * as nip19 from 'nostr-tools/nip19';
import * as nip59 from 'nostr-tools/nip59';

export const KIND = Object.freeze({
  DELETE: 5,
  CHAT: 14,
  GIFT_WRAP: 1059,
  DM_RELAYS: 10050,
  ARTICLE: 30023,
  APP_DATA: 30078,
});

export const DEFAULT_RELAYS = Object.freeze([
  'wss://relay.damus.io',
  'wss://nos.lol',
  'wss://relay.primal.net',
]);

const now = () => Math.floor(Date.now() / 1000);
const tagValue = (event, name) => event.tags.find((tag) => tag[0] === name)?.[1];

// --- Klucze -----------------------------------------------------------------

export function createSecretKey() {
  return generateSecretKey();
}

export const publicKeyOf = (secretKey) => getPublicKey(secretKey);
export const nsecOf = (secretKey) => nip19.nsecEncode(secretKey);
export const npubOf = (pubkey) => nip19.npubEncode(pubkey);

export function secretKeyFromNsec(nsec) {
  const decoded = nip19.decode(String(nsec).trim());
  if (decoded.type !== 'nsec') throw new Error('To nie jest klucz prywatny nsec.');
  return decoded.data;
}

/** Akceptuje npub albo 64-znakowy klucz hex. Zwraca hex albo null. */
export function parsePubkey(input) {
  const text = String(input ?? '').trim();
  if (/^[0-9a-f]{64}$/i.test(text)) return text.toLowerCase();
  if (!text.startsWith('npub1')) return null;
  try {
    const decoded = nip19.decode(text);
    return decoded.type === 'npub' ? decoded.data : null;
  } catch {
    return null;
  }
}

export function normalizeRelays(list) {
  const out = [];
  for (const entry of list || []) {
    let url;
    try {
      url = new URL(String(entry).trim());
    } catch {
      continue;
    }
    if (url.protocol !== 'wss:' && url.protocol !== 'ws:') continue;
    const text = url.href.replace(/\/$/, '');
    if (!out.includes(text)) out.push(text);
  }
  return out;
}

// --- Publikowanie i pobieranie ----------------------------------------------

/** Wysyła zdarzenie; sukces, gdy przyjął je przynajmniej jeden przekaźnik. */
export async function publish(pool, relays, event, secretKey) {
  const onauth = secretKey ? async (template) => finalizeEvent(template, secretKey) : undefined;
  const results = await Promise.allSettled(pool.publish(relays, event, { onauth, maxWait: 8000 }));
  const accepted = relays.filter((_, i) => results[i].status === 'fulfilled');
  if (!accepted.length) {
    const reasons = results.map((r) => r.reason?.message || String(r.reason)).join('; ');
    throw new Error(`Żaden przekaźnik nie przyjął zdarzenia (${reasons})`);
  }
  return { accepted, event };
}

/** Najnowsze zdarzenie dla każdego klucza (np. autor albo znacznik d). */
function latestBy(events, keyOf) {
  const latest = new Map();
  for (const event of events) {
    if (!verifyEvent(event)) continue;
    const key = keyOf(event);
    const current = latest.get(key);
    if (!current || event.created_at > current.created_at) latest.set(key, event);
  }
  return [...latest.values()];
}

// --- Powiązanie konto Filmwebu <-> klucz nostr -----------------------------
// Kluczem powiązania jest liczbowe ID użytkownika: jest niezmienne, a nick można
// zmienić (i ktoś inny może potem zająć stary). Nick w deklaracji jest tylko opisem.

const CLAIM_RE = /^filmweb:(\d+)$/;

export function claimTag(userId) {
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error('Nieprawidłowe ID użytkownika Filmwebu.');
  return `filmweb:${userId}`;
}

const MAX_CLAIMED_IDS = 3;
const isRevoked = (event) => event.tags.some((tag) => tag[0] === 'revoked');

/**
 * Deklaracja „ten klucz należy do użytkownika Filmwebu o tym ID”.
 * Z `revoked: true` zastępuje wcześniejszą deklarację jej odwołaniem.
 */
export function buildClaim(secretKey, { id, nick, revoked = false }) {
  const tags = [['d', claimTag(id)]];
  if (revoked) tags.push(['revoked', '1']);
  else {
    tags.push(['i', claimTag(id)]);
    if (nick) tags.push(['nick', String(nick)]);
  }
  return finalizeEvent({ kind: KIND.APP_DATA, created_at: now(), tags, content: '' }, secretKey);
}

/** Klucze, które zadeklarowały dane konto (każdy może — dowodem jest dopiero opis profilu). */
export async function findClaims(pool, relays, userId) {
  const tag = claimTag(userId);
  const events = await pool.querySync(relays, { kinds: [KIND.APP_DATA], '#d': [tag] }, { maxWait: 5000 });
  return latestBy(
    events.filter((event) => event.kind === KIND.APP_DATA && tagValue(event, 'd') === tag),
    (event) => event.pubkey,
  )
    .filter((event) => !isRevoked(event))
    .map((event) => ({ pubkey: event.pubkey }));
}

/** ID kont Filmwebu zadeklarowane przez dany klucz (do podpisania nieznanego rozmówcy). */
export async function findClaimedUserIds(pool, relays, pubkey) {
  const events = await pool.querySync(relays, { kinds: [KIND.APP_DATA], authors: [pubkey] }, { maxWait: 5000 });
  return latestBy(
    events.filter(
      (event) => event.kind === KIND.APP_DATA && event.pubkey === pubkey && CLAIM_RE.test(tagValue(event, 'd') || ''),
    ),
    (event) => tagValue(event, 'd'),
  )
    .filter((event) => !isRevoked(event))
    .sort((x, y) => y.created_at - x.created_at)
    .map((event) => Number(CLAIM_RE.exec(tagValue(event, 'd'))[1]))
    .filter(Number.isSafeInteger)
    .slice(0, MAX_CLAIMED_IDS); // jeden klucz nie może zmusić nas do setek zapytań
}

/** Dowód: właściciel konta wkleił swój npub do opisu profilu na Filmwebie. */
export function descriptionProves(description, pubkey) {
  return typeof description === 'string' && description.includes(npubOf(pubkey));
}

// --- Wiadomości prywatne (NIP-17) -------------------------------------------

const MAX_DM_RELAYS = 5;
const PRIVATE_HOST =
  /^(localhost|0\.|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|169\.254\.|\[|.*\.(local|internal|lan)$)/i;

export function buildDmRelayList(secretKey, relays) {
  return finalizeEvent(
    {
      kind: KIND.DM_RELAYS,
      created_at: now(),
      tags: relays.map((url) => ['relay', url]),
      content: '',
    },
    secretKey,
  );
}

export async function fetchDmRelays(pool, relays, pubkey) {
  const events = await pool.querySync(
    relays,
    { kinds: [KIND.DM_RELAYS], authors: [pubkey] },
    { maxWait: 4000 },
  );
  const [latest] = latestBy(
    events.filter((event) => event.kind === KIND.DM_RELAYS && event.pubkey === pubkey),
    (event) => event.pubkey,
  );
  if (!latest) return [];
  // Listę podaje odbiorca, więc ją ograniczamy: tylko szyfrowane połączenia do publicznych
  // hostów (żeby nie dało się skierować nas do sieci lokalnej) i najwyżej kilka adresów.
  return normalizeRelays(latest.tags.filter((tag) => tag[0] === 'relay').map((tag) => tag[1]))
    .filter((url) => url.startsWith('wss://') && !PRIVATE_HOST.test(new URL(url).hostname))
    .slice(0, MAX_DM_RELAYS);
}

/**
 * Szyfruje wiadomość osobno dla odbiorcy i dla nadawcy (kopia do własnej historii).
 * Treść i metadane rozmowy zna tylko tych dwoje: przekaźnik widzi jedynie
 * zaszyfrowaną kopertę podpisaną jednorazowym kluczem i adresata.
 */
export function sealMessage(secretKey, recipientPubkey, text, createdAt = now()) {
  const sender = getPublicKey(secretKey);
  const rumor = nip59.createRumor(
    { kind: KIND.CHAT, created_at: createdAt, tags: [['p', recipientPubkey]], content: text },
    secretKey,
  );
  const wrapFor = (pubkey) => nip59.createWrap(nip59.createSeal(rumor, secretKey, pubkey), pubkey);
  return {
    id: rumor.id,
    forRecipient: wrapFor(recipientPubkey),
    forSender: recipientPubkey === sender ? null : wrapFor(sender),
  };
}

/**
 * Otwiera kopertę zaadresowaną do nas. Zwraca wiadomość albo null, jeśli koperta
 * nie jest dla nas, jest uszkodzona, podszywa się pod kogoś lub nie jest rozmową 1:1.
 */
export function openMessage(secretKey, wrap) {
  let rumor;
  try {
    rumor = nip59.unwrapEvent(wrap, secretKey); // sprawdza podpis i zgodność autora
  } catch {
    return null;
  }
  if (rumor.kind !== KIND.CHAT || typeof rumor.content !== 'string') return null;
  if (!Array.isArray(rumor.tags) || !Number.isFinite(rumor.created_at)) return null;
  // ID podaje nadawca; bez sprawdzenia mógłby nim „zasłonić” inną wiadomość.
  if (getEventHash(rumor) !== rumor.id) return null;
  const recipients = rumor.tags.filter((tag) => tag[0] === 'p').map((tag) => tag[1]);
  if (recipients.length !== 1) return null;
  const me = getPublicKey(secretKey);
  const mine = rumor.pubkey === me;
  if (!mine && recipients[0] !== me) return null;
  return {
    id: rumor.id,
    peer: mine ? recipients[0] : rumor.pubkey,
    mine,
    text: rumor.content,
    createdAt: Math.min(rumor.created_at, now() + 60), // bez dat z przyszłości
  };
}

export async function sendMessage(pool, { secretKey, recipient, text, relays }) {
  const body = String(text).trim();
  if (!body) throw new Error('Wiadomość jest pusta.');
  const theirs = await fetchDmRelays(pool, relays, recipient).catch(() => []);
  const sealed = sealMessage(secretKey, recipient, body);
  // Na przekaźnikach wskazanych przez odbiorcę nie logujemy się swoim kluczem —
  // inaczej taki przekaźnik powiązałby nas z kopertą, którą NIP-17 ma ukrywać.
  const extra = theirs.filter((url) => !relays.includes(url));
  const [own, foreign] = await Promise.allSettled([
    publish(pool, relays, sealed.forRecipient, secretKey),
    extra.length ? publish(pool, extra, sealed.forRecipient) : Promise.reject(new Error('brak')),
  ]);
  if (own.status === 'rejected' && foreign.status === 'rejected') throw own.reason;
  if (sealed.forSender) {
    await publish(pool, relays, sealed.forSender, secretKey).catch(() => {});
  }
  return openMessage(secretKey, sealed.forSender || sealed.forRecipient);
}

/** Nasłuchuje kopert do nas (historia + nowe). Zwraca funkcję kończącą nasłuch. */
export function subscribeMessages(pool, relays, secretKey, onMessage) {
  const seen = new Set();
  const sub = pool.subscribeMany(
    relays,
    { kinds: [KIND.GIFT_WRAP], '#p': [getPublicKey(secretKey)] },
    {
      onauth: async (template) => finalizeEvent(template, secretKey),
      onevent(wrap) {
        const message = openMessage(secretKey, wrap);
        if (!message || seen.has(message.id)) return;
        seen.add(message.id);
        onMessage(message);
      },
    },
  );
  return () => sub.close();
}

// --- Blog (NIP-23) ----------------------------------------------------------

export function slugify(title) {
  const base = String(title)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'L')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return base || `wpis-${now()}`;
}

export function buildArticle(secretKey, { slug, title, summary = '', content, publishedAt }) {
  if (!String(title).trim()) throw new Error('Wpis musi mieć tytuł.');
  if (!String(content).trim()) throw new Error('Wpis jest pusty.');
  const tags = [
    ['d', slug || slugify(title)],
    ['title', String(title).trim()],
    ['published_at', String(publishedAt || now())],
    ['t', 'filmweb'],
  ];
  if (String(summary).trim()) tags.push(['summary', String(summary).trim()]);
  return finalizeEvent({ kind: KIND.ARTICLE, created_at: now(), tags, content }, secretKey);
}

export function parseArticle(event) {
  return {
    id: event.id,
    pubkey: event.pubkey,
    slug: tagValue(event, 'd') || '',
    title: tagValue(event, 'title') || '(bez tytułu)',
    summary: tagValue(event, 'summary') || '',
    content: event.content,
    publishedAt: Number(tagValue(event, 'published_at')) || event.created_at,
    updatedAt: event.created_at,
  };
}

export async function fetchArticles(pool, relays, pubkey) {
  const [events, deletions] = await Promise.all([
    pool.querySync(relays, { kinds: [KIND.ARTICLE], authors: [pubkey] }, { maxWait: 6000 }),
    pool.querySync(relays, { kinds: [KIND.DELETE], authors: [pubkey], '#k': [String(KIND.ARTICLE)] }, { maxWait: 6000 }),
  ]);
  const deletedAt = new Map(); // adres wpisu -> czas usunięcia
  for (const event of deletions) {
    if (event.pubkey !== pubkey || !verifyEvent(event)) continue;
    for (const tag of event.tags) {
      if (tag[0] === 'a') deletedAt.set(tag[1], Math.max(deletedAt.get(tag[1]) || 0, event.created_at));
    }
  }
  return latestBy(
    events.filter((event) => event.kind === KIND.ARTICLE && event.pubkey === pubkey),
    (event) => tagValue(event, 'd') || '',
  )
    .filter((event) => {
      const address = `${KIND.ARTICLE}:${pubkey}:${tagValue(event, 'd') || ''}`;
      return !(deletedAt.get(address) >= event.created_at);
    })
    .map(parseArticle)
    .sort((a, b) => b.publishedAt - a.publishedAt);
}

export function buildArticleDeletion(secretKey, article) {
  return finalizeEvent(
    {
      kind: KIND.DELETE,
      created_at: now(),
      tags: [
        ['a', `${KIND.ARTICLE}:${article.pubkey}:${article.slug}`],
        ['e', article.id],
        ['k', String(KIND.ARTICLE)],
      ],
      content: '',
    },
    secretKey,
  );
}
