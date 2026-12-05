// Sekcja „Moje konto Filmweb”: stan zapisanych danych, odświeżanie i eksport.
import { ACCOUNT_KEY } from '../lib/account.js';
import { accountSummary, exportFileName, exportRows, toCsv, toJson } from '../lib/export.js';
import { api } from '../lib/settings.js';
import { loadTitles } from '../lib/titles.js';

const status = document.getElementById('account-status');
const progress = document.getElementById('account-progress');
const refresh = document.getElementById('account-refresh');
const exports = [document.getElementById('export-csv'), document.getElementById('export-json')];
const storage = {
  get: async (key) => (await api.storage.local.get(key))[key],
  set: (key, value) => api.storage.local.set({ [key]: value }),
};
let snapshot = null;
let busy = false;

function note(text) {
  progress.textContent = text || '';
  progress.hidden = !text;
}

function render() {
  const { ratings, wantToSee } = accountSummary(snapshot);
  status.textContent = snapshot
    ? `${snapshot.user}: ${ratings} ocen, ${wantToSee} na liście „chcę obejrzeć”. Dane z ${new Date(snapshot.savedAt).toLocaleString('pl-PL', { dateStyle: 'short', timeStyle: 'short' })}.`
    : 'Brak danych. Zaloguj się na filmweb.pl w otwartej karcie i kliknij „Odśwież”.';
  refresh.disabled = busy;
  for (const button of exports) button.disabled = busy || !snapshot || ratings + wantToSee === 0;
}

async function read() {
  const saved = await storage.get(ACCOUNT_KEY);
  snapshot = saved?.user ? saved : null;
  render();
}

async function run(task) {
  busy = true;
  render();
  try {
    await task();
  } catch {
    note('Coś poszło nie tak. Spróbuj ponownie.');
  } finally {
    busy = false;
    render();
  }
}

refresh.addEventListener('click', () =>
  run(async () => {
    // Dane pobiera karta z filmweb.pl — tylko ona ma sesję logowania.
    const tabs = await api.tabs.query({ url: '*://*.filmweb.pl/*' });
    if (!tabs.length) return note('Otwórz filmweb.pl w karcie i spróbuj ponownie.');
    note('Pobieram oceny i listy…');
    let reply = null;
    for (const tab of tabs) {
      reply = await api.tabs.sendMessage(tab.id, { type: 'fwe:account-refresh' }).catch(() => null);
      if (reply) break;
    }
    await read();
    if (!reply) return note('Odśwież kartę z filmweb.pl i spróbuj ponownie.');
    return note(reply.ok ? '' : 'Nie jesteś zalogowany na filmweb.pl.');
  }),
);

function download(name, type, text) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function exportAs(format) {
  const ids = ['ratings', 'wantToSee'].flatMap((list) => Object.values(snapshot[list]).flat().map((item) => item.id));
  const titles = await loadTitles(ids, {
    storage,
    fetchInfo: (id) =>
      fetch(`https://www.filmweb.pl/api/v1/title/${id}/info`, { credentials: 'omit' }).then((response) =>
        response.ok ? response.json() : null,
      ),
    onProgress: (done, total) => note(done < total ? `Pobieram tytuły: ${done} / ${total}. Nie zamykaj tej strony.` : ''),
  });
  const rows = exportRows(snapshot, titles);
  const missing = rows.filter((row) => !row.title).length;
  if (format === 'csv') download(exportFileName(snapshot.user, 'csv'), 'text/csv;charset=utf-8', toCsv(rows));
  else download(exportFileName(snapshot.user, 'json'), 'application/json', toJson(snapshot, rows));
  note(missing ? `Zapisano. Nie udało się pobrać ${missing} tytułów — są w pliku bez nazwy.` : `Zapisano ${rows.length} pozycji.`);
}

exports[0].addEventListener('click', () => run(() => exportAs('csv')));
exports[1].addEventListener('click', () => run(() => exportAs('json')));

api.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[ACCOUNT_KEY]) read();
});
read();
