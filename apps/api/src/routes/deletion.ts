import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { viewerFor } from '@aera/access';
import type { ApiConfig } from '@aera/config';
import type { Database } from '@aera/db';
import {
  DELETION_BLOCKERS,
  confirmsDeletion,
  deletionBlockers,
  type DeletionBlocker,
} from '@aera/domain';
import { viewerOf, type Sessions } from '../auth/session.js';
import { ApiError } from '../errors.js';
import { queuePurges, type MediaJobs } from '../media-jobs.js';

/**
 * Deleting one's own account (PRD F-7, section 12 «Datenschutz»; F-15, F-54).
 *
 * - GET tells the account page what a deletion would do and what stops it.
 * - POST deletes, once the person typed their own address again. Every
 *   blocker is checked here again: the page only explains.
 *
 * What stops it: a page of the person with running paid memberships (the
 * one access check answers, F-13), a running paid membership of their own
 * (F-54 point 2), a payout account at Stripe (F-54 point 1) and an export
 * still being written. The deletion itself is one transaction in the
 * database (packages/db/src/deletion.ts); the ledger stays untouched.
 */

export interface DeletionRouteDeps {
  config: ApiConfig;
  db: Database;
  sessions: Sessions;
  /** Empties the CDN's copies of the deleted pages' pictures (section 29). */
  mediaJobs: MediaJobs;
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
  /** How long the content stays in the trash before it is removed for good. */
  trashDays: z.number().int(),
});

const deletionBody = z.object({
  /** The person's own address, typed again. */
  confirm: z.string().max(320),
});

export const deletionRoutes: FastifyPluginAsyncZod<DeletionRouteDeps> = async (app, deps) => {
  const { config, db, sessions, mediaJobs, now } = deps;

  /** Everything that stops the deletion of this account now; null if it is gone. */
  async function blockersOf(
    userId: string,
    creatorIds: readonly string[],
  ): Promise<DeletionBlocker[] | null> {
    const viewer = viewerFor({ user: { id: userId } });
    const [stored, paidMembers, held] = await Promise.all([
      db.deletion.blockersOf(userId),
      Promise.all(creatorIds.map((creatorId) => app.access.hasPayingMembers(creatorId))),
      app.access.holdingsOf(viewer),
    ]);
    if (stored === null) return null;
    return deletionBlockers({
      ownsPageWithPaidMembers: paidMembers.some(Boolean),
      hasPayoutAccount: stored.includes('payout_account'),
      holdsPaidMembership: held.some(
        (row) => row.resourceType === 'tier' && row.sourceType === 'subscription',
      ),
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
      const blockers = await blockersOf(
        user.id,
        pages.map((page) => page.creatorId),
      );
      if (blockers === null) throw new ApiError(404, 'not_found', 'Not found');
      reply.header('cache-control', PRIVATE);
      return { email: user.email, pages, blockers, trashDays: config.trashRetentionDays };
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
      );
      if (blockers === null) throw new ApiError(404, 'not_found', 'Not found');
      // The access check answers for memberships; the database checks the
      // payout account and the export again inside its transaction.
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
