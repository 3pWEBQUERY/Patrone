# Baubericht Abschnitt 2: Kern-Datenmodell

**Datum:** 11.12.2026
**Stand:** gebaut und geprüft. Kein Haltepunkt; weiter mit Abschnitt 3.

## Kurz

- Die vier Regeln aus `CLAUDE.md` setzt jetzt der Code durch, zum Teil auch die Datenbank selbst:
  - Geld ist ein eigener Typ.
  - Das Kontobuch wird nur ergänzt und ist je Buchung ausgeglichen; das prüfen Trigger.
  - Es gibt genau eine Zugriffsprüfung `canAccess`.
  - Jeder Datenzugriff hängt an einem Creator.
- Ein Architekturtest prüft die Regeln 1, 2 und 4 im Quelltext aller Apps und Pakete.
- Die Mandanten-Testmatrix steht. Sie kennt jede Route der API und prüft, dass keine Antwort Daten eines fremden Creators enthält.
- Neu ist der Dienst `apps/cron` mit dem Job `trash`, der den Papierkorb nach 30 Tagen leert.
- Unterwegs habe ich zwei Fehler gefunden und behoben: eine Lücke in der Mandantentrennung (`$parent`) und einen kaputten Produktions-Build der API.

## Was gebaut ist

### Geld (`packages/domain`)
- `Money` ist ein Betrag als `bigint` in der kleinsten Einheit, zusammen mit dem Währungscode. Kommazahlen kommen nirgends vor.
- Die Nachkommastellen je Währung kommen aus den Daten von `Intl` (CHF, EUR, USD 2; JPY 0). Damit ist keine Währung fest eingebaut.
- Rechnen: Addieren und Subtrahieren nur in derselben Währung. Multiplizieren und Teilen mit wählbarer Rundung (kaufmännisch, Banker, auf, ab, Boden, Decke). Dazu Anteile in Basispunkten und Runden auf ein Vielfaches (z. B. 0.05 CHF für F-10).
- **Aufteilen ohne Rundungsverlust:** Restbeträge gehen nach der Methode des grössten Rests an die Teile. Die Summe der Teile ist immer der Ausgangsbetrag; das prüfen Eigenschaftstests.
- Formatierung für de-CH und en, in zwei Stilen:
  - «Betrag» mit allen Nachkommastellen, wie im Studio der Vorlage: «CHF 1'234.50».
  - «Preis» ohne «.00», wie in den Preisen der Vorlage: «CHF 5», «CHF 5.50».

### Kontobuch
- **Aufbau:** Eine Buchung (`ledger_transactions`) hat mindestens zwei Zeilen (`ledger_entries`). Positiv heisst Soll, negativ Haben.
- **Buchungssätze** bildet `domain`: `buildJournal` und `buildReversal`. `postJournal` in `packages/db` schreibt eine Buchung mit allen Zeilen in einer einzigen Datenbank-Transaktion.
- **Idempotenz:** Jede Buchung hat einen eindeutigen Schlüssel, etwa die Ereignis-ID von Stripe.
  - Wird derselbe Schlüssel ein zweites Mal gesendet, bucht `postJournal` nichts und gibt die erste Buchung zurück.
  - Das gilt auch, wenn beide Aufrufe gleichzeitig kommen; der Test schickt sechs parallel.
  - Derselbe Schlüssel mit anderem Inhalt ist ein Fehler.
  - Das ist die Grundlage für Kriterium 10, doppelter Webhook (Abschnitt 18).
- **Gegenbuchungen** verweisen auf das Original. Je Buchung gibt es höchstens eine, und sie muss das Original Zeile für Zeile spiegeln.
- **Schutz in der Datenbank:** Die Regeln sind in `packages/db/README.md` beschrieben.

  | Code  | Wird abgelehnt |
  | ----- | --- |
  | AE001 | UPDATE, DELETE und TRUNCATE auf Kontobuch und Audit-Protokoll |
  | AE002 | Buchung ohne Summe null je Währung, geprüft beim COMMIT |
  | AE003 | Gegenbuchung, die das Original nicht spiegelt |
  | AE004 | Zeilen, die nachträglich an eine Buchung gehängt werden |
  | AE005 | Zugriffsrecht gelöscht, Widerruf zurückgenommen oder etwas anderes als Ende und Widerruf geändert |

- **Kontenplan, Startfassung:**
  - `processor_balance` (Guthaben beim Zahlungsanbieter)
  - `payment_fee` (Gebühr des Anbieters)
  - `platform_fee` (Plattformgebühr)
  - `tax_payable` (Steuer)
  - `creator_payable` (Anteil Creator)

  Welche Zeilen eine Zahlung genau erzeugt, hängt vom Gebührenmodell und der Steuerrolle ab (PRD Abschnitt 2, offen). Die Buchungsregeln baue ich deshalb erst in Abschnitt 18. Die Tests hier nutzen ausgeglichene Beispielwerte ohne fachliche Aussage.

### Zugriffsprüfung (Regel 1)
- **Der Entscheid** `decideAccess` in `domain` ist eine reine Funktion. Er prüft in dieser Reihenfolge:
  1. öffentlich
  2. nicht angemeldet: Anmeldung nötig
  3. Inhaberin oder Inhaber des Creators
  4. ein gültiges, passendes Zugriffsrecht
  5. sonst kein Zugriff
- **Gültig** ist ein Zugriffsrecht ab `starts_at` (einschliesslich) bis `ends_at` (ausschliesslich), solange es nicht widerrufen ist.
- **`canAccess`** in der API (`apps/api/src/access/`) lädt die Fakten und ruft `decideAccess` auf:
  - die Zugangsregeln der Ressource, über einen Resolver je Ressourcentyp
  - die aktiven Zugriffsrechte, an den Creator gebunden
  - die Rolle im Creator-Team
- **Unbekannt** sind unbekannte Typen, ungültige IDs und Ressourcen eines anderen Creators; sie gelten als «nicht gefunden».
- **Resolver** gibt es noch keine. Sie kommen mit den Tabellen: Stufen und Produkte in Abschnitt 7, Beiträge in Abschnitt 8.

### Mandantentrennung (Regel 4)
- **Gebundener Zugang:** `db.forCreator(creatorId)` liefert Zugriff auf die Modelle, gebunden an diesen Creator.
  - Die Bindung setzt `creator_id` in jedes `where` und jedes `data` ein.
  - Nennt eine Abfrage einen anderen Creator, bricht sie mit `TenantScopeError` ab. Die API antwortet darauf mit 404 und schreibt den Fehler ins Log.
  - Zeilen des Kontobuchs hängen über einen zusammengesetzten Fremdschlüssel `(transaction_id, creator_id)` an ihrer Buchung.
- **Ungefilterter Zugang** geht nur über `db.withPlatformAccess(…)`. Der Aufruf schreibt vorher einen Audit-Eintrag mit Akteur, Aktion, Ziel und Grund.
- **Jede Route erklärt in `config.tenancy`, wessen Daten sie liefert:**
  - `none` (mit Begründung), `creator`, `self` oder `platform`
  - Fehlt die Angabe, startet die API nicht.
- **Mandanten-Testmatrix** (`apps/api/test/tenancy/`):
  - Jede registrierte Route braucht einen Eintrag, auch die automatischen HEAD-Routen. Fehlt einer oder ist einer zu viel, schlägt der Test fehl.
  - Creator A wird mit zehn Merkmalen angelegt: die IDs von Creator, Inhaberin, Fan, Stufe, Zugriffsrecht und Buchung, dazu Kürzel, zwei E-Mail-Adressen und Idempotenz-Schlüssel. Jede Route wird als Aussenstehender aufgerufen, und keines der Merkmale darf in Kopfzeilen oder Antwort stehen. Geprüft wird ohne Gross- und Kleinschreibung und bei IDs auch ohne Bindestriche.
  - Ein Gegentest beweist, dass der Detektor anschlägt: Eine absichtlich undichte Route wird erkannt.
  - Heute gibt es nur Routen ohne Creator-Daten (Health, OpenAPI). Ab Abschnitt 3 meldet sich der Runner als Creator B und als Fan ohne Zugriffsrecht an.

### Architekturtest (`apps/api/test/architecture.test.ts`)
Durchsucht den Quelltext aller Apps und Pakete (ohne generierten Code):

| Regel | Erlaubt nur in |
| --- | --- |
| Zugriffsrechte lesen (Regel 1) | `apps/api/src/access/`; dazu `packages/db/src/tenant.ts`, das die gebundenen Zugänge erzeugt |
| Buchungen schreiben (Regel 2) | `packages/db/src/ledger.ts` |
| Handgeschriebenes SQL über Prisma (Regel 4) | `packages/db/src/trash.ts`, mit geprüftem Tabellennamen |

- Jede Ausnahme muss noch gebraucht werden. Sonst schlägt der Test fehl, damit keine Ausnahme vergessen herumliegt.

### Audit-Protokoll und Schalter
- **`audit_log`:**
  - wird nur ergänzt; die Zeit setzt die Datenbank
  - genau ein Akteur: ein Konto oder ein Dienst
  - Aktion, Ziel und Grund sind Pflicht
- **`feature_flags`** (PRD A-9): Unbekannte Schalter gelten als aus. Jede Änderung schreibt den Wert vorher und nachher ins Audit-Protokoll.

### Weiches Löschen und Cron (`apps/cron`)
- **Papierkorb:** Tabellen mit `deleted_at` stehen in `SOFT_DELETE_TABLES`. Ein Test vergleicht die Liste mit der Datenbank.
- **`purgeTrash`** entfernt in Stapeln, was länger als `TRASH_RETENTION_DAYS` im Papierkorb liegt, und protokolliert jeden Lauf.
- **Neuer Dienst `apps/cron`:**
  - Aufruf mit `node dist/main.js <job>`.
  - Logs als JSON über pino.
  - Exit-Codes: 0 erfolgreich, 1 Job fehlgeschlagen, 64 falscher Aufruf, 78 Konfiguration unvollständig.
  - Die Konfiguration liest `loadCronConfig` in `packages/config`.
- **Noch leer:** Die Liste hat noch keinen Eintrag. Die ersten Tabellen mit Papierkorb kommen in Abschnitt 4 (Uploads) und 8 (Beiträge). Dort kommt auch der Lesefilter dazu, damit gelöschte Zeilen nur im Papierkorb erscheinen.

### Datenmodell (`packages/db`)
- Prisma 7.10.1 mit dem Treiber-Adapter für `pg`.
- Tabellen: `users`, `creators`, `creator_members` (vorerst nur Rolle Inhaber, genau eine je Creator), `entitlements`, `ledger_transactions`, `ledger_entries`, `audit_log`, `feature_flags`.
- Eine Migration: `20261211063617_kern_datenmodell`, mit einem handgeschriebenen Teil für Prüfregeln und Trigger.
- Ein Test vergleicht Migration und `schema.prisma` mit `prisma migrate diff` und findet keinen Unterschied.

## Gefundene Fehler

1. **Lücke in der Mandantentrennung, durch einen Test gefunden.**
   - **Lücke:** Die Prisma-Modelle im gebundenen Zugang führten über `$parent` zum ungebundenen Client. `tenant.entitlement.$parent.user.findMany()` hätte alle Konten geliefert.
   - **Behebung:** Der gebundene Zugang gibt jetzt nur noch die Abfragemethoden heraus, gebunden und eingefroren.
   - **Absicherung:** Ein Test prüft, dass es kein `$parent` mehr gibt.
2. **Der Produktions-Build der API startete nicht mehr.**
   - **Fehler:** Seit dem Einbinden von `@aera/db` bündelte tsup `pg` und Prisma in die ESM-Datei. Beim Start kam «Dynamic require … is not supported». Die Tests liefen trotzdem, weil sie den Quelltext nutzen, nicht den Build.
   - **Behebung:** `pg`, `@prisma/client` und `@prisma/adapter-pg` sind jetzt Abhängigkeiten von API und Cron und bleiben ausserhalb des Bündels.
   - **Absicherung:** Neuer CI-Schritt: Er startet die gebaute API, verlangt 200 von `/v1/health` und lässt den gebauten Cron-Job `trash` laufen.

## Tests

| Paket | Tests | Ergebnis | Abdeckung (Anweisungen / Zweige / Funktionen / Zeilen) |
| --- | --- | --- | --- |
| `domain` | 77 | bestanden | 99,5 / 98,0 / 100 / 99,4 % |
| `db` | 54 | bestanden | 99,5 / 97,0 / 100 / 99,4 % |
| `api` | 41 | bestanden | 98,1 / 93,8 / 96,2 / 99,0 % |
| `cron` | 7 | bestanden | 97,4 / 92,9 / 100 / 100 % |
| `config` | 8 | bestanden | – |
| `ui`, `i18n`, `web` (unverändert) | 61, 11, 2 | bestanden | – |

- **Grenze 90 %:** Für `domain`, `db`, `api` und `cron` ist sie im Test eingestellt und lässt ihn sonst fehlschlagen.
- **Auswahl der Tests:**
  - Eigenschaftstests für Geld: Aufteilen ergibt immer die Summe; Rechnen bleibt ganzzahlig.
  - Kontobuch gegen die echte Datenbank: unausgeglichen, eine Zeile, nachträglich angehängte Zeile, UPDATE, DELETE, TRUNCATE, falsche Gegenbuchung, doppelter und paralleler Idempotenz-Schlüssel.
  - Entscheidungstabelle für `decideAccess` mit 24 Fällen plus Eigenschaftstests.
  - `canAccess` gegen die Datenbank: abgelaufen, genau am Ende, widerrufen, künftig, falscher Creator, andere Stufe, Einzelkauf, Follower-Beitrag, Inhaber, anonym, ungültige Eingaben.
  - Mandantentrennung: fremder Creator in `where` und `data`, zusammengesetzte Schlüssel, Creator-Wechsel, kein `$parent`.
  - Mandantenmatrix, Architekturtest, Cron-Aufrufe mit allen Exit-Codes.
- **Weitere Prüfungen:**
  - `pnpm lint`, `pnpm typecheck`, `pnpm format:check` und `pnpm build` laufen ohne Fehler.
  - Die gebaute API antwortete lokal mit 200 auf `/v1/health`.
  - Der gebaute Cron-Job `trash` endete mit Exit-Code 0.
  - `prisma migrate deploy` meldet keine ausstehende Migration.
- **Nicht lokal gelaufen:** Die Ende-zu-Ende-Tests mit Playwright habe ich nicht erneut gestartet, weil dieser Abschnitt keine Ansicht ändert. Sie laufen im CI.
- **CI** (GitHub Actions, Commit `7ab86bf`): alle Schritte bestanden. Dazu gehören die Migrationen mit `prisma migrate deploy`, die Tests mit Abdeckungsgrenze, der Start der gebauten API und des Cron-Jobs sowie die Ende-zu-Ende-Tests in Chromium, Firefox und WebKit bei 390 und 1440 px.

## Abweichungen vom Bauplan
- **Mandantenmatrix:** liegt bei den API-Tests, nicht in einem Paket `testing`. Sie hängt an den Routen der API. Das Paket `testing` entsteht, sobald API und Web dieselben Testdaten-Fabriken brauchen.
- **Testdatenbanken:** kommen aus `@aera/db/testing`.
- **Neu dazugekommen:**
  - der Dienst `apps/cron`; im Bauplan stand nur die Aufgabe im Cron
  - der Architekturtest

## Grenzen und was offen bleibt
- **Superuser:** Die Trigger schützen gegen Fehler im Code, nicht gegen jemanden mit Superuser-Rechten. Für Abschnitt 29 ist eingeplant: ein eigener Datenbank-Benutzer für die Dienste ohne Besitz an den Tabellen und Prüfung von Row Level Security.
- **Relationsfilter:** Filter über Relationen (`where: { transaction: … }`) bindet die Erweiterung nicht zusätzlich an den Creator. Die Fremdschlüssel enthalten dort, wo es nötig ist, `creator_id`.
- **Rollen im Creator-Team:** Es gibt vorerst nur die Rolle Inhaber. Weitere Rollen kommen in Stufe 2; das Datenmodell lässt sie zu.
- **Buchungsregeln:** Sie fehlen noch und hängen vom offenen Gebührenmodell und der Steuerrolle ab. Sie kommen nach HALT B in Abschnitt 18.
- **Neue Fragen:** keine.
