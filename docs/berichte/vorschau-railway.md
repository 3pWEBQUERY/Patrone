# Bericht: Vorschau auf Railway

**Datum:** 12.12.2026
**Stand:** eingerichtet, noch nicht nutzbar. Vier geheime Werte fehlen; sie trägt Alexander selbst ein (siehe «Was noch fehlt»). Datenbank, Bucket, Redis, ClamAV und die Oberfläche laufen; api, worker und mailpit starten, sobald die Werte eingetragen sind.

Alexander hat am 12.12.2026 zugestimmt, Aera auf Railway online zu bringen, damit er sich den Stand ansehen kann («Wenn fertig ist, mach weiter und denk auch dran alles bei Railway online zu bringen. Ich will es mir anschauen!»). Das ist der Haltepunkt «Bevor auf Railway etwas angelegt wird». Diese Vorschau ist **nicht** Abschnitt 29: Es gibt keine Produktion, kein Staging, keine Umgebungen je Pull Request, keinen eigenen Datenbank-Benutzer, keine Sicherungen und kein Cloudflare. Es ist eine einzelne Umgebung zum Anschauen.

## Was steht

Projekt «Aera» auf Railway, Umgebung «vorschau», alles in der Region Amsterdam (`europe-west4-drams3a`, der Bucket in `ams`).

| Dienst | Quelle | Aufgabe |
| --- | --- | --- |
| Postgres | Vorlage von Railway (Postgres 18) | Datenbank |
| Redis | Vorlage von Railway (Redis 8.2) | Warteschlangen, Echtzeit, Anfragebegrenzung |
| Bucket `aera-dateien` | Railway Buckets, privat | Dateien |
| api | Repository, Zweig `claude/busy-bell-d98a0o` | API; vor jedem Start `migrate deploy` und das Einrichten des Buckets (CORS für die Web-Adresse) |
| worker | Repository | E-Mails, Uploads mit Virenprüfung, Exporte |
| web | Repository | Oberfläche unter `https://web-vorschau-b32233bf.up.railway.app` |
| cron-5min | Repository | `publish-scheduled` alle 5 Minuten |
| cron-stuendlich | Repository | `data-exports` stündlich |
| cron-taeglich | Repository | `trash`, `uploads`, `sign-in-records`, `exchange-rates`, `onboarding-report` täglich um 15:13 UTC (nach dem Tageskurs der EZB) |
| clamav | `clamav/clamav:stable` | Virenprüfung; aktualisiert seine Definitionen selbst (F-30) |
| mailpit | `axllent/mailpit` | Fängt alle E-Mails ab; nichts geht an echte Postfächer |

- **Produktionsmodus:** Alle Dienste laufen mit `NODE_ENV=production`. Damit gelten die Regeln für Produktion: Web nur über https, Dateien nur über https, E-Mail nur verschlüsselt, Stripe-Live-Schlüssel gesperrt.
- **Ohne Stripe:** Es ist kein Schlüssel gesetzt. Auszahlung, Kauf und Mitgliedschaften zeigen ihre Hinweise «noch nicht möglich». Bezahlen lässt sich in der Vorschau nichts.
- **E-Mail:** Der Worker schickt über SMTP an Mailpit, mit STARTTLS, wie es der Produktionsmodus verlangt. Das Zertifikat von Mailpit stammt aus einer eigenen, nur für diese Vorschau erzeugten Stelle; der Worker vertraut ihr über `NODE_EXTRA_CA_CERTS` (Variable `PREVIEW_MAIL_CA`). Der Schlüssel dieser Stelle ist gelöscht. Lokal geprüft: Ohne diese Stelle verweigert der Worker das Senden («unable to verify the first certificate»), mit ihr kommt die E-Mail in Mailpit an.
- **Anmelden:** Der Anmeldelink kommt in Mailpit an. Die Oberfläche von Mailpit bekommt eine eigene Adresse mit Passwort. Wer das Passwort nicht hat, kann sich in der Vorschau nicht anmelden; die Vorschau ist damit faktisch privat.
- **Code-Änderungen dafür:**
  - Die API verlangte in Produktion Name und Adresse der Beleg-Ausstellerin (F-57) auch ohne Stripe. Ohne Stripe gibt es keinen Beleg; die Prüfung greift jetzt nur mit Stripe (`f9b7c46`, mit zwei Tests).
  - Das Web hat eine Route `/health`, die nur meldet, dass Next.js antwortet. Railway prüft damit, ob ein neuer Stand bereit ist. Die Startseite `/` gibt es noch nicht (Abschnitt 13 ist blockiert, F-01, F-28, F-29), deshalb antwortet `/` mit «nicht gefunden». Die API prüft Railway wie bisher über `/v1/health`.
- **Build des Web:** Turborepo gibt einem Build nur die Variablen weiter, die in `turbo.json` stehen. `next.config.ts` liest beim Build aber die Plattform-Konfiguration. Der Build-Befehl des Dienstes web lautet deshalb `pnpm turbo run build --filter=@aera/web... --env-mode=loose`. Auf Railway gibt es keinen Turborepo-Cache, der dadurch veralten könnte.
- **Neu bauen:** Jeder Push auf den Zweig baut die betroffenen Dienste neu. Reine Änderungen an Dokumenten bauen nichts (Watch Patterns je Dienst).

## Was noch fehlt

1. **Vier geheime Werte.** Ich habe sie nicht in Railway gesetzt und nicht gelesen: Geheimnisse sollen nicht durch den Chat gehen. Sie sind zufällig erzeugt und liegen in einer Datei, die Alexander direkt bekommt (`vorschau-geheimnisse.txt` im Arbeitsordner der Sitzung, nicht im Repository). Er trägt sie im Dashboard von Railway ein (Projekt «Aera», Umgebung «vorschau», Dienst, «Variables»):
   - `AUTH_ENCRYPTION_KEY` beim Dienst **api** (64 Hex-Zeichen).
   - `EMAIL_LINK_SECRET` bei **api** und **worker**, an beiden Orten **derselbe** Wert (64 Hex-Zeichen).
   - `MP_UI_AUTH` bei **mailpit**: `aera:<passwort>`; damit meldet er sich bei Mailpit an.
   - `MAIL_TLS_KEY_B64` bei **mailpit**: der private Schlüssel zum Zertifikat in `MAIL_TLS_CERT`, Base64 in einer Zeile, damit er sich ohne Zeilenumbrüche einfügen lässt. Der Startbefehl von Mailpit schreibt ihn entschlüsselt in eine Datei mit Rechten nur für den Prozess und entfernt die Variable vor dem Start.

   Wer die Werte lieber selbst erzeugt, nimmt für die ersten beiden `openssl rand -hex 32` und für das Passwort ein eigenes. Den Mail-Schlüssel gibt es nur in der Datei; ohne ihn bräuchte Mailpit ein neues Zertifikat und der Worker eine neue Stelle in `PREVIEW_MAIL_CA`.
2. **Mailpit-Adresse:** `https://mailpit-vorschau.up.railway.app` (seit 12.12.2026, 20 Uhr). Der Startbefehl von Mailpit bricht ab, solange `MP_UI_AUTH` nicht die Form `name:passwort` hat. So ist die Adresse nie ohne Passwort erreichbar, und die Anmeldelinks sind nicht für alle lesbar.
3. **Öffentliche Creator-Seiten** (`<adresse>.<domain>`) brauchen eine Domain mit Unterdomains (F-23). Eine Adresse unter `up.railway.app` hat keine. In der Vorschau gehen Startseite, Anmelden, Onboarding, Mein Bereich mit Fan-Ansicht, Studio, Konto und Admin; die öffentliche Seite eines Creators unter eigener Unterdomain geht nicht.
4. **Abschnitt 29** bleibt offen: Produktion und Staging, eigener Datenbank-Benutzer, Sicherungen, Cloudflare.

## Prüfungen

Erster Lauf am 12.12.2026 auf `f9b7c46`:

| Dienst | Ergebnis |
| --- | --- |
| Postgres, Redis | laufen |
| clamav | läuft; `freshclam` hat die Definitionen beim Start aktualisiert |
| api | Build erfolgreich (tsup, 2.26 MB). Vor dem Start: alle Migrationen angewendet («All migrations have been successfully applied»), Bucket eingerichtet («bucket … ready; uploads allowed from https://web-vorschau-b32233bf.up.railway.app»). Start bricht ab mit `AUTH_ENCRYPTION_KEY` und `EMAIL_LINK_SECRET` fehlen, wie erwartet. |
| worker | Build erfolgreich; Start bricht ab mit `EMAIL_LINK_SECRET` fehlt, wie erwartet. |
| mailpit | Start bricht ab, weil der Schlüssel fehlt («failed to find any PEM data in key input»), wie erwartet. |
| web | 1. Build fehlgeschlagen: `next.config.ts` bekam keine Variablen (Turborepo, siehe oben). 2. Build mit `--env-mode=loose` erfolgreich, Next.js startet («Ready in 371ms»); die Prüfung auf `/` schlug mit 404 fehl. Deshalb `/health`. |
| web (zweiter Lauf, `16b2f59`) | Build erfolgreich; Railway hat die Prüfung auf `/health` bestanden, der Dienst läuft. Die anderen Dienste hat Railway für diesen Push übersprungen (Watch Patterns). Aus dieser Sitzung lässt sich die Adresse nicht aufrufen, weil ihr Netz keine Adressen unter `up.railway.app` erlaubt. |
| cron-5min, cron-stuendlich, cron-taeglich | Build erfolgreich, warten auf ihren Zeitplan |

Lokal: Test für `/health` (1/1 bestanden), `tsc` und `eslint` für das Web ohne Fehler.

## Nachtrag 12.12.2026, abends

Alexander meldete: `/` zeigt «404 – This page could not be found.», und api, worker und mailpit stürzen ab.
- **404 auf `/`:** erwartet. Die Startseite ist Abschnitt 13 und blockiert (F-01, F-28, F-29). Einstieg ist `/anmelden` (Anmelden) oder `/start` (Onboarding).
- **Abstürze:** Die Logs zeigen nur die fehlenden Werte: api `AUTH_ENCRYPTION_KEY` und `EMAIL_LINK_SECRET`, worker `EMAIL_LINK_SECRET`, mailpit den Schlüssel. Andere Fehler gibt es keine. Die Dienste starten, sobald die vier Werte gesetzt sind.
- **Geändert:** Mailpit startet nur noch mit Passwort, und die Adresse `https://mailpit-vorschau.up.railway.app` ist angelegt. Alexander muss danach nichts mehr tun.

## Nachtrag 14.12.2026: web folgt einem anderen Zweig

Alexander wollte die neue Startseite (Abschnitt 13a) auf der Vorschau sehen. Sie liegt auf `claude/stoic-curie-ln9z4h`; auf `claude/busy-bell-d98a0o` durfte die Sitzung nicht schreiben.
- **Geändert:** Der Dienst **web** folgt seit 22:39 UTC `claude/stoic-curie-ln9z4h`. Alle anderen Dienste folgen weiter `claude/busy-bell-d98a0o`. Sonst ist am Dienst nichts geändert.
- **Folge:** Ein Push auf `claude/busy-bell-d98a0o` baut web nicht mehr; ein Push auf `claude/stoic-curie-ln9z4h` baut nur web.
- **Zurückstellen:** in Railway beim Dienst web unter «Settings», «Source» den Zweig wählen, oder mich darum bitten. Wie die Zweige wieder zusammenkommen, fragt F-84. Erledigt am 15.12.2026, siehe den nächsten Nachtrag.
- **Prüfung:** Bericht `docs/berichte/13a-startseite.md`, «Nachtrag: Vorschau auf Railway».

## Nachtrag 15.12.2026: alle Dienste folgen wieder dem Standardzweig

Alexander hat F-84 am 14.12.2026 mit «Standardzweig vorziehen» beantwortet.
- **Standardzweig:** `claude/busy-bell-d98a0o` steht seit dem 14.12.2026, 23:10 UTC, auf `76bf9e7`, dem Stand von `claude/stoic-curie-ln9z4h`. Vorgezogen mit einem gewöhnlichen Push ohne Force, nachdem die CI zu diesem Stand in allen vier Jobs grün war (Lauf 49411779468). Die CI auf dem Standardzweig ist ebenfalls grün (Lauf 49416636931).
- **Was der Push gebaut hat:** api, worker, cron-5min, cron-stuendlich und cron-taeglich, alle mit Status «SUCCESS». Ihr eigener Code ist unverändert; sie bauen, weil sich die Textkataloge unter `packages/i18n/` geändert haben und `packages/**` in ihren Watch Patterns steht.
  - api: «No pending migrations to apply», Bucket bereit, `/v1/health` antwortet mit 200.
- **web:** folgt seit dem 15.12.2026, 06:17 UTC, wieder `claude/busy-bell-d98a0o`. Zwischen dem Push und dem Zurückstellen lagen sieben Stunden, weil die Sitzung dazwischen unterbrochen war; web lief in dieser Zeit unverändert weiter. Railway hat beim Zurückstellen nicht neu gebaut (Status «SKIPPED»): Zwischen dem laufenden Stand `04e320f` und `76bf9e7` liegen nur Berichte. Es läuft weiter das Deployment `55cab8c3`. Sonst ist am Dienst nichts geändert.
- **Live geprüft** am 15.12.2026 mit Chromium bei 1440 × 900 und 390 × 844:
  - `/`, `/entdecken`, `/anmelden` und `/health` antworten mit 200.
  - Die Szenen sind ausgelegt, vier Filme laufen, Scrollen öffnet die Filmwand, kein seitliches Scrollen.
  - Der Link `/#preise` von «Entdecken» aus landet genau auf dem Abschnitt.
  - Konsole ohne Fehler, keine fehlgeschlagene Anfrage.
  - Mit reduzierter Bewegung ruht die Seite und lädt keinen Film. Mit englischer Browsersprache ist sie englisch.
- **Gilt jetzt:** Ein Push auf `claude/busy-bell-d98a0o` baut jeden Dienst, dessen Watch Patterns er trifft. Ein Push auf `claude/stoic-curie-ln9z4h` baut nichts mehr.

## Nachtrag 17.12.2026: Studio nach den Bildern, Teil 1 bis 2c

Alexander wollte den Stand von Abschnitt 31 live sehen.
- **Merge:** PR #3 (Studio nach den Bildern vom 16.12.2026, Teil 1 bis 2c) ist am 17.12.2026 um 00:13 UTC in `claude/busy-bell-d98a0o` gemergt (`278db3d`). Vorher war die CI zum letzten Stand `3aa86b5` in allen vier Jobs grün (Lauf 49931425938).
- **Was der Merge gebaut hat:** api, web, worker, cron-5min, cron-stuendlich und cron-taeglich, alle mit Status «SUCCESS». cron-5min stand sechs Minuten in der Warteschlange.
  - api: «Applying migration `20261216210000_besuche`», «All migrations have been successfully applied», Bucket bereit.
- **Von aussen geprüft:** `/health`, `/`, `/entdecken`, `/anmelden` und `/v1/health` antworten mit 200; `/v1/health` meldet Postgres und Redis «ok». `/studio` leitet ohne Anmeldung weiter (307).
- **Noch nicht auf der Vorschau:** Teil 2d (Postfach in drei Spalten) und 2e (Suche in der Seitenleiste). Sie liegen auf `claude/optimistic-noether-q3it06` (`2c391cd`, `ea19461`) und kommen mit dem nächsten Merge.

## Nachtrag 19.12.2026: Forum Teil 6c

Alexander hat «6c live stellen» beauftragt.
- **Merge:** PR #10 (Teil 6c: Folgen, Suche, Erwähnungen, Glocke und E-Mails fürs Forum) ist am 19.12.2026 um 15:56 UTC in `claude/busy-bell-d98a0o` gemergt (`443157b`). Vorher war die CI zum letzten Stand `2f3bf13` in allen 14 Jobs grün. In diesem Stand sind die Browser-Tests neu auf einen Job je Browser und Breite verteilt (siehe `31-studio.md`, Nachtrag zu 6c-4b).
- **Was der Merge gebaut hat:** api, web, worker, cron-5min, cron-stuendlich und cron-taeglich, alle mit Status «SUCCESS» (15:58 UTC).
- **Von aussen geprüft:**
  - `/health`, `/`, `/entdecken`, `/anmelden` und `/v1/health` antworten mit 200; `/v1/health` meldet Postgres und Redis «ok».
  - `/konto/benachrichtigungen` leitet ohne Anmeldung zu `/anmelden` weiter (307).
  - Die Glocke `/v1/me/bell` und `/v1/me/notifications` antworten ohne Anmeldung mit 401 statt 404, sind also ausgeliefert.
  - Forum, Glocke und die Karte «Forum» unter «Benachrichtigungen» habe ich nicht angemeldet durchgeklickt. Auf der Vorschau gibt es für diese Sitzung kein Konto; die Abläufe sind in den Browser-Tests der CI geprüft.
- **Noch nicht auf der Vorschau:** Teil 7a (Kanäle). `/v1/creators/…/channels` antwortet mit 404. Er liegt auf `claude/optimistic-noether-q3it06` und kommt mit dem nächsten Merge.

## Nachtrag 19.12.2026: Kanäle Teil 7a

Alexander hat «Put 7a live» beauftragt.
- **Merge:** PR #11 (Teil 7a: Kanäle mit Threads, Stufe fürs Lesen und Schreiben, Echtzeit) ist am 19.12.2026 um 16:41 UTC in `claude/busy-bell-d98a0o` gemergt (`b8361cb`). Vorher war die CI zum letzten Stand `c715aaf` in allen 14 Jobs grün.
- **Was der Merge gebaut hat:** api, web, worker, cron-5min, cron-stuendlich und cron-taeglich, alle mit Status «SUCCESS» (16:42 UTC).
- **Von aussen geprüft:**
  - `/health`, `/`, `/entdecken` und `/v1/health` antworten mit 200; `/v1/health` meldet Postgres und Redis «ok».
  - `/v1/creators/…/channels` antwortet für eine unbekannte Seite mit 200 und einer leeren Liste statt mit 404 «Route not found». Die Route ist also ausgeliefert, und die Tabellen der Migration sind da.
  - Die Nachrichten eines unbekannten Kanals antworten mit 404 `not_found`, das Studio `/v1/creators/…/studio/channels` ohne Anmeldung mit 401.
  - Kanäle schreiben, Threads und die Echtzeit habe ich nicht angemeldet durchgeklickt. Auf der Vorschau gibt es für diese Sitzung kein Konto; die Abläufe sind in den Browser-Tests der CI geprüft.

## Nachtrag 19.12.2026: Kanäle Teil 7b

Alexander hat «Put 7b live» beauftragt.
- **Merge:** PR #12 (Teil 7b: Reaktionen, Erwähnungen, Glocke und Bilder in Kanälen) ist am 19.12.2026 um 21:53 UTC in `claude/busy-bell-d98a0o` gemergt (`62f5415`). Vorher war die CI zum letzten Stand `a0bb052` in allen 14 Jobs grün. Der erste CI-Lauf zum PR war rot (ein API-Test über seine Zeit, Bericht 31, Teil 7b-3); behoben in `a0bb052`.
- **Was der Merge gebaut hat:** api, web, worker, cron-5min, cron-stuendlich und cron-taeglich, alle mit Status «SUCCESS» (21:55 UTC).
- **Im Log des Ausrollens:**
  - Die fünf Migrationen `20261219200000_kanaele_reaktionen` bis `20261219220100_kanaele_bilder` sind angewendet.
  - `bucket:setup`: «uploads allowed from https://web-vorschau-b32233bf.up.railway.app, https://*.web-vorschau-b32233bf.up.railway.app». Der Speicher der Vorschau nimmt die Regel mit Sternchen also an.
- **Von aussen geprüft:**
  - `/health`, `/`, `/entdecken` und `/v1/health` antworten mit 200; `/v1/health` meldet Postgres und Redis «ok».
  - Die neuen Routen für Vorschläge (`…/channels/:id/mentions`), Bilder (`…/channels/:id/media`) und Reaktionen (`…/messages/:id/reactions/:reaction`) antworten ohne Anmeldung mit 401, eine unbekannte Route mit 404 «Route not found». Sie sind also ausgeliefert.
  - Reaktionen, Erwähnungen, Glocke und Bilder habe ich nicht angemeldet durchgeklickt. Auf der Vorschau gibt es für diese Sitzung kein Konto; die Abläufe sind in den Browser-Tests der CI geprüft.
- **Nach dem Merge korrigiert (`2781747`, kommt mit dem nächsten Merge):** Die Regel für Uploads nimmt jetzt die Seiten unter `PLATFORM_DOMAIN` statt der Subdomains des Web-Ursprungs. Liegt `WEB_ORIGIN` auf `PLATFORM_DOMAIN` selbst, ändert sich nichts.

## Nachtrag 20.12.2026: Kanäle Teil 7c

Alexander hat «Put 7c live» beauftragt.
- **Merge:** PR #14 (Teil 7c: Meldungen, Entfernen, Wortliste mit Freigabe, Stummschalten und Sperren in Kanälen) ist am 20.12.2026 um 11:08 UTC in `claude/busy-bell-d98a0o` gemergt (`bc5c3ab`). Vorher war die CI zum letzten Stand `0c68ec9` in allen 14 Jobs grün.
- **Der erste CI-Lauf war rot:** Der Browser-Test der Bibliothek (Chromium, 390 px) mass die Seite 471 und 503 px breit. Ursache war der Test, nicht die Seite: Er las die Breite, sobald die Texte da waren, das Stylesheet vom Entwicklungsserver aber noch nicht; ungestylt läuft die Navigation des eigenen Bereichs seitlich hinaus. Mit um 3 Sekunden verzögertem CSS nachgestellt (alter Test: 471 px, rot). Der Test wartet jetzt, bis jedes Stylesheet geladen ist (`0c68ec9`). Teil 7c hatte an der Bibliothek nichts geändert.
- **Was der Merge gebaut hat:** api, web, worker, cron-5min, cron-stuendlich und cron-taeglich, alle mit Status «SUCCESS» (11:10 UTC).
- **Im Log des Ausrollens:**
  - Die drei Migrationen `20261220090000_kanaele_meldungen_werte`, `20261220090100_kanaele_meldungen` und `20261220100000_kanaele_zurueckhalten` sind angewendet.
  - `bucket:setup` wie beim letzten Mal: Uploads von der Web-Adresse und ihren Seiten.
- **Von aussen geprüft:**
  - `/health`, `/`, `/entdecken` und `/v1/health` antworten mit 200; `/v1/health` meldet Postgres und Redis «ok».
  - Die neuen Routen für Meldungen (`…/studio/channels/reports`) und zurückgehaltene Nachrichten (`…/studio/channels/held`, `…/held/:id/release`, `…/held/:id/decline`) antworten ohne Anmeldung mit 401, eine unbekannte Route mit 404 «Route not found». Sie sind also ausgeliefert.
  - Melden, Entfernen, Freigeben und Stummschalten habe ich nicht angemeldet durchgeklickt. Auf der Vorschau gibt es für diese Sitzung kein Konto; die Abläufe sind in den Browser-Tests der CI geprüft.
