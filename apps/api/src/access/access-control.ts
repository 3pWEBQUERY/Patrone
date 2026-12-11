import {
  ANONYMOUS,
  decideAccess,
  type AccessDecision,
  type AccessRule,
  type CreatorRole,
  type EntitlementFact,
  type ResourceType,
  type Viewer,
} from '@aera/domain';
import { isUuid, type Database, type TenantDb } from '@aera/db';
import { isPublicVariant } from '@aera/media';

/**
 * The one access check of the platform (CLAUDE.md, rule 1). API routes, media
 * links, chat, live and the WebSocket all ask `canAccess`; none of them reads
 * entitlements or decides on its own. A test makes sure no other module
 * reads the entitlements table.
 */

/** A protected thing, always addressed within its creator. */
export interface ResourceRef {
  readonly creatorId: string;
  readonly type: ResourceType;
  readonly id: string;
}

/**
 * Loads the access rules of one resource type from the creator's data.
 * Returns null if the creator has no such resource (deleted ones included).
 * Each feature registers its resolver: tiers and products in section 7,
 * posts in section 8.
 */
export type ResourceResolver = (
  tenant: TenantDb,
  id: string,
) => Promise<{ readonly rules: readonly AccessRule[] } | null>;

export type ResourceResolvers = Partial<Record<ResourceType, ResourceResolver>>;

export type AccessResult =
  AccessDecision | { readonly allowed: false; readonly reason: 'not_found' };

/** One stored version of an uploaded file. */
export interface MediaFileRef {
  readonly creatorId: string;
  readonly mediaId: string;
  /** `original` or a variant such as `w960` (packages/media/src/rules.ts). */
  readonly variant: string;
}

/**
 * The resources of a creator that show an uploaded file, such as the posts
 * of section 8 or the products of section 7. Whoever may see one of them may
 * see the file. Each feature registers its own.
 */
export type MediaHolders = (
  tenant: TenantDb,
  mediaId: string,
) => Promise<readonly { readonly type: ResourceType; readonly id: string }[]>;

export interface AccessControl {
  canAccess(viewer: Viewer, resource: ResourceRef): Promise<AccessResult>;
  /**
   * An uploaded file, once checked: the public variants of profile and cover
   * pictures for anyone, everything for the creator team, and the rest for
   * whoever may see a resource that shows it.
   */
  canAccessMedia(viewer: Viewer, file: MediaFileRef): Promise<AccessResult>;
  /** The viewer's role in the creator's team; null for everyone else. */
  actsFor(viewer: Viewer, creatorId: string): Promise<CreatorRole | null>;
  /** The creators the viewer acts for, the oldest first; none for anyone else. */
  creatorsOf(
    viewer: Viewer,
  ): Promise<readonly { readonly creatorId: string; readonly role: CreatorRole }[]>;
}

export interface AccessControlDeps {
  readonly db: Database;
  readonly resolvers: ResourceResolvers;
  readonly mediaHolders?: readonly MediaHolders[];
  readonly now?: () => Date;
}

const NOT_FOUND: AccessResult = Object.freeze({ allowed: false, reason: 'not_found' });

/** The viewer of the access check for a signed-in person, or anyone. */
export function viewerFor(signedIn: { readonly user: { readonly id: string } } | null): Viewer {
  return signedIn === null ? ANONYMOUS : { kind: 'user', userId: signedIn.user.id };
}

async function roleIn(tenant: TenantDb, userId: string): Promise<CreatorRole | null> {
  const membership = await tenant.creatorMember.findUnique({
    where: { creatorId_userId: { creatorId: tenant.creatorId, userId } },
    select: { role: true },
  });
  return membership?.role ?? null;
}

export function createAccessControl({
  db,
  resolvers,
  mediaHolders = [],
  now = () => new Date(),
}: AccessControlDeps): AccessControl {
  const access: AccessControl = {
    async canAccess(viewer, ref) {
      // Unknown types and malformed ids are simply not there (fail closed).
      const resolve = resolvers[ref.type];
      if (!resolve || !isUuid(ref.creatorId) || !isUuid(ref.id)) return NOT_FOUND;
      if (viewer.kind === 'user' && !isUuid(viewer.userId)) return NOT_FOUND;

      const tenant = db.forCreator(ref.creatorId);
      const found = await resolve(tenant, ref.id);
      if (!found) return NOT_FOUND;

      const at = now();
      let entitlements: EntitlementFact[] = [];
      let creatorRole: CreatorRole | null = null;
      if (viewer.kind === 'user') {
        const [rows, membership] = await Promise.all([
          tenant.entitlement.findMany({
            where: {
              userId: viewer.userId,
              revokedAt: null,
              startsAt: { lte: at },
              OR: [{ endsAt: null }, { endsAt: { gt: at } }],
              AND: [
                {
                  OR: [{ resourceType: 'tier' }, { resourceType: ref.type, resourceId: ref.id }],
                },
              ],
            },
            select: {
              id: true,
              userId: true,
              creatorId: true,
              resourceType: true,
              resourceId: true,
              startsAt: true,
              endsAt: true,
              revokedAt: true,
            },
          }),
          roleIn(tenant, viewer.userId),
        ]);
        entitlements = rows;
        creatorRole = membership;
      }

      return decideAccess({
        viewer,
        resource: { type: ref.type, id: ref.id, creatorId: ref.creatorId, rules: found.rules },
        entitlements,
        creatorRole,
        now: at,
      });
    },

    async canAccessMedia(viewer, file) {
      if (!isUuid(file.creatorId) || !isUuid(file.mediaId)) return NOT_FOUND;
      if (viewer.kind === 'user' && !isUuid(viewer.userId)) return NOT_FOUND;
      const tenant = db.forCreator(file.creatorId);
      // Deleted files are in the trash and not served, not even to the team.
      const media = await tenant.media.findUnique({
        where: { id: file.mediaId },
        select: { purpose: true, status: true },
      });
      if (media === null || media.status !== 'ready') return NOT_FOUND;

      const creatorRole = viewer.kind === 'user' ? await roleIn(tenant, viewer.userId) : null;
      const own = decideAccess({
        viewer,
        resource: {
          type: 'media',
          id: file.mediaId,
          creatorId: file.creatorId,
          rules: isPublicVariant(media.purpose, file.variant) ? [{ kind: 'public' }] : [],
        },
        entitlements: [],
        creatorRole,
        now: now(),
      });
      if (own.allowed) return own;
      for (const holders of mediaHolders) {
        for (const holder of await holders(tenant, file.mediaId)) {
          const seen = await access.canAccess(viewer, { creatorId: file.creatorId, ...holder });
          if (seen.allowed) return seen;
        }
      }
      return own;
    },

    async actsFor(viewer, creatorId) {
      if (viewer.kind !== 'user' || !isUuid(viewer.userId) || !isUuid(creatorId)) return null;
      return roleIn(db.forCreator(creatorId), viewer.userId);
    },

    async creatorsOf(viewer) {
      if (viewer.kind !== 'user' || !isUuid(viewer.userId)) return [];
      return db.onboarding.creatorsOf(viewer.userId);
    },
  };
  return access;
}
