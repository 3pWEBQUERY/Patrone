import type { Logger } from 'pino';
import { findMembership, markTrialMailed, type Database } from '@aera/db';
import { formatMoney, money, PLATFORM_TIME_ZONE, trialReminderDue } from '@aera/domain';
import type { EmailJob, MembershipNoticeMail } from '@aera/email';
import type { QueuedJob } from './data-export.js';
import { membershipsUrl, tierNameOf } from './membership-mail.js';

/**
 * The reminder before a trial ends (F-92, point 3): a member who joined with
 * a trial code pays nothing until its end; a few days before it
 * (TRIAL_REMINDER_DAYS, Alexander: three), an e-mail tells them the day and
 * the amount of the first payment, so that they can cancel before. A sweep
 * every few minutes finds the trials that are due, once each. A member who
 * cancelled already gets none: nothing will be charged.
 */

/** How often the sweep runs. */
export const TRIALS_EVERY_MS = 15 * 60_000;
/** Reminders per run at most; the next run takes the rest. */
export const TRIAL_BATCH = 200;

export interface TrialSettings {
  /** Days before a trial's end that the reminder goes out (TRIAL_REMINDER_DAYS). */
  readonly reminderDays: number;
}

export interface TrialDeps {
  readonly db: Database;
  /** Puts e-mails into the e-mail queue; a second job under an id it holds adds none. */
  readonly emails: { queue(jobs: readonly QueuedJob<EmailJob>[]): Promise<void> };
  readonly platform: { readonly webOrigin: string };
  readonly trial: TrialSettings;
  readonly logger: Logger;
  readonly now: () => Date;
}

/** The id of a trial's reminder; the e-mail queue keeps it a day, against doubles. */
export function trialMailJobId(subscriptionId: string): string {
  return `membership_trial_ending_${subscriptionId}`;
}

export type TrialMailOutcome =
  | 'queued'
  | 'not_due'
  /** No address, page or tier: noted as done, so that no sweep tries again. */
  | 'nobody';

/**
 * Queues the reminder of one trial, then notes it; a second call finds it
 * noted, and a repeat after a crash in between adds no second job (its id).
 */
export async function sendTrialReminder(
  deps: TrialDeps,
  ref: { readonly id: string; readonly creatorId: string },
): Promise<TrialMailOutcome> {
  const now = deps.now();
  const tenant = deps.db.forCreator(ref.creatorId);
  const membership = await findMembership(tenant, ref.id);
  if (
    membership === null ||
    membership.status !== 'active' ||
    membership.cancelAt !== null ||
    membership.trialMailedAt !== null ||
    membership.trialEndsAt === null ||
    !trialReminderDue(membership.trialEndsAt, deps.trial.reminderDays, now)
  ) {
    return 'not_due';
  }
  const log = { subscriptionId: membership.id, creatorId: ref.creatorId, mail: 'trial_ending' };
  const [address] =
    membership.userId === null ? [] : await deps.db.mail.addressesOf([membership.userId]);
  const page = await tenant.page.findUnique({
    where: { creatorId: tenant.creatorId },
    select: { name: true },
  });
  const tierName = await tierNameOf(tenant, membership.tierId);
  if (address === undefined || page === null || tierName === null) {
    await markTrialMailed(tenant, membership.id, now);
    deps.logger.warn(
      { ...log, account: address !== undefined, page: page !== null, tier: tierName !== null },
      'trial reminder not sent: nobody to write to, or the page or tier is gone',
    );
    return 'nobody';
  }
  // A trial code gives no discount: the first payment is the tier's price.
  const mail: MembershipNoticeMail = {
    kind: 'membership_notice',
    to: address.email,
    locale: membership.locale,
    event: 'trial_ending',
    pageName: page.name,
    tierName,
    amount: formatMoney(money(membership.amount, membership.currency), membership.locale),
    interval: membership.interval,
    date: membership.trialEndsAt.toISOString(),
    from: null,
    timeZone: PLATFORM_TIME_ZONE,
    url: membershipsUrl(deps.platform.webOrigin),
    alsoMember: false,
    trial: false,
  };
  await deps.emails.queue([{ id: trialMailJobId(membership.id), data: mail }]);
  await markTrialMailed(tenant, membership.id, now);
  deps.logger.info(log, 'trial reminder queued');
  return 'queued';
}

export interface TrialSweep {
  readonly reminders: number;
  /** Trials whose reminder failed; the next run tries them again. */
  readonly errors: number;
}

/** The sweep of trials that end soon; one that fails is logged and left for the next run. */
export async function sweepTrials(deps: TrialDeps): Promise<TrialSweep> {
  const refs = await deps.db.memberships.trialsEnding({
    at: deps.now(),
    days: deps.trial.reminderDays,
    limit: TRIAL_BATCH,
  });
  let reminders = 0;
  let errors = 0;
  for (const ref of refs) {
    try {
      if ((await sendTrialReminder(deps, ref)) === 'queued') reminders += 1;
    } catch (error) {
      errors += 1;
      deps.logger.error(
        {
          subscriptionId: ref.id,
          creatorId: ref.creatorId,
          reason: error instanceof Error ? error.message : String(error),
        },
        'trial reminder failed',
      );
    }
  }
  const result: TrialSweep = { reminders, errors };
  deps.logger.info(result, 'trials swept');
  return result;
}
