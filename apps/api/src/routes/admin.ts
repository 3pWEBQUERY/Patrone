import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import type { ApiConfig } from '@aera/config';
import {
  cancelRefund,
  CREATOR_PLANS,
  isUuid,
  paymentRecordOf,
  requestRefund,
  ReversalError,
  type ActionSummary,
  type AppealQueueItem,
  type Database,
  type DisputeRow,
  type LockRef,
  type PaymentRecord,
  type PaymentTransfer,
  type QueueItem,
  type RefundRow,
  type ReportClosedNotice,
  type ShareRecoveryRow,
  type TargetState,
} from '@aera/db';
import {
  APPEAL_OUTCOMES,
  appealExpiresAt,
  decisionProblem,
  PLATFORM_TIME_ZONE,
  REPORT_REASONS,
  formatCalendarDate,
  isOverdue,
  isPlatformRole,
  isPlatformSwitch,
  CONTENT_TARGETS,
  LOCK_TARGETS,
  MESSAGE_AUTHORS,
  money,
  normalizeModerationText,
  normalizeRefundReason,
  ORDER_KINDS,
  PLATFORM_SWITCHES,
  REPORT_KINDS,
  REPORT_STATUSES,
  refundReasonProblem,
  reportDueAt,
  staffMay,
  systemMessageProblems,
} from '@aera/domain';
import { storedVariants } from '@aera/media';
import { mediaKey, type Storage } from '@aera/storage';
import { viewerFor } from '@aera/access';
import type { ChannelEvents } from '../channel-events.js';
import type { EmailOutbox } from '../email-outbox.js';
import { queuePurges, type MediaJobs } from '../media-jobs.js';
import type { PaymentJobs } from '../payment-jobs.js';
import { ApiError } from '../errors.js';
import { notFound } from '../page-view.js';
import { birthDateLockedOf, supportPayoutOf, supportPayoutView } from '../payouts.js';
import { payoutControlOf, payoutControlView } from '../payout-control.js';
import { staffOf } from '../staff.js';
import { hashToken, newToken } from '../auth/tokens.js';

/**
 * The platform's admin area (PRD A-2 to A-5, A-7, A-9, A-10), for platform
 * staff with a second factor only (src/staff.ts):
 *
 * - Moderation: the queue of reports with their deadlines, a report with
 *   its history, locks and unlocks of content and accounts with a reason
 *   that goes to the person concerned, dismissals, spot checks of uploads,
 *   and a look at reported or locked content through the one access check.
 * - Administration: the support view of an account (read-only, with a
 *   reason, logged), the switches, the system messages and the audit log.
 * - Payments (section 22): a payment found by its receipt or credit note
 *   number, with its parts, transfers, refunds, disputes and recoveries
 *   (each look logged with its reason), and a refund of it, which the
 *   worker then sends to the provider.
 *
 * Every action is written to the audit log in its transaction; every look
 * at an account, a report or content is written there too.
 */

export interface AdminRouteDeps {
  config: ApiConfig;
  db: Database;
  emails: EmailOutbox;
  storage: Storage;
  jobs: Pick<PaymentJobs, 'queueRefund'>;
  /** Empties the CDN's copies of a locked page's pictures (section 29). */
  mediaJobs: MediaJobs;
  /** Tells open channel pages that a message was locked or unlocked (F-98 point 4). */
  channelEvents?: ChannelEvents;
  now: () => Date;
}

const MODERATE = {
  auth: 'second_factor',
  tenancy: { kind: 'platform', may: 'moderate' },
} as const;
const ADMINISTER = {
  auth: 'second_factor',
  tenancy: { kind: 'platform', may: 'administer' },
} as const;

const PRIVATE = 'private, no-store';
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const unprocessable = (code: string, message: string) => new ApiError(422, code, message);
const conflict = (code: string, message: string) => new ApiError(409, code, message);

// ── Shapes ──────────────────────────────────────────────────────────────

const contentRef = z.object({
  type: z.enum(CONTENT_TARGETS),
  creatorId: z.uuid(),
  id: z.uuid(),
});
const lockRef = z.discriminatedUnion('type', [
  contentRef,
  z.object({ type: z.literal('user'), id: z.uuid() }),
]);
/**
 * Content the moderation opens to review it. A message of the inbox only
 * on its own, never its conversation (F-73 point 11).
 */
const reviewRef = z.object({
  type: z.enum(CONTENT_TARGETS),
  creatorId: z.uuid(),
  id: z.uuid(),
});

const contentView = z.object({
  type: z.enum(CONTENT_TARGETS),
  creatorId: z.string(),
  id: z.string(),
});
const lockView = z.union([contentView, z.object({ type: z.literal('user'), id: z.string() })]);
const person = z.object({ id: z.string(), email: z.string() });

const queueItemView = z.object({
  id: z.string(),
  kind: z.enum(REPORT_KINDS),
  status: z.enum(REPORT_STATUSES),
  target: contentView,
  targetTitle: z.string().nullable(),
  creatorSlug: z.string(),
  pageName: z.string().nullable(),
  /** The reason a person named (F-49, point 1); null for copyright and spot checks. */
  reason: z.enum(REPORT_REASONS).nullable(),
  description: z.string().nullable(),
  createdAt: z.date(),
  dueAt: z.date(),
  closedAt: z.date().nullable(),
  /** Open past its deadline. */
  overdue: z.boolean(),
});

const stateView = z.object({
  exists: z.boolean(),
  deleted: z.boolean(),
  lockedAt: z.date().nullable(),
  pageLockedAt: z.date().nullable(),
  ownerLockedAt: z.date().nullable(),
});

const actionView = z.object({
  id: z.string(),
  kind: z.enum(['lock', 'unlock', 'dismiss']),
  target: lockView,
  reason: z.string(),
  actor: person,
  reportId: z.string().nullable(),
  createdAt: z.date(),
});

const reportView = queueItemView.extend({
  reporter: person.nullable(),
  rightsHolder: z.string().nullable(),
  work: z.string().nullable(),
  media: z
    .object({
      id: z.string(),
      purpose: z.string(),
      status: z.string(),
      contentType: z.string().nullable(),
      fileName: z.string(),
      deleted: z.boolean(),
    })
    .nullable(),
  targetState: stateView,
  closedBy: person.nullable(),
  history: z.array(actionView),
});

const reasonBody = z.object({ reason: z.string().max(10_000) });

/** An appeal against a lock in the moderation's queue (F-49, point 5). */
const appealView = z.object({
  id: z.string(),
  target: lockView,
  targetName: z.string().nullable(),
  creatorSlug: z.string().nullable(),
  pageName: z.string().nullable(),
  lockReason: z.string(),
  lockedAt: z.date(),
  lockedBy: person,
  /** The lock it answers still holds. */
  lockHolds: z.boolean(),
  text: z.string(),
  filedAt: z.date(),
  outcome: z.enum(APPEAL_OUTCOMES).nullable(),
  decidedAt: z.date().nullable(),
  decidedBy: person.nullable(),
  decisionReason: z.string().nullable(),
});

function toAppealView(item: AppealQueueItem): z.infer<typeof appealView> {
  return {
    ...item,
    target: { ...item.target },
    // Only filed appeals are in the queue.
    text: item.text ?? '',
    filedAt: item.filedAt ?? item.lockedAt,
  };
}

const fileView = z.object({
  id: z.string(),
  purpose: z.string(),
  fileName: z.string(),
  contentType: z.string().nullable(),
  status: z.string(),
  /** Versions the media link of the review opens. */
  variants: z.array(z.string()),
});

const reviewView = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('post'),
    title: z.string(),
    kind: z.string(),
    status: z.string(),
    publishedAt: z.date().nullable(),
    freeBody: z.string(),
    lockedBody: z.string(),
    linkUrl: z.string().nullable(),
    pollOptions: z.array(z.string()),
    files: z.array(fileView),
    lockedAt: z.date().nullable(),
  }),
  z.object({
    type: z.literal('product'),
    name: z.string(),
    description: z.string(),
    files: z.array(fileView),
    lockedAt: z.date().nullable(),
  }),
  z.object({
    type: z.literal('page'),
    name: z.string(),
    tagline: z.string(),
    about: z.string(),
    publishedAt: z.date().nullable(),
    files: z.array(fileView),
    lockedAt: z.date().nullable(),
  }),
  z.object({
    type: z.literal('message'),
    /** Who wrote it: the fan, or the page's team. */
    author: z.enum(MESSAGE_AUTHORS),
    /** Null once the sender's account is deleted (F-73 point 12). */
    body: z.string().nullable(),
    createdAt: z.date(),
    /** Its attachment, if any. */
    files: z.array(fileView),
    lockedAt: z.date().nullable(),
  }),
  z.object({
    type: z.literal('comment'),
    /** Written by a fan, or by the page's team under its name (F-46). */
    author: z.enum(['fan', 'creator']),
    /** Null once deleted, also with the account of its author. */
    body: z.string().nullable(),
    createdAt: z.date(),
    /** The post it stands under. */
    postId: z.string(),
    postTitle: z.string(),
    /** An answer: the comment it answers. */
    parentId: z.string().nullable(),
    files: z.array(fileView),
    lockedAt: z.date().nullable(),
  }),
  z.object({
    type: z.literal('forum_topic'),
    /** Written by a fan, or by the page's team under its name (F-95). */
    author: z.enum(['fan', 'creator']),
    /** Null once deleted, also with the account of its author. */
    title: z.string().nullable(),
    body: z.string().nullable(),
    linkUrl: z.string().nullable(),
    pollOptions: z.array(z.string()),
    createdAt: z.date(),
    /** The area of the forum it stands in. */
    forumName: z.string(),
    files: z.array(fileView),
    lockedAt: z.date().nullable(),
  }),
  z.object({
    type: z.literal('forum_reply'),
    author: z.enum(['fan', 'creator']),
    /** Null once deleted, also with the account of its author. */
    body: z.string().nullable(),
    createdAt: z.date(),
    /** The topic it answers; its title is null once the topic is deleted. */
    topicId: z.string(),
    topicTitle: z.string().nullable(),
    /** The answer it answers, if any. */
    parentId: z.string().nullable(),
    files: z.array(fileView),
    lockedAt: z.date().nullable(),
  }),
  z.object({
    type: z.literal('channel_message'),
    /** Written by a fan, or by the page's team under its name (F-98). */
    author: z.enum(['fan', 'creator']),
    /** Null once deleted, also with the account of its author. */
    body: z.string().nullable(),
    createdAt: z.date(),
    /** The channel it stands in. */
    channelName: z.string(),
    /** The message whose thread it answers; null in the channel itself. */
    parentId: z.string().nullable(),
    files: z.array(fileView),
    lockedAt: z.date().nullable(),
  }),
]);

const accountView = z.object({
  id: z.string(),
  email: z.string(),
  locale: z.string(),
  createdAt: z.date(),
  platformRole: z.enum(['admin', 'moderator']).nullable(),
  lockedAt: z.date().nullable(),
  /** When the person deleted the account (F-15); the address is then a placeholder. */
  deletedAt: z.date().nullable(),
  /** With the recovery codes still usable (F-34). */
  factors: z.object({
    passkeys: z.number().int(),
    totp: z.boolean(),
    recoveryCodesLeft: z.number().int(),
  }),
  providers: z.array(z.enum(['apple', 'google'])),
  /**
   * F-37 point 2: the date as given in the onboarding; fixed once a page's
   * payout is set up, unless support allowed one more change.
   */
  birthDate: z.object({
    date: z.string().nullable(),
    fixed: z.boolean(),
    unlocked: z.boolean(),
  }),
  creators: z.array(
    z.object({
      creatorId: z.string(),
      role: z.string(),
      slug: z.string(),
      pageName: z.string().nullable(),
      publishedAt: z.date().nullable(),
      lockedAt: z.date().nullable(),
      /** The plan (F-12); in stage 1 only an admin sets it. */
      plan: z.enum(CREATOR_PLANS),
      /** A-1: the payout account and the holder's identity check at the provider. */
      payout: supportPayoutView,
      /** Section 27: the review before the first payout, holds and why transfers wait. */
      control: payoutControlView,
    }),
  ),
  history: z.array(actionView),
});

const switchView = z.object({
  key: z.enum(PLATFORM_SWITCHES),
  enabled: z.boolean(),
  description: z.string(),
  updatedAt: z.date(),
});

const systemMessageView = z.object({
  id: z.string(),
  textDe: z.string(),
  textEn: z.string(),
  startsAt: z.date(),
  endsAt: z.date().nullable(),
  createdAt: z.date(),
});

const auditView = z.object({
  id: z.string(),
  occurredAt: z.date(),
  actorUserId: z.string().nullable(),
  actorService: z.string().nullable(),
  actorEmail: z.string().nullable(),
  action: z.string(),
  targetType: z.string(),
  targetId: z.string().nullable(),
  creatorId: z.string().nullable(),
  reason: z.string(),
  metadata: z.unknown(),
});

/** Minor units of the payment's currency; at most what the payment had. */
const minor = z.number().int();

const partsView = z.object({
  tax: minor,
  platformFee: minor,
  paymentFee: minor,
  creatorShare: minor,
});

const transferView = z.object({
  id: z.string(),
  kind: z.enum(['share', 'recovery_return']),
  amount: minor,
  /** What is sent once the creator's debts kept their part; null until fixed. */
  sendAmount: minor.nullable(),
  /** What the creator's debts keep of it, as it stands (fixed once sendAmount is). */
  withheld: z.number().int().nonnegative(),
  status: z.enum(['scheduled', 'sent', 'failed', 'settled']),
  dueAt: z.date(),
  sentAt: z.date().nullable(),
  providerTransferId: z.string().nullable(),
  /** The provider's answer to the last failed attempt. */
  lastError: z.string().nullable(),
});

const refundView = z.object({
  id: z.string(),
  amount: minor,
  status: z.enum(['pending', 'succeeded', 'failed', 'canceled']),
  origin: z.enum(['admin', 'automatic', 'provider']),
  reason: z.string().nullable(),
  /** The admin who asked for it. */
  requestedBy: person.nullable(),
  providerRefundId: z.string().nullable(),
  failureReason: z.string().nullable(),
  /** Set once booked. */
  full: z.boolean().nullable(),
  endsAccess: z.boolean().nullable(),
  parts: partsView.nullable(),
  creditNoteNumber: z.string().nullable(),
  createdAt: z.date(),
  succeededAt: z.date().nullable(),
});

const disputeView = z.object({
  id: z.string(),
  providerDisputeId: z.string(),
  amount: minor,
  reason: z.string(),
  providerStatus: z.string(),
  evidenceDueBy: z.date().nullable(),
  /** The provider took the money. */
  withdrawn: z.boolean(),
  parts: partsView.nullable(),
  fee: minor.nullable(),
  outcome: z.enum(['won', 'lost', 'closed']).nullable(),
  closedAt: z.date().nullable(),
  createdAt: z.date(),
});

const recoveryView = z.object({
  id: z.string(),
  kind: z.enum(['share', 'dispute_fee']),
  amount: minor,
  status: z.enum(['open', 'settled', 'lifted']),
  refundId: z.string().nullable(),
  disputeId: z.string().nullable(),
  /** Asked back from the sent transfer with a transfer reversal. */
  reverseAmount: minor,
  providerReversalId: z.string().nullable(),
  reversed: z.boolean(),
  reversalError: z.string().nullable(),
  liftedAt: z.date().nullable(),
  createdAt: z.date(),
});

const paymentRecordView = z.object({
  creatorId: z.string(),
  paymentId: z.string(),
  creator: z.object({ slug: z.string(), pageName: z.string().nullable() }),
  kind: z.enum([...ORDER_KINDS, 'membership']),
  /** The post's title, the product's or the tier's name; null once gone, also from the trash. */
  itemName: z.string().nullable(),
  /** Who paid; null for a guest without an account. */
  payer: z
    .object({
      id: z.string(),
      /** Null once the account is deleted (F-15). */
      email: z.string().nullable(),
      deleted: z.boolean(),
    })
    .nullable(),
  orderId: z.string().nullable(),
  subscriptionId: z.string().nullable(),
  /** The period a membership payment paid. */
  period: z.object({ start: z.date(), end: z.date() }).nullable(),
  paidAt: z.date(),
  receiptNumber: z.string().nullable(),
  providerPaymentId: z.string().nullable(),
  paymentMethod: z.string().nullable(),
  currency: z.string(),
  gross: minor,
  parts: partsView,
  /** What can still be refunded. */
  refundable: minor,
  /** The provider holds the money of an open dispute: no refund until it is decided. */
  disputeHeld: z.boolean(),
  transfers: z.array(transferView),
  refunds: z.array(refundView),
  disputes: z.array(disputeView),
  recoveries: z.array(recoveryView),
});

// ── Helpers ─────────────────────────────────────────────────────────────

function toQueueView(item: QueueItem, now: Date): z.infer<typeof queueItemView> {
  return { ...item, overdue: item.status === 'open' && isOverdue(item, now) };
}

function toActionView(action: ActionSummary): z.infer<typeof actionView> {
  return { ...action, target: { ...action.target } };
}

function toStateView(state: TargetState): z.infer<typeof stateView> {
  return { ...state };
}

/** The moderation's reason, as stored and sent; refused when empty or too long. */
export function checkedReason(text: string): string {
  const problem = decisionProblem(text);
  if (problem === 'reason_missing') {
    throw unprocessable(problem, 'Give the reason');
  }
  if (problem === 'reason_too_long') {
    throw unprocessable(problem, 'The reason is too long');
  }
  return normalizeModerationText(text);
}

/** Booked parts, or null while a refund or a dispute is not booked. */
function partsOrNull(row: {
  readonly tax: bigint | null;
  readonly platformFee: bigint | null;
  readonly paymentFee: bigint | null;
  readonly creatorShare: bigint | null;
}): z.infer<typeof partsView> | null {
  if (
    row.tax === null ||
    row.platformFee === null ||
    row.paymentFee === null ||
    row.creatorShare === null
  ) {
    return null;
  }
  return {
    tax: Number(row.tax),
    platformFee: Number(row.platformFee),
    paymentFee: Number(row.paymentFee),
    creatorShare: Number(row.creatorShare),
  };
}

function toTransferView(row: PaymentTransfer): z.infer<typeof transferView> {
  return {
    id: row.id,
    kind: row.kind,
    amount: Number(row.amount),
    sendAmount: row.sendAmount === null ? null : Number(row.sendAmount),
    withheld: Number(row.withheld),
    status: row.status,
    dueAt: row.dueAt,
    sentAt: row.sentAt,
    providerTransferId: row.providerTransferId,
    lastError: row.lastError,
  };
}

function toRefundView(
  row: RefundRow,
  people: ReadonlyMap<string, z.infer<typeof person>>,
): z.infer<typeof refundView> {
  return {
    id: row.id,
    amount: Number(row.amount),
    status: row.status,
    origin: row.origin,
    reason: row.reason,
    requestedBy: row.requestedBy === null ? null : (people.get(row.requestedBy) ?? null),
    providerRefundId: row.providerRefundId,
    failureReason: row.failureReason,
    full: row.full,
    endsAccess: row.endsAccess,
    parts: partsOrNull(row),
    creditNoteNumber: row.creditNoteNumber,
    createdAt: row.createdAt,
    succeededAt: row.succeededAt,
  };
}

function toDisputeView(row: DisputeRow): z.infer<typeof disputeView> {
  return {
    id: row.id,
    providerDisputeId: row.providerDisputeId,
    amount: Number(row.amount),
    reason: row.reason,
    providerStatus: row.providerStatus,
    evidenceDueBy: row.evidenceDueBy,
    withdrawn: row.withdrawalId !== null,
    parts: partsOrNull(row),
    fee: row.fee === null ? null : Number(row.fee),
    outcome: row.outcome,
    closedAt: row.closedAt,
    createdAt: row.createdAt,
  };
}

function toRecoveryView(row: ShareRecoveryRow): z.infer<typeof recoveryView> {
  return {
    id: row.id,
    kind: row.kind,
    amount: Number(row.amount),
    status: row.status,
    refundId: row.refundId,
    disputeId: row.disputeId,
    reverseAmount: Number(row.reverseAmount),
    providerReversalId: row.providerReversalId,
    reversed: row.reversalBookingId !== null,
    reversalError: row.reversalError,
    liftedAt: row.liftedAt,
    createdAt: row.createdAt,
  };
}

function itemNameOf(record: PaymentRecord): string | null {
  const { item } = record;
  if (item === null) return null;
  switch (item.kind) {
    case 'post':
      return item.title;
    case 'product':
      return item.name;
    case 'membership':
      return item.tierName;
    case 'tip':
    case 'message':
    case 'attachment':
      return null;
  }
}

/** The refund's reason as stored, on one line; refused when empty or too long. */
function checkedRefundReason(text: string): string {
  const problem = refundReasonProblem(text);
  if (problem === 'reason_missing') {
    throw unprocessable(problem, 'Give the reason');
  }
  if (problem === 'reason_too_long') {
    throw unprocessable(problem, 'The reason is too long');
  }
  return normalizeRefundReason(text);
}

export const adminRoutes: FastifyPluginAsyncZod<AdminRouteDeps> = async (
  app,
  { config, db, emails, storage, jobs, mediaJobs, channelEvents, now },
) => {
  const deadlines = {
    reportHours: config.moderation.reportDueHours,
    spotCheckHours: config.moderation.spotCheckDueHours,
  };
  const requestOf = (request: FastifyRequest) => ({ requestId: request.id });

  /** The admin's view of one payment; null for no payment of this creator. */
  async function paymentView(
    creatorId: string,
    paymentId: string,
  ): Promise<z.infer<typeof paymentRecordView> | null> {
    const tenant = db.forCreator(creatorId);
    const record = await paymentRecordOf(tenant, paymentId);
    if (record === null) return null;
    const payerId = record.owner.kind === 'order' ? record.owner.buyerId : record.owner.userId;
    const peopleIds = [
      ...new Set(
        record.refunds.flatMap((row) => (row.requestedBy === null ? [] : [row.requestedBy])),
      ),
    ];
    const [creator, page, payer, staff] = await Promise.all([
      tenant.creator.findUniqueOrThrow({ where: { id: creatorId }, select: { slug: true } }),
      tenant.page.findUnique({ where: { creatorId }, select: { name: true } }),
      payerId === null ? Promise.resolve(null) : db.accounts.findUser(payerId),
      Promise.all(peopleIds.map((id) => db.accounts.findUser(id))),
    ]);
    const people = new Map(
      staff.flatMap((user) =>
        user === null ? [] : [[user.id, { id: user.id, email: user.email }]],
      ),
    );
    const { split, owner } = record;
    return {
      creatorId,
      paymentId,
      creator: { slug: creator.slug, pageName: page?.name ?? null },
      kind: owner.kind === 'order' ? owner.orderKind : 'membership',
      itemName: itemNameOf(record),
      payer:
        payerId === null
          ? null
          : {
              id: payerId,
              email: payer === null || payer.anonymizedAt !== null ? null : payer.email,
              deleted: payer === null || payer.anonymizedAt !== null,
            },
      orderId: owner.kind === 'order' ? owner.orderId : null,
      subscriptionId: owner.kind === 'membership' ? owner.subscriptionId : null,
      period:
        owner.kind === 'membership' ? { start: owner.periodStart, end: owner.periodEnd } : null,
      paidAt: record.paidAt,
      receiptNumber: record.receiptNumber,
      providerPaymentId: record.providerPaymentId,
      paymentMethod: record.paymentMethod,
      currency: split.gross.currency,
      gross: Number(split.gross.amount),
      parts: {
        tax: Number(split.tax.amount),
        platformFee: Number(split.platformFee.amount),
        paymentFee: Number(split.paymentFee.amount),
        creatorShare: Number(split.creatorShare.amount),
      },
      refundable: Number(record.refundable.amount),
      disputeHeld: record.disputeHeld,
      transfers: record.transfers.map(toTransferView),
      refunds: record.refunds.map((row) => toRefundView(row, people)),
      disputes: record.disputes.map(toDisputeView),
      recoveries: record.recoveries.map(toRecoveryView),
    };
  }

  /**
   * Hands the refund to the worker at once. Should the queue be out of
   * reach, the worker's sweep of unsent refunds finds it within minutes;
   * the request does not fail for it.
   */
  async function queueRefund(request: FastifyRequest, refund: RefundRow) {
    if (refund.status !== 'pending' || refund.providerRefundId !== null) return;
    try {
      await jobs.queueRefund(refund.creatorId, refund.id);
    } catch (error) {
      request.log.error(
        { err: error, creatorId: refund.creatorId, refundId: refund.id },
        'refund not queued',
      );
    }
  }

  /** What a notice names: the account, or content by its name; null once the name is gone. */
  function concernsOf(target: LockRef, name: string | null) {
    if (target.type === 'user') return { type: 'account' } as const;
    return name === null ? null : ({ type: target.type, name } as const);
  }

  /**
   * Tells the person concerned of a lock or an unlock, with the reason
   * (A-4); a lock with the link to appeal it (F-49, point 5).
   */
  async function tell(
    action: 'lock' | 'unlock',
    target: LockRef,
    reason: string,
    appeal?: { token: string; expiresAt: Date },
  ) {
    const notice = await db.moderation.noticeOf(target);
    if (notice === null) return false;
    // Content whose name is gone cannot be named; the account still learns of it.
    const concerns = concernsOf(target, notice.name);
    if (concerns === null) return false;
    await emails.send({
      kind: 'moderation_notice',
      to: notice.email,
      locale: notice.locale,
      action,
      concerns,
      reason,
      ...(appeal === undefined
        ? {}
        : {
            appeal: {
              url: appealUrl(appeal.token),
              expiresAt: appeal.expiresAt.toISOString(),
              timeZone: PLATFORM_TIME_ZONE,
            },
          }),
    });
    return true;
  }

  /** The page of the appeal; the key stays in the fragment, which no server sees. */
  function appealUrl(token: string): string {
    const url = new URL('/widerspruch', config.webOrigin);
    url.hash = `token=${token}`;
    return url.href;
  }

  /**
   * Tells the people whose reports an action closed that it is dealt with
   * (F-49, point 6), without the reason. A failed e-mail does not undo the
   * decision; it is logged.
   */
  async function tellReporters(request: FastifyRequest, actionId: string) {
    let notices: ReportClosedNotice[];
    try {
      notices = await db.moderation.closedReportNotices(actionId);
    } catch (error) {
      request.log.error({ err: error, actionId }, 'reporters not told');
      return;
    }
    for (const notice of notices) {
      try {
        await emails.send({
          kind: 'report_closed',
          to: notice.email,
          locale: notice.locale,
          outcome: notice.outcome,
          concerns: { type: notice.type, name: notice.name },
        });
      } catch (error) {
        request.log.error({ err: error, actionId }, 'reporter not told');
      }
    }
  }

  /**
   * Staff accounts are locked by an admin only, and nobody locks their own:
   * the moderation must not lock itself out, or around another's check.
   */
  async function checkAccountTarget(request: FastifyRequest, target: LockRef) {
    if (target.type !== 'user') return;
    const staff = staffOf(request);
    if (target.id === staff.userId) {
      throw conflict('own_account', 'Staff cannot lock or unlock their own account');
    }
    const user = await db.accounts.findUser(target.id);
    if (
      user?.platformRole != null &&
      isPlatformRole(user.platformRole) &&
      !staffMay(staff.role, 'administer')
    ) {
      throw new ApiError(403, 'staff_only', 'Only an admin locks platform staff');
    }
  }

  const lockResultView = z.object({
    actionId: z.string(),
    closedReports: z.number().int(),
    endedSessions: z.number().int(),
    /** Whether the person concerned was told by e-mail. */
    notified: z.boolean(),
  });

  async function changeLock(
    request: FastifyRequest,
    kind: 'lock' | 'unlock',
    target: LockRef,
    reasonText: string,
    reportId?: string,
  ): Promise<z.infer<typeof lockResultView>> {
    const reason = checkedReason(reasonText);
    await checkAccountTarget(request, target);
    const at = now();
    // A lock opens its appeal; the key goes to the person concerned only.
    const appeal =
      kind === 'lock'
        ? { token: newToken(), expiresAt: appealExpiresAt(at, config.moderation.appealMonths) }
        : undefined;
    const input = {
      target,
      reason,
      actorUserId: staffOf(request).userId,
      now: at,
      ...(reportId === undefined ? {} : { reportId }),
      ...(appeal === undefined
        ? {}
        : { appeal: { tokenHash: hashToken(appeal.token), expiresAt: appeal.expiresAt } }),
      ...requestOf(request),
    };
    const result =
      kind === 'lock' ? await db.moderation.lock(input) : await db.moderation.unlock(input);
    switch (result.status) {
      case 'not_found':
        throw notFound();
      case 'already':
        throw kind === 'lock'
          ? conflict('already_locked', 'This is locked already')
          : conflict('not_locked', 'This is not locked');
      case 'report_mismatch':
        throw conflict('report_mismatch', 'The report is closed or names something else');
      case 'done':
        if (kind === 'lock') await purgeLockedPictures(request, target);
        await tellChannel(request, target);
        if (result.closedReports > 0) await tellReporters(request, result.actionId);
        return {
          actionId: result.actionId,
          closedReports: result.closedReports,
          endedSessions: result.endedSessions,
          notified: await tell(kind, target, reason, appeal),
        };
    }
  }

  /**
   * Open channel pages read a locked or unlocked message again, so it leaves
   * or comes back at once. A lost word only costs the page a refresh.
   */
  async function tellChannel(request: FastifyRequest, target: LockRef): Promise<void> {
    if (target.type !== 'channel_message' || channelEvents === undefined) return;
    try {
      const message = await db.forCreator(target.creatorId).chatMessage.findUnique({
        where: { id: target.id },
        select: { channelId: true, parentId: true },
      });
      if (message === null) return;
      await channelEvents.say({
        creatorId: target.creatorId,
        channelId: message.channelId,
        messageId: target.id,
        parentId: message.parentId,
      });
    } catch (error) {
      request.log.warn({ err: error, messageId: target.id }, 'channel event not sent');
    }
  }

  /**
   * A locked page's profile and cover pictures are for its team only (A-4),
   * so their copies leave Cloudflare's cache. Locking an account locks the
   * pages it owns. Unlocking needs nothing: errors are never cached. Other
   * content has no picture that caches keep.
   */
  async function purgeLockedPictures(request: FastifyRequest, target: LockRef): Promise<void> {
    let creatorIds: string[];
    if (target.type === 'page') {
      creatorIds = [target.creatorId];
    } else if (target.type === 'user') {
      const { creators } = await db.onboarding.ownCreatorsOf(target.id);
      creatorIds = creators.map((creator) => creator.creatorId);
    } else {
      return;
    }
    await queuePurges(
      mediaJobs,
      request.log,
      creatorIds.map((creatorId) => ({ creatorId, mediaId: null })),
    );
  }

  // ── Moderation ──────────────────────────────────────────────────────

  app.get(
    '/v1/admin/queue',
    {
      config: MODERATE,
      schema: {
        tags: ['Admin'],
        summary: 'Open reports by deadline, or closed ones, newest first (A-3)',
        querystring: z.object({
          status: z.enum(['open', 'closed']).default('open'),
          offset: z.coerce.number().int().min(0).max(100_000).default(0),
          limit: z.coerce.number().int().min(1).max(100).default(50),
        }),
        response: {
          200: z.object({ items: z.array(queueItemView), total: z.number().int() }),
        },
      },
    },
    async (request, reply) => {
      const at = now();
      const { items, total } = await db.moderation.queue(request.query);
      reply.header('cache-control', PRIVATE);
      return { items: items.map((item) => toQueueView(item, at)), total };
    },
  );

  app.get(
    '/v1/admin/reports/:reportId',
    {
      config: MODERATE,
      schema: {
        tags: ['Admin'],
        summary: 'One report with who sent it, the state of its content and its history',
        params: z.object({ reportId: z.uuid() }),
        response: { 200: reportView },
      },
    },
    async (request, reply) => {
      const report = await db.moderation.reportById(request.params.reportId);
      if (report === null) throw notFound();
      await db.audit({
        actor: { kind: 'user', userId: staffOf(request).userId },
        action: 'moderation.report_viewed',
        target: { type: 'report', id: report.id },
        creatorId: report.target.creatorId,
        reason: 'Bearbeitung einer Meldung (A-3, A-5)',
        ...requestOf(request),
      });
      reply.header('cache-control', PRIVATE);
      return {
        ...toQueueView(report, now()),
        reporter: report.reporter,
        rightsHolder: report.rightsHolder,
        work: report.work,
        media: report.media,
        targetState: toStateView(report.targetState),
        closedBy: report.closedBy,
        history: report.history.map(toActionView),
      };
    },
  );

  app.get(
    '/v1/admin/targets',
    {
      config: MODERATE,
      schema: {
        tags: ['Admin'],
        summary: 'The state of content or an account and every action on it',
        querystring: z.object({
          type: z.enum(LOCK_TARGETS),
          id: z.uuid(),
          creatorId: z.uuid().optional(),
        }),
        response: { 200: z.object({ state: stateView, history: z.array(actionView) }) },
      },
    },
    async (request, reply) => {
      const { type, id, creatorId } = request.query;
      let target: LockRef;
      if (type === 'user') target = { type, id };
      else if (creatorId === undefined) throw unprocessable('creator_missing', 'Name the creator');
      else target = { type, id, creatorId };
      const [state, history] = await Promise.all([
        db.moderation.stateOf(target),
        db.moderation.historyOf(target, 50),
      ]);
      if (!state.exists) throw notFound();
      reply.header('cache-control', PRIVATE);
      return { state: toStateView(state), history: history.map(toActionView) };
    },
  );

  app.post(
    '/v1/admin/locks',
    {
      config: MODERATE,
      schema: {
        tags: ['Admin'],
        summary: 'Locks content or an account and tells the person concerned why (A-4)',
        body: reasonBody.extend({ target: lockRef, reportId: z.uuid().optional() }),
        response: { 200: lockResultView },
      },
    },
    async (request) => {
      const { target, reason, reportId } = request.body;
      return changeLock(request, 'lock', target, reason, reportId);
    },
  );

  app.post(
    '/v1/admin/unlocks',
    {
      config: MODERATE,
      schema: {
        tags: ['Admin'],
        summary: 'Lifts a lock and tells the person concerned why (A-4)',
        body: reasonBody.extend({ target: lockRef }),
        response: { 200: lockResultView },
      },
    },
    async (request) => changeLock(request, 'unlock', request.body.target, request.body.reason),
  );

  app.post(
    '/v1/admin/reports/:reportId/dismiss',
    {
      config: MODERATE,
      schema: {
        tags: ['Admin'],
        summary: 'Closes a report without a lock, with the moderation’s note',
        params: z.object({ reportId: z.uuid() }),
        body: reasonBody,
        response: { 200: z.object({ actionId: z.string() }) },
      },
    },
    async (request) => {
      const result = await db.moderation.dismiss({
        reportId: request.params.reportId,
        reason: checkedReason(request.body.reason),
        actorUserId: staffOf(request).userId,
        now: now(),
        ...requestOf(request),
      });
      switch (result.status) {
        case 'not_found':
          throw notFound();
        case 'closed':
          throw conflict('report_closed', 'The report is closed');
        case 'done':
          await tellReporters(request, result.actionId);
          return { actionId: result.actionId };
      }
    },
  );

  // ── Appeals (F-49, point 5) ─────────────────────────────────────────

  app.get(
    '/v1/admin/appeals',
    {
      config: MODERATE,
      schema: {
        tags: ['Admin'],
        summary: 'Appeals against locks: open ones oldest first, or decided ones newest first',
        querystring: z.object({
          status: z.enum(['open', 'decided']).default('open'),
          offset: z.coerce.number().int().min(0).max(100_000).default(0),
          limit: z.coerce.number().int().min(1).max(100).default(50),
        }),
        response: {
          200: z.object({ items: z.array(appealView), total: z.number().int() }),
        },
      },
    },
    async (request, reply) => {
      const { items, total } = await db.moderation.appeals.queue(request.query);
      reply.header('cache-control', PRIVATE);
      return { items: items.map(toAppealView), total };
    },
  );

  app.post(
    '/v1/admin/appeals/:appealId/decide',
    {
      config: MODERATE,
      schema: {
        tags: ['Admin'],
        summary:
          'Decides an appeal: granting lifts the lock, rejecting keeps it. Not by the person who locked',
        params: z.object({ appealId: z.uuid() }),
        body: reasonBody.extend({ outcome: z.enum(APPEAL_OUTCOMES) }),
        response: { 200: z.object({ unlocked: z.boolean(), notified: z.boolean() }) },
      },
    },
    async (request) => {
      const reason = checkedReason(request.body.reason);
      const { outcome } = request.body;
      const result = await db.moderation.appeals.decide({
        appealId: request.params.appealId,
        outcome,
        reason,
        actorUserId: staffOf(request).userId,
        now: now(),
        ...requestOf(request),
      });
      switch (result.status) {
        case 'not_found':
          throw notFound();
        case 'decided':
          throw conflict('appeal_decided', 'The appeal is decided');
        case 'same_person':
          throw conflict('same_person', 'Another person decides the appeal against your lock');
        case 'done':
          break;
      }
      // Granted: the unlock tells the person concerned, as any unlock does.
      if (outcome === 'granted') {
        return {
          unlocked: result.unlocked,
          notified: result.unlocked ? await tell('unlock', result.target, reason) : false,
        };
      }
      const notice = await db.moderation.noticeOf(result.target);
      const concerns = notice === null ? null : concernsOf(result.target, notice.name);
      if (notice === null || concerns === null) return { unlocked: false, notified: false };
      await emails.send({
        kind: 'appeal_rejected',
        to: notice.email,
        locale: notice.locale,
        concerns,
        reason,
      });
      return { unlocked: false, notified: true };
    },
  );

  app.post(
    '/v1/admin/spot-checks',
    {
      config: MODERATE,
      schema: {
        tags: ['Admin'],
        summary: 'Draws uploads nobody checked yet into the queue (A-2)',
        response: { 200: z.object({ drawn: z.number().int() }) },
      },
    },
    async (request) => {
      const at = now();
      const { spotCheckSize, spotCheckDays } = config.moderation;
      const drawn = await db.moderation.drawSpotChecks({
        now: at,
        since: new Date(at.getTime() - spotCheckDays * DAY_MS),
        size: spotCheckSize,
        dueAt: reportDueAt('spot_check', at, deadlines),
        actorUserId: staffOf(request).userId,
        ...requestOf(request),
      });
      return { drawn };
    },
  );

  // ── The review of content (A-3, A-4) ───────────────────────────────────

  /** The uploads content shows, as the review may open them. */
  function filesOf(
    rows: readonly {
      id: string;
      purpose: string;
      fileName: string;
      contentType: string | null;
      status: string;
      variants: unknown;
    }[],
  ): z.infer<typeof fileView>[] {
    return rows.map(({ variants, ...file }) => ({
      ...file,
      variants: file.status === 'ready' ? storedVariants.parse(variants).map((v) => v.name) : [],
    }));
  }

  const FILE_FIELDS = {
    id: true,
    purpose: true,
    fileName: true,
    contentType: true,
    status: true,
    variants: true,
  } as const;

  app.get(
    '/v1/admin/content/:type/:creatorId/:id',
    {
      config: MODERATE,
      schema: {
        tags: ['Admin'],
        summary: 'Reported or locked content as it is, for the moderation; each look is logged',
        params: reviewRef,
        response: { 200: reviewView },
      },
    },
    async (request, reply) => {
      const target = request.params;
      const seen = await app.access.review(viewerFor(request.viewer), target, request.id);
      if (!seen.allowed) throw notFound();
      const tenant = db.forCreator(target.creatorId);
      reply.header('cache-control', PRIVATE);
      switch (target.type) {
        case 'post': {
          const post = await tenant.post.findUnique({
            where: { id: target.id },
            select: {
              title: true,
              kind: true,
              status: true,
              publishedAt: true,
              freeBody: true,
              lockedBody: true,
              linkUrl: true,
              lockedAt: true,
              pollOptions: { orderBy: { position: 'asc' }, select: { label: true } },
              media: { orderBy: { position: 'asc' }, select: { media: { select: FILE_FIELDS } } },
            },
          });
          if (post === null) throw notFound();
          const { pollOptions, media, ...rest } = post;
          return {
            type: 'post' as const,
            ...rest,
            pollOptions: pollOptions.map((option) => option.label),
            files: filesOf(media.map((link) => link.media)),
          };
        }
        case 'product': {
          const product = await tenant.product.findUnique({
            where: { id: target.id },
            select: {
              name: true,
              description: true,
              lockedAt: true,
              files: { orderBy: { position: 'asc' }, select: { media: { select: FILE_FIELDS } } },
              image: { select: FILE_FIELDS },
            },
          });
          if (product === null) throw notFound();
          const { files, image, ...rest } = product;
          // The picture on its card first (F-91), then what it delivers.
          return {
            type: 'product' as const,
            ...rest,
            files: filesOf([
              ...(image === null ? [] : [image]),
              ...files.map((link) => link.media),
            ]),
          };
        }
        case 'page': {
          const [page, creator] = await Promise.all([
            tenant.page.findUnique({
              where: { creatorId: target.creatorId },
              select: {
                name: true,
                tagline: true,
                about: true,
                publishedAt: true,
                avatar: { select: FILE_FIELDS },
                cover: { select: FILE_FIELDS },
              },
            }),
            tenant.creator.findUnique({
              where: { id: target.creatorId },
              select: { lockedAt: true },
            }),
          ]);
          if (page === null) throw notFound();
          const { avatar, cover, ...rest } = page;
          return {
            type: 'page' as const,
            ...rest,
            files: filesOf([avatar, cover].filter((file) => file !== null)),
            lockedAt: creator?.lockedAt ?? null,
          };
        }
        case 'message': {
          const message = await tenant.message.findUnique({
            where: { id: target.id },
            select: {
              author: true,
              body: true,
              createdAt: true,
              lockedAt: true,
              attachment: { select: { media: { select: FILE_FIELDS } } },
            },
          });
          if (message === null) throw notFound();
          const { attachment, ...rest } = message;
          return {
            type: 'message' as const,
            ...rest,
            files: filesOf(attachment === null ? [] : [attachment.media]),
          };
        }
        case 'comment': {
          const comment = await tenant.postComment.findUnique({
            where: { id: target.id },
            select: {
              asCreator: true,
              body: true,
              createdAt: true,
              postId: true,
              parentId: true,
              lockedAt: true,
              post: { select: { title: true } },
            },
          });
          if (comment === null) throw notFound();
          const { asCreator, post, ...rest } = comment;
          return {
            type: 'comment' as const,
            ...rest,
            author: asCreator ? ('creator' as const) : ('fan' as const),
            postTitle: post.title,
            files: [],
          };
        }
        case 'forum_topic': {
          const topic = await tenant.forumTopic.findUnique({
            where: { id: target.id },
            select: {
              asCreator: true,
              title: true,
              body: true,
              linkUrl: true,
              createdAt: true,
              lockedAt: true,
              forum: { select: { name: true } },
              options: { orderBy: { position: 'asc' }, select: { label: true } },
              media: { orderBy: { position: 'asc' }, select: { media: { select: FILE_FIELDS } } },
            },
          });
          if (topic === null) throw notFound();
          const { asCreator, forum, options, media, ...rest } = topic;
          return {
            type: 'forum_topic' as const,
            ...rest,
            author: asCreator ? ('creator' as const) : ('fan' as const),
            forumName: forum.name,
            pollOptions: options.map((option) => option.label),
            files: filesOf(media.map((link) => link.media)),
          };
        }
        case 'forum_reply': {
          const answer = await tenant.forumReply.findUnique({
            where: { id: target.id },
            select: {
              asCreator: true,
              body: true,
              createdAt: true,
              topicId: true,
              parentId: true,
              lockedAt: true,
              topic: { select: { title: true } },
            },
          });
          if (answer === null) throw notFound();
          const { asCreator, topic, ...rest } = answer;
          return {
            type: 'forum_reply' as const,
            ...rest,
            author: asCreator ? ('creator' as const) : ('fan' as const),
            topicTitle: topic.title,
            files: [],
          };
        }
        case 'channel_message': {
          const message = await tenant.chatMessage.findUnique({
            where: { id: target.id },
            select: {
              asCreator: true,
              body: true,
              createdAt: true,
              parentId: true,
              lockedAt: true,
              channel: { select: { name: true } },
              pictures: {
                orderBy: { position: 'asc' },
                select: { media: { select: FILE_FIELDS } },
              },
            },
          });
          if (message === null) throw notFound();
          const { asCreator, channel, pictures, ...rest } = message;
          return {
            type: 'channel_message' as const,
            ...rest,
            author: asCreator ? ('creator' as const) : ('fan' as const),
            channelName: channel.name,
            files: filesOf(pictures.map((link) => link.media)),
          };
        }
      }
    },
  );

  app.get(
    '/v1/admin/media/:creatorId/:mediaId/:variant',
    {
      config: MODERATE,
      schema: {
        tags: ['Admin'],
        summary: 'Opens an upload of reported, locked or drawn content for the moderation',
        params: z.object({
          creatorId: z.uuid(),
          mediaId: z.uuid(),
          variant: z.string().regex(/^[a-z0-9][a-z0-9-]{0,31}$/),
        }),
      },
    },
    async (request, reply) => {
      const { creatorId, mediaId, variant } = request.params;
      const file = { creatorId, mediaId, variant };
      const seen = await app.access.reviewMedia(viewerFor(request.viewer), file, request.id);
      if (!seen.allowed) throw notFound();
      const media = await db.forCreator(creatorId).media.findUnique({
        where: { id: mediaId },
        select: { fileName: true, variants: true },
      });
      const stored = storedVariants.parse(media?.variants ?? []).find((v) => v.name === variant);
      if (media === null || stored === undefined) throw notFound();
      const link = await storage.signDownload({
        key: mediaKey(creatorId, mediaId, variant),
        expiresInSeconds: config.signedUrlTtlSeconds,
        contentType: stored.contentType,
        // Never shown inside the admin area: a file of a stranger opens apart.
        disposition: 'attachment',
        fileName: media.fileName,
        signedAt: now(),
      });
      return reply
        .code(302)
        .header('location', link.url)
        .header('cache-control', PRIVATE)
        .header('referrer-policy', 'no-referrer')
        .send();
    },
  );

  // ── Administration ─────────────────────────────────────────────────────

  app.post(
    '/v1/admin/accounts/lookup',
    {
      config: ADMINISTER,
      schema: {
        tags: ['Admin'],
        summary: 'The support view of one account, read-only; each look is logged with its reason',
        body: reasonBody.extend({ account: z.string().trim().min(1).max(254) }),
        response: { 200: accountView },
      },
    },
    async (request, reply) => {
      const reason = checkedReason(request.body.reason);
      const { account } = request.body;
      const asId = z.uuid().safeParse(account);
      const user = asId.success
        ? await db.accounts.findUser(asId.data)
        : await db.accounts.findUserByEmail(account.toLowerCase());
      await db.audit({
        actor: { kind: 'user', userId: staffOf(request).userId },
        action: 'support.account_viewed',
        target: user === null ? { type: 'user' } : { type: 'user', id: user.id },
        reason,
        ...requestOf(request),
        metadata: { found: user !== null },
      });
      if (user === null) throw notFound();
      const [secondFactors, codes, providers, memberships, history, details] = await Promise.all([
        db.accounts.factorsOf(user.id),
        db.accounts.recoveryCodesOf(user.id),
        db.accounts.providersOf(user.id),
        db.onboarding.creatorsOf(user.id),
        db.moderation.historyOf({ type: 'user', id: user.id }, 50),
        db.onboarding.personalDetails(user.id),
      ]);
      const fixed = await Promise.all(
        memberships.map(({ creatorId }) => birthDateLockedOf(db.forCreator(creatorId), false)),
      );
      const creators = await Promise.all(
        memberships.map(async ({ creatorId, role }) => {
          const tenant = db.forCreator(creatorId);
          const [creator, page, payout, control] = await Promise.all([
            tenant.creator.findUniqueOrThrow({
              where: { id: creatorId },
              select: { slug: true, lockedAt: true, plan: true },
            }),
            tenant.page.findUnique({
              where: { creatorId },
              select: { name: true, publishedAt: true },
            }),
            supportPayoutOf(tenant),
            payoutControlOf(db, creatorId),
          ]);
          if (control === null)
            throw new Error(`The creator ${creatorId} vanished during the look`);
          return {
            creatorId,
            role,
            slug: creator.slug,
            pageName: page?.name ?? null,
            publishedAt: page?.publishedAt ?? null,
            lockedAt: creator.lockedAt,
            plan: creator.plan,
            payout,
            control,
          };
        }),
      );
      reply.header('cache-control', PRIVATE);
      return {
        id: user.id,
        email: user.email,
        locale: user.locale,
        createdAt: user.createdAt,
        platformRole: user.platformRole,
        lockedAt: user.lockedAt,
        deletedAt: user.anonymizedAt,
        factors: { ...secondFactors, recoveryCodesLeft: codes.left },
        providers,
        birthDate: {
          date:
            details === null || details.birthDate === null
              ? null
              : formatCalendarDate(details.birthDate),
          fixed: fixed.some(Boolean),
          unlocked: details?.birthDateUnlocked ?? false,
        },
        creators,
        history: history.map(toActionView),
      };
    },
  );

  app.post(
    '/v1/admin/accounts/:userId/birth-date/unlock',
    {
      config: ADMINISTER,
      schema: {
        tags: ['Admin'],
        summary:
          'Allows one more change of the birth date after the payout was set up (F-37); logged with the reason',
        params: z.object({ userId: z.uuid() }),
        body: reasonBody,
        response: { 200: z.object({ unlocked: z.literal(true) }) },
      },
    },
    async (request) => {
      const reason = checkedReason(request.body.reason);
      const unlocked = await db.onboarding.unlockBirthDate(request.params.userId, {
        actorUserId: staffOf(request).userId,
        reason,
        at: now(),
        ...requestOf(request),
      });
      if (!unlocked) throw notFound();
      return { unlocked: true as const };
    },
  );

  app.post(
    '/v1/admin/accounts/:userId/second-factor/reset',
    {
      config: ADMINISTER,
      schema: {
        tags: ['Admin'],
        summary:
          'Removes every second factor and recovery code and signs out every device, after the person proved who they are (F-34); logged with the reason',
        params: z.object({ userId: z.uuid() }),
        body: reasonBody,
        response: { 200: z.object({ reset: z.literal(true) }) },
      },
    },
    async (request) => {
      const reason = checkedReason(request.body.reason);
      const staff = staffOf(request);
      // Support never resets its own way in: another admin does.
      if (staff.userId === request.params.userId) {
        throw new ApiError(409, 'own_account', 'Another admin resets your second factor');
      }
      const reset = await db.accounts.resetSecondFactor(request.params.userId, {
        actorUserId: staff.userId,
        reason,
        at: now(),
        ...requestOf(request),
      });
      if (!reset) throw notFound();
      return { reset: true as const };
    },
  );

  app.put(
    '/v1/admin/creators/:creatorId/plan',
    {
      config: ADMINISTER,
      schema: {
        tags: ['Admin'],
        summary:
          'Sets the plan of a creator (F-12): in stage 1 only an admin does; logged with the reason',
        params: z.object({ creatorId: z.uuid() }),
        body: reasonBody.extend({ plan: z.enum(CREATOR_PLANS) }),
        response: {
          200: z.object({ plan: z.enum(CREATOR_PLANS), changed: z.boolean() }),
        },
      },
    },
    async (request) => {
      const reason = checkedReason(request.body.reason);
      const { plan } = request.body;
      const result = await db.pages.setPlan(request.params.creatorId, plan, {
        actorUserId: staffOf(request).userId,
        reason,
        ...requestOf(request),
      });
      if (result === null) throw notFound();
      return { plan, changed: result.changed };
    },
  );

  // ── Payments (section 22) ──────────────────────────────────────────────

  app.post(
    '/v1/admin/payments/lookup',
    {
      config: ADMINISTER,
      schema: {
        tags: ['Admin'],
        summary:
          'A payment found by its receipt or credit note number, with all that followed it; each look is logged with its reason',
        body: reasonBody.extend({ number: z.string().trim().min(1).max(32) }),
        response: {
          200: paymentRecordView.extend({
            /** Which document the number named. */
            document: z.enum(['receipt', 'credit_note']),
          }),
        },
      },
    },
    async (request, reply) => {
      const reason = checkedReason(request.body.reason);
      const { number } = request.body;
      const found = await db.reversals.paymentByNumber(number);
      await db.audit({
        actor: { kind: 'user', userId: staffOf(request).userId },
        action: 'support.payment_viewed',
        target: found === null ? { type: 'payment' } : { type: 'payment', id: found.paymentId },
        ...(found === null ? {} : { creatorId: found.creatorId }),
        reason,
        ...requestOf(request),
        metadata: { number, found: found?.document ?? null },
      });
      if (found === null) throw notFound();
      const view = await paymentView(found.creatorId, found.paymentId);
      if (view === null) throw notFound();
      reply.header('cache-control', PRIVATE);
      return { ...view, document: found.document };
    },
  );

  app.post(
    '/v1/admin/creators/:creatorId/payments/:paymentId/refunds',
    {
      config: ADMINISTER,
      schema: {
        tags: ['Admin'],
        summary:
          'Refunds a payment in full or in part, with a reason; the same request key returns the first refund',
        params: z.object({ creatorId: z.string(), paymentId: z.string() }),
        body: z.object({
          /** Minor units of the payment's currency. */
          amount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
          reason: z.string().max(10_000),
          /** Made once per refund the admin means; a repeat returns its refund. */
          requestKey: z.uuid(),
        }),
        response: {
          200: z.object({ refund: refundView, payment: paymentRecordView }),
          201: z.object({ refund: refundView, payment: paymentRecordView }),
        },
      },
    },
    async (request, reply) => {
      const { creatorId, paymentId } = request.params;
      const reason = checkedRefundReason(request.body.reason);
      if (!isUuid(creatorId) || !isUuid(paymentId)) throw notFound();
      const tenant = db.forCreator(creatorId);
      const before = await paymentRecordOf(tenant, paymentId);
      if (before === null) throw notFound();
      const staff = staffOf(request);
      let outcome: Awaited<ReturnType<typeof requestRefund>>;
      try {
        outcome = await requestRefund(tenant, {
          paymentId,
          amount: money(request.body.amount, before.split.gross.currency),
          origin: 'admin',
          requestedBy: staff.userId,
          reason,
          requestKey: `admin/${request.body.requestKey}`,
        });
      } catch (error) {
        if (!(error instanceof ReversalError)) throw error;
        switch (error.code) {
          case 'too_much':
            throw unprocessable('too_much', 'More than can still be refunded');
          case 'amount_invalid':
            throw unprocessable('amount_invalid', 'Give a positive amount');
          case 'disputed':
            throw conflict('disputed', 'The provider holds the money of an open dispute');
          case 'unanswered_in_full':
            // Its share was never the creator's: only the whole amount goes back (F-73).
            throw unprocessable('unanswered_in_full', 'An unanswered message is refunded in full');
          case 'conflict':
            throw conflict('request_key_used', 'The request key was used for another refund');
          default:
            throw error;
        }
      }
      const { created, refund } = outcome;
      if (created) {
        try {
          await db.audit({
            actor: { kind: 'user', userId: staff.userId },
            action: 'payment.refund_requested',
            target: { type: 'refund', id: refund.id },
            creatorId,
            reason,
            ...requestOf(request),
            metadata: {
              paymentId,
              amount: refund.amount.toString(),
              currency: refund.currency,
            },
          });
        } catch (error) {
          // No refund leaves without its entry in the audit log.
          await cancelRefund(tenant, refund.id);
          throw error;
        }
      }
      await queueRefund(request, refund);
      const payment = await paymentView(creatorId, paymentId);
      if (payment === null) throw notFound();
      const requester = await db.accounts.findUser(staff.userId);
      const people = new Map(
        requester === null ? [] : [[requester.id, { id: requester.id, email: requester.email }]],
      );
      reply.header('cache-control', PRIVATE);
      return reply
        .code(created ? 201 : 200)
        .send({ refund: toRefundView(refund, people), payment });
    },
  );

  app.get(
    '/v1/admin/switches',
    {
      config: ADMINISTER,
      schema: {
        tags: ['Admin'],
        summary: 'The switches of the platform (A-9)',
        response: { 200: z.object({ switches: z.array(switchView) }) },
      },
    },
    async (_request, reply) => {
      const rows = await db.featureFlags.list(PLATFORM_SWITCHES);
      reply.header('cache-control', PRIVATE);
      return {
        switches: rows.flatMap(({ key, ...row }) =>
          isPlatformSwitch(key) ? [{ ...row, key }] : [],
        ),
      };
    },
  );

  app.put(
    '/v1/admin/switches/:key',
    {
      config: ADMINISTER,
      schema: {
        tags: ['Admin'],
        summary: 'Switches a function on or off for everyone, with a reason (A-9)',
        params: z.object({ key: z.enum(PLATFORM_SWITCHES) }),
        body: reasonBody.extend({ enabled: z.boolean() }),
        response: { 200: switchView },
      },
    },
    async (request) => {
      const { key } = request.params;
      const reason = checkedReason(request.body.reason);
      const [current] = await db.featureFlags.list([key]);
      await db.featureFlags.set({
        key,
        enabled: request.body.enabled,
        description: current?.description ?? key,
        actorUserId: staffOf(request).userId,
        reason,
        ...requestOf(request),
      });
      const [changed] = await db.featureFlags.list([key]);
      if (changed === undefined) throw notFound();
      return { ...changed, key };
    },
  );

  app.get(
    '/v1/admin/system-messages',
    {
      config: ADMINISTER,
      schema: {
        tags: ['Admin'],
        summary: 'System messages shown now or later, and the last ended ones (A-9)',
        response: { 200: z.object({ messages: z.array(systemMessageView) }) },
      },
    },
    async (_request, reply) => {
      reply.header('cache-control', PRIVATE);
      return { messages: await db.moderation.systemMessages.list(now(), 20) };
    },
  );

  app.post(
    '/v1/admin/system-messages',
    {
      config: ADMINISTER,
      schema: {
        tags: ['Admin'],
        summary: 'Puts a band on every page of the platform, in German and English (A-9)',
        body: z.object({
          textDe: z.string().max(10_000),
          textEn: z.string().max(10_000),
          startsAt: z.coerce.date().optional(),
          endsAt: z.coerce.date().nullable().default(null),
        }),
        response: { 201: systemMessageView },
      },
    },
    async (request, reply) => {
      const at = now();
      const input = {
        textDe: request.body.textDe.trim(),
        textEn: request.body.textEn.trim(),
        startsAt: request.body.startsAt ?? at,
        endsAt: request.body.endsAt,
      };
      const problems = systemMessageProblems(input);
      const [first] = problems;
      if (first !== undefined) throw unprocessable(first, 'Check the system message');
      if (input.endsAt !== null && input.endsAt <= at) {
        throw unprocessable('ends_in_past', 'The end lies in the past');
      }
      const created = await db.moderation.systemMessages.create({
        ...input,
        actorUserId: staffOf(request).userId,
        ...requestOf(request),
      });
      return reply.code(201).send(created);
    },
  );

  app.post(
    '/v1/admin/system-messages/:messageId/end',
    {
      config: ADMINISTER,
      schema: {
        tags: ['Admin'],
        summary: 'Ends a system message now; one that has not started is withdrawn',
        params: z.object({ messageId: z.uuid() }),
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      const ended = await db.moderation.systemMessages.end({
        id: request.params.messageId,
        now: now(),
        actorUserId: staffOf(request).userId,
        ...requestOf(request),
      });
      if (!ended) throw notFound();
      return reply.code(204).send(null);
    },
  );

  app.get(
    '/v1/admin/audit',
    {
      config: ADMINISTER,
      schema: {
        tags: ['Admin'],
        summary: 'The audit log, newest first, page by page (A-10)',
        querystring: z.object({
          limit: z.coerce.number().int().min(1).max(200).default(50),
          beforeAt: z.coerce.date().optional(),
          beforeId: z.uuid().optional(),
          action: z
            .string()
            .regex(/^[a-z][a-z0-9_.]{0,99}$/)
            .optional(),
          creatorId: z.uuid().optional(),
          actorUserId: z.uuid().optional(),
        }),
        response: {
          200: z.object({
            entries: z.array(auditView),
            /** The cursor of the next page, or null at the end. */
            next: z.object({ beforeAt: z.date(), beforeId: z.string() }).nullable(),
          }),
        },
      },
    },
    async (request, reply) => {
      const { limit, beforeAt, beforeId, action, creatorId, actorUserId } = request.query;
      if ((beforeAt === undefined) !== (beforeId === undefined)) {
        throw unprocessable('cursor_invalid', 'Give both parts of the cursor or none');
      }
      const rows = await db.moderation.auditLog({
        limit: limit + 1,
        ...(beforeAt === undefined || beforeId === undefined
          ? {}
          : { before: { occurredAt: beforeAt, id: beforeId } }),
        ...(action === undefined ? {} : { action }),
        ...(creatorId === undefined ? {} : { creatorId }),
        ...(actorUserId === undefined ? {} : { actorUserId }),
      });
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      reply.header('cache-control', PRIVATE);
      return {
        entries: page.map(({ actor, ...row }) => ({
          ...row,
          actorUserId: actor.userId,
          actorService: actor.service,
        })),
        next:
          rows.length > limit && last !== undefined
            ? { beforeAt: last.occurredAt, beforeId: last.id }
            : null,
      };
    },
  );
};
