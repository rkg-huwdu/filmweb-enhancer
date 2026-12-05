// Szybkie akcje na filmweb.pl: ocena i „chcę obejrzeć” z karty po najechaniu oraz skróty klawiszowe.
import { indexSnapshot } from '../lib/account.js';
import { applyVote, applyWant, SHORTCUT_HELP, shortcutAction, titleFromPath, voteBody, wantBody, xsrfToken } from '../lib/actions.js';
import { getAccount, onAccountChanged, updateAccount } from './account.js';

let quick = false; // przyciski na karcie
let keys = false; // skróty klawiszowe
let snapshot = null;
let index = indexSnapshot(null);
let started = false;
let hovered = () => undefined;

function useSnapshot(next) {
  snapshot = next;
  index = indexSnapshot(next);
}

function start() {
  if (started) return;
  started = true;
  onAccountChanged(useSnapshot);
  getAccount().then(useSnapshot);
}

let toastEl = null;
let toastTimer = null;
function toast(lines) {
  toastEl?.remove();
  toastEl = document.createElement('div');
  toastEl.id = 'fwe-toast';
  toastEl.setAttribute('role', 'status');
  for (const line of [].concat(lines)) toastEl.append(Object.assign(document.createElement('div'), { textContent: line }));
  document.documentElement.append(toastEl);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl?.remove(), 2600 + 900 * ([].concat(lines).length - 1));
}

async function post(path, body) {
  const headers = { 'Content-Type': 'application/json' };
  const token = xsrfToken(document.cookie);
  if (token) headers['X-XSRF-TOKEN'] = token;
  try {
    const response = await fetch(`${location.origin}/api/v1/${path}`, {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify(body),
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function save(change) {
  const next = await updateAccount(change);
  if (next) useSnapshot(next);
}

export async function rateTitle({ id, kind }, rate) {
  const body = voteBody(id, kind, rate);
  if (!body) return false;
  if (!snapshot) return toast('Zaloguj się na filmweb.pl, żeby oceniać.'), false;
  if (!(await post('vote', body))) return toast('Nie udało się zapisać oceny.'), false;
  await save((saved) => applyVote(saved, id, kind, rate));
  toast(`Oceniono na ${rate}`);
  return true;
}

export async function wantTitle({ id, kind }) {
  const body = wantBody(id, kind);
  if (!body) return false;
  if (!snapshot) return toast('Zaloguj się na filmweb.pl, żeby korzystać z listy.'), false;
  if (index.wanted.has(id)) return toast('Już jest na liście „chcę obejrzeć”.'), true;
  if (!(await post('want2see', body))) return toast('Nie udało się dodać do listy.'), false;
  await save((saved) => applyWant(saved, id, kind));
  toast('Dodano do „chcę obejrzeć”');
  return true;
}

/**
 * Wiersz przycisków do karty tytułu albo null (funkcja wyłączona lub brak logowania).
 * @param {{id: number, kind: string}} title
 */
export function actionRow(title) {
  if (!quick || !snapshot || !voteBody(title.id, title.kind, 1)) return null;
  const row = document.createElement('div');
  row.className = 'actions';
  const mine = index.rated.get(title.id) ?? null;
  const stars = document.createElement('div');
  stars.className = 'rate';
  stars.setAttribute('role', 'group');
  stars.setAttribute('aria-label', 'Twoja ocena');
  for (let rate = 1; rate <= 10; rate += 1) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = String(rate);
    button.title = `Oceń na ${rate}`;
    button.setAttribute('aria-pressed', String(mine === rate));
    button.addEventListener('click', async () => {
      if (!(await rateTitle(title, rate))) return;
      for (const other of stars.children) other.setAttribute('aria-pressed', String(other === button));
      want.hidden = true;
    });
    stars.append(button);
  }
  const want = document.createElement('button');
  want.type = 'button';
  want.className = 'want';
  const wanted = index.wanted.has(title.id);
  want.textContent = wanted ? '✓ Na liście „chcę obejrzeć”' : '+ Chcę obejrzeć';
  want.disabled = wanted;
  want.hidden = index.rated.has(title.id);
  want.addEventListener('click', async () => {
    if (!(await wantTitle(title))) return;
    want.textContent = '✓ Na liście „chcę obejrzeć”';
    want.disabled = true;
  });
  row.append(stars, want);
  return row;
}

/** Czy zdarzenie pochodzi z pola do pisania (także wewnątrz shadow DOM). */
const editing = (event) =>
  event.composedPath().some((node) => node instanceof Element && (node.isContentEditable || node.matches('input, textarea, select')));

function onKey(event) {
  // Przytrzymany klawisz i wpisywanie przez IME nie mogą wystawiać ocen.
  if (!keys || event.defaultPrevented || event.repeat || event.isComposing) return;
  const action = shortcutAction({ key: event.key, ctrlKey: event.ctrlKey, metaKey: event.metaKey, altKey: event.altKey, editing: editing(event) });
  if (!action) return;
  if (action.type === 'help') return toast(SHORTCUT_HELP.map(([key, text]) => `${key} — ${text}`));
  if (action.type === 'search') {
    const input = document.querySelector('#inputSearch, input[type="search"], input[placeholder^="Szukaj"]');
    if (!input) return undefined;
    event.preventDefault();
    return input.focus();
  }
  // Tytuł: ten z otwartej karty, a jeśli jej nie ma — ten, którego stronę oglądamy.
  // Otwarta karta o nieznanym rodzaju (null) blokuje skrót, żeby ocena nie trafiła w tytuł strony.
  const shown = hovered();
  if (shown === null) return undefined;
  const title = shown ?? titleFromPath(location.pathname);
  if (!title) return undefined;
  event.preventDefault();
  return action.type === 'rate' ? rateTitle(title, action.rate) : wantTitle(title);
}

/**
 * @param {object} settings ustawienia dodatku
 * @param {() => ({id: number, kind: string} | null | undefined)} hoveredTitle tytuł z otwartej karty
 */
export function setActions(settings, hoveredTitle) {
  hovered = hoveredTitle;
  quick = Boolean(settings.quickActions);
  const nextKeys = Boolean(settings.shortcuts);
  if (quick || nextKeys) start();
  if (nextKeys === keys) return;
  keys = nextKeys;
  // window + capture: przed obsługą klawiszy samej karty (która chowa ją po naciśnięciu).
  window[keys ? 'addEventListener' : 'removeEventListener']('keydown', onKey, true);
}
