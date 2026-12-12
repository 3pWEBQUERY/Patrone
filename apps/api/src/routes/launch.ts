import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import type { ApiConfig } from '@aera/config';
import type { Database, TenantDb } from '@aera/db';
import { viewerFor } from '@aera/access';
import { viewerOf } from '../auth/session.js';
import { ApiError } from '../errors.js';
import { launchOf, launchView } from '../launch.js';
import { editorOf, editorView, notFound } from '../page-view.js';

/**
 * The way to the page going live (PRD MB-5, MB-6, MB-8, MB-9).
 *
 * - The checklist says what is done and what is still required; publishing
 *   waits for every required item, checked here and not only in the browser.
 * - Publishing needs a second factor that is set up and confirmed (F-07).
 * - A creator under 18 goes live only while the consent is given; a
 *   withdrawal at the same moment waits for the publishing and then takes
 *   the page offline (packages/db/src/pages.ts).
 * - Taking the page offline is refused while paid memberships run, until
 *   F-13 is answered; otherwise it is at once, as in the template.
 */

export interface LaunchRouteDeps {
  config: ApiConfig;
  db: Database;
  now: () => Date;
}

const creatorParams = z.object({ creatorId: z.string() });

export const launchRoutes: FastifyPluginAsyncZod<LaunchRouteDeps> = async (app, deps) => {
  const { config, db, now } = deps;
  const tenancy = { kind: 'creator' } as const;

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
      if (await app.access.hasPayingMembers(tenant.creatorId)) {
        throw new ApiError(
          409,
          'members_active',
          'The page stays live while paid memberships run (F-13)',
        );
      }
      await db.pages.unpublish(tenant.creatorId, {
        at: now(),
        actor: { kind: 'user', userId },
        reason: 'Seite offline genommen',
        requestId: request.id,
      });
      return editorOf(config, db, tenant, now());
    },
  );
};
