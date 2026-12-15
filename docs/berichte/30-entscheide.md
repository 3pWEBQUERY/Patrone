# Abschnitt 30: Entscheide aus den offenen Fragen umsetzen

Auftrag vom 15.12.2026: Alexander hat die Produktfragen in `docs/OFFENE-FRAGEN.md` Claude überlassen. Wo der Vorschlag einer Frage noch nicht gebaut war, wird er hier gebaut, je Frage ein Commit. Danach wird die Frage durchgestrichen.

Lokal laufen Postgres, Redis und Mailpit ohne Docker (die Sitzung hat keinen Docker-Daemon). Browser-Tests laufen lokal nur in Chromium; Firefox und WebKit laufen in der CI.

## F-68 Favicon und App-Symbol

- **Gebaut:**
  - Die vier Balken der Wortmarke in Tinte (`#242333`) auf Papier (`#fbf7ef`), mit derselben Geometrie wie `.bars` in `packages/ui/src/components/Wordmark.module.css` (Breite, Abstand, Höhen, 11° Neigung).
  - `apps/web/src/app/icon.svg` (Tab, mit runden Ecken), `favicon.ico` (32 und 48 px, für Browser, die von selbst danach fragen), `apple-icon.png` (180 px), `public/icons/icon-192.png` und `icon-512.png` für das Web-App-Manifest `manifest.webmanifest` (`src/app/manifest.ts`). Die Handy-Symbole füllen das Quadrat, die Ecken rundet das Handy.
  - Erzeugt mit `node tools/make-app-icons.mjs`. Ein eigenes Symbol ersetzt die Dateien später, ohne Codeänderung.
  - `src/proxy.ts` leitet die Symbole nicht auf Creator-Seiten um; sie sind auf jedem Host gleich.
- **Tests:** `apps/web/e2e/symbol.spec.ts` (Verweise im Kopf der Seite, alle Dateien mit Status 200 und richtigem Typ, auch auf dem Host einer Creator-Seite). Chromium bei 1440 und 390 px: 4 bestanden.
- **Lighthouse:** Der Fehler «favicon.ico 404» aus Abschnitt 13 entfällt; nicht neu gemessen.
