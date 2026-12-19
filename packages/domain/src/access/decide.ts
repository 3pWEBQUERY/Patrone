/**
 * The access decision, as a pure function. The API's `canAccess` loads the
 * facts (the resource's rules, the viewer's entitlements at this creator and
 * the viewer's role at this creator) and asks this function; no other code
 * decides who may see what (CLAUDE.md, rule 1).
 */

/** Resource types an entitlement can point to (PRD section 11). */
export const RESOURCE_TYPES = [
  'tier',
  'post',
  'product',
  'course',
  'live_event',
  'pass',
  'attachment',
  'broadcast',
  'forum',
  'forum_topic',
  'channel',
] as const;
export type ResourceType = (typeof RESOURCE_TYPES)[number];

/**
 * What created an entitlement (PRD section 11). `follow`: a fan joined the
 * free follower tier (E-2, F-41); it is never paid for.
 */
export const ENTITLEMENT_SOURCES = [
  'subscription',
  'order',
  'gift',
  'loyalty',
  'manual',
  'follow',
] as const;
export type EntitlementSource = (typeof ENTITLEMENT_SOURCES)[number];

/** Entitlements someone paid money for; loyalty and manual ones are given. */
export const PAID_SOURCES = [
  'subscription',
  'order',
  'gift',
] as const satisfies readonly EntitlementSource[];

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
  | { readonly kind: 'purchase' }
  /**
   * This one signed-in person, without any entitlement: the fan of a
   * conversation of the inbox for what the creator sent them free of charge
   * (section 24, D-3).
   */
  | { readonly kind: 'person'; readonly userId: string };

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
  /**
   * The page runs out (F-13, F-69): besides its team, only whoever holds one
   * of these paid tiers, paid for by a membership, a purchase or a gift,
   * sees it. Everyone else finds it locked, public parts included.
   */
  readonly membersOnly?: readonly string[];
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
  /** What created it; needed where only paid entitlements count ({@link holdsPaidTier}). */
  readonly sourceType?: EntitlementSource;
  /**
   * For a guest's browser (F-55, F-64): the purchase key hash of the order
   * or membership that created the entitlement. Only entitlements with the
   * guest's own hash count for a guest.
   */
  readonly claimHash?: string;
}

export type Viewer =
  | { readonly kind: 'anonymous' }
  | { readonly kind: 'user'; readonly userId: string }
  /**
   * A browser that bought as a guest (F-55). It keeps a secret purchase key
   * and sees what was bought with that key, nothing else of the buyer's
   * account, and it never acts for a creator. `claimHash` is the SHA-256 of
   * the key as 64 lowercase hex characters.
   */
  | { readonly kind: 'guest'; readonly claimHash: string };

export const ANONYMOUS: Viewer = Object.freeze({ kind: 'anonymous' });

/** The SHA-256 of a purchase key, as the guest viewer carries it. */
export function isClaimHash(value: string): boolean {
  return /^[0-9a-f]{64}$/.test(value);
}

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
  /** The one person a resource is for ({@link AccessRule} `person`). */
  | { readonly allowed: true; readonly via: 'person' }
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
    case 'person':
      return false;
  }
}

/** Whether the entitlement belongs to the viewer: their own, or bought with the guest's key. */
function heldBy(viewer: Viewer, entitlement: EntitlementFact): boolean {
  switch (viewer.kind) {
    case 'anonymous':
      return false;
    case 'user':
      return entitlement.userId === viewer.userId;
    case 'guest':
      return isClaimHash(viewer.claimHash) && entitlement.claimHash === viewer.claimHash;
  }
}

/** The viewer's entitlements at this creator that count now. */
function usableOf(
  viewer: Viewer,
  entitlements: readonly EntitlementFact[],
  creatorId: string,
  now: Date,
): EntitlementFact[] {
  return entitlements.filter(
    (entitlement) =>
      heldBy(viewer, entitlement) &&
      entitlement.creatorId === creatorId &&
      isEntitlementActive(entitlement, now),
  );
}

/**
 * Whether the viewer holds one of these paid tiers of the creator now,
 * paid for by a membership, a purchase or a gift: a member of a page that
 * runs out (F-13). An entitlement without its source does not count.
 */
export function holdsPaidTier(
  viewer: Viewer,
  entitlements: readonly EntitlementFact[],
  creatorId: string,
  tierIds: readonly string[],
  now: Date,
): boolean {
  return usableOf(viewer, entitlements, creatorId, now).some(
    (entitlement) =>
      entitlement.resourceType === 'tier' &&
      tierIds.includes(entitlement.resourceId) &&
      entitlement.sourceType !== undefined &&
      (PAID_SOURCES as readonly EntitlementSource[]).includes(entitlement.sourceType),
  );
}

export function decideAccess(facts: AccessFacts): AccessDecision {
  const { viewer, resource, now } = facts;
  // Only a signed-in person acts for a creator.
  const role = viewer.kind === 'user' ? facts.creatorRole : null;

  if (resource.locked === true) return { allowed: false, reason: 'locked' };
  if (resource.teamOnly === true && role !== 'owner') {
    return { allowed: false, reason: 'locked' };
  }
  if (
    resource.membersOnly !== undefined &&
    role !== 'owner' &&
    !holdsPaidTier(viewer, facts.entitlements, resource.creatorId, resource.membersOnly, now)
  ) {
    return { allowed: false, reason: 'locked' };
  }
  if (resource.rules.some((rule) => rule.kind === 'public')) {
    return { allowed: true, via: 'public' };
  }
  if (viewer.kind === 'anonymous') {
    return { allowed: false, reason: 'sign_in_required' };
  }
  if (role === 'owner') {
    return { allowed: true, via: 'creator_team', role };
  }
  // Only a signed-in person is a person: never a guest's purchase key.
  if (
    viewer.kind === 'user' &&
    resource.rules.some((rule) => rule.kind === 'person' && rule.userId === viewer.userId)
  ) {
    return { allowed: true, via: 'person' };
  }

  const usable = usableOf(viewer, facts.entitlements, resource.creatorId, now)
    // Deterministic choice when several entitlements match.
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.id.localeCompare(b.id));

  for (const entitlement of usable) {
    if (resource.rules.some((rule) => matches(rule, entitlement, resource))) {
      return { allowed: true, via: 'entitlement', entitlementId: entitlement.id };
    }
  }
  // A guest who did not buy this may still sign in or buy it, as anyone.
  return {
    allowed: false,
    reason: viewer.kind === 'guest' ? 'sign_in_required' : 'no_entitlement',
  };
}
