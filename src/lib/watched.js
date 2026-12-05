// Oznaczanie tytułów już ocenionych przez użytkownika.

/** Tekst plakietki: „✓ 8” dla oceny, samo „✓” gdy ocena nie jest znana. */
export const watchedBadge = (rate) => (Number.isInteger(rate) && rate >= 1 && rate <= 10 ? `✓ ${rate}` : '✓');

/** Na własnych listach ocen i profilach oznaczanie nie ma sensu (ukryłoby całą stronę). */
export const watchedPageSkipped = (pathname) => /^\/(user|users|my)(\/|$)/.test(String(pathname || ''));
