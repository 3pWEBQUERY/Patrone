import type { FastifyInstance, FastifyRequest } from 'fastify';
import { isPlatformRole, staffMay, type PlatformRole } from '@aera/domain';
import { viewerOf } from './auth/session.js';
import { ApiError } from './errors.js';

/**
 * Platform staff only (PRD «Rollen», A-2 to A-10). A route of the platform
 * names the permission it needs (src/tenancy.ts); this hook refuses everyone
 * else once the sign-in hook has loaded the session and checked the second
 * factor. A locked account has no session, so it never gets here.
 */
export function installStaffCheck(app: FastifyInstance): void {
  app.addHook('onRequest', async (request) => {
    const tenancy = request.routeOptions.config.tenancy;
    if (tenancy?.kind !== 'platform') return;
    const role = request.viewer?.user.platformRole ?? null;
    if (role === null || !isPlatformRole(role) || !staffMay(role, tenancy.may)) {
      throw new ApiError(403, 'staff_only', 'For platform staff only');
    }
  });
}

/** The staff member behind a request of a platform route; its hook has checked the role. */
export function staffOf(request: FastifyRequest): { userId: string; role: PlatformRole } {
  const viewer = viewerOf(request);
  const role = viewer.user.platformRole;
  if (role === null || !isPlatformRole(role)) {
    throw new ApiError(403, 'staff_only', 'For platform staff only');
  }
  return { userId: viewer.user.id, role };
}
