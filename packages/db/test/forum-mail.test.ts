import { describe, expect, it } from 'vitest';
import { ringForMentions, ringForPost } from '../src/bell.js';
import { followWhenWriting, markTopicSeen, setFollowing } from '../src/forum-follows.js';
import { claimMentionMail, claimRepliesMail } from '../src/forum-mail.js';
import { createCreator, createUser, useDatabase } from './helpers.js';

/**
 * The claims behind the forum's e-mails (F-96 point 2, Teil 6c-4b): one
 * e-mail about new answers per topic until the person opens it again, one
 * per mention, and where a person may choose them.
 */

const ctx = useDatabase();
const MINUTE = 60_000;
const T0 = new Date('2026-12-19T10:00:00Z');
const later = (minutes: number) => new Date(T0.getTime() + minutes * MINUTE);

async function scene() {
  const { creator } = await createCreator(ctx.client);
  const tenant = ctx.db.forCreator(creator.id);
  await tenant.page.create({ data: { creatorId: creator.id, name: 'Mira Vale' } });
  const forum = await tenant.forum.create({
    data: {
      creatorId: creator.id,
      name: 'Fragen',
      position: 0,
      readAudience: 'public',
      startAudience: 'followers',
      replyAudience: 'followers',
    },
  });
  const [anna, ben] = await Promise.all([createUser(ctx.client), createUser(ctx.client)]);
  const topic = await tenant.forumTopic.create({
    data: {
      creatorId: creator.id,
      forumId: forum.id,
      authorId: anna.id,
      asCreator: false,
      kind: 'text',
      title: 'Welches Licht?',
      body: 'Ich habe nur ein Fenster.',
    },
  });
  return { creatorId: creator.id, tenant, topic, anna, ben };
}

type Scene = Awaited<ReturnType<typeof scene>>;

const claimReplies = (s: Scene, userId: string, at: Date) =>
  claimRepliesMail(s.tenant, { topicId: s.topic.id, userId, at });

describe('the e-mails of the forum (F-96 point 2)', () => {
  it('claims one e-mail about new answers until the topic is opened again', async () => {
    const s = await scene();
    await followWhenWriting(s.tenant, {
      creatorId: s.creatorId,
      topicId: s.topic.id,
      userId: s.anna.id,
      at: T0,
    });
    expect(await claimReplies(s, s.anna.id, later(1))).toBe(true);
    // A second try of the same job finds its own claim and queues again.
    expect(await claimReplies(s, s.anna.id, later(1))).toBe(true);
    // More answers before Anna looks: no second e-mail.
    expect(await claimReplies(s, s.anna.id, later(2))).toBe(false);
    expect(await claimReplies(s, s.anna.id, later(3))).toBe(false);
    // She opens the topic; the next answer may tell her again, once.
    await markTopicSeen(s.tenant, { topicId: s.topic.id, userId: s.anna.id, at: later(4) });
    expect(await claimReplies(s, s.anna.id, later(5))).toBe(true);
    expect(await claimReplies(s, s.anna.id, later(6))).toBe(false);
    const row = await s.tenant.forumTopicFollow.findFirstOrThrow({ where: { userId: s.anna.id } });
    expect(row.mailedAt).toEqual(later(5));

    // Writing counts as opening.
    await followWhenWriting(s.tenant, {
      creatorId: s.creatorId,
      topicId: s.topic.id,
      userId: s.anna.id,
      at: later(7),
    });
    // Two writings at once: one e-mail.
    const raced = await Promise.all([
      claimReplies(s, s.anna.id, later(8)),
      claimReplies(s, s.anna.id, later(9)),
    ]);
    expect(raced.filter(Boolean)).toHaveLength(1);
  });

  it('claims nothing for who does not follow, nor for an id that is none', async () => {
    const s = await scene();
    expect(await claimReplies(s, s.ben.id, later(1))).toBe(false);
    await setFollowing(s.tenant, {
      creatorId: s.creatorId,
      topicId: s.topic.id,
      userId: s.ben.id,
      following: false,
      at: T0,
    });
    expect(await claimReplies(s, s.ben.id, later(1))).toBe(false);
    expect(
      await claimRepliesMail(s.tenant, { topicId: 'nope', userId: s.ben.id, at: later(1) }),
    ).toBe(false);
    expect(
      await claimMentionMail(s.tenant, { mentionId: s.topic.id, userId: 'nope', at: later(1) }),
    ).toBe(false);
  });

  it('claims one e-mail per mention, only where it rang', async () => {
    const s = await scene();
    const mention = await s.tenant.forumMention.create({
      data: {
        creatorId: s.creatorId,
        topicId: s.topic.id,
        userId: s.ben.id,
        authorId: s.anna.id,
        label: 'Ben',
        createdAt: T0,
      },
    });
    const claim = (userId: string, at: Date) =>
      claimMentionMail(s.tenant, { mentionId: mention.id, userId, at });
    // Before the bell rang for it there is nothing to claim.
    expect(await claim(s.ben.id, later(1))).toBe(false);
    await ringForMentions(s.tenant, {
      creatorId: s.creatorId,
      mentions: [{ ...mention }],
      team: [],
      at: T0,
    });
    expect(await claim(s.anna.id, later(1))).toBe(false);
    const raced = await Promise.all([claim(s.ben.id, later(1)), claim(s.ben.id, later(2))]);
    expect(raced.filter(Boolean)).toHaveLength(1);
    const row = await s.tenant.bellItem.findFirstOrThrow({ where: { userId: s.ben.id } });
    // The try that won may try again; any other run finds it sent.
    expect(await claim(s.ben.id, row.mailedAt ?? T0)).toBe(true);
    expect(await claim(s.ben.id, later(3))).toBe(false);
  });

  it('keeps «mailed» for mentions alone (bell_items_mailed_valid)', async () => {
    const s = await scene();
    const post = await s.tenant.post.create({
      data: {
        creatorId: s.creatorId,
        kind: 'text',
        title: 'Neu',
        status: 'published',
        publishedAt: T0,
      },
    });
    await ringForPost(s.tenant, {
      creatorId: s.creatorId,
      postId: post.id,
      userIds: [s.ben.id],
      at: T0,
    });
    await expect(
      s.tenant.bellItem.updateMany({ where: { userId: s.ben.id }, data: { mailedAt: T0 } }),
    ).rejects.toThrow(/bell_items_mailed_valid/);
  });

  it('lists the pages whose forum a person follows a topic in or was named in', async () => {
    const s = await scene();
    const other = await scene();
    await followWhenWriting(s.tenant, {
      creatorId: s.creatorId,
      topicId: s.topic.id,
      userId: s.ben.id,
      at: T0,
    });
    await other.tenant.forumMention.create({
      data: {
        creatorId: other.creatorId,
        topicId: other.topic.id,
        userId: s.ben.id,
        authorId: other.anna.id,
        label: 'Ben',
        createdAt: T0,
      },
    });
    expect(await ctx.db.forumMailPages.creatorsOf(s.ben.id)).toEqual(
      [s.creatorId, other.creatorId].sort(),
    );
    expect(await ctx.db.forumMailPages.creatorsOf(s.anna.id)).toEqual([]);
    expect(await ctx.db.forumMailPages.creatorsOf('nope')).toEqual([]);
  });
});
