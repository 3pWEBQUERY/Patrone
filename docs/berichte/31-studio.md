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


## Teil 2c: Mitglieder (16.12.2026)

Vorgabe ist Bild 11 (`11-mitglieder.webp`). Fotos: `bilder/31-studio/mitglieder-1440-bild-aera.jpg` (links das Bild, rechts Aera), `mitglieder-1440-aera.jpg` und `mitglieder-390-aera.jpg`.

### Was gebaut ist

- **Kopf:** «Mitglieder. Wer dich unterstützt.» mit «CSV exportieren» rechts.
- **Suche und Segmente in einer Zeile:**
  - «Mitglied suchen» findet Name und E-Mail-Adresse wie bisher.
  - Die Segmente tragen ihre Zahl: «Alle», «Neu diese Woche», «Zahlung fehlgeschlagen», «Kündigung vorgemerkt», dann «Gekündigt» und je Stufe mit Mitgliedern ein Segment.
  - «Neu diese Woche» heisst: Mitglied seit Montag 00:00 in Zürich. Bisher galten die letzten 30 Tage.
  - «Kündigung vorgemerkt» ist neu: Die Mitgliedschaft läuft noch, die Kündigung ist vorgemerkt. «Gekündigt» zeigt nur noch, wer nicht mehr Mitglied ist. Bisher standen dort beide.
  - Die Zahlen kommen aus einer Abfrage je Seite (`Members.segments`, mit `count(*) FILTER` und `ROLLUP` je Stufe). Sie gelten ohne Suche, damit sie beim Tippen nicht springen. Nur das Team sieht sie (`memberSegments` in `@aera/access`).
- **Tabelle wie auf dem Bild:**
  - Spalten Mitglied (Kürzel im Kreis und Name), Stufe, Mitglied seit («03.2026»), Gesamtumsatz und Status.
  - Der Status ist eine Pille: «Aktiv», «Zahlung fehlgeschlagen», «Kündigt per 31.12.», «Pausiert», «Gekündigt». Neue Mitglieder dieser Woche zeigen «Neu» ohne Rahmen.
  - Unter der Tabelle «1 bis N von M» und «Mehr laden».
  - Am Handy treten «Mitglied seit» und «Gesamtumsatz» zurück. Lange Adressen brechen um, statt die Tabelle zu verbreitern.
- **Gesamtumsatz:**
  - Das Brutto aller Zahlungen eines Mitglieds an diese Seite: Mitgliedschaft, Beiträge, Produkte, Trinkgeld und bezahlte Nachrichten. Erstattungen und Rückbuchungen ziehen ab, gewonnene Rückbuchungen zählen wieder.
  - Gerechnet wird aus dem Kontobuch, wie bei den Einnahmen (`income.fanRevenue`): Zeilen je Konto summiert, dann `grossOf`. Jeder Tag wird zu seinem Kurs in die Hauptwährung der Seite umgerechnet.
- **Spalte rechts mit dem gewählten Mitglied** (bisher ein Dialog):
  - Kürzel gross, Name, «Atelier seit 12.2026», bei einem Namen auch die E-Mail-Adresse.
  - Gesamtumsatz, Käufe (Beiträge und Produkte), Bezahlte Nachrichten, Herkunft (F-48) und Status mit den Daten von Pause und Kündigung.
  - Notiz mit «Notiz speichern», wie bisher.
  - «Verlauf»: die letzten zehn Buchungen, neueste zuerst. Beispiele: «Kauf: Preset-Paket Winter», «Zahlung Studio-Pass», «Wechsel von Atelier zu Studio-Pass», «Erstattung: …», «Rückbuchung: …». Der Wechsel kommt aus der vorherigen Zahlung derselben Mitgliedschaft (`income.fanHistory`); Gebühren für Rückbuchungen fehlen, sie betreffen nur die Seite.
  - «Nachricht schreiben» öffnet das Gespräch mit diesem Mitglied im Postfach, wenn das Postfach eingeschaltet ist und ein Gespräch besteht.
  - Zuerst ist das erste Mitglied gewählt. Am Handy steht die Spalte unter der Tabelle; die Wahl eines Mitglieds springt zu ihr.
- **API:** `GET …/members` liefert je Mitglied den Gesamtumsatz und die Segmente. `GET …/members/:userId` liefert dazu Käufe, Nachrichten, Verlauf und die Kennung des Gesprächs. Neue Routen gibt es nicht. Die bestehenden stehen in der Mandantenmatrix, ebenso die neuen Funktionen in `db`.
- **Wortlaut:** «Zahlung offen» heisst im Studio und in der CSV jetzt «Zahlung fehlgeschlagen», wie auf dem Bild. Für die Fans bleibt «Zahlung offen».
- **Dabei behoben:** Seit Teil 1 zeigte der Admin-Bereich am Handy die Seitenleiste neben dem Dock; der Link «Support» stand doppelt. 13 Ende-zu-Ende-Tests der CI fielen bei 390 px deshalb aus. Die Leiste sitzt jetzt wie im Studio in der Seitenspalte, die am Handy verschwindet (eigener Commit `3c316c4`).

### Abweichungen vom Bild

- **«Top-Unterstützer» und «+ Segment anlegen» fehlen.** Weder PRD noch Bild sagen, wer Top-Unterstützer ist oder was ein eigenes Segment kann. Frage F-89 mit Vorschlag.
- **«Gekündigt» und die Segmente je Stufe** gab es schon; sie stehen hinter denen des Bildes.
- **«Forum» fehlt** in der rechten Spalte. Das Forum kommt mit Teil 6.
- **«Gratis-Monat schenken» fehlt.** Es kommt mit Teil 4 (Gutscheine und Geschenke).
- **«Nachricht schreiben»** steht nur da, wenn es schon ein Gespräch gibt. Ein Gespräch beginnen kann nur der Fan (D-1).
- **Zeile «Status»** in der rechten Spalte, die das Bild nicht hat: Sie nennt die Daten von Pause und Kündigung, die vorher der Dialog zeigte.
- **«Notiz speichern»:** Die Notiz speichert auf Knopfdruck, wie bisher. Das Bild zeigt keinen Knopf; ohne ihn ginge eine Notiz beim Wechsel des Mitglieds verloren.
- **Seitenleiste ohne «Suchen» unten:** kommt mit Teil 2e.

### Tests

- `pnpm turbo run lint typecheck test` für domain, db, access, api, web und i18n: alle Aufgaben grün. Neu sind:
  - `domain` (`studio.test.ts`, 14): die Woche ab Montag in Zürich, auch am Sonntagabend, am Montag um 00:30 und in der Sommerzeit; «canceling» als Segment.
  - `db` (`income.test.ts`, `members.test.ts`: 27; `inbox.test.ts`: 30): Gesamtumsatz eines Fans über alle Arten mit Erstattung (CHF 40.90), Käufe und Nachrichten, Verlauf mit Wechsel der Stufe, Rückbuchung und deren Aufhebung ohne Gebühr, Grenzen und ungültige Kennungen; Segmentzahlen mit und ohne Suche, nichts von anderen Creatorn.
  - `api` (`studio.test.ts`, 17): Segmente, Gesamtumsatz vor und nach einem Trinkgeld (CHF 5.00, dann 8.00), Verlauf, Gespräch, CSV mit «Zahlung fehlgeschlagen». Zusammen mit Zahlungsrettung, Admin, Schliessung, Auszahlungen und Mandantenmatrix: 446 bestanden.
  - `web` (`model.test.ts`, 23): Kürzel aus Name oder Adresse, «Neu», Text der Einträge im Verlauf.
- `pnpm format:check`: grün.
- Browser (Chromium, 1440 und 390 px): `studio`, `herkunft`, `konto-loeschen`, `gallery`, `abnahme/barrierefreiheit` (mit axe) 60 von 60; `zahlungsrettung` 4 von 4. Für den Admin-Fehler: `auszahlung-link`, `auszahlungskontrolle`, `auth`, `tarif`, `moderation`, `erstattungen`, `auszahlung` 70 von 70.
- Nach den Korrekturen am Aussehen nochmals: `studio`, `herkunft`, `konto-loeschen`, `abnahme/barrierefreiheit`, `zahlungsrettung` bei beiden Breiten 38 von 38.
- Foto-Abläufe `report/studio` und `report/zahlungsrettung`, die die Mitglieder jetzt in der Spalte statt im Dialog suchen: 6 von 6. Ihre Fotos sind nicht erneuert.
- CI zu `a78da51`: Chromium fiel in `mitgliedschaften` «a pause of one month …» aus (1 von 298, bei beiden Breiten). Der Test erwartete nach der Pause «Aktiv» in der Zeile. Die Testuhr von Stripe springt einen Monat vor, Aeras eigene Uhr nicht: Das Mitglied ist seit dieser Woche dabei und zeigt richtig «Neu». Der Test prüft jetzt «Neu» in der Zeile und «Aktiv» in der Spalte rechts; lokal 10 von 10.
- CI zu `9ff9132`: `db` fiel in `income.test.ts` aus (1 von 664). Der Test lief um 00:24 Uhr in Zürich und nahm an, die Mitgliedschaft von «vor drei Stunden» stehe am Vortag. Die Hilfen der Tests buchen aber immer zur echten Zeit; alle Buchungen gehören zum selben Tag. Der Test erwartet jetzt einen Tag; der Code war richtig.
- Fotos: Der Vergleich bei 1440 px zeigte zuerst vier Abweichungen. Der Name lief rechts unter die zweite Zeile, das Datum stand als «12/2026», die Namen in der Tabelle waren unterstrichen, und über der Tabelle stand ein Titel. Alle vier sind behoben; der Titel bleibt für Screenreader. Erneuert sind nur die drei Fotos der Mitglieder.

## Teil 2d: Postfach (16.12.2026)

Vorgabe ist Bild 3 (`03-community-postfach.webp`). Fotos: `bilder/31-studio/community-1440-bild-aera.jpg` (links das Bild, rechts Aera, hier ohne Nachrichten), `community-1440-aera.jpg` und `community-390-aera.jpg`. Mit Nachrichten: `bilder/24-postfach/community-…`, `unterhaltung-…` und `beantwortet-…` bei 390 und 1440 px.

### Was gebaut ist

- **Drei Spalten ab 1181 px:** links die Unterhaltungen, in der Mitte die gewählte, rechts der Fan. Darunter (bis 1180 px) folgen Liste, Unterhaltung und Fan untereinander; am Handy zeigt die Wahl einer Unterhaltung diese mit «Alle Unterhaltungen» zurück, wie bisher.
- **Zeilen der Liste wie auf dem Bild:**
  - Kürzel im Kreis, Name, Zeit, letzte Zeile.
  - Pillen: «Bezahlt CHF 5» und «Frist heute» (orange) oder «noch 2 Tage», solange eine bezahlte Nachricht offen ist; sonst «Beantwortet», wenn die letzte Nachricht vom Team kommt. «Neu» und «Gesperrt» wie bisher.
  - Massgebend ist die offene bezahlte Nachricht mit der frühesten Frist. «Frist heute» und «noch N Tage» zählen Kalendertage in Zürich, auch über die Sommerzeit (`soonestOpenPaid`, `daysUntil`).
  - Die ganze Zeile öffnet die Unterhaltung. Der Knopf trägt nur den Namen; er heisst für Screenreader «Unterhaltung mit … öffnen» und nennt Zeit, Vorschau und Pillen als Beschreibung (axe-Regel «label-content-name-mismatch»).
- **Unterhaltung in der Mitte:**
  - Kopf mit Name und «Studio-Pass, Mitglied seit März 2026», «Ehemaliges Mitglied» oder «Kein Mitglied».
  - Blauer Hinweis zur offenen bezahlten Nachricht: «Bezahlte Nachricht, CHF 5. Antworte bis heute 23:59, sonst wird der Betrag erstattet.» Statt «heute» auch «morgen» oder Wochentag und Datum.
  - Die Nachrichten als Blasen, darunter das Antwortfeld mit Anhang, Vorlagen und «Antwort senden» wie bisher.
- **Fan rechts:** Kürzel gross, Name, E-Mail-Adresse (bei einem Namen). Bei Mitgliedern Stufe und «Mitglied seit». Gesamtumsatz und Käufe wie in den Mitgliedern (Teil 2c), Notiz aus den Mitgliedern (nur lesen). «Einstellungen» mit Preis pro Nachricht und Antwortfrist. «Fan sperren» und «Sperre aufheben».
- **Auf breiten Bildschirmen ist die neueste Unterhaltung gleich offen**, wie auf dem Bild. Den Fokus nimmt ihr Titel erst, wenn sie in der Liste gewählt wird.
- **Ohne Nachrichten** nimmt die Liste mit dem Leerzustand die ganze Breite.
- **API:**
  - `GET …/inbox/conversations` liefert je Unterhaltung die offenen bezahlten Nachrichten mit Frist und Betrag (`openPaid`, aus `inbox.paidFacts`).
  - `GET …/inbox/conversations/:id` liefert dazu den Fan: Mitgliedschaft (über `access.memberOf`), Gesamtumsatz (`memberRevenueOf`), Käufe und Nachrichten (`income.fanCounts`).
  - Neue Routen gibt es nicht.

### Abweichungen vom Bild

- **Reiter «Forum» und «Kanäle» fehlen.** Sie kommen mit Teil 6 und 7. «Postfach» steht allein, mit der Zahl der offenen Unterhaltungen.
- **«Rundnachricht schreiben» fehlt.** Sie kommt mit Teil 5.
- **Einstellungen, E-Mails und Vorlagen** stehen unter den drei Spalten. Das Bild zeigt sie nicht; in der Spalte rechts stehen nur Preis und Frist.
- **«Fan sperren»** steht unten in der Spalte rechts. Das Bild zeigt keinen Ort dafür.
- **Filter:** Neben «Alle», «Bezahlt» und «Unbeantwortet» steht weiter «Frist läuft ab» aus Abschnitt 24.
- **Bild- und Sprachknopf** unter dem Antwortfeld: Es bleibt «Anhang hinzufügen» für jede Datei. Sprachnachrichten gibt es nicht.
- **Lesen:** Wird die neueste Unterhaltung auf einem breiten Bildschirm gleich gezeigt, gilt sie als gelesen und verliert «Neu», wie beim Öffnen.

### Tests

- `pnpm turbo run lint typecheck test` für web, i18n, db und api: 12 von 12 Aufgaben grün. Neu sind:
  - `db` (`inbox.test.ts`, 30): offene bezahlte Nachrichten mit Frist und Betrag, beantwortete fallen weg.
  - `api` (`inbox-studio.test.ts`, 22): `openPaid` von CHF 6.50; der Fan neben der Unterhaltung mit Stufe, Notiz, Gesamtumsatz CHF 18.50, Nachrichten und Käufen; ein Fan ohne Mitgliedschaft zeigt keine.
  - `web` (`inbox/model.test.ts`, 25): früheste Frist, Kalendertage in Zürich, auch über die Umstellung auf Sommerzeit.
- `pnpm format:check`: grün.
- Browser (Chromium, 1440 und 390 px): `postfach`, `studio`, `abnahme/barrierefreiheit` (mit axe) 34 von 34; `folgen`, `onboarding` 16 von 16.
- Zuerst fielen zwei Fälle aus:
  - Bei 1440 px nahm der Titel keinen Fokus, wenn die schon gezeigte Unterhaltung in der Liste gewählt wurde. Behoben.
  - Bei 390 px fand der Test «Beantwortet» zuerst in der verborgenen Liste. Er sucht es jetzt bei der Nachricht.
  - Danach meldete axe «label-content-name-mismatch» für die Zeilen. Der Knopf trägt jetzt nur den Namen (siehe oben).
- Foto-Abläufe `report/postfach` und `report/studio-31`: alle bestanden. Erneuert sind die Fotos von Community, Unterhaltung und Antwort in `24-postfach` und die drei Community-Fotos in `31-studio`.

## Teil 2e: Suche in der Seitenleiste (16.12.2026)

Vorgabe ist das Feld «Suchen» unten in der Seitenleiste auf allen Bildern. Was es findet und wie die Treffer aussehen, zeigen die Bilder nicht. Der Bauplan sagt «Suche über Beiträge, Mitglieder und Zahlungen». Fotos: `bilder/31-studio/suche-1440-aera.jpg` und `suche-390-aera.jpg`.

### Was gebaut ist

- **Feld unten in der Seitenleiste**, wie auf den Bildern. Am Handy steht es zuoberst in «Mehr».
  - Gesucht wird mit der Eingabetaste, ab zwei Zeichen.
  - Ist der Text kürzer, sagt das Feld «Gib mindestens zwei Zeichen ein.».
- **Treffer** stehen an der Stelle des Bereichs: «Suche. Treffer für «…»» und drei Karten mit je bis zu fünf Treffern.
  - **Beiträge:** nach dem Titel, mit Status (Entwurf, Geplant, Veröffentlicht). Ein Klick öffnet den Beitrag im Editor, wie aus «Inhalte». Bei mehr als fünf Treffern öffnet «Alle Beiträge zeigen» die «Inhalte» mit dieser Suche.
  - **Mitglieder:** nach E-Mail-Adresse oder Name, mit Stufe. Ein Klick öffnet «Mitglieder» mit diesem Mitglied gesucht und gewählt. «Alle Mitglieder zeigen» öffnet «Mitglieder» mit der Suche.
  - **Zahlungen:** nach Belegnummer, Fan (Adresse, auch eines Gastes, oder Name) oder Gegenstand (Beitrag, Produkt, Stufe). Angezeigt werden Art, Fan, Datum, Belegnummer und Brutto. Ein Klick öffnet die Zahlung mit ihren Abzügen, wie in «Einnahmen». Bei mehr als fünf Treffern rät ein Satz, genauer zu suchen, weil «Einnahmen» keine Suche hat.
  - Ohne Treffer: «Nichts gefunden» mit einem Hinweis, wonach sich suchen lässt.
  - Karten erscheinen nur für Bereiche, die die Navigation zeigt. Bei ausgeschaltetem Bereich findet die Suche dort auch nichts.
- Die Navigation verlässt die Treffer. Solange sie zu sehen sind, ist kein Bereich als aktuell markiert.
- **API:**
  - `GET /v1/creators/:creatorId/studio/search?q=` liefert je Art fünf Treffer und ob es mehr gibt. Nur das Team erreicht ihn; ab zwei und bis 254 Zeichen.
  - Beiträge kommen über das Mandantenmodell, Mitglieder über die Zugriffsschicht (`membersOf`). Zahlungen kommen über `income.bookings` mit dem neuen Feld `search`: nur Zahlungen, Vergleich mit `strpos` ohne Platzhalter, jede Unterabfrage mit `creator_id`.
  - Die Adresse eines gelöschten Kontos wird nie gefunden (F-15).
  - Neu in der Mandantenmatrix: `GET` und `HEAD`.

### Abweichungen vom Bild

- **Treffer als eigene Ansicht** statt als Liste unter dem Feld. Für eine Liste ist die Seitenleiste mit 236 px zu schmal, und das Bild zeigt keine.
- **Die Suche steht nicht in der Adresse** (`/studio?…`). Ein Neuladen zeigt wieder den Bereich.
- **Andere Studio-Fotos sind nicht erneuert.** Sie zeigen das Feld unten in der Seitenleiste noch nicht.

### Tests

- `pnpm turbo run lint typecheck test` für web, i18n, db und api: 12 von 12 Aufgaben grün. Neu sind:
  - `db` (`income.test.ts`, 18): Suche nach den letzten Stellen der Belegnummer, Produkt, Stufe, Beitrag, Fan in Grossbuchstaben, Gast und Mitglied; «%» findet nichts; leer findet alles.
  - `api` (`studio.test.ts`, 20): Treffer je Art, auch mit Leerzeichen und Grossbuchstaben; nichts von einem anderen Creator; fünf Treffer und «mehr»; zu kurz 400; fremdes Team 404; ohne Anmeldung 401.
  - Mandantenmatrix: 374 von 374.
  - `web` (`studio/model.test.ts`, 26): Länge und Kürzen des Suchtexts, Adresse der Anfrage, Karten je Navigation.
- `pnpm format:check`: grün.
- Browser `e2e/studio-suche.spec.ts` (Chromium, 1440 und 390 px, mit axe): zu kurz, Beitrag und Mitglied, Mitglied öffnen, Beitrag öffnen, bezahlte Nachricht nach Adresse des Fans mit Abzügen, nichts gefunden, zurück über die Navigation.
  - Zuerst fielen zwei Fälle aus, beide Fehler im Test: Der Titel heisst ohne den Punkt, der für Screenreader verborgen ist, und «Mehr» bleibt bei zu kurzem Text offen. Danach 2 von 2.
- Mit `studio`, `abnahme/barrierefreiheit`, `postfach` und `einnahmen` zusammen: 38 von 38.
- Foto-Ablauf `report/studio-31` mit der Suche: 2 von 2.
  - Das erste Foto zeigte «Start» als aktuellen Bereich, obwohl die Treffer zu sehen waren, und zu grosse Namen. Beides ist behoben.

## Teil 3a: Beitrag bearbeiten (17.12.2026)

Vorgabe ist Bild 6 (`06-beitrag-bearbeiten.webp`). Teil 3 ist in drei Stücke geteilt: 3a baut den Editor in drei Spalten mit der Vorschau, 3b den «Sichtbaren Anfang» in Absätzen, 3c die Textauszeichnung (fett, kursiv, Link, Liste). Fotos: `bilder/31-studio/beitrag-bearbeiten-1440-bild-aera.jpg` (Bild links, Aera rechts), `beitrag-bearbeiten-1440-aera.jpg` und `beitrag-bearbeiten-390-aera.jpg`.

### Was gebaut ist

- **Eigene Adresse statt Dialog.** Im Studio öffnet jeder Beitrag den Editor an der Stelle von «Inhalte»: `/studio/inhalte/neu` für einen neuen Beitrag, `/studio/inhalte/<id>` für einen bestehenden. Neu laden und «Zurück» im Browser funktionieren.
  - Den Editor öffnen: «Beitrag schreiben», die Titel in «Inhalte», der Kalender «Geplant», die Suche, die Aufgabe «Ersten Beitrag veröffentlichen» und «Erstellen» in der Kopfleiste.
  - In «Mein Bereich» (Seite im Bearbeitungsmodus) bleibt der Dialog. Dialog und Editor teilen dieselbe Logik (`usePostEditing`) und dieselben Felder, darum prüft der Server dasselbe.
- **Kopf wie auf dem Bild:** Pfad «Inhalte / Beitrag bearbeiten», Titel, dann «Entwurf speichern», «Planen» und «Veröffentlichen» in Pfirsich.
  - Ist ein Zeitpunkt gewählt, heisst der zweite Knopf «Geplant für …» und der dritte «Veröffentlichung planen».
  - Ein veröffentlichter Beitrag hat «Zurück auf Entwurf» statt «Entwurf speichern».
- **Spalte «Inhalt»:**
  - Titel gross, darunter eine Werkzeugleiste: Paywall-Marke, Bilder, Video, Audio, Dateien.
  - Ein Werkzeug wählt die Art des Beitrags, solange er keine Dateien hat. Sonst erklärt ein Satz, warum nicht.
  - Bilder erscheinen gross, sobald sie geprüft sind, danach der Text, die Liste der Dateien mit «Gesperrt» und Beschreibung, und das Feld «Datei hierher ziehen» (auch mit «Datei wählen»).
- **Spalte «Verkauf und Zugang»:**
  - Öffentlich, Für Mitglieder, Einzelkauf, Mitglieder oder Einzelkauf.
  - «Ab Stufe» bedeutet: die gewählte Stufe und jede teurere. «Stufen einzeln wählen» erlaubt jede Auswahl.
  - Einzelpreis mit Währung.
  - «Milchglas-Vorschau» als Schalter. Ausgeschaltet wählt man zwischen «Nur den Titel» und «Nichts, der Beitrag bleibt verborgen».
  - Stärke als Regler mit drei Rasten, daneben der Name der Stufe (F-90).
  - Sichtbarer Anfang: kein, kurzer oder langer Anriss, wie bisher.
  - Ändert man Stärke oder Anfang, gilt ein eigenes Milchglas für diesen Beitrag. «Milchglas der Seite verwenden» nimmt es zurück.
  - «Weitere Einstellungen» enthält: Art, früherer Zugang über die Regeln der Seite, die Worte auf dem Milchglas, Schlagwörter, Sammlungen, E-Mail an Follower, Vorlage und Löschen.
- **Spalte «So sehen es Nicht-Mitglieder»:**
  - Die Karte der Fan-Ansicht, berechnet wie auf dem Server (`guestPreview`): Badge, Datum, freier Text, offene Bilder, gesperrte Bilder verschwommen, Milchglas mit dem günstigsten Weg hinein.
  - Gesperrter Text kommt nie in die Vorschau.
  - «Freischalten» und «Mitglied werden» führen in der Vorschau nirgends hin.
  - Mit «Handy» wird die Karte schmal (340 px), mit «Desktop» so breit wie die Spalte.
- **Planen:** Ein Dialog fragt nach Datum und Uhrzeit.
  - Ohne Zeit sagt er «Wähle Datum und Uhrzeit.».
  - Schliessen oder «Abbrechen» stellt den alten Zeitpunkt wieder her.
  - «Nicht mehr planen» erscheint, wenn schon einer gesetzt war.
- **Speichern:**
  - Ein Entwurf bleibt im Editor; der Beitrag wird neu vom Server geladen, und der Fokus bleibt auf «Entwurf speichern».
  - Ein neuer Beitrag bekommt beim ersten Speichern seine Adresse, ohne dass der Editor neu startet.
  - Veröffentlichen und Planen führen zurück zu «Inhalte».
- **Ungespeicherte Änderungen:**
  - Wer den Editor über die Navigation, den Pfad, «Zurück» im Browser, die Kopfleiste oder einen anderen Modus verlässt, sieht «Änderungen verwerfen?».
  - «Weiter bearbeiten» hat den Fokus und bleibt.
  - Schliessen oder neu laden des Tabs fragt der Browser selbst.

### Abweichungen vom Bild

- **Stärke ohne Prozent:** Es gibt drei Stufen, weil der Server genau drei verschwommene Fassungen rechnet (PRD M-7). Frage F-90 mit Vorschlag.
- **Fehlt noch:**
  - «Früher Zugang für Studio-Pass» und «Rundnachricht an Mitglieder» folgen mit Teil 5.
  - «Im Forum ankündigen» folgt mit Teil 6.
  - Bis dahin stehen diese Felder nicht im Editor.
- **«Sichtbarer Anfang: 2 Absätze»** kommt mit Teil 3b. Bis dahin gibt es die drei Längen der Seite (F-44).
- **Fett, kursiv, Link und Liste** in der Werkzeugleiste kommen mit Teil 3c. Sie brauchen ein Format für ausgezeichneten Text, das Seite, E-Mail und Suchmaschinen sicher darstellen.
- **Text der Vorschau:** Sie zeigt den Wortlaut der Fan-Ansicht («Einzeln für CHF 9», «Freischalten»), nicht den Wortlaut des Bildes («Für CHF 9.00 freischalten», «Oder Mitglied werden ab CHF 12.00»). So sieht man, was Fans wirklich sehen. Wie auf der Seite nennt die Karte nur den günstigsten Weg hinein.
- **Ab Stufe:** Die Auswahl wird als Liste der Stufen gespeichert. Eine Stufe, die später dazukommt, öffnet den Beitrag darum nicht von selbst. Bei nur einer Stufe heisst die Wahl «Alle Mitglieder» statt des Namens der Stufe.
- **Titel und Text** haben ihre Beschriftungen nur für Screenreader, wie auf dem Bild ohne sichtbare Beschriftung.
- **Bei 1180 bis 1320 px** steht die Vorschau unter den beiden ersten Spalten, darunter alles in einer Spalte.

### Tests

- `pnpm turbo run lint typecheck test` für web und i18n: 6 von 6 Aufgaben grün.
  - web 486 Tests, i18n 11.
  - Neu: `studio/editor.test.ts` (15): Verkaufswahl, «Ab Stufe», eigenes Milchglas, Vorschau für Gäste (öffentlich, für Mitglieder, Einzelkauf, Marke, verborgen, gesperrter Text nie in der Vorschau).
  - Neu in `studio/model.test.ts` (28): Adressen des Editors hin und zurück.
- `pnpm format:check`: grün.
- Browser `e2e/beitrag-editor.spec.ts` (Chromium, 1440 und 390 px, mit axe), 4 von 4. Geprüft werden:
  - Vorschau leer, öffentlich und hinter Milchglas.
  - Die Vorschau führt nirgends hin.
  - Stärke, eigenes Milchglas und zurück, verborgen, Handy.
  - Entwurf bleibt mit Fokus, Adresse und Neuladen.
  - Warnung beim Verlassen, Veröffentlichen.
  - Planen ohne Zeit, Verwerfen, Planen in zwei Tagen, «Geplant».
  - Bild über die Werkzeugleiste und Hinweis bei zweiter Art.
  - Bei den ersten Läufen fielen Fälle aus. Fast alle waren Fehler im Test: Selektoren, die zweimal trafen; der Kauf über den Einzelpreis ist günstiger als die Stufe; Playwright klickt keine Knöpfe mit `aria-disabled`.
  - Ein Fehler lag im Produkt: Nach dem ersten Speichern eines neuen Beitrags startete der Editor neu und verlor den Fokus. Das ist behoben.
- Angepasst: `studio.spec.ts` und `studio-suche.spec.ts` öffnen den Editor statt des Dialogs. Zusammen mit dem Editor 14 von 14.
- Bestehende Beitrags-Tests von «Mein Bereich» (`beitraege`, `sammlungen`, `mein-bereich`, `milchglas`, `veroeffentlichen`, `kommentare`) nach dem Umbau des Dialogs: 60 von 60.
- `abnahme/barrierefreiheit` geht jetzt auch durch den leeren Editor: grün. Die beiden Editor-Tests stehen in `abnahme/seiten.ts`.
- Foto-Ablauf `report/studio-31` mit dem Editor: 2 von 2.
  - Im ersten Foto war der Titel abgeschnitten, «Veröffentlichen» schwarz statt Pfirsich und die mittlere Spalte zu eng. Alles ist behoben.

## Teil 3b: Sichtbarer Anfang in Absätzen (17.12.2026)

Vorgabe ist das Feld «Sichtbarer Anfang: 2 Absätze» auf Bild 6. Foto: `bilder/31-studio/beitrag-bearbeiten-1440-bild-aera.jpg` (neu aufgenommen, jetzt mit «2 Absätze»), dazu `beitrag-bearbeiten-1440-aera.jpg` und `-390-aera.jpg`.

### Was gebaut ist

- **Drei neue Längen** neben «Kein Anriss», «Kurz» (etwa 200 Zeichen) und «Lang» (etwa 500 Zeichen) aus F-44: «1 Absatz», «2 Absätze», «3 Absätze».
  - Sie stehen im Editor des Studios (Auswahl «Sichtbarer Anfang») und im Milchglas der Seite in «Mein Bereich».
  - Sie gelten je Seite und je Beitrag, wie die bisherigen Längen.
- **Absatz** heisst dasselbe wie auf der Seite: Text zwischen leeren Zeilen. Ein einfacher Zeilenumbruch bleibt im Absatz.
- **Der letzte Absatz bleibt immer gesperrt.** Ein Text aus zwei Absätzen zeigt bei «3 Absätze» nur den ersten; ein Text aus einem Absatz zeigt nichts. So wird ein Beitrag nie ganz frei, nur weil er kurz ist.
- Anders als bei «Kurz» und «Lang» gilt keine Grenze bei der Hälfte des Texts: Die Absätze sind gezählt und ganz, und die Vorschau im Editor zeigt, was frei ist.
- **Mit Paywall-Marke** gilt weiter die Marke (V-3, M-2).
- **Auf dem Server:** Der Anriss wird wie bisher bei jeder Auslieferung geschnitten (`refusedBody`). Der Rest verlässt den Server nie, auch nicht in der E-Mail an Follower. Die Platzhalterzeilen stehen für die Länge des Rests.
- **Datenbank:** Migration `20261217090000_anriss_absaetze` ergänzt den Typ `teaser_length` um `paragraphs1` bis `paragraphs3`. Bestehende Einstellungen bleiben, wie sie sind.

### Abweichungen vom Bild

- Die Auswahl ist eine Liste statt eines Eingabefelds. So kommen nur Werte zustande, die der Server kennt.

### Tests

- `pnpm turbo run lint typecheck test` für domain, db, api, worker, web und i18n: 18 von 18 Aufgaben grün.
  - domain 638 Tests, db 664, api 1148, worker 312, web 487, i18n 11.
  - Neu in `domain` (`posts/teaser.test.ts`, 16):
    - ein, zwei und drei Absätze, getrennt wie auf der Seite;
    - der letzte Absatz bleibt gesperrt;
    - leere Zeilen am Anfang oder Ende zählen nicht;
    - keine Grenze bei der Hälfte;
    - Länge des Rests, auch mit Emoji;
    - die Marke geht vor.
  - Neu in `api` (`posts.test.ts`, Test zu F-44): Ein Gast bekommt genau zwei Absätze; der dritte und vierte stehen nirgends in der Antwort. Die Einstellung «3 Absätze» der Seite wird gespeichert.
  - Neu in `web` (`studio/editor.test.ts`, 16): Die Vorschau zeigt zwei Absätze und nie den letzten.
- `pnpm format:check`: grün, nachdem eine Testdatei formatiert war.
- Browser `e2e/beitrag-editor.spec.ts` (Chromium, 1440 und 390 px, mit axe) mit dem neuen Schritt «2 Absätze» und «Kein Anriss»: 4 von 4.
- Browser `e2e/milchglas.spec.ts` (Milchglas der Seite mit den sechs Längen): 8 von 8.
- Foto-Ablauf `report/studio-31`: 2 von 2.

## Teil 3c: Fett, kursiv, Link und Liste (17.12.2026)

Vorgabe sind die Knöpfe B, I, Link und Liste in der Werkzeugleiste von Bild 6. Foto: `bilder/31-studio/beitrag-bearbeiten-1440-aera.jpg`, `-1440-bild-aera.jpg` und `-390-aera.jpg` (neu aufgenommen, jetzt mit «**von links**» fett in Text und Vorschau).

### Entscheid zum Format

Die PRD kennt kein Textformat. Bild 6 zeigt die vier Knöpfe, und F-87 verlangt, die Funktionen der Bilder zu bauen. Gewählt ist ein kleiner Teil von Markdown, der im bestehenden Text steht:

- `**fett**` und `*kursiv*`, je innerhalb einer Zeile;
- `[Text](https://…)`, nur für Adressen mit http oder https;
- Zeilen, die mit `- ` (oder `• `) beginnen, bilden eine Liste;
- ein Backslash zeigt ein Zeichen, wie es ist (`\*`).

Warum so: Die Paywall-Marke `[Ab hier gesperrt]`, der «Sichtbare Anfang» (F-44 und Teil 3b), die Längengrenzen und die Suche arbeiten weiter auf dem Text, ohne neues Feld und ohne Migration. Bestehende Texte lesen sich wie vorher; ein einzelner Stern zwischen Leerzeichen («5 * 3») bleibt ein Stern.

### Was gebaut ist

- **Lesen (`packages/domain/src/posts/text.ts`):**
  - `parseText` macht aus dem Text Absätze und Listen mit Auszeichnungen.
  - `plainText` gibt den Text ohne Zeichen, mit «• » vor Listenpunkten und auf Wunsch der Adresse hinter dem Linktext.
  - `closeOpenMarks` nimmt offene Zeichen und angeschnittene Links am Ende eines nach Zeichen geschnittenen Anrisses weg.
- **Nie rohes HTML:**
  - Die Seite baut React-Elemente (`PostText`). Links haben `rel="nofollow ugc noopener noreferrer"` und öffnen in einem neuen Tab.
  - Die E-Mail an Follower maskiert jeden Teil (`postTextHtml`); ihr Textteil nutzt `plainText` mit Adressen.
  - Die Kurztexte im Entdecken-Feed nutzen `plainText`.
  - Eine Adresse ohne http oder https (etwa `javascript:`) wird nie ein Link, auch nicht in Text, der von Hand getippt ist.
- **Schreiben (`apps/web/src/components/page/marks.ts`):**
  - «Fett» und «Kursiv» setzen die Zeichen um die Auswahl oder nehmen sie weg; Leerzeichen am Rand bleiben draussen; ohne Auswahl steht der Cursor zwischen den Zeichen.
  - «Liste» macht die berührten Zeilen zu Listenpunkten und wieder zurück.
  - «Link einfügen» öffnet einen Dialog mit «Text des Links» (vorbelegt mit der Auswahl) und «Adresse». Fehlt `https://`, wird es ergänzt; Klammern in der Adresse werden kodiert, damit der Link ganz bleibt.
  - Tasten: Ctrl oder ⌘ mit B, I und K.
  - Nach jedem Werkzeug steht der Fokus wieder im Text, mit der neuen Auswahl.
- **Wo die Knöpfe stehen:** im Editor des Studios vorne in der Werkzeugleiste, wie auf Bild 6; im Beitragsdialog von «Mein Bereich» unter dem Textfeld.
- **Unverändert:** Die Prüfung im Admin zeigt den Text mit seinen Zeichen, so wie er geschrieben wurde. Der Suchindex bleibt, wie er war.

### Abweichungen vom Bild

- Die Knöpfe zeigen nicht an, ob die Auswahl schon fett oder kursiv ist; ein zweiter Klick nimmt das Zeichen wieder weg.
- Im Textfeld stehen die Zeichen sichtbar (`**von links**`). Die Vorschau daneben zeigt das Ergebnis.
- Bei 1440 px ist die mittlere Spalte schmal, deshalb bricht die Werkzeugleiste in zwei Zeilen um.

### Tests

- Neu in `domain` (`posts/text.test.ts`): Lesen, Escapes, Links nur mit http(s), Listen, `plainText` und offene Zeichen im Anriss. Der Ordner `posts` hat 82 von 82 Tests grün.
- Neu in `email` (`email.test.ts`): fett, kursiv, Link und Liste kommen maskiert in die Mail, ein `javascript:`-Link bleibt Text. Das Paket hat 123 von 123 Tests grün.
- In `api` (`discover.test.ts`): Der Kurztext im Feed zeigt keine Zeichen. 15 von 15.
- Neu in `web` (`page/marks.test.ts`, 14): Setzen und Wegnehmen von fett und kursiv, Unterschied zwischen `*` und `**`, Zeilen einzeln, Adressen lesen und ablehnen, Links mit Klammern, Listen hin und zurück.
- `pnpm turbo run test` für domain, email, ui, web und worker: domain 646, email 123, ui 65, web 501, worker 312, alle grün. Dazu `lint typecheck test` für api, db und i18n: 9 von 9 Aufgaben grün (api 1148, db 664, i18n 11).
- `pnpm format:check`: grün.
- Browser `e2e/beitrag-editor.spec.ts`, neuer Ablauf «formats the text …», bei 1440 und 390 px mit axe:
  - fett per Knopf, weg und wieder mit Ctrl+B;
  - kursiv mit Ctrl+I;
  - der Link-Dialog lehnt `javascript:` ab und ergänzt `https://`;
  - Liste;
  - die Vorschau zeigt `strong`, `em`, `li`;
  - nach dem Veröffentlichen zeigt die Seite für Fans dasselbe, und der Link hat `rel="nofollow ugc noopener noreferrer"`.
  - Zusammen mit `studio.spec.ts` und `studio-suche.spec.ts`: 16 von 16.
- Browser `e2e/beitraege.spec.ts` und `e2e/milchglas.spec.ts` (Beitragsdialog in «Mein Bereich», Anriss): 20 von 20.
- Foto-Ablauf `report/studio-31`: 2 von 2.

## Teil 4a: Rabattcodes (17.12.2026)

Teil 4 (Aktionen, PRD E-10) ist in drei Stücke geteilt: 4a Rabattcodes in Prozent, 4b Codes mit Probezeit, 4c «Gratis-Monat schenken». Die Regeln stehen in F-92 (Antworten von Alexander vom 17.12.2026). Vorgabe für das Aussehen ist die Karte «Aktionen» auf Bild 8. Fotos:
- `bilder/31-studio/angebote-1440-aera.jpg`, `-1440-bild-aera.jpg` und `-390-aera.jpg` (neu, jetzt mit zwei Codes);
- `bilder/31-studio/aktionscode-1440-aera.jpg` und `-390-aera.jpg` (neu: «Mitglied werden» mit eingelöstem Code).

### Was gebaut ist

- **Daten (`promo_codes`, Migration `20261217200000_aktionscodes`):**
  - Ein Code hat 5 bis 100 % Rabatt für 1 bis 12 Monate oder solange die Mitgliedschaft läuft. Er gilt für eine Stufe oder alle bezahlten Stufen, mit «Gültig bis» und auf Wunsch höchstens so vielen Einlösungen.
  - Die Bedingungen eines Codes ändern sich nie (Trigger, AE037). Ein Code kann nur beendet werden, nie gelöscht.
  - `subscriptions.promo_code_id` wird beim Beitreten gesetzt und bleibt (AE022).
  - Der Trigger `subscriptions_promo_check` (AE038) prüft beim Beitreten: Der Code läuft, passt zur Stufe und ist nicht aufgebraucht. Es zählt jede Mitgliedschaft mit dem Code, die nicht abgelaufen ist, also auch eine offene Zahlung. Er prüft auch «nur für neue Mitglieder» bei angemeldeten Fans. Gäste prüft die API über ihre E-Mail-Adresse.
- **Stripe:**
  - Ein Gutschein (Coupon) je Kombination von Prozent und Dauer: `aera-promo-{prozent}-{monate|forever}`.
  - Der Checkout bekommt `discounts` und `payment_method_collection: 'always'`, damit auch bei 100 % eine Zahlungsart hinterlegt ist.
  - Gerundet wird wie bei Stripe: `Math.round(betrag × (100 − prozent) / 100)`.
- **100 %:** Rechnungen über null buchen nichts im Kontobuch. Der Worker (`coverFreeInvoice`) startet oder verlängert die Mitgliedschaft ohne Zahlung, ohne Buchung und ohne Gebühr.
- **API:**
  - `GET/POST /v1/creators/:id/promo-codes` und `POST …/:promoId/end`, nur für den Creator.
  - `POST …/promo-codes/check` öffentlich, damit auch Gäste prüfen können. Es ist je Adresse begrenzt (`PROMO_CHECKS_PER_IP_PER_HOUR`, Vorgabe 30), damit niemand Codes errät.
  - Der Beitritt nimmt `promoCode` und gibt `promo` mit dem Preis zurück.
  - Die Antworten nennen den Grund: unbekannt, beendet, abgelaufen, andere Stufe, aufgebraucht, nicht neu.
- **Studio («Angebote»):**
  - Karte «Aktionen» mit Code, Angebot und Dauer, Gültigkeit (bis …, laufend, beendet, abgelaufen, aufgebraucht), Einlösungen und «Beenden» mit Rückfrage.
  - Dialog «Aktion anlegen» mit Code, Rabatt, Dauer, Stufe, «Gültig bis» und «Höchstens einlösbar». Ein falsches Feld bekommt den Fokus.
  - Unter 600 px steht jeder Code in zwei Zeilen.
- **Seite («Mitglied werden»):**
  - Feld «Aktionscode» mit «Einlösen». Danach steht der Preis als «Du bezahlst CHF 9.60 statt CHF 12 im Monat.» da.
  - Angemeldete Fans kommen sonst direkt zur Zahlung; dort führt «Aktionscode eingeben» zurück zum Feld.
- **Konto («Mitgliedschaften»):** «WINTER20: 20 % Rabatt bis …». Die nächste Zahlung steht mit Rabatt da.
- **Einnahmen:** Der wiederkehrende Umsatz zählt den bezahlten Betrag, nach einem Stufenwechsel den Listenpreis abzüglich Rabatt.

### Entscheide in diesem Teil

- **Rabatt bei Kündigung:** Er wird nicht angeboten, solange ein Aktionsrabatt läuft. Stripe hält je Mitgliedschaft nur einen Gutschein; der Rabatt bei Kündigung würde den Aktionsrabatt ersetzen.
- **Stufenwechsel:** Ein Wechsel der Stufe behält den Aktionsrabatt bis zu seinem Ende.
- **Jährlich:** Bei einer jährlichen Mitgliedschaft gilt der Rabatt für die erste Jahreszahlung. Die nächste Jahreszahlung hat ihn nur, wenn der Code «solange die Mitgliedschaft läuft» gilt; so rechnet auch Stripe.

### Abweichungen vom Bild

- Auf Bild 8 steht «Aktionen» rechts neben «Produkte» unter «Trinkgeld». Hier ist es so, wenn der Shop eingeschaltet ist; sonst geht die Karte über die ganze Breite.
- Jede Zeile hat zusätzlich «Beenden», und unter dem Angebot steht die Dauer.
- Die Probezeit (`PROBE7` auf dem Bild) folgt in Teil 4b.

### Tests

- Neu in `domain` (`payments/promos.test.ts`, 6): Code normalisieren, Bedingungen, Ende des Rabatts, Ablehnungsgründe, gerundeter Betrag.
- Neu in `db` (`promos.test.ts`, 7):
  - Codes anlegen, auflisten und beenden; doppelter Code.
  - Bedingungen und Löschen gesperrt; Prüfungen der Tabelle; kein TRUNCATE.
  - Beitreten mit Code; der Code bleibt; andere Stufe, beendet oder abgelaufen wird abgelehnt.
  - Höchstzahl mit offenen Zahlungen, Gästen und abgelaufenen Mitgliedschaften.
  - «nur neue Mitglieder» für Nutzer und Gäste.
  - 100 % ohne Buchung.
  - Wiederkehrender Umsatz nach Stufenwechsel und nach dem Rabatt bei Kündigung.
- Neu in `api` (`promos.test.ts`, 7):
  - Studio: anlegen, auflisten, beenden, Fehler.
  - Prüfen mit allen Gründen und Zuständen; Grenze je Adresse.
  - Beitreten mit Code, auch jährlich; Ansicht für Mitglieder.
  - Gäste, die schon Mitglied waren; Wettlauf um die letzte Einlösung.
  - Dazu die Mandantenmatrix mit den neuen Routen (Marker 92).
- Neu in `worker` (`memberships.test.ts`, 3):
  - 100 % ohne Buchung, mit «CHF 0.00» in der Willkommensmail und gedeckter Verlängerung.
  - 50 % gebucht, mit dem richtigen Betrag in der Mail.
  - Eine freie Rechnung in anderer Währung bleibt zur Prüfung von Hand.
- Neu in `web`: `studio/promos.test.ts` (4) und `page/join.test.ts` (erweitert, 12).
- `pnpm turbo run lint typecheck test`: 28 von 28 Aufgaben grün.
  - db 671, Zweige 91.12 %; api 1168, 92.81 %; worker 315, 90.06 %.
  - domain 662, payments 143, access 101, web 524.
- `pnpm format:check`: grün.
- Browser `e2e/aktionen.spec.ts` bei 1440 und 390 px mit axe:
  - Der Creator legt WINTER20 an (20 % auf «Fan», 3 Monate, höchstens 50). Ein falscher Code und ein doppelter werden am Feld gemeldet.
  - Ein angemeldeter Fan geht zurück zum Code und sieht einen unbekannten Code abgelehnt. Er sieht «Du bezahlst CHF 4 statt CHF 5 im Monat.», zahlt CHF 4.00 und ist Mitglied.
  - Unter «Mitgliedschaften» stehen der Code und «mit 20 % Rabatt».
  - Das Studio zählt «1 von 50 Einlösungen». «Beenden» beendet den Code.
  - 2 von 2.
- Ganzer Browser-Lauf (Chromium, 1440 und 390 px): 320 von 320 grün (22.4 min).
- Foto-Ablauf `report/studio-31`: 2 von 2.

## Teil 4b: Codes mit Probezeit (17.12.2026)

Regeln aus F-92, Punkt 3 (Antwort von Alexander vom 17.12.2026): Der Fan gibt eine Zahlungsart an, bezahlt nichts und hat sofort vollen Zugang. 3 Tage vor dem Ende kommt eine E-Mail. Danach wird abgebucht, ausser der Fan hat gekündigt. Je Fan und Seite gibt es eine Probezeit. Fotos:
- `bilder/31-studio/angebote-1440-aera.jpg`, `-1440-bild-aera.jpg` und `-390-aera.jpg` (erneuert, jetzt mit `PROBE14`);
- `bilder/31-studio/probezeit-1440-aera.jpg` und `-390-aera.jpg` (neu: «Mitglied werden» mit eingelöstem Probezeit-Code).

### Was gebaut ist

- **Daten (Migration `20261217230000_probezeit`):**
  - `promo_codes.kind` ist `percent` oder `trial`. Ein Code mit Probezeit hat 1 bis 30 Tage (`trial_days`) und weder Prozent noch Monate; die Prüfung `promo_codes_terms` hält das fest. Die Bedingungen bleiben unveränderlich (Trigger wie in 4a, jetzt mit Art und Tagen).
  - `subscriptions.trial_ends_at` hält das Ende der Probezeit, wie Stripe es meldet. `trial_mailed_at` hält fest, dass die Erinnerung verschickt ist; sie geht nur mit einer Probezeit (`subscriptions_trial_mailed`).
  - «Eine Probezeit je Fan und Seite» folgt aus «nur für neue Mitglieder» (Trigger AE038 und API, wie in 4a).
- **Stripe:**
  - Checkout mit `subscription_data.trial_period_days`, `trial_settings.end_behavior.missing_payment_method: 'cancel'` und `payment_method_collection: 'always'`. Mit gespeicherter Zahlungsart (TWINT oder Karte) bekommt das Abo dieselben Angaben.
  - `trialing` heisst bei Aera «aktiv». Die erste Rechnung über null läuft wie bei 100 % über `coverFreeInvoice`: Die Mitgliedschaft beginnt ohne Buchung und ohne Gebühr, der Zugang gilt bis zum Ende der Probezeit.
  - Am Ende bucht Stripe den vollen Preis als gewöhnliche Verlängerung. Schlägt sie fehl, greift die Zahlungsrettung wie bei jeder Verlängerung.
  - Stripe behält `trial_end` auch nach der Probezeit. Meldet Stripe keine Probezeit mehr (ein anderer Stand als `trialing` oder `incomplete`), endet sie für Aera spätestens jetzt, auch wenn die Uhr von Aera das geplante Ende noch nicht erreicht hat.
- **Erinnerung:**
  - Worker-Auftrag `trials` alle 15 Minuten (Planer `payments-trials`). Er schickt die E-Mail «Deine Probezeit bei … endet bald» an alle, deren Probezeit in den nächsten `TRIAL_REMINDER_DAYS` Tagen endet (Vorgabe 3, höchstens 30; Konfiguration, wie in CLAUDE.md für Fristen verlangt).
  - Gekündigte Mitgliedschaften bekommen keine Erinnerung. Jede Mitgliedschaft bekommt sie höchstens einmal (Job-ID und `trial_mailed_at`).
  - Die Willkommensmail sagt bei einer Probezeit «Deine Probezeit läuft bis …» und «Erste Zahlung am …: … Kündigst du vorher, bezahlst du nichts.» Beide Mails gibt es in de-CH und en.
- **API:**
  - «Aktion anlegen» nimmt `kind` und `trialDays`. «Prüfen» und «Beitreten» geben Art und Tage zurück; der Preis nach der Probezeit ist der volle Preis.
  - Die Ansicht unter «Mitgliedschaften» hat `trial: { until }`.
- **Studio («Angebote»):** Im Dialog «Aktion anlegen» wählt der Creator «Rabatt» oder «Probezeit». Bei «Probezeit» ersetzt das Feld «Tage» (1 bis 30, Vorgabe 7) die Felder für Rabatt und Dauer. In der Liste steht «14 Tage gratis auf alle Stufen», darunter «mit Zahlungsart, danach voller Preis».
- **Seite («Mitglied werden»):** «PROBE14: 14 Tage gratis testen. Du gibst eine Zahlungsart an und bezahlst erst danach. Kündigst du vorher, bezahlst du nichts.» Darüber steht «14 Tage gratis, danach CHF 12 im Monat.»
- **Konto («Mitgliedschaften»):** «Probezeit bis …. Kündigst du vorher, bezahlst du nichts.» und «Erste Zahlung am …: CHF 5 im Monat». Nach der Probezeit steht wieder «Nächste Zahlung am …».

### Entscheide in diesem Teil

- **In der Probezeit:** Kündigen geht und wirkt auf das Ende der Probezeit, es wird also nichts abgebucht. Pausieren, Stufe oder Zeitraum wechseln und der Rabatt bei Kündigung werden nicht angeboten («In der Probezeit kannst du nicht pausieren.», «Erst nach der Probezeit»). Eine Pause oder ein Wechsel würde bei Stripe die Probezeit beenden oder verschieben, und ein Rabatt auf «nichts» ergibt keinen Sinn.
- **Kurze Probezeit:** Dauert sie höchstens so lange wie die Frist der Erinnerung (zum Beispiel 2 Tage), geht die Erinnerung beim nächsten Lauf des Auftrags hinaus, also gleich nach dem Beitreten.
- **Rabatt und Probezeit schliessen sich aus.** Ein Code ist entweder das eine oder das andere (F-92, Punkt 1). Eine Mitgliedschaft hat höchstens einen Code.

### Abweichungen vom Bild

- Auf Bild 8 heisst der Code `PROBE7`; im Foto steht `PROBE14`. Namen und Zahlen auf den Bildern sind Beispiele.
- Im Dialog «Mitglied werden» steht bei einer Probezeit weiter «Kündigen kannst du jederzeit, auf das Ende der bezahlten Zeit.» Der Satz stimmt (gekündigt wird auf das Ende der Probezeit), passt aber nicht genau. Ein eigener Satz für die Probezeit wäre besser; die Vorlage hat keinen.

### Tests

- `domain`: Bedingungen je Art, `inTrial`, `trialReminderDue`, keine Pause, kein Wechsel und kein Rabatt bei Kündigung in der Probezeit (665 Tests, Zweige 97.39 %).
- `db`: Codes mit Probezeit anlegen und Prüfungen der Tabelle, `trialsEnding`, `markTrialMailed` (674, Zweige 91.14 %).
- `payments`: Tage an Stripe, `trial_end` lesen, Ende der Probezeit nach dem Stand bei Stripe, Ersatz-Anbieter mit `startTrial` (146, Zweige 95.9 %).
- `email`: Willkommensmail mit Probezeit und Erinnerung, de-CH und en (124).
- `config`: `TRIAL_REMINDER_DAYS` (82).
- `worker`: Beitreten mit Probezeit (ganzer Ablauf mit Erinnerung, nur einmal); gekündigt, niemand, noch nicht fällig; Fehler beim Verschicken (318, Zweige 90.12 %).
- `api`: Code mit Probezeit anlegen, prüfen, einlösen; in der Probezeit Pause 409 `trial`, kein Rabatt bei Kündigung, Wechsel 409 `trial`, Kündigung auf das Ende der Probezeit; ein zweiter Versuch wird als `promo_not_new` abgelehnt (1170, Zweige 92.84 %).
- `web`: `studio/promos.test.ts` mit Probezeit, `page/join.test.ts`, `memberships/model.test.ts` (525).
- `pnpm turbo run lint typecheck test`: 42 von 42 Aufgaben grün. `pnpm format:check`: grün.
- Browser `e2e/aktionen.spec.ts` bei 1440 und 390 px mit axe, neu «a trial code opens the tier for free days, reminds before their end and then charges»:
  - Der Creator legt TESTEN an (2 Tage); 31 Tage werden am Feld abgelehnt.
  - Der Fan löst den Code ein, sieht «2 Tage gratis, danach CHF 5 im Monat.», hinterlegt eine Zahlungsart und ist Mitglied. Bei Stripe steht das Abo auf `trialing` mit einer Rechnung über 0.
  - Willkommensmail mit Probezeit; unter «Mitgliedschaften» «Probezeit bis …» und «Erste Zahlung am …: CHF 5 im Monat».
  - Der Auftrag `trials` schickt die Erinnerung «am … bezahlst du CHF 5.00 im Monat».
  - Die Uhr von Stripe springt ans Ende: Rechnungen 0 und 500 bezahlt, die Probezeit verschwindet aus der Ansicht, «Nächste Zahlung am …» steht da. Das Studio zählt «1 Einlösung».
  - 4 von 4 (beide Tests der Datei bei beiden Breiten).
- Ganzer Browser-Lauf (Chromium, 1440 und 390 px): 322 von 322 grün (19.7 min).
- Foto-Ablauf `report/studio-31`: 2 von 2.

## Teil 4c: Gratis-Monat schenken (17.12.2026)

Regeln aus F-92, Punkt 4 (Antwort von Alexander vom 17.12.2026): «Zahlung verschieben». Die nächste Zahlung rückt einen Monat nach hinten, der Zugang läuft weiter. Bei einer Jahresmitgliedschaft kommt ein Monat dazu. Das geht nur für Mitglieder, die gerade bezahlen, also nicht pausiert und nicht in der Zahlungsrettung. Das Mitglied bekommt eine E-Mail. Es fliesst kein Geld, und es fällt keine Gebühr an. Fotos:
- `bilder/31-studio/mitglieder-1440-aera.jpg`, `-1440-bild-aera.jpg` und `-390-aera.jpg` (erneuert, jetzt mit «Gratis-Monat schenken» wie auf Bild 11);
- `bilder/31-studio/gratis-monat-1440-aera.jpg` und `-390-aera.jpg` (neu: die Rückfrage vor dem Schenken).

### Was gebaut ist

- **Regeln (`domain`):**
  - `giftProblem` lehnt in dieser Reihenfolge ab: nicht aktiv, offene Zahlungsrettung, in der Probezeit, gekündigt, Pause oder Wechsel geplant.
  - `giftedDue` rechnet einen Kalendermonat auf die fällige Zahlung, bei Monats- wie bei Jahresmitgliedschaften (`GIFT_MONTHS = 1`).
  - Während eines geschenkten Monats (`inGift`) gibt es keine Pause, keinen Wechsel und keinen Rabatt bei Kündigung. Kündigen geht.
- **Daten (Migration `20261218090000_gratis_monat`):**
  - `subscriptions.gift_until` hält das Ende des geschenkten Monats, wie Stripe es meldet.
  - Die Tabelle `subscription_gifts` hält jedes Geschenk fest: wer es gab, die Zahlung vorher (`due_before`) und nachher (`due_after`). Sie wird nur ergänzt (Trigger gegen Ändern, Löschen und `TRUNCATE`).
  - Eine Zahlung wird höchstens einmal verschoben (eindeutig je Mitgliedschaft und `due_before`). `due_after` liegt immer nach `due_before`.
- **Stripe:**
  - `subscriptions.update` mit `trial_end` auf den neuen Tag, `proration_behavior: 'none'` und dem Vermerk `aera_gift_until` in den Metadaten. So verschiebt Stripe laut Dokumentation den Abrechnungstag.
  - Das Abo steht bis dahin auf `trialing`, bei Aera «aktiv». Stripe stellt dazu eine bezahlte Rechnung über 0 aus. Der Worker deckt sie wie jede Rechnung über 0 (`coverFreeInvoice`): Der Zugang gilt bis zum neuen Tag, ohne Buchung und ohne Gebühr.
  - Am neuen Tag bucht Stripe den vollen Preis als gewöhnliche Verlängerung.
  - Am Vermerk erkennt Aera, dass es ein Geschenk ist und keine Probezeit. `trial_ends_at` bleibt unverändert, und es geht keine Erinnerung «Deine Probezeit endet bald» hinaus.
  - Der Schlüssel für Wiederholungen hängt an der fälligen Zahlung (`membership/<id>/gift/<Tag>`). Ein wiederholter Klick fragt Stripe also nur einmal.
- **API:**
  - `POST /v1/creators/:creatorId/members/:userId/gift` für das Team der Seite (Zugriffsprüfung über `actsFor`, Mandanten-Matrix ergänzt).
  - Sie hält dieselbe Sperre wie die Aktionen des Mitglieds und den Worker (`membershipLockKey`). Danach fragt sie Stripe, übernimmt den Stand, hält das Geschenk fest und schickt die E-Mail.
  - Höchstens 30 Geschenke je Person und Stunde. Gründe für eine Ablehnung (409): `not_active`, `recovery`, `trial`, `canceling`, `scheduled`, `no_membership`, `page_closing`, `tier_closing`, `action_running`.
  - Die Ansicht eines Mitglieds im Studio hat `gift` (geht es jetzt, sonst warum nicht; die fällige Zahlung und wohin sie rückt; ein laufender geschenkter Monat) und `gifts` (die Geschenke, das neueste zuerst).
  - Die Ansicht unter «Mitgliedschaften» hat `gift: { until }`.
- **E-Mail:** «{Seite} schenkt dir einen Monat» mit «… schenkt dir einen Monat deiner Mitgliedschaft in der Stufe «Fan». Alles bleibt für dich offen, und deine nächste Zahlung verschiebt sich auf den …» und «Nächste Zahlung am …: CHF 5.00 im Monat». Beide Texte gibt es in de-CH und en.
- **Studio («Mitglieder», Bild 11):**
  - In der Spalte rechts steht unter «Verlauf» die Schaltfläche «Gratis-Monat schenken», neben «Nachricht schreiben».
  - Vor dem Schenken fragt das Studio nach: «Die nächste Zahlung von … verschiebt sich vom … auf den …. Der Zugang läuft weiter, und … bekommt eine E-Mail. Belastet wird dafür nichts, und es fällt keine Gebühr an.» Bestätigt wird mit «Monat schenken».
  - Danach erscheint «Gratis-Monat geschenkt. Nächste Zahlung am …». Im «Verlauf» steht «Gratis-Monat geschenkt, nächste Zahlung am …», darunter «Geschenkter Monat bis …».
  - Geht es nicht, sagt ein Satz warum, zum Beispiel «Die Mitgliedschaft ist gekündigt. Es gibt keine Zahlung zum Verschieben.». Wer nur folgt, bekommt weder Schaltfläche noch Satz.
- **Konto («Mitgliedschaften»):** «{Seite} hat dir einen Monat geschenkt. Bis zum … bezahlst du nichts.» und «Nächste Zahlung am …». Pausieren wartet: «Während des geschenkten Monats kannst du nicht pausieren.»

### Entscheide in diesem Teil

- **Pause, Wechsel und Rabatt bei Kündigung** gibt es während eines geschenkten Monats nicht, wie in der Probezeit (4b). Pause und Wechsel laufen bei Stripe über Zeitpläne. Wie diese mit `trialing` zusammenspielen, lässt sich hier nicht prüfen, und ein Fehler würde Geld falsch belasten. Kündigen geht und wirkt auf den neuen Tag.
- **Ein zweites Geschenk** während eines laufenden ist erlaubt und schiebt die Zahlung um einen weiteren Monat. F-92 schliesst es nicht aus. Die Rückfrage nennt jedes Mal beide Tage.
- **Wer schenken darf:** jedes Mitglied des Teams der Seite, wie bei den Aktionen in 4a. Rollen im Team gibt es in Stufe 1 noch nicht.
- **Rabattcode und Geschenk:** Ein Rabatt aus einem Code für mehrere Monate läuft bei Stripe nach Zeit ab, nicht nach Zahlungen. Ein Geschenk während eines solchen Rabatts verbraucht also einen Monat davon. Die E-Mail nennt deshalb den Listenpreis, wie die anderen E-Mails zur Mitgliedschaft.

### Abweichungen vom Bild

- Bild 11 zeigt die beiden Schaltflächen nebeneinander. «Nachricht schreiben» erscheint wie bisher nur, wenn es mit dem Mitglied eine Unterhaltung im Postfach gibt. Auf dem Foto gibt es keine, deshalb steht dort nur «Gratis-Monat schenken».

### Tests

- `domain`: `giftProblem` je Grund, `giftedDue` für Monat und Jahr, `inGift` sperrt Pause, Wechsel und Rabatt (668 Tests, Zweige 97.42 %).
- `db`: Geschenk einmal je Zahlung, laufendes Geschenk, Reihenfolge, Trennung je Creator, Prüfung 23514, nur ergänzen (Ändern, Löschen, `TRUNCATE`) (675, Zweige 91.16 %).
- `payments`: `moveNextPayment` an Stripe (`trial_end`, Metadaten, keine Anteilsrechnung), nichts doppelt, Ablehnung bei Zeitplan und bei einem früheren Tag; der Vermerk unterscheidet Geschenk und Probezeit; Ersatz-Anbieter (154, Zweige 96 %).
- `email`: E-Mail zum Geschenk, de-CH und en (125).
- `worker`: Geschenk über die Ereignisse von Stripe: `gift_until` übernommen, `trial_ends_at` unverändert, Rechnung über 0 deckt den Zugang ohne Buchung, keine Erinnerung zur Probezeit, am neuen Tag 500 gebucht (319, Zweige 90.12 %).
- `api`: Schenken mit E-Mail und Schlüssel, Ansicht von Mitglied und Studio, Pause 409 `gift`, Wechsel mit `gift`, zweites Geschenk; Jahresmitgliedschaft; Ablehnung für Fremde (404), ohne Anmeldung (401), ohne Zahlungen (503), bei laufender Aktion, geplanter Pause, Kündigung, auslaufender Seite und ohne Mitgliedschaft; Mandanten-Matrix (1174, Zweige 92.81 %).
- `web`: `memberHistory` (Geschenke im «Verlauf» nach Datum), `memberships/model.test.ts` (526).
- `pnpm turbo run lint typecheck test`: 42 von 42 Aufgaben grün. `pnpm format:check`: grün.
- Browser `e2e/gratis-monat.spec.ts` (neu) bei 1440 und 390 px mit axe:
  - Ein Fan tritt bei und bezahlt CHF 5. Der Creator wählt ihn unter «Mitglieder» und klickt «Gratis-Monat schenken». «Abbrechen» schenkt nichts.
  - «Monat schenken»: Bei Stripe steht das Abo auf `trialing`, das Ende der Periode einen Monat später, Rechnungen 500 und 0 bezahlt. Im Studio stehen «Geschenkter Monat bis …» und der Eintrag im «Verlauf».
  - Die E-Mail «… schenkt dir einen Monat» kommt an. Unter «Mitgliedschaften» stehen «… hat dir einen Monat geschenkt. Bis zum … bezahlst du nichts.», «Nächste Zahlung am …: CHF 5 im Monat» und «Während des geschenkten Monats kannst du nicht pausieren.»
  - Die Uhr von Stripe springt an den neuen Tag: Rechnungen 500, 0 und 500 bezahlt, die Mitgliedschaft ist aktiv.
  - 2 von 2.
- Ganzer Browser-Lauf (Chromium, 1440 und 390 px): 324 von 324 grün (21.3 min).
- Foto-Ablauf `report/studio-31`: 2 von 2.

## Teil 5a: Früher Zugang (18.12.2026)

PRD V-10 und Bild 6 vom 16.12.2026: «Früher Zugang für Studio-Pass, 48 Stunden». Ein Beitrag geht zuerst an die teureren Stufen. Nach der gewählten Zeit lesen ihn alle, für die er gedacht ist. Teil 5 ist geteilt: 5a ist der frühe Zugang, 5b die Rundnachricht. 5b wartet auf F-93, weil weder PRD noch Bilder sagen, wie sie verschickt wird, wer sie bekommt und was der Schalter im Editor tut. Fotos:
- `bilder/31-studio/beitrag-bearbeiten-1440-aera.jpg`, `-1440-bild-aera.jpg` und `-390-aera.jpg` (erneuert: die Seite hat jetzt eine zweite Stufe «Studio-Pass», und der Editor zeigt «Früher Zugang für Studio-Pass» mit «48 Stunden» wie auf Bild 6).

### Was gebaut ist

- **Regeln (`domain`):**
  - Zur Wahl im Editor gehört `early: { tierIds, hours }` oder `null`. Erlaubt sind 12, 24, 48 und 72 Stunden sowie 7 Tage (`EARLY_HOURS`).
  - Früher Zugang geht nur bei Beiträgen für Follower, für Mitglieder und für bestimmte Stufen. Die frühen Stufen müssen bezahlt sein und dürfen sich nicht wiederholen. Sie müssen echt weniger sein als die Stufen des Beitrags (bei «Alle Mitglieder»: weniger als alle bezahlten Stufen). Bei Beiträgen für Follower darf es jede bezahlte Stufe sein. Gründe für eine Ablehnung: `early_not_allowed`, `early_no_tiers`, `early_not_narrower`, `early_hours`.
  - Gespeichert wird das als Regeln: eine Regel für die frühen Stufen, die sofort gilt; die Regel für alle anderen mit `afterHours`; ein Einzelkauf und «später für alle» wie bisher.
  - `rulesInForce` lässt eine Regel mit `afterHours` aus, bis die Stunden seit der Veröffentlichung vorbei sind. Ein Entwurf hat keine Veröffentlichung, die Regel gilt dann noch nicht. `earlyAccessEnds` nennt das Ende des frühen Zugangs.
- **Daten (Migration `20261218120000_frueher_zugang`):**
  - `post_access_rules.after_hours` (Stunden nach `posts.published_at`). Die Prüfung erlaubt nur 1 bis 8760 Stunden, nur bei Follower-, Mitglieder- und Stufen-Regeln und nie zusammen mit einem festen Tag (`available_from`).
  - Der Trigger, der Regeln unveränderlich hält, schliesst `after_hours` ein. Eine andere Zeit ist eine neue Regel, die alte wird abgelöst.
  - Bei einem geplanten Beitrag ist `published_at` der geplante Zeitpunkt. Der frühe Zugang zählt also ab dann.
- **Zugriff (`access`):** Die eine Zugriffsprüfung liest `published_at` mit und gibt die Regeln weiter, die gerade gelten. Gesperrte Teile liefert der Server während des frühen Zugangs nicht aus.
- **API:**
  - `access.early` beim Anlegen und Ändern eines Beitrags. Fehlt das Feld, gilt `null`. Eine Zeit ausserhalb der Liste lehnt sie mit `access_early_hours` ab.
  - Die Ansicht eines Beitrags im Studio gibt `access.early` zurück. Für Fans gibt sie `unlock.early: { until }`, solange der frühe Zugang läuft.
  - Während des frühen Zugangs nennt `unlock` die Preise der frühen Stufen, weil nur diese den Beitrag gerade öffnen.
- **Studio («Beitrag bearbeiten», Bild 6):**
  - Unter dem Einzelpreis steht «Früher Zugang für {Stufen}» mit «Kein früher Zugang», «12 Stunden» bis «7 Tage». Frühe Stufen sind die Stufen des Beitrags ohne die günstigste. Bei einem Beitrag für Follower heisst das Feld «Früher Zugang für Mitglieder».
  - Gibt es keine teurere Stufe, fehlt das Feld. Wechselt die Stufe so, dass keine teurere bleibt, geht auch die Einstellung weg.
  - Darunter steht «Alle Stufen des Beitrags lesen ihn ab der Veröffentlichung.» oder «Ab der Veröffentlichung gezählt. Danach lesen ihn alle, für die er gedacht ist. Einzelkäufe gelten sofort.»
  - Die Vorschau «So sehen es Nicht-Mitglieder» zeigt den Satz, den Fans sehen.
- **Seite und Fan-Ansicht:** Die gesperrte Karte sagt zum Beispiel «Früher Zugang für höhere Stufen. Ab 22. Dezember um 08:38 für alle Mitglieder.» (für Follower: «Früher Zugang für Mitglieder. Ab … für Follower.»). Mit «Ansehen als» lässt sich das je Stufe prüfen.
- **Dialog in «Mein Bereich»:** Der Dialog zum Beitrag hat kein eigenes Feld für den frühen Zugang. Er behält ihn, solange Zielgruppe und Stufen gleich bleiben, und sagt das: «Mit frühem Zugang für höhere Stufen, einstellbar unter «Beitrag bearbeiten» im Studio. Änderst du hier, wer den Beitrag lesen darf, fällt er weg.»

### Entscheide in diesem Teil

- **Welche Stufen früh sind:** Der Editor wählt die Stufen des Beitrags ohne die günstigste, wie auf Bild 6 («ab Atelier», früh «Studio-Pass»). Eine freie Auswahl einzelner Stufen bietet die Oberfläche nicht an, die API nimmt sie aber an.
- **Die Zeiten** 12, 24, 48 und 72 Stunden sowie 7 Tage sind eine Auswahl im Editor. Bild 6 zeigt nur «48 Stunden», die PRD nennt keine Werte.
- **Erneut veröffentlichen** startet den frühen Zugang neu, weil er ab `published_at` zählt.
- **Einzelkäufe** öffnen den Beitrag sofort. Wer ihn kauft, wartet nicht.
- **Ohne das Feld** in der API gilt kein früher Zugang. So bleiben bestehende Aufrufe gültig.

### Abweichungen vom Bild

- Bild 6 zeigt «Ab Stufe: Atelier». Auf dem Foto steht «Alle Mitglieder», weil der Beitrag im Foto-Ablauf für alle Mitglieder angelegt ist. Für Atelier als günstigste Stufe ist das dasselbe.
- Unter dem Feld steht ein erklärender Satz, und die Vorschau nennt den frühen Zugang. Bild 6 hat beides nicht. Ohne den Satz wäre unklar, ab wann gezählt wird und was für Einzelkäufe gilt.
- «Im Forum ankündigen» und «Rundnachricht an Mitglieder» unter dem Feld fehlen noch. Die Rundnachricht kommt mit 5b (F-93), das Forum mit Teil 6.

### Tests

- `domain`: Prüfung der Wahl (nicht erlaubt, ohne Stufen, nicht weniger, falsche Zeit), Regeln hin und zurück, `rulesInForce` vor und nach Ablauf und ohne Veröffentlichung, `earlyAccessEnds` (672 Tests, Zweige 97.48 %).
- `db`: `after_hours` gespeichert und geladen, andere Stunden sind eine andere Regel, Stunden einer Regel ändern sich nie (Trigger) (676, Zweige 91.16 %).
- `access`: Ein Beitrag mit frühem Zugang öffnet sich zuerst für die teurere Stufe und nach Ablauf für die günstigere (102, Zweige 97.87 %).
- `api`: frühe Stufen für einige Stunden nach der Veröffentlichung, `unlock.early`, Preise der frühen Stufe, Ablehnung falscher Zeiten (1175, Zweige 92.83 %).
- `web`: `readAccess` und `accessForm` mit `early`, `earlyKept`, `earlyNoteFor`, `earlyStepsOf`, `withEarlyInStep`, Vorschau im Editor (530).
- `pnpm turbo run lint typecheck test`: 42 von 42 Aufgaben grün (nach der Behebung eines Lint-Fehlers im neuen db-Test). `pnpm format:check`: grün.
- Browser `e2e/frueher-zugang.spec.ts` (neu) bei 1440 und 390 px mit axe:
  - Seite mit «Atelier» (CHF 5) und «Studio-Pass» (CHF 12). Neuer Beitrag «Mitglieder oder Einzelkauf» ab Atelier, Einzelpreis 9.
  - «Früher Zugang für Studio-Pass» steht auf «Kein früher Zugang». Mit «48 Stunden» wechselt der Satz, und die Vorschau zeigt den frühen Zugang.
  - Ab Stufe «Studio-Pass» verschwindet das Feld mit der Einstellung. Zurück auf Atelier und «48 Stunden».
  - Veröffentlichen, wieder öffnen: «48 Stunden» ist gespeichert.
  - «Als Fan ansehen», «Ansehen als» «Mitglied, Atelier»: Der Beitrag ist gesperrt, mit «Früher Zugang für höhere Stufen. Ab … für alle Stufen des Beitrags.». «Mitglied, Studio-Pass»: offen.
  - 2 von 2.
- Nachgeprüft, weil sich die Zugangsdaten der Beiträge geändert haben: `beitrag-editor`, `beitraege`, `milchglas`, `studio`, `mein-bereich`, `kauf`, `reiter`, `veroeffentlichen`, `stufe-loeschen` bei 1440 und 390 px: 84 von 84 grün (6.1 min). Den ganzen Browser-Lauf übernimmt die CI.
- Foto-Ablauf `report/studio-31`: 2 von 2.

## Teil 5b: Rundnachricht (18.12.2026)

PRD D-5, Bild 3 vom 16.12.2026 («Rundnachricht schreiben» oben rechts in «Community») und Bild 6 («Rundnachricht an Mitglieder» im Editor). Die Regeln stehen in F-93 (beantwortet am 18.12.2026): Postfach und E-Mail, alle Filter, der Schalter im Editor ersetzt den bisherigen E-Mail-Versand, höchstens 3 am Tag und einstellbar. Fotos:
- `bilder/31-studio/rundnachricht-1440-aera.jpg` und `-390-aera.jpg`: der Dialog «Rundnachricht schreiben» mit Text, an alle Mitglieder, mit der Zahl der Empfänger.
- `bilder/31-studio/rundnachrichten-1440-aera.jpg` und `-390-aera.jpg`: «Community» mit dem Verlauf (Empfänger, Zahl, Zeit, Text, «Heute noch 2 von 3»).
- `bilder/31-studio/postfach-rundnachricht-1440-aera.jpg` und `-390-aera.jpg`: das Mitglied liest sie unter Konto › Postfach, «Von Mira Vale».
- Erneuert: alle Fotos der Bereiche (der Knopf «Rundnachricht schreiben» steht jetzt in «Community», und «Community» erscheint auch ohne Postfach, siehe Entscheide).

### Was gebaut ist

- **Regeln (`domain`, `inbox/broadcasts.ts`):**
  - Text bis 2000 Zeichen, gezählt wie im Postfach (getrimmt, ohne Steuerzeichen).
  - Empfänger: eine Grundgruppe (alle Mitglieder, einzelne bezahlte Stufen oder die Follower), dazu wahlweise ein Status aus «Mitglieder» (neu diese Woche, Zahlung fehlgeschlagen, gekündigt), «Mitglied seit mindestens» 1, 3, 6 oder 12 Monaten und «Nur wer schon etwas gekauft hat». Alle Bedingungen gelten zusammen. Status und Mitgliedsdauer gehen nicht mit Followern (`segment_for_followers`, `months_for_followers`).
  - Höchstens `BROADCASTS_PER_DAY` am Tag (Standard 3), gezählt nach dem Kalendertag in Zürich. Ein Beitrag, der als Rundnachricht geht, zählt nicht mit.
- **Daten (Migration `20261218150000_rundnachricht`):**
  - `broadcasts` (Text, Empfängerregeln, Anhang, Stand, Zeitpunkte) und `broadcast_recipients` (eine Zeile je Empfänger, mit `read_at`). Was einmal gesendet ist, bleibt unveränderlich (Trigger).
  - Ein Anhang (`media_id`) ist ein fertig geprüftes Bild oder eine Datei der eigenen Seite (Trigger) und gehört zu genau einer Rundnachricht (eindeutiger Index). Der Ressourcentyp `broadcast` kommt in die eine Zugriffsprüfung.
  - `post_mailings.next_at` und `post_mailing_recipients.mail` / `read_at` für die Wellen der Beiträge und das Postfach der Fans.
  - Der Plattform-Schalter `broadcasts` (an) für die Moderation (A-9).
- **Zugriff (`access`):** Wen die Bedingungen gerade erreichen, zählt die eine Zugriffsprüfung (`countBroadcastAudience`, `readersOf`). Ein Anhang ist nur für die Empfänger und das Team sichtbar. Das Team bekommt nie eine Rundnachricht, von der Seite gesperrte Fans schon (siehe Entscheide).
- **Worker:** `broadcast-mail.ts` schreibt die Empfänger und reiht eine E-Mail je Person ein, ausser für Fans, die Rundnachrichten dieser Seite per E-Mail abbestellt haben. Wie beim Beitrag mit Lease; ein zweiter Lauf schickt niemandem eine zweite E-Mail.
- **Beitrag als Rundnachricht (F-93 Punkt 3):** Der Schalter heisst jetzt «Rundnachricht an Mitglieder». Wer den ganzen Beitrag lesen darf, findet ihn auch im Postfach. Mit frühem Zugang (5a) geht er in zwei Wellen: bei der Veröffentlichung an die frühen Stufen, nach Ablauf an alle übrigen. Wer nur die Karte sieht, bekommt die E-Mail mit dem freien Teil in der letzten Welle.
- **E-Mail:** «Nachricht von {Seite}» mit Text, Hinweis «Auf diese Nachricht kannst du nicht antworten» und Knopf «Im Postfach ansehen» (`/konto/postfach?von=…`). Der Abmeldelink endet nur die Rundnachrichten dieser Seite.
- **API:**
  - `POST /v1/creators/:id/broadcasts/audience`: wie viele die Bedingungen gerade erreichen.
  - `POST /v1/creators/:id/broadcasts`: senden, mit Prüfung von Text, Empfängern, Anhang und Tageslimit (`broadcast_limit`, `broadcast_nobody`, `broadcast_attachment_unavailable`, …).
  - `GET /v1/creators/:id/broadcasts`: Verlauf mit Empfängern, Zahl und `today: { left, perDay }`.
  - `GET /v1/me/page-messages`, `GET /v1/me/page-messages/:creatorId`, `POST …/read`: das Postfach der Fans «Von deinen Seiten».
  - Benachrichtigungen: Wahl `broadcast` je Seite.
- **Studio «Community» (Bild 3):**
  - Oben rechts «Rundnachricht schreiben» mit Stift.
  - Der Dialog: Nachricht mit Zähler, «An wen?» (alle Mitglieder, einzelne Stufen, Follower), «Status der Mitglieder», «Mitglied seit mindestens», «Nur wer bei dir schon etwas gekauft hat». Darunter «Erreicht N Personen.», neu gezählt bei jeder Änderung. Ein Bild oder eine Datei als Anhang. Ist das Tageslimit erreicht, sagt der Dialog das, und Senden geht nicht.
  - Unter dem Postfach die Karte «Rundnachrichten»: Empfänger, Zahl, Zeit, Text und Anhang, mit «Heute noch N von 3» und «Mehr laden».
- **Fan (Konto › Postfach):** Die Karte «Von deinen Seiten» listet die Seiten mit neuen Nachrichten. Geöffnet stehen Rundnachrichten (mit Anhang «Öffnen») und neue Beiträge («Beitrag lesen») untereinander. Beim Öffnen gelten sie als gelesen.
- **Fan (Konto › Benachrichtigungen):** Neue Karte «Rundnachrichten» mit einem Schalter je Seite. Die Seite «E-Mails abbestellen» hat eigene Texte für Rundnachrichten.

### Entscheide in diesem Teil

- **«Community» erscheint auch mit Mitgliedschaften,** nicht mehr nur mit Postfach oder Forum. Sonst gäbe es für Seiten ohne Postfach keinen Ort, an dem Rundnachrichten geschrieben und gelistet werden (F-93 Punkt 4). `e2e/studio.spec.ts` prüft das jetzt umgekehrt.
- **Gesperrte Fans** bekommen Rundnachrichten weiter. Die Sperre gilt dem Schreiben an die Seite, nicht dem Lesen. Gesperrte Seiten erscheinen im Postfach der Fans nicht.
- **Niemanden erreichen** wird abgelehnt (`broadcast_nobody`), damit keine leere Rundnachricht das Tageslimit braucht.
- **Der Anhang** ist ein Bild oder eine Datei, nie ein Video oder Audio (F-93 Punkt 1). Er lässt sich nicht anderswo wiederverwenden. Liegt das Medium im Papierkorb, zeigt das Postfach den Anhang ohne «Öffnen».
- **In der E-Mail** steht kein Anhang; der Knopf führt ins Postfach, wo die Zugriffsprüfung ihn freigibt.
- **Behoben in den Wellen:** Wurde der E-Mail-Versand eines Beitrags zwischen zwei Wellen ausgeschaltet, löschte das den Versand mitsamt den Postfach-Einträgen der ersten Welle. Jetzt bleibt ein Versand mit Empfängern bestehen und zeigt «Die Rundnachricht ist unterwegs.» (Test in `apps/api/test/notifications.test.ts`).

### Abweichungen vom Bild

- Bild 3 zeigt die Reiter «Forum» und «Kanäle». Sie kommen mit Teil 6. Der Verlauf der Rundnachrichten ist eine eigene Karte unter dem Postfach; Bild 3 zeigt dafür keinen Ort.
- Der Dialog selbst ist auf keinem Bild. Er ist aus den Bauteilen der übrigen Dialoge gebaut (Auswahlkarten wie «Wer darf dir schreiben?», Auswahlfelder wie bei den Codes).

### Tests

- `domain`: Text, Empfängerregeln, Tageslimit nach Zürcher Tag, Mitgliedsdauer; Navigation mit «Community» bei Mitgliedschaften (681, Zweige 97.51 %).
- `db`: Rundnachricht schreiben und lesen, Empfänger, Unveränderlichkeit, Anhang (bereit, eigene Seite, nur einmal), Postfach der Fans mit Gelesen-Stand (8 neu; 684, Zweige 90.96 %).
- `access`: wer eine Rundnachricht und ihren Anhang sieht (106, Zweige 97.68 %).
- `worker`: Rundnachricht an die Empfänger, ohne Abbestellte, ohne Team; Wellen bei frühem Zugang (330, Zweige 90.09 %).
- `api`: `broadcasts.test.ts` (13 neu: Zahl, Senden, Tageslimit, Filter, Anhang für Empfänger, Team und andere, Ablehnungen, Verlauf, Postfach der Fans), Benachrichtigungen mit `broadcast` und dem Versand zwischen den Wellen (1198, Zweige 92.75 %).
- `web`: `broadcasts.test.ts` (9 neu: Empfängergruppe und Stufen, Text, Verlauf, Pfade), `inbox/model.test.ts` (3 neu; 542).
- `pnpm turbo run lint typecheck test`: 42 von 42 Aufgaben grün. `pnpm format:check`: grün.
- Browser `e2e/rundnachricht.spec.ts` (neu) bei 1440 und 390 px mit axe:
  - Seite mit «Atelier», ein Mitglied, das sich anmeldet, und zwei weitere. «Community» zeigt «Noch keine Rundnachrichten» und «Heute noch 3 von 3».
  - Der Dialog zählt 3 Personen, Follower niemanden, «Einzelne Stufen» verlangt eine Stufe. Ohne Text: «Schreib zuerst eine Nachricht.»
  - Text und ein Bild als Anhang, senden. Der Verlauf zeigt «Alle Mitglieder», «Bild», «Heute noch 2 von 3» und nach dem Worker «3 Empfänger».
  - Das Mitglied bekommt die E-Mail «Nachricht von …», findet sie unter «Von deinen Seiten» mit «1 neu», öffnet sie (`?von=`), darf das Bild öffnen, danach ist sie gelesen.
  - Unter «Benachrichtigungen» lassen sich die Rundnachrichten dieser Seite per E-Mail abbestellen.
- Nachgeprüft: `studio`, `postfach`, `sammlungen` bei 1440 und 390 px (der Schalter im Editor und die Benachrichtigungen haben neue Namen).
- Foto-Ablauf `report/studio-31`: 2 von 2.

## Teil 6a: Forum, Kern (18.12.2026)

PRD FO-1 bis FO-6, FO-8, M-13, Bild 7 vom 16.12.2026 («Community», Reiter «Forum»). Die Regeln stehen in F-94 (beantwortet am 18.12.2026): Teil 6 in drei Stücken, Sortierung nach Bild und PRD, eigene Kennzeichen, Moderation durch das Team bis Teil 8. 6a ist der Kern; Moderation, Regeln und Kennzeichen kommen mit 6b, Folgen, Mitteilungen und Suche mit 6c. Fotos:
- `bilder/31-studio/forum-1440-bild-aera.jpg`: Bild 7 links, Aera rechts.
- `bilder/31-studio/forum-1440-aera.jpg` und `-390-aera.jpg`: «Community» mit dem Reiter «Forum», zwei Bereichen (einer nur für «Atelier»), einer Umfrage, einem Thema des Teams und der Frage eines Mitglieds.
- `bilder/31-studio/forum-fan-1440-aera.jpg` und `-390-aera.jpg`: der Reiter «Forum» auf der Seite, wie ihn das Mitglied sieht.
- `bilder/31-studio/forum-thema-1440-aera.jpg` und `-390-aera.jpg`: die Frage offen, mit der Antwort des Teams und der Antwort darauf.

### Was gebaut ist

- **Regeln (`domain`, `forum/forum.ts`):**
  - Bereiche mit Name (bis 60 Zeichen) und Beschreibung, je mit einer Schranke für Lesen, Themen erstellen und Antworten: «Alle» (beim Schreiben «Alle mit Konto»), «Follower und Mitglieder», «Alle Mitglieder» oder «Einzelne Stufen». Schreiben darf nie weiter reichen als Lesen (`forum_wider_than_read`), Stufen gibt es nur mit bezahlter Stufe.
  - Themen als Text, Bild (bis 10), Link oder Umfrage (2 bis 10 Antworten, wie bei Beiträgen; korrigiert am 18.12.2026 mit 6b-1, vorher stand hier fälschlich «bis 4» und «2 bis 6»); Video erst mit F-22. Titel, Text und Link werden wie bei Beiträgen geprüft.
  - Antworten verschachtelt: 5 Ebenen werden gezeigt, tiefer als 20 geht nicht (`reply_too_deep`).
  - Sortierung der Themen: Beliebt, Neu, Unbeantwortet, Beste (Heute, Diese Woche, Dieser Monat, Gesamt) und Umstritten; Antworten nach Beste, Neueste, Älteste.
- **Daten (Migration `20261218200000_forum`):** `forums`, `forum_topics`, `forum_topic_media`, `forum_poll_options`, `forum_poll_votes`, `forum_replies`, `forum_topic_votes`, `forum_reply_votes`. Trigger halten Seite und Bereich zusammen, zählen Antworten und Wertungen mit und lassen ein gelöschtes Thema oder eine gelöschte Antwort nur ohne Worte stehen (die Antworten darauf behalten ihren Platz). Bilder sind Medien der Art `forum_image` der eigenen Seite und gehören zu genau einem Thema.
- **Zugriff (`access`, `forum.ts`):** `forum` und `forum_topic` gehen durch die eine Zugriffsprüfung (`forumRights`). Wer einen Bereich nicht lesen darf, bekommt von einem Thema darin nur Titel, Bereich, Art, Wertung und Zahl der Antworten, nie Text, Bilder, Link oder Umfrage (M-13). Wer ein solches Thema öffnen, darin antworten oder werten will, bekommt 401 (`sign_in_required`, anmelden) oder 403 (`no_entitlement`, keine passende Mitgliedschaft); die Ansicht sagt das mit «Anmelden» oder «Mitglied werden». Ein Thema oder Bereich einer anderen Seite ist 404.
- **API (`routes/forum.ts`):**
  - Studio: `GET|POST /v1/creators/:id/studio/forums`, `PUT …/:forumId`, `PUT …/order`, `DELETE …/:forumId` (nur leere Bereiche).
  - Fans und Team: `GET /v1/creators/:id/forum` (Bereiche, eigene Rechte, Grenzen), `GET|POST …/forum/topics`, `GET|DELETE …/topics/:topicId`, `PUT …/vote`, `PUT …/poll`, `GET|POST …/replies` (flach mit `parent` und Cursor), `DELETE …/replies/:replyId`, `PUT …/replies/:replyId/vote`, Bilder über `…/forum/media`.
  - Eigene Themen und Antworten lassen sich nicht werten (`vote_own`). Vor dem ersten Thema oder der ersten Antwort braucht ein Fan einen Anzeigenamen (`display_name_missing`), wie bei Kommentaren.
  - Grenzen gegen Fluten, als Konfiguration: `FORUM_TOPICS_PER_USER_PER_HOUR` (10), `FORUM_REPLIES_PER_USER_PER_HOUR` (60), `FORUM_PICTURES_PER_USER_PER_DAY` (30). Beispielwerte, in `.env.example`.
  - Der Plattform-Schalter `forum` (an) für die Moderation (A-9). Der Bereich «Forum» in den Funktionen ist nicht mehr «Kommt später».
- **Konto löschen und Datenauskunft:** Themen und Antworten, die jemand als Fan geschrieben hat, verlieren ihre Worte, Wertungen gehen, Bilder kommen in den Papierkorb. Die Datenauskunft enthält Themen, Antworten, Wertungen und Stimmen in Umfragen.
- **Studio «Community» (Bild 7):**
  - Reiter «Forum» und «Postfach» (mit der Zahl offener Gespräche), mit Pfeiltasten bedienbar. Im Kopf «Rundnachricht schreiben» und «Thema erstellen»; die zweite Zeile heisst «Dein eigenes Forum.».
  - Karte «Bereiche» mit «Alle Themen» und der Zahl je Bereich, Schloss für Bereiche mit Schranke, Werkzeuge zum Verschieben und Bearbeiten, «Bereich anlegen».
  - Dialog «Bereich anlegen» / «Bereich bearbeiten» mit Name, Beschreibung und den drei Fragen «Wer darf lesen?», «Wer darf Themen erstellen?», «Wer darf antworten?», Stufen zum Ankreuzen, Löschen mit Bestätigung. Fehler stehen beim Feld, das sie betreffen.
  - Sortierung als Chips, bei «Beste» eine Auswahl für den Zeitraum. Themen als Karten mit Wertung, Bereich, Art, Titel, Anfang des Texts, Autor mit «Creator», Zeit, Zahl der Kommentare und erstem Bild.
  - «Thema erstellen» als Dialog: Bereich (nur, wo man darf), Art, Titel, Bilder (hochgeladen und geprüft wie im Editor), Link, Antworten der Umfrage, Text.
  - Ein Thema öffnet sich an Ort und Stelle (`#thema-…`, mit «Zurück»): Text, Link (`rel="nofollow ugc"`), Bilder, Umfrage mit Anteilen und «Deine Wahl», Antworten mit Wertung, «Antworten», «Weitere Antworten zeigen», Löschen mit Bestätigung.
- **Fan-Ansicht:** Reiter «Forum» (`/forum`) mit derselben Ansicht. Gesperrte Bereiche zeigen die Ablehnung mit «Anmelden» oder «Mitglied werden», gesperrte Themen nur den Titel mit «Gesperrt». Auf «Start» die Karte «Aus dem Forum» mit den drei beliebtesten Themen, die die Person sehen darf, und «Zum Forum».
- **«Mein Bereich»:** «Forenthema» steht im Menü «Erstellen» unter «Jetzt» und öffnet «Thema erstellen» im Studio. Der Abschnitt «Forum» verweist ins Studio («Forum im Studio öffnen»).

### Entscheide in diesem Teil

- **Gesperrte Themen in der Liste:** Titel, Bereich, Art, Wertung und Zahl der Antworten bleiben sichtbar, wie Milchglas bei Beiträgen (M-13). Mehr liefert der Server nicht aus.
- **Gelöschte Antworten** bleiben mit «Diese Antwort wurde gelöscht.» stehen, wenn darunter geantwortet wurde, damit der Faden lesbar bleibt.
- **Das Team** liest und schreibt in jedem Bereich; seine Themen und Antworten tragen den Namen der Seite und «Creator».
- **Behoben nebenbei:** `useGeneralError` gab bei jedem Rendern eine neue Funktion zurück. Wo sie in den Abhängigkeiten eines Effekts stand, lud die Ansicht ohne Ende neu. Im Forum blieben dadurch die Antworten manchmal bei «wird geladen» stehen. Betroffen waren auch das Postfach im Studio, Beitreten und Kaufen. Die Funktion bleibt jetzt gleich, solange die Sprache gleich bleibt; `e2e/forum.spec.ts` prüft, dass nach dem Laden keine weiteren Anfragen folgen.
- **Texte der Seite:** Der Namensraum `forum` kommt jetzt mit auf die Seite des Creators (`client-messages.ts`).

### Abweichungen vom Bild

- Die Karten «Moderation» und «Regeln» rechts, die Kennzeichen («Frage», «Feedback», «Gemeldet») und «Ankündigung» kommen mit 6b.
- Der Reiter «Kanäle» kommt mit Teil 7.
- Autor und Stufe («Jonas K., Atelier»): Die Stufe als Abzeichen kommt mit 6b; 6a zeigt den Namen und beim Team «Creator».
- «Als Fan ansehen» zeigt im Forum einen Hinweis statt einer Vorschau: Die Forum-Routen kennen das «Ansehen als» noch nicht. Auf der eigenen Seite sieht das Team das Forum so, wie es das Team sieht.
- Das Forum lädt im Browser, nicht schon auf dem Server; Suchmaschinen sehen die Themen deshalb noch nicht.
- Melden von Themen und Antworten fehlt noch; es gehört zur Moderation in 6b.

### Tests

- `domain`: Bereiche, Schranken, Themen, Umfrage, Antworten, Tiefe, Sortierungen (701, Zweige 97.61 %).
- `db`: Bereiche, Themen, Antworten und Wertungen mit Triggern, Zählern und Löschen ohne Worte; Konto löschen und Datenauskunft (699, Zweige 91.02 %).
- `access`: `forumRights` für Besuch, Konto, Follower, Mitglied, Stufe und Team (116, Zweige 96.58 %).
- `worker`: Datenauskunft mit dem Forum (330, Zweige 90.09 %).
- `api`: `forum.test.ts` (19 neu: Bereiche im Studio, Schranken, Themen aller Arten, gesperrte Themen ohne Inhalt, Umfrage, Antworten mit Tiefe, Wertungen, Löschen, Grenzen, Bilder), Mandantenmatrix mit den neuen Tabellen und Routen, angepasst `admin`, `onboarding`, `page`, `studio` (1243, Zweige 92.58 %).
- `web`: `forum/model.test.ts` (15 neu: Pfade, Anker, Baum der Antworten, Seiten, Wertungen, Zugriff); `client-messages.test.ts` mit `forum` (557).
- `pnpm turbo run lint typecheck test`: 42 von 42 Aufgaben grün. `pnpm format:check`: grün.
- Browser `e2e/forum.spec.ts` (neu) bei 1440 und 390 px mit axe, je zweimal hintereinander grün:
  - Das Team schaltet das Forum ein, legt «Fragen an uns» (offen) und «Nur Backstage» (nur Stufe Backstage) an; der Dialog verlangt einen Namen und lehnt Schreiben über das Lesen hinaus ab. Der Bereich lässt sich nach oben schieben.
  - Über «Thema erstellen» im Kopf eine Umfrage in «Nur Backstage»; leere Antwort abgelehnt. Das Team stimmt ab und sieht «Deine Wahl», 100 % und «1 Stimme»; das eigene Thema hat keine Pfeile.
  - Ein Besuch ohne Konto sieht das gesperrte Thema nur mit Titel und «Gesperrt», ohne Link und ohne Antworten der Umfrage; der Bereich verlangt «Anmelden».
  - Ein Mitglied der Stufe Fan sieht «Diesen Bereich lesen nur Mitglieder.» mit «Mitglied werden», startet ein Thema in «Fragen an uns», wählt seinen Anzeigenamen und antwortet sich selbst.
  - Das Team wertet das Thema hoch und antwortet auf die Antwort, mit «Creator». Das Mitglied lädt neu, löscht seine Antwort; sie bleibt als «Diese Antwort wurde gelöscht.» stehen, die Antwort des Teams darunter auch.
  - «Start» zeigt «Aus dem Forum» mit dem Thema; «Zum Forum» führt hin.
- `e2e/abnahme/seiten.ts`: Studio und Reiter «Forum» als geprüfte Zustände eingetragen.
- Nachgeprüft bei 1440 und 390 px, weil `useGeneralError`, «Mein Bereich», die Fan-Seite, Kommentare und das Studio mitgeändert sind: `postfach`, `kauf`, `mitgliedschaften`, `studio`, `reiter`, `mein-bereich`, `kommentare`, `rundnachricht`, `onboarding`, `abnahme/barrierefreiheit` und `gallery`. Angepasst, weil das Forum nicht mehr «Kommt später» ist: In `studio.spec.ts` und `mein-bereich.spec.ts` ist «Forum» jetzt einschaltbar. Die Bauteil-Galerie zeigt den gesperrten Schalter jetzt mit «Kurse». Im ersten Lauf mit vielen Tests gleichzeitig scheiterten `mein-bereich` («Abschnitt entfernen») und `studio` (Fokus im Editor, 390 px) je einmal an der Zeit. Einzeln und im zweiten Lauf waren beide grün: 66 von 66.
- Foto-Ablauf `report/studio-31`: 2 von 2.

## Teil 6b-1: Forum, Kennzeichen, Regeln, Anpinnen, Sperren, Beantwortet (18.12.2026)

PRD FO-7, FO-8, FO-9, Bild 7 vom 16.12.2026. Die Regeln stehen in F-94 und F-95 (beantwortet am 18.12.2026, auch die «kleineren Festlegungen nach Bild 7»). Teil 6b ist in zwei Stücke geteilt: 6b-1 baut, was das Team und die Person ordnen und markieren; 6b-2 die Moderation (Meldungen, Wortfilter, Prüfung des ersten Beitrags, Sperre und Stummschalten, «Moderatoren»). Fotos, neu aufgenommen:
- `bilder/31-studio/forum-1440-bild-aera.jpg`: Bild 7 links, Aera rechts, jetzt mit «Regeln» und «Kennzeichen» rechts.
- `bilder/31-studio/forum-1440-aera.jpg` und `-390-aera.jpg`: eine angepinnte Ankündigung, Kennzeichen an den Themen, «Beantwortet», die Stufe am Namen.
- `bilder/31-studio/forum-fan-…` und `forum-thema-…`: dasselbe aus der Sicht des Mitglieds, das Thema mit der gewählten Antwort.

### Was gebaut ist

- **Regeln (`domain`, `forum/forum.ts`):** Kennzeichen bis 30 Zeichen, höchstens 20 je Seite, gleiche Namen in anderer Schreibung gelten als dasselbe Kennzeichen (`forumLabelProblem`). Regeln des Forums: höchstens 10 zu je 200 Zeichen, leere fallen weg (`normalizeForumRules`, `forumRulesProblem`). Höchstens 3 angepinnte Themen je Bereich. «Als Antwort markieren» dürfen die Person, die das Thema erstellt hat, und das Team (`mayChooseAnswer`).
- **Daten (Migration `20261218230000_forum_kennzeichen`):**
  - Neue Tabellen `forum_settings` (Regeln, eine Zeile je Seite) und `forum_labels`, beide mit `creator_id`. Die Datenbank prüft Länge und Zahl der Regeln, die Namen der Kennzeichen und dass jeder Name je Seite nur einmal vorkommt.
  - `forum_topics` bekommt `label_id`, `announcement`, `pinned_at`, `closed_at` und `answer_reply_id`. Der Trigger des Themas erzwingt: Ankündigungen nur vom Team, höchstens 3 angepinnte Themen je Bereich (mit Sperre auf der Zeile des Bereichs, damit zwei gleichzeitige Anfragen nicht beide durchkommen; dafür gibt es keinen eigenen Test), die gewählte Antwort gehört zum selben Thema und ist nicht gelöscht, ein gelöschtes Thema bekommt keine neuen Markierungen.
  - Ein für Antworten gesperrtes Thema nimmt in der Datenbank keine neue Antwort an. Wird die gewählte Antwort gelöscht, ist das Thema wieder unbeantwortet.
- **Stufe am Namen (FO-9):** `members.tiersHeld` sucht in einer Abfrage die Stufe, die jede Person gerade hält. Themen und Antworten zeigen «Noah K., Atelier». Beim Team und bei gelöschten Konten steht keine Stufe.
- **API (`routes/forum.ts`):**
  - Studio: `POST /v1/creators/:id/studio/forum/labels`, `PUT|DELETE …/labels/:labelId` (Löschen nimmt das Kennzeichen zuerst von den Themen), `PUT …/studio/forum/rules`.
  - `GET …/forum` liefert jetzt auch Kennzeichen, Regeln und die Grenzen dazu; `GET …/forum/topics?label=…` filtert nach Kennzeichen.
  - `POST …/forum/topics` nimmt `labelId` und `announcement` (nur das Team).
  - `PUT …/topics/:topicId/marks`: Anpinnen, Sperren und Ankündigung nur das Team (`topic_team_only`), das Kennzeichen ändern die Person und das Team. `PUT …/topics/:topicId/answer` wählt oder löscht die Antwort.
  - Angepinnte Themen stehen in jeder Sortierung zuerst.
  - Ein gesperrtes Thema lehnt Antworten, Wertungen des Themas und der Antworten und Stimmen der Umfrage ab (`topic_closed`).
- **Studio «Community» › «Forum» (Bild 7):**
  - Rechts die Karten «Regeln» (nummeriert, «Regeln bearbeiten» mit Dialog: bis 10 Felder, hinzufügen und entfernen) und «Kennzeichen» (Liste, «Kennzeichen anlegen», bearbeiten, löschen mit Bestätigung). Ab 1280 px als dritte Spalte, darunter unter dem Board, auf dem Handy untereinander.
  - Ein offenes Thema zeigt dem Team «Thema verwalten»: «Anpinnen», «Für Antworten sperren», bei eigenen Themen «Als Ankündigung zeigen», dazu die Wahl des Kennzeichens. Die Person, die das Thema erstellt hat, kann das Kennzeichen ebenfalls ändern.
- **Für alle, die das Forum sehen:**
  - Themen tragen «Ankündigung» (mit Nadel, wenn angepinnt), sonst «Angepinnt», ihr Kennzeichen, «Beantwortet» und «Gesperrt für Antworten».
  - Über der Liste «Alle Kennzeichen» als Filter.
  - «Thema erstellen» zeigt oben die Regeln des Forums, darunter die Wahl des Kennzeichens; das Team kann «Als Ankündigung veröffentlichen».
  - In einem Thema kann die Person, die es erstellt hat, oder das Team eine Antwort «Als Antwort markieren»; sie steht dann mit «Antwort auf das Thema» und grünem Rand da.
  - Ein gesperrtes Thema sagt «Dieses Thema ist gesperrt. Antworten, Wertungen und Stimmen sind nicht mehr möglich.» und zeigt kein Antwortfeld.

### Entscheide in diesem Teil

- **Gesperrt für Antworten** friert das ganze Thema ein, auch Wertungen und Umfrage. Sonst liessen sich Stimmen nach dem Schluss noch verschieben. «Gesperrt» allein bleibt das Milchglas für Bereiche ohne Zugang.
- **Angepinnte Themen** stehen in jeder Sortierung zuerst, auch bei «Neu» und «Unbeantwortet», wie in Bild 7 die Ankündigung oben.
- **Kennzeichen** legt nur das Team an; die Person wählt beim Erstellen eines davon. Eine eigene Karte «Kennzeichen» ist auf Bild 7 nicht zu sehen; ohne sie gäbe es keinen Ort, sie anzulegen (F-94 «eigene Kennzeichen»).
- **Kennzeichen und Regeln** gibt `GET …/forum` nur aus, wenn die Person mindestens einen Bereich sieht oder zum Team gehört. Ohne sichtbaren Bereich (Seite im Entwurf, Forum aus, Seite gesperrt) gibt es kein Forum, also auch keine Kennzeichen und Regeln. Gefunden durch die Mandantenmatrix, die die beiden jetzt als Merkmale von Creator A führt.
- **Die Prüffunktion der Regeln** (`aera_forum_rules_valid`) hat einen SQL-Standard-Körper, damit eine Wiederherstellung aus der Sicherung die Namen darin findet (`restore.test.ts`).
- **Behoben nebenbei:** Wurde «Thema erstellen» geöffnet, während die Bereiche nach einer Änderung im Studio noch neu luden, blieb die Wahl des Bereichs leer, und das Senden scheiterte mit «Das hat nicht geklappt». Die Wahl fällt jetzt auf den ersten Bereich, sobald die Bereiche da sind. Gefunden durch `forum.spec.ts` (einmal in vier Läufen).

### Abweichungen vom Bild

- Die Karte «Moderation» («Meldungen offen», «Automatischer Filter», «Neue Mitglieder: erster Beitrag wird geprüft», «Moderatoren») und der Chip «Gemeldet» kommen mit 6b-2.
- Kennzeichen für Mitglieder («Studio-Pass» als eigenes Abzeichen, FO-7) und die Mitgliedsdauer am Namen (FO-9) fehlen noch; 6b-1 zeigt die Stufe als Wort hinter dem Namen.
- Der Reiter «Kanäle» kommt mit Teil 7 (wie in 6a).

### Tests

- `domain`: Kennzeichen, Regeln, Grenze der angepinnten Themen, wer eine Antwort wählt (704, Zweige 97.62 %).
- `db`: `forum.test.ts` (Kennzeichen, Ankündigungen, Anpinnen bis 3 je Bereich, Sperren, gewählte Antwort und ihr Löschen, Regeln mit Grenzen in der Datenbank), `members.test.ts` (Stufe je Person), `restore.test.ts` mit der neuen Funktion (708, Zweige 91.04 %).
- `access`: unverändert grün (116, Zweige 96.58 %).
- `api`: `forum.test.ts` (6 neu: Kennzeichen und Regeln im Studio, auch ohne sichtbaren Bereich; Kennzeichen, Ankündigung, Anpinnen, Sperren und gewählte Antwort mit allen Ablehnungen; gesperrtes Thema ohne Wertungen und Stimmen; Stufe am Namen), Mandantenmatrix mit sechs neuen Routen und Kennzeichen und Regel als Merkmale von A (1255, Zweige 92.62 %).
- `web`: `forum/model.test.ts` mit `summaryPart` (558).
- `pnpm turbo run lint typecheck test`: 42 von 42 Aufgaben grün. `pnpm format:check`: grün. Im ersten Lauf scheiterten drei Prüfungen, alle behoben: Typfehler im neuen DB-Test, `restore.test.ts` (siehe Entscheide) und die Mandantenmatrix (neue Routen fehlten; dabei der Fund zu Kennzeichen und Regeln).
- Browser `e2e/forum.spec.ts`, neuer Test «labels, rules, pins, closing and the chosen answer» bei 1440 und 390 px mit axe:
  - Im Studio Regeln anlegen (eine zu lange abgelehnt, entfernt), Kennzeichen «Frage» und «Feedback» anlegen, «frage» als schon vorhanden abgelehnt, «Feedback» gelöscht.
  - Das Team veröffentlicht eine Ankündigung (die Regeln stehen im Dialog) und pinnt sie an; in der Liste «Ankündigung, Angepinnt».
  - Ein Mitglied der Stufe Fan sieht die Regeln, keinen Schalter für Ankündigungen, wählt «Frage» und erstellt ein Thema; am Namen steht «Fan».
  - Das Team antwortet, das Mitglied markiert die Antwort; das Team sperrt das Thema; das Mitglied sieht den Hinweis und kein Antwortfeld.
  - Die Liste: angepinnte Ankündigung zuerst, «Frage», «Beantwortet», «Gesperrt für Antworten», der Filter «Frage» zeigt nur das eine Thema.
  - Beide Forum-Tests je dreimal hintereinander bei 1440 und 390 px: 12 von 12. Zwei frühere Läufe scheiterten am Test selbst und sind behoben: einmal am beschriebenen Fehler mit der Bereichswahl, einmal an einem Klick auf «Kennzeichen anlegen», während die neue Zeile die Schaltfläche verschob (der Test wartet jetzt auf die Zeile).
- `e2e/abnahme/seiten.ts`: Studio mit «Regeln», «Kennzeichen» und «Thema verwalten», Reiter «Forum» mit Regeln, gewählter Antwort, gesperrtem Thema und Filter als geprüfte Zustände eingetragen.
- Foto-Ablauf `report/studio-31` mit Regeln, Kennzeichen, angepinnter Ankündigung und gewählter Antwort: 2 von 2. Danach behoben: nummerierte Regeln und Abstand des Plus bei «… anlegen».
- Nicht neu geprüft: Firefox und WebKit (laufen in der CI).

## Teil 6b-2a: Forum, Meldungen an das Team und an Aera (18.12.2026)

PRD FO-14, Bild 7 vom 16.12.2026, F-95 Punkt 1 (beantwortet am 18.12.2026: «Team und Aera»). Teil 6b-2 ist in drei Stücke geteilt: 6b-2a die Meldungen, 6b-2b das Zurückhalten (Wortfilter, erster Beitrag) und 6b-2c Sperre und Stummschalten. Fotos, neu aufgenommen:
- `bilder/31-studio/forum-1440-bild-aera.jpg`: Bild 7 links, Aera rechts, jetzt mit der Karte «Moderation» («1 Meldung offen», «Prüfen») und «Gemeldet» am Thema.
- `bilder/31-studio/forum-meldungen-1440-aera.jpg` und `-390-aera.jpg`: die Warteschlange «Meldungen prüfen».
- `forum-1440-aera.jpg`, `forum-390-aera.jpg`, `forum-fan-…` und `forum-thema-…`: neu aufgenommen, mit dem gemeldeten Thema einer zweiten Person.

### Was gebaut ist

- **Regeln (`domain`):**
  - `FORUM_REPORT_GROUNDS` mit «rules» (an das Team) und «illegal» (an die Moderation von Aera).
  - `FORUM_REPORT_STATUSES` (offen, entfernt, verworfen) und `FORUM_REPORTS_PAGE_SIZE` (50).
  - `reportTextProblem` prüft die Beschreibung wie bei den übrigen Meldungen: nötig, höchstens 2000 Zeichen.
  - Die Moderation von Aera kennt die Ziele `forum_topic` und `forum_reply`.
- **Daten (Migrationen `20261219090000_forum_meldungen`, `20261219100000_forum_sperre_werte`, `20261219100100_forum_sperre`):**
  - Neue Tabelle `forum_reports` mit `creator_id`. Darin stehen Thema, Antwort (falls gemeldet), meldende Person, Beschreibung, Stand, Begründung beim Entfernen und wer wann geschlossen hat.
  - Je Person und Ziel gibt es nur eine offene Meldung (zwei Teil-Indizes).
  - Der Trigger `aera_forum_report_guard` (AE039) erzwingt:
    - Eine neue Meldung ist offen und nennt etwas, das gezeigt wird; gelöschte oder gesperrte Themen und Antworten lassen sich nicht melden.
    - Geschlossen ist endgültig.
    - Was die Meldung nennt, bleibt unverändert.
  - CHECKs: Eine Begründung gibt es genau beim Entfernen; Zeitpunkt und Person des Schliessens stehen genau bei geschlossenen Meldungen.
  - `forum_topics` und `forum_replies` bekommen `locked_at`. Diese Spalte setzt nur die Moderation von Aera, über denselben Wächter wie bei Beiträgen und Kommentaren (`aera_lock_guard`).
- **Moderation von Aera (`db/moderation.ts`):**
  - Themen und Antworten lassen sich melden, sperren und freigeben. Eine Antwort ist nur meldbar, solange ihr Thema nicht gesperrt ist.
  - Ein gesperrtes Thema ist nicht mehr angepinnt. Eine gesperrte Antwort ist nicht mehr die Antwort auf ihr Thema.
  - Mitteilung und Widerspruch gehen an die Person, die das Thema oder die Antwort geschrieben hat. Die Texte der E-Mails, der Widerspruchsseite und der Rückmeldung an Meldende kennen beide Ziele.
- **Zugriff:** Ein gesperrtes Thema ist für alle weg, auch für das Team (`access/forum.ts`, Liste, Zahlen, Antworten). Eine gesperrte Antwort steht wie eine gelöschte da, «Diese Antwort wurde gelöscht.», ohne Worte, damit die Antworten darauf ihren Platz behalten.
- **API (`routes/forum.ts`):**
  - `POST /v1/creators/:id/forum/topics/:topicId/report` und `…/replies/:replyId/report` mit `{ ground, description }`.
    - Nur mit Konto, nur was die Person lesen darf, nicht für das Team und nicht für eigene Texte (`forum_report_not_allowed`).
    - Höchstens `MODERATION_REPORTS_PER_USER_PER_HOUR` Meldungen pro Stunde, dieselbe Grenze wie für andere Meldungen.
    - «rules» kommt in die Warteschlange des Teams; ein zweites Mal, solange offen, gibt `already_reported`. «illegal» geht über `db.moderation.report` an die Moderation von Aera, mit Frist.
  - `GET /v1/creators/:id/studio/forum/reports`: offene Meldungen, älteste zuerst, mit Thema, Auszug, Autor und Gesamtzahl. Wer gemeldet hat, steht nicht darin.
  - `POST …/studio/forum/reports/:reportId/remove` mit `{ reason }`:
    - Entfernt Thema oder Antwort wie beim Löschen: ohne Worte; Bilder kommen in den Papierkorb.
    - Schliesst in derselben Transaktion alle offenen Meldungen auf dasselbe Ziel.
    - Die Person bekommt die E-Mail `forum_removed` mit der Begründung. Das gilt nicht für Texte des Teams oder für gelöschte Konten.
  - `POST …/reports/:reportId/dismiss` verwirft die Meldung. Ist der Inhalt schon weg, antwortet «Entfernen» mit `forum_report_gone`.
  - `GET …/forum` gibt dem Team `moderation.openReports`. Themen und Antworten tragen für das Team `reported`, für alle anderen `canReport`.
- **Admin (`routes/admin.ts`, `ReviewCard.tsx`):** Die Prüfansicht zeigt gemeldete Forum-Themen und -Antworten ganz:
  - beim Thema: Bereich, Titel, Text, Link, Umfrage und Bilder;
  - bei der Antwort: das Thema und ob sie eine andere Antwort beantwortet.
- **Datenauskunft:** Sperren und Freigaben eigener Forum-Texte stehen unter «Moderation». Themen und Antworten tragen `lockedAt`; wie bei Kommentaren bleibt der eigene Text darin.
- **E-Mail:** «Dein Thema … wurde entfernt» und «Deine Antwort … wurde entfernt», mit «Begründung des Teams», auf Deutsch und Englisch.
- **Für Fans:**
  - «Melden» unter einem Thema und an jeder Antwort, die nicht die eigene ist. Der Dialog «Thema melden» oder «Antwort melden» zeigt, was gemeldet wird.
  - Die Wahl «Verstösst gegen die Regeln der Seite» oder «Rechtswidrig». Darunter steht, wer die Meldung prüft.
  - Danach «Was ist das Problem?» und «Meldung senden». Fehler stehen beim Feld.
  - Ohne Konto fragt der Dialog nach der Anmeldung.
- **Studio «Community» › «Forum» (Bild 7):**
  - Rechts oben die Karte «Moderation» mit «N Meldungen offen» und «Prüfen».
  - Der Dialog «Meldungen prüfen» zeigt jede Meldung mit Thema oder Antwort, Autor, Auszug, Zeitpunkt und Beschreibung, dazu «Entfernen» und «Verwerfen».
  - «Entfernen» fragt nach der Begründung, die die Person per E-Mail bekommt.
  - Themen und Antworten tragen für das Team «Gemeldet».

### Entscheide in diesem Teil

- **Wer gemeldet hat,** erfährt das Team nicht. So soll niemand fürchten müssen, dass eine Meldung im eigenen Forum auf ihn zurückfällt. Die Moderation von Aera sieht die meldende Person wie bisher (F-49).
- **Eine Entscheidung gilt für den Inhalt:** Entfernen schliesst alle offenen Meldungen darauf. Verwerfen schliesst nur die eine Meldung, denn andere Meldungen können anderes beschreiben.
- **Eine geschlossene Meldung** hindert nicht daran, denselben Inhalt später wieder zu melden.
- **Was die Moderation von Aera sperrt,** ist im Forum für alle weg, auch für das Team, wie bei Kommentaren. Die Seite kann eine Sperre nicht selbst aufheben; das geht über den Widerspruch.
- **Eine gesperrte Antwort** verliert die Markierung «Antwort auf das Thema». Eine Freigabe stellt sie nicht wieder her; das Team oder die Person wählt neu.
- **Neue Grenze nicht nötig:** Meldungen aus dem Forum zählen mit den übrigen Meldungen in `MODERATION_REPORTS_PER_USER_PER_HOUR`.

### Abweichungen vom Bild

- «Automatischer Filter» und «Neue Mitglieder: erster Beitrag wird geprüft» folgen mit 6b-2b.
- «Moderatoren: …» wird nicht gebaut. Ein Team kennt heute nur die Rolle «Inhaber»; Rollen im Team sind ST-9 und gehören zu Stufe 2.
- Die Warteschlange öffnet das gemeldete Thema nicht selbst. Sie zeigt Auszug und Autor; das Thema steht daneben in der Liste mit «Gemeldet».
- Bild 7 zeigt «4 Meldungen offen» in einer Zeile. Ohne offene Meldungen steht «Keine Meldungen offen», ohne «Prüfen».

### Tests

- `domain`: Gründe, Stände, `reportTextProblem` (706, Zweige 97.63 %).
- `db`: `forum.test.ts` mit 3 neuen Tests. Darin geprüft:
  - eine offene Meldung je Person und Ziel;
  - nur auf Gezeigtes;
  - endgültig geschlossen und unveränderlich;
  - Begründung beim Entfernen;
  - die Moderation von Aera meldet, sperrt und gibt frei, mit Mitteilung an die Person und ohne Anpinnen und ohne gewählte Antwort nach der Sperre;
  - die Seite hebt keine Sperre auf.
  
  Gesamt 711 Tests, Zweige 90.92 %. Ohne die neuen Tests waren es 90.11 %; deshalb sind sie dazugekommen.
- `email`: «tells the author that the team removed …» (131, Zweige 97.56 %).
- `worker`: unverändert grün (330, Zweige 90.09 %). `access`: unverändert grün (116, Zweige 96.58 %).
- `api`: `forum.test.ts` mit 4 neuen Tests:
  - melden, Warteschlange, Entfernen mit E-Mail, Verwerfen, Ablehnungen;
  - Rechtswidriges geht an Aera: Prüfansicht der Moderation mit zweitem Faktor, Sperren und Freigeben über `/v1/admin/locks` und `/unlocks`, gesperrte Antwort ohne Worte, Datenauskunft.
  
  Die Mandantenmatrix hat fünf neue Routen, GET auch als HEAD. Die offene Meldung von A ist jetzt ein Merkmal von A; die Marker stehen jetzt bei 111. Gesamt 1265 Tests, Zweige 92.38 %.
- `web`: `forum/model.test.ts` mit den Pfaden der Meldungen (559).
- `pnpm turbo run lint typecheck test`: Im ersten Lauf waren 41 von 42 Aufgaben grün. Rot war die Typprüfung von `api`, weil die Datenauskunft im neuen Test null sein kann. Danach behoben. Nachgeprüft: `api` `forum.test.ts` 29 von 29, `db` mit Abdeckung 711 Tests, Lint und Typen von `api`, `db` und `web` 6 von 6, `pnpm format:check` grün.
- Browser `e2e/forum.spec.ts`, neuer Test «fans report to the team, which removes or dismisses», bei 1440 und 390 px mit axe:
  - Ohne Meldungen zeigt die Karte «Keine Meldungen offen» ohne «Prüfen». Das Team hat in seinem Forum kein «Melden», die Person bei ihrem eigenen Thema auch nicht.
  - Ein Besuch ohne Konto bekommt beim Melden die Bitte, sich anzumelden.
  - Ein Fan meldet ein Thema:
    - Ohne Grund und Beschreibung abgelehnt, beide Fehler beim Feld.
    - Danach geschickt; ein zweites Mal «Du hast das schon gemeldet.».
    - Dann meldet derselbe Fan eine Antwort. Fans sehen kein «Gemeldet».
  - Das Team:
    - sieht «2 Meldungen offen» und «Gemeldet» am Thema;
    - in «Meldungen prüfen» die beiden, älteste zuerst;
    - verwirft die Meldung zur Antwort;
    - entfernt das Thema, zuerst ohne Begründung abgelehnt.
    
    Danach «Keine Meldungen offen», und das Thema ist weg. Die verworfene Antwort steht noch da.
  - Erster Lauf: rot, beide Breiten. Der Dialog «Thema entfernen» schloss die Warteschlange und damit sich selbst; behoben (die Warteschlange bleibt offen darunter). Danach 2 von 2. Zum Schluss alle drei Forum-Tests zusammen: 6 von 6.
- `e2e/abnahme/seiten.ts`: «Melden» im Reiter «Forum» und die Karte «Moderation» mit Warteschlange als geprüfte Zustände eingetragen.
- Foto-Ablauf `report/studio-31` mit Meldung und Warteschlange: 2 von 2.
- Nicht neu geprüft: Firefox und WebKit (laufen in der CI).

## Teil 6b-2b: Forum, Beiträge zurückhalten mit Wortfilter und erstem Beitrag (18.12.2026)

PRD FO-14, Bild 7 vom 16.12.2026, F-95 Punkte 2 und 3 (beantwortet am 18.12.2026: «Wortliste, zur Prüfung» und «Erster Beitrag im Forum»). Fotos, neu aufgenommen:
- `bilder/31-studio/forum-1440-bild-aera.jpg`: Bild 7 links, Aera rechts. Die Karte «Moderation» zeigt jetzt «1 Beitrag wartet auf Freigabe» mit «Prüfen», «Automatischer Filter» mit «2 Wörter auf der Liste» und «Wörter bearbeiten», dazu «Neue Mitglieder: erster Beitrag wird geprüft». Beide Schalter sind eingeschaltet, wie im Bild.
- `bilder/31-studio/forum-freigeben-1440-aera.jpg` und `-390-aera.jpg`: die Warteschlange «Beiträge freigeben».
- `forum-1440-aera.jpg`, `forum-390-aera.jpg`, `forum-meldungen-…`, `forum-fan-…` und `forum-thema-…`: neu aufgenommen, mit einer wartenden Antwort, die Fans nicht sehen.

### Was gebaut ist

- **Regeln (`domain`):**
  - Die Wortliste hat bis zu `FORUM_FILTER_WORDS_MAX` (100) Einträge mit je höchstens `FORUM_FILTER_WORD_MAX_LENGTH` (50) Zeichen. Ein Eintrag ist ein Wort oder eine Wortfolge.
  - `normalizeFilterWords` lässt leere Zeilen und doppelte Einträge weg. `filterWordsProblem` meldet `too_many`, `too_long` und `not_a_word`; ein Eintrag ohne Buchstaben oder Ziffern würde nie gefunden.
  - `filterHits` findet die Einträge als ganze Wörter, egal ob gross oder klein geschrieben, nach NFKC und mit ß wie ss. Ein Eintrag aus mehreren Wörtern trifft nur, wenn diese Wörter aufeinander folgen. «Werbung» trifft «WERBUNG!», aber nicht «Werbungen».
  - `forumHoldReason` sagt, ob und warum etwas wartet: `filter` vor `first_post`, nie für das Team.
- **Daten (Migration `20261219110000_forum_zurueckhalten`):**
  - `forum_settings` bekommt `filter_on`, `filter_words` und `first_post_review`. Ein CHECK prüft die Wortliste auch in der Datenbank.
  - `forum_topics` und `forum_replies` bekommen `held_at` und `held_reason`. Ein CHECK verlangt: Der Grund steht genau dann, wenn etwas wartet, und nie bei Texten des Teams.
  - Der Trigger `aera_forum_hold_guard` erlaubt nur einen Wechsel, von «wartet» auf «gezeigt». Das geht nur, solange nichts gelöscht oder gesperrt ist.
  - Was wartet, nimmt nichts an: keine Antworten, Wertungen, Stimmen und Meldungen (`aera_forum_hold_shown`). Es wird nicht angepinnt, nicht gesperrt und nicht als Antwort gewählt (`aera_forum_topic_hold_marks`).
  - `reply_count` zählt eine wartende Antwort erst, wenn sie freigegeben ist.
- **Zugriff:** Ein wartendes Thema gehört bis zur Freigabe seiner Autorin oder seinem Autor allein (`access/forum.ts`, Regel `person`). Das Team sieht es wie alles auf seiner Seite. Seine Bilder öffnen nur diese beiden; für andere Fans gibt der Medien-Link 403.
- **API (`routes/forum.ts`):**
  - Beim Erstellen eines Themas und beim Antworten bestimmt `forumHoldReason` aus Titel, Text, Link und Antworten der Umfrage, ob der Beitrag wartet. Die Antwort trägt dann `held: true`.
  - Listen, Zahlen und Antworten zeigen Wartendes nur seiner Autorin oder seinem Autor. Wer etwas mit Wartendem tun will, bekommt `forum_held` (409).
  - `PUT /v1/creators/:id/studio/forum/moderation` mit `{ filter?, words?, firstPostReview? }`, mindestens eine Angabe. Falsche Wörter geben `forum_words_too_many`, `forum_words_too_long` oder `forum_words_not_a_word`.
  - `GET …/studio/forum/held`: Themen und Antworten, älteste zuerst, je mit ganzem Text, Link, Umfrage, Bildern, Autor, Grund und den gefundenen Wörtern, dazu die Gesamtzahl.
  - `POST …/held/:kind/:id/release` zeigt den Beitrag allen.
  - `POST …/held/:kind/:id/decline` mit `{ reason }` entfernt ihn ohne Worte und legt die Bilder in den Papierkorb. Die Person bekommt die E-Mail `forum_removed` mit `outcome: 'declined'`: «… wurde nicht freigegeben», mit der Begründung.
  - Hat die Person den Beitrag schon gelöscht, gibt es `forum_held_gone`.
  - `GET …/forum` gibt dem Team `moderation` mit `openReports`, `held`, `filter`, `words` und `firstPostReview`.
- **Studio «Community» › «Forum» (Bild 7):**
  - Die Karte «Moderation» zeigt Zeilen mit Trennlinien: «N Meldungen offen» mit «Prüfen»; «N Beiträge warten auf Freigabe» mit «Prüfen», nur wenn etwas wartet; «Automatischer Filter» mit Schalter, Zahl der Wörter und «Wörter bearbeiten»; «Neue Mitglieder: erster Beitrag wird geprüft» mit Schalter.
  - Die Schalter speichern sofort. Geht das schief, springen sie zurück und zeigen den Fehler.
  - «Wörter bearbeiten» öffnet «Wörter für den Filter»: ein Feld mit einem Eintrag pro Zeile, geprüft vor dem Senden.
  - «Beiträge freigeben» zeigt jeden Beitrag mit Text, Link, Umfrage und Bildern, mit Zeitpunkt, Grund und den gefundenen Wörtern, dazu «Freigeben» und «Ablehnen». «Ablehnen» fragt nach der Begründung, die die Person per E-Mail bekommt.
  - Die beiden «Prüfen» heissen für Screenreader «Meldungen prüfen» und «Beiträge prüfen, die auf Freigabe warten».
- **Für Fans:**
  - Ein wartendes Thema und eine wartende Antwort tragen «Wird geprüft». Das Thema sagt, dass es alle sehen, sobald das Team es freigibt, und dass Antworten, Wertungen und Meldungen bis dahin nicht möglich sind.
  - Nach dem Senden steht «Thema gesendet. Es wird geprüft …» oder «Antwort gesendet. Sie wird geprüft …».
  - Wartendes zählt in Bereich und Thema nicht mit.

### Entscheide in diesem Teil

- **Erster Beitrag** heisst: Von der Person gibt es im Forum der Seite noch kein Thema und keine Antwort, die gezeigt wurde. Auch eine früher gezeigte und später gelöschte zählt als gezeigt. Wer schon vor dem Einschalten geschrieben hat, ist nicht neu.
- **Der Filter geht vor:** Findet er ein Wort im ersten Beitrag, ist der Grund «Filter», damit das Team sieht, welches Wort.
- **Das Team wartet nie,** auch nicht mit Wörtern der Liste.
- **Abgelehnt bleibt wartend und entfernt.** So zählt ein abgelehnter Beitrag nie als gezeigt, und der nächste Beitrag der Person ist weiter ein erster Beitrag.
- **Ausschalten gibt nichts frei:** Was wartet, bleibt in der Warteschlange, auch wenn ein Schalter ausgeschaltet oder ein Wort gestrichen wird. Steht ein Wort nicht mehr auf der Liste, nennt die Warteschlange es nicht mehr.
- **Freigeben schickt keine E-Mail.** Der Beitrag erscheint einfach, und die Person sieht «Wird geprüft» nicht mehr.
- **Ein eingeschalteter Filter ohne Wörter** ist erlaubt. Die Karte sagt dann «Noch keine Wörter. Ohne Wörter hält der Filter nichts zurück.».

### Abweichungen vom Bild

- «Moderatoren: …» wird weiter nicht gebaut (Rollen im Team, ST-9, Stufe 2).
- Unter «Automatischer Filter» stehen die Zahl der Wörter und «Wörter bearbeiten». Bild 7 zeigt nur den Schalter, aber ohne Wortliste hält der Filter nichts zurück.
- Die Zeile «N Beiträge warten auf Freigabe» steht nur da, wenn etwas wartet. Bild 7 zeigt keine solche Zeile.

### Tests

- `domain`: Wortliste, `filterHits` und `forumHoldReason` im neuen Block «held back for the team» (710 Tests, Zweige 97.66 %).
- `db`: `forum.test.ts` mit 4 neuen Tests. Darin geprüft:
  - die Wortliste auch in der Datenbank;
  - der Grund steht nur bei Wartendem, nie beim Team;
  - Wartendes nimmt keine Antworten, Wertungen, Stimmen, Meldungen und Kennzeichen an;
  - Antworten zählen erst nach der Freigabe; Freigeben geht nur einmal und nicht bei Gelöschtem.
  
  Gesamt 715 Tests, Zweige 90.83 %.
- `access`: Ein wartendes Thema ist nur für seine Autorin oder seinen Autor und das Team offen (117 Tests, Zweige 96.6 %).
- `email`: «did not release» für die abgelehnte Freigabe; ältere Aufträge ohne `outcome` gelten als «entfernt» (132 Tests).
- `api`: `forum.test.ts` mit 4 neuen Tests:
  - Einstellungen speichern und falsche Wörter ablehnen;
  - Filter hält zurück, nur Person und Team sehen es, Freigeben zeigt es allen;
  - Ablehnen mit E-Mail, bei Gelöschtem `forum_held_gone`, ein Bild-Thema mit seinen Bildern (Team und Person öffnen sie, andere Fans bekommen 403);
  - der erste Beitrag wartet, danach nichts mehr.
  
  Die Mandantenmatrix hat vier neue Routen, GET auch als HEAD. Die wartende Antwort von A und das Filterwort von A sind jetzt Merkmale von A; die Marker stehen jetzt bei 114. Gesamt 1274 Tests, Zweige 92.21 %.
- `web`: `forum/model.test.ts` mit den neuen Pfaden und `wordsFromText` (561 Tests).
- `pnpm turbo run lint typecheck test`: Im ersten Lauf waren 41 von 42 Aufgaben grün. Rot war der Lint von `email`, weil eine Variable im neuen Test ungenutzt war. Danach behoben und nachgeprüft: Lint, Typen und Tests von `email` grün (132 von 132), `pnpm format:check` grün.
- Browser `e2e/forum.spec.ts`, neuer Test «the filter and the first post wait for the team, which releases or declines», bei 1440 und 390 px mit axe:
  - Ohne Wörter steht «Noch keine Wörter.». Ein Eintrag aus «!!!» wird beim Feld abgelehnt. Danach werden «Werbung», «Gratis Kurs» und «werbung» als 2 Wörter gespeichert.
  - Beide Schalter werden eingeschaltet und bleiben es nach dem Neuladen. Der Text des Teams mit «Werbung» wartet nicht.
  - Ein neuer Fan schreibt ein Thema; es trägt «Wird geprüft» und den Hinweis, ohne Antwortfeld. Danach schreibt er eine Antwort mit «WERBUNG»; auch sie trägt «Wird geprüft», ohne «Antworten».
  - Ein anderer Fan sieht weder Thema noch Antwort.
  - Das Team sieht «2 Beiträge warten auf Freigabe». In «Beiträge freigeben» stehen beide, älteste zuerst, mit Grund und gefundenem Wort. Das Team gibt das Thema frei und lehnt die Antwort ab, zuerst ohne Begründung abgelehnt.
  - Danach sieht der andere Fan das Thema mit Antwortfeld, und die abgelehnte Antwort ist weg.
  - Erster Lauf: rot, beide Breiten, im letzten Schritt. Der Test lud die Seite der Person mit derselben Adresse samt `#thema-…` nicht neu; der Test lädt jetzt ausdrücklich neu. Das Produkt war nicht betroffen. Danach alle vier Forum-Tests zusammen: 8 von 8.
- `e2e/abnahme/seiten.ts`: «Wird geprüft» im Reiter «Forum» sowie Schalter, Wörter und «Beiträge freigeben» im Studio als geprüfte Zustände eingetragen.
- Foto-Ablauf `report/studio-31`: im ersten Lauf rot, weil «Prüfen» jetzt zweimal in der Karte steht. Behoben: Die Knöpfe heissen für Screenreader «Meldungen prüfen» und «Beiträge prüfen, die auf Freigabe warten». Danach 2 von 2.
- Nicht neu geprüft: Firefox und WebKit (laufen in der CI).

## Teil 6b-2c: Forum, Sperre der Seite und Stummschalten (18.12.2026)

PRD FO-14, Bild 7 vom 16.12.2026, F-95 Punkt 4 (beantwortet am 18.12.2026: «Seitensperre + Stummschalten»). Fotos, neu:
- `bilder/31-studio/forum-stummschalten-1440-aera.jpg` und `-390-aera.jpg`: der Dialog «Sarah R. stummschalten» mit «7 Tage» gewählt.

Die übrigen Fotos von Abschnitt 31 sind unverändert. Der Fotolauf hat sie neu aufgenommen, aber ohne sichtbaren Unterschied; deshalb sind sie nicht neu eingecheckt.

### Was gebaut ist

- **Regeln (`domain`):**
  - `FORUM_MUTE_DAYS` = 1, 7 oder 30 Tage. `forumMuteUntil` rechnet mit Tagen zu 24 Stunden.
  - `forumRestraintOf` sagt, was eine Person vom Schreiben abhält: zuerst die Sperre, weil sie kein Ende hat; eine Stummschaltung nur bis zu ihrem Ende.
- **Daten (Migration `20261219120000_forum_stumm`):**
  - Neue Tabelle `forum_mutes`: je Seite und Person eine Zeile, mit wer, bis wann und seit wann.
  - Ein CHECK verlangt, dass das Ende nach dem Beginn liegt, höchstens 30 Tage später.
  - Der Trigger `aera_forum_mute_check` (AE039) prüft: Das Team wird nie stummgeschaltet, nur jemand aus dem Team schaltet stumm, und eine Zeile wechselt nie Seite oder Person.
  - Die Sperre bleibt die eine Sperre der Seite in `inbox_blocks`, dieselbe wie im Postfach.
  - Beim Löschen eines Kontos verschwinden seine Stummschaltungen mit (Zahl `forumMutes` im Audit-Eintrag).
  - Neue Hilfen `muteInForum` (erneutes Stummschalten setzt ein neues Ende) und `liftForumMute`.
- **Zugriff (`access`):**
  - `forumRights` gibt neu `restraint` zurück: gesperrt, stummgeschaltet bis …, oder null.
  - Ist jemand eingeschränkt, sind «Thema starten» und «Antworten» verweigert. Wertungen und Umfragen hängen schon an «Antworten», das Hochladen von Bildern an «Thema starten».
  - Lesen bleibt offen. Für das Team gilt nie eine Einschränkung.
  - Wo jemand einen Bereich nicht lesen darf, nennt die Prüfung keine Einschränkung.
- **API (`routes/forum.ts`):**
  - Alle Schreibwege prüfen zuerst die Einschränkung: Thema, Antwort, Wertung von Thema und Antwort, Umfrage, Bild hochladen, Wahl der Antwort, Kennzeichen durch die Autorin. Fehler 403 `forum_blocked` oder `forum_muted`.
  - Melden und das Löschen eigener Beiträge bleiben erlaubt.
  - `GET …/forum` gibt `me.restraint` und dem Team in `moderation` die Zahl `restrained`.
  - Themen und Antworten tragen `author.person`: die Person, nur für das Team und nur bei Fans. Sonst null.
  - `canChooseAnswer` ist für eingeschränkte Fans false.
  - Neue Routen für das Team:
    - `GET …/studio/forum/people`: Gesperrte und aktuell Stummgeschaltete, neueste zuerst, bis 100, dazu die Gesamtzahl.
    - `GET …/studio/forum/people/:userId`: Name und Zustand einer Person.
    - `PUT …/people/:userId/restraint` mit `{ kind: 'muted', days: 1 | 7 | 30 }` oder `{ kind: 'blocked' }`.
    - `DELETE …/people/:userId/restraint` hebt Stummschaltung und Sperre auf.
  - Die Routen kennen nur Personen, die im Forum der Seite als Fan geschrieben haben oder schon eingeschränkt sind. Das Team, gelöschte Konten und alle anderen ergeben 404.
  - Sperren und Aufheben melden ein offenes Postfach der Person über `announce`, wie die Sperre im Postfach.
- **Studio «Community» › «Forum»:**
  - An Themen und Antworten von Fans steht für das Team «Stummschalten». Für Screenreader heisst der Knopf «{Name} stummschalten oder sperren».
  - Der Dialog bietet «1 Tag», «7 Tage», «30 Tage» und «Sperren». Er sagt, dass die Sperre für die ganze Seite gilt, auch im Postfach. Ist die Person schon eingeschränkt, zeigt er den Zustand und «Aufheben».
  - Die Karte «Moderation» zeigt «N Personen stummgeschaltet oder gesperrt» mit «Ansehen». Die Liste «Stummgeschaltet und gesperrt» bietet bei jeder Person «Aufheben».
- **Für Fans:**
  - Stummgeschaltet: «Du bist bis {Datum} stummgeschaltet. Lesen kannst du weiter.»
  - Gesperrt: «Die Seite hat dich gesperrt. Im Forum kannst du weiter lesen, aber nichts mehr schreiben, werten oder abstimmen.»
  - Der Hinweis steht über den Themen und unter einem Thema an der Stelle des Antwortfelds. «Thema erstellen», das Antwortfeld, die Pfeile und «Als Antwort markieren» fehlen dann.

### Entscheide in diesem Teil

- **Eine Sperre für die ganze Seite.** Das Forum hat keine eigene Sperre. Wer im Forum sperrt, sperrt auch im Postfach, und Aufheben gilt in beiden. So steht es in F-95 Punkt 4.
- **Die Sperre geht vor:** Ist jemand gesperrt und stummgeschaltet, zeigt die Seite die Sperre. «Aufheben» hebt beides auf.
- **Erneut stummschalten setzt ein neues Ende,** auch ein früheres. Ist die Zeit vorbei, kann die Person ohne weiteres Zutun wieder schreiben.
- **Was eingeschränkte Fans weiter dürfen:** lesen, melden und eigene Beiträge löschen. Das Kennzeichen des eigenen Themas ändern und die Antwort wählen gelten als Schreiben und sind gesperrt.
- **Die Liste zeigt Name oder E-Mail.** Das Team muss wissen, wen es eingeschränkt hat; die E-Mail sieht es schon unter «Mitglieder».
- **Keine E-Mail an die Person.** Sie sieht den Hinweis, sobald sie das Forum öffnet. F-95 verlangt keine Nachricht.

### Abweichungen vom Bild

- Bild 7 zeigt weder «Stummschalten» noch die Liste. Die Zeile in der Karte «Moderation» steht nur da, wenn jemand eingeschränkt ist.

### Tests

- `domain`: Block «kept out of the forum (F-95 point 4)» (712 Tests, Zweige 97.67 %).
- `db`: Stummschalten, neues Ende, Aufheben, nur auf der eigenen Seite. Die Datenbank lehnt das Team, Fremde, 0 Tage und 31 Tage ab und lässt keinen Wechsel der Person zu. Beim Löschen eines Kontos verschwinden die Stummschaltungen.
- `access`: Eine stummgeschaltete oder gesperrte Person liest, schreibt aber nicht. Die Sperre geht vor, eine abgelaufene Stummschaltung zählt nicht, das Team ist nie eingeschränkt. Wo nicht gelesen werden darf, keine Angabe (119 Tests, Zweige 96.7 %).
- `api`: `forum.test.ts` mit 2 neuen Tests:
  - Nur 1, 7 oder 30 Tage, nur durch das Team, nur für Fans des Forums.
  - Jeder Schreibweg gibt `forum_muted`; Melden und Löschen gehen weiter; ein neues Ende; die Stummschaltung endet von selbst; Aufheben.
  - Die Sperre gilt auch im Postfach, geht vor der Stummschaltung, und die Liste ist richtig.
  
  Fünf ältere Erwartungen kennen jetzt `author.person` und `moderation.restrained`. Die Mandantenmatrix hat vier neue Routen, GET auch als HEAD; A hat einen stummgeschalteten Fan.
- `web`: `forum/model.test.ts` mit `restraintBody`.
- Browser `e2e/forum.spec.ts`, neuer Test «the team mutes a fan for days or blocks them; they read on», bei 1440 und 390 px mit axe:
  - Ohne Wahl kommt «Wähl aus, wie lange.». Mit «7 Tage» liest der Fan weiter, ohne Antwortfeld, Pfeile und «Thema erstellen».
  - Danach sperrt das Team; der Dialog zeigt erst den alten Zustand.
  - In der Liste hebt das Team auf, und der Fan schreibt wieder.
  - Erster Lauf grün. Danach alle fünf Forum-Tests zusammen: 10 von 10.
- `e2e/abnahme/seiten.ts`: zwei neue geprüfte Zustände, abnahme.test 4 von 4.
- Fotolauf `report/studio-31`: 2 von 2.
- Nicht neu geprüft: Firefox und WebKit (laufen in der CI).
- Voller Lauf `turbo run lint typecheck test`, 42 Aufgaben:
  - Alle Tests grün: `db` 717 Tests (Zweige 90.9 %), `api` 1282 Tests (Zweige 92.14 %), `web` 562 Tests.
  - Eine Aufgabe schlug fehl: eslint meldete in `e2e/forum.spec.ts` ein `let`, das `const` sein muss. Behoben; danach sind eslint, tsc und prettier grün.
- Schönheitsfehler, offen: Im Dialog steht «Wie lange?» ohne Abstand direkt unter der Einleitung.

## Teil 6c-1: Forum, Folgen und Speichern (19.12.2026)

Gebaut nach F-96 Punkt 1 («Automatisch + Liste»), PRD FO-12.

### Gebaut

- **domain:** `FORUM_TOPIC_LISTS` (`followed`, `saved`).
- **Datenbank** (Migration `20261219130000_forum_folgen`):
  - `forum_topic_follows`: je Person und Thema eine Zeile mit `following` und `seen_at` (wann die Person das Thema zuletzt geöffnet hat). Ein CHECK hält `seen_at` nicht vor dem Anlegen.
  - `forum_topic_saves`: je Person und Thema eine Zeile mit `saved_at`.
  - Ein Trigger lehnt den Wechsel von Seite, Thema oder Person ab (AE039).
  - Beide Tabellen gehören zur Seite (`creator_id`, Mandantenfilter) und verschwinden mit dem Konto; das Löschprotokoll zählt sie.
  - `packages/db/src/forum-follows.ts`: `followWhenWriting`, `setFollowing`, `markTopicSeen`, `setSaved`.
- **API (`routes/forum.ts`):**
  - Wer ein Thema erstellt oder antwortet, folgt ihm, in derselben Transaktion wie der Beitrag. Gab es schon eine Zeile, wird nur «gesehen» nachgeführt.
  - `PUT …/topics/:topicId/follow` mit `{ following }`, `PUT …/save` mit `{ saved }`, `POST …/seen` (204). Alle drei verlangen die Anmeldung und das Recht zu lesen; wer nicht lesen darf, bekommt wie bisher keinen Inhalt.
  - `GET …/forum/topics?list=followed|saved`: nur Themen in Bereichen, die die Person lesen darf. Ohne Anmeldung eine leere Liste. «Gefolgt» nach der neuesten Antwort, «Gespeichert» nach dem Zeitpunkt des Speicherns.
  - Jede Themenliste trägt `newReplies`: Antworten anderer Personen seit dem letzten Öffnen, nur in gefolgten und lesbaren Themen. Entfernte, gesperrte und zurückgehaltene Antworten zählen nicht.
  - Ein Thema trägt `canFollow`, `following` und `saved`.
- **Seite, Reiter «Forum»:**
  - Unter den Bereichen steht für Angemeldete «Deine Themen» mit «Gefolgt» und «Gespeichert». In diesen Listen fallen Sortierung und Kennzeichen-Filter weg; der Titel der Liste steht an ihrer Stelle.
  - Leer: «Du folgst noch keinem Thema. …» und «Noch nichts gespeichert. …».
  - Auf der Karte steht «1 neue Antwort» oder «N neue Antworten». Wer das Thema öffnet, hat sie gelesen; die Zahl verschwindet sofort.
  - Im Thema unter dem Titel «Folgen» / «Nicht mehr folgen» und «Speichern» / «Nicht mehr speichern», mit Bestätigung für Screenreader. Wer in einem Thema antwortet, sieht danach «Nicht mehr folgen».
  - «Nicht mehr folgen» in «Gefolgt» und «Nicht mehr speichern» in «Gespeichert» nehmen das Thema gleich aus der Liste.

### Entscheide in diesem Teil

- **«Nicht mehr folgen» hält.** Wer einem Thema nicht mehr folgt und später darin antwortet, folgt ihm nicht wieder. Sonst wäre das Abbestellen nach jeder Antwort weg.
- **Speichern ohne Mitteilungen.** So steht es in F-96; «Gespeichert» und «Gefolgt» sind unabhängig.
- **Zweimal speichern ändert den Platz nicht.** Die Liste zeigt, wann ein Thema zuerst gespeichert wurde.
- **«Deine Themen» nur auf der Seite.** Im Studio bleibt die Spalte wie in Bild 7. «Folgen» und «Speichern» stehen auch dort im Thema; das Team folgt seinen eigenen Themen automatisch.
- **Die Schaltflächen beginnen mit einem Verb:** «Nicht mehr speichern» statt «Gespeichert».
- **Schreibweise:** Die Zahl auf der Karte heisst «Kommentare», wie bisher; die neue Zahl heisst «neue Antworten», wie in F-96 und im Thema («Antworten»). Beide stehen nebeneinander; ob die Karte auch «Antworten» sagen soll, entscheidet Alexander bei Gelegenheit.

### Fotos

- `bilder/31-studio/forum-gefolgt-1440-aera.jpg` und `-390-aera.jpg` (neu): «Gefolgt» mit «1 neue Antwort», nachdem das Team noch einmal geantwortet hat.
- `forum-fan-…` und `forum-thema-…` neu aufgenommen: «Deine Themen» in der Spalte, «Nicht mehr folgen» und «Speichern» im Thema.

### Tests

- `db`: Block «following and saving topics (FO-12, F-96 point 1)» mit 3 Tests: Folgen beim Schreiben, «gesehen» geht nicht zurück, «Nicht mehr folgen» hält, AE039 und CHECK; einmal speichern mit erstem Platz, Entfernen, keine fremde Seite; Löschen des Kontos mit Protokoll.
- `api`: `forum.test.ts`, Block mit 2 Tests: Folgen, Speichern und Gesehen nur angemeldet und nur lesbar; automatisches Folgen; die Zahl neuer Antworten (ohne eigene, zurückgehaltene und entfernte); beide Listen in ihrer Reihenfolge; ein Thema, das nicht mehr lesbar ist, fällt aus den Listen. Mandantenmatrix: drei neue Routen und die beiden Listen; A's Fan folgt und speichert A's gesperrtes Thema. forum und tenancy zusammen 478 von 478.
- `web`: `forum/model.test.ts` mit den Pfaden und `afterOwnMark` (24 Tests).
- Browser `e2e/forum.spec.ts`, neuer Test «fans follow and save topics and see the new answers», bei 390 und 1440 px mit axe: leere Liste, Speichern, Antworten folgt, «1 neue Antwort» nach der Antwort des Teams, nach dem Öffnen gelesen (auch nach dem Neuladen), «Nicht mehr folgen» und «Nicht mehr speichern» leeren die Listen. Erster Lauf grün; danach alle sechs Forum-Tests zusammen: 12 von 12.
- `e2e/abnahme/seiten.ts`: ein neuer geprüfter Zustand, abnahme.test 4 von 4.
- Fotolauf `report/studio-31`: 2 von 2.
- Nicht neu geprüft: Firefox und WebKit (laufen in der CI).
- Voller Lauf `turbo run lint typecheck test`, 42 Aufgaben:
  - Erster Lauf: 41 von 42 grün. Rot war `api` `broadcasts.test.ts` «sends three a day in Zurich, and again the next day» (429 statt 201). Das hat nichts mit 6c-1 zu tun, sondern mit dem Datum. Der Test stellt die Uhr der API auf den 18.12.2026, die Datenbank stempelte `created_at` aber mit der echten Zeit. Seit dem 19.12. lagen die drei Rundnachrichten deshalb im «nächsten Tag».
  - Behoben an der Wurzel: `broadcasts.write` nimmt den Zeitpunkt der API (`at`) und stempelt damit; Tag und Stempel kommen so von derselben Uhr. Neuer `db`-Test «stamps a broadcast by the caller’s clock when it gives one». Im Betrieb ändert sich nichts, dort gehen beide Uhren gleich.
  - Zweiter Lauf: 42 von 42 grün. `db` 721 Tests (Zweige 90.85 %), `api` 1287 Tests (Zweige 92.18 %), `web` 566 Tests. eslint, tsc und prettier grün.

## Teil 6c-2: Forum, Suche (19.12.2026)

Gebaut nach F-96 Punkt 3 («Nur Lesbares»), PRD FO-12.

### Gebaut

- **Datenbank** (Migration `20261219140000_forum_suche`): `forum_topics.search_text` aus Titel und Text, `forum_replies.search_text` aus dem Text, beide von Postgres erzeugt (Konfiguration «simple», wie bei den Beiträgen). Gelöschte Themen und Antworten haben keinen Text und damit keine Wörter.
- **`packages/db/src/forum-search.ts`** (`db.forumSearch.topics`): eine gebundene Abfrage, gefiltert nach `creator_id`.
  - Sie sucht nur in den Bereichen, die der Aufrufer nennt. Die API nennt nur die Bereiche, die die Person lesen darf (die eine Zugriffsprüfung).
  - Ein Thema wird gefunden, wenn jedes Wort vom Wortanfang an im Titel, im Text oder in einer seiner Antworten steht. Die Wörter dürfen auf Thema und Antworten verteilt sein.
  - Nicht gefunden wird, was gelöscht ist, was die Moderation gesperrt hat und was auf das Team wartet. Ausnahme: Was auf das Team wartet, findet die Person, die es geschrieben hat.
- **API:** `GET …/forum/topics?q=…` (bis 100 Zeichen), mit Bereich, Kennzeichen, Sortierung und auch in «Gefolgt» und «Gespeichert». Eine Suche findet höchstens 1000 Themen, die neuesten; die gewählte Sortierung ordnet sie. Ohne Wörter (zum Beispiel «!!») wird nicht gesucht.
- **Seite und Studio, Reiter «Forum»:**
  - Über der Themenliste steht ein Suchfeld «Titel, Text, Antworten» mit «Suchen» und «Suche löschen», gebaut wie die Suche über Beiträge. Es heisst «Forum durchsuchen» oder ««{Bereich}» durchsuchen».
  - Die Zahl der Treffer wird Screenreadern angesagt («1 Thema gefunden.»).
  - Leer: «Keine Themen mit «…». Versuch es mit anderen Wörtern.», im Bereich mit dem Hinweis auf «Alle Themen».

### Entscheide in diesem Teil

- **Aus gesperrten Bereichen findet die Suche nichts, auch keinen Titel.** In der Liste ohne Suche zeigt ein gesperrter Bereich wie bisher Titel und Zahlen hinter Milchglas (M-13). Ein Treffer würde aber verraten, dass gesperrter Text das Wort enthält.
- **Wörter dürfen über Thema und Antworten verteilt sein.** «Kamera Abend» findet ein Thema mit «Kamera» im Titel und «Abend» in einer Antwort.
- **Die Suche bleibt beim Wechsel des Bereichs stehen** und sucht dort weiter. «Suche löschen» zeigt wieder alles.
- **Umfrage-Optionen und Links** werden nicht durchsucht; F-96 nennt Titel, Text und Antworten.
- **Kein eigener Index (GIN).** Die Beitragssuche hat auch keinen; Prisma kann solche Indizes nicht beschreiben und würde sie bei der nächsten Migration wieder löschen wollen. Bei grossen Foren lässt sich einer mit einer eigenen Migration nachziehen.

### Fotos

- `bilder/31-studio/forum-suche-1440-aera.jpg` und `-390-aera.jpg` (neu): «Ringlicht» findet die Frage über die Antwort des Teams.
- `forum-fan-…` und `forum-gefolgt-…` neu aufgenommen, weil das Suchfeld jetzt über der Liste steht.

### Tests

- `db`: Block «the search over the forum (F-96 point 3)» mit 3 Tests:
  - Wortanfänge in Titel, Text und Antwort; Wörter über Thema und Antwort verteilt.
  - Gelöschtes und Wartendes zählt nicht, ausser für die Person, die es schrieb.
  - Nur die genannten Bereiche und nur die eigene Seite.
  - Ungültige Wörter, Kennungen und Grenzen werden abgelehnt.
  - Nicht in der Datenbank geprüft: von der Moderation gesperrte Themen und Antworten. Sie lassen sich nur über `moderation_actions` sperren; die Bedingung ist dieselbe wie für Gelöschtes.
- `api`: Block «the search (F-96 point 3)» mit 2 Tests:
  - Ein Follower sieht den gesperrten Titel in der Liste, die Suche findet ihn nicht, auch nicht im gesperrten Bereich selbst. Ein Mitglied findet ihn.
  - Ohne Anmeldung wird nur Öffentliches gefunden.
  - Die Suche funktioniert mit Sortierung und in «Gefolgt»; «!!» sucht nicht; 101 Zeichen geben 400.
  - Was wartet, findet nur die Person, die es schrieb.
- Mandantenmatrix: zwei Suchproben mit den Wörtern aus A's Thema und A's Antwort, anonym, als B und als Fan ohne Zugang. tenancy 441 von 441.
- `web`: `forum/model.test.ts` mit `q` in den Pfaden.
- Browser `e2e/forum.spec.ts`, neuer Test «fans search the forum, only where they may read», bei 390 und 1440 px mit axe:
  - Treffer über den Titel und über eine Antwort; der gesperrte Bereich findet nichts.
  - Der Leerzustand im Bereich, «Suche löschen» mit Fokus zurück ins Feld, «Alle Themen».
  - Erster Lauf grün.
- `e2e/abnahme/seiten.ts`: ein neuer geprüfter Zustand, abnahme.test 4 von 4.
- Fotolauf `report/studio-31`: 2 von 2.
- Nicht neu geprüft: Firefox und WebKit (laufen in der CI).
- Voller Lauf `turbo run lint typecheck test`, 42 Aufgaben: 41 grün. `db` 724 Tests (Zweige 91 %), `web` 566 Tests, eslint und tsc grün.
  - `format:check` meldete nach dem ersten Commit zwei Dateien (`Forum.tsx`, `packages/db/src/index.ts`), nur Zeilenumbrüche; mit prettier formatiert und im nächsten Commit nachgereicht, danach grün.
  - Rot war in `api` nur die Architekturregel 4: Handgeschriebenes SQL braucht einen geprüften Eintrag, und `forum-search.ts` hatte noch keinen. Der Eintrag ist ergänzt (eine gebundene Abfrage, nach `creator_id` gefiltert, jedes Wort ein Parameter); danach `architecture.test` 8 von 8.
  - Die übrigen 1288 Tests von `api` waren schon im vollen Lauf grün.
  - Danach `api` noch einmal ganz: 1289 von 1289 (Zweige 92.19 %).

## Teil 6c-3: Forum, Erwähnungen (19.12.2026)

Gebaut nach F-96 Punkt 4 («Alle Mitglieder»), PRD FO-11.

### Gebaut

- **Regeln** (`packages/domain`, Forum):
  - Eine Erwähnung ist «@» und ein ganzer Name: nicht direkt nach einem Buchstaben oder einer Ziffer und nicht, wenn danach ein Buchstabe oder eine Ziffer folgt. «@Anna» erwähnt also nicht «Anna Muster».
  - Höchstens 10 Erwähnungen je Beitrag. Vorgeschlagen werden höchstens 8 Personen; gesucht wird mit bis zu 60 Zeichen.
- **Datenbank** (Migration `20261219150000_forum_erwaehnungen`): Tabelle `forum_mentions` mit Seite, Thema, Antwort (leer beim Thema selbst), erwähnter Person (leer für das Team), Person, die schrieb, und dem Namen zur Zeit der Erwähnung.
  - Zeilen werden nur angelegt, nie geändert (Trigger). Man kann sich nicht selbst erwähnen (CHECK).
  - Die Löschung eines Kontos nimmt die Erwähnungen der Person mit, und die, die sie als Fan geschrieben hat.
- **Wer vorgeschlagen wird** (`packages/db/src/forum-mentions.ts`): eine gebundene Abfrage, gefiltert nach `creator_id`. Sie umfasst:
  - Mitglieder und Follower der Seite, also alle mit einer gültigen Stufe. Follower haben die kostenlose Stufe (F-41).
  - Wer im Forum der Seite als Fan geschrieben hat.
  - Nicht vorgeschlagen werden gelöschte und gesperrte Konten, Personen ohne Namen, Personen, die die Seite gesperrt hat, die Person selbst und das Team.
  - Der Name passt am Anfang oder nach einem Leerzeichen («kel» findet «Ben Keller»).
- **Zugriff:** `forumMentionables` in der einen Zugriffsprüfung, nur für angemeldete Personen.
- **API:**
  - `GET /v1/creators/:creatorId/forum/mentions?q=…&topic=…` oder `&forum=…` liefert die Vorschläge.
  - Vorschläge bekommt nur, wer im Thema antworten oder im Bereich ein Thema erstellen darf. In einem gesperrten oder auf Freigabe wartenden Thema gibt es keine.
  - Ohne Buchstaben nach «@» kommt nur das Team.
  - Es gibt eine Grenze je Person und Stunde (`FORUM_MENTION_LOOKUPS_PER_USER_PER_HOUR`, Standard 600). Die Antwort wird nicht zwischengespeichert.
  - Neue Themen und Antworten nehmen die gewählten Kennungen mit (`mentions`). Der Server zählt eine Erwähnung nur, wenn die Person vorgeschlagen werden darf und ihr Name als «@Name» im Text steht. Eine unbekannte Kennung gibt 422 `mention_unknown`, mehr als 10 geben 422 `mentions_too_many`.
  - Themen und Antworten liefern ihre Erwähnungen mit Namen, damit die Seite sie hervorheben kann. Entfernte Beiträge liefern keine.
- **Seite und Studio:**
  - Das Feld «Antwort schreiben» und der Text beim Erstellen eines Themas schlagen beim Tippen von «@» Personen vor. Darunter steht der Hinweis «Mit «@» erwähnst du jemanden.».
  - Bedient wird die Liste mit Pfeil hoch und runter, Enter oder Tab und Escape oder mit der Maus. Als Combobox ist sie für Screenreader angeschlossen; die Zahl der Treffer wird angesagt.
  - Ohne Treffer steht dort «Niemand mit diesem Namen gefunden.».
  - Erwähnungen stehen im Text fett.

### Entscheide in diesem Teil

- **Das Team ist ein Eintrag unter dem Namen der Seite.** Die Personen im Team werden nicht einzeln vorgeschlagen; auch im Forum schreibt das Team unter dem Namen der Seite. Eingetragen bei F-96 unter «Festlegungen».
- **Die Kennungen in den Vorschlägen sind je Seite verschlüsselt.** Die Seite sieht nie die Nutzer-ID. Eine Kennung, die auf einer anderen Seite ausgegeben wurde, gilt hier nicht.
- **Nach einem Leerzeichen ohne Treffer zeigt das Feld keine Liste.** Sonst stünde nach jeder Erwähnung beim Weiterschreiben «Niemand …» unter dem Feld. Ein schon gewählter Name gilt nicht als neue Suche.
- **Wer schon im Text steht, wird mit seinem Namen zur Zeit der Erwähnung gespeichert.** Ändert die Person später ihren Namen, bleibt der Text, wie er geschrieben wurde.

### Was noch fehlt (ausdrücklich, nicht still)

- **Mitteilungen über Erwähnungen** kommen mit Teil 6c-4 (Glocke und E-Mail). 6c-3 speichert die Erwähnungen schon, damit 6c-4 sie verschicken kann.
- Für Beiträge, die auf die Freigabe des Teams warten, gibt es die Mitteilung erst ab der Freigabe. Das gehört ebenfalls zu 6c-4.

### Fehler beim Bauen gefunden

- Auf dem Foto stand nach der Auswahl «@Sarah R. ast du das auch schon probiert?h». Die Schreibmarke wurde erst im nächsten Bild gesetzt, und eine schneller getippte Taste landete am Ende des Textes. Jetzt wird die Schreibmarke gesetzt, sobald der Text den Namen enthält. Der Browsertest tippt seitdem direkt nach Enter weiter und prüft den Text; der Fotolauf prüft den gesendeten Text ebenfalls.

### Fotos

- `bilder/31-studio/forum-erwaehnen-1440-aera.jpg` und `-390-aera.jpg` (neu): «@Sa» im Feld «Antwort schreiben» schlägt «Sarah R.» vor.
- `forum-erwaehnt-…` (neu): die gesendete Antwort mit «@Sarah R.» in Fett.
- `forum-thema-…` neu aufgenommen, weil unter dem Antwortfeld jetzt der Hinweis steht.

### Tests

- `domain`: `mentionsName` und `mentionParts` (ganze Namen, Grenzen, längster Name zuerst). forum.test 32 von 32.
- `db`: Block «mentions with «@» (FO-11, F-96 point 4)» mit 3 Tests:
  - Wer vorgeschlagen wird und wer nicht.
  - Treffer am Wortanfang; `%` und `_` werden als Zeichen gesucht.
  - Nur die eigene Seite; ungültige Kennungen und Grenzen werden abgelehnt.
  - Kontolöschung.
  - 3 von 3.
- `access`: `forumMentionables` nur angemeldet, ohne die Person selbst und ohne das Team.
- `api`: Block «mentions with «@» (F-96 point 4, FO-11)» mit 3 Tests, 3 von 3:
  - Vorschläge im Thema und im Bereich; nicht ohne Recht zum Schreiben, nicht im gesperrten Thema, nicht anonym.
  - Das Team als ein Eintrag; das Team selbst bekommt sich nicht vorgeschlagen.
  - Gespeicherte Erwähnungen bei Thema und Antwort. Wer gewählt ist, aber nicht mehr im Text steht, zählt nicht. Wen die Seite sperrt, der wird nicht mehr erwähnt.
  - Kennungen einer anderen Seite, veränderte und unbekannte Kennungen geben 422; mehr als 10 geben 422.
  - Die Grenze je Stunde gibt 429.
- Mandantenmatrix: Vorschläge als GET und HEAD; in A's Thema steht eine Team-Erwähnung mit dem Namen von A, die B und Fans ohne Zugang nicht sehen. tenancy 443 von 443.
- Architekturregeln 1 und 4 mit Eintrag für `forum-mentions.ts` (liest `entitlements`, eine gebundene Abfrage nach `creator_id`); 8 von 8.
- `web`: `forum/model.test.ts` mit `mentionTypingAt`, `withMention` und `mentionHandles`; 28 von 28.
- Browser `e2e/forum.spec.ts`, neuer Test «fans mention members and the team with «@»», bei 390 und 1440 px mit axe:
  - Ben wählt Anna mit Enter und schreibt sofort weiter; das Team wählt er per Klick.
  - «@Zora» zeigt «Niemand …»; Escape schliesst die Liste.
  - Die gesendete Antwort zeigt beide Erwähnungen fett.
  - Anna startet ein Thema und findet Ben mit «@kel».
  - Erster Lauf: 1440 rot. Nach der Auswahl ging die Liste wieder auf und verdeckte «Antwort senden». Behoben (siehe oben), danach 2 von 2. Nach der Korrektur der Schreibmarke noch einmal 2 von 2.
- `e2e/abnahme/seiten.ts`: ein neuer geprüfter Zustand.
- Fotolauf `report/studio-31`: 2 von 2.
- Voller Lauf `turbo run lint typecheck test`, 42 Aufgaben: 41 grün, rot war `web` lint. Alle Tests grün:
  - `api` 1294 (Zweige 92.21 %), `db` 727 (Zweige 91.03 %), `domain` 714, `web` 570, `access` 120 (Zweige 96.75 %).
  - Die drei Lint-Fehler: ein unbenutzter Import in `Forum.tsx`, ein `setState` direkt im Effekt und ein Ref, das als Eigenschaft übergeben und verändert wurde (`MentionField.tsx`). Behoben: Die Vorschläge werden jetzt beim Tippen verworfen, nicht im Effekt; das Feld nimmt den Ref des Aufrufers oder einen eigenen. Danach `web` lint und tsc grün und `forum/model.test` 28 von 28.
- `format:check` vor dem Commit: drei Dateien nur mit Zeilenumbrüchen, mit prettier formatiert, danach grün.
- Danach `e2e/forum.spec.ts` ganz, bei 390 und 1440 px: erster Lauf 15 von 16.
  - Rot war der ältere Test «labels, rules, pins, closing and the chosen answer (Teil 6b-1)» bei 390 px. axe meldete «target-size» für den Stift «Fragen an uns bearbeiten».
  - Derselbe Fehler kam auch ohne die Änderungen von 6c-3 am Forum. Grund ist die Stelle, an der der Test prüft: Nach dem Öffnen des Themas lag der Stift halb unter der festen Leiste des Studios (32 px hoch, 9 px davon über dem Bildrand). axe zählt den verdeckten Teil nicht. Der Knopf selbst ist 32 × 32 px.
  - Der Test rollt jetzt vor der Prüfung nach oben, mit Kommentar. Danach 16 von 16.

## Teil 6c-4a: Die Glocke (19.12.2026)

Gebaut nach F-96 Punkt 2 («Alles schon jetzt») und F-97 («Jeder neue Beitrag»). Die gebündelte E-Mail fürs Forum folgt mit Teil 6c-4b.

### Gebaut

- **Datenbank:**
  - Migration `20261219160000_glocke`: Tabelle `bell_items` mit Person, Seite, Art (`forum_reply`, `forum_mention`, `new_post`, `broadcast`, `inbox_answer`), Ziel, Zeitpunkt und gelesen am.
  - Je Art passt genau ein Ziel (CHECK `bell_items_target_valid`), und «gelesen» liegt nie vor der Mitteilung (CHECK `bell_items_times_valid`).
  - Antworten in einem gefolgten Thema bilden eine Zeile je Thema; eine neue Antwort macht sie wieder ungelesen und rückt sie nach oben.
  - Migration `20261219170000_beitrag_glocke`: Tabelle `post_notices` mit genau einem Zustand je Beitrag, «fällig ab» oder «erledigt» (CHECK `post_notices_state_valid`).
  - Bestehende Beiträge werden als erledigt eingetragen, geplante mit ihrem Zeitpunkt. So bekommt niemand nachträglich Mitteilungen über alte Beiträge.
  - Die Löschung eines Kontos nimmt seine Zeilen mit.
- **Wer eine Mitteilung bekommt** (`packages/db/src/bell.ts`):
  - **Antwort:** Wer dem Thema folgt, ausser der Person, die schrieb.
  - **Erwähnung:** Wen die Antwort oder das Thema nennt. Das Team bekommt eine Zeile unter dem Namen der Seite; jede Person im Team sieht sie.
  - Zurückgehaltene Beiträge (6b-2b) melden sich erst, wenn das Team sie freigibt.
  - **Neuer Beitrag** (F-97): jede Person, die den ganzen Beitrag lesen darf, nach der einen Zugriffsprüfung, ausser dem Team.
    - Geplante Beiträge melden sich ab der Veröffentlichung.
    - Bei frühem Zugang (5a) kommen die übrigen Stufen dazu, sobald er für sie endet.
    - Das läuft im Worker. Dazu gibt es einen Job je Beitrag und Zeitpunkt; der Sweep holt verpasste nach (`duePostNotices`).
  - **Rundnachricht:** jede empfangende Person, im selben Lauf wie das Postfach.
  - **Antwort im Postfach:** der Fan, wenn das Team antwortet.
- **Zugriff:** Neu ist `access.teamOf(creatorId)`. Es nennt das Team einer Seite für den Server; die Glocke liest `creator_members` nicht selbst (Regel 1).
- **API:**
  - `GET /v1/me/bell` liefert `{unread, items}`. Das sind alle ungelesenen Mitteilungen, aufgefüllt mit gelesenen bis 20. Die Antwort wird nicht zwischengespeichert.
  - Vor der Ausgabe prüft die Glocke jede Zeile erneut über die eine Zugriffsprüfung: ob die Seite sichtbar ist, ob Thema oder Beitrag lesbar ist und ob das Postfach-Gespräch noch besteht.
    - Was die Person nicht mehr lesen darf, fällt weg, auch der Titel.
    - Eine Erwähnung, deren Text entfernt wurde, fällt ebenfalls weg.
  - `POST /v1/me/bell/read` mit `{all: true}` oder `{ids}` (1 bis 100).
  - Gelesen wird auch beim Lesen selbst:
    - Ein geöffnetes Thema markiert seine Antworten und Erwähnungen.
    - Das geöffnete Gespräch im Postfach markiert die Antwort im Postfach.
    - Eine gelesene Rundnachricht markiert ihre Zeile.
- **Web:**
  - Die Glocke steht in jeder Kopfleiste einer angemeldeten Person: Startseite und Entdecken, die Seite eines Creators, «Mein Bereich» und Studio, Konto, Postfach und Bibliothek.
  - Der Knopf trägt die Zahl ungelesener Mitteilungen, ab 100 steht «99+». Sein Name lautet «Mitteilungen, 3 neu».
  - Die Liste öffnet unter dem Knopf, auf dem Handy über die ganze Breite. Sie hat den Titel «Mitteilungen», «Alle als gelesen markieren» und für ungelesene Zeilen «Neu».
  - Eine Zeile führt zum Thema (`/forum#thema-…`), zum Beitrag, zu «Von {Seite}» im Postfach oder zum Gespräch und markiert sich dabei als gelesen.
  - Escape und ein Klick daneben schliessen die Liste; der Fokus geht zurück an den Knopf.
  - Leer: «Noch nichts Neues.» mit Hinweis. Fehler: «Erneut versuchen».
  - Die Glocke lädt neu beim Öffnen, wenn das Fenster den Fokus bekommt, wenn der Tab sichtbar wird, und alle 60 Sekunden.
  - Eine Sitzung, deren zweiter Faktor noch aussteht, zeigt keine Glocke (`bellReady`); die API würde sie ablehnen.

### Entscheide in diesem Teil

- **F-97:** Jeder neue Beitrag kommt in die Glocke (Entscheid von Alexander). Die Festlegungen von Claude stehen bei F-97:
  - Nur wer den ganzen Beitrag lesen darf, bekommt eine Mitteilung.
  - Bei frühem Zugang folgen die anderen Stufen, sobald er endet.
  - Das Team bekommt keine Mitteilung über eigene Beiträge.
  - E-Mail und Postfach folgen weiter dem Schalter «Rundnachricht an Mitglieder».
- **Neue Antworten sind eine Zeile je Thema**, mit der Zahl seit dem letzten Öffnen («2 neue Antworten in «…»»). Sonst füllte ein lebhaftes Thema die ganze Liste.
- **Die Zugriffsprüfung läuft beim Anzeigen noch einmal.** Wer eine Stufe verliert, sieht die Titel dahinter auch in alten Mitteilungen nicht mehr (Regel 4).

### Was noch fehlt (ausdrücklich, nicht still)

- **Teil 6c-4b:** die E-Mails fürs Forum. Antworten kommen gebündelt, höchstens eine E-Mail je Thema, bis die Person es wieder öffnet; Erwähnungen kommen einzeln. Beides ist je Seite abbestellbar unter Konto › Benachrichtigungen. (Gebaut in Teil 6c-4b.)
- Ein Link «Alle Mitteilungen» zu einer eigenen Seite fehlt; die Liste zeigt die letzten 20. Weder PRD noch Vorlage sehen eine solche Seite vor.

### Fehler beim Bauen gefunden

- Auf der Seite eines Creators fehlten der Glocke ihre Texte. Der Browser bekommt dort nur ausgewählte Namensräume der Übersetzungen (`PAGE_HOST_NAMESPACES`). `bell` ist jetzt eingetragen.
- Der Lint-Regel `set-state-in-effect` genügte das erste Laden nicht. Der Zustand ändert sich jetzt erst in der Antwort des Aufrufs.

### Fotos

- `bilder/31-studio/glocke-1440-aera.jpg` und `-390-aera.jpg` (neu): Sarahs Glocke auf der Seite mit einer Erwähnung und zwei neuen Antworten.
- Die übrigen Fotos in `31-studio` sind neu aufgenommen, weil die Glocke jetzt in der Kopfleiste von Studio und Seite steht.

### Tests

- `db`: `test/bell.test.ts` mit 7 Tests, 7 von 7:
  - Eine Zeile je gefolgtem Thema, die bei neuer Antwort wieder ungelesen wird.
  - Erwähnungen von Personen und dem Team, Beiträge, Rundnachrichten und Antworten im Postfach.
  - `ringForWriting` und `notePost`.
  - Gelesen markieren nur bis zum Zeitpunkt der Mitteilung.
  - Kontolöschung.
- `access`: `teamOf` sortiert, leer bei ungültiger ID; access-control 48 von 48.
- `api`:
  - `forum.test.ts`, Block «the bell (F-96 point 2)», 2 Tests:
    - Antworten und Erwähnungen; gesehen markiert; zurückgehaltene Beiträge erst ab der Freigabe.
    - Wer den Zugriff verliert, sieht die Zeile nicht mehr; markieren einzeln und alle; 400 `validation_failed` bei leerer Liste oder `all: false`.
  - `inbox-studio.test.ts`: Die Antwort des Teams kommt in die Glocke, das Lesen des Gesprächs markiert sie.
  - `notifications.test.ts`: Jeder veröffentlichte Beitrag wird für die Glocke vorgemerkt, ein Entwurf nicht.
  - Zusammen mit inbox und broadcasts: 108 von 108.
- Mandantenmatrix:
  - Neu sind GET und HEAD `/v1/me/bell` und POST `/v1/me/bell/read`.
  - B kann die Zeilen von A weder lesen noch markieren (neuer Test «left the rows of the bell at A unread»).
  - tenancy 447 von 447.
- Architekturregeln 8 von 8. Der erste Lauf war rot: Die Glocke las das Team aus `creator_members`. Jetzt nimmt sie `access.teamOf`.
- `worker`: `post-mail.test.ts`, Block «the bell's news of a post (F-97)», 2 Tests:
  - Nur wer den Beitrag jetzt ganz lesen darf, ohne das Team; die übrigen Stufen, wenn der frühe Zugang endet; ein zweiter Lauf meldet nichts mehr.
  - Ein geplanter Beitrag wartet bis zur Veröffentlichung; ein nie vorgemerkter Beitrag ergibt nichts; Sweep und Prozessor finden ihn nach einer Verschiebung.
  - Dazu die Glocke bei Rundnachrichten. post-mail 31 von 31.
- `web`: `bell/model.test.ts` (Zähler, Ziele der Zeilen, Name bei Erwähnung, Markieren) 4 von 4; `abnahme.test.ts` 4 von 4.
- Browser `e2e/glocke.spec.ts`, 2 Tests bei 390 und 1440 px mit axe, 4 von 4:
  - Leere Glocke auf der Startseite, Escape gibt den Fokus zurück.
  - Drei Zeilen im Konto; ein Klick daneben schliesst die Liste; die Erwähnung führt zum Thema, das beide Zeilen liest.
  - «Alle als gelesen markieren»; das Team sieht eine Erwähnung unter dem Namen der Seite und keine über den eigenen Beitrag.
  - Rundnachricht von der Seite zu «Von {Seite}»; Antwort im Postfach in Konto › Sicherheit, die beim Öffnen gelesen wird.
  - Der erste Lauf war rot (fehlender Namensraum `bell` auf der Seite, siehe oben), danach 4 von 4.
- `e2e/abnahme/seiten.ts`: sechs neue geprüfte Zustände.
- Fotolauf `report/studio-31`: 2 von 2.
- Voller Lauf `lint typecheck test`: 42 von 42 Aufgaben grün. Darunter:

  | Paket | Tests |
  | --- | --- |
  | db | 734 |
  | api | 1301 |
  | worker | 332 |
  | access | 121 |
  | web | 574 |

  `pnpm format:check` ist sauber.

## Teil 6c-4b: E-Mails fürs Forum (19.12.2026)

Gebaut nach F-96 Punkt 2 («Glocke + E-Mail»). Damit ist Teil 6c fertig und mit ihm Teil 6 (Forum).

### Gebaut

- **Datenbank:**
  - Migration `20261219180000_forum_mails`: zwei neue Arten in `notification_kind` (`forum_reply`, `forum_mention`).
  - `forum_topic_follows.mailed_at`: wann die letzte E-Mail über neue Antworten ging. Eine neue geht erst, wenn die Person das Thema danach geöffnet hat (`seen_at` nicht vor `mailed_at`). Schreiben im Thema zählt als Öffnen.
  - `bell_items.mailed_at`: die E-Mail einer Erwähnung, nur bei dieser Art (CHECK `bell_items_mailed_valid`).
  - `packages/db/src/forum-mail.ts`: `claimRepliesMail` und `claimMentionMail` beanspruchen eine E-Mail, bevor sie in die Warteschlange kommt. Zwei Läufe zugleich ergeben eine E-Mail. Ein wiederholter Versuch desselben Auftrags erkennt seinen eigenen Anspruch (gleicher Zeitpunkt) und reiht die E-Mail unter derselben ID erneut ein; die E-Mail-Warteschlange hält die ID einen Tag und legt sie nicht doppelt an.
  - Eine Erwähnungs-E-Mail gibt es nur, wenn die Glocke für diese Person geklingelt hat.
- **Worker** (`apps/worker/src/forum-mail.ts`, Warteschlange `forum-mail`):
  - Ein Auftrag je Thema oder Antwort, sobald es für die anderen sichtbar ist: beim Schreiben ohne Zurückhalten oder bei der Freigabe durch das Team.
  - **Erwähnung:** eine E-Mail je Erwähnung an die genannte Person, nicht an das Team als Ganzes und nicht an die schreibende Person.
  - **Antwort:** alle, die dem Thema folgen, ausser der schreibenden Person und denen, die für diese Antwort schon die Erwähnungs-E-Mail bekommen. Seitenweise gelesen.
  - Vorher prüft der Worker: Lesen erlaubt (die eine Zugriffsprüfung, `readersOf` für `forum_topic`), nicht abbestellt (F-6), Konto nicht gelöscht (F-15).
  - Gelöschte, gesperrte oder noch zurückgehaltene Themen und Antworten ergeben keine E-Mail.
  - Die E-Mail enthält den Namen der Seite, den Titel des Themas, bei Erwähnungen den Namen der schreibenden Person (oder der Seite, wenn das Team schreibt), den Link zum Thema (`/forum#thema-…`) und den Abmeldelink. Was geschrieben wurde, steht nie darin.
- **E-Mails** (`packages/email`): «Neue Antworten in «{Titel}»» mit «Bis du das Thema wieder öffnest, bekommst du dazu keine weitere E-Mail.» und «{Name} hat dich in «{Titel}» erwähnt», Deutsch und Englisch, mit `List-Unsubscribe`.
- **Domain:** `topicPath(id)` bildet die Adresse eines Themas; Web und Worker nutzen dieselbe Funktion.
- **API:**
  - `apps/api/src/forum-mail-jobs.ts` reiht den Auftrag ein, nachdem die Glocke geklingelt hat: beim neuen Thema, bei der neuen Antwort und bei der Freigabe.
  - Ist die Warteschlange nicht erreichbar, bleibt das Geschriebene gespeichert; nur die E-Mails gehen verloren (Log `forum e-mails not queued`).
  - `GET /v1/me/notifications` liefert je Seite `forumReply` und `forumMention`, wo die Person einem Thema folgt oder erwähnt wurde, auch ohne Mitglied oder Follower zu sein. `PUT` nimmt beide Arten nur für solche Seiten an, sonst 404.
  - Der Abmeldelink der E-Mail beendet die jeweilige Art für diese eine Seite.
- **Web:**
  - Konto › Benachrichtigungen: neue Karte «Forum» mit zwei Schaltern je Seite, «Antworten im Forum von {Seite}» und «Erwähnungen im Forum von {Seite}». Jede Änderung wird sofort gespeichert und lässt sich rückgängig machen.
  - Die Abmeldeseite hat Texte für beide Arten.

### Entscheide in diesem Teil

Die Festlegungen von Claude stehen bei F-96:
- Das Team als Ganzes bekommt bei Erwähnungen nur die Glocke, keine E-Mail.
- Wer in einer Antwort erwähnt wird, bekommt dafür die Erwähnungs-E-Mail statt der über neue Antworten. Wer die Erwähnungs-E-Mails abbestellt hat, bekommt die über neue Antworten.
- In die E-Mail kommt nur der Titel, nie der Text.
- Zurückgehaltenes löst die E-Mails erst bei der Freigabe aus.
- Geht ein Auftrag verloren (Redis nicht erreichbar), gehen diese E-Mails verloren; die Glocke hat die Mitteilung trotzdem. Einen Nachlauf wie beim Postfach gibt es nicht.

### Was noch fehlt (ausdrücklich, nicht still)

- Kein Nachlauf für verlorene Aufträge (siehe oben). Ein Nachlauf bräuchte eine Tabelle offener Aufträge; die Glocke deckt den Verlust ab.
- Keine Fotos: Weder PRD noch Vorlage zeigen «Benachrichtigungen»; die neue Karte folgt den bestehenden Karten dort und ist im e2e-Test bei 390 und 1440 px mit axe geprüft.

### Tests

- `db`: `test/forum-mail.test.ts`, 5 von 5: Bündelung bis zum Öffnen, Schreiben zählt als Öffnen, Wettlauf und wiederholter Versuch, kein Folgen und ungültige IDs, eine E-Mail je Erwähnung nur nach der Glocke, CHECK `bell_items_mailed_valid`, `creatorsOf` über zwei Seiten.
- `email`: Block «forum e-mails», 4 Tests (Wortlaut de und en, HTML-Escaping, Schema, Job-IDs, abbestellbare Arten); Paket 136 von 136.
- `domain`: `topicPath` in `page.test.ts`.
- `worker`: `test/forum-mail.test.ts`, 7 von 7:
  - Antwort mit Erwähnung von Person, Team und einer Person ohne Lesezugriff: eine Erwähnungs-E-Mail (Englisch), eine Antwort-E-Mail; nicht an Abbestellte, gelöschte Konten, Personen ohne Lesezugriff, die schreibende Person und das Team; kein Text in der E-Mail; Abmeldelinks geprüft.
  - Wiederholter Auftrag ergibt dieselben IDs; zweite Antwort ohne Öffnen keine zweite E-Mail; nach dem Öffnen wieder eine.
  - Seitenweises Lesen der Folgenden.
  - Zurückgehalten, gelöscht, gesperrt (über die Moderation), Thema in Prüfung, Thema gesperrt.
  - Thema des Teams unter dem Namen der Seite; abbestellte Erwähnungen; Erwähnung ohne Glocke.
  - Ungültiger Auftrag endgültig abgelehnt; Lauf über BullMQ mit den E-Mails unter ihren IDs.
- `api`:
  - `forum.test.ts`, Block «the forum e-mails», 2 Tests: Auftrag bei Thema, Antwort und Freigabe (mit dem Zeitpunkt der Freigabe), keiner für Zurückgehaltenes; Warteschlange nicht erreichbar: Geschriebenes bleibt.
  - `notifications.test.ts`: Schalter je Seite für Folgen und Erwähnung, Ändern, Abmeldelink, 404 für fremde Seiten; Datei 20 von 20.
- Browser `e2e/forum-mail.spec.ts` bei 390 und 1440 px mit axe, 2 von 2 (über Mailpit):
  - Erwähnung per E-Mail, ohne den Text; danach eine einzige E-Mail über neue Antworten trotz zwei weiterer Antworten.
  - Abmeldelink aus der E-Mail, «E-Mails abbestellen», «Alle E-Mails verwalten»; Karte «Forum» mit beiden Schaltern; Erwähnungen ausschalten.
- `e2e/abnahme/seiten.ts`: zwei neue geprüfte Zustände (Abmeldeseite, Benachrichtigungen).

- Voller Lauf `lint typecheck test`: 42 von 42 Aufgaben grün. Darunter:

  | Paket | Tests |
  | --- | --- |
  | db | 739 |
  | api | 1304 |
  | worker | 339 |
  | email | 136 |
  | domain | 714 |
  | access | 121 |
  | web | 574 |

  `pnpm format:check` ist sauber.

### Nachtrag: CI von PR #10

- In der CI schlug `e2e/beitrag-editor.spec.ts` bei 1440 px in Chromium und Firefox fehl, mit dem axe-Befund `target-size` für «Veröffentlichen». Ich hatte vor dem PR nur die Forum-Tests im Browser laufen lassen, nicht alle.
- Ursache:
  - Der Klick auf «Handy» scrollt den Kopf des Editors unter die klebende Leiste. Dort verdeckt die Leiste «Veröffentlichen» ganz.
  - axe zählt als Verdeckung aber nur andere Schaltflächen, nicht die Leiste.
  - Vor 6c lag nur «Erstellen» davor, und ein 30 px breiter Streifen blieb frei. Mit der Glocke (6c-4a) bleiben 14 px, zu wenig für die Mindestgrösse von 24 px.
- Es ist kein Fehler im Produkt: An dieser Stelle lässt sich die Schaltfläche ohnehin nicht anklicken. Der Test scrollt vor der Prüfung wieder nach oben, mit Begründung im Code.
- Danach laufen die Editor-Tests bei 390 und 1440 px grün (6 von 6).
- Im zweiten Lauf (Commit `e25f05e`) war Chromium in beiden Läufen grün, WebKit in einem. Firefox (zweimal) und WebKit (einmal) brachen bei Test 337 bis 345 von 352 ab, an der Grenze von 45 Minuten je Job. Ein Test schlug dabei nicht fehl.
- Ursache: Mit dem Forum ist die Testsammlung so gewachsen, dass beide Breiten nacheinander in einem Job für Firefox und WebKit zu lange dauern. Jetzt hat jede Kombination aus Browser und Breite ihren eigenen Job (sechs statt drei), die nebeneinander laufen. Kein Test wurde entfernt oder übersprungen.
- In Firefox schlugen zwei Tests je einmal fehl und liefen beim zweiten Versuch grün: «fans report to the team …» (`forum.spec.ts`, 1440 px) und die Glocke (`glocke.spec.ts`, 390 px). Die Ursache liess sich nicht lesen, weil die abgebrochenen Jobs keinen Bericht hochgeladen haben. Beide waren in allen anderen Läufen grün. Sie bleiben unter Beobachtung.
- Dritter Lauf (Commit `2f3bf13`, sechs Jobs je Browser und Breite): alle grün, auch Firefox und WebKit. Chromium bei 390 px brauchte 15 statt 33 Minuten. PR #10 ist danach gemergt (19.12.2026).

## Teil 7a: Kanäle (19.12.2026)

Gebaut nach F-98: Chat mit Threads, je Kanal eine Stufe fürs Lesen und eine fürs Schreiben, ein Reiter «Kanäle» auf der Seite, Moderation gemeinsam mit dem Forum. Für Kanäle gibt es kein Bild in `vorlagen/studio-2026-12-16/` und keines in `vorlagen/seite-2026-12-17/`. Darum folgt das Aussehen dem Forum: Karten mit der Ecke, Liste links, Inhalt in der Mitte.

### Gebaut

- **Domain** (`packages/domain/src/chat/chat.ts`):
  - Kanalname bis 60 Zeichen, Beschreibung bis 300, höchstens 50 Kanäle je Seite.
  - Nachrichten bis 2000 Zeichen, mit Zeilenumbrüchen.
  - Je 50 Nachrichten pro Seite im Kanal und im Thread.
  - Wer schreiben darf, darf auch lesen: Schreiben ist nie offener als Lesen.
  - Die Schranke für Lesen und Schreiben ist dieselbe wie im Forum: alle, Mitglieder oder einzelne Stufen.
  - «Kanäle» steht in `AREAS` und hat den Pfad `/kanaele`. Ein- und ausgeschaltet wird der Bereich unter «Einstellungen › Funktionen» wie jeder andere.
  - Im Onboarding erscheint «Kanäle» nicht (`ONBOARDING_AREAS`).
- **Datenbank:**
  - Migration `20261219190000_kanaele` mit drei Tabellen:
    - `channels`: Name, Beschreibung, Reihenfolge, Schranken.
    - `channel_messages`: Text, Thread-Kopf, Zahl der Antworten, bearbeitet, gelöscht.
    - `channel_reads`: wie weit eine Person einen Kanal gelesen hat.
  - Threads sind eine Ebene tief: Eine Antwort gehört zum selben Kanal und nie zu einer gelöschten oder einer anderen Antwort. CHECKs und ein Trigger sichern das auch bei direktem Schreiben.
  - Ein Kanal mit Nachrichten lässt sich nicht löschen.
  - Gelöschte Nachrichten werden nie entfernt, nur als gelöscht markiert und ohne Text gezeigt.
  - Der Gelesen-Stand geht nie zurück.
  - Wird ein Konto gelöscht, verschwindet der Text des Fans. Was das Team geschrieben hat, bleibt.
  - Die Kanäle stehen in Datenschutz-Auskunft und Export: eigene Nachrichten mit Kanal und Seite, gelöschte ohne Text, dazu der Gelesen-Stand.
- **Zugriff** (`packages/access/src/channels.ts`, über die eine Prüfung in `entitlements`):
  - Ein gesperrter Kanal zeigt allen seinen Namen und das Schloss. Nachrichten liefert der Server dort nicht aus.
  - Schreiben erfordert eine Anmeldung. Ein Gastkauf genügt nicht.
  - Entwurfsseiten und ausgeschaltete Kanäle sieht nur das Team.
  - Wer im Forum gesperrt oder stummgeschaltet ist, liest weiter, schreibt aber nicht mehr (F-98 Punkt 4). Das Team ist davon nie betroffen.
- **API** (`apps/api/src/routes/channels.ts`):
  - Studio: Kanäle anlegen, ändern, verschieben und löschen, nur für das Team.
  - Fans:
    - Kanäle mit ihren Rechten auflisten.
    - Nachrichten lesen, die neuesten zuletzt, ältere seitenweise nachladen.
    - Schreiben, im Kanal oder im Thread.
    - Eigene Nachrichten bearbeiten (Anzeige «bearbeitet») und löschen.
    - Thread lesen, gelesen markieren.
  - Eine gelöschte Nachricht mit Antworten bleibt als Zeile «Diese Nachricht wurde gelöscht.» stehen. Ohne Antworten verschwindet sie.
  - Wer zum ersten Mal schreibt, wählt einen Anzeigenamen, wie in Kommentaren und im Forum. Das Team schreibt unter dem Namen der Seite.
  - Höchstens `CHANNEL_MESSAGES_PER_USER_PER_MINUTE` Nachrichten pro Minute und Konto (Startwert 30, in `.env.example`).
  - Plattform-Schalter «In Kanälen schreiben» im Admin-Bereich: Ausgeschaltet kann niemand schreiben, alles bleibt lesbar.
- **Echtzeit:**
  - WebSocket `/v1/creators/:id/channels/live` über Redis Pub/Sub (`apps/api/src/channel-events.ts`).
  - Das Ereignis trägt nur IDs (Kanal, Nachricht, Thread-Kopf). Den Inhalt holt sich die Seite über die normale API, also über dieselbe Zugriffsprüfung.
  - Ereignisse gehen nur an Personen, die den Kanal lesen dürfen.
  - Die Verbindung endet mit der Sitzung und nach ihrer Laufzeit. Je Person sind nur wenige Tabs zugleich erlaubt.
  - Fällt die Verbindung aus, fragt die Seite in Abständen nach, wie im Postfach. Dafür ist der Ablauf jetzt allgemein (`followLive`) und wird vom Postfach und von den Kanälen gemeinsam genutzt.
- **Web:**
  - Studio «Community»: neuer Reiter «Kanäle» zwischen «Forum» und «Postfach».
    - Kanäle mit «Kanal anlegen», «bearbeiten» und «nach oben/unten schieben».
    - Dialog mit Name, Beschreibung, «Wer darf lesen?» und «Wer darf schreiben?».
    - Das Team liest und schreibt dort wie auf der Seite.
  - Seite: Reiter «Kanäle» (`/kanaele`) mit drei Spalten ab 900 px: Kanäle, Nachrichten, Thread.
    - Gesperrte Kanäle tragen ein Schloss. Gewählt zeigen sie «Diesen Kanal lesen nur Mitglieder.» mit «Mitglied werden», ohne Anmeldung «Melde dich an, um diesen Kanal zu lesen.».
    - Ein Punkt markiert Neues seit dem letzten Lesen, auch live.
    - Enter sendet, Shift+Enter macht eine neue Zeile, mit Zähler «x von 2000 Zeichen».
    - Auf dem Handy ersetzt der Thread den Kanal. «Thread schliessen» führt zurück.
  - Kanäle erscheinen nicht auf «Start», nur als eigener Reiter.
  - Im Seiteneditor zeigt der Abschnitt «Kanäle» einen Hinweis und «Kanäle im Studio öffnen». Die Schaltfläche öffnet direkt den Studio-Reiter «Kanäle».
  - «Als Fan ansehen» zeigt bei den Kanälen nur einen Hinweis, wie beim Forum.

### Entscheide in diesem Teil

F-98 ist von Alexander beantwortet. Diese kleineren Festlegungen hat Claude getroffen, weil weder PRD noch F-98 etwas dazu sagen:
- Nachrichten bis 2000 Zeichen.
- Eigene Nachrichten lassen sich bearbeiten (mit «bearbeitet») und löschen.
- Gelesen-Stand je Kanal, mit Punkt bei Neuem.
- Grenze von 30 Nachrichten pro Minute als Einstellung.
- Höchstens 50 Kanäle je Seite.
- Kein Platz auf «Start», kein Schritt im Onboarding.
- In der Fan-Vorschau nur ein Hinweis.

### Was noch fehlt (ausdrücklich, nicht still)

- **7b:** Reaktionen mit sechs festen Emojis, Erwähnungen mit «@», bis 4 Bilder je Nachricht, Glocke für Erwähnungen und Antworten in Threads.
- **7c:** Moderation in den Kanälen, nämlich Melden, Wortliste mit Freigabe, Stummschalten und Sperren direkt an der Nachricht sowie Entfernen fremder Nachrichten durch das Team. Bis dahin gelten in den Kanälen nur Sperre und Stummschalten, die im Forum gesetzt wurden.
- Keine E-Mails zu Kanälen; das ist so festgelegt (F-98).

### Fehler beim Bauen gefunden

- Der Namensdialog lag im Formular der Nachricht. Ein Formular in einem Formular: Nach «Namen speichern und senden» wurde die Nachricht nicht gesendet. Der Dialog steht jetzt ausserhalb, wie im Forum.
- Kam das Live-Ereignis zur eigenen, neuen Nachricht, verschwand sie: Jede Nachricht ohne Antworten galt als gelöscht. Jetzt verschwindet nur eine gelöschte ohne Antworten (Unit-Test ergänzt).
- axe meldete Listeneinträge ausserhalb einer Liste, weil `role="log"` auf der `<ol>` lag. Jetzt trägt das umschliessende Element die Rolle.

### Fotos

`docs/berichte/bilder/31-studio/`, je bei 390 und 1440 px:
- `kanaele-studio-…`: Studio «Community › Kanäle» mit offenem Thread.
- `kanaele-fan-…`: Fan mit Stufe «Fan» im Kanal «Allgemein», der Kanal «Backstage» mit Schloss.
- `kanaele-gesperrt-…`: Besucher im gesperrten Kanal.

### Tests

- `domain`: `chat/chat.test.ts`, 9 Tests (Name, Beschreibung, Schranken, Schloss, Nachrichten, gelöschte Zeile, Neues).
- `db`: `test/chat.test.ts`, 14 Tests (Kanäle, Nachrichten, Threads eine Ebene tief, Gelesen-Stand, gelöschtes Konto, Trigger und CHECKs).
- `access`: `test/channels.test.ts`, 9 Tests (Lesen und Schreiben je Schranke, Gastkauf, Schloss nur mit Namen, Entwurf, fremde Seite, Vorschau, Sperre und Stummschalten aus dem Forum).
- `api`: `test/channels.test.ts`, 19 von 19 (Studio, Rechte, Schreiben mit Namen, Sperre, Plattform-Schalter, Grenze pro Minute, Seiten, Threads, Bearbeiten, Löschen, Gelesen, WebSocket mit Herkunft, Sitzung, Tabs und Inhalt der Ereignisse).
- Mandantenmatrix (`apps/api/test/tenancy`): alle 14 Routen der Kanäle gegen Seite A und B, GET auch als HEAD, mit sieben neuen geheimen Markern; 467 von 467.
- `web`: `channels/model.test.ts`, 9 Tests; Postfach-Tests nach dem Umbau auf `followLive` weiter grün.
- Browser `e2e/kanaele.spec.ts` bei 390 und 1440 px mit axe, 2 von 2:
  - Kanal anlegen mit Prüfung, zweiten Kanal für «Backstage» anlegen, verschieben, schreiben; Löschen eines Kanals mit Nachrichten abgelehnt.
  - Besucher mit Schloss.
  - Fan mit Namensdialog; das Studio sieht die Nachricht ohne Neuladen.
  - Punkt für Neues.
  - Antwort im Thread erscheint live beim Fan.
  - Bearbeiten, Löschen mit und ohne Antworten.
  - «Kanäle im Studio öffnen» aus dem Seiteneditor.
- `e2e/abnahme/seiten.ts`: zwei neue geprüfte Zustände (Reiter auf der Seite, Studio).
- Voller Lauf `lint typecheck test`: 42 von 42 Aufgaben grün. Darunter:

  | Paket | Tests |
  | --- | --- |
  | db | 753 |
  | api | 1343 |
  | worker | 339 |
  | domain | 723 |
  | access | 130 |
  | config | 85 |
  | web | 583 |

  `pnpm format:check` ist sauber.
- Alle Browser-Tests in Chromium bei 390 und 1440 px, weil Forum, Postfach, Seite und Studio mitgeändert sind: 352 von 352 grün (23.7 Minuten).

## Teil 7b-1 und 7b-2: Reaktionen, Erwähnungen und Glocke in Kanälen (19.12.2026)

Gebaut nach F-98 Punkt 3 und den Antworten zu Reaktionen, Erwähnungen und Glocke. Teil 7b-3 (bis 4 Bilder je Nachricht) steht im nächsten Abschnitt. Bilder für Kanäle gibt es nicht. Wie in 7a folgt das Aussehen dem Forum.

### Gebaut

- **Reaktionen (7b-1, Commit `ff9c915`):**
  - Sechs feste Emojis: Daumen hoch, Herz, Lachen, Staunen, Traurig, Feuer (`CHANNEL_REACTIONS` in `packages/domain`).
  - Tabelle `channel_reactions` (Migration `20261219200000_kanaele_reaktionen`): je Person, Nachricht und Emoji höchstens eine Zeile; ein Trigger lässt nur Reaktionen auf stehende Nachrichten im selben Kanal zu.
  - API: `PUT` und `DELETE …/messages/:messageId/reactions/:reaction`. Wer schreiben darf, reagiert. Auf gelöschte Nachrichten nicht (409 `message_deleted`). Höchstens `CHANNEL_REACTIONS_PER_USER_PER_MINUTE` (Startwert 60, in `.env.example`).
  - Jede Nachricht zeigt die Zahl je Emoji und welche eigene ist, nie wer reagiert hat.
  - Web: «Reagieren» öffnet die Gruppe «Reaktion wählen» mit sechs Knöpfen; Escape schliesst sie und gibt den Fokus zurück. Ein Druck auf die eigene Reaktion nimmt sie zurück. Live über den WebSocket, wie neue Nachrichten.
- **Erwähnungen mit «@» (7b-2):**
  - Die Logik des Forums ist jetzt gemeinsam (`apps/api/src/mentions.ts`): Vorschläge mit versiegelten Kennungen statt Konto-IDs, das Team als ein Eintrag unter dem Namen der Seite, gespeichert wird nur, wer im Text mit «@» und Namen steht. Das Forum nutzt sie unverändert (Schlüssel `forum-mention`), die Kanäle mit eigenem Schlüssel (`channel-mention`): Kennungen aus dem Forum oder von einer anderen Seite öffnen sich in den Kanälen nicht.
  - Vorschläge: `GET …/channels/:channelId/mentions?q=`, nur für wer im Kanal schreiben darf (Sperre und Stummschalten gelten). Vorgeschlagen werden Mitglieder und Follower der Seite und wer in ihren Kanälen als Fan geschrieben hat (`channelMentionables` in der einen Zugriffsprüfung). Ohne Eingabe nur das Team. Dieselbe Grenze pro Stunde wie im Forum, gemeinsam gezählt.
  - Tabelle `channel_mentions` (Migration `20261219210100_kanaele_erwaehnungen`): Person oder Team, wer erwähnt hat, der Name wie geschrieben. Ein Trigger lässt nur Erwähnungen in stehenden Nachrichten derselben Person zu und verbietet Änderungen.
  - Jede Nachricht trägt `mentions` mit den Namen; das Web setzt sie fett. Gelöscht zeigt sie keine.
  - Web: Das Feld des Forums ist zu einem Hook (`useMentions`) geworden, den Forum und Kanäle teilen. In Kanälen öffnet die Liste nach oben, weil das Feld unten steht. Solange die Liste offen ist, wählt Enter den Namen und sendet nicht.
- **Glocke für Kanäle (7b-2):**
  - Zwei neue Arten (Migration `20261219210000_kanaele_glocke_werte`): «{Name} hat dich in #Kanal erwähnt» (das Team: «… hat {Seite} in #Kanal erwähnt») und «Neue Antworten in einem Thread in #Kanal» für alle, die im Thread geschrieben haben, ausser der Person, die gerade antwortet. Eine Zeile je Thread, die bei jeder Antwort wieder ungelesen wird. Gelöschte Nachrichten zählen nicht als geschrieben.
  - Beim Anzeigen fragt die Glocke über `channelRights` erneut, ob die Person den Kanal lesen darf. Erwähnungen in gelöschten Nachrichten fallen weg.
  - Gelesen: Den Kanal öffnen liest die Erwähnungen im Kanal selbst, den Thread öffnen liest die Antworten und Erwähnungen darin.
  - Die Zeile führt zu `/kanaele#kanal-<id>` oder `#kanal-<id>-thread-<id>`. Die Seite liest den Anker beim Laden und bei jeder Änderung. Wählt man danach von Hand einen Kanal oder Thread, verschwindet der Anker, damit dieselbe Zeile wieder funktioniert.
  - Keine E-Mails für Kanäle (F-98).
- **Konto löschen:** Erwähnungen der Person, und die sie in eigenen Nachrichten als Fan geschrieben hat, gehen mit, ebenso die Zeilen der Glocke dazu. Reaktionen gehen mit. Im Export stehen die eigenen Reaktionen; Erwähnungen nicht, wie im Forum.

### Entscheide in diesem Teil

Claude hat diese Punkte festgelegt, weil weder PRD noch F-98 etwas dazu sagen:
- Wer schreiben darf, darf reagieren. Auf eigene Nachrichten und auf Antworten im Thread auch.
- Keine Reaktionen auf gelöschte Nachrichten.
- Gezeigt wird nur die Zahl, nie wer reagiert hat.
- Grenze von 60 Reaktionen pro Minute als Einstellung.
- Erwähnbar sind in Kanälen Mitglieder, Follower und wer in den Kanälen der Seite geschrieben hat, also wie im Forum, nur mit den Kanälen statt dem Forum.
- Erwähnungen gelten beim Schreiben. Bearbeiten ändert keine und fügt keine hinzu, wie im Forum.
- Hat jemand den Kanal offen, wenn die Erwähnung kommt, ist sie sofort gelesen: Die Glocke meldet nur, was man nicht schon sieht.
- Der Anker der Glocke steht in der Adresse (`#kanal-…-thread-…`).

### Was noch fehlt (ausdrücklich, nicht still)

- **7b-3:** bis 4 Bilder je Nachricht, geprüft wie im Forum (inzwischen gebaut, siehe Teil 7b-3).
- **7c:** Moderation in den Kanälen (siehe Teil 7a).

### Fehler beim Bauen gefunden

- Im Browser-Test meldete die Glocke nichts, weil Ruth den Kanal offen hatte. Das ist gewollt (siehe Entscheide); der Test schickt sie jetzt vorher in einen anderen Kanal und prüft den Punkt für Neues.
- Beim Bauen fiel auf: Ein Anker, der in der Adresse stehen blieb, hätte dieselbe Zeile der Glocke ein zweites Mal wirkungslos gemacht. Der Anker verschwindet jetzt bei jeder Wahl von Hand.

### Fotos

`docs/berichte/bilder/31-studio/`, je bei 390 und 1440 px, alle neu aufgenommen:
- `kanaele-studio-…`: wie bisher, jetzt mit Reaktionen und einer Erwähnung.
- `kanaele-erwaehnen-…` (neu): Vorschlag «Ruth» nach «@Ru» im Studio, die Liste öffnet nach oben.
- `kanaele-fan-…`: offene Reaktionswahl, «@Ruth» fett.
- `kanaele-gesperrt-…`: unverändert im Aufbau.

### Tests

- `db`: `test/chat.test.ts` mit «mentions (C-2, F-98)» (3 Tests: speichern, Trigger, nur stehende eigene Nachrichten) und «the bell for channels (F-98)» (4 Tests: Erwähnung und Team, Antworten im Thread, gelesen beim Öffnen von Kanal und Thread, gelöschte Nachrichten); der Test zum Löschen eines Kontos prüft jetzt auch Erwähnungen und Glocke. `test/forum.test.ts` an `place` angepasst.
- `access`: `test/channels.test.ts`, neuer Test «whom the channels may mention».
- `api`: `test/channels.test.ts`, 31 von 31, davon neu 7 zu Reaktionen und 5 zu Erwähnungen und Glocke (Vorschläge mit Rechten und Stummschalten, gespeicherte Erwähnungen, fremde und erfundene Kennungen, höchstens 10, Glocke mit Team, Thread, Gelesen und erneuter Zugriffsprüfung). `test/forum.test.ts` nach dem Umbau auf `mentions.ts` 46 von 46.
- Mandantenmatrix: die Routen der Reaktionen und der Vorschläge gegen Seite A und B; 493 von 493.
- `web`: `bell/model.test.ts` (Link zu Kanal und Thread), `channels/model.test.ts` (Anker lesen und schreiben, andere Anker abgewiesen).
- Browser bei 390 und 1440 px mit axe:
  - `e2e/kanaele.spec.ts`, 2 von 2: Reaktionen wählen, zählen, zurücknehmen, Escape; «@Ru» im Studio, Enter wählt «Ruth», die Nachricht zeigt «@Ruth» fett; Ruths Glocke meldet die Erwähnung und führt in den Kanal; eine Antwort im Thread meldet sich bei Ruth, die Zeile öffnet den Thread.
  - `e2e/glocke.spec.ts` 4 von 4, `e2e/forum.spec.ts` und `e2e/forum-mail.spec.ts` 18 von 18 (das Feld für «@» im Forum ist umgebaut).
- Voller Lauf `lint typecheck test`: 41 von 42 Aufgaben grün; `@aera/api#lint` fand einen ungenutzten Import in `forum.ts` aus dem Umbau. Entfernt, danach `eslint` und `tsc` für `apps/api` sauber. Tests im vollen Lauf:

  | Paket | Tests |
  | --- | --- |
  | db | 764 |
  | api | 1359 |
  | worker | 339 |
  | domain | 725 |
  | access | 131 |
  | config | 85 |
  | web | 586 |

  `pnpm format:check` ist sauber.
- Nicht gelaufen: alle Browser-Tests aller Bereiche. Gelaufen sind die der geänderten Bereiche (Kanäle, Glocke, Forum).

## Teil 7b-3: Bilder in Kanälen (19.12.2026)

Gebaut nach F-98 («bis 4 Bilder je Nachricht, geprüft wie im Forum»). Bilder für Kanäle gibt es keine; Aufbau und Hochladen folgen dem Forum. Damit ist 7b fertig.

### Gebaut

- **Domain:** `MESSAGE_IMAGES_MAX = 4` und `messageImagesProblem` in `packages/domain`. `messageProblem(text, pictures)` lässt einen leeren Text zu, sobald mindestens ein Bild dabei ist.
- **Medien:** neuer Zweck `channel_image` mit den Grössen w480, w960 und w1600, geprüft wie `forum_image`: Virenprüfung, Typ aus dem Inhalt, Metadaten entfernt, im Worker verkleinert. Höchstgrösse und Typen (JPG, PNG, WebP) wie im Forum. Bilder aus Kanälen erscheinen nicht in der Mediathek des Creators.
- **Datenbank** (Migrationen `20261219220000_kanaele_bilder_werte` und `20261219220100_kanaele_bilder`):
  - Tabelle `channel_message_media` (Nachricht, Bild, Kanal, Seite, Position 0 bis 3). Ein Bild gehört zu höchstens einer Nachricht.
  - Ein Trigger lässt nur zu: eine stehende Nachricht im selben Kanal und auf derselben Seite, ein fertig geprüftes, nicht gelöschtes `channel_image`, das die Person hochgeladen hat, die die Nachricht schreibt. Zeilen werden nie geändert oder gelöscht (auch kein `TRUNCATE`).
  - `channel_messages_body_valid` erlaubt jetzt einen leeren Text. Ein aufgeschobener Constraint-Trigger verlangt dann beim Commit mindestens ein Bild: Eine leere Nachricht ohne Bild kommt auch an der API vorbei nicht in die Datenbank.
  - `ChatMessageMedia` steht im Mandanten-Filter (`creatorId`).
- **Zugriff:** `channelMediaHolders` in der einen Zugriffsprüfung: Ein Bild in einer stehenden Nachricht sieht, wer den Kanal lesen darf. Bilder gelöschter Nachrichten bekommen Fans nicht mehr; die API legt sie beim Löschen zudem in den Papierkorb, danach bekommt sie auch das Team nicht mehr. Die Dateien kommen über `/v1/creators/:id/media/:mediaId/files/:variant` wie überall.
- **API** (`apps/api/src/routes/channels.ts`):
  - `POST …/channels/:channelId/media` gibt eine signierte Adresse zum Hochladen, `POST …/media/:mediaId/complete` meldet das Ende, `GET …/media/:mediaId` den Stand der Prüfung. Nur wer im Kanal schreiben darf; Sperre, Stummschalten und die Plattform-Schalter «Hochladen» und «In Kanälen schreiben» gelten. Falscher Typ 415, zu gross 413.
  - Höchstens `CHANNEL_PICTURES_PER_USER_PER_DAY` Bilder pro Person und Tag (Startwert 30, in `.env.example`).
  - `POST …/messages` nimmt `mediaIds` (höchstens 4, sonst 422 `message_images_too_many`). Jedes Bild muss fertig geprüft, von der schreibenden Person und noch in keiner Nachricht sein, sonst 422 `message_images_unknown`.
  - Jede Nachricht trägt `pictures` mit Kennung, Breite und Höhe, in der gewählten Reihenfolge. Bearbeiten ändert nur den Text; eine Nachricht nur aus Bildern darf ohne Text bleiben.
  - Löschen legt die Bilder in derselben Transaktion in den Papierkorb, danach räumt der Worker die Dateien weg.
- **Web:**
  - Im Feld «Nachricht an …» der Knopf «Bild hinzufügen» mit dem Hinweis «Bis zu 4 Bilder als JPG, PNG oder WebP, je höchstens …» für Screenreader. Jedes Bild erscheint mit Vorschau unter dem Feld, mit «… wird geprüft …» bis zur Freigabe und «… entfernen».
  - «Senden» wartet, bis alle Bilder geprüft sind («Warte, bis die Bilder geprüft sind.»).
  - In der Nachricht stehen die Bilder in einem Raster mit zwei Spalten; ein einzelnes Bild zeigt sich ganz. Alternativtext «Bild 1 von 2».
  - Das Hochladen ist jetzt eine gemeinsame Funktion für Forum und Kanäle (`components/forum/upload-picture.ts`).
- **Konto löschen:** Bilder, die eine Person als Fan in Kanälen gesendet hat, gehen in den Papierkorb. Bilder in Nachrichten, die sie als Team geschrieben hat, bleiben wie die Nachrichten selbst. Im Export stehen bei jeder Nachricht die Bilder (Kennung und Position).

### Fehler beim Bauen gefunden

- **Hochladen von der Seite eines Creators ging nicht (betrifft auch das Forum seit 6a).** Der Speicher erlaubte das Hochladen (CORS) nur vom Web-Ursprung. Die Seite eines Creators liegt aber auf einer eigenen Subdomain (`<name>.aera.localhost`). Fans konnten deshalb weder im Forum noch in Kanälen Bilder hochladen. Der Browser-Test des Forums hatte das nie geprüft. Jetzt erlaubt `bucket:setup` den Web-Ursprung und alle Seiten unter `PLATFORM_DOMAIN`, mit Schema und Port des Web-Ursprungs, so wie `pageUrl` die Adresse einer Seite baut (lokal `http://*.aera.localhost:3000`; `uploadOriginsFor` in `packages/storage`). Die erste Fassung nahm die Subdomains des Web-Ursprungs. Das ist dasselbe, solange `WEB_ORIGIN` auf `PLATFORM_DOMAIN` selbst liegt, aber falsch, wenn er eine Subdomain davon ist (etwa `app.<domain>`). Das fiel beim Prüfen der Vorschau auf und ist korrigiert. Der Speicher-Test prüft, dass die Seite eines Creators hochladen darf und ähnlich aussehende Ursprünge nicht (andere Domain, anderer Port, anderes Schema, `evil-aera.localhost`).
  - **Für Railway:** `bucket:setup` läuft dort vor dem Start (Bericht 29). Beim Ausliefern von PR 12 hat der Speicher der Vorschau die Regel mit Sternchen angenommen (Log: «uploads allowed from https://web-vorschau-…, https://*.web-vorschau-…»). Ein Bild als Fan hochgeladen habe ich auf der Vorschau nicht: Dort gibt es für diese Sitzung kein Konto.
- Die Schlüssel der Bilder unter dem Feld kamen aus `Math.random()`, was die Lint-Regel `react-hooks/purity` ablehnt. Jetzt zählt ein `useRef` hoch.

### Entscheide in diesem Teil

Claude hat diese Punkte festgelegt, weil weder PRD noch F-98 etwas dazu sagen:
- Eine Nachricht darf nur aus Bildern bestehen. Der Text ist dann leer, nie `null`. So ist es im Forum mit Bild-Themen auch.
- Bilder lassen sich nach dem Senden nicht ändern. Wer andere zeigen will, löscht die Nachricht und schreibt neu.
- Ein eigener Zweck `channel_image` statt `forum_image`, damit Zugriff, Löschen und Mediathek die beiden Orte nie verwechseln.
- Höchstens 30 Bilder pro Person und Tag als Einstellung.
- Antworten im Thread dürfen auch Bilder haben, mit denselben Regeln.

### Was noch fehlt (ausdrücklich, nicht still)

- **7c:** Moderation in den Kanälen (siehe Teil 7a).
- Auf den Fotos bei 390 px liegt die mitlaufende Reiterleiste über dem Kopf des Kanals. Das kommt vom Foto über die ganze Seite (die Leiste bleibt beim Scrollen oben) und war schon in den Fotos von 7a und 7b-1/2 so. Im Browser selbst liegt sie richtig.

### Fotos

`docs/berichte/bilder/31-studio/`, je bei 390 und 1440 px, alle neu aufgenommen:
- `kanaele-bilder-…` (neu): Ruths Nachricht mit zwei Bildern und Text, ein drittes Bild wartet geprüft unter dem Feld. Die Bilder sind die freigegebenen Beispielbilder aus `apps/web/public/beispiele/`.
- `kanaele-studio-…`, `kanaele-erwaehnen-…`, `kanaele-fan-…`, `kanaele-gesperrt-…`: neu aufgenommen; neu ist nur der Knopf «Bild hinzufügen» im Feld.

### Tests

- `domain`: `chat.test.ts` 12 von 12 (Nachricht nur aus Bildern, höchstens 4).
- `media`: `rules.test.ts` 11 von 11 (`channel_image` mit Grössen und Typen).
- `storage`: 34 von 34, davon neu: Subdomains dürfen hochladen, ähnlich aussehende Ursprünge nicht; `uploadOriginsFor`.
- `db`: `test/chat.test.ts` 29 von 29, davon neu «pictures (C-2, F-98: up to 4 per message)» mit 4 Tests: Nachricht nur aus Bildern, aber eine Nachricht ohne Bild lässt sich nicht leeren; Trigger (fremdes, ungeprüftes und gelöschtes Bild, Bild fürs Forum, Position 4); ein Bild nur in einer Nachricht, keine Änderung, kein Löschen, keine Bilder für gelöschte Nachrichten; Export. Der Test zum Löschen eines Kontos prüft die Bilder des Fans (Papierkorb) und die des Teams (bleiben).
- `access`: `test/channels.test.ts` 12 von 12, neu «pictures in channels» mit 2 Tests (lesen wie der Kanal; nach dem Löschen der Nachricht nichts mehr für Fans, im Papierkorb auch nichts mehr fürs Team).
- `config`: 85 von 85 (`CHANNEL_PICTURES_PER_USER_PER_DAY`).
- `api`: `test/channels.test.ts` 37 von 37, davon neu 6: Hochladen mit Typ und Grösse, Grenze pro Tag, Nachricht mit und ohne Text, nur geprüfte und eigene Bilder, Bilder lesen wie der Kanal und Papierkorb beim Löschen, Plattform-Schalter. Mandantenmatrix mit den drei neuen Routen und einem Kanal-Bild in der Welt.
- `web`: `channels/model.test.ts` 11 von 11 (Pfade und Fehlermeldungen); alle Web-Tests 586 von 586.
- Browser bei 390 und 1440 px mit axe: `e2e/kanaele.spec.ts` 2 von 2. Neu: Ruth wählt zwei Bilder und eine Textdatei; die Textdatei wird abgewiesen, die Bilder werden geprüft, eines entfernt, das andere ohne Text gesendet. Das Team sieht es sofort, aus `…/files/w480`. Nach dem Löschen ist das Bild für beide weg. (Nur in Chromium: Firefox und WebKit lösen die Namen unter `localhost` nicht selbst auf, wie bei den Bildern in `beitraege.spec.ts`.)

- Ausserdem `e2e/forum.spec.ts` und `e2e/glocke.spec.ts` 20 von 20, weil das Forum jetzt die gemeinsame Funktion zum Hochladen nutzt.
- Voller Lauf `lint typecheck test`: 42 von 42 Aufgaben grün.

  | Paket | Tests |
  | --- | --- |
  | db | 768 |
  | api | 1369 |
  | worker | 339 |
  | domain | 726 |
  | access | 133 |
  | storage | 34 |
  | config | 85 |
  | media | 11 |
  | web | 586 |

  `pnpm format:check` ist sauber.
- Nicht gelaufen: die Browser-Tests der übrigen Bereiche.
- Nachtrag aus dem CI von PR 12: Im Lauf zum Pull Request lief der erste Test von `apps/api/test/channels.test.ts` («adds, changes, orders and deletes channels …») über seine 15 Sekunden; im Lauf zum Push desselben Commits brauchte er 9,6 Sekunden, lokal 1 Sekunde. Er trug den Kaltstart der Datei (erste Routen, Verbindungen) mit. Jetzt legt `beforeAll` eine Seite an und zahlt den Kaltstart dort; lokal braucht der Test noch 0,5 Sekunden. Der Test selbst ist unverändert.

## Teil 7c-1: Meldungen und Entfernen in Kanälen (20.12.2026)

Gebaut nach F-98 Punkt 4 («wie im Forum, gemeinsam»). Teil 7c ist in drei Stücke geteilt: 7c-1 Meldungen und Entfernen, 7c-2 Wortliste mit Freigabe, 7c-3 Stummschalten und Sperren aus dem Kanal. Bilder für die Moderation der Kanäle gibt es keine; Aufbau, Wortlaut und Ablauf folgen der Moderation im Forum (Teil 6b-2a).

### Gebaut

- **Datenbank** (Migrationen `20261220090000_kanaele_meldungen_werte` und `20261220090100_kanaele_meldungen`):
  - Neues Ziel `channel_message` für die Moderation von Aera und neue Spalte `channel_messages.locked_at`. Sie ändert sich nur über `aera_lock_guard`, wie bei allen anderen gesperrten Inhalten.
  - Tabelle `channel_reports` für Meldungen an das Team, mit Begründung, Stand (`forum_report_status`), Entscheid und Zeitpunkten. Je Person und Nachricht ist höchstens eine Meldung offen (eindeutiger Teilindex). Ein Trigger (`AE040`) lässt nur Meldungen auf stehende, nicht gesperrte Nachrichten derselben Seite und desselben Kanals zu, nicht auf eigene; Zeilen werden nicht gelöscht, auch nicht mit `TRUNCATE`.
  - `ChatReport` steht im Mandanten-Filter (`creatorId`).
- **Moderation von Aera:** Kanal-Nachrichten lassen sich melden, sperren und entsperren wie Beiträge, Nachrichten im Postfach und Forum-Themen. In der Prüfansicht steht die Nachricht mit Autorin oder Autor, Text, Kanal («Im Kanal #…»), Bildern und dem Hinweis, ob sie eine Antwort im Thread ist. Widerspruch gegen eine Sperre geht wie bei den anderen Zielen. Im Export einer Person stehen `lockedAt` und die Moderationsfälle zu ihren Nachrichten.
- **Zugriff:** Bilder einer von Aera gesperrten Nachricht sieht niemand mehr, auch das Team nicht (wie im Postfach). Die Moderation von Aera sieht die Bilder einer gemeldeten Nachricht über `reviewMedia`, andere nicht.
- **API** (`apps/api/src/routes/channels.ts`):
  - `POST …/channels/:channelId/messages/:messageId/report` mit «Verstösst gegen die Regeln der Seite» (an das Team) oder «Rechtswidrig» (an die Moderation von Aera, Frist wie bei allen Meldungen). Nur wer den Kanal liest; das Team und die Person selbst bekommen 403 `channel_report_not_allowed`. Eine zweite offene Meldung gibt 409 `already_reported`. Höchstens `MODERATION_REPORTS_PER_USER_PER_HOUR`, gemeinsam mit Forum und Kommentaren.
  - `POST …/messages/:messageId/remove`: Das Team entfernt jede Nachricht, gemeldet oder nicht, mit einer Begründung. Die Nachricht wird wie beim Löschen zur Zeile «Nachricht entfernt» (mit Antworten) oder verschwindet, ihre Bilder gehen in den Papierkorb, offene Meldungen darauf werden mit dem Entscheid geschlossen, und offene Seiten erfahren es sofort über den WebSocket.
  - Die Begründung geht per E-Mail `channel_removed` an die Person, mit Seite, Kanal und dem Anfang der Nachricht (199 Zeichen und «…»). Keine E-Mail für Nachrichten, die das Team unter dem Namen der Seite geschrieben hat, und keine an gelöschte Konten. Eine fehlgeschlagene E-Mail macht das Entfernen nicht rückgängig.
  - Studio: `GET …/studio/channels/moderation` (offene Meldungen, Zahl der Stummgeschalteten und Gesperrten, Wortfilter der Seite), `GET …/studio/channels/reports` (älteste zuerst, höchstens 50, mit Gesamtzahl), `POST …/reports/:reportId/remove` und `POST …/reports/:reportId/dismiss`. «Verwerfen» schliesst alle offenen Meldungen auf dieselbe Nachricht. Wer gemeldet hat, erfährt das Team nie.
  - Eine von Aera gesperrte Nachricht gilt in den Kanälen wie eine entfernte: Fans und Team sehen nur «Nachricht entfernt», wenn sie Antworten hat, sonst nichts. Die Glocke führt nicht mehr zu ihr.
- **Web:**
  - Unter jeder fremden Nachricht «Melden» (Fans) und unter jeder Nachricht «Entfernen» (Team). «Melden» öffnet denselben Dialog wie im Forum mit «Nachricht von {Name}»; der Dialog ist jetzt eine gemeinsame Komponente (`ReportDialog`).
  - «Entfernen» fragt nach der Begründung («Die Person bekommt sie per E-Mail.»; bei Nachrichten unter dem Namen der Seite ohne diesen Satz).
  - Im Studio unter «Community › Kanäle» steht rechts unter der Liste der Kanäle die Karte «Moderation» mit «N Meldungen offen» und «Prüfen». «Prüfen» öffnet die Warteschlange «Meldungen aus den Kanälen prüfen» mit Kanal, Anfang der Nachricht, Zahl der Bilder, Meldetext und Datum, je mit «Entfernen» und «Verwerfen». Was inzwischen weg ist, trägt «Schon gelöscht. Du kannst die Meldung nur noch verwerfen.»

### Fehler beim Bauen gefunden

- Der erste Entwurf nahm Bilder gesperrter Nachrichten ganz aus der Zugriffsprüfung. Das gab 403 statt «nicht gefunden» und verriet, dass es das Bild gibt. Jetzt tragen sie wie im Postfach das Kennzeichen `locked`, und die eine Zugriffsprüfung antwortet für alle gleich.
- Eine Meldung an Aera braucht eine veröffentlichte Seite (`reportable()`); der erste Datenbank-Test lief gegen einen Entwurf und bekam «nicht gefunden». Der Test legt jetzt eine veröffentlichte Seite an; das Verhalten ist gewollt.

### Entscheide in diesem Teil

Claude hat diese Punkte festgelegt, weil weder PRD noch F-98 etwas dazu sagen (auch in F-98 eingetragen):
- Die Karte «Moderation» steht im Studio unter «Kanäle» rechts unter der Liste der Kanäle, nicht im Forum. Schalter und Wortliste (7c-2) und die Liste der Stummgeschalteten und Gesperrten (7c-3) kommen in dieselbe Karte.
- Entfernen braucht immer eine Begründung, auch ohne Meldung, wie im Forum.
- Eine von Aera gesperrte Nachricht wird in den Kanälen wie eine entfernte gezeigt. Ein Hinweis «gesperrt» wie bei Beiträgen hätte im Chat keinen Platz und keinen Nutzen.
- Meldungen an das Team bleiben offen, wenn Aera die Nachricht sperrt; die Warteschlange zeigt sie als «Schon gelöscht», und das Team verwirft sie (wie im Forum).
- Meldegründe wie im Forum: «Verstösst gegen die Regeln der Seite» und «Rechtswidrig».
- Eine Markierung «Gemeldet» an der Nachricht im Kanal gibt es nicht. Nachrichten laufen im Chat schnell weg; das Team findet Meldungen in der Warteschlange.

### Was noch fehlt (ausdrücklich, nicht still)

- **7c-2:** Wortliste mit Freigabe in Kanälen. Die Ansicht der Karte liefert den Wortfilter schon mit, zeigt ihn aber noch nicht.
- **7c-3:** «Stummschalten» und «Sperren» direkt an einer Nachricht und die Liste in der Karte. Bis dahin gelten Sperre und Stummschalten aus dem Forum wie seit 7a auch in den Kanälen.

### Fotos

`docs/berichte/bilder/31-studio/`, je bei 390 und 1440 px:
- `kanaele-melden-…` (neu): Dialog «Nachricht melden» über einer Nachricht im Kanal.
- `kanaele-meldungen-…` (neu): Warteschlange «Meldungen prüfen» im Studio mit einer offenen Meldung.
- `kanaele-studio-…`, `kanaele-bilder-…`, `kanaele-erwaehnen-…`, `kanaele-fan-…`, `kanaele-gesperrt-…`: neu aufgenommen; neu sind die Karte «Moderation» und die Knöpfe «Melden» und «Entfernen».

### Tests

- `db`: `test/chat.test.ts` 32 von 32, davon neu «reports to the team» (2 Tests: eine offene Meldung je Person auf einer stehenden Nachricht desselben Kanals; einmal schliessen mit Entscheid, nie löschen, danach neu meldbar) und «illegal content in channels» (Meldung an Aera, deren Sperre die Seite nicht aufheben kann; gesperrt ausser Reichweite des Teams und neuer Meldungen; Entsperren).
- `access`: `test/channels.test.ts` 14 von 14, davon neu 2: Bilder einer gesperrten Nachricht für niemanden, nach dem Entsperren wieder; Bilder einer gemeldeten Nachricht für die Moderation von Aera, andere nicht.
- `email`: 137 von 137 (`channel_removed` auf Deutsch und Englisch, mit und ohne Text).
- `api`: `test/channels.test.ts` 46 von 46, davon neu 9: wer melden und wer entfernen darf; Melden an das Team einmal, solange offen, nie die eigene Nachricht, nie als Team; nur was die Person lesen darf und was noch steht; «Verwerfen» (die Nachricht bleibt und lässt sich neu melden); Entfernen einer gemeldeten Nachricht mit Begründung per E-Mail, mit Bildern; Entfernen jeder Nachricht durch das Team, als Zeile, wenn sie Antworten hat, ohne E-Mail für Nachrichten unter dem Namen der Seite; Anfang der Nachricht passt in die E-Mail; «Rechtswidrig» an Aera, die für alle sperrt; Echtzeit beim Sperren und Entsperren durch Aera. Mandantenmatrix mit den 6 neuen Routen und einer Meldung in der Welt (483 von 483).
- `web`: `channels/model.test.ts` und alle Web-Tests 586 von 586.
- Browser bei 390 und 1440 px mit axe: `e2e/kanaele.spec.ts` 4 von 4. Neu: Ruth schreibt zwei Nachrichten und kann die eigenen nicht melden. Noah meldet die erste an das Team, eine zweite Meldung wird abgewiesen («Du hast das schon gemeldet.»), Fans sehen kein «Entfernen». Das Team sieht «1 Meldung offen», die Warteschlange zeigt die Meldung ohne Noahs Namen, entfernt sie mit Begründung (ohne Begründung abgewiesen), und die Nachricht verschwindet sofort bei allen dreien. Danach entfernt das Team die zweite Nachricht direkt im Kanal.
- Voller Lauf `lint typecheck test`: 42 von 42 Aufgaben grün (vor den zwei neuen Zugriffs-Tests).

  | Paket | Tests |
  | --- | --- |
  | db | 771 |
  | api | 1386 |
  | worker | 339 |
  | domain | 726 |
  | access | 133 (danach 135) |
  | email | 137 |
  | web | 586 |

  `pnpm format:check` ist sauber.
- Nicht gelaufen: die Browser-Tests der übrigen Bereiche.

## Teil 7c-2: Wortliste mit Freigabe in Kanälen (20.12.2026)

### Was gebaut ist

Der automatische Filter des Forums gilt jetzt auch in den Kanälen, mit derselben Wortliste (F-98 Punkt 4: «Wie im Forum gemeinsam»). Schreibt ein Fan bei eingeschaltetem Filter eine Nachricht oder Antwort mit einem Wort der Liste, wartet sie, bis das Team sie freigibt oder ablehnt.

- **Datenbank** (Migration `20261220100000_kanaele_zurueckhalten`):
  - Neue Spalte `channel_messages.held_at`. Nachrichten unter dem Namen der Seite werden nie zurückgehalten (Prüfung `channel_messages_held_valid`).
  - Wächter `aera_channel_hold_guard`: Eine zurückgehaltene Nachricht wird nur einmal freigegeben, nie wieder zurückgehalten, und ihr Text ändert sich nicht, ausser beim Ablehnen oder Löschen.
  - Wächter `aera_channel_hold_shown`: Auf eine zurückgehaltene Nachricht gibt es keine Antwort, keine Reaktion und keine Meldung, auch nicht an der API vorbei.
  - Der Zähler `aera_channel_message_count` zählt eine zurückgehaltene Nachricht erst bei der Freigabe: Antworten im Thread, «zuletzt geschrieben» des Kanals und damit der Punkt für Neues. Sie behält die Zeit, zu der sie geschrieben wurde.
  - Glocke und Vorschläge für «@» übergehen zurückgehaltene Nachrichten.
- **Zugriff:** Bilder einer zurückgehaltenen Nachricht sieht nur die Person, die sie geschrieben hat (und nur, solange sie den Kanal lesen darf), sonst nur das Team, über seine eigene Regel. Das läuft durch die eine Zugriffsprüfung (`heldFor` am Halter).
- **Domain:** `messageHeld` und `filterWordsAdded` mit der Wortsuche des Forums (ganze Wörter, gross und klein egal).
- **API** (`apps/api/src/routes/channels.ts`):
  - Beim Schreiben: Filter an und ein Wort der Liste im Text, dann `held: true`. Die Person sieht die Nachricht mit «Wird geprüft», alle anderen ausser dem Team bekommen sie nicht ausgeliefert (Liste, Thread, Einzelabruf: 404). Die Glocke läutet erst bei der Freigabe.
  - Antworten, Reagieren und Bearbeiten an einer zurückgehaltenen Nachricht geben 409 `message_held`. Löschen geht.
  - Eine Änderung an einer gezeigten Nachricht, die ein neues Wort der Liste hineinbringt, gibt 422 `message_filtered`. Wörter, die schon drin standen, bleiben erlaubt. Eine gezeigte Nachricht geht nie zurück in die Prüfung.
  - Studio: `GET …/studio/channels/held` (älteste zuerst, höchstens 50, mit Kanal, Text, Bildern, Namen und gefundenen Wörtern), `POST …/held/:messageId/release` und `POST …/held/:messageId/decline` mit Begründung. Ablehnen löscht Text und Bilder (Papierkorb) und schickt die Begründung per E-Mail `channel_removed`. Ist die Nachricht inzwischen gelöscht oder von Aera gesperrt, gibt es 409 `channel_held_gone`, ist schon entschieden, 404.
  - Die Karte zählt `held`. Offene Seiten erfahren Zurückhalten, Freigabe und Ablehnung über den WebSocket. Fans lesen die Nachricht dann neu und bekommen sie erst nach der Freigabe.
- **Web:**
  - Unter «Community › Kanäle» hat die Karte «Moderation» jetzt «N Nachrichten warten auf Freigabe» mit «Prüfen», den Schalter «Automatischer Filter», die Zahl der Wörter mit «Filter und Liste gelten für Forum und Kanäle.» und «Wörter bearbeiten». Der Dialog ist der des Forums, mit einem Text für beide Bereiche.
  - Die Warteschlange «Nachrichten freigeben» zeigt Kanal, Text, Bilder, Datum und die gefundenen Wörter, je mit «Freigeben» und «Ablehnen» (Begründung per E-Mail).
  - Im Kanal steht an einer zurückgehaltenen Nachricht «Wird geprüft». Für die Person steht darunter «Sobald das Team sie freigibt, sehen sie alle. Bis dahin sind Antworten und Reaktionen nicht möglich.», für das Team «Wartet auf Freigabe. Du entscheidest im Studio unter «Moderation».». Nach dem Senden meldet der Statusbereich «Nachricht gesendet. Sie wird geprüft …».
  - Neue Fehlertexte für `message_held` und `message_filtered`.

### Fehler beim Bauen gefunden

- Der erste Entwurf des Zählers prüfte in einem `CASE` die Spalte `message_id`, die es nur in den Tabellen für Reaktionen und Meldungen gibt. PL/pgSQL prüft auch den nicht gewählten Zweig, und das Einfügen einer Antwort schlug fehl. Jetzt mit `IF`-Zweigen je Tabelle.
- Beim Neuaufsetzen der lokalen Datenbank ging der Auslöser `channel_messages_count` verloren. Die Fotos zeigten darum «Antworten» statt «2 Antworten». Die Migration selbst ist richtig: Die Testdatenbank, die aus den Migrationen gebaut wird, hat ihn. Lokal ist er wieder angelegt, und das Schema der lokalen Datenbank stimmt jetzt Zeile für Zeile mit dem aus den Migrationen überein.

### Entscheide in diesem Teil

Claude hat diese Punkte festgelegt, weil weder PRD noch F-98 etwas dazu sagen (auch in F-98 eingetragen):
- In den Kanälen hält nur der Wortfilter zurück, nicht «erster Beitrag wird geprüft». Im Chat würde jede neue Person mit ihrer ersten Nachricht warten. Der Schalter bleibt fürs Forum.
- Eine zurückgehaltene Nachricht nimmt keine Antworten, Reaktionen oder Meldungen und lässt sich nicht bearbeiten, nur löschen. Das Team entfernt sie nicht direkt im Kanal, sondern entscheidet in der Warteschlange.
- Eine Änderung, die ein neues Wort der Liste bringt, wird abgewiesen statt zurückgehalten. Sonst verschwände eine Nachricht, auf die schon geantwortet wurde, wieder.
- Eine freigegebene Nachricht behält ihre Zeit und steht dort im Kanal, wo sie geschrieben wurde.
- Ablehnen schickt dieselbe E-Mail wie Entfernen (`channel_removed`, Art «abgelehnt»).

### Was noch fehlt (ausdrücklich, nicht still)

- **7c-3:** «Stummschalten» und «Sperren» direkt an einer Nachricht und die Liste in der Karte.
- Für das Team zählt die Karte nicht in Echtzeit mit. Sie liest neu, wenn das Team etwas entscheidet oder die Seite neu lädt (wie im Forum).
- Ein Fan, der einen anderen Kanal offen hat, sieht beim Zurückhalten den Punkt für Neues am Kanal, bis er ihn öffnet. Das ist dasselbe Verhalten wie beim Bearbeiten und Löschen. Der Inhalt erreicht ihn nie.

### Fotos

`docs/berichte/bilder/31-studio/`, je bei 390 und 1440 px:
- `kanaele-freigeben-…` (neu): Warteschlange «Nachrichten freigeben» mit einer Nachricht und den gefundenen Wörtern; dahinter die Karte mit Schalter und Wortzahl.
- `kanaele-wird-geprueft-…` (neu): Der Fan sieht seine Nachricht mit «Wird geprüft» und dem Hinweis darunter.
- Die übrigen Fotos der Kanäle sind neu aufgenommen.

### Tests

- `db`: `test/chat.test.ts` 36 von 36, davon neu 4: Zählen erst bei der Freigabe, Freigabe nur einmal, kein Ändern während der Prüfung, keine Antwort, Reaktion oder Meldung, keine Glocke für Zurückgehaltenes.
- `domain`: `src/chat/chat.test.ts` 14 von 14 (`messageHeld`, `filterWordsAdded`).
- `access`: `test/channels.test.ts` 15 von 15, neu: Bilder einer zurückgehaltenen Nachricht nur für die Person selbst und das Team.
- `api`: `test/channels.test.ts` 50 von 50, davon neu 4: Zurückhalten (wer was sieht, auch die Bilder; keine Antwort, Reaktion, Meldung, Änderung; die Warteschlange mit Wörtern und Bildern), Freigeben (Glocke für Erwähnung und Thread erst jetzt, Zahl der Antworten, zweite Freigabe 404), Ablehnen (Begründung Pflicht, E-Mail, Bilder in den Papierkorb, `channel_held_gone` nach dem Löschen) und Bearbeiten mit neuem Wort. Mandantenmatrix mit den 3 neuen Routen und einer zurückgehaltenen Nachricht in der Welt (487 von 487).
- Browser bei 390 und 1440 px mit axe: `e2e/kanaele.spec.ts` 6 von 6 und `e2e/forum.spec.ts` 16 von 16 (der Dialog «Wörter für den Filter» ist gemeinsam). Neu: Das Team schaltet den Filter ein und setzt ein Wort; seine eigene Nachricht wartet nicht. Ruth schreibt zwei Nachrichten mit dem Wort, sieht «Wird geprüft» ohne Antworten und Reaktionen. Noah sieht beide nicht. Eine Änderung mit dem Wort wird abgewiesen. Das Team sieht «2 Nachrichten warten auf Freigabe», gibt eine frei (Noah sieht sie sofort) und lehnt die andere mit Begründung ab (sie verschwindet bei Ruth sofort).
- Voller Lauf `lint typecheck test`: 42 von 42 Aufgaben grün.

  | Paket | Tests |
  | --- | --- |
  | db | 775 |
  | api | 1394 |
  | worker | 339 |
  | domain | 728 |
  | access | 136 |
  | email | 137 |
  | web | 586 |

  `pnpm format:check` ist sauber.
- Nicht gelaufen: die Browser-Tests der übrigen Bereiche.

## Teil 7c-3: Stummschalten und Sperren aus dem Kanal (20.12.2026)

### Was gebaut ist

Das Team schaltet eine Person jetzt direkt an ihrer Nachricht im Kanal stumm oder sperrt sie für die ganze Seite. Stummschalten und Sperre sind dieselben wie im Forum (F-98 Punkt 4: «Wie im Forum gemeinsam») und galten seit 7a schon in den Kanälen. Neu ist, dass das Team sie aus dem Kanal setzt und in der Karte sieht.

- **API:**
  - Die Nachricht trägt für das Team bei Nachrichten von Fans `author.person`, die Konto-ID, an der «Stummschalten» ansetzt. Fans, Angemeldete ohne Team und Besucher bekommen nie eine ID, auch nicht für die eigene Nachricht, und für Nachrichten unter dem Namen der Seite und für entfernte gibt es keine.
  - Die Personen-Routen des Forums (`…/studio/forum/people/:userId` und `…/restraint`) finden jetzt auch Fans, die nur in den Kanälen geschrieben haben. Wer nirgends geschrieben hat, bleibt «nicht gefunden». Es gibt keine neuen Routen.
- **Web:**
  - An jeder Nachricht eines Fans steht für das Team «Stummschalten» (vorgelesen «{Name} stummschalten oder sperren»). Der Dialog ist der des Forums mit 1, 7 oder 30 Tagen oder «Sperren» und mit «Aufheben», wo die Person schon gesperrt oder stummgeschaltet ist.
  - Die Karte «Moderation» unter «Community › Kanäle» zeigt «N Personen stummgeschaltet oder gesperrt» mit «Ansehen». Das öffnet die Liste des Forums mit «Aufheben».
  - Nach «Entfernen» und «Stummschalten» im Kanal liest die Karte neu. Vorher blieb die Zahl offener Meldungen nach einem «Entfernen» im Kanal bis zum Neuladen stehen.
  - Die Texte des Forums sagten «Im Forum stummgeschaltet» und «Nur im Forum». Seit 7a stimmt das nicht mehr, denn Stummschalten gilt auch in den Kanälen. Sie heissen jetzt «Im Forum und in den Kanälen …», auch im Forum.

### Fehler beim Bauen gefunden

- Ein stummgeschalteter oder gesperrter Fan sah im Kanal «In diesem Kanal schreiben nur bestimmte Mitglieder.» mit «Mitglied werden» statt des Hinweises «Du bist bis … stummgeschaltet. Lesen kannst du weiter.». Die Zugriffsprüfung verweigert in diesem Fall das Schreiben, und das Feld prüfte das vor dem Grund. Das war seit 7a so. Jetzt kommt der Hinweis zuerst.

### Entscheide in diesem Teil

Claude hat diese Punkte festgelegt (auch in F-98 eingetragen):
- «Stummschalten» steht nur an Nachrichten von Fans, auch an zurückgehaltenen, nicht an entfernten.
- Stummschalten und Sperre bleiben eine Einstellung für Forum und Kanäle gemeinsam. Es gibt kein Stummschalten nur im Kanal.

### Was noch fehlt (ausdrücklich, nicht still)

- Teil 7c ist damit fertig. Die Fotos des Forums (`forum-…`) zeigen noch den alten Text «Nur im Forum». Sie werden beim nächsten Neuaufnehmen des Forums erneuert.
- Wer stummgeschaltet wird, während der Kanal offen ist, erfährt es beim nächsten Senden (403 mit Hinweis) oder beim Neuladen, nicht sofort (wie im Forum).

### Fotos

`docs/berichte/bilder/31-studio/`, je bei 390 und 1440 px:
- `kanaele-stummschalten-…` (neu): Dialog «Noah stummschalten», aus seiner Nachricht im Studio geöffnet, mit «7 Tage» gewählt.
- Die übrigen Fotos der Kanäle sind neu aufgenommen.

### Tests

- `api`: `test/channels.test.ts` 51 von 51, neu: Nur das Team sieht, wer eine Nachricht eines Fans geschrieben hat. Wer nur in Kanälen schrieb, wird gefunden, wer nie schrieb, nicht. Fans setzen niemanden. Nach dem Stummschalten liest die Person weiter, schreibt und reagiert nicht mehr (`channel_muted`), die Karte zählt 1 und die Liste nennt sie. Nach dem Sperren gilt `channel_blocked`. Nach «Aufheben» schreibt sie wieder. Eine entfernte Nachricht nennt niemanden mehr. `test/forum.test.ts` und Mandantenmatrix unverändert grün (zusammen 584).
- Browser bei 390 und 1440 px mit axe: `e2e/kanaele.spec.ts` 8 von 8 und `e2e/forum.spec.ts` 16 von 16 (mit den neuen Texten). Neu: Fans sehen kein «Stummschalten». Das Team schaltet Ruth an ihrer Nachricht 7 Tage stumm, die Karte zeigt «1 Person stummgeschaltet oder gesperrt». Ruth liest weiter und sieht den Hinweis statt des Schreibfelds. Das Team sperrt sie danach und sieht im Dialog den bisherigen Stand. Ruth sieht «Die Seite hat dich gesperrt.». In der Liste hebt das Team die Sperre auf, und Ruth kann wieder schreiben.
- Voller Lauf `lint typecheck test`: 42 von 42 Aufgaben grün (db 775, api 1395, domain 728, access 136, web 586 und die übrigen wie in 7c-2). `pnpm format:check` ist sauber.
- Nicht gelaufen: die Browser-Tests der übrigen Bereiche.
