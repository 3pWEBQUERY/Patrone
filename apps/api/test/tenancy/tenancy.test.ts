import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import pg from 'pg';
import { loadApiConfig } from '@aera/config';
import { createPrismaClient, databaseFromClient, type Database, type PrismaClient } from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { createMemoryProvider, TEST_WEBHOOK_SECRET } from '@aera/payments/testing';
import {
  MissingAuthError,
  MissingTenancyError,
  registeredRoutes,
  requireRouteDeclarations,
} from '../../src/tenancy.js';
import { authConfig, createTestApp, type TestApp } from '../helpers.js';
import { ANONYMOUS, as, signIn, type Identity } from '../sign-in.js';
import { MATRIX } from './matrix.js';
import { findLeaks, seedWorld, type World } from './world.js';

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let world: World;
let test: TestApp;

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  world = await seedWorld(client, db);
  // Every entry signs in afresh; the limits must not get in the way.
  test = await createTestApp(
    {
      rateLimitPerMinute: 10_000,
      // Payments on, against a provider in memory: the routes do their real work.
      stripe: {
        secretKey: 'sk_test_memory',
        webhookSecret: TEST_WEBHOOK_SECRET,
        connectedWebhookSecret: null,
        livemode: false,
        endpoint: null,
        testClocks: false,
      },
      checkout: { ...loadApiConfig().checkout, publishableKey: 'pk_test_memory' },
      auth: authConfig({
        limits: {
          linksPerAddressPerHour: 10_000,
          requestsPerIpPerHour: 10_000,
          secondFactorAttemptsPerAccountPerHour: 10_000,
        },
      }),
    },
    {
      db,
      pool: new pg.Pool({ connectionString: testDb.url, max: 2 }),
      provider: createMemoryProvider(),
    },
  );
  await test.app.ready();
});

afterAll(async () => {
  await test.close();
  await client.$disconnect();
  await testDb.drop();
});

const keyOf = (route: { method: string; url: string }) => `${route.method} ${route.url}`;

describe('tenant matrix (criterion 15)', () => {
  it('has exactly one entry per route, with the declarations of the route', () => {
    const routes = registeredRoutes(test.app);
    expect(routes.length).toBeGreaterThan(0);
    expect(routes.map(keyOf).sort()).toEqual(Object.keys(MATRIX).sort());
    for (const route of routes) {
      expect(MATRIX[keyOf(route)]?.tenancy, keyOf(route)).toBe(route.tenancy.kind);
      expect(MATRIX[keyOf(route)]?.auth, keyOf(route)).toBe(route.auth);
    }
  });

  it('seeded creator A with the data the probes must not reveal', async () => {
    // F-05 added A's question with its answer (and its id); F-48 A's short link; F-92 A's promo code;
    // F-94 A's forum; F-95 its label, rule and a member's report to the team.
    // F-96 two rows of the bell at A. F-98 a member's report on A's channel message.
    expect(world.markers).toHaveLength(127);
    expect(await client.shortLink.count({ where: { creatorId: world.a.creatorId } })).toBe(1);
    expect(await client.faqEntry.count({ where: { creatorId: world.a.creatorId } })).toBe(1);
    expect(await client.post.count({ where: { creatorId: world.a.creatorId } })).toBe(3);
    expect(await client.collectionPost.count({ where: { creatorId: world.a.creatorId } })).toBe(1);
    expect(await client.postTag.count({ where: { creatorId: world.a.creatorId } })).toBe(1);
    expect(await client.media.count({ where: { creatorId: world.a.creatorId } })).toBe(7);
    expect(await client.chatMessageMedia.count({ where: { creatorId: world.a.creatorId } })).toBe(
      1,
    );
    expect(await client.forumTopic.count({ where: { creatorId: world.a.creatorId } })).toBe(2);
    expect(await client.forumReport.count({ where: { creatorId: world.a.creatorId } })).toBe(1);
    expect(await client.playbackPosition.count({ where: { creatorId: world.a.creatorId } })).toBe(
      1,
    );
    expect(await client.dataExport.count({ where: { userId: world.a.fanId } })).toBe(1);
    expect(await client.product.count({ where: { creatorId: world.a.creatorId } })).toBe(1);
    // A payment's two entries, the four of the paid membership's first invoice
    // and the three of the part of it refunded.
    expect(await client.ledgerEntry.count({ where: { creatorId: world.a.creatorId } })).toBe(9);
    // The manual one and the paid membership's.
    expect(await client.entitlement.count({ where: { creatorId: world.a.creatorId } })).toBe(2);
    expect(await client.memberNote.count({ where: { creatorId: world.a.creatorId } })).toBe(1);
    expect(await client.payoutAccount.count({ where: { creatorId: world.a.creatorId } })).toBe(1);
    expect(await client.payout.count({ where: { creatorId: world.a.creatorId } })).toBe(1);
    expect(await client.order.count({ where: { creatorId: world.a.creatorId } })).toBe(3);
    expect(await client.subscription.count({ where: { creatorId: world.a.creatorId } })).toBe(3);
    expect(
      await client.subscriptionPayment.count({ where: { creatorId: world.a.creatorId } }),
    ).toBe(1);
    expect(await client.conversation.count({ where: { creatorId: world.a.creatorId } })).toBe(1);
    expect(await client.message.count({ where: { creatorId: world.a.creatorId } })).toBe(2);
    expect(await client.replyTemplate.count({ where: { creatorId: world.a.creatorId } })).toBe(1);
  });

  for (const [key, entry] of Object.entries(MATRIX)) {
    it(`${key} reveals nothing of creator A to an outsider`, async () => {
      const probes = entry.probes(world);
      expect(probes.length, 'every route needs at least one probe').toBeGreaterThan(0);
      // Fresh sessions per entry: a probe may sign its identity out.
      const outsiders: Identity[] = [
        ANONYMOUS,
        await signIn(test, world.b.ownerEmail),
        await signIn(test, world.outsiderFanEmail),
      ];
      for (const identity of outsiders) {
        for (const probe of probes) {
          const response = await test.app.inject(as(identity, probe));
          const label = `${key} as ${identity.name} answered ${response.statusCode}`;
          expect(response.statusCode, label).toBeLessThan(500);
          expect(findLeaks(world.markers, response), label).toEqual([]);
        }
      }
    });
  }

  it('left the rows of the bell at A unread after all probes', async () => {
    const rows = await client.bellItem.findMany({
      where: { id: { in: [world.a.bellMentionId, world.a.bellAnswerId] } },
      select: { readAt: true },
    });
    expect(rows).toEqual([{ readAt: null }, { readAt: null }]);
  });

  it('left A’s orders as they were after all probes', async () => {
    const orders = await client.order.findMany({
      where: { creatorId: world.a.creatorId },
      select: { id: true, status: true },
      orderBy: { amount: 'asc' },
    });
    expect(orders).toEqual([
      { id: world.a.messageOrderId, status: 'open' },
      { id: world.a.orderId, status: 'open' },
      { id: world.a.guestOrderId, status: 'open' },
    ]);
    expect(await client.order.count()).toBe(3);
  });

  it('left A’s refunds as they were after all probes', async () => {
    const refunds = await client.refund.findMany({
      select: { id: true, status: true, amount: true, creditNoteNumber: true },
    });
    expect(refunds).toEqual([
      {
        id: world.a.refundId,
        status: 'succeeded',
        amount: 100n,
        creditNoteNumber: world.a.creditNoteNumber,
      },
    ]);
    expect(test.paymentJobs.refunds).toEqual([]);
  });

  it('left A’s memberships as they were after all probes', async () => {
    const memberships = await client.subscription.findMany({
      where: { creatorId: world.a.creatorId },
      select: { id: true, status: true },
    });
    expect(memberships).toEqual(
      expect.arrayContaining([
        { id: world.a.membershipId, status: 'incomplete' },
        { id: world.a.guestMembershipId, status: 'incomplete' },
        { id: world.a.paidMembershipId, status: 'active' },
      ]),
    );
    expect(await client.subscription.count()).toBe(3);
  });

  it('left A’s files where they were after all probes', async () => {
    const files = await client.media.findMany({
      where: { creatorId: world.a.creatorId },
      select: { status: true, deletedAt: true },
    });
    expect(files).toEqual([
      { status: 'ready', deletedAt: null },
      { status: 'ready', deletedAt: null },
      { status: 'ready', deletedAt: null },
      { status: 'ready', deletedAt: null },
      { status: 'ready', deletedAt: null },
      { status: 'ready', deletedAt: null },
      { status: 'ready', deletedAt: null },
    ]);
    expect(test.mediaJobs.queued).toEqual([]);
  });

  it('left A’s forum as it was after all probes', async () => {
    const creatorId = world.a.creatorId;
    expect(await client.forum.count({ where: { creatorId } })).toBe(1);
    expect(await client.forum.count({ where: { creatorId: world.b.creatorId } })).toBe(0);
    expect(
      await client.forumTopic.findMany({
        where: { creatorId },
        orderBy: { id: 'asc' },
        select: { id: true, removedAt: true, score: true, replyCount: true },
      }),
    ).toEqual([
      { id: world.a.forumTopicId, removedAt: null, score: 0, replyCount: 1 },
      { id: world.a.forumPollId, removedAt: null, score: 0, replyCount: 0 },
    ]);
    expect(await client.forumReply.count({ where: { creatorId, removedAt: null } })).toBe(2);
    // The answer that waits still waits: nobody outside released or declined it.
    expect(
      await client.forumReply.findUniqueOrThrow({
        where: { id: world.a.forumHeldReplyId },
        select: { heldAt: true, removedAt: true },
      }),
    ).toMatchObject({ heldAt: expect.any(Date), removedAt: null });
    expect(await client.forumTopicVote.count()).toBe(0);
    expect(await client.forumReplyVote.count()).toBe(0);
    expect(await client.forumPollVote.count()).toBe(0);
    expect(await client.forumTopicMedia.count({ where: { creatorId } })).toBe(1);
  });

  it('left A’s offers and main currency as they were after all probes', async () => {
    const creatorId = world.a.creatorId;
    const creator = await client.creator.findUniqueOrThrow({ where: { id: creatorId } });
    expect(creator.currency.trim()).toBe('CHF');
    const tiers = await client.tier.findMany({
      where: { creatorId },
      select: { id: true, name: true, benefits: true, deletedAt: true },
    });
    expect(tiers).toEqual([
      { id: world.a.tierId, name: world.a.tierName, benefits: [], deletedAt: null },
    ]);
    const products = await client.product.findMany({
      where: { creatorId },
      select: { id: true, name: true, deletedAt: true },
    });
    expect(products).toEqual([
      { id: world.a.productId, name: world.a.productName, deletedAt: null },
    ]);
    const prices = await client.price.findMany({
      where: { creatorId },
      select: { amount: true, supersededAt: true },
      orderBy: { amount: 'asc' },
    });
    // A message's price and the price of the picture in A's answer (section 24).
    expect(prices).toEqual([
      { amount: 650, supersededAt: null },
      { amount: 1_200, supersededAt: null },
      { amount: 1_350, supersededAt: null },
      { amount: 2_400, supersededAt: null },
    ]);
    const inbox = await client.inboxSettings.findUniqueOrThrow({ where: { creatorId } });
    expect(inbox.writers).toBe('members_free');
    const conversation = await client.conversation.findUniqueOrThrow({
      where: { id: world.a.conversationId },
      select: { lastMessageAt: true },
    });
    const messages = await client.message.findMany({
      where: { creatorId },
      select: { id: true, body: true, lockedAt: true },
      orderBy: { createdAt: 'asc' },
    });
    expect(messages).toEqual([
      { id: world.a.fanMessageId, body: world.a.fanMessage, lockedAt: null },
      { id: world.a.answerId, body: world.a.answer, lockedAt: null },
    ]);
    expect(conversation.lastMessageAt).toEqual(
      (await client.message.findUniqueOrThrow({ where: { id: world.a.answerId } })).createdAt,
    );
    const templates = await client.replyTemplate.findMany({
      where: { creatorId },
      select: { name: true, body: true },
    });
    expect(templates).toEqual([{ name: world.a.templateName, body: world.a.templateBody }]);
    expect(test.inboxJobs.notified).toEqual([]);
    // Nobody outside read, blocked, reported or chose e-mails at A's inbox.
    const read = await client.conversation.findUniqueOrThrow({
      where: { id: world.a.conversationId },
      select: { creatorReadAt: true, fanReadAt: true },
    });
    expect(read).toEqual({ creatorReadAt: null, fanReadAt: null });
    expect(await client.inboxBlock.count({ where: { creatorId } })).toBe(0);
    expect(await client.report.count({ where: { creatorId, targetType: 'message' } })).toBe(0);
    expect(
      await client.notificationPref.count({
        where: { creatorId, kind: { in: ['inbox_paid', 'inbox_free'] } },
      }),
    ).toBe(0);
    expect(await client.messageAttachment.count({ where: { creatorId } })).toBe(1);
    const links = await client.productFile.findMany({ select: { productId: true, mediaId: true } });
    expect(links).toEqual([{ productId: world.a.productId, mediaId: world.a.productFileId }]);
    const keys = await client.licenseKey.findMany({ select: { value: true } });
    expect(keys).toEqual([{ value: world.a.licenseKey }]);
  });

  it('left A’s page as it was after all probes', async () => {
    const page = await client.page.findUniqueOrThrow({
      where: { creatorId: world.a.creatorId },
      select: { name: true, tagline: true, about: true },
    });
    expect(page).toEqual({
      name: world.a.pageName,
      tagline: world.a.pageTagline,
      about: world.a.pageAbout,
    });
    const theme = await client.theme.findUniqueOrThrow({ where: { creatorId: world.a.creatorId } });
    expect(theme.accentColor).toBe('#6b4a7a');
    expect(await client.pageSection.count({ where: { creatorId: world.a.creatorId } })).toBe(0);
    expect(await client.tipSettings.count({ where: { creatorId: world.a.creatorId } })).toBe(0);
    // F-05: A's question stays as it was, and the FAQ stays hidden.
    const faq = await client.faqEntry.findMany({
      where: { creatorId: world.a.creatorId },
      select: { id: true, position: true, question: true, answer: true },
    });
    expect(faq).toEqual([
      {
        id: world.a.faqEntryId,
        position: 0,
        question: world.a.faqQuestion,
        answer: world.a.faqAnswer,
      },
    ]);
    const shown = await client.page.findUniqueOrThrow({
      where: { creatorId: world.a.creatorId },
      select: { faqShown: true },
    });
    expect(shown.faqShown).toBe(false);
  });

  it('left A’s posts, answers, defaults and price templates as they were after all probes', async () => {
    const creatorId = world.a.creatorId;
    const posts = await client.post.findMany({
      where: { creatorId },
      orderBy: { title: 'asc' },
      select: { id: true, title: true, status: true, deletedAt: true, lockedBody: true },
    });
    expect(posts).toEqual([
      {
        id: world.a.audioPostId,
        title: world.a.audioPostTitle,
        status: 'published',
        deletedAt: null,
        lockedBody: '',
      },
      {
        id: world.a.pollPostId,
        title: world.a.pollTitle,
        status: 'published',
        deletedAt: null,
        lockedBody: '',
      },
      {
        id: world.a.membersPostId,
        title: world.a.membersPostTitle,
        status: 'published',
        deletedAt: null,
        lockedBody: world.a.membersPostLocked,
      },
    ]);
    const rules = await client.postAccessRule.findMany({
      where: { creatorId },
      select: { postId: true, kind: true, supersededAt: true },
      orderBy: { kind: 'asc' },
    });
    expect(rules).toHaveLength(3);
    expect(rules).toEqual(
      expect.arrayContaining([
        { postId: world.a.pollPostId, kind: 'public', supersededAt: null },
        { postId: world.a.membersPostId, kind: 'members', supersededAt: null },
        { postId: world.a.audioPostId, kind: 'members', supersededAt: null },
      ]),
    );
    const held = await client.postMedia.findMany({ select: { postId: true, mediaId: true } });
    expect(held).toHaveLength(2);
    expect(held).toEqual(
      expect.arrayContaining([
        { postId: world.a.membersPostId, mediaId: world.a.mediaId },
        { postId: world.a.audioPostId, mediaId: world.a.audioMediaId },
      ]),
    );
    // Where A's fan stopped, and their export, are as they were.
    expect(
      await client.playbackPosition.findMany({ select: { userId: true, positionMs: true } }),
    ).toEqual([{ userId: world.a.fanId, positionMs: 123_000 }]);
    expect(
      await client.dataExport.findMany({
        where: { userId: world.a.fanId },
        select: { id: true, status: true },
      }),
    ).toEqual([{ id: world.a.exportId, status: 'ready' }]);
    expect(await client.pollVote.count()).toBe(1);
    expect(await client.price.count({ where: { postId: { not: null } } })).toBe(0);
    expect(await client.postDefaults.count()).toBe(0);
    expect(await client.priceTemplate.findMany({ select: { id: true, name: true } })).toEqual([
      { id: world.a.priceTemplateId, name: world.a.priceTemplateName },
    ]);
  });

  it('left A’s short link as it was, without a click, after all probes (F-48)', async () => {
    expect(
      await client.shortLink.findMany({
        where: { creatorId: world.a.creatorId },
        select: { id: true, name: true },
      }),
    ).toEqual([{ id: world.a.shortLinkId, name: world.a.shortLinkName }]);
    expect(await client.shortLinkClickDay.count()).toBe(0);
    expect(await client.saleOrigin.count()).toBe(0);
    expect(await client.pageVisitDay.count({ where: { creatorId: world.a.creatorId } })).toBe(0);
  });

  it('left creator A signed in and A’s link unused after all probes', async () => {
    const session = await client.session.findUniqueOrThrow({
      where: { id: world.a.ownerSessionId },
      select: { revokedAt: true },
    });
    expect(session.revokedAt).toBeNull();
    expect(
      await client.signInLink.count({ where: { email: world.a.ownerEmail, usedAt: null } }),
    ).toBeGreaterThanOrEqual(1);
  });

  it('signs the outsiders in for real', async () => {
    const fan = await signIn(test, world.outsiderFanEmail);
    const response = await test.app.inject(as(fan, { method: 'GET', url: '/v1/auth/session' }));
    expect(response.json()).toMatchObject({
      signedIn: true,
      user: { email: world.outsiderFanEmail },
    });
    expect(
      await client.entitlement.count({ where: { user: { email: world.outsiderFanEmail } } }),
    ).toBe(0);
  });
});

describe('the leak detector', () => {
  it('finds markers in the body, in headers and without dashes', () => {
    const markers = ['geheim-kanal-a', '0193f1c2-aaaa-7bbb-8ccc-123456789abc'];
    expect(findLeaks(markers, { headers: {}, body: '{"slug":"Geheim-Kanal-A"}' })).toEqual([
      'geheim-kanal-a',
    ]);
    expect(
      findLeaks(markers, { headers: { 'x-ref': '0193F1C2AAAA7BBB8CCC123456789ABC' }, body: '' }),
    ).toEqual(['0193f1c2-aaaa-7bbb-8ccc-123456789abc']);
    expect(findLeaks(markers, { headers: {}, body: 'nothing here' })).toEqual([]);
  });

  it('catches a route that hands out another creator’s data', async () => {
    const leaky = await createTestApp(
      {},
      { db, pool: new pg.Pool({ connectionString: testDb.url, max: 1 }) },
    );
    try {
      leaky.app.get(
        '/v1/test-leak',
        {
          config: { tenancy: { kind: 'none', reason: 'Route of this test only' }, auth: 'public' },
        },
        async () =>
          db.withPlatformAccess(
            {
              actor: { kind: 'service', name: 'test.matrix' },
              action: 'test.leak',
              reason: 'Prove the detector works',
              target: { type: 'creator', id: world.a.creatorId },
            },
            (platform) => platform.creator.findUnique({ where: { id: world.a.creatorId } }),
          ),
      );
      const response = await leaky.app.inject({ method: 'GET', url: '/v1/test-leak' });
      expect(findLeaks(world.markers, response)).toEqual(
        expect.arrayContaining([world.a.creatorId, world.a.slug]),
      );
    } finally {
      await leaky.close();
    }
  });
});

describe('routes without a sign-in declaration', () => {
  it('stop the API from starting', () => {
    const app = Fastify();
    requireRouteDeclarations(app);
    expect(() =>
      app.get('/v1/open', { config: { tenancy: { kind: 'self' } } }, async () => 'x'),
    ).toThrow(MissingAuthError);
  });

  it('cannot serve platform staff without a second factor', () => {
    const app = Fastify();
    requireRouteDeclarations(app);
    expect(() =>
      app.get(
        '/v1/admin/weak',
        { config: { tenancy: { kind: 'platform', may: 'moderate' }, auth: 'signed_in' } },
        async () => 'x',
      ),
    ).toThrow(/serves platform staff without a second factor/);
    expect(() =>
      app.get(
        '/v1/admin/strong',
        { config: { tenancy: { kind: 'platform', may: 'moderate' }, auth: 'second_factor' } },
        async () => 'x',
      ),
    ).not.toThrow();
    expect(() =>
      app.get(
        '/v1/admin/anyone',
        {
          config: {
            tenancy: { kind: 'platform', may: 'everything' as 'moderate' },
            auth: 'second_factor',
          },
        },
        async () => 'x',
      ),
    ).toThrow(/serves platform staff without a permission/);
  });

  it('take cross-site posts only when public and with a reason', () => {
    const app = Fastify();
    requireRouteDeclarations(app);
    const tenancy = { kind: 'none', reason: 'Takes a form post' } as const;
    expect(() =>
      app.post(
        '/v1/cross/signed-in',
        { config: { tenancy, auth: 'signed_in', crossSitePost: 'A provider posts here' } },
        async () => 'x',
      ),
    ).toThrow(/takes cross-site posts/);
    expect(() =>
      app.post(
        '/v1/cross/no-reason',
        { config: { tenancy, auth: 'public', crossSitePost: ' ' } },
        async () => 'x',
      ),
    ).toThrow(/takes cross-site posts/);
    expect(() =>
      app.post(
        '/v1/cross/fine',
        { config: { tenancy, auth: 'public', crossSitePost: 'A provider posts here' } },
        async () => 'x',
      ),
    ).not.toThrow();
  });
});

describe('routes without a tenancy declaration', () => {
  it('stop the API from starting', async () => {
    const app = Fastify();
    requireRouteDeclarations(app);
    expect(() => app.get('/v1/forgotten', async () => 'x')).toThrow(MissingTenancyError);
    // Inside a plugin the error surfaces when the app starts.
    void app.register(async (child) => {
      child.get('/v1/nested', async () => 'x');
    });
    await expect(app.ready()).rejects.toThrow(MissingTenancyError);
  });

  it('need a reason when they serve no data', () => {
    const app = Fastify();
    requireRouteDeclarations(app);
    expect(() =>
      app.get(
        '/v1/vague',
        { config: { tenancy: { kind: 'none', reason: '  ' }, auth: 'public' } },
        async () => 'x',
      ),
    ).toThrow(/declares no tenancy/);
  });

  it('are listed with their declaration', async () => {
    const app = Fastify({ exposeHeadRoutes: false });
    requireRouteDeclarations(app);
    app.route({
      method: ['GET', 'POST'],
      url: '/v1/both',
      config: { tenancy: { kind: 'creator' }, auth: 'signed_in' },
      handler: async () => 'x',
    });
    await app.ready();
    expect(registeredRoutes(app)).toEqual([
      { method: 'GET', url: '/v1/both', tenancy: { kind: 'creator' }, auth: 'signed_in' },
      { method: 'POST', url: '/v1/both', tenancy: { kind: 'creator' }, auth: 'signed_in' },
    ]);
    expect(registeredRoutes(Fastify())).toEqual([]);
    await app.close();
  });
});
