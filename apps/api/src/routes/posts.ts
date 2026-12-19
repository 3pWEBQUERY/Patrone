import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import type { ApiConfig } from '@aera/config';
import {
  glassColumns,
  loadPostRules,
  notePost,
  setPollOptions,
  setPostCollections,
  setPostMedia,
  setPostRules,
  setPostTags,
  syncPrices,
  type Database,
  type TenantDb,
  type TenantModels,
} from '@aera/db';
import {
  choiceFromRules,
  isLive,
  POST_AUDIENCES,
  postAccessProblem,
  PRICE_KINDS,
  priceTemplateNameProblem,
  singleLine,
  trashCutoff,
  type PostAccessChoice,
} from '@aera/domain';
import { postOffersOf, viewerFor } from '@aera/access';
import { viewerOf } from '../auth/session.js';
import { ApiError } from '../errors.js';
import type { MediaJobs } from '../media-jobs.js';
import type { PostMailJobs } from '../post-mail-jobs.js';
import { checkSalePrices, salePrices } from '../offers.js';
import { editorOf, editorView, loadPage, notFound, showSection } from '../page-view.js';
import {
  bulkBody,
  checkAccess,
  checkPost,
  cursorQuery,
  decodeCursor,
  editorPosts,
  fanPost,
  postBody,
  postFanView,
  postPageView,
  purposeFor,
  timesOf,
  type CheckedPost,
  type SaleContext,
} from '../posts.js';

/**
 * Posts in «Mein Bereich» (PRD I-1, I-2, I-4, V-1 to V-4, V-6, E-3), and the
 * answer of a fan to a poll. The team's routes answer with the page as the
 * editor shows it.
 *
 * - Saving a post puts the posts on the page (template: addSection).
 *   Deleting moves it and its uploads to the trash; «Rückgängig» takes them
 *   out again until the retention period is over.
 * - Who may read and the price are kept with their time: a change adds new
 *   rules and prices and marks the old ones as superseded.
 * - Keywords and collections are saved with the post (I-5); a collection in
 *   the trash cannot take posts.
 * - Nothing here can be bought yet: checkout comes with Stripe (section 19).
 */

export interface PostRouteDeps {
  config: ApiConfig;
  db: Database;
  /** Moves the uploads of a deleted or restored post. */
  jobs: MediaJobs;
  /** Sends a post's e-mail to the fans once it is live (I-8). */
  postMails: PostMailJobs;
  now: () => Date;
}

const creatorParams = z.object({ creatorId: z.string() });
const postParams = z.object({ creatorId: z.string(), postId: z.string() });
const templateParams = z.object({ creatorId: z.string(), templateId: z.string() });

const created = z.object({ id: z.string(), page: editorView });

const defaultsBody = z.object({
  audience: z.enum(POST_AUDIENCES),
  tierIds: z.array(z.uuid()).max(50),
  single: z.boolean(),
  priceTemplateId: z.uuid().nullable(),
});

const templateBody = z.object({
  name: z.string().max(200),
  priceKind: z.enum(PRICE_KINDS),
  prices: salePrices,
});

const voteBody = z.object({ optionId: z.uuid() });

const TRASHED = { deletedAt: { not: null } } as const;
const ACCEPTED = ['processing', 'ready'] as const;

export const postRoutes: FastifyPluginAsyncZod<PostRouteDeps> = async (app, deps) => {
  const { config, db, jobs, postMails, now } = deps;
  const team = { auth: 'signed_in', tenancy: { kind: 'creator' } } as const;
  const conflict = (code: string, message: string) => new ApiError(409, code, message);
  const unprocessable = (code: string, message: string) => new ApiError(422, code, message);
  /**
   * Locked content stays as the moderation found it, so that lifting the lock
   * shows it as before (A-4); the team may still delete it.
   */
  const lockedByModeration = () => conflict('locked', 'Locked by the moderation');

  /** The creator's data, for its team only; anyone else finds nothing. */
  async function teamOf(request: FastifyRequest, creatorId: string): Promise<TenantDb> {
    const role = await app.access.actsFor(viewerFor(viewerOf(request)), creatorId);
    if (role === null) throw notFound();
    return db.forCreator(creatorId);
  }

  async function saleContext(tenant: TenantModels, creatorId: string): Promise<SaleContext> {
    const [creator, offers] = await Promise.all([
      tenant.creator.findUniqueOrThrow({ where: { id: creatorId }, select: { currency: true } }),
      postOffersOf(tenant),
    ]);
    return { ...offers, main: creator.currency.trim(), currencies: config.currencies };
  }

  /**
   * Uploads for a post: the creator's own, of the kind the post shows,
   * checked or being checked, and shown nowhere else.
   */
  async function checkUploads(
    tenant: TenantDb,
    post: CheckedPost,
    postId: string | null,
  ): Promise<void> {
    const ids = post.media.map((media) => media.mediaId);
    const purpose = purposeFor(post.kind);
    if (ids.length === 0 || purpose === null) return;
    const [uploads, inPosts, inProducts, inMessages, inBroadcasts] = await Promise.all([
      tenant.media.findMany({
        where: { id: { in: ids }, purpose, status: { in: [...ACCEPTED] } },
        select: { id: true },
      }),
      tenant.postMedia.findMany({
        where: { mediaId: { in: ids }, ...(postId === null ? {} : { postId: { not: postId } }) },
        select: { mediaId: true },
      }),
      tenant.productFile.findMany({ where: { mediaId: { in: ids } }, select: { mediaId: true } }),
      // An attachment's file is seen only through its message (F-73 point 6).
      tenant.messageAttachment.count({ where: { mediaId: { in: ids } } }),
      // So is that of a broadcast, for its recipients (F-93 point 1).
      tenant.broadcast.count({ where: { mediaId: { in: ids } } }),
    ]);
    if (
      uploads.length !== ids.length ||
      inPosts.length > 0 ||
      inProducts.length > 0 ||
      inMessages > 0 ||
      inBroadcasts > 0
    ) {
      throw unprocessable('media_unavailable', 'An upload is not available for this post');
    }
  }

  /**
   * The collections a post goes in: the creator's own, none in the trash,
   * and one series at most, so that a part has one place (F-47).
   */
  async function checkCollections(tenant: TenantDb, post: CheckedPost): Promise<void> {
    const ids = post.collectionIds;
    if (ids.length === 0) return;
    const found = await tenant.collection.findMany({
      where: { id: { in: [...ids] } },
      select: { id: true, kind: true },
    });
    if (found.length !== ids.length) {
      throw unprocessable('collection_unknown', 'A collection is not there');
    }
    if (found.filter((collection) => collection.kind === 'series').length > 1) {
      throw unprocessable('series_one', 'A post is in one series at most');
    }
  }

  /**
   * Writes everything of a post beside its row: who may read, the price,
   * the uploads, the answers and its e-mail. `linked` are the uploads it
   * showed before; those taken off go to the trash, and their objects move
   * once the transaction is done (the ids are returned).
   */
  async function writeContent(
    tx: TenantModels,
    creatorId: string,
    postId: string,
    post: CheckedPost,
    linked: readonly string[],
    at: Date,
  ): Promise<string[]> {
    await writeMailing(tx, creatorId, postId, post.email);
    await setPostRules(tx, creatorId, postId, post.rules, at);
    await syncPrices(tx, { creatorId, postId }, post.prices, at);
    const kept = new Set(post.media.map((media) => media.mediaId));
    const unlinked = linked.filter((id) => !kept.has(id));
    await setPostMedia(tx, creatorId, postId, post.media);
    // Uploads already in the trash stay as they are.
    const live = await tx.media.findMany({ where: { id: { in: unlinked } }, select: { id: true } });
    const removed = live.map((media) => media.id);
    if (removed.length > 0) {
      await tx.media.updateMany({ where: { id: { in: removed } }, data: { deletedAt: at } });
    }
    await setPollOptions(tx, creatorId, postId, post.pollOptions);
    await setPostTags(tx, creatorId, postId, post.tags);
    await setPostCollections(tx, creatorId, postId, post.collectionIds);
    await showSection(tx, creatorId, 'posts');
    return removed;
  }

  async function relocate(creatorId: string, mediaIds: readonly string[]): Promise<void> {
    for (const mediaId of mediaIds) await jobs.enqueue({ kind: 'relocate', creatorId, mediaId });
  }

  /**
   * The post goes out as an e-mail, or no longer does. One waiting for the
   * post to go live can be taken back; one going out or sent stays, and so
   * does one between its waves (F-93 point 3): its first fans have it.
   */
  async function writeMailing(
    tx: TenantModels,
    creatorId: string,
    postId: string,
    wanted: boolean,
  ): Promise<void> {
    if (wanted) {
      await tx.postMailing.upsert({
        where: { postId },
        create: { creatorId, postId },
        update: {},
      });
    } else {
      await tx.postMailing.deleteMany({
        where: { postId, state: 'pending', deliveries: { none: {} } },
      });
    }
  }

  /**
   * Puts a waiting e-mail of the post, and the bell's news of it (F-97), in
   * the worker's queue for the time the post goes live. A failure is only
   * logged: the worker's sweep finds both once the post is live, and the
   * post is saved either way.
   */
  async function scheduleMailing(
    request: FastifyRequest,
    tenant: TenantDb,
    postId: string,
  ): Promise<void> {
    const row = await tenant.post.findUnique({
      where: { id: postId },
      select: { status: true, publishAt: true, mailing: { select: { id: true, state: true } } },
    });
    if (row === null || row.status === 'draft') return;
    const at = row.status === 'scheduled' && row.publishAt !== null ? row.publishAt : now();
    // The bell tells of every post (F-97), with or without an e-mail.
    if (await notePost(tenant, { creatorId: tenant.creatorId, postId, at })) {
      try {
        await postMails.notice({ creatorId: tenant.creatorId, postId }, at);
      } catch (error) {
        request.log.warn({ err: error, postId }, 'news of the post left for the sweep');
      }
    }
    if (row.mailing?.state !== 'pending') return;
    try {
      await postMails.schedule({ creatorId: tenant.creatorId, mailingId: row.mailing.id }, at);
    } catch (error) {
      request.log.warn({ err: error, postId }, 'post e-mail left for the sweep');
    }
  }

  // ── Posts ────────────────────────────────────────────────────────────

  app.get(
    '/v1/creators/:creatorId/posts',
    {
      config: team,
      schema: {
        tags: ['Beiträge'],
        summary: 'More posts of the creator, after the cursor of the page before',
        params: creatorParams,
        querystring: cursorQuery,
        response: { 200: postPageView },
      },
    },
    async (request) => {
      const tenant = await teamOf(request, request.params.creatorId);
      const { cursor } = request.query;
      return editorPosts(
        tenant,
        config.currencies,
        cursor === undefined ? null : decodeCursor(cursor),
      );
    },
  );

  app.post(
    '/v1/creators/:creatorId/posts',
    {
      config: team,
      schema: {
        tags: ['Beiträge'],
        summary: 'A new post, a draft, published or scheduled; puts the posts on the page',
        params: creatorParams,
        body: postBody,
        response: { 201: created },
      },
    },
    async (request, reply) => {
      const tenant = await teamOf(request, request.params.creatorId);
      const { creatorId } = tenant;
      const at = now();
      const post = checkPost(request.body, await saleContext(tenant, creatorId), at);
      await checkUploads(tenant, post, null);
      await checkCollections(tenant, post);
      const id = await tenant.transaction(async (tx) => {
        const row = await tx.post.create({
          data: {
            creatorId,
            kind: post.kind,
            title: post.title,
            freeBody: post.freeBody,
            lockedBody: post.lockedBody,
            linkUrl: post.linkUrl,
            status: post.status,
            visibility: post.visibility,
            ...glassColumns(post.glass),
            ...timesOf(post.status, post.publishAt, null, at),
            createdAt: at,
          },
          select: { id: true },
        });
        await writeContent(tx, creatorId, row.id, post, [], at);
        return row.id;
      });
      await scheduleMailing(request, tenant, id);
      return reply.code(201).send({ id, page: await editorOf(config, db, tenant, now()) });
    },
  );

  app.put(
    '/v1/creators/:creatorId/posts/:postId',
    {
      config: team,
      schema: {
        tags: ['Beiträge'],
        summary: 'Everything of a post: content, who may read, price and state',
        params: postParams,
        body: postBody,
        response: { 200: editorView },
      },
    },
    async (request) => {
      const { creatorId, postId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const stored = await tenant.post.findUnique({
        where: { id: postId },
        select: {
          kind: true,
          publishedAt: true,
          lockedAt: true,
          pollOptions: { orderBy: { position: 'asc' }, select: { label: true } },
          _count: { select: { pollVotes: true } },
        },
      });
      if (stored === null) throw notFound();
      if (stored.lockedAt !== null) throw lockedByModeration();
      const at = now();
      const post = checkPost(request.body, await saleContext(tenant, creatorId), at);
      // Answers with votes stay as they are: changing them would drop the votes.
      const sameAnswers =
        post.kind === 'poll' &&
        post.pollOptions.length === stored.pollOptions.length &&
        post.pollOptions.every((label, index) => stored.pollOptions[index]?.label === label);
      if (stored._count.pollVotes > 0 && !sameAnswers) {
        throw conflict('poll_has_votes', 'Fans have voted: the answers stay as they are');
      }
      await checkUploads(tenant, post, postId);
      await checkCollections(tenant, post);
      const removed = await tenant.transaction(async (tx) => {
        const linked = await tx.postMedia.findMany({
          where: { postId },
          select: { mediaId: true },
        });
        if (post.kind !== stored.kind) {
          // Uploads and answers belong to the kind; they go before it changes.
          await setPostMedia(tx, creatorId, postId, []);
          await setPollOptions(tx, creatorId, postId, []);
        }
        await tx.post.update({
          where: { id: postId },
          data: {
            kind: post.kind,
            title: post.title,
            freeBody: post.freeBody,
            lockedBody: post.lockedBody,
            linkUrl: post.linkUrl,
            status: post.status,
            visibility: post.visibility,
            ...glassColumns(post.glass),
            ...timesOf(post.status, post.publishAt, stored.publishedAt, at),
            // A post the creator saves is no longer waiting for a deleted tier.
            demotedWithTierId: null,
          },
        });
        return writeContent(
          tx,
          creatorId,
          postId,
          post,
          linked.map((link) => link.mediaId),
          at,
        );
      });
      await relocate(creatorId, removed);
      await scheduleMailing(request, tenant, postId);
      return editorOf(config, db, tenant, now());
    },
  );

  app.put(
    '/v1/creators/:creatorId/posts/bulk',
    {
      config: team,
      schema: {
        tags: ['Beiträge'],
        summary: 'Who may read and the price, for several posts at once (V-6)',
        params: creatorParams,
        body: bulkBody,
        response: { 200: editorView },
      },
    },
    async (request) => {
      const tenant = await teamOf(request, request.params.creatorId);
      const { creatorId } = tenant;
      const { postIds } = request.body;
      if (new Set(postIds).size !== postIds.length) {
        throw unprocessable('posts_repeated', 'Each post once');
      }
      const posts = await tenant.post.findMany({
        where: { id: { in: postIds } },
        select: {
          id: true,
          status: true,
          publishAt: true,
          freeBody: true,
          lockedBody: true,
          lockedAt: true,
        },
      });
      if (posts.length !== postIds.length) throw notFound();
      if (posts.some((post) => post.lockedAt !== null)) throw lockedByModeration();
      const at = now();
      const context = await saleContext(tenant, creatorId);
      const before = await loadPostRules(tenant, postIds);
      // Each post is checked from the time it goes live.
      const checked = posts.map((post) => ({
        post,
        access: checkAccess(
          request.body,
          context,
          post.status === 'scheduled' && post.publishAt !== null ? post.publishAt : at,
        ),
      }));
      await tenant.transaction(async (tx) => {
        for (const { post, access } of checked) {
          const id = post.id;
          await setPostRules(tx, creatorId, id, access.rules, at);
          await syncPrices(tx, { creatorId, postId: id }, access.prices, at);
          // A post everyone read has its text above the mark and its uploads
          // open. Closed now, it is closed as a whole, as a post without the
          // mark is (template): the text moves below the mark, the uploads lock.
          const wasPublic = choiceFromRules(before.get(id) ?? []).audience === 'public';
          if (!wasPublic || access.choice.audience === 'public') continue;
          if (post.lockedBody === '' && post.freeBody !== '') {
            await tx.post.update({
              where: { id },
              data: { freeBody: '', lockedBody: post.freeBody },
            });
          }
          await tx.postMedia.updateMany({ where: { postId: id }, data: { locked: true } });
        }
      });
      return editorOf(config, db, tenant, now());
    },
  );

  app.delete(
    '/v1/creators/:creatorId/posts/:postId',
    {
      config: team,
      schema: {
        tags: ['Beiträge'],
        summary: 'Moves a post and its uploads to the trash',
        params: postParams,
        response: { 200: editorView },
      },
    },
    async (request) => {
      const { creatorId, postId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const at = now();
      const moved = await tenant.transaction(async (tx) => {
        const deleted = await tx.post.updateMany({
          where: { id: postId },
          data: { deletedAt: at },
        });
        if (deleted.count === 0) return null;
        // The uploads go with the post, with the same time: restoring the
        // post brings back exactly these.
        const links = await tx.postMedia.findMany({
          where: { postId },
          select: { mediaId: true },
        });
        const uploads = await tx.media.findMany({
          where: { id: { in: links.map((link) => link.mediaId) } },
          select: { id: true },
        });
        const live = uploads.map((media) => media.id);
        if (live.length > 0) {
          await tx.media.updateMany({ where: { id: { in: live } }, data: { deletedAt: at } });
        }
        return live;
      });
      if (moved === null) {
        const trashed = await tenant.post.findFirst({ where: { id: postId, ...TRASHED } });
        if (trashed === null) throw notFound();
      } else {
        await relocate(creatorId, moved);
      }
      return editorOf(config, db, tenant, now());
    },
  );

  app.post(
    '/v1/creators/:creatorId/posts/:postId/restore',
    {
      config: team,
      schema: {
        tags: ['Beiträge'],
        summary: 'Takes a post and its uploads out of the trash («Rückgängig»)',
        params: postParams,
        response: { 200: editorView },
      },
    },
    async (request) => {
      const { creatorId, postId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const trashed = await tenant.post.findFirst({
        where: { id: postId, ...TRASHED },
        select: { deletedAt: true },
      });
      if (trashed === null) {
        if ((await tenant.post.findUnique({ where: { id: postId } })) === null) throw notFound();
        return editorOf(config, db, tenant, now());
      }
      // Past the retention period the cron removes it; it cannot come back.
      const { deletedAt } = trashed;
      if (deletedAt === null || deletedAt < trashCutoff(now(), config.trashRetentionDays)) {
        throw notFound();
      }
      const restored = await tenant.transaction(async (tx) => {
        await tx.post.updateMany({
          where: { id: postId, ...TRASHED },
          data: { deletedAt: null },
        });
        const links = await tx.postMedia.findMany({
          where: { postId },
          select: { mediaId: true },
        });
        // Only the uploads that went with the post, and only checked ones:
        // an upload that was never checked is sent anew.
        const uploads = await tx.media.findMany({
          where: { id: { in: links.map((link) => link.mediaId) }, deletedAt, status: 'ready' },
          select: { id: true },
        });
        const ids = uploads.map((media) => media.id);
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
      await scheduleMailing(request, tenant, postId);
      return editorOf(config, db, tenant, now());
    },
  );

  // ── What a new post starts with (V-6) ──────────────────────────────────

  app.put(
    '/v1/creators/:creatorId/post-defaults',
    {
      config: team,
      schema: {
        tags: ['Beiträge'],
        summary: 'Who may read a new post and its price template, as the creator likes',
        params: creatorParams,
        body: defaultsBody,
        response: { 200: editorView },
      },
    },
    async (request) => {
      const tenant = await teamOf(request, request.params.creatorId);
      const { creatorId } = tenant;
      const body = request.body;
      const choice: PostAccessChoice = {
        audience: body.audience,
        tierIds: body.tierIds,
        single: body.single,
        later: null,
        early: null,
      };
      const at = now();
      const problem = postAccessProblem(choice, await postOffersOf(tenant), at);
      if (problem !== null) throw unprocessable(`access_${problem}`, 'The access is not valid');
      if (
        body.priceTemplateId !== null &&
        (await tenant.priceTemplate.findUnique({ where: { id: body.priceTemplateId } })) === null
      ) {
        throw unprocessable('template_unknown', 'The price template is not there');
      }
      const data = {
        audience: body.audience,
        single: body.single,
        priceTemplateId: body.priceTemplateId,
      };
      await tenant.transaction(async (tx) => {
        await tx.postDefaults.upsert({
          where: { creatorId },
          create: { creatorId, ...data },
          update: data,
        });
        await tx.postDefaultTier.deleteMany({ where: { creatorId } });
        if (body.tierIds.length > 0) {
          await tx.postDefaultTier.createMany({
            data: body.tierIds.map((tierId) => ({ creatorId, tierId })),
          });
        }
      });
      return editorOf(config, db, tenant, now());
    },
  );

  // ── Price templates (V-6) ─────────────────────────────────────────────

  async function checkTemplate(
    tenant: TenantModels,
    creatorId: string,
    body: z.infer<typeof templateBody>,
    templateId: string | null,
  ) {
    const name = singleLine(body.name);
    const problem = priceTemplateNameProblem(name);
    if (problem === 'empty') throw unprocessable('name_missing', 'Give it a name');
    if (problem !== null) throw unprocessable('name_too_long', 'The name is too long');
    const taken = await tenant.priceTemplate.findFirst({
      where: { name, ...(templateId === null ? {} : { id: { not: templateId } }) },
      select: { id: true },
    });
    if (taken !== null) throw conflict('template_name_taken', 'There is a template of this name');
    const { main } = await saleContext(tenant, creatorId);
    const prices = checkSalePrices(body.priceKind, body.prices, main, config.currencies);
    return { name, kind: body.priceKind, prices };
  }

  async function writeAmounts(
    tx: TenantModels,
    creatorId: string,
    templateId: string,
    prices: ReturnType<typeof checkSalePrices>,
  ): Promise<void> {
    await tx.priceTemplateAmount.deleteMany({ where: { templateId } });
    await tx.priceTemplateAmount.createMany({
      data: prices.map((price) => ({
        templateId,
        creatorId,
        currency: price.currency,
        amount: price.amount,
        suggestedAmount: price.suggestedAmount,
        converted: price.converted,
      })),
    });
  }

  app.post(
    '/v1/creators/:creatorId/price-templates',
    {
      config: team,
      schema: {
        tags: ['Beiträge'],
        summary: 'A saved price for posts sold on their own',
        params: creatorParams,
        body: templateBody,
        response: { 201: created },
      },
    },
    async (request, reply) => {
      const tenant = await teamOf(request, request.params.creatorId);
      const { creatorId } = tenant;
      const template = await checkTemplate(tenant, creatorId, request.body, null);
      const id = await tenant.transaction(async (tx) => {
        const row = await tx.priceTemplate.create({
          data: { creatorId, name: template.name, kind: template.kind },
          select: { id: true },
        });
        await writeAmounts(tx, creatorId, row.id, template.prices);
        return row.id;
      });
      return reply.code(201).send({ id, page: await editorOf(config, db, tenant, now()) });
    },
  );

  app.put(
    '/v1/creators/:creatorId/price-templates/:templateId',
    {
      config: team,
      schema: {
        tags: ['Beiträge'],
        summary: 'Name and prices of a price template; posts keep the prices they have',
        params: templateParams,
        body: templateBody,
        response: { 200: editorView },
      },
    },
    async (request) => {
      const { creatorId, templateId } = request.params;
      const tenant = await teamOf(request, creatorId);
      if ((await tenant.priceTemplate.findUnique({ where: { id: templateId } })) === null) {
        throw notFound();
      }
      const template = await checkTemplate(tenant, creatorId, request.body, templateId);
      await tenant.transaction(async (tx) => {
        await tx.priceTemplate.update({
          where: { id: templateId },
          data: { name: template.name, kind: template.kind },
        });
        await writeAmounts(tx, creatorId, templateId, template.prices);
      });
      return editorOf(config, db, tenant, now());
    },
  );

  app.delete(
    '/v1/creators/:creatorId/price-templates/:templateId',
    {
      config: team,
      schema: {
        tags: ['Beiträge'],
        summary: 'Removes a price template; posts keep the prices they have',
        params: templateParams,
        response: { 200: editorView },
      },
    },
    async (request) => {
      const { creatorId, templateId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const deleted = await tenant.priceTemplate.deleteMany({ where: { id: templateId } });
      if (deleted.count === 0) throw notFound();
      return editorOf(config, db, tenant, now());
    },
  );

  // ── A fan answers a poll ──────────────────────────────────────────────

  app.put(
    '/v1/creators/:creatorId/posts/:postId/vote',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Beiträge'],
        summary: 'The answer of the viewer to a poll; a later answer replaces it',
        params: postParams,
        body: voteBody,
        response: { 200: postFanView },
      },
    },
    async (request) => {
      const { creatorId, postId } = request.params;
      const viewer = viewerFor(viewerOf(request));
      const decision = await app.access.canAccess(viewer, { creatorId, type: 'post', id: postId });
      if (!decision.allowed) {
        if (decision.reason === 'no_entitlement') {
          throw new ApiError(403, 'no_access', 'No access to this post');
        }
        throw notFound();
      }
      if (viewer.kind !== 'user') throw notFound();
      const tenant = db.forCreator(creatorId);
      const at = now();
      const post = await tenant.post.findUnique({
        where: { id: postId },
        select: { kind: true, status: true, publishAt: true },
      });
      if (post === null || post.kind !== 'poll') throw notFound();
      if (!isLive(post, at)) throw conflict('poll_not_live', 'The poll is not published');
      const option = await tenant.pollOption.findFirst({
        where: { id: request.body.optionId, postId },
        select: { id: true },
      });
      if (option === null) throw unprocessable('option_unknown', 'Choose one of the answers');
      await tenant.pollVote.upsert({
        where: { postId_userId: { postId, userId: viewer.userId } },
        create: { creatorId, postId, userId: viewer.userId, optionId: option.id },
        update: { optionId: option.id },
      });
      const loaded = await loadPage(tenant, config.currencies);
      const view = await fanPost(
        {
          tenant,
          search: db.search,
          decide: (ids) => app.access.canAccessMany(viewer, creatorId, 'post', ids),
          tiers: loaded.offers.tiers,
          glass: loaded.glass,
          currencies: config.currencies,
          voterId: viewer.userId,
          now: at,
        },
        postId,
      );
      if (view === null) throw notFound();
      return view;
    },
  );
};
