import { z } from 'zod';
import type { ApiConfig } from '@aera/config';
import { readSectionOrder, type Database, type TenantDb } from '@aera/db';
import {
  areaChoices,
  areasOn,
  CREATOR_TYPES,
  DEFAULT_PAGE_COLOR,
  isVisibleForFans,
  PAGE_SECTIONS,
  sectionsOn,
  TIP_SETS,
  tipSetAmounts,
  tipSetOf,
  type TipSetId,
} from '@aera/domain';
import { ApiError } from './errors.js';
import {
  fanOffers,
  loadOffers,
  productEditView,
  productFanView,
  ratesFor,
  ratesView,
  tierEditView,
  tierFanView,
} from './offers.js';

/**
 * The page of a creator as «Mein Bereich» edits it and as fans see it. The
 * routes of the page (routes/page.ts) and of the offers (routes/offers.ts)
 * answer with these views.
 */

const mediaRef = z.object({
  id: z.string(),
  status: z.enum(['awaiting_upload', 'processing', 'ready', 'rejected']),
});

export const TIP_SET_IDS = TIP_SETS.map((set) => set.id) as [TipSetId, ...TipSetId[]];

const tipsView = z.object({
  amounts: z.array(z.number().int()),
  currency: z.string(),
  /** The set of the template the amounts match, if any. */
  tipSet: z.enum(TIP_SET_IDS).nullable(),
});

export const editorView = z.object({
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
  /** The main currency: prices are typed in it, the others are suggested (F-10). */
  currency: z.string(),
  tiers: z.array(tierEditView),
  products: z.array(productEditView),
  tips: tipsView,
  /** The latest reference rates for the conversion suggestion; null before the first. */
  rates: ratesView,
  settings: z.object({
    /** Pages live at <address>.<domain>. */
    domain: z.string(),
    /** Largest profile or cover picture the upload accepts, in bytes. */
    pictureMaxBytes: z.number().int(),
    /** Largest file of a product, in bytes. */
    fileMaxBytes: z.number().int(),
    /** The currencies the platform takes, the first is the default. */
    currencies: z.array(z.string()),
  }),
});

export type EditorView = z.infer<typeof editorView>;

/** A section as fans see it: only sections with something to show. */
const fanSection = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('about'), text: z.string() }),
  z.object({ kind: z.literal('membership'), tiers: z.array(tierFanView) }),
  z.object({ kind: z.literal('shop'), products: z.array(productFanView) }),
  z.object({ kind: z.literal('tips'), amounts: z.array(z.number().int()), currency: z.string() }),
]);

export const publicView = z.object({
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
  /** The creator's main currency; fans may pick another the creator has prices in. */
  currency: z.string(),
  sections: z.array(fanSection),
});

type PublicView = z.infer<typeof publicView>;
type FanSection = z.infer<typeof fanSection>;

export const notFound = () => new ApiError(404, 'not_found', 'Not found');

/** Everything the editor and the fan view are made of. */
export async function loadPage(tenant: TenantDb, currencies: readonly string[]) {
  const { creatorId } = tenant;
  const [creator, page, theme, offers, tips, order] = await Promise.all([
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
    loadOffers(tenant, currencies),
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
    offers,
    tips: tipsOf(tips, offers.currency),
  };
}

export type LoadedPage = Awaited<ReturnType<typeof loadPage>>;

const picture = (
  media: {
    id: string;
    status: z.infer<typeof mediaRef>['status'];
    deletedAt: Date | null;
  } | null,
) => (media === null || media.deletedAt !== null ? null : { id: media.id, status: media.status });

/** The page as its team edits it, with the latest reference rates. */
export async function editorOf(
  config: ApiConfig,
  db: Database,
  tenant: TenantDb,
  loaded?: LoadedPage,
): Promise<EditorView> {
  const [page, rates] = await Promise.all([
    loaded ?? loadPage(tenant, config.currencies),
    db.exchangeRates.latest(),
  ]);
  const { creator } = page;
  return {
    creatorId: tenant.creatorId,
    address: creator.slug,
    status: 'draft',
    name: page.page.name,
    tagline: page.page.tagline,
    about: page.page.about,
    accentColor: page.accentColor,
    avatar: picture(page.page.avatar),
    cover: picture(page.page.cover),
    types: creator.types,
    sections: page.sections,
    currency: page.offers.currency,
    tiers: page.offers.tiers,
    products: page.offers.products,
    tips: page.tips,
    rates: ratesFor(rates, config.currencies),
    settings: {
      domain: config.domain,
      pictureMaxBytes: config.media.imageMaxBytes,
      fileMaxBytes: config.media.fileMaxBytes,
      currencies: [...config.currencies],
    },
  };
}

/** The page as fans see it: empty sections and drafts stay out. */
export function fanViewOf(creatorId: string, loaded: LoadedPage): PublicView {
  const { creator, page } = loaded;
  const { tiers, products } = fanOffers(loaded.offers);
  const content = {
    about: page.about,
    tiers: tiers.length,
    posts: 0,
    products: products.length,
  };
  const sections = loaded.sections
    .filter((section) => isVisibleForFans(section, content))
    .flatMap((section): FanSection[] => {
      switch (section) {
        case 'about':
          return [{ kind: 'about', text: page.about }];
        case 'membership':
          return [{ kind: 'membership', tiers }];
        case 'shop':
          return [{ kind: 'shop', products }];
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
    currency: loaded.offers.currency,
    sections,
  };
}

/**
 * The tip amounts of the creator: the template's first set in the main
 * currency until one is chosen (F-40: tips are in the main currency).
 */
function tipsOf(
  stored: { amounts: number[]; currency: string } | null,
  main: string,
): z.infer<typeof tipsView> {
  const [first] = TIP_SET_IDS;
  if (stored === null) {
    return { amounts: tipSetAmounts(first, main), currency: main, tipSet: first };
  }
  const currency = stored.currency.trim();
  return { amounts: stored.amounts, currency, tipSet: tipSetOf(stored.amounts, currency) };
}
