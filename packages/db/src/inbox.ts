import {
  deadlineOf,
  EXPIRING_WITHIN_HOURS,
  QUICK_REPLIES_MAX,
  transferDueAfterAnswer,
  transferDueAt,
  type InboxFilter,
  type InboxWriters,
  type MessageAuthor,
  type PaidMessageState,
} from '@aera/domain';
import type { Prisma, PrismaClient } from './generated/prisma/client.js';
import { isUniqueViolation, translateDbError } from './errors.js';
import { syncPrices, type WantedPrice } from './offers.js';
import { firstPaymentAt, planShareTransfer } from './payments.js';
import { addRefund, lockCreatorMoney, ReversalError, type RefundRow } from './reversals.js';
import { isUuid, type TenantDb, type TenantModels } from './tenant.js';

/**
 * The inbox (section 24; PRD D-1 to D-4, F-73): one conversation per fan
 * and page, free or paid messages of the fan, answers of the team with an
 * attachment, reply templates and blocked fans.
 *
 * - Who may see a conversation, write in it or open an attachment is
 *   decided by `@aera/access`, never here; these functions do what the
 *   caller was allowed to do.
 * - A paid message is born from its paid order (`openPaidMessage`, called
 *   by `payOrder`), open with its deadline. The next message of the team
 *   answers every open one in time and plans its transfer in the same
 *   transaction; past the deadline it expires with an automatic refund.
 *   Answer and expiry exclude each other on the row: who locks it first
 *   wins (migration postfach, trigger messages_guard).
 * - Everything about one creator goes through the creator's TenantDb;
 *   `createInbox` holds what spans creators: a fan's own conversations and
 *   the sweeps of the worker.
 */

export class InboxError extends Error {
  readonly code:
    /** No such conversation, message or template of this creator. */
    | 'not_found'
    /** A price of the inbox is fixed, once per currency, without interval. */
    | 'price_invalid'
    /**
     * The upload is attached to another message already: like the files of
     * posts and products, each upload has one place, so a file sent again
     * is uploaded again.
     */
    | 'attachment_used';

  constructor(code: InboxError['code'], message: string) {
    super(message);
    this.name = 'InboxError';
    this.code = code;
  }
}

// ── Settings ────────────────────────────────────────────────────────────

export interface InboxPrice {
  readonly id: string;
  readonly currency: string;
  /** Minor units. */
  readonly amount: number;
  /** Converted from the main currency when saved (F-10). */
  readonly converted: boolean;
}

export interface InboxSettingsView {
  readonly writers: InboxWriters;
  /** Whole days, as hours. */
  readonly deadlineHours: number;
  /** The prices in force, by currency. */
  readonly prices: readonly InboxPrice[];
}

const PRICE = { id: true, currency: true, amount: true, converted: true } as const;

function priceOf(row: {
  id: string;
  currency: string;
  amount: number;
  converted: boolean;
}): InboxPrice {
  return {
    id: row.id,
    currency: row.currency.trim(),
    amount: row.amount,
    converted: row.converted,
  };
}

const SETTINGS = {
  writers: true,
  deadlineHours: true,
  prices: { where: { supersededAt: null }, orderBy: { currency: 'asc' }, select: PRICE },
} as const;

function settingsOf(
  row: Prisma.InboxSettingsGetPayload<{ select: typeof SETTINGS }>,
): InboxSettingsView {
  return {
    writers: row.writers,
    deadlineHours: row.deadlineHours,
    prices: row.prices.map(priceOf),
  };
}

/** The settings of the inbox; null until the creator set them up. */
export async function inboxSettingsOf(
  tenant: Pick<TenantModels, 'inboxSettings'>,
): Promise<InboxSettingsView | null> {
  const row = await tenant.inboxSettings.findFirst({ select: SETTINGS });
  return row === null ? null : settingsOf(row);
}

/**
 * Saves who may write, the deadline and the prices of a paid message (F-73
 * points 1 and 3; F-11). Changes count for messages paid after them: a
 * price that changes gets a new row (V-7), and the deadline of a message is
 * fixed when it is paid. The caller checks the deadline against the bounds
 * of the configuration and works out the prices.
 */
export async function saveInboxSettings(
  tenant: TenantDb,
  input: {
    readonly writers: InboxWriters;
    readonly deadlineHours: number;
    readonly prices: readonly WantedPrice[];
    readonly at: Date;
  },
): Promise<InboxSettingsView> {
  for (const price of input.prices) {
    if (price.kind !== 'fixed' || price.interval !== null || price.suggestedAmount !== null) {
      throw new InboxError('price_invalid', 'The price of a message is fixed, without interval');
    }
  }
  const { creatorId } = tenant;
  try {
    return await tenant.transaction(async (tx) => {
      await tx.inboxSettings.upsert({
        where: { creatorId },
        create: { creatorId, writers: input.writers, deadlineHours: input.deadlineHours },
        update: { writers: input.writers, deadlineHours: input.deadlineHours },
      });
      await syncPrices(tx, { creatorId, inboxCreatorId: creatorId }, input.prices, input.at);
      return settingsOf(await tx.inboxSettings.findFirstOrThrow({ select: SETTINGS }));
    });
  } catch (error) {
    throw translateDbError(error);
  }
}

// ── Conversations ───────────────────────────────────────────────────────

/**
 * The conversation of a fan with this page, begun now if there is none.
 * Two at the same moment begin one: the second insert does nothing.
 */
async function conversationFor(
  tx: TenantModels,
  creatorId: string,
  fanId: string,
  at: Date,
): Promise<string> {
  await tx.conversation.createMany({
    data: [{ creatorId, fanId, lastMessageAt: at, lastAuthor: 'fan' }],
    skipDuplicates: true,
  });
  const row = await tx.conversation.findFirstOrThrow({ where: { fanId }, select: { id: true } });
  return row.id;
}

export interface ConversationRow {
  readonly id: string;
  readonly creatorId: string;
  readonly fanId: string;
  readonly lastMessageAt: Date;
  readonly lastAuthor: MessageAuthor;
  readonly creatorReadAt: Date | null;
  readonly fanReadAt: Date | null;
  readonly createdAt: Date;
}

const CONVERSATION = {
  id: true,
  creatorId: true,
  fanId: true,
  lastMessageAt: true,
  lastAuthor: true,
  creatorReadAt: true,
  fanReadAt: true,
  createdAt: true,
} as const;

export async function findConversation(
  tenant: Pick<TenantModels, 'conversation'>,
  conversationId: string,
): Promise<ConversationRow | null> {
  if (!isUuid(conversationId)) return null;
  return tenant.conversation.findFirst({ where: { id: conversationId }, select: CONVERSATION });
}

/** The conversation of a fan with this page; null before the first message. */
export async function conversationOfFan(
  tenant: Pick<TenantModels, 'conversation'>,
  fanId: string,
): Promise<ConversationRow | null> {
  if (!isUuid(fanId)) return null;
  return tenant.conversation.findFirst({ where: { fanId }, select: CONVERSATION });
}

/** The latest message, as a list shows it. */
export interface MessagePreview {
  readonly author: MessageAuthor;
  /** Null once the sender's account is deleted or the message is locked. */
  readonly body: string | null;
  readonly createdAt: Date;
  readonly paid: boolean;
  readonly locked: boolean;
}

/** What a list of conversations shows of one. */
export interface ConversationFactsRow extends ConversationRow {
  readonly preview: MessagePreview | null;
  /** Some message of it was paid. */
  readonly hasPaid: boolean;
  /** Deadlines of its open paid messages, soonest first. */
  readonly openDeadlines: readonly Date[];
  /**
   * Its open paid messages with what each cost, soonest deadline first
   * (images of 16.12.2026: «Bezahlt CHF 5.00»).
   */
  readonly openPaid: readonly OpenPaidMessage[];
}

/** An open paid message: its deadline and the price paid for it. */
export interface OpenPaidMessage {
  readonly deadlineAt: Date;
  readonly amount: number;
  readonly currency: string;
}

/** One conversation in the team's inbox. */
export interface InboxEntry extends ConversationFactsRow {
  /** The fan's address; null once the account is deleted. */
  readonly fanEmail: string | null;
  /** The display name the fan chose (F-46), named first as in the member list; null until then. */
  readonly fanName: string | null;
  /** The team blocked the fan (F-73 point 11). */
  readonly blocked: boolean;
}

/** Where the next page of conversations starts: after this one. */
export interface ConversationCursor {
  readonly lastMessageAt: Date;
  readonly id: string;
}

const PAGE_MAX = 100;

function pageLimit(limit: number): number {
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError('A page holds 1 or more rows');
  return Math.min(limit, PAGE_MAX);
}

function afterConversation(after: ConversationCursor | null): Prisma.ConversationWhereInput {
  if (after === null) return {};
  return {
    OR: [
      { lastMessageAt: { lt: after.lastMessageAt } },
      { lastMessageAt: after.lastMessageAt, id: { lt: after.id } },
    ],
  };
}

/** The filters of D-4 (F-73 point 7) as a query. */
function filterWhere(filter: InboxFilter, now: Date): Prisma.ConversationWhereInput {
  switch (filter) {
    case 'all':
      return {};
    case 'paid':
      return { messages: { some: { orderId: { not: null } } } };
    case 'unanswered':
      return { lastAuthor: 'fan' };
    case 'expiring':
      return {
        messages: {
          some: {
            paidState: 'open',
            deadlineAt: {
              gt: now,
              lt: new Date(now.getTime() + EXPIRING_WITHIN_HOURS * 3_600_000),
            },
          },
        },
      };
  }
}

const PREVIEW = {
  author: true,
  body: true,
  createdAt: true,
  orderId: true,
  lockedAt: true,
} as const;

type PreviewRow = {
  author: MessageAuthor;
  body: string | null;
  createdAt: Date;
  orderId: string | null;
  lockedAt: Date | null;
};

function previewOf(rows: readonly PreviewRow[]): MessagePreview | null {
  const [latest] = rows;
  if (latest === undefined) return null;
  const locked = latest.lockedAt !== null;
  return {
    author: latest.author,
    body: locked ? null : latest.body,
    createdAt: latest.createdAt,
    paid: latest.orderId !== null,
    locked,
  };
}

/** The two reads of paid messages that `paidFacts` needs, on any client. */
interface MessageFinder {
  /** One paid message per conversation, of those asked about. */
  paid(ids: string[]): Promise<{ conversationId: string }[]>;
  /** Their open paid messages, soonest deadline first, with the price. */
  open(ids: string[]): Promise<
    {
      conversationId: string;
      deadlineAt: Date | null;
      order: { amount: number; currency: string } | null;
    }[]
  >;
}

/** `paidFacts`' read of one paid message per conversation. */
function paidArgs(ids: string[]) {
  return {
    where: { conversationId: { in: ids }, orderId: { not: null } },
    distinct: ['conversationId'],
    select: { conversationId: true },
  } satisfies Prisma.MessageFindManyArgs;
}

/** `paidFacts`' read of the open paid messages with their price. */
function openArgs(ids: string[]) {
  return {
    where: { conversationId: { in: ids }, paidState: 'open' },
    orderBy: [{ deadlineAt: 'asc' }, { id: 'asc' }],
    select: {
      conversationId: true,
      deadlineAt: true,
      order: { select: { amount: true, currency: true } },
    },
  } satisfies Prisma.MessageFindManyArgs;
}

interface PaidFacts {
  hasPaid: boolean;
  openDeadlines: Date[];
  openPaid: OpenPaidMessage[];
}

/**
 * Whether each conversation had a paid message, and the deadlines of the
 * open ones; a conversation not asked about had none.
 */
async function paidFacts(
  messages: MessageFinder,
  conversationIds: readonly string[],
): Promise<(conversationId: string) => PaidFacts> {
  const facts = new Map<string, PaidFacts>();
  const factsOf = (id: string): PaidFacts =>
    facts.get(id) ?? { hasPaid: false, openDeadlines: [], openPaid: [] };
  if (conversationIds.length === 0) return factsOf;
  const ids = [...conversationIds];
  const [paid, open] = await Promise.all([messages.paid(ids), messages.open(ids)]);
  for (const id of ids) facts.set(id, { hasPaid: false, openDeadlines: [], openPaid: [] });
  for (const row of paid) {
    const fact = facts.get(row.conversationId);
    if (fact !== undefined) fact.hasPaid = true;
  }
  for (const row of open) {
    const fact = facts.get(row.conversationId);
    if (fact === undefined || row.deadlineAt === null) continue;
    fact.openDeadlines.push(row.deadlineAt);
    if (row.order !== null) {
      fact.openPaid.push({
        deadlineAt: row.deadlineAt,
        amount: row.order.amount,
        currency: row.order.currency,
      });
    }
  }
  return factsOf;
}

/**
 * The team's inbox (D-4): conversations by their latest message, newest
 * first, with a filter, a page at a time after `after`.
 */
export async function inboxPage(
  tenant: Pick<TenantModels, 'conversation' | 'message' | 'inboxBlock'>,
  input: {
    readonly filter: InboxFilter;
    readonly now: Date;
    readonly after: ConversationCursor | null;
    readonly limit: number;
  },
): Promise<InboxEntry[]> {
  const rows = await tenant.conversation.findMany({
    where: { AND: [filterWhere(input.filter, input.now), afterConversation(input.after)] },
    orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
    take: pageLimit(input.limit),
    select: {
      ...CONVERSATION,
      fan: { select: { email: true, displayName: true, anonymizedAt: true } },
      messages: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1, select: PREVIEW },
    },
  });
  const ids = rows.map((row) => row.id);
  const [facts, blocks] = await Promise.all([
    paidFacts(
      {
        paid: (list) => tenant.message.findMany(paidArgs(list)),
        open: (list) => tenant.message.findMany(openArgs(list)),
      },
      ids,
    ),
    tenant.inboxBlock.findMany({
      where: { userId: { in: rows.map((row) => row.fanId) } },
      select: { userId: true },
    }),
  ]);
  const blocked = new Set(blocks.map((row) => row.userId));
  return rows.map(({ fan, messages, ...row }) => ({
    ...row,
    preview: previewOf(messages),
    ...facts(row.id),
    fanEmail: fan.anonymizedAt === null ? fan.email : null,
    fanName: fan.anonymizedAt === null ? fan.displayName : null,
    blocked: blocked.has(row.fanId),
  }));
}

/** The task on «Start» (F-73): open paid messages and the soonest deadline. */
export async function openPaidMessages(
  tenant: Pick<TenantModels, 'message'>,
  now: Date,
): Promise<{ readonly count: number; readonly nextDeadline: Date | null }> {
  const where = { paidState: 'open' as const, deadlineAt: { gt: now } };
  const [count, next] = await Promise.all([
    tenant.message.count({ where }),
    tenant.message.findFirst({
      where,
      orderBy: { deadlineAt: 'asc' },
      select: { deadlineAt: true },
    }),
  ]);
  return { count, nextDeadline: next?.deadlineAt ?? null };
}

/** Notes up to when one side read the conversation; it never goes back. */
export async function markRead(
  tenant: Pick<TenantModels, 'conversation'>,
  input: { readonly conversationId: string; readonly side: MessageAuthor; readonly at: Date },
): Promise<boolean> {
  if (!isUuid(input.conversationId)) return false;
  const field = input.side === 'fan' ? 'fanReadAt' : 'creatorReadAt';
  const { count } = await tenant.conversation.updateMany({
    where: {
      id: input.conversationId,
      OR: [{ [field]: null }, { [field]: { lt: input.at } }],
    },
    data: { [field]: input.at },
  });
  return count === 1;
}

/**
 * Notes an e-mail about this conversation to one side, unless one went in
 * the last `intervalMinutes` (F-73 point 9). True only for the call that
 * may send it.
 */
export async function claimConversationMail(
  tenant: Pick<TenantModels, 'conversation'>,
  input: {
    readonly conversationId: string;
    /** `creator`: the team hears of a free message; `fan`: the fan of an answer. */
    readonly to: MessageAuthor;
    readonly at: Date;
    readonly intervalMinutes: number;
  },
): Promise<boolean> {
  if (!isUuid(input.conversationId)) return false;
  if (!Number.isInteger(input.intervalMinutes) || input.intervalMinutes < 0) {
    throw new RangeError('The interval is a whole number of minutes, 0 or more');
  }
  const field = input.to === 'fan' ? 'fanMailedAt' : 'creatorMailedAt';
  const since = new Date(input.at.getTime() - input.intervalMinutes * 60_000);
  const { count } = await tenant.conversation.updateMany({
    where: { id: input.conversationId, OR: [{ [field]: null }, { [field]: { lte: since } }] },
    data: { [field]: input.at },
  });
  return count === 1;
}

// ── Messages ────────────────────────────────────────────────────────────

/** A paid message: its order, deadline and state (D-2). */
export interface PaidPart {
  readonly orderId: string;
  readonly paidAt: Date;
  readonly deadlineAt: Date;
  readonly state: PaidMessageState;
  readonly answeredAt: Date | null;
  readonly refundId: string | null;
  readonly remindedAt: Date | null;
}

/** An attachment as both sides may know it without its content (D-3). */
export interface AttachmentPart {
  readonly id: string;
  readonly mediaId: string;
  readonly purpose: 'image' | 'video' | 'audio' | 'file';
  readonly byteSize: bigint;
  /** Whether it has a price; its prices in force by currency. */
  readonly paid: boolean;
  readonly prices: readonly { readonly currency: string; readonly amount: number }[];
}

export interface MessageRow {
  readonly id: string;
  readonly conversationId: string;
  readonly author: MessageAuthor;
  readonly senderId: string;
  /** Null once the sender's account is deleted. Locked messages keep it: the caller hides it. */
  readonly body: string | null;
  readonly createdAt: Date;
  readonly lockedAt: Date | null;
  readonly paid: PaidPart | null;
  readonly attachment: AttachmentPart | null;
}

const MESSAGE = {
  id: true,
  conversationId: true,
  author: true,
  senderId: true,
  body: true,
  createdAt: true,
  lockedAt: true,
  orderId: true,
  paidAt: true,
  deadlineAt: true,
  paidState: true,
  answeredAt: true,
  refundId: true,
  remindedAt: true,
  attachment: {
    select: {
      id: true,
      mediaId: true,
      paid: true,
      media: { select: { purpose: true, byteSize: true } },
      prices: { orderBy: { currency: 'asc' }, select: { currency: true, amount: true } },
    },
  },
} as const;

type MessageSelected = Prisma.MessageGetPayload<{ select: typeof MESSAGE }>;

function attachmentPurpose(purpose: string): AttachmentPart['purpose'] {
  if (purpose === 'image' || purpose === 'video' || purpose === 'audio' || purpose === 'file') {
    return purpose;
  }
  // The trigger message_attachments_guard admits only these four.
  throw new InboxError('not_found', `An attachment cannot be a ${purpose}`);
}

function messageOf(row: MessageSelected): MessageRow {
  const paid: PaidPart | null =
    row.orderId === null || row.paidAt === null || row.deadlineAt === null || row.paidState === null
      ? null
      : {
          orderId: row.orderId,
          paidAt: row.paidAt,
          deadlineAt: row.deadlineAt,
          state: row.paidState,
          answeredAt: row.answeredAt,
          refundId: row.refundId,
          remindedAt: row.remindedAt,
        };
  const attachment: AttachmentPart | null =
    row.attachment === null
      ? null
      : {
          id: row.attachment.id,
          mediaId: row.attachment.mediaId,
          purpose: attachmentPurpose(row.attachment.media.purpose),
          byteSize: row.attachment.media.byteSize,
          paid: row.attachment.paid,
          prices: row.attachment.prices.map((price) => ({
            currency: price.currency.trim(),
            amount: price.amount,
          })),
        };
  return {
    id: row.id,
    conversationId: row.conversationId,
    author: row.author,
    senderId: row.senderId,
    body: row.body,
    createdAt: row.createdAt,
    lockedAt: row.lockedAt,
    paid,
    attachment,
  };
}

/** Where the next (older) page of messages starts: before this one. */
export interface MessageCursor {
  readonly createdAt: Date;
  readonly id: string;
}

/**
 * The messages of a conversation, the newest first, a page at a time
 * before `before` (the caller shows them oldest first).
 */
export async function messagesOf(
  tenant: Pick<TenantModels, 'message'>,
  input: {
    readonly conversationId: string;
    readonly before: MessageCursor | null;
    readonly limit: number;
  },
): Promise<MessageRow[]> {
  if (!isUuid(input.conversationId)) return [];
  const before: Prisma.MessageWhereInput =
    input.before === null
      ? {}
      : {
          OR: [
            { createdAt: { lt: input.before.createdAt } },
            { createdAt: input.before.createdAt, id: { lt: input.before.id } },
          ],
        };
  const rows = await tenant.message.findMany({
    where: { AND: [{ conversationId: input.conversationId }, before] },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: pageLimit(input.limit),
    select: MESSAGE,
  });
  return rows.map(messageOf);
}

export async function findMessage(
  tenant: Pick<TenantModels, 'message'>,
  messageId: string,
): Promise<MessageRow | null> {
  if (!isUuid(messageId)) return null;
  const row = await tenant.message.findFirst({ where: { id: messageId }, select: MESSAGE });
  return row === null ? null : messageOf(row);
}

/** The message a paid order brought (D-2); null before payment and for other kinds of order. */
export async function paidMessageOf(
  tenant: Pick<TenantModels, 'message'>,
  orderId: string,
): Promise<MessageRow | null> {
  if (!isUuid(orderId)) return null;
  const row = await tenant.message.findFirst({ where: { orderId }, select: MESSAGE });
  return row === null ? null : messageOf(row);
}

/** An attachment with its message and conversation, for the checkout and the access check. */
export async function findAttachment(
  tenant: Pick<TenantModels, 'messageAttachment'>,
  attachmentId: string,
): Promise<{
  readonly id: string;
  readonly messageId: string;
  readonly mediaId: string;
  readonly paid: boolean;
  readonly conversationId: string;
  readonly fanId: string;
  readonly lockedAt: Date | null;
} | null> {
  if (!isUuid(attachmentId)) return null;
  const row = await tenant.messageAttachment.findFirst({
    where: { id: attachmentId },
    select: {
      id: true,
      messageId: true,
      mediaId: true,
      paid: true,
      message: {
        select: { conversationId: true, lockedAt: true, conversation: { select: { fanId: true } } },
      },
    },
  });
  if (row === null) return null;
  return {
    id: row.id,
    messageId: row.messageId,
    mediaId: row.mediaId,
    paid: row.paid,
    conversationId: row.message.conversationId,
    fanId: row.message.conversation.fanId,
    lockedAt: row.message.lockedAt,
  };
}

/**
 * A free message of the fan (F-73 point 2), in their conversation with
 * this page, begun now if there is none. The text is normalised and
 * checked by the caller (`messageTextProblem`).
 */
export async function writeAsFan(
  tenant: TenantDb,
  input: { readonly fanId: string; readonly body: string; readonly at: Date },
): Promise<MessageRow> {
  const { creatorId } = tenant;
  try {
    return await tenant.transaction(async (tx) => {
      const conversationId = await conversationFor(tx, creatorId, input.fanId, input.at);
      const message = await tx.message.create({
        data: {
          creatorId,
          conversationId,
          author: 'fan',
          senderId: input.fanId,
          body: input.body,
          createdAt: input.at,
        },
        select: MESSAGE,
      });
      return messageOf(message);
    });
  } catch (error) {
    throw translateDbError(error);
  }
}

/**
 * A paid message joins its conversation (D-2), inside `payOrder`: open,
 * with the deadline of the settings in force now, from the moment the
 * payment is booked (F-73 point 3). `body` is null only if the fan deleted
 * the account between checkout and payment.
 */
export async function openPaidMessage(
  tx: TenantModels,
  input: {
    readonly creatorId: string;
    readonly orderId: string;
    readonly fanId: string;
    readonly body: string | null;
    readonly paidAt: Date;
  },
): Promise<string> {
  // The price of the order points at the settings (foreign key), so they exist.
  const settings = await tx.inboxSettings.findFirstOrThrow({ select: { deadlineHours: true } });
  const conversationId = await conversationFor(tx, input.creatorId, input.fanId, input.paidAt);
  const message = await tx.message.create({
    data: {
      creatorId: input.creatorId,
      conversationId,
      author: 'fan',
      senderId: input.fanId,
      body: input.body,
      orderId: input.orderId,
      paidAt: input.paidAt,
      deadlineAt: deadlineOf(input.paidAt, settings.deadlineHours),
      paidState: 'open',
      createdAt: input.paidAt,
    },
    select: { id: true },
  });
  return message.id;
}

/** How long transfers wait (section 18, F-51), from the configuration. */
export interface TransferTiming {
  readonly delayDays: number;
  readonly newCreatorDays: number;
}

export interface AnswerInput {
  readonly conversationId: string;
  /** The member of the team who writes. */
  readonly senderId: string;
  /** Normalised and checked by the caller (`messageTextProblem`). */
  readonly body: string;
  readonly at: Date;
  /**
   * A picture, video, audio or file of the creator's media (F-73 point 6),
   * ready and not in the trash (trigger); `prices` empty for a free one,
   * else one per currency, fixed. They never change.
   */
  readonly attachment: { readonly mediaId: string; readonly prices: readonly WantedPrice[] } | null;
  readonly timing: TransferTiming;
}

export interface AnswerResult {
  readonly message: MessageRow;
  /** The paid messages this answer answered, each with its planned transfer. */
  readonly answered: readonly {
    readonly messageId: string;
    readonly orderId: string;
    readonly transferId: string;
  }[];
}

/**
 * The team writes in a conversation (F-73 point 4). In one transaction:
 * the message and its attachment; every paid message of the fan still
 * open and in time is answered by it; and the creator's share of each is
 * planned for transfer, due no earlier than the usual delay after the
 * payment (PRD section 9: the transfer follows the delivery). A paid
 * message that expired or was refunded at the same moment stays so.
 */
export async function answerConversation(
  tenant: TenantDb,
  input: AnswerInput,
): Promise<AnswerResult> {
  const { creatorId } = tenant;
  const { at } = input;
  if (input.attachment !== null) {
    for (const price of input.attachment.prices) {
      if (price.kind !== 'fixed' || price.interval !== null || price.suggestedAmount !== null) {
        throw new InboxError('price_invalid', 'The price of an attachment is fixed');
      }
    }
  }
  if (!isUuid(input.conversationId)) throw new InboxError('not_found', 'No such conversation');
  try {
    return await tenant.transaction(async (tx) => {
      const conversation = await tx.conversation.findFirst({
        where: { id: input.conversationId },
        select: { id: true },
      });
      if (conversation === null) throw new InboxError('not_found', 'No such conversation');
      const written = await tx.message.create({
        data: {
          creatorId,
          conversationId: conversation.id,
          author: 'creator',
          senderId: input.senderId,
          body: input.body,
          createdAt: at,
        },
        select: { id: true },
      });
      if (input.attachment !== null) {
        const attachment = await tx.messageAttachment.create({
          data: {
            creatorId,
            messageId: written.id,
            mediaId: input.attachment.mediaId,
            paid: input.attachment.prices.length > 0,
          },
          select: { id: true },
        });
        if (input.attachment.prices.length > 0) {
          await syncPrices(
            tx,
            { creatorId, attachmentId: attachment.id },
            input.attachment.prices,
            at,
          );
        }
      }
      await tx.message.updateMany({
        where: {
          conversationId: conversation.id,
          paidState: 'open',
          paidAt: { lte: at },
          deadlineAt: { gt: at },
        },
        data: { paidState: 'answered', answerId: written.id, answeredAt: at },
      });
      const answered = await tx.message.findMany({
        where: { answerId: written.id },
        orderBy: { paidAt: 'asc' },
        select: {
          id: true,
          order: { select: { id: true, paymentId: true, providerChargeId: true, paidAt: true } },
        },
      });
      const planned: { messageId: string; orderId: string; transferId: string }[] = [];
      if (answered.length > 0) {
        const first = await firstPaymentAt(tx);
        for (const { id: messageId, order } of answered) {
          // A paid message comes from a paid order (trigger messages_guard).
          if (order === null || order.paymentId === null || order.paidAt === null) {
            throw new InboxError('not_found', 'A paid message without its paid order');
          }
          const dueAt = transferDueAfterAnswer(
            at,
            transferDueAt({
              paidAt: order.paidAt,
              firstPaymentAt: first ?? order.paidAt,
              delayDays: input.timing.delayDays,
              newCreatorDays: input.timing.newCreatorDays,
            }),
          );
          const { transfer } = await planShareTransfer(tx, creatorId, {
            paymentId: order.paymentId,
            sourceChargeId: order.providerChargeId,
            dueAt,
          });
          planned.push({ messageId, orderId: order.id, transferId: transfer.id });
        }
      }
      const message = await tx.message.findFirstOrThrow({
        where: { id: written.id },
        select: MESSAGE,
      });
      return { message: messageOf(message), answered: planned };
    });
  } catch (error) {
    if (isUniqueViolation(error, 'message_attachments_creator_id_media_id_key')) {
      throw new InboxError('attachment_used', 'The upload is attached to another message');
    }
    throw translateDbError(error);
  }
}

// ── Deadlines ───────────────────────────────────────────────────────────

export type ExpiryOutcome =
  /** Expired now, with the automatic refund of all of it (pending, for the worker to send). */
  | { readonly status: 'expired'; readonly refund: RefundRow }
  /** Answered, refunded or expired before, or not due yet: nothing changed. */
  | { readonly status: 'not_due' }
  /** Nothing of the payment is left to refund (a refund under way or a lost dispute). */
  | { readonly status: 'nothing_left' };

class ExpiryLost extends Error {}

/**
 * The deadline of a paid message passed without an answer (F-73 point 5):
 * in one transaction it expires and its full refund is asked for, origin
 * `automatic` (section 22). An answer at the same moment wins or loses on
 * the row; if it wins, nothing here stays.
 */
export async function expirePaidMessage(
  tenant: TenantDb,
  input: { readonly messageId: string; readonly at: Date },
): Promise<ExpiryOutcome> {
  if (!isUuid(input.messageId)) return { status: 'not_due' };
  const { creatorId } = tenant;
  try {
    return await tenant.transaction(async (tx): Promise<ExpiryOutcome> => {
      await lockCreatorMoney(tx);
      const message = await tx.message.findFirst({
        where: { id: input.messageId, paidState: 'open', deadlineAt: { lte: input.at } },
        select: { id: true, orderId: true },
      });
      if (message === null || message.orderId === null) return { status: 'not_due' };
      const order = await tx.order.findFirst({
        where: { id: message.orderId },
        select: { paymentId: true },
      });
      if (order === null || order.paymentId === null) {
        throw new InboxError('not_found', 'A paid message without its paid order');
      }
      let refund: RefundRow;
      try {
        refund = await addRefund(tx, creatorId, {
          paymentId: order.paymentId,
          amount: null,
          origin: 'automatic',
          requestedBy: null,
          reason: null,
          requestKey: expiryRefundKey(message.id),
        });
      } catch (error) {
        if (error instanceof ReversalError && error.code === 'too_much') {
          return { status: 'nothing_left' };
        }
        throw error;
      }
      const { count } = await tx.message.updateMany({
        where: { id: message.id, paidState: 'open' },
        data: { paidState: 'expired', refundId: refund.id },
      });
      if (count !== 1) throw new ExpiryLost();
      return { status: 'expired', refund };
    });
  } catch (error) {
    if (error instanceof ExpiryLost) return { status: 'not_due' };
    throw translateDbError(error);
  }
}

/** The request key of the automatic refund of a paid message: asked for once. */
export function expiryRefundKey(messageId: string): string {
  return `message-expired:${messageId}`;
}

/** Notes the reminder to the team (F-73 point 9); true only for the call that noted it. */
export async function markReminded(
  tenant: Pick<TenantModels, 'message'>,
  input: { readonly messageId: string; readonly at: Date },
): Promise<boolean> {
  if (!isUuid(input.messageId)) return false;
  const { count } = await tenant.message.updateMany({
    where: {
      id: input.messageId,
      paidState: 'open',
      remindedAt: null,
      deadlineAt: { gt: input.at },
    },
    data: { remindedAt: input.at },
  });
  return count === 1;
}

// ── Reply templates ─────────────────────────────────────────────────────

export interface ReplyTemplateRow {
  readonly id: string;
  readonly name: string;
  readonly body: string;
  /** 1 to 3 for a quick reply; null for none. */
  readonly quickSlot: number | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

const TEMPLATE = {
  id: true,
  name: true,
  body: true,
  quickSlot: true,
  createdAt: true,
  updatedAt: true,
} as const;

export interface TemplateInput {
  /** Normalised and checked by the caller (`templateProblem`). */
  readonly name: string;
  readonly body: string;
  readonly quickSlot: number | null;
}

function checkSlot(slot: number | null): void {
  if (slot !== null && (!Number.isInteger(slot) || slot < 1 || slot > QUICK_REPLIES_MAX)) {
    throw new RangeError(`A quick reply takes slot 1 to ${QUICK_REPLIES_MAX}`);
  }
}

/** The creator's templates, oldest first (D-4, F-73 point 8). */
export async function replyTemplatesOf(
  tenant: Pick<TenantModels, 'replyTemplate'>,
): Promise<ReplyTemplateRow[]> {
  return tenant.replyTemplate.findMany({
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: TEMPLATE,
  });
}

/**
 * Saves a new template, or changes one (`templateId`). A quick reply slot
 * that another template held is taken from it. At most 20 (AE027).
 */
export async function saveReplyTemplate(
  tenant: TenantDb,
  input: TemplateInput & { readonly templateId: string | null },
): Promise<ReplyTemplateRow> {
  checkSlot(input.quickSlot);
  if (input.templateId !== null && !isUuid(input.templateId)) {
    throw new InboxError('not_found', 'No such template');
  }
  const { creatorId } = tenant;
  try {
    return await tenant.transaction(async (tx) => {
      if (input.quickSlot !== null) {
        await tx.replyTemplate.updateMany({
          where: {
            quickSlot: input.quickSlot,
            ...(input.templateId === null ? {} : { id: { not: input.templateId } }),
          },
          data: { quickSlot: null },
        });
      }
      const data = { name: input.name, body: input.body, quickSlot: input.quickSlot };
      if (input.templateId === null) {
        return tx.replyTemplate.create({ data: { creatorId, ...data }, select: TEMPLATE });
      }
      const { count } = await tx.replyTemplate.updateMany({
        where: { id: input.templateId },
        data,
      });
      if (count === 0) throw new InboxError('not_found', 'No such template');
      return tx.replyTemplate.findFirstOrThrow({
        where: { id: input.templateId },
        select: TEMPLATE,
      });
    });
  } catch (error) {
    throw translateDbError(error);
  }
}

/** Deletes a template; true if there was one. */
export async function deleteReplyTemplate(
  tenant: Pick<TenantModels, 'replyTemplate'>,
  templateId: string,
): Promise<boolean> {
  if (!isUuid(templateId)) return false;
  const { count } = await tenant.replyTemplate.deleteMany({ where: { id: templateId } });
  return count === 1;
}

// ── Blocked fans ────────────────────────────────────────────────────────

/** Blocks a fan from writing (F-73 point 11); open paid messages run on. True if new. */
export async function blockFan(
  tenant: TenantDb,
  input: { readonly userId: string; readonly blockedBy: string; readonly at: Date },
): Promise<boolean> {
  try {
    const { count } = await tenant.inboxBlock.createMany({
      data: [
        {
          creatorId: tenant.creatorId,
          userId: input.userId,
          blockedBy: input.blockedBy,
          createdAt: input.at,
        },
      ],
      skipDuplicates: true,
    });
    return count === 1;
  } catch (error) {
    throw translateDbError(error);
  }
}

/** Lets a fan write again; true if they were blocked. */
export async function unblockFan(
  tenant: Pick<TenantModels, 'inboxBlock'>,
  userId: string,
): Promise<boolean> {
  if (!isUuid(userId)) return false;
  const { count } = await tenant.inboxBlock.deleteMany({ where: { userId } });
  return count === 1;
}

export async function isBlocked(
  tenant: Pick<TenantModels, 'inboxBlock'>,
  userId: string,
): Promise<boolean> {
  if (!isUuid(userId)) return false;
  return (await tenant.inboxBlock.count({ where: { userId } })) > 0;
}

// ── Across creators ─────────────────────────────────────────────────────

/** A paid message whose deadline or reminder is due, for the worker. */
export interface DuePaidMessage {
  readonly creatorId: string;
  readonly messageId: string;
  readonly deadlineAt: Date;
}

/** One of a fan's own conversations, at any page. */
export interface FanConversation extends ConversationFactsRow {
  readonly unread: boolean;
}

export interface Inbox {
  /**
   * The fan's own conversations at all pages, by their latest message,
   * newest first, a page at a time after `after` (Konto › Postfach).
   */
  conversationsOfFan(
    fanId: string,
    page: { readonly after: ConversationCursor | null; readonly limit: number },
  ): Promise<FanConversation[]>;
  /**
   * The creators the fan has a conversation with, in id order: where they
   * choose the e-mails of answers (Konto › Benachrichtigungen, F-6).
   */
  creatorsWrittenTo(fanId: string): Promise<string[]>;
  /** Open paid messages whose deadline passed, the oldest first. */
  dueDeadlines(now: Date, limit: number): Promise<DuePaidMessage[]>;
  /** Open paid messages not yet reminded of, within `leadHours` of their deadline. */
  dueReminders(now: Date, leadHours: number, limit: number): Promise<DuePaidMessage[]>;
}

/** Open paid messages as the sweeps find them; every paid message has its deadline. */
function dueOf(
  rows: readonly { creatorId: string; id: string; deadlineAt: Date | null }[],
): DuePaidMessage[] {
  return rows.flatMap(({ creatorId, id, deadlineAt }) =>
    deadlineAt === null ? [] : [{ creatorId, messageId: id, deadlineAt }],
  );
}

export function createInbox(client: PrismaClient): Inbox {
  return {
    async creatorsWrittenTo(fanId) {
      if (!isUuid(fanId)) return [];
      const rows = await client.conversation.findMany({
        where: { fanId },
        select: { creatorId: true },
        orderBy: { creatorId: 'asc' },
      });
      // One conversation per fan and creator (conversations_fan_unique).
      return rows.map((row) => row.creatorId);
    },

    async conversationsOfFan(fanId, page) {
      if (!isUuid(fanId)) return [];
      const rows = await client.conversation.findMany({
        where: { AND: [{ fanId }, afterConversation(page.after)] },
        orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
        take: pageLimit(page.limit),
        select: {
          ...CONVERSATION,
          messages: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1, select: PREVIEW },
        },
      });
      const facts = await paidFacts(
        {
          paid: (list) => client.message.findMany(paidArgs(list)),
          open: (list) => client.message.findMany(openArgs(list)),
        },
        rows.map((row) => row.id),
      );
      return rows.map(({ messages, ...row }) => ({
        ...row,
        preview: previewOf(messages),
        ...facts(row.id),
        unread:
          row.lastAuthor === 'creator' &&
          (row.fanReadAt === null || row.fanReadAt < row.lastMessageAt),
      }));
    },

    async dueDeadlines(now, limit) {
      const rows = await client.message.findMany({
        where: { paidState: 'open', deadlineAt: { lte: now } },
        orderBy: { deadlineAt: 'asc' },
        take: pageLimit(limit),
        select: { creatorId: true, id: true, deadlineAt: true },
      });
      return dueOf(rows);
    },

    async dueReminders(now, leadHours, limit) {
      if (!Number.isInteger(leadHours) || leadHours < 1) {
        throw new RangeError('The reminder comes a whole number of hours, 1 or more, ahead');
      }
      const rows = await client.message.findMany({
        where: {
          paidState: 'open',
          remindedAt: null,
          deadlineAt: { gt: now, lte: new Date(now.getTime() + leadHours * 3_600_000) },
        },
        orderBy: { deadlineAt: 'asc' },
        take: pageLimit(limit),
        select: { creatorId: true, id: true, deadlineAt: true },
      });
      return dueOf(rows);
    },
  };
}
