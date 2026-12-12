# Baubericht Abschnitt 21: Zahlungsrettung

**Datum:** 12.12.2026
**Stand:** fertig. Gebaut und lokal geprüft, gegen den lokalen Stripe-Ersatz. Er kennt jetzt abgelehnte Zahlungen, Stripes Wiederholversuche und den Checkout für eine neue Zahlungsart. Die **Prüfung im Stripe-Testmodus mit Test Clocks ist nicht gelaufen**: Es gibt keinen Testschlüssel, und das Netz dieser Umgebung lässt `api.stripe.com` und `js.stripe.com` nicht durch (F-26). CI: erfolgreich (siehe unten).

Gebaut gegen PRD B-1 (Zahlungsrettung), mit dem Abnahmekriterium **5**: Eine Zahlung schlägt fehl, der Fan bekommt den Link, aktualisiert die Karte ohne Anmeldung, und der Zugang bleibt ohne Unterbruch. Die Vorlage gibt die Aufgabe auf «Start» im Studio und das Segment «Zahlung offen» bei den Mitgliedern vor. Die Seite für den Link, die Texte an das Mitglied und den Ablauf mit Fristen hat sie nicht; dazu kam die Frage **F-66**, gebaut wie vorgeschlagen. Der Abschnitt ging in sechs Commits:

| Teil | Commit | Inhalt |
| --- | --- | --- |
| Plan | `66329b2` | Frage F-66, Plan im BAUPLAN |
| 1–2 | `53d2d2a` | Regeln, Tabelle `payment_recoveries`, db-Modul, Anbieter, Worker, E-Mails |
| 3 | `4a840f2` | API für den Link, den Fan-Bereich und das Studio |
| 4 | `b988140` | Web: Seite `/zahlung`, «Mitgliedschaften», Studio |
| 5 | `d13b914` | Stripe-Ersatz für die Rettung, Browser-Tests, Fotos, Bericht |
| – | folgt | Ergebnis der CI |

## Kurz

- **Was Stripe macht:** Stripe versucht eine fehlgeschlagene Verlängerung selbst erneut (Smart Retries). Den Zeitplan stellt man nur im Dashboard ein; die Einstellung steht in F-66 und kommt in die Anleitung für den Start (Abschnitt 29).
- **Was Aera macht:** Beim ersten Fehlschlag öffnet der Worker eine Rettung mit Frist. Die Karenz dauert **7 Tage ab dem ersten Fehlschlag** (`DUNNING_GRACE_DAYS`). Bis dahin bleibt der Zugang offen, wenn die Rechnung an bezahlte Zeit anschliesst; nach einer Pause gibt es ihn nicht (F-60, Punkt 3).
- **E-Mails an das Mitglied** (de-CH und en):
  - beim ersten Fehlschlag;
  - 2 Tage vor der Frist (`DUNNING_REMINDER_DAYS`);
  - am Ende.
  Die ersten beiden haben einen signierten Link auf `/zahlung`, die letzte «Seite öffnen». Bei weiteren Fehlschlägen und bei Erfolg gibt es keine E-Mail.
- **Ohne Anmeldung zahlen:** Der Link öffnet `/zahlung`. Die Seite zeigt Creator, Stufe, Betrag und Frist. «Zahlungsart aktualisieren» öffnet Stripes eingebetteten Checkout im Modus `setup`, danach bezahlt Aera die offene Rechnung sofort. «Erneut versuchen» zahlt mit der gespeicherten Zahlungsart. Der Link gilt nur, solange die Rettung offen ist. Angemeldete Mitglieder finden dasselbe unter «Mitgliedschaften».
- **Ende:** Läuft die Frist ab, annulliert Aera die Rechnung und kündigt das Abo sofort. Ist die Rechnung inzwischen bezahlt, lehnt Stripe das Annullieren ab, und die Mitgliedschaft ist gerettet.
- **Studio:**
  - Auf «Start» steht die Aufgabe «Zahlung von … ist fehlgeschlagen» mit «Noch N Tage», wie in der Vorlage.
  - Bei den Mitgliedern gibt es das Segment «Zahlung offen».
  - Die Kennzahl «gerettete Zahlungen» liefert die API; angezeigt wird sie mit Abschnitt 23.
- **Kriterium 5 im Browser belegt**, gegen den Stripe-Ersatz:
  - Die Verlängerung schlägt fehl, und die E-Mail mit dem Link kommt.
  - Die Aufgabe steht im Studio, und auch Stripes zweiter Versuch schlägt fehl.
  - Der Fan gibt über den Link ohne Anmeldung eine neue Karte an und bezahlt.
  - Der Zugang war in jedem Schritt offen, und die nächste Verlängerung läuft mit der neuen Karte.
- **Nicht gelaufen:** der Stripe-Testmodus mit Test Clocks (F-26).

## Was gebaut ist

### Regeln (`packages/domain/src/payments/recovery.ts`)

- Frist der Karenz ab dem ersten Fehlschlag; wann die Erinnerung fällig ist; verbleibende Tage für das Studio; ob eine Rechnung an bezahlte Zeit anschliesst (dann Zugang bis zur Frist, sonst keiner).
- `membershipAccessUntil` bekommt die Frist der offenen Rettung: Bei «Zahlung offen» gilt der Zugang bis zum späteren von bezahlter Zeit und Frist. Bei einer beendeten Mitgliedschaft gilt er bis zum früheren von Ende und bezahlter Zeit.
- Konfiguration: `DUNNING_GRACE_DAYS` (Startwert 7), neu `DUNNING_REMINDER_DAYS` (Startwert 2, muss kleiner sein als die Karenz).

### Datenmodell (Migration `20261212160000_zahlungsrettung`)

- **`payment_recoveries`**, eine Zeile je fehlgeschlagener Rechnung:
  - Mitgliedschaft, Mitglied, Betrag und Währung, Periode;
  - ob die Rechnung an bezahlte Zeit anschliesst;
  - erster und letzter Fehlschlag, Zahl der Versuche, nächster Versuch, Fehlercode;
  - Frist;
  - Stand (offen, gerettet, beendet) mit Grund (Frist, gekündigt, von Stripe aufgegeben);
  - welche E-Mails verschickt sind.
- Der Trigger `aera_payment_recovery_guard` hält fest, was eine Rettung rettet: Rechnung, Betrag, Periode, ersten Fehlschlag und Frist. Er lehnt auch das Löschen ab (AE022).
- **`db/src/recoveries.ts`** mit Mandantenfilter:
  - öffnen oder fortschreiben;
  - gerettet, in derselben Transaktion wie die Buchung der Rechnung;
  - beendet;
  - fällige Erinnerungen und Fristen;
  - Suche über den Link;
  - offene Rettungen eines Creators;
  - Kennzahl.
  Die Berechtigung (`ends_at`) folgt der Frist.

### Anbieter (`packages/payments`)

- Checkout im Modus `setup` mit Währung und dynamischen Zahlungsarten. Hat der Fan eine aktive TWINT-Ermächtigung, schliesst ihn `excluded_payment_method_types` aus.
- Zahlungsart am Abo setzen und die Rechnung bezahlen (`payWithNewMethod`, feste Idempotenzschlüssel). Ergebnis: bezahlt, Bestätigung der Bank nötig oder abgelehnt.
- Versuche, nächster Versuch und Fehlercode einer Rechnung lesen; Rechnung annullieren.

### Worker (`apps/worker/src/recoveries.ts`, `memberships.ts`)

- `invoice.payment_failed`, `payment_action_required` und das Abo-Ereignis öffnen oder fortschreiben die Rettung. Die E-Mail geht nur beim ersten Fehlschlag.
- `invoice.paid` schliesst die Rettung als gerettet, mit der Buchung. Kündigung, Fristablauf oder eine aufgegebene Rechnung schliessen sie als beendet.
- `checkout.session.completed` im Modus `setup` setzt die Zahlungsart und bezahlt, falls die Seite das nicht schon tat; ohne Fan nach 10 Minuten.
- Ein Lauf alle 15 Minuten in der Warteschlange `payments`:
  - erste E-Mail nachholen, falls sie fehlt;
  - Erinnerung;
  - an der Frist annullieren und kündigen;
  - E-Mail zum Ende.

### API

- **Über den Link, ohne Anmeldung:**
  - `POST /v1/recovery-link` gibt den Stand; `…/checkout`, `…/apply` und `…/retry` zahlen.
  - Der Link steht im Body, nicht in der Adresse.
  - Grenzen: je Adresse 60 Aufrufe pro Stunde, je Rettung 20 Zahlungsaktionen pro Stunde.
- **Angemeldet** dasselbe unter `/v1/me/subscriptions/:id/recovery…`. `GET /v1/me/subscriptions` nennt Betrag, Frist und verbleibende Tage.
- **Studio:** offene Rettungen für «Start» und «gerettete Zahlungen» der letzten 90 Tage je Währung. Die Übersicht ist `private, no-store`, weil sie Adressen nennt.
- **Mandantenmatrix:** 9 neue Einträge.

### Web

- **`/zahlung`:**
  - Inhalt: Creator, Stufe, Betrag, Frist und Zugang.
  - «Zahlungsart aktualisieren» öffnet den eingebetteten Checkout; «Erneut versuchen» zahlt mit der gespeicherten Zahlungsart. Die Bestätigung der Bank läuft über Stripe.js.
  - Ergebnisse: bezahlt, unterwegs, beendet, abgelehnt.
  - Die Seite wird nicht indexiert und nennt keinen Referrer.
  - Nach TWINT setzt sie die Zahlung mit dem Checkout aus dem `sessionStorage` dieses Tabs fort.
- **«Mitgliedschaften»:** Bei offener Zahlung nennt die Karte Betrag, Frist und Zugang. «Zahlungsart aktualisieren» und «Erneut versuchen» öffnen den Dialog «Zahlung nachholen».
- **Studio:**
  - Die Aufgabe auf «Start» steht vor den Aufgaben der Checkliste. «Mitglied ansehen» öffnet die Details.
  - Bei den Mitgliedern gibt es das Segment «Zahlung offen».

### Browser-Tests mit Stripe-Ersatz (Teil 5)

- **Stripe-Ersatz** (`apps/api/test/e2e-stripe-billing.ts`, `e2e-stripe.ts`):
  - **Ablehnungen:** Eine Zahlungsart lehnt ab einem Zeitpunkt jede Zahlung ab (`/e2e/billing/decline`), mit Stripes Codes: Karte `card_declined` mit `insufficient_funds`, TWINT `payment_method_provider_decline`, eine inaktive Ermächtigung `payment_intent_mandate_invalid`.
  - **Smart Retries:** 1, 3 und 6 Tage nach dem ersten Fehlschlag, auf der Uhr des Kunden. Nach dem letzten Fehlschlag wird das Abo gekündigt, wie in F-66 Punkt 1.
  - **Was zählt:** Nur der erste Versuch und Stripes eigene Wiederholungen erhöhen `attempt_count`. Ein Versuch über `invoices.pay` zählt nicht.
  - **Rechnungen:** `POST /v1/invoices/:id/pay` und `/void`. Abgelehnt gibt `402`; verlangt die Bank eine Bestätigung, kommt `invoice_payment_intent_requires_action`. Die Rechnung nennt `attempt_count`, `next_payment_attempt` und `last_payment_error`.
  - **Checkout im Modus `setup`:** speichert die Zahlungsart mit Ermächtigung bei TWINT. TWINT fehlt, wenn ausgeschlossen.
  - **Uhr zurück:** Die Uhr eines neuen Kunden kann einen Monat hinter der echten Zeit beginnen (`/e2e/billing/behind`), wie eine Test Clock, die in der Vergangenheit startet. Die erste Verlängerung fällt dann auf die echte Gegenwart; siehe «Fehler» Punkt 1.
- **Zwei Browser-Tests** (`apps/web/e2e/zahlungsrettung.spec.ts`):
  1. **Kriterium 5**, in dieser Reihenfolge:
     - Die Verlängerung scheitert, und die E-Mail mit dem Link kommt.
     - Der Zugang bleibt offen.
     - Das Studio zeigt die Aufgabe «Noch 7 Tage»; «Mitglied ansehen» öffnet die Details.
     - Das Segment «Zahlung offen» enthält das Mitglied.
     - Stripes zweiter Versuch scheitert, und Aera zählt ihn.
     - Ein Gast ohne Sitzung öffnet den Link und bezahlt mit neuer Karte.
     - Im Stripe-Ersatz ist die Rechnung bezahlt, mit der neuen Zahlungsart. Bei Aera ist die Rettung gerettet, und es gibt zwei Belege.
     - Die Aufgabe ist weg, und die nächste Verlängerung zahlt mit der neuen Karte (drei Belege).
  2. **Die Frist läuft ab**, in dieser Reihenfolge:
     - «Mitgliedschaften» zeigt «Zahlung offen»; «Erneut versuchen» wird abgelehnt und zählt nicht als Stripes Versuch.
     - Die Erinnerung geht 2 Tage vor der Frist hinaus.
     - An der Frist ist die Rechnung annulliert und das Abo gekündigt.
     - Der Zugang ist weg, und die E-Mail zum Ende kommt.
     - Der Link sagt «Diese Zahlung ist nicht mehr offen.», und die Aufgabe ist aus dem Studio verschwunden.

  axe prüft jede neue Ansicht: `/zahlung` offen, mit Checkout und bezahlt; die Aufgabe im Studio; die Karte und den Dialog in «Mitgliedschaften».
- **Vereinfachungen, benannt:**
  - **Frist verschieben.** Aeras Frist läuft auf der echten Zeit. Statt Tage zu warten, verschiebt der Test die Frist in der Datenbank und startet den Lauf der Rettungen sofort, statt auf die nächsten 15 Minuten zu warten (`apps/web/e2e/support/recovery.ts`).
  - **Trigger für eine Transaktion aus.** Der Trigger hält die Frist fest, wie er im Produkt soll. Der Test schaltet ihn deshalb nur für die eine Transaktion aus (`SET LOCAL session_replication_role = 'replica'`). Das braucht den Superuser, den Docker Compose lokal und in der CI hat.
  - Der Produktcode hat dafür keine Testuhr bekommen.

## Fehler, die beim Prüfen gefunden wurden

1. **Die Zugangsprüfungen im Browser hätten nichts bewiesen.**
   - **Ursache:** Der Stripe-Ersatz stellte seine Uhr für die Verlängerung einen Monat vor. Die bezahlte Zeit lag deshalb für Aera, das auf der echten Zeit rechnet, noch einen Monat in der Zukunft. Während der Karenz war der Zugang aus diesem Grund offen, nicht wegen der Rettung. Nach dem Ende blieb er offen, obwohl die Rettung verloren war.
   - **Wie gefunden:** Der zweite Test scheiterte bei «Zugang weg».
   - **Das Produkt rechnet richtig.** Mit Stripe ist das Ende «jetzt» und die bezahlte Zeit vorbei.
   - **Behoben im Ersatz:** Die Uhr des Fans beginnt einen Monat zurück. Die Verlängerung fällt auf die echte Gegenwart, und beide Prüfungen hängen jetzt an der Rettung.
2. **Der Test erwartete den Namen der Seite in der Zusammenfassung von `/zahlung`.** Er steht im Titel; nur im Dialog «Zahlung nachholen» steht er auch in der Zusammenfassung. Das war ein Fehler im Test.
3. **Der Trigger lehnte das Verschieben der Frist ab (AE022).** So soll er sich verhalten; der Test schaltet ihn jetzt für seine eine Transaktion aus (siehe oben).
4. **Der Betrag in der Aufgabe auf «Start» hatte ein anderes Format als die Vorlage.** Aera zeigte «Fan, CHF 5. Danach endet die Mitgliedschaft.», die Vorlage «Studio-Pass, CHF 6.00. …». Gefunden beim Vergleich der Fotos. Die Aufgabe nimmt jetzt dasselbe Format wie die übrigen Beträge im Studio («CHF 5.00»), und der Browser-Test prüft den ganzen Satz.
5. **Der Fotobericht fand den Schalter für die Beispieldaten der Vorlage nicht.** Er liegt in der Vorlage unter «Einstellungen», nicht auf «Start». Das war ein Fehler im Fotobericht; er öffnet jetzt zuerst «Einstellungen».

## Tests

| Bereich | Testfälle neu in diesem Abschnitt | Ergebnis |
| --- | --- | --- |
| Regeln `payments/recovery.test.ts` (Frist, Erinnerung, verbleibende Tage, Anschluss an bezahlte Zeit) und `memberships.test.ts` (Zugang bis zur Frist) | 14 und 2 | Paket domain: 408 von 408 bestanden |
| Konfiguration (`DUNNING_REMINDER_DAYS` kleiner als die Karenz) | 1 | config: 44 von 44 bestanden |
| Datenbank `recoveries.test.ts` (öffnen und fortschreiben, kein Zugang nach einer Pause, eine offene Rettung je Mitgliedschaft, gerettet mit der Buchung, beendet aus drei Gründen, E-Mails je einmal, fällige Erinnerungen und Fristen, Studio, Trigger AE022, Mandantenfilter) und das Segment «Zahlung offen» in `members.test.ts` | 17, dazu Prüfungen in einem bestehenden Fall | Paket db: 389 von 389 bestanden |
| Anbieter `stripe-memberships.test.ts` gegen den nachgebauten Stripe-Server (Stand einer offenen Rechnung, Checkout `setup`, Zahlungsart setzen und bezahlen, Ablehnung, Bestätigung der Bank, nichts doppelt) und `testing-memberships.test.ts` | 12 und 3 | Paket payments: 98 bestanden, **2 übersprungen** (die Sandbox-Tests ohne Schlüssel, F-26) |
| Worker `memberships.test.ts` (Fehlschlag mit Link einmal, Ereignis des Abos zuerst, gerettet, neue Zahlungsart aus dem Checkout, Erinnerung und Ende an der Frist, von Stripe aufgegeben, fehlende E-Mails nachholen, fremde Checkouts) | 15 | worker: 186 von 186 bestanden |
| API `recoveries.test.ts` (Link mit und ohne Anmeldung, falscher Link, Checkout, Bezahlen mit Bank und Ablehnung, «Erneut versuchen», geschlossene Rettung, Grenzen, Fehler des Anbieters, Studio und Kennzahl, gelöschtes Konto) | 15, dazu Fälle in `studio` und `my-memberships` | API: 711 von 711 bestanden |
| Mandantenmatrix mit den neuen Routen | 9 Einträge | Teil der API-Suite, grün |
| E-Mails zur Rettung in de-CH und en (erster Fehlschlag, Erinnerung, Ende) und der signierte Link | 8 | email: 61 von 61 bestanden |
| Web `recovery/model.test.ts` (Link nur im Body, Stand und Ergebnisse, Texte zu Stripes Codes, Rückkehr aus dem Checkout) | 14 | Web: 256 von 256 bestanden |

**Lauf über alle Pakete** (`pnpm typecheck`, `pnpm lint`, `pnpm format:check`, dann `turbo run test --force`), nach allen Änderungen dieses Abschnitts:

- Typen, Lint und Format: **ohne Befund**.
- Bestanden: media 7, config 44, email 61, payments 98 (**2 übersprungen**), web 256, i18n 11, domain 408, access 64, ui 63, cron 35.
- **storage: 1 von 33 fehlgeschlagen.** «prepares the same missing bucket from two places at once» lief in die Zeitgrenze von 30 s, danach auch das Aufräumen (`DeleteBucket`, 60 s). Ursache ist die lokale Umgebung, nicht der Code (siehe unten). Dieser Abschnitt hat das Paket storage nicht geändert; in der CI auf GitHub sind die Tests bestanden.
- db, API und Worker: Turbo hat sie nach dem Fehler in storage abgebrochen.

**Zweiter Lauf von db, API und Worker** (mit `--continue`): **fehlgeschlagen**, wieder wegen der Umgebung. Sieben Tests liefen in die Zeitgrenze, zum Beispiel «keeps Aera’s plans when the provider names a change into a full tier» im Worker und in der API, zwei Fälle der Mandantenmatrix zum Onboarding und drei Fälle zu Plätzen und Stufen. Ich habe den Lauf abgebrochen.

**Ursache beider Fehler:** Der Docker-Dienst auf diesem Rechner läuft nicht mehr; die Container laufen weiter. Die Ausgaben der Container (stdout und stderr) liest damit niemand mehr ab. Der Puffer des Postgres-Containers ist voll, und der Checkpointer bleibt beim Schreiben ins Protokoll stehen. Darauf warten `DROP DATABASE … WITH (FORCE)` und jede Abfrage, die einen Checkpoint braucht, seit über zehn Minuten (gesehen in `pg_stat_activity` und am Prozess des Checkpointers). SeaweedFS antwortet auf `DeleteBucket` nicht mehr (Anlegen 10 ms, Löschen über 15 s); die Ursache ist wohl dieselbe, nachgewiesen habe ich das nicht. Den Docker-Dienst starte ich nicht ohne Alexander neu.

**Dritter Lauf, gegen ein Postgres und ein Redis ausserhalb von Docker** (Postgres 16 auf Port 54329, Redis auf Port 63799, dieselben Migrationen; Speicher und Virenprüfung weiter aus den Containern):

- db 389 von 389 und Worker 186 von 186 **bestanden**.
- API: **2 von 710 fehlgeschlagen**, beide in `access-instance.test.ts`. Ich hatte die API auf die leere Datenbank `postgres` gerichtet statt auf die migrierte `aera_dev`, und diese beiden Tests lesen ohne eigene Testdatenbank. Ein Fehler in meinem Aufruf; mit `aera_dev` bestehen beide.
- Danach im Bericht der Abdeckung: db `members.ts` lag bei **89.58 % der Zweige**. Dieser Abschnitt hat dort das Segment «Zahlung offen» ergänzt, aber in den Tests der Datenbank nicht geprüft (nur über die API). Ergänzt in `members.test.ts`: Das Segment findet genau die Mitgliedschaft mit offener Zahlung, und die Zählung stimmt.

**Vierter Lauf, db und API gegen `aera_dev`:** db 389 von 389 und API 710 von 710 **bestanden**. Danach im Bericht der Abdeckung: API `studio.ts` lag bei **82.6 % der Zweige**. Offen waren die Rückfälle in der Liste der offenen Zahlungen für «Start», die dieser Abschnitt geschrieben hat. Einer davon tritt wirklich ein: Nach einer Pause gibt die Rettung keinen Zugang, also hindert nichts das Mitglied daran, sein Konto zu löschen (F-15). Neu in `recoveries.test.ts`: Die Aufgabe bleibt im Studio, ohne Adresse (das Web zeigt dann «Gelöschtes Konto»).

**Fünfter Lauf, API allein:** **711 von 711 bestanden.**

**Abdeckung** (Anweisungen / Zweige / Funktionen / Zeilen):

| Paket | Anweisungen | Zweige | Funktionen | Zeilen |
| --- | --- | --- | --- | --- |
| domain | 99.26 % | 98.6 % | 98.87 % | 99.4 % |
| db | 98.86 % | 95.45 % | 98.97 % | 98.95 % |
| payments | 99.02 % | 97.52 % | 100 % | 99.2 % |
| access | 99.25 % | 97.39 % | 100 % | 100 % |
| api | 98.62 % | 94.23 % | 99.04 % | 99.4 % |
| worker | 97.61 % | 92.55 % | 98.33 % | 98.43 % |
| email | 100 % | 98.46 % | 100 % | 100 % |

Die Dateien dieses Abschnitts einzeln:

- domain `payments/recovery.ts` 100 % in allen vier Werten; `payments/memberships.ts` 100 / 99.27 / 100 / 100.
- db `recoveries.ts` 98.82 / 95.58 / 100 / 98.66; `members.ts` 100 / 91.66 / 100 / 100 (vor dem ergänzten Test 89.58 % der Zweige); `subscriptions.ts` 98.76 / 96.16 / 100 / 98.93.
- payments `stripe-memberships.ts` 98.58 / 95.69 / 100 / 98.97; `stripe-common.ts` 100 / 98.07 / 100 / 100.
- worker `recoveries.ts` 97.72 / 90 / 100 / 99.15; `memberships.ts` 95.7 / 92.19 / 100 / 97.55.
- API `recoveries.ts` 96.55 / 92.72 / 100 / 100; `routes/recoveries.ts` 100 % in allen vier Werten; `routes/my-memberships.ts` 97.05 / 90.63 / 98.87 / 99.7; `routes/studio.ts` 99.17 / 92.5 / 100 / 99.12.
- API `studio.ts` **98.48 / 84.78 / 100 / 98.27**, also unter 90 % der Zweige. Was dieser Abschnitt dort offen lässt, sind Rückfälle für Fälle, die nicht eintreten: eine Rettung ohne Mitglied (die erste Zahlung legt das Konto an, F-64), ein Mitglied, das die Mitgliederliste nicht kennt, und eine gelöschte Stufe mit offener Zahlung (eine Stufe mit Mitgliedern lässt sich nicht löschen, F-63). Dazu kommen zwei offene Zweige im Export der Mitglieder aus den Abschnitten 12 und 15. Die Datei stellt die Übersicht des Studios zusammen und entscheidet weder über Geld noch über Zugriff; ich habe die Rückfälle deshalb nicht mit künstlichen Daten erzwungen.
- API `app.ts` 98.79 / 88.88 / 100 / 98.73, wie im Bericht zu Abschnitt 20. Dieser Abschnitt hat dort nur die Routen der Rettung eingehängt, ohne Zweig.
- email `recovery-link.ts` 100 %.

**Unter 90 %** liegen ausser API `studio.ts` (oben) nur Dateien aus früheren Abschnitten, die dieser Abschnitt nicht geändert hat: access `resolvers.ts` (88.46 % der Zweige, Abschnitt 14), domain `creator/look.ts` und `money/currency.ts`, email `ids.ts`, worker `post-mail.ts`, db `client.ts`, in der API `request-id.ts` und `routes/admin.ts`. db `exports.ts` lag im dritten Lauf bei 86.66 % der Zweige, im vierten bei über 90 %; der Unterschied kommt wie schon im Bericht zu Abschnitt 20 nicht aus diesem Abschnitt. Zur Zahlungs- oder Zugriffslogik gehört davon nur `resolvers.ts`.

**Was die BAUPLAN-Tests verlangen:**

- **Ende-zu-Ende im Stripe-Testmodus mit Test Clocks:** **nicht gelaufen** (F-26). Statt dessen der ganze Weg gegen den Stripe-Ersatz, mit der Uhr des Ersatzes statt Test Clocks.
- **Kriterium 5** (Zahlung schlägt fehl, Link, neue Karte ohne Anmeldung, Zugang ohne Unterbruch): Browser-Test 1, bei 390 und 1440 px.
- **Frist läuft ab** (Erinnerung, Ende, Zugang weg, E-Mail): Browser-Test 2.

**Ende-zu-Ende** (`apps/web/e2e/zahlungsrettung.spec.ts`, bei 390 und 1440 px), lokal nur Chromium, gegen den Ersatz für die Stripe-API und für Stripe.js. Was die beiden Tests prüfen, steht oben unter «Browser-Tests mit Stripe-Ersatz». axe läuft je Breite 7-mal, ohne blockierenden Befund.

**Läufe lokal** (nur Chromium installiert; Firefox und WebKit laufen in der CI):

- Die ersten Läufe von `zahlungsrettung.spec.ts` sind **fehlgeschlagen**; die Gründe stehen unter «Fehler» 1 bis 3.
- Nach den Korrekturen am Ersatz, weil die Browser-Tests der Abschnitte 19 und 20 denselben Ersatz brauchen: `zahlungsrettung.spec.ts` und `mitgliedschaften.spec.ts` bei 390 px **7 von 7 bestanden**, `mitgliedschaften.spec.ts` und `kauf.spec.ts` bei 1440 px **9 von 9 bestanden**.
- Die **ganze Browser-Suite** (`playwright test` bei 390 und 1440 px, Chromium): **158 von 158 bestanden** (7.2 Minuten).
- **Fotos** (`pnpm --filter @aera/web report:photos zahlungsrettung`): Der Bericht mit offener Zahlung ist zuerst **fehlgeschlagen** (Fehler 5), danach **bestanden**; der Bericht nach der Frist **bestanden**.
- Nach der Korrektur des Betrags im Studio (Fehler 4): `zahlungsrettung.spec.ts` und `studio.spec.ts` bei beiden Breiten **12 von 12 bestanden**. Die ganze Suite lief danach lokal nicht mehr; sie läuft in der CI auf diesem Commit.

## Ansichten im Browser (390 und 1440 px)

Die Bilder liegen in `docs/berichte/bilder/21-zahlungsrettung/`. Neu erzeugen mit `pnpm --filter @aera/web report:photos zahlungsrettung`. Wo die Vorlage die Ansicht hat, steht sie links und Aera rechts (`…-vorlage-aera.jpg`). Für die Vorlage schaltet der Fotobericht ihre Beispieldaten ein und wählt im Segment «Zahlung offen». Die Seite `/zahlung`, der Fan-Bereich und der Dialog haben keine Vorlage (F-06). Beispiel ist eine Musik-Seite mit der Stufe «Fan» (CHF 5) und einem Mitglied, dessen erste Verlängerung fehlschlägt.

| Ansicht | Bilder |
| --- | --- |
| Studio › Start mit der Aufgabe, Vorlage und Aera | `studio-start-1440-vorlage-aera.jpg`, `studio-start-390-vorlage-aera.jpg` |
| Studio › Mitglieder, Segment «Zahlung offen», Vorlage und Aera | `studio-mitglieder-1440-vorlage-aera.jpg`, `studio-mitglieder-390-vorlage-aera.jpg` |
| Studio: Mitglied-Details nach «Mitglied ansehen» | `studio-mitglied-1440-aera.jpg`, `studio-mitglied-390-aera.jpg` |
| Fan-Bereich «Mitgliedschaften» mit offener Zahlung (ganze Seite) | `mitgliedschaften-1440-aera.jpg`, `mitgliedschaften-390-aera.jpg` |
| Die Karte der Mitgliedschaft (Ausschnitt) | `mitgliedschaften-karte-1440-aera.jpg`, `mitgliedschaften-karte-390-aera.jpg` |
| Dialog «Zahlung nachholen» nach einem abgelehnten Versuch | `mitgliedschaften-nachholen-1440-aera.jpg`, `mitgliedschaften-nachholen-390-aera.jpg` |
| `/zahlung` über den Link, ohne Anmeldung | `zahlung-offen-1440-aera.jpg`, `zahlung-offen-390-aera.jpg` |
| `/zahlung` mit «Neue Zahlungsart» (Checkout) | `zahlung-zahlungsart-1440-aera.jpg`, `zahlung-zahlungsart-390-aera.jpg` |
| `/zahlung` bezahlt | `zahlung-bezahlt-1440-aera.jpg`, `zahlung-bezahlt-390-aera.jpg` |
| `/zahlung` nach Ablauf der Frist | `zahlung-vorbei-1440-aera.jpg`, `zahlung-vorbei-390-aera.jpg` |

- **Studio › Start:** Die Aufgabe steht wie in der Vorlage als erste unter «Offene Aufgaben», mit dem Abzeichen «Noch 7 Tage», der Zeile «Fan, CHF 5.00. Danach endet die Mitgliedschaft.» und «Mitglied ansehen». Danach folgen die Aufgaben der Checkliste. Bei 390 px steht «Mitglied ansehen» wie in der Vorlage unter dem Text. Aera nennt die E-Mail-Adresse statt eines Namens, weil Konten nur eine E-Mail-Adresse haben (F-46, wie seit Abschnitt 12 in der Mitgliederliste). Die Geld-Kennzahlen zeigen «–», wie seit Abschnitt 12 (Einnahmen folgen mit Abschnitt 23).
- **Studio › Mitglieder:** Segment, Abzeichen und Zeile wie in der Vorlage. Die Spalte heisst «E-Mail» statt «Name», aus demselben Grund. Die Chips der Stufen sind die echten Stufen der Seite («Fan», «Backstage»), in der Vorlage ihre Beispielstufe «Studio-Pass».
- **Studio: Mitglied-Details:** der Dialog aus Abschnitt 12 mit dem Stand «Zahlung offen».
- **Betrag:** Im Studio steht er wie in der Vorlage mit Rappen («CHF 5.00», siehe Fehler 4), ebenso in den E-Mails, wie in allen E-Mails seit Abschnitt 19. Auf `/zahlung` und im Fan-Bereich steht er wie die übrigen Preise für Fans im Web, etwa auf den Stufenkarten («CHF 5»).
- **`/zahlung`:** Der Titel endet mit einer kursiven Zeile, wie auf den übrigen Seiten ohne Vorlage (etwa nach dem Anmelden). Darunter stehen Stufe, Betrag und Frist mit den verbleibenden Tagen und der Satz zum Zugang. Bei 390 px stehen die Knöpfe untereinander.
- **«Neue Zahlungsart»:** Wo in Produktion Stripes Formular steht, zeigt der Ersatz für Stripe.js vier Testknöpfe, wie in Abschnitt 20. Wie Stripes Formular hier aussieht, zeigt erst der Testmodus (F-26).
- **Fan-Bereich:** Die Karte nennt Betrag, Frist und Zugang über den Aktionen. Der Dialog «Zahlung nachholen» zeigt die Meldung zum abgelehnten Versuch in der Farbe der Fehlermeldungen.
- **Ganze Seiten bei 390 px:** Die feste Leiste unten im Studio liegt im Bild über dem Inhalt, wie in der Vorlage.
- Die Namen der Beispielseiten enthalten eine Zufallsfolge («Mara mxkq…»), weil jeder Lauf eigene Seiten anlegt.

## Entscheidungen in diesem Abschnitt

Keine davon greift einer offenen Frage vor; jede lässt sich ändern.

- **F-66 gebaut wie vorgeschlagen:**
  - Karenz 7 Tage ab dem ersten Fehlschlag, Erinnerung 2 Tage vor der Frist (beides Konfiguration).
  - Ende durch Aera: Rechnung annullieren, Abo sofort kündigen.
  - Drei E-Mails an das Mitglied, keine bei weiteren Fehlschlägen und keine bei Erfolg.
  - Link ohne Anmeldung nur für diese Mitgliedschaft, solange die Rettung offen ist.
  - Keine E-Mail an den Creator.
  - Die Stripe-Einstellung (Punkt 1) kommt in die Anleitung für den Start (Abschnitt 29).
- **F-60 Punkt 3** (offen): Nach einer Pause gibt es während der Rettung keinen Zugang, wie vorgeschlagen.
- **Betrag im Studio mit Rappen, für Fans ohne:** siehe «Ansichten».
- **Neue Texte ohne Vorlage** (F-06): die Seite `/zahlung`, der Hinweis auf der Karte und der Dialog «Zahlung nachholen», die drei E-Mails; alle englischen Texte (F-27).

## Abweichungen vom Plan

- **Erste E-Mail nachholen:** Der Lauf alle 15 Minuten schickt die erste E-Mail auch nach, falls sie beim Ereignis nicht hinausging. Das stand nicht im Plan.
- **Nachzahlung ohne Fan:** Nach einem Checkout für eine neue Zahlungsart zahlt der Worker erst nach 10 Minuten. So zahlt zuerst die Seite, und der Fan sieht das Ergebnis.
- **Studio-Übersicht:** Sie ist jetzt `private, no-store`, weil sie mit den offenen Rettungen E-Mail-Adressen nennt.
- **Segment «Zahlung offen»:** Es kam nicht neu ins db-Modul der Rettungen. Die Mitgliederliste hatte es seit Abschnitt 20 (`segment=past_due`); dieser Abschnitt zeigt es im Studio.
- **Bestätigung der Bank:** `confirmWithStripe` liegt jetzt in `components/memberships/confirm.ts` und dient dem Beitritt und der Rettung.
- **Prüfung:** Die Uhr des Stripe-Ersatzes kann einen Monat zurück beginnen. Der Test verschiebt die Frist in der Datenbank, mit dem Trigger für diese eine Transaktion aus (siehe «Browser-Tests»).

## Was nicht gebaut ist, und warum

- **Ende-zu-Ende im Stripe-Testmodus mit Test Clocks** (BAUPLAN-Test): kein Schlüssel; `api.stripe.com` und `js.stripe.com` sind in dieser Umgebung gesperrt (F-26). Erst dieser Test zeigt, ob Stripes Smart Retries, `invoices.pay` mit neuer Zahlungsart und das Annullieren genau so antworten wie der Ersatz.
- **Die Einstellung der Smart Retries im Stripe-Dashboard:** Sie lässt sich nicht über die API setzen. Sie kommt in die Anleitung für den Start (Abschnitt 29, F-66 Punkt 1).
- **«Fehlgeschlagen», «Gerettet» und die Kennzahl «Gerettete Zahlungen» unter Einnahmen:** Die API liefert die Kennzahl; angezeigt wird sie mit Abschnitt 23.

## Was offen bleibt

- F-26 (Stripe-Testmodus), F-60 Punkt 3 und die Antwort auf F-66.
- Die Prüfung im Stripe-Testmodus mit Test Clocks, sobald es einen Testschlüssel gibt und das Netz `api.stripe.com` und `js.stripe.com` zulässt.
- Der Docker-Dienst auf diesem Rechner: Er muss neu starten, damit Postgres und SeaweedFS in den Containern wieder antworten (siehe «Tests»). Bis dahin laufen die Tests gegen das Postgres und Redis ausserhalb von Docker.

## CI

- Lauf 49011323692 auf `d13b914` (Abschnitt fertig): «Lint, types, tests» **erfolgreich** (18:39 bis 19:15 UTC).
- Lauf 49008172238 auf `a299018` (Teil 5 in Arbeit): **erfolgreich**.
