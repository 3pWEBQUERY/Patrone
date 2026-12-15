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

## F-77 Weg zurück nach dem zweiten Faktor

- **Gebaut:**
  - Jeder Link «Zweiten Faktor einrichten» nimmt mit, woher er kommt: aus «Mein Bereich» (Veröffentlichen, Auszahlung, Offline-Nehmen) `?zurueck=%2Fmein-bereich`, aus dem Studio (Einstellungen › Daten und › Konto) `?zurueck=%2Fstudio%2Feinstellungen`.
  - `apps/web/src/auth/return-path.ts` lässt nur `/mein-bereich` und die Pfade der Studio-Bereiche zu, genau so geschrieben, wie das Studio sie schreibt. Alles andere (fremde Hosts, `//…`, Abfragen, unbekannte Bereiche) ergibt keinen Rückweg.
  - Nach «App bestätigen» oder einem neuen Passkey steht in der Karte «Zweiter Faktor» die Schaltfläche «Zurück zu Mein Bereich» bzw. «Zurück zum Studio» (en: «Back to My area», «Back to the studio»). Ohne Herkunft bleibt die Seite wie bisher.
- **Tests:** Unit `src/auth/return-path.test.ts` (3, mit 14 abgewiesenen Werten). Browser in Chromium 1440 px: zwei neue Fälle in `e2e/auth.spec.ts`; angepasst `auszahlung.spec.ts`, `veroeffentlichen.spec.ts` und `abnahme/kriterium-1.spec.ts`, das jetzt über «Zurück zu Mein Bereich» zurückkehrt statt über die Adresse. 21 bestanden.
- **Ansicht:** keine neue; die Schaltfläche steht in der bestehenden Karte.

## F-40 Trinkgeld-Beträge in EUR und USD

- **Gebaut:**
  - Ein Set gilt mit denselben Zahlen in jeder Währung: CHF 3, 5, 10 sind EUR 3, 5, 10 und USD 3, 5, 10 (`tipAmountsIn` in `packages/domain/src/creator/offer.ts`).
  - Die Seite liefert für Trinkgeld alle Währungen, die die Plattform nimmt (`CURRENCIES`), die Hauptwährung zuerst. Der Abschnitt «Trinkgeld» hat deshalb auch den Umschalter «Preise in»; er teilt die Wahl mit Mitgliedschaft und Shop.
  - Der Checkout nimmt Trinkgeld in jeder dieser Währungen, mit den Grenzen aus F-10 (1 bis 999). Eine andere Währung lehnt er ab (`currency_unavailable`). Der eigene Betrag bleibt.
- **Tests:** Domain (`creator.test.ts`, neu: dieselben Zahlen, auch bei Währungen ohne Rappen), API `checkout.test.ts` (Trinkgeld in EUR angenommen, GBP abgelehnt) und `page.test.ts`, Web `offers.test.ts`. Browser in Chromium 1440 und 390 px: neuer Fall «a tip in another currency keeps the numbers of the set» in `kauf.spec.ts`; alle 10 Fälle von `kauf.spec.ts` bestanden.
- **Lokal neu:** Für Uploads in den Browser-Tests läuft SeaweedFS als einzelnes Programm, dazu ein kleiner Ersatz für clamd, der nur EICAR findet (ausserhalb des Repositorys; die CI nutzt das echte ClamAV).
- **Ansicht:** kein neuer Aufbau; der bekannte Umschalter steht jetzt auch im Kopf des Abschnitts «Trinkgeld».

## F-65 Gast wird Mitglied, obwohl das Konto schon Mitglied ist

- **Gebaut:**
  - Der Gastbeitritt bleibt ohne Prüfung (sonst liesse sich herausfinden, ob eine fremde Adresse Mitglied ist). Nach der Zahlung gehören beide Mitgliedschaften dem Konto; der Fan-Bereich zeigt beide, jede lässt sich kündigen (wie bisher).
  - Die E-Mail «Willkommen bei …» hat einen zusätzlichen, fett gesetzten Absatz, wenn das Konto bei derselben Seite noch eine andere Mitgliedschaft hat, die wieder belastet wird (aktiv, im Zahlungsverzug oder pausiert, nicht gekündigt): «Dein Konto hat bei {Seite} schon eine andere Mitgliedschaft. Beide werden belastet. Damit du nicht doppelt bezahlst, kündige eine der beiden unter «Mitgliedschaften» in deinem Konto.» (en ebenso).
  - Prüfung `hasOtherBilledMembership` in `packages/db/src/subscriptions.ts` (gefiltert nach `creator_id` über den Mandanten); der Worker setzt das Feld `alsoMember` im Auftrag der E-Mail. Ältere Aufträge ohne das Feld gelten als «nein». Keine automatische Kündigung.
- **Tests:** E-Mail (`packages/email/test/email.test.ts`: Hinweis nur mit Feld und nur beim Beitritt, de-CH und en, alter Auftrag) 113 bestanden. Worker (`apps/worker/test/memberships.test.ts`: Mitglied tritt als Gast mit derselben Adresse nochmals bei → zweite Mail mit Hinweis; ist die erste gekündigt oder beendet → kein Hinweis) 52 bestanden. API `my-memberships.test.ts` 25 bestanden.
- **Ansicht:** keine.
