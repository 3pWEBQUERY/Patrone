import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { ApiConfig } from '@aera/config';
import type { Database, OpenPayoutAccount } from '@aera/db';
import {
  DELETION_BLOCKERS,
  confirmsDeletion,
  deletionBlockers,
  type DeletionBlocker,
} from '@aera/domain';
import { ProviderError, type PaymentProvider } from '@aera/payments';
import { viewerOf, type Sessions } from '../auth/session.js';
import { ApiError } from '../errors.js';
import { queuePurges, type MediaJobs } from '../media-jobs.js';
import type { PaymentJobs } from '../payment-jobs.js';

/**
 * Deleting one's own account (PRD F-7, section 12 «Datenschutz»; F-15, F-54).
 *
 * - GET tells the account page what a deletion would do and what stops it.
 * - POST deletes, once the person typed their own address again. Every
 *   blocker is checked here again: the page only explains.
 *
 * What stops it: a page of the person with running paid memberships (the
 * one access check answers, F-13), money still on its way to their pages
 * (F-54 point 1: a transfer Aera owes, or a balance Stripe still holds for
 * a payout account), Stripe not answering about that balance, and an
 * export still being written. The deletion itself is one transaction in
 * the database (packages/db/src/deletion.ts); the ledger stays untouched.
 *
 * Memberships the person pays for no longer stop it: the page says before
 * the confirmation that they end at once, without a refund (F-54 point 2).
 * Ending them at Stripe and closing the payout accounts there is the
 * payments worker's (apps/worker/src/deleted-accounts.ts); it is queued
 * right after the deletion, and its scheduled run makes up for a lost job.
 */

export interface DeletionRouteDeps {
  config: ApiConfig;
  db: Database;
  sessions: Sessions;
  /** Empties the CDN's copies of the deleted pages' pictures (section 29). */
  mediaJobs: MediaJobs;
  /** Hands what the deletion leaves at Stripe to the payments worker (F-54). */
  paymentJobs: PaymentJobs;
  /** Asked what the pages' payout accounts still hold; null without Stripe. */
  provider: PaymentProvider | null;
  now: () => Date;
}

const SELF = { auth: 'signed_in', tenancy: { kind: 'self' } } as const;
const PRIVATE = 'private, no-store';
const noContent = z.null().describe('No content');

const deletionView = z.object({
  /** What the person types to confirm: their own address. */
  email: z.string(),
  /** The pages that go offline and lose their content with the account. */
  pages: z.array(
    z.object({
      creatorId: z.string(),
      /** Null while the onboarding has not named the page yet. */
      pageName: z.string().nullable(),
      pageHost: z.string(),
    }),
  ),
  /** What stops the deletion now, in a fixed order; empty when nothing does. */
  blockers: z.array(z.enum(DELETION_BLOCKERS)),
  /**
   * Memberships the person pays for that still renew: the deletion ends
   * them at once, without a refund for the period begun (F-54 point 2).
   */
  runningMemberships: z.number().int().nonnegative(),
  /** Payout accounts of the pages at Stripe, which are closed after the deletion (F-54 point 1). */
  payoutAccounts: z.number().int().nonnegative(),
  /** How long the content stays in the trash before it is removed for good. */
  trashDays: z.number().int(),
});

const deletionBody = z.object({
  /** The person's own address, typed again. */
  confirm: z.string().max(320),
});

export const deletionRoutes: FastifyPluginAsyncZod<DeletionRouteDeps> = async (app, deps) => {
  const { config, db, sessions, mediaJobs, paymentJobs, provider, now } = deps;

  /**
   * Whether Stripe still holds money for one of the accounts: in any
   * currency, available or on its way. Unknown when Stripe does not answer:
   * then the deletion waits, as money might be lost.
   */
  async function stripeHolds(
    accounts: readonly OpenPayoutAccount[],
    log: { warn(object: object, message: string): void },
  ): Promise<'nothing' | 'money' | 'unknown'> {
    if (accounts.length === 0) return 'nothing';
    if (provider === null) return 'unknown';
    try {
      for (const account of accounts) {
        const { available, pending } = await provider.retrieveBalance(account.providerAccountId);
        if ([...available, ...pending].some((entry) => entry.amount > 0n)) return 'money';
      }
      return 'nothing';
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
      log.warn({ reason: error.message }, 'payout balance unknown before a deletion');
      return 'unknown';
    }
  }

  /** Everything that stops the deletion of this account now; null if it is gone. */
  async function blockersOf(
    userId: string,
    creatorIds: readonly string[],
    log: { warn(object: object, message: string): void },
  ): Promise<DeletionBlocker[] | null> {
    const [stored, paidMembers, accounts] = await Promise.all([
      db.deletion.blockersOf(userId),
      Promise.all(creatorIds.map((creatorId) => app.access.hasPayingMembers(creatorId))),
      db.deletion.openPayoutAccountsOf(userId),
    ]);
    if (stored === null) return null;
    // Aera owing the pages money stops the deletion already; Stripe is asked only then.
    const owed = stored.includes('payout_pending');
    const held = owed ? 'nothing' : await stripeHolds(accounts, log);
    return deletionBlockers({
      ownsPageWithPaidMembers: paidMembers.some(Boolean),
      payoutPending: owed || held === 'money',
      payoutUnknown: held === 'unknown',
      exportRunning: stored.includes('export_running'),
    });
  }

  async function ownPages(userId: string) {
    const { creators } = await db.onboarding.ownCreatorsOf(userId);
    return creators.map((creator) => ({
      creatorId: creator.creatorId,
      pageName: creator.pageName,
      pageHost: `${creator.address}.${config.domain}`,
    }));
  }

  app.get(
    '/v1/me/deletion',
    {
      config: SELF,
      schema: {
        tags: ['Daten'],
        summary: 'What deleting the signed-in account does, and what stops it now',
        response: { 200: deletionView },
      },
    },
    async (request, reply) => {
      const { user } = viewerOf(request);
      const pages = await ownPages(user.id);
      const [blockers, runningMemberships, accounts] = await Promise.all([
        blockersOf(
          user.id,
          pages.map((page) => page.creatorId),
          request.log,
        ),
        db.deletion.runningMembershipsOf(user.id),
        db.deletion.openPayoutAccountsOf(user.id),
      ]);
      if (blockers === null) throw new ApiError(404, 'not_found', 'Not found');
      reply.header('cache-control', PRIVATE);
      return {
        email: user.email,
        pages,
        blockers,
        runningMemberships,
        payoutAccounts: accounts.length,
        trashDays: config.trashRetentionDays,
      };
    },
  );

  app.post(
    '/v1/me/deletion',
    {
      config: SELF,
      schema: {
        tags: ['Daten'],
        summary: 'Deletes the signed-in account, confirmed with its own address',
        body: deletionBody,
        response: { 204: noContent },
      },
    },
    async (request, reply) => {
      const { user } = viewerOf(request);
      if (!confirmsDeletion(request.body.confirm, user.email)) {
        throw new ApiError(422, 'confirmation_mismatch', 'The address does not match');
      }
      const { creators } = await db.onboarding.ownCreatorsOf(user.id);
      const blockers = await blockersOf(
        user.id,
        creators.map((creator) => creator.creatorId),
        request.log,
      );
      if (blockers === null) throw new ApiError(404, 'not_found', 'Not found');
      // The access check answers for memberships and Stripe for its
      // balances; the database checks what Aera owes and the export again
      // inside its transaction.
      if (blockers.length > 0) {
        throw new ApiError(409, 'deletion_blocked', `Not yet: ${blockers.join(', ')}`);
      }
      const result = await db.deletion.deleteAccount({
        userId: user.id,
        at: now(),
        requestId: request.id,
      });
      if (result.status === 'not_found') throw new ApiError(404, 'not_found', 'Not found');
      if (result.status === 'refused') {
        throw new ApiError(409, 'deletion_blocked', `Not yet: ${result.blockers.join(', ')}`);
      }
      request.log.info({ creators: result.creatorIds.length }, 'account deleted');
      // Memberships end at Stripe and payout accounts close there (F-54);
      // a lost job is made up for by the worker's scheduled run.
      await paymentJobs.queueDeletedAccounts().catch((error: unknown) => {
        request.log.warn(
          { err: error },
          'run for the deleted account not queued; the schedule takes it',
        );
      });
      // The pages' pictures are in the trash now; caches must not keep them.
      await queuePurges(
        mediaJobs,
        request.log,
        result.creatorIds.map((creatorId) => ({ creatorId, mediaId: null })),
      );
      sessions.end(reply);
      return reply.code(204).send(null);
    },
  );
};
