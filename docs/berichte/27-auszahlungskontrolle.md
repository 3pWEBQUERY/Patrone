# Baubericht Abschnitt 27: Admin – Zahlungen, Auszahlungssperren, Kennzahlen

**Datum:** 13.12.2026
**Stand:** fertig. Gebaut und lokal geprüft, gegen den lokalen Stripe-Ersatz. Die **Prüfung im Stripe-Testmodus ist nicht gelaufen**: Es gibt keinen Testschlüssel, und das Netz dieser Umgebung lässt `api.stripe.com` und `js.stripe.com` nicht durch (F-26). CI: siehe unten.

Gebaut gegen PRD A-1 (Sichtung vor der ersten Auszahlung), A-4 (Auszahlung anhalten), A-6 (Übersicht über Rückbuchungen, Erstattungen und Betrugsverdacht) und A-8 (Plattform-Kennzahlen). Ein eigenes Abnahmekriterium hat der Abschnitt nicht.

Für den Admin-Bereich gibt es keine Vorlage. Was PRD und Vorlagen offenlassen, steht in der neuen Frage **F-75**: Sichtung, Anhalten, Sperre hält Überweisungen an, Zahlungsübersicht, Kennzahlen und die Adresse des Supports (Punkt 7). F-75 ist wie vorgeschlagen gebaut und offen. **F-53 Punkt 3** bleibt offen.

| Teil | Commit | Inhalt |
| --- | --- | --- |
| Plan | `7009126` | Frage F-75, Plan im BAUPLAN |
| 1 | `b0acfe6` | Regeln, Migration, db-Modul `payoutControl`, Kennzahlen aus dem Kontobuch |
| 2a | `3edc59c` | Worker (Prüfung vor jeder Überweisung, Frühwarnungen von Radar), Anbieter |
| CI | `119223a` | Ergebnis der CI für Teil 1 und 2a |
| 2b | `6f1dd91` | E-Mail `payout_notice`, Admin- und Studio-API, Mandantenmatrix |
| CI | `d05a4a2` | Ergebnis der CI für Teil 2b |
| 3 | `428f419` | Web: Sichtung, Zahlungen mit Reitern, Kennzahlen, Support, Hinweis im Studio |
| Korrektur | `f91297e`, `17796f0` | zwei Datenbanktests, die vom heutigen Datum abhingen (siehe «Fehler»); Ergebnis der CI für Teil 3 |
| 4 | dieser Commit | Browser-Tests, Fotos, axe, Bericht; Korrekturen aus den Fotos |

## Kurz

- **Keine Überweisung ohne Sichtung, gegen ein Anhalten oder eine Sperre.** Ob eine Überweisung hinausgehen darf, entscheidet eine Regel in `domain` (`transfersMayGo`). Sie gilt an zwei Stellen:
  - `db.payments.dueTransfers` liefert nur Überweisungen gesichteter Seiten ohne offenes Anhalten und ohne Sperre der Seite oder des Kontos der Person, der die Seite gehört.
  - `sendTransfer` im Worker fragt unmittelbar vor dem Aufruf bei Stripe noch einmal. Wartet die Überweisung, bleibt sie `scheduled`, ihr Betrag bleibt offen, und es wird nichts gebucht.
- **Anhalten und Sichten ändern nie eine Buchung.** Das Geld bleibt als Anteil des Creators bei Aera; Erstattungen und Rückbuchungen ziehen es wie bisher ab.
- **Sichtung (A-1):** Die Warteschlange zeigt die Karte «Vor der ersten Auszahlung», nach Frist geordnet. Die Prüfansicht zeigt Seite, Beiträge und Produkte durch die eine Zugriffsprüfung, dazu Zahlungen, Auszahlungskonto und Stand. Moderation und Admins geben frei.
- **Anhalten (A-4):** Nur Admins halten an und geben frei, je mit Begründung. Die Person, der die Seite gehört, bekommt eine E-Mail und liest die Begründung in Studio › Einnahmen. Lautet das Auszahlungskonto auf die erziehungsberechtigte Person, bekommt auch sie die E-Mail.
- **Übersicht (A-6):** «Zahlungen» hat Reiter im Pfad: «Zahlung finden», «Rückbuchungen», «Erstattungen», «Betrugsverdacht» und «Angehalten», über alle Seiten.
- **Kennzahlen (A-8):** Zahlungsvolumen, Plattformerlös, aktive Creator und veröffentlichte Seiten, direkt aus `ledger_entries`, für 7 Tage, 30 Tage oder 12 Monate, je mit dem Zeitraum davor.
- **Protokoll:** Jeder Entscheid steht in derselben Transaktion im Protokoll. Übersicht und Kennzahlen lesen über alle Seiten nur über `db.withPlatformAccess`, ebenfalls mit Protokoll.

## Was gebaut ist

Die Einzelheiten je Teil stehen im BAUPLAN unter Abschnitt 27. Hier das Wichtigste.

### Regeln und Datenmodell (Teil 1)

- `domain/payments/control.ts`:
  - Gründe, warum eine Überweisung wartet: `review`, `hold`, `locked`.
  - Zeiträume der Kennzahlen in Zürcher Zeit, mit dem Zeitraum davor.
  - Rechnung der Kennzahlen aus Buchungszeilen (Volumen, Erstattet, Zurückgebucht, Plattformerlös netto), mit zwei Eigenschaftstests gegen eine einfache Summe der Buchungsregeln.
- Migration `20261213140000_auszahlungskontrolle` mit dem Fehlercode `AE029`:
  - `payout_reviews`: je Seite höchstens eine Freigabe, nur durch Personal, unveränderlich.
  - `payout_holds`: Anhalten mit Begründung, nur durch Admins. Freigeben setzt Zeit, Begründung und Person genau einmal. Höchstens ein offenes Anhalten je Seite, nie gelöscht.
  - `fraud_warnings`: Frühwarnungen von Stripe, je Warnung eine Zeile. Nur «noch abwendbar» darf sich ändern.
  - Seiten mit einer schon gesendeten Überweisung gelten als gesichtet.
- db-Modul `payoutControl`: Warteschlange mit Frist, Entscheide mit Protokolleintrag in derselben Transaktion, Wartegründe, zurückgehaltene Beträge, Empfänger der E-Mail. Übersicht über alle Seiten und Kennzahlen aus dem Kontobuch.

### Worker, E-Mail und API (Teil 2)

- **Worker:**
  - `sendTransfer` prüft vor jedem Aufruf bei Stripe.
  - `v1.radar.early_fraud_warning.created` und `.updated` werden der Zahlung zugeordnet und gespeichert. Auf eine Warnung hin wird nichts gebucht, erstattet oder angehalten.
- **E-Mail `payout_notice`** (de-CH und en) beim Anhalten und Freigeben, mit der Begründung und, beim Freigeben, ob eine Sperre die Überweisungen weiter warten lässt. Die API schickt sie nach dem Entscheid.
- **Konfiguration `SUPPORT_EMAIL`** (F-75 Punkt 7): leer heisst keine Adresse. Auf Railway ist nichts gesetzt.
- **Admin-API** (`routes/admin-payouts.ts`):
  - Moderation und Admins: Warteschlange, Prüfansicht, Freigeben.
  - Nur Admins: Anhalten und Freigeben, Übersicht, Kennzahlen, Stand je Seite in der Support-Ansicht.
  - In Teil 3 neu: `GET /v1/admin/payouts/:creatorId` (nur Admins, nicht als Blick protokolliert, wie `/v1/admin/targets`). Die Support-Ansicht lädt damit nach einem Entscheid den Stand neu.
- **Studio:** `GET /v1/creators/:id/payouts` sagt in `control`, ob und warum Überweisungen warten.
- Mandantenmatrix um die neuen Routen ergänzt.

### Web (Teil 3)

- Warteschlange mit der Karte «Vor der ersten Auszahlung» und der Prüfansicht `/admin?auszahlung=<id>`.
- «Zahlungen» mit fünf Reitern im Pfad, je mit Leerzustand und «Mehr laden». Eine Zeile führt über die Belegnummer zur Zahlung, eine angehaltene Seite zur Prüfansicht.
- Neuer Bereich «Kennzahlen» (nur Admins) mit Zeitraum, Stand der Abfrage, vier Kennzahlen mit «Davor», Tabelle «Je Währung» und Hinweis auf umgerechnete und fehlende Währungen.
- Support: Stand der Auszahlung je Seite mit «Auszahlung anhalten» bzw. «Auszahlung freigeben».
- Studio › Einnahmen: Hinweis, warum Überweisungen warten (angehalten mit Begründung und Support-Adresse, gesperrt, oder die kurze Sichtung vor der ersten Auszahlung).
- Der Admin-Bereich hat jetzt 7 Bereiche (Warteschlange, Support, Zahlungen, Kennzahlen, Schalter, System, Protokoll); die Moderation sieht weiter nur die Warteschlange.

### Browser-Tests (Teil 4)

In `apps/web/e2e/auszahlungskontrolle.spec.ts`, gegen den Stripe-Ersatz, bei 390 und 1440 px. Jede Szene ist eine veröffentlichte Seite ohne Stufe, die einen Beitrag einzeln für CHF 3 verkauft, mit eingerichteter Auszahlung beim Stripe-Ersatz. Ein Fan kauft den Beitrag einmal; diese erste Zahlung öffnet die Sichtung.

1. **Sichtung vor der ersten Auszahlung (A-1):**
   - Studio › Einnahmen sagt: «Vor der ersten Auszahlung schauen wir uns deine Seite kurz an.»
   - Eine Person der Moderation öffnet die Seite aus der Karte «Vor der ersten Auszahlung». Die Prüfansicht zeigt «1 Zahlung», «CHF 3.00», «Sichtung offen», «Noch nicht gesichtet» und keinen Knopf «Auszahlung anhalten» (das dürfen nur Admins).
   - «Inhalt prüfen: …» zeigt auch den gesperrten Teil des Beitrags, durch die eine Zugriffsprüfung.
   - Freigeben mit Bestätigung, Meldung «Seite freigegeben. Die Überweisungen gehen beim nächsten Lauf hinaus.», zurück zur Warteschlange.
   - Danach ist die Prüfansicht geschlossen («Hier ist nichts mehr zu entscheiden. …»), und der Hinweis im Studio ist weg.
2. **Anhalten mit Begründung (A-4):**
   - Ein Admin hält in der Support-Ansicht an. Die Seite zeigt «Angehalten», die Begründung, «Gesichtet am …» (Anhalten schliesst die Sichtung ab) und «Auszahlung freigeben».
   - Die E-Mail an die Person, der die Seite gehört, enthält die Begründung (über Mailpit gelesen).
   - Studio › Einnahmen zeigt «Deine Auszahlungen sind angehalten», die Begründung, die Support-Adresse als `mailto:`-Link und den Satz «Was schon auf deinem Stripe-Konto liegt, zahlt Stripe weiter aus.»
   - Der Reiter «Angehalten» (`/admin/zahlungen/angehalten`) zeigt die Seite mit der Begründung.
   - Freigeben mit Begründung: «Gehen hinaus», E-Mail «sind wieder freigegeben» mit der Begründung, der Hinweis im Studio ist weg.
3. **Übersicht und Kennzahlen (A-6, A-8):**
   - Ein Teil der Zahlung (CHF 1) wird im Dashboard des Stripe-Ersatzes erstattet, danach ficht die Bank des Fans die Zahlung an (Grund «fraudulent»).
   - In «Rückbuchungen», «Erstattungen» (mit «CHF 1.00») und «Betrugsverdacht» steht die Zahlung, der Reiter ist im Pfad und als aktuell markiert.
   - «Zahlung ansehen: …» führt zu `/admin/zahlungen?nummer=<Belegnummer>`, die Nummer ist eingefüllt. Mit dem Grund der Einsicht zeigt «Zahlung ansehen» die Zahlung mit dem Beitrag.
   - «Kennzahlen» zeigt den Stand der Abfrage, das Zahlungsvolumen und die Zeile CHF in «Je Währung». «7 Tage» wechselt das Zeitfenster.
- axe ohne blockierende Befunde an jeder dieser Stellen: Prüfansicht, Support-Ansicht nach dem Anhalten, Studio › Einnahmen mit dem Hinweis, Reiter «Angehalten», «Rückbuchungen», «Erstattungen», «Betrugsverdacht» und «Kennzahlen».

Was die Browser-Tests nicht zeigen:

- **Die Überweisung nach dem Freigeben.** Der Test endet beim Freigeben. Dass die wartende Überweisung danach hinausgeht und vorher nicht, zeigen der Worker-Test aus Teil 2a (keine Sichtung, Anhalten, Seite gesperrt, Konto gesperrt, danach Freigabe) und die Datenbanktests aus Teil 1.
- **Frühwarnungen von Radar.** Der Stripe-Ersatz der Browser-Tests (`apps/api/test/e2e-stripe.ts`) kann keine erzeugen. Der Reiter «Betrugsverdacht» ist im Browser deshalb nur mit einer Rückbuchung «fraudulent» belegt. Frühwarnungen prüfen die Tests des Anbieters (Stripe gegen den lokalen Ersatz-Server), des Workers und der API.

Fotos in `apps/web/e2e/report/auszahlungskontrolle.spec.ts`.

## Fehler, die beim Prüfen gefunden wurden

Im Produkt:

1. **Navigation am Handy mit 7 Bereichen:** Bei 390 px brach «Warteschlange» als «Warte-schlang-e» um. Innenabstand und Schrift des Docks sind am Handy kleiner. Jetzt steht «Warte-schlange»; «Kennzah-len» bricht weiter mit Trennstrich.
2. **«Zahlung ansehen» in den Listen bei 390 px:** Der Link brach Buchstabe für Buchstabe um, weil die Tabelle `overflow-wrap: anywhere` setzt. Der Link bricht jetzt nur zwischen Wörtern (`a.rowLink`).
3. **Stand bei Rückbuchungen bei 390 px:** Stripes eigener Stand (z. B. `needs_response`) drückte die Spalten zusammen. Unter 900 px steht nur noch die Plakette; darüber steht Stripes Wort darunter.
4. **Spalte «Zurückgehalten» im Reiter «Angehalten» bei 390 px abgeschnitten:** Die Plakette «Angehalten seit {Datum}» war zu breit. Jetzt steht die Plakette «Angehalten» und darunter «Seit {Datum}».
5. **Name passte nicht zur sichtbaren Beschriftung (WCAG 2.5.3, axe `label-content-name-mismatch`):** Der Knopf hiess «{Titel} prüfen», der Link «Zahlung von {Seite} ansehen», sichtbar stand aber «Inhalt prüfen» und «Zahlung ansehen». Die Namen beginnen jetzt mit dem sichtbaren Text: «Inhalt prüfen: {Titel}», «Zahlung ansehen: {Seite}».
6. **Leere Warteschlange:** Die Karte «Vor der ersten Auszahlung» zeigte nur «Leer». Jetzt steht «Keine Seite wartet auf die Sichtung.» Der erste Versuch änderte dafür den gemeinsamen Text «Leer», den auch leere Felder der Prüfansicht nutzen; das zeigte das Foto der Sichtung. Beide Texte sind jetzt getrennt (`empty`, `emptyQueue`).

In den Tests:

1. **Zwei Datenbanktests hingen vom heutigen Datum ab (CI auf `d05a4a2`, rot):** `packages/db/test/deletion.test.ts` (Abschnitt 18) rechnet mit einer festen Testzeit, dem 12.12.2026 um 12:00 UTC, und legt Sitzungen an, die einen Tag danach ablaufen. Den Start der Sitzung (`created_at`) setzte die Datenbank auf die echte Uhr. Seit dem 13.12.2026 um 12:00 UTC lag der Ablauf damit vor dem Start, und die Regel `sessions_expiry_after_start` lehnte die Zeile ab. `sign-in-records.test.ts` (Abschnitt 3) hatte dieselbe Lücke und wäre ab dem 23.12.2026 rot geworden. Beide setzen den Start jetzt auf die Testzeit. Gegenprobe: Die alte Fassung von `deletion.test.ts` ist auch lokal rot (2 Fehlschläge), die neue grün. Die übrigen Regeln, die eine Zeit mit `created_at` vergleichen, habe ich in den Tests nachgesehen: Dort setzen die Tests oder der Code den Start selbst. Am Produkt ändert sich nichts.
2. axe meldete bei 390 px zeitweise `document-title`: Next 16 streamt die Metadaten, und nach dem Wechsel des Reiters fehlt `<title>` kurz. Die Tests warten vor axe auf den Titel «Admin – Aera».
3. Die Zeile im Reiter «Angehalten» wurde nicht gefunden, weil der innere Locator an der Region hing. Er hängt jetzt an der Seite.
4. Der Test fand die Zahlung über den Link nicht, weil jede Einsicht einen Grund braucht (Protokoll). Das ist so gebaut; der Test füllt den Grund aus.
5. Der Klick auf «7 Tage» blieb hängen, weil das Radio den Klick abfing. Der Test nutzt `check()`.

## Tests

Lokal am 13.12.2026, gegen Postgres und Redis ausserhalb von Docker. Docker ist aus; darum fehlen S3, ClamAV und Mailpit, und die Tests, die sie brauchen, sind lokal rot. Für die Browser-Tests startet ein Skript Mailpit ohne Docker. In der CI laufen alle.

| Bereich | Testfälle zu diesem Abschnitt | Ergebnis |
| --- | --- | --- |
| domain `payments/control` | 17 | in Teil 1 bestanden |
| db `payout-control`, `payout-review-backfill`, `deletion`, `sign-in-records` | 20 + 1 neu, 2 korrigiert | db 564 von 564 bestanden (28 Dateien), nach der Korrektur |
| Worker (Anhalten, Frühwarnungen) | 5 | in Teil 2a bestanden; Suite rot nur mit den bekannten 5 ohne ClamAV und Mailpit |
| Anbieter `payments` | 6 | in Teil 2a bestanden (130) |
| E-Mail `payout_notice` | 6 | in Teil 2b bestanden; Suite rot nur mit den bekannten 3 ohne Mailpit |
| API `admin-payouts`, Mandantenmatrix | 8, Matrix 17 + 1 Einträge | API 956 bestanden, **2 fehlgeschlagen** (Medien-Dateien in der Mandantenmatrix, ohne S3; schon vorher so), `library` und `media` brechen ohne S3 ab. Lauf nach dem roten CI-Lauf, um weitere vom Datum abhängige Tests zu finden: keine |
| API Architekturtest | – | 7 von 7 bestanden |
| web Unit-Tests | neue Tests für Pfade, Reiter, Belegnummer, Entscheide je Rolle, Übersichten, Wartegrund | 374 von 374 bestanden (30 Dateien) |
| i18n | – | 11 von 11 bestanden |

- **Browser-Test `auszahlungskontrolle.spec.ts`** (Chromium, 390 und 1440 px): **6 von 6 bestanden** (3 Fälle × 2 Breiten), nach allen Korrekturen.
- **Nachbarn nach den Änderungen an CSS und Texten:** `moderation.spec.ts`, `auszahlung.spec.ts` und `erstattungen.spec.ts` bei 1440 px **10 von 10**; `moderation.spec.ts` und `erstattungen.spec.ts` bei 390 px **7 von 7**.
- **Fotos** (`report/auszahlungskontrolle`): **2 von 2 bestanden**, mehrfach.
- **axe** ohne blockierende Befunde an allen Stellen, die oben unter «Browser-Tests» stehen.
- Typen (`tsc --noEmit` in web) und ESLint (Admin-Bauteile, Specs) fehlerfrei.
- **Firefox und WebKit** laufen nur in der CI.

## Ansichten im Browser (390 und 1440 px)

Die Bilder liegen in `docs/berichte/bilder/27-auszahlungskontrolle/`. Neu erzeugen mit `pnpm --filter @aera/web report:photos auszahlungskontrolle`. Für den Admin-Bereich gibt es keine Vorlage; er folgt den Bauteilen der Vorlagen (Karten, Tabellen, Plaketten, Dialoge, Schaltflächen mit Verb).

| Ansicht | Bilder |
| --- | --- |
| Studio › Einnahmen mit dem Hinweis zur Sichtung | `studio-sichtung-1440-aera.jpg`, `studio-sichtung-390-aera.jpg` |
| Warteschlange mit «Vor der ersten Auszahlung» (Fensterausschnitt) | `warteschlange-1440-aera.jpg`, `warteschlange-390-aera.jpg` |
| Prüfansicht mit geöffnetem Beitrag | `sichtung-1440-aera.jpg`, `sichtung-390-aera.jpg` |
| Dialog «Seite freigeben?» | `sichtung-freigeben-1440-aera.jpg`, `sichtung-freigeben-390-aera.jpg` |
| Dialog «Auszahlung anhalten» in der Support-Ansicht | `anhalten-1440-aera.jpg`, `anhalten-390-aera.jpg` |
| Support-Ansicht mit angehaltener Auszahlung | `support-angehalten-1440-aera.jpg`, `support-angehalten-390-aera.jpg` |
| Studio › Einnahmen mit angehaltener Auszahlung | `studio-angehalten-1440-aera.jpg`, `studio-angehalten-390-aera.jpg` |
| Zahlungen › Rückbuchungen (Fensterausschnitt) | `zahlungen-rueckbuchungen-1440-aera.jpg`, `zahlungen-rueckbuchungen-390-aera.jpg` |
| Zahlungen › Erstattungen (Fensterausschnitt) | `zahlungen-erstattungen-1440-aera.jpg`, `zahlungen-erstattungen-390-aera.jpg` |
| Zahlungen › Betrugsverdacht (Fensterausschnitt) | `zahlungen-betrugsverdacht-1440-aera.jpg`, `zahlungen-betrugsverdacht-390-aera.jpg` |
| Zahlungen › Angehalten (Fensterausschnitt) | `zahlungen-angehalten-1440-aera.jpg`, `zahlungen-angehalten-390-aera.jpg` |
| Kennzahlen | `kennzahlen-1440-aera.jpg`, `kennzahlen-390-aera.jpg` |

Was beim Vergleich auffällt:

- **Fensterausschnitte:** In der lokalen Datenbank liegen aus vielen Testläufen über 200 Seiten in «Vor der ersten Auszahlung» und viele Rückbuchungen. Ganze Seiten wären bis 24'000 px hoch. Die Listen sind deshalb als sichtbares Fenster fotografiert, mit der Navigation.
- **Plattformerlös negativ in «Kennzahlen»:** Das Foto bei 1440 px zeigt für den 14.11. bis 13.12.2026 einen Plattformerlös von CHF −183.56 («Stand 13:12», aufgenommen um 12:12:06 UTC). Das stimmt auf den Rappen mit dem Kontobuch der lokalen Datenbank überein. Die Testläufe haben viele Rückbuchungen erzeugt, und ihre Kosten trägt die Plattform (F-67). Die Zeilen des Kontos `platform_fee` in CHF, gebucht vom 14.11.2026 (Zürcher Zeit) bis zur Aufnahme, von Hand mit `psql` summiert:

  | Buchungsart | Anzahl | Summe (Rappen) |
  | --- | --- | --- |
  | Zahlung | 368 | −9124 |
  | Erstattung | 74 | +2940 |
  | Rückbuchung | 32 | +24864 |
  | Rücknahme einer Rückbuchung | 6 | −324 |

  Zusammen +18356 Rappen auf dem Habenkonto, also ein Erlös von CHF −183.56. Ein Fehler in der Rechnung ist es nicht. Ein negativer Betrag erscheint als «CHF-183.56»; so schreibt `Intl` Franken für de-CH.
- **Navigation am Handy:** 7 Bereiche in einer Zeile; «Kennzah-len» bricht mit Trennstrich (Fehler 1).
- **Tabelle «Je Währung» bei 390 px:** Sie lässt sich im Rahmen seitlich schieben, wie die anderen breiten Tabellen im Admin-Bereich.
- **Dialoge:** Der Name der Seite steht eng unter dem Text. Das ist eine Kleinigkeit und nicht geändert.

## Entscheidungen in diesem Abschnitt

Keine davon greift einer offenen Frage vor; jede lässt sich ändern.

- **F-75 gebaut wie vorgeschlagen**, mit Punkt 7 (Adresse des Supports aus `SUPPORT_EMAIL`, leer heisst keine).
- Sichten dürfen Moderation und Admins; Anhalten, Freigeben, Übersicht und Kennzahlen nur Admins.
- Anhalten schliesst eine offene Sichtung ab.
- Seiten, die schon eine Überweisung bekommen haben, gelten als gesichtet.

## Offen

- **Eine Überweisung, die im Augenblick des Anhaltens schon bei Stripe angefragt ist, geht noch hinaus.** `sendTransfer` prüft unmittelbar vor dem Aufruf; was danach angehalten wird, wirkt erst auf die nächste Überweisung. Was schon auf dem Stripe-Konto des Creators liegt, zahlt Stripe weiter aus; das sagt auch der Hinweis im Studio.
- **E-Mail nach dem Anhalten:** Die API legt die E-Mail nach dem gespeicherten Entscheid in die Warteschlange des Workers; der Worker versendet sie. Schlägt schon das Einreihen fehl (Redis nicht erreichbar), antwortet die API mit einem Fehler, das Anhalten bleibt aber gespeichert und protokolliert, und die E-Mail geht nicht hinaus. Dasselbe gilt beim Freigeben.
- **Frühwarnungen im Browser:** nicht geprüft, weil der Stripe-Ersatz der Browser-Tests keine erzeugen kann (siehe oben).
- **Prüfung im Stripe-Testmodus:** nicht gelaufen (F-26).
- **Offene Fragen:** F-75 (gebaut wie vorgeschlagen), F-53 Punkt 3.
- **`SUPPORT_EMAIL`** ist auf Railway nicht gesetzt; ohne Adresse zeigt das Studio keinen Link.
- **Unbeständig in Firefox:** `mein-bereich.spec.ts` «moves, hides and adds sections» (aus Abschnitt 25 bekannt), noch nicht untersucht.

## CI

- Lauf 49102515323 auf `ca002ae` (Teil 1 und 2a): **erfolgreich**. «Lint, types, tests» und die E2E in Chromium, Firefox und WebKit bei 390 und 1440 px.
- Lauf 49105421267 auf `119223a` (Teil 2b): **erfolgreich**, ebenso.
- Lauf 49107915953 auf `d05a4a2` (Teil 3): **rot**. «Lint, types, tests» schlug in `packages/db` fehl, in zwei Tests von `deletion.test.ts` (Fehler 1 in den Tests, oben). Danach brach der Lauf die API-Tests ab, und die E2E wurden übersprungen. Ob Teil 3 in der CI grün ist, zeigt deshalb erst der nächste Lauf. Lokal sind db, API und web wie oben.
- Lauf 49109287486 auf `0318022` (Teil 4, mit der Korrektur): **rot**. «Lint, types, tests» ist grün. Die E2E sind in allen drei Browsern rot, je an einem Test bei 390 px: `auszahlungskontrolle.spec.ts` (A-1). Die Hilfsfunktion `linkInCard` wartete auf die Tabelle oder einen Text, der mit «Keine» beginnt; mit mehr Zeilen in der CI traf das auch Zellen «Keine Überweisung fällig» (strict mode). Behoben in `444b97e` (Warten auf «Keine Seite …»); lokal danach Chromium bei 390 und 1440 px je 3 von 3.
- Lauf 49112445704 auf `ab73f4f` (darin `444b97e`): **grün**. «Lint, types, tests» mit API 997 von 997; Ende-zu-Ende-Tests: Chromium 198 bestanden, Firefox 187 bestanden und 10 übersprungen (dazu 1 Test erst in der Wiederholung bestanden: firefox-390, `veroeffentlichen.spec.ts` «leads through the checklist to a live page and back»), WebKit 188 bestanden und 10 übersprungen.
