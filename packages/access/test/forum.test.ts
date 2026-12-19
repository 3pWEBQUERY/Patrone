import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ANONYMOUS, type ForumAudience, type Viewer } from '@aera/domain';
import {
  blockFan,
  createPrismaClient,
  databaseFromClient,
  liftForumMute,
  muteInForum,
  unblockFan,
  type Database,
  type PrismaClient,
} from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { createPlatformAccess, type AccessControl } from '../src/index.js';

/**
 * The forum in the one access check (F-94, FO-2, M-13): who reads an area
 * and its topics, who sees only their titles, who may start a topic and
 * answer, and who sees a topic's pictures.
 */

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let access: AccessControl;
const HOUR = 3_600_000;
const past = new Date(Date.now() - 24 * HOUR);

const user = (userId: string): Viewer => ({ kind: 'user', userId });
let counter = 0;
const unique = (prefix: string) =>
  `${prefix}-${(counter++).toString(36)}-${Date.now().toString(36)}`;

async function person(prefix = 'person') {
  return (await client.user.create({ data: { email: `${unique(prefix)}@example.test` } })).id;
}

interface Gates {
  read: ForumAudience;
  start?: ForumAudience;
  reply?: ForumAudience;
}

/**
 * A live page with its forum on, a free and two paid tiers, a follower, a
 * member of each paid tier and someone signed in without any.
 */
async function forumPage(options: { publish?: boolean; areasOff?: boolean } = {}) {
  const owner = await person('owner');
  const creator = await client.creator.create({
    data: {
      slug: unique('atelier'),
      types: ['community'],
      ...(options.areasOff === true ? { areasOff: ['forum'] } : {}),
      members: { create: { userId: owner, role: 'owner' } },
    },
  });
  const creatorId = creator.id;
  const tenant = db.forCreator(creatorId);
  await tenant.page.create({
    data: { creatorId, name: 'Atelier', publishedAt: options.publish === false ? null : past },
  });
  const tier = (name: string, kind: 'free' | 'paid', position: number) =>
    tenant.tier.create({ data: { creatorId, name, position, kind } });
  const free = await tier('Follower', 'free', 0);
  const pass = await tier('Studio-Pass', 'paid', 1);
  const atelier = await tier('Atelier', 'paid', 2);
  const holder = async (tierId: string, sourceType: 'manual' | 'gift') => {
    const userId = await person('fan');
    await tenant.entitlement.create({
      data: {
        userId,
        creatorId,
        resourceType: 'tier',
        resourceId: tierId,
        sourceType,
        sourceId: tierId,
        startsAt: past,
      },
    });
    return userId;
  };
  const follower = await holder(free.id, 'manual');
  const passMember = await holder(pass.id, 'gift');
  const atelierMember = await holder(atelier.id, 'gift');
  const stranger = await person('stranger');

  let position = 0;
  const area = async (gates: Gates, tierIds: string[] = []) => {
    const tiersOf = (audience: ForumAudience) => (audience === 'tiers' ? tierIds : []);
    const start = gates.start ?? gates.read;
    const reply = gates.reply ?? gates.read;
    return (
      await tenant.forum.create({
        data: {
          creatorId,
          name: `Bereich ${position}`,
          position: position++,
          readAudience: gates.read,
          readTierIds: tiersOf(gates.read),
          startAudience: start,
          startTierIds: tiersOf(start),
          replyAudience: reply,
          replyTierIds: tiersOf(reply),
        },
      })
    ).id;
  };
  const topic = async (forumId: string, kind: 'text' | 'image' = 'text') =>
    (
      await tenant.forumTopic.create({
        data: {
          creatorId,
          forumId,
          authorId: owner,
          asCreator: true,
          kind,
          title: 'Studio-Tagebuch 12',
          body: kind === 'text' ? 'Erscheint am Freitag.' : '',
        },
      })
    ).id;
  return {
    creatorId,
    owner,
    tenant,
    tiers: { free: free.id, pass: pass.id, atelier: atelier.id },
    follower,
    passMember,
    atelierMember,
    stranger,
    area,
    topic,
  };
}

type Page = Awaited<ReturnType<typeof forumPage>>;

async function rights(page: Page, viewer: Viewer, forumId: string) {
  const answer = (await access.forumRights(viewer, page.creatorId, [forumId])).get(forumId);
  if (answer === undefined) throw new Error('Every area asked is answered');
  return {
    read: answer.read.allowed,
    start: answer.start.allowed,
    reply: answer.reply.allowed,
  };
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

describe('who reads an area and writes in it (FO-2)', () => {
  it('opens a public area to everyone, and writing to whom the area says', async () => {
    const page = await forumPage();
    const forumId = await page.area({ read: 'public', start: 'members', reply: 'followers' });
    expect(await rights(page, ANONYMOUS, forumId)).toEqual({
      read: true,
      start: false,
      reply: false,
    });
    expect(await rights(page, user(page.stranger), forumId)).toEqual({
      read: true,
      start: false,
      reply: false,
    });
    expect(await rights(page, user(page.follower), forumId)).toEqual({
      read: true,
      start: false,
      reply: true,
    });
    expect(await rights(page, user(page.passMember), forumId)).toEqual({
      read: true,
      start: true,
      reply: true,
    });
    expect(await rights(page, user(page.owner), forumId)).toEqual({
      read: true,
      start: true,
      reply: true,
    });
  });

  it('lets everyone signed in write where everyone may, but never someone signed out', async () => {
    const page = await forumPage();
    const forumId = await page.area({ read: 'public', start: 'public', reply: 'public' });
    expect(await rights(page, user(page.stranger), forumId)).toEqual({
      read: true,
      start: true,
      reply: true,
    });
    const signedOut = (await access.forumRights(ANONYMOUS, page.creatorId, [forumId])).get(forumId);
    expect(signedOut?.start).toEqual({ allowed: false, reason: 'sign_in_required' });
    // A guest's purchase key opens no writing either.
    const guest = (
      await access.forumRights({ kind: 'guest', claimHash: 'a'.repeat(64) }, page.creatorId, [
        forumId,
      ])
    ).get(forumId);
    expect(guest?.read.allowed).toBe(true);
    expect(guest?.reply).toEqual({ allowed: false, reason: 'sign_in_required' });
  });

  it('keeps an area of some tiers to their members', async () => {
    const page = await forumPage();
    const forumId = await page.area({ read: 'tiers' }, [page.tiers.atelier]);
    expect((await rights(page, user(page.atelierMember), forumId)).start).toBe(true);
    expect(await rights(page, user(page.passMember), forumId)).toEqual({
      read: false,
      start: false,
      reply: false,
    });
    expect((await rights(page, user(page.follower), forumId)).read).toBe(false);
  });

  it('counts every paid tier as members, a tier added later included', async () => {
    const page = await forumPage();
    const forumId = await page.area({ read: 'members' });
    expect((await rights(page, user(page.passMember), forumId)).read).toBe(true);
    expect((await rights(page, user(page.follower), forumId)).read).toBe(false);
    const later = await page.tenant.tier.create({
      data: { creatorId: page.creatorId, name: 'Neu', position: 3, kind: 'paid' },
    });
    const newMember = await person('new');
    await page.tenant.entitlement.create({
      data: {
        userId: newMember,
        creatorId: page.creatorId,
        resourceType: 'tier',
        resourceId: later.id,
        sourceType: 'gift',
        sourceId: later.id,
        startsAt: past,
      },
    });
    expect((await rights(page, user(newMember), forumId)).reply).toBe(true);
  });

  it('keeps the forum of a draft page, and one switched off, to its team', async () => {
    for (const options of [{ publish: false }, { areasOff: true }]) {
      const page = await forumPage(options);
      const forumId = await page.area({ read: 'public', start: 'public', reply: 'public' });
      expect(await rights(page, user(page.passMember), forumId)).toEqual({
        read: false,
        start: false,
        reply: false,
      });
      expect((await rights(page, user(page.owner), forumId)).start).toBe(true);
      // Not locked but not there: no card either.
      expect(
        (await access.forumRights(user(page.passMember), page.creatorId, [forumId])).get(forumId)
          ?.read,
      ).toEqual({ allowed: false, reason: 'not_found' });
    }
  });

  it('finds no area of another page, and none that is not there', async () => {
    const page = await forumPage();
    const other = await forumPage();
    const forumId = await other.area({ read: 'public' });
    const answers = await access.forumRights(user(page.owner), page.creatorId, [
      forumId,
      'kein-bereich',
    ]);
    expect(answers.get(forumId)?.read).toEqual({ allowed: false, reason: 'not_found' });
    expect(answers.get('kein-bereich')?.read).toEqual({ allowed: false, reason: 'not_found' });
    expect(
      (await access.forumRights(ANONYMOUS, 'keine-seite', [forumId])).get(forumId)?.read,
    ).toEqual({ allowed: false, reason: 'not_found' });
  });
});

describe('topics and their titles (M-13)', () => {
  it('reads a topic with its area, and shows the titles of a locked area to everyone', async () => {
    const page = await forumPage();
    const locked = await page.area({ read: 'tiers' }, [page.tiers.atelier]);
    const open = await page.area({ read: 'public' });
    const lockedTopic = await page.topic(locked);
    const openTopic = await page.topic(open);
    const ref = (id: string) => ({ creatorId: page.creatorId, type: 'forum_topic' as const, id });
    expect((await access.canAccess(user(page.atelierMember), ref(lockedTopic))).allowed).toBe(true);
    expect(await access.canAccess(user(page.passMember), ref(lockedTopic))).toEqual({
      allowed: false,
      reason: 'no_entitlement',
    });
    expect((await access.canAccess(ANONYMOUS, ref(openTopic))).allowed).toBe(true);
    // The card: the area and its topics' titles.
    const readers = await access.readersOf(page.creatorId, 'forum_topic', lockedTopic, [
      page.passMember,
    ]);
    expect(readers.get(page.passMember)?.whole.allowed).toBe(false);
    expect(readers.get(page.passMember)?.card.allowed).toBe(true);
    const many = await access.canAccessMany(ANONYMOUS, page.creatorId, 'forum', [locked, open]);
    expect(many.get(locked)).toEqual({ allowed: false, reason: 'sign_in_required' });
    expect(many.get(open)?.allowed).toBe(true);
  });

  it('shows a deleted topic to nobody', async () => {
    const page = await forumPage();
    const topicId = await page.topic(await page.area({ read: 'public' }));
    await page.tenant.forumTopic.update({
      where: { id: topicId },
      data: { removedAt: new Date(), title: null, body: null },
    });
    expect(
      await access.canAccess(user(page.owner), {
        creatorId: page.creatorId,
        type: 'forum_topic',
        id: topicId,
      }),
    ).toEqual({ allowed: false, reason: 'not_found' });
  });

  it('shows a topic’s pictures to whoever reads it, never with its title alone', async () => {
    const page = await forumPage();
    const locked = await page.area({ read: 'tiers' }, [page.tiers.atelier]);
    const topicId = await page.topic(locked, 'image');
    const media = await page.tenant.media.create({
      data: {
        creatorId: page.creatorId,
        uploadedBy: page.owner,
        purpose: 'forum_image',
        status: 'ready',
        fileName: 'aufbau.png',
        declaredType: 'image/png',
        contentType: 'image/png',
        byteSize: 4096n,
        variants: [
          { name: 'original', contentType: 'image/png', byteSize: 4096 },
          { name: 'w960', contentType: 'image/webp', byteSize: 2048 },
        ],
        uploadExpiresAt: new Date(Date.now() + HOUR),
        processedAt: new Date(),
      },
    });
    await page.tenant.forumTopicMedia.create({
      data: { topicId, mediaId: media.id, creatorId: page.creatorId, position: 0 },
    });
    const file = { creatorId: page.creatorId, mediaId: media.id, variant: 'w960' };
    expect((await access.canAccessMedia(user(page.atelierMember), file)).allowed).toBe(true);
    expect((await access.canAccessMedia(user(page.passMember), file)).allowed).toBe(false);
    expect((await access.canAccessMedia(ANONYMOUS, file)).allowed).toBe(false);
  });

  it('keeps a topic that waits for the team to its author and the team (F-95)', async () => {
    const page = await forumPage();
    const open = await page.area({ read: 'public' });
    const waiting = await page.tenant.forumTopic.create({
      data: {
        creatorId: page.creatorId,
        forumId: open,
        authorId: page.follower,
        asCreator: false,
        kind: 'text',
        title: 'Wartet',
        body: 'Auf das Team.',
        heldAt: new Date(),
        heldReason: 'first_post',
      },
    });
    const ref = { creatorId: page.creatorId, type: 'forum_topic' as const, id: waiting.id };
    expect((await access.canAccess(user(page.follower), ref)).allowed).toBe(true);
    expect((await access.canAccess(user(page.owner), ref)).allowed).toBe(true);
    expect((await access.canAccess(user(page.atelierMember), ref)).allowed).toBe(false);
    expect((await access.canAccess(ANONYMOUS, ref)).allowed).toBe(false);
    // Released, it is the area's like any other.
    await page.tenant.forumTopic.update({
      where: { id: waiting.id },
      data: { heldAt: null, heldReason: null },
    });
    expect((await access.canAccess(ANONYMOUS, ref)).allowed).toBe(true);
  });

  it('previews an area as a guest or a member of a tier for the team only', async () => {
    const page = await forumPage({ publish: false });
    const locked = await page.area({ read: 'tiers' }, [page.tiers.atelier]);
    const asMember = await access.previewMany(
      user(page.owner),
      { kind: 'member', tierId: page.tiers.atelier },
      page.creatorId,
      'forum',
      [locked],
    );
    expect(asMember.get(locked)?.allowed).toBe(true);
    const asGuest = await access.previewMany(
      user(page.owner),
      { kind: 'guest' },
      page.creatorId,
      'forum',
      [locked],
    );
    expect(asGuest.get(locked)?.allowed).toBe(false);
  });
});

describe('kept out of the forum (F-95 point 4)', () => {
  it('lets a muted or blocked fan read on, but no longer write, and never keeps out the team', async () => {
    const page = await forumPage();
    const forumId = await page.area({ read: 'public', start: 'public', reply: 'public' });
    const at = new Date();
    const fan = user(page.passMember);
    const answer = async (viewer: Viewer) => {
      const found = (await access.forumRights(viewer, page.creatorId, [forumId])).get(forumId);
      if (found === undefined) throw new Error('Every area asked is answered');
      return found;
    };
    expect((await answer(fan)).restraint).toBeNull();

    const until = new Date(at.getTime() + 24 * HOUR);
    await muteInForum(page.tenant, { userId: page.passMember, mutedBy: page.owner, until, at });
    const muted = await answer(fan);
    expect(muted.restraint).toEqual({ kind: 'muted', until });
    expect(muted.read.allowed).toBe(true);
    expect(muted.start).toEqual({ allowed: false, reason: 'no_entitlement' });
    expect(muted.reply).toEqual({ allowed: false, reason: 'no_entitlement' });
    // Only this page's forum: the others write on.
    expect((await rights(page, user(page.follower), forumId)).reply).toBe(true);

    // The page's block holds in the forum too, and before a mute.
    await blockFan(page.tenant, { userId: page.passMember, blockedBy: page.owner, at });
    expect((await answer(fan)).restraint).toEqual({ kind: 'blocked' });
    expect(await rights(page, fan, forumId)).toEqual({ read: true, start: false, reply: false });
    await unblockFan(page.tenant, page.passMember);
    await liftForumMute(page.tenant, page.passMember);
    expect(await rights(page, fan, forumId)).toEqual({ read: true, start: true, reply: true });

    // A mute that ended keeps no one out.
    await page.tenant.forumMute.create({
      data: {
        creatorId: page.creatorId,
        userId: page.follower,
        mutedBy: page.owner,
        createdAt: new Date(at.getTime() - 48 * HOUR),
        mutedUntil: new Date(at.getTime() - HOUR),
      },
    });
    expect((await answer(user(page.follower))).restraint).toBeNull();

    // The team is never kept out: its own forum stays open to it.
    expect((await answer(user(page.owner))).restraint).toBeNull();
    expect((await rights(page, user(page.owner), forumId)).start).toBe(true);
  });

  it('says nothing of a restraint where the fan may not read', async () => {
    const page = await forumPage();
    const forumId = await page.area({ read: 'tiers' }, [page.tiers.atelier]);
    const at = new Date();
    await blockFan(page.tenant, { userId: page.passMember, blockedBy: page.owner, at });
    const found = (await access.forumRights(user(page.passMember), page.creatorId, [forumId])).get(
      forumId,
    );
    expect(found?.read.allowed).toBe(false);
    expect(found?.restraint).toBeNull();
  });
});

describe('whom the forum may mention (FO-11, F-96 point 4)', () => {
  it('suggests members and followers, never the viewer, the team or a guest', async () => {
    const page = await forumPage();
    const named = async (userId: string, displayName: string) => {
      await client.user.update({ where: { id: userId }, data: { displayName } });
    };
    await named(page.follower, 'Lea Follower');
    await named(page.passMember, 'Lea Pass');
    await named(page.atelierMember, 'Lea Atelier');
    await named(page.stranger, 'Lea Fremd');
    await named(page.owner, 'Lea Team');
    const find = (viewer: Viewer) =>
      access.forumMentionables(viewer, page.creatorId, { prefix: 'lea' }, 8);
    expect((await find(user(page.follower))).map((one) => one.name)).toEqual([
      'Lea Atelier',
      'Lea Pass',
    ]);
    expect((await find(user(page.stranger))).map((one) => one.name)).toEqual([
      'Lea Atelier',
      'Lea Follower',
      'Lea Pass',
    ]);
    // The team is mentioned under the page's name, never one by one.
    expect((await find(user(page.owner))).map((one) => one.name)).toEqual([
      'Lea Atelier',
      'Lea Follower',
      'Lea Pass',
    ]);
    expect(await find(ANONYMOUS)).toEqual([]);
    expect(await find(user('x'))).toEqual([]);
    expect(await access.forumMentionables(user(page.owner), 'x', { prefix: 'lea' }, 8)).toEqual([]);
    expect(
      await access.forumMentionables(
        user(page.follower),
        page.creatorId,
        { ids: [page.passMember, page.owner, page.stranger, page.follower] },
        8,
      ),
    ).toEqual([{ id: page.passMember, name: 'Lea Pass' }]);
  });
});
