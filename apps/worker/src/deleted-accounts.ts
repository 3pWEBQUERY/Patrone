import { savePayoutAccountState } from '@aera/db';
import { membershipLockKey, type ActionLocks } from '@aera/email';
import { ProviderError } from '@aera/payments';
import { endMembershipNow, type MembershipDeps } from './memberships.js';

/**
 * What a deleted account leaves at the provider (F-54). The deletion
 * itself is one transaction in the database (packages/db/src/deletion.ts);
 * what follows at Stripe is derived from the deleted account alone, so a
 * run that stops half-way is taken up by the next. The API queues a run
 * right after a deletion; the scheduled run `deleted_accounts` repeats it.
 *
 * A run:
 * 1. ends at once each membership of a deleted account that still renews
 *    at the provider, without a refund for the period begun (point 2). The
 *    access ended with the deletion already. Each is changed while holding
 *    the API's lock on it, as every other change of a membership.
 * 2. closes each payout account of a deleted account's pages that is still
 *    open at the provider (point 1). The deletion waited until Aera owed
 *    the pages nothing and Stripe held nothing for them; should money have
 *    arrived since, Stripe refuses, pays it out on the account's rhythm,
 *    and a later run closes it then.
 */

export interface DeletedAccountDeps extends MembershipDeps {
  /** The API's locks: one action on one membership at a time. */
  readonly locks: ActionLocks;
}

/** How often the scheduled run looks for what deleted accounts left. */
export const DELETED_ACCOUNTS_EVERY_MS = 15 * 60_000;
/** Memberships and accounts taken by one run, each; the next run takes the rest. */
export const DELETED_ACCOUNTS_BATCH = 100;
/** As long as the API holds a membership for one action. */
const MEMBER_LOCK_SECONDS = 120;

export interface DeletedAccountsRun {
  /** Memberships ended at the provider in this run. */
  readonly ended: number;
  /** Payout accounts closed in this run. */
  readonly closed: number;
  /** Left for the next run: a member's lock was held, or Stripe refused to close yet. */
  readonly waiting: number;
  /** Failed for another reason; logged, and tried again by the next run. */
  readonly failed: number;
}

export async function runDeletedAccounts(deps: DeletedAccountDeps): Promise<DeletedAccountsRun> {
  const { memberships, accounts } = await deps.db.deletion.leftovers(DELETED_ACCOUNTS_BATCH);
  // A key per run: a cancel or close the provider refused once is asked afresh later.
  const runKey = deps.now().getTime();
  let ended = 0;
  let closed = 0;
  let waiting = 0;
  let failed = 0;

  for (const { creatorId, subscriptionId } of memberships) {
    const log = { creatorId, subscriptionId };
    try {
      const held = await deps.locks.hold(
        membershipLockKey(subscriptionId),
        MEMBER_LOCK_SECONDS,
        () =>
          endMembershipNow(
            deps,
            deps.db.forCreator(creatorId),
            subscriptionId,
            `account-deleted/${subscriptionId}/${runKey}`,
            { ...log, cause: 'account_deleted' },
          ),
      );
      if (!held.held) {
        waiting += 1;
        deps.logger.info(log, 'membership of a deleted account busy; the next run takes it');
      } else if (held.value === 'ended') {
        ended += 1;
      }
    } catch (error) {
      failed += 1;
      deps.logger.error({ ...log, err: error }, 'could not end a membership of a deleted account');
    }
  }

  for (const { creatorId, accountId, providerAccountId } of accounts) {
    const log = { creatorId, payoutAccountId: accountId };
    const tenant = deps.db.forCreator(creatorId);
    try {
      let state = await deps.provider.retrieveAccount(providerAccountId);
      if (!state.closed) {
        await deps.provider.closeAccount(
          providerAccountId,
          `account-deleted/${accountId}/${runKey}`,
        );
        state = await deps.provider.retrieveAccount(providerAccountId);
      }
      await savePayoutAccountState(tenant, accountId, state, deps.now());
      if (state.closed) {
        closed += 1;
        deps.logger.info(log, 'payout account of a deleted account closed');
      } else {
        waiting += 1;
        deps.logger.warn(log, 'payout account of a deleted account not closed yet');
      }
    } catch (error) {
      if (error instanceof ProviderError && error.kind === 'rejected') {
        // Most likely money arrived after the deletion: Stripe pays it out first.
        waiting += 1;
        deps.logger.warn(
          { ...log, reason: error.message },
          'provider refused to close the payout account of a deleted account; tried again later',
        );
      } else {
        failed += 1;
        deps.logger.error(
          { ...log, err: error },
          'could not close the payout account of a deleted account',
        );
      }
    }
  }

  if (memberships.length + accounts.length > 0) {
    deps.logger.info({ ended, closed, waiting, failed }, 'deleted accounts run');
  }
  return { ended, closed, waiting, failed };
}
