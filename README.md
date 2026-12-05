# Filmweb Enhancer

Dodatek do Chrome, Firefoksa i Safari, który wzbogaca [filmweb.pl](https://www.filmweb.pl).

| Funkcja | Jak działa |
| --- | --- |
| **Tryb ciemny** | Ciemne nadpisania kolorów wygenerowane z arkuszy serwisu + przeliczanie w locie stylów tworzonych w JS (panel ocen, profil). |
| **Czas trwania na plakatach** | Plakietka `2h 22m`; dla seriali i programów średni czas odcinka (`45m / odc.`). |
| **Karta filmu po najechaniu** | Tytuł, ocena, gatunek, twórcy, opis oraz gdzie obejrzeć w VOD (abonament / wypożyczenie / zakup z cenami), z licznikiem ofert. Dla gier bez sekcji VOD. |
| **Link do Hexa na karcie** | Automatycznie dopasowuje film lub serial po tytule, roku i rodzaju produkcji. Film otwiera do oglądania, a serial na stronie wyboru odcinka. Przy niepewnym dopasowaniu pokazuje „Szukaj w Hexa”. Można go wyłączyć w ustawieniach dodatku. |
| **Moje serwisy VOD** | W ustawieniach dodatku zaznaczasz swoje serwisy. Plakaty tytułów dostępnych w tych serwisach dostają ich logo, na karcie są one na górze i wyróżnione, a z opcją „tylko moje” pozostałe są jedynie zliczane. |
| **Ukrywanie użytkowników** | Wątki, opinie, recenzje i wpisy wskazanych nicków znikają ze strony. |
| **Oznaczanie obejrzanych** | Tytuły, które już oceniłeś, są na listach przygaszone i mają plakietkę z Twoją oceną; opcja „tylko nieobejrzane” ukrywa je w rankingach, listach i wyszukiwarce. |
| **Ocenianie z karty i skróty** | Ocena 1–10 i „chcę obejrzeć” prosto z karty po najechaniu. Skróty: `/` szukaj, `1`–`9` i `0` (= 10) oceń, `W` chcę obejrzeć, `?` ściąga. Działają na tytule z otwartej karty albo na stronie tytułu. |
| **Eksport ocen i list** | Oceny i lista „chcę obejrzeć” do pliku CSV lub JSON (tytuł, rok, ocena, data, adres). |

Podstawowe przełączniki (tryb ciemny, czas na plakatach, doładowywanie strony głównej, karta filmu) są w okienku dodatku. Cała reszta — funkcje oparte na ocenach, serwisy VOD, konto i eksport, ukryci użytkownicy — jest na stronie ustawień dodatku (przycisk „Więcej ustawień i moje konto” w okienku).

Link do Hexa jest częścią karty po najechaniu. Dopasowanie działa w tle i nie opóźnia wyświetlenia informacji z Filmwebu ani ofert VOD; nie obejmuje gier. Filtr „tylko moje serwisy” dotyczy ofert VOD i nie ukrywa linku do Hexa. Dopasowanie tytułu nie jest potwierdzeniem dostępności odtwarzania.

Przy otwarciu karty dodatek może wysłać tytuł do publicznego API metadanych `theemoviedb.hexa.su`, bez ciasteczek i danych logowania. Potrzebuje dostępu wyłącznie do tego dodatkowego hosta. Wyniki są tymczasowo buforowane w tle dodatku; błędy sieciowe można ponowić. Linki otwierają nową kartę, bez przekazywania adresu strony Filmwebu.

## Twoje konto i dane

Funkcje oparte na ocenach są domyślnie wyłączone. Po włączeniu dodatek pobiera Twoje oceny i listę „chcę obejrzeć” z API Filmwebu, używając sesji otwartej karty filmweb.pl, i trzyma je w pamięci dodatku (odświeżane co 6 godzin albo przyciskiem „Odśwież” w ustawieniach dodatku). Eksport działa na tych zapisanych danych — w całości w przeglądarce, bez własnego serwera dodatku.

Ocenianie z karty i skróty zapisują ocenę na Twoim koncie tak samo jak strona serwisu. Skróty z cyframi oceniają od razu, bez potwierdzenia, dlatego trzeba je włączyć osobno.

## Instalacja

Gotowe wersje są w repozytorium — nie trzeba niczego budować. Pobierz repozytorium (`git clone` albo „Code → Download ZIP” na GitHubie i rozpakuj), a potem:

- **Chrome / Edge / Brave:** `chrome://extensions` → Tryb dewelopera → „Załaduj rozpakowane” → `dist/chrome`.
- **Firefox (128+):** `about:debugging#/runtime/this-firefox` → „Załaduj tymczasowy dodatek” → `dist/firefox/manifest.json`.
- **Safari (16.4+):** wymaga Xcode. `npm run safari` tworzy projekt w `safari/`; zbuduj go w Xcode i włącz rozszerzenie w ustawieniach Safari.

Po pobraniu nowszej wersji kliknij „Odśwież” przy dodatku na stronie rozszerzeń.

## Budowanie z kodu

```sh
npm install
npm run build        # → dist/chrome, dist/firefox, dist/safari
```

`dist/chrome` i `dist/firefox` są w repozytorium, więc po zmianach w `src/` zbuduj dodatek i dołącz je do commita.

## Rozwój

```sh
npm run watch        # przebudowa przy zmianach w src/
npm test             # testy jednostkowe
npm run package      # paczki zip dla Chrome i Firefoksa w dist/
npm run test:e2e     # dodatek w prawdziwym Chrome na żywym filmweb.pl
npm run gen:dark     # odświeża src/dark/generated.css z bieżących arkuszy Filmwebu
npm run icons        # renderuje ikony z scripts/icon.svg
```

Testy e2e potrzebują lokalnego Chrome/Chromium (`CHROME_PATH` wskazuje inną ścieżkę). Nie logują się do Filmwebu: odpowiedzi tras konta są w nich podstawiane, a reszta idzie z żywego serwisu.

```
src/
  manifest.json        wspólny manifest (build dopasowuje go do przeglądarki)
  background.js        reguły sieciowe
  content/             skrypty na filmweb.pl
  lib/                 czysta logika: czas trwania, nicki, kolory, karta filmu, dane konta,
                       eksport, szybkie akcje
  popup/               okienko (podstawowe przełączniki) i strona ustawień: konto, eksport
  dark/                tryb ciemny: base.css, generated.css (automat), fixes.css (ręczne)
  styles/, rules/      CSS wstrzykiwany w stronę, reguła sieciowa dla strony głównej
```

Gdy Filmweb zmieni wygląd i tryb ciemny zacznie odstawać, zwykle wystarcza `npm run gen:dark`. Selektory zależne od serwisu są w `src/content/hide-users.js`, `src/content/durations.js` i `src/styles/content.css`.

Błędy i propozycje: [github.com/rkg-huwdu/filmweb-enhancer/issues](https://github.com/rkg-huwdu/filmweb-enhancer/issues).
