import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import {
  createPrismaClient,
  databaseFromClient,
  setPostRules,
  type Database,
  type PrismaClient,
} from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { MEASUREMENT_CONSENT_VERSION, type CreatorType, type PostRule } from '@aera/domain';
import { excerptOf, PREVIEW_EXCERPT_MAX } from '../src/discover.js';
import { createTestApp, type TestApp } from './helpers.js';
import { ANONYMOUS, as, signIn, type Identity } from './sign-in.js';

/**
 * The discovery feed through the API (BAUPLAN section 13, F-02, F-29): who
 * is listed, in which order, what a card and a preview show, the watch
 * list, and the person's choice about the recommendation. Without consent
 * nothing about the person is kept and the order is the same for everyone.
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let test: TestApp;
const clock = new Date('2026-12-12T12:00:00.000Z');
const at = (offset: number) => new Date(clock.getTime() + offset);

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  test = await createTestApp(
    { rateLimitPerMinute: 5000, logLevel: 'warn' },
    { db, pool: new pg.Pool({ connectionString: testDb.url, max: 2 }), now: () => clock },
  );
  await test.app.ready();
});

afterAll(async () => {
  await test.close();
  await client.$disconnect();
  await testDb.drop();
});

let counter = 0;
const unique = (prefix: string) => `${prefix}${(counter++).toString(36)}${Date.now().toString(36)}`;
let people = 0;
const nextAddress = () => {
  people += 1;
  return `198.18.${Math.floor(people / 250)}.${(people % 250) + 1}`;
};

interface Card {
  creatorId: string;
  address: string;
  name: string;
  tagline: string;
  city: string;
  types: string[];
  avatar: { id: string } | null;
  cover: { id: string } | null;
}

interface Feed {
  cards: Card[];
  next: number | null;
  total: number;
  personal: boolean;
  saved: string[];
}

interface Profile extends Card {
  about: string;
  newestPost: {
    id: string;
    kind: string;
    title: string;
    excerpt: string;
    publishedAt: string;
  } | null;
  saved: boolean;
}

type Method = 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

function send(who: Identity, method: Method, url: string, payload?: object) {
  return test.app.inject(as(who, { method, url, ...(payload ? { payload } : {}) }));
}

async function ok<T>(who: Identity, method: Method, url: string, payload?: object): Promise<T> {
  const response = await send(who, method, url, payload);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<T>();
}

async function person(options: { consent?: boolean } = {}): Promise<Identity & { userId: string }> {
  const email = `${unique('fan')}@example.test`;
  const who = await signIn(test, email, { remoteAddress: nextAddress() });
  const user = await client.user.findUniqueOrThrow({ where: { email } });
  if (options.consent) {
    await db.onboarding.setMeasurementConsent(user.id, {
      version: MEASUREMENT_CONSENT_VERSION,
      at: at(-DAY),
    });
  }
  return { ...who, userId: user.id };
}

interface PageOptions {
  readonly tagline?: string;
  readonly city?: string;
  readonly about?: string;
  readonly types?: CreatorType[];
  readonly live?: boolean;
  readonly discoverable?: boolean;
  readonly birthDate?: string;
  readonly publishedAt?: Date;
}

/** A creator with its owner and page, live and listed unless told otherwise. */
async function page(name: string, options: PageOptions = {}) {
  const owner = await client.user.create({
    data: {
      email: `${unique('owner')}@example.test`,
      birthDate: new Date(`${options.birthDate ?? '1990-05-01'}T00:00:00Z`),
    },
  });
  const slug = unique('seite');
  const row = await client.creator.create({
    data: {
      slug,
      types: options.types ?? ['music'],
      members: { create: { userId: owner.id, role: 'owner' } },
    },
  });
  const tenant = db.forCreator(row.id);
  await tenant.page.create({
    data: {
      creatorId: row.id,
      name,
      tagline: options.tagline ?? '',
      city: options.city ?? '',
      about: options.about ?? '',
      discoverable: options.discoverable ?? true,
      publishedAt: options.live === false ? null : (options.publishedAt ?? at(-30 * DAY)),
    },
  });
  return { creatorId: row.id, slug, ownerId: owner.id, tenant, name };
}

type Scene = Awaited<ReturnType<typeof page>>;

const PUBLIC: PostRule[] = [{ kind: 'public', tierIds: [], availableFrom: null }];
const MEMBERS: PostRule[] = [{ kind: 'members', tierIds: [], availableFrom: null }];

async function post(
  scene: Scene,
  title: string,
  rules: PostRule[],
  publishedAt: Date,
  body: { freeBody?: string; lockedBody?: string } = {},
) {
  const row = await scene.tenant.post.create({
    data: {
      creatorId: scene.creatorId,
      title,
      kind: 'text',
      status: 'published',
      publishedAt,
      ...body,
    },
  });
  await setPostRules(scene.tenant, scene.creatorId, row.id, rules, clock);
  return row;
}

async function moderator() {
  return client.user.create({
    data: { email: `${unique('mod')}@example.test`, platformRole: 'moderator' },
  });
}

async function lockPost(scene: Scene, postId: string) {
  const result = await db.moderation.lock({
    target: { type: 'post', creatorId: scene.creatorId, id: postId },
    reason: 'Verstösst gegen die Regeln der Plattform.',
    actorUserId: (await moderator()).id,
    now: at(-HOUR),
  });
  expect(result.status).toBe('done');
}

async function lockPage(scene: Scene) {
  const result = await db.moderation.lock({
    target: { type: 'page', creatorId: scene.creatorId, id: scene.creatorId },
    reason: 'Verstösst gegen die Regeln der Plattform.',
    actorUserId: (await moderator()).id,
    now: at(-HOUR),
  });
  expect(result.status).toBe('done');
}

async function member(userId: string, scene: Scene) {
  const tier = await scene.tenant.tier.create({
    data: { creatorId: scene.creatorId, kind: 'paid', name: 'Gold', position: 1 },
  });
  await client.entitlement.create({
    data: {
      userId,
      creatorId: scene.creatorId,
      resourceType: 'tier',
      resourceId: tier.id,
      sourceType: 'manual',
      startsAt: at(-DAY),
    },
  });
}

const feedOf = (who: Identity, query: string) => ok<Feed>(who, 'GET', `/v1/discover?${query}`);
const names = (feed: Feed) => feed.cards.map((card) => card.name);

describe('which pages the feed lists', () => {
  it('lists live pages of adults, and nothing locked, opted out or a draft', async () => {
    const token = unique('liste');
    const listed = await page(`Gelistet ${token}`, { city: 'Bern', tagline: 'Lieder' });
    await page(`Entwurf ${token}`, { live: false });
    await page(`Ausgetragen ${token}`, { discoverable: false });
    await page(`Jung ${token}`, { birthDate: '2010-03-01' });
    const locked = await page(`Gesperrt ${token}`);
    await lockPage(locked);

    const response = await send(ANONYMOUS, 'GET', `/v1/discover?q=${token}`);
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('private, no-store');
    // The raw answer holds nothing of the pages that are not listed.
    for (const hidden of ['Entwurf', 'Ausgetragen', 'Jung', 'Gesperrt', locked.creatorId]) {
      expect(response.body).not.toContain(hidden);
    }
    const feed = response.json<Feed>();
    expect(feed).toEqual({
      cards: [
        {
          creatorId: listed.creatorId,
          address: listed.slug,
          name: listed.name,
          tagline: 'Lieder',
          city: 'Bern',
          types: ['music'],
          avatar: null,
          cover: null,
        },
      ],
      next: null,
      total: 1,
      personal: false,
      saved: [],
    });
    expect((await send(ANONYMOUS, 'HEAD', `/v1/discover?q=${token}`)).statusCode).toBe(200);
  });

  it('orders by the newest public post, then by going live', async () => {
    const token = unique('folge');
    const quiet = await page(`Still ${token}`, { publishedAt: at(-2 * DAY) });
    const older = await page(`Älter ${token}`, { publishedAt: at(-1 * DAY) });
    const active = await page(`Aktiv ${token}`);
    const members = await page(`Mitglieder ${token}`);
    await post(active, 'Öffentlich', PUBLIC, at(-3 * HOUR));
    // A post for members only does not count as activity in the feed.
    await post(members, 'Nur Mitglieder', MEMBERS, at(-HOUR));
    await post(members, 'Alt und öffentlich', PUBLIC, at(-10 * DAY));

    const feed = await feedOf(ANONYMOUS, `q=${token}`);
    expect(names(feed)).toEqual([active.name, members.name, older.name, quiet.name]);
  });

  it('pages through the feed', async () => {
    const token = unique('blatt');
    for (let index = 0; index < 5; index += 1) {
      await page(`Seite ${index} ${token}`, { publishedAt: at(-(index + 1) * DAY) });
    }
    const first = await feedOf(ANONYMOUS, `q=${token}&limit=2`);
    expect(first.cards).toHaveLength(2);
    expect(first).toMatchObject({ next: 2, total: 5 });
    const last = await feedOf(ANONYMOUS, `q=${token}&limit=2&offset=4`);
    expect(names(last)).toEqual([`Seite 4 ${token}`]);
    expect(last.next).toBeNull();
    const beyond = await feedOf(ANONYMOUS, `q=${token}&offset=40`);
    expect(beyond).toMatchObject({ cards: [], next: null, total: 5 });

    expect((await send(ANONYMOUS, 'GET', '/v1/discover?limit=49')).statusCode).toBe(400);
    expect((await send(ANONYMOUS, 'GET', '/v1/discover?offset=-1')).statusCode).toBe(400);
    expect((await send(ANONYMOUS, 'GET', `/v1/discover?q=${'x'.repeat(101)}`)).statusCode).toBe(
      400,
    );
  });

  it('searches name, description, place and the name of the category', async () => {
    const token = unique('suche');
    const byName = await page(`Kanal ${token}`, { types: ['art'] });
    const byTagline = await page('Mira', { tagline: `Töne ${token}`, types: ['art'] });
    const byCity = await page('Nora', { city: `Ort${token}`, types: ['art'] });
    const music = await page(`Klang ${unique('x')}`, { types: ['music'], tagline: token });

    expect(names(await feedOf(ANONYMOUS, `q=${token}`)).sort()).toEqual(
      [byName.name, byTagline.name, byCity.name, music.name].sort(),
    );
    expect(names(await feedOf(ANONYMOUS, `q=${token.toUpperCase()}`))).toHaveLength(4);
    // The category narrows; «other» is only under «all».
    expect(names(await feedOf(ANONYMOUS, `q=${token}&category=music`))).toEqual([music.name]);
    expect((await send(ANONYMOUS, 'GET', '/v1/discover?category=other')).statusCode).toBe(400);
    // The name of the category in either language finds its pages.
    for (const word of ['musik', 'MUSIC']) {
      const found = await feedOf(ANONYMOUS, `q=${word}&limit=48`);
      expect(found.cards.map((card) => card.creatorId)).toContain(music.creatorId);
      expect(found.cards.map((card) => card.creatorId)).not.toContain(byName.creatorId);
    }
    // Wildcards are text.
    expect((await feedOf(ANONYMOUS, `q=${encodeURIComponent('%')}${token}`)).total).toBe(0);
  });
});

describe('the profile preview', () => {
  it('shows the card, «Über mich» and the newest post a guest may read', async () => {
    const scene = await page(`Vorschau ${unique('v')}`, { about: 'Ich spiele Geige.' });
    const open = await post(scene, 'Offen für alle', PUBLIC, at(-5 * HOUR), {
      // The marks (§31 part 3c) do not reach the card.
      freeBody: 'Der **Bogen** ist [neu](https://geige.ch).\n\nDie Saiten  noch nicht.',
      lockedBody: 'Unter der Marke',
    });
    await post(scene, 'Nur für Mitglieder', MEMBERS, at(-2 * HOUR));
    const newest = await post(scene, 'Neu und offen', PUBLIC, at(-HOUR));
    await lockPost(scene, newest.id);
    // A scheduled post that is not due is not there yet.
    await scene.tenant.post.create({
      data: {
        creatorId: scene.creatorId,
        title: 'Später',
        kind: 'text',
        status: 'scheduled',
        publishAt: at(DAY),
        publishedAt: at(DAY),
      },
    });

    const response = await send(ANONYMOUS, 'GET', `/v1/discover/profiles/${scene.slug}`);
    expect(response.statusCode).toBe(200);
    for (const hidden of ['Nur für Mitglieder', 'Neu und offen', 'Später', 'Unter der Marke']) {
      expect(response.body).not.toContain(hidden);
    }
    expect(response.json<Profile>()).toMatchObject({
      creatorId: scene.creatorId,
      address: scene.slug,
      about: 'Ich spiele Geige.',
      newestPost: {
        id: open.id,
        title: 'Offen für alle',
        kind: 'text',
        excerpt: 'Der Bogen ist neu. Die Saiten noch nicht.',
      },
      saved: false,
    });
    const upper = await ok<Profile>(
      ANONYMOUS,
      'GET',
      `/v1/discover/profiles/${scene.slug.toUpperCase()}`,
    );
    expect(upper.creatorId).toBe(scene.creatorId);
  });

  it('cuts a long excerpt at a word, with an ellipsis', () => {
    const word = 'Wort ';
    const long = word.repeat(100);
    const excerpt = excerptOf(long);
    expect([...excerpt].length).toBeLessThanOrEqual(PREVIEW_EXCERPT_MAX);
    expect(excerpt.endsWith('Wort…')).toBe(true);
    // Without a space near the end the cut falls inside the text.
    const solid = 'ä'.repeat(400);
    expect(excerptOf(solid)).toBe(`${'ä'.repeat(PREVIEW_EXCERPT_MAX - 1)}…`);
    expect(excerptOf('  kurz \n')).toBe('kurz');
  });

  it('has no post to show without an open one, and nothing for pages not listed', async () => {
    const quiet = await page(`Ruhig ${unique('r')}`);
    await post(quiet, 'Nur Mitglieder', MEMBERS, at(-HOUR));
    expect(
      (await ok<Profile>(ANONYMOUS, 'GET', `/v1/discover/profiles/${quiet.slug}`)).newestPost,
    ).toBeNull();

    const draft = await page(`Entwurf ${unique('e')}`, { live: false });
    const out = await page(`Draussen ${unique('d')}`, { discoverable: false });
    for (const scene of [draft, out]) {
      const response = await send(ANONYMOUS, 'GET', `/v1/discover/profiles/${scene.slug}`);
      expect(response.statusCode).toBe(404);
      expect(response.body).not.toContain(scene.name);
    }
    expect((await send(ANONYMOUS, 'GET', '/v1/discover/profiles/gibt-es-nicht')).statusCode).toBe(
      404,
    );
  });
});

describe('the watch list', () => {
  it('keeps listed pages for a person and shows them as saved', async () => {
    const token = unique('merk');
    const first = await page(`Erste ${token}`);
    const second = await page(`Zweite ${token}`);
    const draft = await page(`Entwurf ${token}`, { live: false });
    const fan = await person();

    expect((await send(fan, 'PUT', `/v1/me/watchlist/${first.creatorId}`)).statusCode).toBe(204);
    clockStep();
    expect((await send(fan, 'PUT', `/v1/me/watchlist/${second.creatorId}`)).statusCode).toBe(204);
    // Twice is fine.
    expect((await send(fan, 'PUT', `/v1/me/watchlist/${second.creatorId}`)).statusCode).toBe(204);
    expect((await send(fan, 'PUT', `/v1/me/watchlist/${draft.creatorId}`)).statusCode).toBe(404);
    expect((await send(fan, 'PUT', `/v1/me/watchlist/${randomUUID()}`)).statusCode).toBe(404);
    expect((await send(fan, 'PUT', '/v1/me/watchlist/kein-uuid')).statusCode).toBe(400);

    const list = await ok<{ cards: Card[] }>(fan, 'GET', '/v1/me/watchlist');
    expect(list.cards.map((card) => card.creatorId)).toEqual([second.creatorId, first.creatorId]);
    const feed = await feedOf(fan, `q=${token}`);
    expect(feed.saved.sort()).toEqual([first.creatorId, second.creatorId].sort());
    expect(feed.personal).toBe(false);
    const profile = await ok<Profile>(fan, 'GET', `/v1/discover/profiles/${first.slug}`);
    expect(profile.saved).toBe(true);

    // A page that leaves the feed leaves the list shown, and can still be taken off.
    await first.tenant.page.update({
      where: { creatorId: first.creatorId },
      data: { discoverable: false },
    });
    expect(
      (await ok<{ cards: Card[] }>(fan, 'GET', '/v1/me/watchlist')).cards.map(
        (card) => card.creatorId,
      ),
    ).toEqual([second.creatorId]);
    expect((await send(fan, 'DELETE', `/v1/me/watchlist/${first.creatorId}`)).statusCode).toBe(204);
    expect((await send(fan, 'DELETE', `/v1/me/watchlist/${first.creatorId}`)).statusCode).toBe(204);
    expect(await client.watchlistEntry.count({ where: { userId: fan.userId } })).toBe(1);

    // Only the person: without a session there is no list.
    expect((await send(ANONYMOUS, 'GET', '/v1/me/watchlist')).statusCode).toBe(401);
    expect((await send(ANONYMOUS, 'PUT', `/v1/me/watchlist/${second.creatorId}`)).statusCode).toBe(
      401,
    );
  });

  it('shows the cards of the list on the device and takes it over after signing in', async () => {
    const token = unique('geraet');
    const one = await page(`Eins ${token}`);
    const two = await page(`Zwei ${token}`);
    const gone = await page(`Weg ${token}`, { live: false });

    const cards = await ok<{ cards: Card[] }>(
      ANONYMOUS,
      'GET',
      `/v1/discover/cards?ids=${two.creatorId},${gone.creatorId},${one.creatorId},${two.creatorId}`,
    );
    expect(cards.cards.map((card) => card.creatorId)).toEqual([two.creatorId, one.creatorId]);
    expect((await send(ANONYMOUS, 'GET', '/v1/discover/cards?ids=nein')).statusCode).toBe(400);
    const tooMany = Array.from({ length: 101 }, () => randomUUID()).join(',');
    expect((await send(ANONYMOUS, 'GET', `/v1/discover/cards?ids=${tooMany}`)).statusCode).toBe(
      400,
    );
    expect(
      (await ok<{ cards: Card[] }>(ANONYMOUS, 'GET', '/v1/discover/cards?ids=')).cards,
    ).toEqual([]);

    const fan = await person();
    await send(fan, 'PUT', `/v1/me/watchlist/${one.creatorId}`);
    const merged = await ok<{ cards: Card[] }>(fan, 'POST', '/v1/me/watchlist/merge', {
      creatorIds: [one.creatorId, two.creatorId, gone.creatorId, randomUUID()],
    });
    expect(merged.cards.map((card) => card.creatorId).sort()).toEqual(
      [one.creatorId, two.creatorId].sort(),
    );
    expect(await client.watchlistEntry.count({ where: { userId: fan.userId } })).toBe(2);
    expect(
      (await ok<{ cards: Card[] }>(fan, 'POST', '/v1/me/watchlist/merge', { creatorIds: [] }))
        .cards,
    ).toHaveLength(2);
  });
});

describe('the personal recommendation', () => {
  it('keeps nothing and orders as for everyone without consent', async () => {
    const token = unique('ohne');
    const art = await page(`Kunst ${token}`, { types: ['art'] });
    const music = await page(`Musik ${token}`, { types: ['music'] });
    await post(art, 'Bild', PUBLIC, at(-HOUR));
    await post(music, 'Lied', PUBLIC, at(-2 * HOUR));
    const fan = await person();
    // A history that would change the order, if it were used.
    await send(fan, 'PUT', `/v1/me/watchlist/${music.creatorId}`);
    await member(fan.userId, music);

    expect(await ok(fan, 'GET', '/v1/me/recommendation')).toEqual({
      enabled: false,
      version: null,
    });
    expect(
      await ok(fan, 'POST', '/v1/me/recommendation/signals', {
        kind: 'profile',
        creatorId: music.creatorId,
      }),
    ).toEqual({ kept: false });
    expect(
      await ok(fan, 'POST', '/v1/me/recommendation/signals', {
        kind: 'category',
        category: 'music',
      }),
    ).toEqual({ kept: false });
    expect(await client.discoverySignal.count({ where: { userId: fan.userId } })).toBe(0);

    const mine = await feedOf(fan, `q=${token}`);
    const everyone = await feedOf(ANONYMOUS, `q=${token}`);
    expect(mine.personal).toBe(false);
    expect(names(mine)).toEqual(names(everyone));
    expect(names(mine)).toEqual([art.name, music.name]);
  });

  it('leans to what the person opened and chose, once switched on', async () => {
    const token = unique('mit');
    const art = await page(`Kunst ${token}`, { types: ['art'] });
    const music = await page(`Musik ${token}`, { types: ['music'] });
    const opened = await page(`Geöffnet ${unique('o')}`, { types: ['music'] });
    await post(art, 'Bild', PUBLIC, at(-HOUR));
    await post(music, 'Lied', PUBLIC, at(-5 * HOUR));
    const fan = await person();

    expect(await ok(fan, 'PUT', '/v1/me/recommendation', { enabled: true })).toEqual({
      enabled: true,
      version: MEASUREMENT_CONSENT_VERSION,
    });
    expect(await ok(fan, 'GET', '/v1/me/recommendation')).toEqual({
      enabled: true,
      version: MEASUREMENT_CONSENT_VERSION,
    });
    // Switching it on again keeps the time of the consent.
    const consentedAt = (await client.user.findUniqueOrThrow({ where: { id: fan.userId } }))
      .measurementConsentedAt;
    await ok(fan, 'PUT', '/v1/me/recommendation', { enabled: true });
    expect(
      (await client.user.findUniqueOrThrow({ where: { id: fan.userId } })).measurementConsentedAt,
    ).toEqual(consentedAt);

    for (let index = 0; index < 2; index += 1) {
      expect(
        await ok(fan, 'POST', '/v1/me/recommendation/signals', {
          kind: 'profile',
          creatorId: opened.creatorId,
        }),
      ).toEqual({ kept: true });
    }
    expect(
      await ok(fan, 'POST', '/v1/me/recommendation/signals', {
        kind: 'category',
        category: 'music',
      }),
    ).toEqual({ kept: true });
    // Pages outside the feed are not noted.
    const draft = await page(`Entwurf ${token}`, { live: false });
    expect(
      await ok(fan, 'POST', '/v1/me/recommendation/signals', {
        kind: 'profile',
        creatorId: draft.creatorId,
      }),
    ).toEqual({ kept: false });
    expect(await client.discoverySignal.count({ where: { userId: fan.userId } })).toBe(3);

    const mine = await feedOf(fan, `q=${token}`);
    expect(mine.personal).toBe(true);
    expect(names(mine)).toEqual([music.name, art.name]);
    expect(names(await feedOf(ANONYMOUS, `q=${token}`))).toEqual([art.name, music.name]);

    expect(await ok(fan, 'DELETE', '/v1/me/recommendation/history')).toEqual({ deleted: 3 });
    expect(names(await feedOf(fan, `q=${token}`))).toEqual([art.name, music.name]);
  });

  it('puts what people with the same choices chose before the rest, and the known last', async () => {
    const token = unique('auch');
    const known = await page(`Bekannt ${token}`, { types: ['community'] });
    const related = await page(`Verwandt ${token}`, { types: ['text'] });
    const fresh = await page(`Neu ${token}`, { types: ['knowledge'] });
    await post(known, 'A', PUBLIC, at(-HOUR));
    await post(fresh, 'B', PUBLIC, at(-2 * HOUR));
    await post(related, 'C', PUBLIC, at(-3 * HOUR));

    const other = await person({ consent: true });
    await send(other, 'PUT', `/v1/me/watchlist/${known.creatorId}`);
    await member(other.userId, related);
    // Someone without consent does not count.
    const silent = await person();
    await send(silent, 'PUT', `/v1/me/watchlist/${known.creatorId}`);
    await send(silent, 'PUT', `/v1/me/watchlist/${fresh.creatorId}`);

    const fan = await person({ consent: true });
    await send(fan, 'PUT', `/v1/me/watchlist/${known.creatorId}`);
    const mine = await feedOf(fan, `q=${token}`);
    expect(names(mine)).toEqual([related.name, fresh.name, known.name]);
    expect(mine.saved).toEqual([known.creatorId]);
  });

  it('leans to the categories of pages the person joined, also outside the result', async () => {
    const token = unique('beitritt');
    const narrow = unique('eng');
    const joined = await page(`Beigetreten ${token}`, { types: ['text'] });
    const otherKind = await page(`Andere Art ${token} ${narrow}`, { types: ['community'] });
    const sameKind = await page(`Gleiche Art ${token} ${narrow}`, { types: ['text'] });
    await post(joined, 'A', PUBLIC, at(-HOUR));
    await post(otherKind, 'B', PUBLIC, at(-2 * HOUR));
    await post(sameKind, 'C', PUBLIC, at(-3 * HOUR));

    // Without consent a membership changes nothing: «last active first».
    const plain = await person();
    await member(plain.userId, joined);
    expect(names(await feedOf(plain, `q=${token}`))).toEqual([
      joined.name,
      otherKind.name,
      sameKind.name,
    ]);

    const fan = await person({ consent: true });
    await member(fan.userId, joined);
    // The joined page follows the new ones, which lean to its category.
    expect(names(await feedOf(fan, `q=${token}`))).toEqual([
      sameKind.name,
      otherKind.name,
      joined.name,
    ]);
    // Narrowed so that the joined page is not in the result, its category still counts.
    const narrowed = await feedOf(fan, `q=${narrow}`);
    expect(names(narrowed)).toEqual([sameKind.name, otherKind.name]);
    expect(narrowed.personal).toBe(true);
  });

  it('forgets what it learned when switched off', async () => {
    const scene = await page(`Aus ${unique('aus')}`);
    const fan = await person({ consent: true });
    await ok(fan, 'POST', '/v1/me/recommendation/signals', {
      kind: 'profile',
      creatorId: scene.creatorId,
    });
    expect(await client.discoverySignal.count({ where: { userId: fan.userId } })).toBe(1);

    expect(await ok(fan, 'PUT', '/v1/me/recommendation', { enabled: false })).toEqual({
      enabled: false,
      version: null,
    });
    expect(await client.discoverySignal.count({ where: { userId: fan.userId } })).toBe(0);
    // Off again changes nothing, and nothing is noted any more.
    await ok(fan, 'PUT', '/v1/me/recommendation', { enabled: false });
    expect(
      await ok(fan, 'POST', '/v1/me/recommendation/signals', {
        kind: 'profile',
        creatorId: scene.creatorId,
      }),
    ).toEqual({ kept: false });
    const actions = await client.auditLog.findMany({
      where: { actorUserId: fan.userId, action: { startsWith: 'measurement.' } },
      select: { action: true },
      orderBy: { occurredAt: 'asc' },
    });
    expect(actions.map((entry) => entry.action)).toEqual([
      'measurement.consent_given',
      'measurement.consent_withdrawn',
    ]);
    expect((await send(ANONYMOUS, 'GET', '/v1/me/recommendation')).statusCode).toBe(401);
    expect(
      (
        await send(fan, 'POST', '/v1/me/recommendation/signals', {
          kind: 'category',
          category: 'nope',
        })
      ).statusCode,
    ).toBe(400);
  });
});

describe('the listing in the studio', () => {
  it('lets the team set the place and opt out of the feed', async () => {
    const email = `${unique('creator')}@example.test`;
    const who = await signIn(test, email, { remoteAddress: nextAddress() });
    const user = await client.user.findUniqueOrThrow({ where: { email } });
    await client.user.update({
      where: { id: user.id },
      data: { birthDate: new Date('1991-02-03T00:00:00Z') },
    });
    const token = unique('studio');
    const slug = unique('studio');
    const row = await client.creator.create({
      data: { slug, types: ['art'], members: { create: { userId: user.id, role: 'owner' } } },
    });
    await db.forCreator(row.id).page.create({
      data: { creatorId: row.id, name: `Atelier ${token}`, publishedAt: at(-DAY) },
    });

    const url = `/v1/creators/${row.id}/page`;
    const before = await ok<{ discovery: { listed: boolean; city: string } }>(who, 'GET', url);
    expect(before.discovery).toEqual({ listed: true, city: '' });

    const placed = await ok<{ discovery: { listed: boolean; city: string } }>(who, 'PATCH', url, {
      city: '  St. Gallen \n',
    });
    expect(placed.discovery).toEqual({ listed: true, city: 'St. Gallen' });
    expect((await feedOf(ANONYMOUS, `q=${token}`)).cards[0]?.city).toBe('St. Gallen');

    const long = await send(who, 'PATCH', url, { city: 'x'.repeat(61) });
    expect(long.statusCode).toBe(422);
    expect(long.json()).toMatchObject({ error: { code: 'city_too_long' } });

    const out = await ok<{ discovery: { listed: boolean } }>(who, 'PATCH', url, {
      discoverable: false,
    });
    expect(out.discovery.listed).toBe(false);
    expect((await feedOf(ANONYMOUS, `q=${token}`)).total).toBe(0);

    // Someone else cannot change it.
    const stranger = await person();
    expect((await send(stranger, 'PATCH', url, { discoverable: true })).statusCode).toBe(404);
  });
});

/** Saving one after the other gives distinct times; the clock is fixed. */
function clockStep() {
  clock.setTime(clock.getTime() + 1000);
}
