import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { Secret, TOTP } from 'otpauth';
import {
  applyMembershipState,
  createPrismaClient,
  databaseFromClient,
  type Database,
  type PrismaClient,
} from '@aera/db';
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

interface Closure {
  id: string;
  requestedAt: string;
  message: { kind: 'suggested' } | { kind: 'custom'; text: string };
  sendAt: string;
  sentAt: string | null;
  runningMembers: number;
  lastEnd: string | null;
}

interface ClosureState {
  status: 'draft' | 'live' | 'closing';
  closure: Closure | null;
  start: {
    payingMembers: boolean;
    runningMembers: number;
    latestSendAt: string;
    messageMaxLength: number;
  } | null;
}

interface Launch {
  status: 'draft' | 'live';
  publishedAt: string | null;
  closure: Closure | null;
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

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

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

describe('running out (section 20a; F-13, F-69)', () => {
  const closureUrl = (creatorId: string) => `/v1/creators/${creatorId}/page/closure`;
  const stateOf = (who: Identity, creatorId: string) =>
    ok<ClosureState>(who, 'GET', closureUrl(creatorId));
  const later = (ms: number) => new Date(Date.now() + ms).toISOString();
  const DAY = 86_400_000;

  /** A live page with a paid tier; with `member`, a signed-in fan pays for it. */
  async function live(options: { member?: boolean } = {}) {
    const made = await creator({ types: ['video'] });
    await confirmSecondFactor(made.who);
    await ok(made.who, 'POST', `/v1/creators/${made.creatorId}/posts`, post());
    expect((await publish(made.who, made.creatorId)).statusCode).toBe(200);
    const tier = await client.tier.create({
      data: { creatorId: made.creatorId, kind: 'paid', name: 'Gold', position: 9 },
    });
    const price = await client.price.create({
      data: {
        creatorId: made.creatorId,
        tierId: tier.id,
        amount: 500,
        currency: 'CHF',
        interval: 'month',
      },
    });
    if (options.member !== true) return { ...made, fan: null, membership: null };
    const email = `${unique('abo')}@example.test`;
    people += 1;
    const fan = await signIn(test, email, {
      remoteAddress: `198.43.${Math.floor(people / 250)}.${(people % 250) + 1}`,
    });
    const user = await client.user.findUniqueOrThrow({ where: { email } });
    const { membership } = await payTestMembership(
      db.forCreator(made.creatorId),
      { tierId: tier.id, priceId: price.id, userId: user.id },
      new Date(Date.now() - DAY),
    );
    return { ...made, fan, membership };
  }

  it('tells the team what taking the page offline means now', async () => {
    const draft = await creator();
    const response = await send(draft.who, 'GET', closureUrl(draft.creatorId));
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.json()).toEqual({ status: 'draft', closure: null, start: null });

    const empty = await live();
    const before = Date.now();
    const nobody = await stateOf(empty.who, empty.creatorId);
    expect(nobody).toMatchObject({
      status: 'live',
      closure: null,
      start: { payingMembers: false, runningMembers: 0, messageMaxLength: 2000 },
    });
    // Nobody to tell: the message could only go out now.
    expect(Date.parse(nobody.start?.latestSendAt ?? '')).toBeGreaterThanOrEqual(before - 1000);
    expect(Date.parse(nobody.start?.latestSendAt ?? '')).toBeLessThanOrEqual(Date.now());

    const { who, creatorId, membership } = await live({ member: true });
    expect(await stateOf(who, creatorId)).toEqual({
      status: 'live',
      closure: null,
      start: {
        payingMembers: true,
        runningMembers: 1,
        latestSendAt: membership?.periodEnd?.toISOString(),
        messageMaxLength: 2000,
      },
    });
  });

  it('refuses what does not fit: a draft, nobody paying, a bad message or time', async () => {
    const draft = await creator();
    await confirmSecondFactor(draft.who);
    const body = { message: { kind: 'suggested' }, sendAt: 'now' };
    await refused(draft.who, 'POST', closureUrl(draft.creatorId), 409, 'page_draft', body);

    const empty = await live();
    await refused(empty.who, 'POST', closureUrl(empty.creatorId), 409, 'no_paying_members', body);

    const { who, creatorId, membership } = await live({ member: true });
    const url = closureUrl(creatorId);
    const custom = (text: string) => ({ message: { kind: 'custom', text }, sendAt: 'now' });
    await refused(who, 'POST', url, 422, 'message_empty', custom(' \r\n\t '));
    await refused(who, 'POST', url, 422, 'message_too_long', custom('x'.repeat(2001)));
    // Longer than any message with its spaces trimmed: refused before it is read.
    await refused(who, 'POST', url, 400, 'validation_failed', custom('x'.repeat(4001)));
    await refused(who, 'POST', url, 422, 'send_at_in_past', { ...body, sendAt: later(-DAY) });
    const periodEnd = membership?.periodEnd?.getTime() ?? 0;
    await refused(who, 'POST', url, 422, 'send_at_too_late', {
      ...body,
      sendAt: new Date(periodEnd + 60_000).toISOString(),
    });
    await refused(who, 'POST', url, 400, 'validation_failed', { ...body, sendAt: 'morgen' });
    expect((await stateOf(who, creatorId)).status).toBe('live');
    expect(test.paymentJobs.closures.filter((entry) => entry.startsWith(creatorId))).toEqual([]);
  });

  it('needs a confirmed second factor to start and to withdraw (F-69 point 6)', async () => {
    const made = await creator({ types: ['video'] });
    // Published directly: publishing itself needs the second factor too.
    await client.page.update({
      where: { creatorId: made.creatorId },
      data: { publishedAt: new Date() },
    });
    const url = closureUrl(made.creatorId);
    await refused(made.who, 'POST', url, 403, 'second_factor_setup_required', {
      message: { kind: 'suggested' },
      sendAt: 'now',
    });
    await refused(made.who, 'DELETE', url, 403, 'second_factor_setup_required');
    // Looking stays open to the team.
    expect((await stateOf(made.who, made.creatorId)).status).toBe('live');
  });

  it('lets the page run out with the message, for its members only, until withdrawn', async () => {
    const { who, creatorId, address, fan, membership } = await live({ member: true });
    const member = fan ?? ANONYMOUS;
    const url = closureUrl(creatorId);
    const sendAt = later(2 * DAY);
    const text = '  Danke für alles!\r\nIch höre auf.  ';
    const started = await ok<ClosureState>(who, 'POST', url, {
      message: { kind: 'custom', text },
      sendAt,
    });
    expect(started).toEqual({
      status: 'closing',
      closure: {
        id: expect.any(String),
        requestedAt: expect.any(String),
        message: { kind: 'custom', text: 'Danke für alles!\nIch höre auf.' },
        sendAt,
        sentAt: null,
        runningMembers: 1,
        lastEnd: membership?.periodEnd?.toISOString(),
      },
      start: null,
    });
    const closureId = started.closure?.id ?? '';
    expect(test.paymentJobs.closures).toContain(`${creatorId}/${closureId}`);
    expect(
      await client.auditLog.count({ where: { creatorId, action: 'page.closing_started' } }),
    ).toBe(1);
    expect(await stateOf(who, creatorId)).toEqual(started);

    // Once is enough; taking it offline at once waits for the members.
    await refused(who, 'POST', url, 409, 'closing_already', {
      message: { kind: 'suggested' },
      sendAt: 'now',
    });
    await refused(who, 'POST', `/v1/creators/${creatorId}/page/unpublish`, 409, 'members_active');

    // The team and «Mein Bereich» see it run out; the page is still published.
    const launch = await launchOf(who, creatorId);
    expect(launch.status).toBe('live');
    expect(launch.closure).toEqual(started.closure);
    expect((await ok<Editor>(who, 'GET', `/v1/creators/${creatorId}/page`)).launch.closure).toEqual(
      started.closure,
    );

    // Only members and the team see the page, and they learn that it closes (F-13).
    expect((await send(ANONYMOUS, 'GET', `/v1/pages/${address}`)).statusCode).toBe(404);
    const stranger = await signIn(test, `${unique('fremd')}@example.test`, {
      remoteAddress: '198.44.0.1',
    });
    expect((await send(stranger, 'GET', `/v1/pages/${address}`)).statusCode).toBe(404);
    for (const viewer of [member, who]) {
      const seen = await ok<{ status: string; closing: boolean }>(
        viewer,
        'GET',
        `/v1/pages/${address}`,
      );
      expect(seen).toMatchObject({ status: 'live', closing: true });
    }

    // «Offline-Nehmen zurücknehmen»: live for everyone again.
    const withdrawn = await ok<ClosureState>(who, 'DELETE', url);
    expect(withdrawn).toMatchObject({
      status: 'live',
      closure: null,
      start: { payingMembers: true, runningMembers: 1 },
    });
    expect(
      test.paymentJobs.closures.filter((entry) => entry === `${creatorId}/${closureId}`),
    ).toHaveLength(2);
    expect(
      await client.auditLog.count({ where: { creatorId, action: 'page.closing_withdrawn' } }),
    ).toBe(1);
    expect((await launchOf(who, creatorId)).closure).toBeNull();
    const back = await ok<{ closing: boolean }>(ANONYMOUS, 'GET', `/v1/pages/${address}`);
    expect(back.closing).toBe(false);
    await refused(who, 'DELETE', url, 409, 'not_closing');

    // Started again with Aera's suggestion, for now.
    const before = Date.now();
    const again = await ok<ClosureState>(who, 'POST', url, {
      message: { kind: 'suggested' },
      sendAt: 'now',
    });
    expect(again.closure?.message).toEqual({ kind: 'suggested' });
    expect(again.closure?.id).not.toBe(closureId);
    expect(Date.parse(again.closure?.sendAt ?? '')).toBeGreaterThanOrEqual(before - 1000);
  });

  it('takes a planned time a little in the past as now', async () => {
    const { who, creatorId } = await live({ member: true });
    const before = Date.now();
    const started = await ok<ClosureState>(who, 'POST', closureUrl(creatorId), {
      message: { kind: 'suggested' },
      sendAt: later(-2 * 60_000),
    });
    expect(Date.parse(started.closure?.sendAt ?? '')).toBeGreaterThanOrEqual(before - 1000);
  });

  it('goes offline at once when nobody pays any more', async () => {
    const { who, creatorId, address, membership } = await live({ member: true });
    const started = await ok<ClosureState>(who, 'POST', closureUrl(creatorId), {
      message: { kind: 'suggested' },
      sendAt: 'now',
    });
    const closureId = started.closure?.id ?? '';
    if (membership === null) throw new Error('no membership');
    // The member's membership ended before the worker got to it.
    const ended = new Date(Date.now() - 1000);
    await applyMembershipState(db.forCreator(creatorId), membership.id, {
      status: 'canceled',
      priceId: membership.priceId,
      periodStart: membership.periodStart,
      periodEnd: membership.periodEnd,
      cancelAt: null,
      endedAt: ended,
      providerPaymentMethodId: null,
      pause: null,
      change: null,
      pending: null,
      at: new Date(),
    });
    expect((await stateOf(who, creatorId)).closure?.runningMembers).toBe(0);

    const response = await unpublish(who, creatorId);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json<Editor>()).toMatchObject({ status: 'draft', launch: { closure: null } });
    const closure = await client.pageClosure.findUniqueOrThrow({ where: { id: closureId } });
    expect(closure.completedAt).not.toBeNull();
    expect(
      test.paymentJobs.closures.filter((entry) => entry === `${creatorId}/${closureId}`),
    ).toHaveLength(2);
    expect((await send(ANONYMOUS, 'GET', `/v1/pages/${address}`)).statusCode).toBe(404);
    expect(await stateOf(who, creatorId)).toEqual({ status: 'draft', closure: null, start: null });
  });

  it('does not fail when the queue is out of reach: the worker finds the closure', async () => {
    const { who, creatorId } = await live({ member: true });
    const before = test.paymentJobs.closures.length;
    test.paymentJobs.failing = true;
    try {
      const started = await ok<ClosureState>(who, 'POST', closureUrl(creatorId), {
        message: { kind: 'suggested' },
        sendAt: 'now',
      });
      expect(started.status).toBe('closing');
      expect((await ok<ClosureState>(who, 'DELETE', closureUrl(creatorId))).status).toBe('live');
    } finally {
      test.paymentJobs.failing = false;
    }
    expect(test.paymentJobs.closures).toHaveLength(before);
    expect(await client.pageClosure.count({ where: { creatorId, settledAt: null } })).toBe(1);
  });

  it('is for the team of the page only', async () => {
    const { creatorId } = await live({ member: true });
    const other = await creator();
    await confirmSecondFactor(other.who);
    const url = closureUrl(creatorId);
    await refused(other.who, 'GET', url, 404, 'not_found');
    await refused(other.who, 'POST', url, 404, 'not_found', {
      message: { kind: 'suggested' },
      sendAt: 'now',
    });
    await refused(other.who, 'DELETE', url, 404, 'not_found');
    await refused(ANONYMOUS, 'GET', url, 401, 'unauthenticated');
    expect(await client.pageClosure.count({ where: { creatorId } })).toBe(0);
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
