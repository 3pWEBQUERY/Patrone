# Baubericht Abschnitt 29: Bereitstellung auf Railway

**Datum:** 13. und 14.12.2026
**Stand:** in Arbeit. Teil 1 (getrennte Datenbank-Benutzer) und Teil 2 (Cloudflare-Cache leeren) sind gebaut und in der CI grün. Teil 3 (Staging) ist auf Railway eingerichtet: Teil 1 läuft dort, dazu die Cron-Jobs, PITR für Postgres und die Weiterleitung der Stripe-Ereignisse. Die Stripe-Werte und die Absenderangaben sind als Shared Variables eingetragen (F-26, F-57). Seit 14.12.2026, 12:19 UTC laufen api und worker damit, Bezahlen ist auf der Vorschau eingeschaltet. Vorher waren zwei Werte falsch eingefügt; der worker fiel dabei 19 Minuten aus (siehe Teil 3, «Übernahme der Stripe-Werte»). Die erste Verbindung eines Kontos mit Stripe scheiterte an zwei Fehlern im Code, beide sind behoben (siehe Teil 3, «Erste Verbindung mit Stripe»). Seit 14.12.2026, 14:13 UTC ist Alexanders Auszahlung eingerichtet; der veraltete Hinweis danach ist behoben (siehe Teil 3, «Rückkehr von Stripe»). Die Prüfung im Stripe-Testmodus (F-26) steht noch aus; der Ablauf steht in Teil 3. Die automatischen Tests gegen Stripe sind gebaut (Teil 7, F-82); ihr erster Lauf wartet auf die Sandbox «Aera CI» und zwei Secrets in GitHub. Teil 2 wirkt erst mit einer Cloudflare-Zone (F-23). Teil 4 wartet auf F-81. Teil 5: Die Probe-Wiederherstellung auf einen Zeitpunkt ist auf Railway bestanden, der Job für die Sicherung ausserhalb von Railway ist gebaut und geprüft und wartet auf Speicher und Schlüssel (F-78). Teil 6 (Produktion) wartet auf F-79.

Freigabe am 13.12.2026 («FREIGABE ERTEILT!») nach HALT C. Der Plan steht im BAUPLAN unter Abschnitt 29. Neue Fragen: **F-78** (Sicherung ausserhalb von Railway), **F-79** (Produktion vor Domain, Rechtstexten und Stripe-Freigabe), **F-80** (Row Level Security).

| Teil | Commit | Inhalt |
| --- | --- | --- |
| Plan | `c523c3a` | Plan im BAUPLAN, Freigabe, Fragen F-78 und F-79 |
| 1 | `d0e8b3a` | Datenbank-Benutzer `aera_owner` und `aera_app`, Skript `deploy:database`, Tests mit der eingeschränkten Rolle, Frage F-80; längerer Marker in der Mandantenmatrix (siehe «Fehler») |
| 2 | `dd1eecd` | Cache-Tags auf öffentlichen Bildern, Auftrag `purge` von der API an den Worker, Leeren über die Cloudflare-API, Fehlerantworten mit `no-store` |
| 3 | `3befea8`, `24485b6` und Railway | Stripe-Ereignisse über das Web an die api, zweiter Signaturschlüssel; auf Railway Datenbank-Benutzer, Cron-Jobs, PITR |
| 5 | `f1a89c6`, Railway und der Commit nach `f1a89c6` | PITR-Prüfung, Sicherung ausserhalb von Railway mit Probe-Wiederherstellung, gemeinsame Prüfungen; Probe-Wiederherstellung auf Railway; zwei wackelige Browser-Tests behoben |
| 7 | `4df57e2`, `607b830` | Testuhren, Werkzeuge für den Testmodus, 6 Ende-zu-Ende-Tests gegen Stripe, Workflow mit der Stripe-CLI; Browser-Installation wartet auf die Sperre von apt, 45 Minuten für die Browser-Jobs |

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
| `apps/api` (Rolle `aera_test_app`) | 957 grün, **2 rot**, 39 übersprungen. Rot: zwei Zeilen der Mandantenmatrix für Mediendateien (`GET`/`HEAD …/files/:variant`, Antwort 500, weil der S3-Speicher fehlt). Übersprungen: `library.test.ts` und `media.test.ts`, die beim Start den S3-Speicher brauchen. Nachtrag: gezählt vor dem Wächtertest `database-role.test.ts`; mit seinen 3 Tests sind es 960 grün |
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

**CI für `d0e8b3a`** (Lauf 49169483183): **grün.**

- «Lint, types, tests» in 7 Minuten. API 1001 von 1001 grün (43 Dateien, mit S3 und der Rolle `aera_test_app`), Worker 277 von 277, Datenbank 591 von 591, Cron 44 von 44. Die Abdeckungsschwellen sind eingehalten.
- Ende-zu-Ende: Chromium 220 grün; Firefox 210 grün, 10 übersprungen; WebKit 209 grün, 10 übersprungen, **1 wackelig**: `auth.spec.ts` «signs in with Google» bei 1440 px, im zweiten Versuch grün.

### Offen

- Auf Railway ausgeliefert wird Teil 1 mit Teil 3. Dafür bekommt der api-Dienst `DATABASE_ADMIN_URL` (Superuser) und `DATABASE_MIGRATION_URL` (`aera_owner`) nur für den Schritt vor dem Start. Alle Dienste verbinden sich mit `aera_app`.
- Die beiden Passwörter dürfen nicht durch den Chat gehen. Wie sie in Railway kommen, klärt Teil 3. Lässt Railway sie nicht selbst erzeugen, trägt Alexander sie ein.
- **Erledigt in Teil 3 (13.12.2026):** auf Railway ausgeliefert; die Passwörter hat Alexander als Shared Variables eingetragen.
- Eine Wiederherstellung mit `pg_restore` in einen anderen Server braucht dort zuerst die beiden Rollen. Das kommt in die Probe-Wiederherstellung (Teil 5).

## Teil 2: Cloudflare-Cache leeren

### Warum

Öffentliche Bilder (Profilbild, Titelbild) liefert die API mit `Cache-Control: public, max-age=86400` aus, damit Cloudflare und Browser sie behalten dürfen. Wird ein solches Bild gelöscht oder eine Seite gesperrt, darf Cloudflare es nicht noch bis zu einem Tag weiter ausliefern. Der BAUPLAN verlangt deshalb, dass die Kopien im Cache entfernt werden.

### Was gebaut ist

- **Cache-Tags:** Jedes öffentliche Bild trägt die Kopfzeile `Cache-Tag: media-<id>,creator-<id>`. Cloudflare merkt sich die Tags und entfernt die Kopfzeile vor der Auslieferung. Ein Auftrag mit `media-<id>` trifft alle Varianten eines Bildes, einer mit `creator-<id>` alle Bilder einer Seite. Die Tags bestehen nur aus druckbarem ASCII und sind kürzer als 1024 Zeichen, wie Cloudflare es verlangt.
- **Die API reiht ein, der Worker leert** (Abweichung vom Plan, dort leerte die API selbst):
  - Die API legt einen Auftrag `{kind: 'purge', creatorId, mediaId}` in die bestehende Medien-Warteschlange (`mediaJob` ist jetzt eine Union aus `process`, `relocate` und `purge`). Schlägt das Einreihen fehl, bleibt die Anfrage erfolgreich; das Log hält «could not queue cache purge» mit Creator und Datei fest.
  - Der Worker schickt `POST /zones/<zone>/purge_cache` mit `{"tags": [...]}` und einem Bearer-Token, Zeitlimit 15 s. Netzfehler, Zeitlimit, 429 und 5xx gelten als vorübergehend und werden von BullMQ wiederholt. Jede andere Antwort, auch 200 mit `success: false`, gilt als Ablehnung: kein weiterer Versuch, ein Log-Eintrag «cache purge refused» mit Status und den Fehlercodes von Cloudflare, nie mit dem Token oder Meldungstexten.
  - Mehr als 100 Tags in einer Anfrage nimmt Cloudflare nicht an; der Worker weist eine solche Liste ab, bevor er sendet. Heute geht es immer um genau einen Tag.
- **Auslöser:**
  - Ein öffentliches Bild wird gelöscht: Tag `media-<id>`, nachdem es in den Papierkorb verschoben ist. Ein zweites Löschen derselben Datei reiht nichts mehr ein. Andere Dateien (Bilder in Beiträgen, Downloads) liefert der Server nie mit `public` aus; für sie gibt es nichts zu leeren.
  - Eine Seite wird gesperrt: Tag `creator-<id>`.
  - Ein Konto wird gesperrt oder gelöscht: Tag `creator-<id>` für jede Seite, die der Person gehört. Bei einem Fan-Konto passiert nichts.
  - Beim Entsperren und bei der Sperre eines einzelnen Beitrags oder Produkts passiert nichts, weil diese keine öffentlichen Bilder haben.
- **Fehlerantworten mit `Cache-Control: no-store`:** Cloudflare speichert Antworten ohne diese Angabe je nach Status trotzdem, eine 404 zum Beispiel für einige Minuten. Ein Bild, das kurz nach dem Hochladen noch 404 lieferte, wäre dann eine Weile verschwunden geblieben. Der Fehler- und der NotFound-Handler der API setzen deshalb `no-store`.
- **Konfiguration** (`@aera/config`, nur im Worker): `CLOUDFLARE_ZONE_ID` (32 Hex-Zeichen) und `CLOUDFLARE_API_TOKEN` (geheim; nötig ist nur das Recht «Zone › Cache Purge»), beide oder keiner. `CLOUDFLARE_API_URL` hat den Standard `https://api.cloudflare.com/client/v4` und muss in der Produktion https sein. Ohne Zone meldet der Worker beim Start `cachePurge: off`, und `purge`-Aufträge enden ohne Anfrage. Kein Wert erscheint in einer Fehlermeldung. `.env.example` ist ergänzt.

### Quellen

`developers.cloudflare.com` ist im Netz dieser Umgebung gesperrt. Die Angaben stammen aus den Quellen derselben Dokumentation auf GitHub (`cloudflare/cloudflare-docs`, Seiten zu «Purge cache by cache-tags», «Default cache behavior» und «Cache Rules») und aus dem offiziellen SDK (`cloudflare/cloudflare-typescript`, `resources/cache/cache.ts`): Endpunkt, Form der Anfrage und Antwort, höchstens 100 Tags je Anfrage, Regeln für Tags, «Purge» statt «Invalidate» für Inhalte, die nicht mehr ausgeliefert werden dürfen, und das Speichern von Antworten ohne `Cache-Control` nach Status.

### Tests

Lokal wie bei Teil 1 gegen Postgres 16 und Redis, ohne S3-Speicher, ClamAV und SMTP.

| Paket | Ergebnis |
| --- | --- |
| `@aera/config` | 71 von 71 grün, davon 5 neue für die Cloudflare-Einstellungen (beide oder keiner, Zone, Token, https in der Produktion, abschliessender Schrägstrich) |
| `@aera/media` | 10 von 10 grün, neu: Aufträge `relocate` und `purge`, ein `process` ohne Datei wird abgewiesen, Form der Tags |
| `apps/worker` | 244 grün, **5 rot**, 40 übersprungen. Neu: 12 Tests in `test/cache-purge.test.ts`. Rot und übersprungen sind dieselben wie bei Teil 1 (ClamAV, SMTP, S3) |
| `apps/api` | 966 grün, **2 rot**, 39 übersprungen (Teil 1: 960 grün). Neu: 4 Tests in `test/cache-purge.test.ts` und 2 in `test/admin.test.ts`, dazu Prüfungen in bestehenden Tests von `test/deletion.test.ts`. Rot und übersprungen sind dieselben wie bei Teil 1 (S3) |

`test/cache-purge.test.ts` im Worker läuft gegen einen Nachbau der Cloudflare-API mit `node:http` und prüft:

- Methode, Pfad, Kopfzeilen und Inhalt der Anfrage; das globale `fetch` von Node wird verwendet.
- Eine leere Liste schickt nichts, mehr als 100 Tags werden vor dem Senden abgewiesen.
- 429, 500, 503 und eine 502 mit HTML-Seite sind vorübergehend.
- 403, 400 ohne JSON, 200 mit `success: false` und eine Antwort, die kein Objekt ist, sind Ablehnungen; die Meldung enthält Status und Codes, nicht das Token.
- Ein nicht erreichbarer Server und das Zeitlimit sind vorübergehend.
- `purgeCachedPictures` wählt den richtigen Tag oder meldet `no_cdn`; der `mediaProcessor` leitet `purge` weiter und macht aus einer Ablehnung einen Fehler ohne Wiederholung.

Abdeckung von `apps/worker/src/media/purge.ts` allein: 97,36 % Anweisungen, 94,87 % Zweige, 100 % Funktionen und Zeilen. Die Schwelle von 90 % für den ganzen Worker prüft die CI, weil lokal die Tests mit S3 fehlen.

Die API-Tests prüfen: Löschen eines Profil- oder Titelbilds reiht `relocate` und dann `purge` ein; ein Bild in einem Beitrag und ein zweites Löschen reihen kein `purge` ein; fällt das Einreihen aus, bleibt das Löschen mit 204 bestehen und das Log nennt die Datei; Sperren von Seite und Konto, Löschen eines Creator-Kontos reihen je ein `purge` ein, Entsperren, Sperren von Beiträgen und Produkten sowie Fan-Konten nicht; 404, 400 und 401 tragen `no-store`. In `test/media.test.ts` (nur in der CI, braucht S3) kommen die Kopfzeile `Cache-Tag` des öffentlichen Bildes und `no-store` auf 401 und 403 dazu.

Weitere Prüfungen: `tsc` für api, worker, config und media ohne Fehler; ESLint und Prettier sauber.

### Grenzen

- **Cache Rule nötig (für F-23):** Cloudflare speichert ohne weitere Einstellung nur Adressen mit bestimmten Dateiendungen. Unsere Bildadressen (`/v1/creators/<id>/media/<id>/files/<variante>`) haben keine. Damit Cloudflare die Bilder überhaupt behält, braucht die Zone eine Cache Rule «Eligible for cache» für diesen Pfad, die sich an das `Cache-Control` der API hält. Das gehört zur Einrichtung der Zone, sobald die Domain feststeht.
- Die eigene Kopie im Browser einer Person lässt sich nicht leeren. Sie bleibt höchstens einen Tag (`max-age`).
- Ohne Zone gibt es nichts zu leeren; es bleibt beim Tag aus `max-age` in Caches zwischen Server und Browser.
- Gegen das echte Cloudflare getestet ist das noch nicht. Das geht erst mit einer Zone (F-23).

### CI

**CI für `556aebd`** (Lauf 49172421853, mit `dd1eecd`): **rot.**

- «Lint, types, tests» schlug im Paket `domain` fehl, Ende-zu-Ende wurde darum übersprungen. 2 von 582 Tests liefen in die Zeitgrenze von 5 s: in `src/payments/control.test.ts` die Eigenschaftstests «equals a plain sum over the bookings of every currency» (5495 ms) und «converts the same francs whether summed per line or per day» (5243 ms). Beide stammen aus Abschnitt 27; Teil 2 hat das Paket `domain` nicht verändert.
- Ursache: In der CI testet turbo alle Pakete gleichzeitig auf einem gemeinsamen Rechner. Die Tests von `domain` laufen dort 15- bis 35-mal langsamer als lokal (Vergleich derselben Tests lokal mit Abdeckung und in der CI). Die beiden Tests sind mit rund 200 ms lokal die teuersten des Pakets, weil jeder 100 zufällige Buchungsverläufe mit den echten Buchungsregeln aufbaut. Schon im grünen Lauf für `d0e8b3a` brauchten sie 2362 und 2264 ms, also knapp die Hälfte der Grenze.
- Behoben: `packages/domain/vitest.config.ts` setzt die Zeitgrenze auf 30 s, wie es die übrigen Pakete schon tun (`access`, `db`, `payments`, `storage`, `worker`, `cron` 30 s; `api`, `email` 15 s). Die Zahl der Fälle und die Prüfungen bleiben gleich. Lokal 582 von 582 grün, Abdeckung über der Schwelle.

**CI für `a0ee971`** (Lauf 49173320196, mit `7f1d079`): **grün.**

- «Lint, types, tests» in 8 Minuten. Domain 582 von 582 grün (mit der Zeitgrenze von 30 s), API 1007 von 1007 (44 Dateien, mit S3 und der Rolle `aera_test_app`), Worker 289 von 289, Datenbank 591 von 591, Cron 44 von 44, Web 387 von 387, Zahlungen 130 grün und 2 übersprungen (die Sandbox-Tests ohne Stripe-Schlüssel). Die Abdeckungsschwellen sind eingehalten.
- Ende-zu-Ende: Chromium 220 grün; Firefox 210 grün, 10 übersprungen; WebKit 210 grün, 10 übersprungen. Kein Test wackelig.
- Damit ist Teil 2 in der CI geprüft.

## Teil 3: Staging auf Railway

Die Umgebung «vorschau» ist das Staging. Eine zweite Umgebung daneben gibt es nicht, so bleiben das Konto und die Daten erhalten. Umbenennen in «staging» kann ich nicht: Keines meiner Werkzeuge für Railway benennt eine Umgebung um. Der Name bleibt also, und dieser Bericht hält fest, dass «vorschau» das Staging ist. Ob ein Umbenennen im Dashboard die Adressen ändern würde, ist nicht geprüft.

### Was auf Railway geändert ist (13.12.2026)

**Datenbank-Benutzer aus Teil 1:**

- Alexander hat die Passwörter als Shared Variables `AERA_DB_OWNER_PASSWORD` und `AERA_DB_APP_PASSWORD` eingetragen. Sie gingen nicht durch den Chat. Die Adressen der Dienste setzen sich nur aus Verweisen zusammen, etwa `postgresql://aera_app:${{shared.AERA_DB_APP_PASSWORD}}@${{Postgres.PGHOST}}:${{Postgres.PGPORT}}/${{Postgres.PGDATABASE}}`.
- api:
  - `DATABASE_ADMIN_URL` (Verweis auf den Superuser von Postgres), `DATABASE_MIGRATION_URL` (`aera_owner`) und `DATABASE_URL` (`aera_app`).
  - Vor dem Start: `pnpm --filter @aera/db deploy:database && pnpm --filter @aera/storage bucket:setup`.
  - Start: `env -u DATABASE_ADMIN_URL -u DATABASE_MIGRATION_URL node apps/api/dist/server.js`. Der laufende Server kennt die beiden mächtigeren Adressen also nicht.
- worker und die drei Cron-Dienste: nur `DATABASE_URL` mit `aera_app`. Umgestellt erst, als die api mit den neuen Rollen lief, damit kein Dienst mit einem Benutzer startet, den es noch nicht gibt.
- Vorher eine Sicherung des Postgres-Volumes von Hand (`6924026e-…`, 932 MB).
- Log des Schritts vor dem Start (Deployment `98d5e489`): «created aera_owner, aera_app, password set for aera_owner, aera_app, 0 memberships revoked, 228 objects handed to the owner», dann «32 migrations found», «No pending migrations to apply», danach beim zweiten Durchgang der Rechte nichts mehr zu tun. Der Healthcheck der api fragt Postgres und Redis ab und war grün.
- Danach: worker «worker started» ohne Fehler; `cron-5min` mit `aera_app` um 22:50 grün (`alerts`: nichts offen, `publish-scheduled`: 0 veröffentlicht).

**Cron-Jobs:** Abweichend vom Plan gibt es keinen eigenen Dienst `cron-alarme` (Begründung im BAUPLAN). Jeder Dienst startet seine Jobs einzeln; schlägt einer fehl, laufen die übrigen trotzdem, und der Lauf gilt als fehlgeschlagen.

| Dienst | Zeitplan (UTC) | Jobs |
| --- | --- | --- |
| `cron-5min` | alle 5 Minuten | `alerts`, `publish-scheduled` |
| `cron-stuendlich` | Minute 7 | `data-exports`, `stream-alerts` |
| `cron-taeglich` | 15:13 | `trash`, `uploads`, `sign-in-records`, `exchange-rates`, `onboarding-report` |

Geprüft am Log: `cron-stuendlich` lief um 23:08:30 (Railway startet etwas verzögert), `data-exports` in 304 ms (nichts abgelaufen), `stream-alerts` in 119 ms (0 gelöscht). `alerts` schreibt nur ins Log, solange `ALERT_EMAILS` leer ist.

**Sicherung und Wiederherstellung auf einen Zeitpunkt (PITR):**

- Die tägliche, wöchentliche und monatliche Sicherung des Volumes war schon eingeschaltet.
- Neu: PITR für Postgres. Railway legt dafür einen Bucket «Postgres-PITR» (Amsterdam) und die Variablen `WAL_ARCHIVE_*` an. Das Image bleibt `postgres-ssl:18`. Laut Railway gibt es keine eigene Gebühr; abgerechnet wird über zwei bestehende Zähler.
- Übernommen mit Postgres-Deployment `9bfab528`. Log: pgBackRest 2.60.1, Vollsicherung `20261213-225408F` mit 37,8 MB in 78 s, danach laufende Archivierung der WAL-Segmente. Aufbewahrung: 4 Vollsicherungen, 14 differentielle; wöchentlich eine Vollsicherung, täglich eine differentielle.
- Postgres war für einige Sekunden weg (wieder bereit um 22:54:02). `cron-5min` lief um 22:55 ohne Fehler; api und worker haben keinen Fehler geloggt. Der Datenbank-Adapter verwirft beim nächsten Zugriff Verbindungen, die der Neustart getrennt hat.
- Eine Probe-Wiederherstellung folgt in Teil 5.

**Stripe-Ereignisse über das Web (`3befea8`):** Die api hat keine öffentliche Adresse. Das Web reicht `/webhooks/stripe` jetzt wie `/v1` unverändert an die api weiter (`next.config.ts`), der Proxy des Webs lässt den Pfad unberührt. Stripe schickt seine Ereignisse also an `https://<Web-Domain>/webhooks/stripe`.

- Probe mit einem Echo-Server statt der api, mit `next dev` und mit `next build` und `next start`: Ein Body mit Umlauten, CRLF und Tabs (111 Byte), einer mit 700 KB und `{}` kamen bytegleich an, mit derselben Kopfzeile `Stripe-Signature` und demselben Content-Type. Eine 400 der api kam beim Absender an. `/webhooks/other` gibt 404. Auf dem Host einer Creator-Seite wird gleich weitergeleitet.
- Die Browser-Tests schicken jedes Stripe-Ereignis jetzt über den Web-Server (`E2E_STRIPE_WEBHOOK_URL`). Jeder bezahlte Ende-zu-Ende-Test belegt damit auch, dass die Signatur nach der Weiterleitung noch stimmt.

**Zweiter Signaturschlüssel (`24485b6`):** Laut Stripe-Doku wählt jedes Ereignisziel einen Bereich: «Your account» oder «Connected accounts». Die Auszahlungen der verbundenen Konten (`v1.payout.*`) kommen nur über ein Ziel mit «Connected accounts», und jedes Ziel hat einen eigenen Signaturschlüssel. Die api nimmt jetzt neben `STRIPE_WEBHOOK_SECRET` einen zweiten, `STRIPE_WEBHOOK_SECRET_CONNECTED`, und prüft ein Ereignis gegen beide. Die Konfiguration will ihn nur neben dem ersten, verschieden davon und im Format `whsec_`; der worker liest ihn nicht.

### Fehlschläge beim Ausliefern der api

Dreimal schlug der Schritt vor dem Start fehl. Weil der Start dann gar nicht beginnt, lief das alte Deployment weiter; die Vorschau war nie weg.

1. **`808a02a6`:** Railway hat mit `redeploy` die alten Einstellungen genommen, also den alten Schritt `migrate:deploy`, aber schon die neue `DATABASE_MIGRATION_URL`. Den Benutzer `aera_owner` gab es noch nicht: «P1000: Authentication failed». Gelernt: Neue Befehle wirken erst mit dem neuesten Commit (`latestCommit`) oder einem Push.
2. **`5692e67c`:** Mit dem neuesten Commit lief `deploy:database`, aber die Shared Variables waren im Dashboard nur vorgemerkt und noch nicht übernommen. Die Verweise ergaben leere Passwörter. Die Prüfung der Konfiguration hielt an, bevor etwas an der Datenbank geschah: «DATABASE_MIGRATION_URL: the password must be 16 to 128 printable ASCII characters» (Exit 78). Gelernt: Vorgemerkte Variablen wirken erst nach dem Übernehmen.
3. **`fad71ba5`:** Das Übernehmen der Variablen löste selbst ein neues Deployment aus, wieder mit den alten Einstellungen, wieder «P1000».
4. **`98d5e489`:** neuester Commit mit übernommenen Variablen, grün.

### Stripe im Staging: was Alexander einträgt

Bezahlen bleibt im Staging gesperrt, bis die Schlüssel da sind (F-26). Die Schlüssel gehen nicht durch den Chat. Vorschlag: als Shared Variables der Umgebung «vorschau», danach setze ich in den Diensten nur Verweise darauf.

| Variable | Dienst | Inhalt |
| --- | --- | --- |
| `STRIPE_SECRET_KEY` | api, worker | Schlüssel der Sandbox, `sk_test_…` oder besser eingeschränkt `rk_test_…` |
| `STRIPE_PUBLISHABLE_KEY` | api | `pk_test_…` derselben Sandbox (nicht geheim) |
| `STRIPE_WEBHOOK_SECRET` | api | Signaturschlüssel des Ziels «Your account» |
| `STRIPE_WEBHOOK_SECRET_CONNECTED` | api | Signaturschlüssel des Ziels «Connected accounts» |
| `RECEIPT_ISSUER_NAME`, `RECEIPT_ISSUER_ADDRESS` | api | Absender der Belege (F-57); `RECEIPT_VAT_ID` wahlweise |

- **Verweise gesetzt (14.12.2026):** Die Dienste verweisen schon auf diese Shared Variables. Die api hat alle sieben, der worker nur `STRIPE_SECRET_KEY`, zum Beispiel `STRIPE_SECRET_KEY=${{shared.STRIPE_SECRET_KEY}}`. Solange es die Shared Variables nicht gibt, sind die Verweise leer. Die Konfiguration behandelt leere Werte wie fehlende, darum bleibt Bezahlen aus wie bisher. Alexander legt also nur noch die Shared Variables in «vorschau» an. Danach werden api und worker neu ausgeliefert.
- **Stripe-Sandbox (14.12.2026):** Alexander hat den Stripe-Konnektor dieser Sitzung neu verbunden. Er sieht jetzt nur noch «Aera.so» im Testmodus (`livemode: false`) und kein Live-Konto. Gelesen:
  - Konto CH, Standardwährung CHF, Zahlungen und Auszahlungen aktiv, `transfers` aktiv. Die Konten-Liste für Connect (v1 und v2) ist erreichbar und leer.
  - **TWINT und SEPA-Lastschrift sind nicht verfügbar** (`available: false` in der Zahlungsarten-Konfiguration). Beides braucht es für die Abschnitte 19 bis 21. Alexander schaltet sie im Dashboard ein; über die API geht das für das eigene Konto nicht.
  - **Nachtrag (14.12.2026):** Alexander hat beide im Dashboard eingeschaltet. Erneut gelesen: `twint` und `sepa_debit` sind verfügbar und an, ebenso Karte, Klarna, Link, Apple Pay und Amazon Pay.
- **Ereignisziele angelegt (14.12.2026)**, beide «Thin», Adresse `https://web-vorschau-b32233bf.up.railway.app/webhooks/stripe`:
  - `aera-vorschau-plattform` (`ed_test_61Vvuz1ew2RN0Yar216UtVU1A3AFcATlDGKokBWoC0j2`), «Your account» (`@self`): 37 Ereignistypen, abgeglichen mit dem worker: `v2.core.account` (erstellt, geändert, geschlossen sowie die Teile requirements, identity, defaults und configuration.recipient), `v1.transfer.*`, `v1.checkout.session.*`, Rechnungen, Abos, `v1.mandate.updated`, Erstattungen, Rückbuchungen und Radar-Frühwarnungen.
  - `aera-vorschau-verbundene-konten` (`ed_test_61Vvuz8CbvNrdiojw16UtVU1A3AFcATlDGKokBWoCPsW`), «Connected accounts» (`@accounts`): die sechs `v1.payout.*`-Ereignisse.
  - Den Signaturschlüssel gibt die API nur auf ausdrücklichen Wunsch (`include`) zurück. Ich habe ihn nicht angefordert, er ist also nicht durch den Chat gegangen. Alexander liest ihn im Dashboard (Workbench › Webhooks) und trägt ihn ein: den des ersten Ziels als `STRIPE_WEBHOOK_SECRET`, den des zweiten als `STRIPE_WEBHOOK_SECRET_CONNECTED`.
  - Bis die Signaturschlüssel eingetragen sind, nimmt die api keine Ereignisse an. In der Sandbox entstehen vorher keine, weil noch niemand bezahlt.
- Weiter bei Alexander: die API-Schlüssel der Sandbox (der Konnektor gibt keine heraus), die Signaturschlüssel, die Absenderangaben (F-57) und das Einschalten von TWINT und SEPA.
- `STRIPE_ALLOW_LIVE` ist ohne Angabe `false`, `STRIPE_TAX` ohne Angabe `off` (F-56). Beides bleibt so.
- **Wichtig:** Alle Dienste laufen mit `NODE_ENV=production`. Mit einem Stripe-Schlüssel, aber ohne `RECEIPT_ISSUER_NAME` und `RECEIPT_ISSUER_ADDRESS` bricht die api beim Start an der Prüfung der Konfiguration ab. Weil ihr Healthcheck dann nie grün wird, bliebe das alte Deployment aktiv. Die Angaben gehören Alexander (F-57) und werden nicht erfunden.
- **Zwei Ereignisziele** in der Sandbox, beide mit «Thin»-Ereignissen und derselben Adresse `https://web-vorschau-b32233bf.up.railway.app/webhooks/stripe`:
  - «Your account»: die Ereignisse aus F-26 ausser `v1.payout.*`: Konten (`v2.core.account[…]`), `v1.transfer.*`, Checkout, Rechnungen, Abos, Ermächtigungen, Erstattungen, Rückbuchungen und Radar. Beim Abgleich mit dem Worker fehlten in F-26 die Ereignisse für Erstattungen und Rückbuchungen aus Abschnitt 22; sie sind nachgetragen.
  - «Connected accounts»: `v1.payout.*`.

### Übernahme der Stripe-Werte (14.12.2026): im dritten Anlauf gelungen

- Alexander hat die Shared Variables in «vorschau» angelegt: alle aus der Tabelle oben ausser `RECEIPT_VAT_ID`. Sie bleibt leer; nach Alexander braucht es bis 100k Umsatz keine. Die Steuerrolle selbst bleibt nach PRD Abschnitt 2 offen. Ausserdem hat er beim worker fünf eigene Variablen angelegt (`RECEIPT_ISSUER_*`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET*`). Der worker liest sie nicht.
- Auf seine Freigabe («Ja, übernimm das und liefere neu aus!») habe ich die vorgemerkten Änderungen um 11:43 UTC übernommen. Railway hat api und worker neu gebaut.
- **Ergebnis: beide lehnen `STRIPE_SECRET_KEY` ab**, Meldung «expected a secret (sk_) or restricted (rk_) key». Der Wert hat nicht die Form `sk_test_…` oder `rk_test_…` aus Buchstaben und Ziffern. Ich habe ihn nicht gelesen; warum er nicht passt, ist offen.
- **api:** Ihr Healthcheck wird nicht grün. Das alte Deployment (`a6a4b26b`) bleibt aktiv, Bezahlen bleibt aus wie vorher.
- **worker: fällt aus.** Er hat keinen Healthcheck. Railway hat das alte Deployment abgelöst, das neue startet und bricht an der Konfiguration ab. Seit 11:44 UTC laufen auf der Vorschau keine Hintergrundaufträge: keine E-Mails (auch keine Anmeldelinks), keine Verarbeitung von Uploads.
  - Mein Versuch, den Verweis des worker auf `STRIPE_SECRET_KEY` leer zu setzen, hat nicht gewirkt: Zwei weitere Deployments brachen mit derselben Meldung ab. Ich habe den Verweis `${{shared.STRIPE_SECRET_KEY}}` wiederhergestellt. So reicht nach der Korrektur des Werts ein neues Ausliefern.
- **Änderung im Code (dieser Commit):** Die Prüfung sagt jetzt, *was* an einem Schlüssel nicht stimmt, ohne ihn zu zeigen. Mögliche Antworten:
  - Leerzeichen oder Zeilenumbruch am Anfang oder Ende, oder mitten im Wert;
  - in Anführungszeichen;
  - beginnt mit einem Namen und «=»;
  - ein Schlüssel der falschen Art (`pk_`, `whsec_`, `sk_` bzw. `rk_`);
  - kein Modus nach dem Präfix;
  - fremde Zeichen nach dem Präfix;
  - ein Präfix, das Stripe nicht kennt.

  Die Hinweise nennen weder Zeichen noch Länge des Werts. Die Signaturschlüssel prüft die api jetzt ebenso streng. Bisher genügte der Anfang `whsec_`: Ein Zeilenumbruch am Ende wäre durchgekommen, und danach wäre jedes Ereignis an der Signatur gescheitert.
- **Befund nach dem Ausliefern dieses Commits (`cb3a7bc`, 11:51 UTC):** api und worker melden beide «the value is a publishable key (pk_)». In `STRIPE_SECRET_KEY` steht also der veröffentlichbare Schlüssel statt des geheimen. Der geheime steht im Dashboard der Sandbox unter Entwickler › API-Schlüssel, Abschnitt «Standardschlüssel», als «Secret key» mit `sk_test_…` und ist erst nach «Reveal test key» sichtbar. Die api bleibt auf `a6a4b26b`, der worker ausgefallen, bis der Wert ersetzt ist. Ob die zwei Signaturschlüssel stimmen, zeigt erst das nächste Ausliefern: Die Prüfung erreicht sie nur mit einem gültigen geheimen Schlüssel.
- **Zweite Übernahme (12:03 UTC):** Alexander hat den geheimen Schlüssel ersetzt; auf seine Freigabe habe ich die Änderung übernommen.
  - **worker: läuft wieder** (`33334cd6`, «worker started», `payments: on`, alle sieben Warteschlangen). Der Ausfall dauerte von 11:44 bis 12:03 UTC.
  - **api: noch nicht.** Railway hat sie auf dem letzten laufenden Code-Stand (`efa4bf8`) neu gestartet, ein zweites Mal habe ich sie mit dem aktuellen Code gebaut (`7dcb93e1`). Beide Male nimmt sie den geheimen Schlüssel an, lehnt aber beide Signaturschlüssel ab: «the value is a secret or restricted key (sk_ or rk_)». In `STRIPE_WEBHOOK_SECRET` und `STRIPE_WEBHOOK_SECRET_CONNECTED` steht also ein API-Schlüssel statt des `whsec_…` des jeweiligen Ereignisziels. Die api bleibt auf `a6a4b26b` ohne Bezahlen, bis die zwei Werte ersetzt sind.
- **Dritte Übernahme (12:14 UTC):** Alexander hat die zwei Signaturschlüssel ersetzt; auf seine Freigabe habe ich die Änderung übernommen.
  - Railway startete die api wieder auf `efa4bf8` (`f6ec0958`): «Server listening», Healthcheck grün.
  - Danach habe ich sie mit dem aktuellen Code gebaut (`47f00a18`, Commit `7120e60`), damit die strengere Prüfung aus diesem Abschnitt gilt und api und worker denselben Stand haben. Auch damit: «Server listening», Healthcheck grün, keine Meldung zur Konfiguration. Geheimer Schlüssel, veröffentlichbarer Schlüssel und beide Signaturschlüssel haben also die richtige Form.
  - Alle Dienste der Vorschau stehen auf SUCCESS, nichts ist mehr vorgemerkt.
  - Ob Stripe-Ereignisse mit den Signaturschlüsseln ankommen, zeigt erst das erste Ereignis. Bis 12:20 UTC ist keines eingegangen, weil in der Sandbox noch nichts geschehen ist. Das prüft der erste Kauf nach F-26.

### Erste Verbindung mit Stripe auf der Vorschau (14.12.2026): Fehler im Code

- Alexander hat um 12:45 UTC in «Mein Bereich» «Mit Stripe verbinden» gewählt. Die Seite meldete «Stripe hat die Anfrage abgelehnt. Versuche es später noch einmal.». Die api antwortete nach 6 Sekunden mit 502 `provider_rejected`.
- Was dabei geklappt hat:
  - Stripe hat das Konto angelegt (Accounts v2, Konfiguration `recipient`, Express-Dashboard).
  - Die fünf Ereignisse dazu kamen über die Weiterleitung an und wurden mit 200 gespeichert. **Die Signaturschlüssel auf der Vorschau stimmen also.**
  - Gescheitert ist erst der nächste Schritt, der Link in Stripes Formular.
- **Fehler 1: Der Grund fehlte im Log.** Bei einem `ApiError` schrieb der Error-Handler der api nichts ins Log, auch nicht bei 5xx mit einer Ursache. Behoben in `4ddc135`:
  - Bei jedem 5xx mit Ursache steht eine Zeile «request failed» im Log, mit dem Code der api.
  - Dazu kommen Name, Meldung, Art, Code, Typ, Parameter, Request-ID und HTTP-Status, vom `ProviderError` und vom Stripe-Fehler darunter.
  - Gelesen werden nur diese Felder, keine Header und nicht die rohe Antwort. Was wie ein Schlüssel aussieht, wird ersetzt. Meldungen werden nach 500 Zeichen gekürzt.
- **Stripes Grund**, nach dem Ausliefern von `4ddc135` beim zweiten Versuch (13:03 UTC): «You cannot create `account_update` type Account Links for this account. Valid types for this account are ["account_onboarding"].»
- **Fehler 2: falsche Art von Link.** Die api verlangte `account_update`, sobald das Konto nicht mehr «unvollständig» war. Ein neues Konto meldet Stripe aber sofort als `restricted` mit `requirements_past_due`. So verlangte die api schon beim ersten Mal das Formular zum Ändern.
  - Nach Stripes Doku («Onboard your connected account», Hinweis «Account Link type restriction») gibt es `account_update` nur für Konten, deren Angaben die Plattform selbst einholt. Für Konten mit einem Dashboard von Stripe gibt es ihn nie, und Aeras Konten haben das Express-Dashboard.
  - Behoben in `326cc25`: Die api verlangt immer `account_onboarding`. Dieses Formular holt ein, was gerade fehlt, auch später.
  - Die Art `update` ist aus der Schnittstelle zum Zahlungsanbieter entfernt. Gegebene Angaben ändern die Kontoinhabenden im Express-Dashboard, wie bisher über den Link «dashboard».
- **Fehler 3: «spätestens bis 1. Januar 1970».** Für überfällige Angaben schickt Stripe `requirements.summary.minimum_deadline` mit `status: past_due` und `time: null`.
  - Die Typen des SDK kennen nur einen String oder keinen Wert. Der Adapter prüfte nur auf «kein Wert», und `new Date(null)` ergibt den 1. Januar 1970.
  - Behoben in `326cc25`: Nur ein nicht leerer String gilt als Datum. Ohne Datum zeigt der Dialog «Stripe braucht noch Angaben.».
  - Der falsche Wert in der Datenbank der Vorschau wird beim nächsten Abgleich ersetzt: bei der Rückkehr von Stripe oder beim nächsten Ereignis des Kontos.

### Rückkehr von Stripe: veralteter Hinweis (14.12.2026)

- Nach `326cc25` hat Alexander die Auszahlung bei Stripe fertig eingerichtet. Die Verbindung hat geklappt. Zurück in «Mein Bereich» stand aber «Stripe braucht noch Angaben.», und erst nach dem Neuladen stimmte der Stand.
- Was die Logs der Vorschau zeigen (UTC):
  - 14:13:19 Rückkehr von Stripe.
  - 14:13:20 Die Seite gleicht das Konto ab (`POST /payouts/sync`, 200). Stripe meldet zu diesem Zeitpunkt noch den alten Stand: eingeschränkt, Angaben fehlen. Die Seite zeigt deshalb «Stripe braucht noch Angaben.».
  - 14:13:27 Stripe schickt die Ereignisse dazu: Anforderungen geändert, Fähigkeit «Auszahlungen» aktiv (zweimal). 14:13:28 verarbeitet sie der worker.
  - 14:13:29 Alexander lädt neu, der Stand stimmt.
- **Ursache:** Stripe verarbeitet die Angaben aus dem Formular nach der Rückkehr noch einige Sekunden weiter, hier etwa 8. Die Seite las den Stand nur einmal, direkt bei der Rückkehr, und blieb dabei. Der Code war in diesem Punkt richtig, die Annahme dahinter nicht.
- **Behoben:** Nach der Rückkehr folgt die Seite dem Konto (`followReturn` in `apps/web/src/components/page/payouts.ts`, aufgerufen in `MyArea.tsx`):
  - Ist die Auszahlung eingerichtet oder prüft Stripe die Angaben, sagt die Seite das sofort, wie bisher.
  - Steht der Stand auf «weitermachen», «Angaben fehlen» oder «Stripe prüft», fragt die Seite alle 3 Sekunden neu nach, höchstens 60 Sekunden lang.
  - «Stripe braucht noch Angaben.» und «Die Auszahlung ist noch nicht fertig eingerichtet.» erscheinen erst, wenn der Stand 15 Sekunden gleich geblieben ist. Wechselt er, beginnt die Wartezeit neu.
  - Jeder neue Stand erscheint sofort in der Checkliste und im Studio, ohne Neuladen. Ist er endgültig (eingerichtet, abgelehnt), endet das Nachfragen.
  - Wird die Seite verlassen, endet das Nachfragen ohne Meldung.
- Der Ersatz für Stripe in den Ende-zu-Ende-Tests (`apps/api/test/e2e-stripe.ts`) hat dafür einen zweiten Knopf «Stripe braucht einen Moment»: Das Konto wird erst 6 Sekunden nach der Rückkehr aktiv. Ein Ereignis schickt der Ersatz dabei absichtlich nicht; die Seite muss dem Konto selbst folgen.
- Gegenprobe bei Stripe (14.12.2026, 14:35 UTC, über den Konnektor, Sandbox «Aera.so», nur gelesen): Die Sandbox hat ein verbundenes Konto, mit Konfiguration `recipient` und Express-Dashboard. Überweisungen (`stripe_transfers`) und Auszahlungen (`payouts`) sind aktiv, offene Anforderungen gibt es keine. Das Konto ist also eingerichtet.
- api und web laufen seit 14:26 UTC mit der Korrektur auf der Vorschau.

### Prüfung im Testmodus auf der Vorschau: Ablauf

Was Stripe wirklich tut, zeigt erst Stripe selbst: Die Fehler vom 14.12.2026 traten gegen den Ersatz nicht auf. Darum folgt die Prüfung nach F-26 jetzt auf der Vorschau, mit der Sandbox «Aera.so». Die Schritte im Browser macht Alexander; ich lese dazu die Logs auf Railway und die Objekte in der Sandbox.

1. **Seite bereit machen** (als Creator, in «Mein Bereich»): eine Stufe (z. B. CHF 5 im Monat), ein Produkt (z. B. CHF 3) und ein Beitrag nur für Mitglieder; dann «Seite veröffentlichen».
2. **Als Fan anmelden:** In einem privaten Fenster die Seite öffnen und mit einer zweiten E-Mail-Adresse anmelden. Der Link kommt in Mailpit an.
3. **Kauf (Kriterium 10, Checkout):** «Kaufen», Testkarte `4242 4242 4242 4242`, Ablaufdatum in der Zukunft, beliebige Prüfziffer. Erwartet: freigeschaltet ohne Neuladen, der Kauf in der Bibliothek, der Beleg als PDF.
4. **Mitgliedschaft mit Karte (Kriterium 2):** «Mitglied werden» mit derselben Karte. Erwartet: Der Beitrag für Mitglieder ist innert 5 Sekunden offen, und unter «Mitgliedschaften» im Konto steht die Mitgliedschaft.
5. **Zahlungsrettung (Kriterium 5):** Ich hänge in der Sandbox an diese Mitgliedschaft eine Testkarte, die jede Abbuchung ablehnt, und lasse Stripe sofort abbuchen. Erwartet: eine E-Mail mit dem Link zum Bezahlen. Mit `4242 4242 4242 4242` bezahlt, läuft die Mitgliedschaft ohne Unterbruch weiter.
6. **Kündigung:** Unter «Mitgliedschaften» «Mitgliedschaft kündigen». Erwartet: Sie läuft bis zum Ende der bezahlten Zeit und steht dann als gekündigt da.
7. **TWINT (Kriterien 2 und 3):** Mit einem weiteren Fan-Konto (dritte E-Mail-Adresse) «Mitglied werden» und TWINT wählen; ein Fan tritt einer Seite nur einmal bei. Stripe zeigt eine Testseite, auf der die Zahlung bestätigt wird. Für Kriterium 3 (ein zweites TWINT-Abo nutzt die Ermächtigung) braucht es eine zweite Creator-Seite.

Pause (Kriterium 6) und die Wiederholversuche von Stripe brauchen Zeit, die nur Test Clocks raffen. Dafür gibt es die automatischen Tests in Teil 7 (F-82).

### Tests

- Konfiguration 73 von 73 grün (neu: der zweite Schlüssel wird gelesen, ein leerer gilt als nicht gesetzt, der worker bekommt keinen; er gilt nur neben dem ersten, verschieden davon und im Format `whsec_`).
- Nach der Übernahme vom 14.12.2026: Konfiguration 75 von 75 grün. Neu: Für elf typische Fehler beim Einfügen nennt die Meldung die Art des Fehlers, nie den Wert. Ein Signaturschlüssel mit Zeilenumbruch und ein Veröffentlichungsschlüssel in Anführungszeichen werden abgelehnt, mit dem passenden Hinweis. Abdeckung: Anweisungen 99,7 %, Zweige 96,2 %, Funktionen 100 %, Zeilen 100 %. ESLint und `tsc` sauber in config, api, worker und cron.
- Zahlungen 131 grün, 2 übersprungen wie bisher. Neu: Ein Auszahlungsereignis eines verbundenen Kontos mit dem zweiten Schlüssel wird angenommen, eines der Plattform weiterhin mit dem ersten. Abgelehnt werden ein dritter Schlüssel, ein veränderter Body und ein Body ohne JSON; ohne zweiten Schlüssel wird das Ereignis abgelehnt. Abdeckung: Anweisungen 98,9 %, Zweige 96,4 %, Funktionen 100 %, Zeilen 99,5 %.
- Web 387 von 387 grün; `tsc` ohne Fehler in config, payments, api, worker, cron und web; ESLint und Prettier sauber; Architekturtest der api 8 von 8.
- Erste Verbindung mit Stripe (`4ddc135`, `326cc25`):
  - API: neu `errors.test.ts` mit 5 Tests (Felder des Stripe-Fehlers, Schlüssel ersetzt, Kürzung, nur eine Ebene, keine Ursache). Neu in `payouts.test.ts`: Bei einer Ablehnung steht der Grund im Log und nicht in der Antwort. Was Stripe später verlangt, geht über das Formular `onboarding`. `payouts` und `errors` 25 von 25. Gegenprobe: Ohne den neuen Log-Aufruf im Error-Handler schlägt der Testfall «Log» fehl (1 rot); mit ihm ist er grün.
  - Zahlungen 132 grün, 2 übersprungen. Neu: Stripes Antwort `past_due` mit `time: null` ergibt kein Datum; mit dem alten Adapter wäre es der 1. Januar 1970. Abdeckung: Anweisungen 98,9 %, Zweige 96,4 %, Funktionen 100 %, Zeilen 99,5 %.
  - ESLint und `tsc` sauber in payments, api und worker, Architekturtest der api 8 von 8.
- Rückkehr von Stripe:
  - Web: `payouts.test.ts` 31 von 31, davon 11 neu (mit falscher Uhr): sofortige Meldung bei «eingerichtet», der Fall der Vorschau (zweimal «Angaben fehlen», dann eingerichtet, nach 9 Sekunden, ohne falsche Meldung), «Angaben fehlen» erst nach 15 Sekunden, auch wenn eine Abfrage fehlschlägt, Wartezeit ab dem letzten Wechsel, «Stripe prüft» bis zur Grenze von 60 Sekunden (20 Abfragen), verlassene Seite ohne Meldung und ohne Abfrage. Web insgesamt 398 von 398.
  - Ende-zu-Ende (`auszahlung.spec.ts`, neu: «follows the account when Stripe takes the details in only later»): lokal in Chromium bei 1440 und 390 px 8 von 8 grün. Der Test prüft, dass «Auszahlung eingerichtet.» ohne Neuladen erscheint, der Punkt der Checkliste erledigt ist und keine der beiden falschen Meldungen je angezeigt wurde, und dass axe nichts Blockierendes findet. Firefox und WebKit gibt es lokal nicht, sie laufen in der CI.
  - Gegenprobe: Mit `MyArea.tsx` aus dem Stand vor der Änderung schlägt der neue Ende-zu-Ende-Test fehl («Auszahlung eingerichtet.» erscheint nicht); mit der Änderung ist er grün.
  - ESLint und `tsc` sauber in web und api, Prettier ausgeführt.
- API lokal (`payouts`, Mandantenmatrix, Architektur): 350 grün, **2 rot**. Beide sind Bildrouten der Mandantenmatrix (GET und HEAD `…/media/:mediaId/files/:variant` für nicht Angemeldete), die mit 500 antworten, weil lokal kein S3 läuft. Ohne meine Änderungen schlagen dieselben zwei genauso fehl; in der CI mit S3 waren sie grün.

### CI

**CI für `3e5d6ef`** (Lauf 49176997048, mit `3befea8` und `24485b6`): **grün.**

- «Lint, types, tests» in 7½ Minuten. Domain 582 von 582, API 1007 von 1007 (44 Dateien), Datenbank 591 von 591, Worker 289 von 289, Web 387 von 387, Cron 44 von 44, Konfiguration 73 von 73, Zahlungen 131 grün und 2 übersprungen (die Sandbox-Tests ohne Stripe-Schlüssel). Die Abdeckungsschwellen sind eingehalten.
- Ende-zu-Ende in 18 Minuten: Chromium 220 grün; Firefox 210 grün, 10 übersprungen; WebKit 209 grün, 10 übersprungen, **1 wackelig**.
- Der wackelige Test: `bibliothek.spec.ts` «lists what a fan holds and picks audio up where it stopped» bei 390 px in WebKit. Im ersten Versuch war die Seite 578 statt höchstens 390 px breit (`scrollWidth`), im zweiten grün. Bei 1440 px und in Chromium und Firefox war er grün. Die Ursache ist nicht gefunden: Lokal gibt es kein WebKit, und die CI behält keine Spuren der Browser-Tests. In Bibliothek, Navigation «Dein Bereich» und Titel steht kein Element mit fester Breite über 390 px (die Navigation bricht um, der Titel schneidet ab). Die Prüfung bleibt, wie sie ist. Tritt der Fehler wieder auf, kommt eine Spur des Tests dazu.
- Damit sind die Weiterleitung der Stripe-Ereignisse über das Web und der zweite Signaturschlüssel in der CI geprüft.

**CI für `d1eb7d7`** (Lauf 49285259714, mit dem Code von `cb3a7bc`): **grün.** «Lint, types, tests» sowie Ende-zu-Ende in Chromium, Firefox und WebKit (bis 12:56 UTC). Die Läufe für `cb3a7bc`, `676720a` und `7120e60` wurden durch die jeweils neueren abgebrochen.

**CI für `4ddc135`** (Lauf 49291530295): grün, alle vier Jobs (Lint, Typen und Tests; Ende-zu-Ende in Chromium, Firefox und WebKit bei 390 und 1440 px). **CI für `326cc25`**, mit dem Doku-Commit `a89f323` gemeinsam gepusht (Lauf 49297961135): grün, alle vier Jobs. Auf der Vorschau laufen api und worker seit 13:33 UTC auf diesem Stand, mit Bezahlen.

**CI für die Rückkehr von Stripe** (`b61a7cc`, geprüft mit dem Doku-Commit `7f99ddf` in Lauf 49310735379): **grün.** «Lint, types, tests» in 6 Minuten; Ende-zu-Ende in Chromium und Firefox bis 15:01 UTC, in WebKit bis 15:11 UTC, alle bei 390 und 1440 px. Der Lauf 49308520209 für `b61a7cc` allein wurde durch den neueren abgebrochen; sein erster Job war grün. Damit ist auch der neue Ende-zu-Ende-Test «follows the account when Stripe takes the details in only later» in Firefox und WebKit geprüft.

**CI für `8a83b34`** (Lauf 49271472328, nur Doku seit `3e5d6ef`): **grün.** «Lint, types, tests» in 6¼ Minuten, Ende-zu-Ende in Chromium, Firefox und WebKit grün (bis 11:29 UTC). Der Lauf für `a3e3bb0` (49270208555) wurde durch den neueren abgebrochen.

### Offen

- Für einen eingeschränkten Schlüssel (`rk_test_…`) fehlt noch die Liste der Rechte, die der Adapter braucht. Bis sie steht, geht auch ein geheimer Schlüssel der Sandbox (`sk_test_…`).
- Die Prüfung im Stripe-Testmodus (F-26): Die Schlüssel sind eingetragen und angenommen, Ereignisse kommen an. Die Auszahlung ist eingerichtet (14.12.2026, 14:13 UTC). Offen sind Kauf, Mitgliedschaft, Kündigung und Zahlungsrettung auf der Vorschau.
- Teil 4 (Umgebungen je Pull Request), Teil 5 (Probe-Wiederherstellung, F-78), Teil 6 (Produktion, F-79).

## Teil 4: Umgebungen je Pull Request

**Stand: wartet auf F-81.** Railway legt solche Umgebungen an, wenn die Funktion in den Projekteinstellungen unter «Environments» eingeschaltet ist. Keines meiner Werkzeuge kann das einschalten; der Weg über GitHub Actions bräuchte ein Railway-Token als Geheimnis im Repository. Ausserdem entstehen die Umgebungen nur für Pull Requests, und wir arbeiten heute auf einem Zweig ohne Pull Requests. Vorschlag in F-81: einschalten, sobald mit Pull Requests gearbeitet wird, mit der Vorschau als Vorlage und mit «Focused PR Environments». Mit dem ersten Pull Request prüfe ich dann, dass die Datenbank leer beginnt.

## Teil 5: Probe-Wiederherstellung und Sicherung ausserhalb von Railway

**Stand:** Die Probe-Wiederherstellung auf einen Zeitpunkt ist auf Railway gelaufen und bestanden. Der Job für die Sicherung ausserhalb von Railway ist gebaut und lokal und in der CI gegen einen S3-Ersatz geprüft. Ausgeliefert wird er erst, wenn Speicher und Schlüssel feststehen (F-78).

### Was gebaut ist (`f1a89c6`)

- `tools/db-checks.sh`: die Prüfungen, die alle Wiederherstellungen teilen. Dazu gehören Migrationen, Kontobuch und die Sperre AE001, ausserdem die Liste der Tabellen, die nur ergänzt werden: `ledger_transactions`, `ledger_entries`, `audit_log`, `moderation_actions` und `payout_reviews`. `tools/restore-drill.sh` aus Abschnitt 28 nutzt sie jetzt auch.
- `tools/backup/pitr-check.sh` vergleicht eine auf einen Zeitpunkt wiederhergestellte Datenbank mit der Quelle, die seither weitergelaufen ist.
  - Die Kopie muss ein anderer Server sein, aus der Recovery heraus und von derselben Hauptversion.
  - Migrationen: gleich wie die der Quelle oder ein früherer Teil davon, alle abgeschlossen.
  - Bei gleichen Migrationen sind Trigger, Constraints, Indizes und Funktionen Zeichen für Zeichen gleich.
  - Das Kontobuch ist ausgeglichen.
  - Jede Zeile der nur ergänzten Tabellen, die mehr als 15 Minuten vor dem Ziel liegt, steht unverändert in beiden Datenbanken. Jede neuere Zeile der Kopie steht unverändert in der Quelle, und keine Zeile der Kopie liegt nach dem Ziel. Die 15 Minuten decken Transaktionen ab, die vor dem Ziel begonnen und erst danach abgeschlossen haben.
  - Die Kopie weist Änderungen am Kontobuch weiter ab (AE001).
  - Beide Datenbanken werden nur gelesen. Ausgegeben werden Namen, Zahlen und Zeiten, keine Zeile mit Daten und keine Verbindungsangabe.
- `tools/backup/offsite-backup.sh` ist der tägliche Job für F-78.
  - Ablauf: `pg_dump` im Custom-Format, verschlüsselt mit `age` für einen öffentlichen Schlüssel, und direkt als Strom in einen S3-Speicher bei einem anderen Anbieter. Unverschlüsselt landet nichts auf einer Platte.
  - Ablage: `daily/aera-<db>-<Zeit>.dump.age`, am Ersten des Monats unter `monthly/`.
  - Die Datei `.sha256` wird zuletzt geschrieben. Erst mit ihr zählt eine Sicherung; ein abgebrochener Lauf hinterlässt höchstens eine Sicherung ohne sie.
  - Der Job löscht nie etwas und braucht einen Schlüssel, der nur hochladen darf.
  - Teile von 64 MiB, damit Sicherungen bis 625 GiB möglich sind.
  - Geprüft wird die Konfiguration: der Schlüssel muss ein age-Schlüssel sein, ausser zur eigenen Maschine geht nur https, dazu die Namen von Bucket und Präfix.
- `tools/backup/offsite-restore-check.sh` prüft eine solche Sicherung.
  - Zuerst gegen ihre `.sha256`-Datei, dann wird sie mit dem privaten Schlüssel entschlüsselt.
  - Sie wird in einer Transaktion in eine neue Datenbank eingespielt und dort wie oben geprüft.
  - Danach werden die Kopie und die entschlüsselte Datei gelöscht, auch wenn eine Prüfung fehlschlägt.
- `tools/backup/Dockerfile`: Image auf `postgres:18-trixie` (in der CI mit `PG_MAJOR=16`) mit age, s3cmd und den Skripten. Es läuft als Benutzer `postgres`.
- `tools/backup/test-pitr-check.sh` und `tools/backup/test-offsite.sh` sind die Tests. In der CI laufen sie in einem neuen Schritt nach den Unit-Tests: Image bauen, dann Probe-Wiederherstellung, PITR-Prüfung und Sicherung ausserhalb.
- **rclone ersetzt durch s3cmd:** rclone fragt ein Objekt nach dem Hochladen in Teilen noch einmal ab (HEAD). Mit einem Schlüssel, der nur hochladen darf, scheitert das, obwohl die Sicherung im Speicher liegt. s3cmd lädt nur hoch.

### Tests

- Lokal mit dem Stand von `f1a89c6`:
  - `restore-drill.sh`: bestanden mit 89 Tabellen, 32 Migrationen, 730 Buchungen und 2718 Einträgen; AE001 greift.
  - `test-pitr-check.sh`: 13 von 13. Eine treue Kopie besteht, mit und ohne Spielraum. Fehlschlagen müssen eine verlorene Buchung, ein geänderter Eintrag, eine unausgeglichene Buchung, eine Zeile nach dem Ziel, eine Kopie ohne Sperre AE001 und eine unvollständige Migration. Eine Kopie mit einer Migration weniger besteht ohne den Schemavergleich. Abgewiesen werden ein Ziel in der Zukunft, ein Ziel, das keine Zeit ist, und zweimal dieselbe Datenbank.
  - `test-offsite.sh` gegen moto (S3-Ersatz) mit zufälligen Testschlüsseln: 14 von 14.
    - Geprüft sind: Sicherung, Probe-Wiederherstellung, ein falscher Schlüssel, eine veränderte Datei, eine fehlende `.sha256`, eine nicht lesbare Datenbank und falsche Konfiguration.
    - Kein Schlüssel steht im Log.
  - Gegen moto mit IAM-Regeln: 16 von 16. Dazu kommt der Fall mit einem Schlüssel, der nur hochladen darf: Er schreibt eine gezählte Sicherung und darf den Bucket nicht auflisten.
- Ein erster lokaler Lauf von «prints no key» schlug fehl. Der Fehler lag im Test: Ich hatte als Ersatzschlüssel das Wort «test» gesetzt, und das steht auch im Präfix `test/`. Mit zufälligen Schlüsseln grün.
- shellcheck 0.9.0 über alle Skripte sauber, `bash -n` ohne Fehler.

### Probe-Wiederherstellung auf Railway (13. und 14.12.2026)

- Postgres auf Railway sichert seit 22:54:08 UTC am 13.12. mit pgBackRest in den Bucket `Postgres-PITR`. Die erste Vollsicherung ist `20261213-225408F`; frühere Zeitpunkte sind nicht wiederherstellbar.
- Wiederhergestellt wurde auf **2026-12-13 23:30:00 UTC**, in einen neuen Dienst `postgres-probe-20261213` mit eigenem Volume. Der Dienst holte die Vollsicherung und spielte das Archiv bis zum Ziel nach.
- Ein Hilfsdienst `pitr-pruefung` lief mit dem Image aus `tools/backup/Dockerfile` und führte `pitr-check.sh` gegen Quelle und Kopie aus. Für beide nutzte er die Rolle `aera_owner`; Passwort und Adressen kamen als Verweise auf die Variablen von Railway. Ergebnis vom 14.12., 07:07 UTC:
  - Postgres 18, aus der Recovery heraus, Kopie und Quelle je 15 MB.
  - Migrationen: 32, alle abgeschlossen, die letzte `20261213180000_wiederherstellung`, gleich wie in der Quelle.
  - Schema: 1692 Trigger, Constraints, Indizes und Funktionen, alle gleich geschrieben.
  - Kontobuch: 0 Buchungen. In der Vorschau gibt es noch keine Zahlungen, weil die Stripe-Schlüssel fehlen (F-26).
  - `audit_log`: 425 Zeilen vor 23:15 gleich, dazu 3 neuere gleich in der Quelle. Die jüngste Zeile der Kopie ist von 23:25:47 UTC; die Quelle hat seither 107 mehr. Die übrigen nur ergänzten Tabellen sind leer.
  - Die Kopie weist Änderungen am Kontobuch ab (AE001).
  - **«Point-in-time restore check passed.»**
- Danach habe ich den Hilfsdienst, den Dienst `postgres-probe-20261213` und dessen Volume gelöscht. In «vorschau» stehen wieder nur die Dienste aus Teil 3.
- **Grenzen:**
  - Auf Railway war das Kontobuch leer. Ein Kontobuch mit Buchungen prüfen die Probe-Wiederherstellung lokal (730 Buchungen) und `test-pitr-check.sh` mit eigens gebauten Fällen.
  - Der wiederhergestellte Dienst lief wegen der Unterbrechung der Sitzung rund 7½ Stunden, bis die Prüfung lief. Künftig wird er gleich danach gelöscht.
  - `describe-database` aus dem Railway-Werkzeug antwortete in dieser Zeit mit einem Formatfehler. Den Stand der Archivierung habe ich deshalb aus den Logs gelesen.

### CI

**CI für `f1a89c6`** (Lauf 49180331964): **grün**, alle vier Jobs.

- «Lint, types, tests»: gleiche Zahlen wie in Teil 3. Im neuen Schritt:
  - Probe-Wiederherstellung bestanden: 89 Tabellen, 32 Migrationen, die CI-Datenbank ohne Buchungen, AE001 greift.
  - `test-pitr-check.sh` 13 von 13.
  - `test-offsite.sh` 14 von 14; der Fall «nur hochladen» ist übersprungen, weil der S3-Ersatz der CI keine IAM-Regeln hat.
- Ende-zu-Ende:
  - Chromium: 220 grün.
  - Firefox: 209 grün, 10 übersprungen, **1 wackelig**.
  - WebKit: 209 grün, 10 übersprungen, **1 wackelig**.
- Die zwei wackeligen Tests waren beim zweiten Versuch grün. Beide scheiterten an einer Verbindung, die der Dev-Server von Next schloss, während die nächste Anfrage darauf losging:
  - Firefox, 390 px, `erstattungen.spec.ts` «a membership refunded in full ends at once»: Eine Abfrage in `untilAera` (`expect.poll`) endete mit `read ECONNRESET`. Wirft die Abfrage selbst, bricht `expect.poll` sofort ab und wartet nicht weiter.
  - WebKit, 390 px, `erstattungen.spec.ts` «a dispute locks the purchase…»: Der Stripe-Ersatz konnte ein Ereignis nicht zustellen (`fetch failed`). Seit Teil 3 gehen die Ereignisse über den Web-Server an die api.
- **Behoben in diesem Teil:**
  - Der Stripe-Ersatz sendet ein Ereignis noch einmal, wenn die Verbindung ohne Antwort abbricht, höchstens dreimal. Das macht Stripe auch. Es ist dasselbe Ereignis mit derselben ID; der Webhook nimmt es nur einmal auf. Eine Antwort ist endgültig, auch eine Fehlerantwort.
  - Die Abfragen in `expect.poll` laufen über `pollGet` (`apps/web/e2e/support/poll.ts`). Eine abgebrochene Verbindung zählt dort als «noch keine Antwort», jeder andere Fehler bleibt ein Fehler. Umgestellt sind alle zehn solchen Abfragen.
  - Geprüft habe ich das mit einem Server, der die erste Verbindung abbricht. Ergebnis: ein zweiter Versand mit derselben Ereignis-ID; eine Fehlerantwort ohne neuen Versand; Aufgeben nach drei Abbrüchen; `pollGet` liefert null und danach die Antwort, und ECONNREFUSED wird weiter gemeldet.

**CI für `b697e15`** (Lauf 49233632784, 14.12.2026): **grün**, alle vier Jobs.

- «Lint, types, tests» in 9 Minuten mit denselben Zahlen wie zuvor:
  - Domain 582, API 1007 (44 Dateien), Datenbank 591, Worker 289, Web 387, Cron 44, Konfiguration 73;
  - Zahlungen 131 grün und 2 übersprungen.
  - Probe-Wiederherstellung bestanden, `test-pitr-check.sh` 13 von 13, `test-offsite.sh` 14 von 14.
- Ende-zu-Ende: Chromium 220 grün (14 Minuten); Firefox und WebKit je 210 grün und 10 übersprungen (je 17 Minuten).
- **Kein Test wackelig**, auch nicht die zwei aus dem Lauf davor.

### Offen

- **F-78:** Speicher, Zugang und öffentlicher Schlüssel für die Sicherung ausserhalb von Railway. In F-78 steht jetzt, was Alexander dafür anlegt. Erst dann kommt der Job als Cron-Dienst auf Railway, mit einer ersten Probe-Wiederherstellung von dort.
- Die nächste Probe-Wiederherstellung ist in einem Quartal fällig (PRD Abschnitt 12). Nach F-78 nimmt sie abwechselnd eine Sicherung von Railway und eine von ausserhalb.

## Teil 7: Ende-zu-Ende-Tests im Stripe-Testmodus (F-82)

Antwort auf F-82 am 14.12.2026: «Ja, bau die Tests in der CI mit eigener Sandbox» (Weg A). PRD Abschnitt 12 verlangt Checkout, Kündigung und Zahlungsrettung als Ende-zu-Ende-Tests im Stripe-Testmodus. Bisher liefen sie nur gegen den Ersatz für Stripe. Die Fehler vom 14.12.2026 auf der Vorschau (Teil 3) kannte der Ersatz nicht.

### Was gebaut ist

- **Testuhren:** Die neue Einstellung `STRIPE_TEST_CLOCKS` (Standard aus) gibt jedem neuen Stripe-Kunden eine eigene Testuhr mit dem Namen `aera-e2e <Konto> <Währung>`. Mit einem Live-Schlüssel oder in Produktion startet die Konfiguration damit nicht. Auf Railway ist nichts gesetzt.
- **Werkzeuge für den Testmodus** in `@aera/payments/test-mode` (nur Testschlüssel; der Schlüssel erscheint in keiner Meldung):
  - Konto freischalten: die Testwerte von Stripe für ein v2-Konto (Person, Adresse `address_full_match`, Annahme der Bedingungen), dann warten, bis Überweisungen aktiv sind; sonst ein Fehler mit dem, was Stripe noch will.
  - Uhr eines Fans finden und vorrücken.
  - Abo zu einer Mitgliedschaft lesen.
  - Die nächste Zahlung ablehnen lassen (`pm_card_chargeCustomerFail` als Standard-Zahlungsart des Abos).
  - Uhren der Tests aufräumen; mit der Uhr löscht Stripe ihre Kunden und Abos.
- **Tests** in `apps/web/e2e/testmodus/zahlungen.spec.ts` (Chromium, 1440 px). Jeder Test richtet eine Seite ein: Creator mit zweitem Faktor, Auszahlung über Stripe, Stufe «Fan» für CHF 5 im Monat, ein Beitrag für Mitglieder.
  1. Kauf als Gast mit Karte 4242: Vorher liefert der Server den gesperrten Teil nicht aus, danach ist er ohne Neuladen offen.
  2. Beitritt mit Karte: «Willkommen als Mitglied», ein Beleg. Die Uhr wird über das Periodenende gerückt, dann gibt es den zweiten Beleg; die Mitgliedschaft bleibt aktiv.
  3. Beitritt mit TWINT über Stripes Testseite: Rückkehr zur Seite, Mitgliedschaft aktiv, «Bezahlt mit TWINT».
  4. Kündigung: Bei Stripe ist das Ende gesetzt, bis dahin bleibt alles offen; nach dem Vorrücken ist die Mitgliedschaft beendet und der Beitrag zu.
  5. Zahlungsrettung (Kriterium 5): Die Verlängerung wird abgelehnt, die Mitgliedschaft steht auf «Zahlung offen», die E-Mail mit dem Link kommt. Über den Link, ohne Anmeldung, wird mit 4242 bezahlt. Danach ist die Mitgliedschaft wieder aktiv, mit zweitem Beleg, und der Beitrag bleibt offen.
  6. Pause (Kriterium 6): Nach dem Periodenende ist die Mitgliedschaft pausiert, auch bei Stripe, ohne neue Zahlung. Nach dem Ende der Pause läuft sie weiter, mit zweitem Beleg.
- **Ablauf:** `apps/web/playwright.stripe.config.ts` startet api, worker und web wie die übrigen Browser-Tests, aber ohne den Ersatz für Stripe und mit `STRIPE_TEST_CLOCKS=true`. Vor und nach den Tests räumt es die Testuhren auf. Die normale Suite lässt `e2e/testmodus` aus.
- **Workflow** `.github/workflows/stripe-testmodus.yml`: Er läuft nachts um 02:17 UTC und von Hand (`workflow_dispatch`), immer nur einmal gleichzeitig und ohne Abbruch durch einen neueren Lauf.
  1. Er prüft, dass beide Secrets gesetzt und Schlüssel einer Sandbox sind; sonst bricht er mit einer Meldung ab, die sagt, was fehlt.
  2. Er startet Compose und die Migrationen wie die CI.
  3. Er startet die Stripe-CLI als Docker-Image, festgelegt auf `v1.56.3` und Digest, mit `listen --all-thin`, Weiterleitung an `http://127.0.0.1:3000/webhooks/stripe`. Ihren Signaturschlüssel maskiert er und gibt ihn den Diensten.
  4. Er zeigt am Ende, was die CLI weitergereicht hat, mit Schlüsseln ersetzt, und behält den Playwright-Bericht bei Fehlern 7 Tage.

### Was Alexander tun muss

1. Im Stripe-Dashboard eine neue Sandbox «Aera CI» anlegen. Dort wie in «Aera.so» einrichten: Connect als Plattform (Accounts v2, Branding), TWINT und SEPA-Lastschrift einschalten.
2. In GitHub unter Settings › Secrets and variables › Actions zwei Repository-Secrets eintragen: `STRIPE_CI_SECRET_KEY` (geheimer Schlüssel der Sandbox, `sk_test_…`) und `STRIPE_CI_PUBLISHABLE_KEY` (`pk_test_…`). Nicht in den Chat.
3. Danach starte ich den Workflow von Hand und bessere nach, was der erste Lauf zeigt.

### Was erst der erste Lauf zeigt

Diese Umgebung erreicht Stripe nicht. Die Tests gegen Stripe sind deshalb **noch nie gelaufen**. Unsicher sind:

- ob Stripe die Annahme der Bedingungen per API für Konten mit Express-Dashboard annimmt, oder ob ein Konto ohne Stripes Formular nicht aktiv wird;
- ob Stripe http-Adressen unter `*.aera.localhost` als `return_url` annimmt (für TWINT nötig);
- ob die Selektoren in Stripes eingebettetem Checkout stimmen (Karte wählen, Felder, Knopf) und wie Stripes Testseite für TWINT heisst;
- ob TWINT in einer Sandbox für Abos angeboten wird;
- wie lange Stripe für Ereignisse und das Vorrücken der Uhren braucht (die Tests warten bis 90 Sekunden).

Die Konten der Creator bleiben in der Sandbox; je Lauf sind es sechs. Stripe kann die Testdaten einer Sandbox im Dashboard löschen.

### Tests

- Konfiguration 76 von 76 grün. Neu: `STRIPE_TEST_CLOCKS` ist standardmässig aus, «true» schaltet sie ein, ein ungültiger Wert wird abgelehnt, in Produktion wird sie mit Test- und mit Live-Schlüssel abgelehnt.
- Zahlungen 141 grün, 2 übersprungen (Sandbox-Tests ohne Schlüssel). Neu:
  - `test-mode.test.ts` mit 8 Tests gegen den Fake von Stripe: nur Testschlüssel und der Schlüssel nie in der Meldung; Konto freischalten und warten; Fehler mit dem, was Stripe will; Uhr finden, zwei gleiche Namen ergeben einen Fehler; Vorrücken mit Fehler und mit Zeitablauf; Abo lesen; Karte ablehnen lassen; Aufräumen nur der eigenen Uhren vor dem Stichtag.
  - Im Anbieter: Jeder Kunde bekommt mit der Einstellung eine eigene Uhr, mit eigenem Idempotenzschlüssel; ohne sie keine.
  - Abdeckung gesamt: Anweisungen 98,7 %, Zweige 95,7 %, Zeilen 99,4 %; `test-mode.ts` 97,2 % der Anweisungen, 84,6 % der Zweige.
- ESLint und `tsc` sauber in config, payments, api, worker und web; Prettier ausgeführt; Architekturtest der api 8 von 8.
- `playwright test --list`: Die normale Suite hat weiterhin 222 Tests in 25 Dateien, ohne `testmodus`. Die neue Konfiguration findet die 6 Tests. Ohne Schlüssel bricht sie mit der Meldung ab, dass sie fehlen.
- API lokal (`payouts`, Mandantenmatrix): 343 grün, **2 rot**. Es sind dieselben zwei Bildrouten wie in Teil 3: Sie antworten mit 500, weil lokal kein S3 läuft; der Docker-Daemon ist aus. In der CI mit S3 sind sie grün.
- **Nicht gelaufen:** die 6 Tests gegen Stripe (siehe oben).

### CI

**CI für `4df57e2`** (geprüft mit dem Doku-Commit `93e71a9` in Lauf 49318383521): **rot in WebKit**, vor dem ersten Test.
- «Lint, types, tests» grün in 7 Minuten. Ende-zu-Ende in Chromium (bis 15:34 UTC) und Firefox (bis 15:42 UTC) grün, bei 390 und 1440 px. Die normale Suite läuft damit ohne den Ordner `testmodus` weiter wie bisher.
- WebKit scheiterte beim Installieren des Browsers. Der Ubuntu-Spiegel lieferte die 190 MB der Systempakete mit rund 1 MB/s. Der erste Versuch lief nach 300 Sekunden in seine Grenze. Sein `apt-get` lief weiter und hielt die dpkg-Sperre, darum scheiterten der zweite und der dritte Versuch sofort an der Sperre. Die Wiederholung war also wirkungslos.
- **Behoben in `607b830`:** Spätere Versuche warten bis 10 Minuten auf die Sperre (`DPkg::Lock::Timeout`), jeder Versuch darf 10 Minuten dauern. Die Browser-Jobs haben 45 statt 30 Minuten; WebKit brauchte im Lauf davor 29. Gilt für die CI und den Workflow im Testmodus.
- **CI für `607b830`** (geprüft mit dem Doku-Commit `c2c44ea` in Lauf 49325557379): **grün in allen vier Jobs.**
  - «Lint, types, tests» lief 10 Minuten.
  - Chromium brauchte 14 Minuten, Firefox 26.
  - WebKit lief von 15:54 bis 16:26 UTC, also 32½ Minuten. Die Installation des Browsers dauerte davon nur 37 Sekunden, der Spiegel war diesmal schnell. Mit der alten Grenze von 30 Minuten wäre der Job trotzdem abgebrochen. Die 45 Minuten sind also nötig.

### Nachtrag 16.12.2026: erster nächtlicher Lauf

- Der Workflow lief am 15.12.2026 um 21:44 UTC zum ersten Mal nach Zeitplan (Lauf 49654897510, Standardzweig). Er brach wie vorgesehen im ersten Schritt ab: «Repository secrets missing: STRIPE_CI_SECRET_KEY STRIPE_CI_PUBLISHABLE_KEY». Die Sandbox «Aera CI» und die zwei Secrets fehlen weiter (F-82, «Was Alexander tun muss»). Bis sie da sind, ist jeder nächtliche Lauf rot, mit diesem einen Grund.
- **Behoben:** Danach liefen trotzdem drei Schritte zum Aufräumen. Sie fanden weder den Container der Stripe-CLI noch die Datei für Docker Compose, und «Stop services» schlug fehl. Der Lauf zeigte also zwei Fehler statt einem. Diese Schritte laufen jetzt nur, wenn die Prüfung der Schlüssel bestanden ist; ohne Schlüssel bleibt die Meldung über die fehlenden Secrets der einzige Fehler.
