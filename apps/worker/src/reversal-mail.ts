import {
  markDisputeMailed,
  markRefundMailed,
  paymentNoticeOf,
  recoveriesOf,
  type DisputeRow,
  type RefundRow,
  type TenantDb,
} from '@aera/db';
import { formatMoney, money, PLATFORM_TIME_ZONE } from '@aera/domain';
import type { DisputeNoticeMail, RefundNoticeMail } from '@aera/email';
import { isLocale, type Locale } from '@aera/i18n';
import { libraryUrl, yearInZurich } from './checkout.js';
import { membershipsUrl } from './membership-mail.js';
import type { ReversalDeps } from './reversals.js';

/**
 * The e-mails of section 22 (F-67 point 8), each sent once:
 *
 * - a booked refund gets its credit note number (F-57's counter), and the
 *   fan an e-mail with it; the credit note lies as PDF where the receipt
 *   is: in the library, or with the memberships;
 * - money a dispute withdrew is told to the creator's owner, with the
 *   share taken back and the fee the creator bears.
 *
 * Both run again after every event of the refund or dispute: a step that
 * was done finds itself done, and a lost e-mail goes out with the next.
 */

/** The id of a refund's e-mail; the e-mail queue keeps it a day, against doubles. */
export function refundMailJobId(refundId: string): string {
  return `refund_notice_${refundId}`;
}

/** The id of a dispute's e-mail to the creator. */
export function disputeMailJobId(disputeId: string): string {
  return `dispute_notice_${disputeId}`;
}

/** The studio's income, where a creator sees refunds and disputes (section 23). */
export function incomeUrl(webOrigin: string): string {
  return new URL('/studio/einnahmen', webOrigin).toString();
}

export type MailOutcome = 'queued' | 'done' | 'no_address' | 'no_item';

const localeOf = (value: string): Locale => (isLocale(value) ? value : 'de-CH');

async function pageNameOf(tenant: TenantDb): Promise<string | null> {
  const page = await tenant.page.findUnique({
    where: { creatorId: tenant.creatorId },
    select: { name: true },
  });
  return page?.name ?? null;
}

/**
 * Numbers the credit note of a booked refund and queues the fan's e-mail,
 * once; a deleted account receives none (F-15).
 */
export async function mailRefund(
  deps: ReversalDeps,
  tenant: TenantDb,
  refund: RefundRow,
  log: Record<string, unknown>,
): Promise<MailOutcome | 'not_booked'> {
  if (refund.status !== 'succeeded' || refund.bookingId === null || refund.succeededAt === null) {
    return 'not_booked';
  }
  const creditNoteNumber = await deps.db.reversals.assignCreditNoteNumber({
    refundId: refund.id,
    creatorId: tenant.creatorId,
    year: yearInZurich(refund.succeededAt),
  });
  if (refund.mailedAt !== null) return 'done';
  const notice = await paymentNoticeOf(tenant, refund.paymentId);
  const pageName = await pageNameOf(tenant);
  if (notice === null || notice.item === null || pageName === null) {
    deps.logger.error(log, 'refund e-mail not sent: the page or what was paid for is gone');
    return 'no_item';
  }
  const [address] = notice.payerId === null ? [] : await deps.db.mail.addressesOf([notice.payerId]);
  if (address === undefined) {
    deps.logger.info(log, 'no refund e-mail: the payer has no account');
    return 'no_address';
  }
  const locale = localeOf(notice.locale);
  const membership = notice.item.kind === 'membership';
  const mail: RefundNoticeMail = {
    kind: 'refund_notice',
    to: address.email,
    locale,
    pageName,
    item: notice.item,
    amount: formatMoney(money(refund.amount, refund.currency), locale),
    full: refund.full === true,
    ends: refund.endsAccess === true ? (membership ? 'membership' : 'purchase') : null,
    creditNoteNumber,
    receiptNumber: notice.receiptNumber,
    refundedAt: refund.succeededAt.toISOString(),
    timeZone: PLATFORM_TIME_ZONE,
    url: membership ? membershipsUrl(deps.platform.webOrigin) : libraryUrl(deps.platform.webOrigin),
  };
  await deps.emails.queue([{ id: refundMailJobId(refund.id), data: mail }]);
  await markRefundMailed(tenant, refund.id, deps.now());
  return 'queued';
}

/**
 * Tells the creator's owner that a dispute took money, once the provider
 * withdrew it: the share taken back, and the fee if the creator bears it.
 */
export async function mailDispute(
  deps: ReversalDeps,
  tenant: TenantDb,
  dispute: DisputeRow,
  log: Record<string, unknown>,
): Promise<MailOutcome | 'not_withdrawn'> {
  if (dispute.withdrawalId === null) return 'not_withdrawn';
  if (dispute.mailedAt !== null) return 'done';
  const notice = await paymentNoticeOf(tenant, dispute.paymentId);
  const pageName = await pageNameOf(tenant);
  if (notice === null || notice.item === null || pageName === null) {
    deps.logger.error(log, 'dispute e-mail not sent: the page or what was paid for is gone');
    return 'no_item';
  }
  const ownerId = await deps.db.onboarding.ownerOf(tenant.creatorId);
  const [address] = ownerId === null ? [] : await deps.db.mail.addressesOf([ownerId]);
  if (address === undefined) {
    deps.logger.warn(log, 'no dispute e-mail: the page has no owner with an account');
    return 'no_address';
  }
  const locale = localeOf(address.locale);
  const fee = (await recoveriesOf(tenant, dispute.paymentId)).find(
    (recovery) => recovery.disputeId === dispute.id && recovery.kind === 'dispute_fee',
  );
  const mail: DisputeNoticeMail = {
    kind: 'dispute_notice',
    to: address.email,
    locale,
    pageName,
    item: notice.item,
    amount: formatMoney(money(dispute.amount, dispute.currency), locale),
    share: formatMoney(money(dispute.creatorShare ?? 0n, dispute.currency), locale),
    fee: fee === undefined ? null : formatMoney(money(fee.amount, fee.currency), locale),
    paidAt: notice.paidAt.toISOString(),
    timeZone: PLATFORM_TIME_ZONE,
    url: incomeUrl(deps.platform.webOrigin),
  };
  await deps.emails.queue([{ id: disputeMailJobId(dispute.id), data: mail }]);
  await markDisputeMailed(tenant, dispute.id, deps.now());
  return 'queued';
}
