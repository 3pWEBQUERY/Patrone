import { describe, expect, it } from 'vitest';
import { DbRuleViolation, translateDbError } from '../src/errors.js';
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
    expect(await checkOf(message(s, { body: '' }))).toContain('channel_messages_body_valid');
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
    const result = await ctx.db.deletion.deleteAccount({
      userId: s.fan.id,
      at: new Date(at.getTime() + 1000),
    });
    expect(result.status).toBe('deleted');
    const audit = await ctx.client.auditLog.findFirstOrThrow({
      where: { action: 'account.deleted', targetId: s.fan.id },
      select: { metadata: true },
    });
    expect(audit.metadata).toMatchObject({ chatMessages: 2, chatReads: 1 });
    const left = await s.tenant.chatMessage.findMany({
      where: { id: { in: [own.id, answer.id] } },
      select: { body: true, removedAt: true },
    });
    expect(left).toHaveLength(2);
    for (const gone of left) {
      expect(gone.body).toBeNull();
      expect(gone.removedAt).not.toBeNull();
    }
    const kept = await s.tenant.chatMessage.findUniqueOrThrow({ where: { id: team.id } });
    expect(kept.body).toBe('Willkommen!');
    expect(kept.removedAt).toBeNull();
    // The thread lost its one answer: the count follows.
    const head = await s.tenant.chatMessage.findUniqueOrThrow({ where: { id: own.id } });
    expect(head.replyCount).toBe(0);
    expect(await s.tenant.chatRead.count()).toBe(0);
  });
});
