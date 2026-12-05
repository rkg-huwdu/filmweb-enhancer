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
  var nickKey = (nick) => String(nick).toLowerCase();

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
    const seen4 = /* @__PURE__ */ new Set();
    const hiddenUsers = [];
    for (const entry of Array.isArray(s.hiddenUsers) ? s.hiddenUsers : []) {
      const nick = parseNick(entry);
      if (nick && !seen4.has(nick.toLowerCase())) {
        seen4.add(nick.toLowerCase());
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

  // src/lib/account.js
  var ACCOUNT_KEY = "fwe:account";
  var ACCOUNT_TTL = 6 * 60 * 60 * 1e3;
  var ANONYMOUS_TTL = 10 * 60 * 1e3;
  var KINDS = Object.freeze(["film", "serial", "videogame"]);
  var MAX_PAGES = 300;
  var validId = (id) => Number.isSafeInteger(id) && id > 0;
  var time = (value) => Number.isFinite(value) && value > 0 ? value : null;
  var rate = (value) => Number.isInteger(value) && value >= 1 && value <= 10 ? value : null;
  function viewDate(value) {
    const text = String(value ?? "");
    if (!/^\d{8}$/.test(text)) return null;
    const [y, m, d] = [text.slice(0, 4), text.slice(4, 6), text.slice(6, 8)];
    return Number(m) >= 1 && Number(m) <= 12 && Number(d) >= 1 && Number(d) <= 31 ? `${y}-${m}-${d}` : null;
  }
  function parseVotes(json) {
    const out2 = [];
    for (const item of Array.isArray(json) ? json : []) {
      if (Array.isArray(item)) {
        if (validId(item[0])) out2.push({ id: item[0], rate: null, timestamp: time(item[1]), viewDate: null, favorite: false });
      } else if (item && validId(item.entity ?? item.id)) {
        out2.push({
          id: item.entity ?? item.id,
          rate: rate(item.rate),
          timestamp: time(item.timestamp),
          viewDate: viewDate(item.viewDate),
          favorite: Boolean(item.favorite)
        });
      }
    }
    return out2;
  }
  function parseWantToSee(json) {
    const out2 = [];
    for (const item of Array.isArray(json) ? json : []) {
      if (Array.isArray(item)) {
        if (validId(item[0])) out2.push({ id: item[0], timestamp: time(item[1]), level: null });
      } else if (item && validId(item.entity ?? item.id)) {
        out2.push({
          id: item.entity ?? item.id,
          timestamp: time(item.timestamp),
          level: Number.isInteger(item.level) ? item.level : null
        });
      }
    }
    return out2;
  }
  function parseUser(json) {
    const name = json?.name ?? json?.login;
    return typeof name === "string" && /^[\p{L}\p{N}_.\-]{1,64}$/u.test(name) ? name : null;
  }
  function isFresh(snapshot2, now) {
    if (!snapshot2 || !Number.isFinite(snapshot2.savedAt) || now < snapshot2.savedAt) return false;
    return now - snapshot2.savedAt < (snapshot2.user ? ACCOUNT_TTL : ANONYMOUS_TTL);
  }
  function emptySnapshot(user, savedAt) {
    const lists = () => Object.fromEntries(KINDS.map((kind) => [kind, []]));
    return { user, savedAt, ratings: lists(), wantToSee: lists() };
  }
  function indexSnapshot(snapshot2) {
    const rated2 = /* @__PURE__ */ new Map();
    const wanted = /* @__PURE__ */ new Set();
    for (const kind of KINDS) {
      for (const vote of snapshot2?.ratings?.[kind] ?? []) rated2.set(vote.id, vote.rate);
      for (const item of snapshot2?.wantToSee?.[kind] ?? []) wanted.add(item.id);
    }
    return { rated: rated2, wanted };
  }
  async function allPages(fetchPage, parse, firstPage) {
    const seen4 = /* @__PURE__ */ new Set();
    const out2 = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const json = page === 1 && firstPage !== void 0 ? firstPage : await fetchPage(page);
      const items = parse(json);
      const fresh = items.filter((item) => !seen4.has(item.id));
      for (const item of fresh) seen4.add(item.id);
      out2.push(...fresh);
      if (fresh.length === 0) break;
    }
    return out2;
  }
  function createAccountStore({ getJson: getJson2, storage, now = Date.now }) {
    let pending = null;
    let busy = Promise.resolve();
    let verified;
    async function votes(user, kind) {
      const path = (page) => `logged/vote/title/${kind}?page=${page}`;
      const first = await getJson2(path(1));
      const [own, all] = await Promise.all([
        first === null ? [] : allPages((page) => getJson2(path(page)), parseVotes, first),
        allPages((page) => getJson2(`user/${encodeURIComponent(user)}/vote/${kind}?page=${page}`), parseVotes)
      ]);
      const known = new Set(own.map((vote) => vote.id));
      return [...own, ...all.filter((vote) => !known.has(vote.id))];
    }
    const wanted = (user, kind) => allPages((page) => getJson2(`user/${encodeURIComponent(user)}/want2see/${kind}?page=${page}`), parseWantToSee);
    async function refresh() {
      const user = parseUser(await getJson2("logged/info"));
      verified = user;
      if (!user) {
        await storage.set(ACCOUNT_KEY, { user: null, savedAt: now() });
        return null;
      }
      const snapshot2 = emptySnapshot(user, now());
      await Promise.all(
        KINDS.flatMap((kind) => [
          votes(user, kind).then((list) => {
            snapshot2.ratings[kind] = list;
          }),
          wanted(user, kind).then((list) => {
            snapshot2.wantToSee[kind] = list;
          })
        ])
      );
      await storage.set(ACCOUNT_KEY, snapshot2);
      return snapshot2;
    }
    async function sameUser(saved) {
      if (verified === void 0) {
        try {
          verified = parseUser(await getJson2("logged/info"));
        } catch {
          return true;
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
        busy = result.catch(() => {
        });
        return result;
      },
      /** Zmienia zapisane dane (np. po wystawieniu oceny), czekając na trwające wczytywanie. */
      update(change) {
        const result = busy.then(async () => {
          const saved = await storage.get(ACCOUNT_KEY);
          if (!saved?.user) return null;
          const next = change(saved);
          if (next !== saved) await storage.set(ACCOUNT_KEY, next);
          return next;
        });
        busy = result.catch(() => {
        });
        return result;
      }
    };
    async function loadOnce({ force = false } = {}) {
      const saved = await storage.get(ACCOUNT_KEY);
      if (!force && isFresh(saved, now()) && await sameUser(saved)) return saved.user ? saved : null;
      pending ??= refresh().finally(() => {
        pending = null;
      });
      try {
        return await pending;
      } catch {
        return saved?.user && await sameUser(saved) ? saved : null;
      }
    }
  }

  // src/content/account.js
  var store = createAccountStore({
    async getJson(path) {
      const response = await fetch(`${location.origin}/api/v1/${path}`, { credentials: "include" });
      if ([204, 401, 404].includes(response.status)) return null;
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    },
    storage: {
      get: async (key) => (await api.storage.local.get(key))[key],
      set: (key, value) => api.storage.local.set({ [key]: value })
    }
  });
  var getAccount = (options) => store.load(options).catch(() => null);
  var updateAccount = (change) => store.update(change).catch(() => null);
  function onAccountChanged(callback) {
    api.storage.onChanged.addListener((changes, area2) => {
      if (area2 === "local" && changes[ACCOUNT_KEY]) callback(changes[ACCOUNT_KEY].newValue?.user ? changes[ACCOUNT_KEY].newValue : null);
    });
  }
  api.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type !== "fwe:account-refresh" || sender.id !== api.runtime.id) return void 0;
    getAccount({ force: true }).then((snapshot2) => sendResponse({ ok: Boolean(snapshot2) }), () => sendResponse({ ok: false }));
    return true;
  });

  // src/lib/dark-colors.js
  var NAMED = { white: "#fff", black: "#000" };
  var COLOR_RE = /#[0-9a-f]{3,8}\b|rgba?\([^()]*\)|(?<![\w-])(?:white|black)(?![\w-])|^\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*$/gi;
  function rgbToHsl(r, g, b, a = 1) {
    r /= 255;
    g /= 255;
    b /= 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    const d = max - min;
    let h = 0;
    let s = 0;
    if (d) {
      s = d / (1 - Math.abs(2 * l - 1));
      if (max === r) h = (g - b) / d % 6;
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h = (h * 60 + 360) % 360;
    }
    return { h, s, l, a };
  }
  function hslToRgb({ h, s, l }) {
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(h / 60 % 2 - 1));
    const m = l - c / 2;
    const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return [r, g, b].map((v) => Math.round((v + m) * 255));
  }
  function parseColor(token) {
    let text = token.trim().toLowerCase();
    text = NAMED[text] || text;
    if (text.startsWith("#")) {
      let hex = text.slice(1);
      if (hex.length === 3 || hex.length === 4) hex = [...hex].map((ch) => ch + ch).join("");
      if (hex.length !== 6 && hex.length !== 8) return null;
      const n = (i) => parseInt(hex.slice(i, i + 2), 16);
      return rgbToHsl(n(0), n(2), n(4), hex.length === 8 ? n(6) / 255 : 1);
    }
    const parts = text.replace(/^rgba?\(|\)$/g, "").split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3 || parts.slice(0, 3).some((p) => !/^[\d.]+%?$/.test(p))) return null;
    const channel = (p) => p.endsWith("%") ? parseFloat(p) / 100 * 255 : parseFloat(p);
    const alpha = parts[3] === void 0 ? 1 : parts[3].endsWith("%") ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]);
    if (Number.isNaN(alpha)) return null;
    return rgbToHsl(channel(parts[0]), channel(parts[1]), channel(parts[2]), alpha);
  }
  function formatColor(color, asTriplet = false) {
    const [r, g, b] = hslToRgb(color);
    if (asTriplet) return `${r}, ${g}, ${b}`;
    if (color.a >= 1) return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
    return `rgba(${r},${g},${b},${Math.round(color.a * 1e3) / 1e3})`;
  }
  var GRAY = 0.3;
  function mapBackground(c) {
    if (c.a === 0) return c;
    if (c.s < GRAY) return c.l > 0.5 ? { ...c, l: 0.09 + (1 - c.l) * 0.8 } : c;
    return c.l > 0.8 ? { ...c, l: 0.18, s: Math.min(c.s, 0.4) } : c;
  }
  function mapText(c) {
    if (c.a === 0) return c;
    if (c.s < GRAY) return c.l < 0.5 ? { ...c, l: 0.93 - c.l * 0.6 } : c;
    return c.l < 0.4 ? { ...c, l: 0.68 } : c;
  }
  function mapBorder(c) {
    if (c.a === 0 || c.s >= GRAY) return c;
    if (c.l > 0.6) return { ...c, l: 0.2 + (1 - c.l) * 0.5 };
    if (c.l < 0.3) return c.a < 1 ? { ...c, l: 1 } : { ...c, l: 0.55 };
    return c;
  }
  function mapShadow(c) {
    return c.s < GRAY && c.l > 0.6 ? mapBorder(c) : c;
  }
  function rewriteColors(value, mapper) {
    return value.split(/(url\([^)]*\))/).map((part) => {
      if (part.startsWith("url(")) return part;
      return part.replace(COLOR_RE, (token) => {
        const color = parseColor(token);
        if (!color) return token;
        const mapped = mapper(color);
        if (mapped === color) return token;
        return formatColor(mapped, /^\s*\d/.test(token));
      });
    }).join("");
  }

  // src/lib/dark-rules.js
  var DARK_PREFIX = "html.fwe-dark";
  var TEXT_PROPS = /^(color|fill|stroke|caret-color|text-decoration(-color)?|-webkit-text-fill-color|-webkit-text-stroke(-color)?)$/;
  var BG_PROPS = /^background(-color|-image)?$/;
  var BORDER_PROPS = /^(border|outline|column-rule)(-(top|right|bottom|left|block|inline)(-(start|end))?)?(-color)?$/;
  var SHADOW_PROPS = /^(box-shadow|text-shadow)$/;
  function mapperFor(prop) {
    if (prop.startsWith("--")) {
      if (/shadow|z-index|size|width|height|display|spacing|margin|padding/.test(prop)) return null;
      if (/background|bg/.test(prop)) return mapBackground;
      if (/border/.test(prop)) return mapBorder;
      return mapText;
    }
    if (BG_PROPS.test(prop)) return mapBackground;
    if (TEXT_PROPS.test(prop)) return mapText;
    if (BORDER_PROPS.test(prop)) return mapBorder;
    if (SHADOW_PROPS.test(prop)) return mapShadow;
    return null;
  }
  var INK = "--fwe-ink";
  var BLACK = "#111";
  function solidBackground(entries) {
    let found = null;
    for (const [prop, value] of entries) {
      if (prop !== "background" && prop !== "background-color" || !value || /gradient/i.test(value)) continue;
      let first = null;
      rewriteColors(value, (color) => {
        first ??= color;
        return color;
      });
      if (first && first.a > 0.5) found = first;
    }
    return found;
  }
  var isYellow = (c) => c.a > 0.5 && c.h >= 36 && c.h <= 60 && c.s >= 0.7 && c.l >= 0.4 && c.l <= 0.68;
  function darkDeclarations(entries) {
    const bg = solidBackground(entries);
    const yellow = Boolean(bg && isYellow(bg));
    const keepsBright = !yellow && bg ? mapBackground(bg).l > 0.45 : false;
    const out2 = [];
    for (const [prop, value, important] of entries) {
      if (!value) continue;
      const mapper = mapperFor(prop);
      if (!mapper) continue;
      const custom = prop.startsWith("--");
      const isText = mapper === mapText && !custom;
      if (isText && (yellow || keepsBright)) continue;
      const mapped = rewriteColors(value, mapper);
      if (mapped === value) continue;
      const css = isText && !/\s/.test(mapped.trim()) ? `var(${INK},${mapped})` : mapped;
      out2.push(`${prop}:${css}${important ? "!important" : ""}`);
    }
    if (yellow) {
      out2.push(`color:${BLACK}!important`, `${INK}:${BLACK}`, `--main-text-color:${BLACK}`, "--secondary-text-color:#333");
    } else if (bg) {
      out2.push(`${INK}:initial`);
    }
    return out2;
  }
  function softDeclarations(entries) {
    const bg = solidBackground(entries);
    if (!bg || isYellow(bg) || mapBackground(bg) === bg) return [];
    const setsText = entries.some(([prop, value]) => value && !prop.startsWith("--") && mapperFor(prop) === mapText);
    return setsText ? [] : ["color:#d8d8d8"];
  }
  function softSelector(selector) {
    const s = selector.trim();
    return /^(html(?![\w-])|:root)/.test(s) ? null : `:where(${DARK_PREFIX}) ${s}`;
  }
  function splitSelectors(text) {
    const parts = [];
    let depth = 0;
    let quote = null;
    let start2 = 0;
    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      if (quote) {
        if (ch === "\\") i += 1;
        else if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === "(" || ch === "[") depth += 1;
      else if (ch === ")" || ch === "]") depth -= 1;
      else if (ch === "," && depth === 0) {
        parts.push(text.slice(start2, i));
        start2 = i + 1;
      }
    }
    parts.push(text.slice(start2));
    return parts.map((part) => part.trim()).filter(Boolean);
  }
  function prefixSelector(selector) {
    const s = selector.trim();
    if (/^html(?![\w-])/.test(s)) return DARK_PREFIX + s.slice(4);
    if (s.startsWith(":root")) return DARK_PREFIX + s.slice(5);
    return `${DARK_PREFIX} ${s}`;
  }

  // src/content/dark-dynamic.js
  var OUT_ID = "fwe-dark-dynamic";
  var enabled = false;
  var out = null;
  var sizes = /* @__PURE__ */ new WeakMap();
  var seen = /* @__PURE__ */ new Set();
  var poll = null;
  function convert(rule) {
    if (rule instanceof CSSStyleRule) {
      const entries = [];
      for (const prop of rule.style) {
        entries.push([
          prop,
          rule.style.getPropertyValue(prop).trim(),
          rule.style.getPropertyPriority(prop) === "important"
        ]);
      }
      const selectors = splitSelectors(rule.selectorText);
      const decls = darkDeclarations(entries);
      const soft = softDeclarations(entries);
      const softSelectors = soft.length ? selectors.map(softSelector).filter(Boolean) : [];
      const rules = [];
      if (decls.length) rules.push(`${selectors.map(prefixSelector).join(",")}{${decls.join(";")}}`);
      if (softSelectors.length) rules.push(`${softSelectors.join(",")}{${soft.join(";")}}`);
      return rules;
    }
    if (rule instanceof CSSMediaRule || rule instanceof CSSSupportsRule) {
      if (rule instanceof CSSMediaRule && /\bprint\b/.test(rule.conditionText)) return [];
      const inner = [...rule.cssRules].flatMap(convert);
      if (!inner.length) return [];
      const at = rule instanceof CSSMediaRule ? "@media" : "@supports";
      return [`${at} ${rule.conditionText}{${inner.join("")}}`];
    }
    return [];
  }
  function output() {
    if (!out || !out.isConnected) {
      out = document.createElement("style");
      out.id = OUT_ID;
      (document.head || document.documentElement).append(out);
      sizes = /* @__PURE__ */ new WeakMap();
      seen = /* @__PURE__ */ new Set();
    }
    return out.sheet;
  }
  function scanDynamicStyles() {
    if (!enabled) return;
    const target = output();
    for (const sheet of document.styleSheets) {
      const owner = sheet.ownerNode;
      if (!(owner instanceof HTMLStyleElement) || owner.id === OUT_ID) continue;
      let rules;
      try {
        rules = sheet.cssRules;
      } catch {
        continue;
      }
      if (sizes.get(sheet) === rules.length) continue;
      sizes.set(sheet, rules.length);
      for (const rule of rules) {
        const text = rule.cssText;
        if (seen.has(text)) continue;
        seen.add(text);
        try {
          for (const css of convert(rule)) target.insertRule(css, target.cssRules.length);
        } catch {
        }
      }
    }
  }
  function setDynamicDarkEnabled(value) {
    enabled = value;
    clearInterval(poll);
    poll = null;
    if (!enabled) return;
    scanDynamicStyles();
    poll = setInterval(() => {
      if (!document.hidden) scanDynamicStyles();
    }, 1e3);
  }

  // src/lib/duration.js
  function filmIdFromPosterUrl(url) {
    const match = /\/fpo\/\d+\/\d+\/(\d+)\//.exec(String(url ?? ""));
    return match ? Number(match[1]) : null;
  }
  function formatMinutes(minutes) {
    const total = Math.round(Number(minutes));
    if (!Number.isFinite(total) || total <= 0) return null;
    const h = Math.floor(total / 60);
    const m = total % 60;
    if (h === 0) return `${m}m`;
    if (m === 0) return `${h}h`;
    return `${h}h ${m}m`;
  }
  function describeMinutes(minutes) {
    const short = formatMinutes(minutes);
    return short && short.replace("h", " godz.").replace("m", " min");
  }
  function badgeLabel(info) {
    const text = formatMinutes(info?.duration);
    if (!text) return null;
    const long = describeMinutes(info.duration);
    const episodic = info.entityName && info.entityName !== "film";
    return episodic ? { text: `${text} / odc.`, title: `\u015Aredni czas trwania odcinka: ${long}` } : { text, title: `Czas trwania: ${long}` };
  }

  // src/content/cached-fetcher.js
  function createCachedFetcher({ key, load, ttl, parallel = 4, maxEntries = 4e3 }) {
    let cache = null;
    let saveTimer = null;
    let running = 0;
    const queue = [];
    const inFlight = /* @__PURE__ */ new Map();
    async function store2() {
      if (!cache) cache = (await api.storage.local.get(key))[key] || {};
      return cache;
    }
    function scheduleSave() {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        const ids = Object.keys(cache);
        if (ids.length > maxEntries) {
          ids.sort((a, b) => cache[a][1] - cache[b][1]);
          for (const id of ids.slice(0, ids.length - maxEntries)) delete cache[id];
        }
        api.storage.local.set({ [key]: cache }).catch(() => {
        });
      }, 1500);
    }
    function pump() {
      while (running < parallel && queue.length) {
        running += 1;
        queue.shift()().finally(() => {
          running -= 1;
          pump();
        });
      }
    }
    return function get(id) {
      if (inFlight.has(id)) return inFlight.get(id);
      const promise = store2().then((entries) => {
        const hit = entries[id];
        if (hit && Date.now() - hit[1] < ttl(hit[0])) return hit[0];
        return new Promise((resolve) => {
          queue.push(
            () => load(id).then((value) => {
              entries[id] = [value, Date.now()];
              scheduleSave();
              resolve(value);
            }).catch(() => resolve(null))
          );
          pump();
        });
      });
      inFlight.set(id, promise);
      promise.finally(() => inFlight.delete(id));
      return promise;
    };
  }

  // src/content/durations.js
  var DAY = 24 * 3600 * 1e3;
  var MIN_POSTER_WIDTH = 60;
  var POSTER = 'img[src*="/fpo/"]';
  var HOSTS = ".poster__wrapper, .simplePoster__wrapper, .efficientPoster__wrapper, .poster, .simplePoster__poster";
  function posterHost(img) {
    const host2 = img.closest(HOSTS) || img.parentElement;
    if (host2 && getComputedStyle(host2).position === "static") host2.classList.add("fwe-duration-host");
    return host2;
  }
  var posterTooSmall = (img) => Boolean(img.offsetWidth) && img.offsetWidth < MIN_POSTER_WIDTH;
  var seen2 = /* @__PURE__ */ new WeakSet();
  var enabled2 = false;
  var viewport = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        viewport.unobserve(entry.target);
        decorate(entry.target);
      }
    },
    { rootMargin: "300px" }
  );
  var getInfo = createCachedFetcher({
    key: "durationCache2",
    ttl: (info) => info.duration ? 30 * DAY : DAY,
    async load(id) {
      const response = await fetch(`${location.origin}/api/v1/film/${id}/preview`, { credentials: "omit" });
      if (response.status === 204 || response.status === 404) return { duration: 0 };
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      return { duration: Number(data.duration) || 0, entityName: data.entityName || "film" };
    }
  });
  async function decorate(img) {
    const id = filmIdFromPosterUrl(img.currentSrc || img.src);
    if (!id || posterTooSmall(img)) return;
    const info = await getInfo(id);
    if (!info || !img.isConnected) return;
    const host2 = posterHost(img);
    if (!host2) return;
    const label = badgeLabel(info);
    let badge = host2.querySelector(":scope > .fwe-duration");
    if (!label) {
      if (badge && badge.dataset.fweFilm !== String(id)) badge.remove();
      return;
    }
    if (!badge) {
      badge = document.createElement("span");
      badge.className = "fwe-duration";
      host2.append(badge);
    }
    badge.dataset.fweFilm = String(id);
    badge.textContent = label.text;
    badge.title = label.title;
  }
  function scanDurations(root3 = document) {
    if (!enabled2) return;
    for (const img of root3.querySelectorAll(POSTER)) {
      const badge = img.closest(HOSTS)?.querySelector(":scope > .fwe-duration");
      const stale = badge && badge.dataset.fweFilm !== String(filmIdFromPosterUrl(img.src));
      if (seen2.has(img) && !stale) continue;
      seen2.add(img);
      viewport.observe(img);
    }
  }
  function setDurationsEnabled(value) {
    enabled2 = value;
    if (enabled2) scanDurations();
  }

  // src/lib/hexa.js
  var ORIGIN = "https://hexa.su";
  var TYPES = /* @__PURE__ */ new Set(["movie", "tv"]);
  var validYear = (year) => Number.isInteger(year) && year >= 1800 && year <= 9999;
  var validId2 = (id) => Number.isSafeInteger(id) && id > 0;
  function normalizeHexaTitle(value) {
    if (typeof value !== "string") return "";
    const normalized = value.normalize("NFKD").replace(new RegExp("(\\p{Script=Latin})\\p{M}+", "gu"), "$1").normalize("NFC").toLowerCase().replace(/ł/g, "l").replace(/['’‘ʼ`]/gu, "").replace(/[^\p{L}\p{N}\p{M}]+/gu, " ").trim();
    return /[\p{L}\p{N}]/u.test(normalized) ? normalized : "";
  }
  function validDescriptor(descriptor) {
    if (!descriptor || !TYPES.has(descriptor.type)) return false;
    if (descriptor.year !== null && !validYear(descriptor.year)) return false;
    const { titles } = descriptor;
    return Array.isArray(titles) && titles.length > 0 && titles.length <= 3 && new Set(titles).size === titles.length && titles.every(
      (title) => typeof title === "string" && title.length <= 300 && title === title.trim() && normalizeHexaTitle(title).length > 0
    );
  }
  function hexaTitle(preview) {
    const type = preview?.entityName === "film" ? "movie" : ["serial", "tvshow"].includes(preview?.entityName) ? "tv" : null;
    if (!type) return null;
    const titles = [...new Set(
      [preview.originalTitle?.title, preview.title?.title, preview.internationalTitle?.title].filter((title) => typeof title === "string").map((title) => title.trim()).filter((title) => title.length <= 300 && normalizeHexaTitle(title))
    )];
    if (!titles.length) return null;
    return { type, year: validYear(preview.year) ? preview.year : null, titles };
  }
  function hexaSearchUrl(descriptor) {
    if (!validDescriptor(descriptor)) return null;
    const url = new URL("/search", ORIGIN);
    url.searchParams.set("q", descriptor.titles[0]);
    url.searchParams.set("type", descriptor.type);
    return url.href;
  }
  function hexaTitleUrl(type, id) {
    if (!TYPES.has(type) || !validId2(id)) return null;
    return `${ORIGIN}/${type === "movie" ? "watch/movie" : "details/tv"}/${id}`;
  }

  // src/lib/actions.js
  var validId3 = (id) => Number.isSafeInteger(id) && id > 0;
  var validRate = (rate2) => Number.isInteger(rate2) && rate2 >= 1 && rate2 <= 10;
  var voteBody = (id, kind, rate2) => validId3(id) && KINDS.includes(kind) && validRate(rate2) ? { entity: id, rate: rate2, entityName: kind } : null;
  var wantBody = (id, kind) => validId3(id) && KINDS.includes(kind) ? { entity: id, level: 3, entityName: kind, follow: false } : null;
  function xsrfToken(cookie) {
    const match = /(?:^|;\s*)XSRF-TOKEN=([^;]+)/.exec(String(cookie || ""));
    if (!match) return null;
    try {
      return decodeURIComponent(match[1]);
    } catch {
      return match[1];
    }
  }
  function titleFromPath(pathname) {
    const match = /^\/(film|serial|videogame)\/[^/]*-(\d+)(?:\/|$)/.exec(String(pathname || ""));
    if (!match) return null;
    const id = Number(match[2]);
    return validId3(id) ? { id, kind: match[1] } : null;
  }
  function shortcutAction({ key, ctrlKey, metaKey, altKey, editing: editing2 }) {
    if (ctrlKey || metaKey || altKey || editing2) return null;
    if (key === "/") return { type: "search" };
    if (key === "?") return { type: "help" };
    if (key === "w" || key === "W") return { type: "want" };
    if (/^[0-9]$/.test(key)) return { type: "rate", rate: key === "0" ? 10 : Number(key) };
    return null;
  }
  var withList = (snapshot2, list, kind, items) => ({ ...snapshot2, [list]: { ...snapshot2[list], [kind]: items } });
  function applyVote(snapshot2, id, kind, rate2, now = Date.now()) {
    if (!snapshot2?.user || !voteBody(id, kind, rate2)) return snapshot2;
    const rest = (snapshot2.ratings?.[kind] ?? []).filter((vote2) => vote2.id !== id);
    const previous = (snapshot2.ratings?.[kind] ?? []).find((vote2) => vote2.id === id);
    const vote = { id, rate: rate2, timestamp: now, viewDate: previous?.viewDate ?? null, favorite: previous?.favorite ?? false };
    const wanted = (snapshot2.wantToSee?.[kind] ?? []).filter((item) => item.id !== id);
    return withList(withList(snapshot2, "ratings", kind, [vote, ...rest]), "wantToSee", kind, wanted);
  }
  function applyWant(snapshot2, id, kind, now = Date.now()) {
    if (!snapshot2?.user || !wantBody(id, kind)) return snapshot2;
    if ((snapshot2.wantToSee?.[kind] ?? []).some((item) => item.id === id)) return snapshot2;
    return withList(snapshot2, "wantToSee", kind, [{ id, timestamp: now, level: 3 }, ...snapshot2.wantToSee?.[kind] ?? []]);
  }
  var SHORTCUT_HELP = Object.freeze([
    ["/", "szukaj na Filmwebie"],
    ["1\u20139, 0", "oce\u0144 tytu\u0142 (0 = 10)"],
    ["W", "dodaj do \u201Echc\u0119 obejrze\u0107\u201D"],
    ["?", "ta \u015Bci\u0105ga"]
  ]);

  // src/content/actions.js
  var quick = false;
  var keys = false;
  var snapshot = null;
  var index = indexSnapshot(null);
  var started = false;
  var hovered = () => void 0;
  function useSnapshot(next) {
    snapshot = next;
    index = indexSnapshot(next);
  }
  function start() {
    if (started) return;
    started = true;
    onAccountChanged(useSnapshot);
    getAccount().then(useSnapshot);
  }
  var toastEl = null;
  var toastTimer = null;
  function toast(lines) {
    toastEl?.remove();
    toastEl = document.createElement("div");
    toastEl.id = "fwe-toast";
    toastEl.setAttribute("role", "status");
    for (const line of [].concat(lines)) toastEl.append(Object.assign(document.createElement("div"), { textContent: line }));
    document.documentElement.append(toastEl);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl?.remove(), 2600 + 900 * ([].concat(lines).length - 1));
  }
  async function post(path, body) {
    const headers = { "Content-Type": "application/json" };
    const token = xsrfToken(document.cookie);
    if (token) headers["X-XSRF-TOKEN"] = token;
    try {
      const response = await fetch(`${location.origin}/api/v1/${path}`, {
        method: "POST",
        credentials: "include",
        headers,
        body: JSON.stringify(body)
      });
      return response.ok;
    } catch {
      return false;
    }
  }
  async function save(change) {
    const next = await updateAccount(change);
    if (next) useSnapshot(next);
  }
  async function rateTitle({ id, kind }, rate2) {
    const body = voteBody(id, kind, rate2);
    if (!body) return false;
    if (!snapshot) return toast("Zaloguj si\u0119 na filmweb.pl, \u017Ceby ocenia\u0107."), false;
    if (!await post("vote", body)) return toast("Nie uda\u0142o si\u0119 zapisa\u0107 oceny."), false;
    await save((saved) => applyVote(saved, id, kind, rate2));
    toast(`Oceniono na ${rate2}`);
    return true;
  }
  async function wantTitle({ id, kind }) {
    const body = wantBody(id, kind);
    if (!body) return false;
    if (!snapshot) return toast("Zaloguj si\u0119 na filmweb.pl, \u017Ceby korzysta\u0107 z listy."), false;
    if (index.wanted.has(id)) return toast("Ju\u017C jest na li\u015Bcie \u201Echc\u0119 obejrze\u0107\u201D."), true;
    if (!await post("want2see", body)) return toast("Nie uda\u0142o si\u0119 doda\u0107 do listy."), false;
    await save((saved) => applyWant(saved, id, kind));
    toast("Dodano do \u201Echc\u0119 obejrze\u0107\u201D");
    return true;
  }
  function actionRow(title) {
    if (!quick || !snapshot || !voteBody(title.id, title.kind, 1)) return null;
    const row = document.createElement("div");
    row.className = "actions";
    const mine2 = index.rated.get(title.id) ?? null;
    const stars = document.createElement("div");
    stars.className = "rate";
    stars.setAttribute("role", "group");
    stars.setAttribute("aria-label", "Twoja ocena");
    for (let rate2 = 1; rate2 <= 10; rate2 += 1) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = String(rate2);
      button.title = `Oce\u0144 na ${rate2}`;
      button.setAttribute("aria-pressed", String(mine2 === rate2));
      button.addEventListener("click", async () => {
        if (!await rateTitle(title, rate2)) return;
        for (const other of stars.children) other.setAttribute("aria-pressed", String(other === button));
        want.hidden = true;
      });
      stars.append(button);
    }
    const want = document.createElement("button");
    want.type = "button";
    want.className = "want";
    const wanted = index.wanted.has(title.id);
    want.textContent = wanted ? "\u2713 Na li\u015Bcie \u201Echc\u0119 obejrze\u0107\u201D" : "+ Chc\u0119 obejrze\u0107";
    want.disabled = wanted;
    want.hidden = index.rated.has(title.id);
    want.addEventListener("click", async () => {
      if (!await wantTitle(title)) return;
      want.textContent = "\u2713 Na li\u015Bcie \u201Echc\u0119 obejrze\u0107\u201D";
      want.disabled = true;
    });
    row.append(stars, want);
    return row;
  }
  var editing = (event) => event.composedPath().some((node) => node instanceof Element && (node.isContentEditable || node.matches("input, textarea, select")));
  function onKey(event) {
    if (!keys || event.defaultPrevented || event.repeat || event.isComposing) return;
    const action = shortcutAction({ key: event.key, ctrlKey: event.ctrlKey, metaKey: event.metaKey, altKey: event.altKey, editing: editing(event) });
    if (!action) return;
    if (action.type === "help") return toast(SHORTCUT_HELP.map(([key, text]) => `${key} \u2014 ${text}`));
    if (action.type === "search") {
      const input = document.querySelector('#inputSearch, input[type="search"], input[placeholder^="Szukaj"]');
      if (!input) return void 0;
      event.preventDefault();
      return input.focus();
    }
    const shown = hovered();
    if (shown === null) return void 0;
    const title = shown ?? titleFromPath(location.pathname);
    if (!title) return void 0;
    event.preventDefault();
    return action.type === "rate" ? rateTitle(title, action.rate) : wantTitle(title);
  }
  function setActions(settings, hoveredTitle2) {
    hovered = hoveredTitle2;
    quick = Boolean(settings.quickActions);
    const nextKeys = Boolean(settings.shortcuts);
    if (quick || nextKeys) start();
    if (nextKeys === keys) return;
    keys = nextKeys;
    window[keys ? "addEventListener" : "removeEventListener"]("keydown", onKey, true);
  }

  // src/lib/film-card.js
  var LOGO_BASE = "https://fwcdn.pl/vodp";
  function formatRating(rate2) {
    const value = Number(rate2);
    return Number.isFinite(value) && value > 0 ? value.toFixed(1).replace(".", ",") : null;
  }
  function formatCount(count) {
    const n = Number(count);
    if (!Number.isFinite(n) || n <= 0) return null;
    if (n >= 1e6) return `${(Math.round(n / 1e5) / 10).toString().replace(".", ",")} mln`;
    if (n >= 1e3) return `${Math.round(n / 1e3)} tys.`;
    return String(n);
  }
  var formatPrice = (grosze) => `${(grosze / 100).toFixed(2).replace(".", ",")} z\u0142`;
  function accessLabel(payments) {
    if (!Array.isArray(payments) || payments.length === 0) return "w abonamencie";
    const parts = [];
    if (payments.some((p) => p.free)) parts.push("za darmo");
    if (payments.some((p) => p.subscription)) parts.push("w abonamencie");
    const cheapest = (kind) => {
      const prices = payments.filter((p) => p[kind] && p.price > 0).map((p) => p.price);
      return prices.length ? Math.min(...prices) : null;
    };
    const rent = cheapest("rent");
    const buy = cheapest("buy");
    if (rent !== null) parts.push(`wypo\u017Cyczenie ${formatPrice(rent)}`);
    if (buy !== null) parts.push(`zakup ${formatPrice(buy)}`);
    return parts.join(" \xB7 ") || "dost\u0119pne";
  }
  function safeLink(url) {
    try {
      const parsed = new URL(url);
      return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : null;
    } catch {
      return null;
    }
  }
  function summarizeVod(offers, providers2, now = Date.now()) {
    const byId = new Map((providers2 || []).map((provider) => [provider.id, provider]));
    const seen4 = /* @__PURE__ */ new Map();
    for (const offer of offers || []) {
      const provider = byId.get(offer.vodProvider);
      if (!provider || seen4.has(provider.id)) continue;
      if (offer.start && Date.parse(offer.start) > now) continue;
      if (offer.end && Date.parse(offer.end) < now) continue;
      const label = accessLabel(offer.payments);
      seen4.set(provider.id, {
        id: provider.id,
        name: provider.displayName || provider.name,
        logo: providerLogo(provider),
        link: safeLink(offer.link),
        label,
        included: /abonamencie|za darmo/.test(label),
        order: provider.order ?? 999
      });
    }
    return [...seen4.values()].sort((a, b) => Number(b.included) - Number(a.included) || a.order - b.order);
  }
  function currentProviderIds(offers, now = Date.now()) {
    const ids = [];
    for (const offer of Array.isArray(offers) ? offers : []) {
      if (!Number.isSafeInteger(offer?.vodProvider) || ids.includes(offer.vodProvider)) continue;
      if (offer.start && Date.parse(offer.start) > now) continue;
      if (offer.end && Date.parse(offer.end) < now) continue;
      ids.push(offer.vodProvider);
    }
    return ids;
  }
  var providerLogo = (provider) => provider?.path ? `${LOGO_BASE}${provider.path.replace("$", "1")}` : null;
  function applyMyServices(offers, myIds, onlyMine = false) {
    const mine2 = new Set(myIds || []);
    if (!mine2.size) return { offers: offers.map((offer) => ({ ...offer, mine: false })), hidden: 0 };
    const marked = offers.map((offer) => ({ ...offer, mine: mine2.has(offer.id) }));
    const sorted = [...marked.filter((offer) => offer.mine), ...marked.filter((offer) => !offer.mine)];
    if (!onlyMine) return { offers: sorted, hidden: 0 };
    const kept = sorted.filter((offer) => offer.mine);
    return { offers: kept, hidden: sorted.length - kept.length };
  }
  var isGame = (preview) => preview?.entityName === "videogame";
  var names = (list, limit = 3) => (Array.isArray(list) ? list : []).map((item) => typeof item?.name === "string" ? item.name : item?.name?.text).filter(Boolean).slice(0, limit).join(", ");
  function metaLine(preview) {
    const title = preview.title?.title;
    const original = preview.originalTitle?.title || preview.internationalTitle?.title;
    const years = preview.otherYear && preview.otherYear !== preview.year ? `${preview.year}\u2013${preview.otherYear}` : preview.year;
    const minutes = formatMinutes(preview.duration);
    const episodic = preview.entityName && preview.entityName !== "film";
    return [
      original && original !== title ? original : null,
      years,
      minutes && (episodic ? `${minutes} / odc.` : minutes)
    ].filter(Boolean).join(" \xB7 ");
  }

  // src/content/hover-card.js
  var SHOW_DELAY = 350;
  var HIDE_DELAY = 180;
  var WIDTH = 340;
  var POSTER2 = 'img[src*="/fpo/"]';
  var STACK_DEPTH = 6;
  var MOVE_INTERVAL = 90;
  var MAX_INNER = 120;
  var RATING_UI = '[class*="__ribbon"], body > [data-placement]';
  var STYLE = `
  :host { all: initial; }
  .card {
    position: fixed; z-index: 2147483000; width: ${WIDTH}px; box-sizing: border-box;
    padding: 14px 16px; border-radius: 10px; border: 1px solid #333;
    background: #1b1b1b; color: #ececec; box-shadow: 0 12px 32px rgba(0,0,0,.45);
    font: 13px/1.45 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  }
  .card[hidden] { display: none; }
  a { color: inherit; text-decoration: none; }
  a:hover, a:focus-visible { color: #ffc200; }
  h3 { margin: 0; font-size: 16px; line-height: 1.25; }
  .meta, .muted { color: #a0a0a0; }
  .meta { margin-top: 2px; }
  .rating { margin-top: 8px; font-weight: 700; }
  .rating b { color: #ffc200; font-size: 15px; }
  .rating span { color: #a0a0a0; font-weight: 400; }
  p { margin: 8px 0 0; }
  .plot { display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
  dl { display: grid; grid-template-columns: auto 1fr; gap: 2px 8px; margin: 8px 0 0; }
  dt { color: #a0a0a0; }
  dd { margin: 0; }
  h4 { margin: 12px 0 6px; padding-top: 10px; border-top: 1px solid #333;
       font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: #a0a0a0; }
  .vod { max-height: 190px; overflow-y: auto; display: grid; gap: 4px; }
  .group { margin-top: 4px; font-size: 11px; color: #a0a0a0; }
  .group:first-child { margin-top: 0; }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
  .offer { display: grid; grid-template-columns: 52px minmax(0, 1fr); grid-template-rows: auto auto; align-items: center;
           column-gap: 10px; padding: 6px 8px; border-radius: 6px; background: #242424; }
  a.offer:hover, a.offer:focus-visible { background: #303030; }
  .logo { grid-row: 1 / 3; display: flex; align-items: center; justify-content: center; height: 26px; border-radius: 4px; background: #fff; overflow: hidden; }
  .logo:empty { background: #333; }
  .logo img { width: 100%; height: 100%; object-fit: contain; }
  .count { display: inline-block; min-width: 18px; padding: 0 6px; border-radius: 9px; background: #ffc200;
           color: #111; font-weight: 700; letter-spacing: 0; text-align: center; }
  .name { font-weight: 600; line-height: 1.25; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .label { color: #a0a0a0; font-size: 12px; line-height: 1.3; }
  .included .label { color: #5fd07a; }
  .mine .offer { box-shadow: inset 0 0 0 1px #ffc200; }
  .more { margin-top: 6px; font-size: 12px; }
  .hexa-link { display: block; margin-top: 12px; padding: 9px 12px; border-radius: 6px;
               border: 1px solid #665220; background: #2a2519; color: #ffd66b;
               font-weight: 600; text-align: center; }
  .hexa-link:hover, .hexa-link:focus-visible { background: #3a301b; color: #ffe6a4; }
  .hexa-link:focus-visible { outline: 2px solid #ffc200; outline-offset: 2px; }
  .actions { margin-top: 12px; padding-top: 10px; border-top: 1px solid #333; }
  .rate { display: grid; grid-template-columns: repeat(10, 1fr); gap: 3px; }
  button { font: inherit; cursor: pointer; border: 1px solid #444; border-radius: 5px; background: #262626; color: #ececec; }
  .rate button { padding: 4px 0; font-weight: 600; }
  button:hover, button:focus-visible { border-color: #ffc200; color: #ffc200; }
  .rate button[aria-pressed="true"] { background: #ffc200; border-color: #ffc200; color: #111; }
  .want { width: 100%; margin-top: 6px; padding: 6px 8px; }
  .want:disabled { cursor: default; border-color: #333; color: #5fd07a; }
  .want[hidden] { display: none; }
`;
  var memo = /* @__PURE__ */ new Map();
  function getJson(path) {
    if (!memo.has(path)) {
      memo.set(
        path,
        fetch(`${location.origin}/api/v1/${path}`, { credentials: "omit" }).then((response) => response.ok && response.status !== 204 ? response.json() : null).catch(() => {
          memo.delete(path);
          return null;
        })
      );
    }
    return memo.get(path);
  }
  async function loadFilm(id) {
    const preview = await getJson(`film/${id}/preview`);
    if (!preview) return [null];
    const game = isGame(preview);
    return Promise.all([
      preview,
      getJson(`film/${id}/rating`),
      game ? null : getJson(`vod/film/${id}/providers/list?countryCode=PL`),
      game ? null : getJson("vod/providers/list?countryCode=PL")
    ]);
  }
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== void 0) node.textContent = text;
    return node;
  }
  function offerRow(offer) {
    const item = el("li", [offer.included ? "included" : "", offer.mine ? "mine" : ""].join(" ").trim());
    const row = el(offer.link ? "a" : "span", "offer");
    if (offer.link) {
      row.href = offer.link;
      row.target = "_blank";
      row.rel = "noopener noreferrer";
    }
    const logoBox = el("span", "logo");
    if (offer.logo) {
      const logo = el("img");
      logo.src = offer.logo;
      logo.alt = "";
      logo.addEventListener("error", () => logo.remove());
      logoBox.append(logo);
    }
    row.append(logoBox, el("span", "name", offer.name), el("span", "label", offer.label));
    item.append(row);
    return item;
  }
  function buildCard(id, href, [preview, rating, offers, providers2]) {
    const parts = [];
    const heading = el("h3");
    const link = el("a", null, preview.title?.title || preview.originalTitle?.title || preview.internationalTitle?.title || "Bez tytu\u0142u");
    if (href) link.href = href;
    heading.append(link);
    parts.push(heading);
    const meta = metaLine(preview);
    if (meta) parts.push(el("div", "meta", meta));
    const rate2 = formatRating(rating?.rate);
    if (rate2) {
      const row = el("div", "rating");
      const count = formatCount(rating.count);
      row.append("\u2605 ", el("b", null, rate2), " ", el("span", null, count ? `(${count} ocen)` : ""));
      parts.push(row);
    }
    const facts = el("dl");
    const fact = (label, value) => value && facts.append(el("dt", null, label), el("dd", null, value));
    fact("gatunek", names(preview.genres, 4));
    fact("re\u017Cyseria", names(preview.directors, 2));
    fact("obsada", names(preview.mainCast, 3));
    fact("platformy", names(preview.gamePlatforms, 6));
    fact("producent", names(preview.gameDevelopers, 2));
    if (facts.childElementCount) parts.push(facts);
    const plot = preview.plotOrDescriptionSynopsis || preview.plot?.synopsis;
    if (plot) parts.push(el("p", "plot", plot.trim()));
    if (isGame(preview)) return parts;
    const all = summarizeVod(offers, providers2);
    const { offers: vod, hidden: hidden2 } = applyMyServices(all, vodPrefs.myVod, vodPrefs.onlyMyVod);
    const header = el("h4", null, hidden2 || vodPrefs.onlyMyVod && vodPrefs.myVod.length ? "W moich serwisach (VOD)" : "Gdzie obejrze\u0107 (VOD)");
    if (vod.length) header.append(" ", el("span", "count", String(vod.length)));
    parts.push(header);
    if (vod.length) {
      const groups = [
        ["Twoje serwisy", vod.filter((offer) => offer.mine)],
        ["W abonamencie lub za darmo", vod.filter((offer) => !offer.mine && offer.included)],
        ["P\u0142atne osobno", vod.filter((offer) => !offer.mine && !offer.included)]
      ].filter(([, offers2]) => offers2.length);
      const box = el("div", "vod");
      for (const [title, offers2] of groups) {
        if (groups.length > 1) box.append(el("div", "group", title));
        const list = el("ul");
        for (const offer of offers2) list.append(offerRow(offer));
        box.append(list);
      }
      parts.push(box);
    } else {
      parts.push(el("div", "muted", hidden2 ? "Brak w Twoich serwisach." : "Brak w polskich serwisach VOD."));
    }
    if (hidden2) parts.push(el("div", "muted more", `W innych serwisach: ${hidden2}`));
    return parts;
  }
  var enabled3 = false;
  var vodPrefs = { myVod: [], onlyMyVod: false };
  var showHexa = true;
  var host = null;
  var card = null;
  var current = null;
  var shownTitle = null;
  var hoveredTitle = () => card && !card.hidden ? shownTitle : void 0;
  var showTimer = null;
  var hideTimer = null;
  function ensureCard() {
    if (card?.isConnected) return card;
    host = document.createElement("div");
    host.id = "fwe-hover-card";
    const shadow = host.attachShadow({ mode: "open" });
    shadow.append(el("style", null, STYLE));
    card = el("div", "card");
    card.hidden = true;
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-label", "Informacje o tytule");
    card.addEventListener("mouseenter", () => {
      clearTimeout(hideTimer);
      hideTimer = null;
    });
    card.addEventListener("mouseleave", scheduleHide);
    shadow.append(card);
    document.documentElement.append(host);
    return card;
  }
  function place(anchor) {
    const rect = anchor.getBoundingClientRect();
    const gap = 10;
    const right = rect.right + gap + WIDTH <= window.innerWidth;
    const left = right ? rect.right + gap : Math.max(gap, rect.left - gap - WIDTH);
    card.style.left = `${Math.min(left, window.innerWidth - WIDTH - gap)}px`;
    const height = card.offsetHeight;
    const top = Math.min(Math.max(gap, rect.top), Math.max(gap, window.innerHeight - height - gap));
    card.style.top = `${top}px`;
  }
  function hide() {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    hideTimer = null;
    current = null;
    shownTitle = null;
    if (card) card.hidden = true;
  }
  function scheduleHide() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hide, HIDE_DELAY);
  }
  async function show(img) {
    const id = filmIdFromPosterUrl(img.currentSrc || img.src);
    if (!id) return;
    const data = await loadFilm(id);
    if (current !== img || !img.isConnected || !data[0]) return;
    const href = titleLink(img, id);
    const parts = buildCard(id, href, data);
    shownTitle = typeof data[0].entityName === "string" ? { id, kind: data[0].entityName } : null;
    const actions = shownTitle && actionRow(shownTitle);
    if (actions) parts.push(actions);
    const hexa = showHexa ? hexaTitle(data[0]) : null;
    const hexaLink = hexa ? el("a", "hexa-link", "Szukaj w Hexa \u2197") : null;
    if (hexaLink) {
      hexaLink.href = hexaSearchUrl(hexa);
      hexaLink.target = "_blank";
      hexaLink.rel = "noopener noreferrer";
      parts.push(hexaLink);
    }
    ensureCard().replaceChildren(...parts);
    card.hidden = false;
    place(img);
    if (hexaLink) void resolveHexaLink(img, hexa, hexaLink);
  }
  async function resolveHexaLink(img, title, link) {
    try {
      const result = await api.runtime.sendMessage({ type: "fwe:hexa-link", title });
      if (result?.status !== "matched" || current !== img || !enabled3 || !img.isConnected || !link.isConnected || !card?.contains(link)) return;
      const url = hexaTitleUrl(title.type, result.id);
      if (!url || result.url !== url) return;
      link.href = url;
      link.textContent = title.type === "movie" ? "Obejrzyj w Hexa \u2197" : "Wybierz odcinek w Hexa \u2197";
      place(img);
    } catch {
    }
  }
  function posterAt(x, y) {
    const stack = document.elementsFromPoint(x, y);
    if (stack[0] === host) return current;
    if (stack[0]?.closest(RATING_UI)) return null;
    for (let i = 0; i < Math.min(stack.length, STACK_DEPTH); i += 1) {
      if (stack[i].matches(POSTER2)) return stack[i].closest(RATING_UI) ? null : stack[i];
    }
    const inner = stack[0]?.querySelectorAll(POSTER2);
    if (!inner || inner.length > MAX_INNER) return null;
    let hit = null;
    for (const img of inner) {
      const rect = img.getBoundingClientRect();
      if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) hit = img;
    }
    return hit;
  }
  function titleLink(img, id) {
    const own = img.closest("a[href]");
    if (own) return /^https?:$/.test(own.protocol) ? own.href : null;
    for (let node = img.parentElement, depth = 0; node && depth < 4; node = node.parentElement, depth += 1) {
      const link = [...node.querySelectorAll("a[href]")].find((a) => new RegExp(`-${id}(?:[/?#]|$)`).test(a.href));
      if (link) return /^https?:$/.test(link.protocol) ? link.href : null;
    }
    return null;
  }
  var lastCheck = 0;
  var trailing = null;
  var pointer = null;
  function onMove(event) {
    pointer = { x: event.clientX, y: event.clientY };
    if (trailing !== null) return;
    const wait = Math.max(0, MOVE_INTERVAL - (event.timeStamp - lastCheck));
    trailing = setTimeout(() => {
      trailing = null;
      lastCheck = performance.now();
      check(pointer.x, pointer.y);
    }, wait);
  }
  function check(x, y) {
    if (!enabled3) return;
    const img = posterAt(x, y);
    if (!img) {
      if (current && document.elementFromPoint(x, y)?.closest(RATING_UI)) hide();
      else if (current && hideTimer === null) scheduleHide();
      return;
    }
    clearTimeout(hideTimer);
    hideTimer = null;
    if (img === current) return;
    current = img;
    clearTimeout(showTimer);
    if (card) card.hidden = true;
    showTimer = setTimeout(() => show(img), SHOW_DELAY);
  }
  function onLeave() {
    if (current) scheduleHide();
  }
  function setHoverCardEnabled(value, prefs) {
    if (prefs) {
      vodPrefs = { myVod: prefs.myVod || [], onlyMyVod: Boolean(prefs.onlyMyVod) };
      showHexa = prefs.hexaLink !== false;
    }
    const next = value && window.matchMedia("(hover: hover)").matches;
    if (next === enabled3) return;
    enabled3 = next;
    const method = enabled3 ? "addEventListener" : "removeEventListener";
    document[method]("mousemove", onMove, { passive: true, capture: true });
    document.documentElement[method]("mouseleave", onLeave);
    window[method]("scroll", hide, { passive: true, capture: true });
    document[method]("keydown", hide, true);
    if (!enabled3) hide();
  }

  // src/content/poster-vod.js
  var HOUR = 3600 * 1e3;
  var MAX_LOGOS = 2;
  var mine = /* @__PURE__ */ new Set();
  var seen3 = /* @__PURE__ */ new WeakSet();
  var providers = null;
  var getProviderIds = createCachedFetcher({
    key: "vodCache",
    ttl: () => 12 * HOUR,
    parallel: 3,
    async load(id) {
      const response = await fetch(`${location.origin}/api/v1/vod/film/${id}/providers/list?countryCode=PL`, {
        credentials: "omit"
      });
      if (response.status === 204 || response.status === 404) return [];
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return currentProviderIds(await response.json());
    }
  });
  function loadProviders() {
    providers ??= fetch(`${location.origin}/api/v1/vod/providers/list?countryCode=PL`, { credentials: "omit" }).then((response) => response.ok ? response.json() : []).then((list) => new Map((Array.isArray(list) ? list : []).map((provider) => [provider.id, provider]))).catch(() => {
      providers = null;
      return /* @__PURE__ */ new Map();
    });
    return providers;
  }
  var viewport2 = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        viewport2.unobserve(entry.target);
        decorate2(entry.target);
      }
    },
    { rootMargin: "300px" }
  );
  async function decorate2(img) {
    const id = filmIdFromPosterUrl(img.currentSrc || img.src);
    if (!id || posterTooSmall(img) || !mine.size) return;
    const [ids, byId] = await Promise.all([getProviderIds(id), loadProviders()]);
    if (!ids || !img.isConnected) return;
    const host2 = posterHost(img);
    if (!host2) return;
    host2.querySelector(":scope > .fwe-vod")?.remove();
    const available = ids.filter((providerId) => mine.has(providerId)).map((providerId) => byId.get(providerId)).filter(Boolean);
    if (!available.length) return;
    const badge = document.createElement("span");
    badge.className = "fwe-vod";
    badge.dataset.fweFilm = String(id);
    const names2 = available.map((provider) => provider.displayName || provider.name);
    badge.title = `W Twoich serwisach: ${names2.join(", ")}`;
    for (const provider of available.slice(0, MAX_LOGOS)) {
      const logo = providerLogo(provider);
      if (logo) {
        const image = document.createElement("img");
        image.src = logo;
        image.alt = provider.displayName || provider.name;
        image.addEventListener("error", () => image.replaceWith(image.alt));
        badge.append(image);
      } else {
        badge.append(provider.displayName || provider.name);
      }
    }
    if (available.length > MAX_LOGOS) {
      const more = document.createElement("b");
      more.textContent = `+${available.length - MAX_LOGOS}`;
      badge.append(more);
    }
    host2.append(badge);
  }
  function scanPosterVod(root3 = document) {
    if (!mine.size) return;
    for (const img of root3.querySelectorAll(POSTER)) {
      const badge = img.closest(".fwe-duration-host")?.querySelector(":scope > .fwe-vod");
      const stale = badge && badge.dataset.fweFilm !== String(filmIdFromPosterUrl(img.src));
      if (seen3.has(img) && !stale) continue;
      seen3.add(img);
      viewport2.observe(img);
    }
  }
  function setMyVod(ids) {
    const next = new Set(ids);
    if (next.size === mine.size && [...next].every((id) => mine.has(id))) return;
    mine = next;
    for (const badge of document.querySelectorAll(".fwe-vod")) badge.remove();
    seen3 = /* @__PURE__ */ new WeakSet();
    scanPosterVod();
  }

  // src/content/hide-users.js
  var ATTR = "data-fwe-hidden-user";
  var AUTHOR_MARKS = "[data-nick], [data-owner], [data-user-name], [data-uname]";
  var LINKS = 'a[href^="/user/"], a[href*="filmweb.pl/user/"]';
  var MARKERS = `${AUTHOR_MARKS}, ${LINKS}`;
  var ENTRY_ITEMS = ".forumTopic, .forumPost, .opinionBox, .opinionCard, .flatReview, .reviewBox, .contributorBox";
  var ITEMS = `${ENTRY_ITEMS}, article, li, tr`;
  var WRAPPERS = ".crs__item, li, .recommendedReviewsSection__item";
  var BOUNDARY = "body, main, section, header, footer, nav, .site, .page, .page__content, .page__section, .page__container, .page__group";
  var OWN_CHROME = "#userHeader, #mainPageHeader, .pageHeader, .header";
  var MAX_CLIMB = 4;
  var hidden = /* @__PURE__ */ new Set();
  function profileNick() {
    const page = document.querySelector(".userProfilePage");
    if (!page) return null;
    return nickFromHref(location.pathname) || parseNick(page.querySelector('section[type="coverMainPerson"] img[alt]')?.alt);
  }
  function markerNick(el2) {
    return el2.getAttribute("data-nick") || el2.getAttribute("data-owner") || el2.getAttribute("data-user-name") || el2.getAttribute("data-uname") || nickFromHref(el2.getAttribute("href"));
  }
  function mentionsOtherUser(root3, key) {
    for (const el2 of root3.querySelectorAll(MARKERS)) {
      const nick = markerNick(el2);
      if (nick && nickKey(nick) !== key) return true;
    }
    return false;
  }
  var tooBig = (el2) => el2.querySelectorAll('img[src*="/fpo/"]').length > 3 || el2.textContent.length > 3e3;
  function findContainer(marker, key) {
    const author = marker.matches(AUTHOR_MARKS);
    let item = marker.closest(author ? ITEMS : ENTRY_ITEMS);
    if (item && (item.matches(BOUNDARY) || mentionsOtherUser(item, key))) item = null;
    if (!item) {
      if (!author) return null;
      let cur = marker;
      for (let steps = 0; steps < MAX_CLIMB && cur.parentElement && !cur.parentElement.matches(BOUNDARY) && !mentionsOtherUser(cur.parentElement, key) && !tooBig(cur.parentElement); steps += 1) {
        cur = cur.parentElement;
      }
      if (cur === marker || !cur.parentElement || cur.parentElement.children.length < 2) return null;
      return cur;
    }
    while (item.parentElement?.matches(WRAPPERS) && item.parentElement.children.length === 1) {
      item = item.parentElement;
    }
    return item;
  }
  function scanHiddenUsers(root3 = document) {
    if (!hidden.size) return;
    const owner = nickFromHref(location.pathname) || profileNick();
    const ownerKey = owner ? nickKey(owner) : null;
    for (const marker of root3.querySelectorAll(MARKERS)) {
      const nick = markerNick(marker);
      if (!nick) continue;
      const key = nickKey(nick);
      if (!hidden.has(key) || key === ownerKey) continue;
      if (marker.closest(`[${ATTR}]`) || marker.closest(OWN_CHROME)) continue;
      findContainer(marker, key)?.setAttribute(ATTR, key);
    }
  }
  function setHiddenUsers(nicks) {
    hidden = new Set(nicks.map(nickKey));
    for (const el2 of document.querySelectorAll(`[${ATTR}]`)) el2.removeAttribute(ATTR);
    scanHiddenUsers();
  }

  // src/lib/watched.js
  var watchedBadge = (rate2) => Number.isInteger(rate2) && rate2 >= 1 && rate2 <= 10 ? `\u2713 ${rate2}` : "\u2713";
  var watchedPageSkipped = (pathname) => /^\/(user|users|my)(\/|$)/.test(String(pathname || ""));

  // src/content/watched.js
  var ATTR2 = "data-fwe-watched";
  var NOT_LIST = ".filmPosterSection, .filmCoverSection, .personPosterSection, #fwe-hover-card";
  var MAX_CLIMB2 = 8;
  var root = document.documentElement;
  var active = false;
  var rated = null;
  var started2 = false;
  var checked = /* @__PURE__ */ new WeakMap();
  var posterCounts = /* @__PURE__ */ new WeakMap();
  var flagged = /* @__PURE__ */ new WeakSet();
  function listItem(img) {
    let item = null;
    for (let node = img.parentElement, depth = 0; node && node !== document.body && depth < MAX_CLIMB2; node = node.parentElement, depth += 1) {
      let count = posterCounts.get(node);
      if (count === void 0) posterCounts.set(node, count = node.querySelectorAll(POSTER).length);
      if (count > 1) return item;
      item = node;
    }
    return null;
  }
  function unmark(img) {
    if (!flagged.has(img)) return;
    flagged.delete(img);
    img.closest(`[${ATTR2}-item]`)?.removeAttribute(`${ATTR2}-item`);
    const el2 = img.closest(`[${ATTR2}]`);
    el2?.removeAttribute(ATTR2);
    el2?.querySelector(".fwe-watched")?.remove();
  }
  function mark(img) {
    const id = filmIdFromPosterUrl(img.currentSrc || img.src);
    const state = `${id}:${rated.has(id) ? rated.get(id) : "-"}`;
    if (checked.get(img) === state) return;
    checked.set(img, state);
    unmark(img);
    if (!id || !rated.has(id) || posterTooSmall(img) || img.closest(NOT_LIST)) return;
    const host2 = posterHost(img);
    if (!host2) return;
    flagged.add(img);
    const badge = document.createElement("span");
    badge.className = "fwe-watched";
    badge.textContent = watchedBadge(rated.get(id));
    badge.title = rated.get(id) ? `Twoja ocena: ${rated.get(id)}` : "Ju\u017C ocenione";
    host2.append(badge);
    const item = listItem(img);
    (item || host2).setAttribute(ATTR2, "");
    if (item) item.setAttribute(`${ATTR2}-item`, "");
  }
  function reset() {
    for (const el2 of document.querySelectorAll(`[${ATTR2}], [${ATTR2}-item]`)) {
      el2.removeAttribute(ATTR2);
      el2.removeAttribute(`${ATTR2}-item`);
    }
    for (const badge of document.querySelectorAll(".fwe-watched")) badge.remove();
    checked = /* @__PURE__ */ new WeakMap();
    flagged = /* @__PURE__ */ new WeakSet();
  }
  function scanWatched() {
    if (!active || !rated || watchedPageSkipped(location.pathname)) return;
    posterCounts = /* @__PURE__ */ new WeakMap();
    for (const img of document.querySelectorAll(POSTER)) mark(img);
  }
  function useSnapshot2(snapshot2) {
    rated = indexSnapshot(snapshot2).rated;
    scanWatched();
  }
  function setWatched({ markWatched, hideWatched }) {
    root.classList.toggle("fwe-watched-dim", Boolean(markWatched));
    root.classList.toggle("fwe-watched-hide", Boolean(hideWatched));
    const next = Boolean(markWatched || hideWatched);
    if (next === active) return;
    active = next;
    if (!active) return reset();
    if (rated) return scanWatched();
    if (started2) return void 0;
    started2 = true;
    onAccountChanged(useSnapshot2);
    return getAccount().then(useSnapshot2);
  }

  // src/content/index.js
  var FLAGS_KEY = "fwe:flags";
  var root2 = document.documentElement;
  function applyFlags(flags) {
    root2.classList.toggle("fwe-dark", Boolean(flags.darkMode));
    root2.classList.toggle("fwe-durations", Boolean(flags.showDuration));
    root2.classList.toggle("fwe-nofeed", Boolean(flags.noHomeFeed));
  }
  try {
    applyFlags(JSON.parse(localStorage.getItem(FLAGS_KEY) || "{}"));
  } catch {
  }
  function apply(settings) {
    applyFlags(settings);
    try {
      localStorage.setItem(
        FLAGS_KEY,
        JSON.stringify({
          darkMode: settings.darkMode,
          showDuration: settings.showDuration,
          noHomeFeed: settings.noHomeFeed
        })
      );
    } catch {
    }
    setDynamicDarkEnabled(settings.darkMode);
    setDurationsEnabled(settings.showDuration);
    setHiddenUsers(settings.hiddenUsers);
    setHoverCardEnabled(settings.hoverCard, settings);
    setMyVod(settings.myVod);
    setWatched(settings);
    setActions(settings, hoveredTitle);
  }
  var scheduled = false;
  function scheduleScan() {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => {
      scheduled = false;
      scanDynamicStyles();
      scanDurations();
      scanPosterVod();
      scanHiddenUsers();
      scanWatched();
    }, 120);
  }
  loadSettings().then((settings) => {
    apply(settings);
    onSettingsChanged(apply);
    new MutationObserver(scheduleScan).observe(root2, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["src", "href", "data-nick", "data-owner"]
    });
    document.addEventListener("DOMContentLoaded", scheduleScan);
  });
})();
