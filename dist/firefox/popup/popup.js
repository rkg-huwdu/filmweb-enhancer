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

  // src/popup/popup.js
  var toggles = [...document.querySelectorAll("input[data-setting]")];
  function render(settings) {
    for (const input of toggles) input.checked = settings[input.dataset.setting];
  }
  for (const input of toggles) {
    input.addEventListener("change", () => saveSettings({ [input.dataset.setting]: input.checked }));
  }
  document.getElementById("open-options").addEventListener("click", () => {
    api.runtime.openOptionsPage();
    window.close();
  });
  loadSettings().then(render);
  onSettingsChanged(render);
})();
