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

## Teil 2a: Zahlen auf Start und Auswertungen (16.12.2026)

Teil 2 ist in fünf Stücke geteilt, je mit Commit: 2a Zahlen auf Start und Auswertungen, 2b Inhalte mit Kalender «Geplant», 2c Mitglieder mit Segmenten und Spalte rechts, 2d Postfach in drei Spalten, 2e Suche in der Seitenleiste.

### Was gebaut ist

- **Start:**
  - «Umsatz heute» zeigt den Vergleich mit gestern («+18 % gegenüber gestern»), grün nach oben, orange nach unten. Hatte gestern keinen Umsatz, steht kein Vergleich da: eine Veränderung von null aus ist keine Zahl.
  - «Neue Mitglieder» zählt die Beitritte dieser Woche (ab Montag, Zeitzone Zürich), mit dem Hinweis «diese Woche».
  - Links stehen der Verlauf des wiederkehrenden Monatsumsatzes über sechs Monate und darunter die letzten Zahlungen. Ohne eine einzige Zahlung bleibt der Verlauf weg.
  - Die API liefert dafür in `revenue` zusätzlich `yesterday` und `newMembersWeek`. Die Tage werden vom frühesten Tag gelesen, den Monat, gestern oder Montag brauchen. Neu in `domain` ist `startOfWeek`, mit Eigenschaftstest.
- **Auswertungen:**
  - Die vierte Kennzahl ist «Umsatz pro Mitglied»: der wiederkehrende Monatsumsatz geteilt durch die zahlenden Mitglieder, gerundet auf die kleinste Einheit.
  - «Vom Besuch zum Mitglied» zeigt die letzten 30 Tage in vier Stufen: Besuche, «Milchglas-Vorschau gesehen» (aus `post_view_days`), «Kasse geöffnet» (Mitgliedschaften, die in der Zeit angelegt wurden, denn jeder Beitritt legt eine an) und «Mitglied geworden».
  - Die Karten stehen in zwei Spalten wie auf dem Bild, ab 1180 px Breite in einer. Die Namen der Balken stehen in einer gemeinsamen Spalte auf einer Zeile.
  - Die Balken tragen die Markenfarben: der Weg zum Mitglied in Pfirsich, Anteile der Reihe nach in Pfirsich, Himmel, Salbei und Pflaume.
  - Zwischen den Kennzahlen und den Karten fehlte der Abstand; jetzt ist er da.
- **Besuche zählen:**
  - Neue Tabelle `page_visit_days` (Seite, Tag, Zahl; Migration `20261216210000_besuche`, Prüfung `visits >= 1`). Sie steht in der Mandantenmatrix.
  - Der Besuch der Seite (`POST /v1/pages/:address/visit`) zählt jetzt jede Ankunft, ohne personenbezogene Daten. Bisher meldete die Seite nur Ankünfte über einen Kurzlink oder von angemeldeten Fans; der Trichter hätte damit fast alle Besuche verpasst.
  - Das Team der Seite und Programme zählen nicht. Je IP-Adresse gilt eine eigene Grenze pro Stunde, `PAGE_VISITS_PER_IP_PER_HOUR` (Vorgabe 600, in `.env.example`).
- **Test-Helfer:** `payTestMembership` und die übrigen Helfer in `@aera/db/testing` hängen ihren Kennungen einen Zufallsteil an. Zwei Test-Prozesse, die in derselben Millisekunde zahlten, erzeugten sonst dieselbe Checkout-Kennung.

### Abweichungen vom Bild

- **Säulen statt Fläche:** Der Monatsumsatz auf Start ist das Säulendiagramm der Auswertungen, mit «Als Tabelle» und Werten beim Zeigen. Das Bild zeigt eine Fläche mit Linie.
- **Kein Vergleich bei der Kündigungsrate** («−0,6 Punkte»): Es gibt noch keine Kündigungsrate des Vormonats. Sie kommt, wenn die Auswertungen einen Zeitraum wählen lassen.
- **Kein Zeitraum oben rechts** («Letzte 6 Monate», «Dezember 2026»): Die Auswertungen rechnen fest mit 30 Tagen und sechs Monaten.
- **«Umsatz nach Beitrag» bleibt eine Tabelle** mit Aufrufen, Käufen und Kaufquote, statt Balken mit Umsatz. Die Tabelle sagt mehr und ist mit der Tastatur lesbar.
- **«Herkunft der Mitglieder» zeigt Zahlen, nicht Prozente:** wie bisher (F-48), denn bei wenigen Mitgliedern täuschen Prozente.

### Tests

- `pnpm turbo run lint typecheck test` für web, api, db, domain, config, i18n und ui: 21 von 21 Aufgaben grün. Neu sind:
  - `domain`: `startOfWeek`, mit Eigenschaftstest.
  - `db`: Besuche zählen und der Trichter mit Zeitraum (`origins.test.ts`).
  - `api`: Start mit gestern und neuen Mitgliedern dieser Woche, Besuche über die Route (nicht für das Team, nicht für Programme, nicht für eine Seite, die nicht live ist), Trichter in den Auswertungen, Mandantentrennung für `page_visit_days`.
  - `web`: Vergleich in Prozent und Umsatz pro Mitglied (`income.test.ts`).
  - `config`: neue Grenze für Besuche.
- `pnpm format:check`: grün. Migration ohne Abweichung zum Schema (`prisma migrate diff`).
- Browser (Chromium, 1440 und 390 px), mit axe in den Abläufen, die es prüfen: `einnahmen`, `herkunft`, `studio` und `abnahme/barrierefreiheit`. Ergebnis: 28 bestanden, keiner fehlgeschlagen.
- Fotos (`e2e/report/studio-31.spec.ts`): Die Szene hat jetzt zwei bezahlte Mitgliedschaften, eine veröffentlichte Seite und zwei Gäste, die sie besuchen. Start und Auswertungen zeigen damit echte Zahlen. Alle Fotos unter `bilder/31-studio/` sind erneuert.

## Teil 2b: Inhalte mit «Geplant» (16.12.2026)

### Was gebaut ist

- **Filter und Suche über den Karten:**
  - Vier Filter mit Zahlen: «Alle», «Veröffentlicht», «Geplant», «Entwürfe».
  - «Geplant» ist neu. Es zeigt Beiträge, die erst noch erscheinen. «Entwürfe» zeigt nur noch die Entwürfe; bisher standen dort auch die geplanten.
  - «Beitrag suchen» findet einen Teil des Titels, ohne auf Gross- und Kleinschreibung zu achten, und zwar im gewählten Filter. Gesucht wird, sobald das Tippen ruht. Ohne Treffer steht «Kein Beitrag gefunden» da.
- **Tabelle wie auf dem Bild:**
  - Spalten Beitrag, Zugang, Status, Aufrufe, Käufe und Umsatz.
  - Beim Titel stehen das erste fertige Bild des Beitrags und seine Art. Ohne Bild zeigt ein Feld das Zeichen der Art.
  - Der Zugang steht in einem Rahmen. Der Status «Veröffentlicht» ist Text; «Geplant, Fr., 18.12.» und «Entwurf» stehen in einer Pille.
  - Aufrufe zählen seit F-72, Käufe nach der Zugriffsprüfung. Umsatz ist das Brutto der Einzelkäufe, jeder Tag zu seinem Kurs umgerechnet wie in den Auswertungen.
  - Am Handy treten Zugang, Aufrufe, Käufe und das Bild zurück, damit der Titel Platz hat.
- **«Geplant»:**
  - Oben die laufende Woche von Montag bis Sonntag (Zeitzone Zürich). Heute ist hinterlegt, ein Punkt markiert Tage mit geplanten Beiträgen. Für Screenreader nennt jeder Tag, wie viele Beiträge geplant sind.
  - Darunter die nächsten zehn geplanten Beiträge mit Tag und Zeit, und «und N weitere», falls es mehr gibt.
  - Ein Klick öffnet den Beitrag zum Bearbeiten. Er wird dafür einzeln geladen (`GET /v1/creators/:creatorId/studio/posts/:postId`, nur für das Team; die Route steht in der Mandantenmatrix).
- **Sammlungen:** eine Liste mit der Zahl der Beiträge und darunter «Sammlung anlegen». Das öffnet den bestehenden Dialog. Die lange Erklärung steht nur noch im Leerzustand.
- **API:**
  - `GET …/studio/posts` nimmt `filter=scheduled` und `q`, höchstens 100 Zeichen. Statt `sales` liefert es `figures` mit Käufen, Aufrufen und Umsatz je Beitrag.
  - Die Übersicht des Studios zählt `posts.scheduled` und liefert `upcoming`, die nächsten zehn geplanten Beiträge.
  - In `db` lassen sich `postViews.totals` und `income.revenueByPost` auf einzelne Beiträge einschränken. So liest die Liste nur die Beiträge ihrer Seite.
  - Die Gruppierung der Käufe je Beitrag teilen sich die Auswertungen und die Liste (`postGroupsOf`).
- **Neu in `@aera/ui`:** das Zeichen `link` für Link-Beiträge.

### Abweichungen vom Bild

- **Kartentitel «Beiträge» statt «Inhalte»:** Die Seite heisst schon «Inhalte»; zwei gleiche Überschriften untereinander würden Screenreader-Nutzer verwirren.
- **Kein Menü «⋯» je Zeile:** Der Titel öffnet den Beitrag. Anpinnen, Löschen und Zurück auf Entwurf stehen dort. Ein zweiter Weg zu denselben Aktionen bringt nichts Neues.
- **Keine Reiter «Sammlungen» und «Kurse»:** Sie kommen mit Teil 10 (Kurse).
- **«Rundnachricht an Atelier» fehlt in «Geplant»:** Rundnachrichten kommen mit Teil 5. «Geplant» zeigt bis dahin nur Beiträge.
- **Vorschaubild nur für Bilder:** Für Videos macht der Worker noch kein Standbild. Video-, Audio- und Text-Beiträge zeigen das Zeichen ihrer Art.
- **Käufe «–»:** Ein Beitrag, der nicht einzeln zu kaufen ist und nie gekauft wurde, zeigt «–» statt 0. So machen es auch die Beispiele des Bildes.

### Tests

- `pnpm turbo run lint typecheck test` für web, api, db, i18n und ui: 15 von 15 Aufgaben grün. Neu sind:
  - `db`: Aufrufe und Umsatz für ausgewählte Beiträge, mit Fehler bei ungültiger Kennung und nichts für Beiträge anderer Creator.
  - `api` (`studio.test.ts`): die vier Filter, die Suche (Teil des Titels, Gross- und Kleinschreibung, Leerzeichen, im Filter, Grenze von 100 Zeichen), die Zahlen je Beitrag mit Umsatz, «Geplant» in der Übersicht und der einzelne Beitrag. Diesen sieht nur das Team; fremde Beiträge, ungültige Kennungen und Gäste werden abgewiesen.
  - Mandantenmatrix: 372 von 372.
  - `web` (`model.test.ts`): Abfrage, Stand eines Beitrags (fälliger geplanter Beitrag gilt als veröffentlicht), Vorschaubild und Woche in Zürich samt Tageswechsel um Mitternacht.
- `pnpm format:check`: grün.
- Browser (Chromium, 1440 und 390 px), mit axe in den Abläufen, die es prüfen: `studio`, `sammlungen`, `einnahmen` und `abnahme/barrierefreiheit`. Ergebnis: 32 bestanden.
  - Im ersten Lauf schlug «shows the posts and offers» bei 390 px fehl (1 von 30). Der Test erwartete alle sechs Spalten, am Handy sind es absichtlich drei. Er prüft jetzt je nach Breite und läuft bei beiden Breiten grün.
- Fotos: Die Szene hat jetzt eine Sammlung und einen Beitrag, der in zwei Tagen erscheint. Alle Fotos unter `bilder/31-studio/` sind erneuert.

