import type { Logger } from 'pino';
import {
  markRecoveryMailed,
  type Database,
  type MembershipRow,
  type RecoveryMail,
  type RecoveryRow,
  type TenantDb,
} from '@aera/db';
import {
  formatMoney,
  money,
  PLATFORM_TIME_ZONE,
  recoveryDaysLeft,
  reminderDue,
} from '@aera/domain';
import {
  recoveryLinkUrl,
  signRecoveryLink,
  type EmailJob,
  type PaymentRecoveryMail,
} from '@aera/email';
import type { QueuedJob } from './data-export.js';

/**
 * What the e-mails about memberships share: the place where a member
 * manages them, the tier's name, the creator's page, and the e-mails of a
 * payment recovery (section 21, F-66 point 4).
 */

/** The place in the web app where a member manages their memberships (F-64, point 4). */
export function membershipsUrl(webOrigin: string): string {
  return new URL('/konto/mitgliedschaften', webOrigin).toString();
}

/** The creator's page on the platform domain, in the scheme and port of the web app. */
export function creatorPageUrl(webOrigin: string, domain: string, slug: string): string {
  const web = new URL(webOrigin);
  const port = web.port === '' ? '' : `:${web.port}`;
  return `${web.protocol}//${slug}.${domain}${port}/`;
}

/** Alive or in the trash: a membership keeps the name of its tier (F-59, F-63). */
export async function tierNameOf(tenant: TenantDb, tierId: string): Promise<string | null> {
  const select = { name: true } as const;
  const tier =
    (await tenant.tier.findFirst({ where: { id: tierId }, select })) ??
    (await tenant.tier.findFirst({ where: { id: tierId, deletedAt: { not: null } }, select }));
  return tier?.name ?? null;
}

// ── Payment recovery ───────────────────────────────────────────────────

export interface RecoverySettings {
  /** Days from the first failure to the end of the grace period (DUNNING_GRACE_DAYS). */
  readonly graceDays: number;
  /** Days before that end the reminder goes out (DUNNING_REMINDER_DAYS). */
  readonly reminderDays: number;
  /** Signs the link to the page for a new payment method (EMAIL_LINK_SECRET, shared with the API). */
  readonly linkKey: Buffer;
  /** The platform domain, for the creator's page. */
  readonly domain: string;
}

export interface RecoveryMailDeps {
  readonly db: Database;
  /** Puts e-mails into the e-mail queue; a second job under an id it holds adds none. */
  readonly emails: { queue(jobs: readonly QueuedJob<EmailJob>[]): Promise<void> };
  readonly platform: { readonly webOrigin: string };
  readonly recovery: RecoverySettings;
  readonly logger: Logger;
  readonly now: () => Date;
}

/** The id of a recovery's e-mail; the e-mail queue keeps it a day, against doubles. */
export function recoveryMailJobId(recoveryId: string, mail: RecoveryMail): string {
  return `payment_recovery_${mail}_${recoveryId}`;
}

/** Whether the e-mail is due: each once, the first two while open, the last when lost for want of payment. */
export function recoveryMailDue(
  recovery: RecoveryRow,
  mail: RecoveryMail,
  reminderDays: number,
  now: Date,
): boolean {
  switch (mail) {
    case 'failed':
      return recovery.status === 'open' && recovery.failMailedAt === null;
    case 'reminder':
      return recovery.failMailedAt !== null && reminderDue(recovery, reminderDays, now);
    case 'ended':
      return (
        recovery.status === 'lost' &&
        (recovery.lossReason === 'deadline' || recovery.lossReason === 'provider') &&
        recovery.endMailedAt === null
      );
  }
}

export type RecoveryMailOutcome =
  | 'queued'
  | 'not_due'
  /** No address, page or tier: noted as done, so that no sweep tries again. */
  | 'nobody';

/**
 * Queues one e-mail of a recovery, then notes it; a second call finds it
 * noted, and a repeat after a crash in between adds no second job (its id).
 * The link of the first two leads to the page for a new payment method;
 * the e-mail about the end leads to the creator's page.
 */
export async function sendRecoveryMail(
  deps: RecoveryMailDeps,
  tenant: TenantDb,
  recovery: RecoveryRow,
  membership: MembershipRow,
  mail: RecoveryMail,
): Promise<RecoveryMailOutcome> {
  const now = deps.now();
  if (!recoveryMailDue(recovery, mail, deps.recovery.reminderDays, now)) return 'not_due';
  const log = {
    recoveryId: recovery.id,
    subscriptionId: membership.id,
    creatorId: recovery.creatorId,
    mail,
  };
  const [address] =
    membership.userId === null ? [] : await deps.db.mail.addressesOf([membership.userId]);
  const page = await tenant.page.findUnique({
    where: { creatorId: tenant.creatorId },
    select: { name: true, creator: { select: { slug: true } } },
  });
  const tierName = await tierNameOf(tenant, membership.tierId);
  if (address === undefined || page === null || tierName === null) {
    await markRecoveryMailed(tenant, recovery.id, mail, now);
    deps.logger.warn(
      {
        ...log,
        account: address !== undefined,
        page: page !== null,
        tier: tierName !== null,
      },
      'payment recovery e-mail not sent: nobody to write to, or the page or tier is gone',
    );
    return 'nobody';
  }
  const url =
    mail === 'ended'
      ? creatorPageUrl(deps.platform.webOrigin, deps.recovery.domain, page.creator.slug)
      : recoveryLinkUrl(
          deps.platform.webOrigin,
          signRecoveryLink(deps.recovery.linkKey, {
            recoveryId: recovery.id,
            creatorId: recovery.creatorId,
          }),
        );
  const data: PaymentRecoveryMail = {
    kind: 'payment_recovery',
    to: address.email,
    locale: membership.locale,
    event: mail,
    pageName: page.name,
    tierName,
    amount: formatMoney(money(recovery.amount, recovery.currency), membership.locale),
    deadline: recovery.deadline.toISOString(),
    daysLeft: recoveryDaysLeft(recovery.deadline, now),
    keepsAccess: recovery.continuesPaidTime,
    timeZone: PLATFORM_TIME_ZONE,
    url,
  };
  await deps.emails.queue([{ id: recoveryMailJobId(recovery.id, mail), data }]);
  await markRecoveryMailed(tenant, recovery.id, mail, now);
  deps.logger.info(log, 'payment recovery e-mail queued');
  return 'queued';
}
