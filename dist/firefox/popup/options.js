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
  async function saveSettings(patch) {
    await area().set(patch);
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

  // src/lib/export.js
  var KIND_LABEL = { film: "film", serial: "serial", videogame: "gra" };
  var iso = (timestamp) => timestamp ? new Date(timestamp).toISOString() : "";
  var link = (kind, id) => `https://www.filmweb.pl/entityLink?entityName=${kind}&id=${id}`;
  function exportRows(snapshot2, titles = /* @__PURE__ */ new Map()) {
    const rows = [];
    const base = (list2, kind, item) => {
      const [title = "", original = "", year = null] = titles.get(item.id) || [];
      return { list: list2, kind: KIND_LABEL[kind], id: item.id, title, originalTitle: original, year, url: link(kind, item.id) };
    };
    for (const kind of KINDS) {
      for (const vote of snapshot2?.ratings?.[kind] ?? []) {
        rows.push({
          ...base("oceny", kind, vote),
          rate: vote.rate,
          favorite: vote.favorite,
          viewDate: vote.viewDate,
          addedAt: iso(vote.timestamp)
        });
      }
    }
    for (const kind of KINDS) {
      for (const item of snapshot2?.wantToSee?.[kind] ?? []) {
        rows.push({ ...base("chc\u0119 obejrze\u0107", kind, item), rate: null, favorite: false, viewDate: null, addedAt: iso(item.timestamp) });
      }
    }
    return rows;
  }
  var COLUMNS = [
    ["lista", "list"],
    ["rodzaj", "kind"],
    ["id", "id"],
    ["tytu\u0142", "title"],
    ["tytu\u0142 oryginalny", "originalTitle"],
    ["rok", "year"],
    ["ocena", "rate"],
    ["ulubiony", "favorite"],
    ["data obejrzenia", "viewDate"],
    ["dodano", "addedAt"],
    ["adres", "url"]
  ];
  function cell(value) {
    if (value === null || value === void 0 || value === false) return "";
    if (value === true) return "tak";
    let text = String(value);
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }
  function toCsv(rows) {
    const lines = [COLUMNS.map(([label]) => label).join(",")];
    for (const row of rows) lines.push(COLUMNS.map(([, key]) => cell(row[key])).join(","));
    return `\uFEFF${lines.join("\r\n")}\r
`;
  }
  function toJson(snapshot2, rows) {
    return JSON.stringify(
      { user: snapshot2.user, exportedAt: (/* @__PURE__ */ new Date()).toISOString(), dataFrom: iso(snapshot2.savedAt), items: rows },
      null,
      2
    );
  }
  function exportFileName(user, extension, date = /* @__PURE__ */ new Date()) {
    const safe = String(user || "konto").replace(/[^\p{L}\p{N}_.-]/gu, "_");
    return `filmweb-${safe}-${date.toISOString().slice(0, 10)}.${extension}`;
  }
  function accountSummary(snapshot2) {
    const count = (lists) => KINDS.reduce((sum, kind) => sum + (lists?.[kind]?.length ?? 0), 0);
    return { ratings: count(snapshot2?.ratings), wantToSee: count(snapshot2?.wantToSee) };
  }

  // src/lib/titles.js
  var TITLES_KEY = "fwe:titles";
  function parseTitleInfo(json) {
    const title = typeof json?.title === "string" ? json.title.trim() : "";
    const original = typeof json?.originalTitle === "string" ? json.originalTitle.trim() : "";
    if (!title && !original) return null;
    return [title || original, original || title, Number.isInteger(json.year) ? json.year : null];
  }
  async function loadTitles(ids, { fetchInfo, storage: storage2, onProgress = () => {
  }, parallel = 6 }) {
    const cache = await storage2.get(TITLES_KEY) || {};
    const unique = [...new Set(ids)];
    const missing = unique.filter((id) => !cache[id]);
    let done = unique.length - missing.length;
    onProgress(done, unique.length);
    let next = 0;
    let unsaved = 0;
    async function worker() {
      while (next < missing.length) {
        const id = missing[next];
        next += 1;
        const info = parseTitleInfo(await fetchInfo(id).catch(() => null));
        if (info) {
          cache[id] = info;
          unsaved += 1;
          if (unsaved >= 200) {
            unsaved = 0;
            await storage2.set(TITLES_KEY, cache);
          }
        }
        done += 1;
        onProgress(done, unique.length);
      }
    }
    await Promise.all(Array.from({ length: Math.min(parallel, missing.length) }, worker));
    if (missing.length) await storage2.set(TITLES_KEY, cache);
    return new Map(unique.filter((id) => cache[id]).map((id) => [id, cache[id]]));
  }

  // src/popup/account.js
  var status = document.getElementById("account-status");
  var progress = document.getElementById("account-progress");
  var refresh = document.getElementById("account-refresh");
  var exports = [document.getElementById("export-csv"), document.getElementById("export-json")];
  var storage = {
    get: async (key) => (await api.storage.local.get(key))[key],
    set: (key, value) => api.storage.local.set({ [key]: value })
  };
  var snapshot = null;
  var busy = false;
  function note(text) {
    progress.textContent = text || "";
    progress.hidden = !text;
  }
  function render() {
    const { ratings, wantToSee } = accountSummary(snapshot);
    status.textContent = snapshot ? `${snapshot.user}: ${ratings} ocen, ${wantToSee} na li\u015Bcie \u201Echc\u0119 obejrze\u0107\u201D. Dane z ${new Date(snapshot.savedAt).toLocaleString("pl-PL", { dateStyle: "short", timeStyle: "short" })}.` : "Brak danych. Zaloguj si\u0119 na filmweb.pl w otwartej karcie i kliknij \u201EOd\u015Bwie\u017C\u201D.";
    refresh.disabled = busy;
    for (const button of exports) button.disabled = busy || !snapshot || ratings + wantToSee === 0;
  }
  async function read() {
    const saved = await storage.get(ACCOUNT_KEY);
    snapshot = saved?.user ? saved : null;
    render();
  }
  async function run(task) {
    busy = true;
    render();
    try {
      await task();
    } catch {
      note("Co\u015B posz\u0142o nie tak. Spr\xF3buj ponownie.");
    } finally {
      busy = false;
      render();
    }
  }
  refresh.addEventListener(
    "click",
    () => run(async () => {
      const tabs = await api.tabs.query({ url: "*://*.filmweb.pl/*" });
      if (!tabs.length) return note("Otw\xF3rz filmweb.pl w karcie i spr\xF3buj ponownie.");
      note("Pobieram oceny i listy\u2026");
      let reply = null;
      for (const tab of tabs) {
        reply = await api.tabs.sendMessage(tab.id, { type: "fwe:account-refresh" }).catch(() => null);
        if (reply) break;
      }
      await read();
      if (!reply) return note("Od\u015Bwie\u017C kart\u0119 z filmweb.pl i spr\xF3buj ponownie.");
      return note(reply.ok ? "" : "Nie jeste\u015B zalogowany na filmweb.pl.");
    })
  );
  function download(name, type, text) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const link2 = Object.assign(document.createElement("a"), { href: url, download: name });
    document.body.append(link2);
    link2.click();
    link2.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1e4);
  }
  async function exportAs(format) {
    const ids = ["ratings", "wantToSee"].flatMap((list2) => Object.values(snapshot[list2]).flat().map((item) => item.id));
    const titles = await loadTitles(ids, {
      storage,
      fetchInfo: (id) => fetch(`https://www.filmweb.pl/api/v1/title/${id}/info`, { credentials: "omit" }).then(
        (response) => response.ok ? response.json() : null
      ),
      onProgress: (done, total) => note(done < total ? `Pobieram tytu\u0142y: ${done} / ${total}. Nie zamykaj tej strony.` : "")
    });
    const rows = exportRows(snapshot, titles);
    const missing = rows.filter((row) => !row.title).length;
    if (format === "csv") download(exportFileName(snapshot.user, "csv"), "text/csv;charset=utf-8", toCsv(rows));
    else download(exportFileName(snapshot.user, "json"), "application/json", toJson(snapshot, rows));
    note(missing ? `Zapisano. Nie uda\u0142o si\u0119 pobra\u0107 ${missing} tytu\u0142\xF3w \u2014 s\u0105 w pliku bez nazwy.` : `Zapisano ${rows.length} pozycji.`);
  }
  exports[0].addEventListener("click", () => run(() => exportAs("csv")));
  exports[1].addEventListener("click", () => run(() => exportAs("json")));
  api.storage.onChanged.addListener((changes, area2) => {
    if (area2 === "local" && changes[ACCOUNT_KEY]) read();
  });
  read();

  // src/popup/options.js
  var toggles = [...document.querySelectorAll("input[data-setting]")];
  var form = document.getElementById("add-user");
  var nickInput = document.getElementById("nick");
  var list = document.getElementById("users");
  var empty = document.getElementById("empty");
  var error = document.getElementById("error");
  var vodBox = document.getElementById("vod");
  var providers = null;
  var settings;
  function showError(message) {
    error.textContent = message || "";
    error.hidden = !message;
  }
  function render2(next) {
    settings = next;
    for (const input of toggles) input.checked = settings[input.dataset.setting];
    list.replaceChildren(
      ...settings.hiddenUsers.map((nick) => {
        const item = document.createElement("li");
        const name = document.createElement("span");
        name.textContent = nick;
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "\xD7";
        remove.title = `Przesta\u0144 ukrywa\u0107: ${nick}`;
        remove.setAttribute("aria-label", remove.title);
        remove.addEventListener(
          "click",
          () => saveSettings({
            hiddenUsers: settings.hiddenUsers.filter((other) => other !== nick)
          })
        );
        item.append(name, remove);
        return item;
      })
    );
    empty.hidden = settings.hiddenUsers.length > 0;
    renderVod();
  }
  function renderVod() {
    if (providers === null || !settings) return;
    if (!providers.length) {
      vodBox.replaceChildren(Object.assign(document.createElement("span"), { className: "hint", textContent: "Nie uda\u0142o si\u0119 wczyta\u0107 listy serwis\xF3w z Filmwebu." }));
      return;
    }
    const mine = new Set(settings.myVod);
    const sorted = [...providers].sort((a, b) => Number(mine.has(b.id)) - Number(mine.has(a.id)) || a.order - b.order);
    vodBox.replaceChildren(
      ...sorted.map((provider) => {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.textContent = provider.name;
        chip.setAttribute("aria-pressed", String(mine.has(provider.id)));
        chip.addEventListener(
          "click",
          () => saveSettings({
            myVod: mine.has(provider.id) ? settings.myVod.filter((id) => id !== provider.id) : [...settings.myVod, provider.id]
          })
        );
        return chip;
      })
    );
  }
  fetch("https://www.filmweb.pl/api/v1/vod/providers/list?countryCode=PL", { credentials: "omit" }).then((response) => response.ok ? response.json() : []).catch(() => []).then((list2) => {
    providers = (Array.isArray(list2) ? list2 : []).filter((item) => Number.isSafeInteger(item?.id) && (item.displayName || item.name)).map((item) => ({ id: item.id, name: String(item.displayName || item.name), order: item.order ?? 999 }));
    renderVod();
  });
  for (const input of toggles) {
    input.addEventListener(
      "change",
      () => saveSettings({ [input.dataset.setting]: input.checked })
    );
  }
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const nick = parseNick(nickInput.value);
    if (!nick) {
      showError("Podaj nick albo adres profilu, np. filmweb.pl/user/nick");
      return;
    }
    if (settings.hiddenUsers.some((other) => nickKey(other) === nickKey(nick))) {
      showError(`${nick} jest ju\u017C na li\u015Bcie.`);
      return;
    }
    showError("");
    nickInput.value = "";
    await saveSettings({ hiddenUsers: [...settings.hiddenUsers, nick] });
  });
  loadSettings().then(render2);
  onSettingsChanged(render2);
})();
