// Test bloga i wiadomości: dwie osobne przeglądarki z dodatkiem + lokalny przekaźnik.
// Nic nie wychodzi do publicznej sieci nostr; odpowiedzi API Filmwebu są podstawiane.
// Użycie: npm run build && node scripts/e2e-nostr.mjs [katalog-na-zrzuty]
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildClaim, createSecretKey, KIND, publicKeyOf, sealMessage } from '../src/nostr/core.js';
import { startRelay } from '../test/relay.mjs';
import { launch } from './browser.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const shots = process.argv[2] || join(root, 'dist', 'screenshots');
await mkdir(shots, { recursive: true });

const relay = await startRelay();
const profiles = []; // { id, name, description } podstawiane zamiast API Filmwebu
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function startUser() {
  const browser = await launch({
    enableExtensions: [join(root, 'dist', 'chrome')],
    defaultViewport: { width: 1100, height: 800 },
  });
  const target = await browser.waitForTarget((t) => t.type() === 'service_worker', { timeout: 15000 });
  const worker = await target.worker();
  // Stan nostr jest w IndexedDB dodatku — ustawiamy testowy przekaźnik, zanim powstanie tożsamość.
  await worker.evaluate(
    (url) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('fwe-nostr', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('kv');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction('kv', 'readwrite');
          tx.objectStore('kv').put({ relays: [url] }, 'state');
          tx.oncomplete = () => resolve();
        };
      }),
    relay.url,
  );
  const storageDump = () => worker.evaluate(async () => JSON.stringify([await chrome.storage.local.get(null), await chrome.storage.sync.get(null)]));
  const base = `chrome-extension://${new URL(target.url()).host}/app/app.html`;
  const page = await browser.newPage();
  await page.setRequestInterception(true);
  page.on('request', (request) => {
    const byNick = /filmweb\.pl\/api\/v1\/user\/([^/]+)\/preview/.exec(request.url());
    const byId = /filmweb\.pl\/api\/v1\/users\/(\d+)$/.exec(request.url());
    if (!byNick && !byId) return request.continue();
    const profile = byId
      ? profiles.find((item) => item.id === Number(byId[1]))
      : profiles.find((item) => item.name.toLowerCase() === decodeURIComponent(byNick[1]).toLowerCase());
    return profile
      ? request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(profile) })
      : request.respond({ status: 204, body: '' });
  });
  page.on('dialog', (dialog) => dialog.accept());
  const go = async (route) => {
    await page.goto('about:blank');
    await page.goto(`${base}#/${route}`);
    await sleep(400);
  };
  const clickText = (selector, text) =>
    page.evaluate(
      (sel, label) => [...document.querySelectorAll(sel)].find((el) => el.textContent.trim() === label).click(),
      selector,
      text,
    );
  const hasText = (text) => page.waitForFunction((t) => document.body.innerText.includes(t), { timeout: 8000 }, text);
  return { browser, page, go, clickText, hasText, storageDump };
}

const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push(['ok', name]);
  } catch (error) {
    results.push(['FAIL', `${name}: ${error.message.split('\n')[0]}`]);
  }
}

const alice = await startUser();
const bob = await startUser();
const SECRET = 'Tajne: widzimy się na Diunie o 20:00';

try {
  let aliceNpub;
  let bobNpub;

  await check('utworzenie tożsamości w obu przeglądarkach', async () => {
    for (const user of [alice, bob]) {
      await user.go('tozsamosc');
      await user.clickText('button', 'Utwórz tożsamość');
      await user.page.waitForSelector('p.mono');
    }
    aliceNpub = await alice.page.$eval('p.mono', (el) => el.textContent);
    bobNpub = await bob.page.$eval('p.mono', (el) => el.textContent);
    assert.match(aliceNpub, /^npub1[a-z0-9]{58}$/);
    assert.notEqual(aliceNpub, bobNpub);
  });

  await check('powiązanie nicku: najpierw ostrzeżenie, po wpisaniu npub do profilu — potwierdzenie', async () => {
    profiles.push({ id: 694765, name: 'Zadra', description: 'Kinomanka.' });
    await alice.page.type('#nick', 'zadra');
    await alice.clickText('button', 'Powiąż i opublikuj');
    await alice.hasText('Jeszcze niepotwierdzone');
    assert.ok([...relay.events.values()].some((e) => e.kind === KIND.APP_DATA && e.tags.some((t) => t[0] === 'd' && t[1] === 'filmweb:694765')));
    profiles[0].description = `Kinomanka. nostr: ${aliceNpub}`;
    await alice.clickText('button', 'Sprawdź ponownie');
    await alice.hasText('Twój klucz jest w opisie profilu');
  });
  await alice.page.screenshot({ path: join(shots, 'nostr-identity.png') });

  await check('Bob znajduje Alice po nicku (potwierdzona) i wysyła wiadomość', async () => {
    await bob.go('wiadomosci/Zadra');
    await bob.hasText('✓ potwierdzony');
    await bob.page.type('input[aria-label="Treść wiadomości"]', SECRET);
    await bob.clickText('button', 'Wyślij');
    await bob.page.waitForFunction((t) => document.querySelector('.bubble.mine')?.textContent.includes(t), {}, SECRET);
  });

  await check('Alice dostaje wiadomość i odpowiada; Bob widzi odpowiedź na żywo', async () => {
    await alice.go('wiadomosci');
    await alice.page.waitForSelector('.threads a');
    await alice.page.click('.threads a');
    await alice.page.waitForFunction((t) => document.querySelector('.bubble:not(.mine)')?.textContent.includes(t), {}, SECRET);
    await alice.page.type('input[aria-label="Treść wiadomości"]', 'Będę! <b>pogrubienie</b>');
    await alice.clickText('button', 'Wyślij');
    await bob.page.waitForFunction(() => document.querySelector('.bubble:not(.mine)')?.textContent.includes('Będę!'));
    assert.equal(await bob.page.$('.bubble b'), null, 'HTML z wiadomości został wyrenderowany');
  });
  await bob.page.screenshot({ path: join(shots, 'nostr-messages.png') });

  await check('historia rozmowy wraca po ponownym otwarciu', async () => {
    await bob.go('wiadomosci');
    await bob.page.waitForSelector('.threads a');
    await bob.page.click('.threads a');
    await bob.page.waitForFunction(() => document.querySelectorAll('.bubble').length === 2);
  });

  await check('przekaźnik przechowuje wyłącznie zaszyfrowane koperty', async () => {
    const wraps = [...relay.events.values()].filter((e) => e.kind === KIND.GIFT_WRAP);
    assert.equal(wraps.length, 4); // 2 wiadomości × (kopia odbiorcy + kopia nadawcy)
    const dump = JSON.stringify([...relay.events.values()]);
    assert.ok(!dump.includes('Diunie') && !dump.includes('Będę'), 'jawna treść na przekaźniku');
    assert.ok(![...relay.events.values()].some((e) => e.kind === KIND.CHAT), 'niezaszyfrowana wiadomość na przekaźniku');
  });

  await check('niepotwierdzony nick: ostrzeżenie i blokada do czasu świadomej zgody', async () => {
    const impostor = createSecretKey();
    relay.events.set('x', buildClaim(impostor, { id: 324352, nick: 'Body' }));
    profiles.push({ id: 324352, name: 'Body', description: 'bez klucza' });
    await bob.go('wiadomosci/Body');
    await bob.hasText('może trafić do kogoś, kto się podszywa');
    const input = 'input[aria-label="Treść wiadomości"]';
    assert.equal(await bob.page.$eval(input, (el) => el.disabled), true);
    await bob.clickText('button', 'Ufam temu kluczowi');
    await bob.page.waitForFunction((sel) => !document.querySelector(sel).disabled, {}, input);
  });

  await check('kilka niepotwierdzonych kluczy dla jednego konta: odmowa zamiast zgadywania', async () => {
    profiles.push({ id: 4242, name: 'Sporny', description: '' });
    relay.events.set('r1', buildClaim(createSecretKey(), { id: 4242, nick: 'Sporny' }));
    relay.events.set('r2', buildClaim(createSecretKey(), { id: 4242, nick: 'Sporny' }));
    await bob.go('wiadomosci/Sporny');
    await bob.hasText('żaden nie jest potwierdzony');
    assert.equal(await bob.page.$('input[aria-label="Treść wiadomości"]'), null);
  });

  await check('obcy klucz podający się za potwierdzone konto jest oznaczony jako podszycie', async () => {
    const mallory = createSecretKey();
    relay.events.set('m1', buildClaim(mallory, { id: 694765, nick: 'Zadra' }));
    const bobPk = (await import('nostr-tools/nip19')).decode(bobNpub).data;
    relay.events.set('m2', sealMessage(mallory, bobPk, 'To ja, Zadra, mam nowy klucz').forRecipient);
    await bob.go('wiadomosci');
    await bob.hasText('⚠ możliwe podszycie');
    await bob.go(`wiadomosci/${publicKeyOf(mallory)}`);
    await bob.hasText('To najpewniej podszycie');
    assert.equal(await bob.page.$eval('input[aria-label="Treść wiadomości"]', (el) => el.disabled), true);
    assert.equal(await bob.page.$$eval('.threads a', (items) => items.filter((a) => a.textContent.includes('✓ potwierdzony')).length), 1);
  });

  await check('potwierdzenie znika, gdy npub zniknie z opisu profilu', async () => {
    relay.events.delete('m1');
    relay.events.delete('m2');
    const alicePk = (await import('nostr-tools/nip19')).decode(aliceNpub).data;
    const saved = profiles[0].description;
    profiles[0].description = 'Kinomanka.';
    try {
      await bob.go(`wiadomosci/${alicePk}`);
      await bob.page.waitForFunction(() => document.querySelector('.thread-head')?.textContent.includes('niepotwierdzony'), { timeout: 8000 });
      assert.equal(await bob.page.$eval('input[aria-label="Treść wiadomości"]', (el) => el.disabled), true);
    } finally {
      profiles[0].description = saved;
    }
    await bob.go(`wiadomosci/${alicePk}`);
    await bob.hasText('✓ potwierdzony');
  });

  await check('klucz prywatny nie trafia do chrome.storage (widocznego dla skryptów na filmweb.pl)', async () => {
    for (const user of [alice, bob]) {
      const dump = await user.storageDump();
      assert.ok(!dump.includes('nsec1'), 'nsec w chrome.storage');
      assert.ok(!dump.includes('contacts'), 'kontakty w chrome.storage');
    }
  });

  await check('nieznany nick i nick bez klucza dają czytelny błąd', async () => {
    await bob.go('wiadomosci/NieMaTakiego');
    await bob.hasText('nie ma użytkownika');
    profiles.push({ id: 777, name: 'Samotnik', description: '' });
    await bob.go('wiadomosci/Samotnik');
    await bob.hasText('nie ma jeszcze klucza nostr');
  });

  await check('zmiana nicku nie zrywa powiązania; przejęty stary nick nie daje dostępu', async () => {
    // Alice zmienia nick; ktoś inny zakłada konto ze starym nickiem i deklaruje własny klucz.
    profiles[0].name = 'Zadra_2';
    const squatter = createSecretKey();
    profiles.push({ id: 5550001, name: 'Zadra', description: '' });
    relay.events.set('y', buildClaim(squatter, { id: 5550001, nick: 'Zadra' }));

    await bob.go('wiadomosci/Zadra_2');
    await bob.hasText('✓ potwierdzony');
    await bob.page.waitForFunction(() => document.querySelectorAll('.bubble').length === 2); // ta sama rozmowa co wcześniej
    await bob.go('wiadomosci/Zadra');
    await bob.hasText('może trafić do kogoś, kto się podszywa');
    assert.equal(await bob.page.$$eval('.bubble', (items) => items.length), 0, 'stary nick otworzył rozmowę z Alice');

    await alice.go('tozsamosc');
    await alice.hasText('Twój klucz jest w opisie profilu');
    assert.equal(await alice.page.$eval('#nick', (el) => el.value), 'Zadra_2');
    profiles[0].name = 'Zadra';
    profiles.splice(profiles.findIndex((item) => item.id === 5550001), 1);
    relay.events.delete('y');
    await alice.go('tozsamosc');
    await alice.page.waitForFunction(() => document.querySelector('#nick')?.value === 'Zadra');
  });

  await check('blog: Alice publikuje wpis, Bob czyta go po nicku', async () => {
    await alice.go('pisz');
    await alice.page.type('#title', 'Diuna: Część trzecia — wrażenia');
    await alice.page.type('#summary', 'Bez spoilerów.');
    await alice.page.type(
      '#content',
      '# Nagłówek\n\nAkapit z **pogrubieniem** i [linkiem](https://www.filmweb.pl).\n\n- raz\n- dwa\n\n<img src=x onerror="document.title=\'xss\'">\n\n[zły](javascript:alert(1))',
    );
    await alice.clickText('button', 'Opublikuj');
    await alice.page.waitForSelector('article h2');

    await bob.go('blog/Zadra');
    await bob.hasText('Diuna: Część trzecia — wrażenia');
    await bob.hasText('Bez spoilerów.');
    await bob.page.click('.posts a.title');
    await bob.page.waitForSelector('article h2');
    const article = await bob.page.$eval('article', (el) => ({
      heading: el.querySelector('h2').textContent,
      strong: el.querySelector('strong').textContent,
      items: el.querySelectorAll('li').length,
      links: [...el.querySelectorAll('a')].map((a) => a.getAttribute('href')),
      images: el.querySelectorAll('img').length,
    }));
    assert.deepEqual(article, { heading: 'Nagłówek', strong: 'pogrubieniem', items: 2, links: ['https://www.filmweb.pl/'], images: 0 });
    assert.notEqual(await bob.page.title(), 'xss');
    assert.equal(await bob.page.$('article + div button, .card button.danger'), null, 'czytelnik widzi przyciski autora');
  });
  await bob.page.screenshot({ path: join(shots, 'nostr-blog.png') });

  await check('blog: edycja i usunięcie wpisu przez autorkę', async () => {
    await alice.clickText('a', 'Edytuj');
    await alice.page.waitForFunction(() => document.querySelector('#title')?.value.startsWith('Diuna'));
    await alice.page.type('#title', ' (popr.)');
    await sleep(1100); // nowa wersja musi mieć późniejszy znacznik czasu
    await alice.clickText('button', 'Zapisz zmiany');
    await alice.hasText('(popr.)');
    await bob.go('blog/Zadra');
    await bob.hasText('(popr.)');
    assert.equal(await bob.page.$$eval('.posts li', (items) => items.length), 1);

    await sleep(1100);
    await alice.clickText('button', 'Usuń');
    await alice.hasText('Nie masz jeszcze wpisów.');
    await bob.go('blog/Zadra');
    await bob.hasText('nie opublikował jeszcze wpisów');
  });
} finally {
  await alice.browser.close();
  await bob.browser.close();
  await relay.stop();
}

for (const [status, name] of results) console.log(`${status.padEnd(4)} ${name}`);
process.exit(results.some(([status]) => status === 'FAIL') ? 1 : 0);
