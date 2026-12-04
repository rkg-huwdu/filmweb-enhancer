import { loadSettings, onSettingsChanged } from '../lib/settings.js';
import { scanDynamicStyles, setDynamicDarkEnabled } from './dark-dynamic.js';
import { scanDurations, setDurationsEnabled } from './durations.js';
import { setHoverCardEnabled } from './hover-card.js';
import { scanPosterVod, setMyVod } from './poster-vod.js';
import { scanHiddenUsers, setHiddenUsers } from './hide-users.js';
// NOSTR-OFF: blog i wiadomości są tymczasowo wyłączone (szukaj „NOSTR-OFF”, żeby przywrócić).
// import { scanProfileButtons, setProfileButtonsEnabled } from './profile-buttons.js';

const FLAGS_KEY = 'fwe:flags';
const root = document.documentElement;

function applyFlags(flags) {
  root.classList.toggle('fwe-dark', Boolean(flags.darkMode));
  root.classList.toggle('fwe-noads', Boolean(flags.blockAds));
  root.classList.toggle('fwe-durations', Boolean(flags.showDuration));
  root.classList.toggle('fwe-compact', Boolean(flags.compact));
  root.classList.toggle('fwe-nofeed', Boolean(flags.noHomeFeed));
}

// Ustawienia przychodzą asynchronicznie; kopia w localStorage strony pozwala
// nałożyć tryb ciemny przed pierwszym malowaniem, bez białego mignięcia.
try {
  applyFlags(JSON.parse(localStorage.getItem(FLAGS_KEY) || '{}'));
} catch {
  /* brak dostępu do localStorage — poczekamy na storage dodatku */
}

function apply(settings) {
  applyFlags(settings);
  try {
    localStorage.setItem(
      FLAGS_KEY,
      JSON.stringify({
        darkMode: settings.darkMode,
        blockAds: settings.blockAds,
        showDuration: settings.showDuration,
        compact: settings.compact,
        noHomeFeed: settings.noHomeFeed,
      }),
    );
  } catch {
    /* jw. */
  }
  setDynamicDarkEnabled(settings.darkMode);
  setDurationsEnabled(settings.showDuration);
  setHiddenUsers(settings.hiddenUsers);
  setHoverCardEnabled(settings.hoverCard, settings);
  setMyVod(settings.myVod);
  // NOSTR-OFF: setProfileButtonsEnabled(settings.nostr);
}

let scheduled = false;
function scheduleScan() {
  if (scheduled) return;
  scheduled = true;
  setTimeout(() => {
    scheduled = false;
    scanDynamicStyles();
    scanDurations();
    scanPosterVod();
    scanHiddenUsers();
    // NOSTR-OFF: scanProfileButtons();
  }, 120);
}

loadSettings().then((settings) => {
  apply(settings);
  onSettingsChanged(apply);
  new MutationObserver(scheduleScan).observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['src', 'href', 'data-nick', 'data-owner'],
  });
  document.addEventListener('DOMContentLoaded', scheduleScan);
});
