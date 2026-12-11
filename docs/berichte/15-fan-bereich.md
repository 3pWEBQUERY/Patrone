# Baubericht Abschnitt 15: Fan-Bereich

**Datum:** 11.12.2026
**Stand:** gebaut ohne die Kontolöschung (F-15) und ohne den Weg nach der Anmeldung (F-50, Teil 1), lokal geprüft und in der CI grün (Lauf 48884294225 auf `f1d37de`). Kein Haltepunkt. Die Abschnitte 16 und 17 warten auf F-22 und F-23; danach kommt Haltepunkt B vor Abschnitt 18.

Gebaut gegen PRD F-4 (Bibliothek mit Fortsetzen an letzter Stelle), F-7 (Datenexport im Konto) und Abschnitt 12 (Datenschutz: Export im Konto selbst auslösbar). Keine Vorlage zeigt den Fan-Bereich (F-06): Die Ansichten sind aus der Fan-Ansicht, den Konto-Seiten und dem Studio abgeleitet. Was PRD und Vorlage offenlassen, steht in F-50; gebaut ist der Vorschlag dort, soweit er nichts vorwegnimmt, und alles Einstellbare steht in der Konfiguration.

## Kurz

- **Bibliothek** (`/bibliothek`, F-50 Teil 2): je Creator, was die Person gerade hat, so wie die eine Zugriffsprüfung es sagt: Mitgliedschaft mit Stufe und «Seit …» (bei einem Ende «…, endet am …»), einzeln gekaufte Beiträge und gekaufte Produkte, jeweils mit Link auf die Seite, den Beitrag oder den Shop. Beendetes, Gesperrtes und Seiten, die man nicht findet, erscheinen nicht. Heute gibt es nur Follower-Stufen und von Hand vergebene Rechte; Gekauftes kommt mit Abschnitt 19 dazu, ohne dass die Bibliothek sich ändert.
- **Fortsetzen** (F-50 Teil 3): Audio und Video in Beiträgen merken sich für angemeldete Personen die Stelle, alle 10 Sekunden beim Abspielen und beim Anhalten. Beim nächsten Abspielen geht es dort weiter. Fertig ist, was in den letzten 5 % oder den letzten 10 Sekunden steht; das beginnt wieder von vorn. «Weiterhören» oben in der Bibliothek zeigt die letzten 10 nicht fertigen, die die Person noch abspielen darf, mit «0:42 von 1:00» und Link auf den Beitrag.
- **Datenexport** (`/konto/daten`, F-50 Teil 4): «Export anfordern» legt einen Export an; der Worker schreibt ein ZIP mit einer JSON-Datei je Bereich und einer Erklärung (`README.txt`), dann kommt die E-Mail «Deine Daten sind bereit». Das Archiv liegt 7 Tage zum Herunterladen bereit (`DATA_EXPORT_KEEP_DAYS`), danach löscht es der Cron-Job. Höchstens ein Export läuft gleichzeitig.
- **Navigation des Fan-Bereichs** (F-50 Teil 1, soweit nicht offen): Bibliothek, Benachrichtigungen, Sicherheit und Daten als Reiter auf allen vier Seiten. Auf jeder Creator-Seite steht für Angemeldete unten «Deine Bibliothek». Im Studio unter «Einstellungen › Konto» stehen «Bibliothek» und «Deine Daten». Damit ist auch der Punkt aus Abschnitt 10 erledigt: Benachrichtigungen und Sicherheit sind nicht mehr nur über Links erreichbar.
- **Nicht gebaut:** die Kontolöschung (wartet auf F-15) und der Weg nach der Anmeldung in die Bibliothek (F-50 Teil 1; heute führt jede Anmeldung ohne Seite weiter ins Onboarding).

## Was gebaut ist

### Regeln (`packages/domain/src/library/`)

- Fortsetzen: `SAVE_POSITION_EVERY_MS` (10 s), `CONTINUE_LIMIT` (10), `FINISHED_SHARE` (5 %), `FINISHED_TAIL_MS` (10 s), `POSITION_MAX_MS` (ein Tag). `positionProblem` prüft eine Stelle, `isFinished` und `resumeAt` sagen, ob etwas fertig ist und wo es weitergeht, `playbackProgress` gibt den Anteil für den Balken.
- Export: Zustände `queued`, `running`, `ready`, `failed`, `expired`; `isExportPending`, `canRequestExport`, `exportExpiresAt`, `isExportAvailable`; die 14 Teile des Archivs (`EXPORT_PARTS`) und der Dateiname `aera-JJJJ-MM-TT.zip`.

### Datenmodell (Migration `20261212030000_bibliothek`)

- **`playback_positions`:** eine Stelle je Person, Creator, Beitrag und Datei (0 bis 24 Stunden). Der Fremdschlüssel zeigt auf die Verbindung von Beitrag und Datei (`post_media`, dafür ein neuer eindeutiger Index): Eine Stelle gehört immer zu einer Datei genau dieses Beitrags und Creators. Sie verschwindet mit der Datei aus dem Beitrag und mit dem Beitrag. Gelesen und geschrieben wird sie über den Mandantenzugriff mit `creator_id`.
- **`data_exports`:** Person, Zustand, Sprache, Zeiten und Grösse. Checks halten Zeiten und Grösse passend zum Zustand (begonnen genau dann, wenn nicht wartend; fertig genau bei bereit, fehlgeschlagen oder gelöscht; Ablauf und Grösse genau bei bereit und gelöscht; Reihenfolge der Zeiten). Ein eindeutiger Teilindex lässt je Person nur einen wartenden oder laufenden Export zu.
- **`src/playback.ts`** (`db.playback`): Stelle schreiben (ein `INSERT … ON CONFLICT`, auch wenn mehrere Speicherungen gleichzeitig ankommen), lesen, die letzten Stellen einer Person über alle Creator, ohne Papierkorb und Gesperrtes.
- **`src/exports.ts`** (`db.exports`): anfordern, übernehmen mit Frist (Lease), fertig, fehlgeschlagen, zurückgeben, Liste der eigenen Exporte, verlorene und stehengebliebene finden, Ablauf.
- **`src/privacy.ts`** (`db.privacy`): liest alles, was zum Export einer Person gehört, und nur ihres: Konto, Anmeldewege ohne alles, was jemanden anmeldet (keine Schlüssel, Hashes oder Geheimnisse), Geräte und Sitzungen, Rollen in Teams, eigene Seiten mit Onboarding und Zustimmung, Abstimmungen, Beitrags-E-Mails, Benachrichtigungen, Meldungen, Entscheide der Moderation zum eigenen Konto und Inhalt, eigene Handlungen im Protokoll, Uploads (nur Angaben), Stellen und frühere Exporte.

### Zugriffsprüfung (`packages/access`)

- `holdingsOf` liefert für die Bibliothek die Rechte, die gerade gelten; `entitlementsOf` für den Export alle Rechte einer Person. `entitlements` liest weiter nur `@aera/access` (Architekturtest).
- Gespeichert wird eine Stelle nur, wo die Person die Datei dieses Beitrags abspielen darf (`canAccess` auf die Datei). «Weiterhören» und die Titel im Export zeigen nur Beiträge, die die Person noch sehen darf.

### API

| Route | Zweck |
| --- | --- |
| `GET /v1/me/library` | Bibliothek und «Weiterhören» |
| `GET`, `PUT /v1/creators/:creatorId/posts/:postId/media/:mediaId/position` | Stelle lesen (mit Länge und Speicherabstand) und speichern |
| `GET /v1/me/exports` | eigene Exporte (die letzten 10) und Aufbewahrung in Tagen |
| `POST /v1/me/exports` | Export anfordern: 202 neu, 200 wenn schon einer läuft |
| `GET /v1/me/exports/:exportId/download` | Weiterleitung auf einen kurzen signierten Link, solange das Archiv liegt |

- Alles nur angemeldet, ohne Zwischenspeicher (`private, no-store`); Schreiben mit CSRF-Schutz.
- Anfordern und Herunterladen stehen im Protokoll (`account.data_export_requested`, `account.data_export_downloaded`).
- Den Auftrag an den Worker gibt `data-export-jobs.ts` über BullMQ. Ist Redis beim Anfordern weg, bleibt der Export trotzdem stehen; der Worker findet ihn bei seinem stündlichen Durchgang.
- Mandantenmatrix: alle neuen Routen, auch HEAD. Eine fremde Person fragt die Stelle in der Audiodatei eines Mitglieder-Beitrags von Creator A ab und speichert eine, unter A und unter ihrem eigenen Creator B; nichts von A darf sichtbar werden, und die Daten von A bleiben unverändert. Die Welt der Matrix hat dafür neu einen Audio-Beitrag von A, eine Stelle und einen fertigen Export eines Fans von A.

### Worker (`apps/worker/src/data-export.ts`)

- Übernimmt einen Export mit einer Frist von 15 Minuten, schreibt das ZIP in den Speicher (`exports/<Person>/<Export>.zip`), setzt ihn auf «bereit» und reiht die E-Mail ein (`data_export_ready`, in der Sprache, in der der Export angefordert wurde).
- Geht ein Versuch schief, geht der Export zurück in die Warteschlange; der letzte Versuch setzt ihn auf «fehlgeschlagen». Ein Export, den ein anderer Worker übernommen hat, bleibt bei diesem. Lässt sich nur die E-Mail nicht einreihen, bleibt das Archiv.
- Stündlicher Durchgang: reiht verlorene und stehengebliebene Exporte neu ein und gibt solche auf, die vor mehr als 24 Stunden angefordert wurden.
- Nicht im Archiv sind die Notizen von Creatorn über den Fan (F-50) und die Inhalte und Mitglieder eigener Seiten; die stehen im Export des Studios (Abschnitt 12).

### Cron (`apps/cron/src/data-exports.ts`, Job `data-exports`)

- Löscht Archive nach Ablauf: zuerst die Datei, dann wird der Export als «gelöscht» markiert. Bricht ein Lauf halb ab, liefert die API den abgelaufenen Export nicht mehr aus, und der nächste Lauf löscht ihn.
- Dateien, zu denen kein aufbewahrter Export mehr gehört (fehlgeschlagene oder verlorene Versuche), gehen nach 24 Stunden (`ORPHAN_AFTER_MS`). So bleibt einem Worker Zeit, der gerade schreibt.
- Die CI startet den Job nach dem Build einmal mit (`ci.yml`, Schritt «Built API, cron and worker start»).

### Web

- **`/bibliothek`:** Titel «Deine Bibliothek *an einem Ort.*», Karte «Weiterhören», je Creator eine Karte mit Bild oder Initialen, Name, Adresse und «Seite öffnen». Leerzustand «Noch nichts in deiner Bibliothek».
- **`/konto/daten`:** Titel «Deine Daten *zum Mitnehmen.*», Karte «Datenexport» mit «Export anfordern», Liste «Deine Exporte» mit Abzeichen (Wartet, Wird erstellt, Bereit, Fehlgeschlagen, Gelöscht) und «Herunterladen bis … · 4 KB». Solange ein Export läuft, fragt die Seite alle 5 Sekunden nach. Die Statuszeile liest ein Screenreader vor; sie leert sich, sobald der Export fertig ist.
- **Navigation `AccountNav`** auf Bibliothek, Benachrichtigungen, Sicherheit und Daten, mit `aria-current`. Auf dem Handy passen alle vier Reiter nebeneinander.
- **Fortsetzen im Player (`ResumingMedia`):** fragt beim ersten Abspielen nach der Stelle und springt dorthin, aber nur vorwärts und nur, wenn die Person den Abspielpunkt nicht selbst verschoben hat. Drückt jemand auf einer langsamen Leitung schon auf Abspielen, bevor das Skript der Seite geladen ist, holt der Player das nach. Ohne Anmeldung bleibt es der normale Player.
- **Link auf einen Beitrag** (`#beitrag-<id>`): Liegt der Beitrag nicht auf der ersten Seite der Fan-Ansicht, lädt sie weitere Seiten nach (höchstens 20 Runden, also 400 Beiträge) und scrollt dorthin.
- **Studio › Einstellungen › Konto:** neue Zeilen «Bibliothek» und «Deine Daten».
- **Creator-Seite:** «Deine Bibliothek» in der Fusszeile neben «Melden», nur für Angemeldete.
- Texte in Deutsch (Schweiz) und Englisch (`fanArea`, `email.dataExportReady`, `dataExport.readme`).

## Fehler, die beim Prüfen gefunden wurden

1. **Architekturtest rot:** Ein Kommentar in `routes/library.ts` enthielt die Wörter «from entitlements», die das Muster der Regel 1 trifft. Umformuliert; der Test prüft absichtlich auch Kommentare.
2. **390 px: Reiter abgeschnitten.** «Daten» stand ausserhalb des Bildschirms. Behoben mit engeren Abständen und kleinerer Schrift unter 520 px.
3. **390 px: Seite 16 px zu breit.** «Seite öffnen» in der Creator-Karte war mit `flex-basis: 100%` und Rand breiter als die Karte. Behoben; der Ende-zu-Ende-Test prüft jetzt, dass nichts seitlich übersteht und alle Reiter ganz sichtbar sind.
4. **Statuszeile veraltet:** «Du bekommst eine E-Mail, sobald er bereit ist» stand noch da, als der Export schon bereit war. Sie leert sich jetzt; der Test prüft das.
5. **Fotos unzuverlässig, und eine echte Lücke dahinter:** Zwei von fünf Läufen der Berichtsfotos scheiterten bei 390 px. Laut Datenbank war der Export gar nicht angefordert worden: Der Klick und das Abspielen kamen an, bevor React die Seite übernommen hatte, und gingen verloren. Beim Klick betrifft das nur den Test (der Entwicklungsserver ist langsam). Beim Abspielen betrifft es auch langsame Handys: Die Stelle wurde dann weder geholt noch regelmässig gespeichert. Behoben:
   - Der Player holt ein frühes Abspielen nach. Ein neuer Schritt im Ende-zu-Ende-Test hält die Skripte der Seite zurück, spielt ab, lässt sie los und erwartet den Sprung an die gespeicherte Stelle. Ohne die Korrektur scheitert er.
   - Der Sprung galt nur, wenn der Abspielpunkt unter einer Sekunde lag. Jetzt springt der Player vorwärts, solange die Person den Abspielpunkt nicht selbst verschoben hat.
   - Die Tests warten vor Klick und Abspielen, bis React das Element übernommen hat (`e2e/support/hydration.ts`). Danach liefen die Fotos 3 von 3 Mal durch.
6. **Cron-Test beim zweiten Lauf rot:** `data-exports.test.ts` erwartete keine verwaisten Archive, fand aber 2. Der Test hat eine eigene Datenbank, die bei jedem Lauf neu ist, aber einen eigenen Bucket, der bleibt: Die Archive des vorigen Laufs gehörten zu keinem Export mehr. In der CI ist der Bucket immer neu, deshalb fiel es nur lokal auf. Der Test leert seinen Bucket jetzt vor dem Start; danach zweimal hintereinander grün.

## Tests

| Bereich | Neue Tests | Ergebnis |
| --- | --- | --- |
| Regeln `library.test.ts` (Stelle prüfen, fertig gehört, wo es weitergeht, Anteil; Exportzustände, Ablauf, Dateiname) | 10, mit einer Tabelle 19 Fälle | Paket domain: 274 von 274 bestanden |
| Datenbank `library.test.ts` (Stellen je Person und Datei, Fremdschlüssel auf Beitrag und Datei, Mandantentrennung, Papierkorb und Gesperrtes; ein Export gleichzeitig, Lease, Liste, verlorene Exporte, Ablauf, Checks; was ein Export liest, nur von der Person selbst, ohne Anmeldegeheimnisse) | 17 | Paket db: 248 von 248 bestanden |
| Zugriffsprüfung `access-control.test.ts` (`holdingsOf`, `entitlementsOf`) | 1 | Paket access: 56 von 56 bestanden |
| API `library.test.ts` (Bibliothek, Fortsetzen, Export mit Protokoll, Herunterladen, Warteschlange weg); Mandantenmatrix | 15; Matrix um 10 Einträge | API: 499 von 499 bestanden |
| Worker `data-export.test.ts` (Inhalt des Archivs, Titel nur wo sichtbar, Sprache der Erklärung, Fehler und neue Versuche, Durchgang, BullMQ) | 12 | worker: 80 von 80 bestanden |
| Cron `data-exports.test.ts` (Ablauf, Stapel, verwaiste Archive, Grenzen), `cli.test.ts` (Job `data-exports`) | 4 und 1 | cron: 35 von 35 bestanden |
| E-Mail (`data_export_ready` in beiden Sprachen), Speicher (Schlüssel der Exporte), Konfiguration (`DATA_EXPORT_KEEP_DAYS`) | 4, 1, 1 | email 25, storage 33, config 26; alle bestanden |
| Web `library/model.test.ts` (Adressen, laufender Export, Stelle aus der Abspielzeit, Zeitangaben, Anteil, Link auf den Beitrag) | 6 | Web: 171 von 171 bestanden |

Alle Pakete zusammen (`pnpm turbo run test lint --concurrency=1 --force --continue`): **1528 Tests, alle bestanden** (dazu ui 63, i18n 11, media 7). Lint lief in allen Paketen ohne Befund; Prettier über das ganze Repository und die Typprüfung von Web ebenso.

Im ersten Gesamtlauf war ein Test **fehlgeschlagen**: der Cron-Test zu verwaisten Archiven (Fehler 6 oben). Turbo brach danach ab; der zweite Lauf ging mit `--continue` über alle Pakete.

- **Die Bibliothek zeigt genau die Berechtigungen** (BAUPLAN-Test): `library.test.ts` der API legt für eine Person Rechte bei mehreren Creatorn an (laufend, beendet, mit Ende, auf gelöschte Stufen, auf gesperrte und nicht veröffentlichte Seiten) und erwartet genau die laufenden auf auffindbaren Seiten, zusammengeführt je Inhalt. Der Ende-zu-Ende-Test prüft dasselbe sichtbar: leer, dann mit der von Hand vergebenen Mitgliedschaft.
- **Der Export ist vollständig** (BAUPLAN-Test): Der Worker-Test «fills every part» füllt jeden der 14 Teile mit Daten der Person und prüft jede Datei im Archiv, mit Titeln nur dort, wo die Person den Beitrag sehen darf. Der Datenbanktest «gathers a person’s own data and nobody else’s» legt Abstimmungen, Benachrichtigungen, Beitrags-E-Mails und Stellen auch für eine andere Person an und erwartet nur die eigenen; die Notiz des Teams über den Fan bleibt draussen. Der Ende-zu-Ende-Test lädt das echte Archiv herunter (ZIP, Dateiname `aera-JJJJ-MM-TT.zip`).
- **Die Löschung lässt das Kontobuch unverändert** (BAUPLAN-Test): nicht gebaut, wartet auf F-15.

**Abdeckung** (Ziel für Zahlungs- und Zugriffslogik mindestens 90 %):

| Paket | Anweisungen | Zweige | Funktionen | Zeilen |
| --- | --- | --- | --- | --- |
| access | 99.18 % | 97.19 % | 100 % | 100 % |
| api | 98.74 % | 94.8 % | 98.68 % | 99.44 % |
| db | 98.8 % | 94.37 % | 99.01 % | 98.96 % |
| domain | 98.83 % | 98.32 % | 98.61 % | 98.96 % |
| worker | 98.54 % | 94.27 % | 96.19 % | 98.61 % |
| cron | 98.72 % | 92.48 % | 97.72 % | 99.5 % |

Die neuen Dateien einzeln: `routes/library.ts` 98.83 / 98.87 / 96.77 / 99.34, `data-export-jobs.ts` 100, Worker `data-export.ts` 99.17 / 93.75 / 97.05 / 99.08, Cron `data-exports.ts` 100 / 94.73 / 100 / 100, db `playback.ts` 100 / 90 / 100 / 100, `exports.ts` 96.15 / 93.33 / 100 / 100, `privacy.ts` 96.42 / 93.75 / 93.75 / 96, domain `library.ts` 100.

**Ende-zu-Ende** (`apps/web/e2e/bibliothek.spec.ts`, bei 390 und 1440 px), lokal nur Chromium:

1. **Bibliothek und Fortsetzen:**
   - Leere Bibliothek mit Reitern, «Bibliothek» als aktuelle Seite; axe.
   - Mitgliedschaft in der Follower-Stufe; auf der Creator-Seite abspielen: GET der Stelle (0), bei 0:30 anhalten: PUT mit `{ positionMs: 30000 }`.
   - Neu laden und abspielen: GET 30000, die Wiedergabe springt auf 0:30.
   - Neu laden mit zurückgehaltenen Skripten, abspielen, bevor die Seite bereit ist, dann loslassen: Der Player holt die Stelle trotzdem und springt auf 0:30.
   - 20 neuere Beiträge schieben die Folge von der ersten Seite. «Deine Bibliothek» in der Fusszeile führt zur Bibliothek: «Weiterhören» mit «0:30 von 1:00», Creator-Karte mit Stufe, «Seit …» und «Seite öffnen». Nichts steht seitlich über, alle Reiter ganz sichtbar; axe.
   - Der Link auf die Folge lädt in der Fan-Ansicht nach, bis der Beitrag da ist, und zeigt ihn.
   - Im Studio unter «Einstellungen › Konto» führen «Deine Daten» und «Bibliothek» zu den Seiten.
2. **Reiter:** von Sicherheit über Daten und Benachrichtigungen zur Bibliothek, jeweils mit `aria-current`.
3. **Datenexport:** leer mit «7 Tage»; axe; «Export anfordern» zeigt die Statuszeile; der Worker schreibt den Export, die Zeile wird «Bereit» mit «Herunterladen bis … · N KB», die Statuszeile leert sich; axe. Die E-Mail «Deine Daten sind bereit» führt zu `/konto/daten` (Mailpit). Das Archiv kommt als ZIP an.

axe in leerer und voller Bibliothek und in «Daten» vor und nach dem Export: keine ernsten oder kritischen Befunde.

**Lauf lokal** (nur Chromium installiert; Firefox und WebKit laufen in der CI):

- **Bibliothek:** 6 von 6 bestanden, nach den Korrekturen für 390 px und dem neuen Schritt für frühes Abspielen. Gegenprobe: Ohne das Nachholen im Player **scheitert** der neue Schritt (die Stelle wird nie geholt).
- **Ganze Suite, 390 und 1440 px:** 124 von 124 bestanden (4,3 Minuten).
- **Fotos** (`pnpm --filter @aera/web report:photos bibliothek`): zuerst 2 von 5 Läufen **fehlgeschlagen** (Fehler 5 oben), nach der Korrektur 3 von 3 bestanden.

**CI:**

- **Lauf 48884294225 auf `f1d37de`: erfolgreich** im ersten Anlauf (23 Minuten). Job «Lint, types, tests» mit Formatierung, Lint, Typprüfung, Unit- und Integrationstests, Build, Start der gebauten Dienste samt dem neuen Cron-Job `data-exports` und den Ende-zu-Ende-Tests in Chromium, Firefox und WebKit bei 390 und 1440 px (18 Minuten).

## Ansichten im Browser (390 und 1440 px)

Keine Vorlage (F-06): Die Bilder zeigen nur Aera. Sie liegen in `docs/berichte/bilder/15-fan-bereich/`; neu erzeugen mit `pnpm --filter @aera/web report:photos bibliothek`. Beispiel ist die Folge «Folge 7: Nachtbus», eine Minute Audio für Follower, bei 0:42 angehalten.

| Ansicht | Bilder |
| --- | --- |
| Bibliothek leer | `bibliothek-leer-1440-aera.jpg`, `bibliothek-leer-390-aera.jpg` |
| Fusszeile der Creator-Seite mit «Deine Bibliothek» | `seite-fuss-1440-aera.jpg`, `seite-fuss-390-aera.jpg` |
| Bibliothek mit «Weiterhören» und Mitgliedschaft | `bibliothek-1440-aera.jpg`, `bibliothek-390-aera.jpg` |
| Daten mit fertigem Export | `daten-1440-aera.jpg`, `daten-390-aera.jpg` |
| Studio › Einstellungen › Konto | `studio-konto-1440-aera.jpg`, `studio-konto-390-aera.jpg` |

- **Abgeleitet aus den Konto-Seiten:** schmaler Rahmen auf Papier, Titel mit kursiver zweiter Zeile, Karten mit der asymmetrischen Ecke, Abzeichen und Schaltflächen aus `packages/ui`. Die Reiter sind neu: dunkler Unterstrich unter dem aktuellen Bereich.
- **Die Creator-Karte** zeigt das Bild der Seite oder, ohne Bild, die Initialen im Kreis.
- **Der Balken bei «Weiterhören»** ist nur Schmuck; die Zahl daneben sagt dasselbe für Screenreader.
- **Testnamen** wie «Mara mxji97ljestp» sind länger als echte Namen und brechen auf dem Handy um.

## Entscheidungen in diesem Abschnitt

Keine davon greift einer offenen Frage vor; jede lässt sich ändern.

- **«Weiterhören» liest höchstens 5 Runden zu 30 Stellen.** Stellen von Beiträgen, die die Person nicht mehr sehen darf, werden übersprungen. Eine obere Grenze hält die Antwort kurz, auch bei sehr vielen fertig gehörten Stellen. Eine Stelle bleibt auch bei einem Upload gespeichert, der noch nicht fertig verarbeitet ist; in der Liste erscheinen nur Beiträge, die die Person lesen darf.
- **Speichern ohne Rückfrage:** Eine Stelle, die nicht gespeichert werden kann, wird mit der nächsten neu versucht. Das Abspielen wartet nie darauf.
- **Ein Export auf einmal** wird von der Datenbank erzwungen (Teilindex), nicht nur von der API. Wer nochmals anfordert, während einer läuft, bekommt den laufenden zurück («Ein Export ist schon unterwegs. …»).
- **Herunterladen über die API**, die auf einen kurzen signierten Link weiterleitet. Ein Link in der E-Mail führt nur zu `/konto/daten`, nie direkt zum Archiv: Wer die E-Mail weiterleitet, gibt die Daten nicht mit.
- **Der Export liest Rechte über `@aera/access`** und Beitragstitel nur, wo die Person den Beitrag noch sehen darf. Bei Abstimmungen, Beitrags-E-Mails und Stellen zu einem Beitrag, den sie nicht mehr sehen darf, steht im Archiv die ID ohne Titel.
- **Im Ende-zu-Ende-Test** gibt es eine kostenlose Stufe, und die Mitgliedschaft wird von Hand in die Datenbank geschrieben (Quelle `manual`), weil Kaufen erst mit Stripe kommt (Abschnitt 19). Das Audio ist eine echte WAV-Datei mit einer Minute Stille, hochgeladen und vom Worker geprüft und gemessen.

## Was nicht gebaut ist, und warum

- **Kontolöschung** (F-7, BAUPLAN-Test «Die Löschung lässt das Kontobuch unverändert»): wartet auf F-15. Das Kontobuch darf nicht geändert werden, und was «löschen» dann heisst, ist nicht entschieden.
- **Weg nach der Anmeldung in den Fan-Bereich** (F-50 Teil 1): Die Anmeldung führt weiter wie bisher. Gebraucht vor Abschnitt 19, wenn Fans kaufen.
- **Gekaufte Beiträge und Produkte in der Bibliothek:** Die Bibliothek zeigt sie schon an, sobald es solche Rechte gibt; entstehen werden sie erst mit Abschnitt 19.

## Was offen bleibt

- F-15 (Kontolöschung) und F-50 (Weg nach der Anmeldung, und Bestätigung des Vorschlags für Bibliothek, Fortsetzen und Export) sind offen.
- Die Abschnitte 16 (Video, F-22) und 17 (Domain, F-23) sind blockiert. Danach kommt Haltepunkt B vor Abschnitt 18 (Stripe).
