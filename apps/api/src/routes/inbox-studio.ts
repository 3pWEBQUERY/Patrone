import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import type { ApiConfig } from '@aera/config';
import { viewerFor } from '@aera/access';
import {
  answerConversation,
  blockFan,
  conversationOfFan,
  DbRuleViolation,
  deleteReplyTemplate,
  findConversation,
  inboxPage,
  InboxError,
  isUuid,
  markRead,
  messagesOf,
  ringForInboxAnswer,
  openPaidMessages,
  replyTemplatesOf,
  saveInboxSettings,
  saveReplyTemplate,
  unblockFan,
  type Database,
  type ReplyTemplateRow,
  type TenantDb,
  type WantedPrice,
} from '@aera/db';
import {
  deadlineChoices,
  INBOX_FILTERS,
  INBOX_WRITERS,
  isAreaOpen,
  isDeadlineChoice,
  MESSAGE_AUTHORS,
  normalizedMessageText,
  normalizedTemplateName,
  QUICK_REPLIES_MAX,
  templateProblem,
  TEMPLATES_MAX,
  type Viewer,
} from '@aera/domain';
import { TEAM_NOTIFICATION_KINDS } from '@aera/email/unsubscribe';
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
import { creatorIsMinor } from '../launch.js';
import { checkSalePrices, salePrices } from '../offers.js';
import { notFound } from '../page-view.js';
import { decodeCursor, encodeCursor } from '../posts.js';
import { convertedView, memberRevenueOf } from '../income.js';
import { memberView, memberViewOf, studioAreas, tierNames } from '../studio.js';
import { announce } from './inbox.js';

/**
 * The inbox as the page's team uses it (section 24; PRD D-1 to D-4; F-73):
 * the conversations with their filters, a conversation and the answer to
 * it, with a free or paid attachment, the settings, the team member's own
 * e-mails, templates and quick replies, and blocking a fan.
 *
 * - Only the team gets here (`actsFor`); for anyone else the page's inbox
 *   is not there (404), as every route of the studio.
 * - Switching the inbox off hides it and deletes nothing (SN-3): the team
 *   still reads, but answers only while it is on. Under 18 it cannot be on
 *   (F-73), nor can its settings be saved.
 * - An answer answers every paid message of the fan still open and in time,
 *   and plans the creator's share of each for transfer (`answerConversation`).
 * - A paid attachment is sold only where the page sells: not while it runs
 *   out (F-13), nor while it is offline.
 */

export interface InboxStudioRouteDeps {
  config: ApiConfig;
  db: Database;
  inboxJobs: InboxJobs;
  inboxEvents: InboxEvents;
  now: () => Date;
}

const PRIVATE = 'private, no-store';

const creatorParams = z.object({ creatorId: z.string() });
const conversationParams = creatorParams.extend({ conversationId: z.string() });
const templateParams = creatorParams.extend({ templateId: z.string() });
const fanParams = creatorParams.extend({ fanId: z.string() });

const unprocessable = (code: string, message: string) => new ApiError(422, code, message);
const closed = () => new ApiError(403, 'inbox_closed', 'The inbox of this page is not on');

const inboxQuery = z.object({
  filter: z.enum(INBOX_FILTERS).default('all'),
  cursor: z.string().max(200).optional(),
});

const openView = z.object({
  /** Paid messages still open and in time (the task on «Start»). */
  count: z.number().int(),
  nextDeadline: z.date().nullable(),
});

const entryView = z.object({
  id: z.string(),
  fanId: z.string(),
  /** Null once the account is deleted. */
  fanEmail: z.string().nullable(),
  /** The display name the fan chose (F-46), named first as in the member list; null until then. */
  fanName: z.string().nullable(),
  blocked: z.boolean(),
  lastMessageAt: z.date(),
  lastAuthor: z.enum(MESSAGE_AUTHORS),
  /** The fan wrote since the team last read it. */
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
  hasPaid: z.boolean(),
  /** Deadlines of its open paid messages, soonest first. */
  openDeadlines: z.array(z.date()),
  /** The same messages with what each cost (images of 16.12.2026: «Bezahlt CHF 5.00»). */
  openPaid: z.array(
    z.object({ deadlineAt: z.date(), amount: z.number().int(), currency: z.string() }),
  ),
});

/**
 * The fan beside the conversation (images of 16.12.2026): the membership
 * with the team's note, if there is one, and what the fan paid the page.
 */
const conversationFanView = z.object({
  member: memberView.nullable(),
  /** All the fan paid this page, net of refunds, in its main currency. */
  revenue: convertedView,
  /** Posts and products bought one by one. */
  purchases: z.number().int(),
  /** Paid messages. */
  messages: z.number().int(),
});

const conversationQuery = z.object({ before: z.string().max(200).optional() });

const teamConversationView = z.object({
  conversation: z.object({
    id: z.string(),
    fanId: z.string(),
    fanEmail: z.string().nullable(),
    fanName: z.string().nullable(),
    blocked: z.boolean(),
    lastMessageAt: z.date(),
  }),
  /** Oldest first. */
  messages: z.array(messageView),
  /** Where the older messages start; null when there are none. */
  before: z.string().nullable(),
  /** The team can answer now: the inbox is on and the page not locked. */
  canAnswer: z.boolean(),
  fan: conversationFanView,
});

const answerBody = z.object({
  text: z.string().max(10_000),
  /** An upload of the creator's; `prices` empty for a free one (F-73 point 6). */
  attachment: z.object({ mediaId: z.string(), prices: salePrices }).nullable().default(null),
});

const settingsBody = z.object({
  writers: z.enum(INBOX_WRITERS),
  deadlineHours: z.number().int(),
  prices: salePrices,
});

const emailsView = z.object({
  /** A new paid message and the reminder before its deadline. */
  paid: z.boolean(),
  /** New free messages, at most one e-mail per conversation and interval. */
  free: z.boolean(),
});

const settingsView = z.object({
  /** The inbox can be switched on here (not under 18). */
  open: z.boolean(),
  /** The inbox is switched on. */
  on: z.boolean(),
  /** False until the creator saved them: the start values of the configuration (F-11). */
  saved: z.boolean(),
  writers: z.enum(INBOX_WRITERS),
  deadlineHours: z.number().int(),
  /** The deadlines that can be chosen, in hours. */
  deadlineChoices: z.array(z.number().int()),
  prices: z.array(amountView.extend({ converted: z.boolean() })),
  mainCurrency: z.string(),
  /** The signed-in team member's own e-mails about the inbox. */
  emails: emailsView,
});

const emailBody = z.object({ kind: z.enum(TEAM_NOTIFICATION_KINDS), email: z.boolean() });

const templateBody = z.object({
  name: z.string().max(1000),
  text: z.string().max(10_000),
  /** 1 to 3 for a quick reply; null for none. */
  quickSlot: z.number().int().min(1).max(QUICK_REPLIES_MAX).nullable(),
});

const templateView = z.object({
  id: z.string(),
  name: z.string(),
  text: z.string(),
  quickSlot: z.number().int().nullable(),
  updatedAt: z.date(),
});

const templatesView = z.object({
  templates: z.array(templateView),
  max: z.number().int(),
  quickRepliesMax: z.number().int(),
});

function templateViewOf(row: ReplyTemplateRow): z.infer<typeof templateView> {
  return {
    id: row.id,
    name: row.name,
    text: row.body,
    quickSlot: row.quickSlot,
    updatedAt: row.updatedAt,
  };
}

/** A template as it is kept, or 422. */
function checkedTemplate(body: z.infer<typeof templateBody>) {
  const problem = templateProblem({ name: body.name, text: body.text });
  if (problem !== null) throw unprocessable(`template_${problem}`, 'The template is not valid');
  return {
    name: normalizedTemplateName(body.name),
    body: normalizedMessageText(body.text),
    quickSlot: body.quickSlot,
  };
}

const templatesFull = () =>
  new ApiError(409, 'templates_full', `At most ${TEMPLATES_MAX} templates`);

export const inboxStudioRoutes: FastifyPluginAsyncZod<InboxStudioRouteDeps> = async (app, deps) => {
  const { config, db, now } = deps;
  const team = { auth: 'signed_in', tenancy: { kind: 'creator' } } as const;
  const bounds = {
    minHours: config.paidMessage.minDeadlineHours,
    maxHours: config.paidMessage.maxDeadlineHours,
  };

  async function teamOf(
    request: FastifyRequest,
    creatorId: string,
  ): Promise<{ tenant: TenantDb; requester: Viewer; userId: string }> {
    const signedIn = viewerOf(request);
    const requester = viewerFor(signedIn);
    const role = await app.access.actsFor(requester, creatorId);
    if (role === null) throw notFound();
    return { tenant: db.forCreator(creatorId), requester, userId: signedIn.user.id };
  }

  /** The conversation, if the one access check lets the team read it. */
  async function teamConversation(requester: Viewer, tenant: TenantDb, conversationId: string) {
    const side = await app.access.conversationAccess(requester, tenant.creatorId, conversationId);
    if (side === null || side.side !== 'team') throw notFound();
    const conversation = await findConversation(tenant, conversationId);
    if (conversation === null) throw notFound();
    return conversation;
  }

  /** Whether the inbox is open (not under 18) and switched on. */
  async function inboxState(tenant: TenantDb) {
    const minor = await creatorIsMinor(db, tenant.creatorId, now());
    const areas = await studioAreas(tenant, minor);
    return { open: isAreaOpen('inbox', { minor }), on: areas.on.includes('inbox') };
  }

  /** The team answers while the inbox is on and the page is not locked (A-4). */
  async function canAnswer(requester: Viewer, tenant: TenantDb): Promise<boolean> {
    const [state, page] = await Promise.all([
      inboxState(tenant),
      app.access.pageAccess(requester, tenant.creatorId),
    ]);
    return state.on && !page.locked;
  }

  async function fanFacts(tenant: TenantDb, fanId: string) {
    const [fan, blocks] = await Promise.all([
      tenant.conversation.findFirst({
        where: { fanId },
        select: { fan: { select: { email: true, displayName: true, anonymizedAt: true } } },
      }),
      tenant.inboxBlock.count({ where: { userId: fanId } }),
    ]);
    return {
      fanEmail: fan === null || fan.fan.anonymizedAt !== null ? null : fan.fan.email,
      fanName: fan === null || fan.fan.anonymizedAt !== null ? null : fan.fan.displayName,
      blocked: blocks > 0,
    };
  }

  /** The fan beside a conversation: the membership, if any, and what they paid. */
  async function fanBeside(
    requester: Viewer,
    tenant: TenantDb,
    fanId: string,
  ): Promise<z.infer<typeof conversationFanView>> {
    const [member, revenue, counts] = await Promise.all([
      app.access.memberOf(requester, tenant.creatorId, fanId),
      memberRevenueOf(db, tenant, [fanId]),
      db.income.fanCounts(tenant.creatorId, [fanId]),
    ]);
    const paid = revenue.get(fanId);
    if (paid === undefined) throw new Error('The revenue of the fan is missing');
    const [own] = counts;
    let shown: z.infer<typeof memberView> | null = null;
    if (member !== null) {
      const [names, origins] = await Promise.all([
        tierNames(tenant, [member.tierId]),
        db.origins.ofMembers(tenant.creatorId, [fanId]),
      ]);
      shown = memberViewOf(member, names, origins);
    }
    return {
      member: shown,
      revenue: paid,
      purchases: own?.purchases ?? 0,
      messages: own?.messages ?? 0,
    };
  }

  async function emailOn(userId: string, creatorId: string) {
    const prefs = await db.forCreator(creatorId).notificationPref.findMany({
      where: { userId, kind: { in: [...TEAM_NOTIFICATION_KINDS] } },
      select: { kind: true, email: true },
    });
    const of = (kind: (typeof TEAM_NOTIFICATION_KINDS)[number]) =>
      prefs.find((pref) => pref.kind === kind)?.email ?? true;
    return { paid: of('inbox_paid'), free: of('inbox_free') };
  }

  async function mainCurrency(tenant: TenantDb): Promise<string> {
    const creator = await tenant.creator.findUniqueOrThrow({
      where: { id: tenant.creatorId },
      select: { currency: true },
    });
    return creator.currency.trim();
  }

  async function settingsOf(tenant: TenantDb, userId: string) {
    const [terms, state, emails, main] = await Promise.all([
      inboxTermsOf(tenant, config),
      inboxState(tenant),
      emailOn(userId, tenant.creatorId),
      mainCurrency(tenant),
    ]);
    return {
      open: state.open,
      on: state.on,
      saved: terms.saved,
      writers: terms.settings.writers,
      deadlineHours: terms.settings.deadlineHours,
      deadlineChoices: deadlineChoices(bounds),
      prices: terms.settings.prices.map((price) => ({
        currency: price.currency,
        amount: price.amount,
        converted: price.converted,
      })),
      mainCurrency: main,
      emails,
    };
  }

  /**
   * The attachment of an answer: a ready picture, video, audio or file of
   * the creator's, shown nowhere else (F-73 point 6), and its prices. A
   * paid one only where the page sells.
   */
  async function checkedAttachment(
    requester: Viewer,
    tenant: TenantDb,
    attachment: z.infer<typeof answerBody>['attachment'],
  ): Promise<{ mediaId: string; prices: WantedPrice[] } | null> {
    if (attachment === null) return null;
    const { mediaId } = attachment;
    if (!isUuid(mediaId)) throw unprocessable('attachment_unavailable', 'No such upload');
    const [media, inPosts, inProducts, inMessages, inBroadcasts] = await Promise.all([
      tenant.media.findFirst({
        where: {
          id: mediaId,
          status: 'ready',
          purpose: { in: ['image', 'video', 'audio', 'file'] },
        },
        select: { id: true },
      }),
      tenant.postMedia.count({ where: { mediaId } }),
      tenant.productFile.count({ where: { mediaId } }),
      tenant.messageAttachment.count({ where: { mediaId } }),
      tenant.broadcast.count({ where: { mediaId } }),
    ]);
    if (media === null || inPosts > 0 || inProducts > 0 || inBroadcasts > 0) {
      throw unprocessable(
        'attachment_unavailable',
        'The upload is not ready, or it is shown elsewhere',
      );
    }
    if (inMessages > 0) throw inboxFailure(new InboxError('attachment_used', 'Attached already'));
    if (attachment.prices.length === 0) return { mediaId, prices: [] };
    const page = await app.access.pageAccess(requester, tenant.creatorId);
    if (page.closing) {
      throw new ApiError(409, 'page_closing', 'The page goes offline and sells nothing more');
    }
    const published = await tenant.page.findUnique({
      where: { creatorId: tenant.creatorId },
      select: { publishedAt: true },
    });
    if (published === null || published.publishedAt === null) {
      throw new ApiError(409, 'page_draft', 'The page is not live and sells nothing');
    }
    const main = await mainCurrency(tenant);
    return {
      mediaId,
      prices: checkSalePrices('fixed', attachment.prices, main, config.currencies),
    };
  }

  app.get(
    '/v1/creators/:creatorId/inbox',
    {
      config: team,
      schema: {
        tags: ['Postfach'],
        summary: 'The team’s conversations, newest first, with a filter (D-4, F-73 point 7)',
        params: creatorParams,
        querystring: inboxQuery,
        response: {
          200: z.object({
            conversations: z.array(entryView),
            next: z.string().nullable(),
            open: openView,
          }),
        },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const { tenant } = await teamOf(request, request.params.creatorId);
      const at = now();
      const cursor = request.query.cursor === undefined ? null : decodeCursor(request.query.cursor);
      const [rows, open] = await Promise.all([
        inboxPage(tenant, {
          filter: request.query.filter,
          now: at,
          after: cursor === null ? null : { lastMessageAt: cursor.at, id: cursor.id },
          limit: CONVERSATIONS_PAGE + 1,
        }),
        openPaidMessages(tenant, at),
      ]);
      const page = rows.slice(0, CONVERSATIONS_PAGE);
      const last = page.at(-1);
      return {
        conversations: page.map((row) => ({
          id: row.id,
          fanId: row.fanId,
          fanEmail: row.fanEmail,
          fanName: row.fanName,
          blocked: row.blocked,
          lastMessageAt: row.lastMessageAt,
          lastAuthor: row.lastAuthor,
          unread:
            row.lastAuthor === 'fan' &&
            (row.creatorReadAt === null || row.creatorReadAt < row.lastMessageAt),
          preview: row.preview,
          hasPaid: row.hasPaid,
          openDeadlines: [...row.openDeadlines],
          openPaid: row.openPaid.map((paid) => ({ ...paid })),
        })),
        next:
          rows.length > CONVERSATIONS_PAGE && last !== undefined
            ? encodeCursor({ at: last.lastMessageAt, id: last.id })
            : null,
        open: { count: open.count, nextDeadline: open.nextDeadline },
      };
    },
  );

  app.get(
    '/v1/creators/:creatorId/inbox/conversations/:conversationId',
    {
      config: team,
      schema: {
        tags: ['Postfach'],
        summary: 'A conversation of the page, newest page first',
        params: conversationParams,
        querystring: conversationQuery,
        response: { 200: teamConversationView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const { tenant, requester } = await teamOf(request, request.params.creatorId);
      const conversation = await teamConversation(requester, tenant, request.params.conversationId);
      const before =
        request.query.before === undefined ? null : decodeMessageCursor(request.query.before);
      const [rows, facts, answer, fan] = await Promise.all([
        messagesOf(tenant, { conversationId: conversation.id, before, limit: MESSAGES_PAGE + 1 }),
        fanFacts(tenant, conversation.fanId),
        canAnswer(requester, tenant),
        fanBeside(requester, tenant, conversation.fanId),
      ]);
      const page = rows.slice(0, MESSAGES_PAGE);
      const oldest = page.at(-1);
      return {
        conversation: {
          id: conversation.id,
          fanId: conversation.fanId,
          fanEmail: facts.fanEmail,
          fanName: facts.fanName,
          blocked: facts.blocked,
          lastMessageAt: conversation.lastMessageAt,
        },
        messages: (await messageViews(app.access, requester, tenant, page)).reverse(),
        before:
          rows.length > MESSAGES_PAGE && oldest !== undefined
            ? encodeMessageCursor({ createdAt: oldest.createdAt, id: oldest.id })
            : null,
        canAnswer: answer,
        fan,
      };
    },
  );

  app.post(
    '/v1/creators/:creatorId/inbox/conversations/:conversationId/messages',
    {
      config: team,
      schema: {
        tags: ['Postfach'],
        summary: 'The team answers, with a free or paid attachment (F-73 points 4 and 6)',
        params: conversationParams,
        body: answerBody,
        response: { 201: messageView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const { creatorId } = request.params;
      const { tenant, requester, userId } = await teamOf(request, creatorId);
      const conversation = await teamConversation(requester, tenant, request.params.conversationId);
      if (!(await canAnswer(requester, tenant))) throw closed();
      const text = messageText(request.body.text);
      const attachment = await checkedAttachment(requester, tenant, request.body.attachment);
      const at = now();
      let result;
      try {
        result = await answerConversation(tenant, {
          conversationId: conversation.id,
          senderId: userId,
          body: text,
          at,
          attachment,
          timing: {
            delayDays: config.newCreatorTransferDelayDays,
            newCreatorDays: config.newCreatorPeriodDays,
          },
        });
      } catch (error) {
        throw inboxFailure(error);
      }
      // Who answers has read what came before.
      await markRead(tenant, { conversationId: conversation.id, side: 'creator', at });
      // The fan's bell shows the answer (F-96 point 2).
      await ringForInboxAnswer(tenant, {
        creatorId,
        conversationId: conversation.id,
        fanId: conversation.fanId,
        at,
      });
      await announce(
        deps,
        request.log,
        { creatorId, conversationId: conversation.id, fanId: conversation.fanId },
        'fan',
      );
      const [view] = await messageViews(app.access, requester, tenant, [result.message]);
      if (view === undefined) throw new Error('A stored message without its view');
      return reply.code(201).send(view);
    },
  );

  app.post(
    '/v1/creators/:creatorId/inbox/conversations/:conversationId/read',
    {
      config: team,
      schema: {
        tags: ['Postfach'],
        summary: 'The team has read the conversation up to now',
        params: conversationParams,
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const { creatorId } = request.params;
      const { tenant, requester } = await teamOf(request, creatorId);
      const conversation = await teamConversation(requester, tenant, request.params.conversationId);
      const changed = await markRead(tenant, {
        conversationId: conversation.id,
        side: 'creator',
        at: now(),
      });
      if (changed) {
        await announce(
          deps,
          request.log,
          { creatorId, conversationId: conversation.id, fanId: conversation.fanId },
          null,
        );
      }
      return reply.code(204).send();
    },
  );

  app.get(
    '/v1/creators/:creatorId/inbox/settings',
    {
      config: team,
      schema: {
        tags: ['Postfach'],
        summary: 'Who may write, the price and deadline of a paid message, own e-mails',
        params: creatorParams,
        response: { 200: settingsView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const { tenant, userId } = await teamOf(request, request.params.creatorId);
      return settingsOf(tenant, userId);
    },
  );

  app.put(
    '/v1/creators/:creatorId/inbox/settings',
    {
      config: team,
      schema: {
        tags: ['Postfach'],
        summary: 'Saves who may write, the deadline and the prices (F-73 points 1 and 3)',
        params: creatorParams,
        body: settingsBody,
        response: { 200: settingsView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const { tenant, userId } = await teamOf(request, request.params.creatorId);
      const [state, main] = await Promise.all([inboxState(tenant), mainCurrency(tenant)]);
      if (!state.open) throw closed();
      const { body } = request;
      if (!isDeadlineChoice(body.deadlineHours, bounds)) {
        throw unprocessable('deadline_invalid', 'The deadline is whole days within the bounds');
      }
      const prices = checkSalePrices('fixed', body.prices, main, config.currencies);
      try {
        await saveInboxSettings(tenant, {
          writers: body.writers,
          deadlineHours: body.deadlineHours,
          prices,
          at: now(),
        });
      } catch (error) {
        throw inboxFailure(error);
      }
      return settingsOf(tenant, userId);
    },
  );

  app.put(
    '/v1/creators/:creatorId/inbox/emails',
    {
      config: team,
      schema: {
        tags: ['Postfach'],
        summary: 'The signed-in team member’s own e-mails about the inbox (F-73 point 9)',
        params: creatorParams,
        body: emailBody,
        response: { 200: emailsView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const { creatorId } = request.params;
      const { tenant, userId } = await teamOf(request, creatorId);
      const { kind, email } = request.body;
      await tenant.notificationPref.upsert({
        where: { userId_creatorId_kind: { userId, creatorId, kind } },
        create: { userId, creatorId, kind, email },
        update: { email },
      });
      return emailOn(userId, creatorId);
    },
  );

  app.get(
    '/v1/creators/:creatorId/inbox/templates',
    {
      config: team,
      schema: {
        tags: ['Postfach'],
        summary: 'The templates and quick replies, oldest first (D-4, F-73 point 8)',
        params: creatorParams,
        response: { 200: templatesView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const { tenant } = await teamOf(request, request.params.creatorId);
      const rows = await replyTemplatesOf(tenant);
      return {
        templates: rows.map(templateViewOf),
        max: TEMPLATES_MAX,
        quickRepliesMax: QUICK_REPLIES_MAX,
      };
    },
  );

  /** Saves a template; the 21st is refused, also when two arrive at once. */
  async function saveTemplate(
    tenant: TenantDb,
    templateId: string | null,
    body: z.infer<typeof templateBody>,
  ): Promise<ReplyTemplateRow> {
    const template = checkedTemplate(body);
    if (templateId === null && (await tenant.replyTemplate.count()) >= TEMPLATES_MAX) {
      throw templatesFull();
    }
    try {
      return await saveReplyTemplate(tenant, { ...template, templateId });
    } catch (error) {
      if (error instanceof DbRuleViolation && error.rule === 'templateLimit') throw templatesFull();
      throw inboxFailure(error);
    }
  }

  app.post(
    '/v1/creators/:creatorId/inbox/templates',
    {
      config: team,
      schema: {
        tags: ['Postfach'],
        summary: 'Saves a new template, up to 20; a quick reply slot moves to it',
        params: creatorParams,
        body: templateBody,
        response: { 201: templateView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const { tenant } = await teamOf(request, request.params.creatorId);
      const row = await saveTemplate(tenant, null, request.body);
      return reply.code(201).send(templateViewOf(row));
    },
  );

  app.put(
    '/v1/creators/:creatorId/inbox/templates/:templateId',
    {
      config: team,
      schema: {
        tags: ['Postfach'],
        summary: 'Changes a template',
        params: templateParams,
        body: templateBody,
        response: { 200: templateView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const { tenant } = await teamOf(request, request.params.creatorId);
      const row = await saveTemplate(tenant, request.params.templateId, request.body);
      return templateViewOf(row);
    },
  );

  app.delete(
    '/v1/creators/:creatorId/inbox/templates/:templateId',
    {
      config: team,
      schema: {
        tags: ['Postfach'],
        summary: 'Deletes a template',
        params: templateParams,
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const { tenant } = await teamOf(request, request.params.creatorId);
      if (!(await deleteReplyTemplate(tenant, request.params.templateId))) throw notFound();
      return reply.code(204).send();
    },
  );

  /** A fan who wrote to the page; nobody else can be blocked here. */
  async function writingFan(tenant: TenantDb, fanId: string) {
    const conversation = await conversationOfFan(tenant, fanId);
    if (conversation === null) throw notFound();
    return conversation;
  }

  app.put(
    '/v1/creators/:creatorId/inbox/blocks/:fanId',
    {
      config: team,
      schema: {
        tags: ['Postfach'],
        summary: 'Blocks a fan from writing; open paid messages run on (F-73 point 11)',
        params: fanParams,
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const { creatorId, fanId } = request.params;
      const { tenant, userId } = await teamOf(request, creatorId);
      const conversation = await writingFan(tenant, fanId);
      const changed = await blockFan(tenant, { userId: fanId, blockedBy: userId, at: now() });
      if (changed) {
        await announce(
          deps,
          request.log,
          { creatorId, conversationId: conversation.id, fanId },
          null,
        );
      }
      return reply.code(204).send();
    },
  );

  app.delete(
    '/v1/creators/:creatorId/inbox/blocks/:fanId',
    {
      config: team,
      schema: {
        tags: ['Postfach'],
        summary: 'Lets a blocked fan write again',
        params: fanParams,
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const { creatorId, fanId } = request.params;
      const { tenant } = await teamOf(request, creatorId);
      const conversation = await writingFan(tenant, fanId);
      if (await unblockFan(tenant, fanId)) {
        await announce(
          deps,
          request.log,
          { creatorId, conversationId: conversation.id, fanId },
          null,
        );
      }
      return reply.code(204).send();
    },
  );
};
