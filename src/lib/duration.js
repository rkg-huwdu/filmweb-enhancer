/** Plakaty leżą pod fwcdn.pl/fpo/<aa>/<bb>/<id tytułu>/<plik>. */
export function filmIdFromPosterUrl(url) {
  const match = /\/fpo\/\d+\/\d+\/(\d+)\//.exec(String(url ?? ''));
  return match ? Number(match[1]) : null;
}

/** Zapis jak na filmweb.pl: "2h 22m". */
export function formatMinutes(minutes) {
  const total = Math.round(Number(minutes));
  if (!Number.isFinite(total) || total <= 0) return null;
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

/** Pełny zapis do podpowiedzi: "2 godz. 22 min". */
export function describeMinutes(minutes) {
  const short = formatMinutes(minutes);
  return short && short.replace('h', ' godz.').replace('m', ' min');
}

/**
 * Tekst plakietki. Dla seriali i programów API zwraca średni czas odcinka,
 * więc dopisujemy "/ odc.".
 */
export function badgeLabel(info) {
  const text = formatMinutes(info?.duration);
  if (!text) return null;
  const long = describeMinutes(info.duration);
  const episodic = info.entityName && info.entityName !== 'film';
  return episodic
    ? { text: `${text} / odc.`, title: `Średni czas trwania odcinka: ${long}` }
    : { text, title: `Czas trwania: ${long}` };
}
