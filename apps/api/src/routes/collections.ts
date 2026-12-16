import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import type { ApiConfig } from '@aera/config';
import type { Database, TenantDb, TenantModels } from '@aera/db';
import {
  COLLECTION_KINDS,
  COLLECTION_DESCRIPTION_MAX_LENGTH,
  COLLECTION_TITLE_MAX_LENGTH,
  collectionDescriptionProblem,
  collectionTitleProblem,
  COLLECTIONS_MAX,
  seriesOrderProblem,
  singleLine,
  trashCutoff,
} from '@aera/domain';
import { viewerFor } from '@aera/access';
import { viewerOf } from '../auth/session.js';
import { ApiError } from '../errors.js';
import { editorOf, editorView, notFound } from '../page-view.js';

/**
 * Collections of posts in «Mein Bereich» (PRD I-5). No template shows them
 * (F-06): they are kept as simple as the price templates beside them.
 *
 * - A collection has a title, unique among the creator's collections, and
 *   a short description. Posts are put in it from the post's own dialog.
 * - Deleting moves it to the trash; the posts stay where they are, and
 *   «Rückgängig» brings it back with them until the retention period is
 *   over.
 * - A series (F-47) is a collection with an order the creator sets. Whether
 *   it is one is chosen when it is made; a post is in one series at most.
 */

export interface CollectionRouteDeps {
  config: ApiConfig;
  db: Database;
  now: () => Date;
}

const creatorParams = z.object({ creatorId: z.string() });
const collectionParams = z.object({ creatorId: z.string(), collectionId: z.string() });

const collectionBody = z.object({
  title: z.string().max(COLLECTION_TITLE_MAX_LENGTH * 4),
  description: z.string().max(COLLECTION_DESCRIPTION_MAX_LENGTH * 4),
});

/** Made as a collection (newest first) or as a series (F-47). */
const newCollectionBody = collectionBody.extend({
  kind: z.enum(COLLECTION_KINDS).default('collection'),
});

/** The parts of a series in their new order: each once, as they are now. */
const orderBody = z.object({ postIds: z.array(z.string()).max(1000) });

const created = z.object({ id: z.string(), page: editorView });

const TRASHED = { deletedAt: { not: null } } as const;

export const collectionRoutes: FastifyPluginAsyncZod<CollectionRouteDeps> = async (app, deps) => {
  const { config, db, now } = deps;
  const team = { auth: 'signed_in', tenancy: { kind: 'creator' } } as const;
  const conflict = (code: string, message: string) => new ApiError(409, code, message);
  const unprocessable = (code: string, message: string) => new ApiError(422, code, message);

  /** The creator's data, for its team only; anyone else finds nothing. */
  async function teamOf(request: FastifyRequest, creatorId: string): Promise<TenantDb> {
    const role = await app.access.actsFor(viewerFor(viewerOf(request)), creatorId);
    if (role === null) throw notFound();
    return db.forCreator(creatorId);
  }

  /** Another collection out of the trash with this title, in any case. */
  async function titleTaken(
    tenant: TenantModels,
    title: string,
    except: string | null,
  ): Promise<boolean> {
    const found = await tenant.collection.findFirst({
      where: {
        title: { equals: title, mode: 'insensitive' },
        ...(except === null ? {} : { id: { not: except } }),
      },
      select: { id: true },
    });
    return found !== null;
  }

  async function checkBody(
    tenant: TenantModels,
    body: z.infer<typeof collectionBody>,
    collectionId: string | null,
  ): Promise<{ title: string; description: string }> {
    const title = singleLine(body.title);
    const titleProblem = collectionTitleProblem(title);
    if (titleProblem === 'empty') throw unprocessable('title_missing', 'Give it a title');
    if (titleProblem !== null) throw unprocessable('title_too_long', 'The title is too long');
    const description = body.description.trim();
    if (collectionDescriptionProblem(description) !== null) {
      throw unprocessable('description_too_long', 'The description is too long');
    }
    if (await titleTaken(tenant, title, collectionId)) {
      throw conflict('collection_title_taken', 'There is a collection of this title');
    }
    return { title, description };
  }

  app.post(
    '/v1/creators/:creatorId/collections',
    {
      config: team,
      schema: {
        tags: ['Beiträge'],
        summary: 'A new collection or series of posts, first in the list',
        params: creatorParams,
        body: newCollectionBody,
        response: { 201: created },
      },
    },
    async (request, reply) => {
      const tenant = await teamOf(request, request.params.creatorId);
      const { creatorId } = tenant;
      const checked = await checkBody(tenant, request.body, null);
      const id = await tenant.transaction(async (tx) => {
        if ((await tx.collection.count()) >= COLLECTIONS_MAX) {
          throw conflict('collections_full', 'There are as many collections as there can be');
        }
        // Positions count up, trash included: the newest is shown first.
        const last = (where: { deletedAt: null } | typeof TRASHED) =>
          tx.collection.findFirst({
            where,
            orderBy: { position: 'desc' },
            select: { position: true },
          });
        const [live, trashed] = await Promise.all([last({ deletedAt: null }), last(TRASHED)]);
        const position = Math.max(live?.position ?? -1, trashed?.position ?? -1) + 1;
        const row = await tx.collection.create({
          data: { creatorId, ...checked, kind: request.body.kind, position },
          select: { id: true },
        });
        return row.id;
      });
      return reply.code(201).send({ id, page: await editorOf(config, db, tenant, now()) });
    },
  );

  app.put(
    '/v1/creators/:creatorId/collections/:collectionId',
    {
      config: team,
      schema: {
        tags: ['Beiträge'],
        summary: 'Title and description of a collection',
        params: collectionParams,
        body: collectionBody,
        response: { 200: editorView },
      },
    },
    async (request) => {
      const { creatorId, collectionId } = request.params;
      const tenant = await teamOf(request, creatorId);
      if ((await tenant.collection.findUnique({ where: { id: collectionId } })) === null) {
        throw notFound();
      }
      const checked = await checkBody(tenant, request.body, collectionId);
      await tenant.collection.update({ where: { id: collectionId }, data: checked });
      return editorOf(config, db, tenant, now());
    },
  );

  app.put(
    '/v1/creators/:creatorId/collections/:collectionId/order',
    {
      config: team,
      schema: {
        tags: ['Beiträge'],
        summary: 'The order of the parts of a series (F-47)',
        params: collectionParams,
        body: orderBody,
        response: { 200: editorView },
      },
    },
    async (request) => {
      const { creatorId, collectionId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const { postIds } = request.body;
      await tenant.transaction(async (tx) => {
        const series = await tx.collection.findUnique({
          where: { id: collectionId },
          select: { kind: true },
        });
        if (series === null) throw notFound();
        if (series.kind !== 'series') {
          throw conflict('collection_not_series', 'Only the parts of a series have an order');
        }
        // Parts in the trash keep their place and are not part of the order.
        const parts = await tx.collectionPost.findMany({
          where: { collectionId, post: { deletedAt: null } },
          select: { postId: true },
        });
        const current = parts.map((part) => part.postId);
        if (seriesOrderProblem(current, postIds) !== null) {
          throw conflict('series_order_stale', 'The parts of the series have changed');
        }
        for (const [position, postId] of postIds.entries()) {
          await tx.collectionPost.updateMany({
            where: { collectionId, postId },
            data: { position },
          });
        }
      });
      return editorOf(config, db, tenant, now());
    },
  );

  app.delete(
    '/v1/creators/:creatorId/collections/:collectionId',
    {
      config: team,
      schema: {
        tags: ['Beiträge'],
        summary: 'Moves a collection to the trash; its posts stay',
        params: collectionParams,
        response: { 200: editorView },
      },
    },
    async (request) => {
      const { creatorId, collectionId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const deleted = await tenant.collection.updateMany({
        where: { id: collectionId },
        data: { deletedAt: now() },
      });
      if (
        deleted.count === 0 &&
        (await tenant.collection.findFirst({ where: { id: collectionId, ...TRASHED } })) === null
      ) {
        throw notFound();
      }
      return editorOf(config, db, tenant, now());
    },
  );

  app.post(
    '/v1/creators/:creatorId/collections/:collectionId/restore',
    {
      config: team,
      schema: {
        tags: ['Beiträge'],
        summary: 'Takes a collection out of the trash with its posts («Rückgängig»)',
        params: collectionParams,
        response: { 200: editorView },
      },
    },
    async (request) => {
      const { creatorId, collectionId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const trashed = await tenant.collection.findFirst({
        where: { id: collectionId, ...TRASHED },
        select: { deletedAt: true, title: true },
      });
      if (trashed === null) {
        if ((await tenant.collection.findUnique({ where: { id: collectionId } })) === null) {
          throw notFound();
        }
        return editorOf(config, db, tenant, now());
      }
      // Past the retention period the cron removes it; it cannot come back.
      const { deletedAt } = trashed;
      if (deletedAt === null || deletedAt < trashCutoff(now(), config.trashRetentionDays)) {
        throw notFound();
      }
      await tenant.transaction(async (tx) => {
        if ((await tx.collection.count()) >= COLLECTIONS_MAX) {
          throw conflict('collections_full', 'There are as many collections as there can be');
        }
        if (await titleTaken(tx, trashed.title, null)) {
          throw conflict('collection_title_taken', 'There is a collection of this title');
        }
        await tx.collection.updateMany({
          where: { id: collectionId, ...TRASHED },
          data: { deletedAt: null },
        });
      });
      return editorOf(config, db, tenant, now());
    },
  );
};
