import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { loadApiConfig } from '@aera/config';
import {
  createPrismaClient,
  databaseFromClient,
  setPostRules,
  type Database,
  type PrismaClient,
} from '@aera/db';
import {
  createTestDatabase,
  payTestMembership,
  payTestOrder,
  type TestDatabase,
} from '@aera/db/testing';
import {
  MEASUREMENT_CONSENT_VERSION,
  SHORT_LINK_ALPHABET,
  SHORT_LINKS_PER_CREATOR,
} from '@aera/domain';
import { createMemoryProvider } from '@aera/payments/testing';
import { originCookie } from '../src/origins.js';
import { createTestApp, type TestApp } from './helpers.js';
import { ANONYMOUS, as, signIn, type Identity } from './sign-in.js';

/**
 * F-48: short links in the Studio, the arrival a page reports, the channel
 * a consenting fan's browser keeps and a purchase or membership keeps, and
 * the insights and members that show it.
 */

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let test: TestApp;
// The bookings of the test payments carry the database's time: the clock is real.
const clock = new Date();
const DAY = 24 * 60 * 60 * 1000;
const CLICKS = 3;
const BROWSER =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.1; rv:121.0) Gecko/20100101 Firefox/121.0';

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  const base = loadApiConfig().checkout;
  test = await createTestApp(
    {
      rateLimitPerMinute: 5000,
      origins: { keepDays: 30, clicksPerIpPerHour: CLICKS, visitsPerIpPerHour: CLICKS },
      checkout: { ...base, publishableKey: 'pk_test_memory', perIpPerHour: 1000 },
    },
    {
      db,
      pool: new pg.Pool({ connectionString: testDb.url, max: 2 }),
      provider: createMemoryProvider(),
      now: () => new Date(),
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
let addresses = 0;
const nextAddress = () => {
  addresses += 1;
  return `198.51.${Math.floor(addresses / 250)}.${(addresses % 250) + 1}`;
};

const cookieName = () => originCookie(test.config).name;

/** A live page with a post to buy and a tier to join; its owner signed in. */
async function page(live = true) {
  const ownerEmail = `${unique('owner')}@example.test`;
  const owner = await client.user.create({ data: { email: ownerEmail } });
  const slug = unique('herkunft');
  const row = await client.creator.create({
    // Video turns the membership area on.
    data: { slug, types: ['video'], members: { create: { userId: owner.id, role: 'owner' } } },
  });
  const creatorId = row.id;
  const tenant = db.forCreator(creatorId);
  await tenant.page.create({
    data: {
      creatorId,
      name: 'Mara Lindqvist',
      publishedAt: live ? new Date(clock.getTime() - DAY) : null,
    },
  });
  const post = await tenant.post.create({
    data: {
      creatorId,
      title: 'Studio-Session',
      lockedBody: 'Nur für Käufer',
      status: 'published',
      publishedAt: new Date(clock.getTime() - DAY),
    },
  });
  await setPostRules(
    tenant,
    creatorId,
    post.id,
    [{ kind: 'purchase', tierIds: [], availableFrom: null }],
    new Date(clock.getTime() - DAY),
  );
  const postPrice = await tenant.price.create({
    data: { creatorId, postId: post.id, amount: 500, currency: 'CHF' },
  });
  const tier = await tenant.tier.create({
    data: { creatorId, kind: 'paid', name: 'Gold', position: 1 },
  });
  const tierPrice = await tenant.price.create({
    data: { creatorId, tierId: tier.id, amount: 700, currency: 'CHF', interval: 'month' },
  });
  const who = await signIn(test, ownerEmail, { remoteAddress: nextAddress() });
  return { creatorId, slug, tenant, post, postPrice, tier, tierPrice, who };
}

type Page = Awaited<ReturnType<typeof page>>;

/** A signed-in fan; with consent to the measurement in the given version, or none. */
async function fan(consent: string | null = MEASUREMENT_CONSENT_VERSION) {
  const email = `${unique('fan')}@example.test`;
  const who = await signIn(test, email, { remoteAddress: nextAddress() });
  const user = await client.user.findUniqueOrThrow({ where: { email } });
  if (consent !== null) {
    await db.onboarding.setMeasurementConsent(user.id, { version: consent, at: clock });
  }
  return { ...who, userId: user.id };
}

interface Funnel {
  visits: number;
  previewViews: number;
  checkouts: number;
  members: number;
}

async function insightsOf(p: Page) {
  const response = await test.app.inject(
    as(p.who, { method: 'GET', url: `/v1/creators/${p.creatorId}/insights` }),
  );
  expect(response.statusCode, response.body).toBe(200);
  return response.json<{ funnel: Funnel }>();
}

function visit(
  who: Identity,
  p: Page,
  body: { link?: string | null; source?: string | null; referrer?: string | null },
  options: { cookie?: string; agent?: string; remoteAddress?: string } = {},
) {
  return test.app.inject(
    as(who, {
      method: 'POST',
      url: `/v1/pages/${p.slug}/visit`,
      remoteAddress: options.remoteAddress ?? nextAddress(),
      headers: { 'user-agent': options.agent ?? BROWSER },
      cookies: options.cookie === undefined ? {} : { [cookieName()]: options.cookie },
      payload: { link: null, source: null, referrer: null, ...body },
    }),
  );
}

/** What a visit did to the channel in the browser: kept, dropped, or nothing. */
function kept(response: Awaited<ReturnType<typeof visit>>) {
  expect(response.statusCode, response.body).toBe(204);
  const set = response.cookies.find((cookie) => cookie.name === cookieName());
  if (set === undefined) return 'nothing';
  return set.value === '' ? 'dropped' : set;
}

async function makeLink(p: Page, name: string) {
  const response = await test.app.inject(
    as(p.who, {
      method: 'POST',
      url: `/v1/creators/${p.creatorId}/short-links`,
      payload: { name },
    }),
  );
  expect(response.statusCode, response.body).toBe(201);
  return response.json<{ id: string; code: string; name: string; clicks: number }>();
}

async function links(p: Page) {
  const response = await test.app.inject(
    as(p.who, { method: 'GET', url: `/v1/creators/${p.creatorId}/short-links` }),
  );
  expect(response.statusCode, response.body).toBe(200);
  return response.json<{
    links: { id: string; code: string; name: string; recentClicks: number; clicks: number }[];
    max: number;
  }>();
}

describe('short links in the Studio (F-48)', () => {
  it('makes, lists and deletes the links of the team’s page', async () => {
    const p = await page();
    const made = await makeLink(p, '  instagram ');
    expect(made).toMatchObject({ name: 'Instagram', clicks: 0 });
    expect(made.code).toMatch(/^[a-hjkmnp-z2-9]{7}$/);
    await makeLink(p, 'Newsletter Dezember');
    const listed = await links(p);
    expect(listed.max).toBe(SHORT_LINKS_PER_CREATOR);
    expect(listed.links.map((link) => link.name)).toEqual(['Newsletter Dezember', 'Instagram']);
    for (const name of ['', '   ', 'x'.repeat(41), 'a\nb']) {
      const refused = await test.app.inject(
        as(p.who, {
          method: 'POST',
          url: `/v1/creators/${p.creatorId}/short-links`,
          payload: { name },
        }),
      );
      expect(refused.statusCode, name).toBe(422);
      expect(refused.json<{ error: { code: string } }>().error.code).toBe('channel_name');
    }
    const other = await page();
    const foreign = await test.app.inject(
      as(other.who, {
        method: 'DELETE',
        url: `/v1/creators/${p.creatorId}/short-links/${made.id}`,
      }),
    );
    expect(foreign.statusCode).toBe(404);
    const gone = await test.app.inject(
      as(p.who, { method: 'DELETE', url: `/v1/creators/${p.creatorId}/short-links/${made.id}` }),
    );
    expect(gone.statusCode).toBe(204);
    const again = await test.app.inject(
      as(p.who, { method: 'DELETE', url: `/v1/creators/${p.creatorId}/short-links/${made.id}` }),
    );
    expect(again.statusCode).toBe(404);
    expect((await links(p)).links.map((link) => link.name)).toEqual(['Newsletter Dezember']);
  });

  it('keeps no more links than a page may have', async () => {
    const p = await page();
    for (let index = 0; index < SHORT_LINKS_PER_CREATOR; index += 1) {
      // A code of its own per link: the index written in the code's letters.
      let code = '';
      for (
        let rest = index;
        code.length < 7;
        rest = Math.floor(rest / SHORT_LINK_ALPHABET.length)
      ) {
        code = (SHORT_LINK_ALPHABET[rest % SHORT_LINK_ALPHABET.length] ?? 'a') + code;
      }
      const made = await db.origins.createLink(
        p.creatorId,
        { code, name: `Kanal ${index}` },
        SHORT_LINKS_PER_CREATOR,
      );
      expect(made.kind).toBe('created');
    }
    const full = await test.app.inject(
      as(p.who, {
        method: 'POST',
        url: `/v1/creators/${p.creatorId}/short-links`,
        payload: { name: 'Einer zu viel' },
      }),
    );
    expect(full.statusCode).toBe(409);
    expect(full.json<{ error: { code: string } }>().error.code).toBe('short_links_full');
  });
});

describe('arrivals on a page (F-48)', () => {
  it('counts clicks on a short link for everyone but the team and programs', async () => {
    const p = await page();
    const link = await makeLink(p, 'YouTube');
    expect(kept(await visit(ANONYMOUS, p, { link: link.code }))).toBe('nothing');
    expect(kept(await visit(await fan(null), p, { link: link.code }))).toBe('nothing');
    expect(kept(await visit(p.who, p, { link: link.code }))).toBe('nothing');
    expect(kept(await visit(ANONYMOUS, p, { link: link.code }, { agent: 'Googlebot/2.1' }))).toBe(
      'nothing',
    );
    expect(kept(await visit(ANONYMOUS, p, { link: link.code }, { agent: '' }))).toBe('nothing');
    // An unknown code is no click.
    expect(kept(await visit(ANONYMOUS, p, { link: 'zzzzzzz' }))).toBe('nothing');
    expect((await links(p)).links[0]).toMatchObject({ recentClicks: 2, clicks: 2 });
  });

  it('counts arrivals for «Vom Besuch zum Mitglied», not the team’s or a program’s (F-87)', async () => {
    const p = await page();
    expect(kept(await visit(ANONYMOUS, p, {}))).toBe('nothing');
    await visit(ANONYMOUS, p, { referrer: 'https://www.google.com/' });
    await visit(await fan(null), p, {});
    await visit(p.who, p, {});
    await visit(ANONYMOUS, p, {}, { agent: 'Googlebot/2.1' });
    // One address counts up to the limit an hour.
    const remoteAddress = nextAddress();
    for (let index = 0; index < CLICKS + 2; index += 1) {
      await visit(ANONYMOUS, p, {}, { remoteAddress });
    }
    expect((await insightsOf(p)).funnel).toEqual({
      visits: 3 + CLICKS,
      previewViews: 0,
      checkouts: 0,
      members: 0,
    });
    // A page that is not live counts nothing.
    const hidden = await page(false);
    expect((await visit(ANONYMOUS, hidden, {})).statusCode).toBe(404);
    expect(await client.pageVisitDay.count({ where: { creatorId: hidden.creatorId } })).toBe(0);
  });

  it('counts the clicks of one IP address up to the limit', async () => {
    const p = await page();
    const link = await makeLink(p, 'Twitch');
    const remoteAddress = nextAddress();
    for (let index = 0; index < CLICKS + 2; index += 1) {
      await visit(ANONYMOUS, p, { link: link.code }, { remoteAddress });
    }
    expect((await links(p)).links[0]?.clicks).toBe(CLICKS);
  });

  it('keeps the channel only in the browser of a fan who consents to the current text', async () => {
    const p = await page();
    const link = await makeLink(p, 'Instagram');
    const set = kept(await visit(await fan(), p, { link: link.code }));
    expect(set).toMatchObject({
      value: 'named:Instagram',
      httpOnly: true,
      path: '/v1/',
      maxAge: 30 * 24 * 60 * 60,
      sameSite: 'Lax',
    });
    expect(set).not.toHaveProperty('domain');
    // A consent to the text before the channel counts for nothing here.
    expect(kept(await visit(await fan('messung-2026-12'), p, { link: link.code }))).toBe('nothing');
    // Without consent, a channel left from before is dropped.
    expect(kept(await visit(await fan(null), p, {}, { cookie: 'search' }))).toBe('dropped');
    expect(kept(await visit(ANONYMOUS, p, {}, { cookie: 'search' }))).toBe('dropped');
  });

  it('takes utm_source, then a search engine, else «Direkt»; a step on the page keeps it', async () => {
    const p = await page();
    const person = await fan();
    const value = async (body: Parameters<typeof visit>[2], cookie?: string) => {
      const result = kept(await visit(person, p, body, cookie === undefined ? {} : { cookie }));
      return typeof result === 'string' ? result : result.value;
    };
    expect(
      await value({ source: 'newsletter', referrer: 'https://www.google.ch/' }, 'direct'),
    ).toBe('named:newsletter');
    expect(await value({ referrer: 'https://www.google.ch/search?q=mara' }, 'direct')).toBe(
      'search',
    );
    expect(await value({ referrer: 'https://www.instagram.com/' })).toBe('direct');
    expect(await value({})).toBe('direct');
    const own = `https://${p.slug}.${test.config.domain}/beitraege`;
    expect(await value({ referrer: own }, 'direct')).toBe('nothing');
  });

  it('keeps a channel when nothing names one, as on a reload; a search replaces it', async () => {
    const p = await page();
    const person = await fan();
    const instagram = 'named:Instagram';
    expect(kept(await visit(person, p, {}, { cookie: instagram }))).toBe('nothing');
    expect(
      kept(await visit(person, p, { referrer: 'https://l.instagram.com/' }, { cookie: instagram })),
    ).toBe('nothing');
    const searched = kept(
      await visit(person, p, { referrer: 'https://www.bing.com/' }, { cookie: instagram }),
    );
    expect(typeof searched === 'string' ? searched : searched.value).toBe('search');
    // What the browser keeps that is no channel counts as none.
    const repaired = kept(await visit(person, p, {}, { cookie: 'named:' }));
    expect(typeof repaired === 'string' ? repaired : repaired.value).toBe('direct');
  });

  it('answers nothing for a page that is not live', async () => {
    const p = await page(false);
    expect((await visit(ANONYMOUS, p, {})).statusCode).toBe(404);
    const bad = await test.app.inject({
      method: 'POST',
      url: `/v1/pages/${p.slug}/visit`,
      payload: { link: 'x'.repeat(30) },
    });
    expect(bad.statusCode).toBe(400);
  });
});

describe('the channel of a purchase and a membership (F-48)', () => {
  function buy(who: Identity, p: Page, cookie?: string) {
    return test.app.inject(
      as(who, {
        method: 'POST',
        url: `/v1/creators/${p.creatorId}/checkout`,
        remoteAddress: nextAddress(),
        cookies: cookie === undefined ? {} : { [cookieName()]: cookie },
        payload: {
          kind: 'post',
          postId: p.post.id,
          currency: 'CHF',
          locale: 'de-CH',
          returnUrl: `${test.config.webOrigin}/${p.slug}`,
        },
      }),
    );
  }

  const originOf = (orderId: string) =>
    client.saleOrigin.findFirst({
      where: { orderId },
      select: { channelKind: true, channelName: true },
    });

  it('keeps the browser’s channel for a consenting fan’s purchase, and nothing else', async () => {
    const p = await page();
    const person = await fan();
    const opened = await buy(person, p, 'named:Instagram');
    expect(opened.statusCode, opened.body).toBe(201);
    expect(await originOf(opened.json<{ orderId: string }>().orderId)).toEqual({
      channelKind: 'named',
      channelName: 'Instagram',
    });
    const without = await buy(await fan(null), p, 'search');
    expect(await originOf(without.json<{ orderId: string }>().orderId)).toBeNull();
    const older = await buy(await fan('messung-2026-12'), p, 'search');
    expect(await originOf(older.json<{ orderId: string }>().orderId)).toBeNull();
    const forged = await buy(await fan(), p, 'named:%0Aboom');
    expect(forged.statusCode).toBe(201);
    expect(await originOf(forged.json<{ orderId: string }>().orderId)).toBeNull();
    const guest = await test.app.inject({
      method: 'POST',
      url: `/v1/creators/${p.creatorId}/checkout`,
      remoteAddress: nextAddress(),
      cookies: { [cookieName()]: 'search' },
      payload: {
        kind: 'post',
        postId: p.post.id,
        currency: 'CHF',
        locale: 'de-CH',
        returnUrl: `${test.config.webOrigin}/${p.slug}`,
        email: `${unique('gast')}@example.test`,
        ageConfirmed: true,
      },
    });
    expect(guest.statusCode, guest.body).toBe(201);
    expect(await client.saleOrigin.count({ where: { creatorId: p.creatorId } })).toBe(1);
  });

  it('keeps the channel of a membership', async () => {
    const p = await page();
    const person = await fan();
    const joined = await test.app.inject(
      as(person, {
        method: 'POST',
        url: `/v1/creators/${p.creatorId}/subscriptions`,
        remoteAddress: nextAddress(),
        cookies: { [cookieName()]: 'search' },
        payload: {
          tierId: p.tier.id,
          interval: 'month',
          currency: 'CHF',
          locale: 'de-CH',
          returnUrl: `${test.config.webOrigin}/${p.slug}`,
        },
      }),
    );
    expect(joined.statusCode, joined.body).toBe(201);
    const { subscriptionId } = joined.json<{ subscriptionId: string }>();
    expect(
      await client.saleOrigin.findFirst({
        where: { subscriptionId },
        select: { channelKind: true, userId: true },
      }),
    ).toEqual({ channelKind: 'search', userId: person.userId });
    // The checkout is open, nothing paid yet (F-87).
    expect((await insightsOf(p)).funnel).toEqual({
      visits: 0,
      previewViews: 0,
      checkouts: 1,
      members: 0,
    });
  });

  it('shows members and revenue by channel, and the channel of each member', async () => {
    const p = await page();
    const a = await fan();
    const b = await fan(null);
    const joinedA = await payTestMembership(p.tenant, {
      tierId: p.tier.id,
      priceId: p.tierPrice.id,
      userId: a.userId,
    });
    await db.origins.record(
      p.creatorId,
      a.userId,
      { subscriptionId: joinedA.membership.id },
      { kind: 'named', name: 'Instagram' },
    );
    await payTestMembership(p.tenant, {
      tierId: p.tier.id,
      priceId: p.tierPrice.id,
      userId: b.userId,
    });
    const order = await payTestOrder(p.tenant, {
      kind: 'post',
      postId: p.post.id,
      priceId: p.postPrice.id,
      amount: 500,
      currency: 'CHF',
      buyer: { kind: 'user', userId: a.userId },
      locale: 'de-CH',
    });
    await db.origins.record(
      p.creatorId,
      a.userId,
      { orderId: order.id },
      { kind: 'search', name: null },
    );
    const insights = await test.app.inject(
      as(p.who, { method: 'GET', url: `/v1/creators/${p.creatorId}/insights` }),
    );
    expect(insights.statusCode, insights.body).toBe(200);
    const figures = insights.json<{
      membersByChannel: {
        channel: { kind: string; name: string | null } | null;
        members: number;
      }[];
      byChannel: {
        channel: { kind: string; name: string | null } | null;
        revenue: { amount: number };
      }[];
      funnel: Funnel;
    }>();
    // Two memberships opened and paid (F-87).
    expect(figures.funnel).toEqual({ visits: 0, previewViews: 0, checkouts: 2, members: 2 });
    expect(figures.membersByChannel).toEqual([
      { channel: { kind: 'named', name: 'Instagram' }, members: 1 },
      { channel: null, members: 1 },
    ]);
    expect(
      figures.byChannel.map((row) => [
        row.channel?.name ?? row.channel?.kind ?? null,
        row.revenue.amount,
      ]),
    ).toEqual([
      // A tie goes by key: the unknown channel first.
      [null, 700],
      ['Instagram', 700],
      ['search', 500],
    ]);
    const member = await test.app.inject(
      as(p.who, { method: 'GET', url: `/v1/creators/${p.creatorId}/members/${a.userId}` }),
    );
    expect(member.json<{ origin: unknown }>().origin).toEqual({ kind: 'named', name: 'Instagram' });
    const listed = await test.app.inject(
      as(p.who, { method: 'GET', url: `/v1/creators/${p.creatorId}/members` }),
    );
    const origins = Object.fromEntries(
      listed
        .json<{ members: { userId: string; origin: { name: string | null } | null }[] }>()
        .members.map((row) => [row.userId, row.origin?.name ?? null]),
    );
    expect(origins).toEqual({ [a.userId]: 'Instagram', [b.userId]: null });
  });
});
