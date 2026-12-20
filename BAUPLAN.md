# Bauplan Aera

Dieser Plan gilt für alle vier Stufen. Ausgeführt wird Stufe 1. Stufen 2 bis 4 stehen am Schluss nur als Vorausschau, damit Datenmodell und Schnittstellen sie nicht verbauen. Die Regeln dazu stehen in `CLAUDE.md`, die offenen Fragen in `docs/OFFENE-FRAGEN.md`.

**Was der Stand bedeutet:** «offen» heisst noch nicht begonnen, «in Arbeit» heisst begonnen, «erledigt» heisst gebaut, getestet und mit einem Bericht in `docs/berichte/` belegt. «blockiert (F-xx)» heisst: Es wartet auf eine Antwort oder einen Zugang aus `docs/OFFENE-FRAGEN.md`.

**Haltepunkte:** An diesen drei Stellen wird angehalten, bis Alexander zustimmt.
- **HALT A:** nach dem Fundament mit den ersten Bauteilen (nach Abschnitt 1)
- **HALT B:** vor dem ersten Abschnitt mit Stripe (vor Abschnitt 18)
- **HALT C:** bevor auf Railway etwas angelegt wird (vor Abschnitt 29)

---

## 1. Übersicht Stufe 1

| Nr. | Abschnitt | Abnahmekriterien | Stand |
| --- | --- | --- | --- |
| 0 | Projektgrundlage: Regeln, Plan, Fragen, Extraktionsskript | – | erledigt |
| 1 | Fundament und erste Bauteile aus den Vorlagen | 16 (Prüfwerkzeug) | erledigt |
| | **HALT A** | | |
| 2 | Kern-Datenmodell: Geld, Kontobuch, Zugriffsprüfung, Mandantentrennung, Audit | 15 (Prüfwerkzeug) | erledigt |
| 3 | Anmeldung und Konten | – | erledigt |
| 4 | Dateien, Uploads und signierte Links | 4 (Teil Datei) | erledigt |
| 5 | Onboarding | – | erledigt |
| 6 | Creator-Seite und «Mein Bereich» | – | erledigt |
| 7 | Angebote ohne Zahlung: Stufen, Follower, Produkte, Trinkgeld, Preise | – | erledigt |
| 8 | Beiträge und Verkaufseinstellungen | – | erledigt |
| 9 | Vorschau hinter Milchglas | **4** | erledigt |
| 10 | Sammlungen, Suche, Kommentare, Beitrags-E-Mails, Benachrichtigungen | – | erledigt; Kommentare und Serien nachgebaut in Abschnitt 30 (F-46, F-47) |
| 11 | Checkliste, Veröffentlichen, Link-Seite, Suchmaschinen | – | erledigt; Kurzlinks und Herkunft nachgebaut in Abschnitt 30 (F-48) |
| 12 | Studio: Navigation, Start, Inhalte, Angebote, Mitglieder, Einstellungen | 14 (Teil) | erledigt; Name und Herkunft der Mitglieder nachgebaut in Abschnitt 30 (F-46, F-48) |
| 13 | Startseite und Entdeckungs-Feed | – | erledigt; Favicon nachgebaut in Abschnitt 30 (F-68), Vergleich mit Patreon wartet auf Quelle und Datum (F-28) |
| 13a | Neue Startseite als Scroll-Seite (Auftrag vom 14.12.2026, F-83) | – | erledigt; F-83 beantwortet, die gebaute Seite ist die Vorgabe für `/`; auf der Vorschau und auf dem Standardzweig (F-84) |
| 14 | Admin und Moderation | **13** | erledigt; Meldegründe, Widerspruch und Rückmeldung nachgebaut in Abschnitt 30 (F-49), automatische Upload-Prüfung blockiert (F-20) |
| 15 | Fan-Bereich: Bibliothek, Datenexport, Kontolöschung | – | erledigt; Löschung mit Auszahlungskonto nachgebaut in Abschnitt 30 (F-54) |
| 16 | Video mit adaptivem Streaming | – | blockiert (F-22) |
| 17 | Eigene Domain mit TLS | **12** | blockiert (F-23) |
| | **HALT B** | | |
| 18 | Zahlungsschicht, Stripe Connect, Webhooks, Auszahlung | **10** | erledigt; Prüfung im Stripe-Testmodus nicht gelaufen (F-26), Weg nach einer Ablehnung nachgebaut in Abschnitt 30 (F-53) |
| 19 | Checkout und Einmalkäufe | 2 (Teil) | erledigt; Prüfung im Stripe-Testmodus nicht gelaufen (F-26) |
| 20 | Mitgliedschaften: Abo, TWINT, Pause, Wechsel, Kündigung | **2, 3, 6** | erledigt; Prüfung im Stripe-Testmodus nicht gelaufen (F-26) |
| 20a | Seite auslaufen lassen: offline nehmen mit laufenden Mitgliedschaften (F-13) | – | fertig |
| 21 | Zahlungsrettung | **5** | erledigt; Prüfung im Stripe-Testmodus nicht gelaufen (F-26) |
| 22 | Erstattungen und Rückbuchungen | **9** | erledigt; Prüfung im Stripe-Testmodus nicht gelaufen (F-26) |
| 23 | Einnahmen, Auswertungen, Export | **8, 14** | erledigt; Prüfung im Stripe-Testmodus nicht gelaufen (F-26) |
| 24 | Postfach und bezahlte Nachrichten | **7** | erledigt; Prüfung im Stripe-Testmodus nicht gelaufen (F-26) |
| 25 | Stream-Alerts | – | erledigt; Prüfung im Stripe-Testmodus nicht gelaufen (F-26), Namen im Alert warten auf F-46 |
| 26 | Patreon-Import und «Creator wirbt Creator» | **11** | blockiert (F-25) |
| 27 | Admin: Zahlungen, Auszahlungssperren, Kennzahlen | – | erledigt; Prüfung im Stripe-Testmodus nicht gelaufen (F-26), Frühwarnungen nicht im Browser geprüft |
| 28 | Abnahme Stufe 1: Zeitmessung, Mandanten- und Barrierefreiheitsprüfung, Qualität | **1, 15, 16** | fertig; Stufe 1 nicht abgenommen (Schlussbericht 28: F-23, F-25, F-26) |
| | **HALT C** | | |
| 29 | Bereitstellung auf Railway (Freigabe vom 13.12.2026) | – | in Arbeit; Staging steht, Rest wartet auf F-78, F-79 und die Sandbox «Aera CI» (F-82) |
| 30 | Entscheide aus den offenen Fragen umsetzen | – | erledigt |
| 31 | Studio nach den Bildern vom 16.12.2026, mit Funktionen aus Stufe 2 und 3 (F-87) | – | in Arbeit |

Die Reihenfolge folgt den Abhängigkeiten. Alles, was ohne Stripe geht, liegt vor HALT B. So bleibt Zeit, den Stripe-Testzugang einzurichten, ohne dass die Arbeit stockt. Blockierte Abschnitte (16, 17, 26) werden übersprungen und nachgeholt, sobald die Antwort da ist.

---

## 2. Technische Wahl

### Aufbau des Monorepos

pnpm-Workspaces mit Turborepo und TypeScript im strikten Modus. Die Ordner bilden die vier Dienste aus PRD Abschnitt 10 ab, dazu gemeinsame Pakete.

```
apps/
  web/        Next.js (App Router, SSR): Startseite, Onboarding, Creator-Seiten
              (Subdomain und eigene Domain über Host-Erkennung), Mein Bereich,
              Studio, Fan-Bereich, Admin. Holt Daten nur über die API.
  api/        Fastify: REST unter /v1, OpenAPI 3.1, WebSocket, /webhooks/*,
              die eine Zugriffsprüfung.
  worker/     BullMQ auf Redis: E-Mails, Bildvarianten, Virenprüfung,
              Webhook-Verarbeitung, Importe, Exporte, PDF-Belege.
  cron/       Zeitgesteuerte Aufgaben: Fristen, Papierkorb, Stripe-Abgleich.
packages/
  config/     Umgebungsvariablen mit Zod geprüft; Domain, Gebühren, Währungen,
              Fristen, Grenzwerte als Konfiguration.
  db/         Prisma-Schema und Migrationen. Nach aussen nur ein nach
              creator_id gefilterter Zugriff und ein ausdrücklich markierter,
              protokollierter Zugriff für Plattformaufgaben.
  domain/     Reine Logik ohne Ein-/Ausgabe: Geld, Kontobuch-Buchungssätze,
              Zugriffsentscheid, Preise, Gebühren, Fristen.
  payments/   Schnittstelle zum Zahlungsanbieter und der Stripe-Adapter
              (austauschbar nach PRD Abschnitt 9).
  ui/         Design-Tokens aus den Vorlagen, selbst gehostete Schriften,
              Bauteile (React).
  i18n/       Texte de-CH (aus den Vorlagen) und en, ICU-Format.
  email/      E-Mail-Vorlagen und der Versand über eine Dienst-Schnittstelle.
  testing/    Testdaten-Fabriken und Helfer für Playwright, sobald API und Web
              dieselben brauchen. Testdatenbanken liefert `@aera/db/testing`;
              die Mandanten-Testmatrix liegt bei den API-Tests.
docker-compose.yml   Postgres 16, Redis 7, SeaweedFS (S3), Mailpit, ClamAV
                     (seit Abschnitt 4, mitgelieferte Definitionen, F-30)
.env.example         Alle Variablen mit Beschreibung, ohne Werte
```

**Weitere Festlegungen:**
- **Stil:** Das CSS der Vorlagen wird als CSS-Module mit den Tokens als CSS-Variablen übernommen, nicht in ein fremdes Utility-System übersetzt. So bleiben Ecken, Abstände und Bewegungen genau wie in der Vorlage.
- **Schriften:** Instrument Sans Variable (mit Breitenachse) und Instrument Serif liegen als Dateien im Paket `ui`, ohne CDN.
- **Anmeldung:** Passkeys über WebAuthn, Apple und Google über OpenID Connect, E-Mail-Link mit einmaligem, kurzlebigem Token. Sitzungen liegen serverseitig, das Cookie ist HttpOnly, Secure und SameSite. Dazu ein CSRF-Token.
- **Bilder:** Mit sharp, im Worker. Dabei werden Standortdaten entfernt, Varianten erzeugt und die stark weichgezeichnete Kleinfassung für das Milchglas gebaut (M-3).
- **Echtzeit:** WebSocket über die API mit Redis Pub/Sub. Genutzt für das Auflösen des Milchglases nach dem Kauf (M-10), für Alerts und das Postfach.
- **Datenbankschutz:**
  - Trigger lehnen UPDATE und DELETE auf `ledger_entries` und `audit_log` ab.
  - Ein verzögert geprüfter Constraint-Trigger verlangt, dass die Einträge jeder Buchung zusammen null ergeben, je Währung.
  - Beträge sind `BIGINT` plus Währungscode.

### Testwerkzeuge

| Zweck | Werkzeug |
| --- | --- |
| Einheiten- und Integrationstests | Vitest; Abdeckung mit v8. Grenze 90 % für `domain`, `payments` und die Zahlungs- und Zugriffsmodule der API, im CI erzwungen |
| Eigenschaftstests (Geld, Kontobuch, Zugriff) | fast-check |
| Datenbank, Redis, Speicher | echte Dienste aus Docker Compose; jede Testdatei bekommt eine eigene Datenbank aus einer Vorlage |
| Mandantentrennung (Kriterium 15) | Eine Testmatrix ruft jede registrierte API-Route mit fremdem Creator-Kontext auf. Hat eine neue Route keinen Eintrag, schlägt der Build fehl |
| Ende-zu-Ende und Bildschirmfotos | Playwright mit Chromium, Firefox und WebKit; Fotos bei 390 px und 1440 px, im Bericht neben die Vorlage gestellt |
| Barrierefreiheit (Kriterium 16) | @axe-core/playwright auf jeder Seite; kritische und ernste Befunde lassen den Test fehlschlagen |
| Passkeys | virtueller WebAuthn-Authenticator von Chromium |
| Stripe (ab Abschnitt 18) | Stripe-Testmodus, Stripe CLI für Webhooks, Test Clocks für Abo-Zeitabläufe |
| Antwortzeit API | k6 mit 10'000 Mitgliedern je Creator als Testdaten |
| Ladezeit (LCP) | Lighthouse CI mit Handy-Profil |
| CI | GitHub Actions: Lint, Typprüfung, Tests, Abdeckung, Playwright ohne Stripe. Die Stripe-Tests laufen dort nur, wenn Testschlüssel hinterlegt sind |

Safari und Edge werden über WebKit und Chromium abgedeckt. Eine Prüfung in echtem Safari und Edge steht in Abschnitt 28.

---

## 3. Abschnitte Stufe 1

### 0. Projektgrundlage
- **Ziel:** Regeln, Plan und offene Fragen festhalten. Die Vorlagen lesbar machen.
- **Umfang:**
  - `CLAUDE.md`, `BAUPLAN.md`, `docs/OFFENE-FRAGEN.md`
  - `tools/extract-template-assets.mjs` zieht fünf Bilder und eine Audiodatei aus der Startseite und ein Bild aus «Mein Bereich»
  - `.gitignore`
- **Stand:** erledigt

### 1. Fundament und erste Bauteile
- **Ziel:** Ein lauffähiges Monorepo, in dem die Bauteile der Vorlagen echt existieren und geprüft sind.
- **PRD:** Abschnitt 10 (Dienste), 11 (Grundsätze), 12 (Qualität: Browser, Barrierefreiheit); Gestaltungsregeln in Abschnitt 8.
- **Vorlagen:** Tokens und Bauteile aller drei Vorlagen.
- **Umfang:**
  - **Monorepo:** pnpm und Turborepo, TypeScript, ESLint, Prettier.
  - **Lokale Umgebung:** `docker-compose.yml` mit Postgres, Redis, einem S3-Speicher (SeaweedFS, weil MinIO auf Docker Hub fehlt) und Mailpit, dazu `.env.example`. ClamAV kommt mit Abschnitt 4, sobald die Netzwerkfreigabe da ist (F-30).
  - **Konfiguration:** Paket `config` mit geprüften Variablen. Domain, Gebührensätze, Währungen und Fristen kommen aus der Konfiguration.
  - **API-Grundgerüst:** Fastify mit `/v1/health` (prüft Postgres und Redis), einheitlichem Fehlerformat, strukturierten Logs, Anfrage-ID, Anfragebegrenzung und OpenAPI-Ausgabe.
  - **Web-Grundgerüst:** Next.js mit Sprachumschaltung de-CH und en und selbst gehosteten Schriften. Die englischen Texte prüft Alexander nach F-27.
  - **Paket `ui`:**
    - Tokens (Farben, Ecken, Schatten, Bewegungen, Fokusrahmen).
    - Wortmarke mit den vier Balken.
    - Schaltflächen in allen Varianten.
    - Formularfelder mit Fehlertext.
    - Schalter, Chips, Segmentsteuerung, Farbfelder.
    - Karte mit asymmetrischer Ecke.
    - Dialog, Toast mit Rückgängig, Leerzustand, Badge, Fortschrittssegmente, Ladezustand.
  - **Bauteil-Übersicht:** eine Seite nur in der Entwicklung, die alle Bauteile in allen Zuständen zeigt.
  - **CI:** GitHub Actions.
- **Tests:**
  - Einheitentests der Bauteile (Tastatur, ARIA-Rollen, Zustände).
  - Playwright-Fotos der Bauteil-Übersicht bei 390 und 1440 px neben den entsprechenden Ausschnitten der Vorlagen.
  - axe auf der Bauteil-Übersicht.
  - Health-Test der API gegen Compose.
- **Kriterien:** legt das Prüfwerkzeug für 16 an.
- **Stand:** erledigt am 10.12.2026, Bericht `docs/berichte/01-fundament.md`. Neu dazugekommen: Paket `i18n` mit den Textkatalogen. Offen daraus: F-30 (ClamAV), F-31 (Sprachwahl), F-32 (Texte ohne Vorlage). Firefox und WebKit laufen erst im CI.

> **HALT A:** Alexander sieht sich Fundament und Bauteile an (Bericht mit Fotos neben der Vorlage).

### 2. Kern-Datenmodell: Geld, Kontobuch, Zugriffsprüfung, Mandantentrennung, Audit
- **Ziel:** Die vier Regeln aus `CLAUDE.md` werden technisch erzwungen, bevor es Funktionen gibt, die sie brauchen.
- **PRD:** Abschnitt 11 (Grundsätze, Zugriffsrecht), Abschnitt 12 (Sicherheit); A-10.
- **Umfang:**
  - **Prisma-Schema** für users, creators, creator_members (mit Rolle, vorerst nur Inhaber), entitlements, ledger_entries, audit_log und feature_flags; dazu die Migrationen.
  - **Geld** in `domain`: Typ `Money` (Ganzzahl plus Währung) mit Rechnen, Runden und Aufteilen ohne Rundungsverlust (Restcent-Verteilung) sowie Formatierung für de-CH und en.
  - **Kontobuch:**
    - Buchungssätze werden in `domain` gebildet und in einer einzigen Transaktion geschrieben.
    - Datenbank-Trigger verbieten Änderung und Löschung.
    - Die Summe null wird je Buchung und Währung geprüft.
    - Gegenbuchungen erhalten einen Verweis auf die ursprüngliche Buchung.
  - **Zugriffsprüfung:** genau eine Funktion `canAccess(user, resource)` in der API. Sie liest `entitlements` und die Zugangsregeln der Ressource und ist der einzige Weg zu geschützten Inhalten. Das gilt auch für Medien-Links und WebSocket.
  - **Mandantentrennung:**
    - Der Datenzugriff verlangt einen Creator-Kontext.
    - Unfiltrierte Abfragen sind nur über einen ausdrücklich benannten Weg möglich, der ins Audit-Protokoll schreibt.
    - Die Mandanten-Testmatrix ist angelegt.
  - **Audit-Protokoll:** nur ergänzend, mit Akteur, Aktion, Ziel, Grund und Zeit.
  - **Weiches Löschen:** `deleted_at`, Endgültiges Entfernen nach 30 Tagen (Aufgabe im Cron).
- **Tests:**
  - Eigenschaftstests für Geld: Aufteilen ergibt immer die Summe, keine Kommazahlen.
  - Kontobuch: unausgeglichene Buchung wird abgelehnt; UPDATE und DELETE scheitern in der Datenbank.
  - Entscheidungstabelle für `canAccess`: abgelaufen, widerrufen, künftig, falscher Creator.
  - Mandantenmatrix, vorerst für die Routen dieses Abschnitts.
  - Abdeckung über 90 % für Geld, Kontobuch und Zugriff.
- **Kriterien:** legt das Prüfwerkzeug für 15 an. Die Summe null aus 8 ist ab hier erzwungen.
- **Stand:** erledigt am 11.12.2026, Bericht `docs/berichte/02-kern-datenmodell.md`. Neu dazugekommen: Dienst `apps/cron` mit dem Job `trash`, Architekturtest für die Regeln 1, 2 und 4. Der Kontenplan ist eine Startfassung; die Buchungsregeln folgen in Abschnitt 18 nach dem Gebührenmodell.

### 3. Anmeldung und Konten
- **Ziel:** Ein Konto für alle Creator. Passwortlos, sicher, mit zweitem Faktor für Creator und Admins.
- **PRD:** F-1, ON-1; Abschnitt 12 (Sicherheit).
- **Vorlagen:** Onboarding, Schritt «Start» (E-Mail-Link, Apple, Google).
- **Umfang:**
  - Anmeldung per E-Mail-Link (einmalig, kurzlebig, an das Gerät gebunden), per Passkey, Apple und Google.
  - Sitzungen und Abmelden, auch auf allen Geräten.
  - CSRF-Schutz.
  - Anfragebegrenzung je Konto und IP.
  - Bot-Schutz bei der Registrierung (F-19).
  - Zweiter Faktor nach F-07: Eine Anmeldung mit Passkey reicht. Wer per E-Mail-Link, Apple oder Google anmeldet, richtet vor dem Veröffentlichen oder dem Einrichten der Auszahlung einen Passkey oder eine Authenticator-App ein. Admins brauchen ihn ab der ersten Anmeldung.
  - Worker mit dem Versand der Anmelde-E-Mail; lokal über Mailpit.
  - Mandantenmatrix (`apps/api/test/tenancy/`): Der Runner meldet sich als Creator B und als Fan ohne Zugriffsrecht an und prüft damit jede Route gegen die Daten von Creator A.
- **Tests:**
  - Ablauf, Wiederverwendung und Fälschung des Links.
  - Passkey mit dem virtuellen Authenticator.
  - OAuth gegen einen lokalen OIDC-Testanbieter.
  - CSRF, Cookie-Flags und Anfragebegrenzung.
  - Ende-zu-Ende: Registrierung führt direkt zu Schritt 1 des Onboardings.
- **Hängt ab von:** F-19. Für den echten Test mit Apple und Google zusätzlich F-24; der Code wird trotzdem fertig gebaut.
- **Stand:** erledigt am 11.12.2026, Bericht `docs/berichte/03-anmeldung.md`. Neu dazugekommen: Paket `email`, Dienst `apps/worker`, Cron-Job `sign-in-records`, Seite `/konto/sicherheit`. Offen daraus: F-19 (Bot-Schutz, nicht gebaut), F-24 (echter Test mit Apple und Google), F-33 (Link in anderem Browser, Übergangslösung gebaut), F-34 (Wiederherstellung), F-35 (Aufbewahrung, 7 Tage einstellbar). Der Ende-zu-Ende-Test «Registrierung führt direkt zu Schritt 1» kommt mit Abschnitt 5; bis dahin führt die Registrierung zu `/konto/sicherheit`. Firefox und WebKit laufen erst im CI.

### 4. Dateien, Uploads und signierte Links
- **Ziel:** Jede Datei liegt privat, kommt geprüft herein und geht nur über die Zugriffsprüfung hinaus.
- **PRD:** Abschnitt 10 (Bucket), Abschnitt 12 (Uploads, signierte Links, Papierkorb); M-3 (Vorarbeit).
- **Umfang:**
  - Upload vom Browser direkt in den Bucket über einen signierten Link.
  - Prüfung von Typ (Magic Bytes) und Grösse.
  - Virenprüfung mit ClamAV im Worker (lokal mit den mitgelieferten Definitionen; laufende Aktualisierung in der Produktion mit Abschnitt 29, F-30).
  - Standortdaten aus Bildern entfernen; Bildvarianten und die weichgezeichnete Kleinfassung erzeugen.
  - Öffentliche Bilder (Profil, Titelbild, Vorschau) liefert die API mit Cache-Headern aus. Geschützte Dateien gibt es nur über signierte Links, höchstens 5 Minuten gültig und nach `canAccess`.
  - Papierkorb-Pfad für 30 Tage, Aufräumen im Cron.
  - Erste Tabelle mit `deleted_at`: Eintrag in `SOFT_DELETE_TABLES` und ein Lesefilter, damit gelöschte Zeilen nur im Papierkorb erscheinen.
- **Tests:**
  - Abgelaufener, veränderter oder fehlender Link bringt keine Datei.
  - Direkter Bucket-Zugriff ohne Signatur wird abgewiesen.
  - Eine EICAR-Testdatei wird abgelehnt.
  - Standortdaten sind nach dem Upload entfernt.
- **Kriterien:** 4, Teil «Datei ohne gültigen signierten Link nicht abrufbar».
- **Stand:** erledigt am 11.12.2026, Bericht `docs/berichte/04-dateien.md`. Neu dazugekommen: Pakete `storage` und `media`, Tabelle `media`, Dateiprüfung im Worker, Cron-Job `uploads`, ClamAV in Compose. Offen daraus: F-30 (Aktualisierung der Definitionen in der Produktion, Abschnitt 29), F-36 (Dateitypen und Grösse, Vorschlag gebaut). Geschützte Dateien sieht bis Abschnitt 7 und 8 nur das Team; das Milchglas für Personen ohne Zugriff kommt mit Abschnitt 9. Keine Ansicht in diesem Abschnitt.

### 5. Onboarding
- **Ziel:** In rund fünf Minuten vom Konto zum Entwurf der eigenen Seite, genau wie in der Vorlage.
- **PRD:** ST-1, ON-1 bis ON-9, ON-11, S-1; Abschnitt 2 (Creator unter 18).
- **Vorlagen:** Onboarding, alle Schritte:
  - Start, Name und Adresse, Zustimmung (unter 18), Creator-Typ, Bereiche und Funktionen, Aussehen, Erstes Angebot, Fertig.
  - Dazu die Bühnenvorschau rechts, die Speicheranzeige und die Fortschrittsanzeige.
- **Umfang:**
  - **Name und Adresse:**
    - Echte Verfügbarkeitsprüfung der Adresse über die API statt `lookupAddress()`.
    - Regeln: 3 bis 30 Zeichen a–z, 0–9 und Bindestrich, kein Bindestrich am Ende, reservierte Wörter.
    - Vorschläge bei belegter Adresse.
  - **Geburtsdatum:** im Schritt 1, Mindestalter 16, serverseitig geprüft.
  - **Patreon:** «Von Patreon umziehen» wird vorgemerkt (ON-2) und landet auf der Checkliste.
  - **Unter 18:**
    - Schritt «Zustimmung» mit Name und E-Mail der erziehungsberechtigten Person; die eigene E-Mail ist nicht zulässig.
    - Die Person erhält eine echte E-Mail mit einem Bestätigungslink und eine eigene Bestätigungsseite. Dort gibt sie Name und eigenes Geburtsdatum ein (volljährig), erklärt ihre Vertretungsberechtigung und stimmt zu (Entscheid F-09).
    - Gespeichert werden Zeitpunkt, E-Mail und Version des Zustimmungstexts. Ein Widerruf über denselben Link nimmt die Seite offline.
    - Der Stand ist auf der Checkliste sichtbar. Die Identifizierung folgt über Stripe bei der Einrichtung der Auszahlung (Abschnitt 18).
  - **Creator-Typen und Bereiche:** acht Creator-Typen als Mehrfachauswahl; die Bereiche werden danach vorbelegt (Tabelle in PRD Abschnitt 8 und Vorlage). Das Postfach gibt es erst ab 18. Kurse und Forum sind sichtbar, aber deaktiviert mit «Kommt später» (F-03).
  - **Aussehen:** Profilbild und Titelbild über Abschnitt 4; sechs Farben und eine eigene Farbe.
  - **Erstes Angebot:** Stufe mit Preisvorschlag CHF 5 (1 bis 999, auf 0.05 gerundet) oder Trinkgeld-Set; überspringbar.
  - **Speichern:** Jeder Schritt speichert sofort auf dem Server (ON-7). Zurück verliert nichts, Fortsetzen geht auf jedem Gerät.
  - **Seite:** Sie ist danach unter der Subdomain als Entwurf angelegt und nur für den Inhaber sichtbar (S-1).
  - **Messung:** Abbruch je Schritt und Zeit bis zum Entwurf (ON-11). Gemessen wird nur auf dem eigenen Server, pseudonym und nur mit Einwilligung; die kurze Einwilligungsfrage steht im ersten Schritt (F-08). Die Einwilligung ist ein allgemeines Bauteil und gilt auch für die persönliche Empfehlung im Entdeckungs-Feed (Abschnitt 13).
- **Tests:**
  - Prüfregeln der Adresse und des Geburtsdatums (Grenzfälle 16 und 18 Jahre, 29. Februar).
  - Ablauf der Zustimmung und Vorbelegung je Typ.
  - Fortsetzen auf einem zweiten Browser.
  - Ende-zu-Ende über alle Schritte; axe.
  - Fotos bei 390 und 1440 px gegen die Vorlage.
- **Hängt ab von:** 3, 4.
- **Stand:** erledigt am 11.12.2026, Bericht `docs/berichte/05-onboarding.md`.
  - **Neu dazugekommen:** die Tabellen `pages`, `themes`, `tiers`, `prices`, `tip_settings`, `creator_onboarding`, `guardian_consents` und `onboarding_events` (Abschnitte 6 und 7 bauen darauf auf, statt sie neu anzulegen); die Zustimmungsseite `/zustimmung`; die E-Mail an die erziehungsberechtigte Person; der Cron-Job `onboarding-report`.
  - **Weg ins Onboarding:** Nach jeder Anmeldung führt `/anmelden/weiter` zum Schritt, an dem die Person steht.
  - **Offen daraus:** F-37 (Rechtstexte, Geburtsdatum sperren, Aufbewahrung der Messung, «Neu beginnen»), F-32 (Speicheranzeige). «Zu meiner Seite» kommt mit Abschnitt 6.

### 6. Creator-Seite und «Mein Bereich»
- **Ziel:** Der Creator bearbeitet seine Seite direkt so, wie Fans sie sehen werden.
- **PRD:** S-1, S-3, S-4, MB-1 bis MB-4, MB-6, MB-7, V-5 (Ansicht «als Fan»).
- **Vorlagen:** «Mein Bereich»:
  - Kopfleiste mit Seite, Studio und «Als Fan ansehen»; Status «Entwurf».
  - Menü «Erstellen».
  - Sheet mit Titelbild, Profilbild, Farbe, Name, Kurzbeschreibung und Schaltflächen.
  - Reiter, Abschnitte (verschieben, ausblenden, hinzufügen), Leerzustände, Fan-Ansicht.
- **Umfang:**
  - Tabelle page_sections; pages und themes bestehen seit Abschnitt 5.
  - Inline-Bearbeitung mit Speicheranzeige.
  - Abschnitte des Baukastens aus der Vorlage; Abweichungen zur PRD-Liste regelt F-05. Kurse und Forum erscheinen als «Kommt später» (F-03).
  - Design: Farbe aus der Vorlage; Schrift, Logo sowie heller und dunkler Modus nach F-06.
  - Öffentliche Seite mit SSR über die Host-Erkennung.
  - Im Menü «Erstellen» sind Stream und Forenthema als «Kommt später» deaktiviert.
  - **Aus dem Onboarding:** «Zu meiner Seite» auf «Fertig» (Vorlage), und `/anmelden/weiter` führt nach einem fertigen Onboarding nach «Mein Bereich» statt zu «Fertig». Die Tabellen `pages` und `themes` gibt es seit Abschnitt 5; `page_sections` kommt dazu.
- **Tests:**
  - Bearbeiten, Verschieben und Ausblenden bleiben nach dem Neuladen erhalten.
  - Fremde Creator können nichts ändern (Mandantenmatrix).
  - Entwürfe sind für andere unsichtbar.
  - Ende-zu-Ende; axe; Fotos gegen die Vorlage.
- **Hängt ab von:** 5; F-05, F-06.
- **Stand:** erledigt am 11.12.2026, Bericht `docs/berichte/06-mein-bereich.md`.
  - **Neu dazugekommen:** die Tabelle `page_sections` (nur die Reihenfolge; ob ein Abschnitt auf der Seite steht, sagen die Bereiche), `pages.tagline` und `pages.about`, die Routen unter `/v1/creators/:creatorId/page` und `GET /v1/pages/:adresse`, die Host-Erkennung im Proxy des Webs und die Route `/seite/[adresse]`.
  - **Offen daraus:** F-38 (Schrift, Logo, dunkler Modus; gebaut ist die Farbe), F-05 (FAQ und Termine), F-32 (Speicheranzeige). Die Auswahl «Ansehen als» (V-5) kommt mit Abschnitt 9, die Checkliste rechts (MB-6) mit Abschnitt 11.

### 7. Angebote ohne Zahlung
- **Ziel:** Stufen, Follower, Produkte und Trinkgeld lassen sich anlegen, pflegen und anzeigen. Kaufen kommt mit Abschnitt 19 dazu.
- **PRD:** E-1, E-2, E-4 (Einstellung), E-5 (Einstellung), E-6, E-7, V-7.
- **Vorlagen:**
  - «Mein Bereich»: Formulare für Stufe (Name, Preis je Monat, bis 8 Vorteile) und Produkt; Abschnitte Mitgliedschaft, Shop und Trinkgeld.
  - Studio: Bereich «Angebote».
- **Umfang:**
  - Tabelle products. Tiers, prices und tip_settings bestehen seit Abschnitt 5; Preise sind dort schon versioniert (Trigger AE009), damit ein neuer Preis ab sofort gilt und bisherige Käufer ihren Zugang behalten (V-7).
  - Das Onboarding löscht seine Stufe, wenn die Wahl im Schritt «Erstes Angebot» wechselt. Sobald sich eine Stufe verkaufen lässt (Abschnitt 19), darf das nur noch ohne Verkäufe geschehen. Eine Stufe mit Verkäufen löscht das Onboarding nicht.
  - Stufen monatlich und jährlich, mit Platzlimit und Vorteilsliste.
  - Kostenlose Follower-Stufe.
  - Produkte als Datei, Dateipaket oder Lizenzschlüssel.
  - Freie Preiswahl mit Mindest- und Vorschlagspreis.
  - Trinkgeld-Sets.
  - Preise je Währung nach F-10:
    - Die Hauptwährung wählt der Creator; Startwert CHF für die Schweiz, sonst EUR.
    - Der Umrechnungsvorschlag kommt täglich aus den Referenzkursen der Europäischen Zentralbank (Abruf im Cron, gespeichert mit Datum).
    - Gerundet wird auf 0.05 CHF und 0.01 EUR und USD; der Creator kann jeden Wert überschreiben.
    - Die Grenzen 1 bis 999 gelten in allen Währungen.
    - Fans sehen die Währung ihres Landes und können sie umstellen.
  - Die Felder, die über die Vorlage hinausgehen, regelt F-06.
  - Resolver für `canAccess` für Stufen und Produkte.
  - **Aus Abschnitt 6:** In «Mein Bereich» werden «Stufe bearbeiten», «Stufe hinzufügen», «Produkt anlegen» und die Einträge Stufe und Produkt im Menü «Erstellen» bedienbar; bis dahin sind sie deaktiviert. Der Shop zeigt Fans Produkte, sobald es welche gibt (`isVisibleForFans`).
- **Tests:**
  - Preisregeln: Grenzen, Rundung, Währungen.
  - Versionierung der Preise.
  - Mandantenmatrix; Ende-zu-Ende; Fotos.
- **Hängt ab von:** 6.
- **Stand:** erledigt am 11.12.2026, Bericht `docs/berichte/07-angebote.md`.
  - **Neu dazugekommen:** die Tabellen `products`, `product_files`, `license_keys` und `exchange_rates`; `creators.currency`; an `tiers` Art, Vorteile und Höchstzahl; die Routen für Hauptwährung, Stufen und Produkte unter `/v1/creators/:creatorId/`; der Cron-Job `exchange-rates`; die Resolver `tier` und `product` in `canAccess`.
  - **Anders als geplant:** Der Bereich «Angebote» im Studio kommt mit Abschnitt 12, zusammen mit dem Studio. Die Hauptwährung startet bei CHF, und Fans sehen die Hauptwährung mit der Auswahl «Preise in», bis F-39 beantwortet ist. Trinkgeld folgt der Hauptwährung (F-40).
  - **Offen daraus:** F-39, F-40, F-41 (Follower beitreten), F-36 (Dateitypen).

### 8. Beiträge und Verkaufseinstellungen
- **Ziel:** Beiträge aller Typen mit Zugang und Preis je Beitrag.
- **PRD:** I-1, I-2, I-4, V-1 bis V-4, V-6, E-3 (Einstellung).
- **Vorlagen:** Formular «Beitrag» in «Mein Bereich» (Titel, Text, Paywall-Marke «[Ab hier gesperrt]», Zugang öffentlich, Mitglieder oder bezahlt, einzeln kaufbar, Preis) und Studio «Inhalte».
- **Umfang:**
  - Tabellen posts, post_access_rules, media_assets und polls.
  - Beitragstypen: Text, Bild und Galerie, Video (Datei; Streaming in Abschnitt 16), Audio, Datei, Umfrage, Link.
  - Paywall-Marken, auch mehrere.
  - Sperre je Medium.
  - Zugang: öffentlich, Follower, eine oder mehrere Stufen, Einzelkauf, auch kombiniert.
  - Festpreis oder freie Preiswahl, je Währung.
  - Entwürfe, Zeitplanung (Veröffentlichen im Cron), früherer Zugang für höhere Stufen.
  - Standardwerte je Seite, Preisvorlagen, Massenänderung.
  - Regel aus dem Prototyp: Wird die letzte Stufe gelöscht, werden Beiträge für Mitglieder wieder zum Entwurf.
  - Der vollständige Editor geht über die Vorlage hinaus (F-06).
  - Resolver für `canAccess` für Beiträge; ihre Zugangsregeln kommen aus post_access_rules.
  - **Aus Abschnitt 6:** «Beitrag schreiben» im Leerzustand und der Eintrag Beitrag im Menü «Erstellen» werden bedienbar.
- **Tests:**
  - Zugangsregeln über `canAccess` als Entscheidungstabelle.
  - Zeitplanung mit gefälschter Uhr.
  - Regel «letzte Stufe gelöscht».
  - Mandantenmatrix; Ende-zu-Ende; axe; Fotos.
- **Hängt ab von:** 4, 7; F-06.
- **Stand:** erledigt am 11.12.2026, Bericht `docs/berichte/08-beitraege.md`.
  - **Neu dazugekommen:** die Tabellen `posts`, `post_access_rules` mit `post_access_rule_tiers` (nur ergänzt, Trigger AE016), `post_media`, `poll_options`, `poll_votes`, `post_defaults` mit `post_default_tiers` und `price_templates` mit `price_template_amounts`; `prices.post_id`; die Zwecke Audio und Video in `media`; die Routen unter `/v1/creators/:creatorId/posts`, `post-defaults` und `price-templates` sowie `/v1/pages/:address/posts`; `canAccessMany` und `previewMany`; der Cron-Job `publish-scheduled`; «Mehrere ändern» in «Mein Bereich» (V-6).
  - **Anders als geplant:** Eine Paywall-Marke je Beitrag statt mehrerer, bis F-42 beantwortet ist. Statt `media_assets` und `polls` nutzen Beiträge `media` aus Abschnitt 4 über `post_media`, und Umfragen sind `poll_options` mit `poll_votes`. «Ansehen als» (Nicht-Mitglied und je Stufe) ist schon hier gebaut, weil es ohne gesperrte Beiträge nichts zu zeigen gab.
  - **Offen daraus:** F-42 (mehrere Marken), F-43 (Bildbeschreibung), F-36 (Dateitypen). Studio «Inhalte» mit Abschnitt 12.

### 9. Vorschau hinter Milchglas
- **Ziel:** Gesperrtes macht neugierig, ohne dass der Server es ausliefert.
- **PRD:** I-3, M-1 bis M-9, M-11, M-12, V-5.
- **Vorlagen:**
  - «Mein Bereich», Fan-Ansicht und Ansicht «als Nicht-Mitglied».
  - Startseite, Abschnitt «Mitgliedschafts-Pass» mit Milchglas.
- **Umfang:**
  - **Text:** frei bis zur Marke, danach Platzhalterzeilen in ursprünglicher Länge, ohne den Text. Der Server liefert nur die Länge.
  - **Bilder:** nur die weichgezeichnete Kleinfassung.
  - **Video und Audio:** Standbild und Dauer, wahlweise ein freier Ausschnitt.
  - **Galerien:** frei sichtbare Anzahl und ein Zähler.
  - **Dateien:** Angaben wahlweise sichtbar oder verborgen.
  - **Einstellungen:** Stärke, Anrisslänge und sichtbare Angaben je Seite und je Beitrag (M-7, F-06); Sichtbarkeit hinter Milchglas, nur Titel oder verborgen.
  - **Fläche über dem Milchglas:** Schloss, Text, Preis und die günstigste Zugangsart.
  - **Suchmaschinen:** sehen nur den Anriss, ausgezeichnet als kostenpflichtig (M-11).
  - **Screenreader:** erhalten «gesperrter Inhalt» mit Preis und Aktion.
  - **Editor:** Ansicht «als Nicht-Mitglied», «als Follower» und «als Stufe X».
  - **Aus Abschnitt 8:** «Ansehen als» mit Nicht-Mitglied und je Stufe, das Milchglas mit Platzhalterzeilen und der Weg hinein sind gebaut; der Server liefert für Nicht-Berechtigte nur den freien Teil, die Länge des Rests, die offenen Dateien und die Zahl der gesperrten. Hier kommen dazu: Vorschaubilder gesperrter Bilder, Standbild und Dauer, die Einstellungen des Milchglases und der Test der Rohantwort über alle Arten.
- **Tests:**
  - Die API-Antwort für Nicht-Berechtigte enthält keinen gesperrten Text und keine Original-URL. Das wird für alle Typen über die Rohantwort geprüft.
  - Ein Beitrag mit Einzelpreis bleibt ohne Kauf gesperrt.
  - Screenreader-Text; axe; Fotos.
- **Kriterien:** **4** vollständig. Teil Datei aus Abschnitt 4, Teil Beitrag hier.
- **Hängt ab von:** 8.
- **Stand:** erledigt am 11.12.2026, Bericht `docs/berichte/09-milchglas.md`.
  - **Neu dazugekommen:** Milchglas-Einstellungen je Seite und je Beitrag (Stärke, sichtbare Angaben, eigener Text) mit dem Dialog «Milchglas» unter «Beiträge»; die Sichtbarkeit «hinter Milchglas», «nur Titel» und «nichts»; `media.duration_ms`, vom Worker aus Audio und Video gelesen; weichgezeichnete Vorschauen gesperrter Bilder nur über die Variante der eingestellten Stärke und einen signierten Link mit `private, no-store`; strukturierte Daten nach schema.org mit dem Selektor des Milchglases; «Ansehen als Follower».
  - **Anders als geplant:** Der Cursor der Fan-Ansicht ist jetzt die Kennung des letzten Beitrags statt eines Zählers, weil verborgene Beiträge ausgelassen werden. Die Kartenregeln gelten für Gäste erst mit veröffentlichter Seite (Abschnitt 11).
  - **Nebenbei behoben:** Gleichzeitig endende Uploads gingen im Beitrags-, Produkt- und Onboarding-Formular verloren. Ein Regressionstest mit gedrosselter CPU sichert das ab.
  - **Offen daraus:** F-44 (Länge des Anrisses), F-45 (Standbild und Ausschnitt, mit F-22 in Abschnitt 16). Kommentarzahl im Milchglas mit Abschnitt 10; M-10 mit Abschnitt 19; Indexierung und Link-Vorschauen mit Abschnitt 11; Startseite mit Abschnitt 13.

### 10. Sammlungen, Suche, Kommentare, Beitrags-E-Mails, Benachrichtigungen
- **Ziel:** Inhalte ordnen, finden, besprechen und per E-Mail verteilen.
- **PRD:** I-5, I-7, I-8, E-2 (E-Mail-Liste), F-6.
- **Vorlagen:** keine eigene Ansicht (F-06). Abgeleitet aus den Bauteilen und dem Studio-Bereich «Inhalte».
- **Umfang:**
  - Sammlungen, Serien, Schlagworte.
  - Suche über die Beiträge eines Creators mit Postgres-Volltext. Gesperrte Inhalte werden nur für Berechtigte durchsucht.
  - Kommentare, Reaktionen, Anpinnen.
  - **Aus Abschnitt 9:** die Kommentarzahl als weitere Angabe im Milchglas (M-7), ein- und ausschaltbar wie die anderen.
  - Versand eines Beitrags als E-Mail an berechtigte Fans: über den Worker, mit Abmeldelink und nur mit dem Anriss für Nicht-Berechtigte.
  - Benachrichtigungen je Creator und Art einstellbar.
  - **Aus Abschnitt 7:** Beitreten und Austreten bei der kostenlosen Follower-Stufe (E-2), nach der Antwort auf F-41. Bis dahin ist «Mitglied werden» an ihr deaktiviert.
- **Tests:**
  - Die Suche zeigt nichts Gesperrtes.
  - Der E-Mail-Empfängerkreis entspricht `canAccess`.
  - Abmelden wirkt.
  - Mandantenmatrix; axe.
- **Hängt ab von:** 9; für echten Versand F-18 (lokal Mailpit).
- **Stand:** erledigt am 11.12.2026, Bericht `docs/berichte/10-sammlungen-suche.md`.
  - **Gebaut:** Schlagworte und Sammlungen mit Dialog «Sammlungen» und Papierkorb; Suche über Postgres-Volltext mit Filter nach Sammlung und Schlagwort, Gesperrtes nur für Berechtigte; Beitrags-E-Mail über den Worker mit Empfängern nach der einen Zugriffsprüfung; Abmelden mit signiertem Link, Seite `/abmelden` und Ein-Klick-Abmeldung (RFC 8058); `/konto/benachrichtigungen`.
  - **Neu dazugekommen:** Paket `@aera/access` (die Zugriffsprüfung, jetzt auch vom Worker genutzt); Geheimnis `EMAIL_LINK_SECRET`; stündlicher Durchgang des Workers für liegen gebliebene E-Mails.
  - **Anders als geplant:** Reaktionen und Anpinnen sind wie die Kommentare nicht gebaut (F-46). Suche und Filter stehen nicht in der Adresse der Seite.
  - **Offen daraus:** F-46 (Kommentare, Reaktionen, Anpinnen, dazu die Kommentarzahl im Milchglas), F-47 (Serien), F-41 (Beitreten zur Follower-Stufe), F-18 (E-Mail-Dienst). Echte Empfänger gibt es ab Abschnitt 11 (veröffentlichte Seiten) und Abschnitt 19 (zahlende Mitglieder).

### 11. Checkliste, Veröffentlichen, Link-Seite, Suchmaschinen
- **Ziel:** Der Creator kommt geführt bis zum Livegang.
- **PRD:** MB-5, MB-6, MB-8, MB-9, ON-10 (Sperre), S-5, S-6, S-7, M-11, W-3 (Kurzlinks und UTM).
- **Vorlagen:** «Mein Bereich»: Checkliste, Dialog «Veröffentlichen», Übersicht nach dem Livegang (Link kopieren, offline nehmen).
- **Umfang:**
  - **Checkliste mit der Logik der Vorlage:**
    - Seite angelegt, Aussehen.
    - Zustimmung (Pflicht unter 18).
    - Auszahlung (Pflicht, sobald es etwas Bezahltes gibt, auch Trinkgeld oder Postfach). Unter 18 immer Pflicht, weil die Identifizierung der erziehungsberechtigten Person über ihr Stripe-Konto läuft (F-09).
    - Erster Beitrag (Pflicht, wenn Beiträge an).
    - Stufen fertigstellen; Patreon (falls vorgemerkt).
  - **Haken:** Was im Onboarding erledigt wurde, ist abgehakt.
  - **Veröffentlichen:** nur, wenn die Pflichtpunkte erfüllt sind und der zweite Faktor eingerichtet ist (F-07); die Seite nennt, was fehlt. Offline nehmen regelt F-13.
  - **Widerruf der Zustimmung:** Widerruft die erziehungsberechtigte Person über ihren Link (gebaut in Abschnitt 5), geht die Seite sofort offline, und die Checkliste zeigt die Zustimmung wieder als offen.
  - **Übersicht nach dem Livegang:** Die Zahlen bleiben bis Abschnitt 23 im Leerzustand.
  - **Link-Seite** fürs Profil in sozialen Netzwerken.
  - **Suchmaschinen:** eigene Titel und Beschreibungen, strukturierte Daten, Sitemap je Creator, Vorschaubilder.
  - **Hinweis «Erstellt mit Aera»** im Seitenfuss, im Pro-Tarif abschaltbar (F-12).
  - **Kurzlinks und UTM:** Erfassung der Herkunft.
  - **Aus Abschnitt 6:**
    - Die Checkliste steht rechts vom Sheet wie in der Vorlage; bis dahin steht das Sheet in der Mitte.
    - `GET /v1/pages/:adresse` und die Seite unter der Subdomain zeigen eine veröffentlichte Seite allen; nur ein Entwurf bleibt beim Team.
    - `noindex` gilt dann nur noch für Entwürfe.
    - Der Status in der Kopfleiste folgt dem Stand der Seite.
  - **Aus Abschnitt 8:**
    - Der Resolver der Beiträge (`postBatchResolvers`, seit Abschnitt 10 in `packages/access/src/resolvers.ts`) lässt bis hier nur das Team und dessen Vorschau zu. Mit dem Veröffentlichen prüft er den Stand der Seite und gibt veröffentlichte Beiträge nach ihren Regeln frei.
    - Offene Dateien eines Beitrags (V-4) sieht dann jeder, der den Beitrag sieht (`postMediaHolders`); gesperrte nur, wem der Beitrag offen ist.
  - **Aus Abschnitt 10:** Der Worker wählt die Empfänger der Beitrags-E-Mails über dieselbe Zugriffsprüfung. Mit dem Veröffentlichen bekommen Fans also die E-Mails; ein Test prüft, dass Fans einer veröffentlichten Seite die E-Mail bekommen und Fans eines Entwurfs nicht.
  - **Der Punkt «Auszahlung einrichten»:** Er wird mit Abschnitt 18 bedienbar. Bis dahin lassen sich nur Seiten ohne bezahlte Angebote von volljährigen Creatorn veröffentlichen, und die Seite sagt das so.
- **Tests:**
  - Logik der Checkliste als Tabelle (minderjährig, mit und ohne Bezahltes, ohne Beiträge).
  - Sperre beim Veröffentlichen serverseitig.
  - Sitemap und strukturierte Daten enthalten nichts Gesperrtes.
  - Ende-zu-Ende; axe; Fotos.
- **Hängt ab von:** 9; F-12, F-13.
- **Stand:** erledigt am 11.12.2026, Bericht `docs/berichte/11-veroeffentlichen.md`.
  - **Gebaut:**
    - Checkliste nach der Logik der Vorlage, rechts vom Sheet und auf dem Handy oben zum Aufklappen.
    - Veröffentlichen mit zweitem Faktor und Prüfung der Pflichtpunkte auf dem Server; Offline nehmen mit «Rückgängig».
    - Widerruf der Zustimmung nimmt die Seite sofort offline.
    - Übersicht nach dem Livegang; Link-Seite `/links`.
    - Eigene Titel und Beschreibungen für Suchmaschinen, Open Graph, `sitemap.xml` und `robots.txt` je Seite.
    - «Erstellt mit Aera» auf jeder Seite.
    - Veröffentlichte Seiten und Beiträge sind für Fans offen; die Beitrags-E-Mails erreichen sie.
  - **Neu dazugekommen:**
    - `pages.published_at`, `seo_title`, `seo_description`.
    - `hasPayingMembers` in `@aera/access` für F-13.
    - Sperre auf der Zeile der Seite, die Veröffentlichen und Widerruf teilen.
  - **Anders als geplant:**
    - Kurzlinks und UTM (W-3) sind nicht gebaut (F-48).
    - «Erstellt mit Aera» lässt sich nicht abschalten, bis F-12 beantwortet ist. Nachtrag: Seit Abschnitt 30 setzt ein Admin den Pro-Tarif, und im Pro-Tarif lässt sich der Hinweis abschalten (F-12).
    - Der Punkt «Auszahlung einrichten» steht bis Abschnitt 18 als «Kommt später» da.
  - **Offen daraus:** F-12, F-13 (gebraucht vor 19), F-48 (gebraucht vor 19), F-41 (Beitreten zur Follower-Stufe).

### 12. Studio: Navigation, Start, Inhalte, Angebote, Mitglieder, Einstellungen
- **Ziel:** Die Verwaltung, die nur zeigt, was eingeschaltet ist.
- **PRD:** SN-1 bis SN-3, ST-2, ST-4, ST-6 (Mitglieder und Inhalte).
- **Vorlagen:** Studio mit neun Bereichen; Seitenleiste; auf dem Handy die untere Leiste mit vier Punkten und «Mehr».
- **Umfang:**
  - Navigation nach den Regeln der Vorlage.
  - Funktionen ein- und ausschalten, ohne Daten zu löschen.
  - Start mit offenen Aufgaben und Fristen.
  - Inhalte und Angebote als Listen mit Filtern.
  - **Aus Abschnitt 7:** Der Bereich «Angebote» der Vorlage, mit denselben Formularen wie «Mein Bereich» (Stufen, Produkte, Hauptwährung).
  - Mitglieder: Liste, Filter, Segmente, Notizen.
  - **Aus Abschnitt 10:** Die Sammlungen erscheinen unter «Inhalte». Die Navigation führt zu den Konto-Seiten `/konto/sicherheit` und `/konto/benachrichtigungen`.
  - Einstellungen: Funktionen, Design, Domain (Formular, Abschnitt 17). Der Schalter «Im Entdeckungs-Feed zeigen» kommt mit Abschnitt 13 dazu.
  - Export von Mitgliedern mit E-Mail und Inhalten: CSV mit Semikolon, BOM und Schutz gegen Formeln.
  - Einnahmen und Auswertungen zeigen bis Abschnitt 23 die Leerzustände der Vorlage, keine Beispieldaten.
  - Kurse und «Aktionen» (Rabattcodes) aus der Vorlage erscheinen in Stufe 1 nicht als bedienbare Funktion: Kurse als «Kommt später» (F-03), Aktionen ausgeblendet bis Stufe 2 (F-04).
- **Tests:**
  - Navigation je Funktionsauswahl.
  - Ausschalten löscht nichts.
  - CSV gegen Formel-Einschleusung.
  - Liste mit 10'000 Mitgliedern blättert per Cursor.
  - Mandantenmatrix; axe; Fotos.
- **Kriterien:** 14, Teil Mitglieder und Inhalte.
- **Hängt ab von:** 7, 8.
- **Stand:** erledigt am 11.12.2026, Bericht `docs/berichte/12-studio.md`.
  - **Gebaut:**
    - Studio als dritter Modus von «Mein Bereich» mit eigener Adresse je Bereich (`/studio/…`), Seitenleiste, unterer Leiste mit «Mehr» und denselben Dialogen wie auf der Seite.
    - Navigation nach den Regeln der Vorlage; Funktionen ein- und ausschalten, ohne etwas zu löschen.
    - Start mit Kennzahlen und offenen Aufgaben; Inhalte mit Filtern, Käufen und Sammlungen; Angebote mit Stufen, Produkten und Trinkgeld.
    - Mitglieder mit Suche, Segmenten, Blättern per Cursor und Notizen; Konto-Karte zu Sicherheit und Benachrichtigungen.
    - Export von Mitgliedern (CSV mit Semikolon, BOM und Formelschutz) und Inhalten (JSON), mit zweitem Faktor und Prüfprotokoll.
    - Einnahmen und Auswertungen mit den Leerzuständen der Vorlage.
  - **Neu dazugekommen:**
    - Tabelle `member_notes`; `db.members` und in `@aera/access` `membersOf`, `countMembers`, `memberOf`, `memberSummary`, `purchaseCounts`.
    - Der Toast liest `--toast-bottom`, damit er im Studio auf dem Handy über der unteren Leiste liegt.
  - **Anders als geplant:**
    - Kein Formular für die eigene Domain (kommt mit Abschnitt 17); «Adresse» zeigt die Adresse aus dem Onboarding.
    - «Start» zeigt noch keine Fristen: Sie gehören zu fehlgeschlagenen Zahlungen (Abschnitt 21). Geld-Kennzahlen zeigen «–».
    - Keine Spalten «Name», «Herkunft» und «Bezahlt» und kein Segment «Zahlung offen» bei den Mitgliedern (F-46, F-48, Abschnitte 19 bis 21); kein Export «Zahlungen» (Abschnitt 23).
  - **Offen daraus:** F-46 und F-48 (Spalten der Mitgliederliste).

### 13. Startseite und Entdeckungs-Feed
- **Ziel:** Die öffentliche Startseite von Aera, wie in der Vorlage, mit einem echten Entdeckungs-Feed.
- **Entscheid:** Es gibt einen plattformweiten Entdeckungs-Feed (F-02). Das geht der PRD vor (Abschnitt 1, Nicht-Ziele und Leitsatz 5).
- **Vorlagen:** Startseite, alle Teile:
  - Hero-Film mit vier Geschichten, Ticker, Community.
  - Funktionen, «Sechs Wege, bezahlt zu werden», Hörclub mit Audio.
  - Mitgliedschafts-Pass, Gebührenrechner.
  - «Creator entdecken» mit Suche, Kategorien, Profil-Vorschau und Merkliste.
  - Schluss und Fusszeile.
- **Umfang Startseite:**
  - Der Gebührenrechner rechnet mit den Sätzen aus der Konfiguration, nicht mit festen Zahlen (F-28).
  - Bilder, Audio und Beispielgeschichten nur nach F-01.
  - LCP-Messung.
- **Umfang Entdeckungs-Feed (F-29):**
  - Alle veröffentlichten Seiten erscheinen automatisch. Der Creator kann sich in den Studio-Einstellungen austragen.
  - Creator-Karten wie in der Vorlage: Bild, Name, Kategorie, Kurzbeschreibung; Suche, Kategorien, Profil-Vorschau mit dem neuesten öffentlichen Beitrag (geliefert über `canAccess`, also nur Öffentliches), Merkliste.
  - Reihenfolge: persönliche Empfehlung je Fan, nur mit Einwilligung (Abschnitt 5). Signale, Reihenfolge ohne Einwilligung, Sichtung, Creator unter 18, Merkliste ohne Konto, Kategorien und die eigene Seite «Entdecken» nach den Antworten auf F-29.
  - Gesperrte Creator und Inhalte (Abschnitt 14) erscheinen nie.
- **Tests:**
  - Ausgetragene, unveröffentlichte und gesperrte Seiten erscheinen nicht.
  - Ohne Einwilligung werden keine Verhaltensdaten gespeichert, und die Reihenfolge hängt von keinem Verlauf ab.
  - Die Empfehlung nutzt nur freigegebene Signale (Eigenschaftstest).
  - Die Profil-Vorschau enthält nichts Gesperrtes (Rohantwort).
  - axe; Fotos; Lighthouse auf dem Handy-Profil.
- **Hängt ab von:** 6, 9, 12; F-01, F-28, F-29.
- **Plan (12.12.2026, nach den Antworten auf F-01, F-28 und F-29):**
  - **Teil 1, Fundament:**
    - Regeln in `domain`:
      - Wer im Feed erscheint: veröffentlichte Seite, nicht ausgetragen, Seite und Inhaber nicht gesperrt, Konto nicht gelöscht, Inhaber mindestens 18 und keine Seite im Auslaufen (Abschnitt 20a). Eine Sichtung gibt es nicht (F-29).
      - Reihenfolge ohne Einwilligung: zuletzt aktiv zuerst, also nach dem neuesten öffentlichen Beitrag, dann nach der Veröffentlichung der Seite.
      - Empfehlung mit Einwilligung (F-08): Punkte nur aus freigegebenen Signalen. Das sind Kategorien angesehener Profile und gefilterte Kategorien, gemerkte Creator, eigene Mitgliedschaften sowie zusammengefasst «Wer X hat, hat oft auch Y» aus Merklisten und Mitgliedschaften anderer Personen mit Einwilligung. Nachrichten und Beträge werden nie genutzt. «Gefolgte Creator» kommen mit F-41 dazu.
      - Kategorien sind die Creator-Typen aus dem Onboarding; «Etwas anderes» erscheint nur unter «Alle».
      - Gebührenrechner in Ganzzahlen, mit den Sätzen aus der Konfiguration.
    - Konfiguration: Vergleichssatz des Rechners `FEE_COMPARISON_BPS` (Startwert 1000 wie die Vorlage). Dazu Name, Quelle und Datum des Vergleichs (`FEE_COMPARISON_NAME`, `FEE_COMPARISON_SOURCE_URL`, `FEE_COMPARISON_AS_OF`), alle drei oder keiner.
    - Migration:
      - `pages.discoverable` (Austragen, Startwert ja) und `pages.city` (Ort, freiwillig).
      - Tabelle `watchlist_entries` (Merkliste mit Konto).
      - Tabelle `discovery_signals` (angesehene Profile und Kategorien, nur mit Einwilligung geschrieben, gelöscht mit dem Verlauf oder dem Widerruf).
    - db-Modul `discovery`.
  - **Teil 2, API:**
    - Feed mit Suche, Kategorie und Blättern; die Antwort sagt, ob die Reihenfolge persönlich ist.
    - Profil-Vorschau mit dem neuesten öffentlichen Beitrag, geliefert über `canAccess`.
    - Karten zu einer Liste von Creatorn, für die Merkliste ohne Konto.
    - Merkliste mit Konto: lesen, merken, entfernen und die Merkliste vom Gerät übernehmen.
    - Konto: persönliche Empfehlung ein und aus (das ist die Einwilligung aus F-08), Verlauf löschen.
    - Studio: im Feed zeigen oder austragen, Ort.
    - Mandantenmatrix.
  - **Teil 3, Web:**
    - Startseite `/` wie die Vorlage: Hero-Film mit den vier Geschichten, Laufband, Community, «Für Creator», «Sechs Wege», Hörclub, Mitgliedschafts-Pass, Gebührenrechner, «Creator entdecken», Schluss und Fusszeile. Geschichten, Porträts, Hörclub und Pass tragen sichtbar «Beispiel».
    - Seite `/entdecken` mit Suche, Kategorien und «Mehr laden».
    - Merkliste: mit Konto auf dem Server, ohne Konto auf dem Gerät; bei der Anmeldung übernommen.
    - Studio › Einstellungen «Entdecken» und Konto «Persönliche Empfehlung».
  - **Teil 4, Prüfung:** Tests wie oben, E2E, Fotos bei 390 und 1440 px, axe, Lighthouse auf dem Handy-Profil mit LCP, Bericht.
  - **Geplante Abweichungen von der Vorlage:**
    - Der Profil-Dialog bekommt «Seite öffnen»; der Prototyp führt nirgends zu einer echten Seite.
    - Die Entwurfsdialoge «Deine Seite gestalten» und «Mein Studio» speichern im Prototyp im Browser. Im Produkt führen «Studio eröffnen», «Meine Seite gestalten» und «Seite erstellen» ins Onboarding, «Mein Studio» ins Studio.
    - Die Abstimmung im Hörclub gilt nur für die Sitzung. Der Prototyp hat dafür schon den Text «… gilt für diese Sitzung».
    - Der Rechner vergleicht wie die Vorlage mit «10 % Plattformgebühr». Patreon mit Quelle und Datum erscheint, sobald beides eingetragen ist: Die Seite von Patreon war aus der Bauumgebung nicht erreichbar, also ist die Zahl nicht geprüft.
- **Stand:** fertig am 12.12.2026, Bericht `docs/berichte/13-entdecken.md`.
  - Seit 14.12.2026 ist die Startseite selbst neu (Abschnitt 13a). Feed, Gebührenrechner, Profil-Dialog und Merkliste aus diesem Abschnitt bleiben.
  - Startseite, `/entdecken`, Studio «Entdecken» und Konto «Persönliche Empfehlung» sind gebaut, alle Tests oben sind gelaufen. Browser-Tests `entdecken.spec.ts`: 8 von 8 bestanden.
  - Lighthouse (Handy): Barrierefreiheit und SEO 100, Best Practices 96 (kein Favicon, F-68). LCP der Startseite 2,8 bis 3,0 s, wegen der Eintritts-Animation der Vorlage und der spät geladenen Schriften. Das Ziel von 2,5 s gilt für die Creator-Seite und wird mit der Qualität am Ende von Stufe 1 gemessen.
  - Offen: F-68, Quelle und Datum für Patreon (F-28), «Live mit Ticket» auf der Startseite (Bericht, «Was offen bleibt»). Seiten im Auslaufen bleiben mit Abschnitt 20a aus dem Feed.
- **Vorher blockiert** vom 11. bis 12.12.2026:
  - **Startseite (F-01):** Die Hauptüberschrift (`h1`) im Hero-Film setzt sich aus den Beispielgeschichten zusammen. Ohne sie hat die Seite keine Überschrift. Auch das Porträtband der Community, das Bild bei «Für Creator», der Hörclub und der Mitgliedschafts-Pass leben von Fotos, Audio und Beispielprofilen.
  - **Gebührenrechner (F-28):** Startwerte und der Vergleich mit Patreon sind offen.
  - **Entdeckungs-Feed (F-29):** Reihenfolge ohne Einwilligung, Signale der Empfehlung, Sichtung, Creator unter 18, Kategorien, Merkliste ohne Konto und die Seite «Entdecken» sind offen. Ohne Reihenfolge und ohne die Regel für Creator unter 18 lässt sich kein Feed zeigen.
  - Ohne diese Teile blieben Kopfleiste, Laufband, «Sechs Wege», Schluss und Fusszeile, also eine Seite ohne Überschrift. Gebaut wird der Abschnitt deshalb, sobald F-01 und F-29 beantwortet sind. Die Sperren aus Abschnitt 14 nutzt der Feed dann gleich mit.
  - Unter `/` gab es bis dahin keine Seite.

### 13a. Neue Startseite als Scroll-Seite (F-83)
- **Ziel:** Eine neue Startseite `/`: eine moderne Scroll-Seite, angelehnt an die Seite von Patreon, aber keine Kopie, mit dem Logo von Aera.
- **Entscheid (Alexander, 14.12.2026, im Chat; festgehalten in F-83):**
  - Die Startseite folgt nicht mehr der Vorlage «Aera Startseite». Aufbau und Inhalt hat Alexander Claude überlassen.
  - Bilder und Filme kommen über den Higgsfield-Konnektor mit Nano Banana 3 und Happy Wan; die Credits sind freigegeben.
- **Von Claude festgelegt (F-83, von Alexander am 14.12.2026 bestätigt):**
  - Die Seite zeigt nur, was es in Stufe 1 gibt: fünf Wege statt sechs, keine Kurse, kein eigenes Live. Keine erfundenen Zahlen und keine Stimmen.
  - Die vier Beispielprofile aus F-01 bleiben und tragen «Beispiel». Ihre Bilder und Filme sind mit KI erzeugt. Die Seite sagt das nicht; der Hinweis gehört in die Rechtstexte (Antwort zu F-83, vorgemerkt in F-17).
  - Hero-Film, Laufband, Porträtband, Hörclub, Mitgliedschafts-Pass und Schlussabschnitt der Vorlage entfallen. Feed, Gebührenrechner, Kopfleiste, Menü, Profil-Dialog, Merkliste und Fuss bleiben.
- **Umfang:**
  - Hero: die vier Balken der Wortmarke als Fenster, die sich beim Scrollen zur Filmwand öffnen; jeder Balken öffnet sein Beispielprofil.
  - Leitsatz, der sich beim Scrollen einfärbt.
  - «Fünf Wege, bezahlt zu werden» als Kartenstapel.
  - «Zeig, dass es mehr gibt»: ein Beispielbeitrag, von dem das Milchglas gewischt wird.
  - Abschnitt für Fans, Feed, Gebührenrechner, «Dein Studio rechnet offen ab», die fünf Schritte des Onboardings, Fuss mit grosser Wortmarke.
  - Ohne Skript, mit reduzierter Bewegung und auf niedrigen Bildschirmen ist jede Szene ein gewöhnliches Layout. Filme lassen sich anhalten und laden mit reduzierter Bewegung oder Datensparmodus nicht.
  - Texte in de-CH und en.
- **Tests:** Rechnung der Scroll-Szenen (Unit); Browser-Tests bei 1440 und 390 px für Inhalt, Beispielprofil mit Fokus, Filmwand, Milchglas, Filme anhalten, reduzierte Bewegung und Englisch; axe in jedem Zustand; Fotos; Lighthouse auf dem Handy-Profil.
- **Hängt ab von:** 13; F-01, F-28, F-29.
- **Stand:** gebaut am 14.12.2026, Bericht `docs/berichte/13a-startseite.md`.
  - Lokal: Unit-Tests 410 von 410, Browser-Tests `startseite.spec.ts` 16 von 16, `entdecken.spec.ts` 8 von 8, `abnahme/barrierefreiheit.spec.ts` 16 von 16 (Chromium). Die übrigen Browser-Tests sowie Firefox und WebKit laufen nur in der CI; die Läufe zu `b967081` und zum Stand mit dem Nachtrag (`76bf9e7`) waren in allen vier Jobs grün.
  - Nachtrag 14.12.2026: Die Szenen wurden erst nach dem Start der Skripte ausgelegt; Abschnitts-Links von anderen Seiten landeten dadurch daneben. Behoben, mit zwei neuen Browser-Tests (Bericht 13a, «Nachtrag: Die Seite wuchs nach dem Laden»).
  - Lighthouse (Handy): Barrierefreiheit und SEO 100, Best Practices 96 (F-68). LCP mit echter Drosselung 1,7 s, gerechnet 3,6 bis 4,2 s (alte Seite: 3,0 s und 2,8 bis 3,0 s).
  - Credits bei Higgsfield: 59.
  - F-83 beantwortet am 14.12.2026: Bilder und Filme freigegeben; der KI-Hinweis steht nicht auf der Seite; die gebaute Seite ist die Vorgabe für `/` (`CLAUDE.md`).
  - Seit dem 14.12.2026 auf der Vorschau bei Railway: Der Dienst web folgt `claude/stoic-curie-ln9z4h`, Stand `04e320f`, live bei 1440 und 390 px geprüft (Bericht 13a, «Nachtrag: Vorschau auf Railway»).
  - F-84 beantwortet («Standardzweig vorziehen»): `claude/busy-bell-d98a0o` steht seit dem 14.12.2026 auf dem Stand dieses Abschnitts, und web folgt ihm seit dem 15.12.2026 wieder (`docs/berichte/vorschau-railway.md`, «Nachtrag 15.12.2026»).
  - Offen: der gerechnete LCP.

### 14. Admin und Moderation
- **Ziel:** Meldungen bearbeiten, sperren und alles nachvollziehbar protokollieren.
- **PRD:** A-2, A-3, A-4 (Inhalt und Konto), A-5, A-7, A-9, A-10.
- **Vorlagen:** keine (F-06). Abgeleitet aus den Bauteilen und dem Aufbau des Studios.
- **Umfang:**
  - Rollen für Plattform-Moderation und Admin, mit zweitem Faktor.
  - Meldeweg für Nutzer und für Urheberrechtsverletzungen.
  - Warteschlange mit Fristen.
  - Inhalt und Konto sperren mit Begründung an den Betroffenen; die Sperre wirkt sofort, weil `canAccess` den Status prüft.
  - Support-Ansicht nur lesend, jeder Zugriff protokolliert.
  - Schalter für Funktionen, Gebührenregeln und Systemmeldungen.
  - Audit-Ansicht.
  - Automatische Upload-Prüfung nach F-20; Stichproben von Hand über die Warteschlange.
- **Tests:**
  - Meldung erscheint in der Warteschlange.
  - Nach der Sperre liefern API, Medien-Link und Suche nichts mehr.
  - Eintrag im Audit-Protokoll.
  - Nur Admins erreichen `/v1/admin`.
- **Kriterien:** **13**.
- **Hängt ab von:** 9; F-20 (nur die automatische Prüfung).
- **Stand:** erledigt am 11.12.2026, Bericht `docs/berichte/14-admin-moderation.md`.
  - **Gebaut:**
    - Rollen «Moderation» und «Admin», vergeben nur über die Kommandozeile (`aera-staff`), beide mit zweitem Faktor ab der ersten Anmeldung.
    - «Melden» unter Beiträgen, Produkten und in der Fusszeile der Seite, als Regelverstoss oder Urheberrecht; nur mit Konto, höchstens einmal je Person und Inhalt.
    - Warteschlange mit Fristen (24 Stunden, Stichproben 7 Tage, einstellbar), Meldung mit Prüfung des ganzen Inhalts, Stichprobe von Hand.
    - Inhalt, Seite und Konto sperren, ohne Sperre schliessen und aufheben, immer mit Begründung; die Begründung geht per E-Mail an die betroffene Person. Die Sperre wirkt sofort über `canAccess`, auch für Dateien, Suche und Beitrags-E-Mails; ein gesperrtes Konto meldet sich nicht mehr an.
    - Hinweis «Von der Moderation gesperrt» und Abzeichen «Gesperrt» in «Mein Bereich»; Gesperrtes lässt sich nur noch löschen.
    - Support-Ansicht nur lesend, mit Grund und Protokoll; Schalter für neue Creator-Seiten, Uploads und Beitrags-E-Mails; Systemmeldungen als Band auf allen Seiten; Protokoll mit Filtern.
  - **Neu dazugekommen:**
    - Tabellen `reports`, `moderation_actions`, `system_messages`, `feature_flags`; Spalte `locked_at` auf Konten, Seiten, Beiträgen und Produkten, änderbar nur zusammen mit einem Entscheid. Rolle `moderator`.
    - `decideAccess` kennt `locked` und `teamOnly`; `@aera/access` hat `pageAccess`, `review` und `reviewMedia`.
    - Meldungen sind auf 10 je Konto und Stunde begrenzt (einstellbar), weil weder PRD noch F-49 eine Grenze nennen.
  - **Anders als geplant:**
    - Die Moderation ist eine eigene Rolle neben «Admin» (F-49, Vorschlag 9): Sie sieht nur die Warteschlange. Support, Schalter, Systemmeldungen und Protokoll sind Admins vorbehalten, ebenso das Sperren von Konten mit Rolle.
    - Keine Schalter für Gebührenregeln: Die Gebühren sind offen (F-28).
    - «Auszahlung anhalten» (A-4) kommt mit den Auszahlungen (Abschnitte 18 und 27).
    - Die automatische Upload-Prüfung wartet auf F-20; bis dahin Stichproben von Hand.
  - **Offen daraus:** F-49 (Auswahl der Meldegründe, Erklärung der Berechtigung beim Urheberrecht, Widerspruch, Rückmeldung an Meldende), vor Abschnitt 29 nötig; F-20; F-28 für die Gebührenschalter.

### 15. Fan-Bereich: Bibliothek, Datenexport, Kontolöschung
- **Ziel:** Fans finden alles, was sie haben, und behalten die Kontrolle über ihre Daten.
- **PRD:** F-4, F-7; Abschnitt 12 (Datenschutz).
- **Vorlagen:** keine eigene (F-06). Abgeleitet aus der Fan-Ansicht.
- **Umfang:**
  - Bibliothek aus `entitlements` (vorerst Follower und freie Inhalte; Gekauftes ab Abschnitt 19), mit Fortsetzen an letzter Stelle.
  - Datenexport als Archiv über den Worker.
  - Kontolöschung nach F-15.
  - **Aus Abschnitt 10:** ein Weg zu den Konto-Seiten `/konto/benachrichtigungen` und `/konto/sicherheit`, die heute nur über Links erreichbar sind.
- **Tests:**
  - Die Bibliothek zeigt genau die Berechtigungen.
  - Der Export ist vollständig.
  - Die Löschung lässt das Kontobuch unverändert.
  - axe; Fotos.
- **Hängt ab von:** 9; F-15.
- **Stand:** erledigt am 11.12.2026 (Bibliothek, Export; Bericht `docs/berichte/15-fan-bereich.md`) und am 12.12.2026 (Kontolöschung; Bericht `docs/berichte/15-kontoloeschung.md`).
  - **Gebaut:**
    - Bibliothek `/bibliothek` je Creator aus der einen Zugriffsprüfung: Mitgliedschaft mit Stufe, einzeln gekaufte Beiträge und Produkte, mit Links. Beendetes, Gesperrtes und Seiten, die man nicht findet, erscheinen nicht.
    - Fortsetzen: Audio und Video in Beiträgen merken sich die Stelle (alle 10 Sekunden und beim Anhalten); fertig ab den letzten 5 % oder 10 Sekunden. «Weiterhören» zeigt die letzten 10 nicht fertigen.
    - Datenexport `/konto/daten`: ZIP mit einer JSON-Datei je Bereich und Erklärung, geschrieben vom Worker, E-Mail wenn bereit, 7 Tage zum Herunterladen, danach gelöscht (Cron `data-exports`); höchstens einer gleichzeitig.
    - Navigation des Fan-Bereichs über Bibliothek, Benachrichtigungen, Sicherheit und Daten; «Deine Bibliothek» in der Fusszeile jeder Creator-Seite; «Bibliothek» und «Deine Daten» im Studio unter «Einstellungen › Konto». Damit ist der Punkt aus Abschnitt 10 erledigt.
    - Kontolöschung nach F-15 auf `/konto/daten`, bestätigt mit der eigenen E-Mail-Adresse:
      - Die Adresse wird zum Platzhalter; die Anmeldung geht, Rechte enden.
      - Eigene Daten und Notizen eines Teams über die Person gehen.
      - Eigene Seiten gehen offline, ihr Inhalt für 30 Tage in den Papierkorb.
      - Das Kontobuch bleibt unverändert.
      - Danach `/konto/geloescht`. Studio und Support-Ansicht zeigen «Gelöschtes Konto».
  - **Neu dazugekommen:**
    - Tabellen `playback_positions` und `data_exports`, eindeutiger Index auf `post_media`; Module `db.playback`, `db.exports`, `db.privacy`; `@aera/access` hat `holdingsOf` und `entitlementsOf`.
    - Einstellung `DATA_EXPORT_KEEP_DAYS`; Speicherschlüssel `exports/<Person>/<Export>.zip`; E-Mail `data_export_ready`.
    - Ein Link auf einen Beitrag (`#beitrag-<id>`) lädt in der Fan-Ansicht weitere Seiten nach, bis der Beitrag da ist (höchstens 20 Runden).
    - Spalte `users.anonymized_at` mit Checks und Trigger (eine Löschung ist endgültig); Modul `db.deletion`; Routen `GET` und `POST /v1/me/deletion`.
  - **Anders als geplant:**
    - Die Kontolöschung kam erst nach der Antwort auf F-15 dazu (12.12.2026), mit eigenem Bericht.
    - Bis F-54 beantwortet ist, lehnt der Server die Löschung ab bei: bezahlten Mitgliedern der eigenen Seite, eigener bezahlter Mitgliedschaft, Auszahlungskonto bei Stripe, laufendem Export.
    - Der Weg nach der Anmeldung in die Bibliothek (F-50, Teil 1) ist nicht gebaut; die Anmeldung führt weiter wie bisher.
  - **Offen daraus:**
    - F-54: Auszahlungskonto, laufende Mitgliedschaft; gebraucht vor Abschnitt 29.
    - F-50: Weg nach der Anmeldung, vor Abschnitt 19 nötig, und Bestätigung des übrigen Vorschlags.
    - In Abschnitt 19 muss die Prüfung auf bezahlte Mitgliedschaften in die Transaktion der Löschung, oder der Checkout muss gelöschte Konten ablehnen.

### 16. Video mit adaptivem Streaming
- **PRD:** I-6; M-4 (Ausschnitt).
- **Umfang:**
  - Anbindung des Video-Dienstes hinter einer eigenen Schnittstelle.
  - Signierte Abspiel-Tokens nach `canAccess`.
  - Kapitel und Untertitel.
  - Webhook `/webhooks/video`.
- **Stand:** blockiert (F-22)

### 17. Eigene Domain mit TLS
- **PRD:** S-2.
- **Umfang:**
  - Domain im Studio hinterlegen.
  - Anleitung für den DNS-Eintrag.
  - Prüfung und Zertifikat über Cloudflare for SaaS (Custom Hostnames).
  - Statusanzeige wie in der Vorlage.
  - Host-Erkennung im Web.
- **Tests:** Messung «DNS gesetzt bis gültiges Zertifikat» mit einer Testdomain.
- **Kriterien:** **12**.
- **Stand:** blockiert (F-23)

> **HALT B:** Vor Abschnitt 18 wird angehalten. Nötig sind der Stripe-Testzugang und die Netzwerkfreigabe (F-26). **Aufgehoben am 12.12.2026** für Abschnitt 18 («Abschnitt 18 freigegeben»); Testschlüssel und Netzwerkfreigabe fehlen weiter.

### 18. Zahlungsschicht, Stripe Connect, Webhooks, Auszahlung
- **Ziel:** Das Fundament für jedes Geld: Anbieter-Schnittstelle, Creator-Konten, Webhooks und Kontobuch-Buchungen.
- **PRD:** ON-10, A-1 (Stand der Identitätsprüfung), ST-5 (Auszahlungsplan); Abschnitt 9; Abschnitt 11 (Webhooks).
- **Vorlagen:** Checklistenpunkt «Auszahlung einrichten»; Studio, Einnahmen, Auszahlungsrhythmus (täglich, wöchentlich, monatlich nach PRD).
- **Umfang:**
  - Schnittstelle `PaymentProvider` mit dem Stripe-Adapter.
  - Connect-Konten und Anmeldung über Stripe. Creator und Inhaber des Auszahlungskontos sind getrennt: Unter 18 lautet das Konto auf die erziehungsberechtigte Person, und ihre Identitätsprüfung bei Stripe gilt als Identifizierung (F-09). Welcher Kontotyp das erlaubt, wird hier in Stripes Dokumentation und im Testmodus geprüft.
  - Auszahlungsplan.
  - `/webhooks/stripe`: Signatur prüfen, Ereignis-ID in `stripe_events` speichern, Verarbeitung im Worker; doppelte Zustellung bucht nichts doppelt.
  - Buchungssätze für Zahlung, Gebühr, Plattformanteil, Steuer und Creator-Anteil.
  - Transfers, für neue Creator mit 7 Tagen Verzögerung (Konfiguration).
  - Stripe Tax und Radar eingeschaltet.
  - Täglicher Abgleich mit Stripe im Cron.
  - Idempotenz-Schlüssel auf jeder schreibenden Zahlungsanfrage.
  - **Aus Abschnitt 11:**
    - Der Punkt «Auszahlung einrichten» der Checkliste wird bedienbar: `payoutAvailable` und `payoutReady` in `apps/api/src/launch.ts` kommen aus dem Stand des Connect-Kontos.
    - Damit gehen auch Seiten mit bezahlten Angeboten und Seiten von Creatorn unter 18 live. Die Prüfung beim Veröffentlichen bleibt die eine aus `checklist`.
- **Tests:**
  - Doppelter und vertauschter Webhook.
  - Falsche Signatur.
  - Eigenschaftstests: Buchungssätze ergeben null.
  - Stripe-Testmodus für das Connect-Onboarding.
  - Abdeckung über 90 %.
- **Kriterien:** **10**.
- **Stand:** erledigt am 12.12.2026, Bericht `docs/berichte/18-auszahlung.md`; Teil 1 (Backend) in `6a9c2d9`, Teil 2 (Oberfläche, Support, Bericht) danach.
  - **Gebaut:**
    - Paket `payments` mit `PaymentProvider`, Stripe-Adapter (Accounts v2 mit «recipient», getrennte Belastungen und Überweisungen, Idempotenz-Schlüssel auf jeder schreibenden Anfrage, «thin» Ereignisse) und einem Anbieter im Speicher für Tests.
    - Tabellen `payout_accounts`, `stripe_events`, `transfers`, `payouts`, `reconciliations`; Konto unter 18 auf die erziehungsberechtigte Person, mit 18 ein eigenes Konto als Kandidat, das übernimmt, sobald Stripe Überweisungen zulässt (F-09).
    - Buchungssätze für Zahlung (Brutto, Zahlungsgebühr, Steuer, Plattformgebühr, Creator-Anteil) und Überweisung; Eigenschaftstests «ergibt null».
    - `/webhooks/stripe` mit Signatur, Eingang in `stripe_events` und Verarbeitung im Worker; Routen `/v1/creators/:id/payouts` (Stand, Link, Übersicht, Neu lesen, Rhythmus), alle mit zweitem Faktor.
    - Worker: Ereignisse, Überweisungen alle 15 Minuten (für neue Creator 7 Tage später, F-51), Nachlauf stündlich, Abgleich täglich.
    - Checklistenpunkt «Auszahlung einrichten» mit Dialog; Studio › Einnahmen mit Band, Konto, Rhythmus und Auszahlungen; Support-Ansicht mit dem Stand der Identitätsprüfung (A-1).
    - Browser-Tests gegen einen lokalen Stripe-Ersatz (`apps/api/test/e2e-stripe.ts`, `STRIPE_API_ENDPOINT` nur für Tests).
  - **Anders als geplant:**
    - Die Prüfung im Stripe-Testmodus ist **nicht gelaufen**: kein Schlüssel, `api.stripe.com` gesperrt (F-26). Der Test `packages/payments/test/sandbox.test.ts` läuft, sobald der Schlüssel gesetzt ist.
    - Stripe Tax und Radar sind nicht eingeschaltet: Beides wirkt erst auf Zahlungen und kommt mit Abschnitt 19.
    - Der tägliche Abgleich läuft im Worker statt im Cron-Dienst, weil dort der Stripe-Zugang und die Warteschlange sind.
  - **Offen daraus:** F-26 (Schlüssel, Netz, Ereignisziel), F-51 (neue Creator), F-52 (Währung der Überweisungen), F-53 (erziehungsberechtigte Person bei Stripe, Ablehnung durch Stripe), Nachtrag in F-28 (Gebühr ohne Steuer).

### 19. Checkout und Einmalkäufe
- **Ziel:** Kaufen in höchstens drei Schritten, auch als Gast. Der Zugriff ist sofort da.
- **PRD:** F-2, F-3, F-5 (Belege), E-3, E-4, E-5, E-6 (Auslieferung), M-10, W-3 (Zuordnung zum Kauf); Abschnitt 9 (Steuern, Belege).
- **Vorlagen:** Kauf-Schaltflächen und Milchglas-Fläche; Trinkgeld-Abschnitt. Der Checkout selbst hat keine Vorlage (F-06).
- **Umfang:**
  - Checkout mit Karte, Apple Pay, Google Pay, TWINT (nur CHF, 0.50 bis 5'000) und SEPA.
  - Gastkauf nur mit E-Mail (Mindestalter: F-14).
  - Einzelkauf von Beiträgen, freie Preiswahl, Trinkgeld mit Nachricht.
  - Produkte mit Download und Lizenzschlüssel.
  - Berechtigung aus dem Webhook.
  - Milchglas löst sich über WebSocket ohne Neuladen (Fall TWINT: F-16).
  - Beleg als PDF.
  - Herkunft am Kauf.
  - Bot-Schutz im Checkout.
  - Eine Stufe mit Verkäufen löscht auch das Onboarding nicht mehr (siehe Abschnitt 7).
  - **Aus Abschnitt 7:**
    - Ein Produkt ohne Datei und ohne Lizenzschlüssel ist nicht kaufbar.
    - Jeder Kauf eines Produkts mit Lizenzschlüsseln bekommt genau einen noch freien Schlüssel; sind keine mehr frei, ist das Produkt nicht kaufbar.
    - Der Papierkorb (Cron) löscht keine Stufe und kein Produkt mit Verkäufen und keine Datei eines verkauften Produkts.
    - «Kaufen» und «Mitglied werden» werden bedienbar.
  - **Aus Abschnitt 11:**
    - Offline nehmen bei laufenden bezahlten Mitgliedschaften nach der Antwort auf F-13. Bis dahin lehnt der Server es ab (`members_active`); `hasPayingMembers` zählt Abo, Kauf und Geschenk.
    - Kurzlinks und Herkunft am Kauf (W-3) nach der Antwort auf F-48.
- **Tests:**
  - Ende-zu-Ende im Stripe-Testmodus je Zahlungsart.
  - Zeit vom Zahlungsabschluss bis zum Zugriff unter 5 s.
  - Beleg.
  - Kontobuch ergibt null.
  - Abdeckung über 90 %.
- **Kriterien:** 2, Teil Zugriff innert 5 s.
- **Plan (12.12.2026):**
  - **Neue Fragen:** F-55 (Gastkauf), F-56 (Steuer im Preis, Stripe Tax), F-57 (Beleg), F-58 (Trinkgeld). Ihre Vorschläge werden gebaut, einstellbar.
  - **Weiter offen:** F-13, F-14, F-16, F-17, F-19 und F-48. Die Vorschläge von F-14 (Kästchen «mindestens 16» beim Gastkauf) und F-16 (Rückkehr zur selben Stelle) werden gebaut. F-17 (Widerrufshinweis), F-19 (Bot-Schutz) und F-48 (Herkunft) bleiben blockiert.
  - **Teil 1, Fundament:**
    - Regeln in `domain` (Betrag bei Festpreis und freier Preiswahl, Trinkgeld, Kaufbarkeit, Belegnummer).
    - Tabelle `orders` (Beitrag, Produkt, Trinkgeld; Stand offen, in Bearbeitung, bezahlt, fehlgeschlagen, abgelaufen). Dazu Belegnummern und je Bestellung genau ein Lizenzschlüssel.
    - db-Modul mit Mandantenfilter.
    - Im Anbieter: Checkout Session anlegen und lesen (Embedded Checkout, dynamische Zahlungsarten, Endpreis `inclusive`). Die Zahlungsgebühr kommt aus der Balance Transaction.
    - Webhook für die «Thin»-Ereignisse `v1.checkout.session.completed`, `…async_payment_succeeded`, `…async_payment_failed` und `…expired`.
    - Erfüllung im Worker, in einer Transaktion: Berechtigung (`order`), Buchung der Zahlung, geplante Überweisung, Lizenzschlüssel, Belegnummer. Danach die E-Mail.
  - **Teil 2, API und Echtzeit:**
    - `POST /v1/checkout` (Beitrag, Produkt, Trinkgeld) und der Stand der Bestellung.
    - Beleg als PDF; Download und Lizenzschlüssel über die eine Zugriffsprüfung.
    - Kaufschlüssel für Gäste (F-55).
    - WebSocket, der dem Browser «bezahlt» meldet. Der Worker meldet über Redis.
    - Mandantenmatrix.
  - **Teil 3, Web:**
    - Kaufdialog (Betrag, E-Mail für Gäste, F-14) mit Stripes Embedded Checkout.
    - Das Milchglas löst sich ohne Neuladen; TWINT kehrt zur selben Stelle zurück.
    - Trinkgeld mit Nachricht.
    - In der Bibliothek: Käufe, Belege, Downloads und Lizenzschlüssel.
  - **Teil 4, Prüfung:**
    - E2E gegen einen lokalen Stripe-Ersatz, auch für Stripe.js. Gemessen wird die Zeit bis zum Zugriff.
    - Fotos, Bericht.
    - Ende-zu-Ende im Stripe-Testmodus, sobald F-26 erfüllt ist.
- **Stand:** gebaut am 12.12.2026, Bericht `docs/berichte/19-checkout.md`; geprüft gegen einen lokalen Stripe-Ersatz, in der CI grün (Lauf 48967643295). Die Prüfung im Stripe-Testmodus je Zahlungsart fehlt noch (F-26).
  - Erledigt (12.12.2026), aus Teil 1:
    - Regeln in `domain`.
    - Tabelle `orders` mit Prüfungen in der Datenbank: Preis, Betrag, Zustandswechsel, Buchung, Berechtigung genau einer bezahlten Bestellung, Lizenzschlüssel.
    - Belegnummern lückenlos je Jahr.
    - db-Modul `orders.ts`; bezahlen in einer Transaktion mit Buchung und Berechtigung.
    - Der Produkt-Editor behält verkaufte und reservierte Lizenzschlüssel.
    - Der Papierkorb entfernt Gekauftes nicht endgültig (F-59).
    - Die Kontolöschung leert Trinkgeld-Nachrichten und Gast-Adressen.
    - Der Datenexport enthält die Käufe (`purchases.json`).
  - Erledigt (12.12.2026), Rest von Teil 1:
    - Checkout Session im Anbieter (`createCheckout`, `retrieveCheckout`): eingebettet, Preis inklusive Steuer, Stripe Tax schaltbar, Gebühr in der Währung der Zahlung (F-52).
    - Erfüllung im Worker aus den vier Ereignissen `v1.checkout.session.*`, jedes Mal frisch beim Anbieter gelesen: bezahlen, Gast-Konto (F-55), Überweisung planen, Belegnummer (F-57), Kaufbestätigung per E-Mail (einmal).
    - SEPA: erst «in Bearbeitung», dann bezahlt oder fehlgeschlagen; abgelaufene Checkouts beenden die Bestellung und geben den Lizenzschlüssel frei.
    - Was nicht stimmt (Betrag, Währung, beendete Bestellung, Gebühren grösser als der Anteil), bleibt mit Grund im Ereignis stehen und wird als Fehler geloggt; nichts wird gebucht.
  - Erledigt (12.12.2026), aus Teil 2:
    - Einstellungen für den Kauf: `STRIPE_PUBLISHABLE_KEY`, `STRIPE_TAX` (aus), `CHECKOUT_EXPIRY_MINUTES`, `GUEST_PURCHASE_DAYS`, `TIP_MESSAGE_MAX_LENGTH`, `RECEIPT_ISSUER_NAME`, `RECEIPT_ISSUER_ADDRESS`, `RECEIPT_VAT_ID`; in Produktion mit Stripe verlangt die API Name und Adresse der Ausstellerin (ohne Stripe gibt es keine Zahlung und damit keinen Beleg).
    - Die eine Zugriffsprüfung kennt den «Gast mit Kauf» (F-55): Ein Browser mit Kaufschlüssel sieht, was mit diesem Schlüssel in den letzten `GUEST_PURCHASE_DAYS` Tagen bezahlt wurde, sonst nichts aus dem Konto, und gehört nie zum Team.
    - Kaufschlüssel als Cookie (HttpOnly, SameSite=Lax, für die Plattform-Domain); gespeichert wird nur sein SHA-256. Fan-Ansicht und Datei-Links lesen ihn über `contentViewerOf`.
    - `POST /v1/creators/:creatorId/checkout` für Beitrag, Produkt und Trinkgeld: prüft Seite, Preis, Betrag, Nachricht und Rücksprung-Adresse, legt die Bestellung an, öffnet den eingebetteten Checkout und gibt Bestellung, `clientSecret` und Betrag zurück. Gäste geben ihre E-Mail an und bestätigen «mindestens 16» (Vorschlag F-14); Angemeldete kaufen mit ihrer Konto-Adresse. Das Team kauft nicht auf der eigenen Seite (`own_page`).
    - Je IP höchstens `CHECKOUTS_PER_IP_PER_HOUR` Checkouts (30), bis F-19 entschieden ist.
    - `GET /v1/creators/:creatorId/orders/:orderId`: Stand der Bestellung für die Käuferin oder den Browser mit dem Kaufschlüssel, sonst 404.
    - Der Shop zeigt Fans `buyable` (ausverkauft, wenn alle Lizenzschlüssel vergeben sind).
    - Migration `bestellung_ohne_checkout`: Eine Bestellung darf ohne Checkout fehlschlagen. Der stündliche Zahlungs-Sweep im Worker beendet Bestellungen, die nach 15 Minuten noch keinen Checkout haben, und gibt ihren Lizenzschlüssel frei.
    - Mandantenmatrix mit beiden Routen und zwei Bestellungen von A (186 Fälle grün).
    - Gekauftes für die Käuferin (F-57):
      - `GET /v1/me/orders` listet die bezahlten Käufe, neueste zuerst, seitenweise, mit Seite, Art, Titel, Betrag, Datum, Belegnummer und Lizenzschlüssel.
      - `GET /v1/creators/:creatorId/orders/:orderId/receipt` liefert den Beleg als PDF, an die Käuferin oder den Browser mit dem Kaufschlüssel.
      - Der Bestellstand nennt den Lizenzschlüssel, sobald bezahlt ist.
      - Titel und Schlüssel gibt es nur für Inhalte, die die eine Zugriffsprüfung freigibt. Im Papierkorb bleibt der Kauf auf der Liste, aber ohne Titel und Schlüssel.
      - `/v1/me/library` nennt je gekauftem Produkt die geprüften Dateien in ihrer Reihenfolge; heruntergeladen wird über die bestehende Datei-Route.
    - Beleg-PDF mit pdfkit, Seite A4. Die Schriften (Instrument Sans in zwei Schnitten, Instrument Serif kursiv; OFL) liegen in `apps/api/assets/fonts/`; die Auslieferung (Abschnitt 29) muss diesen Ordner mitnehmen.
      - Der Beleg enthält Ausstellerin, Nummer, Datum (Zeitzone der Plattform), E-Mail, Zahlart, Posten und Total, auf Deutsch (Schweiz) oder Englisch.
      - Er ist bei gleichen Daten bytegleich.
      - Fehlt der Name der Ausstellerin, antwortet die Route mit 503. Eine Steuerzeile fehlt bis F-56.
    - Mandantenmatrix mit den drei neuen Routen (190 Fälle grün).
    - Echtzeit-Meldung (M-10):
      - Der Worker meldet jede Änderung einer Bestellung (in Bearbeitung, bezahlt, fehlgeschlagen, abgelaufen) über Redis Pub/Sub auf `aera:orders:changed`. Die Nachricht nennt nur Creator und Bestellung.
      - Die Meldung geht gleich nach der Buchung hinaus, vor Beleg und E-Mail. Scheitert sie, bleibt die Buchung stehen, und es wird eine Warnung geloggt.
      - Die API hört den Kanal über eine eigene Redis-Verbindung, die erst mit der ersten wartenden Seite aufgebaut wird.
      - WebSocket `GET /v1/creators/:creatorId/orders/:orderId/live` (`@fastify/websocket`), nur für die Käuferin oder den Browser mit dem Kaufschlüssel, sonst 404 vor dem Upgrade. Nur von Seiten der Plattform (Origin), sonst 403. Eine gewöhnliche Anfrage bekommt 426.
      - Über den Socket geht nur `{ type: 'order', status }`; was die Seite danach zeigt, holt sie über die eine Zugriffsprüfung.
      - Weil Redis keine verpassten Nachrichten nachliefert, schaut der Server alle 15 s selbst nach (gleichzeitig Ping). Der Socket schliesst, sobald die Bestellung endgültig ist, oder nach `CHECKOUT_EXPIRY_MINUTES`; je Bestellung höchstens 5 Tabs pro API-Instanz.
      - Tests mit echtem Server und Socket: «bezahlt» kommt in weniger als 5 s an; Gast, Fremde, Herkunft, Nachschauen ohne Redis, Tabs. Mandantenmatrix 192 Fälle grün.
  - Neue Frage: F-59 (Gekauftes nach dem Löschen).
  - Erledigt (12.12.2026), aus Teil 3:
    - `GET /v1/pages/:address/posts/:postId` liefert einen Beitrag so, wie die Zugriffsprüfung ihn zeigt; damit öffnet die Seite den gekauften Beitrag ohne Neuladen. In der Mandantenmatrix.
    - Der Bestellstand nennt die Dateien eines bezahlten Produkts; der Trinkgeld-Abschnitt nennt die Höchstlänge der Nachricht.
    - Kaufdialog für Beitrag, Produkt und Trinkgeld mit Stripes eingebettetem Checkout; Stripe.js lädt erst beim Bezahlen. Die Seite folgt der Bestellung über den WebSocket, sonst durch Nachschauen; nach TWINT geht es an derselben Stelle weiter (Vorschlag F-16).
    - Nur die veröffentlichte Seite verkauft; ausverkaufte Produkte zeigen «Ausverkauft».
    - Bibliothek mit der Karte «Käufe» (Beleg, Lizenzschlüssel zum Kopieren) und den Dateien gekaufter Produkte.
  - Erledigt (12.12.2026), Teil 4:
    - Browser-Tests `kauf.spec.ts` bei 390 und 1440 px gegen einen lokalen Ersatz für die Stripe-API und für Stripe.js: Gast mit Karte, angemeldet mit TWINT, Trinkgeld per Lastschrift, eigene Seite. Zeit vom Bezahlen bis zum Zugriff 117 bis 766 ms.
    - Geprüft: Der WebSocket läuft über die Weiterleitung `/v1/*` von Next.js, mit `next dev` und mit `next start`.
    - Behoben: Beleg fehlte im Dialog nach dem Kauf (die Seite schaut jetzt nach der Belegnummer), erster Fokus im Kaufdialog, unbenutzte Regel `twintAccepts` entfernt, Satz zur Lastschrift beim Trinkgeld. Ein db-Test hing an der Uhrzeit (feste Testzeit gegen die Zeit der Datenbank) und setzt jetzt beide Zeiten selbst.
    - Alle Pakete: 1986 Tests bestanden, 2 übersprungen (Sandbox ohne Schlüssel); ganze Browser-Suite 144 von 144. Abdeckung jeder Datei dieses Abschnitts mindestens 90 %; dafür drei Tests ergänzt (Worker, WebSocket, Zugriffsprüfung).
  - **Anders als geplant:**
    - Ende-zu-Ende im Stripe-Testmodus je Zahlungsart ist **nicht gelaufen** (F-26); statt dessen der ganze Weg gegen den Stripe-Ersatz.
    - Die E-Mail nach dem Kauf führt zur Bibliothek, wo man sich mit dem E-Mail-Link anmeldet, statt mit einem Link, der direkt anmeldet (F-55, Punkt 3).
    - «Eine Stufe mit Verkäufen löscht auch das Onboarding nicht mehr» und das Offline-Nehmen mit laufenden Mitgliedschaften kommen mit dem Verkauf von Stufen in Abschnitt 20.
  - **Offen daraus:** F-13, F-14, F-16, F-17 (Widerrufshinweis), F-19 (Bot-Schutz), F-26, F-48 (Herkunft am Kauf), F-55 bis F-59.

### 20. Mitgliedschaften: Abo, TWINT, Pause, Wechsel, Kündigung
- **PRD:** E-1 (Kauf), F-5, B-2, B-3; Abschnitt 9 (TWINT, Abos).
- **Umfang:**
  - Abos über Stripe Billing, monatlich und jährlich, mit Platzlimit.
  - Genau eine TWINT-Ermächtigung je Fan, genutzt für alle Abos bei allen Creatorn.
  - Pause für 1 bis 3 Monate.
  - Stufenwechsel.
  - Kündigung in zwei Klicks, mit Frage nach dem Grund und passendem Angebot. Den Rabatt legt der Creator fest; Startwert 30 % für 2 Monate (F-04).
  - Berechtigungen folgen dem Abo-Stand.
  - **Aus Abschnitt 7:**
    - Die Höchstzahl Mitglieder einer Stufe wird beim Abschluss durchgesetzt; Fans sehen die freien Plätze.
    - Was mit den Mitgliedern geschieht, wenn eine Stufe mit Mitgliedern gelöscht wird (die Vorlage sagt dazu nur, dass Beiträge für Mitglieder zum Entwurf werden).
- **Tests (Ende-zu-Ende im Stripe-Testmodus mit Test Clocks):**
  - Abschluss mit Karte und mit TWINT.
  - Zweites TWINT-Abo bei einem anderen Creator; das erste läuft weiter.
  - Pause für einen Monat ohne Belastung, danach automatisch aktiv.
  - Kündigung.
- **Kriterien:** **2, 3, 6**.
- **Plan (12.12.2026):**
  - **Neue Fragen:** F-60 (Pause), F-61 (Wechsel und neue Preise), F-62 (Kündigung: Gründe, Angebote, Rücknahme), F-63 (Stufe mit Mitgliedern löschen), F-64 (Gäste, TWINT, E-Mails). Ihre Vorschläge werden gebaut, einstellbar wo nötig. Bis F-63 beantwortet ist, lässt sich eine Stufe mit laufenden Abos nicht löschen.
  - **Weiter offen:** F-13 (Seite offline nehmen bleibt mit laufenden Abos abgelehnt), F-26 (Stripe-Testmodus), F-54 (Kontolöschung als Fan bleibt abgelehnt, solange eine bezahlte Mitgliedschaft läuft; nach der Kündigung geht sie, sobald die Mitgliedschaft geendet hat).
  - **Wie es bei Stripe abgebildet wird (aus Stripes Doku, 12.12.2026):**
    - Je Fan und Währung ein Stripe-Kunde der Plattform: Ein Kunde kann keine zwei laufenden Abos in verschiedenen Währungen haben.
    - Stufe und Preis bekommen bei Stripe je ein Produkt und einen Preis. Sie entstehen beim ersten Bedarf, mit Idempotenz-Schlüssel aus unserer ID; Preise ändern sich dort wie hier nie.
    - Der erste Abschluss läuft über den eingebetteten Checkout im Modus `subscription` mit `billing_mode: flexible` und dynamischen Zahlungsarten.
    - Ein weiteres TWINT-Abo entsteht ohne Checkout mit der gespeicherten Zahlungsart (Kriterium 3). Hat der Fan eine Ermächtigung, schliesst `excluded_payment_method_types` TWINT im Checkout aus.
    - Pause als echte Pause von Stripe (Status `paused`, Pausenplan mit Ende, Fortsetzung erst nach bezahlter Rechnung), nicht als ausgesetzte Abbuchung.
    - Wechsel nach oben sofort mit anteiliger Rechnung und `pending_if_incomplete`; Wechsel nach unten über einen Abo-Plan zum Periodenende.
    - Kündigung mit `cancel_at_period_end`; der Rabatt als Stripe-Gutschein mit fester ID je Höhe und Dauer.
    - «Thin»-Ereignisse: `v1.checkout.session.completed`, `v1.invoice.paid`, `v1.invoice.payment_failed`, `v1.customer.subscription.updated`, `.deleted`, `.paused`, `.resumed`, `v1.mandate.updated`. Der Worker liest Abo und Rechnung jedes Mal frisch beim Anbieter.
  - **Teil 1, Fundament:**
    - Regeln in `domain`:
      - Plätze einer Stufe;
      - Pause (Dauer, Häufigkeit, nur Monatsabo);
      - Richtung eines Wechsels über den Monatswert;
      - Grund und passendes Angebot;
      - Grenzen des Rabatts;
      - bis wann der Zugang gilt, aus dem Abo-Stand.
    - Tabellen:
      - `subscriptions` (Stufe, Preis, Stand, Periode, geplante Pause, geplanter Wechsel, Kündigung mit Grund, Rabatt erhalten);
      - `subscription_payments` (je bezahlte Rechnung: Betrag, Periode, Belegnummer, Buchung);
      - Stripe-Kunden je Fan und Währung;
      - die TWINT-Ermächtigung je Fan (höchstens eine aktive);
      - Stripe-Produkte und -Preise;
      - Rabatt bei Kündigung je Creator (Startwert 30 % für 2 Monate, F-04).
    - db-Modul `subscriptions.ts` mit Mandantenfilter. Eine bezahlte Rechnung bucht in einer Transaktion: Kontobuch (ergibt null), geplante Überweisung, Berechtigung (`subscription`), Belegnummer.
    - Die Berechtigung folgt dem Abo:
      - eine je Abo und Stufe;
      - `ends_at` wandert mit der Periode;
      - bei Pause, Ende und Wechsel wird sie gekürzt.
    - Plätze werden beim Öffnen des Checkouts reserviert, unter Sperre der Stufe; ein abgelaufener Checkout gibt den Platz frei.
  - **Teil 2, Anbieter und Worker:**
    - Im Anbieter: Kunde, Produkt, Preis, Checkout im Modus `subscription`, Abo mit gespeicherter Zahlungsart, Wechsel, Pause und Fortsetzen, Kündigen und Zurücknehmen, Gutschein, Rechnung mit Gebühr aus der Balance Transaction, Ermächtigung.
    - Webhook und Worker für die Ereignisse oben. Eine neue TWINT-Ermächtigung ersetzt die alte, und alle TWINT-Abos des Kontos ziehen um (F-64).
    - Echtzeit-Meldung wie bei Bestellungen. E-Mails bei Beitritt, Wechsel, Pause und Kündigung (F-64).
  - **Teil 3, API:**
    - `POST /v1/creators/:creatorId/subscriptions`: Beitritt mit Checkout oder gespeichertem TWINT; Gäste wie F-55.
    - Stand des Beitritts, auch über WebSocket.
    - `GET /v1/me/subscriptions`; Pause, Pause beenden oder aufheben, Wechsel, Kündigung mit Grund, Angebot annehmen, Kündigung zurücknehmen.
    - Belege je Zahlung als PDF.
    - Studio:
      - Einstellung «Rabatt bei Kündigung»;
      - Stand der Mitglieder (Aktiv, Pausiert, Gekündigt am …);
      - freie Plätze für Fans;
      - `hasPayingMembers` zählt laufende Abos;
      - `tier_has_members` beim Löschen (F-63);
      - eine Stufe mit Verkäufen löscht das Onboarding nicht mehr.
    - Mandantenmatrix.
  - **Teil 4, Web:**
    - Dialog «Mitglied werden» mit Monat oder Jahr, Währung, E-Mail für Gäste, «Mit TWINT bezahlen» und eingebettetem Checkout. Das Milchglas löst sich ohne Neuladen.
    - Auf der Stufe: freie Plätze, «Ausgebucht», «Du bist Mitglied».
    - Fan-Bereich «Mitgliedschaften»:
      - Liste mit nächster Zahlung und Zahlungsart;
      - Pausieren, Wechseln, Kündigen in je zwei Klicks;
      - Rücknahme;
      - Belege.
    - Studio: Rabatt bei Kündigung unter «Angebote», neue Stände in «Mitglieder».
  - **Teil 5, Prüfung:**
    - E2E gegen den lokalen Stripe-Ersatz, erweitert um Abos, Rechnungen und eine eigene Uhr für die Pause: Beitritt mit Karte und mit TWINT, zweites TWINT-Abo bei einem anderen Creator, Pause für einen Monat, Wechsel, Kündigung mit Angebot.
    - Fotos bei 390 und 1440 px, axe, Bericht.
    - Die Prüfung im Stripe-Testmodus mit Test Clocks folgt, sobald F-26 erfüllt ist; bis dahin steht sie als nicht gelaufen im Bericht.
- **Stand:** gebaut am 12.12.2026, Bericht `docs/berichte/20-mitgliedschaften.md`; geprüft gegen einen lokalen Stripe-Ersatz, der Abos, Rechnungen, Zeitpläne und eine eigene Uhr je Kunde kennt (statt Test Clocks). CI erfolgreich (Lauf 48990617832 auf `8d0b7a7`). Die Prüfung im Stripe-Testmodus mit Test Clocks fehlt noch (F-26).
  - Gebaut und getestet: die Regeln in `domain` (`payments/memberships.ts`) und der Stripe-Anbieter für Abos (`payments/src/stripe-memberships.ts`), geprüft gegen den nachgebauten Stripe-Server; dazu der Speicher-Anbieter für die Tests der Apps.
  - Teil 1 fertig: Migration `20261212140000_mitgliedschaften` mit acht Tabellen, Prüfungen und Triggern (Plätze AE023, Stufe mit Mitgliedern AE024, Änderungsschutz AE022, Zugang nur für bezahlte Mitglieder) und das Modul `db/src/subscriptions.ts`. Belegnummern teilen sich den Zähler mit den Bestellungen (`receipts.ts`). 36 neue db-Tests, Abdeckung von `subscriptions.ts` 98.9 % der Zeilen und 95.6 % der Zweige.
  - Tests, die bisher einen Mitgliedschafts-Zugang von Hand anlegten (access, API, E2E Konto löschen), legen jetzt eine echte bezahlte Mitgliedschaft an (`payTestMembership`).
  - Teil 2b fertig: Worker `apps/worker/src/memberships.ts` für die Ereignisse oben (Checkout, Rechnung bezahlt oder fehlgeschlagen, Abo geändert, pausiert, fortgesetzt, beendet, Ermächtigung geändert). Je bezahlte Rechnung, jeder Schritt wiederholbar: Buchung mit Zugang in einer Transaktion, geplante Überweisung, Belegnummer, TWINT-Ermächtigung, E-Mail beim Beitritt (einmal). Eine neue TWINT-Ermächtigung ersetzt die alte; die übrigen TWINT-Abos des Fans beim selben Stripe-Kunden ziehen auf sie um. Echtzeit-Meldung über den Redis-Kanal `aera:memberships:changed`. E-Mail «membership_notice» in de-CH und en für Beitritt, Wechsel, Pause und Kündigung; Link in den Fan-Bereich `/konto/mitgliedschaften` (Seite folgt mit Teil 4). 27 neue Worker-Tests gegen den Speicher-Anbieter, Abdeckung von `memberships.ts` 97.9 % der Zeilen und 92.6 % der Zweige.
  - Abweichungen, im Bericht zu nennen:
    - Überweisung und Belegnummer sind eigene, wiederholbare Schritte nach der Buchungs-Transaktion, wie bei den Bestellungen (hier stand «in einer Transaktion»).
    - Die E-Mails bei Wechsel, Pause und Kündigung verschickt die API (Teil 3), wenn der Fan es auslöst; was Stripe selbst ändert (Verlängerung, geplanter Wechsel tritt in Kraft), löst keine E-Mail aus.
    - Ein TWINT-Abo bei einem anderen Stripe-Kunden (ein Gast bekommt je Checkout einen eigenen) kann nicht umziehen, weil Stripe eine Zahlungsart an einen Kunden bindet. Es wird protokolliert und fällt bei der nächsten Abbuchung in die Zahlungsrettung (Abschnitt 21).
    - Nennt Stripe einen Wechsel in eine volle Stufe, den Aera nicht geplant hat, behält Aera seine eigenen Pläne; die Zahlung wird trotzdem gebucht.
    - Schlägt die erste Zahlung einer Mitgliedschaft fehl, die nie begonnen hat (zum Beispiel eine abgelehnte TWINT-Ermächtigung), annulliert der Worker die erste Rechnung. Stripe beendet das Abo damit sofort (`incomplete_expired`); die Mitgliedschaft läuft ab, der Platz ist sofort frei, und die Rechnung lässt sich nicht später noch bezahlen. Stripe allein hielte den Platz 23 Stunden. Eine Zahlung, die noch unterwegs ist, löst kein `payment_failed` aus und bleibt unberührt.
    - Die Anzahl Pausen pro Jahr ist Konfiguration (`MEMBERSHIP_PAUSES_PER_YEAR`, Standard 1, F-60).
  - Teil 3a fertig: `POST /v1/creators/:creatorId/subscriptions` (eingebetteter Checkout oder sofort mit der TWINT-Ermächtigung; Gäste mit Kaufschlüssel wie F-55), `GET …/subscriptions/:id` und der WebSocket `…/live` über den Redis-Kanal. Ein Fan tritt einer Seite einmal bei; ein offener Checkout desselben Fans wird beim neuen Versuch beendet (`expireCheckout` im Anbieter). Volle Stufe (`no_seat`), auch wenn der letzte Platz während des Beitritts vergeben wird; Fehler beim Anbieter lassen die Mitgliedschaft sofort ablaufen. Gäste bekommen je Checkout einen eigenen Stripe-Kunden, damit niemand fremde gespeicherte Karten sieht. Die Zugriffsprüfung öffnet die Stufe auch dem Browser des Gasts (F-64). Gemeinsame Teile von Kauf und Beitritt liegen in `apps/api/src/buying.ts`; die Echtzeit von Bestellungen und Mitgliedschaften teilt sich `order-events.ts` und `order-follow.ts`. 22 neue API-Tests, die Mandantenmatrix um die drei Routen und zwei Mitgliedschaften von A erweitert; Abdeckung der Routen 98.6 % der Zeilen. Neue Frage F-65 (Gast tritt bei, obwohl das Konto schon Mitglied ist).
  - Teil 3b fertig: `GET /v1/me/subscriptions` (Meine Mitgliedschaften mit nächster Zahlung, geplanter Pause, geplantem oder wartendem Wechsel, Rabatt und den erlaubten Aktionen), `GET …/:subscriptionId/plans` (Stufen zum Wechseln mit Zeitpunkt und Hinderungsgrund), `GET`/`POST …/offer` (Angebot zum Kündigungsgrund nach F-62 und dessen Annahme), `POST`/`DELETE …/pause` (F-60), `POST`/`DELETE …/change` (F-61), `POST`/`DELETE …/cancel` (F-62, auch Zurücknehmen) und `POST …/refresh` (Stand nach 3-D Secure). Jede Aktion läuft unter einer Sperre je Mitgliedschaft in Redis (`409 action_running`), mit Grenze je Konto und Stunde; Platz und Wechsel werden vor dem Anbieter reserviert und bei einem Fehler wieder frei. E-Mails bei Pause, Wechsel und Kündigung nach F-64.
  - Abweichungen vom Plan: Die Abbildung des Stripe-Stands auf Aera liegt jetzt in `@aera/payments` (`membershipStateOf`), damit Worker und API dieselbe benutzen. `closePause` nimmt `began`, weil der Anbieter sagt, ob eine Pause schon lief. Die E-Mail zu einem teureren Wechsel, der auf 3-D Secure wartet, geht erst bei `refresh` hinaus, wenn die Zahlung durch ist. `Memberships.creatorOf` findet die Seite einer eigenen Mitgliedschaft, ohne dass die API über alle Creator sucht.
  - Tests: 20 neue API-Tests, 5 für die Abbildung im Paket payments, 2 neue db-Fälle; Mandantenmatrix um 14 Routen erweitert. API 664 Tests grün (Abdeckung 98.5 % Anweisungen, 94.1 % Zweige), db 370, payments 83, worker 171.
  - CI zu Teil 3a: fehlgeschlagen, weil zwei Browser-Tests wackelten (Klick vor der Hydrierung bei «E-Mails abbestellen», Neuladen vor dem Speichern der Trinkgeld-Auswahl im Studio). Beide Tests warten jetzt richtig (eigener Commit); lokal je zweimal grün.
  - Teil 3c fertig: Belege je bezahlter Rechnung (`GET /v1/me/subscriptions/:id/payments` und `…/payments/:paymentId/receipt` als PDF mit Stufe und Zeitraum, F-64 Punkt 6), Rabatt bei Kündigung im Studio (`GET`/`PUT /v1/creators/:creatorId/membership-settings`, F-04 und F-62), neue Stände der Mitglieder im Studio und im CSV (aktiv, Zahlung offen, pausiert, gekündigt mit Enddatum, beendet), Stufe mit Mitgliedern lässt sich nicht löschen (`409 tier_has_members`, F-63), und die Fan-Ansicht zeigt freie Plätze je Stufe und die eigene Mitgliedschaft («Du bist Mitglied»).
  - Abweichungen, im Bericht zu nennen:
    - Das Segment «Gekündigt» der Mitglieder enthält auch Mitgliedschaften, die zum Periodenende gekündigt sind; pausierte zählen als laufend.
    - `hasPayingMembers` (Prüfungen F-13 und F-54) zählt laufende Mitgliedschaften; früher nur Zugänge.
    - Ändert jemand im Onboarding das Angebot, bleibt eine Stufe, der schon jemand beigetreten ist, stehen; nur die Verknüpfung zum Onboarding fällt weg.
    - Ob eine Stufe Mitglieder hat, entscheidet beim Löschen allein der Trigger AE024; die API übersetzt ihn in `409 tier_has_members`.
    - Ein Fan mitten im Checkout hält seinen Platz, wie beim Beitritt geprüft; die Fan-Ansicht zeigt dann «Ausgebucht», bis der Checkout abläuft.
    - Belege gibt es angemeldet im Fan-Bereich; ein Gast sieht sie, sobald er sich mit dem Konto anmeldet, das die Zahlung angelegt hat. Ohne Aussteller (`RECEIPT_ISSUER_NAME`) antwortet der Beleg mit `503 receipts_unavailable`, wie bei Käufen.
    - Kündigungsgründe werden nur gezählt (`cancelReasonCounts`) und erst in Abschnitt 23 gezeigt.
  - Tests: 11 neue API-Tests (Studio 2, Belege 3 und 2, Fan-Ansicht 2, Stufe löschen 1, Onboarding 1), 2 db-Fälle, 1 access-Fall; die Testwelt der Mandantenmatrix hat jetzt eine bezahlte Mitgliedschaft von A mit Beleg, die Matrix 7 Routen mehr (221 grün). API 682 Tests grün (Abdeckung 98.5 % Anweisungen, 94.0 % Zweige, 99.3 % Zeilen), db 372, access 64 (99.3 % Anweisungen, 97.4 % Zweige), payments 83, worker 171; Typen, Lint und Format sauber. Ein erster voller Lauf brach ab, weil der Docker-Dienst an seinem Zeitlimit beendet wurde; nach dem Neustart lief alles durch.
  - Teil 4 fertig (Web):
    - 4a: im Studio die Karte «Rabatt bei Kündigung» unter «Angebote» und die neuen Stände unter «Mitglieder».
    - 4b: Fan-Ansicht mit freien Plätzen, «Ausgebucht», «Du bist Mitglied», «Stufe wechseln» und dem Dialog «Mitglied werden» (Zeitraum, E-Mail für Gäste, TWINT hinterlegt oder eingebetteter Checkout, Rückkehr nach TWINT, Mitgliederbeiträge öffnen sich ohne Neuladen).
    - 4c: Fan-Bereich `/konto/mitgliedschaften` mit Pause, Wechsel, Kündigung mit Angebot, je mit «Rückgängig», Bestätigung der Bank über Stripe.js und Belegen; fünfter Eintrag in der Navigation «Dein Bereich».
  - Teil 5 fertig (Prüfung):
    - Der Stripe-Ersatz der Browser-Tests kennt Abos (`apps/api/test/e2e-stripe-billing.ts`): Kunden, Preise, Abos, Rechnungen, TWINT-Ermächtigungen, Gutscheine, Abo-Pläne mit Pausen und eine Uhr je Kunde; der Ersatz für Stripe.js eine Karte mit 3-D Secure.
    - Fünf Browser-Tests (`mitgliedschaften.spec.ts`) für Beitritt mit Karte, zweites TWINT-Abo mit der Ermächtigung (Kriterium 3), Pause ohne Belastung (Kriterium 6), Wechsel mit 3-D Secure und Kündigung mit Angebot; Zugriff nach dem Beitritt unter 5 s (Kriterium 2). Fotos bei 390 und 1440 px.
    - Gefunden und behoben: Die Navigation «Dein Bereich» passte mit fünf Einträgen bei 390 px nicht mehr (von der CI zu Teil 4c gefunden; sie bricht jetzt um), der Kopf einer Mitgliedschaft war auf dem Handy gequetscht, und vier API-Dateien lagen bei den Zweigen unter 90 % (vier neue Tests).

### 20a. Seite auslaufen lassen (F-13)
- **Ziel:** Ein Creator kann seine Seite offline nehmen, auch wenn noch bezahlte Mitgliedschaften laufen.
- **Entscheid (F-13, 12.12.2026):**
  - Die Seite bleibt online, bis die letzte Mitgliedschaft ausgelaufen ist; dann geht sie von selbst offline.
  - Bis dahin sehen nur Mitglieder die Seite. Keine Mitgliedschaft verlängert sich mehr, Beitreten und Kaufen sind sofort gesperrt.
  - Die Mitglieder bekommen eine Nachricht: der Vorschlag von Aera oder ein eigener Text, sofort oder geplant.
- **Von Claude ergänzt (in F-13 festgehalten):** Termin spätestens beim frühesten Ende einer bezahlten Periode; Zurücknehmen bis zum Ende der letzten Mitgliedschaft.
- **Umfang:**
  - Regeln in `domain`: Stand der Seite (online, läuft aus, offline), letzter Termin der Nachricht, Vorschlag der Nachricht.
  - Migration: Tabelle `page_closures` (wann aktiviert, von wem, Nachricht, Termin, versendet, zurückgenommen, abgeschlossen) und je Mitgliedschaft, ob das Ende vom Auslaufen kommt.
  - Zugriffsprüfung: Während des Auslaufens sehen nur das Team und Mitglieder mit laufender Mitgliedschaft die Seite. Feed, Suche, Link-Seite, Checkout, Beitritt und Trinkgeld sind gesperrt.
  - Worker: alle Abos beim Anbieter auf das Ende der Periode stellen (idempotent), Nachricht zum Termin verschicken, Seite offline nehmen, sobald keine Mitgliedschaft mehr läuft. Beim Zurücknehmen nur die Abos wieder verlängern, die das Auslaufen beendet hätte.
  - API und Web: «Seite offline nehmen» mit Nachricht, Termin und Bestätigung; Stand und «Offline-Nehmen zurücknehmen» in «Mein Bereich» und im Studio; Hinweis für Mitglieder auf der Seite und unter «Mitgliedschaften».
  - E-Mails in de-CH und en.
- **Tests:** Zugriff während des Auslaufens (Mitglied, früheres Mitglied, Gast, Team); kein Abo verlängert sich; Nachricht genau einmal und zum Termin; Seite geht nach dem letzten Ende offline; Zurücknehmen; Mandantenmatrix; E2E; Fotos; axe.
- **Hängt ab von:** 11, 20.
- **Plan (12.12.2026):**
  - **Neue Frage:** F-69 (pausierte und unbezahlte Mitgliedschaften, Sperren während des Auslaufens, Zurücknehmen). Ihr Vorschlag wird gebaut.
  - **Was die Vorlage zeigt:** nur «Seite offline nehmen» in «Mein Bereich», ohne Dialog. Dialog, Stand und Hinweise für Mitglieder folgen den Bauteilen und dem Wortlaut der Vorlage (Dialoge, Hinweisbänder, Kartenköpfe).
  - **Teil 1, Regeln und Daten:**
    - `domain` (`creator/closure.ts`): Stand der Seite (Entwurf, online, läuft aus), Prüfung der Nachricht (eigener Text getrimmt, nicht leer, höchstens 2000 Zeichen), letzter Termin (frühestes Ende einer bezahlten Periode, sonst sofort), Prüfung des Termins.
    - `domain` (Zugriff): Eine Ressource einer auslaufenden Seite ist «nur für Mitglieder»: Team und wer eine bezahlte Stufe mit gültigem Zugang hat. Dazu kennt die Berechtigung ihre Quelle.
    - Migration: Tabelle `page_closures` (Creator, wer und wann, Art und Text der Nachricht, Termin, versendet, zurückgenommen von wem und wann, abgeschlossen), höchstens eine offene je Creator, Felder nach dem Start unveränderlich. Tabelle `page_closure_members` je Mitgliedschaft: wann aufgenommen, ob das Auslaufen sie gekündigt hat, ob sie fortgesetzt wurde, welche Nachricht verschickt ist. Beide im Mandantenfilter.
    - db-Modul `closures.ts`: starten (mit Audit), offene Schliessung lesen, laufende Mitgliedschaften aufnehmen, kündigen vormerken, Nachricht vormerken (je Mitglied genau einmal), zurücknehmen, abschliessen (Seite offline und Schliessung abgeschlossen in einer Transaktion), Schliessungen mit offener Arbeit für den Worker.
  - **Teil 2, Zugriff, Sperren, Worker, E-Mails:**
    - `@aera/access`: `pageAccess` und alle Prüfungen auf Ressourcen kennen «läuft aus»; die Sperre «für alle ausser dem Team» (A-4) geht weiter vor.
    - Feed, Suche nach Seiten, Sitemap und Link-Seite zeigen auslaufende Seiten nicht; Suchmaschinen bekommen `noindex`.
    - Kaufen, Beitreten und Trinkgeld antworten mit 409 `page_closing`; Pause, Wechsel und «Mitgliedschaft fortsetzen» ebenso.
    - Worker, Warteschlange `payments`: Auftrag je Schliessung (beim Start, zum Termin, beim Zurücknehmen) und ein Lauf alle 15 Minuten. Er nimmt laufende Mitgliedschaften auf, kündigt sie wie `cancelTiming` (Schlüssel je Schliessung und Mitgliedschaft), verschickt fällige Nachrichten genau einmal, setzt beim Zurücknehmen fort und nimmt die Seite offline, sobald niemand mehr zahlt. Eine Sperre je Schliessung und je Mitgliedschaft (dieselbe wie bei den Aktionen der Fans) hält Läufe und Aktionen auseinander.
    - E-Mails de-CH und en: «Seite wird offline genommen» (Vorschlag oder eigener Text, dazu Ende der Mitgliedschaft) und «Seite bleibt online».
  - **Teil 3, API:** `GET`, `POST` (zweiter Faktor) und `DELETE` (zweiter Faktor) auf `/v1/creators/:creatorId/page/closure`, Vorschau der vorgeschlagenen Nachricht mit letztem Termin, Stand in Launch-Ansicht, Studio, Fan-Ansicht und «Mitgliedschaften»; Mandantenmatrix.
  - **Teil 4, Web:** Dialog «Seite offline nehmen» mit Nachricht (Vorschlag oder eigener Text), Termin und Bestätigung; Stand und «Offline-Nehmen zurücknehmen» in «Mein Bereich» und im Studio; Hinweis für Mitglieder auf der Seite und unter «Mitgliedschaften»; E2E mit dem Stripe-Ersatz, Fotos 390 und 1440 px, axe, Bericht.
- **Stand:** fertig (12.12.2026). Bericht `docs/berichte/20a-auslaufen.md`. CI grün (Lauf 49042853153, Commit `042a7b1`). Nicht gelaufen: die Prüfung im Stripe-Testmodus (F-26).
  - Teil 4 fertig (12.12.2026):
    - Dialog «Seite offline nehmen?» mit Vorschlag oder eigenem Text (Zeichenzähler), «Sofort» oder «Geplant» bis zum letzten Termin, Fehlern am Feld und dem Weg zum zweiten Faktor. Dialog «Seite online lassen?».
    - Leiste «Deine Seite läuft aus.» in «Mein Bereich» mit laufenden Mitgliedschaften, «Offline spätestens», Stand der Nachricht und «Offline-Nehmen zurücknehmen»; Karte auf Studio › Start.
    - Fan-Ansicht: Band für Mitglieder mit Link zu «Mitgliedschaften»; ohne Shop, Trinkgeld, Beitreten, Wechseln und Freischalten. `noindex`. «Mitgliedschaften»: Hinweis und «Endet spätestens am …».
    - Tests: Web 278/278 (11 neu). Browser `e2e/auslaufen.spec.ts` bei 390 und 1440 px mit axe: siehe Bericht. Fotos in `docs/berichte/bilder/20a-auslaufen/`.
    - Beim Browser-Test gefunden und behoben: Nach dem Zurücknehmen verschwand der Dialog, bevor er sich schliessen konnte, und die Meldung blieb aus.
  - Teil 3 fertig (12.12.2026):
    - `GET /v1/creators/:creatorId/page/closure` (Team): Stand der Seite (Entwurf, online, läuft aus). Läuft sie aus: Nachricht, Termin, versendet, laufende Mitgliedschaften und das Ende der letzten bezahlten Periode. Ist sie online: ob jemand zahlt, wie viele laufen, letzter Termin für die Nachricht, längste eigene Nachricht.
    - `POST` (zweiter Faktor): startet das Auslaufen mit Vorschlag oder eigenem Text, sofort oder geplant. Abgelehnt werden ein Entwurf (409 `page_draft`), ein zweites Auslaufen (409 `closing_already`), eine Seite ohne Zahlende (409 `no_paying_members`; sie geht mit «Seite offline nehmen» sofort offline), ein leerer oder zu langer Text (422) und ein Termin in der Vergangenheit oder nach dem frühesten Ende einer bezahlten Periode (422). Ein Termin bis 5 Minuten vor jetzt gilt als sofort.
    - `DELETE` (zweiter Faktor): «Offline-Nehmen zurücknehmen» (409 `not_closing`, wenn nichts ausläuft).
    - Start und Zurücknehmen reihen den Auftrag `closure` für den Worker ein. Ist Redis nicht erreichbar, gelingt die Anfrage trotzdem; der Lauf alle 5 Minuten findet die Schliessung.
    - «Seite offline nehmen» (`/page/unpublish`) antwortet bei Zahlenden weiter mit 409 `members_active`. Läuft die Seite aus und zahlt niemand mehr, schliesst es das Auslaufen ab wie der Worker.
    - Stand in der Launch-Ansicht (`closure`), damit auch in «Mein Bereich» und im Studio, das die Launch-Ansicht der Seite liest. Die Fan-Ansicht hat `closing`, «Mitgliedschaften» `pageClosing`; dort ist dann nur Kündigen angeboten.
    - Den Vorschlag der Nachricht zeigt das Web aus demselben Text wie die E-Mail (`email.pageClosing.suggested`), mit dem Namen der Seite.
    - Mandantenmatrix: `GET`, `HEAD`, `POST`, `DELETE` auf `/page/closure`.
    - Tests: API 8 neu in `launch.test.ts`, 2 in `closure.test.ts`, dazu Ergänzungen in `my-memberships.test.ts` und `payouts.test.ts` (Auftrag in BullMQ gegen Redis). Ganze API-Suite: 716 grün; rot nur `media`, `library` und zwei Fälle der Matrix, weil S3 ohne Docker fehlt. tsc, eslint und prettier sauber.
    - Abdeckung: `closure.ts` 100 % Zeilen, `routes/launch.ts` 97,4 % Zeilen und 92,1 % Zweige. Nicht abgedeckt ist ein zweiter Start, der zwischen Prüfung und Einfügen dazwischenkommt; die Datenbank lehnt ihn ab (eine offene Schliessung je Creator).
  - Teil 2 fertig (12.12.2026):
    - Zugriff: `pageAccess` kennt `closing`; während des Auslaufens sehen nur das Team und Mitglieder mit bezahlter Stufe die Seite und ihre Beiträge. Wer sonst kommt, bekommt 404; damit fallen Link-Seite, Sitemap und Suchmaschinen weg. Feed und Profil lassen auslaufende Seiten aus.
    - Sperren: Kaufen, Trinkgeld und Beitreten antworten Mitgliedern mit 409 `page_closing`, ebenso Pause, Wechsel, «Mitgliedschaft fortsetzen» und das Angebot statt Kündigen; Pläne und Angebot sind leer. Kündigen bleibt möglich.
    - Die Sperren der Aktionen (`ActionLocks`) liegen jetzt in `@aera/email`, damit API und Worker dieselbe Sperre je Mitgliedschaft halten.
    - Worker (`apps/worker/src/closures.ts`), Warteschlange `payments`: Auftrag `closure` je Schliessung (eine Job-ID, also ein Lauf zur Zeit) und ein geplanter Lauf `closures` alle 5 Minuten. Ein Lauf nimmt laufende Mitgliedschaften auf (auch spätere aus einem früher begonnenen Checkout), kündigt jede unter der Sperre der Mitgliedschaft (vorgemerkt vor dem Anbieter, Schlüssel je Schliessung und Mitgliedschaft; eine offene Zahlungsrettung endet als «gekündigt», ohne E-Mail zum Zahlungsausfall), verschickt die Nachricht ab ihrem Termin je Mitglied genau einmal und nimmt die Seite offline, sobald niemand mehr zahlt. Zurückgenommen setzt er nur fort, was er gekündigt hat und noch läuft, und schreibt den Mitgliedern mit Nachricht «bleibt online». Läufe, die mittendrin abbrachen, nimmt der nächste auf.
    - E-Mails «Seite wird offline genommen» und «Seite bleibt online» in de-CH und en.
    - Tests: worker 13 neu (`closures.test.ts`), alle Worker-Suiten ohne Docker-Dienste grün (186); db 466/466, access 68/68, email 75/75, domain 470/470, API 702 grün, davon 1 neu für die Sperren. Ohne Docker rot, weil S3 und ClamAV fehlen: API `media`, `library`, zwei Fälle der Mandantenmatrix; Worker `clamd`, `media`, `data-export`. Diese laufen in CI.
    - Abdeckung `closures.ts`: 97,7 % Zeilen, 87,2 % Zweige. Nicht abgedeckt sind Wettläufe (zurückgenommen zwischen zwei Schritten eines Laufs) und Schutzfälle (Mitgliedschaft ohne Abo beim Anbieter, Mitglied ohne Konto).
  - Teil 1 fertig (12.12.2026): `domain` (`creator/closure.ts`, `membersOnly` und `holdsPaidTier` in der Zugriffsentscheidung), Migration `20261212220000_auslaufen` mit `page_closures` und `page_closure_members` samt Wächtern (AE025), db-Modul `closures.ts` mit Mandantenfilter. Tests: domain 470/470, db 465/465 (davon 13 neu für das Auslaufen), access 65/65. Abdeckung `closures.ts`: 89,7 % Zeilen, 85,1 % Zweige; nicht abgedeckt sind das Weiterwerfen unerwarteter Fehler und der Fall, dass zwei Starts trotz Seitensperre gleichzeitig einfügen.

### 21. Zahlungsrettung
- **PRD:** B-1.
- **Umfang:**
  - Gestaffelte Wiederholversuche.
  - Nachrichten mit Ein-Klick-Aktualisierung der Zahlungsart.
  - Karenz mit Zugriff, Dauer als Konfiguration (Beispielwert 7 Tage).
  - Kennzahl «gerettete Zahlungen».
  - Segment «Zahlung offen» bei den Mitgliedern im Studio (Vorlage; in Abschnitt 12 zurückgestellt). Den Stand «Zahlung offen» zeigt die Liste seit Abschnitt 20.
- **Tests:** Ende-zu-Ende im Stripe-Testmodus mit Test Clock. Fehlgeschlagene Abbuchung, Wiederholung, E-Mail, neue Zahlungsart, Abo läuft ohne Unterbruch.
- **Kriterien:** **5**.
- **Plan (12.12.2026):**
  - **Neue Frage:** F-66 (Zeitplan, Nachrichten, Ende, Link ohne Anmeldung). Ihr Vorschlag wird gebaut; Fristen sind Konfiguration.
  - **Weiter offen:** F-26 (Stripe-Testmodus; geprüft wird gegen den Stripe-Ersatz), F-60 Punkt 3 (nach einer Pause gibt es während der Rettung keinen Zugang).
  - **Was die Vorlage zeigt:** Studio › Start: «Zahlung von … ist fehlgeschlagen», «Noch N Tage», «Danach endet die Mitgliedschaft.», «Mitglied ansehen». Mitglieder: Stand und Segment «Zahlung offen». Einnahmen: «Fehlgeschlagen», «Gerettet», Kennzahl «Gerettete Zahlungen» (Summe, «N in 90 Tagen, nach erneutem Versuch»); diese drei zeigt Abschnitt 23.
  - **Wie es bei Stripe abgebildet wird (aus Stripes Doku, 12.12.2026):**
    - Die Wiederholversuche macht Stripe (Smart Retries). Zeitplan und Verhalten nach dem letzten Versuch stellt man nur im Dashboard ein, nicht über die API; die Einstellung steht in F-66.
    - Stripes eigener Link zum Aktualisieren gilt nur für Karten, also nicht für TWINT. Aera hat deshalb eine eigene Seite.
    - Neue Zahlungsart: eingebetteter Checkout im Modus `setup` mit Währung und dynamischen Zahlungsarten (TWINT geht im Modus `setup` seit API-Version 2026-05-27). Danach `default_payment_method` am Abo setzen und die offene Rechnung sofort bezahlen. Hat der Fan eine aktive TWINT-Ermächtigung, fehlt TWINT im Checkout (eine zweite Ermächtigung je Kunde lehnt Stripe ab); für ihn gibt es «Erneut versuchen» mit der gespeicherten Zahlungsart.
    - Verlangt die Bank eine Bestätigung, bestätigt der Fan wie in Abschnitt 20 über Stripe.js.
    - Ende nach der Karenz: zuerst die offene Rechnung annullieren (ist sie inzwischen bezahlt, lehnt Stripe ab, und die Mitgliedschaft ist gerettet), dann das Abo sofort kündigen. Ein gekündigtes Abo stoppt nur das automatische Einziehen; offene Rechnungen liessen sich sonst noch bezahlen.
  - **Teil 1, Fundament:**
    - Regeln in `domain`: Frist der Karenz ab dem ersten Fehlschlag; Zugang während der Rettung (bis zur Frist, wenn die Rechnung an bezahlte Zeit anschliesst; nach einer Pause keiner); wann die Erinnerung fällig ist; verbleibende Tage für das Studio; Kennzahl «gerettet».
    - Konfiguration: `DUNNING_GRACE_DAYS` (gibt es, Startwert 7) und neu `DUNNING_REMINDER_DAYS` (Startwert 2, kleiner als die Karenz).
    - Tabelle `payment_recoveries`, eine Zeile je fehlgeschlagener Rechnung: Mitgliedschaft, Mitglied, Betrag und Währung, Periode, ob sie an bezahlte Zeit anschliesst, erster und letzter Fehlschlag, Zahl der Versuche, nächster Versuch, Frist, Stand (offen, gerettet, beendet) mit Grund, Zeitpunkt des Abschlusses, welche E-Mails verschickt sind. Der Link in den E-Mails ist mit `EMAIL_LINK_SECRET` signiert (wie der Abmeldelink) und gilt nur, solange die Rettung offen ist.
    - db-Modul mit Mandantenfilter: Rettung öffnen oder fortschreiben, gerettet (in derselben Transaktion wie die Buchung der Rechnung), beendet, fällige Erinnerungen und Fristen, Suche über den Link, offene Rettungen eines Creators, Segment «Zahlung offen», Kennzahl.
    - `membershipAccessUntil` bekommt die Frist der offenen Rettung; die Berechtigung (`ends_at`) folgt ihr.
  - **Teil 2, Anbieter und Worker:**
    - Im Anbieter: Checkout im Modus `setup`, Zahlungsart am Abo setzen, Rechnung bezahlen mit Ergebnis (bezahlt, Bestätigung nötig, abgelehnt), Versuche und nächster Versuch einer Rechnung.
    - Worker: `invoice.payment_failed` einer Verlängerung öffnet oder fortschreibt die Rettung und schickt beim ersten Mal die E-Mail mit dem Link; `invoice.paid` schliesst sie als gerettet; `invoice.voided`, `marked_uncollectible` und das Ende des Abos schliessen sie als beendet; `checkout.session.completed` im Modus `setup` setzt die Zahlungsart und bezahlt, falls die Seite das nicht schon tat.
    - Geplanter Lauf alle 15 Minuten in der Warteschlange `payments`: Erinnerungen, und nach der Frist annullieren, kündigen, E-Mail zum Ende.
    - E-Mails (F-66): Zahlung fehlgeschlagen, Erinnerung, Mitgliedschaft beendet; de-CH und en.
  - **Teil 3, API:**
    - Über den Link, ohne Anmeldung: Stand der Rettung, Checkout für eine neue Zahlungsart, Anwenden nach dem Checkout, «Erneut versuchen». Der Link steht im Body, nicht in der Adresse, und wird begrenzt (Anfragebegrenzung).
    - Angemeldet dasselbe unter `/v1/me/subscriptions/:id/recovery…`; `GET /v1/me/subscriptions` nennt die offene Rettung.
    - Studio: offene Rettungen für «Start», Segment `past_due` bei den Mitgliedern, Kennzahl «gerettete Zahlungen» (für Abschnitt 23).
    - Mandantenmatrix.
  - **Teil 4, Web:**
    - Seite `/zahlung` für den Link: Creator, Stufe, Betrag, Frist, «Zahlungsart aktualisieren» mit eingebettetem Checkout, «Erneut versuchen», Bestätigung der Bank, Ergebnis.
    - Fan-Bereich «Mitgliedschaften»: Hinweis und dieselben Aktionen bei «Zahlung offen».
    - Studio: Aufgabe auf «Start» wie in der Vorlage, Segment «Zahlung offen» bei den Mitgliedern.
  - **Teil 5, Prüfung:**
    - Stripe-Ersatz: Zahlungsart, die ab einem Zeitpunkt abgelehnt wird; Wiederholversuche auf der Uhr des Kunden; Checkout im Modus `setup`; Rechnung bezahlen und annullieren.
    - E2E: Verlängerung schlägt fehl, E-Mail mit Link, Aufgabe im Studio, zweiter Versuch schlägt fehl, neue Zahlungsart über den Link ohne Anmeldung, bezahlt, Zugang ohne Unterbruch (Kriterium 5). Zweiter Fall: Erinnerung, Frist läuft ab, Mitgliedschaft endet, Zugang weg, E-Mail.
    - Fotos bei 390 und 1440 px, axe, Bericht.
- **Stand:** fertig (12.12.2026). Bericht `docs/berichte/21-zahlungsrettung.md`. Nicht gelaufen: die Prüfung im Stripe-Testmodus mit Test Clocks (F-26).
  - Teil 1 und 2 fertig (12.12.2026):
    - Migration `20261212160000_zahlungsrettung`, Modul `db/src/recoveries.ts`, Regeln in `domain/src/payments/recovery.ts`, `DUNNING_REMINDER_DAYS`.
    - Anbieter: Checkout für eine neue Zahlungsart, Rechnung bezahlen (mit und ohne Fan), `payWithNewMethod` mit festen Idempotenzschlüsseln.
    - Worker: Rettung aus `invoice.payment_failed`, `payment_action_required` und dem Abo-Ereignis; gerettet mit der Buchung; beendet bei Kündigung, Fristablauf oder wenn Stripe die Rechnung aufgibt. Checkout der neuen Zahlungsart; Nachzahlung ohne Fan nach 10 Minuten, falls die Seite nichts tat; Lauf alle 15 Minuten (erste E-Mail nachholen, Erinnerung, Frist, E-Mail zum Ende).
    - E-Mails «Zahlung fehlgeschlagen», «Erinnerung», «Mitgliedschaft beendet» in de-CH und en, mit signiertem Link auf `/zahlung`.
  - Tests:
    - db, payments, config, domain und Worker grün.
    - Docker lief nicht; db- und Worker-Tests liefen gegen ein lokales Postgres 16 und Redis.
    - Nicht gelaufen sind die Tests, die ClamAV, Mailpit oder S3 brauchen; sie berühren Abschnitt 21 nicht.
  - Abdeckung (Anweisungen / Zweige):

    | Datei | Anweisungen | Zweige |
    | --- | --- | --- |
    | `db/src/recoveries.ts` | 98.8 % | 95.6 % |
    | `payments` gesamt | 99.0 % | 97.5 % |
    | `worker/src/recoveries.ts` | 97.7 % | 90.0 % |
    | `worker/src/memberships.ts` | 93.9 % | 90.1 % |

  - Teil 3 fertig (12.12.2026):
    - Über den Link ohne Anmeldung: `POST /v1/recovery-link` (Stand), `…/checkout`, `…/apply`, `…/retry`. Der Link steht im Body; je Adresse 60 Aufrufe pro Stunde, je Rettung 20 Zahlungsaktionen pro Stunde. Ein Link, der nicht für diese Rettung und diesen Creator signiert ist, findet nichts (404).
    - Angemeldet dasselbe unter `/v1/me/subscriptions/:id/recovery…`; `GET /v1/me/subscriptions` nennt Betrag, Frist und verbleibende Tage. Kündigt das Mitglied während der Rettung, endet sie mit dem Grund «gekündigt».
    - Der Stand liest die Rechnung bei Stripe: «bezahlt», sobald Stripe bezahlt meldet (gebucht wird mit dem Ereignis), «in Bearbeitung», Bestätigung der Bank, «beendet» bei annullierter Rechnung. Eine geschlossene Rettung lehnt jede Zahlung ab (409).
    - Studio-Übersicht: offene Rettungen für «Start» (Mitglied, Stufe, Betrag, Frist, verbleibende Tage; höchstens 50) und «gerettete Zahlungen» der letzten 90 Tage je Währung. Die Übersicht ist jetzt `private, no-store`, weil sie Adressen nennt. Das Segment «Zahlung offen» bei den Mitgliedern gibt es seit Abschnitt 20 (`segment=past_due`).
    - Mandantenmatrix: 9 neue Einträge (4 über den Link, 5 angemeldet).
  - Tests Teil 3:
    - `apps/api/test/recoveries.test.ts` (14 Tests), Matrix, Mitgliedschaften und Studio grün.
    - Ganze API-Suite: 667 bestanden. 4 Fehlschläge kommen nur aus der Umgebung: 2 Matrix-Proben und 2 Testdateien brauchen S3; `access-instance` braucht eine migrierte Haupt-DB und ist gegen `aera_dev` grün.
  - Abdeckung API (Anweisungen / Zweige): `src/recoveries.ts` 96.6 % / 92.7 %, `src/routes/recoveries.ts` 100 % / 100 %, `src/routes/my-memberships.ts` 97.1 % / 90.6 %.
  - Teil 4 fertig (12.12.2026):
    - Seite `/zahlung` für den Link ohne Anmeldung: Creator, Stufe, Betrag, Frist mit verbleibenden Tagen, ob der Zugang bleibt. «Zahlungsart aktualisieren» öffnet den eingebetteten Checkout (Modus `setup`), «Erneut versuchen» zahlt mit der gespeicherten Zahlungsart. Verlangt die Bank eine Bestätigung, fragt Stripe.js danach. Ergebnisse: bezahlt, unterwegs, beendet, abgelehnt. Die Seite wird nicht indexiert und nennt keinen Referrer.
    - Nach einer Zahlungsart, die die Seite verlässt (TWINT): Die Checkout-ID und der Link liegen im `sessionStorage` dieses Tabs. Zurück auf der Seite zahlt sie mit dem Checkout, löscht den Eintrag und stellt die Adresse wieder auf den Link. Tut sie es nicht, zahlt der Worker nach 10 Minuten (Teil 2).
    - Fan-Bereich «Mitgliedschaften»: Bei offener Zahlung nennt die Karte Betrag, Frist und Zugang und hat «Zahlungsart aktualisieren» und «Erneut versuchen». Beide öffnen den Dialog «Zahlung nachholen» mit denselben Schritten; danach wird die Liste neu gelesen.
    - Studio › Start: Aufgabe «Zahlung von … ist fehlgeschlagen» mit «Noch N Tage», Stufe, Betrag und «Danach endet die Mitgliedschaft.» wie in der Vorlage, vor den Aufgaben der Checkliste. «Mitglied ansehen» öffnet die Mitglied-Details. Mitglieder: Segment «Zahlung offen».
    - Die Bestätigung der Bank (`confirmWithStripe`) liegt jetzt in `components/memberships/confirm.ts` und dient beiden.
    - Texte de-CH und en (`recovery.*`, `studio.start.*`).
  - Tests Teil 4:
    - `components/recovery/model.test.ts` (14 Tests: Aufrufe über Link und angemeldet, Probleme, Rückkehr-Adresse, gemerkter Checkout).
    - Web gesamt 256 Unit-Tests grün; i18n (gleiche Schlüssel in beiden Sprachen) grün; `tsc`, ESLint und `next build` ohne Fehler.
    - Die Ansichten im Browser (390 und 1440 px, axe) prüft Teil 5 mit dem Stripe-Ersatz und echten Daten.
  - Teil 5 (12.12.2026):
    - Stripe-Ersatz: Zahlungsart, die ab einem Zeitpunkt ablehnt (mit Stripes Codes); Smart Retries nach 1, 3 und 6 Tagen auf der Uhr des Kunden, nach dem letzten das Abo gekündigt; `invoices.pay` und `void` mit Versuchen, nächstem Versuch und letztem Fehler; Checkout im Modus `setup`. Die Uhr eines Kunden kann einen Monat zurück beginnen (`/e2e/billing/behind`), damit die erste Verlängerung auf die echte Gegenwart fällt und die Zugangsprüfungen an der Rettung hängen, nicht an einer Uhr, die vorläuft.
    - Browser-Tests `apps/web/e2e/zahlungsrettung.spec.ts`: Kriterium 5 (Link ohne Anmeldung, neue Karte, Zugang ohne Unterbruch, Studio) und Ablauf der Frist (Erinnerung, Ende, Zugang weg, E-Mail). axe auf allen neuen Ansichten.
    - Benannte Vereinfachung: Der Test verschiebt die Frist in der Datenbank (Trigger für diese eine Transaktion aus) und startet den Lauf der Rettungen sofort.
    - Fotos bei 390 und 1440 px in `docs/berichte/bilder/21-zahlungsrettung/` (Spezifikation `apps/web/e2e/report/zahlungsrettung.spec.ts`), Studio neben der Vorlage.
    - Beim Vergleich gefunden und behoben: Die Aufgabe auf «Start» nennt den Betrag jetzt wie die Vorlage mit Rappen («CHF 5.00»).
    - Bei der Abdeckung gefunden und ergänzt: das Segment «Zahlung offen» in den db-Tests und eine Rettung, deren Mitglied sein Konto gelöscht hat, im Studio. API `studio.ts` bleibt bei 84.78 % der Zweige (Rückfälle für Fälle, die nicht eintreten; siehe Bericht).
    - Tests: API 711, db 389, Worker 186 bestanden, gegen Postgres und Redis ausserhalb von Docker, weil der Docker-Dienst nicht läuft und das Postgres im Container hängt. storage: 1 von 33 lokal fehlgeschlagen aus demselben Grund.

### 22. Erstattungen und Rückbuchungen
- **PRD:** Abschnitt 9 (Erstattungen, Rückbuchungen).
- **Umfang:**
  - Eine Erstattung widerruft die Berechtigung und bucht den Creator-Anteil zurück (Transfer-Rückbuchung). Bei voller Erstattung verzichtet die Plattform auf ihre Gebühr.
  - Rückbuchungen belasten den Creator-Anteil.
  - Alles als Gegenbuchung im Kontobuch.
- **Tests:**
  - Voll- und Teilerstattung.
  - Rückbuchung im Testmodus.
  - Zugriff danach weg.
  - Kontobuch ergibt null.
- **Kriterien:** **9**.
- **Plan (12.12.2026):**
  - **Neue Frage:** F-67 (wer erstattet, Teilerstattung, wer Stripes Gebühren trägt, Ablauf der Rückbuchung). Ihr Vorschlag wird gebaut; wer die Gebühren trägt, ist Konfiguration.
  - **Weiter offen:** F-26 (Stripe-Testmodus; geprüft wird gegen den Stripe-Ersatz, also auch die Rückbuchung), F-57 (Beleg), Steuerrolle und Gebührenmodell (PRD Abschnitt 2).
  - **Was die Vorlagen zeigen:** nichts zu Erstattungen. Studio › Einnahmen zeigt Erstattungen und Rückbuchungen erst in Abschnitt 23; die Übersicht A-6 für den Admin baut Abschnitt 27.
  - **Wie es bei Stripe abgebildet wird (aus Stripes Doku, 12.12.2026):**
    - Erstattung mit der Refunds-API auf den PaymentIntent der Zahlung, mit festem Idempotenzschlüssel. Endgültig ist sie erst bei `succeeded` (Ereignisse `refund.updated`, `refund.failed`, `charge.refunded`); erst dann bucht Aera. Stripe Tax senkt die Steuer selbst, auch bei Abo-Rechnungen.
    - `refund_application_fee` und `reverse_transfer` gelten nur für Destination Charges. Bei Aeras getrennten Transfers rechnet Aera die Anteile selbst und holt den Creator-Anteil mit einer Transfer-Rückbuchung zurück (Idempotenzschlüssel je Rückholung).
    - Aera trägt die Verluste der Creator-Konten (`losses_collector: application`). Eine Transfer-Rückbuchung macht ein leeres Konto deshalb negativ, statt zu scheitern. Scheitert sie trotzdem, wird verrechnet (F-67, Punkt 4).
    - Rückbuchungen: `charge.dispute.created`, `…updated`, `…funds_withdrawn`, `…funds_reinstated`, `…closed`. Ereignisse kommen nur mit IDs; der Worker liest die Rückbuchung mit ihren Saldobuchungen neu und bucht, was noch fehlt. So spielt die Reihenfolge keine Rolle. Bei einer Vorabanfrage (inquiry) zieht Stripe kein Geld ab; sie wird nur festgehalten.
  - **Teil 1, Fundament:**
    - Regeln in `domain`:
      - Anteilige Aufteilung eines erstatteten oder zurückgebuchten Betrags auf Steuer, Plattformgebühr, Zahlungsgebühr und Creator-Anteil. Gerundet wird kumuliert, damit mehrere Teilbeträge zusammen genau die volle Zahlung ergeben.
      - Buchungssätze für Erstattung, Abzug und Gebühr einer Rückbuchung, Rückgabe nach gewonnener Rückbuchung (als `reversal` des Abzugs) und Transfer-Rückbuchung.
      - Wer die Zahlungsgebühr und die Rückbuchungsgebühr trägt.
      - Was eine Erstattung oder Rückbuchung am Zugang ändert (Kauf, Trinkgeld, laufende oder ältere Periode einer Mitgliedschaft).
      - Wie offene Schulden mit dem nächsten Transfer verrechnet werden.
      - Alle Buchungssätze ergeben null.
    - Konfiguration: `REFUND_FEE_BEARER` und `DISPUTE_FEE_BEARER` (`platform` oder `creator`, Startwert `platform`).
    - Migration:
      - Tabelle `refunds`: Zahlung, Betrag, Anteile, Grund, wer erstattet hat, Stripe-ID, Stand, Buchung, Gutschrift-Nummer.
      - Tabelle `disputes`: Zahlung, Betrag, Grund, Stand, Frist für Belege, Buchungen für Abzug, Gebühr und Rückgabe.
      - Tabelle `share_recoveries`: Rückholung des Creator-Anteils je Erstattung oder Rückbuchung, mit Stand (offen, einbehalten, zurückgeholt, verrechnet, aufgehoben), Transfer-Rückbuchung und Buchung.
      - `transfers`: Stand `canceled`, einbehaltener und verrechneter Betrag; ein zweiter Transfer derselben Zahlung nur für die Rückgabe nach einer gewonnenen Rückbuchung.
      - Buchungsart `transfer_reversal`.
      - Trigger: Erstattungen zusammen höchstens die Zahlung; nur ergänzen.
    - db-Modul mit Mandantenfilter: Erstattung anlegen und abschliessen (Buchung, Zugang, Rückholung in einer Transaktion), Rückbuchung festhalten und fortschreiben, Rückholungen und Verrechnung, Zahlung mit Erstattungen und Rückbuchungen für Admin und Fan.
  - **Teil 2, Anbieter und Worker:**
    - Anbieter: Erstattung anlegen und lesen, Rückbuchung mit Saldobuchungen lesen, Transfer-Rückbuchung anlegen, Abo sofort beenden.
    - Worker:
      - Ereignisse der Erstattung buchen jede Erstattung, auch eine aus dem Stripe-Dashboard.
      - Ereignisse der Rückbuchung buchen Abzug, Gebühr und Rückgabe.
      - Danach: Zugang entziehen oder zurückgeben, Mitgliedschaft beenden, Transfer kürzen oder Anteil zurückholen.
      - Der Transferlauf verrechnet offene Schulden.
      - Bisher notiert `transfer.*` eine Transfer-Rückbuchung nur (Abschnitt 18); jetzt wird sie gegen die eigene Rückholung abgeglichen.
    - Abgleich (Abschnitt 18): Erstattungen, Rückbuchungen und Transfer-Rückbuchungen gegen Stripe.
    - E-Mails in de-CH und en: Erstattung an den Fan mit Gutschrift; Rückbuchung an den Creator.
  - **Teil 3, API:**
    - Admin (nur Rolle `admin`): Zahlung über Belegnummer finden; Zahlung mit Anteilen, Transfer, Erstattungen und Rückbuchungen; `POST …/refunds` mit Betrag und Grund, mit Idempotenzschlüssel und Eintrag im Audit-Protokoll.
    - Fan: Bibliothek und Mitgliedschaften nennen Erstattungen; Gutschrift als PDF.
    - Zugriffsprüfung: Ein entzogenes Recht (`revoked_at`) gibt keinen Zugang mehr; das gilt schon seit Abschnitt 2 und wird hier mit Erstattung und Rückbuchung geprüft.
    - Mandantenmatrix.
  - **Teil 4, Web:**
    - Admin-Bereich «Zahlungen»: suchen, Zahlung ansehen, «Erstatten» mit Betrag (voll vorbelegt), Grund und Bestätigung.
    - Fan-Bereich: «Erstattet» in der Bibliothek und bei den Belegen der Mitgliedschaften, Gutschrift herunterladen.
  - **Teil 5, Prüfung:**
    - Stripe-Ersatz: Erstattungen (auch verzögert und fehlgeschlagen), Transfer-Rückbuchungen, Rückbuchungen mit Abzug, Gebühr, Rückgabe und Ereignissen.
    - E2E:
      - Kriterium 9: Ein Kauf wird voll erstattet, der Zugang ist weg, der Creator-Anteil ist zurück, das Kontobuch ergibt null.
      - Teilerstattung: Der Zugang bleibt.
      - Mitgliedschaft voll erstattet: Sie endet.
      - Rückbuchung verloren und gewonnen.
    - Fotos bei 390 und 1440 px, axe, Bericht.
- **Stand:** fertig (13.12.2026), gegen den Stripe-Ersatz; die Prüfung im Stripe-Testmodus fehlt (F-26). Bericht: `docs/berichte/22-erstattungen.md`. Teil 1 gebaut und lokal geprüft (domain 436, config 45, db 424, Worker-Zahlungen 29 Tests bestanden). Abweichungen vom Plan oben, im Bericht begründet:
  - Ein Transfer wird nicht storniert, sondern bekommt vor dem ersten Versuch seinen festen Betrag (`send_amount`); nehmen offene Schulden alles, ist er `settled`.
  - Einbehalten und Verrechnen stehen in einer eigenen Tabelle `transfer_offsets`; eine Rückholung ist `open`, `settled` oder `lifted`. Eine Rückbuchung hat höchstens zwei Rückholungen (Anteil, Gebühr).
  - Ein gewonnener Streitfall schaltet einen Kauf mit einer neuen Berechtigung wieder frei; je Bestellung gilt höchstens eine, und eine zweite nur nach einem gewonnenen Streitfall.
  - Teil 2 gebaut (Commits `5e4da24`, `81aa84b`, `e53c14b`): Anbieter, Worker, E-Mails mit Gutschrift, Abgleich.
  - Teil 3 gebaut und lokal geprüft (13.12.2026):
    - Admin (nur Rolle `admin` mit zweitem Faktor):
      - `POST /v1/admin/payments/lookup` mit Grund und Nummer: findet die Zahlung über die Belegnummer eines Kaufs, einer Mitgliedschaftszahlung oder über die Gutschrift-Nummer. Antwort: Creator, Zahler (gelöschte Konten als gelöscht), Gegenstand, Anteile, noch erstattbarer Betrag, ob eine Rückbuchung das Geld hält, Transfers, Erstattungen, Rückbuchungen und Rückholungen. Jeder Blick steht im Audit-Protokoll, auch ein Fehlgriff (404).
      - `POST /v1/admin/creators/:creatorId/payments/:paymentId/refunds` mit Betrag, Grund (höchstens 500 Zeichen) und Idempotenzschlüssel: 201 neu, 200 bei Wiederholung; 409 `request_key_used`, 409 `disputed`, 422 `too_much`. Eintrag im Audit-Protokoll; scheitert er, wird die Erstattung storniert. Danach geht sie an den Worker; ist die Warteschlange nicht erreichbar, holt sie der Lauf für nicht gesendete Erstattungen nach.
      - Die Suche ist ein `POST`, weil der Grund im Körper steht (wie bei `accounts/lookup`).
    - Fan:
      - `GET /v1/me/orders` und `GET /v1/me/subscriptions/:id/payments` nennen je Zahlung die erfolgreichen Erstattungen (Betrag, Datum, ganz oder teilweise, Gutschrift-Nummer) und ob alles erstattet ist.
      - Gutschrift als PDF: `GET /v1/creators/:creatorId/orders/:orderId/refunds/:refundId/credit-note` (Käufer, auch der Gast-Browser mit Kaufschlüssel) und `GET /v1/me/subscriptions/:id/payments/:paymentId/refunds/:refundId/credit-note`. 404, solange die Nummer fehlt; den Titel trägt sie wie der Beleg nur, wo der Käufer den Inhalt noch sehen darf.
    - Zugriff (API-Ebene): Nach einer Teilerstattung bleibt der Beitrag offen, nach der vollen Erstattung ist er zu, und die Bibliothek nennt keinen Titel mehr. Eine Rückbuchung schliesst den Kauf, sobald Stripe das Geld abzieht; gewonnen ist er wieder offen. Das Kontobuch des Creators ergibt jedes Mal null.
    - Mandantenmatrix: die vier neuen Routen (mit `HEAD` sechs Einträge); Creator A hat dafür eine Teilerstattung mit Gutschrift.
    - Tests: API `refunds.test.ts` 12, `receipt.test.ts` 10 (3 neu), `checkout.test.ts` und `my-memberships.test.ts` 57, Matrix 255 von 257; db 470 (Abdeckung 98,3 % Zeilen, 94,5 % Zweige), domain 471. Lokal rot, weil der S3-Speicher fehlt: `library.test.ts`, `media.test.ts` und in der Matrix die beiden Proben auf Mediendateien.
    - CI für `7a8fe50`: grün (Lauf 49045847471): «Lint, types, tests» und die Browser-Tests in Chromium, Firefox und WebKit bei 390 und 1440 px. Damit sind auch die lokal roten Tests mit S3 grün.
  - Teil 4 gebaut und lokal geprüft (13.12.2026):
    - Admin-Bereich «Zahlungen» (`/admin/zahlungen`, nur Rolle `admin`; Moderation sieht ihn nicht):
      - Suche mit Beleg- oder Gutschrift-Nummer und dem Grund der Einsicht; ohne Treffer der Leerzustand «Keine Zahlung mit dieser Nummer».
      - Ansicht: Gegenstand mit Stand («Erstattet», «Teilweise erstattet», «Erstattung unterwegs», «Rückbuchung offen/gewonnen/verloren»), Seite, Zahler (Gast, gelöschtes Konto), Zeitraum einer Mitgliedschaft, Belegnummer, Zahlungsart, Zahlung bei Stripe; Betrag mit Steuer, Gebühr von Aera, Zahlungsgebühr, Anteil der Seite und noch erstattbarem Betrag; Erstattungen, Rückbuchungen, Transfers an die Seite und Rückholungen, je mit Stand und Antwort von Stripe.
      - «Erstatten»: Der Dialog ist die Bestätigung. Der Betrag ist mit allem vorbelegt, was noch erstattbar ist; er wird genau so gelesen, wie er getippt ist (mehr Nachkommastellen als die Währung werden abgelehnt, nie gerundet). Der Grund (höchstens 500 Zeichen) bleibt intern. Der Dialog sagt, was die Erstattung am Zugang ändert (F-67), und die Schaltfläche nennt den Betrag («CHF 12.00 erstatten»). Ein Anfrageschlüssel je Dialog verhindert eine doppelte Erstattung bei wiederholtem Klick. Gesperrt mit Begründung, wenn eine offene Rückbuchung das Geld hält oder alles erstattet ist.
      - Die Navigation hat jetzt sechs Bereiche; auf dem Handy gibt die Leiste unten jedem eine Spalte, lange Wörter brechen mit Trennstrich.
    - Fan-Bereich: Bibliothek › Käufe und Mitgliedschaften › Belege zeigen «Erstattet» oder «Teilweise erstattet», darunter jede Erstattung mit Betrag und Datum und «Gutschrift herunterladen» mit der Nummer (oder «Die Gutschrift wird gerade erstellt»).
    - Tests: Web-Unit-Tests 290 bestanden, davon neu 13 (Betrag lesen, Vorbelegung, Sperrgrund, Stand, Reihenfolge, Folgen für den Zugang, Pfade); i18n 11. Fotos bei 390 und 1440 px und axe folgen in Teil 5 mit den Ende-zu-Ende-Tests.
    - CI für `24fa96f` (mit Teil 4): grün (Lauf 49047731059), alle vier Jobs.
  - Teil 5 gebaut und lokal geprüft (13.12.2026):
    - Stripe-Ersatz für Erstattungen (sofort, angehalten, fehlgeschlagen, aus dem Dashboard) und Rückbuchungen (Entnahme mit Gebühr CHF 15, gewonnen, verloren), mit Stripes Ereignissen (`apps/api/test/e2e-stripe-reversals.ts`).
    - Browser-Tests `erstattungen.spec.ts` bei 390 und 1440 px, mit axe: Kriterium 9 (Kauf voll erstattet, Zugang weg, Anteil zurück, Kontobuch null), Teilerstattung mit Erstattung unterwegs, fehlgeschlagen und aus dem Dashboard, Mitgliedschaft voll erstattet, Rückbuchung verloren und gewonnen. 8 von 8 bestanden.
    - Beim Durchsehen der Fotos gefunden und behoben: Ein geplanter Transfer zeigte im Admin-Bereich den vollen Anteil, obwohl ein Teil schon einbehalten war. Die Zahlung nennt jetzt je Transfer, was Schulden einbehalten (`withheld`), und die Ansicht zeigt den Betrag, der noch gesendet wird. Tests in db, API und im Browser.
    - Tests: db 471 (Abdeckung 98,3 % Zeilen, 94,4 % Zweige), API 738 bestanden und 2 lokal rot ohne S3, payments 119, Worker-Erstattungen und -Zahlungen 66, web 290, domain 471. Fotos: 16 Bilder in `docs/berichte/bilder/22-erstattungen/`.
    - CI für `681bf96` (Teil 5): grün (Lauf 49049694082), alle vier Jobs.


### 23. Einnahmen, Auswertungen, Export
- **PRD:** ST-2 (Umsatzzahlen), ST-3, ST-5, ST-6 (Umsätze), V-8, W-3 (Umsatz je Kanal), MB-9 (Zahlen); Abschnitt 9 (monatliche Abrechnung).
- **Vorlagen:** Studio: Einnahmen, Auswertungen, Start; Übersicht nach dem Livegang.
- **Umfang:**
  - Je Zahlung Brutto, Zahlungsgebühr, Plattformgebühr und Netto.
  - Saldo und Auszahlungen.
  - Wiederkehrender Monatsumsatz; Umsatz je Erlösart und Beitrag.
  - Kündigungsrate, gerettete Zahlungen (Daten und Abfrage aus Abschnitt 21), Herkunft.
  - Auswertung je Beitrag.
  - Export für die Buchhaltung.
  - Vollständiger Export (Mitglieder, Inhalte, Umsätze).
  - Monatliche Abrechnung als PDF.
  - Tagesverdichtung in `analytics_daily` durch den Worker.
  - **Aus Abschnitt 11:** «Umsatz diesen Monat» und «Neue Mitglieder» in der Übersicht nach dem Livegang zeigen bis hier «–».
  - **Aus Abschnitt 19:** Die Nachricht zum Trinkgeld ist gespeichert, aber noch nirgends zu sehen. Das Team des Creators sieht sie in den Einnahmen beim Trinkgeld (F-58); die Kontolöschung leert sie schon.
- **Tests:**
  - Zahlen gegen das Kontobuch abgeglichen.
  - Export vollständig gegen die Datenbank geprüft.
  - Mandantenmatrix; axe; Fotos.
- **Kriterien:** **8, 14**.
- **Plan (13.12.2026):**
  - **Neue Fragen:**
    - F-70 (Währungen, Zeitraum, Saldo, Kennzahlen, Spalten des Exports) und F-71 (monatliche Abrechnung): Ihr Vorschlag wird gebaut.
    - F-72 (Aufrufe je Beitrag und Kaufquote, V-8): Bis zur Antwort wird nichts gezählt.
  - **Weiter offen:**
    - F-48 (Herkunft, W-3): Die Karte «Herkunft der Mitglieder» und der Umsatz je Kanal fehlen bis zur Antwort.
    - F-26 (Stripe-Testmodus): Geprüft wird gegen den Stripe-Ersatz.
    - F-56 und F-57 (Steuer, Beleg), Steuerrolle (PRD Abschnitt 2).
  - **Was die Vorlage zeigt:**
    - Studio › Start: vier Kennzahlen und «Letzte Zahlungen».
    - Studio › Einnahmen: Saldo, Nächste Auszahlung, Netto im Monat, Tabelle «Zahlungen» mit Chips nach Art und den neuesten 40, Export.
    - Studio › Auswertungen: drei Kennzahlen, Säulendiagramm mit «Als Tabelle», «Umsatz nach Erlösart», «Herkunft der Mitglieder», «Umsatz je Beitrag».
    - Einstellungen › Daten: «Zahlungen exportieren».
    - Die Abrechnung zeigt keine Vorlage (F-71).
  - **Grundsätze:**
    - Alle Geldzahlen kommen aus dem Kontobuch (`ledger_entries`), die Mitgliederzahlen aus `subscription_payments` und `subscription_cancellations`.
    - Eine Buchung zählt am Tag, an dem Aera sie gebucht hat, in Zürcher Zeit (F-70, Punkt 2). Abgeschlossene Tage und Monate ändern sich nie mehr.
    - `analytics_daily` ist eine Verdichtung, keine Quelle. Fehlt ein Tag, rechnet die API ihn aus dem Kontobuch; ein Test prüft, dass beide gleich sind.
  - **Teil 1, Fundament:**
    - Regeln in `domain`:
      - Umrechnung in die Hauptwährung mit den EZB-Kursen, in Ganzzahlen, kaufmännisch gerundet.
      - Zahlen einer Buchung (Brutto, Steuer, Zahlungsgebühr, Plattformgebühr, Netto) für jede Buchungsart.
      - Wiederkehrender Monatsumsatz (Jahresabo mit einem Zwölftel, einmal gerundet) und Kündigungsrate.
      - Tages- und Monatsgrenzen in Zürcher Zeit.
    - Migration:
      - Tabelle `analytics_daily` je Creator, Tag und Währung: Brutto je Erlösart, Zahl der Zahlungen, Erstattungen, Rückbuchungen, Steuer, Gebühren, Netto, Überweisungen, zahlende Mitglieder und wiederkehrender Monatsumsatz am Tagesende, neue Mitglieder, Kündigungen, gerettete Zahlungen.
      - Tabelle `monthly_statements`: welche Abrechnung bereit ist und wann die E-Mail ging.
    - db-Modul `income` mit Mandantenfilter:
      - Buchungen eines Zeitraums mit Zahlen, Fan, Gegenstand, Belegnummer, Trinkgeld-Nachricht (F-58) und Stand (gerettet, erstattet, Rückbuchung).
      - Fehlgeschlagene Rechnungen aus der Zahlungsrettung als eigene Zeilen.
      - Summen eines Zeitraums aus dem Kontobuch; Tag verdichten und lesen.
      - Wiederkehrender Monatsumsatz an einem Zeitpunkt, Kündigungen, Umsatz je Beitrag.
      - Anteil, der noch bei Aera liegt.
      - Zeilen für Export und Abrechnung.
  - **Teil 2, Anbieter, Worker, Abrechnung:**
    - Anbieter: Stand des Stripe-Kontos des Creators (verfügbar und ausstehend, je Währung), im Stripe-Anbieter und im Ersatz.
    - Worker: Auftrag «Tag verdichten» je Creator, der fehlende Tage seit der ersten Zahlung nachholt.
    - Cron: Verdichtung täglich nach Mitternacht; am 1. des Monats die Abrechnungen des Vormonats bereitstellen und die E-Mail einreihen, je Creator und Monat genau einmal.
    - Abrechnung als PDF (de-CH und en), aus dem Kontobuch erzeugt.
    - E-Mail «Deine Abrechnung ist bereit» in de-CH und en.
  - **Teil 3, API** (Team des Creators; Exporte und Abrechnung mit zweitem Faktor und Audit-Protokoll):
    - Studio-Übersicht: Umsatz heute und im Monat, die letzten 5 Zahlungen. Dieselben Zahlen für die Übersicht nach dem Livegang (MB-9, Abschnitt 11).
    - `GET …/income`: Netto im Monat, Anteil bei Aera, Zahlungen nach Art (die neuesten 40, dazu die Gesamtzahl) und die bereiten Abrechnungen.
    - `GET …/income/balance`: Stand des Stripe-Kontos, getrennt, damit Einnahmen nicht auf Stripe warten.
    - `GET …/insights`: Monatsumsatz heute und am Ende der letzten sechs Monate, zahlende Mitglieder, Kündigungsrate, gerettete Zahlungen, Umsatz nach Erlösart (30 Tage), Umsatz je Beitrag.
    - `GET …/exports/payments.csv` (Monat, Jahr oder alles) und `GET …/statements/:month` (PDF).
    - Mandantenmatrix für alle neuen Routen.
  - **Teil 4, Web:**
    - Start: Kennzahlen und «Letzte Zahlungen» mit «Alle Einnahmen».
    - Einnahmen:
      - Band ohne Auszahlung; Kennzahlen.
      - Tabelle mit Chips, Badges «Fehlgeschlagen», «Gerettet», «Erstattet», «Rückbuchung» und Trinkgeld-Nachricht.
      - Spalte «Steuer» nur, wenn eine Zeile Steuer hat (Abweichung von der Vorlage, sonst gehen die Spalten nicht auf).
      - «Zahlungen exportieren»; Karte «Abrechnungen».
    - Auswertungen: Kennzahlen, Säulendiagramm mit «Als Tabelle», «Umsatz nach Erlösart», «Umsatz je Beitrag»; Fussnote zur Umrechnung.
    - Einstellungen › Daten: «Zahlungen exportieren». Mein Bereich: Zahlen der Übersicht nach dem Livegang.
  - **Teil 5, Prüfung:**
    - Unit-Tests:
      - Jede Kennzahl gegen das Kontobuch.
      - Verdichtung gleich der Rechnung aus dem Kontobuch.
      - Export vollständig gegen die Datenbank: jede Buchung genau einmal, Summen gleich.
      - Abrechnung gegen das Kontobuch.
    - E2E gegen den Stripe-Ersatz:
      - Kriterium 8: Käufe, Mitgliedschaft, Teilerstattung. Das Studio zeigt je Zahlung Brutto, Gebühren und Netto wie das Kontobuch, und jede Zahlung ergibt null.
      - Kriterium 14: Mitglieder, Inhalte und Zahlungen werden exportiert und gegen die Datenbank geprüft.
    - Fotos bei 390 und 1440 px, axe, Bericht.
- **Stand:** fertig (13.12.2026), gegen den Stripe-Ersatz; die Prüfung im Stripe-Testmodus fehlt (F-26). Bericht: `docs/berichte/23-einnahmen.md`. Kriterien 8 und 14 belegt durch `apps/web/e2e/einnahmen.spec.ts`.
  - **Teil 1 gebaut (13.12.2026):**
    - `domain`: Zahlen einer Buchung für alle Buchungsarten, Umrechnung mit den EZB-Kursen, wiederkehrender Monatsumsatz, Kündigungsrate, Tages- und Monatsgrenzen in Zürcher Zeit (`startOfDayIn`).
    - Migration `20261213013201_einnahmen` mit `analytics_daily`, `analytics_progress` (bis zu welchem Tag verdichtet ist), `monthly_statements` und zwei Indizes für Abfragen nach Zeitraum.
    - db-Modul `income`: Buchungen mit Zahlen, Fan, Gegenstand, Beleg- oder Gutschrift-Nummer, Trinkgeld-Nachricht und Stand; offene und verlorene Rechnungen; Summen; Monatsumsatz an einem Zeitpunkt; neue Mitglieder; Kündigungen; Umsatz je Beitrag; Anteil bei Aera; Tag verdichten und lesen.
  - **Abweichungen vom Plan:**
    - Kündigungen und gerettete Zahlungen stehen nicht in `analytics_daily`. Sie werden bei jedem Abruf gerechnet, weil sich «nicht zurückgenommen» und «gerettet» nachträglich ändern können.
    - F-70 ist ergänzt: Punkt 7 regelt Stufenwechsel und Rückbuchung, Punkt 11 die neuen Mitglieder.
  - **Tests:**
    - domain: 488 bestanden.
    - db: 484 bestanden, davon 13 in `income.test.ts`. Abdeckung db 98,0 % der Anweisungen und 94,7 % der Verzweigungen; `income.ts` 100 % der Zeilen und 98,7 % der Verzweigungen.
    - Typen in allen Paketen fehlerfrei.
  - **CI für Teil 1:**
    - `420746c`: **rot**. Die Architekturprüfung «Eigenes SQL nur, wo es geprüft ist» fand 18 Abfragen in `packages/db/src/income.ts` ohne Freigabe; 778 von 779 Tests bestanden, E2E übersprungen.
    - `3a62e5c`: Freigabe mit Begründung in `architecture.test.ts` ergänzt. **Grün** (Lauf 49054015014): «Lint, types, tests» sowie E2E in Chromium, WebKit und Firefox bei 390 und 1440 px bestanden.
  - **Teil 2 gebaut (13.12.2026):**
    - Anbieter: `retrieveBalance` liest den Stand des Stripe-Kontos des Creators, verfügbar und ausstehend, je Währung. Im Stripe-Anbieter über `balance.retrieve` für das verbundene Konto, im Ersatz aus Transfers, Transfer-Rückbuchungen und Auszahlungen.
    - Worker, Warteschlange `income`, mit zwei stündlichen Zeitplänen:
      - «Verdichten»: sucht seitenweise die Creator, deren Verdichtung hinter dem letzten abgeschlossenen Tag liegt (Tagesende plus 10 Minuten), und reiht je Creator und Zieltag einen Auftrag ein. Ein Auftrag holt bis zu 400 Tage nach.
      - «Abrechnungen»: stellt ab dem 1. um 6 Uhr Zürcher Zeit die Abrechnungen des Vormonats bereit. Danach reiht er für jede bereite Abrechnung genau eine E-Mail an die Person ein, der die Seite gehört, und hält das fest.
    - Abrechnung als PDF (`apps/api/src/statement.ts`, de-CH und en), aus dem Kontobuch:
      - Absender wie auf den Belegen, Seite, Zeitraum, «Bereit seit».
      - Je Währung: Zahlungen mit Brutto je Erlösart, Erstattungen, Rückbuchungen, Steuer, Zahlungsgebühren, Plattformgebühr, «Dein Anteil», «Überwiesen auf dein Stripe-Konto».
      - Alle Buchungen des Monats mit Datum, Beleg, Art, Brutto, Steuer und Gebühren, Anteil; ohne Adresse oder Nachricht eines Fans. Auf jeder Seite wiederholt sich der Tabellenkopf; unten stehen Seitenzahlen.
      - Hinweise zum Buchungstag, zu den Auszahlungen und zur Mehrwertsteuer.
      - Für denselben Monat ist die Datei immer gleich.
    - E-Mail «Deine Abrechnung ist bereit» in de-CH und en, mit Link zu den Einnahmen.
    - Schrift und PDF-Sammeln teilen sich Beleg, Gutschrift und Abrechnung (`registerFonts`, `collect` in `receipt.ts`).
  - **Abweichungen vom Plan (Teil 2):**
    - Statt eines täglichen Cron-Laufs laufen Verdichtung und Abrechnungen als stündliche Zeitpläne im Worker. Ein verpasster Lauf (Ausfall, Neustart) wird beim nächsten nachgeholt; die Auftrags-ID verhindert doppelte Aufträge.
    - Abrechnungen werden für den fälligen Monat und die zwei Monate davor bereitgestellt, damit ein Ausfall am Monatsanfang nichts verliert.
    - Ist das Konto der Person, der die Seite gehört, gelöscht, oder hat der Creator keine Seite, gilt die E-Mail als erledigt und wird nicht nachgeschickt. Die Abrechnung bleibt bereit.
    - Die Abrechnung wird nicht gespeichert, sondern bei jedem Abruf aus dem Kontobuch erzeugt. Abgeschlossene Monate ändern sich nicht (F-70, Punkt 2).
  - **Tests Teil 2 (lokal; Docker ist aus, darum fehlen S3, ClamAV und Mailpit):**
    - domain 491 bestanden; i18n 11 bestanden; payments 120 bestanden, 2 übersprungen (Stripe-Sandbox), `stripe.ts` 99,0 % der Zeilen.
    - db 487 bestanden, Abdeckung 97,8 % der Anweisungen und 94,6 % der Verzweigungen; `income.ts` 100 % der Zeilen und 98,8 % der Verzweigungen. Neu geprüft: die Zeilen der Abrechnung ergeben zusammen den Anteil.
    - Worker: 9 neue Tests für Verdichtung, Abrechnungen, E-Mails und Zeitpläne; `income.ts` 98,9 % der Zeilen und 92,6 % der Verzweigungen. Insgesamt 200 bestanden, **5 fehlgeschlagen** (3 ClamAV, 2 Mailpit), 39 übersprungen (S3).
    - API: 8 neue Tests für die Abrechnung (Texte de-CH und en, PDF, mehrere Seiten, seitenweises Lesen), `statement.ts` 100 % der Zeilen. Insgesamt 746 bestanden, **2 fehlgeschlagen** und 3 Testdateien abgebrochen, alle wegen des fehlenden S3-Speichers; 39 übersprungen. Architekturprüfung grün.
    - E-Mail: 81 bestanden, **3 fehlgeschlagen** (SMTP über Mailpit).
    - Cron: 12 bestanden, 3 Testdateien abgebrochen (S3), 23 übersprungen.
    - Typen (alle Pakete und Web) und ESLint fehlerfrei. Die Abrechnung wurde gerendert und angesehen (drei Seiten mit 70 Buchungen in CHF und EUR).
  - **CI für Teil 2:**
    - `2a94470`: **Grün** (Lauf 49056466460): «Lint, types, tests» sowie E2E in Chromium, WebKit und Firefox bei 390 und 1440 px bestanden.
  - **Teil 3 gebaut (13.12.2026):**
    - Modul `apps/api/src/income.ts`:
      - Summen über mehrere Währungen in der Hauptwährung der Seite. Jeder Tag wird mit dem EZB-Kurs dieses Tages umgerechnet (F-70, Punkt 1). Die Antwort sagt, ob umgerechnet wurde und für welche Währungen ein Kurs fehlte.
      - Tage, die der Worker verdichtet hat, kommen aus `analytics_daily`. Die übrigen Tage, heute immer, werden Tag für Tag aus dem Kontobuch gerechnet.
      - Beträge gehen als Ganzzahl hinaus; über 2^53 wird abgelehnt statt gerundet.
    - Studio-Übersicht: Umsatz heute und im Monat (brutto), neue Mitglieder im Monat, die letzten 5 Zahlungen. Die Übersicht nach dem Livegang zeigt «Umsatz diesen Monat» und «Neue Mitglieder», sobald die Seite live ist; vorher keine Zahlen.
    - `GET …/income?kind=`:
      - Netto im Monat und der Anteil bei Aera je Währung, die Hauptwährung zuerst.
      - Die neuesten 40 Buchungen, nach Erlösart gefiltert, mit der Gesamtzahl je Art.
      - Fehlgeschlagene Rechnungen und die bereiten Abrechnungen.
    - `GET …/income/balance`: der Anteil bei Aera und der Stand des Stripe-Kontos (verfügbar und ausstehend). Ohne Konto heisst der Stand `no_account`, ohne Stripe `unavailable`. Antwortet Stripe nicht, ist der Stand `unreachable` und wird protokolliert; der Anteil bei Aera bleibt sichtbar.
    - `GET …/insights`:
      - Wiederkehrender Monatsumsatz heute und am Ende der letzten fünf Monate (sechs Säulen), zahlende Mitglieder.
      - Kündigungsrate über 30 Tage, gerettete Zahlungen der letzten 90 Tage.
      - Umsatz nach Erlösart über 30 Tage, Umsatz je Beitrag; beides absteigend.
    - `GET …/exports/payments.csv?period=all|JJJJ|JJJJ-MM&locale=` (zweiter Faktor, Audit «Zahlungen exportiert (Zeitraum)»): eine Zeile je Buchung des Kontobuchs, älteste zuerst, je in ihrer Währung. 14 Spalten: gebucht am, bezahlt am, Beleg, Art, Fan, Gegenstand, Währung, Brutto, Steuer, Zahlungsgebühr, Plattformgebühr, Anteil, Zahlungsart, Kennung bei Stripe. Gelöschte Konten stehen als «Gelöschtes Konto».
    - `GET …/statements/:month?locale=` (zweiter Faktor, Audit «Abrechnung geladen»): das PDF aus Teil 2, nur für bereite Monate.
    - Alle Routen mit `cache-control: private, no-store`. Mandantenmatrix um die fünf Routen (je GET und HEAD) ergänzt. Creator A hat dort jetzt eine bereite Abrechnung, damit die Prüfung auf echte Daten zielt.
  - **Abweichungen vom Plan (Teil 3):**
    - «Neue Mitglieder» in Start und Übersicht nach dem Livegang kommen jetzt aus den Mitgliedschaftszahlungen des Monats (F-70, Punkt 11). Das bisherige Feld `members.joinedThisMonth` bleibt, bis das Web in Teil 4 umgestellt ist.
    - CSV: Eine einfache negative Zahl bekommt kein vorangestelltes Apostroph mehr, damit Tabellenprogramme mit ihr rechnen. Der Schutz vor Formeln bleibt für alles andere.
    - Umsatz je Beitrag zählt über die ganze Zeit, nicht nur über 30 Tage; die Vorlage nennt keinen Zeitraum.
    - Der Mandantentest erlaubt mehr Anmeldungen je Stunde (10 000 statt 1 000). Mit den neuen Einträgen schlug sonst die eigene Grenze des Tests an.
  - **Tests Teil 3 (lokal; Docker ist aus, darum fehlen S3, ClamAV und Mailpit):**
    - API, 13 neue Tests gegen die Datenbank in `income.test.ts`. Jede Zahl ist gegen das Kontobuch abgeglichen; verdichtete Tage ergeben dasselbe wie live gerechnete. Dazu 19 Unit-Tests in `income-units.test.ts` für Randfälle (Tage, Kurse, seitenweises Lesen, Zeiträume, Dateinamen, leere CSV-Zellen).
    - Abdeckung der neuen Dateien: 98,7 % der Anweisungen, 100 % der Zeilen und 94,9 % der Verzweigungen. Einzeln: `income.ts` 92,1 %, `payments-export.ts` 100 %, `routes/income.ts` 91,7 % der Verzweigungen.
    - API gesamt: 788 bestanden, **2 fehlgeschlagen** (Mandantenmatrix für Mediendateien) und 2 Testdateien abgebrochen (`library`, `media`), alle wegen des fehlenden S3-Speichers; 39 übersprungen. Architekturprüfung grün.
    - db 488 bestanden, Abdeckung 98,0 % der Anweisungen und 94,6 % der Verzweigungen. domain 491 bestanden, i18n 11 bestanden.
    - Typen (alle Pakete und Web) und ESLint fehlerfrei.
  - **CI für Teil 3:**
    - `df8ddb7`: **Grün** (Lauf 49058484791): «Lint, types, tests» sowie E2E in Chromium, WebKit und Firefox bei 390 und 1440 px bestanden. Mit S3, ClamAV und Mailpit liefen dort auch die Tests, die lokal fehlen.
  - **Teil 4 gebaut (13.12.2026):**
    - Start:
      - Kennzahlen «Umsatz heute», «Umsatz im {Monat}» und «Neue Mitglieder» aus dem Kontobuch, in der Hauptwährung, mit Fussnote zur Umrechnung.
      - Karte «Letzte Zahlungen» mit den neuesten 5 Zahlungen und «Alle Einnahmen».
    - Einnahmen:
      - Kennzahlen: Saldo, getrennt geladen (Anteil bei Aera und Stripe, weitere Währungen klein darunter, Hinweis, wenn Stripe nicht antwortet), «Netto im {Monat}» und «Nächste Auszahlung».
      - Tabelle mit Chips je Erlösart (nur Arten mit Buchungen, mit Anzahl). Die Ansicht bleibt stehen, während der nächste Filter lädt.
      - Zeilen für Zahlungen, Erstattungen, Rückbuchungen, deren Gebühren und Rückgaben sowie fehlgeschlagene Rechnungen.
      - Badges «Fehlgeschlagen», «Gerettet», «Erstattet», «Teilweise erstattet», «Rückbuchung».
      - Gebucht und bezahlt: Weicht der Tag ab, steht «bezahlt am …» darunter (F-70, Punkt 2).
      - Fussnote, wenn mehr als 40 Buchungen bestehen.
      - Dialog je Zahlung: Brutto, Steuer, Zahlungs- und Plattformgebühr, «Netto für dich», Stand von Erstattung und Rückbuchung, Belegnummer, Zahlungsart, Trinkgeld-Nachricht.
      - «Zahlungen exportieren» im Kopf.
      - Karte «Abrechnungen» mit «PDF laden» je bereitem Monat. Ohne zweiten Faktor erscheint ein Hinweis.
    - Auswertungen:
      - Kennzahlen: wiederkehrender Monatsumsatz, Kündigungsrate, gerettete Zahlungen.
      - Säulendiagramm über sechs Monate: Teilstriche nach der Skala der Vorlage, Tooltip bei Zeiger und Fokus, «Als Tabelle».
      - «Umsatz nach Erlösart» als Balken mit Anteil.
      - «Umsatz je Beitrag».
      - Ohne Zahlungen der Leerzustand der Vorlage, ohne Abruf.
    - Einstellungen › Daten: «Zahlungen exportieren» zwischen Mitgliedern und Inhalten. Ohne Zahlungen bzw. Mitglieder sagt ein Hinweis das, statt eine leere Datei zu laden. Jeder Download-Link hat einen eigenen Namen für Screenreader («CSV laden: Zahlungen exportieren»).
    - Mein Bereich: Die Übersicht nach dem Livegang zeigt «Umsatz diesen Monat» und «Neue Mitglieder» aus dem Kontobuch.
    - Bauteile `Head`, `None`, `Kpi` und `ExportLink` liegen jetzt in `studio/parts.tsx`. Die reinen Helfer stehen in `studio/income.ts`.
  - **Abweichungen von der Vorlage (Teil 4):**
    - Spalte «Steuer» nur, wenn eine Zeile Steuer hat (wie geplant).
    - Im Dialog steht die Plattformgebühr ohne Prozentsatz und ohne den Satz zur Beispielgebühr. Der Satz ist nach PRD Abschnitt 2 offen.
    - Prozente nach der Sprache formatiert («3.7%» in de-CH, wie `Intl` es tut), statt «3,7 %» wie in der Vorlage.
    - Teilstriche des Diagramms mit bis zu zwei Nachkommastellen, damit kleine Beträge nicht dreimal «0» zeigen.
    - Monat in Screenreader-Text und Tabelle «Als Tabelle» lang mit Jahr, damit sechs Monate über einen Jahreswechsel eindeutig sind.
    - Der Export im Web lädt immer alle Zahlungen. Die API kann auch Monat und Jahr; die Vorlage hat dafür keine Auswahl.
    - Karte «Abrechnungen» ist neu (F-71); die Vorlage hat sie nicht.
    - Das Feld `members.joinedThisMonth` ist aus der Studio-Antwort entfernt; «Neue Mitglieder» kommt nur noch aus den Zahlungen (F-70, Punkt 11).
    - Die Karte «Herkunft der Mitglieder» fehlt, bis F-48 beantwortet ist.
  - **Tests Teil 4 (lokal):**
    - Web: 26 neue Unit-Tests in `studio/income.test.ts`, dazu einer in `studio/model.test.ts` (Geld, Fussnote, Saldo, Liste mit Filter und Grenze 40, Art und Badge einer Buchung, Tage in Zürich, Skala des Diagramms auch für JPY, Anteile, Pfade). Web gesamt 28 Dateien, 316 Tests bestanden.
    - API: `studio.test.ts`, `launch.test.ts` und `income.test.ts` 50 bestanden. i18n 11 bestanden.
    - E2E Chromium 1440: `studio`, `veroeffentlichen`, `mitgliedschaften`, `zahlungsrettung`, `auszahlung`, `auslaufen` und `konto-loeschen` bestanden (24 Tests). Neu geprüft: «Umsatz heute» zeigt CHF 0.00, die Übersicht nach dem Livegang CHF 0.00 und 0, und der Zahlungsexport ohne Zahlungen zeigt den Hinweis.
    - E2E Chromium 390: `studio` und `veroeffentlichen` bestanden. In `mein-bereich` **2 fehlgeschlagen** (Bilder und Datei hochladen), weil lokal kein S3-Speicher läuft.
    - Typen und ESLint (Web und API) fehlerfrei.
    - Die Ansichten mit echten Zahlungen (Fotos 390 und 1440 px, axe) prüft Teil 5.
  - **CI für Teil 4:**
    - `1fd6486`: **Grün** (Lauf 49060814000): «Lint, types, tests» sowie E2E in Chromium, WebKit und Firefox bei 390 und 1440 px bestanden.
  - **Teil 5 gebaut (13.12.2026):**
    - Browser-Test `apps/web/e2e/einnahmen.spec.ts` (390 und 1440 px) gegen den Stripe-Ersatz: zwei Käufe, eine Mitgliedschaft, eine Teilerstattung aus dem Stripe-Dashboard.
      - Kriterium 8: Jede Buchung im Kontobuch ergibt null. Jede Zelle der Tabelle «Zahlungen» und der Dialog stimmen mit der Buchung überein. Start, Netto im Monat, Saldo und Auswertungen stimmen mit dem Kontobuch.
      - Kriterium 14: `payments.csv` hat jede Buchung genau einmal, in der Reihenfolge und mit den Beträgen des Kontobuchs, die Summen stimmen. Mitglieder-CSV und Inhalte-JSON stimmen mit der Datenbank.
      - axe auf Start, Einnahmen, Dialog und Auswertungen.
    - Fotos `docs/berichte/bilder/23-einnahmen/` (Vorlage mit Beispieldaten neben Aera).
    - Korrekturen:
      - Fokus kehrt nach «Schliessen» zur Zeile zurück.
      - `.onlyS` und `.hideS` mit `!important` wie in der Vorlage.
      - Datum ohne Umbruch.
      - Der Stripe-Ersatz kennt `GET /v1/balance`.
  - **Tests Teil 5 (lokal):**
    - `einnahmen.spec.ts` zuerst **fehlgeschlagen** (Fokus, zwei Schaltflächen «Schliessen»), dann bestanden. Nach den Korrekturen `einnahmen`, `studio` und `auszahlung` bei 390 und 1440 px: 16 von 16 bestanden.
    - Fotos 2 von 2 bestanden. Web 316 von 316 bestanden; Typen und ESLint fehlerfrei.
  - **CI für Teil 5:**
    - `099d536` und `7fb1ff4`: **Grün** (Lauf 49062849945 auf `7fb1ff4`): «Lint, types, tests» sowie E2E in Chromium, WebKit und Firefox bei 390 und 1440 px bestanden.

### 24. Postfach und bezahlte Nachrichten
- **PRD:** D-1 bis D-4; Abschnitt 2 (unter 18); Abschnitt 9 (Transfer nach Lieferung).
- **Vorlagen:** Studio, Bereich «Community» (Postfach). Für die Fan-Seite gibt es keine eigene Vorlage (F-06).
- **Umfang:**
  - Postfach über WebSocket; der Creator legt fest, wer schreiben darf.
  - Bezahlte Nachricht mit Antwortfrist; Frist und Preis sind einstellbar (F-11).
  - Transfer erst nach der Antwort; ohne Antwort erstattet der Cron automatisch und vollständig.
  - Bezahlter Anhang.
  - Filter, Vorlagen, Schnellantworten.
  - Unter 18 ist alles Bezahlte gesperrt.
- **Tests:**
  - Frist läuft ab, dann folgt eine Erstattung im Testmodus mit Gegenbuchung.
  - Antwort innert Frist löst den Transfer aus.
  - Unter-18-Sperre.
  - Mandantenmatrix.
- **Kriterien:** **7**.
- **Plan (13.12.2026):**
  - **Fragen:**
    - F-73 neu (wer schreiben darf, was eine Antwort ist, bezahlte Anhänge, Filter, Vorlagen, E-Mails, Sperren und Melden): Der Vorschlag wird gebaut.
    - F-11 (Preis und Frist): Der Vorschlag wird gebaut, mit Startwerten aus der Konfiguration; jeder Creator stellt Preis und Frist selbst ein.
    - F-26 (Stripe-Testmodus): Geprüft wird gegen den Stripe-Ersatz.
  - **Was die Vorlage zeigt:**
    - Studio › Community: Karte «Postfach» mit Fan, «CHF 5.00 bezahlt», «Noch N Std.» oder «Beantwortet», Text und Antwortfeld. Leerzustand «Noch keine Nachrichten».
    - Studio › Start: Aufgabe «N bezahlte Nachrichten beantworten» mit «Noch N Std.» und «Postfach öffnen».
    - Seite: «Nachricht schreiben» bei eingeschaltetem Postfach.
    - Unter 18 ist das Postfach geschlossen (seit Abschnitt 5). Damit gilt die Sperre für alles Bezahlte im Postfach.
    - Für Fans gibt es keine Vorlage (F-06).
  - **Grundsätze:**
    - Wer eine Unterhaltung sehen, in ihr schreiben oder einen Anhang öffnen darf, entscheidet `@aera/access`, auch für WebSocket und Medien-Links.
    - Eine bezahlte Nachricht ist eine Bestellung wie ein Einzelkauf, nur ohne Berechtigung. Ihr Transfer wird erst mit der Antwort angesetzt.
    - Die Erstattung bei Fristablauf läuft über `requestRefund` mit Herkunft `automatic` (Abschnitt 22). Sie ist voll, und es wird nichts zurückgeholt, weil der Creator nichts bekommen hat.
    - Antwort und Fristablauf schliessen sich in der Datenbank aus: Wer die Zeile zuerst sperrt, gewinnt.
  - **Teil 1, Fundament:**
    - Regeln in `domain` (`inbox`):
      - Wer schreiben darf, nach Einstellung und Mitgliedschaft: kostenlos, gegen Bezahlung oder gar nicht.
      - Grenzen für Text, Preis (wie beim Einzelkauf), Frist und Vorlagen.
      - Stand einer bezahlten Nachricht (wartet auf Zahlung, offen, beantwortet, erstattet), Fälligkeit, «Frist läuft ab», Erinnerung.
      - Welche Nachrichten eine Antwort beantwortet; wann ihr Transfer fällig ist.
      - Filter.
    - Konfiguration: Grenzen der Frist und Vorlauf der Erinnerung, zu den bestehenden Startwerten für Preis und Frist.
    - Migration:
      - `inbox_settings`, `conversations`, `messages` (bezahlt mit Bestellung, Frist und Stand), `message_attachments`, `reply_templates`, `inbox_blocks`.
      - Neue Werte: Bestellarten `message` und `attachment`, Ressource `attachment`, Meldeziel `message`, Benachrichtigungsarten.
      - Prüfungen und Trigger: Nachrichten nur ergänzen; ein Stand geht nur vorwärts; der Text verschwindet nur mit dem Konto.
    - db-Modul `inbox`, jede Abfrage mit `creator_id`:
      - Unterhaltungen mit Filter und Cursor; Nachrichten lesen.
      - Schreiben, kostenlos oder als bezahlte Nachricht, die auf die Zahlung wartet.
      - Antworten: in einer Transaktion die offenen bezahlten Nachrichten beantworten und ihre Transfers ansetzen.
      - Fällige Fristen holen; Einstellungen, Vorlagen und Sperren.
  - **Teil 2, Zahlung, Zugriff, Worker, E-Mails:**
    - Checkout für Nachricht und Anhang. Nach der Zahlung ist die Nachricht offen, und die Frist läuft; ein bezahlter Anhang bekommt eine Berechtigung.
    - Erstattungen und Rückbuchungen kennen beide Arten (Folgen für den Zugang, Rückholung).
    - `@aera/access`: Zugang zu Unterhaltung und Anhang, Recht zu schreiben.
    - Worker: Fristen prüfen und erstatten, Erinnerungen.
    - E-Mails: neue bezahlte Nachricht, Erinnerung, Antwort an den Fan, kostenlose Nachricht (gebündelt), in de-CH und en.
    - Echtzeit über Redis (`aera:inbox:changed`).
  - **Teil 3, API:**
    - Fan: eigene Unterhaltungen, schreiben (kostenlos oder mit Checkout), Unterhaltung lesen, Echtzeit.
    - Studio: Postfach mit Filter, Unterhaltung, Antworten mit Anhang, Einstellungen, Vorlagen, Sperren, Echtzeit, die Aufgabe für «Start».
    - Melden einer Nachricht oder eines Anhangs.
    - Mandantenmatrix für alle neuen Routen.
  - **Teil 4, Web:**
    - Studio › Community nach Vorlage, mit Filtern, Unterhaltung, Vorlagen und Schnellantworten, Anhängen und Einstellungen. Studio › Start mit der Aufgabe.
    - Seite: «Nachricht schreiben» mit Dialog und Embedded Checkout.
    - Konto › Postfach mit Unterhaltungen, Anhängen und Freischalten. Konto › Benachrichtigungen mit den neuen Arten.
  - **Teil 5, Prüfung:**
    - Unit- und Datenbanktests für Regeln, Stand, Wettlauf von Antwort und Frist, Buchungen.
    - E2E gegen den Stripe-Ersatz:
      - Kriterium 7: Frist läuft ab, volle Erstattung mit Gegenbuchung und Gutschrift.
      - Antwort innert Frist setzt den Transfer an.
      - Nur Mitglieder.
      - Bezahlter Anhang.
      - Sperre unter 18.
    - Fotos 390 und 1440 px, axe, Bericht.
- **Stand:** fertig (13.12.2026), gegen den Stripe-Ersatz; die Prüfung im Stripe-Testmodus fehlt (F-26). Bericht: `docs/berichte/24-postfach.md`. Kriterium 7 belegt durch `apps/web/e2e/postfach.spec.ts`. Der Browser-Test für den bezahlten Anhang braucht S3 und läuft nur in der CI. CI für Teil 5 (`02e5987`) rot wegen eines Wettlaufs bei Erstattungen aus Abschnitt 22, behoben in `deec57f`; der Lauf auf `0a1e5a2` ist grün, mit allen Browser-Tests (auch dem Anhang mit S3).
  - **Teil 1 gebaut (13.12.2026):**
    - `domain` (`inbox`):
      - Wer schreiben darf (F-73, Punkt 1): alle Fans gegen Bezahlung (Startwert), Mitglieder kostenlos und alle anderen gegen Bezahlung, oder nur Mitglieder kostenlos. Gesperrte Fans schreiben nicht.
      - Grenzen für Text, Frist (ganze Tage), Vorlagen und Schnellantworten.
      - Stand einer bezahlten Nachricht: offen, beantwortet, abgelaufen, erstattet. Bis die Zahlung gebucht ist, bleibt der Text bei der Bestellung; erst dann entsteht die Nachricht.
      - Fälligkeit, «Frist läuft ab», Erinnerung, welche Nachrichten eine Antwort beantwortet, wann ihr Transfer fällig ist (`transferDueAfterAnswer`), Filter.
    - Konfiguration:
      - `PAID_MESSAGE_MIN_DEADLINE_HOURS` (24) und `PAID_MESSAGE_MAX_DEADLINE_HOURS` (168).
      - `PAID_MESSAGE_REMINDER_HOURS` (12) und `INBOX_EMAIL_INTERVAL_MINUTES` (60).
      - Dazu die bestehenden Startwerte für Preis und Frist. Die Startfrist muss eine der wählbaren Fristen sein.
    - Migration `20261213100000_postfach_werte`:
      - Bestellarten `message` und `attachment`.
      - Ressource `attachment`.
      - Meldeziel `message`.
      - Benachrichtigungen `inbox_paid`, `inbox_free` und `inbox_answer`.
    - Migration `20261213100100_postfach`:
      - Sechs Tabellen: `inbox_settings`, `conversations`, `messages`, `message_attachments`, `reply_templates` und `inbox_blocks`.
      - Trigger: Nachrichten werden nur ergänzt. Ein Stand geht nur vorwärts. Der Text verschwindet nur mit dem Konto. Eine bezahlte Nachricht passt zu ihrer Bestellung. Ein Anhang ändert sich nie. Höchstens 20 Vorlagen. Gesperrte Fans schreiben nicht.
      - Die Prüfungen für Bestellungen, Berechtigungen und Preise kennen die neuen Arten.
    - db-Modul `inbox`, jede Abfrage mit `creator_id`:
      - Einstellungen und Preise.
      - Unterhaltungen mit Filter und Cursor, für Creator und Fan. Nachrichten lesen und als gelesen markieren.
      - Kostenlos schreiben. Eine bezahlte Nachricht entsteht erst mit der gebuchten Zahlung, aus dem Text der Bestellung, und ihre Frist beginnt dann (`openPaidMessage`).
      - Antworten mit Anhang, kostenlos oder bezahlt: In einer Transaktion werden die offenen bezahlten Nachrichten beantwortet und ihre Transfers angesetzt.
      - Fällige Fristen ablaufen lassen, mit automatischer, voller Erstattung. Fällige Erinnerungen.
      - Vorlagen, Sperren und E-Mail-Bündelung.
    - Die neuen Arten sind durchgezogen:
      - Erstattungen und Rückbuchungen.
      - Einnahmen: eigene Erlösarten `message` und `attachment`, in `analytics_daily` und in den Zählungen der API.
      - Moderation, Kontolöschung, Datenauskunft und Beleg.
      - Admin-Schemas und E-Mail-Arten.
      - Der Worker setzt beim Checkout einer Nachricht keinen Transfer an.
  - **Abweichungen vom Plan (Teil 1):**
    - Jeder Upload lässt sich nur einmal anhängen, wie bei Beitrags- und Produktdateien. Wer dieselbe Datei nochmals senden will, lädt sie neu hoch (`attachment_used`). Die API in Teil 3 antwortet darauf verständlich.
    - Erstattung oder Rückbuchung vor der Antwort schliesst die Nachricht (`refunded`), ohne Rückholung beim Creator. Vor der Antwort gibt es nur volle Erstattungen, danach auch teilweise.
    - F-73 ist um diese Entscheide ergänzt.
  - **Tests Teil 1 (lokal; Docker ist aus, darum fehlen S3, ClamAV und Mailpit):**
    - domain: 517 bestanden, davon 26 in `inbox.test.ts`.
    - db:
      - 513 bestanden, davon 26 Datenbanktests in `inbox.test.ts`.
      - Diese 26 prüfen: Einstellungen, freie und bezahlte Nachrichten, Transfer mit der Antwort, Ablauf mit Erstattung, Wettlauf von Antwort und Ablauf, Erstattung und Rückbuchung vor und nach der Antwort, Anhänge, Moderation, rohe SQL-Fälle gegen die Trigger, Vorlagen, Sperren, Listen, Mandanten und Kontolöschung.
      - Abdeckung db: 97,7 % der Anweisungen, 94,0 % der Verzweigungen. `inbox.ts`: 97,5 % der Anweisungen, 92,4 % der Verzweigungen, 100 % der Funktionen.
    - API:
      - 788 bestanden, **2 fehlgeschlagen** (Mandantenmatrix für Mediendateien), 2 Dateien abgebrochen (`library`, `media`), alle wegen S3.
      - 39 übersprungen. Architekturprüfung grün.
    - Worker:
      - 200 bestanden, **5 fehlgeschlagen** (3 ClamAV, 2 Mailpit), 2 Dateien abgebrochen (`data-export`, `media`; S3).
      - 39 übersprungen.
    - E-Mail: 85 bestanden, **3 fehlgeschlagen** (Mailpit). i18n 11 bestanden.
    - Typen in allen Paketen fehlerfrei.
  - **CI für Teil 1:** `4dbcb0c` **grün** (Lauf 49068549117): «Lint, types, tests» sowie E2E in Chromium, WebKit und Firefox bei 390 und 1440 px bestanden.
  - **Teil 2 gebaut (13.12.2026):**
    - **Zugriff** (`domain`, `@aera/access`):
      - Neue Regel «Person» im Zugriffsentscheid: Eine Ressource ist für genau eine Person da (der Anhang für den Fan seiner Unterhaltung).
      - `conversationAccess`: Eine Unterhaltung liest das Team der Seite immer, der Fan nur seine eigene und nur, solange die Seite nicht gesperrt ist (A-4). Alle anderen bekommen nichts, auch nicht, ob es sie gibt.
      - `writeTerms`: Was Schreiben kostet (kostenlos, bezahlt oder geschlossen), nach Einstellung, Mitgliedschaft, Sperre durch den Creator und Alter. Unter 18 ist das Postfach geschlossen.
      - Anhänge: Gesperrt gelieferte Anhänge öffnet nur, wer sie gekauft hat; eine gesperrte Nachricht nimmt ihren Anhang für alle mit. Die Dateien eines Anhangs gehen nur über den Anhang.
      - `launch.ts` der API fragt «unter 18» jetzt über `@aera/access` (`creatorIsMinor`, `ownerIsMinor`).
    - **Bezahlte Nachricht nach der Zahlung** (Worker, Checkout): Die Nachricht ist offen, die Frist läuft, und ein Transfer wird nicht angesetzt. Die Person, der die Seite gehört, bekommt die E-Mail «neue bezahlte Nachricht» mit Betrag und Frist; die offenen Seiten hören es über `aera:inbox:changed`.
    - **Warteschlange `inbox`** (Worker, neu):
      - Alle 5 Minuten ein Lauf: ein Auftrag «ablaufen lassen» je abgelaufener Frist und die Erinnerung 12 Stunden vor Ablauf (`PAID_MESSAGE_REMINDER_HOURS`), einmal je Nachricht.
      - Ablauf: Die Nachricht läuft mit ihrer vollen, automatischen Erstattung ab; die Warteschlange `payments` schickt die Erstattung an den Anbieter.
      - E-Mail je Unterhaltung: kostenlose Nachrichten an das Team, Antworten an den Fan, höchstens eine je Seite und Unterhaltung in `INBOX_EMAIL_INTERVAL_MINUTES` (60), nur wenn ungelesen. Teil 3 reiht diese Aufträge nach jeder Nachricht ein.
      - Keine E-Mail enthält den Text einer Nachricht. Wer eine Art abbestellt hat (F-6) oder kein Konto mehr hat (F-15), bekommt nichts; die Erinnerung gilt trotzdem als erledigt.
    - **E-Mails** `inbox_paid` (mit Erinnerung), `inbox_free` und `inbox_answer` in de-CH und en, jede mit Link zum Abbestellen. Links: Studio › Community für das Team, Konto › Postfach für den Fan.
    - **Konto › Benachrichtigungen:** Je Seite stehen die Schalter, die für die Person gelten: neue Beiträge, wenn sie Fan der Seite ist, und Antworten, wenn sie der Seite geschrieben hat. Der Link zum Abbestellen beendet genau eine Art für genau eine Seite.
    - **Gewonnene Rückbuchung und fehlgeschlagene Erstattung** einer unbeantworteten Nachricht (F-73, präzisiert):
      - Gewonnen: In derselben Transaktion wird die volle Erstattung an den Fan angesetzt, einmal je Rückbuchung. Der Worker schickt sie sofort; der Lauf alle 10 Minuten fängt einen verlorenen Auftrag auf.
      - Eine ausstehende Erstattung zum Fristablauf deckt den Betrag schon. Hält eine zweite Rückbuchung Geld zurück, schreibt der Worker einen Fehler ins Protokoll für den Support.
      - Fehlgeschlagen oder abgelehnt: kein automatischer neuer Versuch (der Anbieter würde wieder ablehnen). Fehler im Protokoll mit Erstattung, Zahlung und Betrag; der Support erstattet von Hand.
  - **Abweichungen vom Plan (Teil 2):**
    - Der Plan sah «erneute Erstattung» bei fehlgeschlagener Erstattung vor. Gebaut ist der Hinweis an den Support, weil eine abgelehnte Erstattung beim Anbieter wieder abgelehnt würde. Die Frage nach einer Liste im Admin-Bereich steht in F-73.
    - Die API-Teile (Postfach-Routen, Einstellungen des Teams für `inbox_paid` und `inbox_free`, Echtzeit-Abonnent, Aufträge nach Nachrichten) kommen mit Teil 3.
  - **Tests Teil 2 (lokal; Docker ist aus, darum fehlen S3, ClamAV und Mailpit):**
    - domain: 518 bestanden.
    - access: 85 bestanden, davon 17 neu in `inbox.test.ts`. Abdeckung 99,1 % der Anweisungen, 97,9 % der Verzweigungen.
    - db: 517 bestanden. Neu sind die Fälle zur gewonnenen Rückbuchung (Erstattung an den Fan; nichts, wenn beantwortet, verloren oder schon unterwegs; Hinweis bei zweiter Rückbuchung), zur abgelehnten Erstattung einer abgelaufenen Nachricht und zu `paidMessageOf`. Abdeckung db: 97,7 % der Anweisungen, 94,0 % der Verzweigungen; `inbox.ts` 97,6 % und 92,7 %, `reversals.ts` 95,4 % und 93,1 %.
    - Worker:
      - 214 bestanden, **5 fehlgeschlagen** (3 ClamAV, 2 Mailpit), 2 Dateien abgebrochen (`data-export`, `media`; S3). 39 übersprungen.
      - Neu: `inbox.test.ts` (10 Tests: Erinnerung einmal, abbestellt oder Konto gelöscht, beantwortet; Ablauf mit Erstattung und Ereignis; nichts mehr zu erstatten; fremde Seite; E-Mail je Unterhaltung mit Intervall, gelesen, abbestellt, Konto gelöscht, fremde Seite; ungültiger Auftrag; Lauf auf BullMQ bis zum Erstattungsauftrag in `payments`). 2 neue Fälle in `checkout.test.ts`, 2 in `reversals.test.ts`.
    - API: 790 bestanden, **2 fehlgeschlagen** (Mandantenmatrix für Mediendateien), 2 Dateien abgebrochen (`library`, `media`), alle wegen S3. 39 übersprungen. `notifications.test.ts` 17 bestanden.
    - E-Mail: 97 bestanden, **3 fehlgeschlagen** (Mailpit). i18n: 11 bestanden.
    - Lint und Typen in domain, access, db, email, i18n, worker, api und web fehlerfrei.
  - **CI für Teil 2:** `e94b62f` **grün** (Lauf 49071992622): «Lint, types, tests» sowie E2E in Chromium, WebKit und Firefox bei 390 und 1440 px bestanden.
  - **Teil 3 gebaut (13.12.2026), API:**
    - **Fan** (`routes/inbox.ts`, `inbox.ts`):
      - `GET …/inbox/terms`: was Schreiben kostet (kostenlos, bezahlt oder geschlossen), mit Preis und Frist.
      - `GET …/inbox/conversation` mit Blättern nach älteren Nachrichten; `POST …/inbox/messages` (kostenlos; bezahlt geht über den Checkout); `POST …/inbox/read`.
      - `GET /v1/me/inbox`: die eigenen Unterhaltungen an allen Seiten.
      - Checkout `kind: 'message'` (Text 2 bis 1200 Zeichen) und `kind: 'attachment'` (nur der Fan der Unterhaltung).
      - Gesperrte Nachrichten liefern weder Text noch Anhang. Ein Anhang zeigt vor dem Kauf Art, Grösse und Preis, nie die Datei.
      - Eine auslaufende Seite (Abschnitt 20a) verkauft nichts und ist nur für Mitglieder sichtbar. Eine offline genommene Seite bleibt für den Fan in seinen Unterhaltungen lesbar.
    - **Studio** (`routes/inbox-studio.ts`):
      - Postfach mit Filtern (alle, bezahlt, unbeantwortet, Frist läuft ab), Blättern und der Zahl offener bezahlter Nachrichten mit der nächsten Frist.
      - Unterhaltung lesen und als gelesen markieren. Antworten mit Anhang, kostenlos oder mit festem Preis. Wer antwortet, markiert die Unterhaltung als gelesen.
      - Einstellungen (wer schreibt, Frist, Preise), eigene E-Mails des Teammitglieds für `inbox_paid` und `inbox_free`, Vorlagen (höchstens 20, drei Schnellantworten), Sperren und Entsperren eines Fans.
      - Das Team antwortet nur, wenn das Postfach an ist und die Seite nicht gesperrt ist (`inbox_closed`). Unter 18 lässt sich nichts einschalten und nichts speichern.
      - Bezahlte Anhänge nur auf einer Seite, die verkauft (`page_draft`, `page_closing`).
      - Eine Anhangsdatei darf in keinem Beitrag und keinem Produkt stehen, und umgekehrt (`attachment_unavailable`, `file_unavailable`). Eine schon angehängte Datei ergibt `attachment_used`.
      - Die Studio-Übersicht hat das Feld `inbox` mit offenen bezahlten Nachrichten und der nächsten Frist (Aufgabe unter «Start»).
    - **Echtzeit** (`routes/inbox-live.ts`): WebSocket `/v1/me/inbox/live` für den Fan und `/v1/creators/:creatorId/inbox/live` für das Team. Alle 30 Sekunden Ping und Prüfung von Sitzung und Team, nach 30 Minuten zu, höchstens 10 Sockets je Person. Über den Socket gehen nur Ids; die Seite liest neu über die Zugriffsprüfung.
    - Nach jeder Nachricht ein Auftrag `notify` je Unterhaltung und Seite (`inbox-jobs.ts`); der Worker entscheidet über die E-Mail.
    - **Melden:** `POST …/inbox/messages/:messageId/report` für alle, die die Unterhaltung lesen dürfen (Fan und Team). Ein Anhang wird mit seiner Nachricht gemeldet. Die Moderation sieht in `/v1/admin/content/message/…` nur diese Nachricht mit Anhang.
    - **Bibliothek und «Käufe»:**
      - `/v1/me/library` zeigt je Seite auch gekaufte Anhänge (Art, Name, Grösse, Datei). Kostenlose Anhänge bleiben in der Unterhaltung, denn die Bibliothek zeigt genau die Berechtigungen. Sperrt die Moderation die Nachricht, verschwindet der Anhang aus der Bibliothek.
      - `/v1/me/orders` listet auch bezahlte Nachrichten und Anhänge, mit Beleg und Erstattungen. So findet der Fan Beleg und Gutschrift einer abgelaufenen Nachricht (Kriterium 7).
    - **Datenexport** (F-73 Punkt 12): neuer Teil `conversations.json` mit den Unterhaltungen des Fans (Nachrichten, bezahlte Nachrichten mit Frist und Stand, Anhänge mit Art und Grösse, ohne Dateien). Gesperrte Nachrichten stehen ohne Text und Anhang. `moderation.json` enthält auch Sperren der Nachrichten, die die Person als Fan geschrieben hat. README in de-CH und en ergänzt.
    - Mandantenmatrix: alle neuen Routen für Fan, Studio und Moderation, je GET und HEAD; Nachprüfung, dass keine Probe Daten von Creator A verändert hat (gelesen, Sperren, Meldungen, E-Mail-Einstellungen, Anhänge).
  - **Abweichungen und Entscheide (Teil 3):**
    - Die Startwerte für Preis und Frist werden beim ersten Checkout einer Nachricht gespeichert, damit die Bestellung auf einen Preis zeigt. Zwei gleichzeitige erste Checkouts speichern einmal.
    - Teil 1 hatte bezahlte Nachrichten und Anhänge aus «Käufe» herausgenommen («bei der Unterhaltung»). Weil die Unterhaltung keine Belege zeigt, stehen sie jetzt doch in «Käufe».
    - Nicht im Export: ob das Team den Fan gesperrt hat und wer im Team eine Nachricht geschrieben hat. Beides ist eigene Aufzeichnung des Teams wie die Notizen (F-50), und das Postfach des Fans sagt es auch nicht. In F-73 nachgetragen.
    - Nachgetragen nach der CI: Will der Admin-Bereich eine unbeantwortete Nachricht nur teilweise erstatten, antwortet die API mit 422 `unanswered_in_full` statt mit einem Serverfehler. Test dazu in `inbox-studio.test.ts`.
  - **Tests Teil 3 (lokal; Docker ist aus, darum fehlen S3, ClamAV und Mailpit):**
    - API:
      - 880 bestanden, **2 fehlgeschlagen** (Mandantenmatrix für Mediendateien, S3), 2 Dateien abgebrochen (`library`, `media`; S3). 39 übersprungen.
      - Neu: `inbox.test.ts` (29 Tests, Fan), `inbox-studio.test.ts` (20 Tests: Liste und Filter, Blättern, nur das Team, Unterhaltung, Antwort mit Transfer, Anhänge frei und bezahlt, abgewiesene Uploads, Verkauf nur auf verkaufender Seite, Postfach aus oder Seite gesperrt, Einstellungen, eigene E-Mails, unter 18, Vorlagen, Sperren, Melden, Prüfansicht, Bibliothek und «Käufe»), `inbox-events.test.ts` (4) und `inbox-follow.test.ts` (7).
      - Mandantenmatrix: 295 bestanden, 2 fehlgeschlagen (S3, wie oben).
      - Abdeckung API gesamt 96,4 % der Anweisungen, 90,5 % der Verzweigungen. `routes/inbox.ts` 94,7 %, `routes/inbox-studio.ts` 97,6 %, `routes/inbox-live.ts` 90,5 %, `inbox-events.ts` 100 %, `inbox-follow.ts` 97,7 %, `inbox-jobs.ts` 100 %, `inbox.ts` 88,1 % der Anweisungen (92 % der Zeilen; offen sind der Wettlauf zweier erster Checkouts und eine Fehlerumsetzung, die die Preisprüfung vorher abfängt). `routes/library.ts` lässt sich lokal nicht messen, weil `library.test.ts` S3 braucht.
    - db: 518 bestanden, davon neu «what a fan gets back» (Käufe mit Nachricht und Anhang, Export mit Unterhaltungen und Sperre). Abdeckung db 97,8 % der Anweisungen, 94,2 % der Verzweigungen; `privacy.ts` 97,3 %, `orders.ts` 100 %, `inbox.ts` 97,6 %.
    - Worker: 214 bestanden, **5 fehlgeschlagen** (3 ClamAV, 2 Mailpit), 2 Dateien abgebrochen (`data-export`, `media`; S3), 40 übersprungen. Der neue Exporttest mit Unterhaltungen läuft erst in der CI.
    - domain: Exportteile 30 bestanden. i18n: 11 bestanden.
    - Lint und Typen in domain, db, i18n, worker, api und web fehlerfrei.
  - **CI für Teil 3:**
    - `8c3afd6`: **Rot** (Lauf 49076908430). `library.test.ts` erwartete das neue Feld `attachments` noch nicht; der Test läuft nur mit S3 und fiel darum lokal nicht auf.
    - `4eb8821` (Test angepasst, dazu 422 `unanswered_in_full`): **Grün** (Lauf 49077499100): «Lint, types, tests» sowie E2E in Chromium, WebKit und Firefox bei 390 und 1440 px bestanden. Mit S3, ClamAV und Mailpit liefen dort auch die Tests, die lokal fehlen, darunter der Exporttest mit Unterhaltungen.
  - **Teil 4 gebaut (13.12.2026), Web:**
    - **Studio › Community** (`StudioInbox.tsx`) nach Vorlage:
      - Liste der Unterhaltungen mit den Filtern alle, bezahlt, unbeantwortet und «Frist läuft ab», «Mehr laden» und «Noch N Std.» je offener bezahlter Nachricht.
      - Eine Unterhaltung auf einmal (F-73): Nachrichten mit Stand, Antwortformular mit drei Schnellantworten, Anhang kostenlos oder mit festem Preis, Melden, Fan sperren.
      - Karten «Einstellungen» (wer schreibt, Frist, Preise), «Deine E-Mails» und «Vorlagen» (höchstens 20).
      - Neue Nachrichten erscheinen ohne Neuladen über den Socket des Teams.
    - **Studio › Start:** Aufgabe «N bezahlte Nachrichten beantworten» mit der nächsten Frist, live nachgeführt.
    - **Seite:** «Nachricht schreiben» unter dem Namen, wenn das Postfach an ist:
      - Gäste werden zuerst zum Anmelden geschickt, damit die Antwort sie erreicht.
      - Bezahlt: Dialog mit Text, Betrag und Frist, dann Embedded Checkout; nach der Zahlung «Nachricht gesendet» mit «Zum Postfach» (öffnet die Unterhaltung mit dieser Seite).
      - Kostenlos für Mitglieder, wo die Seite das so eingestellt hat; geschlossen mit Hinweis.
      - Der Kaufdialog (`purchase.ts`, `Purchasing.tsx`) kennt die Arten `message` und `attachment`; beide nur angemeldet.
    - **Konto › Postfach** (`/konto/postfach`, neu in der Navigation des Kontobereichs):
      - Alle Unterhaltungen mit allen Seiten, neueste zuerst, mit «Neu» bei ungelesener Antwort und «Noch N Std.» bei offener bezahlter Nachricht.
      - Eine Unterhaltung geöffnet: Nachrichten mit Betrag und Stand (offen, beantwortet, Frist abgelaufen, erstattet), noch nicht bezahlte Nachrichten mit Hinweis, Anhänge mit Art, Grösse und Preis, «Freischalten» über den Kaufdialog oder «Öffnen», Melden.
      - Weiterschreiben, wie die Seite es erlaubt: kostenlos mit Formular, bezahlt über den Kaufdialog (ohne «Zum Postfach», er schliesst nur), sonst ein Hinweis.
      - Antworten und bezahlte Nachrichten erscheinen ohne Neuladen über `/v1/me/inbox/live`. Ein gekaufter Anhang frischt die Unterhaltung über den Bestellstand auf.
      - `?seite=<creatorId>` öffnet die Unterhaltung direkt; die Adresse folgt dem Öffnen und Schliessen.
    - **Konto › Benachrichtigungen:** Karte «Antworten» je Seite (Art `inbox_answer`). Die Seite /abmelden kennt die neuen Arten; die E-Mails des Teams verweisen dort auf Studio › Community.
    - **Bibliothek und «Käufe»:** gekaufte Anhänge je Seite; bezahlte Nachrichten und Anhänge in «Käufe» mit Beleg und Erstattung.
    - **Admin:** Prüfansicht für gemeldete Nachrichten (Absender, Zeit, Text, Anhang); «Zahlungen» kennt Nachricht und Anhang, mit der Folge «nur Geld» für eine Nachricht und der Meldung `unanswered_in_full`.
    - **Studio › Einnahmen:** Bezeichnungen der Erlösarten Nachricht und Anhang.
    - Texte in de-CH und en.
  - **Abweichungen und Entscheide (Teil 4):**
    - F-73: Die Liste zeigt je Unterhaltung «Öffnen» statt aller Fragen mit Formular wie die Vorlage.
    - In der Liste des Studios steht «Bezahlt» ohne Betrag; der Betrag steht in der Unterhaltung.
    - Kein «Rückgängig» im Toast nach einer Antwort: Eine Nachricht wird nur ergänzt (Teil 1).
    - Zusätzliche Karten ohne Vorlage: «Einstellungen», «Deine E-Mails», «Vorlagen».
    - F-46 ist offen: Fans erscheinen im Studio mit ihrer E-Mail-Adresse.
    - Im Editor und in der Vorschau des Teams fehlt «Nachricht schreiben», weil das Team sich selbst nicht schreibt (`closed`).
    - Gäste sehen bei «nur Mitglieder» keinen Knopf.
    - «Mitglied werden» steht auch für Mitglieder, wie in der Vorlage.
    - Ein gekaufter Anhang frischt nur den eigenen Tab auf; der Worker meldet beim Anhang keine Postfach-Änderung.
    - Die Navigation des Kontobereichs hat sechs Einträge und bricht jetzt bei jeder Breite in eine zweite Zeile um statt zu scrollen. Bei 1440 px wurde «Daten» vorher abgeschnitten; der Fototest prüft jetzt, dass jeder Eintrag in der Navigation liegt.
    - Nebenbei behoben: Sieben ältere Fototests blendeten Toasts mit einem Selektor aus, der nie griff (`Toast-module__toast`; Next setzt einen Hash dazwischen). Sie nutzen jetzt `[class*="Toast-module__"]` wie die übrigen.
  - **Tests Teil 4 (lokal; Docker ist aus, darum fehlen S3 und ClamAV):**
    - Web-Unit-Tests: 29 Dateien, 344 bestanden (neu u. a. `inbox/model.test.ts` mit 23 Tests, Fälle für Nachricht und Anhang in `purchase.test.ts`).
    - Lint und Typen in web und ui fehlerfrei. i18n: 11 bestanden.
    - Fototests `e2e/report/postfach.spec.ts` bei 390 und 1440 px: 6 bestanden (Studio › Community, Seite «Nachricht schreiben», Konto › Postfach), axe in jedem Schritt ohne blockierende Befunde.
    - Die E2E-Dateien, die Teil 4 berührt (Mitgliedschaften, Studio, Moderation, Bauteile, Zahlungsrettung, Bibliothek), lokal nachgetragen: **56 bestanden, 4 fehlgeschlagen**, alle vier in `bibliothek.spec.ts` wegen S3. `kauf.spec.ts` und `bibliothek.spec.ts` brauchen S3 und laufen nur in der CI.
  - **CI für Teil 4:**
    - `2b87a8b`: **Rot** (Lauf 49083533759). «Lint, types, tests» grün. In Chromium, WebKit und Firefox je 2 fehlgeschlagen: `bibliothek.spec.ts` erwartete in der Navigation des Kontobereichs noch 5 Einträge statt 6 (mit «Postfach»). Lokal fiel das nicht auf, weil der Test vorher am fehlenden S3 scheitert. Dazu in Firefox bei 390 px ein wackliger axe-Befund auf Studio › Start (`scrollable-region-focusable`, im zweiten Versuch bestanden): Die Tabelle «Letzte Zahlungen» kann seitlich scrollen, hat aber keinen fokussierbaren Inhalt.
    - `f8cfddd` (Korrektur): Der Test zählt 6 Einträge. Die vier Studio-Tabellen ohne Schaltflächen und Links (Letzte Zahlungen, Umsatz je Beitrag, Sammlungen, Auszahlungen) nehmen jetzt den Fokus und heissen «Tabelle: …», wie `TableFrame` im Admin-Bereich. Lokal: Lint, Typen, Web-Unit-Tests (344), i18n (11) und die Browser-Tests `einnahmen`, `studio` und `auszahlung` bei 390 und 1440 px (16 von 16) bestanden. Das Ergebnis der CI kommt mit Teil 5.
  - **Teil 5 gebaut (13.12.2026), Prüfung:**
    - **Browser-Test `apps/web/e2e/postfach.spec.ts`** gegen den Stripe-Ersatz, bei 390 und 1440 px. Die Helfer, die den Stand in der Datenbank lesen und die Uhr einer Nachricht vorstellen, liegen in `apps/web/e2e/support/inbox.ts`.
      - **Kriterium 7:** Ein Fan zahlt eine Nachricht über «Nachricht schreiben» und den Embedded Checkout. Vorher kein Transfer. Der Test stellt Erstellung, Zahlung und Frist zurück; nach dem Lauf des Workers gibt es eine volle, automatische Erstattung mit Gutschrift, beim Anbieter erstattet. Kontobuch ausgeglichen (`payment`, `refund`), Anteil des Creators null, kein Transfer. Konto › Postfach zeigt «Erstattet, Frist abgelaufen» ohne Neuladen; «Käufe» mit «Erstattet» und Gutschrift-PDF; E-Mail mit Gutschrift-Nummer.
      - **Antwort in der Frist:** Studio antwortet, die Antwort erscheint beim Fan ohne Neuladen, «Beantwortet». Ein Transfer `share`, `scheduled`, über den Anteil des Creators, fällig frühestens mit der Antwort. Nach dem Lauf des Workers keine Erstattung.
      - **Nur Mitglieder:** Gast und Nicht-Mitglied ohne Knopf; die API antwortet für das Nicht-Mitglied mit `closed` und 403 `inbox_closed`. Ein Mitglied schreibt kostenlos; keine zweite Buchung.
      - **Bezahlter Anhang:** vorher Art und Preis, keine Datei (403 oder 404); «Freischalten» im Kaufdialog; danach «Audio öffnen», Datei lädt, Bibliothek und «Käufe» mit Anhang. Braucht S3.
      - **Unter 18:** Onboarding mit Postfach 422, Einstellungen `open: false`, Einschalten 422, Speichern 403; Schalter in Studio › Einstellungen deaktiviert mit «Ab 18 Jahren».
      - axe in jedem Fall.
    - **Fotos** (`e2e/report/postfach.spec.ts`), neu: Erstattung und Antwort in Konto › Postfach, «Käufe» mit Erstattung und Gutschrift, Dialog «Nachricht melden», Admin-Prüfansicht der gemeldeten Antwort. Die fünf Dialogfotos zeigen jetzt das Fenster statt der ganzen Seite, weil der Hintergrund eines Dialogs im Ganzseiten-Foto nur die Höhe des Fensters abdeckte.
  - **Abweichungen (Teil 5):**
    - Die Fotos mit S3 (Anhang in der Unterhaltung, Bibliothek und «Käufe» mit Anhang) fehlen; lokal läuft kein S3. Den Ablauf prüft der Browser-Test in der CI.
  - **Tests Teil 5 (lokal; Docker ist aus, darum fehlen S3, ClamAV und Mailpit):**
    - `postfach.spec.ts`: erster Lauf **4 bestanden, 6 fehlgeschlagen** (zwei Fehler im Test: doppelter Text im Studio, Onboarding unter 18 als Teil der Szene; dazu der Anhang wegen S3). Nach den Korrekturen **8 bestanden, 2 fehlgeschlagen**: «a paid attachment opens once it is bought» bei 390 und 1440 px, Upload an S3 mit `ECONNREFUSED 127.0.0.1:8333`.
    - Fotos `report/postfach`: 8 von 8 bestanden, axe in jedem Schritt ohne blockierende Befunde.
    - Web-Unit-Tests 344 von 344, i18n 11 von 11, Lint und Typen in web und ui fehlerfrei.
  - **CI für Teil 5:**
    - `02e5987` (mit `f8cfddd` und `8c05588`): **Rot** (Lauf 49085740671). In «Lint, types, tests» fiel ein Datenbanktest aus Abschnitt 22 aus: Zwei gleichzeitige Erstattungen, die der Anbieter meldet und die nur einzeln in die Zahlung passen, wurden beide verbucht. `recordProviderRefund` prüfte die Summe ohne die Geldsperre des Creators, die jede andere Erstattung hält, und der Trigger sperrt auch nichts. Lokal trat der Wettlauf nicht auf. Die Browser-Tests liefen deshalb nicht.
    - `deec57f` (Korrektur): Prüfung und Zeile in einer Transaktion unter `lockCreatorMoney`; dieselbe Meldung, die zuerst sperrt, wird zurückgegeben statt abgelehnt. Der Test lässt jetzt vier Meldungen gleichzeitig laufen und prüft, dass genau eine verbucht wird und die Summe stimmt. Lokal: `packages/db` `reversals.test.ts` 45 von 45, Worker `reversals.test.ts` 39 von 39.
    - `0a1e5a2` (mit `deec57f`): **Grün** (Lauf 49086790680): «Lint, types, tests» bestanden; E2E bei 390 und 1440 px in Chromium 188 bestanden, in WebKit und Firefox je 178 bestanden und 10 übersprungen (die Passkey-Tests laufen nur in Chromium). Der Browser-Test für den bezahlten Anhang mit S3 ist in allen drei Browsern bestanden.

### 25. Stream-Alerts
- **PRD:** SW-1.
- **Vorlagen:** Studio, Bereich «Live» (Alert-Einstellungen mit Test-Alert).
- **Umfang:**
  - Browser-Quelle für OBS und Streamlabs mit geheimem, erneuerbarem Token.
  - Trinkgeld, neue Mitglieder und Käufe in Echtzeit.
  - Eigenes Design und eigener Ton.
  - Mindestbetrag und Anzeigedauer.
- **Tests:**
  - Ereignis bis Anzeige.
  - Ungültiges Token liefert nichts.
  - Test-Alert.
- **Plan (13.12.2026):**
  - **Fragen:**
    - F-74 neu (Browser-Quelle, Auslöser, was der Alert zeigt, Reihenfolge, Design, Ton, Test, gesperrte Seite): Der Vorschlag wird gebaut.
    - F-46 (Anzeigenamen): Bis zur Antwort zeigt der Alert keinen Namen.
    - F-58 (Nachricht zum Trinkgeld): Sie erscheint im Alert als Text, abschaltbar.
  - **Was die Vorlage zeigt:**
    - Studio › Live, Karte «Alerts»:
      - Schalter «Neues Mitglied», «Trinkgeld» und «Einzelkauf» (an, an, aus).
      - «Trinkgeld ab» in CHF (1 bis 500, Startwert 3).
      - «Anzeigedauer» mit 4, 6, 8 oder 10 Sekunden (Startwert 6).
    - Karte «Vorschau» mit Bühne und «Alert testen». Der Testalert wechselt zwischen den eingeschalteten Auslösern; ohne Auslöser steht ein Hinweis da.
    - Karte «Kommt später» (verknüpfte Kanäle, eigene Streams; Stufe 2).
    - Den Link für OBS, Design und Ton zeigt die Vorlage nicht. Sie kommen nach F-74 als eigene Karten im Stil der Vorlage dazu.
  - **Grundsätze:**
    - Ob ein Link gilt, entscheidet `@aera/access`, auch für den WebSocket und die Medien-Links der Quelle; gesperrte Seiten bekommen nichts.
    - Ein Alert entsteht im Worker, erst wenn die Zahlung gebucht ist, und je Zahlung nur einmal (eindeutig je Bestellung oder erster Mitgliedschaftszahlung).
    - Über Redis gehen nur Kennungen (`aera:stream-alerts:changed`); die API liest den Alert neu und schickt nur, was die Quelle zeigt: keine E-Mail-Adresse, keine Konto-Kennung.
    - Das Token steht im Link hinter «#». Die Quelle schickt es im Rumpf einer Anfrage und als erste Nachricht über den WebSocket, nie in einer Adresse.
  - **Teil 1, Fundament:**
    - Regeln in `domain` (`stream`):
      - Einstellungen mit Grenzen: Auslöser, Mindestbetrag 1 bis 500 in der Hauptwährung, Dauer 4/6/8/10 s, Nachricht zeigen, Farben mit Kontrastprüfung, Position, Bild, Ton und Lautstärke.
      - Ob eine Zahlung einen Alert auslöst; Mindestbetrag in anderer Währung über den EZB-Kurs.
      - Inhalt eines Alerts ohne Namen; der Testalert reihum.
      - Token erzeugen und prüfen (Hash, gleichzeitiger Vergleich).
    - Konfiguration: Nachholzeit (`STREAM_ALERT_REPLAY_SECONDS`, 120), Aufbewahrung, Grenzen für Bild und Ton.
    - Migration:
      - `stream_alert_settings`, je Seite eine Zeile, mit Token-Hash.
      - `stream_alerts`, eindeutig je Quelle (Bestellung, Mitgliedschaftszahlung oder Test).
      - Werte für das Audit.
    - db-Modul `stream`, jede Abfrage mit `creator_id`: Einstellungen lesen und speichern, Link erneuern, Alert anlegen (idempotent), Alerts seit einem Zeitpunkt, Seite zum Token, Aufräumen.
  - **Teil 2, Zugriff, Worker, API:**
    - `@aera/access`: Quelle zum Token (Seite nicht gesperrt), Medien der Quelle.
    - Worker: nach gebuchtem Trinkgeld oder Einzelkauf und nach der ersten Zahlung einer Mitgliedschaft den Alert anlegen und melden.
    - Cron: alte Alerts löschen.
    - API:
      - Studio: Einstellungen lesen und speichern, Link zeigen und erneuern (Audit), Testalert. Nur für Inhaber und Team, Uploads über die bestehende Media-Pipeline.
      - Quelle: `POST /v1/stream-alerts/source` (Einstellungen und kurzlebige Links für Bild und Ton) und `GET /v1/stream-alerts/live` als WebSocket. Ein ungültiges Token bekommt 404 oder wird ohne Daten geschlossen; ein erneuerter Link schliesst offene Quellen.
      - Mandantenmatrix für die neuen Routen.
  - **Teil 3, Web:**
    - Studio › Live nach Vorlage («Alerts», «Vorschau», «Kommt später»), dazu «Browser-Quelle» sowie «Design und Ton».
    - Seite `/alerts` für OBS: durchsichtig, ohne Bedienelemente, `noindex`; Alerts nacheinander, mit Bild, Ton und Animation der Vorlage (ohne Animation bei reduzierter Bewegung).
  - **Teil 4, Prüfung:**
    - Unit-, Datenbank- und API-Tests: Regeln, Idempotenz, Token, Matrix.
    - E2E gegen den Stripe-Ersatz:
      - Trinkgeld bis Anzeige in der offenen Quelle.
      - Neues Mitglied, Einzelkauf.
      - Ungültiges und erneuertes Token liefert nichts.
      - Testalert in Vorschau und Quelle.
    - Fotos 390 und 1440 px, axe, Bericht.
- **Stand:** fertig (13.12.2026). Alle vier Teile gebaut und lokal geprüft, gegen den Stripe-Ersatz; Bericht `docs/berichte/25-stream-alerts.md`. Nicht gelaufen: die Prüfung im Stripe-Testmodus (F-26) und der Upload von Bild und Ton im Browser (lokal ohne S3). Offen: F-74, F-46, F-58.
  - **Teil 1 gebaut (13.12.2026):**
    - `domain` (`stream/alerts.ts`):
      - Einstellungen mit Startwerten der Vorlage: Mitgliedschaft und Trinkgeld an, Einzelkauf aus, Mindestbetrag 3, Dauer 6 s, Nachricht zeigen, Papier `#fbf7ef`, Tinte `#242333`, Akzent der Seite, Mitte, kein Bild, kein Ton, Lautstärke 100 %.
      - Prüfung in fester Reihenfolge: Mindestbetrag 1 bis 500 Einheiten der Hauptwährung, Dauer 4/6/8/10 s, Farben `#rrggbb`, Kontrast Tinte zu Papier mindestens 4.5 (WCAG, `contrastRatio` neu in `creator/look.ts`), Position, Lautstärke 0 bis 100.
      - Der Mindestbetrag merkt sich seine Währung. Ein Trinkgeld in anderer Währung wird über den EZB-Kurs exakt mit Ganzzahlen verglichen; ohne Kurs zählt es.
      - Ob eine Zahlung einen Alert auslöst; erste Zahlung einer Mitgliedschaft (`startedAt` gleich `paidAt`).
      - Inhalt eines Alerts ohne Namen; Nachricht nur als Text und nur, wenn sie gezeigt wird. Testalert wie in der Vorlage (erste Stufe, mindestens 5 Einheiten, Einzelkauf), keiner für einen ausgeschalteten Auslöser. Nachholzeit.
    - Konfiguration: `STREAM_ALERT_REPLAY_SECONDS` (120), `STREAM_ALERT_KEEP_HOURS` (24, länger als die Nachholzeit), `STREAM_ALERT_IMAGE_MAX_BYTES` (2 MB), `STREAM_ALERT_SOUND_MAX_BYTES` (1 MB), `STREAM_ALERT_SOUND_MAX_SECONDS` (10).
    - Migration `20261213120000_stream_alerts`:
      - `stream_alert_settings`, je Seite eine Zeile, mit Token-Hash (eindeutig, 32 Byte, nur zusammen mit dem Zeitpunkt).
      - `stream_alerts`, eindeutig je Zahlung; ein Test hat keine Zahlung.
      - Fehlercode `AE028`: Bild ist ein fertiges Bild der Seite, Ton fertiges Audio; ein Alert ändert sich nie und nennt eine gebuchte Zahlung seiner Art (Mitgliedschaftszahlung, Trinkgeld, Beitrag oder Produkt; keine Nachrichten und Anhänge).
      - Ein endgültig gelöschtes Bild oder ein Ton fällt aus den Einstellungen (`SET NULL`).
    - db-Modul `stream`, jede Abfrage mit `creator_id`:
      - Einstellungen lesen (Startwerte, bis gespeichert) und speichern. Ein neu gewähltes Bild oder ein Ton wird in derselben Transaktion gegen Zweck, Stand und Grenzen geprüft; ein Bild im Papierkorb gilt beim Lesen als keins.
      - Link erneuern: Der alte endet sofort; die ersten Einstellungen werden dabei mit Startwerten angelegt.
      - Alert je Zahlung anlegen, idempotent; Testalert; Alerts seit einem Zeitpunkt oder nach einem Cursor, älteste zuerst.
      - Was die Quelle zeigt, gelesen aus der Zahlung: Stufe, Trinkgeld mit Nachricht, Einzelkauf. Ein Alert speichert keine Kopie; eine Nachricht, die mit dem Konto ging, erscheint nicht mehr.
      - Über alle Seiten: die Seite zum Token (`db.streamAlerts.sourceByToken`) und das Aufräumen mit einem Audit-Eintrag je Lauf (`stream_alerts.purge`).
    - Tests: domain 25 neue (mit Eigenschaftstest für die Umrechnung), config 1 neuer, db 25 neue (`test/stream.test.ts`: Grenzen, Bild und Ton, Link, Idempotenz, falsche Art, fremde Seite, Unveränderlichkeit, Nachholung, Anzeige, Aufräumen).
    - Abweichung vom Plan: Token erzeugen, hashen und prüfen kommt nicht in `domain`, sondern nutzt in Teil 2 die bestehenden Helfer der API (`auth/tokens.ts`). Gesucht wird über den eindeutigen Hash, ein Vergleich im Klartext entfällt.
  - **Teil 2a gebaut (13.12.2026): Zugriff, Worker, Cron**
    - `@aera/access`: `streamAlertSource(tokenHash)` liefert zur Quelle die Seite, den Zeitpunkt des Links und die Medien, die die Quelle laden darf (Bild und Ton der Einstellungen, nicht im Papierkorb). Nichts liefert sie bei unbekanntem oder altem Token, bei gesperrter Seite oder gesperrter Person, der die Seite gehört, und wenn der Bereich «Stream» aus ist (durch Wahl oder Creator-Typ).
    - `@aera/payments`: Kanal `aera:stream-alerts:changed` mit `{creatorId, alertId}`; nur Kennungen, geprüft beim Lesen.
    - Worker (`stream-alerts.ts`): Als letzter Schritt nach der Buchung legt er den Alert an:
      - nach Trinkgeld ab dem Mindestbetrag (fremde Währung über den EZB-Kurs),
      - nach Kauf eines Beitrags oder Produkts,
      - nach der ersten Zahlung einer Mitgliedschaft (`isFirstMembershipPayment`, dieselbe Regel wie die Beitritts-E-Mail).
      - Nachrichten und Anhänge lösen keinen aus.
      - Ohne Link für eine Browser-Quelle entsteht kein Alert.
      - Ein doppelt zugestelltes Ereignis legt keinen zweiten an und meldet nichts.
      - Ein Fehler beim Alert wird geloggt und lässt die Zahlung nie fehlschlagen; schlägt nur die Meldung über Redis fehl, bleibt der Alert stehen und die Quelle findet ihn beim nächsten Blick.
    - Cron-Job `stream-alerts`: löscht Alerts nach `STREAM_ALERT_KEEP_HOURS`, mit einem Audit-Eintrag je Lauf; in der CI wird er wie die anderen Jobs einmal gestartet. Zeitplan stündlich (Abschnitt 29).
    - Tests:
      - access 5 neue (`test/stream.test.ts`), payments 2 neue, worker 10 neue (Trinkgeld einmal und einmal gemeldet, ohne Link, unter dem Minimum und Auslöser aus, fremde Währung genau an der Grenze, Einzelkauf erst nach Einschalten, keine Nachricht, Meldung scheitert, Fehler beim Alert; erste Mitgliedschaftszahlung ja, Verlängerung nein, «Neues Mitglied» aus).
      - cron 1 neuer in `test/cli.test.ts`. Lokal ohne S3 bricht diese Datei wie bisher ab; der Job wurde lokal mit einer gleichwertigen Prüfung ohne Speicher-Vorbereitung bestätigt (2 Alerts, 1 gelöscht). Die CI führt den Test aus.
    - Lokal: access 90/90, payments 122 (2 übersprungen), worker 224 bestanden und 5 rot (die bekannten ohne ClamAV und S3), cron 12 bestanden (3 Dateien brechen ohne S3 ab, wie bisher); Lint und Typen grün.
    - Eigene Festlegung: Ist der Bereich «Stream» aus, bekommt die Quelle nichts (wie beim Postfach). Der Worker legt den Alert trotzdem an, wenn ein Link besteht; er verfällt nach der Aufbewahrungszeit.
    - CI für Teil 1 und 2a:
      - Lauf 49089110233 auf `d0c343d` war **rot**: Der Architekturtest fand in `packages/db/src/stream.ts` eine rohe SQL-Anweisung (das geprüfte Löschen alter Alerts), die nicht auf seiner Liste stand.
      - Behoben in `f2b8281`: Die Datei steht mit Begründung auf der Liste; an der Anweisung selbst änderte sich nichts.
      - Lauf 49090191512 auf `f2b8281`: «Lint, types, tests» und die E2E in Chromium, Firefox und WebKit grün. `apps/cron/test/cli.test.ts` lief mit S3 durch (13 Tests), und der Job `stream-alerts` wurde einmal gestartet (0 gelöscht).
  - **Teil 2b gebaut (13.12.2026): API**
    - Studio (nur Inhaber und Team, Bereich «Stream» an):
      - `GET` und `PUT /v1/creators/:creatorId/stream-alerts`: Einstellungen mit Grenzen, Hauptwährung, Farbe der Seite, erster Stufe, Bild und Ton; ob ein Link besteht, nur mit seinem Zeitpunkt. Farben werden klein geschrieben gespeichert; Fehler kommen mit eigenem Code (`min_tip_invalid`, `contrast_too_low`, `image_invalid` …).
      - `POST …/link`: neuer Link, der Token nur in dieser Antwort; der alte endet sofort. Audit `stream_alerts.link_renewed`.
      - `POST …/test`: Testalert reihum wie in der Vorlage, höchstens 300 je Stunde und Seite. Ohne Link nur für die Vorschau im Studio; bei gesperrter Seite oder ausgeschaltetem Auslöser keiner.
    - Quelle:
      - `GET /v1/stream-alerts/source`: Aussehen (Dauer, Nachricht, Farben mit Akzent der Seite, Position, Lautstärke) und kurzlebige Links für Bild (`w480`, sonst das Original) und Ton. Signiert werden nur Medien, die `@aera/access` der Quelle zuteilt. `no-store`, `no-referrer`; höchstens 240 Anfragen je Stunde und Adresse.
      - `GET /v1/stream-alerts/live` (WebSocket, nur von der eigenen Origin): Der Token kommt als erste Nachricht innert 10 s, sonst Schluss (4400). Danach Nachholung seit `STREAM_ALERT_REPLAY_SECONDS` oder ab dem letzten gezeigten Alert, dann jeder neue Alert sofort. Die Quelle bekommt je Alert nur Kennung, Art des Inhalts, Zeitpunkt und was gezeigt wird.
      - Höchstens 10 offene Quellen je Seite (4429). Alle 30 s prüft die Quelle, ob der Link noch gilt, und holt Verpasstes nach; ein erneuerter Link, eine gesperrte Seite oder «Stream» aus schliessen sie (4404). Nach 30 Minuten schliesst der Server (1000), die Seite verbindet neu.
      - Ein Rückblick von 10 s fängt Alerts auf, deren Transaktion später sichtbar wird als ein jüngerer; schon gesendete werden nicht doppelt geschickt.
    - Redis-Kanal `aera:stream-alerts:changed` trägt jetzt auch `{creatorId, change: link|settings}`: Neue Einstellungen erreichen offene Quellen sofort, ein neuer Link schliesst sie sofort. Fällt die Meldung aus, bleibt die Änderung gespeichert und die Quelle merkt sie beim nächsten Blick.
    - Der Header `x-stream-alert-token` wird in den Logs geschwärzt.
    - Mandantenmatrix: 9 neue Einträge (Studio, Link, Test, Quelle mit fremdem, beinahe richtigem und ohne Token, WebSocket); A hat in der Welt einen Link und einen Testalert (82 Merkmale).
    - Tests: `stream-alerts.test.ts` 19, `stream-follow.test.ts` 17, `stream-alert-events.test.ts` 3, payments 2 neue. Abdeckung der neuen API-Dateien: 97.5 % Anweisungen, 94.3 % Zweige.
    - Lokal: api 929 bestanden, 2 rot (Medien-Dateien in der Matrix ohne S3, schon vorher so), `library` und `media` brechen ohne S3 ab wie bisher; payments 124 bestanden (2 übersprungen); Lint und Typen grün.
    - Abweichung vom Plan: Die Quelle fragt mit `GET` und dem Token im Header statt mit `POST` und Rumpf. Für unsichere Methoden verlangt die API eine Plattform-Origin und bei Sitzung einen CSRF-Token; eine Browser-Quelle hat keine Sitzung. Der Token steht so weiterhin in keiner Adresse und in keinem Log.
    - CI für Teil 2b: Lauf 49092970637 auf `2281974` grün («Lint, types, tests» und die E2E in Chromium, Firefox und WebKit).
  - **Teil 3 gebaut (13.12.2026): Web**
    - Studio › Live (`components/stream/StudioAlerts.tsx`), Karten wie in der Vorlage:
      - «Alerts»: Neues Mitglied, Trinkgeld, Einzelkauf, dazu «Nachricht zeigen» (F-58); «Trinkgeld ab» mit der Hauptwährung davor (liest «7.50» und «7,5», sagt den erlaubten Bereich); «Anzeigedauer» 4 bis 10 Sekunden.
      - «Vorschau»: «Alert testen» fragt die API und nimmt die eingeschalteten Auslöser reihum. Die Statuszeile sagt, wie lange der Alert bleibt und ob ihn die Browser-Quelle auch zeigt.
      - «Browser-Quelle»: Link erstellen; er steht nur direkt danach da, verdeckt bis «Link zeigen», mit «Link kopieren». Danach nur noch das Datum. Ein neuer Link braucht eine Bestätigung, weil der alte sofort endet.
      - «Design und Ton»: Fläche und Schrift mit Kontrastprüfung (4.5:1), Akzent der Seite oder eigener, Position, Bild statt der vier Balken, eigener Ton mit «Ton anhören», Lautstärke. Bild und Ton laufen durch den bestehenden Upload mit Prüfung im Worker.
      - Jede Änderung speichert sofort mit allen Einstellungen; Farben und Lautstärke erst, wenn der Regler 0.5 s ruht. Lehnt die API ab, geht die Änderung zurück und eine Meldung sagt warum.
      - Hinweise, wenn «Stream» aus oder die Seite gesperrt ist. Die Karte «Kommt später» behält «Verknüpfte Kanäle» und «Eigene Streams».
    - Seite `/alerts` (`components/stream/AlertSource.tsx`):
      - Token aus dem Teil nach «#». Das Aussehen kommt per `GET` mit dem Token im Header, die Alerts über den Socket.
      - Alerts erscheinen nacheinander, je für die gewählte Dauer, mit dem Ton in der gewählten Lautstärke. Animation wie in der Vorlage (420 ms), ohne bei reduzierter Bewegung. Position oben, Mitte oder unten.
      - Das Aussehen wird neu gelesen, wenn das Studio etwas ändert und eine Minute bevor die Links für Bild und Ton ablaufen.
      - Durchsichtig, ohne Sprunglink und ohne Band der Systemmeldungen: Der Proxy markiert die Anfrage (`x-aera-surface`, ein mitgeschickter Wert wird entfernt), das Layout liest die Markierung. `noindex`, `no-referrer`.
    - Abweichungen von der Vorlage:
      - «Mit Name, Betrag und Nachricht.» heisst «Mit Betrag und Nachricht.», und die Titel nennen keinen Namen («Neues Mitglied», «CHF 5 Trinkgeld», «Neuer Kauf»), weil es noch keine Anzeigenamen gibt (F-46).
      - Die kleine Zeile im Alert hat die Schriftfarbe statt Grau: Mit eigenen Farben wäre Grau nicht lesbar.
      - Der Text auf der dunklen Bühne ist etwas heller als in der Vorlage (`#a6a2b6` statt `#8b879c`), damit er den Kontrast erreicht.
    - Hinweis: Die Sprache der Alerts folgt wie auf jeder Seite dem Browser der Quelle (Cookie, sonst `Accept-Language`).
    - Tests: web 18 neue Unit-Tests für das Modell (`stream/model.test.ts`), alle 362 bestanden; i18n bestanden; Lint und Typen grün. Browser-Test `e2e/stream-alerts.spec.ts` (Einstellungen, Mindestbetrag, Test reihum, Link einmal und verdeckt, Quelle durchsichtig und ohne Band, Test erscheint in der Quelle und verschwindet nach der Dauer, neuer Link beendet den alten, axe) bei 390 und 1440 px bestanden; `studio.spec.ts` weiter grün.
  - **Teil 4 gebaut (13.12.2026): Prüfung**
    - Browser-Test `e2e/stream-alerts.spec.ts`, zweiter Fall (F-74 Punkt 2), gegen den Stripe-Ersatz:
      - Szene: Seite vom Typ «Streamer» mit Stufe zu CHF 5, einem einzeln verkauften Beitrag und Auszahlung; Einzelkauf an, Mindestbetrag CHF 5, Link erstellt, Quelle offen. Ein angemeldeter Fan zahlt mit Karte.
      - Trinkgeld CHF 3: kein Alert. Trinkgeld CHF 7.50 mit Nachricht: «CHF 7.50 Trinkgeld» und «Grüsse aus Bern!», ohne Adresse des Fans; axe auf der Quelle; der Alert geht nach der Dauer.
      - Mitglied werden: «Neues Mitglied» mit der Stufe. Beitrag kaufen: «Neuer Kauf», «Einzelkauf auf deiner Seite».
      - Über den Socket kamen genau drei Alerts (Trinkgeld mit 750 CHF-Rappen und Nachricht, Mitglied, Kauf), keiner mit einer Adresse.
      - «Stream» aus: Das nächste Trinkgeld schliesst die Quelle; sie zeigt nichts und verbindet nicht sofort neu.
    - Fotos `e2e/report/stream-alerts.spec.ts` bei 390 und 1440 px: Studio › Live mit Testalert neben der Vorlage, Karten «Browser-Quelle» und «Design und Ton», Quelle mit bezahltem Trinkgeld (für das Bild auf einem dunklen Ersatz-Hintergrund); axe ohne blockierende Befunde.
    - Zwei Korrekturen an der Vorschau nach dem Vergleich mit der Vorlage (`Stream.module.css`):
      - Der Alert auf der Bühne erbte 13.5px; jetzt hat er wie in der Vorlage 16px im Titel und 13px in der kleinen Zeile.
      - Bei 390 px schob `min-height: 150px` über `aspect-ratio: 16/7` die Bühne rechts aus der Karte (auch in der Vorlage). Jetzt hält eine Zeile von mindestens 126px die Höhe, und die Breite folgt der Karte.
    - Lokal: `stream-alerts.spec.ts` 4 von 4 (2 Fälle, 390 und 1440 px), zusammen mit `studio.spec.ts` 12 von 12; Fotos 2 von 2; Lint, Typen und Prettier grün.
    - CI für Teil 3 und 4: Lauf 49095244729 auf `7a817ba` **rot**. Ein Test aus Abschnitt 20a (`my-memberships.test.ts`) las die Uhr zweimal, sodass der Versand eine Millisekunde vor der Anfrage liegen konnte (`page_closures_send_at`). Behoben im Test; das Produkt war richtig.
    - CI für Teil 3 und 4 mit dieser Korrektur: Lauf 49096042796 auf `7009126` **rot**, nur in Firefox. «Lint, types, tests» und die E2E in Chromium und WebKit grün. Zwei Fehlschläge, beide auch in der Wiederholung:
      - `stream-alerts.spec.ts` F-74 Punkt 2 (390 und 1440 px): Die Quelle zeigte «Grüsse aus Bern!» richtig, der Test las den Socket-Frame aber als «GrÃ¼sse». Playwright reicht in Firefox einen Text-Frame als seine UTF-8-Bytes weiter, ein Zeichen je Byte. Behoben im Test; das Produkt war richtig.
      - `postfach.spec.ts` Kriterium 7 (390 px): Die offene Unterhaltung zeigte nach dem Ablauf weiter «Frist abgelaufen, wird erstattet». Fehler im Produkt: Die Postfach-Seite las beim ersten «ready» ihres Sockets nicht nach, und eine Änderung zwischen ihrem ersten Lesen und dem Abo hörte niemand. Jetzt liest sie bei jedem «ready» nach (`components/inbox/model.ts`, Unit-Tests angepasst).
      - Lokal nach den Korrekturen (Chromium, 390 und 1440 px): `stream-alerts.spec.ts` und `postfach.spec.ts` 12 von 14, rot nur die zwei Anhang-Tests, die S3 brauchen; Web-Unit-Tests 362 von 362.
      - Unbeständig: `mein-bereich.spec.ts` «moves, hides and adds sections» in Firefox, im ersten Versuch rot und in der Wiederholung grün; so schon in Lauf 49092970637. Noch nicht untersucht.
    - CI mit beiden Korrekturen: Lauf 49099792365 auf `2f2ff8b` grün («Lint, types, tests» und die E2E in Chromium, Firefox und WebKit). Ob ein Test erst in der Wiederholung bestand, ist von hier aus nicht zu sehen (Berichte lassen sich nicht laden); die Unbeständigkeit in Firefox bleibt offen.

### 26. Patreon-Import und «Creator wirbt Creator»
- **PRD:** W-1, W-2.
- **Umfang:**
  - Patreon-Verbindung per OAuth.
  - Stufen und Mitgliederliste übernehmen.
  - Einladung je Mitglied mit persönlichem Link und Wechselrabatt. Den Rabatt legt der Creator fest; Startwert 20 % für 3 Monate (F-04).
  - Werbelink für Creator; 12 Monate Anteil an der Plattformgebühr des Geworbenen, gebucht im Kontobuch.
- **Tests:**
  - Import mit Patreon-Testdaten.
  - Jede Einladung hat einen eindeutigen Link.
  - Anteil korrekt gebucht und nach 12 Monaten beendet.
- **Kriterien:** **11**.
- **Stand:** blockiert (F-25)

### 27. Admin: Zahlungen, Auszahlungssperren, Kennzahlen
- **PRD:** A-1 (Sichtung vor der ersten Auszahlung), A-4 (Auszahlung anhalten), A-6, A-8.
- **Umfang:**
  - Sichtung der Seite vor der ersten Auszahlung.
  - Auszahlung anhalten mit Begründung.
  - Übersicht über Rückbuchungen, Erstattungen und Betrugsverdacht.
  - Plattform-Kennzahlen: Zahlungsvolumen, Plattformerlös, aktive Creator.
- **Tests:**
  - Die Sperre verhindert den Transfer.
  - Kennzahlen gegen das Kontobuch geprüft.
  - Audit-Eintrag.
- **Plan (13.12.2026):**
  - **Fragen:** F-75 neu (Sichtung vor der ersten Auszahlung, Anhalten, Sperren hält Überweisungen an, Zahlungsübersicht, Kennzahlen): Der Vorschlag wird gebaut. F-53 Punkt 3 bleibt offen.
  - **Was es schon gibt:**
    - Moderation mit Sperren und E-Mail (Abschnitt 14).
    - Support-Ansicht mit dem Stand des Auszahlungskontos (A-1, Abschnitt 18).
    - «Zahlungen» mit Zahlung finden, ansehen und erstatten (Abschnitt 22).
    - Unveränderliches Protokoll `audit_log`.
  - **Was fehlt:**
    - Nichts hält eine Überweisung an. Auch gesperrte Seiten und Konten bekommen heute Überweisungen.
    - Es gibt keine Übersicht über alle Seiten, keine Frühwarnungen von Stripe Radar und keine plattformweiten Kennzahlen.
  - **Grundsätze:**
    - Ob eine Überweisung hinausgehen darf, entscheidet eine Regel in `domain` (Sichtung, Anhalten, Sperre der Seite oder des Kontos).
      - `db.payments.dueTransfers` filtert danach.
      - `sendTransfer` prüft unmittelbar vor dem Aufruf bei Stripe noch einmal.
      - Eine Überweisung, die im Augenblick des Anhaltens schon bei Stripe angefragt ist, geht noch hinaus; das steht im Bericht.
    - Anhalten und Sichten ändern nie eine Buchung. Das Geld bleibt als Anteil des Creators bei Aera, und Erstattungen und Rückbuchungen ziehen es wie bisher ab.
    - Übersicht und Kennzahlen lesen über alle Seiten nur über `db.withPlatformAccess`, mit Protokoll. Die Kennzahlen kommen direkt aus `ledger_entries`.
    - Sichten dürfen die Moderation und Admins. Anhalten, Freigeben, Übersicht und Kennzahlen sind nur für Admins.
  - **Teil 1, Fundament:**
    - `domain`:
      - Gründe, warum eine Überweisung wartet: `review`, `hold`, `locked`.
      - Prüfung der Begründung.
      - Zeiträume der Kennzahlen (7 oder 30 Tage oder 12 Kalendermonate in Zürcher Zeit, mit dem Zeitraum davor).
      - Rechnung der Kennzahlen aus Buchungszeilen (Volumen, Erstattet, Zurückgebucht, Plattformerlös netto), mit Eigenschaftstest gegen eine einfache Summe.
    - Migration:
      - `payout_reviews`: je Seite höchstens eine Freigabe, unveränderlich.
      - `payout_holds`: Anhalten mit Begründung. Freigeben setzt die Felder genau einmal; höchstens ein offenes Anhalten je Seite.
      - `fraud_warnings`: Frühwarnungen von Stripe, je Warnung eine Zeile; nur «noch abwendbar» darf sich ändern.
      - Seiten mit einer schon gesendeten Überweisung gelten als gesichtet.
      - `payout_reviews` und `payout_holds` sind Tabellen der Plattform; `fraud_warnings` gehört zur Seite und steht im Mandantenfilter.
      - Index auf `ledger_transactions.created_at` für die Kennzahlen über alle Seiten.
      - Werte für Protokoll und E-Mail.
    - db-Modul `payoutControl`:
      - Warteschlange «Vor der ersten Auszahlung» mit Frist (früheste fällige Überweisung).
      - Freigeben; Anhalten und Freigeben einer Auszahlung, in derselben Transaktion wie der Protokolleintrag.
      - Grund, warum die Überweisungen einer Seite warten.
      - Zurückgehaltene Beträge je Währung.
    - `dueTransfers` mit dem neuen Filter.
    - Listen über alle Seiten: Rückbuchungen, Erstattungen, Betrugsverdacht, Angehalten.
    - Kennzahlen aus dem Kontobuch.
  - **Teil 2, Worker und API:**
    - Worker:
      - `sendTransfer` prüft vor dem Aufruf bei Stripe; eine wartende Überweisung bleibt `scheduled`.
      - Ereignisse `radar.early_fraud_warning.created` und `.updated` werden der Zahlung zugeordnet und gespeichert.
    - E-Mail beim Anhalten und Freigeben an die Person, der die Seite gehört, und an die erziehungsberechtigte Person, wenn das Konto auf sie lautet. Die API schickt sie wie beim Sperren (`db.payoutControl.noticeOf`), nicht der Worker.
    - Stripe-Ersatz für Tests: Frühwarnung auslösen.
    - API:
      - Admin: Warteschlange «Vor der ersten Auszahlung» und Freigeben (Moderation und Admin); Anhalten und Freigeben; Übersicht (Rückbuchungen, Erstattungen, Betrugsverdacht, Angehalten); Kennzahlen.
      - Studio: der Stand der Auszahlungen sagt, ob und warum Überweisungen warten.
      - Mandantenmatrix.
  - **Teil 3, Web:**
    - Warteschlange mit dem Teil «Vor der ersten Auszahlung» und einer Prüfansicht der Seite.
    - «Zahlungen» mit Reitern im Pfad: «Zahlung finden», «Rückbuchungen», «Erstattungen», «Betrugsverdacht», «Angehalten».
    - Neuer Bereich «Kennzahlen».
    - Support-Ansicht: Stand von Sichtung und Anhalten, mit «Auszahlung anhalten» und «Auszahlung freigeben».
    - Studio › Einnahmen: Hinweis zur Sichtung oder zum Anhalten.
  - **Teil 4, Prüfung:**
    - Datenbank-, Worker- und API-Tests:
      - Die Sperre verhindert den Transfer: Sichtung offen, angehalten, Seite gesperrt, Konto gesperrt.
      - Nach Freigabe gehen die wartenden Überweisungen hinaus.
      - Kennzahlen gegen das Kontobuch geprüft.
      - Protokoll; Matrix.
    - E2E gegen den Stripe-Ersatz: Sichtung bis Überweisung, Anhalten mit E-Mail, Übersicht mit Rückbuchung, Erstattung und Frühwarnung, Kennzahlen.
    - Fotos 390 und 1440 px, axe, Bericht.
- **Stand:** fertig (13.12.2026). Alle vier Teile gebaut und lokal geprüft, gegen den Stripe-Ersatz; Bericht `docs/berichte/27-auszahlungskontrolle.md`. Nicht gelaufen: die Prüfung im Stripe-Testmodus (F-26) und Frühwarnungen im Browser (der Stripe-Ersatz der Browser-Tests erzeugt keine). Offen: F-75, F-53 Punkt 3.
- **Teil 1 fertig (13.12.2026):**
  - `domain/payments/control.ts`: Wartegründe (`transferWaitsOf`, `transfersMayGo`), Zeiträume (`metricsWindows`), Kennzahlen (`platformMetricsOf`, `platformMetricsIn`); 17 Tests, darunter zwei Eigenschaftstests gegen eine einfache Summe der Buchungsregeln.
  - Migration `20261213140000_auszahlungskontrolle` mit Fehlercode AE029: Sichtung nur durch Personal und unveränderlich; Anhalten und Freigeben nur durch Admins, einmal, mit Begründung, nie gelöscht; Frühwarnungen nennen eine Zahlung der Seite, nur «noch abwendbar» ändert sich. Seiten mit gesendeter Überweisung gelten als gesichtet.
  - db-Modul `payoutControl` (Warteschlange, Freigeben, Anhalten, Freigeben der Auszahlung, Wartegründe, zurückgehaltene Beträge, Empfänger der E-Mail) und `recordFraudWarning`; Entscheide in derselben Transaktion wie der Protokolleintrag. Anhalten schliesst eine offene Sichtung ab.
  - Übersicht über alle Seiten (`overviewDisputes`, `overviewRefunds`, `overviewFraudWarnings`, `overviewHeld`) und `platformLedgerFigures` direkt aus `ledger_entries`, je über `withPlatformAccess` mit Protokoll.
  - `dueTransfers` lässt nur Überweisungen gesichteter Seiten ohne offenes Anhalten und ohne Sperre von Seite oder Besitzerkonto durch.
  - Tests: 20 neue Datenbanktests (Sperre verhindert den Transfer in allen vier Fällen, Protokoll, Regeln der Datenbank, gleichzeitige Entscheide, Kennzahlen gegen jede Zeile des Kontobuchs). Ein eigener Test führt die rückwirkende Sichtung der Migration so aus, wie sie damals lief, vor den Regeln der Sichtung; eine absichtlich falsche Bedingung lässt ihn fehlschlagen. db-Paket 563 von 563 bestanden (28 Dateien), `payout-control.ts` mit 99,3 % Anweisungen, 94,5 % Zweigen und 100 % Zeilen. Bestehende Tests für fällige Überweisungen (db und Worker) geben die Seite vorher frei.
  - Übrige Suiten lokal ohne S3, ClamAV und Mailpit, rot nur wie erwartet: API 929 bestanden, 2 rot (Medien-Dateien in der Mandantenmatrix), `library` und `media` brechen ohne S3 ab; Worker 224 bestanden, 5 rot (ClamAV 3, `worker.test.ts` 2), `data-export` und `media` brechen ab. Typen von db, domain, Worker und API sauber; Lint sauber.
- **Teil 2a fertig (13.12.2026), Worker und Anbieter:**
  - `sendTransfer` fragt unmittelbar vor dem Festlegen des Betrags und dem Aufruf bei Stripe `payoutControl.stateOf` und gibt bei Sichtung, Anhalten oder Sperre `held` zurück. Die Überweisung bleibt `scheduled`, ihr Betrag bleibt offen, und es wird nichts gebucht.
  - Frühwarnungen von Radar: `PaymentProvider.retrieveFraudWarning` (Stripe mit ausgeklapptem `charge`, damit auch eine Warnung ohne `payment_intent` ihre Zahlung findet; Stripe-Ersatz `warnFraud`, «noch abwendbar», bis die Zahlung angefochten oder ganz erstattet ist, wie bei Stripe). Der Worker ordnet `v1.radar.early_fraud_warning.created` und `.updated` der Zahlung zu und speichert sie mit `recordFraudWarning`. Eine Warnung, die eine andere Zahlung nennt als gespeichert, bleibt für eine Person liegen (`FraudWarningMismatch`). Auf eine Warnung hin wird nichts gebucht, erstattet oder angehalten.
  - Die Ereignistypen stehen in F-26 bei der Liste für das Ereignisziel.
  - Tests: Worker 1 neuer Test zum Anhalten (keine Sichtung, Anhalten, Seite gesperrt, Besitzerkonto gesperrt; danach geht die Überweisung hinaus) und 4 zu Frühwarnungen; Anbieter 6 neue Tests (Stripe gegen den lokalen Ersatz-Server, Speicher-Ersatz). Worker-Suite 229 bestanden, rot nur die bekannten 5 ohne ClamAV und Mailpit, `data-export` und `media` brechen ab; Paket `payments` 130 bestanden; db `payout-control` 19 von 19. Typen und Lint sauber.
- **CI für Teil 1 und 2a:** grün (Lauf 49102515323, Commit `ca002ae`): Lint, Typen und Tests sowie die Ende-zu-Ende-Tests in Chromium, WebKit und Firefox bei 390 und 1440 px.
- **Teil 2b fertig (13.12.2026), E-Mail und API:**
  - E-Mail `payout_notice` beim Anhalten und Freigeben (de-CH und en), an die Person, der die Seite gehört, und an die erziehungsberechtigte Person, wenn das Auszahlungskonto auf sie lautet. Sie nennt die Begründung und, beim Freigeben, ob eine Sperre die Überweisungen weiter warten lässt. Die API schickt sie nach dem Entscheid; ein gelöschtes Konto bekommt nichts.
  - Konfiguration `SUPPORT_EMAIL` (F-75 Punkt 7, neu): leer heisst keine Adresse. Lokal steht ein Platzhalter in `.env.example`, auf Railway ist nichts gesetzt.
  - Zugriff: `underReview` öffnet Seite, Beiträge und Produkte einer Seite auch, solange die Sichtung vor der ersten Auszahlung offen oder die Auszahlung angehalten ist (nie eine Nachricht). Die Prüfansicht geht damit durch die eine Zugriffsprüfung (`access.review`) und wird protokolliert.
  - Admin-API (`routes/admin-payouts.ts`):
    - Moderation und Admins: Warteschlange «Vor der ersten Auszahlung» nach Frist, mit «überfällig»; Prüfansicht der Seite (Seite, Beiträge, Produkte, Zahlungen je Währung, Frist, Auszahlungskonto, Stand); Freigeben (409, wenn schon freigegeben).
    - Nur Admins: Anhalten und Freigeben mit Begründung (409 bei schon angehalten oder nicht angehalten); Übersicht Rückbuchungen (auch nur Betrugsverdacht), Erstattungen, Frühwarnungen, Angehalten; Kennzahlen 7 Tage, 30 Tage oder 12 Monate je Währung und in der Hauptwährung, mit dem Zeitraum davor, aktiven Creatorn und veröffentlichten Seiten.
    - Support-Ansicht zeigt je Seite den Stand (Sichtung, offenes Anhalten, die letzten 10 Entscheide, zurückgehaltene Beträge). Wer angehalten oder freigegeben hat, steht mit Adresse dabei; ein gelöschtes Konto (F-15) erscheint ohne.
  - Studio: `GET /v1/creators/:id/payouts` sagt in `control`, ob und warum Überweisungen warten, mit der Begründung eines Anhaltens und der Support-Adresse, falls gesetzt.
  - Mandantenmatrix um die 11 neuen Routen ergänzt (17 Einträge mit HEAD).
  - Tests: API 8 neue Tests in `admin-payouts.test.ts` (Rollen und zweiter Faktor, Warteschlange mit Frist und Seiten, Prüfansicht nur bei offenem Entscheid mit Protokoll, Freigeben einmal, Anhalten und Freigeben mit E-Mail an die Person, der die Seite gehört, und an die erziehungsberechtigte Person, Sperre lässt weiter warten, Anhalten vor der ersten Zahlung, gelöschte Konten, Studio-Stand mit Support-Adresse, Übersicht über alle Seiten mit Protokoll, Kennzahlen gegen das Kontobuch auch mit einer zweiten Währung ohne Kurs); db 1 neuer Test, E-Mail 6, Konfiguration 1.
  - Abdeckung mit `admin-payouts`, `admin` und `payouts`: `routes/admin-payouts.ts` 97,8 % Anweisungen, 90,9 % Zweige, 99,2 % Zeilen; `payout-control.ts` (API) 94,4 % Anweisungen, 93,8 % Zweige, 100 % Zeilen. Nicht erreicht werden nur Zweige für eine Seite, die während der Anfrage verschwindet, und eine E-Mail an die erziehungsberechtigte Person, wenn das Konto der Person, der die Seite gehört, gelöscht ist: Ein Auszahlungskonto verhindert das Löschen (Abschnitt 18).
  - Übrige Suiten lokal ohne S3, ClamAV und Mailpit, rot nur wie erwartet: API 954 bestanden, 2 rot (Medien-Dateien in der Mandantenmatrix), `library` und `media` brechen ohne S3 ab; E-Mail 103 bestanden, 3 rot (Mailpit); db `payout-control` und `moderation` 44 von 44; `access` 90 von 90; Konfiguration 49 von 49; i18n 11 von 11; Architekturtest 7 von 7. Typen und Lint sauber.
- **CI für Teil 2b:** grün (Lauf 49105421267, Commit `119223a`, darin `6f1dd91`): Lint, Typen und Tests sowie die Ende-zu-Ende-Tests in Chromium, WebKit und Firefox bei 390 und 1440 px.
- **Teil 3 fertig (13.12.2026), Web:**
  - Warteschlange: Karte «Vor der ersten Auszahlung» mit Seite, erster Zahlung, Zahlungen, Frist und «Überfällig», «Mehr laden». Die Seite führt zur Prüfansicht `/admin?auszahlung=<id>`: Seite, Beiträge und Produkte zum Prüfen (dieselbe Prüfkarte wie bei Meldungen, jetzt in `ReviewCard.tsx`), Zahlungen je Währung, Auszahlungskonto und «Entscheiden» mit dem Stand (Überweisungen, Sichtung, Sperre, Anhalten mit Begründung, zurückgehaltene Beträge, frühere Anhaltungen). Moderation gibt frei, Admins halten zusätzlich an oder geben frei. Ist kein Entscheid mehr offen, kommt die Meldung, dass die Ansicht geschlossen ist.
  - Zahlungen mit Reitern im Pfad: «Zahlung finden» (`/admin/zahlungen`), Rückbuchungen, Erstattungen, Betrugsverdacht (Frühwarnungen und Rückbuchungen wegen Betrug) und Angehalten, je mit Leerzustand und «Mehr laden». Eine Zeile führt zur Zahlung über die Belegnummer, eine angehaltene Seite zur Prüfansicht.
  - Neuer Bereich «Kennzahlen» (nur Admins): Zeitraum 7 Tage, 30 Tage oder 12 Monate, Zeitfenster und Zeitraum davor, Stand der Abfrage, vier Kennzahlen (Zahlungsvolumen und Plattformerlös in der Hauptwährung, aktive Creator, veröffentlichte Seiten) mit «Davor», Tabelle je Währung mit dem Zeitraum davor, Hinweis auf umgerechnete und fehlende Währungen, Leerzustand. Beim Wechsel des Zeitraums bleiben die alten Zahlen gedämpft stehen, bis die neuen da sind.
  - Support: je Seite der Stand der Auszahlung mit «Auszahlung anhalten» bzw. «Auszahlung freigeben» (Begründung, Bestätigung, wer eine E-Mail bekommen hat). Nach einem Entscheid oder einer Sperre lädt die Ansicht den Stand neu über die neue Route `GET /v1/admin/payouts/:creatorId` (nur Admins, nicht als Blick protokolliert, wie `/v1/admin/targets`).
  - Studio › Einnahmen: Hinweis, warum Überweisungen warten: angehalten mit Begründung, Support-Adresse als Link (falls gesetzt) und dem Satz zu Stripe; gesperrt; oder die kurze Sichtung vor der ersten Auszahlung.
  - Texte de-CH und en; Mandantenmatrix um die neue Route ergänzt.
  - Tests: web 374 von 374 (darunter neue Tests für Pfade, Reiter, Belegnummer, Entscheide je Rolle, Übersichten und den Grund des Wartens); API `admin-payouts` und Architekturtest 15 von 15 (neu: Stand nur für Admins, gleich wie nach dem Entscheid, ohne Protokolleintrag, 404 für unbekannte Seiten); Mandantenmatrix 323 bestanden, 2 rot wie erwartet (Medien-Dateien ohne S3); i18n 11 von 11. Typen und Lint sauber (web und API).
  - Noch offen für Teil 4: Ende-zu-Ende-Tests, Fotos bei 390 und 1440 px mit axe (auch die Navigation mit jetzt 7 Bereichen am Handy), Bericht.
- **CI für Teil 3:** rot (Lauf 49107915953, Commit `d05a4a2`, darin `428f419`). «Lint, types, tests» schlug in `packages/db` fehl: Zwei Tests in `deletion.test.ts` (Abschnitt 18) legten Sitzungen auf einer festen Testzeit (12.12.2026) an; den Start setzte die Datenbank auf die echte Uhr, und seit dem 13.12.2026 um 12:00 UTC lag der Ablauf davor (`sessions_expiry_after_start`). Danach brach der Lauf die API-Tests ab, und die Ende-zu-Ende-Tests wurden übersprungen. Behoben in `f91297e`, zusammen mit `sign-in-records.test.ts`, das ab dem 23.12.2026 rot geworden wäre; am Produkt ändert sich nichts. Lokal danach db 564 von 564 bestanden, API rot nur wie erwartet (2 Medien-Dateien in der Mandantenmatrix ohne S3).
- **Teil 4 fertig (13.12.2026), Prüfung:**
  - Browser-Tests `e2e/auszahlungskontrolle.spec.ts` gegen den Stripe-Ersatz, bei 390 und 1440 px: Sichtung durch die Moderation bis zur Freigabe (A-1, mit dem gesperrten Teil des Beitrags durch die eine Zugriffsprüfung, ohne «Auszahlung anhalten» für die Moderation, Hinweis im Studio vorher und nachher); Anhalten und Freigeben durch einen Admin mit E-Mail (über Mailpit), Hinweis mit Begründung und Support-Adresse in Studio › Einnahmen und Reiter «Angehalten» (A-4); Rückbuchung, Teilerstattung und Betrugsverdacht über alle Seiten, Link zur Zahlung über die Belegnummer, Kennzahlen mit Wechsel des Zeitraums (A-6, A-8). axe an jeder dieser Stellen ohne blockierende Befunde. Chromium 6 von 6.
  - Nicht im Browser: die Überweisung nach dem Freigeben (Worker- und Datenbanktests aus Teil 1 und 2a) und Frühwarnungen (Tests von Anbieter, Worker und API).
  - Fotos `e2e/report/auszahlungskontrolle.spec.ts`: 12 Ansichten bei 390 und 1440 px in `docs/berichte/bilder/27-auszahlungskontrolle/`; Listen als Fensterausschnitt, weil die lokale Datenbank aus den Testläufen sehr viele Zeilen hat. Der negative Plattformerlös im Foto (CHF −183.56) stimmt auf den Rappen mit dem Kontobuch überein (Kosten der Rückbuchungen aus den Testläufen, F-67).
  - Korrekturen aus den Fotos und axe: Navigation am Handy mit 7 Bereichen (Abstand und Schrift kleiner); Link «Zahlung ansehen» bricht nur zwischen Wörtern; Stripes Stand der Rückbuchung unter 900 px ausgeblendet; im Reiter «Angehalten» Plakette «Angehalten» und eine eigene Zeile «Seit {Datum}»; Namen von «Inhalt prüfen: {Titel}» und «Zahlung ansehen: {Seite}» beginnen mit der sichtbaren Beschriftung (WCAG 2.5.3); leere Warteschlange mit eigenem Satz statt «Leer».
  - Tests: Nachbarn `moderation`, `auszahlung`, `erstattungen` bei 1440 px 10 von 10, `moderation` und `erstattungen` bei 390 px 7 von 7; Fotos 2 von 2; web 374 von 374; i18n 11 von 11; db 564 von 564; API 956 bestanden, 2 rot wie erwartet (Medien-Dateien ohne S3), `library` und `media` brechen ohne S3 ab; Architekturtest 7 von 7. Typen und Lint sauber.
- **CI für Teil 4:** rot (Lauf 49109287486, Commit `0318022`, darin die Korrektur `f91297e`). «Lint, types, tests» ist grün; die Korrektur der zwei Datenbanktests wirkt. Die Ende-zu-Ende-Tests sind in Chromium, Firefox und WebKit rot, je an genau einem Test, auch in der Wiederholung: `auszahlungskontrolle.spec.ts` «the moderation looks at a page before its first payout and releases it (A-1)» bei 390 px. Die Hilfsfunktion wartete auf die Tabelle oder einen Text, der mit «Keine» beginnt. In der CI standen in der Tabelle Zellen «Keine Überweisung fällig», und der Locator traf drei Elemente (strict mode). Übrige Tests: Chromium 197 bestanden; Firefox und WebKit je 187 bestanden, 10 übersprungen. Behoben in `444b97e`: Die Hilfsfunktion wartet auf den eigenen Leerzustand der Karte («Keine Seite …»). Lokal danach Chromium bei 390 und 1440 px je 3 von 3. Ob die Ende-zu-Ende-Tests grün sind, zeigt der nächste Lauf.
- **CI für die Korrektur:** grün (Lauf 49112445704, Commit `ab73f4f`, darin `444b97e`): «Lint, types, tests» (API 997 von 997 in 42 Dateien, Abdeckung der API 98,1 % der Anweisungen) und die Ende-zu-Ende-Tests bei 390 und 1440 px. Chromium 198 bestanden; Firefox 187 bestanden, 10 übersprungen, 1 erst in der Wiederholung bestanden (flaky: firefox-390, `veroeffentlichen.spec.ts` «leads through the checklist to a live page and back»); WebKit 188 bestanden, 10 übersprungen. Abschnitt 27 ist damit auch in der CI grün.

### 28. Abnahme Stufe 1
- **Umfang:**
  - **Kriterium 1:** gemessener Ende-zu-Ende-Lauf von der Registrierung bis zur veröffentlichten Seite mit Stufe, Beitrag und Stripe-Anmeldung im Testmodus, unter 15 Minuten.
  - **Kriterium 15:** Mandantenmatrix über alle Routen vollständig.
  - **Kriterium 16:** axe über alle Seiten und Zustände.
  - **Qualitätstabelle aus PRD Abschnitt 12 gemessen und ausgewiesen:**
    - LCP auf dem Handy.
    - API p95 mit 10'000 Mitgliedern.
    - Zugriff nach Kauf.
    - Browser-Matrix, auch echtes Safari und Edge.
    - Abdeckung.
  - **Überwachung:** Fehlererfassung (F-21), strukturierte Logs, Alarme bei Webhook-Rückstau und steigender Zahlungsfehlerquote.
  - Probe-Wiederherstellung der Datenbank lokal.
  - Schlussbericht.
  - Die Verfügbarkeit von 99,9 % lässt sich erst im Betrieb messen. Hier werden Überwachung und Alarm eingerichtet und belegt.
- **Kriterien:** **1, 15, 16** und die Gesamtabnahme.
- **Plan (13.12.2026):**
  - **Fragen:**
    - F-21 bleibt offen (Dienst für die Fehlererfassung, Empfänger der Alarme). Ergänzt um einen Vorschlag für die Schwellen der Alarme. Gebaut wird der Vorschlag mit E-Mail an einstellbare Empfänger; ohne Empfänger stehen die Alarme nur im Log. Die Fehlererfassung bei einem Dienst wie Sentry braucht ein Konto und bleibt blockiert.
    - Was die Prüfung im Stripe-Testmodus (F-26), Patreon (F-25), die eigene Domain (F-23), den Video-Dienst (F-22) und die echte Anmeldung mit Apple und Google (F-24) braucht, kann dieser Abschnitt nicht abnehmen. Der Schlussbericht nennt das je Kriterium.
  - **Was es schon gibt:**
    - Mandantenmatrix: Sie bricht ab, wenn eine Route fehlt oder doppelt steht (Abschnitt 2, gewachsen bis 27).
    - axe-Prüfung `expectNoBlockingFindings` in den Browser-Tests jedes Abschnitts.
    - Abdeckung von 90 % in der CI für API, Worker, Cron, domain, db, access, payments, email, storage und media.
    - Strukturierte Logs (pino, JSON) in API, Worker und Cron.
    - Lighthouse 12.8.2 (Abschnitt 13).
    - Zeitmessung «Zugriff nach Kauf» in den Browser-Tests von 19 und 20.
  - **Was fehlt:**
    - Alarme bei Webhook-Rückstau und steigender Zahlungsfehlerquote.
    - Ein Beleg, dass jede Seite und jeder Zustand mit axe geprüft ist.
    - Der gemessene Lauf für Kriterium 1.
    - LCP der Creator-Seite, Antwortzeiten mit 10'000 Mitgliedern, Edge und Safari.
    - Eine Probe-Wiederherstellung.
    - Der Schlussbericht.
  - **Teil 1, Überwachung:**
    - `domain`: Regeln der Alarme mit Eigenschaftstests.
      - Webhook-Rückstau: das älteste noch nicht verarbeitete Ereignis (`received` oder `failed`) wartet länger als die Schwelle.
      - Zahlungsfehlerquote: fehlgeschlagene Zahlungen geteilt durch alle Zahlungsversuche im letzten Fenster. Der Alarm kommt, wenn die Quote zugleich eine untere Grenze und ein Vielfaches der Quote der Tage davor erreicht und genug Versuche da sind.
      - Zahlungsversuche sind bezahlte und fehlgeschlagene Bestellungen sowie bezahlte und fehlgeschlagene Verlängerungen. Fehlgeschlagene Verlängerungen kommen aus `payment_recoveries`. Abgelaufene Bestellungen zählen nicht; das sind abgebrochene Checkouts.
    - Konfiguration: Empfänger (`ALERT_EMAILS`, leer heisst nur Log) und alle Schwellen, mit den Startwerten aus F-21.
    - Migration: Tabelle `platform_alerts` der Plattform. Je Art ist höchstens ein Alarm offen. Ein Alarm wird genau einmal geschlossen und nie gelöscht. Werte und Zeitpunkte bleiben fürs Nachsehen.
    - db-Modul `monitoring`: Messwerte über alle Seiten mit `withPlatformAccess`, Alarm öffnen und schliessen.
    - Cron-Job `alerts` (alle 5 Minuten, eigener Dienst):
      - Er öffnet und schliesst Alarme.
      - Er schickt die E-Mail beim Öffnen und beim Schliessen direkt über den E-Mail-Dienst, ohne Warteschlange: Ein Rückstau kann gerade daher kommen, dass Worker oder Redis stehen.
      - Er schreibt `alert.opened` und `alert.resolved` ins Log.
    - E-Mail `platform_alert` in de-CH und en.
    - Tests: domain, db, Cron mit einem E-Mail-Ersatz, Konfiguration.
  - **Teil 2, Kriterien 15 und 16:**
    - **15:**
      - Prüfen, dass die Matrix jede Route der API abdeckt, auch Webhooks und `/health`.
      - Neuer Architekturtest: Die Routen der Web-App (`route.ts`: Sitemap, robots.txt, `/health`) lesen keine Datenbank und fragen nur die API.
      - Den Matrix-Lauf der CI mit S3 auswerten und im Bericht ausweisen.
    - **16:**
      - Neue Liste aller Seiten und ihrer Zustände in den Browser-Tests (`e2e/abnahme/seiten.ts`), je mit dem Test, der sie mit axe prüft.
      - Ein Unit-Test bricht ab, wenn es eine `page.tsx` ohne Eintrag gibt.
      - Neue Browser-Tests `e2e/abnahme/barrierefreiheit.spec.ts` für die Seiten und Zustände ohne axe-Prüfung: Leerzustände, Fehlerseiten, offene Dialoge, gesperrte und abgelaufene Links.
      - Zusätzlich eine Tastatur-Prüfung der Hauptwege: Fokus sichtbar, keine Falle in Dialogen.
  - **Teil 3, Kriterium 1:**
    - Browser-Test `e2e/abnahme/kriterium-1.spec.ts` gegen den Stripe-Ersatz, in einem Zug:
      - Registrierung über den E-Mail-Link (Mailpit).
      - Onboarding.
      - Stufe und Beitrag.
      - Stripe-Anmeldung.
      - Veröffentlichen.
    - Gemessen werden die Dauer und die Zahl der Eingaben und Klicks. Er bricht ab, wenn der Lauf 15 Minuten überschreitet.
    - Wie lange ein Mensch braucht, misst er nicht. Der Bericht nennt die Schritte und Eingaben, damit sich das abschätzen lässt.
    - Im Stripe-Testmodus läuft er erst mit F-26.
  - **Teil 4, Qualität:**
    - **LCP der Creator-Seite:**
      - Gemessen mit Lighthouse auf dem Handy-Profil, gegen den Produktions-Build (simuliert, 3 Läufe, und devtools).
      - Liegt er über 2,5 s: Hebel umsetzen (Schriften vorab laden, Bild der Seite priorisieren) und neu messen.
    - **API p95 mit 10'000 Mitgliedern:**
      - Ein Werkzeug legt eine Seite mit 10'000 Mitgliedern, Beiträgen und Zahlungen an.
      - k6 misst die Lesezugriffe: öffentliche Seite, Beiträge, Beitrag, Studio-Mitglieder, Studio-Start und Einnahmen, Bibliothek eines Mitglieds.
      - Ziel: p95 unter 300 ms. Gemessen wird lokal; der Bericht nennt den Rechner.
    - **Zugriff nach Kauf:** die Messwerte aus den Browser-Tests von 19 und 20, neu laufen lassen.
    - **Browser:**
      - In der CI laufen Chromium, WebKit und Firefox.
      - Microsoft Edge wird von `packages.microsoft.com` installiert und läuft mit den Browser-Tests (`channel: 'msedge'`).
      - Echtes Safari braucht einen Mac; das geht in dieser Umgebung nicht und steht im Bericht als nicht gelaufen.
      - Von jedem Browser wird nur die aktuelle Version geprüft, nicht die zwei neuesten.
    - **Abdeckung:** die Werte der CI je Paket ausweisen.
  - **Teil 5, Wiederherstellung und Schlussbericht:**
    - **Probe-Wiederherstellung:**
      - Skript `tools/restore-drill.sh`: Sicherung mit `pg_dump`, Wiederherstellung in eine neue Datenbank, Vergleich der Zeilen je Tabelle, Kontobuch je Buchung null, Stand der Migrationen, danach Aufräumen.
      - Es läuft lokal gegen die Entwicklungsdatenbank. Für die Probe je Quartal (PRD Abschnitt 12) ist es wiederverwendbar.
    - **Schlussbericht** `docs/berichte/28-abnahme-stufe-1.md`:
      - Alle 16 Kriterien mit Beleg oder dem Grund, warum sie nicht abgenommen sind.
      - Die Qualitätstabelle mit Messwerten.
      - Was für die Gesamtabnahme fehlt.
    - Danach HALT C.
- **Teil 1 fertig (13.12.2026), Überwachung:**
  - `domain`: Regeln der Alarme (`evaluateAlerts`, `alertChanges`, `paymentWindows`) mit Eigenschaftstests; die Quote wird in Basispunkten verglichen und gegen die Regel als Brüche geprüft.
  - Konfiguration: `ALERT_EMAILS`, `ALERT_LOCALE`, `ALERT_TIME_ZONE` (neu, Zeitzone der Zeiten in den E-Mails, Standard Europe/Zurich), die Schwellen aus F-21. Mit Adressen braucht der Cron-Dienst `MAIL_FROM` und einen E-Mail-Weg (SMTP oder Resend); fehlt das, startet er nicht.
  - Migration `20261213160000_alarme`: Tabelle `platform_alerts`; je Art höchstens ein offener Alarm (eindeutiger Teilindex), Art, Öffnung und Messwert unveränderlich, Schliessen und jede E-Mail genau einmal (Trigger, Fehler AE030), Messwerte mit CHECK auf ihre Form, kein Löschen. Indizes für die Messungen.
  - db-Modul `monitoring`: Messwerte über alle Seiten, Alarme öffnen, schliessen, E-Mails vermerken. **Abweichung vom Plan:** Die Messwerte laufen nicht über `withPlatformAccess`, weil das bei jedem Lauf alle 5 Minuten einen Audit-Eintrag schriebe. Sie geben nur Zahlen zurück, keine Zeile einer Seite (wie die Zählungen der Empfehlung in Abschnitt 13).
  - Cron-Job `alerts`: misst, öffnet und schliesst Alarme, schreibt `alert.opened` (Stufe error) und `alert.resolved` ins Log und schickt je Adresse eine E-Mail direkt über den E-Mail-Dienst, ohne Warteschlange. Schlägt der Versand fehl, schickt der nächste Lauf sie mit demselben Idempotenzschlüssel noch einmal. Ein Alarm, der zwischen zwei Läufen geöffnet und geschlossen wurde, wird ebenfalls gemeldet, aber nicht mehr, wenn das Schliessen über 24 Stunden zurückliegt. Laufen zwei Prüfungen gleichzeitig, öffnet und schliesst nur eine. Der Zeitplan alle 5 Minuten gehört zum Cron-Dienst auf Railway (Abschnitt 29).
  - E-Mail `platform_alert` (Öffnen und Schliessen, beide Arten) in de-CH und en, mit Zeitpunkt in der eingestellten Zeitzone und den Messwerten.
  - Tests: domain 582 von 582 (Abdeckung Anweisungen 99,56 %, Zweige 98,48 %); config 60 von 60; i18n 11 von 11; db 573 von 573 (neu `monitoring.test.ts` 9: Messwerte im Fenster und davor mit echten Bestellungen, Verlängerungen und Stripe-Ereignissen, Lebenszyklus, Fehler, jede Datenbankregel; Abdeckung db Anweisungen 97,63 %, Zweige 94,02 %); email 108 bestanden, **3 fehlgeschlagen** wie erwartet (Versand über Mailpit, lokal ohne Docker; neu 5 Tests der Alarm-E-Mail, alle grün); cron `alerts.test.ts` 8 von 8 (alerts.ts zu 100 % abgedeckt), Cron gesamt 20 bestanden, 24 übersprungen, `cli`, `data-exports` und `media-cleanup` brechen ohne S3 ab (wie vorher); worker 229 bestanden, **5 fehlgeschlagen** wie erwartet (ClamAV und Mailpit), `data-export` und `media` brechen ohne S3 ab; Architekturtest 7 von 7. Lint und Typen sauber in domain, config, db, email, cron, i18n, API, worker und web.
  - Nicht gebaut: Fehlererfassung bei einem Dienst wie Sentry (F-21, braucht Konto und Entscheid) und Push.
- **Teil 2 fertig (13.12.2026), Kriterien 15 und 16:**
  - **15, Mandantenmatrix:** Die Matrix prüft jede registrierte Route der API, auch `GET` und `HEAD /v1/health` und `POST /webhooks/stripe`. Routen nur für Tests gibt es nicht; `app.ts` registriert alle Routen ohne Bedingung. Im CI-Lauf 49112445704 (Commit `ab73f4f`, mit S3) lief `test/tenancy/tenancy.test.ts` mit 325 Tests grün, darin 317 Tests der Matrix: 306 Routen, je von drei Aussenstehenden geprüft (ohne Anmeldung, als Creator B, als fremder Fan), dazu der Test, dass die Matrix genau die registrierten Routen enthält, und die Prüfungen, dass nach allen Proben die Daten von Creator A unverändert sind. Die API hatte in diesem Lauf 997 von 997 Tests grün.
  - **15, Web-App:** Neuer Architekturtest «the web app reaches data only through the API (criterion 15)»: Kein Code unter `apps/web/src` ausser Tests importiert `@aera/db`, `access`, `payments`, `storage`, `email` oder `media`, `pg`, Prisma, BullMQ, Redis oder Stripe, und keiner liest `DATABASE_URL`, `REDIS_URL`, `STRIPE_SECRET_KEY` oder `S3_*`. Die drei Route-Handler (`/health`, Sitemap und robots.txt der Seiten) fragen nur die API. Er erkennt einen Import der Datenbank, einen dynamischen Import von `pg` und das Lesen von `DATABASE_URL`, und er lässt Tests und Code ohne Datenzugriff durch (5 Beispiele in «would notice a break»).
  - **16, Liste aller Seiten:** `e2e/abnahme/seiten.ts` nennt für jede der 25 `page.tsx` und für `not-found.tsx` die Zustände und je den Browser-Test, der sie mit axe prüft (zusammen 87 Zustände). `/anmelden/weiter` zeigt nichts und leitet nur weiter; dort steht der Test, der der Weiterleitung folgt. Der Unit-Test `src/abnahme.test.ts` bricht ab, wenn eine Seite ohne Eintrag ist, ein Eintrag zu einer Seite gehört, die es nicht mehr gibt, ein genannter Test fehlt oder keine axe-Prüfung aufruft (direkt oder über eine Hilfsfunktion seiner Datei). Er erkennt einen Test ohne axe und einen erfundenen Titel.
  - **16, neue Browser-Tests** `e2e/abnahme/barrierefreiheit.spec.ts` (8 Tests), für die Zustände, die noch kein Test mit axe prüfte:
    - die 404-Seite für eine unbekannte Adresse und einen unbekannten Seiten-Host, auf Deutsch und Englisch (`lang`, Titel);
    - alle Bereiche des Studios einer neuen Seite, leer (Mitglieder, Einnahmen, Auswertungen mit ihren Leerzuständen);
    - der eigene Bereich einer neuen Person, leer (Bibliothek, Mitgliedschaften, Postfach, Benachrichtigungen, Daten, Sicherheit);
    - der Entdecken-Feed ohne Treffer;
    - unvollständige und kaputte Links (`/anmelden/link`, `/zustimmung`, `/zahlung`, `/abmelden`);
    - Anmelden nur mit der Tastatur: Sprunglink, jeder Halt im Hauptinhalt mit gezeichnetem Fokus, Absenden mit Enter;
    - der Sprunglink auf Seiten mit Token im Fragment;
    - Fokus im Dialog «Neue Stufe», geöffnet über das Menü mit der Tastatur: Tab und Shift+Tab verlassen den Dialog nie, Escape gibt den Fokus an «Erstellen» zurück.
  - **Behobener Fehler (gefunden mit dem Tastaturtest):** Der Sprunglink «Zum Inhalt» war ein Link auf `#main`. Auf `/zahlung#token=…`, `/zustimmung#token=…` und `/abmelden#token=…` ersetzte er das Fragment, und die Seite verlor den Token. Neu setzt `SkipLink` den Fokus direkt in den Hauptinhalt; die Adresse bleibt, und der nächste Tab beginnt in jedem Browser im Hauptinhalt. Ohne JavaScript wirkt weiter `#main`.
  - **Neu: 404-Seite und Fehlerseite.** Bisher zeigte Next für beides seine englische Standardseite; die Fehlerseite hat dort keine Sprachangabe. `not-found.tsx` (im Rahmen der Anmeldeseiten, nennt nichts über das Gesuchte, Suchmaschinen nehmen sie nicht auf) und `error.tsx` mit «Noch einmal versuchen» und «Startseite öffnen», beide in de-CH und en. Die Wortlaute stammen weder aus der PRD noch aus den Vorlagen: F-76. Die Fehlerseite prüft kein Browser-Test, weil sich ohne eine Route nur für Tests kein Fehler beim Laden auslösen lässt; `ErrorView.test.ts` prüft ihr Markup (Titel, eine Überschrift, `main#main`, Schaltfläche und Link, beide Sprachen).
  - **Tests:**
    - web 380 von 380 (neu `abnahme.test.ts` 4, `ErrorView.test.ts` 2); i18n 11 von 11; ui 63 von 63; Architekturtest 8 von 8. Lint und Typen sauber in web und API.
    - Browser, lokal nur Chromium:
      - `barrierefreiheit.spec.ts` bei 1440 und 390 px je 7 von 7, vor dem Sprunglink-Test.
      - Mit Sprunglink-Test und der Galerie bei 1440 px 21 von 21.
      - Mit auth, studio und veroeffentlichen bei 1440 px 25 von 25.
      - Mit moderation, onboarding, sammlungen und Galerie bei 390 px 30 bestanden, **1 fehlgeschlagen**: `onboarding.spec.ts` «goes from the name to the draft as in the template» wartet auf das hochgeladene Bild. Dafür braucht es S3, und Docker ist lokal aus; im CI-Lauf 49112445704 ist der Test grün.
    - Firefox und WebKit laufen nur in der CI.
  - **CI für Teile 1 und 2: grün** (Lauf 49115584251, Commit `47c3d5e`, darin `fc5c3bf` und `3ed217a`):
    - Lint, Typen und Unit-Tests aller Pakete grün: API 998 von 998 in 42 Dateien (darin `tenancy.test.ts` 325 von 325 und der Architekturtest 8 von 8), db 573, domain 582, worker 274, web 380, access 90, payments 130 und 2 übersprungen (Sandbox ohne Schlüssel), email 111, cron 44, ui 63, config 60, storage 33, i18n 11, media 7.
    - Browser: Chromium 214 bestanden; Firefox 204 bestanden und 10 übersprungen; WebKit 204 bestanden und 10 übersprungen; kein Test wiederholt.
    - `barrierefreiheit.spec.ts` lief damit zum ersten Mal in Firefox und WebKit: in beiden Browsern bei 1440 und 390 px je 8 von 8.
- **Teil 3 fertig (13.12.2026), Kriterium 1:**
  - **Browser-Test** `e2e/abnahme/kriterium-1.spec.ts`: Ein neuer Creator geht in einem Zug nur über die Seiten des Produkts von der E-Mail-Adresse bis zur veröffentlichten Seite:
    1. E-Mail-Adresse, Link aus der E-Mail (Mailpit).
    2. Onboarding: Name (die Adresse folgt daraus), Geburtsdatum, ein Typ, die vorgeschlagenen Bereiche, eine Farbe, die erste Stufe «Mitglied» zu CHF 5 wie vorgeschlagen, «Zu meiner Seite». Bilder sind freiwillig und fehlen.
    3. Erster Beitrag aus der Checkliste.
    4. Die Auszahlung verlangt zuerst den zweiten Faktor: Authenticator-App auf der Kontoseite.
    5. Auszahlung bei Stripe (Land Schweiz, Einrichtung beim Stripe-Ersatz, zurück mit «Auszahlung eingerichtet.»).
    6. «Seite veröffentlichen», «Jetzt veröffentlichen».
    - Danach sieht ein Besuch ohne Anmeldung die Seite mit Name, Stufe und Beitrag.
  - **Gemessen** werden die Dauer und jede Eingabe und jeder Klick, je Schritt. Die Werte stehen als Anhang `kriterium-1.json` und als Anmerkung am Test. Der Test bricht nach 15 Minuten ab und prüft die Dauer am Ende.
  - **Ergebnis lokal** (Chromium, Entwicklungsserver, 13.12.2026):
    - 1440 px: 12,9 s; 9 Eingaben und 22 Klicks.
    - 390 px: 13,4 s; 9 Eingaben und 25 Klicks. Die drei Klicks mehr klappen die Checkliste auf, wie in der Vorlage.
    - Je Schritt bei 1440 px (Eingaben/Klicks): Konto 1/2, Name und Geburtsdatum 4/1, Typ und Bereiche 0/3, Aussehen 0/2, erste Stufe 0/2, Beitrag 2/2, zweiter Faktor 1/5, Auszahlung 1/3, Veröffentlichen 0/2.
  - **Was das nicht misst:** wie lange ein Mensch braucht. Was er dazu liest und tippt, lässt sich aus den Schritten abschätzen. Nicht im Lauf sind die Angaben, die Stripe beim echten Onboarding verlangt (Person, Ausweis, Bankkonto); der Ersatz bestätigt sie mit einem Klick. Im Stripe-Testmodus läuft der Test erst mit F-26.
  - **Gefunden:** Nach dem zweiten Faktor führt von der Kontoseite kein Weg zurück zu «Mein Bereich»; der Test öffnet die Adresse und zählt das als einen Klick. Neue Frage F-77 mit Vorschlag, nicht gebaut.
  - **Tests:** `kriterium-1.spec.ts` bei 1440 und 390 px: der erste Lauf rot an einer falschen Erwartung im Test (Preis «CHF 5.00» statt «CHF 5»), danach zweimal je 1 von 1; `abnahme.test.ts` 4 von 4; Lint und Typen sauber. Firefox und WebKit laufen nur in der CI.
  - **CI für Teil 3: rot** (Lauf 49118926916, Commit `2c5c7ea`):
    - Lint, Typen und Unit-Tests aller Pakete grün: API 998 von 998, db 573, domain 582, worker 274, web 380, access 90, payments 130 und 2 übersprungen, email 111, cron 44, ui 63, config 60, storage 33, i18n 11, media 7.
    - Browser: Chromium 216 von 216, darin `kriterium-1.spec.ts` bei 1440 und 390 px.
    - Firefox und WebKit je 204 bestanden, 10 übersprungen, **2 fehlgeschlagen**: `kriterium-1.spec.ts` bei 1440 und 390 px, auch in der Wiederholung. Nach «Authenticator-App eingerichtet.» liest die Kontoseite ihren Stand neu (`router.refresh()`). Der Test öffnete «Mein Bereich», bevor das fertig war; Firefox (`NS_BINDING_ABORTED`) und WebKit («interrupted by another navigation to /konto/sicherheit») brechen diese Navigation ab, Chromium nicht.
    - Behoben in Teil 4: Der Test wartet, bis die Seite «Eingerichtet am …» zeigt, wie es eine Person sieht. Im Produkt träfe das nur, wer im selben Augenblick eine Adresse eintippt; am Produkt ist nichts geändert.
- **Teil 4 fertig (13.12.2026), Qualität:**
  - **Messaufbau:** Alle Messungen liefen lokal auf einem Rechner mit 4 Kernen (Intel Xeon, 2,3 GHz) und 15 GB Speicher, mit Postgres 16 und Redis lokal. Docker ist aus, also ohne S3 und ClamAV. Nebenher belegten hängende Prozesse einer alten Docker-Postgres etwa 0,7 Kerne; sie gehören nicht zu dieser Sitzung und laufen weiter.
  - **API p95 mit 10'000 Mitgliedern** (Ziel: 95 % der Lesezugriffe unter 300 ms):
    - Werkzeug `apps/api/test/load/seed.ts`: Es baut die eigene Datenbank `aera_load` aus den Migrationen und verweigert jeden anderen Namen. Darin: eine veröffentlichte Seite mit einer Stufe, 200 Beiträge über 200 Tage (jeder zweite nur für Mitglieder) und 10'000 Mitglieder mit je einer bezahlten ersten Rechnung, gebucht wie vom Webhook (Kontobuch, Zugriffsrecht, Rechnung). Es meldet die Person der Seite (mit zweitem Faktor) und ein Mitglied an und schreibt die Sitzungen in eine Datei ausserhalb des Repositorys (Modus 0600).
    - k6-Skript `apps/api/test/load/read.js`: 12 Lesewege in drei Gruppen mit fester Ankunftsrate. Besuch ohne Konto 40/s (Seite, Beiträge, öffentlicher Beitrag); Mitglied 20/s (Seite, Beitrag für Mitglieder mit Prüfung, dass der Teil für Mitglieder kommt, Bibliothek, Käufe); Studio 6/s (Start, Mitglieder, Beiträge, Einnahmen, Saldo, Auswertungen). Jeder Weg hat seine eigene Schwelle p95 unter 300 ms.
    - Gemessen gegen den gebauten Server (`node dist/server.js`) mit hochgesetzter Anfragebegrenzung, k6 1.8.3, je 2 Minuten.
    - **Erste Messung:** 66 Anfragen/s, p95 über alles 182 ms, p99 1032 ms. Zwei Wege über der Schwelle: Studio-Start p95 616 ms und Einnahmen 309 ms.
    - **Profil der API unter Last:** 9,4 % der Zeit in `pickDelegates` und 11,4 % in `createTenantDb`. Jede Anfrage baute für alle 64 Tabellen eines Mandanten den eingeschränkten Zugriff, auch wenn sie nur zwei davon brauchte.
    - **Hebel 1,** `packages/db/src/tenant.ts`: Eine Tabelle wird erst beim ersten Zugriff eingeschränkt und dann je Mandantenzugriff behalten. Das Objekt ist eingefroren; `creatorId` und `transaction` sind feste Eigenschaften. Die Trennung bleibt dieselbe: dieselben 64 Tabellen (aus `TENANT_DELEGATES`, gegen die alte Liste verglichen) und derselbe Filter. `tenant.test.ts` prüft neu, dass jeder Zugriff dasselbe Objekt liefert, dass es eingefroren ist und genau `TENANT_DELEGATES` plus `creatorId` und `transaction` trägt. Der Architekturtest braucht seine zwei Ausnahmen für `tenant.ts` nicht mehr.
    - **Hebel 2,** `packages/db/src/income.ts` (`totalsWith`): Die Summen werden zuerst je Buchung und Konto gebildet, dann je Gruppe. Bei 10'000 Zahlungen sank die Abfrage von etwa 90 auf 50 ms.
    - **Nachmessung** (66 Anfragen/s, 7923 Anfragen): p95 über alles 75,6 ms, p99 115 ms, keine Fehler, 8506 von 8506 Prüfungen, alle Schwellen eingehalten. p95 je Weg: Studio-Start 148, Auswertungen 136, Einnahmen 107, Mitglieder 68, Beitrag für Mitglieder 49, Seite 46, Beiträge 42, öffentlicher Beitrag 40, Bibliothek 38, Studio-Beiträge 24, Käufe 20, Saldo 15 ms.
    - **Reserve:** Bei 1,5-facher Rate (98,8 Anfragen/s) p95 über alles 274 ms; Seite (346), Beitrag für Mitglieder (347) und Beiträge (319 ms) lagen über 300 ms. Bei doppelter Rate kamen nur 107 Anfragen/s zustande, p95 9,7 s. Eine Instanz der API trägt auf diesem Rechner also etwa 100 Lesezugriffe je Sekunde.
    - **Grenzen:** Der Seed bucht alle Zahlungen auf heute; Einnahmen und Auswertungen rechnen damit über einen Spitzentag. Gemessen ist eine Instanz auf diesem Rechner, nicht Railway.
  - **LCP der Creator-Seite** (Ziel: grösstes Element in unter 2,5 s auf dem Handy):
    - Lighthouse 12.8.2 mit Handy-Profil gegen den Produktions-Build (`next build`, `next start`), mit der Seite aus `aera_load` («Mara Lindqvist», 21 Beiträge im HTML). Ohne S3 hat die Seite keine Bilder; das grösste Element ist der Titel.
    - **Vorher:** simuliert in 3 Läufen LCP 3,2 / 2,6 / 3,1 s, Leistung 90 / 96 / 92; devtools LCP 1,6 s. Barrierefreiheit 100, Best Practices 96 (Favicon fehlt, F-68), SEO 100, CLS 0.
    - **Befund:** Ohne Drosselung ist LCP gleich FCP; der Titel malt beim ersten Bild mit der Ersatzschrift. In der Simulation waren 86 % des LCP Verzögerung beim Malen. Das HTML hatte 221 KB, davon 154 KB für den ganzen Übersetzungskatalog (28 Bereiche, z. B. Studio 24 KB, Admin 21,7 KB, E-Mail 16,9 KB). Das Root-Layout gab ihn jeder Seite mit; die Creator-Seite braucht 12 Bereiche.
    - **Gegenversuche** (simuliert): ohne Schrift LCP 2,3 s, ohne Skripte 2,1 s, nur mit gekürztem Katalog 2,8 / 2,8 / 2,4 s.
    - **Hebel 1,** `apps/web/src/i18n/client-messages.ts` und `app/layout.tsx`: Auf einer Creator-Seite (erkannt an der Kopfzeile aus `src/proxy.ts`) bekommt der Browser nur die 12 Bereiche, die ihre Client-Bauteile lesen; alle anderen Seiten wie bisher den ganzen Katalog. `client-messages.test.ts` (6 Tests) folgt von den Einstiegen der Seite allen relativen Importen und sammelt die Bereiche aus `useTranslations` in Client-Modulen. Er bricht ab, wenn ein Bereich fehlt, einer überflüssig ist oder ein Aufruf seinen Bereich nicht lesbar nennt, und er erkennt solche Brüche an Beispielen. Das HTML der Creator-Seite hat jetzt 113 KB statt 221 KB, übertragen 23,8 KB statt 50 KB. Die Startseite ist unverändert.
    - **Hebel 2,** `FanPage.tsx`: Das Titelbild lädt mit `fetchPriority="high"`. Das wirkt erst mit Bildern und ist lokal ohne S3 nicht gemessen.
    - **Nachher:** simuliert in 8 Läufen LCP 2,42 / 2,91 / 2,42 / 2,76 / 3,03 / 2,41 / 2,41 / 2,31 s. **Median 2,42 s; 5 von 8 Läufen unter 2,5 s, 3 darüber** (bis 3,03 s). Leistung 93 bis 97; devtools LCP 1,7 s, Leistung 97. Barrierefreiheit 100, Best Practices 96, SEO 100.
    - **Bewertung:** Das Ziel ist im Median erreicht, aber nicht in jedem simulierten Lauf. Der Rechner streut (Lighthouse-Benchmark 2178 bis 2821 zwischen den Läufen). Die Schrift vorab zu laden ist nicht umgesetzt: Es spart keine Bytes, und der Titel malt ohnehin mit der Ersatzschrift. Weitere Hebel, nicht umgesetzt: Dialoge erst bei Bedarf laden (im Versuch etwa −0,1 s) und eine kleinere Schriftdatei. Mit Titelbild lässt sich die Seite erst mit S3 messen.
  - **Zugriff nach Kauf** (Ziel: aktiv innert 5 Sekunden): gemessen vom Klick auf «Mit Karte bezahlen» oder «Mit TWINT bezahlen» beim Stripe-Ersatz, bis der gesperrte Inhalt hinter dem Dialog ohne Neuladen offen ist. Die Tests brechen über 5 s ab. Werte aus dem CI-Lauf 49115584251 (Commit `47c3d5e`), in ms:

    | Weg | Chromium 1440 | Chromium 390 | Firefox 1440 | Firefox 390 | WebKit 1440 | WebKit 390 |
    | --- | --- | --- | --- | --- | --- | --- |
    | Kauf mit Karte, Gast | 268 | 364 | 687 | 247 | 314 | 206 |
    | Kauf mit TWINT, angemeldet | 801 | 941 | 1540 | 862 | 853 | 950 |
    | Beitritt mit Karte, angemeldet | 957 | 1005 | 689 | 672 | 925 | 440 |
    | Beitritt mit TWINT, angemeldet | 1170 | 1030 | 2095 | 2221 | 1383 | 1295 |
    | TWINT-Ermächtigung | 457 | 342 | 381 | 796 | 434 | 365 |

    - Höchster Wert 2221 ms. Die Werte stehen im Protokoll der CI (`process.stdout`); dort sind sie nach Projekt getrennt. Lokal laufen die Kauf-Tests ohne S3 nicht, die Beitritte bei 1440 / 390 px: Karte 950 / 304, TWINT 1101 / 987, TWINT-Ermächtigung 393 / 211 ms.
  - **Browser:**
    - In der CI laufen Chromium, Firefox und WebKit (Playwright 1.63.0), je bei 1440 und 390 px.
    - Neu in `playwright.config.ts`: `E2E_EDGE=1` schaltet ein installiertes Microsoft Edge dazu (`channel: 'msedge'`, Projekte `msedge-1440` und `msedge-390`). Lokal ist Edge 159.0.4402.55 aus `packages.microsoft.com` installiert.
    - **Edge, ganze Suite einmal lokal** (Entwicklungsserver, 2 Worker, 17 min): 189 bestanden, **27 fehlgeschlagen** von 216.
      - 26 davon sind dieselben 13 Tests bei beiden Breiten, alle wegen S3: `beitraege` 301 und 381, `bibliothek` 27 und 163, `kauf` 78, 178, 252 und 345, `mein-bereich` 168 und 353, `milchglas` 72, `onboarding` 24, `postfach` 306. Sie warten auf einen fertigen Upload oder Export, oder sie scheitern beim Aufbau mit `ECONNREFUSED 127.0.0.1:8333`.
      - 1 bei 390 px: `stream-alerts.spec.ts` 123 lief in die Grenze von 30 s. Der Test zeigt einen Alert, der 6 s im Bild bleibt, hat zwei Seiten und drei axe-Prüfungen; in Edge dauerte er bei 1440 px 27 s. Beim Wiederholen schlug er einmal von zwei fehl, wieder an der Zeitgrenze. Er hat jetzt `test.slow()` wie sein Nachbartest; danach 9 von 9 (je dreimal Edge 390 und 1440 px, Chromium 390 px). Am Produkt ist nichts geändert.
    - `kriterium-1.spec.ts` mit der Korrektur aus Teil 3 lokal 4 von 4 (Chromium und Edge, beide Breiten). Firefox und WebKit prüft erst die CI.
    - **Nicht geprüft:** echtes Safari (braucht macOS; WebKit in Playwright ist der Ersatz) und Edge in der CI. Von jedem Browser lief nur die aktuelle Version, nicht die zwei neuesten aus PRD Abschnitt 12.
  - **Abdeckung** (CI-Lauf 49115584251, Anweisungen / Zweige / Funktionen / Zeilen in %):

    | Paket | Anweisungen | Zweige | Funktionen | Zeilen |
    | --- | --- | --- | --- | --- |
    | api | 98,10 | 93,63 | 98,73 | 99,16 |
    | db | 97,73 | 94,07 | 99,41 | 98,27 |
    | access | 99,13 | 97,97 | 100 | 100 |
    | domain | 99,56 | 98,48 | 99,21 | 99,67 |
    | payments | 98,89 | 96,36 | 100 | 99,47 |
    | worker | 96,65 | 91,48 | 95,87 | 97,95 |
    | cron | 98,62 | 91,61 | 96,42 | 99,19 |
    | email | 99,48 | 97,40 | 97,70 | 99,45 |
    | storage | 100 | 97,95 | 100 | 100 |
    | media | 100 | 100 | 100 | 100 |

    - Alle Pakete mit Zahlungs- und Zugriffslogik liegen über 90 %. config, i18n, ui und web haben keinen Abdeckungsbericht; web prüft seine Logik mit Unit- und Browser-Tests.
  - **Tests:**
    - db mit Abdeckung 573 von 573 (Anweisungen 97,64 %, Zweige 93,99 %); API 957 bestanden, **2 fehlgeschlagen**, 39 übersprungen: Die 2 roten sind die Mandantenmatrix für `GET` und `HEAD /v1/creators/:creatorId/media/:mediaId/files/:variant`, und `library.test.ts` und `media.test.ts` brechen ab, alle drei wegen `ECONNREFUSED 127.0.0.1:8333` (S3 fehlt; in der CI grün). Architekturtest 8 von 8; web 386 von 386 (neu `client-messages.test.ts` 6). Lint und Typen sauber in db, API und web.
    - Browser lokal (Chromium, Entwicklungsserver):
      - 1440 px mit mein-bereich, beitraege, milchglas, sammlungen und veroeffentlichen: 18 bestanden, **5 fehlgeschlagen**; alle 5 warten auf einen fertigen Upload (S3).
      - 1440 px mit mitgliedschaften, moderation, postfach und auslaufen: 13 bestanden, **1 fehlgeschlagen** (Anhang im Postfach, Upload an S3).
      - 390 px mit barrierefreiheit, kriterium-1 und veroeffentlichen: 11 von 11.
      - kauf und mitgliedschaften bei 1440 und 390 px: 10 bestanden, **8 fehlgeschlagen**; alle Kauf-Tests scheitern schon beim Aufbau, wo sie eine Datei nach S3 hochladen (`e2e/support/shop.ts`, `ECONNREFUSED 127.0.0.1:8333`); die Mitgliedschaften sind grün.
- **CI für Teil 4: rot** (Lauf 49124711570, Commit `f25706e`):
  - Lint, Typen und Unit-Tests aller Pakete grün: API 998 von 998, db 573, domain 582, worker 274, web 386, access 90, payments 130 und 2 übersprungen, email 111, cron 44, ui 63, config 60, storage 33, i18n 11, media 7.
  - Firefox 206 bestanden, 10 übersprungen. WebKit 205 bestanden, 10 übersprungen, 1 erst in der Wiederholung grün (`mein-bereich.spec.ts:95` bei 1440 px). `kriterium-1.spec.ts` ist in beiden Browsern bei 1440 und 390 px grün; die Korrektur aus Teil 4 wirkt.
  - Chromium 214 bestanden, **1 fehlgeschlagen**, 1 erst in der Wiederholung grün, alle bei 390 px:
    - **Rot:** `veroeffentlichen.spec.ts` «leads through the checklist to a live page and back». Im ersten Versuch brach die Verbindung beim Einrichten des zweiten Faktors über den Entwicklungsserver ab (`ECONNRESET` auf `POST /v1/auth/totp`); die Ursache ist nicht geklärt. In der Wiederholung öffnete der Klick auf «Suchmaschinen» direkt nach dem Neuladen keinen Dialog. Der Test klickte, bevor React den Knopf übernommen hatte; so ein Klick erreicht keinen Handler.
    - **Wackelig:** `postfach.spec.ts` Kriterium 7. Nach dem Ablauf der Frist zeigte die Seite nicht «Frist abgelaufen, wird erstattet». Belegt ist die Ursache nicht. Möglich ist sie: Der Worker läuft alle 5 Minuten selbst über das Postfach, und ein Lauf zwischen Fristablauf und Neuladen erstattet die Nachricht, bevor der Test hinsieht.
  - Behoben in `033c8fe`, nur in den Tests: Der Veröffentlichen-Test wartet nach dem Neuladen mit `hydrated()`, wie die anderen Tests. Der Postfach-Test lässt an dieser Stelle auch den Stand «Erstattet, Frist abgelaufen» gelten; den Zwischenstand prüft der Unit-Test von `paidStanding`. Lokal danach beide Tests in Chromium bei 390 und 1440 px je 4 von 4; lokal waren sie auch vorher grün.
- **Teil 5 fertig (13.12.2026), Wiederherstellung und Schlussbericht:**
  - **Probe-Wiederherstellung** mit dem neuen Skript `tools/restore-drill.sh`:
    - Die Sicherung (`pg_dump`) liest den Snapshot einer Lesetransaktion; alle Vergleichswerte der Quelle kommen aus demselben Snapshot.
    - Wiederherstellung mit `pg_restore` in eine neue Datenbank daneben, in einer Transaktion.
    - Vergleich: Tabellen (Zeilen und Prüfsumme), Trigger, Constraints, Indizes und Funktionen, Migrationen (gleich, fertig, wie im Repository), Kontobuch (jede Buchung mindestens zwei Einträge und je Währung null), Schutz vor `TRUNCATE` und `UPDATE` (AE001).
    - Danach löscht es Kopie und Sicherung, auch nach einem Fehler. Es gibt nur Namen und Zahlen aus.
  - **Behobener Fehler:** Die erste Probe brach in `pg_restore` an der Tabelle `messages` ab. Der Constraint `messages_body` ruft `aera_message_text`, und diese rief `aera_clean_text` ohne Schema. `pg_restore` setzt `search_path` leer, also fand Postgres die Funktion beim Laden der ersten Nachricht nicht. Jede Sicherung mit mindestens einer Nachricht wäre so nicht wiederherstellbar gewesen.
    - Migration `20261213180000_wiederherstellung`: Die drei Funktionen, die Constraints erreichen (`aera_valid_lines`, `aera_clean_text`, `aera_message_text`), haben jetzt einen SQL-Standard-Körper (`RETURN …`), den Postgres beim Anlegen bindet. Der Wortlaut der Regeln ist unverändert.
    - Neuer Test `packages/db/test/restore.test.ts` (3): Jede Funktion, die ein Constraint, Standardwert, Index oder Typ erreicht (auch über andere Funktionen), ist gebunden oder setzt ihren `search_path` fest; der Test erkennt eine ungebundene, auch eine nur mittelbar erreichte; die drei Funktionen rechnen mit leerem `search_path` richtig. Ohne die Migration sind alle 3 rot.
  - **Schemavergleich:** Danach meldete die Probe noch drei Unterschiede (`ledger_transactions_key_format`, `member_notes_text_valid`, `aera_clean_text`). Alle drei haben in der Migration ein `BETWEEN`, das Postgres als verschachteltes AND speichert; `pg_restore` liest den Text neu und macht die Verschachtelung flach. Das Skript vergleicht die Definitionen darum ohne Klammern und nennt die Objekte, die nur in den Klammern abweichen, mit Namen.
  - **Ergebnis:**
    - `aera_dev`: 1,9 MB in 0,2 s gesichert, in 0,5 s wiederhergestellt; 89 Tabellen und 25'307 Zeilen gleich; 1098 Schema-Objekte gleich; 32 Migrationen wie im Repository; 652 Buchungen und 2436 Einträge, alle null; Schutz wirkt. Gesamt 1,3 s.
    - `aera_load`: 3,9 MB in 0,6 s, Wiederherstellung 0,9 s; 88 Tabellen und 90'520 Zeilen gleich; 1096 Objekte gleich; keine Migrationstabelle (Last-Seed); 10'000 Buchungen und 40'000 Einträge, alle null. Gesamt 2,5 s.
  - **Kriterium 13:** `admin.test.ts` prüft nach der Sperre jetzt auch den Eintrag im Audit-Protokoll (wer, was, Seite, Begründung) und dass das Protokoll im Admin-Bereich ihn zeigt.
  - **Schlussbericht** `docs/berichte/28-abnahme-stufe-1.md`: alle 16 Kriterien mit Beleg oder Grund, Qualitätstabelle, Überwachung, Wiederherstellung und was für die Abnahme fehlt. **Stufe 1 ist nicht abgenommen:** 14 Kriterien sind belegt, aber nur gegen den Stripe-Ersatz (F-26); 11 (F-25) und 12 (F-23) sind nicht gebaut.
  - **Tests:** db 576 von 576 (neu `restore.test.ts` 3); API 957 bestanden, **2 fehlgeschlagen**, 39 übersprungen, wie in Teil 4 (Mandantenmatrix der Medien-Datei-Route; `library` und `media` brechen ab; alles ohne S3); `admin.test.ts` grün; Architekturtest 8 von 8; Lint, Typen und Formatierung sauber in db und API.
- **CI für Teil 5 und `033c8fe`: grün** (Lauf 49128655011, Commit `3f1988c`):
  - Lint, Typen und Unit-Tests aller Pakete grün: API 998 von 998, db 576 (darin `restore.test.ts` 3 von 3), domain 582, worker 274, web 386, access 90, payments 130 und 2 übersprungen, email 111, cron 44, ui 63, config 60, storage 33, i18n 11, media 7.
  - Chromium 216 bestanden. Firefox 206 bestanden, 10 übersprungen. Die beiden Tests aus `033c8fe` (Veröffentlichen, Kriterium 7) sind in allen drei Browsern bei 390 und 1440 px grün.
  - WebKit 205 bestanden, 10 übersprungen, 1 erst in der Wiederholung grün: wieder `mein-bereich.spec.ts:95` bei 1440 px, an derselben Stelle wie im Lauf 49124711570 (Zeile 140: nach dem Neuladen fehlt «Trinkgeld»). Ursache: siehe den nächsten Eintrag.
  - **Vorschau auf Railway:** Railway hat `3f1988c` ausgeliefert. Die API hat beim Start die Migration `20261213180000_wiederherstellung` eingespielt («All migrations have been successfully applied», Log des Diensts `api`, 13.12.2026 15:36 UTC).
- **Korrektur nach Teil 5: Abschnitte in «Mein Bereich» (13.12.2026):**
  - **Der wackelige Test:** «Mein Bereich» schickt Änderungen der Reihe nach an den Server. «Trinkgeld» hinzufügen geht also erst hinaus, wenn «Mitgliedschaft ausblenden» beantwortet ist. Der Test lud direkt nach dem Klick neu und konnte so das letzte Speichern abbrechen. Er wartet jetzt auf diese Antwort, wie der erste Test derselben Datei es schon tat.
  - **Dabei gefunden, Fehler im Produkt:** Jede Antwort setzte die Reihenfolge der Abschnitte auf dem Bildschirm, auch wenn schon eine neuere Änderung unterwegs war. Bei zwei schnellen Klicks kam ein eben ausgeblendeter Abschnitt zurück, bis die zweite Antwort da war. Gespeichert wurde richtig, nur die Anzeige sprang. Behoben in `MyArea.tsx`: Solange Änderungen unterwegs sind, zeigt der Bildschirm die neueste; nach der letzten Antwort den Stand des Servers, nach einem Fehler den letzten bestätigten.
  - **Neuer Test** `mein-bereich.spec.ts` «keeps the newest order on screen while saves are on their way»: Er hält beide Anfragen an, lässt die erste durch und prüft, dass die neuere Reihenfolge stehen bleibt; danach auch nach dem Neuladen. Gegenprobe ohne die Korrektur: rot, «Shop» kam zurück.
  - **Tests:** lokal in Chromium bei 390 und 1440 px beide Abschnittstests je dreimal, 12 von 12. Die ganze Datei: 18 bestanden, **4 fehlgeschlagen**; die 4 sind «changes the pictures» und «sells a file and changes the main currency» in beiden Breiten, die eine Datei hochladen und ohne S3 nicht weiterkommen. Web-Unit-Tests 386 von 386, Architekturtest 8 von 8, Lint, Typen und Formatierung sauber. Firefox und WebKit laufen nur in der CI.
- **CI für die Korrektur der Abschnitte: grün (Lauf 49133321786, Commit `c3faf3a`):**
  - Unit-Tests: API 998, db 576, domain 582, worker 274, web 386, access 90, payments 130 und 2 übersprungen, email 111, cron 44, ui 63, config 60, storage 33, i18n 11, media 7.
  - Chromium 218 bestanden; Firefox 208 bestanden und 10 übersprungen; WebKit 207 bestanden und 10 übersprungen.
  - `mein-bereich.spec.ts:95` und `:157` in allen drei Browsern bei 390 und 1440 px im ersten Versuch grün.
  - **1 wackelig:** Kriterium 5 (`zahlungsrettung.spec.ts:113`) bei webkit-1440. Im ersten Versuch war die Rettung «recovered», die Mitgliedschaft aber nach 15 Sekunden nicht wieder «aktiv» (Zeile 226); die Wiederholung war grün. In den 28 E2E-Jobs der letzten 10 Läufe der einzige Fehlschlag von Kriterium 5. Ursache: siehe den nächsten Eintrag.
- **Korrektur nach Teil 5: Mitgliedschaft blieb nach bezahlter Rettung «Zahlung offen» (13.12.2026):**
  - **Ursache:** `settle()` im Worker rechnet den Stand aus einer vorher gelesenen Subscription. Zwei Aufträge zur selben Mitgliedschaft laufen gleichzeitig (`PAYMENTS_CONCURRENCY` 4). Der Auftrag des Checkouts für die neue Karte hielt die Antwort von `setPaymentMethod` («past_due»). Der Auftrag der Zahlung, die die Seite inzwischen machte, setzte zuerst «aktiv». Danach speicherte der Checkout-Auftrag seinen älteren Stand. Rettung «recovered», Mitgliedschaft «past_due», bis zum nächsten Ereignis.
  - **Behoben:** Nach dem Speichern liest `settle()` die Subscription noch einmal und rechnet mit dem neuen Stand nochmals ab, solange der Anbieter etwas anderes sagt; nach drei Runden (`SETTLE_ROUNDS`) schlägt der Auftrag fehl und wird wiederholt. Nicht abgedeckt: Nach einer Aktion des Mitglieds übernimmt die API den Stand aus der Antwort des Anbieters ohne zweites Lesen; das folgende Ereignis rechnet der Worker mit Nachprüfung ab.
  - **Neue Tests** (Worker): der Ablauf aus der CI (ohne Korrektur rot), ein Ereignis mit einer Subscription von vor der Verlängerung, und eine Subscription, die sich dauernd ändert.
  - **Tests:** Worker `memberships`, `closures`, `reversals`, `payments` 135 von 135; `memberships.ts` 95,3 % der Anweisungen, 92,0 % der Verzweigungen. Ganze Worker-Suite 232 bestanden, **5 fehlgeschlagen** (3 ClamAV, 2 Mailpit), `data-export` und `media` abgebrochen (S3). E2E in Chromium bei 390 und 1440 px: `zahlungsrettung`, `mitgliedschaften`, `auslaufen` 16 von 16; `erstattungen`, `einnahmen` 10 von 10.
- **CI für die Korrektur von Kriterium 5: rot (Lauf 49138131338, Commit `21072a9`):**
  - Nur der i18n-Test «parse as ICU messages with the same arguments in every language» schlug fehl: Zeitgrenze überschritten (5724 ms bei 5000 ms; im Lauf davor 2015 ms, lokal unter einer Sekunde). Er parst 3000 Nachrichten je Sprache mit je einem `expect`.
  - Turbo brach danach ab: API, db, worker, access und cron liefen nicht, die Browser-Tests wurden übersprungen. Die Korrektur von Kriterium 5 ist in der CI noch nicht geprüft.
- **Korrektur: i18n-Test der Kataloge (13.12.2026):** Jede Nachricht wird einmal geparst, die Funde werden gesammelt und mit einem `expect` verglichen, Parse-Fehler nennen Sprache und Schlüssel. Eigene Zeitgrenze von 30 Sekunden für den ICU-Test. Gegenprobe mit falschem Argument, leerem Text, kaputter Nachricht und «ß»: alle drei Prüfungen rot mit Schlüssel. i18n 11 von 11; Lint, Typen, Formatierung sauber.
- **CI für die Korrektur von Kriterium 5 und den i18n-Test: grün (Lauf 49139097289, Commit `21514f8`):**
  - Unit-Tests: API 998, db 576, domain 582, worker 277, web 386, access 90, payments 130 und 2 übersprungen, email 111, cron 44, ui 63, config 60, storage 33, i18n 11 (ICU-Test 881 ms), media 7.
  - Chromium 218 bestanden; Firefox 208 und WebKit 208 bestanden, je 10 übersprungen. Kein Test wackelig; Kriterium 5 in allen drei Browsern bei beiden Breiten im ersten Versuch grün.
  - Vorschau: alle sechs Dienste auf `21514f8` ausgeliefert.
- **Korrektur: Admins ohne zweiten Faktor kamen nach der Anmeldung nicht weiter (13.12.2026, auf der Vorschau gefunden):**
  - **Ursache:** Nach der Anmeldung schickte das Web Personal im Zustand `setup_required` nach `/anmelden/weiter`. Die Seite fragt das Onboarding ab, die API antwortet in diesem Zustand mit 403 (F-07), die Seite brach ab. Auch `/konto/sicherheit` hätte nicht geladen, weil sie die Geräte abfragt.
  - **Behoben im Web, die API bleibt streng:** Ziel nach der Anmeldung und `/anmelden/weiter` führen zu `/konto/sicherheit`. `requireSession` leitet den Zustand von jeder anderen Seite dorthin (`allowFactorSetup` nur für die Sicherheitsseite). Die Sicherheitsseite zeigt in diesem Zustand Faktoren und «Abmelden» ohne Geräteliste; nach dem Einrichten eines Faktors die Geräte, und `/admin` ist offen.
  - **Neuer Test** `auth.spec.ts` für Personal ohne Faktor, vom Link bis in den Admin-Bereich; Gegenprobe ohne Korrektur rot. Unit-Test des Ziels angepasst.
  - **Tests:** Web-Unit 387 von 387. E2E in Chromium bei 390 und 1440 px: `auth` 24 von 24, `moderation` und `auszahlungskontrolle` 12 von 12 (erster Lauf rot, weil `aera.localhost` lokal in `/etc/hosts` fehlte; die CI setzt den Eintrag selbst). Lint, Typen, Formatierung sauber.
- **CI für die Korrektur der Admins ohne Faktor: grün (Lauf 49162420459, Commit `c9d2ccb`):**
  - Unit-Tests: API 998, db 576, domain 582, worker 277, web 387, access 90, payments 130 und 2 übersprungen, email 111, cron 44, ui 63, config 60, storage 33, i18n 11, media 7.
  - Chromium 220 bestanden; Firefox 210 bestanden und 10 übersprungen; WebKit 209 bestanden, 10 übersprungen, **1 wackelig**. Der neue Test in allen drei Browsern bei beiden Breiten im ersten Versuch grün.
  - **Wackelig:** `veroeffentlichen.spec.ts:70` bei webkit-390: `POST /v1/auth/totp` über den Entwicklungsserver mit `ECONNRESET` abgebrochen, Wiederholung grün. Wie in Teil 4 bei Chromium, Ursache nicht geklärt; die Korrektur berührt diesen Weg nicht.
  - Vorschau: Web auf `c9d2ccb` ausgeliefert.

- **Stand:** fertig; Stufe 1 nicht abgenommen (siehe Schlussbericht). Weiter erst nach HALT C.

> **HALT C:** Bevor auf Railway etwas angelegt wird, wird angehalten.

### 29. Bereitstellung auf Railway
- **Nur nach ausdrücklicher Zustimmung.**
- **Umfang:**
  - Projekt in einer EU-Region mit Produktion, Staging und Umgebungen je Pull Request.
  - Dienste web, api, worker und cron; Postgres, Redis, Bucket je Umgebung.
  - Variablen je Umgebung.
  - Migrationen vor dem Start, mit einem eigenen Datenbank-Benutzer. Die Dienste verbinden sich mit einem Benutzer, dem die Tabellen nicht gehören und der Trigger nicht abschalten kann; zu prüfen ist zusätzlich Row Level Security.
  - Cron-Dienst mit `node apps/cron/dist/main.js <job>` je Zeitplan: `trash`, `uploads`, `sign-in-records` und `exchange-rates` (Abschnitt 7, nach dem Tageskurs der EZB um etwa 16 Uhr) je einmal täglich; `publish-scheduled` (Abschnitt 8) alle 5 Minuten; `stream-alerts` (Abschnitt 25) stündlich; `onboarding-report` täglich (wertet die letzten 30 Tage aus und löscht Messereignisse nach `ONBOARDING_EVENT_RETENTION_DAYS`, F-37).
  - ClamAV als eigener Dienst, der seine Definitionen laufend aktualisiert (F-30).
  - Tägliche Sicherung und Wiederherstellung auf einen Zeitpunkt.
  - Cloudflare davor. Wird ein öffentliches Bild (Profil, Titelbild) gelöscht, entfernt die API seine Adressen aus dem Cache; bis dahin bleibt es höchstens einen Tag (`max-age`) in Caches.
  - Staging im Stripe-Testmodus.
- **Freigabe:** am 13.12.2026 («FREIGABE ERTEILT!»), nach der Frage, ob ich Abschnitt 29 anfangen darf (HALT C). Sie gilt für das, was dieser Abschnitt auf Railway anlegt. Geheimnisse trägt Alexander weiterhin selbst ein; sie gehen nicht durch den Chat und nicht ins Repository.
- **Plan (13.12.2026):**
  - **Was es schon gibt (Vorschau, 12.12.2026):**
    - Projekt «Aera» in der Region europe-west4 (Amsterdam), Bucket in Amsterdam.
    - Umgebung «vorschau» mit api, web, worker, drei Cron-Diensten, Postgres 18, Redis, ClamAV mit `freshclam` und Mailpit. Sie folgt dem Arbeitszweig; Migrationen laufen vor dem Start (`preDeploy`).
    - api und web mit Healthcheck, Watch Patterns je Dienst.
  - **Was fehlt:**
    - Ein eigener Datenbank-Benutzer für die Migrationen. Heute verbinden sich alle Dienste mit dem Besitzer der Datenbank. Der dürfte die Trigger des Kontobuchs abschalten.
    - Die Cron-Jobs `alerts` (alle 5 Minuten, eigener Dienst, Abschnitt 28) und `stream-alerts` (stündlich, Abschnitt 25) laufen auf Railway noch nicht.
    - Tägliche Sicherung mit Wiederherstellung auf einen Zeitpunkt, eine Probe-Wiederherstellung auf Railway, eine Sicherung ausserhalb von Railway (PRD Abschnitt 12 und Abschnitt 14, Risiko «Abhängigkeit von Railway»).
    - Stripe-Testmodus, Produktion, Umgebungen je Pull Request, Cloudflare.
  - **Teil 1, Datenbank-Benutzer (lokal gebaut und getestet):**
    - Zwei Rollen: `aera_owner` besitzt Schema, Tabellen, Sequenzen und Funktionen und führt die Migrationen aus. `aera_app` darf nur lesen, einfügen, ändern und löschen, Sequenzen benutzen und Funktionen ausführen. Rechte auf künftige Tabellen kommen über `ALTER DEFAULT PRIVILEGES` der Rolle `aera_owner`.
    - Skript `roles:setup` im Paket db. Es meldet sich mit einem Administrator der Datenbank an (`DATABASE_ADMIN_URL`), legt die Rollen an oder passt sie an, überträgt bestehende Objekte an `aera_owner` und setzt die Rechte. Es lässt sich beliebig oft ausführen. Die Passwörter kommen aus Variablen, nie aus dem Repository.
    - `prisma.config.ts` nimmt für Migrationen `DATABASE_MIGRATION_URL`, wenn sie gesetzt ist; die Dienste nutzen `DATABASE_URL`.
    - Datenbanktests gegen das lokale Postgres: `aera_app` kann Trigger nicht abschalten, `session_replication_role` nicht setzen, keine Tabelle löschen, leeren oder ändern und keine Rolle anlegen. Ein UPDATE auf `ledger_entries` scheitert weiter am Trigger. Lesen und Schreiben gehen. Eine Tabelle aus einer späteren Migration bekommt die Rechte von selbst.
    - Row Level Security prüfen und das Ergebnis mit Vorschlag als Frage F-80 eintragen.
    - **Stand Teil 1 (13.12.2026): gebaut, lokal geprüft.** Abweichend vom Plan heisst das Skript `deploy:database` und erledigt alles vor dem Start in einem Schritt: Rollen anlegen oder richten, `prisma migrate deploy` als `aera_owner`, danach die Rechte noch einmal setzen. So kann der Start nicht vergessen, die Rechte nach einer Migration nachzuziehen.
      - `@aera/config` `loadDatabaseRolesConfig`: `DATABASE_ADMIN_URL`, `DATABASE_MIGRATION_URL` und `DATABASE_URL` müssen auf denselben Server und dieselbe Datenbank zeigen und drei verschiedene Benutzer nennen. Passwörter mit 16 bis 128 druckbaren Zeichen. Fehlermeldungen nennen nie einen Wert.
      - `@aera/db` `roles.ts`: Das Passwort geht nur als SCRAM-Verifier an Postgres, nie im Klartext, also auch nicht in ein Log des Servers. Die Rollen haben weder Superuser- noch andere Sonderrechte, erben nichts und sind in keiner anderen Rolle Mitglied. Alles läuft in einer Transaktion unter einer Sperre. Ein zweiter Lauf ändert nichts. `aera_app` kommt nicht an `_prisma_migrations` und darf keine temporären Tabellen anlegen.
      - Die Tests von API, Worker und Cron verbinden sich jetzt wie die Dienste auf Railway mit einer Rolle, der nichts gehört (`AERA_TEST_DATABASE_ROLE=app`). Nur zwei Testhilfen, die das Kontobuch zurückdatieren, nehmen bewusst den Superuser. Ein Wächtertest (`apps/api/test/database-role.test.ts`) schlägt fehl, sobald die Tests wieder mit mehr Rechten laufen.
      - F-80 (Row Level Security) eingetragen, Vorschlag: nicht in Stufe 1.
      - Tests: siehe `docs/berichte/29-bereitstellung.md`.
  - **Teil 2, Cloudflare-Cache:** Wird ein öffentliches Bild gelöscht oder ersetzt, leert die API seine Adressen im Cache von Cloudflare. Gebaut hinter einer Schnittstelle mit `CLOUDFLARE_ZONE_ID` und Token, getestet gegen einen Nachbau der Cloudflare-API. Ohne Zone bleibt es bei höchstens einem Tag im Cache (`max-age`). Der echte Test hängt an F-23.
    - **Stand Teil 2 (13.12.2026): gebaut, lokal geprüft.** Abweichend vom Plan leert nicht die API selbst, sondern der Worker: Die API reiht einen Auftrag `purge` in die Medien-Warteschlange ein, der Worker ruft Cloudflare und wiederholt bei Zeitüberschreitung, 429 und 5xx. So hängt keine Anfrage an Cloudflare, und ein Ausfall von Cloudflare geht nicht verloren.
      - Geleert wird nach Cache-Tags, nicht nach Adressen: Jedes öffentliche Bild trägt `Cache-Tag: media-<id>,creator-<id>`. So trifft ein Auftrag alle Varianten eines Bildes oder alle Bilder einer Seite. Laut Cloudflare ist «Purge» das Richtige, wenn ein Inhalt nicht mehr ausgeliefert werden darf.
      - Auslöser, mehr als im Plan: ein öffentliches Bild wird gelöscht (`media-<id>`); eine Seite oder ein Konto wird gesperrt (`creator-<id>` jeder eigenen Seite); ein Konto wird gelöscht (`creator-<id>` jeder eigenen Seite). Ein Bild wird nicht «ersetzt»: Ein neues Bild hat eine neue Adresse, das alte wird gelöscht.
      - Fehlerantworten tragen jetzt `Cache-Control: no-store`, weil Cloudflare Antworten ohne diese Angabe je nach Status trotzdem speichert, eine 404 etwa für einige Minuten.
      - `@aera/config`: `CLOUDFLARE_ZONE_ID` (32 Hex-Zeichen) und `CLOUDFLARE_API_TOKEN` (geheim, nur das Recht «Cache Purge»), beide oder keiner; `CLOUDFLARE_API_URL` in der Produktion nur mit https. Ohne Zone meldet der Worker beim Start, dass das Leeren aus ist.
      - Lehnt Cloudflare ab (z. B. 403, falsches Token), wird nicht wiederholt; das Log nennt Status und Fehlercodes, nie das Token.
      - Für F-23 festgehalten: Unsere Bildadressen haben keine Dateiendung. Cloudflare speichert sie deshalb nur mit einer Cache Rule («Eligible for cache») für `/v1/creators/*/media/*/files/*`. Die eigene Kopie im Browser bleibt bis zu einem Tag und lässt sich nicht leeren.
      - Tests: siehe `docs/berichte/29-bereitstellung.md`.
  - **Teil 3, Staging:** Die Umgebung «vorschau» wird zu Staging ausgebaut, statt eine weitere Umgebung daneben zu stellen. So bleiben Alexanders Konto und die Daten erhalten, und die Kosten fallen nur einmal an.
    - Datenbank-Benutzer aus Teil 1: `preDeploy` mit `DATABASE_MIGRATION_URL`, alle Dienste mit `aera_app`.
    - Dienst `cron-alarme` für `alerts` alle 5 Minuten; `stream-alerts` stündlich zusätzlich zu `data-exports`.
    - Tägliche Sicherung und Wiederherstellung auf einen Zeitpunkt für Postgres.
    - Stripe-Testmodus vorbereitet. Die Schlüssel trägt Alexander selbst ein (F-26); bis dahin bleibt Bezahlen in Staging gesperrt wie heute.
    - Die Umgebung heisst danach «staging», wenn Railway das Umbenennen zulässt, ohne die Adressen zu ändern; sonst bleibt der Name, und der Bericht hält fest, dass «vorschau» das Staging ist.
    - **Stand Teil 3 (14.12.2026, 12:19 UTC): eingerichtet, Bezahlen auf der Vorschau eingeschaltet.** Stripe-Schlüssel und Absenderangaben der Belege (F-26, F-57) sind als Shared Variables in «vorschau» eingetragen und von api und worker angenommen; die zwei Ereignisziele sind in der Stripe-Sandbox angelegt, TWINT und SEPA-Lastschrift eingeschaltet. Offen: die Prüfung im Testmodus nach F-26 (Kauf, Mitgliedschaft, Kündigung, Zahlungsrettung, Empfang der Ereignisse). Verlauf: **Die erste Übernahme am 14.12.2026 schlug fehl:** Der eingetragene `STRIPE_SECRET_KEY` hat nicht die Form `sk_test_…` oder `rk_test_…`. Die api läuft auf dem alten Stand ohne Bezahlen weiter, der worker ist ausgefallen, bis Alexander den Wert korrigiert. Die Prüfung nennt jetzt die Art des Fehlers, ohne den Wert zu zeigen. Befund: Im Feld steht der veröffentlichbare Schlüssel (`pk_test_…`) statt des geheimen. Nach dem Ersetzen (12:03 UTC) läuft der worker wieder mit Bezahlen; die api lehnte noch beide Signaturschlüssel ab, weil darin ein API-Schlüssel statt `whsec_…` stand. Nach deren Ersetzen (12:14 UTC) läuft auch die api, auf dem aktuellen Code mit der strengen Prüfung. **Erste Verbindung mit Stripe (14.12.2026, 13:03 UTC) schlug fehl** mit «Stripe hat die Anfrage abgelehnt» und der Anzeige «spätestens bis 1. Januar 1970». Ursachen im Code: Die api verlangte für ein Konto mit ausstehenden Angaben einen Link der Art `account_update`, den Stripe für Konten mit Express-Dashboard nicht erlaubt; und eine überfällige Angabe ohne Datum (`time: null`) wurde als 1.1.1970 gespeichert. Das Log nannte den Grund zunächst nicht. Behoben in `4ddc135` (Grund der Ablehnung ins Log, ohne Schlüssel) und `326cc25` (immer `account_onboarding`; kein Datum, wo Stripe keins nennt). **Die Auszahlung ist eingerichtet (14.12.2026, 14:13 UTC).** Zurück in «Mein Bereich» stand dabei noch «Stripe braucht noch Angaben.», bis Alexander neu lud: Stripe schaltet die Auszahlung erst etwa 8 Sekunden nach der Rückkehr frei, die Seite las den Stand nur einmal. Behoben: Die Seite folgt dem Konto nach der Rückkehr bis zu 60 Sekunden und meldet fehlende Angaben erst, wenn der Stand 15 Sekunden gleich blieb; Checkliste und Studio aktualisieren sich ohne Neuladen. Die Prüfung im Testmodus läuft jetzt von Hand auf der Vorschau, nach dem Ablauf im Bericht (Teil 3, «Prüfung im Testmodus auf der Vorschau: Ablauf»). Wo die automatischen Ende-zu-Ende-Tests gegen Stripe laufen sollen, fragt F-82.
      - Cron-Jobs auf Railway ergänzt. Abweichung vom Plan: Es gibt keinen eigenen Dienst `cron-alarme`. Ein neuer Dienst bräuchte eine Kopie aller Variablen, auch des S3-Schlüssels, den ich weder lesen noch setzen darf. Deshalb laufen jetzt zwei Jobs je bestehendem Dienst, jeder für sich gestartet; schlägt einer fehl, läuft der andere trotzdem, und der Lauf gilt als fehlgeschlagen.
        - `cron-5min` (alle 5 Minuten): zuerst `alerts`, dann `publish-scheduled`. So hält ein langsames Veröffentlichen den Alarm nicht auf.
        - `cron-stuendlich` (Minute 7): `data-exports` und `stream-alerts`.
        - `alerts` schreibt nur ins Log, solange `ALERT_EMAILS` leer ist.
      - Tägliche, wöchentliche und monatliche Sicherung des Postgres-Volumes sind auf Railway schon eingeschaltet (letzte tägliche Sicherung 13.12.2026, 04:13 UTC, 890 MB, 6 Tage aufbewahrt).
      - Datenbank-Benutzer: Die Passwörter für `aera_owner` und `aera_app` sind erzeugt und liegen in einer Datei, die nur Alexander und ich öffnen können. Alexander trägt sie als «Shared Variables» der Umgebung ein (`AERA_DB_OWNER_PASSWORD`, `AERA_DB_APP_PASSWORD`). Danach setze ich die Adressen nur aus Verweisen zusammen, etwa `postgresql://aera_app:${{shared.AERA_DB_APP_PASSWORD}}@${{Postgres.PGHOST}}:${{Postgres.PGPORT}}/${{Postgres.PGDATABASE}}`, und stelle das `preDeploy` der api auf `deploy:database` um. Erst die api, danach worker und Cron-Dienste, damit nie ein Dienst mit einem Benutzer startet, den es noch nicht gibt. Vorher eine Sicherung von Hand.
      - Umgestellt am 13.12.2026: Alexander hat die beiden Passwörter eingetragen, die api läuft mit `deploy:database` vor dem Start (Deployment `98d5e489`: Rollen angelegt, 228 Objekte an `aera_owner`, 32 Migrationen, nichts offen), worker und Cron-Dienste mit `aera_app`. Der Start der api entfernt die beiden mächtigeren Adressen (`env -u`). Drei Versuche davor schlugen im Schritt vor dem Start fehl, ohne dass die Vorschau ausfiel (Bericht).
      - Wiederherstellung auf einen Zeitpunkt (PITR) für Postgres eingeschaltet: pgBackRest, erste Vollsicherung 37,8 MB, laufende WAL-Archivierung in den Bucket «Postgres-PITR».
      - Stripe-Ereignisse: Die api hat keine öffentliche Adresse; das Web reicht `/webhooks/stripe` unverändert weiter (`3befea8`). Für die Auszahlungen der verbundenen Konten braucht Stripe ein zweites Ereignisziel mit eigenem Signaturschlüssel; die api nimmt ihn als `STRIPE_WEBHOOK_SECRET_CONNECTED` (`24485b6`). F-26 um die Ereignisse für Erstattungen und Rückbuchungen ergänzt, die dort fehlten.
      - Die Umgebung heisst weiter «vorschau»: Keines meiner Werkzeuge benennt eine Umgebung um. «vorschau» ist das Staging.
      - Tests und die Liste dessen, was Alexander für Stripe einträgt: `docs/berichte/29-bereitstellung.md`.
  - **Teil 4, Umgebungen je Pull Request:** über die eingebaute Funktion von Railway mit Staging als Vorlage, mit eigener, leerer Datenbank je Pull Request. Geht das nicht ohne Zugang, den nur Alexander anlegen kann, kommt es als Frage in `docs/OFFENE-FRAGEN.md`.
    - **Stand Teil 4 (13.12.2026): wartet auf F-81.** Eingeschaltet wird die Funktion in den Projekteinstellungen von Railway; dafür habe ich kein Werkzeug. Ohne Pull Requests bliebe sie ungenutzt. Vorschlag: einschalten, sobald mit Pull Requests gearbeitet wird.
  - **Teil 5, Sicherung und Probe:** Probe-Wiederherstellung auf Railway auf einen Zeitpunkt, mit Abgleich der Kontobuch-Summen wie in Abschnitt 28. Sicherung ausserhalb von Railway nach F-78: Der Job wird gebaut und lokal gegen den S3-Speicher getestet; ausgeliefert wird er, sobald das Ziel feststeht.
    - **Stand Teil 5 (14.12.2026): Probe auf Railway bestanden; der Job für die Sicherung ausserhalb ist gebaut und geprüft und wartet auf F-78.**
      - Werkzeuge (`f1a89c6`):
        - `tools/backup/pitr-check.sh` vergleicht eine wiederhergestellte Datenbank mit der weitergelaufenen Quelle: Migrationen, Schema, Kontobuch und die nur ergänzten Tabellen bis zum Ziel, dazu die Sperre AE001.
        - `tools/backup/offsite-backup.sh` macht `pg_dump`, verschlüsselt mit age und lädt mit s3cmd hoch, mit `.sha256` als Abschlussmarke.
        - `tools/backup/offsite-restore-check.sh` prüft eine solche Sicherung.
        - Gemeinsame Prüfungen liegen in `tools/db-checks.sh`.
        - Das Image ist `tools/backup/Dockerfile`; ein neuer Schritt in der CI führt alle Prüfungen aus.
      - Probe auf Railway: Wiederherstellung auf 2026-12-13 23:30 UTC in einen eigenen Dienst. `pitr-check.sh` lief in einem Hilfsdienst und meldete «passed»: 32 Migrationen, 1692 Schemaobjekte gleich, `audit_log` bis zum Ziel gleich, AE001 greift. Das Kontobuch der Vorschau ist noch leer. Beide Dienste und das Volume sind danach gelöscht.
      - Abweichung vom Plan: Für die Sicherung ausserhalb nehme ich s3cmd statt rclone. rclone fragt das Objekt nach dem Hochladen ab, und das darf ein Schlüssel nicht, der nur hochladen darf.
      - Dazu behoben: zwei wackelige Browser-Tests der CI, beide von abgebrochenen Verbindungen zum Dev-Server. Der Stripe-Ersatz sendet ein Ereignis noch einmal; Abfragen in `expect.poll` gehen über `pollGet`. CI für `b697e15` grün (Lauf 49233632784), ohne wackelige Tests.
      - F-78 ergänzt um das, was Alexander anlegt: Schlüsselpaar mit `age-keygen`, Bucket mit Versionierung und Regeln für den Lebenszyklus, Zugang, der nur hochladen darf.
      - Tests: siehe `docs/berichte/29-bereitstellung.md`.
  - **Teil 6, Produktion:** wartet auf F-79.
  - **Teil 7, Ende-zu-Ende-Tests im Stripe-Testmodus (F-82, Weg A; PRD Abschnitt 12):**
    - **Plan:**
      - Checkout, Kündigung und Zahlungsrettung laufen gegen Stripe selbst, in einer eigenen Sandbox «Aera CI». Dazu kommen der Kauf als Gast und die Pause (Kriterium 6).
      - Die Tests laufen nachts und von Hand in einem eigenen Workflow, nicht bei jedem Push.
      - Die Stripe-CLI reicht die Thin-Ereignisse der Sandbox an den Web-Server weiter.
      - Jeder Kunde hängt an einer eigenen Testuhr (`STRIPE_TEST_CLOCKS`, nur mit Testschlüssel, nie in Produktion). So lassen sich Verlängerung, Ende, Rettung und Pause ohne Warten prüfen.
      - Was eine Person neben dem Produkt bei Stripe tut (Angaben für das Konto, Zeit vorrücken), erledigt der Test mit dem Schlüssel der Sandbox.
    - **Gebaut:**
      - Konfiguration `STRIPE_TEST_CLOCKS`; der Anbieter legt mit ihr zu jedem Kunden eine Testuhr an.
      - Werkzeuge für den Testmodus in `@aera/payments/test-mode`: Konto freischalten, Uhr finden und vorrücken, Abo lesen, die nächste Zahlung ablehnen lassen, Uhren aufräumen.
      - `apps/web/e2e/testmodus/` mit 6 Tests: Kauf als Gast mit Karte; Beitritt mit Karte und automatische Verlängerung; Beitritt mit TWINT; Kündigung zum Periodenende; Zahlungsrettung über den Link in der E-Mail; Pause und Weiterlaufen.
      - `apps/web/playwright.stripe.config.ts` und `.github/workflows/stripe-testmodus.yml`; die Stripe-CLI läuft als Image, festgelegt auf Version und Digest.
    - **Abnahme:** Ein Lauf des Workflows ist grün. Kriterien 5 und 6 gelten dann auch im Testmodus als belegt.
    - **Stand (14.12.2026):** gebaut, Unit-Tests grün; die Tests gegen Stripe sind noch nie gelaufen. Diese Umgebung erreicht Stripe nicht. Der erste Lauf wartet auf die Sandbox «Aera CI» und die zwei Secrets in GitHub (siehe F-82). Was erst dieser Lauf zeigt, steht im Bericht (Teil 7).
  - **Bericht** `docs/berichte/29-bereitstellung.md` mit allem, was auf Railway angelegt ist, und einem Ablauf, nach dem die Produktion entsteht.
  - **Neue Fragen:** F-78 (Sicherung ausserhalb von Railway), F-79 (Produktion vor Domain und Stripe-Freigabe), F-80 (Row Level Security, nach Teil 1), F-81 (Umgebungen je Pull Request, nach Teil 3).
- **Stand:** in Arbeit. Teile 1 und 2 sind gebaut. Teil 3 ist auf Railway eingerichtet bis auf die Stripe-Schlüssel (13.12.2026). Teil 4 wartet auf F-81. In Teil 5 ist die Probe auf Railway bestanden; die Sicherung ausserhalb wartet auf F-78 (14.12.2026). Teil 6 wartet auf F-79. Teil 7 (Tests im Stripe-Testmodus, F-82) ist gebaut; der erste Lauf wartet auf die Sandbox «Aera CI» (14.12.2026). Bisher stand hier: Vorab steht eine **Vorschau** zum Anschauen (Zustimmung am 12.12.2026): Projekt «Aera», Umgebung «vorschau», ohne Stripe, E-Mails nur an Mailpit. Siehe `docs/berichte/vorschau-railway.md`.


### 30. Entscheide aus den offenen Fragen umsetzen

- **Auftrag (Alexander, 15.12.2026, im Chat):** «Analysiere alles und dann sollen die offenen Fragen abgearbeitet werden!» Bei allen Fragen, die nicht an PRD Abschnitt 2, an Rechtstexten oder an einem Konto hängen, hat Alexander die Entscheidung Claude überlassen: Der Vorschlag gilt (Stand «entschieden (Claude)» in `docs/OFFENE-FRAGEN.md`). Erledigte Fragen werden dort durchgestrichen.
- **Was gebaut wird:** der Vorschlag jeder Frage, wo er noch fehlt. Je Frage Tests, Fotos bei 390 und 1440 px für neue oder geänderte Ansichten, ein Nachtrag im Bericht `docs/berichte/30-entscheide.md` und ein Commit. Danach wird die Frage durchgestrichen.
- **Reihenfolge:**

  | Teil | Fragen | Inhalt | Stand |
  | --- | --- | --- | --- |
  | 1 | F-68, F-77, F-40, F-65, F-37, F-43, F-32 | Favicon; Rückweg nach dem zweiten Faktor; Trinkgeld-Beträge je Währung; Hinweis bei doppelter Mitgliedschaft; Geburtsdatum nach der Auszahlung fest, Messereignisse 90 Tage; Bildbeschreibung; «Speichert …» mit Wiederholung | erledigt |
  | 2 | F-33, F-34, F-50 | Anmeldelink in einem anderen Browser; Wiederherstellungscodes; Weg nach der Anmeldung in den Fan-Bereich | erledigt |
  | 3 | F-05, F-38, F-31, F-39 | FAQ und «Termine» im Baukasten; Schrift, Logo und dunkler Modus; Sprachwahl und `/en`; Währung aus der Browsersprache | erledigt |
  | 4 | F-44, F-47, F-46, F-41, F-59 | Länge des Anrisses; Serien; Kommentare, Reaktionen und Anpinnen mit Anzeigename; Follower-Stufe; Zugang zu gelöschten Käufen | erledigt |
  | 5 | F-12, F-63, F-53, F-54 | Pro-Tarif durch Admins; Stufe mit Mitgliedern löschen; Auszahlungskonto der erziehungsberechtigten Person und Ablehnung; Kontolöschung mit Auszahlungskonto | erledigt |
  | 6 | F-49, F-72, F-48 | Meldegründe, Widerspruch und Rückmeldung; Aufrufe und Kaufquote; Kurzlinks und Herkunft | erledigt |

- **Nicht in diesem Abschnitt:** was nur Alexander lösen kann (Liste oben in `docs/OFFENE-FRAGEN.md`), und F-45, das an F-22 hängt.
- **Stand:** erledigt (15.12.2026). Alle 26 Fragen der sechs Teile sind gebaut, je mit Commit und Nachtrag im Bericht `docs/berichte/30-entscheide.md`, und in `docs/OFFENE-FRAGEN.md` durchgestrichen. Dort sind jetzt 67 Fragen erledigt; 19 warten auf Alexander (F-17 bis F-27, F-45, F-52, F-56, F-57, F-78, F-79, F-85, F-86), F-45 hängt an F-22.

---

### 31. Studio nach den Bildern vom 16.12.2026 (F-87)
- **Auftrag (16.12.2026):** Das Studio soll aussehen und können, was elf Bilder zeigen (`vorlagen/studio-2026-12-16/`). Dazu gehören Funktionen aus Stufe 2 und 3 der PRD. Rückfragen und Antworten in F-87: erst das Aussehen, dann die neuen Funktionen einzeln; Twitch, YouTube und Kick gegen einen Nachbau, freigeschaltet mit Alexanders Entwickler-Apps; Kurse ohne Video bis F-22.
- **Was die Bilder zeigen:**
  - **Rahmen:** dunkle Kopfleiste wie bisher (Seite, Studio, Als Fan ansehen, Stand der Seite, Erstellen, Konto). Seitenleiste mit Name und Adresse der Seite, neun Bereichen (Start, Inhalte, Angebote, Community, Live, Mitglieder, Einnahmen, Auswertungen, Einstellungen) und einem Suchfeld unten. Jeder Bereich hat einen Titel mit Punkt und eine zweite Zeile in Instrument Serif kursiv («Einstellungen. So arbeitet dein Studio.»).
  - **Start:** vier Kennzahlen (Umsatz heute mit Vergleich zu gestern, Umsatz im Monat, aktive Mitglieder, neue Mitglieder diese Woche), Verlauf des wiederkehrenden Monatsumsatzes über 6 Monate, offene Aufgaben mit Frist, letzte Zahlungen mit Brutto und Netto, Live und Kanäle.
  - **Inhalte:** Reiter Beiträge, Sammlungen, Kurse; Filter mit Zahlen; Tabelle mit Bild, Zugang, Status, Aufrufe, Käufe, Umsatz; Wochenkalender «Geplant»; Sammlungen mit Zahl der Beiträge.
  - **Beitrag bearbeiten:** drei Spalten: Inhalt, «Verkauf und Zugang» (Zugang, ab Stufe, Einzelpreis, früher Zugang, Milchglas mit Stärke und sichtbarem Anfang, im Forum ankündigen, Rundnachricht an Mitglieder), «So sehen es Nicht-Mitglieder» mit Handy und Desktop.
  - **Angebote:** Stufen als Karten mit Mitgliedern und Vorteilen, Produkte mit Verkäufen, Trinkgeld mit vorgeschlagenen Beträgen und Nachricht, Aktionen (Codes, Probezeit) mit Einlösungen.
  - **Community:** Reiter Forum, Kanäle, Postfach; «Rundnachricht schreiben»; Forum mit Bereichen, Wertungen, Moderation und Regeln; Postfach in drei Spalten mit Mitglied und Notiz.
  - **Live:** verknüpfte Kanäle bei Twitch, YouTube und Kick, Abos abgleichen, Alerts im Stream mit Vorschau, nächste Streams, Stream-Ziel.
  - **Mitglieder:** Suche, Segmente mit Zahlen («Neu diese Woche», «Zahlung fehlgeschlagen», «Kündigung vorgemerkt», «Top-Unterstützer», eigene), Tabelle mit Gesamtumsatz und Status, Spalte rechts mit Kennzahlen, Herkunft, Notiz, Verlauf, «Nachricht schreiben» und «Gratis-Monat schenken».
  - **Einnahmen:** verfügbarer Saldo, nächste Auszahlung, Rhythmus, Zahlungen nach Art gefiltert mit Zahlungs- und Plattformgebühr, Auszahlungen, Belege und Steuern.
  - **Auswertungen:** Monatsumsatz, Kündigungsrate, gerettete Zahlungen, Umsatz pro Mitglied, «Vom Besuch zum Mitglied», Umsatz nach Erlösart, nach Beitrag und Herkunft neuer Mitglieder.
  - **Einstellungen:** Reiter Funktionen, Design, Adresse und Domain, Auszahlung, Team, Anbindungen, Exporte; auf breiten Bildschirmen alle Karten nebeneinander.
- **Nicht übernommen:** die Beispielzahlen und -namen der Bilder. «Mein Bereich» (Seite im Bearbeitungsmodus) und die Fan-Ansicht zeigen die Bilder nicht; sie bleiben, wie sie sind.
- **Teile** (je mit Tests, Fotos bei 390 und 1440 px, axe, Bericht `docs/berichte/31-studio.md` und Commit):
  1. **Rahmen und Aussehen:** Seitenleiste, Titel, Reiter und Aufbau jeder Ansicht nach den Bildern, mit den Daten, die es schon gibt. Was neue Daten braucht, zeigt bis zu seinem Teil den Leerzustand nicht an. Am Handy bleiben Dock und «Mehr».
  2. **Neue Zahlen und Listen:** Vergleich mit gestern, Verlauf des Monatsumsatzes, Kündigungsrate, Umsatz pro Mitglied, «Vom Besuch zum Mitglied», Umsatz nach Erlösart; Kalender «Geplant»; Segmente, Kennzahlen und Verlauf je Mitglied; Filter der Zahlungen nach Art; Suche in der Seitenleiste (braucht eine Suche über Beiträge, Mitglieder und Zahlungen); Postfach in drei Spalten und Spalte rechts in «Mitglieder». PRD ST-2, ST-4, ST-6.
  3. **Beitrag bearbeiten** in drei Spalten mit Vorschau für Handy und Desktop, Stärke des Milchglases und sichtbarer Anfang. PRD M-1 ff.
  4. **Aktionen:** Rabattcodes, Probezeit, Gratis-Monat schenken. PRD E-10.
  5. **Früher Zugang und Rundnachricht** an Mitglieder und Segmente. PRD V-10, D-5. Geteilt in 5a (früher Zugang für höhere Stufen) und 5b (Rundnachricht, Regeln in F-93).
  6. **Forum:** Bereiche, Themen, Antworten, Wertungen, Zugriff je Stufe, Moderation, Regeln, Milchglas für gesperrte Bereiche. PRD FO-1 ff., M-13. Geteilt in 6a (Bereiche mit Zugriff je Stufe, Themen, verschachtelte Antworten, Wertungen, Milchglas, Fan-Ansicht), 6b (6b-1 Regeln, Kennzeichen, Anpinnen, Ankündigung, Sperren, Beantwortet; 6b-2 Moderation; Regeln in F-95) und 6c (Folgen, Mitteilungen, Suche, Erwähnungen); Regeln in F-94. 6c ist nach F-96 in vier Stücke geteilt: 6c-1 Folgen und Speichern (wer ein Thema erstellt oder antwortet, folgt ihm; «Folgen», «Nicht mehr folgen», «Speichern»; Listen «Gefolgt» mit der Zahl neuer Antworten und «Gespeichert»), 6c-2 Suche über Titel, Text und Antworten im gewählten Bereich oder in allen, nur in lesbaren Bereichen, 6c-3 Erwähnungen mit «@» (Vorschläge aus Mitgliedern, Followern, Team und wer im Forum geschrieben hat), 6c-4 Glocke in der Kopfleiste von Aera mit Antworten in gefolgten Themen, Erwähnungen, neuen Beiträgen, Rundnachrichten und Antworten im Postfach, dazu die gebündelte E-Mail fürs Forum, je Seite abbestellbar. Später: FO-16, FO-10.
  7. **Kanäle** je Stufe mit Threads, Reaktionen und Moderation. PRD C-1 bis C-3; Regeln in F-98. Geteilt in 7a (Kanäle im Studio unter «Community › Kanäle» mit Stufe fürs Lesen und Schreiben, Schalter unter «Einstellungen › Funktionen», Reiter «Kanäle» auf der Seite mit Schloss für gesperrte Kanäle, Nachrichten in Echtzeit über WebSocket, Threads in einer Spalte daneben, Bearbeiten und Löschen eigener Nachrichten, gelesen je Kanal), 7b (Reaktionen mit sechs festen Emojis, Erwähnungen mit «@», bis 4 Bilder je Nachricht, Glocke für Erwähnungen und Antworten in Threads) und 7c (Moderation gemeinsam mit dem Forum: Meldungen, Wortliste mit Freigabe, Stummschalten, Seitensperre, Entfernen durch das Team). C-4 und C-5 später.
  8. **Team mit Rollen:** Redaktion, Moderation, Postfach, Finanzen; Einladen. PRD ST-9.
  9. **Live:** Streams planen, nächste Streams, Stream-Ziel; Twitch, YouTube und Kick verknüpfen gegen einen Nachbau, Abos abgleichen. PRD SW-2, SW-4, SA-1 bis SA-6, E-11. Freischalten wartet auf Alexanders Entwickler-Apps (PRD Abschnitt 2).
  10. **Kurse ohne Video:** Module und Lektionen aus Text, Bild, Audio und Datei, Zugriff über `entitlements`. PRD K-1 ff.; Video mit F-22.
  11. **Einnahmen:** Belege und Steuern (Monatsabrechnung, Jahresübersicht). «Jetzt auszahlen» wartet auf F-88.
  - Blockiert: eigene Domain (F-23).
- **Regeln:** Jede neue Funktion geht über die eine Zugriffsprüfung (`entitlements`), filtert nach `creator_id` und bucht Geld nur über das Kontobuch. Neue Tabellen und Routen kommen in die Mandantenmatrix; jede neue Ansicht in die Liste der Seiten für axe (Abschnitt 28).
- **Stand:** in Arbeit (16.12.2026). Teil 1 fertig. Teil 2 ist in fünf Stücke geteilt (2a Zahlen auf Start und Auswertungen, 2b Inhalte mit «Geplant», 2c Mitglieder, 2d Postfach, 2e Suche); Teil 2 ist fertig (2a bis 2e, Bericht `docs/berichte/31-studio.md`); in 2c fehlen nur «Top-Unterstützer» und «Segment anlegen» (F-89). Teil 3 ist in drei Stücke geteilt (3a Editor in drei Spalten mit Vorschau, 3b «Sichtbarer Anfang» in Absätzen, 3c fett, kursiv, Link und Liste); 3a ist fertig (17.12.2026; Stärke mit drei Stufen bis F-90), 3b auch (17.12.2026: ein, zwei oder drei Absätze, der letzte bleibt gesperrt), 3c auch (17.12.2026: fett, kursiv, Link und Liste als kleiner Teil von Markdown im Text, nie als rohes HTML ausgeliefert). Teil 3 ist fertig. Teil 4 ist in drei Stücke geteilt (4a Rabattcodes in Prozent, 4b Codes mit Probezeit, 4c «Gratis-Monat schenken»; Regeln in F-92); 4a ist fertig (17.12.2026: Codes im Studio unter «Angebote», Einlösen beim Beitreten, Stripe-Gutschein je Bedingung, 100 % ohne Buchung), 4b auch (17.12.2026: Codes mit 1 bis 30 Tagen Probezeit, Zahlungsart beim Beitreten, Probezeit bei Stripe, Erinnerung `TRIAL_REMINDER_DAYS` vor dem Ende, danach voller Preis; in der Probezeit nur Kündigen), 4c auch (17.12.2026: «Gratis-Monat schenken» unter «Mitglieder» verschiebt die nächste Zahlung bei Stripe um einen Monat, ohne Belastung und ohne Gebühr, mit E-Mail an das Mitglied; nur für Mitglieder, die gerade bezahlen). Teil 4 ist fertig. Teil 5 ist in zwei Stücke geteilt (5a früher Zugang, 5b Rundnachricht); 5a ist fertig (18.12.2026: «Früher Zugang für …» in «Beitrag bearbeiten» mit 12, 24, 48 oder 72 Stunden oder 7 Tagen für die Stufen des Beitrags ausser der günstigsten, gezählt ab der Veröffentlichung, über die eine Zugriffsprüfung; Fans sehen, ab wann der Beitrag für sie frei wird); 5b ist fertig (18.12.2026: «Rundnachricht schreiben» in «Community» an alle Mitglieder, einzelne Stufen oder Follower, mit Status, Mitgliedsdauer und Kauf als Filter, Zahl der Empfänger vor dem Senden, Text bis 2000 Zeichen mit einem Bild oder einer Datei, höchstens `BROADCASTS_PER_DAY` am Tag; ins Postfach der Fans «Von deinen Seiten» und per E-Mail, abbestellbar je Seite; der Schalter im Editor heisst «Rundnachricht an Mitglieder» und geht bei frühem Zugang in zwei Wellen; «Community» erscheint auch mit Mitgliedschaften). Teil 5 ist fertig. Teil 6 ist in drei Stücke geteilt (6a Kern, 6b Moderation, Regeln und Kennzeichen, 6c Folgen, Mitteilungen, Suche und Erwähnungen; Regeln in F-94); 6a ist fertig (18.12.2026: Bereiche mit Schranken für Lesen, Themen erstellen und Antworten über die eine Zugriffsprüfung, Themen als Text, Bild, Link und Umfrage, verschachtelte Antworten, Wertungen, Sortierung «Beliebt, Neu, Unbeantwortet, Beste, Umstritten», gesperrte Themen nur mit Titel; im Studio unter «Community» › «Forum», auf der Seite als Reiter «Forum» und «Aus dem Forum» auf «Start»; offen bis 6b: Moderation, Regeln, Kennzeichen, Melden, Stufen-Abzeichen; «Als Fan ansehen» zeigt im Forum nur einen Hinweis). 6b ist in zwei Stücke geteilt (6b-1 Kennzeichen, Regeln, Anpinnen, Ankündigung, Sperren, Beantwortet und Stufe am Namen; 6b-2 Moderation mit Meldungen, Wortfilter, Prüfung des ersten Beitrags, Sperre und Stummschalten; Regeln in F-95); 6b-1 ist fertig (18.12.2026: Karten «Regeln» und «Kennzeichen» rechts im Studio, Regeln über «Thema erstellen», Kennzeichen beim Erstellen und als Filter, bis 3 angepinnte Themen je Bereich zuerst, Ankündigungen des Teams, «Für Antworten sperren» friert Antworten, Wertungen und Umfrage ein, «Als Antwort markieren» durch die Person oder das Team mit «Beantwortet», Stufe am Namen; offen bis 6b-2: Karte «Moderation», «Gemeldet»; später: Mitgliedsdauer am Namen und Abzeichen für Mitglieder); 6b-2 ist in drei Stücke geteilt: 6b-2a Meldungen, 6b-2b Zurückhalten mit Wortfilter und erstem Beitrag, 6b-2c Sperre und Stummschalten. 6b-2a ist fertig (18.12.2026): «Melden» an Themen und Antworten mit «Verstösst gegen die Regeln der Seite» an das Team oder «Rechtswidrig» an die Moderation von Aera; Karte «Moderation» mit «Meldungen offen» und «Prüfen»; Warteschlange mit «Entfernen» (Begründung per E-Mail) und «Verwerfen»; «Gemeldet» nur für das Team; das Team erfährt nicht, wer gemeldet hat; Sperren der Moderation von Aera für Forum-Themen und -Antworten. 6b-2b ist fertig (18.12.2026): «Automatischer Filter» mit Wortliste (bis 100 Einträge, ganze Wörter, gross und klein egal) und «Neue Mitglieder: erster Beitrag wird geprüft» als Schalter in der Karte «Moderation»; was wartet, trägt «Wird geprüft» und ist bis zur Freigabe nur für die Person und das Team da; Warteschlange «Beiträge freigeben» mit «Freigeben» und «Ablehnen» (Begründung per E-Mail). 6b-2c ist fertig (18.12.2026): Die Sperre der Seite gilt auch im Forum; «Stummschalten» an Thema und Antwort für 1, 7 oder 30 Tage nur im Forum oder «Sperren» für die ganze Seite, über die eine Zugriffsprüfung; Gesperrte und Stummgeschaltete lesen weiter und sehen den Grund, schreiben, werten und stimmen aber nicht mehr ab; Karte «Moderation» mit «N Personen stummgeschaltet oder gesperrt» und Liste mit «Aufheben». Teil 6b ist fertig. 6c-1 ist fertig (19.12.2026): Wer ein Thema erstellt oder darin antwortet, folgt ihm; «Folgen», «Nicht mehr folgen», «Speichern» und «Nicht mehr speichern» im Thema; auf der Seite unter «Deine Themen» die Listen «Gefolgt» (neueste Antwort zuerst, mit «N neue Antworten» seit dem letzten Öffnen) und «Gespeichert» (zuletzt gespeichert zuerst), beide nur mit lesbaren Themen. 6c-2 ist fertig (19.12.2026): Suchfeld über der Themenliste, im gewählten Bereich oder in allen, auch in «Gefolgt» und «Gespeichert»; gefunden wird ein Thema, wenn jedes Wort (vom Wortanfang an) in Titel, Text oder Antworten steht; nur in Bereichen, die die Person lesen darf, aus gesperrten Bereichen findet die Suche nichts, auch nicht den Titel. 6c-3 ist fertig (19.12.2026): Beim Tippen von «@» in «Antwort schreiben» und beim Erstellen eines Themas schlägt das Feld Mitglieder und Follower der Seite, wer im Forum geschrieben hat, und das Team als einen Eintrag unter dem Namen der Seite vor; nur wer dort schreiben darf, bekommt Vorschläge; gesperrte und gelöschte Konten nicht; der Server speichert eine Erwähnung nur, wenn der Name im Text steht; Erwähnungen stehen fett. 6c-4 ist in zwei Stücke geteilt (6c-4a Glocke, 6c-4b E-Mails fürs Forum). 6c-4a ist fertig (19.12.2026): Die Glocke steht in jeder Kopfleiste einer angemeldeten Person und meldet Antworten in gefolgten Themen (eine Zeile je Thema), Erwähnungen (das Team als eine Zeile unter dem Namen der Seite), jeden neuen Beitrag für alle, die ihn ganz lesen dürfen (F-97, bei frühem Zugang in Wellen), Rundnachrichten und Antworten im Postfach. Beim Anzeigen prüft sie den Zugriff erneut. Gelesen wird über die Zeile, «Alle als gelesen markieren» oder das Öffnen von Thema, Gespräch oder Nachricht. 6c-4b ist fertig (19.12.2026): E-Mails fürs Forum, über die Antworten in einem gefolgten Thema höchstens eine je Thema, bis die Person es wieder öffnet, über Erwähnungen eine je Erwähnung (nicht an das Team als Ganzes); nur an Personen, die das Thema lesen dürfen; nur der Titel des Themas, nie der Text; was auf die Freigabe wartet, erst bei der Freigabe; beide Arten je Seite abbestellbar, über den Link in der E-Mail und unter «Benachrichtigungen» (Karte «Forum»). Teil 6c ist fertig, damit Teil 6. «Moderatoren» kommt mit Rollen im Team (ST-9, Stufe 2). Teil 7 ist nach F-98 in drei Stücke geplant (7a, 7b, 7c; 19.12.2026). 7a ist fertig (19.12.2026): Kanäle im Studio unter «Community › Kanäle» mit Stufe fürs Lesen und fürs Schreiben, Reiter «Kanäle» auf der Seite mit Schloss und ohne Nachrichten für gesperrte Kanäle, Nachrichten in Echtzeit über WebSocket (nur IDs, Inhalt über die eine Zugriffsprüfung), Threads eine Ebene tief in einer Spalte daneben, eigene Nachrichten bearbeiten und löschen, Punkt für Neues je Kanal, `CHANNEL_MESSAGES_PER_USER_PER_MINUTE`, Plattform-Schalter «In Kanälen schreiben»; Sperre und Stummschalten aus dem Forum gelten auch hier; nicht auf «Start», nicht im Onboarding, «Als Fan ansehen» nur mit Hinweis (Bericht `docs/berichte/31-studio.md`, Teil 7a). 7b ist in drei Stücke geteilt (7b-1 Reaktionen, 7b-2 Erwähnungen und Glocke, 7b-3 Bilder). 7b-1 und 7b-2 sind fertig (19.12.2026): sechs feste Reaktionen mit Zahl, nie mit Namen, `CHANNEL_REACTIONS_PER_USER_PER_MINUTE`; «@» schlägt wie im Forum Mitglieder, Follower, wer in den Kanälen geschrieben hat, und das Team vor, Erwähnungen stehen fett; die Glocke meldet Erwähnungen und Antworten in Threads, in denen man geschrieben hat, prüft beim Anzeigen den Zugriff erneut und führt mit `#kanal-…-thread-…` direkt in Kanal oder Thread; keine E-Mails (Bericht `docs/berichte/31-studio.md`, Teil 7b-1 und 7b-2). 7b-3 ist fertig (19.12.2026): bis 4 Bilder je Nachricht und Antwort im Thread, geprüft wie im Forum (Zweck `channel_image`), auch ohne Text; sichtbar nur für wer den Kanal lesen darf; beim Löschen in den Papierkorb; höchstens `CHANNEL_PICTURES_PER_USER_PER_DAY` am Tag; der Speicher lässt jetzt auch die Seiten der Creator (Subdomains) hochladen, was Bilder von Fans im Forum erst möglich macht (Bericht `docs/berichte/31-studio.md`, Teil 7b-3). Teil 7b ist fertig. 7c ist in drei Stücke geteilt (7c-1 Meldungen und Entfernen, 7c-2 Wortliste mit Freigabe, 7c-3 Stummschalten und Sperren aus dem Kanal). 7c-1 ist fertig (20.12.2026): «Melden» an fremden Nachrichten mit «Verstösst gegen die Regeln der Seite» an das Team oder «Rechtswidrig» an die Moderation von Aera; das Team entfernt jede Nachricht mit einer Begründung, die die Person per E-Mail bekommt; Karte «Moderation» unter «Community › Kanäle» mit «Meldungen offen» und Warteschlange mit «Entfernen» und «Verwerfen»; das Team erfährt nicht, wer gemeldet hat; von Aera gesperrte Nachrichten verschwinden wie entfernte, ihre Bilder für alle (Bericht `docs/berichte/31-studio.md`, Teil 7c-1). 7c-2 ist fertig (20.12.2026): Der automatische Filter des Forums gilt mit derselben Wortliste auch in den Kanälen; was ein Fan mit einem Wort der Liste schreibt, trägt «Wird geprüft» und ist bis zur Freigabe nur für die Person und das Team da, ohne Antworten, Reaktionen und Glocke; Schalter, Wortliste und Warteschlange «Nachrichten freigeben» mit «Freigeben» und «Ablehnen» (Begründung per E-Mail) in der Karte «Moderation»; eine Änderung, die ein neues Wort der Liste bringt, wird abgewiesen (Bericht `docs/berichte/31-studio.md`, Teil 7c-2). 7c-3 ist fertig (20.12.2026): «Stummschalten» an jeder Nachricht eines Fans für das Team, mit 1, 7 oder 30 Tagen oder «Sperren», dieselbe Einstellung wie im Forum; Karte «Moderation» mit «N Personen stummgeschaltet oder gesperrt» und Liste mit «Aufheben»; Stummgeschaltete sehen im Kanal den Hinweis statt des Schreibfelds (Bericht `docs/berichte/31-studio.md`, Teil 7c-3). Teil 7c ist fertig, damit Teil 7.

### 32. Seite und Fan-Ansicht nach den Bildern vom 17.12.2026 (F-91)
- **Auftrag (17.12.2026):** «Seite» (Bearbeitungsmodus in «Mein Bereich») und «Als Fan ansehen» sollen aussehen und können, was drei Bilder zeigen (`vorlagen/seite-2026-12-17/`). Fehlende Funktionen werden gebaut. Rückfragen und Antworten in F-91. Vor Teil 4 von Abschnitt 31.
- **Was die Bilder zeigen:**
  - **Bild 1, Seite:** Spalte links mit Name und Adresse, «Abschnitte» (Kopfbereich zuerst, jeder Abschnitt zum Ziehen, mit Auge zum Aus- und Einblenden, der gewählte dunkel, ausgeblendete mit «ausgeblendet»), «Abschnitt hinzufügen», «Aussehen» (Farbe aus sechs Farben, Titelbild und Profilbild «Ändern») und unten «Desktop» und «Handy». In der Mitte die Seite im Browserrahmen, «Klicke auf einen Text, um ihn zu ändern.»; der gewählte Abschnitt gestrichelt umrandet, mit Leiste (nach oben, nach unten, Auge, «Bearbeiten»). Im Kopfbereich die Zahl der Mitglieder und Beiträge. Rechts «Deine Seite ist live.» mit Adresse und «Link kopieren», Umsatz diesen Monat, neue Mitglieder, offene Aufgaben, «Als Nächstes» mit Links, unten «Zuletzt gespeichert» und «Seite offline nehmen».
  - **Bild 2, Als Fan ansehen:** grüne Leiste «So sehen Fans deine Seite. …», «Ansehen als» und «Desktop»/«Handy». Titelbild mit runden Ecken, Profilbild, Name, Arten, Satz in Instrument Serif kursiv, Chips (Mitglieder, Beiträge, nächster Stream), «Mitglied werden» und «Trinkgeld geben» rechts. Reiter Start, Mitgliedschaft, Beiträge, Shop, Forum. Auf «Start»: Mitgliedschaft mit «Monatlich»/«Jährlich» und «Preise in CHF», Karten mit Jahrespreis, Vorteilen mit Häkchen, «Beliebt» und farbigem «Beitreten»; «Neueste Beiträge» als Karten mit Bild; rechts Über mich, nächster Stream mit «Erinnern», Trinkgeld.
  - **Bild 3, öffentliche Seite:** Kopfleiste für Besucher mit «Creator suchen», «Anmelden», «Kostenlos starten». Abschnitte mit Titel und zweiter Zeile kursiv («Mitgliedschaft. Wähle, wie nah du dabei bist.», «Beiträge. Neu aus dem Studio.», «Shop. Einmal kaufen, behalten.»), Beitragskarten mit Bild oder Milchglas und Schild («Für CHF 9.00 freischalten», «Mitglied werden»), Produktkarten mit Bild und «Kaufen», «Aus dem Forum» mit Wertungen, «Nächster Stream», «Über mich.» mit verknüpften Kanälen, Fuss mit «Betrieben mit aera», Impressum, Datenschutz, Melden.
- **Bild 2 und 3** zeigen dieselbe Seite verschieden breit: Ab breiten Bildschirmen steht die Spalte rechts (Bild 2), sonst folgen die Abschnitte untereinander (Bild 3).
- **Nicht übernommen:** die Beispielzahlen und -namen und `aera.example`.
- **Teile** (je mit Tests, Fotos bei 390 und 1440 px, axe, Bericht `docs/berichte/32-seite.md` und Commit):
  1. **Seite im Bearbeitungsmodus (Bild 1):** drei Spalten; Abschnitte links mit Ziehen, Auge und Auswahl; ausgeblendete Abschnitte (neue Spalte `hidden` in `page_sections`, Fans und Suchmaschinen sehen sie nicht); Leiste am gewählten Abschnitt; «Aussehen» links; Vorschau «Handy»; rechts vor dem Veröffentlichen die Checkliste wie bisher, danach «Deine Seite ist live.» mit Kennzahlen und «Als Nächstes» aus den offenen Aufgaben des Studios.
  2. **Kopfbereich und «Start» der Fan-Ansicht (Bild 2 und 3):** Kopf mit Chips; Zahl der Mitglieder mit Schalter in den Einstellungen (F-91 Punkt 1); «Monatlich»/«Jährlich»; «Beliebt» nach den neuen Mitgliedschaften (F-91 Punkt 2); Beitrags- und Produktkarten mit Bild; Spalte rechts; Titel mit zweiter Zeile; Kopfleiste für Besucher und Fuss.
  3. **Reiter als eigene Ansichten** mit eigener Adresse (F-91 Punkt 3), auch in «Als Fan ansehen». *Ist in Teil 2b gebaut*, weil «Start» die Reiter braucht.
  - Teil 2 ist in drei Stücke geteilt: 2a Kopf, «Beliebt», Monatlich/Jährlich, Kopfleiste und Fuss; 2b Reiter als Ansichten mit Adresse, «Start» mit Beitrags- und Produktkarten und der Spalte rechts; 2c Bilder für Produkte.
  - Forum-Ausschnitt, nächster Stream mit «Erinnern» und verknüpfte Kanäle in «Über mich» kommen mit Teil 6 und 9 von Abschnitt 31; bis dahin fehlen sie, statt erfundene Inhalte zu zeigen.
- **Regeln:** Was Fans sehen, geht weiter über die eine Zugriffsprüfung (`entitlements`); gesperrte Beiträge liefert der Server nur als Milchglas aus. Neue Spalten und Routen kommen in die Mandantenmatrix, neue Ansichten in die Liste der Seiten für axe.
- **Stand:** Teil 1 fertig (17.12.2026): Spalte links mit Abschnitten (Ziehen, Auge, Auswahl), «Abschnitt hinzufügen» und «Aussehen», Desktop/Handy, Leiste am gewählten Abschnitt mit «Bearbeiten», ausgeblendete Abschnitte (`page_sections.hidden`), Übersicht mit «Als Nächstes» und «Zuletzt gespeichert». Bericht `docs/berichte/32-seite.md`. Teil 2a fertig (17.12.2026): Zahlen im Kopf mit Schalter für die Zahl der Mitglieder (`pages.show_member_count`), «Beliebt» nach den neuen Mitgliedern der letzten `POPULAR_TIER_DAYS` Tage, Karten der Stufen mit «Beitreten», «Monatlich»/«Jährlich» bis in den Dialog, Titel mit zweiter Zeile, Kopfleiste für Besucher mit Suche, Fuss «Betrieben mit Aera». Teil 2b fertig (17.12.2026): Reiter als Ansichten mit eigener Adresse (`/mitgliedschaft`, `/beitraege`, `/shop`, Route `seite/[adresse]/[reiter]`), Wechsel ohne Neuladen mit «Zurück», alte Links `/#beitrag-…` weitergeleitet, Titel, kanonische Adresse und Sitemap je Ansicht; «Start» mit den drei neuesten Beiträgen als Karten (Bild oder Milchglas mit Schild), Produkten in Kurzform und «Über mich» und «Trinkgeld» in der Spalte rechts ab 1000 px Seitenbreite. Damit ist auch Teil 3 erledigt. Teil 2c fertig (17.12.2026): Bilder für Produkte (Art `product_image`, Spalte `products.image_id`), im Produktdialog hochgeladen und geprüft, durch die eine Zugriffsprüfung wie die Karte des Produkts geöffnet (gesperrt für alle, im Papierkorb nur für Käufer), auf den Karten im Shop und auf «Start». Abschnitt 32 ist fertig; Forum, nächster Stream und verknüpfte Kanäle folgen mit Abschnitt 31. Weiter mit Abschnitt 31 Teil 4.

## 4. Zuordnung der Abnahmekriterien

| Kriterium (PRD Abschnitt 13) | Abschnitt | Beleg |
| --- | --- | --- |
| 1 Seite mit Stufe und Beitrag in unter 15 Min., inkl. Stripe-Anmeldung | 28 (Bausteine in 5, 7, 8, 11, 18) | gemessener Playwright-Lauf im Stripe-Testmodus |
| 2 Mitgliedschaft mit Karte und TWINT, Zugriff innert 5 s | 20 (Zugriffszeit aus 19) | Ende-zu-Ende im Stripe-Testmodus mit Zeitmessung |
| 3 Zweites TWINT-Abo nutzt die bestehende Ermächtigung | 20 | Ende-zu-Ende im Stripe-Testmodus |
| 4 Beitrag mit Einzelpreis gesperrt; Datei nur mit signiertem Link | 9 (Teil Datei in 4) | Integrationstests auf Rohantworten und Bucket-Zugriff |
| 5 Zahlungsrettung; Abo läuft ohne Unterbruch weiter | 21 | Ende-zu-Ende mit Test Clock |
| 6 Pause für einen Monat, danach automatisch aktiv | 20 | Ende-zu-Ende mit Test Clock |
| 7 Bezahlte Nachricht ohne Antwort wird erstattet | 24 | Integrationstest mit Testmodus-Erstattung |
| 8 Brutto, Gebühren, Netto; Kontobuch je Zahlung null | 23 (Regel ab 2, Buchungen ab 18) | Datenbank-Constraint, Eigenschaftstests, Ende-zu-Ende |
| 9 Erstattung entzieht Zugriff, bucht Creator-Anteil zurück | 22 | Ende-zu-Ende im Stripe-Testmodus |
| 10 Doppelter Webhook bucht nicht doppelt | 18 | Integrationstest mit wiederholter Zustellung |
| 11 Patreon-Import mit persönlichen Einladungen | 26 | Integrationstest mit Patreon-Testdaten |
| 12 Eigene Domain mit Zertifikat innert 10 Min. | 17 | beschriebene, gemessene Prüfung mit Testdomain |
| 13 Meldung in Warteschlange; Sperre sofort, im Audit | 14 | Integrations- und Ende-zu-Ende-Test |
| 14 Vollständiger Export | 23 (Teil in 12) | Abgleich Export gegen Datenbank |
| 15 Mandantentrennung je API-Route | 28 (Werkzeug ab 2, wächst je Abschnitt) | Testmatrix, Build bricht bei fehlender Route |
| 16 Barrierefreiheit ohne kritischen Befund | 28 (Werkzeug ab 1, je Abschnitt) | axe über alle Seiten |

## 5. Zuordnung der Stufe-1-Anforderungen

| Bereich | IDs → Abschnitt |
| --- | --- |
| Creator-Seite | S-1 → 5 · S-2 → 17 · S-3, S-4 → 6 · S-5, S-6, S-7 → 11 |
| Inhalte | I-1, I-2, I-4 → 8 · I-3 → 9 · I-5, I-7, I-8 → 10 · I-6 → 16 |
| Erlösarten | E-1 → 7 und 20 · E-2 → 7 und 10 · E-3 → 8 und 19 · E-4, E-5 → 7 und 19 · E-6 → 7 und 19 · E-7 → 7 |
| Verkaufseinstellungen | V-1 bis V-4, V-6 → 8 · V-5 → 6 und 9 · V-7 → 7 · V-8 → 23 |
| Milchglas | M-1 bis M-9, M-12 → 9 · M-10 → 19 · M-11 → 9 und 11 |
| Direktkontakt | D-1 bis D-4 → 24 |
| Streaming | SW-1 → 25 |
| Bindung | B-1 → 21 · B-2, B-3 → 20 |
| Wachstum | W-1, W-2 → 26 · W-3 → 11, 19 und 23 |
| Fans | F-1 → 3 · F-2, F-3 → 19 · F-4 → 15 · F-5 → 19 und 20 · F-6 → 10 · F-7 → 15 |
| Studio | ST-1 → 5 · ST-2 → 12 und 23 · ST-3 → 23 · ST-4 → 12 · ST-5 → 18 und 23 · ST-6 → 12 und 23 |
| Onboarding | ON-1 → 3 und 5 · ON-2 bis ON-9, ON-11 → 5 · ON-10 → 11 und 18 |
| Mein Bereich | MB-1 bis MB-4, MB-7 → 6 · MB-5, MB-6, MB-8 → 11 (MB-6 aus 6 verschoben, mit der Checkliste) · MB-9 → 11 und 23 |
| Studio-Navigation | SN-1 bis SN-3 → 12 |
| Admin | A-1 → 18 und 27 · A-2, A-3, A-5, A-7, A-9, A-10 → 14 · A-4 → 14 und 27 · A-6, A-8 → 27 |

Damit sind alle 99 Anforderungen mit der Stufe 1 einem Abschnitt zugeordnet.

## 6. Qualität (PRD Abschnitt 12)

| Merkmal | Wo gemessen | Wie |
| --- | --- | --- |
| LCP Creator-Seite < 2,5 s auf dem Handy | 9, 13, 28 | Lighthouse CI, Handy-Profil |
| API p95 < 300 ms für Lesezugriffe | 12, 28 | k6 mit 10'000 Mitgliedern je Creator |
| Verfügbarkeit 99,9 % | 28, 29 | Überwachung und Alarm; Messung im Betrieb |
| Zugriff nach Kauf innert 5 s | 19, 20 | Zeitmessung im Ende-zu-Ende-Test |
| WCAG 2.2 AA | jeder Abschnitt mit Oberfläche, 28 | axe plus Tastatur- und Screenreader-Prüfung |
| Browser: die zwei neuesten Versionen von Safari, Chrome, Firefox, Edge | jeder Abschnitt, 28 | Playwright mit drei Engines; echtes Safari und Edge in 28 |
| Last 10'000 Mitglieder je Creator | 12, 28 | Testdaten und k6. Die 1'000 Live-Zuschauer gehören zu Live in Stufe 3 |
| Abdeckung ≥ 90 % für Zahlung und Zugriff | 2, 18 bis 24 | v8-Abdeckung, im CI erzwungen |
| Überwachung | 1 (Logs), 28 (Alarme) | Fehlererfassung nach F-21 |

---

## 7. Was ich von Alexander brauche

| Was | Wofür | Bis wann |
| --- | --- | --- |
| Ja zum Plan und Antworten auf `docs/OFFENE-FRAGEN.md` | Start von Abschnitt 1 | jetzt |
| **Stripe-Testzugang:** Konto mit Connect als Plattform, TWINT und SEPA im Testmodus aktiv, Testschlüssel über den sicheren Weg der Umgebung (nie im Chat, nie im Repository), Freigabe von `api.stripe.com` im Netzwerk dieser Umgebung (F-26) | Abschnitte 18 bis 24 | HALT B |
| **E-Mail-Dienst** (F-18): Resend ist gebaut (`MAIL_TRANSPORT=resend`). Es fehlen deine Bestätigung von Resend, eine bei Resend geprüfte Absenderdomain (F-23) und der Schlüssel in der Umgebung, in der gebaut wird | echter Versand; lokal reicht Mailpit | spätestens HALT C |
| **Railway-Zugang** und Zustimmung | Abschnitt 29 | HALT C, nicht vorher |
| **Cloudflare** mit Zone für die Domain und Cloudflare for SaaS; Domain (F-23) | Abschnitt 17 | sobald entschieden |
| **Apple- und Google-Anmeldung** (F-24) | echter Test in Abschnitt 3 | vor Abschnitt 28 |
| **Patreon-API-Client und Testkonto** (F-25) | Abschnitt 26 | vor Abschnitt 26 |
| **Video-Dienst** (F-22) | Abschnitt 16 | sobald entschieden |
| **Dienst für die Inhaltsprüfung** (F-20), **Fehlererfassung** und Alarmempfänger (F-21) | Abschnitte 14 und 28 | vor diesen Abschnitten |
| **Rechte an Bildern und Audio** der Startseite (F-01) und die Einzelheiten zum Entdeckungs-Feed (F-29) | Abschnitt 13 | erhalten am 12.12.2026 |
| **Rechtstexte und Impressum** (F-17) | TWINT verlangt ein Impressum; Livegang | vor HALT C |
| **Freigabe von `database.clamav.net`** im Netzwerk dieser Umgebung (F-30) | nicht mehr nötig: ClamAV läuft mit den mitgelieferten Definitionen; die Produktion aktualisiert sie (Abschnitt 29) | – |

Hinweis zum Tor «Vor Stufe 1» (PRD Abschnitt 13): Stripe-Freigabe, Rechtsform und Steuerrolle sind für den Livegang nötig, nicht für den Bau. Gebaut wird gegen den Testmodus.

---

## 8. Vorausschau Stufen 2 bis 4

Diese Stufen werden erst nach der Abnahme von Stufe 1 genau geplant. Damit sie nichts umbauen müssen, gilt schon in Stufe 1:

- **Zugriffsrechte:** `entitlements` kennt alle Ressourcen- und Quelltypen der PRD (tier, post, product, course, live_event, pass; subscription, order, gift, loyalty, manual). Zeitpass, Geschenke, Treue und Kurse brauchen keine neue Prüfung.
- **Zugangsregeln je Beitrag:** Sie sind eine eigene Tabelle mit mehreren Regeln je Beitrag. Mitgliederpreis (V-9), Zeitregeln (V-10), Mengen (V-11) und Miete (V-12) kommen als neue Regelarten dazu.
- **Preise:** Sie sind eigene, versionierte Einträge mit Währung. Probezeit, Rabattcodes, Aktionen und Bundles (E-8 bis E-10) hängen sich daran.
- **Kontobuch:** Es bucht auf beliebig viele Empfänger. Splits und Mitwirkende (P-1 bis P-3) brauchen keinen Umbau.
- **Team:** `creator_members` hat von Anfang an Rollen; Team-Rollen (ST-9) schalten nur weitere frei.
- **Zahlungsanbieter:** Er liegt hinter einer Schnittstelle. Der In-App-Kauf der iOS-App (F-9) wird als weitere Quelle von Berechtigungen angebunden.
- **Echtzeit:** Die WebSocket-Schicht ist allgemein nach Kanälen aufgebaut, für Community (C-1 bis C-5), Forum (FO-*), Live-Chat (L-4) und Overlays (SW-2, SW-3).
- **Abschnittstypen der Seite:** Sie sind erweiterbar (Forum, Kurse, Live, Termine).
- **Milchglas:** Die Darstellung ist ein eigenes Bauteil und lässt sich im Forum wiederverwenden (M-13).
- **API:** Sie ist von Anfang an in OpenAPI beschrieben und damit bereit für die öffentliche API (ST-10).
- **Inhalte:** Übersetzbare Inhalte erhalten später eine Sprachvariante, ohne dass bestehende Daten umgebaut werden (S-8).

| Stufe | Grober Inhalt |
| --- | --- |
| 2 | Mehrsprachige Seiten, Kauf-Buttons, Podcast-Feed, Leak-Schutz, Zeitpass, Bundles, Probezeit, Rabattcodes, Geschenke, V-9 bis V-14, Rundnachrichten, Wünsche, 1:1-Calls, Twitch, YouTube und Kick (SA-1 bis SA-5), Overlays, Community-Kanäle, Forum, Rückgewinnung, Treue, Willkommensablauf, Fan-Empfehlungen, Aktionsseiten, Web-App mit Push, Kohorten, Automationen, Team, Studio-Suche, Checklistenpunkt «Kanal verknüpfen» |
| 3 | Kurse, Live mit Tickets und Bühne, Gruppen-Sessions, Simulcast, Clips, Archiv, Abonnenten-Abgleich, Finanzierungsziel, Splits und Kooperationen, Fragerunde, Foren-Wiki und Foren-Auswertung, native iOS-App |
| 4 | Automatische Untertitel, Lizenzen mit Plätzen, Aufgaben und Kohorten in Kursen, Sponsoring (SP-1 bis SP-4), öffentliche API mit Webhooks, Preis- und Vorschau-Experimente |
