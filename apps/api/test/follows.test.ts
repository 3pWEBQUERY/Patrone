import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { createPrismaClient, databaseFromClient, type Database, type PrismaClient } from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { signUnsubscribe } from '@aera/email/unsubscribe';
import { createTestApp, type TestApp } from './helpers.js';
import {
  ANONYMOUS,
  as,
  cookieNames,
  lastMailTo,
  signIn,
  tokenOf,
  type Identity,
} from './sign-in.js';

/**
 * The free follower tier (F-41, PRD E-2): a signed-in fan follows with one
 * click, a visitor through the link of an e-mail; the follow is an
 * entitlement of its own source, and the fan leaves on the page, in the
 * library or with the unsubscribe link of a post e-mail.
 */

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let test: TestApp;
let clock = new Date();

const MINUTE = 60 * 1000;
const tick = () => {
  clock = new Date(clock.getTime() + MINUTE);
};

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  test = await createTestApp(
    { rateLimitPerMinute: 5000 },
    {
      db,
      pool: new pg.Pool({ connectionString: testDb.url, max: 2 }),
      now: () => clock,
    },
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
let people = 0;
const nextAddress = () => {
  people += 1;
  return `198.47.${Math.floor(people / 250)}.${(people % 250) + 1}`;
};

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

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

interface Club {
  who: Identity;
  creatorId: string;
  address: string;
  freeTierId: string | null;
}

/** A creator through the onboarding, with a live page and, unless told, a free tier. */
async function club({ free = true }: { free?: boolean } = {}): Promise<Club> {
  const who = await signIn(test, `${unique('creator')}@example.test`, {
    remoteAddress: nextAddress(),
  });
  const address = unique('folgen');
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
  await put('types', { types: ['other'] });
  await put('areas', { on: [], off: [] });
  await put('look', { accentColor: '#2c46b8', avatarId: null, coverId: null });
  await put('offer', { kind: 'none', continue: true });
  const creatorId = opened.creator.id;
  await client.page.update({ where: { creatorId }, data: { publishedAt: new Date() } });
  let freeTierId: string | null = null;
  if (free) {
    await ok(who, 'POST', `/v1/creators/${creatorId}/tiers`, {
      kind: 'free',
      name: 'Follower',
      benefits: ['Beiträge per E-Mail'],
      seatLimit: null,
      prices: [],
    });
    const tier = await client.tier.findFirstOrThrow({
      where: { creatorId, kind: 'free' },
      select: { id: true },
    });
    freeTierId = tier.id;
  }
  return { who, creatorId, address, freeTierId };
}

async function fan(): Promise<{ who: Identity; userId: string; email: string }> {
  const email = `${unique('fan')}@example.test`;
  const who = await signIn(test, email, { remoteAddress: nextAddress() });
  const user = await client.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
  return { who, userId: user.id, email };
}

const followUrl = (c: Club) => `/v1/creators/${c.creatorId}/follow`;

interface MembershipSection {
  kind: 'membership';
  following: boolean;
}

async function following(c: Club, who: Identity): Promise<boolean> {
  const page = await ok<{ sections: { kind: string }[] }>(who, 'GET', `/v1/pages/${c.address}`);
  const section = page.sections.find(
    (entry): entry is MembershipSection => entry.kind === 'membership',
  );
  // A page without tiers has no membership section, and nothing to follow.
  return section?.following ?? false;
}

/** A post for followers, which only the follow opens. */
async function followersPost(c: Club): Promise<string> {
  tick();
  const { id } = await ok<{ id: string }>(c.who, 'POST', `/v1/creators/${c.creatorId}/posts`, {
    kind: 'text',
    title: 'Für Follower',
    body: { free: 'Anriss', locked: 'Nur für Follower' },
    media: [],
    pollOptions: [],
    linkUrl: null,
    access: { audience: 'followers', tierIds: [], single: false, later: null },
    priceKind: 'fixed',
    prices: [],
    status: 'published',
    publishAt: null,
    visibility: 'glass',
    glass: null,
    tags: [],
    collectionIds: [],
    email: false,
  });
  tick();
  return id;
}

async function opens(c: Club, who: Identity, postId: string): Promise<boolean> {
  const page = await ok<{ sections: { kind: string; posts?: { id: string; open: boolean }[] }[] }>(
    who,
    'GET',
    `/v1/pages/${c.address}`,
  );
  const posts = page.sections.find((section) => section.kind === 'posts')?.posts ?? [];
  return posts.find((post) => post.id === postId)?.open ?? false;
}

describe('following the free tier (F-41)', () => {
  it('follows with one click, opens follower posts, and leaves again', async () => {
    const c = await club();
    const postId = await followersPost(c);
    const f = await fan();
    expect(await following(c, f.who)).toBe(false);
    expect(await opens(c, f.who, postId)).toBe(false);

    expect(await ok(f.who, 'PUT', followUrl(c))).toEqual({
      following: true,
      pageHost: `${c.address}.${test.config.domain}`,
    });
    expect(await following(c, f.who)).toBe(true);
    expect(await opens(c, f.who, postId)).toBe(true);
    // The entitlement has its own source and names the follow.
    const held = await client.entitlement.findFirstOrThrow({
      where: { userId: f.userId, creatorId: c.creatorId },
    });
    expect(held).toMatchObject({
      resourceType: 'tier',
      resourceId: c.freeTierId,
      sourceType: 'follow',
      endsAt: null,
    });
    // Following is joining the e-mail list.
    const pref = await client.notificationPref.findUnique({
      where: {
        userId_creatorId_kind: { userId: f.userId, creatorId: c.creatorId, kind: 'new_post' },
      },
    });
    expect(pref?.email).toBe(true);
    // A second click finds the first.
    await refused(f.who, 'PUT', followUrl(c), 409, 'already_member');

    tick();
    expect(await ok(f.who, 'DELETE', followUrl(c))).toMatchObject({ following: false });
    expect(await following(c, f.who)).toBe(false);
    expect(await opens(c, f.who, postId)).toBe(false);
    await refused(f.who, 'DELETE', followUrl(c), 404, 'not_found');
    const follows = await client.follow.findMany({ where: { userId: f.userId } });
    expect(follows).toHaveLength(1);
    expect(follows[0]).toMatchObject({ endedBy: 'fan' });

    // And follows again, as a new follow.
    tick();
    await ok(f.who, 'PUT', followUrl(c));
    expect(await client.follow.count({ where: { userId: f.userId } })).toBe(2);
  });

  it('takes no follow where there is no free tier, from the team, or twice at once', async () => {
    const plain = await club({ free: false });
    const f = await fan();
    await refused(f.who, 'PUT', followUrl(plain), 409, 'no_free_tier');
    const c = await club();
    await refused(c.who, 'PUT', followUrl(c), 409, 'own_page');
    expect((await send(ANONYMOUS, 'PUT', followUrl(c))).statusCode).toBe(401);
    // A draft page is not there for fans.
    await client.page.update({ where: { creatorId: c.creatorId }, data: { publishedAt: null } });
    await refused(f.who, 'PUT', followUrl(c), 404, 'not_found');
    await client.page.update({
      where: { creatorId: c.creatorId },
      data: { publishedAt: new Date() },
    });
    // Two clicks at the same moment make one follow.
    const both = await Promise.all([
      send(f.who, 'PUT', followUrl(c)),
      send(f.who, 'PUT', followUrl(c)),
    ]);
    expect(both.map((response) => response.statusCode).sort()).toEqual([200, 409]);
    expect(await client.follow.count({ where: { userId: f.userId, endedAt: null } })).toBe(1);
  });

  it('lets a visitor follow with the link of an e-mail, which creates the account', async () => {
    const c = await club();
    const email = `${unique('gast')}@example.test`;
    const names = cookieNames(test);
    const asked = await test.app.inject({
      method: 'POST',
      url: `${followUrl(c)}/link`,
      payload: { email, locale: 'de-CH' },
      remoteAddress: nextAddress(),
    });
    expect(asked.statusCode, asked.body).toBe(202);
    const mail = lastMailTo(test, email, 'follow_link');
    expect(mail).toMatchObject({ kind: 'follow_link', pageName: 'Mara Lindqvist' });
    const fragment = new URLSearchParams(new URL(mail.url).hash.slice(1));
    expect(fragment.get('folgen')).toBe(c.creatorId);
    expect(new URL(mail.url).pathname).toBe('/anmelden/link');
    // Nothing happened yet: no account, no follow.
    expect(await client.user.count({ where: { email } })).toBe(0);

    // The link signs in, as on «/anmelden»; the page then follows.
    // The page asks on its own host, the link opens on the platform's: the
    // cookie that binds the link to this browser holds for both.
    const bound = asked.cookies.find((cookie) => cookie.name === names.link);
    expect(bound).toMatchObject({ domain: test.config.domain, path: '/v1/auth/link' });
    const nonce = bound?.value ?? '';
    const verified = await test.app.inject({
      method: 'POST',
      url: '/v1/auth/link/verify',
      cookies: { [names.link]: nonce },
      payload: { token: tokenOf(mail) },
    });
    expect(verified.statusCode, verified.body).toBe(200);
    expect(verified.json()).toMatchObject({ status: 'signed_in', created: true });
    const session = verified.cookies.find((cookie) => cookie.name === names.session)?.value ?? '';
    const who: Identity = {
      name: email,
      cookies: { [names.session]: session },
      headers: { 'x-csrf-token': verified.json<{ csrfToken: string }>().csrfToken },
    };
    await ok(who, 'PUT', followUrl(c));
    expect(await following(c, who)).toBe(true);
  });

  it('sends no link for a page without a free tier, and checks the address', async () => {
    const plain = await club({ free: false });
    const response = await test.app.inject({
      method: 'POST',
      url: `${followUrl(plain)}/link`,
      payload: { email: 'jemand@example.test', locale: 'de-CH' },
      remoteAddress: nextAddress(),
    });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ error: { code: 'no_free_tier' } });
    const c = await club();
    const bad = await test.app.inject({
      method: 'POST',
      url: `${followUrl(c)}/link`,
      payload: { email: 'keine-adresse', locale: 'de-CH' },
      remoteAddress: nextAddress(),
    });
    expect(bad.statusCode).toBe(400);
  });

  it('ends the follow with the unsubscribe link of a post e-mail, and takes it back', async () => {
    const c = await club();
    const f = await fan();
    await ok(f.who, 'PUT', followUrl(c));
    const t = encodeURIComponent(
      signUnsubscribe(test.config.emailLinkKey, {
        userId: f.userId,
        creatorId: c.creatorId,
        kind: 'new_post',
      }),
    );
    tick();
    const ended = await test.app.inject({
      method: 'POST',
      url: `/v1/notifications/unsubscribe?t=${t}`,
    });
    expect(ended.statusCode, ended.body).toBe(200);
    expect(ended.json()).toMatchObject({ email: false, leftFollow: true });
    expect(await following(c, f.who)).toBe(false);
    const shown = await test.app.inject({ method: 'GET', url: `/v1/notifications/link?t=${t}` });
    expect(shown.json()).toMatchObject({ email: false, leftFollow: true });

    // «Rückgängig»: the e-mails and the follow come back.
    tick();
    const undone = await test.app.inject({
      method: 'PUT',
      url: `/v1/notifications/link?t=${t}`,
      payload: { email: true },
    });
    expect(undone.statusCode, undone.body).toBe(200);
    expect(undone.json()).toMatchObject({ email: true, leftFollow: false });
    expect(await following(c, f.who)).toBe(true);
    expect(
      await client.follow.findMany({ where: { userId: f.userId }, orderBy: { startedAt: 'asc' } }),
    ).toMatchObject([{ endedBy: 'link' }, { endedBy: null }]);
  });

  it('ends a paying member’s e-mails only', async () => {
    const c = await club();
    const f = await fan();
    const t = encodeURIComponent(
      signUnsubscribe(test.config.emailLinkKey, {
        userId: f.userId,
        creatorId: c.creatorId,
        kind: 'new_post',
      }),
    );
    const ended = await test.app.inject({
      method: 'POST',
      url: `/v1/notifications/unsubscribe?t=${t}`,
    });
    expect(ended.json()).toMatchObject({ email: false, leftFollow: false });
    // Taking it back follows no one who never followed.
    const undone = await test.app.inject({
      method: 'PUT',
      url: `/v1/notifications/link?t=${t}`,
      payload: { email: true },
    });
    expect(undone.json()).toMatchObject({ email: true, leftFollow: false });
    expect(await client.follow.count({ where: { userId: f.userId } })).toBe(0);
  });

  it('lists the follow in the library, where the fan leaves too', async () => {
    const c = await club();
    const f = await fan();
    await ok(f.who, 'PUT', followUrl(c));
    tick();
    const library = await ok<{
      creators: { creatorId: string; memberships: { tierId: string; follow: boolean }[] }[];
    }>(f.who, 'GET', '/v1/me/library');
    const entry = library.creators.find((creator) => creator.creatorId === c.creatorId);
    expect(entry?.memberships).toMatchObject([{ tierId: c.freeTierId, follow: true }]);
  });

  it('ends the follows with the free tier and brings them back with «Rückgängig»', async () => {
    const c = await club();
    const [first, second] = [await fan(), await fan()];
    await ok(first.who, 'PUT', followUrl(c));
    await ok(second.who, 'PUT', followUrl(c));
    tick();
    await ok(second.who, 'DELETE', followUrl(c));
    tick();
    await ok(c.who, 'DELETE', `/v1/creators/${c.creatorId}/tiers/${c.freeTierId}`);
    expect(await following(c, first.who)).toBe(false);
    expect(
      await client.follow.findFirst({ where: { userId: first.userId }, select: { endedBy: true } }),
    ).toEqual({ endedBy: 'tier' });
    await refused(first.who, 'PUT', followUrl(c), 409, 'no_free_tier');

    tick();
    await ok(c.who, 'POST', `/v1/creators/${c.creatorId}/tiers/${c.freeTierId}/restore`);
    expect(await following(c, first.who)).toBe(true);
    // Who left before the deletion stays gone.
    expect(await following(c, second.who)).toBe(false);
  });

  it('ends the follow with the account', async () => {
    const c = await club();
    const f = await fan();
    await ok(f.who, 'PUT', followUrl(c));
    tick();
    const deleted = await db.deletion.deleteAccount({ userId: f.userId, at: clock });
    expect(deleted.status).toBe('deleted');
    const follow = await client.follow.findFirstOrThrow({ where: { userId: f.userId } });
    expect(follow.endedBy).toBe('account');
    expect(
      await client.entitlement.count({
        where: { userId: f.userId, OR: [{ endsAt: null }, { endsAt: { gt: clock } }] },
      }),
    ).toBe(0);
  });

  it('keeps the database rules: one running follow, of the free tier, ended once', async () => {
    const c = await club();
    const f = await fan();
    await ok(f.who, 'PUT', followUrl(c));
    const follow = await client.follow.findFirstOrThrow({ where: { userId: f.userId } });
    await expect(
      client.follow.create({
        data: { creatorId: c.creatorId, userId: f.userId, tierId: follow.tierId, startedAt: clock },
      }),
    ).rejects.toThrow();
    await expect(client.follow.delete({ where: { id: follow.id } })).rejects.toThrow(
      /cannot be deleted/,
    );
    tick();
    await client.follow.update({
      where: { id: follow.id },
      data: { endedAt: clock, endedBy: 'fan' },
    });
    await expect(
      client.follow.update({ where: { id: follow.id }, data: { endedBy: 'link' } }),
    ).rejects.toThrow(/only ends, once/);
    // A paid tier is never followed, and an entitlement names its own follow.
    const paid = await client.tier.create({
      data: { creatorId: c.creatorId, kind: 'paid', name: 'Gold', position: 9 },
    });
    await expect(
      client.follow.create({
        data: { creatorId: c.creatorId, userId: f.userId, tierId: paid.id, startedAt: clock },
      }),
    ).rejects.toThrow(/not of the free tier/);
    await expect(
      client.entitlement.create({
        data: {
          creatorId: c.creatorId,
          userId: f.userId,
          resourceType: 'tier',
          resourceId: follow.tierId,
          sourceType: 'follow',
          sourceId: follow.id,
          startsAt: follow.startedAt,
        },
      }),
    ).rejects.toThrow(/running follow/);
  });
});
