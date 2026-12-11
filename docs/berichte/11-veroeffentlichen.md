# Baubericht Abschnitt 11: Checkliste, Veröffentlichen, Link-Seite, Suchmaschinen

**Datum:** 11.12.2026
**Stand:** gebaut, lokal geprüft und in der CI grün (Lauf 48843830170 auf `19ff813`). Kein Haltepunkt; weiter mit Abschnitt 12.

Gebaut gegen PRD MB-5, MB-6, MB-8, MB-9, ON-10, S-5, S-6, S-7 und M-11. Die Vorlage «Mein Bereich» zeigt Checkliste, Dialog «Seite veröffentlichen?» und Übersicht nach dem Livegang. Die Link-Seite, der Dialog «Suchmaschinen» und der Dialog zur Zustimmung sind nach F-06 aus Bauteilen der Vorlagen abgeleitet.

## Kurz

- **Checkliste (MB-5, MB-6):**
  - Sie steht rechts vom Sheet wie in der Vorlage, auf dem Handy oben und eingeklappt.
  - Die Punkte, in der Reihenfolge der Vorlage: «Seite angelegt», Aussehen, Zustimmung (unter 18), Auszahlung, erster Beitrag, Stufen, Patreon-Umzug, Kanal.
  - Was das Onboarding erledigt hat, ist abgehakt. Jeder offene Punkt mit Ziel führt an seine Stelle: Titelbild, neuer Beitrag, erste Stufe ohne Vorteile, Dialog zur Zustimmung.
- **Veröffentlichen (MB-8, F-07):**
  - Es geht, sobald alle Pflichtpunkte erfüllt sind und ein zweiter Faktor eingerichtet ist (Passkey oder Authenticator-App).
  - Der Server prüft dieselbe Liste noch einmal; die Seite nennt, was fehlt («Es fehlt noch: …»).
  - Ohne zweiten Faktor führt der Dialog zu `/konto/sicherheit`.
- **Auszahlung:**
  - Der Punkt steht bis Abschnitt 18 als «Kommt später» da.
  - Er bleibt Pflicht, sobald etwas Bezahltes existiert, und unter 18 immer (F-09).
  - Damit gehen bis Abschnitt 18 nur Seiten ohne bezahlte Angebote von Volljährigen live; die Checkliste sagt das so.
- **Übersicht nach dem Livegang (MB-9):**
  - Link mit «Link kopieren», «Offene Aufgaben» und «Das steht noch an».
  - Umsatz und neue Mitglieder zeigen «–», bis es Zahlungen gibt (Abschnitte 19 und 23).
- **Offline nehmen (F-13, vorläufig):**
  - Ohne zahlende Mitglieder geht die Seite sofort offline, mit «Rückgängig».
  - Mit laufenden bezahlten Mitgliedschaften lehnt der Server ab (`members_active`). Die gibt es erst ab Abschnitt 19.
- **Widerruf der Zustimmung:** Die Seite geht sofort offline, und die Checkliste zeigt die Zustimmung wieder offen. Eine Sperre auf der Zeile der Seite sorgt dafür, dass ein gleichzeitiges Veröffentlichen nicht gewinnt.
- **Öffentliche Seite:**
  - Eine veröffentlichte Seite sehen alle; ein Entwurf bleibt beim Team.
  - Die eine Zugriffsprüfung öffnet veröffentlichte Beiträge nach ihren Regeln. Damit bekommen Fans jetzt auch die Beitrags-E-Mails aus Abschnitt 10.
- **Suchmaschinen (S-6, M-11):**
  - Eigener Titel und eigene Beschreibung im Dialog «Suchmaschinen» am Ende des Sheets.
  - Titel, Beschreibung, Canonical, Open Graph und Twitter-Karte mit Vorschaubild.
  - Die strukturierten Daten tragen jetzt auch Beschreibung und Bild.
  - Je Seite `robots.txt` und `sitemap.xml`. `noindex` gilt nur noch für Entwürfe.
- **Link-Seite (S-5):** `<adresse>.<domain>/links` mit allen Angeboten der Seite in ihrer Reihenfolge.
- **«Erstellt mit Aera» (S-7):** auf jeder Seite, ohne Schalter, bis F-12 beantwortet ist.
- **Nicht gebaut:** Kurzlinks und UTM (W-3). Die Frage steht neu als F-48 in den offenen Fragen.

## Was gebaut ist

### Regeln (`packages/domain/src/creator/launch.ts`, `page.ts`)

- **`checklist(facts)`:** die Punkte mit `required`, `done` und `later`, nach der Logik der Vorlage.
  - Aussehen ist erledigt mit Profil- oder Titelbild.
  - Stufen sind fertig, wenn jede Stufe mindestens einen Vorteil hat.
  - Patreon und Kanal führen noch nirgends hin (Abschnitte 25 und 26) und stehen als «Kommt später» da.
- **`hasPaidOffers`:** bezahlte Stufen, Trinkgeld, Postfach, Produkte im Shop und Beiträge, die nicht frei sind, auch als Entwurf.
- **`missingItems`** nennt die offenen Pflichtpunkte; gezählt wird alles ausser «Kommt später».
- **Suchmaschinen:** Titel höchstens 70 und Beschreibung höchstens 160 Zeichen, je eine Zeile (`seoTitleTooLong`, `seoDescriptionTooLong`).

### Datenmodell (`packages/db`, Migration `20261211220000_veroeffentlichen`)

- **`pages`:**
  - `published_at`: leer heisst Entwurf.
  - `seo_title` und `seo_description`.
  - Checks: eine Zeile, ohne Leerraum am Rand, höchstens 70 und 160 Zeichen.
- **`src/pages.ts`:**
  - `publish` und `unpublish` ändern den Stand und schreiben ins Prüfprotokoll, in einer Transaktion.
  - Unter 18 geht `publish` nur durch, wenn die Zustimmung unter der Sperre noch gilt; sonst `consent_missing`.
  - `lockPage` sperrt die Zeile der Seite bis zum Ende der Transaktion.
  - `publicationAt(adresse)` sagt für eine Adresse nur, zu welchem Creator sie gehört und seit wann die Seite live ist.
- **`src/onboarding.ts`:**
  - Der Widerruf über den Link der erziehungsberechtigten Person nimmt die Sperre und die Seite offline, in derselben Transaktion.
  - `ownerOf` nennt die Person, deren Alter über Zustimmung und Auszahlung entscheidet.

### Zugriffsprüfung (`packages/access`)

- **`hasPayingMembers(creatorId)`:** ob jemand gerade eine bezahlte Mitgliedschaft hält.
  - Gezählt werden Berechtigungen auf eine bezahlte Stufe aus Abo, Kauf oder Geschenk, auch auf eine Stufe im Papierkorb.
  - Treue- und von Hand vergebene Berechtigungen zählen nicht.
- **Beiträge:**
  - Auf einer veröffentlichten Seite öffnet der Resolver erschienene Beiträge nach ihren Regeln, wie bisher nur in der Vorschau des Teams.
  - Auf einem Entwurf öffnet er nichts ausser in der Vorschau des Teams.
  - Offene Dateien eines Beitrags folgen derselben Entscheidung.
- Es gibt weiterhin nur diese eine Prüfung; `architecture.test.ts` kennt die neuen Dateien.

### API

- **Checkliste:** `GET /v1/creators/:id/launch` gibt Checkliste, Stand und was live geht (Zahl der Beiträge, Stufen, Produkte, Trinkgeld, Entwürfe). Die Seite im Editor trägt dieselbe Checkliste mit, damit jede Änderung sie gleich aktualisiert.
- **Veröffentlichen:** `POST /v1/creators/:id/page/publish`.
  - Braucht einen bestätigten zweiten Faktor (`second_factor_setup_required`, `second_factor_required`).
  - Fehlt ein Pflichtpunkt, antwortet der Server mit 409 `launch_blocked` und nennt die Punkte.
  - Eine Seite, die schon live ist, bleibt es; die Antwort ist die Seite im Editor.
- **Offline nehmen:** `POST /v1/creators/:id/page/unpublish`. Mit zahlenden Mitgliedern 409 `members_active` (F-13).
- **Suchmaschinen:** `PATCH /v1/creators/:id/page` nimmt `seoTitle` und `seoDescription` an; Fehler `seo_title_too_long` und `seo_description_too_long` (422).
- **Fans:**
  - `GET /v1/pages/:adresse` und die Beiträge zeigen eine veröffentlichte Seite allen, einen Entwurf nur dem Team; alle anderen bekommen 404.
  - «Ansehen als» bleibt dem Team.
- **Mandantenmatrix:** Die neuen Routen stehen darin. Ein fremder Creator kann eine Seite weder veröffentlichen noch offline nehmen, noch ihre Checkliste lesen.

### Worker

- Die Beitrags-E-Mails aus Abschnitt 10 gehen jetzt an die Fans veröffentlichter Seiten. Die Tests nutzen die echte Zugriffsprüfung statt einer Vorschau. Ein Test prüft, dass Fans eines Entwurfs nichts bekommen.

### Web

- **Checkliste** (`LaunchRail.tsx`):
  - Titel «Bis deine Seite / live ist.», «x von n erledigt», «Bereit zum Start» oder «n Pflichtpunkte offen» und der Balken.
  - Die Punkte mit Haken, «Pflicht» und «Kommt später»; ein frisch erledigter Punkt bekommt den kurzen Haken-Effekt der Vorlage.
  - Darunter «Seite veröffentlichen» (schwarz, sobald bereit) und der Satz, was fehlt.
  - Auf dem Handy oben, mit dem Knopf zum Ein- und Ausklappen.
  - Screenreader hören zu jedem Punkt seinen Stand («Erledigt:», «Offen:», «Kommt später:»).
- **Dialog «Seite veröffentlichen?»:**
  - Adresse, «Live gehen: …», die Zahl der Entwürfe, die unsichtbar bleiben, und «Du kannst die Seite jederzeit wieder offline nehmen.»
  - Ohne zweiten Faktor ein Hinweis und «Zweiten Faktor einrichten» statt «Jetzt veröffentlichen».
- **Nach dem Livegang:**
  - Meldung «Deine Seite ist live.», Ansage «Deine Seite ist jetzt öffentlich.» und der Herzschlag der Wortmarke wie in der Vorlage.
  - Die Kopfleiste zeigt «Öffentlich» mit grünem Punkt.
  - Die Übersicht ersetzt die Checkliste.
- **Kopfleiste:** «Erstellen» tritt zurück, sobald die Seite bereit ist, wie in der Vorlage.
- **Dialog zur Zustimmung:**
  - Er nennt, an wen der Link ging.
  - Nach einem Widerruf, oder wenn noch kein Link verschickt wurde, sagt er das und führt mit «Person angeben» in den Schritt des Onboardings.
- **Dialog «Suchmaschinen»:**
  - Zwei Felder mit dem, was sonst dasteht («Leer lassen, dann steht «Mira Vale – Aera» da.»).
  - Ein zu langer Eintrag zeigt «Höchstens … Zeichen.» sofort und bekommt beim Speichern den Fokus.
- **Seitenfuss:** «Erstellt mit Aera» auf der Seite, in der Fan-Ansicht und auf der Link-Seite; in «Mein Bereich» daneben «Suchmaschinen».
- **Öffentliche Seite** (`app/seite/[adresse]`):
  - Titel, Beschreibung, Canonical, `robots` (`index` nur, wenn live), Open Graph und Twitter-Karte.
  - Das Vorschaubild ist das Titelbild in der Breite 1800 oder sonst das Profilbild.
- **Link-Seite** (`/links`):
  - Titel- und Profilbild, Name, Kurzbeschreibung.
  - Je Angebot eine Zeile: Stufen mit Monatspreis oder «Kostenlos», Produkte mit Preis oder «ab …», «Trinkgeld geben», «Beiträge lesen».
  - Dazu «Ganze Seite ansehen» und «Erstellt mit Aera».
- **`sitemap.xml`:** nur für veröffentlichte Seiten, mit der Seite und der Link-Seite. Beiträge haben keine eigene Adresse, so kann nichts Gesperrtes in die Sitemap geraten.
- **`robots.txt`:** öffnet eine veröffentlichte Seite mit Verweis auf die Sitemap und sperrt alles andere.
- **Texte:** neu `page.launch`, `page.publish`, `page.seo`, `page.links` und `page.madeWith`, in Deutsch und Englisch. Die deutschen Texte der Checkliste, des Dialogs und der Übersicht stammen wörtlich aus der Vorlage.

## Fehler, die beim Prüfen gefunden wurden

1. **Kontrast der Punkte «Kommt später»:**
   - Die Vorlage setzt sie in `#8b8792`; das erreicht auf dem Papierton nicht 4,5 : 1 (axe, WCAG 1.4.3).
   - Sie stehen jetzt in der gedämpften Textfarbe `--muted`; das Abzeichen «Kommt später» unterscheidet sie weiter.
2. **«Kommt später» doppelt angesagt:** Screenreader hörten den Stand vorn und das Abzeichen hinten. Das Abzeichen ist jetzt für Screenreader verborgen.
3. **`robots.txt` und Sitemap im Zwischenspeicher:**
   - Beide waren eine Stunde lang zwischenspeicherbar.
   - So blieb eine frisch veröffentlichte Seite bis zu einer Stunde für Suchmaschinen gesperrt, und eine offline genommene stand noch in der Sitemap.
   - Beide werden jetzt bei jedem Abruf neu gefragt (`no-cache`, beim 404 `no-store`).
4. **Dialog «Suchmaschinen»:** Ein Klick auf «Speichern» mit zu langem Titel tat nichts Sichtbares. Jetzt geht der Fokus an das Feld mit dem Fehler.
5. **CI zu Abschnitt 10** (Lauf 48835867538 auf `c610813`, Ende-zu-Ende fehlgeschlagen; alle anderen Schritte grün):
   - **Fehlgeschlagen:** «Sammlungen und Suche › puts posts in collections …» in WebKit bei 1440 px, zweimal nach 30 Sekunden abgebrochen, an verschiedenen Stellen.
     - Der Test legt drei Beiträge an und geht durch zwei Dialoge, die E-Mail und die Suche. In Chromium braucht er 13 Sekunden, in Firefox 21 und in WebKit bei 390 px 24.
     - Es ist kein Fehler im Produkt, sondern die Grenze von 30 Sekunden. Der Test ist jetzt als langsam markiert (dreifache Zeit).
   - **Wacklig:** «onboarding › goes from the name to the draft» in Firefox bei 390 px. axe fand im Schritt «Aussehen» einen Kontrastfehler, im zweiten Versuch nicht.
     - Wahrscheinlich wurde ein Farbübergang gemessen, der nach dem Wählen von «Kobalt» erst begann.
     - Die axe-Prüfung wartet jetzt zwei Bildaufbauten, bevor sie auf laufende Übergänge prüft. Sie nennt bei einem Befund die betroffenen Elemente, damit ein nächster Fall sich zuordnen lässt.
   - Der im Bericht zu Abschnitt 10 genannte Test «Mein Bereich › edits the page …» lief in WebKit bei 1440 px durch.

## Tests

| Bereich | Neue Tests | Ergebnis |
| --- | --- | --- |
| Regeln `launch.test.ts` (Checkliste als Tabelle: unter 18, mit und ohne Bezahltes, ohne Beiträge, Stufen, Patreon, Kanal) und `page.test.ts` (Suchmaschinen-Texte) | 9 und 1 | Paket domain: 224 von 224 bestanden |
| Datenbank `pages.test.ts`, `onboarding.test.ts` (Stand, Prüfprotokoll, Checks, Widerruf mit Sperre) | 5 | Paket db: 194 von 194 bestanden |
| Zugriffsprüfung `access-control.test.ts`, `resolvers.test.ts` (zahlende Mitglieder, Beiträge auf veröffentlichter und offline genommener Seite) | 7 | Paket access: 43 von 43 bestanden |
| API `launch.test.ts`, Mandantenmatrix | 13; Matrix um die neuen Routen erweitert | API: 391 von 391 bestanden |
| Worker `post-mail.test.ts` | keine neuen; die Tests laufen jetzt mit der echten Zugriffsprüfung auf veröffentlichten Seiten, «sends nothing to fans while the page is a draft» auf einem Entwurf | Worker: 66 von 66 bestanden |
| Web `launch.test.ts`, `seo.test.ts`, `posts.test.ts` | 14, 9 und 1 | Web: 143 von 143 bestanden |

Alle Pakete zusammen (`pnpm turbo run test`): **1241 Tests, alle bestanden** (dazu ui 63, storage 32, cron 26, config 24, email 17, i18n 11, media 7).

Lint (`pnpm turbo run lint`), Prettier und die Typprüfung von Web laufen ohne Befund.

- **Logik der Checkliste als Tabelle** (BAUPLAN-Test): volljährig ohne Bezahltes, mit Trinkgeld, mit bezahlter Stufe, mit bezahltem Beitrag, unter 18 mit und ohne Zustimmung, ohne Beiträge, mit Stufen ohne Vorteile, mit Patreon und als Streamer.
- **Sperre beim Veröffentlichen serverseitig** (BAUPLAN-Test):
  - Ohne bestätigten zweiten Faktor 403.
  - Mit offenem Pflichtpunkt 409 `launch_blocked` und keine Änderung in der Datenbank.
  - Eine Seite mit bezahlten Angeboten bleibt bis Abschnitt 18 offline.
  - Ein Widerruf, der während eines Veröffentlichens kommt, wartet auf die Sperre und nimmt die Seite danach offline (Datenbank).
- **Sitemap und strukturierte Daten enthalten nichts Gesperrtes** (BAUPLAN-Test):
  - Die Sitemap kennt nur die Seite und die Link-Seite und ist für Entwürfe 404.
  - Die strukturierten Daten tragen nur den freien Anriss (Abschnitt 9) und jetzt Beschreibung und Bild der Seite.
  - Die API gibt einem Gast auf einer veröffentlichten Seite den gesperrten Teil nicht aus.
- **Offline nehmen:** sofort und für alle; mit zahlender Mitgliedschaft abgelehnt; eine Treue- oder Gratis-Berechtigung hält die Seite nicht.

**Abdeckung** (Anweisungen / Zweige; Ziel für Zahlungs- und Zugriffslogik mindestens 90 %):

| Paket | Anweisungen | Zweige | Funktionen | Zeilen |
| --- | --- | --- | --- | --- |
| access | 99.39 % | 96.35 % | 100 % | 100 % |
| api | 99.08 % | 95.12 % | 98.96 % | 99.63 % |
| db | 99.03 % | 94.47 % | 99.46 % | 98.89 % |
| domain | 98.77 % | 98.25 % | 98.8 % | 98.94 % |
| worker | 98.29 % | 94.23 % | 95.65 % | 98.43 % |
| cron | 99.38 % | 92.59 % | 100 % | 100 % |

**Ende-zu-Ende** (`apps/web/e2e/veroeffentlichen.spec.ts`, bei 390 und 1440 px), lokal nur Chromium:

1. **Von der Checkliste zur öffentlichen Seite und zurück:**
   - «1 von 3 erledigt», «1 Pflichtpunkt offen», «Seite veröffentlichen» gesperrt und «Es fehlt noch: Ersten Beitrag veröffentlichen.».
   - «Auszahlung einrichten» mit «Kommt später» und ohne Knopf.
   - «Profilbild und Titelbild hochladen» zeigt den Hinweis und gibt dem Titelbild den Fokus.
   - «Ersten Beitrag veröffentlichen» öffnet «Neuer Beitrag». Nach dem Veröffentlichen steht «2 von 3 erledigt» und «Bereit zum Start» da.
   - Ohne zweiten Faktor zeigt der Dialog den Hinweis und «Zweiten Faktor einrichten» (Ziel `/konto/sicherheit`, mit Fokus). «Noch nicht» gibt den Fokus an den Knopf zurück.
   - Mit Authenticator-App: «Jetzt veröffentlichen» mit Fokus, dann «Deine Seite ist live.», «Öffentlich» in der Kopfleiste und die Übersicht mit «–» und dem offenen Punkt.
   - «Link kopieren» meldet «Link kopiert.» oder zeigt den Link.
   - «Seite offline nehmen», dann «Rückgängig».
   - «Erstellt mit Aera» und der Dialog «Suchmaschinen»: zu langer Titel mit Fehler und Fokus, speichern, neu laden, die Werte stehen.
   - Bei 390 px zuerst die Checkliste aufklappen.
2. **Die öffentliche Seite für alle** (nur Chromium, weil nur Chromium Namen unter `localhost` selbst auflöst):
   - Vor dem Veröffentlichen: Seite und Sitemap 404, `robots.txt` sperrt.
   - Danach: Titel und Beschreibung aus dem Dialog, `robots` ohne `noindex`, Canonical, Open Graph, «Erstellt mit Aera» mit Link auf die Plattform.
   - Link-Seite mit «Beiträge lesen» und «Ganze Seite ansehen».
   - Sitemap mit beiden Adressen, `robots.txt` offen mit Sitemap.
   - Offline: Seite, Link-Seite und Sitemap wieder 404.

axe in der Checkliste, im Dialog «Seite veröffentlichen?» mit Hinweis auf den zweiten Faktor, in der Übersicht, im Dialog «Suchmaschinen» mit Fehler, auf der öffentlichen Seite und auf der Link-Seite: keine ernsten oder kritischen Befunde.

**Lauf lokal** (nur Chromium installiert; Firefox und WebKit laufen in der CI):

- **Ganze Suite, 390 und 1440 px:** 102 bestanden, 2 **fehlgeschlagen**.
  - Fehlgeschlagen ist «Mein Bereich › edits the page where it stands and keeps it» bei beiden Breiten.
  - Der Test aus Abschnitt 6 suchte die Adresse auf der ganzen Seite. Jetzt steht sie auch in der Checkliste unter «Seite angelegt», und Playwright fand zwei Stellen. Ein Fehler im Produkt ist das nicht.
  - Der Test sucht die Adresse jetzt in der Adresszeile des Sheets.
- **Danach «Mein Bereich» allein:** 20 von 20 bestanden.
- **«Veröffentlichen»:** 4 von 4 bestanden (zwei Tests, je zwei Breiten). «Sammlungen und Suche» mit der Markierung als langsam ebenfalls 4 von 4.

**CI** (Lauf 48843830170 auf `19ff813`): Job «Lint, types, tests» erfolgreich, mit Formatierung, Lint, Typprüfung, Unit- und Integrationstests, Build, Start der gebauten Dienste und den Ende-zu-Ende-Tests in Chromium, Firefox und WebKit bei 390 und 1440 px.

## Ansichten im Browser (390 und 1440 px)

Die Bilder liegen in `docs/berichte/bilder/11-veroeffentlichen/`. Neu erzeugen mit `pnpm --filter @aera/web report:photos veroeffentlichen`.

| Ansicht | Bilder |
| --- | --- |
| «Mein Bereich» mit Checkliste, neben der Vorlage | `mein-bereich-1440-vorlage-aera.jpg`, `mein-bereich-390-…` |
| Checkliste der Beispielseite, neben der Vorlage | `checkliste-1440-vorlage-aera.jpg`, `checkliste-390-…` |
| Checkliste bereit zum Start | `checkliste-bereit-1440-aera.jpg`, `checkliste-bereit-390-aera.jpg` |
| Checkliste unter 18 | `checkliste-unter-18-1440-aera.jpg`, `checkliste-unter-18-390-aera.jpg` |
| Dialog «Seite veröffentlichen?», neben der Vorlage | `veroeffentlichen-dialog-1440-vorlage-aera.jpg`, `veroeffentlichen-dialog-390-…` |
| Dialog ohne zweiten Faktor (nur Aera, F-07) | `veroeffentlichen-zweiter-faktor-1440-aera.jpg`, `…-390-aera.jpg` |
| Übersicht nach dem Livegang, neben der Vorlage | `uebersicht-1440-vorlage-aera.jpg`, `uebersicht-390-…` |
| Dialog zur Zustimmung (F-06) | `zustimmung-dialog-1440-aera.jpg`, `zustimmung-dialog-390-aera.jpg` |
| Seitenfuss mit «Suchmaschinen» | `seitenfuss-1440-aera.jpg`, `seitenfuss-390-aera.jpg` |
| Dialog «Suchmaschinen» (F-06) | `suchmaschinen-dialog-1440-aera.jpg`, `suchmaschinen-dialog-390-aera.jpg` |
| Link-Seite (F-06) | `link-seite-1440-aera.jpg`, `link-seite-390-aera.jpg` |
| Veröffentlichte Seite für Fans | `seite-live-1440-aera.jpg`, `seite-live-390-aera.jpg` |

- **Checkliste:** Titel, Fortschritt, Balken, Punkte mit Kreis und Haken, Abzeichen «Pflicht», Pfeile, gesperrter Knopf und der Satz darunter stimmen mit der Vorlage überein, bei 1440 px rechts und bei 390 px oben mit dem Knopf zum Ein- und Ausklappen.
- **Dialog «Seite veröffentlichen?» und Übersicht:** gleicher Aufbau, gleiche Texte, gleiche Abstände.
- **Link-Seite, Dialoge «Suchmaschinen» und zur Zustimmung, Hinweis auf den zweiten Faktor:** aus Dialog, Feldern, Karten und Knöpfen der Vorlagen gebaut (F-06).

**Beim Prüfen behoben:**

- Bei 1440 px war im Bild der untere Teil der Checkliste weiss, bei 390 px lag die feste Leiste «Seite / Studio / Als Fan» über ihr. Beides lag am Fotoskript, das klebende Elemente höher als das Fenster aufnahm. Es macht das Fenster für diese Bilder jetzt hoch genug. Das Produkt war nicht betroffen.
- Die Punkte «Kommt später» und ihr Kontrast, siehe «Fehler» Punkt 1.

**Abweichungen, alle beabsichtigt:**

1. **«1 von 4 erledigt» statt «2 von 5»:** Die Auszahlung steht als «Kommt später» da und zählt nicht, bis Abschnitt 18 sie bedienbar macht. Sie trägt «Pflicht» und «Kommt später» zugleich, wo sie Pflicht ist.
2. **Aussehen offen:** Die Beispielseite der Vorlage hat Bilder; in Aera ist der Punkt erledigt, sobald es ein Profil- oder Titelbild gibt.
3. **Übersicht ohne Beispieldaten:** Umsatz und neue Mitglieder zeigen «–» (für Screenreader «Noch keine Zahlen»), und die Zeile «Umsatz und Mitglieder sind Beispieldaten.» mit «Studio öffnen» fehlt. Das Studio kommt mit Abschnitt 23.
4. **Lange Adressen:** Die Testadressen haben eine Endung wie `-v969gf.aera.localhost`. In der Übersicht wird die Adresse mit «…» gekürzt, im Dialog bricht sie um.
5. **Kein Hinweis «Das ist eine Beispielseite»:** Den gibt es nur im Prototyp.
6. **Seitenfuss:** «Erstellt mit Aera» und «Suchmaschinen» stehen unter dem Sheet; die Vorlage hat dort nur den Satz des Prototyps zur Speicherung im Browser.
7. **«Mitglied werden»** bleibt auf der veröffentlichten Seite an der Follower-Stufe deaktiviert, bis F-41 beantwortet ist, und an bezahlten Stufen bis Abschnitt 19.

**Beobachtung, auch in der Vorlage:** Bei 1440 × 900 ist die klebende Checkliste (Vorlage etwa 865 px, Aera etwa 920 px mit «Kommt später») höher als das Fenster. Der Knopf «Seite veröffentlichen» erscheint erst, wenn man ans Ende der Seite scrollt. Geändert ist das nicht, weil die Vorlage es so zeigt. Wird es zum Problem, kann die Liste in sich scrollen.

### Neue Texte (F-06)

Jeweils Deutsch und Englisch. Die übrigen deutschen Texte des Abschnitts stehen wörtlich in der Vorlage.

| Schlüssel | Deutsch |
| --- | --- |
| `page.launch.isDone`, `isOpen`, `isLater` (nur für Screenreader) | Erledigt: / Offen: / Kommt später: |
| `page.launch.tasks.payoutSubMinor` | Mit Identitätsprüfung. Läuft über deine erziehungsberechtigte Person. |
| `page.launch.tasks.consentRevokedSub`, `consentAgainSub` | Widerrufen am {date}. Gib die Person noch einmal an, damit sie einen neuen Link bekommt. / Gib die Person noch einmal an, damit sie einen Link bekommt. |
| `page.launch.consentDialog.revoked`, `nobody`, `again` | {name} hat die Zustimmung am {date} widerrufen. … / Du bist unter 18. Eine erziehungsberechtigte Person muss zustimmen, bevor deine Seite öffentlich wird. … / Person angeben |
| `page.launch.secondFactor`, `secondFactorAction` | Zum Veröffentlichen brauchst du einen zweiten Faktor. Richte einen Passkey oder eine Authenticator-App ein. / Zweiten Faktor einrichten |
| `page.launch.membersActive` | Solange Fans für eine Mitgliedschaft zahlen, bleibt deine Seite online. |
| `page.seo` | `title` Suchmaschinen; `lede` So erscheint deine Seite in Suchergebnissen und in Link-Vorschauen.; `titleLabel` Titel; `titleHint` Leer lassen, dann steht «{title}» da.; `descriptionLabel` Beschreibung; `descriptionHint` Leer lassen, dann steht deine Kurzbeschreibung da.; `descriptionHintEmpty` Ein, zwei Sätze, was Fans bei dir erwartet.; `tooLong` Höchstens {max} Zeichen.; `save` Speichern |
| `page.links` | `metaTitle` {name} – Links; `label` Angebote von {name}; `posts` Beiträge lesen; `toPage` Ganze Seite ansehen |
| `page.madeWith` | Erstellt mit Aera |

## Entscheidungen in diesem Abschnitt

Keine davon greift einer offenen Frage vor; jede lässt sich ändern.

- **Grenzen für Suchmaschinen:** Titel 70 und Beschreibung 160 Zeichen, so viel wie Suchmaschinen üblicherweise zeigen. Die PRD nennt keine Zahlen.
- **Leer heisst Standard:** Ohne eigenen Titel steht «Name – Aera» da, ohne eigene Beschreibung die Kurzbeschreibung der Seite.
- **Vorschaubild:** das Titelbild, sonst das Profilbild; ohne beides keines. Eine eigene Wahl des Bildes gibt es nicht, weil keine Vorlage sie zeigt.
- **Link-Seite unter `/links`** der eigenen Adresse. Sie zeigt nur, was auch die Seite zeigt, in derselben Reihenfolge; Beiträge nur, wenn Fans welche sehen.
- **Sitemap ohne Beiträge:** Beiträge haben keine eigene Adresse. Bekommen sie eine, kommen sie mit ihren Regeln in die Sitemap.
- **Zahlende Mitglieder** zählen nach Abo, Kauf und Geschenk. Eine Mitgliedschaft aus Treue oder von Hand hält eine Seite nicht online (bis F-13).
- **Widerruf und Veröffentlichen nehmen dieselbe Sperre**, damit eine Seite nie auf eine Zustimmung hin live geht, die im selben Moment widerrufen wird.
- **Sitemap und `robots.txt` nicht zwischenspeichern:** Beide sind klein, und ihr Stand ändert sich mit jedem Veröffentlichen und Offline-Nehmen.

## Was offen bleibt

- **F-12 (Pro-Tarif):** offen; «Erstellt mit Aera» steht ohne Schalter auf jeder Seite.
- **F-13 (Offline nehmen bei laufenden Mitgliedschaften):** offen; gebraucht vor Abschnitt 19. Bis dahin lehnt der Server das Offline-Nehmen mit zahlenden Mitgliedern ab.
- **F-48 (Kurzlinks und Herkunftsmessung, W-3):** neu und offen; gebraucht vor Abschnitt 19.
- **Auszahlung:** Der Punkt wird mit Abschnitt 18 bedienbar. Erst dann gehen Seiten mit bezahlten Angeboten und Seiten von Creatorn unter 18 live.
- **Zahlen der Übersicht:** Umsatz und neue Mitglieder füllen sich mit den Abschnitten 19 und 23.
- **Patreon und Kanal:** «Kommt später» bis zu den Abschnitten 26 und 25.
