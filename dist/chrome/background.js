(() => {
  // src/lib/users.js
  var NICK_RE = /^[\p{L}\p{N}_.\-]{1,64}$/u;
  function nickFromHref(href) {
    if (!href) return null;
    const match = /(?:^|filmweb\.pl)\/user\/([^/?#]+)/.exec(String(href));
    if (!match) return null;
    let nick;
    try {
      nick = decodeURIComponent(match[1].replace(/\+/g, " "));
    } catch {
      return null;
    }
    return NICK_RE.test(nick) ? nick : null;
  }
  function parseNick(input) {
    const text = String(input ?? "").trim();
    if (!text) return null;
    const fromUrl = nickFromHref(text);
    if (fromUrl) return fromUrl;
    const nick = text.replace(/^@/, "");
    return NICK_RE.test(nick) ? nick : null;
  }

  // src/lib/settings.js
  var api = globalThis.browser ?? globalThis.chrome;
  var DEFAULTS = Object.freeze({
    darkMode: false,
    showDuration: true,
    hoverCard: true,
    hexaLink: true,
    // link do Hexa na karcie filmu
    noHomeFeed: false,
    // nie doklejaj strony głównej pod treścią innych stron
    markWatched: false,
    // przygaszaj tytuły już ocenione
    hideWatched: false,
    // pokazuj tylko nieobejrzane
    quickActions: false,
    // ocena i „chcę obejrzeć” na karcie po najechaniu
    shortcuts: false,
    // skróty klawiszowe
    hiddenUsers: [],
    myVod: [],
    // ID serwisów VOD, które użytkownik ma (z /api/v1/vod/providers/list)
    onlyMyVod: false
  });
  var RULESETS = Object.freeze({ homefeed: "noHomeFeed" });
  var area = () => api.storage.sync ?? api.storage.local;
  function normalizeSettings(raw) {
    const s = { ...DEFAULTS, ...raw || {} };
    const seen = /* @__PURE__ */ new Set();
    const hiddenUsers = [];
    for (const entry of Array.isArray(s.hiddenUsers) ? s.hiddenUsers : []) {
      const nick = parseNick(entry);
      if (nick && !seen.has(nick.toLowerCase())) {
        seen.add(nick.toLowerCase());
        hiddenUsers.push(nick);
      }
    }
    return {
      darkMode: Boolean(s.darkMode),
      showDuration: Boolean(s.showDuration),
      hoverCard: Boolean(s.hoverCard),
      hexaLink: Boolean(s.hexaLink),
      noHomeFeed: Boolean(s.noHomeFeed),
      markWatched: Boolean(s.markWatched),
      hideWatched: Boolean(s.hideWatched),
      quickActions: Boolean(s.quickActions),
      shortcuts: Boolean(s.shortcuts),
      hiddenUsers,
      myVod: [...new Set((Array.isArray(s.myVod) ? s.myVod : []).filter((id) => Number.isSafeInteger(id) && id > 0))],
      onlyMyVod: Boolean(s.onlyMyVod)
    };
  }
  async function loadSettings() {
    return normalizeSettings(await area().get({ ...DEFAULTS }));
  }
  function onSettingsChanged(callback) {
    const expected = api.storage.sync ? "sync" : "local";
    api.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === expected && Object.keys(changes).some((key) => key in DEFAULTS)) {
        loadSettings().then(callback);
      }
    });
  }

  // src/lib/hexa.js
  var ORIGIN = "https://hexa.su";
  var TYPES = /* @__PURE__ */ new Set(["movie", "tv"]);
  var validYear = (year) => Number.isInteger(year) && year >= 1800 && year <= 9999;
  var validId = (id) => Number.isSafeInteger(id) && id > 0;
  function normalizeHexaTitle(value) {
    if (typeof value !== "string") return "";
    const normalized = value.normalize("NFKD").replace(new RegExp("(\\p{Script=Latin})\\p{M}+", "gu"), "$1").normalize("NFC").toLowerCase().replace(/ł/g, "l").replace(/['’‘ʼ`]/gu, "").replace(/[^\p{L}\p{N}\p{M}]+/gu, " ").trim();
    return /[\p{L}\p{N}]/u.test(normalized) ? normalized : "";
  }
  function validDescriptor(descriptor2) {
    if (!descriptor2 || !TYPES.has(descriptor2.type)) return false;
    if (descriptor2.year !== null && !validYear(descriptor2.year)) return false;
    const { titles } = descriptor2;
    return Array.isArray(titles) && titles.length > 0 && titles.length <= 3 && new Set(titles).size === titles.length && titles.every(
      (title) => typeof title === "string" && title.length <= 300 && title === title.trim() && normalizeHexaTitle(title).length > 0
    );
  }
  function hexaSearchUrl(descriptor2) {
    if (!validDescriptor(descriptor2)) return null;
    const url = new URL("/search", ORIGIN);
    url.searchParams.set("q", descriptor2.titles[0]);
    url.searchParams.set("type", descriptor2.type);
    return url.href;
  }
  function hexaTitleUrl(type, id) {
    if (!TYPES.has(type) || !validId(id)) return null;
    return `${ORIGIN}/${type === "movie" ? "watch/movie" : "details/tv"}/${id}`;
  }
  function dateYear(value) {
    if (typeof value !== "string") return null;
    const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!parts) return null;
    const [year, month, day] = parts.slice(1).map(Number);
    if (!validYear(year) || month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return null;
    return year;
  }
  function matchHexaResults(descriptor2, results) {
    if (!validDescriptor(descriptor2) || descriptor2.year === null || !Array.isArray(results)) {
      return { status: "none" };
    }
    const aliases = new Set(descriptor2.titles.map(normalizeHexaTitle));
    const matches = /* @__PURE__ */ new Set();
    for (const result of results) {
      if (!result || !validId(result.id)) continue;
      if (Object.hasOwn(result, "media_type") && result.media_type !== descriptor2.type) continue;
      const movie = descriptor2.type === "movie";
      if (dateYear(movie ? result.release_date : result.first_air_date) !== descriptor2.year) continue;
      const titles = movie ? [result.title, result.original_title] : [result.name, result.original_name];
      if (!titles.some((title) => aliases.has(normalizeHexaTitle(title)))) continue;
      matches.add(result.id);
      if (matches.size > 1) return { status: "ambiguous" };
    }
    if (!matches.size) return { status: "none" };
    const [id] = matches;
    return { status: "matched", id, url: hexaTitleUrl(descriptor2.type, id) };
  }

  // src/lib/hexa-resolver.js
  var API = "https://theemoviedb.hexa.su/api/tmdb/search/";
  var MATCH_TTL = 6 * 60 * 60 * 1e3;
  var SEARCH_TTL = 5 * 60 * 1e3;
  function descriptor(value) {
    if (!value || typeof value !== "object" || Array.isArray(value) || !["movie", "tv"].includes(value.type)) return null;
    const { type, year, titles } = value;
    if (year !== null && (!Number.isSafeInteger(year) || year < 1800 || year > 9999)) return null;
    if (!Array.isArray(titles) || !titles.length || titles.length > 3) return null;
    if (titles.some((title) => typeof title !== "string" || !title || title !== title.trim() || title.length > 300)) return null;
    if (new Set(titles).size !== titles.length) return null;
    return { type, year, titles: [...titles] };
  }
  function createHexaResolver({
    fetchImpl = globalThis.fetch,
    now = Date.now,
    timeoutMs = 5e3,
    maxEntries = 256,
    parallel = 2
  } = {}) {
    if (typeof fetchImpl !== "function" || typeof now !== "function") throw new TypeError("Nieprawid\u0142owy fetch lub zegar");
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || !Number.isSafeInteger(maxEntries) || maxEntries < 1 || !Number.isSafeInteger(parallel) || parallel < 1) {
      throw new RangeError("Limity resolvera musz\u0105 by\u0107 dodatnie");
    }
    const cache = /* @__PURE__ */ new Map();
    const inFlight = /* @__PURE__ */ new Map();
    const waiting = [];
    let active = 0;
    async function limited(work) {
      if (active >= parallel) await new Promise((resolve) => waiting.push(resolve));
      else active += 1;
      try {
        return await work();
      } finally {
        if (waiting.length) waiting.shift()();
        else active -= 1;
      }
    }
    async function search(type, title) {
      const url = new URL(`${API}${type}`);
      url.search = new URLSearchParams({ language: "pl-PL", query: title, page: "1", include_adult: "false" });
      const controller = new AbortController();
      let timer;
      const deadline = new Promise((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error("Przekroczono czas wyszukiwania Hexa"));
        }, timeoutMs);
      });
      try {
        return await Promise.race([
          (async () => {
            const response = await fetchImpl(url.href, {
              signal: controller.signal,
              credentials: "omit",
              referrerPolicy: "no-referrer",
              redirect: "error",
              headers: { Accept: "application/json" }
            });
            if (!response.ok) throw new Error("B\u0142\u0105d odpowiedzi Hexa");
            const data = await response.json();
            if (!data || !Array.isArray(data.results)) throw new Error("Nieprawid\u0142owe wyniki Hexa");
            if (data.total_pages !== void 0 && (!Number.isSafeInteger(data.total_pages) || data.total_pages < 0)) {
              throw new Error("Nieprawid\u0142owa liczba stron Hexa");
            }
            return data;
          })(),
          deadline
        ]);
      } finally {
        clearTimeout(timer);
      }
    }
    function remember(key, result, ttl) {
      cache.delete(key);
      cache.set(key, { result, expires: now() + ttl });
      while (cache.size > maxEntries) cache.delete(cache.keys().next().value);
      return result;
    }
    return async function resolve(input) {
      const title = descriptor(input);
      if (!title) return null;
      const url = hexaSearchUrl(title);
      if (!url) return null;
      const fallback = { status: "search", url };
      if (title.year === null) return fallback;
      const key = JSON.stringify(title);
      const cached = cache.get(key);
      if (cached?.expires > now()) {
        cache.delete(key);
        cache.set(key, cached);
        return cached.result;
      }
      cache.delete(key);
      if (inFlight.has(key)) return inFlight.get(key);
      const task = limited(async () => {
        try {
          for (const alias of title.titles) {
            const data = await search(title.type, alias);
            if (data.total_pages > 1) return remember(key, fallback, SEARCH_TTL);
            const match = matchHexaResults(title, data.results);
            if (match.status === "matched") return remember(key, match, MATCH_TTL);
            if (match.status === "ambiguous") return remember(key, fallback, SEARCH_TTL);
          }
          return remember(key, fallback, SEARCH_TTL);
        } catch {
          return fallback;
        }
      });
      inFlight.set(key, task);
      try {
        return await task;
      } finally {
        inFlight.delete(key);
      }
    };
  }

  // src/background.js
  async function syncRules(settings) {
    const dnr = api.declarativeNetRequest;
    if (!dnr?.updateEnabledRulesets) return;
    const active = new Set(await dnr.getEnabledRulesets());
    const enableRulesetIds = [];
    const disableRulesetIds = [];
    for (const [id, setting] of Object.entries(RULESETS)) {
      if (settings[setting] && !active.has(id)) enableRulesetIds.push(id);
      if (!settings[setting] && active.has(id)) disableRulesetIds.push(id);
    }
    if (enableRulesetIds.length || disableRulesetIds.length) {
      await dnr.updateEnabledRulesets({ enableRulesetIds, disableRulesetIds });
    }
  }
  var refresh = () => loadSettings().then(syncRules).catch(console.error);
  api.runtime.onInstalled.addListener(refresh);
  api.runtime.onStartup.addListener(refresh);
  onSettingsChanged((settings) => syncRules(settings).catch(console.error));
  var resolveHexa = createHexaResolver();
  api.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type !== "fwe:hexa-link") return;
    let allowed = false;
    try {
      const url = new URL(sender.url);
      allowed = sender.id === api.runtime.id && /^https?:$/.test(url.protocol) && (url.hostname === "filmweb.pl" || url.hostname.endsWith(".filmweb.pl"));
    } catch {
    }
    if (!allowed) {
      sendResponse(null);
      return false;
    }
    resolveHexa(message.title).then(sendResponse, () => sendResponse(null));
    return true;
  });
})();
