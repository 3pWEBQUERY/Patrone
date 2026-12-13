# Baubericht Abschnitt 25: Stream-Alerts

**Datum:** 13.12.2026
**Stand:** fertig. Gebaut und lokal geprüft, gegen den lokalen Stripe-Ersatz. Die **Prüfung im Stripe-Testmodus ist nicht gelaufen**: Es gibt keinen Testschlüssel, und das Netz dieser Umgebung lässt `api.stripe.com` und `js.stripe.com` nicht durch (F-26). **Upload von Bild und Ton** ist lokal nicht im Browser geprüft, weil ohne Docker kein S3 läuft. CI: siehe unten.

Gebaut gegen PRD SW-1: Alerts für OBS und Streamlabs bei Trinkgeld, neuen Mitgliedern und Käufen, in Echtzeit, mit eigenem Design und Ton, Mindestbetrag und Anzeigedauer. Ein eigenes Abnahmekriterium hat der Abschnitt nicht.

Die Vorlage «Mein Bereich» zeigt im Studio den Bereich «Live» mit den Karten «Alerts», «Vorschau» und «Kommt später». Den Link für OBS, Design und Ton zeigt sie nicht. Was PRD und Vorlage offenlassen, steht in der neuen Frage **F-74**: Browser-Quelle, Auslöser, was der Alert zeigt, Reihenfolge, Design, Ton, Test und gesperrte Seite. F-74 ist wie vorgeschlagen gebaut und offen. Zwei weitere Fragen bleiben offen:

- **F-46:** Solange es keine Anzeigenamen gibt, nennt ein Alert keinen Namen.
- **F-58:** Die Nachricht zum Trinkgeld erscheint als Text und lässt sich ausschalten.

| Teil | Commit | Inhalt |
| --- | --- | --- |
| Plan | `47d98d6` | Frage F-74, Plan im BAUPLAN |
| 1 | `242c533` | Regeln, Konfiguration, Migration, db-Modul `stream` |
| 2a | `91cfafd`, `f2b8281`, `2281974` | Zugriff, Worker, Cron; Korrektur nach der CI; Ergebnis der CI |
| 2b | `6a1c51e` | API für Studio, Quelle und WebSocket, Mandantenmatrix |
| 3 | `0793091` | Web: Studio › Live und Seite `/alerts` |
| 4 | dieser Commit | Browser-Tests der Auslöser, Fotos, axe, Bericht; zwei Korrekturen an der Vorschau |

## Kurz

- **Auslöser:** Ein Alert entsteht im Worker als letzter Schritt nach einer gebuchten Zahlung, je Zahlung nur einmal. Auslöser sind:
  - ein Trinkgeld ab dem Mindestbetrag (eine fremde Währung zählt über den EZB-Kurs),
  - der Kauf eines Beitrags oder Produkts,
  - die erste Zahlung einer Mitgliedschaft.

  Nachrichten, Anhänge und Verlängerungen lösen keinen Alert aus. **Ein Alert lässt eine Zahlung nie fehlschlagen**: Ein Fehler wird geloggt, die Zahlung bleibt gebucht.
- **Browser-Quelle:** Seite `/alerts#<Token>`, durchsichtig und ohne Bedienelemente, mit `noindex`.
  - Das Token steht nur hinter «#» und erreicht so keine Adresse und kein Log. Gespeichert ist nur sein Hash.
  - **Der Link wird einmal gezeigt**, verdeckt bis «Link zeigen». Ein neuer Link beendet den alten sofort.
- **Echtzeit:** Die Quelle schickt das Token als erste Nachricht über den WebSocket. Danach kommen die Alerts der letzten 120 s und jeder neue sofort, einer nach dem anderen.
  - Über Redis gehen nur Kennungen.
  - Die Quelle bekommt nur, was sie zeigt: Art, Betrag, Nachricht, Stufe. Nie einen Namen, eine Adresse oder eine Konto-Kennung.
- **Eine Zugriffsprüfung:** Ob ein Link gilt, entscheidet `@aera/access`. Die Quelle bekommt nichts, wenn eines davon zutrifft:
  - das Token ist unbekannt oder alt,
  - die Seite ist gesperrt,
  - die Person, der die Seite gehört, ist gesperrt,
  - der Bereich «Stream» ist aus.

  Eine offene Quelle schliesst sich dann.
- **Studio › Live:** Karten der Vorlage («Alerts», «Vorschau», «Kommt später»), dazu «Browser-Quelle» sowie «Design und Ton».
  - Design: Fläche und Schrift mit Kontrastprüfung, Akzent, Position, eigenes Bild statt der vier Balken, eigener Ton, Lautstärke.
  - Jede Änderung speichert sofort.
- **Testalert** in der Vorschau, reihum über die eingeschalteten Auslöser wie in der Vorlage. Besteht ein Link, erscheint er auch in der Quelle.
- **Im Browser belegt** (`apps/web/e2e/stream-alerts.spec.ts`, gegen den Stripe-Ersatz, bei 390 und 1440 px):
  - Ereignis bis Anzeige für Trinkgeld, neues Mitglied und Einzelkauf.
  - Kein Alert unter dem Mindestbetrag.
  - Testalert in Vorschau und Quelle.
  - Der erneuerte Link zeigt nichts mehr.
  - «Stream» aus schliesst die Quelle.

## Was gebaut ist

Die Einzelheiten je Teil stehen im BAUPLAN unter Abschnitt 25. Hier das Wichtigste.

### Regeln und Datenmodell (Teil 1)

- `domain` (`stream/alerts.ts`):
  - Einstellungen mit den Startwerten der Vorlage: Mitglied und Trinkgeld an, Einzelkauf aus, ab 3 Einheiten der Hauptwährung, 6 Sekunden.
  - Grenzen: Mindestbetrag 1 bis 500, Dauer 4, 6, 8 oder 10 s, Farben `#rrggbb`, Kontrast Schrift zu Fläche mindestens 4.5:1, Position oben, Mitte oder unten, Lautstärke 0 bis 100.
  - Ob eine Zahlung einen Alert auslöst; der Vergleich in fremder Währung rechnet exakt mit Ganzzahlen.
  - Inhalt eines Alerts ohne Namen.
- Konfiguration:
  - `STREAM_ALERT_REPLAY_SECONDS` (120)
  - `STREAM_ALERT_KEEP_HOURS` (24)
  - `STREAM_ALERT_IMAGE_MAX_BYTES` (2 MB)
  - `STREAM_ALERT_SOUND_MAX_BYTES` (1 MB)
  - `STREAM_ALERT_SOUND_MAX_SECONDS` (10)
- Migration `20261213120000_stream_alerts` mit zwei Tabellen und dem Fehlercode `AE028`:
  - `stream_alert_settings`: je Seite eine Zeile, mit Token-Hash.
  - `stream_alerts`: eindeutig je Zahlung; ein Alert ändert sich nie.
- db-Modul `stream`; jede Abfrage filtert nach `creator_id`. Ein Alert speichert keine Kopie der Zahlung. Was er zeigt, wird beim Senden aus der Zahlung gelesen.

### Zugriff, Worker, Cron (Teil 2a)

- `@aera/access`: `streamAlertSource(tokenHash)` liefert die Seite, den Zeitpunkt des Links und die Medien, die die Quelle laden darf.
- Worker:
  - Er legt den Alert nach Trinkgeld, Einzelkauf und erster Mitgliedschaftszahlung an und meldet ihn über `aera:stream-alerts:changed`.
  - Ohne Link entsteht kein Alert.
  - Ein doppelt zugestelltes Ereignis legt keinen zweiten an.
- Cron-Job `stream-alerts`: löscht Alerts nach 24 Stunden, mit einem Audit-Eintrag je Lauf.

### API (Teil 2b)

- **Studio:**
  - `GET` und `PUT /v1/creators/:id/stream-alerts`.
  - `POST …/link` erstellt einen neuen Link (mit Audit); das Token steht nur in dieser Antwort.
  - `POST …/test` sendet einen Testalert, höchstens 300 je Stunde.
- **Quelle:**
  - `GET /v1/stream-alerts/source` mit dem Token im Header liefert das Aussehen und kurzlebige Links für Bild und Ton.
  - `GET /v1/stream-alerts/live` ist der WebSocket.
  - Höchstens 10 Quellen je Seite.
  - Alle 30 s prüft die Quelle den Link und holt Verpasstes nach.
  - Nach 30 Minuten verbindet sie neu.
- Mandantenmatrix: 9 neue Einträge.

### Web (Teil 3)

- **Studio › Live** (`components/stream/StudioAlerts.tsx`):
  - Die Karten speichern jede Änderung sofort. Lehnt die API ab, geht die Änderung zurück, und eine Meldung sagt, warum.
  - Farben und Lautstärke werden erst gespeichert, wenn der Regler ruht.
- **Seite `/alerts`** (`components/stream/AlertSource.tsx`):
  - Sie liest das Aussehen, folgt dem Socket und zeigt die Alerts nacheinander, mit Ton und mit der Animation der Vorlage (ohne Animation bei reduzierter Bewegung).
  - Ein Netzfehler führt zu einem neuen Versuch nach 1, 2, 5, 15 und 30 s.
  - Ein Link, der nicht mehr gilt, wird nach einer Minute wieder gefragt.
- **Ohne Sprunglink, ohne Systemband, durchsichtig:**
  - Der Proxy markiert die Anfrage mit `x-aera-surface`; ein mitgeschickter Wert wird entfernt.
  - Das Layout liest die Markierung.

### Browser-Tests (Teil 4)

In `apps/web/e2e/stream-alerts.spec.ts`, gegen den Stripe-Ersatz, bei 390 und 1440 px:

1. **Einstellen, testen, verlinken (F-74):**
   - Startwerte der Vorlage.
   - Mindestbetrag 0.5 wird mit Hinweis abgelehnt. «7,5» wird gespeichert und als «7.50» gezeigt.
   - Test reihum: «Neues Mitglied», dann «CHF 7.50 Trinkgeld» mit «Danke für den Stream!».
   - Der Link erscheint verdeckt, dann gezeigt.
   - Die Quelle ist durchsichtig, ohne Sprunglink, mit `noindex`.
   - Der Test erscheint in der Quelle und geht nach der Anzeigedauer.
   - Nach dem Neuladen steht nur noch das Datum des Links.
   - Ein neuer Link kommt mit Bestätigung; der alte zeigt nichts mehr.
   - axe an drei Stellen: nach dem Speichern des Mindestbetrags, mit gezeigtem Link und im Dialog «Neuen Link erstellen?».
2. **Bezahlte Auslöser (F-74 Punkt 2):**
   - Szene: eine Seite (Typ «Streamer») mit Stufe zu CHF 5, einem einzeln verkauften Beitrag und eingerichteter Auszahlung. Einzelkauf ist an, der Mindestbetrag liegt bei CHF 5. Ein angemeldeter Fan bezahlt mit Karte beim Stripe-Ersatz.
   - **Trinkgeld CHF 3:** kein Alert.
   - **Trinkgeld CHF 7.50 mit Nachricht:** Die Quelle zeigt «CHF 7.50 Trinkgeld» und «Grüsse aus Bern!», ohne die Adresse des Fans. axe auf der Quelle.
   - **Mitglied werden:** «Neues Mitglied» mit der Stufe «Mitglied».
   - **Beitrag kaufen:** «Neuer Kauf», «Einzelkauf auf deiner Seite».
   - Über den Socket kamen genau drei Alerts: Trinkgeld (750 CHF-Rappen mit Nachricht), Mitglied, Kauf. Keiner nennt die Adresse.
   - **«Stream» aus:** Das nächste Trinkgeld (CHF 20) schliesst die Quelle. Sie zeigt nichts und verbindet nicht sofort neu, sondern erst nach einer Minute.

Fotos in `apps/web/e2e/report/stream-alerts.spec.ts`: Studio › Live neben der Vorlage, die Karten «Browser-Quelle» und «Design und Ton», die Quelle mit einem bezahlten Trinkgeld.

## Fehler, die beim Prüfen gefunden wurden

Im Produkt:

1. **Architekturtest in der CI (Teil 2a):** Das geprüfte Löschen alter Alerts in `packages/db/src/stream.ts` ist eine rohe SQL-Anweisung, die nicht auf der Liste des Tests stand. Die Datei steht jetzt mit Begründung auf der Liste (`f2b8281`); an der Anweisung änderte sich nichts.
2. **Alert in der Vorschau zu klein (Teil 4):** Die Bühne setzt 13.5px für ihren Leertext, und der Alert erbte diese Grösse. Die Vorlage zeigt ihn mit 16px im Titel und 13px in der kleinen Zeile. Behoben: Der Alert auf der Bühne hat jetzt die Grösse der Vorlage.
3. **Bühne breiter als die Karte bei 390 px (Teil 4):** Die Vorlage gibt der Bühne `aspect-ratio: 16/7` und `min-height: 150px`. Die Mindesthöhe wird über das Verhältnis zu einer Mindestbreite von 343px und schiebt die Bühne rechts aus der Karte. Das tut sie auch in der Vorlage. In Aera hält jetzt eine Zeile von mindestens 126px (150px mit Innenabstand) die Höhe, und die Breite folgt der Karte.
4. **Postfach verpasst eine Änderung beim Öffnen (CI, Firefox 390 px):** Die offene Postfach-Seite las beim ersten «ready» ihres Sockets nicht nach. Änderte sich eine Unterhaltung zwischen dem ersten Lesen der Seite und dem Abo, hörte das niemand: Nach dem Ablauf einer bezahlten Nachricht blieb «Frist abgelaufen, wird erstattet» stehen, bis die Seite neu geladen wurde. Gefunden von Kriterium 7 in `postfach.spec.ts` (Abschnitt 24), sichtbar erst unter der Last der CI. Behoben in `apps/web/src/components/inbox/model.ts`: Die Seite liest bei jedem «ready» nach, auch beim ersten. Das kostet beim Öffnen eine Abfrage mehr.

Im Test und in den Fotos:

1. Der Test erwartete «CHF 1.00 bis CHF 500.00»; das Produkt zeigt ganze Beträge ohne Rappen («CHF 1 bis CHF 500»), wie überall. Die Erwartung ist angepasst.
2. In den Fotos fand «Neues Mitglied» zwei Stellen in der Karte «Vorschau»: den Alert und die Statuszeile («Testalert: Neues Mitglied. …»). Die Fotos suchen jetzt den genauen Text. Weil der Alert nur 6 Sekunden steht, wird Aera vor der Vorlage fotografiert.
3. Die Foto-Szene liess sich nicht veröffentlichen, weil der veröffentlichte Beitrag fehlte. Eine Seite braucht einen; die Szene verkauft jetzt einen.
4. Der dunkle Hintergrund hinter der Quelle (nur für das Foto) kam weder über einen zusätzlichen Stil noch über einen Stil am Element `html` im Bild an; das Bild blieb weiss. Jetzt wird die Quelle durchsichtig fotografiert und auf den Hintergrund gelegt.
5. In Firefox las der Test den Socket-Frame mit «Grüsse aus Bern!» als «GrÃ¼sse aus Bern!», obwohl die Quelle den Text richtig zeigte. Playwright reicht in Firefox einen Text-Frame als seine UTF-8-Bytes weiter, ein Zeichen je Byte; Chromium und WebKit reichen den Text. Der Test dekodiert so einen Frame jetzt als UTF-8 (`textOf` in `stream-alerts.spec.ts`).

## Tests

Lokal am 13.12.2026, gegen Postgres und Redis ausserhalb von Docker. Docker ist aus; darum fehlen S3, ClamAV und Mailpit, und die Tests, die sie brauchen, sind lokal rot. In der CI laufen sie.

| Bereich | Testfälle zu diesem Abschnitt | Ergebnis |
| --- | --- | --- |
| domain `stream` | 25 | 543 von 543 bestanden |
| config | 1 | 48 von 48 bestanden |
| db `stream.test.ts` (Grenzen, Bild und Ton, Link, Idempotenz, falsche Art, fremde Seite, Unveränderlichkeit, Nachholung, Anzeige, Aufräumen) | 25 | 543 von 543 bestanden |
| access `stream.test.ts` | 5 | 90 von 90 bestanden |
| payments (Kanal) | 4 | 124 bestanden, 2 übersprungen |
| Worker `stream-alerts` (Trinkgeld, ohne Link, unter Minimum, fremde Währung an der Grenze, Einzelkauf, keine Nachricht, Meldung scheitert, Fehler beim Alert, erste Mitgliedschaftszahlung, Verlängerung) | 10 | 224 bestanden, **5 fehlgeschlagen** (die bekannten ohne ClamAV und S3) |
| cron `cli.test.ts` | 1 | lokal bricht die Datei ohne S3 ab; der Job lief mit einer gleichwertigen Prüfung (2 Alerts, 1 gelöscht). In der CI bestanden (13 Tests) |
| API `stream-alerts`, `stream-follow`, `stream-alert-events`, Mandantenmatrix | 19 + 17 + 3, 9 Einträge | 929 bestanden, **2 fehlgeschlagen** (Matrix für Mediendateien, S3; schon vorher so), `library` und `media` brechen ohne S3 ab. Abdeckung der neuen API-Dateien 97.5 % der Anweisungen, 94.3 % der Verzweigungen |
| API Architekturtest | – | 7 von 7 bestanden |
| Web-Unit-Tests `stream/model.test.ts` | 18 | web 362 von 362 bestanden; i18n bestanden |

- **Browser-Test `stream-alerts.spec.ts`** (Chromium, 390 und 1440 px): **4 von 4 bestanden** (2 Fälle × 2 Breiten), im ersten Lauf und nach den Korrekturen an der Vorschau. Zusammen mit `studio.spec.ts`: **12 von 12 bestanden**.
- **Fotos** (`report/stream-alerts`): **2 von 2 bestanden**, mit axe ohne blockierende Befunde.
- **axe** ohne blockierende Befunde, bei 390 und 1440 px: auf Studio › Live nach dem Speichern des Mindestbetrags, mit gezeigtem Link, im Dialog «Neuen Link erstellen?» und mit der Karte «Design und Ton»; auf der Quelle mit einem Alert (Browser-Test und Fotos).
- Typen und ESLint in web, api, worker, db, domain, access und payments fehlerfrei.
- **Firefox und WebKit** laufen nur in der CI.

## Ansichten im Browser (390 und 1440 px)

Die Bilder liegen in `docs/berichte/bilder/25-stream-alerts/`. Neu erzeugen mit `pnpm --filter @aera/web report:photos stream-alerts`.

| Ansicht | Bilder |
| --- | --- |
| Studio › Live mit Testalert, neben der Vorlage | `live-1440-vorlage-aera.jpg`, `live-390-vorlage-aera.jpg` |
| Karte «Browser-Quelle» mit frischem, verdecktem Link | `link-1440-aera.jpg`, `link-390-aera.jpg` |
| Karte «Design und Ton» | `design-1440-aera.jpg`, `design-390-aera.jpg` |
| Browser-Quelle mit einem bezahlten Trinkgeld | `quelle-1440-aera.jpg`, `quelle-390-aera.jpg` |

Was beim Vergleich auffällt:

- **Karten «Alerts», «Vorschau», «Kommt später»:** Aufbau, Schalter, Felder, Bühne und Statuszeile wie in der Vorlage. «Nachricht zeigen» steht als vierte Zeile in «Alerts» (F-58).
- **Alert:** Pille mit den vier Balken in der Akzentfarbe, Titel und kleiner Zeile, in der Grösse der Vorlage. Die Vorlage zeigt «Lea Brunner ist jetzt Mitglied» mit Namen aus ihren Beispieldaten; Aera zeigt «Neues Mitglied» mit der Stufe (F-46).
- **Bühne bei 390 px:** In der Vorlage ragt die Bühne rechts aus der Karte, in Aera nicht mehr (siehe Fehler 3).
- **«Browser-Quelle» und «Design und Ton»:** keine Vorlage (F-74). Sie folgen den Bauteilen der Vorlage: Zeilen `.setting`, Schaltflächen mit Verb, Farbfelder und Auswahl wie bei «Anzeigedauer».
- **Quelle:** Für das Foto liegt ein dunkler Verlauf als Ersatz für den Stream dahinter. Die Seite selbst ist durchsichtig; das prüft der Browser-Test.

## Entscheidungen in diesem Abschnitt

Keine davon greift einer offenen Frage vor; jede lässt sich ändern.

- **F-74 gebaut wie vorgeschlagen.**
- **«Stream» aus heisst: keine Alerts in der Quelle.** Der Worker legt den Alert trotzdem an, wenn ein Link besteht; er verfällt nach 24 Stunden. Wird «Stream» innert 120 s (Nachholzeit) wieder eingeschaltet und verbindet die Quelle in dieser Zeit neu, zeigt sie einen solchen Alert noch.
- **Quelle mit `GET` und Token im Header** statt `POST` mit Rumpf (Abweichung vom Plan): Für unsichere Methoden verlangt die API eine Plattform-Origin und bei Sitzung ein CSRF-Token; eine Browser-Quelle hat keine Sitzung. Das Token steht so weiterhin in keiner Adresse und in keinem Log.
- **Rückblick von 10 s beim Lesen:** Er fängt Alerts auf, deren Transaktion später sichtbar wird als ein jüngerer. Schon gesendete werden nicht doppelt geschickt.
- **Sprache der Quelle:** Sie folgt wie jede Seite dem Browser (Cookie, sonst `Accept-Language`). In OBS ist das die Sprache des Systems.
- **Neue Texte ohne Vorlage** (F-74): «Browser-Quelle», «Design und Ton», Dialog «Neuen Link erstellen?», Hinweise für «Stream» aus und gesperrte Seite; alle englischen Texte (F-27).

## Abweichungen

Von der Vorlage:

- **Wegen F-46 nennt der Alert keinen Namen:**
  - «Mit Name, Betrag und Nachricht.» heisst «Mit Betrag und Nachricht.».
  - Die Titel lauten «Neues Mitglied», «CHF 5 Trinkgeld» und «Neuer Kauf».
- Die kleine Zeile im Alert hat die Schriftfarbe statt Grau. Mit eigenen Farben wäre Grau nicht sicher lesbar.
- Der Leertext auf der Bühne ist etwas heller (`#a6a2b6` statt `#8b879c`), damit er den Kontrast erreicht.
- Die Bühne ragt bei 390 px nicht aus der Karte (siehe Fehler 3).
- Zusätzliche Karten «Browser-Quelle» sowie «Design und Ton» und der Schalter «Nachricht zeigen».

Vom Plan:

- Token erzeugen und prüfen geschieht nicht in `domain`, sondern mit den bestehenden Helfern der API (`auth/tokens.ts`). Gesucht wird über den eindeutigen Hash.
- Die Quelle fragt mit `GET` statt `POST` (siehe oben).

## Was nicht gebaut ist, und warum

- **Prüfung im Stripe-Testmodus:** Es gibt keinen Schlüssel, und `api.stripe.com` sowie `js.stripe.com` sind in dieser Umgebung gesperrt (F-26).
- **Namen im Alert:** F-46 ist offen.
- **Verknüpfte Kanäle und eigene Streams:** Stufe 2. Die Karte «Kommt später» bleibt wie in der Vorlage.

## Was offen bleibt

- Antworten auf F-74, F-46 und F-58; F-26 (Stripe-Testmodus).
- Upload von Bild und Ton im Browser, Bild statt Balken und Ton in der Quelle, sobald Docker wieder läuft. API und Datenbank prüfen Zweck, Grenzen und Zugriff schon jetzt.
- Docker auf diesem Rechner ist aus; bis zum Neustart laufen die Tests ohne S3, ClamAV und Mailpit.

## CI

- Lauf 49089110233 auf `d0c343d` (Teil 1 und 2a): **rot**. Der Architekturtest fand eine rohe SQL-Anweisung (siehe Fehler 1). Korrektur in `f2b8281`.
- Lauf 49090191512 auf `f2b8281`: **erfolgreich**. «Lint, types, tests» und die E2E in Chromium, Firefox und WebKit sind grün; `apps/cron/test/cli.test.ts` lief mit S3 (13 Tests).
- Lauf 49092970637 auf `2281974` (Teil 2b): **erfolgreich**. «Lint, types, tests» und die E2E in Chromium, Firefox und WebKit sind grün.
- Lauf 49095244729 auf `7a817ba` (Teil 3 und 4): **rot**. In «Lint, types, tests» schlug ein Test aus Abschnitt 20a fehl, die Browser-Tests liefen deshalb nicht. Der Test `apps/api/test/my-memberships.test.ts` las die Uhr zweimal, für den Versand und für die Anfrage. Lag die zweite Lesung eine Millisekunde später, war der Versand früher als die Anfrage, und die Datenbank lehnte das zu Recht ab (`page_closures_send_at`). Mit den Stream-Alerts hat das nichts zu tun. Der Test liest die Uhr jetzt einmal; der nächste Lauf wird nachgetragen.
- Lauf 49096042796 auf `7009126` (Teil 3 und 4 mit der Korrektur aus `ab1b594`): **rot**, nur in Firefox. «Lint, types, tests» und die E2E in Chromium und WebKit sind grün. In Firefox schlugen zwei Tests fehl, beide auch in der Wiederholung: Fehler 4 im Produkt und Punkt 5 im Test (oben). Ein dritter Test war unbeständig: `mein-bereich.spec.ts` «moves, hides and adds sections», im ersten Versuch rot und in der Wiederholung grün, wie schon in Lauf 49092970637; noch nicht untersucht.
  - Lokal nach den Korrekturen (Chromium, 390 und 1440 px): `stream-alerts.spec.ts` und `postfach.spec.ts` 12 von 14, rot nur die zwei Anhang-Tests, die S3 brauchen; Web-Unit-Tests 362 von 362.
- Lauf 49099792365 auf `2f2ff8b` (mit beiden Korrekturen): **erfolgreich**. «Lint, types, tests» und die E2E in Chromium, Firefox und WebKit sind grün. Ob ein Test erst in der Wiederholung bestand, steht nur im Playwright-Bericht; Protokolle und Berichte lassen sich aus dieser Umgebung nicht laden. Die Unbeständigkeit von `mein-bereich.spec.ts` in Firefox bleibt deshalb offen.
