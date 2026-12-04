import { loadSettings, onSettingsChanged, saveSettings } from '../lib/settings.js';
// NOSTR-OFF: import { api, appUrl } from '../lib/settings.js';
import { nickKey, parseNick } from '../lib/users.js';

const toggles = [...document.querySelectorAll('input[data-setting]')];
const form = document.getElementById('add-user');
const nickInput = document.getElementById('nick');
const list = document.getElementById('users');
const empty = document.getElementById('empty');
const error = document.getElementById('error');
const vodBox = document.getElementById('vod');
let providers = null; // null = jeszcze nie wczytane, [] = nie udało się

let settings;

function showError(message) {
  error.textContent = message || '';
  error.hidden = !message;
}

function render(next) {
  settings = next;
  for (const input of toggles) input.checked = settings[input.dataset.setting];

  list.replaceChildren(
    ...settings.hiddenUsers.map((nick) => {
      const item = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = nick;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = '×';
      remove.title = `Przestań ukrywać: ${nick}`;
      remove.setAttribute('aria-label', remove.title);
      remove.addEventListener('click', () =>
        saveSettings({
          hiddenUsers: settings.hiddenUsers.filter((other) => other !== nick),
        }),
      );
      item.append(name, remove);
      return item;
    }),
  );
  empty.hidden = settings.hiddenUsers.length > 0;
  renderVod();
}

function renderVod() {
  if (providers === null || !settings) return;
  if (!providers.length) {
    vodBox.replaceChildren(Object.assign(document.createElement('span'), { className: 'hint', textContent: 'Nie udało się wczytać listy serwisów z Filmwebu.' }));
    return;
  }
  const mine = new Set(settings.myVod);
  // Zaznaczone na początku, reszta w kolejności Filmwebu.
  const sorted = [...providers].sort((a, b) => Number(mine.has(b.id)) - Number(mine.has(a.id)) || a.order - b.order);
  vodBox.replaceChildren(
    ...sorted.map((provider) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.textContent = provider.name;
      chip.setAttribute('aria-pressed', String(mine.has(provider.id)));
      chip.addEventListener('click', () =>
        saveSettings({
          myVod: mine.has(provider.id) ? settings.myVod.filter((id) => id !== provider.id) : [...settings.myVod, provider.id],
        }),
      );
      return chip;
    }),
  );
}

fetch('https://www.filmweb.pl/api/v1/vod/providers/list?countryCode=PL', { credentials: 'omit' })
  .then((response) => (response.ok ? response.json() : []))
  .catch(() => [])
  .then((list) => {
    providers = (Array.isArray(list) ? list : [])
      .filter((item) => Number.isSafeInteger(item?.id) && (item.displayName || item.name))
      .map((item) => ({ id: item.id, name: String(item.displayName || item.name), order: item.order ?? 999 }));
    renderVod();
  });

for (const input of toggles) {
  input.addEventListener('change', () =>
    saveSettings({ [input.dataset.setting]: input.checked }),
  );
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const nick = parseNick(nickInput.value);
  if (!nick) {
    showError('Podaj nick albo adres profilu, np. filmweb.pl/user/nick');
    return;
  }
  if (settings.hiddenUsers.some((other) => nickKey(other) === nickKey(nick))) {
    showError(`${nick} jest już na liście.`);
    return;
  }
  showError('');
  nickInput.value = '';
  await saveSettings({ hiddenUsers: [...settings.hiddenUsers, nick] });
});

// NOSTR-OFF: linki do strony dodatku (wiadomości / blog / tożsamość)
// for (const link of document.querySelectorAll('a[data-app]')) {
//   link.addEventListener('click', (event) => {
//     event.preventDefault();
//     api.tabs.create({ url: appUrl(link.dataset.app) });
//     window.close();
//   });
// }

loadSettings().then(render);
onSettingsChanged(render);
