/**
 * The access decision, as a pure function. The API's `canAccess` loads the
 * facts (the resource's rules, the viewer's entitlements at this creator and
 * the viewer's role at this creator) and asks this function; no other code
 * decides who may see what (CLAUDE.md, rule 1).
 */

/** Resource types an entitlement can point to (PRD section 11). */
export const RESOURCE_TYPES = ['tier', 'post', 'product', 'course', 'live_event', 'pass'] as const;
export type ResourceType = (typeof RESOURCE_TYPES)[number];

/** What created an entitlement (PRD section 11). */
export const ENTITLEMENT_SOURCES = ['subscription', 'order', 'gift', 'loyalty', 'manual'] as const;
export type EntitlementSource = (typeof ENTITLEMENT_SOURCES)[number];

/** Roles inside a creator's team. Stage 1 has only the owner. */
export const CREATOR_ROLES = ['owner'] as const;
export type CreatorRole = (typeof CREATOR_ROLES)[number];

/**
 * Who may see a resource (PRD V-1). A resource lists one or more rules; any
 * matching rule grants access, which covers «included in a tier or
 * purchasable on its own».
 */
export type AccessRule =
  | { readonly kind: 'public' }
  /** Anyone holding any tier of this creator, the free follower tier included. */
  | { readonly kind: 'followers' }
  /** Holders of one of these tiers. */
  | { readonly kind: 'tiers'; readonly tierIds: readonly string[] }
  /** Buyers of this very resource. */
  | { readonly kind: 'purchase' };

/**
 * What the access check decides on: everything an entitlement can point to,
 * and uploaded files. A file is never bought or granted on its own; it is
 * public (profile and cover pictures), seen by the creator team, or seen
 * through a resource that shows it (a post, a product).
 */
export type ProtectedType = ResourceType | 'media';

export interface ProtectedResource {
  readonly type: ProtectedType;
  readonly id: string;
  readonly creatorId: string;
  readonly rules: readonly AccessRule[];
  /**
   * Locked by the platform moderation (A-4): nobody sees it, the creator's
   * team included. Only the moderation reviews it, through its own check.
   */
  readonly locked?: boolean;
  /**
   * The page it belongs to, or the page's owner, is locked (A-4): only the
   * creator's team sees it; for everyone else it is locked.
   */
  readonly teamOnly?: boolean;
}

export interface EntitlementFact {
  readonly id: string;
  readonly userId: string;
  readonly creatorId: string;
  readonly resourceType: ResourceType;
  readonly resourceId: string;
  readonly startsAt: Date;
  readonly endsAt: Date | null;
  readonly revokedAt: Date | null;
}

export type Viewer =
  { readonly kind: 'anonymous' } | { readonly kind: 'user'; readonly userId: string };

export const ANONYMOUS: Viewer = Object.freeze({ kind: 'anonymous' });

export interface AccessFacts {
  readonly viewer: Viewer;
  readonly resource: ProtectedResource;
  /** The viewer's entitlements; entries of other users or creators are ignored. */
  readonly entitlements: readonly EntitlementFact[];
  /** The viewer's role in the resource's creator team, if any. */
  readonly creatorRole: CreatorRole | null;
  readonly now: Date;
}

export type AccessDecision =
  | { readonly allowed: true; readonly via: 'public' }
  | { readonly allowed: true; readonly via: 'creator_team'; readonly role: CreatorRole }
  | { readonly allowed: true; readonly via: 'entitlement'; readonly entitlementId: string }
  /** Platform staff reviewing reported or locked content (A-3, A-4). */
  | { readonly allowed: true; readonly via: 'moderation' }
  | { readonly allowed: false; readonly reason: 'sign_in_required' | 'no_entitlement' | 'locked' };

/**
 * An entitlement counts from `startsAt` (inclusive) until `endsAt`
 * (exclusive). A revoked entitlement never counts again.
 */
export function isEntitlementActive(entitlement: EntitlementFact, now: Date): boolean {
  const t = now.getTime();
  if (entitlement.revokedAt !== null) return false;
  if (entitlement.startsAt.getTime() > t) return false;
  if (entitlement.endsAt !== null && entitlement.endsAt.getTime() <= t) return false;
  return true;
}

function matches(rule: AccessRule, entitlement: EntitlementFact, resource: ProtectedResource) {
  switch (rule.kind) {
    case 'public':
      return false;
    case 'followers':
      return entitlement.resourceType === 'tier';
    case 'tiers':
      return entitlement.resourceType === 'tier' && rule.tierIds.includes(entitlement.resourceId);
    case 'purchase':
      return entitlement.resourceType === resource.type && entitlement.resourceId === resource.id;
  }
}

export function decideAccess(facts: AccessFacts): AccessDecision {
  const { viewer, resource, now } = facts;

  if (resource.locked === true) return { allowed: false, reason: 'locked' };
  if (resource.teamOnly === true && facts.creatorRole !== 'owner') {
    return { allowed: false, reason: 'locked' };
  }
  if (resource.rules.some((rule) => rule.kind === 'public')) {
    return { allowed: true, via: 'public' };
  }
  if (viewer.kind === 'anonymous') {
    return { allowed: false, reason: 'sign_in_required' };
  }
  if (facts.creatorRole === 'owner') {
    return { allowed: true, via: 'creator_team', role: facts.creatorRole };
  }

  const usable = facts.entitlements
    .filter(
      (entitlement) =>
        entitlement.userId === viewer.userId &&
        entitlement.creatorId === resource.creatorId &&
        isEntitlementActive(entitlement, now),
    )
    // Deterministic choice when several entitlements match.
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.id.localeCompare(b.id));

  for (const entitlement of usable) {
    if (resource.rules.some((rule) => matches(rule, entitlement, resource))) {
      return { allowed: true, via: 'entitlement', entitlementId: entitlement.id };
    }
  }
  return { allowed: false, reason: 'no_entitlement' };
}
