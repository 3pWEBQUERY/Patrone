import { z } from 'zod';
import type { ApiConfig } from '@aera/config';
import {
  CREATOR_PLANS,
  GLASS_SELECT,
  glassOfPage,
  openTierClosures,
  ownSectionsOf,
  readFaq,
  readHiddenSections,
  readSectionOrder,
  readSectionSwitches,
  runningByTier,
  writeSectionLayout,
  type Database,
  type MembershipRow,
  type TenantDb,
  type CreatorPlan,
  type TenantModels,
} from '@aera/db';
import {
  COLLECTION_KINDS,
  POST_STATUSES,
  areaChoices,
  AREAS,
  areasOn,
  chooseArea,
  CREATOR_TYPES,
  DEFAULT_PAGE_COLOR,
  DEFAULT_PAGE_FONT,
  DEFAULT_PAGE_MODE,
  isVisibleForFans,
  MEMBERSHIP_INTERVALS,
  PAGE_FONTS,
  PAGE_MODES,
  PAGE_SECTIONS,
  POST_AUDIENCES,
  popularTier,
  PRICE_KINDS,
  sectionsOn,
  TIP_SETS,
  tipSetAmounts,
  tipSetOf,
  withSection,
  type PageSection,
  type TipSetId,
} from '@aera/domain';
import { ApiError } from './errors.js';
import { launchOf, launchView } from './launch.js';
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
import {
  collectionFanView,
  editorPosts,
  fanPostsView,
  glassSettingsView,
  livePostCount,
  postPageView,
  type FanPostsView,
} from './posts.js';

const DAY_MS = 86_400_000;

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

const salePriceView = z.object({
  currency: z.string(),
  amount: z.number().int(),
  suggestedAmount: z.number().int().nullable(),
  converted: z.boolean(),
});

/** What a new post starts with (V-6). */
const postDefaultsView = z.object({
  audience: z.enum(POST_AUDIENCES),
  tierIds: z.array(z.string()),
  single: z.boolean(),
  /** The prices of a single sale come from this template. */
  priceTemplateId: z.string().nullable(),
});

/** Saved prices for posts sold on their own (V-6). */
const priceTemplateView = z.object({
  id: z.string(),
  name: z.string(),
  priceKind: z.enum(PRICE_KINDS),
  prices: z.array(salePriceView),
});

/** A collection of posts (I-5) as «Mein Bereich» shows it. */
const collectionEditView = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  /** Newest first, or a series with parts in order (F-47). */
  kind: z.enum(COLLECTION_KINDS),
  /** Posts in it, drafts included; the trash is not counted. */
  posts: z.number().int(),
  /** The parts of a series in their order, drafts included; none for a collection. */
  parts: z.array(z.object({ id: z.string(), title: z.string(), status: z.enum(POST_STATUSES) })),
});

const seoView = z.object({ title: z.string(), description: z.string() });

/** How the page shows in the discovery feed (F-02, F-29). */
const discoveryView = z.object({
  /** Shown in the feed once live; the creator can opt out in the studio. */
  listed: z.boolean(),
  /** The place on the card; empty for none. */
  city: z.string(),
});

/**
 * What the head of the page counts and which tier is «Beliebt» (F-91), before
 * the sections decide what fans see of it.
 */
const figuresView = z.object({
  /** Members with a tier in force, as the studio counts them; null when the creator hides it. */
  memberCount: z.number().int().nullable(),
  /** Live posts, without those hidden from fans without access (M-8). */
  postCount: z.number().int(),
  /** The tier with the most new members in the configured days; null for none. */
  popularTierId: z.string().nullable(),
});

/** A question of the FAQ with its answer (F-05). */
const faqEntryView = z.object({ id: z.string(), question: z.string(), answer: z.string() });

const tipsView = z.object({
  amounts: z.array(z.number().int()),
  currency: z.string(),
  /** The set of the template the amounts match, if any. */
  tipSet: z.enum(TIP_SET_IDS).nullable(),
});

export const editorView = z.object({
  creatorId: z.string(),
  address: z.string(),
  /** Live for everyone, or a draft only its team sees (S-1). */
  status: z.enum(['draft', 'live']),
  publishedAt: z.date().nullable(),
  name: z.string(),
  tagline: z.string(),
  about: z.string(),
  /** Title and description for search engines; empty for the page's own (S-6). */
  seo: seoView,
  discovery: discoveryView,
  /** The plan (F-12); in stage 1 only an admin sets it. */
  plan: z.enum(CREATOR_PLANS),
  /**
   * «Erstellt mit Aera» in the foot (S-7), as the creator chose it. Only the
   * Pro plan hides it; on the standard plan the page shows it all the same.
   */
  madeWith: z.boolean(),
  /** The number of members in the head of the page (F-91 point 1); the creator can hide it. */
  showMemberCount: z.boolean(),
  /** The figures in the head and «Beliebt», as fans see them (F-91). */
  figures: figuresView,
  /** The checklist and what goes live (MB-5, MB-6, MB-8). */
  launch: launchView,
  accentColor: z.string(),
  avatar: mediaRef.nullable(),
  cover: mediaRef.nullable(),
  /** The logo in place of the name (F-38). */
  logo: mediaRef.nullable(),
  font: z.enum(PAGE_FONTS),
  mode: z.enum(PAGE_MODES),
  types: z.array(z.enum(CREATOR_TYPES)),
  /** The sections on the page, in their order, hidden ones included. */
  sections: z.array(z.enum(PAGE_SECTIONS)),
  /** Sections on the page that fans do not see (F-91 point 4). */
  hiddenSections: z.array(z.enum(PAGE_SECTIONS)),
  /** The main currency: prices are typed in it, the others are suggested (F-10). */
  currency: z.string(),
  /** With the running paid memberships of each: deleting one with members ends them (F-63). */
  tiers: z.array(tierEditView.extend({ members: z.number().int() })),
  /**
   * Paid tiers deleted while memberships of them ran (F-63): off the page,
   * until the last of those ends. «Stufe behalten» brings one back.
   */
  closingTiers: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      /** Memberships of it still running. */
      members: z.number().int(),
      /** When the last of them ends at the latest; null once none runs. */
      endsBy: z.date().nullable(),
    }),
  ),
  products: z.array(productEditView),
  /** The newest posts, drafts included; more with GET .../posts?cursor. */
  posts: postPageView,
  /** The frosted glass of the page, for posts without their own (M-7). */
  glass: glassSettingsView,
  /** Collections of posts, the newest first (I-5). */
  collections: z.array(collectionEditView),
  postDefaults: postDefaultsView,
  priceTemplates: z.array(priceTemplateView),
  tips: tipsView,
  /** The questions of the FAQ in their order (F-05), also while it is hidden. */
  faq: z.array(faqEntryView),
  /** The latest reference rates for the conversion suggestion; null before the first. */
  rates: ratesView,
  settings: z.object({
    /** Pages live at <address>.<domain>. */
    domain: z.string(),
    /** Largest profile or cover picture the upload accepts, in bytes. */
    pictureMaxBytes: z.number().int(),
    /** Largest file of a product, and largest video, audio or file of a post, in bytes. */
    fileMaxBytes: z.number().int(),
    /** The currencies the platform takes, the first is the default. */
    currencies: z.array(z.string()),
  }),
});

export type EditorView = z.infer<typeof editorView>;

/** A tier on the page with what is left of its seats (E-1: fans see the free seats). */
const tierSeatView = tierFanView.extend({
  /** Free seats; null for a tier without a limit; 0 is «Ausgebucht». */
  seatsLeft: z.number().int().nullable(),
});

const RUNNING = ['active', 'past_due', 'paused'] as const;

/** The viewer's running membership here: the page says «Du bist Mitglied». */
const viewerMembershipView = z.object({
  id: z.string(),
  tierId: z.string(),
  interval: z.enum(MEMBERSHIP_INTERVALS),
  status: z.enum(RUNNING),
  /** When a cancelled membership ends. */
  cancelAt: z.date().nullable(),
});

/** What the membership section knows besides the tiers. */
export interface FanMembership {
  /** Seats taken per tier with a limit, as the database counts them. */
  readonly seatsTaken: ReadonlyMap<string, number>;
  /** The viewer's running membership; null for anyone else and in «Ansehen als». */
  readonly mine: MembershipRow | null;
  /** The signed-in viewer has a TWINT mandate to join with at once (criterion 3). */
  readonly twintMandate: boolean;
  /** The signed-in viewer follows the page: its free tier (F-41); never in «Ansehen als». */
  readonly following: boolean;
  /** The page runs out (section 20a), as the access check says. */
  readonly closing: boolean;
}

function viewerMembershipOf(
  row: MembershipRow | null,
): z.infer<typeof viewerMembershipView> | null {
  if (row === null) return null;
  const status = RUNNING.find((running) => running === row.status);
  if (status === undefined) return null;
  return {
    id: row.id,
    tierId: row.tierId,
    interval: row.interval,
    status,
    cancelAt: row.cancelAt,
  };
}

/** A section as fans see it: only sections with something to show. */
const fanSection = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('about'), text: z.string() }),
  z.object({
    kind: z.literal('membership'),
    tiers: z.array(tierSeatView),
    membership: viewerMembershipView.nullable(),
    /** The signed-in viewer can join with their TWINT mandate, without the checkout. */
    twintMandate: z.boolean(),
    /** The signed-in viewer follows the page: «Du folgst» on the free tier (F-41). */
    following: z.boolean(),
    /** The tier with the most new members lately: «Beliebt» (F-91 point 2). */
    popularTierId: z.string().nullable(),
  }),
  z.object({
    kind: z.literal('posts'),
    ...fanPostsView.shape,
    /** Collections to narrow the posts to; only those with a live post. */
    collections: z.array(collectionFanView),
  }),
  z.object({ kind: z.literal('shop'), products: z.array(productFanView) }),
  z.object({
    kind: z.literal('tips'),
    /** In the main currency; the same numbers hold in every other one (F-40). */
    amounts: z.array(z.number().int()),
    currency: z.string(),
    /** The currencies a fan may tip in: those the platform takes. */
    currencies: z.array(z.string()),
    /** The longest message a fan may send with a tip (F-58). */
    messageMaxLength: z.number().int(),
  }),
  z.object({ kind: z.literal('faq'), entries: z.array(faqEntryView) }),
  /** The forum loads on its own tab (F-94); the page only says it has areas. */
  z.object({ kind: z.literal('forum'), forums: z.number().int() }),
  /** The chat channels load on their own tab (F-98); the page only says it has some. */
  z.object({ kind: z.literal('channels'), channels: z.number().int() }),
]);

export const publicView = z.object({
  creatorId: z.string(),
  address: z.string(),
  /** A draft reaches its team only; a live page everyone. */
  status: z.enum(['draft', 'live']),
  publishedAt: z.date().nullable(),
  name: z.string(),
  seo: seoView,
  tagline: z.string(),
  accentColor: z.string(),
  /** Pictures only once checked; fans never see one that is still processed. */
  avatar: z.object({ id: z.string() }).nullable(),
  cover: z.object({ id: z.string() }).nullable(),
  /** In place of the name (F-38); the name stays for screen readers. */
  logo: z.object({ id: z.string() }).nullable(),
  /** «Klar» or «Elegant», and light, dark or as the device is (F-38). */
  font: z.enum(PAGE_FONTS),
  mode: z.enum(PAGE_MODES),
  types: z.array(z.enum(CREATOR_TYPES)),
  /** The creator's main currency; fans may pick another the creator has prices in. */
  currency: z.string(),
  /**
   * The page runs out (section 20a): only its members and team see it, and
   * nobody joins or buys any more until it goes offline.
   */
  closing: z.boolean(),
  /** «Erstellt mit Aera» in the foot (S-7); only the Pro plan hides it (F-12). */
  madeWith: z.boolean(),
  /** The members and posts in the head of the page (F-91); null where it shows none. */
  memberCount: z.number().int().nullable(),
  postCount: z.number().int().nullable(),
  sections: z.array(fanSection),
});

type PublicView = z.infer<typeof publicView>;
type FanSection = z.infer<typeof fanSection>;

export const notFound = () => new ApiError(404, 'not_found', 'Not found');

export type PageFigures = z.infer<typeof figuresView>;

/** The figures of the head and «Beliebt» (F-91 points 1 and 2). */
export async function figuresOf(
  config: ApiConfig,
  db: Database,
  tenant: TenantDb,
  loaded: LoadedPage,
  now: Date,
): Promise<PageFigures> {
  const { creatorId } = tenant;
  const since = new Date(now.getTime() - config.pages.popularTierDays * DAY_MS);
  const shown = loaded.page.showMemberCount;
  const [summary, posts, joined] = await Promise.all([
    shown ? db.members.summary(creatorId, now, now) : null,
    livePostCount(tenant, now),
    db.members.newByTier(creatorId, now, since),
  ]);
  const { tiers } = fanOffers(loaded.offers);
  return {
    memberCount: summary === null ? null : summary.active,
    postCount: posts,
    popularTierId: popularTier(
      tiers.map((tier) => tier.id),
      joined,
    ),
  };
}

/**
 * Puts a section on the page if it is not there yet, as the template does
 * when the first tier, post or product is saved (addSection).
 */
export async function showSection(
  tx: TenantModels,
  creatorId: string,
  section: Extract<PageSection, 'membership' | 'posts' | 'shop'>,
): Promise<void> {
  const creator = await tx.creator.findUniqueOrThrow({
    where: { id: creatorId },
    select: { types: true, areasOn: true, areasOff: true },
  });
  const choices = areaChoices(creator.areasOn, creator.areasOff);
  const shown = sectionsOn(
    await readSectionOrder(tx),
    await readSectionSwitches(tx, creatorId, areasOn(creator.types, choices, { minor: false })),
  );
  if (shown.includes(section)) return;
  const next = chooseArea(creator.types, choices, section, true, { minor: false });
  await writeSectionLayout(tx, creatorId, {
    shown: withSection(shown, section),
    areasOn: AREAS.filter((area) => next[area] === true),
    areasOff: AREAS.filter((area) => next[area] === false),
  });
}

/** Everything the editor and the fan view are made of. */
export async function loadPage(tenant: TenantDb, currencies: readonly string[]) {
  const { creatorId } = tenant;
  const [creator, page, theme, offers, tips, order, faq, hiddenRows, forums, channels] =
    await Promise.all([
      tenant.creator.findUniqueOrThrow({
        where: { id: creatorId },
        select: { slug: true, types: true, areasOn: true, areasOff: true, plan: true },
      }),
      tenant.page.findUnique({
        where: { creatorId },
        select: {
          name: true,
          tagline: true,
          about: true,
          publishedAt: true,
          seoTitle: true,
          seoDescription: true,
          discoverable: true,
          city: true,
          faqShown: true,
          madeWith: true,
          showMemberCount: true,
          avatar: { select: { id: true, status: true, deletedAt: true } },
          cover: { select: { id: true, status: true, deletedAt: true } },
          logo: { select: { id: true, status: true, deletedAt: true } },
          ...GLASS_SELECT,
        },
      }),
      tenant.theme.findUnique({
        where: { creatorId },
        select: { accentColor: true, font: true, mode: true },
      }),
      loadOffers(tenant, currencies),
      tenant.tipSettings.findUnique({
        where: { creatorId },
        select: { amounts: true, currency: true },
      }),
      readSectionOrder(tenant),
      readFaq(tenant),
      readHiddenSections(tenant),
      tenant.forum.count(),
      tenant.chatChannel.count(),
    ]);
  if (page === null) throw notFound();
  const choices = areaChoices(creator.areasOn, creator.areasOff);
  const onPage = sectionsOn(order, {
    areas: areasOn(creator.types, choices, { minor: false }),
    own: ownSectionsOf(page),
  });
  const hidden = onPage.filter((section) => hiddenRows.includes(section));
  return {
    creator,
    page,
    accentColor: theme?.accentColor ?? DEFAULT_PAGE_COLOR,
    font: theme?.font ?? DEFAULT_PAGE_FONT,
    mode: theme?.mode ?? DEFAULT_PAGE_MODE,
    glass: glassOfPage(page),
    choices,
    /** The sections on the page as the team works on it, hidden ones included. */
    onPage,
    /** Those of `onPage` hidden from fans (F-91 point 4). */
    hidden,
    /** What fans see: the sections on the page without the hidden ones. */
    sections: onPage.filter((section) => !hidden.includes(section)),
    faq,
    /** The areas of the forum (F-94). */
    forums,
    /** The chat channels (F-98). */
    channels,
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

/** The paid tiers deleted while memberships of them run, the oldest deletion first (F-63). */
async function closingTiersOf(tenant: TenantDb): Promise<EditorView['closingTiers']> {
  const open = await openTierClosures(tenant);
  if (open.length === 0) return [];
  const ids = open.map((closure) => closure.tierId);
  const [tiers, running] = await Promise.all([
    tenant.tier.findMany({
      where: { id: { in: ids }, deletedAt: { not: null } },
      select: { id: true, name: true },
    }),
    tenant.subscription.findMany({
      where: { tierId: { in: ids }, status: { in: [...RUNNING] } },
      select: { tierId: true, cancelAt: true, periodEnd: true },
    }),
  ]);
  const names = new Map(tiers.map((tier) => [tier.id, tier.name]));
  return open.map((closure) => {
    const of = running.filter((row) => row.tierId === closure.tierId);
    const ends = of.flatMap((row) => {
      const end = row.cancelAt ?? row.periodEnd;
      return end === null ? [] : [end.getTime()];
    });
    return {
      id: closure.tierId,
      name: names.get(closure.tierId) ?? '',
      members: of.length,
      endsBy: ends.length === 0 ? null : new Date(Math.max(...ends)),
    };
  });
}

/** The page as its team edits it, with the latest reference rates. */
export async function editorOf(
  config: ApiConfig,
  db: Database,
  tenant: TenantDb,
  now: Date,
  loaded?: LoadedPage,
): Promise<EditorView> {
  const [page, rates, posts, defaults, templates, collections, launch, members, closing] =
    await Promise.all([
      loaded ?? loadPage(tenant, config.currencies),
      db.exchangeRates.latest(),
      editorPosts(tenant, config.currencies, null),
      tenant.postDefaults.findUnique({
        where: { creatorId: tenant.creatorId },
        select: {
          audience: true,
          single: true,
          priceTemplateId: true,
          tiers: { select: { tierId: true } },
        },
      }),
      tenant.priceTemplate.findMany({
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          name: true,
          kind: true,
          amounts: {
            select: { currency: true, amount: true, suggestedAmount: true, converted: true },
          },
        },
      }),
      tenant.collection.findMany({
        orderBy: [{ position: 'desc' }, { id: 'desc' }],
        select: {
          id: true,
          title: true,
          description: true,
          kind: true,
          _count: { select: { posts: { where: { post: { deletedAt: null } } } } },
          posts: {
            where: { post: { deletedAt: null }, collection: { kind: 'series' } },
            orderBy: [{ position: 'asc' }, { postId: 'asc' }],
            select: { post: { select: { id: true, title: true, status: true } } },
          },
        },
      }),
      launchOf(db, tenant, now, config),
      runningByTier(tenant),
      closingTiersOf(tenant),
    ]);
  const figures = await figuresOf(config, db, tenant, page, now);
  const { creator } = page;
  const rank = (code: string) => {
    const at = config.currencies.indexOf(code);
    return at < 0 ? config.currencies.length : at;
  };
  const paidTierIds = page.offers.tiers
    .filter((tier) => tier.kind === 'paid')
    .map((tier) => tier.id);
  return {
    creatorId: tenant.creatorId,
    address: creator.slug,
    status: page.page.publishedAt === null ? 'draft' : 'live',
    publishedAt: page.page.publishedAt,
    name: page.page.name,
    tagline: page.page.tagline,
    about: page.page.about,
    seo: { title: page.page.seoTitle, description: page.page.seoDescription },
    discovery: { listed: page.page.discoverable, city: page.page.city },
    plan: creator.plan,
    madeWith: page.page.madeWith,
    showMemberCount: page.page.showMemberCount,
    figures,
    launch,
    accentColor: page.accentColor,
    avatar: picture(page.page.avatar),
    cover: picture(page.page.cover),
    logo: picture(page.page.logo),
    font: page.font,
    mode: page.mode,
    types: creator.types,
    sections: page.onPage,
    hiddenSections: page.hidden,
    currency: page.offers.currency,
    tiers: page.offers.tiers.map((tier) => ({ ...tier, members: members.get(tier.id) ?? 0 })),
    closingTiers: closing,
    products: page.offers.products,
    posts,
    glass: page.glass,
    collections: collections.map((collection) => ({
      id: collection.id,
      title: collection.title,
      description: collection.description,
      kind: collection.kind,
      posts: collection._count.posts,
      parts: collection.posts.map((part) => part.post),
    })),
    postDefaults: {
      audience: defaults?.audience ?? 'public',
      // Tiers in the trash are not offered.
      tierIds: (defaults?.tiers ?? [])
        .map((tier) => tier.tierId)
        .filter((id) => paidTierIds.includes(id)),
      single: defaults?.single ?? false,
      priceTemplateId: defaults?.priceTemplateId ?? null,
    },
    priceTemplates: templates.map((template) => ({
      id: template.id,
      name: template.name,
      priceKind: template.kind,
      prices: template.amounts
        .map((amount) => ({
          currency: amount.currency.trim(),
          amount: amount.amount,
          suggestedAmount: amount.suggestedAmount,
          converted: amount.converted,
        }))
        .sort(
          (a, b) => rank(a.currency) - rank(b.currency) || a.currency.localeCompare(b.currency),
        ),
    })),
    tips: page.tips,
    faq: page.faq.map(({ id, question, answer }) => ({ id, question, answer })),
    rates: ratesFor(rates, config.currencies),
    settings: {
      domain: config.domain,
      pictureMaxBytes: config.media.imageMaxBytes,
      fileMaxBytes: config.media.fileMaxBytes,
      currencies: [...config.currencies],
    },
  };
}

/** The page as fans see it, with its first posts: empty sections and drafts stay out. */
export function fanViewOf(
  creatorId: string,
  loaded: LoadedPage,
  posts: FanPostsView,
  collections: z.infer<typeof collectionFanView>[],
  tipMessageMaxLength: number,
  membership: FanMembership,
  tipCurrencies: readonly string[],
  figures: PageFigures,
): PublicView {
  const { creator, page } = loaded;
  const { tiers, products } = fanOffers(loaded.offers);
  const limits = new Map(loaded.offers.tiers.map((tier) => [tier.id, tier.seatLimit]));
  const seatsLeft = (tierId: string) => {
    const limit = limits.get(tierId) ?? null;
    return limit === null ? null : Math.max(0, limit - (membership.seatsTaken.get(tierId) ?? 0));
  };
  const content = {
    about: page.about,
    tiers: tiers.length,
    // More to load counts too: posts hidden from this viewer may leave a page empty.
    posts: posts.posts.length + (posts.next === null ? 0 : 1),
    products: products.length,
    faq: loaded.faq.length,
    forums: loaded.forums,
    channels: loaded.channels,
  };
  const sections = loaded.sections
    .filter((section) => isVisibleForFans(section, content))
    .flatMap((section): FanSection[] => {
      switch (section) {
        case 'about':
          return [{ kind: 'about', text: page.about }];
        case 'membership':
          return [
            {
              kind: 'membership',
              tiers: tiers.map((tier) => ({ ...tier, seatsLeft: seatsLeft(tier.id) })),
              membership: viewerMembershipOf(membership.mine),
              twintMandate: membership.twintMandate,
              following: membership.following,
              popularTierId: figures.popularTierId,
            },
          ];
        case 'posts':
          return [{ kind: 'posts', ...posts, collections }];
        case 'shop':
          return [{ kind: 'shop', products }];
        case 'tips':
          return [
            {
              kind: 'tips',
              amounts: loaded.tips.amounts,
              currency: loaded.tips.currency,
              // The main currency first, then the others the platform takes.
              currencies: [
                loaded.tips.currency,
                ...tipCurrencies.filter((code) => code !== loaded.tips.currency),
              ],
              messageMaxLength: tipMessageMaxLength,
            },
          ];
        case 'faq':
          return [
            {
              kind: 'faq',
              entries: loaded.faq.map(({ id, question, answer }) => ({ id, question, answer })),
            },
          ];
        case 'forum':
          return [{ kind: 'forum', forums: loaded.forums }];
        case 'channels':
          return [{ kind: 'channels', channels: loaded.channels }];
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
    status: page.publishedAt === null ? 'draft' : 'live',
    publishedAt: page.publishedAt,
    name: page.name,
    seo: { title: page.seoTitle, description: page.seoDescription },
    tagline: page.tagline,
    accentColor: loaded.accentColor,
    avatar: ready(page.avatar),
    cover: ready(page.cover),
    logo: ready(page.logo),
    font: loaded.font,
    mode: loaded.mode,
    types: creator.types,
    currency: loaded.offers.currency,
    closing: membership.closing,
    madeWith: madeWithShown(creator.plan, page.madeWith),
    // A figure shows with its section, and not while it is nought.
    memberCount: shownFigure(figures.memberCount, sections, 'membership'),
    postCount: shownFigure(figures.postCount, sections, 'posts'),
    sections,
  };
}

function shownFigure(
  count: number | null,
  sections: readonly FanSection[],
  kind: 'membership' | 'posts',
): number | null {
  if (count === null || count === 0) return null;
  return sections.some((section) => section.kind === kind) ? count : null;
}

/** «Erstellt mit Aera» (S-7): every page shows it unless a Pro creator hid it (F-12). */
export function madeWithShown(plan: CreatorPlan, chosen: boolean): boolean {
  return plan !== 'pro' || chosen;
}

/**
 * The tip amounts of the creator: the template's first set in the main
 * currency until one is chosen. Fans tip in any currency the platform takes,
 * with the same numbers (F-40).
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
