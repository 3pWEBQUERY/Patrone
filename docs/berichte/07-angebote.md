# Baubericht Abschnitt 7: Angebote ohne Zahlung

**Datum:** 11.12.2026
**Stand:** gebaut, lokal und in CI geprüft. Kein Haltepunkt; weiter mit Abschnitt 8.

## Kurz

- **Stufen** werden in «Mein Bereich» angelegt, bearbeitet und gelöscht (mit «Rückgängig»), wie in der Vorlage: Name, Preis im Monat, bis 8 Vorteile (E-1).
  - Unter «Weitere Einstellungen» (F-06) gibt es den Preis im Jahr, die Höchstzahl Mitglieder und die kostenlose Follower-Stufe (E-2).
- **Produkte** werden wie in der Vorlage angelegt: Name, Preis, Beschreibung, Datei (E-6).
  - Ein Produkt kann eine Datei, ein Dateipaket (bis 20 Dateien) oder Lizenzschlüssel enthalten.
  - Unter «Weitere Einstellungen» lässt sich die freie Preiswahl mit Mindestpreis und Vorschlag einstellen (E-4, E-5).
  - Die Dateien gehen sofort in den Speicher, der Worker aus Abschnitt 4 prüft sie, und die Karte zeigt «Wird geprüft …», bis er fertig ist.
- **Preise je Währung nach F-10:**
  - Der Creator wählt die Hauptwährung, Startwert CHF (F-39 offen).
  - Für die anderen Währungen schlägt Aera Beträge nach dem Referenzkurs der EZB vor, gerundet auf 0.05 CHF und 0.01 EUR und USD. Jeder Betrag lässt sich überschreiben oder leeren.
  - Ein neuer Preis gilt ab sofort; der alte bleibt für bisherige Käufer gespeichert (V-7).
- **Fans** sehen Stufen und Produkte in der Hauptwährung und können über «Preise in» umstellen (F-10, F-39).
  - «Mitglied werden» und «Kaufen» sind deaktiviert, bis es den Checkout gibt (Abschnitt 19 und 20).
- **Trinkgeld** folgt der Hauptwährung (F-40 offen): Wechselt sie, gilt dasselbe Set in der neuen Währung.
- **Menü «Erstellen»:** Stufe und Produkt öffnen jetzt ihr Formular.
- **Zugriffsprüfung:** Resolver für Stufen und Produkte in `canAccess` (Regel 1). Die Dateien eines Produkts bekommt nur, wer das Produkt haben darf.
- **Cron:** Der neue Job `exchange-rates` speichert die Tageskurse der EZB.

## Was gebaut ist

### Regeln (`packages/domain/src/offers/`)

- **`prices.ts`:**
  - Preisgrenzen 1 bis 999 in jeder Währung.
  - Schritt 0.05 in CHF, 0.01 sonst.
  - Lesen der Eingabe wie in der Vorlage («5», «7.50», «7,50»).
  - Umrechnung über den Euro mit ganzzahligen Kursen (Millionstel, `bigint`), gerundet auf den Schritt der Zielwährung und in die Grenzen gelegt (Regel 3, keine Kommazahlen).
  - `priceFor` wählt den Preis in der gewünschten Währung oder sonst den in der Hauptwährung.
- **`catalog.ts`:**
  - **Stufen:** Name höchstens 40 Zeichen (Vorlage); Vorteile eine pro Zeile, höchstens 8 (Vorlage) mit zusammen höchstens 600 Zeichen; Höchstzahl Mitglieder 1 bis 1 000 000.
  - **Produkte:** Name höchstens 80, Beschreibung höchstens 400 Zeichen (Vorlage); höchstens 20 Dateien.
  - **Lizenzschlüssel:** einer pro Zeile, je höchstens 200 Zeichen, höchstens 1000, keiner doppelt.
  - Die Art eines Produkts (Datei, Paket, Lizenzschlüssel) folgt aus seinem Inhalt.
- **`creator/offer.ts`:** Die Trinkgeld-Sets gibt es in jeder Währung (`tipSetAmounts`), und zu gespeicherten Beträgen findet `tipSetOf` das Set wieder.

### Datenmodell (`packages/db`, Migration `20261211140000_angebote`)

- **Neue Tabellen:**
  - `products`.
  - `product_files`: Dateien aus `media` mit dem Zweck «Datei»; ein Trigger weist andere Zwecke ab.
  - `license_keys`.
  - `exchange_rates`: je Tag und Währung ein Kurs, unveränderlich, durch einen Trigger geschützt.
- **Erweitert:**
  - `creators.currency`, die Hauptwährung.
  - `tiers.benefits`, `tiers.seat_limit` und `tiers.kind` (bezahlt oder kostenlos). Die Art lässt sich nicht nachträglich ändern (Trigger), und eine kostenlose Stufe hat keine Preise.
  - `prices` gehört jetzt entweder einer Stufe (mit Intervall) oder einem Produkt (ohne Intervall), hat die Art fest oder frei (mit Vorschlag) und merkt sich, ob der Betrag ein Umrechnungsvorschlag war.
- **Unveränderliche Preise:** Ein Preis lässt sich nicht ändern (Trigger AE009 aus Abschnitt 5).
  - `syncPrices` setzt bei einer Änderung das Ende des alten Preises und legt einen neuen an.
  - Unveränderte Preise bleiben dieselben Zeilen.
- **Papierkorb:** Gelöschte Stufen und Produkte bekommen `deleted_at`. «Rückgängig» holt sie zurück, und der Cron-Job aus Abschnitt 4 leert den Papierkorb auch für `tiers` und `products`.
- **Prüfungen in der Datenbank:** Längen, Anzahl der Vorteile, Höchstzahl, Währungscodes, Kurs grösser als null.
- **Mandantentrennung:** Alle neuen Creator-Tabellen laufen über `forCreator` (Regel 4). Fremdschlüssel führen immer `creator_id` mit, so dass keine Zeile auf die eines anderen Creators zeigen kann.

### API (`apps/api/src/routes/offers.ts`, `src/offers.ts`)

| Route | Was |
| --- | --- |
| `PUT /v1/creators/:creatorId/currency` | Hauptwährung; das Trinkgeld folgt |
| `POST /v1/creators/:creatorId/tiers` | Neue Stufe |
| `PUT /v1/creators/:creatorId/tiers/:tierId` | Stufe ändern |
| `DELETE /v1/creators/:creatorId/tiers/:tierId` | In den Papierkorb |
| `POST /v1/creators/:creatorId/tiers/:tierId/restore` | «Rückgängig» |
| dieselben vier Routen unter `/products` | für Produkte |

- **Wer:** nur das Team des Creators.
- **Antwort:** jeweils die Ansicht des Editors, mit Stufen, Produkten, Kursen und Einstellungen.
- **Seite für Fans** (`GET /v1/pages/:adresse`): enthält jetzt Stufen und Produkte. Von Dateien nur Name und Grösse, und nur von geprüften; nie Lizenzschlüssel, Links zu Dateien, die Höchstzahl Mitglieder oder die Markierung «umgerechnet».
- **Fehler:**
  - `free_tier_exists`: Es gibt höchstens eine kostenlose Stufe.
  - `file_unavailable`: Die Datei gehört nicht dem Creator, ist gelöscht oder wurde abgewiesen.
  - `onboarding_open`: Die Hauptwährung lässt sich erst nach dem Onboarding ändern; das Onboarding bietet seine erste Stufe in CHF an, wie die Vorlage.
  - `currency_unknown`.
- **Zugriff (Regel 1):**
  - Die Resolver `tier` und `product` sind in `canAccess` eingetragen.
  - `productFileHolders` sagt der Medienprüfung aus Abschnitt 4, dass die Dateien eines Produkts nur bekommt, wer das Produkt haben darf. Bis Abschnitt 19 ist das nur das Team.
- **Onboarding:** Es zeigt seine Stufe so, wie sie in «Mein Bereich» inzwischen steht. Wurde sie gelöscht, zeigt es kein Angebot mehr, statt zu scheitern.
- **Mandantenmatrix:** Alle neuen Routen stehen darin. Ein fremder Creator liest, ändert, löscht und holt nichts zurück, und die Daten bleiben dabei unverändert.

### Cron: Referenzkurse (`apps/cron/src/exchange-rates.ts`)

- Der Job `exchange-rates` liest `eurofxref-daily.xml` der EZB von `EXCHANGE_RATES_URL` (neu in `.env.example`) und speichert die Kurse des Tages.
- Eine Datei ohne Tag, ohne Kurs oder mit einem ungültigen Kurs wird ganz abgewiesen; dann gilt der letzte gute Tag weiter.
- Läuft täglich; den Zeitplan setzt der Cron-Dienst auf Railway (Abschnitt 29).
- **Nicht gegen die echte EZB geprüft:** Der Host ist in dieser Umgebung gesperrt. Die Tests beantworten die Abrufe selbst, mit einer Datei im Format der EZB. Bis der Job einmal gelaufen ist, zeigt das Formular «Noch kein Referenzkurs vorhanden …» und schlägt nichts vor.

### Web (`apps/web/src/components/page/`)

- **`OfferDialogs.tsx`:** die Formulare «Neue Stufe», «Stufe bearbeiten», «Neues Produkt» und «Produkt bearbeiten».
  - Felder, Texte, Fehlermeldungen und Fokus wie in der Vorlage: Beim Speichern springt der Fokus auf das erste falsche Feld. Danach folgen die Meldungen dem, was getippt wird.
  - «Weitere Einstellungen» ist zugeklappt. Liegt das erste falsche Feld darin, klappt es auf.
  - Löschen wie in der Vorlage: «Löschen», dann «Wirklich löschen?» mit «Ja, löschen» und «Abbrechen». Danach steht der Fokus auf «Stufe hinzufügen» oder «Produkt anlegen», und die Meldung bietet «Rückgängig».
  - Dateien: Auswahl mehrerer Dateien, Fortschritt «Wird hochgeladen …» und «Wird geprüft …», Entfernen je Datei. Zu grosse Dateien werden vor dem Hochladen abgewiesen.
- **`OfferCards.tsx`:** die Karten von Stufe und Produkt für den Editor und für Fans, und die Auswahl «Preise in».
- **`offers.ts`:** reine Helfer für den Zustand der Formulare, die Umrechnung beim Tippen und die Preise für Fans. Felder in anderen Währungen folgen dem Vorschlag, bis der Creator sie selbst ändert.
- **`MyArea.tsx`:** Speichern über die Warteschlange aus Abschnitt 6. Wechselt im Formular die Hauptwährung, wird sie zuerst gespeichert, und die Meldung sagt es: «Produkt gespeichert. Deine Hauptwährung ist jetzt EUR.»
- **`FanPage.tsx`:** Fans sehen Mitgliedschaft und Shop mit der Auswahl «Preise in», sobald es mehr als eine Währung gibt. Die Komponente ist jetzt eine Client-Komponente; die öffentliche Seite rendert sie weiter auf dem Server.
- **Paket `ui`:** `TextField` hat einen Zusatz hinter dem Feld («im Monat»), den Screenreader mit dem Feld vorlesen.

## Tests

| Bereich | Neue Tests | Ergebnis |
| --- | --- | --- |
| Regeln `offers.test.ts` und Trinkgeld | 24, dazu Trinkgeld in `creator.test.ts` | bestanden (Paket domain: 147) |
| Datenbank `offers.test.ts` | 24 | bestanden (Paket db: 143) |
| API `offers.test.ts` und Mandantenmatrix | 22, Matrix erweitert | bestanden (API: 305) |
| Cron `exchange-rates.test.ts` | 8 | bestanden (Cron: 25) |
| Web `offers.test.ts` | 28 | bestanden (Web: 73) |
| Paket ui, Zusatz am Feld | 1 | bestanden (ui: 63) |
| Übersetzungen | – | bestanden (11) |

- **Preisregeln:** Grenzen, Schritte und Rundung in allen drei Währungen, auch als Eigenschaftstests über alle Beträge (fast-check). Ein Vorschlag liegt immer in den Grenzen.
- **Versionierung:** Ein geänderter Preis beendet den alten und legt einen neuen an; ein unveränderter bleibt dieselbe Zeile. Die Datenbank weist jede direkte Änderung eines Preises ab.

**Abdeckung der API:**

| | Anweisungen | Zweige | Funktionen | Zeilen |
| --- | --- | --- | --- | --- |
| ganze API | 98.97 % | 95.58 % | 98.44 % | 99.53 % |
| `routes/offers.ts` | 99.47 % | 94.87 % | 94.87 % | – |
| `offers.ts` (Ansichten, Resolver) | 100 % | 92.22 % | 100 % | – |
| `access/access-control.ts` | 100 % | 97.91 % | 100 % | – |

Cron `exchange-rates.ts`: 100 % der Zeilen, 84.61 % der Zweige.

**Ende-zu-Ende** (`apps/web/e2e/mein-bereich.spec.ts`, bei 390 und 1440 px), lokal nur Chromium:

1. **Stufen anlegen, ändern, löschen und zurückholen:**
   - Prüfungen der Vorlage: Name fehlt, «fünf», 1000, dann 12.50.
   - Vorteile; Speichern mit Meldung und Fokus.
   - Preis im Jahr und Höchstzahl unter «Weitere Einstellungen».
   - Kostenlose Stufe; eine zweite wird abgewiesen.
   - Löschen mit Nachfrage, «Rückgängig», Neuladen.
   - Fan-Ansicht mit «Kostenlos» und deaktiviertem «Mitglied werden».
2. **Eine Datei verkaufen und die Hauptwährung wechseln:**
   - Ein echtes PDF hochladen; der Worker prüft es.
   - Freie Preiswahl, Vorschlag unter dem Mindestpreis wird abgewiesen.
   - Lizenzschlüssel.
   - Wechsel nach EUR mit Meldung; die Stufe aus dem Onboarding zeigt «Noch kein Preis in EUR.».
   - Fans sehen «ab EUR 5» und «Mit Lizenzschlüssel», aber keinen Schlüssel.
   - Löschen und «Rückgängig» behalten die Datei.
3. **Menü «Erstellen»:** Stufe und Produkt öffnen ihr Formular; Escape gibt den Fokus an «Erstellen» zurück.

axe in beiden Formularen: keine ernsten oder kritischen Befunde.

- **Ergebnisse:** ganze Suite in Chromium: 78 bestanden (390 und 1440 px). Firefox und WebKit laufen in CI.
- **Weitere Prüfungen:** Formatierung, Lint und Typen über das ganze Repository sind sauber.
- **CI:** Lauf 48787989254 zu `4832273` (mit der Korrektur unten, Punkt 4) ist bestanden, mit Firefox und WebKit. Der Lauf zu `e3568ab` wurde vom nächsten Push abgebrochen.
- **Nach dem Neustart der Docker-Umgebung:** Die Tests des Pakets `storage` liefen lokal noch einmal, auch der gleichzeitige Anlegeversuch: 32 bestanden.

## Ansichten im Browser (390 und 1440 px)

Die Vergleichsbilder liegen in `docs/berichte/bilder/07-angebote/`, links jeweils die Vorlage, rechts Aera, mit den Werten der Beispielseite der Vorlage. Neu erzeugen mit `pnpm --filter @aera/web report:photos angebote`.

| Ansicht | Bilder |
| --- | --- |
| Mitgliedschaft im Editor | `mitgliedschaft-1440-vorlage-aera.jpg`, `mitgliedschaft-390-…` |
| «Neue Stufe» | `stufe-neu-1440-…`, `stufe-neu-390-…` |
| «Neue Stufe» mit Fehlern | `stufe-fehler-1440-…`, `stufe-fehler-390-…` |
| Nach dem Speichern | `stufe-gespeichert-1440-…`, `stufe-gespeichert-390-…` |
| Shop leer | `shop-leer-1440-…`, `shop-leer-390-…` |
| «Neues Produkt» | `produkt-neu-1440-…`, `produkt-neu-390-…` |
| «Neues Produkt» mit Datei | `produkt-datei-1440-…`, `produkt-datei-390-…` |
| Shop mit Produkt | `shop-1440-…`, `shop-390-…` |
| Shop für Fans | `fan-shop-1440-…`, `fan-shop-390-…` |
| Stufe, «Weitere Einstellungen» (nur Aera, F-06) | `stufe-weitere-1440-aera.jpg`, `stufe-weitere-390-aera.jpg` |
| Produkt, «Weitere Einstellungen» (nur Aera, F-06) | `produkt-weitere-1440-aera.jpg`, `produkt-weitere-390-aera.jpg` |
| Mitgliedschaft für Fans in EUR (nur Aera, F-10) | `fan-waehrung-1440-aera.jpg`, `fan-waehrung-390-aera.jpg` |

Karten, Formulare, Felder mit «CHF» davor und «im Monat» dahinter, Fehlermeldungen, Leerzustände und «Stufe hinzufügen» und «Produkt hinzufügen» stimmen in Aufbau, Abständen und Texten mit der Vorlage überein.

Die Bilder zu «Weitere Einstellungen» zeigen das Formular so weit, wie es ins Fenster passt; darunter lässt es sich scrollen.

**Abweichungen, alle beabsichtigt:**

1. **«Weitere Einstellungen»** unter den Feldern der Vorlage (F-06). Zugeklappt sieht das Formular aus wie in der Vorlage, nur mit dieser einen Zeile mehr.
2. **Dateien:** Die Vorlage hat eine Datei, deren Name neben «Datei wählen» steht. Aera nimmt mehrere (E-6, Dateipaket): Sie stehen als Liste über «Datei wählen», jede mit «entfernen». Der Hinweis der Vorlage «In dieser Vorschau merken wir uns nur Name und Grösse der Datei.» gehört zum Prototyp und fehlt.
3. **«Mitglied werden» und «Kaufen»** sind für Fans deaktiviert, bis Abschnitt 19 und 20 den Checkout bauen. In der Vorlage zeigen sie nur einen Hinweis; das übernimmt das Produkt nicht.
4. **Preise in anderen Währungen:** Ohne Preis in der gewählten Währung sehen Fans den Preis in der Hauptwährung (in `fan-waehrung` der «Studio-Pass» in CHF).
5. **Studio, Bereich «Angebote»:** kommt mit dem Studio in Abschnitt 12 (im Bauplan nachgetragen).
6. **Domain:** wie in Abschnitt 6 die eingestellte Domain statt `aera.example`.

### Neue Texte (F-06)

Alle anderen Texte der Formulare und Karten stammen aus der Vorlage. Neu sind, jeweils Deutsch und Englisch, im Namensraum `offers`:

| Schlüssel | Deutsch |
| --- | --- |
| `perYear`, `yearPrice`, `yearPriceHint` | im Jahr / Preis im Jahr / Leer lassen, wenn es nur den Monatspreis gibt. |
| `seatLimit`, `seatLimitHint`, `seatLimitCard` | Höchstzahl Mitglieder / Leer lassen, wenn es keine Grenze gibt. / Höchstens {count} Mitglieder |
| `freeTier`, `freeTierText`, `free` | Kostenlose Stufe / Für Fans, die dir folgen, ohne zu zahlen. Es gibt eine davon. / Kostenlos |
| `more` | Weitere Einstellungen |
| `mainCurrency`, `mainCurrencyHint`, `mainCurrencySaved` | Hauptwährung / Gilt für alle Stufen, Produkte und das Trinkgeld. Preise tippst du in dieser Währung ein. / Deine Hauptwährung ist jetzt {currency}. |
| `otherCurrencies`, `ratesHint`, `noRates` | Preise in anderen Währungen / Umgerechnet zum Referenzkurs der Europäischen Zentralbank vom {date}. … / Noch kein Referenzkurs vorhanden. … |
| `monthIn`, `yearIn`, `priceIn`, `minimumIn`, `suggestedIn` | Monatspreis in {currency} / Jahrespreis in … / Preis in … / Mindestpreis in … / Vorschlag in … |
| `flexible`, `flexibleText`, `minimum`, `suggested`, `priceFrom` | Fans wählen den Preis / Fans zahlen mindestens den Mindestpreis und sehen deinen Vorschlag. / Mindestpreis / Vorschlag / ab {price} |
| `licenseKeys`, `licenseKeysHint`, `licenseKeyCount`, `withLicenseKey` | Lizenzschlüssel / Ein Schlüssel pro Zeile. Jeder Kauf bekommt einen davon. / {count} Lizenzschlüssel / Mit Lizenzschlüssel |
| `removeFile`, `uploading`, `checking`, `rejected`, `filesSummary` | {name} entfernen / Wird hochgeladen … / Wird geprüft … / Nicht angenommen / {count} Dateien, {size} |
| `orPerYear`, `noMainPrice`, `fanCurrency` | oder {price} im Jahr / Noch kein Preis in {currency}. / Preise in |
| `errors.*` (neu) | Der Name hat höchstens {max} Zeichen. / Der Vorschlag darf nicht unter dem Mindestpreis liegen. / Die Vorteile haben zusammen höchstens {max} Zeichen. / Höchstens {max} Vorteile. / Gib eine ganze Zahl ein, zum Beispiel 50. / Die kleinste Zahl ist 1. / Die grösste Zahl ist {max}. / Die Beschreibung hat höchstens {max} Zeichen. / Höchstens {max} Schlüssel. / Ein Schlüssel hat höchstens {max} Zeichen. / Es gibt schon eine kostenlose Stufe. / Eine Datei ist nicht mehr verfügbar. Lade sie noch einmal hoch. / Die Datei ist grösser als {size}. Nimm eine kleinere Datei. / Diese Datei können wir nicht verwenden. Versuch es mit einer anderen. / Höchstens {max} Dateien je Produkt. |

`errors.priceInvalid`, `priceTooLow` und `priceTooHigh` sind die Texte der Vorlage, mit Währung: «Gib einen Betrag in Euro ein, …», «Der höchste Preis ist EUR 999.».

## Entscheidungen in diesem Abschnitt

Keine davon greift einer offenen Frage vor; jede lässt sich ändern.

- **Hauptwährung:** gilt für den ganzen Creator, nicht je Angebot. Die Preise in anderen Währungen hängen am Angebot. Ein geleertes Feld heisst: kein Preis in dieser Währung, Fans sehen dort die Hauptwährung.
- **Nach einem Wechsel der Hauptwährung** zeigen Stufen und Produkte ohne Preis in der neuen Währung im Editor «Noch kein Preis in X.». Beim nächsten Öffnen schlägt das Formular Beträge vor, sobald es Kurse gibt. Nichts wird ohne den Creator umgerechnet und gespeichert.
- **Der Jahrespreis in anderen Währungen** zählt nur, wenn es einen Jahrespreis in der Hauptwährung gibt. Fans sehen ihn nur in derselben Währung wie den Monatspreis.
- **Hochgeladene, nicht gespeicherte Dateien** bleiben in der Mediathek des Creators. Der Cron-Job aus Abschnitt 4 räumt nur unfertige Uploads weg.
- **Dateitypen:** Die Auswahl schränkt die Typen noch nicht ein (`accept` fehlt), solange F-36 offen ist; der Worker prüft jede Datei.
- **Die Follower-Stufe** pflegt der Creator wie jede Stufe. Beitreten kommt mit F-41 (Vorschlag: Abschnitt 10).

## Unterwegs gefunden und behoben

1. **Fehlermeldungen beim Tippen:** Waren nach dem ersten Speichern alle Felder einmal richtig, zeigte ein neuer Fehler erst beim nächsten Speichern eine Meldung. Jetzt folgen die Meldungen dem Tippen, sobald einmal gespeichert wurde. Gefunden vom Ende-zu-Ende-Test.
2. **Öffentliche Seite mit Status 500:** `FanPage` hält jetzt die gewählte Währung und braucht dafür `'use client'`. Der Test «shows the draft only to its team» hat das gefunden.
3. **Doppelte Meldung im Test:** «Gespeichert» passte auch auf «Stufe gespeichert.»; der Test sucht jetzt genau «Gespeichert».
4. **Wettlauf beim Anlegen eines Buckets:** Der CI-Lauf zum Nachtrag von Abschnitt 6 (`624c881`) scheiterte im Paket `storage`. Zwei Testdateien legten gleichzeitig denselben Test-Bucket an; beide sahen «nicht vorhanden», und die zweite bekam `BucketAlreadyOwnedByYou`. Das kann auch beim Einrichten der Umgebung geschehen. `prepareBucket` nimmt einen Bucket, den dasselbe Konto inzwischen angelegt hat, jetzt als vorhanden; einen fremden Bucket weist es weiter ab. Neu sind zwei Tests mit nachgebildetem Speicher (lokal bestanden) und ein Test, der denselben Bucket zweimal gleichzeitig anlegt (in CI bestanden, nach dem Neustart der Docker-Umgebung auch lokal).
5. **Onboarding nach dem Löschen seiner Stufe:** Seit Stufen in «Mein Bereich» gelöscht und ihre Preise geändert werden können, wäre die Ansicht des Onboardings ohne die Stufe oder ohne ihren CHF-Preis gescheitert. Jetzt zeigt sie die Stufe, wie sie ist, oder kein Angebot.

## Offen

- **F-39** (Land und Währung): Bis zur Antwort startet die Hauptwährung bei CHF, und Fans sehen die Hauptwährung, mit der Auswahl «Preise in».
- **F-40** (Trinkgeld in EUR und USD): Trinkgeld folgt der Hauptwährung.
- **F-41** (Follower beitreten): Die Stufe lässt sich pflegen, Fans sehen «Kostenlos» und ein deaktiviertes «Mitglied werden».
- **F-36** (Dateitypen): keine Einschränkung in der Auswahl.
- **Die Docker-Umgebung wurde während des Abschnitts beendet** (Zeitgrenze des Hintergrunddiensts). Alle Tests oben liefen davor; die Vergleichsbilder auch. Sie läuft wieder, und CI hat alles bestanden (siehe «Tests»).
- **Schon im Bauplan, Abschnitt 8:** Wird die letzte Stufe gelöscht, werden Beiträge für Mitglieder wieder zum Entwurf (Regel aus dem Prototyp). Das braucht die Beiträge und kommt deshalb dort.
- **Nachgetragen im Bauplan:**
  - Abschnitt 10: Beitreten und Austreten bei der Follower-Stufe (F-41).
  - Abschnitt 12: Studio, Bereich «Angebote».
  - Abschnitt 19: Produkte ohne Datei und ohne Schlüssel sind nicht kaufbar; ein Schlüssel je Kauf; der Papierkorb löscht nichts, was verkauft wurde.
  - Abschnitt 20: Die Höchstzahl Mitglieder wird beim Abschluss durchgesetzt, mit Anzeige der freien Plätze; was beim Löschen einer Stufe mit Mitgliedern geschieht.
