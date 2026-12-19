import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import type { ApiConfig } from '@aera/config';
import { viewerFor, type AccessResult } from '@aera/access';
import {
  isUuid,
  type BroadcastAttachment,
  type BroadcastRow,
  type Database,
  type PageMessage,
} from '@aera/db';
import {
  BROADCAST_GROUPS,
  BROADCAST_MEMBER_MONTHS,
  BROADCAST_SEGMENTS,
  BROADCAST_TEXT_MAX,
  BROADCAST_TIERS_MAX,
  broadcastAudienceProblem,
  broadcastDayStart,
  broadcastsLeft,
  broadcastTextProblem,
  normalizedBroadcastText,
  postPath,
  type BroadcastAudience,
  type Viewer,
} from '@aera/domain';
import { viewerOf } from '../auth/session.js';
import { ApiError } from '../errors.js';
import { notFound } from '../page-view.js';
import type { PostMailJobs } from '../post-mail-jobs.js';
import { cursorQuery, decodeCursor, encodeCursor } from '../posts.js';

/**
 * Broadcasts of a page, «Rundnachricht» (§31 part 5b; PRD D-5; F-93):
 *
 * - The team writes one under «Community» to the members, some paid tiers
 *   or the followers, narrowed by segment, time as member and purchases
 *   (point 2), and sees beforehand how many it reaches now. Who it reaches
 *   is asked of the one access check, here and in the worker that sends it.
 * - A page sends at most BROADCASTS_PER_DAY a day in Zurich (point 4); a
 *   post sent as a broadcast does not count. The history lists the page's
 *   own broadcasts.
 * - A fan finds what a page sent them in the inbox, under «Von {Seite}»
 *   (point 1): its broadcasts, and the posts it sent them that they could
 *   read. A post's title shows only where the access check still lets them
 *   read it; a locked page (A-4) and its messages are gone for the fan.
 */

export interface BroadcastRouteDeps {
  config: ApiConfig;
  db: Database;
  postMails: PostMailJobs;
  now: () => Date;
}

const PRIVATE = 'private, no-store';

/** Broadcasts in the studio's history, per page. */
export const BROADCAST_HISTORY_PAGE = 20;
/** Pages in «Von {Seite}», and messages of one page per page. */
export const PAGE_SENDERS_MAX = 50;
export const PAGE_MESSAGES_PAGE = 30;

const creatorParams = z.object({ creatorId: z.string() });

const audienceBody = z.object({
  group: z.enum(BROADCAST_GROUPS),
  /** The paid tiers of `tiers`; empty for the other groups. */
  tierIds: z.array(z.string()).max(BROADCAST_TIERS_MAX).default([]),
  segment: z.enum(BROADCAST_SEGMENTS).nullable().default(null),
  /** At least this many months as member: 1, 3, 6 or 12. */
  minMonths: z
    .number()
    .int()
    .refine((value) => (BROADCAST_MEMBER_MONTHS as readonly number[]).includes(value))
    .nullable()
    .default(null),
  /** Only who bought something on the page. */
  bought: z.boolean().default(false),
});

const sendBody = z.object({
  /** Up to 2000 characters, kept trimmed and without control characters. */
  text: z.string().max(BROADCAST_TEXT_MAX * 4),
  audience: audienceBody,
  /** One picture or file of the page's uploads, shown nowhere else (point 1). */
  attachment: z.object({ mediaId: z.string() }).nullable().default(null),
});

const audienceView = z.object({
  group: z.enum(BROADCAST_GROUPS),
  tierIds: z.array(z.string()),
  segment: z.enum(BROADCAST_SEGMENTS).nullable(),
  minMonths: z.number().int().nullable(),
  bought: z.boolean(),
});

const attachmentPurpose = z.enum(['image', 'file']);

const broadcastView = z.object({
  id: z.string(),
  text: z.string(),
  audience: audienceView,
  /** For /v1/creators/:creatorId/media/:mediaId/…: the team sees it. */
  attachment: z
    .object({ mediaId: z.string(), purpose: attachmentPurpose, byteSize: z.number().int() })
    .nullable(),
  /** pending and sending: still going out. */
  state: z.enum(['pending', 'sending', 'sent']),
  sentAt: z.date().nullable(),
  /** Everyone it reached, in the inbox; null until it is out. */
  recipients: z.number().int().nullable(),
  createdAt: z.date(),
});

const todayView = z.object({
  /** How many more the page may send today, and how many a day. */
  left: z.number().int(),
  perDay: z.number().int(),
});

const historyView = z.object({
  broadcasts: z.array(broadcastView),
  next: z.string().nullable(),
  today: todayView,
});

const pageMessageView = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('broadcast'),
    id: z.string(),
    text: z.string(),
    attachment: z
      .object({
        purpose: attachmentPurpose,
        byteSize: z.number().int(),
        /** The fan may open it: they received the broadcast. */
        open: z.boolean(),
        /** For /v1/creators/:creatorId/media/:mediaId/…, only when open. */
        mediaId: z.string().nullable(),
      })
      .nullable(),
    at: z.date(),
    read: z.boolean(),
  }),
  z.object({
    kind: z.literal('post'),
    /** The post's id. */
    id: z.string(),
    /** Null where the fan may no longer read the post. */
    title: z.string().nullable(),
    /** Where the post is on the page, e.g. /beitraege#beitrag-…. */
    path: z.string(),
    at: z.date(),
    read: z.boolean(),
  }),
]);

const pageInfo = {
  creatorId: z.string(),
  pageName: z.string(),
  /** The address of the page, e.g. mara.aera.ch. */
  pageHost: z.string(),
};

const sendersView = z.object({
  pages: z.array(z.object({ ...pageInfo, unread: z.number().int(), last: pageMessageView })),
});

const messagesView = z.object({
  ...pageInfo,
  /** Newest first. */
  messages: z.array(pageMessageView),
  next: z.string().nullable(),
});

function audienceOf(body: z.infer<typeof audienceBody>): BroadcastAudience {
  return {
    group: body.group,
    tierIds: body.tierIds,
    segment: body.segment,
    minMonths: body.minMonths as BroadcastAudience['minMonths'],
    bought: body.bought,
  };
}

function broadcastViewOf(row: BroadcastRow): z.infer<typeof broadcastView> {
  return {
    id: row.id,
    text: row.body,
    audience: { ...row.audience, tierIds: [...row.audience.tierIds] },
    attachment: row.attachment === null ? null : { ...row.attachment },
    state: row.state,
    sentAt: row.sentAt,
    recipients: row.recipients,
    createdAt: row.createdAt,
  };
}

function attachmentFor(attachment: BroadcastAttachment, open: boolean) {
  return {
    purpose: attachment.purpose,
    byteSize: attachment.byteSize,
    open,
    mediaId: open ? attachment.mediaId : null,
  };
}

const unprocessable = (code: string, message: string) => new ApiError(422, code, message);

export const broadcastRoutes: FastifyPluginAsyncZod<BroadcastRouteDeps> = async (app, deps) => {
  const { config, db, postMails, now } = deps;
  const team = { auth: 'signed_in', tenancy: { kind: 'creator' } } as const;
  const self = { auth: 'signed_in', tenancy: { kind: 'self' } } as const;
  const perDay = config.broadcasts.perDay;

  async function teamOf(request: FastifyRequest, creatorId: string): Promise<Viewer> {
    const viewer = viewerFor(viewerOf(request));
    if (!isUuid(creatorId) || (await app.access.actsFor(viewer, creatorId)) === null) {
      throw notFound();
    }
    return viewer;
  }

  /** The conditions, checked against the page's paid tiers (those in the trash too). */
  async function checkedAudience(
    creatorId: string,
    body: z.infer<typeof audienceBody>,
  ): Promise<BroadcastAudience> {
    const audience = audienceOf(body);
    const tiers = await db.forCreator(creatorId).tier.findMany({
      where: { kind: 'paid' },
      select: { id: true },
    });
    const problem = broadcastAudienceProblem(
      audience,
      tiers.map((tier) => tier.id),
    );
    if (problem !== null) throw unprocessable(`broadcast_${problem}`, 'Check the recipients');
    return audience;
  }

  /**
   * The attachment: a ready picture or file of the page that nothing else
   * shows, not a post, a product or a message, nor another broadcast; the
   * database refuses the rest as well.
   */
  async function checkedAttachment(
    creatorId: string,
    attachment: z.infer<typeof sendBody>['attachment'],
  ): Promise<string | null> {
    if (attachment === null) return null;
    const { mediaId } = attachment;
    const unavailable = unprocessable(
      'broadcast_attachment_unavailable',
      'The upload is not ready, or it is shown elsewhere',
    );
    if (!isUuid(mediaId)) throw unavailable;
    const tenant = db.forCreator(creatorId);
    const [media, inPosts, inProducts, inMessages, inBroadcasts] = await Promise.all([
      tenant.media.findFirst({
        where: {
          id: mediaId,
          status: 'ready',
          deletedAt: null,
          purpose: { in: ['image', 'file'] },
        },
        select: { id: true },
      }),
      tenant.postMedia.count({ where: { mediaId } }),
      tenant.productFile.count({ where: { mediaId } }),
      tenant.messageAttachment.count({ where: { mediaId } }),
      tenant.broadcast.count({ where: { mediaId } }),
    ]);
    if (media === null || inPosts + inProducts + inMessages + inBroadcasts > 0) throw unavailable;
    return mediaId;
  }

  async function todayOf(creatorId: string, at: Date): Promise<z.infer<typeof todayView>> {
    const sent = await db.broadcasts.writtenSince(creatorId, broadcastDayStart(at));
    return { left: broadcastsLeft(sent, perDay), perDay };
  }

  // ── The team ─────────────────────────────────────────────────────────

  app.post(
    '/v1/creators/:creatorId/broadcasts/audience',
    {
      config: team,
      schema: {
        tags: ['Studio'],
        summary: 'How many fans a broadcast with these conditions reaches now (F-93 point 2)',
        params: creatorParams,
        body: audienceBody,
        response: { 200: z.object({ count: z.number().int() }) },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const { creatorId } = request.params;
      const viewer = await teamOf(request, creatorId);
      const audience = await checkedAudience(creatorId, request.body);
      return { count: await app.access.countBroadcastAudience(viewer, creatorId, audience) };
    },
  );

  app.post(
    '/v1/creators/:creatorId/broadcasts',
    {
      config: team,
      schema: {
        tags: ['Studio'],
        summary: '«Rundnachricht senden»: to the inbox of whom it reaches, and by e-mail',
        params: creatorParams,
        body: sendBody,
        response: { 201: z.object({ broadcast: broadcastView, today: todayView }) },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const { creatorId } = request.params;
      const viewer = await teamOf(request, creatorId);
      if (viewer.kind !== 'user') throw notFound();
      const textProblem = broadcastTextProblem(request.body.text);
      if (textProblem !== null) {
        throw unprocessable(`broadcast_text_${textProblem}`, 'Check the text');
      }
      const audience = await checkedAudience(creatorId, request.body.audience);
      const mediaId = await checkedAttachment(creatorId, request.body.attachment);
      // A broadcast to nobody would only use up one of the day's.
      const reached = await app.access.countBroadcastAudience(viewer, creatorId, audience);
      if (reached === 0) throw unprocessable('broadcast_nobody', 'Nobody is reached');
      const at = now();
      const written = await db.broadcasts.write(
        {
          creatorId,
          senderId: viewer.userId,
          body: normalizedBroadcastText(request.body.text),
          audience,
          mediaId,
        },
        // Stamped by the same clock as the day it counts in.
        { dayStart: broadcastDayStart(at), perDay, at },
      );
      if (written.kind === 'limit') {
        throw new ApiError(
          429,
          'broadcast_limit',
          `A page sends at most ${perDay} broadcasts a day`,
        );
      }
      if (written.kind === 'attachment_unavailable') {
        throw unprocessable(
          'broadcast_attachment_unavailable',
          'The upload is not ready, or it is shown elsewhere',
        );
      }
      try {
        await postMails.broadcast({ creatorId, broadcastId: written.broadcast.id });
      } catch (error) {
        // Kept all the same: the worker's sweep finds it.
        request.log.warn(
          { err: error, creatorId, broadcastId: written.broadcast.id },
          'broadcast left for the sweep',
        );
      }
      return reply.code(201).send({
        broadcast: broadcastViewOf(written.broadcast),
        today: await todayOf(creatorId, at),
      });
    },
  );

  app.get(
    '/v1/creators/:creatorId/broadcasts',
    {
      config: team,
      schema: {
        tags: ['Studio'],
        summary: 'The page’s broadcasts, newest first, and how many it may still send today',
        params: creatorParams,
        querystring: cursorQuery,
        response: { 200: historyView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const { creatorId } = request.params;
      await teamOf(request, creatorId);
      const cursor = request.query.cursor === undefined ? null : decodeCursor(request.query.cursor);
      const rows = await db.broadcasts.history(creatorId, {
        after: cursor === null ? null : { createdAt: cursor.at, id: cursor.id },
        limit: BROADCAST_HISTORY_PAGE + 1,
      });
      const page = rows.slice(0, BROADCAST_HISTORY_PAGE);
      const last = page.at(-1);
      return {
        broadcasts: page.map(broadcastViewOf),
        next:
          rows.length > BROADCAST_HISTORY_PAGE && last !== undefined
            ? encodeCursor({ at: last.createdAt, id: last.id })
            : null,
        today: await todayOf(creatorId, now()),
      };
    },
  );

  // ── The fan: «Von {Seite}» ──────────────────────────────────────────

  /** Whether the page ever sent the fan anything; else it is not in their inbox. */
  async function sentAnything(userId: string, creatorId: string): Promise<boolean> {
    const first = await db.broadcasts.messages.from(userId, creatorId, { after: null, limit: 1 });
    return first.length > 0;
  }

  /** The page as the fan's inbox names it; null where it is locked or gone (A-4). */
  async function senderPage(viewer: Viewer, creatorId: string) {
    const access = await app.access.pageAccess(viewer, creatorId);
    if (access.locked) return null;
    const info = await db.forCreator(creatorId).page.findUnique({
      where: { creatorId },
      select: { name: true, creator: { select: { slug: true } } },
    });
    if (info === null) return null;
    return { creatorId, pageName: info.name, pageHost: `${info.creator.slug}.${config.domain}` };
  }

  /** The messages as the fan sees them: a post's title only where they may read it. */
  async function messageViews(
    viewer: Viewer,
    creatorId: string,
    messages: readonly PageMessage[],
  ): Promise<z.infer<typeof pageMessageView>[]> {
    const postIds = messages.flatMap((message) => (message.kind === 'post' ? [message.id] : []));
    const withFiles = messages.flatMap((message) =>
      message.kind === 'broadcast' && message.attachment !== null ? [message.id] : [],
    );
    const [allowed, posts, opened] = await Promise.all([
      postIds.length === 0
        ? new Map<string, AccessResult>()
        : app.access.canAccessMany(viewer, creatorId, 'post', postIds),
      postIds.length === 0
        ? []
        : db.forCreator(creatorId).post.findMany({
            where: { id: { in: postIds } },
            select: { id: true, title: true },
          }),
      withFiles.length === 0
        ? new Map<string, AccessResult>()
        : app.access.canAccessMany(viewer, creatorId, 'broadcast', withFiles),
    ]);
    const titles = new Map(posts.map((post) => [post.id, post.title]));
    return messages.map((message) =>
      message.kind === 'broadcast'
        ? {
            kind: 'broadcast' as const,
            id: message.id,
            text: message.body,
            attachment:
              message.attachment === null
                ? null
                : attachmentFor(message.attachment, opened.get(message.id)?.allowed === true),
            at: message.at,
            read: message.readAt !== null,
          }
        : {
            kind: 'post' as const,
            id: message.id,
            title:
              allowed.get(message.id)?.allowed === true ? (titles.get(message.id) ?? null) : null,
            path: postPath(message.id),
            at: message.at,
            read: message.readAt !== null,
          },
    );
  }

  const userOf = (request: FastifyRequest) =>
    viewerFor(viewerOf(request)) as Viewer & { kind: 'user' };

  app.get(
    '/v1/me/page-messages',
    {
      config: self,
      schema: {
        tags: ['Postfach'],
        summary: '«Von {Seite}»: the pages that sent the signed-in fan something, newest first',
        response: { 200: sendersView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const viewer = userOf(request);
      const senders = await db.broadcasts.messages.senders(viewer.userId, PAGE_SENDERS_MAX);
      const pages = await Promise.all(
        senders.map(async (sender) => {
          const page = await senderPage(viewer, sender.creatorId);
          if (page === null) return [];
          const [last] = await messageViews(viewer, sender.creatorId, [sender.last]);
          return last === undefined ? [] : [{ ...page, unread: sender.unread, last }];
        }),
      );
      return { pages: pages.flat() };
    },
  );

  app.get(
    '/v1/me/page-messages/:creatorId',
    {
      config: self,
      schema: {
        tags: ['Postfach'],
        summary: 'What one page sent the signed-in fan, newest first',
        params: creatorParams,
        querystring: cursorQuery,
        response: { 200: messagesView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const viewer = userOf(request);
      const { creatorId } = request.params;
      if (!isUuid(creatorId)) throw notFound();
      const page = await senderPage(viewer, creatorId);
      if (page === null || !(await sentAnything(viewer.userId, creatorId))) throw notFound();
      const cursor = request.query.cursor === undefined ? null : decodeCursor(request.query.cursor);
      const rows = await db.broadcasts.messages.from(viewer.userId, creatorId, {
        after: cursor,
        limit: PAGE_MESSAGES_PAGE + 1,
      });
      const shown = rows.slice(0, PAGE_MESSAGES_PAGE);
      const last = shown.at(-1);
      return {
        ...page,
        messages: await messageViews(viewer, creatorId, shown),
        next:
          rows.length > PAGE_MESSAGES_PAGE && last !== undefined
            ? encodeCursor({ at: last.at, id: last.id })
            : null,
      };
    },
  );

  app.post(
    '/v1/me/page-messages/:creatorId/read',
    {
      config: self,
      schema: {
        tags: ['Postfach'],
        summary: 'The fan has read what the page sent them up to now',
        params: creatorParams,
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const viewer = userOf(request);
      const { creatorId } = request.params;
      if (
        !isUuid(creatorId) ||
        (await senderPage(viewer, creatorId)) === null ||
        !(await sentAnything(viewer.userId, creatorId))
      ) {
        throw notFound();
      }
      await db.broadcasts.messages.markRead(viewer.userId, creatorId, now());
      return reply.code(204).send();
    },
  );
};
