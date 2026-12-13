# Baubericht Abschnitt 23: Einnahmen, Auswertungen, Export

**Datum:** 13.12.2026
**Stand:** fertig. Gebaut und lokal geprüft, gegen den lokalen Stripe-Ersatz. Die **Prüfung im Stripe-Testmodus ist nicht gelaufen**: Es gibt keinen Testschlüssel, und das Netz dieser Umgebung lässt `api.stripe.com` und `js.stripe.com` nicht durch (F-26). CI: siehe unten.

Gebaut gegen PRD ST-2, ST-3, ST-5, ST-6, V-8, W-3, MB-9 und Abschnitt 9 (monatliche Abrechnung), mit den Abnahmekriterien **8** und **14**:

- **8:** Das Studio zeigt je Zahlung Brutto, Zahlungsgebühr, Plattformgebühr und Netto; die Kontobuch-Einträge jeder Zahlung ergeben null.
- **14:** Der Creator exportiert Mitglieder, Inhalte und Umsätze vollständig.

Die Vorlage «Mein Bereich» zeigt im Studio Start, Einnahmen, Auswertungen und Einstellungen › Daten. Wo PRD und Vorlage nichts sagen, kamen die Fragen **F-70** (Währungen, Zeitraum, Saldo, Kennzahlen, Export), **F-71** (Abrechnung) und **F-72** (Aufrufe je Beitrag). F-70 und F-71 sind wie vorgeschlagen gebaut; bei F-72 wird bis zur Antwort nichts gezählt. Der Abschnitt ging in diesen Commits:

| Teil | Commit | Inhalt |
| --- | --- | --- |
| Plan | `1d1c1ea` | Fragen F-70 bis F-72, Plan im BAUPLAN |
| 1 | `420746c`, `3a62e5c` | Regeln, Migration `analytics_daily` und `monthly_statements`, db-Modul `income`; Freigabe des eigenen SQL |
| 1, 2 | `e127003`, `3cbfa9d` | Ergebnisse der CI |
| 2 | `2a94470` | Saldo beim Anbieter, Worker «Tag verdichten», Abrechnung als PDF und E-Mail |
| 3 | `df8ddb7`, `d8c2645` | API: Einnahmen, Saldo, Auswertungen, Zahlungsexport, Abrechnung, Mandantenmatrix; Ergebnis der CI |
| 4 | `1fd6486` | Web: Start, Einnahmen, Auswertungen, Einstellungen › Daten, Übersicht nach dem Livegang |
| 5 | `099d536`, `7fb1ff4` | Browser-Tests für die Kriterien 8 und 14, Fotos, axe, Korrekturen, Bericht; Ergebnis der CI |

## Kurz

- **Eine Quelle:** Alle Geldzahlen kommen aus dem Kontobuch (`ledger_entries`), die Mitgliederzahlen aus den Zahlungen und Kündigungen der Mitgliedschaften. `analytics_daily` ist nur eine Verdichtung; was der Worker noch nicht verdichtet hat (heute immer), rechnet die API aus dem Kontobuch.
- **Buchungstag:** Eine Buchung zählt am Tag, an dem Aera sie gebucht hat, in Zürcher Zeit. Abgeschlossene Tage und Monate ändern sich nie mehr (F-70, Punkt 2).
- **Mehrere Währungen:** Jede Buchung bleibt in ihrer Währung. Summen in der Hauptwährung der Seite rechnen jeden Tag mit dem EZB-Kurs dieses Tages um, in Ganzzahlen; eine Fussnote sagt das (F-70, Punkt 1).
- **Studio:**
  - **Start:** Umsatz heute und im Monat (brutto), neue Mitglieder, die letzten 5 Zahlungen.
  - **Einnahmen:** Saldo, nächste Auszahlung, Netto im Monat. Die Tabelle zeigt je Buchung Brutto, Steuer (nur wenn es Steuer gibt), Zahlungsgebühr, Plattformgebühr und Netto. Dazu ein Dialog je Zahlung, der Export und die bereiten Abrechnungen.
  - **Auswertungen:** wiederkehrender Monatsumsatz mit Säulendiagramm über sechs Monate, Kündigungsrate, gerettete Zahlungen, Umsatz nach Erlösart und je Beitrag.
- **Exporte:** Zahlungen als CSV (eine Zeile je Buchung, 14 Spalten), dazu Mitglieder (CSV) und Inhalte (JSON) aus Abschnitt 12. Mit zweitem Faktor und Eintrag im Audit-Protokoll.
- **Monatliche Abrechnung:** Am 1. des Monats ab 6 Uhr wird die Abrechnung des Vormonats bereitgestellt, als PDF aus dem Kontobuch (de-CH und en). Je Creator und Monat geht genau eine E-Mail.
- **Übersicht nach dem Livegang** (Abschnitt 11): «Umsatz diesen Monat» und «Neue Mitglieder» zeigen jetzt echte Zahlen statt «–».
- **Kriterien 8 und 14 im Browser belegt**, gegen den Stripe-Ersatz (`apps/web/e2e/einnahmen.spec.ts`): Zwei Käufe, eine Mitgliedschaft und eine Teilerstattung. Jede Zeile im Studio stimmt mit dem Kontobuch überein, jede Buchung ergibt null. Die drei Exporte stimmen mit der Datenbank überein.
- **Nicht gebaut, bis zur Antwort:** die Karte «Herkunft der Mitglieder» und der Umsatz je Kanal (F-48) sowie Aufrufe und Kaufquote je Beitrag (F-72).
- **Nicht gelaufen:** der Stripe-Testmodus (F-26).

## Was gebaut ist

### Regeln (`packages/domain`, Teil 1)

- Zahlen einer Buchung für jede Buchungsart (`bookingFiguresOf`):
  - Brutto ist, was über Stripe hereinkam (Konto `processor_balance`).
  - Steuer, Zahlungsgebühr, Plattformgebühr und Netto sind die Gegenkonten mit umgekehrtem Vorzeichen.
  - So gilt für jede Buchung: Brutto = Steuer + Zahlungsgebühr + Plattformgebühr + Netto.
- Umrechnung in die Hauptwährung mit den EZB-Kursen, in Ganzzahlen, kaufmännisch gerundet.
- Wiederkehrender Monatsumsatz: Ein Jahresabo zählt mit einem Zwölftel, einmal gerundet.
- Kündigungsrate über 30 Tage.
- Tages- und Monatsgrenzen in Zürcher Zeit.

### Datenmodell und db-Modul (Teil 1)

- Migration `20261213013201_einnahmen`:
  - `analytics_daily` je Creator, Tag und Währung: Brutto je Erlösart, Zahl der Zahlungen, Erstattungen, Rückbuchungen, Steuer, Gebühren, Netto, Überweisungen, zahlende Mitglieder und Monatsumsatz am Tagesende, neue Mitglieder.
  - `analytics_progress`: bis zu welchem Tag verdichtet ist.
  - `monthly_statements`: welche Abrechnung bereit ist und wann die E-Mail ging.
  - Zwei Indizes für Abfragen nach Zeitraum.
- db-Modul `income`, jede Abfrage mit `creator_id`:
  - Buchungen eines Zeitraums mit Zahlen, Fan, Gegenstand, Beleg- oder Gutschrift-Nummer, Trinkgeld-Nachricht (F-58) und Stand (gerettet, erstattet, Rückbuchung).
  - Offene und verlorene Rechnungen aus der Zahlungsrettung als eigene Zeilen.
  - Summen, Monatsumsatz an einem Zeitpunkt, neue Mitglieder, Kündigungen, Umsatz je Beitrag, Anteil bei Aera.
  - Tag verdichten und lesen; Zeilen für Export und Abrechnung.

### Anbieter, Worker, Abrechnung (Teil 2)

- Anbieter: `retrieveBalance` liest den Stand des Stripe-Kontos des Creators, verfügbar und ausstehend, je Währung. Im Stripe-Anbieter über `balance.retrieve` für das verbundene Konto, im Ersatz im Speicher aus Transfers, Transfer-Rückbuchungen und Auszahlungen.
- Worker, Warteschlange `income`, mit zwei stündlichen Zeitplänen:
  - **Verdichten:** reiht je Creator einen Auftrag ein, dessen Verdichtung hinter dem letzten abgeschlossenen Tag liegt. Ein Auftrag holt bis zu 400 Tage nach.
  - **Abrechnungen:** stellt ab dem 1. um 6 Uhr Zürcher Zeit die Abrechnungen des Vormonats bereit und reiht für jede bereite Abrechnung genau eine E-Mail ein.
- Abrechnung als PDF (`apps/api/src/statement.ts`):
  - Je Währung: Zahlungen nach Erlösart, Erstattungen, Rückbuchungen, Steuer, Gebühren, «Dein Anteil», «Überwiesen auf dein Stripe-Konto».
  - Alle Buchungen des Monats, ohne Adresse oder Nachricht eines Fans. Der Tabellenkopf wiederholt sich auf jeder Seite; unten stehen Seitenzahlen.
  - Für denselben Monat ist die Datei immer gleich.
- E-Mail «Deine Abrechnung ist bereit» in de-CH und en.

### API (Teil 3)

- Modul `apps/api/src/income.ts`: Summen über mehrere Währungen; verdichtete Tage aus `analytics_daily`, die übrigen aus dem Kontobuch. Beträge über 2^53 werden abgelehnt statt gerundet.
- Studio-Übersicht und Übersicht nach dem Livegang mit Umsatz heute und im Monat, neuen Mitgliedern und den letzten 5 Zahlungen.
- `GET …/income?kind=`: Netto im Monat, Anteil bei Aera, die neuesten 40 Buchungen nach Erlösart mit der Gesamtzahl je Art, fehlgeschlagene Rechnungen, bereite Abrechnungen.
- `GET …/income/balance`: Anteil bei Aera und Stand bei Stripe. Antwortet Stripe nicht, bleibt der Anteil bei Aera sichtbar.
- `GET …/insights`: Monatsumsatz heute und am Ende der letzten fünf Monate, Kündigungsrate, gerettete Zahlungen (90 Tage), Umsatz nach Erlösart (30 Tage), Umsatz je Beitrag.
- `GET …/exports/payments.csv?period=all|JJJJ|JJJJ-MM` und `GET …/statements/:month`: zweiter Faktor, Audit-Protokoll, `cache-control: private, no-store`.
- Mandantenmatrix um die fünf Routen ergänzt (je GET und HEAD).

### Web (Teil 4)

- **Start:** Kennzahlen, Karte «Letzte Zahlungen» mit «Alle Einnahmen».
- **Einnahmen:**
  - Kennzahlen, der Saldo getrennt geladen.
  - Tabelle mit Chips je Erlösart; Badges «Fehlgeschlagen», «Gerettet», «Erstattet», «Teilweise erstattet», «Rückbuchung».
  - Dialog je Zahlung; «Zahlungen exportieren»; Karte «Abrechnungen» mit «PDF laden».
- **Auswertungen:** Kennzahlen, Säulendiagramm mit Tooltip und «Als Tabelle», «Umsatz nach Erlösart», «Umsatz je Beitrag», Leerzustand der Vorlage.
- **Einstellungen › Daten:** «Zahlungen exportieren». Jeder Download-Link hat einen eigenen Namen für Screenreader («CSV laden: Zahlungen exportieren»).
- **Mein Bereich:** Zahlen der Übersicht nach dem Livegang.

### Browser-Test für die Kriterien 8 und 14 (Teil 5)

`apps/web/e2e/einnahmen.spec.ts`, bei 390 und 1440 px, gegen den Stripe-Ersatz. Die Helfer, die den Stand in der Datenbank lesen, liegen in `apps/web/e2e/support/income.ts`; der Produktcode hat dafür nichts bekommen.

1. **Szene:**
   - Eine Musik-Seite mit der Stufe «Fan» (CHF 5) und einem Beitrag für CHF 3, «Die Demo zum neuen Album».
   - Zwei Fans kaufen den Beitrag, ein dritter wird Mitglied.
   - Den zweiten Kauf erstattet das Stripe-Dashboard zu CHF 1. Der Test wartet, bis der Worker die Erstattung gebucht hat.
2. **Kontobuch:**
   - Keine Buchung, die nicht null ergibt. Die Arten sind dreimal `payment` und einmal `refund`.
   - Jede Buchung in CHF ergibt null, und Brutto = Steuer + Gebühren + Netto.
   - Die Erstattung hat Brutto −CHF 1.00; die Zahlungen zusammen CHF 11.00.
3. **Start:**
   - «Umsatz heute» ist die Summe der heutigen Zahlungen (Zürcher Tag), «Umsatz im {Monat}» die aller Zahlungen; «Neue Mitglieder» ist 1.
   - «Letzte Zahlungen» zeigt drei Zeilen mit «Mitgliedschaft: Fan» und «Einzelkauf: …».
   - axe; «Alle Einnahmen» führt zu den Einnahmen.
4. **Einnahmen (Kriterium 8):**
   - «Netto im {Monat}» ist die Summe der Netto-Beträge aller Buchungen. «Saldo» zeigt sie mit «seit der letzten Auszahlung».
   - Die Tabelle hat vier Zeilen und die Spalten Datum, Fan, Art, Brutto, Zahlungsgebühr, Plattformgebühr und Netto; ohne Steuer gibt es keine Spalte «Steuer».
   - **Jede Zelle jeder Zeile stimmt mit der Buchung im Kontobuch überein**, gefunden über die ID der Buchung.
   - Der zweite Kauf trägt «Teilweise erstattet»; die Erstattung steht als eigene Zeile mit «Erstattung» und dem Fan. axe.
5. **Dialog einer Zahlung:**
   - Brutto, −Zahlungsgebühr, −Plattformgebühr und «Netto für dich» wie im Kontobuch.
   - «Teilweise erstattet.» und die Belegnummer. axe.
   - Nach «Schliessen» liegt der Fokus wieder auf der Zeile.
6. **Chips:** «Mitgliedschaft» zeigt eine Zeile, «Alle» wieder vier.
7. **Auswertungen:**
   - Monatsumsatz CHF 5.00 mit «1 aktives Mitglied»; Kündigungsrate «–»; gerettete Zahlungen CHF 0.00.
   - Das Diagramm hat sechs Säulen, die letzte nennt CHF 5.00.
   - «Umsatz nach Erlösart»: Einzelkauf CHF 6.00, Mitgliedschaft CHF 5.00.
   - «Umsatz je Beitrag»: eine Zeile, 2 Käufe, CHF 6.00. axe.
8. **Einstellungen › Daten (Kriterium 14):**
   - **Zahlungen:**
     - Die Datei heisst `aera-zahlungen-alle-JJJJ-MM-TT.csv`; der Toast «Export gestartet.» erscheint; die Kopfzeile hat die 14 Spalten.
     - Es gibt so viele Zeilen wie Buchungen im Kontobuch, in derselben Reihenfolge, mit Tag, Währung und den fünf Beträgen.
     - Jeder Beleg steht mit seiner Kennung bei Stripe genau einmal da; genau eine Zeile ist «Erstattung», mit dem richtigen Fan.
     - Die Summen von Brutto und Netto stimmen.
   - **Mitglieder:** Die CSV stimmt mit den Mitgliedschaften in der Datenbank überein (E-Mail, Stufe, «Aktiv»).
   - **Inhalte:** Das JSON nennt genau die Beiträge und Stufen der Datenbank, mit dem verkauften Beitrag.

### Korrekturen am Produkt (Teil 5)

Gefunden mit dem Browser-Test und den Fotos, siehe «Fehler».

- **Fokus nach dem Dialog:** Der Dialog einer Zahlung schliesst über seinen eigenen Zustand, so dass der Fokus auf die Zeile zurückkehrt (`Income.tsx`, wie beim Dialog eines Mitglieds).
- **Kleine Zeile nur am Handy:** `.onlyS` und `.hideS` setzen sich mit `!important` durch, wie `.only-s` und `.hide-s` in der Vorlage (`Studio.module.css`).
- **Datum in einer Zeile:** Die Datumszelle bricht nicht mehr um (`.day`).
- **Stripe-Ersatz:** kennt `GET /v1/balance` für ein verbundenes Konto (leer, weil der Ersatz kein Geld weiterleitet; `apps/api/test/e2e-stripe.ts`).

## Fehler, die beim Prüfen gefunden wurden

1. **Der Fokus kehrte nach «Schliessen» nicht zur Zeile zurück.** Die Schaltfläche «Schliessen» hängte den Dialog direkt aus, ohne das native `close`. Mit der Tastatur stand man danach am Anfang der Seite.
   - **Gefunden:** im Browser-Test (Schritt 5).
   - **Behoben:** siehe oben.
   - **Geprüft:** Der Test prüft den Fokus jetzt bei 390 und 1440 px.
2. **Bei 1440 px stand unter dem Fan eine zweite, kleine Zeile mit der Art.** Sie ist nur für das Handy gedacht. Die Regel der Tabelle `.grid td small` war spezifischer als `.onlyS`.
   - **Gefunden:** beim Vergleich der Fotos.
   - **Behoben:** `!important` wie in der Vorlage.
3. **Das Datum brach in zwei Zeilen um** («13.» / «Dez.»).
   - **Gefunden:** beim Vergleich der Fotos.
   - **Behoben:** `white-space: nowrap`.
4. **Der Saldo zeigte in den Fotos «Stripe antwortet gerade nicht».** Das Produkt tat das Richtige: Der Stripe-Ersatz kannte `/v1/balance` nicht. Das war eine Lücke im Ersatz, nicht im Produkt.
   - **Behoben:** Route im Ersatz ergänzt.
   - **Geprüft:** Der Browser-Test erwartet jetzt den Saldo mit «seit der letzten Auszahlung».
5. **Fehler im Test, nicht im Produkt:**
   - Der Dialog hat zwei Schaltflächen «Schliessen» (das X und die Aktion); der Test nimmt jetzt die Aktion.
   - Die Kennzahl und die Karte des Diagramms heissen beide «Wiederkehrender Monatsumsatz»; der Test nimmt die Kennzahl.

## Tests

Lokal am 13.12.2026, gegen das Postgres und Redis ausserhalb von Docker. Docker ist aus; darum fehlen S3, ClamAV und Mailpit, und die Tests, die sie brauchen, sind lokal rot. In der CI laufen sie.

| Bereich | Testfälle zu diesem Abschnitt | Ergebnis |
| --- | --- | --- |
| domain: Zahlen einer Buchung, Umrechnung, Monatsumsatz, Kündigungsrate, Zürcher Tage | aus Teil 1 und 2 | 491 von 491 bestanden |
| db `income.test.ts`: Buchungen, Summen, Monatsumsatz, Kündigungen, Umsatz je Beitrag, Verdichtung, Abrechnungszeilen ergeben den Anteil | 13 und mehr | db 488 von 488 bestanden; Abdeckung 98,0 % der Anweisungen, 94,6 % der Verzweigungen; `income.ts` 100 % der Zeilen |
| payments: Saldo bei Stripe und im Ersatz | in `stripe.test.ts`, `testing.test.ts` | 120 bestanden, **2 übersprungen** (Sandbox ohne Schlüssel, F-26) |
| Worker: Verdichtung, Abrechnungen, E-Mails, Zeitpläne | 9 | bestanden; `income.ts` 98,9 % der Zeilen. Der ganze Worker: 200 bestanden, **5 fehlgeschlagen** (3 ClamAV, 2 Mailpit), 39 übersprungen (S3) |
| API: `income.test.ts` (jede Zahl gegen das Kontobuch, Verdichtung gleich der Rechnung), `income-units.test.ts`, `statement.test.ts`, `studio.test.ts`, `launch.test.ts`, Mandantenmatrix | 13 + 19 + 8, dazu die fünf Routen in der Matrix | Abdeckung der neuen Dateien 100 % der Zeilen, 94,9 % der Verzweigungen. Die ganze API: 788 bestanden, **2 fehlgeschlagen** (Mandantenmatrix für Mediendateien) und 2 Dateien abgebrochen (`library`, `media`), alle wegen S3; 39 übersprungen |
| E-Mail, Cron | – | E-Mail 81 bestanden, **3 fehlgeschlagen** (Mailpit); Cron 12 bestanden, 3 Dateien abgebrochen (S3) |
| Web-Unit-Tests (`studio/income.test.ts`, `studio/model.test.ts`) | 27 aus Teil 4 | web 316 von 316 bestanden; i18n 11 von 11 |

- **Browser-Test `einnahmen.spec.ts`** (Chromium):
  - Die ersten Läufe sind **fehlgeschlagen**: Fehler 1 und 5.
  - Danach bei 1440 px bestanden (22 s) und bei 390 px bestanden.
  - Nach den Korrekturen 2 bis 4 liefen `einnahmen`, `studio` und `auszahlung` bei 390 und 1440 px: **16 von 16 bestanden**.
- **Aus Teil 4:**
  - `studio`, `veroeffentlichen`, `mitgliedschaften`, `zahlungsrettung`, `auszahlung`, `auslaufen` und `konto-loeschen` bestanden.
  - In `mein-bereich` bei 390 px sind **2 fehlgeschlagen** (Bild und Datei hochladen), weil lokal kein S3-Speicher läuft.
- **Fotos** (`pnpm --filter @aera/web report:photos einnahmen`): **2 von 2 bestanden**. Sie liefen zweimal; die zweite Runde nach den Korrekturen.
- **axe** ohne blockierende Befunde auf Start, Einnahmen, dem Dialog einer Zahlung und Auswertungen, bei 390 und 1440 px.
- Typen und ESLint (Web, API, Tests) fehlerfrei.
- **Firefox und WebKit** laufen nur in der CI.

## Ansichten im Browser (390 und 1440 px)

Die Bilder liegen in `docs/berichte/bilder/23-einnahmen/`. Neu erzeugen mit `pnpm --filter @aera/web report:photos einnahmen`.

- Bildpaare: links die Vorlage mit ihren Beispieldaten (Einstellungen › «Beispieldaten»), rechts Aera mit der Szene des Browser-Tests (zwei Käufe, eine Mitgliedschaft, eine Teilerstattung).
- `…-aera.jpg` zeigt Aera allein.

| Ansicht | Bilder |
| --- | --- |
| Studio › Start | `start-1440-vorlage-aera.jpg`, `start-390-vorlage-aera.jpg` |
| Studio › Einnahmen | `einnahmen-1440-vorlage-aera.jpg`, `einnahmen-390-vorlage-aera.jpg` |
| Dialog einer Zahlung | `zahlung-1440-vorlage-aera.jpg`, `zahlung-390-vorlage-aera.jpg` |
| Studio › Auswertungen | `auswertungen-1440-vorlage-aera.jpg`, `auswertungen-390-vorlage-aera.jpg` |
| Tooltip des Diagramms (Fokus auf der letzten Säule) | `auswertungen-tooltip-1440-aera.jpg`, `auswertungen-tooltip-390-aera.jpg` |
| Einstellungen mit «Zahlungen exportieren» | `einstellungen-1440-aera.jpg`, `einstellungen-390-aera.jpg` |

Was beim Vergleich auffällt:

- **Aufbau, Karten, Chips, Tabelle, Dialog, Diagramm und Balken** entsprechen der Vorlage, bei 390 px auch die ausgeblendeten Spalten und die kleine Zeile mit der Art unter dem Fan.
- **Namen der Fans:** Die Testpersonen haben keinen Anzeigenamen, darum steht ihre E-Mail-Adresse da. Die Adressen enthalten eine Zufallsfolge und sind lang. Bei 390 px brechen sie über mehrere Zeilen um; mit echten Namen sieht es aus wie in der Vorlage.
- **Band «Auszahlung einrichten»:** fehlt rechts, weil die Auszahlung in der Szene eingerichtet ist; «Nächste Auszahlung» nennt deshalb ein Datum.
- **Dialog:** Die Vorlage zeigt ein Trinkgeld, Aera die Erstattung. Bei einer Erstattung kehren die Gebühren zurück. Darum steht die Plattformgebühr im Dialog ohne Minus (sie kommt zum Netto hinzu) und in der Tabelle mit Minus (die Gebühr der Buchung ist negativ). Der Prozentsatz der Plattformgebühr fehlt (siehe Abweichungen).
- **Auswertungen:**
  - Die Karte «Herkunft der Mitglieder» fehlt (F-48); «Umsatz nach Erlösart» nimmt darum die ganze Breite ein.
  - Monate ohne Umsatz zeigen eine flache Säule auf der Nulllinie; die Vorlage hat keinen leeren Monat.
- **Tooltip bei 390 px:** Er liegt über dem Titel der Karte, wie in der Vorlage über dem Diagramm.
- **Ganze Seiten bei 390 px:** Die feste Leiste oben oder unten liegt im Bild mitten über dem Inhalt. Das ist eine Eigenheit des Ganzseiten-Fotos; im Browser liegt sie am Rand.

## Entscheidungen in diesem Abschnitt

Keine davon greift einer offenen Frage vor; jede lässt sich ändern.

- **F-70 und F-71 gebaut wie vorgeschlagen:**
  - Umsatz ist brutto; Erstattungen senken ihn nicht.
  - Netto im Monat ist die Summe aller Buchungen des Monats, Erstattungen eingeschlossen.
  - Eine Buchung zählt am Tag, an dem sie gebucht ist.
  - Neue Mitglieder zählen über die erste Zahlung im Monat.
  - Die Abrechnung wird aus dem Kontobuch erzeugt, nicht gespeichert.
- **F-72:** Bis zur Antwort werden keine Aufrufe gezählt; «Umsatz je Beitrag» zeigt nur Käufe und Umsatz, wie die Vorlage.
- **Neue Texte ohne Vorlage** (F-06): Karte «Abrechnungen», Hinweise zu Umrechnung und Stripe-Stand, Abrechnung und E-Mail; alle englischen Texte (F-27).

## Abweichungen

Vom Plan:

- Kündigungen und gerettete Zahlungen stehen nicht in `analytics_daily`. Sie werden bei jedem Abruf gerechnet, weil sich «nicht zurückgenommen» und «gerettet» nachträglich ändern können.
- Verdichtung und Abrechnungen laufen als stündliche Zeitpläne im Worker statt als täglicher Cron-Lauf. Ein verpasster Lauf wird nachgeholt.
- Abrechnungen werden für den fälligen Monat und die zwei davor bereitgestellt, damit ein Ausfall am Monatsanfang nichts verliert.
- «Umsatz je Beitrag» zählt über die ganze Zeit; die Vorlage nennt keinen Zeitraum.
- CSV: Eine einfache negative Zahl bekommt kein vorangestelltes Apostroph, damit Tabellenprogramme mit ihr rechnen. Der Schutz vor Formeln bleibt für alles andere.

Von der Vorlage:

- Spalte «Steuer» nur, wenn eine Zeile Steuer hat; sonst gehen die Spalten nicht auf.
- Im Dialog steht die Plattformgebühr ohne Prozentsatz und ohne den Satz zur Beispielgebühr. Das Gebührenmodell ist nach PRD Abschnitt 2 offen.
- Prozente nach der Sprache formatiert («3.7%» in de-CH, wie `Intl` es tut).
- Teilstriche des Diagramms mit bis zu zwei Nachkommastellen, damit kleine Beträge nicht dreimal «0» zeigen.
- Monat im Screenreader-Text und in «Als Tabelle» lang mit Jahr.
- Der Export im Web lädt alle Zahlungen; die API kann auch Monat und Jahr, die Vorlage hat dafür keine Auswahl.
- Karte «Abrechnungen» ist neu (F-71).
- Die Karte «Herkunft der Mitglieder» fehlt (F-48).

## Was nicht gebaut ist, und warum

- **Herkunft der Mitglieder und Umsatz je Kanal** (W-3): F-48 ist offen.
- **Aufrufe je Beitrag und Kaufquote** (V-8): F-72 ist offen.
- **Prüfung im Stripe-Testmodus:** kein Schlüssel; `api.stripe.com` und `js.stripe.com` sind in dieser Umgebung gesperrt (F-26). Erst dieser Test zeigt, ob Stripes Saldo genau so antwortet wie der Ersatz.
- **Saldo im Browser-Test:** Der Ersatz leitet kein Geld weiter (seit Abschnitt 18) und meldet deshalb einen leeren Stand bei Stripe. Den Stand mit Transfers und Auszahlungen prüfen die Tests von payments und API gegen den Ersatz im Speicher.
- **Abrechnung im Browser-Test:** Eine bereite Abrechnung entsteht erst am 1. des Folgemonats; die Fotos zeigen nur den Leerzustand «Noch keine Abrechnung». Die Route prüfen die API-Tests (Mandantenmatrix mit bereiter Abrechnung, `income.test.ts`), das PDF `statement.test.ts`, den Link im Web `studio/income.test.ts`.

## Was offen bleibt

- F-48, F-70, F-71, F-72 (Antworten), F-26 (Stripe-Testmodus), F-56 und F-57 (Steuer, Beleg); Steuerrolle und Gebührenmodell (PRD Abschnitt 2).
- Docker auf diesem Rechner ist aus; bis zum Neustart laufen die Tests ohne S3, ClamAV und Mailpit.

## CI

- Lauf 49054015014 auf `3a62e5c` (Teil 1): **erfolgreich**. Davor `420746c`: **rot** (Architekturprüfung, eigenes SQL ohne Freigabe).
- Lauf 49056466460 auf `2a94470` (Teil 2): **erfolgreich**.
- Lauf 49058484791 auf `df8ddb7` (Teil 3): **erfolgreich**.
- Lauf 49060814000 auf `1fd6486` (Teil 4): **erfolgreich**, alle vier Jobs («Lint, types, tests» und die Browser-Tests in Chromium, Firefox und WebKit bei 390 und 1440 px).
- Lauf 49062849945 auf `7fb1ff4` (Teil 5 mit `099d536`): **erfolgreich**, alle vier Jobs.
