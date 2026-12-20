import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { AppealView, Database } from '@aera/db';
import { appealOpen, appealProblem, APPEAL_OUTCOMES, normalizeModerationText } from '@aera/domain';
import { withinLimit, type Limiter } from '../auth/limiter.js';
import { digest, hashToken, isWellFormedToken } from '../auth/tokens.js';
import { ApiError } from '../errors.js';

/**
 * The page of an appeal against a lock (F-49, point 5). The person
 * concerned gets its link with the e-mail of the lock: a locked account
 * cannot sign in, so the link, not a session, says who may appeal. They see
 * what is locked and why, and file one appeal while the lock holds and
 * before it expires. Nothing of the moderation's people is shown.
 */

export interface AppealRouteDeps {
  db: Database;
  limiter: Limiter;
  now: () => Date;
}

const LINK = {
  auth: 'public',
  tenancy: {
    kind: 'link',
    reason: 'The person concerned appeals a lock with the link of the e-mail of the lock',
  },
} as const;

/** Tries to file with one link in an hour, against floods of the queue's database. */
const FILINGS_PER_LINK_PER_HOUR = 10;

const tokenParams = z.object({ token: z.string().max(100) });
const notFound = () => new ApiError(404, 'not_found', 'Not found');

const appealPageView = z.object({
  target: z.object({
    type: z.enum([
      'page',
      'post',
      'product',
      'message',
      'comment',
      'forum_topic',
      'forum_reply',
      'channel_message',
      'user',
    ]),
  }),
  /** The page's name, the post's title, …; null for an account or once gone. */
  targetName: z.string().nullable(),
  lockReason: z.string(),
  lockedAt: z.date(),
  expiresAt: z.date(),
  /**
   * open: can be filed. filed: waits for the moderation. decided: answered.
   * expired: the time ran out. lifted: the lock no longer holds.
   */
  state: z.enum(['open', 'filed', 'decided', 'expired', 'lifted']),
  text: z.string().nullable(),
  filedAt: z.date().nullable(),
  outcome: z.enum(APPEAL_OUTCOMES).nullable(),
  decidedAt: z.date().nullable(),
  decisionReason: z.string().nullable(),
});

type AppealPageView = z.infer<typeof appealPageView>;

function stateOf(appeal: AppealView, now: Date): AppealPageView['state'] {
  if (appeal.outcome !== null) return 'decided';
  if (appeal.filedAt !== null) return 'filed';
  if (appealOpen(appeal, appeal.lockHolds, now)) return 'open';
  return appeal.lockHolds ? 'expired' : 'lifted';
}

function toPageView(appeal: AppealView, now: Date): AppealPageView {
  return {
    target: { type: appeal.target.type },
    targetName: appeal.targetName,
    lockReason: appeal.lockReason,
    lockedAt: appeal.lockedAt,
    expiresAt: appeal.expiresAt,
    state: stateOf(appeal, now),
    text: appeal.text,
    filedAt: appeal.filedAt,
    outcome: appeal.outcome,
    decidedAt: appeal.decidedAt,
    decisionReason: appeal.decisionReason,
  };
}

export const appealRoutes: FastifyPluginAsyncZod<AppealRouteDeps> = async (
  app,
  { db, limiter, now },
) => {
  async function appealOf(token: string): Promise<AppealView> {
    if (!isWellFormedToken(token)) throw notFound();
    const appeal = await db.moderation.appeals.byToken(hashToken(token));
    if (appeal === null) throw notFound();
    return appeal;
  }

  app.get(
    '/v1/appeals/:token',
    {
      config: LINK,
      schema: {
        tags: ['Moderation'],
        summary: 'The lock behind the link of its e-mail, and its appeal (F-49)',
        params: tokenParams,
        response: { 200: appealPageView },
      },
    },
    async (request, reply) => {
      const appeal = await appealOf(request.params.token);
      // The link is a secret: no cache keeps the answer.
      reply.header('cache-control', 'private, no-store');
      return toPageView(appeal, now());
    },
  );

  app.post(
    '/v1/appeals/:token',
    {
      config: LINK,
      schema: {
        tags: ['Moderation'],
        summary: 'Files the appeal against the lock, once, while it holds (F-49)',
        params: tokenParams,
        body: z.object({ text: z.string().max(10_000) }),
        response: { 201: appealPageView },
      },
    },
    async (request, reply) => {
      const { token } = request.params;
      if (!isWellFormedToken(token)) throw notFound();
      // The key stays out of Redis: its digest names the counter.
      await withinLimit(limiter, `appeal:${digest(token)}`, FILINGS_PER_LINK_PER_HOUR);
      const problem = appealProblem(request.body.text);
      if (problem !== null) throw new ApiError(422, problem, 'Check the appeal');
      const at = now();
      const result = await db.moderation.appeals.file({
        tokenHash: hashToken(token),
        text: normalizeModerationText(request.body.text),
        now: at,
      });
      reply.header('cache-control', 'private, no-store');
      switch (result.status) {
        case 'not_found':
          throw notFound();
        case 'closed':
          throw new ApiError(409, 'appeal_closed', 'This lock can no longer be appealed');
        case 'filed':
          return reply.code(201).send(toPageView(result.appeal, at));
      }
    },
  );
};
