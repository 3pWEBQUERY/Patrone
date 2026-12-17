import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import type { ApiConfig } from '@aera/config';
import {
  deleteFaqEntry,
  glassColumns,
  isUuid,
  moveFaqEntry,
  saveFaqEntry,
  runningFollowOf,
  runningMembershipOf,
  saveSectionLayout,
  seatsTaken,
  type Database,
  type TenantDb,
} from '@aera/db';
import {
  aboutTooLong,
  areaOf,
  AREAS,
  chooseArea,
  cityTooLong,
  DEFAULT_PAGE_COLOR,
  FAQ_ANSWER_MAX_LENGTH,
  FAQ_MAX_ENTRIES,
  FAQ_QUESTION_MAX_LENGTH,
  faqEntryProblem,
  FIXED_SECTION,
  isLikelyBot,
  isSectionOpen,
  normalizeAbout,
  normalizeColor,
  normalizeFaqAnswer,
  normalizeFaqQuestion,
  PAGE_FONTS,
  PAGE_MODES,
  PAGE_SECTIONS,
  pageNameProblem,
  POST_VIEWS_PER_REPORT,
  SEARCH_MAX_LENGTH,
  searchTerms,
  seoDescriptionTooLong,
  seoTitleTooLong,
  singleLine,
  TAG_MAX_LENGTH,
  tagKey,
  taglineTooLong,
  tipSetAmounts,
  type AreaChoices,
} from '@aera/domain';
import { viewerFor, type PreviewAs } from '@aera/access';
import type { Limiter } from '../auth/limiter.js';
import { contentViewerOf } from '../auth/purchase-key.js';
import { digest } from '../auth/tokens.js';
import { viewerOf } from '../auth/session.js';
import { ApiError } from '../errors.js';
import {
  editorOf,
  editorView,
  fanViewOf,
  figuresOf,
  loadPage,
  notFound,
  publicView,
  TIP_SET_IDS,
  type LoadedPage,
} from '../page-view.js';
import {
  checkGlass,
  cursorQuery,
  decodeFanCursor,
  fanCollections,
  fanPost,
  fanPosts,
  fanPostsView,
  seenPosts,
  glassSettingsBody,
  postFanView,
  type FanContext,
  type FanFilter,
} from '../posts.js';

/**
 * The page of a creator (PRD S-1, S-3, MB-1, MB-2, MB-7, V-5) as «Mein
 * Bereich» edits it, and as fans see it.
 *
 * - The team edits name, description, «Über mich», colour and pictures, and
 *   moves, hides and adds sections. Hiding a section switches its area off
 *   and keeps its content; adding one switches it on (template).
 * - Anyone asks for a page by its address and gets what fans may see. A
 *   draft is there for its team only (S-1); a live page for everyone. The
 *   team sees it as a guest or as a member of one tier (template: «Ansehen
 *   als»), through the one access check.
 *
 * - Fans narrow the posts by words, a keyword or a collection (I-5).
 *
 * The age of the creator plays no part here: only the inbox is closed under
 * 18, and the inbox is not a section of the page.
 */

export interface PageRouteDeps {
  config: ApiConfig;
  db: Database;
  /** Holds the views one IP address reports per hour (F-72). */
  limiter: Limiter;
  now: () => Date;
}

const creatorParams = z.object({ creatorId: z.string() });
const addressParams = z.object({ address: z.string().max(100) });
/** «Ansehen als»: `guest`, or the id of a tier; without it, as the viewer is. */
const asQuery = z.object({ as: z.string().max(100).optional() });
/** Words to search for, a keyword, a collection; each narrows the posts further. */
const filterQuery = z.object({
  q: z.string().max(SEARCH_MAX_LENGTH).optional(),
  tag: z
    .string()
    .max(TAG_MAX_LENGTH * 4)
    .optional(),
  collection: z.uuid().optional(),
});

const pageBody = z
  .object({
    name: z.string().max(200),
    tagline: z.string().max(1000),
    about: z.string().max(5000),
    accentColor: z.string().max(20),
    avatarId: z.uuid().nullable(),
    coverId: z.uuid().nullable(),
    /** The logo in place of the name (F-38); null removes it. */
    logoId: z.uuid().nullable(),
    /** «Klar» or «Elegant» (F-38). */
    font: z.enum(PAGE_FONTS),
    /** «Hell», «Dunkel» or «Wie das Gerät» (F-38). */
    mode: z.enum(PAGE_MODES),
    /** For search engines (S-6); empty for the page's name and description. */
    seoTitle: z.string().max(1000),
    seoDescription: z.string().max(1000),
    /** Shown in the discovery feed once live (F-29); false opts out. */
    discoverable: z.boolean(),
    /** The place on the card of the feed; empty for none. */
    city: z.string().max(1000),
    /** «Erstellt mit Aera» in the foot (S-7); hiding it needs the Pro plan (F-12). */
    madeWith: z.boolean(),
    /** The number of members in the head of the page (F-91 point 1). */
    showMemberCount: z.boolean(),
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, { message: 'Change at least one field' });

const sectionsBody = z.object({
  sections: z.array(z.enum(PAGE_SECTIONS)).min(1).max(PAGE_SECTIONS.length),
  /**
   * Sections of `sections` that fans do not see (F-91 point 4). Left out,
   * the ones hidden so far stay hidden.
   */
  hidden: z.array(z.enum(PAGE_SECTIONS)).max(PAGE_SECTIONS.length).optional(),
});

const tipsBody = z.object({ tipSet: z.enum(TIP_SET_IDS) });

/** A question of the FAQ (F-05); the limits are checked after normalizing. */
const faqBody = z.object({
  question: z.string().max(FAQ_QUESTION_MAX_LENGTH * 4),
  answer: z.string().max(FAQ_ANSWER_MAX_LENGTH * 4),
});
const faqParams = z.object({ creatorId: z.string(), entryId: z.uuid() });
const faqMoveBody = z.object({ delta: z.union([z.literal(-1), z.literal(1)]) });

const unprocessable = (code: string, message: string) => new ApiError(422, code, message);

const HOUR_SECONDS = 60 * 60;

export const pageRoutes: FastifyPluginAsyncZod<PageRouteDeps> = async (app, deps) => {
  const { config, db, now } = deps;
  const team = { auth: 'signed_in', tenancy: { kind: 'creator' } } as const;

  /** The creator's data, for its team only; anyone else finds nothing. */
  async function teamOf(request: FastifyRequest, creatorId: string): Promise<TenantDb> {
    const role = await app.access.actsFor(viewerFor(viewerOf(request)), creatorId);
    if (role === null) throw notFound();
    return db.forCreator(creatorId);
  }

  // ── The page in «Mein Bereich» ─────────────────────────────────────────

  app.get(
    '/v1/creators/:creatorId/page',
    {
      config: team,
      schema: {
        tags: ['Seite'],
        summary: 'The page of the creator as «Mein Bereich» edits it',
        params: creatorParams,
        response: { 200: editorView },
      },
    },
    async (request) => {
      const tenant = await teamOf(request, request.params.creatorId);
      return editorOf(config, db, tenant, now());
    },
  );

  app.patch(
    '/v1/creators/:creatorId/page',
    {
      config: team,
      schema: {
        tags: ['Seite'],
        summary:
          'Name, description, «Über mich», colour, font, light or dark, pictures and logo, search engine texts, the feed listing, «Erstellt mit Aera» or the number of members of the page',
        params: creatorParams,
        body: pageBody,
        response: { 200: editorView },
      },
    },
    async (request) => {
      const tenant = await teamOf(request, request.params.creatorId);
      const { creatorId } = tenant;
      const body = request.body;
      const pageData: {
        name?: string;
        tagline?: string;
        about?: string;
        avatarId?: string | null;
        coverId?: string | null;
        logoId?: string | null;
        seoTitle?: string;
        seoDescription?: string;
        discoverable?: boolean;
        city?: string;
        madeWith?: boolean;
        showMemberCount?: boolean;
      } = {};

      if (body.name !== undefined) {
        const name = singleLine(body.name);
        const problem = pageNameProblem(name);
        if (problem !== null) throw unprocessable(`name_${problem}`, 'The name is not valid');
        pageData.name = name;
      }
      if (body.tagline !== undefined) {
        if (taglineTooLong(body.tagline)) {
          throw unprocessable('tagline_too_long', 'The description is too long');
        }
        pageData.tagline = singleLine(body.tagline);
      }
      if (body.about !== undefined) {
        if (aboutTooLong(body.about)) throw unprocessable('about_too_long', 'The text is too long');
        pageData.about = normalizeAbout(body.about);
      }
      if (body.seoTitle !== undefined) {
        if (seoTitleTooLong(body.seoTitle)) {
          throw unprocessable('seo_title_too_long', 'The title is too long');
        }
        pageData.seoTitle = singleLine(body.seoTitle);
      }
      if (body.seoDescription !== undefined) {
        if (seoDescriptionTooLong(body.seoDescription)) {
          throw unprocessable('seo_description_too_long', 'The description is too long');
        }
        pageData.seoDescription = singleLine(body.seoDescription);
      }
      if (body.city !== undefined) {
        if (cityTooLong(body.city)) throw unprocessable('city_too_long', 'The place is too long');
        pageData.city = singleLine(body.city);
      }
      if (body.discoverable !== undefined) pageData.discoverable = body.discoverable;
      if (body.showMemberCount !== undefined) pageData.showMemberCount = body.showMemberCount;
      if (body.madeWith !== undefined) {
        if (!body.madeWith) {
          const { plan } = await tenant.creator.findUniqueOrThrow({
            where: { id: creatorId },
            select: { plan: true },
          });
          if (plan !== 'pro') {
            throw new ApiError(409, 'pro_required', 'Only the Pro plan hides «Erstellt mit Aera»');
          }
        }
        pageData.madeWith = body.madeWith;
      }
      let color: string | undefined;
      if (body.accentColor !== undefined) {
        const normalized = normalizeColor(body.accentColor);
        if (normalized === null) throw unprocessable('color_invalid', 'Choose a colour');
        color = normalized;
      }
      const pictureFields = { avatar: 'avatarId', cover: 'coverId', logo: 'logoId' } as const;
      for (const [purpose, id] of [
        ['avatar', body.avatarId],
        ['cover', body.coverId],
        ['logo', body.logoId],
      ] as const) {
        if (id === undefined) continue;
        if (id !== null) {
          // Only the creator's own pictures, made for this purpose and not refused.
          const media = await tenant.media.findUnique({
            where: { id },
            select: { purpose: true, status: true },
          });
          if (
            media === null ||
            media.purpose !== purpose ||
            !(media.status === 'processing' || media.status === 'ready')
          ) {
            throw unprocessable('picture_unavailable', `The ${purpose} picture is not available`);
          }
        }
        pageData[pictureFields[purpose]] = id;
      }

      await tenant.transaction(async (tx) => {
        if (Object.keys(pageData).length > 0) {
          await tx.page.update({ where: { creatorId }, data: pageData });
        }
        const look = {
          ...(color === undefined ? {} : { accentColor: color }),
          ...(body.font === undefined ? {} : { font: body.font }),
          ...(body.mode === undefined ? {} : { mode: body.mode }),
        };
        if (Object.keys(look).length > 0) {
          await tx.theme.upsert({
            where: { creatorId },
            create: { creatorId, accentColor: DEFAULT_PAGE_COLOR, ...look },
            update: look,
          });
        }
      });
      return editorOf(config, db, tenant, now());
    },
  );

  app.put(
    '/v1/creators/:creatorId/page/sections',
    {
      config: team,
      schema: {
        tags: ['Seite'],
        summary:
          'The sections on the page, in their order, and those hidden from fans; the others are off the page',
        params: creatorParams,
        body: sectionsBody,
        response: { 200: editorView },
      },
    },
    async (request) => {
      const tenant = await teamOf(request, request.params.creatorId);
      const shown = request.body.sections;
      if (new Set(shown).size !== shown.length) {
        throw unprocessable('sections_repeated', 'Each section can be on the page once');
      }
      if (!shown.includes(FIXED_SECTION)) {
        throw unprocessable('about_required', '«Über mich» stays on the page');
      }
      const hidden = request.body.hidden;
      if (hidden !== undefined && hidden.some((section) => !shown.includes(section))) {
        throw unprocessable('hidden_not_shown', 'Only a section on the page can be hidden');
      }
      if (hidden !== undefined && new Set(hidden).size !== hidden.length) {
        throw unprocessable('sections_repeated', 'Each section can be hidden once');
      }
      const closed = shown.find((section) => !isSectionOpen(section));
      if (closed !== undefined) {
        throw unprocessable('section_unavailable', `The section ${closed} cannot be added yet`);
      }

      const loaded = await loadPage(tenant, config.currencies);
      let choices: AreaChoices = loaded.choices;
      for (const section of PAGE_SECTIONS) {
        const area = areaOf(section);
        if (area === null || !isSectionOpen(section)) continue;
        choices = chooseArea(loaded.creator.types, choices, area, shown.includes(section), {
          minor: false,
        });
      }
      await saveSectionLayout(tenant, {
        shown,
        areasOn: AREAS.filter((area) => choices[area] === true),
        areasOff: AREAS.filter((area) => choices[area] === false),
        ...(hidden === undefined ? {} : { hidden }),
      });
      return editorOf(config, db, tenant, now());
    },
  );

  app.put(
    '/v1/creators/:creatorId/page/tips',
    {
      config: team,
      schema: {
        tags: ['Seite'],
        summary: 'The tip amounts fans choose from (one of the sets of the template)',
        params: creatorParams,
        body: tipsBody,
        response: { 200: editorView },
      },
    },
    async (request) => {
      const tenant = await teamOf(request, request.params.creatorId);
      const { creatorId } = tenant;
      // Tips are in the main currency until F-40 is answered.
      const { currency } = await tenant.creator.findUniqueOrThrow({
        where: { id: creatorId },
        select: { currency: true },
      });
      const code = currency.trim();
      const amounts = tipSetAmounts(request.body.tipSet, code);
      await tenant.tipSettings.upsert({
        where: { creatorId },
        create: { creatorId, currency: code, amounts },
        update: { currency: code, amounts },
      });
      return editorOf(config, db, tenant, now());
    },
  );

  // ── The FAQ (S-3, F-05) ──────────────────────────────────────────────

  /** A question and its answer as typed: checked and normalized, or a 422. */
  function faqEntryOf(body: z.infer<typeof faqBody>): { question: string; answer: string } {
    const problem = faqEntryProblem(body.question, body.answer);
    if (problem !== null) throw unprocessable(`faq_${problem}`, 'The question is not complete');
    return {
      question: normalizeFaqQuestion(body.question),
      answer: normalizeFaqAnswer(body.answer),
    };
  }

  app.post(
    '/v1/creators/:creatorId/page/faq',
    {
      config: team,
      schema: {
        tags: ['Seite'],
        summary: 'Adds a question with its answer at the end of the FAQ',
        params: creatorParams,
        body: faqBody,
        response: { 201: z.object({ id: z.string(), page: editorView }) },
      },
    },
    async (request, reply) => {
      const tenant = await teamOf(request, request.params.creatorId);
      const entry = faqEntryOf(request.body);
      const saved = await saveFaqEntry(tenant, { id: null, ...entry });
      if (saved.kind === 'full') {
        throw unprocessable('faq_full', `The FAQ holds up to ${FAQ_MAX_ENTRIES} questions`);
      }
      if (saved.kind !== 'saved') throw notFound();
      reply.code(201);
      return { id: saved.id, page: await editorOf(config, db, tenant, now()) };
    },
  );

  app.put(
    '/v1/creators/:creatorId/page/faq/:entryId',
    {
      config: team,
      schema: {
        tags: ['Seite'],
        summary: 'Changes a question of the FAQ or its answer',
        params: faqParams,
        body: faqBody,
        response: { 200: editorView },
      },
    },
    async (request) => {
      const tenant = await teamOf(request, request.params.creatorId);
      const entry = faqEntryOf(request.body);
      const saved = await saveFaqEntry(tenant, { id: request.params.entryId, ...entry });
      if (saved.kind !== 'saved') throw notFound();
      return editorOf(config, db, tenant, now());
    },
  );

  app.post(
    '/v1/creators/:creatorId/page/faq/:entryId/move',
    {
      config: team,
      schema: {
        tags: ['Seite'],
        summary: 'Moves a question of the FAQ one place up or down',
        params: faqParams,
        body: faqMoveBody,
        response: { 200: editorView },
      },
    },
    async (request) => {
      const tenant = await teamOf(request, request.params.creatorId);
      const moved = await moveFaqEntry(tenant, request.params.entryId, request.body.delta);
      if (!moved) throw notFound();
      return editorOf(config, db, tenant, now());
    },
  );

  app.delete(
    '/v1/creators/:creatorId/page/faq/:entryId',
    {
      config: team,
      schema: {
        tags: ['Seite'],
        summary: 'Removes a question from the FAQ',
        params: faqParams,
        response: { 200: editorView },
      },
    },
    async (request) => {
      const tenant = await teamOf(request, request.params.creatorId);
      if (!(await deleteFaqEntry(tenant, request.params.entryId))) throw notFound();
      return editorOf(config, db, tenant, now());
    },
  );

  app.put(
    '/v1/creators/:creatorId/page/glass',
    {
      config: team,
      schema: {
        tags: ['Seite'],
        summary: 'The frosted glass of the page: strength, details and text (M-7)',
        params: creatorParams,
        body: glassSettingsBody,
        response: { 200: editorView },
      },
    },
    async (request) => {
      const tenant = await teamOf(request, request.params.creatorId);
      const glass = checkGlass(request.body);
      await tenant.page.update({
        where: { creatorId: tenant.creatorId },
        data: glassColumns(glass),
      });
      return editorOf(config, db, tenant, now());
    },
  );

  // ── The page as fans see it ─────────────────────────────────────────────

  /**
   * The page at an address for this viewer, as the access check says: a live
   * page for anyone, a draft or a locked page for its team only (S-1, A-4);
   * anyone else finds nothing.
   */
  async function pageAt(request: FastifyRequest, address: string) {
    const found = await db.pages.publicationAt(address.toLowerCase());
    if (found === null) throw notFound();
    const seen = await app.access.pageAccess(viewerFor(request.viewer), found.creatorId);
    if (!seen.visible) throw notFound();
    const tenant = db.forCreator(found.creatorId);
    return {
      tenant,
      team: seen.role !== null,
      closing: seen.closing,
      loaded: await loadPage(tenant, config.currencies),
    };
  }

  /** Who the posts are shown to: the viewer, or the team's preview. */
  function fanContext(
    request: FastifyRequest,
    { tenant, team, loaded }: { tenant: TenantDb; team: boolean; loaded: LoadedPage },
    as: string | undefined,
  ): FanContext {
    // A guest's browser sees what it bought with its purchase key (F-55).
    const viewer = contentViewerOf(request);
    let preview: PreviewAs | null = null;
    // «Ansehen als» is the team's; a fan of a live page sees it as they are.
    if (as !== undefined && !team) throw notFound();
    if (as === 'guest') preview = { kind: 'guest' };
    else if (as !== undefined) {
      if (!loaded.offers.tiers.some((tier) => tier.id === as)) {
        throw unprocessable('preview_unknown', 'Choose a guest or one of the tiers');
      }
      preview = { kind: 'member', tierId: as };
    }
    const { creatorId } = tenant;
    return {
      tenant,
      search: db.search,
      decide:
        preview === null
          ? (ids) => app.access.canAccessMany(viewer, creatorId, 'post', ids)
          : (ids) => app.access.previewMany(viewer, preview, creatorId, 'post', ids),
      tiers: loaded.offers.tiers,
      glass: loaded.glass,
      currencies: config.currencies,
      voterId: preview === null && viewer.kind === 'user' ? viewer.userId : null,
      now: now(),
    };
  }

  app.get(
    '/v1/pages/:address',
    {
      config: { auth: 'public', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Seite'],
        summary: 'A page by its address, as fans see it; a draft for its team only',
        params: addressParams,
        querystring: asQuery,
        response: { 200: publicView },
      },
    },
    async (request, reply) => {
      const found = await pageAt(request, request.params.address);
      const { tenant, loaded } = found;
      const { as } = request.query;
      const context = fanContext(request, found, as);
      const limited = loaded.offers.tiers.filter((tier) => tier.seatLimit !== null);
      // Whether the viewer can join with their TWINT mandate; not in «Ansehen als».
      const payer =
        as === undefined && loaded.sections.includes('membership')
          ? (request.viewer?.user.id ?? null)
          : null;
      const follower = as === undefined ? (request.viewer?.user.id ?? null) : null;
      const [posts, collections, taken, mine, mandate, follow, figures] = await Promise.all([
        fanPosts(context, null),
        fanCollections(tenant, context.now),
        seatsTaken(
          tenant,
          limited.map((tier) => tier.id),
        ),
        // «Ansehen als» shows the page as someone else sees it.
        as === undefined
          ? runningMembershipOf(tenant, {
              userId: request.viewer?.user.id ?? null,
              claimHash: request.purchaseClaim,
            })
          : null,
        payer === null ? null : db.memberships.mandateOf(payer, 'twint'),
        follower === null ? null : runningFollowOf(tenant, follower),
        figuresOf(config, db, tenant, loaded, context.now),
      ]);
      reply.header('cache-control', 'private, no-store');
      return fanViewOf(
        tenant.creatorId,
        loaded,
        posts,
        collections,
        config.checkout.tipMessageMaxLength,
        {
          seatsTaken: taken,
          mine,
          twintMandate: mandate !== null,
          following: follow !== null,
          closing: found.closing,
        },
        config.currencies,
        figures,
      );
    },
  );

  app.get(
    '/v1/pages/:address/posts',
    {
      config: { auth: 'public', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Seite'],
        summary: 'Posts of a page, found by words, a keyword or a collection, page by page',
        params: addressParams,
        querystring: asQuery.extend(cursorQuery.shape).extend(filterQuery.shape),
        response: { 200: fanPostsView },
      },
    },
    async (request, reply) => {
      const { cursor, as, q, tag, collection } = request.query;
      const found = await pageAt(request, request.params.address);
      const { tenant } = found;
      const after = cursor === undefined ? null : decodeFanCursor(cursor);
      const chosen =
        collection === undefined
          ? null
          : await tenant.collection.findUnique({
              where: { id: collection },
              select: { kind: true },
            });
      if (collection !== undefined && chosen === null) throw notFound();
      const key = tag === undefined ? '' : tagKey(tag);
      const filter: FanFilter = {
        terms: q === undefined ? [] : searchTerms(q),
        tagKey: key === '' ? null : key,
        collectionId: collection ?? null,
        inOrder: chosen?.kind === 'series',
      };
      reply.header('cache-control', 'private, no-store');
      // Words without a letter or digit find nothing.
      if (q !== undefined && filter.terms.length === 0 && q.trim() !== '') {
        return { posts: [], next: null };
      }
      return fanPosts(fanContext(request, found, as), after, filter);
    },
  );

  app.get(
    '/v1/pages/:address/posts/:postId',
    {
      config: { auth: 'public', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Seite'],
        summary: 'One live post of a page as this viewer sees it, e.g. once they bought it',
        params: addressParams.extend({ postId: z.string() }),
        response: { 200: postFanView },
      },
    },
    async (request, reply) => {
      const { address, postId } = request.params;
      if (!isUuid(postId)) throw notFound();
      const found = await pageAt(request, address);
      const post = await fanPost(fanContext(request, found, undefined), postId);
      if (post === null) throw notFound();
      reply.header('cache-control', 'private, no-store');
      return post;
    },
  );

  app.post(
    '/v1/pages/:address/views',
    {
      config: { auth: 'public', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Seite'],
        summary: 'Counts the posts a visitor of the page was shown (F-72, V-8)',
        params: addressParams,
        body: z.object({
          posts: z
            .array(
              z.object({
                id: z.uuid(),
                /** Whether the card showed the preview when it was shown. */
                preview: z.boolean(),
              }),
            )
            .min(1)
            .max(POST_VIEWS_PER_REPORT),
        }),
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      const found = await pageAt(request, request.params.address);
      // The team and programs are not counted; the answer is the same for all,
      // so it tells nobody whether they were.
      if (!found.team && !isLikelyBot(request.headers['user-agent'])) {
        // A preview shown before a purchase is reported once the post is open:
        // the card says what it showed. A view counts as whole only when the
        // access check opens the post now, so nobody makes a preview whole.
        const shown = new Map<string, boolean>();
        for (const post of request.body.posts) {
          shown.set(post.id, (shown.get(post.id) ?? false) || post.preview);
        }
        const ids = [...shown.keys()];
        const allowed = await viewsWithinLimit(request, ids.length);
        if (allowed > 0) {
          const context = fanContext(request, found, undefined);
          const seen = await seenPosts(context, ids.slice(0, allowed));
          await db.postViews.record(
            found.tenant.creatorId,
            seen.map((view) => ({
              postId: view.postId,
              preview: view.preview || shown.get(view.postId) === true,
            })),
            context.now,
          );
        }
      }
      return reply.code(204).send(null);
    },
  );

  /**
   * How many of `count` views this IP address may still report this hour.
   * The address only names the limit's counter, as a digest, for an hour;
   * the views themselves are counted without it. When the limit cannot be
   * counted, nothing is.
   */
  async function viewsWithinLimit(request: FastifyRequest, count: number): Promise<number> {
    const key = `post-views:${digest(request.ip)}`;
    try {
      const hits = await Promise.all(
        Array.from({ length: count }, () =>
          deps.limiter.hit(key, config.postViews.perIpPerHour, HOUR_SECONDS),
        ),
      );
      return hits.filter((hit) => hit.allowed).length;
    } catch (error) {
      request.log.warn({ err: error }, 'The limit of post views could not be counted');
      return 0;
    }
  }
};
