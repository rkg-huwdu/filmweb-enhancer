// Test na żywym filmweb.pl z załadowanym dodatkiem (dist/chrome).
// Użycie: npm run build && node scripts/e2e.mjs [katalog-na-zrzuty]
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from './browser.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const shots = process.argv[2] || join(root, 'dist', 'screenshots');
await mkdir(shots, { recursive: true });

const FILM = 'https://www.filmweb.pl/film/Skazani+na+Shawshank-1994-1048';
const browser = await launch({
  enableExtensions: [join(root, 'dist', 'chrome')],
  defaultViewport: { width: 1280, height: 900 },
});

const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push(['ok', name]);
  } catch (error) {
    results.push(['FAIL', `${name}: ${error.message}`]);
  }
}

try {
  const workerTarget = await browser.waitForTarget(
    (target) => target.type() === 'service_worker' && target.url().endsWith('background.js'),
    { timeout: 15000 },
  );
  const worker = await workerTarget.worker();
  const setSettings = (patch) => worker.evaluate((p) => chrome.storage.sync.set(p), patch);

  const page = await browser.newPage();
  // Baner zgód zasłania zrzuty; chowamy go bez wyrażania zgody.
  await page.evaluateOnNewDocument(() => {
    const style = document.createElement('style');
    style.textContent = '#didomi-host{display:none!important}body{overflow:auto!important}';
    document.documentElement.append(style);
  });
  const open = async (url) => {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await new Promise((resolve) => setTimeout(resolve, 3500));
  };
  const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`) });

  await setSettings({ darkMode: false, blockAds: true, showDuration: true, hiddenUsers: [] });
  await open('https://www.filmweb.pl/serials');

  await check('klasy funkcji na <html>', async () => {
    const classes = await page.evaluate(() => document.documentElement.className);
    assert.match(classes, /fwe-noads/);
    assert.match(classes, /fwe-durations/);
    assert.doesNotMatch(classes, /fwe-dark/);
  });

  await check('plakietki czasu na plakatach seriali', async () => {
    const texts = await page.evaluate(() =>
      [...document.querySelectorAll('.fwe-duration')].map((el) => el.textContent),
    );
    assert.ok(texts.length >= 3, `plakietek: ${texts.length}`);
    assert.ok(texts.some((text) => text.includes('/ odc.')), `brak "/ odc.": ${texts.slice(0, 5)}`);
    assert.ok(texts.every((text) => /^(\d+h)?( ?\d+m)?( \/ odc\.)?$/.test(text)), texts.join('|'));
  });
  await shot('serials-light');

  await check('zestaw reguł blokujących reklamy włączony', async () => {
    const enabled = await worker.evaluate(() => chrome.declarativeNetRequest.getEnabledRulesets());
    assert.deepEqual(enabled, ['ads']);
  });

  await open('https://www.filmweb.pl/ranking/film');
  await check('plakietki czasu filmów (ranking)', async () => {
    const first = await page.evaluate(
      () => document.querySelector('.rankingCard .fwe-duration')?.textContent,
    );
    assert.equal(first, '2h 22m');
  });
  await check('sloty reklamowe ukryte', async () => {
    const visible = await page.evaluate(
      () =>
        [...document.querySelectorAll('[class~="fa"], [class*="faDesktop"], [class*="advertButton"]')].filter(
          (el) => el.getClientRects().length > 0,
        ).length,
    );
    assert.equal(visible, 0);
  });
  await check('strona sama rezygnuje z reklam (IRI.csa / moduł CSA = false)', async () => {
    const state = await page.evaluate(async () => {
      window.IRI.csa = Promise.resolve(true);
      window.IRI = { ...window.IRI, csa: Promise.resolve(true) };
      return {
        csa: await window.IRI.csa,
        module: await (await window.globals.module.CSAModule).state,
        da: window.IRI_DA,
        globals: typeof window.IRI.globals,
      };
    });
    assert.deepEqual(state, { csa: false, module: false, da: true, globals: 'object' });
  });
  await check('treść strony (.fa__wrapper) nadal widoczna', async () => {
    const cards = await page.evaluate(
      () => [...document.querySelectorAll('.rankingCard')].filter((el) => el.offsetHeight > 0).length,
    );
    assert.ok(cards > 5, `kart: ${cards}`);
  });
  await shot('ranking-light');

  await setSettings({ darkMode: true });
  await new Promise((resolve) => setTimeout(resolve, 500));
  await check('tryb ciemny przełącza się bez przeładowania', async () => {
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    assert.equal(bg, 'rgb(23, 23, 23)');
  });
  await shot('ranking-dark');

  for (const [name, url] of [
    ['home-dark', 'https://www.filmweb.pl/'],
    ['film-dark', FILM],
    ['serials-dark', 'https://www.filmweb.pl/serials'],
    ['news-dark', 'https://www.filmweb.pl/news'],
  ]) {
    await open(url);
    await shot(name);
    await page.evaluate(() => window.scrollTo(0, 1400));
    await new Promise((resolve) => setTimeout(resolve, 1200));
    await shot(`${name}-2`);
  }

  await check('tryb ciemny nakładany przed pierwszym malowaniem', async () => {
    await page.goto(FILM, { waitUntil: 'domcontentloaded' });
    const early = await page.evaluate(() => document.documentElement.classList.contains('fwe-dark'));
    assert.equal(early, true);
  });

  await open(`${FILM}/discussion`);
  const owners = await page.evaluate(() =>
    [...document.querySelectorAll('.forumTopic[data-owner]')].map((el) => el.dataset.owner),
  );
  await check('ukrywanie wątków wskazanego użytkownika', async () => {
    assert.ok(owners.length >= 2, `wątków: ${owners.length}`);
    const target = owners[0];
    await setSettings({ hiddenUsers: [target.toUpperCase()] });
    await new Promise((resolve) => setTimeout(resolve, 800));
    const state = await page.evaluate(
      (nick) =>
        [...document.querySelectorAll('.forumTopic[data-owner]')].map((el) => ({
          mine: el.dataset.owner === nick,
          visible: el.getClientRects().length > 0,
        })),
      target,
    );
    assert.ok(state.filter((s) => s.mine).every((s) => !s.visible), 'wątek autora nadal widoczny');
    assert.ok(state.filter((s) => !s.mine).some((s) => s.visible), 'ukryto cudze wątki');
    await setSettings({ hiddenUsers: [] });
    await new Promise((resolve) => setTimeout(resolve, 800));
    const back = await page.evaluate(() => document.querySelectorAll('[data-fwe-hidden-user]').length);
    assert.equal(back, 0, 'po usunięciu z listy wątki nie wróciły');
  });
  await shot('forum-dark');

  await check('karta filmu po najechaniu na plakat (z VOD)', async () => {
    await open('https://www.filmweb.pl/ranking/film');
    await page.hover('.rankingCard .efficientPoster img');
    const card = () => document.querySelector('#fwe-hover-card')?.shadowRoot.querySelector('.card:not([hidden])');
    await page.waitForFunction(card, { timeout: 8000 });
    const info = await page.evaluate(() => {
      const el = document.querySelector('#fwe-hover-card').shadowRoot.querySelector('.card');
      return {
        title: el.querySelector('h3').textContent,
        meta: el.querySelector('.meta').textContent,
        rating: /^★ \d,\d/.test(el.querySelector('.rating').textContent),
        vodHeader: el.querySelector('h4').textContent,
        vodCount: el.querySelector('h4 .count')?.textContent,
        offers: el.querySelectorAll('li').length,
        labels: [...el.querySelectorAll('.label')].map((n) => n.textContent),
        inViewport: el.getBoundingClientRect().right <= innerWidth && el.getBoundingClientRect().bottom <= innerHeight,
      };
    });
    assert.equal(info.title, 'Skazani na Shawshank');
    assert.equal(info.meta, 'The Shawshank Redemption · 1994 · 2h 22m');
    assert.ok(info.rating, 'brak oceny');
    assert.ok(info.offers >= 1, 'brak ofert VOD');
    assert.equal(info.vodCount, String(info.offers), 'licznik ofert w nagłówku VOD');
    assert.equal(info.vodHeader, `Gdzie obejrzeć (VOD) ${info.offers}`);
    assert.ok(info.labels.every((label) => /abonamencie|za darmo|wypożyczenie|zakup|dostępne/.test(label)), info.labels.join('|'));
    assert.ok(info.inViewport, 'karta wychodzi poza ekran');
    await shot('hover-card');

    // Filtr „tylko moje serwisy”: zostaje wybrany serwis, reszta jest zliczona pod listą.
    const firstName = await page.evaluate(() => document.querySelector('#fwe-hover-card').shadowRoot.querySelector('li .name').textContent);
    const providerId = await page.evaluate(async (name) => {
      const list = await (await fetch('/api/v1/vod/providers/list?countryCode=PL')).json();
      return list.find((item) => (item.displayName || item.name) === name).id;
    }, firstName);
    const lastName = await page.evaluate(() => [...document.querySelector('#fwe-hover-card').shadowRoot.querySelectorAll('li .name')].at(-1).textContent);
    const lastId = await page.evaluate(async (name) => {
      const list = await (await fetch('/api/v1/vod/providers/list?countryCode=PL')).json();
      return list.find((item) => (item.displayName || item.name) === name).id;
    }, lastName);
    const reopen = async () => {
      await page.mouse.move(5, 5);
      await page.waitForFunction(() => document.querySelector('#fwe-hover-card').shadowRoot.querySelector('.card').hidden, { timeout: 3000 });
      await page.hover('.rankingCard .efficientPoster img');
      await page.waitForFunction(card, { timeout: 8000 });
      return page.evaluate(() => {
        const el = document.querySelector('#fwe-hover-card').shadowRoot.querySelector('.card');
        return {
          header: el.querySelector('h4').textContent,
          names: [...el.querySelectorAll('li .name')].map((n) => n.textContent),
          mine: [...el.querySelectorAll('li.mine .name')].map((n) => n.textContent),
          more: el.querySelector('.more')?.textContent ?? null,
        };
      });
    };
    if (info.offers >= 2) {
      await setSettings({ myVod: [lastId], onlyMyVod: false });
      await new Promise((resolve) => setTimeout(resolve, 400));
      const onTop = await reopen();
      assert.equal(onTop.names[0], lastName, 'mój serwis nie jest na górze');
      assert.deepEqual(onTop.mine, [lastName]);
      assert.equal(onTop.names.length, info.offers);

      await setSettings({ myVod: [lastId], onlyMyVod: true });
      await new Promise((resolve) => setTimeout(resolve, 400));
      const only = await reopen();
      assert.deepEqual(only.names, [lastName]);
      assert.equal(only.header, 'W moich serwisach (VOD) 1');
      assert.equal(only.more, `W innych serwisach: ${info.offers - 1}`);
      await shot('hover-card-mine');
    }
    // Znacznik na plakacie: logo mojego serwisu przy tytułach, które w nim są — i tylko przy nich.
    await setSettings({ myVod: [lastId], onlyMyVod: false });
    await page.mouse.move(5, 5);
    await page.waitForFunction(() => document.querySelector('.rankingCard .fwe-vod'), { timeout: 15000 });
    await new Promise((resolve) => setTimeout(resolve, 2500));
    const marks = await page.evaluate(async (wanted) => {
      const out = [];
      // Plakaty są przetwarzane dopiero w pobliżu ekranu, więc sprawdzamy widoczne karty.
      for (const card of [...document.querySelectorAll('.rankingCard')].filter((el) => el.getBoundingClientRect().top < innerHeight)) {
        const offers = await (await fetch(`/api/v1/vod/film/${card.dataset.id}/providers/list?countryCode=PL`)).json().catch(() => []);
        const badge = card.querySelector('.fwe-vod');
        out.push({ id: card.dataset.id, expected: offers.some((offer) => offer.vodProvider === wanted), shown: Boolean(badge), title: badge?.title ?? null, logos: badge ? badge.querySelectorAll('img').length : 0 });
      }
      return out;
    }, lastId);
    assert.ok(marks.some((mark) => mark.shown), 'żaden plakat nie ma znacznika');
    for (const mark of marks) assert.equal(mark.shown, mark.expected, `plakat ${mark.id}: znacznik=${mark.shown}, oferta=${mark.expected}`);
    assert.ok(marks.filter((mark) => mark.shown).every((mark) => mark.title === `W Twoich serwisach: ${lastName}` && mark.logos === 1), JSON.stringify(marks));
    await shot('poster-vod');
    await setSettings({ myVod: [], onlyMyVod: false });
    await page.waitForFunction(() => !document.querySelector('.fwe-vod'), { timeout: 5000 });
    assert.ok(providerId > 0);
    await page.mouse.move(5, 5);
    await page.waitForFunction(() => document.querySelector('#fwe-hover-card').shadowRoot.querySelector('.card').hidden, { timeout: 3000 });
    // Każdy rodzaj plakatu w serwisie: karuzele strony głównej, filmografia, listy.
    const cardTitle = () =>
      document.querySelector('#fwe-hover-card')?.shadowRoot.querySelector('.card:not([hidden]) h3')?.textContent;
    for (const [url, selector] of [
      ['https://www.filmweb.pl/', '.homeMostPopularSection__item .poster'],
      ['https://www.filmweb.pl/', '.tvRecommendationsNavSection__item .poster, .crs__item .posterInfoBox--wide .poster'],
      ['https://www.filmweb.pl/person/Morgan+Freeman-176', '.personFilmographySection__filmPreview .poster'],
      ['https://www.filmweb.pl/person/Morgan+Freeman-176', '.personKnownForItem__poster'],
      ['https://www.filmweb.pl/vod', '.simplePoster__poster'],
    ]) {
      if (page.url() !== url) await open(url);
      await page.mouse.move(5, 5);
      const expected = await page.evaluate((sel) => {
        const box = [...document.querySelectorAll(sel)].find((el) => el.querySelector('img[src*="/fpo/"]'));
        box?.scrollIntoView({ block: 'center' });
        return box ? box.getAttribute('title') || box.querySelector('[title]')?.getAttribute('title') || box.querySelector('img').alt : null;
      }, selector);
      assert.ok(expected !== null, `brak plakatu ${selector} na ${url}`);
      await new Promise((resolve) => setTimeout(resolve, 700));
      const point = await page.evaluate((sel) => {
        const box = [...document.querySelectorAll(sel)].find((el) => el.querySelector('img[src*="/fpo/"]'));
        const rect = box.querySelector('img[src*="/fpo/"]').getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      }, selector);
      await page.mouse.move(point.x, point.y, { steps: 4 });
      await page.waitForFunction(cardTitle, { timeout: 8000 }).catch(() => {
        throw new Error(`karta nie pojawiła się nad ${selector} (${url})`);
      });
    }

    // Nad gwiazdką (wstążką) plakatu serwis pokazuje panel oceniania — karta ma wtedy zniknąć.
    const ribbon = await page.evaluate(() => {
      const el = [...document.querySelectorAll('.simplePoster__ribbon, .poster__ribbon')].find((r) => r.getClientRects().length && r.getBoundingClientRect().top > 80 && r.getBoundingClientRect().bottom < innerHeight);
      const rect = el?.getBoundingClientRect();
      return rect ? { x: rect.left + Math.min(14, rect.width / 2), y: rect.top + Math.min(14, rect.height / 2) } : null;
    });
    assert.ok(ribbon, 'nie znaleziono wstążki plakatu');
    await page.mouse.move(ribbon.x, ribbon.y, { steps: 3 });
    await new Promise((resolve) => setTimeout(resolve, 1200));
    assert.equal(await page.evaluate(cardTitle) ?? null, null, 'karta widoczna nad gwiazdką oceniania');
    // Panel oceniania ma własną kopię plakatu — nad nią karta też się nie pojawia.
    await page.mouse.move(ribbon.x + 60, ribbon.y + 90, { steps: 3 });
    await new Promise((resolve) => setTimeout(resolve, 1200));
    const inPanel = await page.evaluate((pt) => Boolean(document.elementFromPoint(pt.x + 60, pt.y + 90)?.closest('body > [data-placement]')), ribbon);
    assert.ok(inPanel, 'panel oceniania serwisu się nie otworzył (zmiana w serwisie?)');
    assert.equal(await page.evaluate(cardTitle) ?? null, null, 'karta widoczna nad panelem oceniania');
    await shot('hover-ribbon');
    await page.mouse.move(5, 5);
    await new Promise((resolve) => setTimeout(resolve, 800));

    // Gry: karta bez sekcji VOD i bez zapytań o dostawców.
    await open('https://www.filmweb.pl/ranking/game');
    const vodRequests = [];
    const onRequest = (request) => request.url().includes('/api/v1/vod/') && vodRequests.push(request.url());
    page.on('request', onRequest);
    await page.mouse.move(5, 5);
    await page.hover('.rankingCard .efficientPoster img');
    await page.waitForFunction(cardTitle, { timeout: 8000 });
    const game = await page.evaluate(() => {
      const el = document.querySelector('#fwe-hover-card').shadowRoot.querySelector('.card');
      return { title: el.querySelector('h3').textContent, vod: el.querySelectorAll('h4, ul').length, rating: Boolean(el.querySelector('.rating')) };
    });
    page.off('request', onRequest);
    assert.equal(game.vod, 0, 'karta gry pokazuje sekcję VOD');
    assert.ok(game.title.length > 0 && game.rating, JSON.stringify(game));
    assert.deepEqual(vodRequests, [], 'zapytania o VOD dla gry');
    await shot('hover-game');

    await open('https://www.filmweb.pl/ranking/film');
    await setSettings({ hoverCard: false });
    await new Promise((resolve) => setTimeout(resolve, 500));
    await page.hover('.rankingCard .efficientPoster img');
    await new Promise((resolve) => setTimeout(resolve, 1200));
    assert.equal(await page.evaluate(() => document.querySelector('#fwe-hover-card')?.shadowRoot.querySelector('.card').hidden ?? true), true);
    await setSettings({ hoverCard: true });
  });

  // NOSTR-OFF: blog i wiadomości tymczasowo wyłączone — zamiast tego sprawdzamy, że przycisków nie ma.
  // await check('przyciski nostr na profilu otwierają stronę dodatku', async () => {
  //   await open('https://www.filmweb.pl/user/michaloleszczyk');
  //   await page.waitForSelector('#fwe-profile-actions button', { timeout: 15000 });
  //   const labels = await page.$$eval('#fwe-profile-actions button', (els) => els.map((el) => el.textContent));
  //   assert.deepEqual(labels, ['✉ Wiadomość', '✎ Blog']);
  //   const opened = browser.waitForTarget((target) => target.url().includes('/app/app.html#/blog/'), { timeout: 8000 });
  //   await page.click('#fwe-profile-actions button:last-child');
  //   assert.match((await opened).url(), /app\/app\.html#\/blog\/michaloleszczyk$/);
  //   await setSettings({ nostr: false });
  //   await page.waitForFunction(() => !document.querySelector('#fwe-profile-actions'), { timeout: 5000 });
  //   await setSettings({ nostr: true });
  // });
  await check('nostr wyłączony: brak przycisków na profilu i strony dodatku w paczce', async () => {
    await open('https://www.filmweb.pl/user/michaloleszczyk');
    await new Promise((resolve) => setTimeout(resolve, 2500));
    assert.equal(await page.$('#fwe-profile-actions'), null);
    const { existsSync } = await import('node:fs');
    assert.equal(existsSync(join(root, 'dist', 'chrome', 'app')), false);
  });
  await shot('profile-dark');

  await setSettings({ darkMode: false, blockAds: false, showDuration: false });
  await new Promise((resolve) => setTimeout(resolve, 800));
  await check('wyłączenie funkcji zdejmuje klasy i reguły', async () => {
    const classes = await page.evaluate(() => document.documentElement.className);
    assert.doesNotMatch(classes, /fwe-(dark|noads|durations)/);
    const enabled = await worker.evaluate(() => chrome.declarativeNetRequest.getEnabledRulesets());
    assert.deepEqual(enabled, []);
  });
} finally {
  await browser.close();
}

for (const [status, name] of results) console.log(`${status.padEnd(4)} ${name}`);
console.log(`zrzuty: ${shots}`);
process.exit(results.some(([status]) => status === 'FAIL') ? 1 : 0);
