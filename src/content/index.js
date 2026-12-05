import { loadSettings, onSettingsChanged } from '../lib/settings.js';
import './account.js';
import { scanDynamicStyles, setDynamicDarkEnabled } from './dark-dynamic.js';
import { scanDurations, setDurationsEnabled } from './durations.js';
import { hoveredTitle, setHoverCardEnabled } from './hover-card.js';
import { setActions } from './actions.js';
import { scanPosterVod, setMyVod } from './poster-vod.js';
import { scanHiddenUsers, setHiddenUsers } from './hide-users.js';
import { scanWatched, setWatched } from './watched.js';

const FLAGS_KEY = 'fwe:flags';
const root = document.documentElement;

function applyFlags(flags) {
  root.classList.toggle('fwe-dark', Boolean(flags.darkMode));
  root.classList.toggle('fwe-durations', Boolean(flags.showDuration));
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
        showDuration: settings.showDuration,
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
  setWatched(settings);
  setActions(settings, hoveredTitle);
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
    scanWatched();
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
