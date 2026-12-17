# Abschnitt 32: Seite und Fan-Ansicht nach den Bildern vom 17.12.2026 (F-91)

Alexander hat am 17.12.2026 drei Bilder geschickt (`vorlagen/seite-2026-12-17/`): Bild 1 zeigt «Seite» im Bearbeitungsmodus, Bild 2 «Als Fan ansehen», Bild 3 die öffentliche Seite. Fehlende Funktionen werden gebaut. Seine Antworten auf die vier Rückfragen stehen in F-91. Der Abschnitt hat drei Teile (BAUPLAN Abschnitt 32).

## Teil 1: Seite im Bearbeitungsmodus (Bild 1)

### Was gebaut ist

- **Drei Spalten:** links die neue Spalte «Seite gestalten», in der Mitte die Seite im Browserrahmen, rechts die Checkliste oder, sobald die Seite live ist, die Übersicht.
  - Die linke Spalte reicht über die ganze Höhe und bleibt beim Scrollen stehen.
  - Bis 1240 px Breite rückt die Übersicht über die Seite.
  - Bis 860 px steht alles untereinander: Übersicht (zusammengeklappt), dann die Spalte, dann die Seite.
- **Spalte links:**
  - Oben Name und Adresse der Seite.
  - **Abschnitte:** «Kopfbereich» zuerst, dann jeder Abschnitt der Seite in seiner Reihenfolge.
    - Ein Klick wählt den Abschnitt: Die Zeile wird dunkel, die Seite springt hin.
    - Jede Zeile hat einen Griff zum Ziehen. Mit der Tastatur geht es über den Griff und die Pfeiltasten nach oben und unten. Danach sagt Aera, an welcher Stelle der Abschnitt jetzt steht.
    - Das Auge blendet einen Abschnitt für Fans aus und wieder ein. Ausgeblendete Abschnitte stehen grau mit «ausgeblendet» darunter, das Auge ist durchgestrichen.
  - **Abschnitt hinzufügen:** klappt die Abschnitte auf, die noch nicht auf der Seite sind. Kurse, Forum und Termine tragen «Kommt später» und lassen sich nicht wählen.
    - Die alte Leiste «Abschnitt hinzufügen» unter der Seite ist dafür weg.
    - Nach dem Hinzufügen steht der Fokus auf dem Griff des neuen Abschnitts.
  - **Aussehen:**
    - «Farbe» mit den sechs Farben von Aera als Auswahl (Pfeiltasten wechseln).
    - «Titelbild» und «Profilbild» mit «Ändern» (vor dem ersten Titelbild «Hochladen»).
    - «Schrift und Modus» mit «Ändern» öffnet den bisherigen Dialog «Aussehen deiner Seite» mit Schrift, hell oder dunkel und Logo.
    - Die Farbauswahl und der Knopf «Aussehen» auf dem Titelbild sind dafür weg. Dort steht nur noch «Titelbild ändern», wie auf dem Bild.
  - **Desktop/Handy:** «Handy» zeigt die Seite 390 px breit, mit den Regeln für schmale Bildschirme (kleineres Titelbild und Profilbild, engere Reiter und Karten). Am Handy selbst ist der Schalter ausgeblendet.
- **Seite in der Mitte:**
  - Der Hinweis im Browserrahmen lautet «Klicke auf einen Text, um ihn zu ändern.».
  - Der gewählte Abschnitt (oder der Kopfbereich) ist gestrichelt in der Farbe der Seite umrandet. Ein Klick oder der Fokus in einem Abschnitt wählt ihn auch.
  - Jeder Abschnitt hat eine Leiste: nach oben, nach unten, Auge, «Bearbeiten». Sie steht am gewählten Abschnitt, beim Darüberfahren und solange der Fokus im Abschnitt ist. Auf Touch-Geräten steht sie immer.
  - «Bearbeiten» klappt auf, was im Abschnitt zu tun ist, und «Abschnitt entfernen»:
    - Über mich: «Text ändern».
    - Mitgliedschaft: «Stufe hinzufügen».
    - Beiträge: «Beitrag schreiben».
    - Shop: «Produkt hinzufügen».
    - FAQ: «Frage hinzufügen».
    - Escape schliesst und gibt den Fokus an «Bearbeiten» zurück.
  - «Über mich» lässt sich weiter nicht entfernen, aber ausblenden.
  - Ein ausgeblendeter Abschnitt bleibt auf der Seite, blass, mit dem Hinweis «Ausgeblendet. Fans sehen diesen Abschnitt nicht.».
  - Die Reiter und die Knöpfe «Mitglied werden» und «Trinkgeld geben» lassen ausgeblendete Abschnitte weg.
- **Ausblenden und Entfernen (F-91 Punkt 4):**
  - **Das Auge blendet aus:** Der Abschnitt bleibt mit Inhalt und Bereich auf der Seite. Fans, Suchmaschinen, Kasse und Mitgliedschaften sehen ihn nicht.
    - Neu ist die Spalte `hidden` in `page_sections` (Migration `20261217120000_abschnitte_ausblenden`).
    - `PUT …/page/sections` nimmt `hidden` mit.
    - Die Antwort für das Team nennt die ausgeblendeten Abschnitte in `hiddenSections`.
    - Die öffentliche Seite, die Kasse für Trinkgeld und Shop, der Beitritt zu einer Stufe und die Liste der eigenen Mitgliedschaften gehen alle über dieselbe Liste der sichtbaren Abschnitte. Was ausgeblendet ist, liefert der Server Fans nicht aus.
  - **Entfernen** nimmt den Abschnitt wie bisher von der Seite und schaltet seinen Bereich aus. Rückgängig stellt ihn an seinen Platz zurück, ausgeblendet, wenn er es vorher war.
  - Der Server lehnt Ausblenden nur für Abschnitte auf der Seite und je einmal an (`hidden_not_shown`, `sections_repeated`).
- **Übersicht rechts, wenn die Seite live ist:**
  - Adresse mit «Link kopieren».
  - Eine Karte mit «Umsatz diesen Monat», «Neue Mitglieder», «Offene Aufgaben».
  - Eine Karte «Als Nächstes» mit Pfeilzeilen, in dieser Reihenfolge:
    1. Fehlgeschlagene Zahlungen («2 fehlgeschlagene Zahlungen retten»). Führt zu «Start» im Studio.
    2. Bezahlte Nachrichten («3 bezahlte Nachrichten beantworten»). Führt zu «Community», live nachgeführt wie im Studio.
    3. Der nächste geplante Beitrag («Beitrag «…» ist geplant»). Öffnet ihn in «Beitrag bearbeiten».
    4. Die offenen Punkte der Checkliste, wie bisher («Kanäle verknüpfen» usw.).
  - Die Zahlen kommen aus der Übersicht des Studios (`GET /v1/creators/:id/studio`).
  - «Offene Aufgaben» zählt die offenen Punkte der Checkliste, jede fehlgeschlagene Zahlung und die bezahlten Nachrichten als eine Aufgabe, wie «Offene Aufgaben» auf «Start». Der geplante Beitrag ist keine Aufgabe.
  - Unten «Zuletzt gespeichert: heute, 10:19» und «Seite offline nehmen».
- **Texte:** neu unter `page.side`, `page.tools` und `page.launch` (Deutsch und Englisch). Nicht mehr gebrauchte Texte der alten Farbauswahl, von «Abschnitt hinzufügen» unter der Seite und «Noch zu tun» sind entfernt.
- **Symbole:** «grip», «eye» und «eyeOff» sind neu in `@aera/ui`.

### Abweichungen vom Bild

- **Kein Auge am Kopfbereich:** Ohne Kopf hätte die Seite keinen Namen und keine Knöpfe. Der Kopfbereich lässt sich wählen, aber nicht ausblenden oder verschieben.
- **Farben:** Die sechs Farben sind die von Aera (Pfirsich, Kobalt, Salbei, Pflaume, Ziegel, Tinte). Die Farbtöne auf dem Bild sind Beispiele.
- **«Schrift und Modus»** steht zusätzlich unter «Aussehen». Ohne die Zeile wären Schrift, hell/dunkel und Logo nicht mehr erreichbar.
- **«Zuletzt gespeichert»** nennt die Zeit der letzten Speicherung in diesem Besuch. Vor der ersten Änderung fehlt die Zeile: Der Server führt keine Zeit der letzten Änderung über alle Teile der Seite (Texte, Abschnitte, Stufen, Beiträge).
- **Noch nicht in Teil 1** (kommen mit Teil 2): die Zahl der Mitglieder und Beiträge im Kopf, die Karten der Stufen mit Punkten und «Beliebt», «Mitglied werden» in Pfirsich. Das Forum gibt es erst mit Abschnitt 31 Teil 6. Auf den Fotos ist deshalb «Trinkgeld» der ausgeblendete Abschnitt.
- **Leiste am Abschnitt:** Sie steht rechts neben dem Titel des Abschnitts, nicht über dem Rand. Sonst würde sie den Inhalt darüber verdecken.
- **«Handy»** zeigt die Seite schmal mit den wichtigsten Regeln für schmale Bildschirme. Bauteile, die sich nach der Breite des Fensters richten (etwa die Dialoge), zeigen weiter die breite Fassung.

### Tests

- **Domain:** `placeSection` (Abschnitt an eine Stelle setzen; Stellen ausserhalb, Abschnitte nicht auf der Seite), 2 neue Tests. Alle 648 bestehen.
- **Datenbank und API:**
  - In `page.test.ts` zwei neue Tests:
    - «hides a section from fans with its area and content, and shows it again (F-91)»;
    - «hides only sections on the page, each once».
  - In `memberships.test.ts` neu: Eine ausgeblendete Mitgliedschaft nimmt keine Mitglieder an (404). Gegenprobe: Mit `hidden: false` schlägt die Prüfung fehl.
  - Seite, Veröffentlichen, Kasse und Mitgliedschaften: 104 von 104 grün.
- **Web (Unit):**
  - `visibleSections` und `editorCalls` mit ausgeblendeten Abschnitten.
  - `studioNext` und `openTaskCount` für «Als Nächstes».
  - Alle 505 bestehen.
- **Browser (Playwright, 1440 und 390 px):** `mein-bereich.spec.ts`:
  - «moves, removes and adds sections»: Entfernen über «Bearbeiten», Hinzufügen über die Spalte, Fokus.
  - «hides a section from fans and shows it again (F-91)»: Auge, Hinweis, Fan-Ansicht, nach dem Neuladen, axe.
  - «moves a section with the arrow keys on its grip (F-91)».
  - Die bestehenden Tests für Farbe, FAQ, Aussehen und Shop sind auf die neuen Bedienelemente umgestellt, ebenso in `veroeffentlichen.spec.ts` («Als Nächstes» statt «Das steht noch an»), `geloescht.spec.ts` und `report/angebote.spec.ts` (genau «Bearbeiten» im Shop).
  - **Ergebnis:**
    - Lauf über `mein-bereich`, `veroeffentlichen`, `auslaufen`, `geloescht`, `studio`, `stufe-loeschen`, `sammlungen` und `beitraege` bei 1440 und 390 px: 64 von 68 grün.
    - Die 4 fehlgeschlagenen (FAQ und Checkliste, je bei beiden Breiten) suchten die Einträge der FAQ mit `li`, das jetzt auch die Einträge von «Bearbeiten» trifft, und den alten Text «Das steht noch an». Beide Tests sind angepasst; im zweiten Lauf 4 von 4 grün.
- **Alle Pakete** (Lint, Typen, Tests): 24 von 24 Aufgaben grün. API 1150, Datenbank 664, Domain 648, Web 505, Worker 312, E-Mail 123, UI 65, i18n 11. `pnpm format:check` grün.
- **axe:** Die neue Ansicht «a section hidden from fans, with the side column (F-91)» steht in der Liste der Seiten (`e2e/abnahme/seiten.ts`). `src/abnahme.test.ts` ist grün.

### Fotos

`docs/berichte/bilder/32-seite/`, gemacht mit `pnpm --filter @aera/web report:photos seite-32`:
- `seite-1440-bild-aera.jpg`: Bild 1 links, Aera rechts.
- `seite-1440-aera.jpg` und `seite-390-aera.jpg`.
- `seite-handy-1440-aera.jpg`: «Handy» gewählt.

Vergleich bei 1440 px:
- Aufbau, Spalten, Abschnitte mit Griff und Auge, «ausgeblendet», Aussehen, Desktop/Handy, Leiste am gewählten Abschnitt, «Deine Seite ist live.», Kennzahlen, «Als Nächstes» und «Zuletzt gespeichert» stimmen mit Bild 1 überein.
- Bild 1 ist mit 2000 px Breite aufgenommen. Bei 1440 px wirkt Aera deshalb grösser.

Bei 390 px steht die Spalte «Seite gestalten» ganz über der Seite und braucht etwa eine Bildschirmhöhe. Bild 1 zeigt nur die breite Fassung.

## Teil 2a: Kopf, «Beliebt», Monatlich/Jährlich, Kopfleiste und Fuss (Bild 2 und 3)

Teil 2 ist in zwei Schritte geteilt. 2a baut den Kopf der Seite, die Mitgliedschaft, die Titel der Abschnitte, die Kopfleiste für Besucher und den Fuss. 2b folgt mit «Start» mit Spalte rechts, Beitragskarten mit Bild und Produktbildern.

### Was gebaut ist

- **Zahlen im Kopf (Bild 2 und 3):**
  - Unter dem Satz stehen zwei Chips, «3 Mitglieder» und «1 Beitrag», als Liste «Auf einen Blick».
  - Im Bearbeitungsmodus stehen dieselben Zahlen als Zeile neben den Knöpfen (Bild 1).
  - **Mitglieder** sind die aktiven Mitglieder, wie das Studio sie zählt (`members.summary`).
  - **Beiträge** sind die live geschalteten, nicht ausgeblendeten Beiträge (M-8).
  - Eine Zahl erscheint nur, wenn ihr Abschnitt für Fans sichtbar ist und sie über null liegt.
- **Zahl der Mitglieder ausblenden (F-91 Punkt 1):**
  - Neue Spalte `pages.show_member_count` (Migration `20261217150000_mitgliederzahl`), Vorgabe an.
  - In den Einstellungen des Studios steht in der Karte «Design» der Schalter «Zahl der Mitglieder zeigen». Danach kommt die Meldung «Die Zahl der Mitglieder ist ausgeblendet.» oder «Die Zahl der Mitglieder steht wieder auf deiner Seite.».
  - Ist der Schalter aus, liefert der Server die Zahl nicht aus (`memberCount: null`). Der Bildschirm blendet sie nicht bloss aus.
- **«Beliebt» (F-91 Punkt 2):**
  - Das System bestimmt es: Die Stufe mit den meisten neuen Mitgliedern in den letzten `POPULAR_TIER_DAYS` Tagen bekommt das Schild.
  - Der Zeitraum ist Konfiguration (Vorgabe 30, höchstens 365, in `.env.example`).
  - Bedingungen: mindestens ein neues Mitglied und mindestens zwei sichtbare Stufen. Bei Gleichstand gewinnt die Stufe, die auf der Seite zuerst steht.
  - Gezählt wird über `entitlements` (Art `tier`, nicht entzogen, Beginn im Zeitraum), mit `creator_id` gefiltert (`Members.newByTier`).
  - Die Regel `popularTier` steht in `@aera/domain`.
- **Karten der Stufen (Bild 2):**
  - Karte mit Rand und Ecke, Name, «Beliebt» in Salbei, Preis «CHF 12 pro Monat», darunter «oder CHF 120 im Jahr», Vorteile mit Häkchen.
  - Der Knopf heisst «Beitreten». Auf der beliebten Stufe ist er in Pfirsich, sonst umrandet.
  - «Mitglied werden» im Kopf bleibt.
- **«Monatlich»/«Jährlich»:**
  - Die Wahl steht über den Stufen neben «Preise in», sobald eine Stufe einen Jahrespreis hat.
  - «Jährlich» zeigt die Jahrespreise («CHF 150 pro Jahr»). Stufen ohne Jahrespreis bleiben beim Monat.
  - «Beitreten» öffnet den Dialog mit dem gewählten Intervall. Bezahlt wird das Jahr (im Test: Stand-in mit `interval: year`, `amount: 15000`).
- **Titel der Abschnitte (Bild 3):**
  - «Mitgliedschaft.», «Beiträge.» und «Shop.» tragen eine zweite Zeile in Instrument Serif kursiv: «Wähle, wie nah du dabei bist.», «Neu aus dem Studio.» und «Einmal kaufen, behalten.».
  - Der Punkt am Titel kommt aus CSS und ändert den Namen für Screenreader nicht.
- **Fan-Ansicht (Bild 2):**
  - Papierfarbener Grund, Titelbild mit runden Ecken, helles Profilbild.
  - Name, Arten und Satz in Instrument Serif kursiv; Knöpfe rechts.
  - Reiter ohne Rahmen, Abschnitte ohne Trennlinien.
  - In der grünen Leiste rechts «Desktop»/«Handy». Unter 1240 px fehlt die Wahl, weil kein Platz bleibt.
  - Schmal (Container unter 640 px) folgt alles untereinander.
- **Kopfleiste für Besucher (Bild 3):**
  - Auf der öffentlichen Seite steht die Wortmarke mit Link zur Startseite.
  - Daneben das Suchfeld «Creator suchen». Es sucht im Entdecken-Feed (`/entdecken?suche=…`, F-02).
  - Rechts «Anmelden» (nur wenn nicht angemeldet) und «Kostenlos starten» (`/start`).
  - Schmal steht die Suche unter der Zeile.
- **Fuss:** «Betrieben mit aera» mit den vier Balken. Aus «Erstellt mit Aera» wurde überall «Betrieben mit Aera» (englisch «Powered by»), wie auf Bild 3.
- **Texte:** neu unter `page.figures`, `page.interval`, `page.sectionLines`, `page.visitor`, `page.popular`, `page.joinTier`, `offers.cardPerMonth`/`cardPerYear` und `studio.settings.memberCount*` (Deutsch und Englisch).

### Abweichungen vom Bild

- **Preise** stehen wie überall in Aera ohne Rappen, wenn diese null sind («CHF 5», nicht «CHF 5.00»).
- **Noch nicht in 2a** (kommt mit 2b):
  - die Spalte rechts mit «Über mich» und Trinkgeld;
  - «Neueste Beiträge» als Karten mit Bild oder Milchglas und Schild;
  - Produktbilder.
  Dass die Reiter eigene Ansichten werden, ist Teil 3.
- **Nicht gebaut, weil es die Funktion noch nicht gibt:**
  - der Chip «nächster Stream», «Aus dem Forum» und die verknüpften Kanäle in «Über mich» (Abschnitt 31 Teil 6 und 9);
  - die Links «Impressum» und «Datenschutz» im Fuss: Die Rechtstexte fehlen noch (F-17).
  Statt erfundener Inhalte fehlen diese Stellen.
- **«Melden»** heisst weiter «Seite melden»: Der Link meldet die ganze Seite, und so ist klar, was gemeldet wird.
- **Die Zahl der Mitglieder** zählt alle aktiven Mitglieder, auch die der kostenlosen Stufe. So zählt auch das Studio.
- **Der Satz in Instrument Serif** gilt in der Fan-Ansicht und auf der öffentlichen Seite. Im Bearbeitungsmodus bleibt er schlicht, wie auf Bild 1.

### Tests

- **Domain:** `popularTier` mit 5 Tests, darunter eine Eigenschaft mit fast-check (das Ergebnis ist eine gezeigte Stufe mit dem Höchstwert, sonst `null`). Alle 653 bestehen.
- **Konfiguration:** `POPULAR_TIER_DAYS` mit Vorgabe und Grenzen. Alle 81 bestehen.
- **API:**
  - In `page.test.ts` neu der Block «the head of the page: members, posts and «Beliebt» (F-91)» mit 3 Tests:
    - Zahlen im Editor und für Fans;
    - Schalter aus, der Server liefert `null`;
    - «Beliebt» nach den neuen Mitgliedern, nicht bei nur einer Stufe.
  - `offers.test.ts` kennt das neue Feld `popularTierId`.
  - Alle 1153 bestehen.
- **Web (Unit):** `headFigures`, `initialJoinForm` mit Intervall, Modell, SEO und Angebote mit den neuen Feldern. Alle 508 bestehen.
- **Alle Pakete** (Lint, Typen, Tests): 28 von 28 und 14 von 14 Aufgaben grün. Weitere Zahlen: Datenbank 664, Worker 312, Zahlungen 141 (2 übersprungen wie bisher), E-Mail 123. `pnpm format:check` grün.
- **Browser (Playwright, 1440 und 390 px):**
  - Neu `e2e/seitenkopf.spec.ts`:
    - «members, posts and «Beliebt» in the head; the creator hides the count (F-91)»: Chips, «Beliebt» auf der Stufe mit den meisten neuen Mitgliedern, Kopfleiste mit Suche bis `/entdecken?suche=Cello`, Schalter im Studio, danach nur noch «1 Beitrag» und `memberCount: null` vom Server, axe.
    - ««Jährlich» shows the yearly prices and joins for a year»: Monatlich/Jährlich, Preise je Stufe, Dialog öffnet auf dem Jahr, Bezahlung beim Stand-in mit Jahresintervall, axe.
  - Angepasst an «Beitreten», «pro Monat» und «Betrieben mit»:
    - `folgen`, `mitgliedschaften`, `herkunft`, `stufe-loeschen`, `auslaufen`, `tarif`, `sprache`, `veroeffentlichen` und `mein-bereich`;
    - `report/angebote` und `report/veroeffentlichen`;
    - die Hilfe `tierCard`: Der Titel steht jetzt im Kopf der Karte.
  - **Ergebnis:**
    - **Erster Lauf** über die 13 betroffenen Dateien: 74 von 100 grün. Die 26 fehlgeschlagenen hatten drei Ursachen:
      - Die Hilfe `tierCard` fand den Kopf statt der ganzen Karte.
      - Der Link «Aera» war doppelt (Kopfleiste und Fuss).
      - axe fand zu wenig Kontrast bei «Handy» in der grünen Leiste.
      Alle drei sind behoben.
    - **Zweiter Lauf** der fehlgeschlagenen: 20 von 26 grün. Die restlichen 6 waren dieser Kontrast und der Text «pro Monat»; beides ist angepasst.
    - **Danach:**
      - `mein-bereich` und `beitraege` ganz: 42 von 44. Die 2 fehlgeschlagenen suchten die Karte über das innerste `div`.
      - Nach der Anpassung dieser Test und `seitenkopf`: 6 von 6.
      - Die Fotos von `angebote`, `mitgliedschaften` und `veroeffentlichen`: 10 von 10. Deren Fotos bleiben auf dem Stand ihrer Abschnitte.
- **axe:** Die öffentliche Seite mit Kopf, «Beliebt» und Kopfleiste und die Stufen nach Jahr stehen neu in `e2e/abnahme/seiten.ts`. `src/abnahme.test.ts` ist grün.

### Fotos

Neu in `docs/berichte/bilder/32-seite/`:
- `fan-1440-bild-aera.jpg` (Bild 2 links, Aera rechts), `fan-1440-aera.jpg` und `fan-390-aera.jpg`.
- `oeffentlich-1440-bild-aera.jpg` (Bild 3 links, Aera rechts), `oeffentlich-1440-aera.jpg` und `oeffentlich-390-aera.jpg`, je die ganze Seite.

Vergleich bei 1440 px:
- **Stimmt mit den Bildern überein:**
  - grüne Leiste mit «Ansehen als» und Desktop/Handy;
  - Kopf mit Titelbild, hellem Profilbild, Satz in Kursiv und Chips;
  - Knöpfe rechts, Reiter;
  - «Mitgliedschaft.» mit zweiter Zeile, Monatlich/Jährlich und «Preise in»;
  - drei Karten mit «Beliebt» und Pfirsich-Knopf;
  - Kopfleiste mit Suche, «Anmelden» und «Kostenlos starten»;
  - Fuss «Betrieben mit aera».
- **Fehlt noch:** die Spalte rechts und die Beitragskarten mit Bild (2b).

Die Seite auf den Fotos ist mit dem Produkt gemacht, deshalb sind die Zahlen klein: 4 Mitglieder, 1 Beitrag. In der Fan-Ansicht des Creators sind die «Beitreten»-Knöpfe gedämpft, weil das Team nicht auf der eigenen Seite beitritt.

## Weiter

Teil 2b: «Start» mit Spalte rechts (Über mich, Trinkgeld), «Neueste Beiträge» als Karten mit Bild oder allgemeinem Milchglas und Schild, Produktkarten mit Bild.
