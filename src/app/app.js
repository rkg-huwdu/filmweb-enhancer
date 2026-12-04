import { SimplePool } from 'nostr-tools/pool';
import { renderDom } from '../lib/markdown.js';
import { parseNick } from '../lib/users.js';
import {
  buildArticle,
  buildArticleDeletion,
  buildClaim,
  buildDmRelayList,
  createSecretKey,
  descriptionProves,
  fetchArticles,
  normalizeRelays,
  npubOf,
  nsecOf,
  parsePubkey,
  publicKeyOf,
  publish,
  secretKeyFromNsec,
  sendMessage,
  subscribeMessages,
} from '../nostr/core.js';
import {
  fetchFilmwebProfile,
  fetchFilmwebProfileById,
  identifyPubkey,
  loadNostr,
  reassessContact,
  resolveWho,
  saveNostr,
  updateNostr,
} from '../nostr/store.js';

const view = document.getElementById('view');
const pool = new SimplePool();

let nostr; // zapisany stan: nsec, nick, relays, contacts
let secretKey = null;
let pubkey = null;
let stopInbox = null;
let onInboxChange = null; // ustawiane przez widok wiadomości
const threads = new Map(); // klucz rozmówcy -> wiadomości rosnąco po czasie
const identified = new Set();
const MAX_IDENTIFIED = 30;

// --- Pomocnicze ------------------------------------------------------------

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key in el && key !== 'list') el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
  return el;
}

const shortKey = (pk) => {
  const npub = npubOf(pk);
  return `${npub.slice(0, 10)}…${npub.slice(-6)}`;
};
const formatTime = (seconds) =>
  new Date(seconds * 1000).toLocaleString('pl-PL', { dateStyle: 'medium', timeStyle: 'short' });
const formatDate = (seconds) => new Date(seconds * 1000).toLocaleDateString('pl-PL', { dateStyle: 'long' });
const go = (...parts) => {
  location.hash = `#/${parts.map(encodeURIComponent).join('/')}`;
};
const ctx = () => ({ pool, relays: nostr.relays, contacts: nostr.contacts });

function nameOf(pk) {
  if (pk === pubkey) return nostr.nick || 'Ja';
  return nostr.contacts[pk]?.nick || shortKey(pk);
}

function trustBadge(pk) {
  const contact = nostr.contacts[pk];
  if (contact?.impostor && !contact.verified) {
    return h('span', { class: 'badge bad', title: 'Profil tego konta wskazuje inny klucz' }, '⚠ możliwe podszycie');
  }
  if (contact?.verified) {
    return h('span', { class: 'badge ok', title: 'Ten klucz jest wpisany w opisie profilu na Filmwebie' }, '✓ potwierdzony');
  }
  if (contact?.nick) {
    return h('span', { class: 'badge warn', title: 'Nick zadeklarowany przez klucz, bez dowodu w profilu' }, 'niepotwierdzony');
  }
  return h('span', { class: 'badge warn' }, 'tylko klucz');
}

async function rememberContact(pk, info) {
  if (!info || pk === pubkey) return;
  nostr = await updateNostr((state) => {
    const current = state.contacts[pk] || {};
    const verified = Boolean(info.verified);
    const impostor = !verified && Boolean(info.impostor);
    const next = { nick: info.nick ?? current.nick, fwId: info.fwId ?? current.fwId, verified, impostor };
    // Zaufanie nadaje tylko użytkownik. Znika, gdy profil zacznie wskazywać inny klucz —
    // chyba że użytkownik świadomie zaufał mimo ostrzeżenia o podszyciu (overridden).
    const overridden = Boolean(info.overridden || current.overridden);
    if (info.trusted || (current.trusted && (!impostor || overridden))) next.trusted = true;
    if (overridden && next.trusted) next.overridden = true;
    return { ...state, contacts: { ...state.contacts, [pk]: next } };
  });
}

const reassessed = new Map(); // klucz -> czas ostatniego sprawdzenia profilu
async function refreshTrust(pk) {
  if (!nostr.contacts[pk]?.fwId || Date.now() - (reassessed.get(pk) || 0) < 5 * 60 * 1000) return false;
  reassessed.set(pk, Date.now());
  const info = await reassessContact(pk, nostr.contacts).catch(() => null);
  if (!info) return false;
  await rememberContact(pk, info);
  return true;
}

/** Uruchamia akcję przycisku/formularza z blokadą i komunikatem o błędzie. */
function guarded(statusEl, action) {
  return async (event) => {
    event?.preventDefault();
    const trigger = event?.submitter || event?.currentTarget;
    if (trigger) trigger.disabled = true;
    statusEl.replaceChildren();
    try {
      await action(event);
    } catch (error) {
      statusEl.replaceChildren(h('div', { class: 'notice error' }, error.message || String(error)));
    } finally {
      if (trigger) trigger.disabled = false;
    }
  };
}

// --- Tożsamość i skrzynka ---------------------------------------------------

function addMessage(message) {
  const list = threads.get(message.peer) || [];
  if (list.some((other) => other.id === message.id)) return;
  list.push(message);
  list.sort((a, b) => a.createdAt - b.createdAt);
  threads.set(message.peer, list);
  onInboxChange?.(message.peer);

  // Limit chroni przed zalewem wiadomości z jednorazowych kluczy (każda to zapytania do sieci).
  if (!nostr.contacts[message.peer] && !identified.has(message.peer) && identified.size < MAX_IDENTIFIED) {
    identified.add(message.peer);
    identifyPubkey(message.peer, ctx())
      .then((info) => rememberContact(message.peer, info))
      .then(() => onInboxChange?.(message.peer))
      .catch(() => {});
  }
}

function useIdentity() {
  stopInbox?.();
  stopInbox = null;
  threads.clear();
  secretKey = nostr.nsec ? secretKeyFromNsec(nostr.nsec) : null;
  pubkey = secretKey ? publicKeyOf(secretKey) : null;
  if (secretKey) stopInbox = subscribeMessages(pool, nostr.relays, secretKey, addMessage);
  document.getElementById('whoami').textContent = pubkey ? nostr.nick || shortKey(pubkey) : 'brak tożsamości';
}

const announceRelays = () =>
  publish(pool, nostr.relays, buildDmRelayList(secretKey, nostr.relays), secretKey).catch(() => {});

function needIdentity(what) {
  return h(
    'div',
    { class: 'card' },
    h('h1', {}, what),
    h('p', {}, 'Najpierw utwórz swoją tożsamość nostr — to para kluczy, którą podpisujesz wpisy i szyfrujesz wiadomości.'),
    h('a', { class: 'button', href: '#/tozsamosc' }, 'Utwórz tożsamość'),
  );
}

// --- Widok: tożsamość -------------------------------------------------------

function viewIdentity() {
  const status = h('div');

  if (!secretKey) {
    const nsecInput = h('input', { type: 'password', placeholder: 'nsec1…', autocomplete: 'off' });
    return [
      h('h1', {}, 'Tożsamość'),
      h(
        'div',
        { class: 'card' },
        h('h2', {}, 'Nowa tożsamość'),
        h('p', {}, 'Wygenerujemy parę kluczy nostr. Klucz prywatny zostaje wyłącznie w tej przeglądarce.'),
        h('button', {
          onclick: guarded(status, async () => {
            nostr = await saveNostr({ nsec: nsecOf(createSecretKey()) });
            useIdentity();
            announceRelays();
            render();
          }),
        }, 'Utwórz tożsamość'),
      ),
      h(
        'form',
        {
          class: 'card',
          onsubmit: guarded(status, async () => {
            const imported = secretKeyFromNsec(nsecInput.value);
            nostr = await saveNostr({ nsec: nsecOf(imported) });
            useIdentity();
            announceRelays();
            render();
          }),
        },
        h('h2', {}, 'Mam już klucz nostr'),
        h('label', { for: 'nsec' }, 'Klucz prywatny (nsec)'),
        h('div', { class: 'row' }, h('div', { class: 'grow' }, Object.assign(nsecInput, { id: 'nsec' })), h('button', { class: 'secondary' }, 'Importuj')),
      ),
      status,
    ];
  }

  const npub = npubOf(pubkey);
  const proof = h('div');
  const nickInput = h('input', { type: 'text', id: 'nick', value: nostr.nick, placeholder: 'Twój nick na Filmwebie', autocomplete: 'off' });
  const relaysInput = h('textarea', { id: 'relays', rows: 4, value: nostr.relays.join('\n'), spellcheck: false });
  const secretBox = h('div');

  async function checkProof() {
    if (!nostr.nick) {
      proof.replaceChildren(h('p', { class: 'muted' }, 'Podaj nick, żeby inni mogli znaleźć Cię po nazwie z Filmwebu.'));
      return;
    }
    proof.replaceChildren(h('p', { class: 'muted' }, 'Sprawdzam profil na Filmwebie…'));
    // Po ID, żeby powiązanie przetrwało zmianę nicku; nick tylko odświeżamy.
    const profile = await (nostr.fwId ? fetchFilmwebProfileById(nostr.fwId) : fetchFilmwebProfile(nostr.nick)).catch(() => null);
    if (profile && (profile.name !== nostr.nick || profile.id !== nostr.fwId)) {
      nostr = await saveNostr({ nick: profile.name, fwId: profile.id });
      nickInput.value = profile.name;
      document.getElementById('whoami').textContent = profile.name;
    }
    if (!profile) {
      proof.replaceChildren(h('div', { class: 'notice error' }, `Nie znaleziono użytkownika „${nostr.nick}” na Filmwebie.`));
    } else if (descriptionProves(profile.description, pubkey)) {
      proof.replaceChildren(h('p', {}, h('span', { class: 'badge ok' }, '✓ potwierdzone'), ` Twój klucz jest w opisie profilu — rozmówcy widzą, że to naprawdę Ty. Powiązanie dotyczy konta o ID ${profile.id}, więc przetrwa zmianę nicku.`));
    } else {
      proof.replaceChildren(
        h(
          'div',
          { class: 'notice' },
          h('strong', {}, 'Jeszcze niepotwierdzone. '),
          'Wklej swój klucz publiczny (npub powyżej) do opisu profilu na Filmwebie. Bez tego inni zobaczą ostrzeżenie, że nick może być podszyciem.',
          h('div', { class: 'row', style: 'margin-top:8px' },
            h('a', { class: 'button secondary', href: `https://www.filmweb.pl/user/${encodeURIComponent(profile.name)}`, target: '_blank', rel: 'noopener' }, 'Otwórz mój profil'),
            h('button', { class: 'secondary', onclick: () => checkProof() }, 'Sprawdź ponownie'),
          ),
        ),
      );
    }
  }
  checkProof();

  return [
    h('h1', {}, 'Tożsamość'),
    h(
      'div',
      { class: 'card' },
      h('h2', {}, 'Twój klucz publiczny'),
      h('p', { class: 'mono' }, npub),
      h('button', { class: 'secondary', onclick: (event) => navigator.clipboard.writeText(npub).then(() => { event.target.textContent = 'Skopiowano'; }) }, 'Kopiuj npub'),
    ),
    h(
      'form',
      {
        class: 'card',
        onsubmit: guarded(status, async () => {
          const nick = parseNick(nickInput.value);
          if (!nick) throw new Error('Podaj poprawny nick z Filmwebu.');
          const profile = await fetchFilmwebProfile(nick);
          if (!profile) throw new Error(`Na Filmwebie nie ma użytkownika „${nick}”.`);
          const previous = nostr.fwId;
          nostr = await saveNostr({ nick: profile.name, fwId: profile.id });
          if (previous && previous !== profile.id) {
            await publish(pool, nostr.relays, buildClaim(secretKey, { id: previous, revoked: true }), secretKey).catch(() => {});
          }
          await publish(pool, nostr.relays, buildClaim(secretKey, { id: profile.id, nick: profile.name }), secretKey);
          useIdentity();
          render();
        }),
      },
      h('h2', {}, 'Konto na Filmwebie'),
      h('label', { for: 'nick' }, 'Nick'),
      h('div', { class: 'row' }, h('div', { class: 'grow' }, nickInput), h('button', {}, 'Powiąż i opublikuj')),
      proof,
      nostr.fwId &&
        h('div', { class: 'row', style: 'margin-top:10px' },
          h('button', { type: 'button', class: 'danger', onclick: guarded(status, async () => {
            if (!confirm('Odwołać powiązanie tego klucza z kontem Filmweb? Dotyczy wszystkich urządzeń — nikt nie znajdzie Cię już po nicku.')) return;
            await publish(pool, nostr.relays, buildClaim(secretKey, { id: nostr.fwId, revoked: true }), secretKey);
            nostr = await saveNostr({ nick: '', fwId: null });
            useIdentity();
            render();
          }) }, 'Odwołaj powiązanie konta'),
        ),
    ),
    h(
      'form',
      {
        class: 'card',
        onsubmit: guarded(status, async () => {
          const relays = normalizeRelays(relaysInput.value.split(/\s+/));
          if (!relays.length) throw new Error('Podaj co najmniej jeden adres wss://');
          nostr = await saveNostr({ relays });
          useIdentity();
          await announceRelays();
          render();
        }),
      },
      h('h2', {}, 'Przekaźniki'),
      h('p', { class: 'muted small' }, 'Serwery nostr, przez które idą wpisy i zaszyfrowane wiadomości. Jeden adres w wierszu.'),
      relaysInput,
      h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { class: 'secondary' }, 'Zapisz przekaźniki')),
    ),
    h(
      'div',
      { class: 'card' },
      h('h2', {}, 'Klucz prywatny'),
      h('p', { class: 'muted small' }, 'Kto zna ten klucz, może czytać Twoje wiadomości i publikować w Twoim imieniu. Zapisz go w bezpiecznym miejscu — bez niego nie odzyskasz tożsamości.'),
      secretBox,
      h('div', { class: 'row' },
        h('button', { class: 'secondary', onclick: (event) => {
          const shown = secretBox.childElementCount > 0;
          secretBox.replaceChildren(...(shown ? [] : [h('p', { class: 'mono' }, nostr.nsec)]));
          event.target.textContent = shown ? 'Pokaż nsec' : 'Ukryj nsec';
        } }, 'Pokaż nsec'),
        h('button', { class: 'danger', onclick: guarded(status, async () => {
          if (!confirm('Usunąć tożsamość i kontakty z tej przeglądarki? Bez zapisanego nsec nie da się jej odzyskać. Powiązanie z kontem Filmweb pozostaje — działa dalej na innych urządzeniach z tym kluczem.')) return;
          nostr = await saveNostr({ nsec: null, nick: '', fwId: null, contacts: {} });
          useIdentity();
          render();
        }) }, 'Usuń tożsamość z przeglądarki'),
      ),
    ),
    status,
  ];
}

// --- Widok: wiadomości ------------------------------------------------------

function viewMessages(peerArg) {
  if (!secretKey) return needIdentity('Wiadomości');

  const status = h('div');
  const peer = /^[0-9a-f]{64}$/.test(peerArg || '') ? peerArg : null;

  if (peerArg && !peer) {
    // Nick albo npub z adresu: ustalamy klucz i przechodzimy do rozmowy.
    resolveWho(peerArg, ctx())
      .then(async (found) => {
        await rememberContact(found.pubkey, found);
        location.replace(`#/wiadomosci/${found.pubkey}`);
      })
      .catch((error) => {
        status.replaceChildren(h('div', { class: 'notice error' }, error.message));
      });
  }

  const whoInput = h('input', { type: 'text', placeholder: 'Nick z Filmwebu lub npub', 'aria-label': 'Nowa rozmowa', autocomplete: 'off' });
  const threadList = h('ul', { class: 'threads' });
  const messageList = h('div', { class: 'messages' });
  const head = h('div', { class: 'thread-head' });
  const textInput = h('input', { type: 'text', placeholder: 'Napisz wiadomość…', 'aria-label': 'Treść wiadomości', autocomplete: 'off' });
  const sendButton = h('button', {}, 'Wyślij');

  function drawThreads() {
    const peers = [...threads.keys()];
    if (peer && !peers.includes(peer)) peers.push(peer);
    const lastOf = (pk) => threads.get(pk)?.at(-1);
    peers.sort((a, b) => (lastOf(b)?.createdAt || Infinity) - (lastOf(a)?.createdAt || Infinity));
    threadList.replaceChildren(
      ...peers.map((pk) =>
        h('li', {},
          h('a', { href: `#/wiadomosci/${pk}`, 'aria-current': pk === peer ? 'true' : undefined },
            h('div', { class: 'row' }, h('strong', {}, nameOf(pk)), nostr.contacts[pk]?.nick ? trustBadge(pk) : null),
            h('div', { class: 'preview' }, lastOf(pk) ? `${lastOf(pk).mine ? 'Ty: ' : ''}${lastOf(pk).text}` : 'Nowa rozmowa'),
          ),
        ),
      ),
    );
    if (!peers.length) threadList.append(h('li', { class: 'empty' }, 'Brak rozmów. Zacznij od wpisania nicku powyżej.'));
  }

  function drawThread() {
    if (!peer) return;
    const list = threads.get(peer) || [];
    const contact = nostr.contacts[peer];
    // Pisanie do klucza, który podaje się za konto bez dowodu w profilu, wymaga świadomej
    // zgody — także wtedy, gdy to on napisał pierwszy.
    const mustConfirm = contact?.nick && !contact.verified && !contact.trusted;
    head.replaceChildren(
      h('div', { class: 'row' }, h('strong', {}, nameOf(peer)), trustBadge(peer)),
      h('div', { class: 'mono muted' }, npubOf(peer)),
      mustConfirm ? 
        h('div', { class: 'notice' },
          contact.impostor
            ? `Ten klucz podaje się za konto „${contact.nick}”, ale profil tego konta wskazuje inny klucz. To najpewniej podszycie — wiadomość może trafić do kogoś, kto się podszywa.`
            : `Ten klucz deklaruje konto „${contact.nick}”, ale nie ma go w opisie profilu na Filmwebie. Wiadomość może trafić do kogoś, kto się podszywa.`,
          h('div', { style: 'margin-top:8px' },
            h('button', { class: contact.impostor ? 'danger' : 'secondary', onclick: async () => {
              if (contact.impostor && !confirm('Profil tego konta wskazuje inny klucz. Na pewno chcesz pisać do tego klucza?')) return;
              await rememberContact(peer, { ...contact, trusted: true, overridden: contact.impostor });
              drawThread();
            } }, contact.impostor ? 'Mimo to pisz do tego klucza' : 'Ufam temu kluczowi'),
          ),
        )
        : '',
    );
    textInput.disabled = sendButton.disabled = Boolean(mustConfirm);
    const atBottom = messageList.scrollHeight - messageList.scrollTop - messageList.clientHeight < 60;
    messageList.replaceChildren(
      ...list.map((m) => h('div', { class: `bubble${m.mine ? ' mine' : ''}` }, m.text, h('time', {}, formatTime(m.createdAt)))),
    );
    if (!list.length) messageList.append(h('div', { class: 'empty' }, 'To początek rozmowy. Wiadomości są szyfrowane — przeczytacie je tylko Wy dwoje.'));
    if (atBottom) messageList.scrollTop = messageList.scrollHeight;
  }

  onInboxChange = (changed) => {
    drawThreads();
    if (changed === peer) drawThread();
  };
  drawThreads();
  drawThread();
  if (peer) {
    refreshTrust(peer).then((changed) => {
      if (changed) onInboxChange?.(peer);
    });
  }

  return [
    h('h1', {}, 'Wiadomości'),
    h('div', { class: 'chat' },
      h('aside', { class: 'card' },
        h('form', { onsubmit: guarded(status, async () => {
          const found = await resolveWho(whoInput.value, ctx());
          if (found.pubkey === pubkey) throw new Error('To Twój własny klucz.');
          await rememberContact(found.pubkey, found);
          go('wiadomosci', found.pubkey);
        }) }, h('div', { class: 'grow' }, whoInput), h('button', { title: 'Rozpocznij rozmowę' }, '+')),
        threadList,
      ),
      peer
        ? h('section', { class: 'card' },
            head,
            messageList,
            h('form', { onsubmit: guarded(status, async () => {
              const text = textInput.value;
              if (!text.trim()) return;
              addMessage(await sendMessage(pool, { secretKey, recipient: peer, text, relays: nostr.relays }));
              textInput.value = '';
              messageList.scrollTop = messageList.scrollHeight;
              textInput.focus();
            }) }, h('div', { class: 'grow' }, textInput), sendButton),
          )
        : h('section', { class: 'card' }, h('div', { class: 'empty' }, peerArg ? 'Szukam rozmówcy…' : 'Wybierz rozmowę albo zacznij nową.')),
    ),
    status,
  ];
}

// --- Widok: blog ------------------------------------------------------------

async function resolveAuthor(who) {
  if (!who) return pubkey ? { pubkey, nick: nostr.nick, own: true } : null;
  const direct = /^[0-9a-f]{64}$/.test(who) ? who : null;
  const found = direct ? { pubkey: direct, ...(nostr.contacts[direct] || {}) } : await resolveWho(who, ctx());
  if (!direct) await rememberContact(found.pubkey, found);
  return { ...found, own: found.pubkey === pubkey };
}

function viewBlog(who, slug) {
  const status = h('div');
  const body = h('div', {}, h('p', { class: 'muted' }, 'Wczytuję…'));
  const whoInput = h('input', { type: 'text', placeholder: 'Nick z Filmwebu lub npub', 'aria-label': 'Czyj blog otworzyć', autocomplete: 'off' });
  const search = h('form', { class: 'card row', onsubmit: (event) => { event.preventDefault(); if (whoInput.value.trim()) go('blog', whoInput.value.trim()); } },
    h('div', { class: 'grow' }, whoInput), h('button', { class: 'secondary' }, 'Otwórz blog'));

  (async () => {
    const author = await resolveAuthor(who);
    if (!author) {
      body.replaceChildren(h('div', { class: 'card' }, h('p', {}, 'Wpisz powyżej nick, aby przeczytać czyjś blog, albo utwórz tożsamość, żeby prowadzić własny.'), h('a', { class: 'button', href: '#/tozsamosc' }, 'Utwórz tożsamość')));
      return;
    }
    const authorKey = author.pubkey;
    const articles = await fetchArticles(pool, nostr.relays, authorKey);
    const title = author.own ? 'Mój blog' : `Blog: ${author.nick || shortKey(authorKey)}`;
    const byline = h('p', { class: 'muted small' }, author.own ? null : trustBadge(authorKey), ' ', h('span', { class: 'mono' }, npubOf(authorKey)));

    if (slug !== undefined) {
      const article = articles.find((item) => item.slug === slug);
      if (!article) throw new Error('Nie znaleziono takiego wpisu.');
      const content = h('article');
      content.append(renderDom(article.content));
      body.replaceChildren(
        h('p', {}, h('a', { href: `#/blog/${encodeURIComponent(who || authorKey)}` }, `← ${title}`)),
        h('div', { class: 'card' },
          h('h1', {}, article.title),
          h('p', { class: 'muted small' }, `${author.own ? nostr.nick || 'Ja' : author.nick || shortKey(authorKey)} · ${formatDate(article.publishedAt)}`, article.updatedAt - article.publishedAt > 60 ? ` · zmieniono ${formatDate(article.updatedAt)}` : ''),
          content,
          author.own &&
            h('div', { class: 'row', style: 'margin-top:16px' },
              h('a', { class: 'button secondary', href: `#/pisz/${encodeURIComponent(article.slug)}` }, 'Edytuj'),
              h('button', { class: 'danger', onclick: guarded(status, async () => {
                if (!confirm(`Usunąć wpis „${article.title}”?`)) return;
                await publish(pool, nostr.relays, buildArticleDeletion(secretKey, article), secretKey);
                go('blog');
              }) }, 'Usuń'),
            ),
        ),
      );
      return;
    }

    body.replaceChildren(
      h('div', { class: 'row' }, h('h1', { class: 'grow' }, title), author.own && h('a', { class: 'button', href: '#/pisz' }, 'Nowy wpis')),
      byline,
      h('div', { class: 'card' },
        articles.length
          ? h('ul', { class: 'posts' }, articles.map((item) =>
              h('li', {},
                h('a', { class: 'title', href: `#/blog/${encodeURIComponent(who || authorKey)}/${encodeURIComponent(item.slug)}` }, item.title),
                h('div', { class: 'muted small' }, formatDate(item.publishedAt)),
                item.summary && h('p', {}, item.summary),
              )))
          : h('p', { class: 'muted' }, author.own ? 'Nie masz jeszcze wpisów.' : 'Ten użytkownik nie opublikował jeszcze wpisów.'),
      ),
    );
  })().catch((error) => body.replaceChildren(h('div', { class: 'notice error' }, error.message)));

  return [slug === undefined && search, body, status];
}

function viewEditor(slug) {
  if (!secretKey) return needIdentity('Nowy wpis');
  const status = h('div');
  const titleInput = h('input', { type: 'text', id: 'title', maxLength: 200 });
  const summaryInput = h('input', { type: 'text', id: 'summary', maxLength: 300 });
  const contentInput = h('textarea', { id: 'content', placeholder: 'Treść w Markdownie: # nagłówek, **pogrubienie**, *kursywa*, [link](https://…), - lista' });
  const preview = h('article', { class: 'card' });
  let existing = null;
  const refresh = () => preview.replaceChildren(renderDom(contentInput.value));
  contentInput.addEventListener('input', refresh);

  if (slug) {
    fetchArticles(pool, nostr.relays, pubkey)
      .then((articles) => {
        existing = articles.find((item) => item.slug === slug) || null;
        if (!existing) throw new Error('Nie znaleziono wpisu do edycji.');
        titleInput.value = existing.title;
        summaryInput.value = existing.summary;
        contentInput.value = existing.content;
        refresh();
      })
      .catch((error) => status.replaceChildren(h('div', { class: 'notice error' }, error.message)));
  }

  return [
    h('h1', {}, slug ? 'Edycja wpisu' : 'Nowy wpis'),
    h('form', { onsubmit: guarded(status, async () => {
      const event = buildArticle(secretKey, {
        slug: existing?.slug,
        title: titleInput.value,
        summary: summaryInput.value,
        content: contentInput.value,
        publishedAt: existing?.publishedAt,
      });
      await publish(pool, nostr.relays, event, secretKey);
      go('blog', pubkey, event.tags.find((tag) => tag[0] === 'd')[1]);
    }) },
      h('div', { class: 'card' },
        h('label', { for: 'title' }, 'Tytuł'), titleInput,
        h('label', { for: 'summary' }, 'Zajawka (opcjonalnie)'), summaryInput,
      ),
      h('div', { class: 'editor' },
        h('div', {}, h('label', { for: 'content' }, 'Treść'), contentInput),
        h('div', {}, h('label', {}, 'Podgląd'), preview),
      ),
      h('p', { class: 'muted small' }, 'Wpisy bloga są publiczne i podpisane Twoim kluczem. Zaszyfrowane są tylko wiadomości prywatne.'),
      h('div', { class: 'row' }, h('button', {}, slug ? 'Zapisz zmiany' : 'Opublikuj'), h('a', { class: 'button secondary', href: '#/blog' }, 'Anuluj')),
    ),
    status,
  ];
}

// --- Router -----------------------------------------------------------------

function render() {
  onInboxChange = null;
  let parts;
  try {
    parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    parts = [];
  }
  const [section = 'wiadomosci', ...args] = parts;
  const routes = { wiadomosci: viewMessages, blog: viewBlog, pisz: viewEditor, tozsamosc: viewIdentity };
  const current = routes[section] ? section : 'wiadomosci';
  for (const link of document.querySelectorAll('nav a[data-nav]')) {
    const active = link.dataset.nav === (current === 'pisz' ? 'blog' : current);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  view.replaceChildren(...[routes[current](...args)].flat().filter(Boolean));
}

navigator.storage?.persist?.().catch(() => {}); // klucz nie może zniknąć przy czyszczeniu pamięci przeglądarki

loadNostr().then((stored) => {
  nostr = stored;
  useIdentity();
  window.addEventListener('hashchange', render);
  render();
});
