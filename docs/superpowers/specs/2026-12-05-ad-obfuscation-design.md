# Obfuskacja skryptu strony

## Cel i zakres

Użytkownik wybrał obfuskowany plik zarówno w repozytorium, jak i w paczkach. Działanie istniejącej funkcji oraz ustawień pozostaje takie samo. Publiczna historia Git i możliwość analizy kodu w przeglądarce wykluczają gwarancję tajności.

## Rozważone podejścia

- Obfuskacja tylko podczas budowania: łatwa edycja, ale publiczne źródło natychmiast ujawnia implementację.
- Wygenerowany plik w repozytorium, czytelne źródło poza Git: wariant wybrany przez użytkownika. Zwykły build działa bez prywatnego źródła.

## Implementacja

Lokalny javascript-obfuscator z przypiętą wersją i stałym seedem; silne przekształcenia nazw, tekstów i przepływu sterowania. Zewnętrzna funkcja izoluje kod pomocniczy od globalnego kontekstu strony. Build kopiuje wygenerowany plik bez zmian.

## Ograniczenia i sprawdzenie

Brak eval, dodatkowych uprawnień, zdalnego kodu, map źródeł i pułapek debuggera. Reguły CSS i sieciowe zachowują dotychczasowe działanie. Testy rzeczywistego pliku i trzech paczek sprawdzają ustawienia, zachowanie po nadpisaniach, tolerowanie błędów oraz brak dodatkowych globalnych nazw. Obfuskowany wariant służy instalacji ręcznej; katalogi Chrome i Mozilla nie dopuszczają takiej obfuskacji.
