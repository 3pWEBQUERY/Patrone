# Baubericht Abschnitt 21: Zahlungsrettung

**Datum:** 12.12.2026
**Stand:** Entwurf; die ganze Browser-Suite, die Fotos und die CI folgen. Gebaut und lokal geprüft, gegen den lokalen Stripe-Ersatz. Er kennt jetzt abgelehnte Zahlungen, Stripes Wiederholversuche und den Checkout für eine neue Zahlungsart. Die **Prüfung im Stripe-Testmodus mit Test Clocks ist nicht gelaufen**: Es gibt keinen Testschlüssel, und das Netz dieser Umgebung lässt `api.stripe.com` und `js.stripe.com` nicht durch (F-26). CI: siehe unten.

Gebaut gegen PRD B-1 (Zahlungsrettung), mit dem Abnahmekriterium **5**: Eine Zahlung schlägt fehl, der Fan bekommt den Link, aktualisiert die Karte ohne Anmeldung, und der Zugang bleibt ohne Unterbruch. Die Vorlage gibt die Aufgabe auf «Start» im Studio und das Segment «Zahlung offen» bei den Mitgliedern vor. Die Seite für den Link, die Texte an das Mitglied und den Ablauf mit Fristen hat sie nicht; dazu kam die Frage **F-66**, gebaut wie vorgeschlagen. Der Abschnitt ging in sechs Commits:

| Teil | Commit | Inhalt |
| --- | --- | --- |
| Plan | `66329b2` | Frage F-66, Plan im BAUPLAN |
| 1–2 | `53d2d2a` | Regeln, Tabelle `payment_recoveries`, db-Modul, Anbieter, Worker, E-Mails |
| 3 | `4a840f2` | API für den Link, den Fan-Bereich und das Studio |
| 4 | `b988140` | Web: Seite `/zahlung`, «Mitgliedschaften», Studio |
| 5 | dieser | Stripe-Ersatz für die Rettung, Browser-Tests, Fotos, Bericht |
| – | folgt | Ergebnis der CI |

## Kurz

- **Was Stripe macht:** Stripe versucht eine fehlgeschlagene Verlängerung selbst erneut (Smart Retries). Den Zeitplan stellt man nur im Dashboard ein; die Einstellung steht in F-66 und kommt in die Anleitung für den Start (Abschnitt 29).
- **Was Aera macht:** Beim ersten Fehlschlag öffnet der Worker eine Rettung mit Frist. Die Karenz dauert **7 Tage ab dem ersten Fehlschlag** (`DUNNING_GRACE_DAYS`). Bis dahin bleibt der Zugang offen, wenn die Rechnung an bezahlte Zeit anschliesst; nach einer Pause gibt es ihn nicht (F-60, Punkt 3).
- **E-Mails an das Mitglied** (de-CH und en):
  - beim ersten Fehlschlag;
  - 2 Tage vor der Frist (`DUNNING_REMINDER_DAYS`);
  - am Ende.
  Jede hat einen signierten Link auf `/zahlung`. Bei weiteren Fehlschlägen und bei Erfolg gibt es keine E-Mail.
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
