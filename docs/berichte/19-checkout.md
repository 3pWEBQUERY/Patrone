# Baubericht Abschnitt 19: Checkout und Einmalkäufe

**Datum:** 12.12.2026
**Stand:** gebaut und lokal geprüft, gegen einen lokalen Stripe-Ersatz, auch für Stripe.js. Die **Prüfung im Stripe-Testmodus ist nicht gelaufen**: Es gibt keinen Testschlüssel, und das Netz dieser Umgebung lässt `api.stripe.com` und `js.stripe.com` nicht durch (F-26). In der CI grün (Lauf 48967643295 auf `4041261`).

Gebaut gegen PRD F-2 (Gastkauf), F-3 (Zahlungsarten), F-5 (Belege), E-3 (Einzelkauf von Beiträgen), E-4 (freie Preiswahl), E-5 (Trinkgeld mit Nachricht), E-6 (Produkte mit Download und Lizenzschlüssel), M-10 (Milchglas löst sich ohne Neuladen) und Abschnitt 9 (Steuern, Belege). Die Vorlagen geben die Kauf-Schaltflächen, die Milchglas-Fläche und den Trinkgeld-Abschnitt vor; der Kauf selbst hat keine Vorlage (F-06), und die Kaufknöpfe der Vorlage zeigen nur einen Hinweis. Neue Fragen: F-55 bis F-59. Der Abschnitt ging in neun Commits:

| Teil | Commit | Inhalt |
| --- | --- | --- |
| 1 | `424a04e` | Regeln, Tabelle `orders`, db-Modul, Belegnummern |
| 1b | `c4031b2` | Checkout im Anbieter, Erfüllung im Worker, E-Mail |
| 2a | `1a6e42b` | Einstellungen, «Gast mit Kauf» in der Zugriffsprüfung |
| 2b | `1ace234` | Checkout-API, Bestellstand, Kaufschlüssel |
| 2c | `3ffb41d` | Käufe, Beleg-PDF, Lizenzschlüssel |
| 2c | `d9c4e72` | Echtzeit-Meldung über WebSocket |
| 3 | `917f4eb` | Kaufdialog mit eingebettetem Checkout |
| 3c | `ab713eb` | Käufe in der Bibliothek |
| 4 | dieser | Browser-Tests gegen den Stripe-Ersatz, Fehler daraus, Fotos, Bericht |

## Kurz

- **Kaufen in höchstens drei Schritten:** «Freischalten», «Kaufen» oder ein Trinkgeld öffnet einen Dialog. Gäste geben die E-Mail an und bestätigen «mindestens 16» (Vorschlag F-14); bei freiem Preis und Trinkgeld kommt der Betrag dazu. «Weiter zur Zahlung» öffnet Stripes eingebetteten Checkout im selben Dialog. Angemeldete Fans bei festem Preis kommen direkt zur Zahlung.
- **Zahlungsarten:** Karte, Apple Pay, Google Pay, TWINT und SEPA über Stripes dynamische Zahlungsarten; Aera nennt keine Zahlungsart im Code. Stripe zeigt TWINT nur bei Preisen in CHF.
- **Zugriff sofort:** Der Webhook bucht im Worker Zahlung und Berechtigung in einer Transaktion und meldet «bezahlt» über Redis. Die Seite hört über einen WebSocket mit und öffnet den Beitrag ohne Neuladen. Gemessen im Browser: **117 bis 766 ms** vom Bezahlen bis zum sichtbaren Inhalt (Ziel unter 5 s).
- **Gastkauf (Vorschlag F-55):** Der Kauf gehört dem Konto mit dieser E-Mail; der Browser, in dem gekauft wurde, sieht das Gekaufte über einen Kaufschlüssel im Cookie, sonst nichts aus dem Konto.
- **Beleg als PDF** mit lückenloser Nummer je Jahr, in der Bibliothek und im Dialog nach dem Kauf. Kaufbestätigung per E-Mail mit Betrag und Nummer.
- **Produkte:** Download über die eine Zugriffsprüfung, je Kauf genau ein Lizenzschlüssel.
- **Trinkgeld** mit eigenem Betrag und Nachricht (Vorschlag F-58).
- **Nicht gelaufen:** der Stripe-Testmodus (F-26). **Nicht gebaut:** Bot-Schutz (F-19), Herkunft am Kauf (F-48), Widerrufshinweis (F-17), Steuerzeile (F-56), Verkauf von Stufen (Abschnitt 20).

## Was gebaut ist

### Regeln (`packages/domain/src/payments/checkout.ts`)

- Stand einer Bestellung (`open`, `processing`, `paid`, `failed`, `expired`) und welche Ereignisse ihn ändern. Bezahlt, fehlgeschlagen und abgelaufen sind endgültig; ein spätes oder doppeltes Ereignis ändert nichts.
- Betrag bei festem Preis (vom Server, nie vom Browser), bei freier Preiswahl ab dem Mindestpreis des Creators, beim Trinkgeld in den Grenzen der Preise (F-10: 1 bis 999 in jeder Währung, CHF in 0.05).
- Nachricht zum Trinkgeld: freiwillig, eine Zeile, höchstens `TIP_MESSAGE_MAX_LENGTH` Zeichen (200).
- Kaufbarkeit: Ein Produkt ohne Datei und ohne Lizenzschlüssel ist nicht kaufbar, eines mit Schlüsseln nur, solange einer frei ist.
- Belegnummer `<Jahr>-<laufende Nummer>`, zum Beispiel `2026-000123`.

### Datenmodell (Migrationen `20261212100000_checkout`, `20261212110000_gast_kaufschluessel`, `20261212120000_bestellung_ohne_checkout`)

- **`orders`:** Beitrag, Produkt oder Trinkgeld; Käuferin oder Käufer, Betrag, Währung, Checkout bei Stripe, Stand, Belegnummer, Sprache, Nachricht, Hash des Kaufschlüssels. Die Datenbank prüft Preis und Betrag, die erlaubten Zustandswechsel, unveränderliche Felder, dass eine bezahlte Bestellung genau eine Buchung in der Höhe des Betrags und genau eine Berechtigung hat, und dass sie höchstens einen Lizenzschlüssel hält.
- **Belegnummern** lückenlos je Jahr über die ganze Plattform: ein Zähler je Jahr in einer eigenen Tabelle, dessen Zeile bis zum Ende der Transaktion gesperrt bleibt; eine zurückgerollte Vergabe gibt ihre Nummer zurück. Nur eine bezahlte Bestellung bekommt eine Nummer, und nie zwei.
- **`orders.ts`** im db-Modul, mit Mandantenfilter: eröffnen (reserviert den ältesten freien Lizenzschlüssel), Checkout anhängen, bezahlen in einer Transaktion mit Buchung (`postJournalWith`) und Berechtigung, beenden (gibt den Schlüssel frei), Belegnummer, Versandmarke der E-Mail, `paidOf` für die Bibliothek.
- Eine Bestellung darf ohne Checkout fehlschlagen; der stündliche Zahlungs-Sweep beendet Bestellungen, die nach 15 Minuten keinen Checkout haben.
- **Aus früheren Abschnitten nachgezogen:** Der Produkt-Editor behält verkaufte und reservierte Lizenzschlüssel. Der Papierkorb entfernt Gekauftes nicht endgültig (F-59). Die Kontolöschung leert Trinkgeld-Nachrichten und Gast-Adressen. Der Datenexport enthält `purchases.json`.

### Anbieter (`packages/payments`)

- `createCheckout`: Checkout Session mit `ui_mode: embedded_page`, Rückkehr nur wenn nötig (TWINT), Preis inklusive Steuer (`tax_behavior: inclusive`, F-56), Stripe Tax schaltbar (`STRIPE_TAX`, aus), Ablauf nach `CHECKOUT_EXPIRY_MINUTES` (lokal 60; mindestens 30, die Untergrenze von Stripe), `integration_identifier`, Idempotenz-Schlüssel aus der Bestellung. Keine `payment_method_types`: welche Zahlungsarten erscheinen, steuert das Stripe-Dashboard.
- `retrieveCheckout`: liest die Session mit Zahlung, Belastung und Balance Transaction. Die Zahlungsgebühr kommt aus der Balance Transaction und wird in die Währung der Zahlung umgerechnet (F-52).
- `ORDER_EVENTS_CHANNEL` und das Format der Meldung (nur IDs).

### Worker (`apps/worker/src/checkout.ts`)

- Die vier Ereignisse `v1.checkout.session.completed`, `…async_payment_succeeded`, `…async_payment_failed` und `…expired` kommen «thin»; der Worker liest die Session jedes Mal frisch bei Stripe.
- **Bezahlt:** Bestellung bezahlen (Buchung, Berechtigung), Gast-Konto anlegen oder finden (F-55), «bezahlt» über Redis melden, Überweisung an den Creator planen (Abschnitt 18), Belegnummer vergeben, Kaufbestätigung einmal senden.
- **SEPA:** erst «in Bearbeitung», dann bezahlt oder fehlgeschlagen. **Abgelaufen:** Bestellung beenden, Lizenzschlüssel frei.
- Was nicht stimmt (Betrag, Währung, beendete Bestellung, Gebühren grösser als der Anteil), bleibt mit Grund im Ereignis stehen und wird als Fehler geloggt; nichts wird gebucht.

### API

- `POST /v1/creators/:creatorId/checkout` für Beitrag, Produkt und Trinkgeld: prüft Seite (veröffentlicht), Preis, Betrag, Nachricht und Rücksprung-Adresse, legt die Bestellung an und öffnet den Checkout. Gäste mit E-Mail und «mindestens 16», Angemeldete mit ihrer Konto-Adresse. Das Team kauft nicht auf der eigenen Seite (`own_page`). Je IP höchstens `CHECKOUTS_PER_IP_PER_HOUR` (30), bis F-19 entschieden ist.
- `GET …/orders/:orderId` (Stand, nach dem Bezahlen mit Lizenzschlüssel und Dateien), `GET …/orders/:orderId/receipt` (Beleg als PDF) und der WebSocket `GET …/orders/:orderId/live`: nur für die Käuferin oder den Browser mit dem Kaufschlüssel, sonst 404. Der Socket nimmt nur Seiten der Plattform an, schickt nur `{ type: 'order', status }` und schaut alle 15 s selbst nach.
- `GET /v1/me/orders` (Käufe für die Bibliothek) und `files` je gekauftem Produkt in `/v1/me/library`.
- `GET /v1/pages/:address/posts/:postId`: ein Beitrag so, wie die Zugriffsprüfung ihn dieser Person zeigt; damit öffnet die Seite den gekauften Beitrag ohne Neuladen.
- Die eine Zugriffsprüfung kennt neben «angemeldet» und «anonym» den «Gast mit Kauf». Der Kaufschlüssel ist ein HttpOnly-Cookie der Plattform-Domain; gespeichert wird nur sein SHA-256.
- Beleg-PDF mit pdfkit, A4, mit Instrument Sans und Instrument Serif (OFL) aus `apps/api/assets/fonts/`; bei gleichen Daten bytegleich. Fehlt die Ausstellerin (`RECEIPT_ISSUER_NAME`), antwortet die Route mit 503.
- Mandantenmatrix mit allen neuen Routen: 194 Fälle grün.

### Web

- **Kaufdialog** (`Purchasing.tsx`, Helfer in `purchase.ts` und `order-follow.ts`): Schritt «Angaben» (Betrag, E-Mail, Alter, Nachricht; Fehler am Feld mit Fokus), Schritt «Zahlung» mit Stripes eingebettetem Checkout, Schritt «Ergebnis» (freigeschaltet, gekauft mit Dateien und Schlüssel, Trinkgeld angekommen, Zahlung unterwegs, fehlgeschlagen, abgelaufen). Stripe.js lädt erst beim Schritt «Zahlung».
- **Freischalten ohne Neuladen:** Die Seite folgt der Bestellung über den WebSocket, ohne Socket durch Nachschauen alle 5 s. Ist sie bezahlt, holt sie den Beitrag neu, und «Beitrag ansehen» bringt ihn in den Blick. Nach TWINT kehrt der Fan auf dieselbe Seite zurück, und der Dialog nimmt die Bestellung wieder auf (Vorschlag F-16). Bleibt die Bestellung 15 s offen, fragt der Dialog: «Das dauert länger als üblich. Hast du die Zahlung abgebrochen? …»
- **Bibliothek:** Karte «Käufe» mit allem Bezahlten, neueste zuerst, mit Beleg und Lizenzschlüssel zum Kopieren; gekaufte Produkte zeigen ihre Dateien.
- Nur die veröffentlichte Seite verkauft; in der Vorschau von «Mein Bereich» bleiben die Knöpfe deaktiviert. Ausverkaufte Produkte zeigen «Ausverkauft».

### Browser-Tests mit Stripe-Ersatz

- **Ersatz für die Stripe-API** (`apps/api/test/e2e-stripe.ts`, aus Abschnitt 18 erweitert): legt Checkout Sessions an und prüft dabei Modus, `ui_mode`, Posten, Rücksprung und Ablauf; liest sie mit den Erweiterungen, die der Worker verlangt (Zahlung, Belastung, Balance Transaction mit Gebühr). Über Test-Endpunkte bezahlt er eine Session (Karte, TWINT, Lastschrift), lässt eine Lastschrift ankommen oder eine Session ablaufen und schickt dann das signierte «thin»-Ereignis an `/webhooks/stripe`. So läuft der ganze Weg vom Webhook über Worker, Redis und WebSocket bis in den Browser.
- **Ersatz für Stripe.js** (`apps/web/e2e/support/stripe-js.ts`): Der Test leitet `https://js.stripe.com/**` auf ein kleines Skript um, das `Stripe(key)` mit `createEmbeddedCheckoutPage` nachbildet und statt Stripes Formular drei Testknöpfe zeigt. Das Produkt lädt Stripe.js wie in Produktion über `@stripe/stripe-js`.

## Fehler, die beim Prüfen gefunden wurden

1. **Der Beleg fehlte im Dialog «Freigeschaltet».** Der Worker meldet «bezahlt» gleich nach der Buchung, die Belegnummer folgt einen Moment später. Der Dialog hatte zu diesem Zeitpunkt aufgehört nachzuschauen. Jetzt schaut er nach «bezahlt» bis zu zehnmal im Abstand von einer Sekunde nach der Nummer (`receiptLooks`, Unit-Test dazu).
2. **Der erste Fokus im Kaufdialog lag auf «Schliessen»** statt auf dem ersten Feld wie in den anderen Dialogen. Jetzt beginnt der Dialog beim Betrag oder bei der E-Mail.
3. **Die Begrenzung je IP schlug in den Browser-Tests zu,** nach mehreren Läufen innerhalb einer Stunde («Zu viele Versuche in kurzer Zeit»). Die Konfiguration der Browser-Tests hebt sie jetzt an wie die anderen Begrenzungen; geprüft wird sie im API-Test.
4. **`twintAccepts` in `domain` hatte keinen Nutzer.** Stripe zeigt TWINT nur bei Preisen in CHF, und die Preisgrenzen von Aera (1 bis 999) liegen innerhalb der Grenzen von TWINT. Die Regel ist entfernt.
5. **Der Satz zur Lastschrift war beim Trinkgeld falsch gebaut** («Sobald das Geld da ist, kommt dein Trinkgeld an und schicken dir eine E-Mail»), auf Deutsch und auf Englisch. Gefunden auf dem Foto; jetzt hat jede Art ihren ganzen Satzteil mit «wir».
6. Fehler in den Tests selbst: Ein angemeldeter Fan sieht bei festem Preis keinen Schritt «Angaben»; Node löst `*.aera.localhost` nicht auf (die Tests holen Beleg und Datei über die Plattform-Adresse); zwei Schaltflächen «Schliessen»; das geschützte Leerzeichen im Betrag der E-Mail.

## Tests

| Bereich | Neue Tests | Ergebnis |
| --- | --- | --- |
| Regeln `payments/checkout.test.ts` (Stand und Ereignisse, Betrag bei festem und freiem Preis, Trinkgeld, Nachricht, Kaufbarkeit, Belegnummer); `access/decide.test.ts` (Gast mit Kauf) | 16 und 1 | Paket domain: 356 von 356 bestanden |
| Datenbank `orders.test.ts` (eröffnen, Lizenzschlüssel auch parallel, Checkout notieren, bezahlen mit Buchung und Berechtigung einmal, Gast-Konto, beenden, Prüfungen der Datenbank, Belegnummern ohne Lücke auch parallel, Papierkorb, Kontolöschung) | 33 | Paket db: 334 von 334 bestanden (im ersten Lauf 1 fehlgeschlagen, siehe unten) |
| Anbieter `stripe.test.ts` (Checkout Session anlegen und lesen, Gebühr in der Währung der Zahlung), `order-events.test.ts`, `sandbox.test.ts` | 9, 2 und 1 | Paket payments: 34 bestanden, **2 übersprungen** (die beiden Sandbox-Tests ohne Schlüssel, F-26) |
| Zugriff `access-control.test.ts` (Gast mit Kauf: nur mit dem Schlüssel, nur Bezahltes, nur innerhalb der Tage, nie Team; Einstellung der Plattform) | 8 | Paket access: 62 von 62 bestanden |
| API `checkout.test.ts` (Checkout für Beitrag, Produkt und Trinkgeld, Gast, Grenzen, Bestellstand, Beleg, Lizenzschlüssel, Dateien, Kaufschlüssel, WebSocket), `receipt.test.ts`, `order-follow.test.ts`, `order-events.test.ts`, dazu `library`, `offers`, `posts` | 31, 4, 8, 3 und 3 | API: 602 von 602 bestanden |
| Mandantenmatrix mit den neuen Routen (Checkout, Bestellstand, Beleg, WebSocket, Beitrag einzeln) und zwei Bestellungen von A; nach allen Proben sind beide unverändert | 1 | 194 von 194 bestanden |
| Worker `checkout.test.ts` (Erfüllung aus den vier Ereignissen, Gast, Trinkgeld, Lastschrift, Ablauf, Wiederholung, Fälle für eine Person), dazu `payments` und `data-export` | 27, 1 und 1 | worker: 141 von 141 bestanden |
| Konfiguration (Kauf-Einstellungen, Ausstellerin in Produktion), E-Mail (Kaufbestätigung) | 4 und 5 | config 41, email 48; alle bestanden |
| Web `purchase.test.ts` (Formular, Fehler am Feld, Betrag), `order-follow.test.ts` (WebSocket, Nachschauen, Belegnummer, Rückkehr nach TWINT), `library/model.test.ts` | 16, 9 und 2 | Web: 219 von 219 bestanden |

**Lauf über alle Pakete** (`pnpm turbo run test lint --concurrency=1 --force --continue`): 27 von 28 Aufgaben erfolgreich, **1983 Tests bestanden, 1 fehlgeschlagen, 2 übersprungen.** Lint lief in allen Paketen ohne Befund.

- **Fehlgeschlagen:** db › «the trash and a deletion › keeps what someone bought or started to buy, and its files». Der Test legte eine Datei mit einem Upload-Ablauf zur festen Testzeit (heute 09:00 UTC) plus eine Stunde an, ihren Anfang aber zur echten Zeit der Datenbank. Seit 10:00 UTC lehnte die Datenbank die Zeile zu Recht ab (`media_upload_expiry_after_start`). Ein Fehler im Test, nicht im Produkt: Er setzt jetzt beide Zeiten aus seiner eigenen Uhr. Die übrigen Tests von Abschnitt 19 mit festen Zeiten habe ich auf dasselbe Muster geprüft; sie setzen den Anfang selbst oder hängen nicht an der echten Zeit.
- **Danach** liefen die geänderten Pakete einzeln nochmals: db 334 von 334, access 62 von 62, api 602 von 602, worker 141 von 141. Zusammen mit den unveränderten Paketen sind das **1986 Tests bestanden, 2 übersprungen.** Darin auch ui 63, i18n 11, storage 33, media 7 und cron 35.
- **Drei Tests kamen für die Abdeckung dazu** (siehe unten): Der Worker versucht es erneut, wenn das Notieren des Checkouts an der Datenbank scheitert; der WebSocket überhört, was die Seite sendet; die Zugriffsprüfung der Plattform nimmt die Tage des Gastkaufs aus der Einstellung.

Was die BAUPLAN-Tests verlangen:

- **Ende-zu-Ende im Stripe-Testmodus je Zahlungsart:** **nicht gelaufen** (F-26). Statt dessen der ganze Weg gegen die beiden Ersatz-Server, siehe «Ende-zu-Ende».
- **Zeit vom Zahlungsabschluss bis zum Zugriff unter 5 s:** im Browser 117 bis 766 ms über alle Läufe (Karte 117 bis 349 ms, TWINT mit Rückkehr 210 bis 766 ms); in der API kommt «bezahlt» über den WebSocket in weniger als 5 s an («tells the buyer at once that the order is paid, then ends»).
- **Beleg:** `receipt.test.ts` prüft Inhalt, Sprache, Zahlart und Posten; das PDF ist eine A4-Seite mit den Instrument-Schriften und bei gleichen Daten bytegleich. Die API gibt den Beleg nur der Käuferin und dem Browser mit dem Kaufschlüssel. Die Datenbank vergibt Nummern ohne Lücke, auch bei vielen gleichzeitigen Bestellungen und Wiederholungen. Im Browser wird das PDF heruntergeladen (Status 200, `application/pdf`).
- **Kontobuch ergibt null:** Die Buchung einer Bestellung ergibt null und zeigt den Bruttobetrag auf dem Saldo bei Stripe («books the payment, grants the post and closes the order in one go»); die Datenbank lehnt eine bezahlte Bestellung ohne passende Buchung ab. Der Worker bucht Trinkgeld zum Satz für Trinkgeld und alles andere zum Standardsatz, ohne Steuer, und einmal, wie oft und in welcher Reihenfolge die Ereignisse auch kommen. Die Eigenschaftstests aus Abschnitt 18 («ergibt null für beliebige Beträge») gelten weiter.
- **Abdeckung über 90 %:** siehe Tabelle.

**Abdeckung** (Anweisungen / Zweige / Funktionen / Zeilen):

| Paket | Anweisungen | Zweige | Funktionen | Zeilen |
| --- | --- | --- | --- | --- |
| domain | 98.88 % | 98.44 % | 98.76 % | 98.99 % |
| db | 98.51 % | 94.87 % | 98.73 % | 98.62 % |
| payments | 99.3 % | 99.37 % | 100 % | 99.25 % |
| access | 99.24 % | 97.34 % | 100 % | 100 % |
| api | 98.72 % | 94.48 % | 99.05 % | 99.39 % |
| worker | 98.06 % | 93.63 % | 96.49 % | 98.45 % |
| config | 99.38 % | 94.8 % | 100 % | 100 % |
| email | 100 % | 97.93 % | 100 % | 100 % |
| web | 99 % | 97.86 % | 97.54 % | 99.27 % |

Die Dateien dieses Abschnitts einzeln:

- domain `payments/checkout.ts` 100; `access/decide.ts` 95.34 / 95.45 / 100 / 94.59.
- db `orders.ts` 100 / 98.03 / 100 / 100; `trash.ts` 100; `deletion.ts` 100 / 96.66 / 100 / 100.
- payments `stripe.ts` 99.18 / 99.29 / 100 / 99.13; `order-events.ts` und `provider.ts` 100.
- access `access-control.ts` 99.56 / 98.45 / 100 / 100; `platform.ts` 100 (vorher 83.33 % der Zweige).
- API `routes/checkout.ts` 96 / 91.17 / 100 / 97.76; `routes/order-live.ts` 97.77 / 90.9 / 93.33 / 97.5 (vorher 86.66 % der Funktionen); `order-follow.ts`, `receipt.ts`, `auth/purchase-key.ts` 100; `purchases.ts` 100 / 93.33 / 100 / 100; `order-events.ts` 96.66 / 91.66 / 100 / 100; `routes/library.ts` 98.49 / 94.49 / 97.29 / 99.43; `routes/posts.ts` 98.9 / 94.91 / 100 / 100.
- worker `checkout.ts` 96.85 / 90.9 / 100 / 98.23 (vorher 89.89 % der Zweige).
- Web `order-follow.ts` und `purchase.ts` 100.

Alle Dateien dieses Abschnitts liegen bei mindestens 90 %. Die Zweige, die in `worker/checkout.ts` und `routes/checkout.ts` noch fehlen, sind Schutzfälle, die die Datenbank schon ausschliesst (zum Beispiel eine bezahlte Bestellung ohne Käuferin). Unter 90 % liegen zwei Dateien aus früheren Abschnitten, die dieser Abschnitt nicht geändert hat: access `resolvers.ts` (88.46 % der Zweige, zuletzt geändert in Abschnitt 14) und db `exports.ts` (88.46 % der Anweisungen, Abschnitt 15).

**Ende-zu-Ende** (`apps/web/e2e/kauf.spec.ts`, bei 390 und 1440 px), lokal nur Chromium, gegen den Ersatz für die Stripe-API und für Stripe.js:

1. **Ein Gast schaltet einen Beitrag mit Karte frei, ohne Neuladen:**
   - Vorher zeigt die Seite den freien Teil und «Einzeln für CHF 3»; der gesperrte Teil steht nicht im HTML.
   - Dialog «Beitrag freischalten» mit «Du bezahlst CHF 3.»; axe.
   - Ohne Angaben: «Gib deine E-Mail-Adresse ein.» mit Fokus und `aria-invalid`; eine falsche Adresse: «Diese E-Mail-Adresse stimmt nicht. Prüfe sie.»
   - Stripe.js lädt erst mit «Weiter zur Zahlung»; der Checkout hat CHF 3.00 und die Adresse des Gasts.
   - Bezahlt: Der Beitrag öffnet sich hinter dem Dialog in weniger als 5 s; der Dialog «Freigeschaltet» bietet den Beleg (PDF, Status 200); axe.
   - «Beitrag ansehen» schliesst den Dialog und bringt den Beitrag in den Blick, mit Fokus; die Seite wurde nicht neu geladen.
   - Nach dem Neuladen sieht derselbe Browser den Beitrag weiter. Die Kaufbestätigung (Mailpit) nennt Beitrag, Betrag und den Link zur Bibliothek.
2. **Ein angemeldeter Fan kauft ein Produkt mit TWINT:**
   - Bei festem Preis öffnet der Dialog direkt bei der Zahlung, ohne E-Mail-Feld; axe.
   - TWINT verlässt die Seite; Stripe schickt den Browser zurück, und der Dialog «Danke für deinen Kauf» kommt in weniger als 5 s, mit Download (PDF, Status 200), Lizenzschlüssel, «Schlüssel kopieren» und Beleg; axe. Stripe.js lädt nach der Rückkehr nicht nochmals.
   - Schliessen räumt die Adresse auf (`?order=` ist weg).
   - Die Bibliothek zeigt das Produkt mit Datei und den Kauf mit Betrag, Beleg und Schlüssel; axe.
3. **Ein Trinkgeld mit Nachricht kommt an, sobald das Geld da ist:**
   - Eigener Betrag mit Fokus, «Von CHF 1 bis CHF 999.»; leer und zu hoch mit Fehlermeldung; axe. Betrag und Nachricht gehen so an die API.
   - Lastschrift: «Deine Zahlung ist unterwegs»; axe. Die Seite folgt der Bestellung über einen WebSocket **auf ihrer eigenen Adresse**, den Next.js an die API weiterleitet. Kommt das Geld an, hört sie «bezahlt» darüber, und der Dialog sagt «Dein Trinkgeld ist angekommen.»
   - Ein zweites Trinkgeld läuft ab, ohne bezahlt zu werden; die Bibliothek listet nur das angekommene, mit CHF 7.50.
4. **Der Creator kauft nicht auf der eigenen Seite:** Beim Trinkgeld sagt der Dialog «Das ist deine eigene Seite. Hier kaufst du nichts.»; in der Vorschau von «Mein Bereich» sind Trinkgeld und «Kaufen» deaktiviert.

**Läufe lokal** (nur Chromium installiert; Firefox und WebKit laufen in der CI):

- `kauf.spec.ts` mit `next dev`: 8 von 8 bestanden, mehrmals, zuletzt nach der Korrektur des Lastschrift-Satzes (31 s; Zugriff Karte 244 und 236 ms, TWINT 678 und 588 ms).
- `kauf.spec.ts` gegen den gebauten Web-Server (`next build` und `next start`), um die Weiterleitung des WebSockets in Produktion zu prüfen: erst **6 von 8, 2 fehlgeschlagen** bei 390 px mit «Zu viele Versuche in kurzer Zeit» (Fehler 3 oben); nach der Behebung **8 von 8 bestanden** (22.9 s; Karte 229 und 248 ms, TWINT 323 und 210 ms).
- **Ganze Suite, 390 und 1440 px: 144 von 144 bestanden** (5.3 Minuten). Danach änderten sich nur noch die entfernte Regel `twintAccepts` (ohne Nutzer) und der Lastschrift-Satz; `kauf.spec.ts` und die Fotos liefen danach nochmals durch.
- **Fotos** (`pnpm --filter @aera/web report:photos kauf`): 2 von 2 bestanden.

**CI:**

- **Lauf 48967643295 auf `4041261`: erfolgreich** (26 Minuten).
- Job «Lint, types, tests»: Formatierung, Lint, Typprüfung, Unit- und Integrationstests, Build und Start der gebauten Dienste.
- Ende-zu-Ende-Tests in Chromium, Firefox und WebKit bei 390 und 1440 px (21 Minuten).
- **Zwei Zwischenstände dieses Abschnitts waren rot**; beides ist im Commit `4041261` behoben:
  - Lauf 48959317665 auf `d9c4e72`: **fehlgeschlagen** in den Ende-zu-Ende-Tests. Dem Web-Server der Tests fehlte `STRIPE_PUBLISHABLE_KEY`.
  - Lauf 48963864978 auf `ab713eb`: **fehlgeschlagen** in den Unit- und Integrationstests. Ein db-Test hing von der Uhrzeit ab.
  - Lauf 48963601199 auf `917f4eb` wurde abgebrochen, weil der nächste Push ihn ersetzte.
- Auch die CI prüft gegen den lokalen Stripe-Ersatz, nicht im Stripe-Testmodus (F-26).

## Ansichten im Browser (390 und 1440 px)

Die Bilder liegen in `docs/berichte/bilder/19-checkout/`. Neu erzeugen mit `pnpm --filter @aera/web report:photos kauf`. Der Kauf hat keine Vorlage (F-06), und die Kaufknöpfe der Vorlage zeigen nur einen Hinweis; die Bilder zeigen deshalb nur Aera. Beispiel ist eine Musik-Seite mit einem Beitrag zu CHF 3, dem Produkt «Notenheft» zu CHF 12 mit Datei und Lizenzschlüsseln und dem Trinkgeld-Abschnitt.

| Ansicht | Bilder |
| --- | --- |
| Kaufdialog eines Gasts (E-Mail, «mindestens 16») | `kaufdialog-gast-1440-aera.jpg`, `kaufdialog-gast-390-aera.jpg` |
| Schritt «Zahlung» | `zahlung-1440-aera.jpg`, `zahlung-390-aera.jpg` |
| Dialog «Freigeschaltet» mit Beleg | `freigeschaltet-1440-aera.jpg`, `freigeschaltet-390-aera.jpg` |
| Der Beitrag offen auf der Seite, ohne Neuladen | `beitrag-offen-1440-aera.jpg`, `beitrag-offen-390-aera.jpg` |
| Produkt gekauft (TWINT): Datei, Lizenzschlüssel, Beleg | `produkt-gekauft-1440-aera.jpg`, `produkt-gekauft-390-aera.jpg` |
| Trinkgeld mit eigenem Betrag und Nachricht | `trinkgeld-1440-aera.jpg`, `trinkgeld-390-aera.jpg` |
| Trinkgeld per Lastschrift: «Deine Zahlung ist unterwegs» | `trinkgeld-unterwegs-1440-aera.jpg`, `trinkgeld-unterwegs-390-aera.jpg` |
| Bibliothek mit der Karte «Käufe» (ganze Seite) | `bibliothek-kaeufe-1440-aera.jpg`, `bibliothek-kaeufe-390-aera.jpg` |
| Beleg als PDF und als Bild der ersten Seite | `beleg.pdf`, `beleg-aera.jpg` |

- **Dialoge:** Karte, Ecke, Titel und Schaltflächen wie die übrigen Dialoge aus den Vorlagen («Stufe», «Produkt», «Melden»). Auf dem Handy reicht der Dialog fast über die ganze Breite, und die Schaltflächen stehen untereinander. Eine lange E-Mail-Adresse wird im Feld abgeschnitten, nicht umbrochen.
- **Schritt «Zahlung»:** Wo in Produktion Stripes Formular steht, zeigt der Ersatz für Stripe.js drei Testknöpfe («Mit Karte bezahlen (Test)» usw.). Wie Stripes Formular im Dialog aussieht, zeigt erst der Testmodus (F-26).
- **Beitrag offen:** Die Milchglas-Fläche ist weg, der gesperrte Teil steht da; die Seite wurde nicht neu geladen.
- **Bibliothek:** Die Karte «Käufe» folgt dem Aufbau der bestehenden Bibliothek (Abschnitt 15): Titel, Seite, Datum, Betrag rechts, Beleg mit Nummer, Lizenzschlüssel mit «Schlüssel kopieren».
- **Beleg:** `beleg-aera.jpg` ist mit `pdftoppm` aus `beleg.pdf` gemacht. Die Ausstellerin heisst lokal «Aera (lokal)»; Name, Adresse und MWST-Nummer kommen in Produktion aus der Konfiguration (F-57).
- Nach der Rückkehr von TWINT liegt der Fokus auf «Schliessen» des Dialogs «Danke für deinen Kauf», deshalb der Fokusring im Bild. Das ist gewollt: Der Dialog hat kein Feld, und «Schliessen» ist der erste bedienbare Punkt.

## Entscheidungen in diesem Abschnitt

Keine davon greift einer offenen Frage vor; jede lässt sich ändern.

- **Gebaut wie vorgeschlagen:** F-14 (Kästchen «mindestens 16»), F-16 (Rückkehr zur selben Stelle), F-55 (Kauf gehört dem Konto der E-Mail, Kaufschlüssel im Browser, `GUEST_PURCHASE_DAYS` = 30), F-56 (Endpreise, Stripe Tax aus), F-57 (Ausstellerin aus der Konfiguration, Nummer je Jahr), F-58 (Nachricht bis 200 Zeichen, nur für das Team).
- **Abweichung von F-55, Punkt 3:** Die E-Mail nach dem Kauf führt zur Bibliothek; dort meldet sich die Person wie sonst mit dem E-Mail-Link an. Ein Link, der direkt anmeldet, wäre in einer E-Mail, die man aufbewahrt und weiterleitet, eine dauerhafte Anmeldung. In F-55 nachgetragen.
- **Belegnummer nach der Buchung:** Die Meldung «bezahlt» geht vor Beleg und E-Mail hinaus, damit der Zugriff nicht auf das PDF wartet.
- **Begrenzung je IP** (`CHECKOUTS_PER_IP_PER_HOUR`, 30) als Notbehelf, bis der Bot-Schutz entschieden ist (F-19).
- **Neue Texte ohne Vorlage** (F-06): alle Texte des Kaufdialogs, der Karte «Käufe», des Belegs und der Kaufbestätigung; alle englischen Texte (F-27).

## Was nicht gebaut ist, und warum

- **Ende-zu-Ende im Stripe-Testmodus je Zahlungsart** (BAUPLAN-Test): kein Schlüssel, `api.stripe.com` und `js.stripe.com` gesperrt (F-26). Statt dessen der ganze Weg gegen die beiden Ersatz-Server. Ob Apple Pay, Google Pay und TWINT bei Stripe erscheinen, zeigt erst der Testmodus.
- **Bot-Schutz im Checkout:** F-19.
- **Herkunft am Kauf** (W-3): F-48.
- **Widerrufshinweis** vor dem Kauf digitaler Inhalte: F-17.
- **Steuerzeile auf dem Beleg:** F-56.
- **Zugang zu gelöschten Käufen:** F-59.
- **Die Nachricht zum Trinkgeld anzeigen:** Sie ist gespeichert, aber noch nirgends zu sehen. Das Team sieht sie mit Abschnitt 23 in den Einnahmen (F-58); die Kontolöschung leert sie schon jetzt.
- **Verkauf von Stufen** und damit «Eine Stufe mit Verkäufen löscht auch das Onboarding nicht mehr» sowie das Offline-Nehmen mit laufenden Mitgliedschaften (F-13): mit Abschnitt 20.

## Was offen bleibt

- F-13, F-14, F-16, F-17, F-19, F-26, F-48 und F-55 bis F-59.
- Die Prüfung im Stripe-Testmodus je Zahlungsart, sobald es einen Testschlüssel gibt und das Netz `api.stripe.com` und `js.stripe.com` zulässt (F-26). Erst sie zeigt, ob Apple Pay, Google Pay und TWINT im eingebetteten Checkout erscheinen und wie Stripes Formular im Dialog aussieht.
- Die Nachricht zum Trinkgeld im Studio zeigen (Abschnitt 23, F-58).
- Zwei Dateien aus früheren Abschnitten unter 90 %: access `resolvers.ts` (Zweige) und db `exports.ts` (Anweisungen). Sie stammen aus Abschnitt 14 und 15; ich bringe sie mit dem nächsten Abschnitt, der sie ändert, über 90 %.
