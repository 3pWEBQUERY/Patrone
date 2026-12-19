import { describe, expect, it } from 'vitest';
import { controversy, popularRank } from '@aera/domain';
import { DbRuleViolation, isUniqueViolation, translateDbError } from '../src/errors.js';
import { followWhenWriting, markTopicSeen, setFollowing, setSaved } from '../src/forum-follows.js';
import { liftForumMute, muteInForum } from '../src/forum-mutes.js';
import { createCreator, createUser, useDatabase } from './helpers.js';

/** The value, which the test has just made sure is there. */
function present<T>(value: T | undefined | null): T {
  if (value === undefined || value === null) throw new Error('Expected a value');
  return value;
}

/**
 * The forum (BAUPLAN §31 part 6a, F-94): what the tables hold, what the
 * database refuses, and the counts and ranks it keeps itself.
 */

const ctx = useDatabase();
const DAY = 24 * 60 * 60 * 1000;

async function scene() {
  const { creator, owner } = await createCreator(ctx.client);
  const tenant = ctx.db.forCreator(creator.id);
  const forum = await tenant.forum.create({
    data: {
      creatorId: creator.id,
      name: 'Fragen an Mira',
      position: 0,
      readAudience: 'public',
      startAudience: 'followers',
      replyAudience: 'followers',
    },
  });
  const fan = await createUser(ctx.client);
  return { creatorId: creator.id, owner, tenant, forum, fan };
}

type Scene = Awaited<ReturnType<typeof scene>>;

function topic(
  s: Scene,
  data: Partial<{
    kind: 'text' | 'image' | 'link' | 'poll';
    title: string;
    body: string;
    linkUrl: string;
    authorId: string;
    createdAt: Date;
  }> = {},
) {
  const kind = data.kind ?? 'text';
  return s.tenant.forumTopic.create({
    data: {
      creatorId: s.creatorId,
      forumId: s.forum.id,
      authorId: data.authorId ?? s.fan.id,
      asCreator: false,
      kind,
      title: data.title ?? 'Welches Licht für ein kleines Zimmer?',
      body: data.body ?? (kind === 'text' ? 'Ich habe nur ein Fenster.' : ''),
      ...(data.linkUrl === undefined ? {} : { linkUrl: data.linkUrl }),
      ...(data.createdAt === undefined ? {} : { createdAt: data.createdAt }),
    },
  });
}

function reply(
  s: Scene,
  topicId: string,
  data: Partial<{ parentId: string; depth: number; body: string; authorId: string }> = {},
) {
  return s.tenant.forumReply.create({
    data: {
      creatorId: s.creatorId,
      topicId,
      depth: data.depth ?? 0,
      authorId: data.authorId ?? s.fan.id,
      asCreator: false,
      body: data.body ?? 'Eine Softbox reicht.',
      ...(data.parentId === undefined ? {} : { parentId: data.parentId }),
    },
  });
}

async function checkOf(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  const cause = (error as { meta?: { driverAdapterError?: { cause?: Record<string, unknown> } } })
    ?.meta?.driverAdapterError?.cause;
  expect(cause?.originalCode).toBe('23514');
  return String(cause?.originalMessage);
}

async function ruleOf(promise: Promise<unknown>): Promise<string> {
  const error: unknown = await promise.then(
    () => null,
    (caught: unknown) => translateDbError(caught),
  );
  expect(error).toBeInstanceOf(DbRuleViolation);
  return error instanceof DbRuleViolation ? error.rule : '';
}

describe('areas (FO-1, FO-2)', () => {
  it('keeps the name and description as typed', async () => {
    const s = await scene();
    expect(s.forum).toMatchObject({ description: '', readTierIds: [], position: 0 });
    for (const name of ['', ' Fragen', 'Fragen\nan Mira', 'x'.repeat(61)]) {
      expect(
        await checkOf(s.tenant.forum.update({ where: { id: s.forum.id }, data: { name } })),
      ).toContain('forums_name_valid');
    }
    expect(
      await checkOf(
        s.tenant.forum.update({ where: { id: s.forum.id }, data: { description: 'Zwei\nZeilen' } }),
      ),
    ).toContain('forums_description_valid');
  });

  it('names tiers exactly for «Einzelne Stufen»', async () => {
    const s = await scene();
    const tierId = crypto.randomUUID();
    expect(
      await checkOf(
        s.tenant.forum.update({ where: { id: s.forum.id }, data: { readAudience: 'tiers' } }),
      ),
    ).toContain('forums_tiers_valid');
    expect(
      await checkOf(
        s.tenant.forum.update({ where: { id: s.forum.id }, data: { replyTierIds: [tierId] } }),
      ),
    ).toContain('forums_tiers_valid');
    const narrowed = await s.tenant.forum.update({
      where: { id: s.forum.id },
      data: {
        readAudience: 'tiers',
        readTierIds: [tierId],
        startAudience: 'tiers',
        startTierIds: [tierId],
        replyAudience: 'tiers',
        replyTierIds: [tierId],
      },
    });
    expect(narrowed.readTierIds).toEqual([tierId]);
  });

  it('cannot be removed while it holds topics', async () => {
    const s = await scene();
    await topic(s);
    await expect(s.tenant.forum.delete({ where: { id: s.forum.id } })).rejects.toThrow();
    const empty = await s.tenant.forum.create({
      data: {
        creatorId: s.creatorId,
        name: 'Leer',
        position: 1,
        readAudience: 'public',
        startAudience: 'followers',
        replyAudience: 'followers',
      },
    });
    await s.tenant.forum.delete({ where: { id: empty.id } });
    expect(await s.tenant.forum.count()).toBe(1);
  });
});

describe('topics (FO-3)', () => {
  it('starts without answers or votes, ranked by its age', async () => {
    const s = await scene();
    const createdAt = new Date('2026-12-18T10:00:00Z');
    const t = await topic(s, { createdAt });
    expect(t).toMatchObject({ replyCount: 0, votesUp: 0, votesDown: 0, score: 0, controversy: 0 });
    expect(t.popularRank).toBeCloseTo(popularRank({ up: 0, down: 0 }, createdAt), 6);
  });

  it('keeps its words as typed, a text on a text topic, a link on a link topic', async () => {
    const s = await scene();
    expect(await checkOf(topic(s, { title: ' Licht' }))).toContain('forum_topics_words_valid');
    expect(await checkOf(topic(s, { title: 'x'.repeat(121) }))).toContain(
      'forum_topics_words_valid',
    );
    expect(await checkOf(topic(s, { body: '' }))).toContain('forum_topics_words_valid');
    expect(await checkOf(topic(s, { kind: 'link' }))).toContain('forum_topics_link_valid');
    expect(await checkOf(topic(s, { kind: 'link', linkUrl: 'javascript:alert(1)' }))).toContain(
      'forum_topics_link_valid',
    );
    expect(await checkOf(topic(s, { linkUrl: 'https://example.org/' }))).toContain(
      'forum_topics_link_valid',
    );
    const link = await topic(s, { kind: 'link', linkUrl: 'https://example.org/licht' });
    expect(link.body).toBe('');
  });

  it('changes only by its deletion, once, and is never removed', async () => {
    const s = await scene();
    const t = await topic(s);
    const where = { id: t.id };
    expect(await ruleOf(s.tenant.forumTopic.update({ where, data: { title: 'Neu' } }))).toBe(
      'forumChange',
    );
    expect(
      await ruleOf(s.tenant.forumTopic.update({ where, data: { forumId: crypto.randomUUID() } })),
    ).toBe('forumChange');
    expect(await ruleOf(s.tenant.forumTopic.update({ where, data: { replyCount: 3 } }))).toBe(
      'forumChange',
    );
    expect(
      await ruleOf(s.tenant.forumTopic.update({ where, data: { score: 1, votesUp: 1 } })),
    ).toBe('forumChange');
    const removed = await s.tenant.forumTopic.update({
      where,
      data: { removedAt: new Date(), title: null, body: null },
    });
    expect(removed).toMatchObject({ title: null, body: null });
    expect(
      await ruleOf(s.tenant.forumTopic.update({ where, data: { removedAt: new Date() } })),
    ).toBe('forumChange');
    expect(await ruleOf(s.tenant.forumTopic.delete({ where }))).toBe('forumChange');
  });

  it('takes ready pictures its author sent, only on a picture topic', async () => {
    const s = await scene();
    const upload = (uploadedBy: string, status: 'ready' | 'processing' = 'ready') =>
      s.tenant.media.create({
        data: {
          creatorId: s.creatorId,
          uploadedBy,
          purpose: 'forum_image',
          status,
          fileName: 'aufbau.png',
          declaredType: 'image/png',
          contentType: 'image/png',
          byteSize: 4096n,
          variants:
            status === 'ready'
              ? [{ name: 'original', contentType: 'image/png', byteSize: 4096 }]
              : [],
          uploadExpiresAt: new Date(Date.now() + DAY),
          processedAt: status === 'ready' ? new Date() : null,
        },
      });
    const picture = (topicId: string, mediaId: string, position = 0) =>
      s.tenant.forumTopicMedia.create({
        data: { topicId, mediaId, creatorId: s.creatorId, position },
      });
    const gallery = await topic(s, { kind: 'image' });
    const own = await upload(s.fan.id);
    await picture(gallery.id, own.id);
    expect(await ruleOf(picture(gallery.id, (await upload(s.owner.id)).id, 1))).toBe('forumChange');
    expect(await ruleOf(picture(gallery.id, (await upload(s.fan.id, 'processing')).id, 1))).toBe(
      'forumChange',
    );
    const text = await topic(s);
    expect(await ruleOf(picture(text.id, (await upload(s.fan.id)).id))).toBe('forumChange');
    // A picture belongs to one topic.
    const second = await topic(s, { kind: 'image' });
    await expect(picture(second.id, own.id)).rejects.toThrow();
    expect(
      await ruleOf(
        s.tenant.forumTopicMedia.update({
          where: { topicId_mediaId: { topicId: gallery.id, mediaId: own.id } },
          data: { position: 2 },
        }),
      ),
    ).toBe('forumChange');
  });

  it('has the answers of a poll on a poll topic only', async () => {
    const s = await scene();
    const poll = await topic(s, { kind: 'poll' });
    const option = await s.tenant.forumPollOption.create({
      data: { creatorId: s.creatorId, topicId: poll.id, position: 0, label: 'Softbox' },
    });
    const text = await topic(s);
    expect(
      await ruleOf(
        s.tenant.forumPollOption.create({
          data: { creatorId: s.creatorId, topicId: text.id, position: 0, label: 'Softbox' },
        }),
      ),
    ).toBe('forumChange');
    expect(
      await checkOf(
        s.tenant.forumPollOption.create({
          data: { creatorId: s.creatorId, topicId: poll.id, position: 1, label: ' Ring' },
        }),
      ),
    ).toContain('forum_poll_options_label_valid');
    await s.tenant.forumPollVote.create({
      data: { creatorId: s.creatorId, topicId: poll.id, optionId: option.id, userId: s.fan.id },
    });
    expect(await s.tenant.forumPollVote.count({ where: { topicId: poll.id } })).toBe(1);
  });
});

describe('answers (FO-5)', () => {
  it('nests one level at a time within the topic, down to depth 20', async () => {
    const s = await scene();
    const t = await topic(s);
    const first = await reply(s, t.id);
    const second = await reply(s, t.id, { parentId: first.id, depth: 1 });
    expect(await ruleOf(reply(s, t.id, { parentId: first.id, depth: 2 }))).toBe('forumChange');
    expect(await ruleOf(reply(s, t.id, { depth: 1 }))).toBe('forumChange');
    expect(await ruleOf(reply(s, t.id, { parentId: second.id, depth: 0 }))).toBe('forumChange');
    const other = await topic(s);
    expect(await ruleOf(reply(s, other.id, { parentId: first.id, depth: 1 }))).toBe('forumChange');
    let parent = second;
    for (let depth = 2; depth <= 20; depth += 1) {
      parent = await reply(s, t.id, { parentId: parent.id, depth });
    }
    expect(await checkOf(reply(s, t.id, { parentId: parent.id, depth: 21 }))).toContain(
      'forum_replies_depth_valid',
    );
  });

  it('counts the answers that are not deleted on the topic and the answer', async () => {
    const s = await scene();
    const t = await topic(s);
    const first = await reply(s, t.id);
    const second = await reply(s, t.id, { parentId: first.id, depth: 1 });
    await reply(s, t.id);
    const after = await s.tenant.forumTopic.findUniqueOrThrow({ where: { id: t.id } });
    expect(after.replyCount).toBe(3);
    expect(after.lastReplyAt).not.toBeNull();
    expect(
      (await s.tenant.forumReply.findUniqueOrThrow({ where: { id: first.id } })).replyCount,
    ).toBe(1);
    await s.tenant.forumReply.update({
      where: { id: second.id },
      data: { removedAt: new Date(), body: null },
    });
    expect((await s.tenant.forumTopic.findUniqueOrThrow({ where: { id: t.id } })).replyCount).toBe(
      2,
    );
    expect(
      (await s.tenant.forumReply.findUniqueOrThrow({ where: { id: first.id } })).replyCount,
    ).toBe(0);
    // A deleted answer takes no answers, and a deleted topic none either.
    expect(await ruleOf(reply(s, t.id, { parentId: second.id, depth: 2 }))).toBe('forumChange');
    await s.tenant.forumTopic.update({
      where: { id: t.id },
      data: { removedAt: new Date(), title: null, body: null },
    });
    expect(await ruleOf(reply(s, t.id))).toBe('forumChange');
  });

  it('keeps its text until deleted, once, and is never removed', async () => {
    const s = await scene();
    const t = await topic(s);
    const r = await reply(s, t.id);
    const where = { id: r.id };
    expect(await ruleOf(s.tenant.forumReply.update({ where, data: { body: 'Anders' } }))).toBe(
      'forumChange',
    );
    expect(
      await ruleOf(s.tenant.forumReply.update({ where, data: { votesUp: 1, score: 1 } })),
    ).toBe('forumChange');
    expect(
      await checkOf(s.tenant.forumReply.update({ where, data: { removedAt: new Date() } })),
    ).toContain('forum_replies_body_valid');
    await s.tenant.forumReply.update({ where, data: { removedAt: new Date(), body: null } });
    expect(await ruleOf(s.tenant.forumReply.delete({ where }))).toBe('forumChange');
  });
});

describe('votes (FO-4)', () => {
  it('count up and down on a topic, with its ranks, as votes come, change and go', async () => {
    const s = await scene();
    const t = await topic(s);
    const voters = await Promise.all([1, 2, 3].map(() => createUser(ctx.client)));
    const vote = (userId: string, value: number) =>
      s.tenant.forumTopicVote.upsert({
        where: { topicId_userId: { topicId: t.id, userId } },
        create: { topicId: t.id, userId, creatorId: s.creatorId, value },
        update: { value },
      });
    await vote(present(voters[0]).id, 1);
    await vote(present(voters[1]).id, 1);
    await vote(present(voters[2]).id, -1);
    let now = await s.tenant.forumTopic.findUniqueOrThrow({ where: { id: t.id } });
    expect(now).toMatchObject({ votesUp: 2, votesDown: 1, score: 1 });
    expect(now.controversy).toBeCloseTo(controversy({ up: 2, down: 1 }), 9);
    expect(now.popularRank).toBeCloseTo(popularRank({ up: 2, down: 1 }, t.createdAt), 9);
    await vote(present(voters[2]).id, 1);
    await s.tenant.forumTopicVote.delete({
      where: { topicId_userId: { topicId: t.id, userId: present(voters[0]).id } },
    });
    now = await s.tenant.forumTopic.findUniqueOrThrow({ where: { id: t.id } });
    expect(now).toMatchObject({ votesUp: 2, votesDown: 0, score: 2, controversy: 0 });
    expect(now.popularRank).toBeCloseTo(popularRank({ up: 2, down: 0 }, t.createdAt), 9);
    expect(await checkOf(vote(present(voters[0]).id, 2))).toContain(
      'forum_topic_votes_value_valid',
    );
  });

  it('count on an answer', async () => {
    const s = await scene();
    const t = await topic(s);
    const r = await reply(s, t.id);
    const vote = (userId: string, value: number) =>
      s.tenant.forumReplyVote.upsert({
        where: { replyId_userId: { replyId: r.id, userId } },
        create: { replyId: r.id, userId, creatorId: s.creatorId, value },
        update: { value },
      });
    await vote(s.owner.id, -1);
    await vote(s.fan.id, -1);
    await vote(s.fan.id, 1);
    expect(await s.tenant.forumReply.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({
      votesUp: 1,
      votesDown: 1,
      score: 0,
    });
    await s.tenant.forumReply.update({
      where: { id: r.id },
      data: { removedAt: new Date(), body: null },
    });
    const late = await createUser(ctx.client);
    expect(await ruleOf(vote(late.id, 1))).toBe('forumChange');
    // Taking a vote back still counts.
    await s.tenant.forumReplyVote.delete({
      where: { replyId_userId: { replyId: r.id, userId: s.fan.id } },
    });
    expect((await s.tenant.forumReply.findUniqueOrThrow({ where: { id: r.id } })).votesUp).toBe(0);
  });

  it('never count on a deleted topic', async () => {
    const s = await scene();
    const t = await topic(s);
    await s.tenant.forumTopic.update({
      where: { id: t.id },
      data: { removedAt: new Date(), title: null, body: null },
    });
    expect(
      await ruleOf(
        s.tenant.forumTopicVote.create({
          data: { topicId: t.id, userId: s.fan.id, creatorId: s.creatorId, value: 1 },
        }),
      ),
    ).toBe('forumChange');
  });
});

describe('a deleted account (F-15)', () => {
  it('takes the words, votes and pictures the person gave the forum as a fan', async () => {
    const s = await scene();
    const picture = await s.tenant.media.create({
      data: {
        creatorId: s.creatorId,
        uploadedBy: s.fan.id,
        purpose: 'forum_image',
        status: 'ready',
        fileName: 'aufbau.png',
        declaredType: 'image/png',
        contentType: 'image/png',
        byteSize: 4096n,
        variants: [{ name: 'original', contentType: 'image/png', byteSize: 4096 }],
        uploadExpiresAt: new Date(Date.now() + DAY),
        processedAt: new Date(),
      },
    });
    const gallery = await topic(s, { kind: 'image', title: 'Mein Aufbau' });
    await s.tenant.forumTopicMedia.create({
      data: { topicId: gallery.id, mediaId: picture.id, creatorId: s.creatorId, position: 0 },
    });
    const link = await topic(s, { kind: 'link', linkUrl: 'https://example.org/licht' });
    const own = await reply(s, gallery.id);
    const answer = await s.tenant.forumReply.create({
      data: {
        creatorId: s.creatorId,
        topicId: gallery.id,
        parentId: own.id,
        depth: 1,
        authorId: s.owner.id,
        asCreator: true,
        body: 'Schön geworden!',
      },
    });
    const pageTopic = await s.tenant.forumTopic.create({
      data: {
        creatorId: s.creatorId,
        forumId: s.forum.id,
        authorId: s.owner.id,
        asCreator: true,
        kind: 'text',
        title: 'Studio-Tagebuch 12',
        body: 'Erscheint am Freitag.',
      },
    });
    await s.tenant.forumTopicVote.create({
      data: { topicId: pageTopic.id, userId: s.fan.id, creatorId: s.creatorId, value: 1 },
    });
    await s.tenant.forumReplyVote.create({
      data: { replyId: answer.id, userId: s.fan.id, creatorId: s.creatorId, value: -1 },
    });

    const at = new Date();
    expect(await ctx.db.deletion.deleteAccount({ userId: s.fan.id, at })).toEqual({
      status: 'deleted',
      creatorIds: [],
    });
    for (const id of [gallery.id, link.id]) {
      expect(await s.tenant.forumTopic.findUniqueOrThrow({ where: { id } })).toMatchObject({
        removedAt: at,
        title: null,
        body: null,
        linkUrl: null,
      });
    }
    expect(await s.tenant.forumReply.findUniqueOrThrow({ where: { id: own.id } })).toMatchObject({
      removedAt: at,
      body: null,
    });
    // The page's own words stay, and lose the person's votes.
    expect(await s.tenant.forumReply.findUniqueOrThrow({ where: { id: answer.id } })).toMatchObject(
      { body: 'Schön geworden!', votesDown: 0, score: 0 },
    );
    expect(
      await s.tenant.forumTopic.findUniqueOrThrow({ where: { id: pageTopic.id } }),
    ).toMatchObject({ title: 'Studio-Tagebuch 12', votesUp: 0, score: 0 });
    const trashed = await s.tenant.media.findFirst({
      where: { id: picture.id, deletedAt: { not: null } },
    });
    expect(trashed?.deletedAt).toEqual(at);
  });
});

describe('labels, announcements, pins, closing and answers (FO-7, FO-8; F-94, F-95)', () => {
  function label(s: Scene, name: string, position = 0) {
    return s.tenant.forumLabel.create({ data: { creatorId: s.creatorId, name, position } });
  }

  it('keeps a label as typed, once per page whatever the case', async () => {
    const s = await scene();
    const question = await label(s, 'Frage');
    expect(question).toMatchObject({ name: 'Frage', position: 0 });
    for (const name of ['', ' Frage', 'Fra\nge', 'x'.repeat(31)]) {
      expect(await checkOf(label(s, name, 1))).toContain('forum_labels_name_valid');
    }
    expect(await checkOf(label(s, 'Feedback', -1))).toContain('forum_labels_position_valid');
    await expect(label(s, 'frage', 1)).rejects.toThrow();
    // Another page may use the same name.
    const other = await scene();
    await expect(label(other, 'Frage')).resolves.toMatchObject({ name: 'Frage' });
  });

  it('labels a topic with a label of its own page only, and keeps it until taken off', async () => {
    const s = await scene();
    const other = await scene();
    const question = await label(s, 'Frage');
    const foreign = await label(other, 'Frage');
    const t = await topic(s);
    const where = { id: t.id };
    await expect(
      s.tenant.forumTopic.update({ where, data: { labelId: foreign.id } }),
    ).rejects.toThrow();
    await s.tenant.forumTopic.update({ where, data: { labelId: question.id } });
    // A label in use cannot go; the topics lose it first.
    await expect(s.tenant.forumLabel.delete({ where: { id: question.id } })).rejects.toThrow();
    await s.tenant.forumTopic.updateMany({
      where: { labelId: question.id },
      data: { labelId: null },
    });
    await s.tenant.forumLabel.delete({ where: { id: question.id } });
  });

  it('makes only topics of the team announcements', async () => {
    const s = await scene();
    const t = await topic(s);
    expect(
      await ruleOf(
        s.tenant.forumTopic.update({ where: { id: t.id }, data: { announcement: true } }),
      ),
    ).toBe('forumChange');
    const team = await s.tenant.forumTopic.create({
      data: {
        creatorId: s.creatorId,
        forumId: s.forum.id,
        authorId: s.owner.id,
        asCreator: true,
        kind: 'text',
        title: 'Studio-Tagebuch 12 erscheint am Freitag',
        body: 'Ab 18 Uhr.',
        announcement: true,
      },
    });
    expect(team.announcement).toBe(true);
    await expect(
      s.tenant.forumTopic.create({
        data: {
          creatorId: s.creatorId,
          forumId: s.forum.id,
          authorId: s.fan.id,
          asCreator: false,
          kind: 'text',
          title: 'Wichtig',
          body: 'Bitte lesen.',
          announcement: true,
        },
      }),
    ).rejects.toThrow();
  });

  it('starts a topic neither pinned, closed nor answered', async () => {
    const s = await scene();
    for (const mark of [{ pinnedAt: new Date() }, { closedAt: new Date() }]) {
      expect(
        await ruleOf(
          s.tenant.forumTopic.create({
            data: {
              creatorId: s.creatorId,
              forumId: s.forum.id,
              authorId: s.fan.id,
              asCreator: false,
              kind: 'text',
              title: 'Frage',
              body: 'Text',
              ...mark,
            },
          }),
        ),
      ).toBe('forumChange');
    }
  });

  it('pins at most 3 topics of an area that are not deleted', async () => {
    const s = await scene();
    const topics = [];
    for (let i = 0; i < 5; i += 1) topics.push(await topic(s, { title: `Thema ${i}` }));
    const [a, b, c, d, e] = topics.map((row) => row.id);
    const pin = (id: string | undefined) =>
      s.tenant.forumTopic.update({ where: { id: present(id) }, data: { pinnedAt: new Date() } });
    await pin(a);
    await pin(b);
    await pin(c);
    expect(await ruleOf(pin(d))).toBe('forumChange');
    // Unpinning frees a place; a deleted pinned topic does not count.
    await s.tenant.forumTopic.update({ where: { id: present(a) }, data: { pinnedAt: null } });
    await pin(d);
    await s.tenant.forumTopic.update({
      where: { id: present(b) },
      data: { removedAt: new Date(), title: null, body: null },
    });
    await pin(e);
    // A deleted topic takes no new pin, even where there is room.
    await s.tenant.forumTopic.update({ where: { id: present(c) }, data: { pinnedAt: null } });
    const gone = await topic(s, { title: 'Gelöscht' });
    await s.tenant.forumTopic.update({
      where: { id: gone.id },
      data: { removedAt: new Date(), title: null, body: null },
    });
    expect(await ruleOf(pin(gone.id))).toBe('forumChange');
    await pin(c);
  });

  it('takes no answers once closed, and again once opened', async () => {
    const s = await scene();
    const t = await topic(s);
    await s.tenant.forumTopic.update({ where: { id: t.id }, data: { closedAt: new Date() } });
    expect(await ruleOf(reply(s, t.id))).toBe('forumChange');
    await s.tenant.forumTopic.update({ where: { id: t.id }, data: { closedAt: null } });
    await expect(reply(s, t.id)).resolves.toMatchObject({ topicId: t.id });
  });

  it('chooses one of its own answers as its answer, and loses it when the answer is deleted', async () => {
    const s = await scene();
    const t = await topic(s);
    const other = await topic(s, { title: 'Anderes Thema' });
    const own = await reply(s, t.id);
    const foreign = await reply(s, other.id);
    const where = { id: t.id };
    expect(
      await ruleOf(s.tenant.forumTopic.update({ where, data: { answerReplyId: foreign.id } })),
    ).toBe('forumChange');
    await s.tenant.forumTopic.update({ where, data: { answerReplyId: own.id } });
    // One answer answers one topic.
    await expect(
      s.tenant.forumTopic.update({ where: { id: other.id }, data: { answerReplyId: own.id } }),
    ).rejects.toThrow();
    await s.tenant.forumReply.update({
      where: { id: own.id },
      data: { removedAt: new Date(), body: null },
    });
    expect((await s.tenant.forumTopic.findUniqueOrThrow({ where })).answerReplyId).toBeNull();
    expect(
      await ruleOf(s.tenant.forumTopic.update({ where, data: { answerReplyId: own.id } })),
    ).toBe('forumChange');
  });
});

describe('the rules of the forum (F-95)', () => {
  it('keeps up to 10 rules of one line and up to 200 characters', async () => {
    const s = await scene();
    const settings = await s.tenant.forumSettings.create({
      data: { creatorId: s.creatorId, rules: ['Bleib freundlich.', 'Keine Werbung.'] },
    });
    expect(settings.rules).toEqual(['Bleib freundlich.', 'Keine Werbung.']);
    const where = { creatorId: s.creatorId };
    for (const rules of [
      Array.from({ length: 11 }, (_, i) => `Regel ${i}`),
      [''],
      [' Bleib freundlich.'],
      ['Zeile\nzwei'],
      ['x'.repeat(201)],
    ]) {
      expect(await checkOf(s.tenant.forumSettings.update({ where, data: { rules } }))).toContain(
        'forum_settings_rules_valid',
      );
    }
    await expect(
      s.tenant.forumSettings.update({ where, data: { rules: ['x'.repeat(200)] } }),
    ).resolves.toMatchObject({ rules: ['x'.repeat(200)] });
    await expect(
      s.tenant.forumSettings.update({ where, data: { rules: [] } }),
    ).resolves.toMatchObject({ rules: [] });
  });
});

describe('reports to the team (F-95 point 1)', () => {
  async function reportOf(
    s: Scene,
    topicId: string,
    reporterId: string,
    data: Partial<{ replyId: string; description: string; status: 'open' | 'removed' }> = {},
  ) {
    return s.tenant.forumReport.create({
      data: {
        creatorId: s.creatorId,
        topicId,
        reporterId,
        description: data.description ?? 'Werbung für einen Shop.',
        ...(data.replyId === undefined ? {} : { replyId: data.replyId }),
        ...(data.status === undefined ? {} : { status: data.status }),
      },
    });
  }

  it('takes one open report per person on a topic or an answer that is shown', async () => {
    const s = await scene();
    const reporter = await createUser(ctx.client);
    const shown = await topic(s);
    const answer = await reply(s, shown.id);
    const first = await reportOf(s, shown.id, reporter.id);
    expect(first).toMatchObject({ status: 'open', decision: null, closedAt: null, closedBy: null });
    // The same person, the same topic: once while it is open.
    const twice = await reportOf(s, shown.id, reporter.id).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(isUniqueViolation(twice, 'forum_reports_open_topic')).toBe(true);
    // An answer in it is another target.
    await reportOf(s, shown.id, reporter.id, { replyId: answer.id });
    const again = await reportOf(s, shown.id, reporter.id, { replyId: answer.id }).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(isUniqueViolation(again, 'forum_reports_open_reply')).toBe(true);
    // Someone else may report it too.
    await reportOf(s, shown.id, (await createUser(ctx.client)).id);

    // Starts open, with words, and on what is still shown.
    expect(await ruleOf(reportOf(s, shown.id, reporter.id, { status: 'removed' }))).toBe(
      'forumChange',
    );
    expect(
      await checkOf(reportOf(s, (await topic(s)).id, reporter.id, { description: '   ' })),
    ).toContain('forum_reports_description');
    const gone = await topic(s, { title: 'Wird gelöscht' });
    await s.tenant.forumTopic.update({
      where: { creatorId_id: { creatorId: s.creatorId, id: gone.id } },
      data: { removedAt: new Date(), title: null, body: null },
    });
    expect(await ruleOf(reportOf(s, gone.id, reporter.id))).toBe('forumChange');
    const removedAnswer = await reply(s, shown.id, { body: 'Wird gelöscht.' });
    await s.tenant.forumReply.update({
      where: { creatorId_id: { creatorId: s.creatorId, id: removedAnswer.id } },
      data: { removedAt: new Date(), body: null },
    });
    expect(await ruleOf(reportOf(s, shown.id, reporter.id, { replyId: removedAnswer.id }))).toBe(
      'forumChange',
    );
    // An answer of another topic is no answer of this one.
    const elsewhere = await reply(s, (await topic(s, { title: 'Anderes' })).id);
    await expect(reportOf(s, shown.id, reporter.id, { replyId: elsewhere.id })).rejects.toThrow();
  });

  it('closes once, with the decision for a removal, and keeps what it names', async () => {
    const s = await scene();
    const reporter = await createUser(ctx.client);
    const shown = await topic(s);
    const open = await reportOf(s, shown.id, reporter.id);
    const where = { creatorId_id: { creatorId: s.creatorId, id: open.id } };
    // A removal says why; a dismissal does not.
    expect(
      await checkOf(
        s.tenant.forumReport.update({
          where,
          data: { status: 'removed', closedAt: new Date(), closedBy: s.owner.id },
        }),
      ),
    ).toContain('forum_reports_decision');
    expect(
      await checkOf(s.tenant.forumReport.update({ where, data: { status: 'dismissed' } })),
    ).toContain('forum_reports_closed');
    // What it names stays.
    expect(
      await ruleOf(s.tenant.forumReport.update({ where, data: { topicId: (await topic(s)).id } })),
    ).toBe('forumChange');
    expect(
      await ruleOf(s.tenant.forumReport.update({ where, data: { description: 'Anders' } })),
    ).toBe('forumChange');
    const closed = await s.tenant.forumReport.update({
      where,
      data: { status: 'dismissed', closedAt: new Date(), closedBy: s.owner.id },
    });
    expect(closed.status).toBe('dismissed');
    // Closed is for good.
    expect(
      await ruleOf(
        s.tenant.forumReport.update({
          where,
          data: { status: 'open', closedAt: null, closedBy: null },
        }),
      ),
    ).toBe('forumChange');
    // Once closed, the same person may report it again.
    await reportOf(s, shown.id, reporter.id, { description: 'Schon wieder Werbung.' });
  });
});

describe('the moderation of Aera in the forum (F-95 point 1, F-49)', () => {
  async function publish(s: Scene) {
    await s.tenant.page.create({
      data: { creatorId: s.creatorId, name: 'Mira Vale', publishedAt: new Date(Date.now() - DAY) },
    });
  }

  it('reports, locks and unlocks a topic and an answer, and tells their author', async () => {
    const s = await scene();
    await publish(s);
    const moderator = await ctx.client.user.create({
      data: {
        email: `mod-forum-${Date.now().toString(36)}@example.test`,
        platformRole: 'moderator',
      },
    });
    const reporter = await createUser(ctx.client);
    const shown = await topic(s);
    const answer = await reply(s, shown.id);
    await s.tenant.forumTopic.update({
      where: { creatorId_id: { creatorId: s.creatorId, id: shown.id } },
      data: { answerReplyId: answer.id, pinnedAt: new Date() },
    });
    const replyRef = { type: 'forum_reply' as const, creatorId: s.creatorId, id: answer.id };
    const topicRef = { type: 'forum_topic' as const, creatorId: s.creatorId, id: shown.id };
    const report = (target: typeof replyRef | typeof topicRef) =>
      ctx.db.moderation.report({
        target,
        kind: 'report',
        reason: 'illegal',
        reporterUserId: reporter.id,
        description: 'Strafbar.',
        now: new Date(),
        dueAt: new Date(Date.now() + DAY),
      });
    expect(await report(replyRef)).toMatchObject({ status: 'created' });
    expect(await ctx.db.moderation.noticeOf(replyRef)).toMatchObject({
      email: s.fan.email,
      name: 'Eine Softbox reicht.',
    });
    expect(await ctx.db.moderation.noticeOf(topicRef)).toMatchObject({
      email: s.fan.email,
      name: 'Welches Licht für ein kleines Zimmer?',
    });

    // A locked answer no longer answers its topic.
    expect(
      await ctx.db.moderation.lock({
        target: replyRef,
        reason: 'Strafbar.',
        actorUserId: moderator.id,
        now: new Date(),
      }),
    ).toMatchObject({ status: 'done', closedReports: 1 });
    const after = await s.tenant.forumTopic.findUniqueOrThrow({
      where: { creatorId_id: { creatorId: s.creatorId, id: shown.id } },
    });
    expect(after.answerReplyId).toBeNull();
    expect(after.pinnedAt).not.toBeNull();
    expect(await report(replyRef)).toEqual({ status: 'not_found' });

    // A locked topic is pinned no longer; its answers are out of reach too.
    const other = await reply(s, shown.id, { body: 'Noch eine Antwort.' });
    await ctx.db.moderation.lock({
      target: topicRef,
      reason: 'Strafbar.',
      actorUserId: moderator.id,
      now: new Date(),
    });
    const locked = await s.tenant.forumTopic.findUniqueOrThrow({
      where: { creatorId_id: { creatorId: s.creatorId, id: shown.id } },
    });
    expect(locked.lockedAt).not.toBeNull();
    expect(locked.pinnedAt).toBeNull();
    expect(await report({ type: 'forum_reply', creatorId: s.creatorId, id: other.id })).toEqual({
      status: 'not_found',
    });
    expect(await report(topicRef)).toEqual({ status: 'not_found' });

    // The lock stays with the moderation: the page cannot lift it.
    await expect(
      s.tenant.forumTopic.update({
        where: { creatorId_id: { creatorId: s.creatorId, id: shown.id } },
        data: { lockedAt: null },
      }),
    ).rejects.toThrow();
    expect(
      await ctx.db.moderation.unlock({
        target: topicRef,
        reason: 'Doch erlaubt.',
        actorUserId: moderator.id,
        now: new Date(),
      }),
    ).toMatchObject({ status: 'done' });
    expect(await report(topicRef)).toMatchObject({ status: 'created' });
  });
});

describe('what waits for the team (F-95 points 2 and 3)', () => {
  const at = new Date();
  const held = { heldAt: at, heldReason: 'filter' as const };

  async function waiting(s: Scene) {
    return s.tenant.forumTopic.create({
      data: {
        creatorId: s.creatorId,
        forumId: s.forum.id,
        authorId: s.fan.id,
        asCreator: false,
        kind: 'poll',
        title: 'Wartet auf das Team',
        body: '',
        ...held,
      },
    });
  }

  it('keeps up to 100 words of one line and up to 50 characters', async () => {
    const s = await scene();
    const where = { creatorId: s.creatorId };
    const settings = await s.tenant.forumSettings.create({
      data: { creatorId: s.creatorId, filterOn: true, filterWords: ['Werbung', 'gratis Geld'] },
    });
    expect(settings).toMatchObject({ filterOn: true, firstPostReview: false, rules: [] });
    for (const filterWords of [
      Array.from({ length: 101 }, (_, i) => `wort${i}`),
      [''],
      [' Werbung'],
      ['zwei\nZeilen'],
      ['x'.repeat(51)],
    ]) {
      expect(
        await checkOf(s.tenant.forumSettings.update({ where, data: { filterWords } })),
      ).toContain('forum_settings_filter_words_valid');
    }
    await expect(
      s.tenant.forumSettings.update({
        where,
        data: { filterWords: Array.from({ length: 100 }, () => 'x'.repeat(50)) },
      }),
    ).resolves.toMatchObject({ filterOn: true });
  });

  it('holds with a reason, never what the team writes', async () => {
    const s = await scene();
    expect(
      await checkOf(
        s.tenant.forumTopic.create({
          data: {
            creatorId: s.creatorId,
            forumId: s.forum.id,
            authorId: s.fan.id,
            asCreator: false,
            kind: 'text',
            title: 'Ohne Grund',
            body: 'Text',
            heldAt: at,
          },
        }),
      ),
    ).toContain('forum_topics_held_valid');
    expect(
      await checkOf(
        s.tenant.forumTopic.create({
          data: {
            creatorId: s.creatorId,
            forumId: s.forum.id,
            authorId: s.owner.id,
            asCreator: true,
            kind: 'text',
            title: 'Vom Team',
            body: 'Text',
            ...held,
          },
        }),
      ),
    ).toContain('forum_topics_held_valid');
    const shown = await topic(s);
    expect(
      await checkOf(
        s.tenant.forumReply.create({
          data: {
            creatorId: s.creatorId,
            topicId: shown.id,
            depth: 0,
            authorId: s.owner.id,
            asCreator: true,
            body: 'Vom Team',
            ...held,
          },
        }),
      ),
    ).toContain('forum_replies_held_valid');
  });

  it('takes no answers, votes, reports or marks while it waits', async () => {
    const s = await scene();
    const other = await createUser(ctx.client);
    const topicWaits = await waiting(s);
    const option = await s.tenant.forumPollOption.create({
      data: { creatorId: s.creatorId, topicId: topicWaits.id, position: 0, label: 'Ja' },
    });
    expect(await ruleOf(reply(s, topicWaits.id))).toBe('forumChange');
    expect(
      await ruleOf(
        s.tenant.forumTopicVote.create({
          data: { creatorId: s.creatorId, topicId: topicWaits.id, userId: other.id, value: 1 },
        }),
      ),
    ).toBe('forumChange');
    expect(
      await ruleOf(
        s.tenant.forumPollVote.create({
          data: {
            creatorId: s.creatorId,
            topicId: topicWaits.id,
            userId: other.id,
            optionId: option.id,
          },
        }),
      ),
    ).toBe('forumChange');
    expect(
      await ruleOf(
        s.tenant.forumReport.create({
          data: {
            creatorId: s.creatorId,
            topicId: topicWaits.id,
            reporterId: other.id,
            description: 'Werbung',
          },
        }),
      ),
    ).toBe('forumChange');
    const where = { creatorId_id: { creatorId: s.creatorId, id: topicWaits.id } };
    for (const data of [{ pinnedAt: at }, { closedAt: at }]) {
      expect(await ruleOf(s.tenant.forumTopic.update({ where, data }))).toBe('forumChange');
    }

    // An answer that waits: nobody answers it, votes on it, reports it or
    // takes it as the answer.
    const shown = await topic(s);
    const answerWaits = await s.tenant.forumReply.create({
      data: {
        creatorId: s.creatorId,
        topicId: shown.id,
        depth: 0,
        authorId: s.fan.id,
        asCreator: false,
        body: 'Wartet.',
        heldAt: at,
        heldReason: 'first_post',
      },
    });
    expect(await ruleOf(reply(s, shown.id, { parentId: answerWaits.id, depth: 1 }))).toBe(
      'forumChange',
    );
    expect(
      await ruleOf(
        s.tenant.forumReplyVote.create({
          data: { creatorId: s.creatorId, replyId: answerWaits.id, userId: other.id, value: 1 },
        }),
      ),
    ).toBe('forumChange');
    expect(
      await ruleOf(
        s.tenant.forumReport.create({
          data: {
            creatorId: s.creatorId,
            topicId: shown.id,
            replyId: answerWaits.id,
            reporterId: other.id,
            description: 'Werbung',
          },
        }),
      ),
    ).toBe('forumChange');
    expect(
      await ruleOf(
        s.tenant.forumTopic.update({
          where: { creatorId_id: { creatorId: s.creatorId, id: shown.id } },
          data: { answerReplyId: answerWaits.id },
        }),
      ),
    ).toBe('forumChange');
  });

  it('counts an answer once released, and releases once, while shown to its author', async () => {
    const s = await scene();
    const shown = await topic(s);
    const parent = await reply(s, shown.id);
    const answerWaits = await s.tenant.forumReply.create({
      data: {
        creatorId: s.creatorId,
        topicId: shown.id,
        parentId: parent.id,
        depth: 1,
        authorId: s.fan.id,
        asCreator: false,
        body: 'Wartet.',
        ...held,
      },
    });
    const counts = async () => ({
      topic: (
        await s.tenant.forumTopic.findUniqueOrThrow({
          where: { creatorId_id: { creatorId: s.creatorId, id: shown.id } },
        })
      ).replyCount,
      parent: (
        await s.tenant.forumReply.findUniqueOrThrow({
          where: { creatorId_id: { creatorId: s.creatorId, id: parent.id } },
        })
      ).replyCount,
    });
    expect(await counts()).toEqual({ topic: 1, parent: 0 });
    const where = { creatorId_id: { creatorId: s.creatorId, id: answerWaits.id } };

    // Released, it counts; it never waits again.
    await s.tenant.forumReply.update({ where, data: { heldAt: null, heldReason: null } });
    expect(await counts()).toEqual({ topic: 2, parent: 1 });
    expect(await ruleOf(s.tenant.forumReply.update({ where, data: held }))).toBe('forumChange');

    // Declined while it waited: deleted, still held, never counted.
    const declined = await s.tenant.forumReply.create({
      data: {
        creatorId: s.creatorId,
        topicId: shown.id,
        depth: 0,
        authorId: s.fan.id,
        asCreator: false,
        body: 'Wartet auch.',
        ...held,
      },
    });
    const whereDeclined = { creatorId_id: { creatorId: s.creatorId, id: declined.id } };
    await s.tenant.forumReply.update({
      where: whereDeclined,
      data: { removedAt: new Date(), body: null },
    });
    expect(await counts()).toEqual({ topic: 2, parent: 1 });
    expect(
      await ruleOf(
        s.tenant.forumReply.update({
          where: whereDeclined,
          data: { heldAt: null, heldReason: null },
        }),
      ),
    ).toBe('forumChange');

    // A topic changes its reason only by its release.
    const topicWaits = await waiting(s);
    const whereTopic = { creatorId_id: { creatorId: s.creatorId, id: topicWaits.id } };
    expect(
      await ruleOf(
        s.tenant.forumTopic.update({ where: whereTopic, data: { heldReason: 'first_post' } }),
      ),
    ).toBe('forumChange');
    await expect(
      s.tenant.forumTopic.update({ where: whereTopic, data: { heldAt: null, heldReason: null } }),
    ).resolves.toMatchObject({ heldAt: null });
  });
});

describe('muting in the forum (F-95 point 4)', () => {
  it('mutes a fan for a while, again with a new end, and lifts it', async () => {
    const s = await scene();
    const at = new Date();
    await muteInForum(s.tenant, {
      userId: s.fan.id,
      mutedBy: s.owner.id,
      until: new Date(at.getTime() + DAY),
      at,
    });
    await muteInForum(s.tenant, {
      userId: s.fan.id,
      mutedBy: s.owner.id,
      until: new Date(at.getTime() + 7 * DAY),
      at,
    });
    const rows = await s.tenant.forumMute.findMany({ where: { userId: s.fan.id } });
    expect(rows.map((row) => row.mutedUntil.getTime())).toEqual([at.getTime() + 7 * DAY]);
    // Another page's forum is not muted.
    const other = await scene();
    expect(await other.tenant.forumMute.count({ where: { userId: s.fan.id } })).toBe(0);
    expect(await liftForumMute(other.tenant, s.fan.id)).toBe(false);
    expect(await liftForumMute(s.tenant, 'keine-person')).toBe(false);
    expect(await liftForumMute(s.tenant, s.fan.id)).toBe(true);
    expect(await liftForumMute(s.tenant, s.fan.id)).toBe(false);
  });

  it('refuses a mute of the team, by someone outside it, or of more than 30 days', async () => {
    const s = await scene();
    const at = new Date();
    const until = new Date(at.getTime() + DAY);
    expect(
      await ruleOf(muteInForum(s.tenant, { userId: s.owner.id, mutedBy: s.owner.id, until, at })),
    ).toBe('forumChange');
    const stranger = await createUser(ctx.client);
    expect(
      await ruleOf(muteInForum(s.tenant, { userId: s.fan.id, mutedBy: stranger.id, until, at })),
    ).toBe('forumChange');
    const row = (data: { mutedUntil: Date; createdAt: Date }) =>
      s.tenant.forumMute.create({
        data: { creatorId: s.creatorId, userId: s.fan.id, mutedBy: s.owner.id, ...data },
      });
    expect(await checkOf(row({ createdAt: at, mutedUntil: at }))).toMatch(
      /forum_mutes_until_valid/,
    );
    expect(
      await checkOf(row({ createdAt: at, mutedUntil: new Date(at.getTime() + 31 * DAY) })),
    ).toMatch(/forum_mutes_until_valid/);
    await row({ createdAt: at, mutedUntil: new Date(at.getTime() + 30 * DAY) });
    // A mute stays with its page and person.
    expect(
      await ruleOf(
        s.tenant.forumMute.update({
          where: { creatorId_userId: { creatorId: s.creatorId, userId: s.fan.id } },
          data: { userId: stranger.id },
        }),
      ),
    ).toBe('forumChange');
  });
});

describe('following and saving topics (FO-12, F-96 point 1)', () => {
  it('follows by writing, keeps «Nicht mehr folgen», and never sees back', async () => {
    const s = await scene();
    const t = await topic(s);
    const at = new Date('2026-12-19T10:00:00Z');
    const mark = { creatorId: s.creatorId, topicId: t.id, userId: s.fan.id };
    await followWhenWriting(s.tenant, { ...mark, at });
    const row = () =>
      s.tenant.forumTopicFollow.findUniqueOrThrow({
        where: { topicId_userId: { topicId: t.id, userId: s.fan.id } },
      });
    expect(await row()).toMatchObject({ following: true, seenAt: at, createdAt: at });

    // Opening it later counts; an older open does not go back.
    const later = new Date(at.getTime() + DAY);
    await markTopicSeen(s.tenant, { topicId: t.id, userId: s.fan.id, at: later });
    await markTopicSeen(s.tenant, { topicId: t.id, userId: s.fan.id, at });
    expect((await row()).seenAt).toEqual(later);

    // «Nicht mehr folgen» holds through a later answer of theirs.
    await setFollowing(s.tenant, { ...mark, at: later, following: false });
    const after = new Date(later.getTime() + DAY);
    await followWhenWriting(s.tenant, { ...mark, at: after });
    expect(await row()).toMatchObject({ following: false, seenAt: after });
    await setFollowing(s.tenant, { ...mark, at: after, following: true });
    expect(await row()).toMatchObject({ following: true, seenAt: after });

    // Seeing a topic one does not follow writes nothing.
    const other = await createUser(ctx.client);
    await markTopicSeen(s.tenant, { topicId: t.id, userId: other.id, at: after });
    expect(await s.tenant.forumTopicFollow.count({ where: { userId: other.id } })).toBe(0);

    // A follow stays with its topic and person, and on its page.
    expect(
      await ruleOf(
        s.tenant.forumTopicFollow.update({
          where: { topicId_userId: { topicId: t.id, userId: s.fan.id } },
          data: { userId: other.id },
        }),
      ),
    ).toBe('forumChange');
    expect(
      await checkOf(
        s.tenant.forumTopicFollow.update({
          where: { topicId_userId: { topicId: t.id, userId: s.fan.id } },
          data: { seenAt: new Date(after.getTime() - 3 * DAY) },
        }),
      ),
    ).toContain('forum_topic_follows_seen_valid');
    const elsewhere = await scene();
    expect(await elsewhere.tenant.forumTopicFollow.count()).toBe(0);
  });

  it('saves a topic once, in its first place, and takes it off', async () => {
    const s = await scene();
    const t = await topic(s);
    const at = new Date('2026-12-19T10:00:00Z');
    const mark = { creatorId: s.creatorId, topicId: t.id, userId: s.fan.id };
    await setSaved(s.tenant, { ...mark, at, saved: true });
    await setSaved(s.tenant, { ...mark, at: new Date(at.getTime() + DAY), saved: true });
    const rows = await s.tenant.forumTopicSave.findMany({ where: { userId: s.fan.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.savedAt).toEqual(at);
    expect(
      await ruleOf(
        s.tenant.forumTopicSave.update({
          where: { topicId_userId: { topicId: t.id, userId: s.fan.id } },
          data: { userId: s.owner.id },
        }),
      ),
    ).toBe('forumChange');
    await setSaved(s.tenant, { ...mark, at, saved: false });
    await setSaved(s.tenant, { ...mark, at, saved: false });
    expect(await s.tenant.forumTopicSave.count()).toBe(0);
    // A topic of another page is not this page's to save (the topic's key holds its page).
    const elsewhere = await scene();
    await expect(
      setSaved(elsewhere.tenant, { ...mark, creatorId: elsewhere.creatorId, at, saved: true }),
    ).rejects.toThrow();
  });

  it('goes with a deleted account', async () => {
    const s = await scene();
    const t = await topic(s);
    const at = new Date();
    const mark = { creatorId: s.creatorId, topicId: t.id, userId: s.fan.id, at };
    await followWhenWriting(s.tenant, mark);
    await setSaved(s.tenant, { ...mark, saved: true });
    const result = await ctx.db.deletion.deleteAccount({
      userId: s.fan.id,
      at: new Date(at.getTime() + 1000),
    });
    expect(result.status).toBe('deleted');
    const audit = await ctx.client.auditLog.findFirstOrThrow({
      where: { action: 'account.deleted', targetId: s.fan.id },
      select: { metadata: true },
    });
    expect(audit.metadata).toMatchObject({ forumTopicFollows: 1, forumTopicSaves: 1 });
    expect(await s.tenant.forumTopicFollow.count()).toBe(0);
    expect(await s.tenant.forumTopicSave.count()).toBe(0);
  });
});

describe('the search over the forum (F-96 point 3)', () => {
  const search = (s: Scene, terms: string[], extra: Partial<{ forumIds: string[] }> = {}) =>
    ctx.db.forumSearch.topics({
      creatorId: s.creatorId,
      forumIds: extra.forumIds ?? [s.forum.id],
      terms,
      readerId: s.fan.id,
      limit: 50,
    });

  it('finds every word in the title, the text or an answer, from the start of words', async () => {
    const s = await scene();
    const light = await topic(s, { title: 'Welches Licht?', body: 'Ich habe nur ein Fenster.' });
    const camera = await topic(s, {
      title: 'Kamera fürs Streamen',
      body: 'Spiegellos oder nicht?',
    });
    await reply(s, camera.id, { body: 'Ein Ringlicht hilft am Abend.' });
    expect(await search(s, ['licht'])).toEqual([light.id]);
    expect((await search(s, ['fenst'])).sort()).toEqual([light.id]);
    // «ringlicht» begins with «ring», not with «licht»; the words of a topic
    // and its answers count together.
    expect(await search(s, ['ring'])).toEqual([camera.id]);
    expect(await search(s, ['kamera', 'abend'])).toEqual([camera.id]);
    expect(await search(s, ['kamera', 'fenster'])).toEqual([]);
    expect(await search(s, ['zürich'])).toEqual([]);
    expect((await search(s, ['ich', 'nur'])).sort()).toEqual([light.id]);
  });

  it('leaves out what is deleted or waits, and other areas and pages', async () => {
    const s = await scene();
    const kept = await topic(s, { title: 'Presets teilen' });
    const gone = await topic(s, { title: 'Presets verkaufen' });
    await s.tenant.forumTopic.update({
      where: { id: gone.id },
      data: { removedAt: new Date(), title: null, body: null },
    });
    const other = await createUser(ctx.client);
    const waiting = await s.tenant.forumTopic.create({
      data: {
        creatorId: s.creatorId,
        forumId: s.forum.id,
        authorId: other.id,
        asCreator: false,
        kind: 'text',
        title: 'Presets gratis',
        body: 'Im Shop.',
        heldAt: new Date(),
        heldReason: 'filter',
      },
    });
    expect(await search(s, ['presets'])).toEqual([kept.id]);
    // What waits is found by its author alone.
    expect(
      await ctx.db.forumSearch.topics({
        creatorId: s.creatorId,
        forumIds: [s.forum.id],
        terms: ['gratis'],
        readerId: other.id,
        limit: 50,
      }),
    ).toEqual([waiting.id]);
    expect(
      await ctx.db.forumSearch.topics({
        creatorId: s.creatorId,
        forumIds: [s.forum.id],
        terms: ['gratis'],
        readerId: null,
        limit: 50,
      }),
    ).toEqual([]);

    // Answers deleted or waiting do not count either.
    const deleted = await reply(s, kept.id, { body: 'Lightroom mobil geht auch.' });
    await s.tenant.forumReply.update({
      where: { id: deleted.id },
      data: { removedAt: new Date(), body: null },
    });
    await s.tenant.forumReply.create({
      data: {
        creatorId: s.creatorId,
        topicId: kept.id,
        depth: 0,
        authorId: other.id,
        asCreator: false,
        body: 'Lightroom im Shop.',
        heldAt: new Date(),
        heldReason: 'filter',
      },
    });
    expect(await search(s, ['lightroom'])).toEqual([]);

    // Only the areas named, only the page's own.
    const closed = await s.tenant.forum.create({
      data: {
        creatorId: s.creatorId,
        name: 'Atelier',
        position: 1,
        readAudience: 'members',
        startAudience: 'members',
        replyAudience: 'members',
      },
    });
    await s.tenant.forumTopic.create({
      data: {
        creatorId: s.creatorId,
        forumId: closed.id,
        authorId: s.fan.id,
        asCreator: false,
        kind: 'text',
        title: 'Presets im Atelier',
        body: 'Nur für Mitglieder.',
      },
    });
    expect(await search(s, ['presets'])).toEqual([kept.id]);
    expect(await search(s, ['presets'], { forumIds: [] })).toEqual([]);
    expect((await search(s, ['presets'], { forumIds: [s.forum.id, closed.id] })).length).toBe(2);
    const elsewhere = await scene();
    expect(await search(elsewhere, ['presets'], { forumIds: [s.forum.id] })).toEqual([]);
  });

  it('takes only words and ids, and keeps to its limit', async () => {
    const s = await scene();
    for (const n of [1, 2, 3]) await topic(s, { title: `Frage ${n}` });
    expect(
      await ctx.db.forumSearch.topics({
        creatorId: s.creatorId,
        forumIds: [s.forum.id, 'kein-bereich'],
        terms: ['frage'],
        readerId: null,
        limit: 2,
      }),
    ).toHaveLength(2);
    const bad = { creatorId: s.creatorId, forumIds: [s.forum.id], readerId: null, limit: 5 };
    await expect(ctx.db.forumSearch.topics({ ...bad, terms: [] })).rejects.toThrow(RangeError);
    await expect(ctx.db.forumSearch.topics({ ...bad, terms: ['a:*'] })).rejects.toThrow(RangeError);
    await expect(ctx.db.forumSearch.topics({ ...bad, terms: ['frage'], limit: 0 })).rejects.toThrow(
      RangeError,
    );
    await expect(
      ctx.db.forumSearch.topics({ ...bad, terms: ['frage'], creatorId: 'x' }),
    ).rejects.toThrow(RangeError);
    await expect(
      ctx.db.forumSearch.topics({ ...bad, terms: ['frage'], readerId: 'x' }),
    ).rejects.toThrow(RangeError);
  });
});

describe('mentions with «@» (FO-11, F-96 point 4)', () => {
  /**
   * A page with members, a follower, a fan who only wrote, and people who
   * are not to be found: a former member, someone blocked, a locked
   * account, one without a name (as every deleted account is), and the team.
   */
  async function people() {
    const s = await scene();
    const tier = (name: string, kind: 'paid' | 'free') =>
      s.tenant.tier.create({ data: { creatorId: s.creatorId, name, position: 0, kind } });
    const paid = await tier('Atelier', 'paid');
    const free = await tier('Follower', 'free');
    const person = async (displayName: string | null, more: Record<string, unknown> = {}) => {
      const user = await createUser(ctx.client);
      return ctx.client.user.update({ where: { id: user.id }, data: { displayName, ...more } });
    };
    const holds = (userId: string, tierId: string, more: Record<string, unknown> = {}) =>
      ctx.client.entitlement.create({
        data: {
          userId,
          creatorId: s.creatorId,
          resourceType: 'tier',
          resourceId: tierId,
          sourceType: 'manual',
          startsAt: new Date(Date.now() - 10 * DAY),
          ...more,
        },
      });
    const anna = await person('Anna Muster');
    await holds(anna.id, paid.id);
    const annalena = await person('annalena');
    await holds(annalena.id, free.id);
    const ben = await person('Ben 100%_Fan');
    await topic(s, { authorId: ben.id });
    const former = await person('Anna Früher');
    await holds(former.id, paid.id, { endsAt: new Date(Date.now() - DAY) });
    const blocked = await person('Anna Blockiert');
    await holds(blocked.id, paid.id);
    await s.tenant.inboxBlock.create({
      data: { creatorId: s.creatorId, userId: blocked.id, blockedBy: s.owner.id },
    });
    const locked = await person('Anna Gesperrt');
    await holds(locked.id, paid.id);
    const moderator = await ctx.client.user.create({
      data: { email: `mod-${locked.id}@example.test`, platformRole: 'moderator' },
    });
    const lock = await ctx.db.moderation.lock({
      target: { type: 'user', id: locked.id },
      reason: 'Betrug mit fremden Zahlungsmitteln',
      actorUserId: moderator.id,
      now: new Date(),
    });
    expect(lock.status).toBe('done');
    const nameless = await person(null);
    await holds(nameless.id, paid.id);
    const team = await person('Anna Team');
    await holds(team.id, paid.id);
    // A member of another page only.
    const elsewhere = await scene();
    const outsider = await person('Anna Aussen');
    await ctx.client.entitlement.create({
      data: {
        userId: outsider.id,
        creatorId: elsewhere.creatorId,
        resourceType: 'tier',
        resourceId: (
          await elsewhere.tenant.tier.create({
            data: { creatorId: elsewhere.creatorId, name: 'X', position: 0, kind: 'paid' },
          })
        ).id,
        sourceType: 'manual',
        startsAt: new Date(Date.now() - DAY),
      },
    });
    return { s, anna, annalena, ben, team, former, blocked };
  }

  it('finds members, followers and those who wrote, by the start of a word of their name', async () => {
    const { s, anna, annalena, ben, team, former } = await people();
    const find = (match: { prefix: string } | { ids: string[] }, limit = 8) =>
      ctx.db.mentionables.find({
        creatorId: s.creatorId,
        place: 'forum',
        now: new Date(),
        without: [s.owner.id, team.id],
        match,
        limit,
      });
    expect(await find({ prefix: 'anna' })).toEqual([
      { id: anna.id, name: 'Anna Muster' },
      { id: annalena.id, name: 'annalena' },
    ]);
    expect(await find({ prefix: ' MUS ' })).toEqual([{ id: anna.id, name: 'Anna Muster' }]);
    expect(await find({ prefix: 'ben' })).toEqual([{ id: ben.id, name: 'Ben 100%_Fan' }]);
    // Wildcards stand for themselves.
    expect(await find({ prefix: '100%_' })).toEqual([{ id: ben.id, name: 'Ben 100%_Fan' }]);
    expect(await find({ prefix: '%' })).toEqual([]);
    expect(await find({ prefix: '_' })).toEqual([]);
    expect(await find({ prefix: '   ' })).toEqual([]);
    expect(await find({ prefix: 'anna' }, 1)).toEqual([{ id: anna.id, name: 'Anna Muster' }]);
    // By id: only those who may be mentioned.
    expect(await find({ ids: [anna.id, former.id, team.id, 'x', anna.id] })).toEqual([
      { id: anna.id, name: 'Anna Muster' },
    ]);
    expect(await find({ ids: ['x'] })).toEqual([]);
  });

  it('takes only ids and a positive limit', async () => {
    const { s } = await people();
    const query = {
      creatorId: s.creatorId,
      place: 'forum' as const,
      now: new Date(),
      without: [],
      match: { prefix: 'a' },
    };
    await expect(ctx.db.mentionables.find({ ...query, limit: 0 })).rejects.toThrow(RangeError);
    await expect(ctx.db.mentionables.find({ ...query, creatorId: 'x', limit: 1 })).rejects.toThrow(
      RangeError,
    );
  });

  it('keeps a mention as written, never of oneself, and lets it go with a deleted account', async () => {
    const { s, anna, ben } = await people();
    const t = await topic(s, { authorId: ben.id, body: 'Hallo @Anna Muster' });
    const r = await reply(s, t.id, { authorId: anna.id, body: '@Ben 100%_Fan danke' });
    const at = new Date();
    const mention = (data: Record<string, unknown>) =>
      s.tenant.forumMention.create({
        data: {
          creatorId: s.creatorId,
          topicId: t.id,
          createdAt: at,
          ...data,
        } as Parameters<typeof s.tenant.forumMention.create>[0]['data'],
      });
    const ofAnna = await mention({ userId: anna.id, authorId: ben.id, label: 'Anna Muster' });
    await mention({ replyId: r.id, userId: ben.id, authorId: anna.id, label: 'Ben 100%_Fan' });
    // The team, by the page's name, in an answer of the team.
    const teamReply = await s.tenant.forumReply.create({
      data: {
        creatorId: s.creatorId,
        topicId: t.id,
        depth: 0,
        authorId: anna.id,
        asCreator: true,
        body: '@Anna Muster schau mal',
      },
    });
    await mention({ replyId: teamReply.id, userId: anna.id, authorId: anna.id, label: 'x' }).then(
      () => {
        throw new Error('Expected a refusal');
      },
      async (error: unknown) => {
        expect(String(error)).toContain('forum_mentions_not_self');
      },
    );
    await mention({ userId: null, authorId: anna.id, replyId: r.id, label: 'Seite' });
    expect(await checkOf(mention({ userId: anna.id, authorId: ben.id, label: ' x' }))).toContain(
      'forum_mentions_label_valid',
    );
    expect(await checkOf(mention({ userId: anna.id, authorId: ben.id, label: '' }))).toContain(
      'forum_mentions_label_valid',
    );
    expect(
      await ruleOf(
        s.tenant.forumMention.update({ where: { id: ofAnna.id }, data: { label: 'Anna' } }),
      ),
    ).toBe('forumChange');
    // An answer of another topic is not this topic's.
    const other = await topic(s, { authorId: ben.id });
    await expect(
      mention({ topicId: other.id, replyId: r.id, userId: ben.id, authorId: anna.id, label: 'B' }),
    ).rejects.toThrow();

    // Anna goes: mentions of her, and in what she wrote as a fan.
    const result = await ctx.db.deletion.deleteAccount({ userId: anna.id, at: new Date() });
    expect(result.status).toBe('deleted');
    const audit = await ctx.client.auditLog.findFirstOrThrow({
      where: { action: 'account.deleted', targetId: anna.id },
      select: { metadata: true },
    });
    expect(audit.metadata).toMatchObject({ forumMentions: 3 });
    expect(await s.tenant.forumMention.count()).toBe(0);
  });
});
