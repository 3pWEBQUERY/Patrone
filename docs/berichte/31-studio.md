# Abschnitt 31: Studio nach den Bildern vom 16.12.2026 (F-87)

Alexander hat am 16.12.2026 elf Bilder des Studios geschickt (`vorlagen/studio-2026-12-16/`). Sie gelten jetzt für Aufbau, Wortlaut und Funktionen des Studios. Die Reihenfolge hat er so festgelegt: zuerst das ganze Studio im neuen Aussehen mit den Funktionen, die es schon gibt, dann die neuen Funktionen eine nach der anderen (BAUPLAN Abschnitt 31, Teile 1 bis 11).

## Teil 1: Rahmen und Aussehen (16.12.2026)

### Was gebaut ist

- **Rahmen:** Die Seitenleiste ist 236 px breit und sandfarben. Oben stehen Name und Adresse der Seite, darunter die neun Bereiche als Pillen; der aktive Bereich ist dunkel. Die Farbe der Seitenleiste reicht bis ans Ende der Seite. Die Arbeitsfläche ist hell (#faf5ee). Karten sind weiss mit feinem Rand und der Ecke von Aera (rechts oben grösser).
- **Symbole wie auf den Bildern:** Inhalte hat einen Bildschirm, Angebote ein Etikett, Community die Personen. Die Symbole «monitor» und «tag» sind neu in `@aera/ui`.
- **Titel:** Jeder Bereich hat einen Titel mit Punkt und eine zweite Zeile in Instrument Serif kursiv («Einstellungen. So arbeitet dein Studio.»). Der Punkt ist für Screenreader ausgeblendet, damit die Überschriften weiter «Inhalte», «Einstellungen» usw. heissen.
- **Start:**
  - Der Titel begrüsst nach Tageszeit: «Guten Morgen/Tag/Abend, {Name}». Die Tageszeit kommt aus `greetingOf()`; dazu gibt es einen Unit-Test.
  - Die Kennzahlen stehen in der Reihenfolge der Bilder: Umsatz heute, Umsatz im Monat, Aktive Mitglieder, Neue Mitglieder.
  - «Letzte Zahlungen» steht breit links, als Tabelle mit Fan, Art, Brutto und Netto. «Offene Aufgaben» steht rechts.
- **Inhalte:** Die Beiträge stehen breit links, die Sammlungen rechts. «Beitrag schreiben» ist ein dunkler Knopf oben rechts.
- **Angebote:**
  - Jede Stufe ist eine eigene Karte mit Preis «pro Monat», Zahl der Mitglieder, Vorteilen mit Häkchen und «Bearbeiten». Fehlen Vorteile, steht dort «Fehlen».
  - «Stufe anlegen» ist ein dunkler Knopf oben rechts.
  - Produkte und Trinkgeld stehen nebeneinander, «Rabatt bei Kündigung» darunter.
- **Community:** Das Postfach steht breit links, seine Einstellungen und Vorlagen rechts.
- **Einnahmen:** Die Zahlungen stehen breit links, Auszahlungen und Belege rechts.
- **Einstellungen:**
  - Oben führen Sprungmarken zu den Karten: Funktionen, Design, Adresse, Daten, Konto, Kommt später.
  - Die Karten stehen in drei Spalten, ab 1320 px Breite. Darunter sind es zwei Spalten, am Handy eine.
  - Die Farbwahl steht in der schmalen Spalte unter ihrem Text.
- **Handy (bis 900 px):**
  - Die Seitenleiste ist ausgeblendet. Dock und «Mehr» bleiben, wie bisher.
  - Die Kennzahlen stehen zu zweit nebeneinander, sofern sie Platz haben.
  - Die Sprungmarken in den Einstellungen lassen sich seitlich wischen.
- **Karten aus `@aera/ui`:** `Card` nimmt jetzt Variablen für Hintergrund, Rand, Ecke, Innenabstand und Titelgrösse. Ausserhalb des Studios bleibt alles wie bisher. `Card` hat ausserdem ein optionales `id` für die Sprungmarken.

### Was noch fehlt und wohin es gehört

Diese Dinge zeigen die Bilder, sie brauchen aber neue Daten oder Funktionen. Sie kommen in ihrem Teil und werden bis dahin nicht als leere Hülle gezeigt:

| Auf den Bildern | Teil |
| --- | --- |
| Suchfeld in der Seitenleiste (es gibt noch keine Suche über Beiträge, Mitglieder und Zahlungen) | 2 |
| Verlauf des Monatsumsatzes, Vergleich mit gestern, «Neue Mitglieder diese Woche» | 2 |
| Kalender «Geplant» bei den Inhalten, Vorschaubilder in der Beitragsliste | 2 |
| Mitglieder: Segmente mit Zahlen, Spalte rechts mit Kennzahlen und Verlauf | 2 |
| Postfach in drei Spalten (Liste, Gespräch, Fan) | 2 |
| Auswertungen mit Balken (Besuch zum Mitglied, Erlösart, Herkunft) | 2 |
| Reiter Sammlungen und Kurse bei den Inhalten | 10 |
| Aktionen bei den Angeboten | 4 |
| Rundnachricht | 5 |
| Forum und Kanäle in der Community | 6, 7 |
| Team in den Einstellungen | 8 |
| «Live und Kanäle» auf Start, Anbindungen | 9 |
| «Jetzt auszahlen» | wartet auf F-88 |
| Rhythmus als Umschalter statt Auswahlliste | 11 |

Weitere Abweichungen:

- **Spalte «Fan» statt «Mitglied»:** In «Letzte Zahlungen» heisst die Spalte «Fan», wie in «Einnahmen». Auf dem Bild steht «Mitglied», aber auch Einzelkäufe und Trinkgeld stehen in dieser Liste, und wer sie bezahlt, ist nicht immer Mitglied.
- **Ganzer Name in der Begrüssung:** Die Begrüssung nennt den Namen der Seite («Guten Abend, Mira Vale.»). Das Bild nennt nur den Vornamen; einen Vornamen kennt Aera nicht.
- **Masse:** Die Bilder sind bei etwa 1280 px aufgenommen. Bei 1440 px wirken Schrift und Abstände deshalb etwas grösser. Sie sind so gewählt, dass sie bei beiden Breiten nahe am Bild liegen.

### Tests

- `pnpm turbo run lint typecheck test` für web, ui und i18n: 9 von 9 Aufgaben grün. Neu ist der Unit-Test für die Begrüssung nach Tageszeit; `model.test.ts` hat 16 von 16 Tests bestanden.
- `pnpm format:check`: grün.
- Browser (Chromium, 1440 und 390 px), mit axe in den Abläufen, die es prüfen:
  - Geprüft wurden `studio`, `einnahmen`, `postfach`, `mitgliedschaften`, `mein-bereich`, `sammlungen`, `herkunft` und `abnahme/barrierefreiheit`.
  - Ergebnis: 80 bestanden, 2 fehlgeschlagen. Beide Fehlschläge waren derselbe Test, «shows the posts and offers and opens them for editing», einmal je Breite. Er öffnete die Stufe über einen Klick auf ihren Namen; jetzt öffnet «Bearbeiten: {Stufe}» sie. Der Test ist angepasst und läuft danach bei beiden Breiten grün (2 bestanden).
  - Die Tests, die auf der Startseite des Studios die Überschrift «Start» erwarteten, erkennen jetzt die Begrüssung (`STUDIO_START` in `e2e/support/creator.ts`).
- Fotos (`e2e/report/studio-31.spec.ts`): alle neun Bereiche bei 390 und 1440 px. Bei 1440 px liegt zusätzlich das Bild links neben dem Studio, unter `bilder/31-studio/<bereich>-1440-bild-aera.jpg`. Die älteren Foto-Abläufe `report/studio`, `report/einnahmen` und `report/angebote` laufen weiter grün (4 bestanden); ihre Fotos sind nicht erneuert.
