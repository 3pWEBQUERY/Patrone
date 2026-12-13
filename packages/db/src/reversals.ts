import {
  buildReversal,
  creatorOwes,
  disputeEffect,
  disputeFeeJournal,
  disputeJournal,
  liftPlan,
  money,
  offsetPlan,
  openAmount,
  openParts,
  paymentSplitOf,
  recoveryPlan,
  refundEffect,
  refundJournal,
  takeParts,
  takesAll,
  transferReversalJournal,
  type FeeBearer,
  type Money,
  type OpenParts,
  type OrderKind,
  type OwnTransfer,
  type PaymentPurpose,
  type PaymentSplit,
  type TakenParts,
} from '@aera/domain';
import type { PrismaClient } from './generated/prisma/client.js';
import { isCheckViolation, isUniqueViolation, translateDbError } from './errors.js';
import { loadJournal, postJournalWith } from './ledger.js';
import { findTransfer, transfersOfPayment, type TransferRow } from './payments.js';
import { takeReceiptNumber, ReceiptRace, withReceiptRetry } from './receipts.js';
import { isUuid, type TenantDb, type TenantModels } from './tenant.js';

/**
 * Refunds and disputes (section 22; PRD section 9, criterion 9; F-67).
 *
 * - A refund is asked for in Aera (an admin, later D-2) or found at the
 *   provider (its dashboard), and booked once the provider reports it
 *   succeeded: the amount is split over what is left of the payment
 *   (`takeParts`), booked as a refund, and a full refund of a purchase or
 *   of the period that runs now ends that access. A credit note number
 *   follows (`assignCreditNoteNumber`).
 * - A dispute is recorded when the provider reports it and booked when the
 *   provider withdraws the money: the withdrawal split like a refund, the
 *   provider's fee, and the end of the purchase or the membership whatever
 *   the amount. Won: the withdrawal (and a fee the provider returns) is
 *   reversed, a locked purchase opens again, and what the creator gave back
 *   goes back to them.
 * - What the creator owes for a refund or a dispute is a recovery: kept
 *   back from the payment's own transfer while unsent, taken back with a
 *   transfer reversal once sent, or left open and set off against the next
 *   transfers in that currency (`fixTransferAmount`).
 *
 * Everything that moves a creator's money here takes the creator's lock
 * first (`lockCreatorMoney`), so refunds, disputes, recoveries and fixing
 * the amount of a transfer take turns per creator.
 */

// ── Rows ────────────────────────────────────────────────────────────────

export type RefundStatus = 'pending' | 'succeeded' | 'failed' | 'canceled';
export type RefundOrigin = 'admin' | 'automatic' | 'provider';

export interface RefundRow {
  readonly id: string;
  readonly creatorId: string;
  readonly paymentId: string;
  readonly amount: bigint;
  readonly currency: string;
  readonly origin: RefundOrigin;
  readonly requestedBy: string | null;
  readonly reason: string | null;
  readonly status: RefundStatus;
  readonly providerRefundId: string | null;
  readonly failureReason: string | null;
  readonly tax: bigint | null;
  readonly platformFee: bigint | null;
  readonly paymentFee: bigint | null;
  readonly creatorShare: bigint | null;
  readonly full: boolean | null;
  readonly endsAccess: boolean | null;
  readonly bookingId: string | null;
  readonly creditNoteNumber: string | null;
  readonly succeededAt: Date | null;
  readonly mailedAt: Date | null;
  readonly createdAt: Date;
}

const REFUND = {
  id: true,
  creatorId: true,
  paymentId: true,
  amount: true,
  currency: true,
  origin: true,
  requestedBy: true,
  reason: true,
  status: true,
  providerRefundId: true,
  failureReason: true,
  tax: true,
  platformFee: true,
  paymentFee: true,
  creatorShare: true,
  full: true,
  endsAccess: true,
  bookingId: true,
  creditNoteNumber: true,
  succeededAt: true,
  mailedAt: true,
  createdAt: true,
} as const;

export type DisputeOutcome = 'won' | 'lost' | 'closed';

export interface DisputeRow {
  readonly id: string;
  readonly creatorId: string;
  readonly paymentId: string;
  readonly providerDisputeId: string;
  readonly amount: bigint;
  readonly currency: string;
  readonly reason: string;
  readonly providerStatus: string;
  readonly evidenceDueBy: Date | null;
  readonly tax: bigint | null;
  readonly platformFee: bigint | null;
  readonly paymentFee: bigint | null;
  readonly creatorShare: bigint | null;
  readonly withdrawalId: string | null;
  readonly fee: bigint | null;
  readonly feeBookingId: string | null;
  readonly outcome: DisputeOutcome | null;
  readonly closedAt: Date | null;
  readonly mailedAt: Date | null;
  readonly createdAt: Date;
}

const DISPUTE = {
  id: true,
  creatorId: true,
  paymentId: true,
  providerDisputeId: true,
  amount: true,
  currency: true,
  reason: true,
  providerStatus: true,
  evidenceDueBy: true,
  tax: true,
  platformFee: true,
  paymentFee: true,
  creatorShare: true,
  withdrawalId: true,
  fee: true,
  feeBookingId: true,
  outcome: true,
  closedAt: true,
  mailedAt: true,
  createdAt: true,
} as const;

export type ShareRecoveryKind = 'share' | 'dispute_fee';
export type ShareRecoveryStatus = 'open' | 'settled' | 'lifted';

export interface ShareRecoveryRow {
  readonly id: string;
  readonly creatorId: string;
  readonly paymentId: string;
  readonly refundId: string | null;
  readonly disputeId: string | null;
  readonly kind: ShareRecoveryKind;
  readonly amount: bigint;
  readonly currency: string;
  readonly status: ShareRecoveryStatus;
  /** Asked back with a transfer reversal; booked once `reversalBookingId` is set. */
  readonly reverseAmount: bigint;
  readonly providerReversalId: string | null;
  readonly reversalBookingId: string | null;
  readonly reversalError: string | null;
  readonly liftedAt: Date | null;
  readonly createdAt: Date;
}

const RECOVERY = {
  id: true,
  creatorId: true,
  paymentId: true,
  refundId: true,
  disputeId: true,
  kind: true,
  amount: true,
  currency: true,
  status: true,
  reverseAmount: true,
  providerReversalId: true,
  reversalBookingId: true,
  reversalError: true,
  liftedAt: true,
  createdAt: true,
} as const;

const SPLIT = { tax: true, platformFee: true, paymentFee: true, creatorShare: true } as const;

export class ReversalError extends Error {
  readonly code:
    /** The booking is not the payment of an order or a membership. */
    | 'not_a_payment'
    | 'not_found'
    /** Zero, negative, or in another currency than the payment. */
    | 'amount_invalid'
    /** More than is left of the payment. */
    | 'too_much'
    /** The provider withdrew the money of a dispute that is still open. */
    | 'disputed'
    /** The refund is not pending any more. */
    | 'not_pending'
    /** The provider or a request names something other than what is stored. */
    | 'conflict'
    /** A transfer reversal is still under way; try again once it is booked or refused. */
    | 'reversal_pending'
    /** A paid message that is not answered is refunded in full or not at all. */
    | 'unanswered_in_full';

  constructor(code: ReversalError['code'], message: string) {
    super(message);
    this.name = 'ReversalError';
    this.code = code;
  }
}

// ── Keys ────────────────────────────────────────────────────────────────

export const refundBookingKey = (refundId: string) => `refund:${refundId}`;
export const refundFailedKey = (refundId: string) => `refund:${refundId}:failed`;
export const disputeWithdrawalKey = (disputeId: string) => `dispute:${disputeId}:withdrawal`;
export const disputeFeeKey = (disputeId: string) => `dispute:${disputeId}:fee`;
export const disputeReinstatedKey = (disputeId: string) => `dispute:${disputeId}:reinstated`;
export const disputeFeeReturnedKey = (disputeId: string) => `dispute:${disputeId}:fee-returned`;
export const transferReversalKey = (recoveryId: string) => `transfer-reversal:${recoveryId}`;
/** The request key of the refund a won dispute owes the fan of an unanswered message. */
export const owedMessageRefundKey = (disputeId: string) => `message-owed:dispute:${disputeId}`;

const REQUEST_KEY_INDEX = 'refunds_request_key_key';
const PROVIDER_REFUND_INDEX = 'refunds_provider_refund_id_key';
const PROVIDER_DISPUTE_INDEX = 'disputes_provider_dispute_id_key';

// ── The payment ─────────────────────────────────────────────────────────

/** Takes the creator's lock for the rest of the transaction. */
export async function lockCreatorMoney(tx: TenantModels): Promise<void> {
  const { count } = await tx.creator.updateMany({ where: {}, data: { updatedAt: new Date() } });
  if (count === 0) throw new ReversalError('not_found', 'No such creator');
}

/** Who paid, for what. */
export type PaymentOwner =
  | {
      readonly kind: 'order';
      readonly orderId: string;
      readonly orderKind: OrderKind;
      readonly buyerId: string | null;
    }
  | {
      readonly kind: 'membership';
      readonly subscriptionId: string;
      readonly userId: string;
      readonly periodStart: Date;
      readonly periodEnd: Date;
    };

interface PaymentFacts {
  readonly split: PaymentSplit;
  readonly owner: PaymentOwner;
}

async function paymentFacts(tx: TenantModels, paymentId: string): Promise<PaymentFacts> {
  const journal = isUuid(paymentId) ? await loadJournal(tx, paymentId) : null;
  if (journal === null || journal.kind !== 'payment') {
    throw new ReversalError('not_a_payment', 'No payment booking of this creator');
  }
  const split = paymentSplitOf(journal.lines);
  const order = await tx.order.findFirst({
    where: { paymentId },
    select: { id: true, kind: true, buyerId: true },
  });
  if (order !== null) {
    return {
      split,
      owner: { kind: 'order', orderId: order.id, orderKind: order.kind, buyerId: order.buyerId },
    };
  }
  const paid = await tx.subscriptionPayment.findFirst({
    where: { paymentId },
    select: { subscriptionId: true, userId: true, periodStart: true, periodEnd: true },
  });
  if (paid !== null) return { split, owner: { kind: 'membership', ...paid } };
  throw new ReversalError('not_a_payment', 'The payment belongs to no order and no membership');
}

/**
 * A paid message opens nothing, like a tip: a refund changes its money and
 * its state (`settleUnanswered`), never an entitlement. An attachment is a
 * purchase like a post.
 */
function purposeOf(owner: PaymentOwner, at: Date): PaymentPurpose {
  if (owner.kind === 'order') {
    return owner.orderKind === 'tip' || owner.orderKind === 'message'
      ? { kind: 'tip' }
      : { kind: 'purchase' };
  }
  return { kind: 'membership', current: owner.periodStart <= at && at < owner.periodEnd };
}

/** Whether the payment is a paid message that was not answered (open, expired or refunded). */
async function isUnansweredMessage(tx: TenantModels, owner: PaymentOwner): Promise<boolean> {
  if (owner.kind !== 'order' || owner.orderKind !== 'message') return false;
  const message = await tx.message.findFirst({
    where: { orderId: owner.orderId },
    select: { paidState: true },
  });
  // A paid message order always has its message (trigger orders_paid_message).
  if (message === null) throw new ReversalError('conflict', 'A paid message without its message');
  return message.paidState !== 'answered';
}

/**
 * A paid message brings the creator money only once answered (D-2, F-73
 * points 4 and 5): before that, its transfer is not even planned. A refund
 * or a dispute of an unanswered message closes it for good (`refunded`,
 * with the refund if there is one), and the creator gives nothing back.
 * Returns whether the message was unanswered; the row lock of the update
 * orders this against an answer at the same moment.
 */
async function settleUnanswered(
  tx: TenantModels,
  owner: PaymentOwner,
  refundId: string | null,
): Promise<boolean> {
  if (owner.kind !== 'order' || owner.orderKind !== 'message') return false;
  await tx.message.updateMany({
    where: { orderId: owner.orderId, paidState: 'open' },
    data: { paidState: 'refunded', refundId },
  });
  return isUnansweredMessage(tx, owner);
}

/** Summed parts; a sum over no rows is null. */
interface PartSums {
  readonly tax: bigint | null;
  readonly platformFee: bigint | null;
  readonly paymentFee: bigint | null;
  readonly creatorShare: bigint | null;
}

function partsOf(sum: PartSums, currency: string): OpenParts {
  return {
    tax: money(sum.tax ?? 0n, currency),
    platformFee: money(sum.platformFee ?? 0n, currency),
    paymentFee: money(sum.paymentFee ?? 0n, currency),
    creatorShare: money(sum.creatorShare ?? 0n, currency),
  };
}

/** The parts taken back so far: succeeded refunds and withdrawn disputes not won. */
async function takenFrom(tx: TenantModels, paymentId: string, currency: string) {
  const refunds = await tx.refund.aggregate({
    where: { paymentId, status: 'succeeded' },
    _sum: SPLIT,
  });
  const disputes = await tx.dispute.aggregate({
    where: {
      paymentId,
      withdrawalId: { not: null },
      OR: [{ outcome: null }, { outcome: { not: 'won' } }],
    },
    _sum: SPLIT,
  });
  return [partsOf(refunds._sum, currency), partsOf(disputes._sum, currency)];
}

async function openOf(tx: TenantModels, paymentId: string, split: PaymentSplit) {
  return openParts(split, await takenFrom(tx, paymentId, split.gross.currency));
}

/** Splits `amount` over what is left; more than is left is `too_much`. */
function take(open: OpenParts, amount: Money): TakenParts {
  const left = openAmount(open).amount;
  if (amount.amount > left) {
    throw new ReversalError('too_much', `Only ${left.toString()} of the payment is left`);
  }
  return takeParts(open, amount);
}

async function pendingRefunds(tx: TenantModels, paymentId: string): Promise<bigint> {
  const sum = await tx.refund.aggregate({
    where: { paymentId, status: 'pending' },
    _sum: { amount: true },
  });
  return sum._sum.amount ?? 0n;
}

/**
 * What can still be refunded of a payment: what is left of it, less the
 * refunds still pending at the provider.
 */
export async function refundableOf(tenant: TenantDb, paymentId: string): Promise<Money> {
  const facts = await paymentFacts(tenant, paymentId);
  const open = await openOf(tenant, paymentId, facts.split);
  const left = openAmount(open).amount - (await pendingRefunds(tenant, paymentId));
  return money(left > 0n ? left : 0n, facts.split.gross.currency);
}

/** The provider's id of a payment (Stripe: the PaymentIntent), to refund it. */
export async function providerPaymentOf(
  tenant: TenantModels,
  paymentId: string,
): Promise<string | null> {
  if (!isUuid(paymentId)) return null;
  const order = await tenant.order.findFirst({
    where: { paymentId },
    select: { providerPaymentId: true },
  });
  if (order !== null) return order.providerPaymentId;
  const paid = await tenant.subscriptionPayment.findFirst({
    where: { paymentId },
    select: { providerPaymentId: true },
  });
  return paid?.providerPaymentId ?? null;
}

/** What a payment was for, as the e-mails of a refund or a dispute name it. */
export type PaidItem =
  | { readonly kind: 'post'; readonly title: string }
  | { readonly kind: 'product'; readonly name: string }
  | { readonly kind: 'tip' }
  | { readonly kind: 'message' }
  | { readonly kind: 'attachment' }
  | { readonly kind: 'membership'; readonly tierName: string };

/** Who paid for what, in which language, under which receipt: for the e-mails of section 22. */
export interface PaymentNotice {
  /** The fan who paid; null for a guest's order that never got an account. */
  readonly payerId: string | null;
  /** The language of the order or of the membership. */
  readonly locale: string;
  /** Null if what was paid for is gone, also from the trash. */
  readonly item: PaidItem | null;
  /** The receipt of the payment (F-57); null if it never got a number. */
  readonly receiptNumber: string | null;
  readonly paidAt: Date;
}

/** Alive or in the trash: a row keeps its name for what was paid (F-59). */
async function nameAlsoTrashed<T>(
  find: (where: { id: string; deletedAt?: { not: null } }) => Promise<T | null>,
  id: string | null,
): Promise<T | null> {
  if (id === null) return null;
  return (await find({ id })) ?? (await find({ id, deletedAt: { not: null } }));
}

/** What the e-mails of a refund or a dispute say of its payment; null for no payment of an order or a membership. */
export async function paymentNoticeOf(
  tenant: TenantModels,
  paymentId: string,
): Promise<PaymentNotice | null> {
  if (!isUuid(paymentId)) return null;
  const order = await tenant.order.findFirst({
    where: { paymentId },
    select: {
      kind: true,
      buyerId: true,
      locale: true,
      postId: true,
      productId: true,
      receiptNumber: true,
      paidAt: true,
    },
  });
  if (order !== null) {
    if (order.paidAt === null) return null;
    let item: PaidItem | null;
    switch (order.kind) {
      case 'tip':
        item = { kind: 'tip' };
        break;
      case 'post': {
        const post = await nameAlsoTrashed(
          (where) => tenant.post.findFirst({ where, select: { title: true } }),
          order.postId,
        );
        item = post === null ? null : { kind: 'post', title: post.title };
        break;
      }
      case 'product': {
        const product = await nameAlsoTrashed(
          (where) => tenant.product.findFirst({ where, select: { name: true } }),
          order.productId,
        );
        item = product === null ? null : { kind: 'product', name: product.name };
        break;
      }
      case 'message':
        item = { kind: 'message' };
        break;
      case 'attachment':
        item = { kind: 'attachment' };
        break;
    }
    return {
      payerId: order.buyerId,
      locale: order.locale,
      item,
      receiptNumber: order.receiptNumber,
      paidAt: order.paidAt,
    };
  }
  const paid = await tenant.subscriptionPayment.findFirst({
    where: { paymentId },
    select: {
      userId: true,
      tierId: true,
      receiptNumber: true,
      paidAt: true,
      subscription: { select: { locale: true } },
    },
  });
  if (paid === null) return null;
  const tier = await nameAlsoTrashed(
    (where) => tenant.tier.findFirst({ where, select: { name: true } }),
    paid.tierId,
  );
  return {
    payerId: paid.userId,
    locale: paid.subscription.locale,
    item: tier === null ? null : { kind: 'membership', tierName: tier.name },
    receiptNumber: paid.receiptNumber,
    paidAt: paid.paidAt,
  };
}

/** A payment as the admin sees it (section 22, part 3): its parts and all that followed it. */
export interface PaymentRecord {
  readonly paymentId: string;
  readonly owner: PaymentOwner;
  /** What the fan paid and how it was split when booked. */
  readonly split: PaymentSplit;
  readonly paidAt: Date;
  /** The receipt (F-57); null until it is numbered. */
  readonly receiptNumber: string | null;
  /** The provider's payment (Stripe: the PaymentIntent). */
  readonly providerPaymentId: string | null;
  /** How the fan paid, as the provider names it. */
  readonly paymentMethod: string | null;
  /** Null if what was paid for is gone, also from the trash. */
  readonly item: PaidItem | null;
  /** What can still be refunded: what is left, less the refunds pending. */
  readonly refundable: Money;
  /** The provider holds the money of an open dispute; no refund until it closes. */
  readonly disputeHeld: boolean;
  readonly transfers: readonly PaymentTransfer[];
  readonly refunds: readonly RefundRow[];
  readonly disputes: readonly DisputeRow[];
  readonly recoveries: readonly ShareRecoveryRow[];
}

/** A transfer of the payment with what the creator's debts keep of it. */
export interface PaymentTransfer extends TransferRow {
  /**
   * Kept back for the creator's debts: fixed once the amount to send is
   * fixed, until then the offsets that stand now (a lifted debt frees its part).
   */
  readonly withheld: bigint;
}

/** The payment with its transfers, refunds, disputes and recoveries; null for no payment of this creator. */
export async function paymentRecordOf(
  tenant: TenantDb,
  paymentId: string,
): Promise<PaymentRecord | null> {
  if (!isUuid(paymentId)) return null;
  let facts: PaymentFacts;
  try {
    facts = await paymentFacts(tenant, paymentId);
  } catch (error) {
    if (error instanceof ReversalError && error.code === 'not_a_payment') return null;
    throw error;
  }
  const notice = await paymentNoticeOf(tenant, paymentId);
  if (notice === null) return null;
  const source =
    facts.owner.kind === 'order'
      ? await tenant.order.findFirst({
          where: { paymentId },
          select: { providerPaymentId: true, paymentMethod: true },
        })
      : await tenant.subscriptionPayment.findFirst({
          where: { paymentId },
          select: { providerPaymentId: true, paymentMethod: true },
        });
  const [refundable, held, transfers, refunds, disputes, recoveries] = await Promise.all([
    refundableOf(tenant, paymentId),
    tenant.dispute.count({ where: { paymentId, withdrawalId: { not: null }, outcome: null } }),
    transfersOfPayment(tenant, paymentId).then((rows) =>
      Promise.all(
        rows.map(async (row) => ({
          ...row,
          withheld:
            row.sendAmount === null
              ? await withheldBy(tenant, { transferId: row.id })
              : row.amount - row.sendAmount,
        })),
      ),
    ),
    refundsOf(tenant, paymentId),
    disputesOf(tenant, paymentId),
    recoveriesOf(tenant, paymentId),
  ]);
  return {
    paymentId,
    owner: facts.owner,
    split: facts.split,
    paidAt: notice.paidAt,
    receiptNumber: notice.receiptNumber,
    providerPaymentId: source?.providerPaymentId ?? null,
    paymentMethod: source?.paymentMethod ?? null,
    item: notice.item,
    refundable,
    disputeHeld: held > 0,
    transfers,
    refunds,
    disputes,
    recoveries,
  };
}

/** What a refund or a dispute does to access, for the caller to carry out. */
export interface AccessEnd {
  /** The order whose purchase is locked now (already done here). */
  readonly lockedOrderId: string | null;
  /** The membership the caller ends at the provider now, without another charge. */
  readonly endSubscriptionId: string | null;
}

const NO_ACCESS_END: AccessEnd = { lockedOrderId: null, endSubscriptionId: null };

function accessEndOf(owner: PaymentOwner, ends: boolean): AccessEnd {
  if (!ends) return NO_ACCESS_END;
  return owner.kind === 'order'
    ? { lockedOrderId: owner.orderId, endSubscriptionId: null }
    : { lockedOrderId: null, endSubscriptionId: owner.subscriptionId };
}

async function lockPurchase(tx: TenantModels, orderId: string, at: Date): Promise<void> {
  await tx.entitlement.updateMany({
    where: { sourceType: 'order', sourceId: orderId, revokedAt: null },
    data: { revokedAt: at },
  });
}

// ── Recoveries ──────────────────────────────────────────────────────────

async function withheldBy(
  tx: TenantModels,
  where: { transferId: string } | { recoveryId: string },
): Promise<bigint> {
  const sum = await tx.transferOffset.aggregate({
    where: { ...where, releasedAt: null },
    _sum: { amount: true },
  });
  return sum._sum.amount ?? 0n;
}

/** The payment's own share transfer, as far as a recovery can use it. */
async function ownTransfer(
  tx: TenantModels,
  paymentId: string,
): Promise<{ readonly id: string; readonly state: OwnTransfer } | null> {
  const transfer = await tx.transfer.findFirst({
    where: { paymentId, kind: 'share' },
    select: { id: true, amount: true, sendAmount: true, status: true, currency: true },
  });
  if (transfer === null) return null;
  const { currency } = transfer;
  if (transfer.status === 'sent' && transfer.sendAmount !== null) {
    const reversed = await tx.shareRecovery.aggregate({
      where: { paymentId },
      _sum: { reverseAmount: true },
    });
    const left = transfer.sendAmount - (reversed._sum.reverseAmount ?? 0n);
    return {
      id: transfer.id,
      state: { state: 'sent', reversible: money(left > 0n ? left : 0n, currency) },
    };
  }
  if (transfer.status === 'scheduled' && transfer.sendAmount === null) {
    const open = transfer.amount - (await withheldBy(tx, { transferId: transfer.id }));
    return { id: transfer.id, state: { state: 'unsent', open: money(open, currency) } };
  }
  // Fixed and under way, failed for good, or settled: the debt stays open.
  return null;
}

async function openRecovery(
  tx: TenantModels,
  input: {
    readonly creatorId: string;
    readonly paymentId: string;
    readonly cause: { readonly refundId: string } | { readonly disputeId: string };
    readonly kind: ShareRecoveryKind;
    readonly owed: Money;
  },
): Promise<ShareRecoveryRow> {
  const own = await ownTransfer(tx, input.paymentId);
  const plan = recoveryPlan(input.owed, own?.state ?? null);
  const recovery = await tx.shareRecovery.create({
    data: {
      creatorId: input.creatorId,
      paymentId: input.paymentId,
      ...input.cause,
      kind: input.kind,
      amount: input.owed.amount,
      currency: input.owed.currency,
      reverseAmount: plan.reverse.amount,
    },
    select: RECOVERY,
  });
  if (own === null || plan.withhold.amount === 0n) return recovery;
  await tx.transferOffset.create({
    data: {
      creatorId: input.creatorId,
      transferId: own.id,
      recoveryId: recovery.id,
      amount: plan.withhold.amount,
      currency: input.owed.currency,
    },
  });
  if (plan.withhold.amount !== input.owed.amount) return recovery;
  return tx.shareRecovery.update({
    where: { id: recovery.id },
    data: { status: 'settled' },
    select: RECOVERY,
  });
}

/**
 * Settles an open recovery once offsets and a booked reversal cover all of
 * it; a reversal still under way keeps it open.
 */
async function settleIfCovered(
  tx: TenantModels,
  recovery: Pick<ShareRecoveryRow, 'id' | 'amount' | 'reverseAmount' | 'reversalBookingId'>,
): Promise<void> {
  if (recovery.reverseAmount > 0n && recovery.reversalBookingId === null) return;
  const covered = (await withheldBy(tx, { recoveryId: recovery.id })) + recovery.reverseAmount;
  if (covered === recovery.amount) {
    await tx.shareRecovery.updateMany({
      where: { id: recovery.id, status: 'open' },
      data: { status: 'settled' },
    });
  }
}

function hasPendingReversal(recovery: ShareRecoveryRow): boolean {
  return (
    recovery.status !== 'lifted' &&
    recovery.reverseAmount > 0n &&
    recovery.reversalBookingId === null
  );
}

/**
 * Gives a recovery that is not lifted back (a won dispute, a refund that failed): offsets on
 * unsent transfers are released, what already left the creator goes back
 * with a transfer of its own, the open rest ends.
 */
async function liftRecovery(
  tx: TenantModels,
  recovery: ShareRecoveryRow,
  at: Date,
): Promise<TransferRow | null> {
  if (hasPendingReversal(recovery)) {
    throw new ReversalError('reversal_pending', 'A transfer reversal of the recovery is under way');
  }
  const { currency } = recovery;
  const offsets = await tx.transferOffset.findMany({
    where: { recoveryId: recovery.id, releasedAt: null },
    select: { id: true, amount: true, transfer: { select: { sendAmount: true } } },
  });
  let unsent = 0n;
  let sent = 0n;
  for (const offset of offsets) {
    if (offset.transfer.sendAmount === null) {
      await tx.transferOffset.update({ where: { id: offset.id }, data: { releasedAt: at } });
      unsent += offset.amount;
    } else {
      sent += offset.amount;
    }
  }
  const plan = liftPlan({
    amount: money(recovery.amount, currency),
    withheldUnsent: money(unsent, currency),
    withheldSent: money(sent, currency),
    reversed: money(recovery.reversalBookingId === null ? 0n : recovery.reverseAmount, currency),
  });
  await tx.shareRecovery.update({
    where: { id: recovery.id },
    data: { status: 'lifted', liftedAt: at },
  });
  if (plan.returnTransfer.amount === 0n) return null;
  const transfer = await tx.transfer.create({
    data: {
      creatorId: recovery.creatorId,
      kind: 'recovery_return',
      paymentId: recovery.paymentId,
      recoveryId: recovery.id,
      amount: plan.returnTransfer.amount,
      currency,
      sourceChargeId: null,
      dueAt: at,
    },
    select: { id: true },
  });
  return findTransferIn(tx, transfer.id);
}

async function findTransferIn(tx: TenantModels, transferId: string): Promise<TransferRow> {
  const row = await findTransfer(tx, transferId);
  if (row === null) throw new ReversalError('not_found', 'No such transfer');
  return row;
}

export async function findShareRecovery(
  tenant: TenantModels,
  recoveryId: string,
): Promise<ShareRecoveryRow | null> {
  if (!isUuid(recoveryId)) return null;
  return tenant.shareRecovery.findFirst({ where: { id: recoveryId }, select: RECOVERY });
}

/** The recoveries of a payment, oldest first. */
export async function recoveriesOf(
  tenant: TenantModels,
  paymentId: string,
): Promise<ShareRecoveryRow[]> {
  if (!isUuid(paymentId)) return [];
  return tenant.shareRecovery.findMany({
    where: { paymentId },
    orderBy: { createdAt: 'asc' },
    select: RECOVERY,
  });
}

/**
 * What Aera booked as taken back from one of its share transfers with
 * transfer reversals, in the transfer's minor units; 0 for another kind.
 * The reconciliation holds it against the provider's reversed amount.
 */
export async function reversedOfTransfer(
  tenant: TenantModels,
  transferId: string,
): Promise<bigint> {
  if (!isUuid(transferId)) return 0n;
  const transfer = await tenant.transfer.findFirst({
    where: { id: transferId },
    select: { kind: true, paymentId: true },
  });
  if (transfer?.kind !== 'share') return 0n;
  const { _sum } = await tenant.shareRecovery.aggregate({
    where: { paymentId: transfer.paymentId, reversalBookingId: { not: null } },
    _sum: { reverseAmount: true },
  });
  return _sum.reverseAmount ?? 0n;
}

// ── Refunds ─────────────────────────────────────────────────────────────

export async function findRefund(
  tenant: TenantModels,
  refundId: string,
): Promise<RefundRow | null> {
  if (!isUuid(refundId)) return null;
  return tenant.refund.findFirst({ where: { id: refundId }, select: REFUND });
}

/** The refunds of a payment, oldest first. */
export async function refundsOf(tenant: TenantModels, paymentId: string): Promise<RefundRow[]> {
  if (!isUuid(paymentId)) return [];
  return tenant.refund.findMany({
    where: { paymentId },
    orderBy: { createdAt: 'asc' },
    select: REFUND,
  });
}

/**
 * The refunds that went through, per payment, oldest first: what a fan sees
 * of them in the library and with a membership's receipts. Pending, failed
 * and canceled refunds are left out; the fan hears of a refund once it is
 * done.
 */
export async function refundsOfPayments(
  tenant: TenantModels,
  paymentIds: readonly string[],
): Promise<Map<string, RefundRow[]>> {
  const ids = [...new Set(paymentIds.filter(isUuid))];
  const byPayment = new Map<string, RefundRow[]>();
  if (ids.length === 0) return byPayment;
  const rows = await tenant.refund.findMany({
    where: { paymentId: { in: ids }, status: 'succeeded' },
    orderBy: [{ succeededAt: 'asc' }, { id: 'asc' }],
    select: REFUND,
  });
  for (const row of rows) {
    const list = byPayment.get(row.paymentId);
    if (list === undefined) byPayment.set(row.paymentId, [row]);
    else list.push(row);
  }
  return byPayment;
}

export interface RefundRequest {
  readonly paymentId: string;
  readonly amount: Money;
  readonly origin: 'admin' | 'automatic';
  /** The admin who asks (origin `admin`). */
  readonly requestedBy: string | null;
  readonly reason: string | null;
  /** Makes asking again return the first refund. */
  readonly requestKey: string | null;
}

/**
 * Asks for a refund: a pending row the worker then sends to the provider.
 * Refused for more than can still be refunded, and while the provider
 * holds the money of a dispute.
 */
export async function requestRefund(
  tenant: TenantDb,
  input: RefundRequest,
): Promise<{ readonly created: boolean; readonly refund: RefundRow }> {
  const same = async (): Promise<{ created: false; refund: RefundRow } | null> => {
    if (input.requestKey === null) return null;
    const refund = await tenant.refund.findFirst({
      where: { requestKey: input.requestKey },
      select: REFUND,
    });
    if (refund === null) return null;
    if (refund.paymentId !== input.paymentId || refund.amount !== input.amount.amount) {
      throw new ReversalError('conflict', 'The request key was used for another refund');
    }
    return { created: false, refund };
  };
  const earlier = await same();
  if (earlier !== null) return earlier;
  try {
    return await tenant.transaction(async (tx) => {
      await lockCreatorMoney(tx);
      return { created: true, refund: await addRefund(tx, tenant.creatorId, input) };
    });
  } catch (error) {
    if (isUniqueViolation(error, REQUEST_KEY_INDEX)) {
      const winner = await same();
      if (winner !== null) return winner;
      throw new ReversalError('conflict', 'The request key was used for another creator');
    }
    throw translateDbError(error);
  }
}

/**
 * The checks and the row of `requestRefund`, inside a transaction of the
 * creator that holds the creator's money lock (`lockCreatorMoney`); for
 * work that asks for a refund together with something else (the expiry
 * of a paid message, section 24). `amount` null: all that is left.
 */
export async function addRefund(
  tx: TenantModels,
  creatorId: string,
  input: Omit<RefundRequest, 'amount'> & { readonly amount: Money | null },
): Promise<RefundRow> {
  const facts = await paymentFacts(tx, input.paymentId);
  const currency = facts.split.gross.currency;
  const held = await tx.dispute.count({
    where: { paymentId: input.paymentId, withdrawalId: { not: null }, outcome: null },
  });
  if (held > 0) {
    throw new ReversalError('disputed', 'The provider holds the money of an open dispute');
  }
  const open = await openOf(tx, input.paymentId, facts.split);
  const left = openAmount(open).amount - (await pendingRefunds(tx, input.paymentId));
  if (input.amount !== null && (input.amount.currency !== currency || input.amount.amount <= 0n)) {
    throw new ReversalError('amount_invalid', `A refund is a positive amount in ${currency}`);
  }
  const amount = input.amount?.amount ?? left;
  if (amount > left || amount <= 0n) {
    throw new ReversalError('too_much', `Only ${left.toString()} can still be refunded`);
  }
  // Its share was never planned for the creator, so nothing of it may
  // stay behind for them (F-73 point 5).
  if (amount < left && (await isUnansweredMessage(tx, facts.owner))) {
    throw new ReversalError('unanswered_in_full', 'An unanswered message is refunded in full');
  }
  return tx.refund.create({
    data: {
      creatorId,
      paymentId: input.paymentId,
      amount,
      currency,
      origin: input.origin,
      requestedBy: input.requestedBy,
      reason: input.reason,
      requestKey: input.requestKey,
    },
    select: REFUND,
  });
}

/** The provider took the refund under its id; set once. */
export async function attachProviderRefund(
  tenant: TenantDb,
  input: { readonly refundId: string; readonly providerRefundId: string },
): Promise<RefundRow> {
  if (isUuid(input.refundId)) {
    await tenant.refund.updateMany({
      where: { id: input.refundId, providerRefundId: null },
      data: { providerRefundId: input.providerRefundId },
    });
  }
  const refund = await findRefund(tenant, input.refundId);
  if (refund === null) throw new ReversalError('not_found', 'No such refund of this creator');
  if (refund.providerRefundId !== input.providerRefundId) {
    throw new ReversalError('conflict', 'The refund is another provider refund');
  }
  return refund;
}

export interface RefundReport {
  readonly paymentId: string;
  readonly providerRefundId: string;
  readonly amount: Money;
  /** The refund of Aera the provider's refund names, if any. */
  readonly refundId: string | null;
}

/**
 * A refund the provider reports: the one Aera asked for, or one made in the
 * provider's dashboard (origin `provider`), recorded once.
 */
export async function recordProviderRefund(
  tenant: TenantDb,
  input: RefundReport,
): Promise<{ readonly created: boolean; readonly refund: RefundRow }> {
  const known = await tenant.refund.findFirst({
    where: { providerRefundId: input.providerRefundId },
    select: REFUND,
  });
  if (known !== null) return { created: false, refund: known };
  if (input.refundId !== null && isUuid(input.refundId)) {
    const asked = await findRefund(tenant, input.refundId);
    if (asked !== null && asked.paymentId === input.paymentId) {
      const refund = await attachProviderRefund(tenant, {
        refundId: asked.id,
        providerRefundId: input.providerRefundId,
      });
      return { created: false, refund };
    }
  }
  // The provider refunded already; Aera only cannot record more than the
  // payment. That is a difference for a person, not a database error.
  const { split } = await paymentFacts(tenant, input.paymentId);
  if (input.amount.currency !== split.gross.currency || input.amount.amount <= 0n) {
    throw new ReversalError(
      'amount_invalid',
      `A refund is a positive amount in ${split.gross.currency}`,
    );
  }
  const tooMuch = () =>
    new ReversalError(
      'too_much',
      `The refunds would add up to more than the payment of ${split.gross.amount.toString()}`,
    );
  const amount = input.amount;
  try {
    // Under the creator's money lock, as every other refund: two reports
    // that fit alone but not together cannot both see the old sum.
    return await tenant.transaction(async (tx) => {
      await lockCreatorMoney(tx);
      // The same report may have won the lock first.
      const first = await tx.refund.findFirst({
        where: { providerRefundId: input.providerRefundId },
        select: REFUND,
      });
      if (first !== null) return { created: false, refund: first };
      const standing = await tx.refund.aggregate({
        where: { paymentId: input.paymentId, status: { in: ['pending', 'succeeded'] } },
        _sum: { amount: true },
      });
      if ((standing._sum.amount ?? 0n) + amount.amount > split.gross.amount) throw tooMuch();
      const refund = await tx.refund.create({
        data: {
          creatorId: tenant.creatorId,
          paymentId: input.paymentId,
          amount: amount.amount,
          currency: amount.currency,
          origin: 'provider',
          providerRefundId: input.providerRefundId,
        },
        select: REFUND,
      });
      return { created: true, refund };
    });
  } catch (error) {
    if (error instanceof ReversalError) throw error;
    if (isUniqueViolation(error, PROVIDER_REFUND_INDEX)) {
      const winner = await tenant.refund.findFirst({
        where: { providerRefundId: input.providerRefundId },
        select: REFUND,
      });
      if (winner !== null) return { created: false, refund: winner };
    }
    // Another refund was recorded in between.
    if (isCheckViolation(error, /^Refunds of payment .* add up to more than it$/)) throw tooMuch();
    throw translateDbError(error);
  }
}

export interface CompletedRefund {
  /** `already`: booked before; nothing changed now. */
  readonly status: 'booked' | 'already';
  readonly refund: RefundRow;
  readonly access: AccessEnd;
  /** What the creator gives back, if anything. */
  readonly recovery: ShareRecoveryRow | null;
}

/**
 * The provider reports a refund succeeded: it is booked, its effect on
 * access applied, and what the creator gives back recorded, all in one
 * transaction. Doing it again returns the first result.
 */
export async function completeRefund(
  tenant: TenantDb,
  input: { readonly refundId: string; readonly at: Date; readonly refundFeeBearer: FeeBearer },
): Promise<CompletedRefund> {
  return tenant.transaction(async (tx) => {
    await lockCreatorMoney(tx);
    const refund = await findRefund(tx, input.refundId);
    if (refund === null) throw new ReversalError('not_found', 'No such refund of this creator');
    const facts = await paymentFacts(tx, refund.paymentId);
    if (refund.bookingId !== null) {
      const recovery = await tx.shareRecovery.findFirst({
        where: { refundId: refund.id },
        select: RECOVERY,
      });
      return {
        status: 'already',
        refund,
        access: accessEndOf(facts.owner, refund.endsAccess === true),
        recovery,
      };
    }
    if (refund.status !== 'pending') {
      throw new ReversalError('not_pending', `The refund is ${refund.status}`);
    }
    const currency = facts.split.gross.currency;
    const open = await openOf(tx, refund.paymentId, facts.split);
    const parts = take(open, money(refund.amount, currency));
    const full = takesAll(open, parts);
    const effect = refundEffect(purposeOf(facts.owner, input.at), full);
    const endsAccess = effect.revokePurchase || effect.endMembership;
    const booked = await postJournalWith(
      tx,
      refundJournal({
        creatorId: tenant.creatorId,
        idempotencyKey: refundBookingKey(refund.id),
        occurredAt: input.at,
        taken: parts,
        refundFeeBearer: input.refundFeeBearer,
      }),
    );
    const done = await tx.refund.update({
      where: { id: refund.id },
      data: {
        status: 'succeeded',
        bookingId: booked.journal.id,
        tax: parts.tax.amount,
        platformFee: parts.platformFee.amount,
        paymentFee: parts.paymentFee.amount,
        creatorShare: parts.creatorShare.amount,
        full,
        endsAccess,
        succeededAt: input.at,
      },
      select: REFUND,
    });
    if (effect.revokePurchase && facts.owner.kind === 'order') {
      await lockPurchase(tx, facts.owner.orderId, input.at);
    }
    const unanswered = await settleUnanswered(tx, facts.owner, refund.id);
    const owed = creatorOwes(parts, input.refundFeeBearer);
    const recovery =
      owed.amount > 0n && !unanswered
        ? await openRecovery(tx, {
            creatorId: tenant.creatorId,
            paymentId: refund.paymentId,
            cause: { refundId: refund.id },
            kind: 'share',
            owed,
          })
        : null;
    return {
      status: 'booked',
      refund: done,
      access: accessEndOf(facts.owner, endsAccess),
      recovery,
    };
  });
}

export interface FailedRefund {
  /** `already`: failed or canceled before. */
  readonly status: 'failed' | 'already';
  readonly refund: RefundRow;
  /** For a refund that had succeeded: the share given back to the creator. */
  readonly returnTransfer: TransferRow | null;
  /**
   * The refund was of an unanswered paid message, whose money the creator
   * never earned: it stays with the platform, owed to the fan. A refund
   * the provider refused would be refused again, so the caller reports it
   * and support pays it back by hand.
   */
  readonly owedToFan: boolean;
}

/**
 * The provider could not make the refund. A pending refund just fails; a
 * refund that had succeeded (the fan's bank refused it) is booked back and
 * what the creator gave back for it is given back. Access stays as it is.
 */
export async function failRefund(
  tenant: TenantDb,
  input: { readonly refundId: string; readonly reason: string; readonly at: Date },
): Promise<FailedRefund> {
  const reason = input.reason.trim().slice(0, 500) || 'unknown';
  return tenant.transaction(async (tx) => {
    await lockCreatorMoney(tx);
    const refund = await findRefund(tx, input.refundId);
    if (refund === null) throw new ReversalError('not_found', 'No such refund of this creator');
    if (refund.status === 'failed' || refund.status === 'canceled') {
      return { status: 'already', refund, returnTransfer: null, owedToFan: false };
    }
    let returnTransfer: TransferRow | null = null;
    const owedToFan = await isUnansweredMessage(
      tx,
      (await paymentFacts(tx, refund.paymentId)).owner,
    );
    if (refund.bookingId !== null) {
      const recovery = await tx.shareRecovery.findFirst({
        where: { refundId: refund.id, status: { not: 'lifted' } },
        select: RECOVERY,
      });
      if (recovery !== null) returnTransfer = await liftRecovery(tx, recovery, input.at);
      await reverseBooking(tx, refund.bookingId, refundFailedKey(refund.id), input.at);
    }
    const failed = await tx.refund.update({
      where: { id: refund.id },
      data: { status: 'failed', failureReason: reason },
      select: REFUND,
    });
    return { status: 'failed', refund: failed, returnTransfer, owedToFan };
  });
}

/** The provider canceled a pending refund; true if it was pending. */
export async function cancelRefund(tenant: TenantDb, refundId: string): Promise<boolean> {
  if (!isUuid(refundId)) return false;
  const { count } = await tenant.refund.updateMany({
    where: { id: refundId, status: 'pending' },
    data: { status: 'canceled' },
  });
  return count === 1;
}

/** Notes that the credit note went to the fan; true only for the call that noted it. */
export async function markRefundMailed(
  tenant: TenantDb,
  refundId: string,
  at: Date,
): Promise<boolean> {
  if (!isUuid(refundId)) return false;
  const { count } = await tenant.refund.updateMany({
    where: { id: refundId, mailedAt: null, creditNoteNumber: { not: null } },
    data: { mailedAt: at },
  });
  return count === 1;
}

// ── Disputes ────────────────────────────────────────────────────────────

export async function findDispute(
  tenant: TenantModels,
  disputeId: string,
): Promise<DisputeRow | null> {
  if (!isUuid(disputeId)) return null;
  return tenant.dispute.findFirst({ where: { id: disputeId }, select: DISPUTE });
}

/** The disputes of a payment, oldest first. */
export async function disputesOf(tenant: TenantModels, paymentId: string): Promise<DisputeRow[]> {
  if (!isUuid(paymentId)) return [];
  return tenant.dispute.findMany({
    where: { paymentId },
    orderBy: { createdAt: 'asc' },
    select: DISPUTE,
  });
}

export interface DisputeReport {
  readonly paymentId: string;
  readonly providerDisputeId: string;
  readonly amount: Money;
  readonly reason: string;
  readonly providerStatus: string;
  readonly evidenceDueBy: Date | null;
}

/**
 * A dispute as the provider reports it, recorded once and kept up to date;
 * its amount only until the money is withdrawn.
 */
export async function recordDispute(
  tenant: TenantDb,
  input: DisputeReport,
): Promise<{ readonly created: boolean; readonly dispute: DisputeRow }> {
  const reason = input.reason.slice(0, 100) || 'general';
  const providerStatus = input.providerStatus.slice(0, 100) || 'unknown';
  const { split } = await paymentFacts(tenant, input.paymentId);
  if (input.amount.currency !== split.gross.currency || input.amount.amount <= 0n) {
    throw new ReversalError(
      'amount_invalid',
      `A dispute is a positive amount in ${split.gross.currency}`,
    );
  }
  const update = async (): Promise<DisputeRow | null> => {
    const known = await tenant.dispute.findFirst({
      where: { providerDisputeId: input.providerDisputeId },
      select: DISPUTE,
    });
    if (known === null) return null;
    if (known.paymentId !== input.paymentId) {
      throw new ReversalError('conflict', 'The dispute is about another payment');
    }
    return tenant.dispute.update({
      where: { id: known.id },
      data: {
        reason,
        providerStatus,
        evidenceDueBy: input.evidenceDueBy,
        ...(known.withdrawalId === null ? { amount: input.amount.amount } : {}),
      },
      select: DISPUTE,
    });
  };
  const known = await update();
  if (known !== null) return { created: false, dispute: known };
  try {
    const dispute = await tenant.dispute.create({
      data: {
        creatorId: tenant.creatorId,
        paymentId: input.paymentId,
        providerDisputeId: input.providerDisputeId,
        amount: input.amount.amount,
        currency: input.amount.currency,
        reason,
        providerStatus,
        evidenceDueBy: input.evidenceDueBy,
      },
      select: DISPUTE,
    });
    return { created: true, dispute };
  } catch (error) {
    if (isUniqueViolation(error, PROVIDER_DISPUTE_INDEX)) {
      const winner = await update();
      if (winner !== null) return { created: false, dispute: winner };
    }
    throw translateDbError(error);
  }
}

export interface WithdrawnDispute {
  /** `already`: the money and the fee were booked before. */
  readonly status: 'booked' | 'already';
  readonly dispute: DisputeRow;
  readonly access: AccessEnd;
  /** What the creator gives back for it so far. */
  readonly recoveries: readonly ShareRecoveryRow[];
}

/**
 * The provider withdrew the money of a dispute (and took its fee): both
 * are booked, the purchase is locked or the membership is to end, and what
 * the creator gives back is recorded. A fee reported later is booked then.
 */
export async function withdrawDispute(
  tenant: TenantDb,
  input: {
    readonly disputeId: string;
    readonly at: Date;
    /** The provider's fee for the dispute; null or zero if none. */
    readonly fee: Money | null;
    readonly refundFeeBearer: FeeBearer;
    readonly disputeFeeBearer: FeeBearer;
  },
): Promise<WithdrawnDispute> {
  return tenant.transaction(async (tx) => {
    await lockCreatorMoney(tx);
    let dispute = await findDispute(tx, input.disputeId);
    if (dispute === null) throw new ReversalError('not_found', 'No such dispute of this creator');
    const facts = await paymentFacts(tx, dispute.paymentId);
    const currency = facts.split.gross.currency;
    const effect = disputeEffect(purposeOf(facts.owner, input.at));
    const ends = effect.revokePurchase || effect.endMembership;
    let booked = false;
    if (dispute.withdrawalId === null) {
      const open = await openOf(tx, dispute.paymentId, facts.split);
      const parts = take(open, money(dispute.amount, currency));
      const withdrawal = await postJournalWith(
        tx,
        disputeJournal({
          creatorId: tenant.creatorId,
          idempotencyKey: disputeWithdrawalKey(dispute.id),
          occurredAt: input.at,
          taken: parts,
          refundFeeBearer: input.refundFeeBearer,
        }),
      );
      dispute = await tx.dispute.update({
        where: { id: dispute.id },
        data: {
          withdrawalId: withdrawal.journal.id,
          tax: parts.tax.amount,
          platformFee: parts.platformFee.amount,
          paymentFee: parts.paymentFee.amount,
          creatorShare: parts.creatorShare.amount,
        },
        select: DISPUTE,
      });
      if (effect.revokePurchase && facts.owner.kind === 'order') {
        await lockPurchase(tx, facts.owner.orderId, input.at);
      }
      const unanswered = await settleUnanswered(tx, facts.owner, null);
      const owed = creatorOwes(parts, input.refundFeeBearer);
      if (owed.amount > 0n && !unanswered) {
        await openRecovery(tx, {
          creatorId: tenant.creatorId,
          paymentId: dispute.paymentId,
          cause: { disputeId: dispute.id },
          kind: 'share',
          owed,
        });
      }
      booked = true;
    }
    const fee = input.fee;
    if (fee !== null && fee.amount > 0n && dispute.feeBookingId === null) {
      if (fee.currency !== currency) {
        throw new ReversalError('amount_invalid', `A dispute fee is in ${currency}`);
      }
      const feeBooking = await postJournalWith(
        tx,
        disputeFeeJournal({
          creatorId: tenant.creatorId,
          idempotencyKey: disputeFeeKey(dispute.id),
          occurredAt: input.at,
          fee,
          disputeFeeBearer: input.disputeFeeBearer,
        }),
      );
      dispute = await tx.dispute.update({
        where: { id: dispute.id },
        data: { fee: fee.amount, feeBookingId: feeBooking.journal.id },
        select: DISPUTE,
      });
      if (input.disputeFeeBearer === 'creator') {
        await openRecovery(tx, {
          creatorId: tenant.creatorId,
          paymentId: dispute.paymentId,
          cause: { disputeId: dispute.id },
          kind: 'dispute_fee',
          owed: fee,
        });
      }
      booked = true;
    }
    const recoveries = await tx.shareRecovery.findMany({
      where: { disputeId: dispute.id },
      orderBy: { createdAt: 'asc' },
      select: RECOVERY,
    });
    return {
      status: booked ? 'booked' : 'already',
      dispute,
      access: accessEndOf(facts.owner, ends),
      recoveries,
    };
  });
}

export interface ClosedDispute {
  /** `already`: closed before. */
  readonly status: 'closed' | 'already';
  readonly dispute: DisputeRow;
  /** A won dispute opened this purchase again. */
  readonly reopenedOrderId: string | null;
  /** What a won dispute gave back to the creator with transfers. */
  readonly returnTransfers: readonly TransferRow[];
  /**
   * A won dispute brought back the money of an unanswered paid message,
   * which the creator never earned: it is owed to the fan.
   */
  readonly owedToFan: boolean;
  /**
   * The automatic full refund set for it in the same transaction, for the
   * caller to send. Null with `owedToFan` while another dispute holds the
   * money: then the caller reports it for support.
   */
  readonly owedRefund: RefundRow | null;
}

/**
 * The provider closed a dispute. Won: the withdrawal and a returned fee
 * are booked back, what the creator gave back goes back to them, and a
 * locked purchase opens again unless a full refund ended it; a membership
 * stays ended. Lost or closed: nothing moves.
 */
export async function closeDispute(
  tenant: TenantDb,
  input: {
    readonly disputeId: string;
    readonly outcome: DisputeOutcome;
    readonly providerStatus: string;
    readonly at: Date;
    /** The provider gave its fee back with the win. */
    readonly feeReturned: boolean;
  },
): Promise<ClosedDispute> {
  return tenant.transaction(async (tx) => {
    await lockCreatorMoney(tx);
    const dispute = await findDispute(tx, input.disputeId);
    if (dispute === null) throw new ReversalError('not_found', 'No such dispute of this creator');
    if (dispute.outcome !== null) {
      return {
        status: 'already',
        dispute,
        reopenedOrderId: null,
        returnTransfers: [],
        owedToFan: false,
        owedRefund: null,
      };
    }
    const returnTransfers: TransferRow[] = [];
    let reopenedOrderId: string | null = null;
    let owed: OwedMessage = { owedToFan: false, owedRefund: null };
    if (input.outcome === 'won' && dispute.withdrawalId !== null) {
      const recoveries = await tx.shareRecovery.findMany({
        where: { disputeId: dispute.id, status: { not: 'lifted' } },
        orderBy: { createdAt: 'asc' },
        select: RECOVERY,
      });
      const feeBack = input.feeReturned && dispute.feeBookingId !== null;
      for (const recovery of recoveries) {
        if (recovery.kind === 'dispute_fee' && !feeBack) continue;
        const back = await liftRecovery(tx, recovery, input.at);
        if (back !== null) returnTransfers.push(back);
      }
      await reverseBooking(tx, dispute.withdrawalId, disputeReinstatedKey(dispute.id), input.at);
      if (feeBack && dispute.feeBookingId !== null) {
        await reverseBooking(tx, dispute.feeBookingId, disputeFeeReturnedKey(dispute.id), input.at);
      }
    }
    const closed = await tx.dispute.update({
      where: { id: dispute.id },
      data: {
        outcome: input.outcome,
        closedAt: input.at,
        providerStatus: input.providerStatus.slice(0, 100) || 'closed',
      },
      select: DISPUTE,
    });
    // After the outcome is stored: the database opens a purchase again only after a won dispute.
    if (input.outcome === 'won' && dispute.withdrawalId !== null) {
      reopenedOrderId = await reopenPurchase(tx, tenant.creatorId, dispute.paymentId, input.at);
      owed = await refundOwedMessage(tx, tenant.creatorId, dispute.paymentId, dispute.id);
    }
    return { status: 'closed', dispute: closed, reopenedOrderId, returnTransfers, ...owed };
  });
}

interface OwedMessage {
  readonly owedToFan: boolean;
  readonly owedRefund: RefundRow | null;
}

/**
 * A won dispute of an unanswered paid message brings its money back to the
 * platform, but the creator never earned it (F-73 point 5): it goes back to
 * the fan as an automatic full refund. Nothing is owed when refunds already
 * gave it all back. Runs after the outcome is stored, so this dispute no
 * longer holds the money; another open one leaves it to support.
 */
async function refundOwedMessage(
  tx: TenantModels,
  creatorId: string,
  paymentId: string,
  disputeId: string,
): Promise<OwedMessage> {
  const facts = await paymentFacts(tx, paymentId);
  if (!(await isUnansweredMessage(tx, facts.owner))) return { owedToFan: false, owedRefund: null };
  const open = await openOf(tx, paymentId, facts.split);
  const left = openAmount(open).amount - (await pendingRefunds(tx, paymentId));
  if (left <= 0n) return { owedToFan: false, owedRefund: null };
  const held = await tx.dispute.count({
    where: { paymentId, withdrawalId: { not: null }, outcome: null },
  });
  if (held > 0) return { owedToFan: true, owedRefund: null };
  const owedRefund = await addRefund(tx, creatorId, {
    paymentId,
    amount: null,
    origin: 'automatic',
    requestedBy: null,
    reason: null,
    requestKey: owedMessageRefundKey(disputeId),
  });
  return { owedToFan: true, owedRefund };
}

async function reverseBooking(
  tx: TenantModels,
  bookingId: string,
  idempotencyKey: string,
  at: Date,
): Promise<void> {
  const original = await loadJournal(tx, bookingId);
  if (original === null) throw new ReversalError('not_found', 'The booking is missing');
  await postJournalWith(tx, buildReversal(original, { idempotencyKey, occurredAt: at }));
}

/**
 * A purchase locked by a dispute opens again with a new entitlement (a
 * revoked one never changes), unless a full refund ended it or it is open.
 */
async function reopenPurchase(
  tx: TenantModels,
  creatorId: string,
  paymentId: string,
  at: Date,
): Promise<string | null> {
  const order = await tx.order.findFirst({
    where: { paymentId, kind: { in: ['post', 'product', 'attachment'] } },
    select: {
      id: true,
      kind: true,
      buyerId: true,
      postId: true,
      productId: true,
      attachmentId: true,
    },
  });
  if (order === null || order.buyerId === null) return null;
  const refunded = await tx.refund.count({
    where: { paymentId, status: 'succeeded', endsAccess: true },
  });
  if (refunded > 0) return null;
  const held = await tx.entitlement.count({
    where: { sourceType: 'order', sourceId: order.id, revokedAt: null },
  });
  if (held > 0) return null;
  // The id of its kind is set (check orders_kind).
  const resource =
    order.kind === 'post'
      ? { type: 'post' as const, id: order.postId }
      : order.kind === 'product'
        ? { type: 'product' as const, id: order.productId }
        : { type: 'attachment' as const, id: order.attachmentId };
  if (resource.id === null) return null;
  await tx.entitlement.create({
    data: {
      creatorId,
      userId: order.buyerId,
      resourceType: resource.type,
      resourceId: resource.id,
      sourceType: 'order',
      sourceId: order.id,
      startsAt: at,
    },
  });
  return order.id;
}

/** Notes that the creator was told of the dispute; true only for the call that noted it. */
export async function markDisputeMailed(
  tenant: TenantDb,
  disputeId: string,
  at: Date,
): Promise<boolean> {
  if (!isUuid(disputeId)) return false;
  const { count } = await tenant.dispute.updateMany({
    where: { id: disputeId, mailedAt: null, withdrawalId: { not: null } },
    data: { mailedAt: at },
  });
  return count === 1;
}

// ── Transfer reversals ──────────────────────────────────────────────────

/**
 * The provider made the transfer reversal of a recovery: it is booked once,
 * and the recovery is settled if nothing of it is left.
 */
export async function recordTransferReversal(
  tenant: TenantDb,
  input: { readonly recoveryId: string; readonly providerReversalId: string; readonly at: Date },
): Promise<ShareRecoveryRow> {
  return tenant.transaction(async (tx) => {
    await lockCreatorMoney(tx);
    const recovery = await findShareRecovery(tx, input.recoveryId);
    if (recovery === null) throw new ReversalError('not_found', 'No such recovery');
    if (recovery.reversalBookingId !== null) {
      if (recovery.providerReversalId !== input.providerReversalId) {
        throw new ReversalError('conflict', 'The recovery was reversed as another reversal');
      }
      return recovery;
    }
    if (!hasPendingReversal(recovery)) {
      throw new ReversalError('conflict', 'The recovery asks for no transfer reversal');
    }
    const booked = await postJournalWith(
      tx,
      transferReversalJournal({
        creatorId: tenant.creatorId,
        idempotencyKey: transferReversalKey(recovery.id),
        occurredAt: input.at,
        amount: money(recovery.reverseAmount, recovery.currency),
      }),
    );
    const done = await tx.shareRecovery.update({
      where: { id: recovery.id },
      data: { providerReversalId: input.providerReversalId, reversalBookingId: booked.journal.id },
      select: RECOVERY,
    });
    await settleIfCovered(tx, done);
    return (await findShareRecovery(tx, recovery.id)) as ShareRecoveryRow;
  });
}

/**
 * The provider refused the transfer reversal for good: the amount stays
 * the creator's open debt, set off against their next transfers.
 */
export async function refuseTransferReversal(
  tenant: TenantDb,
  input: { readonly recoveryId: string; readonly error: string },
): Promise<ShareRecoveryRow> {
  return tenant.transaction(async (tx) => {
    await lockCreatorMoney(tx);
    const recovery = await findShareRecovery(tx, input.recoveryId);
    if (recovery === null) throw new ReversalError('not_found', 'No such recovery');
    if (!hasPendingReversal(recovery)) return recovery;
    return tx.shareRecovery.update({
      where: { id: recovery.id },
      data: { reverseAmount: 0n, reversalError: input.error.slice(0, 500) || 'refused' },
      select: RECOVERY,
    });
  });
}

/**
 * The transfer reversal a recovery still asks for, with the provider's
 * transfer to take it from; null if it asks for none (any more).
 */
export async function pendingReversalOf(
  tenant: TenantModels,
  recoveryId: string,
): Promise<PendingReversal | null> {
  const recovery = await findShareRecovery(tenant, recoveryId);
  if (recovery === null || recovery.status !== 'open' || !hasPendingReversal(recovery)) {
    return null;
  }
  const sent = await tenant.transfer.findFirst({
    where: { paymentId: recovery.paymentId, kind: 'share', status: 'sent' },
    select: { providerTransferId: true },
  });
  if (sent?.providerTransferId == null) return null;
  return {
    recoveryId: recovery.id,
    creatorId: recovery.creatorId,
    amount: recovery.reverseAmount,
    currency: recovery.currency,
    providerTransferId: sent.providerTransferId,
  };
}

// ── Setting debts off against transfers ─────────────────────────────────

/**
 * Fixes what a transfer sends, before its first attempt: the creator's
 * open debts in its currency take what they can, oldest first (F-67, point
 * 4). If they take all of it, the transfer is settled and nothing is sent.
 * A transfer fixed before, or no longer scheduled, stays as it is.
 */
export async function fixTransferAmount(
  tenant: TenantDb,
  transferId: string,
): Promise<TransferRow> {
  return tenant.transaction(async (tx) => {
    await lockCreatorMoney(tx);
    const transfer = await findTransferIn(tx, transferId);
    if (transfer.sendAmount !== null || transfer.status !== 'scheduled') return transfer;
    const { currency } = transfer;
    const available = transfer.amount - (await withheldBy(tx, { transferId: transfer.id }));
    const candidates = await tx.shareRecovery.findMany({
      where: { status: 'open', currency },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, amount: true, reverseAmount: true, reversalBookingId: true },
    });
    const debts = [];
    for (const candidate of candidates) {
      const covered =
        (await withheldBy(tx, { recoveryId: candidate.id })) + candidate.reverseAmount;
      if (candidate.amount > covered) {
        debts.push({ id: candidate.id, open: money(candidate.amount - covered, currency) });
      }
    }
    const plan = offsetPlan(money(available, currency), debts);
    const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
    for (const offset of plan.offsets) {
      await tx.transferOffset.create({
        data: {
          creatorId: tenant.creatorId,
          transferId: transfer.id,
          recoveryId: offset.id,
          amount: offset.amount.amount,
          currency,
        },
      });
      await settleIfCovered(tx, byId.get(offset.id) as (typeof candidates)[number]);
    }
    await tx.transfer.update({
      where: { id: transfer.id },
      data: {
        sendAmount: plan.send.amount,
        status: plan.send.amount === 0n ? 'settled' : 'scheduled',
      },
    });
    return findTransferIn(tx, transfer.id);
  });
}

// ── Across creators ─────────────────────────────────────────────────────

export interface PendingReversal {
  readonly recoveryId: string;
  readonly creatorId: string;
  readonly amount: bigint;
  readonly currency: string;
  /** The provider's transfer to take it back from. */
  readonly providerTransferId: string;
}

export interface Reversals {
  /** The payment behind a provider payment, for the provider's events. */
  paymentByProviderPayment(
    providerPaymentId: string,
  ): Promise<{ creatorId: string; paymentId: string } | null>;
  refundByProvider(providerRefundId: string): Promise<{ creatorId: string; id: string } | null>;
  disputeByProvider(providerDisputeId: string): Promise<{ creatorId: string; id: string } | null>;
  /**
   * Disputes the provider has not closed, oldest first: the reconciliation
   * reads them again, also those opened before its window.
   */
  openDisputes(limit: number): Promise<{ creatorId: string; providerDisputeId: string }[]>;
  /** Transfer reversals the provider has yet to make, oldest first; for the worker's sweep. */
  pendingReversals(limit: number): Promise<PendingReversal[]>;
  /** Refunds asked for before `before` that the provider has not taken yet; for the sweep. */
  unsentRefunds(before: Date, limit: number): Promise<{ id: string; creatorId: string }[]>;
  /**
   * The payment behind a receipt number or a credit note number; both come
   * from one counter without gaps (F-57), so a number names one document.
   */
  paymentByNumber(number: string): Promise<{
    readonly creatorId: string;
    readonly paymentId: string;
    readonly document: 'receipt' | 'credit_note';
  } | null>;
  /** Numbers the credit note of a booked refund, once (F-57's counter). */
  assignCreditNoteNumber(input: {
    readonly refundId: string;
    readonly creatorId: string;
    readonly year: number;
  }): Promise<string>;
}

export function createReversals(client: PrismaClient): Reversals {
  async function numberOnce(input: {
    readonly refundId: string;
    readonly creatorId: string;
    readonly year: number;
  }): Promise<string> {
    return client.$transaction(async (tx) => {
      const refund = await tx.refund.findFirst({
        where: { id: input.refundId, creatorId: input.creatorId },
        select: { bookingId: true, creditNoteNumber: true },
      });
      if (refund === null) throw new ReversalError('not_found', 'No such refund of this creator');
      if (refund.creditNoteNumber !== null) return refund.creditNoteNumber;
      if (refund.bookingId === null) {
        throw new ReversalError('not_pending', 'Only a booked refund gets a credit note');
      }
      const number = await takeReceiptNumber(tx, input.year);
      const { count } = await tx.refund.updateMany({
        where: { id: input.refundId, creatorId: input.creatorId, creditNoteNumber: null },
        data: { creditNoteNumber: number },
      });
      if (count === 0) throw new ReceiptRace();
      return number;
    });
  }

  return {
    async paymentByProviderPayment(providerPaymentId) {
      if (providerPaymentId.length === 0) return null;
      const order = await client.order.findUnique({
        where: { providerPaymentId },
        select: { creatorId: true, paymentId: true },
      });
      if (order?.paymentId != null) {
        return { creatorId: order.creatorId, paymentId: order.paymentId };
      }
      const paid = await client.subscriptionPayment.findUnique({
        where: { providerPaymentId },
        select: { creatorId: true, paymentId: true },
      });
      return paid ?? null;
    },

    async paymentByNumber(number) {
      if (number.length === 0) return null;
      const order = await client.order.findUnique({
        where: { receiptNumber: number },
        select: { creatorId: true, paymentId: true },
      });
      if (order?.paymentId != null) {
        return { creatorId: order.creatorId, paymentId: order.paymentId, document: 'receipt' };
      }
      const paid = await client.subscriptionPayment.findUnique({
        where: { receiptNumber: number },
        select: { creatorId: true, paymentId: true },
      });
      if (paid !== null) return { ...paid, document: 'receipt' };
      const refund = await client.refund.findUnique({
        where: { creditNoteNumber: number },
        select: { creatorId: true, paymentId: true },
      });
      return refund === null ? null : { ...refund, document: 'credit_note' };
    },

    async refundByProvider(providerRefundId) {
      if (providerRefundId.length === 0) return null;
      return client.refund.findUnique({
        where: { providerRefundId },
        select: { creatorId: true, id: true },
      });
    },

    async disputeByProvider(providerDisputeId) {
      if (providerDisputeId.length === 0) return null;
      return client.dispute.findUnique({
        where: { providerDisputeId },
        select: { creatorId: true, id: true },
      });
    },

    openDisputes: (limit) =>
      client.dispute.findMany({
        where: { outcome: null },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: limit,
        select: { creatorId: true, providerDisputeId: true },
      }),

    // Raw, because the share transfer is found by payment and kind.
    pendingReversals: (limit) =>
      client.$queryRaw<PendingReversal[]>`
        SELECT r."id" AS "recoveryId", r."creator_id" AS "creatorId",
               r."reverse_amount" AS "amount", r."currency",
               t."provider_transfer_id" AS "providerTransferId"
          FROM "share_recoveries" r
          JOIN "transfers" t
            ON t."payment_id" = r."payment_id" AND t."creator_id" = r."creator_id"
           AND t."kind" = 'share' AND t."status" = 'sent'
         WHERE r."status" = 'open' AND r."reverse_amount" > 0
           AND r."reversal_booking_id" IS NULL
         ORDER BY r."created_at", r."id"
         LIMIT ${limit}`,

    unsentRefunds: (before, limit) =>
      client.refund.findMany({
        where: {
          status: 'pending',
          providerRefundId: null,
          origin: { in: ['admin', 'automatic'] },
          createdAt: { lt: before },
        },
        orderBy: { createdAt: 'asc' },
        take: limit,
        select: { id: true, creatorId: true },
      }),

    async assignCreditNoteNumber(input) {
      if (!isUuid(input.refundId) || !isUuid(input.creatorId)) {
        throw new ReversalError('not_found', 'No such refund of this creator');
      }
      return withReceiptRetry(() => numberOnce(input));
    },
  };
}
