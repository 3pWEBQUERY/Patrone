import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import type { ApiConfig } from '@aera/config';
import { liveAndTrashed, type Database, type TenantDb } from '@aera/db';
import { trashCutoff } from '@aera/domain';
import {
  CACHE_TAG_HEADER,
  isPicturePurpose,
  isPublicPurpose,
  isPublicVariant,
  publicPictureCacheTags,
  maxBytes,
  MEDIA_PURPOSES,
  PICTURE_TYPES,
  storedVariants,
  type MediaPurpose,
} from '@aera/media';
import { mediaKey, trashKey, uploadKey, type Storage } from '@aera/storage';
import { viewerFor } from '@aera/access';
import { contentViewerOf } from '../auth/purchase-key.js';
import { viewerOf } from '../auth/session.js';
import { ApiError } from '../errors.js';
import { requireSwitchOn } from '../switches.js';
import { queuePurges, type MediaJobs } from '../media-jobs.js';

/**
 * Uploads and the files of a creator (PRD section 12).
 *
 * The browser sends a file straight to the bucket with a signed link and then
 * says it is done; the worker checks it. Files leave the bucket in two ways
 * only, both after the access check: the public variants of profile and cover
 * pictures, streamed by the API for caches to keep, and everything else as a
 * redirect to a signed link that lives at most five minutes.
 */

export interface MediaRouteDeps {
  config: ApiConfig;
  db: Database;
  storage: Storage;
  jobs: MediaJobs;
  now: () => Date;
}

/**
 * What a file upload is signed for. The browser's own guess of a file's type
 * is unreliable (an e-book often has none); the worker decides from the
 * content. Pictures are signed with their announced type, as the prototype
 * checks it before the upload.
 */
const FILE_UPLOAD_TYPE = 'application/octet-stream';

/**
 * Public pictures: caches keep them a day. Each URL always holds the same
 * bytes. When a picture goes away (deleted, page locked or deleted), the
 * worker empties Cloudflare's copies by the `Cache-Tag` header (section 29);
 * a browser's own copy runs out with max-age.
 */
const PUBLIC_CACHE = 'public, max-age=86400';
const PRIVATE = 'private, no-store';

const MEDIA_STATUSES = ['awaiting_upload', 'processing', 'ready', 'rejected'] as const;
const MEDIA_REJECTIONS = [
  'upload_missing',
  'too_large',
  'wrong_type',
  'unreadable',
  'infected',
  'processing_failed',
] as const;

const creatorParams = z.object({ creatorId: z.uuid() });
const mediaParams = creatorParams.extend({ mediaId: z.uuid() });
const fileParams = mediaParams.extend({
  variant: z.string().regex(/^[a-z0-9][a-z0-9-]{0,31}$/),
});

const mediaView = z.object({
  id: z.string(),
  purpose: z.enum(MEDIA_PURPOSES),
  status: z.enum(MEDIA_STATUSES),
  rejection: z.enum(MEDIA_REJECTIONS).nullable(),
  fileName: z.string(),
  contentType: z.string().nullable(),
  byteSize: z.number().int(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  variants: z.array(
    z.object({
      name: z.string(),
      contentType: z.string(),
      byteSize: z.number().int(),
      width: z.number().int().optional(),
      height: z.number().int().optional(),
    }),
  ),
  uploadExpiresAt: z.date(),
  createdAt: z.date(),
  processedAt: z.date().nullable(),
  deletedAt: z.date().nullable(),
});

const uploadRequest = z.object({
  purpose: z.enum(MEDIA_PURPOSES),
  fileName: z.string().trim().min(1).max(255),
  /** As the browser reports it. */
  contentType: z.string().trim().min(1).max(255),
  byteSize: z.number().int().positive(),
});

const uploadResponse = z.object({
  media: mediaView,
  upload: z.object({
    url: z.string(),
    method: z.literal('PUT'),
    /** Send exactly these headers with the upload; the link is signed for them. */
    headers: z.record(z.string(), z.string()),
    expiresAt: z.date(),
  }),
});

const listQuery = z.object({
  in: z.enum(['library', 'trash']).default('library'),
  purpose: z.enum(MEDIA_PURPOSES).optional(),
  /** The id of the last file of the previous page. */
  before: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

interface MediaRow {
  readonly id: string;
  readonly purpose: MediaPurpose;
  readonly status: (typeof MEDIA_STATUSES)[number];
  readonly rejection: (typeof MEDIA_REJECTIONS)[number] | null;
  readonly fileName: string;
  readonly contentType: string | null;
  readonly byteSize: bigint;
  readonly width: number | null;
  readonly height: number | null;
  readonly variants: unknown;
  readonly uploadExpiresAt: Date;
  readonly createdAt: Date;
  readonly processedAt: Date | null;
  readonly deletedAt: Date | null;
}

function view(row: MediaRow): z.infer<typeof mediaView> {
  return {
    id: row.id,
    purpose: row.purpose,
    status: row.status,
    rejection: row.rejection,
    fileName: row.fileName,
    contentType: row.contentType,
    byteSize: Number(row.byteSize),
    width: row.width,
    height: row.height,
    variants: storedVariants.parse(row.variants),
    uploadExpiresAt: row.uploadExpiresAt,
    createdAt: row.createdAt,
    processedAt: row.processedAt,
    deletedAt: row.deletedAt,
  };
}

const notFound = () => new ApiError(404, 'not_found', 'Not found');

const TRASHED = { deletedAt: { not: null } } as const;

export const mediaRoutes: FastifyPluginAsyncZod<MediaRouteDeps> = async (app, deps) => {
  const { config, db, storage, jobs, now } = deps;
  const creator = { auth: 'signed_in', tenancy: { kind: 'creator' } } as const;

  /** The creator's data, for its team only; anyone else finds nothing. */
  async function teamOf(request: FastifyRequest, creatorId: string): Promise<TenantDb> {
    const role = await app.access.actsFor(viewerFor(viewerOf(request)), creatorId);
    if (role === null) throw notFound();
    return db.forCreator(creatorId);
  }

  /** A file in the library or in the trash. */
  async function find(tenant: TenantDb, mediaId: string): Promise<MediaRow> {
    const row =
      (await tenant.media.findUnique({ where: { id: mediaId } })) ??
      (await tenant.media.findFirst({ where: { id: mediaId, ...TRASHED } }));
    if (row === null) throw notFound();
    return row;
  }

  // A response a cache may keep never carries a cookie: when the session
  // hook had to clear a stale cookie, the picture is answered privately.
  app.addHook('onSend', async (_request, reply, payload) => {
    const cache = reply.getHeader('cache-control');
    if (typeof cache === 'string' && cache.startsWith('public') && reply.hasHeader('set-cookie')) {
      reply.header('cache-control', PRIVATE);
    }
    return payload;
  });

  app.post(
    '/v1/creators/:creatorId/media',
    {
      config: creator,
      schema: {
        tags: ['Dateien'],
        summary: 'Starts an upload: a signed link to put the file into the bucket',
        params: creatorParams,
        body: uploadRequest,
        response: { 201: uploadResponse },
      },
    },
    async (request, reply) => {
      const { creatorId } = request.params;
      const tenant = await teamOf(request, creatorId);
      await requireSwitchOn(db, 'uploads');
      const { purpose, fileName, contentType, byteSize } = request.body;
      const picture = isPicturePurpose(purpose);
      if (picture && !(PICTURE_TYPES as readonly string[]).includes(contentType)) {
        throw new ApiError(415, 'wrong_type', 'Pictures must be JPEG, PNG or WebP');
      }
      if (byteSize > maxBytes(purpose, config.media)) {
        throw new ApiError(413, 'too_large', 'The file is larger than allowed');
      }
      const at = now();
      const ttl = config.media.uploadLinkTtlSeconds;
      const media = await tenant.media.create({
        data: {
          creatorId,
          uploadedBy: viewerOf(request).user.id,
          purpose,
          fileName,
          declaredType: contentType,
          byteSize: BigInt(byteSize),
          createdAt: at,
          uploadExpiresAt: new Date(at.getTime() + ttl * 1000),
        },
      });
      const upload = await storage.signUpload({
        key: uploadKey(creatorId, media.id),
        byteSize,
        contentType: picture ? contentType : FILE_UPLOAD_TYPE,
        expiresInSeconds: ttl,
      });
      return reply.code(201).send({ media: view(media), upload });
    },
  );

  app.post(
    '/v1/creators/:creatorId/media/:mediaId/complete',
    {
      config: creator,
      schema: {
        tags: ['Dateien'],
        summary: 'Says the upload is in the bucket; the worker checks it',
        params: mediaParams,
        response: { 200: mediaView, 202: mediaView },
      },
    },
    async (request, reply) => {
      const { creatorId, mediaId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const media = await tenant.media.findUnique({ where: { id: mediaId } });
      if (media === null) throw notFound();
      switch (media.status) {
        case 'ready':
          return reply.code(200).send(view(media));
        case 'rejected':
          throw new ApiError(409, 'upload_rejected', 'The file was refused; upload it again');
        case 'awaiting_upload': {
          if ((await storage.stat(uploadKey(creatorId, mediaId))) === null) {
            throw new ApiError(409, 'upload_missing', 'The file has not arrived yet');
          }
          await tenant.media.updateMany({
            where: { id: mediaId, status: 'awaiting_upload' },
            data: { status: 'processing' },
          });
          break;
        }
        case 'processing':
          // Asked again, perhaps because queueing failed the first time.
          break;
      }
      await jobs.enqueue({ kind: 'process', creatorId, mediaId });
      return reply.code(202).send(view(await find(tenant, mediaId)));
    },
  );

  app.get(
    '/v1/creators/:creatorId/media',
    {
      config: creator,
      schema: {
        tags: ['Dateien'],
        summary: 'The files of a creator, newest first, or those in the trash',
        params: creatorParams,
        querystring: listQuery,
        response: { 200: z.object({ media: z.array(mediaView), next: z.string().nullable() }) },
      },
    },
    async (request) => {
      const tenant = await teamOf(request, request.params.creatorId);
      const { in: place, purpose, before, limit } = request.query;
      const rows = await tenant.media.findMany({
        where: {
          ...(place === 'trash' ? TRASHED : {}),
          // Pictures for the forum and the channels belong to what they were
          // sent with, not to the creator's library.
          ...(purpose === undefined
            ? { purpose: { notIn: ['forum_image' as const, 'channel_image' as const] } }
            : { purpose }),
          ...(before === undefined ? {} : { id: { lt: before } }),
        },
        // Ids are UUIDv7: their order is the order of creation.
        orderBy: { id: 'desc' },
        take: limit + 1,
      });
      const page = rows.slice(0, limit);
      return {
        media: page.map(view),
        next: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
      };
    },
  );

  app.get(
    '/v1/creators/:creatorId/media/:mediaId',
    {
      config: creator,
      schema: {
        tags: ['Dateien'],
        summary: 'One file of a creator, also from the trash',
        params: mediaParams,
        response: { 200: mediaView },
      },
    },
    async (request) => {
      const { creatorId, mediaId } = request.params;
      return view(await find(await teamOf(request, creatorId), mediaId));
    },
  );

  app.delete(
    '/v1/creators/:creatorId/media/:mediaId',
    {
      config: creator,
      schema: {
        tags: ['Dateien'],
        summary: 'Moves a file to the trash; it is removed for good after the retention period',
        params: mediaParams,
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      const { creatorId, mediaId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const deleted = await tenant.media.updateMany({
        where: { id: mediaId },
        data: { deletedAt: now() },
      });
      if (deleted.count === 0) {
        // Already in the trash: nothing to do.
        await find(tenant, mediaId);
        return reply.code(204).send(null);
      }
      await jobs.enqueue({ kind: 'relocate', creatorId, mediaId });
      // Only profile and cover pictures are kept by caches (see the file route).
      const { purpose } = await find(tenant, mediaId);
      if (isPublicPurpose(purpose)) await queuePurges(jobs, request.log, [{ creatorId, mediaId }]);
      return reply.code(204).send(null);
    },
  );

  app.post(
    '/v1/creators/:creatorId/media/:mediaId/restore',
    {
      config: creator,
      schema: {
        tags: ['Dateien'],
        summary: 'Takes a checked file out of the trash',
        params: mediaParams,
        response: { 200: mediaView },
      },
    },
    async (request) => {
      const { creatorId, mediaId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const media = await find(tenant, mediaId);
      if (media.deletedAt === null) return view(media);
      // Past the retention period the cron removes it; it cannot come back.
      if (media.deletedAt < trashCutoff(now(), config.trashRetentionDays)) throw notFound();
      // An upload that was never checked has nothing to restore; it is sent anew.
      if (media.status !== 'ready') {
        throw new ApiError(409, 'not_restorable', 'Only checked files can be restored');
      }
      await tenant.media.updateMany({
        where: { id: mediaId, ...TRASHED },
        data: { deletedAt: null },
      });
      await jobs.enqueue({ kind: 'relocate', creatorId, mediaId });
      return view(await find(tenant, mediaId));
    },
  );

  app.get(
    '/v1/creators/:creatorId/media/:mediaId/files/:variant',
    {
      config: { auth: 'public', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Dateien'],
        summary: 'A file: public pictures directly, everything else as a signed link',
        params: fileParams,
      },
    },
    async (request, reply) => {
      const { creatorId, mediaId, variant } = request.params;
      const decision = await app.access.canAccessMedia(contentViewerOf(request), {
        creatorId,
        mediaId,
        variant,
      });
      if (!decision.allowed) {
        if (decision.reason === 'sign_in_required') {
          throw new ApiError(401, 'unauthenticated', 'Sign in first');
        }
        if (decision.reason === 'no_entitlement') {
          throw new ApiError(403, 'no_access', 'No access to this file');
        }
        throw notFound();
      }
      // A file in the trash reaches only the buyers of what holds it (F-59).
      const tenant = db.forCreator(creatorId);
      const [media] = await liveAndTrashed((trash) =>
        tenant.media.findMany({
          where: { id: mediaId, ...trash },
          select: { purpose: true, fileName: true, variants: true, deletedAt: true },
        }),
      );
      const stored = storedVariants.parse(media?.variants ?? []).find((v) => v.name === variant);
      if (media === undefined || stored === undefined) throw notFound();
      const live = mediaKey(creatorId, mediaId, variant);
      // The worker moves it to the trash path soon after the delete; until
      // then it still lies where it was.
      const key =
        media.deletedAt !== null && (await storage.stat(trashKey(live))) !== null
          ? trashKey(live)
          : live;

      // Only profile and cover pictures are kept by caches; a blurred preview
      // or an open upload of a post opens anew for each viewer.
      if (decision.via === 'public' && isPublicVariant(media.purpose, variant)) {
        const object = await storage.open(key);
        if (object === null) {
          request.log.error({ mediaId, variant }, 'checked file missing in the bucket');
          throw notFound();
        }
        return reply
          .header('content-type', stored.contentType)
          .header('content-length', String(object.byteSize))
          .header('content-disposition', 'inline')
          .header('cache-control', PUBLIC_CACHE)
          .header(CACHE_TAG_HEADER, publicPictureCacheTags(creatorId, mediaId))
          .send(object.body);
      }

      const download = media.purpose === 'file';
      const link = await storage.signDownload({
        key,
        expiresInSeconds: config.signedUrlTtlSeconds,
        contentType: stored.contentType,
        disposition: download ? 'attachment' : 'inline',
        ...(download ? { fileName: media.fileName } : {}),
        signedAt: now(),
      });
      return reply
        .code(302)
        .header('location', link.url)
        .header('cache-control', PRIVATE)
        .header('referrer-policy', 'no-referrer')
        .send();
    },
  );
};
