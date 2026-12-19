import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { BELL_READ_MAX, type BellRow, type Database } from '@aera/db';
import { type Viewer } from '@aera/domain';
import { viewerFor } from '@aera/access';
import { viewerOf } from '../auth/session.js';

/**
 * The bell in the header (F-96 point 2): answers in followed topics,
 * mentions, new posts, broadcasts and answers in the inbox, newest first.
 *
 * - Rows are written when something becomes readable for the person
 *   (packages/db/src/bell.ts). Whether they may still read it is asked again
 *   here, through the one access check: a topic or post they lost, a page
 *   that is locked or a conversation that is gone drops out of the list and
 *   out of the count.
 * - A mention in an answer that was removed, deleted, held or locked
 *   since drops out as well, and so does one in a channel message that was
 *   deleted since.
 * - Channels (F-98): mentions and answers in threads the person wrote in.
 *   Whether they may still read the channel is asked through channelRights.
 */

export interface BellRouteDeps {
  db: Database;
  now: () => Date;
}

const SELF = { auth: 'signed_in', tenancy: { kind: 'self' } } as const;
const PRIVATE = 'private, no-store';

/** How many read rows the list shows below the unread ones. */
export const BELL_LIST = 20;

const bellItem = z.object({
  id: z.uuid(),
  kind: z.enum([
    'forum_reply',
    'forum_mention',
    'new_post',
    'broadcast',
    'inbox_answer',
    'channel_mention',
    'channel_reply',
  ]),
  at: z.date(),
  read: z.boolean(),
  creatorId: z.uuid(),
  /** The page's address (its slug) and name. */
  page: z.object({ address: z.string(), name: z.string() }),
  /** The topic, for answers and mentions; its title is null for no title. */
  topic: z.object({ id: z.uuid(), title: z.string().nullable() }).nullable(),
  /** For answers in a followed topic: how many the person has not seen. */
  newReplies: z.number().int().min(0).nullable(),
  /** For mentions: who wrote; the page's name where they wrote for it. */
  mention: z
    .object({
      authorName: z.string().nullable(),
      asCreator: z.boolean(),
      /** Whether the team is named, not the person. */
      team: z.boolean(),
      replyId: z.uuid().nullable(),
    })
    .nullable(),
  post: z.object({ id: z.uuid(), title: z.string() }).nullable(),
  /** For channels: the channel, and the thread to open (null for the channel itself). */
  channel: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  threadId: z.uuid().nullable(),
});

const bellView = z.object({
  /** Unread rows the person may still read; at most BELL_READ_MAX. */
  unread: z.number().int().min(0),
  items: z.array(bellItem),
});

const readBody = z.union([
  z.object({ all: z.literal(true) }),
  z.object({ ids: z.array(z.uuid()).min(1).max(BELL_READ_MAX) }),
]);

export const bellRoutes: FastifyPluginAsyncZod<BellRouteDeps> = async (app, deps) => {
  const { db, now } = deps;

  const userOf = (request: Parameters<typeof viewerOf>[0]) =>
    viewerFor(viewerOf(request)) as Viewer & { kind: 'user' };

  /** The rows of one page the person may still read, with what they need. */
  async function shownOf(viewer: Viewer & { kind: 'user' }, creatorId: string, rows: BellRow[]) {
    const page = await app.access.pageAccess(viewer, creatorId);
    if (!page.visible) return [];
    const topicIds = [
      ...new Set(rows.flatMap((row) => (row.topic === null ? [] : [row.topic.id]))),
    ];
    const postIds = [...new Set(rows.flatMap((row) => (row.post === null ? [] : [row.post.id])))];
    const [topics, posts] = await Promise.all([
      topicIds.length === 0
        ? new Map()
        : app.access.canAccessMany(viewer, creatorId, 'forum_topic', topicIds),
      postIds.length === 0
        ? new Map()
        : app.access.canAccessMany(viewer, creatorId, 'post', postIds),
    ]);
    const channelIds = [
      ...new Set(rows.flatMap((row) => (row.channel === null ? [] : [row.channel.id]))),
    ];
    const channels =
      channelIds.length === 0
        ? new Map()
        : await app.access.channelRights(viewer, creatorId, channelIds);
    const readable = (row: BellRow) =>
      row.channel !== null && channels.get(row.channel.id)?.read.allowed === true;
    const conversations = new Map<string, boolean>();
    for (const row of rows) {
      if (row.conversationId === null || conversations.has(row.conversationId)) continue;
      const side = await app.access.conversationAccess(viewer, creatorId, row.conversationId);
      conversations.set(row.conversationId, side !== null);
    }
    const kept = rows.filter((row) => {
      if (row.page === null) return false;
      switch (row.kind) {
        case 'forum_reply':
          return row.topic !== null && topics.get(row.topic.id)?.allowed === true;
        case 'forum_mention':
          return (
            row.topic !== null &&
            topics.get(row.topic.id)?.allowed === true &&
            row.mention !== null &&
            !row.mention.sourceGone
          );
        case 'new_post':
          return row.post !== null && posts.get(row.post.id)?.allowed === true;
        case 'broadcast':
          return row.broadcastId !== null;
        case 'inbox_answer':
          return row.conversationId !== null && conversations.get(row.conversationId) === true;
        case 'channel_mention':
          return readable(row) && row.mention !== null && !row.mention.sourceGone;
        case 'channel_reply':
          return readable(row) && row.channelThreadId !== null;
      }
    });
    const followed = kept.flatMap((row) =>
      row.kind === 'forum_reply' && row.topic !== null ? [row.topic.id] : [],
    );
    const counts = await newRepliesOf(viewer.userId, creatorId, followed);
    return kept.flatMap((row) => {
      if (row.page === null) return [];
      return [
        {
          id: row.id,
          kind: row.kind,
          at: row.at,
          read: row.read,
          creatorId: row.creatorId,
          page: row.page,
          topic: row.topic,
          newReplies:
            row.kind === 'forum_reply' && row.topic !== null
              ? (counts.get(row.topic.id) ?? 0)
              : null,
          mention:
            row.mention === null
              ? null
              : {
                  authorName: row.mention.asCreator ? null : row.mention.authorName,
                  asCreator: row.mention.asCreator,
                  team: row.mention.userId === null,
                  replyId: row.mention.replyId,
                },
          post: row.post,
          channel: row.channel,
          threadId: row.channel === null ? null : row.channelThreadId,
        },
      ];
    });
  }

  /** Answers the person has not seen in topics they follow (FO-12). */
  async function newRepliesOf(
    userId: string,
    creatorId: string,
    topicIds: readonly string[],
  ): Promise<ReadonlyMap<string, number>> {
    if (topicIds.length === 0) return new Map();
    const tenant = db.forCreator(creatorId);
    const follows = await tenant.forumTopicFollow.findMany({
      where: { userId, following: true, topicId: { in: [...topicIds] } },
      select: { topicId: true, seenAt: true },
    });
    if (follows.length === 0) return new Map();
    const counts = await tenant.forumReply.groupBy({
      by: ['topicId'],
      where: {
        removedAt: null,
        lockedAt: null,
        heldAt: null,
        authorId: { not: userId },
        OR: follows.map((follow) => ({
          topicId: follow.topicId,
          createdAt: { gt: follow.seenAt },
        })),
      },
      _count: { _all: true },
    });
    return new Map(counts.map((count) => [count.topicId, count._count._all]));
  }

  app.get(
    '/v1/me/bell',
    {
      config: SELF,
      schema: {
        tags: ['Konto'],
        summary: 'The bell: what is new for the signed-in person, newest first (F-96 point 2)',
        response: { 200: bellView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const viewer = userOf(request);
      const rows = await db.bell.rowsOf(viewer.userId, BELL_LIST);
      const byPage = new Map<string, BellRow[]>();
      for (const row of rows)
        byPage.set(row.creatorId, [...(byPage.get(row.creatorId) ?? []), row]);
      const shown = (
        await Promise.all(
          [...byPage].map(([creatorId, ofPage]) => shownOf(viewer, creatorId, ofPage)),
        )
      )
        .flat()
        .sort((a, b) => b.at.getTime() - a.at.getTime() || (a.id < b.id ? 1 : -1));
      const unread = shown.filter((item) => !item.read);
      // The unread ones first come in full; read ones fill the list up.
      const read = shown
        .filter((item) => item.read)
        .slice(0, Math.max(0, BELL_LIST - unread.length));
      const items = [...unread, ...read].sort(
        (a, b) => b.at.getTime() - a.at.getTime() || (a.id < b.id ? 1 : -1),
      );
      return { unread: unread.length, items };
    },
  );

  app.post(
    '/v1/me/bell/read',
    {
      config: SELF,
      schema: {
        tags: ['Konto'],
        summary: 'Marks rows of the bell read: the named ones, or all (F-96 point 2)',
        body: readBody,
        response: { 204: z.null().describe('No content') },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const viewer = userOf(request);
      const body = request.body;
      await db.bell.markRead(viewer.userId, 'all' in body ? 'all' : body.ids, now());
      return reply.code(204).send(null);
    },
  );
};
