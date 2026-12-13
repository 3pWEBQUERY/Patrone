# Baubericht Abschnitt 29: Bereitstellung auf Railway

**Datum:** 13.12.2026
**Stand:** in Arbeit. Teil 1 (getrennte Datenbank-Benutzer) und Teil 2 (Cloudflare-Cache leeren) sind gebaut und lokal geprüft. Auf Railway ist noch nichts davon ausgeliefert: Teil 1 folgt mit Teil 3, Teil 2 wirkt erst mit einer Cloudflare-Zone (F-23). CI: siehe unten.

Freigabe am 13.12.2026 («FREIGABE ERTEILT!») nach HALT C. Der Plan steht im BAUPLAN unter Abschnitt 29. Neue Fragen: **F-78** (Sicherung ausserhalb von Railway), **F-79** (Produktion vor Domain, Rechtstexten und Stripe-Freigabe), **F-80** (Row Level Security).

| Teil | Commit | Inhalt |
| --- | --- | --- |
| Plan | `c523c3a` | Plan im BAUPLAN, Freigabe, Fragen F-78 und F-79 |
| 1 | `d0e8b3a` | Datenbank-Benutzer `aera_owner` und `aera_app`, Skript `deploy:database`, Tests mit der eingeschränkten Rolle, Frage F-80; längerer Marker in der Mandantenmatrix (siehe «Fehler») |
| 2 | dieser Commit | Cache-Tags auf öffentlichen Bildern, Auftrag `purge` von der API an den Worker, Leeren über die Cloudflare-API, Fehlerantworten mit `no-store` |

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
