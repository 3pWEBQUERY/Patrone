# Baubericht Abschnitt 6: Creator-Seite und «Mein Bereich»

**Datum:** 11.12.2026
**Stand:** gebaut und geprüft. Kein Haltepunkt; weiter mit Abschnitt 7.

## Kurz

- **«Mein Bereich» öffnet die eigene Seite im Bearbeitungsmodus** mit dem Status «Entwurf» (MB-1), unter `/mein-bereich`.
  - Name, Kurzbeschreibung, «Über mich», Farbe, Profilbild und Titelbild werden direkt auf der Seite geändert und sofort auf dem Server gespeichert (MB-2).
  - «Gespeichert» erscheint in der Kopfleiste, wie in der Vorlage.
- **Abschnitte** lassen sich verschieben, ausblenden (mit «Rückgängig») und wieder hinzufügen (MB-2, S-3). Die Reihenfolge steht in der neuen Tabelle `page_sections`. Leere Abschnitte zeigen den nächsten Schritt (MB-7).
- **Umschalter Seite, Studio, «Als Fan ansehen»** (MB-3).
  - Die Fan-Ansicht kommt vom Server (`GET /v1/pages/:adresse`): genau das, was Fans bekommen, keine Nachbildung im Browser.
  - Vorher wird gespeichert, was noch nicht gespeichert ist.
- **«Erstellen»** (MB-4) hat die fünf Einträge der Vorlage. Beitrag, Stufe und Produkt sind deaktiviert, bis Abschnitt 7 und 8 sie bauen. Stream und Forenthema stehen da als «Kommt später».
- **Öffentliche Seite unter `<adresse>.<domain>`**, auf dem Server gerendert (S-1).
  - Bis es «Veröffentlichen» gibt (Abschnitt 11), ist jede Seite ein Entwurf. Ihr Team sieht sie mit dem Hinweis «Diese Seite ist ein Entwurf …».
  - Alle anderen bekommen 404, angemeldet oder nicht.
- **Aus dem Onboarding:**
  - «Fertig» hat jetzt «Zu meiner Seite».
  - `/anmelden/weiter` führt nach einem fertigen Onboarding nach «Mein Bereich».
  - Wer «Mein Bereich» vor dem Ende des Onboardings öffnet, sieht den Hinweis der Vorlage «Dein Onboarding ist noch offen.» mit «Onboarding fortsetzen».
- **Design (S-4):** gebaut ist die Farbe nach der Vorlage. Schrift, Logo und dunkler Modus hängen an der neuen Frage **F-38**.

## Was gebaut ist

### Regeln (`packages/domain/src/creator/page.ts`)

- **Abschnitte der Vorlage:** Über mich, Mitgliedschaft, Beiträge, Shop, Trinkgeld, Kurse, Forum (F-05 offen: FAQ und Termine aus PRD S-3 kommen mit der Antwort).
- **Ob ein Abschnitt auf der Seite steht, folgt dem Bereich gleichen Namens** aus dem Onboarding (ON-4). Ausblenden schaltet den Bereich aus, Hinzufügen schaltet ihn ein; gelöscht wird nichts. Ein Bereich bleibt nur als eigene Wahl gespeichert, wo er von der Vorbelegung des Typs abweicht, wie im Onboarding.
- **«Über mich»** steht immer auf der Seite: verschiebbar, aber nicht ausblendbar (Vorlage).
- **Kurse und Forum** lassen sich nicht hinzufügen (F-03).
- **Hinzufügen** wie `addSection` der Vorlage: an den üblichen Platz, solange der Creator nichts umgestellt hat, sonst ans Ende. «Rückgängig» nach dem Ausblenden setzt den Abschnitt an seinen alten Platz.
- **Texte:**
  - Die Kurzbeschreibung ist eine Zeile mit höchstens 140 Zeichen.
  - «Über mich» hat höchstens 1200 Zeichen; eine Leerzeile beginnt einen neuen Absatz.
  - Der Name bleibt bei 2 bis 60 Zeichen (Abschnitt 5).
- **Was Fans sehen:** nur Abschnitte mit Inhalt (Fan-Hinweis der Vorlage: «Entwürfe und leere Abschnitte sind ausgeblendet»).
  - «Über mich» braucht Text, die Mitgliedschaft eine Stufe.
  - Trinkgeld ist sichtbar, sobald es auf der Seite steht.
  - Beiträge und Shop bleiben leer, bis Abschnitt 7 und 8 Inhalte bringen.

### Datenmodell (`packages/db`, Migration `20261211120000_seite`)

- **`page_sections`:** je Creator und Abschnitt eine Zeile mit der Position (Schlüssel `creator_id` und `kind`, Position je Creator eindeutig).
- **`pages`:** neue Spalten `tagline` und `about`, mit Prüfungen in der Datenbank (eine Zeile, Längen).
- **`src/pages.ts`:**
  - `readSectionOrder` liest die Reihenfolge.
  - `saveSectionLayout` schreibt Reihenfolge und Bereiche in einer Transaktion.
  - `db.pages.creatorAt` findet zur Adresse den Creator. Das ist die einzige Abfrage über alle Creator hinweg, und sie gibt nur die Id zurück.
- **Mandantentrennung:** `page_sections` läuft über `forCreator` wie alle Creator-Tabellen (Regel 4).
- Beschrieben in `packages/db/README.md` unter «Seite».

### API (`apps/api/src/routes/page.ts`)

| Route | Wer | Was |
| --- | --- | --- |
| `GET /v1/creators/:creatorId/page` | Team | Die Seite für den Editor |
| `PATCH /v1/creators/:creatorId/page` | Team | Name, Kurzbeschreibung, «Über mich», Farbe, Profil- und Titelbild |
| `PUT /v1/creators/:creatorId/page/sections` | Team | Reihenfolge der Abschnitte; was fehlt, ist ausgeblendet |
| `PUT /v1/creators/:creatorId/page/tips` | Team | Eines der drei Trinkgeld-Sets der Vorlage |
| `GET /v1/pages/:adresse` | jeder | Die Seite, wie Fans sie sehen; als Entwurf nur fürs Team, sonst 404 |

- **Bilder:** Die Seite nimmt nur Dateien des eigenen Creators mit dem passenden Zweck. Fans sehen ein Bild erst, wenn der Worker es geprüft hat.
- **Wer was sehen darf:** Ob jemand den Entwurf sieht, entscheidet `app.access.actsFor`, das Zugriffsmodul, das auch `canAccess` hält (Regel 1); die Route entscheidet nicht selbst. Die Antwort trägt `cache-control: private, no-store`.
- **Mandantenmatrix:** Alle neuen Routen stehen darin. Ein fremder Creator liest und ändert nichts, und die Seite bleibt dabei unverändert.
- Das Onboarding nutzt jetzt dieselben Regeln für die Bereiche (`areaChoices`).

### Web (`apps/web`)

- **`/mein-bereich`** (`src/components/page/`):
  - `CreatorBar` ist die dunkle Kopfleiste mit Wortmarke, Umschalter, «Gespeichert», Status und «Erstellen». Das Menü «Erstellen» ist ein Menü mit den Pfeiltasten, Pos1 und Ende; Escape schliesst es und gibt den Fokus zurück.
  - `MyArea` ist der Editor. Er speichert in der Reihenfolge der Änderungen:
    - Texte 300 ms nach dem letzten Tastendruck, sofort beim Verlassen des Felds oder mit Enter.
    - Escape stellt den Namen und die Kurzbeschreibung zurück.
    - Abschnitte und Trinkgeld zeigen die Änderung sofort und nehmen sie zurück, wenn das Speichern scheitert.
    - Beim Verschieben bleibt der Fokus auf dem Pfeil, und eine Ansage nennt den neuen Platz («Shop ist jetzt Abschnitt 3 von 5.»).
    - Abschnitte gleiten an den neuen Platz, ausser bei reduzierter Bewegung.
  - `FanPage` rendert die Seite für Fans; die Fan-Ansicht im Editor und die öffentliche Seite nutzen sie beide.
  - `usePagePictures` lädt Bilder über die Uploads aus Abschnitt 4 und wartet auf die Prüfung.
- **Öffentliche Seite:**
  - `src/proxy.ts` erkennt den Host `<adresse>.<domain>` und leitet intern auf `/seite/<adresse>` um. Die Adresse gibt er in einem eigenen Kopf mit; einen mitgeschickten Wert dieses Kopfs entfernt er vorher.
  - Die Route `/seite/[adresse]` antwortet nur, wenn dieser Kopf passt. Auf dem Plattform-Host direkt aufgerufen gibt sie 404.
  - Titel «Name – Aera»; `noindex`, solange alles Entwurf ist.
- **Ohne fertiges Onboarding:**
  - Ohne Creator führt «Mein Bereich» zum Schritt 1.
  - Mit Creator, aber offenem Onboarding, steht dort der Hinweis aus der Vorlage.

## Tests

| Bereich | Tests | Ergebnis |
| --- | --- | --- |
| Regeln `page.test.ts` | 19 | bestanden (Paket domain: 122) |
| Datenbank `pages.test.ts` | 9 | bestanden (Paket db: 119) |
| API `page.test.ts` und Mandantenmatrix | 16 neue, Matrix erweitert | bestanden (API: 273) |
| Web, Modell und Host-Erkennung | 12 | bestanden (Web: 45) |
| Übersetzungen | 11 | bestanden |

**Abdeckung der API:** 99 % der Anweisungen, 95.67 % der Zweige. `routes/page.ts` allein: 98.55 % der Anweisungen, 92.4 % der Zweige, 100 % der Funktionen, 99.2 % der Zeilen.

**Ende-zu-Ende** (`apps/web/e2e/mein-bereich.spec.ts`, bei 390 und 1440 px), lokal nur Chromium:

1. **Bearbeiten bleibt erhalten:**
   - Der Name mit Enter, Escape und einem zu kurzen Namen.
   - Kurzbeschreibung und «Über mich».
   - Die Farbe mit Pfeiltasten und Klick.
   - Die Trinkgeldbeträge.
   - Nach dem Neuladen ist alles noch da.
2. **Verschieben, Ausblenden mit «Rückgängig» und Hinzufügen:**
   - Mit Fokus und Ansage.
   - Nach dem Neuladen ist alles noch da.
   - Kurse und Forum sind deaktiviert.
3. **Fan-Ansicht:** Der gerade getippte Text steht drin, leere Abschnitte fehlen, nichts ist bearbeitbar.
4. **Profilbild und Titelbild** hochladen. Nach dem Neuladen sind beide geladen.
5. **Menü «Erstellen»:** alle Einträge deaktiviert, Tastatur, Escape. Studio ist deaktiviert.
6. **Nach dem Onboarding:** `/anmelden/weiter` und «Zu meiner Seite» führen nach «Mein Bereich».
7. **Onboarding offen:** ohne Creator geht es zu Schritt 1, mit Creator kommt der Hinweis und «Onboarding fortsetzen».
8. **Öffentliche Seite:**
   - Das Team sieht den Entwurfshinweis, den Link nach «Mein Bereich» und `noindex`.
   - `/seite/…` auf dem Plattform-Host gibt 404.
   - Nicht angemeldet und als anderes Konto gibt es 404.

Dazu kommt axe in «Mein Bereich», in der Fan-Ansicht, auf der öffentlichen Seite und im Hinweis «Onboarding offen»: keine ernsten oder kritischen Befunde.

- **Ergebnisse:**
  - Neuer Test: 16 bestanden.
  - Ganze Suite in Chromium: 74 bestanden.
  - Firefox und WebKit laufen in CI.
  - Test 8 läuft nur in Chromium. Nur Chromium löst jeden Namen unter `localhost` selbst auf; Firefox und WebKit bräuchten für jede neue Adresse einen Eintrag in `/etc/hosts`.
- **Weitere Prüfungen:** Formatierung, Lint und Typen sind sauber. `pnpm build` war erfolgreich, mit dem Proxy und den Routen `/mein-bereich` und `/seite/[adresse]`.
- **CI, Lauf zum Commit `d396ee4`: bestanden.** Formatierung, Lint, Typen, alle Tests mit Abdeckung, Build und die Ende-zu-Ende-Tests in Chromium, Firefox und WebKit bei 390 und 1440 px: 214 bestanden, keiner erst bei der Wiederholung. 8 sind übersprungen: wie bisher die Anmeldung mit Passkey ausserhalb von Chromium (4) und neu «shows the draft only to its team» ausserhalb von Chromium (4), weil nur Chromium jeden Namen unter `localhost` selbst auflöst und die anderen Browser für die Adresse der Seite einen Eintrag in `/etc/hosts` bräuchten.

## Ansichten im Browser (390 und 1440 px)

Die Vergleichsbilder liegen in `docs/berichte/bilder/06-mein-bereich/`, links jeweils die Vorlage, rechts Aera.
- Die Seite in Aera trägt die Werte der Beispielseite der Vorlage: «Mira Vale», Pfirsich, «Studio-Pass» für CHF 6, dieselbe Kurzbeschreibung.
- Neu erzeugen mit `pnpm --filter @aera/web report:photos mein-bereich`.

| Ansicht | Bilder |
| --- | --- |
| Seite im Bearbeitungsmodus | `seite-1440-vorlage-aera.jpg`, `seite-390-vorlage-aera.jpg` |
| Menü «Erstellen» | `erstellen-1440-…`, `erstellen-390-…` |
| Als Fan ansehen | `fan-1440-…`, `fan-390-…` |
| Öffentliche Seite als Entwurf (nur Aera; abgeleitet nach F-06) | `oeffentlich-1440-aera.jpg`, `oeffentlich-390-aera.jpg` |
| Onboarding noch offen (nur Aera) | `onboarding-offen-1440-aera.jpg`, `onboarding-offen-390-aera.jpg` |
| «Fertig» mit «Zu meiner Seite» (nur Aera) | `fertig-1440-aera.jpg`, `fertig-390-aera.jpg` |

Kopfleiste, Sheet, Titelbild mit Werkzeugen, Kopf, Reiter, Abschnitte mit Werkzeugen, Leerzustände, Trinkgeld, «Abschnitt hinzufügen», Menü und Fan-Hinweis stimmen in Aufbau, Abständen und Texten mit der Vorlage überein.

**Abweichungen, alle beabsichtigt:**
1. **Die Checkliste rechts fehlt.** Sie kommt mit Abschnitt 11 (dort stehen MB-6 und das Veröffentlichen). Bis dahin steht das Sheet in der Mitte, höchstens 880 px breit.
2. **Deaktiviert, bis die Abschnitte sie bauen** (die Vorlage zeigt dort nur Hinweise; das übernimmt das Produkt nicht):
   - «Stufe bearbeiten», «Stufe hinzufügen» und «Produkt anlegen» bis Abschnitt 7.
   - «Beitrag schreiben» bis Abschnitt 8.
   - Beitrag, Stufe und Produkt im Menü «Erstellen» bis Abschnitt 7 und 8.
   - Studio bis Abschnitt 12.
   - In der Fan-Ansicht «Mitglied werden» an der Stufe und die Trinkgeldbeträge bis Abschnitt 19 und 20. «Mitglied werden» und «Trinkgeld geben» im Kopf springen zum Abschnitt; das geht schon.
3. **Kurse und Forum** unter «Abschnitt hinzufügen» tragen «Kommt später» und sind deaktiviert (F-03). In der Vorlage lassen sie sich hinzufügen.
4. **«Ansehen als»** in der Fan-Ansicht (V-5) fehlt. Solange es nichts Gesperrtes gibt, sähen alle dasselbe. Die Auswahl kommt mit Abschnitt 9, wo sie im Bauplan schon steht.
5. **Die Werkzeuge am Titelbild liegen über dem Kopf der Seite.** In der Vorlage zieht das Profilbild den Kopf über das Titelbild, und der Kopf fängt die Klicks auf «Farbe» und «Titelbild ändern» ab. Bei 1440 px lassen sich die beiden dort mit der Maus nicht bedienen; der Test hat das gefunden.
6. **«Gespeichert» bei 390 px:** In der Vorlage ist die Anzeige auf dem Handy ausgeblendet (`display: none`). In Aera ist sie unsichtbar, wird aber von Screenreadern weiter angesagt.
7. **Nur im Prototyp und nicht übernommen:**
   - das Band «Das ist eine Beispielseite …»
   - der Fusstext «Interaktive Vorschau …»
   - die Beispielbilder der Vorlage
8. **Domain:** Die Adresse zeigt die eingestellte Domain (lokal `aera.localhost`) statt `aera.example`.
9. **Öffentliche Seite:** Die Vorlage hat dafür keine eigene Ansicht. Abgeleitet ist sie aus der Fan-Ansicht der Vorlage (F-06). Der Entwurfshinweis steht in einem Band im Stil des Bands «Das ist eine Beispielseite» der Vorlage.

### Neue Texte (F-06)

Alle anderen Texte stammen aus der Vorlage. Diese sind neu, jeweils Deutsch und Englisch:

| Schlüssel | Deutsch |
| --- | --- |
| `page.draftNotice` | Diese Seite ist ein Entwurf. Fans sehen sie erst, wenn du sie veröffentlichst. |
| `page.openMyArea` | Mein Bereich öffnen |
| `page.avatarSaved`, `page.coverSaved` | Profilbild gespeichert. / Titelbild gespeichert. |
| `page.colorButton` (nur Screenreader) | Farbe: {name} |
| `page.tipSetsLegend` (nur Screenreader) | Beträge zur Auswahl |
| `page.metaTitle`, `page.publicTitle` (Fenstertitel) | {name} – Mein Bereich – Aera / {name} – Aera |
| `onboarding.done.toPage` | Zu meiner Seite (steht in der Vorlage des Onboardings, war bisher nicht gebaut) |

## Entscheidungen in diesem Abschnitt

Keine davon greift einer offenen Frage vor; jede lässt sich ändern.

- **Abschnitte folgen den Bereichen.** So zeigen Onboarding, Seite und später das Studio denselben Stand, und Ausblenden verliert keine Inhalte (Vorlage: «Die Inhalte bleiben erhalten»). `page_sections` hält nur die Reihenfolge.
- **Die Fan-Ansicht fragt den Server.** Sie zeigt damit genau, was die Zugriffsprüfung ausliefert. Ab Abschnitt 9 wird das zur Ansicht «als Nicht-Mitglied», «als Follower» und «als Stufe X».
- **Entwürfe sind nur fürs Team sichtbar**, auch über die API. Alle anderen bekommen 404 wie bei einer Adresse ohne Seite: Für sie gibt es den Entwurf nicht.
- **Host-Erkennung im Proxy von Next.js.** Die Adresse kommt in einem eigenen Kopf, den der Proxy jedes Mal neu setzt. Die Seite antwortet nur mit diesem Kopf, damit dieselbe Seite nicht unter zwei Adressen erscheint.
- **Speicheranzeige (F-32 offen):** nur «Gespeichert», wie in Abschnitt 5. Scheitert eine Speicherung, erscheint eine Meldung mit dem allgemeinen Fehlertext, und Abschnitte oder Trinkgeld springen zurück.
- **Eigene Domain der Creator** (Abschnitt 17) baut auf der Host-Erkennung auf: Dort kommt die Zuordnung Domain → Creator dazu.

## Unterwegs gefunden und behoben

1. **Umschalter «Als Fan ansehen»:** Er sprang zurück, solange die Fan-Ansicht lud. Jetzt steht er sofort auf «Als Fan», und die Seite folgt, sobald die Antwort da ist.
2. **Werkzeuge am Titelbild nicht klickbar:** Sie lagen unter dem Kopf der Seite (wie in der Vorlage, siehe Abweichung 5).
3. **«Gespeichert» auf dem Handy:** Die Anzeige war mit `display: none` auch für Screenreader weg (siehe Abweichung 6).
4. **Menü «Erstellen»:** Es hatte `aria-haspopup`, aber keine Menü-Rollen. Jetzt ist es `menu` mit `menuitem`, Pfeiltasten, Pos1 und Ende; Tab schliesst es.
5. **Onboarding-Tests:** Sie hatten eine eigene Kopie von `signUp` und `freshName`. Beide liegen jetzt in `e2e/support/creator.ts`, zusammen mit `openPage`.

## Offen

- **F-38** (Schrift, Logo, dunkler Modus; S-4 ausser Farbe): gebraucht vor Abschnitt 11.
- **F-05** (FAQ und Termine): Bis zur Antwort gelten die Abschnitte der Vorlage.
- **F-32** (Speicheranzeige): nur «Gespeichert».
- **Nachgetragen im Bauplan:**
  - Abschnitt 7: Stufe und Produkt in «Mein Bereich» bedienbar machen.
  - Abschnitt 8: Beitrag.
  - Abschnitt 11: Checkliste rechts vom Sheet; veröffentlichte Seiten für alle über `GET /v1/pages/:adresse`; `noindex` nur noch für Entwürfe.
