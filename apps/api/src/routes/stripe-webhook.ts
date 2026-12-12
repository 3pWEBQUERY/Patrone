import type { FastifyPluginAsync } from 'fastify';
import type { Database } from '@aera/db';
import { ProviderSignatureError, type PaymentProvider } from '@aera/payments';
import { ApiError } from '../errors.js';
import type { PaymentJobs } from '../payment-jobs.js';

/**
 * The payment provider's events (PRD section 11; section 18).
 *
 * - The signature is checked on the body exactly as it arrived; without a
 *   valid one nothing is read or stored.
 * - The event is kept by its id in `stripe_events` and handed to the
 *   worker; a second delivery of the same id stores and queues nothing new.
 * - The answer comes at once: the work (reading the object from the
 *   provider, booking) is the worker's, so the order of events does not
 *   matter and the provider never waits.
 * - A lost job (Redis down) is found by the worker's hourly sweep; the
 *   provider still gets its 200, so it does not deliver again for that.
 */

export interface StripeWebhookDeps {
  db: Database;
  provider: PaymentProvider | null;
  jobs: PaymentJobs;
}

export const stripeWebhookRoutes: FastifyPluginAsync<StripeWebhookDeps> = async (app, deps) => {
  const { db, provider, jobs } = deps;

  // Only in this plugin: the body stays the bytes the provider signed.
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_request, body, done) => {
    done(null, body);
  });

  app.post(
    '/webhooks/stripe',
    {
      config: {
        auth: 'public',
        tenancy: {
          kind: 'none',
          reason: 'Events of the payment provider; the worker finds the creator by the account',
        },
        // The provider sends bursts from few addresses; the signature check
        // is the guard, and a refused event would only come again.
        rateLimit: false,
      },
      schema: { hide: true },
    },
    async (request, reply) => {
      if (provider === null) {
        throw new ApiError(503, 'payments_unavailable', 'Payments are not set up');
      }
      const signature = request.headers['stripe-signature'];
      if (typeof signature !== 'string' || !Buffer.isBuffer(request.body)) {
        throw new ApiError(400, 'signature_invalid', 'The event is not signed');
      }
      let event;
      try {
        event = provider.parseEvent(request.body, signature);
      } catch (error) {
        if (error instanceof ProviderSignatureError) {
          request.log.warn({ reason: error.message }, 'webhook signature refused');
          throw new ApiError(400, 'signature_invalid', 'The signature does not hold');
        }
        throw error;
      }
      if (event.livemode !== provider.livemode) {
        // A test event at the live endpoint, or the other way round: a
        // setup mistake at the provider, never something to act on.
        request.log.error({ eventId: event.id, type: event.type }, 'webhook in the wrong mode');
        throw new ApiError(400, 'mode_mismatch', 'The event is from the other mode');
      }
      const stored = await db.payments.recordEvent(event);
      try {
        await jobs.queueEvent(event.id);
      } catch (error) {
        request.log.error({ err: error, eventId: event.id }, 'webhook event not queued');
      }
      request.log.info({ eventId: event.id, type: event.type, stored }, 'webhook event');
      return reply.code(200).send({ received: true });
    },
  );
};
