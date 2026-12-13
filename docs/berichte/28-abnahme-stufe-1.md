# Baubericht Abschnitt 28: Abnahme Stufe 1

**Datum:** 13.12.2026
**Stand:** Abschnitt fertig gebaut und geprüft, **Stufe 1 nicht abgenommen**. Von den 16 Abnahmekriterien sind 14 mit automatischen Tests belegt, aber nur gegen den lokalen Stripe-Ersatz: Die **Prüfung im Stripe-Testmodus ist nicht gelaufen** (F-26). Zwei Kriterien sind nicht gebaut, weil ihr Abschnitt blockiert ist: 11 Patreon-Import (F-25) und 12 eigene Domain (F-23). Was für die Gesamtabnahme fehlt, steht unten unter «Was für die Abnahme fehlt». CI: siehe unten.

Danach kommt **HALT C**: Vor Abschnitt 29 (Railway) wird angehalten.

| Teil | Commit | Inhalt |
| --- | --- | --- |
| Plan | `9d293c4` | Plan im BAUPLAN, Schwellen der Alarme in F-21 |
| 1 | `fc5c3bf` | Überwachung: Alarme bei Webhook-Rückstau und Zahlungsfehlerquote |
| 2 | `3ed217a` | Kriterien 15 und 16: Architekturtest der Web-App, Liste aller Seiten, Browser-Tests zur Barrierefreiheit, Sprunglink, Fehlerseiten |
| CI | `47c3d5e` | Ergebnis der CI für Teile 1 und 2 (grün) |
| 3 | `0942152` | Kriterium 1 als ein gemessener Ende-zu-Ende-Lauf |
| CI | `2c5c7ea`, `780f7a8` | Ergebnis der CI für Teil 3 (rot, behoben in Teil 4) |
| 4 | `f25706e` | Qualität gemessen: API p95 mit 10'000 Mitgliedern, LCP, Zugriff nach Kauf, Edge, Abdeckung |
| 5 | `04c0677` | Probe-Wiederherstellung, Korrektur-Migration, Audit-Protokoll bei Kriterium 13, Schlussbericht |
| Korrektur | `033c8fe` | zwei Browser-Tests aus der CI für Teil 4 (siehe «CI») |
| CI | `3f1988c` | Ergebnis der CI für Teil 4 (rot, behoben in `033c8fe`) |
| CI | `61a222b` | Ergebnis der CI für Teil 5 und `033c8fe` (grün); Migration auf der Vorschau eingespielt |
| Korrektur | `c3faf3a` | Abschnitte in «Mein Bereich»: Anzeige bei schnellen Klicks, wackeliger WebKit-Test (siehe «Fehler») |
| CI | `6ce132e` | Ergebnis der CI für `c3faf3a` (grün; Kriterium 5 in WebKit erst in der Wiederholung) |
| Korrektur | `21072a9` | Mitgliedschaft blieb nach bezahlter Rettung «Zahlung offen» (Kriterium 5, siehe «Fehler») |
| CI | `f7e5886` | Ergebnis der CI für `21072a9` (rot: Zeitgrenze eines i18n-Tests, E2E nicht gelaufen) |
| Korrektur | `21514f8` | i18n-Test für die Kataloge schneller, mit eigener Zeitgrenze (siehe «CI») |
| CI | dieser Commit | Ergebnis der CI für `21514f8` (grün, kein Test wackelig); Vorschau auf `21514f8` |

Die Einzelheiten der Teile 1 bis 4 stehen im BAUPLAN unter Abschnitt 28. Dieser Bericht fasst die Abnahme zusammen und beschreibt Teil 5 genauer.

## Kurz

- **Kriterien:** 14 von 16 sind mit Tests belegt, je gegen den Stripe-Ersatz. 11 und 12 sind nicht gebaut.
- **Qualität:** API p95 75,6 ms mit 10'000 Mitgliedern (Ziel 300 ms). Zugriff nach Kauf höchstens 2,2 s (Ziel 5 s). Abdeckung aller Pakete mit Zahlungs- und Zugriffslogik über 90 %. LCP der Creator-Seite im Median 2,42 s (Ziel 2,5 s), aber **3 von 8 simulierten Läufen darüber**. Echtes Safari, Screenreader und die Verfügbarkeit von 99,9 % sind nicht geprüft.
- **Überwachung:** Alarme bei Webhook-Rückstau und steigender Zahlungsfehlerquote sind gebaut, mit E-Mail an einstellbare Empfänger. Die Fehlererfassung bei einem Dienst wie Sentry ist nicht gebaut (F-21).
- **Wiederherstellung:** Die erste Probe-Wiederherstellung **schlug fehl**. Eine Sicherung mit mindestens einer Nachricht im Postfach liess sich mit `pg_restore` nicht wiederherstellen. Behoben mit der Migration `20261213180000_wiederherstellung`; seither gelingt die Probe gegen die Entwicklungs- und die Lastdatenbank. Ein neuer Datenbanktest verhindert, dass der Fehler wiederkommt.
- **Nach dem Schlussbericht gefunden:** drei Fehler im Produkt, alle behoben. «Mein Bereich» zeigte bei zwei schnellen Klicks kurz einen ausgeblendeten Abschnitt wieder. Eine Mitgliedschaft blieb nach bezahlter Rettung «Zahlung offen», wenn zwei Aufträge zur selben Mitgliedschaft gleichzeitig liefen (Kriterium 5). Auf der Vorschau zeigte sich der dritte: Ein Admin ohne zweiten Faktor landete nach dem Anmeldelink auf einer Fehlerseite statt beim Einrichten des Faktors. Alle drei Korrekturen sind in der CI grün. Einzelheiten unter «Fehler».

## Abnahmekriterien (PRD Abschnitt 13)

Für alle Kriterien mit Zahlung gilt: Die Tests laufen gegen den lokalen Stripe-Ersatz und gegen einen nachgebauten Stripe-Server, nicht gegen Stripe. Im Stripe-Testmodus ist nichts gelaufen, weil es keinen Testschlüssel gibt und das Netz `api.stripe.com` nicht durchlässt (F-26). Die Tests mit Test Clocks (2, 3, 5, 6) und die echten Webhooks folgen mit F-26.

| Nr. | Kriterium | Stand | Beleg |
| --- | --- | --- | --- |
| 1 | Seite mit Stufe und Beitrag in unter 15 Minuten, inkl. Stripe-Anmeldung im Testmodus | belegt gegen den Ersatz; Testmodus offen (F-26) | `e2e/abnahme/kriterium-1.spec.ts:104`. Lokal 12,9 s bei 1440 px (9 Eingaben, 22 Klicks) und 13,4 s bei 390 px (9 Eingaben, 25 Klicks). Wie lange ein Mensch braucht, misst der Test nicht. Die Angaben, die Stripe beim echten Onboarding verlangt (Person, Ausweis, Bankkonto), bestätigt der Ersatz mit einem Klick. |
| 2 | Mitgliedschaft mit Karte und TWINT; Zugriff innert 5 s | belegt gegen den Ersatz; Testmodus offen | `e2e/mitgliedschaften.spec.ts:80` und `:190`, `e2e/kauf.spec.ts:78` und `:178`, je mit Abbruch über 5 s. Höchster Wert 2221 ms (CI-Lauf 49115584251, Firefox 390 px, Beitritt mit TWINT). |
| 3 | Zweites TWINT-Abo nutzt die bestehende Ermächtigung | belegt gegen den Ersatz; Testmodus offen | `e2e/mitgliedschaften.spec.ts:190`, `apps/api/test/memberships.test.ts:430`, `packages/payments/test/testing-memberships.test.ts:91` |
| 4 | Beitrag mit Einzelpreis gesperrt; Datei nur mit gültigem signiertem Link | belegt (in der CI mit S3) | `apps/api/test/media.test.ts:615`, `apps/api/test/posts.test.ts:1725`, `packages/storage/test/storage.test.ts:150`. Lokal ohne S3 bricht `media.test.ts` ab. |
| 5 | Zahlungsrettung; Abo läuft ohne Unterbruch weiter | belegt gegen den Ersatz; Testmodus offen | `e2e/zahlungsrettung.spec.ts:113`, `apps/worker/test/memberships.test.ts:1208`, `apps/api/test/recoveries.test.ts:387`. Die Wiederholversuche macht Stripe; gegen Stripe ist das nicht geprüft. |
| 6 | Pause für einen Monat, danach automatisch aktiv | belegt gegen den Ersatz; Testmodus offen | `e2e/mitgliedschaften.spec.ts:284`, `packages/payments/test/testing-memberships.test.ts:114`, `apps/worker/test/memberships.test.ts:961` |
| 7 | Bezahlte Nachricht ohne Antwort wird vollständig erstattet | belegt gegen den Ersatz; Testmodus offen | `e2e/postfach.spec.ts:88`, `apps/worker/test/inbox.test.ts:320` |
| 8 | Brutto, Gebühren, Netto je Zahlung; Kontobuch je Zahlung null | Anzeige belegt gegen den Ersatz (die Zahlungsgebühr kommt im Test von ihm); die Regel «je Zahlung null» gilt in der Datenbank | `e2e/einnahmen.spec.ts:101`; die Datenbank weist eine unausgeglichene Buchung beim Commit ab (`packages/db/test/rules.test.ts:120`); Eigenschaftstests `packages/db/test/ledger.test.ts:167` und `packages/domain/src/payments/postings.test.ts:187`. |
| 9 | Erstattung entzieht Zugriff und bucht den Creator-Anteil zurück | belegt gegen den Ersatz; Testmodus offen | `e2e/erstattungen.spec.ts:102`, `apps/worker/test/reversals.test.ts:487`, `apps/api/test/refunds.test.ts:786` |
| 10 | Doppelter Webhook bucht nicht doppelt | belegt mit selbst signierten Ereignissen | `packages/db/test/ledger.test.ts:53` und `:61` (auch parallel), `packages/db/test/payments.test.ts:119`, `apps/worker/test/checkout.test.ts:485`, `apps/worker/test/payments.test.ts:323`. Echte Zustellungen von Stripe folgen mit F-26. |
| 11 | Patreon-Import mit Stufen, Mitgliedern und Einladung | **nicht gebaut** | Abschnitt 26 ist blockiert: kein Patreon-API-Client und kein Testkonto (F-25). |
| 12 | Eigene Domain innert 10 Minuten mit Zertifikat | **nicht gebaut** | Abschnitt 17 ist blockiert: keine Domain und kein Cloudflare-Zugang (F-23). Dazu gehört Abschnitt 29. |
| 13 | Gemeldeter Inhalt in der Warteschlange; Sperre wirkt sofort und steht im Audit-Protokoll | belegt | `e2e/moderation.spec.ts:18`, `apps/api/test/admin.test.ts:551`, `packages/db/test/moderation.test.ts:292`. **Neu in Teil 5:** Der API-Test prüft nach der Sperre auch den Eintrag im Audit-Protokoll (wer, was, Seite, Begründung) und dass das Protokoll im Admin-Bereich ihn zeigt. |
| 14 | Export von Mitgliedern, Inhalten und Umsätzen, vollständig | belegt | `e2e/einnahmen.spec.ts` ab Zeile 277 lädt alle drei Exporte im Browser und vergleicht sie mit Kontobuch und Datenbank; dazu `e2e/studio.spec.ts:183`, `apps/api/test/income.test.ts:698`, `apps/api/test/studio.test.ts:779`. |
| 15 | Kein Creator sieht Daten eines anderen; Tests für jede API-Route | belegt (in der CI mit S3) | `apps/api/test/tenancy/tenancy.test.ts:67`: 306 Routen, je von drei Aussenstehenden geprüft (CI-Lauf 49112445704, 317 Tests der Matrix grün). Architekturtest `apps/api/test/architecture.test.ts:193`: Die Web-App liest keine Daten ausser über die API. Lokal ohne S3 sind zwei Proben der Medien-Datei-Route rot (Antwort 500 statt einer Ablehnung, weil S3 fehlt). |
| 16 | Alle Seiten bestehen die automatische Prüfung der Barrierefreiheit ohne kritischen Befund | belegt, mit zwei Lücken | `e2e/abnahme/seiten.ts` nennt 87 Zustände der 25 Seiten und der 404-Seite, je mit dem Browser-Test, der sie mit axe prüft; `apps/web/src/abnahme.test.ts:68` bricht ab, wenn eine Seite fehlt. Die Prüfung scheitert schon an Befunden der Stufe «serious», nicht erst an «critical». Lücken: Die Fehlerseite prüft nur ein Unit-Test (F-76); mit einem Screenreader ist nichts geprüft. |

## Qualität (PRD Abschnitt 12)

Gemessen lokal auf einem Rechner mit 4 Kernen (Intel Xeon, 2,3 GHz) und 15 GB Speicher, ohne Docker, also ohne S3 und ClamAV. Nichts davon ist auf Railway gemessen.

| Merkmal | Anforderung | Ergebnis | Erfüllt? |
| --- | --- | --- | --- |
| Ladezeit Creator-Seite | LCP unter 2,5 s auf dem Handy | Lighthouse 12.8.2, Handy-Profil, Produktions-Build, 8 simulierte Läufe: Median 2,42 s, 5 Läufe darunter, 3 darüber (bis 3,03 s); devtools 1,7 s. Ohne S3 ohne Titelbild. | im Median ja, nicht in jedem Lauf |
| Antwortzeit API | 95 % der Lesezugriffe unter 300 ms | 66 Anfragen/s über 12 Lesewege mit 10'000 Mitgliedern: p95 75,6 ms, p99 115 ms, keine Fehler, jeder Weg unter 300 ms (höchster: Studio-Start 148 ms). Bei 1,5-facher Rate 274 ms über alles, drei Wege über 300 ms. | ja, auf diesem Rechner |
| Verfügbarkeit | 99,9 % im Monat | lässt sich erst im Betrieb messen; Alarme gebaut (siehe unten) | nicht messbar |
| Zugriff nach Kauf | aktiv innert 5 s | höchstens 2221 ms über Karte und TWINT, Kauf und Beitritt, drei Browser und zwei Breiten (CI-Lauf 49115584251) | ja, gegen den Ersatz |
| Barrierefreiheit | WCAG 2.2 AA | axe über alle Seiten und Zustände, Tastaturtests für Anmelden, Sprunglink und Dialog; kein Screenreader | teilweise |
| Browser | die zwei neuesten Versionen von Safari, Chrome, Firefox, Edge | CI: Chromium, Firefox, WebKit (Playwright 1.63.0). Edge 159 einmal lokal mit der ganzen Suite: 27 von 216 rot, 26 davon wegen S3, 1 an der Zeitgrenze und behoben. Nicht geprüft: echtes Safari, Edge in der CI, je die zweitneueste Version. | teilweise |
| Last | 10'000 Mitglieder je Creator; 1'000 Zuschauer je Live-Event | 10'000 Mitglieder: siehe Antwortzeit. Live gehört zu Stufe 3. | 10'000 Mitglieder ja |
| Tests | Zahlungs- und Zugriffslogik zu mindestens 90 % abgedeckt; Checkout, Kündigung und Zahlungsrettung Ende-zu-Ende im Stripe-Testmodus | Abdeckung (Anweisungen, CI-Lauf 49115584251): api 98,10, db 97,73, access 99,13, domain 99,56, payments 98,89, worker 96,65, cron 98,62, email 99,48, storage 100, media 100 %. Zweige überall über 91 %. Ende-zu-Ende nur gegen den Ersatz. | Abdeckung ja; Testmodus nein (F-26) |
| Überwachung | Fehlererfassung, strukturierte Logs, Alarm bei Webhook-Rückstau und steigender Zahlungsfehlerquote | Logs (pino, JSON) und beide Alarme gebaut; Fehlererfassung nicht | teilweise (F-21) |

## Überwachung (Teil 1)

- **Alarme:** Der Cron-Job `alerts` prüft alle 5 Minuten zwei Regeln aus `domain`:
  - Webhook-Rückstau: Das älteste nicht verarbeitete Stripe-Ereignis wartet länger als 15 Minuten.
  - Zahlungsfehlerquote: In den letzten 60 Minuten mindestens 20 Versuche, eine Quote von mindestens 10 % und mindestens das Doppelte der 7 Tage davor.
  - Alle Werte sind Konfiguration, mit den Startwerten aus F-21.
- **Tabelle `platform_alerts`:** Je Art höchstens ein offener Alarm. Er wird genau einmal geschlossen und nie gelöscht.
- **Meldung:** `alert.opened` und `alert.resolved` im Log, dazu eine E-Mail je Adresse in `ALERT_EMAILS`, direkt über den E-Mail-Dienst und ohne Warteschlange. Ohne Adresse stehen die Alarme nur im Log. Auf Railway ist nichts davon gesetzt.
- **Nicht gebaut:** die Fehlererfassung bei einem Dienst wie Sentry und Push. Beides braucht ein Konto und einen Entscheid (F-21). Den Zeitplan alle 5 Minuten bekommt der Cron-Dienst auf Railway in Abschnitt 29.

## Probe-Wiederherstellung (Teil 5)

Die PRD verlangt eine Probe-Wiederherstellung je Quartal. Das Werkzeug dafür ist `tools/restore-drill.sh`.

### Was das Skript prüft

```
DATABASE_URL=postgresql://… tools/restore-drill.sh
```

1. Es öffnet auf der Quelle eine Lesetransaktion und exportiert deren Snapshot. `pg_dump` sichert genau diesen Snapshot, und alle Vergleichswerte der Quelle werden im selben Snapshot gelesen. So geht die Probe auch, während die Quelle benutzt wird.
2. Es legt neben der Quelle eine neue Datenbank mit derselben Kodierung und Locale an. Dort spielt es die Sicherung mit `pg_restore` in einer einzigen Transaktion ein und bricht beim ersten Fehler ab.
3. Es vergleicht:
   - jede Tabelle (Zahl der Zeilen und Prüfsumme über alle Zeilen);
   - Trigger, Constraints, Indizes und Funktionen;
   - die Migrationen: in Quelle und Kopie gleich, alle fertig, und dieselben wie im Repository;
   - das Kontobuch: Jede Buchung hat mindestens zwei Einträge und ergibt je Währung null;
   - die Schutzregel: Die Kopie weist `TRUNCATE` und `UPDATE` auf `ledger_entries` weiter mit AE001 ab. Geändert wird dabei nichts.
4. Es löscht die Kopie und die Sicherung, auch wenn eine Prüfung scheitert.

Ausgegeben werden nur Namen und Zahlen: keine Verbindungsangaben und keine Zeile mit Daten.

### Ergebnis

| Quelle | Sicherung | Wiederherstellung | Tabellen und Zeilen | Schema | Migrationen | Kontobuch | Dauer gesamt |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `aera_dev` (Entwicklung) | 1,9 MB in 0,2 s | 0,5 s | 89 Tabellen, 25'307 Zeilen, alle gleich | 1098 Objekte gleich | 32, neueste `20261213180000_wiederherstellung`, wie im Repository | 652 Buchungen, 2436 Einträge, alle null | 1,3 s |
| `aera_load` (10'000 Mitglieder) | 3,9 MB in 0,6 s | 0,9 s | 88 Tabellen, 90'520 Zeilen, alle gleich | 1096 Objekte gleich | keine Tabelle `_prisma_migrations` (vom Last-Seed angelegt) | 10'000 Buchungen, 40'000 Einträge, alle null | 2,5 s |

Beide mit Postgres 16.15 auf dem Rechner oben, je «Restore drill passed», danach keine Kopie übrig.

**Was die Probe nicht zeigt:** Sie lief lokal, nicht gegen eine Sicherung von Railway. Die tägliche Sicherung und die Wiederherstellung auf einen Zeitpunkt richtet Abschnitt 29 ein. Ob eine Sicherung ausserhalb von Railway liegt (PRD Abschnitt 14), entscheidet sich dort.

## Fehler, die beim Prüfen gefunden wurden

### Eine Sicherung mit Nachrichten liess sich nicht wiederherstellen (Teil 5, behoben)

- **Befund:** Die erste Probe gegen `aera_dev` brach in `pg_restore` ab, beim Laden der Tabelle `messages`.
  - Der Constraint `messages_body` ruft `aera_message_text` auf. Diese Funktion rief `aera_clean_text` ohne Schema auf, und ihr Körper war ein String, den Postgres erst beim Aufruf liest.
  - `pg_restore` setzt `search_path` leer, damit eine Sicherung keinen fremden Code findet. Beim Laden der ersten Nachricht prüfte Postgres den Constraint und fand `aera_clean_text` nicht.
  - Weil die Wiederherstellung in einer Transaktion läuft, war danach nichts wiederhergestellt.
- **Folge im Betrieb:** Sobald es auch nur eine Nachricht im Postfach gibt, wäre jede Sicherung so nicht wiederherstellbar gewesen. Ohne Nachrichten fällt es nicht auf, weil der Constraint nie geprüft wird.
- **Behoben:** Die Migration `20261213180000_wiederherstellung` schreibt die drei Funktionen, die Constraints erreichen (`aera_valid_lines`, `aera_clean_text`, `aera_message_text`), mit einem SQL-Standard-Körper (`RETURN …`).
  - Postgres bindet einen solchen Körper beim Anlegen und vermerkt die Abhängigkeiten. `pg_dump` schreibt die Namen danach mit Schema.
  - Der Wortlaut der Regeln ist unverändert. `aera_valid_lines` rief keine eigene Funktion auf; sie ist mitgeändert, damit die Regel des neuen Tests ohne Ausnahme gilt.
- **Neuer Test** `packages/db/test/restore.test.ts` (3 Tests):
  - Jede Funktion, die ein Constraint, ein Standardwert, ein Index oder ein Typ erreicht, auch über andere Funktionen, ist gebunden (Körper `RETURN` oder `BEGIN ATOMIC`) oder setzt ihren `search_path` fest.
  - Der Test erkennt eine ungebundene Funktion, auch eine, die nur über eine andere erreicht wird.
  - Die drei Funktionen liefern mit leerem `search_path` die erwarteten Ergebnisse.
  - **Gegenprobe:** Ohne die Migration sind alle 3 Tests rot.
- **Auf Railway:** Die API der Vorschau spielt vor jedem Start `migrate deploy` ein (Bericht `vorschau-railway.md`). Railway hat `3f1988c` ausgeliefert, und die API hat beim Start die Migration eingespielt («All migrations have been successfully applied», Log des Diensts `api`, 13.12.2026 15:36 UTC). Eine Probe-Wiederherstellung auf Railway ist das nicht; die kommt mit den Sicherungen in Abschnitt 29.

### Der Schemavergleich meldete Unterschiede, die keine sind (Teil 5, im Skript behoben)

- Nach der Korrektur meldete die Probe drei Objekte als verschieden:
  - `ledger_transactions_key_format` und `member_notes_text_valid` (Constraints);
  - `aera_clean_text` (Funktion).
- Alle drei enthalten in der Migration ein `BETWEEN`. Postgres speichert es als verschachteltes AND und schreibt es mit einem Klammerpaar mehr heraus. `pg_restore` liest diesen Text neu und macht die Verschachtelung flach. Die Regel ist dieselbe, der Text nicht. Geprüft an einer Hilfskopie, die danach gelöscht wurde.
- **Im Skript:** Die Definitionen werden ohne Klammern verglichen. Objekte, deren Text nur in den Klammern abweicht, nennt die Probe mit Namen, statt sie zu verschweigen. Ein Vergleich ohne Klammern sähe auch ein verschobenes AND gegen OR nicht; deshalb stehen die Namen in der Ausgabe.

### Eine ältere Antwort holte einen Abschnitt zurück (nach Teil 5, behoben)

- **Anlass:** In WebKit war `mein-bereich.spec.ts:95` in zwei Läufen hintereinander erst in der Wiederholung grün. Beide Male fehlte nach dem Neuladen «Trinkgeld».
- **Ursache im Test:** «Mein Bereich» schickt Änderungen der Reihe nach an den Server. «Trinkgeld» hinzufügen geht erst hinaus, wenn «Mitgliedschaft ausblenden» beantwortet ist. Der Test lud direkt danach neu und konnte so das letzte Speichern abbrechen. Er wartet jetzt auf diese Antwort.
- **Dabei gefunden, im Produkt:** Jede Antwort setzte die Reihenfolge auf dem Bildschirm, auch wenn schon eine neuere Änderung unterwegs war. Bei zwei schnellen Klicks kam ein eben ausgeblendeter Abschnitt zurück, bis die zweite Antwort da war. Gespeichert wurde richtig, nur die Anzeige sprang.
- **Behoben** in `apps/web/src/components/page/MyArea.tsx`: Solange Änderungen unterwegs sind, zeigt der Bildschirm die neueste. Nach der letzten Antwort zeigt er den Stand des Servers, nach einem Fehler den letzten bestätigten.
- **Neuer Test** «keeps the newest order on screen while saves are on their way»: Er hält beide Anfragen an, lässt die erste durch und prüft, dass die neuere Reihenfolge stehen bleibt. Ohne die Korrektur ist er rot.

### Eine Mitgliedschaft blieb nach bezahlter Rettung «Zahlung offen» (nach Teil 5, behoben)

- **Anlass:** Kriterium 5 war in der CI für `c3faf3a` bei webkit-1440 erst in der Wiederholung grün. Die Rettung war «recovered», die Mitgliedschaft nach 15 Sekunden aber nicht wieder «aktiv».
- **Ursache im Worker:** `settle()` rechnet den Stand der Mitgliedschaft aus einer Subscription, die vorher gelesen wurde, liest die offene Rechnung aber frisch. Der Worker arbeitet bis zu vier Aufträge gleichzeitig ab (`PAYMENTS_CONCURRENCY`), auch zwei zur selben Mitgliedschaft. Beim Wechsel der Karte über den Link hält der Auftrag des Checkouts die Antwort von `setPaymentMethod`: noch «past_due». Bezahlt die Seite inzwischen, bucht der Auftrag dieser Zahlung zuerst und setzt «aktiv». Der Auftrag des Checkouts findet die Rechnung dann bezahlt und schon gebucht und speichert danach seinen älteren Stand «past_due». Kein weiteres Ereignis korrigiert das. Dasselbe kann jeder Auftrag, der vor einer Änderung beim Anbieter gelesen hat und danach speichert.
- **Folge ohne Korrektur:** Bezahlt und gerettet, aber im Studio und im Fan-Bereich «Zahlung offen», bis zum nächsten Ereignis der Subscription.
- **Behoben** in `apps/worker/src/memberships.ts`: Nach dem Speichern liest `settle()` die Subscription noch einmal. Sagt der Anbieter jetzt etwas anderes als das, woraus der Stand berechnet wurde, wird mit dem neuen Stand noch einmal abgerechnet. So folgt auf das letzte Speichern immer ein Lesen, das dazu passt. Ändert sich die Subscription auch nach drei Runden noch (`SETTLE_ROUNDS`), schlägt der Auftrag fehl, und BullMQ oder der Sweep versucht es später wieder. Eine Runde mehr nimmt den Fehlschlag aus der ersten Runde nicht noch einmal auf. Der Preis: ein Lesen beim Anbieter mehr je abgerechnete Mitgliedschaft.
- **Nicht abgedeckt:** Nach einer Aktion eines Mitglieds (Pausieren, Kündigen, Wechseln) übernimmt die API den Stand aus der Antwort des Anbieters ohne zweites Lesen. Das Ereignis, das der Anbieter zu dieser Aktion schickt, rechnet der Worker danach mit der Nachprüfung ab.
- **Neue Tests** in `apps/worker/test/memberships.test.ts`:
  - «keeps the newer state when a job that read the subscription earlier stores last» stellt den Ablauf aus der CI nach. Ohne die Korrektur ist er rot (Rettung «recovered», Mitgliedschaft «past_due»).
  - «settles again when the subscription it was given is older than the provider’s»: Ein Ereignis mit einer Subscription von vor der Verlängerung. Die zweite Runde bucht die Verlängerung.
  - «fails the job, for BullMQ to try again, while the subscription keeps changing»: Nach drei Runden schlägt der Auftrag fehl, der nächste Versuch gelingt.

### Admins ohne zweiten Faktor kamen nach der Anmeldung nicht weiter (auf der Vorschau gefunden, behoben)

- **Anlass:** Auf der Vorschau meldete sich das erste Admin-Konto mit dem Link aus der E-Mail an. Statt einer Seite kam die Fehlerseite. In den Protokollen der API: Die Anmeldung gelang (`POST /v1/auth/link/verify` 200), danach antwortete `GET /v1/onboarding` mehrmals mit 403. Ein zweiter Klick auf denselben Link ergab 410, weil jeder Link nur einmal gilt.
- **Ursache im Web:** Plattform-Personal ohne Faktor hat den Zustand `setup_required` (F-07: Admins brauchen den Faktor ab der ersten Anmeldung). Die API lässt es dann nur an die Routen, die einen Faktor einrichten. Nach der Anmeldung schickte das Web aber jeden ausser `pending` nach `/anmelden/weiter`. Diese Seite fragt das Onboarding ab; die API antwortete 403 `second_factor_setup_required`, und die Seite brach ab. Auch `/konto/sicherheit`, wo der Text «Als Admin brauchst du einen zweiten Faktor …» steht, hätte nicht geladen: Sie fragt die angemeldeten Geräte ab, und auch das sperrt die API in diesem Zustand. Der Unit-Test hielt das falsche Ziel `/anmelden/weiter` sogar fest; ein Ende-zu-Ende-Test für Personal ohne Faktor fehlte, weil die Tests die Rolle erst nach der Anmeldung vergaben und den Faktor über die API einrichteten.
- **Behoben** im Web, die API bleibt unverändert streng:
  - `destinationAfterSignIn` schickt `setup_required` nach `/konto/sicherheit`, ebenso `/anmelden/weiter`.
  - `requireSession` leitet `setup_required` auf jeder Seite hinter der Anmeldung zur Sicherheitsseite; nur diese lässt den Zustand mit `allowFactorSetup` zu.
  - Die Sicherheitsseite fragt in diesem Zustand keine Geräte ab und zeigt Faktoren und «Abmelden». Sobald ein Faktor eingerichtet ist, gilt die Sitzung als bestätigt; die Seite lädt neu und zeigt die Geräte. `/admin` ist dann offen.
- **Neuer Test** `auth.spec.ts` «leads staff without a factor to set one up, then into the admin area»: Ein Konto mit der Rolle Admin meldet sich zum ersten Mal mit dem Link an. Es landet auf der Sicherheitsseite mit dem Admin-Text und ohne Geräteliste; `/anmelden/weiter`, `/konto/daten` und `/admin` führen dorthin zurück. Nach dem Einrichten der Authenticator-App erscheint die Geräteliste, und `/admin` zeigt den Admin-Bereich. Gegenprobe ohne die Korrektur: rot, der Test blieb auf `/anmelden/weiter` mit Serverfehler stehen wie auf der Vorschau.

### Aus den Teilen 1 bis 4

- **Sprunglink verlor den Token** (Teil 2, behoben): «Zum Inhalt» ersetzte auf `/zahlung`, `/zustimmung` und `/abmelden` das Fragment mit dem Token.
- **Kein Weg zurück nach dem zweiten Faktor** (Teil 3, offen): Von der Kontoseite führt kein Weg zu «Mein Bereich». Neue Frage F-77, nicht gebaut.
- **Kriterium 1 in Firefox und WebKit rot** (Teil 3, im Test behoben): Der Test öffnete «Mein Bereich», während die Kontoseite noch neu lud. Am Produkt ist nichts geändert.
- **Studio-Start und Einnahmen zu langsam** (Teil 4, behoben): p95 616 und 309 ms bei der ersten Messung. Behoben im Mandantenzugriff und in der Summenabfrage der Einnahmen.
- **Creator-Seite schickte den ganzen Übersetzungskatalog** (Teil 4, behoben): 154 von 221 KB HTML. Jetzt 113 KB.

## Tests (Teil 5)

- **Probe-Wiederherstellung:** `aera_dev` und `aera_load` bestanden (Tabelle oben). Vor der Korrektur: Abbruch in `pg_restore`. Mit der ersten Fassung des Schemavergleichs: «FAILED» wegen der Klammern.
- **db:** 576 von 576 in 30 Dateien, darin neu `restore.test.ts` 3 von 3. Gegenprobe ohne Migration: 3 von 3 rot.
- **API:** 957 bestanden, **2 fehlgeschlagen**, 39 übersprungen. Rot sind die Mandantenmatrix für `GET` und `HEAD /v1/creators/:creatorId/media/:mediaId/files/:variant`; `library.test.ts` und `media.test.ts` brechen ab. Alle drei Fälle wegen `ECONNREFUSED 127.0.0.1:8333`, also ohne S3, wie in den Teilen davor; in der CI sind sie grün. `admin.test.ts` mit der neuen Prüfung des Audit-Protokolls ist grün.
- **Architekturtest:** 8 von 8.
- **Lint, Typen und Formatierung:** sauber in `packages/db` und `apps/api`. `tools/restore-drill.sh` mit `bash -n`.
- Die neue Migration ist in `aera_dev` mit `prisma migrate deploy` eingespielt. In `aera_load`, das keine Tabelle `_prisma_migrations` hat, ist sie direkt eingespielt.
- **Korrektur nach Teil 5 (Kriterium 5):** Worker: die 3 neuen Tests grün, Gegenprobe ohne die Korrektur: der erste rot. `memberships`, `closures`, `reversals` und `payments` zusammen 135 von 135; `memberships.ts` 95,3 % der Anweisungen und 92,0 % der Verzweigungen. Die ganze Worker-Suite: 232 bestanden, **5 fehlgeschlagen** (3 ClamAV, 2 Mailpit), `data-export` und `media` brechen ohne S3 ab, wie vor der Änderung. Ende-zu-Ende in Chromium bei 390 und 1440 px: `zahlungsrettung`, `mitgliedschaften` und `auslaufen` 16 von 16, `erstattungen` und `einnahmen` 10 von 10. Lint, Typen und Formatierung sauber.
- **Korrektur nach Teil 5 (Admins ohne Faktor):** Web-Unit-Tests 387 von 387. Ende-zu-Ende in Chromium bei 390 und 1440 px: `auth.spec.ts` 24 von 24 mit dem neuen Test, `moderation.spec.ts` und `auszahlungskontrolle.spec.ts` 12 von 12. Gegenprobe ohne die Korrektur: der neue Test rot. Der erste Lauf der Admin-Tests war 12 von 12 rot, weil diesem Container der Eintrag `aera.localhost` in `/etc/hosts` fehlte (`getaddrinfo ENOTFOUND` bei Anfragen aus dem Test); die CI setzt ihn selbst. Mit dem Eintrag grün. Lint, Typen und Formatierung sauber. Firefox und WebKit laufen nur in der CI.
- **Korrektur nach Teil 5 (Abschnitte):** lokal in Chromium bei 390 und 1440 px beide Abschnittstests je dreimal, 12 von 12. Gegenprobe ohne die Korrektur: der neue Test rot. Die ganze Datei `mein-bereich.spec.ts`: 18 bestanden, **4 fehlgeschlagen**, alle vier mit Datei-Upload, der ohne S3 nicht weiterkommt. Web-Unit-Tests 386 von 386, Architekturtest 8 von 8. Firefox und WebKit laufen nur in der CI.

## Was für die Abnahme fehlt

Stufe 1 ist erst abgenommen, wenn alle 16 Kriterien erfüllt sind und das Tor «Nach Stufe 1» erreicht ist. Es fehlen:

1. **Stripe-Testmodus (F-26):** Kriterien 1, 2, 3, 5, 6, 7, 9 und 10 im Testmodus, mit Test Clocks und echten Webhooks; dazu die Ende-zu-Ende-Tests für Checkout, Kündigung und Zahlungsrettung aus der Qualitätstabelle. Es braucht einen Sandbox-Schlüssel in der Umgebung und die Freigabe von `api.stripe.com`.
2. **Patreon-Import (F-25):** Kriterium 11, Abschnitt 26.
3. **Eigene Domain (F-23):** Kriterium 12, Abschnitt 17, und echte Subdomains in Abschnitt 29.
4. **Video-Dienst (F-22):** Abschnitt 16. Ohne ihn gibt es kein Video in Beiträgen.
5. **Apple- und Google-Anmeldung (F-24):** Der Code ist gegen einen lokalen Testanbieter geprüft, der echte Test fehlt.
6. **Fehlererfassung (F-21):** Dienst und Empfänger der Alarme.
7. **Browser:** echtes Safari, Edge in der CI und je die zweitneueste Version.
8. **Barrierefreiheit:** eine Prüfung mit Screenreader; die Fehlerseite im Browser.
9. **LCP:** nicht in jedem simulierten Lauf unter 2,5 s; mit Titelbild erst mit S3 messbar.
10. **Verfügbarkeit von 99,9 %:** erst im Betrieb messbar.
11. **Tor «Nach Stufe 1»:** 10 Creator mit mindestens einer Auszahlung. Das geht erst im Betrieb.
12. **Abschnitt 29** (Railway: Produktion, Staging, Sicherungen, eigener Datenbank-Benutzer, Cloudflare) nach HALT C.

## Offen

- **Blockiert:** F-21 (Fehlererfassung), F-22 (Abschnitt 16), F-23 (Abschnitt 17), F-24 (echter Test), F-25 (Abschnitt 26), F-26 (Testmodus).
- **Als Vorschlag gebaut und offen:** F-11, F-58, F-67, F-69 bis F-71, F-73 bis F-76.
- **Offen und nicht gebaut:** F-46, F-48, F-77; F-53 Punkt 3; F-72 (bis zur Antwort wird nichts gezählt).
- **F-68:** Das Favicon fehlt (Lighthouse Best Practices 96).
- **F-28:** Für den Vergleich mit Patreon fehlen Quelle und Datum.
- Lokal ohne Docker liefen die Tests mit S3 und ClamAV nicht. Sie laufen in der CI.

## CI

- **Teile 1 und 2:** grün (Lauf 49115584251).
- **Teil 3:** rot in Firefox und WebKit (Lauf 49118926916), behoben in Teil 4.
- **Teil 4:** rot (Lauf 49124711570, Commit `f25706e`).
  - Unit-Tests aller Pakete grün.
  - Firefox und WebKit grün, darin Kriterium 1 bei beiden Breiten. In WebKit war `mein-bereich.spec.ts:95` erst in der Wiederholung grün.
  - Chromium bei 390 px: `veroeffentlichen.spec.ts` rot, weil der Test vor der Hydrierung klickte. Dazu im ersten Versuch ein `ECONNRESET` über den Entwicklungsserver, Ursache nicht geklärt.
  - Kriterium 7 (`postfach.spec.ts`) erst in der Wiederholung grün; die Ursache ist nicht belegt.
  - Beide Tests sind in `033c8fe` angepasst, am Produkt ist nichts geändert. Einzelheiten im BAUPLAN.
- **Teil 5 und die Korrektur:** grün (Lauf 49128655011, Commit `3f1988c`).
  - Unit-Tests aller Pakete grün, darin `restore.test.ts` 3 von 3 (db 576).
  - Chromium 216 bestanden; Firefox 206 bestanden, 10 übersprungen; WebKit 205 bestanden, 10 übersprungen.
  - Die beiden Tests aus `033c8fe` (Veröffentlichen, Kriterium 7) sind in allen drei Browsern bei 390 und 1440 px im ersten Versuch grün.
  - In WebKit war wieder `mein-bereich.spec.ts:95` bei 1440 px erst in der Wiederholung grün, an derselben Stelle wie im Lauf davor: Nach dem Neuladen fehlte «Trinkgeld».
- **Korrektur der Abschnitte (siehe «Fehler»):** grün (Lauf 49133321786, Commit `c3faf3a`).
  - Unit-Tests aller Pakete grün (API 998, db 576, domain 582, worker 274, web 386).
  - Chromium 218 bestanden; Firefox 208 bestanden, 10 übersprungen; WebKit 207 bestanden, 10 übersprungen.
  - Beide Abschnittstests von `mein-bereich.spec.ts` (Zeilen 95 und 157) sind in allen drei Browsern bei 390 und 1440 px im ersten Versuch grün.
  - In WebKit bei 1440 px war Kriterium 5 (`zahlungsrettung.spec.ts:113`) erst in der Wiederholung grün. Im ersten Versuch war die Rettung «recovered», die Mitgliedschaft aber nach 15 Sekunden noch nicht wieder «aktiv» (Zeile 226). In den 28 E2E-Jobs der letzten 10 Läufe ist das der einzige Fehlschlag von Kriterium 5. Die Ursache ist ein Fehler im Worker (siehe «Fehler»).
- **Korrektur Kriterium 5 (siehe «Fehler»):** rot (Lauf 49138131338, Commit `21072a9`).
  - Fehlgeschlagen ist nur der i18n-Test «parse as ICU messages with the same arguments in every language». Er brauchte 5724 ms, die Grenze lag bei 5000 ms. Im grünen Lauf davor (49133321786) brauchte er 2015 ms, lokal läuft die ganze Datei in rund 0,3 Sekunden. Der Test parst jede der 3000 Nachrichten je Sprache und rief für jede ein eigenes `expect` auf; auf einem ausgelasteten Runner reichte das nicht mehr.
  - Danach brach Turbo ab. Bis dahin grün: storage 33, email 111, config 60, ui 63, web 386, domain 582, payments 130 und 2 übersprungen, media 7, i18n 10 von 11. API, db, worker, access und cron liefen nicht, die Browser-Tests wurden übersprungen. Die Korrektur von Kriterium 5 ist damit in der CI noch nicht geprüft.
  - Mit der Korrektur von Kriterium 5 hat der Fehlschlag nichts zu tun; behoben im nächsten Commit:
  - **Behoben** in `messages.test.ts`: Jede Nachricht wird einmal geparst (de-CH bisher zweimal). Die Prüfungen sammeln die Funde und vergleichen sie mit einem einzigen `expect`; eine Nachricht, die sich nicht parsen lässt, wird mit Sprache und Schlüssel gemeldet. Der ICU-Test hat eine eigene Zeitgrenze von 30 Sekunden, weil seine Arbeit mit den Katalogen wächst. Die Kataloge sind unverändert.
  - **Gegenprobe:** Mit einem falschen Argument, einem leeren Text und einer kaputten Nachricht im englischen Katalog sowie einem «ß» im deutschen schlugen die drei Prüfungen fehl und nannten jeweils den Schlüssel. Danach wurden die Kataloge wiederhergestellt.
  - **Tests:** i18n 11 von 11 in 274 ms; Lint, Typen und Formatierung sauber.
- **Korrektur Kriterium 5 und i18n-Test:** grün (Lauf 49139097289, Commit `21514f8`).
  - Unit-Tests aller Pakete grün: API 998, db 576, domain 582, worker 277 (darin die drei neuen Tests), web 386, access 90, payments 130 und 2 übersprungen, email 111, cron 44, ui 63, config 60, storage 33, i18n 11, media 7. Der ICU-Test der Kataloge brauchte 881 ms.
  - Chromium 218 bestanden; Firefox 208 bestanden und 10 übersprungen; WebKit 208 bestanden und 10 übersprungen. Kein Test wackelig, keine Wiederholung.
  - Kriterium 5 (`zahlungsrettung.spec.ts:113`) in allen drei Browsern bei 390 und 1440 px im ersten Versuch grün.
  - Die Vorschau hat `21514f8` auf allen sechs Diensten ausgeliefert, auch den Worker mit der Korrektur.
- **Korrektur Admins ohne zweiten Faktor (siehe «Fehler»):** grün (Lauf 49162420459, Commit `c9d2ccb`).
  - Unit-Tests aller Pakete grün: API 998, db 576, domain 582, worker 277, web 387, access 90, payments 130 und 2 übersprungen, email 111, cron 44, ui 63, config 60, storage 33, i18n 11, media 7.
  - Chromium 220 bestanden. Firefox 210 bestanden und 10 übersprungen. WebKit 209 bestanden, 10 übersprungen, **1 wackelig**.
  - Der neue Test für Personal ohne Faktor ist in allen drei Browsern bei 390 und 1440 px im ersten Versuch grün.
  - **Wackelig:** `veroeffentlichen.spec.ts:70` bei webkit-390, erst in der Wiederholung grün. Im ersten Versuch brach `POST /v1/auth/totp` beim Einrichten des Faktors eines Creators mit `ECONNRESET` ab, also die Verbindung über den Entwicklungsserver zur API, bevor eine Antwort kam. Derselbe Fehler trat in Teil 4 bei Chromium auf; die Ursache ist weiter nicht geklärt. Die Korrektur ändert an diesem Weg nichts: Der Creator hat den Zustand `not_set_up`, und die Route ist unverändert.
  - Die Vorschau hat das Web mit `c9d2ccb` ausgeliefert (Status SUCCESS).
