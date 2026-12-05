import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from './browser.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const url = 'https://www.filmweb.pl/__fwe_smoke__';
const scriptUrl = `${url}/site.js`;
const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>Filmweb Enhancer smoke test</title>
<script src="${scriptUrl}"></script></head>
<body><div class="fa__wrapper"><main id="content">Treść filmu</main>
<div class="fa" id="ad">Slot reklamowy</div></div></body></html>`;
const siteScript = `
(async () => {
  const initial = {
    flag: window.IRI_DA ?? null,
    intercepted: Object.getOwnPropertyDescriptor(window, 'IRI')?.configurable === false,
  };
  const previous = window.IRI || {};
  previous.csa = Promise.resolve(true);
  window.IRI = { ...previous, csa: Promise.resolve(true), marker: 'site' };
  Reflect.set(window, 'IRI_DA', false);
  let evalBlocked = false;
  let functionBlocked = false;
  try { eval('1'); } catch (error) { evalBlocked = error.name === 'EvalError'; }
  try { new Function('return 1')(); } catch (error) { functionBlocked = error.name === 'EvalError'; }
  window.__fweSmoke = {
    initial,
    csa: await window.IRI.csa,
    flag: window.IRI_DA,
    marker: window.IRI.marker,
    evalBlocked,
    functionBlocked,
  };
})();`;

const profile = await mkdtemp(join(root, 'dist', '.e2e-ads-profile-'));
let browser;
try {
  browser = await launch({
    enableExtensions: [join(root, 'dist', 'chrome')],
    userDataDir: profile,
    args: process.getuid?.() === 0 ? ['--no-sandbox'] : [],
  });
  const target = await browser.waitForTarget(
    (candidate) => candidate.type() === 'service_worker' && candidate.url().endsWith('/background.js'),
    { timeout: 15000 },
  );
  const worker = await target.worker();
  const setSettings = (patch) => worker.evaluate((values) => chrome.storage.sync.set(values), patch);
  await setSettings({
    blockAds: true,
    darkMode: false,
    showDuration: false,
    hoverCard: false,
    compact: false,
    noHomeFeed: false,
    hiddenUsers: [],
    myVod: [],
  });

  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setRequestInterception(true);
  page.on('request', async (request) => {
    try {
      if (request.url() === url) {
        await request.respond({
          status: 200,
          contentType: 'text/html; charset=utf-8',
          headers: {
            'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'",
            'cache-control': 'no-store',
          },
          body: html,
        });
      } else if (request.url() === scriptUrl) {
        await request.respond({ status: 200, contentType: 'application/javascript', body: siteScript });
      } else {
        await request.respond({ status: 204, body: '' });
      }
    } catch (error) {
      errors.push(error.message);
    }
  });

  for (const [index, enabled] of [true, false, true].entries()) {
    if (index === 0) {
      await page.goto(url, { waitUntil: 'domcontentloaded' });
    } else {
      await setSettings({ blockAds: enabled });
      await page.waitForFunction(
        (expected) => JSON.parse(localStorage.getItem('fwe:flags') || '{}').blockAds === expected,
        {},
        enabled,
      );
      await page.reload({ waitUntil: 'domcontentloaded' });
    }

    await page.waitForFunction(
      (expected) => window.__fweSmoke &&
        JSON.parse(localStorage.getItem('fwe:flags') || '{}').blockAds === expected &&
        document.documentElement.classList.contains('fwe-noads') === expected,
      {},
      enabled,
    );
    const state = await page.evaluate(() => ({
      ...window.__fweSmoke,
      adVisible: document.getElementById('ad').getClientRects().length > 0,
      contentVisible: document.getElementById('content').getClientRects().length > 0,
    }));
    assert.deepEqual(state, {
      initial: { flag: enabled ? true : null, intercepted: enabled },
      csa: !enabled,
      flag: enabled,
      marker: 'site',
      evalBlocked: true,
      functionBlocked: true,
      adVisible: !enabled,
      contentVisible: true,
    });

    const rules = await worker.evaluate(async (expected) => {
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const active = await chrome.declarativeNetRequest.getEnabledRulesets();
        if (active.includes('ads') === expected) return active;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Zestaw reguł ads nie zmienił stanu');
    }, enabled);
    assert.deepEqual(rules, enabled ? ['ads'] : []);
    console.log(`ok: blockAds=${enabled} — start, przypisania strony, CSP, CSS i reguły sieciowe`);
  }
  assert.deepEqual(errors, []);
  console.log('ok: brak błędów wykonania; wszystkie odpowiedzi strony pochodzą z lokalnej atrapy');
} finally {
  try {
    await browser?.close();
  } finally {
    await rm(profile, { recursive: true, force: true });
  }
}
