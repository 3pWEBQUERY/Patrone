# Baubericht Abschnitt 22: Erstattungen und Rückbuchungen

**Datum:** 13.12.2026
**Stand:** fertig. Gebaut und lokal geprüft, gegen den lokalen Stripe-Ersatz. Er kennt jetzt Erstattungen (auch verzögerte und fehlgeschlagene, auch aus dem Stripe-Dashboard) und Rückbuchungen mit Abzug, Gebühr und Rückgabe. Die **Prüfung im Stripe-Testmodus ist nicht gelaufen**: Es gibt keinen Testschlüssel, und das Netz dieser Umgebung lässt `api.stripe.com` und `js.stripe.com` nicht durch (F-26). CI: siehe unten.

Gebaut gegen PRD Abschnitt 9 (Erstattungen, Rückbuchungen), mit dem Abnahmekriterium **9**: Eine Erstattung entzieht den Zugriff und bucht den Creator-Anteil zurück. Die Vorlagen zeigen nichts zu Erstattungen, zum Admin-Bereich oder zu Gutschriften. Zu Teilerstattungen, zu Stripes Gebühren und dazu, wer erstattet, sagen PRD und Vorlagen nichts; dazu kam die Frage **F-67**, gebaut wie vorgeschlagen. Der Abschnitt ging in neun Commits:

| Teil | Commit | Inhalt |
| --- | --- | --- |
| Plan | `2d6569b` | Frage F-67, Plan im BAUPLAN |
| 1 | `d04a3c6` | Regeln, Konfiguration, Tabellen, db-Modul |
| 2 | `5e4da24`, `81aa84b`, `e53c14b` | Anbieter, Worker, E-Mails mit Gutschrift, Abgleich |
| 3 | `7a8fe50` | API: Admin «Zahlungen», Erstattungen für den Fan, Gutschrift-PDF, Mandantenmatrix |
| 3 | `24fa96f` | Ergebnis der CI für Teil 3 |
| 4 | `4920b3e` | Web: Admin «Zahlungen», «Erstattet» in Bibliothek und Mitgliedschaften |
| 5 | folgt | Stripe-Ersatz, Browser-Tests, Fotos, verrechneter Betrag je Transfer, Bericht |

## Kurz

- **Wer erstattet:** In Stufe 1 nur die Plattform, nämlich ein Admin (Rolle `admin` mit zweitem Faktor) im neuen Admin-Bereich «Zahlungen». Eine Erstattung im Stripe-Dashboard bucht Aera ebenfalls, aus Stripes Ereignis. Creator erstatten nicht selbst (F-67, Punkt 1).
- **Volle Erstattung:**
  - Der Zugang endet: Ein Kauf ist gesperrt, eine Mitgliedschaft endet sofort bei Stripe, ohne weitere Abbuchung.
  - Der Creator gibt seinen Anteil zurück, die Plattform verzichtet auf ihre Gebühr, die Steuer wird zurückgebucht.
  - Die Zahlungsgebühr, die Stripe behält, trägt die Plattform (`REFUND_FEE_BEARER=platform`, umstellbar auf `creator`).
- **Teilerstattung:** Der Zugang bleibt. Der Betrag verteilt sich anteilig auf Steuer, Plattformgebühr, Zahlungsgebühr und Creator-Anteil. Gerundet wird kumuliert, so dass Teilerstattungen bis zum vollen Betrag genau die volle Erstattung ergeben.
- **Den Anteil zurückholen:**
  - Ist der Transfer an den Creator noch nicht gesendet (7 Tage Verzögerung bei neuen Creatorn), wird der Anteil von ihm einbehalten.
  - Ist er gesendet, holt Aera den Anteil mit einer Transfer-Rückbuchung bei Stripe zurück.
  - Lehnt Stripe ab, bleibt der Betrag als Schuld des Creators im Kontobuch und wird mit seinen nächsten Transfers in derselben Währung verrechnet.
- **Rückbuchung (Dispute):**
  - Sobald Stripe das Geld abzieht, ist ein Kauf gesperrt und eine Mitgliedschaft beendet; der Creator-Anteil wird wie oben zurückgeholt.
  - Die Gebühr der Rückbuchung trägt die Plattform (`DISPUTE_FEE_BEARER=platform`, umstellbar auf `creator`).
  - Gewonnen: Die Entnahme wird mit einer Gegenbuchung aufgehoben, die Rückholungen ebenso, ein Kauf ist wieder offen. Eine beendete Mitgliedschaft bleibt beendet.
  - Der Creator bekommt eine E-Mail, sobald Stripe das Geld abzieht.
- **Für den Fan:** zu jeder Erstattung eine E-Mail und eine Gutschrift als PDF mit eigener Nummer aus dem Zähler der Belege (F-57). Bibliothek und Mitgliedschaften zeigen «Erstattet» oder «Teilweise erstattet».
- **Kontobuch:** Alles sind Gegenbuchungen; jede Buchung ergibt null, und das Konto `creator_payable` des Creators steht nach einer vollen Erstattung wieder auf null.
- **Kriterium 9 im Browser belegt**, gegen den Stripe-Ersatz: Ein Kauf wird im Admin-Bereich voll erstattet; der Fan sieht den Beitrag wieder gesperrt (der Server liefert den Text nicht aus), die Bibliothek zeigt «Erstattet» mit Gutschrift, das Kontobuch ergibt null, und der Anteil des Creators ist zurück.
- **Nicht gelaufen:** der Stripe-Testmodus (F-26).

## Was gebaut ist

### Regeln (`packages/domain/src/payments/reversals.ts`)

- Anteilige Aufteilung eines erstatteten oder zurückgebuchten Betrags auf Steuer, Plattformgebühr, Zahlungsgebühr und Creator-Anteil, kumuliert gerundet.
- Buchungssätze für Erstattung, Entnahme und Gebühr einer Rückbuchung, Rückgabe nach gewonnener Rückbuchung (als `reversal` der Entnahme) und Transfer-Rückbuchung. Alle ergeben null.
- Wer die Zahlungsgebühr und die Rückbuchungsgebühr trägt (`platform` oder `creator`).
- Was eine Erstattung oder Rückbuchung am Zugang ändert (`refundEffect`, `disputeEffect`): Kauf, Trinkgeld, laufende oder ältere Periode einer Mitgliedschaft.
- Wie eine Schuld des Creators beglichen wird: einbehalten vom noch nicht gesendeten Transfer, zurückgeholt vom gesendeten, sonst offen und mit späteren Transfers verrechnet (älteste Schuld zuerst).

### Datenmodell (Migration aus Teil 1)

- `refunds`: Zahlung, Betrag, Anteile, Herkunft (Admin, Stripe-Dashboard), Grund, wer erstattet hat, Stripe-ID, Stand, Buchung, Gutschrift-Nummer, ob voll und ob der Zugang endete.
- `disputes`: Zahlung, Betrag, Grund, Stand bei Stripe, Frist für Belege, Buchungen für Entnahme, Gebühr und Rückgabe.
- `share_recoveries`: Rückholung des Creator-Anteils je Erstattung oder Rückbuchung (`open`, `settled`, `lifted`), mit Transfer-Rückbuchung und Buchung.
- `transfer_offsets`: was ein Transfer für Schulden einbehält; `transfers.send_amount`: der feste Betrag, den ein Transfer vor seinem ersten Versuch bekommt.
- Buchungsart `transfer_reversal`. Trigger: Erstattungen zusammen höchstens die Zahlung; Tabellen nur ergänzen.

### Anbieter und Worker (Teil 2)

- Anbieter (`packages/payments`): Erstattung anlegen, lesen und auflisten; Rückbuchung mit Saldobuchungen lesen und auflisten; Transfer-Rückbuchung anlegen und auflisten. Für Stripe und den Ersatz im Speicher.
- Worker (`apps/worker/src/reversals.ts`):
  - sendet eine Erstattung mit festem Idempotenzschlüssel; ein Lauf holt nicht gesendete nach;
  - bucht die Ereignisse jeder Erstattung, auch aus dem Stripe-Dashboard, und jeder Rückbuchung (Entnahme, Gebühr, Rückgabe). Er liest dafür das Objekt bei Stripe neu; die Reihenfolge der Ereignisse spielt keine Rolle;
  - sperrt danach den Kauf oder beendet die Mitgliedschaft bei Stripe sofort;
  - holt den Anteil mit einer Transfer-Rückbuchung zurück oder behält ihn ein; gleicht `transfer.reversed` mit der eigenen Rückholung ab.
- E-Mails (de-CH und en): Erstattung an den Fan mit Gutschrift-Nummer, Beleg und Folgen für den Zugang; Rückbuchung an den Creator. Je einmal; ein gelöschtes Konto bekommt keine (F-15).
- Gutschrift-Nummer aus dem Zähler der Belege, sobald die Erstattung gebucht ist; das PDF erzeugt die API (Teil 3, `apps/api/src/receipt.ts`).
- Nächtlicher Abgleich (Abschnitt 18): Erstattungen und Rückbuchungen bei Stripe gegen Aera. Was ein verlorenes Ereignis liegen liess, wird jetzt gebucht; der Rest ist ein Befund.

### API (Teil 3)

- Admin: `POST /v1/admin/payments/lookup` (Zahlung über Beleg- oder Gutschrift-Nummer, mit Grund, jede Einsicht im Audit-Protokoll) und `POST /v1/admin/creators/:creatorId/payments/:paymentId/refunds` (Betrag, Grund, Idempotenzschlüssel; im Audit-Protokoll).
- Fan: `GET /v1/me/orders` und die Belege einer Mitgliedschaft nennen die Erstattungen; Gutschrift-PDF für Käufer, Gast mit Kaufschlüssel und Mitglied.
- Zugriff: Ein entzogenes Recht gibt keinen Zugang mehr; das gilt seit Abschnitt 2 in `@aera/access` und ist hier mit Erstattung und Rückbuchung geprüft.
- Mandantenmatrix: die vier neuen Routen.
- **Neu in Teil 5:** Jeder Transfer nennt `withheld`, was Schulden von ihm einbehalten (siehe «Fehler» Punkt 4).

### Web (Teil 4)

- Admin-Bereich «Zahlungen» (`/admin/zahlungen`, nur Rolle `admin`): suchen, ansehen, «Erstatten» mit vorbelegtem Betrag, Grund und Hinweis auf die Folgen für den Zugang. Die Schaltfläche nennt den Betrag («CHF 3.00 erstatten»). Gesperrt mit Begründung bei offener Rückbuchung oder wenn alles erstattet ist.
- Fan-Bereich: «Erstattet» oder «Teilweise erstattet» in Bibliothek › Käufe und bei den Belegen einer Mitgliedschaft, mit jeder Erstattung und «Gutschrift herunterladen».
- **Neu in Teil 5:** Die Karte «An die Seite» zeigt bei einem geplanten Transfer, was noch gesendet wird, und darunter «Anteil CHF 2.46, davon CHF 0.82 mit offenen Beträgen verrechnet».

### Browser-Tests mit Stripe-Ersatz (Teil 5)

- **Stripe-Ersatz** (`apps/api/test/e2e-stripe-reversals.ts`, eingebunden in `e2e-stripe.ts`):
  - `POST /v1/refunds`, `GET /v1/refunds` und `/v1/refunds/:id`, `GET /v1/disputes` und `/v1/disputes/:id`, in Stripes Formen.
  - Eine Erstattung gelingt sofort, wie mit Stripes Testkarten. Hält ein Test die Erstattungen einer Zahlung an, bleibt sie `pending`, bis der Test sie als gelungen oder fehlgeschlagen abschliesst (Standardgrund `expired_or_canceled_card`).
  - Eine Erstattung aus dem Stripe-Dashboard trägt keine Metadaten von Aera.
  - Eine Rückbuchung öffnet der Test: Stripe zieht Betrag und Gebühr ab (CHF 15). Gewonnen kommt der Betrag zurück, die Gebühr bleibt; verloren bewegt sich nichts. Bei offener Rückbuchung lehnt der Ersatz eine Erstattung ab (`charge_disputed`), wie Stripe.
  - Ereignisse: `refund.created`, `.updated`, `.failed`, `charge.refunded`, `charge.dispute.created`, `.funds_withdrawn`, `.funds_reinstated`, `.closed`, als dünne Ereignisse wie bei Stripe.
  - Testrouten unter `/e2e/reversals/` (Stand, anhalten, abschliessen, Dashboard-Erstattung, Rückbuchung öffnen und schliessen).
- **Vier Browser-Tests** (`apps/web/e2e/erstattungen.spec.ts`), bei 390 und 1440 px:
  1. **Kriterium 9:** Ein Fan kauft einen Beitrag für CHF 3.
     - Der Admin findet die Zahlung über die Belegnummer und prüft die Fakten; axe.
     - Im Dialog: ohne Grund «Gib eine Begründung an.», CHF 4 «Höchstens CHF 3.00 …», dann CHF 3 mit Grund.
     - Die Erstattung ist gebucht: voll, Zugang beendet, Rückholung erledigt in der Höhe des Anteils. Das Kontobuch des Creators ergibt null, mit den Buchungen `payment` und `refund`.
     - Der Admin sieht «Erstattet», «Erstatten» ist gesperrt; die Suche über die Gutschrift-Nummer findet dieselbe Zahlung.
     - Der Fan sieht wieder «Freischalten», der Text fehlt im HTML. Die Bibliothek zeigt «Erstattet» und «Nicht mehr verfügbar» ohne Titel; die Gutschrift lädt (200). Die E-Mail kommt, ohne den internen Grund.
  2. **Teil, unterwegs, fehlgeschlagen, aus dem Dashboard:**
     - Eine Erstattung von CHF 1 bleibt unterwegs («Erstattung unterwegs», noch erstattbar CHF 2.00) und schlägt dann fehl («Fehlgeschlagen», «Antwort von Stripe: expired_or_canceled_card», wieder CHF 3.00 erstattbar, nichts gebucht).
     - Nochmals CHF 1, diesmal gelungen: «Teilweise erstattet», der Fan sieht den Beitrag weiter. Die Karte «An die Seite» zeigt den geplanten Transfer abzüglich des einbehaltenen Anteils und die Zeile dazu. Die Bibliothek zeigt eine Gutschrift; die E-Mail sagt «ein Teil».
     - Der Rest (CHF 2) kommt aus dem Stripe-Dashboard: Aera bucht ihn als Herkunft «Stripe», voll, Zugang beendet; «Im Stripe-Dashboard am …»; zwei Gutschriften. Kontobuch null.
  3. **Mitgliedschaft voll erstattet:** Die Mitgliedschaft endet sofort (bei Aera `canceled`, im Ersatz gekündigt), der Beitrag für Mitglieder ist gesperrt. «Mitgliedschaften» zeigt sie unter «Beendet» mit «Erstattet» und Gutschrift. Kontobuch null.
  4. **Rückbuchung verloren und gewonnen:**
     - Rückbuchung beim ersten Fan: Stripe zieht das Geld ab (Gebühr CHF 15), der Kauf ist gesperrt, der Creator bekommt die E-Mail. Der Admin sieht «Rückbuchung offen», «Erstatten» ist gesperrt mit Begründung, «Gebühr der Rückbuchung: CHF 15.00». Verloren bleibt der Kauf gesperrt.
     - Rückbuchung beim zweiten Fan, dann gewonnen: Die Rückholungen sind aufgehoben, der Kauf ist wieder offen, «Rückbuchung gewonnen», «Erstatten» wieder möglich.
     - Kontobuch: Jede Buchung ergibt null; was dem Creator zusteht, ist genau der Anteil der gewonnenen Zahlung; die Rückgabe steht als `reversal`.

  axe prüft die Admin-Ansicht, den Dialog, die Bibliothek und «Mitgliedschaften».
- **Vereinfachungen, benannt:**
  - Der Ersatz macht keine Transfers (wie seit Abschnitt 18). Neue Creator bekommen ihren Transfer ohnehin erst nach 7 Tagen; die Browser-Tests prüfen deshalb das Einbehalten vom geplanten Transfer. Die Transfer-Rückbuchung eines gesendeten Transfers und die Verrechnung mit späteren Transfers prüfen die Tests von db und Worker gegen den Ersatz im Speicher.
  - Die Tests lesen den Stand in der Datenbank (Erstattungen, Rückbuchungen, Kontobuch) mit eigenen Helfern (`apps/web/e2e/support/reversals.ts`). Der Produktcode hat dafür nichts bekommen.

## Fehler, die beim Prüfen gefunden wurden

1. **Der Test suchte bei zu hohem Betrag die Schaltfläche «CHF 4.00 erstatten».** Ist der Betrag ungültig, heisst sie «Erstatten», ohne Betrag. So ist es gebaut; das war ein Fehler im Test.
2. **Der Test suchte den Titel in der Bibliothek nach der vollen Erstattung.** Die Bibliothek nennt dann keinen Titel mehr, sondern «Nicht mehr verfügbar» (Teil 3: der Titel nur, wo der Käufer den Inhalt noch sehen darf). Der Test findet die Zeile jetzt über die Belegnummer und prüft, dass der Titel fehlt.
3. **Der Test erwartete nach der vollen Erstattung einer Mitgliedschaft den Stand `ended`.** Aera führt eine sofort gekündigte Mitgliedschaft als `canceled`, wie seit Abschnitt 20. Fehler im Test.
4. **Die Admin-Ansicht zeigte bei einem geplanten Transfer den vollen Anteil.** Nach einer Teilerstattung stand unter «An die Seite» «CHF 2.46 Geplant», obwohl CHF 0.82 davon schon einbehalten waren («Zurückgeholt: CHF 0.82 Erledigt»). Der feste Sendebetrag steht erst vor dem ersten Versuch fest; bis dahin zeigte die Ansicht nichts von der Verrechnung. Das war eine irreführende Geldangabe.
   - **Wie gefunden:** beim Durchsehen der Fotos.
   - **Behoben:** Die Zahlung nennt je Transfer `withheld`: vor dem festen Betrag die Verrechnungen, die gerade gelten (eine aufgehobene Schuld gibt ihren Teil frei); danach Anteil minus Sendebetrag. Die Ansicht zeigt den Betrag, der noch gesendet wird, und die Zeile «Anteil …, davon … mit offenen Beträgen verrechnet».
   - **Geprüft:** neuer Fall in `packages/db/test/reversals.test.ts` (vor und nach dem festen Betrag), `apps/api/test/refunds.test.ts` (Antwort der API) und im zweiten Browser-Test (Betrag und Zeile).

## Tests

Die Zahlen unten sind die Läufe von Teil 5 (13.12.2026), gegen das Postgres und Redis ausserhalb von Docker.

| Bereich | Testfälle zu diesem Abschnitt | Ergebnis |
| --- | --- | --- |
| Regeln `payments/reversals.test.ts` (Aufteilung, Buchungssätze, Gebühren, Zugang, Verrechnung) | 29 | Paket domain: 471 von 471 bestanden |
| Konfiguration (`REFUND_FEE_BEARER`, `DISPUTE_FEE_BEARER`) | in `config.test.ts` | config: 46 von 46 bestanden |
| Datenbank `reversals.test.ts` (Erstattung, Rückbuchung, Rückholung, Verrechnung, Gutschrift-Nummer, Zahlung für Admin und Fan, verrechneter Betrag je Transfer, Trigger, Mandantenfilter) | 45, davon 1 neu in Teil 5 | Paket db: **471 von 471** bestanden; Abdeckung 98,3 % Zeilen, 94,4 % Zweige |
| Anbieter `stripe-reversals.test.ts` (Stripe gegen den nachgebauten Server) und `testing-reversals.test.ts` (Ersatz im Speicher): Erstattung, Rückbuchung, Transfer-Rückbuchung, Listen | in den beiden Dateien | Paket payments: 119 bestanden, **2 übersprungen** (die Sandbox-Tests ohne Schlüssel, F-26) |
| Worker `reversals.test.ts` (senden, Ereignisse in jeder Reihenfolge, Dashboard-Erstattung, Zugang, Mitgliedschaft beenden, Rückholung, Verrechnung, E-Mails, Abgleich) und `payments.test.ts` | 37 in `reversals.test.ts` | 66 von 66 bestanden. Der ganze Worker: 191 bestanden, **5 fehlgeschlagen, 39 übersprungen**: lokal fehlen Mailpit (2 Tests der E-Mail-Warteschlange), ClamAV (3) und S3 (`media`, `data-export`) |
| API `refunds.test.ts` (Suche, Erstattung, Grenzen, Audit, Fan, Gutschrift, Zugriff, verrechneter Betrag), `receipt.test.ts`, `admin.test.ts`, Mandantenmatrix | 12 in `refunds.test.ts` (1 Prüfung neu in Teil 5), 3 in `receipt.test.ts`, die vier Routen in der Matrix | `refunds.test.ts` und `admin.test.ts`: 34 von 34 bestanden. Die ganze API: 738 bestanden, **2 fehlgeschlagen, 39 übersprungen**: lokal fehlt S3 (`library`, `media` und die beiden Proben auf Mediendateien in der Matrix) |
| Web-Unit-Tests (Admin-Modell, Betrag lesen, Vorbelegung, Stand, Fan-Erstattungen) | 13 aus Teil 4 | web: 290 von 290 bestanden; i18n 11 von 11 |

- **Browser-Tests** `erstattungen.spec.ts` (Chromium, 390 und 1440 px): die ersten Läufe sind **fehlgeschlagen** (Fehler 1 bis 3), danach **8 von 8 bestanden**. Nach der Korrektur des Transfers (Fehler 4) wieder **8 von 8 bestanden** (1,0 Minuten).
- `moderation.spec.ts` und `zahlungsrettung.spec.ts` bei 390 px: **5 von 5 bestanden**. Sie prüfen die Admin-Leiste mit sechs Bereichen und den geänderten Stripe-Ersatz.
- **Fotos** (`pnpm --filter @aera/web report:photos erstattungen`): **4 von 4 bestanden**, nach der Korrektur neu erzeugt.
- **Lokal rot, weil Docker aus ist:** die Tests mit S3, ClamAV und Mailpit (siehe Tabelle), wie seit Teil 3. Sie laufen in der CI; dort waren sie für Teil 3 grün.

## Ansichten im Browser (390 und 1440 px)

Die Bilder liegen in `docs/berichte/bilder/22-erstattungen/`. Neu erzeugen mit `pnpm --filter @aera/web report:photos erstattungen`. Keine Vorlage zeigt den Admin-Bereich, Erstattungen oder Gutschriften; alle Bilder zeigen Aera allein (`…-aera.jpg`). Beispiel ist eine Musik-Seite mit einem Beitrag für CHF 3 und der Stufe «Fan» für CHF 5.

| Ansicht | Bilder |
| --- | --- |
| Admin › Zahlungen, Leerzustand der Suche | `zahlungen-keine-1440-aera.jpg`, `zahlungen-keine-390-aera.jpg` |
| Eine Zahlung, noch nicht erstattet | `zahlung-1440-aera.jpg`, `zahlung-390-aera.jpg` |
| Dialog «Zahlung erstatten» | `dialog-1440-aera.jpg`, `dialog-390-aera.jpg` |
| Die Zahlung nach einer Teilerstattung | `zahlung-teilweise-1440-aera.jpg`, `zahlung-teilweise-390-aera.jpg` |
| Bibliothek › Käufe mit «Teilweise erstattet» (Ausschnitt) | `bibliothek-kaeufe-1440-aera.jpg`, `bibliothek-kaeufe-390-aera.jpg` |
| Eine Zahlung mit offener Rückbuchung | `rueckbuchung-1440-aera.jpg`, `rueckbuchung-390-aera.jpg` |
| Dialog für eine Mitgliedszahlung | `dialog-mitgliedschaft-1440-aera.jpg`, `dialog-mitgliedschaft-390-aera.jpg` |
| «Mitgliedschaften» mit einer erstatteten Mitgliedschaft | `mitgliedschaften-1440-aera.jpg`, `mitgliedschaften-390-aera.jpg` |

- **Admin › Zahlungen:** gleiche Seitenleiste und Karten wie die übrigen Admin-Bereiche (Abschnitt 14). Bei 1440 px stehen die Zahlung und «Betrag und Anteile» links, Erstattungen, Rückbuchungen und «An die Seite» rechts; bei 390 px alles untereinander.
- **Rückbuchung:** Grund und Stand stehen, wie Stripe sie nennt («fraudulent», «needs_response»). Die Ansicht ist nur für Admins; eine Übersetzung der Codes hat keine Vorlage und keine Frage verlangt.
- **Ganze Seiten bei 390 px:** Die feste Leiste unten im Admin-Bereich liegt im Bild mitten über dem Inhalt. Das ist eine Eigenheit des Ganzseiten-Fotos (wie in Abschnitt 21); im Browser liegt sie unten.
- Die Namen der Beispielseiten und die E-Mail-Adressen enthalten eine Zufallsfolge, weil jeder Lauf eigene Konten anlegt.

## Entscheidungen in diesem Abschnitt

Keine davon greift einer offenen Frage vor; jede lässt sich ändern.

- **F-67 gebaut wie vorgeschlagen**, siehe «Kurz». Wer die Gebühren trägt, ist Konfiguration (`REFUND_FEE_BEARER`, `DISPUTE_FEE_BEARER`, Startwert `platform`).
- **Der Grund einer Erstattung bleibt intern:** Er steht im Admin-Bereich und im Audit-Protokoll, nicht in der E-Mail an den Fan.
- **Neue Texte ohne Vorlage** (F-06): Admin «Zahlungen», Dialog, «Erstattet» im Fan-Bereich, die E-Mails; alle englischen Texte (F-27).

## Abweichungen vom Plan

- **Kein stornierter Transfer:** Ein Transfer bekommt vor dem ersten Versuch seinen festen Betrag (`send_amount`); nehmen offene Schulden alles, ist er `settled` (statt Stand `canceled`).
- **Eigene Tabelle `transfer_offsets`** für Einbehalten und Verrechnen; eine Rückholung ist `open`, `settled` oder `lifted`. Eine Rückbuchung hat höchstens zwei Rückholungen (Anteil, Gebühr).
- **Gewonnene Rückbuchung:** Sie schaltet einen Kauf mit einer neuen Berechtigung wieder frei; je Bestellung gilt höchstens eine, eine zweite nur nach einer gewonnenen Rückbuchung.
- **Verrechneter Betrag je Transfer** in der API und der Admin-Ansicht (Teil 5, Fehler 4); im Plan stand nur «Transfer».

## Was nicht gebaut ist, und warum

- **Ende-zu-Ende im Stripe-Testmodus** (BAUPLAN-Test «Rückbuchung im Testmodus»): kein Schlüssel; `api.stripe.com` und `js.stripe.com` sind in dieser Umgebung gesperrt (F-26). Erst dieser Test zeigt, ob Stripes Erstattungen, Rückbuchungen und Transfer-Rückbuchungen genau so antworten wie der Ersatz.
- **Belege zur Anfechtung einer Rückbuchung:** Angefochten wird im Stripe-Dashboard (F-67, Punkt 5).
- **Erstattungen und Rückbuchungen unter «Einnahmen» im Studio:** Abschnitt 23. **Übersicht A-6 für den Admin:** Abschnitt 27.
- **Automatische Erstattungen bei bezahlten Nachrichten** (D-2): Abschnitt 24.

## Was offen bleibt

- F-26 (Stripe-Testmodus), F-57 (Beleg) und die Antwort auf F-67; die Steuerrolle und das Gebührenmodell (PRD Abschnitt 2).
- Die Prüfung im Stripe-Testmodus, sobald es einen Testschlüssel gibt und das Netz `api.stripe.com` und `js.stripe.com` zulässt.
- Docker auf diesem Rechner ist aus; bis zum Neustart laufen die Tests gegen das Postgres und Redis ausserhalb von Docker, ohne S3 und ClamAV.

## CI

- Lauf 49045847471 auf `7a8fe50` (Teil 3): **erfolgreich**, alle vier Jobs.
- Lauf 49047731059 auf `24fa96f` (Teil 4 und Ergebnis von Teil 3): **erfolgreich**, alle vier Jobs («Lint, types, tests» und die Browser-Tests in Chromium, Firefox und WebKit bei 390 und 1440 px).
- Lauf 49049694082 auf `681bf96` (Teil 5): **erfolgreich**, alle vier Jobs.
