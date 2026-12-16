import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ANONYMOUS, type Viewer } from '@aera/domain';
import {
  answerConversation,
  blockFan,
  createPrismaClient,
  databaseFromClient,
  writeAsFan,
  type Database,
  type LockRef,
  type PrismaClient,
} from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { createPlatformAccess, creatorIsMinor, type AccessControl } from '../src/index.js';

/**
 * The inbox in the one access check (section 24, F-73): who reads a
 * conversation and from which side, who opens an attachment and its file,
 * and what writing to a page costs.
 */

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let access: AccessControl;
const HOUR = 3_600_000;
const past = new Date(Date.now() - 24 * HOUR);
const timing = { delayDays: 7, newCreatorDays: 30 };

const user = (userId: string): Viewer => ({ kind: 'user', userId });
let counter = 0;
const unique = (prefix: string) =>
  `${prefix}-${(counter++).toString(36)}-${Date.now().toString(36)}`;

async function person(prefix = 'person') {
  return (await client.user.create({ data: { email: `${unique(prefix)}@example.test` } })).id;
}

async function upload(creatorId: string, uploadedBy: string) {
  const tenant = db.forCreator(creatorId);
  const row = await tenant.media.create({
    data: {
      creatorId,
      uploadedBy,
      purpose: 'image',
      fileName: 'foto.png',
      declaredType: 'image/png',
      byteSize: 4096n,
      uploadExpiresAt: new Date(Date.now() + HOUR),
    },
  });
  await tenant.media.update({ where: { id: row.id }, data: { status: 'processing' } });
  await tenant.media.update({
    where: { id: row.id },
    data: {
      status: 'ready',
      contentType: 'image/png',
      processedAt: new Date(),
      variants: [
        { name: 'original', contentType: 'image/png', byteSize: 4096 },
        { name: 'w960', contentType: 'image/webp', byteSize: 2048 },
      ],
    },
  });
  return row.id;
}

interface Inbox {
  creatorId: string;
  owner: string;
  fan: string;
  member: string;
  tier: string;
  conversationId: string;
  messageId: string;
  free: { id: string; mediaId: string; messageId: string };
  paid: { id: string; mediaId: string; messageId: string };
}

/**
 * A live page with its inbox on and a paid tier; a fan wrote, and the team
 * answered twice: with a free picture and with one for sale.
 */
async function inbox(options: { areasOn?: ('inbox' | 'shop')[]; publish?: boolean } = {}) {
  const owner = await person('owner');
  const fan = await person('fan');
  const member = await person('member');
  const creator = await client.creator.create({
    data: {
      slug: unique('kanal'),
      areasOn: options.areasOn ?? ['inbox'],
      members: { create: { userId: owner, role: 'owner' } },
    },
  });
  const creatorId = creator.id;
  const tenant = db.forCreator(creatorId);
  await tenant.page.create({
    data: { creatorId, name: 'Kanal', publishedAt: options.publish === false ? null : past },
  });
  const tier = await tenant.tier.create({
    data: { creatorId, name: 'Studio-Pass', position: 0, kind: 'paid' },
  });
  await tenant.entitlement.create({
    data: {
      userId: member,
      creatorId,
      resourceType: 'tier',
      resourceId: tier.id,
      // A gift is a paid membership as well (PAID_SOURCES).
      sourceType: 'gift',
      sourceId: tier.id,
      startsAt: past,
    },
  });
  const written = await writeAsFan(tenant, { fanId: fan, body: 'Hast du ein Foto?', at: past });
  const reply = async (prices: number[]) => {
    const mediaId = await upload(creatorId, owner);
    const { message } = await answerConversation(tenant, {
      conversationId: written.conversationId,
      senderId: owner,
      body: 'Hier, bitte.',
      at: new Date(),
      attachment: {
        mediaId,
        prices: prices.map((amount) => ({
          currency: 'CHF',
          interval: null,
          kind: 'fixed' as const,
          amount,
          suggestedAmount: null,
          converted: false,
        })),
      },
      timing,
    });
    if (message.attachment === null) throw new Error('The answer has its attachment');
    return { id: message.attachment.id, mediaId, messageId: message.id };
  };
  const free = await reply([]);
  const paid = await reply([300]);
  return {
    creatorId,
    owner,
    fan,
    member,
    tier: tier.id,
    conversationId: written.conversationId,
    messageId: written.id,
    free,
    paid,
  } satisfies Inbox;
}

const attachment = (scene: Inbox, id: string) => ({
  creatorId: scene.creatorId,
  type: 'attachment' as const,
  id,
});
const file = (scene: Inbox, mediaId: string, variant = 'original') => ({
  creatorId: scene.creatorId,
  mediaId,
  variant,
});

async function buy(scene: Inbox, userId: string) {
  await db.forCreator(scene.creatorId).entitlement.create({
    data: {
      userId,
      creatorId: scene.creatorId,
      resourceType: 'attachment',
      resourceId: scene.paid.id,
      sourceType: 'manual',
      startsAt: past,
    },
  });
}

async function lockAs(admin: string, target: LockRef) {
  const done = await db.moderation.lock({
    target,
    reason: 'Verstoss gegen die Regeln der Plattform.',
    actorUserId: admin,
    now: new Date(),
  });
  expect(done).toMatchObject({ status: 'done' });
}

async function admin() {
  return (
    await client.user.create({
      data: { email: `${unique('admin')}@example.test`, platformRole: 'admin' },
    })
  ).id;
}

async function lockMessage(scene: Inbox, messageId: string) {
  await lockAs(await admin(), { type: 'message', creatorId: scene.creatorId, id: messageId });
}

/** The moderation locks the page (A-4). */
async function lockPage(scene: Inbox) {
  await lockAs(await admin(), { type: 'page', creatorId: scene.creatorId, id: scene.creatorId });
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  access = createPlatformAccess({ db });
});

afterAll(async () => {
  await client.$disconnect();
  await testDb.drop();
});

describe('attachments', () => {
  it('opens a free one to the fan of the conversation and the team, nobody else', async () => {
    const s = await inbox();
    const ref = attachment(s, s.free.id);
    expect(await access.canAccess(user(s.fan), ref)).toEqual({ allowed: true, via: 'person' });
    expect(await access.canAccess(user(s.owner), ref)).toMatchObject({
      allowed: true,
      via: 'creator_team',
    });
    expect(await access.canAccess(user(s.member), ref)).toEqual({
      allowed: false,
      reason: 'no_entitlement',
    });
    expect(await access.canAccess(ANONYMOUS, ref)).toEqual({
      allowed: false,
      reason: 'sign_in_required',
    });
    // The file, every version of it, goes with the attachment.
    for (const variant of ['original', 'w960']) {
      expect(await access.canAccessMedia(user(s.fan), file(s, s.free.mediaId, variant))).toEqual({
        allowed: true,
        via: 'person',
      });
      expect(
        (await access.canAccessMedia(user(s.member), file(s, s.free.mediaId, variant))).allowed,
      ).toBe(false);
    }
  });

  it('opens one for sale only to whoever bought it, the fan of the conversation too', async () => {
    const s = await inbox();
    const ref = attachment(s, s.paid.id);
    expect(await access.canAccess(user(s.fan), ref)).toEqual({
      allowed: false,
      reason: 'no_entitlement',
    });
    expect((await access.canAccessMedia(user(s.fan), file(s, s.paid.mediaId))).allowed).toBe(false);
    await buy(s, s.fan);
    expect(await access.canAccess(user(s.fan), ref)).toMatchObject({
      allowed: true,
      via: 'entitlement',
    });
    expect(await access.canAccessMedia(user(s.fan), file(s, s.paid.mediaId))).toMatchObject({
      allowed: true,
      via: 'entitlement',
    });
    // A membership opens no attachment.
    expect((await access.canAccess(user(s.member), ref)).allowed).toBe(false);
    expect((await access.canAccess(user(s.owner), ref)).allowed).toBe(true);
  });

  it('answers a list of attachments at once', async () => {
    const s = await inbox();
    const answers = await access.canAccessMany(user(s.fan), s.creatorId, 'attachment', [
      s.free.id,
      s.paid.id,
      s.messageId,
      'kaputt',
    ]);
    expect(answers.get(s.free.id)).toEqual({ allowed: true, via: 'person' });
    expect(answers.get(s.paid.id)).toEqual({ allowed: false, reason: 'no_entitlement' });
    expect(answers.get(s.messageId)).toEqual({ allowed: false, reason: 'not_found' });
    expect(answers.get('kaputt')).toEqual({ allowed: false, reason: 'not_found' });
  });

  it('is gone for everyone, the team included, once the moderation locked its message', async () => {
    const s = await inbox();
    await buy(s, s.fan);
    await lockMessage(s, s.free.messageId);
    for (const viewer of [user(s.fan), user(s.owner)]) {
      expect(await access.canAccess(viewer, attachment(s, s.free.id))).toEqual({
        allowed: false,
        reason: 'locked',
      });
      expect(await access.canAccessMedia(viewer, file(s, s.free.mediaId))).toEqual({
        allowed: false,
        reason: 'locked',
      });
    }
    // The other answer is not touched.
    expect((await access.canAccess(user(s.fan), attachment(s, s.paid.id))).allowed).toBe(true);
  });

  it('is for the team only on a locked page', async () => {
    const s = await inbox();
    await lockPage(s);
    expect(await access.canAccess(user(s.fan), attachment(s, s.free.id))).toEqual({
      allowed: false,
      reason: 'locked',
    });
    expect((await access.canAccess(user(s.owner), attachment(s, s.free.id))).allowed).toBe(true);
  });

  it('belongs to its page: another creator has no such attachment', async () => {
    const s = await inbox();
    const other = await inbox();
    expect(
      await access.canAccess(user(s.fan), {
        ...attachment(s, s.free.id),
        creatorId: other.creatorId,
      }),
    ).toEqual({ allowed: false, reason: 'not_found' });
    expect(
      await access.canAccessMedia(user(other.owner), {
        ...file(s, s.free.mediaId),
        creatorId: other.creatorId,
      }),
    ).toEqual({ allowed: false, reason: 'not_found' });
  });

  it('is shown to the moderation when its message is reported', async () => {
    const s = await inbox();
    const moderator = (
      await client.user.create({
        data: { email: `${unique('moderator')}@example.test`, platformRole: 'moderator' },
      })
    ).id;
    expect(await access.reviewMedia(user(moderator), file(s, s.free.mediaId))).toEqual({
      allowed: false,
      reason: 'not_found',
    });
    const made = await db.moderation.report({
      target: { type: 'message', creatorId: s.creatorId, id: s.free.messageId },
      kind: 'report',
      reason: 'fraud',
      reporterUserId: s.fan,
      description: 'Das gehört nicht hierher.',
      now: new Date(),
      dueAt: new Date(Date.now() + 24 * HOUR),
    });
    expect(made).toMatchObject({ status: 'created' });
    expect(await access.reviewMedia(user(moderator), file(s, s.free.mediaId))).toEqual({
      allowed: true,
      via: 'moderation',
    });
    // The file of another answer is not under review.
    expect((await access.reviewMedia(user(moderator), file(s, s.paid.mediaId))).allowed).toBe(
      false,
    );
  });
});

describe('conversationAccess', () => {
  it('lets the fan read their own conversation and the team every one', async () => {
    const s = await inbox();
    expect(await access.conversationAccess(user(s.fan), s.creatorId, s.conversationId)).toEqual({
      side: 'fan',
      fanId: s.fan,
    });
    expect(await access.conversationAccess(user(s.owner), s.creatorId, s.conversationId)).toEqual({
      side: 'team',
      role: 'owner',
      fanId: s.fan,
    });
  });

  it('finds nothing for anyone else, another page or ids that are not ones', async () => {
    const s = await inbox();
    const other = await inbox();
    for (const viewer of [user(s.member), ANONYMOUS, user('kaputt'), user(other.owner)]) {
      expect(await access.conversationAccess(viewer, s.creatorId, s.conversationId)).toBeNull();
    }
    expect(
      await access.conversationAccess(
        { kind: 'guest', claimHash: 'a'.repeat(64) },
        s.creatorId,
        s.conversationId,
      ),
    ).toBeNull();
    expect(
      await access.conversationAccess(user(s.fan), other.creatorId, s.conversationId),
    ).toBeNull();
    expect(await access.conversationAccess(user(s.owner), 'kaputt', s.conversationId)).toBeNull();
    expect(await access.conversationAccess(user(s.owner), s.creatorId, 'kaputt')).toBeNull();
  });

  it('keeps a locked page for its team only', async () => {
    const s = await inbox();
    await lockPage(s);
    expect(await access.conversationAccess(user(s.fan), s.creatorId, s.conversationId)).toBeNull();
    expect(
      await access.conversationAccess(user(s.owner), s.creatorId, s.conversationId),
    ).toMatchObject({ side: 'team' });
  });
});

describe('writeTerms', () => {
  async function writers(s: Inbox, value: 'paid_all' | 'members_free' | 'members_only') {
    await db.forCreator(s.creatorId).inboxSettings.create({
      data: { creatorId: s.creatorId, writers: value, deadlineHours: 72 },
    });
  }

  it('asks every fan to pay without a setting, members included', async () => {
    const s = await inbox();
    for (const viewer of [user(s.fan), user(s.member), ANONYMOUS]) {
      expect(await access.writeTerms(viewer, s.creatorId)).toBe('paid');
    }
  });

  it('lets members write free of charge as the creator chose', async () => {
    const s = await inbox();
    await writers(s, 'members_free');
    expect(await access.writeTerms(user(s.member), s.creatorId)).toBe('free');
    expect(await access.writeTerms(user(s.fan), s.creatorId)).toBe('paid');
    expect(await access.writeTerms(ANONYMOUS, s.creatorId)).toBe('paid');

    const only = await inbox();
    await writers(only, 'members_only');
    expect(await access.writeTerms(user(only.member), only.creatorId)).toBe('free');
    expect(await access.writeTerms(user(only.fan), only.creatorId)).toBe('closed');
    expect(await access.writeTerms(ANONYMOUS, only.creatorId)).toBe('closed');
  });

  it('counts only a paid membership in force as one', async () => {
    const s = await inbox();
    await writers(s, 'members_only');
    const tenant = db.forCreator(s.creatorId);
    const given = await person('given');
    const ended = await person('ended');
    await tenant.entitlement.createMany({
      data: [
        {
          userId: given,
          creatorId: s.creatorId,
          resourceType: 'tier',
          resourceId: s.tier,
          sourceType: 'manual',
          startsAt: past,
        },
        {
          userId: ended,
          creatorId: s.creatorId,
          resourceType: 'tier',
          resourceId: s.tier,
          sourceType: 'gift',
          sourceId: s.tier,
          startsAt: past,
          endsAt: new Date(Date.now() - HOUR),
        },
      ],
    });
    expect(await access.writeTerms(user(given), s.creatorId)).toBe('closed');
    expect(await access.writeTerms(user(ended), s.creatorId)).toBe('closed');
  });

  it('closes the inbox to a blocked fan, the team, and where the inbox is off', async () => {
    const s = await inbox();
    await blockFan(db.forCreator(s.creatorId), {
      userId: s.fan,
      blockedBy: s.owner,
      at: new Date(),
    });
    expect(await access.writeTerms(user(s.fan), s.creatorId)).toBe('closed');
    expect(await access.writeTerms(user(s.member), s.creatorId)).toBe('paid');
    expect(await access.writeTerms(user(s.owner), s.creatorId)).toBe('closed');

    const off = await inbox({ areasOn: ['shop'] });
    expect(await access.writeTerms(user(off.fan), off.creatorId)).toBe('closed');
  });

  it('closes the inbox of a page nobody finds: a draft, a locked one, another id', async () => {
    const draft = await inbox({ publish: false });
    expect(await access.writeTerms(user(draft.fan), draft.creatorId)).toBe('closed');
    const locked = await inbox();
    await lockPage(locked);
    expect(await access.writeTerms(user(locked.fan), locked.creatorId)).toBe('closed');
    expect(await access.writeTerms(user(locked.fan), 'kaputt')).toBe('closed');
    expect(await access.writeTerms(user('kaputt'), locked.creatorId)).toBe('closed');
  });

  it('closes the inbox of a creator under 18 (PRD section 2)', async () => {
    const s = await inbox();
    const today = new Date();
    await client.user.update({
      where: { id: s.owner },
      data: { birthDate: new Date(Date.UTC(today.getUTCFullYear() - 16, 0, 15)) },
    });
    expect(await creatorIsMinor(db, s.creatorId, today)).toBe(true);
    expect(await access.writeTerms(user(s.fan), s.creatorId)).toBe('closed');
    await client.user.update({
      where: { id: s.owner },
      data: { birthDate: new Date(Date.UTC(today.getUTCFullYear() - 30, 0, 15)) },
    });
    expect(await creatorIsMinor(db, s.creatorId, today)).toBe(false);
    expect(await access.writeTerms(user(s.fan), s.creatorId)).toBe('paid');
    // Without an owner, or without a birth date, nobody is under 18.
    expect(await creatorIsMinor(db, '0193a4b2-7c11-7d2e-9f00-1a2b3c4d5e6f', today)).toBe(false);
    await client.user.update({ where: { id: s.owner }, data: { birthDate: null } });
    expect(await creatorIsMinor(db, s.creatorId, today)).toBe(false);
  });

  it('lets only paying members write to a page that runs out (F-13)', async () => {
    const s = await inbox();
    await writers(s, 'members_free');
    await db.forCreator(s.creatorId).pageClosure.create({
      data: {
        creatorId: s.creatorId,
        requestedBy: s.owner,
        requestedAt: new Date(),
        messageKind: 'suggested',
        sendAt: new Date(Date.now() + HOUR),
      },
    });
    expect(await access.writeTerms(user(s.member), s.creatorId)).toBe('free');
    expect(await access.writeTerms(user(s.fan), s.creatorId)).toBe('closed');
    expect(await access.writeTerms(ANONYMOUS, s.creatorId)).toBe('closed');
  });
});
