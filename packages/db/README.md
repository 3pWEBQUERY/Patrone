# @aera/db

Prisma-Schema, Migrationen und der einzige Weg in die Datenbank. Nach aussen gibt es zwei Zugänge:

- `db.forCreator(creatorId)`: alle Abfragen sind an einen Creator gebunden (Regel 4).
- `db.withPlatformAccess(access, work)`: ungefilterter Zugang für Plattformaufgaben. Er schreibt vor der Arbeit einen Eintrag ins Audit-Protokoll.

## Befehle

| Befehl                                  | Was er tut                                                                       |
| --------------------------------------- | -------------------------------------------------------------------------------- |
| `pnpm --filter @aera/db generate`       | Erzeugt den Prisma-Client nach `src/generated/` (läuft auch bei `pnpm install`). |
| `pnpm --filter @aera/db migrate:dev`    | Legt aus einer Schemaänderung eine neue Migration an (nur lokal).                |
| `pnpm --filter @aera/db migrate:deploy` | Wendet ausstehende Migrationen an (CI, später Railway).                          |
| `pnpm --filter @aera/db test`           | Tests mit Abdeckung; jede Testdatei bekommt eine eigene Datenbank.               |

Die Datenbank-URL kommt aus `DATABASE_URL`, lokal aus der `.env` im Wurzelordner.

## Handgeschriebene Regeln

Prisma kann nicht alles ausdrücken, was die vier Regeln aus `CLAUDE.md` verlangen. Diese Teile stehen von Hand am Ende der Migrationen `20261211063617_kern_datenmodell` (Kontobuch, Zugriffsrechte, Audit), `20261211070337_anmeldung` (Anmeldung), `20261211083822_dateien` (Dateien), `20261211100000_onboarding` (Onboarding), `20261211120000_seite` (Seite) und `20261211140000_angebote` (Angebote). Jede Änderung daran wird hier nachgetragen.

### Eigene Fehlercodes

Die Trigger melden Verstösse mit eigenen SQLSTATE-Codes der Klasse `AE`. `translateDbError` macht daraus einen `DbRuleViolation` mit dem Namen der Regel.

| Code  | Regel (`DB_RULE_CODES`) | Wann                                                                                                                                                                                                         |
| ----- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| AE001 | `appendOnly`            | UPDATE, DELETE oder TRUNCATE auf `ledger_transactions`, `ledger_entries`, `audit_log`; TRUNCATE auf `entitlements`.                                                                                          |
| AE002 | `unbalanced`            | Eine Buchung hat weniger als zwei Zeilen, oder ihre Zeilen ergeben in einer Währung nicht null.                                                                                                              |
| AE003 | `reversalMismatch`      | Eine Gegenbuchung spiegelt das Original nicht Zeile für Zeile, gehört einem anderen Creator oder storniert eine Gegenbuchung.                                                                                |
| AE004 | `closedBooking`         | Zeilen werden ausserhalb der Datenbank-Transaktion angelegt, die die Buchung geschrieben hat.                                                                                                                |
| AE005 | `entitlementChange`     | Ein Zugriffsrecht wird gelöscht, ein Widerruf zurückgenommen oder etwas anderes als `ends_at` und `revoked_at` geändert.                                                                                     |
| AE006 | `signInRecord`          | Ein benutzter Anmeldelink wird zurückgesetzt oder verändert; eine Sitzung wechselt Konto, Token oder Anmeldeart, wird verlängert, ein Widerruf oder die Bestätigung des zweiten Faktors wird zurückgenommen. |
| AE007 | `mediaChange`           | Eine Datei wechselt Person, Zweck, Name oder angekündigte Grösse; ihr Status geht zurück oder überspringt die Prüfung; eine fertige oder abgelehnte Datei wird neu beschrieben.                              |
| AE008 | `pageMedia`             | Eine Seite zeigt als Profil- oder Titelbild eine Datei eines anderen Creators oder eine Datei mit anderem Zweck.                                                                                             |
| AE009 | `priceChange`           | Ein Preis wird geändert, statt abgelöst zu werden, oder eine Ablösung wird zurückgenommen.                                                                                                                   |
| AE010 | `guardianConsentChange` | Eine Bitte um Zustimmung wechselt Person, E-Mail oder Token; ihr Status geht zurück oder springt; Zeitpunkt oder Textversion einer Zustimmung ändern sich; eine ersetzte Bitte wird verändert.               |
| AE011 | `tierKindChange`        | Eine Stufe wechselt zwischen bezahlt und kostenlos.                                                                                                                                                          |
| AE012 | `freeTierPrice`         | Die kostenlose Follower-Stufe bekommt einen Preis.                                                                                                                                                           |
| AE013 | `productFile`           | Ein Produkt soll eine Datei liefern, die nicht als Datei hochgeladen wurde (etwa ein Profilbild).                                                                                                            |
| AE014 | `exchangeRateChange`    | Ein gespeicherter Referenzkurs wird geändert.                                                                                                                                                                |

### Kontobuch (Regel 2)

- **Nur ergänzen:** Trigger lehnen UPDATE, DELETE und TRUNCATE ab.
- **Summe null:** Ein verzögerter Constraint-Trigger prüft beim COMMIT jede Buchung, je Währung. Eine Buchung mit ihren Zeilen muss deshalb in einer einzigen Transaktion entstehen; `postJournal` macht das mit einem verschachtelten `create`.
- **Geschlossene Buchung:** Beim Anlegen merkt sich die Buchung in `created_xact` die Transaktion (`pg_current_xact_id()`). Der Trigger setzt den Wert selbst; was der Aufrufer mitschickt, wird überschrieben. Zeilen aus einer anderen Transaktion lehnt die Datenbank ab.
- **Gegenbuchung:** `reverses_id` zeigt auf das Original und ist eindeutig, also höchstens eine Gegenbuchung je Buchung. Sie muss das Original Zeile für Zeile mit umgekehrtem Vorzeichen spiegeln.
- **Zeitstempel:** `created_at` setzt die Datenbank. `occurred_at` ist der fachliche Zeitpunkt (z. B. der Zeitpunkt der Zahlung bei Stripe).
- **Mandant:** `ledger_entries` verweist über `(transaction_id, creator_id)` auf die Buchung. Eine Zeile kann also nicht einem anderen Creator gehören als ihre Buchung.
- **Prüfungen:** Betrag nie null, Währung drei Grossbuchstaben, Zeilennummer ab 1, Idempotenz-Schlüssel 1 bis 200 Zeichen und nicht leer, eine Buchung storniert nicht sich selbst, nur die Art `reversal` hat einen Verweis.

### Zugriffsrechte (Regel 1)

- Nur `ends_at` und `revoked_at` dürfen sich ändern; ein Widerruf bleibt endgültig.
- Löschen ist verboten; ein Zugriffsrecht wird widerrufen.
- `ends_at` liegt nach `starts_at`. Ausser bei der Quelle `manual` braucht jedes Zugriffsrecht eine `source_id`.

### Audit-Protokoll

- Nur ergänzen (AE001).
- `occurred_at` setzt die Datenbank, nicht der Aufrufer.
- Genau ein Akteur: ein Konto oder ein Dienst. Aktion, Zieltyp und Dienstname haben ein festes Format; der Grund ist nie leer.

### Anmeldung

- **Geheimnisse:** Sitzungen und Anmeldelinks speichern nur den SHA-256-Wert ihres Tokens (genau 32 Byte, per CHECK). Wer die Tabelle liest, kann sich damit nicht anmelden. Das Geheimnis der Authenticator-App liegt mit AES-256-GCM verschlüsselt; der Schlüssel steht nur in der Umgebung (`AUTH_ENCRYPTION_KEY`).
- **Anmeldelink:** wird genau einmal benutzt; ein Trigger verhindert das Zurücksetzen (AE006). Der Link gehört zu dem Browser, der ihn angefordert hat (`browser_hash`, F-33).
- **Sitzung:** Konto, Token, Anmeldeart und Beginn bleiben fest; sie lässt sich verkürzen, aber nicht verlängern. Ein Widerruf und die Bestätigung des zweiten Faktors sind endgültig (AE006). Eine Anmeldung mit Passkey zählt sofort als zweiter Faktor (CHECK).
- **Prüfungen:** Sprache `de-CH` oder `en`, Ablauf nach Beginn, Browserkennung höchstens 300 Zeichen, Passkey-Zähler nicht negativ, Gerätetyp bekannt, Anbieter-ID nicht leer.
- **Zugang im Code:** Nur `src/accounts.ts` liest und schreibt diese Tabellen; jede Funktion handelt für genau ein Konto. Sicherheitsänderungen (Passkey, Authenticator-App, alle Geräte abmelden, Apple oder Google verknüpft) schreibt es ins Audit-Protokoll.
- **Aufräumen:** `purgeSignInRecords` in `src/sign-in-records.ts` löscht Anmeldelinks und Sitzungen, die länger als `SIGN_IN_RECORD_RETENTION_DAYS` abgelaufen oder widerrufen sind (F-35). Der Cron-Job `sign-in-records` ruft es auf; jede Tabelle bekommt einen Eintrag im Audit-Protokoll. Sonst löscht niemand Zeilen dieser Tabellen.

### Dateien

- **Status:** `awaiting_upload` → `processing` → `ready`, oder vorher `rejected` mit Grund. `ready` und `rejected` sind endgültig (AE007); beide haben dann `processed_at`, die anderen nicht (CHECK).
- **Fest:** Person, Zweck, Dateiname, angekündigter Typ und Grösse ändern sich nach dem Anlegen nicht (AE007).
- **Fertig heisst beschrieben:** Eine fertige Datei hat den erkannten Typ und mindestens eine Variante (CHECK). Die Objektschlüssel im Bucket entstehen aus Creator und ID (`packages/storage`), nie aus dem Dateinamen.
- **Prüfungen:** Grösse über null, Dateiname 1 bis 255 Zeichen und nicht leer, Grund genau bei `rejected`, Masse positiv, `variants` ist eine Liste.

### Onboarding

- **Person:** `users.birth_date` (ab 1900) und die Einwilligung zur Messung (`measurement_consent_version` und `measurement_consented_at`, nur zusammen) gehören zum Konto, nicht zum Creator.
- **Creator:** `types`, `areas_on` und `areas_off` sind Listen. Was ein- und was ausgeschaltet ist, überschneidet sich nie (CHECK).
- **Seite und Design:** `pages` und `themes` je Creator genau eine Zeile. Der Name ist 2 bis 60 Zeichen ohne Leerzeichen am Rand, die Farbe `#` mit sechs Kleinbuchstaben oder Ziffern. Profil- und Titelbild sind Dateien desselben Creators mit passendem Zweck (AE008).
- **Stufen und Preise:** `tiers` mit Name 1 bis 40 Zeichen. `prices` werden nie geändert, nur mit `superseded_at` abgelöst (AE009). Je Stufe, Währung und Intervall gilt genau ein Preis (Teilindex `prices_current`). Beträge sind positiv, die Währung drei Grossbuchstaben.
- **Trinkgeld:** `tip_settings` mit 1 bis 10 positiven Beträgen.
- **Onboarding:** `creator_onboarding` hält den erreichten Schritt und das erste Angebot. `tier_id` ist genau dann gesetzt, wenn das erste Angebot eine Stufe ist; `completed_at` nur beim Schritt `done`.
- **Zustimmung unter 18:** `guardian_consents` speichert nur den SHA-256-Wert des Tokens (32 Byte). Je Creator gilt genau eine Bitte, die nicht ersetzt ist (Teilindex `guardian_consents_current`). Der Status geht nur `requested` → `given` → `revoked`; Zeitpunkt und Textversion einer Zustimmung bleiben fest; eine ersetzte Bitte bleibt, wie sie war (AE010). Name und Geburtsdatum der zustimmenden Person werden geprüft, aber nicht gespeichert.
- **Messung:** `onboarding_events` gehört keinem Creator, sondern einem pseudonymen `subject`. Nur `finished` gehört zum Schritt `done`; eine Dauer ist nie negativ. Zieht die Person ihre Einwilligung zurück, löscht `src/onboarding.ts` ihre Ereignisse.

### Seite

- **Texte:** `pages.tagline` (Kurzbeschreibung) ist eine Zeile ohne Leerzeichen am Rand, höchstens 140 Zeichen; `pages.about` («Über mich») höchstens 1200 Zeichen.
- **Abschnitte:** `page_sections` hält nur die Reihenfolge, je Creator und Abschnitt eine Zeile (Schlüssel `creator_id`, `kind`), Position ab 0 und je Creator eindeutig. Ob ein Abschnitt auf der Seite steht, sagen die Bereiche des Creators (`areas_on`, `areas_off`): Ausblenden schaltet den Bereich aus, Hinzufügen ein, gelöscht wird nichts. `saveSectionLayout` (`src/pages.ts`) schreibt Reihenfolge und Bereiche in einer Transaktion.
- **Adresse zum Creator:** `db.pages.creatorAt` ist die einzige Abfrage der Seite über alle Creator hinweg und gibt nur die Id zurück; alles Weitere läuft über `forCreator`.

### Angebote

- **Hauptwährung:** `creators.currency`, ein Währungscode, zuerst CHF (F-10, F-39).
- **Stufen:** `kind` ist `paid` oder `free` und ändert sich nie (AE011). Je Creator gibt es ausserhalb des Papierkorbs höchstens eine kostenlose Stufe (Teilindex `tiers_one_free`), und sie hat keine Preise (AE012). `benefits` hat höchstens 8 Zeilen ohne Leerzeichen am Rand und ohne Zeilenumbruch, zusammen höchstens 600 Zeichen (Funktion `aera_valid_lines`); `seat_limit` liegt zwischen 1 und 1'000'000 oder fehlt.
- **Preise:** Jeder Preis gehört genau einer Stufe oder einem Produkt; Stufen haben ein Intervall (`month`, `year`), Produkte keins. Eine freie Preiswahl (`kind = 'flexible'`) gibt es nur bei Produkten; dann ist `amount` der Mindestpreis und `suggested_amount` mindestens so hoch. Je Produkt und Währung gilt höchstens ein Preis (`prices_current_product`). AE009 schützt auch die neuen Spalten. `syncPrices` (`src/offers.ts`) setzt die gewünschten Preise in Kraft: Gleiche bleiben, geänderte bekommen eine neue Zeile, die alte wird abgelöst.
- **Produkte:** Name eine Zeile mit 1 bis 80 Zeichen, Beschreibung höchstens 400 Zeichen. `product_files` verweist nur auf Dateien mit Zweck `file` desselben Creators (AE013), jede Datei gehört zu höchstens einem Produkt. Lizenzschlüssel sind je Produkt eindeutig, eine Zeile mit 1 bis 200 Zeichen.
- **Referenzkurse:** `exchange_rates` hält je Tag und Währung den Kurs eines Euros in Millionsteln; gespeicherte Kurse ändern sich nie (AE014). Es sind Plattformdaten ohne `creator_id`; `db.exchangeRates` liest den neuesten Tag und speichert einen Tag nur einmal.
- **Papierkorb:** Wird eine Stufe oder ein Produkt endgültig entfernt, gehen Preise, Dateiverweise und Lizenzschlüssel mit (`ON DELETE CASCADE`). Der Verweis des Onboardings auf seine Stufe wird dabei leer (`ON DELETE SET NULL ("tier_id")`); `creator_onboarding_tier_with_offer` verlangt deshalb nur noch, dass ein Verweis eine gewählte Stufe meint. Prisma kennt die Spaltenliste bei `SET NULL` nicht und warnt, weil `creator_id` Pflicht ist; die Warnung trifft hier nicht zu.

### Weitere Prüfungen

- E-Mail-Adressen sind klein geschrieben und enthalten ein `@`.
- Kürzel der Creator: 3 bis 30 Zeichen aus `a-z`, `0-9` und `-`, nicht am Anfang oder Ende ein Bindestrich (wie im Onboarding der Vorlage).
- Je Creator genau eine Inhaberin oder ein Inhaber (Teilindex `creator_members_one_owner`).
- Schalter (`feature_flags`): Schlüssel in Punktschreibweise, Beschreibung nicht leer.

## Mandantentrennung im Code

- `forCreator` gibt nur die Abfragemethoden der Modelle heraus, gebunden und eingefroren. `$parent`, `$queryRaw` und andere Wege zum ungebundenen Client gibt es dort nicht.
- Die Erweiterung setzt `creator_id` in jedes `where` und jedes `data`. Nennt eine Abfrage einen anderen Creator, wirft sie `TenantScopeError`; die API antwortet darauf mit 404.
- **Grenze:** Filter über Relationen (`where: { transaction: { … } }`) und `include` werden nicht zusätzlich gebunden. Die Fremdschlüssel enthalten wo nötig `creator_id`, sodass eine Relation nicht zu einem anderen Creator führt.

## Weiches Löschen

Tabellen mit `deleted_at` stehen in `SOFT_DELETE_TABLES` (`src/trash.ts`): `tiers`, `products` und `media`, in dieser Reihenfolge, weil Produkte auf Dateien verweisen. Ein Test vergleicht diese Liste mit der Datenbank. Der Cron-Job `trash` (`apps/cron`) entfernt Zeilen, deren `deleted_at` länger als `TRASH_RETENTION_DAYS` zurückliegt.

- **Lesefilter:** Im Creator-Kontext fügt `forCreator` bei diesen Tabellen `deletedAt: null` in jede Abfrage ein, Zählen, Ändern und Löschen eingeschlossen. Gelöschte Zeilen sieht nur eine Abfrage, die `deletedAt` selbst nennt, etwa der Papierkorb mit `deletedAt: { not: null }` oder das Wiederherstellen.
- **Dateien im Bucket:** Gelöschte Dateien liegen im Papierkorb-Pfad (`trash/…`). Der Cron-Job `trash` (`emptyTrash` in `apps/cron/src/media-cleanup.ts`) entfernt zuerst die Zeilen und danach die Objekte der Dateien, deren Zeile wirklich weg ist; wird eine Datei während des Laufs wiederhergestellt, bleiben ihre Objekte. Objekte im Papierkorb-Pfad, zu denen keine Zeile mehr gehört (ein früherer Lauf brach vor dem Bucket ab), entfernt er im selben Lauf.
- **Unfertige Uploads:** Der Cron-Job `uploads` (`clearUnfinishedUploads`) markiert Prüfungen, die seit `MEDIA_UNFINISHED_RETENTION_HOURS` nicht fertig wurden, als fehlgeschlagen, löscht nie hochgeladene und abgewiesene Zeilen nach dieser Frist und leert den Upload-Pfad (`uploads/…`).

## Was die Trigger nicht leisten

Die Trigger schützen gegen Fehler im Code, nicht gegen eine Person mit Superuser-Rechten: Wer Trigger abschalten oder Tabellen besitzen darf, kann sie umgehen. Für den Betrieb (Abschnitt 29) ist deshalb ein eigener Datenbank-Benutzer für die Dienste vorgesehen, dem die Tabellen nicht gehören. Migrationen laufen mit einem anderen Benutzer.
