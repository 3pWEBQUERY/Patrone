import { z } from 'zod';
import type { ApiConfig } from '@aera/config';
import type { Database, TenantDb } from '@aera/db';
import {
  areaChoices,
  areasOn,
  checklist,
  CHECKLIST_ITEMS,
  hasPaidOffers,
  isLive,
  isMinor,
  missingForLaunch,
  PLATFORM_TIME_ZONE,
  progressOf,
  todayIn,
  type ChecklistItem,
} from '@aera/domain';
import { closureView, openClosureViewOf } from './closure.js';
import { convertedView, revenueOf } from './income.js';
import { payoutReadyOf } from './payouts.js';

/**
 * The way to the page going live (PRD MB-5, MB-6, MB-8, MB-9): the facts the
 * checklist is made of, gathered for one creator, and what «Mein Bereich»
 * shows of them. The rules themselves are in @aera/domain.
 */

const checklistItemView = z.object({
  id: z.enum(CHECKLIST_ITEMS),
  required: z.boolean(),
  done: z.boolean(),
  later: z.boolean(),
});

export const launchView = z.object({
  /** Live for everyone, or a draft its team sees (S-1). */
  status: z.enum(['draft', 'live']),
  publishedAt: z.date().nullable(),
  /**
   * The page runs out (section 20a): live for its members only until the
   * last membership ends, then offline by itself. Null when it does not.
   */
  closure: closureView.nullable(),
  items: z.array(checklistItemView),
  /** Required items still open, in order: publishing waits for them. */
  missing: z.array(z.enum(CHECKLIST_ITEMS)),
  progress: z.object({ done: z.number().int(), total: z.number().int() }),
  /** Under 18: the person asked for consent, for the item's text. */
  guardian: z
    .object({
      name: z.string(),
      email: z.string(),
      status: z.enum(['requested', 'given', 'revoked']),
      /** When it was withdrawn; a new request replaces it. */
      revokedAt: z.date().nullable(),
    })
    .nullable(),
  /**
   * Once live (template: «Umsatz diesen Monat», «Neue Mitglieder»): gross
   * of the month in the main currency and the memberships whose first
   * payment was booked in it (F-70, points 3 and 11). Null for a draft.
   */
  figures: z.object({ revenueMonth: convertedView, newMembers: z.number().int() }).nullable(),
  /** What goes live, for the dialog «Seite veröffentlichen?». */
  offer: z.object({
    livePosts: z.number().int(),
    draftPosts: z.number().int(),
    tiers: z.number().int(),
    products: z.number().int(),
    tips: z.boolean(),
  }),
});
export type LaunchView = z.infer<typeof launchView>;

const NOT_FREE = ['members', 'tiers', 'purchase'] as const;

/** Whether the owner of the creator is under 18 today, in Zurich. */
async function ownerIsMinor(db: Database, owner: string | null, now: Date): Promise<boolean> {
  const details = owner === null ? null : await db.onboarding.personalDetails(owner);
  return details?.birthDate == null
    ? false
    : isMinor(details.birthDate, todayIn(PLATFORM_TIME_ZONE, now));
}

/** The same for a creator: under 18, the inbox stays closed (PRD section 2). */
export async function creatorIsMinor(db: Database, creatorId: string, now: Date): Promise<boolean> {
  return ownerIsMinor(db, await db.onboarding.ownerOf(creatorId), now);
}

/**
 * Payouts can be set up once the payment provider is configured (section
 * 18); until then the checklist item waits («später»).
 */
export function payoutAvailable(config: Pick<ApiConfig, 'stripe'>): boolean {
  return config.stripe !== null;
}

/** Everything the checklist of this creator's page is made of, right now. */
export async function launchOf(
  db: Database,
  tenant: TenantDb,
  now: Date,
  config: Pick<ApiConfig, 'stripe'>,
): Promise<LaunchView> {
  const { creatorId } = tenant;
  const [creator, page, owner, consent, onboarding, tiers, products, posts, paidPosts] =
    await Promise.all([
      tenant.creator.findUniqueOrThrow({
        where: { id: creatorId },
        select: { types: true, areasOn: true, areasOff: true },
      }),
      tenant.page.findUniqueOrThrow({
        where: { creatorId },
        select: { avatarId: true, coverId: true, publishedAt: true },
      }),
      db.onboarding.ownerOf(creatorId),
      tenant.guardianConsent.findFirst({
        where: { replacedAt: null },
        orderBy: { requestedAt: 'desc' },
        select: { guardianName: true, guardianEmail: true, status: true, revokedAt: true },
      }),
      tenant.creatorOnboarding.findUnique({
        where: { creatorId },
        select: { patreonMovePlanned: true },
      }),
      tenant.tier.findMany({ select: { kind: true, benefits: true } }),
      tenant.product.count(),
      tenant.post.findMany({ select: { status: true, publishAt: true } }),
      tenant.post.count({
        where: { accessRules: { some: { supersededAt: null, kind: { in: [...NOT_FREE] } } } },
      }),
    ]);
  const [minor, closure, revenue] = await Promise.all([
    ownerIsMinor(db, owner, now),
    openClosureViewOf(tenant, now),
    page.publishedAt === null ? null : revenueOf(db, tenant, now),
  ]);
  const payoutReady = await payoutReadyOf(tenant, minor);
  const areas = areasOn(creator.types, areaChoices(creator.areasOn, creator.areasOff), { minor });
  const livePosts = posts.filter((post) => isLive(post, now)).length;
  const paidTiers = tiers.filter((tier) => tier.kind === 'paid').length;
  const items: ChecklistItem[] = checklist({
    minor,
    consent: consent?.status ?? null,
    look: page.avatarId !== null || page.coverId !== null,
    areas,
    paidOffers: hasPaidOffers({ areas, paidTiers, products, paidPosts }),
    payoutAvailable: payoutAvailable(config),
    payoutReady,
    livePosts,
    tierBenefits: tiers.map((tier) => tier.benefits.length),
    patreonPlanned: onboarding?.patreonMovePlanned ?? false,
    streamer: creator.types.includes('streamer'),
  });
  return {
    status: page.publishedAt === null ? 'draft' : 'live',
    publishedAt: page.publishedAt,
    closure,
    items,
    missing: missingForLaunch(items),
    progress: progressOf(items),
    guardian:
      minor && consent !== null
        ? {
            name: consent.guardianName,
            email: consent.guardianEmail,
            status: consent.status,
            revokedAt: consent.revokedAt,
          }
        : null,
    figures:
      revenue === null ? null : { revenueMonth: revenue.month, newMembers: revenue.newMembers },
    offer: {
      livePosts,
      draftPosts: posts.length - livePosts,
      tiers: areas.includes('membership') ? tiers.length : 0,
      products: areas.includes('shop') ? products : 0,
      tips: areas.includes('tips'),
    },
  };
}
