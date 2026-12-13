# Baubericht Abschnitt 29: Bereitstellung auf Railway

**Datum:** 13.12.2026
**Stand:** in Arbeit. Teil 1 (getrennte Datenbank-Benutzer) ist gebaut und lokal geprüft; auf Railway ist er noch nicht ausgeliefert, das folgt mit Teil 3. CI: siehe unten.

Freigabe am 13.12.2026 («FREIGABE ERTEILT!») nach HALT C. Der Plan steht im BAUPLAN unter Abschnitt 29. Neue Fragen: **F-78** (Sicherung ausserhalb von Railway), **F-79** (Produktion vor Domain, Rechtstexten und Stripe-Freigabe), **F-80** (Row Level Security).

| Teil | Commit | Inhalt |
| --- | --- | --- |
| Plan | `c523c3a` | Plan im BAUPLAN, Freigabe, Fragen F-78 und F-79 |
| 1 | dieser Commit | Datenbank-Benutzer `aera_owner` und `aera_app`, Skript `deploy:database`, Tests mit der eingeschränkten Rolle, Frage F-80; längerer Marker in der Mandantenmatrix (siehe «Fehler») |

## Teil 1: Getrennte Datenbank-Benutzer

### Warum

Bisher verbinden sich auf Railway alle Dienste mit dem Superuser der Datenbank. Damit könnte ein Fehler im Code oder ein Angriff über eine Lücke die Schutzregeln der Datenbank selbst abschalten, zum Beispiel die Trigger, die das Kontobuch nur ergänzen lassen (Regel 2). Der BAUPLAN verlangt deshalb für diesen Abschnitt einen eigenen Benutzer für die Migrationen und einen eingeschränkten für die Dienste.

### Was gebaut ist

- **Zwei Rollen:**
  - `aera_owner` besitzt Schema, Tabellen, Sequenzen, Funktionen und Typen und führt die Migrationen aus.
  - `aera_app` darf lesen, einfügen, ändern und löschen, Sequenzen benutzen und Funktionen ausführen, sonst nichts. Tabellen aus späteren Migrationen bekommen diese Rechte von selbst (`ALTER DEFAULT PRIVILEGES`).
  - Beide Rollen haben keine Sonderrechte (kein Superuser, kein Anlegen von Datenbanken oder Rollen, keine Replikation, kein Umgehen von Row Level Security), erben nichts und sind in keiner anderen Rolle Mitglied.
- **`pnpm --filter @aera/db deploy:database`** läuft vor jedem Start (auf Railway im `preDeploy` des api-Dienstes, ab Teil 3):
  1. meldet sich mit `DATABASE_ADMIN_URL` an, legt die Rollen an oder richtet sie, übergibt alle Objekte an `aera_owner` und setzt die Rechte;
  2. führt `prisma migrate deploy` als `aera_owner` aus (`DATABASE_MIGRATION_URL`);
  3. setzt die Rechte noch einmal, damit `aera_app` auch auf neuen Tabellen arbeiten kann und nicht an `_prisma_migrations` kommt.
  - Alles geschieht in einer Transaktion unter einer Sperre. Läuft das Skript zweimal gleichzeitig, wartet das zweite. Ein Lauf ohne Änderung schreibt nichts.
  - Scheitert eine Migration, bricht das Skript mit einem Fehler ab, und der Start unterbleibt.
  - Ausgegeben werden nur Rollennamen und Zahlen. Bei falscher Konfiguration endet das Skript mit Code 78 und einer Meldung ohne Werte.
- **Passwörter:**
  - Sie kommen aus den Variablen, nie aus dem Repository.
  - Postgres bekommt nur den SCRAM-Verifier, der im Skript berechnet wird. Das Passwort steht so auch nicht in einem Log des Servers.
  - Die Konfiguration (`loadDatabaseRolesConfig` in `@aera/config`) prüft, dass die drei Adressen auf denselben Server und dieselbe Datenbank zeigen, drei verschiedene Benutzer nennen und Passwörter mit 16 bis 128 druckbaren Zeichen haben.
- **`prisma.config.ts`** nimmt für Migrationen `DATABASE_MIGRATION_URL`, wenn sie gesetzt ist, sonst wie bisher `DATABASE_URL`. Lokal ändert sich nichts.
- **Tests mit der eingeschränkten Rolle:**
  - Die Tests von API, Worker und Cron verbinden sich jetzt wie die Dienste auf Railway mit einer Rolle, der nichts gehört (`AERA_TEST_DATABASE_ROLE=app` in den drei `vitest.config.ts`). Jede Test-Datenbank durchläuft dabei dieselbe Einrichtung wie vor einem Start auf Railway.
  - Die CI beweist so bei jedem Push, dass die Dienste keine Besitzerrechte brauchen.
  - Zwei Testhilfen datieren Buchungen zurück und müssen dafür den Trigger des Kontobuchs kurz abschalten (`apps/api/test/income.test.ts`, `apps/worker/test/income.test.ts`). Sie nehmen dafür bewusst den Superuser (`testDb.adminUrl`).
  - Ein Wächtertest (`apps/api/test/database-role.test.ts`) schlägt fehl, sobald die Tests wieder mit mehr Rechten laufen.
  - Die Testrollen heissen `aera_test_owner` und `aera_test_app`. Ihre Passwörter werden aus `DATABASE_URL` abgeleitet und stehen nirgends geschrieben.
- **Row Level Security:** als Frage F-80 eingetragen. Vorschlag: nicht in Stufe 1. Der Schutz von Regel 4 bleibt beim gebundenen Datenbank-Zugang, den zusammengesetzten Fremdschlüsseln, dem Architekturtest und der Mandantenmatrix; neu kommt die eingeschränkte Rolle dazu.

### Tests

Lokal gegen Postgres 16 und Redis. Docker läuft in dieser Umgebung nicht, darum fehlen S3-Speicher, ClamAV und der SMTP-Eingang von Mailpit. Die roten und übersprungenen Tests unten hängen alle an diesen drei Diensten. Bei der API sind es genau dieselben wie im Bericht zu Abschnitt 28; in der CI laufen sie mit.

| Paket | Ergebnis |
| --- | --- |
| `@aera/config` | 66 von 66 grün, davon 6 neue für `loadDatabaseRolesConfig` |
| `@aera/db` | 591 von 591 grün, davon 15 in `test/roles.test.ts`. Abdeckung 97,68 % Anweisungen, 94,03 % Zweige; `roles.ts` 98,86 % / 92,85 %, `deploy.ts` 100 % / 100 % |
| `apps/api` (Rolle `aera_test_app`) | 957 grün, **2 rot**, 39 übersprungen. Rot: zwei Zeilen der Mandantenmatrix für Mediendateien (`GET`/`HEAD …/files/:variant`, Antwort 500, weil der S3-Speicher fehlt). Übersprungen: `library.test.ts` und `media.test.ts`, die beim Start den S3-Speicher brauchen |
| `apps/worker` (Rolle `aera_test_app`) | 232 grün, **5 rot**, 40 übersprungen. Rot: drei ClamAV-Tests, zwei E-Mail-Tests (SMTP auf Port 1025 nicht erreichbar). Übersprungen: `data-export.test.ts` und `media.test.ts` (S3) |
| `apps/cron` (Rolle `aera_test_app`) | 20 grün, 24 übersprungen: `cli.test.ts`, `data-exports.test.ts` und `media-cleanup.test.ts` brauchen beim Start den S3-Speicher |
| `income.test.ts` in API und Worker einzeln | 13 und 9 grün (Zurückdatieren über den Superuser) |

Was `test/roles.test.ts` prüft:

- Der Verifier stimmt mit dem überein, den Postgres selbst berechnet.
- Alle Objekte gehen an `aera_owner`, über 100 in der migrierten Datenbank.
- `aera_app` kann Zeilen schreiben und eine Zahlung buchen.
- Abgewiesen werden für `aera_app`:
  - UPDATE und DELETE im Kontobuch (Trigger);
  - das Abschalten von Triggern, DROP, TRUNCATE;
  - `session_replication_role`, das Anlegen von Triggern und Tabellen, temporäre Tabellen;
  - Rollen anlegen, wechseln und ändern, das Lesen von `pg_authid`.
- Eine Tabelle und eine Sequenz aus einer späteren Migration bekommen die Rechte von selbst.
- Ein zweiter Lauf ändert nichts. Eine Rolle mit zu vielen Rechten wird zurückgestuft.
- Ein Administrator ohne Superuser-Recht oder mit der falschen Datenbank wird abgewiesen. Bei einem Fehler wird alles zurückgerollt.
- Eine leere Datenbank wird mit dem echten `prisma migrate deploy` als `aera_owner` aufgebaut. Danach gehört alles `aera_owner`, und `aera_app` kommt nicht an `_prisma_migrations`.
- Ein zweiter Lauf auf einer aktuellen Datenbank ändert nichts. Eine fehlgeschlagene Migration bricht das Skript ab, und ein nicht erreichbarer Server führt zu einem Fehler.

Messung: Das Einrichten der Rollen verlängert das Anlegen einer Test-Datenbank von 44 ms auf 115 ms (Median aus 5). Die ganze API-Suite lief in 55 s.

Weitere Prüfungen: `tsc` für config, db, api, worker und cron ohne Fehler; ESLint und Prettier sauber.

### Fehler

- **CI für `c523c3a` (nur Plan und Fragen) rot:** In der Mandantenmatrix meldete `GET /v1/creators/:creatorId/orders/:orderId/receipt` für eine nicht angemeldete Person einen Fund, obwohl die Antwort ein 404 ohne Daten von Creator A war (Lauf 49167145610, 997 von 998 grün).
  - Gefunden wurde der Marker `987654`, der Betrag einer Auszahlung von A. Die Matrix sucht jeden Marker als Text in Kopfzeilen und Antwort. Jede Antwort trägt eine zufällige UUID als `x-request-id`, und in 32 zufälligen Hex-Zeichen steckt eine bestimmte Folge von sechs Ziffern mit einer Wahrscheinlichkeit von etwa 1 zu 500 000. Bei einigen Tausend Antworten je Lauf trifft das gelegentlich zu. Ein Leck war es nicht: Die Route hat nichts von A geliefert.
  - Behoben in diesem Commit: Der Betrag hat jetzt acht Ziffern (`98765431`). Das macht einen Zufallstreffer 256-mal seltener. Die übrigen 81 Marker sind UUIDs oder lange Texte.

**CI:** wird nach dem Push nachgetragen.

### Offen

- Auf Railway ausgeliefert wird Teil 1 mit Teil 3. Dafür bekommt der api-Dienst `DATABASE_ADMIN_URL` (Superuser) und `DATABASE_MIGRATION_URL` (`aera_owner`) nur für den Schritt vor dem Start. Alle Dienste verbinden sich mit `aera_app`.
- Die beiden Passwörter dürfen nicht durch den Chat gehen. Wie sie in Railway kommen, klärt Teil 3. Lässt Railway sie nicht selbst erzeugen, trägt Alexander sie ein.
- Eine Wiederherstellung mit `pg_restore` in einen anderen Server braucht dort zuerst die beiden Rollen. Das kommt in die Probe-Wiederherstellung (Teil 5).
