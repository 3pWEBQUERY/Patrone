# Baubericht Abschnitt 9: Vorschau hinter Milchglas

**Datum:** 11.12.2026
**Stand:** gebaut, lokal und in CI geprüft. Kein Haltepunkt; weiter mit Abschnitt 10.

## Kurz

- **Gesperrtes macht neugierig, ohne dass der Server es ausliefert** (I-3, M-1 bis M-9, M-11, M-12):
  - Text wie in Abschnitt 8: der freie Teil bis zur Marke, darunter Platzhalterzeilen in der Länge des Rests.
  - **Bilder** zeigt die Fan-Ansicht nur in der stark weichgezeichneten Kleinfassung, die der Worker seit Abschnitt 4 erzeugt (M-3). Das Original verlässt den Server nicht.
  - **Galerien:** höchstens drei Kacheln, die letzte mit «+N» (M-5). Welche Bilder frei sind, bestimmt der Creator je Datei (V-4, Abschnitt 8).
  - **Video und Audio:** Kachel mit Symbol und **Dauer**, die der Worker jetzt aus der Datei liest (M-4). Standbild und freier Ausschnitt fehlen noch (F-45).
  - **Dateien:** Name, Grösse und Typ oder nur «Gesperrte Datei», ohne Download (M-6).
- **Einstellungen (M-7):**
  - **Je Seite:** im Dialog «Milchglas», erreichbar über «Milchglas einstellen» über den Beiträgen.
  - **Je Beitrag:** unter «Weitere Einstellungen» als «Eigenes Milchglas für diesen Beitrag» (F-06).
  - Einstellbar sind Stärke in drei Stufen, eigener Text über dem Milchglas (höchstens 120 Zeichen, M-9) und was Fans ohne Zugang sehen: Titel, Datum, Anzahl gesperrter Dateien mit Vorschau, Dauer, Dateiangaben.
- **Sichtbarkeit je Beitrag (M-8):** «Den Beitrag hinter Milchglas», «Nur den Titel» oder «Nichts». Ein verborgener Beitrag fehlt für Fans ohne Zugang ganz, auch beim Blättern.
- **«Ansehen als» (V-5)** kennt jetzt auch «Follower», sobald es eine kostenlose Stufe gibt.
- **Suchmaschinen (M-11):** Die eigene Seite trägt strukturierte Daten nach schema.org. Jeder Beitrag ist als frei oder kostenpflichtig ausgezeichnet, mit dem Selektor des Milchglases. Indexiert wird erst ab Abschnitt 11 (dort auch Beschreibungen und Vorschaubilder).
- **Screenreader (M-12):** Die Platzhalter und Kacheln sind verborgen; vorgelesen wird «Gesperrter Inhalt.» mit Preis, Anzahl und Aktion.
- **Kriterium 4** ist damit vollständig: Datei aus Abschnitt 4, Beitrag hier, belegt durch den Test der Rohantwort über alle Arten.
- **Beim Prüfen gefunden und behoben:** Bei mehreren gleichzeitig fertigen Uploads konnte der Beitragsdialog Dateien verlieren (Abschnitt «Fehler»).

## Was gebaut ist

### Regeln (`packages/domain/src/posts/glass.ts`)

- **`GlassSettings`:**
  - Stärke 1 bis 3, passend zu den Varianten `blur-1` bis `blur-3` aus `packages/media`.
  - Fünf Angaben für Fans ohne Zugang: Titel, Datum, Anzahl gesperrter Dateien mit Vorschau, Dauer und Dateiangaben.
  - Ein eigener Text, eine Zeile mit höchstens 120 Zeichen. Gezählt werden Zeichen, nicht UTF-16-Einheiten.
  - `DEFAULT_GLASS`: alles sichtbar, Stärke 2 wie die Vorlage.
- **`effectiveGlass`:** das Milchglas des Beitrags, sonst das der Seite.
- **`POST_VISIBILITIES`:** `glass`, `title`, `hidden`.
- **`glassView`:** was ein Leser ohne Zugang für einen Beitrag bekommt.
  - Bei «Nur den Titel» gibt es den Titel immer, aber weder Anriss noch Dateien.
  - Dauer und Dateiangaben gibt es nur zusammen mit der Anzahl, sonst würde die Anzahl über die Liste doch sichtbar.
- **`cardRules`:**
  - Bestimmt, wer die Karte eines Beitrags mit offenen Dateien und unscharfen Vorschauen sehen darf.
  - Für Gäste gilt das nur bei veröffentlichter Seite und laufendem Beitrag hinter Milchglas. Bis Abschnitt 11 ist jede Seite ein Entwurf, also sieht sie nur das Team.
- **`isBlurVariant`:** erkennt die unscharfen Varianten.

### Datenmodell (`packages/db`, Migration `20261211180000_milchglas`)

- **`pages`:** sieben Spalten `glass_*` mit den Werten von `DEFAULT_GLASS`.
- **`posts`:**
  - `visibility` (Enum `post_visibility`, Vorgabe `glass`).
  - Dieselben sieben Spalten `glass_*`, leer, solange der Beitrag kein eigenes Milchglas hat.
  - Check `posts_glass_whole`: Ein eigenes Milchglas ist ganz oder gar nicht gesetzt.
- **Checks für den Text:** Stärke 1 bis 3; Text höchstens 120 Zeichen, eine Zeile, ohne Leerraum am Rand.
- **`media.duration_ms`:**
  - Nur für Audio und Video, grösser als null.
  - Der Trigger AE007 hält auch die Dauer einer fertig geprüften Datei fest.
- **`src/glass.ts`:** `GLASS_SELECT`, `glassOfPage`, `glassOfPost` und `glassColumns` übersetzen zwischen Spalten und `GlassSettings`.

### Worker (`apps/worker/src/media/duration.ts`)

- Liest bei Audio und Video die Dauer aus dem Container, mit `music-metadata`. Nur die Kopfdaten werden gelesen, nichts wird dekodiert.
- Den Typ bekommt der Leser aus der eigenen Prüfung mit, denn die abgelegte Datei hat keine Endung.
- Eine Datei ohne lesbare Dauer bleibt gültig: Typprüfung und Virenscan sind schon bestanden.
- Neue Abhängigkeit `strtok3`, die `music-metadata` ohnehin mitbringt.
- Der Worker prüft seine Typen jetzt gegen die Node-Fassung der Pakete (`customConditions: ["node"]`), denn er läuft auf Node.

### API

| Route | Was |
| --- | --- |
| `PUT /v1/creators/:creatorId/page/glass` | Milchglas der Seite (nur Team) |
| `POST` und `PUT /v1/creators/:creatorId/posts…` | nehmen jetzt `visibility` und `glass` (oder `null`) |
| `GET /v1/pages/:address` und `…/posts?cursor&as` | liefern das Milchglas je Beitrag |

- **Antwort für Fans ohne Zugang** (`src/posts.ts`):
  - `title` und `publishedAt` sind `null`, wo das Milchglas sie verbirgt.
  - `glass` enthält Art, Stärke und Text.
  - `lockedMedia` ist `null`, wenn die Anzahl verborgen ist.
  - `lockedPreviews` je gesperrter Datei in Reihenfolge: das unscharfe Bild mit Variante und Grösse, die Dauer und die Dateiangaben, soweit eingestellt.
  - `free` sagt, ob der Beitrag ohne Anmeldung lesbar ist (M-11).
  - Was verborgen ist, kommt gar nicht erst in die Antwort; der Test der Rohantwort prüft das.
- **Blättern:**
  - Der Cursor ist jetzt die Kennung des letzten Beitrags. Vorher war es das Datum, das das Milchglas nun verbergen kann.
  - Ein unbekannter Cursor gibt 400 `cursor_invalid`; ein Beitrag im Papierkorb taugt weiter als Cursor.
  - Verborgene Beiträge werden für Fans ohne Zugang übersprungen. Damit eine Seite trotzdem voll wird, liest der Server in Runden: zuerst 21, dann je 100, höchstens 5 Runden. Ist die Seite dann noch kurz, gibt es «Mehr laden» mit der Stelle, bis zu der gelesen wurde.
  - Der Abschnitt «Beiträge» bleibt sichtbar, auch wenn die erste Seite leer ist und noch mehr kommt.
- **Dateien (`routes/media.ts`, `access-control.ts`):**
  - `postMediaHolders` sagt je Datei und Variante, ob sie zur Karte gehört.
    - Bei einer gesperrten Datei gehört nur die unscharfe Variante in der Stärke des Milchglases dazu, und nur wenn die Anzahl sichtbar ist.
    - Bei einer offenen Datei gehört sie ganz dazu.
  - `canAccess` prüft eine Karten-Datei mit den Regeln des Beitrags plus `cardRules`. Es bleibt bei einer einzigen Prüfung (Regel 1).
  - Unscharfe Vorschauen und offene Dateien von Beiträgen kommen immer über einen 5 Minuten gültigen, signierten Link mit `private, no-store`. Öffentlich zwischengespeichert werden weiterhin nur Profil- und Titelbild.
- **Fehler:** `glass_text_too_long` (422); falsche Stärke oder Sichtbarkeit wird vom Schema abgewiesen (400).
- **Mandantenmatrix:** Die neue Route steht darin. Ein fremder Creator ändert das Milchglas nicht, und die Seite bleibt unverändert.

### Web (`apps/web/src/components/page/`)

- **`GlassDialog.tsx`:** Dialog «Milchglas» mit Stärke (Leicht, Mittel, Stark), Text und den fünf Angaben.
  - Ohne Anzahl sind Dauer und Dateiangaben ausgegraut, mit Hinweis.
  - Ein zu langer Text zeigt die Fehlermeldung am Feld und setzt den Fokus dorthin.
  - Nach dem Speichern meldet ein Hinweis «Milchglas gespeichert.», und der Fokus geht zurück an «Milchglas einstellen».
- **`PostDialog.tsx`:** unter «Weitere Einstellungen», sobald der Beitrag nicht für alle ist:
  - «Was Fans ohne Zugang finden» mit den drei Arten.
  - «Eigenes Milchglas für diesen Beitrag»; angekreuzt übernimmt es das Milchglas der Seite zum Anpassen.
- **`PostCards.tsx`:**
  - Editor-Karten zeigen «Nur Titel sichtbar», «Verborgen für Fans ohne Zugang» und «Eigenes Milchglas».
  - Fan-Karten zeigen die unscharfen Kacheln mit Dauer und «+N» und die Liste gesperrter Dateien.
  - Das Milchglas zeigt die eingestellte Stärke und den Text des Creators.
  - Ein verborgener Titel heisst «Gesperrter Beitrag»; das Datum steht in `<time>`.
- **`MyArea.tsx`:** Dialog «Milchglas»; «Ansehen als» mit «Follower» für die kostenlose Stufe und der Ansage «Ansicht als Follower. Beiträge für Follower sind geöffnet.»
- **Eigene Seite** (`app/seite/[adresse]/page.tsx`):
  - Ein Skript `application/ld+json` mit `ProfilePage` und je Beitrag `SocialMediaPosting`, `isAccessibleForFree` und bei gesperrten ein `WebPageElement` mit `cssSelector` auf das Milchglas.
  - Der Inhalt wird so geschrieben, dass kein `</script>` das Skript beenden kann.
  - `noindex` bleibt bis Abschnitt 11.
- **`posts.ts`:** reine Helfer `readGlass`, `durationText`, `glassTiles`, `showsGlass`, `structuredData`, `scriptJson`, `paywallSelector`.

## Fehler, die beim Prüfen gefunden wurden

1. **Dateien gingen beim gleichzeitigen Hochladen verloren** (Beitrag aus Abschnitt 8, Produkt aus Abschnitt 7):
   - **Beobachtung:** Beim Foto bei 390 px hingen nur 2 von 4 Bildern am Beitrag. In der Datenbank waren alle vier geprüft (`ready`), zwei aber nie verknüpft.
   - **Ursache:** Der Dialog kopierte nach jeder Darstellung den dargestellten Zustand in den Zustand, auf dem die Uploads aufbauen. Endete ein Upload zwischen Darstellung und dieser Kopie, wurde er überschrieben.
   - **Behebung:** Jede Änderung geht ohnehin über `change()` und setzt den Zustand selbst; die Kopie ist entfernt. Im Produktdialog ebenso.
   - Im Onboarding (Abschnitt 5) bestand dasselbe Muster für `draftsRef` und `serverRef` mit einem kurzen Fenster. Auch dort setzt jetzt jede Änderung den Wert selbst.
   - **Neuer Test:** «keeps every picture of many uploads that end at once» lädt 12 kleine Bilder mit gedrosselter CPU hoch.
     - Mit dem alten Code schlug er in 1 von 4 Läufen fehl.
     - Mit der Behebung bestand er 8 von 8 Läufen und in der ganzen Suite.
2. **Typprüfung des Workers:** Der Dateityp wurde `music-metadata` an einer Stelle übergeben, die er nicht kennt.
   - Die Tests liefen trotzdem, weil der Leser den Typ selbst erkannte.
   - Jetzt geht der Typ als Dateiangabe an den Leser, und `pnpm typecheck` ist über das ganze Repository grün.

## Tests

| Bereich | Neue Tests | Ergebnis |
| --- | --- | --- |
| Regeln `glass.test.ts` | 12 | bestanden (domain: 181) |
| Datenbank: Seite, Beitrag, Dauer, Checks | 4, dazu bestehende erweitert | bestanden (db: 172) |
| API `posts.test.ts`, `media.test.ts`, Mandantenmatrix | 7, dazu Matrix und Blättern angepasst | bestanden (API: 353) |
| Worker: Dauer von Audio und Video | 1 (vier Fälle) | bestanden (worker: 50) |
| Web `posts.test.ts`, `model.test.ts` | 8 | bestanden (Web: 111) |
| Übersetzungen | – | bestanden (11) |

Die übrigen Pakete liefen unverändert durch: config 23, cron 26, email 8, media 7, storage 32, ui 63. `pnpm test` über Turbo: 12 von 12 Aufgaben erfolgreich.

- **Rohantwort über alle Arten** (Kriterium 4), für einen Gast, mit Text, Bildern, Video, Audio, Datei, Umfrage, Link und Einzelpreis:
  - Kein gesperrter Text in der Antwort.
  - Keine Kennung einer gesperrten Datei ausser in der unscharfen Vorschau.
  - Keine Original-Variante, keine Antworten einer Umfrage und keine Link-Adresse.
  - Ein Beitrag mit Einzelpreis bleibt ohne Kauf gesperrt.
- **Dateien:**
  - Eine gesperrte Datei gibt es für Fans nur als `blur-N` in der Stärke des Milchglases (302 auf einen privaten Link).
  - Andere Varianten geben 401, auch die der anderen Stärken, und ebenso bei verborgener Anzahl, bei «Nur den Titel» und bei «Nichts».
- **Blättern:** 430 verborgene und 21 sichtbare Beiträge ergeben zuerst eine leere Seite mit «Mehr laden», dann 20, dann 1. Ein Cursor aus dem Papierkorb funktioniert; ein unbekannter oder kaputter gibt 400.

**Abdeckung:**

| | Anweisungen | Zweige | Funktionen | Zeilen |
| --- | --- | --- | --- | --- |
| ganze API | 99.06 % | 94.88 % | 98.91 % | 99.65 % |
| `access/access-control.ts` | 100 % | 100 % | 100 % | 100 % |
| `src/posts.ts` | 99.2 % | 93.06 % | 100 % | 100 % |
| `routes/posts.ts` | 98.76 % | 92 % | 100 % | 100 % |
| `routes/media.ts` | 100 % | 97.01 % | 100 % | 100 % |
| `routes/page.ts` | 100 % | 98.41 % | 100 % | 100 % |
| `page-view.ts` | 96.82 % | 87.17 % | 100 % | 98.3 % |
| domain `posts/glass.ts` | 100 % | 100 % | 100 % | 100 % |
| db `glass.ts` | 100 % | 92.3 % | 100 % | 100 % |

**Ende-zu-Ende** (`apps/web/e2e/milchglas.spec.ts`, bei 390 und 1440 px), lokal nur Chromium:

1. **Bilder unscharf und das Milchglas der Seite:**
   - Vier gesperrte Bilder ergeben drei unscharfe Kacheln (`blur-2`), wirklich geladen, mit «+1» und «Dazu 4 gesperrte Dateien.»; der gesperrte Text fehlt.
   - Dialog «Milchglas»: Ein zu langer Text zeigt den Fehler mit Fokus am Feld. Danach Stärke «Stark», eigener Text, ohne Datum; der Fokus geht zurück an «Milchglas einstellen».
   - Fans sehen Stärke 3 (`blur-3`), den Text und kein Datum.
   - Ohne Anzahl gibt es keine Kacheln und keinen Zähler, Dauer und Dateiangaben sind ausgegraut.
   - Mitglieder sehen alle vier Bilder im Original.
2. **Nur Titel, verborgen, Follower:**
   - Ein Beitrag «Nur den Titel» mit eigenem leichtem Milchglas: Die Karte im Editor zeigt beide Abzeichen.
   - Fans sehen Titel, Text des Creators, Stärke 1 und den Weg hinein, aber keinen Text. Der verborgene Beitrag fehlt.
   - «Ansehen als»: Die Reihenfolge ist Nicht-Mitglied, Follower, Mitglied. Als Follower öffnet sich der Follower-Beitrag, die anderen bleiben zu; als Mitglied ist alles offen, auch der verborgene.
3. **Strukturierte Daten** auf der eigenen Seite: ein Skript, ohne gesperrten Text, mit Name, Adresse und je Beitrag frei oder nicht.

Dazu in `beitraege.spec.ts` der Test zum gleichzeitigen Hochladen und die Prüfung, dass Gäste ein gesperrtes Bild nur unscharf bekommen.

axe im Dialog «Milchglas», im Beitragsdialog mit eigenem Milchglas und in der Fan-Ansicht mit Kacheln und «Nur Titel»: keine ernsten oder kritischen Befunde.

- **Ergebnisse:** ganze Suite in Chromium: 96 bestanden (390 und 1440 px). Firefox und WebKit laufen in CI.
- **Weitere Prüfungen:** Formatierung, Lint und Typen über das ganze Repository sind sauber; der Worker baut.
- **CI:** Lauf 48816413596 auf Commit `59f8015` bestanden (11.12.2026, 15:41 bis 15:59 UTC). Alle Schritte grün: Formatierung, Lint, Typen, Unit- und Integrationstests, Build, Start der gebauten Dienste und die Ende-zu-Ende-Tests in Chromium, Firefox und WebKit bei 390 und 1440 px.

## Ansichten im Browser (390 und 1440 px)

Die Bilder liegen in `docs/berichte/bilder/09-milchglas/`. Neu erzeugen mit `pnpm --filter @aera/web report:photos milchglas`.

| Ansicht | Bilder |
| --- | --- |
| Gesperrter Beitrag für Fans, neben der Vorlage «Mein Bereich» | `fan-gesperrt-1440-vorlage-aera.jpg`, `fan-gesperrt-390-…` |
| Milchglas neben dem «Mitgliedschafts-Pass» der Startseite | `milchglas-anriss-1440-vorlage-aera.jpg`, `milchglas-anriss-390-…` |
| Dialog «Milchglas» (nur Aera, F-06) | `milchglas-dialog-1440-aera.jpg`, `milchglas-dialog-390-aera.jpg` |
| Beitrag mit «Nur den Titel» und eigenem Milchglas (nur Aera) | `beitrag-milchglas-1440-aera.jpg`, `beitrag-milchglas-390-aera.jpg` |
| Editor-Karten mit Abzeichen | `editor-beitraege-1440-aera.jpg`, `editor-beitraege-390-aera.jpg` |
| Gesperrte Bilder, Stärke Mittel | `fan-bilder-1440-aera.jpg`, `fan-bilder-390-aera.jpg` |
| Gesperrte Bilder, Stärke Stark mit Text, ohne Datum | `fan-bilder-stark-1440-aera.jpg`, `fan-bilder-stark-390-aera.jpg` |
| «Nur den Titel» für Fans | `fan-nur-titel-1440-aera.jpg`, `fan-nur-titel-390-aera.jpg` |
| «Ansehen als» Follower | `ansehen-als-follower-1440-aera.jpg`, `ansehen-als-follower-390-aera.jpg` |

- **Gesperrter Beitrag:** Platzhalterzeilen, Schloss, Weg hinein, Ecke und Abstände stimmen mit der Vorlage überein.
- **Startseite:** Das Milchglas des «Mitgliedschafts-Pass» ist heller (`#fff6ee`) und stärker weichgezeichnet (5 px), weil es auf der Marketing-Fläche liegt. Die Beiträge folgen dem Milchglas aus «Mein Bereich». Die Startseite selbst baut Abschnitt 13.

**Abweichungen, alle beabsichtigt:**

1. **Kacheln, Dauer und Dateiliste** gibt es in keiner Vorlage. Sie sind aus der Bildreihe der Beiträge, der Ecke der Karten und den Farben von `.thumb` der Startseite zusammengesetzt (F-06).
2. **Stärke:** «Mittel» ist das Milchglas der Vorlage (4 px); «Leicht» 2.5 px, «Stark» 7 px. Die Bilder haben je ihre eigene, stärkere Kleinfassung aus Abschnitt 4.
3. **Text des Creators** steht über der Zeile mit dem Schloss, in der Schrift der Zeile, aber nicht fett.
4. **«Mitglied werden» und «Freischalten»** bleiben für Fans deaktiviert bis Abschnitt 19 und 20.
5. Wie in den Abschnitten 6 bis 8 fehlt die Checkliste rechts (Abschnitt 11), und die eingestellte Domain steht statt `aera.example`.

### Neue Texte (F-06)

Jeweils Deutsch und Englisch.

| Namensraum | Schlüssel und Deutsch |
| --- | --- |
| `glass` | `open` Milchglas einstellen; `title` Milchglas; `lede` So sehen Fans ohne Zugang deine gesperrten Beiträge. Es gilt für jeden Beitrag ohne eigenes Milchglas.; `strength` Stärke; `strengths.*` Leicht / Mittel / Stark; `strengthsText.*` Umrisse bleiben erkennbar. / Farben und Formen, keine Einzelheiten. / Nur noch Farbflächen.; `text` Text über dem Milchglas; `textHint` Zum Beispiel, was Mitglieder erwartet. Höchstens {max} Zeichen.; `textTooLong` Der Text ist zu lang. Höchstens {max} Zeichen.; `details` Fans ohne Zugang sehen; `detail.*` Titel / Datum / Anzahl gesperrter Dateien, mit unscharfer Vorschau / Dauer von Video und Audio / Name, Typ und Grösse von Dateien; `needsCount` Dauer und Dateiangaben zeigen sich nur mit der Anzahl gesperrter Dateien.; `save` Milchglas speichern; `saved` Milchglas gespeichert. |
| `glass` (Beitrag) | `visibilityLegend` Was Fans ohne Zugang finden; `visibility.*` Den Beitrag hinter Milchglas / Nur den Titel / Nichts; `visibilityText.*` Mit dem freien Teil, Platzhaltern und dem Weg hinein. / Mit Preis und dem Weg hinein, ohne Text und Dateien. / Der Beitrag bleibt verborgen, bis jemand Zugang hat.; `ownGlass` Eigenes Milchglas für diesen Beitrag; `ownGlassHint` Ohne gilt das Milchglas der Seite. |
| `posts` | `lockedTitle` Gesperrter Beitrag; `lockedFile` Gesperrte Datei; `visibilityBadge.*` Nur Titel sichtbar / Verborgen für Fans ohne Zugang; `ownGlassBadge` Eigenes Milchglas; `viewFollower` Follower; `viewFollowerAnnounce` Ansicht als Follower. Beiträge für Follower sind geöffnet. |

«Gesperrter Inhalt.» für Screenreader und «Dazu {count} gesperrte Dateien.» stammen aus Vorlage und Abschnitt 8.

## Entscheidungen in diesem Abschnitt

Keine davon greift einer offenen Frage vor; jede lässt sich ändern.

- **Dauer und Dateiangaben nur mit der Anzahl:** Sonst liesse sich die Anzahl aus der Liste ablesen, obwohl sie verborgen sein soll.
- **«Nur den Titel»** zeigt den Titel auch dann, wenn die Seite Titel sonst verbirgt; die Wahl am Beitrag geht vor.
- **Ein eigenes Milchglas ist ganz:** Es übernimmt beim Ankreuzen alle Werte der Seite und ändert sich danach nicht mehr mit der Seite.
- **Höchstens drei Kacheln** mit «+N», wie die dreispaltige Bildreihe der Beiträge.
- **Cursor als Kennung** statt Datum, damit das Blättern kein verborgenes Datum verrät.
- **Strukturierte Daten** nur für die erste Seite der Beiträge, die der Server ausliefert; weitere kommen mit «Mehr laden» und brauchen keine.

## Was offen bleibt

- **F-44 (Länge des Anrisses, M-7):** offen; nicht gebaut. Der Anriss ist weiterhin der Text bis zur Marke.
- **F-45 (Standbild und Ausschnitt, M-4):** offen; gebaut ist die Dauer. Standbild und Ausschnitt hängen am Video-Dienst (F-22, Abschnitt 16).
- **Kommentarzahl (M-7):** kommt mit den Kommentaren in Abschnitt 10, als sechste Angabe im Milchglas.
- **M-10 (Milchglas löst sich nach dem Kauf ohne Neuladen):** Abschnitt 19 mit dem Checkout.
- **M-11 vollständig:** Beschreibungen, Vorschaubilder für Link-Vorschauen und Indexierung kommen mit Abschnitt 11; bis dahin `noindex`.
- **Startseite** mit ihrem Milchglas: Abschnitt 13.
