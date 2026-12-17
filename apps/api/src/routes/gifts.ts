import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { viewerFor } from '@aera/access';
import type { ApiConfig } from '@aera/config';
import {
  applyMembershipState,
  currentMembershipOf,
  findMembership,
  priceOfProviderPrice,
  recordGift,
  type Database,
} from '@aera/db';
import { giftedDue } from '@aera/domain';
import { membershipStateOf, type PaymentProvider } from '@aera/payments';
import { membershipLockKey, type ActionLocks } from '../action-locks.js';
import { withinLimit, type Limiter } from '../auth/limiter.js';
import { viewerOf } from '../auth/session.js';
import { paymentsOf } from '../buying.js';
import type { EmailOutbox } from '../email-outbox.js';
import { giftCheckOf, giftView, giftViewOf } from '../gifts.js';
import { callProvider, conflict, sendMembershipNotice } from '../memberships.js';
import { notFound } from '../page-view.js';
import { tierNames } from '../studio.js';

/**
 * «Gratis-Monat schenken» (F-92, point 4): the creator's team moves a paying
 * member's next payment one month later. The provider is asked first; Aera
 * takes over what it answers, notes the gift and sends the member an e-mail.
 * The provider's invoice over 0 that comes with it extends the access, as any
 * paid invoice does (worker).
 */

export interface GiftRouteDeps {
  config: ApiConfig;
  db: Database;
  provider: PaymentProvider | null;
  emails: EmailOutbox;
  limiter: Limiter;
  locks: ActionLocks;
  now: () => Date;
}

const TEAM = { auth: 'signed_in', tenancy: { kind: 'creator' } } as const;
/** Longer than any call to the provider may take; frees the lock should a process die. */
const LOCK_SECONDS = 120;
/** Gifts one team member gives per hour, against scripts. */
const GIFTS_PER_HOUR = 30;

const memberParams = z.object({ creatorId: z.string(), userId: z.string() });

export const giftRoutes: FastifyPluginAsyncZod<GiftRouteDeps> = async (app, deps) => {
  const { config, db, limiter, locks, now } = deps;

  app.post(
    '/v1/creators/:creatorId/members/:userId/gift',
    {
      config: TEAM,
      schema: {
        tags: ['Studio'],
        summary:
          '«Gratis-Monat schenken»: moves a paying member’s next payment one month later; access keeps running',
        params: memberParams,
        response: { 200: giftView },
      },
    },
    async (request) => {
      const signedIn = viewerOf(request);
      const requester = viewerFor(signedIn);
      const { creatorId, userId } = request.params;
      if ((await app.access.actsFor(requester, creatorId)) === null) throw notFound();
      const tenant = db.forCreator(creatorId);
      const member = await app.access.memberOf(requester, creatorId, userId);
      if (member === null) throw notFound();
      const { provider } = paymentsOf(config, deps.provider, request);
      const current = await currentMembershipOf(tenant, userId);
      if (current === null) throw conflict('no_membership', 'No paid membership runs');
      await withinLimit(limiter, `membership-gift:${signedIn.user.id}`, GIFTS_PER_HOUR);
      const result = await locks.hold(membershipLockKey(current.id), LOCK_SECONDS, async () => {
        const at = now();
        const row = await findMembership(tenant, current.id);
        if (row === null) throw notFound();
        const { problem, due } = await giftCheckOf(tenant, row, at);
        if (problem !== null || due === null || row.providerSubscriptionId === null) {
          throw conflict(problem ?? 'not_active', 'No month can be given now');
        }
        const providerId = row.providerSubscriptionId;
        const dueAfter = giftedDue(due);
        const subscription = await callProvider(() =>
          provider.moveNextPayment({
            id: providerId,
            // One gift per payment: a retry of the same click asks the provider once.
            idempotencyKey: `membership/${row.id}/gift/${due.toISOString()}`,
            until: dueAfter,
          }),
        );
        const state = await membershipStateOf(subscription, now(), (id) =>
          priceOfProviderPrice(tenant, id),
        );
        const after = await applyMembershipState(tenant, row.id, state);
        const gift = await recordGift(tenant, {
          subscriptionId: row.id,
          givenByUserId: signedIn.user.id,
          dueBefore: due,
          dueAfter,
        });
        const names = await tierNames(tenant, [after.tierId]);
        await sendMembershipNotice(
          { config, db, emails: deps.emails, log: request.log },
          tenant,
          after,
          {
            event: 'gift',
            tierName: names.get(after.tierId) ?? '',
            amount: after.amount,
            interval: after.interval,
            date: dueAfter,
          },
        );
        return giftViewOf(gift);
      });
      if (!result.held) {
        throw conflict('action_running', 'Another change to this membership is on its way');
      }
      return result.value;
    },
  );
};
