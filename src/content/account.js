// Dane konta na filmweb.pl: pobierane z ciasteczkami sesji strony, trzymane w storage.local,
// skąd czyta je także strona ustawień dodatku. Nic nie jest pobierane, dopóki żadna funkcja o to nie poprosi.
import { ACCOUNT_KEY, createAccountStore } from '../lib/account.js';
import { api } from '../lib/settings.js';

const store = createAccountStore({
  async getJson(path) {
    const response = await fetch(`${location.origin}/api/v1/${path}`, { credentials: 'include' });
    if ([204, 401, 404].includes(response.status)) return null; // brak zasobu albo logowania
    if (!response.ok) throw new Error(`HTTP ${response.status}`); // błąd chwilowy — nie nadpisujemy danych
    return response.json();
  },
  storage: {
    get: async (key) => (await api.storage.local.get(key))[key],
    set: (key, value) => api.storage.local.set({ [key]: value }),
  },
});

/** Dane konta (świeże albo z pamięci podręcznej); null, gdy nikt nie jest zalogowany. */
export const getAccount = (options) => store.load(options).catch(() => null);

/** Zmienia zapisane dane konta funkcją (stare dane) => nowe; zwraca wynik albo null. */
export const updateAccount = (change) => store.update(change).catch(() => null);

/** Wywołuje callback po każdej zmianie zapisanych danych konta (także z innej karty). */
export function onAccountChanged(callback) {
  api.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[ACCOUNT_KEY]) callback(changes[ACCOUNT_KEY].newValue?.user ? changes[ACCOUNT_KEY].newValue : null);
  });
}

// Okienko dodatku prosi kartę z filmweb.pl o odświeżenie (samo nie ma sesji strony).
api.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'fwe:account-refresh' || sender.id !== api.runtime.id) return undefined;
  getAccount({ force: true }).then((snapshot) => sendResponse({ ok: Boolean(snapshot) }), () => sendResponse({ ok: false }));
  return true;
});
