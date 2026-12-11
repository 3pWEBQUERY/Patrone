# Baubericht Abschnitt 3: Anmeldung und Konten

**Datum:** 11.12.2026
**Stand:** gebaut und geprüft. Kein Haltepunkt; weiter mit Abschnitt 4.

## Kurz

- **Anmelden ohne Passwort.** Creator eröffnen ein Konto und melden sich wieder an:
  - mit einem Link per E-Mail, lokal über Mailpit
  - mit einem Passkey
  - mit Google oder Apple über OpenID Connect
- **Google und Apple** sind fertig gebaut und gegen einen lokalen OIDC-Anbieter getestet. Der echte Test braucht die Zugänge aus F-24.
- **Zweiter Faktor nach F-07:** Passkey und Authenticator-App.
  - Eine Anmeldung mit Passkey reicht allein.
  - Nach Link, Apple oder Google fragt die Seite «Bestätige, dass du es bist» nach dem zweiten Faktor, sobald einer eingerichtet ist.
  - Admins brauchen ihn ab der ersten Anmeldung.
- **Neue Seite `/konto/sicherheit`:** Passkeys, Authenticator-App mit QR-Code, angemeldete Geräte, Abmelden auf allen Geräten.
- **Neu dazugekommen:**
  - Paket `packages/email` mit der Anmelde-E-Mail in de-CH und en
  - Dienst `apps/worker`, der die E-Mails verschickt
  - Cron-Job `sign-in-records`, der alte Anmeldelinks und Sitzungen löscht (F-35)
- **Gefunden und behoben** habe ich unterwegs vier Fehler; der wichtigste: Eine Adresse, die der Passwortmanager vor dem Laden der Seite einträgt, ging verloren (siehe «Unterwegs gefunden»).

## Was gebaut ist

### Datenmodell (`packages/db`)
- **Migration `20261211070337_anmeldung`:** `sessions`, `sign_in_links`, `passkeys`, `totp_factors`, `oauth_identities`.
- **Geheimnisse:**
  - Sitzungen und Links speichern nur den SHA-256-Wert ihres Tokens.
  - Das Geheimnis der Authenticator-App liegt mit AES-256-GCM verschlüsselt; der Schlüssel `AUTH_ENCRYPTION_KEY` steht nur in der Umgebung.
- **Trigger (AE006):**
  - Ein benutzter Link lässt sich nicht zurücksetzen.
  - Eine Sitzung lässt sich nicht verlängern und wechselt weder Konto noch Token.
  - Ein Widerruf und die Bestätigung des zweiten Faktors sind endgültig.
- **Zugang im Code:** Nur `src/accounts.ts` liest und schreibt diese Tabellen, dazu das Aufräumen in `src/sign-in-records.ts`. Der Architekturtest prüft das.
- **Audit-Protokoll:** Sicherheitsänderungen landen dort: Passkey, Authenticator-App, alle Geräte abmelden, Apple oder Google verknüpft, Aufräumen.

### API (`/v1/auth`)

| Route | Zweck |
| --- | --- |
| `POST /link`, `POST /link/verify` | Link anfordern und einlösen |
| `GET /session`, `GET /sessions`, `DELETE /sessions/:id` | eigene Sitzung, Geräteliste, ein Gerät abmelden |
| `POST /sign-out`, `POST /sign-out-everywhere` | abmelden, hier oder überall |
| `POST /passkey/options`, `POST /passkey/verify` | mit Passkey anmelden |
| `GET /passkeys`, `POST /passkeys/options`, `POST /passkeys`, `DELETE /passkeys/:id` | Passkeys verwalten |
| `POST /totp`, `POST /totp/confirm`, `DELETE /totp` | Authenticator-App einrichten und entfernen |
| `GET /factors` | eingerichtete Faktoren |
| `POST /second-factor/passkey/options`, `POST /second-factor/passkey`, `POST /second-factor/totp` | zweiten Faktor bestätigen |
| `GET /providers` | welche Anbieter eingeschaltet sind |
| `GET /oauth/:provider`, `GET /oauth/:provider/callback`, `POST /oauth/apple/callback` | Google und Apple |

- **Sitzung:**
  - Cookie `aera_session` (unter https `__Secure-aera_session`), HttpOnly, SameSite=Lax, gültig für die Plattform-Domain und ihre Unterdomains.
  - Höchstens 30 Tage, nach 14 Tagen ohne Nutzung beendet. Beides ist einstellbar (`SESSION_MAX_AGE_DAYS`, `SESSION_IDLE_TIMEOUT_DAYS`).
- **CSRF-Schutz:**
  - Jede ändernde Anfrage braucht den Header `x-csrf-token`; er ist aus dem Sitzungstoken abgeleitet.
  - Dazu kommt die Prüfung der Herkunft: nur die Web-Adresse und Unterdomains der Plattform.
  - Einzige Ausnahme ist Apples Rückruf per Formular. Er liest keine Sitzung, gibt nur `code`, `state` und `iss` weiter und muss in der Route begründet sein, sonst startet die API nicht.
- **Anfragebegrenzung** (alle einstellbar):
  - Links je Adresse und Stunde (5)
  - Anfragen an `/v1/auth` je IP und Stunde (60)
  - Versuche für den zweiten Faktor je Konto und Stunde (10)
  - Anfragen je IP und Minute für die ganze API (300)
- **Link:**
  - 15 Minuten gültig, nur einmal verwendbar.
  - Er meldet nur in dem Browser an, der ihn angefordert hat. Das ist die Übergangslösung aus F-33.
- **Google und Apple:**
  - Autorisierungscode mit PKCE, `state` und `nonce`; der Ablauf ist mit einem Cookie an den Browser gebunden.
  - Apple antwortet per Formular (`form_post`). Das Client-Secret ist ein ES256-JWT, das die API selbst signiert.
  - Eine bestätigte E-Mail verknüpft das Konto mit einem bestehenden. Eine unbestätigte oder fehlende Adresse wird abgelehnt.
  - Anbieter ohne Zugangsdaten sind aus, und ihre Schaltflächen erscheinen nicht.
- **Logs** enthalten keine Abfrageparameter. So landen weder OAuth-Codes noch Links im Log; der Worker nennt nur die Job-Nummer.

### Zweiter Faktor (F-07)
- **Arten:** Passkeys (mehrere möglich) und eine Authenticator-App (6 Ziffern, 30 Sekunden, ±1 Zeitfenster).
- **Einmalige Codes:** Jeder Code gilt nur einmal. Ein bereits verwendeter Code und alle älteren werden abgelehnt.
- **Admins:** Wer ohne Faktor angemeldet ist, sieht «Als Admin brauchst du einen zweiten Faktor». Den letzten Faktor kann ein Admin nicht entfernen.
- **Vor dem Veröffentlichen und der Auszahlung:** Die Sperre kommt mit diesen Funktionen in Abschnitt 11 und 18. Die API liefert den Stand dafür schon (`secondFactor`: `not_set_up`, `setup_required`, `pending`, `confirmed`).

### E-Mail und Worker
- **Anfrage:** Die API wartet nie auf den Mailserver. Sie legt einen Auftrag in die Warteschlange (BullMQ auf Redis).
- **Versand:** `apps/worker` verschickt ihn und versucht es bis zu fünfmal. Ein fehlerhafter Auftrag wird nicht wiederholt.
- **Die E-Mail** hat einen Text- und einen HTML-Teil, in der Sprache der Anfrage. Ihre Texte stehen im Anhang.

### Web (`apps/web`)
- Die Web-App leitet `/v1/*` an die API weiter. Damit sehen Cookie, Herkunftsprüfung und OAuth-Rückruf eine einzige Adresse.

| Ansicht | Vorlage | Inhalt |
| --- | --- | --- |
| `/start` | Onboarding, Schritt «Start» | Studio eröffnen: E-Mail, Apple, Google; rechts «So läuft es ab» |
| `/anmelden` | keine (F-06) | Wiederkehrende Anmeldung: E-Mail, Passkey, Apple, Google |
| `/anmelden/link` | keine | Link einlösen; Zustände ungültig, verbraucht, abgelaufen, anderer Browser, Fehler |
| `/anmelden/weiter` | keine | leitet nach der Anmeldung zum Ziel |
| `/anmelden/bestaetigen` | keine | zweiten Faktor bestätigen: Passkey oder Code |
| `/konto/sicherheit` | keine | Passkeys, Authenticator-App, Geräte, Abmelden |

- **Abgeleitet nach F-06:** Die Ansichten ohne Vorlage sind aus Bauteilen und Stil der Vorlagen gebaut.
  - Titel mit zweiter Zeile, Felder, Schaltflächen, Karten, Dialog, Toast.
  - Die Sicherheitsseite liegt auf dem Hintergrund des Studios.
- **Ziel nach der Anmeldung:** vorerst `/konto/sicherheit`. Mit Abschnitt 5 führt eine neue Registrierung direkt zu Schritt 1 des Onboardings, später das Studio.

### Mandantenmatrix
- **Anmeldung:** Der Runner meldet sich über den echten Link-Ablauf als Creator B und als Fan ohne Zugriffsrecht an.
- **Abdeckung:** Er ruft jede Route gegen die Daten von Creator A auf. Alle neuen Routen stehen in der Matrix.

### Aufräumen (Cron)
- **Job `sign-in-records`:** löscht Anmeldelinks und Sitzungen, die länger als `SIGN_IN_RECORD_RETENTION_DAYS` abgelaufen oder widerrufen sind.
- **Wert:** in `.env.example` 7 Tage. Die Frist ist F-35.
- **Ablauf:** Er löscht in Stapeln und schreibt je Tabelle einen Eintrag ins Audit-Protokoll.

## Tests

| Bereich | Tests | Ergebnis |
| --- | --- | --- |
| API (`apps/api`) | 168, davon 40 Link und Sitzung, 21 zweiter Faktor, 29 OAuth, 43 Mandantenmatrix, 6 Architektur | alle bestanden |
| Datenbank (`packages/db`) | 77, davon 21 Konten, 2 Aufräumen | alle bestanden |
| Cron | 8 | alle bestanden |
| Worker, E-Mail | 6 und 6 | alle bestanden |
| Konfiguration | 17 | alle bestanden |
| Web (Einheit) | 13 | alle bestanden |
| Übrige (domain, ui, i18n) | 77, 61, 11 | alle bestanden |
| **Summe** | **444** | **alle bestanden** |

- **Abdeckung:**

  | Paket | Anweisungen | Zweige | Funktionen | Zeilen |
  | --- | --- | --- | --- | --- |
  | API | 99.2 % | 96.3 % | 99.3 % | 100 % |
  | db | 98.1 % | 93.9 % | 98.9 % | 97.9 % |

  `auth/oauth.ts` und `routes/oauth.ts` stehen bei 100 %. Unter 100 % liegen nur Abwehrzweige: `routes/second-factor.ts` (90 % Zweige), `auth/session.ts` (96.7 % Zweige) sowie die älteren `app.ts`, `request-id.ts` und `routes/health.ts`.
- **Was die Tests abdecken:**
  - Link: Ablauf, Wiederverwendung, Fälschung, anderer Browser, Begrenzung je Adresse und IP.
  - Sitzungen: Cookie-Flags, CSRF, Herkunft, Leerlauf und Höchstdauer, Widerruf.
  - Passkey mit simuliertem Authenticator: Anmelden, Zähler, zweiter Faktor.
  - Authenticator-App: Einrichten, Zeitfenster, Wiederverwendung.
  - OAuth gegen einen lokalen OIDC-Anbieter (`oidc-provider`):
    - neues Konto, Verknüpfen, unbestätigte und fehlende Adresse
    - Abbruch, anderer Browser, Wiederholung, gefälschter Code
    - Apples Formular
    - Logs ohne Code
- **Ende-zu-Ende (Playwright, Chromium bei 1440 und 390 px):**
  - **Ergebnis:** 48 bestanden, davon 24 neu für die Anmeldung. `auth.spec.ts` lief dreimal hintereinander (60 von 60), der Test zur frühen Eingabe zehnmal (20 von 20).
  - **Ablauf:** Die Tests starten API, Worker, Web und den Test-Anbieter selbst. Die E-Mail holen sie aus Mailpit.
  - **Was sie prüfen:**
    - Studio eröffnen per Link, mit Prüfung von leerem und unvollständigem Feld
    - Link nur einmal und nur im eigenen Browser
    - kaputter Link
    - Konto ohne Anmeldung gesperrt
    - Passkey anlegen, damit anmelden, entfernen (nur Chromium: virtueller Authenticator)
    - Authenticator-App einrichten, danach Code nach dem Link, falscher Code abgelehnt
    - Google an- und abmelden, Abbruch beim Anbieter
    - ein anderes Gerät abmelden
    - überall abmelden
    - Eingabe vor dem Laden der Seite
  - **axe** (WCAG 2.2 AA): keine ernsten oder kritischen Befunde auf jeder neuen Ansicht, auch mit offenem Dialog.
- **Firefox und WebKit** laufen nur im CI, weil lokal nur Chromium installiert ist. Das CI trägt dafür `aera.localhost` in `/etc/hosts` ein. Nachtrag: Der CI-Lauf zum Commit dieses Abschnitts hat alle Ende-zu-Ende-Tests in Chromium, Firefox und WebKit bestanden.
- **Build:** `pnpm build` erfolgreich. Der gebaute Cron-Job `sign-in-records` lief lokal mit Exit-Code 0.
- **Weitere Prüfungen:** Formatierung, Lint und Typen sind sauber.

## Ansichten im Browser (390 und 1440 px)

Die Fotos liegen in `docs/berichte/bilder/03-anmeldung/`. Erstellt werden sie mit `pnpm --filter @aera/web report:photos anmeldung`.

| Ansicht | Fotos |
| --- | --- |
| Studio eröffnen | `start-{390,1440}-aera.jpg` neben `start-{390,1440}-vorlage.jpg` |
| Link geschickt | `start-gesendet-{390,1440}-aera.jpg` neben `…-vorlage.jpg` |
| Anmelden | `anmelden-{390,1440}-aera.jpg`, mit Fehler: `anmelden-fehler-…` |
| Link ungültig | `link-ungueltig-…` |
| Bestätigen | `bestaetigen-…` |
| Sicherheit | `sicherheit-neu-…`, `sicherheit-app-einrichten-…`, `sicherheit-geschuetzt-…`, `sicherheit-dialog-…` |

**Vergleich mit der Vorlage («Studio eröffnen»):** Aufbau, Titel, Feld, Schaltflächen, Trennlinie «oder» und die Spalte «So läuft es ab» stimmen auf beiden Breiten überein. Abweichungen:
- **Sprachwahl oben rechts:** neu, wie in den anderen Ansichten.
- **«Du hast schon ein Konto? Anmelden»:** neu, führt zu `/anmelden`.
- **Fussnote «Interaktive Vorschau …»:** gehört nur zum Prototyp und entfällt.
- **Apple und Google:** Die Fotos zeigen nur Google, weil in der Testumgebung nur Google eingeschaltet ist. Mit beiden stehen sie nebeneinander wie in der Vorlage. Ohne Zugangsdaten erscheint keine der beiden Schaltflächen.
- **Link geschickt:** Hier steht neu «Öffne ihn in diesem Browser. Er gilt 15 Minuten.». Die Schaltfläche «Weiter zur Einrichtung» und der Hinweis zur Vorschau gibt es nur im Prototyp; im Produkt kommt die echte E-Mail.

## Unterwegs gefunden und behoben

1. **Frühe Eingabe ging verloren.** Trug jemand (oder der Passwortmanager) die Adresse ein, bevor die Seite fertig geladen war, stand sie zwar im Feld. «Link senden» meldete aber «Gib deine E-Mail-Adresse ein.».
   - **Behoben:** Die Formulare übernehmen beim Start, was schon im Feld steht, und lesen beim Absenden das Feld selbst. Das gilt für Anmelden und Bestätigen.
   - **Test:** ein Ende-zu-Ende-Test, der das Skript der Seite zurückhält.
2. **Adresse in der URL.** Wer vor dem Laden absendete, hätte die Adresse per GET in die URL und damit ins Server-Log geschickt. Die Formulare senden jetzt per POST.
3. **Unsichtbare Karten.** Auf der Sicherheitsseite lagen papierfarbene Karten auf papierfarbenem Grund. Die Seite nutzt jetzt den Hintergrund des Studios.
4. **Dialog.** Die Knöpfe standen anders als in der Vorlage und brachen bei 390 px in zwei Zeilen um. Jetzt kommt zuerst die Aktion als schwarze Schaltfläche, dann «Abbrechen» als Textlink, wie in den Dialogen der Vorlage.

## Offen

- **F-19 Bot-Schutz bei der Registrierung:** nicht gebaut, wartet auf die Entscheidung. Bis dahin schützt nur die Begrenzung je Adresse und IP.
- **F-24 Apple und Google echt testen:** Der Code ist fertig und gegen den lokalen Anbieter getestet. Es fehlen die Zugänge.
- **F-33 Link in anderem Browser:** gebaut ist die Übergangslösung. Die Seite erklärt das und bietet einen neuen Link an.
- **F-34 Wiederherstellung:** Wiederherstellungscodes sind nicht gebaut. Mehrere Passkeys und die App lassen sich hinterlegen.
- **F-35 Aufbewahrung** alter Anmeldedaten: neu eingetragen; gebaut mit 7 Tagen, einstellbar.
- **Kriterium «Registrierung führt direkt zu Schritt 1»:** Der Ende-zu-Ende-Test dafür kommt mit dem Onboarding in Abschnitt 5. Heute führt die Registrierung zu `/konto/sicherheit`.
- **Proxy in Produktion:** Die API vertraut dort `X-Forwarded-For` ohne Begrenzung der Stationen. Die genaue Zahl der Proxys stelle ich in Abschnitt 29 bei Railway ein.
- **Lokale Begrenzung:** Die Ende-zu-Ende-Tests nutzen dasselbe Redis wie die Entwicklung. Danach kann die lokale API eine Stunde lang «Zu viele Versuche» melden. Das betrifft nur die lokale Arbeit.
- **Englische Texte:** Sie stehen im Katalog und sind nicht von dir geprüft.

## Anhang: neue Texte ohne Vorlage (F-06)

38 Texte stammen wörtlich aus den Vorlagen. Diese 111 sind neu und im Ton der Vorlagen geschrieben. Platzhalter in geschweiften Klammern füllt die Seite.

| Schlüssel | Text |
| --- | --- |
| `auth.sentSameBrowser` | Öffne ihn in diesem Browser. Er gilt {minutes} Minuten. |
| `auth.passkey` | Mit Passkey anmelden |
| `auth.signOut` | Abmelden |
| `auth.start.stageLabel` | Vorschau deiner Seite |
| `auth.start.haveAccount` | Du hast schon ein Konto? |
| `auth.signIn.titleSecond` | wieder an. |
| `auth.signIn.lede` | Mit einem Link per E-Mail oder mit deinem Passkey. |
| `auth.signIn.noAccount` | Noch kein Studio? |
| `auth.link.checkingTitle` | Einen Moment, |
| `auth.link.checkingSecond` | wir melden dich an. |
| `auth.link.invalidTitle` | Dieser Link |
| `auth.link.invalidSecond` | passt nicht. |
| `auth.link.invalidText` | Prüfe, ob du den ganzen Link geöffnet hast, oder fordere einen neuen an. |
| `auth.link.usedTitle` | Dieser Link |
| `auth.link.usedSecond` | ist verbraucht. |
| `auth.link.usedText` | Jeder Link meldet nur einmal an. Fordere einen neuen an. |
| `auth.link.expiredTitle` | Dieser Link |
| `auth.link.expiredSecond` | ist abgelaufen. |
| `auth.link.expiredText` | Ein Link gilt nur kurz. Fordere einen neuen an. |
| `auth.link.otherBrowserTitle` | Öffne den Link |
| `auth.link.otherBrowserSecond` | im selben Browser. |
| `auth.link.otherBrowserText` | Du hast ihn in einem anderen Browser oder auf einem anderen Gerät angefordert. Fordere hier einen neuen an, dann meldest du dich in diesem Browser an. |
| `auth.link.failedTitle` | Das hat |
| `auth.link.failedSecond` | nicht geklappt. |
| `auth.link.requestNew` | Neuen Link anfordern |
| `auth.link.retry` | Noch einmal versuchen |
| `auth.confirm.pageTitle` | Anmeldung bestätigen |
| `auth.confirm.title` | Bestätige, |
| `auth.confirm.titleSecond` | dass du es bist. |
| `auth.confirm.lede` | Dein Konto ist mit einem zweiten Faktor geschützt. |
| `auth.confirm.passkey` | Mit Passkey bestätigen |
| `auth.confirm.code` | Code aus der Authenticator-App |
| `auth.confirm.codeHint` | Sechs Ziffern. Die App zeigt alle 30 Sekunden einen neuen Code. |
| `auth.confirm.codeMissing` | Gib die sechs Ziffern aus der App ein. |
| `auth.confirm.confirmCode` | Code bestätigen |
| `auth.confirm.otherAccount` | Mit anderem Konto anmelden |
| `auth.errors.provider_unavailable` | Diese Anmeldung ist gerade nicht verfügbar. Melde dich mit einem Link per E-Mail an. |
| `auth.errors.rate_limited` | Zu viele Versuche in kurzer Zeit. Warte ein paar Minuten und versuche es dann noch einmal. |
| `auth.errors.oauth_expired` | Die Anmeldung hat zu lange gedauert. Versuche es noch einmal. |
| `auth.errors.oauth_other_browser` | Die Anmeldung wurde in einem anderen Browser begonnen. Starte sie hier noch einmal. |
| `auth.errors.oauth_cancelled` | Du hast die Anmeldung abgebrochen. |
| `auth.errors.oauth_failed` | Die Anmeldung hat nicht geklappt. Versuche es noch einmal oder melde dich mit einem Link per E-Mail an. |
| `auth.errors.email_missing` | Wir haben keine E-Mail-Adresse erhalten. Melde dich mit einem Link per E-Mail an. |
| `auth.errors.email_unverified` | Deine E-Mail-Adresse ist dort nicht bestätigt. Melde dich mit einem Link per E-Mail an. |
| `auth.errors.passkey_failed` | Der Passkey hat nicht geklappt. Versuche es noch einmal oder melde dich mit einem Link per E-Mail an. |
| `auth.errors.passkey_cancelled` | Die Anfrage für den Passkey wurde abgebrochen. Versuche es noch einmal. |
| `auth.errors.passkey_unsupported` | Dieser Browser kann keine Passkeys verwenden. |
| `auth.errors.code_invalid` | Dieser Code stimmt nicht. Nimm den aktuellen Code aus der App. |
| `auth.errors.network` | Wir erreichen Aera gerade nicht. Prüfe deine Verbindung und versuche es noch einmal. |
| `auth.errors.unknown` | Das hat nicht geklappt. Versuche es noch einmal. |
| `account.pageTitle` | Sicherheit |
| `account.title` | Sicherheit |
| `account.titleSecond` | deines Kontos. |
| `account.signedInAs` | Angemeldet als <b>{email}</b> |
| `account.factor.title` | Zweiter Faktor |
| `account.factor.not_set_up` | Richte einen Passkey oder eine Authenticator-App ein. Ohne zweiten Faktor kannst du später nicht veröffentlichen und keine Auszahlung einrichten. |
| `account.factor.setup_required` | Als Admin brauchst du einen zweiten Faktor. Richte jetzt einen Passkey oder eine Authenticator-App ein. |
| `account.factor.confirmed` | Dein Konto ist geschützt. Mit einem Passkey meldest du dich in einem Schritt an. Nach einem Link, Apple oder Google fragen wir nach dem zweiten Faktor. |
| `account.passkeys.title` | Passkeys |
| `account.passkeys.empty` | Noch kein Passkey. Mit einem Passkey meldest du dich mit Fingerabdruck, Gesicht oder der PIN deines Geräts an. |
| `account.passkeys.name` | Passkey {number} |
| `account.passkeys.synced` | Synchronisiert |
| `account.passkeys.added` | Hinzugefügt am {date} |
| `account.passkeys.used` | Zuletzt verwendet am {date} |
| `account.passkeys.neverUsed` | Noch nicht verwendet |
| `account.passkeys.add` | Passkey hinzufügen |
| `account.passkeys.addedToast` | Passkey hinzugefügt. |
| `account.passkeys.exists` | Dieser Passkey ist schon hinterlegt. |
| `account.passkeys.removeTitle` | Passkey entfernen? |
| `account.passkeys.removeText` | Danach meldest du dich mit diesem Passkey nicht mehr an. |
| `account.passkeys.removeConfirm` | Passkey entfernen |
| `account.passkeys.removedToast` | Passkey entfernt. |
| `account.app.title` | Authenticator-App |
| `account.app.off` | Eine Authenticator-App zeigt alle 30 Sekunden einen neuen Code. Er bestätigt deine Anmeldung, wenn du keinen Passkey zur Hand hast. |
| `account.app.on` | Eingerichtet am {date}. |
| `account.app.setUp` | Authenticator-App einrichten |
| `account.app.scan` | Scanne den QR-Code mit deiner App. |
| `account.app.key` | Oder gib diesen Schlüssel ein: |
| `account.app.qr` | QR-Code für die Authenticator-App |
| `account.app.code` | Code aus der App |
| `account.app.codeHint` | Sechs Ziffern |
| `account.app.confirm` | App bestätigen |
| `account.app.addedToast` | Authenticator-App eingerichtet. |
| `account.app.removeLabel` | Authenticator-App entfernen |
| `account.app.removeTitle` | Authenticator-App entfernen? |
| `account.app.removeText` | Danach fragen wir bei der Anmeldung nicht mehr nach ihrem Code. |
| `account.app.removeConfirm` | App entfernen |
| `account.app.removedToast` | Authenticator-App entfernt. |
| `account.lastFactor` | Als Admin brauchst du mindestens einen zweiten Faktor. Richte zuerst einen weiteren ein. |
| `account.sessions.title` | Angemeldete Geräte |
| `account.sessions.unknownDevice` | Unbekanntes Gerät |
| `account.sessions.thisDevice` | Dieses Gerät |
| `account.sessions.since` | Angemeldet am {date} mit {method} |
| `account.sessions.seen` | Zuletzt aktiv am {date} |
| `account.sessions.methods.email_link` | Link per E-Mail |
| `account.sessions.methods.passkey` | Passkey |
| `account.sessions.end` | Abmelden |
| `account.sessions.endLabel` | {device} abmelden |
| `account.sessions.endedToast` | Gerät abgemeldet. |
| `account.sessions.everywhere` | Auf allen Geräten abmelden |
| `account.sessions.everywhereTitle` | Auf allen Geräten abmelden? |
| `account.sessions.everywhereText` | Du wirst überall abgemeldet, auch hier. Danach meldest du dich neu an. |
| `account.sessions.everywhereConfirm` | Überall abmelden |
| `email.footer` | Diese E-Mail kommt von Aera, weil jemand mit deiner Adresse etwas angefordert hat. |
| `email.signInLink.subject` | Dein Link zum Anmelden |
| `email.signInLink.preview` | Er gilt {minutes} Minuten und nur einmal. |
| `email.signInLink.greeting` | Hallo |
| `email.signInLink.body` | Mit diesem Link meldest du dich bei Aera an. Er gilt {minutes} Minuten und nur einmal. |
| `email.signInLink.button` | Jetzt anmelden |
| `email.signInLink.sameBrowser` | Öffne ihn im selben Browser, in dem du ihn angefordert hast. |
| `email.signInLink.notYou` | Hast du keinen Link angefordert? Dann ignoriere diese E-Mail. Ohne den Link meldet sich niemand an. |
