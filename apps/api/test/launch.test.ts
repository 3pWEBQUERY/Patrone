import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { Secret, TOTP } from 'otpauth';
import { createPrismaClient, databaseFromClient, type Database, type PrismaClient } from '@aera/db';
import { createTestDatabase, payTestMembership, type TestDatabase } from '@aera/db/testing';
import { GUARDIAN_CONSENT_TEXT_VERSION } from '@aera/domain';
import { createTestApp, type TestApp } from './helpers.js';
import { ANONYMOUS, as, lastMailTo, signIn, tokenOf, type Identity } from './sign-in.js';

/**
 * The way to the page going live (section 11): the checklist, publishing
 * behind the required items and a second factor, a live page for everyone,
 * taking it offline, and the texts for search engines.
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

interface Item {
  id: string;
  required: boolean;
  done: boolean;
  later: boolean;
}

interface Launch {
  status: 'draft' | 'live';
  publishedAt: string | null;
  items: Item[];
  missing: string[];
  progress: { done: number; total: number };
  guardian: { name: string; email: string; status: string; revokedAt: string | null } | null;
  offer: { livePosts: number; draftPosts: number; tiers: number; products: number; tips: boolean };
}

interface Editor {
  status: 'draft' | 'live';
  publishedAt: string | null;
  seo: { title: string; description: string };
  launch: Launch;
}

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT';

function send(who: Identity, method: Method, url: string, payload?: object) {
  return test.app.inject(as(who, { method, url, ...(payload ? { payload } : {}) }));
}

async function ok<T>(who: Identity, method: Method, url: string, payload?: object): Promise<T> {
  const response = await send(who, method, url, payload);
  expect(response.statusCode, response.body).toBeLessThan(300);
  return response.json<T>();
}

async function refused(
  who: Identity,
  method: Method,
  url: string,
  status: number,
  code: string,
  payload?: object,
) {
  const response = await send(who, method, url, payload);
  expect(response.statusCode, `${code}: ${response.body}`).toBe(status);
  expect(response.json()).toMatchObject({ error: { code } });
}

let people = 0;

/** A person through the onboarding; under 18 with the consent asked for. */
async function creator(
  options: { types?: string[]; minor?: boolean; patreon?: boolean } = {},
): Promise<{
  who: Identity;
  creatorId: string;
  address: string;
  userId: string;
  guardianToken: string | null;
}> {
  people += 1;
  const remoteAddress = `198.41.${Math.floor(people / 250)}.${(people % 250) + 1}`;
  const email = `${unique('start')}@example.test`;
  const who = await signIn(test, email, { remoteAddress });
  const address = unique('seite');
  const put = async (path: string, payload: object) => {
    const response = await send(who, 'PUT', `/v1/onboarding/${path}`, payload);
    if (response.statusCode !== 200) {
      throw new Error(`${path} answered ${response.statusCode}: ${response.body}`);
    }
    return response.json<{ creator: { id: string } }>();
  };
  const opened = await put('name', {
    name: 'Mara Lindqvist',
    address,
    birthDate: options.minor
      ? { day: '15', month: '06', year: '2009' }
      : { day: '2', month: '4', year: '1990' },
    measurementConsent: false,
    patreonMovePlanned: options.patreon ?? false,
  });
  let guardianToken: string | null = null;
  if (options.minor) {
    const guardianEmail = `${unique('eva')}@example.test`;
    await put('consent', { guardianName: 'Eva Lindqvist', guardianEmail, locale: 'de-CH' });
    guardianToken = tokenOf(lastMailTo(test, guardianEmail, 'guardian_consent'));
  }
  await put('types', { types: options.types ?? ['other'] });
  await put('areas', { on: [], off: [] });
  await put('look', { accentColor: '#2c46b8', avatarId: null, coverId: null });
  await put('offer', { kind: 'none', continue: true });
  const member = await client.creatorMember.findFirstOrThrow({
    where: { creatorId: opened.creator.id },
  });
  return { who, creatorId: opened.creator.id, address, userId: member.userId, guardianToken };
}

/** Sets up an authenticator app in the session, as /konto/sicherheit does. */
async function confirmSecondFactor(who: Identity): Promise<void> {
  const setup = await ok<{ secret: string }>(who, 'POST', '/v1/auth/totp');
  const totp = new TOTP({ secret: Secret.fromBase32(setup.secret) });
  await ok(who, 'POST', '/v1/auth/totp/confirm', { code: totp.generate() });
}

function post(overrides: Record<string, unknown> = {}) {
  return {
    kind: 'text',
    title: 'Neue Demo',
    body: { free: 'Heute im Studio.', locked: 'Die Spuren im Detail.' },
    media: [],
    pollOptions: [],
    linkUrl: null,
    access: { audience: 'public', tierIds: [], single: false, later: null },
    priceKind: 'fixed',
    prices: [],
    status: 'published',
    publishAt: null,
    visibility: 'glass',
    glass: null,
    tags: [],
    collectionIds: [],
    email: false,
    ...overrides,
  };
}

const launchOf = (who: Identity, creatorId: string) =>
  ok<Launch>(who, 'GET', `/v1/creators/${creatorId}/launch`);
const publish = (who: Identity, creatorId: string) =>
  send(who, 'POST', `/v1/creators/${creatorId}/page/publish`);
const unpublish = (who: Identity, creatorId: string) =>
  send(who, 'POST', `/v1/creators/${creatorId}/page/unpublish`);
const item = (launch: Launch, id: string) => launch.items.find((entry) => entry.id === id);

describe('the checklist (MB-5, MB-6)', () => {
  it('ticks what the onboarding did and names what is still required', async () => {
    const { who, creatorId } = await creator({ patreon: true });
    const launch = await launchOf(who, creatorId);
    expect(launch).toMatchObject({
      status: 'draft',
      publishedAt: null,
      missing: ['post'],
      guardian: null,
      offer: { livePosts: 0, draftPosts: 0, tiers: 0, products: 0, tips: false },
    });
    expect(launch.items).toEqual([
      { id: 'setup', required: false, done: true, later: false },
      { id: 'look', required: false, done: false, later: false },
      // Nothing is sold: payouts are not needed, and come with section 18.
      { id: 'payout', required: false, done: false, later: true },
      { id: 'post', required: true, done: false, later: false },
      { id: 'patreon', required: false, done: false, later: true },
    ]);
    // Items for later do not count towards «x von n erledigt».
    expect(launch.progress).toEqual({ done: 1, total: 3 });

    // A post planned for later is not live yet; one published now is.
    await ok(
      who,
      'POST',
      `/v1/creators/${creatorId}/posts`,
      post({
        status: 'scheduled',
        publishAt: new Date(Date.now() + 86_400_000).toISOString(),
      }),
    );
    expect((await launchOf(who, creatorId)).missing).toEqual(['post']);
    await ok(who, 'POST', `/v1/creators/${creatorId}/posts`, post());
    const after = await launchOf(who, creatorId);
    expect(after.missing).toEqual([]);
    expect(after.offer).toMatchObject({ livePosts: 1, draftPosts: 1 });
    expect(item(after, 'post')?.done).toBe(true);
  });

  it('asks for payouts as soon as something is sold, tips included', async () => {
    const { who, creatorId } = await creator({ types: ['music'] });
    await ok(who, 'POST', `/v1/creators/${creatorId}/posts`, post());
    const launch = await launchOf(who, creatorId);
    expect(item(launch, 'payout')).toEqual({
      id: 'payout',
      required: true,
      done: false,
      later: true,
    });
    expect(launch.missing).toEqual(['payout']);
    expect(launch.offer.tips).toBe(true);
  });

  it('asks a creator under 18 for consent and payouts (F-09)', async () => {
    const { who, creatorId } = await creator({ minor: true });
    const launch = await launchOf(who, creatorId);
    expect(launch.guardian).toMatchObject({
      name: 'Eva Lindqvist',
      status: 'requested',
      revokedAt: null,
    });
    expect(launch.missing).toEqual(['consent', 'payout', 'post']);
  });

  it('wants benefits on every tier', async () => {
    const { who, creatorId } = await creator({ types: ['video'] });
    expect(item(await launchOf(who, creatorId), 'tiers')).toMatchObject({ done: false });
    const { id } = await ok<{ id: string }>(who, 'POST', `/v1/creators/${creatorId}/tiers`, {
      kind: 'free',
      name: 'Follower',
      benefits: [],
      seatLimit: null,
      prices: [],
    });
    expect(item(await launchOf(who, creatorId), 'tiers')).toMatchObject({ done: false });
    await ok(who, 'PUT', `/v1/creators/${creatorId}/tiers/${id}`, {
      kind: 'free',
      name: 'Follower',
      benefits: ['Alle Beiträge für Follower'],
      seatLimit: null,
      prices: [],
    });
    const launch = await launchOf(who, creatorId);
    expect(item(launch, 'tiers')).toMatchObject({ required: false, done: true });
    expect(launch.offer.tiers).toBe(1);
  });

  it('comes with the page in «Mein Bereich»', async () => {
    const { who, creatorId } = await creator();
    const page = await ok<Editor>(who, 'GET', `/v1/creators/${creatorId}/page`);
    expect(page.status).toBe('draft');
    expect(page.launch).toEqual(await launchOf(who, creatorId));
  });
});

describe('publishing (MB-8)', () => {
  it('needs a confirmed second factor (F-07) and every required item', async () => {
    const { who, creatorId } = await creator();
    await refused(
      who,
      'POST',
      `/v1/creators/${creatorId}/page/publish`,
      403,
      'second_factor_setup_required',
    );
    await confirmSecondFactor(who);
    await refused(who, 'POST', `/v1/creators/${creatorId}/page/publish`, 409, 'launch_blocked');
    expect((await launchOf(who, creatorId)).status).toBe('draft');

    await ok(who, 'POST', `/v1/creators/${creatorId}/posts`, post());
    const published = await publish(who, creatorId);
    expect(published.statusCode, published.body).toBe(200);
    const page = published.json<Editor>();
    expect(page.status).toBe('live');
    expect(page.publishedAt).not.toBeNull();
    expect(page.launch).toMatchObject({ status: 'live', publishedAt: page.publishedAt });

    // Publishing again changes nothing.
    const again = (await publish(who, creatorId)).json<Editor>();
    expect(again.publishedAt).toBe(page.publishedAt);
    expect(await client.auditLog.count({ where: { creatorId, action: 'page.published' } })).toBe(1);
  });

  it('keeps pages that sell something offline until payouts exist (section 18)', async () => {
    const { who, creatorId } = await creator({ types: ['music'] });
    await confirmSecondFactor(who);
    await ok(who, 'POST', `/v1/creators/${creatorId}/posts`, post());
    await refused(who, 'POST', `/v1/creators/${creatorId}/page/publish`, 409, 'launch_blocked');
  });

  it('shows a live page to everyone, and locked parts to nobody without access', async () => {
    const { who, creatorId, address } = await creator({ types: ['video'] });
    await confirmSecondFactor(who);
    await ok(who, 'POST', `/v1/creators/${creatorId}/tiers`, {
      kind: 'free',
      name: 'Follower',
      benefits: ['Alles'],
      seatLimit: null,
      prices: [],
    });
    await ok(who, 'POST', `/v1/creators/${creatorId}/posts`, post({ title: 'Offen für alle' }));
    await ok(
      who,
      'POST',
      `/v1/creators/${creatorId}/posts`,
      post({
        title: 'Nur Follower',
        body: { free: 'Anriss', locked: 'GEHEIMER-TEIL' },
        access: { audience: 'followers', tierIds: [], single: false, later: null },
      }),
    );
    await ok(
      who,
      'POST',
      `/v1/creators/${creatorId}/posts`,
      post({ title: 'Noch ein Entwurf', status: 'draft' }),
    );

    expect((await send(ANONYMOUS, 'GET', `/v1/pages/${address}`)).statusCode).toBe(404);
    expect((await publish(who, creatorId)).statusCode).toBe(200);

    const fan = await signIn(test, `${unique('fan')}@example.test`, {
      remoteAddress: '198.42.0.1',
    });
    for (const viewer of [ANONYMOUS, fan]) {
      const response = await send(viewer, 'GET', `/v1/pages/${address.toUpperCase()}`);
      expect(response.statusCode, response.body).toBe(200);
      expect(response.body).not.toContain('GEHEIMER-TEIL');
      expect(response.body).not.toContain('Noch ein Entwurf');
      const view = response.json<{
        status: string;
        sections: { kind: string; posts?: { title: string; open: boolean }[] }[];
      }>();
      expect(view.status).toBe('live');
      const posts = view.sections.find((section) => section.kind === 'posts')?.posts ?? [];
      expect(posts.map((entry) => [entry.title, entry.open])).toEqual([
        ['Nur Follower', false],
        ['Offen für alle', true],
      ]);
      // «Ansehen als» stays with the team.
      expect((await send(viewer, 'GET', `/v1/pages/${address}?as=guest`)).statusCode).toBe(404);
      expect((await send(viewer, 'GET', `/v1/pages/${address}/posts?as=guest`)).statusCode).toBe(
        404,
      );
    }
    expect((await send(who, 'GET', `/v1/pages/${address}?as=guest`)).statusCode).toBe(200);
  });

  it('is for the team of the page only', async () => {
    const { creatorId } = await creator();
    const other = await creator();
    await confirmSecondFactor(other.who);
    await refused(other.who, 'GET', `/v1/creators/${creatorId}/launch`, 404, 'not_found');
    await refused(other.who, 'POST', `/v1/creators/${creatorId}/page/publish`, 404, 'not_found');
    await refused(other.who, 'POST', `/v1/creators/${creatorId}/page/unpublish`, 404, 'not_found');
    await refused(ANONYMOUS, 'GET', `/v1/creators/${creatorId}/launch`, 401, 'unauthenticated');
  });
});

describe('taking the page offline (F-13)', () => {
  async function live() {
    const made = await creator({ types: ['video'] });
    await confirmSecondFactor(made.who);
    await ok(made.who, 'POST', `/v1/creators/${made.creatorId}/posts`, post());
    expect((await publish(made.who, made.creatorId)).statusCode).toBe(200);
    return made;
  }

  it('makes the page a draft for its team again, at once', async () => {
    const { who, creatorId, address } = await live();
    expect((await send(ANONYMOUS, 'GET', `/v1/pages/${address}`)).statusCode).toBe(200);
    const response = await unpublish(who, creatorId);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json<Editor>()).toMatchObject({ status: 'draft', publishedAt: null });
    expect((await send(ANONYMOUS, 'GET', `/v1/pages/${address}`)).statusCode).toBe(404);
    expect((await send(who, 'GET', `/v1/pages/${address}`)).statusCode).toBe(200);
    expect(
      await client.auditLog.findMany({
        where: { creatorId, action: 'page.unpublished' },
        select: { reason: true },
      }),
    ).toEqual([{ reason: 'Seite offline genommen' }]);
    // «Rückgängig» publishes it again.
    expect((await publish(who, creatorId)).json<Editor>().status).toBe('live');
  });

  it('is refused while paid memberships run', async () => {
    const { who, creatorId, address } = await live();
    const fan = await client.user.create({ data: { email: `${unique('abo')}@example.test` } });
    const tier = await client.tier.create({
      data: { creatorId, kind: 'paid', name: 'Gold', position: 9 },
    });
    const price = await client.price.create({
      data: { creatorId, tierId: tier.id, amount: 500, currency: 'CHF', interval: 'month' },
    });
    await payTestMembership(
      db.forCreator(creatorId),
      { tierId: tier.id, priceId: price.id, userId: fan.id },
      new Date(Date.now() - 86_400_000),
    );
    await refused(who, 'POST', `/v1/creators/${creatorId}/page/unpublish`, 409, 'members_active');
    expect((await send(ANONYMOUS, 'GET', `/v1/pages/${address}`)).statusCode).toBe(200);
  });
});

describe('withdrawn consent (ON-10)', () => {
  it('takes the page offline at once and opens the item again', async () => {
    const { who, creatorId, address, guardianToken } = await creator({ minor: true });
    const token = guardianToken ?? '';
    const given = await test.app.inject({
      method: 'POST',
      url: `/v1/guardian-consents/${token}/give`,
      payload: {
        name: 'Eva Lindqvist',
        birthDate: { day: '3', month: '9', year: '1978' },
        authority: true,
        agree: true,
        textVersion: GUARDIAN_CONSENT_TEXT_VERSION,
      },
    });
    expect(given.statusCode, given.body).toBe(200);
    expect(item(await launchOf(who, creatorId), 'consent')?.done).toBe(true);

    // Payouts come with section 18, so the page is put online here directly.
    await client.page.update({ where: { creatorId }, data: { publishedAt: new Date() } });
    expect((await send(ANONYMOUS, 'GET', `/v1/pages/${address}`)).statusCode).toBe(200);

    const revoked = await test.app.inject({
      method: 'POST',
      url: `/v1/guardian-consents/${token}/revoke`,
    });
    expect(revoked.statusCode, revoked.body).toBe(200);
    expect((await send(ANONYMOUS, 'GET', `/v1/pages/${address}`)).statusCode).toBe(404);
    const launch = await launchOf(who, creatorId);
    expect(launch.status).toBe('draft');
    expect(item(launch, 'consent')).toMatchObject({ required: true, done: false });
    expect(launch.guardian?.status).toBe('revoked');
    expect(launch.guardian?.revokedAt).toEqual(expect.any(String));
  });
});

describe('search engines (S-6)', () => {
  it('keeps a title and a description of their own, one line each', async () => {
    const { who, creatorId, address } = await creator();
    const url = `/v1/creators/${creatorId}/page`;
    const page = await ok<Editor>(who, 'PATCH', url, {
      seoTitle: '  Mara Lindqvist –\n Musik  ',
      seoDescription: 'Neue Songs\tjede Woche.',
    });
    expect(page.seo).toEqual({
      title: 'Mara Lindqvist – Musik',
      description: 'Neue Songs jede Woche.',
    });
    await refused(who, 'PATCH', url, 422, 'seo_title_too_long', { seoTitle: 'x'.repeat(71) });
    await refused(who, 'PATCH', url, 422, 'seo_description_too_long', {
      seoDescription: 'x'.repeat(161),
    });
    // Empty: the page's name and description stand in.
    expect((await ok<Editor>(who, 'PATCH', url, { seoTitle: '' })).seo.title).toBe('');
    const fan = await ok<{ seo: { title: string; description: string } }>(
      who,
      'GET',
      `/v1/pages/${address}`,
    );
    expect(fan.seo).toEqual({ title: '', description: 'Neue Songs jede Woche.' });
  });
});
