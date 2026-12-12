import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import type { ApiConfig } from '@aera/config';
import { openClosureOf, runningMemberships, type Database, type TenantDb } from '@aera/db';
import {
  CLOSURE_MESSAGE_MAX,
  closureMessageProblem,
  closureSendAt,
  closureSendProblem,
  latestClosureSendAt,
  normalizedClosureMessage,
} from '@aera/domain';
import { viewerFor } from '@aera/access';
import { viewerOf } from '../auth/session.js';
import { closureState, closureStateOf } from '../closure.js';
import { ApiError } from '../errors.js';
import { launchOf, launchView } from '../launch.js';
import { editorOf, editorView, notFound } from '../page-view.js';
import type { PaymentJobs } from '../payment-jobs.js';

/**
 * The way to the page going live (PRD MB-5, MB-6, MB-8, MB-9).
 *
 * - The checklist says what is done and what is still required; publishing
 *   waits for every required item, checked here and not only in the browser.
 * - Publishing needs a second factor that is set up and confirmed (F-07).
 * - A creator under 18 goes live only while the consent is given; a
 *   withdrawal at the same moment waits for the publishing and then takes
 *   the page offline (packages/db/src/pages.ts).
 * - Taking the page offline is at once, as in the template, while nobody
 *   pays. While paid memberships run, the page runs out instead (section
 *   20a; F-13, F-69): only its members see it until the last membership
 *   ends, and they get a message, Aera's suggestion or the creator's own
 *   words, now or at a planned time. Starting and withdrawing it need a
 *   confirmed second factor (F-69 point 6); the worker does the rest.
 */

export interface LaunchRouteDeps {
  config: ApiConfig;
  db: Database;
  /** Hands a started or withdrawn closure to the payments worker. */
  jobs: Pick<PaymentJobs, 'queueClosure'>;
  now: () => Date;
}

const creatorParams = z.object({ creatorId: z.string() });

const closureBody = z.object({
  message: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('suggested') }),
    // Room for line breaks and spaces trimmed away; the limit counts the text kept.
    z.object({ kind: z.literal('custom'), text: z.string().max(CLOSURE_MESSAGE_MAX * 2) }),
  ]),
  /** Now, or a planned time no later than the first end of a paid period. */
  sendAt: z.union([z.literal('now'), z.iso.datetime({ offset: true })]),
});

export const launchRoutes: FastifyPluginAsyncZod<LaunchRouteDeps> = async (app, deps) => {
  const { config, db, jobs, now } = deps;
  const tenancy = { kind: 'creator' } as const;
  const conflict = (code: string, message: string) => new ApiError(409, code, message);
  const unprocessable = (code: string, message: string) => new ApiError(422, code, message);
  const payingMembers = (creatorId: string) => app.access.hasPayingMembers(creatorId);

  /**
   * Hands the closure to the worker at once. Should the queue be out of
   * reach, the worker's run of `closures` finds it within minutes; the
   * request does not fail for it.
   */
  async function queueClosure(request: FastifyRequest, creatorId: string, closureId: string) {
    try {
      await jobs.queueClosure(creatorId, closureId);
    } catch (error) {
      request.log.error({ err: error, creatorId, closureId }, 'closure not queued');
    }
  }

  /** The creator's data and the person acting, for its team only. */
  async function teamOf(
    request: FastifyRequest,
    creatorId: string,
  ): Promise<{ tenant: TenantDb; userId: string }> {
    const signedIn = viewerOf(request);
    const role = await app.access.actsFor(viewerFor(signedIn), creatorId);
    if (role === null) throw notFound();
    return { tenant: db.forCreator(creatorId), userId: signedIn.user.id };
  }

  app.get(
    '/v1/creators/:creatorId/launch',
    {
      config: { auth: 'signed_in', tenancy },
      schema: {
        tags: ['Seite'],
        summary: 'The checklist of the page and what goes live with it',
        params: creatorParams,
        response: { 200: launchView },
      },
    },
    async (request) => {
      const { tenant } = await teamOf(request, request.params.creatorId);
      return launchOf(db, tenant, now(), config);
    },
  );

  app.post(
    '/v1/creators/:creatorId/page/publish',
    {
      config: { auth: 'second_factor', tenancy },
      schema: {
        tags: ['Seite'],
        summary: 'Publishes the page once every required item of the checklist is done',
        params: creatorParams,
        response: { 200: editorView },
      },
    },
    async (request) => {
      const { tenant, userId } = await teamOf(request, request.params.creatorId);
      const at = now();
      const launch = await launchOf(db, tenant, at, config);
      if (launch.status === 'draft') {
        if (launch.missing.length > 0) {
          throw new ApiError(
            409,
            'launch_blocked',
            `Complete the required items first: ${launch.missing.join(', ')}`,
          );
        }
        const outcome = await db.pages.publish(tenant.creatorId, {
          at,
          actor: { kind: 'user', userId },
          reason: 'Seite veröffentlicht',
          requestId: request.id,
          needsConsent: launch.items.some((item) => item.id === 'consent'),
        });
        if (outcome.kind === 'consent_missing') {
          throw new ApiError(409, 'launch_blocked', 'Complete the required items first: consent');
        }
      }
      return editorOf(config, db, tenant, now());
    },
  );

  app.post(
    '/v1/creators/:creatorId/page/unpublish',
    {
      config: { auth: 'signed_in', tenancy },
      schema: {
        tags: ['Seite'],
        summary: 'Takes the page offline: it is a draft its team sees again',
        params: creatorParams,
        response: { 200: editorView },
      },
    },
    async (request) => {
      const { tenant, userId } = await teamOf(request, request.params.creatorId);
      if (await payingMembers(tenant.creatorId)) {
        throw conflict(
          'members_active',
          'Paid memberships run: let the page run out instead (F-13)',
        );
      }
      const change = { at: now(), actor: { kind: 'user', userId } as const, requestId: request.id };
      const closure = await openClosureOf(tenant);
      // Running out and nobody pays any more: done now, as the worker would.
      const completed =
        closure !== null && (await db.closures.complete(tenant.creatorId, closure.id, change));
      if (completed) await queueClosure(request, tenant.creatorId, closure.id);
      else
        await db.pages.unpublish(tenant.creatorId, { ...change, reason: 'Seite offline genommen' });
      return editorOf(config, db, tenant, now());
    },
  );

  // ── Running out (section 20a) ───────────────────────────────────────────

  app.get(
    '/v1/creators/:creatorId/page/closure',
    {
      config: { auth: 'signed_in', tenancy },
      schema: {
        tags: ['Seite'],
        summary: 'Whether the page runs out, and what taking it offline means now',
        params: creatorParams,
        response: { 200: closureState },
      },
    },
    async (request, reply) => {
      const { tenant } = await teamOf(request, request.params.creatorId);
      reply.header('cache-control', 'private, no-store');
      return closureStateOf(tenant, payingMembers, now());
    },
  );

  app.post(
    '/v1/creators/:creatorId/page/closure',
    {
      config: { auth: 'second_factor', tenancy },
      schema: {
        tags: ['Seite'],
        summary:
          'Takes the page offline while paid memberships run: it runs out, and the members get the message',
        params: creatorParams,
        body: closureBody,
        response: { 200: closureState },
      },
    },
    async (request) => {
      const { tenant, userId } = await teamOf(request, request.params.creatorId);
      const at = now();
      const page = await tenant.page.findUniqueOrThrow({
        where: { creatorId: tenant.creatorId },
        select: { publishedAt: true },
      });
      if (page.publishedAt === null) throw conflict('page_draft', 'The page is not live');
      if ((await openClosureOf(tenant)) !== null) {
        throw conflict('closing_already', 'The page runs out already');
      }
      if (!(await payingMembers(tenant.creatorId))) {
        throw conflict('no_paying_members', 'Nobody pays: take the page offline at once');
      }
      const message = normalizedClosureMessage(request.body.message);
      const messageProblem = closureMessageProblem(message);
      if (messageProblem !== null) {
        throw unprocessable(`message_${messageProblem}`, 'The message is not valid');
      }
      const planned = request.body.sendAt === 'now' ? 'now' : new Date(request.body.sendAt);
      if (planned !== 'now') {
        const latest = latestClosureSendAt(await runningMemberships(tenant), at);
        const sendProblem = closureSendProblem(planned, at, latest);
        if (sendProblem !== null) {
          throw unprocessable(
            `send_at_${sendProblem}`,
            'The message goes out from now until the first end of a paid period',
          );
        }
      }
      const started = await db.closures.start(tenant.creatorId, {
        message,
        sendAt: closureSendAt(planned, at),
        at,
        actor: { kind: 'user', userId },
        requestId: request.id,
      });
      if (started.kind === 'draft') throw conflict('page_draft', 'The page is not live');
      if (started.kind === 'closing_already') {
        throw conflict('closing_already', 'The page runs out already');
      }
      await queueClosure(request, tenant.creatorId, started.closure.id);
      return closureStateOf(tenant, payingMembers, now());
    },
  );

  app.delete(
    '/v1/creators/:creatorId/page/closure',
    {
      config: { auth: 'second_factor', tenancy },
      schema: {
        tags: ['Seite'],
        summary: '«Offline-Nehmen zurücknehmen»: the page stays online',
        params: creatorParams,
        response: { 200: closureState },
      },
    },
    async (request) => {
      const { tenant, userId } = await teamOf(request, request.params.creatorId);
      const closure = await openClosureOf(tenant);
      const withdrawn =
        closure === null
          ? null
          : await db.closures.withdraw(tenant.creatorId, closure.id, {
              at: now(),
              actor: { kind: 'user', userId },
              requestId: request.id,
            });
      if (withdrawn === null || withdrawn.kind === 'not_closing') {
        throw conflict('not_closing', 'The page does not run out');
      }
      await queueClosure(request, tenant.creatorId, withdrawn.closure.id);
      return closureStateOf(tenant, payingMembers, now());
    },
  );
};
