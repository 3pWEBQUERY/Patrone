# Baubericht F-18: Versand über Resend

**Datum:** 12.12.2026
**Stand:** gebaut nach deiner Antwort vom 12.12.2026 («F-18 … soll auch gebaut werden»). Lokal geprüft, nur gegen einen lokalen Nachbau von Resend. Ein echter Versand ist **nicht geprüft**. CI grün (Lauf 48948407634).

Dazu gehört kein eigener Abschnitt im Bauplan. Der Versand betrifft jede E-Mail, die der Worker verschickt: Anmeldelinks, Zustimmung, Beitrags-E-Mails, Moderation, Datenexport und Auszahlung.

## Kurz

- **Zwei Wege, eine Schnittstelle:**
  - Der Worker verschickt über SMTP oder über die HTTP-Schnittstelle von Resend. Die Wahl trifft `MAIL_TRANSPORT=smtp|resend`.
  - Standard ist `smtp`. Lokal, in den Tests und in der CI bleibt deshalb alles bei Mailpit.
  - Beide Wege liegen hinter der Schnittstelle `Mailer` im Paket `email`. Ein weiterer Dienst kommt als dritte Umsetzung dazu, ohne dass sich die Aufrufer ändern.
- **Resend:**
  - Gebaut nach dem offiziellen Node-Paket von Resend (`resend` 6.44 auf npm, nur gelesen, nicht eingebunden): `POST /emails` mit Bearer-Schlüssel, Felder `from`, `to`, `subject`, `html`, `text`, `headers`; die Antwort trägt eine `id`.
  - Die Kopfzeilen `List-Unsubscribe` der Beitrags-E-Mails gehen mit.
- **Kein doppelter Versand:**
  - Jeder Auftrag schickt bei jedem Versuch denselben Idempotenzschlüssel mit. Er ist ein SHA-256-Wert aus der Auftragsnummer und der Erstellungszeit des Auftrags, 43 Zeichen, ohne lesbaren Inhalt.
  - Geht eine Antwort verloren und BullMQ versucht es erneut, verschickt Resend die E-Mail nicht ein zweites Mal.
- **Ablehnung oder neuer Versuch:**
  - **Neuer Versuch:** bei Zeitüberschreitung, Netzfehler, 408, 429 (zu viele Anfragen, Tageslimit), 5xx und `concurrent_idempotent_requests`. Der Auftrag läuft mit den bestehenden Wiederholungen von BullMQ weiter.
  - **Kein neuer Versuch:** wenn Resend die E-Mail selbst ablehnt, zum Beispiel bei `validation_error`, `invalid_from_address`, `invalid_api_key` oder `invalid_idempotent_request`. Der Worker protokolliert «e-mail refused by the service» mit Grund und Status und beendet den Auftrag.
  - Antwortet Resend ohne `id`, gilt der Versuch als fehlgeschlagen. Der nächste Versuch trägt denselben Schlüssel.
- **Keine Daten im Protokoll:** Fehlermeldungen und Protokoll enthalten weder Empfänger noch Link noch Schlüssel. Ein Test prüft das.
- **Konfiguration** (`packages/config`, `.env.example`):
  - **`MAIL_TRANSPORT=resend`** verlangt `RESEND_API_KEY`. Der Schlüssel muss mit `re_` beginnen und steht nie in einer Fehlermeldung.
  - **`RESEND_API_URL`** ist standardmässig `https://api.resend.com`. In Produktion ist nur https erlaubt.
  - **`MAIL_TRANSPORT=smtp`** verlangt wie bisher Host und Port, dazu Benutzer und Passwort, beide oder keines.
  - **Beim Start** schreibt der Worker den gewählten Weg ins Protokoll (`"mail":"resend"`).

## Tests

| Bereich | Neue Tests | Ergebnis |
| --- | --- | --- |
| `packages/email/test/resend.test.ts` gegen einen nachgebauten Resend-Server (Form der Anfrage, Kopfzeilen, sechs Ablehnungen, sechs Fälle für einen neuen Versuch, Antwort ohne `id`, Zeitüberschreitung, nicht erreichbar, nichts Persönliches in Fehlern) | 16 | email: 43 von 43 bestanden |
| `packages/config` (Standardwerte, eigene URL, fehlender oder fremder Schlüssel, https in Produktion, nur `smtp` oder `resend`) | 4, dazu 2 angepasste | config: 37 von 37 bestanden |
| `apps/worker/test/worker.test.ts`: Schlüssel fest je Auftrag; Worker gegen den Nachbau (erst 500, dann 200: zwei Anfragen mit demselben Schlüssel; 422: kein zweiter Versuch, Auftrag endet) | 3 | worker: 112 von 112 bestanden |

Typprüfung und Lint über alle 14 Pakete (`pnpm turbo run typecheck lint`): 28 von 28 Aufgaben erfolgreich.

**Abdeckung:**

| Paket | Anweisungen | Zweige | Funktionen | Zeilen |
| --- | --- | --- | --- | --- |
| email | 100 % | 97.82 % | 100 % | 100 % |
| davon `resend.ts` | 100 % | 97.29 % | 100 % | 100 % |
| worker | 98.04 % | 93.75 % | 95.77 % | 98.28 % |

`email-worker.ts`, `run.ts` und `mailer.ts` sind vollständig abgedeckt.

**CI:** Lauf 48948407634 auf 46b2631 grün: «Lint, types, tests» erfolgreich (07:43 bis 08:08 UTC, 12.12.2026).

## Nicht geprüft

- **Echter Versand über Resend.** Diese Umgebung erreicht `api.resend.com` nicht. Der Schlüssel «Resend API Key (Einrichtung)» liegt in deiner Umgebung «Aera», nicht in der Umgebung, in der gebaut wird.
- **Woher die Angaben stammen:** Die Fehlernamen stammen aus dem Node-Paket von Resend; die Statuscodes dazu und die zulässige Länge des Idempotenzschlüssels stehen dort nicht.
  - Die Einteilung in «Ablehnung» und «neuer Versuch» folgt dem Statuscode.
  - Der Schlüssel ist mit 43 Zeichen kurz gewählt.
  - Beides muss ein erster echter Versand bestätigen.

## Entscheide und Grenzen

- **Kein SDK als Abhängigkeit.** Eine einzige Anfrage braucht es nicht, und `fetch` ist in Node eingebaut.
- **Absender:** `MAIL_FROM` muss auf einer Domain liegen, die bei Resend geprüft ist. Ohne geprüfte eigene Domain verschickt Resend nur an die eigene Adresse des Kontos (F-23).
- **EU-Region:** Die Region ist eine Eigenschaft der Absenderdomain bei Resend. Für die EU wird die Domain in `eu-west-1` angelegt. Die Adresse der Schnittstelle bleibt dieselbe.
- **Vorlage geändert zwischen zwei Versuchen:** Ändert ein neuer Stand die Vorlage einer E-Mail, während ein Auftrag noch wiederholt wird, sendet der nächste Versuch mit demselben Schlüssel einen anderen Inhalt. Resend lehnt das ab (`invalid_idempotent_request`), und der Auftrag endet ohne Versand. Das Protokoll zeigt es an. Der Fall ist selten, weil die Wiederholungen nur Minuten dauern.

## Offen

- **F-18:** Bestätige bitte, dass Resend der gewünschte Dienst ist, mit EU-Region und Vertrag zur Auftragsbearbeitung.
- **F-23:** die Absenderdomain, die bei Resend geprüft werden muss.
- **Der Schlüssel in der Umgebung, in der gebaut wird.** Erst damit läuft ein echter Versand als Test.
- **Auf Railway** wird `MAIL_TRANSPORT=resend` erst nach HALT C gesetzt.
