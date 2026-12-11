import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import type { ApiConfig } from '@aera/config';
import { readSectionOrder, saveSectionLayout, type Database, type TenantDb } from '@aera/db';
import {
  aboutTooLong,
  areaOf,
  areaChoices,
  AREAS,
  areasOn,
  chooseArea,
  CREATOR_TYPES,
  DEFAULT_PAGE_COLOR,
  FIXED_SECTION,
  isSectionOpen,
  isVisibleForFans,
  normalizeAbout,
  normalizeColor,
  ONBOARDING_CURRENCY,
  PAGE_SECTIONS,
  pageNameProblem,
  sectionsOn,
  singleLine,
  taglineTooLong,
  TIP_SETS,
  tipSet,
  type AreaChoices,
  type TipSetId,
} from '@aera/domain';
import { viewerFor } from '../access/access-control.js';
import { viewerOf } from '../auth/session.js';
import { ApiError } from '../errors.js';

/**
 * The page of a creator (PRD S-1, S-3, MB-1, MB-2, MB-7, V-5) as «Mein
 * Bereich» edits it, and as fans see it.
 *
 * - The team edits name, description, «Über mich», colour and pictures, and
 *   moves, hides and adds sections. Hiding a section switches its area off
 *   and keeps its content; adding one switches it on (template).
 * - Anyone asks for a page by its address and gets what fans may see. A
 *   draft is there for its team only (S-1); until publishing exists
 *   (section 11) every page is a draft.
 *
 * The age of the creator plays no part here: only the inbox is closed under
 * 18, and the inbox is not a section of the page.
 */

export interface PageRouteDeps {
  config: ApiConfig;
  db: Database;
}

const mediaRef = z.object({
  id: z.string(),
  status: z.enum(['awaiting_upload', 'processing', 'ready', 'rejected']),
});

const priceView = z.object({ amount: z.number().int(), currency: z.string() });

const tierView = z.object({
  id: z.string(),
  name: z.string(),
  /** The monthly price in force in the onboarding currency; null if there is none. */
  price: priceView.nullable(),
});

const TIP_SET_IDS = TIP_SETS.map((set) => set.id) as [TipSetId, ...TipSetId[]];

const tipsView = z.object({
  amounts: z.array(z.number().int()),
  currency: z.string(),
  /** The set of the template the amounts match, if any. */
  tipSet: z.enum(TIP_SET_IDS).nullable(),
});

const editorView = z.object({
  creatorId: z.string(),
  address: z.string(),
  /** Until section 11 every page is a draft only its team sees. */
  status: z.enum(['draft']),
  name: z.string(),
  tagline: z.string(),
  about: z.string(),
  accentColor: z.string(),
  avatar: mediaRef.nullable(),
  cover: mediaRef.nullable(),
  types: z.array(z.enum(CREATOR_TYPES)),
  /** The sections on the page, in their order. */
  sections: z.array(z.enum(PAGE_SECTIONS)),
  tiers: z.array(tierView),
  tips: tipsView,
  settings: z.object({
    /** Pages live at <address>.<domain>. */
    domain: z.string(),
    /** Largest profile or cover picture the upload accepts, in bytes. */
    pictureMaxBytes: z.number().int(),
  }),
});

type EditorView = z.infer<typeof editorView>;

/** A section as fans see it: only sections with something to show. */
const fanSection = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('about'), text: z.string() }),
  z.object({
    kind: z.literal('membership'),
    tiers: z.array(tierView.extend({ price: priceView })),
  }),
  z.object({ kind: z.literal('tips'), amounts: z.array(z.number().int()), currency: z.string() }),
]);

const publicView = z.object({
  creatorId: z.string(),
  address: z.string(),
  status: z.enum(['draft']),
  name: z.string(),
  tagline: z.string(),
  accentColor: z.string(),
  /** Pictures only once checked; fans never see one that is still processed. */
  avatar: z.object({ id: z.string() }).nullable(),
  cover: z.object({ id: z.string() }).nullable(),
  types: z.array(z.enum(CREATOR_TYPES)),
  sections: z.array(fanSection),
});

type PublicView = z.infer<typeof publicView>;
type FanSection = z.infer<typeof fanSection>;

const creatorParams = z.object({ creatorId: z.string() });
const addressParams = z.object({ address: z.string().max(100) });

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

const notFound = () => new ApiError(404, 'not_found', 'Not found');
const unprocessable = (code: string, message: string) => new ApiError(422, code, message);

export const pageRoutes: FastifyPluginAsyncZod<PageRouteDeps> = async (app, deps) => {
  const { config, db } = deps;
  const team = { auth: 'signed_in', tenancy: { kind: 'creator' } } as const;

  /** The creator's data, for its team only; anyone else finds nothing. */
  async function teamOf(request: FastifyRequest, creatorId: string): Promise<TenantDb> {
    const role = await app.access.actsFor(viewerFor(viewerOf(request)), creatorId);
    if (role === null) throw notFound();
    return db.forCreator(creatorId);
  }

  const picture = (
    media: {
      id: string;
      status: z.infer<typeof mediaRef>['status'];
      deletedAt: Date | null;
    } | null,
  ) => (media === null || media.deletedAt !== null ? null : { id: media.id, status: media.status });

  function editor(tenant: TenantDb, loaded: Loaded): EditorView {
    const { creator, page } = loaded;
    return {
      creatorId: tenant.creatorId,
      address: creator.slug,
      status: 'draft',
      name: page.name,
      tagline: page.tagline,
      about: page.about,
      accentColor: loaded.accentColor,
      avatar: picture(page.avatar),
      cover: picture(page.cover),
      types: creator.types,
      sections: loaded.sections,
      tiers: loaded.tiers,
      tips: loaded.tips,
      settings: { domain: config.domain, pictureMaxBytes: config.media.imageMaxBytes },
    };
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
      return editor(tenant, await loadPage(tenant));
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
      return editor(tenant, await loadPage(tenant));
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

      const loaded = await loadPage(tenant);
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
      return editor(tenant, await loadPage(tenant));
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
      const amounts = [...tipSet(request.body.tipSet).amounts];
      await tenant.tipSettings.upsert({
        where: { creatorId },
        create: { creatorId, currency: ONBOARDING_CURRENCY, amounts },
        update: { currency: ONBOARDING_CURRENCY, amounts },
      });
      return editor(tenant, await loadPage(tenant));
    },
  );

  // ── The page as fans see it ─────────────────────────────────────────────

  app.get(
    '/v1/pages/:address',
    {
      config: { auth: 'public', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Seite'],
        summary: 'A page by its address, as fans see it; a draft for its team only',
        params: addressParams,
        response: { 200: publicView },
      },
    },
    async (request, reply) => {
      const creatorId = await db.pages.creatorAt(request.params.address.toLowerCase());
      if (creatorId === null) throw notFound();
      // Every page is a draft until publishing exists (section 11): only its
      // team sees it, everyone else finds nothing.
      const role = await app.access.actsFor(viewerFor(request.viewer), creatorId);
      if (role === null) throw notFound();
      const tenant = db.forCreator(creatorId);
      const loaded = await loadPage(tenant);
      reply.header('cache-control', 'private, no-store');
      return fanView(tenant.creatorId, loaded);
    },
  );
};

/** Everything the editor and the fan view are made of. */
async function loadPage(tenant: TenantDb) {
  const { creatorId } = tenant;
  const [creator, page, theme, tiers, tips, order] = await Promise.all([
    tenant.creator.findUniqueOrThrow({
      where: { id: creatorId },
      select: { slug: true, types: true, areasOn: true, areasOff: true },
    }),
    tenant.page.findUnique({
      where: { creatorId },
      select: {
        name: true,
        tagline: true,
        about: true,
        avatar: { select: { id: true, status: true, deletedAt: true } },
        cover: { select: { id: true, status: true, deletedAt: true } },
      },
    }),
    tenant.theme.findUnique({ where: { creatorId }, select: { accentColor: true } }),
    tenant.tier.findMany({
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      select: {
        id: true,
        name: true,
        prices: {
          where: { supersededAt: null, currency: ONBOARDING_CURRENCY, interval: 'month' },
          select: { amount: true, currency: true },
        },
      },
    }),
    tenant.tipSettings.findUnique({
      where: { creatorId },
      select: { amounts: true, currency: true },
    }),
    readSectionOrder(tenant),
  ]);
  if (page === null) throw notFound();
  const choices = areaChoices(creator.areasOn, creator.areasOff);
  return {
    creator,
    page,
    accentColor: theme?.accentColor ?? DEFAULT_PAGE_COLOR,
    choices,
    sections: sectionsOn(order, areasOn(creator.types, choices, { minor: false })),
    tiers: tiers.map((tier) => {
      const [price] = tier.prices;
      return {
        id: tier.id,
        name: tier.name,
        price:
          price === undefined ? null : { amount: price.amount, currency: price.currency.trim() },
      };
    }),
    tips: tipsOf(tips),
  };
}

type Loaded = Awaited<ReturnType<typeof loadPage>>;

function fanView(creatorId: string, loaded: Loaded): PublicView {
  const { creator, page } = loaded;
  // Fans see a tier only with a price to pay.
  const tiers = loaded.tiers.flatMap((tier) =>
    tier.price === null ? [] : [{ id: tier.id, name: tier.name, price: tier.price }],
  );
  const content = { about: page.about, tiers: tiers.length, posts: 0, products: 0 };
  const sections = loaded.sections
    .filter((section) => isVisibleForFans(section, content))
    .flatMap((section): FanSection[] => {
      switch (section) {
        case 'about':
          return [{ kind: 'about', text: page.about }];
        case 'membership':
          return [{ kind: 'membership', tiers }];
        case 'tips':
          return [{ kind: 'tips', amounts: loaded.tips.amounts, currency: loaded.tips.currency }];
        default:
          return [];
      }
    });
  const ready = (media: { id: string; status: string; deletedAt: Date | null } | null) =>
    media === null || media.deletedAt !== null || media.status !== 'ready'
      ? null
      : { id: media.id };
  return {
    creatorId,
    address: creator.slug,
    status: 'draft',
    name: page.name,
    tagline: page.tagline,
    accentColor: loaded.accentColor,
    avatar: ready(page.avatar),
    cover: ready(page.cover),
    types: creator.types,
    sections,
  };
}

/** The tip amounts of the creator; the template's first set until one is chosen. */
function tipsOf(stored: { amounts: number[]; currency: string } | null): z.infer<typeof tipsView> {
  const amounts = stored?.amounts ?? [...TIP_SETS[0].amounts];
  const currency = stored?.currency.trim() ?? ONBOARDING_CURRENCY;
  const set = TIP_SETS.find(
    (entry) =>
      currency === ONBOARDING_CURRENCY &&
      entry.amounts.length === amounts.length &&
      entry.amounts.every((value, index) => value === amounts[index]),
  );
  return { amounts, currency, tipSet: set?.id ?? null };
}
