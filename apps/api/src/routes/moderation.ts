import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { ApiConfig } from '@aera/config';
import type { Database } from '@aera/db';
import {
  normalizeModerationText,
  REPORT_REASONS,
  REPORT_TARGETS,
  reportDueAt,
  reportProblems,
  type ReportInput,
} from '@aera/domain';
import { viewerFor } from '@aera/access';
import { withinLimit, type Limiter } from '../auth/limiter.js';
import { viewerOf } from '../auth/session.js';
import { ApiError } from '../errors.js';
import { notFound } from '../page-view.js';

/**
 * What people outside the platform staff see of the moderation:
 *
 * - The report of content (A-3) and the notice of a rights holder (A-5),
 *   with an account only, until there is a bot protection (F-19, F-49).
 *   Each reaches the moderation's queue with its deadline.
 * - The system messages of the platform, shown on every page (A-9).
 * - The locks on a creator's page and content, with the moderation's
 *   reason, for its team (A-4).
 */

export interface ModerationRouteDeps {
  config: ApiConfig;
  db: Database;
  limiter: Limiter;
  now: () => Date;
}

const LONG_TEXT = 10_000;

const reportBody = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('report'),
    target: z.object({ type: z.enum(REPORT_TARGETS), creatorId: z.uuid(), id: z.uuid() }),
    /** Why it is reported (F-49, point 1); a notice of copyright needs none. */
    reason: z.enum(REPORT_REASONS),
    description: z.string().max(LONG_TEXT),
  }),
  z.object({
    kind: z.literal('copyright'),
    target: z.object({ type: z.enum(REPORT_TARGETS), creatorId: z.uuid(), id: z.uuid() }),
    description: z.string().max(LONG_TEXT),
    rightsHolder: z.string().max(LONG_TEXT),
    work: z.string().max(LONG_TEXT),
  }),
]);

const lockedItemView = z.object({
  id: z.string(),
  title: z.string(),
  lockedAt: z.date(),
  reason: z.string(),
});

export const moderationRoutes: FastifyPluginAsyncZod<ModerationRouteDeps> = async (
  app,
  { config, db, limiter, now },
) => {
  const deadlines = {
    reportHours: config.moderation.reportDueHours,
    spotCheckHours: config.moderation.spotCheckDueHours,
  };

  app.post(
    '/v1/reports',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'self' } },
      schema: {
        tags: ['Moderation'],
        summary: 'Reports content to the moderation, or notifies a breach of copyright (A-3, A-5)',
        body: reportBody,
        response: { 201: z.object({ id: z.string(), dueAt: z.date() }) },
      },
    },
    async (request, reply) => {
      const viewer = viewerOf(request);
      const body = request.body;
      const input: ReportInput =
        body.kind === 'report'
          ? { kind: 'report', reason: body.reason, description: body.description }
          : {
              kind: 'copyright',
              description: body.description,
              rightsHolder: body.rightsHolder,
              work: body.work,
            };
      const [problem] = reportProblems(input);
      if (problem !== undefined) {
        throw new ApiError(422, problem, 'Check the report');
      }
      // Against mass reports from one account; counted once the report is complete.
      await withinLimit(
        limiter,
        `report:${viewer.user.id}`,
        config.moderation.reportsPerUserPerHour,
      );
      const at = now();
      const result = await db.moderation.report({
        target: body.target,
        kind: body.kind,
        reporterUserId: viewer.user.id,
        ...(body.kind === 'report' ? { reason: body.reason } : {}),
        description: normalizeModerationText(body.description),
        ...(body.kind === 'copyright'
          ? {
              rightsHolder: normalizeModerationText(body.rightsHolder),
              work: normalizeModerationText(body.work),
            }
          : {}),
        now: at,
        dueAt: reportDueAt(body.kind, at, deadlines),
      });
      switch (result.status) {
        case 'not_found':
          throw notFound();
        case 'already_open':
          throw new ApiError(409, 'already_reported', 'Your report on this is still open');
        case 'created':
          return reply.code(201).send({ id: result.id, dueAt: result.dueAt });
      }
    },
  );

  app.get(
    '/v1/system-messages',
    {
      config: {
        auth: 'public',
        tenancy: { kind: 'none', reason: 'Messages of the platform to everyone' },
      },
      schema: {
        tags: ['Moderation'],
        summary: 'The system messages shown now, in German and English (A-9)',
        response: {
          200: z.object({
            messages: z.array(
              z.object({
                id: z.string(),
                textDe: z.string(),
                textEn: z.string(),
                endsAt: z.date().nullable(),
              }),
            ),
          }),
        },
      },
    },
    async (_request, reply) => {
      const messages = await db.moderation.systemMessages.active(now());
      // Shown on every page: a short shared cache, so that an end shows soon.
      reply.header('cache-control', 'public, max-age=60');
      return {
        messages: messages.map(({ id, textDe, textEn, endsAt }) => ({
          id,
          textDe,
          textEn,
          endsAt,
        })),
      };
    },
  );

  app.get(
    '/v1/creators/:creatorId/locks',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Moderation'],
        summary: 'What the moderation has locked on this page, with its reasons (A-4)',
        params: z.object({ creatorId: z.string() }),
        response: {
          200: z.object({
            page: z.object({ lockedAt: z.date(), reason: z.string() }).nullable(),
            posts: z.array(lockedItemView),
            products: z.array(lockedItemView),
          }),
        },
      },
    },
    async (request, reply) => {
      const { creatorId } = request.params;
      const role = await app.access.actsFor(viewerFor(viewerOf(request)), creatorId);
      if (role === null) throw notFound();
      const notices = await db.moderation.lockNotices(creatorId);
      reply.header('cache-control', 'private, no-store');
      return { page: notices.page, posts: [...notices.posts], products: [...notices.products] };
    },
  );
};
