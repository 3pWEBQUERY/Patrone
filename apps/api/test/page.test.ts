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
  // Every request after the sign-in comes from one address; the suite
  // sends more than the production limit per minute.
  test = await createTestApp(
    { rateLimitPerMinute: 5000 },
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
  logo: { id: string; status: string } | null;
  font: string;
  mode: string;
  types: string[];
  sections: string[];
  hiddenSections: string[];
  currency: string;
  tiers: { id: string; name: string; prices: { currency: string; amount: number }[] }[];
  tips: { amounts: number[]; currency: string; tipSet: string | null };
  faq: { id: string; question: string; answer: string }[];
  plan: string;
  madeWith: boolean;
  showMemberCount: boolean;
  figures: { memberCount: number | null; postCount: number; popularTierId: string | null };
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
  logo: { id: string } | null;
  font: string;
  mode: string;
  currency: string;
  madeWith: boolean;
  memberCount: number | null;
  postCount: number | null;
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

function send(
  who: Identity,
  method: 'GET' | 'PATCH' | 'PUT' | 'POST' | 'DELETE',
  url: string,
  payload?: object,
) {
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
        members: 0,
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
      purpose: 'avatar' | 'cover' | 'logo',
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

    // F-38: the logo is a picture of its own purpose.
    const logoId = await picture(creatorId, 'logo');
    const withLogo = await change(who, creatorId, '', { logoId });
    expect(withLogo.logo).toEqual({ id: logoId, status: 'processing' });
    expect((await editor(who, creatorId)).logo).toEqual({ id: logoId, status: 'processing' });
    await refused(who, creatorId, '', { logoId: coverId }, 'picture_unavailable');
    await refused(who, creatorId, '', { avatarId: logoId }, 'picture_unavailable');
    await refused(
      who,
      creatorId,
      '',
      { logoId: await picture(other.creatorId, 'logo') },
      'picture_unavailable',
    );
    expect((await change(who, creatorId, '', { logoId: null })).logo).toBeNull();
  });

  it('keeps font and light or dark, «Klar» and «Hell» at first (F-38)', async () => {
    const { who, creatorId, address } = await creator();
    const first = await editor(who, creatorId);
    expect({ font: first.font, mode: first.mode }).toEqual({ font: 'clear', mode: 'light' });
    const changed = await change(who, creatorId, '', { font: 'elegant', mode: 'dark' });
    expect({ font: changed.font, mode: changed.mode }).toEqual({ font: 'elegant', mode: 'dark' });
    // The colour stays as it was.
    expect(changed.accentColor).toBe('#2c46b8');
    const read = await editor(who, creatorId);
    expect({ font: read.font, mode: read.mode, color: read.accentColor }).toEqual({
      font: 'elegant',
      mode: 'dark',
      color: '#2c46b8',
    });
    const fan = (await send(who, 'GET', `/v1/pages/${address}`)).json<FanPage>();
    expect({ font: fan.font, mode: fan.mode }).toEqual({ font: 'elegant', mode: 'dark' });
    await change(who, creatorId, '', { mode: 'system', accentColor: '#C8553A' });
    expect(await editor(who, creatorId)).toMatchObject({
      font: 'elegant',
      mode: 'system',
      accentColor: '#c8553a',
    });
    for (const payload of [{ font: 'comic' }, { mode: 'dim' }]) {
      const response = await send(who, 'PATCH', `/v1/creators/${creatorId}/page`, payload);
      expect(response.statusCode).toBe(400);
    }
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

  it('hides a section from fans with its area and content, and shows it again (F-91)', async () => {
    const { who, creatorId, address } = await creator({
      types: ['music'],
      offer: { kind: 'tier', name: 'Leserkreis', amount: 500, continue: true },
    });
    const before = await editor(who, creatorId);
    expect(before.hiddenSections).toEqual([]);
    const kinds = async () =>
      (await send(who, 'GET', `/v1/pages/${address}`)).json<FanPage>().sections.map((s) => s.kind);
    expect(await kinds()).toContain('membership');

    // Hidden: still on the page for the team, in its place, with its area on.
    const hidden = await change(who, creatorId, '/sections', {
      sections: before.sections,
      hidden: ['membership'],
    });
    expect(hidden.sections).toEqual(before.sections);
    expect(hidden.hiddenSections).toEqual(['membership']);
    expect(hidden.tiers).toHaveLength(1);
    const stored = await client.creator.findUniqueOrThrow({ where: { id: creatorId } });
    expect(stored.areasOff).toEqual([]);
    // Fans do not get it, not even its tier's name.
    expect(await kinds()).not.toContain('membership');
    expect((await send(who, 'GET', `/v1/pages/${address}`)).body).not.toContain('Leserkreis');

    // Moving the sections without saying what is hidden keeps it hidden.
    const moved = await change(who, creatorId, '/sections', {
      sections: [...before.sections].reverse(),
    });
    expect(moved.hiddenSections).toEqual(['membership']);

    // Taken off the page, it is no longer hidden; back on, fans see it.
    const off = await change(who, creatorId, '/sections', {
      sections: before.sections.filter((section) => section !== 'membership'),
    });
    expect(off.hiddenSections).toEqual([]);
    const shown = await change(who, creatorId, '/sections', {
      sections: before.sections,
      hidden: [],
    });
    expect(shown.hiddenSections).toEqual([]);
    expect(await kinds()).toContain('membership');
  });

  it('hides only sections on the page, each once', async () => {
    const { who, creatorId } = await creator({ types: ['music'] });
    const before = await editor(who, creatorId);
    await refused(
      who,
      creatorId,
      '/sections',
      { sections: before.sections, hidden: ['faq'] },
      'hidden_not_shown',
    );
    await refused(
      who,
      creatorId,
      '/sections',
      { sections: before.sections, hidden: ['about', 'about'] },
      'sections_repeated',
    );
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

  it('keeps «Über mich» and refuses courses, the forum, «Termine» and repeats', async () => {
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
    // «Termine» comes later (F-05).
    await refused(
      who,
      creatorId,
      '/sections',
      { sections: ['about', 'events'] },
      'section_unavailable',
    );
    const unknown = await send(who, 'PUT', `/v1/creators/${creatorId}/page/sections`, {
      sections: ['about', 'calls'],
    });
    expect(unknown.statusCode).toBe(400);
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

describe('the FAQ (S-3, F-05)', () => {
  const faqUrl = (creatorId: string, rest = '') => `/v1/creators/${creatorId}/page/faq${rest}`;

  async function ask(who: Identity, creatorId: string, question: string, answer: string) {
    const response = await send(who, 'POST', faqUrl(creatorId), { question, answer });
    expect(response.statusCode, response.body).toBe(201);
    return response.json<{ id: string; page: Editor }>();
  }

  it('is its own section: on and off by the page, never by an area', async () => {
    const { who, creatorId } = await creator({ types: ['music'] });
    const before = await editor(who, creatorId);
    expect(before.sections).not.toContain('faq');
    expect(before.faq).toEqual([]);

    const on = await change(who, creatorId, '/sections', {
      sections: [...before.sections, 'faq'],
    });
    expect(on.sections).toEqual([...before.sections, 'faq']);
    const stored = await client.creator.findUniqueOrThrow({ where: { id: creatorId } });
    const areas = { on: stored.areasOn, off: stored.areasOff };
    expect(areas).toEqual({ on: [], off: [] });

    // Moved to the top, it stays there; an area switched in the studio keeps it on.
    const moved = await change(who, creatorId, '/sections', {
      sections: ['faq', ...before.sections],
    });
    expect(moved.sections[0]).toBe('faq');
    const studio = await send(who, 'PUT', `/v1/creators/${creatorId}/areas/membership`, {
      on: true,
    });
    expect(studio.statusCode, studio.body).toBe(200);
    expect((await editor(who, creatorId)).sections).toEqual([
      'faq',
      ...before.sections,
      'membership',
    ]);

    const off = await change(who, creatorId, '/sections', { sections: before.sections });
    expect(off.sections).not.toContain('faq');
  });

  it('adds, changes, moves and removes questions, kept after reading anew', async () => {
    const { who, creatorId } = await creator();
    const first = await ask(who, creatorId, '  Wie oft\n kommt   Neues? ', '\r\nJede Woche.\r\n');
    expect(first.page.faq).toEqual([
      { id: first.id, question: 'Wie oft kommt Neues?', answer: 'Jede Woche.' },
    ]);
    const second = await ask(who, creatorId, 'Kann ich kündigen?', 'Jederzeit.\n\nOhne Frist.');
    expect((await editor(who, creatorId)).faq.map((entry) => entry.id)).toEqual([
      first.id,
      second.id,
    ]);

    const changed = await send(who, 'PUT', faqUrl(creatorId, `/${first.id}`), {
      question: 'Wie oft gibt es Neues?',
      answer: 'Jeden Montag.',
    });
    expect(changed.statusCode, changed.body).toBe(200);
    expect(changed.json<Editor>().faq[0]).toEqual({
      id: first.id,
      question: 'Wie oft gibt es Neues?',
      answer: 'Jeden Montag.',
    });

    const down = await send(who, 'POST', faqUrl(creatorId, `/${first.id}/move`), { delta: 1 });
    expect(down.statusCode, down.body).toBe(200);
    expect(down.json<Editor>().faq.map((entry) => entry.id)).toEqual([second.id, first.id]);
    // Past the end nothing moves.
    const past = await send(who, 'POST', faqUrl(creatorId, `/${first.id}/move`), { delta: 1 });
    expect(past.json<Editor>().faq.map((entry) => entry.id)).toEqual([second.id, first.id]);
    expect((await editor(who, creatorId)).faq.map((entry) => entry.id)).toEqual([
      second.id,
      first.id,
    ]);

    const removed = await send(who, 'DELETE', faqUrl(creatorId, `/${second.id}`));
    expect(removed.statusCode, removed.body).toBe(200);
    expect(removed.json<Editor>().faq.map((entry) => entry.id)).toEqual([first.id]);
    const again = await send(who, 'DELETE', faqUrl(creatorId, `/${second.id}`));
    expect(again.statusCode).toBe(404);
    const gone = await send(who, 'PUT', faqUrl(creatorId, `/${second.id}`), {
      question: 'Noch da?',
      answer: 'Nein.',
    });
    expect(gone.statusCode).toBe(404);
  });

  it('refuses empty and overlong questions and answers, and more than the limit', async () => {
    const { who, creatorId } = await creator();
    const cases: [object, string][] = [
      [{ question: ' ', answer: 'Ja.' }, 'faq_question_missing'],
      [{ question: 'x'.repeat(201), answer: 'Ja.' }, 'faq_question_too_long'],
      [{ question: 'Wer?', answer: '\n' }, 'faq_answer_missing'],
      [{ question: 'Wer?', answer: 'x'.repeat(2001) }, 'faq_answer_too_long'],
    ];
    for (const [payload, code] of cases) {
      const response = await send(who, 'POST', faqUrl(creatorId), payload);
      expect(response.statusCode, code).toBe(422);
      expect(response.json()).toMatchObject({ error: { code } });
    }
    await Promise.all(
      Array.from({ length: 30 }, (_, index) =>
        send(who, 'POST', faqUrl(creatorId), { question: `Frage ${index}?`, answer: 'Ja.' }),
      ),
    );
    const full = await send(who, 'POST', faqUrl(creatorId), {
      question: 'Eine zu viel?',
      answer: 'Ja.',
    });
    expect(full.statusCode).toBe(422);
    expect(full.json()).toMatchObject({ error: { code: 'faq_full' } });
    expect((await editor(who, creatorId)).faq).toHaveLength(30);
  });

  it('shows fans the questions only while the FAQ is on the page and has one', async () => {
    const { who, creatorId, address } = await creator({ types: ['music'] });
    const before = await editor(who, creatorId);
    await change(who, creatorId, '/sections', { sections: [...before.sections, 'faq'] });
    const kinds = async () =>
      (await send(who, 'GET', `/v1/pages/${address}`)).json<FanPage>().sections.map((s) => s.kind);
    expect(await kinds()).not.toContain('faq');

    const { id } = await ask(who, creatorId, 'Gibt es Noten?', 'Ja, im Shop.');
    const page = (await send(who, 'GET', `/v1/pages/${address}`)).json<FanPage>();
    expect(page.sections.find((section) => section.kind === 'faq')).toEqual({
      kind: 'faq',
      entries: [{ id, question: 'Gibt es Noten?', answer: 'Ja, im Shop.' }],
    });

    // Hidden, the questions stay but fans do not get them.
    await change(who, creatorId, '/sections', { sections: before.sections });
    const hidden = await send(who, 'GET', `/v1/pages/${address}`);
    expect(hidden.body).not.toContain('Gibt es Noten?');
    expect((await editor(who, creatorId)).faq).toHaveLength(1);
  });

  it('keeps one creator’s questions from another', async () => {
    const a = await creator();
    const b = await creator();
    const { id } = await ask(a.who, a.creatorId, 'Nur bei A?', 'Ja.');
    for (const [method, path, payload] of [
      ['PUT', `/${id}`, { question: 'Von B?', answer: 'Ja.' }],
      ['POST', `/${id}/move`, { delta: -1 }],
      ['DELETE', `/${id}`, undefined],
    ] as const) {
      const own = await send(b.who, method, faqUrl(b.creatorId, path), payload);
      expect(own.statusCode, `${method} ${path}`).toBe(404);
      const foreign = await send(b.who, method, faqUrl(a.creatorId, path), payload);
      expect(foreign.statusCode, `${method} ${path}`).toBe(404);
    }
    expect((await editor(a.who, a.creatorId)).faq).toEqual([
      { id, question: 'Nur bei A?', answer: 'Ja.' },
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
        following: false,
        popularTierId: null,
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

    // F-38: the logo too, once checked.
    const logo = await client.media.create({
      data: {
        creatorId,
        uploadedBy: user.userId,
        purpose: 'logo',
        fileName: 'logo.png',
        declaredType: 'image/png',
        byteSize: 2048n,
        uploadExpiresAt: new Date(Date.now() + 60_000),
      },
    });
    await client.media.update({ where: { id: logo.id }, data: { status: 'processing' } });
    await change(who, creatorId, '', { logoId: logo.id });
    expect((await send(who, 'GET', `/v1/pages/${address}`)).json<FanPage>().logo).toBeNull();
    await client.media.update({
      where: { id: logo.id },
      data: {
        status: 'ready',
        contentType: 'image/png',
        width: 800,
        height: 200,
        processedAt: new Date(),
        variants: [{ name: 'w600', contentType: 'image/webp', byteSize: 512 }],
      },
    });
    expect((await send(who, 'GET', `/v1/pages/${address}`)).json<FanPage>().logo).toEqual({
      id: logo.id,
    });
  });
});

describe('«Erstellt mit Aera» and the plan (S-7, F-12)', () => {
  it('shows the line on every page; only a Pro creator hides it, and it returns with standard', async () => {
    const { who, creatorId, address } = await creator();
    const fan = async () => {
      const response = await send(who, 'GET', `/v1/pages/${address}`);
      expect(response.statusCode, response.body).toBe(200);
      return response.json<FanPage>();
    };
    expect(await editor(who, creatorId)).toMatchObject({ plan: 'standard', madeWith: true });
    expect((await fan()).madeWith).toBe(true);

    // On the standard plan the line stays.
    const refusal = await send(who, 'PATCH', `/v1/creators/${creatorId}/page`, {
      madeWith: false,
    });
    expect(refusal.statusCode, refusal.body).toBe(409);
    expect(refusal.json()).toMatchObject({ error: { code: 'pro_required' } });
    expect((await editor(who, creatorId)).madeWith).toBe(true);
    // Showing it is always allowed.
    expect((await change(who, creatorId, '', { madeWith: true })).madeWith).toBe(true);

    await client.creator.update({ where: { id: creatorId }, data: { plan: 'pro' } });
    expect(await change(who, creatorId, '', { madeWith: false })).toMatchObject({
      plan: 'pro',
      madeWith: false,
    });
    expect((await fan()).madeWith).toBe(false);

    // The plan ends: the choice is kept, the page shows the line again.
    await client.creator.update({ where: { id: creatorId }, data: { plan: 'standard' } });
    expect(await editor(who, creatorId)).toMatchObject({ plan: 'standard', madeWith: false });
    expect((await fan()).madeWith).toBe(true);
  });

  it('lets nobody outside the team change it', async () => {
    const { creatorId } = await creator();
    const other = await creator();
    await client.creator.update({ where: { id: creatorId }, data: { plan: 'pro' } });
    const response = await send(other.who, 'PATCH', `/v1/creators/${creatorId}/page`, {
      madeWith: false,
    });
    expect(response.statusCode).toBe(404);
    const page = await client.page.findUniqueOrThrow({
      where: { creatorId },
      select: { madeWith: true },
    });
    expect(page.madeWith).toBe(true);
  });
});

describe('the head of the page: members, posts and «Beliebt» (F-91)', () => {
  const DAY = 86_400_000;

  async function tier(who: Identity, creatorId: string, name: string): Promise<string> {
    const response = await send(who, 'POST', `/v1/creators/${creatorId}/tiers`, {
      name,
      benefits: [],
      seatLimit: null,
      prices: [{ currency: 'CHF', interval: 'month', amount: 900, converted: false }],
    });
    expect(response.statusCode, response.body).toBe(201);
    return response.json<{ id: string }>().id;
  }

  /** A fan holding the tier since `daysAgo`; `revoked` takes it back at once. */
  async function member(
    creatorId: string,
    tierId: string,
    daysAgo: number,
    options: { revoked?: boolean } = {},
  ) {
    const user = await client.user.create({ data: { email: `${unique('fan')}@example.test` } });
    const startsAt = new Date(Date.now() - daysAgo * DAY);
    await client.entitlement.create({
      data: {
        userId: user.id,
        creatorId,
        resourceType: 'tier',
        resourceId: tierId,
        sourceType: 'manual',
        startsAt,
        ...(options.revoked === true ? { revokedAt: new Date(startsAt.getTime() + 1000) } : {}),
      },
    });
    return user.id;
  }

  async function post(
    creatorId: string,
    data: { status?: 'published' | 'draft'; visibility?: 'glass' | 'hidden'; trashed?: boolean },
  ) {
    await db.forCreator(creatorId).post.create({
      data: {
        creatorId,
        title: unique('Beitrag'),
        status: data.status ?? 'published',
        publishedAt: new Date(),
        ...(data.visibility === undefined ? {} : { visibility: data.visibility }),
        ...(data.trashed === true ? { deletedAt: new Date() } : {}),
      },
    });
  }

  async function fan(address: string, who: Identity = ANONYMOUS) {
    const response = await send(who, 'GET', `/v1/pages/${address}`);
    expect(response.statusCode, response.body).toBe(200);
    return response.json<FanPage>();
  }

  const popular = (page: FanPage) =>
    page.sections.find((section) => section.kind === 'membership')?.['popularTierId'];

  it('counts members with a tier in force and live posts, as fans may know of them', async () => {
    const { who, creatorId, address } = await creator({
      offer: { kind: 'tier', name: 'Atelier', amount: 1200, continue: true },
    });
    const [first] = (await editor(who, creatorId)).tiers;
    if (first === undefined) throw new Error('The onboarding made a tier');
    // Nothing yet: no figures.
    expect(await fan(address, who)).toMatchObject({ memberCount: null, postCount: null });

    await member(creatorId, first.id, 3);
    await member(creatorId, first.id, 40);
    // Taken back: not a member any more.
    await member(creatorId, first.id, 2, { revoked: true });
    await post(creatorId, {});
    await post(creatorId, {});
    // Drafts, posts in the trash and posts hidden from fans (M-8) are not counted.
    await post(creatorId, { status: 'draft' });
    await post(creatorId, { trashed: true });
    await post(creatorId, { visibility: 'hidden' });

    await client.page.update({ where: { creatorId }, data: { publishedAt: new Date() } });
    expect(await fan(address)).toMatchObject({ memberCount: 2, postCount: 2 });
    expect((await editor(who, creatorId)).figures).toEqual({
      memberCount: 2,
      postCount: 2,
      // One tier only: nothing to compare.
      popularTierId: null,
    });

    // A figure shows with its section only.
    await change(who, creatorId, '/sections', {
      sections: (await editor(who, creatorId)).sections,
      hidden: ['membership', 'posts'],
    });
    expect(await fan(address)).toMatchObject({ memberCount: null, postCount: null });
  });

  it('lets the creator hide the number of members, and only the team (F-91 point 1)', async () => {
    const { who, creatorId, address } = await creator({
      offer: { kind: 'tier', name: 'Atelier', amount: 1200, continue: true },
    });
    const [first] = (await editor(who, creatorId)).tiers;
    if (first === undefined) throw new Error('The onboarding made a tier');
    await member(creatorId, first.id, 1);
    expect((await editor(who, creatorId)).showMemberCount).toBe(true);
    expect((await fan(address, who)).memberCount).toBe(1);

    const hidden = await change(who, creatorId, '', { showMemberCount: false });
    expect(hidden.showMemberCount).toBe(false);
    expect(hidden.figures.memberCount).toBeNull();
    expect((await fan(address, who)).memberCount).toBeNull();
    expect((await editor(who, creatorId)).showMemberCount).toBe(false);

    const other = await creator();
    const refusal = await send(other.who, 'PATCH', `/v1/creators/${creatorId}/page`, {
      showMemberCount: true,
    });
    expect(refusal.statusCode).toBe(404);
    expect((await editor(who, creatorId)).showMemberCount).toBe(false);

    expect((await change(who, creatorId, '', { showMemberCount: true })).showMemberCount).toBe(
      true,
    );
    expect((await fan(address, who)).memberCount).toBe(1);
  });

  it('marks the tier with the most new members in the configured days (F-91 point 2)', async () => {
    const { who, creatorId, address } = await creator({
      offer: { kind: 'tier', name: 'Zuschauer', amount: 500, continue: true },
    });
    const [viewer] = (await editor(who, creatorId)).tiers;
    if (viewer === undefined) throw new Error('The onboarding made a tier');
    const atelier = await tier(who, creatorId, 'Atelier');
    const pass = await tier(who, creatorId, 'Studio-Pass');
    // Without a new member nothing is popular.
    expect(popular(await fan(address, who))).toBeNull();

    // Long-standing members count for the number, not for «Beliebt».
    const days = test.config.pages.popularTierDays;
    for (let at = 0; at < 3; at += 1) await member(creatorId, viewer.id, days + 5);
    await member(creatorId, atelier, 2);
    await member(creatorId, atelier, days - 1);
    await member(creatorId, pass, 1);
    // A refund takes the tier back: it does not count.
    await member(creatorId, pass, 1, { revoked: true });
    await member(creatorId, pass, 1, { revoked: true });

    const page = await fan(address, who);
    expect(popular(page)).toBe(atelier);
    expect(page.memberCount).toBe(6);
    expect((await editor(who, creatorId)).figures.popularTierId).toBe(atelier);

    // A tie: the tier first on the page wins.
    await member(creatorId, pass, 3);
    expect(popular(await fan(address, who))).toBe(atelier);

    // A tier in the trash is not on the page and not popular.
    const removed = await send(who, 'DELETE', `/v1/creators/${creatorId}/tiers/${atelier}`);
    expect(removed.statusCode, removed.body).toBeLessThan(300);
    expect(popular(await fan(address, who))).toBe(pass);
  });
});
