import type { PrismaClient } from './generated/prisma/client.js';
import type { BellKind } from './generated/prisma/enums.js';

export type { BellKind };
import { isUuid, type TenantModels } from './tenant.js';

/**
 * The bell in Aera's top bar (F-96 point 2, F-97): one row per person and
 * thing it tells them about. The writers below run where the thing happens
 * and know nothing of access: whether the person may still see what a row
 * points to is the access check's question each time the bell is shown. A
 * row names its thing with `key`, so writing it twice adds nothing, and a
 * further answer in a followed topic, or in a conversation, brings the one
 * row up again as unread (check constraint `bell_items_target_valid`).
 */

type Items = Pick<TenantModels, 'bellItem'>;

/** At most this many rows a person's bell reads at once. */
export const BELL_READ_MAX = 100;

/** The key of a row: its kind and the id of what it is about. */
export function bellKey(kind: BellKind, id: string): string {
  return `${kind}:${id}`;
}

/** Without a person, or without a time, there is nothing to write. */
function writable(creatorId: string, at: Date): void {
  if (!isUuid(creatorId)) throw new RangeError('The bell needs a creator id');
  if (Number.isNaN(at.getTime())) throw new RangeError('The bell needs a time');
}

/**
 * A topic got an answer the others may now see (written, or released by
 * the team): everyone who follows it, but the one who wrote, has the topic
 * on their bell again, as unread. Returns how many rows it touched.
 */
export async function ringForAnswer(
  tenant: Pick<TenantModels, 'bellItem' | 'forumTopicFollow'>,
  input: {
    readonly creatorId: string;
    readonly topicId: string;
    readonly authorId: string;
    readonly at: Date;
  },
): Promise<number> {
  writable(input.creatorId, input.at);
  const followers = await tenant.forumTopicFollow.findMany({
    where: { topicId: input.topicId, following: true, userId: { not: input.authorId } },
    select: { userId: true },
  });
  if (followers.length === 0) return 0;
  const userIds = followers.map((follower) => follower.userId);
  const key = bellKey('forum_reply', input.topicId);
  const created = await tenant.bellItem.createMany({
    data: userIds.map((userId) => ({
      userId,
      creatorId: input.creatorId,
      kind: 'forum_reply' as const,
      key,
      topicId: input.topicId,
      at: input.at,
      createdAt: input.at,
    })),
    skipDuplicates: true,
  });
  // Rows that were there come up again; a later answer already counted stays.
  const raised = await tenant.bellItem.updateMany({
    where: { key, userId: { in: userIds }, at: { lt: input.at } },
    data: { at: input.at, readAt: null },
  });
  return created.count + raised.count;
}

/** A mention as the bell needs it (forum_mentions). */
export interface RungMention {
  readonly id: string;
  readonly topicId: string;
  /** The person named; null where the team is. */
  readonly userId: string | null;
  readonly authorId: string;
}

/**
 * Mentions the others may now see: the person named, or everyone on the
 * team where the team is, but never the one who wrote. Returns how many
 * rows it wrote.
 */
export async function ringForMentions(
  tenant: Items,
  input: {
    readonly creatorId: string;
    readonly mentions: readonly RungMention[];
    /** Everyone on the page's team. */
    readonly team: readonly string[];
    readonly at: Date;
  },
): Promise<number> {
  writable(input.creatorId, input.at);
  const data = input.mentions.flatMap((mention) =>
    (mention.userId === null ? input.team : [mention.userId])
      .filter((userId) => userId !== mention.authorId)
      .map((userId) => ({
        userId,
        creatorId: input.creatorId,
        kind: 'forum_mention' as const,
        key: bellKey('forum_mention', mention.id),
        topicId: mention.topicId,
        mentionId: mention.id,
        at: input.at,
        createdAt: input.at,
      })),
  );
  if (data.length === 0) return 0;
  const created = await tenant.bellItem.createMany({ data, skipDuplicates: true });
  return created.count;
}

/**
 * A topic or an answer the others may now see, written without a hold or
 * released by the team: the mentions in it, and for an answer the topic's
 * followers. Returns how many rows it touched.
 */
export async function ringForWriting(
  tenant: Pick<TenantModels, 'bellItem' | 'forumTopicFollow' | 'forumMention'>,
  input: {
    readonly creatorId: string;
    readonly topicId: string;
    /** The answer; null for the topic itself. */
    readonly replyId: string | null;
    readonly authorId: string;
    /** Everyone on the page's team, as the access check lists them. */
    readonly team: readonly string[];
    readonly at: Date;
  },
): Promise<number> {
  writable(input.creatorId, input.at);
  const mentions = await tenant.forumMention.findMany({
    where: { topicId: input.topicId, replyId: input.replyId },
    select: { id: true, topicId: true, userId: true, authorId: true },
  });
  const mentioned = await ringForMentions(tenant, {
    creatorId: input.creatorId,
    mentions,
    team: input.team,
    at: input.at,
  });
  if (input.replyId === null) return mentioned;
  return (
    mentioned +
    (await ringForAnswer(tenant, {
      creatorId: input.creatorId,
      topicId: input.topicId,
      authorId: input.authorId,
      at: input.at,
    }))
  );
}

/**
 * A post became readable for these people (F-97): published, or free for
 * their tier once its early access ended. Returns how many rows it wrote.
 */
export async function ringForPost(
  tenant: Items,
  input: {
    readonly creatorId: string;
    readonly postId: string;
    readonly userIds: readonly string[];
    readonly at: Date;
  },
): Promise<number> {
  writable(input.creatorId, input.at);
  if (input.userIds.length === 0) return 0;
  const created = await tenant.bellItem.createMany({
    data: input.userIds.map((userId) => ({
      userId,
      creatorId: input.creatorId,
      kind: 'new_post' as const,
      key: bellKey('new_post', input.postId),
      postId: input.postId,
      at: input.at,
      createdAt: input.at,
    })),
    skipDuplicates: true,
  });
  return created.count;
}

/**
 * The post goes out (F-97): its news is due at `at`, publication or the
 * scheduled time. Saved again before it was told, the time moves; once
 * told, nothing changes. Returns whether a round is waiting now.
 */
export async function notePost(
  tenant: Pick<TenantModels, 'postNotice'>,
  input: { readonly creatorId: string; readonly postId: string; readonly at: Date },
): Promise<boolean> {
  writable(input.creatorId, input.at);
  const moved = await tenant.postNotice.updateMany({
    where: { postId: input.postId, doneAt: null },
    data: { nextAt: input.at },
  });
  if (moved.count > 0) return true;
  const created = await tenant.postNotice.createMany({
    data: [{ creatorId: input.creatorId, postId: input.postId, nextAt: input.at }],
    skipDuplicates: true,
  });
  return created.count > 0;
}

/** A broadcast went to these fans (F-93). Returns how many rows it wrote. */
export async function ringForBroadcast(
  tenant: Items,
  input: {
    readonly creatorId: string;
    readonly broadcastId: string;
    readonly userIds: readonly string[];
    readonly at: Date;
  },
): Promise<number> {
  writable(input.creatorId, input.at);
  if (input.userIds.length === 0) return 0;
  const created = await tenant.bellItem.createMany({
    data: input.userIds.map((userId) => ({
      userId,
      creatorId: input.creatorId,
      kind: 'broadcast' as const,
      key: bellKey('broadcast', input.broadcastId),
      broadcastId: input.broadcastId,
      at: input.at,
      createdAt: input.at,
    })),
    skipDuplicates: true,
  });
  return created.count;
}

/** The page answered the fan in the inbox: the conversation is on their bell, unread. */
export async function ringForInboxAnswer(
  tenant: Items,
  input: {
    readonly creatorId: string;
    readonly conversationId: string;
    readonly fanId: string;
    readonly at: Date;
  },
): Promise<void> {
  writable(input.creatorId, input.at);
  const key = bellKey('inbox_answer', input.conversationId);
  await tenant.bellItem.upsert({
    where: { userId_key: { userId: input.fanId, key } },
    create: {
      userId: input.fanId,
      creatorId: input.creatorId,
      kind: 'inbox_answer',
      key,
      conversationId: input.conversationId,
      at: input.at,
      createdAt: input.at,
    },
    update: { at: input.at, readAt: null },
  });
}

/** A mention in a channel as the bell needs it (channel_mentions). */
export interface RungChannelMention {
  readonly id: string;
  readonly channelId: string;
  readonly messageId: string;
  /** The person named; null where the team is. */
  readonly userId: string | null;
  readonly authorId: string;
}

/**
 * Mentions in a channel the others may now see (F-98): the person named,
 * or everyone on the team where the team is, but never the one who wrote.
 * Returns how many rows it wrote.
 */
export async function ringForChannelMentions(
  tenant: Items,
  input: {
    readonly creatorId: string;
    readonly mentions: readonly RungChannelMention[];
    /** Everyone on the page's team. */
    readonly team: readonly string[];
    readonly at: Date;
  },
): Promise<number> {
  writable(input.creatorId, input.at);
  const data = input.mentions.flatMap((mention) =>
    [...new Set(mention.userId === null ? input.team : [mention.userId])]
      .filter((userId) => userId !== mention.authorId)
      .map((userId) => ({
        userId,
        creatorId: input.creatorId,
        kind: 'channel_mention' as const,
        key: bellKey('channel_mention', mention.id),
        channelId: mention.channelId,
        channelMessageId: mention.messageId,
        channelMentionId: mention.id,
        at: input.at,
        createdAt: input.at,
      })),
  );
  if (data.length === 0) return 0;
  const created = await tenant.bellItem.createMany({ data, skipDuplicates: true });
  return created.count;
}

/**
 * A thread of a channel got an answer (F-98): everyone who wrote in it, the
 * message it starts with included, but the one who wrote now, has the
 * thread on their bell again, as unread. Deleted messages no longer count
 * as written. Returns how many rows it touched.
 */
export async function ringForThreadAnswer(
  tenant: Pick<TenantModels, 'bellItem' | 'chatMessage'>,
  input: {
    readonly creatorId: string;
    readonly channelId: string;
    /** The message the thread starts with. */
    readonly threadId: string;
    readonly authorId: string;
    readonly at: Date;
  },
): Promise<number> {
  writable(input.creatorId, input.at);
  const writers = await tenant.chatMessage.findMany({
    where: {
      channelId: input.channelId,
      OR: [{ id: input.threadId }, { parentId: input.threadId }],
      removedAt: null,
      // What still waits for the team is not yet written for others.
      heldAt: null,
      authorId: { not: input.authorId },
    },
    distinct: ['authorId'],
    select: { authorId: true },
  });
  if (writers.length === 0) return 0;
  const userIds = writers.map((writer) => writer.authorId);
  const key = bellKey('channel_reply', input.threadId);
  const created = await tenant.bellItem.createMany({
    data: userIds.map((userId) => ({
      userId,
      creatorId: input.creatorId,
      kind: 'channel_reply' as const,
      key,
      channelId: input.channelId,
      channelMessageId: input.threadId,
      at: input.at,
      createdAt: input.at,
    })),
    skipDuplicates: true,
  });
  // Rows that were there come up again; a later answer already counted stays.
  const raised = await tenant.bellItem.updateMany({
    where: { key, userId: { in: userIds }, at: { lt: input.at } },
    data: { at: input.at, readAt: null },
  });
  return created.count + raised.count;
}

/**
 * The person opened a channel, or a thread in it (F-98): what the bell told
 * them there is read. The channel takes its mentions outside threads; a
 * thread takes its answers and the mentions in it and in the message it
 * starts with.
 */
export async function markChannelBellRead(
  tenant: Items,
  input: {
    readonly channelId: string;
    readonly threadId: string | null;
    readonly userId: string;
    readonly at: Date;
  },
): Promise<number> {
  const where =
    input.threadId === null
      ? { kind: 'channel_mention' as const, channelMessage: { is: { parentId: null } } }
      : {
          OR: [
            { channelMessageId: input.threadId },
            {
              kind: 'channel_mention' as const,
              channelMessage: { is: { parentId: input.threadId } },
            },
          ],
        };
  const changed = await tenant.bellItem.updateMany({
    where: {
      channelId: input.channelId,
      userId: input.userId,
      readAt: null,
      at: { lte: input.at },
      ...where,
    },
    data: { readAt: input.at },
  });
  return changed.count;
}

/** The person opened the topic: what the bell told them of it is read. */
export async function markTopicBellRead(
  tenant: Items,
  input: { readonly topicId: string; readonly userId: string; readonly at: Date },
): Promise<void> {
  await tenant.bellItem.updateMany({
    where: {
      topicId: input.topicId,
      userId: input.userId,
      readAt: null,
      at: { lte: input.at },
    },
    data: { readAt: input.at },
  });
}

/** The fan opened the conversation: the page's answers in it are read. */
export async function markConversationBellRead(
  tenant: Items,
  input: { readonly conversationId: string; readonly userId: string; readonly at: Date },
): Promise<void> {
  await tenant.bellItem.updateMany({
    where: {
      conversationId: input.conversationId,
      userId: input.userId,
      readAt: null,
      at: { lte: input.at },
    },
    data: { readAt: input.at },
  });
}

/** A row of a person's bell, with what is needed to word it. */
export interface BellRow {
  readonly id: string;
  readonly creatorId: string;
  readonly kind: BellKind;
  readonly at: Date;
  readonly read: boolean;
  /** The page's address (its slug) and name; null where it has no page. */
  readonly page: { readonly address: string; readonly name: string } | null;
  readonly topic: { readonly id: string; readonly title: string | null } | null;
  readonly mention: {
    readonly id: string;
    /** The person named; null where the team is. */
    readonly userId: string | null;
    /** The answer it is in; null where it is in the topic itself. */
    readonly replyId: string | null;
    /** Who wrote it: their name, and whether they wrote for the page. */
    readonly authorName: string | null;
    readonly asCreator: boolean;
    /** The answer it is in was removed, deleted, held or locked. */
    readonly sourceGone: boolean;
  } | null;
  readonly post: { readonly id: string; readonly title: string } | null;
  readonly broadcastId: string | null;
  readonly conversationId: string | null;
  /** The channel, for both kinds of channels (F-98). */
  readonly channel: { readonly id: string; readonly name: string } | null;
  /**
   * The thread to open: the message it starts with, for an answer and for
   * a mention in a thread; null for a mention in the channel itself.
   */
  readonly channelThreadId: string | null;
  /** The message that mentions, or that starts the thread. */
  readonly channelMessageId: string | null;
}

export interface Bell {
  /**
   * The person's rows, newest first: the newest `limit`, and the unread
   * ones among the newest BELL_READ_MAX besides. Who may see what is asked
   * after.
   */
  rowsOf(userId: string, limit: number): Promise<BellRow[]>;
  /** Marks the person's rows read, the named ones or all; returns how many changed. */
  markRead(userId: string, ids: readonly string[] | 'all', at: Date): Promise<number>;
}

const ROW = {
  id: true,
  creatorId: true,
  kind: true,
  at: true,
  readAt: true,
  broadcastId: true,
  conversationId: true,
  creator: { select: { slug: true, page: { select: { name: true } } } },
  topic: { select: { id: true, title: true } },
  post: { select: { id: true, title: true } },
  channel: { select: { id: true, name: true } },
  channelMessage: { select: { id: true, parentId: true } },
  channelMention: {
    select: {
      id: true,
      userId: true,
      author: { select: { displayName: true } },
      message: { select: { asCreator: true, removedAt: true, lockedAt: true } },
    },
  },
  mention: {
    select: {
      id: true,
      userId: true,
      replyId: true,
      author: { select: { displayName: true } },
      topic: { select: { asCreator: true } },
      reply: {
        select: {
          asCreator: true,
          body: true,
          removedAt: true,
          heldAt: true,
          lockedAt: true,
        },
      },
    },
  },
} as const;

export function createBell(client: PrismaClient): Bell {
  return {
    async rowsOf(userId, limit) {
      if (!isUuid(userId)) return [];
      if (!Number.isInteger(limit) || limit < 1 || limit > BELL_READ_MAX) {
        throw new RangeError(`The bell reads 1 to ${BELL_READ_MAX} rows`);
      }
      const order = [{ at: 'desc' as const }, { id: 'desc' as const }];
      const [latest, unread] = await Promise.all([
        client.bellItem.findMany({ where: { userId }, orderBy: order, take: limit, select: ROW }),
        client.bellItem.findMany({
          where: { userId, readAt: null },
          orderBy: order,
          take: BELL_READ_MAX,
          select: ROW,
        }),
      ]);
      const seen = new Set<string>();
      return [...latest, ...unread]
        .filter((row) => (seen.has(row.id) ? false : (seen.add(row.id), true)))
        .sort((a, b) => b.at.getTime() - a.at.getTime() || (a.id < b.id ? 1 : -1))
        .map((row) => ({
          id: row.id,
          creatorId: row.creatorId,
          kind: row.kind,
          at: row.at,
          read: row.readAt !== null,
          page:
            row.creator.page === null
              ? null
              : { address: row.creator.slug, name: row.creator.page.name },
          topic: row.topic,
          mention:
            row.channelMention !== null
              ? {
                  id: row.channelMention.id,
                  userId: row.channelMention.userId,
                  replyId: null,
                  authorName: row.channelMention.author.displayName,
                  asCreator: row.channelMention.message.asCreator,
                  sourceGone:
                    row.channelMention.message.removedAt !== null ||
                    row.channelMention.message.lockedAt !== null,
                }
              : row.mention === null
                ? null
                : {
                    id: row.mention.id,
                    userId: row.mention.userId,
                    replyId: row.mention.replyId,
                    authorName: row.mention.author.displayName,
                    asCreator: row.mention.reply?.asCreator ?? row.mention.topic.asCreator,
                    sourceGone:
                      row.mention.reply !== null &&
                      (row.mention.reply.body === null ||
                        row.mention.reply.removedAt !== null ||
                        row.mention.reply.heldAt !== null ||
                        row.mention.reply.lockedAt !== null),
                  },
          post: row.post,
          broadcastId: row.broadcastId,
          conversationId: row.conversationId,
          channel: row.channel,
          channelThreadId:
            row.channelMessage === null
              ? null
              : row.kind === 'channel_reply'
                ? row.channelMessage.id
                : row.channelMessage.parentId,
          channelMessageId: row.channelMessage?.id ?? null,
        }));
    },

    async markRead(userId, ids, at) {
      if (!isUuid(userId)) return 0;
      const only = ids === 'all' ? {} : { id: { in: ids.filter(isUuid) } };
      if (ids !== 'all' && ids.length === 0) return 0;
      const changed = await client.bellItem.updateMany({
        where: { userId, readAt: null, at: { lte: at }, ...only },
        data: { readAt: at },
      });
      return changed.count;
    },
  };
}
