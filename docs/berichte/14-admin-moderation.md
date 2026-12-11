# Baubericht Abschnitt 14: Admin und Moderation

**Datum:** 11.12.2026
**Stand:** gebaut, lokal geprüft und in der CI grün (Lauf 48871752624 auf `ef743cf`), nach zwei fehlgeschlagenen Läufen. Kein Haltepunkt. Offen bleiben die Teile von F-49, die eine Antwort brauchen, und die automatische Upload-Prüfung (F-20). Weiter mit Abschnitt 15.

Gebaut gegen PRD A-2, A-3, A-4 (Inhalt und Konto), A-5, A-7, A-9 und A-10 sowie Abnahmekriterium 13. Keine Vorlage zeigt den Admin-Bereich oder das Melden (F-06): Beides ist aus den Bauteilen und dem Aufbau des Studios abgeleitet. Die Einzelheiten der Moderation sind offen (F-49); gebaut ist der Vorschlag dort, soweit er nichts vorwegnimmt, und alles Einstellbare steht in der Konfiguration.

## Kurz

- **Rollen (F-49, Vorschlag 9):** «Moderation» und «Admin» für die Plattform. Vergeben werden sie nur über die Kommandozeile (`aera-staff <E-Mail> <admin|moderator|none> <Grund>`), nicht im Admin-Bereich. Jede Änderung beendet die Sitzungen des Kontos und steht im Prüfprotokoll. Beide Rollen brauchen ab der ersten Anmeldung einen zweiten Faktor (F-07).
  - Die Moderation sieht die Warteschlange, prüft Inhalte und sperrt Inhalte und Konten ohne Rolle.
  - Nur ein Admin sieht Support, Schalter, Systemmeldungen und Protokoll und sperrt Konten mit Rolle. Niemand sperrt das eigene Konto.
  - Ohne Rolle gibt es `/admin` nicht (404); `/v1/admin` antwortet ohne Rolle 403 `staff_only`, ohne zweiten Faktor 403 `second_factor_setup_required`.
- **Melden (A-3, A-5):** Unter jedem Beitrag, jedem Produkt und in der Fusszeile der Seite steht «Melden». Der Dialog fragt, worum es geht («Es verstösst gegen die Regeln» oder «Es verletzt mein Urheberrecht»), und will eine Beschreibung; beim Urheberrecht dazu, wem die Rechte gehören und welches Werk betroffen ist. Melden braucht ein Konto (F-49, Vorschlag 3); ohne Konto erklärt der Dialog das und führt zur Anmeldung. Wer dasselbe schon gemeldet hat, bekommt einen Hinweis statt einer zweiten Meldung.
- **Warteschlange mit Fristen (A-2, A-3):** offene Meldungen nach Frist, überfällige markiert; «Erledigt» mit Entscheid. Fristen 24 Stunden für Meldungen und Urheberrecht, 7 Tage für Stichproben, einstellbar. «Stichprobe ziehen» legt bis zu 10 noch nicht geprüfte Uploads der letzten 7 Tage in die Warteschlange (einstellbar).
- **Meldung und Prüfung:** Inhalt mit Zustand, alle Angaben der Meldung, «Inhalt prüfen» zeigt den ganzen Inhalt mit Dateien, auch was hinter der Bezahlschranke liegt. Jede Prüfung steht im Protokoll.
- **Sperren mit Begründung (A-4):** «Inhalt sperren», «Ohne Sperre schliessen» und «Sperre aufheben», immer mit Begründung. Die Begründung geht wörtlich per E-Mail an die betroffene Person (Deutsch oder Englisch nach ihrer Sprache). Eine Sperre schliesst alle offenen Meldungen zum selben Inhalt.
- **Die Sperre wirkt sofort (Kriterium 13):** `canAccess` kennt den Grund «gesperrt». Ein gesperrter Beitrag oder ein gesperrtes Produkt ist für alle weg, auch für das Team, mit allen Dateien, auch in Suche, Listen und Beitrags-E-Mails. Eine gesperrte Seite, oder die Seite eines gesperrten Kontos, sieht nur noch ihr Team. Ein gesperrtes Konto kann sich nicht mehr anmelden, seine Sitzungen enden.
- **Hinweis im Team:** «Mein Bereich» zeigt oben «Von der Moderation gesperrt» mit Begründung; gesperrte Beiträge und Produkte tragen das Abzeichen «Gesperrt». Bearbeiten ist zu, Löschen geht.
- **Support (A-7):** Konto per E-Mail-Adresse oder ID suchen, nur mit «Grund der Einsicht». Gezeigt werden Konto, Sprache, Rolle, zweiter Faktor, Anmeldewege, Sperre, Seiten und die Entscheide zum Konto; ändern lässt sich nichts ausser Sperren. Jede Einsicht steht mit Grund im Protokoll.
- **Schalter (A-9, F-49 Vorschlag 7):** «Neue Creator-Seiten», «Uploads» und «Beitrags-E-Mails», jeder mit Begründung. Aus heisst: keine neue Seite im Onboarding, kein Start eines Uploads (beides 503 `switched_off` mit Hinweis), Beitrags-E-Mails warten und gehen raus, sobald der Schalter wieder an ist.
- **Systemmeldungen (A-9, F-49 Vorschlag 10):** Text in Deutsch und Englisch, Beginn und Ende; ein Band oben auf allen Seiten, auch auf Creator-Seiten, bis es endet oder beendet wird.
- **Protokoll (A-10):** alle Handlungen der Moderation und jede Einsicht, neueste zuerst, mit Filter nach Aktion, Creator und Person und «Mehr laden». Die Tabelle der Entscheide lässt sich nur ergänzen.

## Was gebaut ist

### Regeln (`packages/domain/src/moderation/`)

- Rollen und Rechte: `PLATFORM_ROLES`, `staffMay` (`moderate`, `administer`).
- Meldungen: Ziele (Seite, Beitrag, Produkt), Arten (Meldung, Urheberrecht, Stichprobe), `reportProblems` mit Längen 2000 (Beschreibung), 200 (Rechteinhaber), 500 (Werk); `reportDueAt`, `isOverdue`.
- Entscheide: `decisionProblem` (Begründung nötig, höchstens 2000 Zeichen).
- Systemmeldungen: `systemMessageProblems` (eine Zeile, höchstens 300 Zeichen, Ende nach Beginn).
- Schalter: `PLATFORM_SWITCHES`.
- `decideAccess` kennt `locked` (für niemanden) und `teamOnly` (gesperrte Seite: nur das Team); beides antwortet mit dem Grund `locked`.

### Datenmodell (Migration `20261212010000_moderation`)

- **`reports`:** Ziel, Art, wer meldet, Beschreibung, beim Urheberrecht Rechteinhaber und Werk, bei Stichproben der Upload, Frist, Status, wer und mit welchem Entscheid geschlossen hat.
  - Checks: Eine Meldung nennt nie ein Konto; Stichproben ohne meldende Person und ohne Text; Urheberrecht genau mit Rechteinhaber und Werk; Text getrimmt, nur LF; geschlossen genau dann, wenn nicht offen; Frist nach Eingang.
  - Je Person und Inhalt höchstens eine offene Meldung; jeder Upload höchstens einmal Stichprobe.
  - Ein Trigger hält fest, was gemeldet wurde: ändern lässt sich nur der Abschluss, einmal. Löschen und `TRUNCATE` sind verboten.
- **`moderation_actions`:** Sperren, Aufheben, Schliessen mit Begründung, Person, Meldung. Nur ergänzbar (A-10); Zeit und Transaktion setzt die Datenbank.
- **`locked_at`** auf `users`, `creators`, `posts`, `products`. Ein Trigger lässt die Spalte nur in der Transaktion ändern, die den passenden Entscheid schreibt: Kein anderer Code sperrt oder entsperrt aus Versehen.
- **`system_messages`:** Text in beiden Sprachen, Beginn, Ende, wer sie angelegt hat.
- **`feature_flags`:** die drei Schalter, alle an.
- **`platform_role`** kennt jetzt `moderator`.
- **`src/moderation.ts`** (`db.moderation`): melden, Warteschlange, Meldung, Stichprobe ziehen, sperren, aufheben, schliessen, Verlauf, Hinweise fürs Team, Zustand, Systemmeldungen, Protokoll. `src/accounts.ts`: Anmeldung und Sitzungen gesperrter Konten werden abgewiesen; die Rolle wird über `setPlatformRole` vergeben.

### Zugriffsprüfung (`packages/access`)

- Jede Prüfung liest, ob der Inhalt, die Seite oder ihr Inhaber gesperrt ist. Gesperrte Dateien sieht niemand, auch das Team nicht.
- Neu: `pageAccess` (findet jemand die Seite, in welcher Rolle, ist sie gesperrt), `review` und `reviewMedia` für die Prüfung durch die Moderation. Diese öffnen nur gemeldete, gesperrte oder gezogene Inhalte, nur für Personen mit Rolle und ungesperrtem Konto, und schreiben jede Prüfung ins Protokoll, bevor sie sie erlauben.
- `entitlements` liest weiter nur `@aera/access` (Architekturtest).

### API

| Route | Zweck | Rolle |
| --- | --- | --- |
| `POST /v1/reports` | Meldung oder Urheberrecht; höchstens 10 je Konto und Stunde (einstellbar) | angemeldet |
| `GET /v1/system-messages` | laufende Systemmeldungen | alle |
| `GET /v1/creators/:id/locks` | Sperren mit Begründung fürs Team | Team |
| `GET /v1/admin/queue` | offen oder erledigt, nach Frist, Cursor | Moderation |
| `GET /v1/admin/reports/:id` | Meldung mit Zustand und Verlauf; protokolliert | Moderation |
| `GET /v1/admin/targets` | Zustand und Verlauf eines Inhalts oder Kontos | Moderation |
| `POST /v1/admin/locks`, `/unlocks` | sperren, aufheben, mit Begründung und E-Mail | Moderation (Konten mit Rolle: Admin) |
| `POST /v1/admin/reports/:id/dismiss` | ohne Sperre schliessen | Moderation |
| `POST /v1/admin/spot-checks` | Stichprobe ziehen | Moderation |
| `GET /v1/admin/content/:type/:creatorId/:id` | Inhalt ganz prüfen; protokolliert | Moderation |
| `GET /v1/admin/media/:creatorId/:mediaId/:variant` | Datei prüfen (signierter Link); protokolliert | Moderation |
| `POST /v1/admin/accounts/lookup` | Support-Ansicht mit Grund; protokolliert | Admin |
| `GET /v1/admin/switches`, `PUT /v1/admin/switches/:key` | Schalter mit Begründung | Admin |
| `GET`, `POST /v1/admin/system-messages`, `POST …/:id/end` | Systemmeldungen | Admin |
| `GET /v1/admin/audit` | Protokoll mit Filter und Cursor | Admin |

- Beiträge, Produkte, Massenänderung und Seite antworten bei gesperrtem Inhalt mit 409 `locked`; Löschen geht. Onboarding und Uploads prüfen ihre Schalter (`switches.ts`).
- Die Mandantenmatrix kennt alle 19 neuen Routen: Kein Fremder, kein Fan und kein Creator erreicht `/v1/admin`, und keine Antwort zeigt Daten von Creator A.
- `apps/cron`: Kommando `aera-staff` (Rolle geben oder nehmen, mit Grund).
- `packages/email`: E-Mail «Mitteilung der Moderation» für Sperre und Aufhebung von Seite, Beitrag, Produkt und Konto, in beiden Sprachen.
- `apps/worker`: Beitrags-E-Mails warten, solange ihr Schalter aus ist.

### Web

- **`app/admin/[[...bereich]]/page.tsx`** mit `components/admin/`: Kopfleiste mit Wortmarke, «Admin», Konto und Rolle; Navigation wie im Studio (Seitenleiste, auf dem Handy die untere Leiste). Eine Moderatorin oder ein Moderator sieht nur die Warteschlange, ohne Navigation. Ohne bestätigten zweiten Faktor führt `/admin` zu `/konto/sicherheit`.
- **Bereiche:** Warteschlange (mit Meldung und Prüfung unter `/admin?meldung=…`), Support, Schalter, Systemmeldungen, Protokoll.
- **`components/page/Reporting.tsx`:** «Melden» und der Dialog in der Fan-Ansicht.
- **`components/page/LockNotices.tsx`:** der Hinweis in «Mein Bereich»; Abzeichen «Gesperrt» an Beiträgen und Produkten; die Dialoge sagen «Die Moderation hat das gesperrt. Du kannst es nur noch löschen.» und lassen nicht speichern.
- **`components/system/SystemBand.tsx`:** das Band der Systemmeldungen im Layout, auf jeder Seite.
- Texte de-CH und en unter `admin.*`, `moderation.*`, `email.moderationNotice.*`.

## Fehler, die beim Prüfen gefunden wurden

1. **Gesperrte Seite verriet ihre Dateien:** Eine Datei auf einer gesperrten Seite antwortete Fans mit 403 («kein Zugriff») und Gästen mit 401 statt 404. Gesperrtes war damit nicht ausgeliefert, aber als vorhanden erkennbar. Behoben mit `teamOnly` in `decideAccess`: Ausserhalb des Teams heisst alles auf einer gesperrten Seite «gesperrt» (404). Die Vorschau «als Gast» einer gesperrten Seite zeigt deshalb jetzt keine Beiträge mehr statt geschlossener Karten; so sehen es Fans auch.
2. **Name des Links «System»** in der unteren Leiste: Er hiess für Screenreader «Systemmeldungen» und enthielt den sichtbaren Text nicht ganz (axe, WCAG 2.5.3). Er heisst jetzt wie sichtbar.
3. **Protokoll auf dem Handy:** Die Tabelle war breiter als der Bildschirm und liess sich nicht mit der Tastatur scrollen (axe, WCAG 2.1.1). Tabellen im Admin-Bereich stehen jetzt in einem benannten Rahmen, der den Fokus nimmt. Zeit und Aktion brechen nicht mehr mitten im Wort um; die Tabelle scrollt seitwärts.
4. **Texte der Support-Ansicht:** «Noch keine Entscheide zu diesem Inhalt» stand bei einem Konto, der zweite Faktor las sich «Kein Passkey, Authenticator-App», und Karte und Feld hiessen beide «Konto». Jetzt «… zu diesem Konto», «Authenticator-App» bzw. «2 Passkeys und Authenticator-App», und die Karte heisst «Konto suchen».
5. **Dialog «Melden»:** Der gemeldete Titel klebte am Einleitungstext; er hat jetzt Abstand.
6. **Fehler im Test selbst:** Die Testseite wurde nicht veröffentlicht (Trinkgeld und Shop zählen als Bezahltes und verlangen eine Auszahlung; die Testseite schaltet beide aus); Auswahlfelder wurden über den Text statt über ihre Rolle angeklickt; zwei gleichzeitige Läufe fanden denselben Titel in der gemeinsamen Warteschlange (jeder Lauf hat jetzt einen eigenen Titel).

## Tests

| Bereich | Neue Tests | Ergebnis |
| --- | --- | --- |
| Regeln `moderation.test.ts` (Rollen, Meldung, Fristen, Entscheid, Systemmeldung), `decide.test.ts` (gesperrt für alle; gesperrte Seite nur fürs Team, als Eigenschaftstests) | 15 und 2 | Paket domain: 255 von 255 bestanden |
| Datenbank `moderation.test.ts` (alle Checks, Trigger gegen Ändern und Löschen, Sperrspalten nur mit Entscheid, eine offene Meldung je Person, Stichprobe, Warteschlange, Protokoll), `accounts.test.ts` (gesperrte Konten: keine Anmeldung, Sitzungen enden; Rollen) | 24 und 4 | Paket db: 231 von 231 bestanden |
| Zugriffsprüfung `locks.test.ts` (gesperrte Beiträge, Produkte, Dateien, Seiten und Inhaber; Prüfung durch die Moderation mit Protokoll) | 9 | Paket access: 55 von 55 bestanden |
| API `admin.test.ts` (Rollen, Melden, Warteschlange, Sperren mit E-Mail, Sperre wirkt sofort, Prüfung, Support, Schalter, Systemmeldungen, Protokoll), dazu Sperren in `posts.test.ts`, `offers.test.ts`, Anmeldung in `auth.test.ts`, `oauth.test.ts`, `second-factor.test.ts` (zweiter Faktor auch für die Moderation); Mandantenmatrix | 21 und 5; Matrix um 19 Routen | API: 474 von 474 bestanden |
| Worker (Beitrags-E-Mails warten bei ausgeschaltetem Schalter), E-Mail (Mitteilung der Moderation), Konfiguration (Fristen und Grössen), Cron (`aera-staff`) | 1, 4, 1, 4 | worker 67, email 21, config 25, cron 30; alle bestanden |
| Web `admin/model.test.ts` (Bereiche je Rolle, Adressen, Meldungs-ID, Fehlercodes) | 12 | Web: 165 von 165 bestanden |

Alle Pakete zusammen (`pnpm turbo run test lint --concurrency=1`): **1436 Tests, alle bestanden** (dazu ui 63, storage 32, i18n 11, media 7). Lint lief in allen 13 Paketen ohne Befund; Prettier und die Typprüfung von Web ebenso.

Im ersten Gesamtlauf war ein Test **fehlgeschlagen**: `posts.test.ts` erwartete in der Vorschau «als Gast» einer gesperrten Seite noch eine geschlossene Karte. Das ist die Folge von Fehler 1 oben; der Test erwartet jetzt eine leere Liste.

- **Meldung erscheint in der Warteschlange** (BAUPLAN-Test): API (`takes a report … with its deadline`, `lists open reports by deadline`) und Ende-zu-Ende.
- **Nach der Sperre liefern API, Medien-Link und Suche nichts mehr** (BAUPLAN-Test): `admin.test.ts` (`takes effect at once`) prüft für Fan, Gast und Team die Beitragsliste, die Suche und den Link zur Datei vor und nach der Sperre eines Beitrags (404) und nach der Sperre der Seite (Seite, Suche und Datei 404). `posts.test.ts` prüft die Fan-Ansicht und die Rohantwort der Suche, `locks.test.ts` jede Prüfung einzeln.
- **Eintrag im Audit-Protokoll** (BAUPLAN-Test): jede Sperre, Aufhebung, Schliessung, Prüfung, Einsicht, jeder Schalter, jede Systemmeldung und jede Rollenänderung; die Entscheide lassen sich in der Datenbank weder ändern noch löschen.
- **Nur Admins erreichen `/v1/admin`** (BAUPLAN-Test): `admin.test.ts` (ohne Anmeldung 401, ohne Rolle 403 `staff_only`, ohne zweiten Faktor 403 `second_factor_setup_required`, Moderation nicht in Admin-Routen, Rolle entzogen wirkt sofort) und die Mandantenmatrix über alle 16 Admin-Routen.

**Abdeckung** (Ziel für Zahlungs- und Zugriffslogik mindestens 90 %):

| Paket | Anweisungen | Zweige | Funktionen | Zeilen |
| --- | --- | --- | --- | --- |
| access | 99.16 % | 97.08 % | 100 % | 100 % |
| api | 98.69 % | 94.49 % | 98.78 % | 99.45 % |
| db | 99.1 % | 94.57 % | 99.24 % | 98.97 % |
| domain | 98.79 % | 98.25 % | 98.57 % | 98.93 % |
| worker | 98.3 % | 94.3 % | 95.65 % | 98.44 % |
| cron | 98.45 % | 92.1 % | 97.29 % | 99.41 % |

Bei cron ist der neue Einstiegspunkt `staff-main.ts` von der Messung ausgenommen, wie schon `main.ts`: Er reicht nur Argumente und Umgebung an `runStaffCli` weiter, das getestet ist. Im Gesamtlauf war er noch mitgezählt (96.95 % Anweisungen, 92.3 % Funktionen).

**Ende-zu-Ende** (`apps/web/e2e/moderation.spec.ts`, bei 390 und 1440 px), lokal nur Chromium:

1. **Meldung bis Sperre:**
   - Ohne Konto sagt der Dialog «Melde dich an, um etwas zu melden.» und führt zu `/anmelden`.
   - Ein Fan meldet einen Beitrag: Fehler ohne Beschreibung, Felder fürs Urheberrecht, «Danke. Die Moderation prüft deine Meldung.»; ein zweites Mal «Du hast das schon gemeldet.»
   - Die Moderation sieht nur die Warteschlange, öffnet die Meldung mit E-Mail und Beschreibung der meldenden Person, prüft den Inhalt, sperrt erst mit Begründung; Toast, Verlauf, «Erledigt».
   - Die E-Mail «Dein Beitrag «…» ist gesperrt» enthält die Begründung (Mailpit).
   - «Mein Bereich» zeigt den Hinweis mit Begründung und das Abzeichen; «Änderungen veröffentlichen» ist gesperrt.
   - Der Fan sieht den Beitrag nach dem Neuladen nicht mehr.
2. **Admin:** Support mit Fehlern, «Kein Konto…», eigenes Konto mit gesperrtem «Konto sperren»; Schalter «Uploads» verlangt eine Begründung (abgebrochen, weil parallel andere Tests laufen; das echte Schalten prüft die API); Systemmeldung veröffentlichen, Band auf der Seite, beenden, Band weg; Protokoll mit ungültigem Filter und Filter nach Person und Aktion.
3. **Ohne Rolle:** `/admin` antwortet 404.

axe in der Fan-Ansicht mit Dialog «Melden», in Warteschlange, Meldung mit Prüfung, «Mein Bereich» mit Hinweis, Support, Schalter-Dialog, Systemmeldungen mit Band und Protokoll: keine ernsten oder kritischen Befunde, nachdem die Fehler 2 und 3 behoben waren.

**Lauf lokal** (nur Chromium installiert; Firefox und WebKit laufen in der CI):

- **Erster Lauf:** 2 bestanden, 4 **fehlgeschlagen** (Seite nicht veröffentlicht, doppelter Feldname im Test, axe zum Link «System»).
- **Zweiter Lauf:** 3 bestanden, 3 **fehlgeschlagen** (Auswahl per Text, axe zur Protokolltabelle bei 390 px).
- **Dritter Lauf:** 4 bestanden, 2 **fehlgeschlagen** (Segment «Erledigt» per Text); vierter Lauf des Meldeablaufs: 2 **fehlgeschlagen** (gleicher Titel aus zwei Läufen in der Warteschlange).
- **Ganze Suite nach allen Korrekturen, 390 und 1440 px:** 118 von 118 bestanden (4,0 Minuten), darin «Moderation» 6 von 6.
- **Fotos** (`pnpm --filter @aera/web report:photos admin --workers=1`), nach den letzten Korrekturen neu aufgenommen: 2 von 2 bestanden.

**CI:**

- **Lauf 48870444741 auf `1ea425c`: fehlgeschlagen.** Prettier beanstandete die Formatierung von `apps/api/src/routes/moderation.ts`; lokal war Prettier nur über die geänderten Pakete gelaufen. Behoben in `d5e4d8d`. Seither läuft vor jedem Commit `pnpm format:check` über das ganze Repository.
- **Lauf 48870921988 auf `d5e4d8d`: fehlgeschlagen.** Der Worker-Test «fails on an answer that is neither clean nor found» scheiterte mit «socket has been ended by the other party»: clamd antwortete und schloss die Verbindung, bevor die ganze Datei geschickt war, und die Antwort ging verloren. Das betrifft auch den Betrieb, nicht nur den Test. Behoben in `ef743cf`: Ist eine Antwort da, wird sie gelesen; das Ergebnis bleibt ein Fehler mit neuem Versuch, nie «sauber». Dazu ein Test, in dem clamd 20 Mal hintereinander sofort antwortet und schliesst; vor der Korrektur scheiterte er lokal mit derselben Meldung.
- **Lauf 48871752624 auf `ef743cf`: erfolgreich.** Job «Lint, types, tests» mit Formatierung, Lint, Typprüfung, Unit- und Integrationstests, Build, Start der gebauten Dienste und den Ende-zu-Ende-Tests in Chromium, Firefox und WebKit bei 390 und 1440 px.

## Ansichten im Browser (390 und 1440 px)

Keine Vorlage (F-06): Die Bilder zeigen nur Aera. Sie liegen in `docs/berichte/bilder/14-admin-moderation/`; neu erzeugen mit `pnpm --filter @aera/web report:photos admin --workers=1`. Beispiel ist der Beitrag «Nachtbus, Take 3», gemeldet als Urheberrecht.

| Ansicht | Bilder |
| --- | --- |
| Dialog «Beitrag melden» mit Urheberrecht | `melden-1440-aera.jpg`, `melden-390-aera.jpg` |
| Warteschlange | `warteschlange-1440-aera.jpg`, `warteschlange-390-aera.jpg` |
| Meldung mit Prüfung und Begründung | `meldung-1440-aera.jpg`, `meldung-390-aera.jpg` |
| «Mein Bereich» mit Sperrhinweis | `sperrhinweis-1440-aera.jpg`, `sperrhinweis-390-aera.jpg` |
| Support | `support-1440-aera.jpg`, `support-390-aera.jpg` |
| Schalter | `schalter-1440-aera.jpg`, `schalter-390-aera.jpg` |
| Systemmeldungen mit Band | `systemmeldungen-1440-aera.jpg`, `systemmeldungen-390-aera.jpg` |
| Protokoll | `protokoll-1440-aera.jpg`, `protokoll-390-aera.jpg` |

- **Abgeleitet aus dem Studio:** Seitenleiste und untere Leiste, Kopf jedes Bereichs, Karten mit der asymmetrischen Ecke, Tabellen, Segmente, Abzeichen, Schalter, Dialoge und Toasts. Die dunkle Kopfleiste trennt den Admin-Bereich sichtbar vom Studio.
- **Auf dem Handy** heisst «Systemmeldungen» in der unteren Leiste «System», weil der Platz fehlt.
- **Die Warteschlange** zeigt auf dem Bild auch zwei Meldungen aus einem fehlgeschlagenen Testlauf; das sind echte Daten der lokalen Datenbank.
- **Datum und Zeit** der Systemmeldungen sind Felder des Browsers. Der Testbrowser zeigt sie amerikanisch (`mm/dd/yyyy`), ein Browser auf Deutsch (Schweiz) zeigt `TT.MM.JJJJ`. Wie bei den Beiträgen gilt die Zeit des Browsers.
- **Lange Test-Adressen** brechen in Kopfleiste und Support um und machen die Zeilen des Protokolls auf dem Handy hoch (Spalte «Wer»); echte Adressen sind meist kürzer.

## Entscheidungen in diesem Abschnitt

Keine davon greift einer offenen Frage vor; jede lässt sich ändern.

- **Gesperrtes ist nicht bearbeitbar, nur löschbar.** Sonst könnte das Team den gesperrten Inhalt ändern und um eine Aufhebung bitten, ohne dass die Moderation sieht, was sie gesperrt hatte. Die Sperre hält den Stand fest, den die Moderation geprüft hat.
- **Gesperrter Beitrag:** für alle weg, auch fürs Team (ausser im Hinweis und in der Liste in «Mein Bereich»). **Gesperrte Seite:** nur noch fürs Team; die Vorschau «als Gast» zeigt keine Beiträge, wie Fans es sehen.
- **Schalter:** Aus wirkt nur auf Neues: Bestehende Seiten und Uploads bleiben. Beitrags-E-Mails gehen nicht verloren, sie warten.
- **Rollen über die Kommandozeile** (F-49, Vorschlag 9) beenden die Sitzungen des Kontos, damit die neue Rolle sofort und mit zweitem Faktor gilt.
- **Höchstens 10 Meldungen je Konto und Stunde** (`REPORTS_PER_USER_PER_HOUR`): eigener Startwert gegen Massenmeldungen, weder PRD noch F-49 nennen einen. Einstellbar.
- **Das Band der Systemmeldungen** wird bei jedem Seitenaufruf frisch geholt (ohne Zwischenspeicher, höchstens 1,5 Sekunden; antwortet die API nicht, erscheint kein Band). So erscheint und endet eine Meldung sofort.
- **Der Schalter im Ende-zu-Ende-Test** wird nur geöffnet und abgebrochen: Ein echtes Ausschalten der Uploads würde gleichzeitig laufende Tests stören. Das echte Schalten prüft `admin.test.ts`.
- **Die Moderation sieht die E-Mail-Adresse der meldenden Person**, die betroffene Person nicht.

## Was nicht gebaut ist, und warum

- **Auswahl der Meldegründe** (F-49, Vorschlag 1): hängt an der Inhaltsrichtlinie (F-17). Bis dahin nur «Regeln» oder «Urheberrecht» und eine Beschreibung.
- **Erklärung der Berechtigung beim Urheberrecht** (Vorschlag 4): Den Wortlaut liefert die Fachperson (F-17).
- **Widerspruch gegen eine Sperre** (Vorschlag 5): nicht entschieden; die E-Mail an Betroffene nennt keinen Weg dazu.
- **Rückmeldung an Meldende** (Vorschlag 6): nicht gebaut.
- **Automatische Prüfung jedes Uploads** (A-2): wartet auf F-20 (Dienst). Bis dahin Stichproben von Hand.
- **«Auszahlung anhalten»** (A-4): kommt mit den Auszahlungen (Abschnitte 18 und 27).
- **Schalter für Gebührenregeln** (A-9): Die Gebühren sind offen (F-28, PRD Abschnitt 2). Die Schalter für Funktionen und die Systemmeldungen sind gebaut.
- **Gesperrte Creator im Entdeckungs-Feed:** Der Feed kommt mit Abschnitt 13 und nutzt dann `pageAccess`.

## Was offen bleibt

- F-49 (Meldegründe, Erklärung, Widerspruch, Rückmeldung) ist weiter offen und vor Abschnitt 29 nötig, weil die Pflichten der EU vor dem Start erfüllt sein müssen.
- F-20 (automatische Upload-Prüfung) und F-28 (Gebühren) sind weiter offen.
