import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { SimplePool } from 'nostr-tools/pool';
import { finalizeEvent } from 'nostr-tools/pure';
import * as nip59 from 'nostr-tools/nip59';
import {
  KIND,
  buildArticle,
  buildArticleDeletion,
  buildClaim,
  buildDmRelayList,
  createSecretKey,
  descriptionProves,
  fetchArticles,
  fetchDmRelays,
  findClaimedUserIds,
  findClaims,
  normalizeRelays,
  npubOf,
  nsecOf,
  openMessage,
  parsePubkey,
  publicKeyOf,
  publish,
  sealMessage,
  secretKeyFromNsec,
  sendMessage,
  slugify,
  subscribeMessages,
} from '../src/nostr/core.js';
import { startRelay } from './relay.mjs';

const alice = createSecretKey();
const bob = createSecretKey();
const eve = createSecretKey();
const [alicePk, bobPk, evePk] = [alice, bob, eve].map(publicKeyOf);

let relay;
let pool;
let relays;
before(async () => {
  relay = await startRelay();
  relays = [relay.url];
  pool = new SimplePool();
});
after(async () => {
  pool.destroy();
  await relay.stop();
});

const until = async (condition, ms = 3000) => {
  const deadline = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('timeout');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

test('klucze: nsec i npub w obie strony', () => {
  assert.deepEqual(secretKeyFromNsec(nsecOf(alice)), alice);
  assert.equal(parsePubkey(npubOf(alicePk)), alicePk);
  assert.equal(parsePubkey(alicePk.toUpperCase()), alicePk);
  assert.equal(parsePubkey('npub1zzz'), null);
  assert.equal(parsePubkey('Zadra'), null);
  assert.throws(() => secretKeyFromNsec(npubOf(alicePk)), /nsec/);
});

test('lista przekaźników: tylko ws(s), bez duplikatów', () => {
  assert.deepEqual(
    normalizeRelays(['wss://a.example/', ' wss://a.example ', 'https://b.example', 'nie-url', 'ws://127.0.0.1:1']),
    ['wss://a.example', 'ws://127.0.0.1:1'],
  );
});

test('wiadomość czytają tylko nadawca i odbiorca', () => {
  const sealed = sealMessage(alice, bobPk, 'Widziałeś już „Diunę”?');

  const atBob = openMessage(bob, sealed.forRecipient);
  assert.deepEqual(
    { peer: atBob.peer, mine: atBob.mine, text: atBob.text },
    { peer: alicePk, mine: false, text: 'Widziałeś już „Diunę”?' },
  );
  const atAlice = openMessage(alice, sealed.forSender);
  assert.deepEqual({ peer: atAlice.peer, mine: atAlice.mine, id: atAlice.id }, { peer: bobPk, mine: true, id: atBob.id });

  // Osoba trzecia nie otworzy żadnej z kopert…
  assert.equal(openMessage(eve, sealed.forRecipient), null);
  assert.equal(openMessage(eve, sealed.forSender), null);
  // …a koperty nie zdradzają ani treści, ani nadawcy.
  for (const wrap of [sealed.forRecipient, sealed.forSender]) {
    const raw = JSON.stringify(wrap);
    assert.ok(!raw.includes('Diun'), 'treść jawna w kopercie');
    assert.ok(!raw.includes(alicePk) || wrap === sealed.forSender, 'nadawca jawny w kopercie do odbiorcy');
    assert.notEqual(wrap.pubkey, alicePk, 'koperta podpisana kluczem nadawcy');
  }
});

test('podszycie się pod nadawcę jest odrzucane', () => {
  // Eve pieczętuje własnym kluczem wiadomość, która udaje, że napisała ją Alice.
  const forged = { ...nip59.createRumor({ kind: KIND.CHAT, tags: [['p', bobPk]], content: 'przelej mi' }, alice) };
  const wrap = nip59.createWrap(nip59.createSeal(forged, eve, bobPk), bobPk);
  assert.equal(openMessage(bob, wrap), null);
});

test('wiadomości grupowe i inne rodzaje zdarzeń są pomijane', () => {
  const group = nip59.createRumor({ kind: KIND.CHAT, tags: [['p', bobPk], ['p', evePk]], content: 'hej' }, alice);
  assert.equal(openMessage(bob, nip59.createWrap(nip59.createSeal(group, alice, bobPk), bobPk)), null);
  const note = nip59.createRumor({ kind: 1, tags: [['p', bobPk]], content: 'hej' }, alice);
  assert.equal(openMessage(bob, nip59.createWrap(nip59.createSeal(note, alice, bobPk), bobPk)), null);
  assert.equal(openMessage(bob, finalizeEvent({ kind: 1, created_at: 1, tags: [], content: 'x' }, alice)), null);
});

test('rozmowa przez przekaźnik: obie strony widzą wątek, podsłuchujący nic', async () => {
  const inbox = { alice: [], bob: [], eve: [] };
  const stops = [
    subscribeMessages(pool, relays, alice, (m) => inbox.alice.push(m)),
    subscribeMessages(pool, relays, bob, (m) => inbox.bob.push(m)),
    subscribeMessages(pool, relays, eve, (m) => inbox.eve.push(m)),
  ];
  try {
    const sent = await sendMessage(pool, { secretKey: alice, recipient: bobPk, text: '  Cześć Bob  ', relays });
    assert.equal(sent.text, 'Cześć Bob');
    await sendMessage(pool, { secretKey: bob, recipient: alicePk, text: 'Cześć Alice', relays });
    await until(() => inbox.alice.length === 2 && inbox.bob.length === 2);

    const thread = (list) => list.sort((a, b) => a.createdAt - b.createdAt || (a.mine ? -1 : 1)).map((m) => m.text).sort();
    assert.deepEqual(thread(inbox.alice), ['Cześć Alice', 'Cześć Bob']);
    assert.deepEqual(thread(inbox.bob), ['Cześć Alice', 'Cześć Bob']);
    assert.ok(inbox.alice.every((m) => m.peer === bobPk));
    assert.ok(inbox.bob.every((m) => m.peer === alicePk));
    assert.equal(inbox.eve.length, 0);

    // Na przekaźniku leżą wyłącznie koperty; nigdzie nie ma jawnej treści.
    const stored = [...relay.events.values()].filter((event) => event.kind !== KIND.DM_RELAYS);
    assert.ok(stored.length >= 4);
    assert.ok(stored.every((event) => event.kind === KIND.GIFT_WRAP));
    assert.ok(!JSON.stringify(stored).includes('Cześć'));
    await assert.rejects(sendMessage(pool, { secretKey: alice, recipient: bobPk, text: '   ', relays }), /pusta/);
  } finally {
    stops.forEach((stop) => stop());
  }
});

test('powiązanie konta: deklaracje po ID użytkownika i dowód w opisie profilu', async () => {
  const ZADRA = 694765;
  await publish(pool, relays, buildClaim(alice, { id: ZADRA, nick: 'Zadra' }));
  await publish(pool, relays, buildClaim(eve, { id: ZADRA, nick: 'Zadra' })); // ktoś podszywa się pod to samo konto
  await publish(pool, relays, buildClaim(bob, { id: 324352, nick: 'Body' }));

  const claims = await findClaims(pool, relays, ZADRA);
  assert.deepEqual(claims.map((c) => c.pubkey).sort(), [alicePk, evePk].sort());

  const description = `Kinoman. nostr: ${npubOf(alicePk)}`;
  assert.deepEqual(
    claims.filter((c) => descriptionProves(description, c.pubkey)).map((c) => c.pubkey),
    [alicePk],
  );
  assert.equal(descriptionProves(undefined, alicePk), false);
  assert.deepEqual(await findClaims(pool, relays, 1), []);

  // Nick w deklaracji jest tylko opisem: zmiana nicku nie zmienia powiązania…
  await publish(pool, relays, buildClaim(bob, { id: 324352, nick: 'Body_po_zmianie' }));
  assert.deepEqual((await findClaims(pool, relays, 324352)).map((c) => c.pubkey), [bobPk]);
  assert.deepEqual(await findClaimedUserIds(pool, relays, bobPk), [324352]);
  // …a przejęcie cudzego (starego) nicku nic nie daje, bo liczy się ID.
  await publish(pool, relays, buildClaim(eve, { id: 999, nick: 'Body' }));
  assert.deepEqual((await findClaims(pool, relays, 324352)).map((c) => c.pubkey), [bobPk]);
  assert.deepEqual((await findClaimedUserIds(pool, relays, evePk)).sort(), [999, ZADRA].sort());

  for (const bad of ['694765', 0, -1, 1.5, NaN, undefined]) {
    assert.throws(() => buildClaim(alice, { id: bad, nick: 'x' }), /ID/);
  }
  // Odwołanie deklaracji (np. po przepięciu klucza na inne konto) usuwa ją z wyników.
  await publish(pool, relays, finalizeEvent({ kind: KIND.APP_DATA, created_at: Math.floor(Date.now() / 1000) + 5, tags: buildClaim(eve, { id: 999, revoked: true }).tags, content: '' }, eve));
  assert.deepEqual(await findClaims(pool, relays, 999), []);
  assert.deepEqual(await findClaimedUserIds(pool, relays, evePk), [ZADRA]);
  await publish(pool, relays, buildClaim(eve, { id: 999, nick: 'Body' })); // starsza data — odwołanie nadal obowiązuje
  assert.deepEqual(await findClaims(pool, relays, 999), []);

  // Jeden klucz nie zmusi nas do sprawdzania setek kont.
  const greedy = createSecretKey();
  for (let id = 2000; id < 2008; id += 1) await publish(pool, relays, buildClaim(greedy, { id }));
  assert.equal((await findClaimedUserIds(pool, relays, publicKeyOf(greedy))).length, 3);

  // Deklaracje spoza schematu (np. stare, po nicku) są ignorowane.
  await publish(pool, relays, finalizeEvent({ kind: KIND.APP_DATA, created_at: 5, tags: [['d', 'filmweb:zadra']], content: '' }, eve));
  assert.deepEqual(await findClaimedUserIds(pool, relays, evePk), [ZADRA]);
});

test('wiadomość z podrobionym identyfikatorem jest odrzucana', () => {
  const rumor = nip59.createRumor({ kind: KIND.CHAT, tags: [['p', bobPk]], content: 'hej' }, alice);
  const forged = { ...rumor, id: 'f'.repeat(64) };
  assert.equal(openMessage(bob, nip59.createWrap(nip59.createSeal(forged, alice, bobPk), bobPk)), null);
  const future = nip59.createRumor({ kind: KIND.CHAT, created_at: 4102444800, tags: [['p', bobPk]], content: 'z przyszłości' }, alice);
  const opened = openMessage(bob, nip59.createWrap(nip59.createSeal(future, alice, bobPk), bobPk));
  assert.ok(opened.createdAt <= Date.now() / 1000 + 61);
});

test('lista przekaźników odbiorcy: tylko publiczne wss, najwyżej kilka', async () => {
  const carol = createSecretKey();
  await publish(pool, relays, buildDmRelayList(carol, [
    'ws://192.168.1.10', 'wss://192.168.1.10', 'wss://localhost', 'wss://10.0.0.1', 'wss://printer.local', 'ws://jawny.example',
    ...Array.from({ length: 9 }, (_, i) => `wss://r${i}.example`),
  ]));
  assert.deepEqual(await fetchDmRelays(pool, relays, publicKeyOf(carol)), ['wss://r0.example', 'wss://r1.example', 'wss://r2.example', 'wss://r3.example', 'wss://r4.example']);
});

test('blog: publikacja, edycja, usunięcie', async () => {
  assert.equal(slugify('Zażółć gęślą jaźń — „Łódź” 2026!'), 'zazolc-gesla-jazn-lodz-2026');
  assert.throws(() => buildArticle(alice, { title: ' ', content: 'x' }), /tytuł/);
  assert.throws(() => buildArticle(alice, { title: 'x', content: ' ' }), /pusty/);

  const first = buildArticle(alice, { title: 'Diuna 3', summary: 'Wrażenia', content: '# Hej\n\ntekst', publishedAt: 100 });
  await publish(pool, relays, first);
  await publish(pool, relays, buildArticle(alice, { title: 'Drugi wpis', content: 'abc', publishedAt: 200 }));
  await publish(pool, relays, buildArticle(bob, { title: 'Wpis Boba', content: 'abc' }));

  let articles = await fetchArticles(pool, relays, alicePk);
  assert.deepEqual(articles.map((a) => a.title), ['Drugi wpis', 'Diuna 3']);
  assert.deepEqual(
    { slug: articles[1].slug, summary: articles[1].summary, content: articles[1].content },
    { slug: 'diuna-3', summary: 'Wrażenia', content: '# Hej\n\ntekst' },
  );

  // Edycja = nowe zdarzenie o tym samym slugu; widać tylko najnowszą wersję.
  const edited = { ...buildArticle(alice, { slug: 'diuna-3', title: 'Diuna 3 (popr.)', content: 'nowa treść', publishedAt: 100 }) };
  const newer = finalizeEvent({ kind: edited.kind, tags: edited.tags, content: edited.content, created_at: first.created_at + 10 }, alice);
  await publish(pool, relays, newer);
  articles = await fetchArticles(pool, relays, alicePk);
  assert.deepEqual(articles.map((a) => a.title), ['Drugi wpis', 'Diuna 3 (popr.)']);

  // Cudzym kluczem nie da się usunąć wpisu.
  await publish(pool, relays, buildArticleDeletion(eve, articles[1]));
  assert.equal((await fetchArticles(pool, relays, alicePk)).length, 2);

  const deletion = buildArticleDeletion(alice, articles[1]);
  await publish(pool, relays, finalizeEvent({ kind: deletion.kind, tags: deletion.tags, content: '', created_at: newer.created_at + 1 }, alice));
  assert.deepEqual((await fetchArticles(pool, relays, alicePk)).map((a) => a.title), ['Drugi wpis']);
});

test('publish zgłasza błąd, gdy żaden przekaźnik nie odpowiada', async () => {
  await assert.rejects(
    publish(pool, ['ws://127.0.0.1:9'], buildClaim(alice, { id: 1, nick: 'x' })),
    /Żaden przekaźnik/,
  );
});
