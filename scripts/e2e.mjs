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

  await setSettings({ darkMode: false, showDuration: true, hiddenUsers: [] });
  await open('https://www.filmweb.pl/serials');

  await check('klasy funkcji na <html>', async () => {
    const classes = await page.evaluate(() => document.documentElement.className);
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

  await open('https://www.filmweb.pl/ranking/film');
  await check('plakietki czasu filmów (ranking)', async () => {
    const first = await page.evaluate(
      () => document.querySelector('.rankingCard .fwe-duration')?.textContent,
    );
    assert.equal(first, '2h 22m');
  });
  await check('karty rankingu widoczne', async () => {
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

  // Konto: sesji logowania w teście nie ma, więc odpowiedzi tras konta są podstawiane.
  // Klucze tras to ścieżki po /api/v1/. Nieznane trasy konta (logged/…) odpowiadają 404,
  // a żądania POST trafiają do `posted` i dostają odpowiedź 200.
  const posted = [];
  const mockAccount = async (routes, run) => {
    const onRequest = (request) => {
      const match = /\/api\/v1\/([^#]*)$/.exec(request.url());
      if (!match) return request.continue();
      if (request.method() === 'POST') {
        posted.push({ path: match[1], body: JSON.parse(request.postData() || 'null'), xsrf: request.headers()['x-xsrf-token'] ?? null });
        return request.respond({ status: 200, contentType: 'application/json', body: '{}' });
      }
      const body = routes[match[1]];
      // Niepodane listy profilu są puste, żeby prawdziwe dane profilu nie mieszały się z podstawionymi
      // (chyba że test prosi o prawdziwe: liveProfile).
      if (body === undefined && !routes.liveProfile && /^user\/[^/]+\/(vote|want2see)\//.test(match[1])) {
        return request.respond({ status: 200, contentType: 'application/json', body: '[]' });
      }
      if (body === undefined && !match[1].startsWith('logged/')) return request.continue();
      return request.respond(
        body === undefined
          ? { status: 404, body: '' }
          : { status: 200, contentType: 'application/json', body: JSON.stringify(body) },
      );
    };
    await page.setRequestInterception(true);
    page.on('request', onRequest);
    try {
      await run();
    } finally {
      page.off('request', onRequest);
      await page.setRequestInterception(false);
    }
  };
  const refreshAccount = () =>
    worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ url: '*://*.filmweb.pl/*' });
      const reply = await chrome.tabs.sendMessage(tab.id, { type: 'fwe:account-refresh' });
      return { reply, saved: (await chrome.storage.local.get('fwe:account'))['fwe:account'] };
    });

  await check('dane konta: oceny i lista „chcę obejrzeć” trafiają do pamięci dodatku', async () => {
    await mockAccount(
      {
        'logged/info': { name: 'michaloleszczyk' },
        'logged/vote/title/film?page=1': [{ entity: 1048, rate: 10, viewDate: 20240131, timestamp: 1700000000000, favorite: true }],
        liveProfile: true,
      },
      async () => {
        const { reply, saved } = await refreshAccount();
        assert.deepEqual(reply, { ok: true });
        assert.equal(saved.user, 'michaloleszczyk');
        assert.deepEqual(saved.ratings.film[0], { id: 1048, rate: 10, timestamp: 1700000000000, viewDate: '2024-01-31', favorite: true });
        // Trasa konta oddała jeden film — reszta tytułów (ponad sto, więc kilka stron) pochodzi z listy profilu.
        assert.ok(saved.ratings.film.length > 100, `filmów: ${saved.ratings.film.length}`);
        assert.equal(new Set(saved.ratings.film.map((vote) => vote.id)).size, saved.ratings.film.length, 'powtórzone filmy');
        assert.ok(saved.ratings.serial.length > 5, `seriali: ${saved.ratings.serial.length}`);
        assert.ok(saved.wantToSee.film.length > 5, `chcę obejrzeć: ${saved.wantToSee.film.length}`);
      },
    );
  });

  await check('dane konta: bez logowania nic nie jest zapisywane jako konto', async () => {
    await mockAccount({}, async () => {
      const { reply, saved } = await refreshAccount();
      assert.deepEqual(reply, { ok: false });
      assert.equal(saved.user, null);
    });
  });

  await check('ustawienia: odświeżenie konta i eksport CSV / JSON', async () => {
    const popup = await browser.newPage();
    try {
      await popup.setViewport({ width: 360, height: 900 });
      // Pobierany plik przechwytujemy w chwili tworzenia adresu blob.
      await popup.evaluateOnNewDocument(() => {
        window.fweBlobs = [];
        const original = URL.createObjectURL.bind(URL);
        URL.createObjectURL = (blob) => {
          window.fweBlobs.push(blob.text());
          return original(blob);
        };
      });
      await popup.goto(new URL('popup/options.html', workerTarget.url()).href);
      await popup.waitForFunction(() => /Brak danych/.test(document.querySelector('#account-status').textContent));
      assert.equal(await popup.$eval('#export-csv', (el) => el.disabled), true);

      await mockAccount(
        {
          'logged/info': { name: 'michaloleszczyk' },
          'logged/vote/title/film?page=1': [
            { entity: 1048, rate: 10, viewDate: 20240131, timestamp: 1700000000000, favorite: true },
            { entity: 683, rate: 6, timestamp: 1700000001000 },
          ],
          'logged/vote/title/serial?page=1': [{ entity: 430668, rate: 9, timestamp: 1700000002000 }],
          'user/michaloleszczyk/want2see/film?page=1': [{ entity: 10091549, timestamp: 1700000003000, level: 3 }],
          'user/michaloleszczyk/want2see/serial?page=1': [{ entity: 10087654, timestamp: 1700000004000, level: 3 }],
        },
        async () => {
          await popup.click('#account-refresh');
          await popup.waitForFunction(() => /michaloleszczyk: 3 ocen, 2 na liście/.test(document.querySelector('#account-status').textContent), { timeout: 30000 });
        },
      );

      await popup.click('#export-csv');
      await popup.waitForFunction(() => /Zapisano 5 pozycji/.test(document.querySelector('#account-progress').textContent), { timeout: 30000 });
      await popup.click('#export-json');
      await popup.waitForFunction(() => window.fweBlobs.length === 2, { timeout: 30000 });
      const [csv, json] = await popup.evaluate(() => Promise.all(window.fweBlobs));
      const lines = csv.trimEnd().split('\r\n');
      assert.equal(lines.length, 6);
      assert.match(lines[1], /^oceny,film,1048,Skazani na Shawshank,The Shawshank Redemption,1994,10,tak,2024-01-31,/);
      assert.match(lines[3], /^oceny,serial,430668,Breaking Bad,Breaking Bad,2008,9,,,/);
      assert.match(lines[4], /^chcę obejrzeć,film,10091549,/);
      const parsed = JSON.parse(json);
      assert.equal(parsed.user, 'michaloleszczyk');
      assert.equal(parsed.items.length, 5);

      await popup.screenshot({ path: join(shots, 'popup-account.png'), fullPage: true });
    } catch (error) {
      const state = await popup
        .evaluate(() => ['#account-status', '#account-progress'].map((sel) => document.querySelector(sel).textContent.trim()).join(' | '))
        .catch(() => 'okienko niedostępne');
      error.message += ` [${state}]`;
      throw error;
    } finally {
      await popup.close();
    }
  });

  await check('obejrzane: ocenione tytuły przygaszone z plakietką, a w trybie „tylko nieobejrzane” ukryte', async () => {
    const posterIds = () =>
      page.$$eval('.rankingCard img[src*="/fpo/"]', (imgs) => imgs.map((img) => Number(/\/(\d+)\/[^/]+$/.exec(img.src)?.[1])));
    await open('https://www.filmweb.pl/ranking/film');
    const top = (await posterIds()).slice(0, 3);
    assert.equal(top.length, 3);
    assert.equal(await page.$('[data-fwe-watched]'), null, 'oznaczenia bez włączonej funkcji');
    await mockAccount(
      {
        'logged/info': { name: 'michaloleszczyk' },
        'logged/vote/title/film?page=1': [
          { entity: top[0], rate: 9, timestamp: 1700000000000 },
          { entity: top[2], rate: 4, timestamp: 1700000001000 },
        ],
      },
      async () => {
        await refreshAccount();
        await setSettings({ markWatched: true });
        await page.waitForSelector('.rankingCard[data-fwe-watched-item] .fwe-watched', { timeout: 15000 });
      },
    );
    await page.mouse.move(2, 2); // kursor nad pozycją zdejmuje przygaszenie
    await new Promise((resolve) => setTimeout(resolve, 500)); // koniec animacji przygaszania
    const state = await page.evaluate(() =>
      [...document.querySelectorAll('.rankingCard')].slice(0, 3).map((card) => ({
        watched: card.hasAttribute('data-fwe-watched'),
        badge: card.querySelector('.fwe-watched')?.textContent ?? null,
        opacity: getComputedStyle(card).opacity,
        shown: card.offsetHeight > 0,
      })),
    );
    assert.deepEqual(state.map((card) => [card.watched, card.badge]), [[true, '✓ 9'], [false, null], [true, '✓ 4']]);
    assert.ok(Number(state[0].opacity) < 0.5 && state[1].opacity === '1', JSON.stringify(state));
    assert.ok(state.every((card) => card.shown));
    await shot('watched-dim');

    await setSettings({ hideWatched: true });
    await page.waitForFunction(() => document.querySelector('.rankingCard[data-fwe-watched-item]').offsetHeight === 0, { timeout: 5000 });
    const visible = await page.$$eval('.rankingCard', (cards) => cards.slice(0, 3).map((card) => card.offsetHeight > 0));
    assert.deepEqual(visible, [false, true, false]);

    // Główny plakat na stronie ocenionego tytułu zostaje bez zmian.
    await page.click('.rankingCard:not([data-fwe-watched]) a[href*="/film/"]').catch(() => {});
    await open(FILM);
    await mockAccount({}, async () => {});
    assert.equal(await page.$('.filmPosterSection [data-fwe-watched], .filmPosterSection .fwe-watched'), null);

    await setSettings({ markWatched: false, hideWatched: false });
    await open('https://www.filmweb.pl/ranking/film');
    assert.equal(await page.$('[data-fwe-watched], .fwe-watched'), null);
  });

  await check('szybkie akcje: ocena i „chcę obejrzeć” z karty oraz skróty klawiszowe', async () => {
    const savedAccount = () => worker.evaluate(async () => (await chrome.storage.local.get('fwe:account'))['fwe:account']);
    const toast = () => page.$eval('#fwe-toast', (el) => el.textContent).catch(() => null);
    const cardShown = () => page.waitForFunction(() => {
      const card = document.querySelector('#fwe-hover-card')?.shadowRoot.querySelector('.card');
      return card && !card.hidden && card.querySelector('h3');
    }, { timeout: 15000 });
    await mockAccount(
      {
        'logged/info': { name: 'michaloleszczyk' },
        'logged/vote/title/film?page=1': [{ entity: 683, rate: 6, timestamp: 1700000000000 }],
        'user/michaloleszczyk/want2see/film?page=1': [],
        'user/michaloleszczyk/want2see/serial?page=1': [],
      },
      async () => {
        await page.setCookie({ name: 'XSRF-TOKEN', value: 'test-token', domain: 'www.filmweb.pl' });
        await open('https://www.filmweb.pl/ranking/film');
        await refreshAccount();
        const ids = await page.$$eval('.rankingCard img[src*="/fpo/"]', (imgs) => imgs.slice(0, 2).map((img) => Number(/\/(\d+)\/[^/]+$/.exec(img.src)?.[1])));

        // Bez włączonej funkcji karta nie ma przycisków, a klawisze nic nie robią.
        await page.hover('.rankingCard .efficientPoster img');
        await cardShown();
        assert.equal(await page.evaluate(() => document.querySelector('#fwe-hover-card').shadowRoot.querySelector('.actions')), null);
        await page.keyboard.press('5');
        await page.mouse.move(2, 2);
        await new Promise((resolve) => setTimeout(resolve, 600));
        assert.deepEqual(posted, []);

        await setSettings({ quickActions: true, shortcuts: true });
        await new Promise((resolve) => setTimeout(resolve, 600));
        await page.hover('.rankingCard .efficientPoster img');
        await cardShown();
        await page.waitForFunction(() => document.querySelector('#fwe-hover-card').shadowRoot.querySelectorAll('.rate button').length === 10, { timeout: 5000 });
        await shot('hover-actions');
        await page.evaluate(() => document.querySelector('#fwe-hover-card').shadowRoot.querySelectorAll('.rate button')[7].click());
        await page.waitForFunction(() => document.querySelector('#fwe-toast')?.textContent === 'Oceniono na 8', { timeout: 5000 });
        assert.deepEqual(posted.at(-1), { path: 'vote', body: { entity: ids[0], rate: 8, entityName: 'film' }, xsrf: 'test-token' });
        assert.equal((await savedAccount()).ratings.film[0].rate, 8);
        assert.equal(await page.evaluate(() => document.querySelector('#fwe-hover-card').shadowRoot.querySelector('.rate button[aria-pressed="true"]').textContent), '8');

        // Skrót W dotyczy tytułu z otwartej karty.
        await page.mouse.move(2, 2);
        await new Promise((resolve) => setTimeout(resolve, 500));
        const second = (await page.$$('.rankingCard .efficientPoster img'))[1];
        await second.hover();
        await cardShown();
        await page.keyboard.press('w');
        await page.waitForFunction(() => /Dodano/.test(document.querySelector('#fwe-toast')?.textContent || ''), { timeout: 5000 });
        assert.deepEqual(posted.at(-1), { path: 'want2see', body: { entity: ids[1], level: 3, entityName: 'film', follow: false }, xsrf: 'test-token' });
        assert.deepEqual((await savedAccount()).wantToSee.film.map((item) => item.id), [ids[1]]);

        // Na stronie tytułu cyfra ocenia ten tytuł; w polu wyszukiwania cyfry są zwykłym tekstem.
        await open(FILM);
        await page.mouse.move(2, 2);
        await page.keyboard.press('0');
        await page.waitForFunction(() => document.querySelector('#fwe-toast')?.textContent === 'Oceniono na 10', { timeout: 5000 });
        assert.deepEqual(posted.at(-1).body, { entity: 1048, rate: 10, entityName: 'film' });
        const count = posted.length;
        await page.keyboard.press('/');
        assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'INPUT');
        await page.keyboard.type('7w');
        assert.equal(await page.evaluate(() => document.activeElement.value), '7w');
        assert.equal(posted.length, count);
        await page.keyboard.press('Escape');
        await page.evaluate(() => document.activeElement.blur());
        await page.keyboard.press('?');
        assert.match(await toast(), /szukaj na Filmwebie/);
      },
    );
    await setSettings({ quickActions: false, shortcuts: false });
  });

  await check('okienko: tylko cztery podstawowe przełączniki i przejście do ustawień', async () => {
    const popup = await browser.newPage();
    try {
      await popup.setViewport({ width: 360, height: 600 });
      await popup.goto(new URL('popup/popup.html', workerTarget.url()).href);
      assert.deepEqual(
        await popup.$$eval('input[data-setting]', (inputs) => inputs.map((input) => input.dataset.setting)),
        ['darkMode', 'showDuration', 'noHomeFeed', 'hoverCard'],
      );
      assert.equal(await popup.$$eval('section', (sections) => sections.length), 1);
      await popup.waitForFunction(() => document.querySelector('[data-setting="darkMode"]').checked);
      await popup.click('[data-setting="showDuration"]');
      await page.waitForFunction(() => !document.documentElement.classList.contains('fwe-durations'), { timeout: 5000 });
      await popup.click('[data-setting="showDuration"]');
      await page.waitForFunction(() => document.documentElement.classList.contains('fwe-durations'), { timeout: 5000 });
      await popup.screenshot({ path: join(shots, 'popup.png'), fullPage: true });
      const opened = browser.waitForTarget((target) => target.url().endsWith('popup/options.html'), { timeout: 10000 });
      await popup.click('#open-options').catch(() => {}); // okienko zamyka się samo po kliknięciu
      const options = await (await opened).page();
      await options.waitForSelector('[data-setting="markWatched"]');
      assert.equal(await options.$eval('[data-setting="hexaLink"]', (input) => input.checked), true);
      assert.equal(await options.$('[data-setting="darkMode"]'), null);
      await options.close();
    } finally {
      await popup.close().catch(() => {});
    }
  });

  await open('https://www.filmweb.pl/user/michaloleszczyk');
  await new Promise((resolve) => setTimeout(resolve, 2500));
  await shot('profile-dark');

  await setSettings({ darkMode: false, showDuration: false });
  await new Promise((resolve) => setTimeout(resolve, 800));
  await check('wyłączenie funkcji zdejmuje klasy', async () => {
    const classes = await page.evaluate(() => document.documentElement.className);
    assert.doesNotMatch(classes, /fwe-(dark|durations)/);
  });
} finally {
  await browser.close();
}

for (const [status, name] of results) console.log(`${status.padEnd(4)} ${name}`);
console.log(`zrzuty: ${shots}`);
process.exit(results.some(([status]) => status === 'FAIL') ? 1 : 0);
