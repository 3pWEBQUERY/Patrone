# Baubericht Abschnitt 20: Mitgliedschaften

**Datum:** 12.12.2026
**Stand:** gebaut und lokal geprüft, gegen einen lokalen Stripe-Ersatz, der jetzt auch Abos, Rechnungen, Zeitpläne und eine eigene Uhr kennt. Die **Prüfung im Stripe-Testmodus mit Test Clocks ist nicht gelaufen**: Es gibt keinen Testschlüssel, und das Netz dieser Umgebung lässt `api.stripe.com` und `js.stripe.com` nicht durch (F-26). CI: erfolgreich, siehe unten.

Gebaut gegen PRD E-1 (Kauf einer Mitgliedschaft), F-5 (Belege), B-2 (Pause), B-3 (Kündigung mit Angebot) und Abschnitt 9 (TWINT, Abos), mit den Abnahmekriterien **2, 3 und 6**. Die Vorlagen geben die Stufenkarten, «Mitglied werden» als Schaltfläche, den Rabatt im Studio unter «Angebote» und die Liste «Mitglieder» vor; der Beitritt selbst, der Fan-Bereich «Mitgliedschaften» und alle Dialoge darin haben keine Vorlage (F-06). Neue Fragen: F-60 bis F-65, alle als Vorschlag gebaut und wo nötig einstellbar. Der Abschnitt ging in dreizehn Commits:

| Teil | Commit | Inhalt |
| --- | --- | --- |
| Plan | `04144c3` | Fragen F-60 bis F-64, Plan im BAUPLAN |
| 1a, 2a | `ddf5fd7` | Regeln in `domain`, Stripe-Anbieter für Abos |
| 1b | `84d074b` | Migration mit acht Tabellen, db-Modul `subscriptions.ts` |
| 2b | `1239439` | Worker und Webhooks |
| 3a | `1a120a6` | Beitritt über die API, Stand und Echtzeit |
| 3b | `fae16dd` | Meine Mitgliedschaften und Aktionen über die API |
| – | `6533dc1` | Zwei wackelnde Browser-Tests aus früheren Abschnitten (CI von 3a) |
| 3c | `a730260` | Belege, Studio, Stufen mit Mitgliedern |
| 4a | `2213887` | Studio: Rabatt bei Kündigung, Stände der Mitglieder |
| 4b | `5651640` | Fan-Ansicht mit «Mitglied werden» |
| 4c | `7372f57` | Fan-Bereich «Mitgliedschaften» |
| 5 | `bdcb2d3` | Stripe-Ersatz für Abos, Browser-Tests, Fehler daraus, Fotos |
| – | `8d0b7a7` | Bericht, Stand im BAUPLAN |
| – | dieser | Ergebnis der CI |

## Kurz

- **Beitreten:** «Mitglied werden» auf einer Stufe öffnet einen Dialog. Gäste geben die E-Mail an (F-64), bei Monat und Jahr wählt man den Zeitraum. Dann Stripes eingebetteter Checkout im Modus `subscription`. Wer schon eine TWINT-Ermächtigung hat, kann sie wählen und tritt **ohne Checkout** bei (Kriterium 3).
- **Zugriff sofort:** Der Worker bucht die erste bezahlte Rechnung mit Berechtigung in einer Transaktion und meldet es über Redis; die Seite hört über einen WebSocket mit und öffnet die Mitgliederbeiträge ohne Neuladen. Gemessen im Browser: **Karte 256 bis 935 ms, TWINT mit Rückkehr 779 bis 1151 ms, mit der TWINT-Ermächtigung 227 bis 493 ms** (Ziel unter 5 s, Kriterium 2).
- **Eine TWINT-Ermächtigung je Fan** für alle Mitgliedschaften bei allen Creatorn. Eine neue ersetzt die alte, und die übrigen TWINT-Abos ziehen um.
- **Pause** für 1 bis 3 Monate als echte Pause von Stripe: Sie beginnt am Ende der bezahlten Zeit, kostet nichts und endet von selbst mit der nächsten bezahlten Rechnung (Kriterium 6). Einmal in 12 Monaten (`MEMBERSHIP_PAUSES_PER_YEAR`, F-60).
- **Stufe wechseln:** nach oben sofort mit anteiliger Rechnung, auch mit 3-D Secure; nach unten zum Ende der Periode (F-61). Beides lässt sich zurücknehmen.
- **Kündigen in zwei Klicks** mit freiwilligem Grund. Bei «zu teuer» und «Mir fehlen Inhalte» bietet Aera den Rabatt an, den der Creator festlegt (Startwert 30 % für 2 Monate, F-04); bei anderen Gründen Pause, tiefere Stufe oder Jahresabo (F-62). Gekündigt wird auf das Ende der bezahlten Zeit, mit «Rückgängig» und «Mitgliedschaft fortsetzen».
- **Belege als PDF** je bezahlter Rechnung, E-Mails bei Beitritt, Wechsel, Pause und Kündigung.
- **Studio:** Rabatt bei Kündigung unter «Angebote»; die Mitglieder zeigen aktiv, Zahlung offen, pausiert, gekündigt und beendet. Eine Stufe mit Mitgliedern lässt sich nicht löschen (F-63).
- **Nicht gelaufen:** der Stripe-Testmodus mit Test Clocks (F-26). **Nicht gebaut:** Zahlungsrettung (Abschnitt 21), Auswertung der Kündigungsgründe (Abschnitt 23), Bot-Schutz (F-19).

## Was gebaut ist

### Regeln (`packages/domain/src/payments/memberships.ts`)

- Plätze einer Stufe: frei, belegt, ausgebucht.
- Pause: 1 bis 3 Monate, nur bei Monatsabos, höchstens so oft wie eingestellt in 12 Monaten.
- Richtung eines Wechsels über den Monatswert der Preise (ein Jahrespreis zählt als ein Zwölftel).
- Kündigungsgrund und das passende Angebot (F-62); Grenzen des Rabatts (5 bis 90 %, 1 bis 12 Monate).
- Bis wann der Zugang gilt, aus dem Stand des Abos: laufend bis zum Periodenende, pausiert und beendet nicht.

### Datenmodell (Migration `20261212140000_mitgliedschaften`)

- **`subscriptions`** (Stufe, Preis, Stand, Periode, geplante Pause, geplanter oder wartender Wechsel, Kündigung mit Grund, erhaltener Rabatt), **`subscription_payments`** (je bezahlte Rechnung: Betrag, Periode, Belegnummer, Buchung), Stripe-Kunden je Fan und Währung, die TWINT-Ermächtigung je Fan (höchstens eine aktive), Stripe-Produkte und -Preise, Rabatt bei Kündigung je Creator.
- Die Datenbank setzt die Plätze durch (AE023), lehnt das Löschen einer Stufe mit Mitgliedern ab (AE024), schützt unveränderliche Felder (AE022) und gibt Zugang nur bezahlten Mitgliedern.
- **`db/src/subscriptions.ts`** mit Mandantenfilter. Eine bezahlte Rechnung bucht in einer Transaktion Kontobuch (ergibt null) und Berechtigung (`subscription`); Überweisung an den Creator und Belegnummer folgen als eigene, wiederholbare Schritte. Belegnummern teilen sich den Zähler mit den Bestellungen.
- Plätze werden beim Öffnen des Checkouts reserviert, unter Sperre der Stufe; ein abgelaufener Checkout gibt den Platz frei.

### Anbieter (`packages/payments`)

- `stripe-memberships.ts`: Kunde, Produkt und Preis (mit Idempotenz-Schlüssel aus unserer ID), Checkout im Modus `subscription` mit `billing_mode: flexible`, Abo mit gespeicherter Zahlungsart (TWINT), Wechsel mit `pending_if_incomplete`, Wechsel nach unten über einen Abo-Plan, Pause mit Pausenplan, Kündigen und Zurücknehmen, Gutschein mit fester ID je Höhe und Dauer, Rechnung mit Gebühr aus der Balance Transaction, Ermächtigung. Keine `payment_method_types`; hat der Fan eine Ermächtigung, schliesst `excluded_payment_method_types` TWINT im Checkout aus.
- `membershipStateOf` bildet den Stand bei Stripe auf Aera ab; Worker und API benutzen dieselbe Abbildung.
- `testing-memberships.ts`: ein Speicher-Anbieter für die Tests von API und Worker.

### Worker (`apps/worker/src/memberships.ts`)

- Ereignisse «thin»: `v1.checkout.session.completed`, `v1.invoice.paid`, `v1.invoice.payment_failed`, `v1.customer.subscription.updated`, `.deleted`, `.paused`, `.resumed`, `v1.mandate.updated`. Der Worker liest Abo und Rechnung jedes Mal frisch.
- Je bezahlte Rechnung, jeder Schritt wiederholbar: Buchung mit Zugang, geplante Überweisung, Belegnummer, TWINT-Ermächtigung, E-Mail beim Beitritt (einmal), Meldung über Redis (`aera:memberships:changed`).

### API

- `POST /v1/creators/:creatorId/subscriptions` (Checkout oder TWINT-Ermächtigung, Gäste mit Kaufschlüssel wie F-55), `GET …/subscriptions/:id` und der WebSocket `…/live`.
- `GET /v1/me/subscriptions` mit nächster Zahlung, Zahlungsart, Pause, Wechsel, Rabatt und den erlaubten Aktionen; `…/plans`, `…/offer`, `…/pause`, `…/change`, `…/cancel` (je anlegen und zurücknehmen), `…/refresh` nach 3-D Secure; Belege als Liste und PDF.
- Jede Aktion unter einer Sperre je Mitgliedschaft (`409 action_running`) und mit Grenze je Konto und Stunde. E-Mails bei Pause, Wechsel und Kündigung.
- Studio: `GET`/`PUT /v1/creators/:creatorId/membership-settings`, neue Stände der Mitglieder in Liste und CSV, `409 tier_has_members`. Die Fan-Ansicht kennt freie Plätze, die eigene Mitgliedschaft und `twintMandate`.
- Mandantenmatrix: 221 Fälle.

### Web

- **Dialog «Mitglied werden»** (`Joining.tsx`, Helfer in `join.ts`): Monat oder Jahr, E-Mail für Gäste, «Bezahlen mit» (TWINT hinterlegt oder Karte und andere), eingebetteter Checkout, Ergebnis «Willkommen als Mitglied» mit «Mitgliedschaften verwalten». Angemeldete Fans mit nur einem Monatspreis und ohne Ermächtigung kommen direkt zur Zahlung. Nach TWINT kehrt der Fan auf die Seite zurück (`?membership=`), und der Dialog nimmt den Beitritt wieder auf.
- **Stufenkarten** (`OfferCards.tsx`): freie Plätze, «Ausgebucht», «Du bist Mitglied», «Pausiert», «Endet am …», «Mitgliedschaft verwalten»; bei einer anderen Stufe «Stufe wechseln».
- **Fan-Bereich `/konto/mitgliedschaften`** (`Memberships.tsx`): je Mitgliedschaft Seite, Stand, Stufe und Preis, nächste Zahlung, Zahlungsart, geplante Pause, geplanter oder wartender Wechsel, Rabatt; Aktionen in je zwei Klicks mit «Rückgängig»; Bestätigung der Bank über Stripe.js; Belege.
- **Studio:** Karte «Rabatt bei Kündigung» unter «Angebote», neue Stände unter «Mitglieder». «Stufe löschen» bleibt offen und sagt, warum, wenn die Stufe Mitglieder hat.

### Browser-Tests mit Stripe-Ersatz (Teil 5)

- **Stripe Billing im Ersatz** (`apps/api/test/e2e-stripe-billing.ts`, neu, mit den gemeinsamen Teilen in `e2e-stripe-kit.ts`): Kunden, Preise, Abos mit `billing_mode: flexible`, Rechnungen mit ihren Payment Intents, TWINT-Ermächtigungen, Gutscheine und Abo-Pläne mit Phasen und Pausen. Er beantwortet die Aufrufe, die `stripe-memberships.ts` macht, in Stripes Form, und schickt die «thin»-Ereignisse wie Stripe.
- **Eine Uhr je Kunde**, wie Stripes Test Clocks. Der Test stellt sie vor (`/e2e/billing/clock`); was dabei fällig wird, geschieht der Reihe nach: Pause beginnt, Pause endet mit bezahlter Rechnung, Periode verlängert sich (mit dem Preis der nächsten Phase), Kündigung wird wirksam.
- **Zahlungen:** Eine Karte zahlt sofort; eine Karte «mit 3-D Secure» verlangt bei jeder Zahlung ausserhalb des Checkouts die Bestätigung der Bank, wie Stripes Testkarte 4000 0027 6000 3184. TWINT zahlt mit der Ermächtigung.
- **Ersatz für Stripe.js** (`apps/web/e2e/support/stripe-js.ts`): ein vierter Testknopf «Mit Karte mit 3-D Secure bezahlen (Test)», dazu `retrievePaymentIntent` und `handleNextAction`.
- **Vereinfachungen, benannt:** keine Steuern, kein Kundenguthaben (ein Guthaben, das grösser ist als die Belastung eines Wechsels, verfällt), anteilige Beträge auf ganze Sekunden. Aera selbst rechnet mit der echten Zeit; die Daten in der Oberfläche kommen aus den Perioden des Ersatzes.

## Fehler, die beim Prüfen gefunden wurden

1. **Die Navigation «Dein Bereich» passte auf dem Handy nicht mehr.** Teil 4c gab ihr den fünften Eintrag «Mitgliedschaften»; die Einträge standen in einer Zeile mit `space-between`, und bei 390 px lag «Daten» ganz ausserhalb des Bildschirms. Gefunden hat es die CI (Lauf 48986217056), nicht ich: Ich hatte die neue Ansicht bei 390 px angeschaut, aber nicht die Bibliothek, die dieselbe Navigation hat. Jetzt brechen die Einträge unter 520 px auf eine zweite Zeile um, statt seitlich zu laufen; alle bleiben sichtbar (`AccountNav.module.css`). Der Test der Bibliothek prüft jetzt alle fünf Einträge, ob sie ganz im Bild sind, nicht nur «Daten».
2. **Der Kopf einer Mitgliedschaft war auf dem Handy gequetscht.** Name, Stand und «Seite öffnen» teilten sich eine Zeile; bei 390 px brach der Name mitten im Wort («Mara mxkj5kr215e / g») und die Adresse an beliebiger Stelle. Gefunden auf dem Foto. Jetzt behält der Name mindestens 14rem, und Stand und Link rutschen darunter (`Memberships.module.css`). Bei 1440 px bleibt alles in einer Zeile.
3. Fehler in den Tests selbst: Die Meldungen «Wechsel geplant …» und «Gekündigt …» enthalten die Schaltfläche «Rückgängig», ein Ausdruck mit `$` am Ende traf sie deshalb nicht; der Schalter «Rabatt anbieten» ist ein `switch`, keine Checkbox. Im Ersatz las ich die Metadaten eines Abos zuerst falsch aus dem Formular.
4. Im Fotobericht verdeckten Meldungen den unteren Rand der Bilder. Der Bericht wartet jetzt, bis die Meldung weg ist, statt eine feste Zeit von 6 s.
5. **Abdeckung der Zweige unter 90 %** in vier Dateien der API, siehe «Tests».
6. Die Typprüfung von `ddf5fd7` und zwei wackelnde Tests aus früheren Abschnitten, beide von der CI gefunden, siehe «CI».

## Tests

| Bereich | Testfälle in den neuen Dateien | Ergebnis |
| --- | --- | --- |
| Regeln `payments/memberships.test.ts` (Plätze, Pause, Richtung eines Wechsels, Grund und Angebot, Rabatt, Zugang aus dem Stand) | 36 | Paket domain: 392 von 392 bestanden |
| Datenbank `subscriptions.test.ts` (Beitritt mit Platz, auch parallel; Buchung mit Zugang einmal; Pause, Wechsel, Kündigung; Trigger AE022 bis AE024; Belegnummern; Ermächtigung) | 37, dazu Fälle in `members`, `receipts`, `deletion` | Paket db: 372 von 372 bestanden |
| Anbieter `stripe-memberships.test.ts` gegen den nachgebauten Stripe-Server, `testing-memberships`, `membership-state`, `membership-events` | 32, 8, 5 und 3 | Paket payments: 83 bestanden, **2 übersprungen** (die Sandbox-Tests ohne Schlüssel, F-26) |
| Zugriff (Mitgliedschaft öffnet die Stufe, Gast mit Beitritt) | 2 | Paket access: 64 von 64 bestanden |
| Worker `memberships.test.ts` (alle acht Ereignisse, Wiederholung, Ermächtigung ersetzt, erste Zahlung fehlgeschlagen) | 30 | worker: 171 von 171 bestanden |
| API `memberships.test.ts` (Beitritt, Stand, WebSocket, Studio, Belege) und `my-memberships.test.ts` (Liste, Pause, Wechsel, Kündigung, Angebote, Belege, Sperre je Mitgliedschaft) | 25 und 24, dazu Fälle in `checkout`, `order-events`, `page`, `offers`, `onboarding` | API: 687 von 687 bestanden |
| Mandantenmatrix mit allen neuen Routen und einer bezahlten Mitgliedschaft von A mit Beleg | 1 | 221 Fälle grün |
| E-Mail `membership_notice` in de-CH und en (Beitritt, Wechsel, Pause, Kündigung) | in `email.test.ts` | email: 53 von 53 bestanden |
| Web `memberships/model.test.ts` (Stand, Fakten, Aktionen), `page/join.test.ts` (Schritte, Formular, Rückkehr), `order-follow`, `studio/model` | 9, 8 und Fälle in bestehenden Dateien | Web: 241 von 241 bestanden |

**Lauf über alle Pakete** (`pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test`): Typen, Lint und Format ohne Befund; **2250 Tests bestanden, 2 übersprungen**, darin storage 33, media 7, ui 63, cron 35, config 42 und i18n 11. Danach kamen für die Abdeckung **4 API-Tests** dazu (siehe unten); die API lief damit nochmals: 687 von 687. Zusammen **2254 Tests bestanden, 2 übersprungen.**

**Abdeckung nachgebessert.** Im Lauf über alle Pakete lagen vier Dateien der API bei den Zweigen unter 90 %: `memberships.ts` (89.47 %), `order-events.ts` (83.33 %), `routes/checkout.ts` (88.31 %) und `routes/my-memberships.ts` (89.63 %). Die fehlenden Fälle waren schon vorher ungetestet; der Anteil fiel, weil Teil 3a Gemeinsames in `buying.ts` verschob (100 %) und `order-events.ts` für Mitgliedschaften verallgemeinerte. In den Berichten zu Teil 3 stand nur die Abdeckung der Zeilen. Neu:

- Ereignisse einer Mitgliedschaft erreichen nur ihre Zuhörer, ein Ereignis auf einem anderen Kanal nicht, und eine Nachricht, die keines ist, wird nur protokolliert.
- Eine Mitgliedschaft, deren Checkout noch offen ist, lässt sich weder pausieren noch kündigen (`409 not_active`).
- Die E-Mail zu einer Aktion geht an niemanden ohne Konto oder ohne Seite; scheitert die Warteschlange, bleibt die Aktion bestehen und der Fehler steht im Protokoll.
- Ein Checkout, den der Anbieter ohne Geheimnis öffnet, beendet die Bestellung und gibt den Lizenzschlüssel frei; der Beleg eines Trinkgelds; ein Beleg unter einer falschen Creator-ID ist nicht da.

**Abdeckung** (Anweisungen / Zweige / Funktionen / Zeilen):

| Paket | Anweisungen | Zweige | Funktionen | Zeilen |
| --- | --- | --- | --- | --- |
| domain | 98.98 % | 98.55 % | 98.84 % | 99.08 % |
| db | 98.74 % | 95.27 % | 98.92 % | 98.96 % |
| payments | 99.42 % | 98.79 % | 100 % | 99.37 % |
| access | 99.25 % | 97.39 % | 100 % | 100 % |
| api | 98.63 % | 94.35 % | 98.99 % | 99.37 % |
| worker | 97.6 % | 93.03 % | 97.11 % | 98.34 % |
| email | 100 % | 98 % | 100 % | 100 % |

Die Dateien dieses Abschnitts einzeln:

- domain `payments/memberships.ts` 100 / 99.23 / 100 / 100.
- db `subscriptions.ts` 98.45 / 95.81 / 100 / 98.93; `members.ts` 100 / 91.3 / 100 / 100; `receipts.ts` 100.
- payments `stripe-memberships.ts` 99.37 / 98.37 / 100 / 99.32; `stripe-common.ts` 100 / 98.07 / 100 / 100; `membership-state.ts` 100.
- access `access-control.ts` 99.57 / 98.48 / 100 / 100.
- worker `memberships.ts` 96.01 / 91.5 / 100 / 97.91.
- API `routes/memberships.ts` 98.58 / 95.18 / 96.15 / 98.37; `routes/my-memberships.ts` 96.96 / 90.09 / 98.85 / 99.69; `routes/checkout.ts` 96.69 / 90.9 / 100 / 97.16; `memberships.ts`, `order-events.ts`, `buying.ts`, `order-follow.ts` je 100.

**Unter 90 %** liegen Dateien aus früheren Abschnitten, die dieser Abschnitt nicht geändert hat: access `resolvers.ts` (88.46 % der Zweige, Abschnitt 14, schon im Bericht zu Abschnitt 19 genannt), in der API `request-id.ts`, `routes/admin.ts` und `routes/health.ts`, in db `client.ts` und `privacy.ts`, in domain `consent.ts`, `look.ts`, `page.ts` und `currency.ts`, im Worker `post-mail.ts`. Keine davon gehört zur Zahlungs- oder Zugriffslogik ausser `resolvers.ts`. db `exports.ts`, im Bericht zu Abschnitt 19 noch unter 90 %, liegt in diesem Lauf bei 96.15 % der Anweisungen und 93.33 % der Zweige; den Grund habe ich nicht untersucht, dieser Abschnitt hat die Datei nicht geändert.

Die API-Datei `app.ts`, die dieser Abschnitt um die neuen Routen, die Ereignisse der Mitgliedschaften und die Sperren je Aktion erweitert hat, liegt bei **88.88 % der Zweige**. Die fünf offenen Zweige stammen aus früheren Abschnitten: der Anbieter, den die App ohne Vorgabe aus der Konfiguration baut (die Tests geben immer einen vor, Abschnitt 18), zwei Rückfälle in der Antwort auf ungültige Eingaben (Abschnitt 2) und die Antwort auf ein gesperrtes Konto im allgemeinen Fehlerbehandler (Abschnitt 14). Die Zeilen aus Abschnitt 20 sind alle abgedeckt. Zur Zahlungs- und Zugriffslogik gehört die Datei nicht; ich habe die Zweige deshalb nicht nachgezogen.

**Was die BAUPLAN-Tests verlangen:**

- **Ende-zu-Ende im Stripe-Testmodus mit Test Clocks:** **nicht gelaufen** (F-26). Statt dessen der ganze Weg gegen die beiden Ersatz-Server, mit der Uhr des Ersatzes statt Test Clocks, siehe «Ende-zu-Ende».
- **Abschluss mit Karte und mit TWINT** (Kriterium 2): Tests 1 und 2, Zugriff jeweils unter 5 s.
- **Zweites TWINT-Abo bei einem anderen Creator, das erste läuft weiter** (Kriterium 3): Test 2. Der zweite Beitritt läuft ohne Checkout (`via: 'mandate'`), beide Abos zahlen mit derselben Ermächtigung, das erste ist danach weiter aktiv.
- **Pause für einen Monat ohne Belastung, danach automatisch aktiv** (Kriterium 6): Test 3. Während der Pause hat das Abo bei Stripe nur die erste Rechnung; nach dem Ende ist es aktiv mit zwei bezahlten Rechnungen, ohne dass jemand etwas tut.
- **Kündigung:** Test 5, mit Angebot, Annahme, Kündigung, «Rückgängig» und Fortsetzen.

**Ende-zu-Ende** (`apps/web/e2e/mitgliedschaften.spec.ts`, bei 390 und 1440 px), lokal nur Chromium, gegen den Ersatz für die Stripe-API und für Stripe.js. Jede Szene ist eine echte Seite mit den Stufen «Fan» (CHF 5) und «Backstage» (CHF 9), Auszahlung und einem Beitrag für Mitglieder; jeder Test legt seine eigene an. axe läuft 16-mal, ohne blockierenden Befund.

1. **Ein Fan tritt mit Karte bei; der Mitgliederbeitrag öffnet sich ohne Neuladen:**
   - Vorher steht der gesperrte Teil nicht im HTML. Angemeldet mit nur einem Monatspreis öffnet der Dialog direkt bei der Zahlung; Stripe.js lädt einmal; axe.
   - Bezahlt: Der Beitrag öffnet sich hinter dem Dialog in weniger als 5 s, «Willkommen als Mitglied» mit «Mitgliedschaften verwalten»; axe. Die Seite wurde nicht neu geladen.
   - Die Stufe sagt «Du bist Mitglied» mit «Mitgliedschaft verwalten», die andere «Stufe wechseln» statt «Mitglied werden» (F-61). Beim Ersatz ist das Abo aktiv mit einer bezahlten Rechnung über CHF 5.
   - Nach dem Neuladen bleibt alles offen. E-Mail «Willkommen bei …».
   - «Mitgliedschaften»: Aktiv, CHF 5 im Monat, nächste Zahlung, «Bezahlt mit Karte», die drei Aktionen, ein Beleg als PDF (Status 200); axe.
2. **TWINT: Die Ermächtigung der ersten Mitgliedschaft bezahlt eine zweite bei einem anderen Creator:**
   - Erste Mitgliedschaft mit TWINT im Checkout; Stripe schickt den Browser zurück, der Dialog nimmt den Beitritt wieder auf, die Adresse wird aufgeräumt; axe.
   - Die andere Seite bietet «TWINT (hinterlegt)» an, vorgewählt, mit «Du bezahlst CHF 5 im Monat.»; axe. Kein Checkout: Die Ermächtigung zahlt, der Beitrag öffnet sich in weniger als 5 s.
   - Beide Abos mit derselben Ermächtigung, beide aktiv; in «Mitgliedschaften» beide mit «Bezahlt mit TWINT»; axe.
3. **Eine Pause von einem Monat kostet nichts, danach läuft die Mitgliedschaft von selbst weiter:**
   - Dialog «Mitgliedschaft pausieren» mit «1 Monat», Beginn am Ende der bezahlten Zeit; Meldung, Stand «Pause geplant», E-Mail.
   - Die Uhr auf das Periodenende: pausiert, weiterhin nur eine Rechnung; «Pausiert» im Fan-Bereich, im Studio und auf der Stufe, der Mitgliederbeitrag gesperrt.
   - Die Uhr auf das Pausenende: aktiv mit zwei bezahlten Rechnungen, zwei Belege; der Hinweis «Du hast in den letzten 12 Monaten schon pausiert.»; im Studio wieder «Aktiv».
4. **Ein Wechsel nach oben wird nach 3-D Secure sofort bezahlt; einer nach unten wartet auf das Periodenende:**
   - Beitritt mit der 3-D-Secure-Karte. Wechsel zu «Backstage»: Der Dialog «Zahlung bestätigen» erscheint, solange die Bank fragt; beim Ersatz wartet der Wechsel (`pending`). Bestätigt: «Gewechselt …», CHF 9, zwei bezahlte Rechnungen, E-Mail zum Wechsel.
   - Zurück zu «Fan»: «Wechsel geplant …» mit «Rückgängig», der Fakt «Ab …: Stufe «Fan» …», «Wechsel zurücknehmen» entfernt ihn wieder.
5. **Kündigen fragt nach dem Grund, bietet den Rabatt des Creators an und lässt sich zurücknehmen:**
   - Im Studio den Rabatt auf 25 % für 3 Monate stellen, über die Oberfläche.
   - «Mir fehlen Inhalte»: «Bleib und erhalte 25 % Rabatt für 3 Monate.»; angenommen, zeigt die Mitgliedschaft den Rabatt.
   - Nochmals kündigen mit «Etwas anderes»: kein Angebot, «Gekündigt …» mit «Rückgängig», «Endet am …», E-Mail; der Beitrag bleibt bis dahin offen, die Stufe sagt «Endet am …».
   - «Mitgliedschaft fortsetzen»: wieder aktiv, beim Ersatz keine Kündigung mehr.

**Läufe lokal** (nur Chromium installiert; Firefox und WebKit laufen in der CI):

- Erster Lauf `mitgliedschaften.spec.ts` bei 1440 px: **3 von 5 bestanden, 2 fehlgeschlagen** (die Ausdrücke mit `$`, Fehler 3). Danach 2 von 2.
- `mitgliedschaften.spec.ts` und `kauf.spec.ts` bei 390 und 1440 px: **18 von 18 bestanden** (1.4 Minuten; Zugriff Karte 897 und 361 ms, TWINT 1109 und 982 ms, Ermächtigung 493 und 227 ms; beim Kauf Karte 313 und 293 ms, TWINT 871 und 647 ms).
- Nach der Korrektur des Kopfs: `mitgliedschaften.spec.ts` bei 390 und 1440 px **10 von 10 bestanden** (53 s; Karte 933 und 343 ms, TWINT 959 und 779 ms, Ermächtigung 375 und 250 ms).
- **Fotos** (`pnpm --filter @aera/web report:photos mitgliedschaften`): erst 2 von 2; nach der Korrektur **1 von 2, 1 fehlgeschlagen**: Bei 390 px war der Stand «Gekündigt» nach der Kündigung nicht innert 5 s zu sehen, während beide Breiten gleichzeitig liefen. Danach bei 390 px allein und mit beiden Breiten je **bestanden**. Die Ursache habe ich nicht gefunden; der Fehlerlauf hat keine Spur hinterlassen, weil der nächste Lauf sein Verzeichnis überschrieb. Die Browser-Tests prüfen dieselbe Kündigung und waren in allen Läufen grün.
- Nach der Korrektur der Navigation `bibliothek.spec.ts` und `mitgliedschaften.spec.ts` bei beiden Breiten: **16 von 16 bestanden**.
- **Ganze Browser-Suite** (`playwright test` bei 390 und 1440 px, Chromium) mit allen Korrekturen: **154 von 154 bestanden**, darunter die Bibliothek mit der umbrechenden Navigation. Zugriff dabei: Beitritt mit Karte 935 und 256 ms, mit TWINT 1151 und 917 ms, mit der Ermächtigung 345 und 468 ms; Kauf mit Karte 372 und 308 ms, mit TWINT 620 und 846 ms.
- Typen und Lint über alle Pakete nach allen Änderungen nochmals: ohne Befund.

**CI:**

- **Lauf 48990617832 auf `8d0b7a7` (Bericht, mit Teil 5): erfolgreich** (34 Minuten). Er prüft den Code von Teil 5 samt Bericht.
- Lauf 48990069249 auf `bdcb2d3` (Teil 5) wurde abgebrochen, weil der Push des Berichts ihn ersetzte.
- **Lauf 48986217056 auf `7372f57` (Teil 4c): fehlgeschlagen**, 409 bestanden, 3 fehlgeschlagen, 20 übersprungen (24 Minuten). Bei 390 px scheiterte der Test der Bibliothek (`bibliothek.spec.ts:27`) in Chromium, Firefox und WebKit, auch in der Wiederholung: Der Link «Daten» der Navigation «Dein Bereich» lag ganz ausserhalb des Bildschirms. Ursache war Teil 4c selbst, siehe Fehler 1. Behoben in `bdcb2d3`.
- Lauf 48983561377 auf `2213887` (Teil 4a, mit 3c): **erfolgreich**.
- Lauf 48980780186 auf `6533dc1`: **erfolgreich**.
- Lauf 48976912017 auf `1a120a6` (Teil 3a): **fehlgeschlagen** in den Ende-zu-Ende-Tests. Zwei Tests aus früheren Abschnitten (`sammlungen.spec.ts`, `studio.spec.ts`) klickten, bevor die Seite hydriert war, oder lasen, bevor gespeichert war. Behoben in `6533dc1`.
- Lauf 48975739363 auf `1239439` (Teil 2b) wurde abgebrochen, weil der nächste Push ihn ersetzte.
- Lauf 48972809448 auf `84d074b` (Teil 1b): **erfolgreich**.
- Lauf 48970161482 auf `ddf5fd7` (Teil 1a und 2a): **fehlgeschlagen** in der Typprüfung von `@aera/payments`: In `test/testing-memberships.test.ts` stand `checkout` zweimal im selben Objekt (TS2783), und an zwei Stellen fehlte die Prüfung, dass eine Rechnung da ist (TS18047). Lokal hatte ich nur die Tests laufen lassen, nicht die Typprüfung der Testdateien. Behoben in `84d074b`.
- `fae16dd`, `a730260` und `5651640` hatten keinen eigenen Lauf; sie gingen mit dem jeweils nächsten Commit in die CI.
- Auch die CI prüft gegen den lokalen Stripe-Ersatz, nicht im Stripe-Testmodus (F-26).

## Ansichten im Browser (390 und 1440 px)

Die Bilder liegen in `docs/berichte/bilder/20-mitgliedschaften/`. Neu erzeugen mit `pnpm --filter @aera/web report:photos mitgliedschaften`. Der Beitritt und der Fan-Bereich haben keine Vorlage (F-06); die Vorlage zeigt bei «Mitglied werden» nur einen Hinweis. Beispiel sind zwei Musik-Seiten mit den Stufen «Fan» (CHF 5) und «Backstage» (CHF 9) und einem Beitrag für Mitglieder.

| Ansicht | Bilder |
| --- | --- |
| Studio: Rabatt bei Kündigung (Ausschnitt) | `studio-rabatt-1440-aera.jpg`, `studio-rabatt-390-aera.jpg` |
| Stufenkarten vor dem Beitritt | `stufen-1440-aera.jpg`, `stufen-390-aera.jpg` |
| Dialog «Mitglied werden», Schritt «Zahlung» | `beitritt-zahlung-1440-aera.jpg`, `beitritt-zahlung-390-aera.jpg` |
| «Willkommen als Mitglied» nach TWINT | `willkommen-1440-aera.jpg`, `willkommen-390-aera.jpg` |
| Stufenkarten als Mitglied: «Du bist Mitglied», «Stufe wechseln» | `stufen-mitglied-1440-aera.jpg`, `stufen-mitglied-390-aera.jpg` |
| Zweite Seite: «Bezahlen mit» TWINT hinterlegt | `beitritt-twint-1440-aera.jpg`, `beitritt-twint-390-aera.jpg` |
| Fan-Bereich «Mitgliedschaften» mit Belegen (ganze Seite) | `mitgliedschaften-1440-aera.jpg`, `mitgliedschaften-390-aera.jpg` |
| Dialog «Mitgliedschaft pausieren» | `pause-1440-aera.jpg`, `pause-390-aera.jpg` |
| Dialog «Stufe wechseln» | `wechsel-1440-aera.jpg`, `wechsel-390-aera.jpg` |
| Dialog «Zahlung bestätigen» (3-D Secure) | `zahlung-bestaetigen-1440-aera.jpg`, `zahlung-bestaetigen-390-aera.jpg` |
| Dialog «Mitgliedschaft kündigen» mit Angebot | `kuendigen-angebot-1440-aera.jpg`, `kuendigen-angebot-390-aera.jpg` |
| «Mitgliedschaften» mit Kündigung und geplanter Pause (ganze Seite) | `mitgliedschaften-geplant-1440-aera.jpg`, `mitgliedschaften-geplant-390-aera.jpg` |
| Studio: Mitglieder | `studio-mitglieder-1440-aera.jpg`, `studio-mitglieder-390-aera.jpg` |

- **Dialoge:** Karte, Ecke, Titel und Schaltflächen wie die übrigen Dialoge aus den Vorlagen; Auswahl als Chips wie «Wie lange?» und «Magst du uns sagen, warum?»; das Angebot in einer eigenen Fläche mit der Akzentfarbe. Auf dem Handy reicht der Dialog fast über die ganze Breite, und die Schaltflächen stehen untereinander.
- **Schritt «Zahlung»:** Wo in Produktion Stripes Formular steht, zeigt der Ersatz für Stripe.js vier Testknöpfe. Wie Stripes Formular im Dialog aussieht, zeigt erst der Testmodus (F-26).
- **«Zahlung bestätigen»:** In Produktion zeigt Stripe.js hier die Seite der Bank; der Ersatz hält die Bestätigung an, damit das Bild den wartenden Dialog zeigt.
- **Navigation «Dein Bereich»:** Mit fünf Einträgen bricht sie bei 390 px auf zwei Zeilen um («Bibliothek, Mitgliedschaften, Benachrichtigungen» und «Sicherheit, Daten»); bei 1440 px bleibt sie eine Zeile. Die Vorlage kennt diesen Bereich nicht (F-06).
- **Fan-Bereich:** Die Karten folgen der Bibliothek (Abschnitt 15). Der Zeitraum eines Belegs nennt das Jahr nur beim Ende, wenn beide im selben Jahr liegen («Fan, 12. Dezember bis 12. Januar 2027» liest sich als 2026 bis 2027); so ist es in allen Belegen.
- **Studio:** Der Rabatt ist eine Karte unter «Angebote» mit Schalter, Prozent und Monaten und den Grenzen unter den Feldern; «Mitglieder» bekommt die neuen Stände als Abzeichen.
- Die Namen der Beispielseiten enthalten eine Zufallsfolge («Mara mxkj…»), weil jeder Lauf eigene Seiten anlegt.

## Entscheidungen in diesem Abschnitt

Keine davon greift einer offenen Frage vor; jede lässt sich ändern.

- **Gebaut wie vorgeschlagen:** F-60 (Pause 1 bis 3 Monate, nur Monatsabo, `MEMBERSHIP_PAUSES_PER_YEAR` = 1), F-61 (Wechsel nach oben sofort, nach unten zum Periodenende, neue Preise erst für neue Mitglieder), F-62 (Gründe, Angebote, Rücknahme bis zum Ende), F-63 (eine Stufe mit Mitgliedern lässt sich nicht löschen), F-64 (Gäste wie beim Gastkauf, eine Ermächtigung je Fan, E-Mails, Belege als PDF), F-65 (ein Gast-Beitritt wird nicht gegen bestehende Mitgliedschaften geprüft).
- **F-04:** Der Creator legt den Rabatt fest, Startwert 30 % für 2 Monate; jede Mitgliedschaft bekommt ihn höchstens einmal.
- **F-41:** «Mitglied werden» bleibt bei der Gratis-Stufe deaktiviert.
- **Erste Zahlung fehlgeschlagen:** Der Worker annulliert die erste Rechnung einer Mitgliedschaft, die nie begonnen hat; Stripe beendet das Abo sofort, und der Platz ist frei. Stripe allein hielte ihn 23 Stunden.
- **Neue Texte ohne Vorlage** (F-06): der Dialog «Mitglied werden», der Fan-Bereich «Mitgliedschaften» mit allen Dialogen, die Karte «Rabatt bei Kündigung», die E-Mails und die Belege; alle englischen Texte (F-27).

## Abweichungen vom Plan

- Überweisung und Belegnummer sind eigene, wiederholbare Schritte nach der Buchungs-Transaktion, wie bei den Bestellungen (im Plan stand «in einer Transaktion»).
- Die E-Mails bei Wechsel, Pause und Kündigung verschickt die API, wenn der Fan es auslöst; was Stripe selbst ändert (Verlängerung, geplanter Wechsel tritt in Kraft), löst keine E-Mail aus. Die E-Mail zu einem teureren Wechsel, der auf 3-D Secure wartet, geht erst hinaus, wenn die Zahlung durch ist.
- Ein TWINT-Abo bei einem anderen Stripe-Kunden (ein Gast bekommt je Checkout einen eigenen) kann nicht auf eine neue Ermächtigung umziehen, weil Stripe eine Zahlungsart an einen Kunden bindet. Es wird protokolliert und fällt bei der nächsten Abbuchung in die Zahlungsrettung (Abschnitt 21).
- Nennt Stripe einen Wechsel in eine volle Stufe, den Aera nicht geplant hat, behält Aera seine eigenen Pläne; die Zahlung wird trotzdem gebucht.
- Die Abbildung des Stripe-Stands liegt in `@aera/payments` (`membershipStateOf`), nicht in Worker und API je für sich.
- Das Segment «Gekündigt» der Mitglieder enthält auch Mitgliedschaften, die zum Periodenende gekündigt sind; pausierte zählen als laufend.
- `hasPayingMembers` (Prüfungen F-13 und F-54) zählt laufende Mitgliedschaften; früher nur Zugänge.
- Ändert jemand im Onboarding das Angebot, bleibt eine Stufe, der schon jemand beigetreten ist, stehen; nur die Verknüpfung zum Onboarding fällt weg.
- Ein Fan mitten im Checkout hält seinen Platz; die Fan-Ansicht zeigt dann «Ausgebucht», bis der Checkout abläuft.
- Belege gibt es angemeldet im Fan-Bereich; ein Gast sieht sie, sobald er sich mit dem Konto anmeldet, das die Zahlung angelegt hat.
- Statt Test Clocks hat der Stripe-Ersatz eine eigene Uhr je Kunde (Teil 5); Test Clocks folgen mit dem Testmodus.

## Was nicht gebaut ist, und warum

- **Ende-zu-Ende im Stripe-Testmodus mit Test Clocks** (BAUPLAN-Test): kein Schlüssel, `api.stripe.com` und `js.stripe.com` gesperrt (F-26). Erst er zeigt, ob Stripe die Pause, den Wechsel mit `pending_if_incomplete` und den Gutschein genau so beantwortet wie der Ersatz.
- **Zahlungsrettung** bei fehlgeschlagenen Verlängerungen: Abschnitt 21. Bis dahin bleibt eine Mitgliedschaft mit offener Zahlung im Stand «Zahlung offen», und Stripe versucht es nach seinen eigenen Regeln.
- **Auswertung der Kündigungsgründe:** Sie werden gezählt (`cancelReasonCounts`) und mit Abschnitt 23 gezeigt.
- **Bot-Schutz beim Beitritt:** F-19; bis dahin dieselbe Grenze je IP wie beim Kauf.
- **Offline-Nehmen mit laufenden Mitgliedschaften** (F-13) und **Kontolöschung als Fan mit laufender Mitgliedschaft** (F-54) bleiben abgelehnt, bis die Fragen beantwortet sind.

## Was offen bleibt

- F-13, F-19, F-26, F-54 und F-60 bis F-65.
- Die Prüfung im Stripe-Testmodus mit Test Clocks, sobald es einen Testschlüssel gibt und das Netz `api.stripe.com` und `js.stripe.com` zulässt (F-26).
- Die eine Fotobericht-Wiederholung ohne gefundene Ursache (siehe «Läufe lokal»). Ich beobachte, ob sie wiederkommt.
- Dateien aus früheren Abschnitten unter 90 % (siehe «Tests»), darunter access `resolvers.ts` und fünf Zweige in `app.ts`. Ich ziehe sie nach, wenn ein Abschnitt sie ändert.
