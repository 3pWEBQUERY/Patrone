import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import type { ApiConfig } from '@aera/config';
import { DbRuleViolation, isUuid, translateDbError, type Database, type TenantDb } from '@aera/db';
import {
  COMMENT_MAX_LENGTH,
  COMMENTS_PAGE_SIZE,
  commentProblem,
  DISPLAY_NAME_MAX_LENGTH,
  displayNameProblem,
  isLive,
  normalizeComment,
  normalizeDisplayName,
  normalizeModerationText,
  PINNED_POSTS_MAX,
  reportDueAt,
  REPORT_REASONS,
  reportProblems,
} from '@aera/domain';
import { viewerFor, type AccessResult } from '@aera/access';
import { withinLimit, type Limiter } from '../auth/limiter.js';
import { contentViewerOf } from '../auth/purchase-key.js';
import { viewerOf } from '../auth/session.js';
import { ApiError } from '../errors.js';
import { notFound } from '../page-view.js';
import { cursorQuery, decodeCursor, encodeCursor, SHOWN_COMMENT } from '../posts.js';

/**
 * Comments, hearts and pins (F-46, PRD I-7).
 *
 * - Who may read a post wholly may read its comments and, signed in, write
 *   them and give it a heart: the one access check decides (rule 1). A
 *   reader the check refuses learns nothing of them, as of the post.
 * - A fan comments under the display name they chose at their first
 *   comment; the team under the name of the page, marked «Creator».
 * - One level of answers. A comment of one's own can be deleted; the team
 *   deletes any under its posts. A deleted comment keeps its place without
 *   text while it has answers.
 * - The team pins one comment per post and up to three posts at the top of
 *   «Beiträge».
 * - A comment is reported from under its post (A-3); the moderation locks
 *   it (A-4), and then nobody sees it or its answers.
 */

export interface CommentRouteDeps {
  config: ApiConfig;
  db: Database;
  limiter: Limiter;
  now: () => Date;
}

const postParams = z.object({ creatorId: z.string(), postId: z.string() });
const commentParams = postParams.extend({ commentId: z.string() });

const author = z.object({
  /** The display name, or the page's name for the team; null once the account is deleted. */
  name: z.string().nullable(),
  /** Written by the team under the page's name. */
  creator: z.boolean(),
});

const answerView = z.object({
  id: z.string(),
  author,
  /** Null for a deleted comment that keeps its place for its answers. */
  body: z.string().nullable(),
  createdAt: z.date(),
  /** Written by this viewer. */
  mine: z.boolean(),
  /** This viewer may delete it: their own, or any for the team. */
  canDelete: z.boolean(),
});

export const commentView = answerView.extend({
  /** Held at the top of the comments by the team. */
  pinned: z.boolean(),
  /** One level of answers, oldest first. */
  answers: z.array(answerView),
});

export type CommentView = z.infer<typeof commentView>;

const commentsView = z.object({
  comments: z.array(commentView),
  /** Pass as `cursor` for the next comments; null at the end. */
  next: z.string().nullable(),
  /** All comments shown, answers included. */
  total: z.number().int(),
  me: z.object({
    signedIn: z.boolean(),
    /** Writes under the page's name. */
    team: z.boolean(),
    /** Needed before the first comment of a fan; null until chosen. */
    displayName: z.string().nullable(),
  }),
});

const newComment = z.object({
  body: z.string().max(COMMENT_MAX_LENGTH * 4),
  /** The comment this answers; it answers none itself. */
  parentId: z.uuid().optional(),
});

const reportBody = z.object({
  /** Why it is reported (F-49, point 1). */
  reason: z.enum(REPORT_REASONS),
  description: z.string().max(8000),
});
const profileView = z.object({ displayName: z.string().nullable() });
const profileBody = z.object({ displayName: z.string().max(DISPLAY_NAME_MAX_LENGTH * 4) });

const AUTHOR_SELECT = {
  id: true,
  authorId: true,
  asCreator: true,
  body: true,
  createdAt: true,
  pinnedAt: true,
  author: { select: { displayName: true } },
} as const;

interface CommentRow {
  readonly id: string;
  readonly authorId: string;
  readonly asCreator: boolean;
  readonly body: string | null;
  readonly createdAt: Date;
  readonly pinnedAt: Date | null;
  readonly author: { readonly displayName: string | null };
}

interface Reader {
  readonly userId: string | null;
  /** Reads as the page's team. */
  readonly team: boolean;
}

export const commentRoutes: FastifyPluginAsyncZod<CommentRouteDeps> = async (app, deps) => {
  const { config, db, limiter, now } = deps;
  const conflict = (code: string, message: string) => new ApiError(409, code, message);
  const unprocessable = (code: string, message: string) => new ApiError(422, code, message);

  /**
   * The post as this viewer may read it wholly: live, and opened by the
   * access check. Refused readers learn no more than of the post itself.
   */
  async function readable(request: FastifyRequest, creatorId: string, postId: string) {
    if (!isUuid(creatorId) || !isUuid(postId)) throw notFound();
    // A guest who bought the post reads its comments too (F-55).
    const viewer = contentViewerOf(request);
    const decision: AccessResult = await app.access.canAccess(viewer, {
      creatorId,
      type: 'post',
      id: postId,
    });
    const tenant = db.forCreator(creatorId);
    const post = await tenant.post.findUnique({
      where: { id: postId },
      select: { status: true, publishAt: true, lockedAt: true },
    });
    // A draft, a scheduled or a locked post is not there for anyone, as on the page.
    if (post === null || post.lockedAt !== null || !isLive(post, now())) throw notFound();
    if (!decision.allowed) {
      if (decision.reason === 'no_entitlement') {
        throw new ApiError(403, 'no_access', 'No access to this post');
      }
      throw notFound();
    }
    // The team writes under the page's name, whichever rule opened the post.
    const team =
      viewer.kind === 'user' &&
      (decision.via === 'creator_team' || (await app.access.actsFor(viewer, creatorId)) !== null);
    const reader: Reader = { userId: viewer.kind === 'user' ? viewer.userId : null, team };
    return { tenant, reader };
  }

  /** The creator's data, for its team only; anyone else finds nothing. */
  async function teamOf(request: FastifyRequest, creatorId: string): Promise<TenantDb> {
    if (!isUuid(creatorId)) throw notFound();
    const role = await app.access.actsFor(viewerFor(viewerOf(request)), creatorId);
    if (role === null) throw notFound();
    return db.forCreator(creatorId);
  }

  function signedIn(reader: Reader): string {
    if (reader.userId === null) throw new ApiError(401, 'unauthenticated', 'Sign in first');
    return reader.userId;
  }

  async function pageName(tenant: TenantDb, creatorId: string): Promise<string | null> {
    const page = await tenant.page.findUnique({ where: { creatorId }, select: { name: true } });
    return page?.name ?? null;
  }

  function answerOf(row: CommentRow, reader: Reader, page: string | null) {
    const mine = reader.userId !== null && row.authorId === reader.userId && !row.asCreator;
    const deleted = row.body === null;
    return {
      id: row.id,
      author: {
        name: deleted ? null : row.asCreator ? page : row.author.displayName,
        creator: row.asCreator,
      },
      body: row.body,
      createdAt: row.createdAt,
      mine,
      canDelete: !deleted && (reader.team || mine),
    };
  }

  /** A comment fans may see and answer: top level, not deleted, not locked. */
  async function shownTopLevel(tenant: TenantDb, postId: string, commentId: string) {
    if (!isUuid(commentId)) return null;
    return tenant.postComment.findFirst({
      where: { id: commentId, postId, parentId: null, removedAt: null, lockedAt: null },
      select: { id: true },
    });
  }

  app.get(
    '/v1/creators/:creatorId/posts/:postId/comments',
    {
      config: { auth: 'public', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Beiträge'],
        summary: 'The comments of a post, oldest first, the pinned one at the top (F-46)',
        params: postParams,
        querystring: cursorQuery,
        response: { 200: commentsView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const { creatorId, postId } = request.params;
      const { tenant, reader } = await readable(request, creatorId, postId);
      const after = request.query.cursor === undefined ? null : decodeCursor(request.query.cursor);
      // A top-level comment shows while it is there, or while answers keep it.
      const shown = {
        postId,
        parentId: null,
        lockedAt: null,
        OR: [{ removedAt: null }, { answers: { some: { removedAt: null, lockedAt: null } } }],
      };
      const [pinned, page, total, me, name] = await Promise.all([
        after === null
          ? tenant.postComment.findFirst({
              where: { ...shown, pinnedAt: { not: null } },
              select: AUTHOR_SELECT,
            })
          : Promise.resolve(null),
        tenant.postComment.findMany({
          where: {
            AND: [
              shown,
              { pinnedAt: null },
              ...(after === null
                ? []
                : [
                    {
                      OR: [
                        { createdAt: { gt: after.at } },
                        { createdAt: after.at, id: { gt: after.id } },
                      ],
                    },
                  ]),
            ],
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          take: COMMENTS_PAGE_SIZE + 1,
          select: AUTHOR_SELECT,
        }),
        tenant.postComment.count({ where: { postId, ...SHOWN_COMMENT } }),
        reader.userId === null ? Promise.resolve(null) : db.accounts.displayNameOf(reader.userId),
        pageName(tenant, creatorId),
      ]);
      const rows = [...(pinned === null ? [] : [pinned]), ...page.slice(0, COMMENTS_PAGE_SIZE)];
      const answers =
        rows.length === 0
          ? []
          : await tenant.postComment.findMany({
              where: {
                parentId: { in: rows.map((row) => row.id) },
                removedAt: null,
                lockedAt: null,
              },
              orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
              select: { ...AUTHOR_SELECT, parentId: true },
            });
      const last = page.slice(0, COMMENTS_PAGE_SIZE).at(-1);
      return {
        comments: rows.map((row) => ({
          ...answerOf(row, reader, name),
          pinned: row.pinnedAt !== null,
          answers: answers
            .filter((answer) => answer.parentId === row.id)
            .map((answer) => answerOf(answer, reader, name)),
        })),
        next:
          page.length > COMMENTS_PAGE_SIZE && last !== undefined
            ? encodeCursor({ at: last.createdAt, id: last.id })
            : null,
        total,
        me: { signedIn: reader.userId !== null, team: reader.team, displayName: me },
      };
    },
  );

  app.post(
    '/v1/creators/:creatorId/posts/:postId/comments',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Beiträge'],
        summary: 'Writes a comment or an answer under a post (F-46)',
        params: postParams,
        body: newComment,
        response: { 201: commentView },
      },
    },
    async (request, reply) => {
      const { creatorId, postId } = request.params;
      const { tenant, reader } = await readable(request, creatorId, postId);
      const userId = signedIn(reader);
      const problem = commentProblem(request.body.body);
      if (problem !== null) throw unprocessable(`comment_${problem}`, 'Check the comment');
      const displayName = await db.accounts.displayNameOf(userId);
      // A fan is named; the team writes under the page's name.
      if (!reader.team && displayName === null) {
        throw conflict('display_name_missing', 'Choose a display name first');
      }
      const { parentId } = request.body;
      if (parentId !== undefined && (await shownTopLevel(tenant, postId, parentId)) === null) {
        throw unprocessable('comment_parent_unknown', 'Answer a comment of this post');
      }
      // Against floods of comments from one account.
      await withinLimit(limiter, `comment:${userId}`, config.comments.perUserPerHour);
      const row = await tenant.postComment.create({
        data: {
          creatorId,
          postId,
          authorId: userId,
          asCreator: reader.team,
          body: normalizeComment(request.body.body),
          ...(parentId === undefined ? {} : { parentId }),
        },
        select: AUTHOR_SELECT,
      });
      const name = await pageName(tenant, creatorId);
      return reply.code(201).send({
        ...answerOf(row, reader, name),
        pinned: false,
        answers: [],
      });
    },
  );

  app.delete(
    '/v1/creators/:creatorId/posts/:postId/comments/:commentId',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Beiträge'],
        summary: 'Deletes one’s own comment, or any under the team’s post (F-46)',
        params: commentParams,
        response: { 204: z.null().describe('No content') },
      },
    },
    async (request, reply) => {
      const { creatorId, postId, commentId } = request.params;
      if (!isUuid(creatorId) || !isUuid(postId) || !isUuid(commentId)) throw notFound();
      const viewer = viewerFor(viewerOf(request));
      if (viewer.kind !== 'user') throw notFound();
      const team = (await app.access.actsFor(viewer, creatorId)) !== null;
      const tenant = db.forCreator(creatorId);
      // One's own comment can go also once the post is no longer open to one.
      const found = await tenant.postComment.findFirst({
        where: {
          id: commentId,
          postId,
          removedAt: null,
          lockedAt: null,
          ...(team ? {} : { authorId: viewer.userId, asCreator: false }),
        },
        select: { id: true },
      });
      if (found === null) throw notFound();
      await tenant.postComment.update({
        where: { id: found.id },
        data: { body: null, removedAt: now(), pinnedAt: null },
      });
      return reply.code(204).send(null);
    },
  );

  app.put(
    '/v1/creators/:creatorId/posts/:postId/comments/:commentId/pin',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Beiträge'],
        summary:
          'Holds a comment at the top of its post, in place of another, or lets it go (F-46)',
        params: commentParams,
        body: z.object({ pinned: z.boolean() }),
        response: { 204: z.null().describe('No content') },
      },
    },
    async (request, reply) => {
      const { creatorId, postId, commentId } = request.params;
      const tenant = await teamOf(request, creatorId);
      if (!isUuid(postId)) throw notFound();
      const found = await shownTopLevel(tenant, postId, commentId);
      if (found === null) throw notFound();
      if (!request.body.pinned) {
        await tenant.postComment.update({ where: { id: found.id }, data: { pinnedAt: null } });
        return reply.code(204).send(null);
      }
      const at = now();
      await tenant.transaction(async (tx) => {
        await tx.postComment.updateMany({
          where: { postId, pinnedAt: { not: null }, id: { not: found.id } },
          data: { pinnedAt: null },
        });
        await tx.postComment.update({ where: { id: found.id }, data: { pinnedAt: at } });
      });
      return reply.code(204).send(null);
    },
  );

  app.post(
    '/v1/creators/:creatorId/posts/:postId/comments/:commentId/report',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Beiträge'],
        summary: 'Reports a comment to the moderation (F-46, A-3)',
        params: commentParams,
        body: reportBody,
        response: { 201: z.object({ id: z.string(), dueAt: z.date() }) },
      },
    },
    async (request, reply) => {
      const { creatorId, postId, commentId } = request.params;
      const { tenant, reader } = await readable(request, creatorId, postId);
      const userId = signedIn(reader);
      const comment = isUuid(commentId)
        ? await tenant.postComment.findFirst({
            where: { id: commentId, postId, removedAt: null, lockedAt: null },
            select: { id: true },
          })
        : null;
      if (comment === null) throw notFound();
      const [problem] = reportProblems({
        kind: 'report',
        reason: request.body.reason,
        description: request.body.description,
      });
      if (problem !== undefined) throw new ApiError(422, problem, 'Check the report');
      await withinLimit(limiter, `report:${userId}`, config.moderation.reportsPerUserPerHour);
      const at = now();
      const result = await db.moderation.report({
        target: { type: 'comment', creatorId, id: comment.id },
        kind: 'report',
        reason: request.body.reason,
        reporterUserId: userId,
        description: normalizeModerationText(request.body.description),
        now: at,
        dueAt: reportDueAt('report', at, {
          reportHours: config.moderation.reportDueHours,
          spotCheckHours: config.moderation.spotCheckDueHours,
        }),
      });
      switch (result.status) {
        case 'not_found':
          throw notFound();
        case 'already_open':
          throw conflict('already_reported', 'Your report on this is still open');
        case 'created':
          return reply.code(201).send({ id: result.id, dueAt: result.dueAt });
      }
    },
  );

  app.put(
    '/v1/creators/:creatorId/posts/:postId/heart',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Beiträge'],
        summary: 'Gives a post a heart, or takes it back (F-46)',
        params: postParams,
        body: z.object({ hearted: z.boolean() }),
        response: { 200: z.object({ count: z.number().int(), mine: z.boolean() }) },
      },
    },
    async (request) => {
      const { creatorId, postId } = request.params;
      const { tenant, reader } = await readable(request, creatorId, postId);
      const userId = signedIn(reader);
      if (request.body.hearted) {
        await tenant.postHeart.upsert({
          where: { postId_userId: { postId, userId } },
          create: { creatorId, postId, userId },
          update: {},
        });
      } else {
        await tenant.postHeart.deleteMany({ where: { postId, userId } });
      }
      const count = await tenant.postHeart.count({ where: { postId } });
      return { count, mine: request.body.hearted };
    },
  );

  app.put(
    '/v1/creators/:creatorId/posts/:postId/pin',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Beiträge'],
        summary: 'Holds a post at the top of «Beiträge», or lets it go (F-46)',
        params: postParams,
        body: z.object({ pinned: z.boolean() }),
        response: { 200: z.object({ pinnedAt: z.date().nullable() }) },
      },
    },
    async (request) => {
      const { creatorId, postId } = request.params;
      const tenant = await teamOf(request, creatorId);
      if (!isUuid(postId)) throw notFound();
      const post = await tenant.post.findUnique({
        where: { id: postId },
        select: { pinnedAt: true, lockedAt: true },
      });
      if (post === null) throw notFound();
      if (post.lockedAt !== null) throw conflict('locked', 'Locked by the moderation');
      if (!request.body.pinned) {
        await tenant.post.update({ where: { id: postId }, data: { pinnedAt: null } });
        return { pinnedAt: null };
      }
      if (post.pinnedAt !== null) return { pinnedAt: post.pinnedAt };
      try {
        const saved = await tenant.post.update({
          where: { id: postId },
          data: { pinnedAt: now() },
          select: { pinnedAt: true },
        });
        return { pinnedAt: saved.pinnedAt };
      } catch (error) {
        const translated = translateDbError(error);
        if (translated instanceof DbRuleViolation && translated.rule === 'pinnedPostsFull') {
          throw conflict('pinned_posts_full', `At most ${PINNED_POSTS_MAX} pinned posts`);
        }
        throw translated;
      }
    },
  );

  // ── The display name, in the account ──────────────────────────────────

  app.get(
    '/v1/me/profile',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'self' } },
      schema: {
        tags: ['Konto'],
        summary: 'The name others see under one’s comments (F-46)',
        response: { 200: profileView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const viewer = viewerOf(request);
      return { displayName: await db.accounts.displayNameOf(viewer.user.id) };
    },
  );

  app.put(
    '/v1/me/profile',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'self' } },
      schema: {
        tags: ['Konto'],
        summary: 'Chooses or changes the display name (F-46)',
        body: profileBody,
        response: { 200: profileView },
      },
    },
    async (request) => {
      const viewer = viewerOf(request);
      const problem = displayNameProblem(request.body.displayName);
      if (problem !== null) throw unprocessable(`display_name_${problem}`, 'Check the name');
      const displayName = normalizeDisplayName(request.body.displayName);
      await db.accounts.setDisplayName(viewer.user.id, displayName);
      return { displayName };
    },
  );
};
