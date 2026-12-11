# Baubericht Abschnitt 12: Studio

**Datum:** 11.12.2026
**Stand:** gebaut, lokal geprüft und in der CI grün (Lauf 48853376251 auf `236757f`). Kein Haltepunkt; Abschnitt 13 ist blockiert (F-01, F-28, F-29), weiter mit Abschnitt 14.

Gebaut gegen PRD SN-1 bis SN-3, ST-2, ST-4 und ST-6 (Mitglieder und Inhalte). Vorlage ist das Studio in «Mein Bereich» mit neun Bereichen, Seitenleiste und auf dem Handy der unteren Leiste mit vier Punkten und «Mehr». Aus Abschnitt 7 kommt der Bereich «Angebote» dazu, aus Abschnitt 10 die Sammlungen unter «Inhalte» und die Wege zu den Konto-Seiten.

## Kurz

- **Studio als dritter Modus (SN-1):**
  - In der Kopfleiste von «Mein Bereich» stehen «Seite», «Studio» und «Als Fan», wie in der Vorlage. «Studio» ist jetzt wählbar.
  - Jeder Bereich hat eine eigene Adresse: `/studio`, `/studio/inhalte`, `/studio/angebote`, `/studio/community`, `/studio/live`, `/studio/mitglieder`, `/studio/einnahmen`, `/studio/auswertungen`, `/studio/einstellungen`. Zurück und Vorwärts im Browser und Neuladen bleiben im Bereich.
  - Seite und Fan-Ansicht bleiben unter `/mein-bereich`. Die Dialoge (Stufe, Produkt, Beitrag, Sammlungen) sind dieselben wie auf der Seite.
- **Nur was eingeschaltet ist (SN-2):**
  - Die Navigation folgt den Regeln der Vorlage: «Inhalte» mit Beiträgen (oder Kursen), «Angebote» mit Mitgliedschaft, Shop oder Trinkgeld, «Community» mit Postfach oder Forum, «Live» mit den Stream-Werkzeugen, «Mitglieder» mit der Mitgliedschaft.
  - Auf dem Handy hält die untere Leiste Start, Inhalte, Mitglieder und Einnahmen, sonst die nächsten Bereiche bis vier, nie die Einstellungen. «Mehr» öffnet den Rest.
  - Eine Adresse zu einem Bereich, der nicht gezeigt wird, oder zu keinem Bereich führt zum Start.
- **Funktionen schalten, ohne zu löschen (SN-3):** Unter «Einstellungen» schalten Schalter jede Funktion. Aus heisst ausgeblendet: Beiträge, Stufen und Produkte bleiben, auch der Abschnitt der Seite kommt an seiner Stelle zurück. Kurse und Forum sind «Kommt später» (F-03), das Postfach unter 18 gesperrt.
- **Start (ST-2):** Kennzahlen, offene Aufgaben aus der Checkliste mit «Erledigen» und «Letzte Zahlungen». Geld zeigt «–», bis es Zahlungen gibt; Mitgliederzahlen sind echt.
- **Inhalte (ST-6):** Beiträge mit den Filtern «Alle», «Veröffentlicht» und «Entwürfe», Käufen je Beitrag und «Mehr laden»; ein Klick auf den Titel öffnet den Beitrag. Darunter die Sammlungen.
- **Angebote (aus Abschnitt 7):** Stufen mit Preis, Vorteilen und aktiven Mitgliedern, Produkte mit Datei, Preis und Verkäufen, Trinkgeld-Beträge. Die Dialoge sind die aus «Mein Bereich», mit der Hauptwährung.
- **Mitglieder (ST-4):**
  - Alle, die eine Stufe halten oder hielten, die neuesten zuerst, je 50 mit «Mehr laden» (Cursor).
  - Suche nach einem Teil der E-Mail-Adresse, Segmente «Alle», «Neu, 30 Tage», «Gekündigt» und je Stufe.
  - Dialog mit Stufe, «Mitglied seit», Status und einer Notiz (höchstens 600 Zeichen), die nur das Team sieht.
- **Exporte (ST-6):** Mitglieder als CSV (E-Mail, Stufe, Mitglied seit, Status, Notiz) und Inhalte als JSON. Beide brauchen einen bestätigten zweiten Faktor und stehen im Prüfprotokoll.
- **Einnahmen und Auswertungen:** die Leerzustände der Vorlage, keine Beispieldaten, bis Abschnitt 23.
- **Live und Postfach:** «Kommt später» bzw. «vorgemerkt», bis die Abschnitte dazu kommen.

## Was gebaut ist

### Regeln (`packages/domain/src/creator/studio.ts`)

- `STUDIO_AREAS` und die Regel, welche Funktion welchen Bereich zeigt; `studioNav` und `studioDock` (vier Punkte nach der Vorlage).
- `STUDIO_FEATURES`: die Funktionen, die sich unter «Einstellungen» schalten lassen.
- Mitglieder: `NEW_MEMBER_DAYS` (30), `MEMBER_PAGE_SIZE` (50), `MEMBER_NOTE_MAX_LENGTH` (600), Segmente mit `parseMemberSegment` und `memberSegmentKey`, `normalizeMemberNote` und `memberNoteTooLong`.
- Export: `csvCell` und `toCsv` mit Semikolon, Zeilenende CRLF und Schutz gegen Formeln (`=`, `+`, `-`, `@`, Tab und Wagenrücklauf am Anfang bekommen ein `'`).
- `startOfMonthIn`: der Monatsbeginn in der Zeitzone der Plattform, für «Neue Mitglieder im …».

### Datenmodell (`packages/db`, Migration `20261211230000_studio`)

- **`member_notes`:** eine Notiz je Creator und Mitglied, mit `updated_by_user_id`. Checks: ohne Leerraum am Rand, nie leer (eine leere Notiz ist keine Zeile), höchstens 600 Zeichen, Zeilenende nur LF.
- **`src/members.ts`** (`db.members`):
  - `list` mit Segment, Suche und Cursor nach «Mitglied seit» und Nutzer-ID; `count` (alle und gefundene); `one`; `summary` (aktive, neue im Monat, aktive je Stufe).
  - Ein Mitglied hält die zuletzt begonnene gültige Stufe; wer keine mehr hält, steht mit der zuletzt beendeten und deren Ende da.
  - Jede Abfrage läuft über `forCreator` und filtert nach `creator_id`, auch die Notizen.
- `database.audit` für Einträge ohne Mandantenbezug der Tabelle, hier die Exporte.

### Zugriffsprüfung (`packages/access`)

- Neu: `membersOf`, `countMembers`, `memberOf`, `memberSummary` und `purchaseCounts`. Wer nicht zum Team gehört, bekommt eine leere Liste.
- `entitlements` liest weiter nur `@aera/access` (Architekturtest); `packages/db/src/members.ts` ist in der Liste der erlaubten Stellen, weil dort die Abfrage steht, die nur über `access` aufgerufen wird.
- Käufe zählen Berechtigungen aus Bestellung und Geschenk.

### API (`apps/api/src/routes/studio.ts`, `src/studio.ts`)

| Route | Zweck |
| --- | --- |
| `GET /v1/creators/:id/studio` | Funktionen, Navigation, Dock, Zahlen zu Mitgliedern, Beiträgen und Verkäufen |
| `PUT /v1/creators/:id/areas/:area` | Funktion ein- oder ausschalten (`{ on }`); der Abschnitt der Seite folgt |
| `GET /v1/creators/:id/studio/posts` | Beiträge mit Filter `all`, `live`, `drafts`, Cursor und Käufen |
| `GET /v1/creators/:id/members` | Liste mit Segment, Suche, Cursor, Gesamtzahl und Treffern |
| `GET /v1/creators/:id/members/:userId` | ein Mitglied |
| `PUT /v1/creators/:id/members/:userId/note` | Notiz speichern oder mit leerem Text entfernen |
| `GET /v1/creators/:id/exports/members.csv` | CSV mit BOM, Daten in Zürich, Sprache nach `locale`; zweiter Faktor; Prüfprotokoll |
| `GET /v1/creators/:id/exports/content.json` | Seite, Stufen, Produkte, alle Beiträge, Sammlungen, Trinkgeld; zweiter Faktor; Prüfprotokoll |

- Alle Routen nur für das Team; für andere 404. Die Mandantenmatrix kennt alle acht.
- `launch.ts`: `creatorIsMinor` für die Sperre des Postfachs. `posts.ts`: `liveAt` und `PostListFilter` für die Filter.

### Web

- **`components/studio/Studio.tsx`, `Studio.module.css`, `model.ts`:** Navigation (Seitenleiste, Dock, «Mehr»), die neun Bereiche, Dialog zum Mitglied, Export-Knöpfe. CSS aus der Vorlage (Zeilen 294 bis 426 und die Regeln bis 900 px).
- **`components/page/MyArea.tsx`:** Modus `studio`, Adressen per `history.pushState`, Zurück/Vorwärts, Dialoge aus dem Studio, «Erledigen» aus dem Start.
- **`app/studio/[[...bereich]]/page.tsx`:** die Adressen des Studios; `app/mein-bereich/load.ts` lädt für beide Seiten einmal je Aufruf.
- **`CreatorBar.tsx`:** «Studio» ist wählbar.
- **Toast:** Auf dem Handy liegt er im Studio über der unteren Leiste (Vorlage: `bottom: 86px`). Dafür liest der Toast `--toast-bottom`.
- Texte de-CH und en unter `studio.*`.

## Fehler, die beim Prüfen gefunden wurden

1. **Kontrast der Karten «Kommt später»** (Live, Einstellungen): Die Vorlage setzt sie in `#8b8792`, das erreicht auf dem Papierton nicht 4,5 : 1 (axe, WCAG 1.4.3). Sie stehen jetzt wie in Abschnitt 11 in `--muted`. Das Abzeichen «Kommt später» ist für Screenreader verborgen, weil der Titel der Karte es schon sagt.
2. **Name des Knopfs «Notiz schreiben»:** Er hiess für Screenreader «Notiz zu … schreiben» und enthielt damit den sichtbaren Text nicht (axe, WCAG 2.5.3). Er heisst jetzt «Notiz schreiben für …».
3. **Toast über der unteren Leiste:** Auf dem Handy lag der Toast im Studio auf der Leiste. Er sitzt jetzt darüber, wie in der Vorlage.
4. **Alter Test:** `mein-bereich.spec.ts` erwartete «Studio» noch gesperrt. Er erwartet es jetzt wählbar.
5. **Datum und Abstände im Dialog zum Mitglied:** wichen von der Vorlage ab, siehe «Ansichten im Browser».

## Tests

| Bereich | Neue Tests | Ergebnis |
| --- | --- | --- |
| Regeln `studio.test.ts` (Navigation und Dock je Creator-Typ und Funktion, Segmente, Notiz, CSV mit Formelschutz, Monatsbeginn in Zürich) | 14 | Paket domain: 238 von 238 bestanden |
| Datenbank `members.test.ts` (Liste, Segmente, Suche, Cursor über 10’000 Mitglieder, Notizen mit Checks, Zahlen), `platform.test.ts` (Prüfprotokoll ohne Mandantenbezug) | 8 und 1 | Paket db: 203 von 203 bestanden |
| Zugriffsprüfung `access-control.test.ts` (Mitglieder und Zahlen für das Team, nichts für andere, Käufe je Beitrag und Produkt) | 3 | Paket access: 46 von 46 bestanden |
| API `studio.test.ts` (Übersicht, Schalter, Beiträge mit Filter, Mitglieder, Notiz, beide Exporte mit zweitem Faktor und Prüfprotokoll), Mandantenmatrix | 14; Matrix um alle acht Routen erweitert (14 Fälle, dazu eine Notiz in den Daten von Creator A, die keine Probe zeigen darf) | API: 419 von 419 bestanden |
| Web `studio/model.test.ts` (Adressen der Bereiche, Schalter, Vorschau der Notiz, Liste Seite für Seite ohne Doppel, Adressen der Exporte) | 10 | Web: 153 von 153 bestanden |

Alle Pakete zusammen (`pnpm turbo run test lint --concurrency=1`): **1305 Tests, alle bestanden** (dazu ui 63, worker 66, storage 32, cron 26, config 24, email 17, i18n 11, media 7). Lint lief in allen 13 Paketen ohne Befund; Prettier und die Typprüfung von Web ebenso.

- **Nur eingeschaltete Bereiche in der Navigation** (BAUPLAN-Test): Regeln als Tabelle je Creator-Typ und Funktion, dazu die API mit ausgeschaltetem Shop und der Ende-zu-Ende-Test, in dem «Live» und «Community» fehlen und ihre Adressen zum Start führen.
- **Funktionen schalten ohne Datenverlust** (BAUPLAN-Test): API und Ende-zu-Ende: «Beiträge» aus, Bereich und Abschnitt weg, Beitrag in der Datenbank unverändert; wieder an, alles an seiner Stelle.
- **Mitgliederliste mit 10’000 Einträgen** (BAUPLAN-Test): `members.test.ts` legt 10’000 Mitglieder an, viele mit gleichem Beginn, und blättert die ganze Liste mit dem Cursor in 20 Seiten zu 500 durch: jedes Mitglied genau einmal, die neuesten zuerst. Zahlen und Zusammenfassung stimmen mit 10’000 überein. Das Studio holt je 50.
- **Exporte:** CSV mit BOM, Semikolon, Daten in Zürich, Formelschutz und Notiz; JSON mit allen Beiträgen über die erste Seite hinaus (22 im Test). Ohne bestätigten zweiten Faktor 403; beide stehen im Prüfprotokoll.
- **Nichts für Fremde:** Ein fremder Creator bekommt 404, ein Gast 401; ein Nutzer, der nicht Mitglied ist, ist für das Team kein Mitglied (404, keine Notiz). Die Mandantenmatrix findet in keiner Antwort der acht Routen Daten von Creator A.

**Abdeckung** (Ziel für Zahlungs- und Zugriffslogik mindestens 90 %):

| Paket | Anweisungen | Zweige | Funktionen | Zeilen |
| --- | --- | --- | --- | --- |
| access | 99.47 % | 96.64 % | 100 % | 100 % |
| api | 99.06 % | 95.13 % | 99.04 % | 99.61 % |
| db | 98.78 % | 93.93 % | 99.5 % | 98.78 % |
| domain | 98.72 % | 98.16 % | 98.51 % | 98.86 % |
| worker | 98.29 % | 94.23 % | 95.65 % | 98.43 % |
| cron | 99.38 % | 92.59 % | 100 % | 100 % |

**Ende-zu-Ende** (`apps/web/e2e/studio.spec.ts`, bei 390 und 1440 px), lokal nur Chromium:

1. **Navigation:**
   - «Studio» in der Kopfleiste führt nach `/studio` mit dem Titel «Studio · {Name} – Aera». Ohne Postfach und Stream-Werkzeuge fehlen «Community» und «Live».
   - Start mit «–» bei Geld und 0 aktiven Mitgliedern; «Erledigen: Ersten Beitrag veröffentlichen» öffnet den Dialog.
   - Mitglieder, Einnahmen, Auswertungen und Einstellungen; der Titel jedes Bereichs bekommt den Fokus. Bei 390 px über die untere Leiste und «Mehr».
   - Zurück, Vorwärts und Neuladen bleiben im Bereich; `/studio/live` und `/studio/gibt-es-nicht` führen zum Start.
   - «Erledigen: Profilbild und Titelbild» wechselt zur Seite mit Fokus auf dem Titelbild.
2. **Schalter:** «Beiträge» aus und wieder an, der Beitrag bleibt. Kurse und Forum sind gesperrt.
3. **Mitglieder:**
   - 53 Mitglieder, eines gekündigt: «Aktive Mitglieder 52», «50 von 53», «Mehr laden» bis «53 von 53» mit Fokus auf dem ersten neuen Eintrag.
   - Abzeichen «Gekündigt», Suche, «Niemand gefunden», Segment «Gekündigt».
   - Notiz mit 601 Zeichen gibt einen Fehler, dann «Notiz gespeichert.»; bei 390 px liegt der Toast über der unteren Leiste. Nach dem Neuladen steht die Notiz da.
   - Export ohne zweiten Faktor zeigt den Hinweis; mit Authenticator-App lädt der Browser `aera-mitglieder-JJJJ-MM-TT.csv` (Kopfzeile, Zeilen von Ruth und Otto) und die JSON-Datei mit dem Namen der Seite.
4. **Inhalte und Angebote:** «Alle 2», «Veröffentlicht 1», «Entwürfe 1» mit Filtern; der Titel öffnet «Beitrag bearbeiten», «Beitrag schreiben» einen neuen. Stufe bearbeiten und anlegen, «Noch kein Produkt», Trinkgeld von CHF 3 auf CHF 5, auch nach dem Neuladen.

axe im Start, im Dialog «Neuer Beitrag», in Mitglieder, Einnahmen, Auswertungen, Einstellungen, im Dialog zum Mitglied mit Fehler und in Angebote: keine ernsten oder kritischen Befunde, nachdem die Fehler 1 und 2 behoben waren.

**Lauf lokal** (nur Chromium installiert; Firefox und WebKit laufen in der CI):

- **Erster Lauf «Studio» bei 1440 px:** 1 bestanden, 3 **fehlgeschlagen**: zweimal axe (Fehler 1 und 2) und einmal ein Test, der «Mehr» suchte, bevor die Navigation nach dem Schalter neu gezeichnet war. Der Test wartet jetzt auf den Link.
- **Danach «Studio», 390 und 1440 px:** 8 von 8 bestanden, auch nach den Korrekturen an Datum und Dialog.
- **Ganze Suite, 390 und 1440 px:** 112 von 112 bestanden (3,4 min).
- **Fotos** (`pnpm --filter @aera/web report:photos studio`): 2 von 2 bestanden.

**CI** (Lauf 48853376251 auf `236757f`): Job «Lint, types, tests» erfolgreich, mit Formatierung, Lint, Typprüfung, Unit- und Integrationstests, Build, Start der gebauten Dienste und den Ende-zu-Ende-Tests in Chromium, Firefox und WebKit bei 390 und 1440 px.

## Ansichten im Browser (390 und 1440 px)

Die Bilder liegen in `docs/berichte/bilder/12-studio/`. Neu erzeugen mit `pnpm --filter @aera/web report:photos studio`. Die Beispielseite ist «Mira Vale» (Musik, Stufe «Studio-Pass», zwei Beiträge, sechs Mitglieder, eines gekündigt, eines mit Notiz). Bei der Vorlage ist für Mitglieder und den Dialog der Schalter «Beispieldaten» an, damit beide Seiten Zeilen zeigen.

| Ansicht | Bilder |
| --- | --- |
| Start, neben der Vorlage | `start-1440-vorlage-aera.jpg`, `start-390-…` |
| Inhalte, neben der Vorlage | `inhalte-1440-vorlage-aera.jpg`, `inhalte-390-…` |
| Angebote, neben der Vorlage | `angebote-1440-vorlage-aera.jpg`, `angebote-390-…` |
| Mitglieder, neben der Vorlage | `mitglieder-1440-vorlage-aera.jpg`, `mitglieder-390-…` |
| Dialog zum Mitglied, neben der Vorlage | `mitglied-1440-vorlage-aera.jpg`, `mitglied-390-…` |
| Einstellungen, neben der Vorlage | `einstellungen-1440-vorlage-aera.jpg`, `einstellungen-390-…` |
| «Mehr» auf dem Handy, neben der Vorlage | `mehr-390-vorlage-aera.jpg` |
| Einnahmen (Leerzustand) | `einnahmen-1440-aera.jpg`, `einnahmen-390-aera.jpg` |

- **Gleich wie die Vorlage:** Seitenleiste mit Wortmarke und Bereichen, Kopf jedes Bereichs, Kennzahlen-Karten, Tabellen mit Kopfzeile und Abzeichen, Segmente als Pillen, Karten mit Schaltern, bei 390 px die untere Leiste mit vier Punkten und «Mehr» als Blatt von unten.

**Beim Prüfen behoben:**

- **Datum:** Die Liste zeigte «11.12.2026», der Dialog «11. Dezember 2026». Wie in der Vorlage steht jetzt «7. Dez.» in der Liste und «7. Dezember» im Dialog, das Jahr nur, wenn es nicht das laufende ist.
- **Dialog zum Mitglied:** Die Angaben (Stufe, Mitglied seit, Status) folgten nicht den Abständen der Vorlage (`ul.plain` im Dialog). Abstände, Schriftgrösse und Symbole folgen jetzt ihr.

**Abweichungen, alle beabsichtigt:**

1. **Keine Beispieldaten:** Geld, «Letzte Zahlungen», Einnahmen und Auswertungen zeigen die Leerzustände der Vorlage, bis es Zahlungen gibt (Abschnitte 19 bis 23). Der Schalter «Beispieldaten» und «Vorschau zurücksetzen» gibt es nur im Prototyp.
2. **Kein Band «Auszahlung einrichten»** und kein Segment «Zahlung offen», keine Spalte «Bezahlt», kein Export «Zahlungen»: kommen mit Abschnitt 18 bis 23.
3. **Mitglieder ohne Name und Herkunft:** Die erste Spalte zeigt die E-Mail-Adresse (F-46), die Zeile «Herkunft» im Dialog fehlt (F-48).
4. **Einstellungen:** «Adresse» statt Domain-Formular (Abschnitt 17), Kurse und Forum «Kommt später» (F-03), keine Aktionen (F-04), dazu die Karte «Konto».
5. **Lange Test-Adressen** brechen bei 390 px in der Mitgliederliste mitten im Wort um; echte Adressen sind meist kürzer. Die Vorlage hat dort Namen.
6. **Sammlungen** (nicht in der Vorlage, aus Abschnitt 10): Bei 390 px steht der Knopf der Karte unter ihrem Untertitel statt daneben.

## Entscheidungen in diesem Abschnitt

Keine davon greift einer offenen Frage vor; jede lässt sich ändern.

- **Studio als Modus mit eigenen Adressen:** Die Vorlage schaltet das Studio in derselben Ansicht um. Aera tut das auch, gibt jedem Bereich aber eine Adresse, damit Zurück, Neuladen und Lesezeichen funktionieren.
- **Mitglieder:** alle, die eine Stufe halten oder hielten. Status «Aktiv» oder «Gekündigt»; ist die Stufe gelöscht, steht «Gelöschte Stufe» da.
- **«Neu, 30 Tage»** zählt ab dem Beginn der ersten Stufe. «Neue Mitglieder im …» zählt ab dem Monatsbeginn in Zürich.
- **Export:** Daten in Zürich als `JJJJ-MM-TT`, BOM für Tabellenprogramme, Semikolon, Formelschutz. Die Schlüssel des JSON-Exports sind englisch, damit Werkzeuge sie lesen können. Beide Exporte stehen im Prüfprotokoll.
- **Exporte und zweiter Faktor:** Ohne bestätigten zweiten Faktor zeigen die Knöpfe einen Hinweis mit Weg zu `/konto/sicherheit` statt eines Fehlers.
- **«Erledigen» im Start:** Aufgaben mit Dialog (Beitrag, Stufe, Zustimmung) öffnen ihn im Studio; «Profilbild und Titelbild» wechselt zur Seite und gibt dem Titelbild den Fokus.
- **Konto-Karte:** Unter «Einstellungen» führen «Sicherheit» und «Benachrichtigungen» zu den Konto-Seiten (BAUPLAN aus Abschnitt 10). Die Vorlage hat dafür keine Karte; abgeleitet nach F-06.

## Was nicht gebaut ist, und warum

- **Domain (Formular):** kommt mit Abschnitt 17. «Adresse» zeigt die Adresse aus dem Onboarding mit «Link kopieren».
- **Band «Auszahlung einrichten», Fristen fehlgeschlagener Zahlungen, Segment «Zahlung offen», Export «Zahlungen», Spalte «Bezahlt»:** kommen mit den Zahlungen (Abschnitte 18 bis 23).
- **Spalten «Name» und «Herkunft» bei den Mitgliedern:** Konten haben nur eine E-Mail-Adresse; der Anzeigename, den F-46 vorschlägt, ist nicht entschieden. Die Herkunft hängt an der Herkunftsmessung (W-3, F-48). Bis dahin zeigt die Liste die E-Mail-Adresse.
- **Aktionen (Rabattcodes):** ausgeblendet bis Stufe 2 (F-04).
- **Kurse und Forum:** nicht schaltbar, «Kommt später» (F-03).
- **Postfach und Live:** vorgemerkt bzw. «Kommt später», bis ihre Abschnitte kommen.
- **Schalter «Im Entdeckungs-Feed zeigen»:** kommt mit Abschnitt 13.
- **Team mit Rollen, Anbindungen, API und Webhooks:** «Kommt später» wie in der Vorlage.

## Was offen bleibt

- F-46 (Anzeigename für Fans) und F-48 (Herkunftsmessung) sind weiter offen; beide betreffen jetzt auch die Mitgliederliste. In `docs/OFFENE-FRAGEN.md` nachgetragen.
- Geld-Kennzahlen, «Letzte Zahlungen», Einnahmen und Auswertungen füllen sich mit den Abschnitten 19 bis 23.
