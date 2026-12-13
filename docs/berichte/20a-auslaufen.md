# Baubericht Abschnitt 20a: Seite auslaufen lassen

**Datum:** 12.12.2026
**Stand:** fertig. Gebaut und lokal geprüft, gegen den lokalen Stripe-Ersatz. Die **Prüfung im Stripe-Testmodus ist nicht gelaufen**: Es gibt keinen Testschlüssel, und das Netz dieser Umgebung lässt `api.stripe.com` nicht durch (F-26). CI: grün (Lauf 49042853153).

Gebaut nach Alexanders Entscheid zu **F-13**: Ein Creator kann die Seite offline nehmen, auch wenn noch Fans für eine Mitgliedschaft zahlen. Die Seite bleibt dann online, bis die letzte Mitgliedschaft ausgelaufen ist. Die Mitglieder bekommen eine Nachricht, entweder den Vorschlag von Aera oder einen eigenen Text, sofort oder geplant. In der AskUserQuestion entschied Alexander «Nur Mitglieder»: Während des Auslaufens sehen nur noch die Mitglieder die Seite. Was weder er noch PRD oder Vorlage regelten, steht in **F-69** und ist wie vorgeschlagen gebaut. Die Vorlage hat nur den Knopf «Seite offline nehmen». Dialog, Leiste, Hinweise und E-Mails folgen ihren Bauteilen und ihrem Wortlaut.

| Teil | Commit | Inhalt |
| --- | --- | --- |
| Plan | `a516134` | Entscheide F-13, F-01, F-28, F-29; Plan im BAUPLAN |
| 1 | `c9066c5` | Regeln, Tabellen `page_closures` und `page_closure_members`, db-Modul |
| 2 | `3a96d00` | Zugriff, Sperren, Worker, E-Mails |
| 3 | `2bcd9df` | API mit Mandantenmatrix |
| – | `1df7eeb` | Tests für die geteilten Sperren in `@aera/email` (CI war rot, siehe unten) |
| 4 | `042a7b1` | Web, Browser-Tests, Fotos, Bericht |
| – | dieser | Ergebnis der CI |

## Kurz

- **Starten:** In «Mein Bereich» öffnet «Seite offline nehmen» einen Dialog, sobald jemand zahlt. Der Dialog erklärt, was passiert, und fragt nach der Nachricht und dem Zeitpunkt. Zahlt niemand, geht die Seite wie bisher sofort offline, mit «Rückgängig».
- **Nachricht:**
  - Entweder der Vorschlag von Aera oder ein eigener Text mit höchstens 2000 Zeichen.
  - Sie geht sofort oder geplant hinaus, spätestens beim frühesten Ende einer bezahlten Periode (F-13).
  - Jede E-Mail nennt dazu, dass sich die Mitgliedschaft nicht verlängert und bis wann sie läuft.
- **Während des Auslaufens** (F-69):
  - Nur das Team und Mitglieder mit bezahlter Stufe sehen die Seite. Alle anderen bekommen 404, und Feed, Sitemap und Suchmaschinen lassen die Seite aus.
  - Keine Mitgliedschaft verlängert sich. Pausierte und unbezahlte enden sofort, die übrigen zum Ende der Periode.
  - Beitreten, Kaufen und Trinkgeld sind gesperrt, ebenso Pause, Wechsel und Fortsetzen. Kündigen bleibt erlaubt.
- **Offline:** Sobald keine Mitgliedschaft mehr läuft, nimmt der Worker die Seite offline. Der Creator bekommt dafür keine E-Mail (F-69).
- **Zurücknehmen:**
  - Bis zum Ende der letzten Mitgliedschaft geht das mit «Offline-Nehmen zurücknehmen».
  - Fortgesetzt wird nur, was das Auslaufen gekündigt hat. Wer selbst gekündigt hat, bleibt gekündigt.
  - War die Nachricht schon versandt, bekommen die Mitglieder eine E-Mail «… bleibt online».
- **Zweiter Faktor:** Starten und Zurücknehmen verlangen ihn. Fehlt er, zeigt der Dialog den Weg zu «Zweiten Faktor einrichten».
- **Im Browser belegt** gegen den Stripe-Ersatz:
  - Start mit eigener Nachricht und die Prüfungen im Dialog.
  - Die E-Mail an das Mitglied, die Kündigung zum Periodenende beim Anbieter und der Stand in «Mein Bereich» und im Studio.
  - Was das Mitglied sieht: die Seite mit Hinweis und offenem Beitrag, «Mitgliedschaften» ohne Pause und Wechsel. Gäste bekommen 404.
  - Das Zurücknehmen mit der E-Mail «bleibt online» und dem wieder verlängerten Abo.

## Was gebaut ist

Teile 1 bis 3 stehen ausführlich im BAUPLAN (Abschnitt 20a, «Stand»). Kurz:

- **Regeln** (`packages/domain/src/creator/closure.ts`):
  - der Stand der Seite (Entwurf, online, läuft aus);
  - die Prüfung der Nachricht;
  - der letzte Termin, mit 5 Minuten Spielraum für «sofort»;
  - in der Zugriffsentscheidung `membersOnly` und `holdsPaidTier`.
- **Daten** (Migration `20261212220000_auslaufen`):
  - `page_closures`: höchstens eine offene je Creator; nach dem Start unveränderlich.
  - `page_closure_members`: je Mitgliedschaft, ob das Auslaufen sie gekündigt hat, ob sie fortgesetzt wurde und welche Nachricht verschickt ist.
  - Beide Tabellen haben Wächter (AE025) und stehen im Mandantenfilter.
- **Worker** (`apps/worker/src/closures.ts`):
  - Auftrag `closure` je Schliessung und ein Lauf alle 5 Minuten.
  - Er kündigt unter der Sperre der Mitgliedschaft, mit festem Idempotenzschlüssel.
  - Er verschickt die Nachricht je Mitglied genau einmal.
  - Er setzt beim Zurücknehmen fort und nimmt die Seite offline, sobald niemand mehr zahlt.
- **API:** `GET`, `POST` und `DELETE` auf `/v1/creators/:creatorId/page/closure`. Den Stand gibt es auch in der Launch-Ansicht (`closure`), in der Fan-Ansicht (`closing`) und unter «Mitgliedschaften» (`pageClosing`).

### Teil 4: Web

- **Dialog «Seite offline nehmen?»** (`components/page/ClosureDialogs.tsx`):
  - Drei Punkte erklären, was passiert: nur noch Mitglieder, keine Verlängerung, Zurücknehmen möglich.
  - Nachricht als Auswahlkarten: Beim Vorschlag zeigt der Dialog den Text der E-Mail mit dem Namen der Seite, beim eigenen Text ein Textfeld mit Zeichenzähler und dem Anfang der E-Mail als Hinweis.
  - Zeitpunkt «Sofort» oder «Geplant» mit Datum und Uhrzeit, begrenzt auf den letzten Termin. Gibt es keinen späteren Termin, steht nur «sofort» da, mit Begründung.
  - Fehler zeigt der Dialog erst nach dem Absenden, am Feld, auch die der API (leer, zu lang, Vergangenheit, zu spät).
  - Fehlt der zweite Faktor, steht der Weg zu «Zweiten Faktor einrichten» im Dialog.
- **Dialog «Seite online lassen?»:** sagt, was fortgesetzt wird und ob die Mitglieder eine E-Mail «bleibt online» bekommen.
- **Leiste in «Mein Bereich»** (`LaunchRail.tsx`, `ClosingRail`):
  - «Deine Seite / läuft aus.» mit den laufenden Mitgliedschaften und «Offline spätestens».
  - Der Stand der Nachricht: geplant am, geht gerade, ging am.
  - Darunter «Offline-Nehmen zurücknehmen».
  - Auf dem Handy klappt sie wie die Checkliste.
- **Studio › Start:** Eine Karte «Deine Seite läuft aus» oben in der Liste der Aufgaben, mit Zahl und Datum, und «In «Mein Bereich» ansehen».
- **Fan-Ansicht:**
  - Ein Band über der Seite. Mitglieder lesen «Deine Mitgliedschaft verlängert sich nicht mehr …» mit dem Link «Mitgliedschaft ansehen»; das Team sieht den allgemeinen Hinweis.
  - Shop und Trinkgeld fallen weg, ebenso «Mitglied werden», «Stufe wechseln» und die Knöpfe zum Freischalten.
  - Die Beiträge der eigenen Stufe bleiben offen.
- **Suchmaschinen:** `noindex` und keine Einträge auf der Link-Seite ausser Beiträgen.
- **«Mitgliedschaften»:**
  - Die Karte sagt «… geht offline. Deine Mitgliedschaft verlängert sich deshalb nicht mehr.» und «Endet spätestens am …».
  - «Nächste Zahlung» entfällt; Pause und Wechsel bietet die API nicht mehr an.
- Texte in de-CH und en (`page.closure.*`, `page.closingNotice*`, `fanArea.memberships.pageClosing`, `closingEnds`).

## Tests

### Unit-Tests

- **Web** (`vitest run`): 26 Dateien, **278 Tests, alle grün**. Neu dazu:
  - `closure.test.ts` (8): Zeichenzählung, Prüfung des Formulars, Body der Anfrage, Stand der Nachricht, Zuordnung der API-Fehler;
  - `model.test.ts` (3): Abschnitte und Aufrufe einer auslaufenden Seite, «ist Mitglied»;
  - `seo.test.ts`: `noindex` und Link-Seite.
- **Übrige Pakete** (lokal, gegen Postgres 16 und Redis ohne Docker):
  - access 68/68; db 466/466; domain 470/470; email 81/81, Funktionen 100 %.
  - worker 186 grün ohne die Dateien, die S3 oder ClamAV brauchen.
- **Abdeckung (Anweisungen / Zweige / Funktionen / Zeilen):**
  - access 99,3 / 97,6 / 100 / 100;
  - db 97,9 / 94,7 / 98,9 / 98,3.
- tsc, eslint und prettier sind sauber.

### Browser (`apps/web/e2e/auslaufen.spec.ts`, Chromium 390 und 1440 px)

Ergebnis: **2 von 2 grün** (Chromium bei 390 und 1440 px, 23,5 s). Der Test geht so:

1. Ein Fan tritt mit Karte bei.
2. «Seite offline nehmen» öffnet den Dialog: Vorschlag mit dem Namen der Seite, «Sofort» gewählt.
3. Eigener Text leer und «Geplant» ohne Datum: Beide Fehler stehen am Feld.
4. Eigener Text, sofort: Meldung «Deine Seite läuft aus …», Leiste mit 1 laufenden Mitgliedschaft.
5. Die E-Mail «… geht offline» enthält den eigenen Text und «Deine Mitgliedschaft verlängert sich nicht mehr». Neu geöffnet sagt die Leiste «Deine Nachricht ging am …».
6. Beim Stripe-Ersatz ist das Abo zum Periodenende gekündigt (`cancel_at`).
7. Studio › Start zeigt die Karte mit «Eine Mitgliedschaft läuft noch.».
8. Das Mitglied sieht das Band, den Link zu «Mitgliedschaften», «Du bist Mitglied», keinen Knopf zum Beitreten oder Wechseln und den Beitrag offen.
9. Ein Gast bekommt 404.
10. «Mitgliedschaften»: der Hinweis, keine «Nächste Zahlung», kein «Stufe wechseln», kein «Mitgliedschaft pausieren».
11. «Offline-Nehmen zurücknehmen»: Der Dialog nennt die E-Mail an die Mitglieder. Danach erscheinen die Meldung «Deine Seite bleibt online.», die Übersicht und die E-Mail «… bleibt online» mit «läuft wie bisher weiter». Beim Ersatz verlängert sich das Abo wieder, der Gast sieht die Seite, und «Stufe wechseln» ist zurück.

Dazu liefen lokal die Browser-Tests der Bereiche, die Teil 4 mitändert: `veroeffentlichen`, `mitgliedschaften`, `mein-bereich`, `studio` und `zahlungsrettung`, je bei 390 und 1440 px. **42 grün, 4 rot.** Rot sind nur «changes the pictures» und «sells a file and changes the main currency» in `mein-bereich.spec.ts`, beide Breiten: Sie laden Dateien hoch, und ohne Docker fehlt lokal der S3-Speicher. In der CI (Lauf 49040898690) waren sie grün.

axe (WCAG 2.2 AA) läuft nach jedem Schritt mit neuer Ansicht: Dialog, Fehler, Leiste, Studio, Fan-Ansicht, «Mitgliedschaften», Zurücknehmen. Ohne ernste oder kritische Befunde.

Die ersten beiden Läufe waren rot:

- **Erster Lauf:** Der Test erwartete, dass die Leiste von selbst von «geht gerade» auf «ging am» wechselt. Sie zeigt den Stand beim Öffnen; der Test öffnet «Mein Bereich» jetzt neu (siehe «Was offen bleibt»).
- **Zweiter Lauf, ein Fehler im Web:** Nach «Seite online lassen» lädt «Mein Bereich» den Stand neu. Damit war die Schliessung weg, und der Dialog verschwand, bevor er sich schliessen konnte. Die Meldung «Deine Seite bleibt online.» blieb aus, und der Dialog-Stand blieb hängen. Jetzt hält der Dialog die Schliessung fest, für die er geöffnet wurde.

## Fotos (390 und 1440 px)

`docs/berichte/bilder/20a-auslaufen/`, erzeugt mit `pnpm --filter @aera/web report:photos auslaufen`.

- Die Vorlage hat keine auslaufende Seite. Dialog, Leiste, Band und Karte stehen deshalb allein (`*-aera.jpg`):
  - `dialog-vorschlag`, `dialog-fehler`, `leiste`, `mein-bereich`, `zuruecknehmen`;
  - `fan-ansicht`, `mitgliedschaften-karte`.
- `studio-start-*-vorlage-aera.jpg` stellt Studio › Start neben die Vorlage mit ihren Beispieldaten. Die Karte «Deine Seite läuft aus» steht wie die Aufgaben der Vorlage: Titel, eine Zeile Text, Knopf rechts.

Beim Vergleich aufgefallen:

- **Datumsfeld:** Im Testbrowser zeigt «Datum und Uhrzeit» die Platzhalter «mm/dd/yyyy». Das Format kommt bei `datetime-local` vom Browser und seiner Sprache, nicht von der Seite; ein Browser auf Deutsch (Schweiz) zeigt «dd.mm.yyyy». Die Grenze darunter («Spätestens 13. Januar 2027 um 00:55») formatiert Aera selbst.
- **«Mitgliedschaften»:** Das Auslaufen kündigt die Mitgliedschaft zum Periodenende. Die Karte zeigt deshalb den Stand «Gekündigt» und «Endet am …», direkt darüber steht der Grund («… geht offline. Deine Mitgliedschaft verlängert sich deshalb nicht mehr.»). Einen eigenen Stand «Läuft aus» gibt es nicht; die Vorlage kennt nur die Stände der Mitgliedschaft.
- **Kopf von «Mein Bereich» und Studio:** Der Stand oben rechts bleibt während des Auslaufens «Öffentlich», wie die API (`launch.status` bleibt `live`). Wer die Seite sieht, sagen Leiste und Studio-Karte.

## Was offen bleibt

- Stripe-Testmodus (F-26).
- Die Leiste zeigt den Stand der Nachricht beim Öffnen von «Mein Bereich». Geht die Nachricht hinaus, während die Seite offen ist, steht dort «geht gerade» bis zum nächsten Öffnen. Eine Echtzeit-Meldung dafür gibt es nicht.
- Die Kennzahlen der Leiste (laufende Mitgliedschaften, Offline spätestens) kommen aus der API. Umsatz und neue Mitglieder zeigt die Übersicht erst mit Abschnitt 23.

## CI

- **`2bcd9df` (Teil 3): rot.** Lauf 49040006116, Job «Lint, types, tests». Die Funktionsabdeckung von `@aera/email` lag bei 89,83 % und damit unter 90 %. `action-locks.ts` war in Teil 2 aus der API ins Paket gezogen worden, ohne eigenen Test, und `paymentsClosureJobId` war ungetestet.
- **`1df7eeb`: grün.** Lauf 49040898690: «Lint, types, tests» und die Browser-Tests in Chromium, Firefox und WebKit bei 390 und 1440 px. Neu sind die Tests für die Sperren gegen Redis und für den Auftrag `closure`; `@aera/email` hat jetzt 81 Tests, 100 % Funktionen.
- **`042a7b1` (Teil 4): grün.** Lauf 49042853153: «Lint, types, tests» und die Browser-Tests in Chromium, Firefox und WebKit bei 390 und 1440 px, darunter `e2e/auslaufen.spec.ts`. Damit sind auch die vier Tests in `mein-bereich.spec.ts` grün, die lokal ohne S3 rot waren.
