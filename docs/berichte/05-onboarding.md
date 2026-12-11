# Baubericht Abschnitt 5: Onboarding

**Datum:** 11.12.2026
**Stand:** gebaut und geprüft. Kein Haltepunkt; weiter mit Abschnitt 6.

## Kurz

- **Das Onboarding läuft von Anfang bis Ende wie in der Vorlage.** Die Schritte sind Name und Adresse, bei Bedarf die Zustimmung, Creator-Typ, Bereiche, Aussehen, erstes Angebot und Fertig. Daneben steht die Bühnenvorschau, darüber die Speicher- und die Fortschrittsanzeige. Jeder Schritt hat eine eigene Adresse (`/start/name`, `/start/zustimmung`, `/start/typ`, `/start/bereiche`, `/start/aussehen`, `/start/angebot`, `/start/fertig`).
- **Alles liegt auf dem Server (ON-7).** «Weiter» speichert den Schritt und geht weiter. Bereiche, Aussehen und Angebot speichern ausserdem schon während der Eingabe. Zurück verliert nichts, und auf einem zweiten Gerät geht es dort weiter, wo die Person aufgehört hat.
- **Schritt 1 eröffnet den Creator.** Ab dann ist die Adresse reserviert, und die Seite existiert als Entwurf, den nur ihr Inhaber sieht (S-1).
- **Unter 18 (ON-9, F-09):**
  - Die erziehungsberechtigte Person bekommt eine echte E-Mail mit einem Link auf `/zustimmung`.
  - Dort gibt sie ihren Namen und ihr Geburtsdatum ein (sie muss volljährig sein), erklärt ihre Vertretungsberechtigung und stimmt zu.
  - Über denselben Link widerruft sie später.
  - Das Konto des Creators zeigt den Stand im Schritt «Zustimmung» und auf der Liste von «Fertig».
- **Messung (ON-11, F-08):** nur mit Einwilligung im Schritt 1, pseudonym und nur auf dem eigenen Server. Der neue Cron-Job `onboarding-report` schreibt den Abbruch je Schritt und die Zeit bis zum Entwurf ins Protokoll.
- **Nach jeder Anmeldung führt `/anmelden/weiter` ins Onboarding,** und zwar zum Schritt, an dem die Person steht. Ein fertiges Onboarding führt ab Abschnitt 6 nach «Mein Bereich»; bis dahin zur Seite «Fertig».
- **Neue Frage F-37:** Rechtstexte der Einwilligungen, Sperre des Geburtsdatums, Aufbewahrung der Messung, Ersatz für «Neu beginnen». Gebaut ist, was keinen Entscheid vorwegnimmt: Das Geburtsdatum bleibt änderbar (jede Änderung im Audit-Protokoll), die Messung hat keine Frist, «Neu beginnen» fehlt.

## Was gebaut ist

### Regeln (`packages/domain/src/creator/`)

| Datei | Regeln |
| --- | --- |
| `address.ts` | Adresse 3 bis 30 Zeichen aus `a-z`, `0-9` und `-`, kein Bindestrich am Anfang oder Ende und keine zwei hintereinander; 16 reservierte Wörter (etwa `www`, `admin`, `studio`, `api`); Vorschlag aus dem Namen (Umlaute werden umschrieben); Ersatzvorschläge bei belegter Adresse in der Reihenfolge der Vorlage |
| `age.ts` | Mindestalter 16, volljährig ab 18; Geburtsdatum aus den drei Feldern der Vorlage, nicht in der Zukunft und nicht vor 1900; wer am 29. Februar geboren ist, hat in anderen Jahren am 1. März Geburtstag (wie die Vorlage); «heute» gilt in `Europe/Zurich` |
| `areas.ts` | acht Creator-Typen, acht Bereiche, Vorbelegung je Typ (Tabelle PRD Abschnitt 8 und Vorlage); Kurse und Forum «Kommt später» (F-03); das Postfach erst ab 18 |
| `look.ts` | die sechs Farben der Vorlage und eine eigene Farbe; der Kontrast der Schrift auf der Farbe |
| `offer.ts` | Stufe mit Preis CHF 1 bis 999, auf 0.05 gerundet, Vorschlag CHF 5, − und + in Schritten von einem Franken; drei Trinkgeld-Sets der Vorlage; Preise als Ganzzahl in Rappen |
| `consent.ts` | Versionen der beiden Einwilligungstexte; die Zeitzone der Plattform |
| `onboarding.ts` | Reihenfolge der Schritte mit und ohne Zustimmung; welche Schritte jemand öffnen darf; wo es weitergeht |

### Datenmodell (`packages/db`, Migration `20261211100000_onboarding`)

- **Neue Tabellen:** `pages`, `themes`, `creator_onboarding`, `guardian_consents`, `tiers`, `prices`, `tip_settings`, `onboarding_events`.
- **Neue Spalten:** Geburtsdatum und Einwilligung zur Messung in `users`; Typen und Bereiche in `creators`.
- **Neue Trigger:**
  - **AE008:** Eine Seite zeigt nur Bilder ihres eigenen Creators mit dem passenden Zweck.
  - **AE009:** Ein Preis wird nie geändert, nur abgelöst (Vorarbeit für V-7 in Abschnitt 7).
  - **AE010:** Eine Bitte um Zustimmung behält, wen sie fragt. Ihr Status geht nur vorwärts, und Zeitpunkt und Textversion einer Zustimmung bleiben fest.
- **Prüfbedingungen und Teilindizes:** Je Creator gilt genau eine Bitte um Zustimmung und je Stufe und Währung genau ein Preis. Die übrigen Prüfungen stehen im README des Pakets.
- **Geheimnis des Zustimmungslinks:** Gespeichert ist nur der SHA-256-Wert, wie bei den Anmeldelinks.
- **Messung:** Die Ereignisse gehören keinem Creator, sondern einem zufälligen Pseudonym. Zieht die Person ihre Einwilligung zurück, werden sie gelöscht.
- **Zugriff im Code:** Das Modul `src/onboarding.ts` liest und schreibt diese Tabellen, für Creator-Daten über `forCreator`.

### API (`apps/api`)

| Route | Zweck |
| --- | --- |
| `GET /v1/onboarding` | Stand des Onboardings: Antworten, erreichter Schritt, Schritt zum Fortsetzen, Einstellungen (Domain, Gebühr, Grenzen) |
| `GET /v1/onboarding/addresses?address=…` | Ist die Adresse frei? Sonst bis zu zwei freie Vorschläge |
| `PUT /v1/onboarding/name` | Schritt 1: Name, Adresse, Geburtsdatum, Einwilligung zur Messung, Patreon vormerken |
| `PUT /v1/onboarding/consent` | Name und E-Mail der erziehungsberechtigten Person; schickt die E-Mail |
| `PUT /v1/onboarding/types` | Creator-Typen |
| `PUT /v1/onboarding/areas` | Bereiche ein- und ausschalten |
| `PUT /v1/onboarding/look` | Farbe, Profil- und Titelbild |
| `PUT /v1/onboarding/offer` | Stufe, Trinkgeld-Set oder überspringen |
| `GET /v1/guardian-consents/:token` | Was die erziehungsberechtigte Person sieht |
| `POST …/:token/give` und `…/revoke` | Zustimmen und widerrufen |

- **`continue`:** Jede Speicherung trägt dieses Feld. `true` heisst «Weiter»: Der nächste Schritt ist erreicht, und die Messung zählt den Schritt. `false` speichert nur.
- **Prüfung auf dem Server:** Alles wird dort noch einmal geprüft, auch Alter und Preis. Jemand unter 18 ohne Bitte um Zustimmung wird zurück zur Zustimmung geschickt.
- **Bilder im Aussehen:** Es zählen nur eigene, geprüfte Bilder mit dem richtigen Zweck.
- **Bitten um Zustimmung:** höchstens 5 neue Bitten je Creator und Stunde, weil jede eine E-Mail auslöst. Eine neue Bitte ersetzt die alte. Der alte Link sagt dann, dass er nicht mehr gilt.
- **Der Zustimmungslink** trägt das Token im Fragment (`#token=…`). So landet es in keinem Server-Protokoll, und die Antwort wird nicht zwischengespeichert. Die Seite braucht kein Konto. Ist im selben Browser jemand angemeldet, verlangt die API wie überall das CSRF-Token, und die Seite schickt es mit.
- **Mandantenmatrix:** Sie prüft alle 14 neuen Routen. Creator B und Fans sehen und ändern nichts von Creator A.

### E-Mail und Cron

- **E-Mail «Bitte um deine Zustimmung für «…»»** (`packages/email`): mit Name der Seite, Adresse, Absender und Hinweis auf den Widerruf, in der Sprache des Onboardings. Der Link enthält ein Geheimnis und wird nie protokolliert.
- **Cron-Job `onboarding-report`:** Je Schritt protokolliert er, wie viele Personen ihn in den letzten 30 Tagen abgeschlossen oder übersprungen haben, dazu den Median der Zeit bis zum Entwurf. Er enthält keine Personendaten.

### Web (`apps/web`)

- **Ablauf:** `/start/[schritt]` lädt den Stand auf dem Server. Wer einen Schritt noch nicht öffnen darf, landet beim Schritt zum Fortsetzen. Der Wechsel zwischen den Schritten läuft im Browser, mit Titel und Ansage für Screenreader.
- **Schritt 1:**
  - Die Adresse folgt dem Namen, bis sie von Hand geändert wird.
  - Die Verfügbarkeit wird 320 ms nach dem letzten Tastendruck geprüft. Freie Vorschläge sind anklickbar.
  - Das Geburtsdatum hat drei Felder mit automatischem Sprung.
  - «Von Patreon umziehen» öffnet den Dialog der Vorlage.
  - Neu ist die Einwilligung zur Messung (F-08).
- **Zustimmung:** Name und E-Mail. Die eigene E-Mail ist nicht zulässig. Nach dem Senden zeigt der Schritt «Angefragt», «Zugestimmt am …» oder «Widerrufen am …».
- **Typen und Bereiche:** wie die Vorlage. Bei jedem Bereich steht, welcher Typ ihn eingeschaltet hat. Kurse und Forum sind deaktiviert, das Postfach unter 18 ebenfalls.
- **Aussehen:**
  - Profil- und Titelbild werden über Abschnitt 4 hochgeladen, per Klick oder Ziehen.
  - Die Anzeige zeigt «Wird hochgeladen …», «Wird geprüft …» und «Hochgeladen.» oder den Grund der Ablehnung.
  - Farben wie die Vorlage.
- **Erstes Angebot:** Mitgliedschaft oder Trinkgeld, wie die Vorlage. Unter dem Preis steht, was beim Creator ankommt; die Gebühr kommt aus der Konfiguration (`PLATFORM_FEE_BPS`).
- **Fertig:** Die Liste der Vorlage mit echten Werten, dazu «Antworten ändern».
- **Bühnenvorschau:** Sie zeigt in jedem Schritt die Seite mit den aktuellen Eingaben, wie die Vorlage. Auf dem Handy liegt sie unter dem Schritt, und «Vorschau ansehen» führt hin.
- **Zustimmungsseite `/zustimmung`:** Sie ist aus den Vorlagen abgeleitet (F-06), mit den Feldern und Fehlermeldungen des Onboardings. Ihre Zustände sind: Link fehlt, Link unbekannt, Link ersetzt, offen, zugestimmt und widerrufen. Der Widerruf wird vor dem Ausführen bestätigt.

## Tests

| Bereich | Tests | Ergebnis |
| --- | --- | --- |
| API (`apps/api`) | 249, davon 27 Onboarding und Zustimmung; die Mandantenmatrix enthält die 14 neuen Routen | alle bestanden |
| Datenbank (`packages/db`) | 110, davon 26 Onboarding | alle bestanden |
| Regeln (`packages/domain`) | 103, davon 25 Onboarding | alle bestanden |
| Web (`apps/web`, vitest) | 33, davon 20 Onboarding | alle bestanden |
| E-Mail, Cron, ui | 8, 17, 62 | alle bestanden |
| Übrige (Worker, storage, media, Konfiguration, i18n) | 49, 29, 6, 22, 11 | alle bestanden |
| **Summe** | **699** | **alle bestanden** |
| Ende-zu-Ende (Chromium, 390 und 1440 px) | 58, davon 10 Onboarding (5 Fälle an beiden Breiten) | alle bestanden |

- **Abdeckung** (Grenze 90 % in jedem Paket mit Abdeckungsprüfung):

  | Paket | Anweisungen | Zweige | Funktionen | Zeilen |
  | --- | --- | --- | --- | --- |
  | API | 99.1 % | 96.1 % | 99.1 % | 99.6 % |
  | db | 98.5 % | 94.1 % | 99.1 % | 98.4 % |
  | domain | 98.1 % | 97.1 % | 100 % | 98.8 % |
  | Worker | 99.5 % | 97.4 % | 100 % | 99.5 % |
  | storage | 100 % | 97.6 % | 100 % | 100 % |
  | media, E-Mail | 100 % | 100 % | 100 % | 100 % |
  | Cron | 99.2 % | 96.2 % | 100 % | 100 % |

- **Die Tests aus dem Bauplan:**
  - **Prüfregeln von Adresse und Geburtsdatum:**
    - Länge, Zeichen, Bindestriche und reservierte Wörter.
    - Grenzfälle 16 und 18 Jahre am Geburtstag und am Tag davor.
    - Geburtstag am 29. Februar, auch im Schaltjahr.
    - Unmögliche Daten, Daten in der Zukunft und vor 1900.
    - Das Gleiche auf dem Server (unter 16 abgewiesen, unter 18 zur Zustimmung).
  - **Ablauf der Zustimmung:**
    - E-Mail an die angegebene Adresse; die eigene Adresse wird abgewiesen.
    - Zustimmen geht nur volljährig und mit beiden Erklärungen.
    - Widerruf über denselben Link.
    - Eine neue Bitte ersetzt die alte; ein ersetzter Link ändert nichts mehr.
    - Ein geänderter Text verlangt neues Lesen.
    - Die Trigger lassen keine Rückschritte zu.
  - **Vorbelegung je Typ:** jeder Typ einzeln und gemischt. Was der Creator selbst ein- oder ausschaltet, bleibt, wenn sich die Typen ändern. Bereiche werden erst mit «Weiter» eingeschaltet, wie in der Vorlage.
  - **Fortsetzen auf einem zweiten Browser:** Ende-zu-Ende. Die Auswahl aus Schritt 2 ist im zweiten Browser da, und ein Schritt weiter vorne leitet zurück.
  - **Ende-zu-Ende über alle Schritte**, mit Fehlermeldungen, Upload eines Bildes, falschem Dateityp, Preisgrenzen und «Antworten ändern». axe läuft in jedem Schritt und auf der Zustimmungsseite ohne Befund.
- **Weitere Fälle:**
  - Messung: nur mit Einwilligung; Zeiten nur beim ersten Durchgang durch einen Schritt; Rückzug löscht alles; spätere Einwilligung zählt ab dem nächsten Schritt.
  - Erstes Angebot: Ein Wechsel von Stufe zu Trinkgeld löscht die Stufe des Onboardings wieder; überspringen lässt nichts zurück.
  - Bilder fremder Creator oder mit falschem Zweck weist die API ab (und darunter der Trigger AE008).
  - Anmeldung: Die bestehenden Ende-zu-Ende-Tests landen nach der Anmeldung jetzt im Onboarding und gehen von dort weiter.
- **Prüfung von Hand** mit API, Worker, Web und Mailpit: Ich bin das ganze Onboarding für eine erwachsene Person und für eine Person unter 18 mit Zustimmung und Widerruf durchgegangen, jeweils bei 1440 und 390 px. Dabei gab es keinen Fehler in der Browser-Konsole und keinen in der API.
- **Weitere Prüfungen:**
  - Formatierung, Lint und Typen sind sauber.
  - `pnpm build` war erfolgreich, mit den neuen Routen `/start/[schritt]` und `/zustimmung`.
  - Die Ende-zu-Ende-Tests liefen zuletzt komplett durch (58 bestanden). Die Onboarding-Tests liefen zusätzlich dreimal hintereinander an beiden Breiten (30 bestanden).
- **CI, erster Lauf zum Commit `eec1c5c`: fehlgeschlagen.**
  - Bestanden haben Formatierung, Lint, Typen, alle Unit-Tests mit Abdeckung und der Build. Bei den Ende-zu-Ende-Tests bestanden Chromium und Firefox alles.
  - In WebKit scheiterte «Zustimmung unter 18» bei 390 px zweimal. «Fortsetzen auf einem zweiten Gerät» scheiterte bei 1440 und 390 px je einmal und bestand bei der Wiederholung.
  - Ursache und Korrektur stehen unter «Unterwegs gefunden», Punkt 5.
- **CI, Lauf zum Commit `079a391` (mit der Korrektur): bestanden.** Formatierung, Lint, Typen, alle Tests mit Abdeckung, Build und die Ende-zu-Ende-Tests in Chromium, Firefox und WebKit bei 390 und 1440 px: 170 bestanden, keiner erst bei der Wiederholung. 4 sind übersprungen, wie bisher die Anmeldung mit Passkey ausserhalb von Chromium, weil nur Chromium einen virtuellen Authenticator hat.

## Ansichten im Browser (390 und 1440 px)

Vergleichsbilder liegen in `docs/berichte/bilder/05-onboarding/`. Links ist jeweils die Vorlage, rechts Aera:

| Schritt | Bilder |
| --- | --- |
| Name und Adresse | `name-1440-vorlage-aera.jpg`, `name-390-vorlage-aera.jpg` |
| Creator-Typ | `typ-1440-…`, `typ-390-…` |
| Bereiche | `bereiche-1440-…`, `bereiche-390-…` |
| Aussehen | `aussehen-1440-…`, `aussehen-390-…` |
| Erstes Angebot | `angebot-1440-…`, `angebot-390-…` |
| Fertig | `fertig-1440-…`, `fertig-390-…` |
| Zustimmung (nur Aera; abgeleitet nach F-06) | `zustimmung-schritt-…`, `zustimmungsseite-…`, `zustimmungsseite-erteilt-…` |

Aufbau, Abstände, Texte, Bühnenvorschau und Fortschritt stimmen mit der Vorlage überein. Wo die Bilder sich sonst unterscheiden, liegt es an den Eingaben: Die Vorlage war für die Aufnahme ganz ausgefüllt, im Produkt war im Schritt 1 noch kein Typ gewählt, die Farbe war Kobalt und der Preis CHF 6.

**Abweichungen, alle beabsichtigt:**
1. **Sprachwahl** oben rechts (Deutsch / English), wie in Abschnitt 1 eingeführt.
2. **Einwilligung zur Messung** im Schritt 1 (F-08). Die Vorlage hat dafür kein Feld.
3. **Der Name als Platzhalter auf der Bühne** steht in `#8f8a80` statt `#b3aea3`. Der Ton der Vorlage hat auf dem hellen Grund nur einen Kontrast von 2.1:1; der neue erreicht 3.2:1, was für grosse Schrift genügt. axe hatte das gemeldet.
4. **«Zu meiner Seite» und «Neu beginnen»** fehlen auf «Fertig».
   - «Zu meiner Seite» kommt mit «Mein Bereich» in Abschnitt 6.
   - «Neu beginnen» löscht in der Vorlage alles im Browser. Im Produkt hiesse das, einen Creator mit reservierter Adresse zu löschen. Das entscheide ich nicht selbst (F-37).
5. **Domain:** Die Adresse zeigt die eingestellte Domain (lokal `aera.localhost`) statt `aera.example`.
6. **Schriften:** Die Vorlage lädt Instrument Sans vom CDN, das hier gesperrt ist. Die Schrift des Produkts liegt im Projekt.

## Entscheidungen in diesem Abschnitt

Keine davon greift einer offenen Frage vor; jede lässt sich ändern.

- **Wo die Daten liegen:**
  - Geburtsdatum und Einwilligung gehören zum Konto, nicht zum Creator: Sie gelten für die Person, auch wenn sie später mehrere Seiten hat.
  - Von der erziehungsberechtigten Person werden nur der Name, den der Creator angegeben hat, ihre E-Mail, die Zeitpunkte und die Textversion gespeichert. Ihr eigener Name und ihr Geburtsdatum werden geprüft und dann verworfen (F-09).
  - Ein Zustimmungslink läuft nicht ab. Eine ersetzte Bitte bleibt als Verlauf erhalten.
- **Zeit und Geld:** Das Alter zählt nach dem Kalendertag in `Europe/Zurich`. Das erste Angebot ist in CHF. Die Gebühr in der Zeile «kommen bei dir an» kommt aus der Konfiguration.
- **Speichern und Messen:**
  - Gespeichert wird mit «Weiter» und zusätzlich während der Eingabe (`continue: false`).
  - Die Messung zählt nur «Weiter».
  - Den Bericht schreibt ein Cron-Job ins Protokoll; eine Ansicht dafür gibt es in Stufe 1 nicht.
- **Speicheranzeige (F-32 offen):** Sie zeigt nur «Gespeichert», wie die Vorlage. Scheitert eine Speicherung, erscheint unter den Feldern des Schritts der allgemeine Fehlertext der Anmeldung («Keine Verbindung …» und andere). «Speichert …» kommt erst mit der Antwort auf F-32.
- **Erstes Angebot:**
  - Wechselt die Wahl von Stufe zu Trinkgeld oder «Überspringen», wird die Stufe des Onboardings gelöscht.
  - Mitgliedschaft und Trinkgeld werden erst mit «Weiter» als Bereich eingeschaltet, wie `submitOffer` in der Vorlage.
  - Sobald es Verkäufe gibt, darf das nicht mehr gelten; das ist in Abschnitt 7 und 19 vermerkt.
- **Anmeldung:** `/anmelden/weiter` führt jetzt ins Onboarding. Abschnitt 6 leitet ein fertiges Onboarding nach «Mein Bereich».
- **Bauteile:**
  - `Display` legt jede Titelzeile in eine eigene Box (`.ln` der Vorlage), damit sie beim Schrittwechsel wie in der Vorlage hereingleitet.
  - `ProgressSegments` kann alle Segmente als gefüllt zeigen (für «Geschafft»).
  - Die Grösse eines Bildes begrenzt die Einstellung `pictureMaxBytes` aus der API.
- **Paket `domain` ohne `.js` in den Importen:** Turbopack findet sonst die TypeScript-Dateien des Pakets nicht. Die Dienste bündeln es weiterhin mit tsup.
- **Barrierefreiheit:**
  - Den Titel jedes Schritts sagt der Routen-Ansager von Next.js an; eine eigene zweite Ansage gibt es nicht.
  - Die Auswahlkarten lassen Klicks durch (`pointer-events: none`), weil sie beim Drücken sonst das Feld darunter verdecken.

## Unterwegs gefunden und behoben

1. **Adressprüfung blieb bei «Wird geprüft …» hängen,** in etwa einem von zehn Läufen.
   - **Ursache:** Die Prüfung lief über einen Timer ausserhalb von React. Kam die Eingabe vor dem Ende der Hydrierung, spielte React sie nach und hängte die Ansicht danach im Entwicklungsmodus ein zweites Mal ein. Dabei löschte die Aufräumfunktion den Timer, und die Anfrage ging nie hinaus.
   - **Lösung:** Die Frage ist jetzt Zustand, und ein Effekt stellt sie. So übersteht sie jedes erneute Einhängen. Ausserdem bricht eine Anfrage nach 10 Sekunden ab und zeigt einen Fehler statt endlos «Wird geprüft …».
   - **Nachweis:** Vorher scheiterten 3 von 12 Läufen, nachher bestanden 16 von 16 und dann 32 von 32.
2. **Zu viele Anmeldungen von einer Adresse:** Die API-Tests stiessen an die Grenze je IP-Adresse. Jede Testperson meldet sich jetzt von einer eigenen Adresse an.
3. **Lint:** `!` an zehn Stellen in `domain`, drei in `db` und vier in den API-Tests sind durch geprüfte Zugriffe ersetzt.
4. **axe meldete Kontrastfehler** in Texten, die gerade einblendeten. Die Hilfe wartet jetzt, bis alle Animationen fertig sind.
5. **Eingaben vor der Hydrierung gingen in WebKit verloren** (im CI aufgefallen).
   - **Was passiert:** Wer im Schritt 1 tippt, bevor die Skripte geladen sind, sieht den Namen im Feld. Der Schritt kannte ihn aber nicht, die Adresse blieb leer, und «ist frei» erschien nie. Chromium spielt solches Tippen offenbar an React nach, WebKit nicht. WebKit selbst kann ich hier nicht starten; der Schluss stützt sich auf das CI und den Test unten.
   - **Korrektur:** Die Schritte Name, Zustimmung und Angebot übernehmen beim Start, was schon in ihren Feldern steht, wie das Anmeldeformular aus Abschnitt 3 (`useEarlyInput` in `steps/common.tsx`).
   - **Test:** Ein neuer Ende-zu-Ende-Test hält die Skripte zurück, tippt Name und Geburtsdatum, gibt die Skripte frei und erwartet die freie Adresse. Vor der Korrektur scheiterte er auch in Chromium, danach besteht er.

## Offen

- **F-37 (neu):**
  - Wortlaut der Einwilligung zur Messung und der Erklärung der erziehungsberechtigten Person.
  - Ob das Geburtsdatum nach dem ersten Speichern gesperrt wird.
  - Wie lange Messereignisse bleiben.
  - Was «Neu beginnen» im Produkt tun soll.
  - Durchsicht der neuen Texte.
  - Gebaut ist bis zur Antwort: Texte wie vorgeschlagen, Geburtsdatum änderbar mit Audit-Protokoll, Messung ohne Frist, kein «Neu beginnen».
- **F-32:** «Speichert …» und die Texte bei fehlgeschlagenem Speichern.
- **Neue Texte nach F-06**, zur Durchsicht:
  - die Einwilligung zur Messung (`onboarding.name.measurement…`);
  - die Zustände der Zustimmung im Schritt und auf «Fertig» (`consent.requested/given/revoked`, `done.consentGiven/Revoked`);
  - die Upload-Zustände (`look.uploading/checking/rejected`);
  - die ganze Zustimmungsseite (`guardian.*`) und die E-Mail an die erziehungsberechtigte Person;
  - alle englischen Texte (F-27).
- **Seite offline beim Widerruf:** Der Widerruf ist gespeichert. Veröffentlichen gibt es erst mit Abschnitt 11; dort nimmt ein Widerruf die Seite offline (im Bauplan vermerkt).
- **«Zu meiner Seite»** und die Weiterleitung nach «Mein Bereich»: Abschnitt 6.
- **Identifizierung der erziehungsberechtigten Person** über Stripe: Abschnitt 18.
- **Cron-Job `onboarding-report`** in der Produktion einplanen: Abschnitt 29.
