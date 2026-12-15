import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Queue, UnrecoverableError, type Job } from 'bullmq';
import { unzipSync, strFromU8 } from 'fflate';
import { Redis } from 'ioredis';
import { randomBytes, randomUUID } from 'node:crypto';
import { pino } from 'pino';
import { createPlatformAccess } from '@aera/access';
import {
  answerConversation,
  createPrismaClient,
  databaseFromClient,
  openOrder,
  setPostMedia,
  setPostRules,
  type Database,
  type NewOrder,
  type PrismaClient,
  writeAsFan,
} from '@aera/db';
import { createTestDatabase, payTestOrder, type TestDatabase } from '@aera/db/testing';
import { EXPORT_PARTS } from '@aera/domain';
import {
  DATA_EXPORT_QUEUE,
  EMAIL_QUEUE,
  type DataExportJob,
  type DataExportReadyMail,
  type EmailJob,
} from '@aera/email';
import { createStorage, exportKey, type Storage } from '@aera/storage';
import {
  GIVE_UP_AFTER_MS,
  LEASE_MS,
  LOST_AFTER_MS,
  buildExport,
  dataExportProcessor,
  dataPageUrl,
  readme,
  startDataExportWorker,
  sweepDataExports,
  type DataExportDeps,
  type QueuedJob,
} from '../src/data-export.js';

/**
 * A person's export of their own data (BAUPLAN section 15, F-50) against a
 * database, the local bucket and Redis from docker-compose.yml: what goes
 * into the archive, that post titles follow the one access check, and how
 * an export is retried, handed back and given up.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const BUCKET = 'aera-test-worker';
const platform = { webOrigin: 'http://aera.localhost:3000', timeZone: 'Europe/Zurich' };
const redisUrl = process.env.REDIS_URL ?? '';

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let storage: Storage;
let clock = new Date('2026-12-11T12:00:00.000Z');
const now = () => clock;
const logLines: string[] = [];
const logger = pino({ level: 'info' }, { write: (line: string) => void logLines.push(line) });

function need(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set (see .env.example)`);
  return value;
}

interface Sent {
  readonly emails: QueuedJob<EmailJob>[];
  readonly exports: QueuedJob<DataExportJob>[];
}

function deps(overrides: Partial<DataExportDeps> = {}): { deps: DataExportDeps; sent: Sent } {
  const sent: Sent = { emails: [], exports: [] };
  return {
    sent,
    deps: {
      db,
      access: createPlatformAccess({ db, now }),
      storage,
      emails: { queue: async (jobs) => void sent.emails.push(...jobs) },
      exports: { queue: async (jobs) => void sent.exports.push(...jobs) },
      platform,
      keepDays: 7,
      logger,
      now,
      ...overrides,
    },
  };
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  storage = createStorage({
    endpoint: need('S3_ENDPOINT'),
    region: need('S3_REGION'),
    bucket: BUCKET,
    accessKeyId: need('S3_ACCESS_KEY_ID'),
    secretAccessKey: need('S3_SECRET_ACCESS_KEY'),
    forcePathStyle: true,
  });
  await storage.prepareBucket({ uploadOrigins: ['http://aera.localhost:3000'] });
});

afterAll(async () => {
  storage.close();
  await client.$disconnect();
  await testDb.drop();
});

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
  clock = new Date('2026-12-11T12:00:00.000Z');
  logLines.length = 0;
});

let counter = 0;
const unique = () => `${Date.now().toString(36)}${(counter++).toString(36)}`;
const at = (offset: number) => new Date(clock.getTime() + offset);

async function person(locale = 'de-CH') {
  return client.user.create({ data: { email: `fan-${unique()}@example.test`, locale } });
}

/**
 * A live page with a public poll the fan voted in, and an audio post for
 * gold the fan listened to while a member. The membership ended yesterday.
 */
async function scene(given?: { readonly id: string; readonly email: string }) {
  const owner = await person();
  const fan = given ?? (await person('en'));
  const slug = `mara-${unique()}`;
  const creator = await client.creator.create({
    data: { slug, members: { create: { userId: owner.id, role: 'owner' } } },
  });
  const creatorId = creator.id;
  const tenant = db.forCreator(creatorId);
  await tenant.page.create({ data: { creatorId, name: 'Mara Keller', publishedAt: at(-DAY) } });
  const gold = await tenant.tier.create({
    data: { creatorId, kind: 'paid', name: 'Gold', position: 1 },
  });
  await client.entitlement.create({
    data: {
      userId: fan.id,
      creatorId,
      resourceType: 'tier',
      resourceId: gold.id,
      sourceType: 'manual',
      startsAt: at(-30 * DAY),
      endsAt: at(-DAY),
    },
  });

  const poll = await tenant.post.create({
    data: {
      creatorId,
      title: 'Welche Folge?',
      kind: 'poll',
      status: 'published',
      publishedAt: at(-2 * DAY),
    },
  });
  await setPostRules(
    tenant,
    creatorId,
    poll.id,
    [{ kind: 'public', tierIds: [], availableFrom: null }],
    clock,
  );
  const option = await tenant.pollOption.create({
    data: { creatorId, postId: poll.id, position: 0, label: 'Die erste' },
  });
  await tenant.pollVote.create({
    data: { creatorId, postId: poll.id, userId: fan.id, optionId: option.id },
  });

  const episode = await tenant.post.create({
    data: {
      creatorId,
      title: 'Nur für Gold',
      kind: 'audio',
      status: 'published',
      publishedAt: at(-2 * DAY),
    },
  });
  await setPostRules(
    tenant,
    creatorId,
    episode.id,
    [{ kind: 'tiers', tierIds: [gold.id], availableFrom: null }],
    clock,
  );
  const media = await tenant.media.create({
    data: {
      creatorId,
      uploadedBy: owner.id,
      purpose: 'audio',
      status: 'ready',
      fileName: 'folge.mp3',
      declaredType: 'audio/mpeg',
      contentType: 'audio/mpeg',
      byteSize: 8192n,
      durationMs: 300_000,
      variants: [{ name: 'original', contentType: 'audio/mpeg', byteSize: 8192 }],
      createdAt: at(-3 * DAY),
      uploadExpiresAt: at(-3 * DAY + HOUR),
      processedAt: at(-3 * DAY + 2 * HOUR),
    },
  });
  await setPostMedia(tenant, creatorId, episode.id, [{ mediaId: media.id, locked: true }]);
  await tenant.playbackPosition.create({
    data: {
      creatorId,
      userId: fan.id,
      postId: episode.id,
      mediaId: media.id,
      positionMs: 61_000,
      updatedAt: at(-2 * DAY),
    },
  });
  return { creatorId, slug, owner, fan, gold, poll, episode, media };
}

/** The parts of an export as the person gets them. */
async function partsOf(userId: string, exportId: string) {
  const files = unzipSync(
    new Uint8Array((await read(exportKey(userId, exportId))) ?? Buffer.alloc(0)),
  );
  return (name: string): unknown =>
    JSON.parse(strFromU8(files[`${name}.json`] ?? new Uint8Array()));
}

async function read(key: string): Promise<Buffer | null> {
  const object = await storage.open(key);
  if (object === null) return null;
  const chunks: Buffer[] = [];
  for await (const chunk of object.body) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

async function rowOf(exportId: string) {
  return client.dataExport.findUniqueOrThrow({ where: { id: exportId } });
}

async function request(userId: string, locale: 'de-CH' | 'en' = 'en') {
  const { entry } = await db.exports.request(userId, locale, clock);
  return entry;
}

describe('the archive', () => {
  it('holds a README and one JSON file per part, and tells the person it is ready', async () => {
    const s = await scene();
    const asked = await request(s.fan.id);
    clock = at(MINUTE);
    const { deps: d, sent } = deps();

    const outcome = await buildExport(d, asked.id, { final: false });
    expect(outcome).toMatchObject({ kind: 'ready' });

    const stored = await read(exportKey(s.fan.id, asked.id));
    expect(stored).not.toBeNull();
    const files = unzipSync(new Uint8Array(stored ?? Buffer.alloc(0)));
    expect(Object.keys(files).sort()).toEqual(
      ['README.txt', ...EXPORT_PARTS.map((part) => `${part}.json`)].sort(),
    );
    const part = (name: string): unknown =>
      JSON.parse(strFromU8(files[`${name}.json`] ?? new Uint8Array()));

    const text = strFromU8(files['README.txt'] ?? new Uint8Array());
    expect(text).toContain('Your data on Aera');
    expect(text).toContain(`Made on December 11, 2026 for ${s.fan.email}.`);
    for (const name of EXPORT_PARTS) expect(text).toContain(`${name}.json – `);

    expect(part('account')).toMatchObject({ id: s.fan.id, email: s.fan.email, locale: 'en' });
    // The membership ended, and is in the archive all the same.
    expect(part('entitlements')).toEqual([
      expect.objectContaining({
        creatorId: s.creatorId,
        address: s.slug,
        resourceType: 'tier',
        resourceId: s.gold.id,
        endsAt: at(-DAY - MINUTE).toISOString(),
      }),
    ]);
    // A title only where the one access check still opens the post.
    expect(part('polls')).toEqual([
      expect.objectContaining({ postId: s.poll.id, address: s.slug, postTitle: 'Welche Folge?' }),
    ]);
    expect(part('playback')).toEqual([
      expect.objectContaining({
        postId: s.episode.id,
        mediaId: s.media.id,
        positionMs: 61_000,
        address: s.slug,
        postTitle: null,
      }),
    ]);
    expect(JSON.stringify(part('playback'))).not.toContain('Nur für Gold');
    expect(part('exports')).toEqual([expect.objectContaining({ id: asked.id, status: 'running' })]);
    expect(part('teams')).toEqual([]);

    const row = await rowOf(asked.id);
    expect(row).toMatchObject({
      status: 'ready',
      finishedAt: clock,
      expiresAt: at(7 * DAY),
      byteSize: stored?.byteLength,
    });
    expect(outcome).toEqual({ kind: 'ready', byteSize: stored?.byteLength });

    expect(sent.emails).toEqual([
      {
        id: `export_${asked.id}`,
        data: {
          kind: 'data_export_ready',
          to: s.fan.email,
          locale: 'en',
          url: 'http://aera.localhost:3000/konto/daten',
          expiresAt: at(7 * DAY).toISOString(),
          timeZone: 'Europe/Zurich',
        } satisfies DataExportReadyMail,
      },
    ]);

    // Done is done: a second job for it changes nothing.
    expect(await buildExport(d, asked.id, { final: true })).toEqual({ kind: 'skipped' });
    expect(sent.emails).toHaveLength(1);
  });

  it('lists purchases and tips, naming only what the person may still see', async () => {
    const s = await scene();
    const tenant = db.forCreator(s.creatorId);
    const product = async (name: string) => {
      const row = await tenant.product.create({ data: { creatorId: s.creatorId, name } });
      const price = await tenant.price.create({
        data: { creatorId: s.creatorId, productId: row.id, amount: 1500, currency: 'CHF' },
      });
      return { id: row.id, priceId: price.id };
    };
    const buyer = { kind: 'user', userId: s.fan.id } as const;
    const kept = await product('Sample-Paket');
    const gone = await product('Altes Paket');
    const postPrice = await tenant.price.create({
      data: { creatorId: s.creatorId, postId: s.poll.id, amount: 500, currency: 'CHF' },
    });
    const order = (item: { id: string; priceId: string }): NewOrder => ({
      kind: 'product',
      productId: item.id,
      priceId: item.priceId,
      amount: 1500,
      currency: 'CHF',
      buyer,
      locale: 'en',
    });
    await payTestOrder(tenant, order(kept), clock);
    await payTestOrder(tenant, order(gone), clock);
    await payTestOrder(
      tenant,
      {
        kind: 'post',
        postId: s.poll.id,
        priceId: postPrice.id,
        amount: 500,
        currency: 'CHF',
        buyer,
        locale: 'en',
      },
      clock,
    );
    const tip = await payTestOrder(
      tenant,
      {
        kind: 'tip',
        amount: 300,
        currency: 'CHF',
        tipMessage: 'Danke für die Folge!',
        buyer,
        locale: 'en',
      },
      clock,
    );
    // The fan consents to the measurement: the channel of the tip is theirs (F-48).
    await db.onboarding.setMeasurementConsent(s.fan.id, { version: 'messung-test', at: clock });
    await db.origins.record(
      s.creatorId,
      s.fan.id,
      { orderId: tip.id },
      { kind: 'named', name: 'Instagram' },
    );
    const open = await openOrder(tenant, order(kept));
    // The creator deleted one product: it stays its buyer's, with its name (F-59).
    await tenant.product.update({ where: { id: gone.id }, data: { deletedAt: clock } });

    const asked = await request(s.fan.id);
    const { deps: d } = deps();
    await buildExport(d, asked.id, { final: false });
    const part = await partsOf(s.fan.id, asked.id);
    expect(part('origins')).toEqual([
      expect.objectContaining({
        orderId: tip.id,
        subscriptionId: null,
        channel: 'named',
        name: 'Instagram',
        address: s.slug,
      }),
    ]);
    const purchases = part('purchases');
    const paid = { status: 'paid', paymentMethod: 'card', address: s.slug, currency: 'CHF' };
    expect(purchases).toEqual([
      expect.objectContaining({
        ...paid,
        kind: 'product',
        productId: kept.id,
        productName: 'Sample-Paket',
        postTitle: null,
        amount: 1500,
        tipMessage: null,
      }),
      expect.objectContaining({ ...paid, productId: gone.id, productName: 'Altes Paket' }),
      expect.objectContaining({
        ...paid,
        kind: 'post',
        postId: s.poll.id,
        postTitle: 'Welche Folge?',
        productName: null,
        amount: 500,
      }),
      expect.objectContaining({
        ...paid,
        kind: 'tip',
        amount: 300,
        tipMessage: 'Danke für die Folge!',
        postTitle: null,
        productName: null,
      }),
      expect.objectContaining({ id: open.id, status: 'open', paidAt: null, paymentMethod: null }),
    ]);
    // Neither the provider's ids nor the purchase key leave the platform.
    const text = JSON.stringify(purchases);
    for (const secret of ['pi_test_', 'ch_test_', 'cs_test_', 'claimHash']) {
      expect(text).not.toContain(secret);
    }
  });

  it('holds the person’s conversations, without files and without what was locked', async () => {
    const s = await scene();
    const tenant = db.forCreator(s.creatorId);
    const written = await writeAsFan(tenant, {
      fanId: s.fan.id,
      body: 'Wann kommt die nächste Folge?',
      at: at(-2 * HOUR),
    });
    const picture = await tenant.media.create({
      data: {
        creatorId: s.creatorId,
        uploadedBy: s.owner.id,
        purpose: 'image',
        status: 'ready',
        fileName: 'skizze.jpg',
        declaredType: 'image/jpeg',
        contentType: 'image/jpeg',
        byteSize: 4096n,
        variants: [{ name: 'original', contentType: 'image/jpeg', byteSize: 4096 }],
        createdAt: at(-3 * DAY),
        uploadExpiresAt: at(-3 * DAY + HOUR),
        processedAt: at(-3 * DAY + 2 * HOUR),
      },
    });
    const answered = await answerConversation(tenant, {
      conversationId: written.conversationId,
      senderId: s.owner.id,
      body: 'Nächste Woche, hier eine Skizze.',
      at: at(-HOUR),
      attachment: { mediaId: picture.id, prices: [] },
      timing: { delayDays: 7, newCreatorDays: 30 },
    });

    const asked = await request(s.fan.id);
    const { deps: d } = deps();
    await buildExport(d, asked.id, { final: false });
    const part = await partsOf(s.fan.id, asked.id);
    expect(part('conversations')).toEqual([
      {
        id: written.conversationId,
        creatorId: s.creatorId,
        address: s.slug,
        createdAt: expect.any(String) as string,
        lastMessageAt: at(-HOUR).toISOString(),
        messages: [
          {
            id: written.id,
            author: 'fan',
            body: 'Wann kommt die nächste Folge?',
            lockedAt: null,
            createdAt: at(-2 * HOUR).toISOString(),
            paid: null,
            attachment: null,
          },
          {
            id: answered.message.id,
            author: 'creator',
            body: 'Nächste Woche, hier eine Skizze.',
            lockedAt: null,
            createdAt: at(-HOUR).toISOString(),
            paid: null,
            attachment: {
              id: answered.message.attachment?.id,
              purpose: 'image',
              byteSize: 4096,
              paid: false,
            },
          },
        ],
      },
    ]);
    // The file's name and the team member who wrote stay out.
    const text = JSON.stringify(part('conversations'));
    expect(text).not.toContain('skizze.jpg');
    expect(text).not.toContain(s.owner.id);
    // The page's team gets none of it: the conversation is the fan's.
    const ownAsked = await request(s.owner.id);
    await buildExport(d, ownAsked.id, { final: false });
    expect((await partsOf(s.owner.id, ownAsked.id))('conversations')).toEqual([]);
  });

  it('gives the title once the person may see the post again', async () => {
    const s = await scene();
    await client.entitlement.create({
      data: {
        userId: s.fan.id,
        creatorId: s.creatorId,
        resourceType: 'tier',
        resourceId: s.gold.id,
        sourceType: 'manual',
        startsAt: at(-HOUR),
      },
    });
    const asked = await request(s.fan.id, 'de-CH');
    const { deps: d } = deps();
    await buildExport(d, asked.id, { final: false });
    const files = unzipSync(
      new Uint8Array((await read(exportKey(s.fan.id, asked.id))) ?? Buffer.alloc(0)),
    );
    const playback = JSON.parse(strFromU8(files['playback.json'] ?? new Uint8Array())) as unknown[];
    expect(playback).toEqual([expect.objectContaining({ postTitle: 'Nur für Gold' })]);
    const entitlements = JSON.parse(
      strFromU8(files['entitlements.json'] ?? new Uint8Array()),
    ) as unknown[];
    expect(entitlements).toHaveLength(2);
    expect(strFromU8(files['README.txt'] ?? new Uint8Array())).toContain('Deine Daten bei Aera');
  });

  it('puts the team and the pages of a creator in the archive', async () => {
    const s = await scene();
    const asked = await request(s.owner.id, 'de-CH');
    const { deps: d } = deps();
    await buildExport(d, asked.id, { final: false });
    const files = unzipSync(
      new Uint8Array((await read(exportKey(s.owner.id, asked.id))) ?? Buffer.alloc(0)),
    );
    const parse = (name: string): unknown => JSON.parse(strFromU8(files[name] ?? new Uint8Array()));
    expect(parse('teams.json')).toEqual([
      { creatorId: s.creatorId, address: s.slug, role: 'owner', since: expect.any(String) },
    ]);
    const pages = parse('pages.json') as { pages: unknown[]; guardianConsents: unknown[] };
    expect(pages.pages).toEqual([
      expect.objectContaining({ creatorId: s.creatorId, address: s.slug, pageName: 'Mara Keller' }),
    ]);
    expect(pages.pages[0]).not.toHaveProperty('role');
    expect(pages.guardianConsents).toEqual([]);
  });

  it('fills every part, with addresses and only the titles the person may see', async () => {
    const s = await scene();
    // A second page where the fan may see none of the posts any more.
    const other = await scene(s.fan);
    await client.pollVote.deleteMany({ where: { creatorId: other.creatorId } });
    const tenant = db.forCreator(s.creatorId);
    const mailing = await tenant.postMailing.create({
      data: {
        creatorId: s.creatorId,
        postId: s.poll.id,
        state: 'sent',
        startedAt: at(-HOUR),
        sentAt: at(-HOUR),
        recipients: 1,
      },
    });
    await tenant.postMailingRecipient.create({
      data: {
        creatorId: s.creatorId,
        mailingId: mailing.id,
        userId: s.fan.id,
        whole: true,
        queuedAt: at(-HOUR),
      },
    });
    await tenant.notificationPref.create({
      data: { creatorId: s.creatorId, userId: s.fan.id, kind: 'new_post', email: false },
    });
    await db.moderation.report({
      target: { type: 'post', creatorId: s.creatorId, id: s.poll.id },
      kind: 'report',
      reason: 'fraud',
      reporterUserId: s.fan.id,
      description: 'Irreführend',
      now: at(-HOUR),
      dueAt: at(DAY),
    });
    const moderator = await client.user.create({
      data: { email: `mod-${unique()}@example.test`, platformRole: 'moderator' },
    });
    await db.moderation.lock({
      target: { type: 'user', id: s.fan.id },
      reason: 'Das Konto verschickt Spam.',
      actorUserId: moderator.id,
      now: at(-HOUR),
    });
    await db.audit({
      actor: { kind: 'user', userId: s.fan.id },
      action: 'members.export',
      target: { type: 'creator', id: s.creatorId },
      creatorId: s.creatorId,
      reason: 'Liste für die Buchhaltung',
      metadata: { rows: 3 },
    });
    await tenant.media.create({
      data: {
        creatorId: s.creatorId,
        uploadedBy: s.fan.id,
        purpose: 'image',
        status: 'ready',
        fileName: 'bild.png',
        declaredType: 'image/png',
        contentType: 'image/png',
        byteSize: 2048n,
        variants: [{ name: 'original', contentType: 'image/png', byteSize: 2048 }],
        createdAt: at(-3 * DAY),
        uploadExpiresAt: at(-3 * DAY + HOUR),
        processedAt: at(-3 * DAY + 2 * HOUR),
      },
    });
    await client.guardianConsent.create({
      data: {
        creatorId: s.creatorId,
        userId: s.fan.id,
        guardianName: 'Eva Keller',
        guardianEmail: `eva-${unique()}@example.test`,
        tokenHash: randomBytes(32),
        requestedAt: at(-DAY),
      },
    });

    const asked = await request(s.fan.id);
    const { deps: d } = deps();
    expect(await buildExport(d, asked.id, { final: false })).toMatchObject({ kind: 'ready' });
    const part = await partsOf(s.fan.id, asked.id);

    expect(part('emails')).toEqual([
      expect.objectContaining({ postId: s.poll.id, address: s.slug, postTitle: 'Welche Folge?' }),
    ]);
    expect(part('notifications')).toEqual([
      expect.objectContaining({ kind: 'new_post', email: false, address: s.slug }),
    ]);
    expect(part('reports')).toEqual([
      expect.objectContaining({ description: 'Irreführend', address: s.slug }),
    ]);
    // The account is no page's: its lock has no address.
    expect(part('moderation')).toEqual([
      expect.objectContaining({ kind: 'lock', targetType: 'user', creatorId: null, address: null }),
    ]);
    expect(part('activity')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ action: 'members.export', address: s.slug }),
      ]),
    );
    expect(part('uploads')).toEqual([
      expect.objectContaining({ fileName: 'bild.png', address: s.slug }),
    ]);
    expect((part('pages') as { guardianConsents: unknown[] }).guardianConsents).toEqual([
      expect.objectContaining({ guardianName: 'Eva Keller', address: s.slug }),
    ]);
    const playback = part('playback') as { address: string; postTitle: string | null }[];
    expect(playback.map((row) => [row.address, row.postTitle]).sort()).toEqual(
      [
        [s.slug, null],
        [other.slug, null],
      ].sort(),
    );
    expect(part('entitlements')).toHaveLength(2);
  });

  it('writes the README in the language the export was asked in', () => {
    const madeAt = new Date('2026-12-18T23:30:00.000Z');
    const german = readme('de-CH', 'a@example.test', madeAt, 'Europe/Zurich');
    expect(german).toContain('Deine Daten bei Aera');
    expect(german).toContain('19. Dezember 2026');
    expect(readme('en', 'a@example.test', madeAt, 'UTC')).toContain('December 18, 2026');
    expect(dataPageUrl('https://aera.ch')).toBe('https://aera.ch/konto/daten');
  });
});

describe('when something goes wrong', () => {
  it('hands the export back for the next attempt, and fails it on the last one', async () => {
    const s = await scene();
    const asked = await request(s.fan.id);
    const broken = {
      write: async () => {
        throw new Error('bucket away');
      },
    };
    const { deps: d, sent } = deps({ storage: broken });

    await expect(buildExport(d, asked.id, { final: false })).rejects.toThrow('bucket away');
    expect(await rowOf(asked.id)).toMatchObject({ status: 'queued', startedAt: null });

    clock = at(MINUTE);
    await expect(buildExport(d, asked.id, { final: true })).rejects.toThrow('bucket away');
    expect(await rowOf(asked.id)).toMatchObject({ status: 'failed', finishedAt: clock });
    expect(sent.emails).toEqual([]);

    // A failed export makes room for a new one.
    const again = await request(s.fan.id);
    expect(again.id).not.toBe(asked.id);
  });

  it('leaves an export another worker took over to that worker', async () => {
    const s = await scene();
    const asked = await request(s.fan.id);
    const later = at(LEASE_MS + MINUTE);
    const racing = {
      write: async (...args: Parameters<Storage['write']>) => {
        await storage.write(...args);
        // This worker took too long: another one takes the export on.
        expect(await db.exports.claim(asked.id, later, at(LEASE_MS))).not.toBeNull();
      },
    };
    const { deps: d, sent } = deps({ storage: racing });
    expect(await buildExport(d, asked.id, { final: false })).toEqual({ kind: 'taken_over' });
    expect(await rowOf(asked.id)).toMatchObject({ status: 'running', startedAt: later });
    expect(sent.emails).toEqual([]);
  });

  it('fails the export of an account that is gone', async () => {
    const s = await scene();
    const asked = await request(s.fan.id);
    const gone: Database = {
      ...db,
      privacy: { personalDataOf: async () => null },
    };
    const { deps: d } = deps({ db: gone });
    expect(await buildExport(d, asked.id, { final: false })).toEqual({ kind: 'gone' });
    expect(await rowOf(asked.id)).toMatchObject({ status: 'failed' });
  });

  it('keeps the archive when only the e-mail cannot be queued', async () => {
    const s = await scene();
    const asked = await request(s.fan.id);
    const { deps: d } = deps({
      emails: {
        queue: async () => {
          throw new Error('redis away');
        },
      },
    });
    expect(await buildExport(d, asked.id, { final: false })).toMatchObject({ kind: 'ready' });
    expect(await rowOf(asked.id)).toMatchObject({ status: 'ready' });
    expect(logLines.some((line) => line.includes('its e-mail could not be queued'))).toBe(true);
  });
});

describe('the sweep', () => {
  it('queues lost and stopped exports and gives up those asked for too long ago', async () => {
    // Only this test's exports are pending: the earlier tests' are gone.
    await client.dataExport.deleteMany({ where: { status: { in: ['queued', 'running'] } } });
    const lost = await person();
    const stopped = await person();
    const old = await person();
    const fresh = await person();
    const lostRow = await request(lost.id);
    const stoppedRow = await request(stopped.id);
    const oldRow = await request(old.id);
    clock = at(MINUTE);
    expect(await db.exports.claim(stoppedRow.id, clock, clock)).not.toBeNull();
    await client.dataExport.update({
      where: { id: oldRow.id },
      data: { requestedAt: at(-GIVE_UP_AFTER_MS - HOUR) },
    });
    // The one asked for a moment ago is not lost yet.
    clock = at(Math.max(LEASE_MS, LOST_AFTER_MS) + MINUTE);
    const freshRow = await request(fresh.id);

    const { deps: d, sent } = deps();
    expect(await sweepDataExports(d)).toEqual({ requeued: 2, givenUp: 1 });
    expect(sent.exports.map((job) => job.data)).toEqual(
      expect.arrayContaining([
        { kind: 'build', exportId: lostRow.id },
        { kind: 'build', exportId: stoppedRow.id },
      ]),
    );
    expect(sent.exports.map((job) => job.id)).toContain(`sweep_${lostRow.id}_${clock.getTime()}`);
    expect(await rowOf(oldRow.id)).toMatchObject({ status: 'failed', finishedAt: clock });
    expect(await rowOf(freshRow.id)).toMatchObject({ status: 'queued' });

    // Nothing left to do: the sweep queues nothing.
    const quiet = deps();
    await db.exports.claim(lostRow.id, clock, clock);
    await db.exports.claim(stoppedRow.id, clock, clock);
    await db.exports.claim(freshRow.id, clock, clock);
    expect(await sweepDataExports(quiet.deps)).toEqual({ requeued: 0, givenUp: 0 });
    expect(quiet.sent.exports).toEqual([]);
  });
});

describe('the jobs', () => {
  const job = (data: unknown, attemptsMade = 0, attempts = 3) =>
    ({ id: 'j1', name: 'x', data, attemptsMade, opts: { attempts } }) as unknown as Job;

  it('refuses a broken job, sweeps, and fails an export only on its last attempt', async () => {
    const s = await scene();
    const asked = await request(s.fan.id);
    const broken = {
      write: async () => {
        throw new Error('bucket away');
      },
    };
    const process = dataExportProcessor(deps({ storage: broken }).deps);
    await expect(process(job({ kind: 'nope' }))).rejects.toBeInstanceOf(UnrecoverableError);
    expect(await process(job({ kind: 'sweep' }))).toEqual({ requeued: 0, givenUp: 0 });

    const build = { kind: 'build', exportId: asked.id };
    await expect(process(job(build, 1))).rejects.toThrow('bucket away');
    expect(await rowOf(asked.id)).toMatchObject({ status: 'queued' });
    await expect(process(job(build, 2))).rejects.toThrow('bucket away');
    expect(await rowOf(asked.id)).toMatchObject({ status: 'failed' });

    // A job without its own number of attempts has only the one.
    const other = await request(s.fan.id);
    const single = { ...job({ kind: 'build', exportId: other.id }), opts: {} } as unknown as Job;
    await expect(process(single)).rejects.toThrow('bucket away');
    expect(await rowOf(other.id)).toMatchObject({ status: 'failed' });
  });

  it('runs on BullMQ: builds a queued export, queues its e-mail, and sweeps every hour', async () => {
    const s = await scene();
    const asked = await request(s.fan.id);
    // Asked for before the worker started, and its job lost: the sweep finds it.
    const someone = await person();
    const asOf = clock;
    clock = at(-LOST_AFTER_MS - MINUTE);
    const lost = await request(someone.id);
    clock = asOf;
    const prefix = `aera-test-${randomUUID()}`;
    const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
    const started = await startDataExportWorker({
      connection,
      db,
      access: createPlatformAccess({ db, now }),
      storage,
      platform,
      keepDays: 7,
      logger,
      now,
      prefix,
    });
    const exports = new Queue<DataExportJob>(DATA_EXPORT_QUEUE, { connection, prefix });
    const emails = new Queue<EmailJob>(EMAIL_QUEUE, { connection, prefix });
    cleanups.push(async () => {
      await started.close();
      await exports.obliterate({ force: true });
      await emails.obliterate({ force: true });
      await exports.close();
      await emails.close();
      await connection.quit();
    });

    expect((await exports.getJobSchedulers()).map((scheduler) => scheduler.key)).toContain(
      'data-export-sweep',
    );
    await exports.add(
      'build',
      { kind: 'build', exportId: asked.id },
      { jobId: `build_${asked.id}` },
    );
    await vi.waitFor(async () => expect((await rowOf(asked.id)).status).toBe('ready'), {
      timeout: 20_000,
      interval: 100,
    });
    await vi.waitFor(async () => expect((await rowOf(lost.id)).status).toBe('ready'), {
      timeout: 20_000,
      interval: 100,
    });
    // A job that is no export is refused and not tried again.
    const broken = await exports.add('build', { kind: 'nope' } as unknown as DataExportJob);
    await vi.waitFor(async () => expect(await broken.getState()).toBe('failed'), {
      timeout: 5_000,
      interval: 100,
    });
    expect(logLines.some((line) => line.includes('data export job failed'))).toBe(true);
    await vi.waitFor(
      async () => {
        const queued = await emails.getJobs(['waiting', 'delayed', 'active', 'completed']);
        expect(queued.map((one) => one.id)).toContain(`export_${asked.id}`);
      },
      { timeout: 5_000, interval: 100 },
    );
  });
});
