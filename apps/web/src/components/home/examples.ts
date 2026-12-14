import type { Locale } from '@aera/i18n';

/**
 * The example profiles of the start page (F-01): editorial content kept in
 * this one file, not in the database. The people, their work and their prices
 * are made up, and the page marks every place they appear as «Beispiel» until
 * real creators stand there with their consent. Their pictures and short
 * films are generated (F-83) and lie under /beispiele. Real creators appear
 * only in the discovery feed.
 */

export type ExampleId = 'mira' | 'yuna' | 'kobalt' | 'zimmer';

/** A short silent loop with the still it starts and ends on. */
export interface ExampleFilm {
  readonly poster: string;
  readonly video: string;
  /** The same loop for narrow screens. */
  readonly videoSmall: string;
  /** Which part of the picture a narrow window shows. */
  readonly position: string;
}

export interface ExampleProfile {
  readonly id: ExampleId;
  readonly name: string;
  readonly category: string;
  readonly city: string;
  /** The landscape photo (4:3) the profile opens with. */
  readonly photo: string;
  readonly alt: string;
  readonly film: ExampleFilm;
  readonly intro: string;
  readonly post: string;
  readonly excerpt: string;
  readonly member: string;
}

export type WayId = 'membership' | 'post' | 'tip' | 'message' | 'product';

export const WAY_IDS: readonly WayId[] = ['membership', 'post', 'tip', 'message', 'product'];

/** What one way of being paid could look like on an example profile. */
export interface ExampleWay {
  readonly profile: ExampleId;
  readonly image: string;
  readonly alt: string;
  /** The offer and its price, e.g. «Studio-Pass, CHF 6 im Monat». */
  readonly offer: string;
}

export interface ExampleContent {
  readonly profiles: Readonly<Record<ExampleId, ExampleProfile>>;
  /** The four films of the hero, in the order of the wordmark's bars. */
  readonly bars: readonly ExampleId[];
  readonly ways: Readonly<Record<WayId, ExampleWay>>;
  /** The locked post of the frosted-glass scene. */
  readonly locked: {
    readonly profile: ExampleId;
    readonly title: string;
    readonly excerpt: string;
    readonly price: string;
    readonly image: string;
    /** Its own small, blurred file: what a fan without access is sent. */
    readonly frosted: string;
    readonly film: Pick<ExampleFilm, 'video' | 'videoSmall'>;
  };
  readonly fan: { readonly image: string; readonly alt: string };
}

const FILES = '/beispiele';

function film(name: string, position: string): ExampleFilm {
  return {
    poster: `${FILES}/${name}-hoch.jpg`,
    video: `${FILES}/${name}.mp4`,
    videoSmall: `${FILES}/${name}-klein.mp4`,
    position,
  };
}

const PHOTOS: Readonly<Record<ExampleId, string>> = {
  mira: `${FILES}/mira-vale.jpg`,
  yuna: `${FILES}/yuna-park.jpg`,
  kobalt: `${FILES}/atelier-kobalt.jpg`,
  zimmer: `${FILES}/zimmerlautstaerke.jpg`,
};

const FILMS: Readonly<Record<ExampleId, ExampleFilm>> = {
  mira: film('mira-vale', '42% 50%'),
  yuna: film('yuna-park', '50% 50%'),
  kobalt: film('atelier-kobalt', '58% 62%'),
  zimmer: film('zimmerlautstaerke', '62% 42%'),
};

const WAY_IMAGES: Readonly<Record<WayId, string>> = {
  membership: `${FILES}/weg-mitgliedschaft.jpg`,
  post: `${FILES}/weg-beitrag.jpg`,
  tip: `${FILES}/weg-trinkgeld.jpg`,
  message: `${FILES}/weg-nachricht.jpg`,
  product: `${FILES}/weg-produkt.jpg`,
};

const LOCKED_FILES = {
  image: `${FILES}/kontaktbogen.jpg`,
  frosted: `${FILES}/kontaktbogen-milchglas.jpg`,
  film: { video: `${FILES}/kontaktbogen.mp4`, videoSmall: `${FILES}/kontaktbogen-klein.mp4` },
} as const;

const FAN_IMAGE = `${FILES}/fan-tram.jpg`;

const deCH: ExampleContent = {
  profiles: {
    mira: {
      id: 'mira',
      name: 'Mira Vale',
      category: 'Musik',
      city: 'Zürich',
      photo: PHOTOS.mira,
      alt: 'Mira sitzt mit Kopfhörern und geschlossenen Augen am Synthesizer, über ihr leuchtet eine Wandlampe.',
      film: FILMS.mira,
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
      alt: 'Yuna hält eine analoge Kamera vors Auge, hinter ihr ein Hof zwischen Betonfassaden.',
      film: FILMS.yuna,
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
      alt: 'Zwei Hände ziehen kobaltblaue Farbe mit einer Rakel über ein Sieb.',
      film: FILMS.kobalt,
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
      alt: 'Zwei Podcaster lachen an einem Holztisch vor ihren Mikrofonen.',
      film: FILMS.zimmer,
      intro:
        'Wir sind Joris und Finn. Nach der letzten Frage läuft unser Mikrofon oft noch weiter. Hier landen die Nachgespräche und die Notizen zu unseren Folgen.',
      post: 'Die Frage nach dem letzten Song',
      excerpt:
        'Unser Gast hat eine ganze Minute überlegt, welcher Song nach einem Konzert im leeren Saal laufen sollte. Normalerweise kürzen wir solche Pausen. Diesmal haben wir sie stehen lassen. Die Antwort war ein Lied, das seine Schwester ihm als Kind auf Kassette aufgenommen hatte.',
      member: 'Nachgespräche, Hörerfragen und die Musikauswahl zu jeder Folge.',
    },
  },
  bars: ['kobalt', 'mira', 'yuna', 'zimmer'],
  ways: {
    membership: {
      profile: 'mira',
      image: WAY_IMAGES.membership,
      alt: 'Mira lächelt in ihrem Studio, die Kopfhörer um den Hals, eine Hand auf dem Keyboard.',
      offer: 'Studio-Pass, CHF 6 im Monat',
    },
    post: {
      profile: 'yuna',
      image: WAY_IMAGES.post,
      alt: 'Der Schatten eines Fahrrads fällt auf eine Betonwand, genau auf die Fuge.',
      offer: '«Drei Minuten an der Ecke», CHF 2',
    },
    tip: {
      profile: 'zimmer',
      image: WAY_IMAGES.tip,
      alt: 'Zwei Mikrofone, Kaffeetassen und Kopfhörer auf einem Holztisch.',
      offer: 'CHF 5 und ein Danke nach der Folge',
    },
    message: {
      profile: 'kobalt',
      image: WAY_IMAGES.message,
      alt: 'Farbgläser in Blau, Lachs und Grün neben frisch bedruckten Blättern auf dem Werkstatttisch.',
      offer: 'Eine Frage zum Farbrezept, CHF 5',
    },
    product: {
      profile: 'mira',
      image: WAY_IMAGES.product,
      alt: 'Ein Aufnahmegerät mit Kopfhörern liegt nachts auf einem Tramsitz.',
      offer: 'Sample-Paket «Nachtbus», CHF 12',
    },
  },
  locked: {
    profile: 'yuna',
    title: 'Kontaktbogen: Drei Minuten an der Ecke',
    excerpt: 'Alle Bilder der Rolle, mit meinen Markierungen und den zwei, die ich verworfen habe.',
    price: 'CHF 2',
    ...LOCKED_FILES,
  },
  fan: {
    image: FAN_IMAGE,
    alt: 'Eine Frau sitzt abends im Tram, hört über Kopfhörer zu und lächelt auf ihr Handy.',
  },
};

const en: ExampleContent = {
  profiles: {
    mira: {
      ...deCH.profiles.mira,
      category: 'Music',
      city: 'Zurich',
      alt: 'Mira sits at her synthesizer with headphones on and her eyes closed, a wall lamp glowing above her.',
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
      alt: 'Yuna raises an analogue camera to her eye, a courtyard between concrete facades behind her.',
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
      alt: 'Two hands pull cobalt blue ink across a screen with a squeegee.',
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
      alt: 'Two podcasters laugh at a wooden table in front of their microphones.',
      intro:
        'We are Joris and Finn. After the last question our microphone often keeps running. This is where the after-talks and the notes on our episodes end up.',
      post: 'The question about the last song',
      excerpt:
        'Our guest thought for a whole minute about which song should play after a concert in an empty hall. Usually we cut pauses like that. This time we left it in. The answer was a song his sister had taped for him as a child.',
      member: 'After-talks, listener questions and the music for every episode.',
    },
  },
  bars: deCH.bars,
  ways: {
    membership: {
      ...deCH.ways.membership,
      alt: 'Mira smiles in her studio, headphones around her neck, one hand on the keyboard.',
      offer: 'Studio pass, CHF 6 a month',
    },
    post: {
      ...deCH.ways.post,
      alt: 'The shadow of a bicycle falls on a concrete wall, right on the joint.',
      offer: '“Three minutes on the corner”, CHF 2',
    },
    tip: {
      ...deCH.ways.tip,
      alt: 'Two microphones, coffee mugs and headphones on a wooden table.',
      offer: 'CHF 5 and a thank-you after the episode',
    },
    message: {
      ...deCH.ways.message,
      alt: 'Jars of blue, salmon and green ink next to freshly printed sheets on the workshop table.',
      offer: 'A question about the ink recipe, CHF 5',
    },
    product: {
      ...deCH.ways.product,
      alt: 'A field recorder with headphones lies on a tram seat at night.',
      offer: 'Sample pack “Night Bus”, CHF 12',
    },
  },
  locked: {
    ...deCH.locked,
    title: 'Contact sheet: Three minutes on the corner',
    excerpt: 'Every frame of the roll, with my marks and the two I threw out.',
  },
  fan: {
    ...deCH.fan,
    alt: 'A woman sits on a tram in the evening, listening on earphones and smiling at her phone.',
  },
};

const CONTENT: Readonly<Record<Locale, ExampleContent>> = { 'de-CH': deCH, en };

export function examplesFor(locale: Locale): ExampleContent {
  return CONTENT[locale];
}
