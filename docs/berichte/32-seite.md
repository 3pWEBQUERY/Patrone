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

## Weiter

Teil 2: Kopfbereich und «Start» der Fan-Ansicht nach Bild 2 und 3.
