import { describe, expect, it } from 'vitest';
import { DbRuleViolation, isUniqueViolation, translateDbError } from '../src/errors.js';
import { markChannelBellRead, ringForChannelMentions, ringForThreadAnswer } from '../src/bell.js';
import { createCreator, createUser, useDatabase } from './helpers.js';

/**
 * The chat channels (BAUPLAN §31 part 7a, F-98): what the tables hold, what
 * the database refuses, and what it counts itself.
 */

const ctx = useDatabase();

async function scene() {
  const { creator, owner } = await createCreator(ctx.client);
  const tenant = ctx.db.forCreator(creator.id);
  const channel = await tenant.chatChannel.create({
    data: {
      creatorId: creator.id,
      name: 'Hinter den Kulissen',
      position: 0,
      readAudience: 'public',
      writeAudience: 'followers',
    },
  });
  const fan = await createUser(ctx.client);
  return { creatorId: creator.id, owner, tenant, channel, fan };
}

type Scene = Awaited<ReturnType<typeof scene>>;

function message(
  s: Scene,
  data: Partial<{ parentId: string; body: string; authorId: string; createdAt: Date }> = {},
) {
  return s.tenant.chatMessage.create({
    data: {
      creatorId: s.creatorId,
      channelId: s.channel.id,
      authorId: data.authorId ?? s.fan.id,
      asCreator: false,
      body: data.body ?? 'Hallo zusammen!',
      ...(data.parentId === undefined ? {} : { parentId: data.parentId }),
      ...(data.createdAt === undefined ? {} : { createdAt: data.createdAt }),
    },
  });
}

const DAY = 24 * 60 * 60 * 1000;

/** A channel picture sent to the page; ready unless said otherwise. */
function upload(
  s: Scene,
  uploadedBy: string,
  data: Partial<{ status: 'ready' | 'processing'; purpose: 'channel_image' | 'forum_image' }> = {},
) {
  const status = data.status ?? 'ready';
  return s.tenant.media.create({
    data: {
      creatorId: s.creatorId,
      uploadedBy,
      purpose: data.purpose ?? 'channel_image',
      status,
      fileName: 'aufbau.png',
      declaredType: 'image/png',
      contentType: 'image/png',
      byteSize: 4096n,
      variants:
        status === 'ready' ? [{ name: 'original', contentType: 'image/png', byteSize: 4096 }] : [],
      uploadExpiresAt: new Date(Date.now() + DAY),
      processedAt: status === 'ready' ? new Date() : null,
    },
  });
}

function picture(s: Scene, messageId: string, mediaId: string, position = 0) {
  return s.tenant.chatMessageMedia.create({
    data: { messageId, mediaId, channelId: s.channel.id, creatorId: s.creatorId, position },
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

describe('channels (C-1, F-98 point 1)', () => {
  it('keeps the name and description as typed', async () => {
    const s = await scene();
    expect(s.channel).toMatchObject({ description: '', readTierIds: [], lastMessageAt: null });
    for (const name of ['', ' Kulissen', 'Zwei\nZeilen', 'x'.repeat(61)]) {
      expect(
        await checkOf(s.tenant.chatChannel.update({ where: { id: s.channel.id }, data: { name } })),
      ).toContain('channels_name_valid');
    }
    expect(
      await checkOf(
        s.tenant.chatChannel.update({
          where: { id: s.channel.id },
          data: { description: 'Zwei\nZeilen' },
        }),
      ),
    ).toContain('channels_description_valid');
    expect(
      await checkOf(
        s.tenant.chatChannel.update({ where: { id: s.channel.id }, data: { position: -1 } }),
      ),
    ).toContain('channels_position_valid');
  });

  it('names tiers exactly for «Einzelne Stufen»', async () => {
    const s = await scene();
    const tierId = crypto.randomUUID();
    expect(
      await checkOf(
        s.tenant.chatChannel.update({
          where: { id: s.channel.id },
          data: { readAudience: 'tiers' },
        }),
      ),
    ).toContain('channels_tiers_valid');
    expect(
      await checkOf(
        s.tenant.chatChannel.update({
          where: { id: s.channel.id },
          data: { writeTierIds: [tierId] },
        }),
      ),
    ).toContain('channels_tiers_valid');
    const narrowed = await s.tenant.chatChannel.update({
      where: { id: s.channel.id },
      data: {
        readAudience: 'tiers',
        readTierIds: [tierId],
        writeAudience: 'tiers',
        writeTierIds: [tierId],
      },
    });
    expect(narrowed.writeTierIds).toEqual([tierId]);
  });

  it('cannot be removed while it holds messages', async () => {
    const s = await scene();
    await message(s);
    await expect(s.tenant.chatChannel.delete({ where: { id: s.channel.id } })).rejects.toThrow();
    const empty = await s.tenant.chatChannel.create({
      data: {
        creatorId: s.creatorId,
        name: 'Leer',
        position: 1,
        readAudience: 'public',
        writeAudience: 'followers',
      },
    });
    await s.tenant.chatChannel.delete({ where: { id: empty.id } });
    expect(await s.tenant.chatChannel.count()).toBe(1);
  });
});

describe('messages (C-2)', () => {
  it('keeps its text as typed and makes its channel the newest', async () => {
    const s = await scene();
    expect(await ruleOf(message(s, { body: '' }))).toBe('chatChange');
    expect(await checkOf(message(s, { body: ' Hallo' }))).toContain('channel_messages_body_valid');
    expect(await checkOf(message(s, { body: 'x'.repeat(2001) }))).toContain(
      'channel_messages_body_valid',
    );
    const at = new Date('2026-12-19T10:00:00Z');
    const m = await message(s, { body: 'Zwei\nZeilen', createdAt: at });
    expect(m).toMatchObject({ replyCount: 0, editedAt: null, removedAt: null });
    const channel = await s.tenant.chatChannel.findUniqueOrThrow({ where: { id: s.channel.id } });
    expect(channel.lastMessageAt).toEqual(at);
    // An older one that arrives late does not move it back.
    await message(s, { createdAt: new Date('2026-12-19T09:00:00Z') });
    const again = await s.tenant.chatChannel.findUniqueOrThrow({ where: { id: s.channel.id } });
    expect(again.lastMessageAt).toEqual(at);
  });

  it('starts neither edited, deleted nor answered', async () => {
    const s = await scene();
    const base = {
      creatorId: s.creatorId,
      channelId: s.channel.id,
      authorId: s.fan.id,
      asCreator: false,
      body: 'Hallo',
    };
    for (const data of [
      { editedAt: new Date() },
      { removedAt: new Date(), body: null },
      { replyCount: 1, lastReplyAt: new Date() },
    ]) {
      expect(await ruleOf(s.tenant.chatMessage.create({ data: { ...base, ...data } }))).toBe(
        'chatChange',
      );
    }
  });

  it('changes its text only when edited, later each time', async () => {
    const s = await scene();
    const m = await message(s, { createdAt: new Date('2026-12-19T10:00:00Z') });
    const where = { id: m.id };
    expect(await ruleOf(s.tenant.chatMessage.update({ where, data: { body: 'Neu' } }))).toBe(
      'chatChange',
    );
    expect(
      await ruleOf(
        s.tenant.chatMessage.update({
          where,
          data: { body: 'Neu', editedAt: new Date('2026-12-19T09:00:00Z') },
        }),
      ),
    ).toBe('chatChange');
    const edited = await s.tenant.chatMessage.update({
      where,
      data: { body: 'Neu', editedAt: new Date('2026-12-19T10:05:00Z') },
    });
    expect(edited.body).toBe('Neu');
    expect(
      await ruleOf(
        s.tenant.chatMessage.update({
          where,
          data: { body: 'Älter', editedAt: new Date('2026-12-19T10:04:00Z') },
        }),
      ),
    ).toBe('chatChange');
    expect(await ruleOf(s.tenant.chatMessage.update({ where, data: { editedAt: null } }))).toBe(
      'chatChange',
    );
  });

  it('keeps its place and author, stays deleted and is never removed', async () => {
    const s = await scene();
    const m = await message(s);
    const where = { id: m.id };
    expect(
      await ruleOf(s.tenant.chatMessage.update({ where, data: { authorId: s.owner.id } })),
    ).toBe('chatChange');
    expect(await ruleOf(s.tenant.chatMessage.update({ where, data: { asCreator: true } }))).toBe(
      'chatChange',
    );
    expect(
      await checkOf(s.tenant.chatMessage.update({ where, data: { removedAt: new Date() } })),
    ).toContain('channel_messages_body_valid');
    const at = new Date();
    await s.tenant.chatMessage.update({ where, data: { removedAt: at, body: null } });
    expect(
      await ruleOf(
        s.tenant.chatMessage.update({ where, data: { removedAt: null, body: 'Zurück' } }),
      ),
    ).toBe('chatChange');
    expect(
      await ruleOf(s.tenant.chatMessage.update({ where, data: { editedAt: new Date() } })),
    ).toBe('chatChange');
    expect(await ruleOf(s.tenant.chatMessage.delete({ where }))).toBe('chatChange');
  });

  it('counts its own answers only through them', async () => {
    const s = await scene();
    const m = await message(s);
    expect(
      await ruleOf(
        s.tenant.chatMessage.update({
          where: { id: m.id },
          data: { replyCount: 3, lastReplyAt: new Date() },
        }),
      ),
    ).toBe('chatChange');
  });
});

describe('pictures (C-2, F-98: up to 4 per message)', () => {
  it('lets a message be pictures alone, never nothing', async () => {
    const s = await scene();
    const media = await upload(s, s.fan.id);
    const m = await s.tenant.transaction(async (tx) => {
      const created = await tx.chatMessage.create({
        data: {
          creatorId: s.creatorId,
          channelId: s.channel.id,
          authorId: s.fan.id,
          asCreator: false,
          body: '',
        },
      });
      await tx.chatMessageMedia.create({
        data: {
          messageId: created.id,
          mediaId: media.id,
          channelId: s.channel.id,
          creatorId: s.creatorId,
          position: 0,
        },
      });
      return created;
    });
    expect(m.body).toBe('');
    // A text emptied by editing is fine while pictures stand beside it.
    const texted = await message(s, { body: 'Schau mal' });
    await picture(s, texted.id, (await upload(s, s.fan.id)).id);
    await s.tenant.chatMessage.update({
      where: { id: texted.id },
      data: { body: '', editedAt: new Date(Date.now() + 1000) },
    });
    // Without pictures it is not.
    const bare = await message(s, { body: 'Nur Text' });
    expect(
      await ruleOf(
        s.tenant.chatMessage.update({
          where: { id: bare.id },
          data: { body: '', editedAt: new Date(Date.now() + 1000) },
        }),
      ),
    ).toBe('chatChange');
    // Deleting takes the text, empty or not.
    await s.tenant.chatMessage.update({
      where: { id: m.id },
      data: { body: null, removedAt: new Date(Date.now() + 2000) },
    });
  });

  it('takes ready channel pictures its author sent, four places at most', async () => {
    const s = await scene();
    const m = await message(s);
    // Another person's, one still checked, one for the forum, one in the trash.
    for (const media of [
      await upload(s, s.owner.id),
      await upload(s, s.fan.id, { status: 'processing' }),
      await upload(s, s.fan.id, { purpose: 'forum_image' }),
    ]) {
      expect(await ruleOf(picture(s, m.id, media.id))).toBe('chatChange');
    }
    const trashed = await upload(s, s.fan.id);
    await s.tenant.media.update({ where: { id: trashed.id }, data: { deletedAt: new Date() } });
    expect(await ruleOf(picture(s, m.id, trashed.id))).toBe('chatChange');
    for (const position of [0, 1, 2, 3]) {
      await picture(s, m.id, (await upload(s, s.fan.id)).id, position);
    }
    expect(await checkOf(picture(s, m.id, (await upload(s, s.fan.id)).id, 4))).toContain(
      'channel_message_media_position_valid',
    );
    expect(await s.tenant.chatMessageMedia.count({ where: { messageId: m.id } })).toBe(4);
  });

  it('belongs to one standing message and stays with it', async () => {
    const s = await scene();
    const m = await message(s);
    const other = await message(s, { body: 'Noch eine' });
    const media = await upload(s, s.fan.id);
    await picture(s, m.id, media.id);
    // Never in two messages.
    const twice = await picture(s, other.id, media.id).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(String(twice)).toContain('Unique constraint');
    const where = { messageId_mediaId: { messageId: m.id, mediaId: media.id } };
    expect(await ruleOf(s.tenant.chatMessageMedia.update({ where, data: { position: 1 } }))).toBe(
      'chatChange',
    );
    expect(await ruleOf(s.tenant.chatMessageMedia.delete({ where }))).toBe('chatChange');
    // A deleted message takes no new ones.
    await s.tenant.chatMessage.update({
      where: { id: other.id },
      data: { body: null, removedAt: new Date(Date.now() + 1000) },
    });
    expect(await ruleOf(picture(s, other.id, (await upload(s, s.fan.id)).id))).toBe('chatChange');
  });

  it('goes into the person’s data with the message that shows it', async () => {
    const s = await scene();
    const m = await message(s);
    const media = await upload(s, s.fan.id);
    await picture(s, m.id, media.id);
    const data = await ctx.db.privacy.personalDataOf(s.fan.id);
    expect(data?.channels.messages).toEqual([
      expect.objectContaining({ id: m.id, pictures: [{ mediaId: media.id, position: 0 }] }),
    ]);
    expect(data?.uploads).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: media.id, purpose: 'channel_image' })]),
    );
  });
});

describe('threads (C-2, F-98 point 1)', () => {
  it('answers a message of the channel, one level deep, and counts its answers', async () => {
    const s = await scene();
    const root = await message(s, { createdAt: new Date('2026-12-19T10:00:00Z') });
    const first = await message(s, {
      parentId: root.id,
      authorId: s.owner.id,
      createdAt: new Date('2026-12-19T10:01:00Z'),
    });
    await message(s, { parentId: root.id, createdAt: new Date('2026-12-19T10:02:00Z') });
    const counted = await s.tenant.chatMessage.findUniqueOrThrow({ where: { id: root.id } });
    expect(counted).toMatchObject({
      replyCount: 2,
      lastReplyAt: new Date('2026-12-19T10:02:00Z'),
    });
    // The channel's newest message is the newest answer.
    const channel = await s.tenant.chatChannel.findUniqueOrThrow({ where: { id: s.channel.id } });
    expect(channel.lastMessageAt).toEqual(new Date('2026-12-19T10:02:00Z'));
    // An answer is not answered.
    expect(await ruleOf(message(s, { parentId: first.id }))).toBe('chatChange');
    // Deleting an answer takes it out of the count; the time stays.
    await s.tenant.chatMessage.update({
      where: { id: first.id },
      data: { removedAt: new Date(), body: null },
    });
    const after = await s.tenant.chatMessage.findUniqueOrThrow({ where: { id: root.id } });
    expect(after.replyCount).toBe(1);
  });

  it('answers no deleted message and none of another channel', async () => {
    const s = await scene();
    const root = await message(s);
    const other = await s.tenant.chatChannel.create({
      data: {
        creatorId: s.creatorId,
        name: 'Fragen',
        position: 1,
        readAudience: 'public',
        writeAudience: 'followers',
      },
    });
    await expect(
      s.tenant.chatMessage.create({
        data: {
          creatorId: s.creatorId,
          channelId: other.id,
          parentId: root.id,
          authorId: s.fan.id,
          asCreator: false,
          body: 'Falscher Kanal',
        },
      }),
    ).rejects.toThrow();
    await s.tenant.chatMessage.update({
      where: { id: root.id },
      data: { removedAt: new Date(), body: null },
    });
    expect(await ruleOf(message(s, { parentId: root.id }))).toBe('chatChange');
  });

  it('keeps an answer out of a thread of its own, even written directly', async () => {
    const s = await scene();
    const root = await message(s);
    const answer = await message(s, { parentId: root.id });
    expect(
      await ruleOf(
        ctx.client.$executeRawUnsafe(
          `UPDATE "channel_messages" SET "reply_count" = 1, "last_reply_at" = now() WHERE "id" = $1::uuid`,
          answer.id,
        ),
      ),
    ).toBe('chatChange');
  });
});

describe('what a person read (F-98)', () => {
  it('never goes back', async () => {
    const s = await scene();
    const key = { channelId_userId: { channelId: s.channel.id, userId: s.fan.id } };
    const later = new Date('2026-12-19T11:00:00Z');
    await s.tenant.chatRead.create({
      data: { channelId: s.channel.id, userId: s.fan.id, creatorId: s.creatorId, readAt: later },
    });
    const kept = await s.tenant.chatRead.update({
      where: key,
      data: { readAt: new Date('2026-12-19T10:00:00Z') },
    });
    expect(kept.readAt).toEqual(later);
    const moved = await s.tenant.chatRead.update({
      where: key,
      data: { readAt: new Date('2026-12-19T12:00:00Z') },
    });
    expect(moved.readAt).toEqual(new Date('2026-12-19T12:00:00Z'));
    expect(
      await ruleOf(s.tenant.chatRead.update({ where: key, data: { userId: s.owner.id } })),
    ).toBe('chatChange');
  });

  it('goes with its channel', async () => {
    const s = await scene();
    await s.tenant.chatRead.create({
      data: {
        channelId: s.channel.id,
        userId: s.fan.id,
        creatorId: s.creatorId,
        readAt: new Date(),
      },
    });
    await s.tenant.chatChannel.delete({ where: { id: s.channel.id } });
    expect(await s.tenant.chatRead.count()).toBe(0);
  });
});

function react(
  s: Scene,
  messageId: string,
  reaction: 'thumbs_up' | 'heart' | 'fire',
  userId?: string,
) {
  return s.tenant.chatReaction.create({
    data: {
      messageId,
      userId: userId ?? s.fan.id,
      reaction,
      channelId: s.channel.id,
      creatorId: s.creatorId,
    },
  });
}

describe('reactions (C-2, F-98 point 3)', () => {
  it('takes each of the six once per message and person', async () => {
    const s = await scene();
    const own = await message(s);
    await react(s, own.id, 'thumbs_up');
    await react(s, own.id, 'fire');
    await react(s, own.id, 'thumbs_up', s.owner.id);
    const twice = await react(s, own.id, 'thumbs_up').then(
      () => null,
      (caught: unknown) => caught,
    );
    expect((twice as { code?: string } | null)?.code).toBe('P2002');
    const counted = await s.tenant.chatReaction.groupBy({
      by: ['reaction'],
      where: { messageId: own.id },
      _count: { _all: true },
      orderBy: { reaction: 'asc' },
    });
    expect(counted.map((row) => [row.reaction, row._count._all])).toEqual([
      ['thumbs_up', 2],
      ['fire', 1],
    ]);
  });

  it('is given or taken back, never changed, and never to a deleted message', async () => {
    const s = await scene();
    const own = await message(s);
    await react(s, own.id, 'heart');
    expect(
      await ruleOf(
        s.tenant.chatReaction.update({
          where: {
            messageId_userId_reaction: { messageId: own.id, userId: s.fan.id, reaction: 'heart' },
          },
          data: { reaction: 'fire' },
        }),
      ),
    ).toBe('chatChange');
    await s.tenant.chatReaction.delete({
      where: {
        messageId_userId_reaction: { messageId: own.id, userId: s.fan.id, reaction: 'heart' },
      },
    });
    await s.tenant.chatMessage.update({
      where: { id: own.id },
      data: { removedAt: new Date(), body: null },
    });
    expect(await ruleOf(react(s, own.id, 'fire'))).toBe('chatChange');
  });

  it('belongs to the message’s own channel and page', async () => {
    const s = await scene();
    const own = await message(s);
    const other = await scene();
    const elsewhere = other.tenant.chatReaction.create({
      data: {
        messageId: own.id,
        userId: s.fan.id,
        reaction: 'heart',
        channelId: other.channel.id,
        creatorId: other.creatorId,
      },
    });
    const error = await elsewhere.then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).not.toBeNull();
    expect(await other.tenant.chatReaction.count()).toBe(0);
  });

  it('goes into the person’s data', async () => {
    const s = await scene();
    const own = await message(s, { authorId: s.owner.id });
    await react(s, own.id, 'fire');
    const data = await ctx.db.privacy.personalDataOf(s.fan.id);
    expect(data?.channels.reactions).toEqual([
      expect.objectContaining({
        creatorId: s.creatorId,
        channelId: s.channel.id,
        messageId: own.id,
        reaction: 'fire',
      }),
    ]);
  });
});

function mention(
  s: Scene,
  messageId: string,
  data: Partial<{ userId: string | null; authorId: string; label: string }> = {},
) {
  return s.tenant.chatMention.create({
    data: {
      creatorId: s.creatorId,
      channelId: s.channel.id,
      messageId,
      userId: data.userId === undefined ? s.owner.id : data.userId,
      authorId: data.authorId ?? s.fan.id,
      label: data.label ?? 'Mara',
      createdAt: new Date(),
    },
  });
}

describe('mentions (C-2, F-98)', () => {
  it('names a person or the team on one line, never oneself', async () => {
    const s = await scene();
    const said = await message(s, { body: 'Hallo @Mara' });
    expect(await mention(s, said.id)).toMatchObject({ userId: s.owner.id, label: 'Mara' });
    expect(await mention(s, said.id, { userId: null, label: 'Seite' })).toMatchObject({
      userId: null,
    });
    for (const label of ['', ' Mara', 'Zwei\nZeilen', 'x'.repeat(61)]) {
      expect(await checkOf(mention(s, said.id, { label }))).toContain(
        'channel_mentions_label_valid',
      );
    }
    expect(await checkOf(mention(s, said.id, { userId: s.fan.id }))).toContain(
      'channel_mentions_not_self',
    );
  });

  it('is written by the author of a standing message and never changed', async () => {
    const s = await scene();
    const said = await message(s, { body: 'Hallo @Mara' });
    // Only the one who wrote the message mentions in it.
    expect(await ruleOf(mention(s, said.id, { authorId: s.owner.id, userId: null }))).toBe(
      'chatChange',
    );
    const kept = await mention(s, said.id);
    expect(
      await ruleOf(
        s.tenant.chatMention.update({ where: { id: kept.id }, data: { label: 'Anders' } }),
      ),
    ).toBe('chatChange');
    await s.tenant.chatMessage.update({
      where: { id: said.id },
      data: { removedAt: new Date(), body: null },
    });
    expect(await ruleOf(mention(s, said.id))).toBe('chatChange');
  });

  it('finds whom to mention among members, followers and who wrote in the channels', async () => {
    const s = await scene();
    const writer = await ctx.client.user.update({
      where: { id: s.fan.id },
      data: { displayName: 'Lina Muster' },
    });
    const forumOnly = await ctx.client.user.update({
      where: { id: (await createUser(ctx.client)).id },
      data: { displayName: 'Lina Forum' },
    });
    const area = await s.tenant.forum.create({
      data: {
        creatorId: s.creatorId,
        name: 'Fragen',
        position: 0,
        readAudience: 'public',
        startAudience: 'followers',
        replyAudience: 'followers',
      },
    });
    await s.tenant.forumTopic.create({
      data: {
        creatorId: s.creatorId,
        forumId: area.id,
        authorId: forumOnly.id,
        asCreator: false,
        kind: 'text',
        title: 'Frage',
        body: 'Text',
      },
    });
    await message(s, { body: 'Hallo' });
    const find = (place: 'forum' | 'channels') =>
      ctx.db.mentionables.find({
        creatorId: s.creatorId,
        place,
        now: new Date(),
        without: [s.owner.id],
        match: { prefix: 'lina' },
        limit: 8,
      });
    expect(await find('channels')).toEqual([{ id: writer.id, name: 'Lina Muster' }]);
    expect(await find('forum')).toEqual([{ id: forumOnly.id, name: 'Lina Forum' }]);
    // A deleted message no longer counts as written.
    await s.tenant.chatMessage.updateMany({ data: { removedAt: new Date(), body: null } });
    expect(await find('channels')).toEqual([]);
  });
});

describe('the bell for channels (F-98)', () => {
  it('tells whom a message mentions, the team as each of its people, never the writer', async () => {
    const s = await scene();
    const said = await message(s, { body: 'Hallo @Mara und @Seite' });
    const person = await mention(s, said.id);
    const team = await mention(s, said.id, { userId: null, label: 'Seite' });
    const colleague = await createUser(ctx.client);
    const at = new Date();
    const mentions = [person, team].map((row) => ({
      id: row.id,
      channelId: row.channelId,
      messageId: row.messageId,
      userId: row.userId,
      authorId: row.authorId,
    }));
    const rung = await ringForChannelMentions(s.tenant, {
      creatorId: s.creatorId,
      mentions,
      team: [s.owner.id, colleague.id, s.fan.id],
      at,
    });
    // The owner twice (named and on the team), the colleague once; not the fan.
    expect(rung).toBe(3);
    // Twice is still once.
    expect(
      await ringForChannelMentions(s.tenant, {
        creatorId: s.creatorId,
        mentions,
        team: [s.owner.id, colleague.id],
        at,
      }),
    ).toBe(0);
    const rows = await ctx.db.bell.rowsOf(s.owner.id, 10);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      kind: 'channel_mention',
      channel: { id: s.channel.id, name: 'Hinter den Kulissen' },
      channelThreadId: null,
      channelMessageId: said.id,
      mention: { authorName: null, asCreator: false, sourceGone: false, replyId: null },
    });
    // Once the message is deleted, its mention is gone for the bell.
    await s.tenant.chatMessage.update({
      where: { id: said.id },
      data: { removedAt: new Date(), body: null },
    });
    expect((await ctx.db.bell.rowsOf(s.owner.id, 10))[0]?.mention?.sourceGone).toBe(true);
  });

  it('tells everyone who wrote in a thread of a new answer, one row per thread', async () => {
    const s = await scene();
    const lina = await createUser(ctx.client);
    const noah = await createUser(ctx.client);
    const head = await message(s, { body: 'Frage' });
    await message(s, { parentId: head.id, authorId: lina.id, body: 'Antwort 1' });
    const at = new Date();
    const ring = (authorId: string, when: Date) =>
      ringForThreadAnswer(s.tenant, {
        creatorId: s.creatorId,
        channelId: s.channel.id,
        threadId: head.id,
        authorId,
        at: when,
      });
    // Noah answers: the fan (who started it) and Lina are told, Noah not.
    await message(s, { parentId: head.id, authorId: noah.id, body: 'Antwort 2' });
    expect(await ring(noah.id, at)).toBe(2);
    const ofFan = await ctx.db.bell.rowsOf(s.fan.id, 10);
    expect(ofFan).toEqual([
      expect.objectContaining({
        kind: 'channel_reply',
        read: false,
        channelThreadId: head.id,
        channel: { id: s.channel.id, name: 'Hinter den Kulissen' },
      }),
    ]);
    expect(await ctx.db.bell.rowsOf(noah.id, 10)).toEqual([]);
    // Read, then a later answer brings the one row up again.
    await ctx.db.bell.markRead(s.fan.id, 'all', at);
    const later = new Date(at.getTime() + 1000);
    expect(await ring(lina.id, later)).toBe(2);
    const again = await ctx.db.bell.rowsOf(s.fan.id, 10);
    expect(again).toHaveLength(1);
    expect(again[0]).toMatchObject({ read: false, at: later });
    // Whoever deleted all they wrote in it is no longer told.
    await s.tenant.chatMessage.updateMany({
      where: { authorId: lina.id },
      data: { removedAt: new Date(), body: null },
    });
    await ctx.db.bell.markRead(lina.id, 'all', later);
    await ring(noah.id, new Date(later.getTime() + 1000));
    expect((await ctx.db.bell.rowsOf(lina.id, 10))[0]?.read).toBe(true);
  });

  it('is read where the person opens the channel or the thread', async () => {
    const s = await scene();
    const head = await message(s, { body: 'Hallo @Mara' });
    const answer = await message(s, { parentId: head.id, body: 'Noch @Mara' });
    const inChannel = await mention(s, head.id);
    const inThread = await mention(s, answer.id);
    const at = new Date();
    await ringForChannelMentions(s.tenant, {
      creatorId: s.creatorId,
      mentions: [inChannel, inThread],
      team: [],
      at,
    });
    const unread = async () =>
      (await ctx.db.bell.rowsOf(s.owner.id, 10))
        .filter((row) => !row.read)
        .map((row) => row.channelThreadId);
    expect(await unread()).toEqual(expect.arrayContaining([null, head.id]));
    // The channel takes the mention in it, not the one in the thread.
    expect(
      await markChannelBellRead(s.tenant, {
        channelId: s.channel.id,
        threadId: null,
        userId: s.owner.id,
        at,
      }),
    ).toBe(1);
    expect(await unread()).toEqual([head.id]);
    expect(
      await markChannelBellRead(s.tenant, {
        channelId: s.channel.id,
        threadId: head.id,
        userId: s.owner.id,
        at,
      }),
    ).toBe(1);
    expect(await unread()).toEqual([]);
  });

  it('points each kind of channels to its own things only', async () => {
    const s = await scene();
    const said = await message(s);
    const base = {
      userId: s.owner.id,
      creatorId: s.creatorId,
      at: new Date(),
      createdAt: new Date(),
    };
    expect(
      await checkOf(
        s.tenant.bellItem.create({
          data: { ...base, kind: 'channel_reply', key: `channel_reply:${said.id}` },
        }),
      ),
    ).toContain('bell_items_target_valid');
    expect(
      await checkOf(
        s.tenant.bellItem.create({
          data: {
            ...base,
            kind: 'channel_reply',
            key: `channel_reply:other`,
            channelId: s.channel.id,
            channelMessageId: said.id,
          },
        }),
      ),
    ).toContain('bell_items_target_valid');
    expect(
      await checkOf(
        s.tenant.bellItem.create({
          data: {
            ...base,
            kind: 'new_post',
            key: `new_post:${said.id}`,
            channelId: s.channel.id,
          },
        }),
      ),
    ).toContain('bell_items_target_valid');
  });
});

describe('a deleted account (C-2)', () => {
  it('takes the words of a fan with it and keeps what the team wrote', async () => {
    const s = await scene();
    const at = new Date();
    const own = await message(s, { body: 'Mein Text', createdAt: at });
    const answer = await message(s, { parentId: own.id, body: 'Und noch was' });
    const team = await s.tenant.chatMessage.create({
      data: {
        creatorId: s.creatorId,
        channelId: s.channel.id,
        authorId: s.owner.id,
        asCreator: true,
        body: 'Willkommen!',
      },
    });
    await s.tenant.chatRead.create({
      data: { channelId: s.channel.id, userId: s.fan.id, creatorId: s.creatorId, readAt: at },
    });
    await react(s, team.id, 'heart');
    await react(s, team.id, 'heart', s.owner.id);
    // The fan's picture goes to the trash with their words; the team's stays.
    const fanPicture = await upload(s, s.fan.id);
    await picture(s, own.id, fanPicture.id);
    const teamPicture = await upload(s, s.owner.id);
    await picture(s, team.id, teamPicture.id);
    // A mention in the fan's words and one of the fan in the team's words go.
    const named = await mention(s, own.id);
    const ofFan = await s.tenant.chatMessage.create({
      data: {
        creatorId: s.creatorId,
        channelId: s.channel.id,
        authorId: s.owner.id,
        asCreator: true,
        body: 'Danke @Fan',
      },
    });
    const fanNamed = await mention(s, ofFan.id, {
      userId: s.fan.id,
      authorId: s.owner.id,
      label: 'Fan',
    });
    await ringForChannelMentions(s.tenant, {
      creatorId: s.creatorId,
      mentions: [named, fanNamed],
      team: [],
      at,
    });
    const result = await ctx.db.deletion.deleteAccount({
      userId: s.fan.id,
      at: new Date(at.getTime() + 1000),
    });
    expect(result.status).toBe('deleted');
    const audit = await ctx.client.auditLog.findFirstOrThrow({
      where: { action: 'account.deleted', targetId: s.fan.id },
      select: { metadata: true },
    });
    expect(audit.metadata).toMatchObject({
      chatMessages: 2,
      chatPictures: 1,
      chatReads: 1,
      chatReactions: 1,
      chatMentions: 2,
    });
    expect(await s.tenant.chatMention.count()).toBe(0);
    expect(await s.tenant.bellItem.count()).toBe(0);
    const left = await s.tenant.chatMessage.findMany({
      where: { id: { in: [own.id, answer.id] } },
      select: { body: true, removedAt: true },
    });
    expect(left).toHaveLength(2);
    for (const gone of left) {
      expect(gone.body).toBeNull();
      expect(gone.removedAt).not.toBeNull();
    }
    const pictures = await s.tenant.media.findMany({
      where: { id: { in: [fanPicture.id, teamPicture.id] } },
      select: { id: true, deletedAt: true },
    });
    expect(pictures.find((p) => p.id === fanPicture.id)?.deletedAt).not.toBeNull();
    expect(pictures.find((p) => p.id === teamPicture.id)?.deletedAt).toBeNull();
    const kept = await s.tenant.chatMessage.findUniqueOrThrow({ where: { id: team.id } });
    expect(kept.body).toBe('Willkommen!');
    expect(kept.removedAt).toBeNull();
    // The thread lost its one answer: the count follows.
    const head = await s.tenant.chatMessage.findUniqueOrThrow({ where: { id: own.id } });
    expect(head.replyCount).toBe(0);
    expect(await s.tenant.chatRead.count()).toBe(0);
    // Their reaction went; the team's stays.
    expect(await s.tenant.chatReaction.findMany({ select: { userId: true } })).toEqual([
      { userId: s.owner.id },
    ]);
  });
});

describe('reports to the team (F-98 point 4, as in the forum)', () => {
  function reportOf(
    s: Scene,
    messageId: string,
    reporterId: string,
    data: Partial<{ description: string; status: 'open' | 'removed' }> = {},
  ) {
    return s.tenant.chatReport.create({
      data: {
        creatorId: s.creatorId,
        channelId: s.channel.id,
        messageId,
        reporterId,
        description: data.description ?? 'Beleidigt andere.',
        ...(data.status === undefined ? {} : { status: data.status }),
      },
    });
  }

  it('takes one open report per person on a message that is shown', async () => {
    const s = await scene();
    const reporter = await createUser(ctx.client);
    const shown = await message(s);
    const first = await reportOf(s, shown.id, reporter.id);
    expect(first).toMatchObject({ status: 'open', decision: null, closedAt: null, closedBy: null });
    const twice = await reportOf(s, shown.id, reporter.id).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(isUniqueViolation(twice, 'channel_reports_open')).toBe(true);
    await reportOf(s, shown.id, (await createUser(ctx.client)).id);
    // Starts open, with words, on what is still shown.
    expect(await ruleOf(reportOf(s, shown.id, reporter.id, { status: 'removed' }))).toBe(
      'chatChange',
    );
    expect(
      await checkOf(reportOf(s, (await message(s)).id, reporter.id, { description: '  ' })),
    ).toContain('channel_reports_description');
    const gone = await message(s, { body: 'Wird gelöscht' });
    await s.tenant.chatMessage.update({
      where: { creatorId_id: { creatorId: s.creatorId, id: gone.id } },
      data: { removedAt: new Date(), body: null },
    });
    expect(await ruleOf(reportOf(s, gone.id, reporter.id))).toBe('chatChange');
    // A message of another channel is no message of this one.
    const other = await s.tenant.chatChannel.create({
      data: {
        creatorId: s.creatorId,
        name: 'Anderer Kanal',
        position: 1,
        readAudience: 'public',
        writeAudience: 'followers',
      },
    });
    const elsewhere = await s.tenant.chatMessage.create({
      data: {
        creatorId: s.creatorId,
        channelId: other.id,
        authorId: s.fan.id,
        asCreator: false,
        body: 'Woanders',
      },
    });
    await expect(reportOf(s, elsewhere.id, reporter.id)).rejects.toThrow();
  });

  it('closes once, with the decision for a removal, and keeps what it names', async () => {
    const s = await scene();
    const reporter = await createUser(ctx.client);
    const shown = await message(s);
    const open = await reportOf(s, shown.id, reporter.id);
    const where = { creatorId_id: { creatorId: s.creatorId, id: open.id } };
    expect(
      await checkOf(
        s.tenant.chatReport.update({
          where,
          data: { status: 'removed', closedAt: new Date(), closedBy: s.owner.id },
        }),
      ),
    ).toContain('channel_reports_decision');
    expect(
      await checkOf(s.tenant.chatReport.update({ where, data: { status: 'dismissed' } })),
    ).toContain('channel_reports_closed');
    expect(
      await ruleOf(
        s.tenant.chatReport.update({ where, data: { messageId: (await message(s)).id } }),
      ),
    ).toBe('chatChange');
    expect(
      await ruleOf(s.tenant.chatReport.update({ where, data: { description: 'Anders' } })),
    ).toBe('chatChange');
    const closed = await s.tenant.chatReport.update({
      where,
      data: { status: 'dismissed', closedAt: new Date(), closedBy: s.owner.id },
    });
    expect(closed.status).toBe('dismissed');
    expect(
      await ruleOf(
        s.tenant.chatReport.update({
          where,
          data: { status: 'open', closedAt: null, closedBy: null },
        }),
      ),
    ).toBe('chatChange');
    // Never deleted; once closed, the same person may report it again.
    expect(await ruleOf(s.tenant.chatReport.delete({ where }))).toBe('chatChange');
    await reportOf(s, shown.id, reporter.id, { description: 'Schon wieder.' });
  });
});

describe('illegal content in channels (F-98 point 4, F-49)', () => {
  it('goes to the moderation of Aera, whose lock the page cannot lift', async () => {
    const s = await scene();
    await s.tenant.page.create({
      data: { creatorId: s.creatorId, name: 'Mira Vale', publishedAt: new Date(Date.now() - DAY) },
    });
    const reporter = await createUser(ctx.client);
    const moderator = await createUser(ctx.client);
    const shown = await message(s, { body: 'Etwas Strafbares.' });
    const ref = { type: 'channel_message' as const, creatorId: s.creatorId, id: shown.id };
    const report = () =>
      ctx.db.moderation.report({
        target: ref,
        kind: 'report',
        reason: 'illegal',
        reporterUserId: reporter.id,
        description: 'Strafbar.',
        now: new Date(),
        dueAt: new Date(Date.now() + DAY),
      });
    expect(await report()).toMatchObject({ status: 'created' });
    expect(await ctx.db.moderation.noticeOf(ref)).toMatchObject({
      email: s.fan.email,
      name: 'Etwas Strafbares.',
    });
    expect(await ctx.db.moderation.underReview(ref)).toBe(true);
    expect(
      await ctx.db.moderation.lock({
        target: ref,
        reason: 'Strafbar.',
        actorUserId: moderator.id,
        now: new Date(),
      }),
    ).toMatchObject({ status: 'done', closedReports: 1 });
    expect(await ctx.db.moderation.stateOf(ref)).toMatchObject({ exists: true });
    // Locked, it is out of the team's reach, and of a new report.
    expect(await report()).toEqual({ status: 'not_found' });
    await expect(
      s.tenant.chatMessage.update({
        where: { creatorId_id: { creatorId: s.creatorId, id: shown.id } },
        data: { lockedAt: null },
      }),
    ).rejects.toThrow();
    expect(
      await ruleOf(
        s.tenant.chatReport.create({
          data: {
            creatorId: s.creatorId,
            channelId: s.channel.id,
            messageId: shown.id,
            reporterId: reporter.id,
            description: 'Auch noch.',
          },
        }),
      ),
    ).toBe('chatChange');
    expect(
      await ctx.db.moderation.unlock({
        target: ref,
        reason: 'Doch erlaubt.',
        actorUserId: moderator.id,
        now: new Date(),
      }),
    ).toMatchObject({ status: 'done' });
    expect(await report()).toMatchObject({ status: 'created' });
  });
});

describe('held back by the word filter (F-98 point 4, with the forum)', () => {
  function held(
    s: Scene,
    data: Partial<{ parentId: string; body: string; asCreator: boolean; at: Date }> = {},
  ) {
    const at = data.at ?? new Date();
    return s.tenant.chatMessage.create({
      data: {
        creatorId: s.creatorId,
        channelId: s.channel.id,
        authorId: data.asCreator === true ? s.owner.id : s.fan.id,
        asCreator: data.asCreator ?? false,
        body: data.body ?? 'Kauft billige Werbung',
        heldAt: at,
        createdAt: at,
        ...(data.parentId === undefined ? {} : { parentId: data.parentId }),
      },
    });
  }

  const where = (s: Scene, id: string) => ({ creatorId_id: { creatorId: s.creatorId, id } });

  it('counts what waits neither for its thread nor as the channel’s newest, until released', async () => {
    const s = await scene();
    const head = await message(s, { createdAt: new Date(Date.now() - DAY) });
    const before = await s.tenant.chatChannel.findUniqueOrThrow({ where: { id: s.channel.id } });
    const answer = await held(s, { parentId: head.id });
    const channelOnHold = await held(s);
    expect(
      await s.tenant.chatMessage.findUniqueOrThrow({ where: where(s, head.id) }),
    ).toMatchObject({ replyCount: 0, lastReplyAt: null });
    expect(
      (await s.tenant.chatChannel.findUniqueOrThrow({ where: { id: s.channel.id } })).lastMessageAt,
    ).toEqual(before.lastMessageAt);
    // Released: it counts from now on, at the time it was written.
    await s.tenant.chatMessage.update({ where: where(s, answer.id), data: { heldAt: null } });
    expect(
      await s.tenant.chatMessage.findUniqueOrThrow({ where: where(s, head.id) }),
    ).toMatchObject({ replyCount: 1, lastReplyAt: answer.createdAt });
    expect(
      (await s.tenant.chatChannel.findUniqueOrThrow({ where: { id: s.channel.id } })).lastMessageAt,
    ).toEqual(answer.createdAt);
    // Declined: deleted while held, it never counted and counts nothing now.
    const declined = await held(s, { parentId: head.id });
    await s.tenant.chatMessage.update({
      where: where(s, declined.id),
      data: { removedAt: new Date(), body: null },
    });
    expect(
      await s.tenant.chatMessage.findUniqueOrThrow({ where: where(s, head.id) }),
    ).toMatchObject({ replyCount: 1 });
    expect(
      await s.tenant.chatMessage.findUniqueOrThrow({ where: where(s, channelOnHold.id) }),
    ).toMatchObject({ replyCount: 0 });
  });

  it('releases once, while shown to its author, and never holds the team’s words', async () => {
    const s = await scene();
    expect(await checkOf(held(s, { asCreator: true }))).toContain('channel_messages_held_valid');
    const waiting = await held(s);
    // Its words stay as the team reads them.
    expect(
      await ruleOf(
        s.tenant.chatMessage.update({
          where: where(s, waiting.id),
          data: { body: 'Ganz harmlos', editedAt: new Date(Date.now() + 1000) },
        }),
      ),
    ).toBe('chatChange');
    await s.tenant.chatMessage.update({ where: where(s, waiting.id), data: { heldAt: null } });
    // Once shown, it is never held again.
    expect(
      await ruleOf(
        s.tenant.chatMessage.update({ where: where(s, waiting.id), data: { heldAt: new Date() } }),
      ),
    ).toBe('chatChange');
    const shown = await message(s);
    expect(
      await ruleOf(
        s.tenant.chatMessage.update({ where: where(s, shown.id), data: { heldAt: new Date() } }),
      ),
    ).toBe('chatChange');
    // Deleted while it waits: nothing is left to release.
    const deleted = await held(s);
    await s.tenant.chatMessage.update({
      where: where(s, deleted.id),
      data: { removedAt: new Date(), body: null },
    });
    expect(
      await ruleOf(
        s.tenant.chatMessage.update({ where: where(s, deleted.id), data: { heldAt: null } }),
      ),
    ).toBe('chatChange');
  });

  it('takes no answer, reaction or report on what waits', async () => {
    const s = await scene();
    const waiting = await held(s);
    expect(await ruleOf(message(s, { parentId: waiting.id }))).toBe('chatChange');
    expect(await ruleOf(react(s, waiting.id, 'heart', s.owner.id))).toBe('chatChange');
    expect(
      await ruleOf(
        s.tenant.chatReport.create({
          data: {
            creatorId: s.creatorId,
            channelId: s.channel.id,
            messageId: waiting.id,
            reporterId: (await createUser(ctx.client)).id,
            description: 'Werbung',
          },
        }),
      ),
    ).toBe('chatChange');
    await s.tenant.chatMessage.update({ where: where(s, waiting.id), data: { heldAt: null } });
    await message(s, { parentId: waiting.id });
    await react(s, waiting.id, 'heart', s.owner.id);
  });

  it('rings no thread for whoever only waits in it', async () => {
    const s = await scene();
    const head = await message(s, { authorId: s.owner.id });
    await held(s, { parentId: head.id });
    const writer = await createUser(ctx.client);
    await message(s, { parentId: head.id, authorId: writer.id });
    const rung = await ringForThreadAnswer(s.tenant, {
      creatorId: s.creatorId,
      channelId: s.channel.id,
      threadId: head.id,
      authorId: writer.id,
      at: new Date(),
    });
    expect(rung).toBe(1);
    expect(await s.tenant.bellItem.count({ where: { userId: s.fan.id } })).toBe(0);
  });
});
