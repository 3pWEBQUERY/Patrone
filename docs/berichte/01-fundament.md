# Baubericht Abschnitt 1: Fundament und erste Bauteile

**Datum:** 10.12.2026
**Stand:** gebaut und geprüft. Wartet auf HALT A: Du siehst dir Fundament und Bauteile an.

## Kurz

- Das Monorepo läuft lokal mit Docker Compose.
- Die API antwortet auf `/v1/health`.
- Die Web-App spricht Deutsch und Englisch.
- Alle Bauteile aus dem Bauplan existieren im Paket `ui` und sind getestet.
- Eine Bauteil-Übersicht zeigt sie in allen Zuständen; nur in der Entwicklung.
- Die Fotos unten stellen jedes Bauteil neben die passende Stelle der Vorlage, bei 390 und 1440 px.
- Abweichungen von der Vorlage habe ich behoben oder unten aufgeführt.

## Was gebaut ist

### Monorepo und lokale Umgebung
- pnpm-Workspaces mit Turborepo, TypeScript im strikten Modus, ESLint und Prettier.
- `docker-compose.yml` mit vier Diensten, alle nur auf `127.0.0.1` erreichbar und mit Gesundheitsprüfung:
  - Postgres 16
  - Redis 7 mit Passwort
  - S3-Speicher (SeaweedFS)
  - Mailpit
- `.env.example` beschreibt alle Variablen. `node tools/create-local-env.mjs` erzeugt daraus eine `.env` mit zufälligen Passwörtern. Die `.env` ist von Git ausgeschlossen, und im Repository steht kein Schlüssel.

### Konfiguration (`packages/config`)
- Mit Zod geprüft. Bei einem Fehler nennt die Meldung nur Variablennamen, nie Werte.
- Aus der Konfiguration kommen:
  - Domain, Ursprünge von Web und API, Währungen
  - Gebühren in Basispunkten (Standard, Pro, Trinkgeld)
  - Fristen: Zahlungsrettung 7 Tage, Auszahlungsverzögerung für neue Creator, Antwortfrist bezahlter Nachrichten, Papierkorb 30 Tage
  - Standardpreis bezahlter Nachrichten
  - Gültigkeit signierter Links, höchstens 300 Sekunden

### API (`apps/api`)
- Fastify mit:
  - `/v1/health`, prüft Postgres und Redis mit einer Sekunde Zeitlimit; sonst 503 «degraded»
  - einheitlichem Fehlerformat
  - strukturierten Logs, in denen Authorization und Cookies geschwärzt sind
  - Anfrage-ID; eine mitgeschickte ID wird nur übernommen, wenn sie gültig ist
  - Anfragebegrenzung über Redis
  - Sicherheits-Headern
  - OpenAPI 3.1 unter `/v1/openapi.json`
- Sauberes Herunterfahren bei SIGTERM.

### Bauteile (`packages/ui`)
- **Tokens:** Farben, die vier asymmetrischen Ecken, Fokusrahmen, Bewegungen; Regeln für reduzierte Bewegung.
- **Schriften:** Instrument Sans Variable mit Breitenachse und Instrument Serif kursiv, selbst gehostet, kein CDN.
- **Bauteile, alle aus dem CSS der Vorlagen übernommen:**
  - Wortmarke mit den vier Balken
  - grosser Titel mit Serif-Zeile
  - 27 Symbole
  - Schaltflächen: schwarz, Pfirsich, Linie, weiss; in drei Grössen, mit Ladezustand; als Link, Textschaltfläche und runde Symbolschaltfläche
  - Textfeld und Textbereich mit Hinweis, Fehlertext und Währungspräfix
  - Schalter und Schalterzeile mit Hinweis «Vorschlag für …», «Ab 18 Jahren», «Kommt später»
  - Chips, für eine oder mehrere Auswahlen
  - Segmentsteuerung
  - Farbfelder mit eigener Farbe
  - Karte, Badge und Seitenstatus
  - Leerzustand
  - Dialog auf dem nativen `<dialog>`
  - Toast mit «Rückgängig»: 3,6 s, mit Rückgängig 7 s; pausiert unter Maus und Fokus
  - Fortschrittssegmente
  - Speicheranzeige und Ladekreis

### Texte (`packages/i18n`, neu)
- Kataloge `de-CH` und `en` im ICU-Format. Die deutschen Texte stammen wörtlich aus den Vorlagen, die englischen habe ich übersetzt (F-27).
- Tests sichern ab:
  - beide Sprachen haben dieselben Schlüssel und dieselben Platzhalter
  - jeder Text lässt sich als ICU-Meldung lesen
  - im Deutschen gibt es kein «ß» und keine deutschen Anführungszeichen

### Web (`apps/web`)
- Next.js 16 mit next-intl. Das Layout setzt `lang` und einen Sprunglink «Zum Inhalt» wie in den Vorlagen.
- **Sprache:**
  - Sie kommt aus dem Browser oder aus der eigenen Wahl.
  - Die Wahl liegt in einem Cookie, das HttpOnly ist und ein Jahr gilt.
  - Umschalten geht ohne JavaScript.
  - Wo die Sprachwahl im Produkt sitzt und ob es Sprach-Adressen gibt, steht als F-31 offen.
- **Bauteil-Übersicht unter `/bauteile`:**
  - Sie zeigt jedes Bauteil in jedem Zustand.
  - Sie ist nur in der Entwicklung erreichbar; der Produktions-Build antwortet mit 404.
  - Die Überschriften der Übersicht sind nur deutsch. Alle Produkttexte darin kommen aus den Katalogen und wechseln mit der Sprache.

### CI (`.github/workflows/ci.yml`)
- Läuft bei jedem Push und Pull Request in dieser Reihenfolge:
  1. Umgebung mit Zufallspasswörtern
  2. Compose-Dienste
  3. Formatprüfung, Lint, Typprüfung
  4. Einheiten- und Integrationstests
  5. Build
  6. Prüfung, dass `/bauteile` in Produktion 404 liefert
  7. Playwright mit Chromium, Firefox und WebKit bei 390 und 1440 px
- **Erster Lauf (Commit `31921ed`):** Alle Schritte grün bis auf die Ende-zu-Ende-Tests. Dort bestanden 76, fehlgeschlagen 2. Es ist derselbe Test in Firefox bei 390 und 1440 px, siehe unten.
- **Zweiter Lauf (Commit `a45256a`):** alles grün, siehe «CI-Ergebnis» am Ende.

## Tests und Ergebnisse

Alle lokal ausgeführt am 10.12.2026.

| Prüfung | Ergebnis |
| --- | --- |
| `packages/config`: Einheitentests | 7 von 7 bestanden |
| `packages/i18n`: Einheitentests | 11 von 11 bestanden |
| `packages/ui`: Einheitentests (Tastatur, ARIA-Rollen, Zustände, Zeiten des Toasts) | 61 von 61 bestanden |
| `apps/web`: Einheitentests | 2 von 2 bestanden |
| `apps/api`: Integrationstests gegen Postgres und Redis aus Compose | 13 von 13 bestanden |
| Playwright, Chromium, 390 und 1440 px: axe, Schriften, Sprunglink, Dialog (Fokus, Escape, Rückgabe), Toast mit Rückgängig, Fortschritt, Tastaturbedienung, Farbname, Sprache aus dem Browser, Umschalten mit und ohne JavaScript | 26 von 26 bestanden |
| axe (WCAG 2.2 AA) auf der Bauteil-Übersicht | keine ernsten oder kritischen Befunde |
| Schriften | nur vom eigenen Server; kein Aufruf an fremde Adressen |
| Typprüfung, Lint, Prettier in allen Paketen | sauber |
| Produktions-Build der Web-App, danach `GET /bauteile` | 404, ohne `x-powered-by` |
| Compose-Dienste | alle vier «healthy» |
| Firefox und WebKit | lokal nicht ausgeführt (nur Chromium installiert); im CI bestanden, siehe «CI-Ergebnis» |

**Während der Arbeit fehlgeschlagen und behoben:**
- Ein Schaltflächen-Test erwartete eine Klasse für die Grundgrösse, die es nicht gibt. Der Test war falsch.
- Ein Playwright-Test verlangte, dass Tab den Fokus im Dialog im Kreis führt. Native Dialoge lassen den Fokus nach dem letzten Element in die Browserleiste, nie aber auf die gesperrte Seite. Der Test prüft jetzt genau das.
- **Im CI fehlgeschlagen, in Firefox (390 und 1440 px):**
  - Der Test erwartete, dass Tab nach der Browserleiste wieder zum Schliessen-Knopf im Dialog zurückkehrt. Chromium macht das, Firefox lässt den Fokus in der Browserleiste.
  - Die Zusage, die zählt, hält in beiden: Der Fokus erreicht nie die Seite hinter dem Dialog.
  - Der Test prüft jetzt diese Zusage. Dazu prüft er, dass Shift+Tab von der Hauptschaltfläche zum Schliessen-Knopf führt, was in allen Browsern gilt.

## Vergleich mit den Vorlagen

Links Aera, rechts die Vorlage. Die Fotos entstehen mit `pnpm --filter @aera/web report:photos`:
- Die Vorlagen laden dieselben Schriftpakete wie Aera in derselben Version 5.3.1. Das Skript liefert sie lokal aus, damit beide Seiten identische Schriften haben.
- Bewegungen sind auf beiden Seiten abgeschaltet («reduzierte Bewegung»), damit nichts mitten in einer Animation fotografiert wird.

### Titel
| Aera | Vorlage (Onboarding, Start) |
| --- | --- |
| ![](bilder/01-fundament/titel-390-aera.jpg) | ![](bilder/01-fundament/titel-390-vorlage.jpg) |
| ![](bilder/01-fundament/titel-1440-aera.jpg) | ![](bilder/01-fundament/titel-1440-vorlage.jpg) |

### Fortschrittssegmente
| Aera | Vorlage (Onboarding, Schritt 2) |
| --- | --- |
| ![](bilder/01-fundament/fortschritt-390-aera.jpg) | ![](bilder/01-fundament/fortschritt-390-vorlage.jpg) |
| ![](bilder/01-fundament/fortschritt-1440-aera.jpg) | ![](bilder/01-fundament/fortschritt-1440-vorlage.jpg) |

### Schalter
| Aera | Vorlage (Onboarding, Schritt 3) |
| --- | --- |
| ![](bilder/01-fundament/schalter-390-aera.jpg) | ![](bilder/01-fundament/schalter-390-vorlage.jpg) |
| ![](bilder/01-fundament/schalter-1440-aera.jpg) | ![](bilder/01-fundament/schalter-1440-vorlage.jpg) |

### Farbfelder
| Aera | Vorlage (Onboarding, Schritt 4) |
| --- | --- |
| ![](bilder/01-fundament/farben-390-aera.jpg) | ![](bilder/01-fundament/farben-390-vorlage.jpg) |
| ![](bilder/01-fundament/farben-1440-aera.jpg) | ![](bilder/01-fundament/farben-1440-vorlage.jpg) |

### Segmente, Formularfelder, Schaltflächen
Die Vorlage zeigt alle drei im Schritt «Erstes Angebot», nach einem Klick auf «Entwurf ansehen» mit leerem Namen.

| Aera | Vorlage (Onboarding, Schritt 5) |
| --- | --- |
| ![](bilder/01-fundament/segmente-390-aera.jpg) ![](bilder/01-fundament/felder-390-aera.jpg) ![](bilder/01-fundament/schaltflaechen-390-aera.jpg) | ![](bilder/01-fundament/angebot-390-vorlage.jpg) |
| ![](bilder/01-fundament/segmente-1440-aera.jpg) ![](bilder/01-fundament/felder-1440-aera.jpg) ![](bilder/01-fundament/schaltflaechen-1440-aera.jpg) | ![](bilder/01-fundament/angebot-1440-vorlage.jpg) |

### Dialog
| Aera | Vorlage (Mein Bereich, «Seite veröffentlichen?») |
| --- | --- |
| ![](bilder/01-fundament/dialog-390-aera.jpg) | ![](bilder/01-fundament/dialog-390-vorlage.jpg) |
| ![](bilder/01-fundament/dialog-1440-aera.jpg) | ![](bilder/01-fundament/dialog-1440-vorlage.jpg) |

### Toast mit Rückgängig
| Aera | Vorlage (Mein Bereich) |
| --- | --- |
| ![](bilder/01-fundament/toast-390-aera.jpg) | ![](bilder/01-fundament/toast-390-vorlage.jpg) |
| ![](bilder/01-fundament/toast-1440-aera.jpg) | ![](bilder/01-fundament/toast-1440-vorlage.jpg) |

### Leerzustand
| Aera | Vorlage (Mein Bereich, Beiträge) |
| --- | --- |
| ![](bilder/01-fundament/leerzustand-390-aera.jpg) | ![](bilder/01-fundament/leerzustand-390-vorlage.jpg) |
| ![](bilder/01-fundament/leerzustand-1440-aera.jpg) | ![](bilder/01-fundament/leerzustand-1440-vorlage.jpg) |

### Karte, Badges, Seitenstatus, Chips
Die Vorlage zeigt Chips und Badges in der Mitgliederliste des Studios, mit ihren Beispieldaten. Das Produkt zeigt dort später echte Mitglieder.

| Aera | Vorlage (Studio, Mitglieder; Kopfzeile von Mein Bereich) |
| --- | --- |
| ![](bilder/01-fundament/karte-badges-390-aera.jpg) ![](bilder/01-fundament/chips-390-aera.jpg) | ![](bilder/01-fundament/karte-badges-390-vorlage.jpg) ![](bilder/01-fundament/status-390-vorlage.jpg) |
| ![](bilder/01-fundament/karte-badges-1440-aera.jpg) ![](bilder/01-fundament/chips-1440-aera.jpg) | ![](bilder/01-fundament/karte-badges-1440-vorlage.jpg) ![](bilder/01-fundament/status-1440-vorlage.jpg) |

## Abweichungen und Entscheidungen

**Im Vergleich gefunden und behoben:**
- Die Schalterliste hatte keine Linie über der ersten Zeile. Dafür gibt es jetzt das Bauteil `SwitchList`.
- Im Dialog stand «Noch nicht» ganz rechts; in der Vorlage steht es direkt neben der Hauptschaltfläche.
- Die Formularfelder der Übersicht waren zu schmal.

**Bleibt bewusst so:**
- **Schaltflächen:** Die drei Vorlagen nutzen leicht verschiedene Grössen.
  - Onboarding: 52 px, 16 px Schrift
  - Mein Bereich: 48 px, 15.5 px Schrift, 22 px Innenabstand
  - Startseite: 48 px, 15 px Schrift, 24 px Innenabstand

  `ui` bietet «gross» (Onboarding) und «mittel» (Mein Bereich). Ob die Startseite eine eigene Grösse bekommt oder «mittel» nutzt, zeige ich in Abschnitt 13 im Vergleich.
- **Bauteile, die mit ihrem Abschnitt kommen:** Die Vorlagen haben weitere kleine Bauteile. Sie kommen mit dem Abschnitt, der sie braucht, und werden dort verglichen:
  - Onboarding (Abschnitt 5): «Zurück» mit Pfeil (`.back`), Plus/Minus-Knöpfe beim Preis (`.stepper`), Auswahlkarten (`.choice`)
  - Mein Bereich (Abschnitt 6): Menü «Erstellen», Kommandopalette
- **Ladekreis:** Bei reduzierter Bewegung dreht er sich nicht und wird gepunktet, wie in der Vorlage.
- **S3-Speicher:** SeaweedFS statt MinIO. MinIO ist auf Docker Hub nicht mehr erhältlich, und `quay.io` ist in dieser Umgebung gesperrt. Die API spricht nur S3, deshalb ist das austauschbar.
- **ClamAV:** Nicht in Compose. `database.clamav.net` ist hier gesperrt (geprüft, 403), ohne Virendefinitionen startet ClamAV nicht. Siehe F-30; nötig vor Abschnitt 4.
- **Browser:** Lokal ist nur Chromium installiert. Firefox und WebKit laufen im CI.
- **Zeitzone:** Die Oberfläche formatiert Zeiten vorerst in `Europe/Zurich`. Alle drei Startmärkte liegen in derselben Zeitzone. Eine Zeitzone je Person gibt es noch nicht.
- **Telemetrie:** Next.js und Turborepo senden im CI keine Nutzungsdaten. Lokal lässt sie sich mit `pnpm exec next telemetry disable` abschalten.
- **Next.js-Hilfsdateien:** Next.js 16 würde beim Start eigene `AGENTS.md`-Dateien in den App-Ordner schreiben. Das ist abgeschaltet.

## Was offen bleibt

- **F-30:** Netzwerkfreigabe für ClamAV, vor Abschnitt 4.
- **F-31:** Ort der Sprachwahl und englische Adressen. Bis dahin gilt die Übergangslösung aus Browser und Cookie.
- **F-32:** Texte für «Speichert …», «Nicht gespeichert» und die Seite «nicht gefunden». Bis dahin:
  - Die Übersicht zeigt die ersten beiden als Vorschlag gekennzeichnet; in den Katalogen stehen sie nicht.
  - Unbekannte Adressen zeigen die Standardseite von Next.js.
- **F-27:** Die englischen Texte sind von mir übersetzt und noch ungeprüft.
- **Startseite:** `/` antwortet noch mit 404. Sie kommt mit Abschnitt 13.

## So siehst du es dir selbst an

Einmalig:

```bash
pnpm install
```

```bash
node tools/create-local-env.mjs
```

Dann:

```bash
pnpm services:up
```

```bash
pnpm --filter @aera/web dev
```

Die Bauteil-Übersicht liegt unter http://localhost:3000/bauteile.

## CI-Ergebnis

- **Lauf 1 (`31921ed`):** 76 bestanden, 2 fehlgeschlagen (Firefox, Fokustest des Dialogs). Alle anderen Schritte grün.
- **Lauf 2 (`a45256a`):** alle Schritte grün.
  - Einheiten- und Integrationstests: 94 von 94.
  - Produktions-Build ohne Bauteil-Übersicht (404).
  - Ende-zu-Ende-Tests: 78 von 78 in Chromium, Firefox und WebKit bei 390 und 1440 px, ohne Wiederholungen.
