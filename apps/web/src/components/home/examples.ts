import type { Locale } from '@aera/i18n';

/**
 * The example profiles of the start page (F-01): editorial content kept in
 * this one file, not in the database. They are made up, the photos and the
 * sound are licensed to the platform, and the page marks every place they
 * appear as «Beispiel» until real creators stand there with their consent.
 * Real creators appear only in the discovery feed.
 */

export type ExampleId = 'mira' | 'yuna' | 'kobalt' | 'zimmer';

export interface ExampleProfile {
  readonly id: ExampleId;
  readonly name: string;
  readonly category: string;
  readonly city: string;
  /** The square or landscape photo under /beispiele. */
  readonly photo: string;
  readonly alt: string;
  readonly summary: string;
  readonly intro: string;
  readonly post: string;
  readonly excerpt: string;
  readonly member: string;
}

export interface ExampleStory {
  readonly profile: ExampleId;
  /** The three lines of the heading: the last one in serif italic. */
  readonly lines: readonly [string, string, string];
  readonly description: string;
  /** The film's picture; the profile's photo unless the story has its own. */
  readonly frame: { readonly src: string; readonly alt: string; readonly position: string };
}

export interface ExampleContent {
  readonly profiles: Readonly<Record<ExampleId, ExampleProfile>>;
  readonly stories: readonly ExampleStory[];
  /** The order of the portraits in the community strip. */
  readonly portraits: readonly ExampleId[];
  readonly club: {
    readonly profile: ExampleId;
    readonly studio: string;
    readonly track: string;
    readonly trackNote: string;
    readonly audioLabel: string;
    readonly memberAudioLabel: string;
    readonly lede: string;
    readonly label: string;
    readonly vote: { readonly question: string; readonly choices: readonly [string, string] };
  };
  readonly pass: {
    readonly lede: string;
    readonly club: string;
    readonly peekTitle: string;
    readonly peekText: string;
    readonly tiers: readonly [ExamplePassTier, ExamplePassTier];
  };
}

export interface ExamplePassTier {
  readonly name: string;
  readonly price: string;
  readonly benefit: string;
  readonly title: string;
  readonly body: string;
}

const PHOTOS: Readonly<Record<ExampleId, string>> = {
  mira: '/beispiele/mira-vale.jpg',
  yuna: '/beispiele/yuna-park.jpg',
  kobalt: '/beispiele/atelier-kobalt.jpg',
  zimmer: '/beispiele/zimmerlautstaerke.jpg',
};
export const FILM_PHOTO = '/beispiele/zimmerlautstaerke-studio.jpg';

/** Where each story's picture comes from and which part of it the film shows. */
const FRAMES = {
  zimmer: { src: FILM_PHOTO, position: 'center 51%' },
  mira: { src: PHOTOS.mira, position: 'center 35%' },
  yuna: { src: PHOTOS.yuna, position: 'center 51%' },
  kobalt: { src: PHOTOS.kobalt, position: 'center 51%' },
} as const;
export const CLUB_AUDIO = '/beispiele/nachtschicht.m4a';

const deCH: ExampleContent = {
  profiles: {
    mira: {
      id: 'mira',
      name: 'Mira Vale',
      category: 'Musik',
      city: 'Zürich',
      photo: PHOTOS.mira,
      alt: 'Mira mit geschlossenen Augen und Kopfhörern vor einer orangefarbenen Studiowand.',
      summary: 'Elektronische Musik zwischen Nachtbus und Tonstudio.',
      intro:
        'Ich sammle Geräusche auf dem Heimweg und baue daraus Tracks. Hier kannst du hören, woher eine Idee kommt, bevor sie auf einer Platte landet.',
      post: 'Wie ein Tram zum Bass wurde',
      excerpt:
        'Am Bellevue quietscht die letzte Kurve der Linie 11 in einem erstaunlich sauberen Ton. Ich habe die Aufnahme zwei Oktaven tiefer gelegt. Das Rumpeln darunter blieb drin. Erst als ich die Kick wieder stummgeschaltet habe, klang das Stück nach der Nacht, in der es entstanden ist.',
      member: 'Studio-Notizen, frühe Demos und die Geschichten hinter meinen Samples.',
    },
    yuna: {
      id: 'yuna',
      name: 'Yuna Park',
      category: 'Fotografie',
      city: 'Basel',
      photo: PHOTOS.yuna,
      alt: 'Eine Fotografin mit analoger Kamera zwischen Betonfassaden.',
      summary: 'Stadtgeschichten auf 35-mm-Film.',
      intro:
        'Mich interessieren die Minuten, in denen eine Stadt kurz innehält. Ich fotografiere auf Film und zeige hier auch die Bilder, die es nie in eine Serie schaffen.',
      post: 'Drei Minuten an der Ecke',
      excerpt:
        'Das erste Bild zeigt nur Beton. Beim zweiten läuft eine Hand durch den unteren Bildrand. Auf dem dritten trifft der Schatten eines Fahrrads genau die Fuge der Fassade. Ich hätte nach dem ersten weitergehen können. Die beiden anderen sind der Grund, weshalb ich geblieben bin.',
      member: 'Kontaktbögen, Bildbesprechungen und Einblicke in die Dunkelkammer.',
    },
    kobalt: {
      id: 'kobalt',
      name: 'Atelier Kobalt',
      category: 'Kunst',
      city: 'Bern',
      photo: PHOTOS.kobalt,
      alt: 'Eine Hand zieht kobaltblaue Farbe mit einer Rakel über ein Siebdruckmotiv.',
      summary: 'Siebdruck, Farbversuche und schmutzige Hände.',
      intro:
        'In unserer Berner Werkstatt drucken wir kleine Editionen von Hand. Hier zeigen wir, was zwischen dem ersten Farbmuster und dem fertigen Blatt passiert.',
      post: 'Warum wir den Fehldruck behalten',
      excerpt:
        'Beim zweiten Durchgang ist das Papier drei Millimeter verrutscht. Neben dem Blau stand plötzlich ein heller Streifen. Wir haben ihn in die nächste Zeichnung übernommen. Die ganze neue Auflage hat jetzt diese kleine Pause zwischen den Farben.',
      member: 'Werkstattbriefe, Farbrezepte und ein erster Blick auf neue Editionen.',
    },
    zimmer: {
      id: 'zimmer',
      name: 'Zimmerlautstärke',
      category: 'Podcasts',
      city: 'Hamburg',
      photo: PHOTOS.zimmer,
      alt: 'Zwei Podcaster im Gespräch vor einem Studiomikrofon.',
      summary: 'Lange Gespräche über Musik und das Leben danach.',
      intro:
        'Wir sind Joris und Finn. Nach der letzten Frage läuft unser Mikrofon oft noch weiter. Hier landen die Nachgespräche und die Notizen zu unseren Folgen.',
      post: 'Die Frage nach dem letzten Song',
      excerpt:
        'Unser Gast hat eine ganze Minute überlegt, welcher Song nach einem Konzert im leeren Saal laufen sollte. Normalerweise kürzen wir solche Pausen. Diesmal haben wir sie stehen lassen. Die Antwort war ein Lied, das seine Schwester ihm als Kind auf Kassette aufgenommen hatte.',
      member: 'Nachgespräche, Hörerfragen und die Musikauswahl zu jeder Folge.',
    },
  },
  stories: [
    {
      profile: 'zimmer',
      lines: ['Wo', 'Gespräche', 'weitergehen.'],
      description: 'spricht über das, was nach der letzten Frage kommt.',
      frame: {
        ...FRAMES.zimmer,
        alt: 'Zwei Podcast-Hosts im Gespräch in einem holzgetäfelten Studio.',
      },
    },
    {
      profile: 'mira',
      lines: ['Wie', 'die Stadt', 'klingt.'],
      description: 'macht aus dem Rauschen der Stadt elektronische Musik.',
      frame: {
        ...FRAMES.mira,
        alt: 'Mira mit geschlossenen Augen und Kopfhörern vor einer orangefarbenen Studiowand.',
      },
    },
    {
      profile: 'yuna',
      lines: ['Ein', 'anderer', 'Blick.'],
      description: 'sucht auf Basels Strassen nach dem richtigen Augenblick.',
      frame: {
        ...FRAMES.yuna,
        alt: 'Eine Fotografin mit analoger Kamera zwischen Betonfassaden.',
      },
    },
    {
      profile: 'kobalt',
      lines: ['Wenn', 'Farbe Form', 'annimmt.'],
      description: 'zieht jede neue Edition von Hand.',
      frame: {
        ...FRAMES.kobalt,
        alt: 'Eine Hand zieht kobaltblaue Farbe mit einer Rakel über ein Siebdruckmotiv.',
      },
    },
  ],
  portraits: ['yuna', 'mira', 'zimmer', 'kobalt'],
  club: {
    profile: 'mira',
    label: 'Mira Vales Hörclub',
    studio: 'Aus dem Studio in Zürich',
    track: 'Nachtschicht',
    trackNote: 'Rohfassung, 10 Sekunden',
    audioLabel: 'Nachtschicht – zehnsekündige Hörprobe',
    memberAudioLabel: 'Nachtschicht abspielen',
    lede: 'Bevor Mira einen Track fertig mischt, spielt sie ihn ihrem Hörclub vor. Hör in den Loop und entscheide, welche Spur beim nächsten Mix mehr Raum bekommt.',
    vote: { question: 'Welche Spur soll nach vorne?', choices: ['Bass', 'Synthesizer'] },
  },
  pass: {
    lede: 'So könnte Miras Mitgliedschaft aussehen. Wechsle die Stufe und sieh, was sich hinter dem Milchglas öffnet.',
    club: 'Hörclub',
    peekTitle: 'Mix-Notiz zu «Nachtschicht»',
    peekText:
      'Der Bass spielt dieselbe Figur zweimal. Beim ersten Durchgang liegt der Synthesizer eine Oktave darüber.',
    tiers: [
      {
        name: 'Freier Zugang',
        price: 'Kostenlos',
        benefit: 'Öffentliche Studio-Notizen und kurze Hörproben.',
        title: 'Die erste Nacht im neuen Studio',
        body: 'Das Fenster geht zum Gleis raus. Auf der ersten Aufnahme hört man noch die letzte S-Bahn. Ich lasse sie drin. Unter «Nachtschicht» findest du zehn Sekunden aus der ersten Session.',
      },
      {
        name: 'Studio-Pass',
        price: 'CHF 6 / Monat',
        benefit: 'Hörproben, Mix-Notizen und Abstimmungen zur nächsten Version.',
        title: 'Nachtschicht · Mix-Notiz',
        body: 'Der Bass spielt dieselbe Figur zweimal. Beim ersten Durchgang liegt der Synthesizer eine Oktave darüber. Erst beim zweiten darf er in die tiefen Töne rutschen. Hör darauf, wie sich das Gewicht der Figur verschiebt.',
      },
    ],
  },
};

const en: ExampleContent = {
  profiles: {
    mira: {
      ...deCH.profiles.mira,
      category: 'Music',
      city: 'Zurich',
      alt: 'Mira with closed eyes and headphones in front of an orange studio wall.',
      summary: 'Electronic music between the night bus and the studio.',
      intro:
        'I collect sounds on my way home and build tracks from them. Here you can hear where an idea comes from before it ends up on a record.',
      post: 'How a tram became a bass line',
      excerpt:
        'At Bellevue, the last curve of line 11 squeals in a surprisingly clean tone. I dropped the recording two octaves. The rumble underneath stayed in. Only when I muted the kick again did the piece sound like the night it was made in.',
      member: 'Studio notes, early demos and the stories behind my samples.',
    },
    yuna: {
      ...deCH.profiles.yuna,
      category: 'Photography',
      alt: 'A photographer with an analogue camera between concrete facades.',
      summary: 'City stories on 35 mm film.',
      intro:
        'I am interested in the minutes when a city pauses for a moment. I shoot on film and also show the pictures here that never make it into a series.',
      post: 'Three minutes on the corner',
      excerpt:
        'The first picture shows only concrete. In the second, a hand passes through the bottom edge. In the third, the shadow of a bicycle hits the joint of the facade exactly. I could have walked on after the first. The other two are the reason I stayed.',
      member: 'Contact sheets, picture reviews and glimpses into the darkroom.',
    },
    kobalt: {
      ...deCH.profiles.kobalt,
      category: 'Art',
      alt: 'A hand pulls cobalt blue ink across a screen print with a squeegee.',
      summary: 'Screen printing, colour trials and dirty hands.',
      intro:
        'In our Bern workshop we print small editions by hand. Here we show what happens between the first colour sample and the finished sheet.',
      post: 'Why we keep the misprint',
      excerpt:
        'On the second pass the paper slipped by three millimetres. Suddenly there was a light stripe next to the blue. We carried it into the next drawing. The whole new edition now has this small pause between the colours.',
      member: 'Workshop letters, colour recipes and a first look at new editions.',
    },
    zimmer: {
      ...deCH.profiles.zimmer,
      category: 'Podcasts',
      alt: 'Two podcasters in conversation in front of a studio microphone.',
      summary: 'Long conversations about music and the life after.',
      intro:
        'We are Joris and Finn. After the last question our microphone often keeps running. This is where the after-talks and the notes on our episodes end up.',
      post: 'The question about the last song',
      excerpt:
        'Our guest thought for a whole minute about which song should play after a concert in an empty hall. Usually we cut pauses like that. This time we left it in. The answer was a song his sister had taped for him as a child.',
      member: 'After-talks, listener questions and the music for every episode.',
    },
  },
  stories: [
    {
      profile: 'zimmer',
      lines: ['Where', 'conversations', 'go on.'],
      description: 'talks about what comes after the last question.',
      frame: {
        ...FRAMES.zimmer,
        alt: 'Two podcast hosts talking in a wood-panelled studio.',
      },
    },
    {
      profile: 'mira',
      lines: ['How', 'the city', 'sounds.'],
      description: 'turns the noise of the city into electronic music.',
      frame: {
        ...FRAMES.mira,
        alt: 'Mira with closed eyes and headphones in front of an orange studio wall.',
      },
    },
    {
      profile: 'yuna',
      lines: ['A', 'different', 'view.'],
      description: 'looks for the right moment on the streets of Basel.',
      frame: {
        ...FRAMES.yuna,
        alt: 'A photographer with an analogue camera between concrete facades.',
      },
    },
    {
      profile: 'kobalt',
      lines: ['When', 'colour', 'takes shape.'],
      description: 'pulls every new edition by hand.',
      frame: {
        ...FRAMES.kobalt,
        alt: 'A hand pulls cobalt blue ink across a screen print with a squeegee.',
      },
    },
  ],
  portraits: deCH.portraits,
  club: {
    ...deCH.club,
    label: 'Mira Vale’s listening club',
    studio: 'From the studio in Zurich',
    track: 'Night Shift',
    trackNote: 'Rough mix, 10 seconds',
    audioLabel: 'Night Shift – ten-second preview',
    memberAudioLabel: 'Play Night Shift',
    lede: 'Before Mira finishes a mix, she plays it to her listening club. Listen to the loop and decide which track gets more room in the next mix.',
    vote: { question: 'Which track should come forward?', choices: ['Bass', 'Synthesizer'] },
  },
  pass: {
    lede: 'This is what Mira’s membership could look like. Switch the tier and see what opens up behind the frosted glass.',
    club: 'Listening club',
    peekTitle: 'Mix note on “Night Shift”',
    peekText:
      'The bass plays the same figure twice. On the first pass the synthesizer sits an octave above it.',
    tiers: [
      {
        name: 'Free access',
        price: 'Free',
        benefit: 'Public studio notes and short previews.',
        title: 'The first night in the new studio',
        body: 'The window faces the tracks. On the first recording you can still hear the last train. I am leaving it in. Under “Night Shift” you will find ten seconds from the first session.',
      },
      {
        name: 'Studio pass',
        price: 'CHF 6 / month',
        benefit: 'Previews, mix notes and votes on the next version.',
        title: 'Night Shift · mix note',
        body: 'The bass plays the same figure twice. On the first pass the synthesizer sits an octave above it. Only on the second may it slide into the low notes. Listen to how the weight of the figure shifts.',
      },
    ],
  },
};

const CONTENT: Readonly<Record<Locale, ExampleContent>> = { 'de-CH': deCH, en };

export function examplesFor(locale: Locale): ExampleContent {
  return CONTENT[locale];
}
