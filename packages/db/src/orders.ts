import { type Journal, type OrderKind, type OrderStatus, type PostedJournal } from '@aera/domain';
import type { Prisma, PrismaClient } from './generated/prisma/client.js';
import { openPaidMessage } from './inbox.js';
import { postJournalWith } from './ledger.js';
import { ReceiptRace, takeReceiptNumber, withReceiptRetry } from './receipts.js';
import { isUuid, type TenantDb, type TenantModels } from './tenant.js';

/**
 * Orders of fans (section 19; PRD E-3 to E-6, F-2, F-3, F-5; F-55 to F-58):
 * a post on its own, a product or a tip; in the inbox a paid message or a
 * paid attachment (section 24; D-2, D-3).
 *
 * - An order opens before the checkout, with the amount the server worked
 *   out; a product with licence keys holds one free key from then on, so
 *   that two fans never pay for the last key.
 * - Paying books the payment, grants the entitlement and closes the order
 *   in one transaction of the creator; the database refuses a paid order
 *   without its booking or its entitlement (migration checkout). A paid
 *   message gets no entitlement: its text moves from the order into the
 *   conversation, where its deadline starts (inbox.ts).
 * - A failed or expired order lets go of its key, of a guest's address and
 *   of the text of a message.
 * - The receipt number follows the payment, without gaps (F-57).
 *
 * Everything about one creator's orders goes through the creator's TenantDb.
 * The platform side (`createOrders`) finds the creator behind a checkout
 * session and counts receipt numbers; it returns ids only.
 */

export interface OrderRow {
  readonly id: string;
  readonly creatorId: string;
  readonly kind: OrderKind;
  readonly postId: string | null;
  readonly productId: string | null;
  /** Set exactly for an attachment (section 24). */
  readonly attachmentId: string | null;
  readonly priceId: string | null;
  readonly amount: number;
  readonly currency: string;
  readonly buyerId: string | null;
  readonly guest: boolean;
  readonly guestEmail: string | null;
  readonly tipMessage: string | null;
  readonly locale: OrderLocale;
  readonly status: OrderStatus;
  readonly providerSessionId: string | null;
  readonly providerPaymentId: string | null;
  readonly providerChargeId: string | null;
  readonly paymentMethod: string | null;
  readonly paymentId: string | null;
  readonly receiptNumber: string | null;
  readonly paidAt: Date | null;
  readonly mailedAt: Date | null;
  readonly createdAt: Date;
  /** The licence key the order holds, if its product has keys. */
  readonly licenseKeyId: string | null;
}

const ORDER = {
  id: true,
  creatorId: true,
  kind: true,
  postId: true,
  productId: true,
  attachmentId: true,
  priceId: true,
  amount: true,
  currency: true,
  buyerId: true,
  guest: true,
  guestEmail: true,
  tipMessage: true,
  locale: true,
  status: true,
  providerSessionId: true,
  providerPaymentId: true,
  providerChargeId: true,
  paymentMethod: true,
  paymentId: true,
  receiptNumber: true,
  paidAt: true,
  mailedAt: true,
  createdAt: true,
  licenseKey: { select: { id: true } },
} as const;

type StoredOrder = Omit<OrderRow, 'licenseKeyId' | 'locale'> & {
  locale: string;
  licenseKey: { id: string } | null;
};

function toOrder(row: StoredOrder): OrderRow {
  const { licenseKey, locale, ...rest } = row;
  // The check constraint orders_locale allows these two only.
  return { ...rest, locale: locale as OrderLocale, licenseKeyId: licenseKey?.id ?? null };
}

export class OrderError extends Error {
  readonly code:
    /** Every licence key of the product is held by another order. */
    | 'sold_out'
    /** No such order of this creator. */
    | 'not_found'
    /** The order already has a checkout session, or is no longer open. */
    | 'not_open'
    /** The order failed or expired; it cannot be paid any more. */
    | 'not_payable'
    /** A guest's order needs the buyer's account when it is paid. */
    | 'buyer_missing'
    /** The booking is not the payment of this order. */
    | 'wrong_booking';

  constructor(code: OrderError['code'], message: string) {
    super(message);
    this.name = 'OrderError';
    this.code = code;
  }
}

/** Who buys: a signed-in fan, or a guest with the address they typed (F-55). */
export type OrderBuyer =
  | { readonly kind: 'user'; readonly userId: string }
  | {
      readonly kind: 'guest';
      /** Lower case; the caller has checked it. */
      readonly email: string;
      /** SHA-256 of the purchase key the guest's browser keeps. */
      readonly claimHash: Uint8Array;
    };

/** The language of the checkout and the receipt (check constraint orders_locale). */
export type OrderLocale = 'de-CH' | 'en';

interface NewOrderBase {
  readonly amount: number;
  readonly currency: string;
  readonly buyer: OrderBuyer;
  readonly locale: OrderLocale;
}

export type NewOrder =
  | (NewOrderBase & { readonly kind: 'post'; readonly postId: string; readonly priceId: string })
  | (NewOrderBase & {
      readonly kind: 'product';
      readonly productId: string;
      readonly priceId: string;
    })
  | (NewOrderBase & { readonly kind: 'tip'; readonly tipMessage: string | null })
  /** A paid message (D-2): its text waits in the order for the payment. */
  | (NewOrderBase & {
      readonly kind: 'message';
      readonly priceId: string;
      /** Normalised and checked by the caller (`messageTextProblem`). */
      readonly messageBody: string;
    })
  /** A paid attachment (D-3), bought by the fan of its conversation. */
  | (NewOrderBase & {
      readonly kind: 'attachment';
      readonly attachmentId: string;
      readonly priceId: string;
    });

/** How the payment of an order is found in the ledger. */
export function orderPaymentKey(orderId: string): string {
  return `order:${orderId}:payment`;
}

/**
 * Opens an order. For a product with licence keys, the order takes the
 * oldest free key; if none is free, nothing is stored and `sold_out` is
 * thrown. The database checks that the price is the one in force for what
 * is sold and that the amount fits it.
 */
export async function openOrder(tenant: TenantDb, input: NewOrder): Promise<OrderRow> {
  return tenant.transaction(async (tx) => {
    const order = await tx.order.create({
      data: {
        creatorId: tenant.creatorId,
        kind: input.kind,
        postId: input.kind === 'post' ? input.postId : null,
        productId: input.kind === 'product' ? input.productId : null,
        attachmentId: input.kind === 'attachment' ? input.attachmentId : null,
        priceId: input.kind === 'tip' ? null : input.priceId,
        amount: input.amount,
        currency: input.currency,
        buyerId: input.buyer.kind === 'user' ? input.buyer.userId : null,
        guest: input.buyer.kind === 'guest',
        guestEmail: input.buyer.kind === 'guest' ? input.buyer.email : null,
        claimHash: input.buyer.kind === 'guest' ? Uint8Array.from(input.buyer.claimHash) : null,
        tipMessage: input.kind === 'tip' ? input.tipMessage : null,
        messageBody: input.kind === 'message' ? input.messageBody : null,
        locale: input.locale,
      },
      select: { id: true },
    });
    if (input.kind === 'product') await holdLicenseKey(tx, input.productId, order.id);
    return toOrder(await tx.order.findUniqueOrThrow({ where: { id: order.id }, select: ORDER }));
  });
}

/** Gives the order the oldest free key of its product, if the product has keys. */
async function holdLicenseKey(tx: TenantModels, productId: string, orderId: string): Promise<void> {
  if ((await tx.licenseKey.count({ where: { productId } })) === 0) return;
  for (;;) {
    const free = await tx.licenseKey.findFirst({
      where: { productId, orderId: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
    if (free === null) throw new OrderError('sold_out', 'Every licence key is held by an order');
    // Another checkout may take the same key first; then the next one.
    const { count } = await tx.licenseKey.updateMany({
      where: { id: free.id, orderId: null },
      data: { orderId },
    });
    if (count === 1) return;
  }
}

export async function findOrder(tenant: TenantDb, orderId: string): Promise<OrderRow | null> {
  if (!isUuid(orderId)) return null;
  const row = await tenant.order.findFirst({ where: { id: orderId }, select: ORDER });
  return row === null ? null : toOrder(row);
}

/**
 * Who may follow an order: the signed-in buyer, or the browser that holds
 * the purchase key of a guest's order (F-55). Either one may be missing.
 */
export interface OrderReader {
  readonly userId: string | null;
  /** SHA-256 (hex) of the purchase key the browser sent. */
  readonly claimHash: string | null;
}

/** An order its buyer or its guest browser follows; null for anyone else. */
export async function findBuyerOrder(
  tenant: TenantDb,
  orderId: string,
  reader: OrderReader,
): Promise<OrderRow | null> {
  if (!isUuid(orderId)) return null;
  const by: Prisma.OrderWhereInput[] = [];
  if (reader.userId !== null && isUuid(reader.userId)) by.push({ buyerId: reader.userId });
  if (reader.claimHash !== null && /^[0-9a-f]{64}$/.test(reader.claimHash)) {
    by.push({ claimHash: Uint8Array.from(Buffer.from(reader.claimHash, 'hex')) });
  }
  if (by.length === 0) return null;
  const row = await tenant.order.findFirst({ where: { id: orderId, OR: by }, select: ORDER });
  return row === null ? null : toOrder(row);
}

/** Notes the provider's checkout session of an open order; once. */
export async function attachCheckoutSession(
  tenant: TenantDb,
  orderId: string,
  sessionId: string,
): Promise<void> {
  const { count } = await tenant.order.updateMany({
    where: { id: orderId, status: 'open', providerSessionId: null },
    data: { providerSessionId: sessionId },
  });
  if (count === 0) {
    const order = await findOrder(tenant, orderId);
    if (order === null) throw new OrderError('not_found', 'No such order of this creator');
    throw new OrderError('not_open', 'The order already has a checkout session or is not open');
  }
}

/**
 * Takes the row lock of an order that is still open or processing; null if
 * it is not. A second delivery of the same event waits here until the
 * first one commits, and then finds the order settled.
 */
async function lockUnsettled(tx: TenantModels, orderId: string, at: Date): Promise<boolean> {
  const { count } = await tx.order.updateMany({
    where: { id: orderId, status: { in: ['open', 'processing'] } },
    data: { updatedAt: at },
  });
  return count === 1;
}

async function settledOrder(tx: TenantModels, orderId: string): Promise<OrderRow> {
  const row = await tx.order.findFirst({ where: { id: orderId }, select: ORDER });
  if (row === null) throw new OrderError('not_found', 'No such order of this creator');
  return toOrder(row);
}

export type OrderChange =
  | { readonly status: 'changed'; readonly order: OrderRow }
  /** The order was already in that status or past it; nothing changed. */
  | { readonly status: 'unchanged'; readonly order: OrderRow };

/** The checkout completed and the money comes later (SEPA). */
export async function markOrderProcessing(
  tenant: TenantDb,
  input: { readonly orderId: string; readonly providerPaymentId: string | null; readonly at: Date },
): Promise<OrderChange> {
  return tenant.transaction(async (tx) => {
    const { count } = await tx.order.updateMany({
      where: { id: input.orderId, status: 'open' },
      data: {
        status: 'processing',
        ...(input.providerPaymentId === null ? {} : { providerPaymentId: input.providerPaymentId }),
        updatedAt: input.at,
      },
    });
    const order = await settledOrder(tx, input.orderId);
    return { status: count === 1 ? 'changed' : 'unchanged', order };
  });
}

/**
 * The payment failed or the checkout ran out: the order ends, lets go of
 * its licence key and forgets the address a guest typed and the text of a
 * message that never reached the creator.
 */
export async function endOrder(
  tenant: TenantDb,
  input: { readonly orderId: string; readonly status: 'failed' | 'expired'; readonly at: Date },
): Promise<OrderChange> {
  return tenant.transaction(async (tx) => {
    const from =
      input.status === 'expired' ? ['open' as const] : ['open' as const, 'processing' as const];
    const { count } = await tx.order.updateMany({
      where: { id: input.orderId, status: { in: from } },
      data: { status: input.status, guestEmail: null, messageBody: null, updatedAt: input.at },
    });
    if (count === 1) {
      await tx.licenseKey.updateMany({
        where: { orderId: input.orderId },
        data: { orderId: null },
      });
    }
    const order = await settledOrder(tx, input.orderId);
    return { status: count === 1 ? 'changed' : 'unchanged', order };
  });
}

export interface OrderPayment {
  readonly orderId: string;
  /** The guest's account (F-55); ignored when the order has a buyer already. */
  readonly buyerId: string | null;
  readonly paidAt: Date;
  readonly providerPaymentId: string;
  readonly providerChargeId: string | null;
  readonly paymentMethod: string | null;
  /** The booking, built with `paymentJournal` under `orderPaymentKey`. */
  readonly journal: Journal;
}

export type PaidOrder =
  | { readonly status: 'paid'; readonly order: OrderRow; readonly journal: PostedJournal }
  /** A second delivery: the order was paid already; nothing was booked. */
  | { readonly status: 'already_paid'; readonly order: OrderRow };

/**
 * Pays an order in one transaction: the booking of the payment, the
 * entitlement of the buyer (not for a tip or a message), and the order
 * itself. The key the order holds is now sold; a paid message joins its
 * conversation, open with its deadline. A failed or expired order is
 * refused (`not_payable`): that money needs a look by hand.
 */
export async function payOrder(tenant: TenantDb, input: OrderPayment): Promise<PaidOrder> {
  const { journal } = input;
  if (journal.creatorId !== tenant.creatorId) {
    throw new OrderError('wrong_booking', 'The booking belongs to another creator');
  }
  if (journal.kind !== 'payment' || journal.idempotencyKey !== orderPaymentKey(input.orderId)) {
    throw new OrderError('wrong_booking', 'The booking is not the payment of this order');
  }
  return tenant.transaction(async (tx) => {
    if (!(await lockUnsettled(tx, input.orderId, input.paidAt))) {
      const order = await settledOrder(tx, input.orderId);
      if (order.status === 'paid') return { status: 'already_paid', order };
      throw new OrderError('not_payable', `The order is ${order.status} and cannot be paid`);
    }
    const order = await settledOrder(tx, input.orderId);
    const buyerId = order.buyerId ?? input.buyerId;
    if (buyerId === null) {
      throw new OrderError('buyer_missing', 'A guest order needs the account of its buyer');
    }
    // The text of a message moves into the conversation (check constraint
    // orders_message_body: it stays with the order only while unpaid).
    const text =
      order.kind === 'message'
        ? ((await tx.order.findFirst({ where: { id: order.id }, select: { messageBody: true } }))
            ?.messageBody ?? null)
        : null;
    const booked = await postJournalWith(tx, journal);
    await tx.order.update({
      where: { id: order.id },
      data: {
        status: 'paid',
        buyerId,
        paymentId: booked.journal.id,
        paidAt: input.paidAt,
        providerPaymentId: input.providerPaymentId,
        providerChargeId: input.providerChargeId,
        paymentMethod: input.paymentMethod,
        guestEmail: null,
        messageBody: null,
      },
    });
    const sold = soldResource(order);
    if (sold !== null) {
      await tx.entitlement.create({
        data: {
          creatorId: tenant.creatorId,
          userId: buyerId,
          resourceType: sold.type,
          resourceId: sold.id,
          sourceType: 'order',
          sourceId: order.id,
          startsAt: input.paidAt,
        },
      });
    }
    if (order.kind === 'message') {
      await openPaidMessage(tx, {
        creatorId: tenant.creatorId,
        orderId: order.id,
        fanId: buyerId,
        body: text,
        paidAt: input.paidAt,
      });
    }
    return {
      status: 'paid',
      order: await settledOrder(tx, input.orderId),
      journal: booked.journal,
    };
  });
}

/**
 * Notes that the e-mail about a paid order is queued; true only for the
 * call that noted it, so that the e-mail goes once.
 */
export async function markOrderMailed(
  tenant: TenantDb,
  orderId: string,
  at: Date,
): Promise<boolean> {
  const { count } = await tenant.order.updateMany({
    where: { id: orderId, status: 'paid', mailedAt: null },
    data: { mailedAt: at },
  });
  return count === 1;
}

/** The licence key a paid order holds, for its buyer. */
export async function licenseKeyOf(tenant: TenantDb, orderId: string): Promise<string | null> {
  if (!isUuid(orderId)) return null;
  const key = await tenant.licenseKey.findFirst({
    where: { orderId, order: { status: 'paid' } },
    select: { value: true },
  });
  return key?.value ?? null;
}

/**
 * What a paid order opens: its post, product or attachment. A tip opens
 * nothing, and a message is answered, not opened. The check constraint
 * orders_kind sets the id that goes with each kind.
 */
function soldResource(
  order: OrderRow,
): { readonly type: 'post' | 'product' | 'attachment'; readonly id: string } | null {
  switch (order.kind) {
    case 'post':
      return order.postId === null ? null : { type: 'post', id: order.postId };
    case 'product':
      return order.productId === null ? null : { type: 'product', id: order.productId };
    case 'attachment':
      return order.attachmentId === null ? null : { type: 'attachment', id: order.attachmentId };
    case 'tip':
    case 'message':
      return null;
  }
}

/** Whether anyone ever started to buy this post or product; such rows stay (trash). */
export async function hasOrders(
  tenant: TenantDb,
  item: { readonly postId: string } | { readonly productId: string },
): Promise<boolean> {
  return (await tenant.order.count({ where: item, take: 1 })) > 0;
}

// ── Platform side ──────────────────────────────────────────────────────

/** A paid order in the list of a person's purchases (library, F-57). */
export interface PaidOrderSummary {
  readonly id: string;
  readonly creatorId: string;
  readonly kind: 'post' | 'product' | 'tip';
  readonly postId: string | null;
  readonly productId: string | null;
  readonly amount: number;
  readonly currency: string;
  readonly paidAt: Date;
  readonly receiptNumber: string | null;
  /** The booking of the payment, for its refunds (section 22). */
  readonly paymentId: string;
}

function isLibraryKind(kind: OrderKind): kind is PaidOrderSummary['kind'] {
  return kind === 'post' || kind === 'product' || kind === 'tip';
}

/** Where the next page of purchases starts: after this one. */
export interface PaidOrderCursor {
  readonly paidAt: Date;
  readonly id: string;
}

export interface Orders {
  /**
   * The paid orders of a person at all creators, the newest first, a page
   * at a time after `after`. Only the buyer's own; a guest's purchases are
   * theirs once the order holds their account (F-55).
   */
  paidOf(
    buyerId: string,
    page: { readonly after: PaidOrderCursor | null; readonly limit: number },
  ): Promise<PaidOrderSummary[]>;
  /** The order behind a checkout session; the entry point for its events. */
  bySession(sessionId: string): Promise<{ id: string; creatorId: string } | null>;
  /**
   * Gives a paid order its receipt number (F-57): the next number of the
   * year, without gaps across the platform. A second call returns the same
   * number and counts nothing.
   */
  assignReceiptNumber(input: {
    readonly orderId: string;
    readonly creatorId: string;
    readonly year: number;
  }): Promise<string>;
}

export function createOrders(client: PrismaClient): Orders {
  async function assignOnce(input: {
    readonly orderId: string;
    readonly creatorId: string;
    readonly year: number;
  }): Promise<string> {
    return client.$transaction(async (tx) => {
      const order = await tx.order.findFirst({
        where: { id: input.orderId, creatorId: input.creatorId },
        select: { status: true, receiptNumber: true },
      });
      if (order === null) throw new OrderError('not_found', 'No such order of this creator');
      if (order.receiptNumber !== null) return order.receiptNumber;
      if (order.status !== 'paid') {
        throw new OrderError('not_payable', 'Only a paid order gets a receipt number');
      }
      const number = await takeReceiptNumber(tx, input.year);
      const { count } = await tx.order.updateMany({
        where: { id: input.orderId, creatorId: input.creatorId, receiptNumber: null },
        data: { receiptNumber: number },
      });
      // Another call numbered the order meanwhile: undo this count.
      if (count === 0) throw new ReceiptRace();
      return number;
    });
  }

  return {
    async paidOf(buyerId, { after, limit }) {
      if (!isUuid(buyerId)) return [];
      const rows = await client.order.findMany({
        where: {
          buyerId,
          status: 'paid',
          // Messages and attachments are listed with their conversation.
          kind: { in: ['post', 'product', 'tip'] },
          ...(after === null
            ? {}
            : {
                OR: [
                  { paidAt: { lt: after.paidAt } },
                  { paidAt: after.paidAt, id: { lt: after.id } },
                ],
              }),
        },
        orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
        take: limit,
        select: {
          id: true,
          creatorId: true,
          kind: true,
          postId: true,
          productId: true,
          amount: true,
          currency: true,
          paidAt: true,
          receiptNumber: true,
          paymentId: true,
        },
      });
      // A paid order holds both (check constraint), and the filter keeps the
      // kinds of the library; the types know neither.
      return rows.flatMap(({ paidAt, paymentId, kind, ...row }) =>
        paidAt === null || paymentId === null || !isLibraryKind(kind)
          ? []
          : [{ ...row, kind, paidAt, paymentId }],
      );
    },

    async bySession(sessionId) {
      if (sessionId.length === 0) return null;
      return client.order.findUnique({
        where: { providerSessionId: sessionId },
        select: { id: true, creatorId: true },
      });
    },

    async assignReceiptNumber(input) {
      if (!isUuid(input.orderId) || !isUuid(input.creatorId)) {
        throw new OrderError('not_found', 'No such order of this creator');
      }
      return withReceiptRetry(() => assignOnce(input));
    },
  };
}
