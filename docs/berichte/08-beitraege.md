# Baubericht Abschnitt 8: Beiträge und Verkaufseinstellungen

**Datum:** 11.12.2026
**Stand:** gebaut, lokal und in CI geprüft. Kein Haltepunkt; weiter mit Abschnitt 9.

## Kurz

- **Beiträge** werden in «Mein Bereich» geschrieben, bearbeitet, geplant und gelöscht (mit «Rückgängig»), wie in der Vorlage.
  - Das Formular hat Titel, Text, Paywall-Marke «[Ab hier gesperrt]», «Wer darf den Beitrag lesen?» (Alle, Mitglieder, Einzelkauf), «Auch einzeln kaufbar» und Preis (I-2, V-1 bis V-3, E-3).
  - Neue Beiträge kommen über «Erstellen» oder «Beitrag schreiben» im Leerzustand.
- **Weitere Einstellungen (F-06):**
  - Art des Beitrags: Text, Bilder, Video, Audio, Dateien, Umfrage, Link (I-1).
  - Jede Datei einzeln gesperrt oder offen (V-4).
  - «Welche Mitglieder?»: alle Stufen, nur bestimmte Stufen oder auch Follower.
  - «Später für mehr Fans öffnen»: früherer Zugang für höhere Stufen (V-2).
  - Veröffentlichen zu einem Zeitpunkt (I-4).
  - Preisvorlagen und der Standard für neue Beiträge (V-6, E-3).
- **Preis:** Einzelkauf mit Festpreis oder freier Preiswahl, je Währung wie bei den Produkten aus Abschnitt 7.
- **Massenänderung (V-6):** «Mehrere ändern» wählt Beiträge aus; «Zugang und Preis ändern» setzt beides für alle gewählten auf einmal.
- **Fans** sehen veröffentlichte Beiträge, die neuesten zuerst, je 20 mit «Mehr laden».
  - Was gesperrt ist, liefert der Server nicht aus, nur die Länge des Texts und die Zahl der gesperrten Dateien (Regel 4).
  - Darüber liegt das Milchglas der Vorlage mit dem Weg hinein: «Für Mitglieder ab CHF 5 im Monat» oder «Einzeln für CHF 3».
- **«Ansehen als»** in «Mein Bereich» zeigt die Seite als Gast oder als Mitglied einer Stufe (V-5); die Auswahl ist schon hier gebaut, nicht erst in Abschnitt 9.
- **Regel aus dem Prototyp:** Wird die letzte Stufe gelöscht, werden Beiträge für Mitglieder wieder zum Entwurf, und die Meldung sagt es. «Rückgängig» holt Stufe und Beiträge zurück.
- **Zugriffsprüfung (Regel 1):** Der Resolver `post` steht in `canAccess`. Ob jemand einen Beitrag oder seine Dateien sieht, entscheidet nur er.
- **Cron:** Der neue Job `publish-scheduled` veröffentlicht geplante Beiträge.

## Was gebaut ist

### Regeln (`packages/domain/src/posts/posts.ts`)

- **Text:**
  - Titel höchstens 120 und Text höchstens 8000 Zeichen (Vorlage).
  - Der Text wird an der Marke in zwei Teile geteilt, frei und gesperrt. Ohne Marke ist der ganze Text gesperrt, wie in der Vorlage. Gespeichert werden nur die zwei Teile; die Marke hat jede Sprache selbst.
  - Eine zweite Marke bleibt Text im gesperrten Teil (F-42 offen), und das Formular weist darauf hin.
- **Arten (I-1):**
  - Text ohne Dateien.
  - Bilder 1 bis 20, Video genau 1, Audio und Dateien je 1 bis 20.
  - Umfrage mit 2 bis 10 Antworten zu je höchstens 100 Zeichen, keine doppelt.
  - Link mit höchstens 2048 Zeichen, nur `https://`.
- **Zugang:**
  - Die fünf Zugangsarten sind öffentlich, Follower, Mitglieder (alle bezahlten Stufen, auch spätere), bestimmte Stufen und Einzelkauf.
  - Dazu kommen «auch einzeln kaufbar» und eine spätere, weitere Öffnung.
  - `postRules` macht daraus die Regeln, die gespeichert werden.
  - `rulesInForce` sagt, welche Regeln zu einem Zeitpunkt gelten: Spätere Regeln zählen erst ab ihrem Zeitpunkt, und gelöschte Stufen fallen weg.
- **Letzte Stufe gelöscht:** `needsTiers` sagt, ob ein veröffentlichter Beitrag ohne die verbliebenen Stufen noch Leser hätte. Ein Mitglieder-Beitrag, der auch einzeln kaufbar ist, wird wie in der Vorlage ebenfalls zum Entwurf.
- **Zeitplanung:** höchstens 365 Tage im Voraus, nicht in der Vergangenheit.
  - `isLive`: Ein geplanter Beitrag ist ab seinem Zeitpunkt für Fans da, auch bevor der Cron-Job gelaufen ist.
- **Preisvorlagen:** Name höchstens 40 Zeichen, einer je Name und Creator.

### Datenmodell (`packages/db`, Migration `20261211160000_beitraege`)

- **Neue Tabellen:**
  - `posts`: Art, Titel, freier und gesperrter Text, Status (Entwurf, geplant, veröffentlicht), Zeitpunkt, erste Veröffentlichung, Link, Papierkorb.
  - `post_access_rules` und `post_access_rule_tiers`: wer lesen darf, mit Zeitpunkt.
  - `post_media`: die Dateien eines Beitrags aus `media` (Abschnitt 4), je mit «gesperrt».
  - `poll_options` und `poll_votes`: eine Stimme je Person und Umfrage.
  - `post_defaults` und `post_default_tiers`: Standard für neue Beiträge.
  - `price_templates` und `price_template_amounts`.
- **Erweitert:**
  - `media` kennt die Zwecke «Audio» und «Video».
  - `prices` gehört jetzt einer Stufe, einem Produkt oder einem Beitrag. Ein Preis bleibt unveränderlich (Trigger AE009), auch für Beiträge.
- **Zugangsregeln werden nur ergänzt (Trigger AE016):**
  - Eine Regel ändert sich nie. Sie wird einmal als abgelöst markiert, und neue Regeln kommen dazu. So bleibt nachvollziehbar, wer wann lesen durfte.
  - Gelöscht wird eine Regel nur mit ihrem Beitrag, wenn er den Papierkorb endgültig verlässt.
  - Stufen in Regeln und im Standard müssen bezahlte Stufen sein.
- **Weitere Trigger:**
  - AE015: Eine Datei passt zur Art des Beitrags, und nur Umfragen haben Antworten.
  - AE017: Die Art eines Beitrags bleibt, solange er Dateien oder Antworten hat; die API entfernt sie vorher.
- **Funktionen (`packages/db/src/posts.ts`):**
  - `setPostRules` löst Regeln nur ab, wenn sie sich ändern.
  - `setPostMedia` und `setPollOptions` speichern Dateien und Antworten.
  - `demotePostsWithoutReaders` und `restoreDemotedPosts` setzen Beiträge beim Löschen einer Stufe zurück und holen sie mit «Rückgängig» wieder.
  - `publishScheduledPosts` ist für den Cron-Job.
- **Mandantentrennung:** Alle neuen Tabellen laufen über `forCreator` und führen `creator_id` in ihren Fremdschlüsseln mit (Regel 4).

### API (`apps/api/src/routes/posts.ts`, `src/posts.ts`)

| Route | Was |
| --- | --- |
| `GET /v1/creators/:creatorId/posts?cursor` | Beiträge für «Mein Bereich», auch Entwürfe und geplante |
| `POST /v1/creators/:creatorId/posts` | Neuer Beitrag |
| `PUT /v1/creators/:creatorId/posts/:postId` | Beitrag ändern |
| `PUT /v1/creators/:creatorId/posts/bulk` | Zugang und Preis für bis 100 Beiträge |
| `DELETE /v1/creators/:creatorId/posts/:postId` | In den Papierkorb |
| `POST /v1/creators/:creatorId/posts/:postId/restore` | «Rückgängig» |
| `PUT /v1/creators/:creatorId/post-defaults` | Standard für neue Beiträge |
| `POST`, `PUT`, `DELETE /v1/creators/:creatorId/price-templates…` | Preisvorlagen |
| `PUT /v1/creators/:creatorId/posts/:postId/vote` | Stimme in einer Umfrage; eine spätere ersetzt sie |
| `GET /v1/pages/:address/posts?cursor&as` | Weitere Beiträge für Fans |

- **Wer:** Die Routen unter `/v1/creators/` nur das Team; abstimmen, wer den Beitrag lesen darf.
- **Seite für Fans** (`GET /v1/pages/:address`): enthält die ersten 20 Beiträge.
  - Für Berechtigte gibt es Text, Dateien, Umfrage oder Link.
  - Für alle anderen gibt es den freien Teil, die Länge des gesperrten Teils, die offenen Dateien, die Zahl der gesperrten und den Weg hinein. Der gesperrte Text, gesperrte Dateien, Antworten und Links verlassen den Server nicht.
  - Ergebnisse einer Umfrage sehen, wer abgestimmt hat, und das Team.
- **«Ansehen als»:** `?as=guest` oder `?as=<Stufe>` gilt nur für das Team. Die Antwort kommt aus `previewMany`, derselben Prüfung wie für echte Fans, nur mit angenommenem Zugang.
- **Zugriff (Regel 1):**
  - `canAccessMany` prüft eine ganze Seite Beiträge in einem Durchgang, mit denselben Regeln wie `canAccess`.
  - Bis Abschnitt 11 ist jede Seite ein Entwurf, den nur das Team sieht (S-1); in der Vorschau gelten die Regeln, die zu dem Zeitpunkt gelten.
  - `postMediaHolders`: Die Dateien eines Beitrags sieht nur, wer den Beitrag sieht.
- **Stufe löschen:** Die Route aus Abschnitt 7 setzt Beiträge ohne Leser zurück auf Entwurf und meldet ihre Zahl; «Rückgängig» holt sie zurück.
- **Fehler:**
  - Titel, Text, Dateien, Antworten und Link je mit eigenem Code, zum Beispiel `title_missing` oder `poll_too_few`.
  - Zugang mit `access_*`, zum Beispiel ohne Stufe oder mit einer späteren Öffnung, die nicht weiter ist.
  - `schedule_in_past` und `schedule_too_far`.
  - `poll_has_votes`: Nach der ersten Stimme bleiben die Antworten, wie sie sind.
  - `media_unavailable`, `template_name_taken`, `poll_not_live`, `option_unknown`.
- **Mandantenmatrix:** Alle neuen Routen stehen darin. Ein fremder Creator liest, ändert, löscht, holt zurück und stimmt nichts ab, und die Daten bleiben dabei unverändert.

### Cron: Veröffentlichen (`apps/cron/src/jobs.ts`)

- `publish-scheduled` setzt fällige geplante Beiträge auf «veröffentlicht», mit ihrem geplanten Zeitpunkt.
- Fans sehen einen fälligen Beitrag schon vorher; der Job hält nur den Status richtig.
- Den Zeitplan (alle 5 Minuten) setzt der Cron-Dienst auf Railway (Abschnitt 29, nachgetragen).

### Web (`apps/web/src/components/page/`)

- **`PostDialog.tsx`:** die Formulare «Neuer Beitrag» und «Beitrag bearbeiten».
  - Felder, Texte, Fehler und Fokus wie in der Vorlage.
  - «Paywall-Marke einfügen» setzt die Marke an die Schreibmarke, mit Leerzeilen davor und danach.
  - Enter im Titel springt in den Text.
  - «Weitere Einstellungen» ist zugeklappt und klappt auf, wenn das erste falsche Feld darin liegt.
  - Löschen wie bei Stufen und Produkten.
- **`PostCards.tsx`:**
  - Karten für den Editor mit Status und Zugang, zum Beispiel «24 Zeichen hinter Milchglas».
  - «Mehrere ändern» mit Auswahl und dem Dialog «Zugang und Preis ändern».
  - Die Beiträge für Fans mit Milchglas, Bildern, Audio, Video, Dateien zum Herunterladen, Umfrage und Link.
  - «Mehr laden» setzt den Fokus auf den ersten neuen Beitrag.
- **`posts.ts`:** reine Helfer für den Zustand des Formulars, die Marke, Datum und Bezeichnungen.
- **`MyArea.tsx`:** «Ansehen als» mit Gast und jeder Stufe, Meldung beim Löschen einer Stufe, Speichern über die Warteschlange aus Abschnitt 6.
- **`FanPage.tsx` und die Seite unter der Subdomain:** zeigen die Beiträge, mit «Mehr laden» und Abstimmen.

## Tests

| Bereich | Neue Tests | Ergebnis |
| --- | --- | --- |
| Regeln `posts.test.ts` | 22 | bestanden (Paket domain: 169) |
| Datenbank `posts.test.ts` und Trigger | 25 | bestanden (Paket db: 168) |
| API `posts.test.ts`, `access.test.ts`, Mandantenmatrix | 20, dazu Zugriff und Matrix erweitert | bestanden (API: 346) |
| Cron `publish-scheduled` | 1 | bestanden (Cron: 26) |
| Medien: Audio und Video | erweitert | bestanden (media: 7) |
| Web `posts.test.ts` | 30 | bestanden (Web: 103) |
| Übersetzungen | – | bestanden (11) |

Die übrigen Pakete liefen unverändert durch: config 23, email 8, storage 32, ui 63, worker 49.

- **Zugangsregeln über `canAccess`** als Entscheidungstabelle: öffentlich, Follower, Mitglieder, eine Stufe, Einzelkauf und Stufe oder Einzelkauf, je für Gast, Follower und Mitglieder zweier Stufen. Dazu der Weg hinein über dem Milchglas, die spätere Öffnung vor und nach ihrem Zeitpunkt, gelöschte Stufen und die Vorschau des Teams.
- **Zeitplanung mit gesetzter Uhr:** Ein geplanter Beitrag ist vor seinem Zeitpunkt nicht da und danach schon, vor und nach dem Cron-Job.
- **Regel «letzte Stufe gelöscht»:** Mitglieder-Beiträge werden Entwurf, öffentliche und reine Einzelkäufe nicht; «Rückgängig» holt sie zurück.
- **Rohantwort:** Für Nicht-Berechtigte enthält die Antwort weder den gesperrten Text noch die gesperrte Datei, die Antworten einer Umfrage oder die Adresse eines Links. Der Test über alle Arten mit Vorschaubildern, Standbild und Dauer gehört zu Abschnitt 9.

**Abdeckung:**

| | Anweisungen | Zweige | Funktionen | Zeilen |
| --- | --- | --- | --- | --- |
| ganze API | 99.04 % | 94.74 % | 98.89 % | 99.64 % |
| `src/posts.ts` | 99.02 % | 91.51 % | 100 % | 100 % |
| `routes/posts.ts` | 98.76 % | 92 % | 100 % | 100 % |
| `page-view.ts` | 96.82 % | 86.48 % | – | – |
| `access/access-control.ts` | 100 % | 100 % | 100 % | 100 % |
| db `posts.ts` | 100 % | 90.47 % | 100 % | 100 % |
| domain `posts/` | 100 % | 98.54 % | – | – |

**Ende-zu-Ende** (`apps/web/e2e/beitraege.spec.ts`, bei 390 und 1440 px), lokal nur Chromium:

1. **Beitrag mit Marke nur für Mitglieder:**
   - Vorbelegung «Alle» wie in der Vorlage, dann «Mitglieder».
   - Fehler ohne Titel; Enter springt in den Text.
   - Marke einfügen; eine zweite zeigt den Hinweis.
   - Veröffentlichen; die Karte zeigt «24 Zeichen hinter Milchglas».
   - Fan-Ansicht mit Milchglas «Für Mitglieder ab CHF 5 im Monat» und Link zur Mitgliedschaft.
   - «Ansehen als» Mitglied öffnet den Text; nach dem Neuladen lässt sich der Beitrag bearbeiten.
2. **Planen und Entwurf:** Geplant für morgen 09:30, Status «Geplant»; beide fehlen in der Fan-Ansicht.
3. **Massenänderung:**
   - Zwei Beiträge auf «Alle», dann auf Einzelkauf CHF 3.
   - «Fertig» gibt den Fokus an «Mehrere ändern».
   - Fans sehen «Einzeln für CHF 3» mit deaktiviertem «Freischalten».
4. **Mehr laden, Löschen, letzte Stufe:**
   - 22 Beiträge: 20, dann «Mehr laden», dann 22, mit Fokus auf dem ersten neuen.
   - Die Fan-Ansicht zeigt ebenso 20, dann 22.
   - Löschen mit «Rückgängig».
   - Stufe löschen: «Stufe gelöscht. 1 Mitglieder-Beitrag ist wieder Entwurf.»
5. **Bilder und Umfrage auf der eigenen Seite:**
   - Bilder-Beitrag mit einem offenen und einem gesperrten Bild. Gäste sehen ein Bild und «Dazu 1 gesperrte Datei.», Mitglieder beide.
   - Umfrage abstimmen: «Stimme gezählt.», «1 Stimme», auch nach dem Neuladen.
   - Die Bilder sind wirklich geladen.

Dazu im bestehenden `mein-bereich.spec.ts`: Im Menü «Erstellen» sind Beitrag, Stufe und Produkt bedienbar; Enter öffnet «Neuer Beitrag» mit Fokus im Titel, Escape gibt ihn an «Erstellen» zurück.

axe im Formular, im Dialog der Massenänderung, in der Fan-Ansicht und auf der eigenen Seite: keine ernsten oder kritischen Befunde.

- **Ergebnisse:** ganze Suite in Chromium: 88 bestanden (390 und 1440 px). Firefox und WebKit laufen in CI.
- **Weitere Prüfungen:** Formatierung, Lint und Typen über das ganze Repository sind sauber.
- **CI:** Lauf 48805815598 auf Commit `1dcf176` bestanden (11.12.2026, 14:45 bis 15:09 UTC). Alle Schritte grün: Formatierung, Lint, Typen, Unit- und Integrationstests, Build, Start der gebauten Dienste und die Ende-zu-Ende-Tests in Chromium, Firefox und WebKit bei 390 und 1440 px.

## Ansichten im Browser (390 und 1440 px)

Die Vergleichsbilder liegen in `docs/berichte/bilder/08-beitraege/`, links jeweils die Vorlage, rechts Aera, mit den Werten der Beispielseite der Vorlage. Neu erzeugen mit `pnpm --filter @aera/web report:photos beitraege`.

| Ansicht | Bilder |
| --- | --- |
| Beiträge leer | `beitraege-leer-1440-vorlage-aera.jpg`, `beitraege-leer-390-…` |
| «Neuer Beitrag» | `beitrag-neu-1440-…`, `beitrag-neu-390-…` |
| «Neuer Beitrag» mit Fehler | `beitrag-fehler-1440-…`, `beitrag-fehler-390-…` |
| Für Mitglieder, mit Marke | `beitrag-mitglieder-1440-…`, `beitrag-mitglieder-390-…` |
| Beiträge im Editor | `beitraege-1440-…`, `beitraege-390-…` |
| Fan-Ansicht, gesperrt | `fan-gesperrt-1440-…`, `fan-gesperrt-390-…` |
| Fan-Ansicht als Mitglied | `fan-mitglied-1440-…`, `fan-mitglied-390-…` |
| «Weitere Einstellungen» (nur Aera, F-06) | `beitrag-weitere-1440-aera.jpg`, `beitrag-weitere-390-aera.jpg` |
| Bilder-Beitrag mit gesperrtem Bild (nur Aera) | `beitrag-bilder-1440-aera.jpg`, `beitrag-bilder-390-aera.jpg` |
| «Mehrere ändern» (nur Aera, V-6) | `mehrere-auswahl-1440-aera.jpg`, `mehrere-auswahl-390-aera.jpg` |
| «Zugang und Preis ändern» (nur Aera, V-6) | `mehrere-dialog-1440-aera.jpg`, `mehrere-dialog-390-aera.jpg` |
| Bilder und Umfrage für Fans (nur Aera) | `fan-bilder-umfrage-1440-aera.jpg`, `fan-bilder-umfrage-390-aera.jpg` |

Formular, Marke mit Hinweis, Auswahl des Zugangs, Karten mit Status, Milchglas mit Platzhalterzeilen und Weg hinein stimmen in Aufbau, Abständen und Texten mit der Vorlage überein. Beim Vergleich behoben: Abstand des Hinweises unter der Marke, Abstand über «Wer darf den Beitrag lesen?», Innenabstand der Beiträge bei 390 px und die Ausrichtung der Leiste «Ansehen als».

**Abweichungen, alle beabsichtigt:**

1. **«Weitere Einstellungen»** unter dem Preis (F-06). Zugeklappt sieht das Formular aus wie in der Vorlage, nur mit dieser einen Zeile mehr.
2. **«Mehrere ändern»** steht als Textknopf über den Beiträgen. Die Vorlage hat keine Massenänderung; die PRD verlangt sie (V-6).
3. **Arten ohne Vorlage:** Bilder, Video, Audio, Dateien, Umfrage und Link sind aus den Bauteilen der Vorlage zusammengesetzt. Die Antworten einer Umfrage sind Knöpfe mit Rahmen.
4. **«Mitglied werden» und «Freischalten»** sind für Fans deaktiviert, bis Abschnitt 19 und 20 den Checkout bauen.
5. **Die Checkliste rechts** fehlt bei 1440 px wie in Abschnitt 6 und 7 (Abschnitt 11); der Tab «Studio» ist deaktiviert (Abschnitt 12).
6. **Datumsfeld:** Der Foto-Browser läuft ohne Spracheinstellung und zeigt im Feld «Veröffentlichen am» mm/dd/yyyy. Ein Browser mit Deutsch zeigt dd.mm.yyyy; das Format kommt vom Browser.
7. **Text der Fehlermeldung «Text fehlt»:** Die Vorlage sagt «Schreib ein paar Sätze. Bilder, Audio und Video folgen im vollen Editor.» Den zweiten Satz gibt es nicht, weil Bilder, Audio und Video schon unter «Weitere Einstellungen» sind.
8. **Domain:** wie in Abschnitt 6 die eingestellte Domain statt `aera.example`.

### Neue Texte (F-06)

Alle anderen Texte des Formulars, der Karten und des Milchglases stammen aus der Vorlage. Neu sind, jeweils Deutsch und Englisch, im Namensraum `posts`:

| Bereich | Schlüssel und Deutsch |
| --- | --- |
| Planen | `schedulePublish` Veröffentlichung planen; `scheduled` Beitrag geplant für {date}.; `schedule` Veröffentlichen am; `scheduleHint` Leer lassen, um sofort zu veröffentlichen.; `status.scheduled` Geplant |
| Art und Dateien | `kind` Art des Beitrags; `kinds.poll` Umfrage; `chooseUploads` Dateien wählen; `lockHint` Gesperrte Dateien sehen nur, wer den Beitrag lesen darf. |
| Umfrage | `answers` Antworten; `addAnswer` Antwort hinzufügen; `removeAnswer` Antwort {number} entfernen; `answersLocked` Es wurde schon abgestimmt. Die Antworten bleiben, wie sie sind.; `yourVote` Deine Wahl; `voted` Stimme gezählt. |
| Welche Mitglieder | `whoExactly` Welche Mitglieder?; `exact.members` Alle Stufen / Jede bezahlte Stufe, auch spätere.; `exact.tiers` Nur bestimmte Stufen / Zum Beispiel früher Zugang für höhere Stufen.; `exact.followers` Auch Follower / Alle mit einer Stufe, auch der kostenlosen. |
| Später öffnen | `later` Später für mehr Fans öffnen; `laterText` Zuerst für die Gewählten, ab einem Zeitpunkt auch für andere.; `laterAudience` Ab dann für; `laterAt` Ab; `laterAudiences.*` Follower / Alle Mitglieder; `laterNote.*` Ab {date} für alle frei. / Ab {date} für Follower. / Ab {date} für alle Mitglieder. |
| Preisvorlagen und Standard | `template` Preisvorlage; `templateSaveAs` Als Vorlage speichern; `templateName` Name der Vorlage; `templateSave` Vorlage speichern; `templateSaved` Vorlage gespeichert.; `templateDelete` Vorlage löschen; `templateDeleted` Vorlage gelöscht.; `asDefault` Als Standard für neue Beiträge; `asDefaultText` Neue Beiträge beginnen mit diesem Zugang und dieser Preisvorlage. |
| Karten und Fans | `label.membersSingle` Für Mitglieder, einzeln {price}; `label.followers` Für Follower; `label.followersSingle` Für Follower, einzeln {price}; `label.tiers` Für {names}; `viaSingleFlexible` Einzeln ab {price}; `viaFollowers` Kostenlos für Follower; `viaNone` Nur für ausgewählte Mitglieder; `lockedMedia` Dazu {count} gesperrte Datei(en).; `loadMore` Mehr laden; `download` {name} herunterladen; `openLink` Link öffnen |
| Mehrere ändern | `select` Mehrere ändern; `selectDone` Fertig; `selectPost` {title} auswählen; `bulkOpen`, `bulkTitle` Zugang und Preis ändern; `bulkHint` Gilt für {count} Beiträge. Titel, Text und Zeitpunkt bleiben, wie sie sind.; `bulkSave` Änderungen übernehmen; `bulkSaved` {count} Beiträge geändert. |
| Stufe gelöscht | `tierDeletedDemoted` Stufe gelöscht. {count} Mitglieder-Beitrag ist / Mitglieder-Beiträge sind wieder Entwurf. |
| `errors.*` (neu) | Der Titel hat höchstens {max} Zeichen. / Der Text hat höchstens {max} Zeichen. / Lade mindestens eine Datei hoch. / Höchstens {max} Dateien. / Die Datei ist grösser als {size}. Nimm eine kleinere Datei. / Diese Datei können wir nicht verwenden. Versuch es mit einer anderen. / Gib mindestens {min} Antworten an. / Höchstens {max} Antworten. / Eine Antwort hat höchstens {max} Zeichen. / Jede Antwort nur einmal. / Gib einen Link an. / Gib eine Adresse an, die mit https:// beginnt. / Der Link hat höchstens {max} Zeichen. / Wähle mindestens eine Stufe. / Später kann der Beitrag nur für mehr Fans aufgehen. / Wähle einen Zeitpunkt nach der Veröffentlichung. / Wähle Datum und Uhrzeit. / Wähle einen Zeitpunkt in der Zukunft. / Höchstens {days} Tage im Voraus. / Es wurde schon abgestimmt. … / Eine Datei ist nicht mehr verfügbar. Lade sie noch einmal hoch. / Gib der Vorlage einen Namen. / Der Name hat höchstens {max} Zeichen. / Eine Vorlage mit diesem Namen gibt es schon. / Die Umfrage ist noch nicht veröffentlicht. |

Die Fehlertexte zu Dateien sind dieselben wie bei den Produkten in Abschnitt 7.

## Entscheidungen in diesem Abschnitt

Keine davon greift einer offenen Frage vor; jede lässt sich ändern.

- **Eine Marke je Beitrag**, bis F-42 beantwortet ist. Teilabschnitte für verschiedene Fans gehen über «Später für mehr Fans öffnen».
- **Ergebnisse einer Umfrage** sehen, wer abgestimmt hat, und das Team. Wer noch nicht abgestimmt hat, sieht nur die Antworten, damit die Zahlen nicht lenken.
- **«Ansehen als»** gibt es nur für das Team. Die Vorschau nimmt den Zugang einer Stufe an; sie fragt dieselbe Zugriffsprüfung wie für echte Fans.
- **Offene Dateien** sieht bis Abschnitt 11 nur, wer den Beitrag sieht, also das Team. Sobald eine Seite veröffentlicht ist, sieht sie jeder, der die Karte des Beitrags sieht.
- **Die erste Veröffentlichung** bleibt das Datum des Beitrags, auch wenn er zwischendurch wieder Entwurf war, wie in der Vorlage.
- **Massenänderung in «Mein Bereich»** (F-06): nur Zugang und Preis; Titel, Text und Zeitpunkt bleiben.
  - Wird ein öffentlicher Beitrag dabei geschlossen, ist sein ganzer Text gesperrt, wie ein Beitrag ohne Marke.
  - Im Formular sperrt das Schliessen eines öffentlichen Beitrags auch seine Dateien; der Creator kann einzelne wieder öffnen.
- **Enter im Titel** veröffentlicht nicht, sondern springt in den Text. Ein halber Beitrag soll nicht aus Versehen live gehen.
- **Datum auf den Karten:** ohne Jahr, ausser es ist ein anderes Jahr als das laufende.
- **Neue Beiträge** kommen über «Erstellen», wie in der Vorlage; nur der Leerzustand hat einen eigenen Knopf.
- **«Welche Mitglieder?»** steht unter «Weitere Einstellungen». «Mitglieder» heisst wie in der Vorlage: alle bezahlten Stufen, auch spätere.
- **Video** wird bis Abschnitt 16 als Datei gespeichert und so ausgeliefert (MP4, WebM, QuickTime).

## Unterwegs gefunden und behoben

1. **«Ansehen als» zeigte als Mitglied die Daten des Gasts:** Die Liste wechselte schon beim Wählen, bevor die neuen Daten da waren, und blieb dann bei den alten. Jetzt wechselt sie erst mit den Daten; scheitert der Abruf, springt die Auswahl zurück. Gefunden vom Ende-zu-Ende-Test.
2. **Abstände gegenüber der Vorlage:** Hinweis unter der Marke, Abstand über der Auswahl des Zugangs, Innenabstand der Beiträge bei 390 px, und die Leiste «Ansehen als» war zentriert (aus Abschnitt 6). Gefunden beim Vergleich der Bilder.
3. **Ein zusätzlicher Knopf «Beitrag schreiben»** über der Liste war nicht in der Vorlage und ist entfernt.
4. **Der Test des Menüs «Erstellen»** aus Abschnitt 6 erwartete «Beitrag» deaktiviert; er prüft jetzt, dass sich das Formular öffnet.

## Offen

- **F-42** (mehrere Paywall-Marken): Die PRD sagt V-3 «mehrere Marken für Teilabschnitte», die Vorlage hat eine. Bis zur Antwort gilt eine Marke, eine zweite bleibt Text, und das Formular weist darauf hin.
- **F-43** (Beschreibung für Bilder): Bilder in Beiträgen haben noch keinen Alternativtext (`alt=""`). Vorschlag in OFFENE-FRAGEN.
- **F-36** (Dateitypen): Die Auswahl schränkt Typen noch nicht ein; der Worker prüft jede Datei.
- **Abschnitt 9:** weichgezeichnete Kleinfassung gesperrter Bilder, Standbild und Dauer für Video und Audio, Einstellungen des Milchglases, Ansicht «als Follower» und der Test der Rohantwort über alle Arten.
- **Studio «Inhalte»:** kommt mit dem Studio in Abschnitt 12, wo es im Bauplan schon steht.
- **Nachgetragen im Bauplan:**
  - Abschnitt 11: Mit dem Veröffentlichen einer Seite prüft der Resolver der Beiträge ihren Status; offene Dateien werden dann für alle sichtbar, die den Beitrag sehen.
  - Abschnitt 29: Cron-Jobs `publish-scheduled` alle 5 Minuten und `exchange-rates` täglich (fehlte seit Abschnitt 7).
