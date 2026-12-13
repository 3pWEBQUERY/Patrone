import type { Logger } from 'pino';
import {
  attachCheckoutSession,
  endOrder,
  findConversation,
  findOrder,
  firstPaymentAt,
  markOrderMailed,
  markOrderProcessing,
  OrderError,
  orderPaymentKey,
  paidMessageOf,
  payOrder,
  scheduleTransfer,
  type Database,
  type OrderRow,
  type ProviderEventRow,
  type TenantDb,
} from '@aera/db';
import {
  formatMoney,
  money,
  paymentJournal,
  PaymentRuleError,
  platformFeeOf,
  PLATFORM_TIME_ZONE,
  splitPayment,
  transferDueAt,
  type CheckoutOutcome,
  type Journal,
} from '@aera/domain';
import {
  inboxPaidMailJobId,
  type EmailJob,
  type InboxChanged,
  type PurchaseReceiptMail,
} from '@aera/email';
import type {
  CheckoutPayment,
  OrderChanged,
  PaymentProvider,
  ProviderCheckout,
  StreamAlertRaised,
} from '@aera/payments';
import type { QueuedJob } from './data-export.js';
import { announceInbox, fanInboxUrl, paidMessageMail } from './inbox-mail.js';
import { raiseAlertOf } from './stream-alerts.js';

/**
 * Fulfils one-off purchases and tips (section 19, PRD KA-1 to KA-4) from
 * the provider's checkout events. As for every event, the checkout is read
 * fresh from the provider; the event only says that something changed.
 *
 * A paid checkout, in this order, each step safe to repeat:
 * 1. pays the order: the booking, the buyer's entitlement and the order in
 *    one transaction (`payOrder`); a guest gets an account (F-55);
 * 2. plans the transfer of the creator's share (section 18);
 * 3. gives the order its receipt number (F-57);
 * 4. queues the receipt e-mail, once;
 * 5. for a paid message: tells the page's owner and both open pages.
 * If the worker stops half-way, the event is handled again and the steps
 * that were done find themselves done.
 */

export interface CheckoutPlatform {
  readonly webOrigin: string;
  /** Platform fees in basis points (PRD section 2: configuration until decided). */
  readonly fees: { readonly standardBps: number; readonly tipsBps: number };
  readonly newCreatorTransferDelayDays: number;
  readonly newCreatorPeriodDays: number;
}

export interface CheckoutDeps {
  readonly db: Database;
  readonly provider: PaymentProvider;
  /** Puts e-mails into the e-mail queue; a second job under an id it holds adds none. */
  readonly emails: { queue(jobs: readonly QueuedJob<EmailJob>[]): Promise<void> };
  /** Tells the API that an order changed, for the buyer's open page (M-10). */
  readonly orderEvents: { changed(event: OrderChanged): Promise<void> };
  /** The inbox (section 24): signs the e-mails' unsubscribe links, tells the open pages. */
  readonly inbox: InboxLink;
  /** Tells the API that a page has a new stream alert (section 25). */
  readonly streamAlertEvents: { changed(event: StreamAlertRaised): Promise<void> };
  readonly platform: CheckoutPlatform;
  readonly logger: Logger;
  readonly now: () => Date;
}

export interface InboxLink {
  /** Signs the unsubscribe links (EMAIL_LINK_SECRET). */
  readonly linkKey: Buffer;
  /** Tells the API that a conversation changed (aera:inbox:changed). */
  readonly events: { changed(event: InboxChanged): Promise<void> };
}

export interface CheckoutHandled {
  readonly outcome: 'processed' | 'ignored';
  readonly note?: string;
}

const processed = (note?: string): CheckoutHandled =>
  note === undefined ? { outcome: 'processed' } : { outcome: 'processed', note };
const ignored = (note: string): CheckoutHandled => ({ outcome: 'ignored', note });

/** The events of checkout sessions; all four are handled from a fresh read. */
export const CHECKOUT_EVENT_PREFIX = 'v1.checkout.session.';

const ASYNC_FAILED = 'v1.checkout.session.async_payment_failed';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Paid by the fan, but the provider has not booked the payment yet; a later attempt reads it again. */
export class PaymentNotBookedYet extends Error {
  constructor(checkoutId: string) {
    super(`Checkout ${checkoutId} is paid, but its payment is not booked yet`);
    this.name = 'PaymentNotBookedYet';
  }
}

/**
 * What happened to a checkout, from the provider's fresh read. A completed
 * checkout without the money is pending or failed alike; only the event
 * tells the two apart. Null while the checkout is open.
 */
export function checkoutOutcome(
  checkout: Pick<ProviderCheckout, 'status' | 'paid'>,
  eventType: string,
): CheckoutOutcome | null {
  switch (checkout.status) {
    case 'open':
      return null;
    case 'expired':
      return 'expired';
    case 'complete':
      if (checkout.paid) return 'paid';
      return eventType === ASYNC_FAILED ? 'failed' : 'pending';
  }
}

/** The place in the web app where a buyer finds what they bought and their receipts. */
export function libraryUrl(webOrigin: string): string {
  return new URL('/bibliothek', webOrigin).toString();
}

/** The id of an order's receipt e-mail; the e-mail queue keeps it a day, against doubles. */
export function receiptJobId(orderId: string): string {
  return `receipt_${orderId}`;
}

/** The calendar year of a moment in Zurich: receipt numbers count per year there. */
export function yearInZurich(at: Date): number {
  return Number(
    new Intl.DateTimeFormat('en-US', { timeZone: PLATFORM_TIME_ZONE, year: 'numeric' }).format(at),
  );
}

/** The booking of an order's payment: the fee rate of tips or of everything else. */
export function orderJournal(
  platform: CheckoutPlatform,
  order: Pick<OrderRow, 'id' | 'creatorId' | 'kind' | 'amount' | 'currency'>,
  payment: Pick<CheckoutPayment, 'tax' | 'fee' | 'paidAt'>,
): Journal {
  const gross = money(order.amount, order.currency);
  const tax = money(payment.tax, order.currency);
  const bps = order.kind === 'tip' ? platform.fees.tipsBps : platform.fees.standardBps;
  return paymentJournal({
    creatorId: order.creatorId,
    idempotencyKey: orderPaymentKey(order.id),
    occurredAt: payment.paidAt,
    split: splitPayment({
      gross,
      tax,
      paymentFee: money(payment.fee, order.currency),
      platformFee: platformFeeOf(gross, tax, bps),
    }),
  });
}

type Found =
  | { readonly kind: 'found'; readonly tenant: TenantDb; readonly order: OrderRow }
  | { readonly kind: 'none'; readonly note: string };

/**
 * The order behind a checkout: by the session the order notes, else by the
 * ids the checkout carries, for the API may have stopped between opening
 * the checkout and noting it. Then the order takes the checkout on.
 */
async function orderOf(
  deps: CheckoutDeps,
  checkout: ProviderCheckout,
  log: Record<string, unknown>,
): Promise<Found> {
  const noted = await deps.db.orders.bySession(checkout.id);
  const ref =
    noted ??
    (checkout.orderId !== null &&
    checkout.creatorId !== null &&
    UUID.test(checkout.orderId) &&
    UUID.test(checkout.creatorId)
      ? { id: checkout.orderId, creatorId: checkout.creatorId }
      : null);
  if (ref === null) return { kind: 'none', note: 'The checkout belongs to no order of Aera' };
  const tenant = deps.db.forCreator(ref.creatorId);
  let order = await findOrder(tenant, ref.id);
  if (order === null)
    return { kind: 'none', note: 'The checkout names an order Aera does not have' };
  if (order.providerSessionId === null) {
    try {
      await attachCheckoutSession(tenant, order.id, checkout.id);
    } catch (error) {
      if (!(error instanceof OrderError)) throw error;
    }
    order = (await findOrder(tenant, ref.id)) ?? order;
  }
  if (order.providerSessionId !== checkout.id) {
    deps.logger.error(
      { ...log, orderId: order.id, otherCheckoutId: order.providerSessionId },
      'checkout of an order that has another checkout or none',
    );
    return { kind: 'none', note: 'The order does not belong to this checkout' };
  }
  return { kind: 'found', tenant, order };
}

/** The buyer: the signed-in fan, or the account of the address a guest typed (F-55). */
async function buyerOf(deps: CheckoutDeps, order: OrderRow): Promise<string | null> {
  // An order that ended has forgotten the guest's address; it cannot be paid.
  if (order.buyerId !== null || order.guestEmail === null) return order.buyerId;
  const account = await deps.db.accounts.accountForPurchase(order.guestEmail, order.locale);
  return account?.userId ?? null;
}

/** A row by its id, also from the trash: what was bought keeps its name there (F-59). */
async function alsoTrashed<T>(
  find: (where: { id: string; deletedAt?: { not: null } }) => Promise<T | null>,
  id: string | null,
): Promise<T | null> {
  if (id === null) return null;
  return (await find({ id })) ?? (await find({ id, deletedAt: { not: null } }));
}

/**
 * The post's title or the product's name, as the receipt names what was
 * bought; a tip, a message or an attachment goes without a name.
 */
async function itemOf(
  tenant: TenantDb,
  order: OrderRow,
): Promise<PurchaseReceiptMail['item'] | null> {
  switch (order.kind) {
    case 'tip':
      return { kind: 'tip' };
    case 'message':
      return { kind: 'message' };
    case 'attachment':
      return { kind: 'attachment' };
    case 'post': {
      const post = await alsoTrashed(
        (where) => tenant.post.findFirst({ where, select: { title: true } }),
        order.postId,
      );
      return post === null ? null : { kind: 'post', title: post.title };
    }
    case 'product': {
      const product = await alsoTrashed(
        (where) => tenant.product.findFirst({ where, select: { name: true } }),
        order.productId,
      );
      return product === null ? null : { kind: 'product', name: product.name };
    }
  }
}

/** Queues the receipt e-mail of a paid order, once; a deleted account receives none (F-15). */
async function sendReceipt(
  deps: CheckoutDeps,
  tenant: TenantDb,
  order: OrderRow & { readonly buyerId: string; readonly paidAt: Date },
  receiptNumber: string,
  log: Record<string, unknown>,
): Promise<'queued' | 'no_address' | 'no_item'> {
  const [address] = await deps.db.mail.addressesOf([order.buyerId]);
  if (address === undefined) return 'no_address';
  const page = await tenant.page.findUnique({
    where: { creatorId: tenant.creatorId },
    select: { name: true },
  });
  const item = await itemOf(tenant, order);
  if (page === null || item === null) {
    deps.logger.error(log, 'receipt e-mail not sent: the page or what was bought is gone');
    return 'no_item';
  }
  const mail: PurchaseReceiptMail = {
    kind: 'purchase_receipt',
    to: address.email,
    locale: order.locale,
    pageName: page.name,
    item,
    amount: formatMoney(money(order.amount, order.currency), order.locale),
    receiptNumber,
    paidAt: order.paidAt.toISOString(),
    timeZone: PLATFORM_TIME_ZONE,
    url:
      order.kind === 'message' || order.kind === 'attachment'
        ? fanInboxUrl(deps.platform.webOrigin)
        : libraryUrl(deps.platform.webOrigin),
  };
  await deps.emails.queue([{ id: receiptJobId(order.id), data: mail }]);
  await markOrderMailed(tenant, order.id, deps.now());
  return 'queued';
}

/**
 * Steps 2 to 6 for a paid order; each finds itself done when it was. A paid
 * message gets its transfer with the answer (section 24, PRD section 9):
 * until then the creator has delivered nothing. Last, a tip or a purchase
 * raises its stream alert (section 25).
 */
async function afterPayment(
  deps: CheckoutDeps,
  tenant: TenantDb,
  order: OrderRow,
  payment: CheckoutPayment,
  log: Record<string, unknown>,
): Promise<void> {
  const { buyerId, paidAt, paymentId } = order;
  if (buyerId === null || paidAt === null || paymentId === null) {
    throw new Error(`Order ${order.id} is paid without buyer, time or booking`);
  }
  if (order.kind !== 'message') {
    await scheduleTransfer(deps.db, {
      creatorId: order.creatorId,
      paymentId,
      sourceChargeId: payment.chargeId,
      dueAt: transferDueAt({
        paidAt,
        firstPaymentAt: (await firstPaymentAt(tenant)) ?? paidAt,
        delayDays: deps.platform.newCreatorTransferDelayDays,
        newCreatorDays: deps.platform.newCreatorPeriodDays,
      }),
    });
  }
  const receiptNumber = await deps.db.orders.assignReceiptNumber({
    orderId: order.id,
    creatorId: order.creatorId,
    year: yearInZurich(paidAt),
  });
  if (order.mailedAt === null) {
    const sent = await sendReceipt(deps, tenant, { ...order, buyerId, paidAt }, receiptNumber, log);
    if (sent === 'no_address') deps.logger.info(log, 'no receipt e-mail: the account is deleted');
  }
  if (order.kind === 'message') await tellOfPaidMessage(deps, tenant, order, log);
  if (order.kind === 'tip') {
    await raiseAlertOf(
      deps,
      tenant,
      paymentId,
      { kind: 'tip', amount: order.amount, currency: order.currency },
      log,
    );
  } else if (order.kind === 'post' || order.kind === 'product') {
    await raiseAlertOf(deps, tenant, paymentId, { kind: 'purchase', item: order.kind }, log);
  }
}

/**
 * Step 5: the page's owner hears of the new paid message, with its deadline
 * (F-73 point 9), and both sides' open pages show it. Repeated with the
 * event, the e-mail queue holds its id against a second one; a message no
 * longer open needs no news.
 */
async function tellOfPaidMessage(
  deps: CheckoutDeps,
  tenant: TenantDb,
  order: OrderRow,
  log: Record<string, unknown>,
): Promise<void> {
  const message = await paidMessageOf(tenant, order.id);
  // A paid message order always has its message (trigger orders_paid_message).
  if (message === null) throw new Error(`Paid message order ${order.id} has no message`);
  const mail = await paidMessageMail(
    { db: deps.db, linkKey: deps.inbox.linkKey, platform: deps.platform, logger: deps.logger },
    tenant,
    message,
    false,
  );
  if (typeof mail === 'string') {
    deps.logger.info(
      { ...log, messageId: message.id, reason: mail },
      'no e-mail of a paid message',
    );
  } else {
    await deps.emails.queue([{ id: inboxPaidMailJobId(message.id, false), data: mail }]);
  }
  const conversation = await findConversation(tenant, message.conversationId);
  if (conversation !== null) {
    await announceInbox(deps.inbox.events, deps.logger, {
      creatorId: order.creatorId,
      conversationId: message.conversationId,
      fanId: conversation.fanId,
    });
  }
}

/**
 * Tells a page that waits for the order (M-10). The booking stands either
 * way: should Redis fail, the page learns it from its next look at the order.
 */
async function announce(
  deps: CheckoutDeps,
  order: Pick<OrderRow, 'id' | 'creatorId'>,
  log: Record<string, unknown>,
): Promise<void> {
  try {
    await deps.orderEvents.changed({ creatorId: order.creatorId, orderId: order.id });
  } catch (error) {
    deps.logger.warn(
      { ...log, reason: error instanceof Error ? error.message : String(error) },
      'order change not announced',
    );
  }
}

async function pay(
  deps: CheckoutDeps,
  tenant: TenantDb,
  order: OrderRow,
  payment: CheckoutPayment,
  log: Record<string, unknown>,
): Promise<CheckoutHandled> {
  let journal: Journal;
  try {
    journal = orderJournal(deps.platform, order, payment);
  } catch (error) {
    if (!(error instanceof PaymentRuleError)) throw error;
    deps.logger.error({ ...log, code: error.code }, 'paid checkout cannot be booked');
    return ignored(`Needs a look by hand: ${error.message}`);
  }
  let paid: Awaited<ReturnType<typeof payOrder>>;
  try {
    paid = await payOrder(tenant, {
      orderId: order.id,
      buyerId: await buyerOf(deps, order),
      paidAt: payment.paidAt,
      providerPaymentId: payment.paymentId,
      providerChargeId: payment.chargeId,
      paymentMethod: payment.method,
      journal,
    });
  } catch (error) {
    if (
      error instanceof OrderError &&
      (error.code === 'not_payable' || error.code === 'buyer_missing')
    ) {
      deps.logger.error(
        { ...log, code: error.code },
        'checkout paid, but its order cannot be paid',
      );
      return ignored(`Needs a look by hand: ${error.message}`);
    }
    throw error;
  }
  // Access is in place once the order is paid; the page needs no more.
  if (paid.status === 'paid') await announce(deps, order, log);
  await afterPayment(deps, tenant, paid.order, payment, log);
  if (paid.status === 'paid') {
    deps.logger.info({ ...log, paymentId: paid.journal.id }, 'order paid');
    return processed('Paid');
  }
  return processed();
}

/**
 * Handles one checkout event of the platform's own account, for an order;
 * ./payments.ts read the checkout and sends those of memberships elsewhere.
 */
export async function checkoutEvent(
  deps: CheckoutDeps,
  event: ProviderEventRow,
  checkout: ProviderCheckout,
): Promise<CheckoutHandled> {
  const log = { eventId: event.id, checkoutId: checkout.id };
  const found = await orderOf(deps, checkout, log);
  if (found.kind === 'none') return ignored(found.note);
  const { tenant, order } = found;
  const orderLog = { ...log, orderId: order.id, creatorId: order.creatorId };
  if (checkout.amount !== order.amount || checkout.currency !== order.currency) {
    deps.logger.error(
      { ...orderLog, amount: checkout.amount, currency: checkout.currency },
      'checkout differs from its order',
    );
    return ignored('The checkout differs from its order in amount or currency; nothing booked');
  }
  const outcome = checkoutOutcome(checkout, event.type);
  const at = deps.now();
  switch (outcome) {
    case null:
      return ignored('The checkout is still open');
    case 'pending': {
      const change = await markOrderProcessing(tenant, {
        orderId: order.id,
        providerPaymentId: null,
        at,
      });
      if (change.status !== 'changed') return processed();
      await announce(deps, order, orderLog);
      return processed('Waiting for the money');
    }
    case 'failed':
    case 'expired': {
      const change = await endOrder(tenant, { orderId: order.id, status: outcome, at });
      if (change.status !== 'changed') return processed();
      await announce(deps, order, orderLog);
      return processed(`Order ${outcome}`);
    }
    case 'paid':
      if (checkout.payment === null) throw new PaymentNotBookedYet(checkout.id);
      return pay(deps, tenant, order, checkout.payment, orderLog);
  }
}
