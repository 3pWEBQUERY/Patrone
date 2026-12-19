import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyBaseLogger } from 'fastify';
import type { ApiConfig } from '@aera/config';
import { viewerFor } from '@aera/access';
import {
  conversationOfFan,
  findMessage,
  isUuid,
  markConversationBellRead,
  markRead,
  messagesOf,
  writeAsFan,
  type Database,
} from '@aera/db';
import {
  MESSAGE_AUTHORS,
  normalizeModerationText,
  reportDueAt,
  REPORT_REASONS,
  reportProblems,
  type Viewer,
} from '@aera/domain';
import type { InboxChanged } from '@aera/email/inbox-events';
import { withinLimit, type Limiter } from '../auth/limiter.js';
import { viewerOf } from '../auth/session.js';
import { ApiError } from '../errors.js';
import {
  amountView,
  CONVERSATIONS_PAGE,
  decodeMessageCursor,
  encodeMessageCursor,
  inboxFailure,
  inboxTermsOf,
  messageText,
  messageView,
  messageViews,
  MESSAGES_PAGE,
} from '../inbox.js';
import type { InboxEvents } from '../inbox-events.js';
import type { InboxJobs } from '../inbox-jobs.js';
import { notFound } from '../page-view.js';
import { cursorQuery, decodeCursor, encodeCursor } from '../posts.js';

/**
 * The inbox as a fan uses it (section 24; PRD D-1, D-2; F-73 points 1, 2,
 * 10): what writing to a page costs, the fan's conversation with it, a free
 * message, the read mark and the fan's conversations at every page. A paid
 * message goes through the checkout (kind `message`).
 *
 * - Who reads a conversation and whether one may write is asked of the one
 *   access check (`conversationAccess`, `writeTerms`); a conversation of a
 *   locked page is gone for the fan, as the page (A-4).
 * - After a message, the open pages hear of it (Redis) and the page's team
 *   gets its e-mail through the worker. Should either fail, the message is
 *   kept and shown all the same; only the word about it is lost.
 * - The fan of a conversation and the page's team report a message, with
 *   its attachment, to the moderation, which sees that message only
 *   (F-73 point 11).
 */

export interface InboxRouteDeps {
  config: ApiConfig;
  db: Database;
  inboxJobs: InboxJobs;
  inboxEvents: InboxEvents;
  limiter: Limiter;
  now: () => Date;
}

const PRIVATE = 'private, no-store';

const creatorParams = z.object({ creatorId: z.string() });

const termsView = z.object({
  /** What writing costs this viewer now; `closed` also where the page sells nothing (F-13). */
  terms: z.enum(['free', 'paid', 'closed']),
  /** The prices of a paid message, by currency; none unless `paid`. */
  prices: z.array(amountView),
  /** Hours the team has to answer a paid message; null unless `paid`. */
  deadlineHours: z.number().int().nullable(),
});

const conversationQuery = z.object({ before: z.string().max(200).optional() });

const conversationView = z.object({
  /** Null before the first message reached the page. */
  conversation: z.object({ id: z.string(), lastMessageAt: z.date() }).nullable(),
  /** Oldest first. */
  messages: z.array(messageView),
  /** Where the older messages start; null when there are none. */
  before: z.string().nullable(),
  /**
   * Paid messages whose payment is not booked yet (F-73 point 2): only the
   * fan sees them, as «Noch nicht bezahlt». On the first page only.
   */
  unpaid: z.array(
    z.object({
      orderId: z.string(),
      body: z.string().nullable(),
      amount: z.number().int(),
      currency: z.string(),
      createdAt: z.date(),
    }),
  ),
});

const writeBody = z.object({ text: z.string().max(10_000) });

const messageParams = creatorParams.extend({ messageId: z.string() });
const reportBody = z.object({
  /** Why it is reported (F-49, point 1). */
  reason: z.enum(REPORT_REASONS),
  description: z.string().max(10_000),
});

const myConversationView = z.object({
  id: z.string(),
  creatorId: z.string(),
  pageName: z.string(),
  /** The address of the page, e.g. mara.aera.ch. */
  pageHost: z.string(),
  lastMessageAt: z.date(),
  lastAuthor: z.enum(MESSAGE_AUTHORS),
  /** The team wrote since the fan last read it. */
  unread: z.boolean(),
  preview: z
    .object({
      author: z.enum(MESSAGE_AUTHORS),
      body: z.string().nullable(),
      createdAt: z.date(),
      paid: z.boolean(),
      locked: z.boolean(),
    })
    .nullable(),
  /** Deadlines of the fan's open paid messages there, soonest first. */
  openDeadlines: z.array(z.date()),
});

/** Says that a conversation changed and queues the e-mail; failures only to the log. */
export async function announce(
  deps: { inboxEvents: InboxEvents; inboxJobs: InboxJobs },
  log: FastifyBaseLogger,
  event: InboxChanged,
  mailTo: 'creator' | 'fan' | null,
): Promise<void> {
  const [said, queued] = await Promise.allSettled([
    deps.inboxEvents.say(event),
    mailTo === null
      ? Promise.resolve()
      : deps.inboxJobs.queueNotify({
          creatorId: event.creatorId,
          conversationId: event.conversationId,
          to: mailTo,
        }),
  ]);
  if (said.status === 'rejected') {
    log.warn(
      { err: said.reason, conversationId: event.conversationId },
      'inbox change not announced; open pages see it when they read again',
    );
  }
  if (queued.status === 'rejected') {
    log.error(
      { err: queued.reason, conversationId: event.conversationId },
      'inbox e-mail not queued; the message is stored',
    );
  }
}

export const inboxRoutes: FastifyPluginAsyncZod<InboxRouteDeps> = async (app, deps) => {
  const { config, db, limiter, now } = deps;
  const tenancy = { kind: 'creator' } as const;

  /** The viewer's own conversation with the page, if the access check lets them read it. */
  async function ownConversation(viewer: Viewer & { kind: 'user' }, creatorId: string) {
    if (!isUuid(creatorId)) throw notFound();
    const tenant = db.forCreator(creatorId);
    const conversation = await conversationOfFan(tenant, viewer.userId);
    if (conversation !== null) {
      const side = await app.access.conversationAccess(viewer, creatorId, conversation.id);
      if (side === null) throw notFound();
      return { tenant, conversation };
    }
    const page = await app.access.pageAccess(viewer, creatorId);
    if (!page.visible) throw notFound();
    return { tenant, conversation: null };
  }

  const userOf = (request: Parameters<typeof viewerOf>[0]) =>
    viewerFor(viewerOf(request)) as Viewer & { kind: 'user' };

  app.get(
    '/v1/creators/:creatorId/inbox/terms',
    {
      config: { auth: 'public', tenancy },
      schema: {
        tags: ['Postfach'],
        summary: 'What writing to the page costs the viewer: free, paid or closed (D-1)',
        params: creatorParams,
        response: { 200: termsView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const { creatorId } = request.params;
      if (!isUuid(creatorId)) throw notFound();
      const viewer = viewerFor(request.viewer);
      const page = await app.access.pageAccess(viewer, creatorId);
      if (!page.visible) throw notFound();
      let terms = await app.access.writeTerms(viewer, creatorId);
      // A page that runs out sells nothing more (F-13), a paid message neither.
      if (terms === 'paid' && page.closing) terms = 'closed';
      if (terms !== 'paid') return { terms, prices: [], deadlineHours: null };
      const { settings } = await inboxTermsOf(db.forCreator(creatorId), config);
      return {
        terms,
        prices: settings.prices.map((price) => ({
          currency: price.currency,
          amount: price.amount,
        })),
        deadlineHours: settings.deadlineHours,
      };
    },
  );

  app.get(
    '/v1/creators/:creatorId/inbox/conversation',
    {
      config: { auth: 'signed_in', tenancy },
      schema: {
        tags: ['Postfach'],
        summary: 'The signed-in fan’s conversation with the page, newest page first',
        params: creatorParams,
        querystring: conversationQuery,
        response: { 200: conversationView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const viewer = userOf(request);
      const { tenant, conversation } = await ownConversation(viewer, request.params.creatorId);
      const before =
        request.query.before === undefined ? null : decodeMessageCursor(request.query.before);
      const rows =
        conversation === null
          ? []
          : await messagesOf(tenant, {
              conversationId: conversation.id,
              before,
              limit: MESSAGES_PAGE + 1,
            });
      const page = rows.slice(0, MESSAGES_PAGE);
      const oldest = page.at(-1);
      const unpaid =
        before !== null
          ? []
          : await tenant.order.findMany({
              where: {
                kind: 'message',
                buyerId: viewer.userId,
                status: { in: ['open', 'processing'] },
              },
              orderBy: { createdAt: 'asc' },
              select: {
                id: true,
                messageBody: true,
                amount: true,
                currency: true,
                createdAt: true,
              },
            });
      return {
        conversation:
          conversation === null
            ? null
            : { id: conversation.id, lastMessageAt: conversation.lastMessageAt },
        messages: (await messageViews(app.access, viewer, tenant, page)).reverse(),
        before:
          rows.length > MESSAGES_PAGE && oldest !== undefined
            ? encodeMessageCursor({ createdAt: oldest.createdAt, id: oldest.id })
            : null,
        unpaid: unpaid.map((order) => ({
          orderId: order.id,
          body: order.messageBody,
          amount: order.amount,
          currency: order.currency.trim(),
          createdAt: order.createdAt,
        })),
      };
    },
  );

  app.post(
    '/v1/creators/:creatorId/inbox/messages',
    {
      config: { auth: 'signed_in', tenancy },
      schema: {
        tags: ['Postfach'],
        summary: 'A free message of the fan to the page (F-73 point 2)',
        params: creatorParams,
        body: writeBody,
        response: { 201: messageView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const viewer = userOf(request);
      const { creatorId } = request.params;
      if (!isUuid(creatorId)) throw notFound();
      const terms = await app.access.writeTerms(viewer, creatorId);
      if (terms === 'closed') {
        // Whether the page is there at all, the fan learns as from the page itself.
        const page = await app.access.pageAccess(viewer, creatorId);
        if (!page.visible) throw notFound();
        throw new ApiError(403, 'inbox_closed', 'You cannot write to this page');
      }
      if (terms === 'paid') {
        throw new ApiError(409, 'payment_required', 'A message to this page is paid');
      }
      const text = messageText(request.body.text);
      const tenant = db.forCreator(creatorId);
      let row;
      try {
        row = await writeAsFan(tenant, { fanId: viewer.userId, body: text, at: now() });
      } catch (error) {
        throw inboxFailure(error);
      }
      await announce(
        deps,
        request.log,
        { creatorId, conversationId: row.conversationId, fanId: viewer.userId },
        'creator',
      );
      const [view] = await messageViews(app.access, viewer, tenant, [row]);
      if (view === undefined) throw new Error('A stored message without its view');
      return reply.code(201).send(view);
    },
  );

  app.post(
    '/v1/creators/:creatorId/inbox/read',
    {
      config: { auth: 'signed_in', tenancy },
      schema: {
        tags: ['Postfach'],
        summary: 'The fan has read the conversation with the page up to now',
        params: creatorParams,
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const viewer = userOf(request);
      const { creatorId } = request.params;
      const { tenant, conversation } = await ownConversation(viewer, creatorId);
      if (conversation === null) throw notFound();
      const at = now();
      const changed = await markRead(tenant, {
        conversationId: conversation.id,
        side: 'fan',
        at,
      });
      await markConversationBellRead(tenant, {
        conversationId: conversation.id,
        userId: viewer.userId,
        at,
      });
      if (changed) {
        await announce(
          deps,
          request.log,
          { creatorId, conversationId: conversation.id, fanId: viewer.userId },
          null,
        );
      }
      return reply.code(204).send();
    },
  );

  app.post(
    '/v1/creators/:creatorId/inbox/messages/:messageId/report',
    {
      config: { auth: 'signed_in', tenancy },
      schema: {
        tags: ['Postfach'],
        summary: 'Reports a message and its attachment to the moderation (F-73 point 11)',
        params: messageParams,
        body: reportBody,
        response: { 201: z.object({ id: z.string(), dueAt: z.date() }) },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const viewer = userOf(request);
      const { creatorId, messageId } = request.params;
      if (!isUuid(creatorId)) throw notFound();
      const message = await findMessage(db.forCreator(creatorId), messageId);
      // Only who reads the conversation: its fan, or the page's team.
      const side =
        message === null
          ? null
          : await app.access.conversationAccess(viewer, creatorId, message.conversationId);
      if (message === null || side === null) throw notFound();
      const [problem] = reportProblems({
        kind: 'report',
        reason: request.body.reason,
        description: request.body.description,
      });
      if (problem !== undefined) throw new ApiError(422, problem, 'Check the report');
      // Against mass reports from one account, as for every report.
      await withinLimit(
        limiter,
        `report:${viewer.userId}`,
        config.moderation.reportsPerUserPerHour,
      );
      const at = now();
      const result = await db.moderation.report({
        target: { type: 'message', creatorId, id: message.id },
        kind: 'report',
        reason: request.body.reason,
        reporterUserId: viewer.userId,
        description: normalizeModerationText(request.body.description),
        now: at,
        dueAt: reportDueAt('report', at, {
          reportHours: config.moderation.reportDueHours,
          spotCheckHours: config.moderation.spotCheckDueHours,
        }),
      });
      switch (result.status) {
        case 'not_found':
          // Locked already, or its page or sender is: nothing left to report.
          throw notFound();
        case 'already_open':
          throw new ApiError(409, 'already_reported', 'Your report on this is still open');
        case 'created':
          return reply.code(201).send({ id: result.id, dueAt: result.dueAt });
      }
    },
  );

  app.get(
    '/v1/me/inbox',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'self' } },
      schema: {
        tags: ['Postfach'],
        summary: 'The signed-in person’s conversations at every page, newest first',
        querystring: cursorQuery,
        response: {
          200: z.object({
            conversations: z.array(myConversationView),
            next: z.string().nullable(),
          }),
        },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const viewer = userOf(request);
      const cursor = request.query.cursor === undefined ? null : decodeCursor(request.query.cursor);
      const rows = await db.inbox.conversationsOfFan(viewer.userId, {
        after: cursor === null ? null : { lastMessageAt: cursor.at, id: cursor.id },
        limit: CONVERSATIONS_PAGE + 1,
      });
      const page = rows.slice(0, CONVERSATIONS_PAGE);
      const shown = await Promise.all(
        page.map(async (row) => {
          // A conversation of a locked page is gone for the fan (A-4).
          const side = await app.access.conversationAccess(viewer, row.creatorId, row.id);
          if (side === null) return null;
          const info = await db.forCreator(row.creatorId).page.findUnique({
            where: { creatorId: row.creatorId },
            select: { name: true, creator: { select: { slug: true } } },
          });
          if (info === null) return null;
          return {
            id: row.id,
            creatorId: row.creatorId,
            pageName: info.name,
            pageHost: `${info.creator.slug}.${config.domain}`,
            lastMessageAt: row.lastMessageAt,
            lastAuthor: row.lastAuthor,
            unread: row.unread,
            preview: row.preview,
            openDeadlines: [...row.openDeadlines],
          };
        }),
      );
      const last = page.at(-1);
      return {
        conversations: shown.flatMap((row) => (row === null ? [] : [row])),
        next:
          rows.length > CONVERSATIONS_PAGE && last !== undefined
            ? encodeCursor({ at: last.lastMessageAt, id: last.id })
            : null,
      };
    },
  );
};
