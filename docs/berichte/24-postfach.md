# Baubericht Abschnitt 24: Postfach und bezahlte Nachrichten

**Datum:** 13.12.2026
**Stand:** fertig. Gebaut und lokal geprüft, gegen den lokalen Stripe-Ersatz. Die **Prüfung im Stripe-Testmodus ist nicht gelaufen**: Es gibt keinen Testschlüssel, und das Netz dieser Umgebung lässt `api.stripe.com` und `js.stripe.com` nicht durch (F-26). Der **Browser-Test für den bezahlten Anhang** braucht S3 und läuft nur in der CI. CI: siehe unten.

Gebaut gegen PRD D-1 bis D-4, Abschnitt 2 (unter 18) und Abschnitt 9 (Transfer erst nach der Lieferung), mit dem Abnahmekriterium **7**:

- **7:** Eine bezahlte Nachricht, die innert Frist keine Antwort bekommt, wird automatisch und vollständig erstattet; die Gegenbuchung steht im Kontobuch, der Fan bekommt Gutschrift und E-Mail.

Die Vorlage «Mein Bereich» zeigt das Postfach im Studio unter «Community» und die Aufgabe unter «Start». Für die Seite der Fans gibt es keine Vorlage (F-06). Wo PRD und Vorlage nichts sagen, kam die Frage **F-73** (wer schreiben darf, was eine Antwort ist, bezahlte Anhänge, Filter, Vorlagen, E-Mails, Sperren, Melden, Export). F-73 und F-11 (Preis und Frist) sind wie vorgeschlagen gebaut und beide offen; alles ist einstellbar.

| Teil | Commit | Inhalt |
| --- | --- | --- |
| Plan | `246574b` | Frage F-73, F-11 wie vorgeschlagen, Plan im BAUPLAN |
| 1 | `4dbcb0c`, `6b4b070` | Regeln, Konfiguration, Migrationen, db-Modul `inbox`; Ergebnis der CI |
| 2 | `e94b62f`, `4d2d1a7` | Zugriff, Worker, E-Mails, gewonnene Rückbuchung; Ergebnis der CI |
| 3 | `8c3afd6`, `4eb8821`, `0a957c5` | API für Fan und Studio, Echtzeit, Melden, Bibliothek, Export, Mandantenmatrix; Korrektur nach der CI; Ergebnis der CI |
| 4 | `2b87a8b`, `f8cfddd`, `8c05588` | Web: Studio › Community und Start, Seite «Nachricht schreiben», Konto › Postfach, Bibliothek, «Käufe», Admin-Prüfansicht; Korrektur nach der CI; Ergebnis der CI |
| 5 | dieser Commit | Browser-Tests mit Kriterium 7, Fotos, axe, Bericht |

## Kurz

- **Wer schreibt** (F-73, Punkt 1), je Seite einstellbar:
  - alle Fans gegen Bezahlung (Startwert),
  - Mitglieder kostenlos, alle anderen gegen Bezahlung,
  - nur Mitglieder, kostenlos.
  - Von der Seite gesperrte Fans schreiben nicht. **Unter 18 ist das Postfach geschlossen** und lässt sich weder einschalten noch einstellen.
- **Bezahlte Nachricht:** eine Bestellung wie ein Einzelkauf, aber ohne Berechtigung. Erst mit der gebuchten Zahlung entsteht die Nachricht, und ihre Frist beginnt. Preis und Frist stellt jeder Creator selbst ein; Startwerte kommen aus der Konfiguration (F-11).
- **Transfer erst nach der Antwort:** Die Antwort beantwortet in einer Transaktion alle offenen bezahlten Nachrichten der Unterhaltung und setzt ihre Transfers an.
- **Ohne Antwort:** Der Worker lässt die Nachricht nach der Frist ablaufen und erstattet sie automatisch und voll (`origin: 'automatic'`). Zurückgeholt wird nichts, weil der Creator nichts bekommen hat. Antwort und Ablauf schliessen sich in der Datenbank aus.
- **Bezahlter Anhang:** Das Team hängt an eine Antwort eine Datei, kostenlos oder mit festem Preis. Vor dem Kauf sieht der Fan Art, Grösse und Preis, nie die Datei.
- **Studio:** Postfach mit Filtern, eine Unterhaltung, Antwort mit Schnellantworten und Anhang, Einstellungen, eigene E-Mails, Vorlagen, Fan sperren. «Start» zeigt die Aufgabe «N bezahlte Nachrichten beantworten».
- **Fans:** «Nachricht schreiben» auf der Seite mit Embedded Checkout; Konto › Postfach mit allen Unterhaltungen; Anhänge in der Bibliothek; Nachrichten und Anhänge in «Käufe» mit Beleg und Gutschrift.
- **Echtzeit** über WebSocket für Fan und Team; über den Socket gehen nur Ids, gelesen wird neu über die Zugriffsprüfung.
- **E-Mails:** neue bezahlte Nachricht mit Erinnerung, kostenlose Nachricht und Antwort (gebündelt), in de-CH und en, ohne den Text der Nachricht, je Art abbestellbar.
- **Melden** einer Nachricht für Fan und Team; die Moderation sieht nur diese Nachricht mit Anhang.
- **Kriterium 7 im Browser belegt** (`apps/web/e2e/postfach.spec.ts`), gegen den Stripe-Ersatz, bei 390 und 1440 px.
- **Nicht gelaufen:** der Stripe-Testmodus (F-26). Lokal nicht gelaufen: der Browser-Test für den bezahlten Anhang (S3).

## Was gebaut ist

Die Einzelheiten je Teil stehen im BAUPLAN unter Abschnitt 24. Hier das Wichtigste.

### Regeln und Datenmodell (Teil 1)

- `domain` (`inbox`): wer schreiben darf, Grenzen für Text (bis 1200 Zeichen), Frist (ganze Tage, 24 bis 168 Stunden), Vorlagen und Schnellantworten; Stand einer bezahlten Nachricht (offen, beantwortet, abgelaufen, erstattet); Fälligkeit, «Frist läuft ab», Erinnerung; welche Nachrichten eine Antwort beantwortet und wann ihr Transfer fällig ist; Filter.
- Konfiguration: `PAID_MESSAGE_MIN_DEADLINE_HOURS`, `PAID_MESSAGE_MAX_DEADLINE_HOURS`, `PAID_MESSAGE_REMINDER_HOURS`, `INBOX_EMAIL_INTERVAL_MINUTES`, dazu die Startwerte für Preis und Frist.
- Migrationen `20261213100000_postfach_werte` und `20261213100100_postfach`: sechs Tabellen (`inbox_settings`, `conversations`, `messages`, `message_attachments`, `reply_templates`, `inbox_blocks`) und neue Werte für Bestellarten, Ressourcen, Meldeziele und Benachrichtigungen.
- Trigger und Prüfungen: Nachrichten werden nur ergänzt; ein Stand geht nur vorwärts; Erstellung, Zahlung und Frist einer Nachricht ändern sich nie; eine Antwort liegt zwischen Zahlung und Frist; der Text verschwindet nur mit dem Konto; ein Anhang ändert sich nie.
- db-Modul `inbox`, jede Abfrage mit `creator_id`.

### Zahlung, Zugriff, Worker, E-Mails (Teil 2)

- `@aera/access`: Lesen einer Unterhaltung (Team immer, Fan nur die eigene, nicht bei gesperrter Seite), Recht zu schreiben (kostenlos, bezahlt oder geschlossen), Anhänge nur für den Fan der Unterhaltung und nach dem Kauf.
- Worker, Warteschlange `inbox`: alle 5 Minuten ein Lauf für abgelaufene Fristen und Erinnerungen; Ablauf mit voller, automatischer Erstattung; E-Mails je Unterhaltung, gebündelt.
- Gewonnene Rückbuchung einer unbeantworteten Nachricht: Die volle Erstattung an den Fan wird in derselben Transaktion angesetzt. Eine abgelehnte Erstattung geht an den Support statt in einen neuen Versuch.

### API (Teil 3)

- Fan: Bedingungen zum Schreiben, Unterhaltung mit Blättern, kostenlos schreiben, Checkout für Nachricht und Anhang, eigene Unterhaltungen, Echtzeit.
- Studio: Postfach mit Filtern, Unterhaltung, Antwort mit Anhang, Einstellungen, eigene E-Mails, Vorlagen, Sperren, Echtzeit, Aufgabe für «Start».
- Melden, Prüfansicht der Moderation, Bibliothek und «Käufe», Datenexport `conversations.json`.
- Mandantenmatrix für alle neuen Routen, je GET und HEAD.

### Web (Teil 4)

- Studio › Community nach Vorlage, mit Karten «Einstellungen», «Deine E-Mails» und «Vorlagen».
- Studio › Start mit der Aufgabe und der nächsten Frist.
- Seite: «Nachricht schreiben», bezahlt mit Embedded Checkout, kostenlos für Mitglieder, für Gäste zuerst «Anmelden».
- Konto › Postfach (neu in der Navigation des Kontobereichs), Konto › Benachrichtigungen mit «Antworten», Bibliothek mit Anhängen, «Käufe» mit Nachricht und Anhang, Admin-Prüfansicht für Nachrichten.

### Browser-Tests (Teil 5)

`apps/web/e2e/postfach.spec.ts`, bei 390 und 1440 px, gegen den Stripe-Ersatz. Die Helfer, die den Stand in der Datenbank lesen und die Uhr einer Nachricht vorstellen, liegen in `apps/web/e2e/support/inbox.ts`; der Produktcode hat dafür nichts bekommen.

1. **Kriterium 7: Ohne Antwort in der Frist volle Erstattung.**
   - Ein Fan zahlt auf der Seite eine Nachricht über den Dialog «Nachricht schreiben» und den Embedded Checkout.
   - Vorher: Das Kontobuch ist ausgeglichen; der Creator hat einen Anteil gut; es gibt **keinen Transfer**.
   - Konto › Postfach zeigt «CHF 5 bezahlt» und «Noch 72 Std.» (oder 71, je nach Sekunde); die Nachricht gehört zur Bestellung des Checkouts.
   - Der Test stellt Erstellung, Zahlung und Frist der Nachricht um die Frist zurück (der Trigger verbietet das dem Produkt; der Test schaltet ihn nur für diese Zeile aus). Nach dem Neuladen steht «Frist abgelaufen, wird erstattet».
   - Der Lauf des Workers erstattet: eine Erstattung mit Herkunft `automatic`, CHF 5.00, voll, mit Gutschrift; beim Anbieter eine Erstattung über 500 mit Stand `succeeded`.
   - Danach: Das Kontobuch ist ausgeglichen, Buchungen `payment` und `refund`, der Anteil des Creators ist null, weiterhin kein Transfer.
   - Konto › Postfach zeigt **ohne Neuladen** «Erstattet, Frist abgelaufen». axe.
   - Bibliothek › «Käufe»: «Bezahlte Nachricht», «Erstattet», die Gutschrift als PDF (200). axe.
   - E-Mail «Deine Erstattung von …» mit «für deine Nachricht an … erstattet.», «Damit ist die ganze Zahlung erstattet.» und der Gutschrift-Nummer.
2. **Antwort in der Frist setzt den Transfer an.**
   - Der Fan hat die Unterhaltung offen; das Studio antwortet über Studio › Community.
   - Die Antwort erscheint beim Fan **ohne Neuladen**; seine Nachricht zeigt «Beantwortet» und keine Frist mehr. axe auf beiden Seiten.
   - Ein Transfer `share`, `scheduled`, über den Anteil des Creators in CHF, fällig frühestens mit der Antwort (die Wartezeit für neue Creator gilt weiter).
   - Das Kontobuch bleibt bei einer Buchung `payment`; nach einem Lauf des Workers gibt es keine Erstattung.
3. **Nur Mitglieder schreiben, wo die Seite das so will.**
   - Gast und Nicht-Mitglied sehen keinen Knopf «Nachricht schreiben».
   - Für das Nicht-Mitglied sagt die API `closed`; Schreiben und Checkout antworten mit 403 `inbox_closed`.
   - Ein Mitglied schreibt kostenlos über den Dialog; das Studio zeigt die Nachricht ohne «Bezahlt» und ohne Frist. Keine zweite Buchung. axe.
4. **Bezahlter Anhang** (braucht S3, siehe Tests):
   - Das Team antwortet mit einer Audiodatei für CHF 3.
   - Vorher: Art, Preis, kein Link «Audio öffnen»; die Datei liefert 403 oder 404.
   - «Freischalten» → Kaufdialog «Anhang freischalten» → «Freigeschaltet» → Link «Audio öffnen»; die Datei lädt.
   - Bibliothek mit «Anhänge aus dem Postfach» und Download, «Käufe» mit «Anhang aus dem Postfach». Zwei Buchungen `payment`, ausgeglichen. axe.
5. **Unter 18 bleibt das Postfach zu.**
   - Eine Seite mit Zustimmung der erziehungsberechtigten Person.
   - Onboarding mit Postfach: 422 `area_unavailable`. Einstellungen lesen: `open: false`, `on: false`. Bereich einschalten: 422. Einstellungen speichern: 403 `inbox_closed`.
   - Studio › Einstellungen: Schalter «Postfach» ist deaktiviert und aus, mit «Ab 18 Jahren». axe.

Neue Fotos in `apps/web/e2e/report/postfach.spec.ts` («the refund after the deadline and the moderation»): Erstattung im Konto, «Käufe» mit Erstattung, Dialog «Nachricht melden» und die Admin-Prüfansicht der gemeldeten Antwort.

## Fehler, die beim Prüfen gefunden wurden

Im Produkt (aus der CI von Teil 4):

- **Tabellen im Studio ohne Tastaturzugang beim Scrollen:** «Letzte Zahlungen» auf Studio › Start kann bei 390 px seitlich scrollen, hat aber nichts, was den Fokus nimmt. Firefox meldete bei 390 px `scrollable-region-focusable` (wacklig, je nach Länge der Adresse). Die vier Studio-Tabellen ohne Schaltflächen und Links (Letzte Zahlungen, Umsatz je Beitrag, Sammlungen, Auszahlungen) nehmen jetzt den Fokus und heissen «Tabelle: …», wie `TableFrame` im Admin-Bereich (`f8cfddd`).

Im Test und in den Fotos:

1. **Navigation des Kontobereichs:** `bibliothek.spec.ts` erwartete noch 5 Einträge statt 6 (mit «Postfach»). In der CI von Teil 4 rot in allen drei Browsern; lokal fiel es nicht auf, weil der Test vorher am fehlenden S3 scheitert. Behoben in `f8cfddd`.
2. **Strict mode im Fall «Nur Mitglieder»:** Der Text der Nachricht stand im Studio zweimal (Vorschau in der Liste und Unterhaltung). Der Test sucht ihn jetzt in der Liste «Unterhaltung mit …».
3. **Unter 18:** Das Onboarding mit Postfach scheitert richtigerweise mit 422; der Test hatte es als Teil der Szene verwendet. Jetzt ist diese 422 ein eigener Schritt.
4. **Dialogfotos:** In den Ganzseitenfotos deckte der dunkle Hintergrund eines Dialogs nur die Höhe des Fensters ab; darunter war die Seite hell. Eine Eigenheit des Ganzseiten-Fotos, nicht des Produkts. Die fünf Dialogfotos (Gast, Schreiben, Gesendet, Kostenlos, Melden) zeigen jetzt das Fenster, wie in den anderen Berichten.

## Tests

Lokal am 13.12.2026, gegen das Postgres und Redis ausserhalb von Docker. Docker ist aus; darum fehlen S3, ClamAV und Mailpit, und die Tests, die sie brauchen, sind lokal rot. In der CI laufen sie.

| Bereich | Testfälle zu diesem Abschnitt | Ergebnis |
| --- | --- | --- |
| domain `inbox.test.ts` | 26 | domain 518 von 518 bestanden |
| access `inbox.test.ts` | 17 | 85 von 85 bestanden; Abdeckung 99,1 % der Anweisungen, 97,9 % der Verzweigungen |
| db `inbox.test.ts` und Fälle in `reversals`, `orders`, `privacy` (Wettlauf von Antwort und Ablauf, Erstattung und Rückbuchung vor und nach der Antwort, Trigger, Mandanten, Kontolöschung) | 26 und mehr | db 518 von 518 bestanden; Abdeckung 97,8 % der Anweisungen, 94,2 % der Verzweigungen; `inbox.ts` 97,6 % |
| Worker `inbox.test.ts`, Fälle in `checkout`, `reversals` | 10 und mehr | 214 bestanden, **5 fehlgeschlagen** (3 ClamAV, 2 Mailpit), 2 Dateien abgebrochen (`data-export`, `media`; S3), 40 übersprungen |
| API `inbox`, `inbox-studio`, `inbox-events`, `inbox-follow`, Mandantenmatrix | 29 + 20 + 4 + 7, alle Routen in der Matrix | 880 bestanden, **2 fehlgeschlagen** (Matrix für Mediendateien, S3), 2 Dateien abgebrochen (`library`, `media`; S3), 39 übersprungen. Abdeckung API 96,4 % der Anweisungen, 90,5 % der Verzweigungen |
| E-Mail | Arten `inbox_paid`, `inbox_free`, `inbox_answer` | 97 bestanden, **3 fehlgeschlagen** (Mailpit) |
| Web-Unit-Tests (`inbox/model.test.ts`, `purchase.test.ts`) | 23 und mehr | 344 von 344 bestanden; i18n 11 von 11 |

- **Browser-Test `postfach.spec.ts`** (Chromium, 390 und 1440 px):
  - Erster Lauf: **4 bestanden, 6 fehlgeschlagen** (Fehler 1 und 2 im Test, je zweimal; der Anhang zweimal wegen S3).
  - Nach den Korrekturen: **8 bestanden, 2 fehlgeschlagen**. Die beiden roten sind «a paid attachment opens once it is bought» bei 390 und 1440 px: Der Upload an S3 scheitert mit `ECONNREFUSED 127.0.0.1:8333`, weil lokal kein S3 läuft. Dieser Fall läuft nur in der CI.
- **Aus Teil 4:** Die E2E-Dateien, die Teil 4 berührt (Mitgliedschaften, Studio, Moderation, Bauteile, Zahlungsrettung, Bibliothek), lokal: **56 bestanden, 4 fehlgeschlagen**, alle vier in `bibliothek.spec.ts` wegen S3.
- **Nach der Korrektur `f8cfddd`:** `einnahmen`, `studio` und `auszahlung` bei 390 und 1440 px: **16 von 16 bestanden**.
- **Fotos** (`report/postfach`): **8 von 8 bestanden**, mit axe ohne blockierende Befunde in jedem Schritt.
- **axe** ohne blockierende Befunde auf Studio › Community, der Unterhaltung im Studio, Studio › Einstellungen (unter 18), der Seite mit den Dialogen «Nachricht schreiben» und «Nachricht gesendet», Konto › Postfach (Liste, Unterhaltung, Erstattung, Anhang), Bibliothek und «Käufe», dem Dialog «Nachricht melden» und der Admin-Prüfansicht, bei 390 und 1440 px.
- Typen und ESLint in web und ui (mit den Tests) fehlerfrei.
- **Firefox und WebKit** laufen nur in der CI.

## Ansichten im Browser (390 und 1440 px)

Die Bilder liegen in `docs/berichte/bilder/24-postfach/`. Neu erzeugen mit `pnpm --filter @aera/web report:photos postfach`.

- Bildpaare (`…-vorlage-aera.jpg`): links die Vorlage, rechts Aera.
- `…-aera.jpg` zeigt Aera allein, wo die Vorlage nichts zeigt.

| Ansicht | Bilder |
| --- | --- |
| Studio › Community, Liste | `community-1440-vorlage-aera.jpg`, `community-390-vorlage-aera.jpg` |
| Studio › Community, Unterhaltung | `unterhaltung-1440-aera.jpg`, `unterhaltung-390-aera.jpg` |
| Studio › Community nach der Antwort | `beantwortet-1440-vorlage-aera.jpg`, `beantwortet-390-vorlage-aera.jpg` |
| Studio › Start mit der Aufgabe | `start-1440-aera.jpg`, `start-390-aera.jpg` |
| Seite mit «Nachricht schreiben» | `seite-1440-vorlage-aera.jpg`, `seite-390-vorlage-aera.jpg` |
| Gast: zuerst anmelden | `gast-1440-aera.jpg`, `gast-390-aera.jpg` |
| Dialog «Nachricht schreiben» (bezahlt) | `schreiben-1440-aera.jpg`, `schreiben-390-aera.jpg` |
| Dialog «Nachricht gesendet» | `gesendet-1440-aera.jpg`, `gesendet-390-aera.jpg` |
| Dialog kostenlos für Mitglieder | `kostenlos-1440-aera.jpg`, `kostenlos-390-aera.jpg` |
| Konto › Postfach, Liste | `konto-liste-1440-aera.jpg`, `konto-liste-390-aera.jpg` |
| Konto › Postfach, Unterhaltung | `konto-unterhaltung-1440-aera.jpg`, `konto-unterhaltung-390-aera.jpg` |
| Konto › Postfach, kostenlos weiterschreiben | `konto-kostenlos-1440-aera.jpg`, `konto-kostenlos-390-aera.jpg` |
| Konto › Postfach, erstattet und beantwortet | `konto-erstattet-1440-aera.jpg`, `konto-erstattet-390-aera.jpg` |
| Bibliothek › «Käufe» mit Erstattung und Gutschrift | `kaeufe-1440-aera.jpg`, `kaeufe-390-aera.jpg` |
| Dialog «Nachricht melden» | `melden-1440-aera.jpg`, `melden-390-aera.jpg` |
| Admin › Meldung mit Prüfansicht | `admin-pruefung-1440-aera.jpg`, `admin-pruefung-390-aera.jpg` |

Was beim Vergleich auffällt:

- **Studio › Community:** Karte, Badges («Bezahlt», «Noch N Std.», «Beantwortet»), Antwortfeld und Leerzustand wie in der Vorlage. Abweichungen siehe unten (eine Unterhaltung auf einmal, «Bezahlt» ohne Betrag in der Liste, zusätzliche Karten).
- **Namen der Fans:** Die Testpersonen haben keinen Anzeigenamen, darum steht ihre E-Mail-Adresse da (F-46). Die Adressen enthalten eine Zufallsfolge und sind lang; bei 390 px brechen sie um. In der Admin-Prüfansicht steht bei «Gemeldet von» ebenfalls die Adresse.
- **Fan-Seite, Konto › Postfach, Dialoge, Prüfansicht:** keine Vorlage (F-06). Sie folgen den Bauteilen der Vorlagen (Karten mit der asymmetrischen Ecke, Badges, Dialog, Schaltflächen mit Verb).
- **Konto › Postfach bei 390 px:** Die Navigation des Kontobereichs bricht in zwei Zeilen um (seit Teil 4).
- **Bezahlte Anhänge, Bibliothek mit Anhang und «Käufe» mit Anhang:** Diese Fotos brauchen S3 und fehlen. Sie entstehen mit `report:photos postfach`, sobald Docker läuft; den Ablauf prüft der Browser-Test in der CI.

## Entscheidungen in diesem Abschnitt

Keine davon greift einer offenen Frage vor; jede lässt sich ändern.

- **F-73 gebaut wie vorgeschlagen**, präzisiert in Teil 1 bis 3 (siehe F-73 und BAUPLAN):
  - Jeder Upload lässt sich nur einmal anhängen (`attachment_used`).
  - Erstattung oder Rückbuchung vor der Antwort schliesst die Nachricht ohne Rückholung; vor der Antwort gibt es nur volle Erstattungen (`unanswered_in_full`).
  - Eine abgelehnte Erstattung geht an den Support, nicht in einen neuen Versuch.
  - Nicht im Export: ob das Team den Fan gesperrt hat und wer im Team geschrieben hat.
- **F-11:** Startwerte für Preis und Frist aus der Konfiguration; sie werden beim ersten Checkout gespeichert.
- **Neue Texte ohne Vorlage** (F-06): alle Texte für Fans, die Dialoge, die E-Mails, die Karten «Einstellungen», «Deine E-Mails» und «Vorlagen»; alle englischen Texte (F-27).

## Abweichungen

Vom Plan:

- Bezahlte Nachrichten und Anhänge stehen doch in «Käufe» (Teil 1 hatte sie herausgenommen), weil die Unterhaltung keine Belege zeigt.
- Der Plan sah «erneute Erstattung» bei fehlgeschlagener Erstattung vor; gebaut ist der Hinweis an den Support.
- Ein gekaufter Anhang frischt nur den eigenen Tab auf; der Worker meldet beim Anhang keine Postfach-Änderung.

Von der Vorlage:

- Die Liste im Studio zeigt je Unterhaltung «Öffnen» statt aller Fragen mit Formular; geöffnet ist eine Unterhaltung auf einmal (F-73).
- In der Liste steht «Bezahlt» ohne Betrag; der Betrag steht in der Unterhaltung.
- Kein «Rückgängig» im Toast nach einer Antwort, weil Nachrichten nur ergänzt werden.
- Zusätzliche Karten «Einstellungen», «Deine E-Mails», «Vorlagen».
- Im Editor und in der Vorschau des Teams fehlt «Nachricht schreiben», weil das Team sich selbst nicht schreibt.
- Gäste sehen bei «nur Mitglieder» keinen Knopf.

## Was nicht gebaut ist, und warum

- **Prüfung im Stripe-Testmodus:** kein Schlüssel; `api.stripe.com` und `js.stripe.com` sind in dieser Umgebung gesperrt (F-26).
- **Anzeigenamen der Fans im Studio:** F-46 ist offen; bis dahin erscheint die E-Mail-Adresse.
- **Liste fehlgeschlagener Erstattungen im Admin-Bereich:** als Frage in F-73; bis dahin steht der Fall im Protokoll für den Support.

## Was offen bleibt

- F-73 und F-11 (Antworten), F-46 (Namen der Fans), F-26 (Stripe-Testmodus).
- Fotos mit S3 (Anhang in der Unterhaltung, Bibliothek und «Käufe» mit Anhang), sobald Docker wieder läuft. Der Browser-Test für den Anhang ist in der CI bestanden (Lauf 49086790680).
- Docker auf diesem Rechner ist aus; bis zum Neustart laufen die Tests ohne S3, ClamAV und Mailpit.

## CI

- Lauf 49068549117 auf `4dbcb0c` (Teil 1): **erfolgreich**.
- Lauf 49071992622 auf `e94b62f` (Teil 2): **erfolgreich**.
- Lauf 49076908430 auf `8c3afd6` (Teil 3): **rot** (`library.test.ts` erwartete das neue Feld `attachments` nicht; lief lokal wegen S3 nicht). Lauf 49077499100 auf `4eb8821` (Korrektur): **erfolgreich**.
- Lauf 49083533759 auf `2b87a8b` (Teil 4): **rot**. «Lint, types, tests» erfolgreich; in Chromium, WebKit und Firefox je 2 fehlgeschlagen (Navigation des Kontobereichs, siehe Fehler), in Firefox dazu ein wackliger axe-Befund. Korrektur in `f8cfddd`.
- Lauf 49085740671 auf `02e5987` (Teil 5 mit der Korrektur): **rot**. Die Browser-Tests liefen nicht, weil in «Lint, types, tests» ein Datenbanktest aus Abschnitt 22 ausfiel: Zwei gleichzeitig gemeldete Erstattungen des Anbieters, die nur einzeln in die Zahlung passen, wurden beide verbucht (`recordProviderRefund` ohne die Geldsperre des Creators). Lokal trat der Wettlauf nicht auf. Korrektur in `deec57f`: Prüfung und Zeile unter `lockCreatorMoney`; der Test lässt vier Meldungen gleichzeitig laufen.
- Lauf 49086790680 auf `0a1e5a2` (enthält `deec57f`): **erfolgreich**. «Lint, types, tests» bestanden; E2E bei 390 und 1440 px in Chromium 188 bestanden, in WebKit und Firefox je 178 bestanden und 10 übersprungen (Passkey-Tests nur in Chromium). «a paid attachment opens once it is bought» mit S3 ist in allen drei Browsern bestanden.
- Nachtrag aus der CI von Abschnitt 25 (Lauf 49096042796 auf `7009126`): Kriterium 7 schlug in Firefox bei 390 px zweimal fehl. Die offene Postfach-Seite las beim ersten «ready» ihres Sockets nicht nach, sodass eine Änderung zwischen ihrem ersten Lesen und dem Abo verloren ging. Behoben in `apps/web/src/components/inbox/model.ts` (Einzelheiten im Bericht 25, Fehler 4).
