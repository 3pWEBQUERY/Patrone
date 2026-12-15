# Abschnitt 30: Entscheide aus den offenen Fragen umsetzen

Auftrag vom 15.12.2026: Alexander hat die Produktfragen in `docs/OFFENE-FRAGEN.md` Claude überlassen. Wo der Vorschlag einer Frage noch nicht gebaut war, wird er hier gebaut, je Frage ein Commit. Danach wird die Frage durchgestrichen.

Lokal laufen Postgres, Redis und Mailpit ohne Docker (die Sitzung hat keinen Docker-Daemon). Browser-Tests laufen lokal nur in Chromium; Firefox und WebKit laufen in der CI.

## F-68 Favicon und App-Symbol

- **Gebaut:**
  - Die vier Balken der Wortmarke in Tinte (`#242333`) auf Papier (`#fbf7ef`), mit derselben Geometrie wie `.bars` in `packages/ui/src/components/Wordmark.module.css` (Breite, Abstand, Höhen, 11° Neigung).
  - `apps/web/src/app/icon.svg` (Tab, mit runden Ecken), `favicon.ico` (32 und 48 px, für Browser, die von selbst danach fragen), `apple-icon.png` (180 px), `public/icons/icon-192.png` und `icon-512.png` für das Web-App-Manifest `manifest.webmanifest` (`src/app/manifest.ts`). Die Handy-Symbole füllen das Quadrat, die Ecken rundet das Handy.
  - Erzeugt mit `node tools/make-app-icons.mjs`. Ein eigenes Symbol ersetzt die Dateien später, ohne Codeänderung.
  - `src/proxy.ts` leitet die Symbole nicht auf Creator-Seiten um; sie sind auf jedem Host gleich.
- **Tests:** `apps/web/e2e/symbol.spec.ts` (Verweise im Kopf der Seite, alle Dateien mit Status 200 und richtigem Typ, auch auf dem Host einer Creator-Seite). Chromium bei 1440 und 390 px: 4 bestanden.
- **Lighthouse:** Der Fehler «favicon.ico 404» aus Abschnitt 13 entfällt; nicht neu gemessen.

## F-77 Weg zurück nach dem zweiten Faktor

- **Gebaut:**
  - Jeder Link «Zweiten Faktor einrichten» nimmt mit, woher er kommt: aus «Mein Bereich» (Veröffentlichen, Auszahlung, Offline-Nehmen) `?zurueck=%2Fmein-bereich`, aus dem Studio (Einstellungen › Daten und › Konto) `?zurueck=%2Fstudio%2Feinstellungen`.
  - `apps/web/src/auth/return-path.ts` lässt nur `/mein-bereich` und die Pfade der Studio-Bereiche zu, genau so geschrieben, wie das Studio sie schreibt. Alles andere (fremde Hosts, `//…`, Abfragen, unbekannte Bereiche) ergibt keinen Rückweg.
  - Nach «App bestätigen» oder einem neuen Passkey steht in der Karte «Zweiter Faktor» die Schaltfläche «Zurück zu Mein Bereich» bzw. «Zurück zum Studio» (en: «Back to My area», «Back to the studio»). Ohne Herkunft bleibt die Seite wie bisher.
- **Tests:** Unit `src/auth/return-path.test.ts` (3, mit 14 abgewiesenen Werten). Browser in Chromium 1440 px: zwei neue Fälle in `e2e/auth.spec.ts`; angepasst `auszahlung.spec.ts`, `veroeffentlichen.spec.ts` und `abnahme/kriterium-1.spec.ts`, das jetzt über «Zurück zu Mein Bereich» zurückkehrt statt über die Adresse. 21 bestanden.
- **Ansicht:** keine neue; die Schaltfläche steht in der bestehenden Karte.

## F-40 Trinkgeld-Beträge in EUR und USD

- **Gebaut:**
  - Ein Set gilt mit denselben Zahlen in jeder Währung: CHF 3, 5, 10 sind EUR 3, 5, 10 und USD 3, 5, 10 (`tipAmountsIn` in `packages/domain/src/creator/offer.ts`).
  - Die Seite liefert für Trinkgeld alle Währungen, die die Plattform nimmt (`CURRENCIES`), die Hauptwährung zuerst. Der Abschnitt «Trinkgeld» hat deshalb auch den Umschalter «Preise in»; er teilt die Wahl mit Mitgliedschaft und Shop.
  - Der Checkout nimmt Trinkgeld in jeder dieser Währungen, mit den Grenzen aus F-10 (1 bis 999). Eine andere Währung lehnt er ab (`currency_unavailable`). Der eigene Betrag bleibt.
- **Tests:** Domain (`creator.test.ts`, neu: dieselben Zahlen, auch bei Währungen ohne Rappen), API `checkout.test.ts` (Trinkgeld in EUR angenommen, GBP abgelehnt) und `page.test.ts`, Web `offers.test.ts`. Browser in Chromium 1440 und 390 px: neuer Fall «a tip in another currency keeps the numbers of the set» in `kauf.spec.ts`; alle 10 Fälle von `kauf.spec.ts` bestanden.
- **Lokal neu:** Für Uploads in den Browser-Tests läuft SeaweedFS als einzelnes Programm, dazu ein kleiner Ersatz für clamd, der nur EICAR findet (ausserhalb des Repositorys; die CI nutzt das echte ClamAV).
- **Ansicht:** kein neuer Aufbau; der bekannte Umschalter steht jetzt auch im Kopf des Abschnitts «Trinkgeld».

## F-65 Gast wird Mitglied, obwohl das Konto schon Mitglied ist

- **Gebaut:**
  - Der Gastbeitritt bleibt ohne Prüfung (sonst liesse sich herausfinden, ob eine fremde Adresse Mitglied ist). Nach der Zahlung gehören beide Mitgliedschaften dem Konto; der Fan-Bereich zeigt beide, jede lässt sich kündigen (wie bisher).
  - Die E-Mail «Willkommen bei …» hat einen zusätzlichen, fett gesetzten Absatz, wenn das Konto bei derselben Seite noch eine andere Mitgliedschaft hat, die wieder belastet wird (aktiv, im Zahlungsverzug oder pausiert, nicht gekündigt): «Dein Konto hat bei {Seite} schon eine andere Mitgliedschaft. Beide werden belastet. Damit du nicht doppelt bezahlst, kündige eine der beiden unter «Mitgliedschaften» in deinem Konto.» (en ebenso).
  - Prüfung `hasOtherBilledMembership` in `packages/db/src/subscriptions.ts` (gefiltert nach `creator_id` über den Mandanten); der Worker setzt das Feld `alsoMember` im Auftrag der E-Mail. Ältere Aufträge ohne das Feld gelten als «nein». Keine automatische Kündigung.
- **Tests:** E-Mail (`packages/email/test/email.test.ts`: Hinweis nur mit Feld und nur beim Beitritt, de-CH und en, alter Auftrag) 113 bestanden. Worker (`apps/worker/test/memberships.test.ts`: Mitglied tritt als Gast mit derselben Adresse nochmals bei → zweite Mail mit Hinweis; ist die erste gekündigt oder beendet → kein Hinweis) 52 bestanden. API `my-memberships.test.ts` 25 bestanden.
- **Ansicht:** keine.

## F-37 Onboarding: Geburtsdatum und Aufbewahrung der Messung

Punkte 1 (Rechtstexte, zu F-17), 4 und 5 waren schon so gebaut. Neu:

- **Punkt 2, Geburtsdatum:**
  - Sobald die Auszahlung eingerichtet ist (das aktuelle Auszahlungskonto nimmt Überweisungen an), bleibt das Geburtsdatum, wie es ist. Schritt 1 zeigt die drei Felder nur noch zum Lesen, mit dem Hinweis «Mit der Auszahlung ist dein Geburtsdatum geprüft. Stimmt es nicht, schreib an …» (Adresse aus `SUPPORT_EMAIL`, ohne Adresse «… wende dich an den Support.»). Name, Adresse und Messung lassen sich weiter ändern. Die API lehnt ein anderes Datum mit `409 birth_date_locked` ab.
  - Support: Im Admin-Bereich zeigt «Support» bei jedem Konto das Geburtsdatum mit «Fest seit der Auszahlung». Ein Admin kann mit Grund «Änderung erlauben» (`POST /v1/admin/accounts/:userId/birth-date/unlock`, Eintrag `support.birth_date_unlocked` im Protokoll). Danach kann die Person das Datum in Schritt 1 genau einmal ändern, mit allen Folgen wie bisher (Zustimmung, Postfach unter 18, Eintrag `user.birth_date_changed`). Bei Stripe ändert sie es selbst.
  - Neue Spalte `users.birth_date_unlocked_at` (Migration `20261215090000_geburtsdatum_freigabe`); die Kontolöschung leert sie mit.
  - Lesart: «eingerichtet» heisst, das aktuelle Konto ist aktiv. Wird es später eingeschränkt, ist das Datum wieder frei. Ein Verlauf früherer Zustände fehlt dafür; Stripe hat das Datum dann ohnehin.
- **Punkt 3, Messung:** Der Cron-Job `onboarding-report` löscht nach dem Bericht alle Messereignisse, die älter als `ONBOARDING_EVENT_RETENTION_DAYS` sind (Vorgabe 90, mindestens 30, weil der Bericht 30 Tage braucht). Der Job läuft täglich (in Abschnitt 29 nachgetragen).
- **Tests:**
  - Konfiguration (`packages/config`, 77 bestanden), Cron (`apps/cron/test/cli.test.ts`: 89 Tage alt bleibt, 91 Tage alt ist weg; 13 bestanden), DB (591 bestanden).
  - API `onboarding.test.ts` (Sperre ab eingerichteter Auszahlung, gleiches Datum geht, anderes nicht, eine Änderung nach Freigabe; 29 bestanden), `admin.test.ts` (Ansicht, nur Admins, Grund nötig, 404, Protokoll; 25 bestanden), dazu Architektur, Löschung, App (35 bestanden).
  - Browser in Chromium 1440 und 390 px: neuer Fall in `auszahlung.spec.ts` (Auszahlung einrichten, Felder nur lesbar mit Hinweis und Mail-Link, Freigabe im Support mit Grund, danach wieder änderbar, Barrierefreiheit geprüft): 2 bestanden.
- **Ansicht:** Schritt 1 und Support bei 390 und 1440 px angesehen. Die nur lesbaren Felder sehen aus wie die anderen; der Hinweis darunter erklärt es.

## F-43 Beschreibung (Alternativtext) für Bilder in Beiträgen

- **Gebaut:**
  - Im Dialog «Beitrag» hat jedes Bild das Feld «Beschreibung (für Screenreader)» mit dem Hinweis «Freiwillig. Sag in einem Satz, was das Bild zeigt. Höchstens 300 Zeichen.» Der Name des Felds nennt für Screenreader auch die Datei («…, pult.png»).
  - Gespeichert wird eine Zeile ohne Leerraum am Rand (`normalizeImageDescription`, `IMAGE_DESCRIPTION_MAX_LENGTH` in `packages/domain`); leer heisst keine. Spalte `post_media.description` mit Prüfung in der Datenbank (1 bis 300 Zeichen, eine Zeile; Migration `20261215100000_bildbeschreibung`). Die API lehnt zu lange Texte (`media_description_too_long`) und Beschreibungen bei anderen Dateien als Bildern ab (`media_description_not_allowed`).
  - Die Fan-Ansicht liefert die Beschreibung nur mit dem Bild selbst. Ein gesperrtes Bild hinter Milchglas gibt sie nicht preis (Regel 4); es bleibt `alt=""` wie die verschwommene Vorschau. Ohne Beschreibung steht `alt=""` wie bisher.
- **Tests:** API `posts.test.ts` (Zeile und Leerraum, ohne Feld keine, 300 Zeichen gehen, 301 nicht, nicht bei Audio; Gast sieht nur die Beschreibung des offenen Bilds und nichts vom gesperrten, Mitglied beide): 29 bestanden. Web `posts.test.ts` (Formular, gesendeter Text, nur bei Bildern): 44 bestanden, `src/components/page` 194. Browser in Chromium 1440 und 390 px: `beitraege.spec.ts` «shows pictures and a poll on the page itself» erweitert (Beschreibungen tippen, Barrierefreiheit, `alt` beim Gast und beim Mitglied): 2 bestanden.
- **Ansicht:** Dialog bei 390 und 1440 px angesehen. Das Feld steht in der Zeile des Bilds unter Name und «Gesperrt».

## F-32 Speichern: «Speichert …», Wiederholung, «Erneut versuchen»

- **Gebaut:**
  - Die Speicheranzeige (`SaveStatus` in `packages/ui`) kennt fünf Zustände: nichts, «Speichert …» (mit Spinner), «Gespeichert» (für gut zwei Sekunden), «Nicht gespeichert. Wir versuchen es erneut.» und «Nicht gespeichert. Prüfe deine Verbindung.» mit der Schaltfläche «Erneut versuchen». Die Texte stehen jetzt in den Katalogen unter `common` (de-CH und en); die Bauteil-Übersicht zeigt sie ohne Vorschlags-Kennzeichen.
  - Gemeinsame Logik in `apps/web/src/components/saving.ts`: Scheitert eine Speicherung an der Verbindung oder am Server (keine Antwort, 408, 429, 5xx), versucht sie es nach 2 und nach 5 Sekunden noch einmal, also dreimal insgesamt. Danach bleibt «Prüfe deine Verbindung.» stehen, bis die Person «Erneut versuchen» drückt oder eine spätere Speicherung desselben Felds durchgeht. Eine Ablehnung (zum Beispiel ein zu kurzer Name) wird nicht wiederholt; sie erscheint wie bisher beim Feld.
  - Wiederholt wird nur selbständiges Speichern: Texte auf der Seite in «Mein Bereich» und die Antworten im Onboarding, die ohne «Weiter» gesichert werden. «Erneut versuchen» schickt den letzten Stand der Eingabe. Schaltflächen wie «Weiter», «Veröffentlichen» oder Käufe werden nie von selbst wiederholt.
  - «Mein Bereich»: Auf dem Handy bleibt «Gespeichert» unsichtbar und wird nur angesagt (wie in der Vorlage). Ein Fehlschlag erscheint auf jeder Breite als Streifen unter der dunklen Leiste, weil Meldung und Schaltfläche am Ende der Leiste keinen Platz haben, in einem Rot, das auf Dunkel lesbar ist.
  - Onboarding: Die Meldung steht auf einer eigenen Zeile unter der Sprachwahl.
- **Tests:**
  - `packages/ui` (Fehlschlag mit Schaltfläche, Schaltfläche nur bei «Prüfe deine Verbindung.»): 65 bestanden.
  - Web `saving.test.ts` (Wiederholung mit Wartezeiten, Ablehnung ohne Wiederholung, bleibender Fehler, «Erneut versuchen», späterer Erfolg desselben Felds räumt den Fehler weg): 8 bestanden; Web gesamt 422 bestanden.
  - Browser in Chromium 1440 und 390 px: neue Fälle in `mein-bereich.spec.ts` (Verbindung weg beim Kurzbeschrieb, beide Meldungen, Barrierefreiheit, nach «Erneut versuchen» gespeichert und nach dem Neuladen da) und `onboarding.spec.ts` (dasselbe beim Creator-Typ): 4 bestanden. Zur Kontrolle liefen `mein-bereich`, `onboarding`, `gallery` und `veroeffentlichen` ganz: 66 bestanden.
- **Ansicht:** Beide Fehlschläge bei 390 und 1440 px angesehen. Im Onboarding bricht der Text auf dem Handy auf drei Zeilen um; Sprachwahl und Wortmarke bleiben sichtbar.

## F-33 Anmeldelink in einem anderen Browser

- **Gebaut:**
  - Im Browser, der den Link angefordert hat, meldet er sofort an (wie bisher).
  - In einem anderen Browser oder auf einem anderen Gerät meldet der Link nicht mehr ab, sondern fragt: «Als name@beispiel.ch anmelden?» mit dem Hinweis «Du hast den Link in einem anderen Browser oder auf einem anderen Gerät angefordert. Melde dich nur an, wenn das deine Adresse ist.» und der Schaltfläche «Hier anmelden». Erst der Klick verbraucht den Link und meldet an. Mailfilter, die Links vorab öffnen, verbrauchen ihn so nicht.
  - API: `POST /v1/auth/link/verify` nimmt `confirm` (Vorgabe `false`). Ohne Bestätigung antwortet sie in einem fremden Browser `200 {status: 'confirm', email}` statt bisher `409 link_other_browser`; die Adresse sieht nur, wer den Link hat. Mit `confirm: true` gilt der Link einmal, in welchem Browser auch immer (`signInWithLink({confirmed})` in `packages/db`, weiter in einer einzigen Anweisung, damit zwei Klicks nicht beide anmelden).
  - Die alten Texte «Öffne den Link im selben Browser.» sind aus den Katalogen entfernt.
- **Nachgetragen:** Die Mandanten-Matrix (`apps/api/test/tenancy/matrix.ts`) hatte für die Route aus F-37 (`POST /v1/admin/accounts/:userId/birth-date/unlock`) noch keinen Eintrag; der Test schlug deshalb seit dem F-37-Commit fehl. Eintrag ergänzt. Die Probe für den Anmeldelink arbeitet jetzt mit erratenen Tokens (wer den echten Link hat, darf anmelden).
- **Tests:** DB `accounts.test.ts` (mit Bestätigung in fremdem Browser einmal, danach verbraucht, abgelaufen bleibt abgelaufen): 26 bestanden. API `auth.test.ts` und Mandanten-Matrix: 368 bestanden. Web 422 bestanden (Abnahmeliste der Seiten nachgeführt). Browser in Chromium 1440 und 390 px: `auth.spec.ts` ganz, 28 bestanden, darunter der umgebaute Fall (zwei fremde Browser sehen die Frage, das Öffnen verbraucht nichts, «Hier anmelden» meldet an, danach ist der Link überall verbraucht, Barrierefreiheit).
- **Ansicht:** Frage bei 390 und 1440 px angesehen. Eine lange Adresse bricht im Titel um.

## F-34 Zweiter Faktor verloren: Wiederherstellungscodes und Support

- **Gebaut:**
  - Mehrere Passkeys und zusätzlich die Authenticator-App gab es schon.
  - **Codes:** Mit dem ersten zweiten Faktor (Passkey oder App) bekommt das Konto 10 Wiederherstellungscodes, je 16 Zeichen in Vierergruppen (`x79t-mrtf-ry9q-5udb`), ohne verwechselbare Zeichen. Gespeichert wird nur ein SHA-256-Wert je Code (neue Tabelle `recovery_codes`, Migration `20261215110000_wiederherstellungscodes`). Die Seite «Sicherheit» zeigt sie einmal, mit «Codes kopieren», «Als Datei speichern» und «Ich habe sie gespeichert». Ein weiterer Faktor bringt keine neuen Codes.
  - Die Karte «Wiederherstellungscodes» zeigt «Noch 9 von 10 übrig.»; ab drei übrigen Codes rät sie, neue zu erzeugen. «Neue Codes erzeugen» fragt zuerst und macht die alten ungültig (nur mit bestätigtem zweitem Faktor, `POST /v1/auth/recovery-codes`). Konten, die ihren Faktor vor diesem Abschnitt eingerichtet haben, sehen «Codes erzeugen».
  - Wird der letzte Faktor entfernt, gehen auch die Codes; der nächste erste Faktor bringt neue.
  - **Anmelden:** Auf «Bestätige, dass du es bist» gibt es «Wiederherstellungscode verwenden». Gross- und Kleinschreibung, Leerzeichen und Bindestriche sind egal. Jeder Code gilt einmal (eine einzige Anweisung entscheidet, auch bei gleichzeitigen Versuchen). Die Versuche zählen zur selben Grenze wie die App-Codes (`SECOND_FACTOR_ATTEMPTS_PER_ACCOUNT_PER_HOUR`). Jede Verwendung steht im Protokoll (`account.recovery_code_used`, mit der Zahl der übrigen).
  - **Support:** Im Admin-Bereich zeigt «Support» beim zweiten Faktor die übrigen Codes und «Zweiten Faktor zurücksetzen». Der Dialog verlangt «Grund und Prüfung» (wie die Identität geprüft wurde) und entfernt alle Passkeys, die App und die Codes und meldet die Person auf allen Geräten ab (`POST /v1/admin/accounts/:userId/second-factor/reset`, Eintrag `support.second_factor_reset` mit Anzahl). Danach meldet sie sich mit dem E-Mail-Link an und richtet einen neuen Faktor ein. Das eigene Konto setzt niemand selbst zurück (`409 own_account`); das macht ein anderer Admin.
  - Kontolöschung entfernt die Codes mit (`forgetSignIn`).
- **Nicht gebaut:** Eine E-Mail an die Person, wenn ein Code verwendet oder der Faktor zurückgesetzt wurde. Die Entscheidung nennt sie nicht; sie wäre eine sinnvolle Ergänzung (neue Frage, falls gewünscht).
- **Nachgetragen:** Ein Test in `apps/api/test/onboarding.test.ts` erwartete die Support-Adresse aus F-37 noch nicht; seit dem F-37-Commit schlug er fehl. Korrigiert.
- **Tests:** DB `accounts.test.ts` (einmal ausgeben, einmal verwenden, nur eigene, erneuern, gleichzeitige Versuche, mit dem letzten Faktor weg, Support-Reset mit Protokoll): 30 bestanden, DB gesamt 596. API `second-factor.test.ts` (Codes nur beim ersten Faktor, Format, nur Hashes gespeichert, Anmelden mit Code in jeder Schreibweise, fremder und verbrauchter Code, Grenze der Versuche, Erneuern nur mit Faktor, neue Codes nach dem letzten Faktor): 27 bestanden; `admin.test.ts` (Ansicht, nur Admins, Grund nötig, 404, nicht das eigene Konto, Abmeldung, Protokoll); Mandanten-Matrix mit den drei neuen Routen; API gesamt 1027 bestanden. Web 422 bestanden. Browser in Chromium 1440 und 390 px: neuer Fall in `auth.spec.ts` (Codes nach der App, Anmelden mit falschem und richtigem Code, neue Codes, Support-Reset, Anmelden danach nur mit Link, Barrierefreiheit), dazu `auth`, `moderation`, `auszahlung` ganz: 46 bestanden.
- **Ansicht:** Codes, Bestätigung mit Code und Support-Dialog bei 390 und 1440 px angesehen. Auf dem Handy stehen die Codes in einer Spalte, sonst in zwei.

## F-50 Fan-Bereich: Weg nach der Anmeldung

Punkte 2 bis 4 (Bibliothek, Fortsetzen, Datenexport) und von Punkt 1 die Navigation, «Deine Bibliothek» auf den Creator-Seiten und der Weg aus «Mein Bereich» und dem Studio waren schon gebaut. Neu ist der offene Teil von Punkt 1:

- **Gebaut:**
  - Wer sich über «/anmelden» anmeldet, keine Creator-Seite hat und das Onboarding nie begonnen hat (keine Seite angelegt, kein Geburtsdatum angegeben), landet in der Bibliothek. Wer über «/start» kommt, geht wie bisher ins Onboarding; wer es begonnen oder abgeschlossen hat, kommt wie bisher dorthin oder nach «Mein Bereich».
  - Das gilt für alle Wege: Link per E-Mail (die Absicht steht im Link: `#token=…&ziel=bibliothek`, so gilt sie auch in einem anderen Browser, F-33), Apple und Google (`intent` wird mit dem Ablauf in Redis gehalten) und Passkey auf «/anmelden». Ein offener zweiter Faktor reicht das Ziel weiter (`/anmelden/bestaetigen?ziel=bibliothek`).
  - API: `POST /v1/auth/link` und `GET /v1/auth/oauth/:provider` nehmen `intent` (`start` oder `sign_in`, Vorgabe `start`). Das Ziel entscheidet nur zwischen Onboarding und Bibliothek; es gibt keine Rechte.
- **Tests:** API `auth.test.ts` und `oauth.test.ts` (Link ohne und mit Ziel, unbekannte Absicht abgelehnt, Google mit Ziel): 72 bestanden. Web 422 bestanden. Browser in Chromium 1440 und 390 px: neuer Fall in `auth.spec.ts` (neues Konto über «/anmelden» landet in der Bibliothek, über «/start» im Onboarding, Barrierefreiheit), `auth` und `onboarding` ganz 44 bestanden. Der Test-Helfer für Anmeldelinks liest das Ziel jetzt mit; die ganze Browser-Testreihe lief danach: 255 bestanden, 3 fehlgeschlagen (`mein-bereich.spec.ts` «edits the page where it stands» bei 1440 px, zwei Fälle in `mitgliedschaften.spec.ts` bei 390 px mit «Execution context was destroyed»). Alle drei fielen in die Minuten, in denen ich parallel am Code von F-05 arbeitete und der Entwicklungsserver dadurch neu lud; einzeln wiederholt liefen alle drei in beiden Breiten durch (6 bestanden).
- **Ansicht:** keine neue; die Bibliothek ist die aus Abschnitt 18.

## F-05 Abschnitte des Baukastens: FAQ und «Termine»

- **Gebaut:**
  - **FAQ** als eigener Abschnitt der Seite. Anders als die übrigen Abschnitte gehört er zu keiner Funktion (Area): Ein- und Ausblenden schaltet nur ihn (`pages.faq_shown`), die Funktionen und das Onboarding bleiben unberührt. Er lässt sich wie die anderen verschieben und kommt über «Abschnitt hinzufügen» auf die Seite.
  - Fragen mit Antwort in der neuen Tabelle `faq_entries` (je Creator, über die Mandantenbindung nach `creator_id` gefiltert). Frage eine Zeile, höchstens 200 Zeichen; Antwort höchstens 2000 Zeichen, mit Absätzen; beide getrimmt und nicht leer, in der API und als Prüfregel der Datenbank. Höchstens 30 Fragen je Seite; die Zählung läuft unter der Sperre der Seite, so dass gleichzeitiges Hinzufügen die Grenze nicht überschreitet.
  - API: `POST /v1/creators/:id/page/faq`, `PUT …/faq/:entryId`, `POST …/faq/:entryId/move` (eine Stelle hoch oder runter), `DELETE …/faq/:entryId`; nur das Team der Seite. Die Seite für Fans liefert den Abschnitt nur, solange er eingeblendet ist und mindestens eine Frage hat; ausgeblendet liefert der Server die Fragen nicht aus.
  - «Mein Bereich»: Liste der Fragen mit Vorschau der Antwort, Verschieben mit Pfeilen (der Fokus bleibt auf der Frage), Dialog «Frage hinzufügen» / «Frage bearbeiten» mit «Frage speichern» und «Löschen» (mit Rückfrage wie bei Stufen und Produkten), Leerzustand «Noch keine Fragen», Zähler «2 von 30 Fragen». Fans sehen jede Frage als aufklappbares Element (`<details>`), das ohne Skript mit Tastatur und Bildschirmleser funktioniert.
  - **«Termine»** steht unter «Abschnitt hinzufügen» mit «Kommt später», wie Kurse und Forum, und lässt sich nicht hinzufügen; die API lehnt ihn ab (`section_unavailable`). Abschnitte, die sich hinzufügen lassen, stehen dort jetzt vor denen, die später kommen.
  - Die Vorlage hat keine FAQ; Dialog und Liste sind aus den Bauteilen der Stufen- und Produktdialoge und der Abschnittswerkzeuge gebaut, die Texte im Ton der vorhandenen Leerzustände.
- **Tests:** Domäne 587 bestanden (neu: Abschnitte, Schalter der FAQ, Längen und Normalisierung). Datenbank 601 bestanden (neu: Schalter mit der Reihenfolge gespeichert, Hinzufügen/Ändern/Verschieben/Löschen, Grenze bei 33 gleichzeitigen Anfragen, Trennung zwischen Creators, Prüfregeln der Tabelle). API 1037 bestanden (neu in `page.test.ts`: Schalter unabhängig von Funktionen und Studio, Bearbeiten nach erneutem Lesen, Fehlercodes und Grenze, Fan-Ansicht nur eingeblendet, fremde Fragen; Mandanten-Matrix mit vier neuen Routen und einer Geheim-Frage von Creator A). Web 422 bestanden. Browser Chromium 1440 und 390 px: neuer Fall in `mein-bereich.spec.ts` (Hinzufügen mit Pflichtfeldern, Verschieben, Bearbeiten, Neuladen, Fan-Ansicht mit Aufklappen, Löschen, Ausblenden, Barrierefreiheit), dazu `mein-bereich`, `studio`, `veroeffentlichen`, `onboarding`, `symbol`, `gallery` ganz: 80 bestanden. Die Barrierefreiheitsprüfung fand zuerst einen Fehler (Name der Schaltfläche ohne den sichtbaren Antworttext); behoben, indem nur die Frage die Schaltfläche ist und die ganze Zeile sie auslöst.
- **Ansicht:** bei 390 und 1440 px geprüft, Fotos in `bilder/30-entscheide/` (`faq-edit-*`, `faq-fan-*`, `faq-dialog-390`).
- **Offen:** keine Vorlage für die FAQ; falls Alexander sie anders haben will, sind es nur Darstellung und Texte.

## F-38 Design der Seite: Schrift, Modus und Logo

- **Gebaut:**
  - **Schrift:** «Klar» (Standard, wie die Vorlage) und «Elegant» (Name und Abschnittstitel in Instrument Serif kursiv, Text weiter in Instrument Sans). Nur Schriften, die schon im Projekt liegen.
  - **Modus:** «Hell» (Standard), «Dunkel» und «Wie das Gerät» (`prefers-color-scheme`). Die dunklen Farben kommen aus den Tokens der Vorlage: Fläche `#242333`, Text `#fbf7ef`, Linien `#423d55`, gedämpfte Schrift `#b9b4c4`. Die fest eingetragenen Weisstöne der Seite (Karten, Felder, Auswahlen, Glas, Kacheln) sind dazu zu Variablen geworden; in `@aera/ui` sind es `--surface` (Felder, Chips, helle Knöpfe) und `--ink-hover` (schwarze Knöpfe beim Darüberfahren). Die Farbe der Seite bleibt in beiden Modi gleich. Dialoge, die auf der Seite aufgehen (Beitritt, Kauf, Melden), behalten ihre hellen Farben.
  - **Logo:** neuer Zweck `logo` der Medien (öffentlich wie Profil- und Titelbild, nach der Prüfung des Workers als WebP 600 px breit, Transparenz bleibt). Es steht im Kopf der Seite an Stelle des Namens; der Name bleibt als Alternativtext des Logos für Screenreader und Suchmaschinen, das Profilbild bleibt. Fans sehen das Logo erst, wenn es geprüft ist. Eine Prüfregel der Datenbank (`aera_page_media_guard`, jetzt auch für `logo_id`) lässt nur eigene Medien mit dem Zweck `logo` zu.
  - Gespeichert in `themes.font`, `themes.mode` und `pages.logo_id`; die API nimmt `font`, `mode` und `logoId` in `PATCH /v1/creators/:id/page` an und liefert sie in der Editor- und der Fan-Ansicht. Die Links-Seite zeigt Schrift, Modus und Logo ebenso.
  - Bedienung: Am Titelbild steht neben «Farbe» der Knopf «Aussehen»; er öffnet den Dialog «Aussehen deiner Seite» mit Schrift, Modus und Logo (hochladen, ersetzen, entfernen). Jede Wahl wird sofort gespeichert, wie die Farbe. Im Studio unter «Einstellungen» zeigt die Karte «Design» die Einstellung («Schrift «Elegant», Modus «Dunkel».») und öffnet mit «Aussehen ändern» denselben Dialog.
  - Nebenbei behoben (zu F-05): Beim Löschen eines Kontos blieben die Fragen der FAQ stehen. Die Löschung entfernt sie jetzt, ebenso den Verweis auf das Logo; der Test der Kontolöschung prüft beides.
- **Abweichungen vom Vorschlag:**
  - **Kein SVG als Logo.** Ein SVG kann Skripte, externe Verweise und Angriffe über Entitäten enthalten. Es sicher zu machen hiesse, es im Worker zu bereinigen oder in ein Rasterbild umzurechnen; beides wäre eine neue Angriffsfläche für eine Datei, die öffentlich ausgeliefert wird. Angenommen werden PNG, JPG und WebP wie beim Profilbild. Ein transparentes PNG deckt den Fall «Logo ohne Hintergrund» ab. Eingetragen bei F-38 in `docs/OFFENE-FRAGEN.md`.
  - **Eigener Knopf statt «Weitere Einstellungen» im Farbmenü.** Das Farbmenü ist eine kleine Palette über dem Titelbild; ein Dialog daraus hätte ein Menü über einem Menü gegeben. Der Knopf «Aussehen» steht direkt daneben.
  - **Beim Bearbeiten bleibt die Seite hell.** Die Werkzeuge im Editor (Chips, Kamera, Verschiebe- und Bearbeitungsknöpfe) sind für die helle Seite gestaltet. Schrift und Logo zeigt der Editor sofort, den dunklen Modus die Fan-Ansicht und die öffentliche Seite; der Dialog sagt das unter «Modus». Damit entfällt auch die helle Linie unter der dunklen Kopfleiste.
- **Tests:** Domäne 587 bestanden. Medien 10 bestanden (Logo als öffentliches Bild mit der Variante `w600`). Datenbank 603 bestanden (neu: Logo nur mit Zweck `logo` und nur vom eigenen Creator; Standardwerte von Schrift und Modus; Löschung mit FAQ und Logo). API 1039 bestanden (neu: Schrift und Modus speichern und ablehnen, Logo in der Fan-Ansicht erst nach der Prüfung, Original des Logos nicht öffentlich, nur die Variante). Worker 292 bestanden (transparentes PNG 1200×300 wird WebP 600×150 mit Alphakanal). Web 422 bestanden. Lint und Typprüfung aller betroffenen Pakete ohne Fehler. Browser Chromium 1440 und 390 px: neuer Fall in `mein-bereich.spec.ts` (Elegant und Dunkel wählen, Logo hochladen, Fan-Ansicht dunkel mit Logo als Überschrift, Studio-Karte, «Wie das Gerät» mit hellem und dunklem Gerät, Logo entfernen, Barrierefreiheit). Der erste Lauf bei 390 px fand einen Fehler: Der Knopf «Aussehen» zeigt dort nur das Symbol und hatte keinen Namen; behoben mit festem Namen. Danach alle Browser-Tests (Chromium 1440 und 390 px, alle Specs): 262 bestanden.
- **Ansicht:** bei 390 und 1440 px geprüft, Fotos in `bilder/30-entscheide/` (`look-dialog-*`, `look-edit-*`, `look-fan-dark-*`).
- **Offen:** Weitere Schriften erst mit einer Lizenz, die das Einbetten auf fremden Seiten erlaubt.

## F-31 Sprachwahl: Ort und Adressen

- **Gebaut:**
  - **Adressen:** Die Startseite und «Entdecken» haben eine englische Fassung unter `/en` und `/en/entdecken`. Eine Adresse mit `/en` ist immer englisch, die ohne immer deutsch. Wer Englisch gewählt hat oder ohne Wahl einen englischen Browser hat, wird von der deutschen auf die englische Adresse geleitet (307, Suche und Kategorie bleiben); eine geteilte `/en`-Adresse bleibt für alle englisch. Alle anderen Seiten haben weiter eine einzige Adresse und folgen der Wahl oder dem Browser; `/en/…` für sie leitet auf die Adresse ohne `/en` (308). Creator-Seiten bleiben ohne Sprachpräfix; ihre Bedienelemente folgen der Wahl des Fans, die Texte des Creators bleiben, wie er sie schreibt.
  - Suchmaschinen sehen auf beiden Seiten `canonical` und die Alternativen `hreflang` (`de-CH`, `en`, `x-default` = deutsch). Ohne `Accept-Language` (Suchmaschinen) bleibt die deutsche Adresse deutsch.
  - Umgesetzt im Proxy (`apps/web/src/proxy.ts`), der die Sprache der Adresse als Kopfzeile an die Seite gibt; nur der Proxy setzt sie, eine mitgeschickte wird verworfen. Die Regeln stehen in `apps/web/src/i18n/paths.ts`. Die Sprachlogik von `@aera/i18n` liegt jetzt ohne die Texte in `@aera/i18n/locale`, damit der Proxy die Kataloge nicht lädt.
  - **Ort der Sprachwahl:** in der Fusszeile der Startseite und von «Entdecken» (auf dem dunklen Grund der Fusszeile), in der Fusszeile jeder Creator-Seite und der Links-Seite neben «Seite melden». In den Konto-Einstellungen stand sie schon (oben neben der Wortmarke, auf allen Seiten des eigenen Bereichs). Ohne JavaScript funktioniert sie auch: ein Formular, das die Wahl speichert und auf die passende Adresse zurückführt (nur Pfade dieser Website).
  - Die Wahl gilt jetzt für die ganze Domain: Das Cookie wird für die Domain der Plattform gesetzt, wie das Anmelde-Cookie, so dass eine Wahl auf einer Creator-Seite auch auf der Plattform gilt und umgekehrt.
- **Tests:** i18n 11 bestanden. Web 427 bestanden (neu `paths.test.ts`: Präfix lesen, Adressen je Sprache mit Suche und Anker, Alternativen, nur eigene Rücksprungpfade). Browser Chromium 1440 und 390 px: neues `sprache.spec.ts` (Alternativen und `canonical`, Umschalten in der Fusszeile nach `/en`, Wahl bleibt mit Suche, `/en/anmelden` leitet um, zurück nach Deutsch mit Suche, englischer Browser kommt auf `/en`, geteilte `/en`-Adresse bleibt englisch, Umschalten auf einer Creator-Seite gilt danach im Konto, Barrierefreiheit); mit `startseite.spec.ts` und `gallery.spec.ts`: 48 bestanden. Danach alle Browser-Tests: 267 bestanden, 1 fehlgeschlagen: `bibliothek.spec.ts` «lists what a fan holds and picks audio up where it stopped» bei 390 px (Seite einmal 471 px breit statt höchstens 390). Einzeln fünfmal wiederholt: fünfmal bestanden. Die Ursache habe ich nicht gefunden; der Fall bleibt zu beobachten.
- **Ansicht:** bei 390 und 1440 px geprüft, Fotos in `bilder/30-entscheide/` (`sprache-start-*`, `sprache-seite-*`).
- **Offen:** nichts.

## F-39 Woher Aera das Land für die Währung kennt

- **Gebaut:**
  - **Fans:** Auf der Creator-Seite und der Links-Seite zeigt Aera zuerst die Währung, die der Fan früher gewählt hat; sonst die Währung der Region seiner Browsersprache (Schweiz und Liechtenstein CHF, Euroraum EUR, USA USD); sonst die Hauptwährung des Creators. Nur Währungen, in denen die Seite Preise hat; hat die Region eine Währung, die Seite aber keine Preise darin, gilt die Hauptwährung. Die Region ist die der bevorzugten Sprache mit Region (`de-CH, en-US;q=0.8` → CH). Euroraum: die 21 Mitglieder seit dem 1.1.2026 (mit Bulgarien) und Andorra, Monaco, San Marino und Vatikan, die den Euro mit Abkommen führen.
  - Der Umschalter «Preise in» merkt sich die Wahl ein Jahr lang in einem Cookie für die ganze Domain; sie gilt so auf allen Creator-Seiten. Die Wahl wird auf dem Server gelesen, die Seite kommt also gleich in der richtigen Währung. Die Links-Seite zeigt die Preise ebenso in dieser Währung, wo ein Angebot einen Preis darin hat.
  - **Creator:** Die Hauptwährung bleibt zuerst CHF und ist wie bisher bei den Angeboten unter «Weitere Einstellungen» änderbar. Neu: Liegt das Auszahlungskonto in einem Land mit anderer Währung, zeigt das Studio unter «Einnahmen» bei «Auszahlungen» den Hinweis «Währung: Dein Auszahlungskonto ist in Deutschland. Dort zahlt man in EUR; deine Hauptwährung ist CHF. Aera stellt sie nicht selbst um.» mit «Auf EUR umstellen». Aera stellt nichts selbst um.
  - Regeln in `packages/domain/src/money/region.ts` (`currencyOfCountry`, `regionsOfLanguages`, `fanCurrencyOf`). Die Datei ist versehentlich schon mit dem Commit von F-31 ins Repository gekommen, noch ohne Verwendung.
- **Tests:** Domäne 594 bestanden (neu: Währung je Land, Regionen der Browsersprache, Reihenfolge Wahl → Region → Hauptwährung). Web 427 bestanden (neu in `seo.test.ts`: Preise der Links-Seite in der Währung des Fans). Browser Chromium 1440 und 390 px: neues `waehrung.spec.ts` (Browser in Deutschland sieht EUR mit dem eigenen EUR-Preis, Wahl CHF bleibt nach Neuladen und auf der Links-Seite, Browser in den USA USD, Browser in Grossbritannien die Hauptwährung; Hinweis im Studio bei einem Konto in Deutschland, nichts ändert sich von selbst, «Auf EUR umstellen» stellt um und der Hinweis verschwindet; Barrierefreiheit): 4 bestanden. Beim ersten Lauf gefunden und behoben: Der Knopf im Studio rief einen falschen Pfad auf; bei 390 px war sein Text zu lang und ist jetzt kürzer. Ganze Browser-Suite danach: 272 bestanden, keiner fehlgeschlagen (14 Minuten).
- **Ansicht:** bei 390 und 1440 px geprüft, Fotos in `bilder/30-entscheide/` (`waehrung-fan-*`, `waehrung-studio-*`).
- **Offen:** nichts.

## F-44 Was die «Länge des Anrisses» einstellt

- **Gebaut (Lesart 1):**
  - Im Dialog «Milchglas» (für die Seite und als eigenes Milchglas eines Beitrags) gibt es neu «Länge des Anrisses» mit «Kein Anriss» (Standard, wie bisher), «Kurz» (etwa 200 Zeichen) und «Lang» (etwa 500 Zeichen). Der Hinweis sagt: «Gilt für Beiträge ohne Marke [Ab hier gesperrt]. Mit Marke ist der Anriss der Text über der Marke.»
  - Bei einem Beitrag ohne Marke bekommt ein Fan ohne Zugang den Anfang des Texts bis zum letzten Satzende innerhalb der Länge; ein Absatz zählt als Satzende. Fehlt ein Satzende in der zweiten Hälfte der Länge, wird am letzten Wortende gekürzt und «…» angehängt. Ein Anriss zeigt nie mehr als die Hälfte des Texts. Ein einzelnes Wort, das länger ist als die Länge, ergibt keinen Anriss statt eines halben Worts. Die Platzhalterzeilen darunter stehen für den Rest.
  - Mit Marke gilt immer die Marke; «Nur den Titel» und «Nichts» zeigen weiter keinen Text. Wer den Beitrag lesen darf, bekommt ihn ganz.
  - Dieselbe Regel gilt für die Beitrags-E-Mail an Fans ohne Zugang.
  - Regeln in `packages/domain/src/posts/teaser.ts` (`teaserOf`, `refusedBody`). Datenbank: `pages.glass_teaser` (Standard `none`) und `posts.glass_teaser`, das zum eigenen Milchglas gehört (`posts_glass_whole` prüft jetzt acht Spalten; bestehende Beiträge mit eigenem Milchglas bekommen `none`). Migration `20261215140000_anriss`.
- **Abweichung vom Vorschlag:** Der Vorschlag sagte, der Server teile den Text beim Speichern. Gebaut ist: Der Server schneidet den Anriss bei jeder Auslieferung an einen Fan ohne Zugang zu. Gespeichert bleibt der Text, wie der Creator ihn geschrieben hat. Sonst müsste eine Änderung am Milchglas der Seite alle Beiträge neu schreiben, und der Editor zeigte eine Marke, die niemand gesetzt hat. Das Ziel des Vorschlags gilt unverändert: Was hinter dem Anriss liegt, verlässt den Server nicht (API-Test prüft die rohe Antwort).
- **Tests:**
  - Domäne: 11 neue Tests (Satzende, Anführungszeichen und Absatz, Wortende mit «…», höchstens die Hälfte, kein halbes Wort, Zeichen statt Code-Einheiten, Marke geht vor).
  - Datenbank: neu, dass Seite und Beitrag den Anriss speichern und das eigene Milchglas ohne Anriss abgewiesen wird.
  - API: neuer Test (ohne Anriss alles gesperrt; «Kurz» und «Lang» mit Satzende und richtiger Restlänge; die rohe Antwort enthält Satz 20 nicht; das eigene Milchglas geht vor; mit Marke die Marke; Mitglied liest alles; «Nur den Titel» ohne Text; ungültige Werte 400).
  - Worker: neuer Test für die Beitrags-E-Mail.
  - Ergebnisse: Domäne, Datenbank, Worker und Web bestanden. Die API hatte beim ersten Lauf 1 Fehler in `media.test.ts`: Der Test schrieb das eigene Milchglas ohne die neue Spalte. Nach der Behebung: API 1040 bestanden.
  - Browser Chromium 1440 und 390 px: neuer Test in `milchglas.spec.ts` (ohne Anriss kein Text, «Kurz» wählen, Fan sieht Satz 1 und nicht Satz 20, Mitglied liest alles; Barrierefreiheit): 2 bestanden. Ganze Browser-Suite danach: 274 bestanden, keiner fehlgeschlagen (15 Minuten). Beim ersten Lauf fiel die Prüfung auf den Seiteninhalt durch, weil «Mein Bereich» dem Creator den ganzen Text für den Editor mitgibt; geprüft wird jetzt die Karte in der Fan-Ansicht, die rohe Antwort an Gäste prüft der API-Test.
- **Ansicht:** bei 390 und 1440 px geprüft, Fotos in `bilder/30-entscheide/` (`anriss-dialog-*`, `anriss-fan-*`).
- **Offen:** nichts.

## F-47 Was eine Serie von einer Sammlung unterscheidet

- **Gebaut:**
  - **Anlegen:** Im Dialog «Sammlungen» wählt der Creator beim Anlegen die Art: «Sammlung» (die neuesten Beiträge zuerst) oder «Serie» (Teile in fester Reihenfolge). Danach bleibt die Art, wie gewählt; beim Bearbeiten steht das als Hinweis da. Die Liste zeigt «Serie, 3 Teile».
  - **Teile:** Ein Beitrag kommt wie bisher in seinen weiteren Einstellungen in eine Serie. Dort heisst sie «Die Reise (Serie)». Ein Beitrag ist in höchstens einer Serie; wer eine zweite wählt, ersetzt die erste, und die API weist zwei Serien mit `series_one` ab. Neue Teile kommen ans Ende.
  - **Reihenfolge:** Bei einer Serie öffnet «Reihenfolge von … ändern» die nummerierten Teile mit «nach oben» und «nach unten». Der Fokus bleibt beim verschobenen Teil. Gespeichert wird mit «Reihenfolge speichern». Entwürfe und geplante Teile stehen mit ihrem Stand dabei. Hat sich die Serie inzwischen geändert, weist die API die Reihenfolge ab (`series_order_stale`), und der Dialog sagt das.
  - **Fans:** Jede Karte eines Teils zeigt «Teil 2 von 5 · Die Reise» und, ausser beim letzten Teil, den Link «Nächster Teil». Er springt zum nächsten Teil und setzt den Fokus dorthin. Ist der Teil nicht geladen, zeigt die Seite die Serie und lädt nach, bis er da ist. Wählt ein Fan die Serie im Filter, stehen die Teile in ihrer Reihenfolge statt neueste zuerst, auch über mehrere Seiten. Eine Suche zeigt weiter die neuesten zuerst.
  - **Zählen:** Gezählt werden nur die Teile, die dieser Fan findet. Ein Teil, der für ihn verborgen ist (M-8 «Nichts»), zählt nicht mit, damit die Zahlen ihn nicht verraten. Ein Mitglied sieht ihn und zählt ihn.
  - **Umsetzung:**
    - Regeln in `packages/domain/src/posts/organize.ts` (`seriesPart`, `seriesOrderProblem`).
    - Datenbank: `collections.kind` und `collection_posts.position` mit Index. Die bestehenden Einträge sind nach dem Zeitpunkt des Hinzufügens nummeriert. Migration `20261215150000_serien`.
    - Neuer Endpunkt `PUT /v1/creators/:creatorId/collections/:collectionId/order`, in der Mandanten-Matrix geprüft.
- **Tests:**
  - Domäne 608 bestanden (neu: Arten, Teilnummer unter dem, was ein Leser findet, Prüfung der Reihenfolge).
  - Datenbank 604 bestanden (neu: neuer Teil ans Ende, Platz bleibt beim Speichern, Position nie negativ).
  - API 1043 bestanden. Neu sind zwei Tests:
    - Anlegen als Serie, Teile in Reihenfolge, Entwürfe im Editor und nicht bei Fans, neue Reihenfolge, veraltete oder doppelte Reihenfolge, Reihenfolge einer Sammlung, unbekannte Serie, zwei Serien je Beitrag.
    - Verborgener Teil nicht gezählt und nicht genannt; 22 Teile über zwei Seiten in Reihenfolge; Suche in einer Serie.
    - Mandanten-Matrix mit dem neuen Endpunkt.
  - Worker 293 und Web 428 bestanden (neu: Teil verschieben, zweite Serie ersetzt die erste, Art beim Anlegen).
  - Browser Chromium 1440 und 390 px, neuer Test in `sammlungen.spec.ts`: Serie anlegen, Teile ordnen mit Fokus, Fan sieht «Teil 1 von 3 · Die Reise», kein «Nächster Teil» beim letzten Teil, Filter in Reihenfolge, «Nächster Teil» setzt den Fokus, Barrierefreiheit. Ergebnis: 2 bestanden.
  - Beim ersten Lauf fiel der Test durch, weil der Abschnitt «Beiträge» erst mit einem Beitrag erscheint; der Test legt jetzt zuerst die Serie und ihre Teile an.
  - Ganze Browser-Suite danach: 276 bestanden, keiner fehlgeschlagen (14,7 Minuten).
- **Ansicht:** bei 390 und 1440 px geprüft, Fotos in `bilder/30-entscheide/` (`serie-anlegen-*`, `serie-reihenfolge-*`, `serie-fan-*`).
- **Offen:** Ein Beitrag in einer Serie im Papierkorb, der danach in eine zweite Serie kommt, wäre nach dem Zurückholen der ersten in zwei Serien. Die Fan-Ansicht zeigt dann die erste. Das ist ein Randfall, und Daten gehen dabei nicht verloren.

## F-46 Kommentare: Name der Fans, Reaktionen, Anpinnen

- **Gebaut:**
  - **Anzeigename:**
    - Beim ersten Kommentar fragt der Dialog «Wähl deinen Anzeigenamen» nach einem Namen mit 2 bis 40 Zeichen. Danach wird der Kommentar gesendet.
    - Der Name gilt bei allen Creatorn. Er lässt sich im Konto unter «Daten» in der neuen Karte «Anzeigename» ändern.
    - Mit der Löschung des Kontos verschwindet er (Prüfung `users_anonymized_blank`).
    - Endpunkte `GET` und `PUT /v1/me/profile`.
  - **Kommentare:**
    - Unter jedem Beitrag, den ein Fan ganz lesen darf, steht «Kommentieren» oder «3 Kommentare». Das öffnet die Kommentare darunter: der angepinnte zuerst, dann die ältesten zuerst, je 30 und dann «Weitere Kommentare laden».
    - Schreiben kann, wer angemeldet ist und den Beitrag ganz lesen darf. Das entscheidet die eine Zugriffsprüfung (Regel 1). Wer den Beitrag nicht lesen darf, bekommt auch keine Kommentare (`no_access` oder 404).
    - Ein Besucher ohne Konto liest mit und sieht «Melde dich an, um zu kommentieren.».
    - Es gibt eine Ebene Antworten.
    - Eigene Kommentare lassen sich löschen; das Team löscht jeden Kommentar unter seinen Beiträgen. Gelöscht wird nach einer Rückfrage. Ein gelöschter Kommentar mit Antworten bleibt als «Dieser Kommentar wurde gelöscht.» stehen.
    - Das Team schreibt unter dem Namen der Seite, gekennzeichnet mit «Creator».
    - Höchstens 2000 Zeichen.
    - Grenze von 30 Kommentaren je Person und Stunde. Das ist ein Beispielwert, einstellbar mit `COMMENTS_PER_USER_PER_HOUR`.
  - **Herz:**
    - Ein Herz je Person und Beitrag, mit der Zahl daneben. Es gibt das Herz nur, wer den Beitrag lesen darf.
    - Ohne Konto führt das Herz zur Anmeldung.
  - **Anpinnen:**
    - Das Team pinnt je Beitrag einen Kommentar an. Dieser steht oben mit «Angepinnt».
    - In «Mein Bereich» hält «Oben anpinnen» bis zu drei veröffentlichte Beiträge oben unter «Beiträge». Fans sehen sie dort mit «Angepinnt», sonst nirgends doppelt.
    - Ein vierter Beitrag wird abgewiesen (`pinned_posts_full`, Regel AE032 in der Datenbank).
  - **Milchglas:** «Anzahl Kommentare» ist eine weitere Angabe im Milchglas (M-7), für die Seite und je Beitrag. Ist sie an, sehen Fans ohne Zugang die Zahl, sofern es Kommentare gibt.
  - **Moderation:**
    - Ein Kommentar lässt sich unter dem Beitrag melden, nur als Regelverstoss. Er kommt in die Warteschlange.
    - Die Prüfung zeigt den Beitrag, wer geschrieben hat, das Datum und den Text.
    - Gesperrt sehen ihn und seine Antworten niemand mehr. Die Person, die ihn geschrieben hat, bekommt die Nachricht der Moderation.
  - **Namen an weiteren Stellen:**
    - Die Mitgliederliste im Studio zeigt den Namen, die E-Mail-Adresse klein darunter, wie die Vorlage. Die Suche heisst «Name oder E-Mail» und findet beides. Der CSV-Export hat die Spalte «Name» vorne.
    - Das Postfach des Teams nennt Fans ebenso mit dem Namen. Sein Code sagt, es nenne Fans wie die Mitgliederliste.
    - Stream-Alerts nennen den Namen vorne, wie die Vorlage («Lea ist jetzt Mitglied», «Noah schickt CHF 5», «Mia hat etwas gekauft»). So war es in F-74 entschieden («Namen im Alert kommen mit F-46»).
    - Testalerts und Fans ohne Namen bleiben ohne Namen. Die E-Mail-Adresse erscheint nie im Stream.
  - **Daten:** Der Datenexport des Fans enthält seine Kommentare und Herzen. Bei der Löschung des Kontos verlieren seine Kommentare den Text, und seine Herzen gehen weg. Kommentare des Teams unter dem Namen der Seite bleiben.
  - **Umsetzung:**
    - Regeln in `packages/domain/src/posts/comments.ts`.
    - Tabellen `post_comments` und `post_hearts` mit Prüfungen in der Datenbank (AE031: Antwort nur auf einen Kommentar desselben Beitrags, Löschen endgültig).
    - Migrationen `20261215160000_kommentare_werte` und `20261215160100_kommentare`.
    - Routen in `apps/api/src/routes/comments.ts`, alle in der Mandanten-Matrix.
    - Oberfläche in `apps/web/src/components/page/Comments.tsx`.
- **Tests:**
  - Domäne 614 bestanden (neu: Name und Kommentar prüfen, Kommentarzahl im Milchglas, Testalerts ohne Namen).
  - Datenbank 616 bestanden:
    - neu `comments.test.ts` mit 12 Tests: Antworten, Löschen endgültig, Sperre, Grenze von drei angepinnten Beiträgen, Kontolöschung;
    - Mitgliedersuche nach Name;
    - Namen in Stream-Alerts und Postfach.
  - API 1065 bestanden:
    - neu `comments.test.ts` mit 11 Tests: Lesen nur mit Zugang, Name vor dem ersten Kommentar, Team als Seite, Löschen, Anpinnen, Herz, Melden, Seiten;
    - Mandanten-Matrix mit allen neuen Endpunkten (345 bestanden);
    - CSV mit Namen;
    - Postfach mit Namen.
  - Worker 293, E-Mail 113, Konfiguration 78, Texte 11, Bauteile 65 bestanden.
  - Web 433 bestanden. Neu: die Kommentarliste beim Nachladen, Schreiben und Löschen, die Benennung der Alerts mit Namen und der Name in den Nachrichten der Quelle.
  - Browser Chromium 1440 und 390 px, neuer Test `kommentare.spec.ts` (2 bestanden). Er prüft:
    - Besucher ohne Konto;
    - Herz;
    - leerer Kommentar;
    - Namensdialog mit zu kurzem Namen;
    - Antwort des Teams mit «Creator»;
    - Anpinnen;
    - Melden ohne Wahl der Art;
    - Löschen mit stehender Antwort;
    - Name im Konto ändern;
    - Beitrag oben anpinnen;
    - Häkchen im Milchglas;
    - Barrierefreiheit.
  - `studio.spec.ts` prüft jetzt auch ein Mitglied mit Namen, die Suche danach und die CSV-Spalte.
  - Voller Browserlauf (278 Tests, 14.4 min): 272 bestanden, 6 fehlgeschlagen.
    - `einnahmen.spec.ts` las die Mitglieder-CSV noch ohne die neue Spalte «Name».
    - `stream-alerts.spec.ts` erwartete das Feld `name` nicht.
    - Beide Specs sind angepasst.
    - Die zwei Fehler in `onboarding.spec.ts` bei 1440 px kamen von einem Neuaufbau der Seite mitten im Lauf: Während er lief, war eine Quelldatei geändert worden.
    - Die drei Specs liefen danach einzeln bei 1440 und 390 px: 18 bestanden.
  - Beim ersten Lauf fiel die Barrierefreiheit durch: Der Name des Herz-Knopfs begann nicht mit der sichtbaren Zahl. Der Knopf heisst jetzt nach seinem Inhalt («1 Herz»). Ein Schritt ins Studio fiel durch, weil die Testseite keine Stufe hat; dieser Teil steht jetzt in `studio.spec.ts`.
- **Ansicht:**
  - Bei 390 und 1440 px geprüft, Fotos in `bilder/30-entscheide/`: `f46-kommentare-fan-*`, `f46-kommentare-team-*`, `f46-anzeigename-dialog-*`, `f46-konto-anzeigename-*`, `f46-beitrag-angepinnt-*`, `f46-studio-mitglieder-*`.
  - Keine Vorlage zeigt Kommentare. Sie sind nach F-06 aus den Bauteilen gebaut: Chips und Textknöpfe der Beitragskarte, Felder und Dialoge der Seite.
  - Herz und Nadel sind zwei neue Linien-Symbole im Stil der übrigen.
  - Beim ersten Foto stand das Feld im Namensdialog zu nah am Text; behoben.
- **Offen:** nichts aus F-46. Die Grenze von 30 Kommentaren je Stunde ist ein Beispielwert.

## F-41 Wie Fans der kostenlosen Follower-Stufe beitreten

- **Gebaut:**
  - **Folgen auf der Seite:**
    - Auf der kostenlosen Stufe führt «Mitglied werden» nicht in einen Checkout. Ein angemeldeter Fan folgt mit einem Klick.
    - Die Karte zeigt danach «Du folgst», «Neue Beiträge kommen per E-Mail.» und «Nicht mehr folgen».
    - Beiträge für Follower öffnen sich sofort an Ort und Stelle. Nach «Nicht mehr folgen» schliessen sie sich wieder.
    - Ein Screenreader hört «Du folgst jetzt …» oder «Du folgst … nicht mehr.».
  - **Besucher ohne Konto:**
    - «Mitglied werden» öffnet den Dialog «‹Seite› folgen». Er fragt nach der E-Mail-Adresse und prüft sie.
    - Aera schickt die E-Mail «Bestätige: Du folgst ‹Seite›». Ihr Knopf «Jetzt folgen» meldet an und legt dabei das Konto an, wie die Anmeldung (Abschnitt 3). Dann folgt der Fan der Seite und landet wieder auf ihr.
    - Ohne den Link geschieht nichts. Damit ist das Folgen per E-Mail bestätigt (Double-Opt-in).
    - Ob das rechtlich nötig ist, bleibt eine Rechtsfrage (F-17). Gebaut ist die strengere Form.
    - Der Link gilt nur im Browser, der ihn angefordert hat (F-33). Das Cookie dazu gilt für die Plattform-Domain, weil die Seite auf ihrer eigenen Adresse fragt und der Link auf der Plattform öffnet.
    - Verlangt das Konto einen zweiten Faktor, kommt dieser zuerst. Danach folgt der Fan auf der Seite selbst.
  - **Austreten:** Es gibt drei Wege.
    - «Nicht mehr folgen» auf der Seite.
    - «Nicht mehr folgen» in der Bibliothek, bei der Mitgliedschaft «Follower».
    - Der Abmeldelink jeder Beitrags-E-Mail. Er sagt vorher: «Bestellst du sie ab, folgst du der Seite nicht mehr: Beiträge für Follower siehst du dann nicht mehr.» «Rückgängig» stellt das Folgen wieder her.
    - Der Schalter unter Konto › Benachrichtigungen bleibt ein reiner E-Mail-Schalter. Wer dort die E-Mails ausschaltet, folgt weiter.
  - **Regeln:**
    - Das Zugriffsrecht hat die neue Herkunft «follow» (Regel 1). Diese Herkunft ist nicht bezahlt und zählt in keinem Umsatz.
    - Wer schon eine Stufe der Seite hält, folgt nicht zusätzlich (`already_member`).
    - Das Team folgt der eigenen Seite nicht. Wie bei bezahlten Stufen bleibt der Knopf stehen und sagt beim Klick «Deiner eigenen Seite folgst du nicht.».
    - Eine Seite, die offline geht, nimmt niemanden mehr auf (F-69).
    - Beim Folgen wird die E-Mail zu neuen Beiträgen eingeschaltet.
    - Zwei gleichzeitige Klicks ergeben ein einziges Folgen.
  - **Stufe gelöscht oder wiederhergestellt:**
    - Löscht der Creator die kostenlose Stufe, enden alle Folgen dieser Stufe.
    - Holt er sie aus dem Papierkorb zurück, folgen die Fans wieder, sofern sie inzwischen keine andere Stufe der Seite halten.
    - Eine kostenlose Stufe, der je jemand gefolgt ist, leert der Papierkorb nicht endgültig, weil der Verlauf an ihr hängt.
  - **Konto gelöscht:** Mit der Löschung des Kontos enden seine Folgen.
  - **Entdecken:** Folgen sind Zugriffsrechte auf eine Stufe. Darum zählt die Empfehlung im Feed gefolgte Creator jetzt mit, wie F-29 es vorsieht.
  - **Umsetzung:**
    - Tabelle `follows` mit Prüfungen in der Datenbank:
      - AE033: kein Löschen; ein Folgen beginnt nur auf einer kostenlosen, nicht gelöschten Stufe; es endet einmal.
      - Je Fan und Seite läuft höchstens ein Folgen.
      - Ein Zugriffsrecht mit Herkunft «follow» muss zu einem laufenden Folgen passen.
    - Migrationen `20261215170000_folgen_werte` und `20261215170100_folgen`.
    - `packages/db/src/follows.ts`.
    - Routen in `apps/api/src/routes/follows.ts`, alle in der Mandanten-Matrix.
    - Oberfläche in `apps/web/src/components/page/Following.tsx`.
- **Tests:**
  - Datenbank 616, Domäne 614, Zugriff 90, E-Mail 113, Worker 293, Konfiguration 78, Texte 11, Bauteile 65, Cron 44, Zahlungen 141 (2 übersprungen), Speicher 33, Medien 10 bestanden.
  - API 1078 bestanden:
    - neu `follows.test.ts` mit 10 Tests: Folgen und Austreten, Abweisungen (eigene Seite, keine kostenlose Stufe, Seite geht offline, schon Mitglied), zwei gleichzeitige Klicks, Link für Besucher samt Cookie für die Plattform-Domain, Abmeldelink und «Rückgängig», Bibliothek, Stufe löschen und wiederherstellen, Kontolöschung, Regeln der Datenbank;
    - Mandanten-Matrix mit den drei neuen Endpunkten;
    - Architekturregeln: `packages/db/src/follows.ts` ist als zweite Stelle nach den Bestellungen und Abos zugelassen, die Zugriffsrechte vergibt und beendet. Die Kontolöschung beendet Folgen ohne handgeschriebenes SQL.
  - Web 433 bestanden.
  - Lint und Typprüfung: 42 von 42 Aufgaben erfolgreich.
  - Browser Chromium 1440 und 390 px, neuer Test `folgen.spec.ts` (4 bestanden). Er prüft:
    - Das Team bekommt beim Klick die Abweisung.
    - Ein Fan folgt, und der Beitrag für Follower öffnet sich. Das Folgen bleibt nach dem Neuladen.
    - «Nicht mehr folgen» auf der Seite und in der Bibliothek.
    - Der Abmeldelink mit «Rückgängig».
    - Ein Besucher folgt mit dem Dialog, mit falscher und richtiger Adresse, und landet über den Link folgend auf der Seite.
    - axe ohne blockierende Befunde in allen Zuständen.
  - Ganzer Browser-Lauf: 282 bestanden (15,9 Minuten).
  - Fotos: `bilder/30-entscheide/f41-folgen-*.png`, `f41-folgen-dialog-*.png`, `f41-link-gesendet-*.png`, `f41-bibliothek-*.png` (je 390 und 1440 px).
- **Abweichungen und Offenes:**
  - Keine Vorlage zeigt das Folgen. Die Ansichten sind aus den Bauteilen der Vorlagen gebaut: Karte der Stufe, Dialog, Bibliothek.
  - Ob für die Follower-Liste ein Double-Opt-in rechtlich nötig ist, beantworten die Rechtstexte (F-17). Gebaut ist es mit Bestätigung durch den Link.
  - Der Knopf oben auf der Seite heisst weiterhin «Mitglied werden» und springt zur Mitgliedschaft, auch für Follower und zahlende Mitglieder. So war es schon vorher.

## F-59 Was Käufer sehen, wenn der Creator Gekauftes löscht

- **Gebaut:**
  - **Für die Käufer:**
    - Ein gekaufter Beitrag oder ein gekauftes Produkt, das der Creator löscht, verschwindet von der Seite und aus dem Shop, auch für die Käufer. Neu kaufen kann es niemand mehr.
    - In der Bibliothek bleibt es stehen, mit dem Hinweis «Nicht mehr auf der Seite. Er bleibt hier für dich.» (Beitrag) oder «… Die Dateien bleiben hier für dich.» (Produkt).
    - Ein solcher Beitrag öffnet sich auf einer eigenen Seite der Bibliothek, `/bibliothek/beitrag/‹Creator›/‹Beitrag›`: Titel, «Gekauft bei ‹Seite›», ein Satz, warum er hier steht, Datum, der ganze Text, Bilder, Audio, Video und Link. Darunter «Zurück zur Bibliothek».
    - Die Dateien eines Produkts lassen sich weiter herunterladen. Lizenzschlüssel, Belege und die Liste «Käufe» bleiben wie bisher, mit dem alten Titel.
    - Auch der Datenexport (Abschnitt 25) nennt gelöschte Käufe mit ihrem Titel.
  - **Für den Creator:** Wer einen verkauften Beitrag oder ein verkauftes Produkt löscht, liest bei «Wirklich löschen?»: «Wer den Beitrag gekauft hat, behält ihn in der Bibliothek. Neu kaufen kann ihn niemand mehr.» (beim Produkt entsprechend). Ohne Verkauf erscheint der Satz nicht. Holt der Creator das Gelöschte aus dem Papierkorb zurück, steht es wieder normal auf der Seite.
  - **Regeln:**
    - Die Zugriffsprüfung bleibt die einzige Stelle, die entscheidet (Regel 1). Was im Papierkorb liegt, öffnet sie nur über ein gekauftes Zugriffsrecht. Eine Rolle im Team öffnet es nicht, auch nicht dem Creator. Eine Abweisung lautet dort «nicht gefunden», damit niemand erfährt, dass es den Inhalt gab.
    - Gelöschtes zeigt nie eine Vorschau und nie Milchglas.
    - Kommentare, Umfragen und die gemerkte Hörposition eines gelöschten Beitrags antworten mit «nicht gefunden». Der Beitrag ist von der Seite genommen; nur sein Inhalt bleibt den Käufern.
    - Medien eines gelöschten Beitrags liegen im Papierkorb des Speichers. Die Datei-Route liefert sie den Käufern von dort aus.
    - Der Papierkorb entfernt Verkauftes und seine Dateien nicht endgültig. Das war schon so (Abschnitte 6 bis 8) und bleibt.
  - **Umsetzung:**
    - `liveAndTrashed` und `IN_TRASH` in `packages/db/src/trash.ts`. Gelöschtes wird damit nur dort geladen, wo es ausdrücklich gebraucht wird.
    - `trashed` an der aufgelösten Ressource in `packages/access` (`decideFound`). Die Auflöser für Beiträge, Produkte und Produktdateien laden Gelöschtes mit.
    - Neue Route `GET /v1/me/library/creators/:creatorId/posts/:postId`, in der Mandanten-Matrix.
    - `deleted` an jedem Kauf der Bibliothek, `sold` an Beitrag und Produkt im Bearbeiten.
    - Seite `apps/web/src/app/bibliothek/beitrag/[creatorId]/[postId]/page.tsx` mit `BoughtPost.tsx`.
- **Tests:**
  - Zugriff 94 bestanden, neu 4: gelöschter Beitrag, gelöschtes Produkt und seine Dateien für Käufer offen; für Team und Fremde «nicht gefunden»; keine Vorschau.
  - API 1083 bestanden. Neu oder geändert:
    - Bibliothek: gelöschter Beitrag auf der neuen Route für den Käufer lesbar; Mitglied, Team, andere Seite und Besucher bekommen 404 oder 401; der Beitrag auf der Seite ist 404; nach dem Wiederherstellen ist er zurück. Gelöschtes Produkt mit Datei.
    - Angebote: ein gelöschtes Produkt bleibt für den Käufer offen, samt Datei, für Fremde und Team nicht.
    - Medien: eine Datei im Papierkorb geht an die Käufer ihres Beitrags, aus dem Papierkorb; der Creator bekommt 404.
    - Checkout: ein gelöschtes Produkt behält Dateien, Download und Titel in der Liste der Käufe.
    - Mandanten-Matrix mit der neuen Route.
  - Worker 293 bestanden (der Export nennt das gelöschte Produkt mit Namen).
  - Datenbank 616, Domäne 614, Web 433 bestanden.
  - Lint und Typprüfung: 42 von 42 Aufgaben erfolgreich.
  - Browser Chromium 1440 und 390 px, neuer Test `geloescht.spec.ts` (2 bestanden). Er prüft:
    - Ein Fan kauft Beitrag und Produkt mit Karte.
    - Der Creator sieht beim Löschen beider den Hinweis.
    - Die Seite zeigt beides nicht mehr, auch dem Käufer nicht.
    - Die Bibliothek zeigt beides mit Hinweis; die Datei lädt.
    - Der Beitrag öffnet sich ganz auf der neuen Seite; «Zurück zur Bibliothek» führt zurück.
    - Das Konto des Creators bekommt dort 404.
    - axe ohne blockierende Befunde in allen Zuständen.
  - Kriterium 16: Die neue Seite steht in `e2e/abnahme/seiten.ts`.
  - Ganzer Browser-Lauf: 284 bestanden (15,5 Minuten).
  - Fotos: `bilder/30-entscheide/f59-loeschen-hinweis-*.png`, `f59-bibliothek-*.png`, `f59-beitrag-*.png` (je 390 und 1440 px).
- **Abweichungen und Offenes:**
  - Keine Vorlage zeigt Gelöschtes in der Bibliothek. Die Seite des Beitrags ist aus der Karte der Bibliothek und dem Text der Beitragskarte gebaut.
  - Der Hinweis beim Löschen steht über «Wirklich löschen?». Darunter läge er auf dem Handy ausserhalb des Dialogs.
  - Audio und Video eines gelöschten Beitrags merken sich die Hörposition nicht, und er erscheint nicht unter «Weiterhören». Die Position gehört zum Beitrag auf der Seite, und den gibt es nicht mehr.

## F-12 Pro-Tarif in Stufe 1

- **Gebaut:**
  - **Tarif:** Jeder Creator hat einen Tarif, «Standard» oder «Pro». Neue Creator beginnen mit Standard. In Stufe 1 setzt nur ein Admin den Tarif. Selbst buchen kommt erst nach dem Entscheid über das Gebührenmodell (PRD Abschnitt 2). Der Tarif ändert keine Gebühren.
  - **Admin › Support:**
    - Jede Seite eines Kontos zeigt «Pro», wenn sie im Pro-Tarif ist.
    - Neben «Seite sperren» steht «Auf Pro setzen» oder «Auf Standard setzen».
    - Der Dialog verlangt einen Grund. Der Grund steht im Protokoll (`plan.changed`, mit altem und neuem Tarif); der Creator bekommt ihn nicht.
    - Nur Admins dürfen das, Moderatoren nicht.
  - **Studio › Einstellungen › Design:**
    - Im Pro-Tarif gibt es den Schalter «Erstellt mit Aera» zeigen, mit dem Merkmal «Pro».
    - Im Standard-Tarif gibt es keinen Schalter, und die Seite zeigt den Hinweis immer.
  - **Die Seite:**
    - Ist der Hinweis ausgeblendet, fehlt die Zeile «Erstellt mit Aera» im Fuss der Seite und der Link-Seite. «Deine Bibliothek», «Seite melden» und die Sprachwahl bleiben.
    - Die Vorschau in «Mein Bereich» folgt derselben Regel.
  - **Tarif endet:** Setzt ein Admin die Seite zurück auf Standard, zeigt sie den Hinweis sofort wieder. Die Wahl des Creators bleibt gespeichert und gilt wieder, falls die Seite erneut Pro wird.
  - **Regeln:** Ausblenden verlangt Pro. Sonst antwortet die API mit `pro_required`. Einblenden geht immer.
  - **Umsetzung:**
    - Migration `20261215180000_tarif`: Aufzählung `creator_plan`, Spalten `creators.plan` und `pages.made_with`.
    - `db.pages.setPlan` schreibt Tarif und Protokoll in einer Transaktion.
    - Neue Route `PUT /v1/admin/creators/:creatorId/plan`, in der Mandanten-Matrix.
    - `madeWith` an `PATCH /v1/creators/:creatorId/page`.
    - `plan` und `madeWith` in der Ansicht von «Mein Bereich»; `madeWith` in der Fan-Ansicht.
- **Tests:**
  - Datenbank 617 bestanden, neu: Tarif beginnt bei Standard, jede Änderung steht im Protokoll, keine Änderung ohne Wechsel, unbekannter Creator.
  - API 1087 bestanden, neu 3:
    - Admin: Tarif im Support sichtbar; Moderator und Creator abgewiesen; Grund verlangt; unbekannte Seite 404; Protokoll.
    - Seite: Standard zeigt den Hinweis und weist das Ausblenden mit `pro_required` ab; Pro blendet aus; zurück auf Standard zeigt ihn wieder, die Wahl bleibt; Fremde ändern nichts.
  - Web 434 bestanden, neu: die Regel `madeWithShown`.
  - Lint und Typprüfung: 42 von 42 Aufgaben erfolgreich.
  - Browser Chromium 1440 und 390 px, neuer Test `tarif.spec.ts` (2 bestanden). Er prüft:
    - Standard: Hinweis auf der Seite, kein Schalter im Studio.
    - Admin setzt Pro; der Dialog verlangt einen Grund.
    - Der Creator blendet aus; das bleibt nach dem Neuladen.
    - Seite und Link-Seite ohne den Hinweis, der Rest des Fusses bleibt.
    - Zurück auf Standard: der Hinweis ist wieder da, der Schalter weg.
    - axe ohne blockierende Befunde im Dialog, im Support-Bereich und im Studio.
  - Ganzer Browser-Lauf: 285 bestanden, 1 fehlgeschlagen (15,5 Minuten). Fehlgeschlagen ist `sprache.spec.ts` «switches on a creator page …» bei 390 px: axe fand direkt nach dem Sprachwechsel kein `<title>`. Einzeln lief derselbe Test 6-mal bei beiden Grössen grün. Ursache ist ein Wettlauf: Der Kopf der Seite folgt dem Wechsel einen Moment später. Der Test wartet jetzt auf den Titel, bevor axe prüft, und lief danach wieder grün.
  - Fotos: `bilder/30-entscheide/f12-dialog-*.png`, `f12-support-*.png`, `f12-einstellungen-*.png`, `f12-seite-fuss-*.png` (je 390 und 1440 px).
- **Abweichungen und Offenes:**
  - Keine Vorlage zeigt den Tarif. Schalter und Dialog sind aus den Bauteilen von Studio und Admin gebaut.
  - Im Support-Bereich stehen «Seite sperren» und der neue Knopf jetzt nebeneinander unter den Angaben zur Seite, statt «Seite sperren» rechts daneben.
  - Wie ein Creator Pro selbst bucht und was Pro kostet, hängt am offenen Gebührenmodell (PRD Abschnitt 2) und bleibt offen.

## F-63 Stufe mit Mitgliedern löschen

- **Gebaut:**
  - **Löschen:** Eine bezahlte Stufe mit laufenden Mitgliedschaften lässt sich jetzt löschen; `tier_has_members` gibt es nicht mehr.
    - Sie verschwindet sofort von der Seite, und niemand kann ihr mehr beitreten.
    - Der Dialog sagt vor «Ja, löschen», wie viele Mitgliedschaften am Ende der bezahlten Periode enden und dass die Mitglieder eine Nachricht erhalten.
    - Die Meldung danach nennt die Zahl und bietet «Rückgängig».
    - Ohne Mitglieder bleibt das Löschen wie bisher. Auch eine kostenlose Stufe wird wie bisher gelöscht.
  - **Auslaufen:** Ein Lauf im Worker (`payments-tier-closures`, je Stufe der Auftrag `tier_closure`) übernimmt den Rest:
    - Jedes Abo der Stufe kündigt er bei Stripe zum Periodenende.
    - Ein geplanter Wechsel in diese Stufe wird aufgehoben; das Mitglied bleibt in seiner bisherigen Stufe.
    - Jedes Mitglied erhält eine E-Mail: «Die Stufe «…» bei … endet» oder, beim aufgehobenen Wechsel, «Dein Wechsel zu «…» bei … fällt weg».
    - Ist die letzte Mitgliedschaft beendet, ist die Stufe ganz weg. Erst dann werden Beiträge, die nur noch diese Stufe öffnete, wieder zum Entwurf (Festlegung aus der Vorlage).
  - **Bis dahin:**
    - Die Mitglieder lesen alle Beiträge der Stufe weiter. Die eine Zugriffsprüfung zählt dafür Stufen im Papierkorb mit offenem Auslaufen mit (`readerTiersOf`).
    - Im Fan-Bereich steht «… hat die Stufe «…» gelöscht. Deine Mitgliedschaft verlängert sich deshalb nicht mehr.», dazu das Enddatum. Mitglieder können nur noch kündigen. Pausieren, Wechseln und Fortsetzen sind gesperrt, und die API weist sie mit `tier_closing` ab.
    - Auf der Seite sieht das Mitglied den Hinweis «Deine Stufe gibt es nicht mehr …» mit «Mitgliedschaft ansehen». Bei den anderen Stufen stehen weder «Stufe wechseln» noch «Mitglied werden».
  - **«Mein Bereich»:** Die Stufe bleibt im Abschnitt Mitgliedschaft als Karte «Läuft aus», mit der Zahl der laufenden Mitgliedschaften, dem spätesten Enddatum und «Stufe behalten».
  - **Stufe behalten:** «Stufe behalten» oder «Rückgängig» holt die Stufe zurück auf die Seite, auch nach den 30 Tagen im Papierkorb, solange das Auslaufen offen ist.
    - Der Lauf nimmt die Kündigungen bei Stripe zurück.
    - Wer die erste Nachricht schon hatte, erhält «Die Stufe «…» bei … bleibt».
    - Ein aufgehobener Wechsel bleibt aufgehoben; das Mitglied kann ihn neu planen.
  - **Protokoll:** `tier.closing_started` und `tier.closing_withdrawn`.
  - **Datenbank:**
    - Migration `20261215190000_stufe_schliessen`: Tabellen `tier_closures` und `tier_closure_members`, Fehlercode AE034.
    - Regeln in der Datenbank:
      - Je Stufe ist höchstens ein Auslaufen offen.
      - Abgeschlossen wird es erst, wenn kein Abo und kein offener Checkout die Stufe mehr hält.
      - Jeder Schritt je Mitglied wird genau einmal festgehalten.
      - Eine Stufe mit offenem Auslaufen kommt nur über «Stufe behalten» aus dem Papierkorb.
- **Tests:**
  - Datenbank 624 bestanden, neu 7: die Regeln oben, auch gegen direkte Änderungen.
  - Zugriff 96 bestanden, neu 2: Während des Auslaufens lesen das Mitglied und wer die Stufe geschenkt bekam weiter, Fremde nicht. Nach dem Abschluss ist der Beitrag ein Entwurf und für niemanden mehr offen.
  - E-Mail 117 bestanden, neu 4: die drei Nachrichten auf Deutsch und Englisch, und welche Angaben gelten.
  - Worker 303 bestanden, neu 10:
    - der ganze Lauf: 2 gekündigt, 1 Wechsel aufgehoben, 4 E-Mails;
    - ein Checkout, der später doch bezahlt wird, wird ebenfalls gekündigt;
    - ein Wechsel, der schon gegriffen hat, wird gekündigt statt aufgehoben;
    - zurückgenommen: 1 fortgesetzt, 2 E-Mails;
    - zurückgenommen, während ein Mitglied handelt: der Lauf wartet, setzt danach fort und schreibt;
    - eine beendete Mitgliedschaft bleibt beendet und bekommt keine E-Mail «bleibt»; ein gelöschtes Konto bekommt keine E-Mail;
    - zurückgenommen vor dem ersten Lauf, und während eines Laufs;
    - ein abgebrochener Lauf wird fortgesetzt, ohne Stripe zweimal zu fragen;
    - Sperre gegen doppelte Läufe, der regelmässige Lauf und ein unbekanntes Auslaufen.
    - Die Zweigabdeckung des Workers liegt bei 90,33 % (Schwelle 90 %).
  - API 1089 bestanden, neu: Löschen mit Mitgliedern, Zurückholen nach Ablauf der 30 Tage, Fan-Bereich während des Auslaufens (`tier_closing`).
  - Web 434 bestanden.
  - Lint und Typprüfung: 42 von 42 Aufgaben erfolgreich.
  - Browser Chromium 1440 und 390 px, neuer Test `stufe-loeschen.spec.ts` (2 bestanden). Er prüft:
    - Hinweis im Dialog, Meldung, Karte «Läuft aus»;
    - E-Mail an das Mitglied; Stripe-Ersatz verlängert nicht mehr;
    - Seite mit Hinweis, ohne die Stufe, Beitrag weiter lesbar;
    - Fan-Bereich ohne Pausieren, Wechseln und Fortsetzen;
    - «Stufe behalten»: E-Mail «bleibt», Stripe verlängert wieder, die Stufe ist zurück;
    - axe ohne blockierende Befunde in Dialog, «Mein Bereich», Seite und Fan-Bereich.
  - Ganzer Browser-Lauf: 288 bestanden (14,8 Minuten).
  - Fotos: `bilder/30-entscheide/f63-loeschen-*.png`, `f63-mein-bereich-*.png`, `f63-fan-seite-*.png`, `f63-fan-mitgliedschaften-*.png` (je 390 und 1440 px).
- **Abweichungen und Offenes:**
  - Die Vorlage macht Beiträge für Mitglieder sofort zum Entwurf, wenn die letzte Stufe gelöscht wird. Mit laufenden Mitgliedschaften geschieht das erst, wenn die letzte endet. Sonst verlören zahlende Mitglieder ihre Beiträge vor dem Ende ihrer bezahlten Periode.
  - Die Karte «Läuft aus» und die Hinweise zeigt keine Vorlage. Sie sind aus Stufenkarte, Merkmal und dem Hinweis von Abschnitt 20a gebaut.
  - Der Link «Mitglied werden» im Kopf der Seite springt wie bisher auch für Mitglieder zum Abschnitt Mitgliedschaft. Das ist nicht neu.

## F-53 Auszahlungskonto: erziehungsberechtigte Person, Ablehnung durch Stripe

- **Gebaut:**
  - **Punkt 1, eigener Link:** Im Dialog «Auszahlung einrichten» steht unter 18 nach dem Land neu «Oder schick … einen Link per E-Mail».
    - Der Link geht an die Adresse der Person, die zugestimmt hat. Er gilt 7 Tage (`PAYOUT_SETUP_LINK_DAYS`, höchstens 30). Ein neuer Link ersetzt den alten. Höchstens 5 Links je Stunde und Seite; das Senden verlangt den zweiten Faktor wie das Einrichten selbst.
    - Die Seite `/auszahlung-einrichten` nennt die Seite und den Creator, fragt nach dem Land des Bankkontos und führt mit «Bei Stripe einrichten» zu Stripe. Zurück von Stripe gleicht sie den Stand ab und sagt, ob das Konto bereit ist.
    - Der Schlüssel steht nur im Teil nach `#` und danach im Speicher des Tabs. Er geht weder an Stripe noch in Protokolle von Servern. In der Datenbank liegt nur sein Hash (`payout_setup_links`).
    - Der Link gilt nicht mehr, sobald er ersetzt oder abgelaufen ist, die Zustimmung widerrufen oder ersetzt ist oder der Creator 18 geworden ist (410 `link_invalid`). Unbekannte Schlüssel bekommen 404.
    - Der gemeinsame Weg auf dem Gerät des Creators bleibt.
  - **Punkt 3, neue Zustimmung:** Lautet das Konto auf eine ersetzte Zustimmung, warten neue Überweisungen mit dem Grund «holder». Das Studio sagt: «Neue Überweisungen warten, bis das Auszahlungskonto auf … eingerichtet ist. Was schon überwiesen ist, bleibt beim bisherigen Konto.» Die Auszahlungskontrolle im Admin zeigt «Neue Zustimmung». Ist das Konto auf die neue Person bereit, laufen die Überweisungen weiter.
  - **Punkt 4, Ablehnung:** Das Studio nennt nach einer Ablehnung die Adresse des Supports (`SUPPORT_EMAIL`, F-85). In der Support-Ansicht kann ein Admin mit Grund «Neues Konto erlauben» (`POST /v1/admin/payouts/:creatorId/new-account`, Moderation bekommt 403). Das steht als `payout.new_account_allowed` im Protokoll. Beim nächsten Schritt bei Stripe eröffnet Aera ein neues Konto; das abgelehnte bleibt.
  - **Punkt 5, Wortlaut:** «Diese Person hinterlegt ihre Angaben und ihr Bankkonto bei unserem Zahlungsanbieter Stripe.» im Dialog und in der E-Mail.
  - **Datenbank:** Migration `20261215200000_auszahlung_link`: Tabelle `payout_setup_links` (höchstens ein offener Link je Seite, Ablauf nach Erstellung), Spalten `new_account_allowed_at` und `new_account_allowed_by` am Auszahlungskonto (nur zusammen). Dass nur ein abgelehntes Konto die Erlaubnis bekommt, prüft der Code, nicht die Datenbank.
- **Nicht gebaut, Punkt 2 (Namensvergleich):** Stripe gibt die geprüften Angaben eines Kontos mit Express-Dashboard nicht heraus, sobald der erste Link zu Stripe erstellt ist («After you create an account link for an Express connected account, you can't read or update its KYC information.»). Aera kann den Namen also nicht vergleichen. Das ist jetzt Frage F-86.
- **Tests:**
  - Datenbank 632 bestanden, neu 8: Links öffnen, ersetzen und verwerfen; der Schlüssel findet Seite und Zustimmung; «Neues Konto erlauben» mit allen vier Antworten und Protokoll; die Regeln der Datenbank gegen direkte Änderungen.
  - Domain 614 bestanden: der neue Wartegrund in der Reihenfolge und in der Eigenschaftsprüfung (Zweigabdeckung 97,6 %).
  - Konfiguration 78, E-Mail 119 bestanden (neu: Gültigkeit des Links, E-Mail auf Deutsch und Englisch).
  - API 1102 bestanden, neu 27 in `payouts.test.ts` (Link senden, Seite, Stripe, Abgleich, alle Fälle von 404 und 410, Grenzen; neue Zustimmung hält Überweisungen an; neues Konto nach Ablehnung) und 1 in `admin-payouts.test.ts`. Die Mandantenmatrix enthält die vier neuen Routen.
  - Worker 303, Web 438 bestanden.
  - Lint und Typprüfung: 42 von 42 Aufgaben erfolgreich.
  - Browser Chromium 1440 und 390 px, neuer Test `auszahlung-link.spec.ts` (3 Fälle, 6 bestanden): der Weg der erziehungsberechtigten Person in einem zweiten Browser bis «bereit», das Warteband bei einer neuen Zustimmung, die Ablehnung mit «Neues Konto erlauben» und dem neuen Konto bei Stripe; axe ohne blockierende Befunde.
  - Ganzer Browser-Lauf: 294 bestanden (15,2 Minuten).
  - Fotos: `bilder/30-entscheide/f53-link-dialog-*.png`, `f53-link-seite-*.png`, `f53-link-fertig-*.png`, `f53-neue-person-*.png`, `f53-abgelehnt-*.png`, `f53-support-*.png` (je 390 und 1440 px).
- **Abweichungen und Offenes:**
  - Die Seite `/auszahlung-einrichten` zeigt keine Vorlage. Sie ist aus der Zustimmungsseite (gleicher Rahmen) und dem Dialog «Auszahlung einrichten» gebaut.
  - «Andere Person» heisst: eine andere Zustimmung. Widerruft dieselbe Person und stimmt neu zu, richtet sie das Konto ebenfalls neu ein. Das folgt der bisherigen Regel, nach der ein Konto zu genau einer Zustimmung gehört.
  - Stripe rät, Links zu Stripe nur angemeldeten Kontoinhabern zu geben. Die E-Mail enthält keinen Link zu Stripe, sondern einen zu Aera; den Link zu Stripe erstellt Aera erst auf Klick. Wer die E-Mail der Person liest, kann das Konto einrichten. Das ist dieselbe Annahme wie bei der Zustimmung selbst.

## F-54 Kontolöschung: Auszahlungskonto, laufende Mitgliedschaft

- **Gebaut:**
  - **Punkt 1, Auszahlungskonto:** Ein Konto mit Auszahlungskonto bei Stripe lässt sich neu löschen, sobald alles ausbezahlt ist.
    - Aera schuldet nichts mehr: keine fällige und keine fehlgeschlagene Überweisung an eine der eigenen Seiten. Sonst nennt die Seite den Grund «Für deine Seite ist noch Geld unterwegs …» (`payout_pending`).
    - Stripe hält nichts mehr: Der Server fragt das Guthaben (verfügbar und unterwegs) jedes offenen Kontos ab. Ist es nicht null, gilt derselbe Grund. Stripe wird nur gefragt, wenn Aera selbst nichts mehr schuldet.
    - Ist Stripe nicht erreichbar oder fehlt der Zahlungsanbieter, wartet die Löschung mit «Wir können gerade nicht bei Stripe nachsehen, ob alles ausbezahlt ist. Versuch es in ein paar Minuten nochmals.» (`payout_unknown`). Im Zweifel wird nicht gelöscht.
    - Der Dialog sagt vor der Bestätigung: «Dein Auszahlungskonto bei Stripe wird geschlossen.»
    - Nach der Löschung schliesst der Worker das Konto bei Stripe (`v2/core/accounts/:id/close` mit der Konfiguration `recipient`) und trägt `closedAt` ein. Lehnt Stripe ab, weil inzwischen doch Geld angekommen ist, versucht er es alle 15 Minuten wieder; Stripe zahlt das Geld im Rhythmus des Kontos aus.
    - Ein offener Link für die erziehungsberechtigte Person (F-53) hört mit der Löschung auf zu gelten.
  - **Punkt 2, laufende Mitgliedschaft:** Eigene bezahlte Mitgliedschaften halten die Löschung nicht mehr auf.
    - Der Dialog sagt: «Deine laufende bezahlte Mitgliedschaft endet sofort. Für den angefangenen Zeitraum bekommst du nichts zurück.» (auch in der Mehrzahl).
    - Der Zugriff endet in der Löschung selbst. Der Worker kündigt danach bei Stripe sofort, ohne Rückzahlung und ohne E-Mail (die Adresse ist ja gelöscht), unter derselben Sperre wie die übrigen Änderungen an Mitgliedschaften.
    - Bezahlte Mitglieder auf der eigenen Seite halten die Löschung weiter auf (F-15).
  - **Punkte 3 bis 5** (Adresse gesperrt, Zustimmung bleibt, Notizen des Teams gehen) waren schon gebaut.
  - **Worker:** neuer Auftrag `deleted_accounts` in der Zahlungs-Warteschlange, alle 15 Minuten und sofort nach jeder Löschung. Er sucht Mitgliedschaften gelöschter Fans, die bei Stripe noch laufen, und offene Auszahlungskonten von Seiten gelöschter Creator, je höchstens 100. Ein Fehler bei einem Eintrag hält die anderen nicht auf.
  - **Zahlungsanbieter:** `closeAccount` im Anbieter, in der Stripe-Anbindung, im Speicher-Anbieter der Tests und im Stripe-Ersatz der Browser-Tests. Der Speicher-Anbieter lehnt das Schliessen ab, solange Guthaben da ist, wie Stripe.
  - Keine Migration nötig.
- **Tests:**
  - Datenbank 635 bestanden, neu 4: Geld unterwegs (fällige und fehlgeschlagene Überweisung halten auf, gesendete nicht), Liste der offenen Konten und Mitgliedschaften gelöschter Personen, Links der erziehungsberechtigten Person werden gestoppt.
  - Domain 614, Zahlungen 141 (2 übersprungen, Zweigabdeckung 95,7 %), E-Mail 119 bestanden.
  - Worker 312 bestanden, neu 9 in `deleted-accounts.test.ts`: Mitgliedschaft sofort beenden ohne Rückzahlung und E-Mail; warten, solange die Sperre gehalten wird; schon beendete Mitgliedschaft; Fehler beim Anbieter; Konto schliessen; warten, solange Geld da ist, und danach schliessen; schon geschlossenes Konto; Anbieter nicht erreichbar; Konten nicht gelöschter Creator bleiben. Zweigabdeckung 90,3 %.
  - API 1104 bestanden: Guthaben bei Stripe hält auf, Stripe nicht erreichbar hält auf, Überweisung und Datenexport zusammen ohne Frage an Stripe, danach Löschung; App ohne Anbieter; eigene Mitgliedschaft endet und der Auftrag wird eingereiht; fällt die Warteschlange aus, wird trotzdem gelöscht.
  - Web 438 bestanden.
  - Lint, Typprüfung und Tests: 42 von 42 Aufgaben erfolgreich.
  - Browser Chromium 1440 und 390 px, `konto-loeschen.spec.ts` 8 bestanden. Neu: eigene bezahlte Mitgliedschaft (Hinweis im Dialog, Löschung, Zugriff weg) und Auszahlungskonto (Geld unterwegs hält auf; nach der Überweisung wird gelöscht und das Konto im Stripe-Ersatz geschlossen).
  - Fotos: `bilder/30-entscheide/f54-wartet-*.png`, `f54-konto-dialog-*.png`, `f54-mitgliedschaft-*.png` (je 390 und 1440 px).
- **Abweichungen und Offenes:**
  - Der Browser-Test der Mitgliedschaft prüft die Kündigung bei Stripe nicht, weil die Test-Mitgliedschaft dem Stripe-Ersatz nicht bekannt ist. Die Kündigung prüft der Worker-Test.
  - Ein negatives Guthaben (zum Beispiel nach einer Rückbuchung) lässt Stripe das Konto nicht schliessen. Der Worker versucht es weiter und schreibt eine Warnung ins Protokoll; ein Admin muss sich das ansehen.
  - Kommt nach der Löschung noch Geld für die Seite herein (eine späte Rückbuchung, die wieder aufgehoben wird), ginge eine Überweisung an ein geschlossenes Konto und schlüge fehl. Die Seite ist offline, neue Käufe gibt es nicht. Die Überweisung bleibt als fehlgeschlagen stehen; diesen seltenen Fall muss heute ein Admin von Hand lösen.
  - Die Schlüssel gegen doppelte Ausführung bei Stripe gelten je Lauf des Workers. Das Schliessen und Kündigen ist bei Stripe ohnehin wiederholbar.

## F-49 Moderation: Meldegründe, Widerspruch, Rückmeldung an Meldende

- **Gebaut:**
  - **Punkt 1, Meldegründe:** Wer eine Seite, einen Beitrag, ein Produkt, einen Kommentar oder eine Nachricht meldet, wählt unter «Was trifft zu?» einen Grund: «Verboten oder gefährlich», «Belästigung oder Hass», «Sexuelle Inhalte», «Betrug oder Spam» oder «Etwas anderes». Die Beschreibung bleibt Pflicht.
    - Ohne Grund sagt der Dialog «Wähle aus, was zutrifft.»; die API lehnt eine Meldung ohne oder mit unbekanntem Grund ab.
    - Eine Meldung zum Urheberrecht hat keinen Grund. Die Datenbank hält das mit einer Regel fest (`reports_reason_for_report`): Eine Meldung hat einen Grund, eine Urheberrechtsmeldung keinen.
    - Die Moderation sieht den Grund in der Meldung unter «Grund der Meldung». Er steht auch im Datenexport der meldenden Person.
    - **Bestehende Meldungen** haben bei der Migration den Grund «Etwas anderes» bekommen, weil ihr wirklicher Grund nicht bekannt ist.
  - **Punkt 5, Widerspruch:** Die E-Mail einer Sperre enthält neu: «Bist du nicht einverstanden? Dann lege bis am … Widerspruch ein. …» und den Knopf «Widerspruch einlegen».
    - Der Knopf führt mit einem persönlichen Link auf die neue Seite `/widerspruch`. Der Schlüssel steht nur im Fragment des Links; die Datenbank speichert nur seinen Hashwert (wie bei den übrigen Links aus E-Mails).
    - Ein Widerspruch ist möglich, solange die Sperre gilt, höchstens 6 Monate lang. Die Frist ist einstellbar (`MODERATION_APPEAL_MONTHS`, 1 bis 60) und endet bei kurzen Monaten am Monatsende.
    - Die Seite zeigt, was gesperrt ist, seit wann, die Begründung der Moderation und die Frist. Darunter steht das Feld «Warum ist die Sperre falsch?» mit höchstens 2000 Zeichen.
    - Je Sperre gibt es einen Widerspruch. Danach zeigt die Seite «Dein Widerspruch ist eingegangen» mit dem eigenen Text und später die Antwort der Moderation. Weitere Zustände: Frist abgelaufen, Sperre schon aufgehoben, Link ungültig. Mit einem Link sind höchstens 10 Versuche je Stunde möglich.
    - Im Admin-Bereich zeigt die Warteschlange die Karte «Widersprüche», älteste zuerst.
    - Eine andere Person der Moderation als die, die gesperrt hat, entscheidet mit Begründung:
      - «Sperre aufheben» hebt die Sperre auf und schickt die bisherige E-Mail zur Aufhebung.
      - «Sperre bestätigen» schickt die E-Mail «Dein Widerspruch: … bleibt gesperrt» mit der Begründung.
      - Wer gesperrt hat, sieht den Widerspruch mit dem Hinweis «Du hast gesperrt. Über den Widerspruch entscheidet eine andere Person der Moderation.»
    - Hebt jemand die Sperre auf anderem Weg auf, gilt ein eingegangener Widerspruch als gutgeheissen. Das gilt auch für die Person, die gesperrt hat; die eigene Sperre aufheben darf sie immer.
    - Eine neue Sperre bekommt einen neuen Link.
    - Beide Entscheide stehen im Protokoll (`moderation.appeal_granted`, `moderation.appeal_rejected`). Ein eingegangener Widerspruch steht im Datenexport der betroffenen Person.
    - Die Datenbank schützt die Widersprüche mit einem Trigger (Regel `AE035`):
      - nur zu Sperren, und zuerst nicht eingereicht;
      - Schlüssel, Sperre und Frist unveränderlich;
      - einmal eingereicht, einmal entschieden;
      - kein Löschen und kein `TRUNCATE`;
      - eine Ablehnung durch die Person, die gesperrt hat, wird abgewiesen.
  - **Punkt 6, Rückmeldung an Meldende:** Schliesst eine Sperre oder eine Ablehnung Meldungen, bekommt jede meldende Person die E-Mail «Deine Meldung ist bearbeitet».
    - Sie sagt, ob gesperrt wurde oder nicht, mit dem Satz «Die Begründung erfährt nur, wen die Entscheidung betrifft.»
    - Die Begründung steht nicht darin. Gelöschte Konten bekommen nichts.
    - Ein Fehler beim Versand macht den Entscheid nicht rückgängig und wird protokolliert.
  - Die Grenze von 10 Meldungen je Konto und Stunde war schon gebaut und bleibt.
  - Migration `20261215210000_widerspruch`: Aufzählungen `report_reason` und `AppealOutcome`, Spalte `reports.reason`, Tabelle `moderation_appeals` mit Prüfregeln und Trigger.
- **Tests:**
  - Datenbank 647 bestanden. Neu in `appeals.test.ts` (12 Tests):
    - Ansicht, einmal einreichen, abgelaufen, aufgehoben, neue Sperre mit eigenem Widerspruch;
    - Ablehnung (auch durch die Person, die gesperrt hat), Gutheissen hebt auf, Aufheben durch die Person, die gesperrt hat;
    - Entscheid, wenn der Inhalt gelöscht ist; unbekannter oder nicht eingereichter Widerspruch; Kontosperre;
    - Regeln der Datenbank; Empfänger der Rückmeldung.
    - Dazu Prüfungen der Regel für Meldegründe und der Datenexport mit Widerspruch.
  - Domain 623, Konfiguration 78, E-Mail 122 (neu: Knopf «Widerspruch einlegen», E-Mails zum Widerspruch und zur Meldung), i18n 11 bestanden.
  - API 1114 bestanden. Neu: Grund ist Pflicht; Sperre mit Widerspruchslink und Rückmeldung an Meldende; Ablehnung ohne Begründung an Meldende; drei Tests zu Widersprüchen (einreichen, entscheiden, gleiche Person). Die Matrix der Mandantentrennung führt die neuen Wege.
  - Web 443 bestanden. Neu: Modell der Widerspruchsseite und der Widersprüche im Admin-Bereich; die Seite `/widerspruch` steht in der Liste von Kriterium 16.
  - Worker 312, Zahlungen 141 (2 übersprungen), übrige Pakete bestanden.
  - Lint, Typprüfung und Tests: zuerst 41 von 42 Aufgaben erfolgreich. Ein Test zum Datenexport in `inbox.test.ts` erwartete das neue Feld `appeal` noch nicht; er ist angepasst, danach Datenbank 647 von 647 bestanden.
  - Browser Chromium 1440 und 390 px:
    - `moderation.spec.ts` und `abnahme/barrierefreiheit.spec.ts`: 22 bestanden. Der Moderationstest prüft neu den ganzen Weg: Grund wählen, Sperre, Rückmeldung an die meldende Person ohne Begründung, Widerspruch über den Link aus der E-Mail, Hinweis an die Person, die gesperrt hat, Entscheid durch eine zweite Person, Antwort auf der Seite, Beitrag wieder sichtbar. Jeder Zustand ist mit axe geprüft; die kaputten Links von `/widerspruch` stehen im Test der Barrierefreiheit.
    - `kommentare.spec.ts`: 2 bestanden.
    - Fotoläufe Postfach und Admin: bestanden.
    - Die ganze Browser-Suite lief für F-49 nicht.
  - Fotos:
    - `bilder/30-entscheide/meldegrund-*.png`, `widerspruch-offen-*.png`, `widerspruch-eingegangen-*.png`, `widerspruch-admin-*.png`, `widerspruch-entschieden-*.png` (je 390 und 1440 px);
    - erneuert: `bilder/24-postfach/melden-*-aera.jpg`.
- **Abweichungen und Offenes:**
  - **Link statt Formular im Konto:** Der Vorschlag nannte ein Formular im Konto. Ein gesperrtes Konto kann sich aber nicht anmelden, deshalb läuft der Widerspruch über den persönlichen Link aus der E-Mail der Sperre. Geht die E-Mail verloren, gibt es heute keinen Weg, den Link neu zu schicken.
  - **Alexander allein in der Moderation:** Über einen Widerspruch gegen eine eigene Sperre kann er nicht ablehnend entscheiden. Dafür braucht es eine zweite Person mit Rolle Moderation oder Admin. Gutheissen, also die eigene Sperre aufheben, kann er selbst.
  - Für die Antwort auf einen Widerspruch gibt es keine Frist, weil keine festgelegt ist. Die Karte zeigt die ältesten zuerst.
  - Der Wortlaut der Erklärung beim Urheberrecht (Punkt 4) und die Prüfung der Meldegründe gegen die Inhaltsrichtlinie bleiben bei F-17.
  - Das Foto `bilder/14-admin-moderation/warteschlange-*` ist nicht erneuert: Die lokale Testdatenbank enthält Reste von hunderten Testläufen (632 Seiten vor der ersten Auszahlung), so dass das neue Foto nur Testdaten zeigt. Die neue Karte zeigen `widerspruch-admin-*.png`.

## F-72 Aufrufe je Beitrag und Kaufquote

- **Gebaut:**
  - **Was ein Aufruf ist:** Aera hat keine eigene Seite für einen einzelnen Beitrag. Ein Aufruf ist deshalb eine Beitragskarte, die auf der Seite eines Creators gezeigt wird.
    - Gezählt wird eine Karte, wenn mindestens die Hälfte von ihr sichtbar ist oder sie mindestens die halbe Bildschirmhöhe füllt (lange Beiträge).
    - Jede Karte zählt einmal je Besuch. Der Browser speichert dafür nichts.
    - Die Seite schickt die gezeigten Karten gesammelt nach 1,5 Sekunden an `POST /v1/pages/:address/views`, beim Verlassen der Seite sofort. Eine Meldung umfasst höchstens 50 Beiträge.
    - In «Ansehen als» wird nichts gemeldet.
  - **Was der Server zählt (Punkt 1):**
    - Nur Zähler je Beitrag und Tag (Zeitzone Zürich), in der neuen Tabelle `post_view_days`: Aufrufe und davon Vorschau-Aufrufe. Kein Cookie, keine IP-Adresse, keine Kennung der Person.
    - Aufrufe des Teams und von Programmen, die sich als Bot zu erkennen geben, zählen nicht. Die Erkennung prüft die Kennung des Browsers auf bekannte Wörter (bot, crawler, spider, Vorschau-Dienste usw.); eine leere Kennung zählt nicht.
    - Gezählt werden nur veröffentlichte Beiträge der aufgerufenen Seite. Fremde oder unbekannte Beiträge werden still übergangen.
    - Gegen aufgeblähte Zahlen gilt eine Grenze je IP-Adresse und Stunde (`POST_VIEWS_PER_IP_PER_HOUR`, Vorgabe 600). Die IP-Adresse steht dafür nur als Hashwert und nur eine Stunde lang im Zwischenspeicher, nie im Zähler. Fällt der Zwischenspeicher aus, wird nichts gezählt; die Seite funktioniert weiter.
  - **Vorschau-Aufrufe und Kaufquote (Punkt 2):**
    - Ob jemand die Vorschau sieht, entscheidet der Server mit der einen Zugriffsprüfung über `entitlements`.
    - Die Karte meldet zusätzlich, ob sie beim Zeigen die Vorschau war. Grund: Wer kauft, hat den Zugang schon, bevor die gesammelte Meldung ankommt. Ohne diese Angabe zählte der Aufruf vor dem Kauf als ganzer Aufruf. Der Server glaubt diese Angabe nur in eine Richtung: Sie kann einen Aufruf zur Vorschau machen, nie einen Aufruf ohne Zugang zu einem ganzen.
    - Die Kaufquote ist die Zahl der Einzelkäufe des Beitrags geteilt durch seine Vorschau-Aufrufe, beide seit dem ersten gezählten Tag. Gerundet auf eine Kommastelle, höchstens 100 %. Ohne Vorschau-Aufrufe steht «–».
  - **Studio (Punkt 3):** Die Tabelle «Umsatz je Beitrag» unter Einnahmen hat die Spalten Beitrag, Aufrufe, Käufe, Kaufquote und Umsatz. Der Untertitel erklärt: «Die Kaufquote teilt die Käufe durch die Aufrufe der Vorschau, beide seit dem ersten gezählten Aufruf.»
  - Datenbank: Migration `20261215220000_aufrufe` mit der Tabelle `post_view_days` und der Prüfregel `post_view_days_counts` (mindestens ein Aufruf, Vorschau-Aufrufe zwischen 0 und Aufrufen). Die Tabelle ist nach `creator_id` getrennt und gehört zum Mandanten; wird ein Beitrag gelöscht, gehen seine Zähler mit.
  - Das eigene SQL in `packages/db/src/post-views.ts` ist in der Architekturregel 4 freigegeben: beide Anweisungen sind gebunden und filtern auf `creator_id`.
- **Tests:**
  - Datenbank 652 bestanden. Neu in `post-views.test.ts` (5 Tests): Zähler je Tag, Käufe nur seit dem ersten gezählten Tag, fremder Creator, ungültige Kennungen, Löschen mit dem Beitrag, Prüfregel.
  - Domain 626 (Bot-Erkennung, Kaufquote mit Rundung und Grenzen), Konfiguration 79 bestanden.
  - API 1119 bestanden. Neu in `post-views.test.ts` (4 Tests): Zählen mit Vorschau, auch wenn ein Mitglied «Vorschau» und ein Gast «ganz» meldet; Team, Bots und fremde Seiten zählen nicht; Grenze je IP-Adresse, auch mit ausgefallenem Zwischenspeicher; Entwurfsseite und falsche Anfragen. Die Kennzahlen im Studio zeigen Aufrufe und Kaufquote (`income.test.ts`). Die Matrix der Mandantentrennung führt den neuen Weg.
  - Web 447 bestanden. Neu: Warteschlange der Aufrufe (einmal je Besuch, mit Vorschau-Angabe, in Paketen), Regel «halb sichtbar», Prozentanzeige.
  - Lint, Typprüfung und Tests: zuerst 41 von 42 Aufgaben erfolgreich. Die Architekturregel 4 meldete das neue SQL in `post-views.ts`. Es ist geprüft und freigegeben, danach API 1119 von 1119 bestanden.
  - Browser Chromium 1440 und 390 px:
    - `einnahmen.spec.ts`: 2 bestanden. Zwei Fans sehen den Beitrag als Vorschau und kaufen ihn; das Studio zeigt mindestens 2 Aufrufe, 2 Käufe, eine Kaufquote und CHF 6.00. Zuerst schlug der Test fehl, weil der Aufruf erst nach dem Kauf ankam und als ganzer zählte (Quote «–»); daraus entstand die Vorschau-Angabe der Karte. Ein zweiter Fehlschlag kam vom Test selbst, der ein Leerzeichen vor «%» erwartete.
    - Seiten mit Beitragskarten: `moderation`, `mitgliedschaften`, `kommentare` (18 bestanden) und `kauf`, `beitraege`, `milchglas`, `gallery`, `sammlungen` (62 bestanden).
    - Die ganze Browser-Suite lief für F-72 nicht.
  - Fotos: `bilder/30-entscheide/aufrufe-390.png` und `aufrufe-1440.png`.
- **Abweichungen und Offenes:**
  - Ob der Zähler eine Einwilligung braucht, bleibt bei F-17.
  - Die Tabelle zeigt wie bisher nur Beiträge mit mindestens einem Einzelkauf. Beiträge mit Aufrufen ohne Kauf erscheinen nicht.
  - Gezählt wird ab dem Tag, an dem diese Version läuft; frühere Aufrufe gibt es nicht.
  - Die Bot-Erkennung ist eine Näherung: Programme, die sich als Browser ausgeben, zählen mit.
  - Die Kaufquote bleibt eine Näherung (Punkt 2 der Frage): Aera ordnet Aufrufe und Käufe nicht derselben Person zu. Wer den Beitrag auf einem anderen Gerät kauft oder ihn über einen geteilten Link findet, verschiebt die Quote.
  - Die Herkunft je Beitrag hängt an F-48.

## F-48 Kurzlinks und Herkunft

- **Gebaut:**
  - **Kurzlinks:** Der Creator legt sie im Studio unter «Auswertungen» an, in der neuen Karte «Kurzlinks». Er gibt jedem Link den Namen eines Kanals, etwa «Instagram».
    - Ein Link hat die Form `<adresse>.<domain>/k/<code>`. Der Code hat 7 Zeichen aus 31 gut lesbaren Buchstaben und Ziffern (ohne i, l, o, 0, 1).
    - Die Karte zeigt je Link den Kanal, die Adresse mit «Link kopieren», die Klicks der letzten 30 Tage und alle Klicks. «Löschen» fragt vorher nach.
    - Höchstens 100 Links je Seite (`SHORT_LINKS_PER_CREATOR`). Namen haben 1 bis 40 Zeichen.
    - Die Karte steht auch ohne Einnahmen unter dem Leerzustand: Links werden vor dem ersten Kauf verteilt.
  - **Weg eines Kurzlinks:**
    - `/k/<code>` leitet mit 302 auf die Seite weiter und hängt `?k=<code>` an. Ein unbekannter Code führt ebenfalls auf die Seite.
    - Die Seite meldet die Ankunft einmal je Seitenaufruf an `POST /v1/pages/:address/visit`: den Code, `utm_source` und die verweisende Seite. Danach nimmt sie `k` aus der Adresse. So zählt ein Neuladen oder ein kopierter Link nicht noch einmal.
    - Die Weiterleitung selbst zählt nichts. Vorschau-Dienste, die nur die Adresse abrufen, zählen damit nicht.
  - **Klicks:** Sie werden je Link und Tag gezählt (Tabelle `short_link_click_days`), ohne Bezug zu einer Person.
    - Nicht gezählt werden das Team, Programme (dieselbe Erkennung wie bei F-72) und mehr als 60 Klicks je IP-Adresse und Stunde (`SHORT_LINK_CLICKS_PER_IP_PER_HOUR`, Beispielwert). Die IP-Adresse steht nur als Hashwert und nur eine Stunde im Zwischenspeicher.
  - **Kanal:**
    - Der Kurzlink nennt den Kanal mit seinem Namen. Ohne Kurzlink zählt `utm_source`. Sonst entscheidet die verweisende Seite: eine Suchmaschine gilt als «Suche», alles andere als «Direkt».
    - Ein Schritt innerhalb der eigenen Seite ändert nichts.
    - «Direkt» ersetzt keinen gemerkten Kanal. Sonst würde ein Neuladen oder ein Lesezeichen «Instagram» wieder löschen. Das ist meine Auslegung von «es zählt der letzte Kanal vor dem Kauf».
  - **Merken nur mit Einwilligung** (Entscheid bis F-17):
    - Den Kanal merkt sich nur der Browser eines angemeldeten Fans, der der Messung in ihrer neuen Fassung zustimmt.
    - Gespeichert wird er in einem eigenen Cookie der Seite: HttpOnly, nur für den Host der Seite, nur an `/v1/` geschickt, 30 Tage (`ORIGIN_KEEP_DAYS`), ohne Kennung der Person.
    - Bei allen anderen wird kein Cookie gesetzt, und ein altes wird gelöscht.
  - **Herkunft eines Kaufs:** Beim Öffnen eines Einzelkaufs, eines Produkts, eines Trinkgelds oder einer Mitgliedschaft wird der Kanal aus dem Cookie in `sale_origins` festgehalten. Das geschieht nur, wenn die Einwilligung dann noch gilt.
    - Die Datenbank prüft das selbst: Einwilligung, nicht anonymisiert, Käufer und Creator passen. Ein Eintrag lässt sich nicht ändern.
    - Wird die Einwilligung zurückgezogen oder das Konto gelöscht, löscht die Datenbank die Herkunft aller Käufe dieser Person.
    - Ein Fehler hier bricht keinen Kauf ab; er wird nur protokolliert.
  - **Studio:**
    - Unter «Auswertungen» gibt es die Karte «Herkunft der Mitglieder» (aktive Mitglieder nach Kanal, wie die Vorlage) und neu «Umsatz je Kanal» (letzte 30 Tage, brutto).
    - Im Dialog zum Mitglied steht die Zeile «Herkunft», wie in der Vorlage. Der CSV-Export der Mitglieder hat die Spalte «Herkunft» zwischen Status und Notiz.
    - Ohne bekannten Kanal steht «Unbekannt».
  - **Einwilligung:**
    - Die Fassung der Messung heisst neu `messung-2026-12b`. Die Texte im Onboarding und unter «Konto › Daten › Persönliche Empfehlung» nennen jetzt auch den Kanal eines Kaufs. Sie sagen auch, dass der Creator diesen Kanal sieht.
    - Wer der alten Fassung zugestimmt hat, behält die Empfehlung, aber für ihn wird kein Kanal gemerkt. Er sieht «Zustimmung erneuern» mit einer Erklärung.
    - Der Datenexport der Person enthält die Herkunft ihrer Käufe (Teil `origins`), und ihre Auskunft (`privacy.ts`) ebenfalls.
  - **Datenbank:** Migration `20261215230000_herkunft` mit `short_links`, `short_link_click_days` und `sale_origins`.
    - Dazu Prüfregeln (Code, Name, Klicks ≥ 1, genau ein Ziel) und drei Trigger (Einwilligung beim Anlegen, unveränderlich, Löschen beim Widerruf) mit dem Fehlercode AE036.
    - Alle drei Tabellen gehören zum Mandanten.
    - Das eigene SQL in `packages/db/src/origins.ts` ist in der Architekturregel 4 freigegeben: gebunden, auf `creator_id` gefiltert. Dazu kommt eine Sperre beim Anlegen, damit die Grenze von 100 Links auch bei gleichzeitigen Anfragen hält.
- **Tests:**
  - Domain 631 bestanden. Neu in `channel.test.ts`: Kanalnamen, Suchmaschinen, Ankunft, Cookie-Werte, Codes.
  - Datenbank 660 bestanden. Neu in `origins.test.ts` (8 Tests): Links und Grenze, Klicks, Herkunft nur mit Einwilligung und passendem Käufer, unveränderlich, Löschen beim Widerruf, Mitglieder und Umsatz je Kanal, fremder Creator.
  - Konfiguration 80, Worker 312 bestanden. Der Datenexport hat jetzt den Teil `origins`.
  - API: neu `origins.test.ts` mit 11 Tests. Sie decken ab:
    - Links im Studio und ihre Grenze, Zählen der Klicks samt Grenze je IP-Adresse;
    - Cookie nur bei Einwilligung zur neuen Fassung;
    - Reihenfolge von Kurzlink, `utm_source` und Suche, und dass «Direkt» einen gemerkten Kanal behält;
    - Herkunft bei Kauf und Mitgliedschaft, und die Kennzahlen im Studio.
    - Ausserdem: Die CSV-Erwartungen im Studio haben die neue Spalte, die Matrix der Mandantentrennung führt die vier neuen Wege, und Welt A hat einen Kurzlink, den B weder sieht noch anklickt.
  - Web 455 bestanden. Neu: Ankunft und Weiterleitung (`visit.test.ts`), Kanalnamen und Adresse eines Kurzlinks.
  - Lint, Typprüfung und Tests über alle Pakete: 42 von 42 Aufgaben erfolgreich, API 1136 von 1136 bestanden.
  - Browser Chromium 1440 und 390 px:
    - Neu `herkunft.spec.ts`. Der Creator legt einen Kurzlink an (zuerst ohne Namen: Fehlermeldung). Ein Gast und ein Fan mit Einwilligung kommen über ihn auf die Seite, und `k` verschwindet aus der Adresse. Der Fan lädt neu und tritt bei.
    - Das Studio zeigt danach 2 Klicks, «Instagram 1» in «Herkunft der Mitglieder» und CHF 5.00 in «Umsatz je Kanal». Der Dialog zeigt «Herkunft: Instagram». Nach dem Löschen des Links bleibt die Herkunft.
    - Bei 4 Wiederholungen je Breite: 8 bestanden.
    - **Gefundener Fehler:** In der ersten Fassung schlug der Test bei 3 Wiederholungen zweimal fehl («Direkt» statt «Instagram»). Ursache: Die Meldung lief im Entwicklungsmodus doppelt. Die zweite Meldung kam schon ohne Code an und überholte die erste. Jetzt meldet die Seite nur einmal je Seitenaufruf.
    - Erneut gelaufen: `studio`, `entdecken` (neue Texte, Spalte «Herkunft», «Herkunft: Unbekannt»), `einnahmen`, `mitgliedschaften`, `kauf` und `onboarding`, 50 bestanden.
    - Die ganze Browser-Suite lief für F-48 nicht.
  - Fotos:
    - `bilder/30-entscheide/kurzlinks-390.png` und `kurzlinks-1440.png`;
    - `herkunft-390.png`, `herkunft-umsatz-390.png` und `herkunft-1440.png`;
    - `herkunft-mitglied-390.png` und `herkunft-mitglied-1440.png`.
- **Abweichungen und Offenes:**
  - Keine Vorlage zeigt Kurzlinks. Die Karte ist aus den Bauteilen des Studios gebaut (Feld, Tabelle wie «Umsatz je Beitrag», Bestätigung wie beim Löschen eines Kommentars).
    - Auf dem Handy scrollt die Tabelle seitlich wie die anderen Tabellen des Studios.
    - Die Adresse bricht in der Spalte «Link» um.
  - Die Untertitel weichen bewusst von der Vorlage ab. Statt «Aktive Mitglieder nach erstem Kontakt» steht «nach dem Kanal, über den sie beigetreten sind», weil der letzte Kanal vor dem Kauf zählt.
  - Gäste und Fans ohne (neue) Einwilligung bekommen keine Herkunft. Sie stehen als «Unbekannt» in den Zahlen. Bis F-17 entschieden ist, bleibt «Unbekannt» deshalb wohl der grösste Posten.
  - Ein Verweis von instagram.com ohne Kurzlink zählt nach dem Vorschlag als «Direkt». Erkannt werden nur Suchmaschinen.
  - Die Herkunft je Beitrag (Hinweis bei F-72) ist nicht gebaut. Gebaut ist der Umsatz je Kanal über alle Erlösarten.
  - Ob Cookie und Klickzähler eine Einwilligung brauchen, klärt weiter die Fachperson (F-17).
  - Nebenbei behoben: Ein Test des Datenexports im Worker brauchte seit F-49 einen Meldegrund. Er fiel erst auf, als die Vorlage der Test-Datenbank neu gebaut wurde. Frühere Gesamtläufe haben also womöglich mit einer älteren Vorlage geprüft.

## Gesamtlauf der Browser-Tests nach Abschnitt 30

- Am 15.12.2026 nach F-48 lief die ganze Browser-Suite in Chromium bei 1440 und 390 px: 297 von 298 Tests bestanden, 1 fehlgeschlagen (16,2 Minuten).
- **Fehlgeschlagen:** `abnahme/barrierefreiheit.spec.ts`, «an address that leads nowhere shows its own page, in both languages» (1440 px). Es war der erste Test des Laufs. Der Seitenaufruf `/gibt-es-nicht` überschritt die 30 Sekunden (`net::ERR_ABORTED`). Der Container war vorher neu gestartet worden, und `next dev` kompilierte die Seiten noch zum ersten Mal.
- **Gegenprobe:** Dieselbe Datei lief danach bei beiden Breiten je zweimal, also 32 Durchgänge, alle bestanden. Ein Fehler im Produkt ist damit nicht belegt. Eine Wiederholung in der CI auf GitHub bestätigt das unter sauberen Bedingungen.
- Firefox und WebKit laufen nur in der CI.
