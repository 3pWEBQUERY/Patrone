import type { Logger } from 'pino';
import { findOrder, type Database, type MessageRow, type TenantDb } from '@aera/db';
import { formatMoney, money, PLATFORM_TIME_ZONE } from '@aera/domain';
import {
  signUnsubscribe,
  type InboxAnswerMail,
  type InboxChanged,
  type InboxFreeMail,
  type InboxPaidMail,
  type NotificationKind,
} from '@aera/email';
import { isLocale, type Locale } from '@aera/i18n';
import { unsubscribeUrl } from './post-mail.js';

/**
 * The e-mails of the inbox (section 24, F-73 point 9), shared by the inbox
 * queue and the checkout of a paid message. No text of a message goes by
 * e-mail. Each goes to one person (the page's owner, or the fan), unless
 * they ended that kind for this page (F-6) or their account is deleted
 * (F-15), and carries the link that ends it.
 */

export interface InboxMailDeps {
  readonly db: Database;
  /** Signs the unsubscribe links (EMAIL_LINK_SECRET). */
  readonly linkKey: Buffer;
  readonly platform: { readonly webOrigin: string };
  readonly logger: Logger;
}

/** The fan's inbox in their account (section 24), across every page. */
export function fanInboxUrl(webOrigin: string): string {
  return new URL('/konto/postfach', webOrigin).toString();
}

/** The studio's inbox, in the area «Community» (BAUPLAN section 24). */
export function studioInboxUrl(webOrigin: string): string {
  return new URL('/studio/community', webOrigin).toString();
}

/** Why an e-mail of the inbox is not sent. */
export type NoMail =
  /** The person ended this kind of e-mail for this page (F-6). */
  | 'switched_off'
  /** The account is deleted, or the page has no owner with an account (F-15). */
  | 'no_address'
  /** The page, the message or its order is gone, or the message is no longer open. */
  | 'gone';

interface Recipient {
  readonly userId: string;
  readonly email: string;
  readonly locale: Locale;
  readonly pageName: string;
  readonly unsubscribeUrl: string;
}

/** The person an e-mail of this kind goes to, with the link that ends it; or why none goes. */
export async function recipientOf(
  deps: InboxMailDeps,
  tenant: TenantDb,
  userId: string | null,
  kind: NotificationKind,
): Promise<Recipient | NoMail> {
  if (userId === null) return 'no_address';
  const ended = await tenant.notificationPref.count({
    where: { userId, kind, email: false },
  });
  if (ended > 0) return 'switched_off';
  const [address] = await deps.db.mail.addressesOf([userId]);
  if (address === undefined) return 'no_address';
  const page = await tenant.page.findUnique({
    where: { creatorId: tenant.creatorId },
    select: { name: true },
  });
  if (page === null) return 'gone';
  return {
    userId,
    email: address.email,
    locale: isLocale(address.locale) ? address.locale : 'de-CH',
    pageName: page.name,
    unsubscribeUrl: unsubscribeUrl(
      deps.platform.webOrigin,
      signUnsubscribe(deps.linkKey, { userId, creatorId: tenant.creatorId, kind }),
    ),
  };
}

/**
 * The e-mail of an open paid message to the page's owner: the news of it,
 * or the reminder before its deadline. Not for a message that was answered,
 * expired or refunded in the meantime.
 */
export async function paidMessageMail(
  deps: InboxMailDeps,
  tenant: TenantDb,
  message: MessageRow,
  reminder: boolean,
): Promise<InboxPaidMail | NoMail> {
  if (message.paid === null || message.paid.state !== 'open') return 'gone';
  const order = await findOrder(tenant, message.paid.orderId);
  if (order === null) return 'gone';
  const owner = await recipientOf(
    deps,
    tenant,
    await deps.db.onboarding.ownerOf(tenant.creatorId),
    'inbox_paid',
  );
  if (typeof owner === 'string') return owner;
  return {
    kind: 'inbox_paid',
    to: owner.email,
    locale: owner.locale,
    pageName: owner.pageName,
    reminder,
    amount: formatMoney(money(order.amount, order.currency), owner.locale),
    deadlineAt: message.paid.deadlineAt.toISOString(),
    timeZone: PLATFORM_TIME_ZONE,
    url: studioInboxUrl(deps.platform.webOrigin),
    unsubscribeUrl: owner.unsubscribeUrl,
  };
}

/** New free messages, to the page's owner. */
export function freeMessagesMail(deps: InboxMailDeps, owner: Recipient): InboxFreeMail {
  return {
    kind: 'inbox_free',
    to: owner.email,
    locale: owner.locale,
    pageName: owner.pageName,
    url: studioInboxUrl(deps.platform.webOrigin),
    unsubscribeUrl: owner.unsubscribeUrl,
  };
}

/** The page answered, to the fan. */
export function answerMail(deps: InboxMailDeps, fan: Recipient): InboxAnswerMail {
  return {
    kind: 'inbox_answer',
    to: fan.email,
    locale: fan.locale,
    pageName: fan.pageName,
    url: fanInboxUrl(deps.platform.webOrigin),
    unsubscribeUrl: fan.unsubscribeUrl,
  };
}

/**
 * Tells the open pages of both sides that a conversation changed. What
 * changed stands either way: should Redis fail, the pages learn it from
 * their next look.
 */
export async function announceInbox(
  events: { changed(event: InboxChanged): Promise<void> },
  logger: Logger,
  event: InboxChanged,
): Promise<void> {
  try {
    await events.changed(event);
  } catch (error) {
    logger.warn(
      {
        creatorId: event.creatorId,
        conversationId: event.conversationId,
        reason: error instanceof Error ? error.message : String(error),
      },
      'inbox change not announced',
    );
  }
}
