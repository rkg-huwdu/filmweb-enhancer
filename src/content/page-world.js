// Działa w kontekście strony (world: MAIN), przed skryptami filmweb.pl.
//
// Serwis sam decyduje, czy ładować reklamy: moduł CSA ("can see ads") kończy się
// wartością false m.in. wtedy, gdy window.IRI_DA === true, a starszy kod czeka na
// obietnicę window.IRI.csa. Blokujemy obie wartości, żeby strona nie mogła ich nadpisać.
(() => {
  let flags = {};
  try {
    flags = JSON.parse(localStorage.getItem('fwe:flags') || '{}');
  } catch {
    /* brak localStorage — zostają ustawienia domyślne (blokowanie włączone) */
  }
  if (flags.blockAds === false) return;

  const noAds = Promise.resolve(false);
  const lock = (iri) =>
    Object.defineProperty(iri, 'csa', {
      get: () => noAds,
      set() {}, // strona robi `IRI.csa = …`; cichy setter zamiast wyjątku
      enumerable: true,
      configurable: false,
    });

  try {
    Object.defineProperty(window, 'IRI_DA', { value: true, writable: false, configurable: false });
  } catch {
    /* już zdefiniowane i zablokowane */
  }

  try {
    let iri = lock(window.IRI && typeof window.IRI === 'object' ? window.IRI : {});
    Object.defineProperty(window, 'IRI', {
      get: () => iri,
      set(next) {
        if (!next || typeof next !== 'object' || next === iri) return;
        try {
          iri = lock(next);
        } catch {
          /* obiekt z własnym, zablokowanym csa — zostajemy przy poprzednim */
        }
      },
      enumerable: true,
      configurable: false,
    });
  } catch {
    /* IRI zablokowane przez kogoś innego — zostają CSS i reguły sieciowe */
  }
})();
