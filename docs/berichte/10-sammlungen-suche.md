# Baubericht Abschnitt 10: Sammlungen, Suche, Beitrags-E-Mails, Benachrichtigungen

Stand: 11.12.2026. Gebaut gegen PRD I-5, I-8 und F-6. Keine Vorlage zeigt diese Ansichten; sie sind nach F-06 aus den Bauteilen der Vorlagen abgeleitet.

## Kurz

- **Ordnen (I-5):**
  - **Schlagworte:** höchstens 10 je Beitrag, je höchstens 30 Zeichen. «#» am Anfang wird weggelassen, und «Analog» und «analog» sind dasselbe Schlagwort.
  - **Sammlungen:** höchstens 30 je Creator, Titel höchstens 60 Zeichen, Beschreibung freiwillig und höchstens 280 Zeichen. Gelöschte Sammlungen gehen in den Papierkorb und lassen sich zurückholen.
  - Beides wählt der Creator unter «Weitere Einstellungen» im Beitrag. Sammlungen legt er im Dialog «Sammlungen» im Abschnitt «Beiträge» an.
- **Finden (I-5):**
  - Fans durchsuchen die Beiträge einer Seite mit der Volltextsuche von Postgres, filtern nach Sammlung und tippen ein Schlagwort an.
  - **Gesperrtes wird nur für Berechtigte durchsucht.** Ein Beitrag, dessen Suchwörter nur im gesperrten Teil stehen, kommt bei anderen nicht einmal als Treffer an.
- **Beitrags-E-Mails (I-8):** Der Schalter «Als E-Mail senden» schickt den Beitrag beim Erscheinen an die Fans.
  - Wer ihn lesen darf, bekommt ihn ganz.
  - Alle anderen bekommen nur, was ihre Karte zeigt.
  - Das Team bekommt keine E-Mail, und wer abbestellt hat, auch nicht.
  - Wer was bekommt, entscheidet die eine Zugriffsprüfung.
- **Abbestellen und Benachrichtigungen (F-6, I-8):**
  - Jede E-Mail trägt einen signierten Link und den Kopf für das Abbestellen mit einem Klick (RFC 8058).
  - Der Link führt auf `/abmelden`, das zuerst fragt; Abmelden lässt sich rückgängig machen.
  - Unter `/konto/benachrichtigungen` stellt ein angemeldeter Fan je Seite ein, ob neue Beiträge per E-Mail kommen.
- **Zugriffsprüfung als eigenes Paket:** `@aera/access` ist jetzt ein eigenes Paket, weil die API und der Worker sie brauchen. Es gibt sie weiterhin nur einmal.
- **Nicht gebaut, weil Fragen offen sind:**
  - Kommentare, Reaktionen und Anpinnen (F-46).
  - Serien (F-47).
  - Beitreten zur Follower-Stufe (F-41).
  - Die Kommentarzahl im Milchglas folgt mit den Kommentaren.
- **Noch keine echten Empfänger:** Bis Abschnitt 11 ist jede Seite ein Entwurf, und an Entwürfe geht keine E-Mail. Echter Versand über einen Dienst braucht F-18; lokal landet alles in Mailpit.

## Was gebaut ist

### Regeln (`packages/domain/src/posts/organize.ts`)

- **Schlagworte:**
  - `normalizeTag` und `tagsFromText` lesen Schlagworte, durch Komma getrennt.
  - `tagKey` ist der Vergleichsschlüssel in Kleinbuchstaben.
  - `tagsProblem` meldet `too_many`, `too_long`, `invalid` (nur Buchstaben und Ziffern jeder Schrift, dazwischen Leerzeichen, Bindestrich und Unterstrich) und `repeated`.
- **Sammlungen:** `collectionTitleProblem` und `collectionDescriptionProblem` prüfen die Felder; `COLLECTIONS_MAX` ist 30.
- **Suche:**
  - `searchTerms` macht aus der Eingabe höchstens 8 Wörter aus Buchstaben und Ziffern, in Kleinbuchstaben und höchstens 100 Zeichen lang. Alles andere trennt Wörter, so dass keine Eingabe als Syntax in die Abfrage gelangt.
  - `prefixQuery` verlangt jedes Wort als Wortanfang.

### Datenmodell (`packages/db`, Migration `20261211200000_sammlungen`)

- **`posts`:** drei von Postgres selbst gepflegte Spalten `search_title`, `search_free` und `search_locked` (`tsvector`, Konfiguration `simple`). `simple` trennt Wörter, ohne sie auf Stämme zu kürzen, und liest so jede Sprache gleich.
- **`post_tags`:**
  - Ein Schlagwort, wie geschrieben, mit Schlüssel und Position.
  - Checks: eine Zeile, ohne Leerraum am Rand, 1 bis 30 Zeichen, Position 0 bis 9.
  - Jedes Schlagwort nur einmal je Beitrag (Primärschlüssel aus Beitrag und Schlüssel).
- **`collections`:**
  - Titel, Beschreibung, Position und `deleted_at` für den Papierkorb.
  - Checks wie die Regeln.
  - Die Fremdschlüssel tragen `creator_id`, so dass eine Sammlung nie den Beitrag eines anderen Creators halten kann.
- **`collection_posts`:** Beitrag in Sammlung, mit dem Zeitpunkt, zu dem er dazukam.
- **`post_mailings`:**
  - Je Beitrag höchstens eine E-Mail mit dem Zustand `pending`, `sending` oder `sent`.
  - Ein Check verlangt für `sent` einen Zeitpunkt und eine Zahl der Empfänger.
- **`post_mailing_recipients`:** wer die E-Mail eines Beitrags bekommen hat, ob ganz oder nur die Karte. So bekommt niemand eine E-Mail zweimal, auch wenn ein Versand abbricht und neu beginnt.
- **`notification_prefs`:** eine Wahl je Fan, Creator und Art (heute nur `new_post`).
- **Module:**
  - `src/organize.ts`: Schlagworte und Sammlungen.
  - `src/search.ts`: die Suche.
  - `src/mailings.ts`: Adressen und Sprachen der Fans; fällige E-Mails über die Plattform-Abfrage mit einem Eintrag im Prüfprotokoll.
  - `src/fans.ts`: die Wahl der Benachrichtigungen.
  - `src/trash.ts`: Der Papierkorb kennt jetzt Sammlungen.

### Zugriffsprüfung (`packages/access`)

- Die Zugriffsprüfung ist aus `apps/api/src/access/` in das Paket `@aera/access` gezogen. Der Worker braucht sie für den Versand, und es darf sie nur einmal geben (Regel 1).
- **Neu dazugekommen:**
  - `fansOf` zählt die Fans eines Creators seitenweise auf.
  - `readersOf` sagt für eine Gruppe von Fans, wer einen Beitrag lesen darf, und mit welcher Rolle (Team oder Fan).
  - `fanOf` prüft einen einzelnen Fan.
- `architecture.test.ts` prüft weiterhin, dass kein Bereich selbst entscheidet, und schaut jetzt auch in den Worker.

### API

- **Sammlungen** (`routes/collections.ts`):
  - `POST /v1/creators/:id/collections` legt eine Sammlung an (201).
  - `PUT` und `DELETE /…/collections/:collectionId` ändern sie oder legen sie in den Papierkorb.
  - `POST /…/collections/:collectionId/restore` holt sie innerhalb der Aufbewahrungsfrist zurück.
  - Jede Antwort ist die Seite im Editor, die neueste Sammlung zuerst.
  - **Fehler:** `title_missing`, `title_too_long` und `description_too_long` (422); `collection_title_taken` (409, ohne Unterschied von Gross- und Kleinschreibung) und `collections_full` (409), auch beim Zurückholen.
- **Beiträge** (`routes/posts.ts`, `src/posts.ts`):
  - Ein Beitrag nimmt `tags`, `collectionIds` und `email` an.
  - **Neue Fehler:** `tags_too_many`, `tags_too_long`, `tags_invalid`, `tags_repeated`, `collection_unknown` und `collections_repeated`.
  - Die Ansicht im Editor zeigt Schlagworte, Sammlungen und den Stand der E-Mail.
- **Fans** (`GET /v1/pages/:address/posts?q=&tag=&collection=&cursor=&as=`):
  - Suche, Schlagwort und Sammlung lassen sich verbinden.
  - Schlagworte sieht ein Fan nur dort, wo er auch den Titel sieht.
  - Als Filter erscheinen nur Sammlungen mit einem erschienenen Beitrag.
  - Ob ein Treffer zählt, entscheidet, was dieser Leser sieht: Titel und Schlagworte, der freie Teil, und der gesperrte nur mit Zugang.
- **Beitrags-E-Mail** (`src/post-mail-jobs.ts`):
  - Beim Speichern mit «Als E-Mail senden» wartet eine E-Mail auf den Zeitpunkt, zu dem der Beitrag erscheint.
  - Bis zum Versand lässt sie sich wieder abschalten; eine verschickte bleibt verschickt.
  - Ist die Warteschlange beim Speichern nicht erreichbar, wird der Beitrag trotzdem gespeichert. Die E-Mail findet dann der stündliche Durchgang des Workers.
- **Abbestellen** (`routes/notifications.ts`):
  - `GET /v1/notifications/unsubscribe?t=` leitet den Browser mit 303 auf `/abmelden#token=…` und mit `Referrer-Policy: no-referrer`.
  - Der Schlüssel steht im Fragment, damit er in keinem Protokoll und in keinem Referer landet.
  - `POST` auf dieselbe Adresse bestellt mit einem Klick des E-Mail-Programms ab (RFC 8058), ohne Anmeldung.
  - `GET` und `PUT /v1/notifications/link?t=` zeigen und ändern die Wahl für die Seite `/abmelden`.
  - Ein angemeldeter Browser braucht dabei das CSRF-Token; ein Aufruf von einer fremden Seite wird abgewiesen.
- **Konto:** `GET /v1/me/notifications` und `PUT /v1/me/notifications/:creatorId` mit `{ kind, email }`.
- **Mandantenmatrix:** Die neuen Routen stehen darin. Ein fremder Creator ändert keine Sammlung und kann keinen fremden Beitrag in eine eigene legen.

### Worker (`apps/worker/src/post-mail.ts`)

- **Ablauf:**
  - Der Worker geht die Fans seitenweise durch.
  - Für jeden fragt er die Zugriffsprüfung und legt eine E-Mail je Fan in die Warteschlange: ganz für Leser, die Karte für alle anderen.
  - Zeigt die Seite einen Beitrag Fans ohne Zugang nur mit Titel oder gar nicht, bekommen nur Leser eine E-Mail. Wo das Milchglas den Titel verbirgt, fehlt er auch in der E-Mail.
- **Absicherung:**
  - Ein Versand hält eine Frist, die jeder Stapel erneuert.
  - Bricht ein Worker mitten im Versand ab, nimmt ein anderer ihn nach 15 Minuten wieder auf. Die schon eingetragenen Empfänger bekommen keine zweite E-Mail.
- **Stündlicher Durchgang:** Beim Start und danach jede Stunde sucht der Worker E-Mails, die fällig sind und verloren gingen oder liegen blieben.
- **Die E-Mail selbst** (`packages/email`):
  - Text und HTML mit Titel, Text und dem Knopf «Beitrag ansehen».
  - Für Nicht-Berechtigte der Satz, wie man den Beitrag freischaltet.
  - Im Fuss der Abmeldelink.
  - Die Köpfe `List-Unsubscribe` und `List-Unsubscribe-Post`.
  - Der Link ist mit HMAC-SHA-256 und dem neuen Geheimnis `EMAIL_LINK_SECRET` signiert (`src/unsubscribe.ts`).

### Web

- **Dialog «Sammlungen»** (`CollectionsDialog.tsx`):
  - Er zeigt die Liste mit Anzahl und Beschreibung, mit «Bearbeiten» und «Löschen» je Sammlung.
  - Gelöschtes lässt sich mit «Rückgängig» zurückholen.
  - Das Formular dient zum Anlegen und zum Ändern.
  - Meldungen gehen in eine Statuszeile, die vor jeder Aktion geleert wird, damit dieselbe Meldung zweimal angesagt wird.
  - Bei 30 Sammlungen steht statt des Formulars ein Hinweis.
- **Beitragsdialog** (`PostDialog.tsx`), unter «Weitere Einstellungen»:
  - das Feld «Schlagworte»;
  - die Sammlungen zum Ankreuzen;
  - der Schalter «Als E-Mail senden». Nach dem Versand steht dort «Als E-Mail verschickt am … an …».
  - Fehler führen wie bisher an das Feld.
- **Editor-Karten:** Sie zeigen die Schlagworte.
- **Fan-Ansicht** (`PostCards.tsx`):
  - ein Suchfeld mit «Suchen» und «Suche löschen»;
  - die Sammlungen als Auswahl mit «Alle Beiträge» und der Beschreibung der gewählten Sammlung;
  - die Schlagworte als Knöpfe. Ein gewähltes Schlagwort steht als Filter da und nimmt den Fokus.
  - Eine Statuszeile nennt die Zahl der Treffer.
  - «Keine Beiträge gefunden.» bietet «Filter zurücksetzen».
  - Antworten auf ältere Anfragen werden verworfen, und «Mehr laden» behält den Filter.
- **`/konto/benachrichtigungen`:** je Seite ein Schalter mit «Rückgängig». Der Schalter zeigt die Wahl sofort und springt zurück, wenn das Speichern scheitert.
- **`/abmelden`:**
  - Die Seite fragt zuerst mit dem Namen der Seite und bestellt dann ab, mit «Rückgängig» und «E-Mails wieder bekommen».
  - Ein kaputter Link zeigt «Dieser Link gilt nicht.» mit dem Weg zu den Benachrichtigungen.
  - Die Seite ist `noindex` und sendet keinen Referer.

## Fehler, die beim Prüfen gefunden wurden

1. **Check der E-Mails liess einen Versand ohne Empfängerzahl durch:**
   - Wegen der NULL-Logik von SQL war `recipients >= 0` bei NULL nicht falsch.
   - Die Migration verlangt jetzt `IS NOT NULL`. Ein Test prüft das.
   - In der lokalen Datenbank war die alte Fassung schon angewendet. Dort habe ich den Check von Hand ersetzt und die Prüfsumme in `_prisma_migrations` auf die neue Datei gesetzt. Das betrifft nur diese Entwicklungsdatenbank; CI und jede neue Datenbank wenden die Datei so an, wie sie im Commit steht.
2. **Schalter in den Benachrichtigungen:**
   - Der Schalter sprang erst nach der Antwort des Servers um; ein Klick schien zunächst nichts zu tun.
   - Jetzt zeigt er die Wahl sofort und springt zurück, wenn das Speichern scheitert.
3. **Statuszeile im Dialog «Sammlungen»:**
   - Zweimal hintereinander «Sammlung angelegt.» änderte den Text nicht, also sagte ein Screenreader die zweite Meldung nicht an.
   - Die Zeile wird jetzt vor jeder Aktion geleert.
4. **Zwei Statusbereiche ineinander:** Der Lade-Kreisel in der Trefferzeile hatte selbst `role="status"`. Er zeigt jetzt nur das Bild, und der Text steht in der Zeile.
5. **Commits zu Abschnitt 9:**
   - Der Nachtrag `b7c3f20` («CI-Ergebnis im Bericht nachgetragen») nahm versehentlich schon vorgemerkte Verschiebungen dieses Abschnitts mit.
   - `add04d5` nimmt sie zurück; sie sind jetzt Teil dieses Commits.
   - Der CI-Lauf zu `add04d5` brach ab, weil die Installation der Browser 27 Minuten hing (sonst unter einer Minute). Sie wird jetzt nach 5 Minuten abgebrochen und bis zu dreimal versucht. Die Zeitgrenze des Laufs steigt von 30 auf 40 Minuten, weil die Ende-zu-Ende-Tests allein schon 14 Minuten brauchen.

## Tests

| Bereich | Neue Tests | Ergebnis |
| --- | --- | --- |
| Regeln `organize.test.ts` (Schlagworte, Sammlungen, Suchwörter) | 12 | bestanden (domain: 193) |
| Zugriffsprüfung `@aera/access` | 34, davon die aus `apps/api/test/access.test.ts` übernommenen; neu `fansOf`, `readersOf` und `fanOf` | bestanden (access: 34) |
| Datenbank `organize.test.ts` (Schlagworte, Sammlungen, E-Mails, Wahl der Fans, Suche) | 17 | bestanden (db: 189) |
| API `organize.test.ts`, `notifications.test.ts`, `access-instance.test.ts`, Mandantenmatrix | 13, 16 und 2; Matrix um die neuen Routen erweitert | bestanden (API: 374) |
| Worker `post-mail.test.ts` | 16 | bestanden (worker: 66) |
| E-Mail: neue Beitrags-E-Mail, Abmeldelink | 9 | bestanden (email: 17) |
| Web `collections.test.ts`, `posts.test.ts`, `model.test.ts` | 8 | bestanden (Web: 119) |
| Cron: Papierkorb kennt Sammlungen | angepasst | bestanden (cron: 26) |
| Konfiguration: `EMAIL_LINK_SECRET` | 1 | bestanden (config: 24) |

Die übrigen Pakete liefen unverändert durch: i18n 11, media 7, storage 32, ui 63. `turbo run test`: 13 von 13 Aufgaben erfolgreich.

- **Die Suche zeigt nichts Gesperrtes** (BAUPLAN-Test):
  - Ein Wort, das nur im gesperrten Teil steht, findet für Gäste nichts; die Rohantwort enthält es nicht.
  - Für ein Mitglied findet dasselbe Wort den Beitrag.
  - Wörter im Titel zählen nur, wo das Milchglas den Titel zeigt; ein verborgener Beitrag wird nur für Leser gefunden; Entwürfe werden nie gefunden.
  - Ein Schlagwort filtert nur dort, wo der Fan es sieht.
  - Ende-zu-Ende: «Mischpult» steht nur im gesperrten Teil und findet als Gast nichts, als Mitglied den Beitrag.
- **Der Empfängerkreis entspricht `canAccess`** (BAUPLAN-Test, Worker):
  - Mitglieder bekommen den ganzen Beitrag, andere Fans die Karte.
  - Ein öffentlicher Beitrag geht ganz an alle Fans.
  - Wo das Milchglas den Titel verbirgt, fehlt er; bei «Nur den Titel» bekommen nur Leser eine E-Mail.
  - Der Test fragt für jede Person selbst `canAccess` und vergleicht: Ganz bekommt den Beitrag genau, wen die Prüfung lässt, ausser dem Team und wer abbestellt hat.
  - Eine abgelaufene Berechtigung zählt nicht; die Wahl bei einem anderen Creator ändert nichts.
  - Solange die Seite ein Entwurf ist, geht nichts hinaus.
  - Jede Entscheidung kommt aus `readersOf` der einen Zugriffsprüfung; `architecture.test.ts` prüft, dass der Worker keine Berechtigungen selbst liest.
- **Abmelden wirkt** (BAUPLAN-Test):
  - Der Link, der Klick des E-Mail-Programms und das Konto setzen dieselbe Wahl (API), und ein Fan mit dieser Wahl bekommt keine E-Mail (Worker).
  - «Rückgängig» stellt die Wahl wieder her.
  - Ein falscher, gekürzter oder für einen anderen Creator signierter Link findet nichts (404); ein POST von einer fremden Seite wird abgewiesen.
- **Einmal und nur einmal:** Ein zweiter Lauf, ein abgebrochener Lauf und zwei Worker zugleich schicken niemandem eine zweite E-Mail.
- **Mandantenmatrix:** Die Routen der Sammlungen sind für fremde Creator, Fans und Gäste geprüft; die Abmelde-Links mit fremden, gekürzten und falsch signierten Schlüsseln.

**Abdeckung:**

| | Anweisungen | Zweige | Funktionen | Zeilen |
| --- | --- | --- | --- | --- |
| ganze API | 99.1 % | 95.17 % | 98.94 % | 99.66 % |
| `routes/collections.ts` | 100 % | 100 % | 100 % | 100 % |
| `routes/notifications.ts` | 100 % | 93.75 % | 100 % | 100 % |
| `routes/posts.ts` | 98.87 % | 94.73 % | 100 % | 100 % |
| `src/posts.ts` | 99.27 % | 93.79 % | 100 % | 100 % |
| `src/post-mail-jobs.ts` | 100 % | 100 % | 100 % | 100 % |
| `page-view.ts` | 96.92 % | 87.17 % | 100 % | 98.36 % |
| ganzes Paket `@aera/access` | 99.34 % | 96.12 % | 100 % | 100 % |
| `access/src/access-control.ts` | 100 % | 98.05 % | 100 % | 100 % |
| ganzes Paket `db` | 98.98 % | 94.17 % | 99.44 % | 98.84 % |
| db `organize.ts`, `search.ts`, `mailings.ts`, `fans.ts`, `trash.ts` | je 100 % | je 100 % | je 100 % | je 100 % |
| ganzer Worker | 98.29 % | 94.23 % | 95.65 % | 98.43 % |
| Worker `post-mail.ts` | 96.96 % | 90.14 % | 88.46 % | 97.41 % |
| domain `posts/organize.ts` | 100 % | 100 % | 100 % | 100 % |
| email `unsubscribe.ts` | 100 % | 96.42 % | 100 % | 100 % |
| email `render.ts` | 100 % | 100 % | 100 % | 100 % |

- `db/src/fans.ts` (17 %) und die Uhr in `post-mail-jobs.ts` waren im ersten Lauf ungeprüft; je ein Test ist dazugekommen.
- **Im Worker nicht abgedeckt** (`post-mail.ts`):
  - die Rückrufe von BullMQ für Fehlerprotokolle;
  - ein Versand, den ein anderer Lauf genau zwischen dem letzten Stapel und dem Abschluss übernimmt;
  - das Scheitern beim Zurückstellen eines abgebrochenen Versands;
  - Schutzpfade, die heute nicht eintreten können: ein Fan ohne Konto (Konten lassen sich erst mit Abschnitt 15 löschen) und eine unbekannte Sprache (die Datenbank lässt nur `de-CH` und `en` zu).
  - Die Auswahl der Empfänger selbst ist bis auf einen Rückfallwert ganz abgedeckt.
  - Ein Zweig für Beiträge ohne Titel war nie erreichbar, weil die Datenbank einen Titel verlangt; er ist entfernt.

**Ende-zu-Ende** (`apps/web/e2e/sammlungen.spec.ts`, bei 390 und 1440 px), lokal nur Chromium:

1. **Sammlungen, Schlagworte und Suche:**
   - Dialog «Sammlungen»: ohne Titel ein Fehler mit Fokus am Feld; drei Sammlungen anlegen; «analog» neben «Analog» wird abgewiesen; löschen, «Rückgängig», wieder löschen; eine Sammlung umbenennen. Der Fokus geht beim Schliessen an «Sammlungen» zurück.
   - Im Beitrag: doppeltes Schlagwort mit Fehler und Fokus am Feld; Schlagworte mit «#»; eine Sammlung ankreuzen; die Karte zeigt «#Reise #Zug».
   - «Als E-Mail senden»: Der Worker verschickt die E-Mail, und der Dialog zeigt danach «Als E-Mail verschickt am … an niemanden.» ohne Schalter.
   - Als Fan: die Sammlungen als Auswahl in der Reihenfolge der Seite, ein Filter mit Beschreibung und «1 Beitrag gefunden.», ein Schlagwort als Filter mit Fokus, «Filter zurücksetzen» mit Fokus im Suchfeld, Suche mit Enter und mit «Suchen», «Suche löschen».
   - Gesperrtes: siehe oben.
2. **Abbestellen:**
   - Ein Creator ohne eigene Fan-Beziehung sieht den Leerzustand.
   - Ein Fan stellt im Konto ab und nimmt es mit «Rückgängig» zurück.
   - Der Link aus der E-Mail führt auf `/abmelden#token=…`; abbestellen, «Rückgängig», wieder abbestellen; «Alle E-Mails verwalten» zeigt den Schalter aus.
   - Ein kaputter Link zeigt den Fehler.
   - Abgemeldet in einem anderen Browser: abbestellen und «E-Mails wieder bekommen».
   - Das E-Mail-Programm bestellt mit `List-Unsubscribe=One-Click` über die Web-Adresse ab (200).

Dazu laufen die Tests aus `beitraege.spec.ts` und `milchglas.spec.ts` mit den neuen Feldern.

axe im Dialog «Sammlungen», im Beitragsdialog mit Schlagworten, Sammlungen und E-Mail, in der Fan-Ansicht mit Filter und ohne Treffer, auf `/konto/benachrichtigungen` (leer und mit Seite) und auf `/abmelden` (Frage, erledigt, kaputter Link): keine ernsten oder kritischen Befunde.

- **Ergebnisse:**
  - Die neuen Tests und die angepassten Beitrags- und Milchglas-Tests: 22 von 22 bestanden (390 und 1440 px).
  - Ganze Suite in Chromium: **99 bestanden, 1 fehlgeschlagen.** Fehlgeschlagen ist «onboarding › goes from the name to the draft as in the template» bei 390 px: Nach «Entwurf ansehen» stand die Adresse schon auf `/start/fertig`, die Seite zeigte aber nach 5 Sekunden noch Schritt 5. Einzeln lief derselbe Test danach 10 von 10 Mal durch (je 5 bei 390 und 1440 px). Der Abschnitt ändert am Onboarding nichts; ich vermute die Last des Entwicklungsservers mit zwei Testprozessen. Ob der Test in CI auch wackelt, steht unten.
- **Weitere Prüfungen:** Formatierung, Lint und Typen über das ganze Repository sind sauber (26 von 26 Aufgaben).
- **CI:** Lauf 48832713248 auf 4b64d90 ist in allen Schritten grün (14½ Minuten). Die Browser liessen sich beim ersten Versuch installieren (42 Sekunden). Ende-zu-Ende in Chromium, Firefox und WebKit bei 390 und 1440 px: 283 bestanden, 16 übersprungen (die nur in Chromium laufen), **1 wacklig**:
  - Der Onboarding-Test, der lokal einmal fehlschlug, lief in CI in allen Browsern beim ersten Versuch durch.
  - Wacklig war «Mein Bereich › edits the page where it stands and keeps it» in WebKit bei 1440 px; der zweite Versuch bestand. Nach dem Neuladen war die Trinkgeld-Auswahl «5, 10, 20» nicht gewählt. Ursache im Test: «Gespeichert» stand noch von der Farbe da, deshalb lud der Test die Seite neu, bevor die Auswahl gespeichert war. Der Test wartet jetzt auf die Antwort zu dieser Änderung; danach 3 von 3 bestanden in Chromium bei 1440 px. WebKit ist lokal nicht installiert; ob er dort jetzt stabil ist, zeigt der nächste CI-Lauf.

## Ansichten im Browser (390 und 1440 px)

Die Bilder liegen in `docs/berichte/bilder/10-sammlungen-suche/`. Neu erzeugen mit `pnpm --filter @aera/web report:photos sammlungen`.

| Ansicht | Bilder |
| --- | --- |
| Beiträge für Fans mit Suche, Sammlungen und Schlagworten, neben der Vorlage «Mein Bereich» | `fan-beitraege-1440-vorlage-aera.jpg`, `fan-beitraege-390-…` |
| Ein Schlagwort als Filter (nur Aera, F-06) | `fan-schlagwort-1440-aera.jpg`, `fan-schlagwort-390-aera.jpg` |
| Keine Treffer | `fan-keine-treffer-1440-aera.jpg`, `fan-keine-treffer-390-aera.jpg` |
| Dialog «Sammlungen» beim Bearbeiten | `sammlungen-dialog-1440-aera.jpg`, `sammlungen-dialog-390-aera.jpg` |
| Beitragsdialog: Schlagworte, Sammlungen, E-Mail | `beitrag-weitere-1440-aera.jpg`, `beitrag-weitere-390-aera.jpg` |
| Editor-Karten mit Schlagworten | `editor-beitraege-1440-aera.jpg`, `editor-beitraege-390-aera.jpg` |
| E-Mail zu einem neuen Beitrag, für Nicht-Berechtigte | `e-mail-neuer-beitrag-1440-aera.jpg`, `e-mail-neuer-beitrag-390-aera.jpg` |
| Konto: Benachrichtigungen, mit einer Seite und leer | `konto-benachrichtigungen-1440-aera.jpg`, `konto-benachrichtigungen-leer-1440-aera.jpg`, je auch 390 |
| Abmelden: Frage, erledigt, kaputter Link | `abmelden-frage-1440-aera.jpg`, `abmelden-erledigt-1440-aera.jpg`, `abmelden-kaputt-1440-aera.jpg`, je auch 390 |

- **Beiträge für Fans:** Überschrift, Karten mit Ecke, Abzeichen, Datum und Abstände stimmen mit `#sec-posts` der Vorlage überein. Bei 390 px stehen Suchfeld und «Suchen» in einer Zeile, die Sammlungen brechen um.
- **Abmelden und Benachrichtigungen:** gleicher Rahmen wie die Anmeldeseiten und `/konto/sicherheit` aus Abschnitt 3, mit Wortmarke, Sprachwahl und zweizeiligem Titel. `/konto/benachrichtigungen` liegt wie `/konto/sicherheit` auf der dunkleren Fläche, `/abmelden` wie die Anmeldeseiten auf der hellen.
- **E-Mail:** gleicher Aufbau wie die E-Mails aus Abschnitt 3 und 5, in Helvetica oder Arial, weil E-Mail-Programme keine eigenen Schriften laden.

**Beim Prüfen behoben:**

- Bei 390 px war der Platzhalter im Suchfeld abgeschnitten («Titel, Text oder Schlagw…»). Er heisst jetzt «Titel, Text, Schlagwort», und solange das Feld leer ist, hält es rechts keinen Platz mehr für «Suche löschen» frei.
- Auf dem Bild des kaputten Links stand noch die Meldung vom Schritt davor. Das lag am Fotoskript, das nur das Fragment der Adresse geändert hatte; es öffnet den Link jetzt wie aus dem E-Mail-Programm in einer neuen Seite.

**Abweichungen, alle beabsichtigt:**

1. **Suchfeld, Sammlungen und Schlagworte** gibt es in keiner Vorlage (F-06). Das Feld folgt den Eingabefeldern, die Auswahl den Chips und die Schlagworte den Badges der Vorlagen.
2. **Dialog «Sammlungen», Konto-Seite «Benachrichtigungen», `/abmelden` und die E-Mail** sind ebenfalls aus Bauteilen der Vorlagen zusammengesetzt (F-06).
3. **«Mitglied werden»** bleibt für Fans deaktiviert bis Abschnitt 19 (bezahlte Stufen) und F-41 (Follower-Stufe).
4. Wie in den Abschnitten 6 bis 9 fehlt die Checkliste rechts (Abschnitt 11), und die eingestellte Domain steht statt `aera.example`.

### Neue Texte (F-06, F-32)

Jeweils Deutsch und Englisch. Für diese Texte gibt es keine Vorlage; sie folgen dem Ton der Vorlagen (Du-Form, Verb am Anfang der Knöpfe).

| Namensraum | Schlüssel und Deutsch |
| --- | --- |
| `posts` | `tags` Schlagworte; `tagsHint` Mit Komma getrennt, höchstens {max}. Fans finden Beiträge über ihre Schlagworte.; `collections` Sammlungen; `collectionsNone` Noch keine Sammlung. Du legst sie im Abschnitt «Beiträge» unter «Sammlungen» an.; `email` Als E-Mail senden; `emailText` Sobald der Beitrag erscheint, bekommen ihn deine Fans per E-Mail. Wer keinen Zugang hat, bekommt nur den freien Teil.; `emailSending` Die E-Mail wird gerade verschickt.; `emailSent` Als E-Mail verschickt am {date} an {count} (niemanden / # Fan / # Fans).; `searchLabel` Beiträge durchsuchen; `searchPlaceholder` Titel, Text, Schlagwort; `search` Suchen; `clearSearch` Suche löschen; `allPosts` Alle Beiträge; `tagShow` Beiträge mit #{tag} zeigen; `tagRemove` Filter #{tag} entfernen; `searching` Sucht …; `found` {count} Beitrag/Beiträge gefunden.; `foundMore` Mehr als {count} Beiträge gefunden.; `noneFound` Keine Beiträge gefunden.; `noneFoundText` Versuch es mit anderen Wörtern oder setze die Filter zurück.; `resetFilters` Filter zurücksetzen |
| `posts.errors` | `tagsTooMany`, `tagsTooLong`, `tagsInvalid`, `tagsRepeated` (Jedes Schlagwort nur einmal.), `collectionUnknown` |
| `collections` | `title` Sammlungen; `lede` Fasse Beiträge zusammen, etwa zu einem Thema. Fans wählen eine Sammlung und sehen nur ihre Beiträge. …; `empty` Noch keine Sammlung.; `new` Neue Sammlung; `edit` Sammlung bearbeiten; `name` Titel; `description` Beschreibung; `add` Sammlung anlegen; `save` Sammlung speichern; `posts` Noch kein Beitrag / # Beitrag / # Beiträge; `created` Sammlung angelegt.; `saved` Sammlung gespeichert.; `deleted` Sammlung gelöscht. Ihre Beiträge bleiben.; `full` Du hast {max} Sammlungen, mehr gehen nicht. Lösche zuerst eine.; `errors.titleTaken` Eine Sammlung mit diesem Titel gibt es schon. |
| `notifications` | `title` Benachrichtigungen / per E-Mail.; `lede` Wähle, von welchen Seiten du neue Beiträge per E-Mail bekommst.; `choices.title` Neue Beiträge; `choices.empty` Du folgst noch keiner Seite. …; `choices.newPost` Neue Beiträge von {pageHost} per E-Mail; `choices.on` / `off` Du bekommst E-Mails von {pageName}. / Keine E-Mails mehr von {pageName}. |
| `notifications.unsubscribe` | `titleOn` Keine E-Mails mehr / von {pageName}?; `titleOff` Keine E-Mails / von {pageName}.; `stop` E-Mails abbestellen; `start` E-Mails wieder bekommen; `done` E-Mails von {pageName} abbestellt.; `manageAll` Alle E-Mails verwalten; `brokenTitle` Dieser Link / gilt nicht.; `broken` Vielleicht wurde er nicht ganz kopiert. … |
| `email.newPost` | `subject` {pageName}: {title}; `intro` {pageName} hat einen neuen Beitrag veröffentlicht.; `locked` Den ganzen Beitrag lesen Mitglieder. Auf der Seite siehst du, wie du ihn freischaltest.; `button` Beitrag ansehen; `footer` Du bekommst diese E-Mail, weil du bei {pageName} auf Aera Mitglied bist oder der Seite folgst.; `unsubscribe` Keine E-Mails mehr von {pageName} |

## Entscheidungen in diesem Abschnitt

Keine davon greift einer offenen Frage vor; jede lässt sich ändern.

- **Grenzen:**
  - Schlagworte höchstens 30 Zeichen und 10 je Beitrag.
  - Sammlungen höchstens 30, Titel 60 und Beschreibung 280 Zeichen.
  - Suche höchstens 100 Zeichen und 8 Wörter.
  - Die PRD nennt keine Zahlen. Sie halten Filter und Listen auf dem Handy übersichtlich und sind je eine Konstante in `organize.ts` und ein Check in der Datenbank.
- **Suche nach Wortanfängen in jeder Sprache:** «genua» findet «Genua», «Misch» findet «Mischpult». Ohne Stammformen, weil die Sprache eines Beitrags nicht bekannt ist.
- **Schlagworte zählen zum Titel:** Wer den Titel nicht sieht, sieht und findet auch die Schlagworte nicht.
- **E-Mail standardmässig an:** Ein Fan bekommt die E-Mails einer Seite, bis er sie abbestellt (I-8: «an berechtigte Fans»). Ob für Follower eine Einwilligung per E-Mail nötig ist, gehört zu F-41.
- **Abmeldeseite fragt zuerst:** Ein Klick auf den Link allein bestellt nicht ab, weil Virenscanner von E-Mail-Diensten Links öffnen. Das E-Mail-Programm bestellt über den Kopf `List-Unsubscribe-Post` mit einem Klick ab.
- **Schlüssel im Fragment:** Der Link aus der E-Mail landet so nicht in Protokollen oder im Referer.
- **Filter nicht in der Adresse:** Suche und Filter stehen nicht in der URL. Ein geteilter Link zeigt die Seite ohne Filter; so bleibt eine Adresse je Seite für Suchmaschinen (Abschnitt 11). Filter in der Adresse lassen sich später ergänzen.
- **Sammlungen und E-Mail unter «Weitere Einstellungen»:** Dort liegen schon Zeitpunkt, Sichtbarkeit und Milchglas eines Beitrags.

## Was offen bleibt

- **F-46 (Kommentare, Reaktionen, Anpinnen, I-7):** offen; nicht gebaut. Damit fehlt auch die Kommentarzahl als Angabe im Milchglas (M-7).
- **F-47 (Serien, I-5):** offen; gebaut sind Sammlungen und Schlagworte.
- **F-41 (Beitreten zur Follower-Stufe, E-2):** offen; «Mitglied werden» an der kostenlosen Stufe bleibt deaktiviert. Erst damit gibt es Follower, die Beiträge per E-Mail bekommen.
- **F-18 (E-Mail-Dienst):** offen; lokal und in CI geht alles an Mailpit.
- **Empfänger:** Bis Abschnitt 11 ist jede Seite ein Entwurf, also bekommt kein Fan eine E-Mail. Bezahlte Mitglieder gibt es mit dem Checkout ab Abschnitt 19.
- **Navigation:** `/konto/benachrichtigungen` erreicht man heute über den Link in der E-Mail und «Alle E-Mails verwalten» auf `/abmelden`. Wie `/konto/sicherheit` steht die Seite noch in keiner Navigation. Für Creator kommt sie mit dem Studio (Abschnitt 12), für Fans mit dem Fan-Bereich (Abschnitt 15); beide Abschnitte tragen das im Bauplan.
- **Lokale `.env`:** Wer schon eine `.env` hat, ergänzt das neue Geheimnis mit `node tools/create-local-env.mjs --update`; bestehende Werte bleiben.
