# Offene Fragen

Hier steht alles, was weder die PRD noch die Vorlagen eindeutig regeln oder wo sich beide widersprechen. Jede Frage hat einen Vorschlag und nennt den Abschnitt aus `BAUPLAN.md`, der davon abhängt. Bis eine Antwort da ist, wird nichts davon erfunden. Gebaut wird an etwas, das nicht davon abhängt.

**Stand:** «offen», «teilweise», «beantwortet» (Alexander hat entschieden) oder «entschieden (Claude)» (Alexander hat die Entscheidung Claude überlassen). Beantwortete Fragen gehen PRD und Vorlage vor.

**Durchgestrichen** heisst erledigt: entschieden und gebaut. Der Entscheid gilt weiter und geht PRD und Vorlage vor. «entschieden (Claude), wird gebaut» heisst: Der Entscheid steht, der Bau folgt in Abschnitt 30 von `BAUPLAN.md`; danach wird die Frage durchgestrichen.

**So beantwortest du sie:** Schreib unter «Antwort» deine Entscheidung, oder sag mir im Chat «F-03: ja» oder «F-03: anders, nämlich …». «Ja» heisst: der Vorschlag gilt.

## Was nur du lösen kannst

Diese Fragen hängen an einem offenen Entscheid aus PRD Abschnitt 2, an Rechtstexten oder an einem Konto, das nur du anlegen kannst. Alles andere ist entschieden (Stand 16.12.2026).

| Nr. | Was du tun musst |
| --- | --- |
| F-17 | Eine Fachperson für Rechtstexte und Impressum beauftragen. Gesammelte Punkte für sie stehen in F-17. |
| F-18 | Bestätigen, dass Resend der E-Mail-Dienst bleibt (EU-Region, Vertrag zur Auftragsbearbeitung). |
| F-19, F-20, F-21 | Dienste für Bot-Schutz, Inhaltsprüfung und Fehlererfassung wählen und Konten anlegen. |
| F-22 | Video-Dienst wählen (Mux oder Cloudflare Stream). F-45 folgt daraus. |
| F-23 | Domain und Cloudflare-Konto. |
| F-24, F-25 | Zugänge für Apple, Google und Patreon. |
| F-26, F-52 | Prüfung im Stripe-Testmodus; Sandbox «Aera CI» mit zwei Secrets für die nächtlichen Tests (F-82). |
| F-27 | Wer die englischen Texte prüft. |
| F-56, F-57 | Steuerrolle und Rechtsform (Treuhandstelle). |
| F-78, F-79 | Speicher für die Sicherung, Produktion auf Railway. |
| F-85 | Adresse des Supports, sobald die Domain feststeht (F-23). |
| F-88 | Entscheiden, ob es «Jetzt auszahlen» geben soll und wer die Gebühr trägt (Gebührenmodell). |
| F-89 | Sagen, wer «Top-Unterstützer» ist und was ein eigenes Segment können soll. |
| F-90 | Sagen, ob die Stärke des Milchglases bei drei Stufen bleibt oder in Prozent einstellbar wird. |
| F-86 | Entscheiden, ob der Namensvergleich aus F-53 entfällt oder ob Aera die Angaben selbst erhebt. |

## Übersicht

| Nr. | Thema | Blockiert | Gebraucht bis | Stand |
| --- | --- | --- | --- | --- |
| ~~F-01~~ | ~~Bilder, Audio und Beispielgeschichten der Startseite~~ | – | – | beantwortet |
| ~~F-02~~ | ~~Entdeckungs-Feed gegen das Nicht-Ziel der PRD~~ | – | – | beantwortet |
| ~~F-03~~ | ~~Kurse in Stufe 1~~ | – | – | beantwortet |
| ~~F-04~~ | ~~Rabatte: Aktionen, Wechselrabatt, Rabatt bei Kündigung~~ | – | – | beantwortet |
| ~~F-05~~ | ~~Abschnitte des Baukastens~~ | – | – | entschieden (Claude), erledigt |
| ~~F-06~~ | ~~Ansichten ohne Vorlage und Felder über die Vorlage hinaus~~ | – | – | beantwortet |
| ~~F-07~~ | ~~Zweiter Faktor: Art und Zeitpunkt~~ | – | – | beantwortet |
| ~~F-08~~ | ~~Messung im Onboarding und Einwilligung~~ | – | – | beantwortet |
| ~~F-09~~ | ~~Erziehungsberechtigte Person und Stripe-Konto für Minderjährige~~ | – | – | entschieden (Claude) |
| ~~F-10~~ | ~~Währungen, Umrechnung, Rundung, Preisgrenzen~~ | – | – | beantwortet |
| ~~F-11~~ | ~~Bezahlte Nachrichten: Standardfrist und Standardpreis~~ | – | – | entschieden (Claude), erledigt |
| ~~F-12~~ | ~~Wie ein Creator in Stufe 1 zum Pro-Tarif kommt~~ | – | – | entschieden (Claude), erledigt |
| ~~F-13~~ | ~~Seite offline nehmen bei laufenden Mitgliedschaften~~ | – | – | beantwortet |
| ~~F-14~~ | ~~Mindestalter 16 beim Gastkauf~~ | – | – | entschieden (Claude), erledigt |
| ~~F-15~~ | ~~Kontolöschung gegen unveränderliches Kontobuch~~ | – | – | beantwortet |
| ~~F-16~~ | ~~Milchglas nach dem Kauf mit TWINT~~ | – | – | entschieden (Claude), erledigt |
| F-17 | Rechtstexte und Impressum | 29; Hinweise im Checkout (19) | vor 19 | offen |
| F-18 | E-Mail-Dienst | echter Versand ab der eigenen Domain (F-23) | vor 29 | teilweise |
| F-19 | Bot-Schutz | Teil von 3 und 19 | vor 3 | offen |
| F-20 | Dienst für die automatische Inhaltsprüfung | A-2 in 14 | vor 14 | offen |
| F-21 | Fehlererfassung und Alarmempfänger | Fehlererfassung in 28 (Alarme nach dem Vorschlag gebaut, einstellbar) | vor 28 | offen |
| F-22 | Video-Dienst | Abschnitt 16 | sobald möglich | offen |
| F-23 | Domain und Cloudflare | Abschnitt 17 | sobald möglich | offen |
| F-24 | Apple- und Google-Anmeldung | echter Test in 3 | vor 28 | offen |
| F-25 | Patreon-API-Client und Testkonto | Abschnitt 26 | vor 26 | offen |
| F-26 | Stripe-Testzugang und Netzwerkfreigabe | Prüfung im Stripe-Testmodus in 18 bis 24 | HALT B | teilweise |
| F-27 | Englische Texte | nichts | laufend | offen |
| ~~F-28~~ | ~~Gebühren: Startwerte, Trinkgeld, Vergleich mit Patreon~~ | – | – | beantwortet |
| ~~F-29~~ | ~~Entdeckungs-Feed: Einzelheiten~~ | – | – | beantwortet |
| ~~F-30~~ | ~~Netzwerkfreigabe für die Virenprüfung (ClamAV)~~ | – | – | entschieden (Claude), erledigt |
| ~~F-31~~ | ~~Sprachwahl: Ort und Adressen~~ | – | – | entschieden (Claude), erledigt |
| ~~F-32~~ | ~~Texte für Zustände ohne Vorlage~~ | – | – | entschieden (Claude), erledigt |
| ~~F-33~~ | ~~Anmeldelink in einem anderen Browser geöffnet~~ | – | – | entschieden (Claude), erledigt |
| ~~F-34~~ | ~~Zweiter Faktor verloren: Wiederherstellung~~ | – | – | entschieden (Claude), erledigt |
| ~~F-35~~ | ~~Aufbewahrung abgelaufener Anmeldelinks und Sitzungen~~ | – | – | entschieden (Claude), erledigt |
| ~~F-36~~ | ~~Erlaubte Dateitypen und Grösse für Dateien zum Herunterladen~~ | – | – | entschieden (Claude), erledigt |
| ~~F-37~~ | ~~Onboarding: Rechtstexte, Geburtsdatum, Aufbewahrung der Messung, «Neu beginnen»~~ | – | – | entschieden (Claude), erledigt |
| ~~F-38~~ | ~~Design der Seite: Schrift, Logo, dunkler Modus~~ | – | – | entschieden (Claude), erledigt |
| ~~F-39~~ | ~~Woher Aera das Land für die Währung kennt (Creator und Fans)~~ | – | – | entschieden (Claude), erledigt |
| ~~F-40~~ | ~~Trinkgeld-Beträge in EUR und USD~~ | – | – | entschieden (Claude), erledigt |
| ~~F-41~~ | ~~Wie Fans der kostenlosen Follower-Stufe beitreten~~ | – | – | entschieden (Claude), erledigt |
| ~~F-42~~ | ~~Mehrere Paywall-Marken in einem Beitrag~~ | – | – | entschieden (Claude), erledigt |
| ~~F-43~~ | ~~Beschreibung (Alternativtext) für Bilder in Beiträgen~~ | – | – | entschieden (Claude), erledigt |
| ~~F-44~~ | ~~Was die «Länge des Anrisses» einstellt~~ | – | – | entschieden (Claude), erledigt |
| F-45 | Standbild und Ausschnitt bei Video und Audio | Standbild und Ausschnitt (M-4) in 9 | vor 16 | offen |
| ~~F-46~~ | ~~Kommentare: Name der Fans, Reaktionen, Anpinnen~~ | – | – | entschieden (Claude), erledigt |
| ~~F-47~~ | ~~Was eine Serie von einer Sammlung unterscheidet~~ | – | – | entschieden (Claude), erledigt |
| ~~F-48~~ | ~~Kurzlinks und Herkunftsmessung~~ | – | – | entschieden (Claude), erledigt |
| ~~F-49~~ | ~~Moderation: Meldegründe, Fristen, Meldeweg, Widerspruch, Schalter~~ | – | – | entschieden (Claude), erledigt |
| ~~F-50~~ | ~~Fan-Bereich: Einstieg, Bibliothek, Fortsetzen, Datenexport~~ | – | – | entschieden (Claude), erledigt |
| ~~F-51~~ | ~~Wer gilt als neuer Creator (Verzögerung der Überweisung)~~ | – | – | entschieden (Claude), erledigt |
| F-52 | Währung der Überweisungen und Konten in anderen Ländern | Prüfung im Stripe-Testmodus (18, 19); sonst nichts | vor 19 | offen |
| ~~F-53~~ | ~~Auszahlungskonto: erziehungsberechtigte Person, Ablehnung durch Stripe~~ | – | – | entschieden (Claude), erledigt |
| ~~F-54~~ | ~~Kontolöschung: Auszahlungskonto, laufende Mitgliedschaft, Adresse, Daten Dritter~~ | – | – | entschieden (Claude), erledigt |
| ~~F-55~~ | ~~Gastkauf: wem der Kauf gehört, wie der Gast ihn sofort sieht~~ | – | – | entschieden (Claude), erledigt |
| F-56 | Preise mit oder ohne Steuer, Stripe Tax | Steuerausweis auf dem Beleg (19) | vor 29 | offen |
| F-57 | Beleg: Absender, Nummer, Inhalt | Belege mit echten Angaben (19) | vor 29 | offen |
| ~~F-58~~ | ~~Trinkgeld: Nachricht, Name, Grenzen~~ | – | – | entschieden (Claude), erledigt |
| ~~F-59~~ | ~~Was Käufer sehen, wenn der Creator Gekauftes löscht~~ | – | – | entschieden (Claude), erledigt |
| ~~F-60~~ | ~~Pause einer Mitgliedschaft~~ | – | – | entschieden (Claude), erledigt |
| ~~F-61~~ | ~~Stufenwechsel und neue Preise~~ | – | – | entschieden (Claude), erledigt |
| ~~F-62~~ | ~~Kündigung: Gründe, Angebote, Rücknahme~~ | – | – | entschieden (Claude), erledigt |
| ~~F-63~~ | ~~Stufe mit Mitgliedern löschen~~ | – | – | entschieden (Claude), erledigt |
| ~~F-64~~ | ~~Mitglied werden als Gast, mit TWINT, und Nachrichten dazu~~ | – | – | entschieden (Claude), erledigt |
| ~~F-65~~ | ~~Gast wird Mitglied, obwohl das Konto schon Mitglied ist~~ | – | – | entschieden (Claude), erledigt |
| ~~F-66~~ | ~~Zahlungsrettung: Zeitplan, Nachrichten und Link ohne Anmeldung~~ | – | – | entschieden (Claude), erledigt |
| ~~F-67~~ | ~~Erstattungen und Rückbuchungen: wer erstattet, Teilbeträge, Gebühren, Zugang~~ | – | – | entschieden (Claude), erledigt |
| ~~F-68~~ | ~~Favicon und App-Symbol~~ | – | – | entschieden (Claude), erledigt |
| ~~F-69~~ | ~~Auslaufen einer Seite: pausierte und unbezahlte Mitgliedschaften, Zurücknehmen~~ | – | – | entschieden (Claude), erledigt |
| ~~F-70~~ | ~~Einnahmen und Auswertungen: Währungen, Zeitraum, Saldo, Kennzahlen~~ | – | – | entschieden (Claude), erledigt |
| ~~F-71~~ | ~~Monatliche Abrechnung für Creator~~ | – | – | entschieden (Claude), erledigt |
| ~~F-72~~ | ~~Aufrufe je Beitrag und Kaufquote (V-8)~~ | – | – | entschieden (Claude), erledigt |
| ~~F-73~~ | ~~Postfach: wer schreibt, was eine Antwort ist, bezahlte Anhänge, Vorlagen~~ | – | – | entschieden (Claude), erledigt |
| ~~F-74~~ | ~~Stream-Alerts: Browser-Quelle, Name im Alert, eigenes Design und Ton~~ | – | – | entschieden (Claude), erledigt |
| ~~F-75~~ | ~~Admin: Sichtung vor der ersten Auszahlung, Auszahlung anhalten, Zahlungsübersicht, Kennzahlen~~ | – | – | entschieden (Claude), erledigt |
| ~~F-76~~ | ~~Wortlaut der Seiten «Seite nicht gefunden» und «Fehler»~~ | – | – | entschieden (Claude), erledigt |
| ~~F-77~~ | ~~Weg zurück zu «Mein Bereich» nach dem zweiten Faktor~~ | – | – | entschieden (Claude), erledigt |
| F-78 | Sicherung der Datenbank ausserhalb von Railway | Sicherung ausserhalb von Railway in 29 (Job gebaut und geprüft, Speicher und Schlüssel fehlen) | vor dem Start | offen |
| F-79 | Produktion vor Domain, Rechtstexten und Stripe-Freigabe | Teil 6 von 29 (Produktion) | vor dem Start | offen |
| ~~F-80~~ | ~~Row Level Security in Postgres als zweite Sperre für Regel 4~~ | – | – | entschieden (Claude), erledigt |
| ~~F-81~~ | ~~Umgebungen je Pull Request~~ | – | – | entschieden (Claude), erledigt |
| ~~F-82~~ | ~~Ende-zu-Ende-Tests im Stripe-Testmodus: wo sie laufen~~ | – | – | beantwortet |
| ~~F-83~~ | ~~Neue Startseite: Abweichung von der Vorlage, KI-Bilder und -Filme~~ | – | – | beantwortet |
| ~~F-84~~ | ~~Zweige: Standardzweig auf den Stand der neuen Startseite bringen~~ | – | – | beantwortet |
| F-85 | Adresse des Supports | Adresse in Studio und E-Mails (F-53, F-75) | vor 29 | wartet auf F-23 (Antwort vom 16.12.2026) |
| ~~F-87~~ | ~~Studio nach den Bildern vom 16.12.2026, Funktionen aus Stufe 2 und 3~~ | – | – | beantwortet |
| F-88 | «Jetzt auszahlen»: Sofortauszahlung und ihre Gebühr | Teil 10 von Abschnitt 31 | vor Teil 10 | offen |
| F-89 | Mitglieder: «Top-Unterstützer» und «Segment anlegen» | zwei Knöpfe in Teil 2c von Abschnitt 31 | – | offen |
| F-90 | Stärke des Milchglases: drei Stufen oder Prozent | nichts | – | offen |
| F-86 | Namensvergleich beim Auszahlungskonto unter 18 | nichts | vor 29 | offen |
| ~~F-91~~ | ~~Seite und Fan-Ansicht nach den Bildern vom 17.12.2026~~ | – | – | beantwortet |
| ~~F-92~~ | ~~Aktionen: Rabattcodes, Probezeit, Gratis-Monat~~ | – | – | beantwortet |
| ~~F-93~~ | ~~Rundnachricht: Weg, Empfänger, Schalter im Editor~~ | – | – | beantwortet |
| ~~F-94~~ | ~~Forum: Umfang, Sortierung, Kennzeichen, Moderatoren~~ | – | – | beantwortet |
| ~~F-95~~ | ~~Forum-Moderation: Meldungen, automatischer Filter, Prüfung neuer Mitglieder, Sperren~~ | – | – | beantwortet |
| F-96 | Forum: Folgen, Speichern, Mitteilungen, Suche, Erwähnungen | – | – | beantwortet, gebaut (Teil 6c) |
| F-97 | Glocke: welche neuen Beiträge erscheinen | – | – | beantwortet, gebaut (Teil 6c-4a) |
| F-98 | Kanäle: Aufbau, Ort für Fans, Reaktionen, Moderation | – | – | beantwortet |

---

## Produkt und Inhalt

### ~~F-01 Bilder, Audio und Beispielgeschichten der Startseite~~
- **Frage:** Dürfen die fünf Fotos und die Audiodatei aus der Vorlage im Produkt verwendet werden? Und was geschieht mit den vier Profilen «Mira Vale», «Yuna Park», «Atelier Kobalt» und «Zimmerlautstärke»?
- **Hintergrund:** Die Profile haben Namen, Städte und Texte, wirken also wie echte Creator. Im Produkt sind erfundene Daten nicht erlaubt.
- **Vorschlag:**
  - Bilder und Audio werden nur mit nachgewiesener Lizenz verwendet.
  - Die Geschichten liegen als redaktioneller Inhalt in einer Datei, nicht in der Datenbank.
  - Bis echte Creator mit ihrer Zustimmung dort stehen, sind sie sichtbar als «Beispiel» markiert.
- **Blockiert:** Teil von Abschnitt 13
- **Seit 11.12.2026:** Die Hauptüberschrift der Startseite (`h1` im Hero-Film) besteht aus den Zeilen der vier Geschichten. Ohne Antwort hat die Startseite keine Überschrift; Abschnitt 13 wartet deshalb als Ganzes auf F-01 und F-29.
- **Antwort (teilweise, 10.12.2026):** «Creator entdecken» wird ein echter Entdeckungs-Feed (F-02, F-29) und zeigt echte Creator, keine Beispielprofile. **Offen bleiben** die Rechte an den fünf Fotos und der Audiodatei sowie die Beispielgeschichten in Hero-Film, Hörclub und Mitgliedschafts-Pass. Dafür gilt weiter der Vorschlag oben.
- **Antwort (12.12.2026):** Ja, der Vorschlag gilt. Alexander hat die Rechte an den fünf Fotos und der Audiodatei. Die Geschichten liegen als redaktioneller Inhalt in einer Datei und sind sichtbar als «Beispiel» markiert, bis echte Creator mit ihrer Zustimmung dort stehen.

### ~~F-02 «Creator entdecken» gegen das Nicht-Ziel «kein Entdeckungs-Feed»~~
- **Frage:** Wie weit darf «Creator entdecken» auf der Startseite gehen?
- **Hintergrund:**
  - Die Vorlage hat Suche, Kategorien, Profil-Vorschau und eine Merkliste.
  - Die PRD schliesst einen plattformweiten Entdeckungs-Feed aus (Abschnitt 1, Nicht-Ziele).
  - Leitsatz 5 sagt: «Kein Algorithmus lenkt Fans zu fremden Creatorn».
- **Vorschlag:**
  - Ein Verzeichnis, in das sich Creator ausdrücklich selbst eintragen.
  - Es gibt keine Reihung nach Algorithmus, nur alphabetisch oder nach Kategorie.
  - Die Suche findet Namen und Kategorien.
  - Die Merkliste gehört zum Konto, ohne Konto zum Gerät.
  - Auf der Creator-Seite selbst erscheinen keine fremden Creator.
- **Blockiert:** nichts mehr; die Einzelheiten stehen in F-29
- **Antwort (10.12.2026):** Es soll einen Entdeckungs-Feed geben. Das geht der PRD vor (Abschnitt 1, Nicht-Ziele und Leitsatz 5). Der Vorschlag oben gilt damit nicht.

### ~~F-03 Kurse in Stufe 1~~
- **Frage:** Sollen Kurse in Stufe 1 sichtbar sein?
- **Hintergrund:**
  - In der Vorlage sind Kurse im Onboarding ein normaler Schalter, in «Mein Bereich» ein Abschnitt und im Studio ein Formular.
  - In der PRD gehören Kurse (K-1 bis K-4) zu Stufe 3.
- **Vorschlag:**
  - Kurse erscheinen in Stufe 1 wie das Forum: sichtbar, aber deaktiviert mit «Kommt später».
  - Das Datenmodell lässt Platz dafür.
- **Blockiert:** Teile von Abschnitt 5 (Bereiche), 6 (Abschnitte) und 12 (Studio)
- **Antwort (10.12.2026):** Ja, der Vorschlag gilt.

### ~~F-04 Rabatte~~
- **Frage:** Welche Rabatte gibt es in Stufe 1, und mit welchen Werten?
- **Hintergrund:**
  - Das Studio der Vorlage hat «Aktionen» mit Rabattcodes (Code, Prozent, gültig bis). In der PRD sind Rabattcodes und Aktionen (E-10) Stufe 2.
  - Stufe 1 braucht trotzdem zwei Rabatte, deren Höhe und Dauer nirgends steht:
    - den Wechselrabatt beim Patreon-Umzug (W-1),
    - den Rabatt im Kündigungsablauf (B-2).
- **Vorschlag:**
  - Rabattcodes und Aktionen werden in Stufe 1 ausgeblendet.
  - Für W-1 und B-2 legt der Creator Höhe und Dauer selbst fest.
  - Startwerte, die du bitte bestätigst oder änderst: Wechselrabatt 20 % für 3 Monate, Rabatt bei Kündigung 30 % für 2 Monate.
- **Blockiert:** Teile von Abschnitt 12, 20 und 26
- **Antwort (10.12.2026):** Ja, der Vorschlag gilt, mit den Startwerten 20 % für 3 Monate und 30 % für 2 Monate.

### ~~F-05 Abschnitte des Baukastens~~
- **Frage:** Welche Abschnitte bietet der Baukasten?
- **Hintergrund:**

  | Quelle | Abschnitte |
  | --- | --- |
  | PRD S-3 | Kopf, Über mich, Angebote, Beiträge, Kurse, Termine, FAQ |
  | Vorlage | Kopf (fest), Über mich, Mitgliedschaft, Beiträge, Shop, Trinkgeld, Kurse, Forum («Kommt später») |

  Termine und FAQ fehlen in der Vorlage. «Angebote» ist dort in drei Abschnitte geteilt.
- **Vorschlag:**
  - Die Vorlage gilt.
  - FAQ kommt in Stufe 1 als zusätzlicher Abschnitt dazu, gebaut aus den vorhandenen Bauteilen.
  - Termine erscheinen als «Kommt später», bis Live und Calls da sind.
- **Blockiert:** Teil von Abschnitt 6
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt. Gebaut am 15.12.2026 (Abschnitt 30, Bericht `docs/berichte/30-entscheide.md`).

### ~~F-06 Ansichten ohne Vorlage und Felder über die Vorlage hinaus~~
- **Frage:** Wie sollen Ansichten aussehen, die die PRD verlangt, für die es aber keine Vorlage gibt?
- **Hintergrund:**
  - **Ansichten ohne Vorlage:**
    - Anmeldung für wiederkehrende Nutzer.
    - Fan-Bereich: Bibliothek, Mitgliedschaften, Konto, Benachrichtigungen.
    - Checkout und Kündigungsablauf.
    - Admin.
    - Bestätigungsseite für die erziehungsberechtigte Person.
    - Patreon-Ablauf.
    - Der vollständige Beitragseditor mit allen Typen.
    - Einstellungen zum Milchglas (M-7).
    - Kommentare, Link-Seite, Rechtsseiten, OBS-Quelle und E-Mails.
  - **Felder, die die PRD verlangt, die Formulare der Vorlage aber nicht haben:**
    - Jahrespreis und Platzlimit bei Stufen.
    - Preise je Währung.
    - Zugang «Follower» und «einzelne Stufen» bei Beiträgen.
    - Schrift, Logo sowie heller und dunkler Modus beim Design.
- **Vorschlag:**
  - Alles wird aus den Bauteilen und dem Stil der Vorlagen abgeleitet.
  - Jede solche Ansicht zeige ich dir im Baubericht mit Fotos bei 390 und 1440 px.
  - Zusätzliche Felder kommen hinter «Weitere Einstellungen», damit die Formulare der Vorlage gleich bleiben.
- **Blockiert:** nichts, wenn der Vorschlag gilt. Sonst Teile der Abschnitte 6 bis 24.
- **Antwort (10.12.2026):** Ja, der Vorschlag gilt.

### ~~F-07 Zweiter Faktor: Art und Zeitpunkt~~
- **Frage:** Welche Art von zweitem Faktor gilt, und wann wird er verlangt?
- **Hintergrund:**
  - Die PRD verlangt einen zweiten Faktor für Creator und Admins, sagt aber nicht, welchen und wann.
  - Im Onboarding der Vorlage kommt er nicht vor. Dort würde er den Start bremsen.
- **Vorschlag:**
  - Eine Anmeldung mit Passkey gilt bereits als stark genug.
  - Wer per E-Mail-Link, Apple oder Google anmeldet, richtet vor dem Veröffentlichen der Seite oder dem Einrichten der Auszahlung einen Passkey oder eine Authenticator-App ein.
  - Admins brauchen ihn ab der ersten Anmeldung.
- **Blockiert:** Teil von Abschnitt 3; die Sperre in Abschnitt 11
- **Antwort (10.12.2026):** Ja, der Vorschlag gilt.

### ~~F-08 Messung im Onboarding und Einwilligung~~
- **Frage:** Braucht die Messung im Onboarding eine Einwilligung?
- **Hintergrund:** ON-11 verlangt eine Messung von Abbruch je Schritt und Zeit bis zum Entwurf. PRD Abschnitt 12 sagt: «Messung des Nutzerverhaltens nur mit Einwilligung».
- **Vorschlag:**
  - Gemessen wird nur auf dem eigenen Server, ohne Drittanbieter, pseudonym und für die Auswertung zusammengefasst.
  - Beim ersten Schritt gibt es eine kurze Einwilligungsfrage.
  - Ohne Einwilligung wird nichts gemessen.
  - Ob eine solche Messung ohne Einwilligung zulässig wäre, klärt bitte eine Fachperson.
- **Blockiert:** ON-11 in Abschnitt 5
- **Antwort (10.12.2026):** Ja, der Vorschlag gilt. Dieselbe Einwilligung gilt auch für die persönliche Empfehlung im Entdeckungs-Feed (F-29).

### ~~F-09 Erziehungsberechtigte Person und Stripe-Konto für Minderjährige~~
- **Frage:** Wie wird die erziehungsberechtigte Person identifiziert, und welcher Stripe-Kontotyp gilt für Creator unter 18?
- **Hintergrund:**
  - Laut PRD stimmt die Person zu «und wird identifiziert», bevor die Seite veröffentlicht wird. Wie, steht nicht da.
  - Welcher Stripe-Kontotyp in der Schweiz, Deutschland und Österreich für Minderjährige geht, ist bei Stripe offen (PRD Abschnitt 2).
- **Vorschlag:**
  - Die Person bestätigt über einen Link per E-Mail mit Name, eigenem Geburtsdatum und der Erklärung, vertretungsberechtigt zu sein.
  - Die eigentliche Identitätsprüfung macht Stripe bei der Einrichtung der Auszahlung, mit der gesetzlichen Vertretung als Kontoinhaberin.
  - Den Kontotyp klärst du bitte bei Stripe.
- **Blockiert:** Teile von Abschnitt 5 und 18
- **Entscheid (10.12.2026, Alexander hat die Entscheidung Claude überlassen):**
  - **Zustimmung:**
    - Die erziehungsberechtigte Person erhält einen Link per E-Mail. Ihre Adresse muss sich von der des Creators unterscheiden.
    - Auf der Bestätigungsseite gibt sie ihren Namen und ihr eigenes Geburtsdatum ein; sie muss volljährig sein. Sie erklärt, dass sie vertretungsberechtigt ist, und stimmt den Bedingungen für minderjährige Creator zu.
    - Gespeichert werden Zeitpunkt, E-Mail und die Version des Zustimmungstexts.
    - Über denselben Link kann sie die Zustimmung widerrufen. Die Seite geht dann offline.
  - **Identifizierung:**
    - Sie geschieht über Stripe. Das Auszahlungskonto eines minderjährigen Creators lautet immer auf die erziehungsberechtigte Person, und deren Identitätsprüfung bei Stripe gilt als Identifizierung.
    - Weil die PRD die Identifizierung vor der Veröffentlichung verlangt, braucht eine Seite unter 18 zum Veröffentlichen **immer** Zustimmung und eingerichtete Auszahlung, auch ohne bezahlte Angebote. Das weicht von der Checkliste der Vorlage ab, die die Auszahlung nur bei bezahlten Angeboten verlangt.
  - **Kontotyp:**
    - Im Datenmodell sind Creator und Inhaber des Auszahlungskontos getrennt.
    - Welchen Connect-Kontotyp Stripe für eine Vertretung als Inhaberin erlaubt, prüfe ich in Abschnitt 18 in Stripes Dokumentation und im Testmodus.
    - Der Ausweichweg aus der PRD (Standard-Konto auf die Vertretung) geht ohne Umbau.
  - **Mit 18:**
    - Die Einschränkungen entfallen automatisch.
    - Der Creator wird aufgefordert, ein eigenes Auszahlungskonto einzurichten. Bis dahin geht die Auszahlung weiter an die Vertretung.

### ~~F-10 Währungen, Umrechnung, Rundung, Preisgrenzen~~
- **Frage:** Wie werden Preise in CHF, EUR und USD gebildet und angezeigt?
- **Hintergrund:**
  - E-7 verlangt Preise je Währung mit Umrechnungsvorschlag. Offen sind die Hauptwährung, die Quelle der Kurse, die Rundung und die Grenzen.
  - Die Vorlage erlaubt 1 bis 999 CHF, gerundet auf 0.05.
  - TWINT nimmt nur CHF, von 0.50 bis 5'000.
- **Vorschlag:**
  - Die Hauptwährung wählt der Creator; Startwert CHF für die Schweiz, sonst EUR.
  - Der Umrechnungsvorschlag kommt täglich aus den Referenzkursen der Europäischen Zentralbank.
  - Gerundet wird auf 0.05 CHF und 0.01 EUR und USD. Der Creator kann jeden Wert überschreiben.
  - Die Grenzen 1 bis 999 gelten in allen Währungen.
  - Fans sehen die Währung ihres Landes und können sie umstellen.
- **Blockiert:** E-7 in Abschnitt 7
- **Antwort (10.12.2026):** Ja, der Vorschlag gilt.

### ~~F-11 Bezahlte Nachrichten: Standardfrist und Standardpreis~~
- **Frage:** Mit welcher Antwortfrist starten bezahlte Nachrichten?
- **Hintergrund:** Der Preis von CHF 5 ist laut deiner Vorgabe ein Beispielwert und einstellbar. Eine Standardfrist für die Antwort nennen weder PRD noch Vorlage.
- **Vorschlag:**
  - Startwert CHF 5.
  - Frist 72 Stunden, einstellbar von 24 Stunden bis 7 Tage.
- **Bis zur Antwort (13.12.2026):** wie vorgeschlagen gebaut. Startwerte aus der Konfiguration (`PAID_MESSAGE_DEFAULT_PRICE_MINOR`, `PAID_MESSAGE_DEFAULT_DEADLINE_HOURS`); jeder Creator stellt Preis und Frist selbst ein (F-73).
- **Blockiert:** nichts (Vorschlag gebaut, einstellbar). Gebraucht vor Abschnitt 29.
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt: CHF 5 und 72 Stunden als Startwerte, je Creator einstellbar (Frist 1 bis 7 Tage, F-73). Gebaut.

### ~~F-12 Pro-Tarif in Stufe 1~~
- **Frage:** Wie wird ein Creator in Stufe 1 Pro?
- **Hintergrund:**
  - S-7 macht den Hinweis «Erstellt mit …» im Pro-Tarif abschaltbar.
  - Das Gebührenmodell (CHF 39 im Monat, 2 %) ist ein offener Entscheid.
  - Wie ein Creator Pro bucht und bezahlt, ist für Stufe 1 nicht beschrieben.
- **Vorschlag:**
  - Der Tarif ist ein Merkmal des Creators, das in Stufe 1 nur ein Admin setzt (Gebührenregeln, A-9).
  - Pro selbst zu buchen kommt erst nach dem Entscheid über das Gebührenmodell.
- **Bis zur Antwort:** Jede Seite zeigt den Hinweis «Erstellt mit Aera»; es gibt keinen Schalter dafür.
- **Blockiert:** der Schalter aus S-7 in Abschnitt 11
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt: Den Tarif setzt in Stufe 1 ein Admin; im Pro-Tarif lässt sich «Erstellt mit Aera» abschalten. Selbst buchen erst nach dem Entscheid über das Gebührenmodell. Gebaut am 15.12.2026 (Abschnitt 30, Bericht `docs/berichte/30-entscheide.md`).

### ~~F-13 Seite offline nehmen bei laufenden Mitgliedschaften~~
- **Frage:** Was geschieht mit zahlenden Mitgliedern, wenn der Creator seine Seite offline nimmt?
- **Hintergrund:** Die Vorlage erlaubt «Seite offline nehmen» jederzeit.
- **Vorschlag:**
  - Ohne aktive bezahlte Mitgliedschaften geht die Seite sofort offline.
  - Mit Mitgliedschaften bleibt sie für Mitglieder sichtbar. Alle Abos enden automatisch zum Ende der bezahlten Periode, und die Mitglieder erhalten eine Nachricht. Für alle anderen ist sie sofort offline.
- **Bis zur Antwort:** Eine Seite ohne laufende bezahlte Mitgliedschaft geht sofort offline; so steht es in Vorschlag und Vorlage. Mit laufenden bezahlten Mitgliedschaften lehnt der Server das Offline-Nehmen ab. Bezahlte Mitgliedschaften gibt es erst ab Abschnitt 19.
- **Blockiert:** Teil von Abschnitt 11; gebraucht vor Abschnitt 19.
- **Antwort (12.12.2026):**
  - Der Creator kann das Offline-Nehmen aktivieren. Die Seite bleibt online, bis die letzte Mitgliedschaft ausgelaufen ist; dann geht sie von selbst offline.
  - Während des Auslaufens sehen **nur Mitglieder** die Seite, für alle anderen ist sie sofort offline. Keine Mitgliedschaft verlängert sich mehr; Beitreten und Kaufen sind sofort gesperrt.
  - Die Mitglieder bekommen eine Nachricht. Der Creator nimmt entweder die Nachricht, die Aera vorschlägt, oder schreibt eine eigene. Sie geht sofort oder geplant zu einem Datum hinaus.
- **Von Claude ergänzt, bis Alexander anders entscheidet:**
  - Der geplante Termin liegt spätestens beim frühesten Ende einer bezahlten Periode. So erfährt jedes Mitglied davon, bevor seine Mitgliedschaft endet.
  - Bis zum Ende der letzten Mitgliedschaft kann der Creator das Offline-Nehmen zurücknehmen. Dann verlängern sich die Mitgliedschaften wieder wie vorher. Ist die Nachricht noch nicht hinaus, wird sie nicht mehr verschickt; war sie schon hinaus, bekommen die Mitglieder eine kurze Nachricht, dass ihre Mitgliedschaft weiterläuft.

### ~~F-14 Mindestalter 16 beim Gastkauf~~
- **Frage:** Wie wird das Mindestalter von 16 Jahren beim Gastkauf geprüft?
- **Hintergrund:** Fans müssen laut PRD mindestens 16 sein. Ein Gastkauf braucht aber nur eine E-Mail.
- **Vorschlag:**
  - Im Checkout bestätigt der Fan «Ich bin mindestens 16 Jahre alt»; dasselbe steht in den Nutzungsbedingungen.
  - Es gibt keine Ausweisprüfung.
- **Bis zur Antwort (ab Abschnitt 19):** wie vorgeschlagen gebaut, nur das Kästchen im Checkout; die Nutzungsbedingungen hängen an F-17.
- **Blockiert:** Teil von Abschnitt 19
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt: das Kästchen «Ich bin mindestens 16 Jahre alt» im Checkout, keine Ausweisprüfung. Gebaut. Der Satz in den Nutzungsbedingungen gehört zu F-17.

### ~~F-15 Kontolöschung gegen unveränderliches Kontobuch~~
- **Frage:** Was heisst «Kontolöschung», wenn das Kontobuch nie geändert werden darf?
- **Hintergrund:**
  - F-7 verlangt die Kontolöschung im Konto.
  - Das Kontobuch darf nie geändert werden.
  - Buchhaltungsdaten müssen aufbewahrt werden; in der Schweiz zehn Jahre.
- **Vorschlag:**
  - Bei der Löschung werden Name, E-Mail und Profildaten durch einen anonymen Platzhalter ersetzt.
  - Kontobuch und Belege bleiben mit diesem pseudonymen Bezug für die Aufbewahrungsfrist.
  - Eigene Inhalte gehen in den Papierkorb und werden nach 30 Tagen entfernt.
  - Ein Creator mit laufenden Mitgliedschaften muss zuerst die Seite offline nehmen (siehe F-13).
- **Blockiert:** nichts mehr; für Creator mit laufenden Mitgliedschaften gilt, was F-13 entscheidet.
- **Antwort (12.12.2026):** «Kontolöschung soll auch gebaut werden.» Der Vorschlag gilt. Solange F-13 offen ist, lehnt der Server das Offline-Nehmen mit laufenden bezahlten Mitgliedschaften ab; ein solcher Creator kann sein Konto also erst löschen, wenn keine bezahlte Mitgliedschaft mehr läuft.

### ~~F-16 Milchglas nach dem Kauf mit TWINT~~
- **Frage:** Gilt M-10 als erfüllt, wenn die Bestätigung bei TWINT ausserhalb der Seite geschieht?
- **Hintergrund:** M-10 verlangt, dass sich das Milchglas nach dem Kauf ohne Neuladen auflöst. Bei TWINT bestätigt der Fan aber in der TWINT-App oder auf einer Weiterleitungsseite.
- **Vorschlag:**
  - Nach der Rückkehr landet der Fan auf derselben Beitragsstelle.
  - Das Milchglas löst sich dort auf, sobald die Zahlung bestätigt ist, ohne dass der Fan selbst neu laden muss.
  - Das gilt als erfüllt.
- **Bis zur Antwort (ab Abschnitt 19):** wie vorgeschlagen gebaut.
- **Blockiert:** Teil von Abschnitt 19
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt; M-10 ist damit auch bei TWINT erfüllt. Gebaut.

---

### ~~F-38 Design der Seite: Schrift, Logo, dunkler Modus~~
- **Frage:** Welche Schriften, wo das Logo und wie der dunkle Modus? PRD S-4 verlangt für die Seite «Farben, Schrift, Logo, heller und dunkler Modus».
- **Hintergrund:**
  - Die Vorlage hat nur die Farbe: sechs Farben und eine eigene, als Palette am Titelbild.
  - F-06 regelt, dass zusätzliche Felder hinter «Weitere Einstellungen» kommen und aus dem Stil der Vorlagen abgeleitet werden. Welche Schriften es gibt, wo ein Logo steht und welche Farben der dunkle Modus hat, sagt weder die PRD noch die Vorlage.
  - **Schrift:** Im Projekt liegen nur Instrument Sans und Instrument Serif. Jede weitere Schrift braucht eine Lizenz, die das Einbetten auf fremden Seiten erlaubt.
  - **Logo:** Die Seite hat schon ein Profilbild. Ein Logo könnte es ersetzen oder an die Stelle des Namens treten.
  - **Dunkler Modus:** Die Vorlage trennt bewusst: «dark belongs to Aera, light is your page» (Kommentar zur Kopfleiste). Eine dunkle Seite stösst im Editor an die dunkle Kopfleiste.
- **Vorschlag:**
  - **Schrift:** zwei Paare zur Wahl, beide aus den Schriften im Projekt: «Klar» (Instrument Sans für alles, wie die Vorlage, Standard) und «Elegant» (Name und Überschriften in Instrument Serif kursiv, Text in Instrument Sans). Weitere Schriften erst mit geklärter Lizenz.
  - **Logo:** ein Bild (PNG, WebP oder SVG ohne Skripte) steht im Kopf der Seite an Stelle des Namens. Der Name bleibt als Text für Screenreader und Suchmaschinen erhalten. Das Profilbild bleibt.
  - **Dunkler Modus:** drei Einstellungen: «Hell» (Standard), «Dunkel» und «Wie das Gerät». Die dunklen Farben leite ich aus den Tokens der Vorlage ab (Fläche `#242333`, Text `#fbf7ef`, Linien aus `#383248`). Die Kopfleiste im Editor setzt sich mit einer hellen Linie ab. Die Farbe der Seite bleibt in beiden Modi gleich.
  - Alle drei Felder kommen hinter «Weitere Einstellungen» im Farbmenü und im Studio unter «Einstellungen» (Abschnitt 12).
- **Bis zur Antwort:** Abschnitt 6 baut die Farbe nach der Vorlage. Schrift, Logo und dunkler Modus folgen mit der Antwort.
- **Blockiert:** Teil von Abschnitt 6 (S-4 ausser Farbe). Gebraucht vor Abschnitt 11, weil das Design vor dem Veröffentlichen fertig sein soll.
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt, mit drei Abweichungen: Logos nur als PNG, JPG oder WebP, nicht als SVG (ein SVG kann Skripte und externe Verweise enthalten; es sicher auszuliefern bräuchte eine Bereinigung oder Umrechnung im Worker); der Dialog öffnet sich über einen eigenen Knopf «Aussehen» neben «Farbe»; beim Bearbeiten bleibt die Seite hell, den dunklen Modus zeigen Fan-Ansicht und öffentliche Seite. Gebaut am 15.12.2026 (Abschnitt 30, Bericht `docs/berichte/30-entscheide.md`).

### ~~F-39 Woher Aera das Land für die Währung kennt (Creator und Fans)~~
- **Frage:** Woran erkennt Aera das Land eines Creators und das Land eines Fans?
- **Hintergrund:**
  - Nach F-10 ist die Hauptwährung eines Creators zuerst CHF für die Schweiz und sonst EUR, und Fans sehen die Währung ihres Landes.
  - Wie das Land festgestellt wird, sagen weder PRD, Vorlage noch F-10.
  - Das Konto kennt kein Land. Stripe kennt das Land des Creators erst mit der Auszahlung (Abschnitt 18).
  - Eine Ortung über die IP-Adresse bräuchte die Datenbank eines Drittanbieters (Lizenz, Auftragsbearbeitung).
  - Die Sprache des Browsers kennt oft eine Region (`de-CH`, `de-DE`, `en-US`), aber nicht immer, und sie sagt nicht sicher, wo jemand wohnt.
  - Das Onboarding bietet das erste Angebot in CHF an, wie die Vorlage.
- **Vorschlag:**
  - **Creator:**
    - Die Hauptwährung ist zuerst CHF, wie im Onboarding der Vorlage. Der Creator ändert sie bei den Angeboten unter «Weitere Einstellungen» und später im Studio.
    - Mit der Auszahlung (Abschnitt 18) schlägt Aera die Währung des Stripe-Landes vor, wenn sie abweicht. Aera stellt sie nicht selbst um.
  - **Fans:**
    - Aera nimmt die Region der Browsersprache: Schweiz und Liechtenstein CHF, Euroraum EUR, USA USD. Ohne Region oder bei einem anderen Land gilt die Hauptwährung des Creators.
    - Ein Umschalter auf der Seite ändert die Währung; die Wahl merkt sich ein Cookie.
- **Bis zur Antwort:**
  - Die Hauptwährung ist CHF und vom Creator änderbar.
  - Fans sehen die Hauptwährung des Creators und können umstellen.
  - Gebaut wird nur, was F-10 entscheidet, ohne automatische Wahl des Landes.
- **Blockiert:** nur die automatische Wahl in Abschnitt 7. Gebraucht vor Abschnitt 19 (Checkout).
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt. Gebaut am 15.12.2026 (Abschnitt 30, Bericht `docs/berichte/30-entscheide.md`).

### ~~F-40 Trinkgeld-Beträge in EUR und USD~~
- **Frage:** Welche Beträge sehen Fans beim Trinkgeld, wenn sie in EUR oder USD zahlen?
- **Hintergrund:**
  - Die Vorlage hat drei Sets in CHF (3, 5, 10; 5, 10, 20; 10, 25, 50) und den eigenen Betrag.
  - F-10 regelt Preise je Währung mit Umrechnungsvorschlag. Trinkgeld-Sets sind aber Vorschläge in runden Zahlen. Umgerechnet würden daraus Beträge wie EUR 3.18.
- **Vorschlag:** Ein Set gilt mit denselben Zahlen in jeder Währung (CHF 3, 5, 10 oder EUR 3, 5, 10 oder USD 3, 5, 10). Der eigene Betrag bleibt immer möglich.
- **Bis zur Antwort:** Trinkgeld-Beträge stehen in der Hauptwährung des Creators.
- **Blockiert:** Trinkgeld in EUR und USD (Abschnitt 19). Gebraucht vor Abschnitt 19.
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt. Gebaut am 15.12.2026 (Abschnitt 30, Bericht `docs/berichte/30-entscheide.md`).

### ~~F-41 Wie Fans der kostenlosen Follower-Stufe beitreten~~
- **Frage:** Wie wird ein Fan Follower, und wie hört er wieder auf?
- **Hintergrund:**
  - PRD E-2 verlangt eine «kostenlose Follower-Stufe als E-Mail-Liste». Wie ein Fan beitritt, sagt die PRD nicht.
  - Die Vorlage «Mein Bereich» kennt keine kostenlose Stufe. Die Startseite zeigt in ihrer Mitgliedschaftsvorschau eine Stufe «Freier Zugang» mit «Kostenlos». Einen Ablauf zum Beitreten zeigt keine Vorlage.
  - Jede Stufe in der Fan-Ansicht hat «Mitglied werden». Für bezahlte Stufen führt das ab Abschnitt 19 in den Checkout, der auch Gäste mit E-Mail kennt (F-14).
  - «Als E-Mail-Liste» heisst, dass Follower Beiträge per E-Mail bekommen (I-8, Abschnitt 10). Für Werbe-E-Mails braucht es in der Schweiz (UWG Art. 3 Abs. 1 lit. o) und in der EU eine Einwilligung. Ob dafür eine Bestätigung per E-Mail (Double-Opt-in) nötig ist, ist eine Rechtsfrage.
  - Das Zugriffsrecht (`entitlements`) kennt die Herkünfte Abo, Bestellung, Geschenk, Treue und manuell, aber noch keine für Follower.
- **Vorschlag:**
  - Angemeldete Fans treten mit «Mitglied werden» auf der kostenlosen Stufe sofort bei. Wer nicht angemeldet ist, gibt seine E-Mail ein und bestätigt über den Link aus der E-Mail; dabei entsteht ein Konto wie bei der Anmeldung (Abschnitt 3).
  - Das Zugriffsrecht bekommt die neue Herkunft «Follow».
  - Austreten geht mit einem Klick auf der Seite, über den Abmeldelink jeder Beitrags-E-Mail und im Fan-Bereich (Abschnitt 15).
  - Gebaut wird das mit den Beitrags-E-Mails in Abschnitt 10.
- **Bis zur Antwort:** Creator legen die kostenlose Stufe an und pflegen sie (Abschnitt 7). Fans sehen sie mit «Kostenlos», der Knopf «Mitglied werden» ist wie bei den bezahlten Stufen deaktiviert.
- **Blockiert:** Beitreten und Austreten bei der Follower-Stufe. Gebraucht vor Abschnitt 10.
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt. Gebaut am 15.12.2026 (Abschnitt 30, Bericht `docs/berichte/30-entscheide.md`).

### ~~F-42 Mehrere Paywall-Marken in einem Beitrag~~
- **Frage:** Braucht ein Beitrag mehr als eine Paywall-Marke, und wenn ja, was sehen Fans zwischen zwei Marken?
- **Hintergrund:**
  - PRD V-3: «Alles darüber ist frei, alles darunter gesperrt; mehrere Marken für Teilabschnitte».
  - Die Vorlage kennt genau eine Marke «[Ab hier gesperrt]»: Alles darüber ist frei lesbar, alles darunter steht hinter Milchglas. Ihre Vorschau, ihre Karten und ihr Hinweis unter dem Textfeld gehen von einer Marke aus. Hier widerspricht die PRD der Vorlage ausdrücklich.
  - Was «Teilabschnitte» heisst, sagt die PRD nicht: frei, gesperrt, wieder frei? Oder mehrere gesperrte Teile mit freien Abschnitten dazwischen, jeder mit eigenem Milchglas und eigener Länge?
  - Für den Server heisst jede weitere Marke: mehrere gesperrte Teile mit ihrer Länge, statt eines freien und eines gesperrten Teils (Abschnitt 9, Milchglas).
- **Vorschlag:** Es bleibt bei einer Marke, wie in der Vorlage. Wer einen Teil später freigeben will, nutzt «Später für mehr Fans öffnen» (I-4). Mehrere Marken kommen erst, wenn es dafür einen Bedarf gibt, mit eigenem Entwurf.
- **Bis zur Antwort:** Eine Marke. «Paywall-Marke einfügen» setzt keine zweite und sagt: «Die Marke steht schon im Text. Verschiebe sie mit Ausschneiden und Einfügen.» Eine zweite, von Hand getippte Marke bleibt Text im gesperrten Teil.
- **Blockiert:** nur mehrere Marken. Gebraucht vor Abschnitt 9 (Milchglas), weil dort die Antwort für Fans festgelegt wird.
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt: eine Marke, wie in der Vorlage. Mehrere Marken erst bei Bedarf, mit eigenem Entwurf. Die Übergangslösung bleibt.

### ~~F-43 Beschreibung (Alternativtext) für Bilder in Beiträgen~~
- **Frage:** Sollen Creator zu jedem Bild in einem Beitrag eine kurze Beschreibung für Screenreader angeben können?
- **Hintergrund:**
  - PRD Abschnitt 12 verlangt Barrierefreiheit nach WCAG 2.2 AA. Für Bilder mit Inhalt heisst das: eine Textalternative (Kriterium 1.1.1).
  - Weder die PRD noch die Vorlage haben ein Feld dafür. Die Vorlage kennt in Beiträgen noch gar keine Bilder («Bilder, Audio und Video folgen im vollen Editor»).
  - Heute stehen Bilder in Beiträgen mit leerem `alt=""`. Screenreader überspringen sie; Titel und Text des Beitrags sprechen für sie.
- **Vorschlag:**
  - Im Dialog «Beitrag» bekommt jedes Bild ein Feld «Beschreibung (für Screenreader)», freiwillig, höchstens 300 Zeichen.
  - Ist sie leer, bleibt `alt=""` wie heute.
  - Bilder hinter Milchglas geben ihre Beschreibung erst frei, wenn der Fan den Beitrag lesen darf (Regel 4: nichts Gesperrtes ausliefern).
- **Bis zur Antwort:** Kein Feld. Bilder stehen mit `alt=""`, und der Code verweist auf F-43.
- **Blockiert:** nur die Bildbeschreibung. Gebraucht vor Abschnitt 11 (Veröffentlichen), damit Seiten nicht ohne sie online gehen.
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt. Gebaut am 15.12.2026 (Abschnitt 30, Bericht `docs/berichte/30-entscheide.md`).

### ~~F-44 Was die «Länge des Anrisses» einstellt~~
- **Frage:** Was genau stellt die «Länge des Anrisses» ein, die M-7 je Seite und je Beitrag verlangt?
- **Hintergrund:**
  - Nach V-3 und M-2 ist der Anriss der Text über der Paywall-Marke. Seine Länge bestimmt also schon die Marke.
  - Ohne Marke ist in der Vorlage der ganze Text gesperrt; so ist es gebaut (Abschnitt 8).
  - M-7 nennt trotzdem eine Einstellung «Länge des Anrisses». Die Vorlage hat keine. Zwei Lesarten sind möglich:
    1. Sie gilt für Beiträge **ohne** Marke: Frei sind die ersten Zeichen bis zur eingestellten Länge.
    2. Sie kürzt den freien Teil **in Listen und Vorschauen** (Feed, Link-Vorschau, Beitrags-E-Mail) auf diese Länge, mit «Weiterlesen».
- **Vorschlag:** Lesart 1.
  - Auswahl «Kein Anriss» (Standard, wie die Vorlage), «Kurz» (etwa 200 Zeichen) oder «Lang» (etwa 500 Zeichen), gekürzt am Ende eines Satzes, sonst eines Worts.
  - Mit Marke gilt immer die Marke.
  - Der Server teilt den Text beim Speichern, so dass auch hier der gesperrte Teil nie ausgeliefert wird.
- **Bis zur Antwort:** Kein Feld «Länge des Anrisses». Der Anriss ist der Text über der Marke; ohne Marke ist alles gesperrt.
- **Blockiert:** nur die Anrisslänge in Abschnitt 9. Gebraucht vor Abschnitt 11 (Veröffentlichen).
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt: Lesart 1. Gebaut am 15.12.2026 (Abschnitt 30, Bericht `docs/berichte/30-entscheide.md`). Abweichung: Der Server schneidet den Anriss bei jeder Auslieferung zu, statt den Text beim Speichern zu teilen; der gesperrte Teil verlässt den Server trotzdem nie.

### F-45 Standbild und Ausschnitt bei Video und Audio
- **Frage:** Wer erzeugt das weichgezeichnete Standbild und den frei abspielbaren Ausschnitt für gesperrte Videos und Audios (M-4)?
- **Hintergrund:**
  - M-4 verlangt für Video und Audio hinter Milchglas ein weichgezeichnetes Standbild mit Dauer und wahlweise einen frei abspielbaren Ausschnitt der ersten Sekunden.
  - Ein Standbild und ein Ausschnitt verlangen, dass die Datei entschlüsselt und neu geschrieben wird. Der Worker kann heute nur Bilder umwandeln. Ein hochgeladenes Video bleibt bis Abschnitt 16 die Datei selbst (Abschnitt 8).
  - Möglich sind zwei Wege:
    1. Der Video-Dienst aus F-22 erzeugt beides. Nach meinem Kenntnisstand kann Mux Standbilder, Ausschnitte und auch reine Audio-Dateien; Cloudflare Stream kann Standbilder und Ausschnitte, aber kein reines Audio. Das ist beim Entscheid zu F-22 zu prüfen.
    2. Der Worker bekommt ffmpeg. Das ist ein weiteres Programm, das fremde Dateien verarbeitet, laufend aktualisiert werden muss und eng begrenzt laufen sollte.
  - Ein Audio hat kein Bild. Als Standbild kämen das eingebettete Cover der Datei, das erste Bild des Beitrags oder eine neutrale Fläche in Frage. Weder PRD noch Vorlage sagen, was.
  - Die Dauer lässt sich ohne Entschlüsseln aus der Datei lesen.
- **Vorschlag:**
  - Video: Standbild und Ausschnitt kommen vom Video-Dienst, mit Abschnitt 16.
  - Audio: Ausschnitt ebenfalls vom Video-Dienst, wenn es Mux wird; bei Cloudflare Stream mit ffmpeg im Worker. Als Standbild dient das eingebettete Cover, sonst eine neutrale Fläche in der Farbe der Seite.
  - Die Dauer liest der Worker schon jetzt.
- **Bis zur Antwort:** Der Worker liest die Dauer von Audio und Video, und das Milchglas zeigt sie. Standbild und Ausschnitt fehlen.
- **Blockiert:** Standbild und Ausschnitt (M-4) aus Abschnitt 9. Gebraucht vor Abschnitt 16.
- **Antwort:** offen

### ~~F-46 Kommentare: Name der Fans, Reaktionen, Anpinnen~~
- **Frage:** Unter welchem Namen kommentieren Fans, welche Reaktionen gibt es, und was wird angepinnt?
- **Hintergrund:**
  - I-7 verlangt Kommentare, Reaktionen und Anpinnen in Stufe 1. Keine Vorlage zeigt sie. Die Ansicht lässt sich nach F-06 aus den Bauteilen ableiten, aber drei Punkte betreffen die Funktion:
    - **Name:** Ein Konto hat heute nur eine E-Mail-Adresse. Ein Kommentar braucht einen Namen, den andere sehen, und die E-Mail-Adresse darf das nicht sein.
    - **Reaktionen:** Ob es ein Herz gibt oder eine Auswahl von Emojis, sagt die PRD nicht.
    - **Anpinnen:** Offen ist, ob der Creator Beiträge oben auf der Seite festhält oder einen Kommentar unter einem Beitrag. Im Forum (FO-8, Stufe 2) heisst Anpinnen, ein Thema oben zu halten.
  - Wer Kommentare lesen und schreiben darf, folgt aus Regel 4: Kommentare gehören zum Beitrag. Wer den Beitrag nicht ganz sehen darf, sieht auch seine Kommentare nicht. V-14 (Stufe 2, «Kommentare nur für Käufer») schränkt später weiter ein.
- **Vorschlag:**
  - **Name:** Beim ersten Kommentar fragt Aera nach einem Anzeigenamen (2 bis 40 Zeichen). Er gilt bei allen Creatorn und lässt sich im Konto ändern. Der Creator und sein Team kommentieren mit dem Namen der Seite und der Kennzeichnung «Creator».
  - **Kommentare:** Kommentieren kann, wer angemeldet ist und den Beitrag ganz sehen darf. Es gibt eine Ebene Antworten. Eigene Kommentare lassen sich löschen; Creator und Team löschen jeden Kommentar unter ihren Beiträgen. Die Kommentarzahl kommt als weitere Angabe ins Milchglas (M-7).
  - **Reaktionen:** ein Herz je Person und Beitrag, mit der Zahl daneben.
  - **Anpinnen:** Der Creator hält bis zu drei Beiträge oben im Abschnitt «Beiträge» fest und kann je Beitrag einen Kommentar anpinnen.
- **Bis zur Antwort:** keine Kommentare, keine Reaktionen und kein Anpinnen; im Milchglas keine Kommentarzahl.
- **Blockiert:** Kommentare, Reaktionen und Anpinnen (I-7) und die Kommentarzahl im Milchglas (M-7). Gebraucht vor Abschnitt 14, weil die Moderation Kommentare prüft.
- **Seit Abschnitt 12 auch:** die Spalte «Name» der Mitgliederliste im Studio. Bis zur Antwort zeigt sie die E-Mail-Adresse, die Suche heisst «E-Mail».
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt. Gebaut am 15.12.2026 (Abschnitt 30, Bericht `docs/berichte/30-entscheide.md`).

### ~~F-47 Was eine Serie von einer Sammlung unterscheidet~~
- **Frage:** Was ist eine Serie, und worin unterscheidet sie sich von einer Sammlung?
- **Hintergrund:**
  - I-5 nennt Sammlungen, Serien und Schlagworte. Die PRD erwähnt Serien sonst nur bei den Zielgruppen («Autoren und Journalisten»). Das Studio nennt unter «Inhalte» nur Sammlungen. Keine Vorlage zeigt eines davon.
- **Vorschlag:**
  - Eine Serie ist eine Sammlung mit fester Reihenfolge. Der Creator ordnet die Teile, Fans sehen «Teil 2 von 5» und kommen mit «Nächster Teil» weiter.
  - Beim Anlegen wählt der Creator «Sammlung» (neueste zuerst) oder «Serie».
- **Bis zur Antwort:** Es gibt Sammlungen (neueste zuerst) und Schlagworte, aber keine Serien.
- **Blockiert:** Serien (I-5) aus Abschnitt 10. Gebraucht vor Abschnitt 12 (Studio «Inhalte»).
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt. Gebaut am 15.12.2026 (Abschnitt 30, Bericht `docs/berichte/30-entscheide.md`).

### ~~F-48 Kurzlinks und Herkunftsmessung~~
- **Frage:** Wie sehen Kurzlinks aus, wer legt sie an, und wie wird die Herkunft eines Fans einem Kauf zugeordnet?
- **Hintergrund:**
  - W-3 nennt Kurzlinks, UTM-Parameter und Umsatz je Kanal. Keine Vorlage zeigt Kurzlinks.
  - Die Auswertungen im Studio der Vorlage zählen Mitglieder nach Herkunft: «Direkt», «Instagram», «YouTube», «Twitch», «Suche».
  - Damit ein Kauf eine Herkunft bekommt, muss sich der Browser des Fans die Herkunft bis zum Kauf merken, etwa in einem Cookie. Für Fans in der EU kann das eine Einwilligung brauchen.
- **Vorschlag:**
  - Ein Kurzlink hat die Form `<adresse>.<domain>/k/<code>` und führt auf die Seite. Der Creator legt ihn im Studio unter «Auswertungen» an und gibt ihm den Namen eines Kanals, etwa «Instagram».
  - Ohne Kurzlink zählt `utm_source`, sonst die verweisende Seite: eine Suchmaschine gilt als «Suche», alles andere als «Direkt».
  - Der Kanal wird beim Besuch in einem Cookie der Seite gespeichert, 30 Tage lang, ohne Kennung der Person, und beim Kauf mitgegeben. Es zählt der letzte Kanal vor dem Kauf.
  - Ob das eine Einwilligung braucht, klärt die Fachperson für die Rechtstexte (F-17). Bis dahin wird nur mit Einwilligung gemessen.
- **Bis zur Antwort:** Es gibt keine Kurzlinks, und die Seiten lesen keine UTM-Parameter.
- **Blockiert:** Kurzlinks und UTM (W-3) aus Abschnitt 11, die Zuordnung zum Kauf in Abschnitt 19 und der Umsatz je Kanal in Abschnitt 23. Gebraucht vor Abschnitt 19.
- **Seit Abschnitt 12 auch:** die Zeile «Herkunft» im Dialog zum Mitglied im Studio; sie fehlt bis zur Antwort.
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt. Bis die Fachperson die Frage der Einwilligung klärt (F-17), merkt sich der Browser den Kanal nur bei angemeldeten Fans mit Einwilligung (F-08); Klicks auf Kurzlinks werden ohne Bezug zu einer Person gezählt. Gebaut am 15.12.2026 (Abschnitt 30, Bericht `docs/berichte/30-entscheide.md`).

### ~~F-49 Moderation: Meldegründe, Fristen, Meldeweg, Widerspruch, Schalter~~
- **Frage:** Wie genau laufen Meldungen und Sperren ab? Die PRD nennt Warteschlange, Fristen, Meldeweg für Urheberrecht, Begründung und Schalter (A-2 bis A-10), aber keine Einzelheiten. Keine Vorlage zeigt den Admin-Bereich.
- **Hintergrund:**
  - Die PRD zählt die «Pflichten als Hosting-Plattform in der EU (Meldeweg, Begründung von Sperren, Transparenz)» zu den Punkten, die eine Fachperson klärt (Abschnitt 12, Recht). Die Gründe einer Meldung folgen aus der Inhaltsrichtlinie, die noch fehlt (F-17).
  - Fristen sind Konfiguration (CLAUDE.md), brauchen aber Startwerte.
  - Bot-Schutz ist offen (F-19). Ein Meldeformular ohne Anmeldung wäre ohne ihn offen für Spam.
- **Vorschlag:**
  1. **Meldegründe:** eine Auswahl nach der Inhaltsrichtlinie, etwa «Verboten oder gefährlich», «Belästigung oder Hass», «Sexuelle Inhalte», «Betrug oder Spam», «Etwas anderes», dazu immer eine Beschreibung.
  2. **Fristen:** 24 Stunden für Meldungen und Urheberrecht, 7 Tage für Stichproben. Einstellbar.
  3. **Wer meldet:** nur mit Konto, bis der Bot-Schutz steht (F-19). Die Anmeldung per E-Mail-Link reicht, auch für Rechteinhaber ohne Seite.
  4. **Urheberrecht:** Name der rechteinhabenden Person, das Werk, eine Beschreibung und die Erklärung, berechtigt zu sein. Den Wortlaut der Erklärung liefert die Fachperson (F-17).
  5. **Begründung an Betroffene:** eine E-Mail mit dem, was gesperrt ist, und der Begründung der Moderation. Dazu ein Weg zum Widerspruch: Antwort innert 6 Monaten über ein Formular im Konto, geprüft von einer anderen Person der Moderation.
  6. **Rückmeldung an Meldende:** eine E-Mail, wenn ihre Meldung erledigt ist (gesperrt oder abgelehnt), ohne Begründung an Dritte.
  7. **Schalter für Funktionen (A-9):** «Neue Creator-Seiten anlegen», «Uploads» und «Beitrags-E-Mails versenden», alle anfangs eingeschaltet. Weitere kommen mit den Abschnitten dazu, etwa der Checkout.
  8. **Stichproben (A-2):** «Stichprobe ziehen» legt 10 zufällige Uploads der letzten 7 Tage in die Warteschlange, die noch niemand geprüft hat. Anzahl und Zeitraum einstellbar.
  9. **Rollen vergeben:** Plattform-Moderation und Admin werden über die Kommandozeile vergeben, nicht im Admin-Bereich.
  10. **Systemmeldungen:** ein Band oben auf allen Seiten der Plattform, auch auf Creator-Seiten, mit Beginn und Ende, in Deutsch und Englisch.
- **Bis zur Antwort:**
  - **Gebaut nach Vorschlag (einstellbar):** 2, 3, 7, 8, 9 und 10.
  - **Gebaut ohne den offenen Teil:** Meldungen ohne Auswahl der Gründe, nur mit Beschreibung (1). Urheberrecht ohne die Erklärung (4). Die E-Mail an Betroffene ohne Weg zum Widerspruch (5).
  - **Nicht gebaut:** die Rückmeldung an Meldende (6).
  - **Zusätzlich, weder in der PRD noch im Vorschlag:** höchstens 10 Meldungen je Konto und Stunde (`REPORTS_PER_USER_PER_HOUR`), gegen Massenmeldungen. Einstellbar; passt der Wert?
- **Blockiert:** Meldegründe, Erklärung beim Urheberrecht, Widerspruch und Rückmeldung an Meldende in Abschnitt 14. Gebraucht vor Abschnitt 29 (Start), weil die Pflichten der EU vor dem Start erfüllt sein müssen.
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Punkte 1, 5 und 6 und die Grenze von 10 Meldungen je Konto und Stunde gelten wie vorgeschlagen; die übrigen Punkte sind gebaut. Der Wortlaut der Erklärung beim Urheberrecht (Punkt 4) und die Prüfung der Meldegründe gegen die Inhaltsrichtlinie gehören zu F-17. Gebaut am 15.12.2026 (Abschnitt 30, Bericht `docs/berichte/30-entscheide.md`).

### ~~F-50 Fan-Bereich: Einstieg, Bibliothek, Fortsetzen, Datenexport~~
- **Frage:** Wie kommen Fans in ihren Bereich, was zeigt die Bibliothek, wann gilt etwas als fertig gehört, und was steht im Datenexport?
- **Hintergrund:**
  - PRD F-4 verlangt eine Bibliothek «mit allen gekauften und abonnierten Inhalten, Fortsetzen an letzter Stelle», F-7 Datenexport und Kontolöschung im Konto, Abschnitt 12 Export und Löschung «innert 30 Tagen, im Konto selbst auslösbar». Keine Vorlage zeigt den Fan-Bereich (F-06).
  - Heute führt jede Anmeldung ohne fertige Creator-Seite ins Onboarding, auch die eines Fans. Die Anmeldung weiss nicht, ob sie von «/start» (Creator werden) oder von «/anmelden» kam. Die Creator-Seiten haben keine Kopfleiste der Plattform.
  - Wie lange ein Export liegen bleibt und was dazugehört, regelt weder PRD noch Vorlage. Notizen, die ein Creator in der Mitgliederliste über einen Fan schreibt (Abschnitt 12), sind Daten über den Fan, aber Arbeitsnotizen des Creators.
- **Vorschlag:**
  1. **Einstieg:** Wer sich über «/anmelden» anmeldet und keine Creator-Seite hat und kein Onboarding begonnen hat, landet in der Bibliothek. Wer über «/start» kommt, geht weiter ins Onboarding. Auf jeder Creator-Seite steht für Angemeldete unten «Deine Bibliothek». «Mein Bereich» und Studio führen über das Konto in den Fan-Bereich.
  2. **Bibliothek:** je Creator, was gerade gilt: Mitgliedschaft mit Stufe, einzeln gekaufte Beiträge, gekaufte Produkte, mit Link auf die Seite. Beendete Mitgliedschaften zeigt die Bibliothek nicht; sie gehören zu «Mitgliedschaften» (Abschnitte 19 bis 22). Gesperrtes erscheint nicht.
  3. **Fortsetzen:** Audio und Video in Beiträgen merken sich die Stelle, alle 10 Sekunden beim Abspielen und beim Anhalten. Fertig ist, was in den letzten 5 % oder den letzten 10 Sekunden steht; es beginnt wieder von vorn. «Weiterhören» zeigt die letzten 10 nicht fertigen.
  4. **Datenexport:** ein ZIP-Archiv mit einer JSON-Datei je Bereich und einer Erklärung: Konto, Anmeldewege und Geräte, Rollen in Teams, eigene Creator-Seiten mit Onboarding und Zustimmung, Zugriffsrechte, Abstimmungen, erhaltene Beitrags-E-Mails, Benachrichtigungen, Meldungen, Entscheide der Moderation zum eigenen Konto und Inhalt, eigene Handlungen im Protokoll, Uploads (nur Angaben, keine Dateien), Stellen zum Fortsetzen, frühere Exporte. Inhalte und Mitglieder einer Seite stehen im Export des Studios (Abschnitt 12). Nicht dabei sind die Notizen von Creatorn über den Fan. Es läuft höchstens ein Export gleichzeitig; ist er fertig, kommt eine E-Mail, und das Archiv liegt 7 Tage unter «Daten» zum Herunterladen, danach wird es gelöscht.
- **Bis zur Antwort:**
  - **Gebaut nach Vorschlag (einstellbar):** 2, 3 und 4.
  - **Gebaut ohne den offenen Teil:** zu 1 die Navigation des Fan-Bereichs, «Deine Bibliothek» auf den Creator-Seiten und der Weg aus «Mein Bereich» und dem Studio. Die Anmeldung führt weiter wie bisher.
- **Blockiert:** nur der Weg nach der Anmeldung (1). Gebraucht vor Abschnitt 19, wenn Fans kaufen.
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt. Gebaut am 15.12.2026 (Abschnitt 30, Bericht `docs/berichte/30-entscheide.md`).

### ~~F-51 Wer gilt als neuer Creator (Verzögerung der Überweisung)~~
- **Frage:** Wie lange gilt ein Creator als «neu», so dass sein Anteil erst nach 7 Tagen überwiesen wird?
- **Hintergrund:**
  - PRD Abschnitt 9 und BAUPLAN Abschnitt 18 verlangen «Transfers, für neue Creator mit 7 Tagen Verzögerung (Konfiguration)». Die 7 Tage sind festgelegt, nicht aber, wann ein Creator nicht mehr neu ist.
  - Die Verzögerung schützt vor Betrug und Rückbuchungen in der ersten Zeit, hält aber das Geld ehrlicher Creator zurück.
- **Vorschlag:** Ein Creator gilt als neu bis 90 Tage nach seiner ersten Zahlung. Danach geht sein Anteil sofort nach der Zahlung an sein Konto. Beides ist Konfiguration (`NEW_CREATOR_TRANSFER_DELAY_DAYS=7`, `NEW_CREATOR_PERIOD_DAYS=90`); `0` schaltet die Verzögerung ab.
- **Bis zur Antwort:** gebaut nach Vorschlag (einstellbar).
- **Blockiert:** nichts. Gebraucht vor Abschnitt 19, wenn die ersten Zahlungen kommen.
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt: neu bis 90 Tage nach der ersten Zahlung, Verzögerung 7 Tage, beides einstellbar. Gebaut.

### F-52 Währung der Überweisungen und Konten in anderen Ländern
- **Frage:** In welcher Währung gehen die Anteile an die Creator, und wer trägt die Umrechnung?
- **Hintergrund:**
  - Fans zahlen in CHF, EUR oder USD (F-10). Die Auszahlungskonten liegen in der Schweiz, Deutschland oder Österreich (`PAYOUT_COUNTRIES`); Stripe zahlt in der Währung des Bankkontos aus, also CHF oder EUR.
  - Heute überweist Aera den Anteil in der Währung der Zahlung, mit der Belastung als Quelle (`source_transaction`). Ob Stripe das so annimmt, hängt von der Abrechnungswährung des Plattformkontos ab und davon, ob die Plattform in Konten anderer Länder überweisen darf. Beides hängt am Sitz der Plattform (PRD Abschnitt 2, Rechtsform) und lässt sich erst im Testmodus prüfen (F-26).
  - Rechnet Stripe um, kostet das eine Gebühr. Die PRD sagt nicht, ob sie der Creator oder die Plattform trägt.
- **Vorschlag:**
  1. Der Anteil geht in der Währung der Zahlung. Rechnet Stripe beim Auszahlen auf die Bank um, trägt das der Creator, und das Studio zeigt es bei der Auszahlung.
  2. Erlaubt Stripe die Überweisung in ein Konto eines anderen Landes nicht, gibt es Konten nur im Land der Plattform, bis du anders entscheidest. Das Land ist Konfiguration (`PAYOUT_COUNTRIES`).
  3. Ich prüfe beides im Testmodus, sobald der Schlüssel wirkt, und trage hier ein, was Stripe sagt.
- **Bis zur Antwort:** gebaut ist 1 ohne die Anzeige der Umrechnung (sie kommt mit den Zahlen der Einnahmen in Abschnitt 19). 2 und 3 warten auf den Testmodus.
- **Blockiert:** die Prüfung im Testmodus in Abschnitt 18 und 19. Gebraucht vor Abschnitt 19.
- **Antwort:** offen

### ~~F-53 Auszahlungskonto: erziehungsberechtigte Person, Ablehnung durch Stripe~~
- **Frage:** Wie kommt die erziehungsberechtigte Person zu Stripe, und was geschieht, wenn Stripe ein Konto ablehnt?
- **Hintergrund:**
  - Nach F-09 lautet das Auszahlungskonto unter 18 auf die erziehungsberechtigte Person. Die Vorlage sagt: «Sie hinterlegt ihre Angaben und ihr Bankkonto bei unserem Zahlungsanbieter Stripe», aber nicht, auf welchem Gerät. Heute öffnet der Creator Stripe auf dem eigenen Gerät, und die Person macht den Schritt mit ihm zusammen.
  - Stripe prüft die Identität der Person. Ob ihr Name zu dem auf der Zustimmungsseite passt, prüft Aera nicht.
  - Widerruft die Person die Zustimmung, geht die Seite sofort offline (F-09). Kommt danach eine Zustimmung von einer anderen Person, passt das Konto nicht mehr: Der Punkt «Auszahlung einrichten» gilt wieder als offen. Überweisungen gehen heute aber weiter an das bisherige Konto, auch für Geld, das schon verdient ist.
  - Lehnt Stripe ein Konto ab, eröffnet Aera kein neues (Antwort 409 `payout_account_rejected`), sonst liesse sich die Prüfung mit einem neuen Konto umgehen. Das Studio sagt «Stripe hat das Konto abgelehnt». Einen Weg weiter gibt es nicht.
  - Der Satz der Vorlage «Sie hinterlegt ihre Angaben» setzt eine Frau voraus. Die neuen Sätze daneben sind neutral («Stripe fragt nach den Angaben dieser Person»).
- **Vorschlag:**
  1. **Eigener Link:** Die erziehungsberechtigte Person bekommt einen Link per E-Mail, wie bei der Zustimmung, und richtet das Konto auf ihrem eigenen Gerät ein. Der gemeinsame Weg auf dem Gerät des Creators bleibt.
  2. **Name:** Aera vergleicht den Namen, den Stripe geprüft hat, mit dem Namen der Zustimmung. Passt er nicht, sieht es die Moderation in der Support-Ansicht; gesperrt wird nichts automatisch.
  3. **Neue Zustimmung:** Kommt die Zustimmung von einer anderen Person, stehen neue Überweisungen still, bis ein Konto auf die neue Person bereit ist. Was schon überwiesen ist, bleibt beim alten Konto.
  4. **Ablehnung:** Das Studio nennt die Adresse des Supports. Ein Admin kann nach Prüfung ein neues Konto erlauben; das steht mit Grund im Protokoll.
  5. **Wortlaut:** «Diese Person hinterlegt ihre Angaben und ihr Bankkonto bei unserem Zahlungsanbieter Stripe.»
- **Bis zur Antwort:** Zu 1: der gemeinsame Weg. Zu 2: Die Support-Ansicht zeigt Stand, Land und Inhaber des Kontos, aber nicht den Namen. Zu 3: Der Punkt der Checkliste gilt wieder als offen; die Überweisungen laufen weiter an das bisherige Konto. Zu 4: keine neuen Konten nach einer Ablehnung, ohne Weg über den Support. Zu 5: der Satz der Vorlage.
- **Blockiert:** der Weg nach einer Ablehnung (4) und das Anhalten der Überweisungen bei einer anderen Person (3). Gebraucht vor Abschnitt 29 (Start).
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt. Die Adresse des Supports in Punkt 4 kommt aus F-85. Gebaut am 15.12.2026 (Abschnitt 30, Bericht `docs/berichte/30-entscheide.md`). Punkt 2 (Namensvergleich) liess sich nicht bauen, weil Stripe den geprüften Namen nicht herausgibt; er steht jetzt als F-86.

### ~~F-54 Kontolöschung: Auszahlungskonto, laufende Mitgliedschaft, Adresse, Daten Dritter~~
- **Frage:** Was geschieht bei der Kontolöschung (F-15) mit dem Auszahlungskonto bei Stripe, einer laufenden bezahlten Mitgliedschaft, der Adresse der Seite und den Daten anderer Personen?
- **Hintergrund:**
  - F-15 regelt Name, E-Mail, Profil, Kontobuch und Inhalte. Vier Fälle regelt es nicht.
  - **Auszahlungskonto:** Wer Auszahlungen eingerichtet hat, hat ein Konto bei Stripe, unter 18 auf die erziehungsberechtigte Person. Darauf kann noch Geld unterwegs sein: fällige Überweisungen oder Guthaben, das Stripe noch an die Bank zahlt. Schliesst Aera das Konto zu früh, kommt das Geld nicht an.
  - **Laufende Mitgliedschaft als Fan:** Bezahlte Mitgliedschaften gibt es ab Abschnitt 19. Ob die Löschung sie sofort kündigt und ob für den angefangenen Monat etwas zurückkommt, sagt die PRD nicht.
  - **Adresse der Seite:** Die Adresse (`aera…/anna-muster`) enthält oft den Namen. Gibt Aera sie frei, kann jemand anderes sie nehmen und sich als die Person ausgeben.
  - **Daten Dritter:** Die Zustimmung der erziehungsberechtigten Person enthält deren Namen und E-Mail. Sie belegt, warum eine Seite unter 18 online war und an wen ausbezahlt wurde. Notizen des Teams über ein Mitglied (F-50) sind Daten über die gelöschte Person.
- **Vorschlag:**
  1. **Auszahlungskonto:** Gelöscht werden kann, sobald alles ausbezahlt ist (keine fällige Überweisung, kein Guthaben bei Stripe). Aera schliesst dann das Konto bei Stripe. Bis dahin sagt die Seite, warum es noch nicht geht.
  2. **Laufende Mitgliedschaft:** Die Löschung kündigt sie sofort; für den angefangenen Zeitraum gibt es nichts zurück. Die Seite sagt das vor der Bestätigung.
  3. **Adresse:** Sie bleibt gesperrt und führt ins Leere; niemand kann sie neu wählen.
  4. **Zustimmung:** Sie bleibt mit dem Kontobuch für die Aufbewahrungsfrist erhalten. Ein offener Link zur Zustimmung hört sofort auf zu gelten.
  5. **Notizen des Teams** über die Person werden mit dem Konto gelöscht.
- **Bis zur Antwort:** Zu 1: Hat jemand ein Auszahlungskonto bei Stripe, lehnt der Server die Löschung ab und die Seite nennt den Grund. Zu 2: Läuft eine bezahlte Mitgliedschaft, lehnt der Server die Löschung ab (kommt erst mit Abschnitt 19 vor). Zu 3 bis 5: wie vorgeschlagen gebaut.
- **Blockiert:** die Löschung eines Kontos mit Auszahlungskonto bei Stripe (1). Gebraucht vor Abschnitt 29 (Start).
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt. Gebaut am 15.12.2026 (Abschnitt 30, Bericht `docs/berichte/30-entscheide.md`).

### ~~F-55 Gastkauf: wem der Kauf gehört und wie der Gast ihn sofort sieht~~
- **Frage:** Wem gehört ein Kauf als Gast, und wie sieht der Gast das Gekaufte, ohne angemeldet zu sein?
- **Hintergrund:**
  - F-2 erlaubt den Kauf nur mit E-Mail. Kriterium 2 verlangt den Zugriff sofort nach der Zahlung, M-10 ohne Neuladen.
  - Jedes Zugriffsrecht gehört einem Konto (Regel 1). Die E-Mail im Checkout ist aber nicht geprüft: Jemand kann eine fremde Adresse eintippen.
  - Würde der Kauf den Gast anmelden, könnte jemand mit einem Kauf von CHF 1 ein fremdes Konto übernehmen. Würde er ein neues Konto unter der eingetippten Adresse anlegen und den Gast darin anmelden, sähe der Gast später auch, was die echte Inhaberin oder der echte Inhaber der Adresse kauft.
- **Vorschlag:**
  1. **Der Kauf gehört dem Konto mit dieser E-Mail.** Gibt es keines, entsteht eines, ohne Anmeldung. Wer die Adresse besitzt, findet den Kauf nach der Anmeldung mit dem E-Mail-Link in der Bibliothek.
  2. **Sofort sehen:** Der Browser, in dem gekauft wurde, bekommt einen geheimen Kaufschlüssel in einem Cookie (nur für Aera lesbar, 30 Tage, einstellbar). Damit sieht er genau das Gekaufte und nichts sonst aus dem Konto. Die Zugriffsprüfung bleibt die eine; sie kennt dafür neben «angemeldet» und «anonym» den Fall «Gast mit Kauf».
  3. **E-Mail nach dem Kauf** mit Beleg und einem Link «Kauf ansehen», der anmeldet (wie der E-Mail-Link der Anmeldung).
  4. Angemeldete Fans kaufen mit ihrem Konto; sie tippen keine E-Mail ein.
- **Bis zur Antwort:** Punkte 1, 2 und 4 wie vorgeschlagen gebaut; die Dauer des Cookies ist einstellbar (`GUEST_PURCHASE_DAYS`).
- **Abweichung bei Punkt 3 (Abschnitt 19):** Die E-Mail nach dem Kauf nennt Betrag und Belegnummer und führt mit «Zur Bibliothek» dorthin; wer nicht angemeldet ist, meldet sich dort wie sonst mit dem E-Mail-Link an. Ein Link, der direkt anmeldet, wäre in einer E-Mail, die aufbewahrt und weitergeleitet wird, eine dauerhafte Anmeldung; der E-Mail-Link der Anmeldung gilt nur kurz. Soll es trotzdem ein Link sein, der anmeldet (zum Beispiel nur einmal und nur 24 Stunden gültig)?
- **Blockiert:** nichts (Vorschlag gebaut). Gebraucht vor Abschnitt 29 (Start).
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt, mit der Abweichung bei Punkt 3: Die E-Mail nach dem Kauf führt mit «Zur Bibliothek» dorthin und meldet nicht selbst an. Gebaut.

### F-56 Preise mit oder ohne Steuer, Stripe Tax
- **Frage:** Sind die Preise der Creator Endpreise mit Steuer, und wann wird Stripe Tax eingeschaltet?
- **Hintergrund:**
  - PRD Abschnitt 9: Stripe Tax berechnet die Steuer je Land des Fans und weist sie auf dem Beleg aus. Ob die Plattform steuerpflichtig ist, bestätigt erst eine Treuhandstelle (PRD Abschnitt 2, offener Entscheid).
  - Ob der Preis der Stufe oder des Beitrags die Steuer schon enthält oder ob sie dazukommt, sagt weder die PRD noch die Vorlage. Die Vorlage zeigt überall einen einzigen Preis, auch in der Vorschau «Davon bleiben dir».
  - Stripe Tax berechnet nur in Ländern, in denen die Plattform bei Stripe registriert ist. Ohne Registrierung zieht Stripe keine Steuer ein.
- **Vorschlag:**
  - Preise sind Endpreise: Der Fan zahlt genau den angezeigten Preis, die Steuer ist darin enthalten (bei Stripe `tax_behavior: inclusive`). So verlangen es die Regeln für Preise gegenüber Konsumentinnen und Konsumenten in der Schweiz und der EU.
  - Stripe Tax bleibt aus, bis die Treuhandstelle die Rolle bestätigt und die Registrierungen bei Stripe eingetragen sind. Danach schaltet `STRIPE_TAX=on` es ein, ohne Änderung am Code.
  - Bis dahin bucht das Kontobuch die Steuer mit null. Die Plattformgebühr rechnet sich vom Betrag ohne Steuer (F-28).
- **Dazu aus F-28:** ob die Plattformgebühr vom Betrag mit oder ohne Steuer gerechnet wird. Gebaut ist: ohne Steuer.
- **Bis zur Antwort:** wie vorgeschlagen gebaut; `STRIPE_TAX` ist aus.
- **Blockiert:** der Steuerausweis auf dem Beleg. Gebraucht vor Abschnitt 29 (Start).
- **Antwort:** offen

### F-57 Beleg: Absender, Nummer, Inhalt
- **Frage:** Was steht auf dem Beleg als PDF, und wer stellt ihn aus?
- **Hintergrund:**
  - PRD Abschnitt 9: Fans erhalten für jede Zahlung einen Beleg als PDF. Die Plattform ist Vertragspartnerin des Fans.
  - Für einen Beleg mit Steuer braucht es Name, Adresse und Steuernummer der Ausstellerin sowie eine fortlaufende Nummer. Name und Adresse hängen an der Rechtsform (PRD Abschnitt 2) und am Impressum (F-17).
- **Vorschlag:**
  - Ausstellerin ist die Betreiberin der Plattform. Name, Adresse und MWST-Nummer kommen aus der Konfiguration (`RECEIPT_ISSUER_NAME`, `RECEIPT_ISSUER_ADDRESS`, `RECEIPT_VAT_ID`). In Produktion sind Name und Adresse Pflicht, sobald Stripe eingeschaltet ist (ohne Stripe gibt es keine Zahlung und keinen Beleg).
  - Nummer: `<Jahr>-<laufende Nummer>`, zum Beispiel `2026-000123`, lückenlos über die ganze Plattform.
  - Inhalt: Datum, Nummer, Ausstellerin, E-Mail des Fans, was gekauft wurde und bei wem (Name der Seite), Betrag mit Währung, darin enthaltene Steuer mit Satz (sobald F-56 sie einschaltet), Zahlungsart.
  - Der Beleg liegt in der Bibliothek zum Herunterladen und hängt nicht an der E-Mail; die E-Mail nennt Betrag und Nummer und verlinkt ihn.
- **Bis zur Antwort:** wie vorgeschlagen gebaut. Lokal steht als Ausstellerin «Aera (lokal)» aus `.env.example`.
- **Blockiert:** Belege mit echten Angaben. Gebraucht vor Abschnitt 29 (Start).
- **Antwort:** offen

### ~~F-58 Trinkgeld: Nachricht, Name, Grenzen~~
- **Frage:** Wie lang darf die Nachricht zum Trinkgeld sein, wer sieht sie, und welche Beträge sind erlaubt?
- **Hintergrund:**
  - E-5: Trinkgeld, einmalig, mit Nachricht. Die Vorlage zeigt die Beträge des Creators und «Eigener Betrag», aber kein Nachrichtenfeld.
  - Die Stream-Alerts in Abschnitt 25 zeigen «Name, Betrag und Nachricht».
- **Vorschlag:**
  - Die Nachricht ist freiwillig, eine Zeile, höchstens 200 Zeichen. Sie sieht nur das Team des Creators (Studio › Einnahmen) und später der Alert.
  - Einen Namen des Fans gibt es noch nicht; wie Fans heissen, hängt an F-46. Bis dahin steht beim Trinkgeld nur die Nachricht.
  - Für den eigenen Betrag gelten dieselben Grenzen wie für Preise (F-10: 1 bis 999 in jeder Währung). TWINT nimmt dazu nur CHF.
- **Bis zur Antwort:** wie vorgeschlagen gebaut; die Länge ist einstellbar.
- **Blockiert:** nichts (Vorschlag gebaut). Gebraucht vor Abschnitt 25.
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt, wie gebaut.

### ~~F-59 Was Käufer sehen, wenn der Creator Gekauftes löscht~~
- **Frage:** Behalten Fans den Zugang zu einem gekauften Beitrag oder Produkt, wenn der Creator ihn löscht?
- **Hintergrund:**
  - Gelöschtes liegt 30 Tage im Papierkorb und ist in dieser Zeit für alle verborgen, auch für Käufer (Abschnitte 6 bis 8). Danach wird es endgültig entfernt.
  - Weder PRD noch Vorlage sagen, was mit Einzelkäufen geschieht. PRD Abschnitt 9 verlangt nur, dass jede Zahlung im Kontobuch und auf dem Beleg nachvollziehbar bleibt.
  - Bei digitalen Inhalten erwarten Käufer in der Regel, dass ein Kauf bleibt. Eine Rückerstattung bei Löschung kostet den Creator Geld und Stripe-Gebühren.
- **Vorschlag:**
  - Gekauftes bleibt für die Käufer sichtbar, auch nach dem Löschen, nur in ihrer Bibliothek und nicht mehr auf der Seite. Neue Käufe sind nicht mehr möglich.
  - Der Creator sieht beim Löschen den Hinweis, dass Käufer den Zugang behalten.
- **Bis zur Antwort:**
  - Beiträge, Produkte und ihre Dateien mit einer Bestellung werden nach Ablauf des Papierkorbs nicht endgültig entfernt. Die Bestellungen und die Buchungen bleiben ohnehin.
  - Der Zugang bleibt wie bisher: Was im Papierkorb liegt, ist für alle verborgen, auch für Käufer. Ob es für Käufer sichtbar wird, entscheidet die Antwort.
- **Blockiert:** der Zugang zu gelöschten Käufen. Gebraucht vor Abschnitt 29 (Start).
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt. Gebaut am 15.12.2026 (Abschnitt 30, Bericht `docs/berichte/30-entscheide.md`).

### ~~F-60 Pause einer Mitgliedschaft~~
- **Frage:** Wann beginnt eine Pause, was sieht das Mitglied währenddessen, und wie oft darf es pausieren?
- **Hintergrund:**
  - B-3: Mitglieder pausieren selbst für 1 bis 3 Monate. Kriterium 6: Wer einen Monat pausiert, wird nicht belastet und ist danach automatisch wieder aktiv.
  - Die Vorlage hat keine Pause. Im Studio kennt sie nur die Stände «Aktiv», «Zahlung offen» und «Gekündigt».
  - Bei Stripe gibt es eine echte Pause: Das Abo steht still, es entstehen keine Rechnungen, und am Ende beginnt mit der ersten Zahlung eine neue Periode. Stripes eigenes Kundenportal lässt jedes Abo höchstens einmal in 12 Monaten pausieren.
- **Vorschlag:**
  1. Die Pause beginnt am Ende der bezahlten Periode. Bis dahin hat das Mitglied vollen Zugang.
  2. Während der Pause sieht es nur, was auch Follower sehen. Sein Platz in der Stufe bleibt ihm (Platzlimit).
  3. Nach 1, 2 oder 3 Monaten (Wahl des Mitglieds) wird die Zahlungsart belastet, und eine neue Periode beginnt. Schlägt die Zahlung fehl, bleibt die Mitgliedschaft pausiert, und es gilt die Zahlungsrettung (Abschnitt 21).
  4. «Pause beenden» geht jederzeit: Die Zahlung folgt sofort, der Zugang ist gleich wieder da.
  5. Höchstens eine Pause in 12 Monaten je Mitgliedschaft (einstellbar).
  6. Nur Monatsabos lassen sich pausieren. Ein Jahresabo lässt sich wechseln oder kündigen.
  7. Eine geplante Pause lässt sich vor ihrem Beginn wieder aufheben.
- **Bis zur Antwort:** wie vorgeschlagen gebaut; die Zahl der Pausen in 12 Monaten ist einstellbar (`MEMBERSHIP_PAUSES_PER_YEAR`, 1).
- **Blockiert:** nichts (Vorschlag gebaut). Gebraucht vor Abschnitt 29 (Start).
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt, wie gebaut.

### ~~F-61 Stufenwechsel und neue Preise~~
- **Frage:** Wann gilt ein Wechsel der Stufe oder vom Monats- zum Jahresabo, wie wird abgerechnet, und was zahlen bestehende Mitglieder, wenn der Creator den Preis ändert?
- **Hintergrund:**
  - F-5: Mitgliedschaft in zwei Klicks wechseln. PRD Abschnitt 9: Stufenwechsel und Jahresabo sind in Stripe Billing abgebildet. Wie abgerechnet wird, sagen PRD und Vorlage nicht.
  - Preise sind versioniert (V-7): Ein neuer Preis ist ein neuer Eintrag; der alte bleibt.
- **Vorschlag:**
  1. **Teurer** (höhere Stufe oder vom Monats- zum Jahresabo): sofort. Für den Rest der laufenden Periode wird nur die Differenz belastet (anteilig). Der Zugang zur neuen Stufe gilt, sobald diese Zahlung durch ist; schlägt sie fehl, bleibt alles beim Alten.
  2. **Günstiger** (tiefere Stufe oder vom Jahres- zum Monatsabo): am Ende der bezahlten Periode. Bis dahin bleibt die bisherige Stufe; der Wechsel lässt sich bis dahin zurücknehmen.
  3. Eine volle Stufe nimmt auch per Wechsel niemanden auf.
  4. Während einer Pause und nach einer Kündigung gibt es keinen Wechsel. Wer wechseln will, beendet zuerst die Pause oder nimmt die Kündigung zurück.
  5. **Neuer Preis:** Bestehende Mitglieder zahlen weiter ihren bisherigen Preis. Der neue Preis gilt für neue Mitglieder und bei einem Wechsel.
- **Bis zur Antwort:** wie vorgeschlagen gebaut.
- **Blockiert:** nichts (Vorschlag gebaut). Gebraucht vor Abschnitt 29 (Start).
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt, wie gebaut.

### ~~F-62 Kündigung: Gründe, Angebote, Rücknahme~~
- **Frage:** Welche Gründe stehen zur Wahl, welches Angebot passt zu welchem Grund, und wie oft gibt es den Rabatt?
- **Hintergrund:**
  - B-2: Der Kündigungsablauf fragt den Grund und bietet passend Pause, tiefere Stufe, Rabatt oder Jahresabo an. F-5: in zwei Klicks.
  - F-04 ist beantwortet: Den Rabatt legt der Creator fest, Startwert 30 % für 2 Monate. Gründe, Zuordnung und Häufigkeit sagt niemand.
- **Vorschlag:**
  1. **Zwei Klicks:** «Mitgliedschaft kündigen» öffnet den Dialog, «Kündigung bestätigen» kündigt. Der Grund ist freiwillig; erst wenn einer gewählt ist, erscheint das passende Angebot.
  2. **Gründe und Angebote:**

     | Grund | Angebot |
     | --- | --- |
     | «Es ist mir gerade zu teuer» | tiefere Stufe, falls es eine gibt; sonst der Rabatt |
     | «Ich habe gerade keine Zeit dafür» | Pause (nur Monatsabo, F-60) |
     | «Ich zahle lieber einmal im Jahr» | Jahresabo, falls die Stufe einen Jahrespreis hat |
     | «Mir fehlen Inhalte» | der Rabatt |
     | «Etwas anderes» | kein Angebot |

  3. **Rabatt:** Höhe 5 bis 90 %, Dauer 1 bis 12 Monate, vom Creator im Studio unter «Angebote» einstellbar und abschaltbar. Jede Mitgliedschaft bekommt ihn höchstens einmal.
  4. **Wirkung:** Gekündigt wird auf das Ende der bezahlten Periode; bis dahin bleibt der Zugang. Bis dahin lässt sich die Kündigung mit «Mitgliedschaft fortsetzen» zurücknehmen. Wer während einer Pause kündigt, endet sofort, weil keine Periode bezahlt ist.
  5. **Grund:** Er wird gespeichert und erscheint für den Creator nur gezählt in den Auswertungen (Abschnitt 23), nicht beim einzelnen Mitglied.
- **Bis zur Antwort:** wie vorgeschlagen gebaut.
- **Blockiert:** nichts (Vorschlag gebaut). Gebraucht vor Abschnitt 29 (Start).
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt, wie gebaut.

### ~~F-63 Stufe mit Mitgliedern löschen~~
- **Frage:** Was geschieht mit zahlenden Mitgliedern, wenn der Creator ihre Stufe löscht?
- **Hintergrund:**
  - Die Vorlage regelt nur die Beiträge: Wird die letzte Stufe gelöscht, werden Beiträge für Mitglieder zum Entwurf. Gelöschte Stufen liegen 30 Tage im Papierkorb.
  - Heute behält eine Stufe im Papierkorb ihre Mitglieder. Mit echten Abos liefe die Belastung weiter, während die Stufe auf der Seite fehlt.
  - Die Frage ist verwandt mit F-13 (Seite offline nehmen).
- **Vorschlag:** wie F-13: Die Stufe verschwindet sofort von der Seite, und niemand kann mehr beitreten. Alle Abos der Stufe enden am Ende ihrer bezahlten Periode; die Mitglieder erhalten eine Nachricht. «Rückgängig» stellt die Stufe wieder her und setzt die Abos fort, solange keines geendet hat.
- **Bis zur Antwort:** Eine Stufe mit laufenden bezahlten Abos lässt sich nicht löschen (`tier_has_members`); der Dialog sagt, warum. Ohne Abos bleibt das Löschen wie bisher.
- **Blockiert:** das Löschen einer Stufe mit Mitgliedern. Gebraucht vor Abschnitt 29 (Start).
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt. Gebaut am 15.12.2026 (Abschnitt 30, Bericht `docs/berichte/30-entscheide.md`).

### ~~F-64 Mitglied werden als Gast, mit TWINT, und Nachrichten dazu~~
- **Frage:** Können Gäste ohne Anmeldung Mitglied werden, wie wird die eine TWINT-Ermächtigung je Fan gehalten, und welche E-Mails gehören zur Mitgliedschaft?
- **Hintergrund:**
  - F-2: Gastkauf nur mit E-Mail. Eine Mitgliedschaft muss das Mitglied aber später pausieren, wechseln oder kündigen können.
  - PRD Abschnitt 9: genau eine TWINT-Ermächtigung je Fan, genutzt für alle Abos bei allen Creatorn. Eine zweite Ermächtigung widerruft die erste, auch wenn sie aus einem anderen Checkout stammt. Kriterium 3: Ein zweites TWINT-Abo nutzt die bestehende Ermächtigung.
  - Ob es zur Mitgliedschaft E-Mails gibt, sagen PRD und Vorlage nicht.
- **Vorschlag:**
  1. **Gäste** werden Mitglied wie beim Gastkauf (F-55): Die Mitgliedschaft gehört dem Konto mit dieser E-Mail; verwalten lässt sie sich nach der Anmeldung im Fan-Bereich.
  2. **Angemeldete Fans mit TWINT-Ermächtigung** sehen «Mit TWINT bezahlen» und schliessen ohne Checkout mit der bestehenden Ermächtigung ab. Im Checkout fehlt TWINT dann, damit keine zweite Ermächtigung entsteht.
  3. **Entsteht trotzdem eine neue Ermächtigung** (zum Beispiel als Gast), ersetzt sie die alte: Aera stellt alle TWINT-Abos des Kontos auf die neue um. Die alte ist dann ohnehin widerrufen.
  4. **E-Mails:** je eine beim Beitritt, beim Wechsel, bei Pause und Kündigung, mit Link in den Fan-Bereich. Belege liegen dort als PDF (F-57); für die monatliche Abbuchung gibt es keine eigene E-Mail.
- **Bis zur Antwort:** wie vorgeschlagen gebaut.
- **Blockiert:** nichts (Vorschlag gebaut). Gebraucht vor Abschnitt 29 (Start).
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt, wie gebaut.

### ~~F-65 Gast wird Mitglied, obwohl das Konto schon Mitglied ist~~
- **Frage:** Was geschieht, wenn jemand als Gast einer Seite beitritt, deren Mitglied das Konto mit dieser E-Mail schon ist?
- **Hintergrund:**
  - Angemeldet tritt ein Fan einer Seite nur einmal bei; ein zweiter Beitritt wird abgewiesen («Du bist schon Mitglied»).
  - Ein Gast gibt nur eine E-Mail an (F-64, Punkt 1). Würde Aera beim Beitritt prüfen, ob diese Adresse schon Mitglied ist, und den Beitritt abweisen, könnte jede Person so herausfinden, ob eine fremde Adresse Mitglied einer Seite ist. Das darf nicht sein.
  - Nach der Zahlung gehört die Mitgliedschaft dem Konto dieser Adresse (F-55). Das Konto hätte dann zwei laufende Mitgliedschaften bei derselben Seite, und beide würden belastet.
- **Vorschlag:**
  - Der Gastbeitritt bleibt ohne Prüfung möglich.
  - Nach der Zahlung zeigt der Fan-Bereich beide Mitgliedschaften; eine lässt sich mit «Mitgliedschaft kündigen» beenden.
  - Die E-Mail zum Beitritt weist darauf hin, wenn das Konto bei dieser Seite schon Mitglied ist, damit niemand unbemerkt doppelt zahlt.
  - Alternative: Die zweite Mitgliedschaft wird nach der Zahlung automatisch zum Periodenende gekündigt, und der Fan erhält eine E-Mail dazu.
- **Bis zur Antwort:** Der Gastbeitritt wird nicht geprüft; beide Mitgliedschaften laufen und erscheinen im Fan-Bereich (Teil 4 von Abschnitt 20). Der Hinweis in der E-Mail ist noch nicht gebaut.
- **Blockiert:** nichts (Vorschlag gebaut). Gebraucht vor Abschnitt 29 (Start).
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt (Hinweis in der E-Mail, keine automatische Kündigung). Gebaut am 15.12.2026 (Abschnitt 30, Bericht `docs/berichte/30-entscheide.md`).

### ~~F-66 Zahlungsrettung: Zeitplan, Nachrichten und Link ohne Anmeldung~~
- **Frage:** Wie oft versucht Aera eine fehlgeschlagene Abbuchung erneut, welche Nachrichten bekommt das Mitglied, wann endet die Mitgliedschaft, und darf der Link in der E-Mail ohne Anmeldung zur neuen Zahlungsart führen?
- **Hintergrund:**
  - B-1: gestaffelte Wiederholversuche, eine Nachricht mit Ein-Klick-Aktualisierung der Zahlungsart, 7 Tage Karenz mit Zugriff. Kriterium 5: Nach der neuen Zahlungsart läuft das Abo ohne Unterbruch weiter. Die 7 Tage sind ein Beispielwert und müssen einstellbar sein.
  - Die Vorlage zeigt im Studio «Noch N Tage» und «Danach endet die Mitgliedschaft.» Texte für das Mitglied hat sie nicht.
  - Die Wiederholversuche macht Stripe (Smart Retries). Zeitplan, Stripes eigene E-Mails und was nach dem letzten Versuch geschieht, stellt man nur im Stripe-Dashboard ein, nicht über die API.
  - Stripes eigener Link zum Aktualisieren gilt nur für Karten, nicht für TWINT.
- **Vorschlag:**
  1. **Stripe-Einstellung** (einmal im Dashboard, im Testmodus und später live): Smart Retries über 1 Woche; nach dem letzten Versuch das Abo kündigen; Stripes eigene E-Mails zu fehlgeschlagenen Zahlungen aus, weil Aera eigene schickt.
  2. **Karenz:** 7 Tage ab dem ersten Fehlschlag (`DUNNING_GRACE_DAYS`). So lange behält das Mitglied den Zugang, wenn die Rechnung an bezahlte Zeit anschliesst. Nach einer Pause (F-60, Punkt 3) gibt es in dieser Zeit keinen Zugang.
  3. **Ende:** Nach der Karenz beendet Aera die Mitgliedschaft selbst, auch wenn Stripe noch versuchen würde: offene Rechnung annullieren, Abo sofort kündigen. Wer wieder Mitglied werden will, tritt neu bei.
  4. **Nachrichten an das Mitglied:**
     - Beim ersten Fehlschlag: «Deine Zahlung an {Creator} ist fehlgeschlagen». Betrag, Stufe, Frist, Schaltfläche «Zahlungsart aktualisieren».
     - 2 Tage vor der Frist, wenn noch offen (`DUNNING_REMINDER_DAYS`): «Noch 2 Tage: Deine Mitgliedschaft bei {Creator} endet am {Datum}», dieselbe Schaltfläche.
     - Am Ende: «Deine Mitgliedschaft bei {Creator} ist beendet», mit «Seite öffnen».
     - Keine E-Mail bei jedem weiteren Fehlschlag und keine bei Erfolg; der Beleg liegt im Fan-Bereich (F-64, Punkt 4).
  5. **Link ohne Anmeldung:** Der Link in der E-Mail öffnet eine Seite ohne Anmeldung. Sie zeigt nur Creator, Stufe, Betrag und Frist und erlaubt nur zwei Dinge: eine neue Zahlungsart für genau diese Mitgliedschaft angeben oder die Zahlung erneut versuchen. Der Link gilt, solange die Rettung offen ist; danach führt er ins Leere. Die gespeicherte Zahlungsart zeigt die Seite nicht. Angemeldete Mitglieder finden dieselben Aktionen im Fan-Bereich.
  6. **Creator:** keine E-Mail; die Aufgabe auf «Start» und das Segment «Zahlung offen» im Studio wie in der Vorlage.
- **Bis zur Antwort:** wie vorgeschlagen gebaut. Karenz und Erinnerung sind einstellbar (`DUNNING_GRACE_DAYS` 7, `DUNNING_REMINDER_DAYS` 2). Die Stripe-Einstellung aus Punkt 1 steht in der Anleitung für den Start (Abschnitt 29).
- **Blockiert:** nichts (Vorschlag gebaut). Gebraucht vor Abschnitt 29 (Start).
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt, wie gebaut. Die Einstellung bei Stripe macht Alexander im Dashboard, wie in F-26 unter «Für die Zahlungsrettung» beschrieben; sie steht in der Anleitung für den Start (Abschnitt 29).

### ~~F-67 Erstattungen und Rückbuchungen: wer erstattet, Teilbeträge, Gebühren, Zugang~~
- **Frage:** Wer darf eine Zahlung erstatten? Was geschieht bei einer Teilerstattung mit Zugang und Gebühren? Wer trägt die Gebühren, die Stripe bei Erstattungen und Rückbuchungen behält? Wie läuft eine Rückbuchung (Dispute) ab?
- **Hintergrund:**
  - PRD Abschnitt 9: «Eine Erstattung entzieht das Zugriffsrecht und holt den Creator-Anteil zurück. Bei voller Erstattung verzichtet die Plattform auf ihre Gebühr.» und «Eine Rückbuchung belastet den Anteil des Creators.» Kriterium 9: «Eine Erstattung entzieht den Zugriff und bucht den Creator-Anteil zurück.» A-6 (Übersicht über Rückbuchungen und Erstattungen) baut Abschnitt 27.
  - Zu Teilerstattungen, zu Stripes Gebühren und dazu, wer erstattet, sagen PRD und Vorlagen nichts. Die Vorlagen haben keine Erstattung.
  - Das Gebührenmodell ist offen (PRD Abschnitt 2). Heute trägt der Creator die Zahlungsgebühr: Sie geht von seinem Anteil ab (Abschnitt 18).
  - Aus Stripes Doku (12.12.2026), für «separate charges and transfers»:
    - Stripe belastet jede Erstattung und jede Rückbuchung dem Konto der Plattform. Den Creator-Anteil holt die Plattform mit einer Transfer-Rückbuchung zurück.
    - Die Zahlungsgebühr gibt Stripe bei einer Erstattung nicht zurück. Bei einer Rückbuchung zieht Stripe zusätzlich eine feste Gebühr ab.
    - Aera trägt die Verluste der Creator-Konten (Abschnitt 18). Eine Transfer-Rückbuchung macht deshalb ein leeres Creator-Konto negativ, statt zu scheitern. Stripe hält dafür Geld der Plattform zurück und zieht den Betrag vom Bankkonto des Creators ein, wenn das eingeschaltet ist.
    - Stripe Tax senkt die Steuer bei einer Erstattung selbst, anteilig.
    - TWINT: volle und teilweise Erstattungen bis 180 Tage nach der Zahlung; Rückbuchungen gibt es auch bei TWINT.
- **Vorschlag:** Der Grundsatz dahinter: Vom Creator wird nie mehr geholt, als die PRD sagt, nämlich sein Anteil. Was sonst verloren geht, trägt die Plattform, bis Alexander anders entscheidet.
  1. **Wer erstattet:** In Stufe 1 nur die Plattform, nämlich ein Admin in einem neuen Admin-Bereich «Zahlungen» (Zahlung über die Belegnummer finden, voll oder teilweise erstatten, mit Grund, im Audit-Protokoll). Dazu kommen die automatischen Erstattungen aus Abschnitt 24 (D-2). Eine Erstattung im Stripe-Dashboard bucht Aera ebenfalls, aus Stripes Ereignis. Creator erstatten nicht selbst; die PRD sieht das nicht vor.
  2. **Volle Erstattung:**
     - Der Zugang endet sofort.
     - Der Creator gibt seinen Anteil zurück.
     - Die Plattform verzichtet auf ihre Gebühr, und die Steuer wird zurückgebucht.
     - Die Zahlungsgebühr, die Stripe behält, trägt die Plattform (`REFUND_FEE_BEARER=platform`, umstellbar auf `creator`).
  3. **Teilerstattung:**
     - Der Zugang bleibt.
     - Der Betrag verteilt sich anteilig auf Steuer, Plattformgebühr, Zahlungsgebühr und Creator-Anteil. So ergibt eine Folge von Teilerstattungen bis zum vollen Betrag genau die volle Erstattung.
     - Die PRD nennt den Verzicht auf die Plattformgebühr nur bei voller Erstattung. Wenn die Plattform bei Teilerstattungen ihre ganze Gebühr behalten soll, ist das eine Umstellung in der Regel.
  4. **Den Anteil zurückholen:**
     - Ist der Transfer noch nicht gesendet (7 Tage Verzögerung bei neuen Creatorn), wird er gekürzt oder entfällt.
     - Ist er gesendet, holt Aera den Anteil mit einer Transfer-Rückbuchung bei Stripe zurück.
     - Lehnt Stripe die Rückbuchung ab, bleibt der Betrag als Schuld des Creators im Kontobuch und wird mit seinen nächsten Transfers in derselben Währung verrechnet.
  5. **Rückbuchung (Dispute):**
     - Sobald Stripe das Geld abzieht, ist der Zugang gesperrt und der Creator-Anteil wird wie in Punkt 4 zurückgeholt (PRD: «belastet den Anteil des Creators»).
     - Die Gebühr der Rückbuchung trägt die Plattform (`DISPUTE_FEE_BEARER=platform`, umstellbar auf `creator`).
     - Eine Mitgliedschaft mit angefochtener Zahlung endet sofort.
     - Anfechten macht die Plattform im Stripe-Dashboard; eine eigene Ansicht für Belege der Anfechtung gibt es in Stufe 1 nicht.
     - Gewinnt die Plattform, geht der Anteil wieder an den Creator, und ein Kauf ist wieder freigeschaltet. Eine beendete Mitgliedschaft bleibt beendet.
     - Die Steuer wird wie bei einer Erstattung zurückgebucht. Ob das so stimmt, hängt von der Steuerrolle ab (PRD Abschnitt 2, offen).
  6. **Mitgliedschaft:**
     - Eine volle Erstattung der Zahlung für die laufende Periode beendet die Mitgliedschaft sofort, ohne weitere Abbuchung.
     - Die Erstattung einer älteren Periode ändert nur das Geld.
     - Eine Teilerstattung ändert an der Mitgliedschaft nichts.
  7. **Kauf und Trinkgeld:**
     - Ein voll erstatteter Kauf verschwindet aus der Bibliothek als Zugang und steht dort als «Erstattet».
     - Ein Trinkgeld ändert nur das Geld.
  8. **Belege und Nachrichten:**
     - Der Fan bekommt zu jeder Erstattung eine E-Mail und eine Gutschrift als PDF. Die Gutschrift hat eine eigene Nummer aus demselben Zähler wie die Belege (F-57) und verweist auf den Beleg.
     - Bei einer Rückbuchung bekommt der Creator eine E-Mail, weil ihm Geld abgezogen wird.
     - Erstattungen und Rückbuchungen zeigt das Studio unter «Einnahmen» (Abschnitt 23).
- **Bis zur Antwort:** wie vorgeschlagen bauen; wer die Gebühren trägt, ist einstellbar.
- **Blockiert:** nichts (Vorschlag gebaut). Gebraucht vor Abschnitt 29 (Start), zusammen mit dem Gebührenmodell.
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt, wie gebaut. Die Gebühren bei Erstattungen und Rückbuchungen trägt vorerst die Plattform (`REFUND_FEE_BEARER`, `DISPUTE_FEE_BEARER`). Mit dem Entscheid über das Gebührenmodell (PRD Abschnitt 2) werden die zwei Werte neu gesetzt; der Code bleibt.

## Zugänge und Dienste

### F-17 Rechtstexte und Impressum
- **Frage:** Wer liefert die Rechtstexte und das Impressum?
- **Hintergrund:**
  - Nötig sind Nutzungsbedingungen für Creator und Fans, Inhaltsrichtlinie, Datenschutzerklärung und Impressum (PRD Abschnitt 12).
  - Für Fans in der EU kommen der Hinweis zum Widerrufsrecht bei digitalen Inhalten im Checkout und die Zustimmung dazu.
  - TWINT verlangt ein Impressum mit Name und Adresse.
- **Vorschlag:**
  - Ich baue die Seiten und die Zustimmungen im Checkout.
  - Die Texte liefert eine Fachperson.
  - Ohne Texte geht nichts auf Railway (HALT C).
- **Blockiert:** Abschnitt 29; Hinweise im Checkout (Abschnitt 19)
- **Gesammelt für die Fachperson (15.12.2026):** Diese Punkte aus anderen Fragen gehören zu den Rechtstexten:
  - Mindestalter 16 in den Nutzungsbedingungen (F-14).
  - Einwilligung zur Messung und Erklärung der erziehungsberechtigten Person, Wortlaut prüfen (F-37, Punkt 1).
  - Meldegründe gegen die Inhaltsrichtlinie und Wortlaut der Erklärung beim Urheberrecht (F-49).
  - Ob Kanal-Cookie und Aufrufzähler eine Einwilligung brauchen (F-48, F-72).
  - Monatsstände der Sicherung in der Datenschutzerklärung (F-78).
- **Vorgemerkt für die Texte (F-83, 14.12.2026):** Die Bilder und Filme der Beispielprofile auf der Startseite sind mit KI erzeugt. Alexander will das nicht auf der Seite, sondern in den Nutzungsbedingungen oder einem anderen Rechtstext stehen haben. Die Fachperson prüft dabei, ob das genügt.
- **Antwort:** offen

### F-18 E-Mail-Dienst
- **Frage:** Welcher Dienst verschickt die E-Mails?
- **Hintergrund:** Gebraucht für Anmeldelinks, Belege, Beitrags-E-Mails, Einladungen und Zahlungsrettung. Lokal fängt Mailpit alles ab.
- **Vorschlag:**
  - Ein Dienst mit EU-Region und Vertrag zur Auftragsbearbeitung, zum Beispiel Amazon SES in Frankfurt oder Brevo.
  - Der Versand liegt hinter einer eigenen Schnittstelle und lässt sich austauschen.
  - Die Absenderdomain hängt an F-23.
- **Blockiert:** echter Versand ab der eigenen Domain (F-23); spätestens Abschnitt 29
- **Antwort (teilweise, 12.12.2026):** «F-18 … soll auch gebaut werden.»
  - **So habe ich es verstanden:** Der Versand über einen echten Dienst wird jetzt gebaut. Weil in deiner Umgebung «Aera» ein Schlüssel für Resend liegt («Resend API Key (Einrichtung)»), baue ich Resend als ersten Dienst, hinter der bestehenden Schnittstelle des Pakets `email`. Lokal und in den Tests bleibt Mailpit.
  - **Bitte bestätigen:** ob Resend der gewünschte Dienst ist, und ob er die Anforderung aus dem Vorschlag erfüllt (Versandregion in der EU, Vertrag zur Auftragsbearbeitung). Falls «F-18» ein Schreibfehler für F-15 war, sag es mir; dann bleibt der Versand bei Mailpit.
  - **Offen bleibt:** die Absenderdomain (F-23). Ohne geprüfte eigene Domain verschickt Resend nichts an fremde Adressen.
  - **Gebaut (12.12.2026, Bericht `docs/berichte/f-18-email-resend.md`):**
    - Der Worker verschickt wahlweise über SMTP (lokal Mailpit) oder über die HTTP-Schnittstelle von Resend. Die Wahl trifft `MAIL_TRANSPORT=smtp|resend`; Standard ist `smtp`.
    - Jeder Auftrag schickt einen festen Idempotenzschlüssel mit. Wiederholt der Worker einen Auftrag, verschickt Resend die E-Mail nicht ein zweites Mal.
    - Lehnt Resend eine E-Mail ab (zum Beispiel ungültiger Absender oder Schlüssel), versucht es der Worker nicht weiter. Bei Überlast, Zeitüberschreitung oder Serverfehlern versucht er es später erneut.
    - Geprüft ist das nur gegen einen lokalen Nachbau von Resend. Diese Umgebung erreicht `api.resend.com` nicht, und der Schlüssel liegt in der Umgebung «Aera».
  - **Für die EU-Region:** Die Absenderdomain wird bei Resend in der Region `eu-west-1` (Irland) angelegt. Für den Code ändert sich dadurch nichts.

### F-19 Bot-Schutz
- **Frage:** Welcher Bot-Schutz kommt bei Registrierung und Checkout zum Einsatz?
- **Hintergrund:** Die PRD verlangt Bot-Schutz an beiden Stellen und nennt keinen Dienst.
- **Vorschlag:**
  - Cloudflare Turnstile, ohne Bilderrätsel und passend zu Cloudflare.
  - Für die Tests gibt es dort offizielle Testschlüssel.
- **Blockiert:** Teil von Abschnitt 3 und 19
- **Antwort:** offen

### F-20 Dienst für die automatische Inhaltsprüfung
- **Frage:** Welcher Dienst prüft Uploads automatisch auf verbotene Inhalte?
- **Hintergrund:** A-2 verlangt die automatische Prüfung jedes Uploads.
- **Vorschlag:**
  - Ein Dienst mit Verarbeitung in der EU, zum Beispiel Sightengine oder Amazon Rekognition in Frankfurt.
  - Die Prüfung liegt hinter einer eigenen Schnittstelle.
  - Stichproben von Hand laufen über die Warteschlange und brauchen keinen Dienst.
- **Blockiert:** A-2 in Abschnitt 14 (nur der automatische Teil)
- **Antwort:** offen

### F-21 Fehlererfassung und Alarmempfänger
- **Frage:** Womit werden Fehler erfasst, und wer erhält die Alarme?
- **Hintergrund:** Die PRD verlangt Fehlererfassung und Alarme bei Webhook-Rückstau und steigender Zahlungsfehlerquote.
- **Vorschlag:**
  - Sentry mit Datenregion EU.
  - Alarme gehen per E-Mail und Push an dich.
- **Ergänzung (13.12.2026), Schwellen der Alarme:** Die PRD nennt keine Werte. Alle Werte sind Konfiguration. Ich schlage diese Startwerte vor:
  - **Webhook-Rückstau:** Alarm, wenn das älteste noch nicht verarbeitete Stripe-Ereignis länger als 15 Minuten wartet (`ALERT_WEBHOOK_BACKLOG_MINUTES=15`).
  - **Zahlungsfehlerquote:** Fehlgeschlagene Zahlungen geteilt durch alle Zahlungsversuche.
    - Versuche sind bezahlte und fehlgeschlagene Bestellungen sowie bezahlte und fehlgeschlagene Verlängerungen von Mitgliedschaften. Abgebrochene Checkouts zählen nicht.
    - Alarm, wenn in den letzten 60 Minuten alle drei Bedingungen gelten: mindestens 20 Versuche, eine Quote von mindestens 10 %, und mindestens das Doppelte der Quote der 7 Tage davor.
    - Variablen: `ALERT_PAYMENT_WINDOW_MINUTES=60`, `ALERT_PAYMENT_MIN_ATTEMPTS=20`, `ALERT_PAYMENT_FAILURE_FLOOR_BPS=1000`, `ALERT_PAYMENT_FAILURE_FACTOR=2`, `ALERT_PAYMENT_BASELINE_DAYS=7`.
    - In der ersten Zeit mit wenigen Zahlungen wird dieser Alarm kaum je ausgelöst. Wer früher gewarnt werden will, senkt die Zahl der Versuche.
  - Ein Alarm schliesst, sobald die Bedingung bei einer Prüfung nicht mehr gilt. Geprüft wird alle 5 Minuten.
  - **Empfänger:** `ALERT_EMAILS` mit einer oder mehreren Adressen. Ohne Adresse stehen die Alarme nur im Log. Push braucht einen Dienst und ist nicht gebaut.
- **In Abschnitt 28:** Die Alarme mit E-Mail werden nach diesem Vorschlag gebaut. Sentry (Fehlererfassung) wird nicht gebaut: Es braucht ein Konto und deinen Entscheid.
- **Gebaut (13.12.2026, Abschnitt 28 Teil 1):** Die Alarme mit E-Mail nach diesem Vorschlag, mit allen Variablen oben. Dazu gekommen sind zwei Einstellungen für die E-Mails: `ALERT_LOCALE=de-CH` (Sprache) und `ALERT_TIME_ZONE=Europe/Zurich` (Zeitzone der Zeiten). Mit Adressen in `ALERT_EMAILS` braucht der Cron-Dienst `MAIL_FROM` und einen E-Mail-Weg. Auf Railway ist nichts davon gesetzt; ohne Adresse stehen die Alarme nur im Log. Sentry und Push sind nicht gebaut.
- **Blockiert:** die Fehlererfassung in Abschnitt 28
- **Antwort:** offen

### F-22 Video-Dienst
- **Frage:** Mux oder Cloudflare Stream?
- **Hintergrund:** Das ist ein offener Entscheid der PRD (Abschnitt 2).
- **Was für den Entscheid zählt:**
  - Speicherort in der EU.
  - Signierte Abspiel-Tokens.
  - Kosten je Minute.
  - Livestream für Stufe 3.
- **Blockiert:** Abschnitt 16
- **Antwort:** offen

### F-23 Domain und Cloudflare
- **Frage:** Wann stehen Domain und Cloudflare-Zugang bereit?
- **Hintergrund:**
  - Name und Domain sind ein offener Entscheid der PRD.
  - Für eigene Domains der Creator braucht es ein Cloudflare-Konto mit der Zone der Plattform-Domain und Cloudflare for SaaS (Custom Hostnames).
  - Lokal laufen Subdomains über `*.localhost`; die Domain ist Konfiguration.
- **Blockiert:** Abschnitt 17; echte Subdomains in Abschnitt 29
- **Antwort:** offen

### F-24 Apple- und Google-Anmeldung
- **Frage:** Wann gibt es die Zugänge für «Mit Apple anmelden» und Google?
- **Hintergrund:**
  - Für Apple braucht es ein Apple-Developer-Konto mit Services ID, Key ID, Team ID und Schlüssel.
  - Für Google einen OAuth-Client.
  - Beide brauchen feste Rücksprung-Adressen, also die Domain.
- **Vorschlag:** Der Code wird gegen einen lokalen Testanbieter fertig gebaut. Der echte Test folgt, sobald die Zugänge da sind.
- **Blockiert:** echter Test in Abschnitt 3
- **Antwort:** offen

### F-25 Patreon-API-Client und Testkonto
- **Frage:** Wann gibt es einen Patreon-API-Client und ein Testkonto?
- **Hintergrund:**
  - Gebraucht werden ein registrierter API-Client (OAuth) und ein Creator-Testkonto mit Stufen und einigen Mitgliedern.
  - Patreon gibt die E-Mails der Mitglieder nur mit der passenden Berechtigung heraus. Das ist beim Einrichten zu prüfen.
- **Blockiert:** Abschnitt 26
- **Antwort:** offen

### F-26 Stripe-Testzugang und Netzwerkfreigabe
- **Frage:** Wann ist der Stripe-Testzugang bereit?
- **Was es braucht:**
  - Ein Stripe-Konto im Testmodus mit Connect als Plattform.
  - TWINT und SEPA-Lastschrift im Testmodus aktiviert.
  - Die Testschlüssel kommen über den sicheren Weg dieser Umgebung, nie im Chat und nie ins Repository.
  - Die Umgebung muss `api.stripe.com` erreichen. Zurzeit weist das Netzwerk sie ab; ich habe das geprüft.
- **Blockiert:** die Prüfung im Stripe-Testmodus in den Abschnitten 18 bis 24
- **Antwort (teilweise, 12.12.2026):** «Abschnitt 18 freigegeben, verwende Stripe-Verbindung!» HALT B ist für Abschnitt 18 aufgehoben.
  - **Stand der Verbindung:** Die Stripe-Verbindung dieser Sitzung zeigt nur das Live-Konto «Aera.so». Den Testmodus lehnt sie ab («No account found for the provided stripe_context and livemode»). Im Live-Konto mache ich nichts.
  - **Was du tun musst:**
    - Über den Link aus dem Chat gibst du der Verbindung eine Sandbox von «Aera.so» frei.
    - Den geheimen Schlüssel dieser Sandbox (`sk_test_…`) trägst du selbst in der Umgebung «patrone» ein: unter «Network secrets», Host `api.stripe.com`, Header `Authorization`, Präfix `Bearer`. Aus dieser Sitzung lässt sich das Formular dafür nicht öffnen.
    - Für Abschnitt 19 schaltest du in der Sandbox TWINT und SEPA-Lastschrift ein.
  - **Neue Umgebung:** Diese Sitzung läuft seit dem 12.12.2026 in der persönlichen Umgebung «patrone». Sie gehört zu diesem Repository, damit der Stripe-Schlüssel nicht in deiner Standard-Umgebung liegt, die alle deine Repositories nutzen.
  - **Bis der Schlüssel da ist:** Ich baue alles, was ohne Stripe prüfbar ist. Die Webhooks prüfe ich mit selbst signierten Ereignissen. Die Prüfung im Testmodus hole ich nach, sobald der Schlüssel wirkt; bis dahin steht sie im Bericht als nicht gelaufen.
  - **Stand nach Abschnitt 18 (12.12.2026):** Kein Schlüssel ist eingetragen, und `api.stripe.com` ist weiter gesperrt. Die Prüfung im Testmodus ist **nicht gelaufen**. Der Adapter ist gegen einen nachgebauten Stripe-Server und im Browser gegen einen lokalen Stripe-Ersatz geprüft (Bericht `docs/berichte/18-auszahlung.md`). Der Test `packages/payments/test/sandbox.test.ts` läuft, sobald `STRIPE_SECRET_KEY` mit einem Sandbox-Schlüssel gesetzt ist.
  - **Zusätzlich nötig, sobald die Sandbox da ist:** ein Ereignisziel (Event Destination) für `/webhooks/stripe` mit «Thin»-Ereignissen von der Plattform und den verbundenen Konten: `v2.core.account[…].updated` und die übrigen `v2.core.account`-Ereignisse, `v1.payout.*`, `v1.transfer.*` und, für Einzelkäufe (Abschnitt 19), von der Plattform `v1.checkout.session.completed`, `.async_payment_succeeded`, `.async_payment_failed` und `.expired`. Sein Signaturschlüssel (`whsec_…`) kommt als `STRIPE_WEBHOOK_SECRET` in die Umgebung, wie der Schlüssel. Laut Stripe-Doku wählt jedes Ziel einen Bereich: «Your account» (Plattform, dazu die `v2.core.account`-Ereignisse) oder «Connected accounts» (die Auszahlungen der verbundenen Konten, `v1.payout.*`). Es braucht also **zwei Ziele** auf dieselbe Adresse, jedes mit eigenem Signaturschlüssel. Seit Abschnitt 29 nimmt die API beide: den zweiten als `STRIPE_WEBHOOK_SECRET_CONNECTED`. Die Adresse auf Railway ist `https://<Web-Domain>/webhooks/stripe`; der Web-Dienst reicht die Ereignisse unverändert an die API weiter.
  - **Für Mitgliedschaften (Abschnitt 20)** kommen von der Plattform dazu: `v1.invoice.paid`, `v1.invoice.payment_failed`, `v1.customer.subscription.updated`, `.deleted`, `.paused`, `.resumed` und `v1.mandate.updated`. In der Sandbox braucht es ausserdem TWINT mit wiederkehrenden Zahlungen. Die Prüfung mit Test Clocks (Kriterien 2, 3 und 6) läuft, sobald der Schlüssel wirkt.
  - **Für die Zahlungsrettung (Abschnitt 21)** kommen von der Plattform dazu: `v1.invoice.payment_action_required`, `v1.invoice.voided` und `v1.invoice.marked_uncollectible`. In den Billing-Einstellungen der Sandbox («Fehlgeschlagene Zahlungen verwalten») schlage ich vor: Wiederholversuche innerhalb der Karenz von 7 Tagen, und nach dem letzten Versuch das Abo «überfällig belassen». Aera beendet die Mitgliedschaft selbst bei Ablauf der Frist; kündigt Stripe vorher, endet sie früher und die Rettung gilt als vom Anbieter beendet.
  - **Für Erstattungen und Rückbuchungen (Abschnitt 22)** kommen von der Plattform dazu: `v1.refund.created`, `.updated` und `.failed`, `v1.charge.refunded`, `v1.charge.refund.updated` sowie `v1.charge.dispute.created`, `.updated`, `.funds_withdrawn`, `.funds_reinstated` und `.closed`. Nachgetragen am 13.12.2026 (Abschnitt 29): Der Worker verarbeitet sie seit Abschnitt 22, in dieser Liste fehlten sie.
  - **Für die Frühwarnungen von Radar (Abschnitt 27)** kommen von der Plattform dazu: `v1.radar.early_fraud_warning.created` und `.updated`. Der Worker liest die Warnung mit ausgeklapptem `charge` neu; der Schlüssel braucht dafür Leserechte auf Radar-Frühwarnungen.
  - **Stand 14.12.2026 (Abschnitt 29, Staging):** Auf Railway verweisen api und worker schon auf die Shared Variables `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_WEBHOOK_SECRET_CONNECTED` und auf die Absenderangaben aus F-57. Solange es sie nicht gibt, bleibt Bezahlen aus. Was nur du tun kannst:
    - die Sandbox-Schlüssel und die zwei Ereignisziele in deinem Stripe-Konto anlegen;
    - die Werte als Shared Variables in «vorschau» eintragen.
    Die Tabelle steht im Bericht `docs/berichte/29-bereitstellung.md`, Teil 3.
  - **Nachtrag 14.12.2026:** Der Stripe-Konnektor sieht jetzt «Aera.so» im Testmodus und kein Live-Konto mehr. Die zwei Ereignisziele sind angelegt («Thin», `@self` mit 37 Ereignistypen und `@accounts` mit `v1.payout.*`), ohne dass ein Signaturschlüssel durch den Chat ging. **TWINT und SEPA-Lastschrift sind im Testmodus nicht verfügbar**; bitte im Dashboard unter Einstellungen › Zahlungsmethoden einschalten. Offen bei dir: API-Schlüssel, die zwei Signaturschlüssel (Workbench › Webhooks), Absenderangaben (F-57) und TWINT/SEPA.
  - **Nachtrag 14.12.2026, später:** TWINT und SEPA-Lastschrift sind jetzt im Testmodus verfügbar und eingeschaltet (erneut gelesen).
  - **Nachtrag 14.12.2026, Übernahme:** Die Werte sind eingetragen und übernommen. Der geheime Schlüssel `STRIPE_SECRET_KEY` hat aber nicht die erwartete Form, darum starten api und worker damit nicht. Bitte in Railway (Umgebung «vorschau», Shared Variables) prüfen:
    - Der Wert beginnt mit `sk_test_` oder `rk_test_`.
    - Er hat kein Leerzeichen und keinen Zeilenumbruch, auch nicht am Ende.
    - Er steht ohne Anführungszeichen und ohne `STRIPE_SECRET_KEY=` davor.

    Dasselbe gilt für die zwei Signaturschlüssel (`whsec_…`). Nach dem nächsten Ausliefern nennt das Log die Art des Fehlers, ohne den Wert zu zeigen.
  - **Nachtrag 14.12.2026, Befund:** Das Log nennt den Fehler: In `STRIPE_SECRET_KEY` steht der veröffentlichbare Schlüssel (`pk_test_…`). Der geheime Schlüssel steht in der Sandbox «Aera.so» unter Entwickler › API-Schlüssel, Abschnitt «Standardschlüssel», Zeile «Secret key» (`sk_test_…`, sichtbar nach «Reveal test key»). Er gehört in `STRIPE_SECRET_KEY`, der veröffentlichbare in `STRIPE_PUBLISHABLE_KEY`.
  - **Nachtrag 14.12.2026, 12:07 UTC:** Der geheime Schlüssel stimmt jetzt, der worker läuft wieder. Die api lehnt noch beide Signaturschlüssel ab: In `STRIPE_WEBHOOK_SECRET` und `STRIPE_WEBHOOK_SECRET_CONNECTED` steht ein API-Schlüssel (`sk_`/`rk_`). Die richtigen Werte stehen in Workbench › Webhooks beim jeweiligen Ereignisziel unter «Signing secret» (`whsec_…`): `aera-vorschau-plattform` für `STRIPE_WEBHOOK_SECRET`, `aera-vorschau-verbundene-konten` für `STRIPE_WEBHOOK_SECRET_CONNECTED`. Die zwei Werte sind verschieden.
  - **Nachtrag 14.12.2026, 12:19 UTC:** Alle Stripe-Werte haben jetzt die richtige Form, api und worker laufen mit Bezahlen. Offen ist nur noch die Prüfung im Testmodus: Kauf, Mitgliedschaft, Kündigung und Zahlungsrettung auf der Vorschau, dabei auch der Empfang der Ereignisse über beide Ziele.
  - **Nachtrag 14.12.2026, 13:20 UTC:** «Mit Stripe verbinden» brach zweimal ab mit «Stripe hat die Anfrage abgelehnt» und «spätestens bis 1. Januar 1970». Das lag am Code, nicht an deinen Angaben: Die api verlangte von Stripe einen Link zum Ändern von Angaben (`account_update`), den Stripe für Konten mit Express-Dashboard nie ausstellt; und eine überfällige Angabe ohne Datum wurde als 1.1.1970 angezeigt. Behoben in `4ddc135` und `326cc25`. Nach dem Ausliefern bitte erneut auf «Mit Stripe verbinden» tippen; es öffnet sich dann Stripes Formular. Die Angaben dort sind Testdaten der Sandbox.
  - **Nachtrag 14.12.2026, 14:25 UTC:** Die Auszahlung ist eingerichtet. Dass danach «Stripe braucht noch Angaben.» stand, bis du neu geladen hast, lag ebenfalls am Code: Stripe schaltet das Konto erst einige Sekunden nach der Rückkehr frei, und die Seite fragte nur einmal nach. Jetzt folgt sie dem Konto bis zu 60 Sekunden und zeigt den neuen Stand ohne Neuladen. Offen bleibt die Prüfung im Testmodus: Kauf, Mitgliedschaft, Kündigung und Zahlungsrettung, dabei der Empfang der Ereignisse über beide Ziele.

---

## Weiteres

### F-27 Englische Texte
- **Frage:** Wer prüft die englischen Texte?
- **Hintergrund:** Die Vorlagen sind nur deutsch. Die Oberfläche muss auch englisch sein.
- **Vorschlag:**
  - Ich übersetze.
  - Du oder eine Person deiner Wahl prüfst die Texte je Abschnitt stichprobenweise.
- **Blockiert:** nichts
- **Antwort:** offen

### ~~F-28 Gebühren: Startwerte, Trinkgeld, Vergleich mit Patreon~~
- **Frage:** Mit welchen Gebühren startet die Konfiguration, und darf die Startseite mit Patreon vergleichen?
- **Hintergrund:**
  - Die Gebührensätze sind Konfiguration, brauchen aber Startwerte.
  - Die PRD lässt die Gebühr auf Trinkgeld offen (Abschnitt 3).
  - Der Gebührenrechner der Startseite stellt 5 % gegen 10 % bei Patreon. Das ist eine öffentliche Aussage über einen Wettbewerber.
- **Vorschlag:**
  - Startwerte aus der PRD: Standard 5 %, Pro 2 %. Trinkgeld ebenfalls 5 %, bis du anders entscheidest.
  - Der Rechner liest die Sätze aus der Konfiguration.
  - Der Vergleich mit Patreon erscheint nur mit Quelle und Datum; ob er bleibt, entscheidest du.
- **Noch offen aus Abschnitt 18:** Worauf wird die Gebühr gerechnet? Die PRD nennt eine «Plattformgebühr auf Web-Umsatz» von 5 %, sagt aber nicht, ob mit oder ohne Steuer. Die Vorschau im Onboarding rechnet die Gebühr vom Preis und kennt keine Steuer. Gebaut ist die Gebühr auf dem Betrag ohne Steuer, kaufmännisch auf die kleinste Einheit gerundet (`platformFeeOf`). Die Gebühr des Zahlungsanbieters geht ohne Aufschlag an den Creator weiter (PRD Abschnitt 2).
- **Blockiert:** Gebührenrechner in Abschnitt 13
- **Antwort (12.12.2026):** Ja, der Vorschlag gilt: Standard 5 %, Pro 2 %, Trinkgeld 5 %, alles einstellbar. Der Vergleich mit Patreon bleibt, mit Quelle und Datum darunter; der Satz von Patreon ist ebenfalls Konfiguration.
- **Weiter offen:** Worauf die Gebühr gerechnet wird (mit oder ohne Steuer), siehe oben. Gebaut bleibt die Gebühr auf dem Betrag ohne Steuer.

### ~~F-29 Entdeckungs-Feed: Einzelheiten~~
- **Frage:** Wie genau funktioniert der Entdeckungs-Feed aus F-02?
- **Beantwortet (10.12.2026):**
  - **Wer erscheint:** Alle veröffentlichten Seiten erscheinen automatisch. Der Creator kann sich in den Einstellungen austragen.
  - **Was er zeigt:** Creator-Karten wie «Creator entdecken» in der Vorlage der Startseite: Bild, Name, Kategorie, Kurzbeschreibung, Suche, Kategorien, Profil-Vorschau mit dem neuesten öffentlichen Beitrag und Merkliste.
  - **Reihenfolge:** persönliche Empfehlung je Fan.
- **Noch offen, mit Vorschlag:**
  - **Ohne Einwilligung oder ohne Verlauf:** Neue Besucher und alle ohne Einwilligung (F-08) sehen die Creator in der Reihenfolge «zuletzt aktiv zuerst», also nach dem neuesten öffentlichen Beitrag.
  - **Signale für die Empfehlung:**
    - Nur mit Einwilligung.
    - Genutzt werden gefolgte Creator, Mitgliedschaften, Merkliste sowie angesehene Profile und Kategorien. Dazu kommt zusammengefasst «Wer X folgt, folgt oft auch Y».
    - Nicht genutzt werden Nachrichten und Zahlungsbeträge.
    - Der Fan kann die Empfehlung im Konto ausschalten und den Verlauf löschen.
  - **Sichtung:** Eine Seite erscheint erst im Feed, nachdem die Plattform-Moderation sie gesichtet hat, wie vor der ersten Auszahlung (A-1). Gesperrte Creator und Inhalte erscheinen nie.
  - **Creator unter 18:** Sie erscheinen nicht im Feed.
  - **Leitsatz 5 auf Creator-Seiten:** Creator-Seiten, Beitrags-E-Mails und Checkout zeigen weiterhin keine fremden Creator. Der Feed lebt nur auf der Startseite und auf der Seite «Entdecken».
  - **Merkliste:** Mit Konto liegt sie auf dem Server. Ohne Konto liegt sie auf dem Gerät, wie es die Vorlage sagt («auf diesem Gerät gespeichert»), und wird bei der Anmeldung ins Konto übernommen.
  - **Kategorien:** Die Creator-Typen aus dem Onboarding ersetzen die vier Kategorien der Vorlage. «Etwas anderes» erscheint nur unter «Alle».
  - **Ort auf der Karte:** Er ist ein freiwilliges Feld im Profil. Ohne Angabe fehlt er.
  - **Umfang:** Die Startseite zeigt eine Auswahl. «Alle ansehen» öffnet die Seite «Entdecken» mit Suche, Kategorien und Blättern.
- **Blockiert:** Feed in Abschnitt 13
- **Antwort (12.12.2026):** Ja, alle Punkte wie vorgeschlagen, **aber ohne Sichtung**: Eine Seite erscheint gleich nach dem Veröffentlichen im Feed. Gesperrte Creator und Inhalte erscheinen nie.
- **Hinweis zum Bau:** Seit F-41 (15.12.2026) zählen gefolgte Creator mit: Ein Folgen ist ein Zugriffsrecht auf die kostenlose Stufe und geht wie eine Mitgliedschaft in die Empfehlung ein.

### ~~F-30 Netzwerkfreigabe für die Virenprüfung (ClamAV)~~
- **Frage:** Darf diese Umgebung `database.clamav.net` erreichen?
- **Hintergrund:**
  - Die PRD verlangt eine Virenprüfung der Uploads (Abschnitt 11, «Uploads»). Geplant ist ClamAV im Worker (Abschnitt 4).
  - ClamAV lädt beim Start und danach laufend seine Virendefinitionen von `database.clamav.net`. Diese Umgebung weist die Adresse ab (403); ich habe das in Abschnitt 1 geprüft.
  - Deshalb fehlt ClamAV vorerst in `docker-compose.yml`. Die übrigen Dienste laufen.
  - Nebenbei: MinIO gibt es auf Docker Hub nicht mehr, und `quay.io` ist hier ebenfalls gesperrt. Als S3-Speicher läuft deshalb SeaweedFS. Das ändert nichts am Produkt, weil die API nur die S3-Schnittstelle nutzt. Für die Produktion entscheidet Abschnitt 29, welcher Speicher es wird.
- **Vorschlag:**
  - Du gibst `database.clamav.net` für diese Umgebung frei, bevor Abschnitt 4 beginnt. Das geht in den Einstellungen der Umgebung unter den erlaubten Hosts.
  - Ist das nicht möglich, baue ich die Virenprüfung hinter eine Schnittstelle und teste sie mit der offiziellen EICAR-Testdatei gegen ein ClamAV, das seine Definitionen aus einer Datei lädt, die du einmal bereitstellst.
- **Nachtrag (Abschnitt 4, 11.12.2026):**
  - Das offizielle Abbild `clamav/clamav:stable` bringt seine Definitionen mit (hier ClamAV 1.5.5, Definitionen 28196 vom 29.11.2026). Es startet in Compose ohne `database.clamav.net`, wenn die laufende Aktualisierung abgeschaltet ist (`CLAMAV_NO_FRESHCLAMD`).
  - Damit ist die Virenprüfung in Abschnitt 4 gebaut und mit EICAR getestet, auch in einer ZIP-Datei. Eine Datei musst du nicht bereitstellen.
  - Lokal veralten die Definitionen bis zum nächsten Abbild. Für Tests reicht das, weil EICAR immer erkannt wird.
  - In der Produktion muss ClamAV seine Definitionen laufend aktualisieren. Das wird in Abschnitt 29 eingerichtet; Railway erreicht `database.clamav.net` ohne Freigabe.
  - Die Freigabe für diese Umgebung ist damit nicht mehr nötig. Sie würde nur die lokalen Definitionen aktuell halten.
- **Blockiert:** nichts mehr; die Aktualisierung in der Produktion gehört zu Abschnitt 29
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Die Freigabe ist nicht nötig. Lokal und in den Tests reichen die mitgelieferten Definitionen; in der Produktion aktualisiert ClamAV sie selbst (Abschnitt 29).

### ~~F-31 Sprachwahl: Ort und Adressen~~
- **Frage:** Wo wählt man die Sprache, und bekommen die englischen Seiten eigene Adressen?
- **Hintergrund:**
  - Die Vorlagen sind nur deutsch und zeigen keine Sprachwahl. Die PRD verlangt Deutsch und Englisch, sagt aber nicht, wie umgeschaltet wird.
  - Im Moment gilt: Die Sprache kommt aus dem Browser: Englisch, wenn der Browser Englisch vor Deutsch nennt, sonst Deutsch mit den Schweizer Texten. Wer umschaltet, dessen Wahl merkt sich ein Cookie für ein Jahr. Die Adressen enthalten keine Sprache.
  - Für Suchmaschinen sind eigene Adressen je Sprache besser (zum Beispiel `/en/...`), weil sonst nur eine Sprache gefunden wird.
- **Vorschlag:**
  - **Ort der Sprachwahl:** in der Fusszeile der Startseite und der Creator-Seiten sowie in den Konto-Einstellungen. Dort sitzt sie in vergleichbaren Produkten, und die Kopfzeilen der Vorlagen bleiben unverändert.
  - **Adressen:** Startseite und «Entdecken» bekommen eine englische Fassung unter `/en`. Creator-Seiten bleiben ohne Sprachpräfix, weil der Creator seine Texte in einer Sprache schreibt. Nur die Bedienelemente folgen der Wahl des Fans.
- **Blockiert:** nichts; die Übergangslösung läuft. Gebraucht spätestens in Abschnitt 13.
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt. In den Konto-Einstellungen stand die Sprachwahl schon; neu gilt die Wahl für die ganze Domain, also auch auf den Creator-Seiten. Gebaut am 15.12.2026 (Abschnitt 30, Bericht `docs/berichte/30-entscheide.md`).

### ~~F-32 Texte für Zustände ohne Vorlage~~
- **Frage:** Wie lauten die Texte für drei Zustände, die die Vorlagen nicht kennen?
- **Hintergrund:** Die Vorlagen speichern im Browser, deshalb zeigen sie nur «Gespeichert». Das Produkt speichert auf dem Server, und das kann dauern oder scheitern. Ausserdem braucht das Produkt eine Seite für Adressen, die es nicht gibt. Bis zur Antwort steht für diese Seite der Standardtext von Next.js.
- **Vorschlag:**
  - **Speichern läuft:** «Speichert …»
  - **Speichern fehlgeschlagen:** «Nicht gespeichert. Wir versuchen es erneut.» Das Produkt wiederholt den Versuch von selbst; nach drei Fehlschlägen erscheint «Nicht gespeichert. Prüfe deine Verbindung.» mit der Schaltfläche «Erneut versuchen».
  - **Seite nicht gefunden:** Titel «Diese Seite» / zweite Zeile «gibt es nicht.», Text «Vielleicht hat sich die Adresse geändert.», Schaltfläche «Zur Startseite».
  - Die Bauteil-Übersicht zeigt die ersten beiden Texte bereits, als Vorschlag gekennzeichnet. In die Textkataloge kommen sie erst nach deiner Antwort.
- **Blockiert:** Speicheranzeige in Abschnitt 5 und 6; Fehlerseite
- **Bis zur Antwort (Abschnitt 5):** Die Speicheranzeige im Onboarding zeigt nur «Gespeichert», wie die Vorlage. Scheitert eine Speicherung, steht unter den Feldern des Schritts der allgemeine Fehlertext, den es schon gibt («Keine Verbindung …» und andere aus `auth.errors`). «Speichert …» und die Wiederholung kommen erst mit der Antwort.
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt für «Speichert …» und das Speichern mit Wiederholung. Für «Seite nicht gefunden» gilt F-76. Gebaut am 15.12.2026 (Abschnitt 30, Bericht `docs/berichte/30-entscheide.md`).

### ~~F-33 Anmeldelink in einem anderen Browser geöffnet~~
- **Frage:** Was passiert, wenn jemand den Anmeldelink in einem anderen Browser oder auf einem anderen Gerät öffnet als dort, wo er ihn angefordert hat?
- **Hintergrund:**
  - Der Bauplan sieht vor, dass der Link an das Gerät gebunden ist. Beim Anfordern merkt sich der Browser einen geheimen Wert in einem Cookie. Nur zusammen mit diesem Wert meldet der Link an.
  - Das schützt vor zwei Dingen: Jemand schickt dir einen Link zu *seinem* Konto, und du landest unbemerkt darin. Und Sicherheitsfilter von Mailprogrammen, die Links vorab öffnen, verbrauchen den Link nicht.
  - Häufig fordert man den Link aber am Computer an und öffnet die E-Mail am Handy. Dann fehlt der Cookie.
  - Weder PRD noch Vorlage regeln diesen Fall.
- **Vorschlag:**
  - Im selben Browser meldet der Link sofort an, wie in der Vorlage.
  - In einem anderen Browser zeigt die Seite «Als name@beispiel.ch anmelden?» mit der Schaltfläche «Hier anmelden». Erst der Klick meldet an. So sieht man, in welches Konto man kommt, und Mailfilter klicken nicht.
- **Bis zur Antwort:** Ein Link meldet nur im Browser an, in dem er angefordert wurde. In einem anderen Browser erklärt die Seite das und bietet an, dort einen neuen Link anzufordern.
- **Blockiert:** Anmeldung über zwei Geräte in Abschnitt 3
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt. Gebaut am 15.12.2026 (Abschnitt 30, Bericht `docs/berichte/30-entscheide.md`).

### ~~F-34 Zweiter Faktor verloren: Wiederherstellung~~
- **Frage:** Wie kommt ein Creator wieder in sein Konto, wenn er Passkey und Authenticator-App verloren hat?
- **Hintergrund:**
  - Nach F-07 richtet ein Creator vor dem Veröffentlichen einen Passkey oder eine Authenticator-App ein. Ich lese F-07 und die PRD («Zweiter Faktor ist Pflicht») so: Ist ein zweiter Faktor eingerichtet, verlangt jede Anmeldung per E-Mail-Link, Apple oder Google ihn zusätzlich. Eine Anmeldung mit Passkey reicht allein.
  - Geht das Gerät verloren, kommt der Creator nicht mehr ins Konto und damit nicht an Auszahlungen und Mitglieder. Die PRD sagt nichts zur Wiederherstellung.
- **Vorschlag:**
  - Man kann mehrere Passkeys und zusätzlich eine Authenticator-App hinterlegen.
  - Beim Einrichten des ersten zweiten Faktors bekommt man 10 Wiederherstellungscodes, jeder einmal verwendbar. Sie lassen sich neu erzeugen; die alten gelten dann nicht mehr.
  - Ohne Codes hilft der Support nach einer Identitätsprüfung (Admin, Abschnitt 14). Das wird im Audit-Protokoll festgehalten.
- **Bis zur Antwort:** Mehrere Passkeys und die Authenticator-App sind gebaut, Wiederherstellungscodes nicht.
- **Blockiert:** Wiederherstellung in Abschnitt 3; spätestens vor dem Veröffentlichen in Abschnitt 11
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt. Gebaut am 15.12.2026 (Abschnitt 30, Bericht `docs/berichte/30-entscheide.md`).

### ~~F-35 Wie lange abgelaufene Anmeldelinks und Sitzungen aufbewahrt werden~~
- **Frage:** Nach wie vielen Tagen sollen abgelaufene Anmeldelinks und beendete Sitzungen gelöscht werden?
- **Hintergrund:**
  - Ein Anmeldelink enthält die E-Mail-Adresse. Wer einen Link anfordert und ihn nie öffnet, hat kein Konto, seine Adresse liegt aber in der Datenbank.
  - Beendete Sitzungen (abgelaufen oder abgemeldet) braucht niemand mehr; die Liste «Angemeldete Geräte» zeigt nur laufende.
  - Die Anmeldungen selbst stehen im Audit-Protokoll und bleiben dort.
  - Solange ein abgelaufener Link noch da ist, sagt die Seite «Dieser Link ist abgelaufen». Danach heisst es «Dieser Link passt nicht».
  - PRD und Vorlage nennen keine Frist.
- **Vorschlag:** 7 Tage. Der Cron-Job `sign-in-records` löscht täglich, was länger beendet ist.
- **Bis zur Antwort:** Gebaut mit der Einstellung `SIGN_IN_RECORD_RETENTION_DAYS`, in `.env.example` mit 7 Tagen.
- **Blockiert:** nichts; nur der Wert ändert sich
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt: 7 Tage (`SIGN_IN_RECORD_RETENTION_DAYS`). Gebaut.

### ~~F-36 Erlaubte Dateitypen und Grösse für Dateien zum Herunterladen~~
- **Frage:** Welche Dateitypen dürfen Creator als Datei hochladen (etwa für Produkte), und wie gross darf eine solche Datei sein?
- **Hintergrund:**
  - Die PRD verlangt, dass Typ und Grösse jedes Uploads geprüft werden (Abschnitt 12, «Uploads»). Sie nennt weder eine Liste noch eine Grenze.
  - Für Bilder gibt die Vorlage beides vor: JPG, PNG oder WebP, höchstens 15 MB. Das ist so gebaut.
  - Das Dateifeld für Produkte in «Mein Bereich» schränkt nichts ein (kein `accept`) und nennt keine Grösse.
  - Geprüft wird der Typ an den ersten Bytes der Datei, nicht am Namen. Typen ohne erkennbare Signatur (etwa reiner Text) lassen sich so nicht prüfen.
  - Videos gehören zum Video-Dienst (Abschnitt 16, F-22) und sind hier nicht dabei.
- **Vorschlag:**
  - Erlaubt sind PDF, ZIP, EPUB, MP3, M4A, WAV, FLAC, OGG sowie die Bildformate JPEG, PNG, WebP, GIF und TIFF. Die Liste steht in `FILE_TYPES` (`packages/media/src/rules.ts`).
  - Eine Datei darf höchstens 500 MB gross sein. Die Grenze steht in `MEDIA_FILE_MAX_BYTES` und lässt sich einstellen. ClamAV ist auf 600 MB eingestellt (`docker-compose.yml`). Wird die Grenze darüber gehoben, muss ClamAV mit: Sonst scheitert die Prüfung grosser Dateien, und sie werden abgewiesen, nie ungeprüft angenommen.
- **Bis zur Antwort:** Gebaut mit dieser Liste und 500 MB.
- **Blockiert:** nichts; nur Liste und Wert ändern sich. Gebraucht vor Abschnitt 7, wo Produkte als Datei angelegt werden.
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt: die Liste oben und höchstens 500 MB, beides einstellbar. Gebaut.

### ~~F-37 Onboarding: Rechtstexte, Geburtsdatum, Aufbewahrung der Messung, «Neu beginnen»~~
- **Frage:** Fünf Punkte aus dem Onboarding (Abschnitt 5), die PRD und Vorlage nicht regeln.
  1. Wie lauten die Einwilligung zur Messung und die Erklärung der erziehungsberechtigten Person rechtlich richtig?
  2. Darf das Geburtsdatum nach dem ersten Speichern noch geändert werden?
  3. Wie lange bleiben die Messereignisse gespeichert?
  4. Was soll «Neu beginnen» im Produkt tun?
  5. Passen die neuen Texte?
- **Hintergrund:**
  - **Rechtstexte:** Beide Texte habe ich nach F-08 und F-09 formuliert; die Vorlage hat sie nicht. Gespeichert wird jeweils die Version des Texts (`messung-2026-12`, `zustimmung-2026-12`). Ändert sich ein Text, bekommt er eine neue Version, und wer die Zustimmungsseite mit dem alten Text offen hat, muss neu lesen.
  - **Geburtsdatum:** Heute lässt es sich im Schritt 1 jederzeit ändern. Jede Änderung steht im Audit-Protokoll, mit der Angabe, ob die Person vorher und nachher unter 18 war. Wer sich älter macht, umgeht so die Zustimmung, bis Stripe das Alter bei der Auszahlung prüft (Abschnitt 18). Wer sich vertippt hat, braucht dagegen einen Weg zur Korrektur.
  - **Messung:** Die Ereignisse sind pseudonym und werden gelöscht, wenn die Person ihre Einwilligung zurückzieht. Eine Frist gibt es nicht. Der Bericht `onboarding-report` braucht nur die letzten 30 Tage.
  - **«Neu beginnen»:** In der Vorlage löscht die Schaltfläche alle Antworten im Browser. Im Produkt hiesse das, einen Creator mit reservierter Adresse, Seite, Stufe und Bildern zu löschen.
  - **Neue Texte (F-06):** Die Einwilligung zur Messung; die Zustände der Zustimmung im Schritt und auf «Fertig»; «Wird hochgeladen …» und «Wird geprüft …» beim Aussehen; die ganze Zustimmungsseite; die E-Mail an die erziehungsberechtigte Person; alle englischen Texte (F-27).
- **Vorschlag:**
  1. Die Texte bleiben wie gebaut und gehen mit den Rechtstexten (F-17) in die Prüfung.
  2. Das Geburtsdatum bleibt änderbar, mit Eintrag im Audit-Protokoll, bis die Auszahlung eingerichtet ist. Danach gilt das von Stripe geprüfte Datum, und eine Änderung geht nur über den Support (Abschnitt 14).
  3. Messereignisse werden nach 90 Tagen gelöscht, durch den Cron-Job `onboarding-report`.
  4. «Neu beginnen» entfällt. Alle Antworten lassen sich über «Antworten ändern» korrigieren; die Seite löschen geht mit der Kontolöschung (Abschnitt 15).
  5. Die Texte bleiben, bis du sie änderst.
- **Bis zur Antwort:** Gebaut sind 1, 4 und 5. Zu 2: änderbar, mit Audit-Protokoll, ohne Sperre. Zu 3: keine Frist.
- **Blockiert:** nichts. Punkt 2 und 3 brauche ich vor Abschnitt 11 (Veröffentlichen), Punkt 1 vor dem Livegang.
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Punkte 2 bis 5 gelten wie vorgeschlagen. Punkt 1 (rechtliche Prüfung der beiden Texte) gehört zu F-17. Gebaut am 15.12.2026 (Abschnitt 30, Bericht `docs/berichte/30-entscheide.md`).

### ~~F-68 Favicon und App-Symbol~~
- **Frage:** Welches Symbol zeigt der Browser-Tab, die Lesezeichen und der Startbildschirm des Handys für Aera?
- **Hintergrund:**
  - Keine der drei Vorlagen hat ein Favicon oder ein App-Symbol, und die PRD nennt keins.
  - Lighthouse (Abschnitt 13) meldet deshalb unter «Best Practices» einen Fehler: Der Browser fragt nach `/favicon.ico` und bekommt 404. Die Seite funktioniert trotzdem.
  - Das Zeichen der Marke sind die vier schrägen Balken der Wortmarke aus den Vorlagen.
- **Vorschlag:** Die vier Balken der Wortmarke in Tinte (`--ink`) auf dem hellen Grund der Karten, als SVG für den Tab und als PNG in 180 und 512 px für Handys und das Web-App-Manifest. Ein eigenes Symbol, etwa von einer Gestalterin oder einem Gestalter, ersetzt es später ohne Codeänderung.
- **Bis zur Antwort:** Kein Symbol. Der Tab zeigt das Standardsymbol des Browsers.
- **Blockiert:** nichts. Gebraucht vor dem Livegang.
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt. Gebaut am 15.12.2026 (Abschnitt 30, Bericht `docs/berichte/30-entscheide.md`).

### ~~F-69 Auslaufen einer Seite: pausierte und unbezahlte Mitgliedschaften, Zurücknehmen~~
- **Frage:** Wie gehen Mitgliedschaften aus, die beim Auslaufen der Seite (F-13) nicht einfach weiterlaufen: pausierte, unbezahlte, solche mit geplanter Pause oder geplantem Wechsel? Und was gilt während des Auslaufens und beim Zurücknehmen?
- **Hintergrund:**
  - F-13 legt fest, dass sich keine Mitgliedschaft mehr verlängert und nur Mitglieder die Seite sehen. Wie die Sonderfälle ausgehen, sagt F-13 nicht.
  - Eine pausierte Mitgliedschaft hat keine bezahlte Zeit, die auslaufen könnte. Eine unbezahlte steht in der Zahlungsrettung (Abschnitt 21); gelingt die Zahlung, wäre das eine Verlängerung.
  - Kündigt ein Fan selbst, gilt schon heute: pausiert oder unbezahlt endet sofort, sonst zum Ende der bezahlten Periode (F-62, Punkt 4).
  - Stripe kennt nur ein festes Ende. Eine geplante Pause oder ein geplanter Wechsel liesse sich nicht mit dem Ende verbinden.
- **Vorschlag:**
  1. **Wie beim Kündigen durch den Fan:** Pausierte und unbezahlte Mitgliedschaften enden beim Start des Auslaufens sofort, ohne weitere Belastung. Alle übrigen enden zum Ende der bezahlten Periode. Eine geplante Pause oder ein geplanter Wechsel fällt weg.
  2. **Termin der Nachricht:** spätestens beim frühesten Ende einer bezahlten Periode (so in F-13 ergänzt). Laufen nur pausierte oder unbezahlte Mitgliedschaften, geht die Nachricht sofort hinaus.
  3. **Wer die Nachricht bekommt:** jedes Mitglied, dessen Mitgliedschaft beim Start lief, auch wer schon selbst gekündigt hatte. Wer während des Auslaufens noch hinzukommt (ein Checkout, der vorher begann), bekommt sie ebenfalls.
  4. **Während des Auslaufens** sind Pause, Stufenwechsel und «Mitgliedschaft fortsetzen» für Mitglieder gesperrt; Kündigen bleibt möglich. Wer die Seite und ihre Beiträge sieht: das Team und wer eine bezahlte Stufe mit gültigem Zugang hat (aus Mitgliedschaft, Kauf oder Geschenk), wie bei der Prüfung «hat zahlende Mitglieder». Gekaufte Produkte bleiben bei ihren Käufern. Neue Käufe (Mitgliedschaft, Beitrag, Produkt, Trinkgeld) nimmt die Seite nicht mehr an; sie erscheint nicht mehr im Feed und nicht in Suchmaschinen.
  5. **Zurücknehmen** setzt nur die Mitgliedschaften fort, die das Auslaufen gekündigt hat und die noch laufen. Beendete (pausierte, unbezahlte) bleiben beendet; eine weggefallene Pause oder ein Wechsel kommt nicht zurück. Wer selbst gekündigt hatte, bleibt gekündigt. War die Nachricht schon hinaus, bekommen alle noch laufenden Mitglieder eine kurze Nachricht, dass die Seite online bleibt.
  6. **Absichern:** Starten und Zurücknehmen brauchen den zweiten Faktor, wie das Veröffentlichen.
  7. **Ende:** Geht die Seite von selbst offline, bekommt der Creator keine E-Mail; «Mein Bereich» und das Studio zeigen den Stand. Die Nachricht lässt sich nach dem Start nicht mehr ändern; dafür das Offline-Nehmen zurücknehmen und neu starten.
- **Bis zur Antwort:** wie vorgeschlagen gebaut.
- **Blockiert:** nichts (Vorschlag gebaut). Gebraucht vor Abschnitt 29 (Start).
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt, wie gebaut.

### ~~F-70 Einnahmen und Auswertungen: Währungen, Zeitraum, Saldo, Kennzahlen~~
- **Frage:** Wie werden Zahlungen in mehreren Währungen zusammengezählt, nach welchem Datum zählt eine Buchung, was ist der Saldo, und wie sind Umsatz, Netto, wiederkehrender Monatsumsatz und Kündigungsrate genau gerechnet?
- **Hintergrund:**
  - Fans zahlen in CHF, EUR oder USD (F-10), und das Kontobuch bucht jede Zahlung in ihrer Währung. Die Vorlage zeigt alle Zahlen in CHF, weil der Prototyp nur eine Währung kennt.
  - Eine Zahlung hat zwei Zeitpunkte: wann der Fan zahlte und wann Aera sie buchte (meist Sekunden später, bei einer verspäteten Meldung von Stripe auch Tage). Zählt das Zahlungsdatum, ändern sich abgeschlossene Tage und Monate nachträglich.
  - Der Anteil des Creators liegt an zwei Orten: bei Aera bis zur Überweisung (für neue Creator 7 Tage) und danach auf dem Stripe-Konto, bis Stripe auf die Bank auszahlt. Stripe kann dabei umrechnen (F-52).
  - Die Vorlage rechnet den Saldo als Netto seit der letzten Auszahlung, die Kündigungsrate als Kündigungen der letzten 30 Tage geteilt durch die aktiven Mitglieder vor 30 Tagen und den wiederkehrenden Monatsumsatz aus den Preisen der aktiven Mitglieder. Erstattungen kennt sie nicht.
- **Vorschlag:**
  1. **Währungen:** Kennzahlen, Diagramm, «Umsatz nach Erlösart» und «Umsatz je Beitrag» stehen in der Hauptwährung der Seite. Beträge in anderen Währungen werden zum Referenzkurs der EZB vom Tag der Buchung umgerechnet (an Tagen ohne Kurs gilt der letzte davor) und auf die kleinste Einheit gerundet. Eine Fussnote sagt das. Die Tabelle der Zahlungen, der Export und die Abrechnung zeigen jede Buchung genau und in ihrer Währung.
  2. **Zeitraum:** Eine Buchung zählt an dem Tag, an dem Aera sie gebucht hat, in Zürcher Zeit. Abgeschlossene Tage und Monate ändern sich so nie mehr; eine verspätete Buchung zählt am Tag ihres Eingangs. Die Tabelle zeigt beide Daten.
  3. **Umsatz** (heute, im Monat, nach Erlösart, je Beitrag): was Fans bezahlt haben, brutto mit Steuer. Erstattungen und Rückbuchungen ziehen den Umsatz nicht ab; sie stehen in der Tabelle als eigene Zeilen.
  4. **Netto im Monat:** was dem Creator aus den Buchungen des Monats bleibt, direkt aus dem Kontobuch: die Anteile aus Zahlungen minus die zurückgeholten Anteile aus Erstattungen und Rückbuchungen, samt Gebühr, wenn der Creator sie trägt (F-67).
  5. **Saldo:** was der Creator verdient und noch nicht auf der Bank hat, je Währung. Das ist der Anteil, der noch bei Aera liegt (aus dem Kontobuch), plus der Stand des Stripe-Kontos (verfügbar und ausstehend), den Aera beim Öffnen der Einnahmen bei Stripe abfragt. Ist Stripe nicht erreichbar, steht nur der erste Teil da, mit Hinweis. Ohne Auszahlungskonto gibt es nur den ersten Teil («noch nicht ausgezahlt», wie in der Vorlage). Eine zweite Währung steht klein unter der ersten.
  6. **Nächste Auszahlung:** das Datum aus dem Rhythmus (Abschnitt 18), ohne Betrag, wie in der Vorlage.
  7. **Wiederkehrender Monatsumsatz** an einem Tag: die Summe der bezahlten Mitgliedschaftsperioden, die diesen Tag einschliessen, auf einen Monat gerechnet (ein Jahresabo zählt mit einem Zwölftel), mit Rabatt und ohne voll erstattete Perioden. Pausierte und unbezahlte Mitgliedschaften zählen nicht. «N aktive Mitglieder» darunter sind genau diese Mitgliedschaften. Das Diagramm zeigt den Stand am Ende jedes der letzten sechs Monate, für den laufenden Monat den Stand heute.
     - Je Mitgliedschaft zählt die zuletzt begonnene bezahlte Periode, so wie sie bis zu diesem Zeitpunkt gebucht war.
     - Nach einem Stufenwechsel mitten in der Periode enthält die Rechnung nur den Unterschied. Deshalb zählt der Listenpreis der neuen Stufe, abzüglich des Rabatts bei Kündigung, solange er läuft (Stripe behält ihn beim Wechsel).
     - Perioden mit einer offenen oder verlorenen Rückbuchung zählen nicht.
  8. **Kündigungsrate:** Kündigungen der letzten 30 Tage (durch das Mitglied, nicht zurückgenommen; nicht das Auslaufen der Seite und keine Erstattung) geteilt durch die aktiven Mitglieder vor 30 Tagen, wie in Punkt 7 gezählt. Ohne Mitglieder vor 30 Tagen steht «–».
  9. **Gerettete Zahlungen:** Summe und Zahl der Rechnungen, die in den letzten 90 Tagen nach einem erneuten Versuch bezahlt wurden (Abschnitt 21), umgerechnet wie in Punkt 1.
  10. **Export «Zahlungen» (CSV, für die Buchhaltung):** eine Zeile je Buchung, also Zahlung, Erstattung, Rückbuchung, Rückgabe nach gewonnener Rückbuchung und Storno einer gescheiterten Erstattung. Spalten: gebucht am, bezahlt am, Belegnummer (Beleg oder Gutschrift), Art, Fan (E-Mail; «Gelöschtes Konto», wenn gelöscht), Gegenstand, Währung, Brutto, Steuer, Zahlungsgebühr, Plattformgebühr, Netto, Zahlungsart und Kennung bei Stripe. Wahlweise für einen Monat, ein Jahr oder alles.
  11. **Neue Mitglieder:** Mitgliedschaften, deren erste Zahlung im Zeitraum gebucht wurde. Wer nach dem Ende wieder beitritt, hat eine neue Mitgliedschaft und zählt neu.
- **Bis zur Antwort:** wie vorgeschlagen gebaut.
- **Blockiert:** nichts (Vorschlag gebaut). Gebraucht vor Abschnitt 29.
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt, wie gebaut.

### ~~F-71 Monatliche Abrechnung für Creator~~
- **Frage:** Was steht in der monatlichen Abrechnung, wann kommt sie, und wie erhält sie der Creator?
- **Hintergrund:**
  - PRD Abschnitt 9: «Der Creator erhält monatlich eine Abrechnung über seine Anteile und Gebühren.» Keine Vorlage zeigt sie.
  - Ob die Abrechnung steuerlich eine Gutschrift ist (die Plattform verkauft an den Fan, der Creator liefert an die Plattform), hängt an der Steuerrolle (PRD Abschnitt 2). Das muss eine Treuhandstelle bestätigen.
- **Vorschlag:**
  1. **Inhalt, je Währung:**
     - Zahlungen mit Zahl, Brutto, Steuer, Zahlungsgebühr, Plattformgebühr und Anteil.
     - Erstattungen und Rückbuchungen mit zurückgeholten Anteilen und Gebühren.
     - Netto und die Überweisungen auf das Stripe-Konto im Monat. Die Auszahlungen auf die Bank führt Stripe; sie stehen im Studio, nicht in der Abrechnung.
     - Eine Liste aller Buchungen des Monats mit Datum, Belegnummer, Art und Beträgen, ohne Namen oder Adressen von Fans.
     - Absender wie auf den Belegen (F-57). Ein Satz sagt, dass die Abrechnung keine Rechnung im Sinne der Mehrwertsteuer ist, bis die Treuhandstelle anderes sagt.
  2. **Zeitraum:** die Buchungen, die Aera im Kalendermonat gebucht hat (F-70, Punkt 2). Eine Abrechnung ändert sich deshalb nie mehr. Aera erzeugt sie bei jedem Abruf neu aus dem Kontobuch, statt sie abzulegen.
  3. **Zeitpunkt:** ab dem 1. des Folgemonats, 06:00 Zürcher Zeit, für jeden Creator mit mindestens einer Buchung im Monat.
  4. **Ablage:** Studio › Einnahmen, Karte «Abrechnungen», je Monat als PDF zum Laden. Wie die Exporte braucht das den zweiten Faktor und steht im Audit-Protokoll.
  5. **Nachricht:** am 1. eine E-Mail an die Inhaberin oder den Inhaber der Seite: «Deine Abrechnung für November ist bereit», mit Link ins Studio. Die PDF hängt nicht an, damit keine Geldzahlen per E-Mail gehen. Die E-Mail lässt sich nicht abbestellen, weil sie zum Vertrag gehört.
- **Bis zur Antwort:** wie vorgeschlagen gebaut. Der Satz zur Mehrwertsteuer bleibt, bis die Treuhandstelle antwortet.
- **Blockiert:** nichts (Vorschlag gebaut); die steuerliche Form hängt an der Steuerrolle (PRD Abschnitt 2). Gebraucht vor Abschnitt 29.
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt, wie gebaut. Der Satz zur Mehrwertsteuer bleibt, bis die Treuhandstelle die Steuerrolle bestätigt (PRD Abschnitt 2, F-56).

### ~~F-72 Aufrufe je Beitrag und Kaufquote (V-8)~~
- **Frage:** Darf Aera zählen, wie oft ein Beitrag aufgerufen wird? Und wie wird der Anteil der Vorschau-Besucher berechnet, die kaufen?
- **Hintergrund:**
  - V-8 verlangt je Beitrag Aufrufe, den Anteil der Vorschau-Besucher, die kaufen, Umsatz und Herkunft.
  - PRD Abschnitt 12: «Messung des Nutzerverhaltens nur mit Einwilligung.» Besucher der Seiten sind meist nicht angemeldet. Eine Einwilligung gibt es heute nur im Konto (F-08).
  - Die Vorlage zeigt je Beitrag nur Käufe und Umsatz. Die Herkunft hängt an F-48.
- **Vorschlag:**
  1. Aufrufe werden auf dem Server gezählt, nur als Zähler je Beitrag und Tag, ohne Cookie, ohne IP-Adresse und ohne Kennung der Person. Aufrufe des Teams und erkennbarer Bots zählen nicht. Ein solcher Zähler misst keine Person; ob er trotzdem eine Einwilligung braucht, klärt die Fachperson für die Rechtstexte (F-17).
  2. Vorschau-Aufrufe sind Aufrufe von Personen ohne Zugang, die also die Vorschau sehen. Die Kaufquote ist die Zahl der Käufe des Beitrags geteilt durch seine Vorschau-Aufrufe im selben Zeitraum. Das ist eine Näherung, weil Aera Aufrufe und Käufe nicht derselben Person zuordnet.
  3. Die Tabelle «Umsatz je Beitrag» bekommt die Spalten «Aufrufe» und «Kaufquote».
- **Bis zur Antwort:** Es wird nichts gezählt. «Umsatz je Beitrag» zeigt Käufe und Umsatz wie die Vorlage.
- **Blockiert:** Aufrufe und Kaufquote (V-8) in Abschnitt 23. Gebraucht vor Abschnitt 29.
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt. Ob der Zähler eine Einwilligung braucht, prüft die Fachperson mit F-17. Gebaut am 15.12.2026 (Abschnitt 30, Bericht `docs/berichte/30-entscheide.md`).

### ~~F-73 Postfach: wer schreibt, was eine Antwort ist, bezahlte Anhänge, Vorlagen~~
- **Frage:** Wer darf einem Creator schreiben, und was kostet es? Was gilt als Antwort auf eine bezahlte Nachricht? Wie funktionieren bezahlte Anhänge, Filter, Vorlagen und Schnellantworten?
- **Hintergrund:**
  - D-1: «Der Creator legt fest, wer schreiben darf.» Welche Wahl er hat, sagen weder PRD noch Vorlage.
  - D-2: Der Fan zahlt für eine Nachricht mit Antwortfrist; ohne Antwort wird automatisch erstattet. Kriterium 7: «vollständig erstattet». PRD Abschnitt 9: Der Transfer folgt erst nach der Lieferung.
  - Die Vorlage zeigt im Studio unter «Community» nur bezahlte Nachrichten. Je Nachricht stehen da der Fan, «CHF 5.00 bezahlt», «Noch N Std.» oder «Beantwortet» und der Text, darunter das Antwortfeld (2 bis 1200 Zeichen, «Antwort senden», Toast «Antwort gesendet.»). Unter «Start» steht die Aufgabe «N bezahlte Nachrichten beantworten» mit «Postfach öffnen». Auf der Seite gibt es «Nachricht schreiben», ohne Ablauf dahinter. Für Fans gibt es keine Vorlage (F-06).
  - D-3: Der Creator sendet Bild, Video oder Datei gesperrt, der Fan schaltet gegen Preis frei. D-4: Filter (bezahlt, unbeantwortet, Frist läuft ab), Vorlagen, Schnellantworten. Die Vorlage zeigt beides nicht.
  - Unter 18 ist das Postfach in der Vorlage ganz geschlossen (seit Abschnitt 5 so gebaut). Damit gibt es unter 18 auch keine bezahlten Nachrichten und Anhänge (PRD Abschnitt 2).
- **Vorschlag:**
  1. **Wer schreiben darf** (Studio › Community, Karte «Einstellungen»), eine Wahl aus drei:
     - «Alle Fans, gegen Bezahlung» (Startwert; so zeigt es die Vorlage),
     - «Mitglieder kostenlos, alle anderen gegen Bezahlung»,
     - «Nur Mitglieder, kostenlos».

     Mitglied ist, wer gerade Zugang zu einer Stufe der Seite hat. Schreiben geht nur angemeldet, damit die Antwort den Fan erreicht. Eine Unterhaltung beginnt immer der Fan; Nachrichten an viele Fans sind D-5 (Stufe 2).
  2. **Eine Unterhaltung je Fan und Seite.** Fans schreiben Text, 2 bis 1200 Zeichen, ohne Anhänge. Kostet das Schreiben, kostet jede Nachricht den Preis. Sie erreicht den Creator erst, wenn sie bezahlt ist; bis dahin sieht sie nur der Fan, als «Noch nicht bezahlt». Nachrichten lassen sich weder ändern noch löschen.
  3. **Preis und Frist** (F-11):
     - Startwerte CHF 5 und 72 Stunden.
     - Der Creator stellt den Preis ein wie bei einem Einzelkauf (CHF 1 bis 999, in EUR und USD umgerechnet wie bei Beiträgen) und die Frist von 1 bis 7 Tagen.
     - Änderungen gelten für neue Nachrichten.
     - Die Frist beginnt, wenn die Zahlung gebucht ist.
  4. **Antwort:**
     - Die nächste Nachricht des Creators in der Unterhaltung beantwortet alle bezahlten Nachrichten des Fans, die dann noch offen sind.
     - Erst dann wird der Anteil des Creators zur Überweisung angesetzt, frühestens nach der üblichen Verzögerung für neue Creator (7 Tage ab der Zahlung).
     - Eine Antwort nach Ablauf der Frist zählt nicht; die Nachricht ist dann erstattet.
  5. **Ohne Antwort:**
     - Mit dem Ablauf der Frist erstattet Aera den vollen Betrag, mit Gutschrift und E-Mail wie jede Erstattung (Abschnitt 22). Die Zahlungsgebühr trägt die Plattform (F-67, `REFUND_FEE_BEARER`).
     - Der Creator hat noch nichts bekommen, also wird nichts zurückgeholt.
     - Im Postfach steht die Nachricht weiter, mit «Erstattet, Frist abgelaufen».
  6. **Bezahlte Anhänge:**
     - Der Creator hängt an eine Antwort ein Bild, ein Video, eine Audiodatei oder eine Datei, ohne Preis (frei) oder mit Preis wie bei einem Einzelkauf.
     - Der Fan sieht Art, Grösse und Preis, nicht den Inhalt; der Server liefert ihn vor der Freischaltung nicht aus, auch nicht verschwommen.
     - Der Fan schaltet ihn mit einem Kauf frei wie einen Beitrag. Der Anteil wird wie bei einem Einzelkauf überwiesen, und Erstattungen gelten wie dort.
     - Anhänge gibt es in jeder Unterhaltung, auch in einer kostenlosen.
  7. **Filter:**
     - «Alle»
     - «Bezahlt»
     - «Unbeantwortet»: die letzte Nachricht ist vom Fan.
     - «Frist läuft ab»: eine bezahlte Nachricht ist offen, und die Frist endet in weniger als 24 Stunden.
  8. **Vorlagen und Schnellantworten:**
     - Der Creator speichert bis zu 20 Vorlagen (Name bis 60 Zeichen, Text bis 1200).
     - Im Antwortfeld fügt «Vorlage einfügen» eine davon ein.
     - Bis zu drei, die er als Schnellantwort markiert, stehen als Chips unter dem Feld. Ein Klick fügt den Text ein, sendet ihn aber nicht.
  9. **E-Mails** (unter «Benachrichtigungen» abbestellbar, F-6):
     - Der Creator bekommt eine E-Mail zu jeder neuen bezahlten Nachricht und 12 Stunden vor Ablauf der Frist, wenn sie noch offen ist. Zu kostenlosen Nachrichten kommt höchstens eine E-Mail je Unterhaltung und Stunde.
     - Der Fan bekommt eine E-Mail, wenn der Creator antwortet, höchstens eine je Unterhaltung und Stunde.
  10. **Echtzeit:**
      - Postfach im Studio, Unterhaltung des Fans und die Aufgabe unter «Start» aktualisieren sich über WebSocket.
      - Ohne Verbindung gilt der Stand beim nächsten Laden.
  11. **Sperren und Melden:**
      - Der Creator kann einen Fan sperren; er kann dann nicht mehr schreiben. Offene bezahlte Nachrichten laufen weiter, bis sie beantwortet oder erstattet sind.
      - Creator und Fan können eine Nachricht oder einen Anhang der Moderation melden (Abschnitt 14). Die Moderation sieht nur die gemeldete Nachricht.
  12. **Konto gelöscht:** Die Nachrichten eines gelöschten Kontos verlieren ihren Text («Gelöschtes Konto»). Zahlungen bleiben im Kontobuch. Der Datenexport eines Fans (Abschnitt 15) enthält seine Unterhaltungen.
- **Bis zur Antwort:** wie vorgeschlagen gebaut; Preis, Frist und wer schreiben darf sind je Creator einstellbar.
- **Ergänzt beim Bau (Abschnitt 24 Teil 1, 13.12.2026):**
  - Eine unbeantwortete bezahlte Nachricht bringt dem Creator nie Geld.
  - **Erstattung oder Rückbuchung vor der Antwort** (durch den Support oder beim Zahlungsanbieter):
    - Die Nachricht ist dann «erstattet», und eine spätere Antwort zahlt nichts mehr aus. Beim Creator wird nichts zurückgeholt.
    - Vor der Antwort erstattet der Support nur den ganzen Betrag. Teilweise erstatten geht erst nach der Antwort, und dann wie bei einem Einzelkauf mit anteiliger Rückholung beim Creator.
  - **Fehlgeschlagene Erstattung und gewonnene Rückbuchung:**
    - Schlägt die automatische Erstattung fehl, oder gewinnt Aera die Rückbuchung einer unbeantworteten Nachricht, steht dem Fan das Geld weiter zu. Der Creator bekommt es in keinem Fall.
    - Die Gebühr einer Rückbuchung trägt weiter, wer in `DISPUTE_FEE_BEARER` steht (F-67).
  - **Präzisiert in Teil 2 (13.12.2026):**
    - **Gewonnene Rückbuchung:** In derselben Transaktion, die die Rückbuchung schliesst, setzt Aera die volle Erstattung an (Ursprung «automatisch», einmal je Rückbuchung). Der Worker schickt sie sofort an den Zahlungsanbieter; ginge der Auftrag verloren, schickt sie der Lauf, der alle 10 Minuten liegengebliebene Erstattungen sucht.
      - Ist die Erstattung zum Ablauf der Frist noch unterwegs, deckt sie den Betrag. Dann wird nichts zusätzlich angesetzt.
      - Hält eine zweite, offene Rückbuchung derselben Zahlung Geld zurück, setzt Aera nichts an. Der Worker schreibt einen Fehler ins Protokoll, und der Support erstattet von Hand.
    - **Fehlgeschlagene oder abgelehnte Erstattung:** Sie wird nicht von selbst wiederholt, denn der Zahlungsanbieter würde sie erneut ablehnen. Der Worker schreibt einen Fehler mit Erstattung, Zahlung und Betrag ins Protokoll, und der Support erstattet von Hand.
    - **Frage dazu:** Soll der Support für solche Fälle statt des Protokolls eine eigene Liste im Admin-Bereich bekommen? Vorschlag: ja, mit Abschnitt 27 (Übersicht über Rückbuchungen und Erstattungen).
  - **Jede Datei nur einmal als Anhang:**
    - Jede hochgeladene Datei lässt sich nur an eine Nachricht hängen, wie Dateien von Beiträgen und Produkten.
    - Wer dieselbe Datei nochmals senden will, lädt sie neu hoch. Ein Anhang ändert sich nach dem Senden nicht mehr, auch nicht sein Preis.
    - Nur fertig verarbeitete Bilder, Videos, Audio- und andere Dateien gehen als Anhang. Profilbilder gehen nicht.
    - Bezahlte Anhänge haben einen festen Preis, keinen frei wählbaren.
  - **Abrechnung:** Nachrichten und Anhänge sind eigene Erlösarten in Einnahmen, Auswertungen und Exporten.
  - **Moderation:** Die E-Mail zu einer gesperrten Nachricht geht an die Person, die sie geschrieben hat, Creator oder Fan.
  - **Fans im Postfach:** Bis F-46 beantwortet ist, erscheinen Fans im Postfach mit ihrer E-Mail-Adresse, wie in der Mitgliederliste.
- **Ergänzt beim Bau (Abschnitt 24 Teil 3, 13.12.2026):**
  - **Bibliothek:** Gekaufte Anhänge stehen in der Bibliothek der Seite, kostenlose nur in der Unterhaltung. Sperrt die Moderation die Nachricht, verschwindet ihr Anhang auch aus der Bibliothek.
  - **«Käufe»:** Bezahlte Nachrichten und Anhänge stehen dort mit Beleg und Gutschrift, auch eine abgelaufene, erstattete Nachricht.
  - **Datenexport (Punkt 12):** Der Export enthält die Unterhaltungen des Fans mit allen Nachrichten, auch den Antworten des Teams. Gesperrte Nachrichten stehen ohne Text und Anhang, Anhänge ohne Datei und Dateinamen. Nicht enthalten sind, ob das Team den Fan gesperrt hat und wer im Team geschrieben hat (eigene Aufzeichnung des Teams wie die Notizen, F-50).
  - **Startwerte:** Hat der Creator nichts gespeichert, werden Preis und Frist aus der Konfiguration beim ersten Checkout einer Nachricht gespeichert.
- **Blockiert:** nichts (Vorschlag gebaut). Gebraucht vor Abschnitt 29.
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt mit den Ergänzungen beim Bau. Eine eigene Liste für fehlgeschlagene Erstattungen gibt es nicht: Sie stehen schon in der Zahlungsübersicht (Admin › Zahlungen › Erstattungen) mit dem Stand «Fehlgeschlagen». Der Eintrag im Protokoll bleibt.

### ~~F-74 Stream-Alerts: Browser-Quelle, Name im Alert, eigenes Design und Ton~~
- **Frage:** Wie kommt der Alert in OBS oder Streamlabs, was zeigt er von den Fans, und was heisst «eigenes Design und Ton»?
- **Hintergrund:**
  - SW-1 (Stufe 1): «Stream-Alerts als Browser-Quelle für OBS und Streamlabs: Trinkgeld, neue Mitglieder und Käufe mit eigenem Design und Ton.» Der BAUPLAN verlangt ein geheimes, erneuerbares Token, Mindestbetrag und Anzeigedauer.
  - Die Vorlage zeigt im Studio unter «Live» die Karte «Alerts» mit drei Schaltern («Neues Mitglied», «Trinkgeld», «Einzelkauf»; an, an, aus), «Trinkgeld ab» (CHF 1 bis 500, Startwert 3) und «Anzeigedauer» (4, 6, 8 oder 10 Sekunden, Startwert 6). Daneben die Karte «Vorschau» mit «Alert testen» und die Karte «Kommt später» (verknüpfte Kanäle, eigene Streams).
  - Die Vorlage zeigt keinen Link für die Browser-Quelle, keine Einstellungen für Design und Ton und keine Seite, die OBS lädt.
  - Der Testalert der Vorlage nennt Personen («Lea Brunner ist jetzt Mitglied», «Noah Frei schickt CHF 5»). Ein Konto hat heute keinen Anzeigenamen (F-46); die E-Mail-Adresse darf nie im Stream erscheinen.
  - Unter 18 bleiben Stream-Alerts offen (PRD Abschnitt 2).
- **Vorschlag:**
  1. **Browser-Quelle:**
     - Eine eigene Karte «Browser-Quelle» unter «Live» mit dem Link, verdeckt bis «Link zeigen», dazu «Link kopieren» und «Neuen Link erstellen».
     - Der Link enthält ein zufälliges Token (32 Byte) hinter «#», damit es in keinem Server- oder Proxy-Protokoll landet; gespeichert wird nur sein Hash.
     - «Neuen Link erstellen» macht den alten sofort ungültig; offene Quellen mit dem alten Link verlieren die Verbindung. Der Wechsel steht im Audit-Protokoll.
     - Den Link sehen die Person, der die Seite gehört, und das Team mit Zugang zum Studio.
     - Die Seite hinter dem Link ist durchsichtig, ohne Bedienelemente und ohne Indexierung. Mit einem ungültigen Link zeigt sie nichts und bekommt nichts.
  2. **Was einen Alert auslöst:**
     - Neues Mitglied: die erste bezahlte Zahlung einer Mitgliedschaft, nicht die Verlängerungen.
     - Trinkgeld: ein bezahltes Trinkgeld ab dem Mindestbetrag.
     - Einzelkauf: ein bezahlter Beitrag oder ein bezahltes Produkt.
     - Bezahlte Nachrichten und Anhänge lösen keinen Alert aus; sie sind privat (SW-3 kommt mit Stufe 2).
     - Ausgelöst wird, wenn die Zahlung gebucht ist; Erstattungen nehmen einen gezeigten Alert nicht zurück.
     - Der Mindestbetrag gilt in der Hauptwährung der Seite; Trinkgeld in anderen Währungen wird mit dem EZB-Kurs des Tages umgerechnet.
  3. **Was der Alert zeigt:**
     - Bis F-46 beantwortet ist, keinen Namen: «Neues Mitglied» mit dem Namen der Stufe; «CHF 5 Trinkgeld» mit der Nachricht in «»; «Neuer Kauf» mit «Einzelkauf auf deiner Seite».
     - Mit Anzeigenamen (F-46) steht der Name vorne, wie in der Vorlage.
     - Die Nachricht zum Trinkgeld (F-58, höchstens 200 Zeichen) erscheint als Text, nie als Link oder HTML. Ein Schalter «Nachricht zeigen» (Startwert an) blendet sie aus.
  4. **Reihenfolge:** Alerts erscheinen nacheinander, jeder so lange wie eingestellt. Eine Quelle, die sich neu verbindet, holt Alerts der letzten 2 Minuten nach (`STREAM_ALERT_REPLAY_SECONDS`); ältere nicht.
  5. **Eigenes Design** (Karte «Design und Ton»):
     - Farben für Fläche, Schrift und Akzent (Startwerte wie in der Vorlage: Papier, Tinte, Akzent), mit Prüfung des Kontrasts zwischen Schrift und Fläche.
     - Position: oben, Mitte (Startwert) oder unten.
     - Ein eigenes Bild statt der vier Balken (JPG, PNG oder WebP wie alle Bilder, bis 2 MB), hochgeladen und geprüft wie andere Bilder.
  6. **Eigener Ton:**
     - Eine eigene Tondatei für alle Alerts (die Tonformate der Beiträge: MP3, M4A, WAV, FLAC oder OGG; bis 1 MB und 10 Sekunden), hochgeladen und geprüft wie andere Dateien, mit Lautstärke von 0 bis 100 %.
     - Ohne eigene Datei gibt es keinen Ton; Aera liefert keinen eigenen Ton mit.
  7. **«Alert testen»:** zeigt einen Testalert in der Vorschau und in jeder offenen Browser-Quelle, damit sich Bild und Ton in OBS prüfen lassen. Er nennt keine Person und reihum die eingeschalteten Auslöser: «Neues Mitglied» mit der ersten Stufe, «CHF 5 Trinkgeld» mit «Danke für den Stream!» (wie die Vorlage), «Neuer Kauf». Ohne eingeschalteten Auslöser der Hinweis der Vorlage.
  8. **Gesperrte Seite** (Moderation, A-4): keine Alerts, auch keine Testalerts.
- **Bis zur Antwort:** wie vorgeschlagen gebaut; Nachholzeit, Grenzen für Bild und Ton sind einstellbar.
- **Blockiert:** nichts (Vorschlag wird gebaut). Namen im Alert hängen an F-46. Gebraucht vor Abschnitt 29.
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt, wie gebaut. Namen im Alert kommen mit F-46.

### ~~F-75 Admin: Sichtung vor der ersten Auszahlung, Auszahlung anhalten, Zahlungsübersicht, Kennzahlen~~
- **Frage:** Wann und wie wird eine Seite vor der ersten Auszahlung gesichtet, was hält eine Auszahlung an, was zählt als Betrugsverdacht, und wie sind die Plattform-Kennzahlen gerechnet?
- **Hintergrund:**
  - Die PRD verlangt in Stufe 1:
    - A-1: «Sichtung der Seite vor der ersten Auszahlung».
    - A-4: «Auszahlung anhalten, mit Begründung an den Betroffenen».
    - A-6: «Zahlungsübersicht: Rückbuchungen, Erstattungen, Betrugsverdacht».
    - A-8: «Plattform-Kennzahlen: Zahlungsvolumen, Plattformerlös, aktive Creator».

    Weiter sagt sie nichts dazu, und eine Vorlage für den Admin-Bereich gibt es nicht (F-06).
  - F-29 hat die Sichtung nur für den Entdeckungs-Feed gestrichen («ohne Sichtung»). Die Sichtung vor der ersten Auszahlung (A-1) bleibt.
  - So läuft das Geld heute:
    - Aera überweist den Anteil des Creators auf sein Stripe-Konto. Für neue Creator geschieht das 7 Tage nach der Zahlung, sonst sofort (F-51).
    - Danach zahlt Stripe nach dem Rhythmus des Creators auf die Bank aus.
    - Was schon überwiesen ist, liegt beim Creator; Aera holt es nur bei Erstattungen und Rückbuchungen zurück.
  - Heute hält nichts eine Überweisung an. Auch eine gesperrte Seite oder ein gesperrtes Konto (A-4, Abschnitt 14) bekommt weiter Überweisungen.
  - Stripe Radar prüft jede Kartenzahlung ohne eigene Einrichtung. Meldet eine Kartenfirma Betrug, bevor der Fan die Zahlung zurückbucht, schickt Stripe eine Frühwarnung (`radar.early_fraud_warning.created`). Aera verarbeitet diese Meldung heute nicht. Rückbuchungen speichert Aera mit dem Grund von Stripe, etwa «fraudulent».
  - Nach F-49 gibt es zwei Rollen: Die Moderation sieht nur die Warteschlange, Admins sehen alles.
- **Vorschlag:**
  1. **Sichtung vor der ersten Auszahlung (A-1):**
     - Sobald die erste Zahlung einer Seite gebucht ist, steht die Seite in der Warteschlange unter «Vor der ersten Auszahlung».
     - Die Frist ist der Tag, an dem die erste Überweisung fällig wird; bei neuen Creatorn sind das 7 Tage. Wer innert der Frist sichtet, verzögert also nichts.
     - Bis zur Freigabe bleibt jede Überweisung der Seite bei Aera, auch nach der Frist. Erstattungen und Rückbuchungen laufen normal.
     - Die Moderation und Admins sehen die Seite, ihre Beiträge und Produkte, den Stand des Auszahlungskontos und die bisherigen Zahlungen.
     - Sie entscheiden «Freigeben» oder «Auszahlung anhalten» (nur Admins, mit Begründung, wie in Punkt 2). Auch das Anhalten schliesst die Sichtung ab: Nach dem Freigeben der Auszahlung gehen die Überweisungen hinaus. Sperren geht wie bisher.
     - Eine Seite wird einmal gesichtet. Seiten, die vor diesem Abschnitt schon eine Überweisung bekommen haben, gelten als gesichtet.
     - Das Studio sagt bei den Einnahmen: «Vor der ersten Auszahlung schauen wir uns deine Seite kurz an.» Eine E-Mail gibt es dafür nicht.
  2. **Auszahlung anhalten (A-4):**
     - Nur Admins halten an und geben frei, immer mit Begründung (1 bis 2000 Zeichen, wie beim Sperren).
     - Die Begründung geht per E-Mail an die Person, der die Seite gehört. Lautet das Auszahlungskonto auf die erziehungsberechtigte Person (unter 18), geht die E-Mail auch an sie.
     - Solange angehalten ist, geht keine Überweisung hinaus. Fällige Überweisungen warten; Erstattungen und Rückbuchungen ziehen den Anteil weiter vom zurückgehaltenen Geld ab.
     - «Auszahlung freigeben» braucht ebenfalls eine Begründung und schickt eine E-Mail. Die wartenden Überweisungen gehen danach beim nächsten Lauf hinaus.
     - Was schon auf dem Stripe-Konto des Creators liegt, zahlt Stripe weiter nach Rhythmus aus. Anhalten wirkt auf die Überweisungen von Aera, nicht auf Stripe.
     - Das Studio zeigt bei den Einnahmen «Deine Auszahlungen sind angehalten» mit der Begründung und der Adresse des Supports.
  3. **Sperren hält Überweisungen an:**
     - Ist die Seite oder das Konto der Person, der sie gehört, gesperrt, gehen keine Überweisungen hinaus.
     - Nach dem Entsperren laufen sie weiter, ausser eine Auszahlung ist nach Punkt 2 angehalten.
     - Eine eigene E-Mail gibt es dafür nicht; die E-Mail zur Sperre gibt es schon.
  4. **Zahlungsübersicht (A-6), nur für Admins**, unter «Zahlungen» neben «Zahlung finden». Jede Liste führt zur bestehenden Ansicht der Zahlung, wo auch erstattet wird.
     - **Rückbuchungen:** alle, offene zuerst und nach Frist für Nachweise sortiert. Je Zeile: Seite, Betrag, Grund, Stand und Frist.
     - **Erstattungen:** die letzten zuerst. Je Zeile: Seite, Betrag, wie erstattet wurde (von einem Admin in Aera, von Aera automatisch oder im Dashboard von Stripe) und Stand.
     - **Betrugsverdacht:**
       - Frühwarnungen von Stripe Radar, mit dem Hinweis, ob eine Erstattung die Rückbuchung noch abwenden kann. Aera erstattet nicht von selbst.
       - Rückbuchungen mit dem Grund «fraudulent».
     - **Angehalten:** Seiten mit angehaltener Auszahlung oder offener Sichtung, mit dem zurückgehaltenen Betrag je Währung.
  5. **Plattform-Kennzahlen (A-8), nur für Admins:**
     - **Zeitraum:** letzte 7 Tage, 30 Tage (Startwert) oder 12 Monate, je mit dem Zeitraum davor zum Vergleich. Eine Buchung zählt am Tag, an dem Aera sie gebucht hat, in Zürcher Zeit (wie F-70).
     - **Zahlungsvolumen:** was Fans bezahlt haben, brutto mit Steuer. Erstattet und zurückgebucht stehen als eigene Zahlen daneben.
     - **Plattformerlös:** die Plattformgebühren der Buchungen im Zeitraum, abzüglich der Gebühren, die bei Erstattungen und Rückbuchungen zurückgingen, und der Gebühren von Stripe, die die Plattform dabei trägt (F-67). Das ist genau, was das Konto der Plattformgebühren im Kontobuch im Zeitraum netto einnimmt.
     - **Aktive Creator:** Seiten mit mindestens einer gebuchten Zahlung im Zeitraum. Daneben die Zahl der veröffentlichten, nicht gesperrten Seiten.
     - **Währungen:** jede Währung genau und für sich. Darunter steht eine Summe in CHF, umgerechnet zum EZB-Kurs vom Tag der Buchung, mit Fussnote (wie F-70).
     - **Quelle:** Alle Beträge kommen direkt aus dem Kontobuch, nicht aus den Tageswerten der Creator.
  6. **Protokoll:** Jede Freigabe, jedes Anhalten und Freigeben mit Begründung, und jeder Blick auf die Übersicht und die Kennzahlen.
  7. **Adresse des Supports** (nachgetragen am 13.12.2026): Punkt 2 nennt sie im Studio, aber es gibt sie noch nicht; weder PRD noch Vorlagen nennen eine. Sie ist Konfiguration wie die Domain: `SUPPORT_EMAIL`. Frage: Welche Adresse soll das sein? Sie liesse sich auch für F-53 Punkt 4 nutzen.
- **Bis zur Antwort:** wie vorgeschlagen gebaut. Zu 7: Ist `SUPPORT_EMAIL` leer, zeigt das Studio die Begründung ohne Adresse. Lokal steht in `.env.example` der Platzhalter `support@aera.localhost` (wie bei `MAIL_FROM`); auf Railway ist nichts gesetzt.
- **Blockiert:** nichts (Vorschlag wird gebaut). F-53 Punkt 3 (Überweisungen anhalten, wenn die Zustimmung von einer anderen Person kommt) bleibt offen; das Anhalten aus Punkt 2 liesse sich dafür nutzen. Gebraucht vor Abschnitt 29.
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Punkte 1 bis 6 gelten wie gebaut. Punkt 7, die Adresse des Supports, kann nur Alexander festlegen; sie steht jetzt als F-85.

### ~~F-76 Wortlaut der Seiten «Seite nicht gefunden» und «Fehler»~~
- **Frage:** Was sagen die Seite für Adressen, die ins Leere führen, und die Seite für einen Fehler beim Laden?
- **Hintergrund:**
  - Bisher zeigte Next für beides seine eigene englische Standardseite. Die Fehlerseite hat dort keine Sprachangabe, das ist ein Befund der Barrierefreiheit (Kriterium 16).
  - Weder die PRD noch die Vorlagen haben einen Wortlaut für diese Seiten.
  - Die 404-Seite gilt auch für Seiten, die nicht online sind, für Entwürfe, die jemand nicht sehen darf, und für den Admin-Bereich ohne Rolle. Sie darf deshalb nichts über das Gesuchte verraten.
- **Vorschlag** (im Rahmen der Anmeldeseiten, mit Wortmarke, in de-CH und en):
  1. **Seite nicht gefunden:** «Diese Seite / gibt es nicht.» und «Vielleicht ist der Link veraltet oder die Seite gerade nicht online. Prüfe die Adresse oder fang auf der Startseite an.», Schaltfläche «Startseite öffnen». Titel im Browser «Seite nicht gefunden – Aera». Suchmaschinen nehmen sie nicht auf.
  2. **Fehler:** «Das hat / nicht geklappt.» (wie bei einem fehlgeschlagenen Anmeldelink) und «Diese Seite liess sich gerade nicht laden. Versuch es noch einmal oder fang auf der Startseite an.», Schaltflächen «Noch einmal versuchen» und «Startseite öffnen». Titel «Fehler – Aera». Die Ursache nennt sie nicht; der Server schreibt sie ins Log.
- **Bis zur Antwort:** wie vorgeschlagen gebaut (Abschnitt 28 Teil 2).
- **Blockiert:** nichts (Vorschlag wird gebaut). Gebraucht vor Abschnitt 29.
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt, wie gebaut.

### ~~F-77 Weg zurück zu «Mein Bereich» nach dem zweiten Faktor~~
- **Frage:** Wie kommt der Creator nach dem Einrichten des zweiten Faktors zurück zu dem, was er gerade tun wollte?
- **Hintergrund:**
  - Auszahlung und Veröffentlichen verlangen einen zweiten Faktor (F-07). Fehlt er, führt der Dialog mit «Zweiten Faktor einrichten» auf `/konto/sicherheit`.
  - Dort steht nach «App bestätigen» die Bestätigung «Authenticator-App eingerichtet.», aber kein Weg zurück. Die Navigation des Kontos führt zu Bibliothek, Mitgliedschaften, Postfach, Benachrichtigungen, Sicherheit und Daten, nicht zu «Mein Bereich» oder zum Studio. Es bleibt der Zurück-Knopf des Browsers oder die Adresse.
  - Gefunden beim Lauf für Kriterium 1 (Abschnitt 28 Teil 3). Der Test öffnet «Mein Bereich» an dieser Stelle über die Adresse und zählt das als einen Klick.
  - Weder die PRD noch die Vorlagen haben dafür einen Wortlaut. Die Kontoseite hat keine Vorlage (F-06).
- **Vorschlag:**
  1. Der Link «Zweiten Faktor einrichten» nimmt mit, woher er kommt: «Mein Bereich» oder Studio › Einnahmen. Erlaubt sind nur diese eigenen Pfade, damit der Parameter nicht auf fremde Seiten führen kann.
  2. Nach «App bestätigen» oder einem neuen Passkey steht unter der Bestätigung eine Schaltfläche «Zurück zu Mein Bereich» bzw. «Zurück zum Studio». Ohne Herkunft bleibt die Seite wie heute.
- **Bis zur Antwort:** nicht gebaut. Der Weg geht über den Browser.
- **Blockiert:** nichts. Gebraucht vor Abschnitt 29.
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt. Gebaut am 15.12.2026 (Abschnitt 30, Bericht `docs/berichte/30-entscheide.md`).

### F-78 Sicherung der Datenbank ausserhalb von Railway
- **Frage:** Wohin geht die Sicherung der Datenbank ausserhalb von Railway, und wer hält den Schlüssel dazu?
- **Hintergrund:**
  - PRD Abschnitt 12 verlangt eine tägliche Sicherung mit Wiederherstellung auf einen Zeitpunkt und eine Probe-Wiederherstellung pro Quartal. Das bietet Railway selbst; die Sicherungen liegen dann aber bei Railway.
  - Die Risikotabelle (PRD Abschnitt 14) nennt gegen einen Ausfall von Railway «Sicherungen ausserhalb von Railway». Dafür braucht es einen Speicher bei einem anderen Anbieter und Zugangsdaten, die nur du anlegen kannst.
  - Die Datenbank enthält persönliche Daten und das Kontobuch. Die Sicherung muss deshalb verschlüsselt sein und in der Schweiz oder der EU liegen (PRD Abschnitt 12, Datenschutz).
  - Die Dateien im Bucket nennt die PRD an dieser Stelle nicht. Sie bleiben dank der S3-Schnittstelle umziehbar, sind aber ohne eigene Sicherung bei einem Ausfall des Buckets verloren.
- **Vorschlag:**
  1. **Ablauf:** Ein Cron-Job sichert die Datenbank einmal täglich mit `pg_dump`, verschlüsselt die Datei mit einem öffentlichen Schlüssel und lädt sie in einen S3-Speicher ausserhalb von Railway. Den privaten Schlüssel hast nur du, offline. Wer an den Speicher kommt, kann die Sicherung ohne diesen Schlüssel nicht lesen.
  2. **Aufbewahrung:** 30 Tagesstände und 12 Monatsstände. Der Speicher löscht ältere Stände selbst. Ein gelöschtes Konto steht damit noch bis zu einem Jahr in den Monatsständen. Das gehört in die Datenschutzerklärung (F-17).
  3. **Anbieter:** einer mit S3-Schnittstelle und Rechenzentrum in der Schweiz (zum Beispiel Infomaniak oder Exoscale) oder Cloudflare R2 mit EU-Speicherort, sobald Cloudflare da ist (F-23). Du legst den Speicher und einen Zugang an, der nur hochladen darf, und trägst ihn in Railway ein.
  4. **Probe:** Die Probe-Wiederherstellung pro Quartal (PRD Abschnitt 12) nimmt abwechselnd eine Sicherung von Railway und eine von ausserhalb.
  5. **Bucket:** Die Dateien werden vorerst nicht ausserhalb gesichert. Willst du das, kommt eine nächtliche Kopie in denselben Speicher dazu.
- **Bis zur Antwort:** Der Job wird gebaut und lokal gegen den S3-Speicher getestet. Ausgeliefert wird er erst, wenn Speicher und Schlüssel feststehen. Bis dahin gelten die Sicherungen von Railway.
- **Stand 14.12.2026:**
  - **Gebaut und geprüft:** `tools/backup/offsite-backup.sh` mit Image `tools/backup/Dockerfile`, dazu `tools/backup/offsite-restore-check.sh`. Bericht zu Abschnitt 29, Teil 5.
    - Der Job verschlüsselt mit age und lädt mit s3cmd hoch. rclone ging nicht, weil es nach dem Hochladen das Objekt abfragt; ein Schlüssel, der nur hochladen darf, kann das nicht.
    - Ablage: `daily/aera-<Datenbank>-<Zeit>.dump.age`, am Ersten des Monats unter `monthly/`. Daneben liegt eine Datei `.sha256`, die zuletzt geschrieben wird. Erst mit ihr zählt eine Sicherung.
    - Der Job löscht nichts. Das Löschen alter Stände übernimmt der Speicher.
  - **Was du anlegst, wenn du dem Vorschlag folgst:**
    1. **Schlüsselpaar** auf deinem eigenen Rechner: `age-keygen -o aera-sicherung.key`. Die Zeile «Public key: age1…» ist der öffentliche Schlüssel; den kannst du mir im Chat geben oder selbst in Railway eintragen (`BACKUP_AGE_RECIPIENT`). Die Datei `aera-sicherung.key` ist der private Schlüssel. Er gehört nicht auf Railway und nicht ins Repository. Bewahre ihn offline an zwei Orten auf, etwa im Passwort-Manager und auf einem USB-Stick. Ohne ihn ist keine Sicherung von ausserhalb lesbar.
    2. **Bucket** bei einem Anbieter mit S3-Schnittstelle und Speicherort in der Schweiz oder der EU. Am besten mit eingeschalteter Versionierung oder mit Object Lock, damit ein gestohlener Zugang einen Stand nicht überschreiben kann.
    3. **Regeln für den Lebenszyklus** im Bucket:
       - `daily/` nach 30 Tagen löschen, `monthly/` nach 365 Tagen;
       - abgebrochene Uploads in Teilen nach 1 Tag aufräumen;
       - bei Versionierung alte Versionen nach 30 Tagen löschen.
    4. **Zugang**, der nur hochladen darf (S3-Recht `s3:PutObject` auf diesen Bucket, nicht lesen, nicht auflisten, nicht löschen). Schlüssel-ID und Geheimnis trägst du selbst in Railway ein (`BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY`).
    5. **Angaben ohne Geheimnis** für mich: Adresse des Speichers (https), Region und Name des Buckets.
  - **Danach:**
    - Ich lege auf Railway einen Cron-Dienst an, der einmal täglich in der Nacht läuft, mit der Rolle `aera_owner` als Verweis.
    - Ich prüfe den ersten Lauf in den Logs und im Bucket.
    - Dann machst du die erste Probe-Wiederherstellung auf deinem Rechner, mit dem privaten Schlüssel und dem lokalen Postgres aus Docker Compose. Die Anleitung steht im Kopf von `offsite-restore-check.sh`. Der private Schlüssel verlässt deinen Rechner dabei nicht.
- **Blockiert:** die Sicherung ausserhalb von Railway in Abschnitt 29. Gebraucht vor dem Start.
- **Antwort:** offen

### F-79 Produktion vor Domain, Rechtstexten und Stripe-Freigabe
- **Frage:** Soll die Produktion auf Railway schon jetzt entstehen, oder erst, wenn Domain, Rechtstexte und Stripe-Freigabe da sind?
- **Hintergrund:**
  - Abschnitt 29 nennt Produktion, Staging und Umgebungen je Pull Request. Deine Freigabe vom 13.12.2026 deckt das Anlegen.
  - Öffentlich laufen darf die Produktion noch nicht: Es fehlen die Domain (F-23), die Rechtstexte (F-17) und die Freigabe durch Stripe (PRD Abschnitt 2). Ohne diese bliebe sie ohne öffentliche Adresse und ohne echte Zahlungen, also leer.
  - Railway rechnet nach Verbrauch ab, auch ohne Besucher. Die Produktion hätte dieselben Dienste wie die Vorschau, mit ClamAV als grösstem Posten beim Arbeitsspeicher (in der Vorschau rund 1 GB, das Web rund 0,14 GB, Mittel über 24 Stunden). Für deinen ganzen Arbeitsbereich (alle 8 Projekte) stehen in dieser Abrechnungsperiode (30.11. bis 30.12.2026) bisher 33 USD an, hochgerechnet 60 USD. Das liegt schon über deiner Warnschwelle von 50 USD. Wie viel davon auf Aera fällt, kann ich mit meinen Werkzeugen nicht auslesen.
- **Vorschlag:**
  1. Jetzt entstehen Staging (die heutige Vorschau, ausgebaut) und die Umgebungen je Pull Request. Staging belegt den ganzen Aufbau: getrennte Datenbank-Benutzer, Migrationen vor dem Start, Sicherung mit Wiederherstellung auf einen Zeitpunkt, Probe-Wiederherstellung, Cron-Zeitpläne, ClamAV.
  2. Die Produktion entsteht als Kopie von Staging, sobald Domain und Stripe-Freigabe da sind. Sie läuft dann auf einem geprüften Stand, nicht auf dem Arbeitszweig. Der Bericht zu Abschnitt 29 beschreibt dafür jeden Schritt.
- **Bis zur Antwort:** keine Produktion angelegt.
- **Blockiert:** Teil 6 von Abschnitt 29 (Produktion). Gebraucht vor dem Start.
- **Antwort:** offen

### ~~F-80 Row Level Security in Postgres als zweite Sperre für Regel 4~~
- **Frage:** Soll die Datenbank selbst durchsetzen, dass jede Abfrage nur die Zeilen einer Creator-Seite sieht (Row Level Security), zusätzlich zum Schutz im Code?
- **Hintergrund:**
  - Regel 4 (jede Abfrage auf Creator-Daten filtert nach `creator_id`) wird heute im Code durchgesetzt, und zwar an vier Stellen:
    1. Die Dienste kommen an Creator-Tabellen nur über einen Datenbank-Zugang, der an eine Creator-Seite gebunden ist. Er setzt den Filter selbst ein und verweigert Abfragen und Schreibvorgänge für eine andere Seite.
    2. Verweise zwischen Creator-Tabellen enthalten `creator_id`. Verbundene Zeilen gehören deshalb immer derselben Seite.
    3. Ein Architekturtest prüft bei jedem Push, dass kein Bereich diesen Weg umgeht.
    4. Die Mandanten-Testmatrix (Kriterium 15) ruft jede Route als fremde Person auf.
  - Seit Teil 1 von Abschnitt 29 laufen die Dienste ausserdem mit einem eigenen Datenbank-Benutzer, dem keine Tabelle gehört. Er kann die Schutzregeln der Datenbank nicht abschalten, zum Beispiel die Sperre gegen das Ändern des Kontobuchs.
  - Row Level Security wäre eine fünfte Sperre, direkt in Postgres: Ohne passende Creator-Seite in der Verbindung lieferte die Datenbank keine Zeilen.
  - Der Preis dafür:
    - Jede Abfrage müsste in einer Transaktion laufen, die zuerst die Creator-Seite setzt. Das kostet bei jeder Anfrage einen zusätzlichen Weg zur Datenbank. Die gemessene Antwortzeit (PRD Abschnitt 12, im Bericht zu Abschnitt 28) würde neu gemessen.
    - Einige Abläufe gehen bewusst über alle Seiten: der Entdecken-Feed, der Admin-Bereich, das Auszahlen, der Abgleich mit Stripe und die nächtlichen Aufräumjobs. Sie bräuchten einen Benutzer mit Ausnahme. Damit gäbe es wieder einen Zugang, der alles sieht.
    - Das Schema hat 70 Tabellen mit einer `creator_id`. Jede bräuchte eine eigene Regel und Tests dazu.
- **Vorschlag:**
  1. In Stufe 1 keine Row Level Security. Der Schutz bleibt bei den vier Sperren im Code und beim eingeschränkten Datenbank-Benutzer.
  2. Vor Stufe 2 wird das neu bewertet. Dann kommen Team-Mitglieder mit eigenen Rechten und mehr Abläufe über mehrere Seiten dazu.
  3. Wenn du die zusätzliche Sperre schon früher willst, beginnt sie mit den heikelsten Tabellen: Kontobuch, Freischaltungen und Postfach. Die Abläufe über alle Seiten bekommen dann einen eigenen Benutzer, der nur lesen darf.
- **Bis zur Antwort:** keine Row Level Security. Nichts ist blockiert.
- **Blockiert:** nichts. Gebraucht vor Stufe 2.
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt: keine Row Level Security in Stufe 1. Neu bewertet wird sie bei der Planung von Stufe 2.

### ~~F-81 Umgebungen je Pull Request~~
- **Frage:** Sollen die Umgebungen je Pull Request auf Railway jetzt eingeschaltet werden, obwohl wir heute ohne Pull Requests arbeiten?
- **Hintergrund:**
  - Abschnitt 29 nennt Umgebungen je Pull Request (Teil 4). Railway legt dann für jeden offenen Pull Request eine Kopie einer gewählten Umgebung an und entfernt sie wieder, wenn der Pull Request geschlossen wird. «Focused PR Environments» liefern in einem Monorepo nur die Dienste aus, die der Pull Request berührt.
  - Eingeschaltet wird das in den Projekteinstellungen von Railway unter «Environments». Keines meiner Werkzeuge kann diese Einstellung setzen. Der andere Weg über GitHub Actions bräuchte ein Railway-Token als Geheimnis im Repository; das kannst nur du anlegen.
  - Heute entsteht alles auf einem Arbeitszweig, und ich lege Pull Requests nur auf deinen Auftrag an. Ohne Pull Request entsteht auch keine solche Umgebung. Eingeschaltet bliebe die Funktion also ungenutzt.
  - Jede dieser Umgebungen läuft mit echten Diensten und kostet wie die Vorschau, solange der Pull Request offen ist. ClamAV braucht dort rund 1 GB Arbeitsspeicher (F-79).
  - Ob Railway beim Kopieren die Daten der Datenbank mitnimmt oder mit einer leeren Datenbank beginnt, ist nicht geprüft; die Doku war mit meinen Werkzeugen nicht vollständig lesbar. Für Aera muss es eine leere Datenbank sein, denn die Vorschau enthält echte Konten. Die Shared Variables (Datenbank-Passwörter, später die Stripe-Testschlüssel) würden mitkopiert.
- **Vorschlag:**
  1. Jetzt nicht einschalten. Solange wir ohne Pull Requests arbeiten, prüft die CI jeden Push, und die Vorschau zeigt den Stand des Arbeitszweigs.
  2. Einschalten, sobald mit Pull Requests gearbeitet wird, spätestens wenn eine zweite Person am Code mitarbeitet. Dann mit der Vorschau als Vorlage und mit «Focused PR Environments». Mit dem ersten Pull Request prüfe ich, dass die Datenbank leer beginnt, die Rollen und Migrationen vor dem Start durchlaufen und keine Daten der Vorschau sichtbar sind.
- **Bis zur Antwort:** keine Umgebungen je Pull Request.
- **Blockiert:** Teil 4 von Abschnitt 29. Nicht nötig für den Start.
- **Entscheid (15.12.2026, Alexander hat die Entscheidung Claude überlassen):** Der Vorschlag gilt: jetzt nicht einschalten. Einschalten, sobald mit Pull Requests gearbeitet wird; dann mit der Prüfung aus Punkt 2.

### ~~F-82 Ende-zu-Ende-Tests im Stripe-Testmodus: wo sie laufen~~
- **Frage:** Wo sollen die automatischen Ende-zu-Ende-Tests gegen Stripes Testmodus laufen?
- **Hintergrund:**
  - PRD Abschnitt 12 verlangt Checkout, Kündigung und Zahlungsrettung als Ende-zu-Ende-Tests im Stripe-Testmodus. Heute laufen sie gegen einen Ersatz für Stripe. Am 14.12.2026 zeigten sich auf der Vorschau Fehler, die der Ersatz nicht kannte (Bericht 29, Teil 3).
  - Diese Umgebung erreicht `api.stripe.com` nicht. Die CI auf GitHub und die Vorschau auf Railway erreichen Stripe.
  - Zahlungsrettung und Pause (Kriterien 5 und 6) brauchen Zeit, die nur Test Clocks von Stripe raffen. Dafür muss jeder Stripe-Kunde im Test an einer Testuhr hängen. Die API braucht dazu eine Einstellung, die nur mit einem Testschlüssel wirkt; mit einem Live-Schlüssel startet die API damit nicht.
  - Stripe empfiehlt getrennte Sandboxen für Entwicklung und CI.
- **Möglichkeiten:**
  - **A. In der CI auf GitHub, mit einer eigenen Sandbox «Aera CI».** Der Test startet den ganzen Stapel wie heute, nur mit Stripe statt dem Ersatz. Die Ereignisse holt die Stripe-CLI ab (`stripe listen`) und reicht sie an die lokale API weiter. Du legst die Sandbox an und trägst ihren geheimen Schlüssel als Secret im GitHub-Repository ein. Der Lauf ist langsamer und hängt an Stripe; darum läuft er nachts und von Hand, nicht bei jedem Push.
  - **B. Gegen die Vorschau auf Railway.** Näher am Betrieb, mit den echten Ereigniszielen. Aber die Tests legen Konten, Seiten und Zahlungen in deiner Vorschau an, und der Test braucht das Passwort von Mailpit und einen Stripe-Schlüssel als Secret auf GitHub.
- **Vorschlag:** A. Dazu weiterhin die Prüfung von Hand auf der Vorschau (Bericht 29, Teil 3, «Prüfung im Testmodus auf der Vorschau: Ablauf»), einmal vor dem Start.
- **Bis zur Antwort:** die Prüfung von Hand auf der Vorschau; die automatischen Tests im Testmodus fehlen.
- **Blockiert:** die Ende-zu-Ende-Tests im Testmodus aus PRD Abschnitt 12; Kriterien 5 und 6 im Testmodus.
- **Antwort (14.12.2026):** «Ja, bau die Tests in der CI mit eigener Sandbox» – Weg A.
- **Umsetzung:** BAUPLAN Abschnitt 29, Teil 7. Der Workflow `.github/workflows/stripe-testmodus.yml` läuft nachts und von Hand. Damit er laufen kann, legt Alexander die Sandbox «Aera CI» an und trägt in GitHub zwei Repository-Secrets ein: `STRIPE_CI_SECRET_KEY` und `STRIPE_CI_PUBLISHABLE_KEY`. Ohne sie bricht der Lauf mit einer klaren Meldung ab. Die Prüfung von Hand auf der Vorschau bleibt, einmal vor dem Start.

### ~~F-83 Neue Startseite: Abweichung von der Vorlage, KI-Bilder und -Filme~~
- **Auftrag (Alexander, 14.12.2026, im Chat):** «Erstelle für Aera eine neue Startseite! Verwende Higgsfield Konnektor mit HappyWan und Nano Banana 3, für die verwendung der Credits hast du von mir die freigabe! Die Seite soll eine Moderne Scroll Seite sein und angelehnt an die Patreon Seite sein, dazu sehr Professionell aussehen aber keine 1 zu 1 Kopie! Logo soll beibehalten werden! Da du die Seite kennst von den Funktionen und den Plänen, mach einfach was perfektes, wie du sie dir vorstellst!»
- **Entschieden damit:** Die Startseite `/` folgt nicht mehr der Vorlage «Aera Startseite». Gebaut in Abschnitt 13a, Bericht `docs/berichte/13a-startseite.md`.
- **Was ich dabei selbst festgelegt habe** (du hast es mir überlassen; sag, was du anders willst):
  - Aufbau und Wortlaut der Seite (Bericht 13a, «Aufbau der Seite»). Sie nennt nur, was es in Stufe 1 gibt: fünf Wege statt sechs, keine Kurse, kein eigenes Live, keine Zahlen und keine Stimmen.
  - Die vier Beispielprofile aus F-01 bleiben und tragen «Beispiel». Hero-Film, Laufband, Porträtband, Hörclub, Mitgliedschafts-Pass und Schlussabschnitt der Vorlage sind entfallen.
  - Die fünf Fotos und die Audiodatei der Vorlage zeigt die Seite nicht mehr. Die vier Fotos der Profile sind durch KI-Bilder gleichen Namens ersetzt, `zimmerlautstaerke-studio.jpg` und `nachtschicht.m4a` gelöscht. In `vorlagen/` und im Git-Verlauf sind sie noch da.
- **Offen sind drei Punkte:**
  1. **Nutzungsrechte an den KI-Bildern und -Filmen.** F-01 sagt: Bilder nur mit nachgewiesener Lizenz. Für KI-Bilder gibt es keinen Lizenzgeber; es gelten die Nutzungsbedingungen von Higgsfield für deinen Tarif. Ich habe sie nicht geprüft und kann das nicht für dich bestätigen. Die erzeugten Menschen sind keine echten Personen.
     - **Vorschlag:** Du prüfst, dass dein Tarif die kommerzielle Nutzung deckt, und schreibst es hier als Antwort hin. Bis dahin bleiben die Bilder auf dem Arbeitszweig und gehen nicht in den Livegang.
  2. **KI-Hinweis.** Im Fuss steht neu: «Mit «Beispiel» markierte Profile sind erfunden. Sie zeigen, was auf Aera möglich ist. Ihre Bilder und Filme sind mit KI erzeugt.»
     - **Vorschlag:** so lassen. Eine Plattform für Kreative sollte nicht verschweigen, wenn ihre eigenen Bilder aus einer Maschine kommen.
  3. **Abnahme von Stufe 1.** `CLAUDE.md` verlangt, dass die Startseite aussieht und sich bedient wie die Vorlage. Für `/` stimmt das nicht mehr.
     - **Vorschlag:** Für die Startseite gelten Bericht 13a und seine Fotos; für Kopfleiste, Menü, Profil-Dialog, Merkliste, Feed und Gebührenrechner gilt weiter die Vorlage. Auf dein Ja trage ich das in `CLAUDE.md` nach; bis dahin habe ich die Datei nicht geändert.
- **Blockiert:** nichts mehr.
- **Antwort (14.12.2026, im Chat):** «1. Ja ist freigegeben!, 2.nein soll nicht angezeigt werden, nur in AGBs oder so... 3. passe es so an das die gerade von dir erstellte seite als neue vorgabe gilt!!! Deploaye es, ich will die seite Live sehen!»
  1. **Nutzungsrechte:** Alexander gibt die KI-Bilder und -Filme frei. Für diese Bilder gilt damit seine Freigabe statt des Lizenznachweises aus F-01.
  2. **KI-Hinweis:** Die Startseite zeigt ihn nicht. Er gehört in die Nutzungsbedingungen oder einen anderen Rechtstext.
  3. **Vorgabe:** Für die Startseite gilt die gebaute Seite, nicht mehr die Vorlage «Aera Startseite».
  4. **Ausliefern:** Die Seite geht auf die Vorschau bei Railway.
- **Umsetzung:**
  - Der Satz «Ihre Bilder und Filme sind mit KI erzeugt.» ist aus dem Fuss entfernt (de-CH und en). «Mit «Beispiel» markierte Profile sind erfunden. Sie zeigen, was auf Aera möglich ist.» bleibt (F-01).
  - Rechtstexte gibt es noch nicht (F-17). Der Hinweis ist dort vorgemerkt; ich schreibe keinen Rechtstext selbst. Ob ein Hinweis nur in den Nutzungsbedingungen genügt, soll die Fachperson dabei prüfen.
  - `CLAUDE.md` nennt die gebaute Startseite als Vorgabe (Abschnitt «Startseite: die gebaute Seite ist die Vorgabe» und das Abnahmekriterium am Schluss).
  - Ausgeliefert auf die Vorschau am 14.12.2026: Bericht `docs/berichte/13a-startseite.md`, «Nachtrag: Vorschau auf Railway». Daraus folgt F-84.

### ~~F-84 Zweige: Standardzweig auf den Stand der neuen Startseite bringen~~
- **Frage:** Soll `claude/busy-bell-d98a0o` auf den Stand von `claude/stoic-curie-ln9z4h` gebracht werden, und auf welchem Weg?
- **Hintergrund:**
  - `claude/busy-bell-d98a0o` ist der Standardzweig des Repositories, und alle Dienste der Vorschau folgten ihm. Die neue Startseite (13a) ist auf `claude/stoic-curie-ln9z4h` entstanden; auf einen anderen Zweig darf eine Sitzung ohne deine Erlaubnis nicht schreiben.
  - Damit du die Seite sehen kannst, folgt der Dienst **web** der Vorschau seit dem 14.12.2026 `claude/stoic-curie-ln9z4h`. api, worker und die Cron-Dienste folgen weiter dem Standardzweig.
  - `claude/stoic-curie-ln9z4h` setzt den Standardzweig nur fort. Er lässt sich ohne Konflikt vorziehen.
  - Solange es zwei Zweige sind, baut ein Push auf den Standardzweig web nicht mehr. Wer dort weiterarbeitet, hat die neue Startseite nicht.
- **Vorschlag:**
  1. Ich ziehe den Standardzweig auf den Stand von `claude/stoic-curie-ln9z4h` vor, sobald dessen CI grün ist. Wenn du es lieber über einen Pull Request willst, lege ich ihn an.
  2. Danach stelle ich web wieder auf den Standardzweig, so dass alle Dienste demselben Zweig folgen.
- **Blockiert:** nichts mehr.
- **Antwort (14.12.2026, im Chat):** «Standardzweig vorziehen»
- **Umsetzung:**
  - Die CI zum Stand `76bf9e7` auf `claude/stoic-curie-ln9z4h` war in allen vier Jobs grün (Lauf 49411779468). Danach ist `claude/busy-bell-d98a0o` am 14.12.2026 um 23:10 UTC auf `76bf9e7` vorgezogen worden: ein gewöhnlicher Push ohne Force, kein Pull Request.
  - Die CI auf dem Standardzweig zum selben Stand ist ebenfalls in allen vier Jobs grün (Lauf 49416636931).
  - Der Dienst **web** der Vorschau folgt seit dem 15.12.2026, 06:17 UTC, wieder `claude/busy-bell-d98a0o`. Alle Dienste folgen damit demselben Zweig.
  - Einzelheiten und die Prüfung der Vorschau: `docs/berichte/vorschau-railway.md`, «Nachtrag 15.12.2026».
  - Der Commit mit diesem Nachtrag (nur Berichte) liegt ebenfalls auf beiden Zweigen, damit sie gleich bleiben. Danach schreibe ich auf den Standardzweig nur wieder auf dein Wort.

### F-85 Adresse des Supports
- **Frage:** Unter welcher E-Mail-Adresse erreichen Creator und Fans den Support?
- **Hintergrund:** Aus F-75, Punkt 7. Das Studio nennt sie bei angehaltenen Auszahlungen (F-75) und nach einer Ablehnung durch Stripe (F-53, Punkt 4). Weder PRD noch Vorlagen nennen eine Adresse. Sie hängt an der Domain (F-23).
- **Vorschlag:** `support@<Domain>`, eingetragen als `SUPPORT_EMAIL`.
- **Bis zur Antwort:** Ist `SUPPORT_EMAIL` leer, steht die Begründung ohne Adresse da. Lokal gilt der Platzhalter `support@aera.localhost`.
- **Blockiert:** nichts. Gebraucht vor Abschnitt 29 (Start).
- **Antwort (16.12.2026, im Chat):** «Später, nach Domain». Die Adresse wird festgelegt, wenn die Domain feststeht (F-23). Bis dahin bleibt `SUPPORT_EMAIL` leer, und die Hinweise stehen ohne Adresse da, wie gebaut.

### F-86 Namensvergleich beim Auszahlungskonto unter 18
- **Frage:** Soll Aera den Namen, den Stripe geprüft hat, mit dem Namen der Zustimmung vergleichen, wenn Stripe ihn nicht herausgibt?
- **Hintergrund:**
  - F-53 Punkt 2 sieht vor: Aera vergleicht den von Stripe geprüften Namen der erziehungsberechtigten Person mit dem Namen auf der Zustimmungsseite. Passt er nicht, sieht es die Moderation.
  - Aera eröffnet Konten mit Express-Dashboard; Stripe erhebt und prüft die Angaben selbst. Stripe schreibt dazu: «After you create an account link for an Express connected account, you can't read or update its KYC information.» Nach dem ersten Link zu Stripe kann Aera den Namen also nicht mehr lesen.
  - Lesen liesse sich der Name nur, wenn Aera die Angaben selbst erhebt und an Stripe gibt (Konten ohne Stripe-Dashboard, eigene Formulare) oder Stripe den Vergleich freigibt. Beides ändert, wer Ausweis- und Personendaten verarbeitet, und berührt die Rechtstexte (F-17).
- **Vorschlag:** Der Namensvergleich entfällt. Stripe prüft die Identität der Person, die das Konto eröffnet; Aera prüft, dass das Konto zur Zustimmung gehört (F-53 Punkt 3) und dass der Link nur an die Adresse der Zustimmung geht (Punkt 1).
- **Bis zur Antwort:** Kein Vergleich. Die Support-Ansicht zeigt Stand, Land und Inhaber des Kontos, aber nicht den Namen.
- **Blockiert:** nichts. Gebraucht vor Abschnitt 29 (Start).
- **Antwort:** offen

### ~~F-87 Studio nach den Bildern vom 16.12.2026, Funktionen aus Stufe 2 und 3~~
- **Auftrag (Alexander, 16.12.2026, im Chat, mit elf Bildern des Studios):** «Passe Mein Bereich usw. so an wie es auf den Bildern zusehen ist und erstelle auch die Funktionen die auf den Bildern zusehen sind!!!!!»
- **Die Bilder** liegen in `vorlagen/studio-2026-12-16/`: Start, Inhalte, Beitrag bearbeiten, Angebote, Community (Forum und Postfach), Live, Mitglieder, Einnahmen, Auswertungen, Einstellungen. Sie zeigen die Beispielseite «Mira Vale» mit erfundenen Zahlen und Namen. Übernommen werden Aussehen, Aufbau, Wortlaut und Funktionen, nicht die Zahlen und Namen; das Produkt zeigt echte Daten und sonst Leerzustände.
- **Was das ändert:**
  - Für das Studio gelten diese Bilder statt der Vorlage «Aera Mein Bereich» (Studio-Teil). Seite und Fan-Ansicht folgen weiter der Vorlage.
  - Die Bilder zeigen Funktionen, die die PRD erst später vorsieht: Forum (FO, Stufe 2), Kanäle (C-1 bis C-3, Stufe 2), Team mit Rollen (ST-9, Stufe 2), Aktionen mit Codes und Probezeit (E-10, Stufe 2), früher Zugang (V-10, Stufe 2), Rundnachricht (D-5, Stufe 2), Anbindung von Twitch, YouTube und Kick (SW-4, SA-1 bis SA-4, Stufe 2; Abos abgleichen SA-6, Stufe 3), Stream-Ziel (E-11, Stufe 3) und Kurse (K-1 ff., Stufe 3). Sie werden jetzt gebaut, vor der Abnahme von Stufe 1. F-03 («Kurse kommen später») gilt damit nicht mehr.
- **Rückfragen und Antworten (16.12.2026, im Chat):**
  1. **Reihenfolge:** «Erst Aussehen». Zuerst das ganze Studio im neuen Aussehen mit allem, was es schon gibt. Danach die neuen Funktionen einzeln, je mit Tests, Fotos, Bericht und Commit (BAUPLAN Abschnitt 31).
  2. **Twitch, YouTube und Kick:** «Bauen, später freischalten». Die Anbindung wird gegen einen Nachbau der Schnittstellen gebaut und geprüft, wie bei Stripe. «Verbinden» geht erst, wenn Alexander die Entwickler-Apps angelegt und die Schlüssel eingetragen hat (PRD Abschnitt 2).
  3. **Kurse:** «Ohne Video starten». Module und Lektionen aus Text, Bild, Audio und Datei; Video-Lektionen kommen mit F-22.
- **Was weiter offen bleibt:** eigene Domain (F-23), «Jetzt auszahlen» (F-88), die Adresse des Supports (F-85).
- **Umsetzung:** BAUPLAN Abschnitt 31.

### F-88 «Jetzt auszahlen»: Sofortauszahlung und ihre Gebühr
- **Frage:** Soll es «Jetzt auszahlen» geben, und wer trägt die Gebühr dafür?
- **Hintergrund:**
  - Das Bild «Einnahmen» vom 16.12.2026 zeigt beim verfügbaren Saldo «Jetzt auszahlen». Heute zahlt Aera nach dem Rhythmus aus (täglich, wöchentlich, monatlich; Abschnitt 18).
  - Eine Auszahlung ausser der Reihe ist bei Stripe eine eigene Auszahlung des verbundenen Kontos. Ob sie sofort ankommt (Instant Payouts), hängt von Land, Bank und Währung ab, und Stripe verlangt dafür eine Gebühr. Für die Schweiz und CHF habe ich das nicht geprüft.
  - Wer eine solche Gebühr trägt, gehört zum Gebührenmodell (PRD Abschnitt 2). Das entscheide ich nicht selbst.
- **Vorschlag:** «Jetzt auszahlen» als gewöhnliche Auszahlung ausser der Reihe, ohne Sofortauszahlung, mit Stripes üblicher Laufzeit und ohne Zusatzgebühr; vorher klären, ob Stripe dafür etwas verlangt. Sofortauszahlungen erst, wenn das Gebührenmodell steht.
- **Bis zur Antwort:** Kein «Jetzt auszahlen». Die Karte zeigt den Saldo und die nächste Auszahlung.
- **Blockiert:** Teil 10 von Abschnitt 31, nur dieser Knopf.
- **Antwort:** offen

### F-89 Mitglieder: «Top-Unterstützer» und «Segment anlegen»
- **Frage:** Wer gehört zu «Top-Unterstützer», und was soll «Segment anlegen» können?
- **Hintergrund:**
  - Das Bild «Mitglieder» vom 16.12.2026 zeigt neben «Alle», «Neu diese Woche», «Zahlung fehlgeschlagen» und «Kündigung vorgemerkt» ein Segment «Top-Unterstützer 25» und einen Knopf «+ Segment anlegen».
  - Weder PRD noch Bild sagen, ab wann jemand Top-Unterstützer ist (die meisten Franken insgesamt, die obersten zehn Prozent, ein fester Betrag, in welchem Zeitraum) und welche Bedingungen ein eigenes Segment haben darf. Das erfinde ich nicht.
  - Die übrigen Segmente sind gebaut, dazu «Gekündigt» und je Stufe ein Segment, die es vorher schon gab. Der Gesamtumsatz je Mitglied steht in der Tabelle; daraus liesse sich jede der Regeln oben ableiten.
- **Vorschlag:**
  - «Top-Unterstützer»: die zehn Prozent der Mitglieder mit dem höchsten Gesamtumsatz, mindestens eines, umgerechnet in die Hauptwährung der Seite, über die ganze Zeit.
  - «Segment anlegen»: ein Name und eine Auswahl aus festen Bedingungen (Stufe, Status, Mitglied seit, Gesamtumsatz ab, Herkunft), mit «und» verknüpft. Gespeicherte Segmente erscheinen als weitere Knöpfe und lassen sich als CSV exportieren.
- **Bis zur Antwort:** Beide Knöpfe fehlen. Alles andere auf dem Bild ist gebaut.
- **Blockiert:** nur diese beiden Knöpfe in Teil 2c von Abschnitt 31.
- **Antwort:** offen

### F-90 Stärke des Milchglases: drei Stufen oder Prozent
- **Frage:** Bleibt die Stärke des Milchglases bei drei Stufen («Leicht», «Mittel», «Stark»), oder soll sie in Prozent einstellbar sein, wie auf dem Bild «Beitrag bearbeiten» (Regler mit «60 %»)?
- **Hintergrund:**
  - PRD M-7 nennt drei Stärken. Der Medien-Dienst rechnet für jedes gesperrte Bild genau drei verschwommene Fassungen (`blur-1` bis `blur-3`); der Server liefert nur diese aus, nie das Original (Regel 4).
  - Eine Stärke in Prozent hiesse: entweder für jeden Wert eine eigene Fassung rechnen und speichern, oder den Prozentwert auf eine der drei Fassungen runden. Das Zweite sähe genau gleich aus wie heute, würde aber eine Genauigkeit vortäuschen, die es nicht gibt.
- **Vorschlag:** Bei drei Stufen bleiben. Im Editor ist die Stärke ein Regler wie auf dem Bild, mit drei Rasten; neben dem Regler steht der Name der Stufe statt einer Prozentzahl.
- **Bis zur Antwort:** So gebaut (Teil 3a von Abschnitt 31).
- **Blockiert:** nichts.
- **Antwort:** offen

### ~~F-91 Seite und Fan-Ansicht nach den Bildern vom 17.12.2026~~
- **Auftrag (Alexander, 17.12.2026, im Chat, mit drei Bildern):** «Wenn du fertig bist, dann Passe noch die Ansichten von "Seite" und "Als Fan Ansehen" an! Erstelle alles wie auf den Bildern zusehen ist Bild 1, Bild 2 und Bild 3 zeigt die Beiden ansichten! Wenn Funktionen von den Bildern fehlen, erstelle sie!»
- **Die Bilder** liegen in `vorlagen/seite-2026-12-17/`: Bild 1 die Seite im Bearbeitungsmodus (Abschnitte links, Seite in der Mitte, rechts «Deine Seite ist live.» mit Kennzahlen und «Als Nächstes»), Bild 2 «Als Fan ansehen» mit «Ansehen als» und Spalte rechts, Bild 3 die öffentliche Seite mit Kopfleiste für Besucher. Übernommen werden Aussehen, Aufbau, Wortlaut und Funktionen, nicht die Zahlen und Namen.
- **Was das ändert:** Für Seite und Fan-Ansicht gelten diese Bilder statt der Vorlage «Aera Mein Bereich». Das Onboarding folgt weiter seiner Vorlage, das Studio den Bildern vom 16.12.2026 (F-87).
- **Rückfragen und Antworten (17.12.2026, im Chat):**
  1. **Zahl der Mitglieder auf der Seite:** «Creator kann ausblenden». Sie steht wie auf dem Bild da; in den Einstellungen gibt es einen Schalter, um sie auszublenden.
  2. **«Beliebt»:** «Das soll vom System bestimmt werden. Wer in Zeitraum x viele follower usw. Bekommt wird mit Beliebt gekennzeichnet». Umgesetzt (Entscheid Claude zu den Einzelheiten): Die Stufe mit den meisten neuen Mitgliedschaften in den letzten 30 Tagen trägt das Schild, sofern es mindestens eine gibt und die Seite mindestens zwei Stufen zeigt. Bei Gleichstand gilt die Stufe, die auf der Seite weiter vorne steht. Der Zeitraum ist Konfiguration (`POPULAR_TIER_DAYS`).
  3. **Reiter:** «Eigene Ansicht je Reiter». «Start» zeigt die Übersicht; Mitgliedschaft, Beiträge, Shop und Forum haben je eine eigene Ansicht mit eigener Adresse.
  4. **Ausblenden:** «Auge blendet aus, Entfernen bleibt». Ein ausgeblendeter Abschnitt behält seinen Inhalt und ist für Fans unsichtbar; Entfernen gibt es weiter unter «Bearbeiten» des Abschnitts.
- **Umsetzung:** BAUPLAN Abschnitt 32. Teile, die Daten aus Abschnitt 31 brauchen (Forum, nächster Stream, verknüpfte Kanäle), erscheinen mit dem jeweiligen Teil von Abschnitt 31.

### ~~F-92 Aktionen: Rabattcodes, Probezeit, Gratis-Monat~~
- **Frage:** Was können Aktionscodes, wie lange gilt ihr Rabatt, wie läuft die Probezeit, und was tut «Gratis-Monat schenken»?
- **Hintergrund:**
  - Das Bild «Angebote» vom 16.12.2026 zeigt die Karte «Aktionen» mit Codes («20 % auf Atelier, bis 31.12.», «7 Tage gratis testen, laufend») und der Zahl der Einlösungen.
  - Das Bild «Mitglieder» zeigt «Gratis-Monat schenken».
  - PRD E-10 nennt Probezeit, Rabattcodes, befristete Aktionen und Geschenk-Mitgliedschaften (Stufe 2), ohne Einzelheiten. Die alte Vorlage kannte Codes mit 3 bis 20 Zeichen (Buchstaben und Ziffern), Prozent und «Gültig bis».
- **Antworten (Alexander, 17.12.2026, im Chat):**
  1. **Art:** «Prozent oder Probezeit». Ein Code gibt entweder 5 bis 100 % Rabatt oder 1 bis 30 Tage gratis. Er gilt für eine Stufe oder alle Stufen, mit «Gültig bis» und auf Wunsch mit einer Höchstzahl an Einlösungen. Er ist nur für neue Mitglieder und nur einmal je Fan einlösbar.
  2. **Dauer des Rabatts:** «Creator wählt». Je Code 1 bis 12 Monate oder «solange die Mitgliedschaft läuft». Startwert: 3 Monate.
  3. **Probezeit:** «Mit Zahlungsart». Der Fan gibt beim Beitreten eine Zahlungsart an und bezahlt nichts. Er hat sofort vollen Zugang. 3 Tage vor dem Ende kommt eine E-Mail, danach wird abgebucht, ausser er hat gekündigt. Eine Probezeit je Fan und Seite.
  4. **Gratis-Monat schenken:** «Zahlung verschieben». Die nächste Zahlung verschiebt sich um einen Monat, und der Zugang läuft weiter. Bei Jahresabos kommt ein Monat dazu. Das geht nur bei Mitgliedern, die gerade bezahlen: nicht pausiert und nicht in der Zahlungsrettung. Das Mitglied bekommt eine E-Mail. Es fliesst kein Geld, und es fällt keine Gebühr an.
- **Umsetzung:** BAUPLAN Abschnitt 31, Teil 4.

### ~~F-93 Rundnachricht: Weg, Empfänger, Schalter im Editor~~
- **Frage:** Wie kommt eine Rundnachricht bei den Fans an, an wen kann der Creator sie schicken, und was tut der Schalter «Rundnachricht an Mitglieder» in «Beitrag bearbeiten»?
- **Hintergrund:**
  - Das Bild «Community» vom 16.12.2026 zeigt oben rechts «Rundnachricht schreiben», das Bild «Beitrag bearbeiten» unten in «Verkauf und Zugang» einen Schalter «Rundnachricht an Mitglieder». PRD D-5 (Stufe 2): «Rundnachricht an Segmente nach Stufe, Dauer und Kaufverhalten». Mehr sagen PRD und Bilder nicht.
  - Das Postfach kennt heute eine Unterhaltung je Fan und Seite, die der Fan beginnt. Die nächste Nachricht der Seite beantwortet eine offene bezahlte Nachricht. Eine Rundnachricht in diesen Unterhaltungen würde bezahlte Nachrichten ohne echte Antwort als beantwortet zählen und jede Antwort der Fans ins Postfach des Creators bringen.
  - Beiträge kann der Creator heute schon «Als E-Mail senden» (I-8): an alle, die den Beitrag lesen dürfen, mit Abmeldelink.
- **Vorschlag:**
  1. **Weg:** Eine Rundnachricht ist eine eigene Nachricht der Seite, ohne Antwort. Sie steht beim Fan im Postfach unter «Von {Seite}» und kommt als E-Mail, ausser der Fan hat diese E-Mails abbestellt. Sie zählt nie als Antwort auf eine bezahlte Nachricht. Text bis 2000 Zeichen, ein Bild oder eine Datei als Anhang.
  2. **Empfänger:** alle Mitglieder; eine oder mehrere Stufen; Follower; die Segmente aus «Mitglieder» (Neu diese Woche, Zahlung fehlgeschlagen, Kündigung vorgemerkt); «Mitglied seit mindestens» 1, 3, 6 oder 12 Monaten; «hat schon etwas gekauft». Mehrere Bedingungen gelten zusammen. Vor dem Senden steht die Zahl der Empfänger da.
  3. **Schalter im Editor:** Beim Veröffentlichen geht eine Rundnachricht mit Titel, Anfang und Link des Beitrags an alle, die ihn lesen dürfen. Mit frühem Zugang geht sie zuerst an die frühen Stufen, die übrigen bekommen sie, wenn der Beitrag für sie frei wird. Sie ersetzt im Studio «Als E-Mail senden», damit niemand dieselbe Nachricht zweimal bekommt.
  4. **Grenzen:** höchstens 3 Rundnachrichten am Tag je Seite, einstellbar (`BROADCASTS_PER_DAY`). Gesendete Rundnachrichten stehen mit Datum, Empfängern und Zahl in «Community».
- **Antworten (Alexander, 18.12.2026, im Chat):** alle vier Punkte wie vorgeschlagen.
  1. **Weg:** «Postfach und E-Mail». Eine eigene Nachricht der Seite ohne Antwort, beim Fan im Postfach unter «Von {Seite}» und als E-Mail, ausser abbestellt. Sie zählt nie als Antwort auf eine bezahlte Nachricht.
  2. **Empfänger:** «Alle Filter». Alle Mitglieder, Stufen, Follower, die Segmente aus «Mitglieder», «Mitglied seit mindestens» 1, 3, 6 oder 12 Monaten, «hat schon etwas gekauft»; zusammen kombinierbar, mit der Zahl der Empfänger vor dem Senden.
  3. **Schalter im Editor:** «Ersetzt E-Mail-Versand». Beim Veröffentlichen geht eine Rundnachricht an alle, die den Beitrag lesen dürfen, mit frühem Zugang gestaffelt. Sie ersetzt «Als E-Mail senden» im Studio.
  4. **Grenzen:** «Höchstens 3, einstellbar» (`BROADCASTS_PER_DAY`), mit dem Verlauf in «Community».
- **Umsetzung:** BAUPLAN Abschnitt 31, Teil 5b.

### ~~F-94 Forum: Umfang, Sortierung, Kennzeichen, Moderatoren~~
- **Frage:** Was vom Forum (PRD FO-1 bis FO-17, M-13) wird in Teil 6 von Abschnitt 31 gebaut, welche Filter hat die Themenliste, was sind die Schilder an den Themen, und wer moderiert?
- **Hintergrund:**
  - Das Bild «Community, Forum» vom 16.12.2026 zeigt Bereiche mit Zahl der Themen und Schloss, die Filter «Beliebt, Neu, Unbeantwortet», Themen mit Wertung, Schildern («Ankündigung», «Frage», «Zeig deine Arbeit», «Feedback», «Gemeldet»), Autor, Stufe und Zahl der Kommentare, dazu die Karten «Moderation» (Meldungen, automatischer Filter, Prüfung des ersten Beitrags neuer Mitglieder, Moderatoren) und «Regeln».
  - Die PRD sortiert nach «Angesagt, Neu, Beste (Tag, Woche, Monat, gesamt), Umstritten» (FO-6). Nur eines der Schilder ist zugleich ein Bereich. Moderatoren ernennen (FO-14) und das Team mit Rollen (ST-9) kommen laut Plan erst mit Teil 8.
  - Videos hängen am Video-Dienst (F-22).
- **Antworten (Alexander, 18.12.2026, im Chat):** alle vier wie vorgeschlagen.
  1. **Umfang:** «In drei Stücken». 6a: Bereiche mit Zugriff je Stufe für Lesen, Themen erstellen und Antworten; Themen als Text, Bild, Link und Umfrage (Video erst mit F-22); verschachtelte Antworten; Wertungen; Milchglas für gesperrte Bereiche (M-13); Fan-Ansicht. 6b: Moderation, Regeln, Kennzeichen, Anpinnen, Ankündigung, Thema sperren, als beantwortet markieren. 6c: Folgen, Mitteilungen, Suche, Erwähnungen. Später: Verkauf einzelner Themen (FO-16) und Ansehen mit Rangliste (FO-10).
  2. **Sortierung:** «Bild plus PRD». Chips wie auf dem Bild (Beliebt, Neu, Unbeantwortet), daneben eine Auswahl für «Beste» (Tag, Woche, Monat, gesamt) und «Umstritten».
  3. **Kennzeichen:** «Eigene Kennzeichen». Der Creator legt Kennzeichen an, wer ein Thema erstellt, wählt eines; «Ankündigung» setzt nur das Team; Filter nach Kennzeichen (FO-7).
  4. **Moderatoren:** «Team, mit Teil 8». Moderieren kann, wer zum Team der Seite gehört; die Rolle «Moderation» kommt mit Teil 8, bis dahin moderieren der Creator und das bestehende Team.
- **Umsetzung:** BAUPLAN Abschnitt 31, Teil 6 (6a, 6b, 6c).

### ~~F-95 Forum-Moderation: Meldungen, automatischer Filter, Prüfung neuer Mitglieder, Sperren~~
- **Frage:** Wie arbeiten die Karte «Moderation» von Bild 7 und die Moderation im Forum (PRD FO-14, FO-15)?
- **Hintergrund:**
  - Bild 7 zeigt «4 Meldungen offen» mit «Prüfen», die Schalter «Automatischer Filter» und «Neue Mitglieder: erster Beitrag wird geprüft» und die Moderatoren. Gemeldete Themen tragen «Gemeldet».
  - Meldungen gehen heute an die Moderation von Aera (F-49), für Seiten, Beiträge, Produkte, Nachrichten und Kommentare. Eine Warteschlange für das Team der Seite gibt es nicht.
  - FO-14 nennt einen Wortfilter, Stummschalten und Sperren, FO-15 eine Freigabepflicht für neue Mitglieder. Was der Filter prüft, wer als «neu» gilt und wie weit eine Sperre reicht, sagen weder PRD noch Bild.
  - Eine Sperre gibt es schon im Postfach (F-73 Punkt 11): Der Fan kann der Seite nicht mehr schreiben.
- **Vorschlag:**
  1. **Meldungen:** Fans melden Themen und Antworten mit einem Grund. «Verstösst gegen die Regeln der Seite» geht an das Team (Warteschlange hinter «Prüfen», «Gemeldet» am Thema, nur für das Team sichtbar). «Rechtswidrig» geht wie bisher an die Moderation von Aera (F-49). Das Team entfernt mit Begründung oder verwirft die Meldung.
  2. **Automatischer Filter:** eine Wortliste, die das Team pflegt. Ein Thema oder eine Antwort mit einem Wort daraus erscheint erst, wenn das Team es freigibt. Die Person sieht «Wird geprüft».
  3. **Neue Mitglieder:** Der erste Beitrag einer Person im Forum der Seite (Thema oder Antwort) erscheint erst nach Freigabe durch das Team. Danach nicht mehr.
  4. **Sperren:** Die bestehende Sperre der Seite gilt auch im Forum (nichts mehr schreiben, werten oder abstimmen). Dazu «Stummschalten» nur im Forum für 1, 7 oder 30 Tage.
- **Kleinere Festlegungen nach Bild 7, ohne eigene Frage:** Regeln gelten für das ganze Forum (eine Karte wie auf dem Bild, bis 10 Regeln zu je 200 Zeichen) und stehen für Fans über «Thema erstellen». Angepinnt werden bis zu 3 Themen je Bereich. Gesperrte Themen nehmen keine Antworten mehr an. «Beantwortet» setzt die Person, die das Thema erstellt hat, oder das Team, durch Wahl einer Antwort.
- **Antworten (Alexander, 18.12.2026, im Chat):** alle vier wie vorgeschlagen: «Team und Aera», «Wortliste, zur Prüfung», «Erster Beitrag im Forum», «Seitensperre + Stummschalten». Die kleineren Festlegungen gelten ebenfalls.
- **Umsetzung:** BAUPLAN Abschnitt 31, Teil 6b (gebaut, 18.12.2026).

### F-96 Forum: Folgen, Speichern, Mitteilungen, Suche, Erwähnungen
- **Frage:** Wie arbeiten Folgen, Speichern, Mitteilungen, Suche und Erwähnungen im Forum (PRD FO-11, FO-12, FO-13; Teil 6c nach F-94)?
- **Hintergrund:**
  - Die PRD sagt nur: «Thema speichern und ihm folgen; Mitteilung bei Antworten und Erwähnungen» (FO-12), «Suche über Themen und Antworten, je Forum und über alle Foren des Creators» (FO-13) und «Erwähnungen» im Editor (FO-11). Bild 7 zeigt nichts davon.
  - Mitteilungen gibt es heute nur per E-Mail, abbestellbar je Seite und Art unter «Benachrichtigungen» (F-6). Eine Glocke mit Mitteilungen in der Oberfläche gibt es nicht.
  - Das Forum zeigt Namen ohne eindeutigen Nutzernamen. Eine Erwähnung braucht deshalb eine Auswahl beim Tippen von «@».
  - Gesperrte Bereiche zeigen ihre Themen nur mit Titel (M-13, Teil 6a).
- **Vorschlag:**
  1. **Folgen und Speichern:** Wer ein Thema erstellt oder darin antwortet, folgt ihm automatisch; «Folgen» und «Nicht mehr folgen» gibt es an jedem Thema. «Speichern» legt ein Thema auf die Liste «Gespeichert» im Forum der Seite, ohne Mitteilungen.
  2. **Mitteilungen:** per E-Mail, gebündelt: höchstens eine E-Mail je Thema, bis die Person das Thema wieder öffnet. Erwähnungen kommen einzeln. Beide Arten lassen sich unter «Benachrichtigungen» je Seite abbestellen. Im Forum zeigt eine Liste «Gefolgt» die Themen mit der Zahl neuer Antworten.
  3. **Suche:** ein Suchfeld über der Themenliste, im gewählten Bereich oder in allen. Gesucht wird in Titel, Text und Antworten, aber nur in Bereichen, die die Person lesen darf. Aus gesperrten Bereichen findet die Suche nichts.
  4. **Erwähnungen:** Beim Tippen von «@» schlägt das Feld Personen vor, die im Forum der Seite schon geschrieben haben, und das Team. Die erwähnte Person bekommt eine Mitteilung nur, wenn sie das Thema lesen darf.
- **Antworten (Alexander, 19.12.2026, im Chat):**
  1. **Folgen und Speichern:** wie vorgeschlagen («Automatisch + Liste»).
  2. **Mitteilungen:** «Glocke + E-Mail». Neu kommt eine Glocke in die Kopfleiste von Aera, dazu die gebündelte E-Mail wie vorgeschlagen. Auf die Nachfrage, was die Glocke zeigt: «Alles schon jetzt», also neben Antworten in gefolgten Themen und Erwähnungen auch neue Beiträge der Seiten, Rundnachrichten und Antworten im Postfach.
  3. **Suche:** wie vorgeschlagen («Nur Lesbares»).
  4. **Erwähnungen:** «Alle Mitglieder». Vorgeschlagen werden Mitglieder und Follower der Seite, dazu das Team.
- **Festlegungen, die daraus folgen (Claude):**
  - Erwähnen kann nur, wer im Thema antworten oder im Bereich ein Thema erstellen darf. Nur diese Personen bekommen Vorschläge.
  - Vorgeschlagen wird auch, wer im Forum der Seite schon geschrieben hat, ohne Mitglied oder Follower zu sein (öffentliche Bereiche). Gesperrte Personen und gelöschte Konten werden nicht vorgeschlagen.
  - Eine erwähnte Person bekommt eine Mitteilung nur, wenn sie das Thema lesen darf (eine Zugriffsprüfung). Die Glocke prüft das beim Anzeigen erneut: Wer den Zugriff verloren hat, sieht die Mitteilung nicht mehr.
  - Das Team erscheint als ein Eintrag unter dem Namen der Seite, nicht mit den einzelnen Personen im Team. Im Forum schreibt das Team ebenfalls unter dem Namen der Seite (Teil 6c-3, 19.12.2026).
  - Für die E-Mails (Teil 6c-4b, 19.12.2026):
    - Wird das Team als Ganzes erwähnt, bekommt es nur die Glocke, keine E-Mail. E-Mails gehen nur an einzeln erwähnte Personen.
    - Wer in einer Antwort erwähnt wird und die E-Mail dazu bekommt, bekommt für diese Antwort nicht auch die E-Mail über neue Antworten. Hat die Person die E-Mails zu Erwähnungen abbestellt, kommt die über neue Antworten.
    - In die E-Mail kommen nur der Name der Seite, der Titel des Themas und bei Erwähnungen der Name der schreibenden Person (oder der Seite, wenn das Team schreibt). Was geschrieben wurde, kommt nie in die E-Mail.
    - Was auf die Freigabe des Teams wartet, löst die E-Mails erst bei der Freigabe aus.
    - Geht ein Auftrag verloren (Redis nicht erreichbar), gehen diese E-Mails verloren. Die Glocke hat die Mitteilung trotzdem. Einen Nachlauf wie beim Postfach gibt es nicht.
    - Unter «Benachrichtigungen» erscheinen die beiden Schalter für jede Seite, in deren Forum die Person einem Thema folgt oder erwähnt wurde, auch ohne Mitglied oder Follower zu sein.
- **Umsetzung:** BAUPLAN Abschnitt 31, Teil 6c.

### F-97 Glocke: welche neuen Beiträge erscheinen
- **Frage:** Wann erscheint ein neuer Beitrag in der Glocke (F-96 Punkt 2, «Alles schon jetzt»)?
- **Hintergrund:** Heute erfahren Fans nur dann von einem neuen Beitrag, wenn der Creator im Editor «Rundnachricht an Mitglieder» einschaltet; dann geht er per E-Mail und ins Postfach. Ohne diesen Schalter gibt es keine Liste der Empfänger.
- **Vorschlag:** Nur angekündigte Beiträge, mit derselben Liste der Empfänger wie die Rundnachricht.
- **Antwort (Alexander, 19.12.2026, im Chat):** «Jeder neue Beitrag». Jeder veröffentlichte Beitrag erscheint in der Glocke bei allen Fans, die ihn lesen dürfen, auch ohne Ankündigung.
- **Festlegungen, die daraus folgen (Claude):**
  - «Lesen dürfen» heisst: den ganzen Beitrag öffnen, über die eine Zugriffsprüfung. Wer nur die Karte sieht, bekommt keine Mitteilung.
  - Geplante Beiträge erscheinen, sobald sie veröffentlicht sind. Mit frühem Zugang erscheint der Beitrag bei den übrigen Stufen, wenn er für sie frei wird.
  - Das Team bekommt keine Mitteilung über die eigenen Beiträge.
  - Die E-Mail und das Postfach folgen weiter dem Schalter «Rundnachricht an Mitglieder».
- **Umsetzung:** BAUPLAN Abschnitt 31, Teil 6c-4.

### F-98 Kanäle: Aufbau, Ort für Fans, Reaktionen, Moderation
- **Frage:** Wie arbeiten die Kanäle (PRD C-1 bis C-3; BAUPLAN Abschnitt 31, Teil 7)?
- **Hintergrund:**
  - Die PRD nennt nur drei Zeilen: «Kanäle je Creator, Zugriff nach Stufe» (C-1), «Threads, Reaktionen, Erwähnungen, Bilder» (C-2), «Moderation: Rollen, Stummschalten, Sperren, Wortfilter, Meldungen» (C-3). Dazu: «Kanäle sind Echtzeit-Chat; Foren sind dauerhafte, durchsuchbare Diskussionen.» Chat läuft über WebSocket.
  - Die Bilder vom 16.12.2026 zeigen nur den Reiter «Kanäle» neben «Forum» und «Postfach», aber keine Ansicht dazu. Für die Fan-Ansicht gibt es kein Bild.
  - Rollen im Team (C-3, ST-9) kommen mit Teil 8. Mitgliederprofil (C-4) und Discord (C-5) sind nicht Teil 7.
- **Vorschlag:**
  1. **Aufbau:** Ein Kanal ist ein Chat-Raum der Seite. Wie bei den Bereichen des Forums legt das Team je Kanal fest, ab welcher Stufe man lesen und ab welcher man schreiben darf; die Prüfung läuft über die eine Zugriffsprüfung. Nachrichten erscheinen sofort, die neuesten unten. Auf eine Nachricht antwortet man in einem Thread in einer Spalte daneben.
  2. **Ort für Fans:** ein Reiter «Kanäle» auf der Seite, neben «Forum», sobald die Seite Kanäle hat. Gesperrte Kanäle stehen mit Schloss und ohne Nachrichten in der Liste (wie gesperrte Bereiche im Forum).
  3. **Reaktionen:** eine feste Auswahl von sechs Emojis (👍 ❤️ 😂 😮 😢 🔥), je Person jedes höchstens einmal je Nachricht, mit Zahl.
  4. **Moderation:** wie im Forum und gemeinsam damit. Meldungen gehen an das Team («Verstösst gegen die Regeln») oder an die Moderation von Aera («Rechtswidrig»). Die Wortliste, «Stummschalten» und die Sperre der Seite gelten für Forum und Kanäle zusammen. Eine Nachricht mit einem Wort aus der Liste erscheint erst nach Freigabe. Das Team kann jede Nachricht entfernen.
- **Kleinere Festlegungen ohne eigene Frage (Claude, wie vorgeschlagen; Alexander kann sie jederzeit ändern):**
  - Text bis 2000 Zeichen, bis 4 Bilder je Nachricht, geprüft wie im Forum. Erwähnungen mit «@» wie im Forum (Teil 6c-3).
  - Eigene Nachrichten lassen sich bearbeiten (mit «bearbeitet») und löschen.
  - Je Kanal und Person merkt sich Aera, was gelesen ist; Kanäle mit Neuem tragen einen Punkt.
  - Die Glocke meldet Erwähnungen und Antworten in Threads, in denen man geschrieben hat. Es gibt keine E-Mails für Kanäle.
  - Wie oft jemand schreiben darf, ist eine Einstellung (Startwert 30 Nachrichten pro Minute und Person).
  - Kanäle schaltet der Creator unter «Einstellungen › Funktionen» ein, wie das Forum.
  - Teil 7 kommt in drei Stücken: 7a Kanäle, Nachrichten in Echtzeit und Threads; 7b Reaktionen, Erwähnungen, Bilder und Glocke; 7c Moderation.
- **Antworten (Alexander, 19.12.2026, im Chat):** alle vier wie vorgeschlagen: «Chat mit Threads», «Reiter auf der Seite», «Sechs feste Emojis», «Wie im Forum, gemeinsam».
- **Umsetzung:** BAUPLAN Abschnitt 31, Teil 7 (7a, 7b, 7c).
- **Festlegungen (Claude) zu 7c-1, 20.12.2026** (Alexander kann sie jederzeit ändern):
  - Die Karte «Moderation» der Kanäle steht im Studio unter «Community › Kanäle» rechts unter der Liste der Kanäle. Wortliste (7c-2) und Stummgeschaltete und Gesperrte (7c-3) kommen in dieselbe Karte.
  - Meldegründe wie im Forum: «Verstösst gegen die Regeln der Seite» an das Team, «Rechtswidrig» an die Moderation von Aera. Das Team und die Person selbst melden nicht.
  - Entfernen braucht immer eine Begründung; die Person bekommt sie per E-Mail (nicht bei Nachrichten unter dem Namen der Seite).
  - Eine von Aera gesperrte Nachricht zeigt sich in den Kanälen wie eine entfernte; ihre Bilder sieht niemand, auch das Team nicht.
  - Keine Markierung «Gemeldet» an der Nachricht im Kanal; Meldungen stehen in der Warteschlange.
- **Festlegungen (Claude) zu 7c-2, 20.12.2026** (Alexander kann sie jederzeit ändern):
  - In den Kanälen hält nur der Wortfilter zurück; «Neue Mitglieder: erster Beitrag wird geprüft» gilt nur im Forum.
  - Eine zurückgehaltene Nachricht sehen nur die Person und das Team. Sie nimmt keine Antworten, Reaktionen oder Meldungen, lässt sich nicht bearbeiten, aber löschen. Die Glocke läutet erst bei der Freigabe.
  - Das Team entscheidet in der Warteschlange «Nachrichten freigeben» mit «Freigeben» oder «Ablehnen» (Begründung per E-Mail), nicht mit «Entfernen» im Kanal.
  - Eine Änderung an einer gezeigten Nachricht, die ein neues Wort der Liste bringt, wird abgewiesen. Eine gezeigte Nachricht geht nie zurück in die Prüfung.
  - Eine freigegebene Nachricht behält die Zeit, zu der sie geschrieben wurde.
- **Festlegungen (Claude) zu 7c-3, 20.12.2026** (Alexander kann sie jederzeit ändern):
  - «Stummschalten» steht für das Team an jeder Nachricht eines Fans, auch an zurückgehaltenen, nicht an entfernten und nicht an Nachrichten unter dem Namen der Seite.
  - Stummschalten (1, 7 oder 30 Tage) und Sperren bleiben eine Einstellung für Forum und Kanäle gemeinsam. Die Texte sagen jetzt «im Forum und in den Kanälen».
