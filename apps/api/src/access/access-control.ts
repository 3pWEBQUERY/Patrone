import {
  decideAccess,
  type AccessDecision,
  type AccessRule,
  type CreatorRole,
  type EntitlementFact,
  type ResourceType,
  type Viewer,
} from '@aera/domain';
import { isUuid, type Database, type TenantDb } from '@aera/db';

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

export interface AccessControl {
  canAccess(viewer: Viewer, resource: ResourceRef): Promise<AccessResult>;
}

export interface AccessControlDeps {
  readonly db: Database;
  readonly resolvers: ResourceResolvers;
  readonly now?: () => Date;
}

const NOT_FOUND: AccessResult = Object.freeze({ allowed: false, reason: 'not_found' });

export function createAccessControl({
  db,
  resolvers,
  now = () => new Date(),
}: AccessControlDeps): AccessControl {
  return {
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
          tenant.creatorMember.findUnique({
            where: { creatorId_userId: { creatorId: ref.creatorId, userId: viewer.userId } },
            select: { role: true },
          }),
        ]);
        entitlements = rows;
        creatorRole = membership?.role ?? null;
      }

      return decideAccess({
        viewer,
        resource: { type: ref.type, id: ref.id, creatorId: ref.creatorId, rules: found.rules },
        entitlements,
        creatorRole,
        now: at,
      });
    },
  };
}
