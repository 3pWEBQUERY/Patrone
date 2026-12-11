# Baubericht Abschnitt 4: Dateien, Uploads und signierte Links

**Datum:** 11.12.2026
**Stand:** gebaut und geprüft. Kein Haltepunkt; weiter mit Abschnitt 5.

## Kurz

- **Dateien laufen von Anfang bis Ende.** Der Browser lädt direkt in den Bucket hoch, über einen signierten Link, der 15 Minuten gilt. Erst nach der Prüfung im Worker ist eine Datei da.
- **Die Prüfung im Worker umfasst:**
  - Typ an den ersten Bytes der Datei, nicht am Namen
  - Grösse
  - Viren mit ClamAV (die EICAR-Testdatei wird erkannt, auch in einer ZIP-Datei)
  - bei Bildern: Standortdaten und alle übrigen Metadaten entfernt, Varianten und das Milchglas in drei Stärken erzeugt
- **Abruf:**
  - Profil- und Titelbild liefert die API öffentlich mit Cache-Header aus.
  - Alles andere gibt es nur nach der Zugriffsprüfung, als signierter Link für höchstens 5 Minuten.
- **Papierkorb:** Gelöschte Dateien bleiben 30 Tage und lassen sich wiederherstellen. Danach leert der Cron-Job `trash` Tabelle und Bucket. Der neue Cron-Job `uploads` räumt unfertige Uploads weg.
- **ClamAV läuft lokal ohne Netzwerkfreigabe.** Das Abbild bringt seine Definitionen mit. F-30 blockiert deshalb nichts mehr (Nachtrag in F-30).
- **Neue Frage F-36:** erlaubte Dateitypen und Grösse für Dateien zum Herunterladen. Gebaut ist der Vorschlag, einstellbar.
- **Kriterium 4, Teil Datei** («Datei ohne gültigen signierten Link nicht abrufbar»), ist durch automatische Tests belegt (siehe «Tests»).
- **Keine neue Ansicht.** Die Felder zum Hochladen kommen mit Onboarding und «Mein Bereich» (Abschnitte 5 und 6).

## Was gebaut ist

### Lokale Umgebung

- **ClamAV** in `docker-compose.yml` (`clamav/clamav:stable`):
  - Läuft mit den mitgelieferten Definitionen: ClamAV 1.5.5, Definitionen 28196 vom 29.11.2026.
  - Grenzen auf 600 MB, über `MEDIA_FILE_MAX_BYTES` hinaus. Was darüber liegt, meldet ClamAV als Fund, statt es ungeprüft durchzulassen.
- **Bucket:** `pnpm --filter @aera/storage bucket:setup` legt den Bucket an. Er ist privat; hochladen (PUT) darf nur der Web-Ursprung (CORS). Das CI ruft den Schritt vor den Tests auf.
- **Neue Variablen** in `.env.example`:
  - `MEDIA_IMAGE_MAX_BYTES` (15 MB, wie die Vorlage)
  - `MEDIA_FILE_MAX_BYTES` (500 MB, F-36)
  - `MEDIA_UPLOAD_LINK_TTL_SECONDS` (15 Minuten)
  - `MEDIA_UNFINISHED_RETENTION_HOURS` (24 Stunden)
  - `CLAMAV_HOST`, `CLAMAV_PORT`, `MEDIA_CONCURRENCY` (2), `S3_FORCE_PATH_STYLE`
  - `SIGNED_URL_TTL_SECONDS` hat eine Obergrenze von 300 Sekunden. Ein höherer Wert lässt die Dienste nicht starten.

### Pakete

- **`packages/storage`:** die einzige Stelle, die mit dem Bucket spricht.
  - **Schlüssel:** `uploads/…` für Ankommendes, `creators/<creator>/media/<datei>/<variante>` für Geprüftes, `trash/…` für den Papierkorb.
  - **Links signieren:** Upload-Links legen Typ und Grösse fest; ein anderer Typ oder eine andere Grösse weist der Bucket ab. Download-Links gelten höchstens 300 Sekunden, und die API gibt den Zeitpunkt des Signierens vor.
  - Ausserdem: lesen, schreiben, verschieben, löschen und alte Objekte auflisten.
  - `Content-Disposition` mit Dateinamen nach RFC 6266; Umlaute bleiben über `filename*` erhalten.
- **`packages/media`:** die Regeln, die API und Worker teilen.
  - Zwecke: `avatar`, `cover`, `image`, `file`
  - erlaubte Typen und Grössen
  - Varianten und welche davon öffentlich sind
  - die Aufträge für die Warteschlange
- **`packages/db`:** neue Tabelle `media` (Migration `20261211083822_dateien`).
  - **Status:** `awaiting_upload` → `processing` → `ready` oder `rejected`, jeweils mit Grund (`upload_missing`, `too_large`, `wrong_type`, `unreadable`, `infected`, `processing_failed`).
  - **Trigger `media_guard`:** Wer hochgeladen hat, wofür und was angekündigt war, ändert sich nie. Er lässt nur die erlaubten Statuswechsel zu, und `ready` und `rejected` sind endgültig.
  - **Prüfbedingungen:** Grösse positiv, Dateiname nicht leer und höchstens 255 Zeichen, Grund genau bei `rejected`, eine fertige Datei hat Typ und Varianten.
  - **Weiches Löschen:** `media` ist die erste Tabelle in `SOFT_DELETE_TABLES`. Im Creator-Kontext sieht jede Abfrage nur Zeilen mit `deleted_at` leer, ausser sie fragt ausdrücklich nach dem Papierkorb.
- **`packages/domain`:** Neu ist der Typ `ProtectedType`, also ein Ressourcentyp oder `media`. Eine Berechtigung öffnet eine Datei nie direkt, sondern nur über die Ressource, die sie zeigt. Ein Test hält das fest.

### Worker (`apps/worker`)

- **Ablauf je Datei:**
  1. Grösse im Bucket gegen die Ankündigung prüfen.
  2. Die Datei holen.
  3. Den Typ an den ersten Bytes prüfen.
  4. Mit ClamAV prüfen.
  5. Bei Bildern: nach EXIF drehen, alle Metadaten entfernen und die Varianten erzeugen.
  6. Das Ergebnis in die Tabelle schreiben und das Upload-Objekt entfernen.
- **Varianten:**

  | Zweck | Varianten |
  | --- | --- |
  | Profilbild | `original`, `s400` (Quadrat 400 px, wie die Vorlage) |
  | Titelbild | `original`, `w900`, `w1800` |
  | Bild | `original`, `w480`, `w960`, `w1600`, `blur-1`, `blur-2`, `blur-3` |
  | Datei | `original`, Byte für Byte |

  - Bilder: Das Original wird ohne Metadaten neu geschrieben, im eigenen Format (JPEG, PNG oder WebP). Die Varianten sind WebP.
  - Das Milchglas ist 32 px gross. Es wird auf dem Server erzeugt und lässt sich nicht zurückrechnen (PRD M-3).
  - Bilder über 100 Megapixel werden vor dem Entpacken abgelehnt, als Schutz gegen Bildbomben.
- **Fehler:**
  - Ist der Bucket oder ClamAV nicht erreichbar, versucht der Worker es erneut: 5 Versuche, exponentiell ab 10 Sekunden. Danach gilt die Datei als `processing_failed`.
  - Wird eine Datei während der Prüfung gelöscht, überspringt er sie, und nichts bleibt liegen.
- **Papierkorb:** Der Auftrag `relocate` verschiebt die Objekte beim Löschen in den Papierkorb-Pfad und beim Wiederherstellen zurück. Er lässt sich gefahrlos wiederholen.

### API (`apps/api`)

| Route | Zweck |
| --- | --- |
| `POST /v1/creators/:id/media` | Upload ankündigen; Antwort mit signiertem Upload-Link |
| `POST …/media/:mediaId/complete` | Upload melden; die Prüfung kommt in die Warteschlange |
| `GET …/media` | Bibliothek oder Papierkorb, seitenweise, nach Zweck filterbar |
| `GET …/media/:mediaId` | eine Datei, auch im Papierkorb |
| `DELETE …/media/:mediaId` | in den Papierkorb |
| `POST …/media/:mediaId/restore` | wiederherstellen, solange die Frist läuft |
| `GET …/media/:mediaId/files/:variant` | eine Variante abrufen |

- **Wer was darf:**
  - Ankündigen, Auflisten, Löschen und Wiederherstellen darf nur das Team des Creators. Alle anderen bekommen 404.
  - Abrufen darf, wen die Zugriffsprüfung lässt.
- **Zugriffsprüfung `canAccessMedia`** (in `apps/api/src/access/`):
  - Die öffentlichen Varianten von Profil- und Titelbild darf jede Person abrufen. Das Original nie.
  - Das Team des Creators darf alles.
  - Sonst entscheidet die Ressource, die die Datei zeigt (Beitrag, Produkt), über `canAccess` und `entitlements`. Diese Ressourcen melden sich ab Abschnitt 7 und 8 an. Bis dahin sieht geschützte Dateien nur das Team.
  - Ein Test mit absichtlich nachlässiger Ressource zeigt: Eine Datei öffnet sich nie über den Beitrag eines anderen Creators.
- **Neue Architekturregel:** Nur `apps/api/src/access/` entscheidet, wer für einen Creator handelt. Ein Test sucht im Code nach Zugriffen auf `creator_members` ausserhalb.
- **Antworten beim Abruf:**
  - Geschützte Dateien: 302 auf den signierten Link, mit `Cache-Control: private, no-store` und `Referrer-Policy: no-referrer`. Dateien zum Herunterladen kommen als Anhang mit ihrem Namen.
  - Öffentliche Bilder streamt die API selbst, mit `Cache-Control: public, max-age=86400`. Setzt die Antwort ein Cookie, wird daraus `private, no-store`.
  - Ohne Anmeldung kommt 401, ohne Berechtigung 403. Gibt es die Datei nicht, ist sie gesperrt oder noch nicht geprüft, kommt 404.

### Cron (`apps/cron`)

- **`trash`** (`emptyTrash`):
  1. Zuerst die Zeilen löschen, deren Frist abgelaufen ist.
  2. Danach die Objekte der Dateien entfernen, deren Zeile wirklich weg ist. Wird eine Datei während des Laufs wiederhergestellt, behält sie ihre Objekte.
  3. Verwaiste Objekte im Papierkorb-Pfad entfernen, etwa nach einem abgebrochenen Lauf.
- **`uploads`** (`clearUnfinishedUploads`):
  - Prüfungen, die nach 24 Stunden nicht fertig sind, gelten als fehlgeschlagen. Der Creator sieht den Grund.
  - Angekündigte, aber nie hochgeladene sowie abgewiesene Dateien werden nach der Frist gelöscht.
  - Der Upload-Pfad wird geleert.
- **Beide Jobs** schreiben jeden Zugriff ohne Creator-Bindung ins Audit-Protokoll und arbeiten in Stapeln von höchstens 1000 Objekten.

## Tests

| Bereich | Tests | Ergebnis |
| --- | --- | --- |
| API (`apps/api`) | 208, davon 22 Dateien, 16 Zugriffsprüfung, 7 Architektur, 54 Mandantenmatrix (mit 11 neuen Routen) | alle bestanden |
| Worker | 49, davon 25 Verarbeitung, 9 ClamAV, 9 Bilder | alle bestanden |
| Datenbank (`packages/db`) | 84 | alle bestanden |
| Speicher (`packages/storage`) | 29 | alle bestanden |
| Cron | 16, davon 7 Aufräumen der Dateien | alle bestanden |
| Regeln (`packages/media`) | 6 | alle bestanden |
| Konfiguration | 22 | alle bestanden |
| Übrige (domain, ui, i18n, email, web) | 78, 61, 11, 6, 13 | alle bestanden |
| **Summe** | **583** | **alle bestanden** |

- **Abdeckung** (Grenze 90 % in jedem Paket mit Abdeckungsprüfung):

  | Paket | Anweisungen | Zweige | Funktionen | Zeilen |
  | --- | --- | --- | --- | --- |
  | API | 99.4 % | 96.8 % | 99.4 % | 100 % |
  | Worker | 99.5 % | 97.4 % | 100 % | 99.5 % |
  | storage | 100 % | 97.6 % | 100 % | 100 % |
  | media | 100 % | 100 % | 100 % | 100 % |
  | Cron | 99.1 % | 96.2 % | 100 % | 100 % |
  | domain | 99.5 % | 98.0 % | 100 % | 99.4 % |
  | db | 98.2 % | 94.0 % | 98.9 % | 98.0 % |

- **Die Tests aus dem Bauplan:**
  - **Abgelaufener Link:** Ein Upload-Link mit 1 Sekunde Gültigkeit wird nach 2 Sekunden abgewiesen (403). Ein Download-Link, der vor 6 Minuten signiert wurde, ebenfalls (403).
  - **Veränderter Link:** Anderer Pfad, gefälschte Signatur und verlängerte Gültigkeit bringen jeweils 403.
  - **Fehlender Link:** Der Bucket weist eine Adresse ohne Signatur ab (403). Ohne Anmeldung gibt die API 401, ohne Berechtigung 403.
  - **Direkter Bucket-Zugriff ohne Signatur:** abgewiesen (403).
  - **EICAR:**
    - Roh und in einer ZIP-Datei erkannt (`Eicar-Test-Signature`). Die Datei wird abgelehnt, der Fund protokolliert.
    - An eine PDF angehängt erkennt ClamAV EICAR nicht. Das liegt an der Testsignatur, die nur am Anfang einer Datei gilt.
  - **Standortdaten:**
    - Ein Handyfoto mit GPS, Kamera und Urheber kommt ohne all das heraus. Geprüft wird mit exifr am Original, mit einer Suche in den Bytes und mit den Metadaten aller Varianten.
    - Die Ausrichtung bleibt richtig: Ein Foto mit EXIF-Ausrichtung 6 wird gedreht.
- **Weitere Fälle:**
  - Upload-Links: falscher Typ oder falsche Grösse weist der Bucket ab.
  - Abgelehnt werden: zu gross, falscher Typ (Text, GIF als Profilbild, PDF als Titelbild, Shell-Skript als Datei), unlesbar, zu viele Pixel. Ein nie hochgeladener Upload gilt als `upload_missing`.
  - Abläufe: Wiederholung bei Ausfall von Bucket oder ClamAV; ein Auftrag wird für dieselbe Datei nicht doppelt eingereiht; ein Wiederherstellen nach Ablauf der Frist gibt 404.
  - Cron: Ein Wiederherstellen mitten im Leeren behält die Objekte. Verwaiste Objekte werden entfernt, fremde Objekte unter `trash/` bleiben.
  - Mandantenmatrix: Creator B und ein Fan ohne Zugriffsrecht probieren jede neue Route gegen die Dateien von Creator A. Keine Antwort verrät eine Datei, und danach liegt alles unverändert an seinem Ort.
- **Prüfung von Hand mit den gebauten Diensten** (API, Worker, Bucket, ClamAV, Browser-Ursprung `http://aera.localhost:3000`):
  - Ein Foto mit GPS (Zürich) hochgeladen: Das CORS erlaubte den Upload (200), die Prüfung lief, sieben Varianten entstanden.
  - Der Abruf antwortete mit 302 auf einen Link, der 300 Sekunden gilt. Das gespeicherte Original hat keine GPS- und keine anderen EXIF-Daten mehr.
  - Bucket ohne Signatur: 403. Abruf ohne Anmeldung: 401.
  - Eine ZIP-Datei mit EICAR wurde abgelehnt (`infected`); der Worker hat den Fund protokolliert.
  - Profilbild: Das Quadrat 400 px kam öffentlich als `image/webp` mit `public, max-age=86400`.
  - Nach dem Löschen gab der alte Link 404, nach dem Wiederherstellen wieder 200.
  - Die API hat in diesem Lauf keinen Fehler protokolliert.
- **Build:** `pnpm build` war erfolgreich. Die gebauten Cron-Jobs `trash`, `uploads` und `sign-in-records` liefen mit Exit-Code 0, und der gebaute Worker startete und hielt sauber an. Das CI ruft `uploads` jetzt ebenfalls auf.
- **Weitere Prüfungen:** Formatierung, Lint und Typen sind sauber. Die Ende-zu-Ende-Tests im Browser habe ich lokal nicht erneut laufen lassen, weil sich am Web nichts geändert hat. Das CI führt sie aus.
- **CI:** Der Lauf zum Commit dieses Abschnitts hat alle Schritte bestanden: Formatierung, Lint, Typen, alle Tests mit Abdeckung, Build, die gebauten Dienste und Cron-Jobs sowie die Ende-zu-Ende-Tests in Chromium, Firefox und WebKit.

## Ansichten im Browser (390 und 1440 px)

Keine. Dieser Abschnitt hat keine Ansicht.

Zum Milchglas habe ich ein Vergleichsbild erzeugt: `docs/berichte/bilder/04-dateien/milchglas-staerken.jpg`. Es zeigt ein Bild in `w960` und daneben die drei Stärken, für den Vergleich auf 360 px vergrössert.
- Stärke 1 lässt Formen ahnen.
- Stärke 3 zeigt nur noch Farbflächen.

Welche Stärke wo gilt, legt der Creator in Abschnitt 9 fest (M-7).

## Entscheidungen in diesem Abschnitt

Keine davon greift einer offenen Frage vor; jede lässt sich ändern.

- **Milchglas nur über den geschützten Weg.** Wer die Kleinfassung eines gesperrten Beitrags sehen darf, entscheidet nach PRD M-3 und M-8 der Beitrag. Bis Abschnitt 9 bekommt sie deshalb nur das Team.
- **Öffentliche Bilder einen Tag im Cache.** Ein gelöschtes Profil- oder Titelbild kann bis zu einem Tag in fremden Caches bleiben. Vor der API steht später Cloudflare (PRD Abschnitt 10). Dass die API ein gelöschtes Bild dort aus dem Cache entfernt, habe ich in Abschnitt 29 des Bauplans eingetragen.
- **Profilbild und Titelbild ohne Original.** Öffentlich sind nur die verkleinerten Varianten. So kommt niemand an den vollen Upload.
- **Alle Metadaten weg, nicht nur der Standort.** Kamera, Seriennummer, Urheber und Zeitpunkt verraten auch etwas. Die PRD verlangt nur den Standort.
- **«Upload melden» lässt sich wiederholen.** Läuft eine Prüfung schon, reiht ein erneutes Melden sie wieder ein. Die Warteschlange führt sie trotzdem nur einmal aus.
- **Steckengebliebene Prüfungen** gelten nach 24 Stunden als fehlgeschlagen, damit der Creator nicht ewig «wird geprüft» sieht.

## Unterwegs gefunden und behoben

1. **Gebauter Worker startete nicht.** tsup hatte Prisma und das AWS-SDK in die Datei gepackt. Sie stehen jetzt als eigene Abhängigkeiten in `apps/worker`, `apps/api` und `apps/cron` und bleiben ausserhalb.
2. **Bucket ohne Ursprung.** `prepareBucket` mit leerer Liste der Ursprünge liess den Speicher mit einer unklaren Meldung scheitern. Jetzt bricht es mit einer klaren Meldung ab, und ein Test hält das fest.
3. **Bauplan:** In der Übersicht stand Abschnitt 3 noch auf «offen». Das ist korrigiert.

## Offen

- **F-30:** Lokal veralten die Definitionen bis zum nächsten Abbild. In der Produktion aktualisiert ClamAV sie laufend; das richte ich in Abschnitt 29 ein.
- **F-36 Dateitypen und Grösse:** gebaut mit dem Vorschlag (PDF, ZIP, EPUB, Audio, Bilder; 500 MB). Gebraucht vor Abschnitt 7.
- **Ressourcen, die Dateien zeigen:** Beiträge und Produkte melden sich mit Abschnitt 7 und 8 bei der Zugriffsprüfung an. Bis dahin sehen geschützte Dateien nur das Team.
- **Milchglas ausliefern** an Personen ohne Zugriff: Abschnitt 9.
- **Videos:** gehören zum Video-Dienst (Abschnitt 16, F-22) und sind als Upload nicht zugelassen.
- **Felder zum Hochladen** im Web: mit Onboarding und «Mein Bereich» (Abschnitte 5 und 6).
