# Baubericht Abschnitt 18: Zahlungsschicht, Stripe Connect, Webhooks, Auszahlung

**Datum:** 12.12.2026
**Stand:** gebaut und lokal geprüft, gegen einen nachgebauten Stripe-Server und einen lokalen Stripe-Ersatz. Die **Prüfung im Stripe-Testmodus ist nicht gelaufen**: Es gibt keinen Testschlüssel, und das Netz dieser Umgebung lässt `api.stripe.com` nicht durch (F-26). In der CI grün (Lauf 48944433131 auf `4a072f6`). Haltepunkt B ist für Abschnitt 18 aufgehoben (Freigabe vom 12.12.2026).

Gebaut gegen PRD ON-10 (Auszahlung als Voraussetzung für bezahlte Angebote), A-1 (Stand der Identitätsprüfung bei Stripe), ST-5 (Saldo, Auszahlungsplan), Abschnitt 9 (Zahlungen, Plattformgebühr, Zahlungsgebühr ohne Aufschlag) und Abschnitt 11 (Webhooks); dazu F-09 (Konto unter 18 auf die erziehungsberechtigte Person). Die Vorlage «Mein Bereich» gibt den Checklistenpunkt «Auszahlung einrichten» mit seinem Dialog und im Studio den Bereich «Einnahmen» mit dem Auszahlungsrhythmus vor; der Rhythmus folgt der PRD (täglich, wöchentlich, monatlich). Der Abschnitt ging in zwei Commits: Teil 1 (`6a9c2d9`) das Backend, Teil 2 die Oberfläche, die Support-Ansicht, Bericht und Bauplan.

## Kurz

- **Auszahlungskonto bei Stripe:** Accounts v2 mit der Konfiguration «recipient», getrennte Belastungen und Überweisungen (Aera belastet den Fan und überweist den Anteil). Die Angaben und das Bankkonto gibt die Person bei Stripe ein; Aera sieht das Bankkonto nie. Unter 18 lautet das Konto auf die erziehungsberechtigte Person, erst nach ihrer Zustimmung (F-09).
- **Checkliste:** Der Punkt «Auszahlung einrichten» ist bedienbar. Er ist erledigt, sobald Stripe Überweisungen auf das Konto zulässt. Damit gehen Seiten mit bezahlten Angeboten und Seiten unter 18 live; die Prüfung beim Veröffentlichen bleibt die eine aus der Checkliste.
- **Studio › Einnahmen:** Band «Die Auszahlung ist noch nicht eingerichtet …» mit «Auszahlung einrichten», Kennzahlen, Auszahlungskonto mit Stand und Land, Rhythmus (täglich, wöchentlich montags, monatlich am 1.), Liste der Auszahlungen und «Bei Stripe ansehen».
- **Webhook** `/webhooks/stripe`: Signatur prüfen, Ereignis einmal speichern, im Worker verarbeiten. Doppelte und vertauschte Zustellung ändern nichts.
- **Kontobuch:** Buchungssätze für Zahlung, Zahlungsgebühr, Steuer, Plattformgebühr und Creator-Anteil sowie für die Überweisung. Jeder Satz ergibt null (Eigenschaftstests).
- **Überweisungen** an das Konto des Creators, für neue Creator 7 Tage später (F-51), mit Idempotenz-Schlüssel, Nachlauf und täglichem Abgleich mit Stripe.
- **Support (A-1):** Die Support-Ansicht zeigt je Seite das Auszahlungskonto mit dem Stand der Identitätsprüfung bei Stripe, Land, Inhaber, Frist und den Gründen von Stripe.
- **Nicht gelaufen:** die Prüfung im Stripe-Testmodus (F-26). **Nicht gebaut:** Stripe Tax und Radar (kommen mit dem Checkout in Abschnitt 19), der Weg nach einer Ablehnung durch Stripe (F-53).

## Was gebaut ist

### Regeln (`packages/domain/src/payments/`)

- **`postings.ts`:** Buchungssatz einer Zahlung mit den Zeilen `processor_balance` (Soll, Brutto), `payment_fee`, `tax_payable`, `platform_fee` und `creator_payable`. Nullbeträge fallen weg; der Creator-Anteil wird aus den Teilen gerechnet, nie übernommen. Eine Zahlung, deren Gebühren dem Creator nichts lassen, wird abgelehnt. Satz der Überweisung: `creator_payable` an `processor_balance`. Die Plattformgebühr ist ein Anteil in Basispunkten vom Betrag ohne Steuer, kaufmännisch gerundet (`platformFeeOf`; F-28). Die Zahlen des Studios (Brutto, Gebühren, Netto) kommen nur aus Zahlungsbuchungen (Kriterium 8).
- **`payouts.ts`:** Stand des Kontos in einem Wort (`incomplete`, `verifying`, `active`, `restricted`, `rejected`), wann der Punkt der Checkliste erledigt ist, wer Inhaber eines neuen Kontos ist (unter 18 die erziehungsberechtigte Person), wann der Creator mit 18 ein eigenes Konto braucht, der nächste Auszahlungstag in Zürich und der Tag, an dem ein Anteil überwiesen wird (neu: 7 Tage später, innerhalb von 90 Tagen nach der ersten Zahlung; F-51).

### Datenmodell (Migrationen `20261212050000_zahlungen`, `20261212060000_auszahlung_nachfolge`)

- **`payout_accounts`:** Konto bei Stripe je Creator, mit Inhaber (`creator` oder `guardian`), Zustimmung, Land, den Fähigkeiten «Überweisungen» und «Auszahlungen», Frist, Gründen von Stripe und dem bestätigten Rhythmus. Höchstens ein aktuelles Konto je Creator und daneben höchstens ein Kandidat: das eigene Konto mit 18, das übernimmt, sobald Stripe Überweisungen zulässt (F-09). Ein Konto auf die erziehungsberechtigte Person braucht eine Zustimmung desselben Creators (Check und zusammengesetzter Fremdschlüssel).
- **`stripe_events`:** Eingang der Ereignisse mit Versuchen und Ergebnis (`processed`, `ignored`, `failed`). Die Ereignis-ID ist der Schlüssel; dieselbe Zustellung legt nichts zweimal an.
- **`transfers`:** je Zahlung und Creator höchstens eine Überweisung, mit Fälligkeit, Versuchen, der ID bei Stripe und der Buchung. Ein Trigger stellt sicher, dass sie auf eine Zahlungs- und eine Überweisungsbuchung zeigt.
- **`payouts`** (Auszahlungen auf die Bank, wie Stripe sie meldet; eine Belastung des Bankkontos ist negativ) und **`reconciliations`** (jeder Abgleich mit Befunden).
- `creators.payout_interval` hält den Wunsch des Creators, Standard «wöchentlich» wie in der Vorlage.

### Anbieter-Schnittstelle (`packages/payments`)

- **`PaymentProvider`:** Konto eröffnen, lesen, auflisten; Link zu Stripe (einrichten, ergänzen, Übersicht); Rhythmus lesen und setzen; Überweisung machen, lesen, auflisten; Auszahlungen lesen; Ereignis prüfen und lesen. Fehler kommen als `ProviderError` mit Art (`rejected`, `unavailable`, `idempotency`, …).
- **Stripe-Adapter** (`stripe.ts`), API-Version `2026-11-18.endive`: Accounts v2 mit «recipient», Express-Übersicht für die Person, Gebühren und Verluste trägt die Plattform. Jede schreibende Anfrage hat einen Idempotenz-Schlüssel, den der Aufrufer aus dem ableitet, was er tut. Ereignisse kommen «thin» (nur IDs); wer eines verarbeitet, liest das Objekt neu, darum spielt die Reihenfolge keine Rolle. Ein Live-Schlüssel wird abgelehnt, ausser in Produktion mit `STRIPE_ALLOW_LIVE=true`.
- **Anbieter im Speicher** (`testing.ts`) für die Tests von API und Worker, mit denselben Regeln wie Stripe für Idempotenz und Fehler.
- **Neu in Teil 2:** `STRIPE_API_ENDPOINT` lenkt den Adapter auf einen lokalen Server, nur für die Browser-Tests. Die Konfiguration lehnt es in Produktion und mit einem Live-Schlüssel ab.

### API

- `GET /v1/creators/:id/payouts`: Stand für Checkliste und Studio (Konto, Kandidat, ob bereit, Rhythmus, nächster Auszahlungstag, die letzten 12 Auszahlungen).
- `POST …/payouts/link` mit Land: eröffnet das Konto einmal und gibt den Link zu Stripe zurück. `POST …/payouts/dashboard`: Link zur Übersicht bei Stripe, erst wenn die Angaben gemacht sind. `POST …/payouts/sync`: liest den Stand nach der Rückkehr von Stripe neu und setzt den gewünschten Rhythmus. `PUT …/payouts/interval`: setzt den Rhythmus erst bei Stripe und hält ihn nur, wenn Stripe ihn genommen hat.
- Alles um Geld verlangt den zweiten Faktor. Ein Konto, das Stripe abgelehnt hat, führt zu 409 `payout_account_rejected`; ein neues wird nicht eröffnet (F-53).
- `POST /webhooks/stripe`: prüft die Signatur über den rohen Text, lehnt Ereignisse des anderen Modus ab, speichert und stellt einen Auftrag in die Warteschlange. Fällt die Warteschlange aus, antwortet er trotzdem 200; der Nachlauf findet das Ereignis.
- **Neu in Teil 2:** Die Support-Ansicht `POST /v1/admin/accounts/lookup` liefert je Creator `payout` mit Konto und Kandidat (A-1).
- Mandantenmatrix um 7 Routen erweitert.

### Worker (`apps/worker/src/payments.ts`, Warteschlange `payments`)

- **Ereignisse:** Konto-Ereignisse übernehmen den Stand, den Stripe jetzt meldet, und senden den Rhythmus, wenn Stripe ihn noch nicht hat; mit 18 übernimmt das eigene Konto. Auszahlungs-Ereignisse halten die Auszahlung fest. Überweisungs-Ereignisse markieren eine halb fertige Überweisung als gesendet und buchen sie; eine Rückbuchung wird gemeldet und mit Abschnitt 22 gebucht.
- **Überweisungen** alle 15 Minuten: jede fällige als eigener Auftrag, an das aktuelle Konto, mit dem Schlüssel `transfer/<id>/<Versuch>`. Ist eine Überweisung länger als 23 Stunden fällig, sucht der Worker zuerst bei Stripe, ob es sie schon gibt (Stripe vergisst Schlüssel nach 24 Stunden). Nach 10 Ablehnungen gibt er auf, und eine Person schaut.
- **Nachlauf** stündlich: Ereignisse, deren Auftrag verloren ging, kommen wieder in die Warteschlange, höchstens 24 Versuche.
- **Abgleich** täglich um 4:30 Uhr in Zürich: Konten, Überweisungen und Auszahlungen der letzten 14 Tage gegen Stripe. Was nur nachhinkt, wird nachgeführt; der Rest bleibt als Befund. Laut Bauplan sollte das der Cron-Dienst tun; es läuft im Worker, weil dort der Stripe-Zugang und die Warteschlange sind, als wiederkehrender Auftrag von BullMQ.

### Web

- **Dialog «Auszahlung einrichten»** (`PayoutDialog.tsx`), geöffnet aus der Checkliste oder dem Band im Studio: die drei Punkte der Vorlage, Land des Bankkontos (Schweiz, Deutschland, Österreich aus `PAYOUT_COUNTRIES`), «Bei Stripe einrichten». Ohne zweiten Faktor ein Link zu «Sicherheit». Unter 18 vor der Zustimmung «Zuerst braucht es die Zustimmung von …», danach die Sätze für den gemeinsamen Schritt. Die Schaltfläche heisst je nach Stand «Bei Stripe fortsetzen», «Angaben bei Stripe ergänzen» oder «Angaben bei Stripe ansehen».
- **Rückkehr von Stripe** über `?auszahlung=zurueck` (Stand neu lesen, Meldung, Adresse aufräumen) oder `?auszahlung=erneuern` (abgelaufener Link: neuer Link und weiter zu Stripe).
- **Studio › Einnahmen:** Band, Kennzahl «Nächste Auszahlung» mit Tag und Rhythmus, Zeile «Auszahlungskonto» mit Stand und Land (unter 18 mit «Läuft über deine erziehungsberechtigte Person»), Rhythmus als Auswahl, Liste der Auszahlungen, «Bei Stripe ansehen».
- **Support-Ansicht (A-1):** unter jeder Seite «Auszahlung: Stand · Bankkonto in Land · Inhaber», dazu wenn nötig «Stripe hält die Auszahlungen an die Bank an.», die Frist, die Gründe von Stripe und das eigene Konto ab 18.

### Browser-Tests mit Stripe-Ersatz (`apps/api/test/e2e-stripe.ts`)

Ein kleiner Server, der die Teile der Stripe-API nachbildet, die der Adapter braucht: Konten v2, Links, Rhythmus (`/v1/balance_settings`), leere Listen für Überweisungen und Auszahlungen, Idempotenz je Schlüssel und Stripes Fehlerform. Dazu zwei Seiten an Stelle von Stripe: «Stripe-Einrichtung (Testersatz)» mit «Angaben bestätigen» und «Link ist abgelaufen», und «Stripe-Übersicht (Testersatz)». Er prüft den Schlüssel im Header und antwortet nur auf `sk_test_…`. Die Playwright-Konfiguration startet ihn und setzt `STRIPE_API_ENDPOINT`; die Testschlüssel dort sind keine Geheimnisse. Ein Webhook kommt vom Ersatz nicht; Webhooks prüfen die Tests von API und Worker.

## Fehler, die beim Prüfen gefunden wurden

1. **Der Testschlüssel wurde abgelehnt.** `sk_test_e2e_standin` enthält Unterstriche nach dem Präfix; die Konfiguration erlaubt das nicht, und die API startete im Browser-Test nicht. Der Schlüssel heisst jetzt `sk_test_e2eStandin`.
2. **Alle Browser-Tests scheiterten mit `ENOTFOUND aera.localhost`.** Dem Container fehlte der Eintrag in `/etc/hosts` (ausserhalb des Repositorys). Nachgetragen; die CI setzt denselben Eintrag selbst.
3. **Typfehler im Mandantentest:** Die Stripe-Konfiguration dort kannte `endpoint` noch nicht.
4. **Zweimal «Auszahlung einrichten» im Studio:** im Band und in der Zeile «Auszahlungskonto». Die Zeile zeigt jetzt nur noch Stand und Korrektur; Einrichten ist Sache des Bands.
5. **Die Auswahl im Studio war grösser als in der Vorlage** (52 statt 40 Pixel hoch, grössere Schrift). Angeglichen.
6. **«Bankkonto in Schweiz»:** Die Schweiz braucht im Deutschen den Artikel. Studio und Support schreiben jetzt «in der Schweiz»; gefunden auf den Fotos.
7. **Ein neuer Satz setzte eine Frau voraus:** «Mach diesen Schritt zusammen mit …» ist jetzt neutral. Der Satz der Vorlage «Sie hinterlegt ihre Angaben …» bleibt, bis du entscheidest (F-53, Punkt 5).
8. **A-1 fehlte:** Die Support-Ansicht zeigte das Auszahlungskonto nicht. Nachgebaut (siehe oben).
9. **Der Test «vertauschter Webhook» aus dem Bauplan fehlte.** Die Bauweise deckte es ab (Ereignisse lesen den Stand neu), ein eigener Test nicht. Nachgetragen im Worker.
10. **Der Fokus nach «Mehr laden» ging manchmal verloren** (Studio › Mitglieder, aus Abschnitt 12). Der Fokus wurde im nächsten Bild gesetzt, bevor React die neuen Zeilen gezeichnet hatte; im zweiten Lauf der ganzen Suite schlug der Test darum einmal fehl. Der Fokus folgt jetzt erst, wenn die Zeilen da sind. Dieselbe Lücke hatte das Feld «Land» im neuen Dialog, wenn der Server nach dem Land fragt; auch dort behoben.

## Tests

| Bereich | Neue Tests | Ergebnis |
| --- | --- | --- |
| Regeln `postings.test.ts` (Buchungssätze, Gebühr ohne Steuer, Zahlen des Studios, Eigenschaftstests «ergibt null») | 14 | Paket domain: 311 von 311 bestanden |
| Regeln `payouts.test.ts` (Stand, Inhaber, eigenes Konto mit 18, Auszahlungstag in Zürich, Verzögerung für Neue) | 13 | wie oben |
| Datenbank `payments.test.ts` (Ereignisse einmal, Konten mit Inhaber und Kandidat, Überweisungen einmal auch bei Absturz und parallel, Auszahlungen, Abgleich, Mandantentrennung) | 40 | Paket db: 288 von 288 bestanden |
| Anbieter `stripe.test.ts` gegen einen nachgebauten Stripe-Server, `sandbox.test.ts` gegen die echte Sandbox | 23 und 1 | 23 bestanden, **1 übersprungen** (kein Schlüssel) |
| API `payouts.test.ts` (Konto, zweiter Faktor, unter 18, Rhythmus, Webhook mit Signatur, Modus, Warteschlange weg); Mandantenmatrix; `admin.test.ts` (A-1) | 19; 7 Routen; 1 | API: 526 von 526 bestanden |
| Worker `payments.test.ts` (Ereignisse, vertauschte Reihenfolge, Überweisungen mit Schlüssel und Absturz, Nachlauf, Abgleich, Warteschlange) | 28 | worker: 109 von 109 bestanden |
| Konfiguration (`STRIPE_*`, Gebühren, Länder, F-51, `STRIPE_API_ENDPOINT`), E-Mail | 9 | config 33, email 27; alle bestanden |
| Web `payouts.test.ts` (Schritt, Rückkehr, Konto in Arbeit, Texte zum Stand), `launch.test.ts` | 18 und 1 | Web: 189 von 189 bestanden |

Alle Pakete zusammen (`pnpm turbo run test lint --concurrency=1 --force --continue`): 28 von 28 Aufgaben erfolgreich, **1710 Tests bestanden, 1 übersprungen** (der Sandbox-Test ohne Schlüssel). Darin auch die Pakete ohne Änderung: ui 63, i18n 11, access 56, cron 35, storage 33, media 7. Lint lief in allen Paketen ohne Befund; Prettier über das ganze Repository und die Typprüfung aller Pakete ebenso. Der neue Worker-Test für vertauschte Webhooks kam nach diesem Lauf dazu; er lief im Messlauf der Abdeckung mit (worker 109 von 109).

- **Doppelter Webhook** (BAUPLAN-Test): Die Datenbank legt ein Ereignis einmal an, wie oft es auch kommt («keeps an event once, however often it is delivered»); die API speichert und stellt es einmal in die Warteschlange; der Worker nimmt ein erledigtes Ereignis nicht nochmals («skipped»). Eine Überweisung wird auch dann nur einmal gemacht und gebucht, wenn der Auftrag nach Stripe und vor dem Buchen abbricht.
- **Vertauschter Webhook** (BAUPLAN-Test): Der Worker verarbeitet erst das spätere, dann das frühere Ereignis eines Kontos und endet beim Stand, den Stripe jetzt meldet. Ein Überweisungs-Ereignis, das vor dem Ende des eigenen Auftrags kommt, bucht die Überweisung einmal.
- **Falsche Signatur** (BAUPLAN-Test): Der Adapter lehnt eine falsche Signatur, einen veränderten Text und ein zu altes Ereignis ab; die API antwortet 400 und speichert nichts.
- **Eigenschaftstests:** Die Buchungssätze von Zahlung und Überweisung ergeben für beliebige Beträge, Gebührensätze und Währungen null; die Überweisung gleicht den Creator-Anteil der Zahlung aus.
- **Stripe-Testmodus für die Anmeldung bei Stripe** (BAUPLAN-Test): **nicht gelaufen** (F-26). Statt dessen: der Adapter gegen einen nachgebauten Stripe-Server, der jede Anfrage mit Pfad, Parametern und Schlüssel festhält, und im Browser der lokale Stripe-Ersatz mit dem echten Adapter.

**Abdeckung** (Ziel für Zahlungs- und Zugriffslogik mindestens 90 %):

| Paket | Anweisungen | Zweige | Funktionen | Zeilen |
| --- | --- | --- | --- | --- |
| domain | 98.91 % | 98.45 % | 98.7 % | 99.05 % |
| db | 98.85 % | 94.47 % | 99.14 % | 98.98 % |
| payments | 98.95 % | 99.02 % | 100 % | 98.92 % |
| access | 99.18 % | 97.19 % | 100 % | 100 % |
| api | 98.74 % | 94.73 % | 98.76 % | 99.44 % |
| worker | 98.03 % | 93.67 % | 95.74 % | 98.26 % |
| config | 99.15 % | 92.07 % | 100 % | 100 % |

Die Dateien dieses Abschnitts einzeln (Anweisungen / Zweige / Funktionen / Zeilen): domain `payments/postings.ts` und `payments/payouts.ts` je 100; db `payments.ts` 98.51 / 94.18 / 100 / 99.16; payments `stripe.ts` 98.87 / 98.97 / 100 / 98.83, `provider.ts` 100; API `payouts.ts` 99.02 / 95.83 / 100 / 100, `routes/payouts.ts` 100, `routes/stripe-webhook.ts` 96.15 / 90 / 100 / 96.15, `payment-jobs.ts` 100, `launch.ts` 100 / 90 / 100 / 100; worker `payments.ts` 97.14 / 92.36 / 94.28 / 97.65. Alle über 90 %.

**Ende-zu-Ende** (`apps/web/e2e/auszahlung.spec.ts`, bei 390 und 1440 px), lokal nur Chromium:

1. **Aus der Checkliste:**
   - Ohne zweiten Faktor zeigt der Dialog den Link zu «Sicherheit»; «Später» schliesst ihn.
   - Mit zweitem Faktor die drei Punkte und die Länderwahl; axe. Ohne Land: «Wähle das Land des Bankkontos.» mit Fokus und `aria-invalid`.
   - «Schweiz» führt zum Stripe-Ersatz; dort gibt es genau ein Konto, noch nicht bereit.
   - «Link ist abgelaufen» führt zu einem neuen Link, ohne zweites Konto.
   - «Angaben bestätigen»: Meldung «Auszahlung eingerichtet.», Adresse wieder `/mein-bereich`, der Punkt ist erledigt; axe. Stripe hat das Konto mit «wöchentlich, montags».
   - Im Studio: «Eingerichtet. Bankkonto in der Schweiz.»
2. **Aus dem Studio:**
   - Vorher Band, «Noch nicht eingerichtet.», «Nächste Auszahlung: Offen», «Noch keine Zahlungen»; axe.
   - Über das Band einrichten (Deutschland). Danach kein Band, «Eingerichtet. Bankkonto in Deutschland.», nächste Auszahlung «wöchentlich, montags»; axe.
   - Rhythmus «Monatlich, am 1.»: «Rhythmus gespeichert.»; Stripe hat «monatlich, am 1.»; bleibt nach dem Neuladen.
   - «Bei Stripe ansehen» öffnet die Übersicht mit «Auszahlungsrhythmus: monthly».
3. **Unter 18:**
   - Vor der Zustimmung: «Zuerst braucht es die Zustimmung von Eva Muster. …», keine Schaltfläche; axe.
   - Die erziehungsberechtigte Person stimmt über den Link aus der E-Mail zu (Mailpit).
   - Danach die Sätze für den gemeinsamen Schritt; Österreich; das Konto bei Stripe lautet auf die erziehungsberechtigte Person.
   - Im Studio: «Eingerichtet. Bankkonto in Österreich. Läuft über deine erziehungsberechtigte Person.»
   - In der Support-Ansicht: «Auszahlung: Identität geprüft, Überweisungen möglich · Bankkonto in Österreich · auf die erziehungsberechtigte Person»; axe.

Dazu `veroeffentlichen.spec.ts` angepasst: Die Checkliste hat jetzt 4 Punkte, und «Auszahlung einrichten» ist bedienbar statt «Kommt später».

**Lauf lokal** (nur Chromium installiert; Firefox und WebKit laufen in der CI):

- **Auszahlung:** 6 von 6 bestanden; zusammen mit `moderation.spec.ts` 12 von 12.
- **Ganze Suite, 390 und 1440 px:**
  - Lauf 1: 130 von 130 bestanden (4,6 Minuten), vor dem Nachtrag zur Support-Ansicht.
  - Lauf 2, mit allen Änderungen: **128 von 130, 2 fehlgeschlagen.** «Studio › lists, finds and notes the members» (1440 px) fand den Fokus nach «Mehr laden» nicht (Fehler 10, behoben). «Mein Bereich › changes the pictures» (390 px) brach mit «Dieser Link ist verbraucht» ab, weil ich während des Laufs Web-Dateien änderte und der Entwicklungsserver die Seite neu lud; kein Fehler im Produkt.
  - Lauf 3, nach der Behebung und ohne Änderungen während des Laufs: **130 von 130 bestanden** (4,8 Minuten).
- **Fotos** (`pnpm --filter @aera/web report:photos auszahlung`): 2 von 2 bestanden.

**CI:**

- **Lauf 48944433131 auf `4a072f6`: erfolgreich** im ersten Anlauf (31 Minuten).
- Job «Lint, types, tests»: Formatierung, Lint, Typprüfung, Unit- und Integrationstests, Build und Start der gebauten Dienste.
- Ende-zu-Ende-Tests in Chromium, Firefox und WebKit bei 390 und 1440 px (26 Minuten).
- Auch die CI prüft gegen den lokalen Stripe-Ersatz, nicht im Stripe-Testmodus (F-26).

## Ansichten im Browser (390 und 1440 px)

Die Bilder liegen in `docs/berichte/bilder/18-auszahlung/`; links die Vorlage, rechts Aera. Neu erzeugen mit `pnpm --filter @aera/web report:photos auszahlung`. Beispiel ist die Seite «Mira Vale» mit einer Stufe zu CHF 6. In der Vorlage ist das Beispiel aus `demoData` abgeschaltet, weil eine neue Seite noch keine Zahlungen hat.

| Ansicht | Bilder |
| --- | --- |
| Dialog «Auszahlung einrichten» aus der Checkliste | `dialog-1440-vorlage-aera.jpg`, `dialog-390-vorlage-aera.jpg` |
| Studio › Einnahmen vor dem Einrichten | `einnahmen-vorher-1440-vorlage-aera.jpg`, `einnahmen-vorher-390-vorlage-aera.jpg` |
| Studio › Einnahmen danach | `einnahmen-nachher-1440-vorlage-aera.jpg`, `einnahmen-nachher-390-vorlage-aera.jpg` |
| Support-Ansicht mit dem Auszahlungskonto (keine Vorlage) | `support-1440-aera.jpg`, `support-390-aera.jpg` |

- **Dialog:** wie die Vorlage, mit Titel, Einleitung, den drei Punkten und den Schaltflächen. Neu ist die Länderwahl; die Vorlage kennt das Land nicht, Stripe braucht es. Weggelassen sind der Hinweis des Prototyps und die Schaltfläche, die den Schritt nur als erledigt markiert.
- **Einnahmen:** Aufbau, Band, Kennzahlen und Rhythmus wie in der Vorlage. Saldo und Netto zeigen «–» statt CHF 0.00, bis es Zahlungen gibt (Abschnitt 19). Die Zeile «Auszahlungskonto» ist neu (abgeleitet, F-06). Der Rhythmus bietet nach der PRD auch «Täglich», anders als die Vorlage.
- **Support:** abgeleitet aus der bestehenden Ansicht (Abschnitt 14). Auf dem Handy liegt im ganzen Bild die feste Navigation unten mitten im Bild; das ist eine Folge der Aufnahme über die ganze Seite.

## Entscheidungen in diesem Abschnitt

Keine davon greift einer offenen Frage vor; jede lässt sich ändern.

- **Kontotyp:** Accounts v2 mit «recipient» und Express-Übersicht. Die Person bei Stripe ist der Inhaber; unter 18 eröffnet Aera das Konto als Person auf die erziehungsberechtigte Person (F-09). Ob Stripe das in allen drei Ländern annimmt, zeigt erst der Testmodus (F-26).
- **Eine Überweisung je Zahlung,** mit der Belastung als Quelle. In welcher Währung, ist F-52; gebaut ist die Währung der Zahlung.
- **Der Abgleich läuft im Worker,** nicht im Cron-Dienst wie im Bauplan (siehe oben).
- **Ein abgelehntes Konto bleibt abgelehnt:** keine neuen Konten, damit sich die Prüfung nicht umgehen lässt (F-53).
- **Neue Texte ohne Vorlage** (F-06): die Hinweise im Dialog ausser Titel, Einleitung und den drei Punkten; die Meldungen nach der Rückkehr ausser «Auszahlung eingerichtet.»; die Zeile «Auszahlungskonto» mit ihren Ständen; die Sätze der Support-Ansicht; alle englischen Texte (F-27).
- **Stripe Tax und Radar:** Beides wirkt erst auf Zahlungen; es gibt in Abschnitt 18 nichts einzuschalten. Es kommt mit dem Checkout in Abschnitt 19, Stripe Tax erst nach der Klärung der Steuerrolle (PRD Abschnitt 2).

## Was nicht gebaut ist, und warum

- **Prüfung im Stripe-Testmodus** (BAUPLAN-Test): Kein Schlüssel, und `api.stripe.com` ist gesperrt (F-26). Der Test `sandbox.test.ts` läuft, sobald der Schlüssel gesetzt ist. Dazu braucht es ein Ereignisziel für `/webhooks/stripe` (F-26).
- **Stripe Tax und Radar:** mit Abschnitt 19.
- **Weg nach einer Ablehnung durch Stripe** und das Anhalten der Überweisungen, wenn die Zustimmung von einer anderen Person kommt: F-53.
- **Anzeige der Umrechnung** beim Auszahlen: F-52, mit den Zahlen der Einnahmen in Abschnitt 19.
- **Export für die Buchhaltung** (ST-5): mit Abschnitt 23.

## Was offen bleibt

- F-26 (Testschlüssel, Netz, Ereignisziel), F-51 (neue Creator), F-52 (Währung), F-53 (erziehungsberechtigte Person, Ablehnung) und der Nachtrag in F-28 (Gebühr ohne Steuer).
- Kontolöschung (F-15) und Versand über Resend (F-18) sind freigegeben und kommen als Nächstes.
