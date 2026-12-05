# Filmweb Enhancer

Dodatek do Chrome, Firefoksa i Safari, który wzbogaca [filmweb.pl](https://www.filmweb.pl).

| Funkcja | Jak działa |
| --- | --- |
| **Bez reklam** | Ogranicza ładowanie reklam, ukrywa sloty reklamowe i blokuje serwery reklam regułami sieciowymi. |
| **Tryb ciemny** | Ciemne nadpisania kolorów wygenerowane z arkuszy serwisu + przeliczanie w locie stylów tworzonych w JS (panel ocen, profil). |
| **Czas trwania na plakatach** | Plakietka `2h 22m`; dla seriali i programów średni czas odcinka (`45m / odc.`). |
| **Karta filmu po najechaniu** | Tytuł, ocena, gatunek, twórcy, opis oraz gdzie obejrzeć w VOD (abonament / wypożyczenie / zakup z cenami), z licznikiem ofert. Dla gier bez sekcji VOD. |
| **Link do Hexa na karcie** | Automatycznie dopasowuje film lub serial po tytule, roku i rodzaju produkcji. Film otwiera do oglądania, a serial na stronie wyboru odcinka. Przy niepewnym dopasowaniu pokazuje „Szukaj w Hexa”. |
| **Moje serwisy VOD** | W okienku dodatku zaznaczasz swoje serwisy. Plakaty tytułów dostępnych w tych serwisach dostają ich logo, na karcie są one na górze i wyróżnione, a z opcją „tylko moje” pozostałe są jedynie zliczane. |
| **Ukrywanie użytkowników** | Wątki, opinie, recenzje i wpisy wskazanych nicków znikają ze strony. |
| **Blog i wiadomości prywatne (nostr)** | *Tymczasowo wyłączone* — kod jest w repozytorium, ale nie trafia do paczki (patrz niżej). |

Wszystko włącza się i wyłącza w okienku dodatku.

Link do Hexa jest częścią karty po najechaniu. Dopasowanie działa w tle i nie opóźnia wyświetlenia informacji z Filmwebu ani ofert VOD; nie obejmuje gier. Filtr „tylko moje serwisy” dotyczy ofert VOD i nie ukrywa linku do Hexa. Dopasowanie tytułu nie jest potwierdzeniem dostępności odtwarzania.

Przy otwarciu karty dodatek może wysłać tytuł do publicznego API metadanych `theemoviedb.hexa.su`, bez ciasteczek i danych logowania. Potrzebuje dostępu wyłącznie do tego dodatkowego hosta. Wyniki są tymczasowo buforowane w tle dodatku; błędy sieciowe można ponowić. Linki otwierają nową kartę, bez przekazywania adresu strony Filmwebu.

## Instalacja z kodu

```sh
git clone https://github.com/rkg-huwdu/filmweb-enhancer.git
cd filmweb-enhancer
npm install
npm run build        # → dist/chrome, dist/firefox, dist/safari
```

- **Chrome / Edge / Brave:** `chrome://extensions` → Tryb dewelopera → „Załaduj rozpakowane” → `dist/chrome`.
- **Firefox (128+):** `about:debugging#/runtime/this-firefox` → „Załaduj tymczasowy dodatek” → `dist/firefox/manifest.json`.
- **Safari (16.4+):** wymaga Xcode. `npm run safari` tworzy projekt w `safari/`; zbuduj go w Xcode i włącz rozszerzenie w ustawieniach Safari. Pełne blokowanie wymaga skryptów `world: "MAIN"` — w starszych Safari reklamy są tylko ukrywane i blokowane sieciowo.

## Obfuskacja skryptu strony

`src/content/page-world.js` jest wygenerowanym, obfuskowanym plikiem. Build kopiuje go bez dalszych przekształceń do każdej paczki. Zwykłe `npm ci && npm run build` nie wymaga prywatnego źródła ani jego ponownej obfuskacji.

Do edycji zachowaj czytelną wersję poza Git albo w ignorowanym katalogu `.private/`. Po zmianie źródła uruchom:

```sh
npm run obfuscate:ads -- /pełna/ścieżka/page-world.source.js
# Bez argumentu: czyta .private/page-world.source.js
npm test
npm run test:ads:build
npm run test:e2e:ads  # lokalny Chrome/Chromium, bez łączenia z Filmwebem
```

Wersja `javascript-obfuscator` jest przypięta, a seed stały, więc ten sam plik wejściowy daje ten sam wynik. Obfuskacja obejmuje nazwy, przepływ sterowania, dodatkowe martwe gałęzie i tablice tekstów kodowane RC4. Skrypt nie wymaga `eval`, map źródeł, zdalnego kodu ani zmian uprawnień dodatku. Testy wykonują rzeczywisty wygenerowany kod przy zablokowanym dynamicznym generowaniu kodu.

Obfuskacja utrudnia analizę, lecz nie zapewnia tajności: przeglądarka musi wykonać kod, wcześniejsze wersje pozostają w historii Git, a CSS, reguły sieciowe i testy opisujące zachowanie są jawne. Czytelnego źródła nie należy dodawać do publicznego repozytorium.

Ten wariant jest przeznaczony do instalacji ręcznej opisanej powyżej. [Chrome Web Store](https://developer.chrome.com/docs/webstore/program-policies/code-readability) i [Mozilla Add-ons](https://extensionworkshop.com/documentation/publish/add-on-policies/) zabraniają obfuskowanego kodu; wydanie zgłaszane do tych katalogów wymaga czytelnej implementacji zamiast tego pliku. Zasady Mozilli obejmują także podpisywane dodatki rozpowszechniane poza katalogiem.

## Blog i wiadomości (nostr) — tymczasowo wyłączone

> Funkcja jest zakomentowana w punktach podłączenia oznaczonych `NOSTR-OFF` (`grep -rn NOSTR-OFF src scripts`): okienko dodatku, skrypt strony, tło i lista plików w `scripts/build.mjs`. Sam kod (`src/nostr`, `src/app`) i jego testy jednostkowe zostają. Aby przywrócić: odkomentuj te miejsca, dopisz z powrotem `node scripts/e2e-nostr.mjs` do `test:e2e` i przebuduj. Poniższy opis dotyczy stanu po włączeniu.

Dodatek nie ma własnego serwera. Wpisy i wiadomości idą przez publiczne przekaźniki [nostr](https://nostr.com) (lista do zmiany w zakładce *Tożsamość*).

**Tożsamość.** Dodatek generuje parę kluczy (albo importuje `nsec`). Klucz prywatny zostaje w `storage.local` przeglądarki: nie jest synchronizowany i nie ma do niego dostępu ani strona filmweb.pl, ani skrypty wstrzykiwane w tę stronę.

**Powiązanie z kontem Filmweb.** Klucz jest wiązany z niezmiennym **ID użytkownika**, nie z nickiem: nick służy tylko do znalezienia konta, więc powiązanie przetrwa zmianę nicku, a przejęcie czyjegoś starego nicku nic nie daje. Każdy może *zadeklarować* dowolne konto, dlatego dowodem jest dopiero wklejenie swojego `npub` do opisu profilu na Filmwebie — może to zrobić tylko właściciel konta. Dodatek czyta opis przez publiczne API serwisu:

- ✓ **potwierdzony** — `npub` jest w opisie profilu tego konta,
- **niepotwierdzony** — klucz tylko deklaruje konto; przed pierwszą wiadomością trzeba świadomie kliknąć „Ufam temu kluczowi”,
- **tylko klucz** — rozmówca podany wprost jako `npub`.

**Wiadomości.** Treść jest szyfrowana kluczem wspólnym dwóch rozmówców (NIP-44), zapieczętowana podpisem nadawcy i zapakowana w kopertę podpisaną jednorazowym kluczem (NIP-59). Przekaźnik widzi tylko adresata koperty — nie widzi treści ani nadawcy. Nadawca dostaje własną zaszyfrowaną kopię, żeby mieć historię. Odszyfrowane wiadomości nie są zapisywane na dysku. Rozmowy są wyłącznie 1:1.

**Blog.** Wpisy są publiczne i podpisane kluczem autora; można je też czytać w innych klientach nostr. Markdown jest renderowany bez HTML, a obrazki są linkami (nie ładują się same, żeby nie zdradzać adresu IP czytelnika).

Ograniczenia: brak powiadomień o nowych wiadomościach, gdy strona dodatku jest zamknięta; klucz prywatny nie jest chroniony hasłem.

## Rozwój

```sh
npm run watch        # przebudowa przy zmianach w src/
npm test             # testy jednostkowe (nostr na przekaźniku w pamięci)
npm run test:e2e     # dodatek w prawdziwym Chrome na żywym filmweb.pl
npm run gen:dark     # odświeża src/dark/generated.css z bieżących arkuszy Filmwebu
npm run icons        # renderuje ikony z scripts/icon.svg
```

Testy e2e potrzebują lokalnego Chrome/Chromium (`CHROME_PATH` wskazuje inną ścieżkę). Test nostr nie łączy się z publicznymi przekaźnikami.

```
src/
  manifest.json        wspólny manifest (build dopasowuje go do przeglądarki)
  background.js        reguły sieciowe, otwieranie strony dodatku
  content/             skrypty na filmweb.pl (page-world.js działa w kontekście strony)
  lib/                 czysta logika: czas trwania, nicki, kolory, markdown, karta filmu
  nostr/               klucze, wiadomości, blog, powiązanie z nickiem
  app/                 strona dodatku: wiadomości, blog, tożsamość
  popup/               okienko ustawień
  dark/                tryb ciemny: base.css, generated.css (automat), fixes.css (ręczne)
  styles/, rules/      CSS wstrzykiwany w stronę, reguły blokowania reklam
```

Gdy Filmweb zmieni wygląd i tryb ciemny zacznie odstawać, zwykle wystarcza `npm run gen:dark`. Selektory zależne od serwisu są w `src/content/hide-users.js`, `src/content/durations.js` i `src/styles/content.css`.

Błędy i propozycje: [github.com/rkg-huwdu/filmweb-enhancer/issues](https://github.com/rkg-huwdu/filmweb-enhancer/issues).
