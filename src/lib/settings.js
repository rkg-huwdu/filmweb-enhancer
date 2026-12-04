import { parseNick } from './users.js';

export const api = globalThis.browser ?? globalThis.chrome;

export const DEFAULTS = Object.freeze({
  blockAds: true,
  darkMode: false,
  showDuration: true,
  hoverCard: true,
  compact: false,
  noHomeFeed: false, // nie doklejaj strony głównej pod treścią innych stron
  // NOSTR-OFF: nostr: true,
  hiddenUsers: [],
  myVod: [], // ID serwisów VOD, które użytkownik ma (z /api/v1/vod/providers/list)
  onlyMyVod: false,
});

/** Zestawy reguł sieciowych i ustawienie, które każdy z nich włącza. */
export const RULESETS = Object.freeze({ ads: 'blockAds', homefeed: 'noHomeFeed' });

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
    blockAds: Boolean(s.blockAds),
    darkMode: Boolean(s.darkMode),
    showDuration: Boolean(s.showDuration),
    hoverCard: Boolean(s.hoverCard),
    compact: Boolean(s.compact),
    noHomeFeed: Boolean(s.noHomeFeed),
    // NOSTR-OFF: nostr: Boolean(s.nostr),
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

/** Otwiera stronę dodatku (blog / wiadomości) na podanej ścieżce, np. ['blog', 'nick']. */
export const appUrl = (...parts) =>
  `${api.runtime.getURL('app/app.html')}#/${parts.map(encodeURIComponent).join('/')}`;
