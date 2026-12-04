// Na profilu użytkownika dodaje przyciski „Wiadomość” i „Blog” (nostr).
import { api } from '../lib/settings.js';
import { nickFromHref, parseNick } from '../lib/users.js';

const BOX_ID = 'fwe-profile-actions';
let enabled = false;

/** Nick właściciela oglądanego profilu albo null, gdy to nie jest strona profilu. */
export function profileNick() {
  const page = document.querySelector('.userProfilePage');
  if (!page) return null;
  // /user/<nick> zawiera nick wprost; /users/<uuid> nie — wtedy bierzemy podpis awatara.
  return (
    nickFromHref(location.pathname) ||
    parseNick(page.querySelector('section[type="coverMainPerson"] img[alt]')?.alt)
  );
}

function button(label, section, nick) {
  const el = document.createElement('button');
  el.type = 'button';
  el.textContent = label;
  el.addEventListener('click', (event) => {
    // Tylko prawdziwe kliknięcia użytkownika — skrypt strony nie może otwierać kart za niego.
    if (event.isTrusted) api.runtime.sendMessage({ type: 'fwe:open-app', section, nick });
  });
  return el;
}

export function scanProfileButtons() {
  const existing = document.getElementById(BOX_ID);
  const nick = enabled ? profileNick() : null;
  const heading = nick && document.querySelector('.userProfilePage h1');
  if (!heading) {
    existing?.remove();
    return;
  }
  if (existing?.dataset.fweNick === nick && existing.isConnected) return;
  existing?.remove();

  const box = document.createElement('div');
  box.id = BOX_ID;
  box.dataset.fweNick = nick;
  box.append(button('✉ Wiadomość', 'wiadomosci', nick), button('✎ Blog', 'blog', nick));
  heading.parentElement.append(box);
}

export function setProfileButtonsEnabled(value) {
  enabled = value;
  scanProfileButtons();
}
