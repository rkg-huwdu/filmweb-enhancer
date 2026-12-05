import { parseNick } from './users.js';

export const api = globalThis.browser ?? globalThis.chrome;

export const DEFAULTS = Object.freeze({
  darkMode: false,
  showDuration: true,
  hoverCard: true,
  hexaLink: true, // link do Hexa na karcie filmu
  noHomeFeed: false, // nie doklejaj strony głównej pod treścią innych stron
  markWatched: false, // przygaszaj tytuły już ocenione
  hideWatched: false, // pokazuj tylko nieobejrzane
  quickActions: false, // ocena i „chcę obejrzeć” na karcie po najechaniu
  shortcuts: false, // skróty klawiszowe
  hiddenUsers: [],
  myVod: [], // ID serwisów VOD, które użytkownik ma (z /api/v1/vod/providers/list)
  onlyMyVod: false,
});

/** Zestawy reguł sieciowych i ustawienie, które każdy z nich włącza. */
export const RULESETS = Object.freeze({ homefeed: 'noHomeFeed' });

const area = () => api.storage.sync ?? api.storage.local;

export function normalizeSettings(raw) {
  const s = { ...DEFAULTS, ...(raw || {}) };
  const seen = new Set();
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
    onlyMyVod: Boolean(s.onlyMyVod),
  };
}

export async function loadSettings() {
  return normalizeSettings(await area().get({ ...DEFAULTS }));
}

export async function saveSettings(patch) {
  await area().set(patch);
}

export function onSettingsChanged(callback) {
  const expected = api.storage.sync ? 'sync' : 'local';
  api.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === expected && Object.keys(changes).some((key) => key in DEFAULTS)) {
      loadSettings().then(callback);
    }
  });
}
