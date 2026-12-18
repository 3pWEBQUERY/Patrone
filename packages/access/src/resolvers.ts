import {
  DEFAULT_GLASS,
  cardRules,
  effectiveGlass,
  glassView,
  isLive,
  rulesInForce,
} from '@aera/domain';
import {
  GLASS_SELECT,
  glassOfPage,
  glassOfPost,
  liveAndTrashed,
  loadPostRules,
  readerTiersOf,
  type TenantModels,
} from '@aera/db';
import type {
  BatchResolvers,
  MediaHolders,
  ResolvedResource,
  ResourceResolvers,
} from './access-control.js';

/**
 * The rules of each resource type, as the one access check asks them: tiers
 * and products (section 7), posts and their uploads (sections 8 and 9). The
 * API and the worker build the check from these, so both decide alike.
 */

// ── Tiers and products ─────────────────────────────────────────────────

/**
 * What a tier and a product grant: a tier is for its members, a product for
 * whoever bought it. Deleted tiers are not there; a deleted product stays
 * for its buyers (F-59). The one access check asks these; nothing else
 * decides.
 */
export const offerResolvers: ResourceResolvers = {
  async tier(tenant, id) {
    const tier = await tenant.tier.findUnique({ where: { id }, select: { id: true } });
    return tier === null ? null : { rules: [{ kind: 'tiers', tierIds: [tier.id] }] };
  },
  async product(tenant, id, { preview }) {
    const [[product], page] = await Promise.all([
      liveAndTrashed((trash) =>
        tenant.product.findMany({
          where: { id, ...trash },
          select: { lockedAt: true, deletedAt: true },
        }),
      ),
      tenant.page.findUnique({
        where: { creatorId: tenant.creatorId },
        select: { publishedAt: true },
      }),
    ]);
    if (product === undefined) return null;
    // Its card (name, price, picture) is in the shop of the live page, and
    // in the team's preview (F-91, Bild 3); one in the trash has no card.
    const open = preview || (page?.publishedAt ?? null) !== null;
    return {
      rules: [{ kind: 'purchase' }],
      ...(open && product.deletedAt === null ? { card: [{ kind: 'public' as const }] } : {}),
      locked: product.lockedAt !== null,
      ...(product.deletedAt === null ? {} : { trashed: true }),
    };
  },
};

/** The files of a product are for whoever may have the product, also in the trash (F-59). */
export const productFileHolders: MediaHolders = async (tenant, mediaId) => {
  const products = await liveAndTrashed((trash) =>
    tenant.product.findMany({
      where: { files: { some: { mediaId } }, ...trash },
      select: { id: true, lockedAt: true },
    }),
  );
  return products.map((product) => ({
    type: 'product' as const,
    id: product.id,
    locked: product.lockedAt !== null,
  }));
};

/**
 * The picture of a product (F-91, Bild 3) is seen as its card is: by anyone
 * on a live page, by nobody once the moderation locked the product, and in
 * the trash by its buyers only (F-59).
 */
export const productPictureHolders: MediaHolders = async (tenant, mediaId) => {
  const products = await liveAndTrashed((trash) =>
    tenant.product.findMany({
      where: { imageId: mediaId, ...trash },
      select: { id: true, lockedAt: true },
    }),
  );
  return products.map((product) => ({
    type: 'product' as const,
    id: product.id,
    part: 'card' as const,
    locked: product.lockedAt !== null,
  }));
};

// ── Posts ──────────────────────────────────────────────────────────────

/** The creator's paid tiers and whether there is a follower tier. */
export interface PostOffers {
  readonly paidTierIds: readonly string[];
  readonly freeTier: boolean;
}

export async function postOffersOf(tenant: TenantModels): Promise<PostOffers> {
  const tiers = await tenant.tier.findMany({ select: { id: true, kind: true } });
  return {
    paidTierIds: tiers.filter((tier) => tier.kind === 'paid').map((tier) => tier.id),
    freeTier: tiers.some((tier) => tier.kind === 'free'),
  };
}

/**
 * Who may read posts. A draft page is for its team only (S-1): there no rule
 * opens a post but in the team's preview. On a live page, and in the
 * preview, a live post is open to whom its rules in force say; drafts and
 * posts not yet due are for the team only. A post in the trash that was
 * live is for those who bought it, and only them (F-59). «Members» means
 * the paid tiers on the page and those deleted that still have members
 * until the last of those ends (F-63).
 */
export const postBatchResolvers: BatchResolvers = {
  async post(tenant, ids, { now, preview }) {
    const [posts, offers, page] = await Promise.all([
      liveAndTrashed((trash) =>
        tenant.post.findMany({
          where: { id: { in: [...ids] }, ...trash },
          select: {
            id: true,
            status: true,
            publishAt: true,
            // A scheduled post carries its time here too (check constraint);
            // early access counts its hours from it (V-10).
            publishedAt: true,
            visibility: true,
            lockedAt: true,
            deletedAt: true,
          },
        }),
      ),
      // A tier deleted while it had members still opens its posts to them (F-63).
      readerTiersOf(tenant),
      tenant.page.findUnique({
        where: { creatorId: tenant.creatorId },
        select: { publishedAt: true },
      }),
    ]);
    // The preview shows the page as it will be once public.
    const open = preview || (page?.publishedAt ?? null) !== null;
    const rules = await loadPostRules(
      tenant,
      posts.map((post) => post.id),
    );
    return new Map(
      posts.map((post): [string, ResolvedResource] => {
        const live = open && isLive(post, now);
        if (post.deletedAt !== null) {
          return [
            post.id,
            {
              rules: live ? [{ kind: 'purchase' }] : [],
              locked: post.lockedAt !== null,
              trashed: true,
            },
          ];
        }
        return [
          post.id,
          {
            rules: live
              ? rulesInForce(rules.get(post.id) ?? [], offers.paidTierIds, now, post.publishedAt)
              : [],
            card: cardRules(post, open, now),
            locked: post.lockedAt !== null,
          },
        ];
      }),
    );
  },
};

export const postResolvers: ResourceResolvers = {
  async post(tenant, id, context) {
    const resolve = postBatchResolvers.post;
    if (resolve === undefined) return null;
    return (await resolve(tenant, [id], context)).get(id) ?? null;
  },
};

/**
 * The uploads of a post are seen through the post. What its card shows (the
 * open uploads, and the blurred preview of a locked picture in the strength
 * of the glass when the glass shows locked files) is seen by whoever may see
 * the card; every other version only by readers of the post.
 */
export const postMediaHolders: MediaHolders = async (tenant, mediaId, variant) => {
  const [links, page] = await Promise.all([
    tenant.postMedia.findMany({
      where: { mediaId },
      select: {
        postId: true,
        locked: true,
        post: { select: { visibility: true, lockedAt: true, ...GLASS_SELECT } },
      },
    }),
    tenant.page.findUnique({ where: { creatorId: tenant.creatorId }, select: GLASS_SELECT }),
  ]);
  const pageGlass = page === null ? DEFAULT_GLASS : glassOfPage(page);
  return links.map((link) => {
    const glass = glassView(
      link.post.visibility,
      effectiveGlass(pageGlass, glassOfPost(link.post)),
    );
    const onCard = link.locked ? glass.lockedMedia && variant === glass.blur : glass.openMedia;
    return {
      type: 'post' as const,
      id: link.postId,
      part: onCard ? 'card' : 'whole',
      locked: link.post.lockedAt !== null,
    };
  });
};
