# Offene Fragen

Hier steht alles, was weder die PRD noch die Vorlagen eindeutig regeln oder wo sich beide widersprechen. Jede Frage hat einen Vorschlag und nennt den Abschnitt aus `BAUPLAN.md`, der davon abhängt. Bis eine Antwort da ist, wird nichts davon erfunden. Gebaut wird an etwas, das nicht davon abhängt.

**So beantwortest du sie:** Schreib unter «Antwort» deine Entscheidung, oder sag mir im Chat «F-03: ja» oder «F-03: anders, nämlich …». «Ja» heisst: der Vorschlag gilt.

## Übersicht

| Nr. | Thema | Blockiert | Gebraucht bis |
| --- | --- | --- | --- |
| F-01 | Bilder, Audio und Beispielprofile der Startseite | Abschnitt 13 | vor 13 |
| F-02 | «Creator entdecken» gegen das Nicht-Ziel «kein Entdeckungs-Feed» | Teil von 13 | vor 13 |
| F-03 | Kurse in Stufe 1 | Teile von 5, 6, 12 | vor 5 |
| F-04 | Rabatte: Aktionen, Wechselrabatt, Rabatt bei Kündigung | Teile von 12, 20, 26 | vor 12 |
| F-05 | Abschnitte des Baukastens | Teil von 6 | vor 6 |
| F-06 | Ansichten ohne Vorlage und Felder über die Vorlage hinaus | Teile von 6 bis 24 | vor 6 |
| F-07 | Zweiter Faktor: Art und Zeitpunkt | Teil von 3 | vor 3 |
| F-08 | Messung im Onboarding und Einwilligung | ON-11 in 5 | vor 5 |
| F-09 | Erziehungsberechtigte Person und Stripe-Konto für Minderjährige | Teile von 5 und 18 | vor 5 |
| F-10 | Währungen, Umrechnung, Rundung, Preisgrenzen | E-7 in 7 | vor 7 |
| F-11 | Bezahlte Nachrichten: Standardfrist und Standardpreis | Teil von 24 | vor 24 |
| F-12 | Wie ein Creator in Stufe 1 zum Pro-Tarif kommt | S-7 in 11 | vor 11 |
| F-13 | Seite offline nehmen bei laufenden Mitgliedschaften | Teil von 11 | vor 11 |
| F-14 | Mindestalter 16 beim Gastkauf | Teil von 19 | vor 19 |
| F-15 | Kontolöschung gegen unveränderliches Kontobuch | Teil von 15 | vor 15 |
| F-16 | Milchglas nach dem Kauf mit TWINT | Teil von 19 | vor 19 |
| F-17 | Rechtstexte und Impressum | 29; Hinweise im Checkout (19) | vor 19 |
| F-18 | E-Mail-Dienst | echter Versand (lokal Mailpit) | vor 29 |
| F-19 | Bot-Schutz | Teil von 3 und 19 | vor 3 |
| F-20 | Dienst für die automatische Inhaltsprüfung | A-2 in 14 | vor 14 |
| F-21 | Fehlererfassung und Alarmempfänger | Teil von 28 | vor 28 |
| F-22 | Video-Dienst | Abschnitt 16 | sobald möglich |
| F-23 | Domain und Cloudflare | Abschnitt 17 | sobald möglich |
| F-24 | Apple- und Google-Anmeldung | echter Test in 3 | vor 28 |
| F-25 | Patreon-API-Client und Testkonto | Abschnitt 26 | vor 26 |
| F-26 | Stripe-Testzugang und Netzwerkfreigabe | Abschnitte 18 bis 24 | HALT B |
| F-27 | Englische Texte | nichts | laufend |
| F-28 | Gebühren: Startwerte, Trinkgeld, Vergleich mit Patreon | Gebührenrechner in 13 | vor 13 |

---

## Produkt und Inhalt

### F-01 Bilder, Audio und Beispielprofile der Startseite
- **Frage:** Dürfen die fünf Fotos und die Audiodatei aus der Vorlage im Produkt verwendet werden? Und was geschieht mit den vier Profilen «Mira Vale», «Yuna Park», «Atelier Kobalt» und «Zimmerlautstärke»?
- **Hintergrund:** Die Profile haben Namen, Städte und Texte, wirken also wie echte Creator. Im Produkt sind erfundene Daten nicht erlaubt.
- **Vorschlag:**
  - Bilder und Audio werden nur mit nachgewiesener Lizenz verwendet.
  - Die Geschichten liegen als redaktioneller Inhalt in einer Datei, nicht in der Datenbank.
  - Bis echte Creator mit ihrer Zustimmung dort stehen, sind sie sichtbar als «Beispiel» markiert.
- **Blockiert:** Abschnitt 13
- **Antwort:** offen

### F-02 «Creator entdecken» gegen das Nicht-Ziel «kein Entdeckungs-Feed»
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
- **Blockiert:** Teil von Abschnitt 13
- **Antwort:** offen

### F-03 Kurse in Stufe 1
- **Frage:** Sollen Kurse in Stufe 1 sichtbar sein?
- **Hintergrund:**
  - In der Vorlage sind Kurse im Onboarding ein normaler Schalter, in «Mein Bereich» ein Abschnitt und im Studio ein Formular.
  - In der PRD gehören Kurse (K-1 bis K-4) zu Stufe 3.
- **Vorschlag:**
  - Kurse erscheinen in Stufe 1 wie das Forum: sichtbar, aber deaktiviert mit «Kommt später».
  - Das Datenmodell lässt Platz dafür.
- **Blockiert:** Teile von Abschnitt 5 (Bereiche), 6 (Abschnitte) und 12 (Studio)
- **Antwort:** offen

### F-04 Rabatte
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
- **Antwort:** offen

### F-05 Abschnitte des Baukastens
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
- **Antwort:** offen

### F-06 Ansichten ohne Vorlage und Felder über die Vorlage hinaus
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
- **Antwort:** offen

### F-07 Zweiter Faktor: Art und Zeitpunkt
- **Frage:** Welche Art von zweitem Faktor gilt, und wann wird er verlangt?
- **Hintergrund:**
  - Die PRD verlangt einen zweiten Faktor für Creator und Admins, sagt aber nicht, welchen und wann.
  - Im Onboarding der Vorlage kommt er nicht vor. Dort würde er den Start bremsen.
- **Vorschlag:**
  - Eine Anmeldung mit Passkey gilt bereits als stark genug.
  - Wer per E-Mail-Link, Apple oder Google anmeldet, richtet vor dem Veröffentlichen der Seite oder dem Einrichten der Auszahlung einen Passkey oder eine Authenticator-App ein.
  - Admins brauchen ihn ab der ersten Anmeldung.
- **Blockiert:** Teil von Abschnitt 3; die Sperre in Abschnitt 11
- **Antwort:** offen

### F-08 Messung im Onboarding und Einwilligung
- **Frage:** Braucht die Messung im Onboarding eine Einwilligung?
- **Hintergrund:** ON-11 verlangt eine Messung von Abbruch je Schritt und Zeit bis zum Entwurf. PRD Abschnitt 12 sagt: «Messung des Nutzerverhaltens nur mit Einwilligung».
- **Vorschlag:**
  - Gemessen wird nur auf dem eigenen Server, ohne Drittanbieter, pseudonym und für die Auswertung zusammengefasst.
  - Beim ersten Schritt gibt es eine kurze Einwilligungsfrage.
  - Ohne Einwilligung wird nichts gemessen.
  - Ob eine solche Messung ohne Einwilligung zulässig wäre, klärt bitte eine Fachperson.
- **Blockiert:** ON-11 in Abschnitt 5
- **Antwort:** offen

### F-09 Erziehungsberechtigte Person und Stripe-Konto für Minderjährige
- **Frage:** Wie wird die erziehungsberechtigte Person identifiziert, und welcher Stripe-Kontotyp gilt für Creator unter 18?
- **Hintergrund:**
  - Laut PRD stimmt die Person zu «und wird identifiziert», bevor die Seite veröffentlicht wird. Wie, steht nicht da.
  - Welcher Stripe-Kontotyp in der Schweiz, Deutschland und Österreich für Minderjährige geht, ist bei Stripe offen (PRD Abschnitt 2).
- **Vorschlag:**
  - Die Person bestätigt über einen Link per E-Mail mit Name, eigenem Geburtsdatum und der Erklärung, vertretungsberechtigt zu sein.
  - Die eigentliche Identitätsprüfung macht Stripe bei der Einrichtung der Auszahlung, mit der gesetzlichen Vertretung als Kontoinhaberin.
  - Den Kontotyp klärst du bitte bei Stripe.
- **Blockiert:** Teile von Abschnitt 5 und 18
- **Antwort:** offen

### F-10 Währungen, Umrechnung, Rundung, Preisgrenzen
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
- **Antwort:** offen

### F-11 Bezahlte Nachrichten: Standardfrist und Standardpreis
- **Frage:** Mit welcher Antwortfrist starten bezahlte Nachrichten?
- **Hintergrund:** Der Preis von CHF 5 ist laut deiner Vorgabe ein Beispielwert und einstellbar. Eine Standardfrist für die Antwort nennen weder PRD noch Vorlage.
- **Vorschlag:**
  - Startwert CHF 5.
  - Frist 72 Stunden, einstellbar von 24 Stunden bis 7 Tage.
- **Blockiert:** Teil von Abschnitt 24
- **Antwort:** offen

### F-12 Pro-Tarif in Stufe 1
- **Frage:** Wie wird ein Creator in Stufe 1 Pro?
- **Hintergrund:**
  - S-7 macht den Hinweis «Erstellt mit …» im Pro-Tarif abschaltbar.
  - Das Gebührenmodell (CHF 39 im Monat, 2 %) ist ein offener Entscheid.
  - Wie ein Creator Pro bucht und bezahlt, ist für Stufe 1 nicht beschrieben.
- **Vorschlag:**
  - Der Tarif ist ein Merkmal des Creators, das in Stufe 1 nur ein Admin setzt (Gebührenregeln, A-9).
  - Pro selbst zu buchen kommt erst nach dem Entscheid über das Gebührenmodell.
- **Blockiert:** S-7 in Abschnitt 11
- **Antwort:** offen

### F-13 Seite offline nehmen bei laufenden Mitgliedschaften
- **Frage:** Was geschieht mit zahlenden Mitgliedern, wenn der Creator seine Seite offline nimmt?
- **Hintergrund:** Die Vorlage erlaubt «Seite offline nehmen» jederzeit.
- **Vorschlag:**
  - Ohne aktive bezahlte Mitgliedschaften geht die Seite sofort offline.
  - Mit Mitgliedschaften bleibt sie für Mitglieder sichtbar. Alle Abos enden automatisch zum Ende der bezahlten Periode, und die Mitglieder erhalten eine Nachricht. Für alle anderen ist sie sofort offline.
- **Blockiert:** Teil von Abschnitt 11
- **Antwort:** offen

### F-14 Mindestalter 16 beim Gastkauf
- **Frage:** Wie wird das Mindestalter von 16 Jahren beim Gastkauf geprüft?
- **Hintergrund:** Fans müssen laut PRD mindestens 16 sein. Ein Gastkauf braucht aber nur eine E-Mail.
- **Vorschlag:**
  - Im Checkout bestätigt der Fan «Ich bin mindestens 16 Jahre alt»; dasselbe steht in den Nutzungsbedingungen.
  - Es gibt keine Ausweisprüfung.
- **Blockiert:** Teil von Abschnitt 19
- **Antwort:** offen

### F-15 Kontolöschung gegen unveränderliches Kontobuch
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
- **Blockiert:** Teil von Abschnitt 15
- **Antwort:** offen

### F-16 Milchglas nach dem Kauf mit TWINT
- **Frage:** Gilt M-10 als erfüllt, wenn die Bestätigung bei TWINT ausserhalb der Seite geschieht?
- **Hintergrund:** M-10 verlangt, dass sich das Milchglas nach dem Kauf ohne Neuladen auflöst. Bei TWINT bestätigt der Fan aber in der TWINT-App oder auf einer Weiterleitungsseite.
- **Vorschlag:**
  - Nach der Rückkehr landet der Fan auf derselben Beitragsstelle.
  - Das Milchglas löst sich dort auf, sobald die Zahlung bestätigt ist, ohne dass der Fan selbst neu laden muss.
  - Das gilt als erfüllt.
- **Blockiert:** Teil von Abschnitt 19
- **Antwort:** offen

---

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
- **Antwort:** offen

### F-18 E-Mail-Dienst
- **Frage:** Welcher Dienst verschickt die E-Mails?
- **Hintergrund:** Gebraucht für Anmeldelinks, Belege, Beitrags-E-Mails, Einladungen und Zahlungsrettung. Lokal fängt Mailpit alles ab.
- **Vorschlag:**
  - Ein Dienst mit EU-Region und Vertrag zur Auftragsbearbeitung, zum Beispiel Amazon SES in Frankfurt oder Brevo.
  - Der Versand liegt hinter einer eigenen Schnittstelle und lässt sich austauschen.
  - Die Absenderdomain hängt an F-23.
- **Blockiert:** echter Versand; spätestens Abschnitt 29
- **Antwort:** offen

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
- **Blockiert:** Teil von Abschnitt 28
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
- **Blockiert:** Abschnitte 18 bis 24 (HALT B)
- **Antwort:** offen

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

### F-28 Gebühren: Startwerte, Trinkgeld, Vergleich mit Patreon
- **Frage:** Mit welchen Gebühren startet die Konfiguration, und darf die Startseite mit Patreon vergleichen?
- **Hintergrund:**
  - Die Gebührensätze sind Konfiguration, brauchen aber Startwerte.
  - Die PRD lässt die Gebühr auf Trinkgeld offen (Abschnitt 3).
  - Der Gebührenrechner der Startseite stellt 5 % gegen 10 % bei Patreon. Das ist eine öffentliche Aussage über einen Wettbewerber.
- **Vorschlag:**
  - Startwerte aus der PRD: Standard 5 %, Pro 2 %. Trinkgeld ebenfalls 5 %, bis du anders entscheidest.
  - Der Rechner liest die Sätze aus der Konfiguration.
  - Der Vergleich mit Patreon erscheint nur mit Quelle und Datum; ob er bleibt, entscheidest du.
- **Blockiert:** Gebührenrechner in Abschnitt 13
- **Antwort:** offen
