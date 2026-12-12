# Baubericht Abschnitt 15 (Teil 2): Kontolöschung

**Datum:** 12.12.2026
**Stand:** gebaut nach F-15 (Antwort vom 12.12.2026), und nach dem Vorschlag in F-54, soweit er nichts vorwegnimmt. Lokal geprüft. CI grün (Lauf 48948407634 auf 46b2631). Damit ist Abschnitt 15 vollständig bis auf den Weg nach der Anmeldung (F-50, Teil 1). Den ersten Teil beschreibt `docs/berichte/15-fan-bereich.md`.

Gebaut gegen:
- PRD F-7: Kontolöschung im Konto.
- PRD Abschnitt 12: Datenschutz.
- F-15: Platzhalter statt Name und E-Mail; Kontobuch und Belege bleiben; Inhalte gehen für 30 Tage in den Papierkorb; ein Creator mit bezahlten Mitgliedern kann nicht löschen.

Für die Löschung gibt es keine Vorlage (F-06). Die Ansicht ist aus «Daten» im Fan-Bereich und aus den Dialogen der Vorlagen abgeleitet. Was F-15 offenlässt, steht neu in F-54.

## Kurz

- **Konto löschen** auf `/konto/daten`, unter dem Datenexport:
  - Die Karte «Konto löschen» öffnet den Dialog «Konto endgültig löschen?».
  - Der Dialog sagt vorher, was geschieht: Anmeldung weg, Mitgliedschaften und Käufe enden, je eigene Seite «geht offline», das Kontobuch bleibt ohne Namen, vorher den Export herunterladen.
  - Bestätigt wird mit der eigenen E-Mail-Adresse, nochmals eingetippt.
  - Danach ist die Sitzung beendet und die Seite `/konto/geloescht` sagt «Dein Konto ist gelöscht.».
- **Was die Löschung tut** (F-15), in einer Transaktion:
  - **Konto:** Die E-Mail-Adresse wird zum Platzhalter `<id>@deleted.invalid`. Geburtsdatum, Zustimmung zur Messung und eine Rolle im Aera-Team gehen.
  - **Anmeldung:** Sitzungen, Passkeys, Authenticator-App, Apple und Google sowie offene Anmeldelinks gehen.
  - **Rechte:** Was die Person hat, endet. Die Zeilen bleiben, damit die Belege stimmen.
  - **Eigene Daten:** Einstellungen, gespeicherte Stellen und die Notizen eines Teams über die Person gehen. Ein fertiger Export läuft sofort ab; den Speicher räumt der Cron-Job.
  - **Seiten:** Jede eigene Seite geht offline; Name, Texte und Bilder der Seite gehen. Beiträge, Stufen, Produkte, Sammlungen und Dateien gehen in den Papierkorb; der Cron-Job entfernt sie nach 30 Tagen (`TRASH_RETENTION_DAYS`).
  - **Bleibt:** Das Kontobuch bleibt unverändert, ebenso Meldungen, Entscheide der Moderation und das Protokoll, alle mit dem pseudonymen Bezug.
- **Was eine Löschung verhindert**, bis F-54 beantwortet ist:
  - bezahlte Mitglieder der eigenen Seite (F-15 und F-13);
  - eine eigene laufende bezahlte Mitgliedschaft (F-54, Punkt 2; gibt es erst ab Abschnitt 19);
  - ein Auszahlungskonto bei Stripe (F-54, Punkt 1);
  - ein Export, der gerade geschrieben wird.

  Statt der Schaltfläche steht dann «Das geht noch nicht:» mit den Gründen.
- **Wo ein gelöschtes Konto noch vorkommt:**
  - **Studio, Mitgliederliste:** «Gelöschtes Konto», ohne Adresse und ohne Notiz. Der Dialog sagt, dass die Notizen mit dem Konto gelöscht wurden. Eine neue Notiz lehnt der Server ab (`member_deleted`).
  - **Studio, Export der Mitglieder (CSV):** «Gelöschtes Konto» statt der Adresse.
  - **Admin, Support-Ansicht:** «Auf eigenen Wunsch gelöscht am …» mit dem Abzeichen «Gelöscht».
  - **E-Mails:** An ein gelöschtes Konto geht keine E-Mail mehr, weder Beitrags-E-Mails noch Hinweise der Moderation.

## Was gebaut ist

### Regeln (`packages/domain/src/library/deletion.ts`)

- **Hindernisse:** `deletionBlockers` gibt die Gründe in fester Reihenfolge zurück, jeden einmal: `paid_members`, `payout_account`, `paid_membership`, `export_running`.
- **Platzhalter:** `deletedEmail(id)` und `isDeletedEmail`. `.invalid` ist nach RFC 2606 eine Domain, die es nie gibt. `DELETED_PAGE_NAME` füllt den Namen der Seite innerhalb seiner Grenzen von 2 bis 60 Zeichen.
- **Bestätigung:** `confirmsDeletion` nimmt die eigene Adresse in jeder Gross- und Kleinschreibung und mit Leerzeichen davor oder danach an. Alles andere lehnt es ab, auch eine leere Eingabe.

### Datenmodell (Migration `20261212080000_kontoloeschung`)

- **Spalte:** `users.anonymized_at`.
- **Check `users_anonymized_blank`:** Ein gelöschtes Konto hat genau den Platzhalter als Adresse, kein Geburtsdatum, keine Zustimmung zur Messung und keine Rolle im Aera-Team.
- **Check `users_placeholder_reserved`:** Kein anderes Konto darf eine Adresse auf `@deleted.invalid` haben.
- **Trigger `users_anonymized_final`:** Eine Löschung lässt sich nicht zurücknehmen; Zeitpunkt und Platzhalter bleiben.

### Datenbank (`packages/db/src/deletion.ts`, `db.deletion`)

- **`blockersOf(userId)`** liefert, was die Datenbank weiss: Auszahlungskonto und laufender Export.
- **`deleteAccount({ userId, at, requestId })`** löscht in einer Transaktion. Das Ergebnis ist `deleted`, `not_found` oder `refused`.
  - Ob eine Löschung aufgehalten wird, prüft die Funktion in der Transaktion nochmals.
  - Der erste Schreibzugriff sperrt die Zeile. Eine zweite Löschung desselben Kontos wartet und findet es dann gelöscht.
  - Das Protokoll bekommt `account.deleted` mit der Request-ID und ohne die Adresse.
- **Die Tabellen der Anmeldung, der Teams und der Rechte** fasst die Löschung nur über die Module an, denen sie gehören:
  - `accounts.ts`: `forgetSignIn`;
  - `fans.ts`: `endEntitlementsOf`;
  - `onboarding.ts`: `ownedCreatorIds` und `stopConsentRequests`;
  - `pages.ts`: `lockPage` und `unpublishPage`.

  Der Architekturtest hält das fest.
- **Wo ein gelöschtes Konto nicht mehr erscheint:**
  - `accounts.ts`: Eine Anmeldung und eine laufende Sitzung finden das Konto nicht mehr; `refuseLocked` wirft.
  - `mailings.ts`: Beitrags-E-Mails gehen nicht an Platzhalter.
  - `moderation.ts`: Hinweise der Moderation ebenso nicht.
  - `members.ts`: Die Adresse ist `null`, und die Suche findet das Konto weder über den Platzhalter noch über die alte Adresse.

### API (`apps/api/src/routes/deletion.ts`)

| Route | Zweck |
| --- | --- |
| `GET /v1/me/deletion` | Adresse zum Eintippen, eigene Seiten mit Name und Adresse, Hindernisse, Tage im Papierkorb. `private, no-store`. |
| `POST /v1/me/deletion` | `{ confirm }`. Bei Erfolg 204 und abgelaufener Sitzung. Falsche Adresse: 422 `confirmation_mismatch`. Hindernis: 409 `deletion_blocked`. Konto weg: 404. |

- Die bezahlten Mitglieder einer Seite und die eigene bezahlte Mitgliedschaft fragt die Route bei `@aera/access` ab (`hasPayingMembers`, `holdingsOf`). Die Rechte liest weiter nur die Zugriffsprüfung.
- Beide Routen verlangen eine Anmeldung. `POST` verlangt zusätzlich das CSRF-Token und läuft durch die Mandantenmatrix: 3 neue Einträge. Die Proben dort tippen die Adresse einer anderen Person ein und löschen deshalb niemanden.
- **Studio:** `memberView.email` darf `null` sein. Eine Notiz zu einem gelöschten Konto gibt 409 `member_deleted`.
- **Admin:** Die Support-Ansicht liefert `deletedAt`.

### Web

- **`components/account/AccountDeletion.tsx`** zeigt die Karte und den Dialog.
  - Der Fokus springt beim Öffnen ins Feld.
  - Eine falsche Adresse markiert das Feld und sagt: «Die Adresse stimmt nicht mit deinem Konto überein.»
  - «Abbrechen» setzt alles zurück.
  - Kommt beim Absenden ein Hindernis dazu, schliesst der Dialog, und die Karte zeigt den Grund.
  - Ist das Konto schon weg, geht es zur Anmeldung.
- **`components/account/deletion.ts`** enthält die reinen Helfer: Wann sich der Dialog öffnen lässt, ob die Adresse stimmt, und was ein Fehler des Servers bedeutet.
- **Seite `/konto/geloescht`** folgt dem Rahmen der Anmeldeseiten. Sie wird nicht indexiert.
- **Studio und Admin:** Die Mitgliederliste und die Support-Ansicht zeigen gelöschte Konten wie oben beschrieben.
- **Texte** gibt es in de-CH und en, mit denselben ICU-Argumenten in beiden Katalogen.

## Fehler, die beim Prüfen gefunden wurden

1. **Typprüfung:** `AccountUser` hatte kein `anonymizedAt`, die Support-Ansicht brauchte es. Feld und Abbildung sind ergänzt.
2. **Datenbanktest zur Suche:** Der Test suchte mit den ersten sechs Zeichen der alten Adresse und fand so die andere Person, deren Adresse gleich anfing. Der Fehler lag im Test, nicht im Produkt. Er sucht jetzt mit der ganzen alten Adresse.
3. **Abdeckung:** `routes/deletion.ts` deckte nur 75 % der Zweige ab. Ungetestet war, was geschieht, wenn sich zwischen der Prüfung der API und der Transaktion etwas ändert. Zwei neue Tests decken das jetzt ab (siehe unten); die Datei ist zu 100 % abgedeckt.
4. **Fotos:** In den Listen im Dialog fehlten die Aufzählungspunkte, weil der CSS-Reset sie entfernt. Sie sind ergänzt, und die Fotos sind neu aufgenommen.
5. **Bestehender Export-Test, in der ganzen Suite fehlgeschlagen:** Der Test «writes the export, sends an e-mail and hands out the archive» suchte die Statuszeile in der ganzen Seite. Mit der Karte «Konto löschen» hat `/konto/daten` zwei Statuszeilen, je eine pro Karte, und der Test fand zwei. Die Seite ist richtig so: Jede Karte meldet ihr Ergebnis selbst. Der Test sucht jetzt in der Karte «Datenexport».

## Tests

| Bereich | Neue Tests | Ergebnis |
| --- | --- | --- |
| Regeln `library/deletion.test.ts`: Hindernisse, Platzhalter, Name der Seite, Bestätigung | 7 | Paket domain: 322 von 322 bestanden |
| Datenbank `deletion.test.ts` | 13 | Paket db: 301 von 301 bestanden |
| API `deletion.test.ts` | 12 | API: 541 von 541 bestanden |
| Mandantenmatrix | 3 neue Einträge | 182 von 182 bestanden |
| Web `account/deletion.test.ts`: Dialog nur ohne Hindernis, Adresse ohne Gross- und Kleinschreibung, Bedeutung der Fehler | 3 | Web: 192 von 192 bestanden |

Was die neuen Tests prüfen:

- **Datenbank** (13 Tests):
  - Platzhalter und Anmeldung weg; keine E-Mails mehr; jeder Weg hinein abgelehnt.
  - Niemand nennt das Konto mehr: Mitgliederliste, Suche, Hinweise der Moderation.
  - Eine Löschung geschieht genau einmal, auch parallel. Eine unbekannte ID ist kein Konto. Die Rolle im Aera-Team geht mit.
  - Die Seite eines Creators geht offline und ihr Inhalt in den Papierkorb. Das Kontobuch bleibt gleich.
  - Der Zustimmungslink hört auf zu gelten; eine gegebene Zustimmung bleibt.
  - Auszahlungskonto und laufender Export halten die Löschung auf und ändern nichts.
  - Die Datenbank hält die Löschung endgültig und den Platzhalter in seiner Form.
- **API** (12 Tests):
  - Adresse und Seiten in der Antwort.
  - Hindernisse: bezahlte Mitglieder und eigene bezahlte Mitgliedschaft (409). Eine geschenkte Mitgliedschaft hält nicht auf. Auszahlungskonto und Export halten auf.
  - Falsche oder fremde Adresse: 422, niemand gelöscht.
  - Ohne Anmeldung 401, ohne CSRF-Token 403.
  - Ein Fan wird gelöscht: Sitzung und Cookie sind weg, das Protokoll hat keine Adresse, und die Adresse ist wieder frei für ein neues Konto.
  - Ein Creator wird gelöscht: Die Seite gibt 404, die Adresse bleibt vergeben.
  - Zweimal gedrückt heisst einmal gelöscht, mit einem einzigen Eintrag im Protokoll.
  - Wird zwischen der Prüfung der API und der Löschung ein Export angefordert, lehnt die Datenbank in ihrer Transaktion ab (409), und das Konto bleibt.
  - Wird das Konto in dieser Zeit anderswo gelöscht, antworten `GET` und `POST` mit 404, und das Protokoll hat einen einzigen Eintrag.

Weitere Pakete ohne neue Tests liefen ebenfalls durch: access 56 von 56, worker 109 von 109, i18n 11 von 11. Lint in api, web, db und domain und die Typprüfung von db, api, web und worker sind ohne Befund.

- **Die Löschung lässt das Kontobuch unverändert** (BAUPLAN-Test): Der Datenbanktest «leaves the ledger exactly as it was» bucht zwei Zahlungen auf die Seite eines Creators und liest alle Transaktionen und Einträge. Dann löscht er das Konto und erwartet genau dieselben Zeilen.

**Abdeckung** (Ziel für Zahlungs- und Zugriffslogik mindestens 90 %; Anweisungen / Zweige / Funktionen / Zeilen):

| Datei | Anweisungen | Zweige | Funktionen | Zeilen |
| --- | --- | --- | --- | --- |
| API `routes/deletion.ts` | 100 % | 100 % | 100 % | 100 % |
| db `deletion.ts` | 100 % | 96.66 % | 100 % | 100 % |
| db `members.ts` | 100 % | 90.9 % | 100 % | 100 % |
| db `accounts.ts` | 98.71 % | 91.66 % | 100 % | 98.51 % |
| db `fans.ts`, `mailings.ts` | 100 % | 100 % | 100 % | 100 % |
| db `onboarding.ts` | 100 % | 95.38 % | 100 % | 100 % |
| db `moderation.ts` | 97.5 % | 94.88 % | 96.29 % | 97.12 % |

Pakete gesamt: API 98.73 / 94.68 / 98.78 / 99.41, db 98.92 / 94.81 / 99.16 / 99.04.

**Ende-zu-Ende** (`apps/web/e2e/konto-loeschen.spec.ts`, bei 390 und 1440 px, lokal nur Chromium):

1. **Fan löscht sein Konto:**
   - Karte unter dem Export; axe.
   - Der Dialog öffnet sich mit dem Fokus im Feld.
   - Eine falsche Adresse zeigt den Fehler; «Abbrechen» setzt das Feld zurück.
   - Mit der eigenen Adresse geht es nach `/konto/geloescht`; axe.
   - `/konto/daten` leitet danach zur Anmeldung.
2. **Hindernis:** Eine bezahlte Mitgliedschaft wird von Hand in die Datenbank geschrieben, weil es Käufe erst ab Abschnitt 19 gibt. Die Karte nennt dann den Grund und zeigt keine Schaltfläche.
3. **Creator und Mitglied:**
   - Das Mitglied löscht sein Konto.
   - Das Studio zeigt «Gelöschtes Konto» ohne Notiz; der Dialog erklärt, warum; axe.
   - Danach nennt der Dialog des Creators die Seite «Lina Fort» mit ihrer Adresse. Der Creator löscht sein Konto.

**Läufe lokal:**

- **Kontolöschung:** 6 von 6 bestanden.
- **Ganze Suite**, 390 und 1440 px:
  - Lauf 1: Der Export-Test ist **fehlgeschlagen** (Fehler 5 oben). Während des Laufs wurde zudem der Docker-Dienst dieser Umgebung beendet, weil seine Laufzeit im Hintergrund abgelaufen war. Danach scheiterten drei Auszahlungstests an der fehlenden Datenbank. Der Lauf wurde abgebrochen.
  - Lauf 2, mit neu gestartetem Docker und dem korrigierten Test: **136 von 136 bestanden** (4,9 Minuten).
- **Fotos** (`pnpm --filter @aera/web report:photos kontoloeschung`): 2 von 2 bestanden, vor und nach der Korrektur der Aufzählungspunkte.

**CI:** Der Lauf 48947589014 auf 9eb2b74 wurde abgebrochen, weil der nächste Push (46b2631, F-18) ihn ersetzt hat (`cancel-in-progress`). Der Lauf 48948407634 auf 46b2631 enthält diesen Abschnitt und ist grün: «Lint, types, tests» erfolgreich (07:43 bis 08:08 UTC, 12.12.2026).

## Ansichten im Browser (390 und 1440 px)

Es gibt keine Vorlage (F-06), die Bilder zeigen also nur Aera. Sie liegen in `docs/berichte/bilder/15-kontoloeschung/`.

| Ansicht | Bilder |
| --- | --- |
| Daten mit der Karte «Konto löschen» | `daten-mit-loeschen-1440-aera.jpg`, `daten-mit-loeschen-390-aera.jpg` |
| Dialog mit falscher Adresse | `dialog-falsche-adresse-1440-aera.jpg`, `dialog-falsche-adresse-390-aera.jpg` |
| Konto gelöscht | `geloescht-1440-aera.jpg`, `geloescht-390-aera.jpg` |
| Studio mit gelöschtem Mitglied | `studio-geloeschtes-mitglied-1440-aera.jpg`, `studio-geloeschtes-mitglied-390-aera.jpg` |
| Dialog eines Creators mit Seite | `dialog-creator-1440-aera.jpg`, `dialog-creator-390-aera.jpg` |

- **Abgeleitet** aus «Daten» und den Dialogen der Vorlagen: Karte mit der asymmetrischen Ecke, Dialog mit Titel und Schliessen-Knopf, Feld mit Hinweis und Fehler darunter.
- **Die Schaltfläche auf der Karte** ist ein roter Textknopf, damit sie nicht mit «Export anfordern» verwechselt wird. Im Dialog steht die Hauptschaltfläche zuerst und nennt die Handlung: «Konto endgültig löschen».
- **Testadressen** wie `bericht-loeschen-1797…@example.test` sind länger als echte und brechen auf dem Handy um.

## Entscheidungen in diesem Abschnitt

Keine davon greift einer offenen Frage vor; jede lässt sich ändern.

- **Bestätigung mit der eigenen Adresse:** Aera hat keine Passwörter. Die Adresse nochmals einzutippen hält ein versehentliches Löschen auf, ohne einen zweiten Weg zu brauchen.
- **Die Zeile des Kontos bleibt, mit Platzhalter:** So zeigen Kontobuch, Belege, Meldungen und Protokoll weiter auf dasselbe pseudonyme Konto (F-15). Die alte Adresse ist sofort wieder frei: Wer sich damit neu anmeldet, bekommt ein neues, leeres Konto.
- **Rechte enden, statt gelöscht zu werden:** Die Zeilen bleiben für die Belege. Eine geschenkte Mitgliedschaft hält die Löschung nicht auf; sie endet mit dem Konto.
- **Ein laufender Export hält die Löschung auf:** Sonst schriebe der Worker ein Archiv für ein Konto, das es nicht mehr gibt. Ein fertiger Export läuft sofort ab.
- **Die Rolle im Aera-Team geht mit:** Ein gelöschtes Konto kann nichts mehr freigeben oder sperren.
- **Offline nehmen unter derselben Zeilensperre wie das Veröffentlichen:** Eine Seite kann nicht in demselben Moment online gehen, in dem ihr Konto gelöscht wird.
- **Die Adresse der Seite bleibt vergeben** (F-54, Punkt 3, wie vorgeschlagen): Die Zeile des Creators bleibt, und niemand kann die Adresse neu wählen.

## Was nicht gebaut ist, und warum

- **Ein Auszahlungskonto schliessen** (F-54, Punkt 1): Bis zur Antwort lehnt der Server die Löschung ab, solange ein Auszahlungskonto bei Stripe besteht. Die Seite nennt den Grund.
- **Eine laufende bezahlte Mitgliedschaft kündigen** (F-54, Punkt 2): Bis zur Antwort lehnt der Server die Löschung ab. Solche Mitgliedschaften gibt es erst ab Abschnitt 19.
- **Eine E-Mail nach der Löschung:** Die PRD verlangt keine. Die Bestätigung steht auf `/konto/geloescht`.
- **Ein Link von `/konto/geloescht` zur Startseite:** Die Startseite (Abschnitt 13) ist blockiert (F-01, F-28, F-29). Der Link kommt mit ihr.

## Was offen bleibt

- F-54 ist offen und blockiert die Löschung eines Kontos mit Auszahlungskonto (gebraucht vor Abschnitt 29).
- **Für Abschnitt 19:** Ob bezahlte Mitglieder oder eine eigene bezahlte Mitgliedschaft die Löschung aufhalten, prüft heute die API vor der Transaktion. Heute kann keine solche Mitgliedschaft entstehen. Mit dem Checkout kann aber eine dazwischen beginnen. Diese Prüfung muss dann in die Transaktion, oder der Checkout muss ein gelöschtes Konto ablehnen.
- **Teams:** Heute hat jede Seite nur die Rolle «owner», also nur die Person, die löscht. Kommen weitere Rollen dazu, muss die Löschung auch regeln, was mit dem übrigen Team geschieht.
- F-50, Teil 1 (Weg nach der Anmeldung in die Bibliothek) bleibt offen.
