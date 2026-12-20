import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ANONYMOUS, type ForumAudience, type Viewer } from '@aera/domain';
import {
  blockFan,
  createPrismaClient,
  databaseFromClient,
  muteInForum,
  unblockFan,
  liftForumMute,
  type Database,
  type PrismaClient,
} from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { createPlatformAccess, type AccessControl } from '../src/index.js';

/**
 * Chat channels in the one access check (F-98, C-1): who reads a channel,
 * who sees only its name with a lock, who may write there, and that the
 * page's block and a mute in its forum hold in its channels too.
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

/**
 * A live page with its channels on, a free and two paid tiers, a follower,
 * a member of each paid tier and someone signed in without any.
 */
async function channelPage(options: { publish?: boolean; switchedOff?: boolean } = {}) {
  const owner = await person('owner');
  const creator = await client.creator.create({
    data: {
      slug: unique('atelier'),
      types: ['community'],
      ...(options.switchedOff === true ? {} : { areasOn: ['channels'] }),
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
  const holder = async (tierId: string) => {
    const userId = await person('fan');
    await tenant.entitlement.create({
      data: {
        userId,
        creatorId,
        resourceType: 'tier',
        resourceId: tierId,
        sourceType: 'gift',
        sourceId: tierId,
        startsAt: past,
      },
    });
    return userId;
  };
  const follower = await holder(free.id);
  const passMember = await holder(pass.id);
  const atelierMember = await holder(atelier.id);
  const stranger = await person('stranger');

  let position = 0;
  const channel = async (
    gates: { read: ForumAudience; write?: ForumAudience },
    tierIds: string[] = [],
  ) => {
    const tiersOf = (audience: ForumAudience) => (audience === 'tiers' ? tierIds : []);
    const write = gates.write ?? gates.read;
    return (
      await tenant.chatChannel.create({
        data: {
          creatorId,
          name: `Kanal ${position}`,
          position: position++,
          readAudience: gates.read,
          readTierIds: tiersOf(gates.read),
          writeAudience: write,
          writeTierIds: tiersOf(write),
        },
      })
    ).id;
  };
  return {
    creatorId,
    owner,
    tenant,
    tiers: { free: free.id, pass: pass.id, atelier: atelier.id },
    follower,
    passMember,
    atelierMember,
    stranger,
    channel,
  };
}

type Page = Awaited<ReturnType<typeof channelPage>>;

async function rights(page: Page, viewer: Viewer, channelId: string) {
  const answer = (await access.channelRights(viewer, page.creatorId, [channelId])).get(channelId);
  if (answer === undefined) throw new Error('Every channel asked is answered');
  return { read: answer.read.allowed, write: answer.write.allowed };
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

describe('who reads a channel and writes in it (C-1, F-98 point 1)', () => {
  it('opens a public channel to everyone, and writing to whom the channel says', async () => {
    const page = await channelPage();
    const channelId = await page.channel({ read: 'public', write: 'followers' });
    expect(await rights(page, ANONYMOUS, channelId)).toEqual({ read: true, write: false });
    expect(await rights(page, user(page.stranger), channelId)).toEqual({
      read: true,
      write: false,
    });
    expect(await rights(page, user(page.follower), channelId)).toEqual({
      read: true,
      write: true,
    });
    expect(await rights(page, user(page.passMember), channelId)).toEqual({
      read: true,
      write: true,
    });
    expect(await rights(page, user(page.owner), channelId)).toEqual({ read: true, write: true });
  });

  it('lets no one write signed out, nor with a guest’s purchase key', async () => {
    const page = await channelPage();
    const channelId = await page.channel({ read: 'public', write: 'public' });
    expect(await rights(page, user(page.stranger), channelId)).toEqual({
      read: true,
      write: true,
    });
    const signedOut = (await access.channelRights(ANONYMOUS, page.creatorId, [channelId])).get(
      channelId,
    );
    expect(signedOut?.write).toEqual({ allowed: false, reason: 'sign_in_required' });
    const guest = (
      await access.channelRights({ kind: 'guest', claimHash: 'a'.repeat(64) }, page.creatorId, [
        channelId,
      ])
    ).get(channelId);
    expect(guest?.read.allowed).toBe(true);
    expect(guest?.write).toEqual({ allowed: false, reason: 'sign_in_required' });
  });

  it('keeps a channel of some tiers, or of members, to them', async () => {
    const page = await channelPage();
    const some = await page.channel({ read: 'tiers' }, [page.tiers.atelier]);
    expect(await rights(page, user(page.atelierMember), some)).toEqual({
      read: true,
      write: true,
    });
    expect(await rights(page, user(page.passMember), some)).toEqual({
      read: false,
      write: false,
    });
    const members = await page.channel({ read: 'members' });
    expect((await rights(page, user(page.passMember), members)).read).toBe(true);
    expect((await rights(page, user(page.follower), members)).read).toBe(false);
  });

  it('shows the name of a locked channel to everyone, never more', async () => {
    const page = await channelPage();
    const locked = await page.channel({ read: 'members' });
    const ref = { creatorId: page.creatorId, type: 'channel' as const, id: locked };
    expect(await access.canAccess(user(page.follower), ref)).toEqual({
      allowed: false,
      reason: 'no_entitlement',
    });
    const readers = await access.readersOf(page.creatorId, 'channel', locked, [page.follower]);
    expect(readers.get(page.follower)?.whole.allowed).toBe(false);
    expect(readers.get(page.follower)?.card.allowed).toBe(true);
    expect((await access.canAccess(user(page.passMember), ref)).allowed).toBe(true);
  });

  it('keeps the channels of a draft page, and ones switched off, to its team', async () => {
    for (const options of [{ publish: false }, { switchedOff: true }]) {
      const page = await channelPage(options);
      const channelId = await page.channel({ read: 'public', write: 'public' });
      expect(await rights(page, user(page.owner), channelId)).toEqual({
        read: true,
        write: true,
      });
      // Not locked but not there: not even its name.
      const found = (
        await access.channelRights(user(page.passMember), page.creatorId, [channelId])
      ).get(channelId);
      expect(found?.read).toEqual({ allowed: false, reason: 'not_found' });
      expect(found?.write).toEqual({ allowed: false, reason: 'not_found' });
      const readers = await access.readersOf(page.creatorId, 'channel', channelId, [
        page.passMember,
      ]);
      expect(readers.get(page.passMember)?.card.allowed).toBe(false);
    }
  });

  it('finds no channel of another page, and none that is not there', async () => {
    const page = await channelPage();
    const other = await channelPage();
    const channelId = await other.channel({ read: 'public' });
    const answers = await access.channelRights(user(page.owner), page.creatorId, [
      channelId,
      'kein-kanal',
    ]);
    expect(answers.get(channelId)?.read).toEqual({ allowed: false, reason: 'not_found' });
    expect(answers.get('kein-kanal')?.read).toEqual({ allowed: false, reason: 'not_found' });
    expect(
      (await access.channelRights(ANONYMOUS, 'keine-seite', [channelId])).get(channelId)?.read,
    ).toEqual({ allowed: false, reason: 'not_found' });
  });

  it('previews a channel as a guest or a member of a tier for the team only', async () => {
    const page = await channelPage({ publish: false });
    const locked = await page.channel({ read: 'tiers' }, [page.tiers.atelier]);
    const asMember = await access.previewMany(
      user(page.owner),
      { kind: 'member', tierId: page.tiers.atelier },
      page.creatorId,
      'channel',
      [locked],
    );
    expect(asMember.get(locked)?.allowed).toBe(true);
    const asGuest = await access.previewMany(
      user(page.owner),
      { kind: 'guest' },
      page.creatorId,
      'channel',
      [locked],
    );
    expect(asGuest.get(locked)?.allowed).toBe(false);
  });
});

describe('pictures in channels (F-98: up to 4 per message)', () => {
  async function picture(page: Page, channelId: string, held = false) {
    const message = await page.tenant.chatMessage.create({
      data: {
        creatorId: page.creatorId,
        channelId,
        authorId: page.atelierMember,
        asCreator: false,
        body: 'Schau mal',
        ...(held ? { heldAt: new Date() } : {}),
      },
    });
    const media = await page.tenant.media.create({
      data: {
        creatorId: page.creatorId,
        uploadedBy: page.atelierMember,
        purpose: 'channel_image',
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
    await page.tenant.chatMessageMedia.create({
      data: {
        messageId: message.id,
        mediaId: media.id,
        channelId,
        creatorId: page.creatorId,
        position: 0,
      },
    });
    return {
      messageId: message.id,
      file: { creatorId: page.creatorId, mediaId: media.id, variant: 'w960' },
    };
  }

  it('shows a message’s pictures to whoever reads its channel, never with its name alone', async () => {
    const page = await channelPage();
    const locked = await page.channel({ read: 'tiers' }, [page.tiers.atelier]);
    const { file } = await picture(page, locked);
    expect((await access.canAccessMedia(user(page.atelierMember), file)).allowed).toBe(true);
    expect((await access.canAccessMedia(user(page.owner), file)).allowed).toBe(true);
    expect((await access.canAccessMedia(user(page.passMember), file)).allowed).toBe(false);
    expect((await access.canAccessMedia(ANONYMOUS, file)).allowed).toBe(false);
    const open = await page.channel({ read: 'public' });
    const shown = await picture(page, open);
    expect((await access.canAccessMedia(ANONYMOUS, shown.file)).allowed).toBe(true);
  });

  it('shows the pictures of a deleted message to nobody but the team', async () => {
    const page = await channelPage();
    const open = await page.channel({ read: 'public' });
    const { messageId, file } = await picture(page, open);
    await page.tenant.chatMessage.update({
      where: { id: messageId },
      data: { body: null, removedAt: new Date() },
    });
    expect((await access.canAccessMedia(ANONYMOUS, file)).allowed).toBe(false);
    expect((await access.canAccessMedia(user(page.atelierMember), file)).allowed).toBe(false);
    // In the trash, even the team no longer gets the file.
    await page.tenant.media.update({
      where: { id: file.mediaId },
      data: { deletedAt: new Date() },
    });
    expect(await access.canAccessMedia(user(page.owner), file)).toEqual({
      allowed: false,
      reason: 'not_found',
    });
  });

  it('shows the pictures of a message that waits for the team to its author alone (F-98)', async () => {
    const page = await channelPage();
    const open = await page.channel({ read: 'public' });
    const { messageId, file } = await picture(page, open, true);
    expect((await access.canAccessMedia(user(page.atelierMember), file)).allowed).toBe(true);
    expect((await access.canAccessMedia(user(page.owner), file)).allowed).toBe(true);
    expect((await access.canAccessMedia(user(page.passMember), file)).allowed).toBe(false);
    expect((await access.canAccessMedia(ANONYMOUS, file)).allowed).toBe(false);
    // The author sees them only as long as they read the channel.
    const closed = await page.channel({ read: 'tiers' }, [page.tiers.pass]);
    const elsewhere = await picture(page, closed, true);
    expect((await access.canAccessMedia(user(page.atelierMember), elsewhere.file)).allowed).toBe(
      false,
    );
    // Released, they are the channel's.
    await page.tenant.chatMessage.update({ where: { id: messageId }, data: { heldAt: null } });
    expect((await access.canAccessMedia(ANONYMOUS, file)).allowed).toBe(true);
  });

  async function platformUser(role: 'admin' | 'moderator') {
    return (
      await client.user.create({
        data: { email: `${unique(role)}@example.test`, platformRole: role },
      })
    ).id;
  }

  it('shows the pictures of a message the moderation locked to nobody, the team included (A-4)', async () => {
    const page = await channelPage();
    const open = await page.channel({ read: 'public' });
    const { messageId, file } = await picture(page, open);
    const other = await picture(page, open);
    const done = await db.moderation.lock({
      target: { type: 'channel_message', creatorId: page.creatorId, id: messageId },
      reason: 'Verstoss gegen die Regeln der Plattform.',
      actorUserId: await platformUser('admin'),
      now: new Date(),
    });
    expect(done).toMatchObject({ status: 'done' });
    for (const viewer of [ANONYMOUS, user(page.atelierMember), user(page.owner)]) {
      expect(await access.canAccessMedia(viewer, file)).toEqual({
        allowed: false,
        reason: 'locked',
      });
    }
    // The pictures of another message are not touched.
    expect((await access.canAccessMedia(ANONYMOUS, other.file)).allowed).toBe(true);
    const undone = await db.moderation.unlock({
      target: { type: 'channel_message', creatorId: page.creatorId, id: messageId },
      reason: 'Doch kein Verstoss.',
      actorUserId: await platformUser('admin'),
      now: new Date(),
    });
    expect(undone).toMatchObject({ status: 'done' });
    expect((await access.canAccessMedia(ANONYMOUS, file)).allowed).toBe(true);
  });

  it('shows a reported message’s pictures to the moderation of Aera, and no others', async () => {
    const page = await channelPage();
    const open = await page.channel({ read: 'tiers' }, [page.tiers.atelier]);
    const { messageId, file } = await picture(page, open);
    const other = await picture(page, open);
    const moderator = await platformUser('moderator');
    expect(await access.reviewMedia(user(moderator), file)).toEqual({
      allowed: false,
      reason: 'not_found',
    });
    const made = await db.moderation.report({
      target: { type: 'channel_message', creatorId: page.creatorId, id: messageId },
      kind: 'report',
      reason: 'illegal',
      reporterUserId: page.atelierMember,
      description: 'Das ist rechtswidrig.',
      now: new Date(),
      dueAt: new Date(Date.now() + 24 * HOUR),
    });
    expect(made).toMatchObject({ status: 'created' });
    expect(await access.reviewMedia(user(moderator), file)).toEqual({
      allowed: true,
      via: 'moderation',
    });
    expect((await access.reviewMedia(user(moderator), other.file)).allowed).toBe(false);
  });
});

describe('kept out of the channels with the forum (F-98 point 4)', () => {
  it('lets a muted or blocked fan read on, but no longer write, and never keeps out the team', async () => {
    const page = await channelPage();
    const channelId = await page.channel({ read: 'public', write: 'public' });
    const at = new Date();
    const fan = user(page.passMember);
    const answer = async (viewer: Viewer) => {
      const found = (await access.channelRights(viewer, page.creatorId, [channelId])).get(
        channelId,
      );
      if (found === undefined) throw new Error('Every channel asked is answered');
      return found;
    };
    expect((await answer(fan)).restraint).toBeNull();

    // A mute in the page's forum holds in its channels.
    const until = new Date(at.getTime() + 24 * HOUR);
    await muteInForum(page.tenant, { userId: page.passMember, mutedBy: page.owner, until, at });
    const muted = await answer(fan);
    expect(muted.restraint).toEqual({ kind: 'muted', until });
    expect(muted.read.allowed).toBe(true);
    expect(muted.write).toEqual({ allowed: false, reason: 'no_entitlement' });
    expect((await rights(page, user(page.follower), channelId)).write).toBe(true);

    // So does the page's block, before a mute.
    await blockFan(page.tenant, { userId: page.passMember, blockedBy: page.owner, at });
    expect((await answer(fan)).restraint).toEqual({ kind: 'blocked' });
    await unblockFan(page.tenant, page.passMember);
    await liftForumMute(page.tenant, page.passMember);
    expect(await rights(page, fan, channelId)).toEqual({ read: true, write: true });

    expect((await answer(user(page.owner))).restraint).toBeNull();
  });

  it('says nothing of a restraint where the fan may not read', async () => {
    const page = await channelPage();
    const channelId = await page.channel({ read: 'tiers' }, [page.tiers.atelier]);
    await blockFan(page.tenant, {
      userId: page.passMember,
      blockedBy: page.owner,
      at: new Date(),
    });
    const found = (
      await access.channelRights(user(page.passMember), page.creatorId, [channelId])
    ).get(channelId);
    expect(found?.read.allowed).toBe(false);
    expect(found?.restraint).toBeNull();
  });
});

describe('whom the channels may mention (F-98, as FO-11)', () => {
  it('suggests members, followers and who wrote in the channels, never the viewer or the team', async () => {
    const page = await channelPage();
    const named = async (userId: string, displayName: string) => {
      await client.user.update({ where: { id: userId }, data: { displayName } });
    };
    await named(page.follower, 'Lea Follower');
    await named(page.passMember, 'Lea Pass');
    await named(page.stranger, 'Lea Fremd');
    await named(page.owner, 'Lea Team');
    const find = (viewer: Viewer) =>
      access.channelMentionables(viewer, page.creatorId, { prefix: 'lea' }, 8);
    expect((await find(user(page.follower))).map((one) => one.name)).toEqual(['Lea Pass']);
    // Someone without a tier counts once they wrote in a channel as a fan.
    const open = await page.channel({ read: 'public', write: 'followers' });
    await page.tenant.chatMessage.create({
      data: {
        creatorId: page.creatorId,
        channelId: open,
        authorId: page.stranger,
        asCreator: false,
        body: 'Hallo',
      },
    });
    expect((await find(user(page.follower))).map((one) => one.name)).toEqual([
      'Lea Fremd',
      'Lea Pass',
    ]);
    expect((await find(user(page.owner))).map((one) => one.name)).toEqual([
      'Lea Follower',
      'Lea Fremd',
      'Lea Pass',
    ]);
    expect(await find(ANONYMOUS)).toEqual([]);
    expect(
      await access.channelMentionables(
        user(page.follower),
        page.creatorId,
        { ids: [page.passMember, page.owner, page.follower] },
        8,
      ),
    ).toEqual([{ id: page.passMember, name: 'Lea Pass' }]);
  });
});
