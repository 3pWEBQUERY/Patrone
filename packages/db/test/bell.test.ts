import { describe, expect, it } from 'vitest';
import {
  bellKey,
  markConversationBellRead,
  markTopicBellRead,
  ringForAnswer,
  ringForBroadcast,
  ringForInboxAnswer,
  ringForMentions,
  ringForPost,
  ringForWriting,
} from '../src/bell.js';
import { followWhenWriting, setFollowing } from '../src/forum-follows.js';
import { createCreator, createUser, useDatabase } from './helpers.js';

/**
 * The bell in Aera's top bar (F-96 point 2, F-97): what its rows hold, how
 * a further answer brings a topic up again, what the database refuses, and
 * what goes with a deleted account.
 */

const ctx = useDatabase();
const MINUTE = 60_000;
const T0 = new Date('2026-12-19T10:00:00Z');
const later = (minutes: number) => new Date(T0.getTime() + minutes * MINUTE);

async function expectSqlState(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toMatchObject({ code });
}

async function scene() {
  const { creator, owner } = await createCreator(ctx.client);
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
  const [anna, ben, cleo] = await Promise.all([
    createUser(ctx.client),
    createUser(ctx.client),
    createUser(ctx.client),
  ]);
  await ctx.client.user.update({ where: { id: anna.id }, data: { displayName: 'Anna Muster' } });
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
  return { creatorId: creator.id, owner, tenant, forum, topic, anna, ben, cleo };
}

type Scene = Awaited<ReturnType<typeof scene>>;

function reply(s: Scene, authorId: string, body = 'Eine Softbox reicht.') {
  return s.tenant.forumReply.create({
    data: {
      creatorId: s.creatorId,
      topicId: s.topic.id,
      depth: 0,
      authorId,
      asCreator: false,
      body,
    },
  });
}

const follow = (s: Scene, userId: string, at = T0) =>
  followWhenWriting(s.tenant, { creatorId: s.creatorId, topicId: s.topic.id, userId, at });

describe('the bell (F-96 point 2, F-97)', () => {
  it('brings a followed topic up again with each answer, never for the one who wrote', async () => {
    const s = await scene();
    await follow(s, s.anna.id);
    await follow(s, s.ben.id);
    await setFollowing(s.tenant, {
      creatorId: s.creatorId,
      topicId: s.topic.id,
      userId: s.cleo.id,
      following: false,
      at: T0,
    });
    const answer = { creatorId: s.creatorId, topicId: s.topic.id, authorId: s.ben.id };
    expect(await ringForAnswer(s.tenant, { ...answer, at: later(1) })).toBe(1);
    // Nobody but Anna: Ben wrote, Cleo does not follow.
    const rows = await s.tenant.bellItem.findMany({});
    expect(rows).toMatchObject([
      { userId: s.anna.id, kind: 'forum_reply', key: bellKey('forum_reply', s.topic.id) },
    ]);
    expect(rows[0]?.at).toEqual(later(1));

    // Read, then a further answer: the one row, unread again, at its time.
    await markTopicBellRead(s.tenant, { topicId: s.topic.id, userId: s.anna.id, at: later(2) });
    expect((await s.tenant.bellItem.findFirstOrThrow({})).readAt).toEqual(later(2));
    expect(await ringForAnswer(s.tenant, { ...answer, at: later(3) })).toBe(1);
    const again = await s.tenant.bellItem.findMany({});
    expect(again).toHaveLength(1);
    expect(again[0]).toMatchObject({ at: later(3), readAt: null });
    // An answer known before a later one does not turn the time back.
    expect(await ringForAnswer(s.tenant, { ...answer, at: later(2) })).toBe(0);
    expect((await s.tenant.bellItem.findFirstOrThrow({})).at).toEqual(later(3));
    // Anna answers: Ben, who follows, hears of it.
    expect(await ringForAnswer(s.tenant, { ...answer, authorId: s.anna.id, at: later(4) })).toBe(1);
    expect(await s.tenant.bellItem.count({ where: { userId: s.ben.id } })).toBe(1);
  });

  it('rings for what was written: the mentions in it, and followers for an answer', async () => {
    const s = await scene();
    await follow(s, s.anna.id);
    await follow(s, s.cleo.id);
    const answer = await reply(s, s.ben.id, '@Anna Muster');
    await s.tenant.forumMention.create({
      data: {
        creatorId: s.creatorId,
        topicId: s.topic.id,
        replyId: answer.id,
        userId: s.anna.id,
        authorId: s.ben.id,
        label: 'Anna Muster',
        createdAt: later(1),
      },
    });
    // A mention of the team in the topic itself does not ring with the answer.
    await s.tenant.forumMention.create({
      data: {
        creatorId: s.creatorId,
        topicId: s.topic.id,
        userId: null,
        authorId: s.anna.id,
        label: 'Mira Vale',
        createdAt: T0,
      },
    });
    const base = { creatorId: s.creatorId, topicId: s.topic.id, team: [s.owner.id] };
    // Anna is named and follows; Cleo follows.
    expect(
      await ringForWriting(s.tenant, {
        ...base,
        replyId: answer.id,
        authorId: s.ben.id,
        at: later(1),
      }),
    ).toBe(3);
    const rows = await s.tenant.bellItem.findMany({
      orderBy: [{ kind: 'asc' }, { userId: 'asc' }],
    });
    expect(rows.map((row) => [row.kind, row.userId]).sort()).toEqual(
      [
        ['forum_reply', s.anna.id],
        ['forum_reply', s.cleo.id],
        ['forum_mention', s.anna.id],
      ].sort(),
    );
    // The topic itself: its mention of the team, and nobody else.
    expect(
      await ringForWriting(s.tenant, { ...base, replyId: null, authorId: s.anna.id, at: later(2) }),
    ).toBe(1);
    expect(
      await s.tenant.bellItem.count({ where: { userId: s.owner.id, kind: 'forum_mention' } }),
    ).toBe(1);
  });

  it('tells the person named, or the team but the writer, once per mention', async () => {
    const s = await scene();
    const answer = await reply(s, s.ben.id, '@Anna Muster und @Mira Vale');
    const [toAnna, toTeam] = await Promise.all([
      s.tenant.forumMention.create({
        data: {
          creatorId: s.creatorId,
          topicId: s.topic.id,
          replyId: answer.id,
          userId: s.anna.id,
          authorId: s.ben.id,
          label: 'Anna Muster',
          createdAt: later(1),
        },
      }),
      s.tenant.forumMention.create({
        data: {
          creatorId: s.creatorId,
          topicId: s.topic.id,
          replyId: answer.id,
          userId: null,
          authorId: s.ben.id,
          label: 'Mira Vale',
          createdAt: later(1),
        },
      }),
    ]);
    const mentions = [toAnna, toTeam].map((m) => ({
      id: m.id,
      topicId: m.topicId,
      userId: m.userId,
      authorId: m.authorId,
    }));
    const input = { creatorId: s.creatorId, mentions, team: [s.owner.id, s.ben.id], at: later(1) };
    // Anna, and the owner; Ben is on the team, but wrote it.
    expect(await ringForMentions(s.tenant, input)).toBe(2);
    expect(await ringForMentions(s.tenant, input)).toBe(0);
    expect(
      (await s.tenant.bellItem.findMany({ orderBy: { userId: 'asc' } })).map((row) => [
        row.userId,
        row.mentionId,
      ]),
    ).toEqual(
      [
        [s.anna.id, toAnna.id],
        [s.owner.id, toTeam.id],
      ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    );
    expect(await ringForMentions(s.tenant, { ...input, mentions: [] })).toBe(0);

    // What the person's bell reads: the page, the topic, who wrote, and
    // whether the answer is still there.
    const rows = await ctx.db.bell.rowsOf(s.anna.id, 10);
    expect(rows).toMatchObject([
      {
        kind: 'forum_mention',
        read: false,
        page: { name: 'Mira Vale' },
        topic: { id: s.topic.id, title: 'Welches Licht?' },
        mention: { id: toAnna.id, userId: s.anna.id, replyId: answer.id, asCreator: false },
      },
    ]);
    expect(rows[0]?.mention?.sourceGone).toBe(false);
    await s.tenant.forumReply.update({
      where: { id: answer.id },
      data: { removedAt: later(2), body: null },
    });
    expect((await ctx.db.bell.rowsOf(s.anna.id, 10))[0]?.mention?.sourceGone).toBe(true);
  });

  it('keeps posts, broadcasts and answers in the inbox as one row each', async () => {
    const s = await scene();
    const post = await s.tenant.post.create({
      data: { creatorId: s.creatorId, title: 'Neue Demo', status: 'published', publishedAt: T0 },
    });
    const broadcast = await s.tenant.broadcast.create({
      data: {
        creatorId: s.creatorId,
        senderId: s.owner.id,
        body: 'Hallo',
        group: 'members',
        bought: false,
      },
    });
    const conversation = await s.tenant.conversation.create({
      data: {
        creatorId: s.creatorId,
        fanId: s.anna.id,
        lastMessageAt: T0,
        lastAuthor: 'creator',
      },
    });
    const base = { creatorId: s.creatorId, at: later(1) };
    const fans = [s.anna.id, s.ben.id];
    expect(await ringForPost(s.tenant, { ...base, postId: post.id, userIds: fans })).toBe(2);
    expect(await ringForPost(s.tenant, { ...base, postId: post.id, userIds: fans })).toBe(0);
    expect(await ringForPost(s.tenant, { ...base, postId: post.id, userIds: [] })).toBe(0);
    expect(
      await ringForBroadcast(s.tenant, { ...base, broadcastId: broadcast.id, userIds: fans }),
    ).toBe(2);
    expect(
      await ringForBroadcast(s.tenant, { ...base, broadcastId: broadcast.id, userIds: [] }),
    ).toBe(0);
    const answered = { creatorId: s.creatorId, conversationId: conversation.id, fanId: s.anna.id };
    await ringForInboxAnswer(s.tenant, { ...answered, at: later(2) });
    await markConversationBellRead(s.tenant, {
      conversationId: conversation.id,
      userId: s.anna.id,
      at: later(3),
    });
    await ringForInboxAnswer(s.tenant, { ...answered, at: later(4) });
    const inbox = await s.tenant.bellItem.findMany({ where: { kind: 'inbox_answer' } });
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({ at: later(4), readAt: null, conversationId: conversation.id });

    // Anna's bell: newest first, with the post's title.
    const rows = await ctx.db.bell.rowsOf(s.anna.id, 10);
    expect(rows.map((row) => row.kind)).toEqual(['inbox_answer', 'broadcast', 'new_post']);
    expect(rows[2]).toMatchObject({ post: { id: post.id, title: 'Neue Demo' } });
    expect(rows[1]).toMatchObject({ broadcastId: broadcast.id });

    // The newest one, and the unread ones besides.
    await ctx.db.bell.markRead(s.anna.id, [present(rows[1]).id], later(5));
    expect((await ctx.db.bell.rowsOf(s.anna.id, 1)).map((row) => row.kind)).toEqual([
      'inbox_answer',
      'new_post',
    ]);
    expect(await ctx.db.bell.markRead(s.anna.id, [], later(5))).toBe(0);
    expect(await ctx.db.bell.markRead(s.anna.id, ['x'], later(5))).toBe(0);
    // Ben's rows are not Anna's to mark.
    const bens = await ctx.db.bell.rowsOf(s.ben.id, 10);
    expect(
      await ctx.db.bell.markRead(
        s.anna.id,
        bens.map((row) => row.id),
        later(5),
      ),
    ).toBe(0);
    expect(await ctx.db.bell.markRead(s.anna.id, 'all', later(5))).toBe(2);
    expect((await ctx.db.bell.rowsOf(s.anna.id, 10)).every((row) => row.read)).toBe(true);
    expect((await ctx.db.bell.rowsOf(s.ben.id, 10)).some((row) => row.read)).toBe(false);
  });

  it('refuses rows whose kind, key and reference do not fit', async () => {
    const s = await scene();
    const row = {
      userId: s.anna.id,
      creatorId: s.creatorId,
      kind: 'forum_reply' as const,
      key: bellKey('forum_reply', s.topic.id),
      topicId: s.topic.id,
      at: T0,
      createdAt: T0,
    };
    await expect(
      s.tenant.bellItem.create({ data: { ...row, key: 'forum_reply:x' } }),
    ).rejects.toThrow('bell_items_target_valid');
    await expect(s.tenant.bellItem.create({ data: { ...row, kind: 'new_post' } })).rejects.toThrow(
      'bell_items_target_valid',
    );
    await expect(s.tenant.bellItem.create({ data: { ...row, at: later(-1) } })).rejects.toThrow(
      'bell_items_times_valid',
    );
    await expect(s.tenant.bellItem.create({ data: { ...row, readAt: later(-1) } })).rejects.toThrow(
      'bell_items_times_valid',
    );
    await s.tenant.bellItem.create({ data: row });
    await expectSqlState(s.tenant.bellItem.create({ data: row }), 'P2002');
    // A topic of another page is not this page's.
    const other = await scene();
    await expectSqlState(
      s.tenant.bellItem.create({
        data: {
          ...row,
          userId: s.ben.id,
          key: bellKey('forum_reply', other.topic.id),
          topicId: other.topic.id,
        },
      }),
      'P2003',
    );
  });

  it('reads only what it may, and writes nothing without a page or a time', async () => {
    const s = await scene();
    await expect(ctx.db.bell.rowsOf('x', 10)).resolves.toEqual([]);
    await expect(ctx.db.bell.rowsOf(s.anna.id, 0)).rejects.toThrow(RangeError);
    await expect(ctx.db.bell.rowsOf(s.anna.id, 101)).rejects.toThrow(RangeError);
    await expect(ctx.db.bell.markRead('x', 'all', T0)).resolves.toBe(0);
    await expect(
      ringForPost(s.tenant, { creatorId: 'x', postId: s.topic.id, userIds: [], at: T0 }),
    ).rejects.toThrow(RangeError);
    await expect(
      ringForPost(s.tenant, {
        creatorId: s.creatorId,
        postId: s.topic.id,
        userIds: [],
        at: new Date(Number.NaN),
      }),
    ).rejects.toThrow(RangeError);
    // No followers: nothing to write.
    expect(
      await ringForAnswer(s.tenant, {
        creatorId: s.creatorId,
        topicId: s.topic.id,
        authorId: s.ben.id,
        at: T0,
      }),
    ).toBe(0);
  });

  it('forgets the bell of a deleted account, and the mentions that went with it', async () => {
    const s = await scene();
    await follow(s, s.anna.id);
    await ringForAnswer(s.tenant, {
      creatorId: s.creatorId,
      topicId: s.topic.id,
      authorId: s.ben.id,
      at: later(1),
    });
    // Ben mentions Cleo; Ben's account goes, and so does what told Cleo.
    const answer = await reply(s, s.ben.id, '@Cleo');
    const mention = await s.tenant.forumMention.create({
      data: {
        creatorId: s.creatorId,
        topicId: s.topic.id,
        replyId: answer.id,
        userId: s.cleo.id,
        authorId: s.ben.id,
        label: 'Cleo',
        createdAt: later(1),
      },
    });
    await ringForMentions(s.tenant, {
      creatorId: s.creatorId,
      mentions: [{ id: mention.id, topicId: s.topic.id, userId: s.cleo.id, authorId: s.ben.id }],
      team: [s.owner.id],
      at: later(1),
    });
    expect(await s.tenant.bellItem.count({})).toBe(2);
    await ctx.db.deletion.deleteAccount({ userId: s.ben.id, at: later(2) });
    expect(await s.tenant.bellItem.count({ where: { userId: s.cleo.id } })).toBe(0);
    expect(await s.tenant.bellItem.count({ where: { userId: s.anna.id } })).toBe(1);
    await ctx.db.deletion.deleteAccount({ userId: s.anna.id, at: later(3) });
    expect(await s.tenant.bellItem.count({})).toBe(0);
    const audit = await ctx.client.auditLog.findFirstOrThrow({
      where: { action: 'account.deleted', targetId: s.anna.id },
      select: { metadata: true },
    });
    expect(audit.metadata).toMatchObject({ bellItems: 1 });
  });
});

function present<T>(value: T | undefined | null): T {
  if (value === undefined || value === null) throw new Error('Expected a value');
  return value;
}
