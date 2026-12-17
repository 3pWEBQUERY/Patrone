# Aera – Arbeitsregeln

Aera ist eine Plattform, auf der Creator unter eigener Marke Geld verdienen: Mitgliedschaften, Einzelkäufe, Trinkgeld, bezahlte Nachrichten, Produkte und später Kurse und Live. Alexander baut das Projekt allein als unabhängiger Entwickler in der Schweiz. Der Code geht in Produktion und verwaltet fremdes Geld. Geprüfter, funktionierender Code zählt mehr als Tempo.

## Beim Start jeder Sitzung

1. Lies diese Datei, `BAUPLAN.md` und `docs/OFFENE-FRAGEN.md`.
2. Sag Alexander in drei Sätzen, wo wir stehen.
3. Mach beim nächsten offenen Abschnitt im Bauplan weiter, ausser ein Haltepunkt verlangt, auf ihn zu warten.

## Dateien

| Pfad | Inhalt |
| --- | --- |
| `PRD.md` | Was die Plattform kann und wie sie gebaut ist. Dort heisst das Projekt noch «Creator-Plattform»; der Name ist **Aera**. |
| `vorlagen/` | Drei klickbare HTML-Prototypen: `Aera Startseite.html`, `Aera Onboarding.html`, `Aera Mein Bereich.html` (Seite im Bearbeitungsmodus, Fan-Ansicht, Studio mit neun Bereichen). Für die Startseite `/` gilt die gebaute Seite, nicht mehr die Vorlage (siehe «Startseite: die gebaute Seite ist die Vorgabe»). Für das Studio gelten die Bilder in `vorlagen/studio-2026-12-16/` (siehe «Studio: die Bilder vom 16.12.2026 sind die Vorgabe»), für Seite und Fan-Ansicht die Bilder in `vorlagen/seite-2026-12-17/` (siehe «Seite und Fan-Ansicht: die Bilder vom 17.12.2026 sind die Vorgabe»). |
| `BAUPLAN.md` | Abschnitte aller Stufen mit PRD-IDs, Ansichten, Tests, Abnahmekriterien und Stand. Gilt für alle Stufen (auch Stufe 2 bis 4 werden hier geplant). |
| `docs/OFFENE-FRAGEN.md` | Fragen an Alexander, mit Vorschlag und Angabe, was davon blockiert ist. |
| `docs/berichte/` | Ein Baubericht je Abschnitt. |
| `tools/extract-template-assets.mjs` | Zieht die eingebetteten Bilder und das Audio aus den Vorlagen und schreibt lesbare Kopien nach `vorlagen/_extrahiert/`. |

Die Startseite ist 1.3 MB gross, weil fünf Bilder und eine Audiodatei als Base64 eingebettet sind. **Lies sie nie am Stück.** Führe zuerst `node tools/extract-template-assets.mjs` aus und lies danach `vorlagen/_extrahiert/Aera Startseite.html` (nur Markup, CSS und Skript). Dasselbe gilt für «Mein Bereich», das ein eingebettetes Bild enthält.

## Wie PRD und Vorlagen zusammengehören

Die **PRD** entscheidet über Funktion, Regeln, Geld, Rechte, Daten und Architektur. Die **Vorlagen** entscheiden über Aussehen, Wortlaut und Bedienung.

Aus den Vorlagen übernehmen:
- Farben, Schriften (Instrument Sans Variable; Instrument Serif kursiv für die zweite Titelzeile), Abstände, die asymmetrische Ecke der Karten und die vier Balken der Wortmarke.
- Aufbau und Bauteile jeder Ansicht, auch auf dem Handy, sowie Leerzustände, Fehlermeldungen und Bestätigungen.
- Die Texte: Du-Form, Schweizer Schreibweise (ss statt ß, Anführungszeichen «so»), Schaltflächen beginnen mit einem Verb.
- Die Abläufe: Schritte und Prüfungen im Onboarding, Bearbeiten direkt auf der Seite, Logik der Checkliste, Navigation des Studios.

Nicht übernehmen, was nur den Prototyp am Laufen hält:
- Speicherung im `localStorage` und alles in einer Datei.
- Platzhalter wie `lookupAddress()` und die Domain `aera.example`.
- Schritte, die sich nur als erledigt markieren lassen (Auszahlung, Zustimmung der erziehungsberechtigten Person, Patreon-Umzug), und Kaufknöpfe, die nur einen Hinweis zeigen.
- Die Beispieldaten im Studio (`demoData`). Das Produkt zeigt echte Daten und sonst die Leerzustände aus der Vorlage.
- Schriften vom CDN. Im Produkt liegen sie im eigenen Projekt.

### Festlegungen aus dem Prototyp

An diesen Stellen gilt der Prototyp, auch wo die PRD nichts oder anderes sagt. Nur wenn die PRD ausdrücklich widerspricht, wird gefragt.
- **Onboarding:** Das Geburtsdatum wird in Schritt 1 erfragt. Es gibt einen achten Creator-Typ «Etwas anderes». Der Preisvorschlag für die erste Stufe ist CHF 5. Der Patreon-Umzug wird vorgemerkt und landet auf der Checkliste.
- **Mein Bereich:** Veröffentlichen braucht die Auszahlung (sobald etwas Bezahltes existiert), einen veröffentlichten Beitrag und unter 18 die Zustimmung. Wird die letzte Stufe gelöscht, werden Beiträge für Mitglieder wieder zum Entwurf.
- **Studio:** Auszahlung täglich, wöchentlich oder monatlich (hier gilt die PRD, nicht der Prototyp). Die Frist von 7 Tagen bei fehlgeschlagenen Zahlungen und der Preis von CHF 5 für bezahlte Nachrichten sind Beispielwerte und müssen einstellbar sein.

### Entscheide von Alexander

Beantwortete Fragen in `docs/OFFENE-FRAGEN.md` sind Entscheide von Alexander und gehen PRD und Vorlage vor. Das gilt auch für Fragen, deren Entscheidung er Claude überlassen hat (Stand «entschieden (Claude)»). Der wichtigste Fall: **Es gibt einen plattformweiten Entdeckungs-Feed** (F-02, F-29), entgegen den Nicht-Zielen und Leitsatz 5 der PRD.

### Startseite: die gebaute Seite ist die Vorgabe

Für die Startseite `/` gilt die Vorlage `Aera Startseite.html` nicht mehr (Entscheid von Alexander vom 14.12.2026, F-83). Vorgabe ist die gebaute Scroll-Seite aus Abschnitt 13a:
- **Aussehen und Bedienung:** der Code unter `apps/web/src/components/home/` und die Fotos in `docs/berichte/bilder/13a-startseite/` (390 px und 1440 px). Aufbau und Szenen beschreibt `docs/berichte/13a-startseite.md`.
- **Wortlaut:** die Texte unter `home` in `packages/i18n/messages/`.
- **Bilder und Filme:** die Dateien in `apps/web/public/beispiele/`. Sie sind mit KI erzeugt und von Alexander freigegeben. Die Startseite sagt das nicht; der Hinweis gehört in die Rechtstexte (F-17).

Wer die Startseite ändert, vergleicht bei 390 px und 1440 px mit diesen Fotos und erneuert sie danach mit `pnpm --filter @aera/web report:photos startseite`.

Die alte Vorlage bleibt im Ordner. Sie gilt weiter für den Entdeckungs-Feed unter `/entdecken` mit Creator-Karten, Profil-Vorschau und Merkliste. Farben, Schriften, die Ecke der Karten und die Wortmarke gelten wie bisher überall.

### Studio: die Bilder vom 16.12.2026 sind die Vorgabe

Für das Studio gilt nicht mehr der Studio-Teil von `Aera Mein Bereich.html`, sondern die elf Bilder in `vorlagen/studio-2026-12-16/` (Entscheid von Alexander vom 16.12.2026, F-87). Sie zeigen Aufbau, Wortlaut und Funktionen jedes Bereichs. Ihre Zahlen und Namen sind Beispiele und kommen nicht ins Produkt. Die Funktionen aus Stufe 2 und 3, die sie zeigen, werden jetzt gebaut, nach BAUPLAN Abschnitt 31.

### Seite und Fan-Ansicht: die Bilder vom 17.12.2026 sind die Vorgabe

Für «Seite» (Bearbeitungsmodus in «Mein Bereich») und «Als Fan ansehen» gilt nicht mehr die Vorlage `Aera Mein Bereich.html`, sondern die drei Bilder in `vorlagen/seite-2026-12-17/` (Entscheid von Alexander vom 17.12.2026, F-91): Bild 1 die Seite im Bearbeitungsmodus, Bild 2 die Fan-Ansicht mit «Ansehen als», Bild 3 die öffentliche Seite. Zahlen und Namen auf den Bildern sind Beispiele. Fehlende Funktionen werden gebaut, nach BAUPLAN Abschnitt 32.

### Wenn etwas fehlt oder sich widerspricht

Wo weder PRD noch Vorlage etwas sagen oder beide sich widersprechen, wird **nichts erfunden**. Die Frage kommt nach `docs/OFFENE-FRAGEN.md`, Alexander wird gefragt, und inzwischen geht die Arbeit an etwas anderem weiter.

## Was nicht entschieden ist

PRD Abschnitt 2 listet offene Entscheide: Stripe-Freigabe, Domain, Rechtsform, Steuerrolle, Gebührenmodell, Video-Dienst, Zugänge zu Twitch, YouTube und Kick, Weg für die iOS-App. **Davon wird nichts selbst entschieden.** Domain, Gebührensätze, Währungen und Fristen sind Konfiguration. Gebaut wird gegen Stripes Testmodus.

## Was gebaut wird

Die PRD teilt die Plattform in vier Stufen. Zuerst kommt **Stufe 1**: alles, was in den Abschnitten 4 bis 8 der PRD in der Spalte «Stufe» eine 1 trägt, so dass die 16 Abnahmekriterien in PRD Abschnitt 13 erfüllt sind. Stufen 2 bis 4 sind nur grob eingeplant; Datenmodell und Schnittstellen dürfen sie nicht verbauen.

Der technische Rahmen steht in PRD Abschnitt 10 bis 12.

### Vier Regeln, die nirgends umgangen werden

1. **Eine einzige Zugriffsprüfung** über `entitlements`. Kein Bereich (API, Medien-Links, Chat, Live, Web) entscheidet selbst, wer etwas sehen darf.
2. **Das Kontobuch `ledger_entries` wird nur ergänzt.** Die Einträge einer Zahlung ergeben zusammen null.
3. **Geld ist eine Ganzzahl in der kleinsten Einheit plus Währung.** Nie Kommazahlen.
4. **Jede Abfrage auf Creator-Daten filtert nach `creator_id`.** Gesperrte Inhalte liefert der Server nicht aus, auch nicht verschwommen.

### Umgebung und Geheimnisse

- Lokal läuft alles mit Docker Compose (Postgres, Redis, S3-kompatibler Speicher).
- Auf Railway wird nichts angelegt und nichts ausgeliefert, bevor Alexander zustimmt.
- Schlüssel und Passwörter kommen nie ins Repository. Es gibt eine `.env.example`.

### Sprache

- Oberfläche: Deutsch (Schweiz) und Englisch, übersetzbar von Anfang an. Die deutschen Texte kommen aus den Vorlagen.
- Code und Kommentare: Englisch.
- Pläne, Berichte und Fragen an Alexander: Deutsch.

## Wie wir arbeiten

Abschnitt für Abschnitt, in der Reihenfolge von `BAUPLAN.md`:
- Den Abschnitt **vollständig** bauen. Keine Attrappen, keine leeren Funktionen, keine erfundenen Daten im Produkt, keine stillen TODOs.
- Tests dazu schreiben und laufen lassen. Für Zahlungs- und Zugriffslogik gilt die Abdeckung aus PRD Abschnitt 12 (mindestens 90 %; Checkout, Kündigung und Zahlungsrettung als Ende-zu-Ende-Tests im Stripe-Testmodus).
- Jede neue Ansicht im Browser bei **390 px und 1440 px** öffnen und mit der Vorlage vergleichen. Abweichungen beheben oder im Bericht nennen.
- Einen kurzen Baubericht nach `docs/berichte/` schreiben: was gebaut ist, welche Tests liefen und mit welchem Ergebnis, was offen bleibt. Ein fehlgeschlagener Test steht als fehlgeschlagen drin.
- Den Stand in `BAUPLAN.md` nachtragen und **einen Commit je Abschnitt** machen.

### Haltepunkte: anhalten und auf Alexander warten

- Nach dem Fundament mit den ersten Bauteilen aus den Vorlagen.
- Vor dem ersten Abschnitt mit Stripe.
- Bevor auf Railway etwas angelegt wird.

Dazwischen wird durchgearbeitet. Fehlt etwas (ein Schlüssel, eine Entscheidung, ein Zugang), wird nur dieser Teil angehalten, in `docs/OFFENE-FRAGEN.md` eingetragen, und es geht am nächsten Abschnitt weiter, der davon nicht abhängt.

## Wann Stufe 1 fertig ist

- Alle 16 Abnahmekriterien aus PRD Abschnitt 13 sind erfüllt, jedes belegt durch einen automatischen Test oder eine beschriebene Prüfung im Stripe-Testmodus.
- Die Anforderungen der Tabelle «Qualität» in PRD Abschnitt 12 sind gemessen und im letzten Baubericht ausgewiesen.
- Das Onboarding sieht aus und bedient sich wie die Vorlage, Seite und Fan-Ansicht wie die Bilder vom 17.12.2026 (F-91), mit echten Daten. Die Startseite sieht aus und bedient sich wie in Abschnitt 13a gebaut (F-83), das Studio wie auf den Bildern vom 16.12.2026 (F-87).

Ist Stufe 1 abgenommen, wird Stufe 2 auf dieselbe Weise in `BAUPLAN.md` geplant und Alexander gezeigt, bevor weitergebaut wird. So geht es bis Stufe 4.
