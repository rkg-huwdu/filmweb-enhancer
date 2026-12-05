import { nickFromHref, nickKey, parseNick } from '../lib/users.js';

const ATTR = 'data-fwe-hidden-user';
// Znaczniki autorstwa nadawane przez serwis (awatar, nagłówek wpisu) oraz linki do profilu.
const AUTHOR_MARKS = '[data-nick], [data-owner], [data-user-name], [data-uname]';
const LINKS = 'a[href^="/user/"], a[href*="filmweb.pl/user/"]';
const MARKERS = `${AUTHOR_MARKS}, ${LINKS}`;
// Elementy, które na filmweb.pl reprezentują pojedynczy wpis jednego użytkownika.
const ENTRY_ITEMS = '.forumTopic, .forumPost, .opinionBox, .opinionCard, .flatReview, .reviewBox, .contributorBox';
const ITEMS = `${ENTRY_ITEMS}, article, li, tr`;
const WRAPPERS = '.crs__item, li, .recommendedReviewsSection__item';
const BOUNDARY =
  'body, main, section, header, footer, nav, .site, .page, .page__content, .page__section, .page__container, .page__group';
const OWN_CHROME = '#userHeader, #mainPageHeader, .pageHeader, .header';
const MAX_CLIMB = 4;

let hidden = new Set();

/** Nick właściciela oglądanego profilu albo null, gdy to nie jest strona profilu. */
function profileNick() {
  const page = document.querySelector('.userProfilePage');
  if (!page) return null;
  // /user/<nick> zawiera nick wprost; /users/<uuid> nie — wtedy bierzemy podpis awatara.
  return (
    nickFromHref(location.pathname) ||
    parseNick(page.querySelector('section[type="coverMainPerson"] img[alt]')?.alt)
  );
}

function markerNick(el) {
  return (
    el.getAttribute('data-nick') ||
    el.getAttribute('data-owner') ||
    el.getAttribute('data-user-name') ||
    el.getAttribute('data-uname') ||
    nickFromHref(el.getAttribute('href'))
  );
}

function mentionsOtherUser(root, key) {
  for (const el of root.querySelectorAll(MARKERS)) {
    const nick = markerNick(el);
    if (nick && nickKey(nick) !== key) return true;
  }
  return false;
}

const tooBig = (el) =>
  el.querySelectorAll('img[src*="/fpo/"]').length > 3 || el.textContent.length > 3000;

/** Najmniejszy element obejmujący cały wpis danego użytkownika (albo null). */
export function findContainer(marker, key) {
  // Link do profilu liczy się jako autorstwo tylko w znanych komponentach wpisów; w zwykłym
  // <li>/<tr>/<article> to raczej wzmianka w cudzej treści.
  const author = marker.matches(AUTHOR_MARKS);
  let item = marker.closest(author ? ITEMS : ENTRY_ITEMS);
  if (item && (item.matches(BOUNDARY) || mentionsOtherUser(item, key))) item = null;

  if (!item) {
    // Link do profilu w treści cudzego wpisu to wzmianka, nie autorstwo — nie ukrywamy nic.
    if (!author) return null;
    // Nieznany komponent: wspinamy się kilka poziomów, dopóki rodzic należy tylko do tego użytkownika.
    let cur = marker;
    for (
      let steps = 0;
      steps < MAX_CLIMB &&
      cur.parentElement &&
      !cur.parentElement.matches(BOUNDARY) &&
      !mentionsOtherUser(cur.parentElement, key) &&
      !tooBig(cur.parentElement);
      steps += 1
    ) {
      cur = cur.parentElement;
    }
    // Bez rodzeństwa nie wiemy, czy to pozycja listy — wtedy niczego nie ukrywamy.
    if (cur === marker || !cur.parentElement || cur.parentElement.children.length < 2) return null;
    return cur;
  }

  while (item.parentElement?.matches(WRAPPERS) && item.parentElement.children.length === 1) {
    item = item.parentElement;
  }
  return item;
}

export function scanHiddenUsers(root = document) {
  if (!hidden.size) return;
  // Na profilu ukrytej osoby (także pod adresem /users/<uuid>) niczego nie chowamy.
  const owner = nickFromHref(location.pathname) || profileNick();
  const ownerKey = owner ? nickKey(owner) : null;
  for (const marker of root.querySelectorAll(MARKERS)) {
    const nick = markerNick(marker);
    if (!nick) continue;
    const key = nickKey(nick);
    if (!hidden.has(key) || key === ownerKey) continue;
    if (marker.closest(`[${ATTR}]`) || marker.closest(OWN_CHROME)) continue;
    findContainer(marker, key)?.setAttribute(ATTR, key);
  }
}

export function setHiddenUsers(nicks) {
  hidden = new Set(nicks.map(nickKey));
  for (const el of document.querySelectorAll(`[${ATTR}]`)) el.removeAttribute(ATTR);
  scanHiddenUsers();
}
