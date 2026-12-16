import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { viewerFor } from '@aera/access';
import type { ApiConfig } from '@aera/config';
import {
  isUuid,
  liveAndTrashed,
  refundsOfPayments,
  type DataExportRow,
  type Database,
  type HeldEntitlement,
} from '@aera/db';
import {
  CONTINUE_LIMIT,
  EXPORT_STATUSES,
  ORDER_KINDS,
  SAVE_POSITION_EVERY_MS,
  exportFileName,
  isExportAvailable,
  isFinished,
  playbackProgress,
  positionProblem,
  resumeAt,
  type Viewer,
} from '@aera/domain';
import { locales } from '@aera/i18n';
import { exportKey, type Storage } from '@aera/storage';
import { viewerOf } from '../auth/session.js';
import type { DataExportJobs } from '../data-export-jobs.js';
import { ApiError } from '../errors.js';
import { loadPage } from '../page-view.js';
import { boughtPost, cursorQuery, decodeCursor, encodeCursor, postFanView } from '../posts.js';
import { boughtViews, productFilesOf } from '../purchases.js';
import { fanRefundsOf, fanRefundView, refundedInFull } from '../refunds.js';
import { tierNames } from '../studio.js';

/**
 * The fan area (PRD F-4, F-7; BAUPLAN section 15; F-50):
 *
 * - The library: per creator what the person holds now, as the one access
 *   check answers (memberships with their tier, single posts, products,
 *   bought attachments of the inbox), on pages they can find. What the
 *   moderation locked does not appear. «Käufe» lists every paid order with
 *   its receipt and refunds, paid messages and attachments too.
 * - Resuming: audio and video remember the spot per person; «Weiterhören»
 *   lists the last ones not heard to the end that the person may still play.
 * - The export of their own data: asked for here, written by the worker,
 *   downloaded through a short signed link while it is kept.
 */

export interface LibraryRouteDeps {
  config: ApiConfig;
  db: Database;
  storage: Storage;
  exportJobs: DataExportJobs;
  now: () => Date;
}

const SELF = { auth: 'signed_in', tenancy: { kind: 'self' } } as const;
const PRIVATE = 'private, no-store';

/** Saved spots read per round for «Weiterhören», and rounds at most. */
const RESUME_PAGE = 30;
const RESUME_ROUNDS = 5;
/** Earlier exports listed under «Daten». */
const EXPORTS_LISTED = 10;

const notFound = () => new ApiError(404, 'not_found', 'Not found');

const membershipView = z.object({
  tierId: z.string(),
  tierName: z.string(),
  since: z.date(),
  /** Null while it runs on; the end of a membership that was ended. */
  until: z.date().nullable(),
  /** The free tier, followed: «Nicht mehr folgen» ends it here (F-41). */
  follow: z.boolean(),
});

const purchaseView = z.object({
  id: z.string(),
  title: z.string(),
  since: z.date(),
  /**
   * The creator deleted it: no longer on the page, kept for its buyers here
   * (F-59). A post is then read in the library.
   */
  deleted: z.boolean(),
});

/** A bought product, with the files its buyer downloads (E-2). */
const productPurchaseView = purchaseView.extend({
  /** For /v1/creators/:creatorId/media/:mediaId/files/original; checked files only. */
  files: z.array(z.object({ mediaId: z.string(), fileName: z.string(), byteSize: z.number() })),
});

/**
 * An attachment the person bought in a conversation (D-3). Free ones are not
 * held: they stay in the conversation (Konto › Postfach).
 */
const attachmentPurchaseView = z.object({
  id: z.string(),
  purpose: z.enum(['image', 'video', 'audio', 'file']),
  fileName: z.string(),
  byteSize: z.number(),
  /** For /v1/creators/:creatorId/media/:mediaId/files/original. */
  mediaId: z.string(),
  since: z.date(),
});

const libraryCreator = z.object({
  creatorId: z.string(),
  pageName: z.string(),
  /** The address of the page, e.g. mara.aera.ch. */
  pageHost: z.string(),
  /** The profile picture, for /v1/creators/:creatorId/media/:mediaId/files/s400. */
  avatar: z.object({ id: z.string() }).nullable(),
  memberships: z.array(membershipView),
  posts: z.array(purchaseView),
  products: z.array(productPurchaseView),
  /** Bought attachments of the inbox, newest first. */
  attachments: z.array(attachmentPurchaseView),
});

const resumeView = z.object({
  creatorId: z.string(),
  pageName: z.string(),
  pageHost: z.string(),
  postId: z.string(),
  postTitle: z.string(),
  mediaId: z.string(),
  purpose: z.enum(['audio', 'video']),
  fileName: z.string(),
  positionMs: z.number().int(),
  durationMs: z.number().int().nullable(),
  /** Share heard, 0 to 1; null without a known length. */
  progress: z.number().nullable(),
  updatedAt: z.date(),
});

/** Purchases listed per page under «Käufe». */
const ORDERS_PAGE = 20;

const boughtOrderView = z.object({
  id: z.string(),
  creatorId: z.string(),
  pageName: z.string(),
  /** A message or an attachment is listed with its page; it opens in Konto › Postfach. */
  kind: z.enum(ORDER_KINDS),
  /**
   * Null for a tip, a message or an attachment, or where the buyer may no
   * longer see what they bought.
   */
  title: z.string().nullable(),
  amount: z.number().int(),
  currency: z.string(),
  paidAt: z.date(),
  /** For /v1/creators/:creatorId/orders/:id/receipt once numbered. */
  receiptNumber: z.string().nullable(),
  licenseKey: z.string().nullable(),
  /** What went back to the buyer, oldest first (section 22). */
  refunds: z.array(fanRefundView),
  /** Whether all of it went back; the purchase then no longer opens anything. */
  refundedInFull: z.boolean(),
});

const ordersView = z.object({
  orders: z.array(boughtOrderView),
  /** Pass as `cursor` for the next purchases; null at the end. */
  next: z.string().nullable(),
});

const libraryView = z.object({
  creators: z.array(libraryCreator),
  resume: z.array(resumeView),
});

const positionParams = z.object({
  creatorId: z.string(),
  postId: z.string(),
  mediaId: z.string(),
});

const positionView = z.object({
  /** The saved spot; 0 without one. */
  positionMs: z.number().int(),
  /** Where playback starts: the saved spot, or the top once heard to the end. */
  resumeAtMs: z.number().int(),
  durationMs: z.number().int().nullable(),
  /** How often the player saves while it plays. */
  saveEveryMs: z.number().int(),
});

const positionBody = z.object({ positionMs: z.number().int() });

const exportView = z.object({
  id: z.string(),
  status: z.enum(EXPORT_STATUSES),
  locale: z.enum(locales),
  requestedAt: z.date(),
  finishedAt: z.date().nullable(),
  /** Until when it can be downloaded; set once it is ready. */
  expiresAt: z.date().nullable(),
  byteSize: z.number().int().nullable(),
  /** Whether it can be downloaded now. */
  available: z.boolean(),
  /** The name of the archive once it is ready, e.g. aera-2026-12-11.zip. */
  fileName: z.string().nullable(),
});

const exportsView = z.object({
  exports: z.array(exportView),
  /** Days an archive can be downloaded (DATA_EXPORT_KEEP_DAYS). */
  keepDays: z.number().int(),
});

const exportBody = z.object({ locale: z.enum(locales) });
const exportParams = z.object({ exportId: z.string() });

type LibraryCreator = z.infer<typeof libraryCreator>;
type AttachmentPurpose = z.infer<typeof attachmentPurchaseView>['purpose'];

/** The kind of an attachment's upload; a profile picture is never one (database rule). */
function attachmentPurpose(purpose: string): AttachmentPurpose | null {
  return purpose === 'image' || purpose === 'video' || purpose === 'audio' || purpose === 'file'
    ? purpose
    : null;
}
type Purchase = z.infer<typeof purchaseView>;

/**
 * One entry per resource. holdingsOf gives the rows oldest first: keep the
 * first start, and the latest end, none if one is open.
 */
function merged(rows: readonly HeldEntitlement[]) {
  const byResource = new Map<string, { since: Date; until: Date | null }>();
  for (const row of rows) {
    const seen = byResource.get(row.resourceId);
    if (seen === undefined) {
      byResource.set(row.resourceId, { since: row.startsAt, until: row.endsAt });
    } else if (seen.until !== null && (row.endsAt === null || row.endsAt > seen.until)) {
      byResource.set(row.resourceId, { since: seen.since, until: row.endsAt });
    }
  }
  return byResource;
}

export const libraryRoutes: FastifyPluginAsyncZod<LibraryRouteDeps> = async (
  app,
  { config, db, storage, exportJobs, now },
) => {
  const hostOf = (slug: string) => `${slug}.${config.domain}`;

  /** The ids among these the viewer may see now, as the one access check answers. */
  async function allowed(
    viewer: Viewer,
    creatorId: string,
    type: 'post' | 'product' | 'attachment',
    ids: readonly string[],
  ): Promise<string[]> {
    if (ids.length === 0) return [];
    const decisions = await app.access.canAccessMany(viewer, creatorId, type, ids);
    return ids.filter((id) => decisions.get(id)?.allowed === true);
  }

  async function creatorEntry(
    viewer: Viewer,
    creatorId: string,
    rows: readonly HeldEntitlement[],
  ): Promise<LibraryCreator | null> {
    const page = await app.access.pageAccess(viewer, creatorId);
    if (!page.visible) return null;
    const tenant = db.forCreator(creatorId);
    const info = await tenant.page.findUnique({
      where: { creatorId },
      select: {
        name: true,
        creator: { select: { slug: true } },
        avatar: { select: { id: true, status: true, deletedAt: true } },
      },
    });
    if (info === null) return null;

    const of = (type: HeldEntitlement['resourceType']) =>
      merged(rows.filter((row) => row.resourceType === type));
    // Courses, live events and passes join the library with their sections
    // (stages 2 to 4); stage 1 sells none of them.
    const tiers = of('tier');
    const posts = of('post');
    const products = of('product');
    const attachments = of('attachment');

    const names = await tierNames(tenant, [...tiers.keys()]);
    const memberships = [...tiers]
      .flatMap(([tierId, held]) => {
        const tierName = names.get(tierId);
        if (tierName === undefined) return [];
        const follow = rows.some(
          (row) =>
            row.resourceId === tierId &&
            row.sourceType === 'follow' &&
            row.revokedAt === null &&
            row.endsAt === null,
        );
        return [{ tierId, tierName, ...held, follow }];
      })
      .sort((a, b) => a.since.getTime() - b.since.getTime());

    const [postIds, productIds, attachmentIds] = await Promise.all([
      allowed(viewer, creatorId, 'post', [...posts.keys()]),
      allowed(viewer, creatorId, 'product', [...products.keys()]),
      allowed(viewer, creatorId, 'attachment', [...attachments.keys()]),
    ]);
    // What the creator deleted since stays for its buyers (F-59).
    const [postRows, productRows, filesOf, attachmentRows] = await Promise.all([
      postIds.length === 0
        ? []
        : liveAndTrashed((trash) =>
            tenant.post.findMany({
              where: { id: { in: postIds }, ...trash },
              select: { id: true, title: true, deletedAt: true },
            }),
          ),
      productIds.length === 0
        ? []
        : liveAndTrashed((trash) =>
            tenant.product.findMany({
              where: { id: { in: productIds }, ...trash },
              select: { id: true, name: true, deletedAt: true },
            }),
          ),
      productFilesOf(tenant, productIds),
      attachmentIds.length === 0
        ? []
        : tenant.messageAttachment.findMany({
            where: {
              id: { in: attachmentIds },
              media: { status: 'ready', deletedAt: null },
            },
            select: {
              id: true,
              media: { select: { id: true, purpose: true, fileName: true, byteSize: true } },
            },
          }),
    ]);
    // Only what the access check allowed was read; the rest has no title here.
    const bought = (
      found: readonly { id: string; title: string; deletedAt: Date | null }[],
      held: ReadonlyMap<string, { since: Date }>,
    ): Purchase[] => {
      const rowsById = new Map(found.map((row) => [row.id, row]));
      return [...held]
        .flatMap(([id, { since }]) => {
          const row = rowsById.get(id);
          return row === undefined
            ? []
            : [{ id, title: row.title, since, deleted: row.deletedAt !== null }];
        })
        .sort((a, b) => b.since.getTime() - a.since.getTime() || a.id.localeCompare(b.id));
    };

    const entry: LibraryCreator = {
      creatorId,
      pageName: info.name,
      pageHost: hostOf(info.creator.slug),
      avatar:
        info.avatar === null || info.avatar.deletedAt !== null || info.avatar.status !== 'ready'
          ? null
          : { id: info.avatar.id },
      memberships,
      posts: bought(postRows, posts),
      products: bought(
        productRows.map((row) => ({ id: row.id, title: row.name, deletedAt: row.deletedAt })),
        products,
      ).map((product) => ({ ...product, files: filesOf.get(product.id) ?? [] })),
      attachments: attachmentRows
        .flatMap((row) => {
          const held = attachments.get(row.id);
          const purpose = attachmentPurpose(row.media.purpose);
          return held === undefined || purpose === null
            ? []
            : [
                {
                  id: row.id,
                  purpose,
                  fileName: row.media.fileName,
                  byteSize: Number(row.media.byteSize),
                  mediaId: row.media.id,
                  since: held.since,
                },
              ];
        })
        .sort((a, b) => b.since.getTime() - a.since.getTime() || a.id.localeCompare(b.id)),
    };
    const empty =
      entry.memberships.length === 0 &&
      entry.posts.length === 0 &&
      entry.products.length === 0 &&
      entry.attachments.length === 0;
    return empty ? null : entry;
  }

  /** The last spots not heard to the end that the viewer may still play. */
  async function resumeOf(viewer: Viewer, userId: string) {
    const found: z.infer<typeof resumeView>[] = [];
    const titleAllowed = new Map<string, boolean>();
    let after: { updatedAt: Date; mediaId: string } | null = null;
    for (let round = 0; round < RESUME_ROUNDS && found.length < CONTINUE_LIMIT; round += 1) {
      const rows = await db.playback.recent(userId, { after, limit: RESUME_PAGE });
      for (const row of rows) {
        if (found.length === CONTINUE_LIMIT) break;
        // Without a page there is nothing to go back to.
        const { pageName } = row;
        if (pageName === null || isFinished(row.positionMs, row.durationMs)) continue;
        const file = await app.access.canAccessMedia(viewer, {
          creatorId: row.creatorId,
          mediaId: row.mediaId,
          variant: 'original',
        });
        if (!file.allowed) continue;
        // The title only where the person may read the post itself.
        const key = `${row.creatorId}/${row.postId}`;
        let readable = titleAllowed.get(key);
        if (readable === undefined) {
          const post = await app.access.canAccess(viewer, {
            creatorId: row.creatorId,
            type: 'post',
            id: row.postId,
          });
          readable = post.allowed;
          titleAllowed.set(key, readable);
        }
        if (!readable) continue;
        found.push({
          creatorId: row.creatorId,
          pageName,
          pageHost: hostOf(row.address),
          postId: row.postId,
          postTitle: row.postTitle,
          mediaId: row.mediaId,
          purpose: row.purpose,
          fileName: row.fileName,
          positionMs: row.positionMs,
          durationMs: row.durationMs,
          progress: playbackProgress(row.positionMs, row.durationMs),
          updatedAt: row.updatedAt,
        });
      }
      const last = rows.at(-1);
      if (rows.length < RESUME_PAGE || last === undefined) break;
      after = { updatedAt: last.updatedAt, mediaId: last.mediaId };
    }
    return found;
  }

  app.get(
    '/v1/me/library',
    {
      config: SELF,
      schema: {
        tags: ['Bibliothek'],
        summary: 'What the signed-in person holds, per creator, and what they can resume',
        response: { 200: libraryView },
      },
    },
    async (request, reply) => {
      const userId = viewerOf(request).user.id;
      const viewer = viewerFor({ user: { id: userId } });
      const held = await app.access.holdingsOf(viewer);
      const byCreator = new Map<string, HeldEntitlement[]>();
      for (const row of held) {
        byCreator.set(row.creatorId, [...(byCreator.get(row.creatorId) ?? []), row]);
      }
      const [entries, resume] = await Promise.all([
        Promise.all(
          [...byCreator].map(([creatorId, rows]) => creatorEntry(viewer, creatorId, rows)),
        ),
        resumeOf(viewer, userId),
      ]);
      const creators = entries
        .filter((entry): entry is LibraryCreator => entry !== null)
        .sort(
          (a, b) =>
            a.pageName.localeCompare(b.pageName, 'de-CH') || a.creatorId.localeCompare(b.creatorId),
        );
      reply.header('cache-control', PRIVATE);
      return { creators, resume };
    },
  );

  app.get(
    '/v1/me/library/creators/:creatorId/posts/:postId',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Bibliothek'],
        summary: 'A bought post the creator deleted, as its buyer reads it here (F-59)',
        params: z.object({ creatorId: z.string(), postId: z.string() }),
        response: {
          200: z.object({ pageName: z.string(), pageHost: z.string(), post: postFanView }),
        },
      },
    },
    async (request, reply) => {
      const { creatorId, postId } = request.params;
      if (!isUuid(creatorId) || !isUuid(postId)) throw notFound();
      const userId = viewerOf(request).user.id;
      const viewer = viewerFor({ user: { id: userId } });
      const page = await app.access.pageAccess(viewer, creatorId);
      if (!page.visible) throw notFound();
      const tenant = db.forCreator(creatorId);
      const loaded = await loadPage(tenant, config.currencies);
      // Only a post in the trash: one that is live is read on the page.
      const post = await boughtPost(
        {
          tenant,
          search: db.search,
          decide: (ids) => app.access.canAccessMany(viewer, creatorId, 'post', ids),
          tiers: loaded.offers.tiers,
          glass: loaded.glass,
          currencies: config.currencies,
          voterId: null,
          now: now(),
        },
        postId,
      );
      if (post === null) throw notFound();
      reply.header('cache-control', PRIVATE);
      return { pageName: loaded.page.name, pageHost: hostOf(loaded.creator.slug), post };
    },
  );

  app.get(
    '/v1/me/orders',
    {
      config: SELF,
      schema: {
        tags: ['Bibliothek'],
        summary: 'What the signed-in person paid for, newest first, with receipts and licence keys',
        querystring: cursorQuery,
        response: { 200: ordersView },
      },
    },
    async (request, reply) => {
      const userId = viewerOf(request).user.id;
      const viewer = viewerFor({ user: { id: userId } });
      const cursor = request.query.cursor === undefined ? null : decodeCursor(request.query.cursor);
      const rows = await db.orders.paidOf(userId, {
        after: cursor === null ? null : { paidAt: cursor.at, id: cursor.id },
        limit: ORDERS_PAGE + 1,
      });
      const page = rows.slice(0, ORDERS_PAGE);
      const creatorIds = [...new Set(page.map((row) => row.creatorId))];
      const perCreator = await Promise.all(
        creatorIds.map(async (creatorId) => {
          const tenant = db.forCreator(creatorId);
          const bought = page.filter((row) => row.creatorId === creatorId);
          const [info, views, refunds] = await Promise.all([
            tenant.page.findUnique({ where: { creatorId }, select: { name: true } }),
            boughtViews(app.access, db, viewer, creatorId, bought),
            refundsOfPayments(
              tenant,
              bought.map((row) => row.paymentId),
            ),
          ]);
          return [creatorId, { pageName: info?.name ?? null, views, refunds }] as const;
        }),
      );
      const byCreator = new Map(perCreator);
      const orders = page.flatMap((row) => {
        const of = byCreator.get(row.creatorId);
        if (of === undefined || of.pageName === null) return [];
        const view = of.views.get(row.id);
        const refunds = fanRefundsOf(of.refunds.get(row.paymentId));
        return [
          {
            id: row.id,
            creatorId: row.creatorId,
            pageName: of.pageName,
            kind: row.kind,
            title: view?.title ?? null,
            amount: row.amount,
            currency: row.currency,
            paidAt: row.paidAt,
            receiptNumber: row.receiptNumber,
            licenseKey: view?.licenseKey ?? null,
            refunds,
            refundedInFull: refundedInFull(refunds),
          },
        ];
      });
      const last = page.at(-1);
      reply.header('cache-control', PRIVATE);
      return {
        orders,
        next:
          rows.length > ORDERS_PAGE && last !== undefined
            ? encodeCursor({ at: last.paidAt, id: last.id })
            : null,
      };
    },
  );

  // ── Resuming audio and video ──────────────────────────────────────────

  /** The file in this post, if the viewer may play it; its length. */
  async function playable(
    viewer: Viewer,
    params: z.infer<typeof positionParams>,
  ): Promise<{ durationMs: number | null }> {
    const { creatorId, postId, mediaId } = params;
    const decision = await app.access.canAccessMedia(viewer, {
      creatorId,
      mediaId,
      variant: 'original',
    });
    if (!decision.allowed) {
      if (decision.reason === 'no_entitlement') {
        throw new ApiError(403, 'no_access', 'No access to this file');
      }
      throw notFound();
    }
    const held = await db.forCreator(creatorId).postMedia.findFirst({
      where: { postId, mediaId, post: { deletedAt: null } },
      select: { media: { select: { purpose: true, durationMs: true } } },
    });
    if (held === null) throw notFound();
    const { purpose, durationMs } = held.media;
    if (purpose !== 'audio' && purpose !== 'video') throw notFound();
    return { durationMs };
  }

  const positionOf = (positionMs: number, durationMs: number | null) => ({
    positionMs,
    resumeAtMs: resumeAt({ positionMs, durationMs }),
    durationMs,
    saveEveryMs: SAVE_POSITION_EVERY_MS,
  });

  app.get(
    '/v1/creators/:creatorId/posts/:postId/media/:mediaId/position',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Bibliothek'],
        summary: 'Where the signed-in person stopped in an audio or video of a post',
        params: positionParams,
        response: { 200: positionView },
      },
    },
    async (request, reply) => {
      const userId = viewerOf(request).user.id;
      const { durationMs } = await playable(viewerFor({ user: { id: userId } }), request.params);
      const saved = await db.forCreator(request.params.creatorId).playbackPosition.findUnique({
        where: { userId_mediaId: { userId, mediaId: request.params.mediaId } },
        select: { positionMs: true },
      });
      reply.header('cache-control', PRIVATE);
      return positionOf(saved?.positionMs ?? 0, durationMs);
    },
  );

  app.put(
    '/v1/creators/:creatorId/posts/:postId/media/:mediaId/position',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Bibliothek'],
        summary: 'Saves where the signed-in person is in an audio or video of a post',
        params: positionParams,
        body: positionBody,
        response: { 200: positionView },
      },
    },
    async (request) => {
      const userId = viewerOf(request).user.id;
      const { creatorId, postId, mediaId } = request.params;
      const { durationMs } = await playable(viewerFor({ user: { id: userId } }), request.params);
      const { positionMs } = request.body;
      const problem = positionProblem(positionMs, durationMs);
      if (problem !== null) {
        throw new ApiError(
          422,
          problem,
          problem === 'past_end' ? 'The spot lies past the end' : 'The spot is invalid',
        );
      }
      // One statement in the database (INSERT … ON CONFLICT): two saves of
      // the first spot at once leave one row (library.test.ts).
      await db.forCreator(creatorId).playbackPosition.upsert({
        where: { userId_mediaId: { userId, mediaId } },
        create: { creatorId, userId, postId, mediaId, positionMs, updatedAt: now() },
        update: { postId, positionMs, updatedAt: now() },
      });
      return positionOf(positionMs, durationMs);
    },
  );

  // ── Export of one's own data ──────────────────────────────────────────

  const exportViewOf = (row: DataExportRow, at: Date): z.infer<typeof exportView> => ({
    id: row.id,
    status: row.status,
    locale: row.locale,
    requestedAt: row.requestedAt,
    finishedAt: row.finishedAt,
    expiresAt: row.expiresAt,
    byteSize: row.byteSize,
    available: isExportAvailable(row, at),
    fileName:
      row.status === 'ready' && row.finishedAt !== null ? exportFileName(row.finishedAt) : null,
  });

  async function exportsOf(userId: string) {
    const at = now();
    const rows = await db.exports.listOf(userId, EXPORTS_LISTED);
    return {
      exports: rows.map((row) => exportViewOf(row, at)),
      keepDays: config.dataExportKeepDays,
    };
  }

  app.get(
    '/v1/me/exports',
    {
      config: SELF,
      schema: {
        tags: ['Daten'],
        summary: 'The exports of the signed-in person’s data, the newest first',
        response: { 200: exportsView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      return exportsOf(viewerOf(request).user.id);
    },
  );

  app.post(
    '/v1/me/exports',
    {
      config: SELF,
      schema: {
        tags: ['Daten'],
        summary: 'Asks for an export of one’s own data; one at a time',
        body: exportBody,
        response: { 200: exportsView, 202: exportsView },
      },
    },
    async (request, reply) => {
      const userId = viewerOf(request).user.id;
      const { created, entry } = await db.exports.request(userId, request.body.locale, now());
      if (created) {
        await db.audit({
          actor: { kind: 'user', userId },
          action: 'account.data_export_requested',
          target: { type: 'user', id: userId },
          reason: 'Datenexport angefordert',
          requestId: request.id,
        });
        try {
          await exportJobs.queue(entry.id);
        } catch (error) {
          request.log.warn({ err: error, exportId: entry.id }, 'data export left for the sweep');
        }
      }
      return reply.code(created ? 202 : 200).send(await exportsOf(userId));
    },
  );

  app.get(
    '/v1/me/exports/:exportId/download',
    {
      config: SELF,
      schema: {
        tags: ['Daten'],
        summary: 'The archive of an export, as a short signed link, while it is kept',
        params: exportParams,
      },
    },
    async (request, reply) => {
      const userId = viewerOf(request).user.id;
      const row = await db.exports.find(userId, request.params.exportId);
      if (row === null) throw notFound();
      const at = now();
      if (row.status !== 'ready' && row.status !== 'expired') {
        throw new ApiError(409, 'export_not_ready', 'The export is not ready yet');
      }
      if (!isExportAvailable(row, at) || row.finishedAt === null) {
        throw new ApiError(410, 'export_expired', 'The export was deleted');
      }
      await db.audit({
        actor: { kind: 'user', userId },
        action: 'account.data_export_downloaded',
        target: { type: 'user', id: userId },
        reason: 'Datenexport heruntergeladen',
        requestId: request.id,
      });
      const link = await storage.signDownload({
        key: exportKey(userId, row.id),
        expiresInSeconds: config.signedUrlTtlSeconds,
        contentType: 'application/zip',
        disposition: 'attachment',
        fileName: exportFileName(row.finishedAt),
        signedAt: at,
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
