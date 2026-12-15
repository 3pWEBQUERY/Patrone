# Baubericht Abschnitt 13a: Neue Startseite

**Datum:** 14.12.2026
**Stand:** gebaut, lokal geprüft und seit dem 14.12.2026 auf der Vorschau bei Railway. Die Startseite `/` ist eine Scroll-Seite mit eigenen Szenen und folgt nicht mehr der Vorlage «Aera Startseite». **F-83** ist beantwortet: Bilder und Filme sind freigegeben, der KI-Hinweis steht nicht auf der Seite, und die gebaute Seite ist die Vorgabe für `/` (siehe «Nachtrag: Antworten zu F-83»). Die CI ist grün, auch in Firefox und WebKit (siehe «CI»). Der Standardzweig steht seit dem 14.12.2026 auf diesem Stand (F-84).

## Auftrag

Alexander am 14.12.2026 im Chat: eine neue Startseite, als moderne Scroll-Seite, angelehnt an die Seite von Patreon, aber keine Kopie; sehr professionell; das Logo bleibt. Bilder und Filme über den Higgsfield-Konnektor mit Nano Banana 3 und Happy Wan, die Credits sind freigegeben. Aufbau und Inhalt hat er mir überlassen («mach einfach was perfektes, wie du sie dir vorstellst»).

Das ist ein Entscheid von Alexander und geht der Vorlage vor. Er steht als **F-83** in `docs/OFFENE-FRAGEN.md`, zusammen mit dem, was ich dabei selbst festgelegt habe.

## Kurz

- **Die Idee:** Die vier Balken der Wortmarke sind vier Fenster. Beim Scrollen richten sie sich auf und werden zu einer Wand aus vier Filmen, einem je Beispielprofil. Dieselbe Schräge von 11° wischt weiter unten das Milchglas von einem Beitrag. Die asymmetrische Ecke der Karten gibt es jetzt auch im Grossen: Jeder Abschnitt ist ein farbiges Blatt, das sich mit dieser Ecke über das vorige schiebt.
- **Von Patreon übernommen ist die Art der Seite**, nicht ihr Aussehen: grosse Flächen in wechselnden Farben, sehr grosse Schrift, Bilder von Creatorn bei der Arbeit, Szenen, die dem Scrollen folgen, und ein grosses Logo am Schluss. Farben, Schriften, Ecken, Wortmarke und Wortlaut sind die von Aera.
- **Inhalt:** nur, was es in Stufe 1 gibt. Keine erfundenen Zahlen, keine Stimmen von Kundinnen, kein «Live» und keine Kurse; die Seite sagt, dass beides später kommt.
- **Der Feed und der Gebührenrechner** sind unverändert und stehen jetzt als Blätter in der Seite.

## Aufbau der Seite

| Nr. | Abschnitt | Inhalt | Woher die Aussagen stammen |
| --- | --- | --- | --- |
| 1 | Hero | «Verdiene mit deiner Arbeit. *Unter deinem Namen.*», «Studio eröffnen» (führt ins Onboarding), «Creator entdecken»; rechts die vier Balken mit den Filmen, die sich zur Filmwand öffnen. Jeder Balken öffnet sein Beispielprofil. | Angebote aus Abschnitt 7, 8, 19, 20, 24 |
| 2 | Leitsatz | Ein Absatz, der sich beim Scrollen Wort für Wort einfärbt: eigener Name, eigene Farbe, eigene Preise; bei jeder Zahlung sichtbar, was ankommt. | Abschnitt 6 und 23 |
| 3 | «Fünf Wege, bezahlt zu werden.» | Fünf Karten, die sich stapeln: Mitgliedschaft, einzelner Beitrag, Trinkgeld, bezahlte Nachricht, digitales Produkt. Jede mit einem Beispielangebot eines Beispielprofils. | Abschnitte 7, 8, 19, 20, 24, 25 |
| 4 | «Zeig, dass es mehr gibt.» | Ein Beispielbeitrag hinter Milchglas; beim Scrollen wird das Glas abgewischt. Links «Ohne Zugang» und «Mit Zugang». | Abschnitt 9 (M-9, M-10) |
| 5 | «Zu Gast in ihren Studios.» | Die Seite für Fans: Kaufen ohne Konto, Karte, TWINT oder Lastschrift, Pausieren und Kündigen. | Abschnitte 19 und 20 |
| 6 | «Creator entdecken» | Der Feed aus Abschnitt 13, unverändert. | – |
| 7 | «Was bei dir ankommt.» | Der Gebührenrechner aus Abschnitt 13, unverändert (Sätze aus der Konfiguration, F-28). | – |
| 8 | «Dein Studio rechnet offen ab.» | Sechs Zeilen: Einnahmen, Auszahlung, Zahlungsrettung, Postfach, Stream-Alerts, Export. | Abschnitte 18, 21, 23, 24, 25 |
| 9 | «Dein Studio steht in fünf Schritten.» | Die fünf Schritte des Onboardings mit ihren Namen aus dem Onboarding, «Studio eröffnen». | Abschnitt 5 |
| 10 | Fuss | Wie bisher, dazu die Wortmarke in der Breite der Seite. | – |

**Kopfleiste, Menü, Profil-Dialog, Merkliste und «Ressourcen»** sind geblieben. Über dem Hero ist die Kopfleiste durchsichtig.

**Was weggefallen ist:** der Hero-Film mit den vier Geschichten, das Laufband, das Porträtband «Community», das Bild bei «Für Creator», «Sechs Wege», der Hörclub mit Audio und Abstimmung, der Mitgliedschafts-Pass und der Schlussabschnitt. Aus «Sechs Wegen» sind fünf geworden: «Live mit Ticket» gibt es in Stufe 1 nicht (im Bericht 13 stand das als offen).

## Bewegung und Ruhe

- Drei Szenen folgen der Scroll-Position: der Hero (Balken zur Filmwand), der Leitsatz (Einfärben) und das Milchglas (Wischen). Ein Skript schreibt je Szene eine Zahl von 0 bis 1 in eine CSS-Variable; alles Weitere rechnet das Stylesheet. Die Rechnung steht in `scroll.ts` und ist ohne Browser getestet.
- **Reduzierte Bewegung, kein Skript, niedriger Bildschirm:** Jede Szene ist dann ein gewöhnliches, vollständiges Layout. Die Balken bleiben Balken, der Leitsatz ist ganz eingefärbt, die Karten stehen als Liste untereinander, das Milchglas zeigt beide Zustände nebeneinander.
- **Bevor die Skripte der App laufen:** Die Szenen sind schon ausgelegt und stehen im selben Ruhezustand. Die Seite ist damit von Anfang an so hoch wie später (siehe «Nachtrag: Die Seite wuchs nach dem Laden»).
- **Filme:** fünf stumme Schleifen von je 5 Sekunden. Sie laden erst, wenn die Seite geladen ist, und laufen nur, solange ihre Szene zu sehen, der Tab vorn und kein Dialog offen ist. Mit reduzierter Bewegung oder Datensparmodus lädt kein Film; es bleibt das Standbild. Ein Knopf «Filme anhalten» / «Filme abspielen» steht im Hero und beim Milchglas (WCAG 2.2.2). Schmale Bildschirme bekommen kleinere Dateien (107 bis 206 KB statt 342 bis 690 KB).
- Das Milchglas der Szene ist wie im Produkt eine eigene, kleine Datei und kein Weichzeichner über dem Original.

## Bilder und Filme (Higgsfield)

| Was | Modell | Dateien in `apps/web/public/beispiele/` |
| --- | --- | --- |
| 4 Hochformat-Bilder der Beispielprofile | Nano Banana 3, 2K | `*-hoch.jpg`, daraus die Ausschnitte `mira-vale.jpg`, `yuna-park.jpg`, `atelier-kobalt.jpg`, `zimmerlautstaerke.jpg` für den Profil-Dialog |
| 5 Bilder zu den fünf Wegen | Nano Banana 3, 2K | `weg-*.jpg` |
| 1 Bild für die Fans, 1 Bild für den Beispielbeitrag | Nano Banana 3, 2K | `fan-tram.jpg`, `kontaktbogen.jpg`, daraus `kontaktbogen-milchglas.jpg` (64 × 48 px) |
| 1 Korrektur | Nano Banana 3 | `weg-trinkgeld.jpg`: Auf dem ersten Bild stand auf einem Verstärker ein Schriftzug, der einer echten Marke glich. Das korrigierte Bild hat keinen. |
| 5 Filme, je 5 s, 720p, Anfangs- und Endbild gleich (darum ohne Sprung in der Schleife) | Happy Wan | `*.mp4` und `*-klein.mp4` der vier Profile und des Kontaktbogens |

- **Credits:** 59 (Stand vorher 414,84, nachher 355,84): 12 Bilder zu 0,75 und 5 Filme zu 10.
- **Nachbearbeitung** mit ffmpeg: Zuschnitt, H.264 ohne Tonspur, je eine kleine Fassung.
- **Geprüft von Hand:** Ich habe jedes Bild und jeden Film angesehen, auf Marken, lesbare Schrift und entstellte Hände oder Gesichter. Übrig geblieben ist nur der Fall oben.
- **Kennzeichnung:** Jedes Beispiel trägt «Beispiel» (F-01). Im Fuss steht wie bisher: «Mit «Beispiel» markierte Profile sind erfunden. Sie zeigen, was auf Aera möglich ist.» Den Zusatz «Ihre Bilder und Filme sind mit KI erzeugt.» hat Alexander am 14.12.2026 gestrichen (F-83); er gehört in die Rechtstexte (F-17).
- **Entfernt:** Die vier Fotos der Profile sind durch die neuen Ausschnitte gleichen Namens ersetzt. `zimmerlautstaerke-studio.jpg` und `nachtschicht.m4a` sind gelöscht, weil nichts sie mehr zeigt. In `vorlagen/` und im Git-Verlauf sind alle noch da.
- **Netz:** Die Ergebnisse von Higgsfield liegen auf `d8j0ntlcm91z4.cloudfront.net`. Diesen Host hat Alexander für die Bauumgebung «patrone» freigegeben. Die fertige Seite lädt nichts von dort; alle Dateien liegen im Projekt.

## Was gebaut ist

- `apps/web/src/app/page.tsx`: die neue Abfolge der Abschnitte.
- `apps/web/src/components/home/`:
  - neu `Hero.tsx`, `Glass.tsx`, `films.tsx`, `scroll.ts` (mit `scroll.test.ts`) und `Landing.module.css`;
  - neu geschrieben `Sections.tsx` (Leitsatz, Wege, Fans, Studio, Start), `examples.ts` (die redaktionellen Beispiele in Deutsch und Englisch) und `motion.ts`;
  - angepasst `Shell.tsx` (Kopfleiste über dem Hero, Fuss), `HomeDialogs.tsx`, `Calculator.tsx`; `Home.module.css` von 2108 auf rund 1020 Zeilen gekürzt;
  - gelöscht `Film.tsx`.
- `packages/i18n/messages/de-CH.json` und `en.json`: der Namensraum `home` neu, in beiden Sprachen mit denselben Schlüsseln.
- Tests und Fotos: `apps/web/e2e/startseite.spec.ts`, `apps/web/e2e/report/startseite.spec.ts`, vier neue Zustände in `apps/web/e2e/abnahme/seiten.ts`.
- `apps/web/e2e/report/entdecken.spec.ts` vergleicht nur noch Rechner und Feed mit der Vorlage. Die Fotos «startseite-oben», «-community», «-fuer-creator» und «-mitgliedschaft» im Ordner `13-entdecken` zeigen die Seite vor diesem Abschnitt.

## Tests

Alles lokal am 14.12.2026. Diese Umgebung hat kein Docker: Postgres und Redis liefen als lokale Dienste, Mailpit als einzelnes Programm; Speicher (S3) und Virenprüfung fehlten.

| Prüfung | Ergebnis |
| --- | --- |
| Unit-Tests `@aera/web` (Vitest) | 410 von 410 bestanden (34 Dateien), darunter neu `scroll.test.ts` mit 12 Tests |
| Unit-Tests `@aera/i18n` (gleiche Schlüssel in beiden Sprachen) | 11 von 11 bestanden |
| TypeScript, ESLint, Prettier für `apps/web` und die Kataloge | ohne Befund |
| Produktions-Build (`next build`) | erfolgreich |
| Browser-Tests `startseite.spec.ts`, Chromium bei 1440 und 390 px | 16 von 16 bestanden (mit den zwei Tests aus dem Nachtrag; davor 12 von 12) |
| Browser-Tests `entdecken.spec.ts`, Chromium bei 1440 und 390 px | 8 von 8 bestanden |
| Browser-Tests `abnahme/barrierefreiheit.spec.ts`, Chromium bei 1440 und 390 px | 16 von 16 bestanden |
| Übrige Browser-Tests | **lokal nicht gelaufen** (brauchen Speicher und Virenprüfung); sie laufen in der CI |
| Firefox und WebKit | **lokal nicht gelaufen**; nur in der CI |

**Was `startseite.spec.ts` prüft**, je bei 1440 und 390 px:

1. Titel, Hauptüberschrift, die beiden Knöpfe im Hero, die fünf Wege, die fünf Schritte mit den Namen des Onboardings; kein seitliches Scrollen; axe.
2. Ein Balken öffnet sein Beispielprofil per Tastatur; es trägt «Beispiel» und hat weder «Profil merken» noch «Seite öffnen»; nach Escape liegt der Fokus wieder auf dem Balken (in Chromium auch nach einem Klick); axe bei offenem Dialog.
3. Scrollen öffnet die Filmwand (alle vier Beschriftungen sichtbar) und wischt das Milchglas ab («Ohne Zugang», dann «Mit Zugang»); kein seitliches Scrollen; axe.
4. Die Filme laden nach der Seite und halten auf «Filme anhalten» alle an.
5. Mit reduzierter Bewegung lädt kein Film, der Hero öffnet sich nicht, das Milchglas zeigt beide Zustände; axe. Auf «Filme abspielen» laden die Filme des Heros.
6. Englisch aus der Browsersprache; axe.
7. Neu im Nachtrag: Die Szenen sind ausgelegt, bevor ein Skript der App läuft; der Knopf für die Filme hält seinen Platz frei.
8. Neu im Nachtrag: Ein Link auf einen Abschnitt («Mitgliedschaft», «Preise») von einer anderen Seite aus landet auf diesem Abschnitt.

**Was die Tests gefunden haben** (alles behoben):

1. **axe, Name der Balken:** Die sichtbare Beschriftung («Mira Vale», «Musik, Zürich», «Beispiel») stand ohne Leerzeichen hintereinander im Markup und war so nicht im zugänglichen Namen enthalten (WCAG 2.5.3). Jetzt mit Leerzeichen.
2. **axe, Kontrast der grossen Wortmarke im Fuss:** Sie ist Schmuck, Ton in Ton, und Text eines Logos ist von der Kontrastregel ausgenommen. axe kann das nicht wissen. Das Wort zeichnet jetzt das Stylesheet; so wird es weder vorgelesen noch von der Seitensuche gefunden. Die lesbare Wortmarke steht oben im Fuss.
3. **Fokus nach dem Schliessen des Beispielprofils:** Ein Klick auf einen Balken gab den Fokus dem Film darin statt dem Knopf, also kam er nach dem Schliessen nicht zurück. Der Film nimmt jetzt keinen Fokus mehr.
4. **Mein eigener Test** in `scroll.test.ts` verglich einen Bruch auf Gleichheit, den eine Kommazahl nicht genau hält. Er rechnet jetzt mit Vierteln.

**Von Hand im Browser** (Chromium): 1440 × 900, 1280 × 600, 390 × 844 und 360 × 740, je mit und ohne reduzierte Bewegung. Dabei behoben: die Haltephase der Filmwand (das nächste Blatt deckte die Beschriftungen zu früh zu), ein heller Rand am Milchglas, der Kartenstapel (er verlässt den Bildschirm jetzt als Ganzes) und die Beschriftung des Milchglases im Ruhezustand auf schmalen Bildschirmen.

## Fotos

In `docs/berichte/bilder/13a-startseite/`, je bei 390 und 1440 px (`…-390-aera.jpg`, `…-1440-aera.jpg`). Es gibt keine Vorlage mehr daneben.

| Datei | Zeigt |
| --- | --- |
| `oben` | Hero mit den vier Balken |
| `filmwand` | Hero, ganz geöffnet |
| `wege` | «Fünf Wege»: bei 1440 px der fertige Stapel, bei 390 px die Liste |
| `milchglas-vorher`, `milchglas-nachher` | Beitrag hinter Milchglas und freigeschaltet |
| `fans`, `studio`, `start`, `fuss` | die weiteren Abschnitte |
| `ruhe-oben`, `ruhe-milchglas` | mit reduzierter Bewegung |

Neu aufnehmen: `pnpm --filter @aera/web report:photos startseite`.

## Lighthouse (Handy-Profil)

Lighthouse 12.8.2 gegen den Produktions-Build (`next start`) und die lokale API, wie in Bericht 13. Zum Vergleich die alte Startseite aus Bericht 13.

| Seite | Lauf | Leistung | Barrierefreiheit | Best Practices | SEO | LCP | FCP | TBT | CLS |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `/` neu | simuliert, 3 Läufe | 89 / 88 / 84 | 100 | 96 | 100 | 3,6 / 3,6 / 4,2 s | 1,4–2,0 s | 60–70 ms | 0,001 |
| `/` neu | devtools | 94 | 100 | 96 | 100 | 1,7 s | 1,7 s | 250 ms | 0,001 |
| `/` alt (Bericht 13) | simuliert, 3 Läufe | 93 / 94 / 94 | 100 | 96 | 100 | 3,0 / 2,9 / 2,8 s | 1,8 s | 60–70 ms | 0,003 |
| `/` alt (Bericht 13) | devtools | 92 | 100 | 96 | 100 | 3,0 s | 1,8 s | 150 ms | 0,014 |

- **Das grösste Element** ist jetzt ein Bild: der höchste Balken. Es wird vorab geladen und hat als einziges hohe Priorität.
- **Mit echter Drosselung** im Browser ist die neue Seite schneller (LCP 1,7 statt 3,0 s). **Gerechnet** ist sie langsamer (3,6 bis 4,2 statt 2,8 bis 3,0 s) und die Leistung liegt bei 84 bis 89 statt 93 bis 94: Lighthouses Rechnung teilt die Bandbreite auf alles auf, was vor dem Bild angefragt wird (Skripte, Schriften, die drei anderen Standbilder). Die Filme zählen nicht dazu; sie laden erst nach der Seite.
- **Ziel der PRD:** 2,5 s gelten für die Creator-Seite (PRD Abschnitt 12), nicht für die Startseite. Der gerechnete Wert liegt darüber und steht darum unter «Was offen bleibt».
- **Best Practices 96:** weiterhin das fehlende Favicon (F-68).
- **Gewicht** auf dem Handy-Profil: rund 1,5 MB, davon 0,7 MB die vier kleinen Filme, 0,44 MB Bilder, 0,19 MB Skripte.

## Was offen bleibt

1. **F-83:** beantwortet am 14.12.2026, siehe Nachtrag. Offen bleibt daraus nur der KI-Hinweis in den Rechtstexten, die es noch nicht gibt (F-17).
2. **Gerechneter LCP von 3,6 bis 4,2 s.** Hebel, nicht gebaut: die zwei Schriftdateien vorab laden (steht schon in Bericht 13 und betrifft jede Seite) und die drei kleineren Standbilder des Heros schmaler ausliefern.
3. **Firefox, WebKit und die übrigen Browser-Tests** sind lokal nicht gelaufen. Massgebend ist die CI.
4. **Leerer Feed:** Ohne veröffentlichte Seiten zeigt «Creator entdecken» wie bisher «Noch keine Creator im Feed.» Das Blatt ist dann kurz.
5. **Railway:** Alexander will die Seite auf der Vorschau sehen (14.12.2026). Die Vorschau folgt dem Zweig `claude/busy-bell-d98a0o`; dieser Abschnitt liegt auf `claude/stoic-curie-ln9z4h`. Wie die Auslieferung lief, steht im Nachtrag.

## Nachtrag: Antworten zu F-83

Alexander am 14.12.2026 im Chat: «1. Ja ist freigegeben!, 2.nein soll nicht angezeigt werden, nur in AGBs oder so... 3. passe es so an das die gerade von dir erstellte seite als neue vorgabe gilt!!! Deploaye es, ich will die seite Live sehen!»

| Punkt | Antwort | Umsetzung |
| --- | --- | --- |
| 1 Nutzungsrechte | freigegeben | Für die KI-Bilder und -Filme gilt Alexanders Freigabe statt des Lizenznachweises aus F-01. Nichts zu bauen. |
| 2 KI-Hinweis | nicht auf der Seite, nur in den AGB oder Ähnlichem | Der Satz «Ihre Bilder und Filme sind mit KI erzeugt.» ist aus dem Fuss entfernt (de-CH und en). Rechtstexte gibt es noch nicht; der Hinweis ist bei F-17 vorgemerkt. Ich schreibe keinen Rechtstext selbst. |
| 3 Vorgabe | die gebaute Seite gilt | `CLAUDE.md`: neuer Abschnitt «Startseite: die gebaute Seite ist die Vorgabe», Hinweis in der Dateitabelle, Abnahmekriterium am Schluss angepasst. Vorgabe sind der Code, die Texte unter `home` und die Fotos dieses Berichts. |
| Ausliefern | auf die Vorschau | siehe «Nachtrag: Vorschau auf Railway» |

- **Fotos:** `fuss-390.jpg` und `fuss-1440.jpg` sind neu aufgenommen, weil der Fuss einen Satz weniger hat. Die Fotos sind jetzt die Vorgabe und müssen zum Stand passen.
- **Zu Punkt 2:** Ob ein Hinweis nur in den Nutzungsbedingungen genügt, kann ich nicht beurteilen. Die Frage steht bei F-17 für die Fachperson.

## Nachtrag: Die Seite wuchs nach dem Laden

Gefunden am 14.12.2026 beim Neuaufnehmen der Fotos: Die Aufnahme der Filmwand scheiterte, weil sie die Höhe des Heros mass, bevor die Szenen ausgelegt waren. Dahinter steckte ein Fehler der Seite, nicht nur des Tests.

- **Ursache:** Die Szenen wurden erst ausgelegt, nachdem die Skripte gestartet waren. Die Seite wuchs dabei nachträglich, bei 1440 px um rund 3900 px, bei 390 px um rund 1200 px.
- **Folgen,** gemessen in Chromium vor der Korrektur:
  - Ein Link auf einen Abschnitt von einer anderen Seite aus (`/#preise`, `/#entdecken`, `/#mitgliedschaft`, `/#community`; so verlinken Kopfleiste und Fuss von «Entdecken») landete 1250 bis 4120 px neben dem Abschnitt.
  - Nach dem Neuladen mitten auf der Seite stand man je nach Stelle woanders.
  - Der Knopf «Filme anhalten» beim Milchglas erschien erst mit den Skripten und schob auf schmalen Bildschirmen alles darunter um 58 px.
- **Behoben:**
  - Eine Zeile Skript direkt im Markup (`Shell.tsx`) setzt `data-motion`, bevor der Browser das erste Bild zeichnet, sofern keine reduzierte Bewegung verlangt ist. React setzt danach denselben Wert. Ohne Skript und mit reduzierter Bewegung ändert sich nichts.
  - Der Knopf für die Filme hält seinen Platz von Anfang an frei. Bis die Skripte laufen, ist er unsichtbar und nicht bedienbar.
- **Geprüft:**
  - Die Seite ist vor und nach den Skripten gleich hoch, und jeder Abschnitt steht an derselben Stelle: 16 Kombinationen (Deutsch und Englisch, mit und ohne reduzierte Bewegung, 1440 × 900, 390 × 844, 360 × 740, 1280 × 600), am Entwicklungs- und am Produktions-Build.
  - Fünf Abschnitts-Links bei 1440 und 390 px landen am Produktions-Build genau auf ihrem Abschnitt. Neuladen an drei Stellen bei beiden Breiten: dieselbe Stelle.
  - Konsole am Produktions-Build ohne Meldung, auch beim Wechsel zwischen «Entdecken» und Startseite innerhalb der App.
  - Mit blockierten Skripten sieht die Seite vollständig aus (Balken, eingefärbter Leitsatz, Milchglas halb gewischt).
  - Zwei neue Browser-Tests (Punkte 7 und 8 oben). Ohne die Korrektur schlagen beide bei beiden Breiten fehl; das habe ich ausprobiert.
  - Danach lokal: Unit-Tests 410 von 410, i18n 11 von 11, `startseite.spec.ts` 16 von 16, `entdecken.spec.ts` 8 von 8, `abnahme/barrierefreiheit.spec.ts` 16 von 16 (Chromium), Fotos 4 von 4, TypeScript, ESLint und Prettier ohne Befund, Produktions-Build erfolgreich.
  - Lighthouse (Handy, je ein Lauf): gerechnet Leistung 86, LCP 3,9 s, CLS 0,001; mit echter Drosselung Leistung 91, LCP 1,7 s, TBT 340 ms. Barrierefreiheit 100, Best Practices 96, SEO 100. Das liegt im Bereich der Werte oben.
- **Bleibt:**
  - Bei kaltem Cache kann ein Abschnitts-Link um eine Textzeile danebenliegen (am Entwicklungs-Build bis 67 px gemessen), weil die Schriften während des weichen Scrollens nachladen. Das hängt am offenen Punkt «Schriften vorab laden».
  - Wer «Bewegung reduzieren» umstellt, während die Seite offen ist, steht danach an einer anderen Stelle. Nicht behandelt.
  - Eine spätere Content-Security-Policy muss diese eine Zeile Skript über ihren Hash erlauben.

## Nachtrag: Vorschau auf Railway

Alexander am 14.12.2026: «Deploaye es, ich will die seite Live sehen!» Die Vorschau gibt es seit dem 12.12.2026 (`docs/berichte/vorschau-railway.md`); neu angelegt wird nichts.

- **Lage:** Alle Dienste der Vorschau folgen dem Zweig `claude/busy-bell-d98a0o`. Dieser Abschnitt liegt auf `claude/stoic-curie-ln9z4h`, der genau diesen Zweig fortsetzt. Auf `claude/busy-bell-d98a0o` darf diese Sitzung nicht schreiben.
- **Weg:** Der Dienst **web** folgt seit dem 14.12.2026, 22:39 UTC, `claude/stoic-curie-ln9z4h`. api, worker und die Cron-Dienste bleiben, wo sie sind; ihr Code ist auf beiden Zweigen derselbe. Build-Befehl, Startbefehl, Prüfpfad `/health`, Watch Patterns und Variablen des Dienstes sind unverändert.
- **Auslieferung:** Deployment `55cab8c3` mit dem Stand `04e320f`, Build und Start in 85 Sekunden, Status «SUCCESS». Adresse wie bisher: `https://web-vorschau-b32233bf.up.railway.app`.
- **Live geprüft** aus dieser Sitzung mit Chromium bei 1440 × 900 und 390 × 844:
  - `/`, `/entdecken`, `/health` und ein Bild antworten mit 200.
  - Titel und Hauptüberschrift stimmen, die Szenen sind ausgelegt, vier Filme laden und laufen, kein seitliches Scrollen.
  - Scrollen öffnet die Filmwand.
  - Der Link `/#preise` von «Entdecken» aus landet genau auf dem Abschnitt.
  - Im Fuss steht «Mit «Beispiel» markierte Profile sind erfunden. Sie zeigen, was auf Aera möglich ist.», ohne den KI-Satz.
  - Konsole ohne Fehler, keine fehlgeschlagene Anfrage.
  - Mit reduzierter Bewegung ruht die Seite und lädt keinen Film. Mit englischer Browsersprache ist sie englisch.
- **Dafür geändert:** Die Adresse der Vorschau ist in der Cloud-Umgebung «patrone» erlaubt (von Alexander bestätigt). Vorher liess sich die Vorschau aus einer Sitzung nicht aufrufen.
- **Erledigt am 15.12.2026:** web folgte vorübergehend einem anderen Zweig als die übrigen Dienste. Alexander hat F-84 mit «Standardzweig vorziehen» beantwortet; der Standardzweig steht auf dem Stand dieses Abschnitts, und web folgt ihm wieder (`docs/berichte/vorschau-railway.md`, «Nachtrag 15.12.2026»).

## CI

- Lauf 49402790859 zu `7ffa7bd`: abgebrochen, weil der Push von `b967081` ihn abgelöst hat. Kein Fehlschlag.
- Lauf 49403098211 zu `b967081`: **alle vier Jobs grün** («Lint, types, tests» sowie die Browser-Tests in Chromium, Firefox und WebKit, je bei 390 und 1440 px).
- Lauf 49411027205 zu `04e320f` (Antworten zu F-83 und die Korrektur oben): abgelöst vom Push von `76bf9e7`. Kein Fehlschlag.
- Lauf 49411779468 zu `76bf9e7` (derselbe Code wie `04e320f`, dazu Berichte): **alle vier Jobs grün.** Die zwei neuen Browser-Tests zum Nachtrag «Die Seite wuchs nach dem Laden» sind damit auch in Firefox und WebKit bestanden, je bei 390 und 1440 px.
- Lauf 49416636931 zu `76bf9e7` auf dem Standardzweig `claude/busy-bell-d98a0o`, nach dem Vorziehen (F-84): **alle vier Jobs grün.**
