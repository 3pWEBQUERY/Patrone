# Baubericht Abschnitt 13: Startseite und Entdeckungs-Feed

**Datum:** 12.12.2026
**Stand:** fertig. Die Startseite `/` ist nach der Vorlage gebaut, ebenso die Seite `/entdecken`, die Karte «Entdecken» im Studio und «Persönliche Empfehlung» im Konto. Alles ist lokal geprüft. Lighthouse auf dem Handy-Profil: Barrierefreiheit und SEO je 100. Der LCP der Startseite liegt bei 2,8 bis 3,0 s; das Ziel von 2,5 s in der PRD gilt für die Creator-Seite (siehe «Lighthouse»). CI: siehe unten.

Gebaut nach den Antworten auf F-01 (Bilder, Audio, Beispielgeschichten), F-28 (Gebührenrechner) und F-29 (Entdeckungs-Feed, ohne Sichtung). Der Entscheid für einen plattformweiten Feed (F-02) geht der PRD vor (Nicht-Ziele, Leitsatz 5). Der Abschnitt ging in diese Commits:

| Teil | Commit | Inhalt |
| --- | --- | --- |
| Plan | `a516134` | Antworten auf F-01, F-13, F-28 und F-29; Plan für 13 und 20a |
| 1 | `7813ad2` | Regeln, Konfiguration des Rechners, Migration, db-Modul `discovery` |
| 2 | `fb70dd2` | API: Feed, Profil-Vorschau, Merkliste, Empfehlung, Studio |
| 3a, 3b | `8354e31` | Startseite nach der Vorlage, mit dem Feed |
| 3c | `b7cb8fd` | `/entdecken`, Studio «Entdecken», Konto «Persönliche Empfehlung», Browser-Tests |
| – | `5d39c6a` | Typen im Test der Textkataloge (die CI auf `8354e31` war rot, siehe «CI») |
| 4 | dieser | Fotos, Lighthouse, Überschriften im Feed, ein API-Test, F-68, Bericht |

## Kurz

- **Startseite `/`** wie die Vorlage: Hero-Film mit vier Geschichten, Laufband, Community, «Für Creator», «Sechs Wege, bezahlt zu werden», Hörclub mit Audio, Mitgliedschafts-Pass, Gebührenrechner, «Creator entdecken», Schluss und Fusszeile.
  - Geschichten, Porträts, Hörclub und Pass tragen sichtbar «Beispiel» (F-01). Die Fusszeile sagt: «Mit «Beispiel» markierte Profile sind erfunden.»
  - Bilder und Audio liegen im Projekt (`apps/web/public/beispiele/`), die Schriften ebenfalls.
- **Gebührenrechner:** Er rechnet in Ganzzahlen mit dem Satz aus der Konfiguration (`PLATFORM_FEE_BPS`) und vergleicht wie die Vorlage mit «10 % Plattformgebühr» (`FEE_COMPARISON_BPS`, Startwert 1000). Patreon mit Quelle und Datum erscheint, sobald `FEE_COMPARISON_NAME`, `…_SOURCE_URL` und `…_AS_OF` eingetragen sind (F-28).
- **Feed (F-29):**
  - Im Feed erscheint jede veröffentlichte Seite, ohne Sichtung, wenn sie sich nicht ausgetragen hat, Seite und Inhaber nicht gesperrt sind, das Konto nicht gelöscht ist und der Inhaber mindestens 18 ist.
  - Ohne Einwilligung gilt «zuletzt aktiv zuerst»: zuerst nach dem neuesten öffentlichen Beitrag, dann nach der Veröffentlichung.
  - Mit Einwilligung (F-08) gilt die persönliche Empfehlung. Sie nutzt nur angesehene Profile, gewählte Kategorien, die Merkliste, eigene Mitgliedschaften und «Wer X hat, hat oft auch Y» von Personen mit Einwilligung. Nachrichten und Beträge nutzt sie nie. «Gefolgte Creator» kommen erst mit F-41.
  - Karten, Suche, Kategorien (die Creator-Typen; «Etwas anderes» nur unter «Alle») und Profil-Vorschau mit dem neuesten öffentlichen Beitrag. Die Vorschau entscheidet die eine Zugriffsprüfung.
  - Merkliste: ohne Konto auf dem Gerät; mit Konto auf dem Server, wohin sie bei der Anmeldung übernommen wird.
- **Seite `/entdecken`:** Suche, Kategorien und «Mehr laden». Filter und Suche stehen in der Adresse. «Alle ansehen» auf der Startseite führt dorthin, mit der Suche.
- **Studio › Einstellungen › «Entdecken»:** Schalter «Im Entdecken-Feed zeigen» und freiwilliger Ort.
- **Konto › Daten › «Persönliche Empfehlung»:** einschalten (das ist die Einwilligung aus F-08), «Verlauf löschen» und ausschalten. Ausschalten löscht, was der Feed gelernt hat.

## Was gebaut ist

### Regeln (`packages/domain/src/discovery/discovery.ts`)

- `listingProblem`: warum eine Seite nicht im Feed steht (Entwurf, ausgetragen, gesperrt, Konto gelöscht, unter 18). Volljährig ab dem 18. Geburtstag, in der Zeitzone der Plattform.
- `compareRecent`: «zuletzt aktiv zuerst».
- `recommend` und `categoryWeights`:
  - Gewichte: eine Ansicht oder ein Filter zählt einfach, ein gemerkter Creator doppelt, eine Mitgliedschaft dreifach, jeweils mit Obergrenze.
  - Unbekannte Creator kommen zuerst, gemerkte und eigene danach. Bei gleicher Punktzahl gilt «zuletzt aktiv zuerst»; ohne Signal ist die Reihenfolge also dieselbe wie ohne Einwilligung.
- `feeExample`: Rechnung des Gebührenrechners in der kleinsten Einheit, kaufmännisch gerundet.
- Konfiguration (`packages/config`): `FEE_COMPARISON_BPS`, dazu `FEE_COMPARISON_NAME`, `…_SOURCE_URL` und `…_AS_OF`, alle drei oder keiner.

### Datenmodell (Migration `20261212200000_entdecken`)

- `pages.discoverable` (Startwert ja) und `pages.city` (eine Zeile, höchstens 60 Zeichen).
- `watchlist_entries`: die Merkliste mit Konto. Sie wird mit dem Konto gelöscht und steht im Datenexport.
- `discovery_signals`: angesehene Profile und gewählte Kategorien.
  - Ein Trigger lehnt jedes Schreiben ohne Einwilligung ab, auch in reinem SQL.
  - Eine Zeile wird nie geändert und nennt genau ein Ziel.
  - Gelöscht wird beim Widerruf, mit «Verlauf löschen» und mit dem Konto.
- db-Modul `discovery`:
  - gelistete Seiten mit Suche (Name, Kurzbeschreibung, Ort und Name der Kategorie; Platzhalter gelten wörtlich) und Blättern per `offset`;
  - Karte und Vorschau;
  - Merkliste;
  - Signale, nur die neuesten.
- «Wer X hat, hat oft auch Y» zählt in `fans.ts` nur Personen mit Einwilligung. Gelesen wird es über die Zugriffsprüfung (`access.chosenTogether`), weil Mitgliedschaften in `entitlements` stehen.

### API

- `GET /v1/discover`: Feed mit `q`, `category`, `limit` und `offset`. Die Antwort sagt mit `personal`, ob die Reihenfolge die Empfehlung ist.
- `GET /v1/discover/profiles/:address`: Karte, «Über mich» und der neueste Beitrag, den ein Gast lesen darf, wie `canAccess` entscheidet. Mit dabei sind nur Titel, Art, Datum und ein Auszug aus dem Teil über der Markierung (höchstens 280 Zeichen, an einem Wort geschnitten).
- `GET /v1/discover/cards`: Karten für die Merkliste auf dem Gerät.
- `/v1/me/watchlist`: lesen, merken, entfernen, die Merkliste vom Gerät übernehmen.
- `/v1/me/recommendation`:
  - ein- und ausschalten;
  - `DELETE …/history`;
  - `POST …/signals`. Ohne Einwilligung antwortet es mit `{ kept: false }` und speichert nichts.
  - Der Widerruf beendet auch die Messung im Onboarding.
- Studio: `city` und `discoverable` im PATCH der Seite.
- Bilder auf Karten nur, wenn sie geprüft und nicht gelöscht sind.
- Mandantenmatrix: Einträge für jede neue Route.

### Web

- **Startseite** (`components/home/`): `Film`, `Sections`, `Calculator`, `Shell` (Kopfleiste, Menü, Fusszeile), `HomeDialogs`, `examples.ts`, `motion.ts`.
  - Die Uhr des Films ist wie in der Vorlage eine Skript-Animation. Jeder Balken der Geschichten ist ein Ziel von 24 px.
  - Die Beispielprofile sind über ihren sichtbaren Text benannt, dazu kommt ein versteckter Hinweis «Beispiel».
  - Bei «weniger Bewegung» ruhen Film und Eintritts-Animationen.
- **Feed** (`components/discover/`): `Feed` (Startseite und `/entdecken`), `ProfileView`, `WatchlistDialog`, `deviceWatchlist` (localStorage `aera-merkliste`, nur Ids, höchstens 100) und `RecommendationSetting`.
  - Das Öffnen eines Profils und die Wahl einer Kategorie senden mit Einwilligung ein Signal.
  - Die Merkliste vom Gerät wird übernommen, sobald eine angemeldete Person die Startseite oder `/entdecken` besucht.
- **Studio:** Karte «Entdecken» unter Einstellungen.
- **Konto › Daten:** Karte «Persönliche Empfehlung» (`#empfehlung`).

## Fehler, die beim Prüfen gefunden wurden

1. **Die CI auf `8354e31` war rot.** Der Test der Textkataloge kannte keine Listen (`home.ticker.words`, `home.ways.list`), und `tsc` lehnte die Umwandlung ab (TS2352). Behoben in `5d39c6a`: Der Typ `Node` des Tests kennt jetzt Listen. Lokal liefen nur die Tests, nicht `typecheck` über das ganze Repository; das war mein Fehler.
2. **Doppelter Text und doppelte Linie in der Konto-Karte.** Der Schalter trug denselben Text wie der Titel der Karte, und über «Verlauf» lagen zwei Linien. Gefunden beim Ansehen der Fotos. Der Schalter heisst jetzt «Passende Creator empfehlen»; die Zeile beginnt mit «Verlauf», die zweite Linie ist weg.
3. **Reihenfolge der Überschriften auf `/entdecken`.** Die Karten trugen `h3` direkt unter dem `h1` der Seite. Lighthouse meldete `heading-order`, Barrierefreiheit 98. Die Karten sind jetzt `h2` unter dem `h1` von `/entdecken` und bleiben `h3` unter dem `h2` des Abschnitts auf der Startseite. Danach Barrierefreiheit 100.
4. **Der Fotobericht fand das Anmeldeformular nicht.** Er meldete den Leser im Kontext des schon angemeldeten Creators an, und `/start` leitete weiter. Das war ein Fehler im Fotobericht; er nutzt jetzt einen eigenen Kontext.
5. **Ungeprüfte Zeile in der API:** Dass eine eigene Mitgliedschaft die Empfehlung beeinflusst, prüfte nur das Paket domain, nicht der Weg über die API (Abdeckung von `apps/api/src/discover.ts`: 83 % der Zweige). Neuer API-Test: Ohne Einwilligung ändert eine Mitgliedschaft nichts. Mit Einwilligung kommt die Seite nach den unbekannten, und ihre Kategorie zieht auch dann, wenn die Suche sie selbst nicht findet.

## Tests

| Bereich | Testfälle neu in diesem Abschnitt | Ergebnis |
| --- | --- | --- |
| Regeln `discovery/discovery.test.ts`: wer erscheint, ab dem 18. Geburtstag, Reihenfolge, Empfehlung, Rechner; **Eigenschaftstest** mit fast-check: die Reihenfolge hängt nur von den Kandidaten und den freigegebenen Signalen ab | 19 | domain: 456 von 456 bestanden |
| Konfiguration `FEE_COMPARISON_*` (Startwert 10 %, Name, Quelle und Datum nur zusammen) | 1, dazu Prüfungen in bestehenden Fällen | config: 46 von 46 bestanden |
| Zugriffsprüfung `chosenTogether` (nur für eine angemeldete Person; gezählt werden nur Personen mit Einwilligung, siehe db) | 1 | access: 65 von 65 bestanden |
| Datenbank `discovery.test.ts`: wer erscheint, Bilder, Suche, Merkliste, Signale nur mit Einwilligung (auch in reinem SQL abgelehnt), Löschen beim Widerruf und mit dem Konto, Ort; Widerruf in `onboarding.test.ts` | 22 und 1 | db: 452 von 452 bestanden |
| API `discover.test.ts`: Feed, Blättern, Suche, Vorschau mit **Rohantwort ohne Gesperrtes**, Merkliste, Empfehlung, Studio | 15 (einer neu in Teil 4) | `discover.test.ts` 15 von 15 bestanden; ganze API siehe unten |
| Mandantenmatrix mit den neuen Routen | ja | Teil der API-Suite |
| Web `discover/model.test.ts` (Adressen, Karte, Merkliste auf dem Gerät) und `home/calculator.test.ts` (Zahlen der Vorlage, Sätze aus der Konfiguration) | 6 und 4 | web: 266 von 266 bestanden |
| Textkataloge (gleiche Schlüssel in de-CH und en, auch in Listen) | 0 (Typ korrigiert) | i18n: 11 von 11 bestanden |

**Was die BAUPLAN-Tests verlangen:**

- **Ausgetragene, unveröffentlichte und gesperrte Seiten erscheinen nicht:** db «lists published pages of adults and nothing else» und API «lists live pages of adults, and nothing locked, opted out or a draft». Dazu im Browser: Austragen im Studio lässt die Seite verschwinden.
- **Ohne Einwilligung keine Verhaltensdaten, und die Reihenfolge hängt von keinem Verlauf ab:** db «keeps nothing without consent» und «refuses a signal without consent even in plain SQL»; API «keeps nothing and orders as for everyone without consent» und der neue Fall mit Mitgliedschaft.
- **Die Empfehlung nutzt nur freigegebene Signale (Eigenschaftstest):** domain «depends on nothing but the candidates and the allowed signals».
- **Die Profil-Vorschau enthält nichts Gesperrtes (Rohantwort):** API «shows the card, «Über mich» and the newest post a guest may read». Die Rohantwort enthält den Text unter der Markierung und die Beiträge für Mitglieder nicht.
- **axe, Fotos, Lighthouse auf dem Handy-Profil:** siehe unten.

**Lauf über alle Pakete ausser storage** (`turbo run test --force --continue`), gegen Postgres und Redis ausserhalb von Docker. Docker läuft auf diesem Rechner nicht mehr, also fehlen Speicher (SeaweedFS) und Virenprüfung (ClamAV); siehe Bericht 21.

- **Bestanden:** media 7, config 46, email 70, payments 119 (**2 übersprungen**, die Sandbox-Tests ohne Schlüssel, F-26), web 266, ui 63, domain 456, access 65, db 452, i18n 11.
- **cron: 3 Testdateien fehlgeschlagen** (23 Tests übersprungen). Sie brauchen den Speicher: `connect ECONNREFUSED 127.0.0.1:8333`.
- **worker: 3 von 223 fehlgeschlagen** (39 übersprungen): die Virenprüfung in `clamd.test.ts`. Dazu brechen `media.test.ts` und `data-export.test.ts` ab, weil der Speicher fehlt.
- **API: 2 von 741 fehlgeschlagen** (39 übersprungen): zwei Fälle der Mandantenmatrix zu `GET`/`HEAD …/media/:mediaId/files/:variant`. Die Route antwortet 500, weil der Speicher fehlt. Dazu brechen `library.test.ts` und `media.test.ts` ab. `discover.test.ts` und die übrigen Fälle der Matrix sind bestanden.
- Keiner dieser Fehler betrifft Code dieses Abschnitts. Die CI auf GitHub hat Speicher und Virenprüfung (siehe «CI»).

**Abdeckung der Dateien dieses Abschnitts** (Anweisungen / Zweige / Funktionen / Zeilen):

| Datei | Anweisungen | Zweige | Funktionen | Zeilen |
| --- | --- | --- | --- | --- |
| domain `discovery/discovery.ts` | 100 % | 96.15 % | 100 % | 100 % |
| db `discovery.ts` | 95 % | 91.66 % | 100 % | 96.82 % |
| db `fans.ts` | 100 % | 100 % | 100 % | 100 % |
| access `access-control.ts` | 99.57 % | 98.51 % | 100 % | 100 % |
| API `routes/discover.ts` (ganze Suite) | 99.15 % | 98.07 % | 100 % | 100 % |
| API `discover.ts` (nur `discover.test.ts`, mit dem neuen Fall) | 98.18 % | 79.16 % | 100 % | 100 % |

- db `discovery.ts`: Offen sind nur die Zeilen für den Fall, dass die Einwilligung zwischen Prüfung und Schreiben widerrufen wird (Trigger, Zeilen 341–342).
- API `discover.ts`: In der ganzen Suite lag die Datei vor dem neuen Fall bei 96.36 / 83.33 / 88.88 / 97.87. Mit dem neuen Fall ist jede Zeile ausgeführt. Offen sind nur Rückfälle: eine Karte ohne Bild, eine leere Suche nach Kategorien und eine Seite, die die Empfehlung nicht kennt. Gemessen habe ich nur mit `discover.test.ts`, weil die ganze Suite ohne Speicher keinen Bericht schreibt. Die Datei ordnet den Feed und entscheidet weder über Geld noch über Zugriff.
- db `privacy.ts` liegt bei 89.47 % der Funktionen. Offen sind zwei Abbildungen aus Abschnitt 15 (Zustimmungen und Käufe in der Liste der genannten Creator, Zeilen 361–362). Dieser Abschnitt hat dort die Merkliste ergänzt, und die ist geprüft.
- Paket insgesamt: domain 99.36 / 98.11 / 99 / 99.49, db 98.33 / 95.13 / 98.81 / 98.65, access 99.26 / 97.43 / 100 / 100.

**Ende-zu-Ende** (`apps/web/e2e/entdecken.spec.ts`, bei 390 und 1440 px, Chromium):

1. Ein Gast findet eine Seite über `/entdecken?suche=`. Er öffnet die Vorschau mit «Seite öffnen» und dem öffentlichen Beitrag, merkt die Seite auf dem Gerät und findet sie in der Merkliste der Fusszeile. Nach der Anmeldung steht sie in der Merkliste des Kontos, und auf dem Gerät ist sie gelöscht.
2. Im Studio austragen: Die Seite verschwindet aus dem Feed. Ort «  Zürich  » speichern: Die Karte zeigt «Musik, Zürich». Wieder eintragen, neu laden: Alles bleibt.
3. Konto: Die Empfehlung einschalten. `/entdecken` sagt «Sortiert nach deiner persönlichen Empfehlung.», und das Öffnen eines Profils sendet ein Signal. «Verlauf löschen» und Ausschalten: Gelerntes ist gelöscht, und es gilt wieder «Zuletzt aktive Creator zuerst.».
4. Startseite: Bereich «Creator entdecken», Suche, «Alle ansehen» mit der Suche, Hinweis in der Fusszeile.

axe prüft Startseite, `/entdecken`, Vorschau, Merkliste, Studio-Karte und Konto-Karte, ohne blockierenden Befund.

**Läufe:**

- `entdecken.spec.ts`: 8 von 8 bestanden, zweimal, auch nach der Textänderung in der Konto-Karte.
- Nach der Korrektur der Überschriften (Fehler 3): 8 von 8 bestanden.
- **Fotos** (`pnpm --filter @aera/web report:photos entdecken`): Der erste Lauf ist **fehlgeschlagen** (Fehler 4), danach 2 von 2 bestanden.
- `next build`: erfolgreich; `/entdecken` und `/konto/daten` sind dynamisch.
- Typen, Lint und Format über das ganze Repository: ohne Befund.

## Lighthouse (Handy-Profil)

Lighthouse 12.8.2 gegen den Produktions-Build (`next start`) und die lokale API, Kategorien Leistung, Barrierefreiheit, Best Practices und SEO. «simuliert» ist Lighthouses gerechnete Drosselung, «devtools» die echte Drosselung im Browser. Gemessen nach der Korrektur der Überschriften:

| Seite | Lauf | Leistung | Barrierefreiheit | Best Practices | SEO | LCP | FCP | TBT | CLS |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `/` | simuliert, 3 Läufe | 93 / 94 / 94 | 100 | 96 | 100 | 3,0 / 2,9 / 2,8 s | 1,8 s | 60–70 ms | 0,003 |
| `/` | devtools | 92 | 100 | 96 | 100 | 3,0 s | 1,8 s | 150 ms | 0,014 |
| `/entdecken` | simuliert, 3 Läufe | 95 / 93 / 95 | 100 | 96 | 100 | 2,4 / 3,0 / 2,8 s | 1,8 s | 50–160 ms | 0,016 |
| `/entdecken` | devtools | 95 | 100 | 96 | 100 | 1,6 s | 1,6 s | 240 ms | 0,016 |

- **Best Practices 96:** Es fehlt ein Favicon (`/favicon.ico` antwortet 404). Keine Vorlage hat eines, also ist es neu als **F-68** eingetragen, mit Vorschlag. Erfunden habe ich kein Symbol.
- **LCP der Startseite:**
  - Das grösste Element ist mit echter Drosselung die Zeile unter dem Film (Name der Geschichte), simuliert die Titelzeile des Films.
  - Beide erscheinen mit der Eintritts-Animation der Vorlage: Titelzeilen nach 350 ms plus 90 ms je Zeile, Dauer 1 s; die Zeile unter dem Film nach 0,95 s, Dauer 0,8 s. Ich habe die Regeln mit der Vorlage verglichen; sie sind gleich.
  - Dazu kommen die Schriften: Sie werden erst nach dem CSS angefragt (mit devtools-Drosselung bei 1,7 s) und sind bei 2,9 bis 3,3 s geladen.
- **Ziel der PRD:** «Grösstes Element sichtbar in unter 2,5 Sekunden auf dem Handy» gilt für die Creator-Seite (PRD Abschnitt 12, «Ladezeit Creator-Seite»), nicht für die Startseite. Die Creator-Seite misst die Prüfung der Qualität am Ende von Stufe 1.
- **Hebel, nicht gebaut:** Die zwei Schriftdateien (Instrument Sans, Instrument Serif kursiv) liessen sich vorab laden (`preload`). Das betrifft jede Seite, auch die Creator-Seite. Es gehört deshalb in die Messung der Creator-Seite, nicht in diesen Abschnitt. Die Animation der Vorlage kürze ich nicht.

## Ansichten im Browser (390 und 1440 px)

Die Bilder liegen in `docs/berichte/bilder/13-entdecken/`. Neu erzeugen mit `pnpm --filter @aera/web report:photos entdecken`. Wo die Vorlage die Ansicht hat, steht sie links und Aera rechts (`…-vorlage-aera.jpg`). Der Fotobericht schaltet die Bewegung aus («weniger Bewegung»), damit Film und Eintritte stillstehen. Beispiel ist eine veröffentlichte Musik-Seite mit einem öffentlichen Beitrag «Erster Ton».

| Ansicht | Bilder |
| --- | --- |
| Startseite oben: Kopfleiste und Film | `startseite-oben-{390,1440}-vorlage-aera.jpg` |
| Community | `startseite-community-{390,1440}-vorlage-aera.jpg` |
| Für Creator | `startseite-fuer-creator-{390,1440}-vorlage-aera.jpg` |
| Mitgliedschafts-Pass | `startseite-mitgliedschaft-{390,1440}-vorlage-aera.jpg` |
| Gebührenrechner | `startseite-preise-{390,1440}-vorlage-aera.jpg` |
| Creator entdecken | `startseite-entdecken-{390,1440}-vorlage-aera.jpg` |
| Profil-Vorschau | `profil-{390,1440}-vorlage-aera.jpg` |
| Merkliste | `merkliste-{390,1440}-vorlage-aera.jpg` |
| `/entdecken` | `entdecken-{390,1440}-aera.jpg` |
| `/entdecken` mit persönlicher Empfehlung | `entdecken-empfehlung-{390,1440}-aera.jpg` |
| Studio › Einstellungen › Entdecken | `studio-entdecken-{390,1440}-aera.jpg` |
| Konto › Daten › Persönliche Empfehlung | `konto-empfehlung-{390,1440}-aera.jpg` |

- **Startseite:** Aufbau, Schriften, Abstände, Farben und Texte entsprechen der Vorlage, bei beiden Breiten.
- **Karten im Feed:**
  - Echte Seiten ohne Bild zeigen ein Platzhalterbild mit den Balken der Wortmarke. Die Vorlage hat nur Beispielprofile mit Fotos.
  - Es gibt 7 Kategorien statt 4, nämlich die Creator-Typen (F-29).
  - Die Startseite zeigt 8 Karten statt 4, darunter «Alle ansehen».
  - Die Testseiten haben keine Kurzbeschreibung, darum fehlt die Zeile unter dem Namen. Die Namen enthalten eine Zufallsfolge («Mara mxkq…»), weil jeder Lauf eigene Seiten anlegt.
- **Profil-Vorschau:** Aufbau wie in der Vorlage, mit dem echten öffentlichen Beitrag und seinem Auszug. Neu ist «Seite öffnen» (schwarz); «Profil merken» ist umrandet. Die Vorlage hat nur «Profil merken», schwarz, und führt nirgends zu einer Seite.
- **Merkliste:** wie in der Vorlage. Ohne Konto steht zusätzlich der Hinweis «Ohne Konto bleibt …», dass die Liste auf diesem Gerät liegt.
- **`/entdecken`, Studio-Karte, Konto-Karte:** ohne Vorlage (F-06). Sie nehmen Titel, Chips, Karten und Schalter aus den Bauteilen der Vorlagen.

## Entscheidungen in diesem Abschnitt

Keine davon greift einer offenen Frage vor; jede lässt sich ändern.

- **Signale per POST:** Das Web meldet ein geöffnetes Profil oder eine gewählte Kategorie selbst. Der Feed liest dabei nicht mit. Ohne Einwilligung speichert die API nichts und sagt das (`kept: false`).
- **Ein Widerruf beendet auch die Messung im Onboarding**, weil F-08 dieselbe Einwilligung für beides vorsieht.
- **Blättern per `offset`** mit «Mehr laden», weil die persönliche Reihenfolge nicht stabil nach einem Schlüssel sortiert.
- **Auszug der Vorschau** aus dem Teil über der Markierung (`freeBody`), höchstens 280 Zeichen. Den Teil darunter liefert der Server nie aus.
- **Merkliste übernehmen** beim Besuch der Startseite oder von `/entdecken` nach der Anmeldung, nicht im Anmeldeablauf selbst. So bleibt die Anmeldung unabhängig vom Feed.
- **Texte ohne Vorlage** (F-06, F-27): `/entdecken`, die Karten im Studio und im Konto, die Hinweise in Merkliste und Fusszeile, alle englischen Texte.

## Abweichungen von der Vorlage

Geplant (siehe BAUPLAN):

- Profil-Vorschau mit «Seite öffnen».
- «Studio eröffnen», «Meine Seite gestalten» und «Seite erstellen» führen ins Onboarding, «Mein Studio» ins Studio. Im Prototyp speichern die Dialoge im Browser.
- Die Abstimmung im Hörclub gilt nur für die Sitzung. Der Prototyp hat dafür schon den Text.
- Der Rechner vergleicht mit «10 % Plattformgebühr», bis Patreon mit Quelle und Datum eingetragen ist (F-28).

Dazu beim Bau:

- **«Creator» in der Kopfleiste** führt zu `/entdecken`, statt auf der Startseite zu springen.
- **Fusszeile** mit dem Hinweis auf die Beispiele (F-01).
- **«Alle ansehen»** unter dem Feed der Startseite (F-29).
- **Die Dialoge der Startseite öffnen sich ohne Animation.** Sie sind ein natives `<dialog>` mit `showModal()`; Fokus und Escape übernimmt der Browser.
- **Rechner:** Die sichtbaren Zahlen zählen wie in der Vorlage hoch. Eine unsichtbare Live-Region sagt zusätzlich die Endwerte an.
- **Balken der Geschichten** mit Zielen von 24 px (WCAG 2.5.8), sichtbar gleich dünn wie in der Vorlage.
- **Kopfleiste über dem Film** mit leichtem Textschatten, damit der Kontrast auf jedem Bild reicht. axe meldet bei der fixierten Kopfleiste einen Kontrastfehler, der nicht stimmt: Es misst gegen den hellen Grund der Seite statt gegen das Bild. Gemessen habe ich auf dem Bild: am niedrigsten 4,5:1 bei «Ressourcen», sonst mindestens 7,3:1; die Wortmarke bei 390 px 5,3:1.
- **Beispielprofile** sind über ihren sichtbaren Text benannt, mit dem Hinweis «Beispiel» für Screenreader.
- **«Live mit Ticket»** steht wie in der Vorlage unter «Sechs Wege» als Beispiel, obwohl Live erst mit Stufe 3 kommt. Die Seite sagt «Die Preise sind Beispiele.», nicht aber, dass es Live noch nicht gibt. Siehe «Was offen bleibt».

## Was nicht gebaut ist, und warum

- **«Gefolgte Creator» in der Empfehlung:** erst mit F-41 (die kostenlose Stufe ist aus, es gibt keine Follows).
- **Seiten im Auslaufen (F-13):** Die Regel, dass sie nicht im Feed erscheinen, kommt mit Abschnitt 20a, zusammen mit dem Auslaufen selbst.
- **Favicon und App-Symbol:** offen als F-68.
- **Schriften vorab laden:** siehe «Lighthouse».

## Was offen bleibt

- **F-68** Favicon und App-Symbol, vor dem Livegang.
- **F-28:** Quelle und Datum für den Vergleich mit Patreon. Die Seite von Patreon war aus der Bauumgebung nicht erreichbar.
- **«Live mit Ticket» auf der Startseite:** Soll der Weg stehen bleiben, bis Live gebaut ist (Stufe 3), oder einen Hinweis «bald» bekommen? Die Vorlage zeigt ihn ohne Hinweis; ich habe ihn so gelassen.
- **LCP der Creator-Seite** mit der Prüfung der Qualität am Ende von Stufe 1, dabei die Schriften vorab laden.
- **Docker auf diesem Rechner:** Speicher und Virenprüfung fehlen für die Tests von cron, worker und API (siehe «Tests»).

## CI

- Lauf 49029902090 auf `8354e31` (Teil 3b): **fehlgeschlagen**, `typecheck` im Paket i18n (Fehler 1).
- Lauf 49031123215 auf `b7cb8fd` (Teil 3c): **abgebrochen**, weil `5d39c6a` gleich darauf folgte.
- Lauf 49031292945 auf `5d39c6a`: siehe Nachtrag.

### Nachtrag CI

- Lauf 49031292945 auf `5d39c6a`: **abgebrochen**, weil `8f4b988` folgte.
- Lauf 49033173264 auf `8f4b988`: **abgebrochen an der Zeitgrenze von 40 Minuten.** Bis dahin waren Typen, Lint und alle Unit-Tests grün und 414 von 498 Ende-zu-Ende-Fällen grün. Kein Fall war rot, die Zeit reichte nicht für alle drei Browser nacheinander.
- Deshalb `29d8454`: Die Ende-zu-Ende-Tests laufen jetzt in einem eigenen Job je Browser, nach dem Job «Lint, types, tests».
- Lauf 49037427732 auf `29d8454`: **grün** in 21 Minuten 51 Sekunden.
  - «Lint, types, tests»: grün in 5 Min. 48 s (unter anderem API 742, db 465, domain 470, web 266).
  - Chromium: 166 grün (10,3 Min.).
  - Firefox: 156 grün, 10 übersprungen (11,6 Min.).
  - Webkit: 156 grün, 10 übersprungen (14,3 Min.).
  - In Firefox und Webkit übersprungen sind wie bisher zwei Arten von Fällen: der virtuelle Passkey-Authenticator, den es nur in Chromium gibt, und Seiten unter eigenem Host. Nur Chromium löst jeden Namen unter `localhost` selbst auf; die anderen bräuchten Einträge in `/etc/hosts`.
