import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import type { ApiConfig } from '@aera/config';
import {
  DbRuleViolation,
  demotePostsWithoutReaders,
  endFollowsOfTier,
  liveAndTrashed,
  openTierClosureOf,
  readerTiersOf,
  restoreDemotedPosts,
  resumeFollowsOfTier,
  syncPrices,
  tierHeld,
  translateDbError,
  type Database,
  type TenantDb,
  type TenantModels,
} from '@aera/db';
import { tipSetAmounts, tipSetOf, TIP_SETS, trashCutoff } from '@aera/domain';
import { viewerFor } from '@aera/access';
import { viewerOf } from '../auth/session.js';
import { ApiError } from '../errors.js';
import type { MediaJobs } from '../media-jobs.js';
import type { PaymentJobs } from '../payment-jobs.js';
import { checkProduct, checkTier, productBody, tierBody } from '../offers.js';
import { editorOf, editorView, notFound, showSection } from '../page-view.js';

/**
 * Tiers, products and the main currency in «Mein Bereich» (PRD E-1, E-2,
 * E-4, E-6, E-7, V-7, F-10). Every route answers with the page as the
 * editor shows it.
 *
 * - Saving a tier or product puts its section on the page (template:
 *   addSection). Deleting moves it to the trash, and «Rückgängig» takes it
 *   out again until the retention period is over.
 * - Template rule: when a deleted tier leaves posts without readers, they
 *   become drafts again; restoring the tier publishes them again.
 * - A paid tier with members (F-63) leaves the page at once, but its
 *   members keep it until their paid period ends: the worker cancels them
 *   and tells them, and the posts become drafts only once the last ended.
 *   «Rückgängig» brings it back, and the memberships renew again.
 * - A changed price never touches what a buyer paid: it gets a new row and
 *   the old one is superseded (V-7).
 * - Nothing here can be bought yet: checkout comes with Stripe (section 19).
 */

export interface OfferRouteDeps {
  config: ApiConfig;
  db: Database;
  /** Moves the files of a deleted or restored product. */
  jobs: MediaJobs;
  /** Hands a tier deleted with members, or brought back, to the worker (F-63). */
  paymentJobs: Pick<PaymentJobs, 'queueTierClosure'>;
  now: () => Date;
}

const creatorParams = z.object({ creatorId: z.string() });
const tierParams = z.object({ creatorId: z.string(), tierId: z.string() });
const productParams = z.object({ creatorId: z.string(), productId: z.string() });
const currencyBody = z.object({ currency: z.string().max(3) });

const created = z.object({ id: z.string(), page: editorView });
/**
 * For the toast of the template: «… Mitglieder-Beiträge sind wieder
 * Entwurf.», or how many memberships end with their period (F-63).
 */
const tierDeleted = z.object({
  page: editorView,
  demotedPosts: z.number().int(),
  endingMemberships: z.number().int(),
});

const TRASHED = { deletedAt: { not: null } } as const;
const ACCEPTED = ['processing', 'ready'] as const;

export const offerRoutes: FastifyPluginAsyncZod<OfferRouteDeps> = async (app, deps) => {
  const { config, db, jobs, paymentJobs, now } = deps;
  const team = { auth: 'signed_in', tenancy: { kind: 'creator' } } as const;
  const conflict = (code: string, message: string) => new ApiError(409, code, message);
  const unprocessable = (code: string, message: string) => new ApiError(422, code, message);

  /** The creator's data, for its team only; anyone else finds nothing. */
  async function teamOf(request: FastifyRequest, creatorId: string): Promise<TenantDb> {
    const role = await app.access.actsFor(viewerFor(viewerOf(request)), creatorId);
    if (role === null) throw notFound();
    return db.forCreator(creatorId);
  }

  async function mainCurrency(tenant: TenantModels, creatorId: string): Promise<string> {
    const creator = await tenant.creator.findUniqueOrThrow({
      where: { id: creatorId },
      select: { currency: true },
    });
    return creator.currency.trim();
  }

  /** Files for a product: the creator's own, checked or being checked, used nowhere else. */
  async function checkFiles(
    tenant: TenantDb,
    fileIds: readonly string[],
    productId: string | null,
  ): Promise<void> {
    if (fileIds.length === 0) return;
    const [files, used, inMessages, inBroadcasts] = await Promise.all([
      tenant.media.findMany({
        where: { id: { in: [...fileIds] }, purpose: 'file', status: { in: [...ACCEPTED] } },
        select: { id: true },
      }),
      tenant.productFile.findMany({
        where: {
          mediaId: { in: [...fileIds] },
          ...(productId === null ? {} : { productId: { not: productId } }),
        },
        select: { mediaId: true },
      }),
      // An attachment's file is seen only through its message (F-73 point 6).
      tenant.messageAttachment.count({ where: { mediaId: { in: [...fileIds] } } }),
      // So is that of a broadcast, for its recipients (F-93 point 1).
      tenant.broadcast.count({ where: { mediaId: { in: [...fileIds] } } }),
    ]);
    if (files.length !== fileIds.length || used.length > 0 || inMessages > 0 || inBroadcasts > 0) {
      throw unprocessable('file_unavailable', 'A file is not available for this product');
    }
  }

  /**
   * A picture for a product (F-91, Bild 3): the creator's own upload made as
   * a product picture, checked or being checked, on no other product (one
   * in the trash included: «Rückgängig» brings it back with its picture).
   */
  async function checkImage(
    tenant: TenantDb,
    imageId: string | null,
    productId: string | null,
  ): Promise<void> {
    if (imageId === null) return;
    const [picture, used] = await Promise.all([
      tenant.media.findUnique({ where: { id: imageId }, select: { purpose: true, status: true } }),
      liveAndTrashed((trash) =>
        tenant.product.findMany({
          where: {
            imageId,
            ...trash,
            ...(productId === null ? {} : { id: { not: productId } }),
          },
          select: { id: true },
        }),
      ),
    ]);
    if (
      picture === null ||
      picture.purpose !== 'product_image' ||
      !(ACCEPTED as readonly string[]).includes(picture.status) ||
      used.length > 0
    ) {
      throw unprocessable('image_unavailable', 'The picture is not available for this product');
    }
  }

  /**
   * Links exactly these files, in this order, and the licence keys. Files
   * taken off go to the trash; their objects move once the transaction is
   * done (the ids are returned).
   */
  async function writeProductContent(
    tx: TenantModels,
    creatorId: string,
    productId: string,
    fileIds: readonly string[],
    licenseKeys: readonly string[],
    at: Date,
  ): Promise<string[]> {
    const linked = await tx.productFile.findMany({
      where: { productId },
      select: { mediaId: true },
    });
    const unlinked = linked.map((link) => link.mediaId).filter((id) => !fileIds.includes(id));
    await tx.productFile.deleteMany({ where: { productId } });
    // Files already in the trash stay as they are.
    const live = await tx.media.findMany({ where: { id: { in: unlinked } }, select: { id: true } });
    const removed = live.map((file) => file.id);
    if (removed.length > 0) {
      await tx.media.updateMany({ where: { id: { in: removed } }, data: { deletedAt: at } });
    }
    if (fileIds.length > 0) {
      await tx.productFile.createMany({
        data: fileIds.map((mediaId, index) => ({
          creatorId,
          productId,
          mediaId,
          position: index + 1,
          createdAt: at,
        })),
      });
    }
    // Keys stay as they are; only free ones taken off go and new ones come.
    // A key an order holds is sold or reserved (section 19): the list of the
    // team leaves it out, and it stays.
    const keys = await tx.licenseKey.findMany({
      where: { productId },
      select: { value: true, orderId: true },
    });
    const stored = new Set(keys.map((key) => key.value));
    const wanted = new Set(licenseKeys);
    const gone = keys
      .filter((key) => key.orderId === null && !wanted.has(key.value))
      .map((key) => key.value);
    if (gone.length > 0) {
      await tx.licenseKey.deleteMany({ where: { productId, orderId: null, value: { in: gone } } });
    }
    const fresh = licenseKeys.filter((value) => !stored.has(value));
    if (fresh.length > 0) {
      await tx.licenseKey.createMany({
        data: fresh.map((value) => ({ creatorId, productId, value, createdAt: at })),
      });
    }
    return removed;
  }

  async function relocate(creatorId: string, mediaIds: readonly string[]): Promise<void> {
    for (const mediaId of mediaIds) await jobs.enqueue({ kind: 'relocate', creatorId, mediaId });
  }

  // ── Main currency ────────────────────────────────────────────────────

  app.put(
    '/v1/creators/:creatorId/currency',
    {
      config: team,
      schema: {
        tags: ['Angebote'],
        summary: 'The main currency: prices are typed in it, the others suggested (F-10)',
        params: creatorParams,
        body: currencyBody,
        response: { 200: editorView },
      },
    },
    async (request) => {
      const tenant = await teamOf(request, request.params.creatorId);
      const { creatorId } = tenant;
      const code = request.body.currency.toUpperCase();
      if (!config.currencies.includes(code)) {
        throw unprocessable('currency_unknown', `Prices in ${code} are not offered`);
      }
      // The onboarding offers its first tier in CHF, as the template does;
      // the main currency is chosen in «Mein Bereich», once it is done.
      const onboarding = await tenant.creatorOnboarding.findUnique({
        where: { creatorId },
        select: { completedAt: true },
      });
      if (onboarding !== null && onboarding.completedAt === null) {
        throw conflict('onboarding_open', 'Finish the onboarding first');
      }
      await tenant.transaction(async (tx) => {
        await tx.creator.update({ where: { id: creatorId }, data: { currency: code } });
        // Tips are in the main currency (F-40): the same set, in the new one.
        const tips = await tx.tipSettings.findUnique({
          where: { creatorId },
          select: { amounts: true, currency: true },
        });
        if (tips !== null) {
          const set = tipSetOf(tips.amounts, tips.currency.trim()) ?? TIP_SETS[0].id;
          await tx.tipSettings.update({
            where: { creatorId },
            data: { currency: code, amounts: tipSetAmounts(set, code) },
          });
        }
      });
      return editorOf(config, db, tenant, now());
    },
  );

  // ── Tiers ────────────────────────────────────────────────────────────

  app.post(
    '/v1/creators/:creatorId/tiers',
    {
      config: team,
      schema: {
        tags: ['Angebote'],
        summary: 'A new membership tier; puts the membership on the page',
        params: creatorParams,
        body: tierBody,
        response: { 201: created },
      },
    },
    async (request, reply) => {
      const tenant = await teamOf(request, request.params.creatorId);
      const { creatorId } = tenant;
      const kind = request.body.kind ?? 'paid';
      const main = await mainCurrency(tenant, creatorId);
      const tier = checkTier(request.body, kind, main, config.currencies);
      if (kind === 'free' && (await tenant.tier.count({ where: { kind: 'free' } })) > 0) {
        throw conflict('free_tier_exists', 'There is a free tier already');
      }
      const at = now();
      const id = await tenant.transaction(async (tx) => {
        const position = await tx.tier.count();
        const row = await tx.tier.create({
          data: {
            creatorId,
            kind,
            name: tier.name,
            benefits: tier.benefits,
            seatLimit: tier.seatLimit,
            position,
            createdAt: at,
          },
          select: { id: true },
        });
        await syncPrices(tx, { creatorId, tierId: row.id }, tier.prices, at);
        await showSection(tx, creatorId, 'membership');
        return row.id;
      });
      return reply.code(201).send({ id, page: await editorOf(config, db, tenant, now()) });
    },
  );

  app.put(
    '/v1/creators/:creatorId/tiers/:tierId',
    {
      config: team,
      schema: {
        tags: ['Angebote'],
        summary: 'Name, benefits, member limit and prices of a tier',
        params: tierParams,
        body: tierBody,
        response: { 200: editorView },
      },
    },
    async (request) => {
      const { creatorId, tierId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const stored = await tenant.tier.findUnique({
        where: { id: tierId },
        select: { kind: true },
      });
      if (stored === null) throw notFound();
      if (request.body.kind !== undefined && request.body.kind !== stored.kind) {
        throw unprocessable('tier_kind_fixed', 'A tier stays free or paid');
      }
      const main = await mainCurrency(tenant, creatorId);
      const tier = checkTier(request.body, stored.kind, main, config.currencies);
      const at = now();
      await tenant.transaction(async (tx) => {
        await tx.tier.update({
          where: { id: tierId },
          data: { name: tier.name, benefits: tier.benefits, seatLimit: tier.seatLimit },
        });
        await syncPrices(tx, { creatorId, tierId }, tier.prices, at);
        await showSection(tx, creatorId, 'membership');
      });
      return editorOf(config, db, tenant, now());
    },
  );

  /**
   * Hands a tier closure to the worker at once. Should the queue be out of
   * reach, the worker's run of `tier_closures` finds it within minutes; the
   * request does not fail for it.
   */
  async function queueTierClosure(request: FastifyRequest, creatorId: string, closureId: string) {
    try {
      await paymentJobs.queueTierClosure(creatorId, closureId);
    } catch (error) {
      request.log.error({ err: error, creatorId, closureId }, 'tier closure not queued');
    }
  }

  /**
   * Deletes a tier nobody holds: to the trash, its followers leave with a
   * free tier (F-41), and posts nobody can read any more become drafts.
   * Null when it was in the trash already; `held` when somebody came to
   * hold it in between.
   */
  async function trashTier(
    tenant: TenantDb,
    tierId: string,
  ): Promise<{ readonly demoted: string[] } | 'held' | null> {
    return tenant
      .transaction(async (tx) => {
        const at = now();
        const deleted = await tx.tier.updateMany({
          where: { id: tierId },
          data: { deletedAt: at },
        });
        if (deleted.count === 0) return null;
        // Its followers leave with the free tier; «Rückgängig» brings them back (F-41).
        await endFollowsOfTier(tx, tierId, at);
        // Template: posts for members turn back into drafts when the last
        // tier that opens them goes; restoring the tier publishes them again.
        return { demoted: await demotePostsWithoutReaders(tx, tierId, await readerTiersOf(tx)) };
      })
      .catch((error: unknown) => {
        // A member or a checkout came in between: the tier closes instead (F-63).
        const refused = translateDbError(error);
        if (refused instanceof DbRuleViolation && refused.rule === 'tierHasMembers') {
          return 'held' as const;
        }
        throw error;
      });
  }

  app.delete(
    '/v1/creators/:creatorId/tiers/:tierId',
    {
      config: team,
      schema: {
        tags: ['Angebote'],
        summary: 'Moves a tier to the trash; with members, they end with their paid period (F-63)',
        params: tierParams,
        response: { 200: tierDeleted },
      },
    },
    async (request) => {
      const { creatorId, tierId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const answer = async (demoted: number, ending: number) => ({
        page: await editorOf(config, db, tenant, now()),
        demotedPosts: demoted,
        endingMemberships: ending,
      });
      const tier = await tenant.tier.findUnique({ where: { id: tierId }, select: { kind: true } });
      if (tier === null) {
        // Already in the trash: nothing to do.
        const trashed = await tenant.tier.findFirst({ where: { id: tierId, ...TRASHED } });
        if (trashed === null) throw notFound();
        return answer(0, 0);
      }
      if (tier.kind === 'free' || !(await tierHeld(tenant, tierId))) {
        const trashed = await trashTier(tenant, tierId);
        if (trashed === null) return answer(0, 0);
        if (trashed !== 'held') return answer(trashed.demoted.length, 0);
      }
      // Members hold it: it closes (F-63).
      const started = await db.tierClosures.start(creatorId, tierId, {
        at: now(),
        actor: { kind: 'user', userId: viewerOf(request).user.id },
        requestId: request.id,
      });
      if (started.kind === 'not_found') {
        // Deleted by another request in between.
        if ((await tenant.tier.findFirst({ where: { id: tierId, ...TRASHED } })) === null) {
          throw notFound();
        }
        return answer(0, 0);
      }
      await queueTierClosure(request, creatorId, started.closure.id);
      const ending = await tenant.subscription.count({
        where: { tierId, status: { in: ['active', 'past_due', 'paused'] } },
      });
      return answer(0, ending);
    },
  );

  app.post(
    '/v1/creators/:creatorId/tiers/:tierId/restore',
    {
      config: team,
      schema: {
        tags: ['Angebote'],
        summary: 'Takes a tier out of the trash («Rückgängig»); its memberships renew again (F-63)',
        params: tierParams,
        response: { 200: editorView },
      },
    },
    async (request) => {
      const { creatorId, tierId } = request.params;
      const tenant = await teamOf(request, creatorId);
      // Deleted with members (F-63): the closure is withdrawn with it, also past the
      // retention period, as its members still hold it.
      if ((await openTierClosureOf(tenant, tierId)) !== null) {
        const withdrawn = await db.tierClosures.withdraw(creatorId, tierId, {
          at: now(),
          actor: { kind: 'user', userId: viewerOf(request).user.id },
          requestId: request.id,
        });
        if (withdrawn.kind === 'withdrawn') {
          await queueTierClosure(request, creatorId, withdrawn.closure.id);
        }
        return editorOf(config, db, tenant, now());
      }
      const trashed = await tenant.tier.findFirst({
        where: { id: tierId, ...TRASHED },
        select: { kind: true, deletedAt: true },
      });
      if (trashed === null) {
        if ((await tenant.tier.findUnique({ where: { id: tierId } })) === null) throw notFound();
        return editorOf(config, db, tenant, now());
      }
      // Past the retention period the cron removes it; it cannot come back.
      const { deletedAt } = trashed;
      if (deletedAt === null || deletedAt < trashCutoff(now(), config.trashRetentionDays)) {
        throw notFound();
      }
      if (trashed.kind === 'free' && (await tenant.tier.count({ where: { kind: 'free' } })) > 0) {
        throw conflict('free_tier_exists', 'There is a free tier already');
      }
      await tenant.transaction(async (tx) => {
        await tx.tier.updateMany({
          where: { id: tierId, ...TRASHED },
          data: { deletedAt: null },
        });
        await restoreDemotedPosts(tx, tierId, now());
        if (trashed.kind === 'free') {
          await resumeFollowsOfTier(tx, creatorId, { tierId, deletedAt, now: now() });
        }
      });
      return editorOf(config, db, tenant, now());
    },
  );

  // ── Products ─────────────────────────────────────────────────────────

  app.post(
    '/v1/creators/:creatorId/products',
    {
      config: team,
      schema: {
        tags: ['Angebote'],
        summary: 'A new product; puts the shop on the page',
        params: creatorParams,
        body: productBody,
        response: { 201: created },
      },
    },
    async (request, reply) => {
      const tenant = await teamOf(request, request.params.creatorId);
      const { creatorId } = tenant;
      const main = await mainCurrency(tenant, creatorId);
      const product = checkProduct(request.body, main, config.currencies);
      await checkFiles(tenant, product.fileIds, null);
      await checkImage(tenant, product.imageId, null);
      const at = now();
      const id = await tenant.transaction(async (tx) => {
        const row = await tx.product.create({
          data: {
            creatorId,
            name: product.name,
            description: product.description,
            imageId: product.imageId,
            createdAt: at,
          },
          select: { id: true },
        });
        await syncPrices(tx, { creatorId, productId: row.id }, product.prices, at);
        await writeProductContent(tx, creatorId, row.id, product.fileIds, product.licenseKeys, at);
        await showSection(tx, creatorId, 'shop');
        return row.id;
      });
      return reply.code(201).send({ id, page: await editorOf(config, db, tenant, now()) });
    },
  );

  app.put(
    '/v1/creators/:creatorId/products/:productId',
    {
      config: team,
      schema: {
        tags: ['Angebote'],
        summary: 'Name, description, price, files and licence keys of a product',
        params: productParams,
        body: productBody,
        response: { 200: editorView },
      },
    },
    async (request) => {
      const { creatorId, productId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const stored = await tenant.product.findUnique({
        where: { id: productId },
        select: { lockedAt: true },
      });
      if (stored === null) throw notFound();
      // Stays as the moderation found it (A-4); deleting it stays possible.
      if (stored.lockedAt !== null) throw conflict('locked', 'Locked by the moderation');
      const main = await mainCurrency(tenant, creatorId);
      const product = checkProduct(request.body, main, config.currencies);
      await checkFiles(tenant, product.fileIds, productId);
      await checkImage(tenant, product.imageId, productId);
      const at = now();
      const removed = await tenant.transaction(async (tx) => {
        const before = await tx.product.findUniqueOrThrow({
          where: { id: productId },
          select: { imageId: true },
        });
        await tx.product.update({
          where: { id: productId },
          data: { name: product.name, description: product.description, imageId: product.imageId },
        });
        // A picture taken off or replaced goes to the trash, as a file does.
        const oldPicture =
          before.imageId !== null && before.imageId !== product.imageId
            ? await tx.media.findMany({ where: { id: before.imageId }, select: { id: true } })
            : [];
        if (oldPicture.length > 0) {
          await tx.media.updateMany({
            where: { id: { in: oldPicture.map((media) => media.id) } },
            data: { deletedAt: at },
          });
        }
        await syncPrices(tx, { creatorId, productId }, product.prices, at);
        const gone = await writeProductContent(
          tx,
          creatorId,
          productId,
          product.fileIds,
          product.licenseKeys,
          at,
        );
        await showSection(tx, creatorId, 'shop');
        return [...gone, ...oldPicture.map((media) => media.id)];
      });
      await relocate(creatorId, removed);
      return editorOf(config, db, tenant, now());
    },
  );

  app.delete(
    '/v1/creators/:creatorId/products/:productId',
    {
      config: team,
      schema: {
        tags: ['Angebote'],
        summary: 'Moves a product and its files to the trash',
        params: productParams,
        response: { 200: editorView },
      },
    },
    async (request) => {
      const { creatorId, productId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const at = now();
      const moved = await tenant.transaction(async (tx) => {
        const deleted = await tx.product.updateMany({
          where: { id: productId },
          data: { deletedAt: at },
        });
        if (deleted.count === 0) return null;
        // The files and the picture go with the product, with the same
        // time: restoring the product brings back exactly these.
        const [links, gone] = await Promise.all([
          tx.productFile.findMany({ where: { productId }, select: { mediaId: true } }),
          tx.product.findFirstOrThrow({
            where: { id: productId, ...TRASHED },
            select: { imageId: true },
          }),
        ]);
        const ids = [
          ...links.map((link) => link.mediaId),
          ...(gone.imageId === null ? [] : [gone.imageId]),
        ];
        const files = await tx.media.findMany({ where: { id: { in: ids } }, select: { id: true } });
        const live = files.map((file) => file.id);
        if (live.length > 0) {
          await tx.media.updateMany({ where: { id: { in: live } }, data: { deletedAt: at } });
        }
        return live;
      });
      if (moved === null) {
        const trashed = await tenant.product.findFirst({ where: { id: productId, ...TRASHED } });
        if (trashed === null) throw notFound();
      } else {
        await relocate(creatorId, moved);
      }
      return editorOf(config, db, tenant, now());
    },
  );

  app.post(
    '/v1/creators/:creatorId/products/:productId/restore',
    {
      config: team,
      schema: {
        tags: ['Angebote'],
        summary: 'Takes a product and its files out of the trash («Rückgängig»)',
        params: productParams,
        response: { 200: editorView },
      },
    },
    async (request) => {
      const { creatorId, productId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const trashed = await tenant.product.findFirst({
        where: { id: productId, ...TRASHED },
        select: { deletedAt: true },
      });
      if (trashed === null) {
        if ((await tenant.product.findUnique({ where: { id: productId } })) === null) {
          throw notFound();
        }
        return editorOf(config, db, tenant, now());
      }
      // Past the retention period the cron removes it; it cannot come back.
      const { deletedAt } = trashed;
      if (deletedAt === null || deletedAt < trashCutoff(now(), config.trashRetentionDays)) {
        throw notFound();
      }
      const restored = await tenant.transaction(async (tx) => {
        await tx.product.updateMany({
          where: { id: productId, ...TRASHED },
          data: { deletedAt: null },
        });
        const [links, back] = await Promise.all([
          tx.productFile.findMany({ where: { productId }, select: { mediaId: true } }),
          tx.product.findUniqueOrThrow({ where: { id: productId }, select: { imageId: true } }),
        ]);
        // Only the files and the picture that went with the product, and
        // only checked ones: an upload that was never checked is sent anew.
        const files = await tx.media.findMany({
          where: {
            id: {
              in: [
                ...links.map((link) => link.mediaId),
                ...(back.imageId === null ? [] : [back.imageId]),
              ],
            },
            deletedAt,
            status: 'ready',
          },
          select: { id: true },
        });
        const ids = files.map((file) => file.id);
        if (ids.length > 0) {
          // Naming deletedAt reaches rows in the trash (packages/db, tenant.ts).
          await tx.media.updateMany({
            where: { id: { in: ids }, deletedAt },
            data: { deletedAt: null },
          });
        }
        return ids;
      });
      await relocate(creatorId, restored);
      return editorOf(config, db, tenant, now());
    },
  );
};
