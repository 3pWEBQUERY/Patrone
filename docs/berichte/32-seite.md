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

## Teil 2b: Reiter als eigene Ansichten, «Start» mit Karten und Spalte rechts (Bild 2 und 3)

Teil 3 aus dem Plan (eigene Ansicht je Reiter, F-91 Punkt 3) ist hier eingeschlossen: «Start» braucht die Reiter, sonst gäbe es keinen Ort, an dem die Beiträge ganz stehen. Die Produktbilder sind als Teil 2c abgetrennt.

### Was gebaut ist

- **Reiter als Ansichten (F-91 Punkt 3):**
  - Die Seite hat die Ansichten «Start», «Mitgliedschaft», «Beiträge» und «Shop», je nachdem, was sie zeigt. Ab zwei Ansichten stehen die Reiter unter dem Kopf; der offene ist schwarz unterstrichen (`aria-current="page"`).
  - Jede Ansicht hat ihre Adresse auf dem Host der Seite: `/`, `/mitgliedschaft`, `/beitraege`, `/shop` (Pfade in `TAB_PATHS`, `packages/domain`). Neue Route `seite/[adresse]/[reiter]`. Ein Reiter, den die Seite nicht zeigt, oder ein unbekannter Pfad gibt 404.
  - Je Ansicht eigener Titel («Beiträge · Name») und eigene kanonische Adresse; die Sitemap nennt alle Ansichten der Seite.
  - Gewechselt wird ohne Neuladen (`history.pushState`): Dialoge, Bezahlung, Beitritt und Folgen bleiben, wie M-10 und F-16 verlangen. «Zurück» im Browser führt zur vorigen Ansicht.
  - Links auf einen Beitrag oder ein Produkt öffnen dessen Ansicht und springen hin (`/beitraege#beitrag-…`, `/shop#produkt-…`). «Mitglied werden» auf dem Milchglas führt zu den Stufen.
  - Alte Links (`/#beitrag-…` aus E-Mails und der Bibliothek) leitet die Seite zur richtigen Ansicht weiter. E-Mails, Bibliothek und die Linkseite verlinken jetzt direkt `/beitraege#beitrag-…` und `/shop`.
  - In «Als Fan ansehen» gibt es dieselben Reiter, ohne eigene Adresse: «Mein Bereich» behält seine.
- **«Start»:**
  - Mitgliedschaft wie bisher, darunter «Beiträge» als Karten: die drei neuesten (`START_ITEMS`), mit dem ersten Bild des offenen Beitrags, beim gesperrten mit dem verschwommenen Bild, das der Server für das Milchglas schon ausliefert (M-3 bis M-6), sonst mit einer leeren Fläche. Auf dem Bild ein Schild: «Für CHF 9 freischalten», «Ab … freischalten», «Mitglied werden» oder «Gesperrt». Darunter Zugang, Titel, Art und Datum. Die ganze Karte führt zum Beitrag in «Beiträge».
  - Die Karten zählen als Aufruf des Beitrags wie in «Beiträge» (F-72).
  - Nach Beitritt, Kauf oder Folgen fragen die Karten den Server neu und öffnen sich ohne Neuladen, wie die Beiträge.
  - «Shop» in Kurzform: Name, Preis und «Kaufen» (gleicher Kaufdialog); der Name führt zum Produkt in «Shop».
  - **Spalte rechts (Bild 2):** «Über mich» und «Trinkgeld» als eigene Karten neben den Angeboten, sobald die Seite mindestens 1000 px breit ist. Schmaler folgen sie unten (Bild 3). Die Seite ist dafür breiter geworden: bis 1140 px (bei 2000 px Fensterbreite, Bild 2), 906 px bei 1333 px (Bild 3).
  - Stufen, Beitragskarten und Produkte stehen ab 800 px in drei Spalten.
- **Regel 4:** Die Karten zeigen nichts, was das Milchglas in «Beiträge» nicht auch zeigt. Der Test prüft, dass der gesperrte Text nicht im HTML von «Start» steht.

### Abweichungen vom Bild

- **Art des Beitrags:** «Text», «Bilder», «Audio» wie überall in Aera, nicht «Artikel» und «Galerie».
- **Produkte ohne Bild:** Die Karte zeigt ein Symbol, bis Produkte Bilder haben. Erledigt mit Teil 2c.
- **«Forum», «Nächster Stream», verknüpfte Kanäle** fehlen weiter (Abschnitt 31 Teil 6 und 9).
- **Trinkgeld rechts** behält «Preise in», weil Trinkgeld in jeder Währung der Plattform geht, auch wenn die Seite selbst nur CHF anbietet.
- **«Neueste Beiträge»** heisst wie im Reiter «Beiträge.» mit der zweiten Zeile «Neu aus dem Studio.» (Bild 3); Bild 2 nennt es «Neueste Beiträge».
- **Beim Wechsel zurück nach «Beiträge»** beginnt die Liste wieder oben; geladene Seiten und Filter gehen verloren.

### Tests

- **Domain:** In `page.test.ts` neu der Block «the views of the tabs (F-91 point 3)» mit 3 Tests (Pfade, `tabOfPath`, `postPath`). Alle 656 bestehen.
- **Web (Unit):**
  - `model.test.ts`: 5 neue Tests für Ansichten, Pfade, Spalte rechts, Ansicht eines Abschnitts und alte Anker.
  - `posts.test.ts`: 3 neue Tests für die Karten auf «Start» (Bild offen, verschwommen, keins; Schild aus dem Angebot).
  - `seo.test.ts` und `library/model.test.ts` mit den neuen Links.
  - Alle 516 bestehen.
- **Worker:** Die E-Mail zu einem neuen Beitrag verlinkt `/beitraege#beitrag-…`. Alle 312 bestehen.
- **Alle Pakete** (Lint, Typen, Tests): 42 von 42 Aufgaben grün. Weitere Zahlen: API 1153, Datenbank 664, Zahlungen 141 (2 übersprungen wie bisher), E-Mail 123. `pnpm format:check` grün.
- **Browser (Playwright, 1440 und 390 px):**
  - Neu `e2e/reiter.spec.ts`, «the tabs are views with their own address»:
    - Reiter mit «Start» offen, Karte mit «Mitglied werden», gesperrter Text nicht im HTML, axe;
    - Karte führt nach `/beitraege#beitrag-…` ohne Neuladen, Beitrag im Bild, axe;
    - «Zurück» nach «Start»; «Mitglied werden» auf dem Milchglas nach `/mitgliedschaft`;
    - Titel je Ansicht, axe auf «Beiträge» und «Mitgliedschaft»;
    - alter Link `/#beitrag-…` landet auf `/beitraege#beitrag-…`;
    - `/shop` ohne Shop und ein unbekannter Pfad geben 404; die Sitemap nennt die Ansichten.
  - `mitgliedschaften.spec.ts`, «a fan joins with a card; the member post opens without a reload» (Kriterium aus M-10): Beitritt auf «Start». Die Karte öffnet sich innerhalb von 5 Sekunden ohne Neuladen, danach steht der Beitrag in «Beiträge» offen, im selben Dokument.
  - Angepasst, weil Beiträge und Produkte jetzt in ihren Ansichten stehen: 23 Specs und Hilfen, darunter `kauf`, `erstattungen`, `folgen`, `kommentare`, `moderation`, `bibliothek`, `beitraege`, `milchglas`, `sammlungen`, `mein-bereich` und die Foto-Specs `kauf`, `beitraege`, `milchglas`, `angebote`, `sammlungen`. Neue Hilfen `postTeaserCard`, `expectTeaserOpen` und `openTab`.
  - **Ergebnis:**
    - **Erster ganzer Lauf:** 305 von 316. Zehn Tests lasen Beiträge noch auf `/`. Einer war ein echter Befund von axe: Nach einer leeren Suche in «Beiträge» war die Ansicht so kurz, dass der Link «Trinkgeld geben» halb unter den festen Leisten lag (bei 390 px). Behoben im Produkt: Jede Ansicht ist mindestens so hoch wie das Fenster, und ein neuer Reiter beginnt direkt unter den Reitern.
    - **Zweiter ganzer Lauf:** 316 von 316 grün (21,9 Minuten).
    - **Foto-Specs:** `seite-32` 2 von 2. Die übrigen angepassten Foto-Specs liefen zur Probe (16 von 18; `kauf` brauchte für das Trinkgeld den Reiter «Start», danach 2 von 2). Deren Fotos bleiben auf dem Stand ihrer Abschnitte.
- **axe:** Die Route `seite/[adresse]/[reiter]` und «Start» mit den Karten stehen neu in `e2e/abnahme/seiten.ts`; `src/abnahme.test.ts` ist grün.

### Fotos

Erneuert in `docs/berichte/bilder/32-seite/` (alle mit drei Beiträgen, drei Produkten und «Über mich»):
- `fan-1440-*`, `fan-390-aera.jpg`, `oeffentlich-1440-*`, `oeffentlich-390-aera.jpg`.
- Neu `fan-2000-bild-aera.jpg` (Bild 2 links, Aera rechts, bei 2000 px) und `fan-2000-aera.jpg`: die Spalte rechts mit «Über mich» und «Trinkgeld».
- `seite-*` neu aufgenommen, ohne Änderung an «Seite».

Vergleich:
- **Stimmt überein:** Reiter mit unterstrichenem «Start»; Stufen in drei Spalten; Beitragskarten mit Bild, verschwommenem Bild und dunklem Schild mit Schloss; Zugang als kleines Feld, Titel, Art und Datum; Produkte als Zeile mit Fläche links, Preis und kleinem «Kaufen»; rechts «Über mich» und «Trinkgeld» als Karten mit umrandeten Beträgen (Bild 2).
- **Fehlt:** Produktbilder (2c), Forum und Stream (Abschnitt 31).

## Teil 2c: Bilder für Produkte (Bild 3)

### Was gebaut ist

- **Datenbank:** neue Art `product_image` für hochgeladene Bilder und neue Spalte `products.image_id` (Migration `20261217180000_produktbilder`). Ein Trigger lässt nur ein Produktbild desselben Creators zu; ein eindeutiger Index hält jedes Bild in einem einzigen Produkt.
- **Prüfung beim Hochladen:** wie bei allen Bildern JPG, PNG oder WebP bis zur Bildgrenze, Virenprüfung, Ortsdaten entfernt. Der Worker macht zwei Breiten, 480 und 960 px (`packages/media`).
- **Zugriff (Regel 1):**
  - Das Bild ist nicht öffentlich wie Profilbild oder Logo. Die eine Zugriffsprüfung öffnet es so, wie sie die Karte des Produkts öffnet: für alle, sobald die Seite live ist; für das Team auch vorher und in der Vorschau.
  - Ein von der Moderation gesperrtes Produkt nimmt sein Bild mit: Niemand sieht es, auch das Team nicht.
  - Im Papierkorb sehen es nur die Käufer (F-59). Die Moderation sieht es, wenn sie das Produkt prüft.
  - Ausgeliefert wird es über einen signierten Link ohne Cache, damit eine Sperre sofort greift.
- **API:**
  - Das Produkt nimmt `imageId` an. Angenommen wird nur ein eigenes Produktbild, geprüft oder in Prüfung, das an keinem anderen Produkt hängt, auch keinem im Papierkorb. Sonst kommt `image_unavailable`.
  - Ein ersetztes oder entferntes Bild kommt in den Papierkorb, wie eine entfernte Datei. Beim Löschen des Produkts geht das Bild mit, «Rückgängig» holt es zurück.
  - «Mein Bereich» bekommt das Bild mit seinem Stand der Prüfung. Fans bekommen nur ein geprüftes Bild.
- **Produktdialog:**
  - Neues Feld «Bild» vor «Datei»: «Bild wählen», danach Vorschau, «Bild ersetzen» und «Bild entfernen».
  - Bis der Worker fertig ist, steht «Wird geprüft …» auf der Vorschau.
  - Falsches Format, zu gross oder abgelehnt: dieselben Meldungen wie bei Profil- und Titelbild. Ein abgelehntes Bild kommt wieder vom Produkt.
- **Karten:**
  - Im Shop steht das Bild oben über die ganze Breite der Karte, auch in «Mein Bereich».
  - Auf «Start» füllt es die Fläche links neben Name und Preis, wie auf Bild 3. Ohne Bild bleibt das Symbol.
- **Moderation:** Die Prüfansicht eines Produkts zeigt sein Bild vor den Dateien.

### Abweichungen vom Bild

- Keine neuen. Forum, Stream und verknüpfte Kanäle fehlen weiter (Abschnitt 31).
- Die Bibliothek der Käufer zeigt das Bild noch nicht. Bild 3 zeigt sie nicht, darum ist das kein Teil von 2c.

### Tests

- **Medien:** Ein Test für die beiden Breiten. Das Produktbild ist nicht öffentlich und nimmt die Bildtypen an. Alle 11 bestehen.
- **Zugriff:**
  - `resolvers.test.ts`, neuer Block «the picture of a product» mit 5 Tests: Entwurf nur fürs Team, live für alle; Bild öffnet nicht das Produkt; Papierkorb nur für Käufer; vom Produkt genommen wieder nur fürs Team; Trigger und Index (falsche Art, zweites Produkt, fremder Creator).
  - `locks.test.ts`: Das gesperrte Produkt sperrt sein Bild für alle, auch fürs Team. Die Moderation öffnet es mit dem Produkt.
  - Alle 101 bestehen.
- **API** (`offers.test.ts`), 3 neue Tests:
  - Bild in Prüfung, dann geprüft, für Fans sichtbar; das Team bekommt einen signierten Link mit `private, no-store`; ohne Bild gespeichert kommt es in den Papierkorb.
  - Ersetzen, Löschen und «Rückgängig» mit dem Bild.
  - Abgelehnt werden ein Beitragsbild, ein fremdes, ein schon vergebenes und ein abgelehntes Bild sowie eine unbekannte ID.
  - In der Datei liegt die Grenze für Anfragen pro Minute höher, wie in anderen Testdateien, weil alle Testanfragen von einer Adresse kommen.
  - Alle 1156 bestehen.
- **Web (Unit):** `offers.test.ts` liest das Bild ins Formular und sendet ein abgelehntes nicht mit. Alle 517 bestehen.
- **Alle Pakete** (Lint, Typen, Tests): 42 von 42 Aufgaben grün, nach einer Korrektur am Typ in einem API-Test. Datenbank 664, Domain 656, Worker 312, Zahlungen 141 (2 übersprungen wie bisher). `pnpm format:check` grün.
- **Browser (Playwright, 1440 und 390 px):**
  - Neu `e2e/produktbild.spec.ts`, «a product shows its picture on its cards»:
    - eine Textdatei wird abgelehnt;
    - das Bild wird hochgeladen und geprüft;
    - axe im Dialog;
    - nach dem Speichern lädt das Bild auf der Karte in «Mein Bereich»;
    - Besucher sehen es auf «Start» und im Shop, geladen über die Zugriffsprüfung, mit axe;
    - «Bild entfernen» setzt den Fokus auf «Bild wählen»;
    - danach haben Fans kein Bild mehr, und die alte Adresse des Bildes gibt 404.
  - 2 von 2 bestanden.
  - **Ganzer Lauf:** 318 von 318 bestanden (159 Tests je Breite, 22.6 Minuten).
- **axe:** keine neue Route, nur ein neues Feld im Dialog, geprüft im neuen Test.

### Fotos

Erneuert in `docs/berichte/bilder/32-seite/`. Die drei Produkte der Beispielseite haben jetzt Bilder (aus `public/beispiele/`).
- `oeffentlich-1440-*` und `oeffentlich-390-aera.jpg`: «Start» mit den Produktbildern links in der Zeile, wie auf Bild 3.
- Neu `shop-1440-aera.jpg` und `shop-390-aera.jpg`: der Reiter «Shop» mit dem Bild oben auf jeder Karte.
- `fan-*` und `seite-*` neu aufgenommen.

Der Produktdialog wurde bei 390 und 1440 px angesehen: Vorschau im Format der Karten, Hinweis, «Bild ersetzen» und «Bild entfernen» in einer Zeile.

## Weiter

Abschnitt 32 ist mit Teil 2c fertig. Weiter mit Abschnitt 31 Teil 4.
