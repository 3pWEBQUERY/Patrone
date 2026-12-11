import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import type { ApiConfig } from '@aera/config';
import { glassColumns, saveSectionLayout, type Database, type TenantDb } from '@aera/db';
import {
  aboutTooLong,
  areaOf,
  AREAS,
  chooseArea,
  FIXED_SECTION,
  isSectionOpen,
  normalizeAbout,
  normalizeColor,
  PAGE_SECTIONS,
  pageNameProblem,
  singleLine,
  taglineTooLong,
  tipSetAmounts,
  type AreaChoices,
} from '@aera/domain';
import { viewerFor, type PreviewAs } from '../access/access-control.js';
import { viewerOf } from '../auth/session.js';
import { ApiError } from '../errors.js';
import {
  editorOf,
  editorView,
  fanViewOf,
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
  fanPosts,
  fanPostsView,
  glassSettingsBody,
  type FanContext,
} from '../posts.js';

/**
 * The page of a creator (PRD S-1, S-3, MB-1, MB-2, MB-7, V-5) as «Mein
 * Bereich» edits it, and as fans see it.
 *
 * - The team edits name, description, «Über mich», colour and pictures, and
 *   moves, hides and adds sections. Hiding a section switches its area off
 *   and keeps its content; adding one switches it on (template).
 * - Anyone asks for a page by its address and gets what fans may see. A
 *   draft is there for its team only (S-1); until publishing exists
 *   (section 11) every page is a draft. The team sees it as a guest or as a
 *   member of one tier (template: «Ansehen als»), through the one access
 *   check.
 *
 * The age of the creator plays no part here: only the inbox is closed under
 * 18, and the inbox is not a section of the page.
 */

export interface PageRouteDeps {
  config: ApiConfig;
  db: Database;
  now: () => Date;
}

const creatorParams = z.object({ creatorId: z.string() });
const addressParams = z.object({ address: z.string().max(100) });
/** «Ansehen als»: `guest`, or the id of a tier; without it, as the viewer is. */
const asQuery = z.object({ as: z.string().max(100).optional() });

const pageBody = z
  .object({
    name: z.string().max(200),
    tagline: z.string().max(1000),
    about: z.string().max(5000),
    accentColor: z.string().max(20),
    avatarId: z.uuid().nullable(),
    coverId: z.uuid().nullable(),
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, { message: 'Change at least one field' });

const sectionsBody = z.object({
  sections: z.array(z.enum(PAGE_SECTIONS)).min(1).max(PAGE_SECTIONS.length),
});

const tipsBody = z.object({ tipSet: z.enum(TIP_SET_IDS) });

const unprocessable = (code: string, message: string) => new ApiError(422, code, message);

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
      return editorOf(config, db, tenant);
    },
  );

  app.patch(
    '/v1/creators/:creatorId/page',
    {
      config: team,
      schema: {
        tags: ['Seite'],
        summary: 'Name, description, «Über mich», colour or pictures of the page',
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
      let color: string | undefined;
      if (body.accentColor !== undefined) {
        const normalized = normalizeColor(body.accentColor);
        if (normalized === null) throw unprocessable('color_invalid', 'Choose a colour');
        color = normalized;
      }
      for (const [purpose, id] of [
        ['avatar', body.avatarId],
        ['cover', body.coverId],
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
        pageData[purpose === 'avatar' ? 'avatarId' : 'coverId'] = id;
      }

      await tenant.transaction(async (tx) => {
        if (Object.keys(pageData).length > 0) {
          await tx.page.update({ where: { creatorId }, data: pageData });
        }
        if (color !== undefined) {
          await tx.theme.upsert({
            where: { creatorId },
            create: { creatorId, accentColor: color },
            update: { accentColor: color },
          });
        }
      });
      return editorOf(config, db, tenant);
    },
  );

  app.put(
    '/v1/creators/:creatorId/page/sections',
    {
      config: team,
      schema: {
        tags: ['Seite'],
        summary: 'The sections on the page, in their order; the others are hidden',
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
      });
      return editorOf(config, db, tenant);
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
      return editorOf(config, db, tenant);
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
      return editorOf(config, db, tenant);
    },
  );

  // ── The page as fans see it ─────────────────────────────────────────────

  /**
   * The page at an address for this viewer: its team only while it is a
   * draft (until section 11 every page is one); anyone else finds nothing.
   */
  async function pageAt(request: FastifyRequest, address: string) {
    const creatorId = await db.pages.creatorAt(address.toLowerCase());
    if (creatorId === null) throw notFound();
    const role = await app.access.actsFor(viewerFor(request.viewer), creatorId);
    if (role === null) throw notFound();
    const tenant = db.forCreator(creatorId);
    return { tenant, loaded: await loadPage(tenant, config.currencies) };
  }

  /** Who the posts are shown to: the viewer, or the team's preview. */
  function fanContext(
    request: FastifyRequest,
    tenant: TenantDb,
    loaded: LoadedPage,
    as: string | undefined,
  ): FanContext {
    const viewer = viewerFor(request.viewer);
    let preview: PreviewAs | null = null;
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
      const { tenant, loaded } = await pageAt(request, request.params.address);
      const posts = await fanPosts(fanContext(request, tenant, loaded, request.query.as), null);
      reply.header('cache-control', 'private, no-store');
      return fanViewOf(tenant.creatorId, loaded, posts);
    },
  );

  app.get(
    '/v1/pages/:address/posts',
    {
      config: { auth: 'public', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Seite'],
        summary: 'More posts of a page, after the cursor of the page before',
        params: addressParams,
        querystring: asQuery.extend(cursorQuery.shape),
        response: { 200: fanPostsView },
      },
    },
    async (request, reply) => {
      const { cursor, as } = request.query;
      const { tenant, loaded } = await pageAt(request, request.params.address);
      const after = cursor === undefined ? null : decodeFanCursor(cursor);
      const posts = await fanPosts(fanContext(request, tenant, loaded, as), after);
      reply.header('cache-control', 'private, no-store');
      return posts;
    },
  );
};
