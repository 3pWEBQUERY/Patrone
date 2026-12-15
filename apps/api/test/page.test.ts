import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { createPrismaClient, databaseFromClient, type Database, type PrismaClient } from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { createTestApp, type TestApp } from './helpers.js';
import { ANONYMOUS, as, signIn, type Identity } from './sign-in.js';

/**
 * The page of a creator through the API (section 6): «Mein Bereich» reads
 * and changes it, and fans ask for it by its address. Every change has to
 * be there again when the page is read anew (MB-2).
 */

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let test: TestApp;

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  test = await createTestApp(
    {},
    { db, pool: new pg.Pool({ connectionString: testDb.url, max: 2 }) },
  );
  await test.app.ready();
});

afterAll(async () => {
  await test.close();
  await client.$disconnect();
  await testDb.drop();
});

let counter = 0;
const unique = (prefix: string) =>
  `${prefix}-${(counter++).toString(36)}-${Date.now().toString(36)}`;

interface Editor {
  creatorId: string;
  address: string;
  status: string;
  name: string;
  tagline: string;
  about: string;
  accentColor: string;
  avatar: { id: string; status: string } | null;
  cover: { id: string; status: string } | null;
  types: string[];
  sections: string[];
  currency: string;
  tiers: { id: string; name: string; prices: { currency: string; amount: number }[] }[];
  tips: { amounts: number[]; currency: string; tipSet: string | null };
  settings: { domain: string; pictureMaxBytes: number; currencies: string[] };
}

interface FanPage {
  creatorId: string;
  address: string;
  name: string;
  tagline: string;
  accentColor: string;
  avatar: { id: string } | null;
  cover: { id: string } | null;
  currency: string;
  sections: ({ kind: string } & Record<string, unknown>)[];
}

let people = 0;

/** A person who went through the onboarding with the given types and offer. */
async function creator(
  options: { types?: string[]; offer?: object } = {},
): Promise<{ who: Identity; creatorId: string; address: string }> {
  people += 1;
  const remoteAddress = `198.19.${Math.floor(people / 250)}.${(people % 250) + 1}`;
  const who = await signIn(test, `${unique('page')}@example.test`, { remoteAddress });
  const address = unique('seite');
  const put = async (path: string, payload: object) => {
    const response = await test.app.inject(
      as(who, { method: 'PUT', url: `/v1/onboarding/${path}`, payload }),
    );
    if (response.statusCode !== 200) {
      throw new Error(`${path} answered ${response.statusCode}: ${response.body}`);
    }
    return response.json<{ creator: { id: string } }>();
  };
  const opened = await put('name', {
    name: 'Mara Lindqvist',
    address,
    birthDate: { day: '2', month: '4', year: '1990' },
    measurementConsent: false,
    patreonMovePlanned: false,
  });
  await put('types', { types: options.types ?? ['music'] });
  await put('areas', { on: [], off: [] });
  await put('look', { accentColor: '#2c46b8', avatarId: null, coverId: null });
  await put('offer', options.offer ?? { kind: 'none' });
  return { who, creatorId: opened.creator.id, address };
}

function send(who: Identity, method: 'GET' | 'PATCH' | 'PUT', url: string, payload?: object) {
  return test.app.inject(as(who, { method, url, ...(payload ? { payload } : {}) }));
}

async function editor(who: Identity, creatorId: string): Promise<Editor> {
  const response = await send(who, 'GET', `/v1/creators/${creatorId}/page`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<Editor>();
}

async function change(
  who: Identity,
  creatorId: string,
  path: '' | '/sections' | '/tips',
  payload: object,
): Promise<Editor> {
  const response = await send(
    who,
    path === '' ? 'PATCH' : 'PUT',
    `/v1/creators/${creatorId}/page${path}`,
    payload,
  );
  expect(response.statusCode, response.body).toBe(200);
  return response.json<Editor>();
}

async function refused(
  who: Identity,
  creatorId: string,
  path: '' | '/sections' | '/tips',
  payload: object,
  code: string,
) {
  const response = await send(
    who,
    path === '' ? 'PATCH' : 'PUT',
    `/v1/creators/${creatorId}/page${path}`,
    payload,
  );
  expect(response.statusCode, response.body).toBe(422);
  expect(response.json()).toMatchObject({ error: { code } });
}

describe('the page in «Mein Bereich» (MB-1)', () => {
  it('opens as a draft with what the onboarding chose', async () => {
    const { who, creatorId, address } = await creator({
      types: ['music'],
      offer: { kind: 'tier', name: 'Studio-Pass', amount: 600, continue: true },
    });
    const page = await editor(who, creatorId);
    expect(page).toMatchObject({
      creatorId,
      address,
      status: 'draft',
      name: 'Mara Lindqvist',
      tagline: '',
      about: '',
      accentColor: '#2c46b8',
      avatar: null,
      cover: null,
      types: ['music'],
      // Music suggests posts, shop and tips; the tier switched on membership.
      sections: ['about', 'membership', 'posts', 'shop', 'tips'],
      currency: 'CHF',
      tips: { amounts: [300, 500, 1000], currency: 'CHF', tipSet: '3-5-10' },
      products: [],
      rates: null,
      settings: {
        domain: expect.any(String) as unknown,
        currencies: ['CHF', 'EUR', 'USD'],
      },
    });
    expect(page.tiers).toEqual([
      {
        id: expect.any(String) as unknown,
        kind: 'paid',
        name: 'Studio-Pass',
        benefits: [],
        seatLimit: null,
        prices: [{ currency: 'CHF', interval: 'month', amount: 600, converted: false }],
      },
    ]);
  });

  it('is there for the team only', async () => {
    const { creatorId } = await creator();
    const other = await creator();
    for (const who of [ANONYMOUS, other.who]) {
      const response = await send(who, 'GET', `/v1/creators/${creatorId}/page`);
      expect(response.statusCode).toBe(who === ANONYMOUS ? 401 : 404);
    }
  });
});

describe('editing on the page (MB-2)', () => {
  it('keeps name, description, «Über mich» and colour after reading anew', async () => {
    const { who, creatorId } = await creator();
    await change(who, creatorId, '', {
      name: '  Mira   Vale ',
      tagline: ' Elektronische Musik\n zwischen Nachtbus und Tonstudio. ',
    });
    await change(who, creatorId, '', { about: 'Erster Absatz.\r\n\r\nZweiter Absatz.' });
    await change(who, creatorId, '', { accentColor: '#C8553A' });
    const page = await editor(who, creatorId);
    expect(page).toMatchObject({
      name: 'Mira Vale',
      tagline: 'Elektronische Musik zwischen Nachtbus und Tonstudio.',
      about: 'Erster Absatz.\n\nZweiter Absatz.',
      accentColor: '#c8553a',
    });
  });

  it('empties the description again', async () => {
    const { who, creatorId } = await creator();
    await change(who, creatorId, '', { tagline: 'Etwas' });
    expect((await change(who, creatorId, '', { tagline: '   ' })).tagline).toBe('');
  });

  it('refuses what the template does not allow', async () => {
    const { who, creatorId } = await creator();
    await refused(who, creatorId, '', { name: 'M' }, 'name_too_short');
    await refused(who, creatorId, '', { name: '   ' }, 'name_missing');
    await refused(who, creatorId, '', { name: 'x'.repeat(61) }, 'name_too_long');
    await refused(who, creatorId, '', { tagline: 'x'.repeat(141) }, 'tagline_too_long');
    await refused(who, creatorId, '', { about: 'x'.repeat(1201) }, 'about_too_long');
    await refused(who, creatorId, '', { accentColor: 'rot' }, 'color_invalid');
    const empty = await send(who, 'PATCH', `/v1/creators/${creatorId}/page`, {});
    expect(empty.statusCode).toBe(400);
    expect((await editor(who, creatorId)).name).toBe('Mara Lindqvist');
  });

  it('takes the creator’s own pictures for their purpose only', async () => {
    const { who, creatorId } = await creator();
    const other = await creator();
    const picture = async (
      owner: string,
      purpose: 'avatar' | 'cover',
      status: 'processing' | 'rejected' = 'processing',
    ) => {
      const user = await client.creatorMember.findFirstOrThrow({ where: { creatorId: owner } });
      const media = await client.media.create({
        data: {
          creatorId: owner,
          uploadedBy: user.userId,
          purpose,
          fileName: `${purpose}.jpg`,
          declaredType: 'image/jpeg',
          byteSize: 2048n,
          uploadExpiresAt: new Date(Date.now() + 60_000),
        },
      });
      await client.media.update({ where: { id: media.id }, data: { status: 'processing' } });
      if (status === 'rejected') {
        await client.media.update({
          where: { id: media.id },
          data: { status: 'rejected', rejection: 'wrong_type', processedAt: new Date() },
        });
      }
      return media.id;
    };
    const avatarId = await picture(creatorId, 'avatar');
    const coverId = await picture(creatorId, 'cover');
    const page = await change(who, creatorId, '', { avatarId, coverId });
    expect(page.avatar).toEqual({ id: avatarId, status: 'processing' });
    expect(page.cover).toEqual({ id: coverId, status: 'processing' });

    await refused(who, creatorId, '', { avatarId: coverId }, 'picture_unavailable');
    await refused(
      who,
      creatorId,
      '',
      { coverId: await picture(other.creatorId, 'cover') },
      'picture_unavailable',
    );
    await refused(
      who,
      creatorId,
      '',
      { avatarId: await picture(creatorId, 'avatar', 'rejected') },
      'picture_unavailable',
    );

    const removed = await change(who, creatorId, '', { avatarId: null });
    expect(removed.avatar).toBeNull();
    expect(removed.cover).toEqual({ id: coverId, status: 'processing' });
  });

  it('refuses changes from outside the team and leaves the page alone', async () => {
    const { who, creatorId } = await creator();
    const other = await creator();
    for (const [path, payload] of [
      ['', { name: 'Übernommen' }],
      ['/sections', { sections: ['about'] }],
      ['/tips', { tipSet: '10-25-50' }],
    ] as const) {
      const response = await send(
        other.who,
        path === '' ? 'PATCH' : 'PUT',
        `/v1/creators/${creatorId}/page${path}`,
        payload,
      );
      expect(response.statusCode).toBe(404);
    }
    const page = await editor(who, creatorId);
    expect(page.name).toBe('Mara Lindqvist');
    expect(page.sections).toEqual(['about', 'posts', 'shop', 'tips']);
    expect(page.tips.tipSet).toBe('3-5-10');
  });
});

describe('sections: moving, hiding and adding (MB-2, S-3)', () => {
  it('keeps the order after reading anew', async () => {
    const { who, creatorId } = await creator();
    await change(who, creatorId, '/sections', { sections: ['tips', 'about', 'posts', 'shop'] });
    expect((await editor(who, creatorId)).sections).toEqual(['tips', 'about', 'posts', 'shop']);
  });

  it('hides a section by switching its area off, keeping its content', async () => {
    const { who, creatorId } = await creator({
      types: ['text'],
      offer: { kind: 'tier', name: 'Leserkreis', amount: 500, continue: true },
    });
    const hidden = await change(who, creatorId, '/sections', { sections: ['about', 'posts'] });
    expect(hidden.sections).toEqual(['about', 'posts']);
    expect(hidden.tiers).toHaveLength(1);
    const stored = await client.creator.findUniqueOrThrow({ where: { id: creatorId } });
    expect(stored.areasOff).toEqual(['membership']);

    // The onboarding sees the same areas.
    const state = await send(who, 'GET', '/v1/onboarding');
    expect(state.json<{ creator: { areasOn: string[] } }>().creator.areasOn).toEqual(['posts']);

    // Adding it again needs no choice: the type suggests it.
    const back = await change(who, creatorId, '/sections', {
      sections: ['about', 'membership', 'posts'],
    });
    expect(back.sections).toEqual(['about', 'membership', 'posts']);
    const after = await client.creator.findUniqueOrThrow({ where: { id: creatorId } });
    expect(after.areasOn).toEqual([]);
    expect(after.areasOff).toEqual([]);
  });

  it('adds a section the types do not suggest', async () => {
    const { who, creatorId } = await creator({ types: ['video'] });
    const added = await change(who, creatorId, '/sections', {
      sections: ['about', 'membership', 'posts', 'tips'],
    });
    expect(added.sections).toEqual(['about', 'membership', 'posts', 'tips']);
    const stored = await client.creator.findUniqueOrThrow({ where: { id: creatorId } });
    expect(stored.areasOn).toEqual(['tips']);
  });

  it('keeps «Über mich» and refuses courses, the forum and repeats', async () => {
    const { who, creatorId } = await creator();
    await refused(who, creatorId, '/sections', { sections: ['posts'] }, 'about_required');
    await refused(
      who,
      creatorId,
      '/sections',
      { sections: ['about', 'courses'] },
      'section_unavailable',
    );
    await refused(
      who,
      creatorId,
      '/sections',
      { sections: ['about', 'forum'] },
      'section_unavailable',
    );
    await refused(
      who,
      creatorId,
      '/sections',
      { sections: ['about', 'posts', 'posts'] },
      'sections_repeated',
    );
    const faq = await send(who, 'PUT', `/v1/creators/${creatorId}/page/sections`, {
      sections: ['about', 'faq'],
    });
    expect(faq.statusCode).toBe(400);
  });

  it('leaves the inbox and stream areas alone', async () => {
    const { who, creatorId } = await creator({ types: ['streamer', 'knowledge'] });
    const page = await change(who, creatorId, '/sections', { sections: ['about'] });
    expect(page.sections).toEqual(['about']);
    const state = await send(who, 'GET', '/v1/onboarding');
    expect(state.json<{ creator: { areasOn: string[] } }>().creator.areasOn).toEqual([
      'inbox',
      'stream',
    ]);
  });
});

describe('tips', () => {
  it('changes the amounts fans choose from', async () => {
    const { who, creatorId } = await creator();
    const page = await change(who, creatorId, '/tips', { tipSet: '10-25-50' });
    expect(page.tips).toEqual({ amounts: [1000, 2500, 5000], currency: 'CHF', tipSet: '10-25-50' });
    expect((await editor(who, creatorId)).tips.tipSet).toBe('10-25-50');
    const unknown = await send(who, 'PUT', `/v1/creators/${creatorId}/page/tips`, {
      tipSet: '1-2-3',
    });
    expect(unknown.statusCode).toBe(400);
  });
});

describe('the page as fans see it (S-1, V-5)', () => {
  it('shows a draft to its team only', async () => {
    const { who, address } = await creator();
    const other = await creator();
    expect((await send(who, 'GET', `/v1/pages/${address}`)).statusCode).toBe(200);
    expect((await send(who, 'GET', `/v1/pages/${address.toUpperCase()}`)).statusCode).toBe(200);
    for (const outsider of [ANONYMOUS, other.who]) {
      const response = await send(outsider, 'GET', `/v1/pages/${address}`);
      expect(response.statusCode).toBe(404);
      expect(response.body).not.toContain('Mara');
    }
    expect((await send(who, 'GET', '/v1/pages/gibt-es-nicht')).statusCode).toBe(404);
  });

  it('shows only sections with something to see, in the creator’s order', async () => {
    const { who, creatorId, address } = await creator({
      types: ['music'],
      offer: { kind: 'tier', name: 'Studio-Pass', amount: 600, continue: true },
    });
    await change(who, creatorId, '', { tagline: 'Elektronische Musik.' });
    await change(who, creatorId, '/sections', {
      sections: ['tips', 'membership', 'about', 'posts', 'shop'],
    });
    const response = await send(who, 'GET', `/v1/pages/${address}`);
    expect(response.headers['cache-control']).toBe('private, no-store');
    const page = response.json<FanPage>();
    expect(page).toMatchObject({
      creatorId,
      address,
      name: 'Mara Lindqvist',
      tagline: 'Elektronische Musik.',
      accentColor: '#2c46b8',
      avatar: null,
      cover: null,
    });
    // «Über mich» is empty, posts and shop have nothing yet.
    expect(page.sections).toEqual([
      {
        kind: 'tips',
        amounts: [300, 500, 1000],
        currency: 'CHF',
        currencies: ['CHF', 'EUR', 'USD'],
        messageMaxLength: 200,
      },
      {
        kind: 'membership',
        tiers: [
          {
            id: expect.any(String) as unknown,
            kind: 'paid',
            name: 'Studio-Pass',
            benefits: [],
            prices: [{ currency: 'CHF', interval: 'month', amount: 600 }],
            seatsLeft: null,
          },
        ],
        membership: null,
        twintMandate: false,
      },
    ]);
    expect(page.currency).toBe('CHF');

    await change(who, creatorId, '', { about: 'Hallo.' });
    const withAbout = (await send(who, 'GET', `/v1/pages/${address}`)).json<FanPage>();
    expect(withAbout.sections.map((section) => section.kind)).toEqual([
      'tips',
      'membership',
      'about',
    ]);
  });

  it('shows pictures only once they are checked', async () => {
    const { who, creatorId, address } = await creator();
    const user = await client.creatorMember.findFirstOrThrow({ where: { creatorId } });
    const media = await client.media.create({
      data: {
        creatorId,
        uploadedBy: user.userId,
        purpose: 'avatar',
        fileName: 'ich.jpg',
        declaredType: 'image/jpeg',
        byteSize: 2048n,
        uploadExpiresAt: new Date(Date.now() + 60_000),
      },
    });
    await client.media.update({ where: { id: media.id }, data: { status: 'processing' } });
    await change(who, creatorId, '', { avatarId: media.id });
    expect((await send(who, 'GET', `/v1/pages/${address}`)).json<FanPage>().avatar).toBeNull();
    await client.media.update({
      where: { id: media.id },
      data: {
        status: 'ready',
        contentType: 'image/jpeg',
        width: 400,
        height: 400,
        processedAt: new Date(),
        variants: [{ name: 's400', contentType: 'image/webp', byteSize: 512 }],
      },
    });
    expect((await send(who, 'GET', `/v1/pages/${address}`)).json<FanPage>().avatar).toEqual({
      id: media.id,
    });
  });
});
